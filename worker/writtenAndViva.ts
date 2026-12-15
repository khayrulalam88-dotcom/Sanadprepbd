import {
  isCanonicalLawSubjectId,
  isContentCategoryKey
} from '../src/data/contentSections.ts';
import type {
  CanonicalSubjectId,
  ContentCategoryKey,
  ContentTrashAuditEntry,
  VivaFavouriteRecord,
  VivaQuestion,
  WrittenQuestion,
  WrittenSubmission
} from '../src/types/index.ts';
import {
  getSubjectAccessDenialMessage,
  hasPackageCapability,
  isSubjectAccessible,
  type PackageAccessProfile
} from '../src/utils/packageAccess.ts';
import {
  resolveUserPackageAccessKeyless,
  validateAndTouchSessionD1
} from './d1Store.ts';
import {
  assertOwnerAdmin,
  authenticateFirebaseRequest,
  extractBearerToken,
  isOwnerUser,
  type JwksFetcher
} from './firebaseAuth.ts';
import type { FirestoreRestClient } from './firestoreRest.ts';
import {
  WorkerHttpError,
  type D1Database,
  type DecodedAuthUser,
  type WorkerEnv
} from './types.ts';

export interface WrittenVivaWorkerContext {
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

export interface WrittenVivaWorkerResult {
  status: number;
  payload: unknown;
  headers?: Record<string, string>;
}

const ensuredWrittenVivaTables = new WeakSet<D1Database>();

export async function ensureWrittenVivaTablesD1(db: D1Database): Promise<void> {
  if (ensuredWrittenVivaTables.has(db)) return;
  const statements = [
    `CREATE TABLE IF NOT EXISTS edge_written_questions (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL,
      content_category TEXT NOT NULL DEFAULT 'question_answer',
      chapter_id TEXT,
      topic_id TEXT,
      title_bn TEXT NOT NULL,
      title_en TEXT NOT NULL,
      prompt_bn TEXT NOT NULL,
      prompt_en TEXT NOT NULL,
      model_answer_bn TEXT NOT NULL,
      model_answer_en TEXT NOT NULL,
      statutory_reference TEXT NOT NULL DEFAULT '',
      max_marks INTEGER NOT NULL DEFAULT 15,
      published INTEGER NOT NULL DEFAULT 1,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      deleted_by TEXT,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS edge_written_submissions (
      id TEXT PRIMARY KEY,
      written_question_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      student_name TEXT NOT NULL,
      student_email TEXT NOT NULL DEFAULT '',
      answer_text TEXT NOT NULL,
      word_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'submitted',
      awarded_marks REAL,
      admin_feedback TEXT,
      reviewed_by TEXT,
      reviewed_at TEXT,
      submitted_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS edge_viva_questions (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL,
      content_category TEXT NOT NULL DEFAULT 'question_answer',
      chapter_id TEXT,
      topic_id TEXT,
      related_written_id TEXT,
      question_bn TEXT NOT NULL,
      question_en TEXT NOT NULL,
      model_answer_bn TEXT NOT NULL,
      model_answer_en TEXT NOT NULL,
      statutory_reference TEXT NOT NULL DEFAULT '',
      examiner_tip_bn TEXT NOT NULL DEFAULT '',
      examiner_tip_en TEXT NOT NULL DEFAULT '',
      published INTEGER NOT NULL DEFAULT 1,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      deleted_by TEXT,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS edge_content_trash_audit (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      subject_id TEXT,
      content_category TEXT,
      title_preview TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      actor_uid TEXT NOT NULL,
      actor_email TEXT NOT NULL DEFAULT '',
      reason TEXT,
      timestamp TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS edge_viva_favourites (
      user_id TEXT NOT NULL,
      viva_question_id TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, viva_question_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_edge_viva_favourites_user ON edge_viva_favourites(user_id, created_at DESC)`
  ];
  for (const sql of statements) {
    await db.prepare(sql).run().catch(() => undefined);
  }
  ensuredWrittenVivaTables.add(db);
}

async function resolveRequiredWrittenVivaAccess(
  ctx: WrittenVivaWorkerContext
): Promise<PackageAccessProfile | null> {
  const db = ctx.env.DB;
  if (!db) throw new WorkerHttpError(503, 'DATABASE_UNAVAILABLE', 'Student content is temporarily unavailable.');
  const authUser = await authenticateFirebaseRequest(ctx.request, {
    projectId: ctx.projectId,
    environment: ctx.env.ENVIRONMENT,
    jwksFetcher: ctx.jwksFetcher,
    tokenVerifier: ctx.tokenVerifier,
    nowMs: ctx.nowMs
  });
  const sessionId = ctx.request.headers.get('x-session-id') || '';
  await validateAndTouchSessionD1(db, {
    sessionId,
    uid: authUser.uid,
    nowIso: new Date(ctx.nowMs).toISOString()
  });
  if (isOwnerUser(authUser, ctx.env)) return null;
  const userClient = ctx.firestoreClient.withToken(authUser.idToken);
  const { access } = await resolveUserPackageAccessKeyless(
    db,
    userClient,
    authUser,
    ctx.env,
    ctx.nowMs
  );
  return access;
}

async function parseBody(request: Request, maxBytes = 1_048_576): Promise<Record<string, unknown>> {
  const len = Number(request.headers.get('content-length') || '0');
  if (Number.isFinite(len) && len > maxBytes) {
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
    throw new WorkerHttpError(400, 'INVALID_JSON', 'Invalid JSON body.');
  }
}

function rowToWrittenQuestion(r: Record<string, unknown>): WrittenQuestion {
  return {
    id: String(r.id),
    subjectId: String(r.subject_id) as CanonicalSubjectId,
    contentCategory: String(r.content_category || 'question_answer') as ContentCategoryKey,
    ...(r.chapter_id ? { chapterId: String(r.chapter_id) } : {}),
    ...(r.topic_id ? { topicId: String(r.topic_id) } : {}),
    titleBn: String(r.title_bn),
    titleEn: String(r.title_en),
    promptBn: String(r.prompt_bn),
    promptEn: String(r.prompt_en),
    modelAnswerBn: String(r.model_answer_bn),
    modelAnswerEn: String(r.model_answer_en),
    statutoryReference: String(r.statutory_reference || ''),
    maxMarks: Number(r.max_marks || 15),
    published: Number(r.published) === 1,
    isDeleted: Number(r.is_deleted || 0) === 1,
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    deletedBy: r.deleted_by ? String(r.deleted_by) : null,
    createdBy: r.created_by ? String(r.created_by) : undefined,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at)
  };
}

