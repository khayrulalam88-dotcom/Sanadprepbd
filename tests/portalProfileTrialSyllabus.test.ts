import test, { describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Firestore } from 'firebase-admin/firestore';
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
import {
  decodeDocumentFields,
  encodeDocumentFields,
  type FirestoreRestValue
} from '../worker/firestoreRest.ts';
import { createWorkerHandler } from '../worker/index.ts';
import {
  createSanadPrepApp,
  type DecodedAuthUser
} from '../server.ts';
import {
  clearRateLimitBucketsForTests,
  createMemoryMirror,
  invalidateQuestionBankCache,
  timestampToIso
} from '../server/services/firestoreBackend.ts';
import {
  FREE_TRIAL_DURATION_MS,
  MAX_TRIAL_MODEL_TESTS,
  type Exam,
  type StudyMaterial,
  type WrittenQuestion,
  type DraftingItem,
  type ProblemSolutionItem,
  type AdminExamAttemptSummary,
  type SyllabusProgressDashboard,
  type StudentProfileAggregate,
  type TrialModelTestStatus
} from '../src/types/index.ts';

test('timestampToIso supports Firestore and serialized Timestamp formats', () => {
  const seconds = 1797166323;
  const nanoseconds = 254000000;
  const expected = new Date(seconds * 1000 + 254).toISOString();

  assert.equal(
    timestampToIso({ seconds, nanoseconds }),
    expected
  );

  assert.equal(
    timestampToIso({ _seconds: seconds, _nanoseconds: nanoseconds }),
    expected
  );

  assert.equal(timestampToIso({ _seconds: 'invalid' }), undefined);
});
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

