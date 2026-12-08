import { INITIAL_SUBJECTS } from '../src/data/mockData.ts';
import type {
  Exam,
  ExamType,
  QuestionDifficulty,
  QuestionStatus
} from '../src/types/index.ts';
import { normalizeText } from '../src/utils/csvParser.ts';
import {
  MIN_PREVIOUS_EXAM_YEAR,
  parseValidExamYear,
  resolveCanonicalPreviousYearSubject
} from '../src/utils/previousYearCsvParser.ts';
import {
  upsertExamCacheD1,
  upsertExamsBatchD1,
  writeAuditLogD1
} from './d1Store.ts';
import {
  assertOwnerAdmin,
  authenticateFirebaseRequest,
  type JwksFetcher
} from './firebaseAuth.ts';
import type { FirestoreRestClient, FirestoreWriteOp } from './firestoreRest.ts';
import {
  ensurePreviousYearBankSyncedD1,
  saveExamSnapshotsD1,
  syncPreviousYearBankToD1
} from './previousYearBank.ts';
import {
  getD1QuestionBankMeta,
  syncQuestionsAndKeysToD1
} from './questionCache.ts';
import {
  WorkerHttpError,
  type AuditLog,
  type D1Database,
  type DecodedAuthUser,
  type ServerQuestion,
  type WorkerEnv
} from './types.ts';

export type UnifiedSourceFilter = 'all' | 'general' | 'previous_year';
export type UnifiedModelTestSourceMode = 'general' | 'previous_year' | 'combined';

export type UnifiedServerQuestion = ServerQuestion & {
  bankType: 'general' | 'previous_year';
  sourceType: 'general' | 'previous_year';
  examYear?: number;
};

interface UnifiedRow {
  id: string;
  bank_type: 'general' | 'previous_year';
  exam_year: number | null;
  subject_id: string;
  topic_id: string | null;
  question_bn: string;
  question_en: string;
  options_bn_json: string;
  options_en_json: string;
  legal_reference: string;
  difficulty: QuestionDifficulty;
  status: QuestionStatus;
  is_demo_sample: number;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  correct_option_index: number | null;
  explanation_bn: string | null;
  explanation_en: string | null;
  key_legal_reference: string | null;
}

export interface UnifiedBankQueryFilter {
  source?: UnifiedSourceFilter;
  years?: number[];
  subjectIds?: string[];
  difficulty?: QuestionDifficulty;
  status?: QuestionStatus;
  topic?: string;
  search?: string;
  ids?: string[];
  limit?: number;
  offset?: number;
}

export interface UnifiedBankRouteContext {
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

export interface UnifiedBankRouteResult {
  status: number;
  payload: unknown;
  headers?: Record<string, string>;
}

const CANONICAL_SUBJECT_IDS = new Set(INITIAL_SUBJECTS.map(s => s.id));
const MAX_STANDARD_BODY_BYTES = 131_072; // 128 KB
const MAX_MODEL_TEST_QUESTIONS = 500;

const UNIFIED_CTE_SQL = `
  WITH unified_qb AS (
    SELECT
      q.id AS id,
      'general' AS bank_type,
      CAST(NULL AS INTEGER) AS exam_year,
      q.subject_id AS subject_id,
      q.topic_id AS topic_id,
      q.question_bn AS question_bn,
      q.question_en AS question_en,
      q.options_bn_json AS options_bn_json,
      q.options_en_json AS options_en_json,
      q.legal_reference AS legal_reference,
      q.difficulty AS difficulty,
      q.status AS status,
      q.is_demo_sample AS is_demo_sample,
      q.created_at AS created_at,
      q.updated_at AS updated_at,
      NULL AS created_by,
      k.correct_option_index AS correct_option_index,
      k.explanation_bn AS explanation_bn,
      k.explanation_en AS explanation_en,
      k.legal_reference AS key_legal_reference
    FROM question_bank_cache q
    LEFT JOIN question_keys_cache k ON k.question_id = q.id

    UNION ALL

    SELECT
      q.id AS id,
      'previous_year' AS bank_type,
      q.exam_year AS exam_year,
      q.subject_id AS subject_id,
      q.topic_id AS topic_id,
      q.question_bn AS question_bn,
      q.question_en AS question_en,
      q.options_bn_json AS options_bn_json,
      q.options_en_json AS options_en_json,
      q.legal_reference AS legal_reference,
      q.difficulty AS difficulty,
      q.status AS status,
      0 AS is_demo_sample,
      q.created_at AS created_at,
      q.updated_at AS updated_at,
      q.created_by AS created_by,
      k.correct_option_index AS correct_option_index,
      k.explanation_bn AS explanation_bn,
      k.explanation_en AS explanation_en,
      k.legal_reference AS key_legal_reference
    FROM previous_year_questions_cache q
    LEFT JOIN previous_year_question_keys_cache k ON k.question_id = q.id
  )
`;

function safeJsonParseArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(x => String(x ?? '')) : [];
  } catch {
    return [];
  }
}

