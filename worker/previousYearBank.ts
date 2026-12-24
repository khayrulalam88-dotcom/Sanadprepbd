import { parsePyqExamSource, pyqExamSourceSql, type PyqExamSource } from '../src/utils/pyqExamSource.ts';
import { INITIAL_SUBJECTS } from '../src/data/mockData.ts';
import type { Exam, ExamType, QuestionDifficulty, QuestionStatus } from '../src/types/index.ts';
import { normalizeText, parseCorrectOption } from '../src/utils/csvParser.ts';
import {
  MAX_PREVIOUS_EXAM_YEAR,
  MIN_PREVIOUS_EXAM_YEAR,
  normalizeDifficulty,
  parseValidExamYear,
  resolveCanonicalPreviousYearSubject
} from '../src/utils/previousYearCsvParser.ts';
import { upsertExamCacheD1, writeAuditLogD1 } from './d1Store.ts';
import { assertOwnerAdmin, authenticateFirebaseRequest, type JwksFetcher } from './firebaseAuth.ts';
import type { FirestoreRestClient, FirestoreWriteOp } from './firestoreRest.ts';
import { sanitizeQuestion } from './questionCache.ts';
import {
  WorkerHttpError,
  type AuditLog,
  type D1Database,
  type D1PreparedStatement,
  type DecodedAuthUser,
  type PreviousYearQuestionKeyRecord,
  type SanitizedPreviousYearQuestion,
  type SanitizedQuestion,
  type ServerPreviousYearQuestion,
  type ServerQuestion,
  type WorkerEnv
} from './types.ts';

const PYQ_META_ROW_ID = 'previousYearQuestionBankVersion';
const CANONICAL_SUBJECT_IDS = new Set(INITIAL_SUBJECTS.map(s => s.id));
const MAX_IMPORT_ITEMS_PER_REQUEST = 5000;
const MAX_IMPORT_BODY_BYTES = 4_194_304; // 4 MB
const MAX_STANDARD_BODY_BYTES = 131_072; // 128 KB
const MAX_MODEL_TEST_QUESTIONS = 500;
let pyqVersionSeq = 0;

export interface PreviousYearBankRouteContext {
  request: Request;
  url: URL;
  pathname: string;
  method: string;
  env: WorkerEnv;
  projectId: string;
  nowMs: number;
  firestoreClient: FirestoreRestClient;
  jwksFetcher?: JwksFetcher;
  tokenVerifier?: (idToken: string) => Promise<DecodedAuthUser>;
}

export interface PreviousYearBankRouteResult {
  status: number;
  payload: unknown;
  headers?: Record<string, string>;
}

interface PyqRow {
  id: string;
  exam_year: number;
  subject_id: string;
  topic_id: string | null;
  question_bn: string;
  question_en: string;
  options_bn_json: string;
  options_en_json: string;
  legal_reference: string;
  difficulty: QuestionDifficulty;
  status: QuestionStatus;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  correct_option_index: number | null;
  explanation_bn: string | null;
  explanation_en: string | null;
  key_legal_reference: string | null;
}