async function createAllMigratedD1(): Promise<SqliteD1Adapter> {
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
    '0010_complimentary_package_access.sql',
    '0011_master_upgrade_model_tests_written_viva_trash.sql',
    '0012_viva_topics_and_favourites.sql',
    '0013_student_profiles_and_trial_tests.sql',
    '0014_syllabus_completion.sql'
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

function createWorkerFirestoreStub() {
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
    assert.ok(url.startsWith(expectedPrefix), `Invalid Firestore URL: ${url}`);
    const restPath = url.slice(expectedPrefix.length);

    if (restPath === ':commit' && method === 'POST') {
      const parsed = JSON.parse(String(init?.body || '{}')) as {
        writes?: Array<{
          update?: { name: string; fields?: Record<string, unknown> };
          updateMask?: { fieldPaths?: string[] };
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
          const docId = decodeURIComponent(rawId);
          const decoded = decodeDocumentFields(w.update.fields as Record<string, FirestoreRestValue> | undefined);
          if (w.updateMask?.fieldPaths && getCol(col).has(docId)) {
            getCol(col).set(docId, { ...getCol(col).get(docId), ...decoded });
          } else {
            getCol(col).set(docId, decoded);
          }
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

    throw new Error(`Unhandled Firestore stub request: ${method} ${url}`);
  };

  return { fetchImpl, setDoc, getCol };
}

function seedQuestionsBank(stub: ReturnType<typeof createWorkerFirestoreStub>, count = 12): string[] {
  const ids: string[] = [];
  for (let i = 1; i <= count; i++) {
    const qId = `q_pts_${String(i).padStart(3, '0')}`;
    ids.push(qId);
    stub.setDoc('questions', qId, {
      subjectId: i % 2 === 0 ? 'sub_sra' : 'sub_cpc',
      questionBn: `প্রশ্ন ${i}`,
      questionEn: `Question ${i}`,
      optionsBn: ['ক', 'খ', 'গ', 'ঘ'],
      optionsEn: ['A', 'B', 'C', 'D'],
      difficulty: 'medium',
      status: 'published',
      isDemoSample: false,
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z'
    });
    stub.setDoc('questionKeys', qId, {
      correctOptionIndex: (i - 1) % 4,
      explanationBn: `ব্যাখ্যা ${i}`,
      explanationEn: `Explanation ${i}`,
      legalReference: `Sec ${i}`
    });
  }
  return ids;
}

describe('Student Profile (SPB-ID), 72h Trial Model Tests, Real Syllabus Progress & Exam Lifecycle', () => {
  beforeEach(() => {
    clearFirebaseJwksCacheForTests();
    clearRateLimitBucketsForTests();
    invalidateQuestionBankCache();
  });

  test('1. Worker: Private Student Profile generates immutable SPB-ID, isolates UIDs, and enforces allowlisted edits', async () => {
    const db = await createAllMigratedD1();
    const keyPair = await generateRs256Keypair('kid_prof_1');
    const stub = createWorkerFirestoreStub();
    let nowMs = Date.UTC(2026, 11, 1, 6, 0, 0);

    const makeTok = (uid: string, email: string, name: string, picture?: string) =>
      signJwt(keyPair.privateKey, keyPair.kid, {
        aud: EXPECTED_FIREBASE_PROJECT_ID,
        iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
        sub: uid,
        user_id: uid,
        email,
        email_verified: true,
        name,
        ...(picture ? { picture } : {}),
        firebase: { sign_in_provider: 'google.com' },
        auth_time: Math.floor(nowMs / 1000) - 5,
        iat: Math.floor(nowMs / 1000) - 5,
        exp: Math.floor(nowMs / 1000) + 3600
      });

    const tokA = await makeTok('uid_stu_a', 'student.a@example.com', 'Student Alpha', 'https://example.com/a.jpg');
    const tokB = await makeTok('uid_stu_b', 'student.b@example.com', 'Student Beta');

    const handler = createWorkerHandler({
      jwksFetcher: async () => ({ keys: [keyPair.jwk], maxAgeSeconds: 3600 }),
      fetchImpl: stub.fetchImpl,
      nowMsFn: () => nowMs
    });
    const env: WorkerEnv = {
      DB: db,
      ENVIRONMENT: 'production',
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_DATABASE_ID: EXPECTED_FIREBASE_DATABASE_ID
    };

    const sessARes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/auth/session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ userName: 'Student Alpha', deviceInfo: 'Browser A', isNewRegistration: true })
      }),
      env
    );
    assert.equal(sessARes.status, 200);
    const sessAJson = (await sessARes.json()) as {
      sessionId: string;
      studentId: string;
      profile: { studentId: string; uid: string };
    };
    assert.match(sessAJson.studentId, /^SPB-[A-Z0-9]{6}$/);
    assert.equal(sessAJson.profile.studentId, sessAJson.studentId);

    const sessBRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/auth/session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokB}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ userName: 'Student Beta', deviceInfo: 'Browser B', isNewRegistration: true })
      }),
      env
    );
    assert.equal(sessBRes.status, 200);
    const sessBJson = (await sessBRes.json()) as { sessionId: string; studentId: string };
    assert.match(sessBJson.studentId, /^SPB-[A-Z0-9]{6}$/);
    assert.notEqual(sessBJson.studentId, sessAJson.studentId);

    // Cross-user read & edit blocked (403)
    const crossRead = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/profile?userId=uid_stu_b', {
        headers: { Authorization: `Bearer ${tokA}`, 'X-Session-Id': sessAJson.sessionId }
      }),
      env
    );
    assert.equal(crossRead.status, 403);

    const crossPatch = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/profile?userId=uid_stu_b', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${tokA}`,
          'X-Session-Id': sessAJson.sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ name: 'Hijacked' })
      }),
      env
    );
    assert.equal(crossPatch.status, 403);

    // Immutable fields (studentId, role) rejected cleanly
    const tamperIdRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/profile', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${tokA}`,
          'X-Session-Id': sessAJson.sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ studentId: 'SPB-HACKED' })
      }),
      env
    );
    assert.equal(tamperIdRes.status, 400);

    const tamperRoleRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/profile', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${tokA}`,
          'X-Session-Id': sessAJson.sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ role: 'admin' })
      }),
      env
    );
    assert.equal(tamperRoleRes.status, 400);

    // Allowlisted edit succeeds and preserves immutable studentId & email
    const patchOkRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/profile', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${tokA}`,
          'X-Session-Id': sessAJson.sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          name: 'Adv. Alpha Verified',
          phone: '01711223344',
          photoUrl: 'https://example.com/updated.png'
        })
      }),
      env
    );
    assert.equal(patchOkRes.status, 200);
    const patchJson = (await patchOkRes.json()) as { profile: StudentProfileAggregate };
    assert.equal(patchJson.profile.studentId, sessAJson.studentId);
    assert.equal(patchJson.profile.name, 'Adv. Alpha Verified');
    assert.equal(patchJson.profile.phone, '01711223344');
    assert.equal(patchJson.profile.photoUrl, 'https://example.com/updated.png');
    assert.equal(patchJson.profile.email, 'student.a@example.com');

    // Re-login preserves identical SPB-ID
    nowMs += 60_000;
    const reloginRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/auth/session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ userName: 'Student Alpha', deviceInfo: 'Browser A2' })
      }),
      env
    );
    assert.equal(reloginRes.status, 200);
    const reloginJson = (await reloginRes.json()) as { studentId: string; sessionId: string };
    assert.equal(reloginJson.studentId, sessAJson.studentId);
  });

  test('2. Worker: 72h Trial Model Test Admin selection (0-3), atomic 3-attempt cap, resume without double-count & expiry lock', async () => {
    const db = await createAllMigratedD1();
    const keyPair = await generateRs256Keypair('kid_trial_mt');
    const stub = createWorkerFirestoreStub();
    let nowMs = Date.UTC(2026, 11, 1, 6, 0, 0);

    const qIds = seedQuestionsBank(stub, 10);
    const mkMock = (id: string, overrides: Partial<Exam> = {}) => ({
      id,
      titleBn: `মডেল টেস্ট ${id}`,
      titleEn: `Model Test ${id}`,
      descriptionBn: 'বিবরণ',
      descriptionEn: 'Description',
      type: 'full_mock',
      durationMinutes: 60,
      totalMarks: qIds.length,
      passThresholdPercentage: 50,
      questionIds: qIds,
      isPaid: true,
      published: true,
      isActive: true,
      releaseExplanationsImmediately: true,
      negativeMarkRatio: 0.25,
      positiveMarkRatio: 1,
      createdAt: '2026-10-01T00:00:00.000Z',
      ...overrides
    });

    stub.setDoc('exams', 'exam_mt_1', mkMock('exam_mt_1'));
    stub.setDoc('exams', 'exam_mt_2', mkMock('exam_mt_2'));
    stub.setDoc('exams', 'exam_mt_3', mkMock('exam_mt_3'));
    stub.setDoc('exams', 'exam_mt_4', mkMock('exam_mt_4'));
    stub.setDoc('exams', 'exam_mt_unselected', mkMock('exam_mt_unselected'));
    stub.setDoc('exams', 'exam_mt_draft', mkMock('exam_mt_draft', { published: false, isActive: false }));
    stub.setDoc(
      'exams',
      'exam_sub_cpc',
      mkMock('exam_sub_cpc', { type: 'subject_test', subjectId: 'sub_cpc' })
    );

    const makeTok = (uid: string, email: string, name: string) =>
      signJwt(keyPair.privateKey, keyPair.kid, {
        aud: EXPECTED_FIREBASE_PROJECT_ID,
        iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
        sub: uid,
        user_id: uid,
        email,
        email_verified: true,
        name,
        firebase: { sign_in_provider: 'google.com' },
        auth_time: Math.floor(nowMs / 1000) - 5,
        iat: Math.floor(nowMs / 1000) - 5,
        exp: Math.floor(nowMs / 1000) + 360000
      });

    const ownerTok = await makeTok(OWNER_ADMIN_UID, OWNER_ADMIN_EMAIL, 'Khayrul Alam');
    const trialTok = await makeTok('uid_trial_stu', 'trial.student@example.com', 'Trial Student');

    const handler = createWorkerHandler({
      jwksFetcher: async () => ({ keys: [keyPair.jwk], maxAgeSeconds: 3600 }),
      fetchImpl: stub.fetchImpl,
      nowMsFn: () => nowMs,
      rateLimitOverrides: { windowMs: 60_000, globalMax: 500, routeMax: { exams_start: 50, exams_submit: 50 } }
    });
    const env: WorkerEnv = {
      DB: db,
      ENVIRONMENT: 'production',
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_DATABASE_ID: EXPECTED_FIREBASE_DATABASE_ID
    };

    // Sync D1 question & exam cache as Owner
    const syncRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/questions/sync-cache', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerTok}` }
      }),
      env
    );
    assert.equal(syncRes.status, 200);

    // Student login -> grants 72h Trial
    const sessRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/auth/session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${trialTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ userName: 'Trial Student', isNewRegistration: true })
      }),
      env
    );
    assert.equal(sessRes.status, 200);
    const { sessionId } = (await sessRes.json()) as { sessionId: string };

    // Non-owner blocked from configuring trial model tests (403)
    const nonOwnerSave = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/trial-model-tests', {
        method: 'POST',
        headers: { Authorization: `Bearer ${trialTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ examIds: ['exam_mt_1'] })
      }),
      env
    );
    assert.equal(nonOwnerSave.status, 403);

    // > MAX_TRIAL_MODEL_TESTS rejected (400)
    const tooManySave = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/trial-model-tests', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ examIds: ['exam_mt_1', 'exam_mt_2', 'exam_mt_3', 'exam_mt_4'] })
      }),
      env
    );
    assert.equal(tooManySave.status, 400);

    // Draft/unpublished or subject_test rejected (400)
    const invalidDraftSave = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/trial-model-tests', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ examIds: ['exam_mt_draft'] })
      }),
      env
    );
    assert.equal(invalidDraftSave.status, 400);

    const invalidSubSave = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/trial-model-tests', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ examIds: ['exam_sub_cpc'] })
      }),
      env
    );
    assert.equal(invalidSubSave.status, 400);

    // Owner saves 3 valid active regular Model Tests
    const okSave = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/trial-model-tests', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ examIds: ['exam_mt_1', 'exam_mt_2', 'exam_mt_3'] })
      }),
      env
    );
    assert.equal(okSave.status, 200);
    const saveJson = (await okSave.json()) as { config: { examIds: string[]; maxAttempts: number } };
    assert.deepEqual(saveJson.config.examIds, ['exam_mt_1', 'exam_mt_2', 'exam_mt_3']);
    assert.equal(saveJson.config.maxAttempts, MAX_TRIAL_MODEL_TESTS);

    // Unselected full_mock & subject_test blocked during 72h Trial
    const unselectedStart = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/exams/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${trialTok}`, 'X-Session-Id': sessRes ? sessionId : '', 'Content-Type': 'application/json' },
        body: JSON.stringify({ examId: 'exam_mt_unselected' })
      }),
      env
    );
    assert.equal(unselectedStart.status, 403);

    // Start exam_mt_1, verify resume does NOT consume an extra slot, then submit all 3 selected mocks
    const start1 = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/exams/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${trialTok}`, 'X-Session-Id': sessionId, 'Content-Type': 'application/json' },
        body: JSON.stringify({ examId: 'exam_mt_1' })
      }),
      env
    );
    assert.equal(start1.status, 200);
    const s1Body = (await start1.json()) as { attempt: { id: string } };

    // Resume same in-progress attempt -> keeps same attempt ID and uses 1/3 slots
    const resume1 = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/exams/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${trialTok}`, 'X-Session-Id': sessionId, 'Content-Type': 'application/json' },
        body: JSON.stringify({ examId: 'exam_mt_1' })
      }),
      env
    );
    assert.equal(resume1.status, 200);
    assert.equal(((await resume1.json()) as { attempt: { id: string } }).attempt.id, s1Body.attempt.id);

    const statusMid = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/trial-model-tests/status', {
        headers: { Authorization: `Bearer ${trialTok}`, 'X-Session-Id': sessionId }
      }),
      env
    );
    assert.equal(statusMid.status, 200);
    const statusMidJson = (await statusMid.json()) as { status: TrialModelTestStatus };
    assert.equal(statusMidJson.status.attemptsUsed, 1);
    assert.equal(statusMidJson.status.attemptsRemaining, 2);

    // Submit 1, start & submit 2, start & submit 3
    await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/exams/submit', {
        method: 'POST',
        headers: { Authorization: `Bearer ${trialTok}`, 'X-Session-Id': sessionId, 'Content-Type': 'application/json' },
        body: JSON.stringify({ attemptId: s1Body.attempt.id, answers: {} })
      }),
      env
    );

    for (const eid of ['exam_mt_2', 'exam_mt_3']) {
      const sRes = await handler(
        new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/exams/start', {
          method: 'POST',
          headers: { Authorization: `Bearer ${trialTok}`, 'X-Session-Id': sessionId, 'Content-Type': 'application/json' },
          body: JSON.stringify({ examId: eid })
        }),
        env
      );
      assert.equal(sRes.status, 200);
      const sJson = (await sRes.json()) as { attempt: { id: string } };
      await handler(
        new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/exams/submit', {
          method: 'POST',
          headers: { Authorization: `Bearer ${trialTok}`, 'X-Session-Id': sessionId, 'Content-Type': 'application/json' },
          body: JSON.stringify({ attemptId: sJson.attempt.id, answers: {} })
        }),
        env
      );
    }

    // Even if admin swaps exam_mt_4 into trial list, student already used 3/3 slots -> TRIAL_MODEL_TEST_LIMIT_REACHED
    await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/trial-model-tests', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ examIds: ['exam_mt_1', 'exam_mt_2', 'exam_mt_4'] })
      }),
      env
    );

    const fourthAttempt = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/exams/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${trialTok}`, 'X-Session-Id': sessionId, 'Content-Type': 'application/json' },
        body: JSON.stringify({ examId: 'exam_mt_4' })
      }),
      env
    );
    assert.equal(fourthAttempt.status, 403);
    assert.equal(((await fourthAttempt.json()) as { error: string }).error, 'TRIAL_MODEL_TEST_LIMIT_REACHED');

    // Permanent Free Access (no 72h expiry): even after 72h+, CPC/SRA remains unlocked and 4th Model Test stays blocked with TRIAL_MODEL_TEST_LIMIT_REACHED
    nowMs += FREE_TRIAL_DURATION_MS + 60_000;
    const after72hAttempt = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/exams/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${trialTok}`, 'X-Session-Id': sessionId, 'Content-Type': 'application/json' },
        body: JSON.stringify({ examId: 'exam_mt_4' })
      }),
      env
    );
    assert.equal(after72hAttempt.status, 403);
    assert.equal(((await after72hAttempt.json()) as { error: string }).error, 'TRIAL_MODEL_TEST_LIMIT_REACHED');
  });

  test('3. Worker: Real Syllabus Progress prevents double-counting, excludes drafts/deleted, isolates UIDs & locks non-CPC/SRA in trial', async () => {
    const db = await createAllMigratedD1();
    const keyPair = await generateRs256Keypair('kid_syl_1');
    const stub = createWorkerFirestoreStub();
    let nowMs = Date.UTC(2026, 11, 1, 6, 0, 0);

    // Seed published items across subjects + draft + deleted
    const matCpc: StudyMaterial = {
      id: 'mat_cpc_1',
      sectionId: 'sub_cpc',
      subjectId: 'sub_cpc',
      contentCategory: 'dhara',
      titleBn: 'CPC ধারা ৯',
      titleEn: 'CPC Sec 9',
      contentHtml: '<p>Jurisdiction</p>',
      plainText: 'Jurisdiction',
      blocks: [],
      pageCount: 1,
      extractionMethod: 'manual',
      lowConfidencePages: [],
      needsManualReview: false,
      approvedByAdmin: true,
      published: true,
      isDeleted: false,
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z'
    };
    const wqSra: WrittenQuestion = {
      id: 'wq_sra_1',
      subjectId: 'sub_sra',
      contentCategory: 'question_answer',
      titleBn: 'SRA ধারা ১২',
      titleEn: 'SRA Sec 12',
      promptBn: 'প্রশ্ন',
      promptEn: 'Prompt',
      modelAnswerBn: 'উত্তর',
      modelAnswerEn: 'Answer',
      maxMarks: 15,
      published: true,
      isDeleted: false,
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z'
    };
    const drCrpc: DraftingItem = {
      id: 'dr_crpc_1',
      sectionId: 'sub_crpc',
      subjectId: 'sub_crpc',
      contentCategory: 'drafting',
      category: 'application_petition',
      titleBn: 'জামিন আবেদন',
      titleEn: 'Bail Petition',
      templateTextBn: 'টেমপ্লেট',
      templateTextEn: 'Template',
      explanationBn: 'ব্যাখ্যা',
      explanationEn: 'Explanation',
      published: true,
      isDeleted: false,
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z'
    };
    const psPenal: ProblemSolutionItem = {
      id: 'ps_penal_1',
      sectionId: 'sub_penal',
      subjectId: 'sub_penal',
      contentCategory: 'problem_solution',
      titleBn: 'দণ্ডবিধি সমস্যা',
      titleEn: 'Penal Problem',
      scenarioBn: 'ঘটনা',
      scenarioEn: 'Scenario',
      applicableProvisions: 'Sec 300',
      reasoningStepsBn: ['১'],
      reasoningStepsEn: ['1'],
      modelAnswerBn: 'উত্তর',
      modelAnswerEn: 'Answer',
      explanationBn: 'ব্যাখ্যা',
      explanationEn: 'Explanation',
      published: true,
      isDeleted: false,
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z'
    };

    const ownerTok = await signJwt(keyPair.privateKey, keyPair.kid, {
      aud: EXPECTED_FIREBASE_PROJECT_ID,
      iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
      sub: OWNER_ADMIN_UID,
      user_id: OWNER_ADMIN_UID,
      email: OWNER_ADMIN_EMAIL,
      email_verified: true,
      name: 'Owner',
      firebase: { sign_in_provider: 'google.com' },
      auth_time: Math.floor(nowMs / 1000) - 5,
      iat: Math.floor(nowMs / 1000) - 5,
      exp: Math.floor(nowMs / 1000) + 3600
    });
    const stuATok = await signJwt(keyPair.privateKey, keyPair.kid, {
      aud: EXPECTED_FIREBASE_PROJECT_ID,
      iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
      sub: 'stu_syl_a',
      user_id: 'stu_syl_a',
      email: 'syla@example.com',
      email_verified: true,
      name: 'Syl A',
      firebase: { sign_in_provider: 'google.com' },
      auth_time: Math.floor(nowMs / 1000) - 5,
      iat: Math.floor(nowMs / 1000) - 5,
      exp: Math.floor(nowMs / 1000) + 3600
    });
    const stuBTok = await signJwt(keyPair.privateKey, keyPair.kid, {
      aud: EXPECTED_FIREBASE_PROJECT_ID,
      iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
      sub: 'stu_syl_b',
      user_id: 'stu_syl_b',
      email: 'sylb@example.com',
      email_verified: true,
      name: 'Syl B',
      firebase: { sign_in_provider: 'google.com' },
      auth_time: Math.floor(nowMs / 1000) - 5,
      iat: Math.floor(nowMs / 1000) - 5,
      exp: Math.floor(nowMs / 1000) + 3600
    });

    const handler = createWorkerHandler({
      jwksFetcher: async () => ({ keys: [keyPair.jwk], maxAgeSeconds: 3600 }),
      fetchImpl: stub.fetchImpl,
      nowMsFn: () => nowMs
    });
    const env: WorkerEnv = {
      DB: db,
      ENVIRONMENT: 'production',
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_DATABASE_ID: EXPECTED_FIREBASE_DATABASE_ID
    };

    // Owner saves published items + 1 draft + 1 soft-deleted item via Admin APIs
    const postAdmin = (pathStr: string, body: Record<string, unknown>) =>
      handler(
        new Request(`https://s--khayrul-alam.khayrulalam88.workers.dev${pathStr}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerTok}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        }),
        env
      );

    assert.equal(
      (await postAdmin('/api/admin/materials', {
        id: matCpc.id,
        sectionId: matCpc.sectionId,
        subjectId: matCpc.subjectId,
        contentCategory: matCpc.contentCategory,
        titleBn: matCpc.titleBn,
        titleEn: matCpc.titleEn,
        plainText: matCpc.plainText,
        blocks: [{ id: 'b1', pageNumber: 1, blockType: 'paragraph', text: 'Jurisdiction', extractionMethod: 'digital' }],
        published: true,
        approvedByAdmin: true
      })).status,
      200
    );
    assert.equal(
      (await postAdmin('/api/admin/materials', {
        id: 'mat_cpc_draft',
        sectionId: 'sub_cpc',
        subjectId: 'sub_cpc',
        contentCategory: 'dhara',
        titleBn: 'Draft CPC',
        plainText: 'Draft text',
        blocks: [{ id: 'b2', pageNumber: 1, blockType: 'paragraph', text: 'Draft text', extractionMethod: 'digital' }],
        published: false,
        approvedByAdmin: true
      })).status,
      200
    );
    assert.equal(
      (await postAdmin('/api/admin/materials', {
        id: 'mat_cpc_deleted',
        sectionId: 'sub_cpc',
        subjectId: 'sub_cpc',
        contentCategory: 'dhara',
        titleBn: 'Deleted CPC',
        plainText: 'Deleted text',
        blocks: [{ id: 'b3', pageNumber: 1, blockType: 'paragraph', text: 'Deleted text', extractionMethod: 'digital' }],
        published: true,
        approvedByAdmin: true
      })).status,
      200
    );
    assert.equal(
      (
        await handler(
          new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/materials/mat_cpc_deleted', {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${ownerTok}` }
          }),
          env
        )
      ).status,
      200
    );
    assert.equal(
      (await postAdmin('/api/admin/written/questions', {
        id: wqSra.id,
        subjectId: wqSra.subjectId,
        contentCategory: wqSra.contentCategory,
        titleBn: wqSra.titleBn,
        titleEn: wqSra.titleEn,
        promptBn: wqSra.promptBn,
        modelAnswerBn: wqSra.modelAnswerBn,
        maxMarks: 15,
        published: true
      })).status,
      200
    );
    assert.equal(
      (await postAdmin('/api/admin/drafting', {
        id: drCrpc.id,
        sectionId: drCrpc.sectionId,
        subjectId: drCrpc.subjectId,
        category: drCrpc.category,
        titleBn: drCrpc.titleBn,
        titleEn: drCrpc.titleEn,
        templateTextBn: drCrpc.templateTextBn,
        published: true
      })).status,
      200
    );
    assert.equal(
      (await postAdmin('/api/admin/problem-solutions', {
        id: psPenal.id,
        relatedSubjectId: psPenal.subjectId,
        titleBn: psPenal.titleBn,
        titleEn: psPenal.titleEn,
        scenarioBn: psPenal.scenarioBn,
        modelAnswerBn: psPenal.modelAnswerBn,
        published: true
      })).status,
      200
    );

    // Trial student session (Student A)
    const sARes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/auth/session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${stuATok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ userName: 'Syl A', isNewRegistration: true })
      }),
      env
    );
    const { sessionId: sessA } = (await sARes.json()) as { sessionId: string };

    // Trial student CANNOT toggle locked sub_crpc item (403 SUBJECT_LOCKED_IN_FREE_TOUR)
    const lockedToggle = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/syllabus/toggle', {
        method: 'POST',
        headers: { Authorization: `Bearer ${stuATok}`, 'X-Session-Id': sessA, 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityType: 'drafting_item', entityId: 'dr_crpc_1', completed: true })
      }),
      env
    );
    assert.equal(lockedToggle.status, 403);
    assert.equal(((await lockedToggle.json()) as { error: string }).error, 'SUBJECT_LOCKED_IN_FREE_TOUR');

    // Trial student toggles CPC item twice -> completed count stays 1/4 = 25%, NO double-count
    for (let i = 0; i < 2; i++) {
      const okToggle = await handler(
        new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/syllabus/toggle', {
          method: 'POST',
          headers: { Authorization: `Bearer ${stuATok}`, 'X-Session-Id': sessA, 'Content-Type': 'application/json' },
          body: JSON.stringify({ entityType: 'study_material', entityId: 'mat_cpc_1', completed: true })
        }),
        env
      );
      assert.equal(okToggle.status, 200);
      const tJson = (await okToggle.json()) as { dashboard: SyllabusProgressDashboard };
      assert.equal(tJson.dashboard.totalItems, 4); // draft & deleted excluded!
      assert.equal(tJson.dashboard.completedItems, 1);
      assert.equal(tJson.dashboard.overallPercentage, 25);
    }

    // Student B has separate 0% progress (UID isolation)
    const sBRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/auth/session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${stuBTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ userName: 'Syl B', isNewRegistration: true })
      }),
      env
    );
    const { sessionId: sessB } = (await sBRes.json()) as { sessionId: string };
    const progB = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/syllabus/progress', {
        headers: { Authorization: `Bearer ${stuBTok}`, 'X-Session-Id': sessB }
      }),
      env
    );
    assert.equal(progB.status, 200);
    assert.equal(((await progB.json()) as { dashboard: SyllabusProgressDashboard }).dashboard.completedItems, 0);

    // Owner can inspect Student A syllabus progress accurately
    const adminViewA = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/syllabus/progress?userId=stu_syl_a', {
        headers: { Authorization: `Bearer ${ownerTok}` }
      }),
      env
    );
    assert.equal(adminViewA.status, 200);
    assert.equal(((await adminViewA.json()) as { dashboard: SyllabusProgressDashboard }).dashboard.completedItems, 1);

    // Uncheck mat_cpc_1 -> drops back to 0/4 = 0%
    const uncheckRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/syllabus/toggle', {
        method: 'POST',
        headers: { Authorization: `Bearer ${stuATok}`, 'X-Session-Id': sessA, 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityType: 'study_material', entityId: 'mat_cpc_1', completed: false })
      }),
      env
    );
    assert.equal(uncheckRes.status, 200);
    assert.equal(((await uncheckRes.json()) as { dashboard: SyllabusProgressDashboard }).dashboard.completedItems, 0);
  });

  test('4. Worker: Admin Model Test Edit, Soft Delete -> Trash -> Restore -> Permanent Delete (409 on active attempt), and Leaderboard exclusion', async () => {
    const db = await createAllMigratedD1();
    const keyPair = await generateRs256Keypair('kid_mt_life');
    const stub = createWorkerFirestoreStub();
    let nowMs = Date.UTC(2026, 11, 1, 6, 0, 0);

    const qIds = seedQuestionsBank(stub, 10);
    stub.setDoc('exams', 'exam_life_01', {
      titleBn: 'লাইফসাইকেল টেস্ট',
      titleEn: 'Lifecycle Test',
      descriptionBn: 'প্রাথমিক',
      descriptionEn: 'Initial',
      type: 'full_mock',
      durationMinutes: 60,
      totalMarks: qIds.length,
      passThresholdPercentage: 50,
      questionIds: qIds,
      isPaid: true,
      published: true,
      isActive: true,
      releaseExplanationsImmediately: true,
      negativeMarkRatio: 0.25,
      positiveMarkRatio: 1,
      createdAt: '2026-10-01T00:00:00.000Z'
    });
    stub.setDoc('exams', 'exam_sub_excluded', {
      titleBn: 'বিষয় পরীক্ষা',
      titleEn: 'Subject Test',
      type: 'subject_test',
      subjectId: 'sub_cpc',
      durationMinutes: 20,
      totalMarks: qIds.length,
      questionIds: qIds,
      isPaid: true,
      published: true,
      isActive: true,
      negativeMarkRatio: 0.25,
      positiveMarkRatio: 1,
      createdAt: '2026-10-01T00:00:00.000Z'
    });
    stub.setDoc('subscriptions', 'sub_life_stu', {
      userId: 'stu_life_1',
      packageId: 'pkg_pro_mock',
      status: 'active',
      activatedAt: '2026-11-01T00:00:00.000Z',
      expiresAt: '2027-02-01T00:00:00.000Z',
      createdAt: '2026-11-01T00:00:00.000Z'
    });

    const ownerTok = await signJwt(keyPair.privateKey, keyPair.kid, {
      aud: EXPECTED_FIREBASE_PROJECT_ID,
      iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
      sub: OWNER_ADMIN_UID,
      user_id: OWNER_ADMIN_UID,
      email: OWNER_ADMIN_EMAIL,
      email_verified: true,
      name: 'Owner',
      firebase: { sign_in_provider: 'google.com' },
      auth_time: Math.floor(nowMs / 1000) - 5,
      iat: Math.floor(nowMs / 1000) - 5,
      exp: Math.floor(nowMs / 1000) + 3600
    });
    const stuTok = await signJwt(keyPair.privateKey, keyPair.kid, {
      aud: EXPECTED_FIREBASE_PROJECT_ID,
      iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
      sub: 'stu_life_1',
      user_id: 'stu_life_1',
      email: 'life1@example.com',
      email_verified: true,
      name: 'Life Student',
      firebase: { sign_in_provider: 'google.com' },
      auth_time: Math.floor(nowMs / 1000) - 5,
      iat: Math.floor(nowMs / 1000) - 5,
      exp: Math.floor(nowMs / 1000) + 3600
    });

    const handler = createWorkerHandler({
      jwksFetcher: async () => ({ keys: [keyPair.jwk], maxAgeSeconds: 3600 }),
      fetchImpl: stub.fetchImpl,
      nowMsFn: () => nowMs
    });
    const env: WorkerEnv = {
      DB: db,
      ENVIRONMENT: 'production',
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_DATABASE_ID: EXPECTED_FIREBASE_DATABASE_ID
    };

    await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/questions/sync-cache', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerTok}` }
      }),
      env
    );

    const sRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/auth/session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${stuTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ userName: 'Life Student' })
      }),
      env
    );
    const { sessionId } = (await sRes.json()) as { sessionId: string };

    // Student submits subject_test -> must NOT appear on official leaderboard
    const startSubRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/exams/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${stuTok}`, 'X-Session-Id': sessionId, 'Content-Type': 'application/json' },
        body: JSON.stringify({ examId: 'exam_sub_excluded' })
      }),
      env
    );
    const { attempt: subAttempt } = (await startSubRes.json()) as { attempt: { id: string } };
    await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/exams/submit', {
        method: 'POST',
        headers: { Authorization: `Bearer ${stuTok}`, 'X-Session-Id': sessionId, 'Content-Type': 'application/json' },
        body: JSON.stringify({ attemptId: subAttempt.id, answers: { [qIds[0]]: 0 } })
      }),
      env
    );
    const lbAfterSub = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/leaderboard'),
      env
    );
    assert.equal(((await lbAfterSub.json()) as { leaderboard: unknown[] }).leaderboard.length, 0);

    // Owner edits exam_life_01
    const editRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/exams/save', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'exam_life_01',
          titleBn: 'আপডেটেড টেস্ট',
          titleEn: 'Updated Lifecycle Test',
          descriptionBn: 'নতুন বিবরণ',
          descriptionEn: 'Updated Desc',
          type: 'full_mock',
          durationMinutes: 45,
          questionIds: qIds,
          isPaid: true,
          published: true,
          isActive: true,
          negativeMarkRatio: 0.25,
          positiveMarkRatio: 1
        })
      }),
      env
    );
    assert.equal(editRes.status, 200);
    const editJson = (await editRes.json()) as { exam: Exam };
    assert.equal(editJson.exam.titleEn, 'Updated Lifecycle Test');
    assert.equal(editJson.exam.durationMinutes, 45);

    // Student starts exam_life_01 (in_progress)
    const startLifeRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/exams/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${stuTok}`, 'X-Session-Id': sessionId, 'Content-Type': 'application/json' },
        body: JSON.stringify({ examId: 'exam_life_01' })
      }),
      env
    );
    assert.equal(startLifeRes.status, 200);
    const { attempt: lifeAttempt } = (await startLifeRes.json()) as { attempt: { id: string } };

    // Admin fetches attempts for exam_life_01
    const attRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/exams/exam_life_01/attempts', {
        headers: { Authorization: `Bearer ${ownerTok}` }
      }),
      env
    );
    assert.equal(attRes.status, 200);
    const attJson = (await attRes.json()) as { attempts: AdminExamAttemptSummary[] };
    assert.equal(attJson.attempts.length, 1);
    assert.equal(attJson.attempts[0].status, 'in_progress');

    // Permanent delete blocked with 409 while attempt is in_progress
    const blockedPermDel = await handler(
      new Request(
        'https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/exams/exam_life_01?permanent=true&confirm=true',
        { method: 'DELETE', headers: { Authorization: `Bearer ${ownerTok}` } }
      ),
      env
    );
    assert.equal(blockedPermDel.status, 409);

    // Submit attempt, then Soft Delete -> appears in Trash -> Restore -> Permanent Delete
    await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/exams/submit', {
        method: 'POST',
        headers: { Authorization: `Bearer ${stuTok}`, 'X-Session-Id': sessionId, 'Content-Type': 'application/json' },
        body: JSON.stringify({ attemptId: lifeAttempt.id, answers: { [qIds[0]]: 0 } })
      }),
      env
    );

    const softDelRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/exams/exam_life_01', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${ownerTok}` }
      }),
      env
    );
    assert.equal(softDelRes.status, 200);

    const trashListRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/exams?includeDeleted=true', {
        headers: { Authorization: `Bearer ${ownerTok}` }
      }),
      env
    );
    const trashJson = (await trashListRes.json()) as { exams: Exam[] };
    const trashed = trashJson.exams.find(e => e.id === 'exam_life_01');
    assert.equal(trashed?.isDeleted, true);

    const restoreRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/exams/exam_life_01/restore', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerTok}` }
      }),
      env
    );
    assert.equal(restoreRes.status, 200);
    const restoreJson = (await restoreRes.json()) as { exam: Exam };
    assert.equal(restoreJson.exam.isDeleted, false);
    assert.equal(restoreJson.exam.isActive, false);

    const okPermDel = await handler(
      new Request(
        'https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/exams/exam_life_01?permanent=true&confirm=true',
        { method: 'DELETE', headers: { Authorization: `Bearer ${ownerTok}` } }
      ),
      env
    );
    assert.equal(okPermDel.status, 200);
  });

  test('5. Express server.ts parity: Profile SPB-ID, Syllabus Progress, Trial Model Tests, and Exam Restore', async () => {
    const cloneVal = <T>(v: T): T => {
      if (v === null || v === undefined || typeof v !== 'object') return v;
      if (v instanceof Date) return new Date(v.getTime()) as unknown as T;
      if (Array.isArray(v)) return v.map(cloneVal) as unknown as T;
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (val !== undefined) out[k] = cloneVal(val);
      }
      return out as T;
    };
    class FakeDocSnap {
      constructor(public readonly id: string, public readonly ref: FakeDocRef, private readonly raw?: Record<string, unknown>) {}
      get exists(): boolean { return this.raw !== undefined; }
      data(): Record<string, unknown> | undefined { return this.raw ? cloneVal(this.raw) : undefined; }
    }
    class FakeQuerySnap {
      constructor(public readonly docs: FakeDocSnap[]) {}
      get empty(): boolean { return this.docs.length === 0; }
      get size(): number { return this.docs.length; }
      forEach(cb: (d: FakeDocSnap) => void) { this.docs.forEach(cb); }
    }
    class FakeDocRef {
      constructor(private readonly dbRef: FakeFs, public readonly collectionName: string, public readonly id: string) {}
      get path() { return `${this.collectionName}/${this.id}`; }
      async get() { return new FakeDocSnap(this.id, this, this.dbRef.rawGet(this.path)); }
      async set(d: Record<string, unknown>, opts?: { merge?: boolean }) { this.dbRef.rawSet(this.path, d, opts?.merge); }
      async update(d: Record<string, unknown>) { this.dbRef.rawSet(this.path, d, true); }
      async delete() { this.dbRef.rawDelete(this.path); }
    }
    class FakeQuery {
      constructor(
        private readonly dbRef: FakeFs,
        private readonly col: string,
        private readonly filters: Array<{ field: string; op: string; value: unknown }> = [],
        private readonly lim?: number
      ) {}
      where(field: string, op: string, value: unknown) {
        return new FakeQuery(this.dbRef, this.col, [...this.filters, { field, op, value }], this.lim);
      }
      limit(n: number) { return new FakeQuery(this.dbRef, this.col, this.filters, n); }
      async get() { return this.dbRef.runQuery(this.col, this.filters, this.lim); }
    }
    class FakeColRef extends FakeQuery {
      constructor(private readonly dbRef2: FakeFs, public readonly name: string) { super(dbRef2, name); }
      doc(id?: string) { return new FakeDocRef(this.dbRef2, this.name, id || `auto_${Math.random().toString(36).slice(2, 9)}`); }
    }
    class FakeTx {
      private ops: Array<{ type: string; path: string; data?: Record<string, unknown>; merge?: boolean }> = [];
      constructor(private readonly dbRef: FakeFs) {}
      async get(t: FakeDocRef | FakeQuery) {
        return t instanceof FakeDocRef ? t.get() : t.get();
      }
      set(r: FakeDocRef, d: Record<string, unknown>, opts?: { merge?: boolean }) { this.ops.push({ type: 'set', path: r.path, data: cloneVal(d), merge: opts?.merge }); return this; }
      create(r: FakeDocRef, d: Record<string, unknown>) { this.ops.push({ type: 'set', path: r.path, data: cloneVal(d), merge: false }); return this; }
      update(r: FakeDocRef, d: Record<string, unknown>) { this.ops.push({ type: 'set', path: r.path, data: cloneVal(d), merge: true }); return this; }
      delete(r: FakeDocRef) { this.ops.push({ type: 'delete', path: r.path }); return this; }
      commit() {
        for (const op of this.ops) {
          if (op.type === 'delete') this.dbRef.rawDelete(op.path);
          else this.dbRef.rawSet(op.path, op.data || {}, op.merge);
        }
      }
    }
    class FakeFs {
      store = new Map<string, Record<string, unknown>>();
      databaseId = EXPECTED_FIREBASE_DATABASE_ID;
      collection(name: string) { return new FakeColRef(this, name); }
      batch() {
        const ops: Array<{ type: string; path: string; data?: Record<string, unknown>; merge?: boolean }> = [];
        return {
          set: (r: FakeDocRef, d: Record<string, unknown>, opts?: { merge?: boolean }) => { ops.push({ type: 'set', path: r.path, data: cloneVal(d), merge: opts?.merge }); },
          delete: (r: FakeDocRef) => { ops.push({ type: 'delete', path: r.path }); },
          commit: async () => { for (const op of ops) { if (op.type === 'delete') this.rawDelete(op.path); else this.rawSet(op.path, op.data || {}, op.merge); } }
        };
      }
      rawGet(p: string) { const v = this.store.get(p); return v ? cloneVal(v) : undefined; }
      rawSet(p: string, d: Record<string, unknown>, merge = false) {
        const prev = this.store.get(p);
        this.store.set(p, merge && prev ? { ...prev, ...cloneVal(d) } : cloneVal(d));
      }
      rawDelete(p: string) { this.store.delete(p); }
      runQuery(col: string, filters: Array<{ field: string; op: string; value: unknown }>, lim?: number) {
        const out: FakeDocSnap[] = [];
        for (const [p, d] of this.store.entries()) {
          if (!p.startsWith(`${col}/`)) continue;
          const id = p.slice(col.length + 1);
          if (id.includes('/')) continue;
          if (filters.every(f => (f.op === '==' ? d[f.field] === f.value : true))) {
            out.push(new FakeDocSnap(id, new FakeDocRef(this, col, id), d));
            if (lim !== undefined && out.length >= lim) break;
          }
        }
        return new FakeQuerySnap(out);
      }
      async runTransaction<T>(fn: (tx: FakeTx) => Promise<T>): Promise<T> {
        const tx = new FakeTx(this);
        const res = await fn(tx);
        tx.commit();
        return res;
      }
    }

    const fakeDb = new FakeFs();
    fakeDb.rawSet('studyMaterials/exp_mat_cpc_1', {
      id: 'exp_mat_cpc_1',
      sectionId: 'sub_cpc',
      subjectId: 'sub_cpc',
      contentCategory: 'dhara',
      titleBn: 'CPC Express',
      titleEn: 'CPC Express',
      contentHtml: '<p>Text</p>',
      plainText: 'Text',
      blocks: [],
      pageCount: 1,
      extractionMethod: 'manual',
      lowConfidencePages: [],
      needsManualReview: false,
      approvedByAdmin: true,
      published: true,
      isDeleted: false,
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z'
    });

    const { app } = createSanadPrepApp({
      firestoreDb: fakeDb as unknown as Firestore,
      isProduction: true,
      rateLimitOverrides: { globalMax: 500 },
      tokenVerifier: async (token: string): Promise<DecodedAuthUser> => {
        if (token === 'tok_owner') {
          return { uid: OWNER_ADMIN_UID, email: OWNER_ADMIN_EMAIL, emailVerified: true, name: 'Owner Admin', signInProvider: 'google.com' };
        }
        return { uid: 'exp_stu_1', email: 'exp1@example.com', emailVerified: true, name: 'Express Student', signInProvider: 'google.com' };
      }
    });

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const sRes = await fetch(`${baseUrl}/api/auth/session`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_stu', 'Content-Type': 'application/json' },
        body: JSON.stringify({ userName: 'Express Student', isNewRegistration: true })
      });
      assert.equal(sRes.status, 200);
      const sessionJson = await sRes.json() as Record<string, any>;
      const { sessionId, studentId } = sessionJson as { sessionId: string; studentId: string };
      assert.match(studentId, /^SPB-[A-Z0-9]{6}$/);

      // Toggle syllabus item + check profile reflects it
      const tRes = await fetch(`${baseUrl}/api/syllabus/toggle`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_stu', 'X-Session-Id': sessionId, 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityType: 'study_material', entityId: 'exp_mat_cpc_1', completed: true })
      });
      assert.equal(tRes.status, 200);

      const pRes = await fetch(`${baseUrl}/api/profile`, {
        headers: { Authorization: 'Bearer tok_stu', 'X-Session-Id': sessionId }
      });
      assert.equal(pRes.status, 200);
      const pJson = (await pRes.json()) as { profile: StudentProfileAggregate };
      assert.equal(pJson.profile.studentId, studentId);
      assert.equal(pJson.profile.syllabusProgress?.completedItems, 1);

      // Cross-user forbidden
      const crossRes = await fetch(`${baseUrl}/api/profile?userId=other_uid`, {
        headers: { Authorization: 'Bearer tok_stu', 'X-Session-Id': sessionId }
      });
      assert.equal(crossRes.status, 403);
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});
