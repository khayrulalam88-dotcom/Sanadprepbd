import test, { describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { createSanadPrepApp, type DecodedAuthUser as ExpressDecodedUser } from '../server.ts';
import { createMemoryMirror, clearRateLimitBucketsForTests } from '../server/services/firestoreBackend.ts';
import { QUESTIONS_PER_PAGE, paginateQuestions } from '../src/lib/questionPagination.ts';
import { executeSafeServiceWorkerUpdate } from '../src/lib/pwaHelpers.ts';
import { getQuestionsForExam } from '../src/utils/modelTestGenerator.ts';
import type { Exam, Question, ServerQuestion } from '../src/types/index.ts';
import { clearFirebaseJwksCacheForTests } from '../worker/firebaseAuth.ts';
import { decodeDocumentFields, encodeDocumentFields } from '../worker/firestoreRest.ts';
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
  const migDir = path.resolve(process.cwd(), 'worker/migrations');
  const files = fs
    .readdirSync(migDir)
    .filter(f => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));
  for (const f of files) {
    await db.exec(fs.readFileSync(path.join(migDir, f), 'utf-8'));
  }
  return db;
}

class InMemoryFirestoreRestStub {
  private readonly cols = new Map<string, Map<string, Record<string, unknown>>>();
  public readLog: Array<{ method: string; collection: string; docId?: string }> = [];

  setDoc(col: string, id: string, data: Record<string, unknown>): void {
    let colMap = this.cols.get(col);
    if (!colMap) {
      colMap = new Map();
      this.cols.set(col, colMap);
    }
    colMap.set(id, cloneValue(data));
  }

  getDoc(col: string, id: string): Record<string, unknown> | undefined {
    return this.cols.get(col)?.get(id);
  }

  deleteDoc(col: string, id: string): void {
    this.cols.get(col)?.delete(id);
  }

  private getCol(col: string): Map<string, Record<string, unknown>> {
    let colMap = this.cols.get(col);
    if (!colMap) {
      colMap = new Map();
      this.cols.set(col, colMap);
    }
    return colMap;
  }

  private toFsDoc(col: string, id: string, data: Record<string, unknown>) {
    return {
      name: `projects/${EXPECTED_FIREBASE_PROJECT_ID}/databases/${EXPECTED_FIREBASE_DATABASE_ID}/documents/${col}/${id}`,
      fields: encodeDocumentFields(data),
      createTime: '2026-01-01T00:00:00.000Z',
      updateTime: '2026-01-01T00:00:00.000Z'
    };
  }

  stubFetch: typeof fetch = async (input, init) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(urlStr);
    const method = (init?.method || 'GET').toUpperCase();
    const prefix = `/v1/projects/${EXPECTED_FIREBASE_PROJECT_ID}/databases/${EXPECTED_FIREBASE_DATABASE_ID}/documents`;

