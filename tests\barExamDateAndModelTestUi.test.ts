import test, { describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Firestore } from 'firebase-admin/firestore';
import { INITIAL_EXAM_DATE_CONFIG } from '../src/data/initialPackages.ts';
import { INITIAL_EXAMS } from '../src/data/initialExams.ts';
import {
  DHAKA_TIMEZONE,
  formatBarCouncilExamDateDhaka,
  formatDhakaDateTimeInputValue,
  formatModelTestScheduledDateDhaka,
  getBarCouncilExamCountdown,
  getModelTestLiveStatusDisplay,
  getTodayDateInputDhaka,
  isBarCouncilExamDateAnnounced,
  normalizeOptionalExamDate,
  parseDhakaDateTimeInputToIso
} from '../src/lib/dateTimeDhaka.ts';
import { getEligibleFullMockExams } from '../src/lib/fullMockSelection.ts';
import { createSanadPrepApp } from '../server.ts';
import { clearRateLimitBucketsForTests } from '../server/services/firestoreBackend.ts';
import { clearFirebaseJwksCacheForTests } from '../worker/firebaseAuth.ts';
import { createWorkerHandler } from '../worker/index.ts';
import { decodeDocumentFields, encodeDocumentFields } from '../worker/firestoreRest.ts';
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
import type { Exam } from '../src/types/index.ts';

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

async function createMigratedTestD1(): Promise<InMemoryD1> {
  const db = new InMemoryD1();
  for (const file of [
    '0001_initial_edge_state.sql',
    '0002_question_bank_cache.sql',
    '0003_keyless_edge_collections.sql',
    '0004_previous_year_question_bank.sql',
    '0005_features_pyq_notices_discounts_packages.sql'
  ]) {
    await db.exec(fs.readFileSync(path.resolve(process.cwd(), 'worker/migrations', file), 'utf-8'));
  }
  return db;
}