function makeId(prefix: string, nowMs: number): string {
  const rand =
    typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${nowMs}_${rand}`;
}

function nextSyncVersion(nowMs: number): { version: number; token: string } {
  pyqVersionSeq += 1;
  return {
    version: nowMs * 1000 + (pyqVersionSeq % 1000),
    token: `${nowMs}_${pyqVersionSeq}`
  };
}

function safeJsonParseArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(x => String(x ?? '')) : [];
  } catch {
    return [];
  }
}

function rowToServerPyq(row: PyqRow): ServerPreviousYearQuestion {
  const optionsBn = safeJsonParseArray(row.options_bn_json);
  const optionsEnRaw = safeJsonParseArray(row.options_en_json);
  const optionsEn = optionsEnRaw.length === 4 ? optionsEnRaw : optionsBn;
  const correctIdx =
    typeof row.correct_option_index === 'number' &&
    Number.isInteger(row.correct_option_index) &&
    row.correct_option_index >= 0 &&
    row.correct_option_index <= 3
      ? row.correct_option_index
      : 0;

  return {
    id: row.id,
    examYear: Number(row.exam_year),
    subjectId: row.subject_id,
    ...(row.topic_id ? { topicId: row.topic_id } : {}),
    questionBn: row.question_bn,
    questionEn: row.question_en || row.question_bn,
    optionsBn,
    optionsEn,
    legalReference: row.legal_reference || row.key_legal_reference || '',
    difficulty:
      row.difficulty === 'easy' || row.difficulty === 'hard' ? row.difficulty : 'medium',
    status: row.status === 'draft' || row.status === 'reviewed' ? row.status : 'published',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.created_by ? { createdBy: row.created_by } : {}),
    correctOptionIndex: correctIdx,
    explanationBn: row.explanation_bn ?? '',
    explanationEn: row.explanation_en ?? row.explanation_bn ?? ''
  };
}

async function parseJsonBody(
  request: Request,
  maxBytes: number = MAX_STANDARD_BODY_BYTES
): Promise<Record<string, unknown>> {
  const contentLength = Number(request.headers.get('content-length') || '0');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new WorkerHttpError(413, 'PAYLOAD_TOO_LARGE', 'Request payload too large.');
  }
  const raw = await request.text();
  if (!raw || !raw.trim()) return {};
  if (raw.length > maxBytes) {
    throw new WorkerHttpError(413, 'PAYLOAD_TOO_LARGE', 'Request payload too large.');
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new WorkerHttpError(400, 'INVALID_REQUEST', 'Request body must be a JSON object.');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof WorkerHttpError) throw err;
    throw new WorkerHttpError(400, 'INVALID_JSON', 'Invalid JSON request body.');
  }
}

async function commitWritesChunked(
  client: FirestoreRestClient,
  writes: FirestoreWriteOp[],
  chunkSize = 360
): Promise<void> {
  for (let i = 0; i < writes.length; i += chunkSize) {
    await client.commitWrites(writes.slice(i, i + chunkSize));
  }
}

function normalizeStatus(raw: unknown): QuestionStatus {
  if (raw === 'draft' || raw === 'reviewed' || raw === 'published') return raw;
  return 'published';
}

function validateAndNormalizePyqInput(
  raw: Record<string, unknown>,
  nowIso: string,
  creatorLabel: string,
  options?: { allowAutoId?: boolean; nowMs?: number }
): {
  sanitized: SanitizedPreviousYearQuestion;
  keyRecord: PreviousYearQuestionKeyRecord;
  full: ServerPreviousYearQuestion;
} {
  const parsedYear = parseValidExamYear(raw.examYear ?? raw.year);
  if (parsedYear === null) {
    throw new WorkerHttpError(
      400,
      'INVALID_EXAM_YEAR',
      `Valid examination year (>= ${MIN_PREVIOUS_EXAM_YEAR}) is required.`
    );
  }

  const rawSub = String(raw.subjectId ?? raw.subject ?? '').trim();
  const resolvedSub = resolveCanonicalPreviousYearSubject(rawSub, INITIAL_SUBJECTS);
  if (!resolvedSub || !CANONICAL_SUBJECT_IDS.has(resolvedSub.subjectId)) {
    throw new WorkerHttpError(
      400,
      'INVALID_SUBJECT_ID',
      'Subject must match one of the 7 official Sanad Prep BD subjects.'
    );
  }

  const questionBn = String(raw.questionBn ?? raw.question ?? '').trim();
  if (questionBn.length < 3 || questionBn.length > 1000) {
    throw new WorkerHttpError(
      400,
      'INVALID_QUESTION',
      'Question text is required and must be 3 to 1000 characters.'
    );
  }

  const rawQuestionEn = String(raw.questionEn ?? '').trim();
  const questionEn = (rawQuestionEn || questionBn).slice(0, 1000);

  let optionsBn: string[] = [];
  if (Array.isArray(raw.optionsBn) && raw.optionsBn.length === 4) {
    optionsBn = raw.optionsBn.map(o => String(o ?? '').trim());
  } else if (Array.isArray(raw.options) && raw.options.length === 4) {
    optionsBn = raw.options.map(o => String(o ?? '').trim());
  } else if (
    raw.optionA !== undefined &&
    raw.optionB !== undefined &&
    raw.optionC !== undefined &&
    raw.optionD !== undefined
  ) {
    optionsBn = [
      String(raw.optionA ?? '').trim(),
      String(raw.optionB ?? '').trim(),
      String(raw.optionC ?? '').trim(),
      String(raw.optionD ?? '').trim()
    ];
  }

  if (optionsBn.length !== 4 || optionsBn.some(opt => !opt)) {
    throw new WorkerHttpError(400, 'INVALID_OPTIONS', 'Exactly 4 non-empty options (A-D) are required.');
  }

  const rawOptsEn = Array.isArray(raw.optionsEn) ? raw.optionsEn.map(o => String(o ?? '').trim()) : [];
  const optionsEn =
    rawOptsEn.length === 4 && rawOptsEn.every(Boolean) ? rawOptsEn : [...optionsBn];

  let correctOptionIndex: number | null = null;
  if (
    typeof raw.correctOptionIndex === 'number' &&
    Number.isInteger(raw.correctOptionIndex) &&
    raw.correctOptionIndex >= 0 &&
    raw.correctOptionIndex <= 3
  ) {
    correctOptionIndex = raw.correctOptionIndex;
  } else if (raw.correctAnswer !== undefined || raw.correctOptionIndex !== undefined) {
    const rawAns = String(raw.correctAnswer ?? raw.correctOptionIndex ?? '').trim();
    const resolvedAns = parseCorrectOption(rawAns, [
      optionsBn[0],
      optionsBn[1],
      optionsBn[2],
      optionsBn[3]
    ]);
    if (resolvedAns) {
      correctOptionIndex = resolvedAns.index;
    }
  }

  if (correctOptionIndex === null) {
    throw new WorkerHttpError(
      400,
      'INVALID_CORRECT_OPTION',
      'correctOptionIndex must be 0, 1, 2, or 3 (or valid A/B/C/D answer).'
    );
  }

  const rawId = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!rawId && options?.allowAutoId === false) {
    throw new WorkerHttpError(400, 'INVALID_QUESTION_ID', 'Valid question id is required.');
  }
  const id = rawId || makeId(`pyq_${parsedYear}`, options?.nowMs ?? Date.now());
  if (!/^[a-zA-Z0-9_-]{3,128}$/.test(id)) {
    throw new WorkerHttpError(400, 'INVALID_QUESTION_ID', 'Question ID contains invalid characters.');
  }

  const topicId = String(raw.topicId ?? raw.topic ?? '').trim().slice(0, 200);
  const legalReference = String(raw.legalReference ?? raw.source ?? '').trim().slice(0, 300);
  const explanationBn = String(raw.explanationBn ?? raw.explanation ?? '').trim().slice(0, 2000);
  const explanationEn = (
    String(raw.explanationEn ?? '').trim() || explanationBn
  ).slice(0, 2000);
  const difficulty = normalizeDifficulty(raw.difficulty);
  const status = normalizeStatus(raw.status);
  const createdAt =
    typeof raw.createdAt === 'string' && raw.createdAt.trim() ? raw.createdAt.trim() : nowIso;
  const createdBy =
    typeof raw.createdBy === 'string' && raw.createdBy.trim() ? raw.createdBy.trim() : creatorLabel;

  const sanitized: SanitizedPreviousYearQuestion = {
    id,
    examYear: parsedYear,
    subjectId: resolvedSub.subjectId,
    ...(topicId ? { topicId } : {}),
    questionBn,
    questionEn,
    optionsBn,
    optionsEn,
    legalReference,
    difficulty,
    status,
    createdAt,
    updatedAt: nowIso,
    createdBy
  };

  const keyRecord: PreviousYearQuestionKeyRecord = {
    id,
    examYear: parsedYear,
    subjectId: resolvedSub.subjectId,
    correctOptionIndex,
    explanationBn,
    explanationEn,
    legalReference,
    updatedAt: nowIso
  };

  const full: ServerPreviousYearQuestion = {
    ...sanitized,
    correctOptionIndex,
    explanationBn,
    explanationEn
  };

  return { sanitized, keyRecord, full };
}

function buildQuestionUpsertStatements(
  db: D1Database,
  q: ServerPreviousYearQuestion,
  syncedVersion: number
): D1PreparedStatement[] {
  return [
    db
      .prepare(
        `INSERT INTO previous_year_questions_cache (
           id, exam_year, subject_id, topic_id, question_bn, question_en,
           options_bn_json, options_en_json, legal_reference, difficulty, status,
           created_at, updated_at, created_by, synced_version
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
         ON CONFLICT(id) DO UPDATE SET
           exam_year = excluded.exam_year,
           subject_id = excluded.subject_id,
           topic_id = excluded.topic_id,
           question_bn = excluded.question_bn,
           question_en = excluded.question_en,
           options_bn_json = excluded.options_bn_json,
           options_en_json = excluded.options_en_json,
           legal_reference = excluded.legal_reference,
           difficulty = excluded.difficulty,
           status = excluded.status,
           updated_at = excluded.updated_at,
           synced_version = excluded.synced_version`
      )
      .bind(
        q.id,
        q.examYear,
        q.subjectId,
        q.topicId ?? null,
        q.questionBn,
        q.questionEn,
        JSON.stringify(q.optionsBn),
        JSON.stringify(q.optionsEn),
        q.legalReference ?? '',
        q.difficulty,
        q.status,
        q.createdAt,
        q.updatedAt,
        q.createdBy ?? null,
        syncedVersion
      ),
    db
      .prepare(
        `INSERT INTO previous_year_question_keys_cache (
           question_id, exam_year, subject_id, correct_option_index,
           explanation_bn, explanation_en, legal_reference, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(question_id) DO UPDATE SET
           exam_year = excluded.exam_year,
           subject_id = excluded.subject_id,
           correct_option_index = excluded.correct_option_index,
           explanation_bn = excluded.explanation_bn,
           explanation_en = excluded.explanation_en,
           legal_reference = excluded.legal_reference,
           updated_at = excluded.updated_at`
      )
      .bind(
        q.id,
        q.examYear,
        q.subjectId,
        q.correctOptionIndex,
        q.explanationBn ?? '',
        q.explanationEn ?? '',
        q.legalReference ?? '',
        q.updatedAt
      )
  ];
}

export async function upsertBatchPreviousYearQuestionsD1(
  db: D1Database,
  items: ServerPreviousYearQuestion[],
  nowMs: number
): Promise<void> {
  if (items.length === 0) return;
  const { version } = nextSyncVersion(nowMs);
  const stmts: D1PreparedStatement[] = [];
  for (const item of items) {
    stmts.push(...buildQuestionUpsertStatements(db, item, version));
  }
  for (let i = 0; i < stmts.length; i += 24) {
    await db.batch(stmts.slice(i, i + 24));
  }
}

export async function syncPreviousYearBankToD1(
  db: D1Database,
  ownerClient: FirestoreRestClient,
  nowMs: number,
  options?: { replaceAll?: boolean }
): Promise<{ questionCount: number; snapshotCount: number; synced: boolean }> {
  const nowIso = new Date(nowMs).toISOString();
  const [fsQuestions, fsKeys, fsSnapshots, fsKeySnapshots] = await Promise.all([
    ownerClient.listDocuments<Record<string, unknown>>('previousYearQuestions', {
      pageSize: 500,
      maxPages: 25,
      fallbackToRunQueryOn403: true
    }),
    ownerClient
      .listDocuments<Record<string, unknown>>('previousYearQuestionKeys', {
        pageSize: 500,
        maxPages: 25,
        fallbackToRunQueryOn403: true
      })
      .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
    ownerClient
      .listDocuments<Record<string, unknown>>('examQuestionSnapshots', {
        pageSize: 500,
        maxPages: 25,
        fallbackToRunQueryOn403: true
      })
      .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
    ownerClient
      .listDocuments<Record<string, unknown>>('examQuestionKeySnapshots', {
        pageSize: 500,
        maxPages: 25,
        fallbackToRunQueryOn403: true
      })
      .catch(() => [] as Array<Record<string, unknown> & { id: string }>)
  ]);

  const keyById = new Map<string, Record<string, unknown>>();
  for (const k of fsKeys) {
    if (k.id) keyById.set(k.id, k);
  }

  const { version, token } = nextSyncVersion(nowMs);
  const validItems: ServerPreviousYearQuestion[] = [];

  for (const doc of fsQuestions) {
    const kDoc = keyById.get(doc.id);
    const mergedRaw: Record<string, unknown> = {
      ...doc,
      id: doc.id,
      ...(kDoc
        ? {
            correctOptionIndex: kDoc.correctOptionIndex,
            explanationBn: kDoc.explanationBn ?? doc.explanationBn,
            explanationEn: kDoc.explanationEn ?? doc.explanationEn,
            legalReference: kDoc.legalReference ?? doc.legalReference
          }
        : {})
    };
    try {
      const normalized = validateAndNormalizePyqInput(mergedRaw, nowIso, 'Owner Admin', { nowMs });
      validItems.push(normalized.full);
    } catch {
      // Skip malformed legacy/incomplete Firestore doc cleanly during resync
    }
  }

  if (options?.replaceAll) {
    await db.batch([
      db.prepare(`DELETE FROM previous_year_questions_cache`),
      db.prepare(`DELETE FROM previous_year_question_keys_cache`)
    ]);
  }

  await upsertBatchPreviousYearQuestionsD1(db, validItems, nowMs);

  // Also backfill any frozen exam snapshots from Firestore into D1
  const snapshotStmts: D1PreparedStatement[] = [];
  let snapshotCount = 0;

  for (const snap of fsSnapshots) {
    const examId = String(snap.examId ?? '').trim();
    const questionId = String(snap.questionId ?? '').trim();
    const snapshotId = snap.id || (examId && questionId ? `${examId}__${questionId}` : '');
    if (!snapshotId || !examId || !questionId) continue;

    const parsedYear =
      snap.examYear !== null && snap.examYear !== undefined
        ? parseValidExamYear(snap.examYear)
        : null;
    const subjectId = String(snap.subjectId ?? '').trim();
    const sortOrder = Number.isFinite(Number(snap.sortOrder)) ? Number(snap.sortOrder) : 0;
    const bankType: 'general' | 'previous_year' = parsedYear ? 'previous_year' : 'general';
    const payload = sanitizeQuestion({
      id: questionId,
      subjectId,
      ...(typeof snap.topicId === 'string' && snap.topicId.trim() ? { topicId: snap.topicId.trim() } : {}),
      bankType,
      sourceType: bankType,
      ...(parsedYear !== null ? { examYear: parsedYear } : {}),
      questionBn: String(snap.questionBn ?? ''),
      questionEn: String(snap.questionEn ?? snap.questionBn ?? ''),
      optionsBn: Array.isArray(snap.optionsBn) ? snap.optionsBn.map(o => String(o ?? '')) : [],
      optionsEn: Array.isArray(snap.optionsEn) ? snap.optionsEn.map(o => String(o ?? '')) : [],
      legalReference: String(snap.legalReference ?? ''),
      difficulty:
        snap.difficulty === 'easy' || snap.difficulty === 'hard' ? snap.difficulty : 'medium',
      status: snap.status === 'draft' || snap.status === 'reviewed' ? snap.status : 'published',
      isDemoSample: false,
      createdAt: String(snap.createdAt ?? nowIso),
      updatedAt: String(snap.updatedAt ?? nowIso)
    });

    snapshotStmts.push(
      db
        .prepare(
          `INSERT INTO edge_exam_question_snapshots (
             snapshot_id, exam_id, question_id, exam_year, subject_id, sort_order, payload_json, created_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
           ON CONFLICT(snapshot_id) DO UPDATE SET
             sort_order = excluded.sort_order,
             payload_json = excluded.payload_json`
        )
        .bind(
          snapshotId,
          examId,
          questionId,
          parsedYear,
          subjectId,
          sortOrder,
          JSON.stringify(payload),
          String(snap.createdAt ?? nowIso)
        )
    );
    snapshotCount += 1;
  }

  for (const keySnap of fsKeySnapshots) {
    const examId = String(keySnap.examId ?? '').trim();
    const questionId = String(keySnap.questionId ?? '').trim();
    const snapshotId = keySnap.id || (examId && questionId ? `${examId}__${questionId}` : '');
    const correctIdx = Number(keySnap.correctOptionIndex);
    if (
      !snapshotId ||
      !examId ||
      !questionId ||
      !Number.isInteger(correctIdx) ||
      correctIdx < 0 ||
      correctIdx > 3
    ) {
      continue;
    }

    snapshotStmts.push(
      db
        .prepare(
          `INSERT INTO edge_exam_question_key_snapshots (
             snapshot_id, exam_id, question_id, correct_option_index,
             explanation_bn, explanation_en, legal_reference, created_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
           ON CONFLICT(snapshot_id) DO UPDATE SET
             correct_option_index = excluded.correct_option_index,
             explanation_bn = excluded.explanation_bn,
             explanation_en = excluded.explanation_en,
             legal_reference = excluded.legal_reference`
        )
        .bind(
          snapshotId,
          examId,
          questionId,
          correctIdx,
          String(keySnap.explanationBn ?? ''),
          String(keySnap.explanationEn ?? keySnap.explanationBn ?? ''),
          String(keySnap.legalReference ?? ''),
          nowIso
        )
    );
  }

  for (let i = 0; i < snapshotStmts.length; i += 24) {
    await db.batch(snapshotStmts.slice(i, i + 24));
  }

  const countRow = await db
    .prepare(`SELECT COUNT(*) AS cnt FROM previous_year_questions_cache`)
    .first<{ cnt: number }>();
  const finalCount = Number(countRow?.cnt ?? validItems.length);

  await db
    .prepare(
      `INSERT INTO previous_year_bank_meta (id, version, version_token, synced_at, question_count)
       VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(id) DO UPDATE SET
         version = excluded.version,
         version_token = excluded.version_token,
         synced_at = excluded.synced_at,
         question_count = excluded.question_count`
    )
    .bind(PYQ_META_ROW_ID, version, token, nowIso, finalCount)
    .run();

  return { questionCount: finalCount, snapshotCount, synced: true };
}

export async function ensurePreviousYearBankSyncedD1(
  db: D1Database,
  ownerClient: FirestoreRestClient,
  nowMs: number
): Promise<void> {
  const meta = await db
    .prepare(`SELECT id, question_count FROM previous_year_bank_meta WHERE id = ?1`)
    .bind(PYQ_META_ROW_ID)
    .first<{ id: string; question_count: number }>();

  if (meta) return;

  const existingRow = await db
    .prepare(`SELECT COUNT(*) AS cnt FROM previous_year_questions_cache`)
    .first<{ cnt: number }>();
  if (Number(existingRow?.cnt ?? 0) > 0) {
    return;
  }

  await syncPreviousYearBankToD1(db, ownerClient, nowMs).catch(() => undefined);
}

interface PyqQueryFilter {
  examSource?: PyqExamSource;
  years?: number[];
  subjectIds?: string[];
  topic?: string;
  difficulty?: QuestionDifficulty;
  search?: string;
  ids?: string[];
  limit?: number;
  offset?: number;
}

function buildPyqWhereClause(
  filter: PyqQueryFilter,
  options?: { omitSubjects?: boolean }
): { whereSql: string; binds: unknown[] } {
  const clauses: string[] = [];
  const binds: unknown[] = [];
  let idx = 1;
  if (filter.examSource && filter.examSource !== 'all') {
    clauses.push(pyqExamSourceSql(filter.examSource, 'q.legal_reference'));
  }

  if (filter.ids && filter.ids.length > 0) {
    const placeholders = filter.ids.map(() => `?${idx++}`).join(', ');
    clauses.push(`q.id IN (${placeholders})`);
    binds.push(...filter.ids);
  }

  if (filter.years && filter.years.length > 0) {
    const placeholders = filter.years.map(() => `?${idx++}`).join(', ');
    clauses.push(`q.exam_year IN (${placeholders})`);
    binds.push(...filter.years);
  }

  if (!options?.omitSubjects && filter.subjectIds && filter.subjectIds.length > 0) {
    const placeholders = filter.subjectIds.map(() => `?${idx++}`).join(', ');
    clauses.push(`q.subject_id IN (${placeholders})`);
    binds.push(...filter.subjectIds);
  }

  if (filter.topic && filter.topic.trim()) {
    clauses.push(`LOWER(COALESCE(q.topic_id, '')) LIKE ?${idx++}`);
    binds.push(`%${filter.topic.trim().toLowerCase()}%`);
  }

  if (filter.difficulty) {
    clauses.push(`q.difficulty = ?${idx++}`);
    binds.push(filter.difficulty);
  }

  if (filter.search && filter.search.trim()) {
    const term = `%${filter.search.trim().toLowerCase()}%`;
    clauses.push(
      `(LOWER(q.question_bn) LIKE ?${idx} OR LOWER(q.question_en) LIKE ?${idx + 1} OR LOWER(COALESCE(q.topic_id, '')) LIKE ?${idx + 2} OR LOWER(COALESCE(q.legal_reference, '')) LIKE ?${idx + 3} OR LOWER(q.id) LIKE ?${idx + 4})`
    );
    binds.push(term, term, term, term, term);
    idx += 5;
  }

  return {
    whereSql: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
    binds
  };
}

async function queryPreviousYearBankD1(
  db: D1Database,
  filter: PyqQueryFilter
): Promise<{
  questions: ServerPreviousYearQuestion[];
  total: number;
  totalAll: number;
  subjectCounts: Record<string, number>;
  filteredSubjectCounts: Record<string, number>;
  yearCounts: Record<string, number>;
  yearsAvailable: number[];
  topics: string[];
}> {
  const { whereSql, binds } = buildPyqWhereClause(filter);
  const { whereSql: whereWithoutSub, binds: bindsWithoutSub } = buildPyqWhereClause(filter, {
    omitSubjects: true
  });

  const limitVal = Math.max(1, Math.min(5000, filter.limit ?? 200));
  const offsetVal = Math.max(0, filter.offset ?? 0);
  const limitIdx = binds.length + 1;
  const offsetIdx = binds.length + 2;
  // Source-specific dashboard counts; totalAll remains the full bank count for CSV dedupe.
  const sourceWhere = filter.examSource && filter.examSource !== 'all'
    ? 'WHERE ' + pyqExamSourceSql(filter.examSource)
    : '';

  const [
    rowsRes,
    filteredTotalRow,
    totalAllRow,
    allSubjectRows,
    filteredSubjectRows,
    yearRows,
    topicRows
  ] = await Promise.all([
    db
      .prepare(
        `SELECT q.id, q.exam_year, q.subject_id, q.topic_id, q.question_bn, q.question_en,
                q.options_bn_json, q.options_en_json, q.legal_reference, q.difficulty, q.status,
                q.created_at, q.updated_at, q.created_by,
                k.correct_option_index, k.explanation_bn, k.explanation_en,
                k.legal_reference AS key_legal_reference
         FROM previous_year_questions_cache q
         LEFT JOIN previous_year_question_keys_cache k ON k.question_id = q.id
         ${whereSql}
         ORDER BY q.exam_year DESC, q.subject_id ASC, q.created_at DESC, q.id ASC
         LIMIT ?${limitIdx} OFFSET ?${offsetIdx}`
      )
      .bind(...binds, limitVal, offsetVal)
      .all<PyqRow>(),
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM previous_year_questions_cache q ${whereSql}`)
      .bind(...binds)
      .first<{ cnt: number }>(),
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM previous_year_questions_cache`)
      .first<{ cnt: number }>(),
    db
      .prepare(
        `SELECT subject_id, COUNT(*) AS cnt FROM previous_year_questions_cache${sourceWhere ? ' ' + sourceWhere : ''} GROUP BY subject_id`
      )
      .all<{ subject_id: string; cnt: number }>(),
    db
      .prepare(
        `SELECT q.subject_id, COUNT(*) AS cnt FROM previous_year_questions_cache q ${whereWithoutSub} GROUP BY q.subject_id`
      )
      .bind(...bindsWithoutSub)
      .all<{ subject_id: string; cnt: number }>(),
    db
      .prepare(
        `SELECT exam_year, COUNT(*) AS cnt FROM previous_year_questions_cache${sourceWhere ? ' ' + sourceWhere : ''} GROUP BY exam_year ORDER BY exam_year DESC`
      )
      .all<{ exam_year: number; cnt: number }>(),
    db
      .prepare(
        `SELECT DISTINCT topic_id FROM previous_year_questions_cache WHERE topic_id IS NOT NULL AND TRIM(topic_id) != ''${sourceWhere ? ' AND ' + pyqExamSourceSql(filter.examSource!) : ''} ORDER BY topic_id ASC LIMIT 300`
      )
      .all<{ topic_id: string }>()
  ]);

  const subjectCounts: Record<string, number> = {};
  const filteredSubjectCounts: Record<string, number> = {};
  for (const s of INITIAL_SUBJECTS) {
    subjectCounts[s.id] = 0;
    filteredSubjectCounts[s.id] = 0;
  }
  for (const row of allSubjectRows.results) {
    if (row.subject_id && row.subject_id in subjectCounts) {
      subjectCounts[row.subject_id] = Number(row.cnt ?? 0);
    }
  }
  for (const row of filteredSubjectRows.results) {
    if (row.subject_id && row.subject_id in filteredSubjectCounts) {
      filteredSubjectCounts[row.subject_id] = Number(row.cnt ?? 0);
    }
  }

  const yearCounts: Record<string, number> = {};
  const yearsAvailable: number[] = [];
  for (const yr of yearRows.results) {
    const y = Number(yr.exam_year);
    if (Number.isInteger(y)) {
      yearCounts[String(y)] = Number(yr.cnt ?? 0);
      yearsAvailable.push(y);
    }
  }

  return {
    questions: rowsRes.results.map(rowToServerPyq),
    total: Number(filteredTotalRow?.cnt ?? 0),
    totalAll: Number(totalAllRow?.cnt ?? 0),
    subjectCounts,
    filteredSubjectCounts,
    yearCounts,
    yearsAvailable,
    topics: topicRows.results.map(r => r.topic_id)
  };
}

function requirePyqExamSource(raw: unknown): PyqExamSource {
  const source = parsePyqExamSource(raw);
  if (source === null) throw new WorkerHttpError(400, 'INVALID_EXAM_SOURCE', 'Invalid exam source.');
  return source;
}

function parseYearsQueryParam(url: URL): number[] | undefined {
  const yearsParam = url.searchParams.get('years')?.trim();
  const singleYearParam = url.searchParams.get('year')?.trim();
  const collected: number[] = [];

  if (singleYearParam && singleYearParam !== 'all') {
    const parsed = parseValidExamYear(singleYearParam);
    if (parsed === null) {
      throw new WorkerHttpError(
        400,
        'INVALID_EXAM_YEAR',
        `Year filter must be an integer >= ${MIN_PREVIOUS_EXAM_YEAR}.`
      );
    }
    collected.push(parsed);
  }

  if (yearsParam && yearsParam !== 'all') {
    for (const part of yearsParam.split(',').map(p => p.trim()).filter(Boolean)) {
      const parsed = parseValidExamYear(part);
      if (parsed === null) {
        throw new WorkerHttpError(
          400,
          'INVALID_EXAM_YEAR',
          `Invalid year "${part}" in years filter (must be >= ${MIN_PREVIOUS_EXAM_YEAR}).`
        );
      }
      collected.push(parsed);
    }
  }

  const unique = Array.from(new Set(collected));
  return unique.length > 0 ? unique : undefined;
}

function parseSubjectsQueryParam(url: URL): string[] | undefined {
  const multiParam = url.searchParams.get('subjectIds')?.trim();
  const singleParam = url.searchParams.get('subjectId')?.trim();
  const collected: string[] = [];

  const handleToken = (tok: string) => {
    const resolved = resolveCanonicalPreviousYearSubject(tok, INITIAL_SUBJECTS);
    if (!resolved || !CANONICAL_SUBJECT_IDS.has(resolved.subjectId)) {
      throw new WorkerHttpError(
        400,
        'INVALID_SUBJECT_ID',
        `Invalid subject filter "${tok}". Must be one of the 7 official subjects.`
      );
    }
    collected.push(resolved.subjectId);
  };

  if (singleParam && singleParam !== 'all') handleToken(singleParam);
  if (multiParam && multiParam !== 'all') {
    for (const part of multiParam.split(',').map(p => p.trim()).filter(Boolean)) {
      handleToken(part);
    }
  }

  const unique = Array.from(new Set(collected));
  return unique.length > 0 ? unique : undefined;
}

function shuffleFisherYates<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ---------------------------------------------------------
// IMMUTABLE EXAM SNAPSHOT LOADERS
// Decouples created Model Tests from later PYQ edits/deletes.
// ---------------------------------------------------------
export async function saveExamSnapshotsD1(
  db: D1Database,
  examId: string,
  items: Array<
    ServerQuestion & {
      examYear?: number | null;
      bankType?: 'general' | 'previous_year';
    }
  >,
  nowIso: string
): Promise<void> {
  if (items.length === 0) return;
  const stmts: D1PreparedStatement[] = [];

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const snapshotId = `${examId}__${item.id}`;
    const resolvedExamYear =
      typeof item.examYear === 'number' && Number.isInteger(item.examYear)
        ? item.examYear
        : null;
    const resolvedBankType: 'general' | 'previous_year' =
      item.bankType || (resolvedExamYear !== null ? 'previous_year' : 'general');
    const sanitizedPayload: SanitizedQuestion & {
      examYear?: number;
      bankType?: 'general' | 'previous_year';
    } = {
      id: item.id,
      subjectId: item.subjectId,
      ...(item.topicId ? { topicId: item.topicId } : {}),
      bankType: resolvedBankType,
      sourceType: resolvedBankType,
      ...(resolvedExamYear !== null ? { examYear: resolvedExamYear } : {}),
      questionBn: item.questionBn,
      questionEn: item.questionEn || item.questionBn,
      optionsBn: [...item.optionsBn],
      optionsEn: [...(item.optionsEn?.length === 4 ? item.optionsEn : item.optionsBn)],
      legalReference: item.legalReference ?? '',
      difficulty: item.difficulty,
      status: item.status,
      isDemoSample: false,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      ...(item.createdBy ? { createdBy: item.createdBy } : {})
    };

    stmts.push(
      db
        .prepare(
          `INSERT INTO edge_exam_question_snapshots (
             snapshot_id, exam_id, question_id, exam_year, subject_id, sort_order, payload_json, created_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
           ON CONFLICT(snapshot_id) DO UPDATE SET
             sort_order = excluded.sort_order,
             payload_json = excluded.payload_json`
        )
        .bind(
          snapshotId,
          examId,
          item.id,
          resolvedExamYear,
          item.subjectId,
          idx,
          JSON.stringify(sanitizedPayload),
          nowIso
        ),
      db
        .prepare(
          `INSERT INTO edge_exam_question_key_snapshots (
             snapshot_id, exam_id, question_id, correct_option_index,
             explanation_bn, explanation_en, legal_reference, created_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
           ON CONFLICT(snapshot_id) DO UPDATE SET
             correct_option_index = excluded.correct_option_index,
             explanation_bn = excluded.explanation_bn,
             explanation_en = excluded.explanation_en,
             legal_reference = excluded.legal_reference`
        )
        .bind(
          snapshotId,
          examId,
          item.id,
          item.correctOptionIndex,
          item.explanationBn ?? '',
          item.explanationEn ?? item.explanationBn ?? '',
          item.legalReference ?? '',
          nowIso
        )
    );
  }

  for (let i = 0; i < stmts.length; i += 24) {
    await db.batch(stmts.slice(i, i + 24));
  }
}

export async function loadExamSnapshotQuestions(
  db: D1Database,
  client: FirestoreRestClient,
  examId: string,
  expectedQuestionIds: string[] = []
): Promise<SanitizedQuestion[]> {
  let d1Rows: Array<{ question_id: string; payload_json: string; sort_order: number }> = [];
  try {
    const res = await db
      .prepare(
        `SELECT question_id, payload_json, sort_order
         FROM edge_exam_question_snapshots
         WHERE exam_id = ?1
         ORDER BY sort_order ASC`
      )
      .bind(examId)
      .all<{ question_id: string; payload_json: string; sort_order: number }>();
    d1Rows = res.results;
  } catch {
    d1Rows = [];
  }

  if (d1Rows.length > 0) {
    const out: SanitizedQuestion[] = [];
    for (const row of d1Rows) {
      try {
        const parsed = JSON.parse(row.payload_json) as SanitizedQuestion;
        if (parsed && parsed.id) out.push(sanitizeQuestion(parsed));
      } catch {
        // skip corrupted row
      }
    }
    if (out.length > 0) return out;
  }

  // Fallback to Firestore snapshot docs if edge D1 snapshot table is cold
  let fsDocs: Array<Record<string, unknown> & { id: string }> = [];
  if (expectedQuestionIds.length > 0) {
    const docRefs = expectedQuestionIds.map(qId => ({
      collection: 'examQuestionSnapshots',
      docId: `${examId}__${qId}`
    }));
    const fetchedMap = await client.batchGetDocuments<Record<string, unknown>>(docRefs).catch(() => new Map());
    fsDocs = expectedQuestionIds
      .map(qId => fetchedMap.get(`${examId}__${qId}`))
      .filter((d): d is Record<string, unknown> & { id: string } => Boolean(d));
  }
  if (fsDocs.length === 0) {
    fsDocs = await client
      .runQuery<Record<string, unknown>>({
        collection: 'examQuestionSnapshots',
        where: [{ field: 'examId', op: 'EQUAL', value: examId }]
      })
      .catch(() => []);
  }

  fsDocs.sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0));

  const out: SanitizedQuestion[] = [];
  for (const raw of fsDocs) {
    const qId = String(raw.questionId ?? '').trim() || raw.id.replace(`${examId}__`, '');
    const parsedYear =
      raw.examYear !== null && raw.examYear !== undefined
        ? parseValidExamYear(raw.examYear)
        : null;
    const bankType: 'general' | 'previous_year' =
      raw.bankType === 'previous_year' || parsedYear !== null ? 'previous_year' : 'general';
    const q: SanitizedQuestion = sanitizeQuestion({
      id: qId,
      subjectId: String(raw.subjectId ?? ''),
      ...(typeof raw.topicId === 'string' && raw.topicId.trim() ? { topicId: raw.topicId.trim() } : {}),
      bankType,
      sourceType: bankType,
      ...(parsedYear !== null ? { examYear: parsedYear } : {}),
      questionBn: String(raw.questionBn ?? ''),
      questionEn: String(raw.questionEn ?? raw.questionBn ?? ''),
      optionsBn: Array.isArray(raw.optionsBn) ? raw.optionsBn.map(o => String(o ?? '')) : [],
      optionsEn: Array.isArray(raw.optionsEn) ? raw.optionsEn.map(o => String(o ?? '')) : [],
      legalReference: String(raw.legalReference ?? ''),
      difficulty: raw.difficulty === 'easy' || raw.difficulty === 'hard' ? raw.difficulty : 'medium',
      status: raw.status === 'draft' || raw.status === 'reviewed' ? raw.status : 'published',
      isDemoSample: false,
      createdAt: String(raw.createdAt ?? ''),
      updatedAt: String(raw.updatedAt ?? '')
    });
    out.push(q);
  }

  return out;
}

export async function loadExamSnapshotQuestionsAndKeys(
  db: D1Database,
  client: FirestoreRestClient,
  examId: string,
  expectedQuestionIds: string[] = []
): Promise<ServerQuestion[]> {
  const sanitizedQuestions = await loadExamSnapshotQuestions(db, client, examId, expectedQuestionIds);
  if (sanitizedQuestions.length === 0) {
    return [];
  }

  const keyMap = new Map<
    string,
    {
      correctOptionIndex: number;
      explanationBn: string;
      explanationEn: string;
      legalReference: string;
    }
  >();

  try {
    const keyRes = await db
      .prepare(
        `SELECT question_id, correct_option_index, explanation_bn, explanation_en, legal_reference
         FROM edge_exam_question_key_snapshots
         WHERE exam_id = ?1`
      )
      .bind(examId)
      .all<{
        question_id: string;
        correct_option_index: number;
        explanation_bn: string;
        explanation_en: string;
        legal_reference: string;
      }>();

    for (const row of keyRes.results) {
      if (
        typeof row.correct_option_index === 'number' &&
        Number.isInteger(row.correct_option_index) &&
        row.correct_option_index >= 0 &&
        row.correct_option_index <= 3
      ) {
        keyMap.set(row.question_id, {
          correctOptionIndex: row.correct_option_index,
          explanationBn: row.explanation_bn ?? '',
          explanationEn: row.explanation_en ?? row.explanation_bn ?? '',
          legalReference: row.legal_reference ?? ''
        });
      }
    }
  } catch {
    // Fallback to Firestore
  }

  const missingKeyIds = sanitizedQuestions.filter(q => !keyMap.has(q.id)).map(q => q.id);
  if (missingKeyIds.length > 0) {
    const fsKeyMap = await client
      .batchGetDocuments<Record<string, unknown>>(
        missingKeyIds.map(qId => ({
          collection: 'examQuestionKeySnapshots',
          docId: `${examId}__${qId}`
        }))
      )
      .catch(() => new Map<string, Record<string, unknown> & { id: string }>());

    for (const qId of missingKeyIds) {
      const kDoc = fsKeyMap.get(`${examId}__${qId}`);
      if (
        kDoc &&
        typeof kDoc.correctOptionIndex === 'number' &&
        Number.isInteger(kDoc.correctOptionIndex) &&
        kDoc.correctOptionIndex >= 0 &&
        kDoc.correctOptionIndex <= 3
      ) {
        keyMap.set(qId, {
          correctOptionIndex: kDoc.correctOptionIndex,
          explanationBn: String(kDoc.explanationBn ?? ''),
          explanationEn: String(kDoc.explanationEn ?? kDoc.explanationBn ?? ''),
          legalReference: String(kDoc.legalReference ?? '')
        });
      }
    }
  }

  return sanitizedQuestions.map(q => {
    const kRec = keyMap.get(q.id);
    if (!kRec) {
      throw new WorkerHttpError(
        503,
        'QUESTION_KEYS_UNAVAILABLE',
        'Authoritative snapshot exam answer keys are unavailable.'
      );
    }
    return {
      ...q,
      correctOptionIndex: kRec.correctOptionIndex,
      explanationBn: kRec.explanationBn,
      explanationEn: kRec.explanationEn,
      legalReference: kRec.legalReference || q.legalReference || ''
    };
  });
}

// ---------------------------------------------------------
// OWNER-ADMIN HTTP ROUTE HANDLER
// Prefix: /api/admin/previous-year-bank*
// ---------------------------------------------------------
export async function handlePreviousYearBankRoutes(
  ctx: PreviousYearBankRouteContext
): Promise<PreviousYearBankRouteResult | null> {
  const { pathname, method, url, env, projectId, nowMs, firestoreClient } = ctx;
  if (!pathname.startsWith('/api/admin/previous-year-bank')) {
    return null;
  }

  const authUser = await authenticateFirebaseRequest(ctx.request, {
    projectId,
    environment: env.ENVIRONMENT,
    jwksFetcher: ctx.jwksFetcher,
    tokenVerifier: ctx.tokenVerifier,
    nowMs
  });
  assertOwnerAdmin(authUser, env);

  const db = env.DB!;
  const nowIso = new Date(nowMs).toISOString();
  const ownerClient = firestoreClient.withToken(authUser.idToken);

  // 1. GET /api/admin/previous-year-bank
  if (pathname === '/api/admin/previous-year-bank' && method === 'GET') {
    await ensurePreviousYearBankSyncedD1(db, ownerClient, nowMs);

    const years = parseYearsQueryParam(url);
    const examSource = requirePyqExamSource(url.searchParams.get('examSource'));
    const subjectIds = parseSubjectsQueryParam(url);
    const topic = url.searchParams.get('topic')?.trim() || undefined;
    const search = url.searchParams.get('search')?.trim() || undefined;

    const rawDifficulty = url.searchParams.get('difficulty')?.trim();
    if (
      rawDifficulty &&
      rawDifficulty !== 'all' &&
      rawDifficulty !== 'easy' &&
      rawDifficulty !== 'medium' &&
      rawDifficulty !== 'hard'
    ) {
      throw new WorkerHttpError(400, 'INVALID_DIFFICULTY', 'Invalid difficulty filter.');
    }
    const difficulty =
      rawDifficulty && rawDifficulty !== 'all'
        ? (rawDifficulty as QuestionDifficulty)
        : undefined;

    const rawLimit = url.searchParams.get('limit');
    const limit = rawLimit ? Number(rawLimit) : 200;
    if (!Number.isFinite(limit) || !Number.isInteger(limit) || limit < 1 || limit > 5000) {
      throw new WorkerHttpError(400, 'INVALID_LIMIT', 'limit must be an integer between 1 and 5000.');
    }
    const rawOffset = url.searchParams.get('offset');
    const offset = rawOffset ? Number(rawOffset) : 0;
    if (!Number.isFinite(offset) || !Number.isInteger(offset) || offset < 0) {
      throw new WorkerHttpError(400, 'INVALID_OFFSET', 'offset must be a non-negative integer.');
    }

    const result = await queryPreviousYearBankD1(db, {
      examSource,
      years,
      subjectIds,
      topic,
      difficulty,
      search,
      limit,
      offset
    });

    return {
      status: 200,
      payload: {
        ...result,
        limit,
        offset,
        hasMore: offset + result.questions.length < result.total,
        source: 'd1'
      }
    };
  }

  // 2. POST /api/admin/previous-year-bank (Create or Update single question)
  if (pathname === '/api/admin/previous-year-bank' && method === 'POST') {
    const body = await parseJsonBody(ctx.request, MAX_STANDARD_BODY_BYTES);
    const creator = authUser.email || authUser.name || 'Owner Admin';

    let existingCreatedAt: string | undefined;
    const requestedId = typeof body.id === 'string' ? body.id.trim() : '';
    if (requestedId) {
      const existingRow = await db
        .prepare(`SELECT created_at FROM previous_year_questions_cache WHERE id = ?1`)
        .bind(requestedId)
        .first<{ created_at: string }>();
      if (existingRow?.created_at) {
        existingCreatedAt = existingRow.created_at;
      }
    }

    const { sanitized, keyRecord, full } = validateAndNormalizePyqInput(
      {
        ...body,
        ...(existingCreatedAt ? { createdAt: existingCreatedAt } : {})
      },
      nowIso,
      creator,
      { nowMs }
    );

    const versionPayload = nextSyncVersion(nowMs);
    const auditEntry: AuditLog = {
      id: makeId('audit_pyq', nowMs),
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: requestedId ? 'UPDATE_PREVIOUS_YEAR_QUESTION' : 'CREATE_PREVIOUS_YEAR_QUESTION',
      details: `Saved Previous Year Question ${full.id} (Year=${full.examYear}, Subject=${full.subjectId})`,
      timestamp: nowIso
    };

    const writes: FirestoreWriteOp[] = [
      {
        type: 'set',
        collection: 'previousYearQuestions',
        docId: sanitized.id,
        data: { ...sanitized }
      },
      {
        type: 'set',
        collection: 'previousYearQuestionKeys',
        docId: keyRecord.id,
        data: { ...keyRecord }
      },
      {
        type: 'set',
        collection: 'config',
        docId: PYQ_META_ROW_ID,
        data: {
          version: versionPayload.version,
          versionToken: versionPayload.token,
          updatedAt: nowIso
        },
        merge: true
      },
      {
        type: 'set',
        collection: 'auditLogs',
        docId: auditEntry.id,
        data: { ...auditEntry }
      }
    ];

    await commitWritesChunked(ownerClient, writes);
    await upsertBatchPreviousYearQuestionsD1(db, [full], nowMs);
    await writeAuditLogD1(db, auditEntry, true);

    const stats = await queryPreviousYearBankD1(db, { limit: 1, offset: 0 });
    return {
      status: 200,
      payload: {
        success: true,
        question: full,
        subjectCounts: stats.subjectCounts,
        yearCounts: stats.yearCounts,
        totalAll: stats.totalAll
      }
    };
  }

  // 3. DELETE /api/admin/previous-year-bank/:id
  const deleteMatch = pathname.match(/^\/api\/admin\/previous-year-bank\/([^/]+)$/);
  if (deleteMatch && method === 'DELETE') {
    const id = decodeURIComponent(deleteMatch[1]).trim();
    if (!id || id === 'import' || id === 'model-test' || id === 'sync-cache') {
      throw new WorkerHttpError(400, 'INVALID_QUESTION_ID', 'Valid question id is required.');
    }

    const versionPayload = nextSyncVersion(nowMs);
    const auditEntry: AuditLog = {
      id: makeId('audit_pyq_del', nowMs),
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'DELETE_PREVIOUS_YEAR_QUESTION',
      details: `Deleted Previous Year Question ${id} from bank (existing Model Test snapshots remain preserved).`,
      timestamp: nowIso
    };

    await commitWritesChunked(ownerClient, [
      { type: 'delete', collection: 'previousYearQuestions', docId: id },
      { type: 'delete', collection: 'previousYearQuestionKeys', docId: id },
      {
        type: 'set',
        collection: 'config',
        docId: PYQ_META_ROW_ID,
        data: {
          version: versionPayload.version,
          versionToken: versionPayload.token,
          updatedAt: nowIso
        },
        merge: true
      },
      {
        type: 'set',
        collection: 'auditLogs',
        docId: auditEntry.id,
        data: { ...auditEntry }
      }
    ]);

    await db.batch([
      db.prepare(`DELETE FROM previous_year_questions_cache WHERE id = ?1`).bind(id),
      db.prepare(`DELETE FROM previous_year_question_keys_cache WHERE question_id = ?1`).bind(id)
    ]);
    await writeAuditLogD1(db, auditEntry, true);

    const stats = await queryPreviousYearBankD1(db, { limit: 1, offset: 0 });
    return {
      status: 200,
      payload: {
        success: true,
        deletedId: id,
        subjectCounts: stats.subjectCounts,
        yearCounts: stats.yearCounts,
        totalAll: stats.totalAll
      }
    };
  }

  // 4. POST /api/admin/previous-year-bank/import
  if (pathname === '/api/admin/previous-year-bank/import' && method === 'POST') {
    await ensurePreviousYearBankSyncedD1(db, ownerClient, nowMs);

    const body = await parseJsonBody(ctx.request, MAX_IMPORT_BODY_BYTES);
    const rawItems = body.items;
    const skipDuplicates = body.skipDuplicates !== false;

    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      throw new WorkerHttpError(400, 'EMPTY_IMPORT', 'items array is required and cannot be empty.');
    }
    if (rawItems.length > MAX_IMPORT_ITEMS_PER_REQUEST) {
      throw new WorkerHttpError(
        400,
        'IMPORT_LIMIT_EXCEEDED',
        `Maximum ${MAX_IMPORT_ITEMS_PER_REQUEST} questions allowed per import request.`
      );
    }

    const existingRows = await db
      .prepare(`SELECT question_bn FROM previous_year_questions_cache`)
      .all<{ question_bn: string }>();
    const existingNormalized = new Set(
      existingRows.results.map(r => normalizeText(r.question_bn || '')).filter(Boolean)
    );
    const batchNormalized = new Set<string>();

    const errors: Array<{ rowIndex: number; message: string }> = [];
    const duplicates: Array<{ rowIndex: number; questionBn: string; reason: string }> = [];
    const toPersist: Array<{
      sanitized: SanitizedPreviousYearQuestion;
      keyRecord: PreviousYearQuestionKeyRecord;
      full: ServerPreviousYearQuestion;
    }> = [];

    const creator = authUser.email || authUser.name || 'Owner Admin';

    for (let i = 0; i < rawItems.length; i++) {
      const item = rawItems[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        errors.push({ rowIndex: i + 1, message: 'Row must be a JSON object.' });
        continue;
      }

      const rawObj = item as Record<string, unknown>;
      try {
        // Assign distinct sequential suffix on bulk creation IDs
        const itemId =
          typeof rawObj.id === 'string' && rawObj.id.trim()
            ? rawObj.id.trim()
            : `pyq_${parseValidExamYear(rawObj.examYear ?? rawObj.year) || 'bulk'}_${nowMs}_${i}_${Math.random()
                .toString(36)
                .slice(2, 6)}`;
        const normalized = validateAndNormalizePyqInput(
          { ...rawObj, id: itemId },
          nowIso,
          creator,
          { nowMs }
        );

        const norm = normalizeText(normalized.sanitized.questionBn);
        if (norm.length >= 5 && (existingNormalized.has(norm) || batchNormalized.has(norm))) {
          const reason = existingNormalized.has(norm)
            ? 'Already exists in Previous Year Question Bank'
            : 'Duplicate inside import batch';
          duplicates.push({
            rowIndex: i + 1,
            questionBn: normalized.sanitized.questionBn.slice(0, 80),
            reason
          });
          if (skipDuplicates) {
            continue;
          } else {
            errors.push({ rowIndex: i + 1, message: `Duplicate question rejected: ${reason}` });
            continue;
          }
        }
        batchNormalized.add(norm);
        toPersist.push(normalized);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Validation failed';
        errors.push({ rowIndex: i + 1, message: msg });
      }
    }

    if (toPersist.length > 0) {
      const writes: FirestoreWriteOp[] = [];
      for (const entry of toPersist) {
        writes.push(
          {
            type: 'set',
            collection: 'previousYearQuestions',
            docId: entry.sanitized.id,
            data: { ...entry.sanitized }
          },
          {
            type: 'set',
            collection: 'previousYearQuestionKeys',
            docId: entry.keyRecord.id,
            data: { ...entry.keyRecord }
          }
        );
      }

      const versionPayload = nextSyncVersion(nowMs);
      const auditEntry: AuditLog = {
        id: makeId('audit_pyq_imp', nowMs),
        userId: authUser.uid,
        userName: authUser.email || 'Owner Admin',
        action: 'BULK_IMPORT_PREVIOUS_YEAR_QUESTIONS',
        details: `Imported ${toPersist.length} Previous Year Questions (duplicatesSkipped=${duplicates.length}, invalid=${errors.length})`,
        timestamp: nowIso
      };

      writes.push(
        {
          type: 'set',
          collection: 'config',
          docId: PYQ_META_ROW_ID,
          data: {
            version: versionPayload.version,
            versionToken: versionPayload.token,
            updatedAt: nowIso
          },
          merge: true
        },
        {
          type: 'set',
          collection: 'auditLogs',
          docId: auditEntry.id,
          data: { ...auditEntry }
        }
      );

      await commitWritesChunked(ownerClient, writes, 360);
      await upsertBatchPreviousYearQuestionsD1(
        db,
        toPersist.map(e => e.full),
        nowMs
      );
      await writeAuditLogD1(db, auditEntry, true);
    }

    const stats = await queryPreviousYearBankD1(db, { limit: 1, offset: 0 });
    return {
      status: 200,
      payload: {
        success: true,
        importedCount: toPersist.length,
        duplicateCount: duplicates.length,
        invalidCount: errors.length,
        errors: errors.slice(0, 200),
        duplicates: duplicates.slice(0, 200),
        subjectCounts: stats.subjectCounts,
        yearCounts: stats.yearCounts,
        totalAll: stats.totalAll
      }
    };
  }

  // 5. POST /api/admin/previous-year-bank/model-test
  if (pathname === '/api/admin/previous-year-bank/model-test' && method === 'POST') {
    await ensurePreviousYearBankSyncedD1(db, ownerClient, nowMs);

    const body = await parseJsonBody(ctx.request, MAX_STANDARD_BODY_BYTES);
    const selectionModeRaw = String(body.selectionMode ?? 'filtered').trim();
    const examSource = requirePyqExamSource(body.examSource);
    const selectionMode: 'manual' | 'filtered' | 'random' =
      selectionModeRaw === 'manual' || selectionModeRaw === 'random' ? selectionModeRaw : 'filtered';

    const titleBn = String(body.titleBn ?? '').trim().slice(0, 200);
    const titleEn = String(body.titleEn ?? '').trim().slice(0, 200);
    if (!titleBn && !titleEn) {
      throw new WorkerHttpError(
        400,
        'INVALID_EXAM_TITLE',
        'Model test title (Bangla or English) is required.'
      );
    }

    const durationMinutes = Number(body.durationMinutes ?? 60);
    if (!Number.isFinite(durationMinutes) || durationMinutes < 1 || durationMinutes > 300) {
      throw new WorkerHttpError(400, 'INVALID_DURATION', 'Duration must be between 1 and 300 minutes.');
    }

    const negativeMarkRatio = Number(body.negativeMarkRatio ?? 0.25);
    if (!Number.isFinite(negativeMarkRatio) || negativeMarkRatio < 0 || negativeMarkRatio > 2) {
      throw new WorkerHttpError(400, 'INVALID_NEGATIVE_MARK', 'Negative mark ratio must be 0 to 2.');
    }

    const positiveMarkRatio = Number(body.positiveMarkRatio ?? 1.0);
    if (!Number.isFinite(positiveMarkRatio) || positiveMarkRatio <= 0 || positiveMarkRatio > 10) {
      throw new WorkerHttpError(400, 'INVALID_POSITIVE_MARK', 'Positive mark ratio must be > 0.');
    }

    const examTypeRaw = String(body.examType ?? 'full_mock').trim();
    const allowedExamTypes = new Set<ExamType>([
      'full_mock',
      'subject_test',
      'practice_quiz',
      'custom_test'
    ]);
    const examType: ExamType = allowedExamTypes.has(examTypeRaw as ExamType)
      ? (examTypeRaw as ExamType)
      : 'full_mock';

    // Validate optional years and subjectIds filters
    let filterYears: number[] | undefined;
    if (Array.isArray(body.years) && body.years.length > 0) {
      filterYears = [];
      for (const y of body.years) {
        const parsed = parseValidExamYear(y);
        if (parsed === null) {
          throw new WorkerHttpError(
            400,
            'INVALID_EXAM_YEAR',
            `Invalid year "${String(y)}" (must be >= ${MIN_PREVIOUS_EXAM_YEAR}).`
          );
        }
        filterYears.push(parsed);
      }
      filterYears = Array.from(new Set(filterYears));
    }

    let filterSubjectIds: string[] | undefined;
    if (Array.isArray(body.subjectIds) && body.subjectIds.length > 0) {
      filterSubjectIds = [];
      for (const s of body.subjectIds) {
        const resolved = resolveCanonicalPreviousYearSubject(String(s), INITIAL_SUBJECTS);
        if (!resolved || !CANONICAL_SUBJECT_IDS.has(resolved.subjectId)) {
          throw new WorkerHttpError(
            400,
            'INVALID_SUBJECT_ID',
            `Invalid subject "${String(s)}".`
          );
        }
        filterSubjectIds.push(resolved.subjectId);
      }
      filterSubjectIds = Array.from(new Set(filterSubjectIds));
    }

    const topic = typeof body.topic === 'string' && body.topic.trim() ? body.topic.trim() : undefined;
    const search =
      typeof body.search === 'string' && body.search.trim() ? body.search.trim() : undefined;
    const rawDiff = typeof body.difficulty === 'string' ? body.difficulty.trim() : '';
    const difficulty =
      rawDiff === 'easy' || rawDiff === 'medium' || rawDiff === 'hard'
        ? (rawDiff as QuestionDifficulty)
        : undefined;

    let selectedQuestions: ServerPreviousYearQuestion[] = [];

    if (selectionMode === 'manual') {
      const requestedIds = Array.isArray(body.questionIds)
        ? Array.from(new Set(body.questionIds.map(x => String(x).trim()).filter(Boolean)))
        : [];
      if (requestedIds.length === 0) {
        throw new WorkerHttpError(
          400,
          'NO_QUESTIONS_SELECTED',
          'At least one question ID must be selected in manual mode.'
        );
      }
      if (requestedIds.length > MAX_MODEL_TEST_QUESTIONS) {
        throw new WorkerHttpError(
          400,
          'TOO_MANY_QUESTIONS',
          `Maximum ${MAX_MODEL_TEST_QUESTIONS} questions allowed per model test.`
        );
      }

      const byId = new Map<string, ServerPreviousYearQuestion>();
      for (let i = 0; i < requestedIds.length; i += 80) {
        const chunk = requestedIds.slice(i, i + 80);
        const qRes = await queryPreviousYearBankD1(db, {
          examSource,
          ids: chunk,
          limit: chunk.length,
          offset: 0
        });
        for (const q of qRes.questions) {
          byId.set(q.id, q);
        }
      }

      const missingIds = requestedIds.filter(id => !byId.has(id));
      if (missingIds.length > 0) {
        throw new WorkerHttpError(
          400,
          'QUESTIONS_NOT_FOUND',
          `Some selected questions do not exist in the Previous Year Question Bank: ${missingIds
            .slice(0, 5)
            .join(', ')}`
        );
      }

      selectedQuestions = requestedIds.map(id => byId.get(id)!);
    } else {
      const poolRes = await queryPreviousYearBankD1(db, {
        examSource,
        years: filterYears,
        subjectIds: filterSubjectIds,
        topic,
        difficulty,
        search,
        limit: 5000,
        offset: 0
      });

      if (poolRes.questions.length === 0) {
        throw new WorkerHttpError(
          400,
          'NO_MATCHING_QUESTIONS',
          'No Previous Year questions matched the selected year/subject filters.'
        );
      }

      if (selectionMode === 'random') {
        const requestedRandomCount = Number(body.randomCount ?? poolRes.questions.length);
        if (
          !Number.isFinite(requestedRandomCount) ||
          !Number.isInteger(requestedRandomCount) ||
          requestedRandomCount < 1
        ) {
          throw new WorkerHttpError(
            400,
            'INVALID_RANDOM_COUNT',
            'randomCount must be a positive integer.'
          );
        }
        const boundedCount = Math.min(
          MAX_MODEL_TEST_QUESTIONS,
          requestedRandomCount,
          poolRes.questions.length
        );
        selectedQuestions = shuffleFisherYates(poolRes.questions).slice(0, boundedCount);
      } else {
        if (poolRes.questions.length > MAX_MODEL_TEST_QUESTIONS) {
          throw new WorkerHttpError(
            400,
            'TOO_MANY_QUESTIONS',
            `Filtered selection contains ${poolRes.questions.length} questions, which exceeds the ${MAX_MODEL_TEST_QUESTIONS}-question exam limit. Use Random selection or narrow filters.`
          );
        }
        selectedQuestions = poolRes.questions;
      }
    }

    const examId = makeId('exam_pyq', nowMs);
    const sourceYears = Array.from(new Set(selectedQuestions.map(q => q.examYear))).sort(
      (a, b) => a - b
    );
    const sourceSubjectIds = Array.from(new Set(selectedQuestions.map(q => q.subjectId)));

    const subjectBreakdown: Record<string, number> = {};
    for (const s of INITIAL_SUBJECTS) {
      subjectBreakdown[s.id] = 0;
    }
    const yearBreakdown: Record<string, number> = {};
    for (const q of selectedQuestions) {
      subjectBreakdown[q.subjectId] = (subjectBreakdown[q.subjectId] || 0) + 1;
      yearBreakdown[String(q.examYear)] = (yearBreakdown[String(q.examYear)] || 0) + 1;
    }

    const yearsSummaryText =
      sourceYears.length <= 3
        ? sourceYears.join(', ')
        : `${sourceYears[0]}–${sourceYears[sourceYears.length - 1]}`;

    const exam: Exam = {
      id: examId,
      titleBn: titleBn || titleEn,
      titleEn: titleEn || titleBn,
      descriptionBn:
        String(body.descriptionBn ?? '').trim() ||
        `বিগত বছর (${yearsSummaryText}) থেকে গঠিত ${selectedQuestions.length}টি প্রশ্নের মডেল টেস্ট।`,
      descriptionEn:
        String(body.descriptionEn ?? '').trim() ||
        `Model test of ${selectedQuestions.length} MCQs curated from Previous Year Exam(s): ${yearsSummaryText}.`,
      type: examType,
      durationMinutes,
      totalMarks: Math.round(selectedQuestions.length * positiveMarkRatio * 100) / 100,
      ...(typeof body.passThresholdPercentage === 'number' &&
      Number.isFinite(body.passThresholdPercentage)
        ? { passThresholdPercentage: body.passThresholdPercentage }
        : { passThresholdPercentage: 50 }),
      questionIds: selectedQuestions.map(q => q.id),
      isPaid: true,
      published: true,
      releaseExplanationsImmediately: true,
      ...(sourceSubjectIds.length === 1 ? { subjectId: sourceSubjectIds[0] } : {}),
      negativeMarkRatio,
      positiveMarkRatio,
      createdAt: nowIso,
      isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
      ...(typeof body.scheduledDate === 'string' && body.scheduledDate.trim()
        ? { scheduledDate: body.scheduledDate.trim() }
        : {}),
      questionSource: 'previous_year_snapshot',
      sourceYears,
      sourceSubjectIds
    };

    const auditEntry: AuditLog = {
      id: makeId('audit_pyq_exam', nowMs),
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'CREATE_PREVIOUS_YEAR_MODEL_TEST',
      details: `Created snapshot Model Test ${exam.id} ("${exam.titleEn}") with ${selectedQuestions.length} MCQs across years [${sourceYears.join(', ')}]`,
      timestamp: nowIso
    };

    const writes: FirestoreWriteOp[] = [
      {
        type: 'set',
        collection: 'exams',
        docId: exam.id,
        data: {
          ...exam,
          scheduledDate: exam.scheduledDate ?? null,
          updatedAt: nowIso
        }
      }
    ];

    for (let idx = 0; idx < selectedQuestions.length; idx++) {
      const q = selectedQuestions[idx];
      const snapshotId = `${exam.id}__${q.id}`;
      writes.push(
        {
          type: 'set',
          collection: 'examQuestionSnapshots',
          docId: snapshotId,
          data: {
            examId: exam.id,
            questionId: q.id,
            examYear: q.examYear,
            subjectId: q.subjectId,
            topicId: q.topicId ?? null,
            sortOrder: idx,
            questionBn: q.questionBn,
            questionEn: q.questionEn,
            optionsBn: [...q.optionsBn],
            optionsEn: [...q.optionsEn],
            legalReference: q.legalReference ?? '',
            difficulty: q.difficulty,
            status: q.status,
            createdAt: q.createdAt,
            updatedAt: q.updatedAt
          }
        },
        {
          type: 'set',
          collection: 'examQuestionKeySnapshots',
          docId: snapshotId,
          data: {
            examId: exam.id,
            questionId: q.id,
            examYear: q.examYear,
            subjectId: q.subjectId,
            correctOptionIndex: q.correctOptionIndex,
            explanationBn: q.explanationBn ?? '',
            explanationEn: q.explanationEn ?? q.explanationBn ?? '',
            legalReference: q.legalReference ?? ''
          }
        }
      );
    }

    writes.push({
      type: 'set',
      collection: 'auditLogs',
      docId: auditEntry.id,
      data: { ...auditEntry }
    });

    await commitWritesChunked(ownerClient, writes, 360);
    await upsertExamCacheD1(db, exam, nowIso);
    await saveExamSnapshotsD1(
      db,
      exam.id,
      selectedQuestions.map(q => ({
        ...q,
        isDemoSample: false,
        bankType: 'previous_year' as const
      })),
      nowIso
    );
    await writeAuditLogD1(db, auditEntry, true);

    return {
      status: 200,
      payload: {
        success: true,
        exam,
        selectedCount: selectedQuestions.length,
        subjectBreakdown,
        yearBreakdown
      }
    };
  }

  // 6. POST /api/admin/previous-year-bank/sync-cache
  if (pathname === '/api/admin/previous-year-bank/sync-cache' && method === 'POST') {
    const res = await syncPreviousYearBankToD1(db, ownerClient, nowMs, { replaceAll: true });
    const stats = await queryPreviousYearBankD1(db, { limit: 1, offset: 0 });
    return {
      status: 200,
      payload: {
        success: true,
        ...res,
        subjectCounts: stats.subjectCounts,
        yearCounts: stats.yearCounts,
        totalAll: stats.totalAll
      }
    };
  }

  return null;
}
