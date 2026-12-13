import {
  FREE_TRIAL_DURATION_MS,
  MAX_TRIAL_MODEL_TESTS,
  type AdminExamAttemptSummary,
  type AdminExamStats,
  type CanonicalSubjectId,
  type ComplimentaryCanonicalPackageId,
  type ComplimentaryPackageAccess,
  type ComplimentaryPackageAuditEntry,
  type ComplimentaryPackageStatus,
  type ContentCategoryKey,
  type Exam,
  type ExamAttempt,
  type ExamResult,
  type FavouriteQuestionItem,
  type FreeTrialAccess,
  type LeaderboardEntry,
  type PaymentRequest,
  type SanitizedQuestion as PublicSanitizedQuestion,
  type SubjectPracticeProgressSummary,
  type SubjectPracticeQueueItem,
  type SubscriptionPackage,
  type SyllabusCompletionRecord,
  type SyllabusEntityType,
  type TrialModelTestStatus,
  type TrialModelTestsConfig
} from '../src/types/index.ts';
import { INITIAL_SUBJECTS } from '../src/data/mockData.ts';
import { INITIAL_PACKAGES } from '../src/data/initialPackages.ts';
import {
  buildFreeTrialAccessSummary,
  createIneligibleFreeTrialSummary,
  evaluatePackageAccess,
  isCanonicalComplimentaryPackageId,
  isComplimentaryAccessActive,
  type PackageAccessProfile
} from '../src/utils/packageAccess.ts';
import { isDesignatedFixedModelTest } from '../src/lib/fullMockSelection.ts';
import { isOwnerUser } from './firebaseAuth.ts';
import {
  WorkerHttpError,
  type AuditLog,
  type D1Database,
  type D1PreparedStatement,
  type D1Result,
  type DecodedAuthUser,
  type StudentSession,
  type UserSubscription,
  type WorkerEnv
} from './types.ts';
import {
  checkUserHasActiveSubscriptionRest,
  timestampToIso,
  type FirestoreRestClient
} from './firestoreRest.ts';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  limit: number;
  retryAfterSeconds: number;
}

export async function consumeRateLimitD1(
  db: D1Database,
  options: {
    key: string;
    windowMs: number;
    maxRequests: number;
    nowMs?: number;
  }
): Promise<RateLimitResult> {
  const nowMs = options.nowMs ?? Date.now();
  const safeKey = options.key.replace(/[^a-zA-Z0-9_.:-]/g, '_').slice(0, 180);
  const windowStartMs = Math.floor(nowMs / options.windowMs) * options.windowMs;
  const windowEndMs = windowStartMs + options.windowMs;
  const retryAfterSeconds = Math.max(1, Math.ceil((windowEndMs - nowMs) / 1000));
  const nowIso = new Date(nowMs).toISOString();

  const row = await db
    .prepare(
      `INSERT INTO rate_limits (bucket_key, window_start_ms, window_end_ms, count, updated_at)
       VALUES (?1, ?2, ?3, 1, ?4)
       ON CONFLICT(bucket_key) DO UPDATE SET
         count = CASE
           WHEN rate_limits.window_start_ms = excluded.window_start_ms THEN rate_limits.count + 1
           ELSE 1
         END,
         window_start_ms = excluded.window_start_ms,
         window_end_ms = excluded.window_end_ms,
         updated_at = excluded.updated_at
       RETURNING count`
    )
    .bind(safeKey, windowStartMs, windowEndMs, nowIso)
    .first<{ count: number }>();

  const nextCount = Number(row?.count ?? 1);
  if (nextCount > options.maxRequests) {
    return {
      allowed: false,
      remaining: 0,
      limit: options.maxRequests,
      retryAfterSeconds
    };
  }

  return {
    allowed: true,
    remaining: Math.max(0, options.maxRequests - nextCount),
    limit: options.maxRequests,
    retryAfterSeconds
  };
}

interface SessionRow {
  session_id: string;
  user_id: string;
  user_email: string;
  user_name: string;
  device_info: string;
  created_at: string;
  last_active_at: string;
  status: 'active' | 'revoked';
  revoked_reason: string | null;
}

function rowToStudentSession(row: SessionRow): StudentSession {
  return {
    sessionId: row.session_id,
    userId: row.user_id,
    userEmail: row.user_email,
    userName: row.user_name,
    deviceInfo: row.device_info,
    createdAt: row.created_at,
    lastActiveAt: row.last_active_at,
    status: row.status,
    ...(row.revoked_reason ? { revokedReason: row.revoked_reason } : {})
  };
}

export async function createOrReplaceSessionD1(
  db: D1Database,
  newSession: StudentSession
): Promise<{ session: StudentSession; previousSessionId?: string }> {
  const existingUserSess = await db
    .prepare(`SELECT active_session_id FROM user_sessions WHERE user_id = ?1`)
    .bind(newSession.userId)
    .first<{ active_session_id: string }>();

  const previousSessionId = existingUserSess?.active_session_id;
  const statements = [];

  if (previousSessionId) {
    statements.push(
      db
        .prepare(
          `UPDATE sessions
           SET status = 'revoked',
               revoked_reason = ?1
           WHERE session_id = ?2 AND status = 'active'`
        )
        .bind('Logged in from another device or tab (Single active session enforcement)', previousSessionId)
    );
  } else {
    statements.push(
      db
        .prepare(
          `UPDATE sessions
           SET status = 'revoked',
               revoked_reason = ?1
           WHERE user_id = ?2 AND status = 'active'`
        )
        .bind('Logged in from another device or tab (Single active session enforcement)', newSession.userId)
    );
  }

  statements.push(
    db
      .prepare(
        `INSERT INTO sessions (
           session_id, user_id, user_email, user_name, device_info,
           created_at, last_active_at, status, revoked_reason
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'active', NULL)`
      )
      .bind(
        newSession.sessionId,
        newSession.userId,
        newSession.userEmail,
        newSession.userName,
        newSession.deviceInfo,
        newSession.createdAt,
        newSession.lastActiveAt
      )
  );

  statements.push(
    db
      .prepare(
        `INSERT INTO user_sessions (user_id, active_session_id, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(user_id) DO UPDATE SET
           active_session_id = excluded.active_session_id,
           updated_at = excluded.updated_at`
      )
      .bind(newSession.userId, newSession.sessionId, newSession.createdAt)
  );

  await db.batch(statements);
  return { session: newSession, ...(previousSessionId ? { previousSessionId } : {}) };
}

export async function validateAndTouchSessionD1(
  db: D1Database,
  options: {
    sessionId: string;
    uid: string;
    nowIso?: string;
    touchMinIntervalMs?: number;
  }
): Promise<StudentSession> {
  const token = options.sessionId.trim();
  if (!token) {
    throw new WorkerHttpError(
      401,
      'SESSION_REQUIRED',
      'সক্রিয় ডিভাইস সেশন পাওয়া যায়নি। অনুগ্রহ করে পুনরায় সাইন ইন করুন।'
    );
  }

  const [sessRes, userSessRes] = await db.batch<SessionRow | { active_session_id: string }>([
    db
      .prepare(
        `SELECT session_id, user_id, user_email, user_name, device_info,
                created_at, last_active_at, status, revoked_reason
         FROM sessions WHERE session_id = ?1`
      )
      .bind(token),
    db.prepare(`SELECT active_session_id FROM user_sessions WHERE user_id = ?1`).bind(options.uid)
  ]);

  const sessRow = (sessRes.results[0] as SessionRow | undefined) || undefined;
  if (!sessRow) {
    throw new WorkerHttpError(
      401,
      'SESSION_REQUIRED',
      'সেশনটি খুঁজে পাওয়া যায়নি বা মেয়াদ শেষ হয়েছে। অনুগ্রহ করে পুনরায় সাইন ইন করুন।'
    );
  }

  if (sessRow.user_id !== options.uid) {
    throw new WorkerHttpError(403, 'SESSION_MISMATCH', 'Session does not match authenticated user.');
  }

  const userSessRow = (userSessRes.results[0] as { active_session_id: string } | undefined) || undefined;
  const currentActiveId = userSessRow?.active_session_id;

  if (sessRow.status === 'revoked' || (currentActiveId && currentActiveId !== token)) {
    if (sessRow.status !== 'revoked') {
      await db
        .prepare(
          `UPDATE sessions
           SET status = 'revoked', revoked_reason = ?1
           WHERE session_id = ?2`
        )
        .bind('Logged in from another device/browser', token)
        .run();
    }
    throw new WorkerHttpError(
      401,
      'SESSION_REVOKED',
      'একই অ্যাকাউন্ট অন্য ডিভাইস থেকে লগইন করা হয়েছে। আপনার পূর্ববর্তী সেশনটি বন্ধ করা হয়েছে।'
    );
  }

  const nowIso = options.nowIso || new Date().toISOString();
  const minInterval = options.touchMinIntervalMs ?? 0;
  const prevMs = new Date(sessRow.last_active_at).getTime();
  const nowMs = new Date(nowIso).getTime();

  if (minInterval <= 0 || isNaN(prevMs) || nowMs - prevMs >= minInterval) {
    await db
      .prepare(`UPDATE sessions SET last_active_at = ?1 WHERE session_id = ?2`)
      .bind(nowIso, token)
      .run();
    return {
      ...rowToStudentSession(sessRow),
      lastActiveAt: nowIso
    };
  }

  return rowToStudentSession(sessRow);
}

export async function revokeSessionOnLogoutD1(
  db: D1Database,
  options: { sessionId: string; uid: string; nowIso?: string }
): Promise<void> {
  const nowIso = options.nowIso || new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `UPDATE sessions
         SET status = 'revoked',
             revoked_reason = 'Logged out by user',
             last_active_at = ?1
         WHERE session_id = ?2 AND user_id = ?3`
      )
      .bind(nowIso, options.sessionId, options.uid),
    db
      .prepare(
        `DELETE FROM user_sessions
         WHERE user_id = ?1 AND active_session_id = ?2`
      )
      .bind(options.uid, options.sessionId)
  ]);
}

export async function revokeUserSessionsByAdminD1(
  db: D1Database,
  options: { uid: string; reason?: string; nowIso?: string }
): Promise<void> {
  const nowIso = options.nowIso || new Date().toISOString();
  const reason = options.reason || 'Revoked by administrator';
  await db.batch([
    db
      .prepare(
        `UPDATE sessions
         SET status = 'revoked',
             revoked_reason = ?1,
             last_active_at = ?2
         WHERE user_id = ?3 AND status = 'active'`
      )
      .bind(reason, nowIso, options.uid),
    db.prepare(`DELETE FROM user_sessions WHERE user_id = ?1`).bind(options.uid)
  ]);
}

// ---------------------------------------------------------
// KEYLESS EDGE COLLECTIONS (D1 Store for Exams, Payments,
// Subscriptions, Exam Attempts, Exam Results, Leaderboard, Audit Logs)
// ---------------------------------------------------------

function safeJsonParse<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function isUniqueConstraintError(err: unknown): boolean {
  const msg = String((err as { message?: string })?.message || err || '');
  return /UNIQUE constraint failed|SQLITE_CONSTRAINT/i.test(msg);
}

// --- 1. Audit Logs ---

export async function writeAuditLogD1(
  db: D1Database,
  entry: AuditLog,
  syncedToFirestore = false
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO edge_audit_logs (id, user_id, action, timestamp, payload_json, synced_to_firestore)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(id) DO UPDATE SET
         payload_json = excluded.payload_json,
         synced_to_firestore = MAX(edge_audit_logs.synced_to_firestore, excluded.synced_to_firestore)`
    )
    .bind(entry.id, entry.userId, entry.action, entry.timestamp, JSON.stringify(entry), syncedToFirestore ? 1 : 0)
    .run();
}

export async function hasPaymentAuditLogD1(
  db: D1Database,
  action: 'PAYMENT_APPROVED' | 'PAYMENT_REJECTED',
  transactionId: string,
  paymentId: string
): Promise<boolean> {
  const recoverId =
    action === 'PAYMENT_APPROVED'
      ? `log_d1_recover_approve_${paymentId}`
      : `log_d1_recover_reject_${paymentId}`;
  const row = await db
    .prepare(
      `SELECT id FROM edge_audit_logs
       WHERE action = ?1 AND (id = ?2 OR instr(payload_json, ?3) > 0)
       LIMIT 1`
    )
    .bind(action, recoverId, `TrxID: ${transactionId}`)
    .first<{ id: string }>();
  return Boolean(row?.id);
}

export async function listAuditLogsD1(db: D1Database, limit = 200): Promise<AuditLog[]> {
  const res = await db
    .prepare(`SELECT payload_json FROM edge_audit_logs ORDER BY timestamp DESC LIMIT ?1`)
    .bind(Math.max(1, Math.min(500, limit)))
    .all<{ payload_json: string }>();

  const out: AuditLog[] = [];
  for (const row of res.results) {
    const parsed = safeJsonParse<AuditLog>(row.payload_json);
    if (parsed) out.push(parsed);
  }
  return out;
}

export async function listUnsyncedAuditLogsD1(db: D1Database, limit = 100): Promise<AuditLog[]> {
  const res = await db
    .prepare(`SELECT payload_json FROM edge_audit_logs WHERE synced_to_firestore = 0 ORDER BY timestamp ASC LIMIT ?1`)
    .bind(Math.max(1, Math.min(200, limit)))
    .all<{ payload_json: string }>();

  const out: AuditLog[] = [];
  for (const row of res.results) {
    const parsed = safeJsonParse<AuditLog>(row.payload_json);
    if (parsed) out.push(parsed);
  }
  return out;
}

export async function markAuditLogsSyncedD1(db: D1Database, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    const placeholders = chunk.map((_, idx) => `?${idx + 1}`).join(', ');
    await db
      .prepare(`UPDATE edge_audit_logs SET synced_to_firestore = 1 WHERE id IN (${placeholders})`)
      .bind(...chunk)
      .run();
  }
}

// --- 2. Exams Cache ---

function normalizeCachedExam(exam: Exam): Exam {
  const isDeleted = Boolean(exam.isDeleted);
  const isActive = isDeleted
    ? false
    : exam.isActive !== undefined
    ? Boolean(exam.isActive)
    : !exam.isPaid;
  return {
    ...exam,
    isActive,
    ...(isDeleted ? { isDeleted: true, published: false } : {})
  };
}

export async function upsertExamCacheD1(
  db: D1Database,
  exam: Exam,
  updatedAt: string = new Date().toISOString()
): Promise<void> {
  const normalized = normalizeCachedExam(exam);
  await db
    .prepare(
      `INSERT INTO edge_exams_cache (id, is_paid, is_active, payload_json, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(id) DO UPDATE SET
         is_paid = excluded.is_paid,
         is_active = excluded.is_active,
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at`
    )
    .bind(
      normalized.id,
      normalized.isPaid ? 1 : 0,
      normalized.isActive ? 1 : 0,
      JSON.stringify(normalized),
      updatedAt
    )
    .run();

  try {
    await db
      .prepare(
        `UPDATE edge_exams_cache
         SET is_deleted = ?1, deleted_at = ?2, live_date = ?3
         WHERE id = ?4`
      )
      .bind(
        normalized.isDeleted ? 1 : 0,
        normalized.deletedAt || null,
        normalized.liveDate || null,
        normalized.id
      )
      .run();
  } catch {
    // Gracefully skip 0006 columns on legacy 0001-0005 test schemas
  }
}

export async function upsertExamsBatchD1(
  db: D1Database,
  exams: Exam[],
  updatedAt: string = new Date().toISOString()
): Promise<void> {
  if (exams.length === 0) return;
  const normalizedExams = exams.map(normalizeCachedExam);
  const stmts: D1PreparedStatement[] = normalizedExams.map(normalized =>
    db
      .prepare(
        `INSERT INTO edge_exams_cache (id, is_paid, is_active, payload_json, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET
           is_paid = excluded.is_paid,
           is_active = excluded.is_active,
           payload_json = excluded.payload_json,
           updated_at = excluded.updated_at`
      )
      .bind(
        normalized.id,
        normalized.isPaid ? 1 : 0,
        normalized.isActive ? 1 : 0,
        JSON.stringify(normalized),
        updatedAt
      )
  );
  for (let i = 0; i < stmts.length; i += 40) {
    await db.batch(stmts.slice(i, i + 40));
  }

  try {
    const colStmts: D1PreparedStatement[] = normalizedExams.map(normalized =>
      db
        .prepare(
          `UPDATE edge_exams_cache
           SET is_deleted = ?1, deleted_at = ?2, live_date = ?3
           WHERE id = ?4`
        )
        .bind(
          normalized.isDeleted ? 1 : 0,
          normalized.deletedAt || null,
          normalized.liveDate || null,
          normalized.id
        )
    );
    for (let i = 0; i < colStmts.length; i += 40) {
      await db.batch(colStmts.slice(i, i + 40));
    }
  } catch {
    // Gracefully skip 0006 columns on legacy 0001-0005 test schemas
  }
}

export async function softDeleteExamD1(
  db: D1Database,
  examId: string,
  deletedAt: string,
  deletedBy: string,
  existingExam?: Exam | null
): Promise<Exam | null> {
  const base = existingExam || (await getExamFromCacheD1(db, examId));
  if (!base) return null;
  const softDeleted: Exam = {
    ...base,
    isDeleted: true,
    deletedAt,
    deletedBy,
    isActive: false,
    published: false,
    updatedAt: deletedAt
  };
  await upsertExamCacheD1(db, softDeleted, deletedAt);
  return softDeleted;
}

export async function getExamFromCacheD1(db: D1Database, examId: string): Promise<Exam | null> {
  const row = await db
    .prepare(`SELECT payload_json FROM edge_exams_cache WHERE id = ?1`)
    .bind(examId)
    .first<{ payload_json: string }>();
  if (!row) return null;
  return safeJsonParse<Exam>(row.payload_json);
}

export async function listExamsFromCacheD1(db: D1Database): Promise<Exam[]> {
  const res = await db
    .prepare(`SELECT payload_json FROM edge_exams_cache ORDER BY id ASC`)
    .all<{ payload_json: string }>();
  const out: Exam[] = [];
  for (const row of res.results) {
    const parsed = safeJsonParse<Exam>(row.payload_json);
    if (parsed) out.push(parsed);
  }
  return out;
}

// --- 3. Payment Requests ---

export async function insertPaymentRequestAtomicD1(
  db: D1Database,
  reqItem: PaymentRequest,
  auditEntry: AuditLog,
  syncedToFirestore = false
): Promise<void> {
  const updatedAt = reqItem.requestedAt || new Date().toISOString();
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO edge_payment_requests (
             id, transaction_id, user_id, status, requested_at, payload_json, synced_to_firestore, updated_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
        )
        .bind(
          reqItem.id,
          reqItem.transactionId,
          reqItem.userId,
          reqItem.status,
          reqItem.requestedAt,
          JSON.stringify(reqItem),
          syncedToFirestore ? 1 : 0,
          updatedAt
        ),
      db
        .prepare(
          `INSERT INTO edge_audit_logs (id, user_id, action, timestamp, payload_json, synced_to_firestore)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6)`
        )
        .bind(
          auditEntry.id,
          auditEntry.userId,
          auditEntry.action,
          auditEntry.timestamp,
          JSON.stringify(auditEntry),
          syncedToFirestore ? 1 : 0
        )
    ]);
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      const existing = await findPaymentRequestByTrxIdD1(db, reqItem.transactionId);
      throw new WorkerHttpError(
        409,
        'DUPLICATE_TRX_ID',
        existing?.status === 'rejected'
          ? 'এই ট্রানজাকশন আইডিটি (TrxID) পূর্বে বাতিল করা হয়েছে এবং পুনরায় জমা দেওয়া যাবে না।'
          : 'এই ট্রানজাকশন আইডিটি (TrxID) ইতিপূর্বে সিস্টেমে নিবন্ধিত হয়েছে। পুনরায় জমা দেওয়া সম্ভব নয়।'
      );
    }
    throw err;
  }
}

export async function upsertPaymentRequestD1(
  db: D1Database,
  reqItem: PaymentRequest,
  syncedToFirestore = true,
  updatedAt: string = new Date().toISOString()
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO edge_payment_requests (
         id, transaction_id, user_id, status, requested_at, payload_json, synced_to_firestore, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
       ON CONFLICT(id) DO UPDATE SET
         status = excluded.status,
         payload_json = excluded.payload_json,
         synced_to_firestore = excluded.synced_to_firestore,
         updated_at = excluded.updated_at`
    )
    .bind(
      reqItem.id,
      reqItem.transactionId,
      reqItem.userId,
      reqItem.status,
      reqItem.requestedAt,
      JSON.stringify(reqItem),
      syncedToFirestore ? 1 : 0,
      updatedAt
    )
    .run();
}

