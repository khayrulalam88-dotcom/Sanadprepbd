import test, { describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { INITIAL_SUBJECTS } from '../src/data/mockData.ts';
import {
  generatePreviousYearCsvTemplate,
  getAvailablePreviousExamYears,
  MAX_PREVIOUS_EXAM_YEAR,
  MAX_PREVIOUS_YEAR_CSV_ROWS,
  MIN_PREVIOUS_EXAM_YEAR,
  parseValidExamYear,
  resolveCanonicalPreviousYearSubject,
  validatePreviousYearCsv
} from '../src/utils/previousYearCsvParser.ts';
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
import { upsertSubscriptionD1 } from '../worker/d1Store.ts';
import { createWorkerHandler } from '../worker/index.ts';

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

async function createConfiguredD1(): Promise<SqliteD1Adapter> {
  const db = new SqliteD1Adapter();
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0001_initial_edge_state.sql'), 'utf-8'));
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0002_question_bank_cache.sql'), 'utf-8'));
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0003_keyless_edge_collections.sql'), 'utf-8'));
  await db.exec(fs.readFileSync(path.resolve('worker/migrations/0004_previous_year_question_bank.sql'), 'utf-8'));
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

function createFakeFirestore() {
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

describe('Sanad Prep BD — Previous Year Question Bank (2012 Onward, 7 Subjects, Snapshots)', () => {
  beforeEach(() => {
    clearFirebaseJwksCacheForTests();
  });

  test('1. Year support (2012 onward, 2026, dynamic future years 2027+) and strict <2012 rejection', () => {
    const years2026 = getAvailablePreviousExamYears([], new Date(Date.UTC(2026, 5, 1)));
    assert.equal(years2026[0], 2012);
    assert.ok(years2026[years2026.length - 1] >= 2026);
    for (let y = 2012; y <= 2026; y++) {
      assert.ok(years2026.includes(y), `Expected year ${y} to be included`);
    }

    // Automatically expands for future years (2027, 2028, 2031, etc.) without code changes
    const years2028 = getAvailablePreviousExamYears([], new Date(Date.UTC(2028, 1, 15)));
    assert.equal(years2028[0], 2012);
    assert.ok(years2028.includes(2027));
    assert.ok(years2028.includes(2028));
    assert.ok(years2028.includes(2032));

    assert.equal(parseValidExamYear(2012), 2012);
    assert.equal(parseValidExamYear('2026'), 2026);
    assert.equal(parseValidExamYear('2027'), 2027);
    assert.equal(parseValidExamYear(MAX_PREVIOUS_EXAM_YEAR), MAX_PREVIOUS_EXAM_YEAR);
    assert.equal(parseValidExamYear(2011), null);
    assert.equal(parseValidExamYear(1999), null);
    assert.equal(parseValidExamYear('2024.5'), null);
    assert.equal(parseValidExamYear('abc'), null);
    assert.equal(MIN_PREVIOUS_EXAM_YEAR, 2012);
  });

  test('2. Canonical 7-subject resolver never invents/renames subjects and rejects unknown categories', () => {
    assert.equal(INITIAL_SUBJECTS.length, 7);
    const expectedIds = [
      'sub_cpc',
      'sub_sra',
      'sub_crpc',
      'sub_penal',
      'sub_evidence',
      'sub_limitation',
      'sub_bar_ethics'
    ];
    assert.deepEqual(INITIAL_SUBJECTS.map(s => s.id), expectedIds);

    assert.equal(resolveCanonicalPreviousYearSubject('sub_cpc')?.subjectId, 'sub_cpc');
    assert.equal(resolveCanonicalPreviousYearSubject('CPC')?.subjectId, 'sub_cpc');
    assert.equal(resolveCanonicalPreviousYearSubject('The Code of Civil Procedure, 1908')?.subjectId, 'sub_cpc');
    assert.equal(resolveCanonicalPreviousYearSubject('দেওয়ানী কার্যবিধি, ১৯০৮')?.subjectId, 'sub_cpc');
    assert.equal(resolveCanonicalPreviousYearSubject('Specific Relief Act')?.subjectId, 'sub_sra');
    assert.equal(resolveCanonicalPreviousYearSubject('ফৌজদারি কার্যবিধি')?.subjectId, 'sub_crpc');
    assert.equal(resolveCanonicalPreviousYearSubject('Penal Code')?.subjectId, 'sub_penal');
    assert.equal(resolveCanonicalPreviousYearSubject('Evidence Act')?.subjectId, 'sub_evidence');
    assert.equal(resolveCanonicalPreviousYearSubject('Limitation Act')?.subjectId, 'sub_limitation');
    assert.equal(resolveCanonicalPreviousYearSubject('BCO')?.subjectId, 'sub_bar_ethics');

    assert.equal(resolveCanonicalPreviousYearSubject('Constitutional Law'), null);
    assert.equal(resolveCanonicalPreviousYearSubject('sub_unknown'), null);
  });

  test('3. CSV parser validates mixed years/subjects, flags pre-2012/unknown/duplicates, and handles 5,000 rows cleanly', () => {
    const template = generatePreviousYearCsvTemplate();
    assert.ok(template.includes('year,subject,topic,question,optionA,optionB,optionC,optionD,correctAnswer'));

    const sampleCsv = [
      'year,subject,topic,question,optionA,optionB,optionC,optionD,correctAnswer,explanation,source,difficulty',
      '2012,CPC,Res Judicata,দেওয়ানি কার্যবিধির কোন ধারায় রেস জুডিকাটা বর্ণিত হয়েছে?,ধারা ১০,ধারা ১১,ধারা ১২,ধারা ১৫,B,ধারা ১১ তে রেস জুডিকাটা বর্ণিত,Bar Council 2012,easy',
      '2027,sub_penal,General Exceptions,কোন ধারায় আত্মরক্ষার অধিকার শুরু হয়?,ধারা ৯৬,ধারা ৯৭,ধারা ৯৯,ধারা ১০০,A,ধারা ৯৬ থেকে ১০৬ পর্যন্ত আত্মরক্ষার অধিকার,Future Mock 2027,medium',
      '2011,CPC,Jurisdiction,২০১১ সালের অবৈধ প্রশ্ন যা গ্রহণযোগ্য নয়?,ক,খ,গ,ঘ,A,,,',
      '2024,Unknown Law,Fake,অজানা বিষয়ের প্রশ্ন?,ক,খ,গ,ঘ,A,,,',
      '2015,CrPC,Res Judicata,দেওয়ানি কার্যবিধির কোন ধারায় রেস জুডিকাটা বর্ণিত হয়েছে?,ধারা ১০,ধারা ১১,ধারা ১২,ধারা ১৫,B,Duplicate within CSV,Bar 2015,hard',
      '2023,LA,Period of Limitation,পূর্ব থেকেই ব্যাংকে থাকা প্রশ্ন?,ক,খ,গ,ঘ,C,Explanation,,medium'
    ].join('\n');

    const res = validatePreviousYearCsv(
      sampleCsv,
      [{ questionBn: 'পূর্ব থেকেই ব্যাংকে থাকা প্রশ্ন?' }]
    );
    assert.equal(res.totalRows, 6);
    assert.equal(res.validCount, 4); // 4 structurally valid rows (2 unique + 2 duplicate-flagged)
    assert.equal(res.invalidCount, 2); // 2011 year + Unknown Law
    assert.equal(res.duplicateCount, 2); // intra-CSV duplicate + existing bank duplicate
    assert.equal(res.parsedQuestions.filter(q => q.isValid && !q.isDuplicate).length, 2);
    assert.equal(res.subjectBreakdown['sub_cpc'], 1);
    assert.equal(res.subjectBreakdown['sub_penal'], 1);
    assert.equal(res.yearBreakdown['2012'], 1);
    assert.equal(res.yearBreakdown['2027'], 1);

    // 5,000-row batch stress verification
    const rows5000: string[] = [
      'year,subject,topic,question,optionA,optionB,optionC,optionD,correctAnswer,explanation,source,difficulty'
    ];
    for (let i = 0; i < MAX_PREVIOUS_YEAR_CSV_ROWS; i++) {
      const sub = INITIAL_SUBJECTS[i % INITIAL_SUBJECTS.length].code;
      const yr = 2012 + (i % 15);
      rows5000.push(
        `${yr},${sub},Topic ${i % 20},বিগত বছরের প্রশ্ন নম্বর ${i + 1} ধারা ${(i % 50) + 1}?,অপশন ক ${i},অপশন খ ${i},অপশন গ ${i},অপশন ঘ ${i},B,ব্যাখ্যা ${i},Bar ${yr},medium`
      );
    }
    const bigRes = validatePreviousYearCsv(rows5000.join('\n'), []);
    assert.equal(bigRes.totalRows, 5000);
    assert.equal(bigRes.validCount, 5000);
    assert.equal(bigRes.invalidCount, 0);
    assert.equal(bigRes.duplicateCount, 0);
  });

  test('4. Worker auth & isolation: Owner-only CRUD, 7-subject counts, year/subject reassignment, and retired routes stay closed', async () => {
    const db = await createConfiguredD1();
    const authKeys = await generateRs256Keypair('kid_pyq_crud');
    const stub = createFakeFirestore();
    const fixedNowMs = Date.UTC(2026, 10, 29, 12, 0, 0);

    // Seed a regular standard question bank item in Firestore + D1 to verify strict separation
    stub.seedDoc('questions', 'std_q_1', {
      id: 'std_q_1',
      subjectId: 'sub_cpc',
      questionBn: 'স্ট্যান্ডার্ড প্রশ্ন',
      questionEn: 'Standard Question',
      optionsBn: ['ক', 'খ', 'গ', 'ঘ'],
      optionsEn: ['A', 'B', 'C', 'D'],
      legalReference: '',
      difficulty: 'medium',
      status: 'published',
      isDemoSample: false,
      createdAt: '2026-11-29T12:00:00.000Z',
      updatedAt: '2026-11-29T12:00:00.000Z'
    });
    await db
      .prepare(
        `INSERT INTO question_bank_cache (
           id, subject_id, topic_id, question_bn, question_en,
           options_bn_json, options_en_json, legal_reference, difficulty,
           status, is_demo_sample, created_at, updated_at, synced_version
         ) VALUES (?1, ?2, '', ?3, ?4, ?5, ?6, '', 'medium', 'published', 0, ?7, ?7, '1')`
      )
      .bind(
        'std_q_1',
        'sub_cpc',
        'স্ট্যান্ডার্ড প্রশ্ন',
        'Standard Question',
        JSON.stringify(['ক', 'খ', 'গ', 'ঘ']),
        JSON.stringify(['A', 'B', 'C', 'D']),
        '2026-11-29T12:00:00.000Z'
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

    const ownerToken = await signJwt(
      authKeys.privateKey,
      authKeys.kid,
      makeJwtClaims(OWNER_ADMIN_UID, OWNER_ADMIN_EMAIL, fixedNowMs)
    );
    const studentToken = await signJwt(
      authKeys.privateKey,
      authKeys.kid,
      makeJwtClaims('student_1', 'student1@example.com', fixedNowMs)
    );

    // 1. Unauthenticated & Student requests blocked
    const unauthRes = await handler(
      new Request('https://api.example.com/api/admin/previous-year-bank'),
      env
    );
    assert.equal(unauthRes.status, 401);

    const studentRes = await handler(
      new Request('https://api.example.com/api/admin/previous-year-bank', {
        headers: { Authorization: `Bearer ${studentToken}` }
      }),
      env
    );
    assert.equal(studentRes.status, 403);

    // 2. Retired endpoints stay 404
    const retiredRes = await handler(
      new Request('https://api.example.com/api/previous-questions'),
      env
    );
    assert.equal(retiredRes.status, 404);
    const retiredAdminRes = await handler(
      new Request('https://api.example.com/api/admin/previous-questions', {
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(retiredAdminRes.status, 404);

    // 3. Reject year < 2012 and invalid subject ID
    const badYearRes = await handler(
      new Request('https://api.example.com/api/admin/previous-year-bank', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          examYear: 2011,
          subjectId: 'sub_cpc',
          questionBn: 'অবৈধ সালের প্রশ্ন?',
          optionsBn: ['ক', 'খ', 'গ', 'ঘ'],
          correctOptionIndex: 0
        })
      }),
      env
    );
    assert.equal(badYearRes.status, 400);

    const badSubRes = await handler(
      new Request('https://api.example.com/api/admin/previous-year-bank', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          examYear: 2018,
          subjectId: 'sub_invalid',
          questionBn: 'অবৈধ বিষয়ের প্রশ্ন?',
          optionsBn: ['ক', 'খ', 'গ', 'ঘ'],
          correctOptionIndex: 0
        })
      }),
      env
    );
    assert.equal(badSubRes.status, 400);

    // 4. Create valid PYQ items (2012 and future 2028)
    const createRes = await handler(
      new Request('https://api.example.com/api/admin/previous-year-bank', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'pyq_2012_cpc_1',
          examYear: 2012,
          subjectId: 'sub_cpc',
          topicId: 'Res Judicata',
          questionBn: '২০১২ সালে সিপিসি ধারা ১১ সংক্রান্ত প্রশ্ন?',
          optionsBn: ['ধারা ৯', 'ধারা ১০', 'ধারা ১১', 'ধারা ১২'],
          correctOptionIndex: 2,
          explanationBn: 'ধারা ১১ হলো রেস জুডিকাটা।',
          legalReference: 'CPC Sec 11',
          difficulty: 'easy'
        })
      }),
      env
    );
    assert.equal(createRes.status, 200);
    const createdJson = (await createRes.json()) as any;
    assert.equal(createdJson.question.examYear, 2012);
    assert.equal(createdJson.subjectCounts['sub_cpc'], 1);
    assert.equal(createdJson.totalAll, 1);

    await handler(
      new Request('https://api.example.com/api/admin/previous-year-bank', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'pyq_2028_penal_1',
          examYear: 2028,
          subjectId: 'sub_penal',
          topicId: 'Murder',
          questionBn: '২০২৮ সালের দণ্ডবিধি ধারা ৩০০ প্রশ্ন?',
          optionsBn: ['ধারা ২৯৯', 'ধারা ৩০০', 'ধারা ৩০২', 'ধারা ৩০৪'],
          correctOptionIndex: 1,
          explanationBn: 'ধারা ৩০০ তে হত্যার সংজ্ঞা।',
          difficulty: 'hard'
        })
      }),
      env
    );

    // 5. Reassign question subject (sub_penal -> sub_crpc) & year (2028 -> 2027) on edit
    const editRes = await handler(
      new Request('https://api.example.com/api/admin/previous-year-bank', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'pyq_2028_penal_1',
          examYear: 2027,
          subjectId: 'sub_crpc',
          topicId: 'FIR',
          questionBn: '২০২৭ সালের সংশোধিত সিআরপিসি প্রশ্ন?',
          optionsBn: ['ধারা ১৫৪', 'ধারা ১৫৫', 'ধারা ১৬১', 'ধারা ১৬৪'],
          correctOptionIndex: 0,
          explanationBn: 'ধারা ১৫৪ হলো এজাহার।',
          difficulty: 'medium'
        })
      }),
      env
    );
    assert.equal(editRes.status, 200);
    const editJson = (await editRes.json()) as any;
    assert.equal(editJson.subjectCounts['sub_penal'], 0);
    assert.equal(editJson.subjectCounts['sub_crpc'], 1);
    assert.equal(editJson.yearCounts['2027'], 1);
    assert.equal(editJson.yearCounts['2028'], undefined);

    // 6. Combined filters (year + subject)
    const filteredRes = await handler(
      new Request(
        'https://api.example.com/api/admin/previous-year-bank?years=2012&subjectId=sub_cpc',
        { headers: { Authorization: `Bearer ${ownerToken}` } }
      ),
      env
    );
    assert.equal(filteredRes.status, 200);
    const filteredJson = (await filteredRes.json()) as any;
    assert.equal(filteredJson.total, 1);
    assert.equal(filteredJson.questions[0].id, 'pyq_2012_cpc_1');
    assert.equal(filteredJson.totalAll, 2);

    // 7. Standard /api/subjects/counts remains strictly isolated from PYQ bank
    const stdCountRes = await handler(
      new Request('https://api.example.com/api/subjects/counts'),
      env
    );
    assert.equal(stdCountRes.status, 200);
    const stdCountJson = (await stdCountRes.json()) as any;
    assert.equal(stdCountJson.counts['sub_cpc'], 1); // Only std_q_1
    assert.equal(stdCountJson.counts['sub_crpc'] ?? 0, 0);

    // 8. Delete test
    const delRes = await handler(
      new Request('https://api.example.com/api/admin/previous-year-bank/pyq_2028_penal_1', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(delRes.status, 200);
    const delJson = (await delRes.json()) as any;
    assert.equal(delJson.totalAll, 1);
    assert.equal(stub.getDoc('previousYearQuestions', 'pyq_2028_penal_1'), undefined);
    assert.equal(stub.getDoc('previousYearQuestionKeys', 'pyq_2028_penal_1'), undefined);
  });

  test('5. Worker bulk import handles multi-chunk batches (300 items crossing Firestore 360-op commit limit)', async () => {
    const db = await createConfiguredD1();
    const authKeys = await generateRs256Keypair('kid_pyq_bulk');
    const stub = createFakeFirestore();
    const fixedNowMs = Date.UTC(2026, 10, 29, 12, 0, 0);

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

    const items = Array.from({ length: 300 }, (_, i) => ({
      examYear: 2012 + (i % 15),
      subjectId: INITIAL_SUBJECTS[i % INITIAL_SUBJECTS.length].id,
      topicId: `Topic_${i % 10}`,
      questionBn: `বাল্ক ইম্পোর্ট প্রশ্ন সংখ্যা ${i + 100} (বিগত বছর)?`,
      optionsBn: [`ক_${i}`, `খ_${i}`, `গ_${i}`, `ঘ_${i}`],
      correctOptionIndex: i % 4,
      explanationBn: `ব্যাখ্যা ${i}`,
      legalReference: `Sec ${(i % 100) + 1}`,
      difficulty: i % 3 === 0 ? 'easy' : i % 3 === 1 ? 'medium' : 'hard'
    }));

    // Add 1 duplicate + 1 invalid (<2012)
    items.push({
      ...items[0],
      questionBn: items[0].questionBn
    });
    items.push({
      ...items[0],
      examYear: 2010,
      questionBn: 'অবৈধ সালের বাল্ক প্রশ্ন?'
    });

    const res = await handler(
      new Request('https://api.example.com/api/admin/previous-year-bank/import', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, skipDuplicates: true })
      }),
      env
    );

    assert.equal(res.status, 200);
    const json = (await res.json()) as any;
    assert.equal(json.importedCount, 300);
    assert.equal(json.duplicateCount, 1);
    assert.equal(json.invalidCount, 1);
    assert.equal(json.totalAll, 300);

    for (const s of INITIAL_SUBJECTS) {
      assert.ok(json.subjectCounts[s.id] >= 42, `Subject ${s.id} should have >=42 imported questions`);
    }
    assert.equal(stub.listCol('previousYearQuestions').length, 300);
    assert.equal(stub.listCol('previousYearQuestionKeys').length, 300);
  });

  test('6. Snapshot immutability: Model Test from PYQ stays frozen even after source PYQs are edited or deleted, and grades accurately', async () => {
    const db = await createConfiguredD1();
    const authKeys = await generateRs256Keypair('kid_pyq_snap');
    const stub = createFakeFirestore();
    const fixedNowMs = Date.UTC(2026, 10, 29, 12, 0, 0);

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

    // Seed active student subscription + register active session via /api/auth/session
    const studentUid = 'student_snap_test';
    const studentToken = await signJwt(
      authKeys.privateKey,
      authKeys.kid,
      makeJwtClaims(studentUid, 'student.snap@example.com', fixedNowMs)
    );
    const activeExpiry = new Date(fixedNowMs + 30 * 86_400_000).toISOString();
    const startIso = new Date(fixedNowMs - 86_400_000).toISOString();
    stub.seedDoc('users', studentUid, {
      uid: studentUid,
      name: 'Snapshot Student',
      email: 'student.snap@example.com',
      role: 'student',
      subscriptionStatus: 'active'
    });
    stub.seedDoc('subscriptions', 'sub_snap_1', {
      id: 'sub_snap_1',
      userId: studentUid,
      studentName: 'Snapshot Student',
      studentPhone: '01700000009',
      packageId: 'pkg_monthly',
      packageNameBn: 'মাসিক প্যাক',
      packageNameEn: 'Monthly Pack',
      pricePaid: 199,
      paymentRequestId: 'pay_snap_1',
      paymentMethod: 'bKash',
      transactionId: 'TRX_SNAP_1',
      activatedAt: startIso,
      expiresAt: activeExpiry,
      validityType: 'days',
      status: 'active',
      createdAt: startIso
    });
    await upsertSubscriptionD1(
      db,
      {
        id: 'sub_snap_1',
        userId: studentUid,
        studentName: 'Snapshot Student',
        studentPhone: '01700000009',
        packageId: 'pkg_monthly',
        packageNameBn: 'মাসিক প্যাক',
        packageNameEn: 'Monthly Pack',
        pricePaid: 199,
        paymentRequestId: 'pay_snap_1',
        paymentMethod: 'bKash',
        transactionId: 'TRX_SNAP_1',
        activatedAt: startIso,
        expiresAt: activeExpiry,
        validityType: 'days',
        status: 'active',
        createdAt: startIso
      },
      true
    );

    const sessRes = await handler(
      new Request('https://api.example.com/api/auth/session', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ deviceInfo: 'TestBrowser/1.0' })
      }),
      env
    );
    assert.equal(sessRes.status, 200);
    const { sessionId } = (await sessRes.json()) as { sessionId: string };

    // Seed 3 PYQs across 2015 and 2024 and different subjects
    const seedPyqs = [
      {
        id: 'pyq_snap_a',
        examYear: 2015,
        subjectId: 'sub_cpc',
        questionBn: 'মূল স্ন্যাপশট প্রশ্ন ক (২০১৫)?',
        optionsBn: ['সঠিক ক', 'ভুল খ', 'ভুল গ', 'ভুল ঘ'],
        correctOptionIndex: 0,
        explanationBn: 'মূল ব্যাখ্যা ক (২০১৫)।'
      },
      {
        id: 'pyq_snap_b',
        examYear: 2024,
        subjectId: 'sub_evidence',
        questionBn: 'মূল স্ন্যাপশট প্রশ্ন খ (২০২৪)?',
        optionsBn: ['ভুল ১', 'সঠিক ২', 'ভুল ৩', 'ভুল ৪'],
        correctOptionIndex: 1,
        explanationBn: 'মূল ব্যাখ্যা খ (২০২৪)।'
      },
      {
        id: 'pyq_snap_c',
        examYear: 2024,
        subjectId: 'sub_bar_ethics',
        questionBn: 'অতিরিক্ত প্রশ্ন গ (অন্তর্ভুক্ত নয়)?',
        optionsBn: ['১', '২', '৩', '৪'],
        correctOptionIndex: 2,
        explanationBn: 'ব্যাখ্যা গ।'
      }
    ];

    for (const q of seedPyqs) {
      const saveRes = await handler(
        new Request('https://api.example.com/api/admin/previous-year-bank', {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(q)
        }),
        env
      );
      assert.equal(saveRes.status, 200);
    }

    // Create Model Test filtering 2015+2024 with subjects sub_cpc + sub_evidence (expects 2 questions)
    const createMtRes = await handler(
      new Request('https://api.example.com/api/admin/previous-year-bank/model-test', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          titleBn: 'বিগত বছর স্পেশাল টেস্ট ২০১৫-২০২৪',
          titleEn: 'Previous Year Special Test 2015-2024',
          selectionMode: 'filtered',
          years: [2015, 2024],
          subjectIds: ['sub_cpc', 'sub_evidence'],
          durationMinutes: 30,
          negativeMarkRatio: 0.25,
          isPaid: true
        })
      }),
      env
    );
    assert.equal(createMtRes.status, 200);
    const mtJson = (await createMtRes.json()) as any;
    const examId = mtJson.exam.id as string;
    assert.equal(mtJson.selectedCount, 2);
    assert.equal(mtJson.exam.questionSource, 'previous_year_snapshot');
    assert.deepEqual(mtJson.exam.sourceYears, [2015, 2024]);
    assert.equal(mtJson.subjectBreakdown['sub_cpc'], 1);
    assert.equal(mtJson.subjectBreakdown['sub_evidence'], 1);

    // Test Random Mode & Manual Mode creation too
    const createRandomRes = await handler(
      new Request('https://api.example.com/api/admin/previous-year-bank/model-test', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          titleEn: 'Random PYQ 2-Q Test',
          selectionMode: 'random',
          randomCount: 2,
          durationMinutes: 15,
          isPaid: false
        })
      }),
      env
    );
    assert.equal(createRandomRes.status, 200);
    const randJson = (await createRandomRes.json()) as any;
    assert.equal(randJson.selectedCount, 2);

    const createManualRes = await handler(
      new Request('https://api.example.com/api/admin/previous-year-bank/model-test', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          titleEn: 'Manual PYQ 1-Q Test',
          selectionMode: 'manual',
          questionIds: ['pyq_snap_c'],
          durationMinutes: 10,
          isPaid: false
        })
      }),
      env
    );
    assert.equal(createManualRes.status, 200);
    const manualJson = (await createManualRes.json()) as any;
    assert.equal(manualJson.selectedCount, 1);

    // NOW EDIT pyq_snap_a (flip options + correct answer + stem) AND DELETE pyq_snap_b from PYQ bank!
    const editAfterRes = await handler(
      new Request('https://api.example.com/api/admin/previous-year-bank', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'pyq_snap_a',
          examYear: 2026,
          subjectId: 'sub_sra',
          questionBn: 'পরিবর্তিত ব্যাংক প্রশ্ন (মডেল টেস্টে আসা উচিত নয়)!',
          optionsBn: ['নতুন ১', 'নতুন ২', 'নতুন ৩', 'নতুন ৪'],
          correctOptionIndex: 3,
          explanationBn: 'নতুন ব্যাখ্যা'
        })
      }),
      env
    );
    assert.equal(editAfterRes.status, 200);

    const deleteAfterRes = await handler(
      new Request('https://api.example.com/api/admin/previous-year-bank/pyq_snap_b', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(deleteAfterRes.status, 200);

    // Even after sync-cache (D1 wipe & rebuild from Firestore), snapshot tables remain preserved!
    const syncRes = await handler(
      new Request('https://api.example.com/api/admin/previous-year-bank/sync-cache', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` }
      }),
      env
    );
    assert.equal(syncRes.status, 200);
    const syncJson = (await syncRes.json()) as any;
    assert.ok(syncJson.snapshotCount >= 2);

    // Student fetches questions & starts exam -> MUST see original frozen stems/options WITHOUT leaked keys
    const getQRes = await handler(
      new Request(`https://api.example.com/api/questions?examId=${encodeURIComponent(examId)}`, {
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'x-session-id': sessionId
        }
      }),
      env
    );
    assert.equal(getQRes.status, 200);
    const getQJson = (await getQRes.json()) as any;
    assert.equal(getQJson.questions.length, 2);
    const snapQById = new Map<string, any>(getQJson.questions.map((q: any) => [q.id, q]));
    assert.equal(snapQById.get('pyq_snap_a')?.questionBn, 'মূল স্ন্যাপশট প্রশ্ন ক (২০১৫)?');
    assert.equal(snapQById.get('pyq_snap_b')?.questionBn, 'মূল স্ন্যাপশট প্রশ্ন খ (২০২৪)?');
    assert.equal('correctOptionIndex' in snapQById.get('pyq_snap_a'), false);
    assert.equal('explanationBn' in snapQById.get('pyq_snap_a'), false);

    const startRes = await handler(
      new Request('https://api.example.com/api/exams/start', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'x-session-id': sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ examId })
      }),
      env
    );
    assert.equal(startRes.status, 200);
    const startJson = (await startRes.json()) as any;
    assert.ok(startJson.attempt?.id);
    assert.equal(startJson.questions.length, 2);

    // Submit with ORIGINAL frozen correct answers (0 for pyq_snap_a, 1 for pyq_snap_b)
    const submitRes = await handler(
      new Request('https://api.example.com/api/exams/submit', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentToken}`,
          'x-session-id': sessionId,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          attemptId: startJson.attempt.id,
          examId,
          answers: {
            pyq_snap_a: 0,
            pyq_snap_b: 1
          },
          timeSpentSeconds: 120
        })
      }),
      env
    );
    assert.equal(submitRes.status, 200);
    const submitJson = (await submitRes.json()) as any;
    assert.equal(submitJson.result.correctAnswersCount, 2);
    assert.equal(submitJson.result.incorrectAnswersCount, 0);
    assert.equal(submitJson.result.finalScore, 2);

    const gradedQMap = new Map<string, any>(submitJson.result.questions.map((q: any) => [q.id, q]));
    assert.equal(gradedQMap.get('pyq_snap_a')?.explanationBn, 'মূল ব্যাখ্যা ক (২০১৫)।');
    assert.equal(gradedQMap.get('pyq_snap_b')?.explanationBn, 'মূল ব্যাখ্যা খ (২০২৪)।');
  });
});