function rowToWrittenSubmission(r: Record<string, unknown>): WrittenSubmission {
  return {
    id: String(r.id),
    writtenQuestionId: String(r.written_question_id),
    userId: String(r.user_id),
    studentName: String(r.student_name),
    studentEmail: r.student_email ? String(r.student_email) : '',
    answerText: String(r.answer_text),
    wordCount: Number(r.word_count || 0),
    status: String(r.status || 'submitted') as WrittenSubmission['status'],
    awardedMarks: r.awarded_marks !== null && r.awarded_marks !== undefined ? Number(r.awarded_marks) : null,
    adminFeedback: r.admin_feedback !== null && r.admin_feedback !== undefined ? String(r.admin_feedback) : null,
    reviewedBy: r.reviewed_by ? String(r.reviewed_by) : null,
    reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
    submittedAt: String(r.submitted_at),
    updatedAt: String(r.updated_at)
  };
}

function rowToVivaQuestion(r: Record<string, unknown>): VivaQuestion {
  return {
    id: String(r.id),
    subjectId: String(r.subject_id) as CanonicalSubjectId,
    contentCategory: String(r.content_category || 'question_answer') as ContentCategoryKey,
    ...(r.chapter_id ? { chapterId: String(r.chapter_id) } : {}),
    ...(r.topic_id ? { topicId: String(r.topic_id) } : {}),
    relatedWrittenId: r.related_written_id ? String(r.related_written_id) : null,
    questionBn: String(r.question_bn),
    questionEn: String(r.question_en),
    modelAnswerBn: String(r.model_answer_bn),
    modelAnswerEn: String(r.model_answer_en),
    statutoryReference: String(r.statutory_reference || ''),
    examinerTipBn: String(r.examiner_tip_bn || ''),
    examinerTipEn: String(r.examiner_tip_en || ''),
    published: Number(r.published) === 1,
    isDeleted: Number(r.is_deleted || 0) === 1,
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    deletedBy: r.deleted_by ? String(r.deleted_by) : null,
    createdBy: r.created_by ? String(r.created_by) : undefined,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at)
  };
}

export async function listWrittenQuestionsD1(db: D1Database): Promise<WrittenQuestion[]> {
  await ensureWrittenVivaTablesD1(db);
  const res = await db
    .prepare(`SELECT * FROM edge_written_questions ORDER BY updated_at DESC`)
    .all<Record<string, unknown>>();
  return res.results.map(rowToWrittenQuestion);
}

export async function upsertWrittenQuestionD1(db: D1Database, q: WrittenQuestion): Promise<void> {
  await ensureWrittenVivaTablesD1(db);
  await db
    .prepare(
      `INSERT INTO edge_written_questions (
         id, subject_id, content_category, chapter_id, topic_id, title_bn, title_en, prompt_bn, prompt_en,
         model_answer_bn, model_answer_en, statutory_reference, max_marks, published,
         is_deleted, deleted_at, deleted_by, created_by, created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)
       ON CONFLICT(id) DO UPDATE SET
         subject_id = excluded.subject_id,
         content_category = excluded.content_category,
         chapter_id = excluded.chapter_id,
         topic_id = excluded.topic_id,
         title_bn = excluded.title_bn,
         title_en = excluded.title_en,
         prompt_bn = excluded.prompt_bn,
         prompt_en = excluded.prompt_en,
         model_answer_bn = excluded.model_answer_bn,
         model_answer_en = excluded.model_answer_en,
         statutory_reference = excluded.statutory_reference,
         max_marks = excluded.max_marks,
         published = excluded.published,
         is_deleted = excluded.is_deleted,
         deleted_at = excluded.deleted_at,
         deleted_by = excluded.deleted_by,
         updated_at = excluded.updated_at`
    )
    .bind(
      q.id,
      q.subjectId,
      q.contentCategory,
      q.chapterId || null,
      q.topicId || null,
      q.titleBn,
      q.titleEn,
      q.promptBn,
      q.promptEn,
      q.modelAnswerBn,
      q.modelAnswerEn,
      q.statutoryReference || '',
      q.maxMarks,
      q.published ? 1 : 0,
      q.isDeleted ? 1 : 0,
      q.deletedAt || null,
      q.deletedBy || null,
      q.createdBy || '',
      q.createdAt,
      q.updatedAt
    )
    .run();
}

