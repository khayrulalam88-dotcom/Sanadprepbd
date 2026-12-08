import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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
import {
  findSubscriptionByTrxIdD1,
  getPaymentRequestD1,
  hasPaymentAuditLogD1,
  listAuditLogsD1,
  upsertPaymentRequestD1
} from '../worker/d1Store.ts';
import { calculateSubscriptionExpiryWorker } from '../worker/paymentsAndAdmin.ts';
import { createWorkerHandler } from '../worker/index.ts';
import { INITIAL_PACKAGES } from '../src/data/initialPackages.ts';
import { createSanadPrepApp, type DecodedAuthUser } from '../server.ts';
import { createMemoryMirror } from '../server/services/firestoreBackend.ts';
import {
  isVerifiedOwnerAccount,
  resolveVerifiedOwnerSnapshotFromFirebaseUser
} from '../src/lib/firebase.ts';
import {
  buildUserProfileDocument,
  ensureUserProfileInitialized
} from '../src/lib/profileHelpers.ts';
import {
  isGoogleSignInProvider,
  resolveUnauthorizedAdminLoginSessionAction
} from '../src/lib/adminAuthHelpers.ts';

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
          meta: {
            changes: Number(info.changes),
            last_row_id: Number(info.lastInsertRowid)
          }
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

