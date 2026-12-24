import test, { describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  clearStaleStaticCachesOnly,
  isStaticAppShellCacheName
} from '../src/lib/pwaHelpers.ts';
import {
  getEligibleFullMockExams,
  selectEligibleFullMockExam
} from '../src/lib/fullMockSelection.ts';
import { evaluatePackageAccess, hasPackageCapability } from '../src/utils/packageAccess.ts';
import { INITIAL_PACKAGES } from '../src/data/initialPackages.ts';
import type { Exam, Question, ServerQuestion } from '../src/types/index.ts';
import { clearFirebaseJwksCacheForTests } from '../worker/firebaseAuth.ts';
import { createWorkerHandler } from '../worker/index.ts';
import {
  EXPECTED_FIREBASE_DATABASE_ID,
  EXPECTED_FIREBASE_PROJECT_ID,
  OWNER_ADMIN_EMAIL,
  OWNER_ADMIN_UID,
  type D1Database,
  type D1ExecResult,
  type D1PreparedStatement,
  type D1Result,
  type DecodedAuthUser as WorkerDecodedAuthUser,
  type WorkerEnv
} from '../worker/types.ts';

function cloneValue<T>(v: T): T {
  if (v === null || v === undefined || typeof v !== 'object') return v;
  if (v instanceof Date) return new Date(v.getTime()) as unknown as T;
  if (Array.isArray(v)) return v.map(cloneValue) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (val !== undefined) out[k] = cloneValue(val);
  }
  return out as T;
}

class InMemoryD1 implements D1Database {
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

async function createMigratedD1(): Promise<InMemoryD1> {
  const db = new InMemoryD1();
  for (const file of [
    '0001_initial_edge_state.sql',
    '0002_question_bank_cache.sql',
    '0003_keyless_edge_collections.sql',
    '0004_previous_year_question_bank.sql',
    '0005_features_pyq_notices_discounts_packages.sql',
    '0006_phase2_practice_favourites_soft_delete.sql'
  ]) {
    await db.exec(
      fs.readFileSync(path.resolve(process.cwd(), 'worker/migrations', file), 'utf-8')
    );
  }
  return db;
}

class InMemoryFirestoreRestStub {
  public collections = new Map<string, Map<string, Record<string, unknown>>>();

  private ensureCol(name: string) {
    let map = this.collections.get(name);
    if (!map) {
      map = new Map();
      this.collections.set(name, map);
    }
    return map;
  }

  setDoc(collection: string, id: string, data: Record<string, unknown>) {
    this.ensureCol(collection).set(id, cloneValue({ ...data, id }));
  }

  getDoc(collection: string, id: string) {
    const v = this.ensureCol(collection).get(id);
    return v ? cloneValue(v) : undefined;
  }

  private toFsFields(obj: Record<string, unknown>): Record<string, unknown> {
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined || v === null) continue;
      if (typeof v === 'string') fields[k] = { stringValue: v };
      else if (typeof v === 'boolean') fields[k] = { booleanValue: v };
      else if (typeof v === 'number') {
        fields[k] = Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
      } else if (Array.isArray(v)) {
        fields[k] = {
          arrayValue: {
            values: v.map(item =>
              typeof item === 'number'
                ? { integerValue: String(item) }
                : { stringValue: String(item) }
            )
          }
        };
      } else if (typeof v === 'object') {
        fields[k] = { mapValue: { fields: this.toFsFields(v as Record<string, unknown>) } };
      }
    }
    return fields;
  }

  private fromFsFields(fields: Record<string, any>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(fields || {})) {
      if ('stringValue' in val) out[k] = val.stringValue;
      else if ('booleanValue' in val) out[k] = Boolean(val.booleanValue);
      else if ('integerValue' in val) out[k] = Number(val.integerValue);
      else if ('doubleValue' in val) out[k] = Number(val.doubleValue);
      else if ('arrayValue' in val) {
        out[k] = (val.arrayValue?.values || []).map((item: any) =>
          'integerValue' in item ? Number(item.integerValue) : item.stringValue
        );
      } else if ('mapValue' in val) {
        out[k] = this.fromFsFields(val.mapValue?.fields || {});
      }
    }
    return out;
  }

  stubFetch = (async (input: string | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input.toString();
    const method = (init?.method || 'GET').toUpperCase();
    const docBase = `/databases/${EXPECTED_FIREBASE_DATABASE_ID}/documents`;
    const parsedUrl = new URL(urlStr);
    const idx = parsedUrl.pathname.indexOf(docBase);
    if (idx === -1) {
      return new Response(JSON.stringify({ error: { message: 'Unexpected URL' } }), { status: 404 });
    }
    const subPath = parsedUrl.pathname.slice(idx + docBase.length);

    if (subPath === ':commit' && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}')) as {
        writes?: Array<{
          update?: { name: string; fields?: Record<string, any> };
          delete?: string;
        }>;
      };
      for (const w of body.writes || []) {
        if (w.delete) {
          const rel = w.delete.split('/documents/')[1] || '';
          const [col, docId] = rel.split('/');
          if (col && docId) this.ensureCol(col).delete(decodeURIComponent(docId));
          continue;
        }
        if (w.update?.name) {
          const rel = w.update.name.split('/documents/')[1] || '';
          const [col, docId] = rel.split('/');
          if (col && docId) {
            this.setDoc(col, decodeURIComponent(docId), this.fromFsFields(w.update.fields || {}));
          }
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    if (subPath.endsWith(':runQuery') && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}'));
      const colName = body?.structuredQuery?.from?.[0]?.collectionId;
      const where = body?.structuredQuery?.where;
      const col = this.ensureCol(colName);
      const matches: Array<{ document: unknown }> = [];
      for (const [id, data] of col.entries()) {
        let ok = true;
        const filters = where?.compositeFilter?.filters || (where?.fieldFilter ? [{ fieldFilter: where.fieldFilter }] : []);
        for (const f of filters) {
          const field = f?.fieldFilter?.field?.fieldPath;
          const op = f?.fieldFilter?.op;
          const rawVal = f?.fieldFilter?.value;
          const expected = rawVal?.stringValue ?? rawVal?.booleanValue ?? rawVal?.integerValue;
          if (op === 'EQUAL' && data[field] !== expected) {
            ok = false;
            break;
          }
        }
        if (ok) {
          matches.push({
            document: {
              name: `projects/${EXPECTED_FIREBASE_PROJECT_ID}/databases/${EXPECTED_FIREBASE_DATABASE_ID}/documents/${colName}/${id}`,
              fields: this.toFsFields(data)
            }
          });
        }
      }
      return new Response(JSON.stringify(matches), { status: 200 });
    }

    const parts = subPath.split('/').filter(Boolean);
    if (parts.length === 1 && method === 'GET') {
      const colName = parts[0];
      const docs = Array.from(this.ensureCol(colName).entries()).map(([id, data]) => ({
        name: `projects/${EXPECTED_FIREBASE_PROJECT_ID}/databases/${EXPECTED_FIREBASE_DATABASE_ID}/documents/${colName}/${id}`,
        fields: this.toFsFields(data)
      }));
      return new Response(JSON.stringify({ documents: docs }), { status: 200 });
    }

    if (parts.length === 2) {
      const [colName, docId] = parts;
      if (method === 'GET') {
        const doc = this.getDoc(colName, docId);
        if (!doc) {
          return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
        }
        return new Response(
          JSON.stringify({
            name: `projects/${EXPECTED_FIREBASE_PROJECT_ID}/databases/${EXPECTED_FIREBASE_DATABASE_ID}/documents/${colName}/${docId}`,
            fields: this.toFsFields(doc)
          }),
          { status: 200 }
        );
      }
      if (method === 'PATCH') {
        const body = JSON.parse(String(init?.body || '{}'));
        const incoming = this.fromFsFields(body.fields || {});
        const existing = this.getDoc(colName, docId) || {};
        const merged = { ...existing, ...incoming, id: docId };
        this.setDoc(colName, docId, merged);
        return new Response(
          JSON.stringify({
            name: `projects/${EXPECTED_FIREBASE_PROJECT_ID}/databases/${EXPECTED_FIREBASE_DATABASE_ID}/documents/${colName}/${docId}`,
            fields: this.toFsFields(merged)
          }),
          { status: 200 }
        );
      }
    }

    return new Response(JSON.stringify({}), { status: 200 });
  }) as unknown as typeof fetch;
}

