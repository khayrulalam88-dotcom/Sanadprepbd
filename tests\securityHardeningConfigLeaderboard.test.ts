import test, { describe, beforeEach } from 'node:test';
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
import { encodeDocumentFields } from '../worker/firestoreRest.ts';
import {
  upsertLeaderboardEntriesFromFirestoreD1,
  listLeaderboardEntriesD1
} from '../worker/d1Store.ts';
import { createWorkerHandler } from '../worker/index.ts';
import { createSanadPrepApp } from '../server.ts';
import { createMemoryMirror } from '../server/services/firestoreBackend.ts';
import { toPublicLeaderboardEntry } from '../src/utils/leaderboardProjection.ts';
import type { LeaderboardEntry } from '../src/types/index.ts';

async function insertUnsyncedLeaderboardRowD1(db: D1Database, entry: LeaderboardEntry) {
  await db
    .prepare(
      `INSERT INTO edge_leaderboard (
         id, user_id, exam_id, score, time_spent_seconds, completed_at, payload_json, synced_to_firestore
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0)`
    )
    .bind(
      entry.id,
      entry.userId,
      entry.examId,
      entry.score,
      entry.timeSpentSeconds,
      entry.completedAt,
      JSON.stringify(entry)
    )
    .run();
}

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

  private batchQueue: Promise<unknown> = Promise.resolve();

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

async function createMigratedTestD1(): Promise<SqliteD1Adapter> {
  const db = new SqliteD1Adapter();
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0001_initial_edge_state.sql'), 'utf-8'));
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0002_question_bank_cache.sql'), 'utf-8'));
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0003_keyless_edge_collections.sql'), 'utf-8'));
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0004_previous_year_question_bank.sql'), 'utf-8'));
  return db;
}

async function generateRs256Keypair(kid: string): Promise<{ privateKey: CryptoKey; jwk: FirebaseJwk }> {
  const kp = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256'
    },
    true,
    ['sign', 'verify']
  );
  const pubJwk = (await crypto.subtle.exportKey('jwk', kp.publicKey)) as FirebaseJwk;
  pubJwk.kid = kid;
  pubJwk.use = 'sig';
  pubJwk.alg = 'RS256';
  return { privateKey: kp.privateKey, jwk: pubJwk };
}

async function signJwt(
  privateKey: CryptoKey,
  kid: string,
  payload: Record<string, unknown>
): Promise<string> {
  const enc = new TextEncoder();
  const headerB64 = base64UrlEncodeBytes(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })));
  const payloadB64 = base64UrlEncodeBytes(enc.encode(JSON.stringify(payload)));
  const signingInput = enc.encode(`${headerB64}.${payloadB64}`);
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: 'RSASSA-PKCS1-v1_5' }, privateKey, signingInput)
  );
  return `${headerB64}.${payloadB64}.${base64UrlEncodeBytes(sig)}`;
}

const PUBLIC_CONFIG_DOCS = new Set(['examDate', 'paymentSettings', 'supportSettings']);

