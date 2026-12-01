import { INITIAL_SUBJECTS } from '../src/data/mockData.ts';
import type {
  AdminNotice,
  NoticeAudienceType,
  NoticeCategory,
  NoticeStatus,
  PreviousYearPracticeAttempt,
  PreviousYearPracticeAttemptItem,
  QuestionDifficulty
} from '../src/types/index.ts';
import { isCanonicalPackageId } from '../src/utils/packagePricing.ts';
import { MAX_PREVIOUS_EXAM_YEAR, MIN_PREVIOUS_EXAM_YEAR } from '../src/utils/previousYearCsvParser.ts';
import {
  checkUserHasActiveSubscriptionKeyless,
  consumeRateLimitD1,
  validateAndTouchSessionD1,
  writeAuditLogD1
} from './d1Store.ts';
import { assertOwnerAdmin, authenticateFirebaseRequest, isOwnerUser, type JwksFetcher } from './firebaseAuth.ts';
import type { FirestoreRestClient, FirestoreWriteOp } from './firestoreRest.ts';
import {
  WorkerHttpError,
  type AuditLog,
  type D1Database,
  type D1PreparedStatement,
  type DecodedAuthUser,
  type WorkerEnv
} from './types.ts';

const CANONICAL_SUBJECT_IDS = new Set(INITIAL_SUBJECTS.map(s => s.id));
const VALID_NOTICE_CATEGORIES = new Set<NoticeCategory>([
  'exam_announcement',
  'important_notice',
  'general_announcement',
  'payment_notice',
  'special_announcement'
]);
const VALID_AUDIENCE_TYPES = new Set<NoticeAudienceType>(['all', 'package', 'free', 'pro']);
const VALID_NOTICE_STATUSES = new Set<NoticeStatus>(['draft', 'scheduled', 'published', 'unpublished']);

export interface PyqPracticeAndNoticeContext {
  request: Request;
  url: URL;
  pathname: string;
  method: string;
  env: WorkerEnv;
  projectId: string;
  nowMs: number;
  firestoreClient: FirestoreRestClient;
  fetchImpl?: typeof fetch;
  jwksFetcher?: JwksFetcher;
  tokenVerifier?: (idToken: string) => Promise<DecodedAuthUser>;
  rateLimitOverrides?: {
    windowMs?: number;
    routeMax?: Record<string, number>;
  };
}

export interface PyqPracticeAndNoticeResult {
  status: number;
  payload: unknown;
  headers?: Record<string, string>;
}

