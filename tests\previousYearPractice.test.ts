import test, { describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Firestore } from 'firebase-admin/firestore';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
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
import { decodeDocumentFields, encodeDocumentFields } from '../worker/firestoreRest.ts';
import { createWorkerHandler } from '../worker/index.ts';
import { createSanadPrepApp, type DecodedAuthUser } from '../server.ts';
import type { PreviousYearPracticeAttempt } from '../src/types/index.ts';
import { clearRateLimitBucketsForTests } from '../server/services/firestoreBackend.ts';

class SqliteD1Adapter implements D1Database {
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

async function createMigratedD1(): Promise<SqliteD1Adapter> {
  const db = new SqliteD1Adapter();
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0001_initial_edge_state.sql'), 'utf-8'));
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0002_question_bank_cache.sql'), 'utf-8'));
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0003_keyless_edge_collections.sql'), 'utf-8'));
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0004_previous_year_question_bank.sql'), 'utf-8'));
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0005_features_pyq_notices_discounts_packages.sql'), 'utf-8'));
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

async function signJwt(
  privateKey: CryptoKey,
  kid: string,
  claims: Record<string, unknown>
): Promise<string> {
  const encoder = new TextEncoder();
  const headerSeg = base64UrlEncodeBytes(encoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })));
  const payloadSeg = base64UrlEncodeBytes(encoder.encode(JSON.stringify(claims)));
  const input = encoder.encode(`${headerSeg}.${payloadSeg}`);
  const buf = input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength) as ArrayBuffer;
  const sig = await crypto.subtle.sign({ name: 'RSASSA-PKCS1-v1_5' }, privateKey, buf);
  return `${headerSeg}.${payloadSeg}.${base64UrlEncodeBytes(new Uint8Array(sig))}`;
}

function makeJwtClaims(
  uid: string,
  email: string,
  nowMs: number,
  emailVerified = true,
  signInProvider: string = uid === OWNER_ADMIN_UID ? 'google.com' : 'password'
): Record<string, unknown> {
  const iat = Math.floor(nowMs / 1000) - 30;
  return {
    iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
    aud: EXPECTED_FIREBASE_PROJECT_ID,
    sub: uid,
    user_id: uid,
    email,
    email_verified: emailVerified,
    firebase: { sign_in_provider: signInProvider },
    iat,
    auth_time: iat,
    exp: iat + 3600
  };
}