function createStrictRulesEnforcingFirestoreStub() {
  const store = new Map<string, Map<string, Record<string, unknown>>>();
  const deniedReads: Array<{ method: string; path: string; caller: 'anon' | 'student' | 'owner' }> = [];

  const getCol = (name: string) => {
    let m = store.get(name);
    if (!m) {
      m = new Map();
      store.set(name, m);
    }
    return m;
  };

  const setDoc = (col: string, id: string, data: Record<string, unknown>) => {
    getCol(col).set(id, { ...data, id });
  };

  const dbPrefix = `/v1/projects/${EXPECTED_FIREBASE_PROJECT_ID}/databases/${EXPECTED_FIREBASE_DATABASE_ID}/documents`;

  const makeFsDoc = (col: string, id: string, data: Record<string, unknown>) => {
    const clean = { ...data };
    delete clean.id;
    return {
      name: `projects/${EXPECTED_FIREBASE_PROJECT_ID}/databases/${EXPECTED_FIREBASE_DATABASE_ID}/documents/${col}/${id}`,
      fields: encodeDocumentFields(clean),
      createTime: '2026-11-01T00:00:00.000Z',
      updateTime: '2026-11-01T00:00:00.000Z'
    };
  };

  const resolveCaller = (init?: RequestInit): 'anon' | 'student' | 'owner' => {
    const auth = new Headers(init?.headers).get('authorization') || '';
    if (!auth.startsWith('Bearer ')) return 'anon';
    const token = auth.slice(7);
    const parts = token.split('.');
    if (parts.length !== 3) return 'anon';
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8')) as {
        sub?: string;
        email?: string;
        email_verified?: boolean;
        firebase?: { sign_in_provider?: string };
      };
      if (
        payload.sub === OWNER_ADMIN_UID &&
        payload.email === OWNER_ADMIN_EMAIL &&
        payload.email_verified === true &&
        payload.firebase?.sign_in_provider === 'google.com'
      ) {
        return 'owner';
      }
      return 'student';
    } catch {
      return 'anon';
    }
  };

  const deny = (method: string, relPath: string, caller: 'anon' | 'student' | 'owner') => {
    deniedReads.push({ method, path: relPath, caller });
    return new Response(
      JSON.stringify({
        error: { code: 403, message: 'Missing or insufficient permissions.', status: 'PERMISSION_DENIED' }
      }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const method = (init?.method ?? 'GET').toUpperCase();
    const caller = resolveCaller(init);

    if (url.pathname === `${dbPrefix}:commit` && method === 'POST') {
      if (caller !== 'owner') {
        return deny(method, ':commit', caller);
      }
      return new Response(JSON.stringify({ writeResults: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (url.pathname === `${dbPrefix}:runQuery` && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        structuredQuery?: { from?: Array<{ collectionId: string }> };
      };
      const colName = body.structuredQuery?.from?.[0]?.collectionId ?? '';
      if (
        (colName === 'config' ||
          colName === 'leaderboard' ||
          colName === 'questions' ||
          colName === 'questionKeys') &&
        caller !== 'owner'
      ) {
        return deny(method, `${colName}:runQuery`, caller);
      }
      const docs = Array.from(getCol(colName).entries()).map(([id, d]) => ({
        document: makeFsDoc(colName, id, d)
      }));
      return new Response(JSON.stringify(docs), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (url.pathname.startsWith(dbPrefix)) {
      const rel = url.pathname.slice(dbPrefix.length).replace(/^\/+/, '');
      const segments = rel.split('/').filter(Boolean);

      if (segments.length === 1 && method === 'GET') {
        const colName = segments[0];
        if (
          (colName === 'config' ||
            colName === 'leaderboard' ||
            colName === 'questions' ||
            colName === 'questionKeys') &&
          caller !== 'owner'
        ) {
          return deny(method, `${colName} (list)`, caller);
        }
        const docs = Array.from(getCol(colName).entries()).map(([id, d]) => makeFsDoc(colName, id, d));
        return new Response(JSON.stringify({ documents: docs }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      if (segments.length === 2 && method === 'GET') {
        const [colName, docId] = segments;
        if (colName === 'config') {
          if (caller !== 'owner' && !PUBLIC_CONFIG_DOCS.has(docId)) {
            return deny(method, `config/${docId}`, caller);
          }
        } else if (
          (colName === 'leaderboard' || colName === 'questions' || colName === 'questionKeys') &&
          caller !== 'owner'
        ) {
          return deny(method, `${colName}/${docId}`, caller);
        }

        const doc = getCol(colName).get(docId);
        if (!doc) {
          return new Response(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND' } }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' }
          });
        }
        return new Response(JSON.stringify(makeFsDoc(colName, docId, doc)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
    }

    throw new Error(`Unhandled strict Firestore stub call: ${method} ${url.pathname}`);
  };

  return { fetchImpl, setDoc, getCol, deniedReads };
}

describe('Security Hardening — Config Lockdown & Public Leaderboard PII Removal', async () => {
  const keyPair = await generateRs256Keypair('kid_sec_hardening_1');
  const nowSec = Math.floor(Date.now() / 1000);
  const nowMs = nowSec * 1000;

  async function issueToken(claims: Record<string, unknown>) {
    return signJwt(keyPair.privateKey, keyPair.jwk.kid!, {
      aud: EXPECTED_FIREBASE_PROJECT_ID,
      iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
      iat: nowSec - 30,
      auth_time: nowSec - 30,
      exp: nowSec + 3600,
      ...claims
    });
  }

  beforeEach(() => {
    clearFirebaseJwksCacheForTests();
  });

  test('1. Firestore prod & staging rules restrict /config reads to 3 public docs (no list) and lock /leaderboard to Owner only', () => {
    const prodRules = fs.readFileSync(path.resolve('firestore.rules'), 'utf-8');
    const stagingRules = fs.readFileSync(path.resolve('firestore.staging.rules'), 'utf-8');

    // Staging placeholder must remain untouched
    assert.match(stagingRules, /'REPLACE_WITH_STAGING_OWNER_UID'/);

    for (const [label, rules] of [
      ['firestore.rules', prodRules],
      ['firestore.staging.rules', stagingRules]
    ] as const) {
      // No broad allow read: if true on /config or /leaderboard
      const configBlock = rules.match(/match \/config\/\{configId\}\s*\{[\s\S]*?\n\s*\}/)?.[0] ?? '';
      assert.ok(configBlock, `${label} must define match /config/{configId}`);
      assert.equal(/allow\s+read\s*:\s*if\s+true\b/.test(configBlock), false, `${label} /config must not allow read: if true`);
      assert.match(
        configBlock,
        /allow\s+get:\s*if\s+isOwnerAccount\(\)\s*\|\|\s*\(configId\s+in\s+\['examDate',\s*'paymentSettings',\s*'supportSettings'\]\)/,
        `${label} /config must restrict get to Owner or explicit public configIds`
      );
      assert.match(configBlock, /allow\s+list:\s*if\s+isOwnerAccount\(\)/, `${label} /config must deny non-owner list`);
      assert.match(configBlock, /allow\s+write:\s*if\s+isOwnerAccount\(\)/, `${label} /config must restrict writes to Owner`);

      const leaderboardBlock =
        rules.match(/match \/leaderboard\/\{entryId\}\s*\{[\s\S]*?\n\s*\}/)?.[0] ?? '';
      assert.ok(leaderboardBlock, `${label} must define match /leaderboard/{entryId}`);
      assert.equal(/allow\s+read\s*:\s*if\s+true\b/.test(leaderboardBlock), false, `${label} /leaderboard must not allow read: if true`);
      assert.match(leaderboardBlock, /allow\s+read:\s*if\s+isOwnerAccount\(\)/, `${label} /leaderboard reads must be Owner-only`);
      assert.match(
        leaderboardBlock,
        /allow\s+create,\s*update,\s*delete:\s*if\s+isOwnerAccount\(\)/,
        `${label} /leaderboard writes must be Owner-only`
      );
    }
  });

  test('2. toPublicLeaderboardEntry strictly returns ONLY the 12 public merit fields and strips userId/id/examId', () => {
    const projected = toPublicLeaderboardEntry(
      {
        id: 'lead_secretUid123_exam_free_01',
        userId: 'secretUid123',
        examId: 'exam_free_01',
        studentName: 'Ayesha Rahman',
        examTitleBn: 'ফ্রি মডেল টেস্ট ১',
        examTitleEn: 'Free Model Test 01',
        score: 88.5,
        totalMarks: 100,
        percentage: 88.5,
        correctAnswersCount: 90,
        incorrectAnswersCount: 6,
        unansweredCount: 4,
        timeSpentSeconds: 1845,
        completedAt: '2026-11-29T10:00:00.000Z',
        extraInternalFlag: 'should_never_leak'
      },
      1
    );

    assert.deepEqual(Object.keys(projected).sort(), [
      'completedAt',
      'correctAnswersCount',
      'examTitleBn',
      'examTitleEn',
      'incorrectAnswersCount',
      'percentage',
      'rank',
      'score',
      'studentName',
      'timeSpentSeconds',
      'totalMarks',
      'unansweredCount'
    ]);
    assert.equal('userId' in projected, false);
    assert.equal('id' in projected, false);
    assert.equal('examId' in projected, false);
    assert.equal('extraInternalFlag' in projected, false);
    assert.equal(projected.rank, 1);
    assert.equal(projected.studentName, 'Ayesha Rahman');
  });

  test('3. Worker public catalog, config, counts, chapters, and leaderboard succeed cleanly under strict Firestore /config & /leaderboard rules without triggering 403s', async () => {
    const db = await createMigratedTestD1();
    const stub = createStrictRulesEnforcingFirestoreStub();

    // Publicly readable config docs
    stub.setDoc('config', 'examDate', {
      examPassPrice: 699,
      targetExamDate: '2026-12-15T09:00:00+06:00'
    });
    stub.setDoc('config', 'paymentSettings', {
      bkashNumber: '01712607777',
      nagadNumber: '01812607777'
    });
    stub.setDoc('config', 'supportSettings', {
      whatsappNumber: '01712607777',
      whatsappMessage: 'Help needed'
    });
    // Owner-only internal config docs
    stub.setDoc('config', 'questionBankVersion', {
      version: 12,
      versionToken: 'v_secret_12',
      updatedAt: '2026-11-29T00:00:00.000Z'
    });
    stub.setDoc('config', 'previousYearQuestionBankVersion', {
      version: 4,
      versionToken: 'pyq_v_4',
      updatedAt: '2026-11-29T00:00:00.000Z'
    });
    stub.setDoc('config', 'internalDeploymentMeta', {
      secretNote: 'must not be readable anonymously'
    });

    // Questions & Keys (Owner-only in Firestore; warmed into D1 via Owner sync)
    stub.setDoc('questions', 'q_sec_1', {
      subjectId: 'sub_cpc',
      topicId: 'chap_decrees',
      questionBn: 'প্রশ্ন ১',
      questionEn: 'Question 1',
      optionsBn: ['ক', 'খ', 'গ', 'ঘ'],
      optionsEn: ['A', 'B', 'C', 'D'],
      difficulty: 'easy',
      status: 'published',
      isDemoSample: true,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z'
    });
    stub.setDoc('questionKeys', 'q_sec_1', {
      correctOptionIndex: 0,
      explanationBn: 'ব্যাখ্যা ১',
      explanationEn: 'Explanation 1'
    });

    // Historical leaderboard entry only in Firestore initially (Owner-only) + live entry in D1
    stub.setDoc('leaderboard', 'lead_histUid_exam_free_01', {
      userId: 'histUid_sensitive',
      examId: 'exam_free_01',
      studentName: 'Historical Topper',
      examTitleBn: 'ফ্রি মডেল টেস্ট ১',
      examTitleEn: 'Free Model Test 01',
      score: 95,
      totalMarks: 100,
      percentage: 95,
      correctAnswersCount: 95,
      incorrectAnswersCount: 0,
      unansweredCount: 5,
      timeSpentSeconds: 900,
      completedAt: '2026-11-20T10:00:00.000Z'
    });

    const handler = createWorkerHandler({
      jwksFetcher: async () => ({ keys: [keyPair.jwk], maxAgeSeconds: 3600 }),
      fetchImpl: stub.fetchImpl,
      nowMsFn: () => nowMs
    });
    const env: WorkerEnv = {
      DB: db,
      ENVIRONMENT: 'production',
      FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      FIREBASE_DATABASE_ID: EXPECTED_FIREBASE_DATABASE_ID
    };

    const ownerToken = await issueToken({
      sub: OWNER_ADMIN_UID,
      email: OWNER_ADMIN_EMAIL,
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' },
      name: 'Khayrul Alam'
    });
    const studentToken = await issueToken({
      sub: 'student_anon_check',
      email: 'student@example.com',
      email_verified: true,
      firebase: { sign_in_provider: 'password' },
      name: 'Regular Student'
    });

    // Owner warms D1 question cache & backfills Firestore leaderboard entries into D1
    const qSyncRes = await handler(
      new Request('https://api.example.com/api/admin/questions/sync-cache', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(qSyncRes.status, 200);

    const edgeSyncRes = await handler(
      new Request('https://api.example.com/api/admin/sync-edge-cache', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(edgeSyncRes.status, 200);

    // Add a live D1 leaderboard row for another student
    await insertUnsyncedLeaderboardRowD1(db, {
      id: 'lead_liveUid_exam_free_01',
      userId: 'liveUid_sensitive',
      examId: 'exam_free_01',
      studentName: 'Live Runner Up',
      examTitleBn: 'ফ্রি মডেল টেস্ট ১',
      examTitleEn: 'Free Model Test 01',
      score: 82.5,
      totalMarks: 100,
      percentage: 82.5,
      correctAnswersCount: 84,
      incorrectAnswersCount: 6,
      unansweredCount: 10,
      timeSpentSeconds: 1200,
      completedAt: '2026-11-29T12:00:00.000Z'
    });

    stub.deniedReads.length = 0;

    // Exercise ALL public/anonymous routes under strict Firestore rules
    const pkgRes = await handler(new Request('https://api.example.com/api/packages'), env);
    assert.equal(pkgRes.status, 200);
    const pkgJson = (await pkgRes.json()) as { packages: Array<{ id: string; price: number }> };
    assert.equal(pkgJson.packages.find(p => p.id === 'pkg_exam_pass')?.price, 699);

    const examCfgRes = await handler(new Request('https://api.example.com/api/exam-config'), env);
    assert.equal(examCfgRes.status, 200);
    assert.equal(
      ((await examCfgRes.json()) as { examDateConfig: { examPassPrice: number } }).examDateConfig
        .examPassPrice,
      699
    );

    const paySetRes = await handler(new Request('https://api.example.com/api/payment-settings'), env);
    assert.equal(paySetRes.status, 200);
    assert.equal(
      ((await paySetRes.json()) as { paymentSettings: { bkashNumber: string } }).paymentSettings
        .bkashNumber,
      '01712607777'
    );

    const supSetRes = await handler(new Request('https://api.example.com/api/support-settings'), env);
    assert.equal(supSetRes.status, 200);
    assert.equal(
      ((await supSetRes.json()) as { supportSettings: { whatsappNumber: string } }).supportSettings
        .whatsappNumber,
      '01712607777'
    );

    const countsRes = await handler(new Request('https://api.example.com/api/subjects/counts'), env);
    assert.equal(countsRes.status, 200);
    assert.equal(((await countsRes.json()) as { counts: Record<string, number> }).counts.sub_cpc, 1);

    const chapRes = await handler(
      new Request('https://api.example.com/api/subjects/sub_cpc/chapters'),
      env
    );
    assert.equal(chapRes.status, 200);
    assert.deepEqual(
      ((await chapRes.json()) as { chapters: Array<{ id: string; questionCount: number }> }).chapters,
      [{ id: 'chap_decrees', subjectId: 'sub_cpc', questionCount: 1 }]
    );

    // Public leaderboard (anonymous, student token, AND owner token) must NEVER leak userId/id/examId
    for (const headers of [
      undefined,
      { Authorization: `Bearer ${studentToken}` },
      { Authorization: `Bearer ${ownerToken}` }
    ]) {
      const lbRes = await handler(
        new Request('https://api.example.com/api/leaderboard?examId=exam_free_01', { headers }),
        env
      );
      assert.equal(lbRes.status, 200);
      const lbText = await lbRes.text();
      assert.equal(lbText.includes('histUid_sensitive'), false);
      assert.equal(lbText.includes('liveUid_sensitive'), false);
      assert.equal(lbText.includes('lead_histUid_exam_free_01'), false);
      assert.equal(lbText.includes('lead_liveUid_exam_free_01'), false);

      const lbJson = JSON.parse(lbText) as { leaderboard: Array<Record<string, unknown>> };
      assert.equal(lbJson.leaderboard.length, 2);
      assert.equal(lbJson.leaderboard[0].rank, 1);
      assert.equal(lbJson.leaderboard[0].studentName, 'Historical Topper');
      assert.equal(lbJson.leaderboard[0].score, 95);
      assert.equal(lbJson.leaderboard[1].rank, 2);
      assert.equal(lbJson.leaderboard[1].studentName, 'Live Runner Up');
      assert.equal(lbJson.leaderboard[1].score, 82.5);

      for (const row of lbJson.leaderboard) {
        assert.equal('userId' in row, false);
        assert.equal('id' in row, false);
        assert.equal('examId' in row, false);
      }
    }

    // Critical check: ZERO Firestore 403 PERMISSION_DENIED reads occurred across any of those calls
    assert.deepEqual(stub.deniedReads, []);
  });

  test('4. upsertLeaderboardEntriesFromFirestoreD1 backfills missing records without clobbering newer unsynced D1 submissions', async () => {
    const db = await createMigratedTestD1();

    await insertUnsyncedLeaderboardRowD1(db, {
      id: 'lead_u1_exam1',
      userId: 'u1',
      examId: 'exam1',
      studentName: 'Student One',
      examTitleBn: 'টেস্ট ১',
      examTitleEn: 'Test 1',
      score: 92,
      totalMarks: 100,
      percentage: 92,
      correctAnswersCount: 92,
      incorrectAnswersCount: 0,
      unansweredCount: 8,
      timeSpentSeconds: 600,
      completedAt: '2026-11-30T09:00:00.000Z'
    });

    const written = await upsertLeaderboardEntriesFromFirestoreD1(db, [
      {
        id: 'lead_u1_exam1',
        userId: 'u1',
        examId: 'exam1',
        studentName: 'Student One (Stale Firestore)',
        examTitleBn: 'টেস্ট ১',
        examTitleEn: 'Test 1',
        score: 50,
        totalMarks: 100,
        percentage: 50,
        correctAnswersCount: 50,
        incorrectAnswersCount: 0,
        unansweredCount: 50,
        timeSpentSeconds: 900,
        completedAt: '2026-11-25T09:00:00.000Z'
      },
      {
        id: 'lead_u2_exam1',
        userId: 'u2',
        examId: 'exam1',
        studentName: 'Student Two (Historical)',
        examTitleBn: 'টেস্ট ১',
        examTitleEn: 'Test 1',
        score: 96,
        totalMarks: 100,
        percentage: 96,
        correctAnswersCount: 96,
        incorrectAnswersCount: 0,
        unansweredCount: 4,
        timeSpentSeconds: 500,
        completedAt: '2026-11-28T09:00:00.000Z'
      }
    ]);

    assert.equal(written, 2);
    const list = await listLeaderboardEntriesD1(db, 'exam1');
    assert.equal(list.length, 2);
    assert.equal(list[0].id, 'lead_u2_exam1');
    assert.equal(list[0].score, 96);
    assert.equal(list[1].id, 'lead_u1_exam1');
    assert.equal(list[1].score, 92);
    assert.equal(list[1].studentName, 'Student One');
  });

  test('5. Express server.ts GET /api/leaderboard strictly omits userId/id/examId and preserves merit ranking', async () => {
    const mirror = createMemoryMirror();
    mirror.leaderboard.push(
      {
        id: 'lead_expressUidA_exam1',
        userId: 'expressUidA',
        examId: 'exam1',
        studentName: 'Express Runner',
        examTitleBn: 'এক্সপ্রেস টেস্ট ১',
        examTitleEn: 'Express Test 1',
        score: 75,
        totalMarks: 100,
        percentage: 75,
        correctAnswersCount: 78,
        incorrectAnswersCount: 12,
        unansweredCount: 10,
        timeSpentSeconds: 1400,
        completedAt: '2026-11-30T08:00:00.000Z'
      },
      {
        id: 'lead_expressUidB_exam1',
        userId: 'expressUidB',
        examId: 'exam1',
        studentName: 'Express Leader',
        examTitleBn: 'এক্সপ্রেস টেস্ট ১',
        examTitleEn: 'Express Test 1',
        score: 94,
        totalMarks: 100,
        percentage: 94,
        correctAnswersCount: 95,
        incorrectAnswersCount: 4,
        unansweredCount: 1,
        timeSpentSeconds: 1100,
        completedAt: '2026-11-30T08:15:00.000Z'
      }
    );

    const { app } = createSanadPrepApp({
      mirror,
      disableFirestoreWrites: true,
      rateLimitOverrides: { globalMax: 500 }
    });
    const srv = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => srv.once('listening', resolve));
    const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

    try {
      const res = await fetch(`${url}/api/leaderboard?examId=exam1`);
      assert.equal(res.status, 200);
      const rawText = await res.text();
      assert.equal(rawText.includes('expressUidA'), false);
      assert.equal(rawText.includes('expressUidB'), false);
      assert.equal(rawText.includes('lead_expressUid'), false);

      const data = JSON.parse(rawText) as { leaderboard: Array<Record<string, unknown>> };
      assert.equal(data.leaderboard.length, 2);
      assert.equal(data.leaderboard[0].rank, 1);
      assert.equal(data.leaderboard[0].studentName, 'Express Leader');
      assert.equal(data.leaderboard[0].score, 94);
      assert.equal(data.leaderboard[1].rank, 2);
      assert.equal(data.leaderboard[1].studentName, 'Express Runner');
      assert.equal(data.leaderboard[1].score, 75);
      for (const row of data.leaderboard) {
        assert.equal('userId' in row, false);
        assert.equal('id' in row, false);
        assert.equal('examId' in row, false);
      }
    } finally {
      await new Promise<void>(resolve => srv.close(() => resolve()));
    }
  });
});