function makeId(prefix: string, nowMs: number): string {
  const rand =
    typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${nowMs}_${rand}`;
}

async function parseJsonBody(request: Request, maxBytes = 262_144): Promise<Record<string, unknown>> {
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

function safeJsonParseArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(x => String(x ?? '')) : [];
  } catch {
    return [];
  }
}

function safeJsonParseObject<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function parseYearsFilter(url: URL): { allYears: boolean; years: number[] } {
  const yearsParam = url.searchParams.get('years');
  const singleYearParam = url.searchParams.get('year');

  const rawCombined =
    yearsParam !== null && yearsParam.trim() !== ''
      ? yearsParam.trim()
      : singleYearParam !== null && singleYearParam.trim() !== ''
      ? singleYearParam.trim()
      : 'all';

  if (rawCombined.toLowerCase() === 'all') {
    return { allYears: true, years: [] };
  }

  const parts = rawCombined
    .split(',')
    .map(p => p.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return { allYears: true, years: [] };
  }

  const parsedYears: number[] = [];
  for (const part of parts) {
    const yr = Number(part);
    if (!Number.isInteger(yr) || yr < MIN_PREVIOUS_EXAM_YEAR || yr > MAX_PREVIOUS_EXAM_YEAR) {
      throw new WorkerHttpError(
        400,
        'INVALID_EXAM_YEAR',
        `Each selected year must be an integer >= ${MIN_PREVIOUS_EXAM_YEAR}.`
      );
    }
    if (!parsedYears.includes(yr)) parsedYears.push(yr);
  }
  parsedYears.sort((a, b) => b - a);
  return { allYears: false, years: parsedYears };
}

interface NoticeRow {
  id: string;
  title_bn: string;
  title_en: string;
  message_bn: string;
  message_en: string;
  category: NoticeCategory;
  audience_type: NoticeAudienceType;
  audience_package_id: string | null;
  status: NoticeStatus;
  scheduled_at: string | null;
  published_at: string | null;
  is_pinned: number;
  send_push: number;
  created_at: string;
  updated_at: string;
  created_by: string;
  read_count?: number;
  read_at?: string | null;
}

function rowToNotice(row: NoticeRow): AdminNotice {
  return {
    id: row.id,
    titleBn: row.title_bn,
    titleEn: row.title_en,
    messageBn: row.message_bn,
    messageEn: row.message_en,
    category: row.category,
    audienceType: row.audience_type,
    ...(row.audience_package_id ? { audiencePackageId: row.audience_package_id } : {}),
    status: row.status,
    ...(row.scheduled_at ? { scheduledAt: row.scheduled_at } : {}),
    ...(row.published_at ? { publishedAt: row.published_at } : {}),
    isPinned: Number(row.is_pinned) === 1,
    sendPush: Number(row.send_push) === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    createdBy: row.created_by,
    ...(row.read_count !== undefined ? { readCount: Number(row.read_count || 0) } : {}),
    ...(row.read_at !== undefined ? { isRead: Boolean(row.read_at), ...(row.read_at ? { readAt: row.read_at } : {}) } : {})
  };
}

export function isNoticeDueAndVisibleToAudience(params: {
  notice: AdminNotice;
  nowMs: number;
  isPro: boolean;
  activePackageId?: string | null;
}): boolean {
  const { notice, nowMs, isPro, activePackageId } = params;
  if (notice.status === 'draft' || notice.status === 'unpublished') {
    return false;
  }
  if (notice.status === 'scheduled') {
    if (!notice.scheduledAt) return false;
    const schedMs = Date.parse(notice.scheduledAt);
    if (!Number.isFinite(schedMs) || schedMs > nowMs) return false;
  } else if (notice.status === 'published' && notice.scheduledAt) {
    const schedMs = Date.parse(notice.scheduledAt);
    if (Number.isFinite(schedMs) && schedMs > nowMs) return false;
  }

  if (notice.audienceType === 'all') return true;
  if (notice.audienceType === 'pro') return isPro;
  if (notice.audienceType === 'free') return !isPro;
  if (notice.audienceType === 'package') {
    return isPro && Boolean(notice.audiencePackageId) && activePackageId === notice.audiencePackageId;
  }
  return false;
}

async function dispatchOptionalFcmPush(params: {
  db: D1Database;
  env: WorkerEnv;
  notice: AdminNotice;
  nowMs: number;
  nowIso: string;
  fetchImpl?: typeof fetch;
}): Promise<{ attempted: number; sent: number; skippedReason?: string }> {
  const { db, env, notice, nowIso } = params;
  const doFetch = params.fetchImpl ?? fetch;
  if (!notice.sendPush) {
    return { attempted: 0, sent: 0, skippedReason: 'sendPush_false' };
  }
  const serverKey = (env.FCM_LEGACY_SERVER_KEY || '').trim();
  if (!serverKey) {
    return { attempted: 0, sent: 0, skippedReason: 'fcm_key_not_configured' };
  }

  try {
    const tokensRes = await db
      .prepare(`SELECT user_id, token FROM edge_fcm_tokens ORDER BY updated_at DESC LIMIT 500`)
      .all<{ user_id: string; token: string }>();
    if (tokensRes.results.length === 0) {
      return { attempted: 0, sent: 0, skippedReason: 'no_registered_tokens' };
    }

    let eligible = tokensRes.results;
    if (notice.audienceType !== 'all') {
      const activeSubs = await db
        .prepare(`SELECT user_id, payload_json, expires_at FROM edge_subscriptions WHERE status = 'active'`)
        .all<{ user_id: string; payload_json: string; expires_at: string }>();
      const proMap = new Map<string, string>();
      for (const s of activeSubs.results) {
        if (Date.parse(s.expires_at) > params.nowMs) {
          const parsed = safeJsonParseObject<{ packageId?: string }>(s.payload_json);
          proMap.set(s.user_id, parsed?.packageId || '');
        }
      }
      eligible = tokensRes.results.filter(t => {
        const pkgId = proMap.get(t.user_id);
        const userIsPro = Boolean(pkgId !== undefined);
        if (notice.audienceType === 'pro') return userIsPro;
        if (notice.audienceType === 'free') return !userIsPro;
        if (notice.audienceType === 'package') return userIsPro && pkgId === notice.audiencePackageId;
        return false;
      });
    }

    let attempted = 0;
    let sent = 0;
    for (const item of eligible) {
      const deliveryKey = `${notice.id}:${item.user_id}:${item.token.slice(-16)}`;
      const insertRes = await db
        .prepare(
          `INSERT OR IGNORE INTO edge_notice_deliveries (delivery_key, notice_id, user_id, status, created_at)
           VALUES (?1, ?2, ?3, 'queued', ?4)`
        )
        .bind(deliveryKey, notice.id, item.user_id, nowIso)
        .run();
      if (Number(insertRes.meta?.changes ?? 0) === 0) {
        continue; // Deduplicated: already processed
      }
      attempted++;
      try {
        const res = await doFetch('https://fcm.googleapis.com/fcm/send', {
          method: 'POST',
          headers: {
            Authorization: `key=${serverKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            to: item.token,
            notification: {
              title: notice.titleBn || notice.titleEn,
              body: (notice.messageBn || notice.messageEn).slice(0, 180)
            },
            data: {
              noticeId: notice.id,
              category: notice.category
            }
          })
        });
        if (res.ok) {
          sent++;
          await db
            .prepare(`UPDATE edge_notice_deliveries SET status = 'sent' WHERE delivery_key = ?1`)
            .bind(deliveryKey)
            .run();
        } else {
          await db
            .prepare(`UPDATE edge_notice_deliveries SET status = 'failed' WHERE delivery_key = ?1`)
            .bind(deliveryKey)
            .run();
        }
      } catch {
        await db
          .prepare(`UPDATE edge_notice_deliveries SET status = 'failed' WHERE delivery_key = ?1`)
          .bind(deliveryKey)
          .run()
          .catch(() => undefined);
      }
    }
    return { attempted, sent };
  } catch {
    return { attempted: 0, sent: 0, skippedReason: 'push_dispatch_failed_gracefully' };
  }
}