export async function getPaymentRequestD1(db: D1Database, id: string): Promise<PaymentRequest | null> {
  const row = await db
    .prepare(`SELECT payload_json FROM edge_payment_requests WHERE id = ?1`)
    .bind(id)
    .first<{ payload_json: string }>();
  return row ? safeJsonParse<PaymentRequest>(row.payload_json) : null;
}

export async function findPaymentRequestByTrxIdD1(
  db: D1Database,
  transactionId: string
): Promise<PaymentRequest | null> {
  const row = await db
    .prepare(`SELECT payload_json FROM edge_payment_requests WHERE transaction_id = ?1`)
    .bind(transactionId)
    .first<{ payload_json: string }>();
  return row ? safeJsonParse<PaymentRequest>(row.payload_json) : null;
}

export async function listPaymentRequestsD1(
  db: D1Database,
  userId?: string
): Promise<PaymentRequest[]> {
  const res = userId
    ? await db
        .prepare(`SELECT payload_json FROM edge_payment_requests WHERE user_id = ?1 ORDER BY requested_at DESC`)
        .bind(userId)
        .all<{ payload_json: string }>()
    : await db
        .prepare(`SELECT payload_json FROM edge_payment_requests ORDER BY requested_at DESC`)
        .all<{ payload_json: string }>();

  const out: PaymentRequest[] = [];
  for (const row of res.results) {
    const parsed = safeJsonParse<PaymentRequest>(row.payload_json);
    if (parsed) out.push(parsed);
  }
  return out;
}

export async function listUnsyncedPaymentRequestsD1(db: D1Database): Promise<PaymentRequest[]> {
  const res = await db
    .prepare(`SELECT payload_json FROM edge_payment_requests WHERE synced_to_firestore = 0 ORDER BY requested_at ASC`)
    .all<{ payload_json: string }>();

  const out: PaymentRequest[] = [];
  for (const row of res.results) {
    const parsed = safeJsonParse<PaymentRequest>(row.payload_json);
    if (parsed) out.push(parsed);
  }
  return out;
}

export async function markPaymentsSyncedD1(db: D1Database, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    const placeholders = chunk.map((_, idx) => `?${idx + 1}`).join(', ');
    await db
      .prepare(`UPDATE edge_payment_requests SET synced_to_firestore = 1 WHERE id IN (${placeholders})`)
      .bind(...chunk)
      .run();
  }
}

// --- 4. Subscriptions ---

export async function upsertSubscriptionD1(
  db: D1Database,
  sub: UserSubscription,
  syncedToFirestore = true
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO edge_subscriptions (
         id, user_id, transaction_id, status, expires_at, created_at, payload_json, synced_to_firestore
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
       ON CONFLICT(id) DO UPDATE SET
         status = excluded.status,
         expires_at = excluded.expires_at,
         payload_json = excluded.payload_json,
         synced_to_firestore = excluded.synced_to_firestore`
    )
    .bind(
      sub.id,
      sub.userId,
      sub.transactionId || `sub_${sub.id}`,
      sub.status,
      sub.expiresAt,
      sub.createdAt || sub.activatedAt || new Date().toISOString(),
      JSON.stringify(sub),
      syncedToFirestore ? 1 : 0
    )
    .run();
}

export async function findSubscriptionByTrxIdD1(
  db: D1Database,
  transactionId: string
): Promise<UserSubscription | null> {
  const row = await db
    .prepare(`SELECT payload_json FROM edge_subscriptions WHERE transaction_id = ?1 LIMIT 1`)
    .bind(transactionId)
    .first<{ payload_json: string }>();
  return row ? safeJsonParse<UserSubscription>(row.payload_json) : null;
}

export async function getActiveSubscriptionD1(
  db: D1Database,
  userId: string,
  nowMs: number = Date.now()
): Promise<UserSubscription | null> {
  const nowIso = new Date(nowMs).toISOString();
  const row = await db
    .prepare(
      `SELECT payload_json FROM edge_subscriptions
       WHERE user_id = ?1 AND status = 'active' AND expires_at > ?2
       ORDER BY expires_at DESC LIMIT 1`
    )
    .bind(userId, nowIso)
    .first<{ payload_json: string }>();
  return row ? safeJsonParse<UserSubscription>(row.payload_json) : null;
}

export async function listSubscriptionsD1(db: D1Database): Promise<UserSubscription[]> {
  const res = await db
    .prepare(`SELECT payload_json FROM edge_subscriptions ORDER BY created_at DESC`)
    .all<{ payload_json: string }>();
  const out: UserSubscription[] = [];
  for (const row of res.results) {
    const parsed = safeJsonParse<UserSubscription>(row.payload_json);
    if (parsed) out.push(parsed);
  }
  return out;
}

export async function expireOrCancelUserSubscriptionsD1(
  db: D1Database,
  userId: string,
  nextStatus: 'expired' | 'cancelled'
): Promise<void> {
  const res = await db
    .prepare(`SELECT payload_json FROM edge_subscriptions WHERE user_id = ?1 AND status = 'active'`)
    .bind(userId)
    .all<{ payload_json: string }>();
  if (res.results.length === 0) return;

  const stmts: D1PreparedStatement[] = [];
  for (const row of res.results) {
    const parsed = safeJsonParse<UserSubscription>(row.payload_json);
    if (!parsed) continue;
    const updated: UserSubscription = { ...parsed, status: nextStatus };
    stmts.push(
      db
        .prepare(
          `UPDATE edge_subscriptions
           SET status = ?1, payload_json = ?2, synced_to_firestore = 1
           WHERE id = ?3`
        )
        .bind(nextStatus, JSON.stringify(updated), parsed.id)
    );
  }
  if (stmts.length > 0) {
    await db.batch(stmts);
  }
}

export async function checkUserHasActiveSubscriptionKeyless(
  db: D1Database,
  userClient: FirestoreRestClient,
  uid: string,
  nowMs: number = Date.now()
): Promise<{
  active: boolean;
  activeSubscription: UserSubscription | null;
  activePackageId?: string | null;
  reason?: string;
}> {
  const d1Sub = await getActiveSubscriptionD1(db, uid, nowMs);

  const restStatus = await checkUserHasActiveSubscriptionRest(userClient, uid, nowMs).catch(() => ({
    active: false,
    activeSubscription: null as UserSubscription | null,
    activePackageId: null as string | null,
    reason: 'FIRESTORE_UNAVAILABLE',
    firestoreReachable: false
  }));

  if (restStatus.active) {
    if (restStatus.activeSubscription) {
      await upsertSubscriptionD1(db, restStatus.activeSubscription, true).catch(() => undefined);
    }
    const activeSubscription = restStatus.activeSubscription || d1Sub;
    return {
      active: true,
      activeSubscription,
      activePackageId:
        activeSubscription?.packageId || restStatus.activePackageId || null
    };
  }

  if (restStatus.firestoreReachable !== false) {
    if (d1Sub) {
      await expireOrCancelUserSubscriptionsD1(db, uid, 'cancelled').catch(() => undefined);
    }
    return {
      active: false,
      activeSubscription: null,
      activePackageId: null,
      reason: 'NO_ACTIVE_SUBSCRIPTION'
    };
  }

  if (d1Sub && new Date(d1Sub.expiresAt).getTime() > nowMs && d1Sub.status === 'active') {
    return {
      active: true,
      activeSubscription: d1Sub,
      activePackageId: d1Sub.packageId || null,
      reason: 'D1_EDGE_FALLBACK'
    };
  }

  return {
    active: false,
    activeSubscription: null,
    activePackageId: null,
    reason: 'NO_ACTIVE_SUBSCRIPTION'
  };
}

export async function resolveUserPackageAccessKeyless(
  db: D1Database,
  userClient: FirestoreRestClient,
  authUser: DecodedAuthUser,
  env: WorkerEnv,
  nowMs: number = Date.now()
): Promise<{
  access: PackageAccessProfile;
  subCheck: {
    active: boolean;
    activeSubscription: UserSubscription | null;
    activePackageId?: string | null;
    reason?: string;
  };
  complimentaryAccess: ComplimentaryPackageAccess | null;
  freeTrial: FreeTrialAccess | null;
}> {
  if (isOwnerUser(authUser, env)) {
    return {
      access: evaluatePackageAccess({ isOwner: true, nowMs }),
      subCheck: {
        active: true,
        activeSubscription: null,
        activePackageId: 'owner_admin'
      },
      complimentaryAccess: null,
      freeTrial: null
    };
  }

  const [subCheck, cachedPackages, complimentaryAccess, freeTrial] = await Promise.all([
    checkUserHasActiveSubscriptionKeyless(db, userClient, authUser.uid, nowMs),
    listPackagesCacheD1(db),
    getComplimentaryAccessForUserKeyless(db, userClient, authUser.uid, nowMs),
    getFreeTrialStatusKeyless(db, userClient, authUser, env, nowMs)
  ]);

  const resolvedPackageId =
    subCheck.activeSubscription?.packageId ||
    subCheck.activePackageId ||
    (isComplimentaryAccessActive(complimentaryAccess, nowMs) ? complimentaryAccess!.packageId : null);
  const packageObj = resolvedPackageId
    ? cachedPackages.find(p => p.id === resolvedPackageId) ||
      INITIAL_PACKAGES.find(p => p.id === resolvedPackageId) ||
      null
    : null;

  const access = evaluatePackageAccess({
    isOwner: false,
    activeSubscription: subCheck.activeSubscription,
    activePackageId: subCheck.activeSubscription?.packageId || subCheck.activePackageId || null,
    packageObj,
    hasActiveFallback: subCheck.active,
    complimentaryAccess,
    freeTrial,
    nowMs
  });

  return { access, subCheck, complimentaryAccess, freeTrial };
}

// --- 5. Exam Attempts, Results & Leaderboard ---

export type StoredExamAttempt = ExamAttempt & { resolvedQuestionIds?: string[] };

export interface DesignatedModelTestLock {
  userId: string;
  examId: string;
  attemptId: string;
  status: 'in_progress' | 'submitted' | 'timed_out';
  createdAt: string;
  updatedAt: string;
}

const ensuredDesignatedLockDbs = new WeakSet<D1Database>();

export async function ensureDesignatedModelTestLocksTableD1(db: D1Database): Promise<void> {
  if (ensuredDesignatedLockDbs.has(db)) return;
  const stmts = [
    `CREATE TABLE IF NOT EXISTS edge_designated_model_test_locks (
       user_id TEXT NOT NULL,
       exam_id TEXT NOT NULL,
       attempt_id TEXT NOT NULL,
       status TEXT NOT NULL DEFAULT 'in_progress',
       created_at TEXT NOT NULL,
       updated_at TEXT NOT NULL,
       PRIMARY KEY (user_id, exam_id)
     )`,
    `CREATE INDEX IF NOT EXISTS idx_designated_locks_attempt
       ON edge_designated_model_test_locks (attempt_id)`
  ];
  for (const sql of stmts) {
    await db.prepare(sql).run().catch(() => undefined);
  }
  ensuredDesignatedLockDbs.add(db);
}

export async function getDesignatedModelTestLockD1(
  db: D1Database,
  userId: string,
  examId: string
): Promise<DesignatedModelTestLock | null> {
  await ensureDesignatedModelTestLocksTableD1(db);
  const row = await db
    .prepare(
      `SELECT user_id, exam_id, attempt_id, status, created_at, updated_at
       FROM edge_designated_model_test_locks
       WHERE user_id = ?1 AND exam_id = ?2`
    )
    .bind(userId, examId)
    .first<{
      user_id: string;
      exam_id: string;
      attempt_id: string;
      status: 'in_progress' | 'submitted' | 'timed_out';
      created_at: string;
      updated_at: string;
    }>();
  if (!row) return null;
  return {
    userId: row.user_id,
    examId: row.exam_id,
    attemptId: row.attempt_id,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export async function hasCompletedDesignatedExamResultD1(
  db: D1Database,
  userId: string,
  examId: string
): Promise<boolean> {
  const row = await db
    .prepare(`SELECT id FROM edge_exam_results WHERE user_id = ?1 AND exam_id = ?2 LIMIT 1`)
    .bind(userId, examId)
    .first<{ id: string }>();
  return Boolean(row?.id);
}

export async function acquireDesignatedModelTestLockD1(
  db: D1Database,
  params: { userId: string; examId: string; attemptId: string; nowIso: string }
): Promise<
  | { acquired: true; lock: DesignatedModelTestLock }
  | { acquired: false; reason: 'ALREADY_COMPLETED' | 'LOCKED'; lock: DesignatedModelTestLock | null }
> {
  await ensureDesignatedModelTestLocksTableD1(db);
  const hasPriorResult = await hasCompletedDesignatedExamResultD1(db, params.userId, params.examId);
  if (hasPriorResult) {
    return { acquired: false, reason: 'ALREADY_COMPLETED', lock: null };
  }

  await db
    .prepare(
      `INSERT INTO edge_designated_model_test_locks (
         user_id, exam_id, attempt_id, status, created_at, updated_at
       ) VALUES (?1, ?2, ?3, 'in_progress', ?4, ?4)
       ON CONFLICT(user_id, exam_id) DO NOTHING`
    )
    .bind(params.userId, params.examId, params.attemptId, params.nowIso)
    .run();

  const currentLock = await getDesignatedModelTestLockD1(db, params.userId, params.examId);
  if (!currentLock) {
    return { acquired: false, reason: 'LOCKED', lock: null };
  }
  if (currentLock.attemptId === params.attemptId && currentLock.status === 'in_progress') {
    return { acquired: true, lock: currentLock };
  }
  return {
    acquired: false,
    reason: currentLock.status === 'in_progress' ? 'LOCKED' : 'ALREADY_COMPLETED',
    lock: currentLock
  };
}

export async function releaseDesignatedModelTestLockD1(
  db: D1Database,
  userId: string,
  examId: string,
  attemptId: string
): Promise<void> {
  await ensureDesignatedModelTestLocksTableD1(db);
  await db
    .prepare(
      `DELETE FROM edge_designated_model_test_locks
       WHERE user_id = ?1 AND exam_id = ?2 AND attempt_id = ?3 AND status = 'in_progress'`
    )
    .bind(userId, examId, attemptId)
    .run();
}

export async function markDesignatedAttemptTimedOutD1(
  db: D1Database,
  params: { userId: string; examId: string; attempt: StoredExamAttempt; nowIso: string }
): Promise<void> {
  await ensureDesignatedModelTestLocksTableD1(db);
  const updatedAttempt: StoredExamAttempt = {
    ...params.attempt,
    status: 'timed_out',
    submittedTime: params.attempt.submittedTime || params.nowIso,
    lastSavedAt: params.nowIso
  };
  await db.batch([
    db
      .prepare(
        `UPDATE edge_exam_attempts
         SET status = 'timed_out', submitted_time = ?1, last_saved_at = ?1, payload_json = ?2, synced_to_firestore = 0
         WHERE id = ?3 AND status = 'in_progress'`
      )
      .bind(updatedAttempt.submittedTime!, JSON.stringify(updatedAttempt), params.attempt.id),
    db
      .prepare(
        `UPDATE edge_designated_model_test_locks
         SET status = 'timed_out', updated_at = ?1
         WHERE user_id = ?2 AND exam_id = ?3 AND attempt_id = ?4`
      )
      .bind(params.nowIso, params.userId, params.examId, params.attempt.id)
  ]);
}

export async function insertExamAttemptD1(
  db: D1Database,
  attempt: StoredExamAttempt,
  auditEntry?: AuditLog
): Promise<void> {
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO edge_exam_attempts (
           id, exam_id, user_id, status, start_time, deadline_time, last_saved_at, submitted_time, payload_json, synced_to_firestore
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, ?8, 0)`
      )
      .bind(
        attempt.id,
        attempt.examId,
        attempt.userId,
        attempt.status,
        attempt.startTime,
        attempt.deadlineTime,
        attempt.lastSavedAt,
        JSON.stringify(attempt)
      )
  ];

  if (auditEntry) {
    statements.push(
      db
        .prepare(
          `INSERT INTO edge_audit_logs (id, user_id, action, timestamp, payload_json, synced_to_firestore)
           VALUES (?1, ?2, ?3, ?4, ?5, 0)`
        )
        .bind(auditEntry.id, auditEntry.userId, auditEntry.action, auditEntry.timestamp, JSON.stringify(auditEntry))
    );
  }

  await db.batch(statements);
}

