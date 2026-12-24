import { INITIAL_SUBJECTS } from '../src/data/mockData.ts';
import { INITIAL_EXAMS, SUBJECT_PRACTICE_TESTS } from '../src/data/initialExams.ts';
import { mergeDefaultSubjectTimedExams } from '../src/lib/subjectTimedExams.ts';
import { isGenuineActiveFullMock } from '../src/lib/fullMockSelection.ts';
import { INITIAL_EXAM_DATE_CONFIG, INITIAL_PACKAGES } from '../src/data/initialPackages.ts';
import { getQuestionsForExam } from '../src/utils/modelTestGenerator.ts';
import {
  FREE_ACCESS_ALLOWED_SUBJECT_IDS,
  getPackageAccessDenialMessage,
  getSubjectAccessDenialMessage,
  hasExamLaunchAccess,
  hasPackageCapability,
  isSubjectAccessible
} from '../src/utils/packageAccess.ts';
import type { Exam, Question, SubscriptionPackage } from '../src/types/index.ts';
import {
  assertOwnerAdmin,
  authenticateFirebaseRequest,
  extractBearerToken,
  isOwnerUser,
  type JwksFetcher
} from './firebaseAuth.ts';
import { FirestoreRestClient } from './firestoreRest.ts';
import {
  addFavouriteQuestionD1,
  consumeRateLimitD1,
  getActiveSubscriptionD1,
  getExamFromCacheD1,
  getSubjectPracticeProgressSummaryD1,
  getSubjectPracticeQueueD1,
  getTrialModelTestStatusD1,
  listExamsFromCacheD1,
  listFavouriteQuestionsD1,
  listPackagesCacheD1,
  recordSubjectPracticeAnswerD1,
  removeFavouriteQuestionD1,
  resolveQuestionForFavouriteD1,
  resolveUserPackageAccessKeyless,
  restartSubjectPracticeCycleD1,
  upsertExamsBatchD1,
  validateAndTouchSessionD1,
  writeAuditLogD1,
  type RateLimitResult
} from './d1Store.ts';
import {
  computeEffectivePackagePrice,
  sortAndFilterPublicPackages,
  sortPackagesByDisplayOrder
} from '../src/utils/packagePricing.ts';
import {
  createQuestionBankVersionPayload,
  deleteQuestionFromCacheD1,
  ensureSanitizedQuestionsSyncedD1,
  getAuthoritativeQuestionKeys,
  getD1QuestionBankMeta,
  getSanitizedQuestionMeta,
  getSubjectQuestionCountsFromD1,
  invalidateLocalD1QuestionCache,
  parseQuestionBankCacheTtlMs,
  queryAdminQuestionsWithKeysFromD1,
  querySanitizedQuestionsFromD1,
  sanitizeQuestion,
  syncQuestionsAndKeysToD1,
  upsertSingleQuestionCacheD1
} from './questionCache.ts';
import { ensurePreviousYearBankSyncedD1 } from './previousYearBank.ts';
import {
  WorkerHttpError,
  type AuditLog,
  type DecodedAuthUser,
  type SanitizedQuestion,
  type ServerQuestion,
  type WorkerEnv
} from './types.ts';
import { handleQuestionBankSeedRoutes } from './questionBankSeed.ts';
import { loadExamSnapshotQuestions } from './previousYearBank.ts';

const DEFAULT_PAYMENT_SETTINGS = {
  bkashNumber: '01712607777',
  nagadNumber: '01712607777',
  packagePrice: 300,
  instructionsBn: 'বিকাশ বা নগদ সেন্ড মানি (Personal) করে ট্রানজেকশন আইডি দিন।',
  instructionsEn: 'Send Money to the bKash or Nagad Personal number above and submit your TrxID.',
  whatsappNumber: '+8801671819027',
  whatsappMessage: 'Hello Sanad Prep BD Support, I need help with my account or subscription.'
};

const DEFAULT_SUPPORT_SETTINGS = {
  whatsappNumber: '+8801671819027',
  whatsappMessage: 'Hello Sanad Prep BD Support, I need help with my account or subscription.'
};

export interface Phase2RouteContext {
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

export interface Phase2RouteResult {
  status: number;
  payload: unknown;
  headers?: Record<string, string>;
}

function parseOptionalIntParam(
  raw: string | null,
  name: string,
  min: number,
  max?: number
): number | undefined {
  if (raw === null || raw === '') return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < min) {
    throw new WorkerHttpError(
      400,
      'INVALID_REQUEST',
      `Invalid query parameter "${name}": must be an integer >= ${min}.`
    );
  }
  return max !== undefined ? Math.min(max, parsed) : parsed;
}

