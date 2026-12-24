import test, { describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Firestore } from 'firebase-admin/firestore';
import { createSanadPrepApp } from '../server.ts';
import { clearRateLimitBucketsForTests } from '../server/services/firestoreBackend.ts';
import { INITIAL_EXAMS, SUBJECT_PRACTICE_TESTS } from '../src/data/initialExams.ts';
import { INITIAL_SUBJECTS } from '../src/data/mockData.ts';
import {
  findSubjectTimedExam,
  mergeDefaultSubjectTimedExams
} from '../src/lib/subjectTimedExams.ts';
import { getQuestionsForExam } from '../src/utils/modelTestGenerator.ts';
import {
  applyMarkNoticeRead,
  countUnreadNotices,
  sortNoticesForDisplay
} from '../src/lib/noticeHelpers.ts';
import {
  NavigationHistoryController,
  resolvePathForScreen,
  resolveScreenFromPath,
  type BrowserHistoryAdapter
} from '../src/lib/navigationHistory.ts';
import type {
  AdminNotice,
  AppScreen,
  Exam,
  Question,
  ServerQuestion,
  UserSubscription
} from '../src/types/index.ts';
import { upsertSubscriptionD1 } from '../worker/d1Store.ts';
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
    '0005_features_pyq_notices_discounts_packages.sql',
    '0006_phase2_practice_favourites_soft_delete.sql',
    '0007_unified_qb_and_favourites_support.sql',
    '0008_master_platform_features.sql',
    '0009_universal_free_trial.sql'
  ]) {
    await db.exec(
      fs.readFileSync(path.resolve(process.cwd(), 'worker/migrations', file), 'utf-8')
    );
  }
  return db;
}

