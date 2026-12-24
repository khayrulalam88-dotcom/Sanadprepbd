import test, { describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  EXPECTED_FIREBASE_DATABASE_ID,
  EXPECTED_FIREBASE_PROJECT_ID,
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
import {
  decodeDocumentFields,
  encodeDocumentFields,
  type FirestoreRestValue
} from '../worker/firestoreRest.ts';
import { createWorkerHandler } from '../worker/index.ts';
import {
  COMPLIMENTARY_CANONICAL_PACKAGE_IDS,
  FREE_TRIAL_DURATION_MS,
  type ComplimentaryPackageAccess,
  type FreeTrialAccess,
  type UserSubscription
} from '../src/types/index.ts';
import {
  buildFreeTrialAccessSummary,
  evaluatePackageAccess,
  isComplimentaryAccessActive
} from '../src/utils/packageAccess.ts';
import {
  createMemoryMirror,
  resolveExpressPackageAccess
} from '../server/services/firestoreBackend.ts';

class SqliteD1Adapter implements D1Database {
  readonly sqlite: DatabaseSync;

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
  }

  async exec(query: string): Promise<D1ExecResult> {
    const start = Date.now();
    this.sqlite.exec(query);
    return { count: 1, duration: Date.now() - start };
  }
}

async function createAllMigratedTestD1(): Promise<SqliteD1Adapter> {
  const db = new SqliteD1Adapter();
  const migFiles = [
    '0001_initial_edge_state.sql',
    '0002_question_bank_cache.sql',
    '0003_keyless_edge_collections.sql',
    '0004_previous_year_question_bank.sql',
    '0005_features_pyq_notices_discounts_packages.sql',
    '0006_phase2_practice_favourites_soft_delete.sql',
    '0007_unified_qb_and_favourites_support.sql',
    '0008_master_platform_features.sql',
    '0009_universal_free_trial.sql',
    '0010_complimentary_package_access.sql'
  ];
  for (const file of migFiles) {
    await db.exec(fs.readFileSync(path.resolve(`worker/migrations/${file}`), 'utf-8'));
  }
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
  const exportedPriv = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  const b64Priv = Buffer.from(exportedPriv).toString('base64');
  const wrapped = b64Priv.match(/.{1,64}/g)?.join('\n') || b64Priv;
  return {
    kid,
    privateKey: pair.privateKey,
    jwk: { ...exportedPub, kid, alg: 'RS256', use: 'sig' },
    pkcs8Pem: `-----BEGIN PRIVATE KEY-----\n${wrapped}\n-----END PRIVATE KEY-----`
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

function createCompFirestoreStub() {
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

  const setDoc = (col: string, id: string, data: Record<string, unknown>) => {
    getCol(col).set(id, { ...data });
  };

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method || 'GET').toUpperCase();
    assert.ok(url.startsWith(expectedPrefix), `Invalid Firestore REST database target: ${url}`);
    const restPath = url.slice(expectedPrefix.length);

    if (restPath === ':commit' && method === 'POST') {
      const parsed = JSON.parse(String(init?.body || '{}')) as {
        writes?: Array<{
          update?: { name: string; fields?: Record<string, unknown> };
          delete?: string;
        }>;
      };
      for (const w of parsed.writes || []) {
        if (w.delete) {
          const [col, rawId] = w.delete.split('/documents/')[1].split('/');
          getCol(col).delete(decodeURIComponent(rawId));
          continue;
        }
        if (w.update) {
          const [col, rawId] = w.update.name.split('/documents/')[1].split('/');
          getCol(col).set(
            decodeURIComponent(rawId),
            decodeDocumentFields(w.update.fields as Record<string, FirestoreRestValue> | undefined)
          );
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (restPath === ':batchGet' && method === 'POST') {
      const parsed = JSON.parse(String(init?.body || '{}')) as { documents?: string[] };
      const items = (parsed.documents || []).map(fullName => {
        const [col, rawId] = fullName.split('/documents/')[1].split('/');
        const docId = decodeURIComponent(rawId);
        const found = getCol(col).get(docId);
        if (!found) return { missing: fullName };
        const { __createTime, ...fieldsData } = found as Record<string, unknown>;
        return {
          found: {
            name: fullName,
            createTime: typeof __createTime === 'string' ? __createTime : undefined,
            fields: encodeDocumentFields(fieldsData)
          }
        };
      });
      return new Response(JSON.stringify(items), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (restPath === ':runQuery' && method === 'POST') {
      const parsed = JSON.parse(String(init?.body || '{}')) as {
        structuredQuery?: {
          from?: Array<{ collectionId: string }>;
          where?: { fieldFilter?: { field: { fieldPath: string }; op: string; value: FirestoreRestValue } };
          limit?: number;
        };
      };
      const col = parsed.structuredQuery?.from?.[0]?.collectionId || '';
      let rows = Array.from(getCol(col).entries()).map(([id, data]) => ({ id, data }));
      const ff = parsed.structuredQuery?.where?.fieldFilter;
      if (ff && ff.op === 'EQUAL') {
        const targetVal = decodeDocumentFields({ v: ff.value }).v;
        rows = rows.filter(r => r.data[ff.field.fieldPath] === targetVal);
      }
      if (parsed.structuredQuery?.limit !== undefined) {
        rows = rows.slice(0, parsed.structuredQuery.limit);
      }
      return new Response(
        JSON.stringify(
          rows.map(r => {
            const { __createTime, ...fieldsData } = r.data as Record<string, unknown>;
            return {
              document: {
                name: `${expectedPrefix}/${col}/${r.id}`,
                createTime: typeof __createTime === 'string' ? __createTime : undefined,
                fields: encodeDocumentFields(fieldsData)
              }
            };
          })
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (method === 'GET' && restPath.startsWith('/')) {
      const [pathPart, queryPart] = restPath.slice(1).split('?');
      const segments = pathPart.split('/').filter(Boolean);
      if (segments.length === 1) {
        const col = segments[0];
        const qs = new URLSearchParams(queryPart || '');
        const pageSize = Number(qs.get('pageSize') || '500');
        const offset = Number(qs.get('pageToken') || '0');
        const entries = Array.from(getCol(col).entries()).sort(([a], [b]) => a.localeCompare(b));
        const slice = entries.slice(offset, offset + pageSize);
        const nextPageToken = offset + slice.length < entries.length ? String(offset + slice.length) : undefined;
        return new Response(
          JSON.stringify({
            documents: slice.map(([id, data]) => {
              const { __createTime, ...fieldsData } = data as Record<string, unknown>;
              return {
                name: `${expectedPrefix}/${col}/${encodeURIComponent(id)}`,
                createTime: typeof __createTime === 'string' ? __createTime : undefined,
                fields: encodeDocumentFields(fieldsData)
              };
            }),
            ...(nextPageToken ? { nextPageToken } : {})
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (segments.length === 2) {
        const [col, rawDocId] = segments;
        const found = getCol(col).get(decodeURIComponent(rawDocId));
        if (!found) {
          return new Response(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND' } }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' }
          });
        }
        const { __createTime, ...fieldsData } = found as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            name: `${expectedPrefix}/${col}/${rawDocId}`,
            createTime: typeof __createTime === 'string' ? __createTime : undefined,
            fields: encodeDocumentFields(fieldsData)
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }

    throw new Error(`Unhandled Complimentary Test Firestore call: ${method} ${url}`);
  };

  return { fetchImpl, setDoc, getCol };
}

describe('Sanad Prep BD — Owner Admin Complimentary Package Access', async () => {
  const keyPair = await generateRs256Keypair('comp_kid_1');
  let baseSec = Math.floor(Date.now() / 1000);
  let virtualNowMs = baseSec * 1000;

  async function issueToken(claims: Record<string, unknown>) {
    return signJwt(keyPair.privateKey, keyPair.kid, {
      aud: EXPECTED_FIREBASE_PROJECT_ID,
      iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
      iat: Math.floor(virtualNowMs / 1000) - 30,
      exp: Math.floor(virtualNowMs / 1000) + 3600,
      email_verified: true,
      firebase: { sign_in_provider: 'password' },
      ...claims
    });
  }

  beforeEach(() => {
    clearFirebaseJwksCacheForTests();
    baseSec = Math.floor(Date.now() / 1000);
    virtualNowMs = baseSec * 1000;
  });

  test('1. Access matrix enables all 5 capabilities for all 4 canonical complimentary packages and obeys precedence', () => {
    const startMs = Date.UTC(2026, 4, 1, 10, 0, 0);
    const trial: FreeTrialAccess = buildFreeTrialAccessSummary({
      registeredAt: new Date(startMs).toISOString(),
      activatedAt: new Date(startMs).toISOString(),
      expiresAt: new Date(startMs + FREE_TRIAL_DURATION_MS).toISOString(),
      trialGranted: true,
      nowMs: startMs + 60_000
    });

    for (const pkgId of COMPLIMENTARY_CANONICAL_PACKAGE_IDS) {
      const comp: ComplimentaryPackageAccess = {
        id: 'stu_1',
        userId: 'stu_1',
        studentName: 'Test Student',
        studentEmail: 'stu1@example.com',
        studentPhone: '01710000001',
        packageId: pkgId,
        packageNameBn: pkgId,
        packageNameEn: pkgId,
        status: 'active',
        durationDays: 30,
        startedAt: new Date(startMs).toISOString(),
        expiresAt: new Date(startMs + 30 * 86400_000).toISOString(),
        grantedByUid: OWNER_ADMIN_UID,
        grantedByEmail: 'khayrulalam88@gmail.com',
        grantedAt: new Date(startMs).toISOString(),
        updatedAt: new Date(startMs).toISOString(),
        source: 'admin_complimentary',
        isComplimentary: true
      };

      assert.equal(isComplimentaryAccessActive(comp, startMs + 1000), true);
      const profile = evaluatePackageAccess({
        isOwner: false,
        complimentaryAccess: comp,
        freeTrial: trial,
        nowMs: startMs + 1000
      });
      assert.equal(profile.hasActiveAccess, true);
      assert.equal(profile.isComplimentaryAccess, true);
      assert.equal(profile.accessSource, 'complimentary');
      assert.equal(profile.packageId, pkgId);
      assert.equal(profile.fullMock, true);
      assert.equal(profile.questionBank, true);
      assert.equal(profile.subjectPractice, true);
      assert.equal(profile.pyqPractice, true);
      assert.equal(profile.favourites, true);
    }

    // Paid subscription still takes strict precedence over complimentary
    const paidSub: UserSubscription = {
      id: 'sub_1',
      userId: 'stu_1',
      studentName: 'Test Student',
      studentPhone: '01710000001',
      packageId: 'pkg_exam_pass',
      packageNameBn: 'এক্সাম পাস',
      packageNameEn: 'Exam Pass',
      pricePaid: 500,
      paymentRequestId: 'req_1',
      paymentMethod: 'bKash',
      transactionId: 'TRXCOMP001',
      validityType: 'days',
      status: 'active',
      activatedAt: new Date(startMs).toISOString(),
      expiresAt: new Date(startMs + 90 * 86400_000).toISOString(),
      createdAt: new Date(startMs).toISOString()
    };
    const compRecord: ComplimentaryPackageAccess = {
      id: 'stu_1',
      userId: 'stu_1',
      studentName: 'Test Student',
      studentEmail: 'stu1@example.com',
      studentPhone: '01710000001',
      packageId: 'pkg_monthly',
      packageNameBn: 'মান্থলি',
      packageNameEn: 'Monthly',
      status: 'active',
      durationDays: 30,
      startedAt: new Date(startMs).toISOString(),
      expiresAt: new Date(startMs + 30 * 86400_000).toISOString(),
      grantedByUid: OWNER_ADMIN_UID,
      grantedByEmail: 'khayrulalam88@gmail.com',
      grantedAt: new Date(startMs).toISOString(),
      updatedAt: new Date(startMs).toISOString(),
      source: 'admin_complimentary',
      isComplimentary: true
    };
    const paidWins = evaluatePackageAccess({
      isOwner: false,
      activeSubscription: paidSub,
      complimentaryAccess: compRecord,
      freeTrial: trial,
      nowMs: startMs + 1000
    });
    assert.equal(paidWins.accessSource, 'paid');
    assert.equal(paidWins.isComplimentaryAccess, false);
    assert.equal(paidWins.packageId, 'pkg_exam_pass');
  });

  test('2. Express access resolver mirrors complimentary activation, expiration, and revocation without touching paid subs', async () => {
    const mirror = createMemoryMirror();
    const uid = 'stu_express_comp';
    const nowMs = Date.UTC(2026, 4, 2, 12, 0, 0);
    mirror.complimentaryAccess[uid] = {
      id: uid,
      userId: uid,
      studentName: 'Express Comp Student',
      studentEmail: 'comp@example.com',
      studentPhone: '01712345678',
      packageId: 'pkg_long_course',
      packageNameBn: 'লং কোর্স',
      packageNameEn: 'Long Course',
      status: 'active',
      durationDays: 14,
      startedAt: new Date(nowMs - 86400_000).toISOString(),
      expiresAt: new Date(nowMs + 13 * 86400_000).toISOString(),
      grantedByUid: OWNER_ADMIN_UID,
      grantedByEmail: 'khayrulalam88@gmail.com',
      grantedAt: new Date(nowMs - 86400_000).toISOString(),
      updatedAt: new Date(nowMs - 86400_000).toISOString(),
      source: 'admin_complimentary',
      isComplimentary: true
    };

    const activeRes = await resolveExpressPackageAccess(
      uid,
      false,
      mirror,
      undefined,
      true,
      false,
      nowMs
    );
    assert.equal(activeRes.access.isComplimentaryAccess, true);
    assert.equal(activeRes.access.packageId, 'pkg_long_course');
    assert.equal(activeRes.access.fullMock, true);
    assert.equal(activeRes.access.favourites, true);

    // Revoke in mirror -> falls back to permanent free tier (fullMock false, CPC/SRA only, accessSource: 'free')
    mirror.complimentaryAccess[uid] = {
      ...mirror.complimentaryAccess[uid]!,
      status: 'revoked',
      revokedAt: new Date(nowMs).toISOString()
    };
    const revokedRes = await resolveExpressPackageAccess(
      uid,
      false,
      mirror,
      undefined,
      true,
      false,
      nowMs
    );
    assert.equal(revokedRes.access.accessSource, 'free');
    assert.equal(revokedRes.access.isComplimentaryAccess, false);
    assert.equal(revokedRes.access.fullMock, false);
    assert.deepEqual(revokedRes.access.allowedSubjectIds, ['sub_cpc', 'sub_sra']);
  });

  test('3. Worker HTTP complimentary flow enforces Owner-only access, grant, duplicate conflict, replace, extend, revoke, and zero revenue inflation', async () => {
    const db = await createAllMigratedTestD1();
    const fsStub = createCompFirestoreStub();

    const studentUid = 'stu_comp_target_1';
    fsStub.setDoc('users', studentUid, {
      uid: studentUid,
      name: 'কামরুল হাসান',
      email: 'kamrul.comp@example.com',
      phone: '01755551111',
      role: 'student',
      subscriptionStatus: 'free',
      createdAt: new Date(virtualNowMs - 10 * 86400_000).toISOString()
    });

    const newestStudentUid = 'stu_comp_target_2';
    fsStub.setDoc('users', newestStudentUid, {
      uid: newestStudentUid,
      name: 'নতুন শিক্ষার্থী',
      email: 'newest.comp@example.com',
      phone: '01755552222',
      role: 'student',
      subscriptionStatus: 'free',
      createdAt: new Date(virtualNowMs - 1 * 86400_000).toISOString()
    });

    const handler = createWorkerHandler({
      jwksFetcher: async () => ({ keys: [keyPair.jwk], maxAgeSeconds: 300 }),
      fetchImpl: fsStub.fetchImpl,
      nowMsFn: () => virtualNowMs
    });

    const env: WorkerEnv = {
      DB: db,
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_DATABASE_ID: EXPECTED_FIREBASE_DATABASE_ID,
      FIREBASE_AUTH: {
        fetch: async () => new Response('{}', { status: 403 })
      } as NonNullable<WorkerEnv['FIREBASE_AUTH']>,
      ENVIRONMENT: 'production'
    };

    const ownerToken = await issueToken({
      sub: OWNER_ADMIN_UID,
      email: 'khayrulalam88@gmail.com',
      firebase: { sign_in_provider: 'google.com' }
    });
    const studentToken = await issueToken({
      sub: studentUid,
      email: 'kamrul.comp@example.com',
      name: 'কামরুল হাসান',
      firebase: { sign_in_provider: 'password' }
    });

    // Non-owner cannot search students or grant complimentary access
    const nonOwnerSearch = await handler(
      new Request('https://sanadprepbd.com/api/admin/students/search?q=kamrul', {
        method: 'GET',
        headers: { Authorization: `Bearer ${studentToken}` }
      }),
      env
    );
    assert.equal(nonOwnerSearch.status, 403);

    const nonOwnerGrant = await handler(
      new Request('https://sanadprepbd.com/api/admin/complimentary-access/grant', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ userId: studentUid, packageId: 'pkg_monthly', durationDays: 30 })
      }),
      env
    );
    assert.equal(nonOwnerGrant.status, 403);

    // Owner searches for registered student
    const searchRes = await handler(
      new Request('https://sanadprepbd.com/api/admin/students/search?q=kamrul', {
        method: 'GET',
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(searchRes.status, 200, await searchRes.clone().text());
    const searchData = (await searchRes.json()) as { students: Array<{ uid: string; email: string }> };
    assert.ok(searchData.students.some(s => s.uid === studentUid));

    const allSearchRes = await handler(
      new Request('https://sanadprepbd.com/api/admin/students/search', {
        method: 'GET',
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );

    assert.equal(allSearchRes.status, 200);
    const allSearchData = (await allSearchRes.json()) as {
      students: Array<{ uid: string; registeredAt: string | null; emailVerified: boolean | null }>;
      authDirectoryPartial: boolean;
    };
    assert.equal(allSearchData.authDirectoryPartial, true);
    assert.equal(allSearchData.students.find(s => s.uid === studentUid)?.emailVerified, null);

    const oldStudentIndex = allSearchData.students.findIndex(
      s => s.uid === studentUid
    );
    const newestStudentIndex = allSearchData.students.findIndex(
      s => s.uid === newestStudentUid
    );

    assert.ok(oldStudentIndex >= 0, 'Existing Firestore student should be listed');
    assert.ok(newestStudentIndex >= 0, 'Newest Firestore student should be listed');
    assert.ok(
      newestStudentIndex < oldStudentIndex,
      'Newest registered student should appear first'
    );

    // Cannot grant complimentary access to Owner Admin self
    const selfGrantRes = await handler(
      new Request('https://sanadprepbd.com/api/admin/complimentary-access/grant', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ userId: OWNER_ADMIN_UID, packageId: 'pkg_monthly', durationDays: 30 })
      }),
      env
    );
    assert.equal(selfGrantRes.status, 400);

    // Owner grants pkg_long_course for 45 days
    const grantRes = await handler(
      new Request('https://sanadprepbd.com/api/admin/complimentary-access/grant', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          userId: studentUid,
          packageId: 'pkg_long_course',
          durationDays: 45,
          notes: 'Scholarship beneficiary'
        })
      }),
      env
    );
    assert.equal(grantRes.status, 200);
    const grantPayload = (await grantRes.json()) as {
      success: boolean;
      action: string;
      complimentaryAccess: ComplimentaryPackageAccess;
    };
    assert.equal(grantPayload.success, true);
    assert.equal(grantPayload.action, 'GRANT');
    assert.equal(grantPayload.complimentaryAccess.packageId, 'pkg_long_course');
    assert.equal(grantPayload.complimentaryAccess.durationDays, 45);
    assert.equal(grantPayload.complimentaryAccess.isComplimentary, true);

    // Student logs in -> /api/auth/session reflects active complimentary package
    const sessionCreate = await handler(
      new Request('https://sanadprepbd.com/api/auth/session', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ deviceLabel: 'TestBrowser' })
      }),
      env
    );
    assert.equal(sessionCreate.status, 200);
    const createPayload = (await sessionCreate.json()) as {
      sessionId: string;
      complimentaryAccess?: ComplimentaryPackageAccess | null;
    };
    assert.equal(createPayload.complimentaryAccess?.packageId, 'pkg_long_course');

    // Duplicate grant without replace mode returns 409 conflict
    const dupGrant = await handler(
      new Request('https://sanadprepbd.com/api/admin/complimentary-access/grant', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ userId: studentUid, packageId: 'pkg_exam_pass', durationDays: 60 })
      }),
      env
    );
    assert.equal(dupGrant.status, 409);

    // Replace active complimentary package with pkg_exam_pass
    const replaceGrant = await handler(
      new Request('https://sanadprepbd.com/api/admin/complimentary-access/grant', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          userId: studentUid,
          packageId: 'pkg_exam_pass',
          durationDays: 60,
          mode: 'replace'
        })
      }),
      env
    );
    assert.equal(replaceGrant.status, 200);
    const replacePayload = (await replaceGrant.json()) as {
      action: string;
      complimentaryAccess: ComplimentaryPackageAccess;
    };
    assert.equal(replacePayload.action, 'REPLACE');
    assert.equal(replacePayload.complimentaryAccess.packageId, 'pkg_exam_pass');

    // Extend by 15 days
    const extendRes = await handler(
      new Request('https://sanadprepbd.com/api/admin/complimentary-access/extend', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ userId: studentUid, additionalDays: 15 })
      }),
      env
    );
    assert.equal(extendRes.status, 200);
    const extendPayload = (await extendRes.json()) as {
      complimentaryAccess: ComplimentaryPackageAccess;
    };
    assert.equal(extendPayload.complimentaryAccess.durationDays, 75);

    // Dashboard stats must NOT inflate paid revenue from complimentary access
    const statsRes = await handler(
      new Request('https://sanadprepbd.com/api/admin/dashboard-stats', {
        method: 'GET',
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(statsRes.status, 200);
    const statsData = (await statsRes.json()) as { totalVerifiedRevenue: number };
    assert.equal(statsData.totalVerifiedRevenue, 0);

    // Revoke complimentary access
    const revokeRes = await handler(
      new Request('https://sanadprepbd.com/api/admin/complimentary-access/revoke', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ userId: studentUid, reason: 'Completed pilot grant' })
      }),
      env
    );
    assert.equal(revokeRes.status, 200);

    // Extending a revoked record fails with 409
    const extendRevokedRes = await handler(
      new Request('https://sanadprepbd.com/api/admin/complimentary-access/extend', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ userId: studentUid, additionalDays: 10 })
      }),
      env
    );
    assert.equal(extendRevokedRes.status, 409);

    // Student session status sees revoked status (no active complimentary access)
    const statusAfterRevoke = await handler(
      new Request('https://sanadprepbd.com/api/auth/session/status', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'x-session-id': createPayload.sessionId
        }
      }),
      env
    );
    assert.equal(statusAfterRevoke.status, 200);
    const statusPayload = (await statusAfterRevoke.json()) as {
      complimentaryAccess?: ComplimentaryPackageAccess | null;
    };
    assert.ok(!statusPayload.complimentaryAccess || statusPayload.complimentaryAccess.status === 'revoked');

    // Audit trail contains GRANT, REPLACE, EXTEND, REVOKE entries
    const listRes = await handler(
      new Request(`https://sanadprepbd.com/api/admin/complimentary-access?userId=${encodeURIComponent(studentUid)}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()) as { auditLogs: Array<{ action: string }> };
    const actions = listData.auditLogs.map(a => a.action);
    assert.ok(actions.includes('GRANT'));
    assert.ok(actions.includes('REPLACE'));
    assert.ok(actions.includes('EXTEND'));
    assert.ok(actions.includes('REVOKE'));
  });
});