export async function getExamAttemptD1(db: D1Database, attemptId: string): Promise<StoredExamAttempt | null> {
  const row = await db
    .prepare(`SELECT payload_json FROM edge_exam_attempts WHERE id = ?1`)
    .bind(attemptId)
    .first<{ payload_json: string }>();
  return row ? safeJsonParse<StoredExamAttempt>(row.payload_json) : null;
}

export async function updateExamAttemptProgressD1(
  db: D1Database,
  attempt: StoredExamAttempt
): Promise<void> {
  await db
    .prepare(
      `UPDATE edge_exam_attempts
       SET last_saved_at = ?1, payload_json = ?2
       WHERE id = ?3 AND user_id = ?4 AND status = 'in_progress'`
    )
    .bind(attempt.lastSavedAt, JSON.stringify(attempt), attempt.id, attempt.userId)
    .run();
}

export async function commitExamSubmissionD1(
  db: D1Database,
  params: {
    attempt: StoredExamAttempt;
    result: ExamResult;
    leaderboardEntry?: LeaderboardEntry | null;
    auditEntry: AuditLog;
  }
): Promise<void> {
  const { attempt, result, leaderboardEntry, auditEntry } = params;
  const lockStatus = attempt.status === 'timed_out' ? 'timed_out' : 'submitted';
  const submittedAt = attempt.submittedTime || attempt.lastSavedAt;
  const batchStatements: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE edge_exam_attempts
         SET status = ?1, submitted_time = ?2, last_saved_at = ?2, payload_json = ?3, synced_to_firestore = 0
         WHERE id = ?4 AND status = 'in_progress'`
      )
      .bind(attempt.status, submittedAt, JSON.stringify(attempt), attempt.id),
    db
      .prepare(
        `INSERT INTO edge_exam_results (
           id, attempt_id, exam_id, user_id, submitted_at, final_score, payload_json, synced_to_firestore
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0)`
      )
      .bind(
        result.id,
        result.attemptId,
        result.examId,
        result.userId,
        result.submittedAt,
        result.finalScore,
        JSON.stringify(result)
      ),
    db
      .prepare(
        `INSERT INTO edge_audit_logs (id, user_id, action, timestamp, payload_json, synced_to_firestore)
         VALUES (?1, ?2, ?3, ?4, ?5, 0)`
      )
      .bind(auditEntry.id, auditEntry.userId, auditEntry.action, auditEntry.timestamp, JSON.stringify(auditEntry))
  ];

  if (leaderboardEntry) {
    batchStatements.push(
      db
        .prepare(
          `INSERT INTO edge_leaderboard (
             id, user_id, exam_id, score, time_spent_seconds, completed_at, payload_json, synced_to_firestore
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0)
           ON CONFLICT(id) DO UPDATE SET
             score = excluded.score,
             time_spent_seconds = excluded.time_spent_seconds,
             completed_at = excluded.completed_at,
             payload_json = excluded.payload_json,
             synced_to_firestore = 0`
        )
        .bind(
          leaderboardEntry.id,
          leaderboardEntry.userId,
          leaderboardEntry.examId,
          leaderboardEntry.score,
          leaderboardEntry.timeSpentSeconds,
          leaderboardEntry.completedAt,
          JSON.stringify(leaderboardEntry)
        )
    );
  }

  if (isDesignatedFixedModelTest(attempt.examId)) {
    await ensureDesignatedModelTestLocksTableD1(db);
    batchStatements.push(
      db
        .prepare(
          `INSERT INTO edge_designated_model_test_locks (
             user_id, exam_id, attempt_id, status, created_at, updated_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?5)
           ON CONFLICT(user_id, exam_id) DO UPDATE SET
             attempt_id = excluded.attempt_id,
             status = excluded.status,
             updated_at = excluded.updated_at`
        )
        .bind(attempt.userId, attempt.examId, attempt.id, lockStatus, submittedAt)
    );
  }

  await db.batch(batchStatements);
}

export async function listExamResultsByUserD1(db: D1Database, userId: string): Promise<ExamResult[]> {
  const res = await db
    .prepare(`SELECT payload_json FROM edge_exam_results WHERE user_id = ?1 ORDER BY submitted_at DESC`)
    .bind(userId)
    .all<{ payload_json: string }>();
  const out: ExamResult[] = [];
  for (const row of res.results) {
    const parsed = safeJsonParse<ExamResult>(row.payload_json);
    if (parsed) out.push(parsed);
  }
  return out;
}

export async function listAllExamResultsD1(db: D1Database): Promise<ExamResult[]> {
  const res = await db
    .prepare(`SELECT payload_json FROM edge_exam_results ORDER BY submitted_at DESC`)
    .all<{ payload_json: string }>();
  const out: ExamResult[] = [];
  for (const row of res.results) {
    const parsed = safeJsonParse<ExamResult>(row.payload_json);
    if (parsed) out.push(parsed);
  }
  return out;
}

export async function listUnsyncedExamResultsD1(db: D1Database, limit = 100): Promise<ExamResult[]> {
  const res = await db
    .prepare(`SELECT payload_json FROM edge_exam_results WHERE synced_to_firestore = 0 ORDER BY submitted_at ASC LIMIT ?1`)
    .bind(limit)
    .all<{ payload_json: string }>();
  const out: ExamResult[] = [];
  for (const row of res.results) {
    const parsed = safeJsonParse<ExamResult>(row.payload_json);
    if (parsed) out.push(parsed);
  }
  return out;
}

export async function markExamResultsSyncedD1(db: D1Database, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    const placeholders = chunk.map((_, idx) => `?${idx + 1}`).join(', ');
    await db
      .prepare(`UPDATE edge_exam_results SET synced_to_firestore = 1 WHERE id IN (${placeholders})`)
      .bind(...chunk)
      .run();
  }
}

export async function listUnsyncedExamAttemptsD1(db: D1Database, limit = 100): Promise<StoredExamAttempt[]> {
  const res = await db
    .prepare(`SELECT payload_json FROM edge_exam_attempts WHERE synced_to_firestore = 0 ORDER BY start_time ASC LIMIT ?1`)
    .bind(limit)
    .all<{ payload_json: string }>();
  const out: StoredExamAttempt[] = [];
  for (const row of res.results) {
    const parsed = safeJsonParse<StoredExamAttempt>(row.payload_json);
    if (parsed) out.push(parsed);
  }
  return out;
}

export async function markExamAttemptsSyncedD1(db: D1Database, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    const placeholders = chunk.map((_, idx) => `?${idx + 1}`).join(', ');
    await db
      .prepare(`UPDATE edge_exam_attempts SET synced_to_firestore = 1 WHERE id IN (${placeholders})`)
      .bind(...chunk)
      .run();
  }
}

export async function listLeaderboardEntriesD1(db: D1Database, examId?: string): Promise<LeaderboardEntry[]> {
  const res =
    examId && examId !== 'all'
      ? await db
          .prepare(
            `SELECT payload_json FROM edge_leaderboard WHERE exam_id = ?1 ORDER BY score DESC, time_spent_seconds ASC LIMIT 100`
          )
          .bind(examId)
          .all<{ payload_json: string }>()
      : await db
          .prepare(`SELECT payload_json FROM edge_leaderboard ORDER BY score DESC, time_spent_seconds ASC LIMIT 100`)
          .all<{ payload_json: string }>();

  const out: LeaderboardEntry[] = [];
  for (const row of res.results) {
    const parsed = safeJsonParse<LeaderboardEntry>(row.payload_json);
    if (parsed) out.push(parsed);
  }
  return out;
}

export async function listUnsyncedLeaderboardD1(db: D1Database, limit = 100): Promise<LeaderboardEntry[]> {
  const res = await db
    .prepare(`SELECT payload_json FROM edge_leaderboard WHERE synced_to_firestore = 0 ORDER BY completed_at ASC LIMIT ?1`)
    .bind(limit)
    .all<{ payload_json: string }>();
  const out: LeaderboardEntry[] = [];
  for (const row of res.results) {
    const parsed = safeJsonParse<LeaderboardEntry>(row.payload_json);
    if (parsed) out.push(parsed);
  }
  return out;
}

export async function markLeaderboardSyncedD1(db: D1Database, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    const placeholders = chunk.map((_, idx) => `?${idx + 1}`).join(', ');
    await db
      .prepare(`UPDATE edge_leaderboard SET synced_to_firestore = 1 WHERE id IN (${placeholders})`)
      .bind(...chunk)
      .run();
  }
}

export async function upsertLeaderboardEntriesFromFirestoreD1(
  db: D1Database,
  entries: LeaderboardEntry[]
): Promise<number> {
  if (entries.length === 0) return 0;
  let upserted = 0;
  const stmts: D1PreparedStatement[] = [];
  for (const entry of entries) {
    if (!entry?.id || !entry?.examId) continue;
    const completedAt = String(entry.completedAt || '');
    stmts.push(
      db
        .prepare(
          `INSERT INTO edge_leaderboard (
             id, user_id, exam_id, score, time_spent_seconds, completed_at, payload_json, synced_to_firestore
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1)
           ON CONFLICT(id) DO UPDATE SET
             user_id = excluded.user_id,
             exam_id = excluded.exam_id,
             score = excluded.score,
             time_spent_seconds = excluded.time_spent_seconds,
             completed_at = excluded.completed_at,
             payload_json = excluded.payload_json,
             synced_to_firestore = 1
           WHERE edge_leaderboard.synced_to_firestore = 1
             AND excluded.completed_at >= edge_leaderboard.completed_at`
        )
        .bind(
          entry.id,
          String(entry.userId || ''),
          entry.examId,
          Number(entry.score ?? 0),
          Number(entry.timeSpentSeconds ?? 0),
          completedAt,
          JSON.stringify(entry)
        )
    );
    upserted++;
  }
  for (let i = 0; i < stmts.length; i += 40) {
    await db.batch(stmts.slice(i, i + 40));
  }
  return upserted;
}

export function normalizeSubscriptionDoc(
  raw: Record<string, unknown> & { id: string },
  fallbackIso: string
): UserSubscription {
  return {
    ...(raw as unknown as Omit<UserSubscription, 'id'>),
    id: raw.id,
    activatedAt: timestampToIso(raw.activatedAt) || fallbackIso,
    expiresAt: timestampToIso(raw.expiresAt) || new Date(0).toISOString(),
    createdAt: timestampToIso(raw.createdAt) || fallbackIso
  };
}

export async function upsertPackagesCacheD1(
  db: D1Database,
  packages: SubscriptionPackage[],
  nowIso: string = new Date().toISOString()
): Promise<void> {
  if (packages.length === 0) return;
  try {
    const stmts: D1PreparedStatement[] = packages.map(pkg =>
      db
        .prepare(
          `INSERT INTO edge_packages_cache (id, display_order, is_active, payload_json, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5)
           ON CONFLICT(id) DO UPDATE SET
             display_order = excluded.display_order,
             is_active = excluded.is_active,
             payload_json = excluded.payload_json,
             updated_at = excluded.updated_at`
        )
        .bind(
          pkg.id,
          Number.isFinite(Number(pkg.displayOrder)) ? Number(pkg.displayOrder) : 99,
          pkg.isActive ? 1 : 0,
          JSON.stringify(pkg),
          pkg.updatedAt || nowIso
        )
    );
    for (let i = 0; i < stmts.length; i += 40) {
      await db.batch(stmts.slice(i, i + 40));
    }
  } catch {
    // Gracefully skip if running against older migrations (0001-0004)
  }
}

export async function listPackagesCacheD1(db: D1Database): Promise<SubscriptionPackage[]> {
  try {
    const res = await db
      .prepare(`SELECT payload_json FROM edge_packages_cache ORDER BY display_order ASC, id ASC`)
      .all<{ payload_json: string }>();
    const out: SubscriptionPackage[] = [];
    for (const row of res.results) {
      const parsed = safeJsonParse<SubscriptionPackage>(row.payload_json);
      if (parsed && parsed.id) out.push(parsed);
    }
    return out;
  } catch {
    return [];
  }
}

// --- 6. Persistent Subject Practice Progress, Cycle Queue & Favourites ---

interface PracticeQuestionRow {
  id: string;
  subject_id: string;
  question_bn: string;
  question_en: string;
  options_bn_json: string;
  options_en_json: string;
  legal_reference: string;
  difficulty: 'easy' | 'medium' | 'hard';
  status: 'draft' | 'reviewed' | 'published';
  is_demo_sample: number;
  created_at: string;
  updated_at: string;
}

function rowToPracticeSanitizedQuestion(row: PracticeQuestionRow): SubjectPracticeQueueItem {
  let optionsBn: string[] = [];
  let optionsEn: string[] = [];
  try {
    optionsBn = JSON.parse(row.options_bn_json) as string[];
  } catch {
    optionsBn = [];
  }
  try {
    optionsEn = JSON.parse(row.options_en_json) as string[];
  } catch {
    optionsEn = [];
  }
  return {
    id: row.id,
    subjectId: row.subject_id,
    bankType: 'general',
    sourceType: 'general',
    questionBn: row.question_bn,
    questionEn: row.question_en || row.question_bn,
    optionsBn,
    optionsEn: optionsEn.length === 4 ? optionsEn : optionsBn,
    legalReference: row.legal_reference || '',
    difficulty: row.difficulty,
    status: row.status,
    isDemoSample: row.is_demo_sample === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function parseJsonStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? Array.from(new Set(parsed.map(item => String(item ?? '').trim()).filter(Boolean)))
      : [];
  } catch {
    return [];
  }
}

function isMissingD1SchemaError(err: unknown): boolean {
  const msg = String((err as { message?: string })?.message || err || '');
  return /no such table|no such column/i.test(msg);
}

const ensuredPhase2Dbs = new WeakSet<D1Database>();

export async function ensurePhase2TablesD1(db: D1Database): Promise<void> {
  if (ensuredPhase2Dbs.has(db)) return;
  const statements = [
    db.prepare(
      `CREATE TABLE IF NOT EXISTS edge_subject_practice_progress (
         user_id TEXT NOT NULL,
         subject_id TEXT NOT NULL,
         question_id TEXT NOT NULL,
         last_selected_option INTEGER NOT NULL,
         is_correct INTEGER NOT NULL,
         first_answered_at TEXT NOT NULL,
         last_answered_at TEXT NOT NULL,
         attempt_count INTEGER NOT NULL DEFAULT 1,
         PRIMARY KEY (user_id, question_id)
       )`
    ),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_practice_progress_user_sub
         ON edge_subject_practice_progress (user_id, subject_id, last_answered_at DESC)`
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS edge_subject_practice_cycles (
         user_id TEXT NOT NULL,
         subject_id TEXT NOT NULL,
         cycle_number INTEGER NOT NULL DEFAULT 1,
         answered_ids_json TEXT NOT NULL DEFAULT '[]',
         updated_at TEXT NOT NULL,
         PRIMARY KEY (user_id, subject_id)
       )`
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS edge_favourite_questions (
         user_id TEXT NOT NULL,
         question_id TEXT NOT NULL,
         subject_id TEXT NOT NULL DEFAULT '',
         created_at TEXT NOT NULL,
         PRIMARY KEY (user_id, question_id)
       )`
    ),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_favourites_user_sub
         ON edge_favourite_questions (user_id, subject_id, created_at DESC)`
    )
  ];
  for (const stmt of statements) {
    await stmt.run();
  }
  ensuredPhase2Dbs.add(db);
}

export async function getSubjectPracticeProgressSummaryD1(
  db: D1Database,
  userId: string
): Promise<{
  subjects: SubjectPracticeProgressSummary[];
  overall: { totalPublished: number; uniqueAnswered: number; percentage: number };
}> {
  const publishedRes = await db
    .prepare(
      `SELECT subject_id, COUNT(*) AS cnt
       FROM question_bank_cache
       WHERE status = 'published'
       GROUP BY subject_id`
    )
    .all<{ subject_id: string; cnt: number }>();

  const publishedMap = new Map<string, number>();
  for (const row of publishedRes.results) {
    if (row.subject_id) {
      publishedMap.set(row.subject_id, Number(row.cnt ?? 0));
    }
  }

  const uniqueMap = new Map<string, { uniqueAnswered: number; correctCount: number }>();
  const cycleMap = new Map<string, { cycleNumber: number; answeredIds: string[] }>();

  const readUserStats = async () => {
    const [progressRes, cycleRes] = await Promise.all([
      db
        .prepare(
          `SELECT q.subject_id AS subject_id,
                  COUNT(DISTINCT p.question_id) AS unique_cnt,
                  COALESCE(SUM(CASE WHEN p.is_correct = 1 THEN 1 ELSE 0 END), 0) AS correct_cnt
           FROM edge_subject_practice_progress p
           INNER JOIN question_bank_cache q
             ON q.id = p.question_id AND q.status = 'published'
           WHERE p.user_id = ?1
           GROUP BY q.subject_id`
        )
        .bind(userId)
        .all<{ subject_id: string; unique_cnt: number; correct_cnt: number }>(),
      db
        .prepare(
          `SELECT subject_id, cycle_number, answered_ids_json
           FROM edge_subject_practice_cycles
           WHERE user_id = ?1`
        )
        .bind(userId)
        .all<{ subject_id: string; cycle_number: number; answered_ids_json: string }>()
    ]);
    return { progressRes, cycleRes };
  };

  try {
    let stats;
    try {
      stats = await readUserStats();
    } catch (err) {
      if (!isMissingD1SchemaError(err)) throw err;
      await ensurePhase2TablesD1(db);
      stats = await readUserStats();
    }

    for (const row of stats.progressRes.results) {
      uniqueMap.set(row.subject_id, {
        uniqueAnswered: Number(row.unique_cnt ?? 0),
        correctCount: Number(row.correct_cnt ?? 0)
      });
    }
    for (const row of stats.cycleRes.results) {
      cycleMap.set(row.subject_id, {
        cycleNumber: Math.max(1, Number(row.cycle_number ?? 1)),
        answeredIds: parseJsonStringArray(row.answered_ids_json)
      });
    }
  } catch {
    // Gracefully return zero progress if a legacy read-only test harness blocks DDL
  }

  const subjects: SubjectPracticeProgressSummary[] = [];
  let totalPublishedAll = 0;
  let totalUniqueAll = 0;

  for (const sub of INITIAL_SUBJECTS) {
    const totalPublished = publishedMap.get(sub.id) ?? 0;
    const prog = uniqueMap.get(sub.id);
    const uniqueAnswered = Math.min(totalPublished, prog?.uniqueAnswered ?? 0);
    const correctCount = Math.min(uniqueAnswered, prog?.correctCount ?? 0);
    const cycle = cycleMap.get(sub.id);
    const cycleNumber = cycle?.cycleNumber ?? 1;
    const cycleAnsweredCount = Math.min(totalPublished, cycle?.answeredIds.length ?? 0);
    const cycleRemainingCount = Math.max(0, totalPublished - cycleAnsweredCount);
    const percentage =
      totalPublished > 0 ? Math.min(100, Math.round((uniqueAnswered / totalPublished) * 100)) : 0;

    totalPublishedAll += totalPublished;
    totalUniqueAll += uniqueAnswered;

    subjects.push({
      subjectId: sub.id,
      totalPublished,
      uniqueAnswered,
      correctCount,
      percentage,
      cycleNumber,
      cycleAnsweredCount,
      cycleRemainingCount
    });
  }

  return {
    subjects,
    overall: {
      totalPublished: totalPublishedAll,
      uniqueAnswered: totalUniqueAll,
      percentage:
        totalPublishedAll > 0
          ? Math.min(100, Math.round((totalUniqueAll / totalPublishedAll) * 100))
          : 0
    }
  };
}

export async function getSubjectPracticeQueueD1(
  db: D1Database,
  userId: string,
  subjectId: string,
  limit?: number
): Promise<{
  subjectId: string;
  questions: SubjectPracticeQueueItem[];
  totalPublished: number;
  uniqueAnsweredCount: number;
  cycleNumber: number;
  cycleAnsweredCount: number;
  cycleRemainingCount: number;
  isCycleComplete: boolean;
}> {
  const allRows = await db
    .prepare(
      `SELECT id, subject_id, question_bn, question_en,
              options_bn_json, options_en_json, legal_reference,
              difficulty, status, is_demo_sample, created_at, updated_at
       FROM question_bank_cache
       WHERE subject_id = ?1 AND status = 'published'
       ORDER BY id ASC`
    )
    .bind(subjectId)
    .all<PracticeQuestionRow>();

  const readUserQueueMeta = async () =>
    Promise.all([
      db
        .prepare(
          `SELECT p.question_id
           FROM edge_subject_practice_progress p
           INNER JOIN question_bank_cache q
             ON q.id = p.question_id AND q.status = 'published'
           WHERE p.user_id = ?1 AND q.subject_id = ?2`
        )
        .bind(userId, subjectId)
        .all<{ question_id: string }>(),
      db
        .prepare(
          `SELECT cycle_number, answered_ids_json
           FROM edge_subject_practice_cycles
           WHERE user_id = ?1 AND subject_id = ?2`
        )
        .bind(userId, subjectId)
        .first<{ cycle_number: number; answered_ids_json: string }>()
    ]);

  let uniqueRows: D1Result<{ question_id: string }> = { results: [], success: true, meta: {} };
  let cycleRow: { cycle_number: number; answered_ids_json: string } | null = null;
  try {
    [uniqueRows, cycleRow] = await readUserQueueMeta();
  } catch (err) {
    if (!isMissingD1SchemaError(err)) throw err;
    await ensurePhase2TablesD1(db);
    [uniqueRows, cycleRow] = await readUserQueueMeta();
  }

  const publishedIds = new Set(allRows.results.map(r => r.id));
  const rawCycleIds = parseJsonStringArray(cycleRow?.answered_ids_json);
  const activeCycleAnsweredSet = new Set(rawCycleIds.filter(id => publishedIds.has(id)));
  const unansweredRows = allRows.results.filter(r => !activeCycleAnsweredSet.has(r.id));
  const sliced =
    limit !== undefined && limit > 0 ? unansweredRows.slice(0, limit) : unansweredRows;

  const totalPublished = allRows.results.length;
  const cycleAnsweredCount = activeCycleAnsweredSet.size;
  const cycleRemainingCount = Math.max(0, totalPublished - cycleAnsweredCount);
  const uniqueAnsweredCount = Math.min(totalPublished, uniqueRows.results.length);

  return {
    subjectId,
    questions: sliced.map(rowToPracticeSanitizedQuestion),
    totalPublished,
    uniqueAnsweredCount,
    cycleNumber: Math.max(1, Number(cycleRow?.cycle_number ?? 1)),
    cycleAnsweredCount,
    cycleRemainingCount,
    isCycleComplete: totalPublished > 0 && unansweredRows.length === 0
  };
}

export async function recordSubjectPracticeAnswerD1(
  db: D1Database,
  params: {
    userId: string;
    subjectId: string;
    questionId: string;
    selectedOption: number;
    isCorrect: boolean;
    nowIso: string;
  }
): Promise<SubjectPracticeProgressSummary | undefined> {
  const { userId, subjectId, questionId, selectedOption, isCorrect, nowIso } = params;

  const executeWrite = async () => {
    const existingCycle = await db
      .prepare(
        `SELECT cycle_number, answered_ids_json
         FROM edge_subject_practice_cycles
         WHERE user_id = ?1 AND subject_id = ?2`
      )
      .bind(userId, subjectId)
      .first<{ cycle_number: number; answered_ids_json: string }>();

    const nextCycleNumber = Math.max(1, Number(existingCycle?.cycle_number ?? 1));
    const cycleIds = parseJsonStringArray(existingCycle?.answered_ids_json);
    if (!cycleIds.includes(questionId)) {
      cycleIds.push(questionId);
    }

    await db.batch([
      db
        .prepare(
          `INSERT INTO edge_subject_practice_progress (
             user_id, subject_id, question_id, last_selected_option, is_correct,
             first_answered_at, last_answered_at, attempt_count
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, 1)
           ON CONFLICT(user_id, question_id) DO UPDATE SET
             subject_id = excluded.subject_id,
             last_answered_at = excluded.last_answered_at,
             attempt_count = edge_subject_practice_progress.attempt_count + 1,
             last_selected_option = excluded.last_selected_option,
             is_correct = excluded.is_correct`
        )
        .bind(userId, subjectId, questionId, selectedOption, isCorrect ? 1 : 0, nowIso),
      db
        .prepare(
          `INSERT INTO edge_subject_practice_cycles (
             user_id, subject_id, cycle_number, answered_ids_json, updated_at
           ) VALUES (?1, ?2, ?3, ?4, ?5)
           ON CONFLICT(user_id, subject_id) DO UPDATE SET
             answered_ids_json = excluded.answered_ids_json,
             updated_at = excluded.updated_at`
        )
        .bind(userId, subjectId, nextCycleNumber, JSON.stringify(cycleIds), nowIso)
    ]);
  };

  try {
    await executeWrite();
  } catch (err) {
    if (!isMissingD1SchemaError(err)) throw err;
    await ensurePhase2TablesD1(db);
    await executeWrite();
  }

  const summary = await getSubjectPracticeProgressSummaryD1(db, userId);
  return summary.subjects.find(s => s.subjectId === subjectId);
}

export async function restartSubjectPracticeCycleD1(
  db: D1Database,
  params: { userId: string; subjectId: string; nowIso: string }
): Promise<{ cycleNumber: number }> {
  const executeRestart = async () => {
    const existing = await db
      .prepare(
        `SELECT cycle_number FROM edge_subject_practice_cycles
         WHERE user_id = ?1 AND subject_id = ?2`
      )
      .bind(params.userId, params.subjectId)
      .first<{ cycle_number: number }>();

    const nextCycle = Math.max(1, Number(existing?.cycle_number ?? 1)) + 1;
    await db
      .prepare(
        `INSERT INTO edge_subject_practice_cycles (
           user_id, subject_id, cycle_number, answered_ids_json, updated_at
         ) VALUES (?1, ?2, ?3, '[]', ?4)
         ON CONFLICT(user_id, subject_id) DO UPDATE SET
           cycle_number = excluded.cycle_number,
           answered_ids_json = '[]',
           updated_at = excluded.updated_at`
      )
      .bind(params.userId, params.subjectId, nextCycle, params.nowIso)
      .run();

    return { cycleNumber: nextCycle };
  };

  try {
    return await executeRestart();
  } catch (err) {
    if (!isMissingD1SchemaError(err)) throw err;
    await ensurePhase2TablesD1(db);
    return executeRestart();
  }
}

interface FavBaseRow {
  question_id: string;
  subject_id: string;
  created_at: string;
}

interface JoinedGeneralFavRow extends PracticeQuestionRow {
  correct_option_index: number | null;
  explanation_bn: string | null;
  explanation_en: string | null;
  key_legal_reference: string | null;
}

interface JoinedPyqFavRow {
  id: string;
  exam_year: number;
  subject_id: string;
  question_bn: string;
  question_en: string;
  options_bn_json: string;
  options_en_json: string;
  legal_reference: string;
  difficulty: 'easy' | 'medium' | 'hard';
  status: 'draft' | 'reviewed' | 'published';
  created_at: string;
  updated_at: string;
  correct_option_index: number | null;
  explanation_bn: string | null;
  explanation_en: string | null;
  key_legal_reference: string | null;
}

interface JoinedSnapshotFavRow {
  question_id: string;
  exam_year: number | null;
  subject_id: string;
  payload_json: string;
  created_at: string;
  correct_option_index: number | null;
  explanation_bn: string | null;
  explanation_en: string | null;
  key_legal_reference: string | null;
}

export async function resolveQuestionForFavouriteD1(
  db: D1Database,
  questionId: string
): Promise<{ id: string; subjectId: string; status: string; bankType: 'general' | 'previous_year' | 'snapshot'; examYear?: number } | null> {
  const gen = await db
    .prepare(`SELECT id, subject_id, status FROM question_bank_cache WHERE id = ?1`)
    .bind(questionId)
    .first<{ id: string; subject_id: string; status: string }>();
  if (gen) {
    return { id: gen.id, subjectId: gen.subject_id, status: gen.status, bankType: 'general' };
  }

  try {
    const pyq = await db
      .prepare(`SELECT id, subject_id, status, exam_year FROM previous_year_questions_cache WHERE id = ?1`)
      .bind(questionId)
      .first<{ id: string; subject_id: string; status: string; exam_year: number }>();
    if (pyq) {
      return {
        id: pyq.id,
        subjectId: pyq.subject_id,
        status: pyq.status,
        bankType: 'previous_year',
        examYear: Number(pyq.exam_year)
      };
    }
  } catch {
    // Table may not exist in minimal pre-0004 harnesses
  }

  try {
    const snap = await db
      .prepare(
        `SELECT question_id, subject_id, exam_year FROM edge_exam_question_snapshots WHERE question_id = ?1 LIMIT 1`
      )
      .bind(questionId)
      .first<{ question_id: string; subject_id: string; exam_year: number | null }>();
    if (snap) {
      return {
        id: snap.question_id,
        subjectId: snap.subject_id,
        status: 'published',
        bankType: 'snapshot',
        ...(snap.exam_year ? { examYear: Number(snap.exam_year) } : {})
      };
    }
  } catch {
    // Table may not exist in minimal harnesses
  }

  return null;
}

export async function listFavouriteQuestionsD1(
  db: D1Database,
  userId: string,
  subjectId?: string
): Promise<FavouriteQuestionItem[]> {
  const hasSubject = Boolean(subjectId && subjectId !== 'all');

  const fetchFavRows = async () =>
    db
      .prepare(
        `SELECT question_id, subject_id, created_at
         FROM edge_favourite_questions
         WHERE user_id = ?1
         ORDER BY created_at DESC, question_id ASC`
      )
      .bind(userId)
      .all<FavBaseRow>();

  let favRes: D1Result<FavBaseRow>;
  try {
    favRes = await fetchFavRows();
  } catch (err) {
    if (!isMissingD1SchemaError(err)) throw err;
    await ensurePhase2TablesD1(db);
    favRes = await fetchFavRows();
  }

  if (favRes.results.length === 0) return [];
  const favIds = Array.from(new Set(favRes.results.map(r => r.question_id)));

  // Hydrate from all 3 sources: General QB, PYQ QB (2012+), and Exam Snapshots
  const hydratedMap = new Map<
    string,
    {
      bankType: 'general' | 'previous_year' | 'snapshot';
      examYear?: number;
      question: FavouriteQuestionItem['question'];
    }
  >();

  for (let i = 0; i < favIds.length; i += 80) {
    const chunk = favIds.slice(i, i + 80);
    const placeholders = chunk.map((_, idx) => `?${idx + 1}`).join(', ');

    // 1. General Question Bank
    const genRes = await db
      .prepare(
        `SELECT q.id, q.subject_id, q.question_bn, q.question_en,
                q.options_bn_json, q.options_en_json, q.legal_reference,
                q.difficulty, q.status, q.is_demo_sample, q.created_at, q.updated_at,
                k.correct_option_index, k.explanation_bn, k.explanation_en,
                k.legal_reference AS key_legal_reference
         FROM question_bank_cache q
         LEFT JOIN question_keys_cache k ON k.question_id = q.id
         WHERE q.id IN (${placeholders}) AND q.status = 'published'`
      )
      .bind(...chunk)
      .all<JoinedGeneralFavRow>();

    for (const row of genRes.results) {
      const base = rowToPracticeSanitizedQuestion(row);
      const rawCorrect = row.correct_option_index;
      const correctOptionIndex =
        typeof rawCorrect === 'number' && Number.isInteger(rawCorrect) && rawCorrect >= 0 && rawCorrect <= 3
          ? rawCorrect
          : 0;
      hydratedMap.set(row.id, {
        bankType: 'general',
        question: {
          ...base,
          legalReference: base.legalReference || row.key_legal_reference || '',
          correctOptionIndex,
          explanationBn: row.explanation_bn || '',
          explanationEn: row.explanation_en || row.explanation_bn || ''
        }
      });
    }

    // 2. Previous Year Question Bank (for IDs not found in General QB)
    const missingForPyq = chunk.filter(id => !hydratedMap.has(id));
    if (missingForPyq.length > 0) {
      try {
        const pyqPlaceholders = missingForPyq.map((_, idx) => `?${idx + 1}`).join(', ');
        const pyqRes = await db
          .prepare(
            `SELECT p.id, p.exam_year, p.subject_id, p.question_bn, p.question_en,
                    p.options_bn_json, p.options_en_json, p.legal_reference,
                    p.difficulty, p.status, p.created_at, p.updated_at,
                    k.correct_option_index, k.explanation_bn, k.explanation_en,
                    k.legal_reference AS key_legal_reference
             FROM previous_year_questions_cache p
             LEFT JOIN previous_year_question_keys_cache k ON k.question_id = p.id
             WHERE p.id IN (${pyqPlaceholders}) AND p.status = 'published'`
          )
          .bind(...missingForPyq)
          .all<JoinedPyqFavRow>();

        for (const row of pyqRes.results) {
          const optionsBn = parseJsonStringArray(row.options_bn_json);
          const optionsEnRaw = parseJsonStringArray(row.options_en_json);
          const optionsEn = optionsEnRaw.length === 4 ? optionsEnRaw : optionsBn;
          const rawCorrect = row.correct_option_index;
          const correctOptionIndex =
            typeof rawCorrect === 'number' && Number.isInteger(rawCorrect) && rawCorrect >= 0 && rawCorrect <= 3
              ? rawCorrect
              : 0;
          hydratedMap.set(row.id, {
            bankType: 'previous_year',
            examYear: Number(row.exam_year),
            question: {
              id: row.id,
              subjectId: row.subject_id,
              bankType: 'previous_year',
              sourceType: 'previous_year',
              examYear: Number(row.exam_year),
              questionBn: row.question_bn,
              questionEn: row.question_en || row.question_bn,
              optionsBn,
              optionsEn,
              legalReference: row.legal_reference || row.key_legal_reference || '',
              difficulty: row.difficulty,
              status: 'published',
              isDemoSample: false,
              createdAt: row.created_at,
              updatedAt: row.updated_at,
              correctOptionIndex,
              explanationBn: row.explanation_bn || '',
              explanationEn: row.explanation_en || row.explanation_bn || ''
            }
          });
        }
      } catch {
        // Ignore if PYQ tables unavailable
      }
    }

    // 3. Immutable Exam Question Snapshots (for any snapshot-only IDs)
    const missingForSnap = chunk.filter(id => !hydratedMap.has(id));
    if (missingForSnap.length > 0) {
      try {
        const snapPlaceholders = missingForSnap.map((_, idx) => `?${idx + 1}`).join(', ');
        const snapRes = await db
          .prepare(
            `SELECT s.question_id, s.exam_year, s.subject_id, s.payload_json, s.created_at,
                    k.correct_option_index, k.explanation_bn, k.explanation_en,
                    k.legal_reference AS key_legal_reference
             FROM edge_exam_question_snapshots s
             LEFT JOIN edge_exam_question_key_snapshots k ON k.snapshot_id = s.snapshot_id
             WHERE s.question_id IN (${snapPlaceholders})`
          )
          .bind(...missingForSnap)
          .all<JoinedSnapshotFavRow>();

        for (const row of snapRes.results) {
          if (hydratedMap.has(row.question_id)) continue;
          const payload = safeJsonParse<Record<string, unknown>>(row.payload_json) || {};
          const optionsBn = Array.isArray(payload.optionsBn) ? payload.optionsBn.map(String) : [];
          const optionsEnRaw = Array.isArray(payload.optionsEn) ? payload.optionsEn.map(String) : [];
          const rawCorrect = row.correct_option_index;
          const correctOptionIndex =
            typeof rawCorrect === 'number' && Number.isInteger(rawCorrect) && rawCorrect >= 0 && rawCorrect <= 3
              ? rawCorrect
              : 0;
          const examYear = row.exam_year ? Number(row.exam_year) : undefined;
          hydratedMap.set(row.question_id, {
            bankType: examYear ? 'previous_year' : 'snapshot',
            ...(examYear ? { examYear } : {}),
            question: {
              id: row.question_id,
              subjectId: row.subject_id || String(payload.subjectId || ''),
              bankType: examYear ? 'previous_year' : 'general',
              sourceType: examYear ? 'previous_year' : 'general',
              ...(examYear ? { examYear } : {}),
              questionBn: String(payload.questionBn || ''),
              questionEn: String(payload.questionEn || payload.questionBn || ''),
              optionsBn,
              optionsEn: optionsEnRaw.length === 4 ? optionsEnRaw : optionsBn,
              legalReference: String(payload.legalReference || row.key_legal_reference || ''),
              difficulty:
                payload.difficulty === 'easy' || payload.difficulty === 'hard' ? payload.difficulty : 'medium',
              status: 'published',
              isDemoSample: false,
              createdAt: String(payload.createdAt || row.created_at),
              updatedAt: String(payload.updatedAt || row.created_at),
              correctOptionIndex,
              explanationBn: row.explanation_bn || '',
              explanationEn: row.explanation_en || row.explanation_bn || ''
            }
          });
        }
      } catch {
        // Ignore if snapshot tables unavailable
      }
    }
  }

  const out: FavouriteQuestionItem[] = [];
  for (const fav of favRes.results) {
    const resolved = hydratedMap.get(fav.question_id);
    if (!resolved) continue;
    if (hasSubject && resolved.question.subjectId !== subjectId) continue;
    out.push({
      questionId: fav.question_id,
      subjectId: resolved.question.subjectId,
      createdAt: fav.created_at,
      bankType: resolved.bankType,
      ...(resolved.examYear ? { examYear: resolved.examYear } : {}),
      question: resolved.question
    });
  }
  return out;
}

export async function addFavouriteQuestionD1(
  db: D1Database,
  params: { userId: string; questionId: string; subjectId: string; nowIso: string }
): Promise<void> {
  const execInsert = async () => {
    await db
      .prepare(
        `INSERT INTO edge_favourite_questions (user_id, question_id, subject_id, created_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(user_id, question_id) DO UPDATE SET
           subject_id = excluded.subject_id`
      )
      .bind(params.userId, params.questionId, params.subjectId, params.nowIso)
      .run();
  };
  try {
    await execInsert();
  } catch (err) {
    if (!isMissingD1SchemaError(err)) throw err;
    await ensurePhase2TablesD1(db);
    await execInsert();
  }
}

export async function removeFavouriteQuestionD1(
  db: D1Database,
  params: { userId: string; questionId: string }
): Promise<boolean> {
  const execDelete = async () => {
    const res = await db
      .prepare(
        `DELETE FROM edge_favourite_questions
         WHERE user_id = ?1 AND question_id = ?2`
      )
      .bind(params.userId, params.questionId)
      .run();
    return Number(res.meta?.changes ?? 0) > 0;
  };
  try {
    return await execDelete();
  } catch (err) {
    if (!isMissingD1SchemaError(err)) throw err;
    await ensurePhase2TablesD1(db);
    return execDelete();
  }
}

// =========================================================================
// 7. UNIVERSAL 72-HOUR FREE TRIAL STORE (Anti-Tamper, Anti-Repeat-Email)
// =========================================================================

export interface D1FreeTrialRow {
  uid: string;
  normalized_email: string;
  registered_at: string;
  activated_at: string;
  expires_at: string;
  status: string;
  trial_granted: number;
  denial_reason: string | null;
  synced_to_firestore: number;
  created_at: string;
  updated_at: string;
}

export function normalizeTrialEmail(rawEmail?: string | null): string {
  return typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
}

export async function ensureFreeTrialsTableD1(db: D1Database): Promise<void> {
  const stmts = [
    `CREATE TABLE IF NOT EXISTS edge_free_trials (
       uid TEXT PRIMARY KEY,
       normalized_email TEXT NOT NULL DEFAULT '',
       registered_at TEXT NOT NULL,
       activated_at TEXT NOT NULL,
       expires_at TEXT NOT NULL,
       status TEXT NOT NULL DEFAULT 'active',
       trial_granted INTEGER NOT NULL DEFAULT 1,
       denial_reason TEXT,
       synced_to_firestore INTEGER NOT NULL DEFAULT 0,
       created_at TEXT NOT NULL,
       updated_at TEXT NOT NULL
     )`,
    `CREATE INDEX IF NOT EXISTS idx_edge_free_trials_synced_updated
     ON edge_free_trials (synced_to_firestore, updated_at DESC)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_edge_free_trials_granted_email
     ON edge_free_trials (normalized_email)
     WHERE trial_granted = 1 AND normalized_email != ''`
  ];
  for (const sql of stmts) {
    await db.prepare(sql).run().catch(() => undefined);
  }
}

function rowToFreeTrialAccess(row: D1FreeTrialRow, nowMs: number): FreeTrialAccess {
  if (!row.trial_granted) {
    return createIneligibleFreeTrialSummary(
      'ineligible',
      row.denial_reason || 'TRIAL_ALREADY_USED'
    );
  }
  return buildFreeTrialAccessSummary({
    registeredAt: row.registered_at,
    activatedAt: row.activated_at,
    expiresAt: row.expires_at,
    trialGranted: true,
    denialReason: row.denial_reason,
    nowMs
  });
}

function firestoreDocToFreeTrialRow(
  doc: Record<string, unknown> & { id: string },
  fallbackUid: string
): D1FreeTrialRow | null {
  const uid = typeof doc.uid === 'string' && doc.uid.trim() ? doc.uid.trim() : doc.id || fallbackUid;
  const registeredAt = timestampToIso(doc.registeredAt) || (typeof doc.registeredAt === 'string' ? doc.registeredAt : undefined);
  const activatedAt = timestampToIso(doc.activatedAt) || (typeof doc.activatedAt === 'string' ? doc.activatedAt : undefined) || registeredAt;
  const expiresAt = timestampToIso(doc.expiresAt) || (typeof doc.expiresAt === 'string' ? doc.expiresAt : undefined);
  if (!registeredAt || !activatedAt || !expiresAt) {
    return null;
  }
  const normalizedEmail = normalizeTrialEmail(
    typeof doc.normalizedEmail === 'string' ? doc.normalizedEmail : ''
  );
  const trialGranted = doc.trialGranted !== false ? 1 : 0;
  const expiresMs = Date.parse(expiresAt);
  const status =
    trialGranted === 1 && Number.isFinite(expiresMs) && expiresMs > Date.now()
      ? 'active'
      : 'expired';
  const createdAt =
    timestampToIso(doc.createdAt) ||
    (typeof doc.createdAt === 'string' ? doc.createdAt : undefined) ||
    registeredAt;
  const updatedAt =
    timestampToIso(doc.updatedAt) ||
    (typeof doc.updatedAt === 'string' ? doc.updatedAt : undefined) ||
    createdAt;
  return {
    uid,
    normalized_email: normalizedEmail,
    registered_at: registeredAt,
    activated_at: activatedAt,
    expires_at: expiresAt,
    status,
    trial_granted: trialGranted,
    denial_reason: typeof doc.denialReason === 'string' && doc.denialReason ? doc.denialReason : null,
    synced_to_firestore: 1,
    created_at: createdAt,
    updated_at: updatedAt
  };
}

export async function upsertFreeTrialRowD1(db: D1Database, row: D1FreeTrialRow): Promise<void> {
  await ensureFreeTrialsTableD1(db);
  await db
    .prepare(
      `INSERT INTO edge_free_trials (
         uid, normalized_email, registered_at, activated_at, expires_at,
         status, trial_granted, denial_reason, synced_to_firestore, created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
       ON CONFLICT(uid) DO UPDATE SET
         status = CASE
           WHEN edge_free_trials.trial_granted = 1 THEN excluded.status
           ELSE edge_free_trials.status
         END,
         synced_to_firestore = MAX(edge_free_trials.synced_to_firestore, excluded.synced_to_firestore),
         updated_at = excluded.updated_at`
    )
    .bind(
      row.uid,
      row.normalized_email,
      row.registered_at,
      row.activated_at,
      row.expires_at,
      row.status,
      row.trial_granted,
      row.denial_reason,
      row.synced_to_firestore,
      row.created_at,
      row.updated_at
    )
    .run();
}

export async function listUnsyncedFreeTrialsD1(
  db: D1Database,
  limit = 100
): Promise<D1FreeTrialRow[]> {
  try {
    const res = await db
      .prepare(
        `SELECT uid, normalized_email, registered_at, activated_at, expires_at,
                status, trial_granted, denial_reason, synced_to_firestore, created_at, updated_at
         FROM edge_free_trials
         WHERE synced_to_firestore = 0
         ORDER BY updated_at ASC
         LIMIT ?1`
      )
      .bind(Math.max(1, Math.min(200, limit)))
      .all<D1FreeTrialRow>();
    return res.results;
  } catch (err) {
    if (isMissingD1SchemaError(err)) {
      await ensureFreeTrialsTableD1(db);
      return [];
    }
    throw err;
  }
}

// =========================================================================
// 9. STUDENT PROFILES, TRIAL MODEL TESTS, ADMIN EXAM STATS & SYLLABUS
// =========================================================================

export interface StudentProfileD1Record {
  uid: string;
  studentId: string;
  name: string;
  email: string;
  phone: string;
  photoUrl: string;
  registeredAt: string;
  updatedAt: string;
}

const ensuredStudentProfileDbs = new WeakSet<D1Database>();
const ensuredTrialModelTestDbs = new WeakSet<D1Database>();
const ensuredSyllabusCompletionDbs = new WeakSet<D1Database>();

export async function ensureStudentProfileTablesD1(db: D1Database): Promise<void> {
  if (ensuredStudentProfileDbs.has(db)) return;
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS edge_student_profiles (
           uid TEXT PRIMARY KEY,
           student_id TEXT NOT NULL UNIQUE,
           name TEXT NOT NULL DEFAULT '',
           email TEXT NOT NULL DEFAULT '',
           phone TEXT NOT NULL DEFAULT '',
           photo_url TEXT NOT NULL DEFAULT '',
           registered_at TEXT NOT NULL,
           updated_at TEXT NOT NULL
         )`
      )
      .run();
    await db
      .prepare(
        `CREATE INDEX IF NOT EXISTS idx_student_profiles_student_id ON edge_student_profiles (student_id)`
      )
      .run()
      .catch(() => undefined);
    ensuredStudentProfileDbs.add(db);
  } catch {
    // Ignore in read-only test harnesses
  }
}

