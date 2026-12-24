import { INITIAL_EXAM_DATE_CONFIG, INITIAL_PACKAGES } from '../src/data/initialPackages.ts';
import { INITIAL_EXAMS, SUBJECT_PRACTICE_TESTS } from '../src/data/initialExams.ts';
import {
  MAX_TRIAL_MODEL_TESTS,
  type AdminExamAttemptSummary,
  type AdminExamWithStats,
  type AdminStudentSearchItem,
  type ComplimentaryCanonicalPackageId,
  type ComplimentaryPackageAccess,
  type ComplimentaryPackageAuditEntry,
  type Exam,
  type ExamDateConfig,
  type ExamResult,
  type FreeTrialAccess,
  type PaymentRequest,
  type PaymentSettings,
  type StudentProfileAggregate,
  type SubscriptionPackage,
  type SupportContactSettings,
  type UserRole
} from '../src/types/index.ts';
import { isDemoFullMockExam } from '../src/lib/fullMockSelection.ts';
import {
  isCanonicalComplimentaryPackageId,
  isComplimentaryAccessActive
} from '../src/utils/packageAccess.ts';
import {
  assertOwnerAdmin,
  authenticateFirebaseRequest,
  isOwnerUser,
  resolveEffectiveOwnerAdmin,
  type JwksFetcher
} from './firebaseAuth.ts';
import {
  FirestoreRestClient,
  FirestoreTimestampValue,
  timestampToIso,
  type FirestoreWriteOp
} from './firestoreRest.ts';
import {
  checkUserHasActiveSubscriptionKeyless,
  consumeRateLimitD1,
  expireOrCancelUserSubscriptionsD1,
  findPaymentRequestByTrxIdD1,
  findSubscriptionByTrxIdD1,
  generateCandidateStudentIdFromUid,
  getComplimentaryAccessForUserKeyless,
  getExamFromCacheD1,
  getFreeTrialStatusKeyless,
  getPaymentRequestD1,
  getSubjectPracticeProgressSummaryD1,
  getTrialModelTestStatusD1,
  getTrialModelTestsConfigD1,
  hasActiveInProgressExamAttemptsD1,
  hasPaymentAuditLogD1,
  insertComplimentaryAuditLogD1,
  insertPaymentRequestAtomicD1,
  listAllExamResultsD1,
  listAuditLogsD1,
  listComplimentaryAccessD1,
  listComplimentaryAuditLogsD1,
  listExamAttemptStatsByExamD1,
  listExamAttemptsByExamD1,
  listExamResultsByUserD1,
  listExamsFromCacheD1,
  listFavouriteQuestionsD1,
  listFreeTrialsD1,
  listPackagesCacheD1,
  listPaymentRequestsD1,
  listStudentProfilesMapD1,
  listSubscriptionsD1,
  listUnsyncedAuditLogsD1,
  listUnsyncedComplimentaryAccessD1,
  listUnsyncedComplimentaryAuditLogsD1,
  listUnsyncedExamAttemptsD1,
  listUnsyncedExamResultsD1,
  listUnsyncedFreeTrialsD1,
  listUnsyncedLeaderboardD1,
  listUnsyncedPaymentRequestsD1,
  markAuditLogsSyncedD1,
  markComplimentaryAccessSyncedD1,
  markComplimentaryAuditLogsSyncedD1,
  markExamAttemptsSyncedD1,
  markExamResultsSyncedD1,
  markFreeTrialsSyncedD1,
  markLeaderboardSyncedD1,
  markPaymentsSyncedD1,
  normalizeComplimentaryAccessDoc,
  normalizeSubscriptionDoc,
  permanentDeleteExamD1,
  pruneExamFromTrialConfigD1,
  resolveOrProvisionStudentProfileD1,
  resolveUserPackageAccessKeyless,
  restoreExamD1,
  revokeUserSessionsByAdminD1,
  saveTrialModelTestsConfigD1,
  softDeleteExamD1,
  updateStudentProfileD1,
  upsertComplimentaryAccessD1,
  upsertExamCacheD1,
  upsertExamsBatchD1,
  upsertLeaderboardEntriesFromFirestoreD1,
  upsertPackagesCacheD1,
  upsertPaymentRequestD1,
  upsertSubscriptionD1,
  validateAndTouchSessionD1,
  writeAuditLogD1,
  type RateLimitResult
} from './d1Store.ts';
import { computeUserSyllabusProgressD1 } from './contentAndMaterials.ts';
import {
  computeEffectivePackagePrice,
  isCanonicalPackageId,
  resolveBasePackagePrice,
  sortPackagesByDisplayOrder,
  validatePackageDetailsPatch,
  validatePackageDiscountInput
} from '../src/utils/packagePricing.ts';
import { syncQuestionsAndKeysToD1 } from './questionCache.ts';
import { handleOwnerExamRepairRoute } from './examRepair.ts';
import { handleOwnerExamConversionRoute } from './examConversion.ts';
import {
  WorkerHttpError,
  type AuditLog,
  type D1Database,
  type DecodedAuthUser,
  type UserSubscription,
  type WorkerEnv
} from './types.ts';

const DEFAULT_PAYMENT_SETTINGS: PaymentSettings = {
  bkashNumber: '01712607777',
  nagadNumber: '01712607777',
  packagePrice: 300,
  instructionsBn: 'বিকাশ বা নগদ সেন্ড মানি (Personal) করে ট্রানজেকশন আইডি দিন।',
  instructionsEn: 'Send Money to the bKash or Nagad Personal number above and submit your TrxID.',
  whatsappNumber: '+8801671819027',
  whatsappMessage: 'Hello Sanad Prep BD Support, I need help with my account or subscription.'
};

const DEFAULT_SUPPORT_SETTINGS: SupportContactSettings = {
  whatsappNumber: '+8801671819027',
  whatsappMessage: 'Hello Sanad Prep BD Support, I need help with my account or subscription.'
};

export interface Phase3RouteContext {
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
  questionBankCacheTtlMsOverride?: number;
  rateLimitOverrides?: {
    windowMs?: number;
    routeMax?: Record<string, number>;
  };
}

export interface Phase3RouteResult {
  status: number;
  payload: unknown;
  headers?: Record<string, string>;
}

export function calculateSubscriptionExpiryWorker(
  validityType: 'days' | 'exam_date',
  durationDays?: number,
  targetExamDate?: string,
  nowMs: number = Date.now()
): string {
  if (validityType === 'days') {
    const days = durationDays || 90;
    return new Date(nowMs + days * 24 * 60 * 60 * 1000).toISOString();
  }
  if (targetExamDate) {
    const d = new Date(targetExamDate);
    if (!isNaN(d.getTime())) {
      return d.toISOString();
    }
  }
  return new Date(nowMs + 90 * 24 * 60 * 60 * 1000).toISOString();
}

export async function parsePhase3JsonBody(request: Request): Promise<Record<string, unknown>> {
  const contentLength = Number(request.headers.get('content-length') || '0');
  if (Number.isFinite(contentLength) && contentLength > 131_072) {
    throw new WorkerHttpError(413, 'PAYLOAD_TOO_LARGE', 'Request payload too large.');
  }
  const raw = await request.text();
  if (!raw || !raw.trim()) {
    return {};
  }
  if (raw.length > 131_072) {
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

function makeAuditId(nowMs: number): string {
  const rand =
    typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 6)
      : Math.random().toString(36).slice(2, 8);
  return `log_${nowMs}_${rand}`;
}

async function commitWritesChunked(
  firestoreClient: FirestoreRestClient,
  ops: FirestoreWriteOp[],
  chunkSize = 400
): Promise<void> {
  for (let i = 0; i < ops.length; i += chunkSize) {
    await firestoreClient.commitWrites(ops.slice(i, i + chunkSize));
  }
}

function mergePaymentRecords(
  fsList: Array<Record<string, unknown>>,
  d1List: PaymentRequest[]
): Array<Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  for (const item of fsList) {
    if (typeof item.id === 'string' && item.id) {
      map.set(item.id, item);
    }
  }
  for (const item of d1List) {
    const existing = map.get(item.id);
    if (!existing) {
      map.set(item.id, item as unknown as Record<string, unknown>);
      continue;
    }
    const existingPending = String(existing.status || 'pending') === 'pending';
    const d1Resolved = item.status !== 'pending';
    if (existingPending && d1Resolved) {
      map.set(item.id, item as unknown as Record<string, unknown>);
    }
  }
  const merged = Array.from(map.values());
  merged.sort(
    (a, b) =>
      new Date(String(b.requestedAt || 0)).getTime() - new Date(String(a.requestedAt || 0)).getTime()
  );
  return merged;
}

/**
 * Best-effort replication of D1 edge records into Firestore using verified Owner ID token.
 * Satisfies `isOwnerAccount()` in firestore.rules without any service-account key.
 */
export async function syncEdgeRecordsWithOwnerFirestore(
  db: D1Database,
  ownerClient: FirestoreRestClient
): Promise<{
  paymentsSynced: number;
  attemptsSynced: number;
  resultsSynced: number;
  leaderboardSynced: number;
  auditLogsSynced: number;
  freeTrialsSynced: number;
  complimentaryAccessSynced: number;
  complimentaryAuditsSynced: number;
}> {
  const [
    unsyncedPayments,
    unsyncedAttempts,
    unsyncedResults,
    unsyncedLeaderboard,
    unsyncedAudits,
    unsyncedFreeTrials,
    unsyncedComplimentaryAccess,
    unsyncedComplimentaryAudits
  ] = await Promise.all([
    listUnsyncedPaymentRequestsD1(db),
    listUnsyncedExamAttemptsD1(db, 100),
    listUnsyncedExamResultsD1(db, 100),
    listUnsyncedLeaderboardD1(db, 100),
    listUnsyncedAuditLogsD1(db, 100),
    listUnsyncedFreeTrialsD1(db, 100),
    listUnsyncedComplimentaryAccessD1(db, Date.now(), 100),
    listUnsyncedComplimentaryAuditLogsD1(db, 100)
  ]);

  const ops: FirestoreWriteOp[] = [];
  for (const p of unsyncedPayments) {
    ops.push({
      type: 'set',
      collection: 'paymentRequests',
      docId: p.id,
      data: { ...(p as unknown as Record<string, unknown>) },
      merge: true
    });
  }
  for (const a of unsyncedAttempts) {
    ops.push({
      type: 'set',
      collection: 'examAttempts',
      docId: a.id,
      data: { ...(a as unknown as Record<string, unknown>) },
      merge: true
    });
  }
  for (const r of unsyncedResults) {
    const { questions: _omitted, ...summary } = r;
    ops.push({
      type: 'set',
      collection: 'examResults',
      docId: r.id,
      data: {
        ...(summary as unknown as Record<string, unknown>),
        score: r.finalScore
      },
      merge: true
    });
  }
  for (const l of unsyncedLeaderboard) {
    ops.push({
      type: 'set',
      collection: 'leaderboard',
      docId: l.id,
      data: { ...(l as unknown as Record<string, unknown>) },
      merge: true
    });
  }
  for (const log of unsyncedAudits) {
    ops.push({
      type: 'set',
      collection: 'auditLogs',
      docId: log.id,
      data: { ...(log as unknown as Record<string, unknown>) },
      merge: true
    });
  }
  for (const trial of unsyncedFreeTrials) {
    ops.push({
      type: 'set',
      collection: 'freeTrials',
      docId: trial.uid,
      data: {
        uid: trial.uid,
        normalizedEmail: trial.normalized_email,
        registeredAt: new FirestoreTimestampValue(trial.registered_at),
        activatedAt: new FirestoreTimestampValue(trial.activated_at),
        expiresAt: new FirestoreTimestampValue(trial.expires_at),
        status: trial.status,
        trialGranted: Boolean(trial.trial_granted),
        denialReason: trial.denial_reason || null,
        createdAt: new FirestoreTimestampValue(trial.created_at),
        updatedAt: new FirestoreTimestampValue(trial.updated_at)
      },
      merge: true
    });
  }
  for (const comp of unsyncedComplimentaryAccess) {
    ops.push({
      type: 'set',
      collection: 'complimentaryAccess',
      docId: comp.userId,
      data: buildFirestoreComplimentaryAccessPayload(comp),
      merge: true
    });
  }
  for (const compAudit of unsyncedComplimentaryAudits) {
    ops.push({
      type: 'set',
      collection: 'complimentaryAuditLogs',
      docId: compAudit.id,
      data: buildFirestoreComplimentaryAuditPayload(compAudit),
      merge: true
    });
  }

  if (ops.length > 0) {
    await commitWritesChunked(ownerClient, ops);
    await Promise.all([
      markPaymentsSyncedD1(db, unsyncedPayments.map(p => p.id)),
      markExamAttemptsSyncedD1(db, unsyncedAttempts.map(a => a.id)),
      markExamResultsSyncedD1(db, unsyncedResults.map(r => r.id)),
      markLeaderboardSyncedD1(db, unsyncedLeaderboard.map(l => l.id)),
      markAuditLogsSyncedD1(db, unsyncedAudits.map(a => a.id)),
      markFreeTrialsSyncedD1(db, unsyncedFreeTrials.map(t => t.uid)),
      markComplimentaryAccessSyncedD1(db, unsyncedComplimentaryAccess.map(c => c.userId)),
      markComplimentaryAuditLogsSyncedD1(db, unsyncedComplimentaryAudits.map(c => c.id))
    ]);
  }

  // Also backfill any pre-existing Firestore leaderboard records into D1 edge_leaderboard
  // so public /api/leaderboard served from D1 preserves historical merit rankings.
  const fsLeaderboard = await ownerClient
    .listDocuments<Record<string, unknown>>('leaderboard', {
      pageSize: 500,
      maxPages: 5,
      fallbackToRunQueryOn403: true
    })
    .catch(() => [] as Array<Record<string, unknown> & { id: string }>);
  if (fsLeaderboard.length > 0) {
    await upsertLeaderboardEntriesFromFirestoreD1(
      db,
      fsLeaderboard as unknown as import('../src/types/index.ts').LeaderboardEntry[]
    ).catch(() => undefined);
  }

  return {
    paymentsSynced: unsyncedPayments.length,
    attemptsSynced: unsyncedAttempts.length,
    resultsSynced: unsyncedResults.length,
    leaderboardSynced: unsyncedLeaderboard.length,
    auditLogsSynced: unsyncedAudits.length,
    freeTrialsSynced: unsyncedFreeTrials.length,
    complimentaryAccessSynced: unsyncedComplimentaryAccess.length,
    complimentaryAuditsSynced: unsyncedComplimentaryAudits.length
  };
}

const MAX_COMPLIMENTARY_DAYS = 1825;

function parseStrictComplimentaryDays(raw: unknown, fieldName: string): number {
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 1 || num > MAX_COMPLIMENTARY_DAYS) {
    throw new WorkerHttpError(
      400,
      'INVALID_DURATION_DAYS',
      `${fieldName} must be a whole number between 1 and ${MAX_COMPLIMENTARY_DAYS} days.`
    );
  }
  return num;
}

function buildFirestoreComplimentaryAccessPayload(
  record: ComplimentaryPackageAccess
): Record<string, unknown> {
  return {
    id: record.id,
    userId: record.userId,
    studentName: record.studentName,
    studentEmail: record.studentEmail,
    studentPhone: record.studentPhone,
    packageId: record.packageId,
    packageNameBn: record.packageNameBn,
    packageNameEn: record.packageNameEn,
    status: record.status,
    durationDays: Math.trunc(record.durationDays),
    startedAt: new FirestoreTimestampValue(record.startedAt),
    expiresAt: new FirestoreTimestampValue(record.expiresAt),
    grantedByUid: record.grantedByUid,
    grantedByEmail: record.grantedByEmail,
    grantedAt: new FirestoreTimestampValue(record.grantedAt),
    updatedAt: new FirestoreTimestampValue(record.updatedAt),
    revokedAt: record.revokedAt ? new FirestoreTimestampValue(record.revokedAt) : null,
    revokedByUid: record.revokedByUid ?? null,
    revokedByEmail: record.revokedByEmail ?? null,
    revokeReason: record.revokeReason ?? null,
    notes: record.notes ?? null,
    source: 'admin_complimentary',
    isComplimentary: true
  };
}

function buildFirestoreComplimentaryAuditPayload(
  entry: ComplimentaryPackageAuditEntry
): Record<string, unknown> {
  return {
    id: entry.id,
    userId: entry.userId,
    studentName: entry.studentName,
    studentEmail: entry.studentEmail,
    action: entry.action,
    packageId: entry.packageId,
    packageNameBn: entry.packageNameBn,
    packageNameEn: entry.packageNameEn,
    previousPackageId: entry.previousPackageId ?? null,
    durationDays: Math.trunc(entry.durationDays),
    startedAt: new FirestoreTimestampValue(entry.startedAt),
    expiresAt: new FirestoreTimestampValue(entry.expiresAt),
    previousExpiresAt: entry.previousExpiresAt
      ? new FirestoreTimestampValue(entry.previousExpiresAt)
      : null,
    actorUid: entry.actorUid,
    actorEmail: entry.actorEmail,
    reason: entry.reason ?? null,
    notes: entry.notes ?? null,
    timestamp: new FirestoreTimestampValue(entry.timestamp)
  };
}

async function resolveComplimentaryPackageMetaWorker(
  db: D1Database,
  ownerClient: FirestoreRestClient,
  packageId: ComplimentaryCanonicalPackageId
): Promise<{ nameBn: string; nameEn: string }> {
  const baseline = INITIAL_PACKAGES.find(p => p.id === packageId);
  const [fsPkg, d1Pkgs] = await Promise.all([
    ownerClient.getDocument<Record<string, unknown>>('packages', packageId).catch(() => null),
    listPackagesCacheD1(db).catch(() => [] as SubscriptionPackage[])
  ]);
  const d1Pkg = d1Pkgs.find(p => p.id === packageId);
  const nameBn =
    (typeof fsPkg?.nameBn === 'string' && fsPkg.nameBn.trim()) ||
    d1Pkg?.nameBn ||
    baseline?.nameBn ||
    packageId;
  const nameEn =
    (typeof fsPkg?.nameEn === 'string' && fsPkg.nameEn.trim()) ||
    d1Pkg?.nameEn ||
    baseline?.nameEn ||
    packageId;
  return { nameBn, nameEn };
}

async function resolveRegisteredStudentWorker(
  db: D1Database,
  ownerClient: FirestoreRestClient,
  targetUserId: string
): Promise<{
  uid: string;
  name: string;
  email: string;
  phone: string;
}> {
  const [fsUser, d1Trial, d1Pay, d1Sub, d1Comp] = await Promise.all([
    ownerClient.getDocument<Record<string, unknown>>('users', targetUserId).catch(() => null),
    db
      .prepare(`SELECT uid, normalized_email FROM edge_free_trials WHERE uid = ?1 LIMIT 1`)
      .bind(targetUserId)
      .first<{ uid: string; normalized_email: string }>()
      .catch(() => null),
    listPaymentRequestsD1(db, targetUserId).then(list => list[0] || null).catch(() => null),
    listSubscriptionsD1(db)
      .then(list => list.find(s => s.userId === targetUserId) || null)
      .catch(() => null),
    db
      .prepare(`SELECT user_id, student_name, student_email, student_phone FROM edge_complimentary_access WHERE user_id = ?1 LIMIT 1`)
      .bind(targetUserId)
      .first<{ user_id: string; student_name: string; student_email: string; student_phone: string }>()
      .catch(() => null)
  ]);

  const legacyStr = (obj: unknown, key: string): string =>
    obj && typeof obj === 'object' ? String((obj as Record<string, unknown>)[key] || '') : '';

  if (fsUser) {
    return {
      uid: targetUserId,
      name: String(
        fsUser.name ||
          fsUser.displayName ||
          d1Pay?.studentName ||
          legacyStr(d1Pay, 'userName') ||
          d1Sub?.studentName ||
          legacyStr(d1Sub, 'userName') ||
          'শিক্ষার্থী'
      ),
      email: String(fsUser.email || d1Trial?.normalized_email || d1Sub?.studentEmail || ''),
      phone: String(
        fsUser.phone ||
          d1Pay?.studentPhone ||
          legacyStr(d1Pay, 'userPhone') ||
          d1Sub?.studentPhone ||
          legacyStr(d1Sub, 'userPhone') ||
          ''
      )
    };
  }

  if (d1Trial || d1Pay || d1Sub || d1Comp) {
    return {
      uid: targetUserId,
      name: String(
        d1Comp?.student_name ||
          d1Pay?.studentName ||
          legacyStr(d1Pay, 'userName') ||
          d1Sub?.studentName ||
          legacyStr(d1Sub, 'userName') ||
          'শিক্ষার্থী'
      ),
      email: String(d1Comp?.student_email || d1Trial?.normalized_email || d1Sub?.studentEmail || ''),
      phone: String(
        d1Comp?.student_phone ||
          d1Pay?.studentPhone ||
          legacyStr(d1Pay, 'userPhone') ||
          d1Sub?.studentPhone ||
          legacyStr(d1Sub, 'userPhone') ||
          ''
      )
    };
  }

  const [fsTrial, fsSubs, fsPays, fsResults] = await Promise.all([
    ownerClient.getDocument<Record<string, unknown>>('freeTrials', targetUserId).catch(() => null),
    ownerClient
      .runQuery<Record<string, unknown>>({
        collection: 'subscriptions',
        where: [{ field: 'userId', op: 'EQUAL', value: targetUserId }],
        limit: 1
      })
      .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
    ownerClient
      .runQuery<Record<string, unknown>>({
        collection: 'paymentRequests',
        where: [{ field: 'userId', op: 'EQUAL', value: targetUserId }],
        limit: 1
      })
      .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
    ownerClient
      .runQuery<Record<string, unknown>>({
        collection: 'examResults',
        where: [{ field: 'userId', op: 'EQUAL', value: targetUserId }],
        limit: 1
      })
      .catch(() => [] as Array<Record<string, unknown> & { id: string }>)
  ]);

  if (fsTrial || fsSubs.length > 0 || fsPays.length > 0 || fsResults.length > 0) {
    const firstSub = fsSubs[0];
    const firstPay = fsPays[0];
    const firstRes = fsResults[0];
    return {
      uid: targetUserId,
      name: String(firstPay?.userName || firstSub?.userName || firstRes?.userName || 'শিক্ষার্থী'),
      email: String(firstSub?.studentEmail || fsTrial?.normalizedEmail || ''),
      phone: String(firstPay?.userPhone || firstSub?.userPhone || '')
    };
  }

  throw new WorkerHttpError(
    404,
    'STUDENT_NOT_FOUND',
    'Registered student account not found for this userId.'
  );
}

