import test, { describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Firestore } from 'firebase-admin/firestore';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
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
import { upsertSubscriptionD1 } from '../worker/d1Store.ts';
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

function createFakeFirestoreRest(onFcmSend?: (payload: Record<string, unknown>) => void) {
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

    if (urlStr === 'https://fcm.googleapis.com/fcm/send') {
      const payload = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      onFcmSend?.(payload);
      return new Response(JSON.stringify({ success: 1, failure: 0 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (urlStr === `${expectedPrefix}:commit`) {
      const body = JSON.parse(String(init?.body || '{}')) as {
        writes?: Array<{
          update?: { name: string; fields?: Record<string, unknown> };
          delete?: string;
        }>;
      };
      for (const w of body.writes || []) {
        if (w.update) {
          const rel = w.update.name.split('/documents/')[1];
          const [col, ...rest] = rel.split('/');
          const docId = rest.join('/');
          getCol(col).set(docId, decodeDocumentFields(w.update.fields as Record<string, any>) as Record<string, unknown>);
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
    listCol(col: string) {
      return Array.from(getCol(col).entries()).map(([id, d]) => ({ id, ...d }));
    }
  };
}

describe('Feature 2 — Admin Notice & Announcement Management + Student Feed + Optional FCM', () => {
  beforeEach(() => {
    clearFirebaseJwksCacheForTests();
    clearRateLimitBucketsForTests();
  });

  test('1. Worker: Owner-only CRUD, scheduling visibility, audience targeting (all/free/pro/package), read tracking, unreadCount & optional FCM deduplication', async () => {
    const db = await createMigratedD1();
    const authKeys = await generateRs256Keypair('kid_notice_1');
    const fcmSent: Array<Record<string, unknown>> = [];
    const stub = createFakeFirestoreRest(payload => fcmSent.push(payload));

    let currentNowMs = Date.UTC(2026, 10, 30, 12, 0, 0);
    const futureScheduleIso = new Date(currentNowMs + 60 * 60 * 1000).toISOString();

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
    const freeStudentToken = await signJwt(authKeys.privateKey, authKeys.kid, makeJwtClaims('notice_free_u', 'free@example.com', currentNowMs));
    const proMonthlyToken = await signJwt(authKeys.privateKey, authKeys.kid, makeJwtClaims('notice_pro_u', 'pro@example.com', currentNowMs));
    const proLongToken = await signJwt(authKeys.privateKey, authKeys.kid, makeJwtClaims('notice_long_u', 'long@example.com', currentNowMs));

    // Seed active subscriptions in both Firestore and D1 for proMonthly (pkg_monthly) and proLong (pkg_long_course)
    const activeExp = new Date(currentNowMs + 30 * 86400 * 1000).toISOString();
    const startIso = new Date(currentNowMs).toISOString();
    const proMonthlySub = {
      id: 'sub_n_pro_m',
      userId: 'notice_pro_u',
      studentName: 'Pro Monthly',
      studentPhone: '01711111111',
      packageId: 'pkg_monthly',
      packageNameBn: 'মাসিক',
      packageNameEn: 'Monthly',
      pricePaid: 150,
      paymentRequestId: 'trx_NM',
      paymentMethod: 'bKash' as const,
      transactionId: 'NM1',
      activatedAt: startIso,
      expiresAt: activeExp,
      validityType: 'days' as const,
      status: 'active' as const,
      createdAt: startIso
    };
    const proLongSub = {
      id: 'sub_n_pro_l',
      userId: 'notice_long_u',
      studentName: 'Pro Long',
      studentPhone: '01722222222',
      packageId: 'pkg_long_course',
      packageNameBn: 'লং কোর্স',
      packageNameEn: 'Long Course',
      pricePaid: 999,
      paymentRequestId: 'trx_NL',
      paymentMethod: 'Nagad' as const,
      transactionId: 'NL1',
      activatedAt: startIso,
      expiresAt: activeExp,
      validityType: 'days' as const,
      status: 'active' as const,
      createdAt: startIso
    };
    stub.seedDoc('subscriptions', proMonthlySub.id, proMonthlySub as unknown as Record<string, unknown>);
    stub.seedDoc('subscriptions', proLongSub.id, proLongSub as unknown as Record<string, unknown>);
    await upsertSubscriptionD1(db, proMonthlySub, true);
    await upsertSubscriptionD1(db, proLongSub, true);

    // Non-owner blocked on admin notice routes
    assert.equal((await handler(new Request('https://api.example.com/api/admin/notices'), env)).status, 401);
    assert.equal(
      (
        await handler(
          new Request('https://api.example.com/api/admin/notices', {
            headers: { Authorization: `Bearer ${freeStudentToken}` }
          }),
          env
        )
      ).status,
      403
    );

    // Establish student sessions
    const makeSession = async (token: string) => {
      const r = await handler(
        new Request('https://api.example.com/api/auth/session', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceInfo: 'Browser/1.0' })
        }),
        env
      );
      return ((await r.json()) as { sessionId: string }).sessionId;
    };
    const sidFree = await makeSession(freeStudentToken);
    const sidProM = await makeSession(proMonthlyToken);
    const sidProL = await makeSession(proLongToken);

    // Owner creates 5 notices covering draft, scheduled, all-pinned, free-only, and pkg_monthly-only
    const postNotice = async (payload: Record<string, unknown>, customEnv = env) => {
      const r = await handler(
        new Request('https://api.example.com/api/admin/notices', {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }),
        customEnv
      );
      assert.equal(r.status, 200);
      return (await r.json()) as any;
    };

    const nAll = (await postNotice({
      id: 'notice_all_pinned',
      titleBn: 'গুরুত্বপূর্ণ সাধারণ নোটিশ',
      titleEn: 'Important General Notice',
      messageBn: 'সকল শিক্ষার্থীর জন্য জরুরি বিজ্ঞপ্তি।',
      messageEn: 'Urgent announcement for all students.',
      category: 'important_notice',
      audienceType: 'all',
      status: 'published',
      isPinned: true,
      sendPush: true
    })).notice;
    assert.equal(nAll.isPinned, true);

    await postNotice({
      id: 'notice_free_only',
      titleBn: 'ফ্রি স্টুডেন্ট অফার',
      titleEn: 'Free Student Offer',
      messageBn: 'শুধুমাত্র ফ্রি ব্যবহারকারীদের জন্য।',
      messageEn: 'Only for free students.',
      category: 'special_announcement',
      audienceType: 'free',
      status: 'published'
    });

    await postNotice({
      id: 'notice_pkg_monthly',
      titleBn: 'মাসিক প্যাক আপডেট',
      titleEn: 'Monthly Pack Update',
      messageBn: 'শুধুমাত্র মাসিক সাবস্ক্রাইবারদের জন্য।',
      messageEn: 'Only for monthly pack subscribers.',
      category: 'payment_notice',
      audienceType: 'package',
      audiencePackageId: 'pkg_monthly',
      status: 'published'
    });

    await postNotice({
      id: 'notice_draft',
      titleBn: 'খসড়া নোটিশ',
      titleEn: 'Draft Notice',
      messageBn: 'প্রকাশিত হয়নি।',
      messageEn: 'Not published yet.',
      category: 'general_announcement',
      audienceType: 'all',
      status: 'draft'
    });

    await postNotice({
      id: 'notice_scheduled',
      titleBn: 'শিডিউলড নোটিশ',
      titleEn: 'Scheduled Notice',
      messageBn: 'ভবিষ্যতে প্রকাশিত হবে।',
      messageEn: 'Will publish in 1 hour.',
      category: 'exam_announcement',
      audienceType: 'all',
      status: 'scheduled',
      scheduledAt: futureScheduleIso
    });

    // Register FCM tokens for free and proMonthly students
    const regTokRes = await handler(
      new Request('https://api.example.com/api/notifications/token', {
        method: 'POST',
        headers: { Authorization: `Bearer ${freeStudentToken}`, 'x-session-id': sidFree, 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'fcm_token_free_student_12345', platform: 'web' })
      }),
      env
    );
    assert.equal(regTokRes.status, 200);

    // Check Free Student feed (sees notice_all_pinned + notice_free_only; does NOT see draft, future scheduled, or pkg_monthly)
    const freeFeedRes = await handler(
      new Request('https://api.example.com/api/notices', {
        headers: { Authorization: `Bearer ${freeStudentToken}`, 'x-session-id': sidFree }
      }),
      env
    );
    assert.equal(freeFeedRes.status, 200);
    const freeFeed = (await freeFeedRes.json()) as any;
    assert.deepEqual(
      freeFeed.notices.map((n: any) => n.id),
      ['notice_all_pinned', 'notice_free_only']
    );
    assert.equal(freeFeed.unreadCount, 2);

    // Check Pro Monthly student feed (sees notice_all_pinned + notice_pkg_monthly)
    const proMFeed = (await (await handler(
      new Request('https://api.example.com/api/notices', {
        headers: { Authorization: `Bearer ${proMonthlyToken}`, 'x-session-id': sidProM }
      }),
      env
    )).json()) as any;
    assert.deepEqual(proMFeed.notices.map((n: any) => n.id), ['notice_all_pinned', 'notice_pkg_monthly']);

    // Check Pro Long student feed (sees ONLY notice_all_pinned)
    const proLFeed = (await (await handler(
      new Request('https://api.example.com/api/notices', {
        headers: { Authorization: `Bearer ${proLongToken}`, 'x-session-id': sidProL }
      }),
      env
    )).json()) as any;
    assert.deepEqual(proLFeed.notices.map((n: any) => n.id), ['notice_all_pinned']);

    // Mark notice read (idempotent) & verify unreadCount + admin readCount
    const read1 = (await (await handler(
      new Request('https://api.example.com/api/notices/notice_all_pinned/read', {
        method: 'POST',
        headers: { Authorization: `Bearer ${freeStudentToken}`, 'x-session-id': sidFree }
      }),
      env
    )).json()) as any;
    assert.equal(read1.alreadyRead, false);

    const read2 = (await (await handler(
      new Request('https://api.example.com/api/notices/notice_all_pinned/read', {
        method: 'POST',
        headers: { Authorization: `Bearer ${freeStudentToken}`, 'x-session-id': sidFree }
      }),
      env
    )).json()) as any;
    assert.equal(read2.alreadyRead, true);

    const freeFeedAfterRead = (await (await handler(
      new Request('https://api.example.com/api/notices', {
        headers: { Authorization: `Bearer ${freeStudentToken}`, 'x-session-id': sidFree }
      }),
      env
    )).json()) as any;
    assert.equal(freeFeedAfterRead.unreadCount, 1);

    // Admin list shows readCount === 1 and accurate stats
    const adminList = (await (await handler(
      new Request('https://api.example.com/api/admin/notices', {
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    )).json()) as any;
    assert.equal(adminList.stats.total, 5);
    assert.equal(adminList.stats.published, 3);
    assert.equal(adminList.stats.scheduled, 1);
    assert.equal(adminList.stats.draft, 1);
    assert.equal(adminList.stats.totalReads, 1);

    // Unpublish hides notice immediately; delete removes it completely
    const unpubRes = await handler(
      new Request('https://api.example.com/api/admin/notices/notice_free_only/unpublish', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(unpubRes.status, 200);

    // Advance time by 2 hours -> notice_scheduled becomes visible automatically!
    currentNowMs += 2 * 60 * 60 * 1000;
    const ownerTokenLater = await signJwt(authKeys.privateKey, authKeys.kid, makeJwtClaims(OWNER_ADMIN_UID, OWNER_ADMIN_EMAIL, currentNowMs));
    const freeTokenLater = await signJwt(authKeys.privateKey, authKeys.kid, makeJwtClaims('notice_free_u', 'free@example.com', currentNowMs));

    const freeFeedLater = (await (await handler(
      new Request('https://api.example.com/api/notices', {
        headers: { Authorization: `Bearer ${freeTokenLater}`, 'x-session-id': sidFree }
      }),
      env
    )).json()) as any;
    assert.deepEqual(freeFeedLater.notices.map((n: any) => n.id), ['notice_all_pinned', 'notice_scheduled']);

    // Delete notice_scheduled
    const delRes = await handler(
      new Request('https://api.example.com/api/admin/notices/notice_scheduled', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${ownerTokenLater}` }
      }),
      env
    );
    assert.equal(delRes.status, 200);

    // Optional FCM dispatch when FCM_LEGACY_SERVER_KEY is configured + deduplication on re-publish
    const pushEnv: WorkerEnv = { ...env, FCM_LEGACY_SERVER_KEY: 'legacy-fcm-test-key' };
    const pushNoticeRes = await handler(
      new Request('https://api.example.com/api/admin/notices', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerTokenLater}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'notice_push_dedup',
          titleBn: 'পুশ নোটিশ',
          titleEn: 'Push Notice',
          messageBn: 'পুশ ডেলিভারি টেস্ট।',
          messageEn: 'Push delivery test.',
          category: 'important_notice',
          audienceType: 'all',
          status: 'published',
          sendPush: true
        })
      }),
      pushEnv
    );
    const pushJson = (await pushNoticeRes.json()) as any;
    assert.equal(pushJson.pushSummary.attempted, 1);
    assert.equal(pushJson.pushSummary.sent, 1);
    assert.equal(fcmSent.length, 1);

    // Re-publish same notice should NOT re-send duplicate push to the same user/token
    const repubRes = await handler(
      new Request('https://api.example.com/api/admin/notices/notice_push_dedup/publish', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerTokenLater}` }
      }),
      pushEnv
    );
    const repubJson = (await repubRes.json()) as any;
    assert.equal(repubJson.pushSummary.attempted, 0);
    assert.equal(fcmSent.length, 1);
  });

  test('2. Express parity: server.ts admin notice CRUD, audience filtering & read tracking', async () => {
    const fakeStore = new Map<string, Record<string, unknown>>();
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
      tok_stud: { uid: 'exp_notice_stud', email: 'stud@example.com', emailVerified: true, signInProvider: 'password', name: 'Stud' }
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

      // Student forbidden on admin notice create
      const forbidRes = await fetch(`${baseUrl}/api/admin/notices`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_stud', 'Content-Type': 'application/json' },
        body: JSON.stringify({ titleBn: 'x', messageBn: 'y' })
      });
      assert.equal(forbidRes.status, 403);

      // Owner creates published all-audience notice
      const createRes = await fetch(`${baseUrl}/api/admin/notices`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'exp_n_1',
          titleBn: 'এক্সপ্রেস নোটিশ',
          titleEn: 'Express Notice',
          messageBn: 'পরীক্ষার সময়সূচি আপডেট।',
          messageEn: 'Exam schedule updated.',
          category: 'exam_announcement',
          audienceType: 'all',
          status: 'published',
          isPinned: true
        })
      });
      assert.equal(createRes.status, 200);

      const feedRes = await fetch(`${baseUrl}/api/notices`, {
        headers: { Authorization: 'Bearer tok_stud', 'x-session-id': sessionId }
      });
      const feed = (await feedRes.json()) as any;
      assert.equal(feed.notices.length, 1);
      assert.equal(feed.unreadCount, 1);

      const readRes = await fetch(`${baseUrl}/api/notices/exp_n_1/read`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_stud', 'x-session-id': sessionId }
      });
      assert.equal(readRes.status, 200);

      const adminList = (await (await fetch(`${baseUrl}/api/admin/notices`, {
        headers: { Authorization: 'Bearer tok_owner' }
      })).json()) as any;
      assert.equal(adminList.notices[0].readCount, 1);
    } finally {
      await new Promise<void>(resolve => srv.close(() => resolve()));
    }
  });
});