export function generateCandidateStudentIdFromUid(uid: string, offset = 0): string {
  const input = offset === 0 ? uid : `${uid}#${offset}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const sixDigits = 100000 + ((hash >>> 0) % 900000);
  return `SPB-${sixDigits}`;
}

export async function resolveOrProvisionStudentProfileD1(
  db: D1Database,
  params: {
    uid: string;
    name?: string;
    email?: string;
    phone?: string;
    photoUrl?: string;
    registeredAt?: string;
    nowIso?: string;
  }
): Promise<StudentProfileD1Record> {
  await ensureStudentProfileTablesD1(db);
  const nowIso = params.nowIso || new Date().toISOString();
  const existing = await db
    .prepare(`SELECT * FROM edge_student_profiles WHERE uid = ?1`)
    .bind(params.uid)
    .first<{
      uid: string;
      student_id: string;
      name: string;
      email: string;
      phone: string;
      photo_url: string;
      registered_at: string;
      updated_at: string;
    }>()
    .catch(() => null);

  if (existing) {
    const nextName = existing.name || (params.name || '').trim() || 'শিক্ষার্থী';
    const nextEmail = existing.email || (params.email || '').trim();
    const nextPhone = existing.phone || (params.phone || '').trim();
    const nextPhotoUrl = existing.photo_url || (params.photoUrl || '').trim();
    if (
      nextName !== existing.name ||
      nextEmail !== existing.email ||
      nextPhone !== existing.phone ||
      nextPhotoUrl !== existing.photo_url
    ) {
      await db
        .prepare(
          `UPDATE edge_student_profiles
           SET name = ?1, email = ?2, phone = ?3, photo_url = ?4, updated_at = ?5
           WHERE uid = ?6`
        )
        .bind(nextName, nextEmail, nextPhone, nextPhotoUrl, nowIso, params.uid)
        .run()
        .catch(() => undefined);
    }
    return {
      uid: existing.uid,
      studentId: existing.student_id,
      name: nextName,
      email: nextEmail,
      phone: nextPhone,
      photoUrl: nextPhotoUrl,
      registeredAt: existing.registered_at || params.registeredAt || nowIso,
      updatedAt: existing.updated_at || nowIso
    };
  }

  const cleanName = (params.name || '').trim() || 'শিক্ষার্থী';
  const cleanEmail = (params.email || '').trim();
  const cleanPhone = (params.phone || '').trim();
  const cleanPhotoUrl = (params.photoUrl || '').trim();
  const registeredAt = params.registeredAt || nowIso;

  for (let attempt = 0; attempt < 10; attempt++) {
    const candidateId = generateCandidateStudentIdFromUid(params.uid, attempt);
    try {
      await db
        .prepare(
          `INSERT INTO edge_student_profiles (
             uid, student_id, name, email, phone, photo_url, registered_at, updated_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
        )
        .bind(
          params.uid,
          candidateId,
          cleanName,
          cleanEmail,
          cleanPhone,
          cleanPhotoUrl,
          registeredAt,
          nowIso
        )
        .run();
      return {
        uid: params.uid,
        studentId: candidateId,
        name: cleanName,
        email: cleanEmail,
        phone: cleanPhone,
        photoUrl: cleanPhotoUrl,
        registeredAt,
        updatedAt: nowIso
      };
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        const raced = await db
          .prepare(`SELECT * FROM edge_student_profiles WHERE uid = ?1`)
          .bind(params.uid)
          .first<{
            uid: string;
            student_id: string;
            name: string;
            email: string;
            phone: string;
            photo_url: string;
            registered_at: string;
            updated_at: string;
          }>()
          .catch(() => null);
        if (raced) {
          return {
            uid: raced.uid,
            studentId: raced.student_id,
            name: raced.name,
            email: raced.email,
            phone: raced.phone,
            photoUrl: raced.photo_url,
            registeredAt: raced.registered_at,
            updatedAt: raced.updated_at
          };
        }
        continue;
      }
      throw err;
    }
  }

  const fallbackId = generateCandidateStudentIdFromUid(`${params.uid}_${nowIso}`, 99);
  return {
    uid: params.uid,
    studentId: fallbackId,
    name: cleanName,
    email: cleanEmail,
    phone: cleanPhone,
    photoUrl: cleanPhotoUrl,
    registeredAt,
    updatedAt: nowIso
  };
}

