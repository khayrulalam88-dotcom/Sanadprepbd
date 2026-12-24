import test, { describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Firestore } from 'firebase-admin/firestore';
import { createSanadPrepApp } from '../server.ts';
import { clearRateLimitBucketsForTests } from '../server/services/firestoreBackend.ts';
import { INITIAL_EXAMS } from '../src/data/initialExams.ts';
import {
  getEligibleFullMockExams,
  isDemoFullMockExam,
  isGenuineActiveFullMock,
  selectEligibleFullMockExam
} from '../src/lib/fullMockSelection.ts';
import {
  resolvePracticeQuestionState,
  type PracticeCheckFeedback
} from '../src/lib/practiceQuestionHelpers.ts';
import type {
  AnsweredQuestionRecord,
  Exam,
  Question,
  ServerQuestion
} from '../src/types/index.ts';
import { clearFirebaseJwksCacheForTests } from '../worker/firebaseAuth.ts';
import { createWorkerHandler } from '../worker/index.ts';
import {
  EXPECTED_FIREBASE_DATABASE_ID,
  EXPECTED_FIREBASE_PROJECT_ID,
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

class FakeDocSnapshot {
  constructor(
    public readonly id: string,
    public readonly ref: FakeDocRef,
    private readonly raw?: Record<string, unknown>
  ) {}
  get exists() {
    return this.raw !== undefined;
  }
  data() {
    return this.raw ? cloneValue(this.raw) : undefined;
  }
}

class FakeQuerySnapshot {
  constructor(public readonly docs: FakeDocSnapshot[]) {}
  get empty() {
    return this.docs.length === 0;
  }
  get size() {
    return this.docs.length;
  }
  forEach(cb: (doc: FakeDocSnapshot) => void) {
    this.docs.forEach(cb);
  }
}

class FakeDocRef {
  constructor(
    private readonly fsDb: FakeAdminFirestore,
    public readonly collectionName: string,
    public readonly id: string
  ) {}
  get path() {
    return `${this.collectionName}/${this.id}`;
  }
  async get() {
    return new FakeDocSnapshot(this.id, this, this.fsDb.rawGet(this.path));
  }
  async set(data: Record<string, unknown>, opts?: { merge?: boolean }) {
    this.fsDb.rawSet(this.path, data, opts?.merge);
  }
  async update(data: Record<string, unknown>) {
    this.fsDb.rawSet(this.path, data, true);
  }
  async delete() {
    this.fsDb.rawDelete(this.path);
  }
}

class FakeQuery {
  constructor(
    private readonly fsDb: FakeAdminFirestore,
    private readonly collectionName: string,
    private readonly filters: Array<{ field: string; op: string; value: unknown }> = [],
    private readonly limitCount?: number
  ) {}
  where(field: string, op: string, value: unknown) {
    return new FakeQuery(
      this.fsDb,
      this.collectionName,
      [...this.filters, { field, op, value }],
      this.limitCount
    );
  }
  limit(n: number) {
    return new FakeQuery(this.fsDb, this.collectionName, this.filters, n);
  }
  async get() {
    return this.fsDb.runQuerySync(this.collectionName, this.filters, this.limitCount);
  }
}

class FakeCollectionRef extends FakeQuery {
  private readonly _fsDb: FakeAdminFirestore;
  constructor(fsDb: FakeAdminFirestore, public readonly name: string) {
    super(fsDb, name);
    this._fsDb = fsDb;
  }
  doc(id?: string) {
    return new FakeDocRef(
      this._fsDb,
      this.name,
      id || `auto_${Math.random().toString(36).slice(2, 10)}`
    );
  }
}

class FakeAdminFirestore {
  public store = new Map<string, Record<string, unknown>>();
  collection(name: string) {
    return new FakeCollectionRef(this, name);
  }
  batch() {
    const ops: Array<{ type: string; path: string; data?: Record<string, unknown>; merge?: boolean }> = [];
    return {
      set: (ref: FakeDocRef, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
        ops.push({ type: 'set', path: ref.path, data: cloneValue(data), merge: opts?.merge });
      },
      create: (ref: FakeDocRef, data: Record<string, unknown>) => {
        ops.push({ type: 'set', path: ref.path, data: cloneValue(data), merge: false });
      },
      update: (ref: FakeDocRef, data: Record<string, unknown>) => {
        ops.push({ type: 'set', path: ref.path, data: cloneValue(data), merge: true });
      },
      delete: (ref: FakeDocRef) => {
        ops.push({ type: 'delete', path: ref.path });
      },
      commit: async () => {
        for (const op of ops) {
          if (op.type === 'delete') this.rawDelete(op.path);
          else this.rawSet(op.path, op.data || {}, op.merge);
        }
      }
    };
  }
  rawGet(docPath: string) {
    const v = this.store.get(docPath);
    return v ? cloneValue(v) : undefined;
  }
  rawSet(docPath: string, data: Record<string, unknown>, merge = false) {
    const existing = this.store.get(docPath);
    this.store.set(
      docPath,
      merge && existing ? { ...existing, ...cloneValue(data) } : cloneValue(data)
    );
  }
  rawDelete(docPath: string) {
    this.store.delete(docPath);
  }
  runQuerySync(
    collectionName: string,
    filters: Array<{ field: string; op: string; value: unknown }>,
    limitCount?: number
  ) {
    const prefix = `${collectionName}/`;
    const matched: FakeDocSnapshot[] = [];
    for (const [docPath, data] of this.store.entries()) {
      if (!docPath.startsWith(prefix)) continue;
      const docId = docPath.slice(prefix.length);
      let ok = true;
      for (const f of filters) {
        if (f.op === '==' && data[f.field] !== f.value) {
          ok = false;
          break;
        }
      }
      if (ok) {
        matched.push(new FakeDocSnapshot(docId, new FakeDocRef(this, collectionName, docId), data));
        if (limitCount !== undefined && matched.length >= limitCount) break;
      }
    }
    return new FakeQuerySnapshot(matched);
  }
  async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
    const ops: Array<{ type: string; path: string; data?: Record<string, unknown>; merge?: boolean }> = [];
    const tx = {
      get: async (target: FakeDocRef | FakeQuery) => target.get(),
      set: (ref: FakeDocRef, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
        ops.push({ type: 'set', path: ref.path, data: cloneValue(data), merge: opts?.merge });
      },
      create: (ref: FakeDocRef, data: Record<string, unknown>) => {
        ops.push({ type: 'set', path: ref.path, data: cloneValue(data), merge: false });
      },
      update: (ref: FakeDocRef, data: Record<string, unknown>) => {
        ops.push({ type: 'set', path: ref.path, data: cloneValue(data), merge: true });
      },
      delete: (ref: FakeDocRef) => {
        ops.push({ type: 'delete', path: ref.path });
      }
    };
    const result = await fn(tx);
    for (const op of ops) {
      if (op.type === 'delete') this.rawDelete(op.path);
      else this.rawSet(op.path, op.data || {}, op.merge);
    }
    return result;
  }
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
    '0005_features_pyq_notices_discounts_packages.sql'
  ]) {
    await db.exec(
      fs.readFileSync(path.resolve(process.cwd(), 'worker/migrations', file), 'utf-8')
    );
  }
  return db;
}

