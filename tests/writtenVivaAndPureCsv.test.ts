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
  invalidateQuestionBankCache
} from '../server/services/firestoreBackend.ts';
import {
  UTF8_BOM,
  buildCsvErrorReport,
  getCsvSampleTemplate,
  previewMasterCsvImport
} from '../src/utils/masterCsvParser.ts';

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
    '0011_master_upgrade_model_tests_written_viva_trash.sql',
    '0012_viva_topics_and_favourites.sql'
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

    if (method === 'PATCH' || method === 'DELETE') {
      const [pathPart] = restPath.slice(1).split('?');
      const segments = pathPart.split('/').filter(Boolean);
      if (segments.length === 2) {
        const [col, rawDocId] = segments;
        const docId = decodeURIComponent(rawDocId);
        if (method === 'DELETE') {
          getCol(col).delete(docId);
          return new Response(JSON.stringify({}), { status: 200 });
        }
        const body = JSON.parse(String(init?.body || '{}')) as { fields?: Record<string, FirestoreRestValue> };
        const decoded = decodeDocumentFields(body.fields);
        getCol(col).set(docId, decoded);
        return new Response(
          JSON.stringify({
            name: `${expectedPrefix}/${col}/${rawDocId}`,
            fields: encodeDocumentFields(decoded)
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }

    throw new Error(`Unhandled Firestore stub request: ${method} ${url}`);
  };

  return { fetchImpl, setDoc, getCol };
}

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

function walkFilesRecursive(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFilesRecursive(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe('Sanad Prep BD — Written Mode, Read-Only Viva Mode, Pure CSV & Isolated Trash', async () => {
  const keyPair = await generateRs256Keypair('wv_csv_kid_1');
  let virtualNowMs = Date.UTC(2026, 11, 10, 8, 0, 0);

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
    virtualNowMs = Date.UTC(2026, 11, 10, 8, 0, 0);
  });

  test('1. Written Mode & Strictly Read-Only Viva Mode work end-to-end on Worker + D1 (grading tamper-proof, zero viva mic/submission)', async () => {
    const db = await createFullMigratedD1();
    const fsStub = createWorkerFirestoreStub();

    const stuUid = 'stu_written_1';
    fsStub.setDoc('users', OWNER_ADMIN_UID, { uid: OWNER_ADMIN_UID, email: OWNER_ADMIN_EMAIL, role: 'admin', name: 'Owner' });
    fsStub.setDoc('users', stuUid, {
      uid: stuUid,
      name: 'তানজিমুল হক',
      email: 'tanzim@example.com',
      role: 'student',
      subscriptionStatus: 'pro',
      activePackageId: 'pkg_monthly'
    });
    fsStub.setDoc('subscriptions', 'sub_written_stu_1', {
      id: 'sub_written_stu_1',
      userId: stuUid,
      packageId: 'pkg_monthly',
      status: 'active',
      activatedAt: new Date(virtualNowMs - 86_400_000).toISOString(),
      expiresAt: new Date(virtualNowMs + 30 * 86_400_000).toISOString()
    });

    const handler = createWorkerHandler({
      jwksFetcher: async () => ({ keys: [keyPair.jwk], maxAgeSeconds: 300 }),
      fetchImpl: fsStub.fetchImpl,
      nowMsFn: () => virtualNowMs,
      rateLimitOverrides: { globalMax: 500 }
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
      sub: stuUid,
      email: 'tanzim@example.com',
      name: 'তানজিমুল হক'
    });

    const stuSessRes = await handler(
      new Request('https://sanadprepbd.com/api/auth/session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}` }
      }),
      env
    );
    assert.equal(stuSessRes.status, 200);
    const { sessionId: stuSess } = (await stuSessRes.json()) as { sessionId: string };

    // Student cannot invoke Admin Written/Viva routes
    const unauthCreate = await handler(
      new Request('https://sanadprepbd.com/api/admin/written/questions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subjectId: 'sub_cpc',
          contentCategory: 'question_answer',
          titleBn: 'Unauthorized',
          modelAnswerBn: 'Should fail'
        })
      }),
      env
    );
    assert.equal(unauthCreate.status, 403);

    // Owner creates 1 published + 1 draft Written Question
    const wPubRes = await handler(
      new Request('https://sanadprepbd.com/api/admin/written/questions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'wq_cpc_11',
          subjectId: 'sub_cpc',
          contentCategory: 'question_answer',
          titleBn: 'ধারা ১১ রেস জুডিকাটা',
          titleEn: 'Section 11 Res Judicata',
          promptBn: 'রেস জুডিকাটা নীতির অপরিহার্য শর্তাবলী লিখুন।',
          promptEn: 'State essential conditions of Res Judicata.',
          modelAnswerBn: '১. বিষয়বস্তু এক ২. একই পক্ষ ৩. উপযুক্ত আদালত ৪. চূড়ান্ত নিষ্পত্তি।',
          modelAnswerEn: '1. Same matter 2. Same parties 3. Competent court 4. Finally decided.',
          statutoryReference: 'Sec 11 CPC 1908',
          maxMarks: 15,
          published: true
        })
      }),
      env
    );
    assert.equal(wPubRes.status, 200);

    const wDraftRes = await handler(
      new Request('https://sanadprepbd.com/api/admin/written/questions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'wq_cpc_draft',
          subjectId: 'sub_cpc',
          contentCategory: 'question_answer',
          titleBn: 'খসড়া লিখিত প্রশ্ন',
          modelAnswerBn: 'Draft model answer',
          published: false
        })
      }),
      env
    );
    assert.equal(wDraftRes.status, 200);

    // Public/Student GET returns ONLY published questions
    const unauthWrittenRead = await handler(
      new Request('https://sanadprepbd.com/api/written/questions?subjectId=sub_cpc'),
      env
    );
    assert.equal(unauthWrittenRead.status, 401);
    const listRes = await handler(
      new Request('https://sanadprepbd.com/api/written/questions?subjectId=sub_cpc', {
        headers: { Authorization: `Bearer ${studentToken}`, 'X-Session-Id': stuSess }
      }),
      env
    );
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as { items: Array<{ id: string }> };
    assert.deepEqual(listBody.items.map(i => i.id), ['wq_cpc_11']);

    // Student tries to tamper with grading fields on submission -> server MUST ignore them
    const subRes = await handler(
      new Request('https://sanadprepbd.com/api/written/submissions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'X-Session-Id': stuSess,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          writtenQuestionId: 'wq_cpc_11',
          answerText: 'ধারা ১১ অনুযায়ী চূড়ান্ত নিষ্পত্তিকৃত মোকদ্দমা পুনরায় দায়ের করা যায় না।',
          status: 'submitted',
          awardedMarks: 15,
          adminFeedback: 'Self graded',
          reviewedBy: 'hacker'
        })
      }),
      env
    );
    assert.equal(subRes.status, 200);
    const subBody = (await subRes.json()) as {
      submission: {
        id: string;
        status: string;
        awardedMarks: number | null;
        adminFeedback: string | null;
        reviewedBy: string | null;
      };
    };
    assert.equal(subBody.submission.status, 'submitted');
    assert.equal(subBody.submission.awardedMarks, null);
    assert.equal(subBody.submission.adminFeedback, null);
    assert.equal(subBody.submission.reviewedBy, null);

    // Owner reviews student submission
    const reviewRes = await handler(
      new Request(`https://sanadprepbd.com/api/admin/written/submissions/${subBody.submission.id}/review`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          awardedMarks: 13.5,
          adminFeedback: 'চমৎকার বিশ্লেষণ; তবে ধারা ১১-এর ব্যাখ্যাসমূহ যোগ করলে আরও ভালো হবে।'
        })
      }),
      env
    );
    assert.equal(reviewRes.status, 200);

    const mySubsRes = await handler(
      new Request('https://sanadprepbd.com/api/written/submissions/my', {
        headers: { Authorization: `Bearer ${studentToken}`, 'X-Session-Id': stuSess }
      }),
      env
    );
    assert.equal(mySubsRes.status, 200);
    const mySubsBody = (await mySubsRes.json()) as {
      submissions: Array<{ status: string; awardedMarks: number | null; adminFeedback: string | null }>;
    };
    assert.equal(mySubsBody.submissions.length, 1);
    assert.equal(mySubsBody.submissions[0].status, 'reviewed');
    assert.equal(mySubsBody.submissions[0].awardedMarks, 13.5);
    assert.ok(mySubsBody.submissions[0].adminFeedback?.includes('ধারা ১১'));

    // Strictly Read-Only Viva Q&A CRUD, Topic filtering, Viva Favourites & readOnly flag
    const vivaCreate = await handler(
      new Request('https://sanadprepbd.com/api/admin/viva/questions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'vq_sra_9',
          subjectId: 'sub_sra',
          contentCategory: 'question_answer',
          topicId: 'Possession Suit',
          questionBn: 'এস.আর.এ ধারা ৯ মোকদ্দমা দায়েরের সময়সীমা কত?',
          modelAnswerBn: 'বেদখল হওয়ার তারিখ থেকে ৬ মাসের মধ্যে।',
          statutoryReference: 'Sec 9, Specific Relief Act 1877',
          examinerTipBn: 'স্পষ্টভাবে "৬ মাস" এবং "সরকারি জমির বিরুদ্ধে চলে না" উল্লেখ করুন।',
          published: true
        })
      }),
      env
    );
    assert.equal(vivaCreate.status, 200);

    const vivaCreate2 = await handler(
      new Request('https://sanadprepbd.com/api/admin/viva/questions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'vq_sra_42',
          subjectId: 'sub_sra',
          contentCategory: 'question_answer',
          topicId: 'Declaratory Decree',
          questionBn: 'এস.আর.এ ধারা ৪২ ঘোষণামূলক মোকদ্দমার শর্ত কী?',
          modelAnswerBn: 'আইনগত মর্যাদা বা সম্পত্তির অধিকার সম্পর্কে ঘোষণা।',
          statutoryReference: 'Sec 42, Specific Relief Act 1877',
          published: true
        })
      }),
      env
    );
    assert.equal(vivaCreate2.status, 200);

    const unauthVivaRead = await handler(new Request('https://sanadprepbd.com/api/viva/questions?subjectId=sub_sra&topicId=Possession%20Suit'), env);
    assert.equal(unauthVivaRead.status, 401);
    const vivaRead = await handler(new Request('https://sanadprepbd.com/api/viva/questions?subjectId=sub_sra&topicId=Possession%20Suit', {
      headers: { Authorization: `Bearer ${studentToken}`, 'X-Session-Id': stuSess }
    }), env);
    assert.equal(vivaRead.status, 200);
    const vivaBody = (await vivaRead.json()) as { readOnly?: boolean; topics?: string[]; items: Array<{ id: string }> };
    assert.equal(vivaBody.readOnly, true);
    assert.deepEqual(vivaBody.topics, ['Declaratory Decree', 'Possession Suit']);
    assert.deepEqual(vivaBody.items.map(i => i.id), ['vq_sra_9']);

    // Read-Only Viva Favourites (Add, Fetch, Delete)
    const favPost = await handler(
      new Request('https://sanadprepbd.com/api/viva/favourites', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'X-Session-Id': stuSess,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ vivaQuestionId: 'vq_sra_9' })
      }),
      env
    );
    assert.equal(favPost.status, 200);

    const favGet = await handler(
      new Request('https://sanadprepbd.com/api/viva/favourites?subjectId=sub_sra', {
        headers: { Authorization: `Bearer ${studentToken}`, 'X-Session-Id': stuSess }
      }),
      env
    );
    assert.equal(favGet.status, 200);
    const favGetJson = (await favGet.json()) as { readOnly?: boolean; favourites: Array<{ vivaQuestionId: string }> };
    assert.equal(favGetJson.readOnly, true);
    assert.deepEqual(favGetJson.favourites.map(f => f.vivaQuestionId), ['vq_sra_9']);

    const favDel = await handler(
      new Request('https://sanadprepbd.com/api/viva/favourites/vq_sra_9', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${studentToken}`, 'X-Session-Id': stuSess }
      }),
      env
    );
    assert.equal(favDel.status, 200);

    const favGetAfter = await handler(
      new Request('https://sanadprepbd.com/api/viva/favourites', {
        headers: { Authorization: `Bearer ${studentToken}`, 'X-Session-Id': stuSess }
      }),
      env
    );
    assert.equal(((await favGetAfter.json()) as { favourites: unknown[] }).favourites.length, 0);

    // Zero Viva submission/recording routes exist
    const vivaSubmitBlocked = await handler(
      new Request('https://sanadprepbd.com/api/viva/submissions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId: 'vq_sra_9' })
      }),
      env
    );
    assert.equal(vivaSubmitBlocked.status, 404);
  });

  test('2. Pure CSV UTF-8 BOM templates, validation/error report, import & export work cleanly with PDF/OCR endpoints permanently 404', async () => {
    const db = await createFullMigratedD1();
    const fsStub = createWorkerFirestoreStub();
    fsStub.setDoc('users', OWNER_ADMIN_UID, { uid: OWNER_ADMIN_UID, email: OWNER_ADMIN_EMAIL, role: 'admin', name: 'Owner' });

    const handler = createWorkerHandler({
      jwksFetcher: async () => ({ keys: [keyPair.jwk], maxAgeSeconds: 300 }),
      fetchImpl: fsStub.fetchImpl,
      nowMsFn: () => virtualNowMs,
      rateLimitOverrides: { globalMax: 500 }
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

    // Verify all official templates carry UTF-8 BOM & canonical file names
    const dharaTpl = getCsvSampleTemplate('dhara', 'sub_cpc');
    const qaTpl = getCsvSampleTemplate('question_answer', 'sub_cpc');
    const draftTpl = getCsvSampleTemplate('drafting', 'sub_cpc');
    const probTpl = getCsvSampleTemplate('problem_solution', 'sub_cpc');
    const vivaTpl = getCsvSampleTemplate('viva_questions', 'sub_cpc');
    assert.equal(dharaTpl.fileName, '01_Dhara.csv');
    assert.equal(qaTpl.fileName, '02_Question_Answer.csv');
    assert.equal(draftTpl.fileName, '03_Drafting.csv');
    assert.equal(probTpl.fileName, '04_Problem_Solution.csv');
    for (const tpl of [dharaTpl, qaTpl, draftTpl, probTpl, vivaTpl]) {
      assert.equal(tpl.csvContent.startsWith(UTF8_BOM), true, `${tpl.fileName} must start with UTF-8 BOM`);
    }

    // Preview detects invalid + duplicate rows and builds downloadable BOM error report
    const mixedCsv = [
      'subjectId,contentCategory,titleBn,titleEn,contentText,published',
      'sub_cpc,dhara,ধারা ১০ স্থগিত,Sec 10 Stay,দেওয়ানী মোকদ্দমা স্থগিতকরণ,true',
      'sub_cpc,dhara,ধারা ১০ স্থগিত,Sec 10 Stay,দেওয়ানী মোকদ্দমা স্থগিতকরণ,true',
      'sub_cpc,dhara,,Missing Title,,true'
    ].join('\n');
    const preview = previewMasterCsvImport({
      csvText: mixedCsv,
      targetType: 'dhara',
      sectionId: 'sub_cpc'
    });
    assert.equal(preview.validRows, 1);
    assert.equal(preview.duplicateRows, 1);
    assert.equal(preview.invalidRows, 1);

    const errReportCsv = buildCsvErrorReport(preview);
    assert.equal(errReportCsv.startsWith(UTF8_BOM), true);
    assert.equal(errReportCsv.includes('duplicate'), true);
    assert.equal(errReportCsv.includes('invalid'), true);

    // Import each canonical CSV target via Worker
    for (const [targetType, tpl] of [
      ['dhara', dharaTpl],
      ['question_answer', qaTpl],
      ['drafting', draftTpl],
      ['problem_solution', probTpl],
      ['viva_questions', vivaTpl]
    ] as const) {
      const impRes = await handler(
        new Request('https://sanadprepbd.com/api/admin/csv/import', {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetType,
            sectionId: 'sub_cpc',
            fileName: tpl.fileName,
            csvText: tpl.csvContent
          })
        }),
        env
      );
      assert.equal(impRes.status, 200, `Import failed for ${targetType}`);
      const impBody = (await impRes.json()) as { log: { importedCount: number } };
      assert.equal(impBody.log.importedCount, 1, `Expected 1 imported row for ${targetType}`);

      const expRes = await handler(
        new Request(`https://sanadprepbd.com/api/admin/csv/export?targetType=${targetType}&subjectId=sub_cpc`, {
          headers: { Authorization: `Bearer ${ownerToken}` }
        }),
        env
      );
      assert.equal(expRes.status, 200);
      const expBody = (await expRes.json()) as { totalRows: number; csvContent: string };
      assert.equal(expBody.totalRows >= 1, true);
      assert.equal(expBody.csvContent.startsWith(UTF8_BOM), true);
    }

    // Sections endpoint reflects 7 canonical subjects × 4 nested categories + vivaCount
    const secRes = await handler(new Request('https://sanadprepbd.com/api/sections'), env);
    assert.equal(secRes.status, 200);
    const secBody = (await secRes.json()) as {
      subjectsHierarchy: Array<{
        subjectId: string;
        categories: { dhara: number; question_answer: number; drafting: number; problem_solution: number };
        vivaCount: number;
      }>;
    };
    assert.equal(secBody.subjectsHierarchy.length, 7);
    const cpc = secBody.subjectsHierarchy.find(s => s.subjectId === 'sub_cpc')!;
    assert.equal(cpc.categories.dhara, 1);
    assert.equal(cpc.categories.question_answer, 1);
    assert.equal(cpc.categories.drafting, 1);
    assert.equal(cpc.categories.problem_solution, 1);
    assert.equal(cpc.vivaCount, 1);

    // Removed PDF upload / OCR routes MUST return 404
    const pdfUploadRes = await handler(
      new Request('https://sanadprepbd.com/api/admin/materials/upload-pdf', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: 'test.pdf' })
      }),
      env
    );
    assert.equal(pdfUploadRes.status, 404);

    const pdfJobsRes = await handler(
      new Request('https://sanadprepbd.com/api/admin/pdf-jobs', {
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(pdfJobsRes.status, 404);
  });

  test('3. Soft-Delete Trash / Restore / Bulk Permanent Delete + Audit strictly preserves MCQ & PYQ banks on Worker + D1', async () => {
    const db = await createFullMigratedD1();
    const fsStub = createWorkerFirestoreStub();
    fsStub.setDoc('users', OWNER_ADMIN_UID, { uid: OWNER_ADMIN_UID, email: OWNER_ADMIN_EMAIL, role: 'admin', name: 'Owner' });

    // Seed protected MCQ & PYQ cache rows that MUST remain untouched
    await db
      .prepare(
        `INSERT INTO question_bank_cache (id, subject_id, question_bn, question_en, options_bn_json, options_en_json, difficulty, status, updated_at)
         VALUES ('q_protected_1', 'sub_cpc', 'Protected MCQ', 'Protected MCQ', '["A","B","C","D"]', '["A","B","C","D"]', 'easy', 'published', '2026-12-01T00:00:00Z')`
      )
      .run();
    await db
      .prepare(
        `INSERT INTO previous_year_questions_cache (id, exam_year, subject_id, question_bn, question_en, options_bn_json, options_en_json, difficulty, status, created_at, updated_at, synced_version)
         VALUES ('pyq_protected_1', 2022, 'sub_cpc', 'Protected PYQ', 'Protected PYQ', '["A","B","C","D"]', '["A","B","C","D"]', 'easy', 'published', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', 1)`
      )
      .run();

    const handler = createWorkerHandler({
      jwksFetcher: async () => ({ keys: [keyPair.jwk], maxAgeSeconds: 300 }),
      fetchImpl: fsStub.fetchImpl,
      nowMsFn: () => virtualNowMs,
      rateLimitOverrides: { globalMax: 500 }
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

    const readerUid = 'student_material_access_fixture';
    fsStub.setDoc('users', readerUid, { uid: readerUid, email: 'reader@example.com', name: 'Reader', role: 'student' });
    const readerToken = await issueToken({ sub: readerUid, email: 'reader@example.com' });
    const readerSessionRes = await handler(new Request('https://sanadprepbd.com/api/auth/session', {
      method: 'POST',
      headers: { Authorization: `Bearer ${readerToken}` }
    }), env);
    assert.equal(readerSessionRes.status, 200);
    const { sessionId: readerSessionId } = (await readerSessionRes.json()) as { sessionId: string };
    const readerHeaders = { Authorization: `Bearer ${readerToken}`, 'X-Session-Id': readerSessionId };

    // Registered and active sessions are mandatory for all protected reading endpoints.
    for (const path of ['/api/materials', '/api/drafting', '/api/problem-solutions']) {
      assert.equal((await handler(new Request('https://sanadprepbd.com' + path), env)).status, 401);
      assert.equal((await handler(new Request('https://sanadprepbd.com' + path, {
        headers: { Authorization: `Bearer ${readerToken}` }
      }), env)).status, 401);
      const denied = await handler(new Request('https://sanadprepbd.com' + path + '?subjectId=sub_crpc', { headers: readerHeaders }), env);
      assert.equal(denied.status, 403);
    }

    // Create 1 item of each of the 5 study/written/viva entities
    await handler(
      new Request('https://sanadprepbd.com/api/admin/materials', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'mat_trash_1',
          subjectId: 'sub_cpc',
          contentCategory: 'dhara',
          titleBn: 'ধারা ১২',
          plainText: 'ধারা ১২ পাঠ্য',
          published: true
        })
      }),
      env
    );
    await handler(
      new Request('https://sanadprepbd.com/api/admin/drafting', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'draft_trash_1',
          subjectId: 'sub_cpc',
          category: 'plaint',
          titleBn: 'নমুনা আরজি',
          templateTextBn: 'আদালত...',
          published: true
        })
      }),
      env
    );
    await handler(
      new Request('https://sanadprepbd.com/api/admin/problem-solutions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'prob_trash_1',
          subjectId: 'sub_cpc',
          titleBn: 'প্রবলেম কেস',
          scenarioBn: 'ঘটনা...',
          modelAnswerBn: 'সমাধান...',
          published: true
        })
      }),
      env
    );
    await handler(
      new Request('https://sanadprepbd.com/api/admin/written/questions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'wq_trash_1',
          subjectId: 'sub_cpc',
          contentCategory: 'question_answer',
          titleBn: 'লিখিত প্রশ্ন ট্র্যাশ টেস্ট',
          modelAnswerBn: 'উত্তর...',
          published: true
        })
      }),
      env
    );
    await handler(
      new Request('https://sanadprepbd.com/api/admin/viva/questions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'vq_trash_1',
          subjectId: 'sub_cpc',
          contentCategory: 'question_answer',
          questionBn: 'ভাইভা প্রশ্ন ট্র্যাশ টেস্ট',
          modelAnswerBn: 'উত্তর...',
          published: true
        })
      }),
      env
    );

    const targets = [
      { entityType: 'study_material', entityId: 'mat_trash_1' },
      { entityType: 'drafting_item', entityId: 'draft_trash_1' },
      { entityType: 'problem_solution', entityId: 'prob_trash_1' },
      { entityType: 'written_question', entityId: 'wq_trash_1' },
      { entityType: 'viva_question', entityId: 'vq_trash_1' }
    ];

    // Bulk Soft Delete
    const softRes = await handler(
      new Request('https://sanadprepbd.com/api/admin/content/trash/soft-delete', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: targets, reason: 'Duplicate study batch cleanup' })
      }),
      env
    );
    assert.equal(softRes.status, 200);
    assert.equal(((await softRes.json()) as { processedCount: number }).processedCount, 5);

    const trashGet = await handler(
      new Request('https://sanadprepbd.com/api/admin/content/trash', {
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(trashGet.status, 200);
    const trashBody = (await trashGet.json()) as {
      items: Array<{ entityId: string }>;
      auditLogs: Array<{ action: string; reason?: string }>;
    };
    assert.equal(trashBody.items.length, 5);
    assert.equal(trashBody.auditLogs.filter(a => a.action === 'SOFT_DELETE').length, 5);
    assert.equal(trashBody.auditLogs[0].reason, 'Duplicate study batch cleanup');

    // Authenticated endpoints exclude all 5 soft-deleted items
    const pubMats = (await (await handler(new Request('https://sanadprepbd.com/api/materials', { headers: readerHeaders }), env)).json()) as {
      materials: unknown[];
    };
    assert.equal(pubMats.materials.length, 0);

    // Restore 2 items
    const restoreRes = await handler(
      new Request('https://sanadprepbd.com/api/admin/content/trash/restore', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            { entityType: 'study_material', entityId: 'mat_trash_1' },
            { entityType: 'viva_question', entityId: 'vq_trash_1' }
          ],
          reason: 'Verified accurate content'
        })
      }),
      env
    );
    assert.equal(restoreRes.status, 200);
    const pubMatsAfter = (await (await handler(new Request('https://sanadprepbd.com/api/materials', { headers: readerHeaders }), env)).json()) as {
      materials: Array<{ id: string }>;
    };
    assert.deepEqual(pubMatsAfter.materials.map(m => m.id), ['mat_trash_1']);
    assert.equal((await handler(new Request('https://sanadprepbd.com/api/materials/mat_trash_1'), env)).status, 401);
    assert.equal((await handler(new Request('https://sanadprepbd.com/api/materials/mat_trash_1', { headers: readerHeaders }), env)).status, 200);

    // Bulk permanent delete remaining 3
    const purgeRes = await handler(
      new Request('https://sanadprepbd.com/api/admin/content/trash/permanent-delete', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            { entityType: 'drafting_item', entityId: 'draft_trash_1' },
            { entityType: 'problem_solution', entityId: 'prob_trash_1' },
            { entityType: 'written_question', entityId: 'wq_trash_1' }
          ],
          reason: 'Confirmed obsolete'
        })
      }),
      env
    );
    assert.equal(purgeRes.status, 200);
    assert.equal(((await purgeRes.json()) as { processedCount: number }).processedCount, 3);

    const trashAfter = (await (
      await handler(
        new Request('https://sanadprepbd.com/api/admin/content/trash', {
          headers: { Authorization: `Bearer ${ownerToken}` }
        }),
        env
      )
    ).json()) as { items: unknown[]; auditLogs: Array<{ action: string }> };
    assert.equal(trashAfter.items.length, 0);
    assert.equal(trashAfter.auditLogs.filter(a => a.action === 'RESTORE').length, 2);
    assert.equal(trashAfter.auditLogs.filter(a => a.action === 'PERMANENT_DELETE').length, 3);

    // MCQ & PYQ banks MUST be 100% untouched
    const qbCnt = await db.prepare(`SELECT COUNT(*) as c FROM question_bank_cache`).first<{ c: number }>();
    const pyqCnt = await db.prepare(`SELECT COUNT(*) as c FROM previous_year_questions_cache`).first<{ c: number }>();
    assert.equal(Number(qbCnt?.c || 0), 1);
    assert.equal(Number(pyqCnt?.c || 0), 1);
  });

  test('4. Express server parity matches Worker behavior for Written, Read-Only Viva, Pure CSV, Trash & 404 PDF routes', async () => {
    const fakeDb = new ExpressFakeFirestore();
    const stuUid = 'express_stu_wv';
    const stuToken = 'tok-stu';
    const ownerToken = 'tok-owner';

    fakeDb.rawSet(`users/${OWNER_ADMIN_UID}`, {
      uid: OWNER_ADMIN_UID,
      email: OWNER_ADMIN_EMAIL,
      role: 'admin',
      name: 'Owner'
    });
    fakeDb.rawSet(`users/${stuUid}`, {
      uid: stuUid,
      email: 'stu@express.bd',
      role: 'student',
      name: 'Student Express',
      subscriptionStatus: 'pro',
      activePackageId: 'pkg_monthly'
    });
    fakeDb.rawSet(`subscriptions/sub_express_wv_1`, {
      id: 'sub_express_wv_1',
      userId: stuUid,
      packageId: 'pkg_monthly',
      status: 'active',
      activatedAt: new Date(Date.now() - 86_400_000).toISOString(),
      expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString()
    });

    const tokenMap: Record<string, DecodedAuthUser> = {
      [ownerToken]: {
        uid: OWNER_ADMIN_UID,
        email: OWNER_ADMIN_EMAIL,
        emailVerified: true,
        signInProvider: 'google.com',
        name: 'Owner Admin'
      },
      [stuToken]: {
        uid: stuUid,
        email: 'stu@express.bd',
        emailVerified: true,
        signInProvider: 'password',
        name: 'Student Express'
      }
    };

    const { app } = createSanadPrepApp({
      firestoreDb: fakeDb as unknown as Firestore,
      isProduction: true,
      rateLimitOverrides: { globalMax: 500 },
      tokenVerifier: async token => {
        const u = tokenMap[token];
        if (!u) throw new Error('Unauthorized');
        return u;
      }
    });

    const srv = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => srv.once('listening', resolve));
    const port = (srv.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const stuSess = await (
        await fetch(`${baseUrl}/api/auth/session`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${stuToken}` }
        })
      ).json() as { sessionId: string };

      // Import 02_Question_Answer.csv & sample viva CSV on Express
      const qaTpl = getCsvSampleTemplate('question_answer', 'sub_crpc');
      const vivaTpl = getCsvSampleTemplate('viva_questions', 'sub_crpc');

      const impQa = await fetch(`${baseUrl}/api/admin/csv/import`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetType: 'question_answer',
          sectionId: 'sub_crpc',
          fileName: qaTpl.fileName,
          csvText: qaTpl.csvContent
        })
      });
      assert.equal(impQa.status, 200);

      const impViva = await fetch(`${baseUrl}/api/admin/csv/import`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetType: 'viva_questions',
          sectionId: 'sub_crpc',
          fileName: vivaTpl.fileName,
          csvText: vivaTpl.csvContent
        })
      });
      assert.equal(impViva.status, 200);

      // Student reads written question & submits answer
      const wListRes = await fetch(`${baseUrl}/api/written/questions?subjectId=sub_crpc`);
      assert.equal(wListRes.status, 401);
      const wList = (await (await fetch(`${baseUrl}/api/written/questions?subjectId=sub_crpc`, {
        headers: { Authorization: `Bearer ${stuToken}`, 'X-Session-Id': stuSess.sessionId }
      })).json()) as {
        items: Array<{ id: string }>;
      };
      assert.equal(wList.items.length, 1);
      const wqId = wList.items[0].id;

      const subRes = await fetch(`${baseUrl}/api/written/submissions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${stuToken}`,
          'X-Session-Id': stuSess.sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          writtenQuestionId: wqId,
          answerText: 'ফৌজদারি কার্যবিধি ও দেওয়ানী কার্যবিধির প্রাসঙ্গিক ধারা লিখিত উত্তর।',
          awardedMarks: 999
        })
      });
      assert.equal(subRes.status, 200);
      const subJson = (await subRes.json()) as { submission: { id: string; awardedMarks: number | null } };
      assert.equal(subJson.submission.awardedMarks, null);

      // Owner reviews
      const revRes = await fetch(`${baseUrl}/api/admin/written/submissions/${subJson.submission.id}/review`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ awardedMarks: 12, adminFeedback: 'Good work' })
      });
      assert.equal(revRes.status, 200);

      // Viva read-only, favourites parity & 404 on viva submission
      const unauthVivaGet = await fetch(`${baseUrl}/api/viva/questions?subjectId=sub_crpc`);
      assert.equal(unauthVivaGet.status, 401);
      const vivaGet = await fetch(`${baseUrl}/api/viva/questions?subjectId=sub_crpc`, {
        headers: { Authorization: `Bearer ${stuToken}`, 'X-Session-Id': stuSess.sessionId }
      });
      assert.equal(vivaGet.status, 200);
      const vivaJson = (await vivaGet.json()) as { readOnly?: boolean; items: Array<{ id: string }> };
      assert.equal(vivaJson.readOnly, true);
      assert.equal(vivaJson.items.length, 1);

      const expFavPost = await fetch(`${baseUrl}/api/viva/favourites`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${stuToken}`,
          'X-Session-Id': stuSess.sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ vivaQuestionId: vivaJson.items[0].id })
      });
      assert.equal(expFavPost.status, 200);

      const expFavGet = (await (
        await fetch(`${baseUrl}/api/viva/favourites`, {
          headers: { Authorization: `Bearer ${stuToken}`, 'X-Session-Id': stuSess.sessionId }
        })
      ).json()) as { favourites: Array<{ vivaQuestionId: string }> };
      assert.deepEqual(expFavGet.favourites.map(f => f.vivaQuestionId), [vivaJson.items[0].id]);

      const expFavDel = await fetch(`${baseUrl}/api/viva/favourites/${vivaJson.items[0].id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${stuToken}`, 'X-Session-Id': stuSess.sessionId }
      });
      assert.equal(expFavDel.status, 200);

      const vivaPost = await fetch(`${baseUrl}/api/viva/submissions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${stuToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ test: true })
      });
      assert.equal(vivaPost.status, 404);

      // PDF routes permanently 404
      const pdfPost = await fetch(`${baseUrl}/api/admin/materials/upload-pdf`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: 'x.pdf' })
      });
      assert.equal(pdfPost.status, 404);

      // Trash soft-delete + restore + permanent-delete parity
      const trashSoft = await fetch(`${baseUrl}/api/admin/content/trash/soft-delete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [{ entityType: 'written_question', entityId: wqId }],
          reason: 'Express trash test'
        })
      });
      assert.equal(trashSoft.status, 200);

      const trashGet = (await (
        await fetch(`${baseUrl}/api/admin/content/trash`, {
          headers: { Authorization: `Bearer ${ownerToken}` }
        })
      ).json()) as { items: Array<{ entityId: string }> };
      assert.equal(trashGet.items.some(i => i.entityId === wqId), true);
    } finally {
      invalidateQuestionBankCache(fakeDb as unknown as Firestore);
      await new Promise<void>(resolve => srv.close(() => resolve()));
    }
  });

  test('5. Static security & UI scan confirms ZERO microphone/audio/recording APIs and ZERO PDF/OCR upload UI in src/', () => {
    const srcFiles = walkFilesRecursive(path.resolve('src'));
    assert.ok(srcFiles.length > 10);
    for (const filePath of srcFiles) {
      const content = fs.readFileSync(filePath, 'utf-8');
      assert.equal(
        /\b(getUserMedia|MediaRecorder|webkitSpeechRecognition|SpeechRecognition|apiAdminUploadPdfMaterial)\b/.test(content),
        false,
        `Forbidden audio/mic/PDF symbol found in ${filePath}`
      );
      if (!filePath.endsWith(`${path.sep}types${path.sep}index.ts`)) {
        assert.equal(
          /application\/pdf|upload-pdf|pdf-jobs|PdfProcessingJob/.test(content),
          false,
          `Forbidden PDF upload reference found in ${filePath}`
        );
      }
    }
  });
});