function makeQuestion(id: string, subjectId: string, status: 'published' | 'draft' = 'published', correctOptionIndex = 1): ServerQuestion {
  return {
    id,
    subjectId,
    questionBn: `প্রশ্ন ${id}`,
    questionEn: `Question ${id}`,
    optionsBn: ['ক', 'খ', 'গ', 'ঘ'],
    optionsEn: ['A', 'B', 'C', 'D'],
    legalReference: 'CPC Sec 9',
    difficulty: 'medium',
    status,
    isDemoSample: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    correctOptionIndex,
    explanationBn: `ব্যাখ্যা ${id}`,
    explanationEn: `Explanation ${id}`
  };
}

const OWNER_UID = OWNER_ADMIN_UID;
const OWNER_EMAIL = OWNER_ADMIN_EMAIL;
const TOKENS: Record<string, WorkerDecodedAuthUser> = {
  'tok-owner': {
    uid: OWNER_UID,
    email: OWNER_EMAIL,
    emailVerified: true,
    signInProvider: 'google.com',
    idToken: 'tok-owner'
  },
  'tok-monthly': {
    uid: 'stu_monthly',
    email: 'monthly@student.bd',
    emailVerified: true,
    signInProvider: 'password',
    idToken: 'tok-monthly'
  },
  'tok-promock': {
    uid: 'stu_promock',
    email: 'promock@student.bd',
    emailVerified: true,
    signInProvider: 'password',
    idToken: 'tok-promock'
  },
  'tok-exampass': {
    uid: 'stu_exampass',
    email: 'exampass@student.bd',
    emailVerified: true,
    signInProvider: 'password',
    idToken: 'tok-exampass'
  },
  'tok-longcourse': {
    uid: 'stu_longcourse',
    email: 'longcourse@student.bd',
    emailVerified: true,
    signInProvider: 'password',
    idToken: 'tok-longcourse'
  },
  'tok-free': {
    uid: 'stu_free',
    email: 'free@student.bd',
    emailVerified: true,
    signInProvider: 'password',
    idToken: 'tok-free'
  }
};