    if (url.pathname === `${prefix}:commit` && method === 'POST') {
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
          const decoded = decodeDocumentFields(w.update.fields as Record<string, any>) as Record<string, unknown>;
          if (w.updateMask?.fieldPaths?.length) {
            const existing = { ...(this.getCol(col).get(docId) || {}) };
            for (const fp of w.updateMask.fieldPaths) {
              if (fp in decoded) existing[fp] = decoded[fp];
            }
            this.getCol(col).set(docId, existing);
          } else {
            this.getCol(col).set(docId, decoded);
          }
        } else if (w.delete) {
          const rel = w.delete.split('/documents/')[1];
          const [col, ...rest] = rel.split('/');
          const docId = rest.join('/');
          this.getCol(col).delete(docId);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (url.pathname === `${prefix}:batchGet` && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}')) as { documents?: string[] };
      const results = (body.documents || []).map(docPath => {
        const rel = docPath.split('/documents/')[1];
        const [col, ...rest] = rel.split('/');
        const docId = rest.join('/');
        const found = this.getCol(col).get(docId);
        return found ? { found: this.toFsDoc(col, docId, found) } : { missing: docPath };
      });
      return new Response(JSON.stringify(results), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (url.pathname === `${prefix}:runQuery` && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}')) as {
        structuredQuery?: {
          from?: Array<{ collectionId: string }>;
          where?: {
            fieldFilter?: { field: { fieldPath: string }; op: string; value: Record<string, unknown> };
            compositeFilter?: {
              filters: Array<{
                fieldFilter: { field: { fieldPath: string }; op: string; value: Record<string, unknown> };
              }>;
            };
          };
          limit?: number;
        };
      };
      const colName = body.structuredQuery?.from?.[0]?.collectionId || '';
      let docs = Array.from(this.getCol(colName).entries()).map(([id, data]) => ({ id, data }));

      const applyFilter = (f: { field: { fieldPath: string }; op: string; value: Record<string, unknown> }) => {
        const decodedVal = decodeDocumentFields({ v: f.value } as Record<string, any>).v;
        docs = docs.filter(({ data }) => {
          const cur = data[f.field.fieldPath];
          if (f.op === 'EQUAL') return cur === decodedVal;
          return true;
        });
      };

      const where = body.structuredQuery?.where;
      if (where?.fieldFilter) applyFilter(where.fieldFilter);
      if (where?.compositeFilter?.filters) {
        for (const sub of where.compositeFilter.filters) {
          if (sub.fieldFilter) applyFilter(sub.fieldFilter);
        }
      }

      if (body.structuredQuery?.limit) {
        docs = docs.slice(0, body.structuredQuery.limit);
      }
      const payload =
        docs.length > 0
          ? docs.map(d => ({ document: this.toFsDoc(colName, d.id, d.data) }))
          : [{ readTime: '2026-01-01T00:00:00.000Z' }];
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const rel = url.pathname.slice(prefix.length + 1);
    const parts = rel.split('/').filter(Boolean);
    if (parts.length === 1 && method === 'GET') {
      const col = parts[0];
      this.readLog.push({ method: 'LIST', collection: col });
      const documents = Array.from(this.getCol(col).entries()).map(([id, d]) => this.toFsDoc(col, id, d));
      return new Response(JSON.stringify({ documents }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (parts.length >= 2) {
      const col = parts[0];
      const docId = parts.slice(1).join('/');
      if (method === 'GET') {
        this.readLog.push({ method: 'GET', collection: col, docId });
        const found = this.getCol(col).get(docId);
        if (!found) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(this.toFsDoc(col, docId, found)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (method === 'PATCH') {
        const body = JSON.parse(String(init?.body || '{}')) as { fields?: Record<string, unknown> };
        const decoded = decodeDocumentFields((body.fields || {}) as Record<string, any>) as Record<string, unknown>;
        this.getCol(col).set(docId, decoded);
        return new Response(JSON.stringify(this.toFsDoc(col, docId, decoded)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (method === 'DELETE') {
        this.getCol(col).delete(docId);
        return new Response(JSON.stringify({}), { status: 200 });
      }
    }

    return new Response(JSON.stringify({ error: 'Unhandled stub route' }), { status: 404 });
  };
}

const TOKENS: Record<string, WorkerDecodedAuthUser> = {
  'tok-owner': {
    uid: OWNER_ADMIN_UID,
    email: OWNER_ADMIN_EMAIL,
    emailVerified: true,
    signInProvider: 'google.com',
    name: 'Owner Admin'
  },
  'tok-monthly': {
    uid: 'stu_monthly',
    email: 'monthly@student.bd',
    emailVerified: true,
    signInProvider: 'password',
    name: 'Monthly Student'
  }
};

function makeGeneralQuestion(id: string, subjectId: string, questionBn: string, correctIdx = 1): ServerQuestion {
  return {
    id,
    subjectId,
    topicId: 'Section 9',
    questionBn,
    questionEn: questionBn,
    optionsBn: ['ক', 'খ', 'গ', 'ঘ'],
    optionsEn: ['A', 'B', 'C', 'D'],
    correctOptionIndex: correctIdx,
    explanationBn: `ব্যাখ্যা ${id}`,
    explanationEn: `Explanation ${id}`,
    legalReference: 'CPC Section 9',
    difficulty: 'medium',
    status: 'published',
    isDemoSample: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z'
  };
}

describe('Sanad Prep BD — Phases 2–5 Unified Fixes Regression Suite', () => {
  beforeEach(() => {
    clearFirebaseJwksCacheForTests();
    clearRateLimitBucketsForTests();
  });

  test('Phase 2: 25-per-page pagination, strict Owner-only cache sync on Favourites/Practice, and General + PYQ favourites', async () => {
    assert.equal(QUESTIONS_PER_PAGE, 25);
    const sample52 = Array.from({ length: 52 }, (_, i) => ({ id: `q_${i}` }));
    const p1 = paginateQuestions(sample52, 0, QUESTIONS_PER_PAGE);
    assert.equal(p1.items.length, 25);
    assert.equal(p1.totalPages, 3);
    const p3 = paginateQuestions(sample52, 2, QUESTIONS_PER_PAGE);
    assert.equal(p3.items.length, 2);

    const db = await createMigratedD1();
    const fsStub = new InMemoryFirestoreRestStub();
    const fixedNow = Date.UTC(2026, 11, 5, 10, 0, 0);
    const futureExp = new Date(fixedNow + 86_400_000 * 30).toISOString();

    fsStub.setDoc('users', OWNER_ADMIN_UID, {
      uid: OWNER_ADMIN_UID,
      email: OWNER_ADMIN_EMAIL,
      role: 'admin',
      name: 'Owner Admin'
    });
    fsStub.setDoc('users', 'stu_monthly', {
      uid: 'stu_monthly',
      email: 'monthly@student.bd',
      role: 'student',
      name: 'Monthly Student',
      subscriptionStatus: 'pro',
      activePackageId: 'pkg_monthly'
    });
    fsStub.setDoc('subscriptions', 'sub_m1', {
      userId: 'stu_monthly',
      packageId: 'pkg_monthly',
      status: 'active',
      expiresAt: futureExp
    });

    const g1 = makeGeneralQuestion('q_gen_cold_1', 'sub_cpc', 'দেওয়ানী কার্যবিধির ৯ ধারা অনুযায়ী দেওয়ানী মোকদ্দমা কী?', 1);
    fsStub.setDoc('questions', g1.id, { ...g1, correctOptionIndex: undefined });
    fsStub.setDoc('questionKeys', g1.id, {
      correctOptionIndex: 1,
      explanationBn: g1.explanationBn,
      explanationEn: g1.explanationEn
    });

    fsStub.setDoc('previousYearQuestions', 'pyq_2022_1', {
      id: 'pyq_2022_1',
      examYear: 2022,
      subjectId: 'sub_penal',
      questionBn: 'দণ্ডবিধির ৩০২ ধারায় হত্যার সর্বোচ্চ শাস্তি কী?',
      questionEn: 'What is max punishment under Section 302?',
      optionsBn: ['জরিমানা', 'মৃত্যুদণ্ড', '৭ বছর', '১৪ বছর'],
      optionsEn: ['Fine', 'Death', '7y', '14y'],
      legalReference: 'Bar Council Exam 2022',
      difficulty: 'easy',
      status: 'published',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z'
    });
    fsStub.setDoc('previousYearQuestionKeys', 'pyq_2022_1', {
      correctOptionIndex: 1,
      explanationBn: 'মৃত্যুদণ্ড বা যাবজ্জীবন।',
      explanationEn: 'Death or life imprisonment.'
    });

    const worker = createWorkerHandler({
      fetchImpl: fsStub.stubFetch,
      tokenVerifier: async t => TOKENS[t],
      nowMsFn: () => fixedNow
    });
    const env: WorkerEnv = { DB: db, ENVIRONMENT: 'test', FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID };

    const sessRes = await worker(
      new Request('https://sanadprep.test/api/auth/session', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-monthly', 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'MobileChrome' })
      }),
      env
    );
    const sid = ((await sessRes.json()) as { session: { sessionId: string } }).session.sessionId;

    // 1. Cold D1 student requests MUST NOT trigger Owner-only Firestore question/PYQ sync
    fsStub.readLog = [];
    const coldFavGetRes = await worker(
      new Request('https://sanadprep.test/api/favourites', {
        method: 'GET',
        headers: { Authorization: 'Bearer tok-monthly', 'x-session-id': sid }
      }),
      env
    );
    assert.equal(coldFavGetRes.status, 200);
    assert.equal(
      fsStub.readLog.some(
        r =>
          r.collection === 'questions' ||
          r.collection === 'questionKeys' ||
          r.collection === 'previousYearQuestions' ||
          r.collection === 'previousYearQuestionKeys' ||
          (r.collection === 'config' && r.docId === 'questionBankVersion')
      ),
      false,
      'Non-owner GET /api/favourites must NEVER trigger Owner-only Firestore reads or sync'
    );

    const coldQueueRes = await worker(
      new Request('https://sanadprep.test/api/practice/queue?subjectId=sub_cpc', {
        method: 'GET',
        headers: { Authorization: 'Bearer tok-monthly', 'x-session-id': sid }
      }),
      env
    );
    assert.equal(coldQueueRes.status, 200);
    const coldQueueJson = (await coldQueueRes.json()) as { questions: Question[] };
    assert.equal(coldQueueJson.questions.length, 0);

    const coldPracticeRes = await worker(
      new Request('https://sanadprep.test/api/practice/questions?subjectId=sub_cpc', {
        method: 'GET',
        headers: { Authorization: 'Bearer tok-monthly', 'x-session-id': sid }
      }),
      env
    );
    assert.equal(coldPracticeRes.status, 503);
    assert.equal(
      ((await coldPracticeRes.json()) as { error: string }).error,
      'QUESTION_CACHE_WARMING_REQUIRED'
    );
    assert.equal(
      fsStub.readLog.some(
        r =>
          r.collection === 'questions' ||
          r.collection === 'questionKeys' ||
          r.collection === 'previousYearQuestions' ||
          r.collection === 'previousYearQuestionKeys'
      ),
      false,
      'Non-owner cold practice requests must NEVER scan Owner-only Firestore collections'
    );

    // 2. Owner GET /api/favourites runs both ensureSanitizedQuestionsSyncedD1 and ensurePreviousYearBankSyncedD1 inside if (isOwner)
    const ownerSessRes = await worker(
      new Request('https://sanadprep.test/api/auth/session', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'OwnerDesktop' })
      }),
      env
    );
    const ownerSid = ((await ownerSessRes.json()) as { session: { sessionId: string } }).session.sessionId;
    const ownerFavRes = await worker(
      new Request('https://sanadprep.test/api/favourites', {
        method: 'GET',
        headers: { Authorization: 'Bearer tok-owner', 'x-session-id': ownerSid }
      }),
      env
    );
    assert.equal(ownerFavRes.status, 200);

    // Also run full unified sync so D1 holds authoritative keys for both General & PYQ
    const syncRes = await worker(
      new Request('https://sanadprep.test/api/admin/question-bank/unified/sync-cache', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-owner' }
      }),
      env
    );
    assert.equal(syncRes.status, 200);

    // 3. Once Owner has synced D1, student Practice Queue & General + PYQ Favourites work with ZERO Owner-collection Firestore reads
    fsStub.readLog = [];
    const qRes = await worker(
      new Request('https://sanadprep.test/api/practice/queue?subjectId=sub_cpc', {
        method: 'GET',
        headers: { Authorization: 'Bearer tok-monthly', 'x-session-id': sid }
      }),
      env
    );
    assert.equal(qRes.status, 200);
    const qJson = (await qRes.json()) as { questions: Question[] };
    assert.equal(qJson.questions.length, 1);
    assert.equal(qJson.questions[0].id, g1.id);

    // Save BOTH General AND PYQ questions into Favourites cleanly from warmed D1
    const favGenRes = await worker(
      new Request('https://sanadprep.test/api/favourites', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-monthly', 'x-session-id': sid, 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId: g1.id, bankType: 'general' })
      }),
      env
    );
    assert.equal(favGenRes.status, 200);

    const favPyqRes = await worker(
      new Request('https://sanadprep.test/api/favourites', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-monthly', 'x-session-id': sid, 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId: 'pyq_2022_1', bankType: 'previous_year' })
      }),
      env
    );
    assert.equal(favPyqRes.status, 200);

    const favListRes = await worker(
      new Request('https://sanadprep.test/api/favourites', {
        method: 'GET',
        headers: { Authorization: 'Bearer tok-monthly', 'x-session-id': sid }
      }),
      env
    );
    assert.equal(favListRes.status, 200);
    const favList = (await favListRes.json()) as { favourites: Array<{ questionId: string; bankType?: string }> };
    assert.equal(favList.favourites.length, 2);
    assert.ok(favList.favourites.some(f => f.questionId === g1.id));
    assert.ok(favList.favourites.some(f => f.questionId === 'pyq_2022_1'));
    assert.equal(
      fsStub.readLog.some(
        r =>
          r.collection === 'questions' ||
          r.collection === 'questionKeys' ||
          r.collection === 'previousYearQuestions' ||
          r.collection === 'previousYearQuestionKeys'
      ),
      false,
      'Warmed student practice/favourites paths must never read Owner-only Firestore collections'
    );
  });

  test('Phases 3 & 4 (Worker): Unified QB filtering, Model Test deduplication, split random counts, and immutable snapshot grading', async () => {
    const db = await createMigratedD1();
    const fsStub = new InMemoryFirestoreRestStub();
    const fixedNow = Date.UTC(2026, 11, 5, 12, 0, 0);
    const futureExp = new Date(fixedNow + 86_400_000 * 30).toISOString();

    fsStub.setDoc('users', OWNER_ADMIN_UID, { uid: OWNER_ADMIN_UID, email: OWNER_ADMIN_EMAIL, role: 'admin', name: 'Owner' });
    fsStub.setDoc('users', 'stu_monthly', { uid: 'stu_monthly', email: 'monthly@student.bd', role: 'student', name: 'Monthly', subscriptionStatus: 'pro', activePackageId: 'pkg_monthly' });
    fsStub.setDoc('subscriptions', 'sub_m1', { userId: 'stu_monthly', packageId: 'pkg_monthly', status: 'active', expiresAt: futureExp });

    const duplicateStem = 'দেওয়ানী কার্যবিধির ১১৫ ধারায় রিভিশন ক্ষমতা কোন আদালতের রয়েছে?';
    const g1 = makeGeneralQuestion('q_gen_1', 'sub_cpc', duplicateStem, 1);
    const g2 = makeGeneralQuestion('q_gen_2', 'sub_crpc', 'ফৌজদারী কার্যবিধির ৫৬১এ ধারায় অন্তর্নিহিত ক্ষমতা কার?', 2);
    for (const g of [g1, g2]) {
      fsStub.setDoc('questions', g.id, { ...g, correctOptionIndex: undefined });
      fsStub.setDoc('questionKeys', g.id, {
        correctOptionIndex: g.correctOptionIndex,
        explanationBn: g.explanationBn,
        explanationEn: g.explanationEn
      });
    }

    // PYQ 2022 duplicate stem of g1 + PYQ 2027 future year unique question
    fsStub.setDoc('previousYearQuestions', 'pyq_dup_2022', {
      id: 'pyq_dup_2022',
      examYear: 2022,
      subjectId: 'sub_cpc',
      questionBn: duplicateStem,
      questionEn: duplicateStem,
      optionsBn: ['ক', 'খ', 'গ', 'ঘ'],
      optionsEn: ['A', 'B', 'C', 'D'],
      legalReference: 'Bar Council Exam 2022',
      difficulty: 'medium',
      status: 'published',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z'
    });
    fsStub.setDoc('previousYearQuestionKeys', 'pyq_dup_2022', {
      correctOptionIndex: 1,
      explanationBn: 'ব্যাখ্যা PYQ',
      explanationEn: 'Explanation PYQ'
    });

    fsStub.setDoc('previousYearQuestions', 'pyq_2027_1', {
      id: 'pyq_2027_1',
      examYear: 2027,
      subjectId: 'sub_sra',
      questionBn: 'সুনির্দিষ্ট প্রতিকার আইনের ৪২ ধারায় ঘোষণামূলক ডিক্রি কখন দেওয়া হয়?',
      questionEn: 'When is declaratory decree granted under Sec 42 SRA?',
      optionsBn: ['সবসময়', 'আইনগত অধিকার অস্বীকার হলে', 'কখনো না', 'শুধু চুক্তিতে'],
      optionsEn: ['Always', 'When legal right denied', 'Never', 'Contract only'],
      legalReference: 'Bar Council Exam 2027',
      difficulty: 'hard',
      status: 'published',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z'
    });
    fsStub.setDoc('previousYearQuestionKeys', 'pyq_2027_1', {
      correctOptionIndex: 1,
      explanationBn: '৪২ ধারা অনুযায়ী।',
      explanationEn: 'Under Section 42.'
    });

    const worker = createWorkerHandler({
      fetchImpl: fsStub.stubFetch,
      tokenVerifier: async t => TOKENS[t],
      nowMsFn: () => fixedNow
    });
    const env: WorkerEnv = { DB: db, ENVIRONMENT: 'test', FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID };

    // Non-owner blocked with 403
    const deniedRes = await worker(
      new Request('https://sanadprep.test/api/admin/question-bank/unified', {
        headers: { Authorization: 'Bearer tok-monthly' }
      }),
      env
    );
    assert.equal(deniedRes.status, 403);

    // Unified query returns combined banks + counts + 2027 future year support
    const unifiedRes = await worker(
      new Request('https://sanadprep.test/api/admin/question-bank/unified?source=all', {
        headers: { Authorization: 'Bearer tok-owner' }
      }),
      env
    );
    assert.equal(unifiedRes.status, 200);
    const unifiedJson = (await unifiedRes.json()) as {
      total: number;
      generalTotal: number;
      previousYearTotal: number;
      yearsAvailable: number[];
      questions: Array<{ id: string; bankType: string; examYear?: number }>;
    };
    assert.equal(unifiedJson.generalTotal, 2);
    assert.equal(unifiedJson.previousYearTotal, 2);
    assert.equal(unifiedJson.total, 4);
    assert.ok(unifiedJson.yearsAvailable.includes(2027));

    // Create Combined Model Test with filtered mode -> deduplicates identical stem across General & PYQ (4 -> 3)
    const mtRes = await worker(
      new Request('https://sanadprep.test/api/admin/model-tests/unified', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          titleBn: 'সমন্বিত মডেল টেস্ট ২০২৭',
          titleEn: 'Unified Model Test 2027',
          durationMinutes: 60,
          negativeMarkRatio: 0.25,
          isPaid: false,
          isActive: true,
          questionSourceMode: 'combined',
          selectionMode: 'filtered'
        })
      }),
      env
    );
    assert.equal(mtRes.status, 200);
    const mtJson = (await mtRes.json()) as { exam: Exam; selectedCount: number };
    assert.equal(mtJson.exam.questionSource, 'unified_snapshot');
    assert.equal(mtJson.selectedCount, 3, 'Duplicate question across General & PYQ must be deduplicated');

    // Edit & delete source questions -> immutable snapshot exam remains completely unaffected!
    fsStub.deleteDoc('questions', g2.id);
    fsStub.deleteDoc('questionKeys', g2.id);
    fsStub.deleteDoc('previousYearQuestions', 'pyq_2027_1');
    fsStub.deleteDoc('previousYearQuestionKeys', 'pyq_2027_1');

    const sessRes = await worker(
      new Request('https://sanadprep.test/api/auth/session', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-monthly', 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'Desktop' })
      }),
      env
    );
    const sid = ((await sessRes.json()) as { session: { sessionId: string } }).session.sessionId;

