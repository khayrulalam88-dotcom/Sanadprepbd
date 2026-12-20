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
  invalidateQuestionBankCache
} from '../server/services/firestoreBackend.ts';
import { DESIGNATED_MODEL_TEST_IDS } from '../src/types/index.ts';
import { INITIAL_EXAMS } from '../src/data/initialExams.ts';
import {
  getDesignatedFixedModelTests,
  isDesignatedFixedModelTest
} from '../src/lib/fullMockSelection.ts';
import { QUESTIONS_PER_PAGE } from '../src/lib/questionPagination.ts';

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

async function createFullMigratedD1(): Promise<SqliteD1Adapter> {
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
    '0011_master_upgrade_model_tests_written_viva_trash.sql'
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

    throw new Error(`Unhandled Firestore stub request: ${method} ${url}`);
  };

  return { fetchImpl, setDoc, getCol };
}

// Express FakeFirestore helpers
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

class ExpressFakeDocSnapshot {
  constructor(
    public readonly id: string,
    public readonly ref: ExpressFakeDocRef,
    private readonly raw?: Record<string, unknown>
  ) {}
  get exists(): boolean {
    return this.raw !== undefined;
  }
  data(): Record<string, unknown> | undefined {
    return this.raw ? cloneValue(this.raw) : undefined;
  }
}

class ExpressFakeQuerySnapshot {
  constructor(public readonly docs: ExpressFakeDocSnapshot[]) {}
  get empty(): boolean {
    return this.docs.length === 0;
  }
  get size(): number {
    return this.docs.length;
  }
  forEach(cb: (doc: ExpressFakeDocSnapshot) => void): void {
    this.docs.forEach(cb);
  }
}

class ExpressFakeDocRef {
  constructor(
    private readonly fsDb: ExpressFakeFirestore,
    public readonly collectionName: string,
    public readonly id: string
  ) {}
  get path(): string {
    return `${this.collectionName}/${this.id}`;
  }
  async get(): Promise<ExpressFakeDocSnapshot> {
    await Promise.resolve();
    return new ExpressFakeDocSnapshot(this.id, this, this.fsDb.rawGet(this.path));
  }
  async set(data: Record<string, unknown>, opts?: { merge?: boolean }): Promise<void> {
    await Promise.resolve();
    this.fsDb.rawSet(this.path, data, opts?.merge);
  }
  async update(data: Record<string, unknown>): Promise<void> {
    await Promise.resolve();
    this.fsDb.rawSet(this.path, data, true);
  }
  async delete(): Promise<void> {
    await Promise.resolve();
    this.fsDb.rawDelete(this.path);
  }
}

class ExpressFakeQuery {
  constructor(
    private readonly fsDb: ExpressFakeFirestore,
    private readonly collectionName: string,
    private readonly filters: Array<{ field: string; op: string; value: unknown }> = [],
    private readonly limitCount?: number
  ) {}
  where(field: string, op: string, value: unknown): ExpressFakeQuery {
    return new ExpressFakeQuery(this.fsDb, this.collectionName, [...this.filters, { field, op, value }], this.limitCount);
  }
  limit(n: number): ExpressFakeQuery {
    return new ExpressFakeQuery(this.fsDb, this.collectionName, this.filters, n);
  }
  async get(): Promise<ExpressFakeQuerySnapshot> {
    await Promise.resolve();
    return this.fsDb.runQuerySync(this.collectionName, this.filters, this.limitCount);
  }
}

class ExpressFakeCollectionRef extends ExpressFakeQuery {
  private readonly _fsDb: ExpressFakeFirestore;
  constructor(fsDb: ExpressFakeFirestore, public readonly name: string) {
    super(fsDb, name);
    this._fsDb = fsDb;
  }
  doc(id?: string): ExpressFakeDocRef {
    return new ExpressFakeDocRef(this._fsDb, this.name, id || `auto_${Math.random().toString(36).slice(2, 10)}`);
  }
}