function createStatefulFirestoreStub() {
  const cols = new Map<string, Map<string, Record<string, unknown>>>();
  const getCol = (col: string) => {
    let m = cols.get(col);
    if (!m) {
      m = new Map();
      cols.set(col, m);
    }
    return m;
  };
  const prefix = `projects/${EXPECTED_FIREBASE_PROJECT_ID}/databases/${EXPECTED_FIREBASE_DATABASE_ID}/documents`;

  const setDoc = (col: string, id: string, data: Record<string, unknown>) => {
    getCol(col).set(id, cloneValue(data));
  };

  const fetchImpl: typeof fetch = async (input, init) => {
    const urlStr = typeof input === 'string' ? input : input.toString();
    const url = new URL(urlStr);
    const method = (init?.method || 'GET').toUpperCase();

    if (url.pathname.endsWith('/documents:commit') && method === 'POST') {
      const parsed = JSON.parse(String(init?.body || '{}')) as {
        writes?: Array<{
          update?: { name: string; fields?: Record<string, unknown> };
          updateMask?: { fieldPaths?: string[] };
          delete?: string;
        }>;
      };
      const writeResults: Array<{ updateTime: string }> = [];
      for (const w of parsed.writes || []) {
        if (w.update) {
          const rel = w.update.name.split('/documents/')[1];
          const [col, id] = rel.split('/');
          const decoded = decodeDocumentFields((w.update.fields || {}) as Parameters<typeof decodeDocumentFields>[0]);
          const prev = getCol(col).get(id) || {};
          if (w.updateMask?.fieldPaths?.length) {
            const next = { ...prev };
            for (const fp of w.updateMask.fieldPaths) {
              if (fp in decoded) next[fp] = decoded[fp];
            }
            getCol(col).set(id, next);
          } else {
            getCol(col).set(id, decoded);
          }
        } else if (w.delete) {
          const rel = w.delete.split('/documents/')[1];
          const [col, id] = rel.split('/');
          getCol(col).delete(id);
        }
        writeResults.push({ updateTime: new Date().toISOString() });
      }
      return new Response(JSON.stringify({ writeResults }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (url.pathname.endsWith('/documents:runQuery') && method === 'POST') {
      const parsed = JSON.parse(String(init?.body || '{}')) as {
        structuredQuery?: { from?: Array<{ collectionId: string }> };
      };
      const col = parsed.structuredQuery?.from?.[0]?.collectionId || '';
      const entries = Array.from(getCol(col).entries()).map(([id, data]) => ({
        document: {
          name: `${prefix}/${col}/${id}`,
          fields: encodeDocumentFields(data)
        }
      }));
      return new Response(JSON.stringify(entries), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const docParts = url.pathname.split('/documents/')[1]?.split('/').filter(Boolean) || [];
    if (docParts.length === 1 && method === 'GET') {
      const col = docParts[0];
      const docs = Array.from(getCol(col).entries()).map(([id, data]) => ({
        name: `${prefix}/${col}/${id}`,
        fields: encodeDocumentFields(data)
      }));
      return new Response(JSON.stringify({ documents: docs }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (docParts.length === 2 && method === 'GET') {
      const [col, id] = docParts;
      const doc = getCol(col).get(id);
      if (!doc) {
        return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
      }
      return new Response(
        JSON.stringify({
          name: `${prefix}/${col}/${id}`,
          fields: encodeDocumentFields(doc)
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  return { setDoc, getCol, fetchImpl };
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
}

class FakeQuery {
  constructor(
    private readonly fsDb: FakeAdminFirestore,
    private readonly col: string,
    private readonly filters: Array<{ field: string; value: unknown }> = []
  ) {}
  where(field: string, _op: string, value: unknown) {
    return new FakeQuery(this.fsDb, this.col, [...this.filters, { field, value }]);
  }
  async get() {
    const docs = this.fsDb
      .listCol(this.col)
      .filter(d => this.filters.every(f => d.data()?.[f.field] === f.value));
    return {
      empty: docs.length === 0,
      size: docs.length,
      docs,
      forEach: (cb: (d: FakeDocSnapshot) => void) => docs.forEach(cb)
    };
  }
}

class FakeAdminFirestore {
  private store = new Map<string, Record<string, unknown>>();
  rawGet(p: string) {
    const d = this.store.get(p);
    return d ? cloneValue(d) : undefined;
  }
  rawSet(p: string, data: Record<string, unknown>, merge = false) {
    if (merge) {
      const prev = this.store.get(p) || {};
      this.store.set(p, { ...prev, ...cloneValue(data) });
    } else {
      this.store.set(p, cloneValue(data));
    }
  }
  listCol(col: string) {
    const prefix = `${col}/`;
    const docs: FakeDocSnapshot[] = [];
    for (const [k, v] of this.store.entries()) {
      if (k.startsWith(prefix)) {
        const id = k.slice(prefix.length);
        docs.push(new FakeDocSnapshot(id, new FakeDocRef(this, col, id), v));
      }
    }
    return docs;
  }
  collection(col: string) {
    return {
      doc: (id: string) => new FakeDocRef(this, col, id),
      where: (field: string, op: string, value: unknown) => new FakeQuery(this, col, [{ field, value }]),
      get: async () => {
        const docs = this.listCol(col);
        return {
          empty: docs.length === 0,
          size: docs.length,
          docs,
          forEach: (cb: (d: FakeDocSnapshot) => void) => docs.forEach(cb)
        };
      }
    };
  }
  async runTransaction<T>(
    fn: (tx: {
      get: (ref: FakeDocRef) => Promise<FakeDocSnapshot>;
      set: (ref: FakeDocRef, data: Record<string, unknown>, opts?: { merge?: boolean }) => void;
      update: (ref: FakeDocRef, data: Record<string, unknown>) => void;
      create: (ref: FakeDocRef, data: Record<string, unknown>) => void;
    }) => Promise<T>
  ): Promise<T> {
    const ops: Array<() => void> = [];
    const tx = {
      get: (ref: FakeDocRef) => ref.get(),
      set: (ref: FakeDocRef, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
        ops.push(() => this.rawSet(ref.path, data, opts?.merge));
      },
      update: (ref: FakeDocRef, data: Record<string, unknown>) => {
        ops.push(() => this.rawSet(ref.path, data, true));
      },
      create: (ref: FakeDocRef, data: Record<string, unknown>) => {
        ops.push(() => this.rawSet(ref.path, data, false));
      }
    };
    const res = await fn(tx);
    ops.forEach(op => op());
    return res;
  }
  batch() {
    const ops: Array<() => void> = [];
    return {
      set: (ref: FakeDocRef, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
        ops.push(() => this.rawSet(ref.path, data, opts?.merge));
      },
      update: (ref: FakeDocRef, data: Record<string, unknown>) => {
        ops.push(() => this.rawSet(ref.path, data, true));
      },
      commit: async () => {
        ops.forEach(fn => fn());
      }
    };
  }
}

describe('BAR Special Model Test UI & Announcement-Based Bar Council Exam Date Regression Tests', () => {
  beforeEach(() => {
    clearFirebaseJwksCacheForTests();
    clearRateLimitBucketsForTests();
  });

  test('1. Student UI removes hardcoded BAR Special Model Test counts and Total Question count on model test cards', () => {
    const dashboardSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/Dashboard.tsx'), 'utf-8');
    const fullMockSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/FullMockExamsView.tsx'),
      'utf-8'
    );
    const landingSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/LandingPage.tsx'), 'utf-8');
    const infoModalSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/InfoAndSearchModals.tsx'),
      'utf-8'
    );

    // No model test counts in student Dashboard, Full Mock list, Landing Page, or About modal
    assert.equal(dashboardSrc.includes('{visibleMockExams.length}'), false);
    assert.equal(dashboardSrc.includes('বাকি ২৯টি পূর্ণাঙ্গ মডেল টেস্ট'), false);
    assert.equal(dashboardSrc.includes('Remaining 29 Full Mock Tests'), false);

    assert.equal(fullMockSrc.includes('{eligibleResult.exams.length}'), false);

    assert.equal(landingSrc.includes('২৯টি টেস্ট'), false);
    assert.equal(landingSrc.includes('৩০টি পূর্ণাঙ্গ মডেল টেস্ট'), false);
    assert.equal(landingSrc.includes('30 Full Mock Tests'), false);
    assert.equal(infoModalSrc.includes('৩০টি পূর্ণাঙ্গ লাইভ মডেল টেস্ট'), false);

    // No Total Question count displayed on BAR Special Model Test cards
    assert.equal(dashboardSrc.includes('{exam.questionIds.length}'), false);
    assert.equal(fullMockSrc.includes('questionCount'), false);
    assert.equal(fullMockSrc.includes("t('টি প্রশ্ন', 'Questions')"), false);

    // ExamScreen & grading internals remain intact
    const examScreenSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ExamScreen.tsx'), 'utf-8');
    assert.ok(examScreenSrc.includes('QUESTIONS_PER_PAGE'));
  });

  test('2. BAR Special Model Test Live Date displays in Asia/Dhaka, shows "লাইভ হয়েছে" when live, and never guesses unset dates', () => {
    // Verify Asia/Dhaka calendar day stability under negative UTC offset TZ (America/New_York)
    const out = execFileSync(
      process.execPath,
      [
        '--experimental-strip-types',
        '--input-type=module',
        '-e',
        `
          import assert from 'node:assert/strict';
          import { formatModelTestScheduledDateDhaka, getModelTestLiveStatusDisplay, formatBarCouncilExamDateDhaka } from './src/lib/dateTimeDhaka.ts';

          const d = formatModelTestScheduledDateDhaka('2026-02-01', 'en');
          assert.equal(d, 'February 1, 2026');

          const liveWithDate = getModelTestLiveStatusDisplay({ isActive: true, scheduledDate: '2026-05-15' }, 'bn');
          assert.equal(liveWithDate.statusText, 'লাইভ হয়েছে');
          assert.equal(liveWithDate.hasScheduledDate, true);
          assert.ok(liveWithDate.dateLineText && liveWithDate.dateLineText.includes('এশিয়া/ঢাকা'));
          assert.ok(liveWithDate.dateLineText && liveWithDate.dateLineText.includes('১৫ মে, ২০২৬'));

          const liveNoDate = getModelTestLiveStatusDisplay({ isActive: true }, 'bn');
          assert.equal(liveNoDate.statusText, 'লাইভ হয়েছে');
          assert.equal(liveNoDate.hasScheduledDate, false);
          assert.equal(liveNoDate.dateLineText, null);

          const inactiveNoDate = getModelTestLiveStatusDisplay({ isActive: false }, 'bn');
          assert.equal(inactiveNoDate.hasScheduledDate, false);
          assert.equal(inactiveNoDate.dateLineText, null);

          const barDateEn = formatBarCouncilExamDateDhaka('2026-11-28T03:00:00.000Z', 'en', true);
          assert.ok(barDateEn && barDateEn.includes('November 28, 2026'));
          assert.ok(barDateEn && barDateEn.includes('9:00 AM'));
          console.log('DHAKA_TZ_OK');
        `
      ],
      {
        cwd: process.cwd(),
        env: { ...process.env, TZ: 'America/New_York' },
        encoding: 'utf-8'
      }
    );
    assert.match(out, /DHAKA_TZ_OK/);

    // UI components consume getModelTestLiveStatusDisplay & do not render guessed dates
    const dashboardSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/Dashboard.tsx'), 'utf-8');
    const fullMockSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/FullMockExamsView.tsx'),
      'utf-8'
    );
    assert.ok(dashboardSrc.includes('getModelTestLiveStatusDisplay'));
    assert.ok(dashboardSrc.includes('liveDisplay.statusText'));
    assert.ok(fullMockSrc.includes('getModelTestLiveStatusDisplay'));
    assert.ok(fullMockSrc.includes('liveDisplay.statusText'));
  });

  test('3. Bar Council Exam Date is optional/unannounced by default (no hardcoded Nov 28 fallback) and countdown renders only when announced', () => {
    assert.equal(INITIAL_EXAM_DATE_CONFIG.targetExamDate, '');
    assert.equal(INITIAL_EXAM_DATE_CONFIG.timezone, DHAKA_TIMEZONE);
    assert.equal(isBarCouncilExamDateAnnounced(INITIAL_EXAM_DATE_CONFIG.targetExamDate), false);
    assert.equal(normalizeOptionalExamDate(''), null);
    assert.equal(normalizeOptionalExamDate('not-a-date'), null);
    assert.equal(formatBarCouncilExamDateDhaka('', 'bn', true), null);

    // Unannounced -> no countdown
    const unannounced = getBarCouncilExamCountdown('', Date.UTC(2026, 5, 1, 0, 0, 0));
    assert.equal(unannounced.isAnnounced, false);
    assert.equal(unannounced.isUpcoming, false);
    assert.equal(unannounced.days, 0);

    // Announced future exam date (2026-11-28 09:00 Asia/Dhaka = 03:00Z)
    const nowMs = Date.parse('2026-11-26T00:30:00Z'); // 2d 2h 30m before 2026-11-28T03:00:00Z
    const upcoming = getBarCouncilExamCountdown('2026-11-28T09:00:00+06:00', nowMs);
    assert.equal(upcoming.isAnnounced, true);
    assert.equal(upcoming.isUpcoming, true);
    assert.equal(upcoming.hasPassed, false);
    assert.equal(upcoming.days, 2);
    assert.equal(upcoming.hours, 2);
    assert.equal(upcoming.minutes, 30);
    assert.equal(upcoming.seconds, 0);

    // Past exam date
    const passed = getBarCouncilExamCountdown('2026-11-28T09:00:00+06:00', Date.parse('2026-11-29T00:00:00Z'));
    assert.equal(passed.isAnnounced, true);
    assert.equal(passed.isUpcoming, false);
    assert.equal(passed.hasPassed, true);

    // Dhaka datetime-local input conversion & clearing
    assert.equal(formatDhakaDateTimeInputValue(''), '');
    assert.equal(formatDhakaDateTimeInputValue('2026-11-28T03:00:00.000Z'), '2026-11-28T09:00');
    assert.equal(parseDhakaDateTimeInputToIso('2026-11-28T09:00'), '2026-11-28T09:00:00+06:00');
    assert.equal(parseDhakaDateTimeInputToIso(''), '');
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(getTodayDateInputDhaka()));

    // UI shows exact required Bengali unannounced notice & guards SubscriptionPlansSection / SubscriptionModal / AppContext
    const dashboardSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/Dashboard.tsx'), 'utf-8');
    const plansSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/SubscriptionPlansSection.tsx'),
      'utf-8'
    );
    const modalSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/SubscriptionModal.tsx'),
      'utf-8'
    );
    const appCtxSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/context/AppContext.tsx'), 'utf-8');

    assert.ok(dashboardSrc.includes('বার কাউন্সিল পরীক্ষার তারিখ এখনো ঘোষণা হয়নি'));
    assert.ok(plansSrc.includes('বার কাউন্সিল পরীক্ষার তারিখ এখনো ঘোষণা হয়নি'));
    assert.ok(modalSrc.includes('formatBarCouncilExamDateDhaka'));
    // AppContext must preserve empty/unannounced targetExamDate from localStorage without reverting to a hardcoded date
    assert.ok(appCtxSrc.includes("typeof parsed.targetExamDate === 'string' ? parsed.targetExamDate : ''"));
  });

  test('4. Worker & Express enforce Owner-only Bar Council Exam Date writes, support set/update/clear without stale state, and support unlimited dynamic Model Tests', async () => {
    const db = await createMigratedTestD1();
    const stub = createStatefulFirestoreStub();
    const fixedNowMs = Date.UTC(2026, 10, 1, 6, 0, 0);

    const tokenVerifier = async (idToken: string): Promise<WorkerDecodedAuthUser> => {
      if (idToken === 'tok_owner') {
        return {
          uid: OWNER_ADMIN_UID,
          email: OWNER_ADMIN_EMAIL,
          emailVerified: true,
          name: 'Owner Admin',
          signInProvider: 'google.com'
        };
      }
      if (idToken === 'tok_student') {
        return {
          uid: 'stu_ui_1',
          email: 'student@example.com',
          emailVerified: true,
          name: 'Student One',
          signInProvider: 'password'
        };
      }
      throw new Error('INVALID_TOKEN');
    };

    const handler = createWorkerHandler({
      fetchImpl: stub.fetchImpl,
      tokenVerifier,
      nowMsFn: () => fixedNowMs
    });
    const env: WorkerEnv = {
      DB: db,
      ENVIRONMENT: 'production',
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_DATABASE_ID: EXPECTED_FIREBASE_DATABASE_ID
    };

    // A. Initial unannounced exam-config returns empty targetExamDate (no hardcoded date)
    const initialCfgRes = await handler(new Request('https://api.example.com/api/exam-config'), env);
    assert.equal(initialCfgRes.status, 200);
    const initialCfg = (await initialCfgRes.json()) as { examDateConfig: { targetExamDate: string } };
    assert.equal(initialCfg.examDateConfig.targetExamDate, '');

    // B. Unauthorized / Student cannot modify Bar Council exam date
    const unauthPost = await handler(
      new Request('https://api.example.com/api/admin/exam-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetExamDate: '2026-12-20T09:00:00+06:00' })
      }),
      env
    );
    assert.equal(unauthPost.status, 401);

    const studentPost = await handler(
      new Request('https://api.example.com/api/admin/exam-config', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_student', 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetExamDate: '2026-12-20T09:00:00+06:00' })
      }),
      env
    );
    assert.equal(studentPost.status, 403);

    // C. Owner sets, updates, and clears targetExamDate -> GET /api/exam-config stays 100% consistent
    const setRes = await handler(
      new Request('https://api.example.com/api/admin/exam-config', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetExamDate: '2026-12-20T09:00:00+06:00', examPassPrice: 650 })
      }),
      env
    );
    assert.equal(setRes.status, 200);
    const afterSetRes = await handler(new Request('https://api.example.com/api/exam-config'), env);
    const afterSetJson = (await afterSetRes.json()) as { examDateConfig: { targetExamDate: string } };
    assert.equal(afterSetJson.examDateConfig.targetExamDate, '2026-12-20T09:00:00+06:00');

    const updateRes = await handler(
      new Request('https://api.example.com/api/admin/exam-config', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetExamDate: '2027-01-15T09:00:00+06:00' })
      }),
      env
    );
    assert.equal(updateRes.status, 200);
    const afterUpdateJson = (await (
      await handler(new Request('https://api.example.com/api/exam-config'), env)
    ).json()) as { examDateConfig: { targetExamDate: string } };
    assert.equal(afterUpdateJson.examDateConfig.targetExamDate, '2027-01-15T09:00:00+06:00');

    // Invalid non-empty date rejected cleanly
    const badRes = await handler(
      new Request('https://api.example.com/api/admin/exam-config', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetExamDate: 'not-valid' })
      }),
      env
    );
    assert.equal(badRes.status, 400);

    // Clear exam date -> returns to unannounced state without falling back to stale/hardcoded date
    const clearRes = await handler(
      new Request('https://api.example.com/api/admin/exam-config', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetExamDate: '' })
      }),
      env
    );
    assert.equal(clearRes.status, 200);
    const afterClearJson = (await (
      await handler(new Request('https://api.example.com/api/exam-config'), env)
    ).json()) as { examDateConfig: { targetExamDate: string } };
    assert.equal(afterClearJson.examDateConfig.targetExamDate, '');

    // D. Admin can create & activate arbitrary new Model Tests beyond 30 without counts breaking eligibility
    const newModelTest: Exam = {
      ...INITIAL_EXAMS[1],
      id: 'exam_model_test_35',
      titleBn: 'বার কাউন্সিল স্পেশাল মডেল টেস্ট - ৩৫',
      titleEn: 'Bar Council Special Model Test - 35',
      isPaid: true,
      isActive: true,
      published: true,
      scheduledDate: '2026-11-05'
    };
    const saveExamRes = await handler(
      new Request('https://api.example.com/api/admin/exams/save', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_owner', 'Content-Type': 'application/json' },
        body: JSON.stringify(newModelTest)
      }),
      env
    );
    assert.equal(saveExamRes.status, 200);

    const eligible = getEligibleFullMockExams({
      exams: [...INITIAL_EXAMS, newModelTest],
      isSubscriptionActive: true
    });
    assert.equal(eligible.exams.length, 1);
    assert.equal(eligible.exams[0].id, 'exam_model_test_35');

    // E. Express Server parity check (set / clear / student 403)
    const adminDb = new FakeAdminFirestore();
    const { app } = createSanadPrepApp({
      firestoreDb: adminDb as unknown as Firestore,
      isProduction: true,
      rateLimitOverrides: { globalMax: 1000 },
      tokenVerifier: async tok => {
        const u = await tokenVerifier(tok);
        return {
          uid: u.uid,
          email: u.email,
          emailVerified: u.emailVerified,
          name: u.name,
          signInProvider: u.signInProvider
        };
      }
    });
    let srv: http.Server;
    const baseUrl = await new Promise<string>(resolve => {
      srv = app.listen(0, '127.0.0.1', () => {
        resolve(`http://127.0.0.1:${(srv.address() as { port: number }).port}`);
      });
    });
    try {
      const expStud = await fetch(`${baseUrl}/api/admin/exam-config`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_student', 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetExamDate: '2026-12-25T09:00:00+06:00' })
      });
      assert.equal(expStud.status, 403);

      const expSet = await fetch(`${baseUrl}/api/admin/exam-config`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetExamDate: '2026-12-25T09:00:00+06:00' })
      });
      assert.equal(expSet.status, 200);

      const expClear = await fetch(`${baseUrl}/api/admin/exam-config`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetExamDate: null })
      });
      assert.equal(expClear.status, 200);
      const expGet = (await (await fetch(`${baseUrl}/api/exam-config`)).json()) as {
        examDateConfig: { targetExamDate: string };
      };
      assert.equal(expGet.examDateConfig.targetExamDate, '');
    } finally {
      await new Promise<void>(r => srv.close(() => r()));
    }
  });
});