export async function listVivaQuestionsD1(db: D1Database): Promise<VivaQuestion[]> {
  await ensureWrittenVivaTablesD1(db);
  const res = await db
    .prepare(`SELECT * FROM edge_viva_questions ORDER BY updated_at DESC`)
    .all<Record<string, unknown>>();
  return res.results.map(rowToVivaQuestion);
}

export async function upsertVivaQuestionD1(db: D1Database, v: VivaQuestion): Promise<void> {
  await ensureWrittenVivaTablesD1(db);
  await db
    .prepare(
      `INSERT INTO edge_viva_questions (
         id, subject_id, content_category, chapter_id, topic_id, related_written_id,
         question_bn, question_en, model_answer_bn, model_answer_en, statutory_reference,
         examiner_tip_bn, examiner_tip_en, published, is_deleted, deleted_at, deleted_by,
         created_by, created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)
       ON CONFLICT(id) DO UPDATE SET
         subject_id = excluded.subject_id,
         content_category = excluded.content_category,
         chapter_id = excluded.chapter_id,
         topic_id = excluded.topic_id,
         related_written_id = excluded.related_written_id,
         question_bn = excluded.question_bn,
         question_en = excluded.question_en,
         model_answer_bn = excluded.model_answer_bn,
         model_answer_en = excluded.model_answer_en,
         statutory_reference = excluded.statutory_reference,
         examiner_tip_bn = excluded.examiner_tip_bn,
         examiner_tip_en = excluded.examiner_tip_en,
         published = excluded.published,
         is_deleted = excluded.is_deleted,
         deleted_at = excluded.deleted_at,
         deleted_by = excluded.deleted_by,
         updated_at = excluded.updated_at`
    )
    .bind(
      v.id,
      v.subjectId,
      v.contentCategory,
      v.chapterId || null,
      v.topicId || null,
      v.relatedWrittenId || null,
      v.questionBn,
      v.questionEn,
      v.modelAnswerBn,
      v.modelAnswerEn,
      v.statutoryReference || '',
      v.examinerTipBn || '',
      v.examinerTipEn || '',
      v.published ? 1 : 0,
      v.isDeleted ? 1 : 0,
      v.deletedAt || null,
      v.deletedBy || null,
      v.createdBy || '',
      v.createdAt,
      v.updatedAt
    )
    .run();
}

export async function recordContentTrashAuditD1(db: D1Database, entry: ContentTrashAuditEntry): Promise<void> {
  await ensureWrittenVivaTablesD1(db);
  await db
    .prepare(
      `INSERT INTO edge_content_trash_audit (
         id, entity_type, entity_id, subject_id, content_category, title_preview, action, actor_uid, actor_email, reason, timestamp
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`
    )
    .bind(
      entry.id,
      entry.entityType,
      entry.entityId,
      entry.subjectId || null,
      entry.contentCategory || null,
      entry.titlePreview,
      entry.action,
      entry.actorUid,
      entry.actorEmail || '',
      entry.reason || null,
      entry.timestamp
    )
    .run();
}