    const startRes = await worker(
      new Request('https://sanadprep.test/api/exams/start', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-monthly',
          'x-session-id': sid,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ examId: mtJson.exam.id })
      }),
      env
    );
    assert.equal(startRes.status, 200);
    const startJson = (await startRes.json()) as {
      attempt: { id: string };
      questions: Array<Record<string, unknown>>;
    };
    assert.equal(startJson.questions.length, 3);
    for (const q of startJson.questions) {
      assert.equal('correctOptionIndex' in q, false, 'Pre-submit questions must NOT leak correctOptionIndex');
      assert.equal('explanationBn' in q, false, 'Pre-submit questions must NOT leak explanations');
    }

    const submitRes = await worker(
      new Request('https://sanadprep.test/api/exams/submit', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-monthly',
          'x-session-id': sid,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          attemptId: startJson.attempt.id,
          answers: {
            [g1.id]: 1,
            [g2.id]: 2,
            pyq_2027_1: 1
          }
        })
      }),
      env
    );
    assert.equal(submitRes.status, 200);
    const submitJson = (await submitRes.json()) as {
      result: { correctAnswersCount: number; finalScore: number };
    };
    assert.equal(submitJson.result.correctAnswersCount, 3);
    assert.equal(submitJson.result.finalScore, 3);
  });

  test('Phase 4: getQuestionsForExam prioritizes explicit questionIds over subject_test fallback & Express snapshot parity', async () => {
    const allPool: Question[] = [
      makeGeneralQuestion('q_cpc_a', 'sub_cpc', 'CPC A', 0),
      makeGeneralQuestion('q_cpc_b', 'sub_cpc', 'CPC B', 1),
      makeGeneralQuestion('q_sra_a', 'sub_sra', 'SRA A', 2)
    ];
    const curatedSubjectExam: Exam = {
      id: 'exam_curated_sub',
      titleBn: 'কিউরেটেড টেস্ট',
      titleEn: 'Curated Subject Test',
      descriptionBn: 'টেস্ট',
      descriptionEn: 'Test',
      type: 'subject_test',
      subjectId: 'sub_cpc',
      durationMinutes: 20,
      totalMarks: 2,
      positiveMarkRatio: 1,
      negativeMarkRatio: 0.25,
      passThresholdPercentage: 50,
      questionIds: ['q_cpc_b', 'q_sra_a'],
      isPaid: false,
      isActive: true,
      published: true,
      releaseExplanationsImmediately: true,
      createdAt: '2026-12-01T00:00:00.000Z'
    };
    const resolved = getQuestionsForExam(curatedSubjectExam, allPool);
    assert.deepEqual(
      resolved.map(q => q.id),
      ['q_cpc_b', 'q_sra_a']
    );

    // Express memory-mirror parity test for Unified QB + Unified Model Test + Snapshot Exam Start & Submit
    const mirror = createMemoryMirror();
    mirror.questions = [makeGeneralQuestion('exp_g1', 'sub_cpc', 'Express General Q1', 1)];
    mirror.previousYearQuestions = [
      {
        id: 'exp_pyq1',
        examYear: 2024,
        subjectId: 'sub_crpc',
        questionBn: 'Express PYQ Q1',
        questionEn: 'Express PYQ Q1',
        optionsBn: ['ক', 'খ', 'গ', 'ঘ'],
        optionsEn: ['A', 'B', 'C', 'D'],
        correctOptionIndex: 2,
        explanationBn: 'ব্যাখ্যা Express PYQ',
        explanationEn: 'Exp PYQ',
        legalReference: 'Bar Council Exam 2024',
        difficulty: 'medium',
        status: 'published',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z'
      }
    ];
    mirror.users[OWNER_ADMIN_UID] = {
      uid: OWNER_ADMIN_UID,
      name: 'Owner',
      email: OWNER_ADMIN_EMAIL,
      phone: '',
      role: 'admin',
      subscriptionStatus: 'pro',
      createdAt: '2026-12-01T00:00:00.000Z'
    };
    mirror.users['stu_1'] = {
      uid: 'stu_1',
      name: 'Student One',
      email: 'stu1@example.com',
      phone: '',
      role: 'student',
      subscriptionStatus: 'pro',
      activePackageId: 'pkg_monthly',
      createdAt: '2026-12-01T00:00:00.000Z'
    };
    mirror.subscriptions.push({
      id: 'sub_unified_stu1',
      userId: 'stu_1',
      studentName: 'Student One',
      studentPhone: '',
      packageId: 'pkg_monthly',
      packageNameBn: 'মান্থলি',
      packageNameEn: 'Monthly Pass',
      pricePaid: 300,
      paymentRequestId: 'pr_u_1',
      paymentMethod: 'bKash',
      transactionId: 'TXU1',
      activatedAt: new Date(Date.now() - 86_400_000).toISOString(),
      expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      validityType: 'days',
      status: 'active',
      createdAt: '2026-12-01T00:00:00.000Z'
    });

    const expressUsers: Record<string, ExpressDecodedUser> = {
      owner: { uid: OWNER_ADMIN_UID, email: OWNER_ADMIN_EMAIL, emailVerified: true, signInProvider: 'google.com', name: 'Owner' },
      stu: { uid: 'stu_1', email: 'stu1@example.com', emailVerified: true, signInProvider: 'password', name: 'Student One' }
    };
    const { app } = createSanadPrepApp({
      mirror,
      disableFirestoreWrites: true,
      isProduction: false,
      tokenVerifier: async tok => expressUsers[tok]
    });
    const server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      const uRes = await fetch(`${base}/api/admin/question-bank/unified`, {
        headers: { Authorization: 'Bearer owner' }
      });
      assert.equal(uRes.status, 200);
      const uJson = (await uRes.json()) as { total: number; generalTotal: number; previousYearTotal: number };
      assert.equal(uJson.generalTotal, 1);
      assert.equal(uJson.previousYearTotal, 1);
      assert.equal(uJson.total, 2);

      const cRes = await fetch(`${base}/api/admin/model-tests/unified`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          titleBn: 'এক্সপ্রেস সমন্বিত টেস্ট',
          titleEn: 'Express Unified Test',
          durationMinutes: 30,
          isPaid: false,
          isActive: true,
          questionSourceMode: 'combined',
          selectionMode: 'filtered'
        })
      });
      assert.equal(cRes.status, 200);
      const cJson = (await cRes.json()) as { exam: Exam; selectedCount: number };
      assert.equal(cJson.selectedCount, 2);
      assert.equal(cJson.exam.isPaid, true);
      assert.equal(cJson.exam.questionSource, 'unified_snapshot');

      const sessRes = await fetch(`${base}/api/auth/session`, {
        method: 'POST',
        headers: { Authorization: 'Bearer stu', 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'ExpressClient' })
      });
      const sid = ((await sessRes.json()) as { session: { sessionId: string } }).session.sessionId;

      const sRes = await fetch(`${base}/api/exams/start`, {
        method: 'POST',
        headers: { Authorization: 'Bearer stu', 'x-session-id': sid, 'Content-Type': 'application/json' },
        body: JSON.stringify({ examId: cJson.exam.id })
      });
      assert.equal(sRes.status, 200);
      const sJson = (await sRes.json()) as { attempt: { id: string }; questions: Question[] };
      assert.equal(sJson.questions.length, 2);

      const subRes = await fetch(`${base}/api/exams/submit`, {
        method: 'POST',
        headers: { Authorization: 'Bearer stu', 'x-session-id': sid, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          attemptId: sJson.attempt.id,
          answers: { exp_g1: 1, exp_pyq1: 2 }
        })
      });
      assert.equal(subRes.status, 200);
      const subJson = (await subRes.json()) as { result: { finalScore: number; correctAnswersCount: number } };
      assert.equal(subJson.result.correctAnswersCount, 2);
      assert.equal(subJson.result.finalScore, 2);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  test('Phase 5: PWA safe update sends SKIP_WAITING without pre-purging precache, guards mid-exam/offline, and Vite devOptions respects DISABLE_HMR', async () => {
    const posted: unknown[] = [];
    let reloadCount = 0;
    let scheduledCb: (() => void) | null = null;

    // 1. Mid-exam blocks update cleanly
    const inExam = await executeSafeServiceWorkerUpdate({
      activeAttemptStatus: 'in_progress',
      isOffline: false,
      registration: { waiting: { postMessage: m => posted.push(m) } },
      hasTriggeredReload: () => reloadCount > 0,
      triggerReload: () => { reloadCount++; }
    });
    assert.equal(inExam.started, false);
    assert.equal(inExam.reason, 'exam_in_progress');
    assert.equal(posted.length, 0);

    // 2. Offline blocks update cleanly
    const offline = await executeSafeServiceWorkerUpdate({
      activeAttemptStatus: null,
      isOffline: true,
      registration: { waiting: { postMessage: m => posted.push(m) } },
      hasTriggeredReload: () => reloadCount > 0,
      triggerReload: () => { reloadCount++; }
    });
    assert.equal(offline.started, false);
    assert.equal(offline.reason, 'offline');
    assert.equal(posted.length, 0);

    // 3. Online idle sends SKIP_WAITING and triggers fallback reload once
    const ok = await executeSafeServiceWorkerUpdate({
      activeAttemptStatus: 'submitted',
      isOffline: false,
      registration: { waiting: { postMessage: m => posted.push(m) } },
      updateSW: async () => undefined,
      hasTriggeredReload: () => reloadCount > 0,
      triggerReload: () => { reloadCount++; },
      scheduleTimer: cb => {
        scheduledCb = cb;
        return setTimeout(() => undefined, 0);
      }
    });
    assert.equal(ok.started, true);
    assert.deepEqual(posted, [{ type: 'SKIP_WAITING' }]);
    assert.ok(scheduledCb);
    (scheduledCb as () => void)();
    assert.equal(reloadCount, 1);

    // Check hook & Vite config guards
    const hookSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/hooks/usePWAUpdate.ts'), 'utf-8');
    assert.equal(hookSrc.includes('clearStaleStaticCachesOnly'), false, 'usePWAUpdate must NOT purge precache before SKIP_WAITING');
    const viteSrc = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf-8');
    assert.ok(viteSrc.includes("enabled: process.env.DISABLE_HMR !== 'true'"));
  });
});
