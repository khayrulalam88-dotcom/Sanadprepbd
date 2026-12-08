import test, { describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Firestore } from 'firebase-admin/firestore';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { INITIAL_PACKAGES } from '../src/data/initialPackages.ts';
import {
  computeEffectivePackagePrice,
  sortAndFilterPublicPackages,
  validatePackageDetailsPatch
} from '../src/utils/packagePricing.ts';
import {
  EXPECTED_FIREBASE_DATABASE_ID,
  EXPECTED_FIREBASE_PROJECT_ID,
  OWNER_ADMIN_EMAIL,
  OWNER_ADMIN_UID,
  type D1Database,
  type D1ExecResult,
  type D1PreparedStatement,
  type D1Result,
  type WorkerEnv
} from '../worker/types.ts';
import {
  base64UrlEncodeBytes,
  clearFirebaseJwksCacheForTests,
  type FirebaseJwk
} from '../worker/firebaseAuth.ts';
import { decodeDocumentFields, encodeDocumentFields } from '../worker/firestoreRest.ts';
import { createWorkerHandler } from '../worker/index.ts';
import { createSanadPrepApp, type DecodedAuthUser } from '../server.ts';
import { clearRateLimitBucketsForTests } from '../server/services/firestoreBackend.ts';

class SqliteD1Adapter implements D1Database {
  readonly sqlite: DatabaseSync;
  private batchQueue: Promise<unknown> = Promise.resolve();

  constructor() {
    this.sqlite = new DatabaseSync(':memory:');
  }

  private normalizeValues(values: unknown[]): SQLInputValue[] {
    return values.map(v => {
      if (v === undefined || v === null) return null;
      if (typeof v === 'boolean') return v ? 1 : 0;
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint') return v;
      if (v instanceof Uint8Array) return v;
      return String(v);
    });
  }

  prepare(query: string): D1PreparedStatement {
    const sqlite = this.sqlite;
    const normalize = this.normalizeValues.bind(this);
    let boundParams: SQLInputValue[] = [];

    const stmtObj: D1PreparedStatement = {
      bind(...values: unknown[]) {
        boundParams = normalize(values);
        return stmtObj;
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const prepared = sqlite.prepare(query);
        const row = prepared.get(...boundParams) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (colName) return (row[colName] as T) ?? null;
        return row as T;
      },
      async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        const prepared = sqlite.prepare(query);
        if (/\bRETURNING\b/i.test(query)) {
          const rows = prepared.all(...boundParams) as T[];
          return { results: rows, success: true, meta: { changes: rows.length } };
        }
        const info = prepared.run(...boundParams);
        return {
          results: [],
          success: true,
          meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) }
        };
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        const prepared = sqlite.prepare(query);
        const rows = prepared.all(...boundParams) as T[];
        return { results: rows, success: true, meta: { rows_read: rows.length } };
      },
      async raw<T = unknown[]>(): Promise<T[]> {
        const prepared = sqlite.prepare(query);
        const rows = prepared.all(...boundParams) as Record<string, unknown>[];
        return rows.map(r => Object.values(r)) as unknown as T[];
      }
    };
    return stmtObj;
  }

  async batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    const runBatch = async (): Promise<D1Result<T>[]> => {
      this.sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results: D1Result<T>[] = [];
        for (const s of statements) {
          results.push(await s.all<T>().catch(async () => s.run<T>()));
        }
        this.sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        this.sqlite.exec('ROLLBACK');
        throw err;
      }
    };
    const next = this.batchQueue.then(runBatch, runBatch);
    this.batchQueue = next.catch(() => undefined);
    return next;
  }

  async exec(query: string): Promise<D1ExecResult> {
    const start = Date.now();
    this.sqlite.exec(query);
    return { count: 1, duration: Date.now() - start };
  }
}

async function createMigratedD1(): Promise<SqliteD1Adapter> {
  const db = new SqliteD1Adapter();
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0001_initial_edge_state.sql'), 'utf-8'));
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0002_question_bank_cache.sql'), 'utf-8'));
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0003_keyless_edge_collections.sql'), 'utf-8'));
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0004_previous_year_question_bank.sql'), 'utf-8'));
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0005_features_pyq_notices_discounts_packages.sql'), 'utf-8'));
  return db;
}