async function createMigratedTestD1(): Promise<SqliteD1Adapter> {
  const db = new SqliteD1Adapter();
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0001_initial_edge_state.sql'), 'utf-8'));
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0002_question_bank_cache.sql'), 'utf-8'));
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0003_keyless_edge_collections.sql'), 'utf-8'));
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

function createFirestoreStub() {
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

  let commitCount = 0;

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method || 'GET').toUpperCase();
    assert.ok(url.startsWith(expectedPrefix), `Unexpected Firestore URL: ${url}`);
    const restPath = url.slice(expectedPrefix.length);

    if (restPath === ':commit' && method === 'POST') {
      commitCount++;
      const parsed = JSON.parse(String(init?.body || '{}')) as {
        writes?: Array<{
          update?: { name: string; fields?: Record<string, any> };
          updateMask?: { fieldPaths?: string[] };
          currentDocument?: { exists?: boolean };
        }>;
      };

      for (const write of parsed.writes || []) {
        if (write.update) {
          const [col, rawId] = write.update.name.split('/documents/')[1].split('/');
          const docId = decodeURIComponent(rawId);
          const colMap = getCol(col);
          const existing = colMap.get(docId);

          if (write.currentDocument?.exists === false && existing) {
            return new Response(
              JSON.stringify({ error: { code: 409, status: 'ALREADY_EXISTS', message: 'Doc already exists' } }),
              { status: 409, headers: { 'Content-Type': 'application/json' } }
            );
          }

          const decoded = decodeDocumentFields(write.update.fields || {});
          colMap.set(docId, existing ? { ...existing, ...decoded } : decoded);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (restPath === ':runQuery' && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}')) as {
        structuredQuery?: {
          from?: Array<{ collectionId: string }>;
          where?: {
            fieldFilter?: { field: { fieldPath: string }; value: Record<string, any> };
          };
        };
      };
      const colId = body.structuredQuery?.from?.[0]?.collectionId || '';
      const filter = body.structuredQuery?.where?.fieldFilter;
      const colMap = getCol(colId);
      const out: Array<{ document: { name: string; fields: Record<string, any> } }> = [];
      for (const [docId, data] of colMap.entries()) {
        if (filter) {
          const targetVal = filter.value.stringValue ?? filter.value.integerValue ?? filter.value.booleanValue;
          if (data[filter.field.fieldPath] !== targetVal) continue;
        }
        out.push({
          document: {
            name: `projects/${EXPECTED_FIREBASE_PROJECT_ID}/databases/${EXPECTED_FIREBASE_DATABASE_ID}/documents/${colId}/${docId}`,
            fields: encodeDocumentFields(data) as Record<string, any>
          }
        });
      }
      return new Response(JSON.stringify(out), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (method === 'GET') {
      const [col, rawId] = restPath.replace(/^\//, '').split('/');
      const docId = decodeURIComponent(rawId);
      const data = getCol(col).get(docId);
      if (!data) {
        return new Response(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND' } }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(
        JSON.stringify({
          name: `projects/${EXPECTED_FIREBASE_PROJECT_ID}/databases/${EXPECTED_FIREBASE_DATABASE_ID}/documents/${col}/${docId}`,
          fields: encodeDocumentFields(data),
          updateTime: '2026-11-29T00:00:00.000Z'
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    throw new Error(`Unhandled stub path ${method} ${restPath}`);
  };

  return {
    fetchImpl,
    setDoc,
    getCol,
    getCommitCount: () => commitCount
  };
}

describe('Student/Admin Login Separation & Payment Audit-Log Recovery', () => {
  test('1. GET /api/admin/verify enforces exact Super Admin UID, email, email_verified=true, and google.com provider server-side', async () => {
    clearFirebaseJwksCacheForTests();
    const db = await createMigratedTestD1();
    const stub = createFirestoreStub();
    const kp = await generateRs256Keypair('verify_kid_1');
    const nowSec = Math.floor(Date.now() / 1000);

    const makeToken = (claims: Record<string, unknown>) =>
      signJwt(kp.privateKey, kp.kid, {
        iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
        aud: EXPECTED_FIREBASE_PROJECT_ID,
        iat: nowSec - 60,
        auth_time: nowSec - 60,
        exp: nowSec + 3600,
        ...claims
      });

    const ownerToken = await makeToken({
      sub: OWNER_ADMIN_UID,
      user_id: OWNER_ADMIN_UID,
      email: OWNER_ADMIN_EMAIL,
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' }
    });
    const passwordProviderOwnerToken = await makeToken({
      sub: OWNER_ADMIN_UID,
      user_id: OWNER_ADMIN_UID,
      email: OWNER_ADMIN_EMAIL,
      email_verified: true,
      firebase: { sign_in_provider: 'password' }
    });
    const missingProviderOwnerToken = await makeToken({
      sub: OWNER_ADMIN_UID,
      user_id: OWNER_ADMIN_UID,
      email: OWNER_ADMIN_EMAIL,
      email_verified: true
    });
    const unverifiedOwnerToken = await makeToken({
      sub: OWNER_ADMIN_UID,
      user_id: OWNER_ADMIN_UID,
      email: OWNER_ADMIN_EMAIL,
      email_verified: false,
      firebase: { sign_in_provider: 'google.com' }
    });
    const wrongEmailToken = await makeToken({
      sub: OWNER_ADMIN_UID,
      user_id: OWNER_ADMIN_UID,
      email: 'other@gmail.com',
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' }
    });
    const studentToken = await makeToken({
      sub: 'student_123',
      user_id: 'student_123',
      email: 'student@example.com',
      email_verified: true,
      firebase: { sign_in_provider: 'password' }
    });
    const secondaryAdminToken = await makeToken({
      sub: 'secondary_admin_uid',
      user_id: 'secondary_admin_uid',
      email: OWNER_ADMIN_EMAIL,
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' }
    });

    const env: WorkerEnv = {
      DB: db,
      ENVIRONMENT: 'production',
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_DATABASE_ID: EXPECTED_FIREBASE_DATABASE_ID
    };

    const handler = createWorkerHandler({
      fetchImpl: stub.fetchImpl,
      jwksFetcher: async () => ({ keys: [kp.jwk], maxAgeSeconds: 3600 }),
      nowMsFn: () => nowSec * 1000
    });

    // Unauthenticated -> 401
    const unauthRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/verify'),
      env
    );
    assert.equal(unauthRes.status, 401);

    // Owner signed in with Email/Password -> 403
    const passwordOwnerRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/verify', {
        headers: { Authorization: `Bearer ${passwordProviderOwnerToken}` }
      }),
      env
    );
    assert.equal(passwordOwnerRes.status, 403);

    // Owner token missing firebase.sign_in_provider claim -> 403
    const missingProviderRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/verify', {
        headers: { Authorization: `Bearer ${missingProviderOwnerToken}` }
      }),
      env
    );
    assert.equal(missingProviderRes.status, 403);

    // Owner with email_verified: false -> 403
    const unverifiedRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/verify', {
        headers: { Authorization: `Bearer ${unverifiedOwnerToken}` }
      }),
      env
    );
    assert.equal(unverifiedRes.status, 403);

    // Wrong email -> 403
    const wrongEmailRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/verify', {
        headers: { Authorization: `Bearer ${wrongEmailToken}` }
      }),
      env
    );
    assert.equal(wrongEmailRes.status, 403);

    // Student -> 403 on admin verify, but 200 on student Email/Password session
    const studentRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/verify', {
        headers: { Authorization: `Bearer ${studentToken}` }
      }),
      env
    );
    assert.equal(studentRes.status, 403);

    const studentSessRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/auth/session', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ userName: 'Student Password', deviceInfo: 'Chrome Test' })
      }),
      env
    );
    assert.equal(studentSessRes.status, 200);

    // Secondary admin UID even with owner email + Google -> 403
    const secAdminRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/verify', {
        headers: { Authorization: `Bearer ${secondaryAdminToken}` }
      }),
      env
    );
    assert.equal(secAdminRes.status, 403);

    // Verified Super Admin with Google provider -> 200
    const okRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/verify', {
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as {
      authorized: boolean;
      uid: string;
      email: string;
      emailVerified: boolean;
      signInProvider: string;
      role: string;
    };
    assert.equal(okJson.authorized, true);
    assert.equal(okJson.uid, OWNER_ADMIN_UID);
    assert.equal(okJson.email, OWNER_ADMIN_EMAIL);
    assert.equal(okJson.emailVerified, true);
    assert.equal(okJson.signInProvider, 'google.com');
    assert.equal(okJson.role, 'admin');
  });

  test('2. Payment approval & rejection safely recover missing D1 audit log without duplicate Firestore writes or audit logs', async () => {
    clearFirebaseJwksCacheForTests();
    const db = await createMigratedTestD1();
    const stub = createFirestoreStub();
    const kp = await generateRs256Keypair('pay_audit_kid_1');
    const nowSec = Math.floor(Date.now() / 1000);

    for (const pkg of INITIAL_PACKAGES) {
      stub.setDoc('packages', pkg.id, pkg as unknown as Record<string, unknown>);
    }

    stub.setDoc('paymentRequests', 'trx_AUDITREC01', {
      id: 'trx_AUDITREC01',
      userId: 'student_u1',
      studentName: 'Student One',
      studentPhone: '01700000001',
      method: 'bKash',
      senderNumber: '01700000001',
      transactionId: 'AUDITREC01',
      amount: 150,
      packageId: 'pkg_monthly',
      packageNameBn: 'মাসিক',
      packageNameEn: 'Monthly',
      validityType: 'days',
      durationDays: 30,
      status: 'pending',
      requestedAt: '2026-11-29T00:00:00.000Z'
    });

    stub.setDoc('paymentRequests', 'trx_REJECTREC01', {
      id: 'trx_REJECTREC01',
      userId: 'student_u2',
      studentName: 'Student Two',
      studentPhone: '01700000002',
      method: 'Nagad',
      senderNumber: '01700000002',
      transactionId: 'REJECTREC01',
      amount: 150,
      packageId: 'pkg_monthly',
      packageNameBn: 'মাসিক',
      packageNameEn: 'Monthly',
      validityType: 'days',
      durationDays: 30,
      status: 'pending',
      requestedAt: '2026-11-29T00:00:00.000Z'
    });

    const ownerToken = await signJwt(kp.privateKey, kp.kid, {
      iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
      aud: EXPECTED_FIREBASE_PROJECT_ID,
      iat: nowSec - 60,
      auth_time: nowSec - 60,
      exp: nowSec + 3600,
      sub: OWNER_ADMIN_UID,
      user_id: OWNER_ADMIN_UID,
      email: OWNER_ADMIN_EMAIL,
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' }
    });

    let failAuditD1Insert = true;
    const flakyDb: D1Database = {
      prepare(query: string) {
        const stmt = db.prepare(query);
        if (/INSERT INTO edge_audit_logs/i.test(query)) {
          return {
            bind(...values: unknown[]) {
              stmt.bind(...values);
              return this;
            },
            first: stmt.first.bind(stmt),
            all: stmt.all.bind(stmt),
            raw: stmt.raw.bind(stmt),
            async run<T = Record<string, unknown>>() {
              if (failAuditD1Insert) {
                throw new Error('Simulated D1 audit log insert failure');
              }
              return stmt.run<T>();
            }
          };
        }
        return stmt;
      },
      batch: db.batch.bind(db),
      exec: db.exec.bind(db)
    };

    const env: WorkerEnv = {
      DB: flakyDb,
      ENVIRONMENT: 'production',
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_DATABASE_ID: EXPECTED_FIREBASE_DATABASE_ID
    };

    const handler = createWorkerHandler({
      fetchImpl: stub.fetchImpl,
      jwksFetcher: async () => ({ keys: [kp.jwk], maxAgeSeconds: 3600 }),
      nowMsFn: () => nowSec * 1000
    });

    // Step 1: Approve when writeAuditLogD1 fails -> returns 503 D1_SYNC_FAILED_RECOVERY_REQUIRED
    const firstApproveRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/payments/trx_AUDITREC01/approve', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(firstApproveRes.status, 503);
    const firstJson = (await firstApproveRes.json()) as { error: string; d1Synced: boolean };
    assert.equal(firstJson.error, 'D1_SYNC_FAILED_RECOVERY_REQUIRED');
    assert.equal(firstJson.d1Synced, false);
    assert.equal(stub.getCommitCount(), 1);
    assert.equal(stub.getCol('auditLogs').size, 1);
    assert.equal((await getPaymentRequestD1(db, 'trx_AUDITREC01'))?.status, 'approved');
    assert.equal(await hasPaymentAuditLogD1(db, 'PAYMENT_APPROVED', 'AUDITREC01', 'trx_AUDITREC01'), false);

    // Step 2: Retry approval after D1 audit write recovers -> repairs missing D1 audit log cleanly
    failAuditD1Insert = false;
    const retryApproveRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/payments/trx_AUDITREC01/approve', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(retryApproveRes.status, 200);
    const retryJson = (await retryApproveRes.json()) as { success: boolean; recovered: boolean };
    assert.equal(retryJson.success, true);
    assert.equal(retryJson.recovered, true);
    assert.equal(stub.getCommitCount(), 1, 'Recovery must NOT issue extra Firestore commits');
    assert.equal(stub.getCol('auditLogs').size, 1, 'Recovery must NOT duplicate Firestore auditLogs');
    assert.equal(await hasPaymentAuditLogD1(db, 'PAYMENT_APPROVED', 'AUDITREC01', 'trx_AUDITREC01'), true);

    // Step 3: Next retry returns 409 ALREADY_APPROVED
    const replayApproveRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/payments/trx_AUDITREC01/approve', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(replayApproveRes.status, 409);

    // Step 4: Rejection audit log recovery
    failAuditD1Insert = true;
    const firstRejectRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/payments/trx_REJECTREC01/reject', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ reason: 'Invalid TrxID' })
      }),
      env
    );
    assert.equal(firstRejectRes.status, 503);
    assert.equal(await hasPaymentAuditLogD1(db, 'PAYMENT_REJECTED', 'REJECTREC01', 'trx_REJECTREC01'), false);

    failAuditD1Insert = false;
    const retryRejectRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/payments/trx_REJECTREC01/reject', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ reason: 'Invalid TrxID' })
      }),
      env
    );
    assert.equal(retryRejectRes.status, 200);
    const rejectRetryJson = (await retryRejectRes.json()) as { success: boolean; recovered: boolean };
    assert.equal(rejectRetryJson.success, true);
    assert.equal(rejectRetryJson.recovered, true);
    assert.equal(await hasPaymentAuditLogD1(db, 'PAYMENT_REJECTED', 'REJECTREC01', 'trx_REJECTREC01'), true);

    const auditRows = await listAuditLogsD1(db, 20);
    assert.equal(auditRows.filter(a => a.action === 'PAYMENT_APPROVED').length, 1);
    assert.equal(auditRows.filter(a => a.action === 'PAYMENT_REJECTED').length, 1);
  });

  test('3. Frontend UI separation: Student LoginModal is Email/Password-only and /admin-login + AdminPanel enforce Google-only Super Admin gate', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..');
    const loginModal = fs.readFileSync(path.join(repoRoot, 'src/components/LoginModal.tsx'), 'utf8');
    const adminLoginPage = fs.readFileSync(path.join(repoRoot, 'src/components/AdminLoginPage.tsx'), 'utf8');
    const adminPanel = fs.readFileSync(path.join(repoRoot, 'src/components/AdminPanel.tsx'), 'utf8');
    const appTsx = fs.readFileSync(path.join(repoRoot, 'src/App.tsx'), 'utf8');
    const appContext = fs.readFileSync(path.join(repoRoot, 'src/context/AppContext.tsx'), 'utf8');

    // Student LoginModal checks
    assert.equal(loginModal.includes('Sign in with Google'), false);
    assert.equal(loginModal.includes('Continue with Google'), false);
    assert.equal(loginModal.includes('Mobile Number'), false);
    assert.equal(loginModal.includes('Admin Panel'), false);
    assert.equal(loginModal.includes('Sign In'), true);
    assert.equal(loginModal.includes('Sign Up'), true);
    assert.equal(loginModal.includes('Forgot password?'), true);
    assert.equal(loginModal.includes('Resend Email'), true);

    // AdminLoginPage & AdminPanel strict Google-only + 403 UI checks
    assert.equal(adminLoginPage.includes('403 • Access Restricted'), true);
    assert.equal(
      adminLoginPage.includes(
        'This admin panel and question manager are strictly restricted to the verified Super Administrator. Access is forbidden for other accounts.'
      ),
      true
    );
    assert.equal(adminLoginPage.includes('Verify Super Admin via Google'), true);
    assert.equal(adminLoginPage.includes('Return to Student Dashboard'), true);
    assert.equal(/type="password"/.test(adminLoginPage), false);

    assert.equal(adminPanel.includes('403 • Access Restricted'), true);
    assert.equal(
      adminPanel.includes(
        'This admin panel and question manager are strictly restricted to the verified Super Administrator. Access is forbidden for other accounts.'
      ),
      true
    );
    assert.equal(adminPanel.includes('Verify Super Admin via Google'), true);
    assert.equal(adminPanel.includes('Return to Student Dashboard'), true);
    assert.equal(adminPanel.includes('handleAdminLogin'), false);
    assert.equal(adminPanel.includes('adminPasswordInput'), false);

    // App.tsx & AppContext.tsx routing separation
    assert.equal(appTsx.includes("activeScreen === 'admin_login'"), true);
    assert.equal(appTsx.includes('Admin Login'), false);
    assert.equal(appTsx.includes('অ্যাডমিন লগইন'), false);
    assert.equal(appContext.includes("'/admin-login'"), true);
    assert.equal(appContext.includes('apiVerifyAdminAccess'), true);
    assert.equal(appContext.includes('loginAsAdminWithGoogle'), true);
  });

  test('4. Express server.ts enforces Google sign-in provider on /api/admin/verify and validates transactionId + positive amount on payment approval', async () => {
    const mirror = createMemoryMirror();
    mirror.paymentRequests.push(
      {
        id: 'pay_empty_trx',
        userId: 'stu_exp_1',
        studentName: 'Student One',
        studentPhone: '01700000001',
        method: 'bKash',
        senderNumber: '01700000001',
        transactionId: '   ',
        amount: 150,
        packageId: 'pkg_monthly',
        packageTitle: 'মাসিক (Monthly)',
        packageNameBn: 'মাসিক',
        packageNameEn: 'Monthly',
        validityType: 'days',
        durationDays: 30,
        status: 'pending',
        requestedAt: '2026-11-29T00:00:00.000Z'
      },
      {
        id: 'pay_zero_amount',
        userId: 'stu_exp_2',
        studentName: 'Student Two',
        studentPhone: '01700000002',
        method: 'bKash',
        senderNumber: '01700000002',
        transactionId: 'TRXZERO01',
        amount: 0,
        packageId: 'pkg_monthly',
        packageTitle: 'মাসিক (Monthly)',
        packageNameBn: 'মাসিক',
        packageNameEn: 'Monthly',
        validityType: 'days',
        durationDays: 30,
        status: 'pending',
        requestedAt: '2026-11-29T00:00:00.000Z'
      },
      {
        id: 'pay_negative_amount',
        userId: 'stu_exp_3',
        studentName: 'Student Three',
        studentPhone: '01700000003',
        method: 'Nagad',
        senderNumber: '01700000003',
        transactionId: 'TRXNEG01',
        amount: -100,
        packageId: 'pkg_monthly',
        packageTitle: 'মাসিক (Monthly)',
        packageNameBn: 'মাসিক',
        packageNameEn: 'Monthly',
        validityType: 'days',
        durationDays: 30,
        status: 'pending',
        requestedAt: '2026-11-29T00:00:00.000Z'
      },
      {
        id: 'pay_valid_express',
        userId: 'stu_exp_4',
        studentName: 'Student Four',
        studentPhone: '01700000004',
        method: 'bKash',
        senderNumber: '01700000004',
        transactionId: 'TRXVALID99',
        amount: 150,
        packageId: 'pkg_monthly',
        packageTitle: 'মাসিক (Monthly)',
        packageNameBn: 'মাসিক',
        packageNameEn: 'Monthly',
        validityType: 'days',
        durationDays: 30,
        status: 'pending',
        requestedAt: '2026-11-29T00:00:00.000Z'
      }
    );

    const tokenUsers: Record<string, DecodedAuthUser> = {
      'owner-google': {
        uid: OWNER_ADMIN_UID,
        email: OWNER_ADMIN_EMAIL,
        emailVerified: true,
        signInProvider: 'google.com',
        name: 'Owner Admin'
      },
      'owner-password': {
        uid: OWNER_ADMIN_UID,
        email: OWNER_ADMIN_EMAIL,
        emailVerified: true,
        signInProvider: 'password',
        name: 'Owner Password'
      },
      'owner-missing-provider': {
        uid: OWNER_ADMIN_UID,
        email: OWNER_ADMIN_EMAIL,
        emailVerified: true,
        name: 'Owner Missing Provider'
      },
      'student-password': {
        uid: 'stu_exp_4',
        email: 'student4@example.com',
        emailVerified: true,
        signInProvider: 'password',
        name: 'Student Four'
      }
    };

    const { app } = createSanadPrepApp({
      mirror,
      disableFirestoreWrites: true,
      rateLimitOverrides: { globalMax: 1000 },
      tokenVerifier: async (tok) => {
        const u = tokenUsers[tok];
        if (!u) throw new Error('Invalid test token');
        return u;
      }
    });

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = server.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      // Provider checks on Express /api/admin/verify
      const pwVerify = await fetch(`${baseUrl}/api/admin/verify`, {
        headers: { Authorization: 'Bearer owner-password' }
      });
      assert.equal(pwVerify.status, 403);

      const missingVerify = await fetch(`${baseUrl}/api/admin/verify`, {
        headers: { Authorization: 'Bearer owner-missing-provider' }
      });
      assert.equal(missingVerify.status, 403);

      const stuVerify = await fetch(`${baseUrl}/api/admin/verify`, {
        headers: { Authorization: 'Bearer student-password' }
      });
      assert.equal(stuVerify.status, 403);

      const okVerify = await fetch(`${baseUrl}/api/admin/verify`, {
        headers: { Authorization: 'Bearer owner-google' }
      });
      assert.equal(okVerify.status, 200);
      const okVerifyBody = (await okVerify.json()) as { authorized: boolean; signInProvider?: string };
      assert.equal(okVerifyBody.authorized, true);
      assert.equal(okVerifyBody.signInProvider, 'google.com');

      // Normal student Email/Password authentication still works
      const stuSession = await fetch(`${baseUrl}/api/auth/session`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer student-password',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ userName: 'Student Four' })
      });
      assert.equal(stuSession.status, 200);

      // Owner with password provider rejected on payment approve
      const pwApprove = await fetch(`${baseUrl}/api/admin/payments/pay_valid_express/approve`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner-password' }
      });
      assert.equal(pwApprove.status, 403);

      // Invalid transactionId & non-positive amounts rejected with HTTP 400 INVALID_REQUEST
      for (const badId of ['pay_empty_trx', 'pay_zero_amount', 'pay_negative_amount']) {
        const badRes = await fetch(`${baseUrl}/api/admin/payments/${badId}/approve`, {
          method: 'POST',
          headers: { Authorization: 'Bearer owner-google' }
        });
        assert.equal(badRes.status, 400, `Expected 400 for ${badId}`);
        const badJson = (await badRes.json()) as { error: string };
        assert.equal(badJson.error, 'INVALID_REQUEST', `Expected INVALID_REQUEST for ${badId}`);
      }

      // Valid payment approved cleanly
      const goodRes = await fetch(`${baseUrl}/api/admin/payments/pay_valid_express/approve`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner-google' }
      });
      assert.equal(goodRes.status, 200);
      const goodJson = (await goodRes.json()) as {
        success: boolean;
        paymentRequest: { status: string };
        subscription: { status: string; transactionId: string };
      };
      assert.equal(goodJson.success, true);
      assert.equal(goodJson.paymentRequest.status, 'approved');
      assert.equal(goodJson.subscription.status, 'active');
      assert.equal(goodJson.subscription.transactionId, 'TRXVALID99');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('5. Frontend enforces Google provider for Super Admin and avoids unintended student sessions on unauthorized /admin-login', () => {
    // Provider claim enforcement
    assert.equal(isGoogleSignInProvider('google.com'), true);
    assert.equal(isGoogleSignInProvider('password'), false);
    assert.equal(isGoogleSignInProvider(null), false);

    assert.equal(
      isVerifiedOwnerAccount({
        uid: OWNER_ADMIN_UID,
        email: OWNER_ADMIN_EMAIL,
        emailVerified: true,
        signInProvider: 'google.com'
      }),
      true
    );
    assert.equal(
      isVerifiedOwnerAccount({
        uid: OWNER_ADMIN_UID,
        email: OWNER_ADMIN_EMAIL,
        emailVerified: true,
        signInProvider: 'password'
      }),
      false
    );

    // Unauthorized guest signing in through /admin-login -> clear & sign out (no unintended student session)
    assert.equal(
      resolveUnauthorizedAdminLoginSessionAction({
        hadExistingStudentSession: false,
        previousUserUid: null,
        attemptedUserUid: 'student_guest_1'
      }),
      'clear_and_sign_out'
    );

    // Student switching to a different unauthorized account through /admin-login -> clear & sign out
    assert.equal(
      resolveUnauthorizedAdminLoginSessionAction({
        hadExistingStudentSession: true,
        previousUserUid: 'student_1',
        attemptedUserUid: 'student_other_2'
      }),
      'clear_and_sign_out'
    );

    // Legitimate student already logged in with same UID -> preserve existing student session
    assert.equal(
      resolveUnauthorizedAdminLoginSessionAction({
        hadExistingStudentSession: true,
        previousUserUid: 'student_1',
        attemptedUserUid: 'student_1'
      }),
      'preserve_existing_student_session'
    );

    // Verify AppContext wires provider claim checks and unauthorized cleanup without student-session creation
    const repoRoot = path.resolve(import.meta.dirname, '..');
    const appContext = fs.readFileSync(path.join(repoRoot, 'src/context/AppContext.tsx'), 'utf8');
    assert.equal(appContext.includes('getIdTokenResult'), true);
    assert.equal(appContext.includes('isGoogleSignInProvider'), true);
    assert.equal(appContext.includes('resolveUnauthorizedAdminLoginSessionAction'), true);
    assert.equal(appContext.includes('cleanupUnauthorizedAttempt'), true);
  });

  test('6. Rules & frontend owner helpers strictly require google.com provider without silent bypass', async () => {
    const repoRoot = path.resolve(import.meta.dirname, '..');
    for (const relRulePath of ['firestore.rules', 'firestore.staging.rules']) {
      const rulesText = fs.readFileSync(path.join(repoRoot, relRulePath), 'utf8');
      const ownerFnMatch = rulesText.match(/function isOwnerAccount\(\)\s*\{[\s\S]*?\}/);
      assert.ok(ownerFnMatch, `Expected isOwnerAccount() in ${relRulePath}`);
      assert.equal(
        ownerFnMatch[0].includes("request.auth.token.firebase.sign_in_provider == 'google.com'"),
        true,
        `${relRulePath} isOwnerAccount() must require sign_in_provider == 'google.com'`
      );
    }

    // Missing, null, empty, or non-Google signInProvider must return false even for Owner UID + verified email
    for (const badProvider of [undefined, null, '', 'password', 'anonymous', 'phone', 'GOOGLE.COM']) {
      assert.equal(
        isVerifiedOwnerAccount({
          uid: OWNER_ADMIN_UID,
          email: OWNER_ADMIN_EMAIL,
          emailVerified: true,
          ...(badProvider !== undefined ? { signInProvider: badProvider } : {})
        }),
        false,
        `Expected false for signInProvider=${String(badProvider)}`
      );
    }

    assert.equal(
      isVerifiedOwnerAccount({
        uid: OWNER_ADMIN_UID,
        email: OWNER_ADMIN_EMAIL,
        emailVerified: true,
        signInProvider: 'google.com'
      }),
      true
    );

    // resolveVerifiedOwnerSnapshotFromFirebaseUser verifies ID token claims and fails closed on errors
    const googleSnap = await resolveVerifiedOwnerSnapshotFromFirebaseUser({
      uid: OWNER_ADMIN_UID,
      email: OWNER_ADMIN_EMAIL,
      emailVerified: true,
      getIdTokenResult: async () => ({ signInProvider: 'google.com' })
    });
    assert.equal(isVerifiedOwnerAccount(googleSnap), true);

    const passwordSnap = await resolveVerifiedOwnerSnapshotFromFirebaseUser({
      uid: OWNER_ADMIN_UID,
      email: OWNER_ADMIN_EMAIL,
      emailVerified: true,
      getIdTokenResult: async () => ({ signInProvider: 'password' })
    });
    assert.equal(isVerifiedOwnerAccount(passwordSnap), false);

    const failedClaimSnap = await resolveVerifiedOwnerSnapshotFromFirebaseUser({
      uid: OWNER_ADMIN_UID,
      email: OWNER_ADMIN_EMAIL,
      emailVerified: true,
      getIdTokenResult: async () => {
        throw new Error('token fetch failed');
      }
    });
    assert.equal(failedClaimSnap?.signInProvider, null);
    assert.equal(isVerifiedOwnerAccount(failedClaimSnap), false);
  });

  test('7. Email/Password auth cannot assign/persist admin role and unused loginWithGoogle is removed', async () => {
    const emailOwnerDoc = buildUserProfileDocument({
      authUser: {
        uid: OWNER_ADMIN_UID,
        email: OWNER_ADMIN_EMAIL,
        emailVerified: true,
        signInProvider: 'password'
      },
      allowAdminRole: false
    });
    assert.equal(emailOwnerDoc.role, 'student');

    let updateOwnerCalled = false;
    const persistedDocs: Array<Record<string, unknown>> = [];
    const initRes = await ensureUserProfileInitialized({
      authUser: {
        uid: OWNER_ADMIN_UID,
        email: OWNER_ADMIN_EMAIL,
        emailVerified: true,
        signInProvider: 'password'
      },
      allowAdminRole: false,
      fetchProfileStatus: async () => ({ status: 'missing' }),
      createProfile: async (doc) => {
        persistedDocs.push(doc as unknown as Record<string, unknown>);
      },
      updateOwnerRole: async () => {
        updateOwnerCalled = true;
      }
    });
    assert.equal(initRes.ok, true);
    if (initRes.ok) {
      assert.equal(initRes.profile.role, 'student');
    }
    assert.equal(persistedDocs[0]?.role, 'student');
    assert.equal(updateOwnerCalled, false);

    const repoRoot = path.resolve(import.meta.dirname, '..');
    const appContext = fs.readFileSync(path.join(repoRoot, 'src/context/AppContext.tsx'), 'utf8');
    const firestoreService = fs.readFileSync(path.join(repoRoot, 'src/lib/firestoreService.ts'), 'utf8');
    assert.equal(appContext.includes('loginWithGoogle'), false);
    assert.equal(appContext.includes('googleProvider'), false);
    assert.equal(appContext.includes('allowAdminRole: false'), true);
    assert.equal(firestoreService.includes('allowAdminRole'), true);
  });

  test('8. Unauthorized /admin-login cleanup rejects same-UID owner attempts and provider switches', () => {
    // Attempting /admin-login that ends on ownerAdminUid must ALWAYS sign out, never preserve student session
    assert.equal(
      resolveUnauthorizedAdminLoginSessionAction({
        hadExistingStudentSession: true,
        previousUserUid: OWNER_ADMIN_UID,
        attemptedUserUid: OWNER_ADMIN_UID,
        ownerAdminUid: OWNER_ADMIN_UID,
        previousSignInProvider: 'password',
        attemptedSignInProvider: 'google.com'
      }),
      'clear_and_sign_out'
    );

    // Provider switch from password to google.com even on same non-owner UID must sign out cleanly
    assert.equal(
      resolveUnauthorizedAdminLoginSessionAction({
        hadExistingStudentSession: true,
        previousUserUid: 'student_same_1',
        attemptedUserUid: 'student_same_1',
        ownerAdminUid: OWNER_ADMIN_UID,
        previousSignInProvider: 'password',
        attemptedSignInProvider: 'google.com'
      }),
      'clear_and_sign_out'
    );

    // Same student UID with same provider preserves existing student session
    assert.equal(
      resolveUnauthorizedAdminLoginSessionAction({
        hadExistingStudentSession: true,
        previousUserUid: 'student_same_1',
        attemptedUserUid: 'student_same_1',
        ownerAdminUid: OWNER_ADMIN_UID,
        previousSignInProvider: 'password',
        attemptedSignInProvider: 'password'
      }),
      'preserve_existing_student_session'
    );
  });

  test('9. Express server.ts approve and reject routes match Cloudflare Worker status codes and TrxID checks', async () => {
    const mirror = createMemoryMirror();
    mirror.paymentRequests.push(
      {
        id: 'pay_parity_pending',
        userId: 'stu_parity_1',
        studentName: 'Student Parity 1',
        studentPhone: '01700000101',
        method: 'bKash',
        senderNumber: '01700000101',
        transactionId: 'TRXPARITY01',
        amount: 150,
        packageId: 'pkg_monthly',
        packageTitle: 'Monthly',
        packageNameBn: 'মাসিক',
        packageNameEn: 'Monthly',
        validityType: 'days',
        durationDays: 30,
        status: 'pending',
        requestedAt: '2026-11-29T00:00:00.000Z'
      },
      {
        id: 'pay_parity_rejected',
        userId: 'stu_parity_2',
        studentName: 'Student Parity 2',
        studentPhone: '01700000102',
        method: 'Nagad',
        senderNumber: '01700000102',
        transactionId: 'TRXPARITY02',
        amount: 150,
        packageId: 'pkg_monthly',
        packageTitle: 'Monthly',
        packageNameBn: 'মাসিক',
        packageNameEn: 'Monthly',
        validityType: 'days',
        durationDays: 30,
        status: 'pending',
        requestedAt: '2026-11-29T00:00:00.000Z'
      },
      {
        id: 'pay_parity_sub_dup',
        userId: 'stu_parity_3',
        studentName: 'Student Parity 3',
        studentPhone: '01700000103',
        method: 'bKash',
        senderNumber: '01700000103',
        transactionId: 'TRXSUBDUP01',
        amount: 150,
        packageId: 'pkg_monthly',
        packageTitle: 'Monthly',
        packageNameBn: 'মাসিক',
        packageNameEn: 'Monthly',
        validityType: 'days',
        durationDays: 30,
        status: 'pending',
        requestedAt: '2026-11-29T00:00:00.000Z'
      }
    );
    mirror.subscriptions.push({
      id: 'sub_existing_trx',
      userId: 'stu_existing',
      studentName: 'Existing Sub',
      studentPhone: '01700000999',
      packageId: 'pkg_monthly',
      packageNameBn: 'মাসিক',
      packageNameEn: 'Monthly',
      pricePaid: 150,
      paymentRequestId: 'pay_other_gone',
      paymentMethod: 'bKash',
      transactionId: 'TRXSUBDUP01',
      activatedAt: '2026-11-29T00:00:00.000Z',
      expiresAt: '2026-12-29T00:00:00.000Z',
      validityType: 'days',
      status: 'active',
      createdAt: '2026-11-29T00:00:00.000Z'
    });

    const { app } = createSanadPrepApp({
      mirror,
      disableFirestoreWrites: true,
      rateLimitOverrides: { globalMax: 1000 },
      tokenVerifier: async (tok) => {
        if (tok === 'owner-google') {
          return {
            uid: OWNER_ADMIN_UID,
            email: OWNER_ADMIN_EMAIL,
            emailVerified: true,
            signInProvider: 'google.com',
            name: 'Owner Admin'
          } satisfies DecodedAuthUser;
        }
        throw new Error('Invalid token');
      }
    });

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = server.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      // Approve once -> 200; approve again -> 409 ALREADY_APPROVED; reject approved -> 400 ALREADY_APPROVED
      const app1 = await fetch(`${baseUrl}/api/admin/payments/pay_parity_pending/approve`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner-google' }
      });
      assert.equal(app1.status, 200);

      const app2 = await fetch(`${baseUrl}/api/admin/payments/pay_parity_pending/approve`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner-google' }
      });
      assert.equal(app2.status, 409);
      assert.equal(((await app2.json()) as { error: string }).error, 'ALREADY_APPROVED');

      const rejAfterApp = await fetch(`${baseUrl}/api/admin/payments/pay_parity_pending/reject`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner-google' }
      });
      assert.equal(rejAfterApp.status, 400);
      assert.equal(((await rejAfterApp.json()) as { error: string }).error, 'ALREADY_APPROVED');

      // Reject once -> 200; reject again -> 409 ALREADY_REJECTED; approve rejected -> 400 ALREADY_REJECTED
      const rej1 = await fetch(`${baseUrl}/api/admin/payments/pay_parity_rejected/reject`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer owner-google',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ reason: 'Mismatch' })
      });
      assert.equal(rej1.status, 200);

      const rej2 = await fetch(`${baseUrl}/api/admin/payments/pay_parity_rejected/reject`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner-google' }
      });
      assert.equal(rej2.status, 409);
      assert.equal(((await rej2.json()) as { error: string }).error, 'ALREADY_REJECTED');

      const appAfterRej = await fetch(`${baseUrl}/api/admin/payments/pay_parity_rejected/approve`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner-google' }
      });
      assert.equal(appAfterRej.status, 400);
      assert.equal(((await appAfterRej.json()) as { error: string }).error, 'ALREADY_REJECTED');

      // TrxID present in mirror.subscriptions blocks approval with 409 TRX_ALREADY_APPROVED
      const dupSubTrx = await fetch(`${baseUrl}/api/admin/payments/pay_parity_sub_dup/approve`, {
        method: 'POST',
        headers: { Authorization: 'Bearer owner-google' }
      });
      assert.equal(dupSubTrx.status, 409);
      assert.equal(((await dupSubTrx.json()) as { error: string }).error, 'TRX_ALREADY_APPROVED');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('10. Worker D1-only approved & rejected payments recover missing D1 audit logs and subscriptions idempotently', async () => {
    clearFirebaseJwksCacheForTests();
    const db = await createMigratedTestD1();
    const fixedNowMs = Date.UTC(2026, 10, 30, 10, 0, 0);
    const { privateKey, kid, jwk } = await generateRs256Keypair('d1-only-recovery-kid');

    // Seed D1-only approved payment (no Firestore doc, no D1 subscription, no D1 audit log)
    await upsertPaymentRequestD1(
      db,
      {
        id: 'pay_d1_only_app',
        userId: 'stu_d1_only_1',
        studentName: 'D1 Only Student',
        studentPhone: '01755000001',
        method: 'bKash',
        senderNumber: '01755000001',
        transactionId: 'TRXD1ONLY01',
        amount: 150,
        packageId: 'pkg_monthly',
        packageTitle: 'মাসিক (Monthly)',
        packageNameBn: 'মাসিক',
        packageNameEn: 'Monthly',
        validityType: 'days',
        durationDays: 30,
        status: 'approved',
        verifiedAt: '2026-11-30T09:00:00.000Z',
        verifiedBy: OWNER_ADMIN_EMAIL,
        subscriptionId: 'sub_stu_d1_only_1_TRXD1ONLY01',
        requestedAt: '2026-11-30T08:00:00.000Z'
      },
      false,
      '2026-11-30T09:00:00.000Z'
    );

    // Seed D1-only rejected payment (no Firestore doc, no D1 audit log)
    await upsertPaymentRequestD1(
      db,
      {
        id: 'pay_d1_only_rej',
        userId: 'stu_d1_only_2',
        studentName: 'D1 Only Student 2',
        studentPhone: '01755000002',
        method: 'Nagad',
        senderNumber: '01755000002',
        transactionId: 'TRXD1REJ01',
        amount: 150,
        packageId: 'pkg_monthly',
        packageTitle: 'মাসিক (Monthly)',
        packageNameBn: 'মাসিক',
        packageNameEn: 'Monthly',
        validityType: 'days',
        durationDays: 30,
        status: 'rejected',
        rejectionReason: 'Unverified TrxID',
        verifiedAt: '2026-11-30T09:10:00.000Z',
        verifiedBy: OWNER_ADMIN_EMAIL,
        requestedAt: '2026-11-30T08:10:00.000Z'
      },
      false,
      '2026-11-30T09:10:00.000Z'
    );

    const stub = createFirestoreStub();
    const env: WorkerEnv = {
      DB: db,
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_DATABASE_ID: EXPECTED_FIREBASE_DATABASE_ID,
      ENVIRONMENT: 'production'
    };
    const handler = createWorkerHandler({
      fetchImpl: stub.fetchImpl,
      jwksFetcher: async () => ({ keys: [jwk], maxAgeSeconds: 300 }),
      nowMsFn: () => fixedNowMs
    });

    const ownerToken = await signJwt(privateKey, kid, {
      aud: EXPECTED_FIREBASE_PROJECT_ID,
      iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
      sub: OWNER_ADMIN_UID,
      user_id: OWNER_ADMIN_UID,
      email: OWNER_ADMIN_EMAIL,
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' },
      iat: Math.floor(fixedNowMs / 1000) - 30,
      auth_time: Math.floor(fixedNowMs / 1000) - 30,
      exp: Math.floor(fixedNowMs / 1000) + 3600
    });

    // Retry approve on D1-only approved payment -> recovers missing subscription + audit log without Firestore writes
    const appRecover = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/payments/pay_d1_only_app/approve', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(appRecover.status, 200);
    const appRecoverBody = (await appRecover.json()) as { success: boolean; recovered: boolean };
    assert.equal(appRecoverBody.success, true);
    assert.equal(appRecoverBody.recovered, true);
    assert.equal(stub.getCommitCount(), 0);
    assert.equal(await hasPaymentAuditLogD1(db, 'PAYMENT_APPROVED', 'TRXD1ONLY01', 'pay_d1_only_app'), true);

    // Next retry returns 409 ALREADY_APPROVED
    const appReplay = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/payments/pay_d1_only_app/approve', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(appReplay.status, 409);

    // Retry reject on D1-only rejected payment -> recovers missing audit log without Firestore writes
    const rejRecover = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/payments/pay_d1_only_rej/reject', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(rejRecover.status, 200);
    const rejRecoverBody = (await rejRecover.json()) as { success: boolean; recovered: boolean };
    assert.equal(rejRecoverBody.success, true);
    assert.equal(rejRecoverBody.recovered, true);
    assert.equal(stub.getCommitCount(), 0);
    assert.equal(await hasPaymentAuditLogD1(db, 'PAYMENT_REJECTED', 'TRXD1REJ01', 'pay_d1_only_rej'), true);

    // Next retry returns 409 ALREADY_REJECTED
    const rejReplay = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/payments/pay_d1_only_rej/reject', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + ownerToken }
      }),
      env
    );
    assert.equal(rejReplay.status, 409);
  });

  test('13. allowAdminRole defaults to false across profileHelpers and firestoreService unless explicitly authorized', async () => {
    const ownerGoogleSnapshot = {
      uid: OWNER_ADMIN_UID,
      email: OWNER_ADMIN_EMAIL,
      emailVerified: true,
      signInProvider: 'google.com',
      displayName: 'মো: খাইরুল আলম'
    };

    // Omitting allowAdminRole in buildUserProfileDocument must default to 'student' even for verified Google Owner
    const defaultBuildDoc = buildUserProfileDocument({ authUser: ownerGoogleSnapshot });
    assert.equal(defaultBuildDoc.role, 'student');

    // Explicit allowAdminRole: true grants 'admin' only when verified Google Owner checks pass
    const explicitBuildDoc = buildUserProfileDocument({
      authUser: ownerGoogleSnapshot,
      allowAdminRole: true
    });
    assert.equal(explicitBuildDoc.role, 'admin');

    // Omitting allowAdminRole in ensureUserProfileInitialized must create 'student' and never promote existing profile
    let createdRoleOnMissing: string | null = null;
    let updateRoleCalledOnDefault = false;
    const defaultInitMissing = await ensureUserProfileInitialized({
      authUser: ownerGoogleSnapshot,
      fetchProfileStatus: async () => ({ status: 'missing' }),
      createProfile: async docData => {
        createdRoleOnMissing = docData.role;
      },
      updateOwnerRole: async () => {
        updateRoleCalledOnDefault = true;
      }
    });
    assert.equal(defaultInitMissing.ok, true);
    if (defaultInitMissing.ok) {
      assert.equal(defaultInitMissing.profile.role, 'student');
    }
    assert.equal(createdRoleOnMissing, 'student');
    assert.equal(updateRoleCalledOnDefault, false);

    const defaultInitFound = await ensureUserProfileInitialized({
      authUser: ownerGoogleSnapshot,
      fetchProfileStatus: async () => ({
        status: 'found',
        profile: {
          uid: OWNER_ADMIN_UID,
          name: 'মো: খাইরুল আলম',
          email: OWNER_ADMIN_EMAIL,
          phone: '',
          role: 'student',
          subscriptionStatus: 'free',
          createdAt: '2026-11-30T00:00:00.000Z'
        }
      }),
      createProfile: async () => undefined,
      updateOwnerRole: async () => {
        updateRoleCalledOnDefault = true;
      }
    });
    assert.equal(defaultInitFound.ok, true);
    if (defaultInitFound.ok) {
      assert.equal(defaultInitFound.profile.role, 'student');
    }
    assert.equal(updateRoleCalledOnDefault, false);

    // Explicit allowAdminRole: true promotes verified Google Owner when profile was found as 'student'
    let updateRoleCalledExplicit = false;
    const explicitInitFound = await ensureUserProfileInitialized({
      authUser: ownerGoogleSnapshot,
      allowAdminRole: true,
      fetchProfileStatus: async () => ({
        status: 'found',
        profile: {
          uid: OWNER_ADMIN_UID,
          name: 'মো: খাইরুল আলম',
          email: OWNER_ADMIN_EMAIL,
          phone: '',
          role: 'student',
          subscriptionStatus: 'free',
          createdAt: '2026-11-30T00:00:00.000Z'
        }
      }),
      createProfile: async () => undefined,
      updateOwnerRole: async () => {
        updateRoleCalledExplicit = true;
      }
    });
    assert.equal(explicitInitFound.ok, true);
    if (explicitInitFound.ok) {
      assert.equal(explicitInitFound.profile.role, 'admin');
    }
    assert.equal(updateRoleCalledExplicit, true);

    // Verify saveUserProfileToFirestore requires strict opt-in (`=== true`), not `!== false`
    const firestoreServiceSrc = fs.readFileSync(path.resolve('src/lib/firestoreService.ts'), 'utf-8');
    assert.equal(firestoreServiceSrc.includes('options?.allowAdminRole === true'), true);
    assert.equal(firestoreServiceSrc.includes('options?.allowAdminRole !== false'), false);
  });

  test('14. Firestore-backed approved payment with missing Firestore subscription and D1 records reconstructs D1 from authoritative package/config without Firestore writes', async () => {
    clearFirebaseJwksCacheForTests();
    const { kid, privateKey, jwk } = await generateRs256Keypair('fs_approved_recover_kid');
    const fixedNowMs = Date.parse('2026-11-30T10:30:00.000Z');
    const db = await createMigratedTestD1();
    const stub = createFirestoreStub();

    // Seed authoritative Firestore package & exam date config
    stub.setDoc('packages', 'pkg_custom_exam', {
      id: 'pkg_custom_exam',
      nameBn: 'কাস্টম পরীক্ষা প্যাক',
      nameEn: 'Custom Exam Pack',
      validityType: 'exam_date',
      durationDays: 180
    });
    stub.setDoc('config', 'examDate', {
      targetExamDate: '2027-03-15'
    });

    // Seed Firestore paymentRequests doc as already approved, WITHOUT Firestore subscriptions doc and WITHOUT D1 records
    const verifiedAtIso = '2026-11-30T08:00:00.000Z';
    const expectedSubId = 'sub_stu_fs_app_1_TRXFSNOSUB01';
    stub.setDoc('paymentRequests', 'pay_fs_app_no_sub', {
      id: 'pay_fs_app_no_sub',
      userId: 'stu_fs_app_1',
      studentName: 'Student Missing Sub',
      studentPhone: '01788000001',
      method: 'bKash',
      senderNumber: '01788000001',
      transactionId: 'TRXFSNOSUB01',
      amount: 1500,
      packageId: 'pkg_custom_exam',
      packageTitle: 'Custom',
      packageNameBn: 'পুরাতন নাম',
      packageNameEn: 'Old Name',
      validityType: 'days',
      durationDays: 30,
      status: 'approved',
      verifiedAt: verifiedAtIso,
      verifiedBy: OWNER_ADMIN_EMAIL,
      subscriptionId: expectedSubId,
      requestedAt: '2026-11-30T07:00:00.000Z'
    });

    const env: WorkerEnv = {
      DB: db,
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_DATABASE_ID: EXPECTED_FIREBASE_DATABASE_ID,
      ENVIRONMENT: 'production'
    };
    const handler = createWorkerHandler({
      fetchImpl: stub.fetchImpl,
      jwksFetcher: async () => ({ keys: [jwk], maxAgeSeconds: 300 }),
      nowMsFn: () => fixedNowMs
    });

    const ownerToken = await signJwt(privateKey, kid, {
      aud: EXPECTED_FIREBASE_PROJECT_ID,
      iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
      sub: OWNER_ADMIN_UID,
      user_id: OWNER_ADMIN_UID,
      email: OWNER_ADMIN_EMAIL,
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' },
      iat: Math.floor(fixedNowMs / 1000) - 30,
      auth_time: Math.floor(fixedNowMs / 1000) - 30,
      exp: Math.floor(fixedNowMs / 1000) + 3600
    });

    const recoverRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/payments/pay_fs_app_no_sub/approve', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(recoverRes.status, 200);
    const recoverBody = (await recoverRes.json()) as {
      success: boolean;
      recovered: boolean;
      subscription: {
        id: string;
        packageNameBn: string;
        packageNameEn: string;
        validityType: string;
        targetExamDateSnapshot?: string;
        expiresAt: string;
        activatedAt: string;
      };
    };
    assert.equal(recoverBody.success, true);
    assert.equal(recoverBody.recovered, true);
    assert.equal(stub.getCommitCount(), 0);

    // Must reconstruct from authoritative Firestore package & examDate config, NOT stale payment snapshot
    const expectedExpiry = calculateSubscriptionExpiryWorker(
      'exam_date',
      180,
      '2027-03-15',
      Date.parse(verifiedAtIso)
    );
    assert.equal(recoverBody.subscription.id, expectedSubId);
    assert.equal(recoverBody.subscription.packageNameBn, 'কাস্টম পরীক্ষা প্যাক');
    assert.equal(recoverBody.subscription.packageNameEn, 'Custom Exam Pack');
    assert.equal(recoverBody.subscription.validityType, 'exam_date');
    assert.equal(recoverBody.subscription.targetExamDateSnapshot, '2027-03-15');
    assert.equal(recoverBody.subscription.activatedAt, verifiedAtIso);
    assert.equal(recoverBody.subscription.expiresAt, expectedExpiry);

    // Verify D1 payment_requests, subscriptions, and edge_audit_logs are all reconstructed
    const d1PayAfter = await getPaymentRequestD1(db, 'pay_fs_app_no_sub');
    const d1SubAfter = await findSubscriptionByTrxIdD1(db, 'TRXFSNOSUB01');
    assert.equal(d1PayAfter?.status, 'approved');
    assert.equal(d1SubAfter?.id, expectedSubId);
    assert.equal(d1SubAfter?.packageNameEn, 'Custom Exam Pack');
    assert.equal(
      await hasPaymentAuditLogD1(db, 'PAYMENT_APPROVED', 'TRXFSNOSUB01', 'pay_fs_app_no_sub'),
      true
    );

    // Subsequent approve call returns 409 ALREADY_APPROVED with 0 Firestore commits and no duplicate audit logs
    const replayRes = await handler(
      new Request('https://s--khayrul-alam.khayrulalam88.workers.dev/api/admin/payments/pay_fs_app_no_sub/approve', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(replayRes.status, 409);
    assert.equal(stub.getCommitCount(), 0);
    const allLogs = await listAuditLogsD1(db);
    const matchingLogs = allLogs.filter(
      l => l.action === 'PAYMENT_APPROVED' && l.details.includes('TRXFSNOSUB01')
    );
    assert.equal(matchingLogs.length, 1);
  });
});