function createFakeFirestoreRest() {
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

  const formatDoc = (col: string, docId: string, data: Record<string, unknown>) => ({
    name: `projects/${EXPECTED_FIREBASE_PROJECT_ID}/databases/${EXPECTED_FIREBASE_DATABASE_ID}/documents/${col}/${docId}`,
    fields: encodeDocumentFields(data),
    createTime: '2026-01-01T00:00:00.000Z',
    updateTime: '2026-01-01T00:00:00.000Z'
  });

  const stubFetch: typeof fetch = async (input, init) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method || 'GET').toUpperCase();

    if (urlStr === `${expectedPrefix}:commit`) {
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
          const map = getCol(col);
          const incoming = decodeDocumentFields(w.update.fields as Record<string, any>) as Record<string, unknown>;
          if (w.updateMask?.fieldPaths?.length) {
            const existing = { ...(map.get(docId) || {}) };
            for (const fp of w.updateMask.fieldPaths) {
              if (fp in incoming) existing[fp] = incoming[fp];
            }
            map.set(docId, existing);
          } else {
            map.set(docId, incoming);
          }
        } else if (w.delete) {
          const rel = w.delete.split('/documents/')[1];
          const [col, ...rest] = rel.split('/');
          const docId = rest.join('/');
          getCol(col).delete(docId);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (urlStr === `${expectedPrefix}:batchGet`) {
      const body = JSON.parse(String(init?.body || '{}')) as { documents?: string[] };
      const lines = (body.documents || []).map(docPath => {
        const rel = docPath.split('/documents/')[1];
        const [col, ...rest] = rel.split('/');
        const docId = rest.join('/');
        const doc = getCol(col).get(docId);
        return doc ? { found: formatDoc(col, docId, doc) } : { missing: docPath };
      });
      return new Response(JSON.stringify(lines), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (urlStr === `${expectedPrefix}:runQuery`) {
      const body = JSON.parse(String(init?.body || '{}')) as {
        structuredQuery?: {
          from?: Array<{ collectionId: string }>;
          where?: { fieldFilter?: { field: { fieldPath: string }; op: string; value: any } };
        };
      };
      const col = body.structuredQuery?.from?.[0]?.collectionId || '';
      const ff = body.structuredQuery?.where?.fieldFilter;
      const targetVal = ff ? decodeDocumentFields({ v: ff.value }).v : undefined;
      const rows: unknown[] = [];
      for (const [docId, doc] of getCol(col).entries()) {
        if (!ff || doc[ff.field.fieldPath] === targetVal) {
          rows.push({ document: formatDoc(col, docId, doc) });
        }
      }
      return new Response(JSON.stringify(rows), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (urlStr.startsWith(`${expectedPrefix}/`) && method === 'GET') {
      const rel = urlStr.slice(expectedPrefix.length + 1).split('?')[0];
      const [col, ...rest] = rel.split('/');
      if (rest.length === 0) {
        const documents = Array.from(getCol(col).entries()).map(([id, doc]) => formatDoc(col, id, doc));
        return new Response(JSON.stringify({ documents }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      const docId = decodeURIComponent(rest.join('/'));
      const doc = getCol(col).get(docId);
      if (!doc) {
        return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(JSON.stringify(formatDoc(col, docId, doc)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    throw new Error(`Unexpected stubFetch call: ${method} ${urlStr}`);
  };

  return {
    stubFetch,
    seedDoc(col: string, docId: string, data: Record<string, unknown>) {
      getCol(col).set(docId, { ...data });
    },
    getDoc(col: string, docId: string) {
      return getCol(col).get(docId);
    },
    listCol(col: string) {
      return Array.from(getCol(col).entries()).map(([id, d]) => ({ id, ...d }));
    }
  };
}

// Minimal FakeFirestore Admin SDK stub for Express parity tests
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

describe('Feature 1 - Previous Year Question Practice (Worker & Express Parity)', () => {
  beforeEach(() => {
    clearFirebaseJwksCacheForTests();
    clearRateLimitBucketsForTests();
  });

  test('1. Worker: filters published >= 2012, blocks pre-submit keys, supports year/multi-year/difficulty filters, instant check, +1/-0.25 attempt scoring, history isolation, and preserves 3000 bank/snapshots', async () => {
    const db = await createMigratedD1();
    const authKeys = await generateRs256Keypair('kid_pyq_prac_1');
    const stub = createFakeFirestoreRest();
    const fixedNowMs = Date.UTC(2026, 10, 30, 10, 0, 0);

    // Seed standard 3000-question bank item & immutable exam snapshot to verify strict zero-mutation isolation
    await db
      .prepare(
        `INSERT INTO question_bank_cache (
           id, subject_id, topic_id, question_bn, question_en,
           options_bn_json, options_en_json, legal_reference, difficulty,
           status, is_demo_sample, created_at, updated_at, synced_version
         ) VALUES (?1, 'sub_cpc', '', 'Main 3000 Question', 'Main 3000 Question', ?2, ?2, 'CPC', 'medium', 'published', 0, ?3, ?3, '1')`
      )
      .bind('main_3000_q1', JSON.stringify(['A', 'B', 'C', 'D']), '2026-11-30T10:00:00.000Z')
      .run();

    await db
      .prepare(
        `INSERT INTO edge_exam_question_snapshots (
           snapshot_id, exam_id, question_id, exam_year, subject_id, sort_order, payload_json, created_at
         ) VALUES ('snap_imm_1', 'exam_pyq_imm', 'pyq_cpc_2022', 2022, 'sub_cpc', 0, ?1, ?2)`
      )
      .bind(
        JSON.stringify({ id: 'pyq_cpc_2022', questionBn: 'Immutable Snapshot Q', optionsBn: ['A', 'B', 'C', 'D'] }),
        '2026-11-30T10:00:00.000Z'
      )
      .run();

    const env: WorkerEnv = {
      DB: db,
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_DATABASE_ID: EXPECTED_FIREBASE_DATABASE_ID,
      ENVIRONMENT: 'production'
    };

    const handler = createWorkerHandler({
      fetchImpl: stub.stubFetch,
      jwksFetcher: async () => ({ keys: [authKeys.jwk], maxAgeSeconds: 300 }),
      nowMsFn: () => fixedNowMs
    });

    const ownerToken = await signJwt(authKeys.privateKey, authKeys.kid, makeJwtClaims(OWNER_ADMIN_UID, OWNER_ADMIN_EMAIL, fixedNowMs));
    const studentAToken = await signJwt(authKeys.privateKey, authKeys.kid, makeJwtClaims('student_pyq_a', 'pyqa@example.com', fixedNowMs));
    const studentBToken = await signJwt(authKeys.privateKey, authKeys.kid, makeJwtClaims('student_pyq_b', 'pyqb@example.com', fixedNowMs));
    const monthlyStudentToken = await signJwt(authKeys.privateKey, authKeys.kid, makeJwtClaims('student_pyq_monthly', 'pyqmonthly@example.com', fixedNowMs));

    const futureExp = new Date(fixedNowMs + 86_400_000 * 30).toISOString();
    stub.seedDoc('subscriptions', 'sub_pyq_a', { userId: 'student_pyq_a', packageId: 'pkg_long_course', status: 'active', expiresAt: futureExp });
    stub.seedDoc('subscriptions', 'sub_pyq_b', { userId: 'student_pyq_b', packageId: 'pkg_exam_pass', status: 'active', expiresAt: futureExp });
    stub.seedDoc('subscriptions', 'sub_pyq_m', { userId: 'student_pyq_monthly', packageId: 'pkg_monthly', status: 'active', expiresAt: futureExp });

    // Student cannot access admin PYQ bank routes
    const adminCheckRes = await handler(
      new Request('https://api.example.com/api/admin/previous-year-bank', {
        headers: { Authorization: `Bearer ${studentAToken}` }
      }),
      env
    );
    assert.equal(adminCheckRes.status, 403);

    // Monthly paid student has PYQ practice access
    const sessMRes = await handler(
      new Request('https://api.example.com/api/auth/session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${monthlyStudentToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'Monthly/1.0' })
      }),
      env
    );
    const { sessionId: sessionM } = (await sessMRes.json()) as { sessionId: string };
    assert.equal(
      (
        await handler(
          new Request('https://api.example.com/api/previous-year-practice/meta', {
            headers: { Authorization: `Bearer ${monthlyStudentToken}`, 'x-session-id': sessionM }
          }),
          env
        )
      ).status,
      200
    );

    // Owner Admin seeds published + draft PYQs
    const seedQuestions = [
      {
        id: 'pyq_cpc_2022',
        examYear: 2022,
        subjectId: 'sub_cpc',
        questionBn: 'αª╕αª┐αª¬αª┐αª╕αª┐ αº¿αºªαº¿αº¿ αª╕αª╣αª£ αª¬αºìαª░αª╢αºìαª¿?',
        questionEn: 'CPC 2022 Easy Question?',
        optionsBn: ['αªò', 'αªû', 'αªù', 'αªÿ'],
        optionsEn: ['Opt A', 'Opt B', 'Opt C', 'Opt D'],
        correctOptionIndex: 1,
        explanationBn: 'αª¼αºìαª»αª╛αªûαºìαª»αª╛ αª╕αª┐αª¬αª┐αª╕αª┐ αªºαª╛αª░αª╛ αººαººαÑñ',
        explanationEn: 'Explanation CPC Sec 11.',
        legalReference: 'CPC Sec 11',
        difficulty: 'easy',
        status: 'published'
      },
      {
        id: 'pyq_cpc_2020',
        examYear: 2020,
        subjectId: 'sub_cpc',
        questionBn: 'αª╕αª┐αª¬αª┐αª╕αª┐ αº¿αºªαº¿αºª αªòαªáαª┐αª¿ αª¬αºìαª░αª╢αºìαª¿?',
        questionEn: 'CPC 2020 Hard Question?',
        optionsBn: ['αºº', 'αº¿', 'αº⌐', 'αº¬'],
        correctOptionIndex: 2,
        explanationBn: 'αª¼αºìαª»αª╛αªûαºìαª»αª╛ αª╕αª┐αª¬αª┐αª╕αª┐ αªåαªªαºçαª╢ αº⌐αº»αÑñ',
        legalReference: 'CPC Order 39',
        difficulty: 'hard',
        status: 'published'
      },
      {
        id: 'pyq_penal_2023',
        examYear: 2023,
        subjectId: 'sub_penal',
        questionBn: 'αªªαªúαºìαªíαª¼αª┐αªºαª┐ αº¿αºªαº¿αº⌐ αª«αª╛αª¥αª╛αª░αª┐ αª¬αºìαª░αª╢αºìαª¿?',
        questionEn: 'Penal Code 2023 Medium Question?',
        optionsBn: ['αºº', 'αº¿', 'αº⌐', 'αº¬'],
        correctOptionIndex: 0,
        explanationBn: 'αª¼αºìαª»αª╛αªûαºìαª»αª╛ αªªαªúαºìαªíαª¼αª┐αªºαª┐ αªºαª╛αª░αª╛ αº⌐αºªαºªαÑñ',
        legalReference: 'PC Sec 300',
        difficulty: 'medium',
        status: 'published'
      },
      {
        id: 'pyq_cpc_draft_2024',
        examYear: 2024,
        subjectId: 'sub_cpc',
        questionBn: 'αªûαª╕αªíαª╝αª╛ αª¬αºìαª░αª╢αºìαª¿ (αª¢αª╛αªñαºìαª░αºçαª░ αªªαºçαªûαª╛ αªëαªÜαª┐αªñ αª¿αª»αª╝)',
        optionsBn: ['αºº', 'αº¿', 'αº⌐', 'αº¬'],
        correctOptionIndex: 3,
        explanationBn: 'αªùαºïαª¬αª¿ αª¼αºìαª»αª╛αªûαºìαª»αª╛',
        difficulty: 'medium',
        status: 'draft'
      }
    ];

    for (const q of seedQuestions) {
      const res = await handler(
        new Request('https://api.example.com/api/admin/previous-year-bank', {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(q)
        }),
        env
      );
      assert.equal(res.status, 200);
    }

    // Even if a corrupt <2012 row were ever directly in D1 cache, practice routes strictly exclude exam_year < 2012
    await db
      .prepare(
        `INSERT INTO previous_year_questions_cache (
           id, exam_year, subject_id, topic_id, question_bn, question_en,
           options_bn_json, options_en_json, legal_reference, difficulty, status,
           created_at, updated_at, synced_version
         ) VALUES ('pyq_legacy_2010', 2010, 'sub_cpc', '', 'Legacy 2010', 'Legacy 2010', '["a","b","c","d"]', '["a","b","c","d"]', '', 'easy', 'published', '2026-01-01', '2026-01-01', '1')`
      )
      .run();

    // Establish Student A & Student B sessions
    const sessARes = await handler(
      new Request('https://api.example.com/api/auth/session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentAToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'StudentA/1.0' })
      }),
      env
    );
    const { sessionId: sessionA } = (await sessARes.json()) as { sessionId: string };

    const sessBRes = await handler(
      new Request('https://api.example.com/api/auth/session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentBToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'StudentB/1.0' })
      }),
      env
    );
    const { sessionId: sessionB } = (await sessBRes.json()) as { sessionId: string };

    // Unauthenticated & missing session checks
    assert.equal(
      (await handler(new Request('https://api.example.com/api/previous-year-practice/meta'), env)).status,
      401
    );
    assert.equal(
      (
        await handler(
          new Request('https://api.example.com/api/previous-year-practice/meta', {
            headers: { Authorization: `Bearer ${studentAToken}` }
          }),
          env
        )
      ).status,
      401
    );

    // 1. Metadata endpoint counts only published >= 2012 questions
    const metaRes = await handler(
      new Request('https://api.example.com/api/previous-year-practice/meta', {
        headers: { Authorization: `Bearer ${studentAToken}`, 'x-session-id': sessionA }
      }),
      env
    );
    assert.equal(metaRes.status, 200);
    const metaJson = (await metaRes.json()) as any;
    assert.equal(metaJson.totalPublished, 3);
    assert.deepEqual(metaJson.availableYears, [2023, 2022, 2020]);
    assert.equal(metaJson.subjectCounts['sub_cpc'], 2);
    assert.equal(metaJson.subjectCounts['sub_penal'], 1);

    // 2. Questions endpoint: filtering & strict zero answer-key leakage
    const allQRes = await handler(
      new Request('https://api.example.com/api/previous-year-practice/questions?subjectId=all&years=all', {
        headers: { Authorization: `Bearer ${studentAToken}`, 'x-session-id': sessionA }
      }),
      env
    );
    assert.equal(allQRes.status, 200);
    const allQJson = (await allQRes.json()) as { questions: Array<Record<string, unknown>>; total: number };
    assert.equal(allQJson.total, 3);
    assert.ok(!allQJson.questions.some(q => q.id === 'pyq_cpc_draft_2024' || q.id === 'pyq_legacy_2010'));
    for (const q of allQJson.questions) {
      assert.equal(q.correctOptionIndex, undefined, 'Pre-submit PYQ question must NOT leak correctOptionIndex');
      assert.equal(q.explanationBn, undefined, 'Pre-submit PYQ question must NOT leak explanationBn');
      assert.equal(q.explanationEn, undefined, 'Pre-submit PYQ question must NOT leak explanationEn');
    }

    // Single year & multi-year & difficulty filtering
    const singleYrRes = await handler(
      new Request('https://api.example.com/api/previous-year-practice/questions?subjectId=sub_cpc&year=2022', {
        headers: { Authorization: `Bearer ${studentAToken}`, 'x-session-id': sessionA }
      }),
      env
    );
    const singleYrJson = (await singleYrRes.json()) as { questions: Array<{ id: string }> };
    assert.deepEqual(singleYrJson.questions.map(q => q.id), ['pyq_cpc_2022']);

    const multiYrRes = await handler(
      new Request('https://api.example.com/api/previous-year-practice/questions?years=2022,2020&difficulty=hard', {
        headers: { Authorization: `Bearer ${studentAToken}`, 'x-session-id': sessionA }
      }),
      env
    );
    const multiYrJson = (await multiYrRes.json()) as { questions: Array<{ id: string }> };
    assert.deepEqual(multiYrJson.questions.map(q => q.id), ['pyq_cpc_2020']);

    // Invalid pre-2012 year query rejected
    const badYrRes = await handler(
      new Request('https://api.example.com/api/previous-year-practice/questions?years=2011', {
        headers: { Authorization: `Bearer ${studentAToken}`, 'x-session-id': sessionA }
      }),
      env
    );
    assert.equal(badYrRes.status, 400);

    // 3. Pre-submission instant check endpoint is disabled (must NOT leak answer keys or explanations)
    const checkBlockedRes = await handler(
      new Request('https://api.example.com/api/previous-year-practice/check', {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentAToken}`, 'x-session-id': sessionA, 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId: 'pyq_cpc_2022', selectedOption: 1 })
      }),
      env
    );
    assert.equal(checkBlockedRes.status, 404);
    const checkBlockedJson = (await checkBlockedRes.json()) as Record<string, unknown>;
    assert.equal(checkBlockedJson.correctOptionIndex, undefined);
    assert.equal(checkBlockedJson.isCorrect, undefined);
    assert.equal(checkBlockedJson.explanationBn, undefined);
    assert.equal(checkBlockedJson.explanationEn, undefined);
    assert.equal(checkBlockedJson.legalReference, undefined);

    const checkDraftRes = await handler(
      new Request('https://api.example.com/api/previous-year-practice/check', {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentAToken}`, 'x-session-id': sessionA, 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId: 'pyq_cpc_draft_2024', selectedOption: 3 })
      }),
      env
    );
    assert.equal(checkDraftRes.status, 404);

    // 4. Submit practice attempt (+1 correct, -0.25 wrong): 1 correct + 1 wrong out of 2 = 0.75 netScore, 50% accuracy
    const attemptRes = await handler(
      new Request('https://api.example.com/api/previous-year-practice/attempts', {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentAToken}`, 'x-session-id': sessionA, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subjectId: 'sub_cpc',
          years: [2022, 2020],
          totalQuestionsPool: 2,
          answers: {
            pyq_cpc_2022: 1, // correct (+1)
            pyq_cpc_2020: 0  // incorrect (correct is 2 => -0.25)
          }
        })
      }),
      env
    );
    assert.equal(attemptRes.status, 200);
    const attemptJson = (await attemptRes.json()) as any;
    assert.equal(attemptJson.attempt.correctCount, 1);
    assert.equal(attemptJson.attempt.incorrectCount, 1);
    assert.equal(attemptJson.attempt.unansweredCount, 0);
    assert.equal(attemptJson.attempt.netScore, 0.75);
    assert.equal(attemptJson.attempt.accuracyPercentage, 50);
    assert.equal(attemptJson.attempt.items.length, 2);
    assert.equal(attemptJson.attempt.items[0].correctOptionIndex, 1);
    assert.equal(attemptJson.attempt.items[0].isCorrect, true);
    assert.equal(attemptJson.attempt.items[0].explanationBn, 'αª¼αºìαª»αª╛αªûαºìαª»αª╛ αª╕αª┐αª¬αª┐αª╕αª┐ αªºαª╛αª░αª╛ αººαººαÑñ');

    // Meta userStats updated for Student A only
    const metaAfterRes = await handler(
      new Request('https://api.example.com/api/previous-year-practice/meta', {
        headers: { Authorization: `Bearer ${studentAToken}`, 'x-session-id': sessionA }
      }),
      env
    );
    const metaAfterJson = (await metaAfterRes.json()) as any;
    assert.equal(metaAfterJson.userStats.totalAttempts, 1);
    assert.equal(metaAfterJson.userStats.totalCorrect, 1);
    assert.equal(metaAfterJson.userStats.accuracy, 50);

    // 5. History isolation: Student A sees 1 attempt; Student B sees 0 and gets 403 on Student A's attempt ID
    const histARes = await handler(
      new Request('https://api.example.com/api/previous-year-practice/history', {
        headers: { Authorization: `Bearer ${studentAToken}`, 'x-session-id': sessionA }
      }),
      env
    );
    const histAJson = (await histARes.json()) as any;
    assert.equal(histAJson.attempts.length, 1);
    assert.equal(histAJson.attempts[0].id, attemptJson.attempt.id);

    const histBRes = await handler(
      new Request('https://api.example.com/api/previous-year-practice/history', {
        headers: { Authorization: `Bearer ${studentBToken}`, 'x-session-id': sessionB }
      }),
      env
    );
    const histBJson = (await histBRes.json()) as any;
    assert.equal(histBJson.attempts.length, 0);

    const crossHistRes = await handler(
      new Request(`https://api.example.com/api/previous-year-practice/history/${attemptJson.attempt.id}`, {
        headers: { Authorization: `Bearer ${studentBToken}`, 'x-session-id': sessionB }
      }),
      env
    );
    assert.equal(crossHistRes.status, 403);

    // 6. Main 3,000-question bank and immutable snapshots remain untouched
    const mainQRow = await db.prepare(`SELECT question_bn FROM question_bank_cache WHERE id = 'main_3000_q1'`).first<{ question_bn: string }>();
    assert.equal(mainQRow?.question_bn, 'Main 3000 Question');
    const snapRow = await db.prepare(`SELECT payload_json FROM edge_exam_question_snapshots WHERE snapshot_id = 'snap_imm_1'`).first<{ payload_json: string }>();
    assert.ok(snapRow?.payload_json.includes('Immutable Snapshot Q'));
  });

  test('2. Express parity: server.ts serves PYQ practice meta, sanitized questions, blocks pre-submit check, scores attempts, and enforces cross-user isolation', async () => {
    const fakeDb = new FakeAdminFirestore();
    const STUDENT_A = 'pyq_exp_student_a';
    const STUDENT_B = 'pyq_exp_student_b';

    fakeDb.rawSet('previousYearQuestions/exp_pyq_1', {
      id: 'exp_pyq_1',
      examYear: 2021,
      subjectId: 'sub_sra',
      questionBn: 'αª╕αºüαª¿αª┐αª░αºìαªªαª┐αª╖αºìαªƒ αª¬αºìαª░αªñαª┐αªòαª╛αª░ αªåαªçαª¿ αªºαª╛αª░αª╛ αººαº¿?',
      questionEn: 'Specific Relief Act Sec 12?',
      optionsBn: ['αªò', 'αªû', 'αªù', 'αªÿ'],
      difficulty: 'medium',
      status: 'published',
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z'
    });
    fakeDb.rawSet('previousYearQuestionKeys/exp_pyq_1', {
      correctOptionIndex: 2,
      explanationBn: 'αªºαª╛αª░αª╛ αººαº¿ αªàαª¿αºüαª»αª╛αºƒαºÇ αªÜαºüαªòαºìαªñαª┐ αª¬αºìαª░αª¼αª▓αºçαª░ αªíαª┐αªòαºìαª░αª┐αÑñ',
      explanationEn: 'Sec 12 specific performance.',
      legalReference: 'SRA Sec 12'
    });
    fakeDb.rawSet('previousYearQuestions/exp_pyq_draft', {
      id: 'exp_pyq_draft',
      examYear: 2022,
      subjectId: 'sub_sra',
      questionBn: 'αªûαª╕αªíαª╝αª╛ αª¬αºìαª░αª╢αºìαª¿',
      optionsBn: ['αºº', 'αº¿', 'αº⌐', 'αº¬'],
      difficulty: 'easy',
      status: 'draft',
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z'
    });

    const futureExp = new Date(Date.now() + 86_400_000 * 30).toISOString();
    fakeDb.rawSet('subscriptions/sub_exp_a', { userId: STUDENT_A, packageId: 'pkg_long_course', status: 'active', expiresAt: futureExp });
    fakeDb.rawSet('subscriptions/sub_exp_b', { userId: STUDENT_B, packageId: 'pkg_exam_pass', status: 'active', expiresAt: futureExp });

    const tokens: Record<string, DecodedAuthUser> = {
      tok_a: { uid: STUDENT_A, email: 'a@test.com', emailVerified: true, name: 'Student A' },
      tok_b: { uid: STUDENT_B, email: 'b@test.com', emailVerified: true, name: 'Student B' }
    };

    const { app } = createSanadPrepApp({
      firestoreDb: fakeDb as unknown as Firestore,
      isProduction: true,
      rateLimitOverrides: { globalMax: 1000 },
      tokenVerifier: async t => {
        if (!tokens[t]) throw new Error('Invalid');
        return tokens[t];
      }
    });

    const srv = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => srv.once('listening', resolve));
    const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

    try {
      const sARes = await fetch(`${baseUrl}/api/auth/session`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'Test' })
      });
      const { sessionId: sidA } = (await sARes.json()) as { sessionId: string };

      const sBRes = await fetch(`${baseUrl}/api/auth/session`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_b', 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'Test' })
      });
      const { sessionId: sidB } = (await sBRes.json()) as { sessionId: string };

      const qRes = await fetch(`${baseUrl}/api/previous-year-practice/questions?subjectId=sub_sra&years=2021`, {
        headers: { Authorization: 'Bearer tok_a', 'x-session-id': sidA }
      });
      assert.equal(qRes.status, 200);
      const qJson = (await qRes.json()) as { questions: Array<Record<string, unknown>> };
      assert.equal(qJson.questions.length, 1);
      assert.equal(qJson.questions[0].id, 'exp_pyq_1');
      assert.equal(qJson.questions[0].correctOptionIndex, undefined);
      assert.equal(qJson.questions[0].explanationBn, undefined);
      assert.equal(qJson.questions[0].explanationEn, undefined);

      const chkRes = await fetch(`${baseUrl}/api/previous-year-practice/check`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_a', 'x-session-id': sidA, 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId: 'exp_pyq_1', selectedOption: 2 })
      });
      assert.equal(chkRes.status, 404);
      const chkJson = (await chkRes.json()) as Record<string, unknown>;
      assert.equal(chkJson.isCorrect, undefined);
      assert.equal(chkJson.correctOptionIndex, undefined);
      assert.equal(chkJson.explanationBn, undefined);
      assert.equal(chkJson.explanationEn, undefined);
      assert.equal(chkJson.legalReference, undefined);

      const attRes = await fetch(`${baseUrl}/api/previous-year-practice/attempts`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_a', 'x-session-id': sidA, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subjectId: 'sub_sra',
          answers: { exp_pyq_1: 2 }
        })
      });
      assert.equal(attRes.status, 200);
      const attJson = (await attRes.json()) as any;
      assert.equal(attJson.attempt.netScore, 1);
      assert.equal(attJson.attempt.items[0].correctOptionIndex, 2);
      assert.equal(attJson.attempt.items[0].isCorrect, true);
      assert.equal(attJson.attempt.items[0].explanationBn, 'αªºαª╛αª░αª╛ αººαº¿ αªàαª¿αºüαª»αª╛αºƒαºÇ αªÜαºüαªòαºìαªñαª┐ αª¬αºìαª░αª¼αª▓αºçαª░ αªíαª┐αªòαºìαª░αª┐αÑñ');

      const crossRes = await fetch(`${baseUrl}/api/previous-year-practice/history/${attJson.attempt.id}`, {
        headers: { Authorization: 'Bearer tok_b', 'x-session-id': sidB }
      });
      assert.equal(crossRes.status, 403);
    } finally {
      await new Promise<void>(resolve => srv.close(() => resolve()));
    }
  });

  test('3. Security hardening (Worker): ignores manipulated totalQuestionsPool, derives server totals from matching filter, and rejects filter mismatches or duplicate/inconsistent answers', async () => {
    const db = await createMigratedD1();
    const authKeys = await generateRs256Keypair('kid_pyq_sec_w');
    const stub = createFakeFirestoreRest();
    const fixedNowMs = Date.UTC(2026, 10, 30, 12, 0, 0);

    const env: WorkerEnv = {
      DB: db,
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_DATABASE_ID: EXPECTED_FIREBASE_DATABASE_ID,
      ENVIRONMENT: 'production'
    };

    const handler = createWorkerHandler({
      fetchImpl: stub.stubFetch,
      jwksFetcher: async () => ({ keys: [authKeys.jwk], maxAgeSeconds: 300 }),
      nowMsFn: () => fixedNowMs
    });

    const ownerToken = await signJwt(
      authKeys.privateKey,
      authKeys.kid,
      makeJwtClaims(OWNER_ADMIN_UID, OWNER_ADMIN_EMAIL, fixedNowMs)
    );
    const studentToken = await signJwt(
      authKeys.privateKey,
      authKeys.kid,
      makeJwtClaims('student_pyq_sec_w', 'secw@example.com', fixedNowMs)
    );
    stub.seedDoc('subscriptions', 'sub_sec_w', {
      userId: 'student_pyq_sec_w',
      packageId: 'pkg_long_course',
      status: 'active',
      expiresAt: new Date(fixedNowMs + 86_400_000 * 30).toISOString()
    });

    const seed = [
      {
        id: 'pyq_sec_cpc_2022_a',
        examYear: 2022,
        subjectId: 'sub_cpc',
        questionBn: 'αª╕αª┐αª¬αª┐αª╕αª┐ αº¿αºªαº¿αº¿ αª¬αºìαª░αª╢αºìαª¿ αªò',
        optionsBn: ['αªò', 'αªû', 'αªù', 'αªÿ'],
        correctOptionIndex: 1,
        explanationBn: 'αª¼αºìαª»αª╛αªûαºìαª»αª╛ αªò',
        difficulty: 'easy',
        status: 'published'
      },
      {
        id: 'pyq_sec_cpc_2022_b',
        examYear: 2022,
        subjectId: 'sub_cpc',
        questionBn: 'αª╕αª┐αª¬αª┐αª╕αª┐ αº¿αºªαº¿αº¿ αª¬αºìαª░αª╢αºìαª¿ αªû',
        optionsBn: ['αªò', 'αªû', 'αªù', 'αªÿ'],
        correctOptionIndex: 0,
        explanationBn: 'αª¼αºìαª»αª╛αªûαºìαª»αª╛ αªû',
        difficulty: 'medium',
        status: 'published'
      },
      {
        id: 'pyq_sec_cpc_2020_a',
        examYear: 2020,
        subjectId: 'sub_cpc',
        questionBn: 'αª╕αª┐αª¬αª┐αª╕αª┐ αº¿αºªαº¿αºª αª¬αºìαª░αª╢αºìαª¿',
        optionsBn: ['αªò', 'αªû', 'αªù', 'αªÿ'],
        correctOptionIndex: 2,
        explanationBn: 'αª¼αºìαª»αª╛αªûαºìαª»αª╛ αªù',
        difficulty: 'hard',
        status: 'published'
      },
      {
        id: 'pyq_sec_penal_2022_a',
        examYear: 2022,
        subjectId: 'sub_penal',
        questionBn: 'αªªαªúαºìαªíαª¼αª┐αªºαª┐ αº¿αºªαº¿αº¿ αª¬αºìαª░αª╢αºìαª¿',
        optionsBn: ['αªò', 'αªû', 'αªù', 'αªÿ'],
        correctOptionIndex: 3,
        explanationBn: 'αª¼αºìαª»αª╛αªûαºìαª»αª╛ αªÿ',
        difficulty: 'medium',
        status: 'published'
      },
      {
        id: 'pyq_sec_cpc_2022_draft',
        examYear: 2022,
        subjectId: 'sub_cpc',
        questionBn: 'αªûαª╕αªíαª╝αª╛ αª¬αºìαª░αª╢αºìαª¿',
        optionsBn: ['αªò', 'αªû', 'αªù', 'αªÿ'],
        correctOptionIndex: 0,
        explanationBn: 'αª¼αºìαª»αª╛αªûαºìαª»αª╛',
        difficulty: 'easy',
        status: 'draft'
      }
    ];

    for (const q of seed) {
      const r = await handler(
        new Request('https://api.example.com/api/admin/previous-year-bank', {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(q)
        }),
        env
      );
      assert.equal(r.status, 200);
    }

    const sessRes = await handler(
      new Request('https://api.example.com/api/auth/session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'SecTest' })
      }),
      env
    );
    const { sessionId } = (await sessRes.json()) as { sessionId: string };

    // A. Manipulated totalQuestionsPool (too small OR inflated) is completely ignored;
    // server computes totalQuestions = 3 (matching sub_cpc across [2022, 2020], excluding draft & penal)
    for (const fakePool of [1, 999, -5]) {
      const attRes = await handler(
        new Request('https://api.example.com/api/previous-year-practice/attempts', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${studentToken}`,
            'x-session-id': sessionId,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            subjectId: 'sub_cpc',
            years: [2022, 2020],
            totalQuestionsPool: fakePool,
            answers: { pyq_sec_cpc_2022_a: 1 }
          })
        }),
        env
      );
      assert.equal(attRes.status, 200);
      const attJson = (await attRes.json()) as { attempt: PreviousYearPracticeAttempt };
      assert.equal(attJson.attempt.totalQuestions, 3);
      assert.equal(attJson.attempt.unansweredCount, 2);
      assert.equal(attJson.attempt.correctCount, 1);
      assert.equal(attJson.attempt.incorrectCount, 0);
      assert.equal(attJson.attempt.netScore, 1);
      assert.equal(attJson.attempt.accuracyPercentage, 100);
    }

    // Single-year filter computes totalQuestions = 2 for sub_cpc + [2022]
    const singleYrRes = await handler(
      new Request('https://api.example.com/api/previous-year-practice/attempts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'x-session-id': sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          subjectId: 'sub_cpc',
          years: [2022],
          totalQuestionsPool: 100,
          answers: { pyq_sec_cpc_2022_a: 1 }
        })
      }),
      env
    );
    assert.equal(singleYrRes.status, 200);
    const singleYrJson = (await singleYrRes.json()) as { attempt: PreviousYearPracticeAttempt };
    assert.equal(singleYrJson.attempt.totalQuestions, 2);
    assert.equal(singleYrJson.attempt.unansweredCount, 1);

    // B. Reject question from wrong subject, wrong year, or draft/non-existent ID
    const wrongSubjectRes = await handler(
      new Request('https://api.example.com/api/previous-year-practice/attempts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'x-session-id': sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          subjectId: 'sub_cpc',
          years: [2022],
          answers: { pyq_sec_penal_2022_a: 3 }
        })
      }),
      env
    );
    assert.equal(wrongSubjectRes.status, 400);

    const wrongYearRes = await handler(
      new Request('https://api.example.com/api/previous-year-practice/attempts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'x-session-id': sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          subjectId: 'sub_cpc',
          years: [2022],
          answers: { pyq_sec_cpc_2020_a: 2 }
        })
      }),
      env
    );
    assert.equal(wrongYearRes.status, 400);

    const draftQuestionRes = await handler(
      new Request('https://api.example.com/api/previous-year-practice/attempts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'x-session-id': sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          subjectId: 'sub_cpc',
          years: [2022],
          answers: { pyq_sec_cpc_2022_draft: 0 }
        })
      }),
      env
    );
    assert.equal(draftQuestionRes.status, 400);

    // C. Reject duplicate raw JSON keys, untrimmed keys, and coerced/non-integer answer values
    const duplicateKeyRes = await handler(
      new Request('https://api.example.com/api/previous-year-practice/attempts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'x-session-id': sessionId,
          'Content-Type': 'application/json'
        },
        body: '{"subjectId":"sub_cpc","years":[2022],"answers":{"pyq_sec_cpc_2022_a":1,"pyq_sec_cpc_2022_a":2}}'
      }),
      env
    );
    assert.equal(duplicateKeyRes.status, 400);

    const untrimmedKeyRes = await handler(
      new Request('https://api.example.com/api/previous-year-practice/attempts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'x-session-id': sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          subjectId: 'sub_cpc',
          years: [2022],
          answers: { ' pyq_sec_cpc_2022_a ': 1 }
        })
      }),
      env
    );
    assert.equal(untrimmedKeyRes.status, 400);

    for (const badOpt of [null, false, '1', 4, -1]) {
      const badOptRes = await handler(
        new Request('https://api.example.com/api/previous-year-practice/attempts', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${studentToken}`,
            'x-session-id': sessionId,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            subjectId: 'sub_cpc',
            years: [2022],
            answers: { pyq_sec_cpc_2022_a: badOpt }
          })
        }),
        env
      );
      assert.equal(badOptRes.status, 400);
    }
  });

  test('4. Security hardening (Express): ignores manipulated totalQuestionsPool, derives server totals from matching filter, and rejects mismatched or duplicate/inconsistent answers', async () => {
    const fakeDb = new FakeAdminFirestore();
    const STUDENT_ID = 'pyq_sec_exp_student';

    fakeDb.rawSet('previousYearQuestions/exp_sec_sra_2021', {
      id: 'exp_sec_sra_2021',
      examYear: 2021,
      subjectId: 'sub_sra',
      questionBn: 'αªÅαª╕αªåαª░αªÅ αº¿αºªαº¿αºº αª¬αºìαª░αª╢αºìαª¿ αºº',
      optionsBn: ['αªò', 'αªû', 'αªù', 'αªÿ'],
      difficulty: 'medium',
      status: 'published',
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z'
    });
    fakeDb.rawSet('previousYearQuestionKeys/exp_sec_sra_2021', {
      correctOptionIndex: 2,
      explanationBn: 'αª¼αºìαª»αª╛αªûαºìαª»αª╛ αºº',
      legalReference: 'SRA Sec 12'
    });
    fakeDb.rawSet('previousYearQuestions/exp_sec_sra_2022', {
      id: 'exp_sec_sra_2022',
      examYear: 2022,
      subjectId: 'sub_sra',
      questionBn: 'αªÅαª╕αªåαª░αªÅ αº¿αºªαº¿αº¿ αª¬αºìαª░αª╢αºìαª¿ αº¿',
      optionsBn: ['αªò', 'αªû', 'αªù', 'αªÿ'],
      difficulty: 'easy',
      status: 'published',
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z'
    });
    fakeDb.rawSet('previousYearQuestionKeys/exp_sec_sra_2022', {
      correctOptionIndex: 0,
      explanationBn: 'αª¼αºìαª»αª╛αªûαºìαª»αª╛ αº¿',
      legalReference: 'SRA Sec 9'
    });
    fakeDb.rawSet('previousYearQuestions/exp_sec_cpc_2021', {
      id: 'exp_sec_cpc_2021',
      examYear: 2021,
      subjectId: 'sub_cpc',
      questionBn: 'αª╕αª┐αª¬αª┐αª╕αª┐ αº¿αºªαº¿αºº',
      optionsBn: ['αªò', 'αªû', 'αªù', 'αªÿ'],
      difficulty: 'easy',
      status: 'published',
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z'
    });
    fakeDb.rawSet('previousYearQuestionKeys/exp_sec_cpc_2021', {
      correctOptionIndex: 1,
      explanationBn: 'αª¼αºìαª»αª╛αªûαºìαª»αª╛ αª╕αª┐αª¬αª┐αª╕αª┐',
      legalReference: 'CPC Sec 9'
    });

    fakeDb.rawSet('subscriptions/sub_sec_exp', {
      userId: STUDENT_ID,
      packageId: 'pkg_long_course',
      status: 'active',
      expiresAt: new Date(Date.now() + 86_400_000 * 30).toISOString()
    });

    const { app } = createSanadPrepApp({
      firestoreDb: fakeDb as unknown as Firestore,
      isProduction: true,
      rateLimitOverrides: { globalMax: 1000 },
      tokenVerifier: async t => {
        if (t !== 'tok_sec_exp') throw new Error('Invalid');
        return { uid: STUDENT_ID, email: 'secexp@test.com', emailVerified: true, name: 'Sec Exp' };
      }
    });

    const srv = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => srv.once('listening', resolve));
    const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

    try {
      const sRes = await fetch(`${baseUrl}/api/auth/session`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_sec_exp', 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceInfo: 'Test' })
      });
      const { sessionId } = (await sRes.json()) as { sessionId: string };

      const tamperedRes = await fetch(`${baseUrl}/api/previous-year-practice/attempts`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok_sec_exp',
          'x-session-id': sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          subjectId: 'sub_sra',
          years: [2021, 2022],
          totalQuestionsPool: 999,
          answers: { exp_sec_sra_2021: 2 }
        })
      });
      assert.equal(tamperedRes.status, 200);
      const tamperedJson = (await tamperedRes.json()) as { attempt: PreviousYearPracticeAttempt };
      assert.equal(tamperedJson.attempt.totalQuestions, 2);
      assert.equal(tamperedJson.attempt.unansweredCount, 1);
      assert.equal(tamperedJson.attempt.correctCount, 1);
      assert.equal(tamperedJson.attempt.netScore, 1);
      assert.equal(tamperedJson.attempt.accuracyPercentage, 100);

      const mismatchYearRes = await fetch(`${baseUrl}/api/previous-year-practice/attempts`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok_sec_exp',
          'x-session-id': sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          subjectId: 'sub_sra',
          years: [2021],
          answers: { exp_sec_sra_2022: 0 }
        })
      });
      assert.equal(mismatchYearRes.status, 400);

      const mismatchSubRes = await fetch(`${baseUrl}/api/previous-year-practice/attempts`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok_sec_exp',
          'x-session-id': sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          subjectId: 'sub_sra',
          years: [2021],
          answers: { exp_sec_cpc_2021: 1 }
        })
      });
      assert.equal(mismatchSubRes.status, 400);

      const dupKeyRes = await fetch(`${baseUrl}/api/previous-year-practice/attempts`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok_sec_exp',
          'x-session-id': sessionId,
          'Content-Type': 'application/json'
        },
        body: '{"subjectId":"sub_sra","years":[2021],"answers":{"exp_sec_sra_2021":2,"exp_sec_sra_2021":1}}'
      });
      assert.equal(dupKeyRes.status, 400);

      const badOptRes = await fetch(`${baseUrl}/api/previous-year-practice/attempts`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok_sec_exp',
          'x-session-id': sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          subjectId: 'sub_sra',
          years: [2021],
          answers: { exp_sec_sra_2021: false }
        })
      });
      assert.equal(badOptRes.status, 400);
    } finally {
      await new Promise<void>(resolve => srv.close(() => resolve()));
    }
  });
});