class ExpressFakeTransaction {
  private ops: Array<{ type: 'set' | 'create' | 'update' | 'delete'; path: string; data?: Record<string, unknown>; merge?: boolean }> = [];
  constructor(private readonly fsDb: ExpressFakeFirestore) {}
  async get(target: ExpressFakeDocRef | ExpressFakeQuery): Promise<unknown> {
    await Promise.resolve();
    if (target instanceof ExpressFakeDocRef) {
      return new ExpressFakeDocSnapshot(target.id, target, this.fsDb.rawGet(target.path));
    }
    return target.get();
  }
  set(ref: ExpressFakeDocRef, data: Record<string, unknown>, opts?: { merge?: boolean }): ExpressFakeTransaction {
    this.ops.push({ type: 'set', path: ref.path, data: cloneValue(data), merge: opts?.merge });
    return this;
  }
  create(ref: ExpressFakeDocRef, data: Record<string, unknown>): ExpressFakeTransaction {
    this.ops.push({ type: 'create', path: ref.path, data: cloneValue(data) });
    return this;
  }
  update(ref: ExpressFakeDocRef, data: Record<string, unknown>): ExpressFakeTransaction {
    this.ops.push({ type: 'update', path: ref.path, data: cloneValue(data) });
    return this;
  }
  delete(ref: ExpressFakeDocRef): ExpressFakeTransaction {
    this.ops.push({ type: 'delete', path: ref.path });
    return this;
  }
  commit(): void {
    for (const op of this.ops) {
      if (op.type === 'set') this.fsDb.rawSet(op.path, op.data || {}, op.merge);
      else if (op.type === 'create') this.fsDb.rawSet(op.path, op.data || {}, false);
      else if (op.type === 'update') this.fsDb.rawSet(op.path, op.data || {}, true);
      else if (op.type === 'delete') this.fsDb.rawDelete(op.path);
    }
  }
}

class ExpressFakeFirestore {
  public store = new Map<string, Record<string, unknown>>();
  public databaseId: string = EXPECTED_FIREBASE_DATABASE_ID;
  collection(name: string): ExpressFakeCollectionRef {
    return new ExpressFakeCollectionRef(this, name);
  }
  batch() {
    const ops: Array<{ type: 'set' | 'delete'; path: string; data?: Record<string, unknown>; merge?: boolean }> = [];
    const db = this;
    return {
      set(ref: ExpressFakeDocRef, data: Record<string, unknown>, opts?: { merge?: boolean }) {
        ops.push({ type: 'set', path: ref.path, data: cloneValue(data), merge: opts?.merge });
        return this;
      },
      delete(ref: ExpressFakeDocRef) {
        ops.push({ type: 'delete', path: ref.path });
        return this;
      },
      async commit() {
        for (const op of ops) {
          if (op.type === 'set') db.rawSet(op.path, op.data || {}, op.merge);
          else db.rawDelete(op.path);
        }
      }
    };
  }
  rawGet(docPath: string): Record<string, unknown> | undefined {
    const val = this.store.get(docPath);
    return val ? cloneValue(val) : undefined;
  }
  rawSet(docPath: string, data: Record<string, unknown>, merge = false): void {
    const existing = this.store.get(docPath);
    this.store.set(docPath, merge && existing ? { ...existing, ...cloneValue(data) } : cloneValue(data));
  }
  rawDelete(docPath: string): void {
    this.store.delete(docPath);
  }
  runQuerySync(
    collectionName: string,
    filters: Array<{ field: string; op: string; value: unknown }>,
    limitCount?: number
  ): ExpressFakeQuerySnapshot {
    const prefix = `${collectionName}/`;
    const matched: ExpressFakeDocSnapshot[] = [];
    for (const [docPath, data] of this.store.entries()) {
      if (!docPath.startsWith(prefix)) continue;
      const docId = docPath.slice(prefix.length);
      if (docId.includes('/')) continue;
      let ok = true;
      for (const f of filters) {
        if (f.field === '__name__' && f.op === 'in') {
          const arr = Array.isArray(f.value) ? f.value : [];
          if (!arr.includes(docId)) {
            ok = false;
            break;
          }
        } else if (f.op === '==') {
          if (data[f.field] !== f.value) {
            ok = false;
            break;
          }
        }
      }
      if (ok) {
        matched.push(new ExpressFakeDocSnapshot(docId, new ExpressFakeDocRef(this, collectionName, docId), data));
        if (limitCount !== undefined && matched.length >= limitCount) break;
      }
    }
    return new ExpressFakeQuerySnapshot(matched);
  }
  async runTransaction<T>(fn: (tx: ExpressFakeTransaction) => Promise<T>): Promise<T> {
    const tx = new ExpressFakeTransaction(this);
    const result = await fn(tx);
    tx.commit();
    return result;
  }
}

