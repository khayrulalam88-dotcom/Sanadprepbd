import { INITIAL_EXAM_DATE_CONFIG, INITIAL_PACKAGES } from '../src/data/initialPackages.ts';
import { INITIAL_EXAMS } from '../src/data/initialExams.ts';
import type {
  Exam,
  ExamDateConfig,
  ExamResult,
  PaymentRequest,
  PaymentSettings,
  SubscriptionPackage,
  SupportContactSettings,
  UserRole
} from '../src/types/index.ts';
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
  getExamFromCacheD1,
  getPaymentRequestD1,
  hasPaymentAuditLogD1,
  insertPaymentRequestAtomicD1,
  listAllExamResultsD1,
  listAuditLogsD1,
  listPackagesCacheD1,
  listPaymentRequestsD1,
  listSubscriptionsD1,
  listUnsyncedAuditLogsD1,
  listUnsyncedExamAttemptsD1,
  listUnsyncedExamResultsD1,
  listUnsyncedLeaderboardD1,
  listUnsyncedPaymentRequestsD1,
  markAuditLogsSyncedD1,
  markExamAttemptsSyncedD1,
  markExamResultsSyncedD1,
  markLeaderboardSyncedD1,
  markPaymentsSyncedD1,
  normalizeSubscriptionDoc,
  revokeUserSessionsByAdminD1,
  softDeleteExamD1,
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
}> {
  const [unsyncedPayments, unsyncedAttempts, unsyncedResults, unsyncedLeaderboard, unsyncedAudits] =
    await Promise.all([
      listUnsyncedPaymentRequestsD1(db),
      listUnsyncedExamAttemptsD1(db, 100),
      listUnsyncedExamResultsD1(db, 100),
      listUnsyncedLeaderboardD1(db, 100),
      listUnsyncedAuditLogsD1(db, 100)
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

  if (ops.length > 0) {
    await commitWritesChunked(ownerClient, ops);
    await Promise.all([
      markPaymentsSyncedD1(db, unsyncedPayments.map(p => p.id)),
      markExamAttemptsSyncedD1(db, unsyncedAttempts.map(a => a.id)),
      markExamResultsSyncedD1(db, unsyncedResults.map(r => r.id)),
      markLeaderboardSyncedD1(db, unsyncedLeaderboard.map(l => l.id)),
      markAuditLogsSyncedD1(db, unsyncedAudits.map(a => a.id))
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
    auditLogsSynced: unsyncedAudits.length
  };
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
    const subStatus = await checkUserHasActiveSubscriptionKeyless(db, userClient, requestedUserId, nowMs);
    if (!subStatus.active || !subStatus.activeSubscription) {
      return {
        status: 200,
        payload: {
          hasActiveSubscription: false,
          status: subStatus.active ? 'pro' : 'free',
          activeSubscription: null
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
        daysRemaining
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
    const cleanExamId = exam.id.trim();
    const ownerClient = firestoreClient.withToken(authUser.idToken);

    const [fsExisting, d1Existing] = await Promise.all([
      ownerClient.getDocument<Record<string, unknown>>('exams', cleanExamId).catch(() => null),
      getExamFromCacheD1(db, cleanExamId)
    ]);
    const staticExisting = INITIAL_EXAMS.find(e => e.id === cleanExamId) || null;
    const existing = (fsExisting as unknown as Exam | null) || d1Existing || staticExisting;

    const nextIsActive = exam.isActive !== undefined ? Boolean(exam.isActive) : !exam.isPaid;
    const willBeLive = nextIsActive && exam.published !== false;
    const existingLiveDate =
      typeof existing?.liveDate === 'string' && existing.liveDate.trim()
        ? existing.liveDate.trim()
        : undefined;
    const resolvedLiveDate = existingLiveDate || (willBeLive ? nowIso : undefined);

    const normalized: Exam = {
      ...exam,
      id: cleanExamId,
      isActive: nextIsActive,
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

    return { status: 200, payload: { success: true, exam: normalized } };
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

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const [fsExisting, d1Existing] = await Promise.all([
      ownerClient.getDocument<Record<string, unknown>>('exams', targetDeleteExamId).catch(() => null),
      getExamFromCacheD1(db, targetDeleteExamId)
    ]);
    const staticExisting = INITIAL_EXAMS.find(e => e.id === targetDeleteExamId) || null;
    const existing = (fsExisting as unknown as Exam | null) || d1Existing || staticExisting;

    if (!existing || existing.isDeleted) {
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
          isActive: d.isActive !== undefined ? Boolean(d.isActive) : !d.isPaid || d.id === 'exam_model_test_01'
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

  return null;
}
