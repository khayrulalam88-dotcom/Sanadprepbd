import test, { describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Firestore } from 'firebase-admin/firestore';
import { createSanadPrepApp } from '../server.ts';
import { clearRateLimitBucketsForTests } from '../server/services/firestoreBackend.ts';
import { INITIAL_QUESTIONS, INITIAL_SUBJECTS } from '../src/data/mockData.ts';
import { LEGACY_UNBACKED_DEMO_IDS, mergeSubjectQuestionPage } from '../src/lib/practiceQuestionHelpers.ts';
import type { Question, ServerQuestion } from '../src/types/index.ts';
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
  constructor(public readonly id: string, public readonly ref: FakeDocRef, private readonly raw?: Record<string, unknown>) {}
  get exists() { return this.raw !== undefined; }
  data() { return this.raw ? cloneValue(this.raw) : undefined; }
}
class FakeQuerySnapshot {
  constructor(public readonly docs: FakeDocSnapshot[]) {}
  get empty() { return this.docs.length === 0; }
  get size() { return this.docs.length; }
  forEach(cb: (doc: FakeDocSnapshot) => void) { this.docs.forEach(cb); }
}
class FakeDocRef {
  constructor(private readonly fsDb: FakeAdminFirestore, public readonly collectionName: string, public readonly id: string) {}
  get path() { return `${this.collectionName}/${this.id}`; }
  async get() { return new FakeDocSnapshot(this.id, this, this.fsDb.rawGet(this.path)); }
  async set(data: Record<string, unknown>, opts?: { merge?: boolean }) { this.fsDb.rawSet(this.path, data, opts?.merge); }
  async update(data: Record<string, unknown>) { this.fsDb.rawSet(this.path, data, true); }
  async delete() { this.fsDb.rawDelete(this.path); }
}
class FakeQuery {
  constructor(
    private readonly fsDb: FakeAdminFirestore,
    private readonly collectionName: string,
    private readonly filters: Array<{ field: string; op: string; value: unknown }> = [],
    private readonly limitCount?: number
  ) {}
  where(field: string, op: string, value: unknown) {
    return new FakeQuery(this.fsDb, this.collectionName, [...this.filters, { field, op, value }], this.limitCount);
  }
  limit(n: number) { return new FakeQuery(this.fsDb, this.collectionName, this.filters, n); }
  async get() { return this.fsDb.runQuerySync(this.collectionName, this.filters, this.limitCount); }
}
class FakeCollectionRef extends FakeQuery {
  private readonly _fsDb: FakeAdminFirestore;
  constructor(fsDb: FakeAdminFirestore, public readonly name: string) {
    super(fsDb, name);
    this._fsDb = fsDb;
  }
  doc(id?: string) {
    return new FakeDocRef(this._fsDb, this.name, id || `auto_${Math.random().toString(36).slice(2, 10)}`);
  }
}
class FakeAdminFirestore {
  public store = new Map<string, Record<string, unknown>>();
  collection(name: string) { return new FakeCollectionRef(this, name); }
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
    this.store.set(docPath, merge && existing ? { ...existing, ...cloneValue(data) } : cloneValue(data));
  }
  rawDelete(docPath: string) { this.store.delete(docPath); }
  runQuerySync(collectionName: string, filters: Array<{ field: string; op: string; value: unknown }>, limitCount?: number) {
    const prefix = `${collectionName}/`;
    const matched: FakeDocSnapshot[] = [];
    for (const [docPath, data] of this.store.entries()) {
      if (!docPath.startsWith(prefix)) continue;
      const docId = docPath.slice(prefix.length);
      let ok = true;
      for (const f of filters) {
        if (f.op === '==' && data[f.field] !== f.value) { ok = false; break; }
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
    await db.exec(fs.readFileSync(path.resolve(process.cwd(), 'worker/migrations', file), 'utf-8'));
  }
  return db;
}

function loadQuestionBankFull(): ServerQuestion[] {
  const raw = fs.readFileSync(path.resolve(process.cwd(), 'server/data/questionBankFull.json'), 'utf-8');
  return JSON.parse(raw) as ServerQuestion[];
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
          return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
        }
        return new Response(
          JSON.stringify({
            name: `projects/${EXPECTED_FIREBASE_PROJECT_ID}/databases/${EXPECTED_FIREBASE_DATABASE_ID}/documents/subscriptions/${uid}`,
            fields: toFirestoreFields(sub as Record<string, unknown>)
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('/documents/freeTrials/') || urlStr.includes('/documents/complimentaryAccess/') || urlStr.includes('/documents/users/')) {
        return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
      }
      return new Response(JSON.stringify({ documents: [] }), { status: 200 });
    }) as typeof fetch
  };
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