export async function handleWrittenAndVivaRoutes(
  ctx: WrittenVivaWorkerContext
): Promise<WrittenVivaWorkerResult | null> {
  const { request, url, pathname, method, env, projectId, nowMs, firestoreClient } = ctx;
  const db = env.DB;
  if (!db) return null;

  const isWrittenOrVivaPath =
    pathname === '/api/written/questions' ||
    pathname === '/api/written/submissions/my' ||
    pathname === '/api/written/submissions' ||
    pathname === '/api/viva/questions' ||
    pathname === '/api/viva/favourites' ||
    pathname.startsWith('/api/viva/favourites/') ||
    pathname === '/api/admin/written/questions' ||
    pathname.startsWith('/api/admin/written/questions/') ||
    pathname === '/api/admin/written/submissions' ||
    (pathname.startsWith('/api/admin/written/submissions/') && pathname.endsWith('/review')) ||
    pathname === '/api/admin/viva/questions' ||
    pathname.startsWith('/api/admin/viva/questions/');

  if (!isWrittenOrVivaPath) return null;

  // -------------------------------------------------------
  // STUDENT / PUBLIC WRITTEN QUESTIONS (PUBLISHED ONLY, NON-DELETED)
  // -------------------------------------------------------
  if (pathname === '/api/written/questions' && method === 'GET') {
    const subjectId = (url.searchParams.get('subjectId') || '').trim();
    const contentCategory = (url.searchParams.get('contentCategory') || '').trim();
    const search = (url.searchParams.get('search') || '').trim().toLowerCase();

    if (subjectId && subjectId !== 'all' && !isCanonicalLawSubjectId(subjectId)) {
      return { status: 400, payload: { error: 'INVALID_SUBJECT_ID', message: 'Invalid subjectId.' } };
    }
    if (contentCategory && contentCategory !== 'all' && !isContentCategoryKey(contentCategory)) {
      return { status: 400, payload: { error: 'INVALID_CATEGORY', message: 'Invalid contentCategory.' } };
    }

    const optionalAccess = await resolveRequiredWrittenVivaAccess(ctx);
    if (optionalAccess?.accessLevel === 'free' && subjectId && subjectId !== 'all' && !isSubjectAccessible(optionalAccess, subjectId)) {
      return {
        status: 403,
        payload: {
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(subjectId, 'bn', true)
        }
      };
    }

    let items = (await listWrittenQuestionsD1(db)).filter(q => q.published && !q.isDeleted);
    if (optionalAccess?.accessLevel === 'free') {
      items = items.filter(q => isSubjectAccessible(optionalAccess, q.subjectId));
    }
    if (subjectId && subjectId !== 'all') {
      items = items.filter(q => q.subjectId === subjectId);
    }
    if (contentCategory && contentCategory !== 'all') {
      items = items.filter(q => q.contentCategory === contentCategory);
    }
    if (search) {
      items = items.filter(
        q =>
          q.titleBn.toLowerCase().includes(search) ||
          q.titleEn.toLowerCase().includes(search) ||
          q.promptBn.toLowerCase().includes(search) ||
          (q.statutoryReference || '').toLowerCase().includes(search)
      );
    }
    return { status: 200, payload: { items } };
  }

  // -------------------------------------------------------
  // STUDENT WRITTEN SUBMISSIONS
  // -------------------------------------------------------
  if (pathname === '/api/written/submissions/my' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    const sessionHeader = request.headers.get('x-session-id') || '';
    if (sessionHeader.trim()) {
      await validateAndTouchSessionD1(db, {
        sessionId: sessionHeader,
        uid: authUser.uid,
        nowIso: new Date(nowMs).toISOString()
      });
    }
    await ensureWrittenVivaTablesD1(db);
    const res = await db
      .prepare(`SELECT * FROM edge_written_submissions WHERE user_id = ?1 ORDER BY updated_at DESC`)
      .bind(authUser.uid)
      .all<Record<string, unknown>>();
    return { status: 200, payload: { submissions: res.results.map(rowToWrittenSubmission) } };
  }

  if (pathname === '/api/written/submissions' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    const sessionHeader = request.headers.get('x-session-id') || '';
    if (sessionHeader.trim()) {
      await validateAndTouchSessionD1(db, {
        sessionId: sessionHeader,
        uid: authUser.uid,
        nowIso: new Date(nowMs).toISOString()
      });
    }
    const body = await parseBody(request);
    const writtenQuestionId = String(body.writtenQuestionId || '').trim();
    const answerText = String(body.answerText || '').trim().slice(0, 20000);
    const rawStatus = String(body.status || 'submitted').trim();
    const nextStatus: WrittenSubmission['status'] = rawStatus === 'draft' ? 'draft' : 'submitted';

    if (!writtenQuestionId || !answerText) {
      return {
        status: 400,
        payload: { error: 'INVALID_SUBMISSION', message: 'writtenQuestionId and answerText are required.' }
      };
    }

    const question = (await listWrittenQuestionsD1(db)).find(
      q => q.id === writtenQuestionId && q.published && !q.isDeleted
    );
    if (!question) {
      return { status: 404, payload: { error: 'WRITTEN_QUESTION_NOT_FOUND', message: 'Written question not found.' } };
    }

    const userClient = firestoreClient.withToken(authUser.idToken);
    if (!isOwnerUser(authUser, env)) {
      const { access } = await resolveUserPackageAccessKeyless(db, userClient, authUser, env, nowMs);
      if (access.accessLevel === 'free' && !isSubjectAccessible(access, question.subjectId)) {
        return {
          status: 403,
          payload: {
            error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
            message: getSubjectAccessDenialMessage(question.subjectId, 'bn', true)
          }
        };
      }
    }

    const nowIso = new Date(nowMs).toISOString();
    const subId = `wsub_${authUser.uid}_${writtenQuestionId}`;
    const existingRes = await db
      .prepare(`SELECT * FROM edge_written_submissions WHERE id = ?1 LIMIT 1`)
      .bind(subId)
      .first<Record<string, unknown>>();
    const wordCount = answerText.split(/\s+/).filter(Boolean).length;

    const submission: WrittenSubmission = {
      id: subId,
      writtenQuestionId,
      userId: authUser.uid,
      studentName: authUser.name || authUser.email?.split('@')[0] || 'Student',
      studentEmail: authUser.email || '',
      answerText,
      wordCount,
      status: nextStatus,
      awardedMarks:
        existingRes && existingRes.awarded_marks !== null && existingRes.awarded_marks !== undefined
          ? Number(existingRes.awarded_marks)
          : null,
      adminFeedback: existingRes?.admin_feedback ? String(existingRes.admin_feedback) : null,
      reviewedBy: existingRes?.reviewed_by ? String(existingRes.reviewed_by) : null,
      reviewedAt: existingRes?.reviewed_at ? String(existingRes.reviewed_at) : null,
      submittedAt: existingRes?.submitted_at ? String(existingRes.submitted_at) : nowIso,
      updatedAt: nowIso
    };

    await db
      .prepare(
        `INSERT INTO edge_written_submissions (
           id, written_question_id, user_id, student_name, student_email, answer_text, word_count,
           status, awarded_marks, admin_feedback, reviewed_by, reviewed_at, submitted_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
         ON CONFLICT(id) DO UPDATE SET
           student_name = excluded.student_name,
           answer_text = excluded.answer_text,
           word_count = excluded.word_count,
           status = excluded.status,
           updated_at = excluded.updated_at`
      )
      .bind(
        submission.id,
        submission.writtenQuestionId,
        submission.userId,
        submission.studentName,
        submission.studentEmail || '',
        submission.answerText,
        submission.wordCount,
        submission.status,
        submission.awardedMarks ?? null,
        submission.adminFeedback ?? null,
        submission.reviewedBy ?? null,
        submission.reviewedAt ?? null,
        submission.submittedAt,
        submission.updatedAt
      )
      .run();

    await userClient
      .setDocument('writtenSubmissions', submission.id, submission as unknown as Record<string, unknown>)
      .catch(() => undefined);

    return { status: 200, payload: { success: true, submission } };
  }

  // -------------------------------------------------------
  // STRICTLY READ-ONLY VIVA MODE PUBLIC/STUDENT READ & FAVOURITES
  // (ZERO audio/recording/submission endpoints)
  // -------------------------------------------------------
  if (pathname === '/api/viva/questions' && method === 'GET') {
    const subjectId = (url.searchParams.get('subjectId') || '').trim();
    const contentCategory = (url.searchParams.get('contentCategory') || '').trim();
    const topicId = (url.searchParams.get('topicId') || '').trim();
    const search = (url.searchParams.get('search') || '').trim().toLowerCase();

    if (subjectId && subjectId !== 'all' && !isCanonicalLawSubjectId(subjectId)) {
      return { status: 400, payload: { error: 'INVALID_SUBJECT_ID', message: 'Invalid subjectId.' } };
    }
    if (contentCategory && contentCategory !== 'all' && !isContentCategoryKey(contentCategory)) {
      return { status: 400, payload: { error: 'INVALID_CATEGORY', message: 'Invalid contentCategory.' } };
    }

    const optionalAccess = await resolveRequiredWrittenVivaAccess(ctx);
    if (optionalAccess?.accessLevel === 'free' && subjectId && subjectId !== 'all' && !isSubjectAccessible(optionalAccess, subjectId)) {
      return {
        status: 403,
        payload: {
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(subjectId, 'bn', true)
        }
      };
    }

    let items = (await listVivaQuestionsD1(db)).filter(v => v.published && !v.isDeleted);
    if (optionalAccess?.accessLevel === 'free') {
      items = items.filter(v => isSubjectAccessible(optionalAccess, v.subjectId));
    }
    if (subjectId && subjectId !== 'all') {
      items = items.filter(v => v.subjectId === subjectId);
    }
    if (contentCategory && contentCategory !== 'all') {
      items = items.filter(v => v.contentCategory === contentCategory);
    }

    const topics = Array.from(
      new Set(items.map(v => (v.topicId || '').trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));

    if (topicId && topicId !== 'all') {
      items = items.filter(v => (v.topicId || '').trim() === topicId);
    }
    if (search) {
      items = items.filter(
        v =>
          v.questionBn.toLowerCase().includes(search) ||
          v.questionEn.toLowerCase().includes(search) ||
          v.modelAnswerBn.toLowerCase().includes(search) ||
          (v.statutoryReference || '').toLowerCase().includes(search) ||
          (v.topicId || '').toLowerCase().includes(search)
      );
    }
    return { status: 200, payload: { items, topics, readOnly: true } };
  }

  if (pathname === '/api/viva/favourites' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    await validateAndTouchSessionD1(db, {
      sessionId: request.headers.get('x-session-id') || '',
      uid: authUser.uid,
      nowIso: new Date(nowMs).toISOString()
    });
    const userClient = firestoreClient.withToken(authUser.idToken);
    const { access } = await resolveUserPackageAccessKeyless(db, userClient, authUser, env, nowMs);
    if (!hasPackageCapability(access, 'favourites')) {
      return {
        status: 403,
        payload: {
          error: 'SUBSCRIPTION_REQUIRED',
          message: 'Active student account is required for Viva favourites.'
        }
      };
    }

    const subjectId = (url.searchParams.get('subjectId') || '').trim();
    if (subjectId && subjectId !== 'all' && !isCanonicalLawSubjectId(subjectId)) {
      return { status: 400, payload: { error: 'INVALID_SUBJECT_ID', message: 'Invalid subjectId.' } };
    }
    if (access.accessLevel === 'free' && subjectId && subjectId !== 'all' && !isSubjectAccessible(access, subjectId)) {
      return {
        status: 403,
        payload: {
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(subjectId, 'bn', true)
        }
      };
    }

    await ensureWrittenVivaTablesD1(db);
    const favRows = await db
      .prepare(
        `SELECT viva_question_id, subject_id, created_at
         FROM edge_viva_favourites
         WHERE user_id = ?1
         ORDER BY created_at DESC`
      )
      .bind(authUser.uid)
      .all<Record<string, unknown>>();

    const vivaMap = new Map(
      (await listVivaQuestionsD1(db))
        .filter(v => v.published && !v.isDeleted)
        .map(v => [v.id, v])
    );

    const favourites: VivaFavouriteRecord[] = [];
    for (const row of favRows.results) {
      const qid = String(row.viva_question_id);
      const q = vivaMap.get(qid);
      if (!q) continue;
      const effSubject = q.subjectId;
      if (subjectId && subjectId !== 'all' && effSubject !== subjectId) continue;
      if (access.accessLevel === 'free' && !isSubjectAccessible(access, effSubject)) continue;
      favourites.push({
        vivaQuestionId: qid,
        subjectId: effSubject,
        createdAt: String(row.created_at),
        question: q
      });
    }

    return { status: 200, payload: { favourites, readOnly: true } };
  }

  if (pathname === '/api/viva/favourites' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    await validateAndTouchSessionD1(db, {
      sessionId: request.headers.get('x-session-id') || '',
      uid: authUser.uid,
      nowIso: new Date(nowMs).toISOString()
    });
    const userClient = firestoreClient.withToken(authUser.idToken);
    const { access } = await resolveUserPackageAccessKeyless(db, userClient, authUser, env, nowMs);
    if (!hasPackageCapability(access, 'favourites')) {
      return {
        status: 403,
        payload: {
          error: 'SUBSCRIPTION_REQUIRED',
          message: 'Active student account is required for Viva favourites.'
        }
      };
    }

    const body = await parseBody(request);
    const vivaQuestionId = String(body.vivaQuestionId || '').trim();
    if (!vivaQuestionId) {
      return {
        status: 400,
        payload: { error: 'INVALID_VIVA_ID', message: 'vivaQuestionId is required.' }
      };
    }

    const item = (await listVivaQuestionsD1(db)).find(
      v => v.id === vivaQuestionId && v.published && !v.isDeleted
    );
    if (!item) {
      return { status: 404, payload: { error: 'VIVA_QUESTION_NOT_FOUND', message: 'Viva question not found.' } };
    }
    if (!isSubjectAccessible(access, item.subjectId)) {
      return {
        status: 403,
        payload: {
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(item.subjectId, 'bn', access.accessLevel === 'free')
        }
      };
    }

    const nowIso = new Date(nowMs).toISOString();
    await ensureWrittenVivaTablesD1(db);
    await db
      .prepare(
        `INSERT OR REPLACE INTO edge_viva_favourites (user_id, viva_question_id, subject_id, created_at)
         VALUES (?1, ?2, ?3, ?4)`
      )
      .bind(authUser.uid, item.id, item.subjectId, nowIso)
      .run();

    await userClient
      .setDocument('vivaFavourites', `${authUser.uid}_${item.id}`, {
        userId: authUser.uid,
        vivaQuestionId: item.id,
        subjectId: item.subjectId,
        createdAt: nowIso
      })
      .catch(() => undefined);

    return {
      status: 200,
      payload: {
        success: true,
        favourite: {
          vivaQuestionId: item.id,
          subjectId: item.subjectId,
          createdAt: nowIso,
          question: item
        },
        readOnly: true
      }
    };
  }

  if (pathname.startsWith('/api/viva/favourites/') && method === 'DELETE') {
    const authUser = await authenticateFirebaseRequest(request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    await validateAndTouchSessionD1(db, {
      sessionId: request.headers.get('x-session-id') || '',
      uid: authUser.uid,
      nowIso: new Date(nowMs).toISOString()
    });
    const userClient = firestoreClient.withToken(authUser.idToken);
    const { access } = await resolveUserPackageAccessKeyless(db, userClient, authUser, env, nowMs);
    if (!hasPackageCapability(access, 'favourites')) {
      return {
        status: 403,
        payload: {
          error: 'SUBSCRIPTION_REQUIRED',
          message: 'Active student account is required for Viva favourites.'
        }
      };
    }

    const vivaQuestionId = decodeURIComponent(
      pathname.slice('/api/viva/favourites/'.length)
    ).trim();
    if (!vivaQuestionId) {
      return {
        status: 400,
        payload: { error: 'INVALID_VIVA_ID', message: 'vivaQuestionId is required.' }
      };
    }

    await ensureWrittenVivaTablesD1(db);
    await db
      .prepare(`DELETE FROM edge_viva_favourites WHERE user_id = ?1 AND viva_question_id = ?2`)
      .bind(authUser.uid, vivaQuestionId)
      .run();

    await userClient
      .deleteDocument('vivaFavourites', `${authUser.uid}_${vivaQuestionId}`)
      .catch(() => undefined);

    return { status: 200, payload: { success: true, deleted: true, vivaQuestionId } };
  }

  // -------------------------------------------------------
  // OWNER ADMIN ROUTES BELOW
  // -------------------------------------------------------
  const authUser = await authenticateFirebaseRequest(request, {
    projectId,
    environment: env.ENVIRONMENT,
    jwksFetcher: ctx.jwksFetcher,
    tokenVerifier: ctx.tokenVerifier,
    nowMs
  });
  assertOwnerAdmin(authUser, env);
  const ownerClient = firestoreClient.withToken(authUser.idToken);

  if (pathname === '/api/admin/written/questions' && method === 'GET') {
    const subjectId = (url.searchParams.get('subjectId') || '').trim();
    const contentCategory = (url.searchParams.get('contentCategory') || '').trim();
    const includeDeleted = url.searchParams.get('includeDeleted') === '1';

    let items = await listWrittenQuestionsD1(db);
    if (!includeDeleted) items = items.filter(q => !q.isDeleted);
    if (subjectId && subjectId !== 'all') items = items.filter(q => q.subjectId === subjectId);
    if (contentCategory && contentCategory !== 'all') items = items.filter(q => q.contentCategory === contentCategory);
    return { status: 200, payload: { items } };
  }

  if (pathname === '/api/admin/written/questions' && method === 'POST') {
    const body = await parseBody(request);
    const subjectId = String(body.subjectId || 'sub_cpc').trim();
    const contentCategory = String(body.contentCategory || 'question_answer').trim();
    const titleBn = String(body.titleBn || body.titleEn || '').trim().slice(0, 240);
    const promptBn = String(body.promptBn || body.promptEn || titleBn).trim();
    const modelAnswerBn = String(body.modelAnswerBn || body.modelAnswerEn || '').trim();

    if (!isCanonicalLawSubjectId(subjectId) || !isContentCategoryKey(contentCategory) || !titleBn || !modelAnswerBn) {
      return {
        status: 400,
        payload: {
          error: 'INVALID_WRITTEN_QUESTION',
          message: 'Valid subjectId, contentCategory, titleBn, and modelAnswerBn are required.'
        }
      };
    }

    const nowIso = new Date(nowMs).toISOString();
    const id =
      typeof body.id === 'string' && body.id.trim()
        ? body.id.trim().slice(0, 128)
        : `wq_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const existing = (await listWrittenQuestionsD1(db)).find(q => q.id === id);

    const question: WrittenQuestion = {
      id,
      subjectId,
      contentCategory,
      chapterId: typeof body.chapterId === 'string' && body.chapterId.trim() ? body.chapterId.trim() : undefined,
      topicId: typeof body.topicId === 'string' && body.topicId.trim() ? body.topicId.trim() : undefined,
      titleBn,
      titleEn: String(body.titleEn || titleBn).trim().slice(0, 240),
      promptBn,
      promptEn: String(body.promptEn || promptBn).trim(),
      modelAnswerBn,
      modelAnswerEn: String(body.modelAnswerEn || modelAnswerBn).trim(),
      statutoryReference: typeof body.statutoryReference === 'string' ? body.statutoryReference.trim() : '',
      maxMarks: Math.max(1, Math.min(100, Number(body.maxMarks || 15))),
      published: body.published !== false,
      isDeleted: false,
      deletedAt: null,
      deletedBy: null,
      createdBy: existing?.createdBy || authUser.email || authUser.uid,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso
    };

    await upsertWrittenQuestionD1(db, question);
    await ownerClient
      .setDocument('writtenQuestions', question.id, question as unknown as Record<string, unknown>)
      .catch(() => undefined);

    return { status: 200, payload: { success: true, item: question } };
  }

  if (pathname.startsWith('/api/admin/written/questions/') && method === 'DELETE') {
    const id = decodeURIComponent(pathname.slice('/api/admin/written/questions/'.length));
    const permanent = url.searchParams.get('permanent') === 'true';
    const existing = (await listWrittenQuestionsD1(db)).find(q => q.id === id);
    if (!existing) {
      return { status: 404, payload: { error: 'NOT_FOUND', message: 'Written question not found.' } };
    }
    const nowIso = new Date(nowMs).toISOString();
    if (permanent) {
      await db.prepare(`DELETE FROM edge_written_questions WHERE id = ?1`).bind(id).run();
      await ownerClient.deleteDocument('writtenQuestions', id).catch(() => undefined);
    } else {
      const softDeleted: WrittenQuestion = {
        ...existing,
        isDeleted: true,
        deletedAt: nowIso,
        deletedBy: authUser.uid,
        updatedAt: nowIso
      };
      await upsertWrittenQuestionD1(db, softDeleted);
      await ownerClient
        .setDocument('writtenQuestions', softDeleted.id, softDeleted as unknown as Record<string, unknown>)
        .catch(() => undefined);
    }
    const audit: ContentTrashAuditEntry = {
      id: `tr_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      entityType: 'written_question',
      entityId: existing.id,
      subjectId: existing.subjectId,
      contentCategory: existing.contentCategory,
      titlePreview: existing.titleBn.slice(0, 120),
      action: permanent ? 'PERMANENT_DELETE' : 'SOFT_DELETE',
      actorUid: authUser.uid,
      actorEmail: authUser.email || '',
      timestamp: nowIso
    };
    await recordContentTrashAuditD1(db, audit);
    await ownerClient.setDocument('contentTrashAudit', audit.id, audit as unknown as Record<string, unknown>).catch(() => undefined);
    return { status: 200, payload: { success: true, deleted: true, softDeleted: !permanent } };
  }

  if (pathname === '/api/admin/written/submissions' && method === 'GET') {
    await ensureWrittenVivaTablesD1(db);
    const statusFilter = (url.searchParams.get('status') || '').trim();
    const writtenQuestionId = (url.searchParams.get('writtenQuestionId') || '').trim();
    const res = await db
      .prepare(`SELECT * FROM edge_written_submissions ORDER BY updated_at DESC`)
      .all<Record<string, unknown>>();
    let submissions = res.results.map(rowToWrittenSubmission);
    if (statusFilter && statusFilter !== 'all') {
      submissions = submissions.filter(s => s.status === statusFilter);
    }
    if (writtenQuestionId) {
      submissions = submissions.filter(s => s.writtenQuestionId === writtenQuestionId);
    }
    return { status: 200, payload: { submissions } };
  }

  if (pathname.startsWith('/api/admin/written/submissions/') && pathname.endsWith('/review') && method === 'POST') {
    const id = decodeURIComponent(
      pathname.slice('/api/admin/written/submissions/'.length, -'/review'.length)
    );
    await ensureWrittenVivaTablesD1(db);
    const existingRow = await db
      .prepare(`SELECT * FROM edge_written_submissions WHERE id = ?1 LIMIT 1`)
      .bind(id)
      .first<Record<string, unknown>>();
    if (!existingRow) {
      return { status: 404, payload: { error: 'NOT_FOUND', message: 'Submission not found.' } };
    }
    const body = await parseBody(request);
    const awardedMarks =
      body.awardedMarks !== undefined && body.awardedMarks !== null
        ? Math.max(0, Number(body.awardedMarks))
        : null;
    const adminFeedback = typeof body.adminFeedback === 'string' ? body.adminFeedback.trim().slice(0, 4000) : '';
    const nowIso = new Date(nowMs).toISOString();

    await db
      .prepare(
        `UPDATE edge_written_submissions
         SET status = 'reviewed', awarded_marks = ?1, admin_feedback = ?2, reviewed_by = ?3, reviewed_at = ?4, updated_at = ?4
         WHERE id = ?5`
      )
      .bind(awardedMarks, adminFeedback, authUser.email || authUser.uid, nowIso, id)
      .run();

    const updatedRow = await db
      .prepare(`SELECT * FROM edge_written_submissions WHERE id = ?1 LIMIT 1`)
      .bind(id)
      .first<Record<string, unknown>>();
    const submission = rowToWrittenSubmission(updatedRow!);
    await ownerClient
      .setDocument('writtenSubmissions', submission.id, submission as unknown as Record<string, unknown>)
      .catch(() => undefined);
    return { status: 200, payload: { success: true, submission } };
  }

  if (pathname === '/api/admin/viva/questions' && method === 'GET') {
    const subjectId = (url.searchParams.get('subjectId') || '').trim();
    const contentCategory = (url.searchParams.get('contentCategory') || '').trim();
    const includeDeleted = url.searchParams.get('includeDeleted') === '1';

    let items = await listVivaQuestionsD1(db);
    if (!includeDeleted) items = items.filter(v => !v.isDeleted);
    if (subjectId && subjectId !== 'all') items = items.filter(v => v.subjectId === subjectId);
    if (contentCategory && contentCategory !== 'all') items = items.filter(v => v.contentCategory === contentCategory);
    return { status: 200, payload: { items, readOnly: true } };
  }

  if (pathname === '/api/admin/viva/questions' && method === 'POST') {
    const body = await parseBody(request);
    const subjectId = String(body.subjectId || 'sub_cpc').trim();
    const contentCategory = String(body.contentCategory || 'question_answer').trim();
    const questionBn = String(body.questionBn || body.questionEn || '').trim();
    const modelAnswerBn = String(body.modelAnswerBn || body.modelAnswerEn || '').trim();

    if (!isCanonicalLawSubjectId(subjectId) || !isContentCategoryKey(contentCategory) || !questionBn || !modelAnswerBn) {
      return {
        status: 400,
        payload: {
          error: 'INVALID_VIVA_QUESTION',
          message: 'Valid subjectId, contentCategory, questionBn, and modelAnswerBn are required.'
        }
      };
    }

    const nowIso = new Date(nowMs).toISOString();
    const id =
      typeof body.id === 'string' && body.id.trim()
        ? body.id.trim().slice(0, 128)
        : `vq_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const existing = (await listVivaQuestionsD1(db)).find(v => v.id === id);

    const viva: VivaQuestion = {
      id,
      subjectId,
      contentCategory,
      chapterId: typeof body.chapterId === 'string' && body.chapterId.trim() ? body.chapterId.trim() : undefined,
      topicId: typeof body.topicId === 'string' && body.topicId.trim() ? body.topicId.trim() : undefined,
      relatedWrittenId:
        typeof body.relatedWrittenId === 'string' && body.relatedWrittenId.trim()
          ? body.relatedWrittenId.trim()
          : null,
      questionBn,
      questionEn: String(body.questionEn || questionBn).trim(),
      modelAnswerBn,
      modelAnswerEn: String(body.modelAnswerEn || modelAnswerBn).trim(),
      statutoryReference: typeof body.statutoryReference === 'string' ? body.statutoryReference.trim() : '',
      examinerTipBn: typeof body.examinerTipBn === 'string' ? body.examinerTipBn.trim() : '',
      examinerTipEn: typeof body.examinerTipEn === 'string' ? body.examinerTipEn.trim() : '',
      published: body.published !== false,
      isDeleted: false,
      deletedAt: null,
      deletedBy: null,
      createdBy: existing?.createdBy || authUser.email || authUser.uid,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso
    };

    await upsertVivaQuestionD1(db, viva);
    await ownerClient
      .setDocument('vivaQuestions', viva.id, viva as unknown as Record<string, unknown>)
      .catch(() => undefined);

    return { status: 200, payload: { success: true, item: viva } };
  }

  if (pathname.startsWith('/api/admin/viva/questions/') && method === 'DELETE') {
    const id = decodeURIComponent(pathname.slice('/api/admin/viva/questions/'.length));
    const permanent = url.searchParams.get('permanent') === 'true';
    const existing = (await listVivaQuestionsD1(db)).find(v => v.id === id);
    if (!existing) {
      return { status: 404, payload: { error: 'NOT_FOUND', message: 'Viva question not found.' } };
    }
    const nowIso = new Date(nowMs).toISOString();
    if (permanent) {
      await db.prepare(`DELETE FROM edge_viva_questions WHERE id = ?1`).bind(id).run();
      await ownerClient.deleteDocument('vivaQuestions', id).catch(() => undefined);
    } else {
      const softDeleted: VivaQuestion = {
        ...existing,
        isDeleted: true,
        deletedAt: nowIso,
        deletedBy: authUser.uid,
        updatedAt: nowIso
      };
      await upsertVivaQuestionD1(db, softDeleted);
      await ownerClient
        .setDocument('vivaQuestions', softDeleted.id, softDeleted as unknown as Record<string, unknown>)
        .catch(() => undefined);
    }
    const audit: ContentTrashAuditEntry = {
      id: `tr_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      entityType: 'viva_question',
      entityId: existing.id,
      subjectId: existing.subjectId,
      contentCategory: existing.contentCategory,
      titlePreview: existing.questionBn.slice(0, 120),
      action: permanent ? 'PERMANENT_DELETE' : 'SOFT_DELETE',
      actorUid: authUser.uid,
      actorEmail: authUser.email || '',
      timestamp: nowIso
    };
    await recordContentTrashAuditD1(db, audit);
    await ownerClient.setDocument('contentTrashAudit', audit.id, audit as unknown as Record<string, unknown>).catch(() => undefined);
    return { status: 200, payload: { success: true, deleted: true, softDeleted: !permanent } };
  }

  return null;
}