function rowToUnifiedQuestion(row: UnifiedRow): UnifiedServerQuestion {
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
  const bankType: 'general' | 'previous_year' =
    row.bank_type === 'previous_year' ? 'previous_year' : 'general';
  const examYear =
    bankType === 'previous_year' && row.exam_year !== null && Number.isInteger(Number(row.exam_year))
      ? Number(row.exam_year)
      : undefined;

  return {
    id: row.id,
    subjectId: row.subject_id,
    ...(row.topic_id ? { topicId: row.topic_id } : {}),
    bankType,
    sourceType: bankType,
    ...(examYear !== undefined ? { examYear } : {}),
    questionBn: row.question_bn,
    questionEn: row.question_en || row.question_bn,
    optionsBn,
    optionsEn,
    legalReference: row.legal_reference || row.key_legal_reference || '',
    difficulty:
      row.difficulty === 'easy' || row.difficulty === 'hard' ? row.difficulty : 'medium',
    status: row.status === 'draft' || row.status === 'reviewed' ? row.status : 'published',
    isDemoSample: row.is_demo_sample === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.created_by ? { createdBy: row.created_by } : {}),
    correctOptionIndex: correctIdx,
    explanationBn: row.explanation_bn ?? '',
    explanationEn: row.explanation_en ?? row.explanation_bn ?? ''
  };
}

function buildUnifiedWhereClause(
  filter: UnifiedBankQueryFilter,
  options?: { omitSubjects?: boolean }
): { whereSql: string; binds: unknown[] } {
  const clauses: string[] = [];
  const binds: unknown[] = [];
  let idx = 1;

  if (filter.ids && filter.ids.length > 0) {
    const placeholders = filter.ids.map(() => `?${idx++}`).join(', ');
    clauses.push(`u.id IN (${placeholders})`);
    binds.push(...filter.ids);
  }

  if (filter.source && filter.source !== 'all') {
    clauses.push(`u.bank_type = ?${idx++}`);
    binds.push(filter.source);
  }

  if (filter.years && filter.years.length > 0) {
    const placeholders = filter.years.map(() => `?${idx++}`).join(', ');
    clauses.push(`u.exam_year IN (${placeholders})`);
    binds.push(...filter.years);
  }

  if (!options?.omitSubjects && filter.subjectIds && filter.subjectIds.length > 0) {
    const placeholders = filter.subjectIds.map(() => `?${idx++}`).join(', ');
    clauses.push(`u.subject_id IN (${placeholders})`);
    binds.push(...filter.subjectIds);
  }

  if (filter.difficulty) {
    clauses.push(`u.difficulty = ?${idx++}`);
    binds.push(filter.difficulty);
  }

  if (filter.status) {
    clauses.push(`u.status = ?${idx++}`);
    binds.push(filter.status);
  }

  if (filter.topic && filter.topic.trim()) {
    clauses.push(`LOWER(COALESCE(u.topic_id, '')) LIKE ?${idx++}`);
    binds.push(`%${filter.topic.trim().toLowerCase()}%`);
  }

  if (filter.search && filter.search.trim()) {
    const term = `%${filter.search.trim().toLowerCase()}%`;
    clauses.push(
      `(LOWER(u.question_bn) LIKE ?${idx} OR LOWER(u.question_en) LIKE ?${idx + 1} OR LOWER(COALESCE(u.topic_id, '')) LIKE ?${idx + 2} OR LOWER(COALESCE(u.legal_reference, '')) LIKE ?${idx + 3} OR LOWER(u.id) LIKE ?${idx + 4})`
    );
    binds.push(term, term, term, term, term);
    idx += 5;
  }

  return {
    whereSql: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
    binds
  };
}