async function generateRs256Keypair(kid: string) {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256'
    },
    true,
    ['sign', 'verify']
  );
  const exportedPub = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as FirebaseJwk;
  return {
    kid,
    privateKey: pair.privateKey,
    jwk: { ...exportedPub, kid, alg: 'RS256', use: 'sig' }
  };
}

async function signJwt(privateKey: CryptoKey, kid: string, claims: Record<string, unknown>): Promise<string> {
  const encoder = new TextEncoder();
  const headerSeg = base64UrlEncodeBytes(encoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })));
  const payloadSeg = base64UrlEncodeBytes(encoder.encode(JSON.stringify(claims)));
  const input = encoder.encode(`${headerSeg}.${payloadSeg}`);
  const buf = input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength) as ArrayBuffer;
  const sig = await crypto.subtle.sign({ name: 'RSASSA-PKCS1-v1_5' }, privateKey, buf);
  return `${headerSeg}.${payloadSeg}.${base64UrlEncodeBytes(new Uint8Array(sig))}`;
}

function makeJwtClaims(
  uid: string,
  email: string,
  nowMs: number,
  emailVerified = true,
  signInProvider: string = uid === OWNER_ADMIN_UID ? 'google.com' : 'password'
): Record<string, unknown> {
  const iat = Math.floor(nowMs / 1000) - 30;
  return {
    iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
    aud: EXPECTED_FIREBASE_PROJECT_ID,
    sub: uid,
    user_id: uid,
    email,
    email_verified: emailVerified,
    firebase: { sign_in_provider: signInProvider },
    iat,
    auth_time: iat,
    exp: iat + 3600
  };
}