describe('Subject Practice First Question Regression (All 7 Subjects)', () => {
  beforeEach(() => {
    clearFirebaseJwksCacheForTests();
    clearRateLimitBucketsForTests();
  });

  test('1. Frontend state & merge helper never leave unbacked static DEMO stubs pinned ahead of backend questions, and DEMO badges are removed', () => {
    const appCtxSource = fs.readFileSync(path.resolve(process.cwd(), 'src/context/AppContext.tsx'), 'utf-8');
    assert.equal(
      appCtxSource.includes('useState<Question[]>(INITIAL_QUESTIONS)'),
      false,
      'AppContext must not seed React state with unbacked INITIAL_QUESTIONS stubs'
    );

    const practiceScreenSource = fs.readFileSync(path.resolve(process.cwd(), 'src/components/PracticeScreen.tsx'), 'utf-8');
    assert.equal(
      practiceScreenSource.includes('DEMO'),
      false,
      'PracticeScreen must not display DEMO badges after Free Demo removal'
    );

    // Even if unbacked legacy stubs were ever present in memory, initial page merge evicts them
    for (const subject of INITIAL_SUBJECTS) {
      const backendPage: Question[] = [
        {
          id: `q_bank_${subject.id}_001`,
          subjectId: subject.id,
          questionBn: `প্রকৃত প্রশ্ন ১ (${subject.code})`,
          questionEn: `Real Q1 (${subject.code})`,
          optionsBn: ['ক', 'খ', 'গ', 'ঘ'],
          optionsEn: ['A', 'B', 'C', 'D'],
          difficulty: 'easy',
          status: 'published',
          isDemoSample: true,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z'
        },
        {
          id: `q_bank_${subject.id}_002`,
          subjectId: subject.id,
          questionBn: `প্রকৃত প্রশ্ন ২ (${subject.code})`,
          questionEn: `Real Q2 (${subject.code})`,
          optionsBn: ['ক', 'খ', 'গ', 'ঘ'],
          optionsEn: ['A', 'B', 'C', 'D'],
          difficulty: 'medium',
          status: 'published',
          isDemoSample: false,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z'
        }
      ];

      const merged = mergeSubjectQuestionPage(INITIAL_QUESTIONS, backendPage, subject.id, {
        isOwner: false,
        isInitialPage: true
      });
      const subList = merged.filter(q => q.subjectId === subject.id);
      assert.equal(subList.length, 2);
      assert.equal(subList[0].id, `q_bank_${subject.id}_001`);
      assert.equal(subList[0].isDemoSample, true);
      assert.equal(LEGACY_UNBACKED_DEMO_IDS.has(subList[0].id), false);
    }
  });

  test('2. Worker: first question and subsequent questions load and check cleanly (no Question not found) across all 7 subjects using real 3001-question bank', async () => {
    const fullBank = loadQuestionBankFull();
    assert.equal(fullBank.length, 3001);

    const db = await createMigratedD1();
    const fixedNowMs = Date.UTC(2026, 10, 30, 14, 0, 0);
    const nowIso = new Date(fixedNowMs).toISOString();

    for (const q of fullBank) {
      await db
        .prepare(
          `INSERT INTO question_bank_cache (
             id, subject_id, topic_id, question_bn, question_en,
             options_bn_json, options_en_json, legal_reference, difficulty,
             status, is_demo_sample, created_at, updated_at, synced_version
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 'v_test')`
        )
        .bind(
          q.id,
          q.subjectId,
          q.topicId || '',
          q.questionBn,
          q.questionEn || q.questionBn,
          JSON.stringify(q.optionsBn),
          JSON.stringify(q.optionsEn || q.optionsBn),
          q.legalReference || '',
          q.difficulty || 'medium',
          q.status || 'published',
          q.isDemoSample ? 1 : 0,
          q.createdAt || nowIso,
          q.updatedAt || nowIso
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
    }

    await db
      .prepare(
        `INSERT INTO question_bank_meta (id, version, version_token, synced_at, question_count)
         VALUES ('questionBankVersion', 1, 'v_test', ?1, ?2)`
      )
      .bind(nowIso, fullBank.length)
      .run();

    // Also test a real authoritative backend question flagged isDemoSample = true (verifying DEMO badge & check)
    await db
      .prepare(`UPDATE question_bank_cache SET is_demo_sample = 1 WHERE id = 'q_bank_0001'`)
      .run();

    const PRO_UID = 'pro_student_all7_w';
    const FREE_UID = 'free_student_demo_w';
    const firestoreStub = createFakeFirestoreRest({
      [PRO_UID]: {
        id: 'sub_all7_pro',
        userId: PRO_UID,
        packageId: 'pkg_monthly',
        status: 'active',
        startsAt: new Date(fixedNowMs - 86_400_000).toISOString(),
        expiresAt: new Date(fixedNowMs + 30 * 86_400_000).toISOString()
      }
    });

    const tokens: Record<string, WorkerDecodedAuthUser> = {
      tok_pro: { uid: PRO_UID, email: 'pro@test.com', emailVerified: true, name: 'Pro Student' },
      tok_free: { uid: FREE_UID, email: 'free@test.com', emailVerified: true, name: 'Free Student' }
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
      rateLimitOverrides: {
        globalMax: 1000,
        routeMax: { practice_check: 100 }
      },
      tokenVerifier: async token => {
        if (!tokens[token]) throw new Error('Invalid token');
        return tokens[token];
      }
    });

    const sessRes = await handler(
      new Request('https://api.example.com/api/auth/session', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_pro', 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'All7WorkerTest' })
      }),
      env
    );
    const { sessionId } = (await sessRes.json()) as { sessionId: string };

    const freeSessRes = await handler(
      new Request('https://api.example.com/api/auth/session', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_free', 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'FreeWorkerTest' })
      }),
      env
    );
    const { sessionId: freeSessionId } = (await freeSessRes.json()) as { sessionId: string };

    const expectedFirstIds: Record<string, string> = {
      sub_cpc: 'q_bank_0001',
      sub_crpc: 'q_bank_0601',
      sub_penal: 'q_bank_1201',
      sub_evidence: 'q_bank_1801',
      sub_sra: 'q_bank_2251',
      sub_limitation: 'q_bank_2551',
      sub_bar_ethics: 'q_bank_2851'
    };

    const fullBankMap = new Map(fullBank.map(q => [q.id, q]));
    let clientQuestionsState: Question[] = [];

    for (const subject of INITIAL_SUBJECTS) {
      const listRes = await handler(
        new Request(
          `https://api.example.com/api/questions?subjectId=${encodeURIComponent(subject.id)}&limit=100&offset=0`,
          {
            headers: {
              Authorization: 'Bearer tok_pro',
              'X-Session-Id': sessionId
            }
          }
        ),
        env
      );
      assert.equal(listRes.status, 200, `Expected 200 loading ${subject.id}`);
      const listJson = (await listRes.json()) as { questions: Question[]; total: number };
      assert.ok(listJson.questions.length > 0, `${subject.id} must return questions`);

      clientQuestionsState = mergeSubjectQuestionPage(clientQuestionsState, listJson.questions, subject.id, {
        isOwner: false,
        isInitialPage: true
      });

      const practiceQuestions = clientQuestionsState.filter(q => q.subjectId === subject.id);
      const firstQ = practiceQuestions[0];
      const secondQ = practiceQuestions[1];

      assert.equal(firstQ.id, expectedFirstIds[subject.id], `First question mismatch for ${subject.id}`);
      assert.equal(LEGACY_UNBACKED_DEMO_IDS.has(firstQ.id), false);
      if (subject.id === 'sub_cpc') {
        assert.equal(firstQ.isDemoSample, true, 'Real DB demo question must retain isDemoSample=true');
      }

      // First question check MUST succeed (never 404 Question not found.)
      const authFirst = fullBankMap.get(firstQ.id)!;
      const checkFirstRes = await handler(
        new Request('https://api.example.com/api/practice/check', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer tok_pro',
            'X-Session-Id': sessionId,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            questionId: firstQ.id,
            selectedOption: authFirst.correctOptionIndex
          })
        }),
        env
      );
      assert.equal(checkFirstRes.status, 200, `First question check failed for ${subject.id} (${firstQ.id})`);
      const checkFirstJson = (await checkFirstRes.json()) as {
        success: boolean;
        questionId: string;
        isCorrect: boolean;
        correctOptionIndex: number;
      };
      assert.equal(checkFirstJson.success, true);
      assert.equal(checkFirstJson.questionId, firstQ.id);
      assert.equal(checkFirstJson.isCorrect, true);
      assert.equal(checkFirstJson.correctOptionIndex, authFirst.correctOptionIndex);

      // Subsequent question check MUST continue working
      const authSecond = fullBankMap.get(secondQ.id)!;
      const checkSecondRes = await handler(
        new Request('https://api.example.com/api/practice/check', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer tok_pro',
            'X-Session-Id': sessionId,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            questionId: secondQ.id,
            selectedOption: (authSecond.correctOptionIndex + 1) % 4
          })
        }),
        env
      );
      assert.equal(checkSecondRes.status, 200);
      const checkSecondJson = (await checkSecondRes.json()) as { isCorrect: boolean; correctOptionIndex: number };
      assert.equal(checkSecondJson.isCorrect, false);
      assert.equal(checkSecondJson.correctOptionIndex, authSecond.correctOptionIndex);
    }

    // Verify free user can check CPC permanently (200), while locked subject (sub_crpc) stays 403 even if flagged isDemoSample=true
    const cpcFreeCheck = await handler(
      new Request('https://api.example.com/api/practice/check', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok_free',
          'X-Session-Id': freeSessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          questionId: 'q_bank_0001',
          selectedOption: fullBankMap.get('q_bank_0001')!.correctOptionIndex
        })
      }),
      env
    );
    assert.equal(cpcFreeCheck.status, 200);

    const lockedCrpcId = expectedFirstIds['sub_crpc'];
    const lockedFreeCheck = await handler(
      new Request('https://api.example.com/api/practice/check', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok_free',
          'X-Session-Id': freeSessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          questionId: lockedCrpcId,
          selectedOption: fullBankMap.get(lockedCrpcId)!.correctOptionIndex
        })
      }),
      env
    );
    assert.equal(lockedFreeCheck.status, 403);
    assert.equal(((await lockedFreeCheck.json()) as { error: string }).error, 'SUBJECT_LOCKED_IN_FREE_TOUR');
  });

  test('3. Express parity: first question and subsequent questions load and check cleanly across all 7 subjects', async () => {
    const fullBank = loadQuestionBankFull();
    const fakeDb = new FakeAdminFirestore();
    const PRO_UID = 'pro_student_all7_exp';

    // Seed first 3 authoritative questions from each of the 7 subjects into Firestore collections
    const expectedFirstIds: Record<string, string> = {};
    for (const subject of INITIAL_SUBJECTS) {
      const subQuestions = fullBank
        .filter(q => q.subjectId === subject.id)
        .sort((a, b) => a.id.localeCompare(b.id))
        .slice(0, 3);
      assert.equal(subQuestions.length, 3);
      expectedFirstIds[subject.id] = subQuestions[0].id;

      // Insert in reverse order to also verify Express /api/questions sorts deterministically by ID
      for (const q of [...subQuestions].reverse()) {
        const { correctOptionIndex, explanationBn, explanationEn, legalReference, ...sanitized } = q;
        fakeDb.rawSet(`questions/${q.id}`, sanitized);
        fakeDb.rawSet(`questionKeys/${q.id}`, {
          correctOptionIndex,
          explanationBn: explanationBn || '',
          explanationEn: explanationEn || '',
          legalReference: legalReference || '',
          updatedAt: q.updatedAt || '2026-01-01T00:00:00.000Z'
        });
      }
    }

    fakeDb.rawSet('config/questionBankVersion', { version: 1, versionToken: 'exp_all7_v1' });
    fakeDb.rawSet(`subscriptions/${PRO_UID}`, {
      id: 'sub_exp_all7',
      userId: PRO_UID,
      packageId: 'pkg_monthly',
      status: 'active',
      startsAt: new Date(Date.now() - 86_400_000).toISOString(),
      expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString()
    });

    const { app } = createSanadPrepApp({
      firestoreDb: fakeDb as unknown as Firestore,
      isProduction: true,
      rateLimitOverrides: {
        globalMax: 1000,
        routeMax: { practice_check: 100 }
      },
      tokenVerifier: async token => {
        if (token !== 'tok_exp_pro') throw new Error('Invalid');
        return { uid: PRO_UID, email: 'proexp@test.com', emailVerified: true, name: 'Pro Exp' };
      }
    });

    const srv = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => srv.once('listening', resolve));
    const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

    try {
      const sRes = await fetch(`${baseUrl}/api/auth/session`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_exp_pro', 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'All7ExpTest' })
      });
      const { sessionId } = (await sRes.json()) as { sessionId: string };

      const fullMap = new Map(fullBank.map(q => [q.id, q]));

      for (const subject of INITIAL_SUBJECTS) {
        const qRes = await fetch(
          `${baseUrl}/api/questions?subjectId=${encodeURIComponent(subject.id)}&limit=100&offset=0`,
          {
            headers: {
              Authorization: 'Bearer tok_exp_pro',
              'X-Session-Id': sessionId
            }
          }
        );
        assert.equal(qRes.status, 200);
        const qJson = (await qRes.json()) as { questions: Question[] };
        assert.equal(qJson.questions[0].id, expectedFirstIds[subject.id]);

        const firstCheck = await fetch(`${baseUrl}/api/practice/check`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer tok_exp_pro',
            'X-Session-Id': sessionId,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            questionId: qJson.questions[0].id,
            selectedOption: fullMap.get(qJson.questions[0].id)!.correctOptionIndex
          })
        });
        assert.equal(firstCheck.status, 200);
        const firstCheckJson = (await firstCheck.json()) as { success: boolean; isCorrect: boolean };
        assert.equal(firstCheckJson.success, true);
        assert.equal(firstCheckJson.isCorrect, true);

        const secondCheck = await fetch(`${baseUrl}/api/practice/check`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer tok_exp_pro',
            'X-Session-Id': sessionId,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            questionId: qJson.questions[1].id,
            selectedOption: fullMap.get(qJson.questions[1].id)!.correctOptionIndex
          })
        });
        assert.equal(secondCheck.status, 200);
      }
    } finally {
      await new Promise<void>(resolve => srv.close(() => resolve()));
    }
  });
});