async function readOwnerPaymentRequestSafely(
  ownerClient: FirestoreRestClient,
  id: string,
  d1Pay: PaymentRequest | null
): Promise<{
  fsPayDoc: (Record<string, unknown> & { id: string }) | null;
  fsPayUpdateTime?: string;
  prefetchedSameTrxPayDocs?: Array<Record<string, unknown> & { id: string }>;
}> {
  try {
    const meta = await ownerClient.getDocumentWithMetadata<Record<string, unknown>>('paymentRequests', id);
    return {
      fsPayDoc: meta.data,
      fsPayUpdateTime: meta.updateTime
    };
  } catch (err) {
    // Pre-deploy firestore.rules evaluated resource.data.userId before isOwnerAccount() on missing-doc GETs,
    // yielding 403 PERMISSION_DENIED for D1-only pending payments. Only treat as missing if D1 holds this record
    // AND a verified Owner runQuery on paymentRequests succeeds.
    if (
      d1Pay &&
      err instanceof WorkerHttpError &&
      err.status === 403 &&
      err.code === 'PERMISSION_DENIED'
    ) {
      const sameTrxDocs = await ownerClient.runQuery<Record<string, unknown>>({
        collection: 'paymentRequests',
        where: [{ field: 'transactionId', op: 'EQUAL', value: d1Pay.transactionId }]
      });
      const existing = sameTrxDocs.find(doc => doc.id === id) || null;
      return {
        fsPayDoc: existing,
        prefetchedSameTrxPayDocs: sameTrxDocs
      };
    }
    throw err;
  }
}

async function readOwnerSubscriptionSafely(
  ownerClient: FirestoreRestClient,
  subId: string,
  transactionId: string
): Promise<(Record<string, unknown> & { id: string }) | null> {
  try {
    return await ownerClient.getDocument<Record<string, unknown>>('subscriptions', subId);
  } catch (err) {
    if (err instanceof WorkerHttpError && err.status === 403 && err.code === 'PERMISSION_DENIED') {
      const sameTrxSubs = await ownerClient.runQuery<Record<string, unknown>>({
        collection: 'subscriptions',
        where: [{ field: 'transactionId', op: 'EQUAL', value: transactionId }]
      });
      return sameTrxSubs.find(doc => doc.id === subId) || null;
    }
    throw err;
  }
}

