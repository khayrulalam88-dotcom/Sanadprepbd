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
  FREE_TRIAL_DURATION_MS,
  FREE_TRIAL_PACKAGE_ID,
  type FreeTrialAccess,
  type UserSubscription
} from '../src/types/index.ts';
import {
  FREE_ACCESS_ALLOWED_SUBJECT_IDS,
  buildFreeTrialAccessSummary,
  evaluatePackageAccess,
  isFreeTrialActive,
  isSubjectAccessible
} from '../src/utils/packageAccess.ts';
import { INITIAL_EXAMS, SUBJECT_PRACTICE_TESTS } from '../src/data/initialExams.ts';
import {
  createMemoryMirror,
  provisionOrGetFreeTrialExpress,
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
    '0009_universal_free_trial.sql'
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

function createTrialFirestoreStub() {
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

    throw new Error(`Unhandled Trial Test Firestore call: ${method} ${url}`);
  };

  return { fetchImpl, setDoc, getCol };
}

describe('Sanad Prep BD — Permanent Free CPC/SRA Access, Three Free Model Tests & Demo Exam Removal', async () => {
  const keyPair = await generateRs256Keypair('trial_kid_1');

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

  test('1. Permanent free CPC/SRA access is independent of obsolete trial records; paid packages unlock all capabilities', () => {
    const startMs = Date.UTC(2026, 4, 1, 10, 0, 0);
    const trial: FreeTrialAccess = buildFreeTrialAccessSummary({
      registeredAt: new Date(startMs).toISOString(),
      activatedAt: new Date(startMs).toISOString(),
      expiresAt: new Date(startMs + FREE_TRIAL_DURATION_MS).toISOString(),
      trialGranted: true,
      nowMs: startMs + 60_000
    });

    assert.equal(isFreeTrialActive(trial, startMs + FREE_TRIAL_DURATION_MS - 1), true);
    assert.equal(isFreeTrialActive(trial, startMs + FREE_TRIAL_DURATION_MS), false);

    // Permanent Free Student Tier: CPC/SRA learning modules are unlocked, while fullMock stays false (capped at 3 free Model Tests)
    const trialAccess = evaluatePackageAccess({
      isOwner: false,
      freeTrial: trial,
      nowMs: startMs + 3600_000
    });
    assert.equal(trialAccess.hasActiveAccess, true);
    assert.equal(trialAccess.isTrialAccess, false);
    assert.equal(trialAccess.packageId, null);
    assert.equal(trialAccess.accessLevel, 'free');
    assert.deepEqual(
      {
        fullMock: trialAccess.fullMock,
        questionBank: trialAccess.questionBank,
        subjectPractice: trialAccess.subjectPractice,
        pyqPractice: trialAccess.pyqPractice,
        favourites: trialAccess.favourites
      },
      { fullMock: false, questionBank: true, subjectPractice: true, pyqPractice: false, favourites: true }
    );
    assert.deepEqual(trialAccess.allowedSubjectIds, [...FREE_ACCESS_ALLOWED_SUBJECT_IDS]);
    assert.equal(isSubjectAccessible(trialAccess, 'sub_cpc'), true);
    assert.equal(isSubjectAccessible(trialAccess, 'sub_sra'), true);
    assert.equal(isSubjectAccessible(trialAccess, 'sub_crpc'), false);
    assert.equal(isSubjectAccessible(trialAccess, 'sub_penal'), false);

    // Even after 72h, authenticated Free Student retains permanent CPC & SRA access (no 72h expiry)
    const after72hAccess = evaluatePackageAccess({
      isOwner: false,
      freeTrial: trial,
      nowMs: startMs + FREE_TRIAL_DURATION_MS
    });
    assert.equal(after72hAccess.hasActiveAccess, true);
    assert.equal(after72hAccess.accessLevel, 'free');
    assert.deepEqual(after72hAccess.allowedSubjectIds, [...FREE_ACCESS_ALLOWED_SUBJECT_IDS]);

    // Unauthenticated guest visitors have no active student access
    const guestAccess = evaluatePackageAccess({
      isAuthenticated: false,
      isOwner: false,
      freeTrial: trial,
      nowMs: startMs
    });
    assert.equal(guestAccess.hasActiveAccess, false);
    assert.deepEqual(
      {
        fullMock: guestAccess.fullMock,
        questionBank: guestAccess.questionBank,
        subjectPractice: guestAccess.subjectPractice,
        pyqPractice: guestAccess.pyqPractice,
        favourites: guestAccess.favourites
      },
      { fullMock: false, questionBank: false, subjectPractice: false, pyqPractice: false, favourites: false }
    );

    // Paid subscription takes strict precedence over trial even if trial is active/expired
    const activePaid: UserSubscription = {
      id: 'sub_paid_1',
      userId: 'u_paid',
      studentName: 'Paid Student',
      studentPhone: '01700000000',
      packageId: 'pkg_monthly',
      packageNameBn: 'মান্থলি',
      packageNameEn: 'Monthly Pass',
      pricePaid: 300,
      paymentRequestId: 'pr_1',
      paymentMethod: 'bKash',
      transactionId: 'TRX1',
      activatedAt: new Date(startMs).toISOString(),
      expiresAt: new Date(startMs + 30 * 86400_000).toISOString(),
      validityType: 'days',
      status: 'active',
      createdAt: new Date(startMs).toISOString()
    };
    const paidAccess = evaluatePackageAccess({
      isOwner: false,
      activeSubscription: activePaid,
      freeTrial: trial,
      nowMs: startMs + FREE_TRIAL_DURATION_MS + 10_000
    });
    assert.equal(paidAccess.hasActiveAccess, true);
    assert.equal(paidAccess.isTrialAccess, false);
    assert.equal(paidAccess.packageId, 'pkg_monthly');
    assert.equal(paidAccess.allowedSubjectIds, null);
    assert.equal(isSubjectAccessible(paidAccess, 'sub_crpc'), true);
    assert.equal(isSubjectAccessible(paidAccess, 'sub_penal'), true);
  });

  test('2. Worker never provisions a 72-hour trial; permanent CPC/SRA access survives relogin and trial tampering', async () => {
    const db = await createAllMigratedTestD1();
    const fsStub = createTrialFirestoreStub();

    // Seed D1 question bank so practice queue returns questions
    const nowIso = new Date(virtualNowMs).toISOString();
    await db
      .prepare(
        `INSERT INTO question_bank_meta (id, version, version_token, synced_at, question_count)
         VALUES ('questionBankVersion', 1, 'v_trial', ?1, 1)`
      )
      .bind(nowIso)
      .run();
    await db
      .prepare(
        `INSERT INTO question_bank_cache (
           id, subject_id, topic_id, question_bn, question_en, options_bn_json, options_en_json,
           legal_reference, difficulty, status, is_demo_sample, created_at, updated_at, synced_version
         ) VALUES (?1, 'sub_cpc', '', 'দেওয়ানী ধারা ৯?', 'CPC Sec 9?', '["ক","খ","গ","ঘ"]', '["A","B","C","D"]', 'Sec 9 CPC', 'easy', 'published', 0, ?2, ?2, 'v_trial')`
      )
      .bind('q_trial_1', nowIso)
      .run();
    await db
      .prepare(
        `INSERT INTO question_keys_cache (
           question_id, correct_option_index, explanation_bn, explanation_en, legal_reference, updated_at, synced_version
         ) VALUES ('q_trial_1', 0, 'ব্যাখ্যা', 'Exp', 'Sec 9 CPC', ?1, 'v_trial')`
      )
      .bind(nowIso)
      .run();

    const STUDENT_UID = 'new_student_uid_1';
    const STUDENT_EMAIL = 'New.Candidate+Trial@example.com';
    fsStub.setDoc('users', STUDENT_UID, {
      uid: STUDENT_UID,
      email: STUDENT_EMAIL,
      role: 'student',
      createdAt: nowIso,
      __createTime: nowIso
    });

    const env: WorkerEnv = {
      DB: db,
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_DATABASE_ID: EXPECTED_FIREBASE_DATABASE_ID,
      ENVIRONMENT: 'production'
    };

    const handler = createWorkerHandler({
      fetchImpl: fsStub.fetchImpl,
      jwksFetcher: async () => ({ keys: [keyPair.jwk], maxAgeSeconds: 300 }),
      nowMsFn: () => virtualNowMs
    });

    const token1 = await issueToken({
      sub: STUDENT_UID,
      email: STUDENT_EMAIL,
      name: 'Trial Candidate'
    });

    // Attempt client-side tampering with extended registeredAt/expiresAt in request body
    const sessRes = await handler(
      new Request('https://api.sanadprepbd.com/api/auth/session', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token1}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          userName: 'Trial Candidate',
          isNewRegistration: true,
          registeredAt: '2099-01-01T00:00:00.000Z',
          expiresAt: '2099-12-31T00:00:00.000Z'
        })
      }),
      env
    );
    assert.equal(sessRes.status, 200);
    const sessJson = (await sessRes.json()) as {
      sessionId: string;
      freeTrial: FreeTrialAccess;
    };
    assert.equal(sessJson.freeTrial.status, 'not_applicable');
    assert.equal(sessJson.freeTrial.trialGranted, false);
    assert.equal(sessJson.freeTrial.denialReason, 'FREE_TRIAL_REMOVED');
    assert.equal(sessJson.freeTrial.expiresAt, null);

    // Permanent free access allows CPC/SRA and keeps other subjects locked regardless of elapsed time
    const queueRes = await handler(
      new Request('https://api.sanadprepbd.com/api/practice/queue?subjectId=sub_cpc&limit=25', {
        headers: {
          Authorization: `Bearer ${token1}`,
          'X-Session-Id': sessJson.sessionId
        }
      }),
      env
    );
    assert.equal(queueRes.status, 200);

    const sraQueueRes = await handler(
      new Request('https://api.sanadprepbd.com/api/practice/queue?subjectId=sub_sra&limit=25', {
        headers: {
          Authorization: `Bearer ${token1}`,
          'X-Session-Id': sessJson.sessionId
        }
      }),
      env
    );
    assert.equal(sraQueueRes.status, 200);

    const lockedCrpcRes = await handler(
      new Request('https://api.sanadprepbd.com/api/practice/queue?subjectId=sub_crpc&limit=25', {
        headers: {
          Authorization: `Bearer ${token1}`,
          'X-Session-Id': sessJson.sessionId
        }
      }),
      env
    );
    assert.equal(lockedCrpcRes.status, 403);
    const lockedCrpcJson = (await lockedCrpcRes.json()) as { error: string };
    assert.equal(lockedCrpcJson.error, 'SUBJECT_LOCKED_IN_FREE_TOUR');

    const lockedPyqPenalRes = await handler(
      new Request('https://api.sanadprepbd.com/api/previous-year-practice/questions?subjectId=sub_penal', {
        headers: {
          Authorization: `Bearer ${token1}`,
          'X-Session-Id': sessJson.sessionId
        }
      }),
      env
    );
    assert.equal(lockedPyqPenalRes.status, 403);
    const lockedPyqPenalJson = (await lockedPyqPenalRes.json()) as { error: string };
    assert.equal(lockedPyqPenalJson.error, 'SUBSCRIPTION_REQUIRED');

    const favAllowedCpcRes = await handler(
      new Request('https://api.sanadprepbd.com/api/favourites?subjectId=sub_cpc', {
        headers: {
          Authorization: `Bearer ${token1}`,
          'X-Session-Id': sessJson.sessionId
        }
      }),
      env
    );
    assert.equal(favAllowedCpcRes.status, 200);

    const favLockedCrpcRes = await handler(
      new Request('https://api.sanadprepbd.com/api/favourites?subjectId=sub_crpc', {
        headers: {
          Authorization: `Bearer ${token1}`,
          'X-Session-Id': sessJson.sessionId
        }
      }),
      env
    );
    assert.equal(favLockedCrpcRes.status, 403);
    const favLockedCrpcJson = (await favLockedCrpcRes.json()) as { error: string };
    assert.equal(favLockedCrpcJson.error, 'SUBJECT_LOCKED_IN_FREE_TOUR');

    // Repeat signup with the same email receives the same permanent free tier; there is no trial allocation
    const REPEAT_UID = 'repeat_uid_2';
    const laterIso = new Date(virtualNowMs + 60_000).toISOString();
    fsStub.setDoc('users', REPEAT_UID, {
      uid: REPEAT_UID,
      email: 'new.candidate+trial@example.com',
      role: 'student',
      createdAt: laterIso,
      __createTime: laterIso
    });
    const token2 = await issueToken({
      sub: REPEAT_UID,
      email: 'new.candidate+trial@example.com',
      name: 'Repeat Email'
    });
    const repeatRes = await handler(
      new Request('https://api.sanadprepbd.com/api/auth/session', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token2}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ isNewRegistration: true })
      }),
      env
    );
    assert.equal(repeatRes.status, 200);
    const repeatJson = (await repeatRes.json()) as { freeTrial: FreeTrialAccess };
    assert.equal(repeatJson.freeTrial.trialGranted, false);
    assert.equal(repeatJson.freeTrial.status, 'not_applicable');
    assert.equal(repeatJson.freeTrial.denialReason, 'FREE_TRIAL_REMOVED');

    // Existing accounts also use the same permanent free tier without trial provisioning
    const OLD_UID = 'legacy_student_uid_3';
    fsStub.setDoc('users', OLD_UID, {
      uid: OLD_UID,
      email: 'legacy@example.com',
      role: 'student'
    });
    const tokenOld = await issueToken({ sub: OLD_UID, email: 'legacy@example.com' });
    const oldRes = await handler(
      new Request('https://api.sanadprepbd.com/api/auth/session', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenOld}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({})
      }),
      env
    );
    assert.equal(oldRes.status, 200);
    const oldJson = (await oldRes.json()) as { freeTrial: FreeTrialAccess };
    assert.equal(oldJson.freeTrial.trialGranted, false);
    assert.equal(oldJson.freeTrial.status, 'not_applicable');

    // Advance the clock well beyond 72 hours; permanent CPC/SRA access must remain unchanged
    virtualNowMs += FREE_TRIAL_DURATION_MS + 1000;
    const token1Later = await issueToken({
      sub: STUDENT_UID,
      email: STUDENT_EMAIL,
      name: 'Trial Candidate'
    });
    const expiredStatusRes = await handler(
      new Request('https://api.sanadprepbd.com/api/auth/session/status', {
        headers: {
          Authorization: `Bearer ${token1Later}`,
          'X-Session-Id': sessJson.sessionId
        }
      }),
      env
    );
    assert.equal(expiredStatusRes.status, 200);
    const expiredStatusJson = (await expiredStatusRes.json()) as { freeTrial: FreeTrialAccess };
    assert.equal(expiredStatusJson.freeTrial.status, 'not_applicable');
    assert.equal(expiredStatusJson.freeTrial.denialReason, 'FREE_TRIAL_REMOVED');

    const cpcPracticeAfter72h = await handler(
      new Request('https://api.sanadprepbd.com/api/practice/queue?subjectId=sub_cpc&limit=25', {
        headers: {
          Authorization: `Bearer ${token1Later}`,
          'X-Session-Id': sessJson.sessionId
        }
      }),
      env
    );
    assert.equal(cpcPracticeAfter72h.status, 200);

    const blockedCrpcPractice = await handler(
      new Request('https://api.sanadprepbd.com/api/practice/queue?subjectId=sub_crpc&limit=25', {
        headers: {
          Authorization: `Bearer ${token1Later}`,
          'X-Session-Id': sessJson.sessionId
        }
      }),
      env
    );
    assert.equal(blockedCrpcPractice.status, 403);
  });

  test('3. Express backend also disables trial provisioning and prioritizes paid subscriptions', async () => {
    const mirror = createMemoryMirror();
    const startMs = Date.now() - 10_000;
    const regIso = new Date(startMs).toISOString();

    mirror.users['exp_u1'] = {
      uid: 'exp_u1',
      name: 'Express Trial User',
      email: 'ExpressTrial@example.com',
      phone: '01700000000',
      role: 'student',
      subscriptionStatus: 'free',
      createdAt: regIso
    };

    const trial = await provisionOrGetFreeTrialExpress({
      uid: 'exp_u1',
      email: 'ExpressTrial@example.com',
      isOwner: false,
      isNewRegistration: true,
      mirror,
      allowMemoryFallback: true,
      useFirestoreDb: false,
      nowMs: startMs + 1000
    });
    assert.equal(trial.status, 'not_applicable');
    assert.equal(trial.trialGranted, false);
    assert.equal(trial.denialReason, 'FREE_TRIAL_REMOVED');

    const { access: accessDuring } = await resolveExpressPackageAccess(
      'exp_u1',
      false,
      mirror,
      undefined,
      true,
      false
    );
    assert.equal(accessDuring.hasActiveAccess, true);
    assert.equal(accessDuring.isTrialAccess, false);
    assert.equal(accessDuring.accessLevel, 'free');

    // Same email with different UID is denied
    mirror.users['exp_u2'] = {
      uid: 'exp_u2',
      name: 'Dup Trial User',
      email: 'expresstrial@example.com',
      phone: '01700000001',
      role: 'student',
      subscriptionStatus: 'free',
      createdAt: regIso
    };
    const dupTrial = await provisionOrGetFreeTrialExpress({
      uid: 'exp_u2',
      email: 'expresstrial@example.com',
      isOwner: false,
      isNewRegistration: true,
      mirror,
      allowMemoryFallback: true,
      useFirestoreDb: false,
      nowMs: startMs + 2000
    });
    assert.equal(dupTrial.trialGranted, false);
    assert.equal(dupTrial.status, 'not_applicable');
    assert.equal(dupTrial.denialReason, 'FREE_TRIAL_REMOVED');

    // Paid subscription remains active & unaffected even after trial expiration
    mirror.subscriptions.push({
      id: 'sub_exp_1',
      userId: 'exp_u1',
      studentName: 'Express Paid',
      studentPhone: '01700000000',
      packageId: 'pkg_pro_mock',
      packageNameBn: 'প্রো',
      packageNameEn: 'Pro Mock',
      pricePaid: 500,
      paymentRequestId: 'pr_exp',
      paymentMethod: 'bKash',
      transactionId: 'TRX_EXP',
      activatedAt: regIso,
      expiresAt: new Date(startMs + 90 * 86400_000).toISOString(),
      validityType: 'days',
      status: 'active',
      createdAt: regIso
    });
    const { access: accessAfterPaid } = await resolveExpressPackageAccess(
      'exp_u1',
      false,
      mirror,
      undefined,
      true,
      false
    );
    assert.equal(accessAfterPaid.hasActiveAccess, true);
    assert.equal(accessAfterPaid.packageId, 'pkg_pro_mock');
    assert.equal(accessAfterPaid.isTrialAccess, false);
  });

  test('4. Free Demo Exam is completely removed from INITIAL_EXAMS and UI, and Owner-only favourites cache sync stays strictly protected', () => {
    const test01 = INITIAL_EXAMS.find(e => e.id === 'exam_model_test_01')!;
    assert.equal(test01.isPaid, true);
    assert.equal(test01.isActive, false);
    assert.equal(test01.titleBn.includes('ফ্রি ডেমো'), false);
    assert.equal(test01.titleEn.includes('Free Demo'), false);
    assert.equal(SUBJECT_PRACTICE_TESTS.some(e => e.id === 'exam_quick_demo'), false);

    for (const file of [
      'src/components/LandingPage.tsx',
      'src/components/Dashboard.tsx',
      'src/components/FullMockExamsView.tsx',
      'src/components/AdminPanel.tsx'
    ]) {
      const content = fs.readFileSync(path.resolve(file), 'utf-8');
      assert.equal(content.includes('Free Demo'), false, `${file} must not reference Free Demo`);
      assert.equal(content.includes('ফ্রি ডেমো'), false, `${file} must not reference ফ্রি ডেমো`);
    }

    // Security audit: ensureSanitizedQuestionsSyncedD1 & ensurePreviousYearBankSyncedD1 remain inside if (isOwner)
    const catalogSrc = fs.readFileSync(path.resolve('worker/catalogAndPractice.ts'), 'utf-8');
    const favIdx = catalogSrc.indexOf("pathname === '/api/favourites'");
    assert.ok(favIdx >= 0);
    const favSlice = catalogSrc.slice(favIdx, favIdx + 1500);
    const isOwnerIdx = favSlice.indexOf('if (isOwner)');
    const qSyncIdx = favSlice.indexOf('ensureSanitizedQuestionsSyncedD1');
    const pyqSyncIdx = favSlice.indexOf('ensurePreviousYearBankSyncedD1');
    assert.ok(isOwnerIdx >= 0 && qSyncIdx > isOwnerIdx && pyqSyncIdx > isOwnerIdx);
  });

  test('5. Any three Live Model Tests are free permanently; subject tests, legacy demos, and Verification Exam remain blocked', async () => {
    const db = await createAllMigratedTestD1();
    const fsStub = createTrialFirestoreStub();
    const regMs = virtualNowMs;
    const regIso = new Date(regMs).toISOString();

    await db
      .prepare(
        `INSERT INTO question_bank_meta (id, version, version_token, synced_at, question_count)
         VALUES ('questionBankVersion', 1, 'v_tour_strict', ?1, 2)`
      )
      .bind(regIso)
      .run();
    for (const [qid, subId] of [
      ['q_tour_cpc_1', 'sub_cpc'],
      ['q_tour_crpc_1', 'sub_crpc']
    ]) {
      await db
        .prepare(
          `INSERT INTO question_bank_cache (
             id, subject_id, topic_id, question_bn, question_en, options_bn_json, options_en_json,
             legal_reference, difficulty, status, is_demo_sample, created_at, updated_at, synced_version
           ) VALUES (?1, ?2, '', 'প্রশ্ন', 'Question', '["ক","খ","গ","ঘ"]', '["A","B","C","D"]', 'Ref', 'easy', 'published', 1, ?3, ?3, 'v_tour_strict')`
        )
        .bind(qid, subId, regIso)
        .run();
    }

    fsStub.setDoc('exams', 'exam_mock_paid', {
      id: 'exam_mock_paid',
      titleBn: 'মডেল টেস্ট',
      titleEn: 'Model Test',
      type: 'full_mock',
      isPaid: false,
      isActive: true,
      published: true,
      durationMinutes: 60,
      totalMarks: 2,
      questionIds: ['q_tour_cpc_1']
    });
    for (const id of ['exam_mock_paid_2', 'exam_mock_paid_3', 'exam_mock_paid_4']) {
      fsStub.setDoc('exams', id, {
        id,
        titleBn: 'মডেল টেস্ট',
        titleEn: 'Model Test',
        type: 'full_mock',
        isPaid: false,
        isActive: true,
        published: true,
        durationMinutes: 60,
        totalMarks: 2,
        questionIds: ['q_tour_cpc_1']
      });
    }
    fsStub.setDoc('exams', 'exam_sub_cpc_timed', {
      id: 'exam_sub_cpc_timed',
      titleBn: 'CPC Timed',
      titleEn: 'CPC Timed',
      type: 'subject_test',
      subjectId: 'sub_cpc',
      isPaid: false,
      isActive: true,
      published: true,
      durationMinutes: 20,
      totalMarks: 1,
      questionIds: ['q_tour_cpc_1']
    });
    fsStub.setDoc('exams', 'exam_legacy_demo', {
      id: 'exam_legacy_demo',
      titleBn: 'পুরোনো ফ্রি ডেমো',
      titleEn: 'Legacy Free Demo',
      type: 'free_demo',
      isPaid: false,
      isActive: true,
      published: true,
      durationMinutes: 10,
      totalMarks: 1,
      questionIds: ['q_tour_cpc_1']
    });

    const DELAYED_UID = 'delayed_login_uid_1';
    fsStub.setDoc('users', DELAYED_UID, {
      uid: DELAYED_UID,
      email: 'delayed.tour@example.com',
      role: 'student',
      createdAt: regIso,
      __createTime: regIso
    });

    const env: WorkerEnv = {
      DB: db,
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_DATABASE_ID: EXPECTED_FIREBASE_DATABASE_ID,
      ENVIRONMENT: 'production'
    };

    const handler = createWorkerHandler({
      fetchImpl: fsStub.fetchImpl,
      jwksFetcher: async () => ({ keys: [keyPair.jwk], maxAgeSeconds: 300 }),
      nowMsFn: () => virtualNowMs
    });

    // Advance 5 days BEFORE first login
    const FIRST_LOGIN_OFFSET_MS = 5 * 24 * 3600 * 1000;
    virtualNowMs = regMs + FIRST_LOGIN_OFFSET_MS;
    const firstLoginMs = virtualNowMs;

    const studentToken = await issueToken({
      sub: DELAYED_UID,
      email: 'delayed.tour@example.com',
      name: 'Delayed Login Student'
    });
    const loginRes = await handler(
      new Request('https://api.sanadprepbd.com/api/auth/session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      }),
      env
    );
    assert.equal(loginRes.status, 200);
    const loginJson = (await loginRes.json()) as { sessionId: string; freeTrial: FreeTrialAccess };
    assert.equal(loginJson.freeTrial.status, 'not_applicable');
    assert.equal(loginJson.freeTrial.trialGranted, false);
    assert.equal(loginJson.freeTrial.denialReason, 'FREE_TRIAL_REMOVED');

    // Re-login must not create or reset any trial window
    virtualNowMs = firstLoginMs + 10 * 3600 * 1000;
    const reloginToken = await issueToken({
      sub: DELAYED_UID,
      email: 'delayed.tour@example.com',
      name: 'Delayed Login Student'
    });
    const reloginRes = await handler(
      new Request('https://api.sanadprepbd.com/api/auth/session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${reloginToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ isNewRegistration: true })
      }),
      env
    );
    assert.equal(reloginRes.status, 200);
    const reloginJson = (await reloginRes.json()) as { sessionId: string; freeTrial: FreeTrialAccess };
    assert.equal(reloginJson.freeTrial.status, 'not_applicable');
    assert.equal(reloginJson.freeTrial.denialReason, 'FREE_TRIAL_REMOVED');

    // The public exam list contains only normal paid/live exam entries; no demo or verification exam
    const examsRes = await handler(new Request('https://api.sanadprepbd.com/api/exams'), env);
    assert.equal(examsRes.status, 200);
    const examsJson = (await examsRes.json()) as { exams: Array<{ id: string; type: string; isPaid: boolean }> };
    assert.equal(examsJson.exams.some(e => e.type === 'free_demo' || e.id === 'exam_legacy_demo'), false);
    assert.ok(examsJson.exams.every(e => e.isPaid === true));

    // Every free student may choose any 3 Live full_mock tests; subject_test timed exams remain blocked
    const startFirstMock = await handler(
      new Request('https://api.sanadprepbd.com/api/exams/start', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${reloginToken}`,
          'X-Session-Id': reloginJson.sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ examId: 'exam_mock_paid' })
      }),
      env
    );
    assert.equal(startFirstMock.status, 200, '1st full_mock should be unlocked for free student');

    for (const [examId, label] of [
      ['exam_mock_paid_2', '2nd'],
      ['exam_mock_paid_3', '3rd']
    ] as const) {
      const nextMock = await handler(
        new Request('https://api.sanadprepbd.com/api/exams/start', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${reloginToken}`,
            'X-Session-Id': reloginJson.sessionId,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ examId })
        }),
        env
      );
      assert.equal(nextMock.status, 200, `${label} arbitrary Live Model Test should be free`);
    }

    const fourthMock = await handler(
      new Request('https://api.sanadprepbd.com/api/exams/start', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${reloginToken}`,
          'X-Session-Id': reloginJson.sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ examId: 'exam_mock_paid_4' })
      }),
      env
    );
    assert.equal(fourthMock.status, 403, '4th Live Model Test must require paid access');

    const startBlockedSubjectExam = await handler(
      new Request('https://api.sanadprepbd.com/api/exams/start', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${reloginToken}`,
          'X-Session-Id': reloginJson.sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ examId: 'exam_sub_cpc_timed' })
      }),
      env
    );
    assert.equal(startBlockedSubjectExam.status, 403, 'Expected 403 on subject_test timed exam for free user');
    assert.equal(((await startBlockedSubjectExam.json()) as { error: string }).error, 'SUBSCRIPTION_REQUIRED');

    const getQBlocked = await handler(
      new Request('https://api.sanadprepbd.com/api/questions?examId=exam_sub_cpc_timed', {
        headers: {
          Authorization: `Bearer ${reloginToken}`,
          'X-Session-Id': reloginJson.sessionId
        }
      }),
      env
    );
    assert.equal(getQBlocked.status, 403);

    // Legacy free_demo exam returns 404
    const demo404 = await handler(
      new Request('https://api.sanadprepbd.com/api/exams/start', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${reloginToken}`,
          'X-Session-Id': reloginJson.sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ examId: 'exam_legacy_demo' })
      }),
      env
    );
    assert.equal(demo404.status, 404);

    // Verification Exam endpoints are completely removed (404)
    for (const [method, pathUrl] of [
      ['GET', '/api/verification-exam/status'],
      ['POST', '/api/verification-exam/start'],
      ['POST', '/api/verification-exam/submit']
    ] as const) {
      const verRes = await handler(
        new Request(`https://api.sanadprepbd.com${pathUrl}`, {
          method,
          headers: {
            Authorization: `Bearer ${reloginToken}`,
            'X-Session-Id': reloginJson.sessionId,
            'Content-Type': 'application/json'
          },
          ...(method === 'POST' ? { body: JSON.stringify({}) } : {})
        }),
        env
      );
      assert.equal(verRes.status, 404, `Verification Exam endpoint ${pathUrl} must be removed`);
    }

    // Owner /api/admin/exams/save rejects free_demo and forces isPaid=true
    const ownerToken = await issueToken({
      sub: OWNER_ADMIN_UID,
      email: 'khayrulalam88@gmail.com',
      firebase: { sign_in_provider: 'google.com' }
    });
    const saveFreeDemo = await handler(
      new Request('https://api.sanadprepbd.com/api/admin/exams/save', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'exam_bad_demo',
          titleBn: 'টেস্ট',
          titleEn: 'Test',
          type: 'free_demo',
          isPaid: false
        })
      }),
      env
    );
    assert.equal(saveFreeDemo.status, 400);

    const saveForcedPaid = await handler(
      new Request('https://api.sanadprepbd.com/api/admin/exams/save', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'exam_forced_paid',
          titleBn: 'পেইড মডেল টেস্ট',
          titleEn: 'Forced Paid Test',
          type: 'full_mock',
          isPaid: false,
          isActive: true,
          durationMinutes: 60,
          totalMarks: 100
        })
      }),
      env
    );
    assert.equal(saveForcedPaid.status, 200);
    const savedExamJson = (await saveForcedPaid.json()) as { exam: { isPaid: boolean } };
    assert.equal(savedExamJson.exam.isPaid, true);

    // Codebase hygiene check: Firebase Email Verification preserved while Verification Exam removed
    const loginModalSrc = fs.readFileSync(path.resolve('src/components/LoginModal.tsx'), 'utf-8');
    assert.ok(loginModalSrc.includes('resendVerificationEmail') && loginModalSrc.includes('refreshVerificationStatus'));
    for (const file of ['src/App.tsx', 'src/components/Dashboard.tsx', 'src/components/Navbar.tsx', 'src/lib/api.ts', 'worker/index.ts', 'server.ts']) {
      const content = fs.readFileSync(path.resolve(file), 'utf-8');
      assert.equal(/verification[_-]?exam/i.test(content), false, `${file} must not reference Verification Exam`);
    }
  });

  test('6. Simplified Home Page, 3-hub Student Portal, read-only Viva, and zero 72h/3-day/trial copy across student UI', () => {
    const landingSrc = fs.readFileSync(path.resolve('src/components/LandingPage.tsx'), 'utf-8');
    assert.ok(landingSrc.includes('অনুশীলনে দক্ষতা, প্রস্তুতিতে আত্মবিশ্বাস।'));
    assert.ok(landingSrc.includes('নিবন্ধন করেই বিনামূল্যে প্রস্তুতি শুরু করুন।'));
    assert.ok(landingSrc.includes('৩টি সম্পূর্ণ ফ্রি Model Test।'));
    assert.ok(landingSrc.includes('CPC ও SRA – এই দুটি বিষয়ে স্থায়ী ফ্রি প্রস্তুতি।'));

    const dashSrc = fs.readFileSync(path.resolve('src/components/Dashboard.tsx'), 'utf-8');
    assert.ok(dashSrc.includes("'mcq_dashboard'") && dashSrc.includes("'written_dashboard'") && dashSrc.includes("'viva_mode'"));

    const vivaSrc = fs.readFileSync(path.resolve('src/components/VivaModeView.tsx'), 'utf-8');
    assert.equal(/MediaRecorder|getUserMedia|submitViva|oralMock/i.test(vivaSrc), false, 'Viva must stay strictly read-only');

    const studentUiFiles = [
      'src/components/LandingPage.tsx',
      'src/components/Dashboard.tsx',
      'src/components/McqDashboardView.tsx',
      'src/components/WrittenDashboardView.tsx',
      'src/components/FullMockExamsView.tsx',
      'src/components/ProfileView.tsx',
      'src/components/SubscriptionView.tsx',
      'src/components/SubjectsView.tsx',
      'src/components/SyllabusProgressView.tsx',
      'src/components/VivaModeView.tsx',
      'src/App.tsx'
    ];
    for (const file of studentUiFiles) {
      const content = fs.readFileSync(path.resolve(file), 'utf-8');
      assert.equal(
        /৭২\s*ঘণ্টা|৩\s*দিনের\s*Access|72[- ]?Hour\s*Free\s*Trial|Free\s*App\s*Tour|ট্যুর\s*বিষয়|Free\s*Demo/i.test(content),
        false,
        `${file} must not contain removed 72h/3-day/tour/demo copy`
      );
    }
  });
});