export async function updateStudentProfileD1(
  db: D1Database,
  params: {
    uid: string;
    name?: string;
    phone?: string;
    photoUrl?: string;
    emailFallback?: string;
    nowIso?: string;
  }
): Promise<StudentProfileD1Record> {
  const nowIso = params.nowIso || new Date().toISOString();
  const current = await resolveOrProvisionStudentProfileD1(db, {
    uid: params.uid,
    email: params.emailFallback,
    nowIso
  });

  const nextName = params.name !== undefined ? params.name.trim() : current.name;
  const nextPhone = params.phone !== undefined ? params.phone.trim() : current.phone;
  const nextPhotoUrl = params.photoUrl !== undefined ? params.photoUrl.trim() : current.photoUrl;

  await db
    .prepare(
      `UPDATE edge_student_profiles
       SET name = ?1, phone = ?2, photo_url = ?3, updated_at = ?4
       WHERE uid = ?5`
    )
    .bind(nextName, nextPhone, nextPhotoUrl, nowIso, params.uid)
    .run();

  return {
    ...current,
    name: nextName,
    phone: nextPhone,
    photoUrl: nextPhotoUrl,
    updatedAt: nowIso
  };
}

export async function listStudentProfilesMapD1(
  db: D1Database
): Promise<Map<string, StudentProfileD1Record>> {
  const map = new Map<string, StudentProfileD1Record>();
  try {
    await ensureStudentProfileTablesD1(db);
    const res = await db
      .prepare(`SELECT * FROM edge_student_profiles ORDER BY updated_at DESC LIMIT 1000`)
      .all<{
        uid: string;
        student_id: string;
        name: string;
        email: string;
        phone: string;
        photo_url: string;
        registered_at: string;
        updated_at: string;
      }>();
    for (const r of res.results) {
      map.set(r.uid, {
        uid: r.uid,
        studentId: r.student_id,
        name: r.name || '',
        email: r.email || '',
        phone: r.phone || '',
        photoUrl: r.photo_url || '',
        registeredAt: r.registered_at || '',
        updatedAt: r.updated_at || ''
      });
    }
  } catch {
    // Ignore in legacy test schemas
  }
  return map;
}