async function parseJsonObjectBody(request: Request): Promise<Record<string, unknown>> {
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

function normalizeExamRecord(d: Record<string, unknown> & { id: string }): Exam {
  return {
    ...(d as unknown as Omit<Exam, 'id'>),
    id: d.id,
    isPaid: true,
    isActive: d.isActive !== undefined ? Boolean(d.isActive) : Boolean(d.published !== false && d.type !== 'full_mock'),
    scheduledDate: typeof d.scheduledDate === 'string' && d.scheduledDate ? d.scheduledDate : undefined
  };
}

function isTransientFirestoreReadError(err: unknown): boolean {
  return (
    err instanceof WorkerHttpError &&
    (err.status === 403 ||
      err.code === 'PERMISSION_DENIED' ||
      err.status === 429 ||
      err.code === 'RESOURCE_EXHAUSTED' ||
      err.status === 503 ||
      err.code === 'FIRESTORE_UNAVAILABLE' ||
      err.code === 'SERVICE_UNAVAILABLE' ||
      err.code === 'UNAVAILABLE')
  );
}

export async function resolveExamByIdKeyless(
  db: NonNullable<WorkerEnv['DB']>,
  client: FirestoreRestClient,
  examId: string
): Promise<Exam | null> {
  const cached = await getExamFromCacheD1(db, examId);
  try {
    const doc = await client.getDocument<Record<string, unknown>>('exams', examId);
    if (doc) {
      const normalized = normalizeExamRecord(doc);
      await upsertExamsBatchD1(db, [normalized]).catch(() => undefined);
      return normalized;
    }
  } catch (err) {
    if (!isTransientFirestoreReadError(err)) {
      if (!cached) {
        const staticFallback = INITIAL_EXAMS.find(e => e.id === examId);
        if (staticFallback) return normalizeExamRecord(staticFallback as unknown as Record<string, unknown> & { id: string });
      }
      throw err;
    }
  }
  if (cached) return cached;
  const staticExam = INITIAL_EXAMS.find(e => e.id === examId);
  return staticExam
    ? normalizeExamRecord(staticExam as unknown as Record<string, unknown> & { id: string })
    : null;
}

export async function handlePhase2Routes(
  ctx: Phase2RouteContext
): Promise<Phase2RouteResult | null> {
  const { pathname, method, url, env, projectId, nowMs, firestoreClient } = ctx;
  const db = env.DB!;
  const ttlMs = parseQuestionBankCacheTtlMs(
    env.QUESTION_BANK_CACHE_TTL_MS,
    ctx.questionBankCacheTtlMsOverride
  );
  const windowMs = ctx.rateLimitOverrides?.windowMs ?? 60_000;
  const nowIso = new Date(nowMs).toISOString();

  const seedResult = await handleQuestionBankSeedRoutes(ctx);
  if (seedResult) {
    return seedResult;
  }

  // ---------------------------------------------------------
  // 1. PUBLIC CATALOG ENDPOINTS (No keys/explanations exposed)
  // ---------------------------------------------------------
  if (pathname === '/api/subjects' && method === 'GET') {
    const subjectDocs = await firestoreClient
      .listDocuments<Record<string, unknown>>('subjects', {
        pageSize: 100,
        maxPages: 2
      })
      .catch(() => []);
    const subjects = subjectDocs.length > 0 ? subjectDocs : INITIAL_SUBJECTS;
    return { status: 200, payload: { subjects } };
  }

  const resolveOptionalOwnerClient = async (): Promise<FirestoreRestClient | null> => {
    const bearer = extractBearerToken(ctx.request);
    if (!bearer) return null;
    try {
      const authUser = await authenticateFirebaseRequest(ctx.request, {
        projectId,
        environment: env.ENVIRONMENT,
        jwksFetcher: ctx.jwksFetcher,
        tokenVerifier: ctx.tokenVerifier,
        nowMs
      });
      if (isOwnerUser(authUser, env)) {
        return firestoreClient.withToken(authUser.idToken);
      }
    } catch {
      // Public endpoints fall back to D1 if optional token is absent or invalid
    }
    return null;
  };

  if (pathname === '/api/subjects/counts' && method === 'GET') {
    const ownerClient = await resolveOptionalOwnerClient();
    if (ownerClient) {
      await ensureSanitizedQuestionsSyncedD1(db, ownerClient, {
        ttlMs,
        nowMs,
        isOwner: true,
        allowEmptyOnForbidden: true
      });
    }
    const { counts, total } = await getSubjectQuestionCountsFromD1(db);
    return { status: 200, payload: { counts, total } };
  }

  const subjectChaptersMatch = pathname.match(/^\/api\/subjects\/([^/]+)\/chapters$/);
  if (subjectChaptersMatch && method === 'GET') {
    const subjectId = decodeURIComponent(subjectChaptersMatch[1]).trim();
    const subjectDocs = await firestoreClient
      .listDocuments<Record<string, unknown>>('subjects', {
        pageSize: 100,
        maxPages: 2
      })
      .catch(() => []);
    const catalog = subjectDocs.length > 0 ? subjectDocs : INITIAL_SUBJECTS;
    const subject = catalog.find(s => String(s.id) === subjectId);
    if (!subject) {
      throw new WorkerHttpError(404, 'SUBJECT_NOT_FOUND', 'Subject not found.');
    }

    const ownerClient = await resolveOptionalOwnerClient();
    if (ownerClient) {
      await ensureSanitizedQuestionsSyncedD1(db, ownerClient, {
        ttlMs,
        nowMs,
        isOwner: true,
        allowEmptyOnForbidden: true
      });
    }

    const topicRows = await db
      .prepare(
        `SELECT COALESCE(NULLIF(topic_id, ''), 'general') AS chapter_id,
                COUNT(*) AS question_count
         FROM question_bank_cache
         WHERE subject_id = ?1 AND status = 'published'
         GROUP BY COALESCE(NULLIF(topic_id, ''), 'general')
         ORDER BY chapter_id ASC`
      )
      .bind(subjectId)
      .all<{ chapter_id: string; question_count: number }>();

    return {
      status: 200,
      payload: {
        subject,
        chapters: topicRows.results.map(r => ({
          id: r.chapter_id,
          subjectId,
          questionCount: Number(r.question_count ?? 0)
        }))
      }
    };
  }

  if (pathname === '/api/packages' && method === 'GET') {
    const [pkgDocs, d1Packages, configDoc] = await Promise.all([
      firestoreClient
        .listDocuments<Record<string, unknown>>('packages', {
          pageSize: 50,
          maxPages: 2,
          fallbackToRunQueryOn403: true
        })
        .catch(err => {
          if (isTransientFirestoreReadError(err)) {
            return [] as Array<Record<string, unknown> & { id: string }>;
          }
          throw err;
        }),
      listPackagesCacheD1(db),
      firestoreClient.getDocument<Record<string, unknown>>('config', 'examDate').catch(err => {
        if (isTransientFirestoreReadError(err)) {
          return null;
        }
        throw err;
      })
    ]);

    const mergedMap = new Map<string, SubscriptionPackage>();
    for (const p of INITIAL_PACKAGES) {
      mergedMap.set(p.id, { ...p });
    }
    for (const p of d1Packages) {
      if (p?.id) mergedMap.set(p.id, p);
    }
    for (const doc of pkgDocs) {
      const p = doc as unknown as SubscriptionPackage;
      if (p?.id) {
        const prev = mergedMap.get(p.id);
        mergedMap.set(p.id, prev ? { ...prev, ...p } : p);
      }
    }

    const examPassPrice =
      configDoc && typeof configDoc.examPassPrice === 'number'
        ? configDoc.examPassPrice
        : INITIAL_EXAM_DATE_CONFIG.examPassPrice;

    const mapped = sortAndFilterPublicPackages(
      Array.from(mergedMap.values()),
      examPassPrice,
      nowMs
    );

    return { status: 200, payload: { packages: mapped } };
  }

  if (pathname === '/api/packages/validate-coupon' && method === 'POST') {
    const body = await parseJsonObjectBody(ctx.request);
    const packageId = typeof body.packageId === 'string' ? body.packageId.trim() : '';
    const couponCode = typeof body.couponCode === 'string' ? body.couponCode.trim() : '';
    if (!packageId || !couponCode) {
      throw new WorkerHttpError(
        400,
        'INVALID_REQUEST',
        'Both packageId and couponCode are required.'
      );
    }

    const [pkgDoc, d1Packages, configDoc] = await Promise.all([
      firestoreClient
        .getDocument<Record<string, unknown>>('packages', packageId)
        .catch(() => null),
      listPackagesCacheD1(db),
      firestoreClient.getDocument<Record<string, unknown>>('config', 'examDate').catch(() => null)
    ]);

    const d1Match = d1Packages.find(p => p.id === packageId);
    const fallbackInit = INITIAL_PACKAGES.find(p => p.id === packageId);
    const pkg = (pkgDoc
      ? { ...(fallbackInit || {}), ...(d1Match || {}), ...(pkgDoc as unknown as SubscriptionPackage) }
      : d1Match || fallbackInit) as SubscriptionPackage | undefined;

    if (!pkg || !pkg.isActive || pkg.isArchived) {
      throw new WorkerHttpError(404, 'PACKAGE_NOT_FOUND', 'Package not found or inactive.');
    }

    const examPassPrice =
      configDoc && typeof configDoc.examPassPrice === 'number'
        ? configDoc.examPassPrice
        : INITIAL_EXAM_DATE_CONFIG.examPassPrice;
    const pricing = computeEffectivePackagePrice({ pkg, examPassPrice, couponCode, nowMs });

    const valid = pricing.couponApplied && !pricing.couponInvalid;
    return {
      status: 200,
      payload: {
        success: true,
        valid,
        packageId: pkg.id,
        originalPrice: pricing.originalPrice,
        discountAmount: valid ? pricing.discountAmount : 0,
        finalPrice: valid ? pricing.finalPrice : pricing.originalPrice,
        pricing,
        ...(valid && pricing.appliedCouponCode ? { appliedCouponCode: pricing.appliedCouponCode } : {}),
        ...(valid && pricing.promoTitleBn ? { promoTitleBn: pricing.promoTitleBn } : {}),
        ...(valid && pricing.promoTitleEn ? { promoTitleEn: pricing.promoTitleEn } : {}),
        messageBn: valid
          ? 'কুপন কোড সফলভাবে প্রয়োগ হয়েছে।'
          : 'কুপন কোডটি সঠিক নয় বা মেয়াদ শেষ হয়ে গেছে।',
        messageEn: valid
          ? 'Coupon code applied successfully.'
          : 'Coupon code is invalid or expired.'
      }
    };
  }

  if (pathname === '/api/exam-config' && method === 'GET') {
    const configDoc = await firestoreClient
      .getDocument<Record<string, unknown>>('config', 'examDate')
      .catch(err => {
        if (isTransientFirestoreReadError(err)) {
          return null;
        }
        throw err;
      });
    const examDateConfig = configDoc
      ? { ...INITIAL_EXAM_DATE_CONFIG, ...configDoc }
      : INITIAL_EXAM_DATE_CONFIG;
    return { status: 200, payload: { examDateConfig } };
  }

  if (pathname === '/api/payment-settings' && method === 'GET') {
    const [payDoc, supDoc] = await Promise.all([
      firestoreClient.getDocument<Record<string, unknown>>('config', 'paymentSettings').catch(err => {
        if (isTransientFirestoreReadError(err)) return null;
        throw err;
      }),
      firestoreClient.getDocument<Record<string, unknown>>('config', 'supportSettings').catch(err => {
        if (isTransientFirestoreReadError(err)) return null;
        throw err;
      })
    ]);
    const paymentSettings = {
      ...DEFAULT_PAYMENT_SETTINGS,
      ...(payDoc || {})
    };
    const supportSettings = {
      ...DEFAULT_SUPPORT_SETTINGS,
      ...(supDoc || {})
    };
    if (supDoc) {
      paymentSettings.whatsappNumber = supportSettings.whatsappNumber;
      paymentSettings.whatsappMessage = supportSettings.whatsappMessage;
    }
    return { status: 200, payload: { paymentSettings, supportSettings } };
  }

  if (pathname === '/api/support-settings' && method === 'GET') {
    const supDoc = await firestoreClient
      .getDocument<Record<string, unknown>>('config', 'supportSettings')
      .catch(err => {
        if (isTransientFirestoreReadError(err)) return null;
        throw err;
      });
    const supportSettings = {
      ...DEFAULT_SUPPORT_SETTINGS,
      ...(supDoc || {})
    };
    return { status: 200, payload: { supportSettings } };
  }

  if (pathname === '/api/exams' && method === 'GET') {
    const bearer = extractBearerToken(ctx.request);
    const readerClient = bearer ? firestoreClient.withToken(bearer) : firestoreClient;
    const cachedExams = await listExamsFromCacheD1(db);

    let liveExamDocs: Array<Record<string, unknown> & { id: string }> = [];
    try {
      liveExamDocs = await readerClient.listDocuments<Record<string, unknown>>('exams', {
        pageSize: 200,
        maxPages: 5
      });
    } catch (err) {
      if (!isTransientFirestoreReadError(err)) {
        throw err;
      }
    }

    const mergedMap = new Map<string, Exam>();
    // Middle precedence: D1 cached exams synced by Owner Admin
    for (const c of cachedExams) {
      mergedMap.set(c.id, normalizeExamRecord(c as unknown as Record<string, unknown> & { id: string }));
    }
    // Highest precedence: live Firestore docs
    const normalizedLive = liveExamDocs.map(d => normalizeExamRecord(d));
    for (const live of normalizedLive) {
      mergedMap.set(live.id, live);
    }

    if (normalizedLive.length > 0) {
      await upsertExamsBatchD1(db, normalizedLive, nowIso).catch(() => undefined);
    }

    // Fallback to static catalog only if neither D1 cache nor Firestore returned any exams
    if (mergedMap.size === 0) {
      for (const s of INITIAL_EXAMS) {
        mergedMap.set(s.id, normalizeExamRecord(s as unknown as Record<string, unknown> & { id: string }));
      }
    }

    const preFilterList = Array.from(mergedMap.values());
    const withDefaultSubjects = preFilterList.some(e => e.type === 'subject_test')
      ? mergeDefaultSubjectTimedExams(preFilterList, SUBJECT_PRACTICE_TESTS)
      : preFilterList;
    const examList = withDefaultSubjects
      .filter(e => {
        if (e.isDeleted || (e.type as string) === 'free_demo') return false;
        if (e.type === 'full_mock') return isGenuineActiveFullMock(e, nowMs);
        return true;
      })
      .map(e => ({ ...e, isPaid: true }));
    return { status: 200, payload: { exams: examList } };
  }

  // ---------------------------------------------------------
  // 2. QUESTION BANK VERSION, SANITIZED RETRIEVAL & PRACTICE
  //    (NEVER exposes answer keys or explanations pre-submission!)
  // ---------------------------------------------------------
  if (pathname === '/api/questions/version' && method === 'GET') {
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

    const localMeta = await getD1QuestionBankMeta(db);
    return {
      status: 200,
      payload: {
        version: localMeta?.version ?? 0,
        versionToken: localMeta?.version_token ?? '__initial__',
        ...(localMeta?.synced_at ? { updatedAt: localMeta.synced_at } : {}),
        questionCount: Number(localMeta?.question_count ?? 0),
        source: 'd1'
      }
    };
  }

  if (pathname === '/api/questions' && method === 'GET') {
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

    const subjectId = url.searchParams.get('subjectId')?.trim() || undefined;
    const topicId = url.searchParams.get('topicId')?.trim() || undefined;
    const examId = url.searchParams.get('examId')?.trim() || undefined;
    const search = url.searchParams.get('search')?.trim() || undefined;
    const rawDifficulty = url.searchParams.get('difficulty')?.trim();
    if (rawDifficulty && rawDifficulty !== 'easy' && rawDifficulty !== 'medium' && rawDifficulty !== 'hard') {
      throw new WorkerHttpError(400, 'INVALID_REQUEST', 'Invalid difficulty filter.');
    }
    const difficulty = rawDifficulty as 'easy' | 'medium' | 'hard' | undefined;

    const safeLimit = parseOptionalIntParam(url.searchParams.get('limit'), 'limit', 1, 10000);
    const safeOffset = parseOptionalIntParam(url.searchParams.get('offset'), 'offset', 0) ?? 0;

    const isOwner = isOwnerUser(authUser, env);
    const userClient = firestoreClient.withToken(authUser.idToken);

    if (examId) {
      const targetExam = await resolveExamByIdKeyless(db, userClient, examId);
      if (!targetExam || targetExam.isDeleted || (targetExam.type as string) === 'free_demo') {
        throw new WorkerHttpError(404, 'EXAM_NOT_FOUND', 'Exam not found.');
      }
      const pendingConversion =
        (targetExam as unknown as { conversionState?: { status?: string } }).conversionState?.status === 'pending';
      if (pendingConversion) {
        throw new WorkerHttpError(
          409,
          'EXAM_CONVERSION_PENDING',
          'Exam is currently undergoing maintenance conversion. Please retry shortly.'
        );
      }
      if (!isOwner) {
        const { access, subCheck } = await resolveUserPackageAccessKeyless(
          db,
          userClient,
          authUser,
          env,
          nowMs
        );
        const trialStatus = access.accessLevel === 'free'
          ? await getTrialModelTestStatusD1(db, authUser.uid, userClient)
          : null;
        const launchCheck = hasExamLaunchAccess(access, targetExam, trialStatus, nowMs);
        if (!launchCheck.allowed) {
          if (launchCheck.reason === 'EXAM_INACTIVE') {
            throw new WorkerHttpError(403, 'EXAM_INACTIVE', 'এই পরীক্ষাটি এখনো অ্যাডমিন কর্তৃক চালু করা হয়নি।');
          }
          if (launchCheck.reason === 'SUBJECT_LOCKED_IN_FREE_TOUR' && targetExam.subjectId) {
            throw new WorkerHttpError(
              403,
              'SUBJECT_LOCKED_IN_FREE_TOUR',
              getSubjectAccessDenialMessage(targetExam.subjectId, 'bn', access.accessLevel === 'free')
            );
          }
          if (launchCheck.reason === 'TRIAL_MODEL_TEST_LIMIT_REACHED') {
            throw new WorkerHttpError(
              403,
              'TRIAL_MODEL_TEST_LIMIT_REACHED',
              'ফ্রি অ্যাকাউন্টে সর্বোচ্চ ৩টি মডেল টেস্টে অংশগ্রহণের সীমা পূর্ণ হয়েছে। পরবর্তী মডেল টেস্ট আনলক করতে পেইড সাবস্ক্রিপশন গ্রহণ করুন।'
            );
          }
          throw new WorkerHttpError(
            403,
            'SUBSCRIPTION_REQUIRED',
            getPackageAccessDenialMessage('fullMock', 'bn', subCheck.active)
          );
        }
      }
      if ((targetExam.isActive === false || targetExam.published === false) && !isOwner) {
        throw new WorkerHttpError(
          403,
          'EXAM_INACTIVE',
          'এই পরীক্ষাটি এখনো অ্যাডমিন কর্তৃক চালু করা হয়নি।'
        );
      }

      let examQuestions: SanitizedQuestion[];
      if (
        targetExam.questionSource === 'previous_year_snapshot' ||
        targetExam.questionSource === 'unified_snapshot'
      ) {
        const allSnapshots = await loadExamSnapshotQuestions(
          db,
          userClient,
          targetExam.id,
          targetExam.questionIds || []
        );
        examQuestions = allSnapshots.filter(q => {
          if (subjectId && q.subjectId !== subjectId) return false;
          if (topicId && q.topicId !== topicId) return false;
          if (difficulty && q.difficulty !== difficulty) return false;
          if (search) {
            const s = search.toLowerCase();
            const hay = `${q.questionBn} ${q.questionEn} ${q.topicId || ''} ${q.legalReference || ''}`.toLowerCase();
            if (!hay.includes(s)) return false;
          }
          return true;
        });
      } else {
        await ensureSanitizedQuestionsSyncedD1(db, userClient, {
          ttlMs,
          nowMs,
          isOwner
        });
        const { questions: allMatching } = await querySanitizedQuestionsFromD1(db, {
          subjectId,
          topicId,
          difficulty,
          search
        });
        examQuestions = getQuestionsForExam(targetExam, allMatching as unknown as Question[])
          .map(q => sanitizeQuestion(q as unknown as SanitizedQuestion));
      }
      const total = examQuestions.length;

      if (safeLimit !== undefined) {
        const sliced = examQuestions.slice(safeOffset, safeOffset + safeLimit);
        return {
          status: 200,
          payload: {
            questions: sliced,
            total,
            limit: safeLimit,
            offset: safeOffset,
            hasMore: safeOffset + sliced.length < total
          }
        };
      }
      return { status: 200, payload: { questions: examQuestions, total } };
    }

    let allowedSubjectIdsFilter: string[] | undefined;
    if (!isOwner) {
      const { access, subCheck } = await resolveUserPackageAccessKeyless(
        db,
        userClient,
        authUser,
        env,
        nowMs
      );
      if (!hasPackageCapability(access, 'questionBank')) {
        throw new WorkerHttpError(
          403,
          'SUBSCRIPTION_REQUIRED',
          getPackageAccessDenialMessage('questionBank', 'bn', subCheck.active)
        );
      }
      if (access.accessLevel === 'free') {
        if (subjectId && !isSubjectAccessible(access, subjectId)) {
          throw new WorkerHttpError(
            403,
            'SUBJECT_LOCKED_IN_FREE_TOUR',
            getSubjectAccessDenialMessage(subjectId, 'bn', true)
          );
        }
        if (!subjectId) {
          allowedSubjectIdsFilter = [...FREE_ACCESS_ALLOWED_SUBJECT_IDS];
        }
      }
    }

    await ensureSanitizedQuestionsSyncedD1(db, userClient, {
      ttlMs,
      nowMs,
      isOwner
    });

    const { questions, total } = await querySanitizedQuestionsFromD1(db, {
      subjectId,
      ...(allowedSubjectIdsFilter ? { subjectIds: allowedSubjectIdsFilter } : {}),
      topicId,
      difficulty,
      search,
      limit: safeLimit,
      offset: safeOffset
    });

    const sanitized = questions.map(sanitizeQuestion);
    if (safeLimit !== undefined) {
      return {
        status: 200,
        payload: {
          questions: sanitized,
          total,
          limit: safeLimit,
          offset: safeOffset,
          hasMore: safeOffset + sanitized.length < total
        }
      };
    }

    return {
      status: 200,
      payload: {
        questions: sanitized,
        total
      }
    };
  }

  if (pathname === '/api/practice/questions' && method === 'GET') {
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

    const subjectId = url.searchParams.get('subjectId')?.trim() || undefined;
    const topicId = url.searchParams.get('topicId')?.trim() || undefined;
    const search = url.searchParams.get('search')?.trim() || undefined;
    const rawDifficulty = url.searchParams.get('difficulty')?.trim();
    if (rawDifficulty && rawDifficulty !== 'easy' && rawDifficulty !== 'medium' && rawDifficulty !== 'hard') {
      throw new WorkerHttpError(400, 'INVALID_REQUEST', 'Invalid difficulty filter.');
    }
    const difficulty = rawDifficulty as 'easy' | 'medium' | 'hard' | undefined;

    const requestedLimit = parseOptionalIntParam(url.searchParams.get('limit'), 'limit', 1, 200) ?? 25;
    const safeOffset = parseOptionalIntParam(url.searchParams.get('offset'), 'offset', 0) ?? 0;

    const isOwner = isOwnerUser(authUser, env);
    const userClient = firestoreClient.withToken(authUser.idToken);
    const { access, subCheck } = await resolveUserPackageAccessKeyless(
      db,
      userClient,
      authUser,
      env,
      nowMs
    );

    const hasSubjectPractice = hasPackageCapability(access, 'subjectPractice');
    if (!hasSubjectPractice) {
      throw new WorkerHttpError(
        403,
        'SUBSCRIPTION_REQUIRED',
        getPackageAccessDenialMessage('subjectPractice', 'bn', subCheck.active)
      );
    }

    let practiceAllowedSubjectIds: string[] | undefined;
    if (access.accessLevel === 'free') {
      if (subjectId && !isSubjectAccessible(access, subjectId)) {
        throw new WorkerHttpError(
          403,
          'SUBJECT_LOCKED_IN_FREE_TOUR',
          getSubjectAccessDenialMessage(subjectId, 'bn', true)
        );
      }
      if (!subjectId) {
        practiceAllowedSubjectIds = [...FREE_ACCESS_ALLOWED_SUBJECT_IDS];
      }
    }

    await ensureSanitizedQuestionsSyncedD1(db, userClient, {
      ttlMs,
      nowMs,
      isOwner,
    });

    const { questions, total } = await querySanitizedQuestionsFromD1(db, {
      subjectId,
      ...(practiceAllowedSubjectIds ? { subjectIds: practiceAllowedSubjectIds } : {}),
      topicId,
      difficulty,
      search,
      limit: requestedLimit,
      offset: safeOffset
    });

    const sanitized = questions.map(sanitizeQuestion);

    return {
      status: 200,
      payload: {
        questions: sanitized,
        total,
        limit: requestedLimit,
        offset: safeOffset,
        hasMore: safeOffset + sanitized.length < total,
        subscriptionActive: hasSubjectPractice,
        demoOnlyApplied: false
      }
    };
  }

  if (pathname === '/api/practice/progress' && method === 'GET') {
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
    if (isOwner) {
      const userClient = firestoreClient.withToken(authUser.idToken);
      await ensureSanitizedQuestionsSyncedD1(db, userClient, {
        ttlMs,
        nowMs,
        isOwner: true,
        allowEmptyOnForbidden: true
      });
    }

    const summary = await getSubjectPracticeProgressSummaryD1(db, authUser.uid);
    return {
      status: 200,
      payload: summary
    };
  }

  if (pathname === '/api/practice/queue' && method === 'GET') {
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

    const subjectId = url.searchParams.get('subjectId')?.trim() || '';
    const validSubjectIds = new Set(INITIAL_SUBJECTS.map(s => s.id));
    if (!subjectId || !validSubjectIds.has(subjectId)) {
      throw new WorkerHttpError(400, 'INVALID_SUBJECT_ID', 'Valid subjectId is required.');
    }
    const requestedLimit = parseOptionalIntParam(url.searchParams.get('limit'), 'limit', 1, 10000);

    const isOwner = isOwnerUser(authUser, env);
    const userClient = firestoreClient.withToken(authUser.idToken);
    const { access, subCheck } = await resolveUserPackageAccessKeyless(
      db,
      userClient,
      authUser,
      env,
      nowMs
    );
    if (!hasPackageCapability(access, 'subjectPractice')) {
      throw new WorkerHttpError(
        403,
        'SUBSCRIPTION_REQUIRED',
        getPackageAccessDenialMessage('subjectPractice', 'bn', subCheck.active)
      );
    }
    if (!isSubjectAccessible(access, subjectId)) {
      throw new WorkerHttpError(
        403,
        'SUBJECT_LOCKED_IN_FREE_TOUR',
        getSubjectAccessDenialMessage(subjectId, 'bn', access.accessLevel === 'free')
      );
    }

    await ensureSanitizedQuestionsSyncedD1(db, userClient, {
      ttlMs,
      nowMs,
      isOwner,
      allowEmptyOnForbidden: true
    });
    const queue = await getSubjectPracticeQueueD1(db, authUser.uid, subjectId, requestedLimit);

    return {
      status: 200,
      payload: queue
    };
  }

  if (pathname === '/api/practice/restart' && method === 'POST') {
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

    const body = await parseJsonObjectBody(ctx.request);
    const subjectId = typeof body.subjectId === 'string' ? body.subjectId.trim() : '';
    const validSubjectIds = new Set(INITIAL_SUBJECTS.map(s => s.id));
    if (!subjectId || !validSubjectIds.has(subjectId)) {
      throw new WorkerHttpError(400, 'INVALID_SUBJECT_ID', 'Valid subjectId is required.');
    }

    const userClient = firestoreClient.withToken(authUser.idToken);
    const { access, subCheck } = await resolveUserPackageAccessKeyless(
      db,
      userClient,
      authUser,
      env,
      nowMs
    );
    if (!hasPackageCapability(access, 'subjectPractice')) {
      throw new WorkerHttpError(
        403,
        'SUBSCRIPTION_REQUIRED',
        getPackageAccessDenialMessage('subjectPractice', 'bn', subCheck.active)
      );
    }
    if (!isSubjectAccessible(access, subjectId)) {
      throw new WorkerHttpError(
        403,
        'SUBJECT_LOCKED_IN_FREE_TOUR',
        getSubjectAccessDenialMessage(subjectId, 'bn', access.accessLevel === 'free')
      );
    }

    const restarted = await restartSubjectPracticeCycleD1(db, {
      userId: authUser.uid,
      subjectId,
      nowIso
    });
    const queue = await getSubjectPracticeQueueD1(db, authUser.uid, subjectId);

    return {
      status: 200,
      payload: {
        success: true,
        ...queue,
        cycleNumber: restarted.cycleNumber
      }
    };
  }

  if (pathname === '/api/practice/check' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });

    const practiceCheckMax = ctx.rateLimitOverrides?.routeMax?.practice_check ?? 30;
    const rateResult: RateLimitResult = await consumeRateLimitD1(db, {
      key: `practice_check:uid_${authUser.uid}`,
      windowMs,
      maxRequests: practiceCheckMax,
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
          message: `অতিরিক্ত অনুরোধ পাঠানো হয়েছে। অনুগ্রহ করে ${rateResult.retryAfterSeconds} সেকেন্ড পর আবার চেষ্টা করুন।`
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

    const body = await parseJsonObjectBody(ctx.request);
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

    const isOwner = isOwnerUser(authUser, env);
    const userClient = firestoreClient.withToken(authUser.idToken);

    const qMeta = await getSanitizedQuestionMeta(db, userClient, questionId, { isOwner });
    if (!qMeta || qMeta.status !== 'published') {
      throw new WorkerHttpError(404, 'QUESTION_NOT_FOUND', 'Question not found.');
    }

    const { access, subCheck } = await resolveUserPackageAccessKeyless(
      db,
      userClient,
      authUser,
      env,
      nowMs
    );
    if (!hasPackageCapability(access, 'subjectPractice')) {
      throw new WorkerHttpError(
        403,
        'SUBSCRIPTION_REQUIRED',
        getPackageAccessDenialMessage('subjectPractice', 'bn', subCheck.active)
      );
    }
    if (!isSubjectAccessible(access, qMeta.subjectId)) {
      throw new WorkerHttpError(
        403,
        'SUBJECT_LOCKED_IN_FREE_TOUR',
        getSubjectAccessDenialMessage(qMeta.subjectId, 'bn', access.accessLevel === 'free')
      );
    }

    const keyMap = await getAuthoritativeQuestionKeys(db, userClient, [questionId], {
      ttlMs,
      nowMs,
      isOwner
    });
    const qKey = keyMap.get(questionId);
    if (!qKey) {
      throw new WorkerHttpError(404, 'QUESTION_NOT_FOUND', 'Question answer key not found.');
    }

    const isCorrect = selectedOption === qKey.correctOptionIndex;
    let subjectProgress = undefined;
    try {
      subjectProgress = await recordSubjectPracticeAnswerD1(db, {
        userId: authUser.uid,
        subjectId: qMeta.subjectId,
        questionId: qMeta.id,
        selectedOption,
        isCorrect,
        nowIso
      });
    } catch (err) {
      if (!/no such table/i.test(String((err as { message?: string })?.message || err || ''))) {
        throw err;
      }
    }

    return {
      status: 200,
      payload: {
        success: true,
        questionId: qMeta.id,
        subjectId: qMeta.subjectId,
        isCorrect,
        correctOptionIndex: qKey.correctOptionIndex,
        explanationBn: qKey.explanationBn || '',
        explanationEn: qKey.explanationEn || '',
        legalReference: qKey.legalReference || qMeta.legalReference || '',
        ...(subjectProgress ? { subjectProgress } : {})
      },
      headers: rlHeaders
    };
  }

  // ---------------------------------------------------------
  // 2B. PRIVATE PER-STUDENT FAVOURITE / WISHLIST QUESTIONS
  // ---------------------------------------------------------
  if (pathname === '/api/favourites' && method === 'GET') {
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
    const { access, subCheck } = await resolveUserPackageAccessKeyless(
      db,
      userClient,
      authUser,
      env,
      nowMs
    );
    if (!hasPackageCapability(access, 'favourites')) {
      throw new WorkerHttpError(
        403,
        'SUBSCRIPTION_REQUIRED',
        getPackageAccessDenialMessage('favourites', 'bn', subCheck.active)
      );
    }

    if (isOwner) {
      await ensureSanitizedQuestionsSyncedD1(db, userClient, {
        ttlMs,
        nowMs,
        isOwner: true,
        allowEmptyOnForbidden: true
      });
      await ensurePreviousYearBankSyncedD1(db, userClient, nowMs);
    }

    const subjectId = url.searchParams.get('subjectId')?.trim() || undefined;
    if (subjectId && subjectId !== 'all' && !isSubjectAccessible(access, subjectId)) {
      throw new WorkerHttpError(
        403,
        'SUBJECT_LOCKED_IN_FREE_TOUR',
        getSubjectAccessDenialMessage(subjectId, 'bn', access.accessLevel === 'free')
      );
    }
    const rawFavourites = await listFavouriteQuestionsD1(db, authUser.uid, subjectId);
    const favourites = access.accessLevel === 'free'
      ? rawFavourites.filter(item => isSubjectAccessible(access, item.subjectId))
      : rawFavourites;
    return {
      status: 200,
      payload: {
        favourites,
        total: favourites.length
      }
    };
  }

  if (pathname === '/api/favourites' && method === 'POST') {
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
    const { access, subCheck } = await resolveUserPackageAccessKeyless(
      db,
      userClient,
      authUser,
      env,
      nowMs
    );
    if (!hasPackageCapability(access, 'favourites')) {
      throw new WorkerHttpError(
        403,
        'SUBSCRIPTION_REQUIRED',
        getPackageAccessDenialMessage('favourites', 'bn', subCheck.active)
      );
    }

    const body = await parseJsonObjectBody(ctx.request);
    const questionId = typeof body.questionId === 'string' ? body.questionId.trim() : '';
    if (!questionId || questionId.length > 128) {
      throw new WorkerHttpError(400, 'INVALID_REQUEST', 'Valid questionId is required.');
    }

    let resolvedMeta: {
      id: string;
      subjectId: string;
      status: string;
      bankType: 'general' | 'previous_year' | 'snapshot';
      examYear?: number;
    } | null = null;

    const qMeta = await getSanitizedQuestionMeta(db, userClient, questionId, { isOwner });
    if (qMeta) {
      resolvedMeta = {
        id: qMeta.id,
        subjectId: qMeta.subjectId,
        status: qMeta.status,
        bankType: 'general'
      };
    }

    if (!resolvedMeta) {
      resolvedMeta = await resolveQuestionForFavouriteD1(db, questionId);
    }

    if (!resolvedMeta && isOwner) {
      try {
        const pyqDoc = await userClient.getDocument<Record<string, unknown>>('previousYearQuestions', questionId);
        if (pyqDoc) {
          resolvedMeta = {
            id: pyqDoc.id || questionId,
            subjectId: String(pyqDoc.subjectId || ''),
            status: pyqDoc.status === 'draft' || pyqDoc.status === 'reviewed' ? pyqDoc.status : 'published',
            bankType: 'previous_year',
            ...(typeof pyqDoc.examYear === 'number' ? { examYear: pyqDoc.examYear } : {})
          };
        }
      } catch {
        // Ignore Firestore read denials or missing docs
      }
    }

    if (!resolvedMeta || resolvedMeta.status !== 'published') {
      throw new WorkerHttpError(404, 'QUESTION_NOT_FOUND', 'Question not found.');
    }
    if (resolvedMeta.subjectId && !isSubjectAccessible(access, resolvedMeta.subjectId)) {
      throw new WorkerHttpError(
        403,
        'SUBJECT_LOCKED_IN_FREE_TOUR',
        getSubjectAccessDenialMessage(resolvedMeta.subjectId, 'bn', access.accessLevel === 'free')
      );
    }

    await addFavouriteQuestionD1(db, {
      userId: authUser.uid,
      questionId: resolvedMeta.id,
      subjectId: resolvedMeta.subjectId,
      nowIso
    });

    return {
      status: 200,
      payload: {
        success: true,
        questionId: resolvedMeta.id,
        subjectId: resolvedMeta.subjectId,
        bankType: resolvedMeta.bankType,
        ...(resolvedMeta.examYear ? { examYear: resolvedMeta.examYear } : {}),
        favouritedAt: nowIso
      }
    };
  }

  const favouriteDeleteMatch = pathname.match(/^\/api\/favourites\/([^/]+)$/);
  if (favouriteDeleteMatch && method === 'DELETE') {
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
    const { access, subCheck } = await resolveUserPackageAccessKeyless(
      db,
      userClient,
      authUser,
      env,
      nowMs
    );
    if (!hasPackageCapability(access, 'favourites')) {
      throw new WorkerHttpError(
        403,
        'SUBSCRIPTION_REQUIRED',
        getPackageAccessDenialMessage('favourites', 'bn', subCheck.active)
      );
    }

    const questionId = decodeURIComponent(favouriteDeleteMatch[1]).trim();
    if (!questionId || questionId.length > 128) {
      throw new WorkerHttpError(400, 'INVALID_REQUEST', 'Valid questionId is required.');
    }

    const removed = await removeFavouriteQuestionD1(db, {
      userId: authUser.uid,
      questionId
    });

    return {
      status: 200,
      payload: {
        success: true,
        questionId,
        removed
      }
    };
  }

  // ---------------------------------------------------------
  // 3. OWNER ADMIN QUESTION BANK CRUD & D1 EDGE SYNC
  //    (Verified Owner Admin ID Token passes Firestore `isOwnerAccount()`)
  // ---------------------------------------------------------
  if (pathname === '/api/admin/questions' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const subjectId = url.searchParams.get('subjectId')?.trim() || undefined;
    const topicId = url.searchParams.get('topicId')?.trim() || undefined;
    const search = url.searchParams.get('search')?.trim() || undefined;
    const rawDifficulty = url.searchParams.get('difficulty')?.trim();
    if (rawDifficulty && rawDifficulty !== 'easy' && rawDifficulty !== 'medium' && rawDifficulty !== 'hard') {
      throw new WorkerHttpError(400, 'INVALID_REQUEST', 'Invalid difficulty filter.');
    }
    const difficulty = rawDifficulty as 'easy' | 'medium' | 'hard' | undefined;

    const rawStatus = url.searchParams.get('status')?.trim();
    if (rawStatus && rawStatus !== 'draft' && rawStatus !== 'reviewed' && rawStatus !== 'published') {
      throw new WorkerHttpError(400, 'INVALID_REQUEST', 'Invalid status filter.');
    }
    const status = rawStatus as 'draft' | 'reviewed' | 'published' | undefined;

    const safeLimit = parseOptionalIntParam(url.searchParams.get('limit'), 'limit', 1, 3000);
    const safeOffset = parseOptionalIntParam(url.searchParams.get('offset'), 'offset', 0) ?? 0;

    const { questions, total } = await queryAdminQuestionsWithKeysFromD1(db, {
      subjectId,
      topicId,
      difficulty,
      status,
      search,
      limit: safeLimit,
      offset: safeOffset
    });

    return {
      status: 200,
      payload: {
        questions,
        total,
        ...(safeLimit !== undefined
          ? {
              limit: safeLimit,
              offset: safeOffset,
              hasMore: safeOffset + questions.length < total
            }
          : {}),
        source: 'd1'
      }
    };
  }

  if (pathname === '/api/admin/questions/sync-cache' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    const syncRes = await syncQuestionsAndKeysToD1(db, ownerClient, { nowMs });

    const examDocs = await ownerClient
      .listDocuments<Record<string, unknown>>('exams', {
        pageSize: 200,
        maxPages: 5,
        fallbackToRunQueryOn403: true
      })
      .catch(() => []);
    if (examDocs.length > 0) {
      await upsertExamsBatchD1(
        db,
        examDocs.map(d => normalizeExamRecord(d)),
        nowIso
      );
    }

    const auditEntry: AuditLog = {
      id: `log_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'SYNC_EDGE_QUESTION_CACHE',
      details: `Owner synced ${syncRes.questionCount} questions, ${syncRes.keyCount} keys, and ${examDocs.length} exams into D1 edge cache.`,
      timestamp: nowIso
    };
    await writeAuditLogD1(db, auditEntry, true);
    await ownerClient
      .setDocument('auditLogs', auditEntry.id, { ...auditEntry })
      .catch(() => undefined);

    return {
      status: 200,
      payload: {
        success: true,
        ...syncRes,
        examsCount: examDocs.length
      }
    };
  }

  if (pathname === '/api/admin/questions' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const q = await parseJsonObjectBody(ctx.request);
    const validSubjectIds = new Set(INITIAL_SUBJECTS.map(s => s.id));
    const cleanQuestionBn = typeof q.questionBn === 'string' ? q.questionBn.trim() : '';
    const cleanOptionsBn = Array.isArray(q.optionsBn)
      ? q.optionsBn.map(opt => (typeof opt === 'string' ? opt.trim() : ''))
      : [];
    const correctIdx = q.correctOptionIndex;

    if (
      !cleanQuestionBn ||
      cleanQuestionBn.length > 1000 ||
      typeof q.subjectId !== 'string' ||
      !validSubjectIds.has(q.subjectId) ||
      cleanOptionsBn.length !== 4 ||
      cleanOptionsBn.some(opt => !opt) ||
      typeof correctIdx !== 'number' ||
      !Number.isInteger(correctIdx) ||
      correctIdx < 0 ||
      correctIdx > 3
    ) {
      throw new WorkerHttpError(
        400,
        'INVALID_QUESTION',
        'Valid subjectId, questionBn (<= 1000 chars), 4 non-empty optionsBn, and integer correctOptionIndex (0-3) are required.'
      );
    }

    const cleanOptionsEn =
      Array.isArray(q.optionsEn) &&
      q.optionsEn.length === 4 &&
      q.optionsEn.every(opt => typeof opt === 'string' && opt.trim())
        ? (q.optionsEn as string[]).map(opt => opt.trim())
        : cleanOptionsBn;

    const qId =
      typeof q.id === 'string' && q.id.trim()
        ? q.id.trim().slice(0, 128)
        : `q_custom_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;

    const fullQ: ServerQuestion = {
      id: qId,
      subjectId: q.subjectId,
      ...(typeof q.topicId === 'string' && q.topicId.trim()
        ? { topicId: q.topicId.trim().slice(0, 64) }
        : {}),
      questionBn: cleanQuestionBn,
      questionEn:
        typeof q.questionEn === 'string' && q.questionEn.trim()
          ? q.questionEn.trim().slice(0, 1000)
          : cleanQuestionBn,
      optionsBn: cleanOptionsBn,
      optionsEn: cleanOptionsEn,
      correctOptionIndex: correctIdx,
      explanationBn: typeof q.explanationBn === 'string' ? q.explanationBn.trim().slice(0, 2000) : '',
      explanationEn: typeof q.explanationEn === 'string' ? q.explanationEn.trim().slice(0, 2000) : '',
      legalReference: typeof q.legalReference === 'string' ? q.legalReference.trim().slice(0, 200) : '',
      difficulty: q.difficulty === 'easy' || q.difficulty === 'hard' ? q.difficulty : 'medium',
      status: q.status === 'draft' || q.status === 'reviewed' ? q.status : 'published',
      isDemoSample: Boolean(q.isDemoSample),
      createdAt: typeof q.createdAt === 'string' && q.createdAt.trim() ? q.createdAt.trim() : nowIso,
      updatedAt: nowIso,
      createdBy:
        typeof q.createdBy === 'string' && q.createdBy.trim() ? q.createdBy.trim().slice(0, 100) : 'Owner Admin'
    };

    const versionPayload = createQuestionBankVersionPayload(nowIso, nowMs);
    const auditEntry: AuditLog = {
      id: `log_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'SAVE_QUESTION',
      details: `Saved question ${fullQ.id} (${fullQ.subjectId})`,
      timestamp: nowIso
    };

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    await ownerClient.commitWrites([
      {
        type: 'set',
        collection: 'questions',
        docId: fullQ.id,
        data: sanitizeQuestion(fullQ) as unknown as Record<string, unknown>
      },
      {
        type: 'set',
        collection: 'questionKeys',
        docId: fullQ.id,
        data: {
          correctOptionIndex: fullQ.correctOptionIndex,
          explanationBn: fullQ.explanationBn,
          explanationEn: fullQ.explanationEn,
          legalReference: fullQ.legalReference || '',
          updatedAt: nowIso
        }
      },
      {
        type: 'set',
        collection: 'config',
        docId: 'questionBankVersion',
        data: versionPayload
      },
      {
        type: 'set',
        collection: 'auditLogs',
        docId: auditEntry.id,
        data: { ...auditEntry }
      }
    ]);

    await writeAuditLogD1(db, auditEntry, true);
    await upsertSingleQuestionCacheD1(db, fullQ, versionPayload.versionToken, nowIso, {
      onlyIfCacheInitialized: true
    });
    return {
      status: 200,
      payload: {
        success: true,
        question: fullQ,
        versionToken: versionPayload.versionToken
      }
    };
  }

  if (pathname === '/api/admin/questions/invalidate-cache' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const versionPayload = createQuestionBankVersionPayload(nowIso, nowMs);
    const auditEntry: AuditLog = {
      id: `log_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'INVALIDATE_QUESTION_CACHE',
      details: `Owner invalidated question bank cache (token: ${versionPayload.versionToken})`,
      timestamp: nowIso
    };

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    await ownerClient.commitWrites([
      {
        type: 'set',
        collection: 'config',
        docId: 'questionBankVersion',
        data: versionPayload
      },
      {
        type: 'set',
        collection: 'auditLogs',
        docId: auditEntry.id,
        data: { ...auditEntry }
      }
    ]);

    await writeAuditLogD1(db, auditEntry, true);
    await invalidateLocalD1QuestionCache(db);
    return {
      status: 200,
      payload: {
        success: true,
        version: versionPayload
      }
    };
  }

  const deleteMatch = pathname.match(/^\/api\/admin\/questions\/([^/]+)$/);
  if (deleteMatch && method === 'DELETE') {
    const authUser = await authenticateFirebaseRequest(ctx.request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const questionId = decodeURIComponent(deleteMatch[1]).trim();
    if (!questionId || questionId.length > 128) {
      throw new WorkerHttpError(400, 'INVALID_REQUEST', 'Valid questionId is required.');
    }

    const versionPayload = createQuestionBankVersionPayload(nowIso, nowMs);
    const auditEntry: AuditLog = {
      id: `log_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'DELETE_QUESTION',
      details: `Deleted question ${questionId}`,
      timestamp: nowIso
    };

    const ownerClient = firestoreClient.withToken(authUser.idToken);
    await ownerClient.commitWrites([
      { type: 'delete', collection: 'questions', docId: questionId },
      { type: 'delete', collection: 'questionKeys', docId: questionId },
      { type: 'set', collection: 'config', docId: 'questionBankVersion', data: versionPayload },
      { type: 'set', collection: 'auditLogs', docId: auditEntry.id, data: { ...auditEntry } }
    ]);

    await writeAuditLogD1(db, auditEntry, true);
    await deleteQuestionFromCacheD1(db, questionId, versionPayload.versionToken, nowIso);
    return {
      status: 200,
      payload: {
        success: true,
        versionToken: versionPayload.versionToken
      }
    };
  }

  return null;
}