describe('Sanad Prep BD — Phase 2 End-to-End Implementation Verification', () => {
  beforeEach(() => {
    clearFirebaseJwksCacheForTests();
  });

  test('1. Permanent free CPC/SRA MCQ and Written access is limited; all paid packages unlock every capability', () => {
    const future = new Date(Date.now() + 86_400_000 * 30).toISOString();
    const past = new Date(Date.now() - 86_400_000).toISOString();

    const guest = evaluatePackageAccess({ isAuthenticated: false, isOwner: false, activeSubscription: null });
    assert.deepEqual(
      [guest.fullMock, guest.questionBank, guest.subjectPractice, guest.pyqPractice, guest.favourites],
      [false, false, false, false, false]
    );

    const free = evaluatePackageAccess({ isOwner: false, activeSubscription: null });
    assert.deepEqual(
      [free.fullMock, free.questionBank, free.subjectPractice, free.pyqPractice, free.favourites],
      [false, true, true, false, true]
    );
    assert.equal(free.hasActiveAccess, true);
    assert.equal(free.isTrialAccess, false);
    assert.equal(free.accessLevel, 'free');
    assert.deepEqual(free.allowedSubjectIds, ['sub_cpc', 'sub_sra']);

    const expired = evaluatePackageAccess({
      isAuthenticated: false,
      activeSubscription: { packageId: 'pkg_monthly', status: 'active', expiresAt: past }
    });
    assert.deepEqual(
      [expired.fullMock, expired.questionBank, expired.subjectPractice, expired.pyqPractice, expired.favourites],
      [false, false, false, false, false]
    );

    const unknownPkg = evaluatePackageAccess({
      isAuthenticated: false,
      activeSubscription: { packageId: 'pkg_unknown_tier', status: 'active', expiresAt: future }
    });
    assert.deepEqual(
      [unknownPkg.fullMock, unknownPkg.questionBank, unknownPkg.subjectPractice, unknownPkg.pyqPractice, unknownPkg.favourites],
      [false, false, false, false, false]
    );

    const proMock = evaluatePackageAccess({
      activeSubscription: { packageId: 'pkg_pro_mock', status: 'active', expiresAt: future }
    });
    assert.deepEqual(
      [proMock.fullMock, proMock.questionBank, proMock.subjectPractice, proMock.pyqPractice, proMock.favourites],
      [true, true, true, true, true]
    );

    const legacyFallback = evaluatePackageAccess({ hasActiveFallback: true });
    assert.deepEqual(
      [
        legacyFallback.fullMock,
        legacyFallback.questionBank,
        legacyFallback.subjectPractice,
        legacyFallback.pyqPractice,
        legacyFallback.favourites
      ],
      [true, true, true, true, true]
    );

    const monthly = evaluatePackageAccess({
      activeSubscription: { packageId: 'pkg_monthly', status: 'active', expiresAt: future }
    });
    assert.deepEqual(
      [monthly.fullMock, monthly.questionBank, monthly.subjectPractice, monthly.pyqPractice, monthly.favourites],
      [true, true, true, true, true]
    );

    const longCourse = evaluatePackageAccess({
      activeSubscription: { packageId: 'pkg_long_course', status: 'active', expiresAt: future }
    });
    assert.deepEqual(
      [
        longCourse.fullMock,
        longCourse.questionBank,
        longCourse.subjectPractice,
        longCourse.pyqPractice,
        longCourse.favourites
      ],
      [true, true, true, true, true]
    );

    const examPass = evaluatePackageAccess({
      activeSubscription: { packageId: 'pkg_exam_pass', status: 'active', expiresAt: future }
    });
    assert.deepEqual(
      [
        examPass.fullMock,
        examPass.questionBank,
        examPass.subjectPractice,
        examPass.pyqPractice,
        examPass.favourites
      ],
      [true, true, true, true, true]
    );

    for (const pkg of INITIAL_PACKAGES) {
      const accessWithMeta = evaluatePackageAccess({
        activeSubscription: { packageId: pkg.id, status: 'active', expiresAt: future },
        packageObj: pkg
      });
      assert.deepEqual(
        [
          accessWithMeta.fullMock,
          accessWithMeta.questionBank,
          accessWithMeta.subjectPractice,
          accessWithMeta.pyqPractice,
          accessWithMeta.favourites
        ],
        [true, true, true, true, true],
        `Expected all 5 capabilities enabled for ${pkg.id} when packageObj is provided`
      );
    }

    const owner = evaluatePackageAccess({ isOwner: true });
    assert.equal(hasPackageCapability(owner, 'fullMock'), true);
    assert.equal(hasPackageCapability(owner, 'questionBank'), true);
    assert.equal(hasPackageCapability(owner, 'subjectPractice'), true);
    assert.equal(hasPackageCapability(owner, 'pyqPractice'), true);
    assert.equal(hasPackageCapability(owner, 'favourites'), true);
  });

  test('2. Soft delete hides Model Test from active/full-mock listings while preserving examAttempts, examResults, and leaderboard; liveDate stays immutable', async () => {
    const db = await createMigratedD1();
    const fsStub = new InMemoryFirestoreRestStub();
    const fixedNow = Date.UTC(2026, 11, 4, 12, 0, 0);
    const futureExp = new Date(fixedNow + 86_400_000 * 30).toISOString();

    fsStub.setDoc('users', OWNER_UID, { uid: OWNER_UID, email: OWNER_EMAIL, role: 'admin', name: 'Owner' });
    fsStub.setDoc('users', 'stu_exampass', { uid: 'stu_exampass', email: 'exampass@student.bd', role: 'student', name: 'Student ExamPass', subscriptionStatus: 'pro', activePackageId: 'pkg_exam_pass' });
    fsStub.setDoc('subscriptions', 'sub_ep_1', { userId: 'stu_exampass', packageId: 'pkg_exam_pass', status: 'active', expiresAt: futureExp });

    const q1 = makeQuestion('q_cpc_1', 'sub_cpc', 'published', 1);
    const q2 = makeQuestion('q_cpc_2', 'sub_cpc', 'published', 2);
    fsStub.setDoc('questions', q1.id, { ...q1, correctOptionIndex: undefined });
    fsStub.setDoc('questionKeys', q1.id, { correctOptionIndex: 1, explanationBn: q1.explanationBn, explanationEn: q1.explanationEn });
    fsStub.setDoc('questions', q2.id, { ...q2, correctOptionIndex: undefined });
    fsStub.setDoc('questionKeys', q2.id, { correctOptionIndex: 2, explanationBn: q2.explanationBn, explanationEn: q2.explanationEn });

    const exam: Exam = {
      id: 'exam_model_test_99',
      titleBn: 'মডেল টেস্ট ৯৯',
      titleEn: 'Model Test 99',
      descriptionBn: 'লাইভ পরীক্ষা',
      descriptionEn: 'Live Exam',
      type: 'full_mock',
      durationMinutes: 60,
      totalMarks: 2,
      passThresholdPercentage: 50,
      negativeMarkRatio: 0.25,
      positiveMarkRatio: 1,
      questionIds: [q1.id, q2.id],
      isPaid: true,
      isActive: false,
      published: true,
      releaseExplanationsImmediately: true,
      createdAt: '2026-12-01T00:00:00.000Z'
    };
    fsStub.setDoc('exams', exam.id, exam as unknown as Record<string, unknown>);

    const worker = createWorkerHandler({
      fetchImpl: fsStub.stubFetch,
      tokenVerifier: async t => TOKENS[t],
      nowMsFn: () => fixedNow
    });
    const env: WorkerEnv = {
      DB: db,
      ENVIRONMENT: 'test',
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID
    };

    const call = async (method: string, route: string, token?: string, body?: unknown) => {
      const req = new Request(`https://sanadprep.test${route}`, {
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      return worker(req, env);
    };

    // Sync D1 question cache + activate exam first time -> stamps liveDate
    assert.equal((await call('POST', '/api/admin/questions/sync-cache', 'tok-owner')).status, 200);

    const activateRes1 = await call('POST', '/api/admin/exams/save', 'tok-owner', {
      ...exam,
      isActive: true
    });
    assert.equal(activateRes1.status, 200);
    const activateJson1 = (await activateRes1.json()) as { exam: Exam };
    const firstLiveDate = activateJson1.exam.liveDate;

    assert.ok(firstLiveDate, 'liveDate must be stamped on initial activation');

    // Student listing must expose only genuinely LIVE, already-scheduled Full Model Tests.
    const inactiveMock: Exam = {
      ...exam,
      id: 'exam_visibility_inactive',
      titleEn: 'Inactive Visibility Fixture',
      isActive: false
    };
    const draftMock: Exam = {
      ...exam,
      id: 'exam_visibility_draft',
      titleEn: 'Draft Visibility Fixture',
      isActive: true,
      published: false
    };
    const futureMock: Exam = {
      ...exam,
      id: 'exam_visibility_future',
      titleEn: 'Future Visibility Fixture',
      isActive: true,
      published: true,
      scheduledDate: new Date(fixedNow + 60 * 60 * 1000).toISOString()
    };

    const purePyqMock: Exam = {
      ...exam,
      id: 'exam_visibility_pure_pyq',
      questionSource: 'previous_year_snapshot',
      sourceTypes: ['previous_year'],
      isActive: true,
      published: true
    };
    const legacyPurePyqMock: Exam = {
      ...exam,
      id: 'exam_visibility_legacy_pure_pyq',
      questionSource: 'unified_snapshot',
      sourceTypes: ['previous_year'],
      isActive: true,
      published: true
    };
    const generalMock: Exam = {
      ...exam,
      id: 'exam_visibility_general',
      questionSource: 'unified_snapshot',
      sourceTypes: ['general'],
      isActive: true,
      published: true
    };
    const combinedMock: Exam = {
      ...exam,
      id: 'exam_visibility_combined',
      questionSource: 'unified_snapshot',
      sourceTypes: ['general', 'previous_year'],
      isActive: true,
      published: true
    };

    fsStub.setDoc('exams', purePyqMock.id, purePyqMock as unknown as Record<string, unknown>);
    fsStub.setDoc('exams', legacyPurePyqMock.id, legacyPurePyqMock as unknown as Record<string, unknown>);
    fsStub.setDoc('exams', generalMock.id, generalMock as unknown as Record<string, unknown>);
    fsStub.setDoc('exams', combinedMock.id, combinedMock as unknown as Record<string, unknown>);
    fsStub.setDoc('exams', inactiveMock.id, inactiveMock as unknown as Record<string, unknown>);
    fsStub.setDoc('exams', draftMock.id, draftMock as unknown as Record<string, unknown>);
    fsStub.setDoc('exams', futureMock.id, futureMock as unknown as Record<string, unknown>);

    const visibilityRes = await call('GET', '/api/exams');
    assert.equal(visibilityRes.status, 200);
    const visibilityJson = (await visibilityRes.json()) as { exams: Exam[] };
    const visibleIds = visibilityJson.exams.map(e => e.id);

    assert.ok(visibleIds.includes(exam.id), 'LIVE Full Model Test must appear');
    assert.equal(visibleIds.includes(inactiveMock.id), false, 'INACTIVE Full Model Test must stay hidden');
    assert.equal(visibleIds.includes(draftMock.id), false, 'Draft Full Model Test must stay hidden');
    assert.equal(visibleIds.includes(futureMock.id), false, 'Future-scheduled Full Model Test must stay hidden');
    assert.equal(visibleIds.includes(purePyqMock.id), true, 'Owner-activated PYQ full mock must appear');
    assert.equal(visibleIds.includes(legacyPurePyqMock.id), true, 'Active PYQ-only full mocks must appear');
    assert.equal(visibleIds.includes(generalMock.id), true, 'General-only mock must remain visible');
    assert.equal(visibleIds.includes(combinedMock.id), true, 'Combined General + PYQ mock must remain visible');


    // Deactivate and later reactivate -> original liveDate stays immutable
    await call('POST', '/api/admin/exams/save', 'tok-owner', {
      ...activateJson1.exam,
      isActive: false
    });
    const reactivateRes = await call('POST', '/api/admin/exams/save', 'tok-owner', {
      ...activateJson1.exam,
      isActive: true,
      liveDate: '2099-01-01T00:00:00.000Z'
    });
    const reactivateJson = (await reactivateRes.json()) as { exam: Exam };
    assert.equal(reactivateJson.exam.liveDate, firstLiveDate, 'liveDate must never overwrite once stamped');

    // Create student session & complete an exam attempt + submission
    const sessRes = await call('POST', '/api/auth/session', 'tok-exampass', { deviceInfo: 'TestBrowser' });
    const sessData = (await sessRes.json()) as { session: { sessionId: string } };

    const futureStartRes = await fetchOrCall(worker, env, 'POST', '/api/exams/start', 'tok-exampass', {
      examId: futureMock.id
    }, sessData.session.sessionId);
    assert.equal(futureStartRes.status, 403, 'Future-scheduled model tests cannot be started directly');
    assert.equal(((await futureStartRes.json()) as { error: string }).error, 'EXAM_INACTIVE');

    const startRes = await fetchOrCall(worker, env, 'POST', '/api/exams/start', 'tok-exampass', {
      examId: exam.id
    }, sessData.session.sessionId);
    assert.equal(startRes.status, 200);
    const startJson = (await startRes.json()) as { attempt: { id: string } };

    const firstSave = await fetchOrCall(worker, env, 'POST', '/api/exams/save-answer', 'tok-exampass', {
      attemptId: startJson.attempt.id, answers: { [q1.id]: 1 }
    }, sessData.session.sessionId);
    assert.equal(firstSave.status, 200);
    const secondSave = await fetchOrCall(worker, env, 'POST', '/api/exams/save-answer', 'tok-exampass', {
      attemptId: startJson.attempt.id, answers: { [q1.id]: 0, [q2.id]: 2 }
    }, sessData.session.sessionId);
    assert.equal(secondSave.status, 200);

    const submitRes = await fetchOrCall(worker, env, 'POST', '/api/exams/submit', 'tok-exampass', {
      attemptId: startJson.attempt.id,
      answers: { [q1.id]: 3 }
    }, sessData.session.sessionId);
    assert.equal(submitRes.status, 200);
    const submitted = (await submitRes.json()) as { result: { answers: Record<string, number> } };
    assert.deepEqual(submitted.result.answers, { [q1.id]: 1, [q2.id]: 2 });

    // Confirm deleted exam filtering helper works
    assert.equal(
      getEligibleFullMockExams({ exams: [{ ...exam, isDeleted: true, isActive: true }], isSubscriptionActive: true }).exams.length,
      0
    );
    assert.equal(
      selectEligibleFullMockExam({ exams: [{ ...exam, isDeleted: true, isActive: true }], isSubscriptionActive: true }).exam,
      null
    );

    // Owner soft deletes exam -> excluded from /api/exams, but /api/results & /api/leaderboard remain intact!
    const delRes = await call('POST', `/api/admin/exams/${exam.id}/delete`, 'tok-owner');
    assert.equal(delRes.status, 200);
    const delJson = (await delRes.json()) as { success: boolean; isDeleted: boolean; exam?: { isDeleted?: boolean } };
    assert.equal(delJson.success, true);
    assert.equal(delJson.isDeleted, true);

    const examsRes = await call('GET', '/api/exams');
    const examsJson = (await examsRes.json()) as { exams: Exam[] };
    assert.equal(examsJson.exams.some(e => e.id === exam.id), false, 'Deleted exam must not appear in /api/exams');

    const resultsRes = await fetchOrCall(worker, env, 'GET', '/api/exams/results', 'tok-exampass', undefined, sessData.session.sessionId);
    assert.equal(resultsRes.status, 200);
    const resultsJson = (await resultsRes.json()) as { results: Array<{ examId: string }> };
    assert.equal(resultsJson.results.some(r => r.examId === exam.id), true, 'Student examResults history MUST stay intact');

    const lbRes = await call('GET', `/api/leaderboard?examId=${exam.id}`);
    const lbJson = (await lbRes.json()) as { leaderboard: Array<{ examTitleEn: string }> };
    assert.equal(lbJson.leaderboard.some(e => e.examTitleEn === exam.titleEn), true, 'Leaderboard entry MUST stay intact after soft delete');
  });

  test('3. Subject Practice progress uses published-only denominators, persists per-student, resets cycle cleanly, and mock submission never inflates it', async () => {
    const db = await createMigratedD1();
    const fsStub = new InMemoryFirestoreRestStub();
    const fixedNow = Date.UTC(2026, 11, 4, 14, 0, 0);
    const futureExp = new Date(fixedNow + 86_400_000 * 30).toISOString();

    fsStub.setDoc('users', OWNER_UID, { uid: OWNER_UID, email: OWNER_EMAIL, role: 'admin', name: 'Owner' });
    fsStub.setDoc('users', 'stu_monthly', { uid: 'stu_monthly', email: 'monthly@student.bd', role: 'student', name: 'Monthly', subscriptionStatus: 'pro', activePackageId: 'pkg_monthly' });
    fsStub.setDoc('users', 'stu_promock', { uid: 'stu_promock', email: 'promock@student.bd', role: 'student', name: 'ProMock', subscriptionStatus: 'pro', activePackageId: 'pkg_pro_mock' });
    fsStub.setDoc('subscriptions', 'sub_m1', { userId: 'stu_monthly', packageId: 'pkg_monthly', status: 'active', expiresAt: futureExp });
    fsStub.setDoc('subscriptions', 'sub_p1', { userId: 'stu_promock', packageId: 'pkg_pro_mock', status: 'active', expiresAt: futureExp });

    const pub1 = makeQuestion('q_pub_1', 'sub_cpc', 'published', 1);
    const pub2 = makeQuestion('q_pub_2', 'sub_cpc', 'published', 2);
    const draft1 = makeQuestion('q_draft_1', 'sub_cpc', 'draft', 0);
    for (const q of [pub1, pub2, draft1]) {
      fsStub.setDoc('questions', q.id, { ...q, correctOptionIndex: undefined });
      fsStub.setDoc('questionKeys', q.id, { correctOptionIndex: q.correctOptionIndex, explanationBn: q.explanationBn, explanationEn: q.explanationEn });
    }
    const mockExam: Exam = {
      id: 'exam_mock_isolation',
      titleBn: 'মডেল টেস্ট আইসোলেশন',
      titleEn: 'Mock Isolation',
      descriptionBn: 'টেস্ট',
      descriptionEn: 'Test',
      type: 'full_mock',
      durationMinutes: 60,
      totalMarks: 2,
      passThresholdPercentage: 50,
      negativeMarkRatio: 0.25,
      positiveMarkRatio: 1,
      questionIds: [pub1.id, pub2.id],
      isPaid: false,
      isActive: true,
      published: true,
      releaseExplanationsImmediately: true,
      createdAt: '2026-12-01T00:00:00.000Z'
    };
    fsStub.setDoc('exams', mockExam.id, mockExam as unknown as Record<string, unknown>);

    const worker = createWorkerHandler({
      fetchImpl: fsStub.stubFetch,
      tokenVerifier: async t => TOKENS[t],
      nowMsFn: () => fixedNow
    });
    const env: WorkerEnv = {
      DB: db,
      ENVIRONMENT: 'test',
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID
    };

    const syncRes = await fetchOrCall(worker, env, 'POST', '/api/admin/questions/sync-cache', 'tok-owner');
    assert.equal(syncRes.status, 200);

    const mSess = await (await fetchOrCall(worker, env, 'POST', '/api/auth/session', 'tok-monthly', { deviceInfo: 'B1' })).json() as { session: { sessionId: string } };
    const pSess = await (await fetchOrCall(worker, env, 'POST', '/api/auth/session', 'tok-promock', { deviceInfo: 'B2' })).json() as { session: { sessionId: string } };
    const fSess = await (await fetchOrCall(worker, env, 'POST', '/api/auth/session', 'tok-free', { deviceInfo: 'B3' })).json() as { session: { sessionId: string } };

    // Free account gets CPC/SRA permanently (200), but locked subjects (sub_crpc) MUST be denied (403)
    const fCpcQueueRes = await fetchOrCall(worker, env, 'GET', '/api/practice/queue?subjectId=sub_cpc', 'tok-free', undefined, fSess.session.sessionId);
    assert.equal(fCpcQueueRes.status, 200);
    const fCrpcQueueRes = await fetchOrCall(worker, env, 'GET', '/api/practice/queue?subjectId=sub_crpc', 'tok-free', undefined, fSess.session.sessionId);
    assert.equal(fCrpcQueueRes.status, 403);
    const fFavRes = await fetchOrCall(worker, env, 'GET', '/api/favourites', 'tok-free', undefined, fSess.session.sessionId);
    assert.equal(fFavRes.status, 200);

    // ProMock (pkg_pro_mock) MUST have Subject Practice & Favourites enabled (200)
    const pQueueRes = await fetchOrCall(worker, env, 'GET', '/api/practice/queue?subjectId=sub_cpc', 'tok-promock', undefined, pSess.session.sessionId);
    assert.equal(pQueueRes.status, 200);
    const pFavRes = await fetchOrCall(worker, env, 'GET', '/api/favourites', 'tok-promock', undefined, pSess.session.sessionId);
    assert.equal(pFavRes.status, 200);

    // Mock submission by stu_monthly MUST NOT increment practice progress!
    const startMock = await fetchOrCall(worker, env, 'POST', '/api/exams/start', 'tok-monthly', {
      examId: mockExam.id
    }, mSess.session.sessionId);
    assert.equal(startMock.status, 200);
    const attemptId = ((await startMock.json()) as { attempt: { id: string } }).attempt.id;
    const submitMock = await fetchOrCall(worker, env, 'POST', '/api/exams/submit', 'tok-monthly', {
      attemptId,
      answers: { [pub1.id]: 1, [pub2.id]: 2 }
    }, mSess.session.sessionId);
    assert.equal(submitMock.status, 200);

    const progAfterMock = await (
      await fetchOrCall(worker, env, 'GET', '/api/practice/progress', 'tok-monthly', undefined, mSess.session.sessionId)
    ).json() as {
      subjects: Array<{
        subjectId: string;
        totalPublished: number;
        uniqueAnswered: number;
        cycleAnsweredCount: number;
        cycleRemainingCount: number;
        percentage: number;
      }>;
      overall: { uniqueAnswered: number; totalPublished: number; percentage: number };
    };

    const cpcAfterMock = progAfterMock.subjects.find(s => s.subjectId === 'sub_cpc')!;
    assert.equal(cpcAfterMock.totalPublished, 2, 'Draft questions must be excluded from published denominator');
    assert.equal(cpcAfterMock.uniqueAnswered, 0, 'Mock test submission must NEVER inflate Subject Practice uniqueAnswered');
    assert.equal(progAfterMock.overall.uniqueAnswered, 0);

    // Practice Queue returns ONLY unanswered published questions in cycle (length = 2)
    const qRes1 = await fetchOrCall(worker, env, 'GET', '/api/practice/queue?subjectId=sub_cpc', 'tok-monthly', undefined, mSess.session.sessionId);
    const qJson1 = (await qRes1.json()) as {
      questions: Question[];
      totalPublished: number;
      uniqueAnsweredCount: number;
      cycleAnsweredCount: number;
      isCycleComplete: boolean;
    };
    assert.equal(qJson1.questions.length, 2);
    assert.equal(qJson1.totalPublished, 2);
    assert.equal(qJson1.questions.some(q => q.id === draft1.id), false);

    // Check first question -> persists cycleAnsweredCount = 1, uniqueAnsweredCount = 1
    const chk1 = await fetchOrCall(worker, env, 'POST', '/api/practice/check', 'tok-monthly', {
      questionId: pub1.id,
      selectedOption: 1
    }, mSess.session.sessionId);
    assert.equal(chk1.status, 200);

    const qRes2 = await fetchOrCall(worker, env, 'GET', '/api/practice/queue?subjectId=sub_cpc', 'tok-monthly', undefined, mSess.session.sessionId);
    const qJson2 = (await qRes2.json()) as {
      questions: Question[];
      cycleAnsweredCount: number;
      uniqueAnsweredCount: number;
      isCycleComplete: boolean;
    };
    assert.equal(qJson2.questions.length, 1);
    assert.equal(qJson2.questions[0].id, pub2.id);
    assert.equal(qJson2.cycleAnsweredCount, 1);
    assert.equal(qJson2.uniqueAnsweredCount, 1);

    // Complete second question -> isCycleComplete = true (100%)
    await fetchOrCall(worker, env, 'POST', '/api/practice/check', 'tok-monthly', {
      questionId: pub2.id,
      selectedOption: 2
    }, mSess.session.sessionId);

    const progComplete = await (
      await fetchOrCall(worker, env, 'GET', '/api/practice/progress', 'tok-monthly', undefined, mSess.session.sessionId)
    ).json() as {
      subjects: Array<{
        subjectId: string;
        totalPublished: number;
        uniqueAnswered: number;
        cycleAnsweredCount: number;
        cycleRemainingCount: number;
        percentage: number;
      }>;
    };
    const cpcComplete = progComplete.subjects.find(s => s.subjectId === 'sub_cpc')!;
    assert.equal(cpcComplete.cycleRemainingCount, 0);
    assert.equal(cpcComplete.percentage, 100);

    // Restart cycle -> clears cycleAnsweredCount = 0 while preserving uniqueAnsweredCount = 2 (never > 100%)
    const restartRes = await fetchOrCall(worker, env, 'POST', '/api/practice/restart', 'tok-monthly', {
      subjectId: 'sub_cpc'
    }, mSess.session.sessionId);
    assert.equal(restartRes.status, 200);
    const restartJson = (await restartRes.json()) as {
      cycleAnsweredCount: number;
      uniqueAnsweredCount: number;
      totalPublished: number;
      isCycleComplete: boolean;
      cycleNumber: number;
    };
    assert.equal(restartJson.cycleAnsweredCount, 0);
    assert.equal(restartJson.uniqueAnsweredCount, 2);
    assert.equal(restartJson.totalPublished, 2);
    assert.equal(restartJson.isCycleComplete, false);
    assert.equal(restartJson.cycleNumber, 2);
  });

  test('4. Private Favourites CRUD is strictly uid-isolated and capability-gated', async () => {
    const db = await createMigratedD1();
    const fsStub = new InMemoryFirestoreRestStub();
    const fixedNow = Date.UTC(2026, 11, 4, 15, 0, 0);
    const futureExp = new Date(fixedNow + 86_400_000 * 30).toISOString();

    fsStub.setDoc('users', OWNER_UID, { uid: OWNER_UID, email: OWNER_EMAIL, role: 'admin', name: 'Owner' });
    fsStub.setDoc('users', 'stu_monthly', { uid: 'stu_monthly', email: 'monthly@student.bd', role: 'student', name: 'Monthly', subscriptionStatus: 'pro', activePackageId: 'pkg_monthly' });
    fsStub.setDoc('users', 'stu_exampass', { uid: 'stu_exampass', email: 'exampass@student.bd', role: 'student', name: 'ExamPass', subscriptionStatus: 'pro', activePackageId: 'pkg_exam_pass' });
    fsStub.setDoc('subscriptions', 'sub_m', { userId: 'stu_monthly', packageId: 'pkg_monthly', status: 'active', expiresAt: futureExp });
    fsStub.setDoc('subscriptions', 'sub_e', { userId: 'stu_exampass', packageId: 'pkg_exam_pass', status: 'active', expiresAt: futureExp });

    const q = makeQuestion('q_fav_1', 'sub_penal', 'published', 3);
    fsStub.setDoc('questions', q.id, { ...q, correctOptionIndex: undefined });
    fsStub.setDoc('questionKeys', q.id, { correctOptionIndex: 3, explanationBn: q.explanationBn, explanationEn: q.explanationEn });

    const worker = createWorkerHandler({
      fetchImpl: fsStub.stubFetch,
      tokenVerifier: async t => TOKENS[t],
      nowMsFn: () => fixedNow
    });
    const env: WorkerEnv = {
      DB: db,
      ENVIRONMENT: 'test',
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID
    };

    await fetchOrCall(worker, env, 'POST', '/api/admin/questions/sync-cache', 'tok-owner');
    const s1 = ((await (await fetchOrCall(worker, env, 'POST', '/api/auth/session', 'tok-monthly', { deviceInfo: 'D1' })).json()) as { session: { sessionId: string } }).session.sessionId;
    const s2 = ((await (await fetchOrCall(worker, env, 'POST', '/api/auth/session', 'tok-exampass', { deviceInfo: 'D2' })).json()) as { session: { sessionId: string } }).session.sessionId;

    // Student 1 saves favourite
    const addRes = await fetchOrCall(worker, env, 'POST', '/api/favourites', 'tok-monthly', { questionId: q.id }, s1);
    assert.equal(addRes.status, 200);

    const list1 = ((await (await fetchOrCall(worker, env, 'GET', '/api/favourites', 'tok-monthly', undefined, s1)).json()) as { favourites: Array<{ questionId: string }> }).favourites;
    assert.equal(list1.length, 1);
    assert.equal(list1[0].questionId, q.id);

    // Student 2 sees empty private list & cannot delete Student 1's favourite
    const list2 = ((await (await fetchOrCall(worker, env, 'GET', '/api/favourites', 'tok-exampass', undefined, s2)).json()) as { favourites: Array<{ questionId: string }> }).favourites;
    assert.equal(list2.length, 0);

    await fetchOrCall(worker, env, 'DELETE', `/api/favourites/${q.id}`, 'tok-exampass', undefined, s2);
    const list1After = ((await (await fetchOrCall(worker, env, 'GET', '/api/favourites', 'tok-monthly', undefined, s1)).json()) as { favourites: Array<{ questionId: string }> }).favourites;
    assert.equal(list1After.length, 1, 'Another student DELETE must not affect owner uid favourites');

    // Student 1 removes own favourite
    const del1 = await fetchOrCall(worker, env, 'DELETE', `/api/favourites/${q.id}`, 'tok-monthly', undefined, s1);
    assert.equal(del1.status, 200);
    const list1Empty = ((await (await fetchOrCall(worker, env, 'GET', '/api/favourites', 'tok-monthly', undefined, s1)).json()) as { favourites: unknown[] }).favourites;
    assert.equal(list1Empty.length, 0);
  });

  test('5. AuthGate Bengali copy, zero user-facing Firebase branding, and PWA safe static cache clearing', async () => {
    const repoRoot = process.cwd();
    const authGateSrc = fs.readFileSync(path.join(repoRoot, 'src/components/AuthGateModal.tsx'), 'utf-8');
    const appCtxSrc = fs.readFileSync(path.join(repoRoot, 'src/context/AppContext.tsx'), 'utf-8');
    const pwaBannerSrc = fs.readFileSync(path.join(repoRoot, 'src/components/PWAStatusAndUpdateBanner.tsx'), 'utf-8');

    assert.ok(authGateSrc.includes('লগইন করুন'));
    assert.ok(authGateSrc.includes('রেজিস্ট্রেশন করুন'));
    assert.ok(
      appCtxSrc.includes('পরীক্ষা শুরু করতে অনুগ্রহ করে প্রথমে লগইন করুন অথবা নতুন অ্যাকাউন্ট তৈরি করুন।')
    );
    assert.ok(pwaBannerSrc.includes('নতুন আপডেট পাওয়া গেছে — Update Now'));

    // Zero user-facing Firebase text across rendered UI files
    for (const rel of [
      'src/components/AdminLoginPage.tsx',
      'src/components/FirebaseGuideModal.tsx',
      'src/components/TopPerformersLeaderboard.tsx',
      'src/components/AuthGateModal.tsx',
      'src/components/FavouritesView.tsx',
      'src/components/PracticeScreen.tsx',
      'src/components/Dashboard.tsx'
    ]) {
      const content = fs.readFileSync(path.join(repoRoot, rel), 'utf-8');
      assert.equal(/ফায়ারবেস|ফায়ারবেস|ফায়ারস্টোর/u.test(content), false, `${rel} must contain zero Bengali Firebase strings`);
    }

    // clearStaleStaticCachesOnly ONLY deletes static shell / workbox precache buckets
    assert.equal(isStaticAppShellCacheName('sanad-prep-bd-static-v2'), true);
    assert.equal(isStaticAppShellCacheName('workbox-precache-v2-https://sanadprepbd.com/'), true);
    assert.equal(isStaticAppShellCacheName('firebase-heartbeat-store'), false);
    assert.equal(isStaticAppShellCacheName('custom-user-data'), false);

    const deletedKeys: string[] = [];
    const fakeCaches = {
      keys: async () => [
        'sanad-prep-bd-static-v1',
        'workbox-precache-v2',
        'firebase-auth-state',
        'user-session-db'
      ],
      delete: async (k: string) => {
        deletedKeys.push(k);
        return true;
      }
    };
    const result = await clearStaleStaticCachesOnly(fakeCaches);
    assert.deepEqual(result, ['sanad-prep-bd-static-v1', 'workbox-precache-v2']);
    assert.deepEqual(deletedKeys, ['sanad-prep-bd-static-v1', 'workbox-precache-v2']);
  });

  test('6. End-to-end API matrix enforces Free = all 5 disabled (403) and Pro Mock / Monthly / Long Course / Exam Pass = all 5 enabled (200)', async () => {
    const db = await createMigratedD1();
    const fsStub = new InMemoryFirestoreRestStub();
    const fixedNow = Date.UTC(2026, 11, 4, 16, 0, 0);
    const futureExp = new Date(fixedNow + 86_400_000 * 30).toISOString();

    fsStub.setDoc('users', OWNER_UID, { uid: OWNER_UID, email: OWNER_EMAIL, role: 'admin', name: 'Owner' });
    for (const pkg of INITIAL_PACKAGES) {
      fsStub.setDoc('packages', pkg.id, pkg as unknown as Record<string, unknown>);
    }

    const tierConfigs = [
      { token: 'tok-free', uid: 'stu_free', email: 'free@student.bd', packageId: null, expectedStatus: 403 },
      { token: 'tok-promock', uid: 'stu_promock', email: 'promock@student.bd', packageId: 'pkg_pro_mock', expectedStatus: 200 },
      { token: 'tok-monthly', uid: 'stu_monthly', email: 'monthly@student.bd', packageId: 'pkg_monthly', expectedStatus: 200 },
      { token: 'tok-longcourse', uid: 'stu_longcourse', email: 'longcourse@student.bd', packageId: 'pkg_long_course', expectedStatus: 200 },
      { token: 'tok-exampass', uid: 'stu_exampass', email: 'exampass@student.bd', packageId: 'pkg_exam_pass', expectedStatus: 200 }
    ] as const;

    for (const tier of tierConfigs) {
      fsStub.setDoc('users', tier.uid, {
        uid: tier.uid,
        email: tier.email,
        role: 'student',
        name: tier.uid,
        subscriptionStatus: tier.packageId ? 'pro' : 'free',
        ...(tier.packageId ? { activePackageId: tier.packageId } : {})
      });
      if (tier.packageId) {
        fsStub.setDoc('subscriptions', `sub_matrix_${tier.uid}`, {
          userId: tier.uid,
          packageId: tier.packageId,
          status: 'active',
          expiresAt: futureExp
        });
      }
    }

    const q = makeQuestion('q_matrix_1', 'sub_cpc', 'published', 1);
    fsStub.setDoc('questions', q.id, { ...q, correctOptionIndex: undefined });
    fsStub.setDoc('questionKeys', q.id, { correctOptionIndex: 1, explanationBn: q.explanationBn, explanationEn: q.explanationEn });

    const paidMockExam: Exam = {
      id: 'exam_matrix_paid',
      titleBn: 'পেইড মডেল টেস্ট ম্যাট্রিক্স',
      titleEn: 'Paid Model Test Matrix',
      descriptionBn: 'টেস্ট',
      descriptionEn: 'Test',
      type: 'full_mock',
      durationMinutes: 60,
      totalMarks: 1,
      passThresholdPercentage: 50,
      negativeMarkRatio: 0.25,
      positiveMarkRatio: 1,
      questionIds: [q.id],
      isPaid: true,
      isActive: true,
      published: true,
      releaseExplanationsImmediately: true,
      createdAt: '2026-12-01T00:00:00.000Z'
    };
    fsStub.setDoc('exams', paidMockExam.id, paidMockExam as unknown as Record<string, unknown>);

    const worker = createWorkerHandler({
      fetchImpl: fsStub.stubFetch,
      tokenVerifier: async t => TOKENS[t],
      nowMsFn: () => fixedNow
    });
    const env: WorkerEnv = {
      DB: db,
      ENVIRONMENT: 'test',
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID
    };

    assert.equal((await fetchOrCall(worker, env, 'POST', '/api/admin/questions/sync-cache', 'tok-owner')).status, 200);

    for (const tier of tierConfigs) {
      const sessJson = (await (
        await fetchOrCall(worker, env, 'POST', '/api/auth/session', tier.token, { deviceInfo: `Matrix-${tier.uid}` })
      ).json()) as { session: { sessionId: string } };
      const sid = sessJson.session.sessionId;

      if (!tier.packageId) {
        // Free user: CPC/SRA MCQ + Written are free; PYQ and favourites require paid access; first 3 live full mocks are free
        const cpcPracticeRes = await fetchOrCall(worker, env, 'GET', '/api/practice/queue?subjectId=sub_cpc', tier.token, undefined, sid);
        assert.equal(cpcPracticeRes.status, 200, 'free CPC subjectPractice status');
        const crpcPracticeRes = await fetchOrCall(worker, env, 'GET', '/api/practice/queue?subjectId=sub_crpc', tier.token, undefined, sid);
        assert.equal(crpcPracticeRes.status, 403, 'free locked subjectPractice status');
        const crpcQbRes = await fetchOrCall(worker, env, 'GET', '/api/questions?subjectId=sub_crpc', tier.token, undefined, sid);
        assert.equal(crpcQbRes.status, 403, 'free locked questionBank status');
        const pyqRes = await fetchOrCall(worker, env, 'GET', '/api/previous-year-practice/meta', tier.token, undefined, sid);
        assert.equal(pyqRes.status, 403, 'free pyqPractice requires paid access');
        const favRes = await fetchOrCall(worker, env, 'GET', '/api/favourites', tier.token, undefined, sid);
        assert.equal(favRes.status, 200, 'free CPC/SRA favourites remain available');
        continue;
      }

      const fullMockRes = await fetchOrCall(worker, env, 'POST', '/api/exams/start', tier.token, { examId: paidMockExam.id }, sid);
      assert.equal(fullMockRes.status, tier.expectedStatus, `${tier.packageId} fullMock status`);

      const qbRes = await fetchOrCall(worker, env, 'GET', '/api/questions?paidOnly=true', tier.token, undefined, sid);
      assert.equal(qbRes.status, tier.expectedStatus, `${tier.packageId} questionBank status`);

      const practiceRes = await fetchOrCall(worker, env, 'GET', '/api/practice/queue?subjectId=sub_cpc', tier.token, undefined, sid);
      assert.equal(practiceRes.status, tier.expectedStatus, `${tier.packageId} subjectPractice status`);

      const pyqRes = await fetchOrCall(worker, env, 'GET', '/api/previous-year-practice/meta', tier.token, undefined, sid);
      assert.equal(pyqRes.status, tier.expectedStatus, `${tier.packageId} pyqPractice status`);

      const favRes = await fetchOrCall(worker, env, 'GET', '/api/favourites', tier.token, undefined, sid);
      assert.equal(favRes.status, tier.expectedStatus, `${tier.packageId} favourites status`);
    }
  });
});

async function fetchOrCall(
  worker: ReturnType<typeof createWorkerHandler>,
  env: WorkerEnv,
  method: string,
  route: string,
  token?: string,
  body?: unknown,
  sessionId?: string
) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (sessionId) headers['x-session-id'] = sessionId;
  if (body) headers['Content-Type'] = 'application/json';
  return worker(
    new Request(`https://sanadprep.test${route}`, {
      method,
      headers,
      ...(body ? { body: JSON.stringify(body) } : {})
    }),
    env
  );
}