export async function ensureTrialModelTestTablesD1(db: D1Database): Promise<void> {
  if (ensuredTrialModelTestDbs.has(db)) return;
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS edge_trial_exam_config (
           id TEXT PRIMARY KEY,
           exam_ids_json TEXT NOT NULL DEFAULT '[]',
           max_attempts INTEGER NOT NULL DEFAULT 3,
           updated_at TEXT NOT NULL,
           updated_by TEXT NOT NULL DEFAULT ''
         )`
      )
      .run();
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS edge_trial_exam_reservations (
           user_id TEXT NOT NULL,
           exam_id TEXT NOT NULL,
           attempt_id TEXT NOT NULL,
           status TEXT NOT NULL DEFAULT 'in_progress',
           created_at TEXT NOT NULL,
           updated_at TEXT NOT NULL,
           PRIMARY KEY (user_id, exam_id)
         )`
      )
      .run();
    await db
      .prepare(
        `CREATE INDEX IF NOT EXISTS idx_trial_exam_reservations_user ON edge_trial_exam_reservations (user_id, status)`
      )
      .run()
      .catch(() => undefined);
    ensuredTrialModelTestDbs.add(db);
  } catch {
    // Ignore in read-only test harnesses
  }
}

export async function getTrialModelTestsConfigD1(
  db: D1Database,
  firestoreClient?: FirestoreRestClient | null
): Promise<TrialModelTestsConfig> {
  await ensureTrialModelTestTablesD1(db);
  try {
    const row = await db
      .prepare(`SELECT exam_ids_json, max_attempts, updated_at, updated_by FROM edge_trial_exam_config WHERE id = 'default'`)
      .first<{
        exam_ids_json: string;
        max_attempts: number;
        updated_at: string;
        updated_by: string;
      }>();
    if (row) {
      const examIds = parseJsonStringArray(row.exam_ids_json).slice(0, MAX_TRIAL_MODEL_TESTS);
      return {
        examIds,
        maxAttempts: Math.max(1, Number(row.max_attempts || MAX_TRIAL_MODEL_TESTS)),
        updatedAt: row.updated_at || '',
        updatedBy: row.updated_by || ''
      };
    }
  } catch {
    // Fallback to Firestore if available
  }

  if (firestoreClient) {
    try {
      const fsDoc = await firestoreClient.getDocument<Record<string, unknown>>('config', 'trialModelTests');
      if (fsDoc) {
        const rawSource = Array.isArray(fsDoc.examIds)
          ? fsDoc.examIds
          : Array.isArray(fsDoc.selectedExamIds)
          ? fsDoc.selectedExamIds
          : [];
        const rawIds = Array.from(new Set(rawSource.map(id => String(id ?? '').trim()).filter(Boolean)));
        const cfg: TrialModelTestsConfig = {
          examIds: rawIds.slice(0, MAX_TRIAL_MODEL_TESTS),
          maxAttempts: MAX_TRIAL_MODEL_TESTS,
          updatedAt: timestampToIso(fsDoc.updatedAt) || String(fsDoc.updatedAt || ''),
          updatedBy: String(fsDoc.updatedBy || '')
        };
        await saveTrialModelTestsConfigD1(db, {
          examIds: cfg.examIds,
          updatedBy: cfg.updatedBy || '',
          nowIso: cfg.updatedAt || new Date().toISOString()
        }).catch(() => undefined);
        return cfg;
      }
    } catch {
      // Ignore permission denied on non-owner config read
    }
  }

  return {
    examIds: [],
    maxAttempts: MAX_TRIAL_MODEL_TESTS,
    updatedAt: '',
    updatedBy: ''
  };
}

export async function saveTrialModelTestsConfigD1(
  db: D1Database,
  params: { examIds: string[]; updatedBy: string; nowIso: string }
): Promise<TrialModelTestsConfig> {
  await ensureTrialModelTestTablesD1(db);
  const cleaned = Array.from(
    new Set(params.examIds.map(id => String(id ?? '').trim()).filter(Boolean))
  ).slice(0, MAX_TRIAL_MODEL_TESTS);
  await db
    .prepare(
      `INSERT INTO edge_trial_exam_config (id, exam_ids_json, max_attempts, updated_at, updated_by)
       VALUES ('default', ?1, ?2, ?3, ?4)
       ON CONFLICT(id) DO UPDATE SET
         exam_ids_json = excluded.exam_ids_json,
         max_attempts = excluded.max_attempts,
         updated_at = excluded.updated_at,
         updated_by = excluded.updated_by`
    )
    .bind(JSON.stringify(cleaned), MAX_TRIAL_MODEL_TESTS, params.nowIso, params.updatedBy)
    .run();
  return {
    examIds: cleaned,
    maxAttempts: MAX_TRIAL_MODEL_TESTS,
    updatedAt: params.nowIso,
    updatedBy: params.updatedBy
  };
}

export async function pruneExamFromTrialConfigD1(
  db: D1Database,
  examId: string,
  updatedBy: string,
  nowIso: string,
  ownerClient?: FirestoreRestClient | null
): Promise<TrialModelTestsConfig | null> {
  const current = await getTrialModelTestsConfigD1(db, ownerClient);
  if (!current.examIds.includes(examId)) return null;
  const nextIds = current.examIds.filter(id => id !== examId);
  const nextConfig = await saveTrialModelTestsConfigD1(db, {
    examIds: nextIds,
    updatedBy,
    nowIso
  });
  if (ownerClient) {
    await ownerClient
      .setDocument('config', 'trialModelTests', {
        examIds: nextConfig.examIds,
        selectedExamIds: nextConfig.examIds,
        maxAttempts: nextConfig.maxAttempts,
        updatedAt: nowIso,
        updatedBy
      })
      .catch(() => undefined);
  }
  return nextConfig;
}

export interface TrialExamReservationRecord {
  userId: string;
  examId: string;
  attemptId: string;
  status: 'in_progress' | 'submitted' | 'timed_out';
  createdAt: string;
  updatedAt: string;
}