export async function handlePaymentsAndAdminRoutes(
  ctx: Phase3RouteContext
): Promise<Phase3RouteResult | null> {
  const { pathname, method, env, projectId, nowMs, firestoreClient } = ctx;
  const db = env.DB!;
  const windowMs = ctx.rateLimitOverrides?.windowMs ?? 60_000;
  const nowIso = new Date(nowMs).toISOString();

  // ---------------------------------------------------------
  // 0. SERVER-SIDE SUPER ADMIN VERIFICATION (/api/admin/verify)
  // ---------------------------------------------------------
  if (pathname === '/api/admin/verify' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    return {
      status: 200,
      payload: {
        authorized: true,
        uid: authUser.uid,
        email: authUser.email,
        emailVerified: authUser.emailVerified === true,
        signInProvider: authUser.signInProvider,
        role: 'admin'
      }
    };
  }

  // ---------------------------------------------------------
  // 1. STUDENT PAYMENT SUBMISSION & RETRIEVAL (Keyless D1 Atomic)
  // ---------------------------------------------------------
  if (pathname === '/api/payments/create' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });

    const paymentsCreateMax = ctx.rateLimitOverrides?.routeMax?.payments_create ?? 10;
    const rateResult: RateLimitResult = await consumeRateLimitD1(db, {
      key: `payments_create:uid_${authUser.uid}`,
      windowMs,
      maxRequests: paymentsCreateMax,
      nowMs
    });
    const rlHeaders = {
      'X-RateLimit-Limit': String(rateResult.limit),
      'X-RateLimit-Remaining': String(rateResult.remaining)
    };
    if (!rateResult.allowed) {
      return {
        status: 429,
        payload: {
          error: 'RATE_LIMITED',
          retryAfterSeconds: rateResult.retryAfterSeconds,
          message: `অতিরিক্ত পেমেন্ট অনুরোধ পাঠানো হয়েছে। অনুগ্রহ করে ${rateResult.retryAfterSeconds} সেকেন্ড পর আবার চেষ্টা করুন।`
        },
        headers: {
          ...rlHeaders,
          'Retry-After': String(rateResult.retryAfterSeconds)
        }
      };
    }

    await validateAndTouchSessionD1(db, {
      sessionId: ctx.request.headers.get('x-session-id') || '',
      uid: authUser.uid,
      nowIso
    });

    const body = await parsePhase3JsonBody(ctx.request);
    const paymentMethod = typeof body.method === 'string' ? body.method.trim() : '';
    const senderNumber = typeof body.senderNumber === 'string' ? body.senderNumber.trim() : '';
    const rawTrxId = typeof body.transactionId === 'string' ? body.transactionId : '';
    const packageId = typeof body.packageId === 'string' ? body.packageId.trim() : '';
    const studentPhone = typeof body.studentPhone === 'string' ? body.studentPhone.trim() : '';
    const studentName = typeof body.studentName === 'string' ? body.studentName.trim() : '';
    const couponCode = typeof body.couponCode === 'string' ? body.couponCode.trim() : '';

    if (!paymentMethod || !senderNumber || !rawTrxId || !packageId) {
      throw new WorkerHttpError(
        400,
        'MISSING_FIELDS',
        'অনুগ্রহ করে সকল আবশ্যিক পেমেন্ট তথ্য প্রদান করুন। (Missing required payment fields)'
      );
    }

    if (!['bKash', 'Nagad', 'Rocket'].includes(paymentMethod)) {
      throw new WorkerHttpError(
        400,
        'INVALID_METHOD',
        'অবৈধ পেমেন্ট মাধ্যম। bKash বা Nagad ব্যবহার করুন।'
      );
    }

    if (senderNumber.length < 6 || senderNumber.length > 20) {
      throw new WorkerHttpError(
        400,
        'INVALID_SENDER_NUMBER',
        'সঠিক প্রেরকের মোবাইল নম্বর প্রদান করুন।'
      );
    }

    const cleanTrxId = rawTrxId
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    if (cleanTrxId.length < 4 || cleanTrxId.length > 64) {
      throw new WorkerHttpError(
        400,
        'INVALID_TRX_ID',
        'সঠিক ট্রানজাকশন আইডি (TrxID) প্রদান করুন (৪–৬৪ অক্ষর)।'
      );
    }

    const docId = `trx_${cleanTrxId}`;
    const userClient = firestoreClient.withToken(authUser.idToken);

    // Public catalog lookups (packages & config have allow read: if true) + duplicate checks across D1 & Firestore
    const [pkgDoc, d1Packages, configDoc, d1DupPay, d1DupSub, fsDupPayDocs, fsDupSubDocs] = await Promise.all([
      firestoreClient.getDocument<Record<string, unknown>>('packages', packageId),
      listPackagesCacheD1(db),
      firestoreClient.getDocument<Record<string, unknown>>('config', 'examDate'),
      findPaymentRequestByTrxIdD1(db, cleanTrxId),
      findSubscriptionByTrxIdD1(db, cleanTrxId),
      userClient
        .runQuery<Record<string, unknown>>({
          collection: 'paymentRequests',
          where: [{ field: 'transactionId', op: 'EQUAL', value: cleanTrxId }],
          limit: 1
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
      userClient
        .runQuery<Record<string, unknown>>({
          collection: 'subscriptions',
          where: [{ field: 'transactionId', op: 'EQUAL', value: cleanTrxId }],
          limit: 1
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>)
    ]);

    const d1Pkg = d1Packages.find(p => p.id === packageId);
    const resolvedPkg = pkgDoc
      ? ({ ...(d1Pkg || {}), ...(pkgDoc as unknown as SubscriptionPackage) } as SubscriptionPackage)
      : d1Pkg;

    if (!resolvedPkg) {
      throw new WorkerHttpError(
        404,
        'PACKAGE_NOT_FOUND',
        'নির্বাচিত সাবস্ক্রিপশন প্যাকেজটি ডাটাবেজে পাওয়া যায়নি।'
      );
    }
    const pkg = resolvedPkg;
    if (!pkg.isActive || pkg.isArchived) {
      throw new WorkerHttpError(
        404,
        'PACKAGE_NOT_FOUND',
        'নির্বাচিত সাবস্ক্রিপশন প্যাকেজটি বর্তমানে নিষ্ক্রিয় রয়েছে।'
      );
    }

    const existingDupPay = d1DupPay || (fsDupPayDocs[0] as unknown as PaymentRequest | undefined);
    if (existingDupPay) {
      const existingStatus = String(existingDupPay.status || '');
      throw new WorkerHttpError(
        409,
        'DUPLICATE_TRX_ID',
        existingStatus === 'rejected'
          ? 'এই ট্রানজাকশন আইডিটি (TrxID) পূর্বে বাতিল করা হয়েছে এবং পুনরায় জমা দেওয়া যাবে না।'
          : 'এই ট্রানজাকশন আইডিটি (TrxID) ইতিপূর্বে ব্যবহার করা হয়েছে। একই TrxID পুনরায় গ্রহণযোগ্য নয়।'
      );
    }
    if (d1DupSub || fsDupSubDocs.length > 0) {
      throw new WorkerHttpError(
        409,
        'DUPLICATE_TRX_ID',
        'এই ট্রানজাকশন আইডিটি (TrxID) ইতিপূর্বে একটি সাবস্ক্রিপশনে ব্যবহৃত হয়েছে।'
      );
    }

    const examPassConfigPrice = configDoc ? Number(configDoc.examPassPrice) : undefined;
    const pricing = computeEffectivePackagePrice({
      pkg,
      examPassPrice: Number.isFinite(examPassConfigPrice) ? examPassConfigPrice : undefined,
      couponCode: couponCode || undefined,
      nowMs
    });

    if (couponCode && pricing.couponInvalid) {
      throw new WorkerHttpError(
        400,
        'INVALID_COUPON',
        'প্রদত্ত কুপন কোডটি সঠিক নয় বা মেয়াদোত্তীর্ণ হয়েছে।'
      );
    }

    const authoritativeAmount = pricing.finalPrice;
    if (!Number.isFinite(authoritativeAmount) || authoritativeAmount <= 0) {
      throw new WorkerHttpError(
        400,
        'INVALID_PAYABLE_AMOUNT',
        'প্যাকেজের চূড়ান্ত মূল্য শূন্য বা অবৈধ হতে পারবে না।'
      );
    }

    const durationDays = Number(pkg.durationDays) || 90;
    const validityType: 'days' | 'exam_date' = pkg.validityType === 'exam_date' ? 'exam_date' : 'days';

    // Always bind userId & student identity from verified Firebase Auth token, ignoring client amount/status
    const newReq: PaymentRequest = {
      id: docId,
      userId: authUser.uid,
      studentName: (studentName || authUser.name || authUser.email?.split('@')[0] || 'Student').slice(0, 100),
      studentPhone: (studentPhone || senderNumber).slice(0, 20),
      method: paymentMethod as 'bKash' | 'Nagad' | 'Rocket',
      senderNumber: senderNumber.slice(0, 20),
      transactionId: cleanTrxId,
      amount: authoritativeAmount,
      originalPrice: pricing.originalPrice,
      discountAmount: pricing.discountAmount,
      finalPayableAmount: authoritativeAmount,
      ...(pricing.appliedCouponCode ? { appliedCouponCode: pricing.appliedCouponCode } : {}),
      ...(pricing.hasActiveDiscount && pricing.promoTitleBn ? { discountTitleBn: pricing.promoTitleBn } : {}),
      ...(pricing.hasActiveDiscount && pricing.promoTitleEn ? { discountTitleEn: pricing.promoTitleEn } : {}),
      packageId: pkg.id,
      packageNameBn: pkg.nameBn,
      packageNameEn: pkg.nameEn,
      packageTitle: `${pkg.nameBn} - ৳${authoritativeAmount}`,
      durationDays,
      validityType,
      status: 'pending',
      requestedAt: nowIso
    };

    const auditEntry: AuditLog = {
      id: makeAuditId(nowMs),
      userId: newReq.userId,
      userName: newReq.studentName,
      action: 'PAYMENT_SUBMITTED',
      details: `${newReq.method} TrxID: ${cleanTrxId} (৳${newReq.amount}) for package "${pkg.nameEn}". Pending manual admin review.`,
      timestamp: nowIso
    };

    // Race-proof atomic insert on D1 UNIQUE(transaction_id)
    await insertPaymentRequestAtomicD1(db, newReq, auditEntry, false);

    return {
      status: 200,
      payload: {
        success: true,
        message: 'পেমেন্ট রিকোয়েস্ট সফলভাবে জমা হয়েছে। অ্যাডমিন ম্যানুয়ালি যাচাই করার পর এক্সেস চালু হবে।',
        paymentRequest: newReq
      },
      headers: rlHeaders
    };
  }

  if ((pathname === '/api/payments/my' || pathname === '/api/payments') && method === 'GET') {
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

    const isOwner = isOwnerUser(authUser, env);
    const userClient = firestoreClient.withToken(authUser.idToken);
    const scopeAll = pathname === '/api/payments' && isOwner;

    const [d1List, fsList] = await Promise.all([
      listPaymentRequestsD1(db, scopeAll ? undefined : authUser.uid),
      (scopeAll
        ? userClient.listDocuments<Record<string, unknown>>('paymentRequests', {
            pageSize: 500,
            maxPages: 10
          })
        : userClient.runQuery<Record<string, unknown>>({
            collection: 'paymentRequests',
            where: [{ field: 'userId', op: 'EQUAL', value: authUser.uid }]
          })
      ).catch(() => [] as Array<Record<string, unknown> & { id: string }>)
    ]);

    const merged = mergePaymentRecords(fsList, d1List);
    return { status: 200, payload: { paymentRequests: merged } };
  }

  // ---------------------------------------------------------
  // 2. OWNER ADMIN PAYMENTS LIST, ATOMIC APPROVE & REJECT
  //    (Verified Owner Admin ID Token passes Firestore `isOwnerAccount()`)
  // ---------------------------------------------------------
  if (pathname === '/api/admin/payments' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    await syncEdgeRecordsWithOwnerFirestore(db, ownerClient).catch(() => undefined);

    const [fsList, d1List] = await Promise.all([
      ownerClient
        .listDocuments<Record<string, unknown>>('paymentRequests', {
          pageSize: 500,
          maxPages: 10
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
      listPaymentRequestsD1(db)
    ]);

    const merged = mergePaymentRecords(fsList, d1List);
    return { status: 200, payload: { paymentRequests: merged } };
  }

  const approveMatch = pathname.match(/^\/api\/admin\/payments\/([^/]+)\/approve$/);
  if (approveMatch && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const id = decodeURIComponent(approveMatch[1]).trim();
    if (!id || id.includes('/')) {
      throw new WorkerHttpError(400, 'INVALID_REQUEST', 'Valid payment request id is required.');
    }
    const body = await parsePhase3JsonBody(ctx.request);
    const verifier =
      typeof body.verifierName === 'string' && body.verifierName.trim()
        ? body.verifierName.trim().slice(0, 100)
        : authUser.email || 'Owner Admin';

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const d1Pay = await getPaymentRequestD1(db, id);
    const { fsPayDoc, fsPayUpdateTime, prefetchedSameTrxPayDocs } = await readOwnerPaymentRequestSafely(
      ownerClient,
      id,
      d1Pay
    );

    const sourcePay = fsPayDoc || (d1Pay as unknown as Record<string, unknown> | null);
    if (!sourcePay) {
      throw new WorkerHttpError(404, 'NOT_FOUND', 'Payment request not found.');
    }
    const reqItem = sourcePay as unknown as PaymentRequest;
    if (typeof reqItem.userId !== 'string' || !reqItem.userId.trim() || reqItem.userId.includes('/')) {
      throw new WorkerHttpError(400, 'INVALID_REQUEST', 'Payment request has an invalid userId.');
    }
    if (typeof reqItem.transactionId !== 'string' || !reqItem.transactionId.trim()) {
      throw new WorkerHttpError(400, 'INVALID_REQUEST', 'Payment request has an invalid transactionId.');
    }
    if (!Number.isFinite(Number(reqItem.amount)) || Number(reqItem.amount) <= 0) {
      throw new WorkerHttpError(400, 'INVALID_REQUEST', 'Payment request has an invalid amount.');
    }

    if (reqItem.status === 'approved') {
      const expectedSubId =
        typeof reqItem.subscriptionId === 'string' && reqItem.subscriptionId
          ? reqItem.subscriptionId
          : `sub_${reqItem.userId}_${reqItem.transactionId}`;
      const [fsSubDoc, d1Sub, hasAuditLog] = await Promise.all([
        readOwnerSubscriptionSafely(ownerClient, expectedSubId, reqItem.transactionId),
        findSubscriptionByTrxIdD1(db, reqItem.transactionId),
        hasPaymentAuditLogD1(db, 'PAYMENT_APPROVED', reqItem.transactionId, id)
      ]);
      const isD1Synced = Boolean(
        d1Pay &&
          d1Pay.status === 'approved' &&
          d1Pay.subscriptionId === expectedSubId &&
          d1Sub &&
          d1Sub.id === expectedSubId &&
          hasAuditLog
      );
      if (isD1Synced) {
        throw new WorkerHttpError(409, 'ALREADY_APPROVED', 'Payment already approved.');
      }

      const verifiedAtIso =
        timestampToIso(reqItem.verifiedAt) ||
        (typeof reqItem.verifiedAt === 'string' && reqItem.verifiedAt ? reqItem.verifiedAt : nowIso);
      let recoveredSub: UserSubscription | null = fsSubDoc
        ? normalizeSubscriptionDoc(fsSubDoc, verifiedAtIso)
        : d1Sub
          ? { ...d1Sub, id: expectedSubId }
          : null;

      if (!recoveredSub) {
        const effectivePackageId =
          typeof reqItem.packageId === 'string' && reqItem.packageId.trim()
            ? reqItem.packageId.trim()
            : typeof d1Pay?.packageId === 'string'
              ? d1Pay.packageId.trim()
              : '';
        const [pkgDoc, configDoc] = await Promise.all([
          effectivePackageId && !effectivePackageId.includes('/')
            ? ownerClient.getDocument<Record<string, unknown>>('packages', effectivePackageId).catch(() => null)
            : Promise.resolve(null),
          ownerClient.getDocument<Record<string, unknown>>('config', 'examDate').catch(() => null)
        ]);
        const baselinePkg = INITIAL_PACKAGES.find(p => p.id === effectivePackageId);
        const pkgData = (pkgDoc || baselinePkg || undefined) as Partial<SubscriptionPackage> | undefined;
        const targetExamDate =
          typeof configDoc?.targetExamDate === 'string' && configDoc.targetExamDate.trim()
            ? configDoc.targetExamDate.trim()
            : INITIAL_EXAM_DATE_CONFIG.targetExamDate?.trim() || undefined;
        const validityType: 'days' | 'exam_date' =
          (pkgData?.validityType || reqItem.validityType || 'days') === 'exam_date'
            ? 'exam_date'
            : 'days';
        const rawDurationDays = Number(pkgData?.durationDays ?? reqItem.durationDays ?? 90);
        const durationDays = Number.isFinite(rawDurationDays) && rawDurationDays > 0 ? rawDurationDays : 90;
        const packageNameBn = String(pkgData?.nameBn || reqItem.packageNameBn || 'Pro Package');
        const packageNameEn = String(pkgData?.nameEn || reqItem.packageNameEn || 'Pro Package');
        const expiresAt = calculateSubscriptionExpiryWorker(
          validityType,
          durationDays,
          targetExamDate,
          Date.parse(verifiedAtIso) || nowMs
        );
        recoveredSub = {
          id: expectedSubId,
          userId: reqItem.userId,
          studentName: String(reqItem.studentName || d1Pay?.studentName || ''),
          studentPhone: String(reqItem.studentPhone || d1Pay?.studentPhone || ''),
          packageId: effectivePackageId || reqItem.packageId,
          packageNameBn,
          packageNameEn,
          pricePaid: Number(reqItem.amount),
          ...(typeof reqItem.originalPrice === 'number' ? { originalPrice: reqItem.originalPrice } : {}),
          ...(typeof reqItem.discountAmount === 'number' ? { discountAmount: reqItem.discountAmount } : {}),
          ...(typeof reqItem.finalPayableAmount === 'number' ? { finalPayableAmount: reqItem.finalPayableAmount } : {}),
          ...(reqItem.appliedCouponCode ? { appliedCouponCode: reqItem.appliedCouponCode } : {}),
          ...(reqItem.discountTitleBn ? { discountTitleBn: reqItem.discountTitleBn } : {}),
          ...(reqItem.discountTitleEn ? { discountTitleEn: reqItem.discountTitleEn } : {}),
          paymentRequestId: id,
          paymentMethod: (reqItem.method === 'Nagad' ? 'Nagad' : 'bKash') as 'bKash' | 'Nagad',
          transactionId: reqItem.transactionId,
          activatedAt: verifiedAtIso,
          expiresAt,
          validityType,
          status: 'active',
          ...(validityType === 'exam_date' && targetExamDate ? { targetExamDateSnapshot: targetExamDate } : {}),
          createdAt: verifiedAtIso
        };
      }

      const recoveredPay: PaymentRequest = {
        ...reqItem,
        id,
        status: 'approved',
        verifiedAt: verifiedAtIso,
        verifiedBy: String(reqItem.verifiedBy || verifier),
        subscriptionId: expectedSubId
      };
      const d1RecoveryAudit: AuditLog = {
        id: `log_d1_recover_approve_${id}`,
        userId: authUser.uid,
        userName: String(reqItem.verifiedBy || verifier),
        action: 'PAYMENT_APPROVED',
        details: `Reconciled D1 edge state for approved ${recoveredPay.method} TrxID: ${recoveredPay.transactionId} (৳${recoveredPay.amount}) for UID ${recoveredPay.userId}.`,
        timestamp: verifiedAtIso
      };
      try {
        await Promise.all([
          upsertPaymentRequestD1(db, recoveredPay, true, verifiedAtIso),
          upsertSubscriptionD1(db, recoveredSub, true),
          writeAuditLogD1(db, d1RecoveryAudit, true)
        ]);
      } catch {
        return {
          status: 503,
          payload: {
            success: false,
            error: 'D1_SYNC_FAILED_RECOVERY_REQUIRED',
            message: fsPayDoc
              ? 'Payment is approved in Firestore, but edge D1 synchronization failed. Retry to complete D1 recovery.'
              : 'Payment is already approved in edge state, but D1 synchronization failed. Retry to complete D1 recovery.',
            firestoreCommitted: Boolean(fsPayDoc),
            d1Synced: false,
            recoveryRequired: true,
            paymentRequest: recoveredPay,
            subscription: recoveredSub
          }
        };
      }
      return {
        status: 200,
        payload: {
          success: true,
          recovered: true,
          paymentRequest: recoveredPay,
          subscription: recoveredSub
        }
      };
    }
    if (reqItem.status === 'rejected') {
      throw new WorkerHttpError(400, 'ALREADY_REJECTED', 'Rejected payment request cannot be approved.');
    }

    // All authoritative reads complete before issuing any Firestore write
    const [sameTrxPayDocs, sameTrxSubDocs, d1TrxPay, d1TrxSub, pkgDoc, configDoc] = await Promise.all([
      prefetchedSameTrxPayDocs
        ? Promise.resolve(prefetchedSameTrxPayDocs)
        : ownerClient.runQuery<Record<string, unknown>>({
            collection: 'paymentRequests',
            where: [{ field: 'transactionId', op: 'EQUAL', value: reqItem.transactionId }]
          }),
      ownerClient.runQuery<Record<string, unknown>>({
        collection: 'subscriptions',
        where: [{ field: 'transactionId', op: 'EQUAL', value: reqItem.transactionId }]
      }),
      findPaymentRequestByTrxIdD1(db, reqItem.transactionId),
      findSubscriptionByTrxIdD1(db, reqItem.transactionId),
      ownerClient.getDocument<Record<string, unknown>>('packages', reqItem.packageId),
      ownerClient.getDocument<Record<string, unknown>>('config', 'examDate')
    ]);

    const hasDuplicateApprovedPay =
      sameTrxPayDocs.some(d => d.id !== id && d.status === 'approved') ||
      Boolean(d1TrxPay && d1TrxPay.id !== id && d1TrxPay.status === 'approved');
    if (hasDuplicateApprovedPay || sameTrxSubDocs.length > 0 || Boolean(d1TrxSub)) {
      throw new WorkerHttpError(
        409,
        'TRX_ALREADY_APPROVED',
        'এই TrxID দিয়ে ইতিপূর্বে আরেকটি পেমেন্ট অনুমোদন করা হয়েছে!'
      );
    }

    const baselinePkg = INITIAL_PACKAGES.find(p => p.id === reqItem.packageId);
    const pkgData = (pkgDoc || baselinePkg || undefined) as Partial<SubscriptionPackage> | undefined;
    const targetExamDate =
      typeof configDoc?.targetExamDate === 'string' && configDoc.targetExamDate.trim()
        ? configDoc.targetExamDate.trim()
        : INITIAL_EXAM_DATE_CONFIG.targetExamDate?.trim() || undefined;

    const validityType: 'days' | 'exam_date' =
      (pkgData?.validityType || reqItem.validityType || 'days') === 'exam_date'
        ? 'exam_date'
        : 'days';
    // Preserve Pro Model Test Pass 90-day duration as default fallback when validityType === 'days'
    const durationDays = Number(pkgData?.durationDays || reqItem.durationDays || 90);
    const packageNameBn = String(pkgData?.nameBn || reqItem.packageNameBn || 'Pro Package');
    const packageNameEn = String(pkgData?.nameEn || reqItem.packageNameEn || 'Pro Package');

    const activatedAt = nowIso;
    const expiresAt = calculateSubscriptionExpiryWorker(
      validityType,
      durationDays,
      targetExamDate,
      nowMs
    );

    const subId = `sub_${reqItem.userId}_${reqItem.transactionId}`;
    const newSubscription: UserSubscription = {
      id: subId,
      userId: reqItem.userId,
      studentName: reqItem.studentName,
      studentPhone: reqItem.studentPhone,
      packageId: reqItem.packageId,
      packageNameBn,
      packageNameEn,
      pricePaid: Number(reqItem.amount),
      paymentRequestId: reqItem.id,
      paymentMethod: (reqItem.method === 'Nagad' ? 'Nagad' : 'bKash') as 'bKash' | 'Nagad',
      transactionId: reqItem.transactionId,
      activatedAt,
      expiresAt,
      validityType,
      status: 'active',
      ...(validityType === 'exam_date' && targetExamDate ? { targetExamDateSnapshot: targetExamDate } : {}),
      ...(reqItem.originalPrice !== undefined ? { originalPrice: Number(reqItem.originalPrice) } : {}),
      ...(reqItem.discountAmount !== undefined ? { discountAmount: Number(reqItem.discountAmount) } : {}),
      ...(reqItem.finalPayableAmount !== undefined
        ? { finalPayableAmount: Number(reqItem.finalPayableAmount) }
        : {}),
      ...(reqItem.appliedCouponCode ? { appliedCouponCode: reqItem.appliedCouponCode } : {}),
      ...(reqItem.discountTitleBn ? { discountTitleBn: reqItem.discountTitleBn } : {}),
      ...(reqItem.discountTitleEn ? { discountTitleEn: reqItem.discountTitleEn } : {}),
      createdAt: activatedAt
    };

    const auditId = makeAuditId(nowMs);
    const auditEntry: AuditLog = {
      id: auditId,
      userId: authUser.uid,
      userName: verifier,
      action: 'PAYMENT_APPROVED',
      details: `Approved ${reqItem.method} TrxID: ${reqItem.transactionId} (৳${reqItem.amount}) for UID ${reqItem.userId}.`,
      timestamp: activatedAt
    };

    const updatedPay: PaymentRequest = {
      ...reqItem,
      id,
      status: 'approved',
      verifiedAt: activatedAt,
      verifiedBy: verifier,
      subscriptionId: subId
    };

    const writes: FirestoreWriteOp[] = [
      fsPayDoc
        ? {
            type: 'update',
            collection: 'paymentRequests',
            docId: id,
            patch: {
              status: 'approved',
              verifiedAt: activatedAt,
              verifiedBy: verifier,
              subscriptionId: subId
            },
            currentDocument: fsPayUpdateTime ? { updateTime: fsPayUpdateTime } : { exists: true }
          }
        : {
            type: 'create',
            collection: 'paymentRequests',
            docId: id,
            data: {
              ...(updatedPay as unknown as Record<string, unknown>),
              rejectionReason: null
            }
          },
      // Atomic create precondition prevents concurrent replay from overwriting an existing subscription
      {
        type: 'create',
        collection: 'subscriptions',
        docId: subId,
        data: {
          userId: newSubscription.userId,
          studentName: newSubscription.studentName,
          studentPhone: newSubscription.studentPhone,
          packageId: newSubscription.packageId,
          packageNameBn: newSubscription.packageNameBn,
          packageNameEn: newSubscription.packageNameEn,
          pricePaid: newSubscription.pricePaid,
          paymentRequestId: newSubscription.paymentRequestId,
          paymentMethod: newSubscription.paymentMethod,
          transactionId: newSubscription.transactionId,
          activatedAt: new FirestoreTimestampValue(activatedAt),
          expiresAt: new FirestoreTimestampValue(expiresAt),
          validityType: newSubscription.validityType,
          status: 'active',
          targetExamDateSnapshot: newSubscription.targetExamDateSnapshot || null,
          ...(newSubscription.originalPrice !== undefined ? { originalPrice: newSubscription.originalPrice } : {}),
          ...(newSubscription.discountAmount !== undefined ? { discountAmount: newSubscription.discountAmount } : {}),
          ...(newSubscription.finalPayableAmount !== undefined
            ? { finalPayableAmount: newSubscription.finalPayableAmount }
            : {}),
          ...(newSubscription.appliedCouponCode ? { appliedCouponCode: newSubscription.appliedCouponCode } : {}),
          ...(newSubscription.discountTitleBn ? { discountTitleBn: newSubscription.discountTitleBn } : {}),
          ...(newSubscription.discountTitleEn ? { discountTitleEn: newSubscription.discountTitleEn } : {}),
          createdAt: activatedAt
        }
      },
      {
        type: 'set',
        collection: 'users',
        docId: reqItem.userId,
        data: {
          subscriptionStatus: 'pro',
          subscriptionExpiresAt: new FirestoreTimestampValue(expiresAt),
          activePackageId: reqItem.packageId,
          activePackageNameBn: packageNameBn,
          activePackageNameEn: packageNameEn
        },
        merge: true
      },
      {
        type: 'create',
        collection: 'auditLogs',
        docId: auditId,
        data: { ...auditEntry }
      }
    ];

    await ownerClient.commitWrites(writes);

    try {
      await Promise.all([
        upsertPaymentRequestD1(db, updatedPay, true, updatedPay.verifiedAt || nowIso),
        upsertSubscriptionD1(db, newSubscription, true),
        writeAuditLogD1(db, auditEntry, true)
      ]);
    } catch {
      return {
        status: 503,
        payload: {
          success: false,
          error: 'D1_SYNC_FAILED_RECOVERY_REQUIRED',
          message:
            'Payment was approved in Firestore, but edge D1 synchronization failed. Retry approval to reconcile D1.',
          firestoreCommitted: true,
          d1Synced: false,
          recoveryRequired: true,
          paymentRequest: updatedPay,
          subscription: newSubscription
        }
      };
    }

    return {
      status: 200,
      payload: {
        success: true,
        paymentRequest: updatedPay,
        subscription: newSubscription
      }
    };
  }

  const rejectMatch = pathname.match(/^\/api\/admin\/payments\/([^/]+)\/reject$/);
  if (rejectMatch && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const id = decodeURIComponent(rejectMatch[1]).trim();
    if (!id || id.includes('/')) {
      throw new WorkerHttpError(400, 'INVALID_REQUEST', 'Valid payment request id is required.');
    }
    const body = await parsePhase3JsonBody(ctx.request);
    const verifier =
      typeof body.verifierName === 'string' && body.verifierName.trim()
        ? body.verifierName.trim().slice(0, 100)
        : authUser.email || 'Owner Admin';
    const rejectionReason =
      typeof body.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 300)
        : 'Unverified Transaction ID or Amount Mismatch';

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const d1Pay = await getPaymentRequestD1(db, id);
    const { fsPayDoc, fsPayUpdateTime } = await readOwnerPaymentRequestSafely(ownerClient, id, d1Pay);

    const sourcePay = fsPayDoc || (d1Pay as unknown as Record<string, unknown> | null);
    if (!sourcePay) {
      throw new WorkerHttpError(404, 'NOT_FOUND', 'Payment request not found.');
    }
    const reqItem = sourcePay as unknown as PaymentRequest;

    if (fsPayDoc && fsPayDoc.status === 'rejected') {
      const hasRejectAuditLog = await hasPaymentAuditLogD1(
        db,
        'PAYMENT_REJECTED',
        reqItem.transactionId,
        id
      );
      if (d1Pay && d1Pay.status === 'rejected' && hasRejectAuditLog) {
        throw new WorkerHttpError(409, 'ALREADY_REJECTED', 'Payment request has already been rejected.');
      }
      const verifiedAtIso =
        timestampToIso(fsPayDoc.verifiedAt) ||
        (typeof fsPayDoc.verifiedAt === 'string' && fsPayDoc.verifiedAt ? fsPayDoc.verifiedAt : nowIso);
      const recoveredPay: PaymentRequest = {
        ...reqItem,
        id,
        status: 'rejected',
        rejectionReason: String(fsPayDoc.rejectionReason || rejectionReason),
        verifiedAt: verifiedAtIso,
        verifiedBy: String(fsPayDoc.verifiedBy || verifier)
      };
      const d1RecoveryAudit: AuditLog = {
        id: `log_d1_recover_reject_${id}`,
        userId: authUser.uid,
        userName: String(fsPayDoc.verifiedBy || verifier),
        action: 'PAYMENT_REJECTED',
        details: `Reconciled D1 edge state for rejected ${recoveredPay.method} TrxID: ${recoveredPay.transactionId}. Reason: ${recoveredPay.rejectionReason}`,
        timestamp: verifiedAtIso
      };
      try {
        await Promise.all([
          upsertPaymentRequestD1(db, recoveredPay, true, verifiedAtIso),
          writeAuditLogD1(db, d1RecoveryAudit, true)
        ]);
      } catch {
        return {
          status: 503,
          payload: {
            success: false,
            error: 'D1_SYNC_FAILED_RECOVERY_REQUIRED',
            message:
              'Payment rejection is saved in Firestore, but edge D1 synchronization failed. Retry to complete D1 recovery.',
            firestoreCommitted: true,
            d1Synced: false,
            recoveryRequired: true,
            paymentRequest: recoveredPay
          }
        };
      }
      return { status: 200, payload: { success: true, recovered: true, paymentRequest: recoveredPay } };
    }

    if (reqItem.status === 'approved') {
      throw new WorkerHttpError(400, 'ALREADY_APPROVED', 'Approved payment request cannot be rejected.');
    }
    if (reqItem.status === 'rejected') {
      const hasRejectAuditLog = await hasPaymentAuditLogD1(
        db,
        'PAYMENT_REJECTED',
        reqItem.transactionId,
        id
      );
      if (d1Pay && d1Pay.status === 'rejected' && hasRejectAuditLog) {
        throw new WorkerHttpError(409, 'ALREADY_REJECTED', 'Payment request has already been rejected.');
      }
      const verifiedAtIso =
        typeof reqItem.verifiedAt === 'string' && reqItem.verifiedAt ? reqItem.verifiedAt : nowIso;
      const recoveredPay: PaymentRequest = {
        ...reqItem,
        id,
        status: 'rejected',
        rejectionReason: String(reqItem.rejectionReason || rejectionReason),
        verifiedAt: verifiedAtIso,
        verifiedBy: String(reqItem.verifiedBy || verifier)
      };
      const d1RecoveryAudit: AuditLog = {
        id: `log_d1_recover_reject_${id}`,
        userId: authUser.uid,
        userName: String(reqItem.verifiedBy || verifier),
        action: 'PAYMENT_REJECTED',
        details: `Reconciled D1 edge state for rejected ${recoveredPay.method} TrxID: ${recoveredPay.transactionId}. Reason: ${recoveredPay.rejectionReason}`,
        timestamp: verifiedAtIso
      };
      try {
        await Promise.all([
          upsertPaymentRequestD1(db, recoveredPay, true, verifiedAtIso),
          writeAuditLogD1(db, d1RecoveryAudit, true)
        ]);
      } catch {
        return {
          status: 503,
          payload: {
            success: false,
            error: 'D1_SYNC_FAILED_RECOVERY_REQUIRED',
            message:
              'Payment rejection is saved in edge state, but D1 synchronization failed. Retry to complete D1 recovery.',
            firestoreCommitted: Boolean(fsPayDoc),
            d1Synced: false,
            recoveryRequired: true,
            paymentRequest: recoveredPay
          }
        };
      }
      return { status: 200, payload: { success: true, recovered: true, paymentRequest: recoveredPay } };
    }

    const auditId = makeAuditId(nowMs);
    const auditEntry: AuditLog = {
      id: auditId,
      userId: authUser.uid,
      userName: verifier,
      action: 'PAYMENT_REJECTED',
      details: `Rejected ${reqItem.method} TrxID: ${reqItem.transactionId}. Reason: ${rejectionReason}`,
      timestamp: nowIso
    };

    const updatedPay: PaymentRequest = {
      ...reqItem,
      id,
      status: 'rejected',
      rejectionReason,
      verifiedAt: nowIso,
      verifiedBy: verifier
    };

    const writes: FirestoreWriteOp[] = [
      fsPayDoc
        ? {
            type: 'update',
            collection: 'paymentRequests',
            docId: id,
            patch: {
              status: 'rejected',
              rejectionReason,
              verifiedAt: nowIso,
              verifiedBy: verifier
            },
            currentDocument: fsPayUpdateTime ? { updateTime: fsPayUpdateTime } : { exists: true }
          }
        : {
            type: 'create',
            collection: 'paymentRequests',
            docId: id,
            data: {
              ...(updatedPay as unknown as Record<string, unknown>),
              subscriptionId: null
            }
          },
      {
        type: 'create',
        collection: 'auditLogs',
        docId: auditId,
        data: { ...auditEntry }
      }
    ];

    await ownerClient.commitWrites(writes);

    try {
      await Promise.all([
        upsertPaymentRequestD1(db, updatedPay, true, nowIso),
        writeAuditLogD1(db, auditEntry, true)
      ]);
    } catch {
      return {
        status: 503,
        payload: {
          success: false,
          error: 'D1_SYNC_FAILED_RECOVERY_REQUIRED',
          message:
            'Payment rejection was saved in Firestore, but edge D1 synchronization failed. Retry rejection to reconcile D1.',
          firestoreCommitted: true,
          d1Synced: false,
          recoveryRequired: true,
          paymentRequest: updatedPay
        }
      };
    }

    return { status: 200, payload: { success: true, paymentRequest: updatedPay } };
  }

  // ---------------------------------------------------------
  // 3. SUBSCRIPTIONS VALIDATION & OWNER ADMIN LISTING
  // ---------------------------------------------------------
  const activeSubMatch = pathname.match(/^\/api\/subscriptions\/active\/([^/]+)$/);
  if (activeSubMatch && method === 'GET') {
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

    const requestedUserId = decodeURIComponent(activeSubMatch[1]).trim();
    if (requestedUserId !== authUser.uid && !isOwnerUser(authUser, env)) {
      throw new WorkerHttpError(403, 'FORBIDDEN', 'Cannot access another user subscription.');
    }

    const userClient = firestoreClient.withToken(authUser.idToken);
    const [subStatus, complimentaryAccess, freeTrial] = await Promise.all([
      checkUserHasActiveSubscriptionKeyless(db, userClient, requestedUserId, nowMs),
      getComplimentaryAccessForUserKeyless(db, userClient, requestedUserId, nowMs),
      requestedUserId === authUser.uid
        ? getFreeTrialStatusKeyless(db, userClient, authUser, env, nowMs)
        : Promise.resolve(undefined)
    ]);
    if (!subStatus.active || !subStatus.activeSubscription) {
      return {
        status: 200,
        payload: {
          hasActiveSubscription: false,
          status: subStatus.active ? 'pro' : 'free',
          activeSubscription: null,
          complimentaryAccess,
          ...(freeTrial ? { freeTrial } : {})
        }
      };
    }

    const daysRemaining = Math.max(
      0,
      Math.ceil((new Date(subStatus.activeSubscription.expiresAt).getTime() - nowMs) / (1000 * 60 * 60 * 24))
    );

    return {
      status: 200,
      payload: {
        hasActiveSubscription: true,
        status: 'pro',
        activeSubscription: subStatus.activeSubscription,
        daysRemaining,
        complimentaryAccess,
        ...(freeTrial ? { freeTrial } : {})
      }
    };
  }

  if (pathname === '/api/admin/subscriptions' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const [fsDocs, d1Docs] = await Promise.all([
      ownerClient
        .listDocuments<Record<string, unknown>>('subscriptions', {
          pageSize: 500,
          maxPages: 10
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
      listSubscriptionsD1(db)
    ]);

    const subMap = new Map<string, Record<string, unknown> & { id: string }>();
    for (const d of d1Docs) {
      subMap.set(d.id, d as unknown as Record<string, unknown> & { id: string });
    }
    for (const d of fsDocs) {
      subMap.set(d.id, d);
    }
    const docs = Array.from(subMap.values());

    const uniqueUids = Array.from(
      new Set(
        docs
          .map(raw => (typeof raw.userId === 'string' ? raw.userId.trim() : ''))
          .filter(Boolean)
      )
    );
    const userDocsMap =
      uniqueUids.length > 0
        ? await ownerClient
            .batchGetDocuments<Record<string, unknown>>(
              uniqueUids.map(uid => ({ collection: 'users', docId: uid }))
            )
            .catch(() => new Map<string, Record<string, unknown> & { id: string }>())
        : new Map<string, Record<string, unknown> & { id: string }>();

    const mapped = docs.map(raw => {
      const activatedAt = timestampToIso(raw.activatedAt) || nowIso;
      const expiresAt = timestampToIso(raw.expiresAt) || new Date(0).toISOString();
      const createdAt = timestampToIso(raw.createdAt) || nowIso;
      const expMs = new Date(expiresAt).getTime();
      const isExpired = isNaN(expMs) || expMs <= nowMs;
      const daysRemaining = isNaN(expMs) ? 0 : Math.max(0, Math.ceil((expMs - nowMs) / (1000 * 60 * 60 * 24)));
      const rawStatus = String(raw.status || 'expired') as 'active' | 'expired' | 'cancelled';
      const ownerDoc = userDocsMap.get(String(raw.userId || '').trim());
      const resolvedStudentEmail =
        typeof ownerDoc?.email === 'string' && ownerDoc.email.trim()
          ? ownerDoc.email.trim()
          : typeof raw.studentEmail === 'string' && raw.studentEmail.trim()
          ? raw.studentEmail.trim()
          : '';

      return {
        ...(raw as unknown as Omit<UserSubscription, 'id'>),
        id: raw.id,
        ...(resolvedStudentEmail ? { studentEmail: resolvedStudentEmail } : {}),
        activatedAt,
        expiresAt,
        createdAt,
        status: isExpired && rawStatus === 'active' ? ('expired' as const) : rawStatus,
        daysRemaining
      };
    });

    mapped.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return { status: 200, payload: { subscriptions: mapped } };
  }

  // ---------------------------------------------------------
  // 3B. OWNER ADMIN STUDENT SEARCH & COMPLIMENTARY PACKAGE ACCESS
  // ---------------------------------------------------------
  if (pathname === '/api/admin/students/search' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const ownerUid = resolveEffectiveOwnerAdmin(env)?.uid || '';
    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const rawQuery = (ctx.url.searchParams.get('q') || '').trim().toLowerCase();
    const rawLimit = Number(ctx.url.searchParams.get('limit') || '50');
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 50;

    const [
      fsUsers,
      fsSubs,
      d1Subs,
      fsComp,
      d1Comp,
      fsTrials,
      d1Trials,
      d1Payments,
      profileMap
    ] = await Promise.all([
      ownerClient
        .listDocuments<Record<string, unknown>>('users', {
          pageSize: 500,
          maxPages: 10,
          fallbackToRunQueryOn403: true
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
      ownerClient
        .listDocuments<Record<string, unknown>>('subscriptions', {
          pageSize: 500,
          maxPages: 10,
          fallbackToRunQueryOn403: true
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
      listSubscriptionsD1(db).catch(() => [] as UserSubscription[]),
      ownerClient
        .listDocuments<Record<string, unknown>>('complimentaryAccess', {
          pageSize: 500,
          maxPages: 5,
          fallbackToRunQueryOn403: true
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
      listComplimentaryAccessD1(db, nowMs, 500).catch(() => [] as ComplimentaryPackageAccess[]),
      ownerClient
        .listDocuments<Record<string, unknown>>('freeTrials', {
          pageSize: 500,
          maxPages: 5,
          fallbackToRunQueryOn403: true
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
      listFreeTrialsD1(db, nowMs, 500).catch(() => [] as Array<{ uid: string; normalizedEmail: string; access: FreeTrialAccess }>),
      listPaymentRequestsD1(db).catch(() => [] as PaymentRequest[]),
      listStudentProfilesMapD1(db)
    ]);

    const legacyStr = (obj: unknown, key: string): string =>
      obj && typeof obj === 'object' ? String((obj as Record<string, unknown>)[key] || '') : '';
    const studentMap = new Map<string, AdminStudentSearchItem>();
    const upsertStudentSeed = (uid: string, seed: Partial<AdminStudentSearchItem>) => {
      const cleanUid = uid.trim();
      if (!cleanUid || cleanUid === ownerUid) return;
      const d1Prof = profileMap.get(cleanUid);
      const existing = studentMap.get(cleanUid);
      if (!existing) {
        studentMap.set(cleanUid, {
          uid: cleanUid,
          studentId: seed.studentId || d1Prof?.studentId || generateCandidateStudentIdFromUid(cleanUid),
          name: seed.name || d1Prof?.name || 'শিক্ষার্থী',
          email: seed.email || d1Prof?.email || '',
          phone: seed.phone || d1Prof?.phone || '',
          role: seed.role || 'student',
          registeredAt: seed.registeredAt ?? d1Prof?.registeredAt ?? null,
          paidSubscription: seed.paidSubscription ?? null,
          complimentaryAccess: seed.complimentaryAccess ?? null,
          freeTrial: seed.freeTrial ?? null,
          effectiveAccessSource: 'free'
        });
      } else {
        if (seed.studentId && !existing.studentId) existing.studentId = seed.studentId;
        if (seed.name && (!existing.name || existing.name === 'শিক্ষার্থী')) existing.name = seed.name;
        if (seed.email && !existing.email) existing.email = seed.email;
        if (seed.phone && !existing.phone) existing.phone = seed.phone;
        if (seed.role && existing.role === 'student') existing.role = seed.role;
        if (seed.registeredAt && !existing.registeredAt) existing.registeredAt = seed.registeredAt;
        if (seed.paidSubscription) existing.paidSubscription = seed.paidSubscription;
        if (seed.complimentaryAccess) existing.complimentaryAccess = seed.complimentaryAccess;
        if (seed.freeTrial) existing.freeTrial = seed.freeTrial;
      }
    };

    for (const [pUid, prof] of profileMap.entries()) {
      upsertStudentSeed(pUid, {
        studentId: prof.studentId,
        name: prof.name,
        email: prof.email,
        phone: prof.phone,
        registeredAt: prof.registeredAt
      });
    }

    for (const u of fsUsers) {
      if (u.id === ownerUid) continue;
      upsertStudentSeed(u.id, {
        ...(typeof u.studentId === 'string' && u.studentId ? { studentId: u.studentId } : {}),
        name: String(u.name || u.displayName || 'শিক্ষার্থী'),
        email: String(u.email || ''),
        phone: String(u.phone || ''),
        role: u.role === 'question_manager' ? 'question_manager' : 'student',
        registeredAt: (timestampToIso(u.createdAt) || (typeof u.createdAt === 'string' ? u.createdAt : null)) ?? null
      });
    }

    for (const p of d1Payments) {
      if (!p.userId) continue;
      upsertStudentSeed(p.userId, {
        name: p.studentName || legacyStr(p, 'userName') || 'শিক্ষার্থী',
        phone: p.studentPhone || legacyStr(p, 'userPhone') || ''
      });
    }

    // Merge subscriptions -> keep highest-expiry active paid subscription per student
    const subMerged = new Map<string, UserSubscription>();
    for (const s of d1Subs) subMerged.set(s.id, s);
    for (const raw of fsSubs) {
      const norm = normalizeSubscriptionDoc(raw, raw.id);
      if (norm) subMerged.set(norm.id, norm);
    }
    for (const sub of subMerged.values()) {
      if (!sub.userId || sub.userId === ownerUid) continue;
      const expMs = Date.parse(sub.expiresAt);
      const isActivePaid = sub.status === 'active' && Number.isFinite(expMs) && expMs > nowMs;
      upsertStudentSeed(sub.userId, {
        name: sub.studentName || legacyStr(sub, 'userName') || 'শিক্ষার্থী',
        email: sub.studentEmail || '',
        phone: sub.studentPhone || legacyStr(sub, 'userPhone') || ''
      });
      if (isActivePaid) {
        const entry = studentMap.get(sub.userId);
        if (entry) {
          const prevExp = entry.paidSubscription ? Date.parse(entry.paidSubscription.expiresAt) : 0;
          if (!entry.paidSubscription || expMs > prevExp) {
            entry.paidSubscription = sub;
          }
        }
      }
    }

    // Merge free trials
    for (const t of fsTrials) {
      const expIso = timestampToIso(t.expiresAt);
      const actIso = timestampToIso(t.activatedAt) || expIso;
      const regIso = timestampToIso(t.registeredAt) || actIso;
      if (expIso && actIso && regIso) {
        const expMs = Date.parse(expIso);
        const granted = t.trialGranted !== false;
        const isActive = granted && Number.isFinite(expMs) && expMs > nowMs;
        upsertStudentSeed(t.id, {
          email: typeof t.normalizedEmail === 'string' ? t.normalizedEmail : '',
          freeTrial: {
            eligible: isActive,
            status: !granted ? 'ineligible' : isActive ? 'active' : 'expired',
            trialGranted: granted,
            registeredAt: regIso,
            activatedAt: actIso,
            expiresAt: expIso,
            durationHours: 72,
            remainingMs: isActive ? Math.max(0, expMs - nowMs) : 0,
            isExpired: !isActive,
            denialReason: typeof t.denialReason === 'string' ? t.denialReason : null
          }
        });
      }
    }
    for (const t of d1Trials) {
      upsertStudentSeed(t.uid, {
        email: t.normalizedEmail || '',
        freeTrial: t.access
      });
    }

    // Merge complimentary access
    for (const c of d1Comp) {
      upsertStudentSeed(c.userId, {
        name: c.studentName || 'শিক্ষার্থী',
        email: c.studentEmail || '',
        phone: c.studentPhone || '',
        complimentaryAccess: c
      });
    }
    for (const raw of fsComp) {
      const norm = normalizeComplimentaryAccessDoc(raw, raw.id, nowMs);
      if (norm) {
        upsertStudentSeed(norm.userId, {
          name: norm.studentName || 'শিক্ষার্থী',
          email: norm.studentEmail || '',
          phone: norm.studentPhone || '',
          complimentaryAccess: norm
        });
      }
    }

    // Include Firebase Authentication accounts even when no Firestore/D1 profile exists.
    const authVerificationByUid = new Map<string, boolean>();
    let authDirectoryPartial = !env.FIREBASE_AUTH;
    if (env.FIREBASE_AUTH) {
      try {
      let nextPageToken = '';
      for (let page = 0; page < 10; page += 1) {
        const batchUrl = new URL(
          `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:batchGet`
        );
        batchUrl.searchParams.set('maxResults', '1000');
        if (nextPageToken) batchUrl.searchParams.set('nextPageToken', nextPageToken);

        const batchResponse = await env.FIREBASE_AUTH.fetch(new Request(batchUrl.toString(), {
          method: 'GET'
        }));
        if (!batchResponse.ok) {
          throw new WorkerHttpError(502, 'FIREBASE_AUTH_LIST_FAILED', 'Firebase Authentication থেকে শিক্ষার্থীদের তালিকা আনা যায়নি।');
        }

        const batchData = await batchResponse.json() as {
          users?: Array<{
            localId?: string;
            email?: string;
            displayName?: string;
            phoneNumber?: string;
            createdAt?: string;
            emailVerified?: boolean;
          }>;
          nextPageToken?: string;
        };

        for (const user of batchData.users || []) {
          if (!user.localId || user.localId === ownerUid) continue;

          const createdAtMs = Number(user.createdAt);
          const registeredAt = Number.isFinite(createdAtMs) && createdAtMs > 0
            ? new Date(createdAtMs).toISOString()
            : null;

          upsertStudentSeed(user.localId, {
            name: user.displayName || 'শিক্ষার্থী',
            email: user.email || '',
            phone: user.phoneNumber || '',
            registeredAt
          });

          if (typeof user.emailVerified === 'boolean') {
            authVerificationByUid.set(user.localId, user.emailVerified);
          }
        }

        nextPageToken = batchData.nextPageToken || '';
        if (!nextPageToken) break;
      }
      if (nextPageToken) authDirectoryPartial = true;
      } catch (err) {
        if (studentMap.size === 0) throw err;
        authDirectoryPartial = true;
        console.warn('[SanadPrep] Firebase Auth directory unavailable; using existing student profiles.');
      }
    }
    let students = Array.from(studentMap.values()).map(s => {
      const hasPaid = Boolean(
        s.paidSubscription &&
          s.paidSubscription.status === 'active' &&
          Date.parse(s.paidSubscription.expiresAt) > nowMs
      );
      const hasComp = isComplimentaryAccessActive(s.complimentaryAccess, nowMs);
      const hasTrial = Boolean(
        s.freeTrial &&
          s.freeTrial.status === 'active' &&
          s.freeTrial.trialGranted !== false &&
          s.freeTrial.expiresAt &&
          Date.parse(s.freeTrial.expiresAt) > nowMs
      );
      return {
        ...s,
        effectiveAccessSource: hasPaid
          ? ('paid' as const)
          : hasComp
          ? ('complimentary' as const)
          : hasTrial
          ? ('free_trial' as const)
          : ('free' as const)
      };
    });

    if (rawQuery) {
      students = students.filter(s => {
        const hay = `${s.uid} ${s.studentId || ''} ${s.name} ${s.email} ${s.phone}`.toLowerCase();
        return hay.includes(rawQuery);
      });
    }

    students.sort((a, b) => {
      const rank = (t: AdminStudentSearchItem['effectiveAccessSource']) =>
        t === 'complimentary' ? 0 : t === 'paid' ? 1 : t === 'free_trial' ? 2 : 3;
      const aTime = Date.parse(a.registeredAt || '') || 0;
      const bTime = Date.parse(b.registeredAt || '') || 0;
      if (aTime !== bTime) return bTime - aTime;
      const diff = rank(a.effectiveAccessSource) - rank(b.effectiveAccessSource);
      if (diff !== 0) return diff;
      return (a.name || a.email || a.uid).localeCompare(b.name || b.email || b.uid);
    });

    const selectedStudents = students.slice(0, limit);
    const verificationByUid = new Map<string, boolean>(authVerificationByUid);

    // Firebase Auth is the authoritative source for email verification.
    if (env.FIREBASE_AUTH && selectedStudents.length > 0) {
      try {
        const lookupResponse = await env.FIREBASE_AUTH.fetch(new Request(
          `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:lookup`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ localId: selectedStudents.map(student => student.uid) })
          }
        ));

        if (lookupResponse.ok) {
          const lookupData = await lookupResponse.json() as {
            users?: Array<{ localId?: string; emailVerified?: boolean }>;
          };
          for (const user of lookupData.users || []) {
            if (user.localId && typeof user.emailVerified === 'boolean') {
              verificationByUid.set(user.localId, user.emailVerified);
            }
          }
        }
      } catch {
        // Keep status unknown if Firebase Auth lookup fails.
      }
    }

    for (const student of selectedStudents) {
      student.emailVerified = verificationByUid.get(student.uid) ?? null;
    }

    return {
      status: 200,
      payload: {
        students: selectedStudents,
        total: students.length,
        authDirectoryPartial
      }
    };
  }

  // Owner Admin: manually verify a student's Firebase Authentication email.
  if (pathname === '/api/admin/students/verify-email' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const body = await parsePhase3JsonBody(ctx.request);
    const targetUid = typeof body.userId === 'string' ? body.userId.trim() : '';

    if (!targetUid || targetUid.length > 128) {
      throw new WorkerHttpError(400, 'INVALID_USER_ID', 'সঠিক শিক্ষার্থী নির্বাচন করুন।');
    }

    const ownerUid = resolveEffectiveOwnerAdmin(env)?.uid || '';
    if (targetUid === authUser.uid || (ownerUid && targetUid === ownerUid)) {
      throw new WorkerHttpError(400, 'OWNER_VERIFICATION_BLOCKED', 'Owner Admin account এইভাবে পরিবর্তন করা যাবে না।');
    }

    if (!env.FIREBASE_AUTH) {
      throw new WorkerHttpError(503, 'FIREBASE_AUTH_UNAVAILABLE', 'Firebase Authentication সংযোগ বর্তমানে পাওয়া যাচ্ছে না।');
    }

    const endpoint = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:lookup`;
    const lookupResponse = await env.FIREBASE_AUTH.fetch(new Request(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ localId: [targetUid] })
    }));

    if (!lookupResponse.ok) {
      throw new WorkerHttpError(502, 'FIREBASE_AUTH_LOOKUP_FAILED', 'Firebase থেকে শিক্ষার্থীর তথ্য যাচাই করা যায়নি।');
    }

    const lookupData = await lookupResponse.json() as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const target = (lookupData.users || []).find(user => user.localId === targetUid);

    if (!target) {
      throw new WorkerHttpError(404, 'STUDENT_NOT_FOUND', 'Firebase Authentication-এ শিক্ষার্থীকে পাওয়া যায়নি।');
    }

    if (target.emailVerified === true) {
      return {
        status: 200,
        payload: {
          success: true,
          emailVerified: true,
          uid: targetUid,
          email: target.email || '',
          alreadyVerified: true
        }
      };
    }

    const updateResponse = await env.FIREBASE_AUTH.fetch(new Request(
      `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:update`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ localId: targetUid, emailVerified: true })
      }
    ));

    if (!updateResponse.ok) {
      throw new WorkerHttpError(502, 'FIREBASE_AUTH_UPDATE_FAILED', 'Firebase email verification সম্পন্ন করা যায়নি।');
    }

    const updateData = await updateResponse.json() as {
      localId?: string;
      email?: string;
      emailVerified?: boolean;
    };

    if (updateData.localId !== targetUid || updateData.emailVerified !== true) {
      throw new WorkerHttpError(502, 'FIREBASE_AUTH_UPDATE_UNCONFIRMED', 'Firebase verification পরিবর্তন নিশ্চিত করতে পারেনি।');
    }

    const auditEntry: AuditLog = {
      id: makeAuditId(nowMs),
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'ADMIN_MANUAL_EMAIL_VERIFICATION',
      details: `Manually verified Firebase Auth email for ${target.email || targetUid}; targetUid=${targetUid}; method=owner_admin_manual`,
      timestamp: nowIso
    };
    await writeAuditLogD1(db, auditEntry, false);

    return {
      status: 200,
      payload: {
        success: true,
        emailVerified: true,
        uid: targetUid,
        email: updateData.email || target.email || '',
        alreadyVerified: false
      }
    };
  }
  if (pathname === '/api/admin/complimentary-access' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const filterUserId = (ctx.url.searchParams.get('userId') || '').trim();
    const ownerClient = firestoreClient.withToken(authUser.idToken);

    const [fsRecords, d1Records, fsAudits, d1Audits] = await Promise.all([
      ownerClient
        .listDocuments<Record<string, unknown>>('complimentaryAccess', {
          pageSize: 500,
          maxPages: 5,
          fallbackToRunQueryOn403: true
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
      listComplimentaryAccessD1(db, nowMs, 500).catch(() => [] as ComplimentaryPackageAccess[]),
      ownerClient
        .listDocuments<Record<string, unknown>>('complimentaryAuditLogs', {
          pageSize: 500,
          maxPages: 5,
          fallbackToRunQueryOn403: true
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
      listComplimentaryAuditLogsD1(db, {
        ...(filterUserId ? { userId: filterUserId } : {}),
        limit: 300
      }).catch(() => [] as ComplimentaryPackageAuditEntry[])
    ]);

    const recordMap = new Map<string, ComplimentaryPackageAccess>();
    for (const r of d1Records) {
      recordMap.set(r.userId, r);
    }
    for (const raw of fsRecords) {
      const norm = normalizeComplimentaryAccessDoc(raw, raw.id, nowMs);
      if (norm) {
        const prev = recordMap.get(norm.userId);
        if (!prev || Date.parse(norm.updatedAt) >= Date.parse(prev.updatedAt)) {
          recordMap.set(norm.userId, norm);
        }
      }
    }

    let records = Array.from(recordMap.values());
    if (filterUserId) {
      records = records.filter(r => r.userId === filterUserId);
    }
    records.sort((a, b) => {
      if (a.status === 'active' && b.status !== 'active') return -1;
      if (a.status !== 'active' && b.status === 'active') return 1;
      return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    });

    const auditMap = new Map<string, ComplimentaryPackageAuditEntry>();
    for (const log of d1Audits) {
      auditMap.set(log.id, log);
    }
    for (const raw of fsAudits) {
      const id = String(raw.id || '').trim();
      const userId = String(raw.userId || '').trim();
      const pkgId = String(raw.packageId || '').trim();
      const action = String(raw.action || '').trim() as ComplimentaryPackageAuditEntry['action'];
      if (!id || !userId || !isCanonicalComplimentaryPackageId(pkgId)) continue;
      if (!['GRANT', 'REPLACE', 'EXTEND', 'REVOKE'].includes(action)) continue;
      auditMap.set(id, {
        id,
        userId,
        studentName: String(raw.studentName || ''),
        studentEmail: String(raw.studentEmail || ''),
        action,
        packageId: pkgId,
        packageNameBn: String(raw.packageNameBn || pkgId),
        packageNameEn: String(raw.packageNameEn || pkgId),
        previousPackageId: isCanonicalComplimentaryPackageId(raw.previousPackageId)
          ? raw.previousPackageId
          : null,
        durationDays: Math.max(1, Number(raw.durationDays || 1)),
        startedAt: timestampToIso(raw.startedAt) || String(raw.startedAt || nowIso),
        expiresAt: timestampToIso(raw.expiresAt) || String(raw.expiresAt || nowIso),
        previousExpiresAt: raw.previousExpiresAt
          ? timestampToIso(raw.previousExpiresAt) || String(raw.previousExpiresAt)
          : null,
        actorUid: String(raw.actorUid || ''),
        actorEmail: String(raw.actorEmail || ''),
        reason: typeof raw.reason === 'string' ? raw.reason : null,
        notes: typeof raw.notes === 'string' ? raw.notes : null,
        timestamp: timestampToIso(raw.timestamp) || String(raw.timestamp || nowIso)
      });
    }

    let auditLogs = Array.from(auditMap.values());
    if (filterUserId) {
      auditLogs = auditLogs.filter(a => a.userId === filterUserId);
    }
    auditLogs.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

    return {
      status: 200,
      payload: {
        records,
        auditLogs: auditLogs.slice(0, 300)
      }
    };
  }

  if (pathname === '/api/admin/complimentary-access/grant' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const body = await parsePhase3JsonBody(ctx.request);
    const targetUserId = typeof body.userId === 'string' ? body.userId.trim() : '';
    const packageId = typeof body.packageId === 'string' ? body.packageId.trim() : '';
    const mode = body.mode === 'replace' ? 'replace' : 'grant';
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';

    if (!targetUserId || targetUserId.length > 128) {
      throw new WorkerHttpError(400, 'INVALID_USER_ID', 'Valid student userId is required.');
    }
    if (
      targetUserId === authUser.uid ||
      targetUserId === (resolveEffectiveOwnerAdmin(env)?.uid || '')
    ) {
      throw new WorkerHttpError(
        400,
        'CANNOT_GRANT_TO_OWNER',
        'Complimentary student access cannot be assigned to the Owner Admin account.'
      );
    }
    if (!isCanonicalComplimentaryPackageId(packageId)) {
      throw new WorkerHttpError(
        400,
        'INVALID_COMPLIMENTARY_PACKAGE',
        'Package must be one of pkg_pro_mock, pkg_monthly, pkg_long_course, or pkg_exam_pass.'
      );
    }
    const durationDays = parseStrictComplimentaryDays(body.durationDays, 'durationDays');

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const [student, pkgMeta, existingFs, existingD1] = await Promise.all([
      resolveRegisteredStudentWorker(db, ownerClient, targetUserId),
      resolveComplimentaryPackageMetaWorker(db, ownerClient, packageId),
      ownerClient.getDocument<Record<string, unknown>>('complimentaryAccess', targetUserId).catch(() => null),
      getComplimentaryAccessForUserKeyless(db, ownerClient, targetUserId, nowMs).catch(() => null)
    ]);

    const existing = existingFs
      ? normalizeComplimentaryAccessDoc(existingFs, targetUserId, nowMs)
      : existingD1;

    if (isComplimentaryAccessActive(existing, nowMs) && mode !== 'replace') {
      return {
        status: 409,
        payload: {
          error: 'DUPLICATE_COMPLIMENTARY_ACCESS',
          message:
            'This student already has an active complimentary package. Choose Replace or Extend instead.',
          existingAccess: existing
        }
      };
    }

    const startedAt = nowIso;
    const expiresAt = new Date(nowMs + durationDays * 24 * 60 * 60 * 1000).toISOString();
    const record: ComplimentaryPackageAccess = {
      id: targetUserId,
      userId: targetUserId,
      studentName: student.name,
      studentEmail: student.email,
      studentPhone: student.phone,
      packageId,
      packageNameBn: pkgMeta.nameBn,
      packageNameEn: pkgMeta.nameEn,
      status: 'active',
      durationDays,
      startedAt,
      expiresAt,
      grantedByUid: authUser.uid,
      grantedByEmail: authUser.email || '',
      grantedAt: nowIso,
      updatedAt: nowIso,
      revokedAt: null,
      revokedByUid: null,
      revokedByEmail: null,
      revokeReason: null,
      notes: notes || null,
      source: 'admin_complimentary',
      isComplimentary: true
    };

    const action = existing && existing.status === 'active' ? ('REPLACE' as const) : ('GRANT' as const);
    const compAuditId = `comp_log_${nowMs}_${Math.random().toString(36).slice(2, 8)}`;
    const auditEntry: ComplimentaryPackageAuditEntry = {
      id: compAuditId,
      userId: targetUserId,
      studentName: student.name,
      studentEmail: student.email,
      action,
      packageId,
      packageNameBn: pkgMeta.nameBn,
      packageNameEn: pkgMeta.nameEn,
      previousPackageId: existing?.packageId ?? null,
      durationDays,
      startedAt,
      expiresAt,
      previousExpiresAt: existing?.expiresAt ?? null,
      actorUid: authUser.uid,
      actorEmail: authUser.email || '',
      reason: action === 'REPLACE' ? 'Admin replaced active complimentary package' : null,
      notes: notes || null,
      timestamp: nowIso
    };

    const generalAuditId = makeAuditId(nowMs);
    const generalAudit: AuditLog = {
      id: generalAuditId,
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: action === 'REPLACE' ? 'COMPLIMENTARY_PACKAGE_REPLACED' : 'COMPLIMENTARY_PACKAGE_GRANTED',
      details: `${action === 'REPLACE' ? 'Replaced' : 'Granted'} complimentary ${packageId} for ${student.name} (${targetUserId}) for ${durationDays} days until ${expiresAt}.`,
      timestamp: nowIso
    };

    await ownerClient.commitWrites([
      {
        type: 'set',
        collection: 'complimentaryAccess',
        docId: targetUserId,
        data: buildFirestoreComplimentaryAccessPayload(record),
        merge: false
      },
      {
        type: 'set',
        collection: 'complimentaryAuditLogs',
        docId: compAuditId,
        data: buildFirestoreComplimentaryAuditPayload(auditEntry)
      },
      {
        type: 'set',
        collection: 'auditLogs',
        docId: generalAuditId,
        data: { ...generalAudit }
      }
    ]);

    await Promise.all([
      upsertComplimentaryAccessD1(db, record, true),
      insertComplimentaryAuditLogD1(db, auditEntry, true),
      writeAuditLogD1(db, generalAudit, true)
    ]);

    return {
      status: 200,
      payload: {
        success: true,
        action,
        complimentaryAccess: record,
        auditEntry
      }
    };
  }

  if (pathname === '/api/admin/complimentary-access/extend' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const body = await parsePhase3JsonBody(ctx.request);
    const targetUserId = typeof body.userId === 'string' ? body.userId.trim() : '';
    const requestedPkg = typeof body.packageId === 'string' ? body.packageId.trim() : '';
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';

    if (!targetUserId) {
      throw new WorkerHttpError(400, 'INVALID_USER_ID', 'Valid student userId is required.');
    }
    if (requestedPkg && !isCanonicalComplimentaryPackageId(requestedPkg)) {
      throw new WorkerHttpError(
        400,
        'INVALID_COMPLIMENTARY_PACKAGE',
        'Package must be one of pkg_pro_mock, pkg_monthly, pkg_long_course, or pkg_exam_pass.'
      );
    }
    const additionalDays = parseStrictComplimentaryDays(body.additionalDays, 'additionalDays');

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const [existingFs, existingD1] = await Promise.all([
      ownerClient.getDocument<Record<string, unknown>>('complimentaryAccess', targetUserId).catch(() => null),
      getComplimentaryAccessForUserKeyless(db, ownerClient, targetUserId, nowMs).catch(() => null)
    ]);
    const existing = existingFs
      ? normalizeComplimentaryAccessDoc(existingFs, targetUserId, nowMs)
      : existingD1;

    if (!existing) {
      throw new WorkerHttpError(
        404,
        'COMPLIMENTARY_ACCESS_NOT_FOUND',
        'No complimentary access record exists for this student.'
      );
    }
    if (existing.status === 'revoked') {
      throw new WorkerHttpError(
        409,
        'COMPLIMENTARY_ACCESS_REVOKED',
        'Revoked complimentary access cannot be extended. Grant a fresh complimentary package instead.'
      );
    }

    const nextPackageId: ComplimentaryCanonicalPackageId = isCanonicalComplimentaryPackageId(requestedPkg)
      ? requestedPkg
      : existing.packageId;
    const pkgMeta = await resolveComplimentaryPackageMetaWorker(db, ownerClient, nextPackageId);

    const prevExpMs = Date.parse(existing.expiresAt);
    const baseMs = Number.isFinite(prevExpMs) ? Math.max(nowMs, prevExpMs) : nowMs;
    const nextExpMs = baseMs + additionalDays * 24 * 60 * 60 * 1000;
    const startedMs = Date.parse(existing.startedAt);
    const totalDurationDays = Math.max(
      1,
      Math.ceil((nextExpMs - (Number.isFinite(startedMs) ? startedMs : nowMs)) / (1000 * 60 * 60 * 24))
    );
    if (totalDurationDays > MAX_COMPLIMENTARY_DAYS) {
      throw new WorkerHttpError(
        400,
        'DURATION_LIMIT_EXCEEDED',
        `Total complimentary duration cannot exceed ${MAX_COMPLIMENTARY_DAYS} days.`
      );
    }

    const expiresAt = new Date(nextExpMs).toISOString();
    const updated: ComplimentaryPackageAccess = {
      ...existing,
      packageId: nextPackageId,
      packageNameBn: pkgMeta.nameBn,
      packageNameEn: pkgMeta.nameEn,
      status: 'active',
      durationDays: totalDurationDays,
      expiresAt,
      updatedAt: nowIso,
      revokedAt: null,
      revokedByUid: null,
      revokedByEmail: null,
      revokeReason: null,
      notes: notes || existing.notes || null
    };

    const compAuditId = `comp_log_${nowMs}_${Math.random().toString(36).slice(2, 8)}`;
    const auditEntry: ComplimentaryPackageAuditEntry = {
      id: compAuditId,
      userId: targetUserId,
      studentName: updated.studentName,
      studentEmail: updated.studentEmail,
      action: 'EXTEND',
      packageId: nextPackageId,
      packageNameBn: pkgMeta.nameBn,
      packageNameEn: pkgMeta.nameEn,
      previousPackageId: existing.packageId,
      durationDays: additionalDays,
      startedAt: updated.startedAt,
      expiresAt,
      previousExpiresAt: existing.expiresAt,
      actorUid: authUser.uid,
      actorEmail: authUser.email || '',
      reason: null,
      notes: notes || null,
      timestamp: nowIso
    };

    const generalAuditId = makeAuditId(nowMs);
    const generalAudit: AuditLog = {
      id: generalAuditId,
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'COMPLIMENTARY_PACKAGE_EXTENDED',
      details: `Extended complimentary ${nextPackageId} for ${updated.studentName} (${targetUserId}) by ${additionalDays} days until ${expiresAt}.`,
      timestamp: nowIso
    };

    await ownerClient.commitWrites([
      {
        type: 'set',
        collection: 'complimentaryAccess',
        docId: targetUserId,
        data: buildFirestoreComplimentaryAccessPayload(updated),
        merge: false
      },
      {
        type: 'set',
        collection: 'complimentaryAuditLogs',
        docId: compAuditId,
        data: buildFirestoreComplimentaryAuditPayload(auditEntry)
      },
      {
        type: 'set',
        collection: 'auditLogs',
        docId: generalAuditId,
        data: { ...generalAudit }
      }
    ]);

    await Promise.all([
      upsertComplimentaryAccessD1(db, updated, true),
      insertComplimentaryAuditLogD1(db, auditEntry, true),
      writeAuditLogD1(db, generalAudit, true)
    ]);

    return {
      status: 200,
      payload: {
        success: true,
        complimentaryAccess: updated,
        auditEntry
      }
    };
  }

  if (pathname === '/api/admin/complimentary-access/revoke' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const body = await parsePhase3JsonBody(ctx.request);
    const targetUserId = typeof body.userId === 'string' ? body.userId.trim() : '';
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';

    if (!targetUserId) {
      throw new WorkerHttpError(400, 'INVALID_USER_ID', 'Valid student userId is required.');
    }

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const [existingFs, existingD1] = await Promise.all([
      ownerClient.getDocument<Record<string, unknown>>('complimentaryAccess', targetUserId).catch(() => null),
      getComplimentaryAccessForUserKeyless(db, ownerClient, targetUserId, nowMs).catch(() => null)
    ]);
    const existing = existingFs
      ? normalizeComplimentaryAccessDoc(existingFs, targetUserId, nowMs)
      : existingD1;

    if (!existing) {
      throw new WorkerHttpError(
        404,
        'COMPLIMENTARY_ACCESS_NOT_FOUND',
        'No complimentary access record exists for this student.'
      );
    }
    if (existing.status === 'revoked') {
      throw new WorkerHttpError(
        409,
        'ALREADY_REVOKED',
        'This complimentary package access is already revoked.'
      );
    }

    const revoked: ComplimentaryPackageAccess = {
      ...existing,
      status: 'revoked',
      updatedAt: nowIso,
      revokedAt: nowIso,
      revokedByUid: authUser.uid,
      revokedByEmail: authUser.email || '',
      revokeReason: reason || 'Revoked by Owner Admin'
    };

    const compAuditId = `comp_log_${nowMs}_${Math.random().toString(36).slice(2, 8)}`;
    const auditEntry: ComplimentaryPackageAuditEntry = {
      id: compAuditId,
      userId: targetUserId,
      studentName: revoked.studentName,
      studentEmail: revoked.studentEmail,
      action: 'REVOKE',
      packageId: revoked.packageId,
      packageNameBn: revoked.packageNameBn,
      packageNameEn: revoked.packageNameEn,
      previousPackageId: revoked.packageId,
      durationDays: revoked.durationDays,
      startedAt: revoked.startedAt,
      expiresAt: revoked.expiresAt,
      previousExpiresAt: existing.expiresAt,
      actorUid: authUser.uid,
      actorEmail: authUser.email || '',
      reason: revoked.revokeReason || null,
      notes: null,
      timestamp: nowIso
    };

    const generalAuditId = makeAuditId(nowMs);
    const generalAudit: AuditLog = {
      id: generalAuditId,
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'COMPLIMENTARY_PACKAGE_REVOKED',
      details: `Revoked complimentary ${revoked.packageId} for ${revoked.studentName} (${targetUserId}). Reason: ${revoked.revokeReason}`,
      timestamp: nowIso
    };

    await ownerClient.commitWrites([
      {
        type: 'set',
        collection: 'complimentaryAccess',
        docId: targetUserId,
        data: buildFirestoreComplimentaryAccessPayload(revoked),
        merge: false
      },
      {
        type: 'set',
        collection: 'complimentaryAuditLogs',
        docId: compAuditId,
        data: buildFirestoreComplimentaryAuditPayload(auditEntry)
      },
      {
        type: 'set',
        collection: 'auditLogs',
        docId: generalAuditId,
        data: { ...generalAudit }
      }
    ]);

    await Promise.all([
      upsertComplimentaryAccessD1(db, revoked, true),
      insertComplimentaryAuditLogD1(db, auditEntry, true),
      writeAuditLogD1(db, generalAudit, true)
    ]);

    return {
      status: 200,
      payload: {
        success: true,
        complimentaryAccess: revoked,
        auditEntry
      }
    };
  }

  // ---------------------------------------------------------
  // 4. OWNER ADMIN PACKAGES, CONFIG, SETTINGS, EXAMS & USERS
  // ---------------------------------------------------------
  if (pathname === '/api/admin/packages' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const [pkgDocs, d1Packages, configDoc] = await Promise.all([
      ownerClient.listDocuments<Record<string, unknown>>('packages', {
        pageSize: 50,
        maxPages: 2,
        fallbackToRunQueryOn403: true
      }),
      listPackagesCacheD1(db),
      ownerClient.getDocument<Record<string, unknown>>('config', 'examDate')
    ]);
    const examDateConfig = configDoc
      ? { ...INITIAL_EXAM_DATE_CONFIG, ...configDoc }
      : INITIAL_EXAM_DATE_CONFIG;

    const mergedMap = new Map<string, SubscriptionPackage>();
    for (const p of INITIAL_PACKAGES) {
      mergedMap.set(p.id, { ...p });
    }
    for (const p of d1Packages) {
      if (p?.id) mergedMap.set(p.id, p);
    }
    for (const d of pkgDocs) {
      const p = d as unknown as SubscriptionPackage;
      if (p?.id) {
        const prev = mergedMap.get(p.id);
        mergedMap.set(p.id, prev ? { ...prev, ...p } : p);
      }
    }

    const sortedPackages = sortPackagesByDisplayOrder(Array.from(mergedMap.values()));
    return { status: 200, payload: { packages: sortedPackages, examDateConfig } };
  }

  if (pathname === '/api/admin/packages/update' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const body = await parsePhase3JsonBody(ctx.request);
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!id) {
      throw new WorkerHttpError(400, 'INVALID_PACKAGE_ID', 'Package id is required.');
    }

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const [pkgDocs, d1Packages] = await Promise.all([
      ownerClient
        .listDocuments<Record<string, unknown>>('packages', {
          pageSize: 50,
          maxPages: 2,
          fallbackToRunQueryOn403: true
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
      listPackagesCacheD1(db)
    ]);

    const pkgDoc =
      pkgDocs.find(d => d.id === id) ||
      (await ownerClient.getDocument<Record<string, unknown>>('packages', id).catch(() => null));

    const mergedMap = new Map<string, SubscriptionPackage>();
    for (const p of INITIAL_PACKAGES) {
      mergedMap.set(p.id, { ...p, featuresBn: [...p.featuresBn], featuresEn: [...p.featuresEn] });
    }
    for (const p of d1Packages) {
      if (p?.id) mergedMap.set(p.id, p);
    }
    for (const d of pkgDocs) {
      const p = d as unknown as SubscriptionPackage;
      if (p?.id) {
        const prev = mergedMap.get(p.id);
        mergedMap.set(p.id, prev ? { ...prev, ...p } : p);
      }
    }
    if (pkgDoc) {
      const p = pkgDoc as unknown as SubscriptionPackage;
      const prev = mergedMap.get(id);
      mergedMap.set(id, prev ? { ...prev, ...p } : p);
    }

    const existing = mergedMap.get(id);
    if (!existing || !isCanonicalPackageId(id)) {
      throw new WorkerHttpError(404, 'PACKAGE_NOT_FOUND', 'Package not found in Firestore.');
    }

    if (body.price !== undefined) {
      const parsedPrice = Number(body.price);
      if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
        throw new WorkerHttpError(400, 'INVALID_PACKAGE_PRICE', 'Valid positive package price is required.');
      }
    }
    if (body.durationDays !== undefined) {
      const parsedDays = Number(body.durationDays);
      if (!Number.isFinite(parsedDays) || parsedDays <= 0) {
        throw new WorkerHttpError(400, 'INVALID_DURATION_DAYS', 'Valid positive durationDays is required.');
      }
    }

    const updatedPkg: SubscriptionPackage = {
      ...existing,
      ...(body.price !== undefined ? { price: Number(body.price) } : {}),
      ...(body.durationDays !== undefined ? { durationDays: Number(body.durationDays) } : {}),
      ...(body.isActive !== undefined ? { isActive: Boolean(body.isActive) } : {}),
      ...(body.popular !== undefined ? { popular: Boolean(body.popular) } : {}),
      ...(Array.isArray(body.featuresBn) ? { featuresBn: body.featuresBn.map(String) } : {}),
      ...(Array.isArray(body.featuresEn) ? { featuresEn: body.featuresEn.map(String) } : {}),
      updatedAt: nowIso
    };

    const auditEntry: AuditLog = {
      id: makeAuditId(nowMs),
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'UPDATE_PACKAGE',
      details: `${pkgDoc ? 'Updated' : 'Created'} package ${updatedPkg.nameEn}: Price=${updatedPkg.price}, Duration=${updatedPkg.durationDays ?? 'exam_date'}, Active=${updatedPkg.isActive}`,
      timestamp: nowIso
    };

    const writes: FirestoreWriteOp[] = [
      {
        type: 'set',
        collection: 'packages',
        docId: id,
        data: updatedPkg as unknown as Record<string, unknown>,
        merge: Boolean(pkgDoc)
      },
      {
        type: 'set',
        collection: 'auditLogs',
        docId: auditEntry.id,
        data: { ...auditEntry }
      }
    ];

    if (updatedPkg.id === 'pkg_exam_pass' && body.price !== undefined) {
      writes.push({
        type: 'set',
        collection: 'config',
        docId: 'examDate',
        data: { examPassPrice: Number(updatedPkg.price), lastUpdated: nowIso },
        merge: true
      });
    }

    await ownerClient.commitWrites(writes);
    await Promise.all([
      upsertPackagesCacheD1(db, [updatedPkg], nowIso),
      writeAuditLogD1(db, auditEntry, true)
    ]);
    return { status: 200, payload: { success: true, package: updatedPkg } };
  }

  const detailsMatch = pathname.match(/^\/api\/admin\/packages\/([^/]+)\/details$/);
  if (detailsMatch && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const id = decodeURIComponent(detailsMatch[1]).trim();
    if (!id || !isCanonicalPackageId(id)) {
      throw new WorkerHttpError(404, 'PACKAGE_NOT_FOUND', 'Canonical subscription package not found.');
    }

    const body = await parsePhase3JsonBody(ctx.request);
    if (body.id !== undefined && String(body.id).trim() !== id) {
      throw new WorkerHttpError(400, 'IMMUTABLE_PACKAGE_ID', 'Canonical package ID cannot be altered.');
    }

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const [pkgDocs, d1Packages] = await Promise.all([
      ownerClient
        .listDocuments<Record<string, unknown>>('packages', {
          pageSize: 50,
          maxPages: 2,
          fallbackToRunQueryOn403: true
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
      listPackagesCacheD1(db)
    ]);

    const pkgDoc =
      pkgDocs.find(d => d.id === id) ||
      (await ownerClient.getDocument<Record<string, unknown>>('packages', id).catch(() => null));

    const mergedMap = new Map<string, SubscriptionPackage>();
    for (const p of INITIAL_PACKAGES) {
      mergedMap.set(p.id, { ...p, featuresBn: [...p.featuresBn], featuresEn: [...p.featuresEn] });
    }
    for (const p of d1Packages) {
      if (p?.id) mergedMap.set(p.id, p);
    }
    for (const d of pkgDocs) {
      const p = d as unknown as SubscriptionPackage;
      if (p?.id) {
        const prev = mergedMap.get(p.id);
        mergedMap.set(p.id, prev ? { ...prev, ...p } : p);
      }
    }
    if (pkgDoc) {
      const p = pkgDoc as unknown as SubscriptionPackage;
      const prev = mergedMap.get(id);
      mergedMap.set(id, prev ? { ...prev, ...p } : p);
    }

    const existing = mergedMap.get(id);
    if (!existing) {
      throw new WorkerHttpError(404, 'PACKAGE_NOT_FOUND', 'Package not found.');
    }

    const validation = validatePackageDetailsPatch({
      packageId: id,
      patch: body,
      existingPackage: existing,
      allPackages: Array.from(mergedMap.values())
    });
    if (!validation.ok) {
      throw new WorkerHttpError(validation.status, validation.code, validation.message);
    }

    const updatedPkg: SubscriptionPackage = {
      ...validation.updated,
      updatedAt: nowIso
    };

    const auditEntry: AuditLog = {
      id: makeAuditId(nowMs),
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'UPDATE_PACKAGE_DETAILS',
      details: `Updated package ${updatedPkg.id} ("${updatedPkg.nameEn}", order=${updatedPkg.displayOrder}): Price=${updatedPkg.price}, Active=${updatedPkg.isActive}`,
      timestamp: nowIso
    };

    const writes: FirestoreWriteOp[] = [
      {
        type: 'set',
        collection: 'packages',
        docId: id,
        data: updatedPkg as unknown as Record<string, unknown>,
        merge: Boolean(pkgDoc)
      },
      {
        type: 'set',
        collection: 'auditLogs',
        docId: auditEntry.id,
        data: { ...auditEntry }
      }
    ];

    if (updatedPkg.id === 'pkg_exam_pass' && body.price !== undefined) {
      writes.push({
        type: 'set',
        collection: 'config',
        docId: 'examDate',
        data: { examPassPrice: Number(updatedPkg.price), lastUpdated: nowIso },
        merge: true
      });
    }

    await ownerClient.commitWrites(writes);
    await Promise.all([
      upsertPackagesCacheD1(db, [updatedPkg], nowIso),
      writeAuditLogD1(db, auditEntry, true)
    ]);
    return { status: 200, payload: { success: true, package: updatedPkg } };
  }

  const discountMatch = pathname.match(/^\/api\/admin\/packages\/([^/]+)\/discount$/);
  if (discountMatch && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const id = decodeURIComponent(discountMatch[1]).trim();
    if (!id || !isCanonicalPackageId(id)) {
      throw new WorkerHttpError(404, 'PACKAGE_NOT_FOUND', 'Canonical subscription package not found.');
    }

    const body = await parsePhase3JsonBody(ctx.request);
    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const [pkgDoc, d1Packages, configDoc] = await Promise.all([
      ownerClient.getDocument<Record<string, unknown>>('packages', id).catch(() => null),
      listPackagesCacheD1(db),
      ownerClient.getDocument<Record<string, unknown>>('config', 'examDate').catch(() => null)
    ]);

    const baselinePkg = INITIAL_PACKAGES.find(p => p.id === id);
    const d1Pkg = d1Packages.find(p => p.id === id);
    const existing: SubscriptionPackage | undefined = pkgDoc
      ? ({ ...(baselinePkg || {}), ...(d1Pkg || {}), ...(pkgDoc as unknown as SubscriptionPackage) } as SubscriptionPackage)
      : d1Pkg || (baselinePkg ? { ...baselinePkg } : undefined);

    if (!existing) {
      throw new WorkerHttpError(404, 'PACKAGE_NOT_FOUND', 'Package not found.');
    }

    const examPassPrice =
      configDoc && typeof configDoc.examPassPrice === 'number'
        ? configDoc.examPassPrice
        : INITIAL_EXAM_DATE_CONFIG.examPassPrice;
    const originalPrice = resolveBasePackagePrice(existing, examPassPrice);

    const clearDiscount = body.clear === true;
    const discountValidation = clearDiscount
      ? {
          ok: true as const,
          discount: {
            enabled: false,
            discountType: 'percentage' as const,
            discountValue: 0,
            updatedAt: nowIso
          }
        }
      : validatePackageDiscountInput(body, originalPrice);

    if (!discountValidation.ok) {
      throw new WorkerHttpError(400, discountValidation.code, discountValidation.message);
    }

    const updatedPkg: SubscriptionPackage = {
      ...existing,
      discount: { ...discountValidation.discount, updatedAt: nowIso },
      updatedAt: nowIso
    };

    const preview = computeEffectivePackagePrice({
      pkg: updatedPkg,
      examPassPrice,
      couponCode: updatedPkg.discount?.couponCode,
      nowMs
    });

    const auditEntry: AuditLog = {
      id: makeAuditId(nowMs),
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: updatedPkg.discount?.enabled ? 'UPDATE_PACKAGE_DISCOUNT' : 'DISABLE_PACKAGE_DISCOUNT',
      details: updatedPkg.discount?.enabled
        ? `Configured ${updatedPkg.discount.discountType} (${updatedPkg.discount.discountValue}) discount on ${updatedPkg.id}; preview=৳${preview.finalPrice} (from ৳${originalPrice})`
        : `Disabled discount on ${updatedPkg.id} (reverted to ৳${originalPrice})`,
      timestamp: nowIso
    };

    await ownerClient.commitWrites([
      {
        type: 'set',
        collection: 'packages',
        docId: id,
        data: updatedPkg as unknown as Record<string, unknown>,
        merge: Boolean(pkgDoc)
      },
      {
        type: 'set',
        collection: 'auditLogs',
        docId: auditEntry.id,
        data: { ...auditEntry }
      }
    ]);
    await Promise.all([
      upsertPackagesCacheD1(db, [updatedPkg], nowIso),
      writeAuditLogD1(db, auditEntry, true)
    ]);

    return {
      status: 200,
      payload: {
        success: true,
        package: updatedPkg,
        pricingPreview: preview
      }
    };
  }

  if (pathname === '/api/admin/exam-config' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const body = await parsePhase3JsonBody(ctx.request);
    const hasTargetExamDateField = Object.prototype.hasOwnProperty.call(body, 'targetExamDate');
    let nextTargetExamDatePatch: { targetExamDate: string } | undefined;
    let announcedTargetExamDate = '';
    if (hasTargetExamDateField) {
      if (body.targetExamDate === null || body.targetExamDate === '') {
        nextTargetExamDatePatch = { targetExamDate: '' };
      } else if (typeof body.targetExamDate === 'string') {
        const trimmed = body.targetExamDate.trim();
        if (!trimmed) {
          nextTargetExamDatePatch = { targetExamDate: '' };
        } else {
          const parsedDate = new Date(trimmed);
          if (isNaN(parsedDate.getTime())) {
            throw new WorkerHttpError(400, 'INVALID_EXAM_DATE', 'Invalid targetExamDate format.');
          }
          nextTargetExamDatePatch = { targetExamDate: trimmed };
          announcedTargetExamDate = trimmed;
        }
      } else {
        throw new WorkerHttpError(400, 'INVALID_EXAM_DATE', 'Invalid targetExamDate format.');
      }
    }

    const examDatePolicy =
      body.examDatePolicy === 'extend_all' || body.examDatePolicy === 'new_only'
        ? body.examDatePolicy
        : undefined;
    const examPassPrice = body.examPassPrice;
    const examTitleBn = typeof body.examTitleBn === 'string' ? body.examTitleBn.trim() : undefined;
    const examTitleEn = typeof body.examTitleEn === 'string' ? body.examTitleEn.trim() : undefined;

    if (examPassPrice !== undefined) {
      const parsedPrice = Number(examPassPrice);
      if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
        throw new WorkerHttpError(400, 'INVALID_PACKAGE_PRICE', 'Valid positive examPassPrice is required.');
      }
    }

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const configDoc = await ownerClient.getDocument<Record<string, unknown>>('config', 'examDate');
    const currentConfig: ExamDateConfig = {
      ...INITIAL_EXAM_DATE_CONFIG,
      ...(configDoc ? (configDoc as Partial<ExamDateConfig>) : {})
    };

    const nextConfig: ExamDateConfig = {
      ...currentConfig,
      ...(nextTargetExamDatePatch ? nextTargetExamDatePatch : {}),
      ...(examDatePolicy ? { examDatePolicy } : {}),
      ...(examPassPrice !== undefined ? { examPassPrice: Number(examPassPrice) } : {}),
      ...(examTitleBn ? { examTitleBn } : {}),
      ...(examTitleEn ? { examTitleEn } : {}),
      lastUpdated: nowIso
    };

    const targetExamDate = announcedTargetExamDate;
    const pendingUpdates: Array<{ subId: string; userId: string; raw?: UserSubscription }> = [];
    if (nextConfig.examDatePolicy === 'extend_all' && targetExamDate) {
      const examPassSubs = await ownerClient.runQuery<Record<string, unknown>>({
        collection: 'subscriptions',
        where: [{ field: 'packageId', op: 'EQUAL', value: 'pkg_exam_pass' }]
      });
      for (const s of examPassSubs) {
        if (s.status === 'active') {
          pendingUpdates.push({
            subId: s.id,
            userId: String(s.userId),
            raw: s as unknown as UserSubscription
          });
        }
      }
    }

    const writes: FirestoreWriteOp[] = [
      {
        type: 'set',
        collection: 'config',
        docId: 'examDate',
        data: nextConfig as unknown as Record<string, unknown>,
        merge: true
      }
    ];

    if (examPassPrice !== undefined) {
      const epDoc = await ownerClient.getDocument<Record<string, unknown>>('packages', 'pkg_exam_pass');
      if (epDoc) {
        writes.push({
          type: 'update',
          collection: 'packages',
          docId: 'pkg_exam_pass',
          patch: { price: Number(examPassPrice), updatedAt: nowIso }
        });
      }
    }

    if (targetExamDate) {
      const nextIso = new Date(targetExamDate).toISOString();
      const nextTs = new FirestoreTimestampValue(nextIso);
      for (const item of pendingUpdates) {
        writes.push({
          type: 'update',
          collection: 'subscriptions',
          docId: item.subId,
          patch: {
            expiresAt: nextTs,
            targetExamDateSnapshot: targetExamDate
          }
        });
        writes.push({
          type: 'set',
          collection: 'users',
          docId: item.userId,
          data: { subscriptionExpiresAt: nextTs },
          merge: true
        });
      }
    }

    const auditEntry: AuditLog = {
      id: makeAuditId(nowMs),
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'UPDATE_EXAM_DATE_CONFIG',
      details: `Updated exam date config (${nextConfig.targetExamDate}). Policy: ${nextConfig.examDatePolicy}. Affected: ${pendingUpdates.length}.`,
      timestamp: nowIso
    };
    writes.push({
      type: 'set',
      collection: 'auditLogs',
      docId: auditEntry.id,
      data: { ...auditEntry }
    });

    await commitWritesChunked(ownerClient, writes);
    await writeAuditLogD1(db, auditEntry, true);

    if (targetExamDate && pendingUpdates.length > 0) {
      const nextIso = new Date(targetExamDate).toISOString();
      for (const item of pendingUpdates) {
        if (item.raw) {
          await upsertSubscriptionD1(
            db,
            {
              ...item.raw,
              expiresAt: nextIso,
              targetExamDateSnapshot: targetExamDate
            },
            true
          ).catch(() => undefined);
        }
      }
    }

    return {
      status: 200,
      payload: {
        success: true,
        examDateConfig: nextConfig,
        affectedSubscribers: pendingUpdates.length
      }
    };
  }

  if (pathname === '/api/admin/payment-settings' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const body = await parsePhase3JsonBody(ctx.request);
    const {
      bkashNumber,
      nagadNumber,
      packagePrice,
      instructionsBn,
      instructionsEn,
      whatsappNumber,
      whatsappMessage
    } = body;

    const bdWalletRegex = /^01[3-9]\d{8}$/;
    if (bkashNumber !== undefined && !bdWalletRegex.test(String(bkashNumber).trim())) {
      throw new WorkerHttpError(
        400,
        'INVALID_PAYMENT_NUMBER',
        'bKash নম্বরটি সঠিক ১১ ডিজিটের বাংলাদেশি মোবাইল নম্বর হতে হবে (যেমন: 017xxxxxxxx)।'
      );
    }
    if (nagadNumber !== undefined && !bdWalletRegex.test(String(nagadNumber).trim())) {
      throw new WorkerHttpError(
        400,
        'INVALID_PAYMENT_NUMBER',
        'Nagad নম্বরটি সঠিক ১১ ডিজিটের বাংলাদেশি মোবাইল নম্বর হতে হবে (যেমন: 017xxxxxxxx)।'
      );
    }
    if (packagePrice !== undefined) {
      const parsedPrice = Number(packagePrice);
      if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
        throw new WorkerHttpError(400, 'INVALID_PACKAGE_PRICE', 'Valid positive packagePrice is required.');
      }
    }
    if (whatsappNumber !== undefined) {
      const waDigits = String(whatsappNumber).replace(/[^0-9]/g, '');
      if (waDigits.length < 10 || waDigits.length > 15) {
        throw new WorkerHttpError(
          400,
          'INVALID_WHATSAPP_NUMBER',
          'Valid WhatsApp number (10-15 digits) is required.'
        );
      }
    }

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const [payDoc, supDoc] = await Promise.all([
      ownerClient.getDocument<Record<string, unknown>>('config', 'paymentSettings'),
      ownerClient.getDocument<Record<string, unknown>>('config', 'supportSettings')
    ]);

    const currentPay: PaymentSettings = {
      ...DEFAULT_PAYMENT_SETTINGS,
      ...(payDoc ? (payDoc as Partial<PaymentSettings>) : {})
    };
    const currentSup: SupportContactSettings = {
      ...DEFAULT_SUPPORT_SETTINGS,
      ...(supDoc ? (supDoc as Partial<SupportContactSettings>) : {})
    };

    const nextPay: PaymentSettings = {
      ...currentPay,
      ...(bkashNumber !== undefined ? { bkashNumber: String(bkashNumber).trim() } : {}),
      ...(nagadNumber !== undefined ? { nagadNumber: String(nagadNumber).trim() } : {}),
      ...(packagePrice !== undefined ? { packagePrice: Number(packagePrice) } : {}),
      ...(instructionsBn !== undefined ? { instructionsBn: String(instructionsBn).trim() } : {}),
      ...(instructionsEn !== undefined ? { instructionsEn: String(instructionsEn).trim() } : {}),
      ...(whatsappNumber !== undefined ? { whatsappNumber: String(whatsappNumber).trim() } : {}),
      ...(whatsappMessage !== undefined ? { whatsappMessage: String(whatsappMessage).trim() } : {})
    };

    const nextSup: SupportContactSettings = {
      ...currentSup,
      ...(whatsappNumber !== undefined ? { whatsappNumber: String(whatsappNumber).trim() } : {}),
      ...(whatsappMessage !== undefined ? { whatsappMessage: String(whatsappMessage).trim() } : {})
    };

    const auditEntry: AuditLog = {
      id: makeAuditId(nowMs),
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'UPDATE_PAYMENT_SETTINGS',
      details: `Updated Payment Numbers: bKash=${nextPay.bkashNumber}, Nagad=${nextPay.nagadNumber}`,
      timestamp: nowIso
    };

    await ownerClient.commitWrites([
      {
        type: 'set',
        collection: 'config',
        docId: 'paymentSettings',
        data: { ...nextPay, updatedAt: nowIso },
        merge: true
      },
      {
        type: 'set',
        collection: 'config',
        docId: 'supportSettings',
        data: { ...nextSup, updatedAt: nowIso },
        merge: true
      },
      {
        type: 'set',
        collection: 'auditLogs',
        docId: auditEntry.id,
        data: { ...auditEntry }
      }
    ]);
    await writeAuditLogD1(db, auditEntry, true);

    return {
      status: 200,
      payload: {
        success: true,
        paymentSettings: nextPay,
        supportSettings: nextSup
      }
    };
  }

  if (pathname === '/api/admin/support-settings' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const body = await parsePhase3JsonBody(ctx.request);
    const { whatsappNumber, whatsappMessage } = body;

    if (whatsappNumber !== undefined) {
      const waDigits = String(whatsappNumber).replace(/[^0-9]/g, '');
      if (waDigits.length < 10 || waDigits.length > 15) {
        throw new WorkerHttpError(
          400,
          'INVALID_WHATSAPP_NUMBER',
          'Valid WhatsApp number (10-15 digits) is required.'
        );
      }
    }

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const [supDoc, payDoc] = await Promise.all([
      ownerClient.getDocument<Record<string, unknown>>('config', 'supportSettings'),
      ownerClient.getDocument<Record<string, unknown>>('config', 'paymentSettings')
    ]);

    const currentSup: SupportContactSettings = {
      ...DEFAULT_SUPPORT_SETTINGS,
      ...(supDoc ? (supDoc as Partial<SupportContactSettings>) : {})
    };
    const currentPay: PaymentSettings = {
      ...DEFAULT_PAYMENT_SETTINGS,
      ...(payDoc ? (payDoc as Partial<PaymentSettings>) : {})
    };

    const nextSup: SupportContactSettings = {
      ...currentSup,
      ...(whatsappNumber !== undefined ? { whatsappNumber: String(whatsappNumber).trim() } : {}),
      ...(whatsappMessage !== undefined ? { whatsappMessage: String(whatsappMessage).trim() } : {})
    };

    const auditEntry: AuditLog = {
      id: makeAuditId(nowMs),
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'UPDATE_SUPPORT_SETTINGS',
      details: `Updated WhatsApp Support: ${nextSup.whatsappNumber}`,
      timestamp: nowIso
    };

    await ownerClient.commitWrites([
      {
        type: 'set',
        collection: 'config',
        docId: 'supportSettings',
        data: { ...nextSup, updatedAt: nowIso },
        merge: true
      },
      {
        type: 'set',
        collection: 'config',
        docId: 'paymentSettings',
        data: {
          ...currentPay,
          whatsappNumber: nextSup.whatsappNumber,
          whatsappMessage: nextSup.whatsappMessage,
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
    await writeAuditLogD1(db, auditEntry, true);

    return { status: 200, payload: { success: true, supportSettings: nextSup } };
  }

  if (pathname === '/api/admin/users/update' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const body = await parsePhase3JsonBody(ctx.request);
    const {
      userId,
      subscriptionId,
      name,
      email,
      phone,
      role,
      subscriptionStatus,
      packageId,
      packageNameBn,
      packageNameEn,
      expiresAt,
      isSessionRevoked
    } = body;

    if (!userId || typeof userId !== 'string' || !userId.trim()) {
      throw new WorkerHttpError(400, 'MISSING_USER_ID', 'userId is required.');
    }
    const cleanName = typeof name === 'string' ? name.trim().slice(0, 100) : '';
    if (!cleanName) {
      throw new WorkerHttpError(400, 'INVALID_USER_NAME', 'Valid user name is required.');
    }

    const allowedStatuses = new Set(['free', 'pro', 'expired']);
    const safeSubStatus = allowedStatuses.has(String(subscriptionStatus))
      ? (String(subscriptionStatus) as 'free' | 'pro' | 'expired')
      : 'free';

    const targetUid = userId.trim();
    const allowedRoles = new Set<UserRole>(['student', 'question_manager', 'admin']);
    const requestedRole = allowedRoles.has(role as UserRole) ? (role as UserRole) : 'student';
    const effectiveOwner = resolveEffectiveOwnerAdmin(env);
    // Strictly prevent creating secondary Admin accounts — admin role allowed ONLY on effective single owner UID
    const safeRole: UserRole =
      requestedRole === 'admin' && (!effectiveOwner || targetUid !== effectiveOwner.uid)
        ? 'student'
        : requestedRole;

    let cleanExpiresIso: string | undefined;
    if (expiresAt !== undefined && expiresAt !== null && String(expiresAt).trim() !== '') {
      const parsedExp = new Date(String(expiresAt));
      if (isNaN(parsedExp.getTime())) {
        throw new WorkerHttpError(400, 'INVALID_EXPIRES_AT', 'Invalid expiresAt date format.');
      }
      cleanExpiresIso = parsedExp.toISOString();
    }

    const rawEmailInput = typeof email === 'string' ? email.trim() : '';
    if (rawEmailInput) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (rawEmailInput.length > 150 || !emailRegex.test(rawEmailInput)) {
        throw new WorkerHttpError(400, 'INVALID_EMAIL', 'Valid email address is required.');
      }
    }

    const cleanPhone = typeof phone === 'string' ? phone.trim().slice(0, 20) : '';
    const cleanSubId = typeof subscriptionId === 'string' && subscriptionId.trim() ? subscriptionId.trim() : '';
    const requestedPkgIdHint =
      typeof packageId === 'string' && packageId.trim() ? packageId.trim() : '';

    const ownerClient = firestoreClient.withToken(authUser.idToken);

    const [existingUserDoc, queriedUserSubs, d1AllSubs, explicitSubDoc, firestorePkgHintDoc] = await Promise.all([
      ownerClient.getDocument<Record<string, unknown>>('users', targetUid),
      ownerClient.runQuery<Record<string, unknown>>({
        collection: 'subscriptions',
        where: [{ field: 'userId', op: 'EQUAL', value: targetUid }]
      }),
      listSubscriptionsD1(db),
      cleanSubId
        ? ownerClient.getDocument<Record<string, unknown>>('subscriptions', cleanSubId)
        : Promise.resolve(null),
      requestedPkgIdHint
        ? ownerClient.getDocument<Record<string, unknown>>('packages', requestedPkgIdHint).catch(() => null)
        : Promise.resolve(null)
    ]);

    const targetSubMap = new Map<string, Record<string, unknown> & { id: string }>();
    for (const d1Sub of d1AllSubs) {
      if (String(d1Sub.userId || '') === targetUid) {
        targetSubMap.set(d1Sub.id, d1Sub as unknown as Record<string, unknown> & { id: string });
      }
    }
    for (const subDoc of queriedUserSubs) {
      if (String(subDoc.userId || '') === targetUid) {
        targetSubMap.set(subDoc.id, subDoc);
      }
    }
    if (explicitSubDoc) {
      if (explicitSubDoc.userId && String(explicitSubDoc.userId) !== targetUid) {
        throw new WorkerHttpError(
          403,
          'SUBSCRIPTION_USER_MISMATCH',
          'Subscription record does not belong to target user.'
        );
      }
      targetSubMap.set(explicitSubDoc.id, explicitSubDoc);
    }
    const allUserSubDocs = Array.from(targetSubMap.values()).sort(
      (a, b) =>
        new Date(timestampToIso(b.createdAt) || 0).getTime() -
        new Date(timestampToIso(a.createdAt) || 0).getTime()
    );

    const existingEmail =
      typeof existingUserDoc?.email === 'string' ? existingUserDoc.email.trim() : '';
    const resolvedEmail = rawEmailInput
      ? rawEmailInput.toLowerCase().slice(0, 150)
      : existingEmail;

    const existingExpiresIso = timestampToIso(existingUserDoc?.subscriptionExpiresAt);
    const effectiveUserExpiresIso = cleanExpiresIso || existingExpiresIso;
    const resolvedActivePackageId =
      typeof packageId === 'string' && packageId
        ? packageId
        : (existingUserDoc?.activePackageId as string | undefined) ?? null;
    const resolvedActivePackageNameBn =
      typeof packageNameBn === 'string' && packageNameBn
        ? packageNameBn
        : (existingUserDoc?.activePackageNameBn as string | undefined) ?? null;
    const resolvedActivePackageNameEn =
      typeof packageNameEn === 'string' && packageNameEn
        ? packageNameEn
        : (existingUserDoc?.activePackageNameEn as string | undefined) ?? null;

    const userPayloadForResponse = {
      uid: targetUid,
      name: cleanName,
      email: resolvedEmail,
      phone: cleanPhone,
      role: safeRole,
      subscriptionStatus: safeSubStatus,
      subscriptionExpiresAt: effectiveUserExpiresIso,
      activePackageId: resolvedActivePackageId,
      activePackageNameBn: resolvedActivePackageNameBn,
      activePackageNameEn: resolvedActivePackageNameEn,
      createdAt: (existingUserDoc?.createdAt as string) || nowIso
    };

    const userFirestorePayload: Record<string, unknown> = {
      ...userPayloadForResponse,
      subscriptionExpiresAt: effectiveUserExpiresIso
        ? new FirestoreTimestampValue(effectiveUserExpiresIso)
        : null
    };
    if (!resolvedEmail) {
      delete userFirestorePayload.email;
    }

    const writes: FirestoreWriteOp[] = [
      {
        type: 'set',
        collection: 'users',
        docId: targetUid,
        data: userFirestorePayload,
        merge: true
      }
    ];

    let persistedSubscription: UserSubscription | null = null;
    const updatedSubscriptions: UserSubscription[] = [];

    if (safeSubStatus === 'pro') {
      const resolvedSubDoc =
        (cleanSubId ? targetSubMap.get(cleanSubId) : undefined) || allUserSubDocs[0] || null;
      const targetSubId = cleanSubId || resolvedSubDoc?.id || `sub_admin_${targetUid}`;
      const effectivePkgId =
        (typeof packageId === 'string' && packageId.trim()) ||
        (resolvedSubDoc?.packageId as string | undefined) ||
        INITIAL_PACKAGES[0].id;
      const livePkgDoc =
        firestorePkgHintDoc && (!requestedPkgIdHint || requestedPkgIdHint === effectivePkgId)
          ? firestorePkgHintDoc
          : await ownerClient.getDocument<Record<string, unknown>>('packages', effectivePkgId).catch(() => null);
      const staticPkgFallback =
        INITIAL_PACKAGES.find(p => p.id === effectivePkgId) || INITIAL_PACKAGES[0];
      const pkgMatch = {
        id: effectivePkgId,
        nameBn: (typeof livePkgDoc?.nameBn === 'string' && livePkgDoc.nameBn) || staticPkgFallback.nameBn,
        nameEn: (typeof livePkgDoc?.nameEn === 'string' && livePkgDoc.nameEn) || staticPkgFallback.nameEn,
        price:
          typeof livePkgDoc?.price === 'number' && Number.isFinite(livePkgDoc.price)
            ? livePkgDoc.price
            : staticPkgFallback.price,
        validityType:
          livePkgDoc?.validityType === 'exam_date' || livePkgDoc?.validityType === 'days'
            ? livePkgDoc.validityType
            : staticPkgFallback.validityType
      };
      const effectiveExpiresIso =
        cleanExpiresIso ||
        timestampToIso(resolvedSubDoc?.expiresAt) ||
        new Date(nowMs + 90 * 24 * 3600 * 1000).toISOString();
      const activatedIso = timestampToIso(resolvedSubDoc?.activatedAt) || nowIso;

      const subFirestorePayload: Record<string, unknown> = {
        id: targetSubId,
        userId: targetUid,
        studentName: cleanName,
        studentPhone: cleanPhone,
        packageId: (typeof packageId === 'string' && packageId) || (resolvedSubDoc?.packageId as string) || pkgMatch.id,
        packageNameBn:
          (typeof packageNameBn === 'string' && packageNameBn) ||
          (resolvedSubDoc?.packageNameBn as string) ||
          pkgMatch.nameBn,
        packageNameEn:
          (typeof packageNameEn === 'string' && packageNameEn) ||
          (resolvedSubDoc?.packageNameEn as string) ||
          pkgMatch.nameEn,
        pricePaid:
          typeof resolvedSubDoc?.pricePaid === 'number' ? resolvedSubDoc.pricePaid : pkgMatch.price,
        paymentRequestId: (resolvedSubDoc?.paymentRequestId as string) || `admin_grant_${targetUid}`,
        paymentMethod: (resolvedSubDoc?.paymentMethod as string) || 'bKash',
        transactionId:
          (resolvedSubDoc?.transactionId as string) || `ADMIN_GRANT_${String(nowMs).slice(-6)}`,
        validityType:
          ((resolvedSubDoc?.validityType as 'days' | 'exam_date') || pkgMatch.validityType),
        status: 'active',
        activatedAt: new FirestoreTimestampValue(activatedIso),
        expiresAt: new FirestoreTimestampValue(effectiveExpiresIso),
        createdAt: timestampToIso(resolvedSubDoc?.createdAt) || nowIso,
        updatedAt: nowIso
      };

      writes.push({
        type: 'set',
        collection: 'subscriptions',
        docId: targetSubId,
        data: subFirestorePayload,
        merge: true
      });

      persistedSubscription = {
        ...(subFirestorePayload as unknown as UserSubscription),
        ...(resolvedEmail ? { studentEmail: resolvedEmail } : {}),
        activatedAt: activatedIso,
        expiresAt: effectiveExpiresIso
      };
      updatedSubscriptions.push(persistedSubscription);
    } else {
      const nextSubStatus: 'expired' | 'cancelled' =
        safeSubStatus === 'expired' ? 'expired' : 'cancelled';
      const subsToUpdate = allUserSubDocs.filter(
        doc => String(doc.userId || '') === targetUid && (doc.status === 'active' || (cleanSubId && doc.id === cleanSubId))
      );

      for (const subDoc of subsToUpdate) {
        const isPrimaryEdited = Boolean(cleanSubId && subDoc.id === cleanSubId);
        const existingSubExpIso = timestampToIso(subDoc.expiresAt) || nowIso;
        const effectiveExpiresIso =
          isPrimaryEdited && cleanExpiresIso ? cleanExpiresIso : existingSubExpIso;
        const activatedIso = timestampToIso(subDoc.activatedAt) || nowIso;
        const pkgMatch =
          INITIAL_PACKAGES.find(
            p => p.id === (subDoc.packageId || packageId)
          ) || INITIAL_PACKAGES[0];

        const subFirestorePayload: Record<string, unknown> = {
          id: subDoc.id,
          userId: targetUid,
          studentName: isPrimaryEdited ? cleanName : String(subDoc.studentName || cleanName),
          studentPhone: isPrimaryEdited ? cleanPhone : String(subDoc.studentPhone || cleanPhone),
          packageId: (subDoc.packageId as string) || (typeof packageId === 'string' && packageId) || pkgMatch.id,
          packageNameBn: (subDoc.packageNameBn as string) || pkgMatch.nameBn,
          packageNameEn: (subDoc.packageNameEn as string) || pkgMatch.nameEn,
          pricePaid: typeof subDoc.pricePaid === 'number' ? subDoc.pricePaid : pkgMatch.price,
          paymentRequestId: (subDoc.paymentRequestId as string) || `admin_grant_${targetUid}`,
          paymentMethod: (subDoc.paymentMethod as string) || 'bKash',
          transactionId:
            (subDoc.transactionId as string) || `ADMIN_GRANT_${String(nowMs).slice(-6)}`,
          validityType:
            ((subDoc.validityType as 'days' | 'exam_date') || pkgMatch.validityType),
          status: nextSubStatus,
          activatedAt: new FirestoreTimestampValue(activatedIso),
          expiresAt: new FirestoreTimestampValue(effectiveExpiresIso),
          createdAt: timestampToIso(subDoc.createdAt) || nowIso,
          updatedAt: nowIso
        };

        writes.push({
          type: 'set',
          collection: 'subscriptions',
          docId: subDoc.id,
          data: subFirestorePayload,
          merge: true
        });

        updatedSubscriptions.push({
          ...(subFirestorePayload as unknown as UserSubscription),
          ...(resolvedEmail ? { studentEmail: resolvedEmail } : {}),
          activatedAt: activatedIso,
          expiresAt: effectiveExpiresIso
        });
      }

      persistedSubscription =
        (cleanSubId ? updatedSubscriptions.find(s => s.id === cleanSubId) : undefined) ||
        updatedSubscriptions[0] ||
        null;
    }

    const auditEntry: AuditLog = {
      id: makeAuditId(nowMs),
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'USER_EDITED_BY_ADMIN',
      details: `Admin updated user ${targetUid} (role=${safeRole}, status=${safeSubStatus}, subsUpdated=${updatedSubscriptions.length}${
        isSessionRevoked ? ', session_revoked' : ''
      }).`,
      timestamp: nowIso
    };
    writes.push({
      type: 'set',
      collection: 'auditLogs',
      docId: auditEntry.id,
      data: { ...auditEntry }
    });

    await commitWritesChunked(ownerClient, writes);
    await writeAuditLogD1(db, auditEntry, true);

    if (safeSubStatus === 'pro' && persistedSubscription) {
      await upsertSubscriptionD1(db, persistedSubscription, true);
    } else {
      for (const updatedSub of updatedSubscriptions) {
        await upsertSubscriptionD1(db, updatedSub, true);
      }
      await expireOrCancelUserSubscriptionsD1(
        db,
        targetUid,
        safeSubStatus === 'expired' ? 'expired' : 'cancelled'
      );
    }

    if (isSessionRevoked) {
      // Authoritative Worker sessions live in D1 — revoke immediately so active student session is blocked
      await revokeUserSessionsByAdminD1(db, {
        uid: targetUid,
        reason: 'Revoked by administrator',
        nowIso
      });
    }

    return {
      status: 200,
      payload: {
        success: true,
        user: userPayloadForResponse,
        subscription: persistedSubscription,
        updatedSubscriptions,
        revokedSubscriptionCount: safeSubStatus === 'pro' ? 0 : updatedSubscriptions.length
      }
    };
  }

  if (pathname === '/api/admin/exams/save' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const exam = (await parsePhase3JsonBody(ctx.request)) as unknown as Exam;
    if (!exam || typeof exam.id !== 'string' || !exam.id.trim()) {
      throw new WorkerHttpError(400, 'INVALID_EXAM', 'Valid exam id is required.');
    }
    if ((exam.type as string) === 'free_demo') {
      throw new WorkerHttpError(400, 'INVALID_EXAM_TYPE', 'Free Demo exams are no longer supported.');
    }
    const cleanExamId = exam.id.trim();
    const ownerClient = firestoreClient.withToken(authUser.idToken);

    const [fsExisting, d1Existing] = await Promise.all([
      ownerClient.getDocument<Record<string, unknown>>('exams', cleanExamId).catch(() => null),
      getExamFromCacheD1(db, cleanExamId)
    ]);
    const staticExisting = INITIAL_EXAMS.find(e => e.id === cleanExamId) || null;
    const existing = (fsExisting as unknown as Exam | null) || d1Existing || staticExisting;

    const nextIsActive =
      exam.isActive !== undefined ? Boolean(exam.isActive) : Boolean(existing?.isActive);
    const normalizedPublished = nextIsActive ? true : exam.published !== false;
    const willBeLive = nextIsActive && normalizedPublished;
    const existingLiveDate =
      typeof existing?.liveDate === 'string' && existing.liveDate.trim()
        ? existing.liveDate.trim()
        : undefined;
    const resolvedLiveDate = existingLiveDate || (willBeLive ? nowIso : undefined);

    const normalized: Exam = {
      ...exam,
      id: cleanExamId,
      isPaid: true,
      isActive: nextIsActive,
      published: normalizedPublished,
      scheduledDate: exam.scheduledDate || undefined,
      ...(resolvedLiveDate ? { liveDate: resolvedLiveDate } : {}),
      isDeleted: false
    };

    const auditEntry: AuditLog = {
      id: makeAuditId(nowMs),
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'SAVE_EXAM',
      details: `Saved exam ${normalized.id} (isActive=${normalized.isActive}, isPaid=${normalized.isPaid}, liveDate=${normalized.liveDate || 'none'})`,
      timestamp: nowIso
    };

    await ownerClient.commitWrites([
      {
        type: 'set',
        collection: 'exams',
        docId: cleanExamId,
        data: {
          ...normalized,
          scheduledDate: normalized.scheduledDate ?? null,
          liveDate: normalized.liveDate ?? null,
          isDeleted: false,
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

    await upsertExamCacheD1(db, normalized, nowIso);
    await writeAuditLogD1(db, auditEntry, true);

    if (!willBeLive) {
      await pruneExamFromTrialConfigD1(
        db,
        cleanExamId,
        authUser.email || authUser.uid,
        nowIso,
        ownerClient
      ).catch(() => undefined);
    }

    return { status: 200, payload: { success: true, exam: normalized } };
  }

  if (pathname === '/api/admin/exams' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const [fsDocs, d1Exams, d1Stats] = await Promise.all([
      ownerClient
        .listDocuments<Record<string, unknown>>('exams', {
          pageSize: 200,
          maxPages: 5,
          fallbackToRunQueryOn403: true
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
      listExamsFromCacheD1(db).catch(() => [] as Exam[]),
      listExamAttemptStatsByExamD1(db)
    ]);

    const merged = new Map<string, Exam>();
    for (const s of [...INITIAL_EXAMS, ...SUBJECT_PRACTICE_TESTS]) {
      merged.set(s.id, s);
    }
    for (const d of d1Exams) {
      merged.set(d.id, d);
    }
    for (const raw of fsDocs) {
      const e = raw as unknown as Exam;
      merged.set(raw.id, {
        ...e,
        id: raw.id,
        isActive: e.isActive !== undefined ? Boolean(e.isActive) : !e.isPaid,
        isDeleted: Boolean(e.isDeleted)
      });
    }

    const examsWithStats: AdminExamWithStats[] = Array.from(merged.values())
      .filter(e => (e.type as string) !== 'free_demo')
      .map(e => ({
        ...e,
        stats: d1Stats.get(e.id) || {
          totalAttempts: 0,
          completedCount: 0,
          inProgressCount: 0,
          timedOutCount: 0,
          avgScore: 0,
          passRate: 0,
          highestScore: 0
        }
      }));

    examsWithStats.sort((a, b) => {
      if (Boolean(a.isDeleted) !== Boolean(b.isDeleted)) return a.isDeleted ? 1 : -1;
      if (a.type === 'full_mock' && b.type !== 'full_mock') return -1;
      if (a.type !== 'full_mock' && b.type === 'full_mock') return 1;
      return String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''));
    });

    return { status: 200, payload: { exams: examsWithStats } };
  }

  const examAttemptsMatch = pathname.match(/^\/api\/admin\/exams\/([^/]+)\/attempts$/);
  if (examAttemptsMatch && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const examId = decodeURIComponent(examAttemptsMatch[1]).trim();
    const [attempts, profileMap] = await Promise.all([
      listExamAttemptsByExamD1(db, examId, 300),
      listStudentProfilesMapD1(db)
    ]);

    const enriched: AdminExamAttemptSummary[] = attempts.map(a => {
      const prof = profileMap.get(a.userId);
      return {
        ...a,
        ...(prof?.email ? { studentEmail: prof.email } : {}),
        ...(prof?.studentId ? { studentId: prof.studentId } : {})
      };
    });

    return { status: 200, payload: { examId, attempts: enriched } };
  }

  const examRestoreMatch = pathname.match(/^\/api\/admin\/exams\/([^/]+)\/restore$/);
  if (examRestoreMatch && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const targetId = decodeURIComponent(examRestoreMatch[1]).trim();
    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const [fsExisting, d1Existing] = await Promise.all([
      ownerClient.getDocument<Record<string, unknown>>('exams', targetId).catch(() => null),
      getExamFromCacheD1(db, targetId)
    ]);
    const staticExisting = INITIAL_EXAMS.find(e => e.id === targetId) || null;
    const existing = (fsExisting as unknown as Exam | null) || d1Existing || staticExisting;
    if (!existing) {
      throw new WorkerHttpError(404, 'EXAM_NOT_FOUND', 'Exam not found.');
    }

    const restoredExam: Exam = {
      ...existing,
      id: targetId,
      isDeleted: false,
      deletedAt: null,
      deletedBy: null,
      isActive: false,
      published: false,
      updatedAt: nowIso
    };

    const auditEntry: AuditLog = {
      id: makeAuditId(nowMs),
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'RESTORE_EXAM',
      details: `Restored exam ${targetId} from Trash`,
      timestamp: nowIso
    };

    await ownerClient.commitWrites([
      {
        type: 'set',
        collection: 'exams',
        docId: targetId,
        data: {
          ...restoredExam,
          isDeleted: false,
          deletedAt: null,
          deletedBy: null,
          isActive: false,
          published: false,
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

    await restoreExamD1(db, targetId, nowIso, restoredExam);
    await writeAuditLogD1(db, auditEntry, true);

    return { status: 200, payload: { success: true, exam: restoredExam } };
  }

  const examDeleteActionMatch = pathname.match(/^\/api\/admin\/exams\/([^/]+)\/delete$/);
  const examDeleteRestMatch = pathname.match(/^\/api\/admin\/exams\/([^/]+)$/);
  const targetDeleteExamId =
    examDeleteActionMatch && method === 'POST'
      ? decodeURIComponent(examDeleteActionMatch[1]).trim()
      : examDeleteRestMatch && method === 'DELETE'
      ? decodeURIComponent(examDeleteRestMatch[1]).trim()
      : null;

  if (targetDeleteExamId) {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const permanent = ctx.url.searchParams.get('permanent') === 'true';
    const confirm = ctx.url.searchParams.get('confirm') === 'true';
    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const [fsExisting, d1Existing] = await Promise.all([
      ownerClient.getDocument<Record<string, unknown>>('exams', targetDeleteExamId).catch(() => null),
      getExamFromCacheD1(db, targetDeleteExamId)
    ]);
    const staticExisting = INITIAL_EXAMS.find(e => e.id === targetDeleteExamId) || null;
    const existing = (fsExisting as unknown as Exam | null) || d1Existing || staticExisting;

    if (!existing) {
      throw new WorkerHttpError(404, 'EXAM_NOT_FOUND', 'Exam not found.');
    }

    if (permanent) {
      if (!confirm) {
        throw new WorkerHttpError(
          400,
          'CONFIRMATION_REQUIRED',
          'Permanent delete requires explicit confirmation (?permanent=true&confirm=true).'
        );
      }
      const hasInProgress = await hasActiveInProgressExamAttemptsD1(db, targetDeleteExamId);
      if (hasInProgress) {
        throw new WorkerHttpError(
          409,
          'ACTIVE_ATTEMPTS_EXIST',
          'এই পরীক্ষায় বর্তমানে চলমান (in-progress) পরীক্ষা রয়েছে। স্থায়ীভাবে মুছে ফেলা যাবে না।'
        );
      }

      const auditEntry: AuditLog = {
        id: makeAuditId(nowMs),
        userId: authUser.uid,
        userName: authUser.email || 'Owner Admin',
        action: 'PERMANENT_DELETE_EXAM',
        details: `Permanently deleted exam metadata ${targetDeleteExamId} (old examResults & leaderboard preserved)`,
        timestamp: nowIso
      };

      await ownerClient
        .commitWrites([
          { type: 'delete', collection: 'exams', docId: targetDeleteExamId },
          { type: 'set', collection: 'auditLogs', docId: auditEntry.id, data: { ...auditEntry } }
        ])
        .catch(() => undefined);

      await permanentDeleteExamD1(db, targetDeleteExamId);
      await pruneExamFromTrialConfigD1(
        db,
        targetDeleteExamId,
        authUser.email || authUser.uid,
        nowIso,
        ownerClient
      ).catch(() => undefined);
      await writeAuditLogD1(db, auditEntry, true);

      return {
        status: 200,
        payload: {
          success: true,
          examId: targetDeleteExamId,
          permanent: true
        }
      };
    }

    if (existing.isDeleted) {
      throw new WorkerHttpError(404, 'EXAM_NOT_FOUND', 'Exam not found or already deleted.');
    }

    const deletedBy = authUser.email || authUser.uid;
    const softDeletedExam: Exam = {
      ...existing,
      id: targetDeleteExamId,
      isDeleted: true,
      deletedAt: nowIso,
      deletedBy,
      isActive: false,
      published: false,
      updatedAt: nowIso
    };

    const auditEntry: AuditLog = {
      id: makeAuditId(nowMs),
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'SOFT_DELETE_EXAM',
      details: `Soft-deleted exam ${targetDeleteExamId} (history/attempts/leaderboard preserved)`,
      timestamp: nowIso
    };

    await ownerClient.commitWrites([
      {
        type: 'set',
        collection: 'exams',
        docId: targetDeleteExamId,
        data: {
          ...softDeletedExam,
          isDeleted: true,
          deletedAt: nowIso,
          deletedBy,
          isActive: false,
          published: false,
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

    await softDeleteExamD1(db, targetDeleteExamId, nowIso, deletedBy, softDeletedExam);
    await pruneExamFromTrialConfigD1(db, targetDeleteExamId, deletedBy, nowIso, ownerClient).catch(
      () => undefined
    );
    await writeAuditLogD1(db, auditEntry, true);

    return {
      status: 200,
      payload: {
        success: true,
        examId: targetDeleteExamId,
        isDeleted: true,
        deletedAt: nowIso,
        exam: softDeletedExam
      }
    };
  }

  if (pathname === '/api/admin/exams/repair-model-test-2' && method === 'POST') {
    return handleOwnerExamRepairRoute({
      request: ctx.request,
      env,
      projectId,
      nowMs,
      firestoreClient,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier
    });
  }

  if (pathname === '/api/admin/exams/convert-model-test-2' && method === 'POST') {
    return handleOwnerExamConversionRoute({
      request: ctx.request,
      env,
      projectId,
      nowMs,
      firestoreClient,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier
    });
  }

  if (pathname === '/api/admin/exam-results' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const [fsResults, d1Results] = await Promise.all([
      ownerClient
        .listDocuments<Record<string, unknown>>('examResults', {
          pageSize: 500,
          maxPages: 10,
          fallbackToRunQueryOn403: true
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
      listAllExamResultsD1(db)
    ]);

    const resultMap = new Map<string, ExamResult>();
    for (const result of fsResults) {
      resultMap.set(result.id, result as unknown as ExamResult);
    }
    for (const result of d1Results) {
      resultMap.set(result.id, result);
    }

    const results = Array.from(resultMap.values()).sort(
      (a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime()
    );

    return {
      status: 200,
      payload: { results }
    };
  }
  if (pathname === '/api/admin/dashboard-stats' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const [userDocs, fsPayDocs, fsSubDocs, fsResDocs, d1PayDocs, d1SubDocs, d1ResDocs] = await Promise.all([
      ownerClient
        .listDocuments<Record<string, unknown>>('users', {
          pageSize: 500,
          maxPages: 10,
          fallbackToRunQueryOn403: true
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
      ownerClient
        .listDocuments<Record<string, unknown>>('paymentRequests', {
          pageSize: 500,
          maxPages: 10,
          fallbackToRunQueryOn403: true
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
      ownerClient
        .listDocuments<Record<string, unknown>>('subscriptions', {
          pageSize: 500,
          maxPages: 10,
          fallbackToRunQueryOn403: true
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
      ownerClient
        .listDocuments<Record<string, unknown>>('examResults', {
          pageSize: 500,
          maxPages: 10,
          fallbackToRunQueryOn403: true
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
      listPaymentRequestsD1(db),
      listSubscriptionsD1(db),
      listAllExamResultsD1(db)
    ]);

    const mergedPayments = mergePaymentRecords(fsPayDocs, d1PayDocs) as unknown as PaymentRequest[];

    const subMap = new Map<string, UserSubscription>();
    for (const s of d1SubDocs) subMap.set(s.id, s);
    for (const raw of fsSubDocs) {
      subMap.set(raw.id, {
        ...(raw as unknown as Omit<UserSubscription, 'id'>),
        id: raw.id,
        expiresAt: timestampToIso(raw.expiresAt) || new Date(0).toISOString()
      });
    }
    const subs = Array.from(subMap.values());

    const resMap = new Map<string, ExamResult>();
    for (const r of fsResDocs) {
      resMap.set(r.id, r as unknown as ExamResult);
    }
    for (const r of d1ResDocs) {
      resMap.set(r.id, r);
    }
    const results = Array.from(resMap.values());

    const studentUserIds = new Set<string>();
    for (const u of userDocs) studentUserIds.add(u.id);
    for (const p of mergedPayments) if (p.userId) studentUserIds.add(String(p.userId));
    for (const s of subs) if (s.userId) studentUserIds.add(String(s.userId));
    for (const r of results) if (r.userId) studentUserIds.add(String(r.userId));

    const activeSubscribers = subs.filter(
      s => s.status === 'active' && new Date(s.expiresAt).getTime() > nowMs
    ).length;
    const expiredSubscriptions = subs.filter(
      s => s.status === 'expired' || new Date(s.expiresAt).getTime() <= nowMs
    ).length;

    const pendingPayments = mergedPayments.filter(p => p.status === 'pending').length;
    const approvedPayments = mergedPayments.filter(p => p.status === 'approved').length;
    const rejectedPayments = mergedPayments.filter(p => p.status === 'rejected').length;
    const totalVerifiedRevenue = mergedPayments
      .filter(p => p.status === 'approved')
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

    return {
      status: 200,
      payload: {
        totalStudents: studentUserIds.size,
        activeSubscribers,
        pendingPayments,
        approvedPayments,
        rejectedPayments,
        expiredSubscriptions,
        totalVerifiedRevenue,
        totalExamsCompleted: results.length,
        monthlyRevenueReport: []
      }
    };
  }

  if (pathname === '/api/admin/audit-logs' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const [fsLogs, d1Logs] = await Promise.all([
      ownerClient
        .listDocuments<Record<string, unknown>>('auditLogs', {
          pageSize: 500,
          maxPages: 5,
          fallbackToRunQueryOn403: true
        })
        .catch(() => [] as Array<Record<string, unknown> & { id: string }>),
      listAuditLogsD1(db, 200)
    ]);

    const logMap = new Map<string, AuditLog>();
    for (const d of fsLogs) {
      logMap.set(d.id, d as unknown as AuditLog);
    }
    for (const d of d1Logs) {
      logMap.set(d.id, d);
    }

    const sorted = Array.from(logMap.values())
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 200);

    return { status: 200, payload: { auditLogs: sorted } };
  }

  if (pathname === '/api/admin/sync-edge-cache' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const [qSync, edgeSync, examDocs] = await Promise.all([
      syncQuestionsAndKeysToD1(db, ownerClient, { nowMs }),
      syncEdgeRecordsWithOwnerFirestore(db, ownerClient),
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
          isActive: d.isActive !== undefined ? Boolean(d.isActive) : !d.isPaid
        })),
        nowIso
      );
    }

    return {
      status: 200,
      payload: {
        success: true,
        ...qSync,
        examsCount: examDocs.length,
        ...edgeSync
      }
    };
  }

  if (
    (pathname === '/api/admin/migrate-timestamps' ||
      pathname === '/api/admin/import-questions-to-firestore') &&
    method === 'POST'
  ) {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    return {
      status: 501,
      payload: {
        error: 'CLI_MIGRATION_ONLY',
        message: 'Bulk migrations run via the offline admin script (scripts/migrateFirestoreData.ts), not edge requests.'
      }
    };
  }

  // ---------------------------------------------------------
  // 4. STUDENT PROFILE (UID-ISOLATED), TRIAL MODEL TESTS & ADMIN CONFIG
  // ---------------------------------------------------------
  const buildProfileAggregate = async (
    authUser: DecodedAuthUser
  ): Promise<StudentProfileAggregate> => {
    const userClient = firestoreClient.withToken(authUser.idToken);
    const isOwner = isOwnerUser(authUser, env);

    const [
      fsUserDoc,
      accessResult,
      trialModelTests,
      examHistory,
      allD1Payments,
      practiceSummary,
      favouritesList,
      attemptSumRow,
      pyqCntRow
    ] = await Promise.all([
      userClient.getDocument<Record<string, unknown>>('users', authUser.uid).catch(() => null),
      resolveUserPackageAccessKeyless(db, userClient, authUser, env, nowMs),
      getTrialModelTestStatusD1(db, authUser.uid, userClient),
      listExamResultsByUserD1(db, authUser.uid).catch(() => [] as ExamResult[]),
      listPaymentRequestsD1(db).catch(() => [] as PaymentRequest[]),
      getSubjectPracticeProgressSummaryD1(db, authUser.uid),
      listFavouriteQuestionsD1(db, authUser.uid).catch(() => []),
      db
        .prepare(
          `SELECT COALESCE(SUM(attempt_count), 0) AS total_attempts
           FROM edge_subject_practice_progress
           WHERE user_id = ?1`
        )
        .bind(authUser.uid)
        .first<{ total_attempts: number }>()
        .catch(() => ({ total_attempts: 0 })),
      db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM edge_pyq_practice_attempts WHERE user_id = ?1`
        )
        .bind(authUser.uid)
        .first<{ cnt: number }>()
        .catch(() => ({ cnt: 0 }))
    ]);

    const syllabusProgress = await computeUserSyllabusProgressD1(
      db,
      authUser.uid,
      accessResult.access
    );

    const profRecord = await resolveOrProvisionStudentProfileD1(db, {
      uid: authUser.uid,
      name:
        (typeof fsUserDoc?.name === 'string' && fsUserDoc.name.trim()) ||
        authUser.name ||
        'শিক্ষার্থী',
      email: (typeof fsUserDoc?.email === 'string' && fsUserDoc.email.trim()) || authUser.email || '',
      phone: typeof fsUserDoc?.phone === 'string' ? fsUserDoc.phone : '',
      photoUrl:
        (typeof fsUserDoc?.photoUrl === 'string' && fsUserDoc.photoUrl) ||
        (typeof fsUserDoc?.avatarUrl === 'string' && fsUserDoc.avatarUrl) ||
        authUser.picture ||
        '',
      registeredAt:
        timestampToIso(fsUserDoc?.createdAt) ||
        accessResult.freeTrial?.registeredAt ||
        nowIso,
      nowIso
    });

    const uniquePracticed = practiceSummary.overall.uniqueAnswered;
    const correctCount = practiceSummary.subjects.reduce((acc, s) => acc + (s.correctCount || 0), 0);
    const totalAttempts = Math.max(uniquePracticed, Number(attemptSumRow?.total_attempts ?? 0));
    const accuracyPercent =
      uniquePracticed > 0 ? Math.min(100, Math.round((correctCount / uniquePracticed) * 100)) : 0;

    const paymentHistory = allD1Payments
      .filter(p => p.userId === authUser.uid)
      .sort((a, b) => Date.parse(b.requestedAt) - Date.parse(a.requestedAt));

    const effectivePaidOrComp =
      Boolean(accessResult.subCheck.active && accessResult.subCheck.activeSubscription) ||
      isComplimentaryAccessActive(accessResult.complimentaryAccess, nowMs);

    const subscriptionStatus: 'free' | 'pro' | 'expired' = effectivePaidOrComp
      ? 'pro'
      : accessResult.freeTrial?.status === 'expired'
      ? 'expired'
      : 'free';

    return {
      uid: authUser.uid,
      studentId: profRecord.studentId,
      name: profRecord.name,
      email: profRecord.email || authUser.email || '',
      phone: profRecord.phone || '',
      photoUrl: profRecord.photoUrl || '',
      avatarUrl: profRecord.photoUrl || '',
      role: isOwner ? 'admin' : fsUserDoc?.role === 'question_manager' ? 'question_manager' : 'student',
      registeredAt: profRecord.registeredAt,
      subscriptionStatus,
      currentSubscription: accessResult.subCheck.activeSubscription || null,
      complimentaryAccess: accessResult.complimentaryAccess || null,
      freeTrial: accessResult.freeTrial || null,
      trialModelTests,
      paymentHistory,
      examHistory,
      academicProgress: {
        subjects: practiceSummary.subjects,
        overall: practiceSummary.overall
      },
      practiceStats: {
        uniqueQuestionsPracticed: uniquePracticed,
        totalAnsweredAttempts: totalAttempts,
        correctCount,
        accuracyPercent,
        pyqAttemptsCount: Number(pyqCntRow?.cnt ?? 0)
      },
      favouritesCount: favouritesList.length,
      syllabusProgress
    };
  };

  if (pathname === '/api/profile' && method === 'GET') {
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

    const requestedUid = (ctx.url.searchParams.get('userId') || '').trim();
    if (requestedUid && requestedUid !== authUser.uid) {
      throw new WorkerHttpError(403, 'FORBIDDEN', 'Cannot read another student profile.');
    }

    const profile = await buildProfileAggregate(authUser);
    return { status: 200, payload: { profile } };
  }

  if (pathname === '/api/profile' && (method === 'PATCH' || method === 'PUT')) {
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

    const requestedUid = (ctx.url.searchParams.get('userId') || '').trim();
    if (requestedUid && requestedUid !== authUser.uid) {
      throw new WorkerHttpError(403, 'FORBIDDEN', 'Cannot modify another student profile.');
    }

    const body = await parsePhase3JsonBody(ctx.request);
    if (typeof body.uid === 'string' && body.uid.trim() && body.uid.trim() !== authUser.uid) {
      throw new WorkerHttpError(403, 'FORBIDDEN', 'Cannot modify another student profile.');
    }
    if ('studentId' in body && body.studentId !== undefined) {
      throw new WorkerHttpError(400, 'IMMUTABLE_FIELD', 'Unique Student ID cannot be modified.');
    }
    if ('role' in body && body.role !== undefined) {
      throw new WorkerHttpError(400, 'IMMUTABLE_FIELD', 'User role cannot be modified.');
    }

    let nextName: string | undefined;
    if (body.name !== undefined) {
      if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 100) {
        throw new WorkerHttpError(400, 'INVALID_NAME', 'Name must be between 1 and 100 characters.');
      }
      nextName = body.name.trim();
    }

    let nextPhone: string | undefined;
    if (body.phone !== undefined) {
      if (typeof body.phone !== 'string' || body.phone.trim().length > 24) {
        throw new WorkerHttpError(400, 'INVALID_PHONE', 'Invalid phone number.');
      }
      const cleanedPhone = body.phone.trim();
      if (cleanedPhone && !/^[+\d\s-]{6,24}$/.test(cleanedPhone)) {
        throw new WorkerHttpError(400, 'INVALID_PHONE', 'Invalid mobile number format.');
      }
      nextPhone = cleanedPhone;
    }

    const rawPhoto = body.photoUrl !== undefined ? body.photoUrl : body.avatarUrl;
    let nextPhotoUrl: string | undefined;
    if (rawPhoto !== undefined) {
      if (typeof rawPhoto !== 'string' || rawPhoto.trim().length > 2048) {
        throw new WorkerHttpError(400, 'INVALID_PHOTO_URL', 'Photo URL must be under 2048 characters.');
      }
      const trimmedPhoto = rawPhoto.trim();
      if (
        trimmedPhoto &&
        !/^(https?:\/\/|\/)/i.test(trimmedPhoto)
      ) {
        throw new WorkerHttpError(400, 'INVALID_PHOTO_URL', 'Photo URL must start with https:// or /.');
      }
      nextPhotoUrl = trimmedPhoto;
    }

    await updateStudentProfileD1(db, {
      uid: authUser.uid,
      ...(nextName !== undefined ? { name: nextName } : {}),
      ...(nextPhone !== undefined ? { phone: nextPhone } : {}),
      ...(nextPhotoUrl !== undefined ? { photoUrl: nextPhotoUrl } : {}),
      emailFallback: authUser.email || '',
      nowIso
    });

    const userClient = firestoreClient.withToken(authUser.idToken);
    const fsPatch: Record<string, unknown> = { updatedAt: nowIso };
    if (nextName !== undefined) fsPatch.name = nextName;
    if (nextPhone !== undefined) fsPatch.phone = nextPhone;
    if (nextPhotoUrl !== undefined) {
      fsPatch.photoUrl = nextPhotoUrl;
      fsPatch.avatarUrl = nextPhotoUrl;
    }
    await userClient.setDocument('users', authUser.uid, fsPatch, { merge: true }).catch(() => undefined);

    const profile = await buildProfileAggregate(authUser);
    return { status: 200, payload: { success: true, profile } };
  }

  if (pathname === '/api/free-model-tests/status' && method === 'GET') {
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
    const status = await getTrialModelTestStatusD1(db, authUser.uid, userClient);
    return { status: 200, payload: { status } };
  }



  return null;
}