function loadQuestionBankFull(): ServerQuestion[] {
  return JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'server/data/questionBankFull.json'), 'utf-8')
  ) as ServerQuestion[];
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
    stubFetch: (async (input: string | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input.toString();
      if (urlStr.includes(':runQuery')) {
        let targetCol = 'subscriptions';
        let filterField: string | undefined;
        let filterValue: string | undefined;
        try {
          const parsed = JSON.parse(String(init?.body || '{}')) as {
            structuredQuery?: {
              from?: Array<{ collectionId?: string }>;
              where?: { fieldFilter?: { field?: { fieldPath?: string }; value?: { stringValue?: string } } };
            };
          };
          targetCol = parsed.structuredQuery?.from?.[0]?.collectionId || 'subscriptions';
          filterField = parsed.structuredQuery?.where?.fieldFilter?.field?.fieldPath;
          filterValue = parsed.structuredQuery?.where?.fieldFilter?.value?.stringValue;
        } catch {
          // ignore
        }
        if (targetCol !== 'subscriptions') {
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          });
        }
        const match = Object.entries(seedSubs).filter(([uid, data]) => {
          if (!filterField || filterValue === undefined) return true;
          const record = data as Record<string, unknown>;
          return String(record[filterField] ?? uid) === filterValue;
        });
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

class FakeBrowserHistory {
  public entries: Array<{ state: unknown; pathname: string }> = [{ state: null, pathname: '/' }];
  public cursor = 0;
  public onPopState?: (state: unknown, pathname: string) => void;
  public exitedRootCount = 0;

  constructor(initialPathname = '/') {
    this.entries = [{ state: null, pathname: initialPathname }];
  }

  get pathname(): string {
    return this.entries[this.cursor]?.pathname ?? '/';
  }

  getAdapter(): BrowserHistoryAdapter {
    return {
      getState: () => this.entries[this.cursor]?.state ?? null,
      pushState: (data, _unused, url) => {
        const nextPath = typeof url === 'string' && url.length > 0 ? url : this.pathname;
        this.entries = this.entries.slice(0, this.cursor + 1);
        this.entries.push({ state: cloneValue(data), pathname: nextPath });
        this.cursor = this.entries.length - 1;
      },
      replaceState: (data, _unused, url) => {
        const nextPath = typeof url === 'string' && url.length > 0 ? url : this.pathname;
        this.entries[this.cursor] = { state: cloneValue(data), pathname: nextPath };
      },
      back: () => {
        if (this.cursor <= 0) {
          this.exitedRootCount += 1;
          return;
        }
        this.cursor -= 1;
        const current = this.entries[this.cursor];
        this.onPopState?.(cloneValue(current.state), current.pathname);
      }
    };
  }

  forward(): void {
    if (this.cursor >= this.entries.length - 1) return;
    this.cursor += 1;
    const current = this.entries[this.cursor];
    this.onPopState?.(cloneValue(current.state), current.pathname);
  }
}

describe('Mobile UI, Notification Bell, Back Navigation & 7-Subject Timed Exam Regressions', () => {
  beforeEach(() => {
    clearFirebaseJwksCacheForTests();
    clearRateLimitBucketsForTests();
  });

  test('1. Responsive Navbar & Dashboard layouts prevent mobile button overlapping and clipping', () => {
    const navbarSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/Navbar.tsx'),
      'utf-8'
    );
    const logoSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/Logo.tsx'),
      'utf-8'
    );
    const dashboardSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/Dashboard.tsx'),
      'utf-8'
    );

    const mobileNavSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/MobileBottomNav.tsx'),
      'utf-8'
    );

    // Navbar wraps header controls cleanly, keeps desktop links md+, and pairs with MobileBottomNav on small screens
    assert.ok(navbarSrc.includes('flex-wrap items-center justify-between'));
    assert.ok(navbarSrc.includes('md:flex-nowrap'));
    assert.ok(navbarSrc.includes('order-3 hidden md:flex'));
    assert.ok(navbarSrc.includes('md:order-2'));
    assert.ok(navbarSrc.includes('order-2 ml-auto md:order-3 md:ml-0'));
    assert.ok(navbarSrc.includes('hideTaglineOnMobile={true}'));
    assert.ok(navbarSrc.includes('<PWAInstallButton />'));
    assert.match(mobileNavSrc, /fixed/);
    assert.match(mobileNavSrc, /bottom-0/);
    assert.match(mobileNavSrc, /md:hidden/);

    // Logo compact mobile tagline support without hiding desktop tagline
    assert.ok(logoSrc.includes('hideTaglineOnMobile'));
    assert.ok(logoSrc.includes('hidden sm:block'));

    // Dashboard metric cards and mock test cards handle narrow screens gracefully
    assert.ok(dashboardSrc.includes('grid grid-cols-1 gap-6 lg:grid-cols-3'));
    assert.ok(dashboardSrc.includes('flex min-h-[370px] flex-col'));
  });

  test('2. All 7 subjects provide active published Timed Exams (+1 / -0.25) and untimed Practice option is removed from Subject cards & Landing cards', () => {
    const fullBank = loadQuestionBankFull();
    const bankById = new Map(fullBank.map(q => [q.id, q]));

    assert.equal(INITIAL_SUBJECTS.length, 7);

    // Every statutory subject must have a published, active subject_test Timed Exam
    for (const sub of INITIAL_SUBJECTS) {
      const timed = findSubjectTimedExam(INITIAL_EXAMS, sub.id);
      assert.ok(timed, `Missing subject_test Timed Exam for ${sub.id}`);
      assert.equal(timed.type, 'subject_test');
      assert.equal(timed.subjectId, sub.id);
      assert.equal(timed.isPaid, true);
      assert.equal(timed.isActive, true);
      assert.equal(timed.published, true);
      assert.equal(timed.positiveMarkRatio, 1);
      assert.equal(timed.negativeMarkRatio, 0.25);
      assert.ok(timed.durationMinutes > 0);
      assert.ok(timed.questionIds.length >= timed.totalMarks);

      const resolvedQuestions = getQuestionsForExam(timed, fullBank);
      assert.equal(resolvedQuestions.length, timed.totalMarks, `Resolved question count mismatch for ${sub.id}`);
      for (const q of resolvedQuestions) {
        assert.ok(bankById.has(q.id), `Missing question ${q.id} for ${sub.id}`);
        assert.equal(q.subjectId, sub.id, `Question ${q.id} does not belong to ${sub.id}`);
      }
    }

    // Legacy cached catalog missing 5 of the 7 subject tests merges cleanly without overwriting custom exams
    const legacyTwoOnly: Exam[] = INITIAL_EXAMS.filter(
      e => e.type === 'full_mock' || e.id === 'exam_sub_cpc' || e.id === 'exam_sub_crpc_penal'
    );
    const merged = mergeDefaultSubjectTimedExams(legacyTwoOnly, SUBJECT_PRACTICE_TESTS);
    for (const sub of INITIAL_SUBJECTS) {
      assert.ok(findSubjectTimedExam(merged, sub.id), `Merged catalog missing ${sub.id}`);
    }

    // Phase 2: SubjectsView & LandingPage launch Subject-Wise Practice (startSubjectPractice) without Subject Timed Exams in Student UI
    const subjectsViewSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/SubjectsView.tsx'),
      'utf-8'
    );
    const landingPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/LandingPage.tsx'),
      'utf-8'
    );
    assert.ok(subjectsViewSrc.includes('startSubjectPractice'));
    assert.equal(subjectsViewSrc.includes('findSubjectTimedExam'), false);
    assert.equal(subjectsViewSrc.includes('টাইমড পরীক্ষা'), false);
    assert.equal(subjectsViewSrc.includes('startPreviousYearPractice'), false);

    const mcqDashboardSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/McqDashboardView.tsx'),
      'utf-8'
    );
    assert.ok(mcqDashboardSrc.includes("screen: 'subjects' as const"));
    assert.ok(mcqDashboardSrc.includes('setActiveScreen(tile.screen)'));
    assert.ok(mcqDashboardSrc.includes("startPreviousYearPractice('all')"));
    assert.ok(landingPageSrc.includes('MCQ Model Test & Practice'));
    assert.ok(landingPageSrc.includes('Written'));
    assert.ok(landingPageSrc.includes('Viva'));
    assert.equal(landingPageSrc.includes('findSubjectTimedExam'), false);
    assert.equal(landingPageSrc.includes('টাইমড পরীক্ষা'), false);

    // PracticeScreen (with DEMO badge removed) and ExamScreen security invariants
    const practiceScreenSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/PracticeScreen.tsx'),
      'utf-8'
    );
    const examScreenSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ExamScreen.tsx'),
      'utf-8'
    );
    assert.equal(practiceScreenSrc.includes('DEMO'), false);
    assert.equal(examScreenSrc.includes('DEMO'), false);
    assert.equal(examScreenSrc.includes('answeredQuestions'), false);
    assert.equal(examScreenSrc.includes('correctOptionIndex'), false);
    assert.equal(examScreenSrc.includes('explanationBn'), false);
    assert.equal(examScreenSrc.includes('explanationEn'), false);
  });

  test('3. Worker & Express end-to-end: all 7 subject Timed Exams return from /api/exams, start safely without keys, and grade +1 / -0.25 on submit', async () => {
    const fullBank = loadQuestionBankFull();
    const fullMap = new Map(fullBank.map(q => [q.id, q]));
    const db = await createMigratedD1();
    const fakeFs = new FakeAdminFirestore();
    const fixedNowMs = Date.UTC(2026, 11, 3, 10, 0, 0);
    const nowIso = new Date(fixedNowMs).toISOString();

    // Seed all questions referenced by the 7 subject tests
    const neededIds = new Set<string>();
    for (const sub of INITIAL_SUBJECTS) {
      const timed = findSubjectTimedExam(SUBJECT_PRACTICE_TESTS, sub.id)!;
      timed.questionIds.forEach(id => neededIds.add(id));
    }

    for (const qid of neededIds) {
      const q = fullMap.get(qid)!;
      await db
        .prepare(
          `INSERT INTO question_bank_cache (
             id, subject_id, topic_id, question_bn, question_en,
             options_bn_json, options_en_json, legal_reference, difficulty,
             status, is_demo_sample, created_at, updated_at, synced_version
           ) VALUES (?1, ?2, '', ?3, ?4, ?5, ?6, ?7, ?8, 'published', 0, ?9, ?9, 'v_7timed')`
        )
        .bind(
          q.id,
          q.subjectId,
          q.questionBn,
          q.questionEn || q.questionBn,
          JSON.stringify(q.optionsBn),
          JSON.stringify(q.optionsEn || q.optionsBn),
          q.legalReference || '',
          q.difficulty || 'medium',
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
          q.explanationBn || '',
          q.explanationEn || '',
          q.legalReference || '',
          nowIso
        )
        .run();

      const { correctOptionIndex, explanationBn, explanationEn, legalReference, ...sanitized } = q;
      fakeFs.rawSet(`questions/${q.id}`, sanitized as unknown as Record<string, unknown>);
      fakeFs.rawSet(`questionKeys/${q.id}`, {
        correctOptionIndex,
        explanationBn: explanationBn || '',
        explanationEn: explanationEn || '',
        legalReference: legalReference || '',
        updatedAt: nowIso
      });
    }

    // Seed stale D1 & Firestore exam caches containing ONLY legacy 2 subject tests to verify server merging
    const legacyTwo = INITIAL_EXAMS.filter(
      e => e.id === 'exam_model_test_01' || e.id === 'exam_sub_cpc' || e.id === 'exam_sub_crpc_penal'
    );
    for (const legacyExam of legacyTwo) {
      await db
        .prepare(
          `INSERT INTO edge_exams_cache (id, is_paid, is_active, payload_json, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5)`
        )
        .bind(
          legacyExam.id,
          legacyExam.isPaid ? 1 : 0,
          legacyExam.isActive ? 1 : 0,
          JSON.stringify(legacyExam),
          nowIso
        )
        .run();
      fakeFs.rawSet(`exams/${legacyExam.id}`, legacyExam as unknown as Record<string, unknown>);
    }

    await db
      .prepare(
        `INSERT INTO question_bank_meta (id, version, version_token, synced_at, question_count)
         VALUES ('questionBankVersion', 1, 'v_7timed', ?1, ?2)`
      )
      .bind(nowIso, neededIds.size)
      .run();
    fakeFs.rawSet('config/questionBankVersion', { version: 1, versionToken: 'v_7timed_exp' });

    const STUDENT_UID = 'paid_timed_student_7';
    const TOUR_UID = 'tour_timed_student_7';
    const activeSubDoc: UserSubscription = {
      id: 'sub_timed_all7',
      userId: STUDENT_UID,
      studentName: 'Worker Student',
      studentPhone: '',
      packageId: 'pkg_monthly',
      packageNameBn: 'মান্থলি',
      packageNameEn: 'Monthly Pass',
      pricePaid: 300,
      paymentRequestId: 'pr_timed_all7',
      paymentMethod: 'bKash',
      transactionId: 'TRX_T7',
      validityType: 'days',
      status: 'active',
      activatedAt: new Date(fixedNowMs - 86_400_000).toISOString(),
      expiresAt: new Date(fixedNowMs + 30 * 86_400_000).toISOString(),
      createdAt: new Date(fixedNowMs - 86_400_000).toISOString()
    };
    const firestoreStub = createFakeFirestoreRest({ [STUDENT_UID]: activeSubDoc });
    fakeFs.rawSet(`subscriptions/${STUDENT_UID}`, activeSubDoc as unknown as Record<string, unknown>);
    await upsertSubscriptionD1(db, activeSubDoc, true);

    // Seed an active 72h tour student to verify Subject Timed Exams are blocked during tour
    const tourRowIso = new Date(fixedNowMs).toISOString();
    const tourExpIso = new Date(fixedNowMs + 72 * 3600_000).toISOString();
    await db
      .prepare(
        `INSERT INTO edge_free_trials (
           uid, normalized_email, registered_at, activated_at, expires_at,
           status, trial_granted, denial_reason, synced_to_firestore, created_at, updated_at
         ) VALUES (?1, 'tour7@test.com', ?2, ?2, ?3, 'active', 1, NULL, 1, ?2, ?2)`
      )
      .bind(TOUR_UID, tourRowIso, tourExpIso)
      .run();

    const env: WorkerEnv = {
      DB: db,
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_DATABASE_ID: EXPECTED_FIREBASE_DATABASE_ID,
      ENVIRONMENT: 'production'
    };
    const tokens: Record<string, WorkerDecodedAuthUser> = {
      tok_w: { uid: STUDENT_UID, email: 'w@test.com', emailVerified: true, name: 'Worker Student' },
      tok_tour_w: { uid: TOUR_UID, email: 'tour7@test.com', emailVerified: true, name: 'Tour Student' }
    };

    const workerHandler = createWorkerHandler({
      fetchImpl: firestoreStub.stubFetch,
      nowMsFn: () => fixedNowMs,
      rateLimitOverrides: { globalMax: 1000, routeMax: { exams_start: 100, exams_submit: 100 } },
      tokenVerifier: async token => {
        if (!tokens[token]) throw new Error('Invalid token');
        return tokens[token];
      }
    });

    const wSessRes = await workerHandler(
      new Request('https://api.example.com/api/auth/session', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_w', 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'Timed7W' })
      }),
      env
    );
    const { sessionId: wSessionId } = (await wSessRes.json()) as { sessionId: string };

    const tourSessRes = await workerHandler(
      new Request('https://api.example.com/api/auth/session', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_tour_w', 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'TimedTourW' })
      }),
      env
    );
    const { sessionId: tourSessionId } = (await tourSessRes.json()) as { sessionId: string };

    // Verify 72h tour student is strictly blocked (403 SUBSCRIPTION_REQUIRED) from CPC Subject Timed Exam
    const tourBlockedTimedRes = await workerHandler(
      new Request('https://api.example.com/api/exams/start', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok_tour_w',
          'X-Session-Id': tourSessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ examId: 'exam_sub_cpc', studentName: 'Tour Student' })
      }),
      env
    );
    assert.equal(tourBlockedTimedRes.status, 403);
    assert.equal(((await tourBlockedTimedRes.json()) as { error: string }).error, 'SUBSCRIPTION_REQUIRED');

    const wExamsRes = await workerHandler(new Request('https://api.example.com/api/exams'), env);
    assert.equal(wExamsRes.status, 200);
    const wExamsJson = (await wExamsRes.json()) as { exams: Exam[] };
    for (const sub of INITIAL_SUBJECTS) {
      const found = findSubjectTimedExam(wExamsJson.exams, sub.id);
      assert.ok(found, `Worker GET /api/exams missing ${sub.id}`);
      assert.equal(found.isPaid, true);

      const startRes = await workerHandler(
        new Request('https://api.example.com/api/exams/start', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer tok_w',
            'X-Session-Id': wSessionId,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ examId: found.id, studentName: 'Worker Student' })
        }),
        env
      );
      assert.equal(startRes.status, 200, `Worker start failed for ${sub.id}`);
      const startJson = (await startRes.json()) as {
        attempt: { id: string };
        questions: Question[];
      };
      assert.equal(startJson.questions.length, found.totalMarks);
      for (const q of startJson.questions) {
        assert.equal(q.subjectId, sub.id);
        assert.equal(q.correctOptionIndex, undefined);
        assert.equal(q.explanationBn, undefined);
      }

      // 1 correct (+1), 1 wrong (-0.25), rest unanswered (0) => netScore 0.75
      const q0 = startJson.questions[0];
      const q1 = startJson.questions[1];
      const answers = {
        [q0.id]: fullMap.get(q0.id)!.correctOptionIndex,
        [q1.id]: (fullMap.get(q1.id)!.correctOptionIndex + 1) % 4
      };
      const submitRes = await workerHandler(
        new Request('https://api.example.com/api/exams/submit', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer tok_w',
            'X-Session-Id': wSessionId,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ attemptId: startJson.attempt.id, answers })
        }),
        env
      );
      assert.equal(submitRes.status, 200, `Worker submit failed for ${sub.id}`);
      const submitJson = (await submitRes.json()) as {
        result: {
          correctAnswersCount: number;
          incorrectAnswersCount: number;
          finalScore: number;
        };
      };
      assert.equal(submitJson.result.correctAnswersCount, 1);
      assert.equal(submitJson.result.incorrectAnswersCount, 1);
      assert.equal(submitJson.result.finalScore, 0.75);
    }

    // Express parity check
    const { app } = createSanadPrepApp({
      firestoreDb: fakeFs as unknown as Firestore,
      isProduction: true,
      rateLimitOverrides: { globalMax: 1000, routeMax: { exams_start: 100, exams_submit: 100 } },
      tokenVerifier: async token => {
        if (token !== 'tok_exp') throw new Error('Invalid');
        return { uid: STUDENT_UID, email: 'exp@test.com', emailVerified: true, name: 'Express Student' };
      }
    });
    const srv = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => srv.once('listening', resolve));
    const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

    try {
      const expSess = await fetch(`${baseUrl}/api/auth/session`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_exp', 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'Timed7Exp' })
      });
      const { sessionId: expSessionId } = (await expSess.json()) as { sessionId: string };

      const expExamsRes = await fetch(`${baseUrl}/api/exams`);
      assert.equal(expExamsRes.status, 200);
      const expExamsJson = (await expExamsRes.json()) as { exams: Exam[] };

      for (const sub of INITIAL_SUBJECTS) {
        const found = findSubjectTimedExam(expExamsJson.exams, sub.id);
        assert.ok(found, `Express GET /api/exams missing ${sub.id}`);

        const startRes = await fetch(`${baseUrl}/api/exams/start`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer tok_exp',
            'X-Session-Id': expSessionId,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ examId: found.id, studentName: 'Express Student' })
        });
        assert.equal(startRes.status, 200, `Express start failed for ${sub.id}`);
        const startJson = (await startRes.json()) as {
          attempt: { id: string };
          questions: Question[];
        };
        assert.equal(startJson.questions.length, found.totalMarks);
        assert.equal(startJson.questions[0].subjectId, sub.id);
        assert.equal(startJson.questions[0].correctOptionIndex, undefined);

        const q0 = startJson.questions[0];
        const q1 = startJson.questions[1];
        const submitRes = await fetch(`${baseUrl}/api/exams/submit`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer tok_exp',
            'X-Session-Id': expSessionId,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            attemptId: startJson.attempt.id,
            answers: {
              [q0.id]: fullMap.get(q0.id)!.correctOptionIndex,
              [q1.id]: (fullMap.get(q1.id)!.correctOptionIndex + 1) % 4
            }
          })
        });
        assert.equal(submitRes.status, 200, `Express submit failed for ${sub.id}`);
        const submitJson = (await submitRes.json()) as { result: { finalScore: number } };
        assert.equal(submitJson.result.finalScore, 0.75);
      }
    } finally {
      await new Promise<void>(resolve => srv.close(() => resolve()));
    }
  });

  test('3. Notification Bell never triggers Mark as Read on bell tap and keeps unread count in sync', () => {
    const sampleNotices: AdminNotice[] = [
      {
        id: 'n_old',
        titleBn: 'পুরোনো নোটিশ',
        titleEn: 'Old Notice',
        messageBn: 'বিস্তারিত',
        messageEn: 'Details',
        category: 'general_announcement',
        audienceType: 'all',
        isPinned: false,
        sendPush: false,
        status: 'published',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        createdBy: 'owner_admin',
        publishedAt: '2026-01-01T00:00:00.000Z',
        isRead: false
      },
      {
        id: 'n_pinned',
        titleBn: 'গুরুত্বপূর্ণ পিন্ড নোটিশ',
        titleEn: 'Pinned Notice',
        messageBn: 'বিস্তারিত',
        messageEn: 'Details',
        category: 'important_notice',
        audienceType: 'all',
        isPinned: true,
        sendPush: true,
        status: 'published',
        createdAt: '2025-12-01T00:00:00.000Z',
        updatedAt: '2025-12-01T00:00:00.000Z',
        createdBy: 'owner_admin',
        publishedAt: '2025-12-01T00:00:00.000Z',
        isRead: true
      },
      {
        id: 'n_new',
        titleBn: 'নতুন নোটিশ',
        titleEn: 'New Notice',
        messageBn: 'বিস্তারিত',
        messageEn: 'Details',
        category: 'exam_announcement',
        audienceType: 'all',
        isPinned: false,
        sendPush: false,
        status: 'published',
        createdAt: '2026-02-01T00:00:00.000Z',
        updatedAt: '2026-02-01T00:00:00.000Z',
        createdBy: 'owner_admin',
        publishedAt: '2026-02-01T00:00:00.000Z',
        isRead: false
      }
    ];

    const sorted = sortNoticesForDisplay(sampleNotices);
    assert.deepEqual(
      sorted.map(n => n.id),
      ['n_pinned', 'n_new', 'n_old']
    );
    assert.equal(countUnreadNotices(sorted), 2);

    const marked = applyMarkNoticeRead(sorted, 'n_new', '2026-03-01T00:00:00.000Z');
    assert.equal(marked.changed, true);
    assert.equal(marked.unreadCount, 1);
    assert.equal(marked.notices.find(n => n.id === 'n_new')?.isRead, true);
    assert.equal(marked.notices.find(n => n.id === 'n_old')?.isRead, false);

    // Idempotent duplicate mark-read call
    const repeat = applyMarkNoticeRead(marked.notices, 'n_new', '2026-03-02T00:00:00.000Z');
    assert.equal(repeat.changed, false);
    assert.equal(repeat.unreadCount, 1);

    // Navbar bell UI contract verification
    const navbarSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/Navbar.tsx'),
      'utf-8'
    );
    const noticesSectionSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/StudentNoticesSection.tsx'),
      'utf-8'
    );
    const appCtxSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/context/AppContext.tsx'),
      'utf-8'
    );

    assert.ok(navbarSrc.includes('notification-unread-badge'));
    assert.ok(navbarSrc.includes("onClick={() => setNotificationPanelOpen(prev => !prev)}"));
    assert.ok(navbarSrc.includes("t('পঠিত চিহ্নিত করুন', 'Mark as Read')"));
    assert.ok(navbarSrc.includes("document.getElementById('student-notices-section')"));
    assert.ok(noticesSectionSrc.includes('id="student-notices-section"'));
    assert.ok(noticesSectionSrc.includes("t('পঠিত চিহ্নিত করুন', 'Mark as Read')"));

    // Confirm nested state setter anti-pattern inside setNotices was removed
    assert.match(appCtxSrc, /applyMarkNoticeRead\(\s*noticesRef\.current,\s*noticeId\s*\)/);
  });

  test('4. NavigationHistoryController handles screen Back/Forward, modal-first dismissal, post-exam replace, and clean UI modal closes', () => {
    assert.equal(resolveScreenFromPath('/'), 'landing');
    assert.equal(resolveScreenFromPath('/admin'), 'admin');
    assert.equal(resolveScreenFromPath('/admin-login'), 'admin_login');
    assert.equal(resolvePathForScreen('subjects', '/'), '/');
    assert.equal(resolvePathForScreen('landing', '/admin'), '/');
    assert.equal(resolvePathForScreen('admin', '/'), '/admin');

    const fakeHistory = new FakeBrowserHistory('/');
    let activeScreen: AppScreen = 'landing';
    const closedModals: string[] = [];
    let panelOpen = false;
    let detailModalOpen = false;

    const controller = new NavigationHistoryController({
      initialScreen: 'landing',
      getCurrentPathname: () => fakeHistory.pathname,
      history: fakeHistory.getAdapter(),
      onApplyScreen: next => {
        activeScreen = next;
      }
    });
    fakeHistory.onPopState = (state, pathname) => {
      controller.handlePopState(state, pathname);
    };
    controller.init();

    // Multi-step navigation across internal screens
    const navigate = (next: AppScreen, opts?: { replace?: boolean }) => {
      activeScreen = next;
      controller.navigateToScreen(next, opts);
    };

    navigate('dashboard');
    navigate('subjects');
    navigate('previous_year_practice');
    assert.equal(activeScreen, 'previous_year_practice');
    assert.equal(fakeHistory.pathname, '/');

    // Open a modal, then press hardware Back -> closes modal FIRST without leaving screen
    panelOpen = true;
    controller.openModal('navbar_notification_panel', () => {
      panelOpen = false;
      closedModals.push('navbar_notification_panel');
    });
    assert.deepEqual(controller.getOpenModalIds(), ['navbar_notification_panel']);

    fakeHistory.getAdapter().back();
    assert.equal(panelOpen, false);
    assert.equal(activeScreen, 'previous_year_practice');

    // Open nested modals -> Back closes topmost first, then bottom modal
    panelOpen = true;
    controller.openModal('navbar_notification_panel', () => {
      panelOpen = false;
      closedModals.push('navbar_notification_panel');
    });
    detailModalOpen = true;
    controller.openModal('pyq_detail_modal', () => {
      detailModalOpen = false;
      closedModals.push('pyq_detail_modal');
    });

    fakeHistory.getAdapter().back();
    assert.equal(detailModalOpen, false);
    assert.equal(panelOpen, true);
    assert.equal(activeScreen, 'previous_year_practice');

    fakeHistory.getAdapter().back();
    assert.equal(panelOpen, false);
    assert.equal(activeScreen, 'previous_year_practice');

    // Step-by-step Back through screens + Forward support
    fakeHistory.getAdapter().back();
    assert.equal(activeScreen, 'subjects');
    fakeHistory.getAdapter().back();
    assert.equal(activeScreen, 'dashboard');
    fakeHistory.forward();
    assert.equal(activeScreen, 'subjects');

    // Closing modal via UI X button then synchronously navigating replaces modal slot cleanly
    panelOpen = true;
    controller.openModal('navbar_notification_panel', () => {
      panelOpen = false;
    });
    panelOpen = false;
    controller.closeModalFromUI('navbar_notification_panel');
    navigate('dashboard');
    assert.equal(activeScreen, 'dashboard');

    // Post-exam submit uses replace: true so Back skips finished 'exam' screen
    // Current stack is: [landing, dashboard, subjects, dashboard]
    navigate('exam');
    navigate('result', { replace: true });
    assert.equal(activeScreen, 'result');
    fakeHistory.getAdapter().back();
    assert.equal(activeScreen, 'dashboard');

    // Walk remaining stack cleanly back to landing root without premature exit, then root Back exits
    fakeHistory.getAdapter().back();
    assert.equal(activeScreen, 'subjects');
    fakeHistory.getAdapter().back();
    assert.equal(activeScreen, 'dashboard');
    fakeHistory.getAdapter().back();
    assert.equal(activeScreen, 'landing');
    assert.equal(fakeHistory.exitedRootCount, 0);
    fakeHistory.getAdapter().back();
    assert.equal(fakeHistory.exitedRootCount, 1);

    // Ensure no extra routing dependency added and key files wire useBackDismissibleModal / replaceHistory
    const pkgJson = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf-8')
    ) as { dependencies?: Record<string, string> };
    assert.equal(pkgJson.dependencies?.['react-router'], undefined);
    assert.equal(pkgJson.dependencies?.['react-router-dom'], undefined);

    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf-8');
    const examSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ExamScreen.tsx'),
      'utf-8'
    );
    const appCtxSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/context/AppContext.tsx'),
      'utf-8'
    );
    assert.ok(appSrc.includes('useBackDismissibleModal'));
    assert.ok(examSrc.includes('replaceHistory: true'));
    assert.ok(appCtxSrc.includes("setActiveScreen('result', { replaceHistory: true })"));
    assert.ok(closedModals.length >= 2);
  });
});
