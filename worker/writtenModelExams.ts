import { isCanonicalLawSubjectId } from '../src/data/contentSections.ts';
import { isSubjectAccessible } from '../src/utils/packageAccess.ts';
import { resolveUserPackageAccessKeyless, validateAndTouchSessionD1 } from './d1Store.ts';
import {
  authenticateFirebaseRequest,
  assertOwnerAdmin,
  isOwnerUser,
  type JwksFetcher
} from './firebaseAuth.ts';
import type { FirestoreRestClient } from './firestoreRest.ts';
import { WorkerHttpError, type D1Database, type DecodedAuthUser, type WorkerEnv } from './types.ts';

type ExamQuestion = {
  id: string;
  subjectId: string;
  titleBn: string;
  promptBn: string;
  statutoryReference: string;
  maxMarks: number;
  modelAnswerBn: string;
};

type ExamStatus = 'draft' | 'live' | 'closed';
type AttemptStatus = 'in_progress' | 'whatsapp_opened' | 'received' | 'graded';

export interface WrittenModelExamContext {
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

export interface WrittenModelExamResult {
  status: number;
  payload: unknown;
  headers?: Record<string, string>;
}

const initialized = new WeakSet<D1Database>();
const WHATSAPP_NUMBER = '8801671819027';

async function ensureTables(db: D1Database): Promise<void> {
  if (initialized.has(db)) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS edge_written_model_exams (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    duration_minutes INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    starts_at TEXT,
    ends_at TEXT,
    question_snapshot_json TEXT NOT NULL,
    total_marks REAL NOT NULL,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS edge_written_model_attempts (
    id TEXT PRIMARY KEY,
    exam_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    student_name TEXT NOT NULL,
    student_email TEXT NOT NULL DEFAULT '',
    started_at TEXT NOT NULL,
    due_at TEXT NOT NULL,
    whatsapp_opened_at TEXT,
    received_at TEXT,
    status TEXT NOT NULL DEFAULT 'in_progress',
    grades_json TEXT,
    total_awarded REAL,
    overall_feedback TEXT,
    result_published_at TEXT,
    graded_by TEXT,
    graded_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(exam_id, user_id)
  )`).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_written_model_exams_status ON edge_written_model_exams(status, starts_at, ends_at)').run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_written_model_attempts_exam ON edge_written_model_attempts(exam_id, created_at DESC)').run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_written_model_attempts_user ON edge_written_model_attempts(user_id, created_at DESC)').run();
  initialized.add(db);
}

async function authenticate(ctx: WrittenModelExamContext) {
  const user = await authenticateFirebaseRequest(ctx.request, {
    projectId: ctx.projectId,
    environment: ctx.env.ENVIRONMENT,
    jwksFetcher: ctx.jwksFetcher,
    tokenVerifier: ctx.tokenVerifier,
    nowMs: ctx.nowMs
  });
  await validateAndTouchSessionD1(ctx.env.DB!, {
    sessionId: ctx.request.headers.get('x-session-id') || '',
    uid: user.uid,
    nowIso: new Date(ctx.nowMs).toISOString()
  });
  return user;
}

async function owner(ctx: WrittenModelExamContext) {
  const user = await authenticate(ctx);
  assertOwnerAdmin(user, ctx.env);
  return user;
}

async function studentAccess(ctx: WrittenModelExamContext, user: DecodedAuthUser) {
  if (isOwnerUser(user, ctx.env)) return null;
  const { access } = await resolveUserPackageAccessKeyless(
    ctx.env.DB!,
    ctx.firestoreClient.withToken(user.idToken),
    user,
    ctx.env,
    ctx.nowMs
  );
  return access;
}

async function bodyJson(request: Request): Promise<Record<string, unknown>> {
  const raw = await request.text();
  if (raw.length > 256_000) throw new WorkerHttpError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.');
  try {
    const parsed = JSON.parse(raw || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid');
    return parsed as Record<string, unknown>;
  } catch {
    throw new WorkerHttpError(400, 'INVALID_JSON', 'A valid JSON object is required.');
  }
}

function parseQuestions(raw: unknown): ExamQuestion[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 50) {
    throw new WorkerHttpError(400, 'INVALID_QUESTIONS', 'Select between 1 and 50 written questions.');
  }
  const seen = new Set<string>();
  return raw.map(item => {
    if (!item || typeof item !== 'object') throw new WorkerHttpError(400, 'INVALID_QUESTION', 'Invalid question entry.');
    const q = item as Record<string, unknown>;
    const id = String(q.id || '').trim();
    const subjectId = String(q.subjectId || '').trim();
    const titleBn = String(q.titleBn || '').trim().slice(0, 240);
    const promptBn = String(q.promptBn || '').trim().slice(0, 12_000);
    const maxMarks = Number(q.maxMarks);
    if (!id || seen.has(id) || !isCanonicalLawSubjectId(subjectId) || !titleBn || !promptBn ||
        !Number.isFinite(maxMarks) || maxMarks <= 0 || maxMarks > 100) {
      throw new WorkerHttpError(400, 'INVALID_QUESTION', 'Each question needs a valid ID, subject, prompt and marks.');
    }
    seen.add(id);
    return {
      id, subjectId, titleBn, promptBn,
      statutoryReference: String(q.statutoryReference || '').slice(0, 500),
      maxMarks,
      modelAnswerBn: String(q.modelAnswerBn || '').slice(0, 20_000)
    };
  });
}

function publicExam(row: Record<string, unknown>, includeQuestions = false) {
  const questions = JSON.parse(String(row.question_snapshot_json || '[]')) as ExamQuestion[];
  const result: Record<string, unknown> = {
    id: String(row.id),
    title: String(row.title),
    description: String(row.description || ''),
    durationMinutes: Number(row.duration_minutes),
    status: String(row.status),
    startsAt: row.starts_at ? String(row.starts_at) : null,
    endsAt: row.ends_at ? String(row.ends_at) : null,
    totalMarks: Number(row.total_marks),
    questionCount: questions.length,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
  if (includeQuestions) result.questions = questions.map(({ modelAnswerBn: _answer, ...q }) => q);
  return result;
}

function publicAttempt(row: Record<string, unknown>, includePrivate = false) {
  const result: Record<string, unknown> = {
    id: String(row.id),
    examId: String(row.exam_id),
    userId: String(row.user_id),
    studentName: String(row.student_name),
    studentEmail: String(row.student_email || ''),
    startedAt: String(row.started_at),
    dueAt: String(row.due_at),
    whatsappOpenedAt: row.whatsapp_opened_at ? String(row.whatsapp_opened_at) : null,
    receivedAt: row.received_at ? String(row.received_at) : null,
    status: String(row.status),
    totalAwarded: row.total_awarded === null || row.total_awarded === undefined ? null : Number(row.total_awarded),
    overallFeedback: row.overall_feedback ? String(row.overall_feedback) : '',
    resultPublishedAt: row.result_published_at ? String(row.result_published_at) : null,
    gradedAt: row.graded_at ? String(row.graded_at) : null
  };
  if (includePrivate) {
    result.grades = row.grades_json ? JSON.parse(String(row.grades_json)) : [];
  }
  return result;
}

export async function handleWrittenModelExamRoutes(
  ctx: WrittenModelExamContext
): Promise<WrittenModelExamResult | null> {
  const { pathname, method, env, nowMs } = ctx;
  const db = env.DB;
  if (!db) return null;
  const root = '/api/written-model-exams';
  const adminRoot = '/api/admin/written-model-exams';
  const relevant = pathname === root || pathname.startsWith(root + '/') ||
    pathname === adminRoot || pathname.startsWith(adminRoot + '/');
  if (!relevant) return null;
  await ensureTables(db);

  if (pathname === root && method === 'GET') {
    const user = await authenticate(ctx);
    const access = await studentAccess(ctx, user);
    const nowIso = new Date(nowMs).toISOString();
    const rows = await db.prepare(`SELECT * FROM edge_written_model_exams
      WHERE status = 'live' AND (starts_at IS NULL OR starts_at <= ?1) AND (ends_at IS NULL OR ends_at >= ?1)
      ORDER BY created_at DESC`).bind(nowIso).all<Record<string, unknown>>();
    const visible = rows.results.filter(row => {
      const qs = JSON.parse(String(row.question_snapshot_json || '[]')) as ExamQuestion[];
      return qs.every(q => !access || isSubjectAccessible(access, q.subjectId));
    });
    const attempts = await db.prepare('SELECT * FROM edge_written_model_attempts WHERE user_id = ?1 ORDER BY created_at DESC')
      .bind(user.uid).all<Record<string, unknown>>();
    const byExam = new Map(attempts.results.map(a => [String(a.exam_id), a]));
    return { status: 200, payload: { exams: visible.map(row => ({
      ...publicExam(row),
      attempt: byExam.has(String(row.id)) ? publicAttempt(byExam.get(String(row.id))!) : null
    })) } };
  }

  if (pathname === root + '/my/results' && method === 'GET') {
    const user = await authenticate(ctx);
    const rows = await db.prepare(`SELECT a.*, e.title AS exam_title, e.total_marks AS exam_total_marks, e.question_snapshot_json
      FROM edge_written_model_attempts a JOIN edge_written_model_exams e ON e.id = a.exam_id
      WHERE a.user_id = ?1 AND a.result_published_at IS NOT NULL ORDER BY a.graded_at DESC`)
      .bind(user.uid).all<Record<string, unknown>>();
    return { status: 200, payload: { results: rows.results.map(row => ({
      ...publicAttempt(row, true), examTitle: String(row.exam_title), examTotalMarks: Number(row.exam_total_marks), examQuestions: (JSON.parse(String(row.question_snapshot_json || '[]')) as ExamQuestion[]).map(({ modelAnswerBn: _answer, ...q }) => q)
    })) } };
  }

  const studentDetail = pathname.match(/^\/api\/written-model-exams\/([^/]+)$/);
  if (studentDetail && method === 'GET') {
    const user = await authenticate(ctx);
    const row = await db.prepare(`SELECT * FROM edge_written_model_exams WHERE id = ?1 AND status = 'live'`)
      .bind(decodeURIComponent(studentDetail[1])).first<Record<string, unknown>>();
    if (!row) return { status: 404, payload: { error: 'EXAM_NOT_FOUND' } };
    if ((row.starts_at && Date.parse(String(row.starts_at)) > nowMs) || (row.ends_at && Date.parse(String(row.ends_at)) < nowMs)) {
      return { status: 409, payload: { error: 'EXAM_WINDOW_CLOSED', message: 'এই পরীক্ষার সময়সীমা এখন চালু নেই।' } };
    }
    const access = await studentAccess(ctx, user);
    const qs = JSON.parse(String(row.question_snapshot_json || '[]')) as ExamQuestion[];
    if (qs.some(q => access && !isSubjectAccessible(access, q.subjectId))) {
      return { status: 403, payload: { error: 'SUBJECT_ACCESS_REQUIRED', message: 'এই পরীক্ষার সব বিষয় আপনার প্যাকেজে অন্তর্ভুক্ত নয়।' } };
    }
    return { status: 200, payload: { exam: publicExam(row, true), whatsappNumber: WHATSAPP_NUMBER } };
  }

  const startMatch = pathname.match(/^\/api\/written-model-exams\/([^/]+)\/start$/);
  if (startMatch && method === 'POST') {
    const user = await authenticate(ctx);
    const examId = decodeURIComponent(startMatch[1]);
    const nowIso = new Date(nowMs).toISOString();
    const exam = await db.prepare(`SELECT * FROM edge_written_model_exams WHERE id = ?1 AND status = 'live'`)
      .bind(examId).first<Record<string, unknown>>();
    if (!exam) return { status: 404, payload: { error: 'EXAM_NOT_FOUND' } };
    if ((exam.starts_at && Date.parse(String(exam.starts_at)) > nowMs) ||
        (exam.ends_at && Date.parse(String(exam.ends_at)) < nowMs)) {
      return { status: 409, payload: { error: 'EXAM_WINDOW_CLOSED' } };
    }
    const access = await studentAccess(ctx, user);
    const questions = JSON.parse(String(exam.question_snapshot_json || '[]')) as ExamQuestion[];
    if (questions.some(q => access && !isSubjectAccessible(access, q.subjectId))) {
      return { status: 403, payload: { error: 'SUBJECT_ACCESS_REQUIRED' } };
    }
    const id = `wma_${crypto.randomUUID()}`;
    const dueAt = new Date(nowMs + Number(exam.duration_minutes) * 60_000).toISOString();
    await db.prepare(`INSERT INTO edge_written_model_attempts (
      id, exam_id, user_id, student_name, student_email, started_at, due_at, status, created_at, updated_at
    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'in_progress', ?6, ?6)
    ON CONFLICT(exam_id, user_id) DO NOTHING`).bind(
      id, examId, user.uid, user.name || user.email?.split('@')[0] || 'Student',
      user.email || '', nowIso, dueAt
    ).run();
    const attempt = await db.prepare('SELECT * FROM edge_written_model_attempts WHERE exam_id = ?1 AND user_id = ?2')
      .bind(examId, user.uid).first<Record<string, unknown>>();
    if (!attempt) throw new WorkerHttpError(500, 'ATTEMPT_CREATE_FAILED', 'Unable to create exam attempt.');
    return { status: 200, payload: { attempt: publicAttempt(attempt), exam: publicExam(exam, true), whatsappNumber: WHATSAPP_NUMBER } };
  }

  const openWaMatch = pathname.match(/^\/api\/written-model-exams\/attempts\/([^/]+)\/whatsapp-opened$/);
  if (openWaMatch && method === 'POST') {
    const user = await authenticate(ctx);
    const id = decodeURIComponent(openWaMatch[1]);
    const attempt = await db.prepare('SELECT * FROM edge_written_model_attempts WHERE id = ?1 AND user_id = ?2')
      .bind(id, user.uid).first<Record<string, unknown>>();
    if (!attempt) return { status: 404, payload: { error: 'ATTEMPT_NOT_FOUND' } };
    if (Date.parse(String(attempt.due_at)) < nowMs) {
      return { status: 409, payload: { error: 'TIME_EXPIRED', message: 'পরীক্ষার সময় শেষ হয়েছে।' } };
    }
    if (attempt.status !== 'in_progress' && attempt.status !== 'whatsapp_opened') {
      return { status: 409, payload: { error: 'ATTEMPT_NOT_OPEN' } };
    }
    const nowIso = new Date(nowMs).toISOString();
    await db.prepare(`UPDATE edge_written_model_attempts SET status = 'whatsapp_opened',
      whatsapp_opened_at = COALESCE(whatsapp_opened_at, ?1), updated_at = ?1 WHERE id = ?2 AND user_id = ?3`)
      .bind(nowIso, id, user.uid).run();
    return { status: 200, payload: { success: true, status: 'whatsapp_opened' } };
  }

  if (pathname === adminRoot && method === 'GET') {
    await owner(ctx);
    const rows = await db.prepare('SELECT * FROM edge_written_model_exams ORDER BY created_at DESC')
      .all<Record<string, unknown>>();
    return { status: 200, payload: { exams: rows.results.map(row => publicExam(row, true)) } };
  }

  if (pathname === adminRoot && method === 'POST') {
    const user = await owner(ctx);
    const body = await bodyJson(ctx.request);
    const title = String(body.title || '').trim().slice(0, 240);
    const description = String(body.description || '').trim().slice(0, 4000);
    const durationMinutes = Number(body.durationMinutes);
    const status = body.status === 'live' ? 'live' : 'draft';
    const startsAt = body.startsAt ? new Date(String(body.startsAt)).toISOString() : null;
    const endsAt = body.endsAt ? new Date(String(body.endsAt)).toISOString() : null;
    const questions = parseQuestions(body.questions);
    const totalMarks = questions.reduce((sum, q) => sum + q.maxMarks, 0);
    if (!title || !Number.isInteger(durationMinutes) || durationMinutes < 5 || durationMinutes > 600 ||
        (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt))) {
      throw new WorkerHttpError(400, 'INVALID_EXAM', 'Title, duration (5–600 minutes) and valid exam window are required.');
    }
    const allQuestions = await db.prepare('SELECT id, subject_id, title_bn, prompt_bn, statutory_reference, max_marks, model_answer_bn, published, is_deleted FROM edge_written_questions')
      .all<Record<string, unknown>>();
    const sourceById = new Map(allQuestions.results.map(q => [String(q.id), q]));
    for (const q of questions) {
      const source = sourceById.get(q.id);
      if (!source || Number(source.published) !== 1 || Number(source.is_deleted) === 1 ||
          String(source.subject_id) !== q.subjectId) {
        throw new WorkerHttpError(400, 'QUESTION_NOT_AVAILABLE', 'A selected written question is no longer published.');
      }
      q.modelAnswerBn = String(source.model_answer_bn || '');
    }
    const id = `wme_${crypto.randomUUID()}`;
    const nowIso = new Date(nowMs).toISOString();
    await db.prepare(`INSERT INTO edge_written_model_exams (
      id, title, description, duration_minutes, status, starts_at, ends_at, question_snapshot_json,
      total_marks, created_by, created_at, updated_at
    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)`).bind(
      id, title, description, durationMinutes, status, startsAt, endsAt, JSON.stringify(questions),
      totalMarks, user.uid, nowIso
    ).run();
    return { status: 201, payload: { success: true, exam: { id, title, description, durationMinutes, status, startsAt, endsAt, totalMarks, questionCount: questions.length } } };
  }

  const adminStatusMatch = pathname.match(/^\/api\/admin\/written-model-exams\/([^/]+)\/status$/);
  if (adminStatusMatch && method === 'POST') {
    await owner(ctx);
    const id = decodeURIComponent(adminStatusMatch[1]);
    const body = await bodyJson(ctx.request);
    const status = String(body.status || '');
    if (!['draft', 'live', 'closed'].includes(status)) throw new WorkerHttpError(400, 'INVALID_STATUS', 'Invalid exam status.');
    const result = await db.prepare('UPDATE edge_written_model_exams SET status = ?1, updated_at = ?2 WHERE id = ?3')
      .bind(status, new Date(nowMs).toISOString(), id).run();
    if (!result.success || Number(result.meta?.changes || 0) < 1) return { status: 404, payload: { error: 'EXAM_NOT_FOUND' } };
    return { status: 200, payload: { success: true, status } };
  }

  const adminAttemptsMatch = pathname.match(/^\/api\/admin\/written-model-exams\/([^/]+)\/attempts$/);
  if (adminAttemptsMatch && method === 'GET') {
    await owner(ctx);
    const examId = decodeURIComponent(adminAttemptsMatch[1]);
    const exam = await db.prepare('SELECT * FROM edge_written_model_exams WHERE id = ?1').bind(examId).first<Record<string, unknown>>();
    if (!exam) return { status: 404, payload: { error: 'EXAM_NOT_FOUND' } };
    const rows = await db.prepare('SELECT * FROM edge_written_model_attempts WHERE exam_id = ?1 ORDER BY created_at DESC')
      .bind(examId).all<Record<string, unknown>>();
    return { status: 200, payload: { exam: publicExam(exam, true), attempts: rows.results.map(row => publicAttempt(row, true)) } };
  }

  const receivedMatch = pathname.match(/^\/api\/admin\/written-model-exams\/attempts\/([^/]+)\/received$/);
  if (receivedMatch && method === 'POST') {
    await owner(ctx);
    const id = decodeURIComponent(receivedMatch[1]);
    const nowIso = new Date(nowMs).toISOString();
    const result = await db.prepare(`UPDATE edge_written_model_attempts SET status = 'received',
      received_at = ?1, updated_at = ?1 WHERE id = ?2 AND status IN ('whatsapp_opened','received')`)
      .bind(nowIso, id).run();
    if (!result.success || Number(result.meta?.changes || 0) < 1) return { status: 409, payload: { error: 'INVALID_ATTEMPT_STATUS' } };
    return { status: 200, payload: { success: true, status: 'received' } };
  }

  const gradeMatch = pathname.match(/^\/api\/admin\/written-model-exams\/attempts\/([^/]+)\/grade$/);
  if (gradeMatch && method === 'POST') {
    const user = await owner(ctx);
    const id = decodeURIComponent(gradeMatch[1]);
    const body = await bodyJson(ctx.request);
    const attempt = await db.prepare('SELECT a.*, e.question_snapshot_json, e.total_marks FROM edge_written_model_attempts a JOIN edge_written_model_exams e ON e.id = a.exam_id WHERE a.id = ?1')
      .bind(id).first<Record<string, unknown>>();
    if (!attempt) return { status: 404, payload: { error: 'ATTEMPT_NOT_FOUND' } };
    if (!['received', 'graded'].includes(String(attempt.status))) {
      return { status: 409, payload: { error: 'ANSWER_SHEET_NOT_RECEIVED', message: 'আগে WhatsApp থেকে খাতা গ্রহণ হয়েছে হিসেবে চিহ্নিত করুন।' } };
    }
    const questions = JSON.parse(String(attempt.question_snapshot_json || '[]')) as ExamQuestion[];
    if (!Array.isArray(body.grades)) throw new WorkerHttpError(400, 'INVALID_GRADES', 'Question-wise grades are required.');
    const submitted = body.grades as Array<Record<string, unknown>>;
    const grades = questions.map(q => {
      const grade = submitted.find(item => String(item.questionId || '') === q.id);
      const awardedMarks = Number(grade?.awardedMarks);
      if (!grade || !Number.isFinite(awardedMarks) || awardedMarks < 0 || awardedMarks > q.maxMarks) {
        throw new WorkerHttpError(400, 'INVALID_MARKS', 'Marks must be within each question maximum.');
      }
      return { questionId: q.id, awardedMarks, maxMarks: q.maxMarks, feedback: String(grade.feedback || '').slice(0, 2000) };
    });
    if (submitted.length !== questions.length) throw new WorkerHttpError(400, 'INCOMPLETE_GRADES', 'Every question must be graded exactly once.');
    const totalAwarded = grades.reduce((sum, g) => sum + g.awardedMarks, 0);
    const overallFeedback = String(body.overallFeedback || '').slice(0, 4000);
    const nowIso = new Date(nowMs).toISOString();
    await db.prepare(`UPDATE edge_written_model_attempts SET status = 'graded', grades_json = ?1,
      total_awarded = ?2, overall_feedback = ?3, graded_by = ?4, graded_at = ?5, result_published_at = NULL,
      updated_at = ?5 WHERE id = ?6`).bind(
      JSON.stringify(grades), totalAwarded, overallFeedback, user.uid, nowIso, id
    ).run();
    return { status: 200, payload: { success: true, totalAwarded, totalMarks: Number(attempt.total_marks), published: false } };
  }

  const publishMatch = pathname.match(/^\/api\/admin\/written-model-exams\/attempts\/([^/]+)\/publish$/);
  if (publishMatch && method === 'POST') {
    await owner(ctx);
    const id = decodeURIComponent(publishMatch[1]);
    const nowIso = new Date(nowMs).toISOString();
    const result = await db.prepare(`UPDATE edge_written_model_attempts SET result_published_at = ?1,
      updated_at = ?1 WHERE id = ?2 AND status = 'graded' AND grades_json IS NOT NULL`).bind(nowIso, id).run();
    if (!result.success || Number(result.meta?.changes || 0) < 1) {
      return { status: 409, payload: { error: 'RESULT_NOT_READY', message: 'আগে ফলাফল মূল্যায়ন ও সংরক্ষণ করুন।' } };
    }
    return { status: 200, payload: { success: true, publishedAt: nowIso } };
  }

  return { status: 405, payload: { error: 'METHOD_NOT_ALLOWED' } };
}