function createFakeFirestoreRest() {
  const expectedPrefix = `https://firestore.googleapis.com/v1/projects/${EXPECTED_FIREBASE_PROJECT_ID}/databases/${EXPECTED_FIREBASE_DATABASE_ID}/documents`;
  const collections = new Map<string, Map<string, Record<string, unknown>>>();

  const getCol = (col: string) => {
    let map = collections.get(col);
    if (!map) {
      map = new Map();
      collections.set(col, map);
    }
    return map;
  };

  const formatDoc = (col: string, docId: string, data: Record<string, unknown>) => ({
    name: `projects/${EXPECTED_FIREBASE_PROJECT_ID}/databases/${EXPECTED_FIREBASE_DATABASE_ID}/documents/${col}/${docId}`,
    fields: encodeDocumentFields(data),
    createTime: '2026-01-01T00:00:00.000Z',
    updateTime: '2026-01-01T00:00:00.000Z'
  });

  const stubFetch: typeof fetch = async (input, init) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method || 'GET').toUpperCase();

    if (urlStr === `${expectedPrefix}:commit`) {
      const body = JSON.parse(String(init?.body || '{}')) as {
        writes?: Array<{
          update?: { name: string; fields?: Record<string, unknown> };
          delete?: string;
          updateMask?: { fieldPaths?: string[] };
        }>;
      };
      for (const w of body.writes || []) {
        if (w.update) {
          const rel = w.update.name.split('/documents/')[1];
          const [col, ...rest] = rel.split('/');
          const docId = rest.join('/');
          const map = getCol(col);
          const incoming = decodeDocumentFields(w.update.fields as Record<string, any>) as Record<string, unknown>;
          if (w.updateMask?.fieldPaths?.length) {
            const existing = { ...(map.get(docId) || {}) };
            for (const fp of w.updateMask.fieldPaths) {
              if (fp in incoming) existing[fp] = incoming[fp];
            }
            map.set(docId, existing);
          } else {
            map.set(docId, incoming);
          }
        } else if (w.delete) {
          const rel = w.delete.split('/documents/')[1];
          const [col, ...rest] = rel.split('/');
          getCol(col).delete(rest.join('/'));
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (urlStr === `${expectedPrefix}:runQuery`) {
      const body = JSON.parse(String(init?.body || '{}')) as {
        structuredQuery?: {
          from?: Array<{ collectionId: string }>;
          where?: { fieldFilter?: { field: { fieldPath: string }; op: string; value: any } };
        };
      };
      const col = body.structuredQuery?.from?.[0]?.collectionId || '';
      const ff = body.structuredQuery?.where?.fieldFilter;
      const targetVal = ff ? decodeDocumentFields({ v: ff.value }).v : undefined;
      const rows: unknown[] = [];
      for (const [docId, doc] of getCol(col).entries()) {
        if (!ff || doc[ff.field.fieldPath] === targetVal) {
          rows.push({ document: formatDoc(col, docId, doc) });
        }
      }
      return new Response(JSON.stringify(rows), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (urlStr.startsWith(`${expectedPrefix}/`) && method === 'GET') {
      const rel = urlStr.slice(expectedPrefix.length + 1).split('?')[0];
      const [col, ...rest] = rel.split('/');
      if (rest.length === 0) {
        const documents = Array.from(getCol(col).entries()).map(([id, doc]) => formatDoc(col, id, doc));
        return new Response(JSON.stringify({ documents }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      const docId = decodeURIComponent(rest.join('/'));
      const doc = getCol(col).get(docId);
      if (!doc) {
        return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(JSON.stringify(formatDoc(col, docId, doc)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    throw new Error(`Unexpected stubFetch call: ${method} ${urlStr}`);
  };

  return {
    stubFetch,
    seedDoc(col: string, docId: string, data: Record<string, unknown>) {
      getCol(col).set(docId, { ...data });
    },
    getDoc(col: string, docId: string) {
      return getCol(col).get(docId);
    }
  };
}

describe('Features 3 & 4 — Package Discount Management & Package Name/Details Management', () => {
  beforeEach(() => {
    clearFirebaseJwksCacheForTests();
    clearRateLimitBucketsForTests();
  });

  test('1. Shared pricing engine: percentage, fixed, clamping, schedule window, private coupon validation & displayOrder sorting', () => {
    const monthly = INITIAL_PACKAGES.find(p => p.id === 'pkg_monthly')!;
    const nowMs = Date.UTC(2026, 10, 30, 12, 0, 0);

    // Percentage discount (25% off ৳150 -> ৳38 discount => ৳112)
    const pctRes = computeEffectivePackagePrice({
      pkg: {
        ...monthly,
        discount: { enabled: true, discountType: 'percentage', discountValue: 25, promoTitleEn: 'Winter 25%' }
      },
      nowMs
    });
    assert.equal(pctRes.originalPrice, 150);
    assert.equal(pctRes.discountAmount, 38);
    assert.equal(pctRes.finalPrice, 112);
    assert.equal(pctRes.hasActiveDiscount, true);

    // Fixed discount clamped when exceeding originalPrice
    const fixedClamped = computeEffectivePackagePrice({
      pkg: {
        ...monthly,
        discount: { enabled: true, discountType: 'fixed', discountValue: 999 }
      },
      nowMs
    });
    assert.equal(fixedClamped.finalPrice, 0);
    assert.equal(fixedClamped.discountAmount, 150);

    // Expired schedule reverts cleanly to original price
    const expiredRes = computeEffectivePackagePrice({
      pkg: {
        ...monthly,
        discount: {
          enabled: true,
          discountType: 'fixed',
          discountValue: 50,
          endAt: new Date(nowMs - 1000).toISOString()
        }
      },
      nowMs
    });
    assert.equal(expiredRes.hasActiveDiscount, false);
    assert.equal(expiredRes.finalPrice, 150);

    // Coupon-gated discount requires exact code (case-insensitive)
    const couponPkg = {
      ...monthly,
      discount: {
        enabled: true,
        discountType: 'fixed' as const,
        discountValue: 50,
        couponCode: 'BAR50'
      }
    };
    const noCoupon = computeEffectivePackagePrice({ pkg: couponPkg, nowMs });
    assert.equal(noCoupon.finalPrice, 150);
    assert.equal(noCoupon.couponRequired, true);

    const badCoupon = computeEffectivePackagePrice({ pkg: couponPkg, couponCode: 'WRONG', nowMs });
    assert.equal(badCoupon.couponInvalid, true);
    assert.equal(badCoupon.finalPrice, 150);

    const goodCoupon = computeEffectivePackagePrice({ pkg: couponPkg, couponCode: 'bar50', nowMs });
    assert.equal(goodCoupon.couponApplied, true);
    assert.equal(goodCoupon.finalPrice, 100);

    // Public view strips private couponCode and respects displayOrder
    const pubList = sortAndFilterPublicPackages(
      [
        { ...INITIAL_PACKAGES[1], displayOrder: 2 },
        { ...couponPkg, displayOrder: 1 }
      ],
      undefined,
      nowMs
    );
    assert.equal(pubList[0].id, 'pkg_monthly');
    assert.equal(pubList[0].hasCouponCode, true);
    assert.equal(pubList[0].discount?.couponCode, undefined);

    // Validation catches duplicate package names & length limits
    const dupCheck = validatePackageDetailsPatch({
      packageId: 'pkg_monthly',
      patch: { nameEn: INITIAL_PACKAGES[1].nameEn },
      existingPackage: monthly,
      allPackages: INITIAL_PACKAGES
    });
    assert.equal(dupCheck.ok, false);
    if (!dupCheck.ok) assert.equal(dupCheck.code, 'DUPLICATE_PACKAGE_NAME');
  });

  test('2. Worker: Owner package details CRUD (canonical ID immutable, duplicate 409, active sorting), private coupon stripping, server-authoritative checkout & immutable payment/subscription snapshots', async () => {
    const db = await createMigratedD1();
    const authKeys = await generateRs256Keypair('kid_pkg_1');
    const stub = createFakeFirestoreRest();
    let currentNowMs = Date.UTC(2026, 10, 30, 12, 0, 0);

    for (const p of INITIAL_PACKAGES) {
      stub.seedDoc('packages', p.id, p as unknown as Record<string, unknown>);
    }

    const env: WorkerEnv = {
      DB: db,
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_DATABASE_ID: EXPECTED_FIREBASE_DATABASE_ID,
      ENVIRONMENT: 'production'
    };

    const handler = createWorkerHandler({
      fetchImpl: stub.stubFetch,
      jwksFetcher: async () => ({ keys: [authKeys.jwk], maxAgeSeconds: 300 }),
      nowMsFn: () => currentNowMs
    });

    const ownerToken = await signJwt(authKeys.privateKey, authKeys.kid, makeJwtClaims(OWNER_ADMIN_UID, OWNER_ADMIN_EMAIL, currentNowMs));
    const studentToken = await signJwt(authKeys.privateKey, authKeys.kid, makeJwtClaims('pkg_student_1', 'pkgstud@example.com', currentNowMs));

    const sessRes = await handler(
      new Request('https://api.example.com/api/auth/session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'Browser/1.0' })
      }),
      env
    );
    const { sessionId } = (await sessRes.json()) as { sessionId: string };

    // Non-owner blocked on admin package routes
    assert.equal(
      (await handler(new Request('https://api.example.com/api/admin/packages', { headers: { Authorization: `Bearer ${studentToken}` } }), env)).status,
      403
    );
    assert.equal(
      (
        await handler(
          new Request('https://api.example.com/api/admin/packages/pkg_monthly/details', {
            method: 'POST',
            headers: { Authorization: `Bearer ${studentToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ nameEn: 'Hacked' })
          }),
          env
        )
      ).status,
      403
    );
    assert.equal(
      (
        await handler(
          new Request('https://api.example.com/api/admin/packages/pkg_monthly/discount', {
            method: 'POST',
            headers: { Authorization: `Bearer ${studentToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: true, discountType: 'percentage', discountValue: 99 })
          }),
          env
        )
      ).status,
      403
    );

    // Owner updates pkg_monthly details + reorders pkg_exam_pass to displayOrder 1
    const immutableTryRes = await handler(
      new Request('https://api.example.com/api/admin/packages/pkg_monthly/details', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'pkg_hacked_id', nameEn: 'New' })
      }),
      env
    );
    assert.equal(immutableTryRes.status, 400);

    const dupTryRes = await handler(
      new Request('https://api.example.com/api/admin/packages/pkg_monthly/details', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ nameEn: INITIAL_PACKAGES[1].nameEn })
      }),
      env
    );
    assert.equal(dupTryRes.status, 409);

    const badLenRes = await handler(
      new Request('https://api.example.com/api/admin/packages/pkg_monthly/details', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ nameEn: 'X' })
      }),
      env
    );
    assert.equal(badLenRes.status, 400);

    const updMonthlyRes = await handler(
      new Request('https://api.example.com/api/admin/packages/pkg_monthly/details', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nameBn: 'মাসিক স্ট্যান্ডার্ড পাস',
          nameEn: 'Monthly Standard Pass',
          taglineBn: 'আপডেটেড শর্ট বিবরণ',
          taglineEn: 'Updated short tagline',
          fullDescriptionBn: 'সম্পূর্ণ মাসিক প্রস্তুতি প্যাকেজ',
          fullDescriptionEn: 'Complete monthly prep package',
          featuresBn: ['ফিচার ১', 'ফিচার ২'],
          featuresEn: ['Feature 1', 'Feature 2'],
          badgeBn: 'বেস্ট চয়েস',
          badgeEn: 'Best Choice',
          displayOrder: 2,
          price: 250,
          durationDays: 30,
          isActive: true
        })
      }),
      env
    );
    assert.equal(updMonthlyRes.status, 200);

    const updExamPassRes = await handler(
      new Request('https://api.example.com/api/admin/packages/pkg_exam_pass/details', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayOrder: 1 })
      }),
      env
    );
    assert.equal(updExamPassRes.status, 200);

    // Owner sets 20% discount with private coupon BAR20 on pkg_monthly (20% off ৳250 = ৳50 => ৳200)
    const setDiscRes = await handler(
      new Request('https://api.example.com/api/admin/packages/pkg_monthly/discount', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: true,
          discountType: 'percentage',
          discountValue: 20,
          couponCode: 'bar20',
          promoTitleBn: 'শীতকালীন ২০% ছাড়',
          promoTitleEn: 'Winter 20% Off',
          startAt: new Date(currentNowMs - 60_000).toISOString(),
          endAt: new Date(currentNowMs + 7 * 86400_000).toISOString()
        })
      }),
      env
    );
    assert.equal(setDiscRes.status, 200);
    const setDiscJson = (await setDiscRes.json()) as any;
    assert.equal(setDiscJson.pricingPreview.finalPrice, 200);

    // Public GET /api/packages: ordered pkg_exam_pass (#1), pkg_monthly (#2); omits inactive; strips couponCode
    const pubPkgsRes = await handler(new Request('https://api.example.com/api/packages'), env);
    assert.equal(pubPkgsRes.status, 200);
    const pubPkgsJson = (await pubPkgsRes.json()) as { packages: Array<any> };
    assert.equal(pubPkgsJson.packages[0].id, 'pkg_exam_pass');
    assert.equal(pubPkgsJson.packages[1].id, 'pkg_monthly');
    assert.equal(pubPkgsJson.packages[1].hasCouponCode, true);
    assert.equal(pubPkgsJson.packages[1].discount?.couponCode, undefined);
    assert.ok(!pubPkgsJson.packages.some(p => p.isActive === false));

    // Admin GET /api/admin/packages includes private couponCode & inactive packages
    const adminPkgsRes = await handler(
      new Request('https://api.example.com/api/admin/packages', { headers: { Authorization: `Bearer ${ownerToken}` } }),
      env
    );
    const adminPkgsJson = (await adminPkgsRes.json()) as { packages: Array<any> };
    assert.equal(adminPkgsJson.packages.find(p => p.id === 'pkg_monthly')?.discount?.couponCode, 'BAR20');
    assert.ok(adminPkgsJson.packages.some(p => p.id === 'pkg_pro_mock' && p.isArchived === true));

    // Validate coupon endpoint
    const valOkRes = await handler(
      new Request('https://api.example.com/api/packages/validate-coupon', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packageId: 'pkg_monthly', couponCode: 'BAR20' })
      }),
      env
    );
    const valOkJson = (await valOkRes.json()) as any;
    assert.equal(valOkJson.success, true);
    assert.equal(valOkJson.valid, true);
    assert.equal(valOkJson.originalPrice, 250);
    assert.equal(valOkJson.discountAmount, 50);
    assert.equal(valOkJson.finalPrice, 200);
    assert.equal(valOkJson.pricing.finalPrice, 200);
    assert.equal(valOkJson.pricing.couponApplied, true);

    const valBadRes = await handler(
      new Request('https://api.example.com/api/packages/validate-coupon', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packageId: 'pkg_monthly', couponCode: 'FAKE99' })
      }),
      env
    );
    assert.equal(((await valBadRes.json()) as any).valid, false);

    // Server-authoritative checkout ignores client `amount: 1` and rejects wrong coupon
    const wrongCouponPay = await handler(
      new Request('https://api.example.com/api/payments/create', {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}`, 'x-session-id': sessionId, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'bKash',
          senderNumber: '01711223344',
          transactionId: 'TRXBADCPN1',
          packageId: 'pkg_monthly',
          couponCode: 'WRONG',
          amount: 1
        })
      }),
      env
    );
    assert.equal(wrongCouponPay.status, 400);

    const createPayRes = await handler(
      new Request('https://api.example.com/api/payments/create', {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}`, 'x-session-id': sessionId, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'bKash',
          senderNumber: '01711223344',
          transactionId: 'TRXSNAPDIS1',
          packageId: 'pkg_monthly',
          couponCode: 'bar20',
          amount: 1 // tampered client price must be ignored!
        })
      }),
      env
    );
    assert.equal(createPayRes.status, 200);
    const payJson = (await createPayRes.json()) as any;
    assert.equal(payJson.paymentRequest.amount, 200);
    assert.equal(payJson.paymentRequest.originalPrice, 250);
    assert.equal(payJson.paymentRequest.discountAmount, 50);
    assert.equal(payJson.paymentRequest.finalPayableAmount, 200);
    assert.equal(payJson.paymentRequest.appliedCouponCode, 'BAR20');
    assert.equal(payJson.paymentRequest.discountTitleEn, 'Winter 20% Off');

    // Approve payment -> snapshot propagates to UserSubscription
    const approveRes = await handler(
      new Request(`https://api.example.com/api/admin/payments/${payJson.paymentRequest.id}/approve`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      }),
      env
    );
    assert.equal(approveRes.status, 200);
    const appJson = (await approveRes.json()) as any;
    assert.equal(appJson.subscription.pricePaid, 200);
    assert.equal(appJson.subscription.originalPrice, 250);
    assert.equal(appJson.subscription.discountAmount, 50);
    assert.equal(appJson.subscription.appliedCouponCode, 'BAR20');

    // Later package price/discount edits do NOT mutate already-approved historical subscription or payment request
    await handler(
      new Request('https://api.example.com/api/admin/packages/pkg_monthly/discount', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ clear: true })
      }),
      env
    );
    await handler(
      new Request('https://api.example.com/api/admin/packages/pkg_monthly/details', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ nameEn: 'Renamed Later', price: 999 })
      }),
      env
    );

    const histSub = stub.getDoc('subscriptions', appJson.subscription.id);
    assert.equal(histSub?.pricePaid, 200);
    assert.equal(histSub?.originalPrice, 250);
    assert.equal(histSub?.discountAmount, 50);
    assert.equal(histSub?.packageNameEn, 'Monthly Standard Pass');
  });

  test('3. Express parity: server.ts package details, discount, coupon validation & checkout pricing snapshots', async () => {
    const fakeStore = new Map<string, Record<string, unknown>>();
    for (const p of INITIAL_PACKAGES) {
      fakeStore.set(`packages/${p.id}`, { ...p });
    }
    const clone = <T,>(v: T): T => (v === null || typeof v !== 'object' ? v : Array.isArray(v) ? (v.map(clone) as any) : Object.fromEntries(Object.entries(v as any).map(([k, val]) => [k, clone(val)])) as any);
    const mkDocRef = (col: string, id: string): any => ({
      id,
      path: `${col}/${id}`,
      get: async () => ({ id, exists: fakeStore.has(`${col}/${id}`), data: () => clone(fakeStore.get(`${col}/${id}`)) }),
      set: async (d: any, opts?: { merge?: boolean }) => {
        const cur = fakeStore.get(`${col}/${id}`);
        fakeStore.set(`${col}/${id}`, opts?.merge && cur ? { ...cur, ...clone(d) } : clone(d));
      },
      update: async (d: any) => {
        const cur = fakeStore.get(`${col}/${id}`) || {};
        fakeStore.set(`${col}/${id}`, { ...cur, ...clone(d) });
      },
      delete: async () => { fakeStore.delete(`${col}/${id}`); }
    });
    const fakeDb: any = {
      collection: (col: string) => ({
        doc: (id?: string) => mkDocRef(col, id || `auto_${Math.random().toString(36).slice(2, 8)}`),
        where: (field: string, _op: string, val: unknown) => ({
          limit: () => ({ get: async () => fakeDb.collection(col).where(field, '==', val).get() }),
          get: async () => {
            const docs: any[] = [];
            for (const [k, v] of fakeStore.entries()) {
              if (k.startsWith(`${col}/`) && v[field] === val) {
                const docId = k.slice(col.length + 1);
                docs.push({ id: docId, ref: mkDocRef(col, docId), exists: true, data: () => clone(v) });
              }
            }
            return { empty: docs.length === 0, size: docs.length, docs, forEach: (cb: any) => docs.forEach(cb) };
          }
        }),
        get: async () => {
          const docs: any[] = [];
          for (const [k, v] of fakeStore.entries()) {
            if (k.startsWith(`${col}/`)) {
              const docId = k.slice(col.length + 1);
              docs.push({ id: docId, ref: mkDocRef(col, docId), exists: true, data: () => clone(v) });
            }
          }
          return { empty: docs.length === 0, size: docs.length, docs, forEach: (cb: any) => docs.forEach(cb) };
        }
      }),
      batch: () => {
        const ops: Array<() => void> = [];
        return {
          set: (ref: any, data: any, opts?: any) => ops.push(() => { ref.set(data, opts); }),
          create: (ref: any, data: any) => ops.push(() => { ref.set(data, { merge: false }); }),
          update: (ref: any, data: any) => ops.push(() => { ref.update(data); }),
          delete: (ref: any) => ops.push(() => { ref.delete(); }),
          commit: async () => { ops.forEach(fn => fn()); }
        };
      },
      runTransaction: async (fn: any) => {
        const ops: Array<() => Promise<void>> = [];
        const tx = {
          get: async (t: any) => t.get(),
          set: (r: any, d: any, o?: any) => ops.push(() => r.set(d, o)),
          create: (r: any, d: any) => ops.push(() => r.set(d)),
          update: (r: any, d: any) => ops.push(() => r.update(d)),
          delete: (r: any) => ops.push(() => r.delete())
        };
        const res = await fn(tx);
        for (const op of ops) await op();
        return res;
      }
    };

    const tokens: Record<string, DecodedAuthUser> = {
      tok_owner: { uid: OWNER_ADMIN_UID, email: OWNER_ADMIN_EMAIL, emailVerified: true, signInProvider: 'google.com', name: 'Owner' },
      tok_stud: { uid: 'exp_pkg_stud', email: 'pkgexp@example.com', emailVerified: true, signInProvider: 'password', name: 'Stud' }
    };

    const { app } = createSanadPrepApp({
      firestoreDb: fakeDb as unknown as Firestore,
      isProduction: true,
      rateLimitOverrides: { globalMax: 1000 },
      tokenVerifier: async t => {
        if (!tokens[t]) throw new Error('Invalid');
        return tokens[t];
      }
    });

    const srv = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => srv.once('listening', resolve));
    const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

    try {
      const sRes = await fetch(`${baseUrl}/api/auth/session`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_stud', 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'Test' })
      });
      const { sessionId } = (await sRes.json()) as { sessionId: string };

      const detRes = await fetch(`${baseUrl}/api/admin/packages/pkg_monthly/details`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ nameEn: 'Express Monthly Pro', price: 300, displayOrder: 1 })
      });
      assert.equal(detRes.status, 200);

      const discRes = await fetch(`${baseUrl}/api/admin/packages/pkg_monthly/discount`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true, discountType: 'fixed', discountValue: 60, couponCode: 'SAVE60', promoTitleEn: 'Flat ৳60 Off' })
      });
      assert.equal(discRes.status, 200);
      assert.equal(((await discRes.json()) as any).pricingPreview.finalPrice, 240);

      const valRes = await fetch(`${baseUrl}/api/packages/validate-coupon`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packageId: 'pkg_monthly', couponCode: 'save60' })
      });
      const valJson = (await valRes.json()) as any;
      assert.equal(valJson.success, true);
      assert.equal(valJson.valid, true);
      assert.equal(valJson.finalPrice, 240);
      assert.equal(valJson.pricing.finalPrice, 240);
      assert.equal(valJson.pricing.couponApplied, true);

      const payRes = await fetch(`${baseUrl}/api/payments/create`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_stud', 'x-session-id': sessionId, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'Nagad',
          senderNumber: '01755667788',
          transactionId: 'EXPTRX60',
          packageId: 'pkg_monthly',
          couponCode: 'SAVE60',
          amount: 5 // ignored server-side
        })
      });
      assert.equal(payRes.status, 200);
      const payJson = (await payRes.json()) as any;
      assert.equal(payJson.paymentRequest.amount, 240);
      assert.equal(payJson.paymentRequest.originalPrice, 300);
      assert.equal(payJson.paymentRequest.discountAmount, 60);
      assert.equal(payJson.paymentRequest.appliedCouponCode, 'SAVE60');
    } finally {
      await new Promise<void>(resolve => srv.close(() => resolve()));
    }
  });
});