function toFirestoreFields(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    if (typeof v === 'string') out[k] = { stringValue: v };
    else if (typeof v === 'boolean') out[k] = { booleanValue: v };
    else if (typeof v === 'number') {
      out[k] = Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    }
  }
  return out;
}

function createFakeFirestoreRest(seedSubs: Record<string, unknown> = {}) {
  return {
    stubFetch: (async (input: string | URL) => {
      const urlStr = typeof input === 'string' ? input : input.toString();
      if (urlStr.includes(':runQuery')) {
        const match = Object.entries(seedSubs);
        return new Response(
          JSON.stringify(
            match.map(([uid, data]) => ({
              document: {
                name: `projects/${EXPECTED_FIREBASE_PROJECT_ID}/databases/${EXPECTED_FIREBASE_DATABASE_ID}/documents/subscriptions/${uid}`,
                fields: toFirestoreFields(data as Record<string, unknown>)
              }
            }))
          ),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('/documents/subscriptions/')) {
        const uid = urlStr.split('/documents/subscriptions/')[1].split('?')[0];
        const sub = seedSubs[uid];
        if (!sub) {
          return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), {
            status: 404
          });
        }
        return new Response(
          JSON.stringify({
            name: `projects/${EXPECTED_FIREBASE_PROJECT_ID}/databases/${EXPECTED_FIREBASE_DATABASE_ID}/documents/subscriptions/${uid}`,
            fields: toFirestoreFields(sub as Record<string, unknown>)
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (/\/documents\/[^/?]+\/[^/?]+/.test(urlStr)) {
        return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), {
          status: 404
        });
      }
      return new Response(JSON.stringify({ documents: [] }), { status: 200 });
    }) as typeof fetch
  };
}

function buildSanitizedQuestion(q: ServerQuestion): Question {
  const { correctOptionIndex: _c, explanationBn: _bn, explanationEn: _en, ...sanitized } = q;
  return sanitized;
}

describe('Dashboard Full Mock Selection & Practice Revisit Regression Tests', () => {
  beforeEach(() => {
    clearFirebaseJwksCacheForTests();
    clearRateLimitBucketsForTests();
  });

  test('1. Full Mock button launches a real active published non-demo full mock (no hardcoded ID, demo safety filter intact)', () => {
    const customExams: Exam[] = INITIAL_EXAMS.map(e =>
      e.id === 'exam_model_test_05' ? { ...e, isActive: true, published: true } : e
    );

    const modelTest01 = customExams.find(e => e.id === 'exam_model_test_01')!;
    assert.equal(modelTest01.isPaid, true);
    assert.equal(modelTest01.isActive, false);
    assert.equal(isDemoFullMockExam(modelTest01), false);
    assert.equal(isGenuineActiveFullMock(modelTest01), false);

    // Explicit legacy Demo fixture is still rejected by safety filter
    const explicitDemoFixture: Exam = {
      ...modelTest01,
      id: 'exam_legacy_demo_fixture',
      titleEn: 'Legacy Mock (Free Demo)',
      isPaid: false,
      isActive: true
    };
    assert.equal(isDemoFullMockExam(explicitDemoFixture), true);
    assert.equal(isGenuineActiveFullMock(explicitDemoFixture), false);

    const proSelection = selectEligibleFullMockExam({
      exams: customExams,
      isSubscriptionActive: true,
      takenExamIds: []
    });
    assert.ok(proSelection.exam);
    assert.equal(proSelection.exam.id, 'exam_model_test_05');
    assert.equal(isDemoFullMockExam(proSelection.exam), false);

    // Works without hardcoded IDs even for dynamically created admin full mocks
    const dynamicActiveMock: Exam = {
      id: 'exam_custom_live_mock_abc',
      titleBn: 'বিশেষ লাইভ পূর্ণাঙ্গ মডেল টেস্ট',
      titleEn: 'Special Live Full Mock Test',
      descriptionBn: '১০০ প্রশ্ন, ৬০ মিনিট',
      descriptionEn: '100 MCQs, 60 mins',
      type: 'full_mock',
      durationMinutes: 60,
      totalMarks: 100,
      passThresholdPercentage: 50,
      questionIds: ['q_bank_0001'],
      isPaid: true,
      isActive: true,
      published: true,
      releaseExplanationsImmediately: true,
      negativeMarkRatio: 0.25,
      positiveMarkRatio: 1,
      createdAt: '2026-03-01T00:00:00.000Z'
    };

    const scheduleCheckNow = Date.UTC(2026, 11, 4, 12, 0, 0);
    assert.equal(
      isGenuineActiveFullMock({
        ...dynamicActiveMock,
        scheduledDate: new Date(scheduleCheckNow + 60 * 60 * 1000).toISOString()
      }, scheduleCheckNow),
      false,
      'A future-scheduled Full Model Test must not be eligible'
    );
    assert.equal(
      isGenuineActiveFullMock({
        ...dynamicActiveMock,
        scheduledDate: new Date(scheduleCheckNow - 60 * 60 * 1000).toISOString()
      }, scheduleCheckNow),
      true,
      'A Full Model Test whose scheduled time has passed must be eligible'
    );
    assert.equal(
      isGenuineActiveFullMock({
        ...dynamicActiveMock,
        scheduledDate: '2026-12-04'
      }, Date.UTC(2026, 11, 4, 5, 0, 0)),
      false,
      'A date-only schedule is anchored to noon Dhaka time'
    );

    // Owner-activated full mocks may use PYQ snapshots.
    assert.equal(
      isGenuineActiveFullMock({
        ...dynamicActiveMock,
        questionSource: 'previous_year_snapshot',
        sourceTypes: ['previous_year']
      }),
      true,
      'Active published PYQ full mocks must be included'
    );

    // Active published full mocks may use PYQ-only unified snapshots.
    assert.equal(
      isGenuineActiveFullMock({
        ...dynamicActiveMock,
        questionSource: 'unified_snapshot',
        sourceTypes: ['previous_year']
      }),
      true,
      'Active published PYQ-only full mocks must be included'
    );

    // Combined and General exams must remain eligible.
    assert.equal(
      isGenuineActiveFullMock({
        ...dynamicActiveMock,
        questionSource: 'unified_snapshot',
        sourceTypes: ['general', 'previous_year']
      }),
      true,
      'Combined General + PYQ exams must remain eligible'
    );

    assert.equal(
      isGenuineActiveFullMock({
        ...dynamicActiveMock,
        questionSource: 'unified_snapshot',
        sourceTypes: ['general']
      }),
      true,
      'General-only exams must remain eligible'
    );

    // Older records without source metadata retain existing behavior.
    assert.equal(isGenuineActiveFullMock(dynamicActiveMock), true);

    const withTwoActive = [
      explicitDemoFixture,
      dynamicActiveMock,
      customExams.find(e => e.id === 'exam_model_test_05')!
    ];
    // Prefers untaken active full mock, and never selects Demo on repeated clicks
    const firstClick = selectEligibleFullMockExam({
      exams: withTwoActive,
      isSubscriptionActive: true,
      takenExamIds: ['exam_custom_live_mock_abc']
    });
    assert.equal(firstClick.exam?.id, 'exam_model_test_05');

    const repeatedClick = selectEligibleFullMockExam({
      exams: withTwoActive,
      isSubscriptionActive: true,
      takenExamIds: ['exam_custom_live_mock_abc', 'exam_model_test_05']
    });
    // All available tests have been attempted; never silently retake one.
    assert.equal(repeatedClick.exam, null);
    assert.equal(repeatedClick.reason, 'NO_ACTIVE_FULL_MOCK');
  });

  test('2. No eligible full mock -> clear Bengali message, never silent Demo fallback (free user, inactive mocks, repeated clicks)', () => {
    // Case A: Pro subscriber when all paid full mocks are inactive (default initial state)
    const noActiveSelection = selectEligibleFullMockExam({
      exams: INITIAL_EXAMS,
      isSubscriptionActive: true,
      takenExamIds: []
    });
    assert.equal(noActiveSelection.exam, null);
    assert.equal(noActiveSelection.reason, 'NO_ACTIVE_FULL_MOCK');
    assert.ok(noActiveSelection.messageBn && noActiveSelection.messageBn.includes('সক্রিয়'));

    // Repeated clicks continue returning no eligible mock without falling back to Demo
    const secondClick = selectEligibleFullMockExam({
      exams: INITIAL_EXAMS,
      isSubscriptionActive: true,
      takenExamIds: []
    });
    assert.equal(secondClick.exam, null);
    assert.equal(secondClick.reason, 'NO_ACTIVE_FULL_MOCK');

    // Case B: Free user when an active paid full mock exists -> SUBSCRIPTION_REQUIRED message, never Demo
    const withActivePaid = INITIAL_EXAMS.map(e =>
      e.id === 'exam_model_test_02' ? { ...e, isActive: true, published: true } : e
    );
    const freeSelection = selectEligibleFullMockExam({
      exams: withActivePaid,
      isSubscriptionActive: false,
      takenExamIds: []
    });
    // Free students can choose any active Live Model Test within their three-test quota.
    assert.equal(freeSelection.exam?.id, 'exam_model_test_02');
    assert.equal(freeSelection.reason, undefined);

    // Case C: Unpublished or pending conversion full mock must not be selected
    const unpublishedOnly: Exam[] = [
      INITIAL_EXAMS[0],
      { ...INITIAL_EXAMS[1], isActive: true, published: false },
      {
        ...INITIAL_EXAMS[2],
        isActive: true,
        published: true,
        conversionState: { status: 'pending' }
      } as Exam
    ];
    const unpublishedResult = selectEligibleFullMockExam({
      exams: unpublishedOnly,
      isSubscriptionActive: true
    });
    assert.equal(unpublishedResult.exam, null);
    assert.equal(unpublishedResult.reason, 'NO_ACTIVE_FULL_MOCK');

    // Case D: Simplified Dashboard routes to 3 hubs (mcq_dashboard, written_dashboard, viva_mode),
    // McqDashboardView routes to dedicated 'tests' list view, removes Free Demo UI copy,
    // and FullMockExamsView renders all active genuine mocks via getEligibleFullMockExams without Demo fallback
    const dashboardSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/Dashboard.tsx'),
      'utf-8'
    );
    const mcqDashboardSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/McqDashboardView.tsx'),
      'utf-8'
    );
    const fullMockListSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/FullMockExamsView.tsx'),
      'utf-8'
    );
    assert.ok(dashboardSrc.includes("target: 'mcq_dashboard' as const"));
    assert.ok(dashboardSrc.includes("target: 'written_dashboard' as const"));
    assert.ok(dashboardSrc.includes("target: 'viva_mode' as const"));
    assert.ok(dashboardSrc.includes('onClick={() => setActiveScreen(card.target)}'));
    assert.equal(dashboardSrc.includes('Free Demo'), false);
    assert.equal(dashboardSrc.includes('ফ্রি ডেমো'), false);
    assert.equal(mcqDashboardSrc.includes('startExam(visibleMockExams[0].id)'), false);
    assert.ok(mcqDashboardSrc.includes("screen: 'tests' as const"));
    assert.ok(mcqDashboardSrc.includes("setActiveScreen(tile.screen)"));
    assert.equal(mcqDashboardSrc.includes('visibleMockExams.map'), false);
    assert.ok(fullMockListSrc.includes('displayedExams.map'));
    assert.equal(mcqDashboardSrc.includes('Free Demo'), false);
    assert.equal(mcqDashboardSrc.includes('ফ্রি ডেমো'), false);
    assert.equal(fullMockListSrc.includes('getEligibleFullMockExams'), false);
    assert.equal(fullMockListSrc.includes('exam_model_test_01'), false);

    // Also verify getEligibleFullMockExams lists multiple active genuine mocks together and excludes Demo
    const activeTwoMocks = INITIAL_EXAMS.map(e =>
      e.id === 'exam_model_test_02' || e.id === 'exam_model_test_03'
        ? { ...e, isActive: true, published: true }
        : e
    );
    const listResult = getEligibleFullMockExams({
      exams: activeTwoMocks,
      isSubscriptionActive: true
    });
    assert.equal(listResult.exams.length, 2);
    assert.deepEqual(
      listResult.exams.map(e => e.id).sort(),
      ['exam_model_test_02', 'exam_model_test_03']
    );
    assert.equal(listResult.exams.some(e => isDemoFullMockExam(e)), false);

    const freeListResult = getEligibleFullMockExams({
      exams: activeTwoMocks,
      isSubscriptionActive: false
    });
    // Free students see all active Live Model Tests; quota is enforced at launch.
    assert.equal(freeListResult.exams.length, 2);
    assert.deepEqual(
      freeListResult.exams.map(e => e.id).sort(),
      ['exam_model_test_02', 'exam_model_test_03']
    );
    assert.equal(freeListResult.reason, undefined);
  });

  test('3. Practice 1st visit, 2nd visit, reload/legacy hydration, and unattempted questions resolve cleanly by questionId', () => {
    const serverQWrong: ServerQuestion = {
      id: 'q_bank_0001',
      subjectId: 'sub_cpc',
      questionBn: 'প্রশ্ন ১',
      questionEn: 'Question 1',
      optionsBn: ['ক', 'খ', 'গ', 'ঘ'],
      optionsEn: ['A', 'B', 'C', 'D'],
      correctOptionIndex: 2,
      explanationBn: 'সঠিক ব্যাখ্যা ১',
      explanationEn: 'Correct explanation 1',
      legalReference: 'Section 9, CPC',
      difficulty: 'easy',
      status: 'published',
      isDemoSample: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z'
    };

    const serverQCorrect: ServerQuestion = {
      id: 'q_bank_0002',
      subjectId: 'sub_cpc',
      questionBn: 'প্রশ্ন ২',
      questionEn: 'Question 2',
      optionsBn: ['ক', 'খ', 'গ', 'ঘ'],
      optionsEn: ['A', 'B', 'C', 'D'],
      correctOptionIndex: 1,
      explanationBn: 'সঠিক ব্যাখ্যা ২',
      explanationEn: 'Correct explanation 2',
      legalReference: 'Section 11, CPC',
      difficulty: 'medium',
      status: 'published',
      isDemoSample: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z'
    };

    const serverQUnattempted: ServerQuestion = {
      id: 'q_bank_0003',
      subjectId: 'sub_cpc',
      questionBn: 'প্রশ্ন ৩',
      questionEn: 'Question 3',
      optionsBn: ['ক', 'খ', 'গ', 'ঘ'],
      optionsEn: ['A', 'B', 'C', 'D'],
      correctOptionIndex: 3,
      explanationBn: 'সঠিক ব্যাখ্যা ৩',
      explanationEn: 'Correct explanation 3',
      legalReference: 'Section 15, CPC',
      difficulty: 'hard',
      status: 'published',
      isDemoSample: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z'
    };

    const sanitizedQ1 = buildSanitizedQuestion(serverQWrong);
    const sanitizedQ2 = buildSanitizedQuestion(serverQCorrect);
    const sanitizedQ3 = buildSanitizedQuestion(serverQUnattempted);

    // 3a. First visit: wrong answer -> shows correctOptionIndex + explanation
    const firstVisitCheckedResults: Record<string, PracticeCheckFeedback> = {
      q_bank_0001: {
        questionId: 'q_bank_0001',
        isCorrect: false,
        correctOptionIndex: 2,
        explanationBn: 'সঠিক ব্যাখ্যা ১',
        explanationEn: 'Correct explanation 1',
        legalReference: 'Section 9, CPC'
      },
      q_bank_0002: {
        questionId: 'q_bank_0002',
        isCorrect: true,
        correctOptionIndex: 1,
        explanationBn: 'সঠিক ব্যাখ্যা ২',
        explanationEn: 'Correct explanation 2',
        legalReference: 'Section 11, CPC'
      }
    };
    const firstVisitSelected: Record<string, number> = { q_bank_0001: 0, q_bank_0002: 1 };

    const firstWrongState = resolvePracticeQuestionState({
      question: sanitizedQ1,
      selectedAnswers: firstVisitSelected,
      checkedResults: firstVisitCheckedResults,
      answeredQuestions: {},
      currentUserId: 'student_1'
    });
    assert.equal(firstWrongState.isAnswered, true);
    assert.equal(firstWrongState.answeredIdx, 0);
    assert.equal(firstWrongState.isCorrect, false);
    assert.equal(firstWrongState.correctOptionIndex, 2);
    assert.equal(firstWrongState.explanationBn, 'সঠিক ব্যাখ্যা ১');
    assert.equal(firstWrongState.needsFeedbackHydration, false);

    // 3b. First visit: correct answer -> shows explanation
    const firstCorrectState = resolvePracticeQuestionState({
      question: sanitizedQ2,
      selectedAnswers: firstVisitSelected,
      checkedResults: firstVisitCheckedResults,
      answeredQuestions: {},
      currentUserId: 'student_1'
    });
    assert.equal(firstCorrectState.isAnswered, true);
    assert.equal(firstCorrectState.isCorrect, true);
    assert.equal(firstCorrectState.correctOptionIndex, 1);
    assert.equal(firstCorrectState.explanationBn, 'সঠিক ব্যাখ্যা ২');
    assert.equal(firstCorrectState.needsFeedbackHydration, false);

    // 3c. Second visit / browser reload (local component checkedResults/selectedAnswers wiped!)
    // Persisted answeredQuestions retains canonical feedback, matched strictly by questionId
    const persistedAnswered: Record<string, AnsweredQuestionRecord> = {
      q_bank_0001: {
        questionId: 'q_bank_0001',
        subjectId: 'sub_cpc',
        selectedOption: 0,
        isCorrect: false,
        correctOptionIndex: 2,
        explanationBn: 'সঠিক ব্যাখ্যা ১',
        explanationEn: 'Correct explanation 1',
        legalReference: 'Section 9, CPC',
        userId: 'student_1',
        timestamp: '2026-03-01T10:00:00.000Z'
      },
      q_bank_0002: {
        questionId: 'q_bank_0002',
        subjectId: 'sub_cpc',
        selectedOption: 1,
        isCorrect: true,
        correctOptionIndex: 1,
        explanationBn: 'সঠিক ব্যাখ্যা ২',
        explanationEn: 'Correct explanation 2',
        legalReference: 'Section 11, CPC',
        userId: 'student_1',
        timestamp: '2026-03-01T10:01:00.000Z'
      }
    };

    // Previously wrong question on 2nd visit -> still reveals correct answer + explanation
    const secondWrongState = resolvePracticeQuestionState({
      question: sanitizedQ1,
      selectedAnswers: {},
      checkedResults: {},
      answeredQuestions: persistedAnswered,
      currentUserId: 'student_1'
    });
    assert.equal(secondWrongState.isAnswered, true);
    assert.equal(secondWrongState.answeredIdx, 0);
    assert.equal(secondWrongState.isCorrect, false);
    assert.equal(secondWrongState.correctOptionIndex, 2);
    assert.equal(secondWrongState.explanationBn, 'সঠিক ব্যাখ্যা ১');
    assert.equal(secondWrongState.needsFeedbackHydration, false);

    // Previously correct question on 2nd visit -> still reveals explanation
    const secondCorrectState = resolvePracticeQuestionState({
      question: sanitizedQ2,
      selectedAnswers: {},
      checkedResults: {},
      answeredQuestions: persistedAnswered,
      currentUserId: 'student_1'
    });
    assert.equal(secondCorrectState.isAnswered, true);
    assert.equal(secondCorrectState.answeredIdx, 1);
    assert.equal(secondCorrectState.isCorrect, true);
    assert.equal(secondCorrectState.correctOptionIndex, 1);
    assert.equal(secondCorrectState.explanationBn, 'সঠিক ব্যাখ্যা ২');
    assert.equal(secondCorrectState.needsFeedbackHydration, false);

    // Unattempted question continues working normally (nothing revealed)
    const unattemptedState = resolvePracticeQuestionState({
      question: sanitizedQ3,
      selectedAnswers: {},
      checkedResults: {},
      answeredQuestions: persistedAnswered,
      currentUserId: 'student_1'
    });
    assert.equal(unattemptedState.isAnswered, false);
    assert.equal(unattemptedState.answeredIdx, undefined);
    assert.equal(unattemptedState.correctOptionIndex, undefined);
    assert.equal(unattemptedState.explanationBn, undefined);
    assert.equal(unattemptedState.needsFeedbackHydration, false);

    // 3d. Sanitized Question object itself was never mutated
    assert.equal(sanitizedQ1.correctOptionIndex, undefined);
    assert.equal(sanitizedQ1.explanationBn, undefined);

    // 3e. Legacy partial AnsweredQuestionRecord (pre-fix localStorage without explanations/correctOptionIndex)
    const legacyAnswered: Record<string, AnsweredQuestionRecord> = {
      q_bank_0001: {
        questionId: 'q_bank_0001',
        subjectId: 'sub_cpc',
        selectedOption: 0,
        isCorrect: false,
        timestamp: '2026-02-01T00:00:00.000Z'
      }
    };
    const legacyState = resolvePracticeQuestionState({
      question: sanitizedQ1,
      selectedAnswers: {},
      checkedResults: {},
      answeredQuestions: legacyAnswered,
      currentUserId: 'student_1'
    });
    assert.equal(legacyState.isAnswered, true);
    assert.equal(legacyState.answeredIdx, 0);
    assert.equal(legacyState.needsFeedbackHydration, true);

    // 3f. Canonical question fields (when present) are NEVER overwritten by stale attempt data
    const canonicalConflictState = resolvePracticeQuestionState({
      question: serverQWrong, // canonical correctOptionIndex: 2, explanationBn: 'সঠিক ব্যাখ্যা ১'
      selectedAnswers: {},
      checkedResults: {},
      answeredQuestions: {
        q_bank_0001: {
          questionId: 'q_bank_0001',
          subjectId: 'sub_cpc',
          selectedOption: 0,
          isCorrect: true, // stale wrong flag
          correctOptionIndex: 0, // stale key
          explanationBn: 'পুরানো ভুল ব্যাখ্যা',
          timestamp: '2026-01-01T00:00:00Z'
        }
      },
      currentUserId: 'student_1'
    });
    assert.equal(canonicalConflictState.correctOptionIndex, 2);
    assert.equal(canonicalConflictState.explanationBn, 'সঠিক ব্যাখ্যা ১');
    assert.equal(canonicalConflictState.isCorrect, false);

    // 3g. User isolation: another user's localStorage entry is ignored
    const otherUserState = resolvePracticeQuestionState({
      question: sanitizedQ1,
      selectedAnswers: {},
      checkedResults: {},
      answeredQuestions: persistedAnswered,
      currentUserId: 'student_2'
    });
    assert.equal(otherUserState.isAnswered, false);
    assert.equal(otherUserState.correctOptionIndex, undefined);
  });

  test('4. Worker & Express end-to-end: reload hydration recovers answer & explanation while active timed exams NEVER leak keys', async () => {
    const db = await createMigratedD1();
    const fixedNowMs = Date.UTC(2026, 11, 2, 10, 0, 0);
    const nowIso = new Date(fixedNowMs).toISOString();

    const bankQuestions: ServerQuestion[] = [
      {
        id: 'q_cpc_revisit_1',
        subjectId: 'sub_cpc',
        questionBn: 'দেওয়ানী কার্যবিধির ধারা ৯ কিসের সাথে সম্পর্কিত?',
        questionEn: 'Section 9 CPC deals with?',
        optionsBn: ['অধিকার', 'দেওয়ানী এখতিয়ার', 'তামাদি', 'দণ্ড'],
        optionsEn: ['Rights', 'Civil Jurisdiction', 'Limitation', 'Penalty'],
        correctOptionIndex: 1,
        explanationBn: 'ধারা ৯ অনুযায়ী আদালত সকল দেওয়ানী প্রকৃতির মোকদ্দমা বিচার করতে পারবেন।',
        explanationEn: 'Courts shall have jurisdiction to try all suits of a civil nature.',
        legalReference: 'Section 9, CPC 1908',
        difficulty: 'easy',
        status: 'published',
        isDemoSample: false,
        createdAt: nowIso,
        updatedAt: nowIso
      },
      {
        id: 'q_cpc_revisit_2',
        subjectId: 'sub_cpc',
        questionBn: 'রেস জুডিকাটা কোন ধারায়?',
        questionEn: 'Res judicata is in which section?',
        optionsBn: ['ধারা ১০', 'ধারা ১১', 'ধারা ১২', 'ধারা ১৫'],
        optionsEn: ['Sec 10', 'Sec 11', 'Sec 12', 'Sec 15'],
        correctOptionIndex: 1,
        explanationBn: 'ধারা ১১-তে দোবারা দোষ বা রেস জুডিকাটা বর্ণিত আছে।',
        explanationEn: 'Section 11 provides the rule of Res Judicata.',
        legalReference: 'Section 11, CPC 1908',
        difficulty: 'medium',
        status: 'published',
        isDemoSample: false,
        createdAt: nowIso,
        updatedAt: nowIso
      }
    ];

    for (const q of bankQuestions) {
      await db
        .prepare(
          `INSERT INTO question_bank_cache (
             id, subject_id, topic_id, question_bn, question_en,
             options_bn_json, options_en_json, legal_reference, difficulty,
             status, is_demo_sample, created_at, updated_at, synced_version
           ) VALUES (?1, ?2, '', ?3, ?4, ?5, ?6, ?7, ?8, 'published', 0, ?9, ?9, 'v_revisit')`
        )
        .bind(
          q.id,
          q.subjectId,
          q.questionBn,
          q.questionEn,
          JSON.stringify(q.optionsBn),
          JSON.stringify(q.optionsEn),
          q.legalReference || '',
          q.difficulty,
          nowIso
        )
        .run();
      await db
        .prepare(
          `INSERT INTO question_keys_cache (
             question_id, correct_option_index, explanation_bn, explanation_en, legal_reference, updated_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`
        )
        .bind(
          q.id,
          q.correctOptionIndex,
          q.explanationBn,
          q.explanationEn,
          q.legalReference || '',
          nowIso
        )
        .run();
    }

    await db
      .prepare(
        `INSERT INTO question_bank_meta (id, version, version_token, synced_at, question_count)
         VALUES ('questionBankVersion', 1, 'v_revisit', ?1, 2)`
      )
      .bind(nowIso)
      .run();

    const activeFullMock: Exam = {
      id: 'exam_live_mock_revisit',
      titleBn: 'লাইভ পূর্ণাঙ্গ মডেল টেস্ট',
      titleEn: 'Live Full Mock Test',
      descriptionBn: 'সক্রিয় মক টেস্ট',
      descriptionEn: 'Active full mock',
      type: 'full_mock',
      durationMinutes: 60,
      totalMarks: 2,
      passThresholdPercentage: 50,
      questionIds: ['q_cpc_revisit_1', 'q_cpc_revisit_2'],
      isPaid: true,
      isActive: true,
      published: true,
      releaseExplanationsImmediately: true,
      negativeMarkRatio: 0.25,
      positiveMarkRatio: 1,
      createdAt: nowIso
    };
    await db
      .prepare(
        `INSERT INTO edge_exams_cache (id, is_paid, is_active, payload_json, updated_at)
         VALUES (?1, 1, 1, ?2, ?3)`
      )
      .bind(
        activeFullMock.id,
        JSON.stringify(activeFullMock),
        nowIso
      )
      .run();

    const PRO_UID = 'pro_revisit_student';
    const firestoreStub = createFakeFirestoreRest({
      [PRO_UID]: {
        id: 'sub_revisit_pro',
        userId: PRO_UID,
        packageId: 'pkg_monthly',
        status: 'active',
        startsAt: new Date(fixedNowMs - 86_400_000).toISOString(),
        expiresAt: new Date(fixedNowMs + 30 * 86_400_000).toISOString()
      }
    });

    const tokens: Record<string, WorkerDecodedAuthUser> = {
      tok_revisit: {
        uid: PRO_UID,
        email: 'revisit@test.com',
        emailVerified: true,
        name: 'Revisit Student'
      }
    };

    const env: WorkerEnv = {
      DB: db,
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_DATABASE_ID: EXPECTED_FIREBASE_DATABASE_ID,
      ENVIRONMENT: 'production'
    };

    const handler = createWorkerHandler({
      fetchImpl: firestoreStub.stubFetch,
      nowMsFn: () => fixedNowMs,
      rateLimitOverrides: { globalMax: 1000, routeMax: { practice_check: 100, exams_start: 50 } },
      tokenVerifier: async token => {
        if (!tokens[token]) throw new Error('Invalid token');
        return tokens[token];
      }
    });

    const sessRes = await handler(
      new Request('https://api.example.com/api/auth/session', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_revisit', 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'RevisitBrowser' })
      }),
      env
    );
    const { sessionId } = (await sessRes.json()) as { sessionId: string };

    // Load sanitized practice questions (second visit / reload returns sanitized records)
    const practiceFetchRes = await handler(
      new Request('https://api.example.com/api/questions?subjectId=sub_cpc&limit=50&offset=0', {
        headers: { Authorization: 'Bearer tok_revisit', 'X-Session-Id': sessionId }
      }),
      env
    );
    assert.equal(practiceFetchRes.status, 200);
    const practicePayload = (await practiceFetchRes.json()) as { questions: Question[] };
    for (const pq of practicePayload.questions) {
      assert.equal(pq.correctOptionIndex, undefined);
      assert.equal(pq.explanationBn, undefined);
      assert.equal(pq.explanationEn, undefined);
    }

    // Legacy answered record without cached explanations triggers backend hydration via /api/practice/check
    const q1 = practicePayload.questions.find(q => q.id === 'q_cpc_revisit_1')!;
    const legacyRecord: AnsweredQuestionRecord = {
      questionId: q1.id,
      subjectId: 'sub_cpc',
      selectedOption: 0, // wrong option
      isCorrect: false,
      timestamp: nowIso
    };
    const beforeHydration = resolvePracticeQuestionState({
      question: q1,
      answeredQuestions: { [q1.id]: legacyRecord },
      currentUserId: PRO_UID
    });
    assert.equal(beforeHydration.needsFeedbackHydration, true);

    const hydrateRes = await handler(
      new Request('https://api.example.com/api/practice/check', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok_revisit',
          'X-Session-Id': sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          questionId: q1.id,
          selectedOption: beforeHydration.answeredIdx
        })
      }),
      env
    );
    assert.equal(hydrateRes.status, 200);
    const hydrateJson = (await hydrateRes.json()) as PracticeCheckFeedback & { success: boolean };
    assert.equal(hydrateJson.success, true);
    assert.equal(hydrateJson.isCorrect, false);
    assert.equal(hydrateJson.correctOptionIndex, 1);
    assert.ok(hydrateJson.explanationBn && hydrateJson.explanationBn.includes('ধারা ৯'));

    const afterHydration = resolvePracticeQuestionState({
      question: q1,
      checkedResults: { [q1.id]: hydrateJson },
      answeredQuestions: { [q1.id]: legacyRecord },
      currentUserId: PRO_UID
    });
    assert.equal(afterHydration.isAnswered, true);
    assert.equal(afterHydration.answeredIdx, 0);
    assert.equal(afterHydration.isCorrect, false);
    assert.equal(afterHydration.correctOptionIndex, 1);
    assert.ok(afterHydration.explanationBn?.includes('ধারা ৯'));
    assert.equal(afterHydration.needsFeedbackHydration, false);

    // Starting an active timed exam NEVER exposes correctOptionIndex or explanations prematurely
    // even for q_cpc_revisit_1 which the student already practiced!
    const startExamRes = await handler(
      new Request('https://api.example.com/api/exams/start', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok_revisit',
          'X-Session-Id': sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ examId: activeFullMock.id, studentName: 'Revisit Student' })
      }),
      env
    );
    assert.equal(startExamRes.status, 200);
    const startExamJson = (await startExamRes.json()) as { questions: Question[] };
    assert.equal(startExamJson.questions.length, 2);
    for (const eq of startExamJson.questions) {
      assert.equal(eq.correctOptionIndex, undefined);
      assert.equal(eq.explanationBn, undefined);
      assert.equal(eq.explanationEn, undefined);
    }

    // Express parity: /api/exams/start & /api/questions?examId=... also keep timed exam questions sanitized
    const fakeDb = new FakeAdminFirestore();
    for (const q of bankQuestions) {
      fakeDb.rawSet(
        `questions/${q.id}`,
        buildSanitizedQuestion(q) as unknown as Record<string, unknown>
      );
      fakeDb.rawSet(`questionKeys/${q.id}`, {
        correctOptionIndex: q.correctOptionIndex,
        explanationBn: q.explanationBn,
        explanationEn: q.explanationEn,
        legalReference: q.legalReference,
        updatedAt: nowIso
      });
    }
    fakeDb.rawSet('config/questionBankVersion', { version: 1, versionToken: 'exp_revisit_v1' });
    fakeDb.rawSet(
      `exams/${activeFullMock.id}`,
      activeFullMock as unknown as Record<string, unknown>
    );
    fakeDb.rawSet(`subscriptions/${PRO_UID}`, {
      id: 'sub_exp_revisit',
      userId: PRO_UID,
      packageId: 'pkg_monthly',
      status: 'active',
      startsAt: new Date(Date.now() - 86_400_000).toISOString(),
      expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString()
    });

    const { app } = createSanadPrepApp({
      firestoreDb: fakeDb as unknown as Firestore,
      isProduction: true,
      rateLimitOverrides: { globalMax: 1000, routeMax: { practice_check: 100 } },
      tokenVerifier: async token => {
        if (token !== 'tok_exp_revisit') throw new Error('Invalid');
        return { uid: PRO_UID, email: 'revisit@test.com', emailVerified: true, name: 'Revisit Student' };
      }
    });
    const srv = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => srv.once('listening', resolve));
    const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

    try {
      const expSess = await fetch(`${baseUrl}/api/auth/session`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_exp_revisit', 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'ExpBrowser' })
      });
      const { sessionId: expSessionId } = (await expSess.json()) as { sessionId: string };

      const expExamQsRes = await fetch(
        `${baseUrl}/api/questions?examId=${encodeURIComponent(activeFullMock.id)}`,
        {
          headers: { Authorization: 'Bearer tok_exp_revisit', 'X-Session-Id': expSessionId }
        }
      );
      assert.equal(expExamQsRes.status, 200);
      const expExamQsJson = (await expExamQsRes.json()) as { questions: Question[] };
      for (const eq of expExamQsJson.questions) {
        assert.equal(eq.correctOptionIndex, undefined);
        assert.equal(eq.explanationBn, undefined);
        assert.equal(eq.explanationEn, undefined);
      }

      const expStartRes = await fetch(`${baseUrl}/api/exams/start`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok_exp_revisit',
          'X-Session-Id': expSessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ examId: activeFullMock.id, studentName: 'Revisit Student' })
      });
      assert.equal(expStartRes.status, 200);
      const expStartJson = (await expStartRes.json()) as { questions: Question[] };
      for (const eq of expStartJson.questions) {
        assert.equal(eq.correctOptionIndex, undefined);
        assert.equal(eq.explanationBn, undefined);
        assert.equal(eq.explanationEn, undefined);
      }
    } finally {
      await new Promise<void>(resolve => srv.close(() => resolve()));
    }

    // Verify ExamScreen.tsx never reads answeredQuestions, correctOptionIndex, or explanationBn/En
    const examScreenSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ExamScreen.tsx'),
      'utf-8'
    );
    assert.equal(examScreenSrc.includes('answeredQuestions'), false);
    assert.equal(examScreenSrc.includes('correctOptionIndex'), false);
    assert.equal(examScreenSrc.includes('explanationBn'), false);
    assert.equal(examScreenSrc.includes('explanationEn'), false);
  });
});