export async function listTrialExamReservationsForUserD1(
  db: D1Database,
  userId: string
): Promise<TrialExamReservationRecord[]> {
  await ensureTrialModelTestTablesD1(db);
  try {
    const res = await db
      .prepare(
        `SELECT user_id, exam_id, attempt_id, status, created_at, updated_at
         FROM edge_trial_exam_reservations
         WHERE user_id = ?1
         ORDER BY created_at ASC`
      )
      .bind(userId)
      .all<{
        user_id: string;
        exam_id: string;
        attempt_id: string;
        status: 'in_progress' | 'submitted' | 'timed_out';
        created_at: string;
        updated_at: string;
      }>();
    return res.results.map(r => ({
      userId: r.user_id,
      examId: r.exam_id,
      attemptId: r.attempt_id,
      status: r.status,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  } catch {
    return [];
  }
}

export async function getTrialModelTestStatusD1(
  db: D1Database,
  userId: string,
  firestoreClient?: FirestoreRestClient | null
): Promise<TrialModelTestStatus> {
  const [config, reservations] = await Promise.all([
    getTrialModelTestsConfigD1(db, firestoreClient),
    listTrialExamReservationsForUserD1(db, userId)
  ]);
  const maxAttempts = config.maxAttempts || MAX_TRIAL_MODEL_TESTS;
  const attemptsUsed = reservations.length;
  const attemptsRemaining = Math.max(0, maxAttempts - attemptsUsed);
  const inProgress = reservations.find(r => r.status === 'in_progress');
  return {
    selectedExamIds: config.examIds,
    maxAttempts,
    attemptsUsed,
    attemptsRemaining,
    attemptedExamIds: reservations.map(r => r.examId),
    inProgressExamId: inProgress?.examId || null
  };
}

export async function acquireTrialExamReservationD1(
  db: D1Database,
  params: {
    userId: string;
    examId: string;
    attemptId: string;
    maxAttempts?: number;
    nowIso: string;
  }
): Promise<{
  acquired: boolean;
  reason?: 'LIMIT_REACHED' | 'ALREADY_ATTEMPTED' | 'IN_PROGRESS';
  existingAttemptId?: string;
}> {
  await ensureTrialModelTestTablesD1(db);
  const maxAttempts = Math.max(1, params.maxAttempts ?? MAX_TRIAL_MODEL_TESTS);

  const existingForExam = await db
    .prepare(
      `SELECT attempt_id, status FROM edge_trial_exam_reservations
       WHERE user_id = ?1 AND exam_id = ?2`
    )
    .bind(params.userId, params.examId)
    .first<{ attempt_id: string; status: string }>();

  if (existingForExam) {
    if (existingForExam.status === 'in_progress') {
      return {
        acquired: false,
        reason: 'IN_PROGRESS',
        existingAttemptId: existingForExam.attempt_id
      };
    }
    return {
      acquired: false,
      reason: 'ALREADY_ATTEMPTED',
      existingAttemptId: existingForExam.attempt_id
    };
  }

  const countRow = await db
    .prepare(`SELECT COUNT(*) AS cnt FROM edge_trial_exam_reservations WHERE user_id = ?1`)
    .bind(params.userId)
    .first<{ cnt: number }>();
  if (Number(countRow?.cnt ?? 0) >= maxAttempts) {
    return { acquired: false, reason: 'LIMIT_REACHED' };
  }

  await db
    .prepare(
      `INSERT INTO edge_trial_exam_reservations (
         user_id, exam_id, attempt_id, status, created_at, updated_at
       ) VALUES (?1, ?2, ?3, 'in_progress', ?4, ?4)
       ON CONFLICT(user_id, exam_id) DO NOTHING`
    )
    .bind(params.userId, params.examId, params.attemptId, params.nowIso)
    .run();

  const [afterRow, afterCount] = await Promise.all([
    db
      .prepare(
        `SELECT attempt_id, status FROM edge_trial_exam_reservations WHERE user_id = ?1 AND exam_id = ?2`
      )
      .bind(params.userId, params.examId)
      .first<{ attempt_id: string; status: string }>(),
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM edge_trial_exam_reservations WHERE user_id = ?1`)
      .bind(params.userId)
      .first<{ cnt: number }>()
  ]);

  if (!afterRow || afterRow.attempt_id !== params.attemptId) {
    return {
      acquired: false,
      reason: afterRow?.status === 'in_progress' ? 'IN_PROGRESS' : 'ALREADY_ATTEMPTED',
      existingAttemptId: afterRow?.attempt_id
    };
  }

  if (Number(afterCount?.cnt ?? 0) > maxAttempts) {
    await db
      .prepare(
        `DELETE FROM edge_trial_exam_reservations
         WHERE user_id = ?1 AND exam_id = ?2 AND attempt_id = ?3`
      )
      .bind(params.userId, params.examId, params.attemptId)
      .run()
      .catch(() => undefined);
    return { acquired: false, reason: 'LIMIT_REACHED' };
  }

  return { acquired: true };
}

export async function markTrialExamReservationStatusD1(
  db: D1Database,
  params: { userId: string; examId: string; status: 'submitted' | 'timed_out'; nowIso: string }
): Promise<void> {
  await ensureTrialModelTestTablesD1(db);
  await db
    .prepare(
      `UPDATE edge_trial_exam_reservations
       SET status = ?1, updated_at = ?2
       WHERE user_id = ?3 AND exam_id = ?4`
    )
    .bind(params.status, params.nowIso, params.userId, params.examId)
    .run()
    .catch(() => undefined);
}

export async function releaseTrialExamReservationD1(
  db: D1Database,
  userId: string,
  examId: string,
  attemptId: string
): Promise<void> {
  await ensureTrialModelTestTablesD1(db);
  await db
    .prepare(
      `DELETE FROM edge_trial_exam_reservations
       WHERE user_id = ?1 AND exam_id = ?2 AND attempt_id = ?3 AND status = 'in_progress'`
    )
    .bind(userId, examId, attemptId)
    .run()
    .catch(() => undefined);
}

export async function listExamAttemptStatsByExamD1(
  db: D1Database
): Promise<Map<string, AdminExamStats>> {
  const stats = new Map<string, AdminExamStats>();
  try {
    const [attemptRes, resultRes] = await Promise.all([
      db
        .prepare(
          `SELECT exam_id,
                  COUNT(*) AS attempt_cnt,
                  COALESCE(SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END), 0) AS in_progress_cnt,
                  COALESCE(SUM(CASE WHEN status = 'timed_out' THEN 1 ELSE 0 END), 0) AS timed_out_cnt
           FROM edge_exam_attempts
           GROUP BY exam_id`
        )
        .all<{ exam_id: string; attempt_cnt: number; in_progress_cnt: number; timed_out_cnt: number }>(),
      db
        .prepare(`SELECT exam_id, payload_json FROM edge_exam_results`)
        .all<{ exam_id: string; payload_json: string }>()
    ]);

    for (const row of attemptRes.results) {
      stats.set(row.exam_id, {
        totalAttempts: Number(row.attempt_cnt || 0),
        completedCount: 0,
        inProgressCount: Number(row.in_progress_cnt || 0),
        timedOutCount: Number(row.timed_out_cnt || 0),
        avgScore: 0,
        passRate: 0,
        highestScore: 0
      });
    }

    const resAcc = new Map<
      string,
      { scoreSum: number; passCount: number; count: number; highest: number }
    >();
    for (const row of resultRes.results) {
      const parsed = safeJsonParse<ExamResult>(row.payload_json);
      if (!parsed) continue;
      const cur = resAcc.get(row.exam_id) || { scoreSum: 0, passCount: 0, count: 0, highest: -Infinity };
      const score = Number(parsed.finalScore ?? 0);
      cur.scoreSum += score;
      if (parsed.passed) cur.passCount += 1;
      if (score > cur.highest) cur.highest = score;
      cur.count += 1;
      resAcc.set(row.exam_id, cur);
    }

    for (const [examId, acc] of resAcc.entries()) {
      const existing = stats.get(examId) || {
        totalAttempts: acc.count,
        completedCount: 0,
        inProgressCount: 0,
        timedOutCount: 0,
        avgScore: 0,
        passRate: 0,
        highestScore: 0
      };
      existing.completedCount = acc.count;
      existing.totalAttempts = Math.max(existing.totalAttempts, acc.count + existing.inProgressCount);
      existing.avgScore = acc.count > 0 ? Math.round((acc.scoreSum / acc.count) * 100) / 100 : 0;
      existing.passRate = acc.count > 0 ? Math.round((acc.passCount / acc.count) * 1000) / 10 : 0;
      existing.highestScore = acc.count > 0 && Number.isFinite(acc.highest) ? acc.highest : 0;
      stats.set(examId, existing);
    }
  } catch {
    // ignore missing schema
  }
  return stats;
}

export async function listExamAttemptsByExamD1(
  db: D1Database,
  examId: string,
  limit = 200
): Promise<AdminExamAttemptSummary[]> {
  const safeLimit = Math.max(1, Math.min(500, limit));
  const [attemptRes, resultRes] = await Promise.all([
    db
      .prepare(
        `SELECT payload_json FROM edge_exam_attempts
         WHERE exam_id = ?1
         ORDER BY start_time DESC
         LIMIT ?2`
      )
      .bind(examId, safeLimit)
      .all<{ payload_json: string }>()
      .catch(() => ({ results: [] as Array<{ payload_json: string }> })),
    db
      .prepare(
        `SELECT payload_json FROM edge_exam_results
         WHERE exam_id = ?1
         ORDER BY submitted_at DESC
         LIMIT ?2`
      )
      .bind(examId, safeLimit)
      .all<{ payload_json: string }>()
      .catch(() => ({ results: [] as Array<{ payload_json: string }> }))
  ]);

  const resultByAttemptId = new Map<string, ExamResult>();
  for (const row of resultRes.results) {
    const parsed = safeJsonParse<ExamResult>(row.payload_json);
    if (parsed?.attemptId) resultByAttemptId.set(parsed.attemptId, parsed);
  }

  const out: AdminExamAttemptSummary[] = [];
  const seenAttemptIds = new Set<string>();
  for (const row of attemptRes.results) {
    const a = safeJsonParse<StoredExamAttempt>(row.payload_json);
    if (!a?.id) continue;
    seenAttemptIds.add(a.id);
    const res = resultByAttemptId.get(a.id);
    out.push({
      attemptId: a.id,
      examId: a.examId,
      userId: a.userId,
      studentName: a.studentName || 'শিক্ষার্থী',
      status: a.status,
      startTime: a.startTime,
      submittedTime: res?.submittedAt || a.submittedTime || null,
      finalScore: res?.finalScore ?? null,
      totalQuestions: res?.totalQuestions ?? null,
      percentage: res?.percentage ?? null,
      passed: res?.passed ?? null,
      timeSpentSeconds: res?.timeSpentSeconds ?? null
    });
  }

  for (const res of resultByAttemptId.values()) {
    if (seenAttemptIds.has(res.attemptId)) continue;
    out.push({
      attemptId: res.attemptId,
      examId: res.examId,
      userId: res.userId,
      studentName: res.studentName || 'শিক্ষার্থী',
      status: 'submitted',
      startTime: res.submittedAt,
      submittedTime: res.submittedAt,
      finalScore: res.finalScore,
      totalQuestions: res.totalQuestions,
      percentage: res.percentage,
      passed: res.passed,
      timeSpentSeconds: res.timeSpentSeconds
    });
  }

  out.sort((a, b) => Date.parse(b.submittedTime || b.startTime) - Date.parse(a.submittedTime || a.startTime));
  return out;
}

export async function hasActiveInProgressExamAttemptsD1(db: D1Database, examId: string): Promise<boolean> {
  try {
    const row = await db
      .prepare(`SELECT id FROM edge_exam_attempts WHERE exam_id = ?1 AND status = 'in_progress' LIMIT 1`)
      .bind(examId)
      .first<{ id: string }>();
    return Boolean(row?.id);
  } catch {
    return false;
  }
}

export async function restoreExamD1(
  db: D1Database,
  examId: string,
  nowIso: string,
  existingExam?: Exam | null
): Promise<Exam | null> {
  const base = existingExam || (await getExamFromCacheD1(db, examId));
  if (!base) return null;
  const restored: Exam = {
    ...base,
    id: examId,
    isDeleted: false,
    deletedAt: null,
    deletedBy: null,
    isActive: false,
    published: false,
    updatedAt: nowIso
  };
  await upsertExamCacheD1(db, restored, nowIso);
  return restored;
}

export async function permanentDeleteExamD1(db: D1Database, examId: string): Promise<void> {
  await db.batch([
    db.prepare(`DELETE FROM edge_exams_cache WHERE id = ?1`).bind(examId),
    db.prepare(`DELETE FROM edge_exam_question_snapshots WHERE exam_id = ?1`).bind(examId),
    db.prepare(`DELETE FROM edge_exam_question_key_snapshots WHERE exam_id = ?1`).bind(examId)
  ]);
}

export async function ensureSyllabusCompletionTableD1(db: D1Database): Promise<void> {
  if (ensuredSyllabusCompletionDbs.has(db)) return;
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS edge_syllabus_completions (
           user_id TEXT NOT NULL,
           item_key TEXT NOT NULL,
           entity_type TEXT NOT NULL,
           entity_id TEXT NOT NULL,
           subject_id TEXT NOT NULL,
           content_category TEXT NOT NULL,
           completed INTEGER NOT NULL DEFAULT 1,
           completed_at TEXT NOT NULL,
           updated_at TEXT NOT NULL,
           PRIMARY KEY (user_id, item_key)
         )`
      )
      .run();
    await db
      .prepare(
        `CREATE INDEX IF NOT EXISTS idx_syllabus_completions_user_subject ON edge_syllabus_completions (user_id, subject_id, completed)`
      )
      .run()
      .catch(() => undefined);
    ensuredSyllabusCompletionDbs.add(db);
  } catch {
    // Ignore in read-only test harnesses
  }
}

export async function listSyllabusCompletionsByUserD1(
  db: D1Database,
  userId: string
): Promise<SyllabusCompletionRecord[]> {
  await ensureSyllabusCompletionTableD1(db);
  try {
    const res = await db
      .prepare(
        `SELECT user_id, item_key, entity_type, entity_id, subject_id, content_category, completed, completed_at, updated_at
         FROM edge_syllabus_completions
         WHERE user_id = ?1
         ORDER BY updated_at DESC`
      )
      .bind(userId)
      .all<{
        user_id: string;
        item_key: string;
        entity_type: SyllabusEntityType;
        entity_id: string;
        subject_id: CanonicalSubjectId;
        content_category: ContentCategoryKey;
        completed: number;
        completed_at: string;
        updated_at: string;
      }>();
    return res.results.map(r => ({
      userId: r.user_id,
      itemKey: r.item_key,
      entityType: r.entity_type,
      entityId: r.entity_id,
      subjectId: r.subject_id,
      contentCategory: r.content_category,
      completed: Number(r.completed) === 1,
      completedAt: r.completed_at,
      updatedAt: r.updated_at
    }));
  } catch {
    return [];
  }
}

export async function upsertSyllabusCompletionD1(
  db: D1Database,
  record: SyllabusCompletionRecord
): Promise<void> {
  await ensureSyllabusCompletionTableD1(db);
  await db
    .prepare(
      `INSERT INTO edge_syllabus_completions (
         user_id, item_key, entity_type, entity_id, subject_id, content_category, completed, completed_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
       ON CONFLICT(user_id, item_key) DO UPDATE SET
         subject_id = excluded.subject_id,
         content_category = excluded.content_category,
         completed = excluded.completed,
         completed_at = excluded.completed_at,
         updated_at = excluded.updated_at`
    )
    .bind(
      record.userId,
      record.itemKey,
      record.entityType,
      record.entityId,
      record.subjectId,
      record.contentCategory,
      record.completed ? 1 : 0,
      record.completedAt,
      record.updatedAt
    )
    .run();
}


export async function markFreeTrialsSyncedD1(db: D1Database, uids: string[]): Promise<void> {
  if (uids.length === 0) return;
  await ensureFreeTrialsTableD1(db);
  for (let i = 0; i < uids.length; i += 80) {
    const chunk = uids.slice(i, i + 80);
    const placeholders = chunk.map((_, idx) => `?${idx + 1}`).join(', ');
    await db
      .prepare(`UPDATE edge_free_trials SET synced_to_firestore = 1 WHERE uid IN (${placeholders})`)
      .bind(...chunk)
      .run();
  }
}

export async function getFreeTrialStatusKeyless(
  db: D1Database,
  userClient: FirestoreRestClient,
  authUser: DecodedAuthUser,
  env: WorkerEnv,
  nowMs: number = Date.now()
): Promise<FreeTrialAccess> {
  if (isOwnerUser(authUser, env)) {
    return createIneligibleFreeTrialSummary('not_applicable', 'OWNER_ADMIN');
  }

  let d1Row: D1FreeTrialRow | null = null;
  try {
    d1Row = await db
      .prepare(
        `SELECT uid, normalized_email, registered_at, activated_at, expires_at,
                status, trial_granted, denial_reason, synced_to_firestore, created_at, updated_at
         FROM edge_free_trials WHERE uid = ?1`
      )
      .bind(authUser.uid)
      .first<D1FreeTrialRow>();
  } catch (err) {
    if (isMissingD1SchemaError(err)) {
      await ensureFreeTrialsTableD1(db);
    } else {
      throw err;
    }
  }

  if (d1Row) {
    return rowToFreeTrialAccess(d1Row, nowMs);
  }

  // Fallback read of Firestore /freeTrials/{uid} (student-readable per firestore.rules)
  try {
    const fsDoc = await userClient.getDocument<Record<string, unknown>>('freeTrials', authUser.uid);
    if (fsDoc) {
      const converted = firestoreDocToFreeTrialRow(fsDoc, authUser.uid);
      if (converted) {
        await upsertFreeTrialRowD1(db, converted).catch(() => undefined);
        return rowToFreeTrialAccess(converted, nowMs);
      }
    }
  } catch {
    // Ignore permission denied / missing collection in isolated D1 tests
  }

  return createIneligibleFreeTrialSummary('ineligible', 'NO_TRIAL_RECORD');
}

async function hasPriorAccountActivityD1(
  db: D1Database,
  userClient: FirestoreRestClient,
  uid: string
): Promise<boolean> {
  const [d1Sub, d1Pay, d1Attempt, d1Result] = await Promise.all([
    db.prepare(`SELECT id FROM edge_subscriptions WHERE user_id = ?1 LIMIT 1`).bind(uid).first<{ id: string }>().catch(() => null),
    db.prepare(`SELECT id FROM edge_payment_requests WHERE user_id = ?1 LIMIT 1`).bind(uid).first<{ id: string }>().catch(() => null),
    db.prepare(`SELECT id FROM edge_exam_attempts WHERE user_id = ?1 LIMIT 1`).bind(uid).first<{ id: string }>().catch(() => null),
    db.prepare(`SELECT id FROM edge_exam_results WHERE user_id = ?1 LIMIT 1`).bind(uid).first<{ id: string }>().catch(() => null)
  ]);

  if (d1Sub || d1Pay || d1Attempt || d1Result) {
    return true;
  }

  const [fsSubs, fsPays, fsResults] = await Promise.all([
    userClient
      .runQuery<Record<string, unknown>>({
        collection: 'subscriptions',
        where: [{ field: 'userId', op: 'EQUAL', value: uid }],
        limit: 1
      })
      .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
    userClient
      .runQuery<Record<string, unknown>>({
        collection: 'paymentRequests',
        where: [{ field: 'userId', op: 'EQUAL', value: uid }],
        limit: 1
      })
      .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
    userClient
      .runQuery<Record<string, unknown>>({
        collection: 'examResults',
        where: [{ field: 'userId', op: 'EQUAL', value: uid }],
        limit: 1
      })
      .catch(() => [] as Array<Record<string, unknown> & { id: string }>)
  ]);

  return fsSubs.length > 0 || fsPays.length > 0 || fsResults.length > 0;
}

export async function provisionOrGetFreeTrialKeyless(
  db: D1Database,
  userClient: FirestoreRestClient,
  authUser: DecodedAuthUser,
  env: WorkerEnv,
  options?: {
    nowMs?: number;
    isNewRegistration?: boolean;
  }
): Promise<FreeTrialAccess> {
  const nowMs = options?.nowMs ?? Date.now();
  if (isOwnerUser(authUser, env)) {
    return createIneligibleFreeTrialSummary('not_applicable', 'OWNER_ADMIN');
  }

  await ensureFreeTrialsTableD1(db);

  // 1. Existing record for this UID in D1 or Firestore -> immutable window, never reset/extend
  const existing = await getFreeTrialStatusKeyless(db, userClient, authUser, env, nowMs);
  if (
    existing.trialGranted ||
    (existing.denialReason && existing.denialReason !== 'NO_TRIAL_RECORD')
  ) {
    return existing;
  }

  const normalizedEmail = normalizeTrialEmail(authUser.email);
  const nowIso = new Date(nowMs).toISOString();

  // 2. Anti-abuse: same email already used its 72-hour trial under another UID
  if (normalizedEmail) {
    const existingEmailRow = await db
      .prepare(
        `SELECT uid FROM edge_free_trials
         WHERE normalized_email = ?1 AND trial_granted = 1
         LIMIT 1`
      )
      .bind(normalizedEmail)
      .first<{ uid: string }>();
    if (existingEmailRow && existingEmailRow.uid !== authUser.uid) {
      const blockedRow: D1FreeTrialRow = {
        uid: authUser.uid,
        normalized_email: normalizedEmail,
        registered_at: nowIso,
        activated_at: nowIso,
        expires_at: nowIso,
        status: 'expired',
        trial_granted: 0,
        denial_reason: 'TRIAL_ALREADY_USED_FOR_EMAIL',
        synced_to_firestore: 0,
        created_at: nowIso,
        updated_at: nowIso
      };
      await upsertFreeTrialRowD1(db, blockedRow).catch(() => undefined);
      return createIneligibleFreeTrialSummary('ineligible', 'TRIAL_ALREADY_USED_FOR_EMAIL');
    }
  }

  // 3. Resolve authoritative server-side registration timestamp
  //    Priority: Firestore /users/{uid} server createTime -> stored createdAt -> current server nowMs ONLY if isNewRegistration === true
  let registeredAtMs: number | null = null;
  let userMetaError = false;
  try {
    const userMeta = await userClient.getDocumentWithMetadata<Record<string, unknown>>('users', authUser.uid);
    const serverCreateIso =
      (userMeta.createTime ? timestampToIso(userMeta.createTime) : undefined) ||
      (userMeta.data?.createdAt ? timestampToIso(userMeta.data.createdAt) : undefined) ||
      (typeof userMeta.data?.createdAt === 'string' ? userMeta.data.createdAt : undefined);
    if (serverCreateIso) {
      const parsed = Date.parse(serverCreateIso);
      if (Number.isFinite(parsed)) {
        registeredAtMs = Math.min(parsed, nowMs);
      }
    }
  } catch {
    userMetaError = true;
  }

  const hasPriorActivity = await hasPriorAccountActivityD1(db, userClient, authUser.uid);

  if (registeredAtMs === null) {
    if (!options?.isNewRegistration || hasPriorActivity || userMetaError) {
      return createIneligibleFreeTrialSummary(
        'ineligible',
        hasPriorActivity ? 'TRIAL_INELIGIBLE_EXISTING_ACCOUNT' : 'REGISTRATION_TIMESTAMP_REQUIRED'
      );
    }
    registeredAtMs = nowMs;
  } else if (hasPriorActivity) {
    // Existing pre-launch account with historical paid/exam records and no prior freeTrials record
    // must not unexpectedly receive a fresh 72h trial unless it is already expired under its timestamp.
    const expiredOrBlockedRow: D1FreeTrialRow = {
      uid: authUser.uid,
      normalized_email: normalizedEmail,
      registered_at: new Date(registeredAtMs).toISOString(),
      activated_at: new Date(registeredAtMs).toISOString(),
      expires_at: new Date(registeredAtMs).toISOString(),
      status: 'expired',
      trial_granted: 0,
      denial_reason: 'TRIAL_INELIGIBLE_EXISTING_ACCOUNT',
      synced_to_firestore: 0,
      created_at: nowIso,
      updated_at: nowIso
    };
    await upsertFreeTrialRowD1(db, expiredOrBlockedRow).catch(() => undefined);
    return createIneligibleFreeTrialSummary('ineligible', 'TRIAL_INELIGIBLE_EXISTING_ACCOUNT');
  }

  const registeredAtIso = new Date(registeredAtMs).toISOString();
  const activatedAtMs = nowMs;
  const activatedAtIso = new Date(activatedAtMs).toISOString();
  const expiresAtMs = activatedAtMs + FREE_TRIAL_DURATION_MS;
  const expiresAtIso = new Date(expiresAtMs).toISOString();
  const isActive = expiresAtMs > nowMs;

  const newRow: D1FreeTrialRow = {
    uid: authUser.uid,
    normalized_email: normalizedEmail,
    registered_at: registeredAtIso,
    activated_at: activatedAtIso,
    expires_at: expiresAtIso,
    status: isActive ? 'active' : 'expired',
    trial_granted: 1,
    denial_reason: null,
    synced_to_firestore: 0,
    created_at: nowIso,
    updated_at: nowIso
  };

  try {
    await db
      .prepare(
        `INSERT INTO edge_free_trials (
           uid, normalized_email, registered_at, activated_at, expires_at,
           status, trial_granted, denial_reason, synced_to_firestore, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, NULL, 0, ?7, ?8)`
      )
      .bind(
        newRow.uid,
        newRow.normalized_email,
        newRow.registered_at,
        newRow.activated_at,
        newRow.expires_at,
        newRow.status,
        newRow.created_at,
        newRow.updated_at
      )
      .run();
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      // Either concurrent insert for same UID or repeat email via partial unique index
      const byUid = await db
        .prepare(
          `SELECT uid, normalized_email, registered_at, activated_at, expires_at,
                  status, trial_granted, denial_reason, synced_to_firestore, created_at, updated_at
           FROM edge_free_trials WHERE uid = ?1`
        )
        .bind(authUser.uid)
        .first<D1FreeTrialRow>();
      if (byUid) {
        return rowToFreeTrialAccess(byUid, nowMs);
      }

      const blockedRow: D1FreeTrialRow = {
        uid: authUser.uid,
        normalized_email: normalizedEmail,
        registered_at: nowIso,
        activated_at: nowIso,
        expires_at: nowIso,
        status: 'expired',
        trial_granted: 0,
        denial_reason: 'TRIAL_ALREADY_USED_FOR_EMAIL',
        synced_to_firestore: 0,
        created_at: nowIso,
        updated_at: nowIso
      };
      await upsertFreeTrialRowD1(db, blockedRow).catch(() => undefined);
      return createIneligibleFreeTrialSummary('ineligible', 'TRIAL_ALREADY_USED_FOR_EMAIL');
    }
    throw err;
  }

  return buildFreeTrialAccessSummary({
    registeredAt: registeredAtIso,
    activatedAt: activatedAtIso,
    expiresAt: expiresAtIso,
    trialGranted: true,
    denialReason: null,
    nowMs
  });
}

// =========================================================================
// 11. OWNER ADMIN COMPLIMENTARY PACKAGE ACCESS & AUDIT LEDGER (D1 + FIRESTORE)
// =========================================================================

export async function ensureComplimentaryTablesD1(db: D1Database): Promise<void> {
  const stmts = [
    `CREATE TABLE IF NOT EXISTS edge_complimentary_access (
       user_id TEXT PRIMARY KEY,
       student_name TEXT NOT NULL DEFAULT '',
       student_email TEXT NOT NULL DEFAULT '',
       student_phone TEXT NOT NULL DEFAULT '',
       package_id TEXT NOT NULL,
       package_name_bn TEXT NOT NULL DEFAULT '',
       package_name_en TEXT NOT NULL DEFAULT '',
       status TEXT NOT NULL DEFAULT 'active',
       duration_days INTEGER NOT NULL,
       started_at TEXT NOT NULL,
       expires_at TEXT NOT NULL,
       granted_by_uid TEXT NOT NULL,
       granted_by_email TEXT NOT NULL DEFAULT '',
       granted_at TEXT NOT NULL,
       updated_at TEXT NOT NULL,
       revoked_at TEXT,
       revoked_by_uid TEXT,
       revoked_by_email TEXT,
       revoke_reason TEXT,
       notes TEXT,
       synced_to_firestore INTEGER NOT NULL DEFAULT 0,
       payload_json TEXT NOT NULL
     )`,
    `CREATE INDEX IF NOT EXISTS idx_edge_complimentary_access_status_exp
     ON edge_complimentary_access (status, expires_at)`,
    `CREATE TABLE IF NOT EXISTS edge_complimentary_audit_logs (
       id TEXT PRIMARY KEY,
       user_id TEXT NOT NULL,
       action TEXT NOT NULL,
       package_id TEXT NOT NULL,
       duration_days INTEGER NOT NULL,
       timestamp TEXT NOT NULL,
       actor_uid TEXT NOT NULL,
       synced_to_firestore INTEGER NOT NULL DEFAULT 0,
       payload_json TEXT NOT NULL
     )`,
    `CREATE INDEX IF NOT EXISTS idx_edge_complimentary_audit_user_time
     ON edge_complimentary_audit_logs (user_id, timestamp DESC)`
  ];
  for (const sql of stmts) {
    await db.prepare(sql).run().catch(() => undefined);
  }
}

export function normalizeComplimentaryAccessDoc(
  raw: Record<string, unknown>,
  fallbackUid: string,
  nowMs: number = Date.now()
): ComplimentaryPackageAccess | null {
  const userId = String(raw.userId || raw.id || fallbackUid || '').trim();
  const packageIdRaw = String(raw.packageId || '').trim();
  if (!userId || !isCanonicalComplimentaryPackageId(packageIdRaw)) {
    return null;
  }
  const startedAt =
    timestampToIso(raw.startedAt) ||
    (typeof raw.startedAt === 'string' && raw.startedAt ? raw.startedAt : new Date(nowMs).toISOString());
  const expiresAt =
    timestampToIso(raw.expiresAt) ||
    (typeof raw.expiresAt === 'string' && raw.expiresAt ? raw.expiresAt : new Date(0).toISOString());
  const grantedAt =
    timestampToIso(raw.grantedAt) ||
    (typeof raw.grantedAt === 'string' && raw.grantedAt ? raw.grantedAt : startedAt);
  const updatedAt =
    timestampToIso(raw.updatedAt) ||
    (typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : grantedAt);
  const revokedAt = raw.revokedAt ? (timestampToIso(raw.revokedAt) || String(raw.revokedAt)) : null;

  const rawStatus = String(raw.status || '').trim();
  const expMs = Date.parse(expiresAt);
  let status: ComplimentaryPackageStatus;
  if (rawStatus === 'revoked') {
    status = 'revoked';
  } else if (rawStatus === 'active' && Number.isFinite(expMs) && expMs > nowMs) {
    status = 'active';
  } else {
    status = 'expired';
  }

  const pkgMeta = INITIAL_PACKAGES.find(p => p.id === packageIdRaw);
  return {
    id: userId,
    userId,
    studentName: String(raw.studentName || ''),
    studentEmail: String(raw.studentEmail || ''),
    studentPhone: String(raw.studentPhone || ''),
    packageId: packageIdRaw as ComplimentaryCanonicalPackageId,
    packageNameBn: String(raw.packageNameBn || pkgMeta?.nameBn || packageIdRaw),
    packageNameEn: String(raw.packageNameEn || pkgMeta?.nameEn || packageIdRaw),
    status,
    durationDays: Math.max(1, Number(raw.durationDays || 1)),
    startedAt,
    expiresAt,
    grantedByUid: String(raw.grantedByUid || ''),
    grantedByEmail: String(raw.grantedByEmail || ''),
    grantedAt,
    updatedAt,
    revokedAt,
    revokedByUid: typeof raw.revokedByUid === 'string' ? raw.revokedByUid : null,
    revokedByEmail: typeof raw.revokedByEmail === 'string' ? raw.revokedByEmail : null,
    revokeReason: typeof raw.revokeReason === 'string' ? raw.revokeReason : null,
    notes: typeof raw.notes === 'string' ? raw.notes : null,
    source: 'admin_complimentary',
    isComplimentary: true
  };
}

export async function upsertComplimentaryAccessD1(
  db: D1Database,
  record: ComplimentaryPackageAccess,
  synced = false
): Promise<void> {
  await ensureComplimentaryTablesD1(db);
  await db
    .prepare(
      `INSERT INTO edge_complimentary_access (
         user_id, student_name, student_email, student_phone,
         package_id, package_name_bn, package_name_en, status,
         duration_days, started_at, expires_at,
         granted_by_uid, granted_by_email, granted_at, updated_at,
         revoked_at, revoked_by_uid, revoked_by_email, revoke_reason, notes,
         synced_to_firestore, payload_json
       ) VALUES (
         ?1, ?2, ?3, ?4,
         ?5, ?6, ?7, ?8,
         ?9, ?10, ?11,
         ?12, ?13, ?14, ?15,
         ?16, ?17, ?18, ?19, ?20,
         ?21, ?22
       )
       ON CONFLICT(user_id) DO UPDATE SET
         student_name = excluded.student_name,
         student_email = excluded.student_email,
         student_phone = excluded.student_phone,
         package_id = excluded.package_id,
         package_name_bn = excluded.package_name_bn,
         package_name_en = excluded.package_name_en,
         status = excluded.status,
         duration_days = excluded.duration_days,
         started_at = excluded.started_at,
         expires_at = excluded.expires_at,
         granted_by_uid = excluded.granted_by_uid,
         granted_by_email = excluded.granted_by_email,
         granted_at = excluded.granted_at,
         updated_at = excluded.updated_at,
         revoked_at = excluded.revoked_at,
         revoked_by_uid = excluded.revoked_by_uid,
         revoked_by_email = excluded.revoked_by_email,
         revoke_reason = excluded.revoke_reason,
         notes = excluded.notes,
         synced_to_firestore = excluded.synced_to_firestore,
         payload_json = excluded.payload_json`
    )
    .bind(
      record.userId,
      record.studentName,
      record.studentEmail,
      record.studentPhone,
      record.packageId,
      record.packageNameBn,
      record.packageNameEn,
      record.status,
      Math.trunc(record.durationDays),
      record.startedAt,
      record.expiresAt,
      record.grantedByUid,
      record.grantedByEmail,
      record.grantedAt,
      record.updatedAt,
      record.revokedAt ?? null,
      record.revokedByUid ?? null,
      record.revokedByEmail ?? null,
      record.revokeReason ?? null,
      record.notes ?? null,
      synced ? 1 : 0,
      JSON.stringify(record)
    )
    .run();
}

export async function insertComplimentaryAuditLogD1(
  db: D1Database,
  entry: ComplimentaryPackageAuditEntry,
  synced = false
): Promise<void> {
  await ensureComplimentaryTablesD1(db);
  await db
    .prepare(
      `INSERT OR REPLACE INTO edge_complimentary_audit_logs (
         id, user_id, action, package_id, duration_days, timestamp, actor_uid,
         synced_to_firestore, payload_json
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`
    )
    .bind(
      entry.id,
      entry.userId,
      entry.action,
      entry.packageId,
      Math.trunc(entry.durationDays),
      entry.timestamp,
      entry.actorUid,
      synced ? 1 : 0,
      JSON.stringify(entry)
    )
    .run();
}

export async function getComplimentaryAccessForUserKeyless(
  db: D1Database,
  userClient: FirestoreRestClient,
  uid: string,
  nowMs: number = Date.now()
): Promise<ComplimentaryPackageAccess | null> {
  if (!uid) return null;
  let d1Row: { payload_json: string } | null = null;
  try {
    d1Row = await db
      .prepare(`SELECT payload_json FROM edge_complimentary_access WHERE user_id = ?1`)
      .bind(uid)
      .first<{ payload_json: string }>();
  } catch (err) {
    if (isMissingD1SchemaError(err)) {
      await ensureComplimentaryTablesD1(db);
    } else {
      throw err;
    }
  }

  if (d1Row) {
    try {
      const parsed = JSON.parse(d1Row.payload_json) as Record<string, unknown>;
      return normalizeComplimentaryAccessDoc(parsed, uid, nowMs);
    } catch {
      return null;
    }
  }

  try {
    const fsDoc = await userClient.getDocument<Record<string, unknown>>('complimentaryAccess', uid);
    if (fsDoc) {
      const normalized = normalizeComplimentaryAccessDoc(fsDoc, uid, nowMs);
      if (normalized) {
        await upsertComplimentaryAccessD1(db, normalized, true).catch(() => undefined);
        return normalized;
      }
    }
  } catch {
    // Ignore permission denied / missing collection in isolated tests
  }

  return null;
}

export async function listComplimentaryAccessD1(
  db: D1Database,
  nowMs: number = Date.now(),
  limit = 500
): Promise<ComplimentaryPackageAccess[]> {
  try {
    const res = await db
      .prepare(
        `SELECT payload_json, user_id FROM edge_complimentary_access
         ORDER BY updated_at DESC
         LIMIT ?1`
      )
      .bind(Math.max(1, Math.min(1000, limit)))
      .all<{ payload_json: string; user_id: string }>();
    const out: ComplimentaryPackageAccess[] = [];
    for (const row of res.results) {
      try {
        const parsed = JSON.parse(row.payload_json) as Record<string, unknown>;
        const norm = normalizeComplimentaryAccessDoc(parsed, row.user_id, nowMs);
        if (norm) out.push(norm);
      } catch {
        // ignore malformed row
      }
    }
    return out;
  } catch (err) {
    if (isMissingD1SchemaError(err)) {
      await ensureComplimentaryTablesD1(db);
      return [];
    }
    throw err;
  }
}

export async function listComplimentaryAuditLogsD1(
  db: D1Database,
  options?: { userId?: string; limit?: number }
): Promise<ComplimentaryPackageAuditEntry[]> {
  const safeLimit = Math.max(1, Math.min(500, options?.limit ?? 200));
  try {
    const res = options?.userId
      ? await db
          .prepare(
            `SELECT payload_json FROM edge_complimentary_audit_logs
             WHERE user_id = ?1
             ORDER BY timestamp DESC
             LIMIT ?2`
          )
          .bind(options.userId, safeLimit)
          .all<{ payload_json: string }>()
      : await db
          .prepare(
            `SELECT payload_json FROM edge_complimentary_audit_logs
             ORDER BY timestamp DESC
             LIMIT ?1`
          )
          .bind(safeLimit)
          .all<{ payload_json: string }>();
    return res.results
      .map(r => {
        try {
          return JSON.parse(r.payload_json) as ComplimentaryPackageAuditEntry;
        } catch {
          return null;
        }
      })
      .filter((x): x is ComplimentaryPackageAuditEntry => Boolean(x));
  } catch (err) {
    if (isMissingD1SchemaError(err)) {
      await ensureComplimentaryTablesD1(db);
      return [];
    }
    throw err;
  }
}

export async function listUnsyncedComplimentaryAccessD1(
  db: D1Database,
  nowMs: number = Date.now(),
  limit = 100
): Promise<ComplimentaryPackageAccess[]> {
  try {
    const res = await db
      .prepare(
        `SELECT payload_json, user_id FROM edge_complimentary_access
         WHERE synced_to_firestore = 0
         ORDER BY updated_at ASC
         LIMIT ?1`
      )
      .bind(Math.max(1, Math.min(200, limit)))
      .all<{ payload_json: string; user_id: string }>();
    return res.results
      .map(r => {
        try {
          return normalizeComplimentaryAccessDoc(JSON.parse(r.payload_json), r.user_id, nowMs);
        } catch {
          return null;
        }
      })
      .filter((x): x is ComplimentaryPackageAccess => Boolean(x));
  } catch (err) {
    if (isMissingD1SchemaError(err)) {
      await ensureComplimentaryTablesD1(db);
      return [];
    }
    throw err;
  }
}

export async function markComplimentaryAccessSyncedD1(db: D1Database, userIds: string[]): Promise<void> {
  if (userIds.length === 0) return;
  await ensureComplimentaryTablesD1(db);
  for (let i = 0; i < userIds.length; i += 80) {
    const chunk = userIds.slice(i, i + 80);
    const placeholders = chunk.map((_, idx) => `?${idx + 1}`).join(', ');
    await db
      .prepare(`UPDATE edge_complimentary_access SET synced_to_firestore = 1 WHERE user_id IN (${placeholders})`)
      .bind(...chunk)
      .run();
  }
}

export async function listUnsyncedComplimentaryAuditLogsD1(
  db: D1Database,
  limit = 100
): Promise<ComplimentaryPackageAuditEntry[]> {
  try {
    const res = await db
      .prepare(
        `SELECT payload_json FROM edge_complimentary_audit_logs
         WHERE synced_to_firestore = 0
         ORDER BY timestamp ASC
         LIMIT ?1`
      )
      .bind(Math.max(1, Math.min(200, limit)))
      .all<{ payload_json: string }>();
    return res.results
      .map(r => {
        try {
          return JSON.parse(r.payload_json) as ComplimentaryPackageAuditEntry;
        } catch {
          return null;
        }
      })
      .filter((x): x is ComplimentaryPackageAuditEntry => Boolean(x));
  } catch (err) {
    if (isMissingD1SchemaError(err)) {
      await ensureComplimentaryTablesD1(db);
      return [];
    }
    throw err;
  }
}

export async function markComplimentaryAuditLogsSyncedD1(db: D1Database, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await ensureComplimentaryTablesD1(db);
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    const placeholders = chunk.map((_, idx) => `?${idx + 1}`).join(', ');
    await db
      .prepare(`UPDATE edge_complimentary_audit_logs SET synced_to_firestore = 1 WHERE id IN (${placeholders})`)
      .bind(...chunk)
      .run();
  }
}

export async function listFreeTrialsD1(
  db: D1Database,
  nowMs: number = Date.now(),
  limit = 500
): Promise<Array<{ uid: string; normalizedEmail: string; access: FreeTrialAccess }>> {
  try {
    const res = await db
      .prepare(
        `SELECT uid, normalized_email, registered_at, activated_at, expires_at,
                status, trial_granted, denial_reason, synced_to_firestore, created_at, updated_at
         FROM edge_free_trials
         ORDER BY updated_at DESC
         LIMIT ?1`
      )
      .bind(Math.max(1, Math.min(1000, limit)))
      .all<D1FreeTrialRow>();
    return res.results.map(row => ({
      uid: row.uid,
      normalizedEmail: row.normalized_email,
      access: rowToFreeTrialAccess(row, nowMs)
    }));
  } catch (err) {
    if (isMissingD1SchemaError(err)) {
      await ensureFreeTrialsTableD1(db);
      return [];
    }
    throw err;
  }
}