export async function queryUnifiedQuestionBankD1(
  db: D1Database,
  filter: UnifiedBankQueryFilter
): Promise<{
  questions: UnifiedServerQuestion[];
  total: number;
  totalAll: number;
  generalTotal: number;
  previousYearTotal: number;
  subjectCounts: Record<string, number>;
  generalSubjectCounts: Record<string, number>;
  previousYearSubjectCounts: Record<string, number>;
  filteredSubjectCounts: Record<string, number>;
  yearCounts: Record<string, number>;
  yearsAvailable: number[];
}> {
  const { whereSql, binds } = buildUnifiedWhereClause(filter);
  const { whereSql: whereWithoutSub, binds: bindsWithoutSub } = buildUnifiedWhereClause(filter, {
    omitSubjects: true
  });

  const limitVal = Math.max(1, Math.min(5000, filter.limit ?? 50));
  const offsetVal = Math.max(0, filter.offset ?? 0);
  const limitIdx = binds.length + 1;
  const offsetIdx = binds.length + 2;

  const [
    rowsRes,
    filteredTotalRow,
    generalCountRows,
    pyqCountRows,
    filteredSubjectRows,
    yearRows
  ] = await Promise.all([
    db
      .prepare(
        `${UNIFIED_CTE_SQL}
         SELECT u.*
         FROM unified_qb u
         ${whereSql}
         ORDER BY
           CASE WHEN u.bank_type = 'previous_year' THEN 0 ELSE 1 END ASC,
           COALESCE(u.exam_year, 0) DESC,
           u.updated_at DESC,
           u.id ASC
         LIMIT ?${limitIdx} OFFSET ?${offsetIdx}`
      )
      .bind(...binds, limitVal, offsetVal)
      .all<UnifiedRow>(),
    db
      .prepare(`${UNIFIED_CTE_SQL} SELECT COUNT(*) AS cnt FROM unified_qb u ${whereSql}`)
      .bind(...binds)
      .first<{ cnt: number }>(),
    db
      .prepare(`SELECT subject_id, COUNT(*) AS cnt FROM question_bank_cache GROUP BY subject_id`)
      .all<{ subject_id: string; cnt: number }>(),
    db
      .prepare(`SELECT subject_id, COUNT(*) AS cnt FROM previous_year_questions_cache GROUP BY subject_id`)
      .all<{ subject_id: string; cnt: number }>(),
    db
      .prepare(
        `${UNIFIED_CTE_SQL}
         SELECT u.subject_id, COUNT(*) AS cnt
         FROM unified_qb u
         ${whereWithoutSub}
         GROUP BY u.subject_id`
      )
      .bind(...bindsWithoutSub)
      .all<{ subject_id: string; cnt: number }>(),
    db
      .prepare(
        `SELECT exam_year, COUNT(*) AS cnt
         FROM previous_year_questions_cache
         GROUP BY exam_year
         ORDER BY exam_year DESC`
      )
      .all<{ exam_year: number; cnt: number }>()
  ]);

  const subjectCounts: Record<string, number> = {};
  const generalSubjectCounts: Record<string, number> = {};
  const previousYearSubjectCounts: Record<string, number> = {};
  const filteredSubjectCounts: Record<string, number> = {};

  for (const s of INITIAL_SUBJECTS) {
    subjectCounts[s.id] = 0;
    generalSubjectCounts[s.id] = 0;
    previousYearSubjectCounts[s.id] = 0;
    filteredSubjectCounts[s.id] = 0;
  }

  let generalTotal = 0;
  for (const r of generalCountRows.results) {
    const cnt = Number(r.cnt ?? 0);
    generalTotal += cnt;
    if (r.subject_id && r.subject_id in generalSubjectCounts) {
      generalSubjectCounts[r.subject_id] = cnt;
      subjectCounts[r.subject_id] += cnt;
    }
  }

  let previousYearTotal = 0;
  for (const r of pyqCountRows.results) {
    const cnt = Number(r.cnt ?? 0);
    previousYearTotal += cnt;
    if (r.subject_id && r.subject_id in previousYearSubjectCounts) {
      previousYearSubjectCounts[r.subject_id] = cnt;
      subjectCounts[r.subject_id] += cnt;
    }
  }

  for (const r of filteredSubjectRows.results) {
    if (r.subject_id && r.subject_id in filteredSubjectCounts) {
      filteredSubjectCounts[r.subject_id] = Number(r.cnt ?? 0);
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
    questions: rowsRes.results.map(rowToUnifiedQuestion),
    total: Number(filteredTotalRow?.cnt ?? 0),
    totalAll: generalTotal + previousYearTotal,
    generalTotal,
    previousYearTotal,
    subjectCounts,
    generalSubjectCounts,
    previousYearSubjectCounts,
    filteredSubjectCounts,
    yearCounts,
    yearsAvailable
  };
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

async function ensureUnifiedCachesWarmedD1(
  db: D1Database,
  ownerClient: FirestoreRestClient,
  nowMs: number
): Promise<void> {
  const [generalMeta, generalRow] = await Promise.all([
    getD1QuestionBankMeta(db),
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM question_bank_cache`)
      .first<{ cnt: number }>()
      .catch(() => ({ cnt: 0 }))
  ]);

  const tasks: Promise<unknown>[] = [ensurePreviousYearBankSyncedD1(db, ownerClient, nowMs)];
  if (!generalMeta || Number(generalRow?.cnt ?? 0) === 0 || generalMeta.version_token === '__invalidated__') {
    tasks.push(syncQuestionsAndKeysToD1(db, ownerClient, { nowMs }).catch(() => undefined));
  }
  await Promise.all(tasks);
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

function makeId(prefix: string, nowMs: number): string {
  const rand =
    typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${nowMs}_${rand}`;
}

function shuffleFisherYates<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function deduplicateUnifiedQuestions(
  items: UnifiedServerQuestion[]
): UnifiedServerQuestion[] {
  const out: UnifiedServerQuestion[] = [];
  const seenIds = new Set<string>();
  const seenNormalizedStems = new Set<string>();

  for (const item of items) {
    if (!item || !item.id || seenIds.has(item.id)) continue;
    const normStem = normalizeText(item.questionBn || item.questionEn || '');
    if (normStem.length >= 6 && seenNormalizedStems.has(normStem)) continue;
    seenIds.add(item.id);
    if (normStem.length >= 6) {
      seenNormalizedStems.add(normStem);
    }
    out.push(item);
  }
  return out;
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

export async function handleUnifiedBankRoutes(
  ctx: UnifiedBankRouteContext
): Promise<UnifiedBankRouteResult | null> {
  const { pathname, method, url, env, projectId, nowMs, firestoreClient } = ctx;
  const isUnifiedBankRoute = pathname.startsWith('/api/admin/question-bank/unified');
  const isUnifiedModelTestRoute = pathname === '/api/admin/model-tests/unified';

  if (!isUnifiedBankRoute && !isUnifiedModelTestRoute) {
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

  // ---------------------------------------------------------
  // 1. GET /api/admin/question-bank/unified
  // ---------------------------------------------------------
  if (pathname === '/api/admin/question-bank/unified' && method === 'GET') {
    await ensureUnifiedCachesWarmedD1(db, ownerClient, nowMs);

    const rawSource = url.searchParams.get('source')?.trim() || 'all';
    if (rawSource !== 'all' && rawSource !== 'general' && rawSource !== 'previous_year') {
      throw new WorkerHttpError(400, 'INVALID_SOURCE', 'source must be all, general, or previous_year.');
    }
    const source = rawSource as UnifiedSourceFilter;

    const years = parseYearsQueryParam(url);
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

    const rawStatus = url.searchParams.get('status')?.trim();
    if (
      rawStatus &&
      rawStatus !== 'all' &&
      rawStatus !== 'draft' &&
      rawStatus !== 'reviewed' &&
      rawStatus !== 'published'
    ) {
      throw new WorkerHttpError(400, 'INVALID_STATUS', 'Invalid status filter.');
    }
    const status =
      rawStatus && rawStatus !== 'all' ? (rawStatus as QuestionStatus) : undefined;

    const rawLimit = url.searchParams.get('limit');
    const limit = rawLimit ? Number(rawLimit) : 50;
    if (!Number.isFinite(limit) || !Number.isInteger(limit) || limit < 1 || limit > 5000) {
      throw new WorkerHttpError(400, 'INVALID_LIMIT', 'limit must be an integer between 1 and 5000.');
    }
    const rawOffset = url.searchParams.get('offset');
    const offset = rawOffset ? Number(rawOffset) : 0;
    if (!Number.isFinite(offset) || !Number.isInteger(offset) || offset < 0) {
      throw new WorkerHttpError(400, 'INVALID_OFFSET', 'offset must be a non-negative integer.');
    }

    const result = await queryUnifiedQuestionBankD1(db, {
      source,
      years,
      subjectIds,
      difficulty,
      status,
      topic,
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

  // ---------------------------------------------------------
  // 2. POST /api/admin/question-bank/unified/sync-cache
  // ---------------------------------------------------------
  if (pathname === '/api/admin/question-bank/unified/sync-cache' && method === 'POST') {
    const [generalRes, pyqRes, examDocs] = await Promise.all([
      syncQuestionsAndKeysToD1(db, ownerClient, { nowMs }),
      syncPreviousYearBankToD1(db, ownerClient, nowMs, { replaceAll: true }),
      ownerClient
        .listDocuments<Record<string, unknown>>('exams', {
          pageSize: 200,
          maxPages: 5,
          fallbackToRunQueryOn403: true
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>)
    ]);

    if (examDocs.length > 0) {
      await upsertExamsBatchD1(
        db,
        examDocs.map(d => ({
          ...(d as unknown as Omit<Exam, 'id'>),
          id: d.id,
          isActive:
            d.isActive !== undefined
              ? Boolean(d.isActive)
              : !d.isPaid || d.id === 'exam_model_test_01'
        })),
        nowIso
      );
    }

    const stats = await queryUnifiedQuestionBankD1(db, { limit: 1, offset: 0 });
    return {
      status: 200,
      payload: {
        success: true,
        generalCount: generalRes.questionCount,
        keyCount: generalRes.keyCount,
        previousYearCount: pyqRes.questionCount,
        snapshotCount: pyqRes.snapshotCount,
        examsCount: examDocs.length,
        totalAll: stats.totalAll,
        subjectCounts: stats.subjectCounts,
        yearCounts: stats.yearCounts
      }
    };
  }

  // ---------------------------------------------------------
  // 3. POST /api/admin/model-tests/unified
  // ---------------------------------------------------------
  if (pathname === '/api/admin/model-tests/unified' && method === 'POST') {
    await ensureUnifiedCachesWarmedD1(db, ownerClient, nowMs);

    const body = await parseJsonBody(ctx.request, MAX_STANDARD_BODY_BYTES);
    const sourceModeRaw = String(body.sourceMode ?? 'combined').trim();
    const sourceMode: UnifiedModelTestSourceMode =
      sourceModeRaw === 'general' ||
      sourceModeRaw === 'previous_year' ||
      sourceModeRaw === 'combined'
        ? sourceModeRaw
        : 'combined';

    const selectionModeRaw = String(body.selectionMode ?? 'filtered').trim();
    const selectionMode: 'manual' | 'filtered' | 'random' =
      selectionModeRaw === 'manual' || selectionModeRaw === 'random'
        ? selectionModeRaw
        : 'filtered';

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
      throw new WorkerHttpError(
        400,
        'INVALID_DURATION',
        'Duration must be between 1 and 300 minutes.'
      );
    }

    const negativeMarkRatio = Number(body.negativeMarkRatio ?? 0.25);
    if (!Number.isFinite(negativeMarkRatio) || negativeMarkRatio < 0 || negativeMarkRatio > 2) {
      throw new WorkerHttpError(
        400,
        'INVALID_NEGATIVE_MARK',
        'Negative mark ratio must be 0 to 2.'
      );
    }

    const positiveMarkRatio = Number(body.positiveMarkRatio ?? 1.0);
    if (!Number.isFinite(positiveMarkRatio) || positiveMarkRatio <= 0 || positiveMarkRatio > 10) {
      throw new WorkerHttpError(
        400,
        'INVALID_POSITIVE_MARK',
        'Positive mark ratio must be > 0.'
      );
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
    const search = typeof body.search === 'string' && body.search.trim() ? body.search.trim() : undefined;
    const rawDiff = typeof body.difficulty === 'string' ? body.difficulty.trim() : '';
    const difficulty =
      rawDiff === 'easy' || rawDiff === 'medium' || rawDiff === 'hard'
        ? (rawDiff as QuestionDifficulty)
        : undefined;

    let selectedQuestions: UnifiedServerQuestion[] = [];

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

      const byId = new Map<string, UnifiedServerQuestion>();
      const sourceFilter: UnifiedSourceFilter =
        sourceMode === 'general'
          ? 'general'
          : sourceMode === 'previous_year'
          ? 'previous_year'
          : 'all';

      for (let i = 0; i < requestedIds.length; i += 80) {
        const chunk = requestedIds.slice(i, i + 80);
        const qRes = await queryUnifiedQuestionBankD1(db, {
          source: sourceFilter,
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
          `Some selected questions were not found in the question bank: ${missingIds
            .slice(0, 5)
            .join(', ')}`
        );
      }

      selectedQuestions = deduplicateUnifiedQuestions(
        requestedIds.map(id => byId.get(id)!)
      );
    } else {
      const hasSplitQuotas =
        sourceMode === 'combined' &&
        selectionMode === 'random' &&
        (body.generalCount !== undefined || body.pyqCount !== undefined);

      if (hasSplitQuotas) {
        const requestedGeneralCount = Math.max(0, Math.floor(Number(body.generalCount ?? 0)));
        const requestedPyqCount = Math.max(0, Math.floor(Number(body.pyqCount ?? 0)));
        if (requestedGeneralCount + requestedPyqCount < 1) {
          throw new WorkerHttpError(
            400,
            'INVALID_RANDOM_COUNT',
            'Total selected question count must be at least 1.'
          );
        }
        if (requestedGeneralCount + requestedPyqCount > MAX_MODEL_TEST_QUESTIONS) {
          throw new WorkerHttpError(
            400,
            'TOO_MANY_QUESTIONS',
            `Maximum ${MAX_MODEL_TEST_QUESTIONS} questions allowed per model test.`
          );
        }

        const [generalPoolRes, pyqPoolRes] = await Promise.all([
          requestedGeneralCount > 0
            ? queryUnifiedQuestionBankD1(db, {
                source: 'general',
                subjectIds: filterSubjectIds,
                difficulty,
                status: 'published',
                topic,
                search,
                limit: 5000,
                offset: 0
              })
            : Promise.resolve({ questions: [] as UnifiedServerQuestion[] }),
          requestedPyqCount > 0
            ? queryUnifiedQuestionBankD1(db, {
                source: 'previous_year',
                years: filterYears,
                subjectIds: filterSubjectIds,
                difficulty,
                status: 'published',
                topic,
                search,
                limit: 5000,
                offset: 0
              })
            : Promise.resolve({ questions: [] as UnifiedServerQuestion[] })
        ]);

        const pickedGeneral = shuffleFisherYates(
          deduplicateUnifiedQuestions(generalPoolRes.questions)
        ).slice(0, requestedGeneralCount);
        const pickedPyq = shuffleFisherYates(
          deduplicateUnifiedQuestions(pyqPoolRes.questions)
        ).slice(0, requestedPyqCount);

        selectedQuestions = deduplicateUnifiedQuestions([...pickedGeneral, ...pickedPyq]).slice(
          0,
          MAX_MODEL_TEST_QUESTIONS
        );
      } else {
        let candidateQuestions: UnifiedServerQuestion[] = [];
        if (sourceMode === 'general') {
          const res = await queryUnifiedQuestionBankD1(db, {
            source: 'general',
            subjectIds: filterSubjectIds,
            difficulty,
            status: 'published',
            topic,
            search,
            limit: 5000,
            offset: 0
          });
          candidateQuestions = res.questions;
        } else if (sourceMode === 'previous_year') {
          const res = await queryUnifiedQuestionBankD1(db, {
            source: 'previous_year',
            years: filterYears,
            subjectIds: filterSubjectIds,
            difficulty,
            status: 'published',
            topic,
            search,
            limit: 5000,
            offset: 0
          });
          candidateQuestions = res.questions;
        } else {
          // Combined: if years filter is set, filter PYQ part by years while keeping general pool,
          // or if user intends year filtering strictly on PYQ, fetch both cleanly and combine.
          const [genRes, pyqRes] = await Promise.all([
            queryUnifiedQuestionBankD1(db, {
              source: 'general',
              subjectIds: filterSubjectIds,
              difficulty,
              status: 'published',
              topic,
              search,
              limit: 5000,
              offset: 0
            }),
            queryUnifiedQuestionBankD1(db, {
              source: 'previous_year',
              years: filterYears,
              subjectIds: filterSubjectIds,
              difficulty,
              status: 'published',
              topic,
              search,
              limit: 5000,
              offset: 0
            })
          ]);
          candidateQuestions = [...genRes.questions, ...pyqRes.questions];
        }

        const dedupedPool = deduplicateUnifiedQuestions(candidateQuestions);
        if (dedupedPool.length === 0) {
          throw new WorkerHttpError(
            400,
            'NO_MATCHING_QUESTIONS',
            'No questions matched the selected source, year, or subject filters.'
          );
        }

        if (selectionMode === 'random') {
          const requestedRandomCount = Number(body.randomCount ?? dedupedPool.length);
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
            dedupedPool.length
          );
          selectedQuestions = shuffleFisherYates(dedupedPool).slice(0, boundedCount);
        } else {
          if (dedupedPool.length > MAX_MODEL_TEST_QUESTIONS) {
            throw new WorkerHttpError(
              400,
              'TOO_MANY_QUESTIONS',
              `Filtered selection contains ${dedupedPool.length} questions, which exceeds the ${MAX_MODEL_TEST_QUESTIONS}-question exam limit. Use Random selection or narrow filters.`
            );
          }
          selectedQuestions = dedupedPool;
        }
      }
    }

    if (selectedQuestions.length === 0) {
      throw new WorkerHttpError(
        400,
        'NO_MATCHING_QUESTIONS',
        'No eligible questions remained after filtering and deduplication.'
      );
    }

    const examId = makeId('exam_unified', nowMs);
    const sourceTypes = Array.from(new Set(selectedQuestions.map(q => q.bankType)));
    const sourceYears = Array.from(
      new Set(
        selectedQuestions
          .map(q => q.examYear)
          .filter((y): y is number => typeof y === 'number' && Number.isInteger(y))
      )
    ).sort((a, b) => a - b);
    const sourceSubjectIds = Array.from(new Set(selectedQuestions.map(q => q.subjectId)));

    const subjectBreakdown: Record<string, number> = {};
    for (const s of INITIAL_SUBJECTS) {
      subjectBreakdown[s.id] = 0;
    }
    const yearBreakdown: Record<string, number> = {};
    const sourceBreakdown: Record<'general' | 'previous_year', number> = {
      general: 0,
      previous_year: 0
    };

    for (const q of selectedQuestions) {
      subjectBreakdown[q.subjectId] = (subjectBreakdown[q.subjectId] || 0) + 1;
      sourceBreakdown[q.bankType] += 1;
      if (q.examYear) {
        yearBreakdown[String(q.examYear)] = (yearBreakdown[String(q.examYear)] || 0) + 1;
      }
    }

    const isStrictlyPyq =
      sourceTypes.length === 1 && sourceTypes[0] === 'previous_year' && sourceYears.length > 0;
    const isActive = body.isActive !== undefined ? Boolean(body.isActive) : true;
    const scheduledDate =
      typeof body.scheduledDate === 'string' && body.scheduledDate.trim()
        ? body.scheduledDate.trim()
        : undefined;
    const liveDate = isActive ? nowIso : undefined;

    const exam: Exam = {
      id: examId,
      titleBn: titleBn || titleEn,
      titleEn: titleEn || titleBn,
      descriptionBn:
        String(body.descriptionBn ?? '').trim() ||
        `সমন্বিত প্রশ্ন ব্যাংক থেকে গঠিত ${selectedQuestions.length}টি প্রশ্নের মডেল টেস্ট।`,
      descriptionEn:
        String(body.descriptionEn ?? '').trim() ||
        `Model test of ${selectedQuestions.length} MCQs curated from Unified Question Bank.`,
      type: examType,
      durationMinutes,
      totalMarks: Math.round(selectedQuestions.length * positiveMarkRatio * 100) / 100,
      ...(typeof body.passThresholdPercentage === 'number' &&
      Number.isFinite(body.passThresholdPercentage)
        ? { passThresholdPercentage: body.passThresholdPercentage }
        : { passThresholdPercentage: 50 }),
      questionIds: selectedQuestions.map(q => q.id),
      isPaid: body.isPaid !== undefined ? Boolean(body.isPaid) : true,
      published: true,
      releaseExplanationsImmediately: true,
      ...(sourceSubjectIds.length === 1 ? { subjectId: sourceSubjectIds[0] } : {}),
      negativeMarkRatio,
      positiveMarkRatio,
      createdAt: nowIso,
      isActive,
      ...(scheduledDate ? { scheduledDate } : {}),
      ...(liveDate ? { liveDate } : {}),
      questionSource: isStrictlyPyq ? 'previous_year_snapshot' : 'unified_snapshot',
      sourceTypes,
      ...(sourceYears.length > 0 ? { sourceYears } : {}),
      sourceSubjectIds
    };

    const auditEntry: AuditLog = {
      id: makeId('audit_unified_exam', nowMs),
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'CREATE_UNIFIED_MODEL_TEST',
      details: `Created unified snapshot Model Test ${exam.id} ("${exam.titleEn}") with ${selectedQuestions.length} MCQs (General=${sourceBreakdown.general}, PYQ=${sourceBreakdown.previous_year})`,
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
          liveDate: exam.liveDate ?? null,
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
            bankType: q.bankType,
            examYear: q.examYear ?? null,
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
            bankType: q.bankType,
            examYear: q.examYear ?? null,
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
    await saveExamSnapshotsD1(db, exam.id, selectedQuestions, nowIso);
    await writeAuditLogD1(db, auditEntry, true);

    return {
      status: 200,
      payload: {
        success: true,
        exam,
        selectedCount: selectedQuestions.length,
        subjectBreakdown,
        yearBreakdown,
        sourceBreakdown
      }
    };
  }

  return null;
}