describe('Sanad Prep BD — Three Fixed Designated Model Tests & Atomic 1-Attempt Lock', async () => {
  const keyPair = await generateRs256Keypair('mt_lock_kid_1');
  let baseSec = Math.floor(Date.now() / 1000);
  let virtualNowMs = baseSec * 1000;

  async function issueToken(claims: Record<string, unknown>) {
    return signJwt(keyPair.privateKey, keyPair.kid, {
      aud: EXPECTED_FIREBASE_PROJECT_ID,
      iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
      iat: Math.floor(virtualNowMs / 1000) - 30,
      exp: Math.floor(virtualNowMs / 1000) + 7200,
      email_verified: true,
      firebase: { sign_in_provider: 'password' },
      ...claims
    });
  }

  beforeEach(() => {
    clearFirebaseJwksCacheForTests();
    clearRateLimitBucketsForTests();
    baseSec = Math.floor(Date.now() / 1000);
    virtualNowMs = baseSec * 1000;
  });

  test('1. Exactly 3 fixed designated Model Tests are flagged with standard Bar Council parameters (100 MCQs, 60m, +1/-0.25, 50%, 25/page)', () => {
    assert.deepEqual(DESIGNATED_MODEL_TEST_IDS, [
      'exam_model_test_01',
      'exam_model_test_02',
      'exam_model_test_03'
    ]);
    assert.equal(QUESTIONS_PER_PAGE, 25);

    const designated = getDesignatedFixedModelTests(INITIAL_EXAMS);
    assert.equal(designated.length, 3);
    assert.deepEqual(
      designated.map(e => e.id),
      ['exam_model_test_01', 'exam_model_test_02', 'exam_model_test_03']
    );
    for (const exam of designated) {
      assert.equal(isDesignatedFixedModelTest(exam), true);
      assert.equal(exam.type, 'full_mock');
      assert.equal(exam.totalMarks, 100);
      assert.equal(exam.durationMinutes, 60);
      assert.equal(exam.positiveMarkRatio, 1);
      assert.equal(exam.negativeMarkRatio, 0.25);
      assert.equal(exam.passThresholdPercentage, 50);
    }
    assert.equal(isDesignatedFixedModelTest('exam_model_test_04'), false);
  });

  test('2. Worker + D1 enforces atomic 1-attempt lock: resume while active, block after submit/timeout, reject concurrent double-start, allow independent tests & Owner', async () => {
    const db = await createFullMigratedD1();
    const fsStub = createWorkerFirestoreStub();

    const studentUid = 'stu_model_test_lock_1';
    fsStub.setDoc('users', studentUid, {
      uid: studentUid,
      name: 'অ্যাডভোকেট রিফাত',
      email: 'rifat@example.com',
      phone: '01711110001',
      role: 'student',
      subscriptionStatus: 'pro',
      subscriptionExpiresAt: new Date(virtualNowMs + 30 * 86400_000).toISOString(),
      activePackageId: 'pkg_pro_mock',
      createdAt: new Date(virtualNowMs - 86400_000).toISOString()
    });

    // Seed 5 sanitized questions + answer keys
    const qIds: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const id = `q_mt_${i}`;
      qIds.push(id);
      fsStub.setDoc('questions', id, {
        id,
        subjectId: 'sub_cpc',
        questionBn: `দেওয়ানি প্রশ্ন ${i}`,
        questionEn: `CPC Question ${i}`,
        optionsBn: ['ক', 'খ', 'গ', 'ঘ'],
        optionsEn: ['A', 'B', 'C', 'D'],
        legalReference: `Sec ${i}`,
        difficulty: 'medium',
        status: 'published',
        isDemoSample: false,
        createdAt: new Date(virtualNowMs - 10_000).toISOString(),
        updatedAt: new Date(virtualNowMs - 10_000).toISOString()
      });
      fsStub.setDoc('questionKeys', id, {
        correctOptionIndex: i % 4,
        explanationBn: `ব্যাখ্যা ${i}`,
        explanationEn: `Explanation ${i}`,
        legalReference: `Sec ${i}`
      });
    }

    // Seed the 3 designated model tests
    for (const mtId of DESIGNATED_MODEL_TEST_IDS) {
      fsStub.setDoc('exams', mtId, {
        id: mtId,
        titleBn: `মডেল টেস্ট ${mtId.slice(-2)}`,
        titleEn: `Model Test ${mtId.slice(-2)}`,
        type: 'full_mock',
        durationMinutes: 60,
        totalMarks: 5,
        positiveMarkRatio: 1,
        negativeMarkRatio: 0.25,
        passThresholdPercentage: 50,
        isPaid: true,
        isActive: true,
        published: true,
        isDesignatedFixedModelTest: true,
        questionIds: qIds,
        isDeleted: false
      });
    }

    const handler = createWorkerHandler({
      jwksFetcher: async () => ({ keys: [keyPair.jwk], maxAgeSeconds: 300 }),
      fetchImpl: fsStub.fetchImpl,
      nowMsFn: () => virtualNowMs,
      rateLimitOverrides: { globalMax: 500, routeMax: { exams_start: 100 } }
    });

    const env: WorkerEnv = {
      DB: db,
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_DATABASE_ID: EXPECTED_FIREBASE_DATABASE_ID,
      ENVIRONMENT: 'production'
    };

    const ownerToken = await issueToken({
      sub: OWNER_ADMIN_UID,
      email: OWNER_ADMIN_EMAIL,
      firebase: { sign_in_provider: 'google.com' }
    });
    const studentToken = await issueToken({
      sub: studentUid,
      email: 'rifat@example.com',
      name: 'অ্যাডভোকেট রিফাত'
    });

    // Warm D1 question & catalog cache as Owner
    const warmSessRes = await handler(
      new Request('https://sanadprepbd.com/api/auth/session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(warmSessRes.status, 200);
    const { sessionId: ownerSess } = (await warmSessRes.json()) as { sessionId: string };
    const favSync = await handler(
      new Request('https://sanadprepbd.com/api/favourites', {
        headers: { Authorization: `Bearer ${ownerToken}`, 'X-Session-Id': ownerSess }
      }),
      env
    );
    assert.equal(favSync.status, 200);

    // Student creates session
    const stuSessRes = await handler(
      new Request('https://sanadprepbd.com/api/auth/session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}` }
      }),
      env
    );
    assert.equal(stuSessRes.status, 200);
    const { sessionId: stuSess } = (await stuSessRes.json()) as { sessionId: string };

    // A. Start exam_model_test_01 -> 200 (not resumed)
    const start1 = await handler(
      new Request('https://sanadprepbd.com/api/exams/start', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'X-Session-Id': stuSess,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ examId: 'exam_model_test_01' })
      }),
      env
    );
    assert.equal(start1.status, 200);
    const start1Body = (await start1.json()) as {
      resumed?: boolean;
      attempt: { id: string; deadlineTime: string; resolvedQuestionIds: string[] };
      questions: Array<{ id: string }>;
    };
    assert.equal(Boolean(start1Body.resumed), false);
    assert.equal(start1Body.questions.length, 5);

    // Save progress mid-test
    const saveRes = await handler(
      new Request('https://sanadprepbd.com/api/exams/save-answer', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'X-Session-Id': stuSess,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          attemptId: start1Body.attempt.id,
          answers: { [qIds[0]]: 1 },
          currentQuestionIndex: 1
        })
      }),
      env
    );
    assert.equal(saveRes.status, 200);

    // B. Page reload / re-start while in_progress -> resumes exact same attempt & answers
    virtualNowMs += 30_000;
    const resume1 = await handler(
      new Request('https://sanadprepbd.com/api/exams/start', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'X-Session-Id': stuSess,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ examId: 'exam_model_test_01' })
      }),
      env
    );
    assert.equal(resume1.status, 200);
    const resume1Body = (await resume1.json()) as {
      resumed?: boolean;
      attempt: { id: string; deadlineTime: string; answers: Record<string, number> };
    };
    assert.equal(resume1Body.resumed, true);
    assert.equal(resume1Body.attempt.id, start1Body.attempt.id);
    assert.equal(resume1Body.attempt.deadlineTime, start1Body.attempt.deadlineTime);
    assert.equal(resume1Body.attempt.answers[qIds[0]], 1);

    // C. Submit exam_model_test_01 -> 200
    const submit1 = await handler(
      new Request('https://sanadprepbd.com/api/exams/submit', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'X-Session-Id': stuSess,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          attemptId: start1Body.attempt.id,
          answers: { [qIds[0]]: 1, [qIds[1]]: 2 }
        })
      }),
      env
    );
    assert.equal(submit1.status, 200);

    // D. Any future attempt at exam_model_test_01 is blocked with 409 MODEL_TEST_ALREADY_ATTEMPTED
    const retry1 = await handler(
      new Request('https://sanadprepbd.com/api/exams/start', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'X-Session-Id': stuSess,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ examId: 'exam_model_test_01' })
      }),
      env
    );
    assert.equal(retry1.status, 409);
    assert.equal(((await retry1.json()) as { error: string }).error, 'MODEL_TEST_ALREADY_ATTEMPTED');

    // E. Concurrent double-start on exam_model_test_02 creates strictly ONE attempt
    const [raceA, raceB] = await Promise.all([
      handler(
        new Request('https://sanadprepbd.com/api/exams/start', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${studentToken}`,
            'X-Session-Id': stuSess,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ examId: 'exam_model_test_02' })
        }),
        env
      ),
      handler(
        new Request('https://sanadprepbd.com/api/exams/start', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${studentToken}`,
            'X-Session-Id': stuSess,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ examId: 'exam_model_test_02' })
        }),
        env
      )
    ]);
    const raceStatuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    if (raceStatuses[0] === 200 && raceStatuses[1] === 200) {
      const bodyA = (await raceA.json()) as { resumed?: boolean; attempt: { id: string } };
      const bodyB = (await raceB.json()) as { resumed?: boolean; attempt: { id: string } };
      assert.equal(bodyA.attempt.id, bodyB.attempt.id);
      assert.equal(Boolean(bodyA.resumed) !== Boolean(bodyB.resumed), true);
    } else {
      assert.deepEqual(raceStatuses, [200, 409]);
    }

    const mt2AttemptCountRow = await db
      .prepare('SELECT COUNT(*) as cnt FROM edge_exam_attempts WHERE user_id = ? AND exam_id = ?')
      .bind(studentUid, 'exam_model_test_02')
      .first<{ cnt: number }>();
    assert.equal(Number(mt2AttemptCountRow?.cnt || 0), 1);

    // Direct atomic lock race guarantees strictly 1 winner
    const { acquireDesignatedModelTestLockD1 } = await import('../worker/d1Store.ts');
    const [lockRace1, lockRace2] = await Promise.all([
      acquireDesignatedModelTestLockD1(db, {
        userId: 'stu_atomic_race',
        examId: 'exam_model_test_02',
        attemptId: 'att_race_1',
        nowIso: new Date(virtualNowMs).toISOString()
      }),
      acquireDesignatedModelTestLockD1(db, {
        userId: 'stu_atomic_race',
        examId: 'exam_model_test_02',
        attemptId: 'att_race_2',
        nowIso: new Date(virtualNowMs).toISOString()
      })
    ]);
    assert.deepEqual([lockRace1.acquired, lockRace2.acquired].sort(), [false, true]);

    // F. Expiry is enforced by autosave as well as the next start request.
    virtualNowMs += 70 * 60_000;
    const expiredAttemptRow = await db
      .prepare('SELECT id FROM edge_exam_attempts WHERE user_id = ? AND exam_id = ?')
      .bind(studentUid, 'exam_model_test_02')
      .first<{ id: string }>();
    assert.ok(expiredAttemptRow?.id, 'Expected the single exam_model_test_02 attempt to exist');

    // Seed a matching free-trial reservation too: timeout must release both lock systems atomically.
    const { ensureTrialModelTestTablesD1 } = await import('../worker/d1Store.ts');
    await ensureTrialModelTestTablesD1(db);
    await db
      .prepare(
        `INSERT INTO edge_trial_exam_reservations
         (user_id, exam_id, attempt_id, status, created_at, updated_at)
         VALUES (?, ?, ?, 'in_progress', ?, ?)`
      )
      .bind(
        studentUid,
        'exam_model_test_02',
        expiredAttemptRow.id,
        new Date(virtualNowMs - 70 * 60_000).toISOString(),
        new Date(virtualNowMs - 70 * 60_000).toISOString()
      )
      .run();

    const expiredSaveRes = await handler(
      new Request('https://sanadprepbd.com/api/exams/save-answer', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'X-Session-Id': stuSess,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          attemptId: expiredAttemptRow.id,
          answers: { [qIds[0]]: 1 },
          currentQuestionIndex: 1
        })
      }),
      env
    );
    assert.equal(expiredSaveRes.status, 409);
    assert.equal(
      ((await expiredSaveRes.json()) as { error: string }).error,
      'EXAM_ATTEMPT_TIMED_OUT'
    );
    const expiredAttemptStatus = await db
      .prepare('SELECT status FROM edge_exam_attempts WHERE id = ?')
      .bind(expiredAttemptRow.id)
      .first<{ status: string }>();
    assert.equal(expiredAttemptStatus?.status, 'timed_out');
    const expiredLockStatus = await db
      .prepare(
        'SELECT status FROM edge_designated_model_test_locks WHERE user_id = ? AND exam_id = ? AND attempt_id = ?'
      )
      .bind(studentUid, 'exam_model_test_02', expiredAttemptRow.id)
      .first<{ status: string }>();
    assert.equal(expiredLockStatus?.status, 'timed_out');
    const expiredTrialReservation = await db
      .prepare(
        'SELECT status FROM edge_trial_exam_reservations WHERE user_id = ? AND exam_id = ? AND attempt_id = ?'
      )
      .bind(studentUid, 'exam_model_test_02', expiredAttemptRow.id)
      .first<{ status: string }>();
    assert.equal(expiredTrialReservation?.status, 'timed_out');

    // Starting the same expired test remains blocked and cannot create another attempt.
    const afterExpiryRes = await handler(
      new Request('https://sanadprepbd.com/api/exams/start', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'X-Session-Id': stuSess,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ examId: 'exam_model_test_02' })
      }),
      env
    );
    assert.equal(afterExpiryRes.status, 409);
    assert.equal(
      ((await afterExpiryRes.json()) as { error: string }).error,
      'MODEL_TEST_ALREADY_ATTEMPTED'
    );

    // G. Student can still take exam_model_test_03 independently
    const start3 = await handler(
      new Request('https://sanadprepbd.com/api/exams/start', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'X-Session-Id': stuSess,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ examId: 'exam_model_test_03' })
      }),
      env
    );
    assert.equal(start3.status, 200);
    const start3Body = (await start3.json()) as { attempt: { id: string } };
    assert.ok(start3Body.attempt?.id);

    // H. Scheduled expiry also closes abandoned attempts without waiting for a student request.
    const { expireOverdueExamAttemptsD1 } = await import('../worker/d1Store.ts');
    const cronExpiredCount = await expireOverdueExamAttemptsD1(db, virtualNowMs + 70 * 60_000);
    assert.equal(cronExpiredCount, 1);
    const cronExpiredAttempt = await db
      .prepare('SELECT status FROM edge_exam_attempts WHERE id = ?')
      .bind(start3Body.attempt.id)
      .first<{ status: string }>();
    assert.equal(cronExpiredAttempt?.status, 'timed_out');
    const cronExpiredLock = await db
      .prepare(
        'SELECT status FROM edge_designated_model_test_locks WHERE user_id = ? AND exam_id = ? AND attempt_id = ?'
      )
      .bind(studentUid, 'exam_model_test_03', start3Body.attempt.id)
      .first<{ status: string }>();
    assert.equal(cronExpiredLock?.status, 'timed_out');

    // I. Owner Admin is exempt from 1-attempt lock (for QA verification)
    const ownerStart1 = await handler(
      new Request('https://sanadprepbd.com/api/exams/start', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'X-Session-Id': ownerSess,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ examId: 'exam_model_test_01' })
      }),
      env
    );
    assert.equal(ownerStart1.status, 200);
    const ownerStart1Body = (await ownerStart1.json()) as { attempt: { id: string } };
    const ownerSubmit1 = await handler(
      new Request('https://sanadprepbd.com/api/exams/submit', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'X-Session-Id': ownerSess,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ attemptId: ownerStart1Body.attempt.id, answers: {} })
      }),
      env
    );
    assert.equal(ownerSubmit1.status, 200);

    const ownerStart2 = await handler(
      new Request('https://sanadprepbd.com/api/exams/start', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'X-Session-Id': ownerSess,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ examId: 'exam_model_test_01' })
      }),
      env
    );
    assert.equal(ownerStart2.status, 200);
  });

  test('3. Express server parity enforces atomic 1-attempt lock, resume while active, and 409 after submit', async () => {
    const fakeDb = new ExpressFakeFirestore();
    const seedMirror = createMemoryMirror();
    const stuUid = 'express_stu_mt_1';
    const stuToken = 'express-stu-token';

    fakeDb.rawSet(`users/${stuUid}`, {
      uid: stuUid,
      name: 'Express Student',
      email: 'express@example.com',
      role: 'student',
      subscriptionStatus: 'pro',
      subscriptionExpiresAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
      createdAt: new Date(Date.now() - 86400_000).toISOString()
    });

    const sampleQuestions = seedMirror.questions.slice(0, 5);
    for (const q of sampleQuestions) {
      const { correctOptionIndex, explanationBn, explanationEn, ...sanitized } = q;
      fakeDb.rawSet(`questions/${q.id}`, sanitized as unknown as Record<string, unknown>);
      fakeDb.rawSet(`questionKeys/${q.id}`, {
        correctOptionIndex,
        explanationBn,
        explanationEn
      });
    }

    fakeDb.rawSet('exams/exam_model_test_01', {
      id: 'exam_model_test_01',
      titleBn: 'মডেল টেস্ট ০১',
      titleEn: 'Model Test 01',
      type: 'full_mock',
      durationMinutes: 60,
      totalMarks: 5,
      positiveMarkRatio: 1,
      negativeMarkRatio: 0.25,
      passThresholdPercentage: 50,
      isPaid: true,
      isActive: true,
      published: true,
      isDesignatedFixedModelTest: true,
      questionIds: sampleQuestions.map(q => q.id),
      isDeleted: false
    });

    const tokenMap: Record<string, DecodedAuthUser> = {
      [stuToken]: {
        uid: stuUid,
        email: 'express@example.com',
        emailVerified: true,
        name: 'Express Student'
      }
    };

    const { app } = createSanadPrepApp({
      firestoreDb: fakeDb as unknown as Firestore,
      isProduction: true,
      rateLimitOverrides: { globalMax: 500 },
      tokenVerifier: async token => {
        const u = tokenMap[token];
        if (!u) throw new Error('Invalid');
        return u;
      }
    });

    const srv = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => srv.once('listening', resolve));
    const port = (srv.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const sessRes = await fetch(`${baseUrl}/api/auth/session`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${stuToken}` }
      });
      assert.equal(sessRes.status, 200);
      const { sessionId } = (await sessRes.json()) as { sessionId: string };

      const start1 = await fetch(`${baseUrl}/api/exams/start`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${stuToken}`,
          'X-Session-Id': sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ examId: 'exam_model_test_01' })
      });
      assert.equal(start1.status, 200);
      const start1Data = (await start1.json()) as {
        resumed?: boolean;
        attempt: { id: string };
      };
      assert.equal(Boolean(start1Data.resumed), false);

      // Re-calling start while active resumes same attempt
      const resume1 = await fetch(`${baseUrl}/api/exams/start`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${stuToken}`,
          'X-Session-Id': sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ examId: 'exam_model_test_01' })
      });
      assert.equal(resume1.status, 200);
      const resume1Data = (await resume1.json()) as {
        resumed?: boolean;
        attempt: { id: string };
      };
      assert.equal(resume1Data.resumed, true);
      assert.equal(resume1Data.attempt.id, start1Data.attempt.id);

      // Submit attempt
      const submit1 = await fetch(`${baseUrl}/api/exams/submit`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${stuToken}`,
          'X-Session-Id': sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ attemptId: start1Data.attempt.id, answers: {} })
      });
      assert.equal(submit1.status, 200);

      // Re-start after submit -> 409 MODEL_TEST_ALREADY_ATTEMPTED
      const blocked = await fetch(`${baseUrl}/api/exams/start`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${stuToken}`,
          'X-Session-Id': sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ examId: 'exam_model_test_01' })
      });
      assert.equal(blocked.status, 409);
      assert.equal(((await blocked.json()) as { error: string }).error, 'MODEL_TEST_ALREADY_ATTEMPTED');
    } finally {
      invalidateQuestionBankCache(fakeDb as unknown as Firestore);
      await new Promise<void>(resolve => srv.close(() => resolve()));
    }
  });

  test('4. Student UI removes Retry/Retake on designated Model Tests while preserving required view invariants', () => {
    const fullMockSrc = fs.readFileSync(path.resolve('src/components/FullMockExamsView.tsx'), 'utf-8');
    const mcqDashboardSrc = fs.readFileSync(path.resolve('src/components/McqDashboardView.tsx'), 'utf-8');
    const dashboardSrc = fs.readFileSync(path.resolve('src/components/Dashboard.tsx'), 'utf-8');

    assert.equal(fullMockSrc.includes('getEligibleFullMockExams'), true);
    assert.equal(fullMockSrc.includes('exam_model_test_01'), false);
    assert.equal(fullMockSrc.includes('isDesignatedFixedModelTest'), true);
    assert.equal(fullMockSrc.includes('ফলাফল দেখুন'), true);
    assert.equal(fullMockSrc.includes('পুনরায় দিন'), false);

    assert.equal(dashboardSrc.includes("target: 'mcq_dashboard' as const"), true);
    assert.equal(dashboardSrc.includes('onClick={() => setActiveScreen(card.target)}'), true);
    assert.equal(mcqDashboardSrc.includes("setActiveScreen('tests')"), true);
    assert.equal(mcqDashboardSrc.includes('visibleMockExams.map'), true);
    assert.equal(mcqDashboardSrc.includes('startExam(visibleMockExams[0].id)'), false);
    assert.equal(mcqDashboardSrc.includes('Free Demo'), false);
    assert.equal(mcqDashboardSrc.includes('ফ্রি ডেমো'), false);
    assert.equal(mcqDashboardSrc.includes('isDesignatedFixedModelTest'), true);
  });
});