export async function handlePyqPracticeAndNoticeRoutes(
  ctx: PyqPracticeAndNoticeContext
): Promise<PyqPracticeAndNoticeResult | null> {
  const { pathname, method, url, env, projectId, nowMs, firestoreClient } = ctx;
  const db = env.DB!;
  const nowIso = new Date(nowMs).toISOString();
  const windowMs = ctx.rateLimitOverrides?.windowMs ?? 60_000;

  // =========================================================================
  // FEATURE 1: STUDENT PREVIOUS YEAR QUESTION PRACTICE (Isolated from 3000 bank & snapshots)
  // =========================================================================
  if (pathname === '/api/previous-year-practice/meta' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    await validateAndTouchSessionD1(db, {
      sessionId: ctx.request.headers.get('x-session-id') || '',
      uid: authUser.uid,
      nowIso
    });

    const aggRows = await db
      .prepare(
        `SELECT subject_id, exam_year, COUNT(*) AS cnt
         FROM previous_year_questions_cache
         WHERE status = 'published' AND exam_year >= ?1
         GROUP BY subject_id, exam_year
         ORDER BY exam_year DESC`
      )
      .bind(MIN_PREVIOUS_EXAM_YEAR)
      .all<{ subject_id: string; exam_year: number; cnt: number }>();

    const subjectCounts: Record<string, number> = {};
    for (const s of INITIAL_SUBJECTS) subjectCounts[s.id] = 0;
    const yearCounts: Record<number, number> = {};
    const subjectYearCounts: Record<string, Record<number, number>> = {};
    const yearSet = new Set<number>();
    let totalPublished = 0;

    for (const row of aggRows.results) {
      const cnt = Number(row.cnt || 0);
      const yr = Number(row.exam_year);
      yearSet.add(yr);
      totalPublished += cnt;
      subjectCounts[row.subject_id] = (subjectCounts[row.subject_id] || 0) + cnt;
      yearCounts[yr] = (yearCounts[yr] || 0) + cnt;
      if (!subjectYearCounts[row.subject_id]) subjectYearCounts[row.subject_id] = {};
      subjectYearCounts[row.subject_id][yr] = cnt;
    }

    let userStats = { totalAttempts: 0, totalAnswered: 0, totalCorrect: 0, accuracy: 0 };
    try {
      const statsRow = await db
        .prepare(
          `SELECT COUNT(*) AS attempts,
                  COALESCE(SUM(correct_count + incorrect_count), 0) AS answered,
                  COALESCE(SUM(correct_count), 0) AS correct
           FROM edge_pyq_practice_attempts
           WHERE user_id = ?1`
        )
        .bind(authUser.uid)
        .first<{ attempts: number; answered: number; correct: number }>();
      const totalAttempts = Number(statsRow?.attempts || 0);
      const totalAnswered = Number(statsRow?.answered || 0);
      const totalCorrect = Number(statsRow?.correct || 0);
      userStats = {
        totalAttempts,
        totalAnswered,
        totalCorrect,
        accuracy: totalAnswered > 0 ? Math.round((totalCorrect / totalAnswered) * 100) : 0
      };
    } catch {
      // Gracefully return zero stats if migration 0005 isn't present in an older test harness
    }

    return {
      status: 200,
      payload: {
        availableYears: Array.from(yearSet).sort((a, b) => b - a),
        subjectCounts,
        yearCounts,
        subjectYearCounts,
        totalPublished,
        userStats
      }
    };
  }

  if (pathname === '/api/previous-year-practice/questions' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    await validateAndTouchSessionD1(db, {
      sessionId: ctx.request.headers.get('x-session-id') || '',
      uid: authUser.uid,
      nowIso
    });

    const rawSubjectId = (url.searchParams.get('subjectId') || '').trim();
    if (rawSubjectId && rawSubjectId !== 'all' && !CANONICAL_SUBJECT_IDS.has(rawSubjectId)) {
      throw new WorkerHttpError(400, 'INVALID_SUBJECT_ID', 'Invalid subjectId.');
    }
    const { allYears, years } = parseYearsFilter(url);

    const rawDifficulty = (url.searchParams.get('difficulty') || '').trim();
    if (rawDifficulty && rawDifficulty !== 'all' && !['easy', 'medium', 'hard'].includes(rawDifficulty)) {
      throw new WorkerHttpError(400, 'INVALID_DIFFICULTY', 'Invalid difficulty filter.');
    }

    const rawLimit = Number(url.searchParams.get('limit') || '100');
    const rawOffset = Number(url.searchParams.get('offset') || '0');
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 100;
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

    // Strictly published questions >= 2012 only
    const whereClauses: string[] = [`status = 'published'`, `exam_year >= ?1`];
    const params: unknown[] = [MIN_PREVIOUS_EXAM_YEAR];
    let pIdx = 2;

    if (rawSubjectId && rawSubjectId !== 'all') {
      whereClauses.push(`subject_id = ?${pIdx++}`);
      params.push(rawSubjectId);
    }
    if (!allYears && years.length > 0) {
      const placeholders = years.map(() => `?${pIdx++}`).join(', ');
      whereClauses.push(`exam_year IN (${placeholders})`);
      params.push(...years);
    }
    if (rawDifficulty && rawDifficulty !== 'all') {
      whereClauses.push(`difficulty = ?${pIdx++}`);
      params.push(rawDifficulty as QuestionDifficulty);
    }

    const whereSql = whereClauses.join(' AND ');
    const countRow = await db
      .prepare(`SELECT COUNT(*) AS cnt FROM previous_year_questions_cache WHERE ${whereSql}`)
      .bind(...params)
      .first<{ cnt: number }>();
    const total = Number(countRow?.cnt || 0);

    const rows = await db
      .prepare(
        `SELECT id, exam_year, subject_id, topic_id, question_bn, question_en,
                options_bn_json, options_en_json, legal_reference, difficulty, status, created_at, updated_at
         FROM previous_year_questions_cache
         WHERE ${whereSql}
         ORDER BY exam_year DESC, id ASC
         LIMIT ?${pIdx++} OFFSET ?${pIdx++}`
      )
      .bind(...params, limit, offset)
      .all<{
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
        status: string;
        created_at: string;
        updated_at: string;
      }>();

    // Never expose answer keys or explanations in question fetch response
    const questions = rows.results.map(r => {
      const optionsBn = safeJsonParseArray(r.options_bn_json);
      const optionsEnRaw = safeJsonParseArray(r.options_en_json);
      return {
        id: r.id,
        examYear: Number(r.exam_year),
        subjectId: r.subject_id,
        ...(r.topic_id ? { topicId: r.topic_id } : {}),
        questionBn: r.question_bn,
        questionEn: r.question_en || r.question_bn,
        optionsBn,
        optionsEn: optionsEnRaw.length === 4 ? optionsEnRaw : optionsBn,
        legalReference: r.legal_reference || '',
        difficulty: r.difficulty,
        status: 'published' as const,
        createdAt: r.created_at,
        updatedAt: r.updated_at
      };
    });

    return {
      status: 200,
      payload: {
        questions,
        total,
        limit,
        offset,
        hasMore: offset + questions.length < total
      }
    };
  }

  if (pathname === '/api/previous-year-practice/check' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });

    const maxCheck = ctx.rateLimitOverrides?.routeMax?.pyq_check ?? 120;
    const rateRes = await consumeRateLimitD1(db, {
      key: `pyq_check:uid_${authUser.uid}`,
      windowMs,
      maxRequests: maxCheck,
      nowMs
    });
    if (!rateRes.allowed) {
      return {
        status: 429,
        payload: {
          error: 'RATE_LIMITED',
          retryAfterSeconds: rateRes.retryAfterSeconds,
          message: `অতিরিক্ত অনুরোধ পাঠানো হয়েছে। ${rateRes.retryAfterSeconds} সেকেন্ড পর আবার চেষ্টা করুন।`
        },
        headers: { 'Retry-After': String(rateRes.retryAfterSeconds) }
      };
    }

    await validateAndTouchSessionD1(db, {
      sessionId: ctx.request.headers.get('x-session-id') || '',
      uid: authUser.uid,
      nowIso
    });

    const body = await parseJsonBody(ctx.request);
    const questionId = typeof body.questionId === 'string' ? body.questionId.trim() : '';
    const selectedOption = body.selectedOption;

    if (
      !questionId ||
      questionId.length > 128 ||
      typeof selectedOption !== 'number' ||
      !Number.isInteger(selectedOption) ||
      selectedOption < 0 ||
      selectedOption > 3
    ) {
      throw new WorkerHttpError(
        400,
        'INVALID_REQUEST',
        'Valid questionId and integer selectedOption (0-3) are required.'
      );
    }

    const row = await db
      .prepare(
        `SELECT q.id, q.legal_reference AS q_ref,
                k.correct_option_index, k.explanation_bn, k.explanation_en, k.legal_reference AS k_ref
         FROM previous_year_questions_cache q
         INNER JOIN previous_year_question_keys_cache k ON k.question_id = q.id
         WHERE q.id = ?1 AND q.status = 'published' AND q.exam_year >= ?2`
      )
      .bind(questionId, MIN_PREVIOUS_EXAM_YEAR)
      .first<{
        id: string;
        q_ref: string;
        correct_option_index: number;
        explanation_bn: string;
        explanation_en: string;
        k_ref: string;
      }>();

    if (!row) {
      throw new WorkerHttpError(404, 'QUESTION_NOT_FOUND', 'Published previous year question not found.');
    }

    const correctIdx = Number(row.correct_option_index);
    return {
      status: 200,
      payload: {
        success: true,
        questionId: row.id,
        isCorrect: selectedOption === correctIdx,
        correctOptionIndex: correctIdx,
        explanationBn: row.explanation_bn || '',
        explanationEn: row.explanation_en || row.explanation_bn || '',
        legalReference: row.k_ref || row.q_ref || ''
      }
    };
  }

  if (pathname === '/api/previous-year-practice/attempts' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });

    const maxAttempts = ctx.rateLimitOverrides?.routeMax?.pyq_attempts ?? 30;
    const rateRes = await consumeRateLimitD1(db, {
      key: `pyq_attempt:uid_${authUser.uid}`,
      windowMs,
      maxRequests: maxAttempts,
      nowMs
    });
    if (!rateRes.allowed) {
      return {
        status: 429,
        payload: {
          error: 'RATE_LIMITED',
          retryAfterSeconds: rateRes.retryAfterSeconds,
          message: `অনুগ্রহ করে ${rateRes.retryAfterSeconds} সেকেন্ড পর আবার চেষ্টা করুন।`
        },
        headers: { 'Retry-After': String(rateRes.retryAfterSeconds) }
      };
    }

    await validateAndTouchSessionD1(db, {
      sessionId: ctx.request.headers.get('x-session-id') || '',
      uid: authUser.uid,
      nowIso
    });

    const body = await parseJsonBody(ctx.request);
    const subjectId = typeof body.subjectId === 'string' && body.subjectId.trim() ? body.subjectId.trim() : 'all';
    if (subjectId !== 'all' && !CANONICAL_SUBJECT_IDS.has(subjectId)) {
      throw new WorkerHttpError(400, 'INVALID_SUBJECT_ID', 'Invalid subjectId.');
    }

    const rawAnswers = body.answers;
    if (!rawAnswers || typeof rawAnswers !== 'object' || Array.isArray(rawAnswers)) {
      throw new WorkerHttpError(400, 'INVALID_ANSWERS', 'answers object is required.');
    }
    const entries = Object.entries(rawAnswers as Record<string, unknown>);
    if (entries.length === 0 || entries.length > 200) {
      throw new WorkerHttpError(400, 'INVALID_ANSWERS', 'Submit between 1 and 200 question answers.');
    }

    const cleanAnswers = new Map<string, number>();
    for (const [qId, opt] of entries) {
      const id = String(qId).trim();
      const option = Number(opt);
      if (!id || id.length > 128 || !Number.isInteger(option) || option < 0 || option > 3) {
        throw new WorkerHttpError(400, 'INVALID_ANSWERS', `Invalid answer value for question "${id}".`);
      }
      cleanAnswers.set(id, option);
    }

    const qIds = Array.from(cleanAnswers.keys());
    const fetchedRows: Array<{
      id: string;
      exam_year: number;
      subject_id: string;
      question_bn: string;
      question_en: string;
      options_bn_json: string;
      options_en_json: string;
      q_ref: string;
      correct_option_index: number;
      explanation_bn: string;
      explanation_en: string;
      k_ref: string;
    }> = [];

    for (let i = 0; i < qIds.length; i += 80) {
      const chunk = qIds.slice(i, i + 80);
      const placeholders = chunk.map((_, idx) => `?${idx + 2}`).join(', ');
      const res = await db
        .prepare(
          `SELECT q.id, q.exam_year, q.subject_id, q.question_bn, q.question_en,
                  q.options_bn_json, q.options_en_json, q.legal_reference AS q_ref,
                  k.correct_option_index, k.explanation_bn, k.explanation_en, k.legal_reference AS k_ref
           FROM previous_year_questions_cache q
           INNER JOIN previous_year_question_keys_cache k ON k.question_id = q.id
           WHERE q.status = 'published' AND q.exam_year >= ?1 AND q.id IN (${placeholders})`
        )
        .bind(MIN_PREVIOUS_EXAM_YEAR, ...chunk)
        .all<(typeof fetchedRows)[number]>();
      fetchedRows.push(...res.results);
    }

    if (fetchedRows.length === 0) {
      throw new WorkerHttpError(400, 'NO_VALID_QUESTIONS', 'No published previous year questions matched.');
    }

    const rowMap = new Map(fetchedRows.map(r => [r.id, r]));
    let correctCount = 0;
    let incorrectCount = 0;
    const yearSet = new Set<number>();
    const items: PreviousYearPracticeAttemptItem[] = [];

    for (const qId of qIds) {
      const row = rowMap.get(qId);
      if (!row) continue;
      if (subjectId !== 'all' && row.subject_id !== subjectId) continue;

      const selectedOption = cleanAnswers.get(qId)!;
      const correctOptionIndex = Number(row.correct_option_index);
      const isCorrect = selectedOption === correctOptionIndex;
      if (isCorrect) correctCount++;
      else incorrectCount++;

      yearSet.add(Number(row.exam_year));
      const optionsBn = safeJsonParseArray(row.options_bn_json);
      const optionsEnRaw = safeJsonParseArray(row.options_en_json);
      items.push({
        questionId: row.id,
        examYear: Number(row.exam_year),
        subjectId: row.subject_id,
        selectedOption,
        correctOptionIndex,
        isCorrect,
        explanationBn: row.explanation_bn || '',
        explanationEn: row.explanation_en || row.explanation_bn || '',
        legalReference: row.k_ref || row.q_ref || '',
        questionBn: row.question_bn,
        questionEn: row.question_en || row.question_bn,
        optionsBn,
        optionsEn: optionsEnRaw.length === 4 ? optionsEnRaw : optionsBn
      });
    }

    if (items.length === 0) {
      throw new WorkerHttpError(400, 'NO_VALID_QUESTIONS', 'No valid subject-matched questions found.');
    }

    const rawTotalPool = Number(body.totalQuestionsPool);
    const totalQuestions =
      Number.isFinite(rawTotalPool) && rawTotalPool >= items.length
        ? Math.min(500, Math.round(rawTotalPool))
        : items.length;
    const unansweredCount = Math.max(0, totalQuestions - items.length);
    const netScore = Number((correctCount - incorrectCount * 0.25).toFixed(2));
    const accuracyPercentage = items.length > 0 ? Math.round((correctCount / items.length) * 100) : 0;

    const requestedYears = Array.isArray(body.years)
      ? body.years
          .map(y => Number(y))
          .filter(y => Number.isInteger(y) && y >= MIN_PREVIOUS_EXAM_YEAR && y <= MAX_PREVIOUS_EXAM_YEAR)
      : [];
    const years =
      requestedYears.length > 0
        ? Array.from(new Set(requestedYears)).sort((a, b) => b - a)
        : Array.from(yearSet).sort((a, b) => b - a);

    const subjectInfo = INITIAL_SUBJECTS.find(s => s.id === subjectId);
    const attemptId = makeId('pyq_att', nowMs);
    const startedAt =
      typeof body.startedAt === 'string' && !isNaN(Date.parse(body.startedAt))
        ? new Date(body.startedAt).toISOString()
        : nowIso;

    const attempt: PreviousYearPracticeAttempt = {
      id: attemptId,
      userId: authUser.uid,
      subjectId,
      subjectNameBn: subjectId === 'all' ? 'সকল বিষয়' : subjectInfo?.nameBn || subjectId,
      subjectNameEn: subjectId === 'all' ? 'All Subjects' : subjectInfo?.nameEn || subjectId,
      years,
      totalQuestions,
      correctCount,
      incorrectCount,
      unansweredCount,
      netScore,
      accuracyPercentage,
      startedAt,
      submittedAt: nowIso,
      status: 'completed',
      items
    };

    const stmts: D1PreparedStatement[] = [
      db
        .prepare(
          `INSERT INTO edge_pyq_practice_attempts (
             id, user_id, subject_id, years_json, total_questions, correct_count,
             incorrect_count, unanswered_count, net_score, accuracy_percentage,
             started_at, submitted_at, status, payload_json
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'completed', ?13)`
        )
        .bind(
          attempt.id,
          attempt.userId,
          attempt.subjectId,
          JSON.stringify(attempt.years),
          attempt.totalQuestions,
          attempt.correctCount,
          attempt.incorrectCount,
          attempt.unansweredCount,
          attempt.netScore,
          attempt.accuracyPercentage,
          attempt.startedAt,
          attempt.submittedAt,
          JSON.stringify(attempt)
        )
    ];

    for (const item of items) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO edge_pyq_practice_answers (
               attempt_id, user_id, question_id, subject_id, exam_year, selected_option, is_correct, answered_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
          )
          .bind(
            attempt.id,
            authUser.uid,
            item.questionId,
            item.subjectId,
            item.examYear,
            item.selectedOption,
            item.isCorrect ? 1 : 0,
            nowIso
          )
      );
    }

    for (let i = 0; i < stmts.length; i += 40) {
      await db.batch(stmts.slice(i, i + 40));
    }

    return {
      status: 200,
      payload: {
        success: true,
        attempt
      }
    };
  }

  if (pathname === '/api/previous-year-practice/history' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    await validateAndTouchSessionD1(db, {
      sessionId: ctx.request.headers.get('x-session-id') || '',
      uid: authUser.uid,
      nowIso
    });

    const subjectFilter = (url.searchParams.get('subjectId') || '').trim();
    const res =
      subjectFilter && subjectFilter !== 'all'
        ? await db
            .prepare(
              `SELECT payload_json FROM edge_pyq_practice_attempts
               WHERE user_id = ?1 AND subject_id = ?2
               ORDER BY submitted_at DESC LIMIT 50`
            )
            .bind(authUser.uid, subjectFilter)
            .all<{ payload_json: string }>()
        : await db
            .prepare(
              `SELECT payload_json FROM edge_pyq_practice_attempts
               WHERE user_id = ?1
               ORDER BY submitted_at DESC LIMIT 50`
            )
            .bind(authUser.uid)
            .all<{ payload_json: string }>();

    const attempts: PreviousYearPracticeAttempt[] = [];
    for (const row of res.results) {
      const parsed = safeJsonParseObject<PreviousYearPracticeAttempt>(row.payload_json);
      if (parsed) {
        // Keep history list compact by keeping counts & metadata (items stay accessible in single view or if <= 50)
        attempts.push(parsed);
      }
    }

    return { status: 200, payload: { attempts } };
  }

  const pyqHistMatch = pathname.match(/^\/api\/previous-year-practice\/history\/([^/]+)$/);
  if (pyqHistMatch && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    await validateAndTouchSessionD1(db, {
      sessionId: ctx.request.headers.get('x-session-id') || '',
      uid: authUser.uid,
      nowIso
    });

    const attemptId = decodeURIComponent(pyqHistMatch[1]).trim();
    const row = await db
      .prepare(`SELECT user_id, payload_json FROM edge_pyq_practice_attempts WHERE id = ?1`)
      .bind(attemptId)
      .first<{ user_id: string; payload_json: string }>();
    if (!row) {
      throw new WorkerHttpError(404, 'NOT_FOUND', 'Practice attempt not found.');
    }
    if (row.user_id !== authUser.uid && !isOwnerUser(authUser, env)) {
      throw new WorkerHttpError(403, 'FORBIDDEN', 'Cannot access another student practice attempt.');
    }
    const parsed = safeJsonParseObject<PreviousYearPracticeAttempt>(row.payload_json);
    if (!parsed) {
      throw new WorkerHttpError(404, 'NOT_FOUND', 'Practice attempt corrupted.');
    }
    return { status: 200, payload: { attempt: parsed } };
  }

  // =========================================================================
  // FEATURE 2: ADMIN NOTICE & ANNOUNCEMENT MANAGEMENT + STUDENT FEED + OPTIONAL FCM
  // =========================================================================
  if (pathname === '/api/admin/notices' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const rows = await db
      .prepare(
        `SELECT n.*, COALESCE(COUNT(r.user_id), 0) AS read_count
         FROM edge_notices n
         LEFT JOIN edge_notice_reads r ON r.notice_id = n.id
         GROUP BY n.id
         ORDER BY n.is_pinned DESC, n.created_at DESC`
      )
      .all<NoticeRow>();

    const notices = rows.results.map(rowToNotice);
    const stats = {
      total: notices.length,
      published: notices.filter(n => n.status === 'published' && (!n.scheduledAt || Date.parse(n.scheduledAt) <= nowMs)).length,
      scheduled: notices.filter(
        n => n.status === 'scheduled' || (n.status === 'published' && Boolean(n.scheduledAt) && Date.parse(n.scheduledAt!) > nowMs)
      ).length,
      draft: notices.filter(n => n.status === 'draft').length,
      unpublished: notices.filter(n => n.status === 'unpublished').length,
      totalReads: notices.reduce((acc, n) => acc + Number(n.readCount || 0), 0)
    };

    return { status: 200, payload: { notices, stats } };
  }

  if (pathname === '/api/admin/notices' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const body = await parseJsonBody(ctx.request);
    const rawId = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : '';
    if (rawId && (rawId.includes('/') || rawId.length > 100)) {
      throw new WorkerHttpError(400, 'INVALID_NOTICE_ID', 'Invalid notice ID.');
    }

    const titleBnInput = typeof body.titleBn === 'string' ? body.titleBn.trim() : '';
    const titleEnInput = typeof body.titleEn === 'string' ? body.titleEn.trim() : '';
    const titleBn = (titleBnInput || titleEnInput).slice(0, 160);
    const titleEn = (titleEnInput || titleBnInput).slice(0, 160);
    if (titleBn.length < 2 && titleEn.length < 2) {
      throw new WorkerHttpError(400, 'INVALID_NOTICE_TITLE', 'Notice title (minimum 2 characters) is required.');
    }

    const messageBnInput = typeof body.messageBn === 'string' ? body.messageBn.trim() : '';
    const messageEnInput = typeof body.messageEn === 'string' ? body.messageEn.trim() : '';
    const messageBn = (messageBnInput || messageEnInput).slice(0, 4000);
    const messageEn = (messageEnInput || messageBnInput).slice(0, 4000);
    if (messageBn.length < 2 && messageEn.length < 2) {
      throw new WorkerHttpError(400, 'INVALID_NOTICE_MESSAGE', 'Notice message (minimum 2 characters) is required.');
    }

    const categoryRaw = String(body.category || 'general_announcement').trim() as NoticeCategory;
    if (!VALID_NOTICE_CATEGORIES.has(categoryRaw)) {
      throw new WorkerHttpError(400, 'INVALID_NOTICE_CATEGORY', 'Unsupported notice category.');
    }

    const audienceTypeRaw = String(body.audienceType || 'all').trim() as NoticeAudienceType;
    if (!VALID_AUDIENCE_TYPES.has(audienceTypeRaw)) {
      throw new WorkerHttpError(400, 'INVALID_AUDIENCE_TYPE', 'Unsupported target audience type.');
    }

    const audiencePackageId =
      audienceTypeRaw === 'package' && typeof body.audiencePackageId === 'string'
        ? body.audiencePackageId.trim()
        : undefined;
    if (audienceTypeRaw === 'package' && (!audiencePackageId || !isCanonicalPackageId(audiencePackageId))) {
      throw new WorkerHttpError(
        400,
        'INVALID_AUDIENCE_PACKAGE',
        'Valid canonical packageId is required when targeting package subscribers.'
      );
    }

    let statusRaw = String(body.status || 'published').trim() as NoticeStatus;
    if (!VALID_NOTICE_STATUSES.has(statusRaw)) {
      throw new WorkerHttpError(400, 'INVALID_NOTICE_STATUS', 'Unsupported notice status.');
    }

    let scheduledAt: string | undefined;
    if (body.scheduledAt !== undefined && body.scheduledAt !== null && String(body.scheduledAt).trim() !== '') {
      const parsed = new Date(String(body.scheduledAt).trim());
      if (isNaN(parsed.getTime())) {
        throw new WorkerHttpError(400, 'INVALID_SCHEDULE_DATE', 'Valid ISO datetime is required for scheduledAt.');
      }
      scheduledAt = parsed.toISOString();
      if (statusRaw === 'published' && parsed.getTime() > nowMs) {
        statusRaw = 'scheduled';
      }
    } else if (statusRaw === 'scheduled') {
      throw new WorkerHttpError(
        400,
        'MISSING_SCHEDULE_DATE',
        'scheduledAt datetime is required when creating a scheduled notice.'
      );
    }

    const isPinned = Boolean(body.isPinned);
    const sendPush = Boolean(body.sendPush);

    const existingRow = rawId
      ? await db.prepare(`SELECT * FROM edge_notices WHERE id = ?1`).bind(rawId).first<NoticeRow>()
      : null;

    const noticeId = rawId || makeId('notice', nowMs);
    const createdAt = existingRow?.created_at || nowIso;
    const isDueNow =
      statusRaw === 'published' ||
      (statusRaw === 'scheduled' && Boolean(scheduledAt) && Date.parse(scheduledAt!) <= nowMs);
    const publishedAt = isDueNow ? existingRow?.published_at || nowIso : existingRow?.published_at || undefined;

    const notice: AdminNotice = {
      id: noticeId,
      titleBn,
      titleEn,
      messageBn,
      messageEn,
      category: categoryRaw,
      audienceType: audienceTypeRaw,
      ...(audiencePackageId ? { audiencePackageId } : {}),
      status: statusRaw,
      ...(scheduledAt ? { scheduledAt } : {}),
      ...(publishedAt ? { publishedAt } : {}),
      isPinned,
      sendPush,
      createdAt,
      updatedAt: nowIso,
      createdBy: existingRow?.created_by || authUser.email || authUser.uid
    };

    const auditEntry: AuditLog = {
      id: makeId('audit_notice', nowMs),
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: existingRow ? 'UPDATE_NOTICE' : 'CREATE_NOTICE',
      details: `${existingRow ? 'Updated' : 'Created'} notice "${notice.titleEn}" (${notice.status}, audience=${notice.audienceType}${notice.audiencePackageId ? ':' + notice.audiencePackageId : ''})`,
      timestamp: nowIso
    };

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const writes: FirestoreWriteOp[] = [
      {
        type: 'set',
        collection: 'notices',
        docId: notice.id,
        data: { ...(notice as unknown as Record<string, unknown>) }
      },
      {
        type: 'set',
        collection: 'auditLogs',
        docId: auditEntry.id,
        data: { ...auditEntry }
      }
    ];
    await ownerClient.commitWrites(writes);

    await db
      .prepare(
        `INSERT INTO edge_notices (
           id, title_bn, title_en, message_bn, message_en, category,
           audience_type, audience_package_id, status, scheduled_at, published_at,
           is_pinned, send_push, created_at, updated_at, created_by, payload_json, synced_to_firestore
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, 1)
         ON CONFLICT(id) DO UPDATE SET
           title_bn = excluded.title_bn,
           title_en = excluded.title_en,
           message_bn = excluded.message_bn,
           message_en = excluded.message_en,
           category = excluded.category,
           audience_type = excluded.audience_type,
           audience_package_id = excluded.audience_package_id,
           status = excluded.status,
           scheduled_at = excluded.scheduled_at,
           published_at = excluded.published_at,
           is_pinned = excluded.is_pinned,
           send_push = excluded.send_push,
           updated_at = excluded.updated_at,
           payload_json = excluded.payload_json,
           synced_to_firestore = 1`
      )
      .bind(
        notice.id,
        notice.titleBn,
        notice.titleEn,
        notice.messageBn,
        notice.messageEn,
        notice.category,
        notice.audienceType,
        notice.audiencePackageId || null,
        notice.status,
        notice.scheduledAt || null,
        notice.publishedAt || null,
        notice.isPinned ? 1 : 0,
        notice.sendPush ? 1 : 0,
        notice.createdAt,
        notice.updatedAt,
        notice.createdBy,
        JSON.stringify(notice)
      )
      .run();

    await writeAuditLogD1(db, auditEntry, true);

    const pushSummary = isDueNow
      ? await dispatchOptionalFcmPush({ db, env, notice, nowMs, nowIso, fetchImpl: ctx.fetchImpl })
      : { attempted: 0, sent: 0, skippedReason: 'not_due_yet' };

    return {
      status: 200,
      payload: {
        success: true,
        notice,
        pushSummary
      }
    };
  }

  const noticeActionMatch = pathname.match(/^\/api\/admin\/notices\/([^/]+)\/(publish|unpublish)$/);
  if (noticeActionMatch && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const noticeId = decodeURIComponent(noticeActionMatch[1]).trim();
    const action = noticeActionMatch[2] as 'publish' | 'unpublish';
    const row = await db.prepare(`SELECT * FROM edge_notices WHERE id = ?1`).bind(noticeId).first<NoticeRow>();
    if (!row) {
      throw new WorkerHttpError(404, 'NOTICE_NOT_FOUND', 'Notice not found.');
    }

    const current = rowToNotice(row);
    const nextStatus: NoticeStatus = action === 'publish' ? 'published' : 'unpublished';
    const nextNotice: AdminNotice = {
      ...current,
      status: nextStatus,
      ...(action === 'publish' ? { scheduledAt: undefined, publishedAt: nowIso } : {}),
      updatedAt: nowIso
    };
    if (action === 'publish') {
      delete nextNotice.scheduledAt;
    }

    const auditEntry: AuditLog = {
      id: makeId('audit_notice_st', nowMs),
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: action === 'publish' ? 'PUBLISH_NOTICE' : 'UNPUBLISH_NOTICE',
      details: `${action === 'publish' ? 'Published' : 'Unpublished'} notice "${nextNotice.titleEn}" (${noticeId})`,
      timestamp: nowIso
    };

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    await ownerClient.commitWrites([
      {
        type: 'set',
        collection: 'notices',
        docId: noticeId,
        data: { ...(nextNotice as unknown as Record<string, unknown>) }
      },
      {
        type: 'set',
        collection: 'auditLogs',
        docId: auditEntry.id,
        data: { ...auditEntry }
      }
    ]);

    await db
      .prepare(
        `UPDATE edge_notices
         SET status = ?2, scheduled_at = ?3, published_at = ?4, updated_at = ?5, payload_json = ?6
         WHERE id = ?1`
      )
      .bind(
        noticeId,
        nextNotice.status,
        nextNotice.scheduledAt || null,
        nextNotice.publishedAt || null,
        nextNotice.updatedAt,
        JSON.stringify(nextNotice)
      )
      .run();
    await writeAuditLogD1(db, auditEntry, true);

    const pushSummary =
      action === 'publish'
        ? await dispatchOptionalFcmPush({ db, env, notice: nextNotice, nowMs, nowIso, fetchImpl: ctx.fetchImpl })
        : { attempted: 0, sent: 0 };

    return {
      status: 200,
      payload: {
        success: true,
        notice: nextNotice,
        pushSummary
      }
    };
  }

  const noticeDeleteMatch = pathname.match(/^\/api\/admin\/notices\/([^/]+)$/);
  if (noticeDeleteMatch && method === 'DELETE') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const noticeId = decodeURIComponent(noticeDeleteMatch[1]).trim();
    const row = await db.prepare(`SELECT id, title_en FROM edge_notices WHERE id = ?1`).bind(noticeId).first<{ id: string; title_en: string }>();
    if (!row) {
      throw new WorkerHttpError(404, 'NOTICE_NOT_FOUND', 'Notice not found.');
    }

    const auditEntry: AuditLog = {
      id: makeId('audit_notice_del', nowMs),
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'DELETE_NOTICE',
      details: `Deleted notice "${row.title_en}" (${noticeId})`,
      timestamp: nowIso
    };

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    await ownerClient.commitWrites([
      { type: 'delete', collection: 'notices', docId: noticeId },
      { type: 'set', collection: 'auditLogs', docId: auditEntry.id, data: { ...auditEntry } }
    ]);

    await db.batch([
      db.prepare(`DELETE FROM edge_notice_reads WHERE notice_id = ?1`).bind(noticeId),
      db.prepare(`DELETE FROM edge_notices WHERE id = ?1`).bind(noticeId)
    ]);
    await writeAuditLogD1(db, auditEntry, true);

    return { status: 200, payload: { success: true, deletedId: noticeId } };
  }

  // Student Notice Feed (strictly enforces scheduledAt & audience targeting server-side)
  if (pathname === '/api/notices' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    await validateAndTouchSessionD1(db, {
      sessionId: ctx.request.headers.get('x-session-id') || '',
      uid: authUser.uid,
      nowIso
    });

    const userClient = firestoreClient.withToken(authUser.idToken);
    const subCheck = await checkUserHasActiveSubscriptionKeyless(db, userClient, authUser.uid, nowMs);
    const activePackageId = subCheck.activeSubscription?.packageId || null;

    const rows = await db
      .prepare(
        `SELECT n.*, r.read_at
         FROM edge_notices n
         LEFT JOIN edge_notice_reads r
           ON r.notice_id = n.id AND r.user_id = ?1
         WHERE (
           (n.status = 'published' AND (n.scheduled_at IS NULL OR n.scheduled_at <= ?2))
           OR (n.status = 'scheduled' AND n.scheduled_at IS NOT NULL AND n.scheduled_at <= ?2)
         )
         ORDER BY n.is_pinned DESC, COALESCE(n.published_at, n.scheduled_at, n.created_at) DESC
         LIMIT 100`
      )
      .bind(authUser.uid, nowIso)
      .all<NoticeRow>();

    const visibleNotices = rows.results
      .map(rowToNotice)
      .filter(notice =>
        isNoticeDueAndVisibleToAudience({
          notice,
          nowMs,
          isPro: subCheck.active,
          activePackageId
        })
      );

    const unreadCount = visibleNotices.filter(n => !n.isRead).length;
    return {
      status: 200,
      payload: {
        notices: visibleNotices,
        unreadCount
      }
    };
  }

  const noticeReadMatch = pathname.match(/^\/api\/notices\/([^/]+)\/read$/);
  if (noticeReadMatch && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    await validateAndTouchSessionD1(db, {
      sessionId: ctx.request.headers.get('x-session-id') || '',
      uid: authUser.uid,
      nowIso
    });

    const noticeId = decodeURIComponent(noticeReadMatch[1]).trim();
    const row = await db.prepare(`SELECT * FROM edge_notices WHERE id = ?1`).bind(noticeId).first<NoticeRow>();
    if (!row) {
      throw new WorkerHttpError(404, 'NOTICE_NOT_FOUND', 'Notice not found.');
    }

    const userClient = firestoreClient.withToken(authUser.idToken);
    const subCheck = await checkUserHasActiveSubscriptionKeyless(db, userClient, authUser.uid, nowMs);
    const notice = rowToNotice(row);
    if (
      !isNoticeDueAndVisibleToAudience({
        notice,
        nowMs,
        isPro: subCheck.active,
        activePackageId: subCheck.activeSubscription?.packageId || null
      })
    ) {
      throw new WorkerHttpError(404, 'NOTICE_NOT_FOUND', 'Notice not found.');
    }

    const insertRes = await db
      .prepare(
        `INSERT OR IGNORE INTO edge_notice_reads (notice_id, user_id, read_at)
         VALUES (?1, ?2, ?3)`
      )
      .bind(noticeId, authUser.uid, nowIso)
      .run();

    return {
      status: 200,
      payload: {
        success: true,
        noticeId,
        alreadyRead: Number(insertRes.meta?.changes ?? 0) === 0,
        readAt: nowIso
      }
    };
  }

  if (pathname === '/api/notifications/token' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    await validateAndTouchSessionD1(db, {
      sessionId: ctx.request.headers.get('x-session-id') || '',
      uid: authUser.uid,
      nowIso
    });

    const body = await parseJsonBody(ctx.request);
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const platform = typeof body.platform === 'string' ? body.platform.trim().slice(0, 32) : 'web';
    if (token.length < 10 || token.length > 512) {
      throw new WorkerHttpError(400, 'INVALID_NOTIFICATION_TOKEN', 'Valid notification token is required.');
    }

    await db
      .prepare(
        `INSERT INTO edge_fcm_tokens (user_id, token, platform, updated_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(user_id, token) DO UPDATE SET
           platform = excluded.platform,
           updated_at = excluded.updated_at`
      )
      .bind(authUser.uid, token, platform || 'web', nowIso)
      .run();

    return { status: 200, payload: { success: true } };
  }

  return null;
}
