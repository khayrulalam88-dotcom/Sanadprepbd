import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import type { Firestore } from 'firebase-admin/firestore';
import type {
  SubscriptionPackage,
  ExamDateConfig,
  UserSubscription,
  PaymentRequest,
  PaymentSettings,
  SupportContactSettings,
  StudentSession,
  ExamResult,
  ExamAttempt,
  Exam,
  LeaderboardEntry,
  Question,
  ServerQuestion,
  AuditLog,
  UserRole,
  PreviousYearQuestion,
  PreviousYearPracticeAttempt,
  PreviousYearPracticeAttemptItem,
  QuestionDifficulty,
  AdminNotice,
  NoticeAudienceType,
  NoticeCategory,
  NoticeStatus,
  ComplimentaryCanonicalPackageId,
  ComplimentaryPackageAccess,
  ComplimentaryPackageAuditEntry,
  AdminStudentSearchItem,
  FreeTrialAccess,
  AdminExamAttemptSummary,
  AdminExamWithStats,
  StudentProfileAggregate,
  SyllabusCompletionRecord
} from './src/types/index.ts';
import { INITIAL_PACKAGES } from './src/data/initialPackages.ts';
import { INITIAL_SUBJECTS } from './src/data/mockData.ts';
import { INITIAL_EXAMS, SUBJECT_PRACTICE_TESTS } from './src/data/initialExams.ts';
import {
  isDemoFullMockExam,
  isDesignatedFixedModelTest,
  isLeaderboardEligibleExam
} from './src/lib/fullMockSelection.ts';
import { mergeDefaultSubjectTimedExams } from './src/lib/subjectTimedExams.ts';
import {
  FREE_ACCESS_ALLOWED_SUBJECT_IDS,
  getPackageAccessDenialMessage,
  getSubjectAccessDenialMessage,
  hasExamLaunchAccess,
  hasPackageCapability,
  isCanonicalComplimentaryPackageId,
  isComplimentaryAccessActive,
  isSubjectAccessible,
  MAX_TRIAL_MODEL_TESTS,
  type PackageAccessProfile
} from './src/utils/packageAccess.ts';
import {
  computeEffectivePackagePrice,
  isCanonicalPackageId,
  resolveBasePackagePrice,
  sortAndFilterPublicPackages,
  sortPackagesByDisplayOrder,
  validatePackageDetailsPatch,
  validatePackageDiscountInput
} from './src/utils/packagePricing.ts';
import { matchesPyqExamSource, parsePyqExamSource } from './src/utils/pyqExamSource.ts';
import { MAX_PREVIOUS_EXAM_YEAR, MIN_PREVIOUS_EXAM_YEAR } from './src/utils/previousYearCsvParser.ts';
import {
  assertNoDuplicateJsonKeys,
  PyqAttemptValidationError,
  validatePyqAttemptPayload
} from './src/utils/pyqAttemptValidation.ts';
import { calculateExamScore } from './src/utils/scoring.ts';
import { getQuestionsForExam } from './src/utils/modelTestGenerator.ts';
import { toPublicLeaderboardEntry } from './src/utils/leaderboardProjection.ts';
import {
  OWNER_ADMIN_UID,
  OWNER_ADMIN_EMAIL,
  adminAuth,
  adminDb,
  persistenceState,
  probeFirestoreAdminConnectivity,
  ensureProductionFirestoreReady,
  createMemoryMirror,
  consumeRateLimit,
  resolveWorkspacePath,
  checkUserHasActiveSubscription,
  getComplimentaryAccessForUserExpress,
  normalizeComplimentaryAccessDocExpress,
  getFreeTrialStatusExpress,
  provisionOrGetFreeTrialExpress,
  resolveExpressPackageAccess,
  getAllQuestionsAuthoritative,
  getSanitizedQuestionsAuthoritative,
  invalidateQuestionBankCache,
  createQuestionBankVersionPayload,
  getConfiguredDatabaseInfo,
  assertExpectedNamedDatabase,
  getAuthoritativeExam,
  getAuthoritativeQuestionMap,
  sanitizeQuestionForClient,
  isoToTimestamp,
  timestampToIso,
  isAlreadyExistsError,
  isPermissionOrCredentialError,
  getSafeDiagnosticError,
  migrateAllSubscriptionTimestampsAdmin,
  importMissingDataToFirestoreAdmin,
  getSubjectPracticeProgressSummaryExpress,
  getSubjectPracticeQueueExpress,
  recordSubjectPracticeAnswerExpress,
  restartSubjectPracticeCycleExpress,
  listFavouriteQuestionsExpress,
  addFavouriteQuestionExpress,
  removeFavouriteQuestionExpress,
  ExamSnapshotValidationError,
  loadExamSnapshotQuestionsExpress,
  loadExamSnapshotQuestionsAndKeysExpress,
  resolveOrProvisionStudentProfileExpress,
  updateStudentProfileExpress,
  getTrialModelTestsConfigExpress,
  saveTrialModelTestsConfigExpress,
  pruneExamFromTrialConfigExpress,
  getTrialModelTestStatusExpress,
  acquireTrialExamReservationExpress,
  markTrialExamReservationStatusExpress,
  releaseTrialExamReservationExpress,
  computeSyllabusProgressExpress,
  type MemoryMirror
} from './server/services/firestoreBackend.ts';
import { registerUnifiedAdminRoutes } from './server/routes/unifiedAdminRoutes.ts';
import { registerContentRoutes } from './server/routes/contentRoutes.ts';
import { registerWrittenAndVivaRoutes } from './server/routes/writtenAndVivaRoutes.ts';
import { isGeminiConfigured } from './server/services/geminiService.ts';

const __filename = fileURLToPath(import.meta.url);

export interface DecodedAuthUser {
  uid: string;
  email?: string;
  emailVerified?: boolean;
  signInProvider?: string;
  name?: string;
}

export interface AuthenticatedRequest extends Request {
  authUser?: DecodedAuthUser;
  session?: StudentSession;
}

export type TokenVerifier = (idToken: string) => Promise<DecodedAuthUser>;

class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function isOwnerUser(user?: {
  uid?: string;
  email?: string;
  emailVerified?: boolean;
  signInProvider?: string;
}): boolean {
  if (!user || !user.uid) return false;
  if (user.uid !== OWNER_ADMIN_UID) return false;
  if (typeof user.email !== 'string' || user.email.trim().toLowerCase() !== OWNER_ADMIN_EMAIL) {
    return false;
  }
  if (user.emailVerified !== true) return false;
  if (user.signInProvider !== 'google.com') return false;
  return true;
}

export function calculateSubscriptionExpiry(
  validityType: 'days' | 'exam_date',
  durationDays?: number,
  targetExamDate?: string
): string {
  if (validityType === 'days') {
    const days = durationDays || 90;
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
  }
  if (targetExamDate) {
    const d = new Date(targetExamDate);
    if (!isNaN(d.getTime())) {
      return d.toISOString();
    }
  }
  return new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
}

export function parseAllowedOrigins(raw?: string): Set<string> {
  const allowed = new Set<string>();
  const entries = (raw || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  for (const entry of entries) {
    try {
      const parsed = new URL(entry);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        allowed.add(parsed.origin.toLowerCase());
      }
    } catch {
      // Ignore malformed origin entries
    }
  }
  return allowed;
}

export function isOriginAllowed(
  origin?: string,
  options?: { isProduction?: boolean; allowedOriginEnv?: string }
): boolean {
  if (!origin) return true;

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }

  if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
    return false;
  }

  const normalizedOrigin = parsedOrigin.origin.toLowerCase();
  const isProd = options?.isProduction ?? (process.env.NODE_ENV === 'production');
  const allowedSet = parseAllowedOrigins(
    options?.allowedOriginEnv !== undefined ? options.allowedOriginEnv : process.env.ALLOWED_ORIGIN
  );

  if (allowedSet.has(normalizedOrigin)) {
    return true;
  }

  const host = parsedOrigin.hostname.toLowerCase();
  if (!isProd && (host === 'localhost' || host === '127.0.0.1')) {
    return true;
  }

  return false;
}

function sendRouteError(
  res: Response,
  context: string,
  err: unknown,
  defaultCode = 'DATABASE_ERROR',
  defaultMessage = 'Database operation failed.'
) {
  if (err instanceof ExamSnapshotValidationError) {
      return res.status(err.status).json({ error: err.code, message: err.message });
    }
    if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.code, message: err.message });
  }
  if (isAlreadyExistsError(err)) {
    return res.status(409).json({ error: 'ALREADY_EXISTS', message: 'Record already exists.' });
  }
  const safe = getSafeDiagnosticError(err);
  console.error(`[SanadPrep][${context}]`, safe.code ?? '', safe.message);
  return res.status(500).json({ error: defaultCode, message: defaultMessage });
}

export function createSanadPrepApp(options?: {
  tokenVerifier?: TokenVerifier;
  mirror?: MemoryMirror;
  disableFirestoreWrites?: boolean;
  firestoreDb?: Firestore;
  isProduction?: boolean;
  allowedOriginEnv?: string;
  questionBankCacheTtlMs?: number;
  rateLimitOverrides?: {
    windowMs?: number;
    globalMax?: number;
    routeMax?: Record<string, number>;
  };
}) {
  const mirror: MemoryMirror = options?.mirror || createMemoryMirror();
  const isProductionMode = options?.isProduction ?? (process.env.NODE_ENV === 'production');
  const db: Firestore = options?.firestoreDb || adminDb;
  const allowMemoryFallback = !isProductionMode;
  const dbInfo = getConfiguredDatabaseInfo(db);
  const dbValidation = assertExpectedNamedDatabase(db);

  const isFirestoreReady = () => {
    if (options?.disableFirestoreWrites) return false;
    if (options?.firestoreDb) return true;
    return persistenceState.mode === 'firestore';
  };

  const useFirestore = () => isFirestoreReady();

  async function recordAuditLog(entry: AuditLog): Promise<void> {
    if (useFirestore()) {
      await db.collection('auditLogs').doc(entry.id).set(entry);
    }
    if (!isProductionMode) {
      mirror.auditLogs.unshift(entry);
    }
  }

  const verifyIdToken: TokenVerifier =
    options?.tokenVerifier ||
    (async (idToken: string) => {
      const decoded = await adminAuth.verifyIdToken(idToken);
      const rawProvider = (decoded as { firebase?: { sign_in_provider?: unknown } }).firebase?.sign_in_provider;
      return {
        uid: decoded.uid,
        email: decoded.email,
        emailVerified: decoded.email_verified === true,
        signInProvider:
          typeof rawProvider === 'string' && rawProvider.trim() ? rawProvider.trim() : undefined,
        name: decoded.name || decoded.email?.split('@')[0] || 'Student'
      };
    });

  async function requireProductionDatabase(req: Request, res: Response, next: NextFunction) {
    if (req.path === '/health' || req.path === '/api/health') {
      return next();
    }
    if (isProductionMode && !useFirestore()) {
      if (!options?.firestoreDb && !options?.disableFirestoreWrites && dbValidation.valid) {
        await ensureProductionFirestoreReady(db);
      }
      if (!useFirestore()) {
        return res.status(503).json({
          error: 'FIRESTORE_UNAVAILABLE',
          message: 'Authoritative database unavailable in production.'
        });
      }
    }
    return next();
  }

  function createRateLimiter(bucketName: string, defaultMax: number, keyBy: 'ip' | 'uid' = 'uid') {
    const windowMs = options?.rateLimitOverrides?.windowMs ?? 60_000;
    const maxRequests =
      bucketName === 'global'
        ? (options?.rateLimitOverrides?.globalMax ?? defaultMax)
        : (options?.rateLimitOverrides?.routeMax?.[bucketName] ?? defaultMax);

    return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      if (bucketName === 'global' && (req.path === '/health' || req.path === '/api/health')) {
        return next();
      }
      try {
        const subject =
          keyBy === 'uid' && req.authUser?.uid
            ? `uid_${req.authUser.uid}`
            : `ip_${req.ip || req.socket.remoteAddress || 'unknown'}`;
        const result = await consumeRateLimit({
          key: `${bucketName}:${subject}`,
          windowMs,
          maxRequests,
          db,
          useFirestoreDb: useFirestore()
        });
        res.setHeader('X-RateLimit-Limit', String(result.limit));
        res.setHeader('X-RateLimit-Remaining', String(result.remaining));
        if (!result.allowed) {
          res.setHeader('Retry-After', String(result.retryAfterSeconds));
          return res.status(429).json({
            error: 'RATE_LIMITED',
            retryAfterSeconds: result.retryAfterSeconds,
            message: `অতিরিক্ত অনুরোধ পাঠানো হয়েছে। অনুগ্রহ করে ${result.retryAfterSeconds} সেকেন্ড পর আবার চেষ্টা করুন।`
          });
        }
        return next();
      } catch (err) {
        return sendRouteError(res, `rateLimit:${bucketName}`, err);
      }
    };
  }

  const globalRateLimiter = createRateLimiter('global', 120, 'ip');
  const practiceCheckRateLimiter = createRateLimiter('practice_check', 30, 'uid');
  const authSessionRateLimiter = createRateLimiter('auth_session', 15, 'uid');
  const paymentsCreateRateLimiter = createRateLimiter('payments_create', 10, 'uid');
  const examsStartRateLimiter = createRateLimiter('exams_start', 15, 'uid');
  const examsSubmitRateLimiter = createRateLimiter('exams_submit', 15, 'uid');

  async function requireFirebaseAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Authentication required. Please sign in.'
      });
    }

    const idToken = authHeader.substring(7).trim();
    if (!idToken) {
      return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Missing bearer token.' });
    }

    try {
      const decoded = await verifyIdToken(idToken);
      if (decoded.emailVerified !== true) {
        return res.status(403).json({
          error: 'EMAIL_NOT_VERIFIED',
          message: 'অ্যাকাউন্ট সক্রিয় করতে অনুগ্রহ করে আপনার ইমেইল ভেরিফাই করুন।'
        });
      }
      req.authUser = decoded;
      return next();
    } catch {
      return res.status(401).json({
        error: 'INVALID_TOKEN',
        message: 'Invalid or expired authentication token.'
      });
    }
  }

  function requireOwnerAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    if (!isOwnerUser(req.authUser)) {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: 'Access restricted to verified Owner Administrator only.'
      });
    }
    return next();
  }

  async function authenticateSession(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    const sessionTokenHeader = req.headers['x-session-id'];
    const token = typeof sessionTokenHeader === 'string' ? sessionTokenHeader.trim() : '';
    if (!token) {
      return res.status(401).json({
        error: 'SESSION_REQUIRED',
        message: 'সক্রিয় ডিভাইস সেশন পাওয়া যায়নি। অনুগ্রহ করে পুনরায় সাইন ইন করুন।'
      });
    }

    if (useFirestore()) {
      try {
        const uid = req.authUser?.uid;
        const [sessSnap, userSessSnap] = await Promise.all([
          db.collection('sessions').doc(token).get(),
          uid ? db.collection('userSessions').doc(uid).get() : Promise.resolve(null)
        ]);

        if (!sessSnap.exists) {
          return res.status(401).json({
            error: 'SESSION_REQUIRED',
            message: 'সেশনটি খুঁজে পাওয়া যায়নি বা মেয়াদ শেষ হয়েছে। অনুগ্রহ করে পুনরায় সাইন ইন করুন।'
          });
        }

        const session = sessSnap.data() as StudentSession;
        if (req.authUser && session.userId !== req.authUser.uid) {
          return res.status(403).json({
            error: 'SESSION_MISMATCH',
            message: 'Session does not match authenticated user.'
          });
        }

        const currentActiveId = userSessSnap?.exists
          ? (userSessSnap.data()?.activeSessionId as string | undefined)
          : undefined;

        if (session.status === 'revoked' || (currentActiveId && currentActiveId !== token)) {
          if (session.status !== 'revoked') {
            await db
              .collection('sessions')
              .doc(token)
              .update({ status: 'revoked', revokedReason: 'Logged in from another device/browser' });
          }
          return res.status(401).json({
            error: 'SESSION_REVOKED',
            message: 'একই অ্যাকাউন্ট অন্য ডিভাইস থেকে লগইন করা হয়েছে। আপনার পূর্ববর্তী সেশনটি বন্ধ করা হয়েছে।'
          });
        }

        const nowIso = new Date().toISOString();
        await db.collection('sessions').doc(token).update({ lastActiveAt: nowIso });
        req.session = { ...session, lastActiveAt: nowIso };
        return next();
      } catch (err) {
        return sendRouteError(
          res,
          'authenticateSession',
          err,
          'SESSION_CHECK_FAILED',
          'Failed to verify session state.'
        );
      }
    }

    if (!allowMemoryFallback) {
      return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE', message: 'Database unavailable.' });
    }

    const session = mirror.sessions[token];
    if (!session) {
      return res.status(401).json({
        error: 'SESSION_REQUIRED',
        message: 'সেশনটি খুঁজে পাওয়া যায়নি বা মেয়াদ শেষ হয়েছে। অনুগ্রহ করে পুনরায় সাইন ইন করুন।'
      });
    }
    if (req.authUser && session.userId !== req.authUser.uid) {
      return res.status(403).json({ error: 'SESSION_MISMATCH', message: 'Session does not match authenticated user.' });
    }
    if (session.status === 'revoked') {
      return res.status(401).json({
        error: 'SESSION_REVOKED',
        message: 'একই অ্যাকাউন্ট অন্য ডিভাইস থেকে লগইন করা হয়েছে। আপনার পূর্ববর্তী সেশনটি বন্ধ করা হয়েছে।'
      });
    }
    const currentActive = mirror.userActiveSessions[session.userId];
    if (currentActive && currentActive !== token) {
      session.status = 'revoked';
      session.revokedReason = 'Logged in from another device/browser';
      return res.status(401).json({
        error: 'SESSION_REVOKED',
        message: 'Multi-device account sharing protection: Session revoked.'
      });
    }
    session.lastActiveAt = new Date().toISOString();
    req.session = session;
    return next();
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const isAiStudioHost = /^ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9.-]+\.run\.app(?::\d+)?$/.test(hostHeader);
    const isApiOrHealth = req.path === '/health' || req.path.startsWith('/api');

    if (isApiOrHealth || (isProductionMode && !isAiStudioHost)) {
      res.setHeader('X-Frame-Options', 'DENY');
    } else {
      res.setHeader(
        'Content-Security-Policy',
        "frame-ancestors 'self' https://aistudio.google.com https://*.google.com https://*.googleusercontent.com https://*.usercontent.goog"
      );
    }
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (isProductionMode) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });
  app.use(['/api', '/health'], (req, res, next) => {
    const reqOrigin = req.headers.origin;
    const forwardedHost = String(req.headers['x-forwarded-host'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    let isSameAiStudioPreviewOrigin = false;
    if (reqOrigin && forwardedHost && /^ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9.-]+\.run\.app(?::\d+)?$/.test(forwardedHost)) {
      try {
        const parsed = new URL(reqOrigin);
        isSameAiStudioPreviewOrigin =
          parsed.protocol === 'https:' && parsed.host.toLowerCase() === forwardedHost;
      } catch {
        isSameAiStudioPreviewOrigin = false;
      }
    }

    return cors({
      origin: (origin, callback) => {
        if (
          isSameAiStudioPreviewOrigin ||
          isOriginAllowed(origin, {
            isProduction: isProductionMode,
            allowedOriginEnv: options?.allowedOriginEnv
          })
        ) {
          callback(null, true);
        } else {
          callback(new HttpError(403, 'CORS_ORIGIN_NOT_ALLOWED', 'Origin not allowed by CORS policy.'));
        }
      },
      methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Session-Id'],
      credentials: true
    })(req, res, next);
  });
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof HttpError && err.code === 'CORS_ORIGIN_NOT_ALLOWED') {
      return res.status(403).json({ error: err.code, message: err.message });
    }
    return next(err);
  });
  app.use(
    express.json({
      limit: '5mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBodyText?: string }).rawBodyText = buf.toString('utf8');
      }
    })
  );
  app.use(['/api/previous-questions', '/api/admin/previous-questions'], (_req, res) => {
    return res.status(404).json({
      error: 'NOT_FOUND',
      message: 'This endpoint has been permanently retired.'
    });
  });
  app.use('/api', requireProductionDatabase);
  app.use('/api', globalRateLimiter);

  // ---------------------------------------------------------
  // HEALTH & PUBLIC CONFIGURATION ENDPOINTS
  // ---------------------------------------------------------
  app.get(['/health', '/api/health'], async (_req, res) => {
    if (isProductionMode && !useFirestore() && !options?.firestoreDb && !options?.disableFirestoreWrites && dbValidation.valid) {
      await ensureProductionFirestoreReady(db);
    }
    const mode = useFirestore() ? 'firestore' : isProductionMode ? 'unavailable' : 'memory-fallback';
    const healthy = !isProductionMode || (mode === 'firestore' && dbValidation.valid);
    return res.status(healthy ? 200 : 503).json({
      status: healthy ? 'ok' : 'degraded',
      service: 'Sanad Prep BD Subscription & Examination Engine',
      persistenceMode: mode,
      environment: isProductionMode ? 'production' : 'development',
      projectId: dbInfo.projectId,
      databaseId: dbInfo.configuredDatabaseId,
      expectedDatabaseMatched: dbValidation.valid,
      questionBankCount: mirror.questions.length,
      examCount: mirror.exams.length,
      geminiConfigured: isGeminiConfigured(),
      serverTime: new Date().toISOString(),
      timezone: mirror.examDateConfig.timezone
    });
  });

  app.get('/api/packages', async (_req, res) => {
    try {
      const nowMs = Date.now();
      if (useFirestore()) {
        const [pkgSnap, configSnap] = await Promise.all([
          db.collection('packages').get(),
          db.collection('config').doc('examDate').get()
        ]);
        const examPassPrice = configSnap.exists ? (configSnap.data()?.examPassPrice as number | undefined) : undefined;
        const mergedMap = new Map<string, SubscriptionPackage>();
        for (const p of INITIAL_PACKAGES) {
          mergedMap.set(p.id, { ...p });
        }
        for (const d of pkgSnap.docs) {
          const p = { id: d.id, ...(d.data() as Omit<SubscriptionPackage, 'id'>) };
          const prev = mergedMap.get(p.id);
          mergedMap.set(p.id, prev ? { ...prev, ...p } : p);
        }
        return res.json({
          packages: sortAndFilterPublicPackages(Array.from(mergedMap.values()), examPassPrice, nowMs)
        });
      }

      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }
      return res.json({
        packages: sortAndFilterPublicPackages(mirror.packages, mirror.examDateConfig.examPassPrice, nowMs)
      });
    } catch (err) {
      return sendRouteError(res, 'GET /api/packages', err);
    }
  });

  app.post('/api/packages/validate-coupon', async (req, res) => {
    try {
      const { packageId, couponCode } = req.body || {};
      const cleanPkgId = typeof packageId === 'string' ? packageId.trim() : '';
      const cleanCoupon = typeof couponCode === 'string' ? couponCode.trim().toUpperCase() : '';
      if (!cleanPkgId) {
        return res.status(400).json({ error: 'INVALID_PACKAGE_ID', message: 'packageId is required.' });
      }
      const nowMs = Date.now();
      let pkg: SubscriptionPackage | undefined;
      let examPassPrice: number | undefined;

      if (useFirestore()) {
        const [pkgSnap, configSnap] = await Promise.all([
          db.collection('packages').doc(cleanPkgId).get(),
          db.collection('config').doc('examDate').get()
        ]);
        const baseline = INITIAL_PACKAGES.find(p => p.id === cleanPkgId);
        if (pkgSnap.exists) {
          pkg = { ...(baseline || {}), id: pkgSnap.id, ...(pkgSnap.data() as Omit<SubscriptionPackage, 'id'>) } as SubscriptionPackage;
        } else if (baseline) {
          pkg = { ...baseline };
        }
        examPassPrice = configSnap.exists ? (configSnap.data()?.examPassPrice as number | undefined) : undefined;
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        pkg = mirror.packages.find(p => p.id === cleanPkgId);
        examPassPrice = mirror.examDateConfig.examPassPrice;
      }

      if (!pkg || !pkg.isActive || pkg.isArchived) {
        return res.status(404).json({ error: 'PACKAGE_NOT_FOUND', message: 'Active subscription package not found.' });
      }

      const pricing = computeEffectivePackagePrice({
        pkg,
        examPassPrice,
        couponCode: cleanCoupon || undefined,
        nowMs
      });

      if (cleanCoupon && pricing.couponInvalid) {
        return res.status(400).json({
          error: 'INVALID_COUPON',
          message: 'প্রদত্ত কুপন কোডটি সঠিক নয় বা মেয়াদোত্তীর্ণ হয়েছে।',
          pricing
        });
      }

      return res.json({
        success: true,
        valid: pricing.couponApplied && !pricing.couponInvalid,
        packageId: pkg.id,
        originalPrice: pricing.originalPrice,
        discountAmount: pricing.discountAmount,
        finalPrice: pricing.finalPrice,
        pricing
      });
    } catch (err) {
      return sendRouteError(res, 'POST /api/packages/validate-coupon', err);
    }
  });

  app.get('/api/exam-config', async (_req, res) => {
    try {
      if (useFirestore()) {
        const snap = await db.collection('config').doc('examDate').get();
        const examDateConfig = snap.exists
          ? { ...mirror.examDateConfig, ...(snap.data() as Partial<ExamDateConfig>) }
          : mirror.examDateConfig;
        return res.json({ examDateConfig });
      }
      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }
      return res.json({ examDateConfig: mirror.examDateConfig });
    } catch (err) {
      return sendRouteError(res, 'GET /api/exam-config', err);
    }
  });

  app.get('/api/payment-settings', async (_req, res) => {
    try {
      if (useFirestore()) {
        const [paySnap, supSnap] = await Promise.all([
          db.collection('config').doc('paymentSettings').get(),
          db.collection('config').doc('supportSettings').get()
        ]);
        const paymentSettings: PaymentSettings = {
          ...mirror.paymentSettings,
          ...(paySnap.exists ? (paySnap.data() as Partial<PaymentSettings>) : {})
        };
        const supportSettings: SupportContactSettings = {
          ...mirror.supportSettings,
          ...(supSnap.exists ? (supSnap.data() as Partial<SupportContactSettings>) : {})
        };
        if (supSnap.exists) {
          paymentSettings.whatsappNumber = supportSettings.whatsappNumber;
          paymentSettings.whatsappMessage = supportSettings.whatsappMessage;
        }
        return res.json({ paymentSettings, supportSettings });
      }
      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }
      return res.json({
        paymentSettings: mirror.paymentSettings,
        supportSettings: mirror.supportSettings
      });
    } catch (err) {
      return sendRouteError(res, 'GET /api/payment-settings', err);
    }
  });

  app.get('/api/support-settings', async (_req, res) => {
    try {
      if (useFirestore()) {
        const supSnap = await db.collection('config').doc('supportSettings').get();
        const supportSettings: SupportContactSettings = {
          ...mirror.supportSettings,
          ...(supSnap.exists ? (supSnap.data() as Partial<SupportContactSettings>) : {})
        };
        return res.json({ supportSettings });
      }
      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }
      return res.json({ supportSettings: mirror.supportSettings });
    } catch (err) {
      return sendRouteError(res, 'GET /api/support-settings', err);
    }
  });

  app.get('/api/subjects', async (_req, res) => {
    try {
      if (useFirestore()) {
        const snap = await db.collection('subjects').get();
        const subjectList = snap.docs.map(d => ({
          id: d.id,
          ...(d.data() as Record<string, unknown>)
        }));
        return res.json({ subjects: subjectList.length > 0 ? subjectList : mirror.subjects });
      }
      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }
      return res.json({ subjects: mirror.subjects });
    } catch (err) {
      return sendRouteError(res, 'GET /api/subjects', err);
    }
  });

  app.get('/api/subjects/counts', async (_req, res) => {
    try {
      const list = await getSanitizedQuestionsAuthoritative(
        mirror,
        db,
        allowMemoryFallback,
        useFirestore(),
        { ttlMs: options?.questionBankCacheTtlMs }
      );
      const counts: Record<string, number> = {};
      for (const q of list) {
        if (q.subjectId) {
          counts[q.subjectId] = (counts[q.subjectId] || 0) + 1;
        }
      }
      return res.json({ counts, total: list.length });
    } catch (err) {
      return sendRouteError(res, 'GET /api/subjects/counts', err);
    }
  });

  app.get('/api/exams', async (_req, res) => {
    try {
      if (useFirestore()) {
        const snap = await db.collection('exams').get();
        const rawDocs = snap.docs.map(d => {
          const data = d.data() as Omit<Exam, 'id'>;
          return {
            id: d.id,
            ...data,
            isPaid: true,
            isActive:
              data.isActive !== undefined
                ? data.isActive
                : Boolean(data.published !== false && data.type !== 'full_mock'),
            scheduledDate: data.scheduledDate || undefined,
            liveDate: typeof data.liveDate === 'string' && data.liveDate ? data.liveDate : undefined,
            isDeleted: Boolean(data.isDeleted)
          } as Exam;
        });
        const mergedDocs = rawDocs.some(e => e.type === 'subject_test')
          ? mergeDefaultSubjectTimedExams(rawDocs, SUBJECT_PRACTICE_TESTS)
          : rawDocs;
        const rawList = mergedDocs
          .filter(e => !e.isDeleted && (e.type as string) !== 'free_demo')
          .map(e => ({ ...e, isPaid: true }));
        const examList =
          rawDocs.length === 0 && snap.empty
            ? INITIAL_EXAMS.filter(e => !e.isDeleted && (e.type as string) !== 'free_demo').map(e => ({
                ...e,
                isPaid: true
              }))
            : rawList;
        return res.json({ exams: examList });
      }
      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }
      const mirrorAll = mirror.exams;
      const mirrorMerged = mirrorAll.some(e => e.type === 'subject_test')
        ? mergeDefaultSubjectTimedExams(mirrorAll, SUBJECT_PRACTICE_TESTS)
        : mirrorAll;
      const mirrorList = mirrorMerged
        .filter(e => !e.isDeleted && (e.type as string) !== 'free_demo')
        .map(e => ({ ...e, isPaid: true }));
      return res.json({ exams: mirrorList });
    } catch (err) {
      return sendRouteError(res, 'GET /api/exams', err);
    }
  });

  app.get('/api/leaderboard', async (req, res) => {
    try {
      const examId = typeof req.query.examId === 'string' ? req.query.examId.trim() : undefined;
      let entries: LeaderboardEntry[];
      const examMap = new Map<string, Exam>();
      for (const s of [...INITIAL_EXAMS, ...SUBJECT_PRACTICE_TESTS]) {
        examMap.set(s.id, s);
      }

      if (useFirestore()) {
        const [snap, examSnap] = await Promise.all([
          (examId && examId !== 'all'
            ? db.collection('leaderboard').where('examId', '==', examId)
            : db.collection('leaderboard')
          ).get(),
          db.collection('exams').get().catch(() => null)
        ]);
        entries = snap.docs.map(d => d.data() as LeaderboardEntry);
        examSnap?.forEach(d => {
          const raw = d.data() as Exam;
          examMap.set(d.id, {
            ...raw,
            id: d.id,
            isActive: raw.isActive !== undefined ? Boolean(raw.isActive) : !raw.isPaid,
            isDeleted: Boolean(raw.isDeleted)
          });
        });
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        entries = [...mirror.leaderboard];
        if (examId && examId !== 'all') {
          entries = entries.filter(e => e.examId === examId);
        }
        for (const e of mirror.exams) {
          examMap.set(e.id, e);
        }
      }

      const isEligibleEntry = (entry: LeaderboardEntry): boolean => {
        const eId = String(entry.examId || '').trim();
        if (!eId) return false;
        const resolved = examMap.get(eId);
        if (resolved) {
          if (resolved.isDeleted) {
            return resolved.type === 'full_mock' && !isDemoFullMockExam(resolved);
          }
          return isLeaderboardEligibleExam(resolved);
        }
        if (/^(sub_test_|free_demo|custom_)/i.test(eId) || /demo/i.test(eId)) {
          return false;
        }
        return true;
      };

      const deduped = new Map<string, LeaderboardEntry>();
      for (const entry of entries) {
        if (!isEligibleEntry(entry)) continue;
        const key = `${entry.userId || entry.studentName}::${entry.examId}`;
        const prev = deduped.get(key);
        if (
          !prev ||
          entry.score > prev.score ||
          (entry.score === prev.score && entry.timeSpentSeconds < prev.timeSpentSeconds)
        ) {
          deduped.set(key, entry);
        }
      }

      const sorted = Array.from(deduped.values()).sort(
        (a, b) => b.score - a.score || a.timeSpentSeconds - b.timeSpentSeconds
      );
      const top50 = sorted
        .slice(0, 50)
        .map((e, i) => toPublicLeaderboardEntry(e as unknown as Record<string, unknown>, i + 1));
      return res.json({ leaderboard: top50 });
    } catch (err) {
      return sendRouteError(res, 'GET /api/leaderboard', err);
    }
  });

  registerUnifiedAdminRoutes({
    app,
    db,
    mirror,
    useFirestore,
    allowMemoryFallback,
    requireFirebaseAuth,
    requireOwnerAdmin,
    sendRouteError,
    questionBankCacheTtlMs: options?.questionBankCacheTtlMs
  });

  // ---------------------------------------------------------
  // SANITIZED QUESTIONS & PRACTICE VERIFICATION
  // (NEVER exposes correctOptionIndex or explanations pre-submission!)
  // ---------------------------------------------------------
  app.get('/api/questions', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId : undefined;
      const examId = typeof req.query.examId === 'string' ? req.query.examId : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
      const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
      const rawOffset = typeof req.query.offset === 'string' ? Number(req.query.offset) : 0;
      const uid = req.authUser!.uid;
      const isOwner = isOwnerUser(req.authUser);

      if (examId) {
        const targetExam = await getAuthoritativeExam(
          examId,
          mirror,
          db,
          allowMemoryFallback,
          useFirestore()
        );
        if (!targetExam || targetExam.isDeleted || (targetExam.type as string) === 'free_demo') {
          return res.status(404).json({ error: 'EXAM_NOT_FOUND', message: 'Exam not found.' });
        }
        if ((targetExam.isActive === false || targetExam.published === false) && !isOwner) {
          return res.status(403).json({
            error: 'EXAM_INACTIVE',
            message: 'এই পরীক্ষাটি এখনো অ্যাডমিন কর্তৃক চালু করা হয়নি।'
          });
        }
        if (!isOwner) {
          const [{ access, subCheck }, trialStatus] = await Promise.all([
            resolveExpressPackageAccess(
              uid,
              false,
              mirror,
              db,
              allowMemoryFallback,
              useFirestore()
            ),
            getTrialModelTestStatusExpress({
              uid,
              mirror,
              db,
              useFirestoreDb: useFirestore(),
              allowMemoryFallback
            })
          ]);
          const launchCheck = hasExamLaunchAccess(access, targetExam, trialStatus);
          if (!launchCheck.allowed) {
            if (launchCheck.reason === 'EXAM_INACTIVE') {
              return res.status(403).json({ error: 'EXAM_INACTIVE', message: 'এই পরীক্ষাটি এখনো অ্যাডমিন কর্তৃক চালু করা হয়নি।' });
            }
            if (launchCheck.reason === 'SUBJECT_LOCKED_IN_FREE_TOUR') {
              return res.status(403).json({
                error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
                message: getSubjectAccessDenialMessage(targetExam.subjectId, 'bn', access.accessLevel === 'free')
              });
            }
            if (launchCheck.reason === 'TRIAL_MODEL_TEST_LIMIT_REACHED') {
              return res.status(403).json({
                error: 'TRIAL_MODEL_TEST_LIMIT_REACHED',
                message: `ফ্রি অ্যাকাউন্টে সর্বোচ্চ ${trialStatus.maxAttempts}টি মডেল টেস্টে অংশগ্রহণের সীমা পূর্ণ হয়েছে। পরবর্তী মডেল টেস্ট আনলক করতে পেইড সাবস্ক্রিপশন গ্রহণ করুন।`
              });
            }
            return res.status(403).json({
              error: 'SUBSCRIPTION_REQUIRED',
              message: getPackageAccessDenialMessage('fullMock', 'bn', subCheck.active)
            });
          }
        }

        const isSnapshotExam =
          targetExam.questionSource === 'previous_year_snapshot' ||
          targetExam.questionSource === 'unified_snapshot';
        let list: Question[];
        if (isSnapshotExam) {
          list = await loadExamSnapshotQuestionsExpress({
            examId: targetExam.id,
            expectedQuestionIds: targetExam.questionIds || [],
            mirror,
            db,
            useFirestoreDb: useFirestore(),
            allowMemoryFallback
          });
          if (subjectId) list = list.filter(q => q.subjectId === subjectId);
          if (search) {
            list = list.filter(
              q =>
                q.questionBn.toLowerCase().includes(search) ||
                (q.questionEn || '').toLowerCase().includes(search) ||
                (q.legalReference || '').toLowerCase().includes(search)
            );
          }
        } else {
          list = await getSanitizedQuestionsAuthoritative(
            mirror,
            db,
            allowMemoryFallback,
            useFirestore(),
            { ttlMs: options?.questionBankCacheTtlMs }
          );
          if (subjectId) list = list.filter(q => q.subjectId === subjectId);
          if (search) {
            list = list.filter(
              q =>
                q.questionBn.toLowerCase().includes(search) ||
                (q.questionEn || '').toLowerCase().includes(search) ||
                (q.legalReference || '').toLowerCase().includes(search)
            );
          }
          list = getQuestionsForExam(targetExam, list);
        }
        const sanitized = list.map(sanitizeQuestionForClient);
        const total = sanitized.length;
        if (rawLimit !== undefined && Number.isFinite(rawLimit) && rawLimit > 0) {
          const safeLimit = Math.min(500, Math.floor(rawLimit));
          const safeOffset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
          const sliced = sanitized.slice(safeOffset, safeOffset + safeLimit);
          return res.json({
            questions: sliced,
            total,
            limit: safeLimit,
            offset: safeOffset,
            hasMore: safeOffset + sliced.length < total
          });
        }
        return res.json({ questions: sanitized, total });
      }

      let trialAllowedList: string[] | null = null;
      if (!isOwner) {
        const { access, subCheck } = await resolveExpressPackageAccess(
          uid,
          false,
          mirror,
          db,
          allowMemoryFallback,
          useFirestore()
        );
        if (!hasPackageCapability(access, 'questionBank')) {
          return res.status(403).json({
            error: 'SUBSCRIPTION_REQUIRED',
            message: getPackageAccessDenialMessage('questionBank', 'bn', subCheck.active)
          });
        }
        if (access.accessLevel === 'free') {
          if (subjectId && !isSubjectAccessible(access, subjectId)) {
            return res.status(403).json({
              error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
              message: getSubjectAccessDenialMessage(subjectId, 'bn', true)
            });
          }
          if (!subjectId) {
            trialAllowedList = [...FREE_ACCESS_ALLOWED_SUBJECT_IDS];
          }
        }
      }

      // Uses version-checked TTL cache and reads ONLY /questions (never /questionKeys)
      let list: Question[] = await getSanitizedQuestionsAuthoritative(
        mirror,
        db,
        allowMemoryFallback,
        useFirestore(),
        { ttlMs: options?.questionBankCacheTtlMs }
      );
      list = [...list].sort((a, b) => a.id.localeCompare(b.id));
      if (trialAllowedList) {
        const allowedSet = new Set(trialAllowedList);
        list = list.filter(q => allowedSet.has(q.subjectId));
      }
      if (subjectId) {
        list = list.filter(q => q.subjectId === subjectId);
      }
      if (search) {
        list = list.filter(
          q =>
            q.questionBn.toLowerCase().includes(search) ||
            (q.questionEn || '').toLowerCase().includes(search) ||
            (q.legalReference || '').toLowerCase().includes(search)
        );
      }

      const sanitized = list.map(sanitizeQuestionForClient);
      const total = sanitized.length;

      if (rawLimit !== undefined && Number.isFinite(rawLimit) && rawLimit > 0) {
        const safeLimit = Math.min(500, Math.floor(rawLimit));
        const safeOffset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
        const sliced = sanitized.slice(safeOffset, safeOffset + safeLimit);
        return res.json({
          questions: sliced,
          total,
          limit: safeLimit,
          offset: safeOffset,
          hasMore: safeOffset + sliced.length < total
        });
      }

      return res.json({ questions: sanitized, total });
    } catch (err) {
      return sendRouteError(res, 'GET /api/questions', err);
    }
  });

  app.get('/api/practice/questions', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.authUser!.uid;
      const isOwner = isOwnerUser(req.authUser);
      const { access, subCheck } = await resolveExpressPackageAccess(
        uid,
        isOwner,
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      const hasSubjectPractice = hasPackageCapability(access, 'subjectPractice');
      if (!hasSubjectPractice) {
        return res.status(403).json({
          error: 'SUBSCRIPTION_REQUIRED',
          message: getPackageAccessDenialMessage('subjectPractice', 'bn', subCheck.active)
        });
      }

      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId.trim() : undefined;
      if (access.accessLevel === 'free') {
        if (subjectId && !isSubjectAccessible(access, subjectId)) {
          return res.status(403).json({
            error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
            message: getSubjectAccessDenialMessage(subjectId, 'bn', true)
          });
        }
      }
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
      const rawDifficulty = typeof req.query.difficulty === 'string' ? req.query.difficulty.trim() : undefined;
      const requestedLimit =
        typeof req.query.limit === 'string' && Number.isFinite(Number(req.query.limit))
          ? Math.min(200, Math.max(1, Math.floor(Number(req.query.limit))))
          : 25;
      const safeOffset =
        typeof req.query.offset === 'string' && Number.isFinite(Number(req.query.offset))
          ? Math.max(0, Math.floor(Number(req.query.offset)))
          : 0;

      let list = (
        await getSanitizedQuestionsAuthoritative(
          mirror,
          db,
          allowMemoryFallback,
          useFirestore(),
          { ttlMs: options?.questionBankCacheTtlMs }
        )
      ).sort((a, b) => a.id.localeCompare(b.id));

      if (access.accessLevel === 'free' && !subjectId) {
        const allowedSet = new Set<string>(FREE_ACCESS_ALLOWED_SUBJECT_IDS);
        list = list.filter(q => allowedSet.has(q.subjectId));
      }
      if (subjectId) list = list.filter(q => q.subjectId === subjectId);
      if (rawDifficulty && (rawDifficulty === 'easy' || rawDifficulty === 'medium' || rawDifficulty === 'hard')) {
        list = list.filter(q => q.difficulty === rawDifficulty);
      }
      if (search) {
        list = list.filter(
          q =>
            q.questionBn.toLowerCase().includes(search) ||
            (q.questionEn || '').toLowerCase().includes(search) ||
            (q.legalReference || '').toLowerCase().includes(search)
        );
      }

      const sanitized = list.map(sanitizeQuestionForClient);
      const sliced = sanitized.slice(safeOffset, safeOffset + requestedLimit);
      return res.json({
        questions: sliced,
        total: sanitized.length,
        limit: requestedLimit,
        offset: safeOffset,
        hasMore: safeOffset + sliced.length < sanitized.length,
        subscriptionActive: hasSubjectPractice,
        demoOnlyApplied: false
      });
    } catch (err) {
      return sendRouteError(res, 'GET /api/practice/questions', err);
    }
  });

  app.get('/api/practice/progress', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const summary = await getSubjectPracticeProgressSummaryExpress({
        uid: req.authUser!.uid,
        mirror,
        db,
        allowMemoryFallback,
        useFirestoreDb: useFirestore(),
        ttlMs: options?.questionBankCacheTtlMs
      });
      return res.json(summary);
    } catch (err) {
      return sendRouteError(res, 'GET /api/practice/progress', err);
    }
  });

  app.get('/api/practice/queue', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.authUser!.uid;
      const isOwner = isOwnerUser(req.authUser);
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId.trim() : '';
      const validSubjectIds = new Set(INITIAL_SUBJECTS.map(s => s.id));
      if (!subjectId || !validSubjectIds.has(subjectId)) {
        return res.status(400).json({ error: 'INVALID_SUBJECT_ID', message: 'Valid subjectId is required.' });
      }
      const { access, subCheck } = await resolveExpressPackageAccess(
        uid,
        isOwner,
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      if (!hasPackageCapability(access, 'subjectPractice')) {
        return res.status(403).json({
          error: 'SUBSCRIPTION_REQUIRED',
          message: getPackageAccessDenialMessage('subjectPractice', 'bn', subCheck.active)
        });
      }
      if (!isSubjectAccessible(access, subjectId)) {
        return res.status(403).json({
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(subjectId, 'bn', access.accessLevel === 'free')
        });
      }
      const requestedLimit =
        typeof req.query.limit === 'string' && Number.isFinite(Number(req.query.limit))
          ? Math.min(10000, Math.max(1, Math.floor(Number(req.query.limit))))
          : undefined;
      const queue = await getSubjectPracticeQueueExpress({
        uid,
        subjectId,
        limit: requestedLimit,
        mirror,
        db,
        allowMemoryFallback,
        useFirestoreDb: useFirestore(),
        ttlMs: options?.questionBankCacheTtlMs
      });
      return res.json(queue);
    } catch (err) {
      return sendRouteError(res, 'GET /api/practice/queue', err);
    }
  });

  app.post('/api/practice/restart', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.authUser!.uid;
      const isOwner = isOwnerUser(req.authUser);
      const subjectId = typeof req.body?.subjectId === 'string' ? req.body.subjectId.trim() : '';
      const validSubjectIds = new Set(INITIAL_SUBJECTS.map(s => s.id));
      if (!subjectId || !validSubjectIds.has(subjectId)) {
        return res.status(400).json({ error: 'INVALID_SUBJECT_ID', message: 'Valid subjectId is required.' });
      }
      const { access, subCheck } = await resolveExpressPackageAccess(
        uid,
        isOwner,
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      if (!hasPackageCapability(access, 'subjectPractice')) {
        return res.status(403).json({
          error: 'SUBSCRIPTION_REQUIRED',
          message: getPackageAccessDenialMessage('subjectPractice', 'bn', subCheck.active)
        });
      }
      if (!isSubjectAccessible(access, subjectId)) {
        return res.status(403).json({
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(subjectId, 'bn', access.accessLevel === 'free')
        });
      }
      const restarted = await restartSubjectPracticeCycleExpress({
        uid,
        subjectId,
        nowIso: new Date().toISOString(),
        mirror,
        db,
        useFirestoreDb: useFirestore()
      });
      const queue = await getSubjectPracticeQueueExpress({
        uid,
        subjectId,
        mirror,
        db,
        allowMemoryFallback,
        useFirestoreDb: useFirestore(),
        ttlMs: options?.questionBankCacheTtlMs
      });
      return res.json({
        success: true,
        ...queue,
        cycleNumber: restarted.cycleNumber
      });
    } catch (err) {
      return sendRouteError(res, 'POST /api/practice/restart', err);
    }
  });

  app.post('/api/practice/check', requireFirebaseAuth, practiceCheckRateLimiter, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.authUser!.uid;
      const isOwner = isOwnerUser(req.authUser);
      const { questionId, selectedOption } = req.body || {};
      const cleanQuestionId = typeof questionId === 'string' ? questionId.trim() : '';

      if (
        !cleanQuestionId ||
        cleanQuestionId.length > 128 ||
        typeof selectedOption !== 'number' ||
        !Number.isInteger(selectedOption) ||
        selectedOption < 0 ||
        selectedOption > 3
      ) {
        return res.status(400).json({
          error: 'INVALID_REQUEST',
          message: 'Valid questionId and integer selectedOption (0-3) are required.'
        });
      }

      const qMap = await getAuthoritativeQuestionMap(
        [cleanQuestionId],
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      const q = qMap.get(cleanQuestionId);
      if (!q || q.status === 'draft' || q.status === 'reviewed') {
        return res.status(404).json({ error: 'QUESTION_NOT_FOUND', message: 'Question not found.' });
      }

      const { access, subCheck } = await resolveExpressPackageAccess(
        uid,
        isOwner,
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      if (!hasPackageCapability(access, 'subjectPractice')) {
        return res.status(403).json({
          error: 'SUBSCRIPTION_REQUIRED',
          message: getPackageAccessDenialMessage('subjectPractice', 'bn', subCheck.active)
        });
      }
      if (!isSubjectAccessible(access, q.subjectId)) {
        return res.status(403).json({
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(q.subjectId, 'bn', access.accessLevel === 'free')
        });
      }

      const isCorrect = selectedOption === q.correctOptionIndex;
      const subjectProgress = await recordSubjectPracticeAnswerExpress({
        uid,
        subjectId: q.subjectId,
        questionId: q.id,
        selectedOption,
        isCorrect,
        nowIso: new Date().toISOString(),
        mirror,
        db,
        allowMemoryFallback,
        useFirestoreDb: useFirestore(),
        ttlMs: options?.questionBankCacheTtlMs
      });

      return res.json({
        success: true,
        questionId: q.id,
        subjectId: q.subjectId,
        isCorrect,
        correctOptionIndex: q.correctOptionIndex,
        explanationBn: q.explanationBn || '',
        explanationEn: q.explanationEn || '',
        legalReference: q.legalReference || '',
        ...(subjectProgress ? { subjectProgress } : {})
      });
    } catch (err) {
      return sendRouteError(res, 'POST /api/practice/check', err);
    }
  });

  app.get('/api/favourites', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.authUser!.uid;
      const isOwner = isOwnerUser(req.authUser);
      const { access, subCheck } = await resolveExpressPackageAccess(
        uid,
        isOwner,
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      if (!hasPackageCapability(access, 'favourites')) {
        return res.status(403).json({
          error: 'SUBSCRIPTION_REQUIRED',
          message: getPackageAccessDenialMessage('favourites', 'bn', subCheck.active)
        });
      }
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId.trim() : undefined;
      if (subjectId && subjectId !== 'all' && !isSubjectAccessible(access, subjectId)) {
        return res.status(403).json({
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(subjectId, 'bn', access.accessLevel === 'free')
        });
      }
      const rawFavourites = await listFavouriteQuestionsExpress({
        uid,
        subjectId,
        mirror,
        db,
        allowMemoryFallback,
        useFirestoreDb: useFirestore(),
        ttlMs: options?.questionBankCacheTtlMs
      });
      const favourites = access.accessLevel === 'free'
        ? rawFavourites.filter(item => isSubjectAccessible(access, item.subjectId))
        : rawFavourites;
      return res.json({ favourites, total: favourites.length });
    } catch (err) {
      return sendRouteError(res, 'GET /api/favourites', err);
    }
  });

  app.post('/api/favourites', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.authUser!.uid;
      const isOwner = isOwnerUser(req.authUser);
      const { access, subCheck } = await resolveExpressPackageAccess(
        uid,
        isOwner,
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      if (!hasPackageCapability(access, 'favourites')) {
        return res.status(403).json({
          error: 'SUBSCRIPTION_REQUIRED',
          message: getPackageAccessDenialMessage('favourites', 'bn', subCheck.active)
        });
      }
      const questionId = typeof req.body?.questionId === 'string' ? req.body.questionId.trim() : '';
      if (!questionId || questionId.length > 128) {
        return res.status(400).json({ error: 'INVALID_REQUEST', message: 'Valid questionId is required.' });
      }
      const qMap = await getAuthoritativeQuestionMap(
        [questionId],
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      let resolvedId = '';
      let resolvedSubjectId = '';
      let resolvedStatus: string = 'published';
      let resolvedBankType: 'general' | 'previous_year' | 'snapshot' = 'general';
      let resolvedExamYear: number | undefined;

      const genQ = qMap.get(questionId);
      if (genQ) {
        resolvedId = genQ.id;
        resolvedSubjectId = genQ.subjectId;
        resolvedStatus = genQ.status || 'published';
        resolvedBankType = 'general';
      } else if (useFirestore()) {
        const pyqDoc = await db.collection('previousYearQuestions').doc(questionId).get();
        if (pyqDoc.exists) {
          const d = pyqDoc.data() as Record<string, unknown>;
          resolvedId = pyqDoc.id;
          resolvedSubjectId = String(d.subjectId || '');
          resolvedStatus = String(d.status || 'published');
          resolvedBankType = 'previous_year';
          if (typeof d.examYear === 'number') resolvedExamYear = d.examYear;
        } else {
          const snapDocs = await db
            .collection('examQuestionSnapshots')
            .where('questionId', '==', questionId)
            .limit(1)
            .get();
          if (!snapDocs.empty) {
            const s = snapDocs.docs[0].data() as Record<string, unknown>;
            resolvedId = questionId;
            resolvedSubjectId = String(s.subjectId || '');
            resolvedStatus = 'published';
            resolvedBankType = s.examYear ? 'previous_year' : 'snapshot';
            if (typeof s.examYear === 'number') resolvedExamYear = s.examYear;
          }
        }
      } else {
        const pyq = (mirror.previousYearQuestions || []).find(item => item.id === questionId);
        if (pyq) {
          resolvedId = pyq.id;
          resolvedSubjectId = pyq.subjectId;
          resolvedStatus = pyq.status || 'published';
          resolvedBankType = 'previous_year';
          resolvedExamYear = pyq.examYear;
        }
      }

      if (!resolvedId || resolvedStatus === 'draft' || resolvedStatus === 'reviewed') {
        return res.status(404).json({ error: 'QUESTION_NOT_FOUND', message: 'Question not found.' });
      }
      if (resolvedSubjectId && !isSubjectAccessible(access, resolvedSubjectId)) {
        return res.status(403).json({
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(resolvedSubjectId, 'bn', access.accessLevel === 'free')
        });
      }
      const nowIso = new Date().toISOString();
      await addFavouriteQuestionExpress({
        uid,
        questionId: resolvedId,
        subjectId: resolvedSubjectId,
        nowIso,
        mirror,
        db,
        useFirestoreDb: useFirestore()
      });
      return res.json({
        success: true,
        questionId: resolvedId,
        subjectId: resolvedSubjectId,
        bankType: resolvedBankType,
        ...(resolvedExamYear ? { examYear: resolvedExamYear } : {}),
        favouritedAt: nowIso
      });
    } catch (err) {
      return sendRouteError(res, 'POST /api/favourites', err);
    }
  });

  app.delete('/api/favourites/:questionId', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.authUser!.uid;
      const isOwner = isOwnerUser(req.authUser);
      const { access, subCheck } = await resolveExpressPackageAccess(
        uid,
        isOwner,
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      if (!hasPackageCapability(access, 'favourites')) {
        return res.status(403).json({
          error: 'SUBSCRIPTION_REQUIRED',
          message: getPackageAccessDenialMessage('favourites', 'bn', subCheck.active)
        });
      }
      const questionId = decodeURIComponent(String(req.params.questionId || '')).trim();
      if (!questionId || questionId.length > 128) {
        return res.status(400).json({ error: 'INVALID_REQUEST', message: 'Valid questionId is required.' });
      }
      const removed = await removeFavouriteQuestionExpress({
        uid,
        questionId,
        mirror,
        db,
        useFirestoreDb: useFirestore()
      });
      return res.json({ success: true, questionId, removed });
    } catch (err) {
      return sendRouteError(res, 'DELETE /api/favourites/:questionId', err);
    }
  });

  // ---------------------------------------------------------
  // SESSION & SUBSCRIPTION STATUS (Persistent across Cloud Run instances)
  // ---------------------------------------------------------
  app.post('/api/auth/session', requireFirebaseAuth, authSessionRateLimiter, async (req: AuthenticatedRequest, res) => {
    try {
      const userId = req.authUser!.uid;
      const userEmail = req.authUser!.email || '';
      const userName = String(req.body?.userName || req.authUser!.name || 'Student').slice(0, 100);
      const deviceInfo = String(req.body?.deviceInfo || req.headers['user-agent'] || 'Web Browser').slice(0, 160);

      const nowIso = new Date().toISOString();
      const sessionId = `sess_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      const newSession: StudentSession = {
        sessionId,
        userId,
        userEmail,
        userName,
        deviceInfo,
        createdAt: nowIso,
        lastActiveAt: nowIso,
        status: 'active'
      };

      if (useFirestore()) {
        await db.runTransaction(async (tx) => {
          const userSessRef = db.collection('userSessions').doc(userId);
          const userSessSnap = await tx.get(userSessRef);
          const prevSessionId = userSessSnap.exists
            ? (userSessSnap.data()?.activeSessionId as string | undefined)
            : undefined;

          let prevSnapExists = false;
          const prevSessRef = prevSessionId ? db.collection('sessions').doc(prevSessionId) : null;
          if (prevSessRef) {
            const prevSnap = await tx.get(prevSessRef);
            prevSnapExists = prevSnap.exists;
          }

          if (prevSessRef && prevSnapExists) {
            tx.update(prevSessRef, {
              status: 'revoked',
              revokedReason: 'Logged in from another device or tab (Single active session enforcement)'
            });
            const auditRef = db.collection('auditLogs').doc(`log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`);
            tx.set(auditRef, {
              id: auditRef.id,
              userId,
              userName,
              action: 'SESSION_REVOKED_CONCURRENT',
              details: `Previous session ${prevSessionId!.substring(0, 8)}... revoked due to new login.`,
              timestamp: nowIso
            });
          }

          tx.set(db.collection('sessions').doc(sessionId), newSession);
          tx.set(userSessRef, { activeSessionId: sessionId, updatedAt: nowIso });
        });
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        const previousSessionId = mirror.userActiveSessions[userId];
        if (previousSessionId && mirror.sessions[previousSessionId]) {
          mirror.sessions[previousSessionId].status = 'revoked';
          mirror.sessions[previousSessionId].revokedReason =
            'Logged in from another device or tab (Single active session enforcement)';
          mirror.auditLogs.unshift({
            id: `log_${Date.now()}`,
            userId,
            userName,
            action: 'SESSION_REVOKED_CONCURRENT',
            details: `Previous session ${previousSessionId.substring(0, 8)}... revoked due to new login.`,
            timestamp: nowIso
          });
        }
        mirror.sessions[sessionId] = newSession;
        mirror.userActiveSessions[userId] = sessionId;
      }

      const [subStatus, complimentaryAccess, freeTrial, profileRecord, trialModelTestStatus] = await Promise.all([
        checkUserHasActiveSubscription(
          userId,
          mirror,
          db,
          allowMemoryFallback,
          useFirestore()
        ),
        getComplimentaryAccessForUserExpress({
          uid: userId,
          mirror,
          db,
          allowMemoryFallback,
          useFirestoreDb: useFirestore()
        }),
        provisionOrGetFreeTrialExpress({
          uid: userId,
          email: userEmail,
          isOwner: isOwnerUser(req.authUser),
          isNewRegistration: req.body?.isNewRegistration === true,
          mirror,
          db,
          allowMemoryFallback,
          useFirestoreDb: useFirestore()
        }),
        resolveOrProvisionStudentProfileExpress({
          uid: userId,
          email: userEmail,
          name: userName,
          registeredAt: nowIso,
          mirror,
          db,
          useFirestoreDb: useFirestore(),
          allowMemoryFallback
        }),
        getTrialModelTestStatusExpress({
          uid: userId,
          mirror,
          db,
          useFirestoreDb: useFirestore(),
          allowMemoryFallback
        })
      ]);
      return res.json({
        success: true,
        sessionId,
        session: newSession,
        activeSubscription: subStatus.activeSubscription,
        complimentaryAccess,
        freeTrial,
        studentId: profileRecord.studentId,
        profile: profileRecord,
        trialModelTestStatus
      });
    } catch (err) {
      return sendRouteError(res, 'POST /api/auth/session', err, 'SESSION_CREATE_FAILED', 'Failed to establish session.');
    }
  });

  app.get('/api/auth/session/status', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.authUser!.uid;
      const [subStatus, complimentaryAccess, freeTrial, profileRecord, trialModelTestStatus] = await Promise.all([
        checkUserHasActiveSubscription(
          uid,
          mirror,
          db,
          allowMemoryFallback,
          useFirestore()
        ),
        getComplimentaryAccessForUserExpress({
          uid,
          mirror,
          db,
          allowMemoryFallback,
          useFirestoreDb: useFirestore()
        }),
        getFreeTrialStatusExpress({
          uid,
          isOwner: isOwnerUser(req.authUser),
          mirror,
          db,
          allowMemoryFallback,
          useFirestoreDb: useFirestore()
        }),
        resolveOrProvisionStudentProfileExpress({
          uid,
          email: req.authUser!.email || '',
          name: req.authUser!.name || '',
          mirror,
          db,
          useFirestoreDb: useFirestore(),
          allowMemoryFallback
        }),
        getTrialModelTestStatusExpress({
          uid,
          mirror,
          db,
          useFirestoreDb: useFirestore(),
          allowMemoryFallback
        })
      ]);
      return res.json({
        active: true,
        session: req.session || null,
        activeSubscription: subStatus.activeSubscription,
        complimentaryAccess,
        freeTrial,
        studentId: profileRecord.studentId,
        profile: profileRecord,
        trialModelTestStatus
      });
    } catch (err) {
      return sendRouteError(res, 'GET /api/auth/session/status', err);
    }
  });

  app.post('/api/auth/logout', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.authUser!.uid;
      const tokenHeader = req.headers['x-session-id'];
      const sessionId = typeof tokenHeader === 'string' ? tokenHeader.trim() : req.session?.sessionId;
      const nowIso = new Date().toISOString();

      if (useFirestore()) {
        if (sessionId) {
          await db.runTransaction(async (tx) => {
            const sessRef = db.collection('sessions').doc(sessionId);
            const userSessRef = db.collection('userSessions').doc(uid);
            const [sessSnap, userSessSnap] = await Promise.all([tx.get(sessRef), tx.get(userSessRef)]);
            if (sessSnap.exists) {
              tx.update(sessRef, {
                status: 'revoked',
                revokedReason: 'Logged out by user',
                lastActiveAt: nowIso
              });
            }
            if (userSessSnap.exists && userSessSnap.data()?.activeSessionId === sessionId) {
              tx.delete(userSessRef);
            }
          });
        }
        return res.json({ success: true });
      }

      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }

      if (sessionId && mirror.sessions[sessionId]) {
        mirror.sessions[sessionId].status = 'revoked';
        mirror.sessions[sessionId].revokedReason = 'Logged out by user';
        mirror.sessions[sessionId].lastActiveAt = nowIso;
      }
      if (sessionId && mirror.userActiveSessions[uid] === sessionId) {
        delete mirror.userActiveSessions[uid];
      }
      return res.json({ success: true });
    } catch (err) {
      return sendRouteError(res, 'POST /api/auth/logout', err, 'LOGOUT_FAILED', 'Failed to revoke session.');
    }
  });

  // ---------------------------------------------------------
  // PAYMENT SUBMISSION (Priority 1 Hardened + Authoritative Firestore Pricing)
  // ---------------------------------------------------------
  app.post('/api/payments/create', requireFirebaseAuth, paymentsCreateRateLimiter, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.authUser!.uid;
      const { method, senderNumber, transactionId, packageId, studentPhone, studentName, couponCode } = req.body || {};
      const cleanSenderNumber = typeof senderNumber === 'string' ? senderNumber.trim() : '';
      const cleanCouponCode = typeof couponCode === 'string' ? couponCode.trim().toUpperCase() : '';

      if (!method || !cleanSenderNumber || !transactionId || !packageId) {
        return res.status(400).json({
          error: 'MISSING_FIELDS',
          message: 'অনুগ্রহ করে সকল আবশ্যিক পেমেন্ট তথ্য প্রদান করুন। (Missing required payment fields)'
        });
      }

      if (!['bKash', 'Nagad', 'Rocket'].includes(String(method))) {
        return res.status(400).json({
          error: 'INVALID_METHOD',
          message: 'অবৈধ পেমেন্ট মাধ্যম। bKash বা Nagad ব্যবহার করুন।'
        });
      }

      if (cleanSenderNumber.length < 6 || cleanSenderNumber.length > 20) {
        return res.status(400).json({
          error: 'INVALID_SENDER_NUMBER',
          message: 'সঠিক প্রেরকের মোবাইল নম্বর প্রদান করুন।'
        });
      }

      const cleanTrxId = String(transactionId)
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');

      if (cleanTrxId.length < 4 || cleanTrxId.length > 64) {
        return res.status(400).json({
          error: 'INVALID_TRX_ID',
          message: 'সঠিক ট্রানজাকশন আইডি (TrxID) প্রদান করুন (৪–৬৪ অক্ষর)।'
        });
      }

      const docId = `trx_${cleanTrxId}`;
      const nowMs = Date.now();

      let pkg: SubscriptionPackage | undefined;
      let examPassPriceOpt: number | undefined;

      if (useFirestore()) {
        const [pkgSnap, configSnap, dupQuerySnap, dupSubSnap] = await Promise.all([
          db.collection('packages').doc(String(packageId)).get(),
          db.collection('config').doc('examDate').get(),
          db.collection('paymentRequests').where('transactionId', '==', cleanTrxId).limit(1).get(),
          db.collection('subscriptions').where('transactionId', '==', cleanTrxId).limit(1).get()
        ]);

        if (!pkgSnap.exists) {
          return res.status(404).json({
            error: 'PACKAGE_NOT_FOUND',
            message: 'নির্বাচিত সাবস্ক্রিপশন প্যাকেজটি ডাটাবেজে পাওয়া যায়নি।'
          });
        }
        const pkgData = pkgSnap.data() as Omit<SubscriptionPackage, 'id'>;
        if (!pkgData.isActive || pkgData.isArchived) {
          return res.status(404).json({
            error: 'PACKAGE_NOT_FOUND',
            message: 'নির্বাচিত সাবস্ক্রিপশন প্যাকেজটি বর্তমানে নিষ্ক্রিয় রয়েছে।'
          });
        }
        pkg = { id: pkgSnap.id, ...pkgData };

        const examPassConfigPrice = configSnap.exists
          ? Number(configSnap.data()?.examPassPrice)
          : NaN;
        if (!isNaN(examPassConfigPrice) && examPassConfigPrice > 0) {
          examPassPriceOpt = examPassConfigPrice;
        }

        if (!dupQuerySnap.empty) {
          const existingDoc = dupQuerySnap.docs[0].data() as PaymentRequest;
          return res.status(409).json({
            error: 'DUPLICATE_TRX_ID',
            message:
              existingDoc.status === 'rejected'
                ? 'এই ট্রানজাকশন আইডিটি (TrxID) পূর্বে বাতিল করা হয়েছে এবং পুনরায় জমা দেওয়া যাবে না।'
                : 'এই ট্রানজাকশন আইডিটি (TrxID) ইতিপূর্বে ব্যবহার করা হয়েছে। একই TrxID পুনরায় গ্রহণযোগ্য নয়।'
          });
        }
        if (!dupSubSnap.empty) {
          return res.status(409).json({
            error: 'DUPLICATE_TRX_ID',
            message: 'এই ট্রানজাকশন আইডিটি (TrxID) ইতিপূর্বে একটি সাবস্ক্রিপশনে ব্যবহৃত হয়েছে।'
          });
        }
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        pkg = mirror.packages.find(p => p.id === packageId && p.isActive && !p.isArchived);
        if (!pkg) {
          return res.status(404).json({
            error: 'PACKAGE_NOT_FOUND',
            message: 'নির্বাচিত সাবস্ক্রিপশন প্যাকেজটি পাওয়া যায়নি বা নিষ্ক্রিয় রয়েছে।'
          });
        }
        examPassPriceOpt = mirror.examDateConfig.examPassPrice;

        const existingLocal = mirror.paymentRequests.find(
          p => p.id === docId || p.transactionId === cleanTrxId
        );
        if (existingLocal) {
          return res.status(409).json({
            error: 'DUPLICATE_TRX_ID',
            message:
              existingLocal.status === 'rejected'
                ? 'এই ট্রানজাকশন আইডিটি (TrxID) পূর্বে বাতিল করা হয়েছে এবং পুনরায় জমা দেওয়া যাবে না।'
                : 'এই ট্রানজাকশন আইডিটি (TrxID) ইতিপূর্বে ব্যবহার করা হয়েছে। একই TrxID পুনরায় গ্রহণযোগ্য নয়।'
          });
        }
        const existingSubLocal = mirror.subscriptions.find(s => s.transactionId === cleanTrxId);
        if (existingSubLocal) {
          return res.status(409).json({
            error: 'DUPLICATE_TRX_ID',
            message: 'এই ট্রানজাকশন আইডিটি (TrxID) ইতিপূর্বে একটি সাবস্ক্রিপশনে ব্যবহৃত হয়েছে।'
          });
        }
      }

      const pricing = computeEffectivePackagePrice({
        pkg,
        examPassPrice: examPassPriceOpt,
        couponCode: cleanCouponCode || undefined,
        nowMs
      });

      if (cleanCouponCode && pricing.couponInvalid) {
        return res.status(400).json({
          error: 'INVALID_COUPON',
          message: 'প্রদত্ত কুপন কোডটি সঠিক নয় বা মেয়াদোত্তীর্ণ হয়েছে।'
        });
      }

      const authoritativeAmount = pricing.finalPrice;
      if (!Number.isFinite(authoritativeAmount) || authoritativeAmount <= 0) {
        return res.status(400).json({
          error: 'INVALID_PAYABLE_AMOUNT',
          message: 'প্যাকেজের চূড়ান্ত মূল্য শূন্য বা অবৈধ হতে পারবে না।'
        });
      }

      const durationDays = pkg.durationDays || 90;
      const validityType = pkg.validityType || 'days';
      const nowIso = new Date().toISOString();

      const newReq: PaymentRequest = {
        id: docId,
        userId: uid,
        studentName: String(studentName || req.authUser!.name || 'Student').trim().slice(0, 100),
        studentPhone: String(studentPhone || cleanSenderNumber).trim().slice(0, 20),
        method: method as 'bKash' | 'Nagad' | 'Rocket',
        senderNumber: cleanSenderNumber.slice(0, 20),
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
        id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        userId: newReq.userId,
        userName: newReq.studentName,
        action: 'PAYMENT_SUBMITTED',
        details: `${method} TrxID: ${cleanTrxId} (৳${newReq.amount}) for package "${pkg.nameEn}". Pending manual admin review.`,
        timestamp: nowIso
      };

      if (useFirestore()) {
        try {
          const batch = db.batch();
          batch.create(db.collection('paymentRequests').doc(docId), {
            userId: newReq.userId,
            studentName: newReq.studentName,
            studentPhone: newReq.studentPhone,
            method: newReq.method,
            senderNumber: newReq.senderNumber,
            transactionId: newReq.transactionId,
            amount: newReq.amount,
            originalPrice: newReq.originalPrice,
            discountAmount: newReq.discountAmount,
            finalPayableAmount: newReq.finalPayableAmount,
            ...(newReq.appliedCouponCode ? { appliedCouponCode: newReq.appliedCouponCode } : {}),
            ...(newReq.discountTitleBn ? { discountTitleBn: newReq.discountTitleBn } : {}),
            ...(newReq.discountTitleEn ? { discountTitleEn: newReq.discountTitleEn } : {}),
            packageId: newReq.packageId,
            packageNameBn: newReq.packageNameBn,
            packageNameEn: newReq.packageNameEn,
            packageTitle: newReq.packageTitle,
            durationDays: newReq.durationDays,
            validityType: newReq.validityType,
            status: 'pending',
            requestedAt: newReq.requestedAt,
            verifiedAt: null,
            verifiedBy: null,
            rejectionReason: null,
            subscriptionId: null
          });
          batch.set(db.collection('auditLogs').doc(auditEntry.id), auditEntry);
          await batch.commit();
        } catch (err: unknown) {
          if (isAlreadyExistsError(err)) {
            return res.status(409).json({
              error: 'ALREADY_EXISTS',
              message: 'এই ট্রানজাকশন আইডিটি (TrxID) ইতিপূর্বে সিস্টেমে নিবন্ধিত হয়েছে। পুনরায় জমা দেওয়া সম্ভব নয়।'
            });
          }
          if (isPermissionOrCredentialError(err)) {
            const safe = getSafeDiagnosticError(err);
            console.error('[SanadPrep][POST /api/payments/create] Permission/credential error:', safe.code ?? '', safe.message);
            return res.status(403).json({
              error: 'PERMISSION_DENIED',
              message: 'ডাটাবেজে পেমেন্ট রিকোয়েস্ট সংরক্ষণ অনুমোদিত হয়নি। অনুগ্রহ করে অ্যাডমিনের সাথে যোগাযোগ করুন।'
            });
          }
          return sendRouteError(
            res,
            'POST /api/payments/create',
            err,
            'PAYMENT_PERSIST_FAILED',
            'পেমেন্ট রিকোয়েস্ট সংরক্ষণে সমস্যা হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।'
          );
        }
      } else {
        mirror.paymentRequests.unshift(newReq);
        mirror.auditLogs.unshift(auditEntry);
      }

      return res.json({
        success: true,
        message: 'পেমেন্ট রিকোয়েস্ট সফলভাবে জমা হয়েছে। অ্যাডমিন ম্যানুয়ালি যাচাই করার পর এক্সেস চালু হবে।',
        paymentRequest: newReq
      });
    } catch (err) {
      return sendRouteError(
        res,
        'POST /api/payments/create',
        err,
        'PAYMENT_PERSIST_FAILED',
        'পেমেন্ট রিকোয়েস্ট সংরক্ষণে সমস্যা হয়েছে।'
      );
    }
  });

  app.get(['/api/payments', '/api/payments/my'], requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const isOwner = isOwnerUser(req.authUser);
      const isAllAllowed = req.path === '/api/payments' && isOwner;
      let list: PaymentRequest[];
      if (useFirestore()) {
        const snap = isAllAllowed
          ? await db.collection('paymentRequests').get()
          : await db.collection('paymentRequests').where('userId', '==', req.authUser!.uid).get();
        list = snap.docs.map(d => ({ id: d.id, ...(d.data() as Omit<PaymentRequest, 'id'>) }));
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        list = isAllAllowed
          ? [...mirror.paymentRequests]
          : mirror.paymentRequests.filter(p => p.userId === req.authUser!.uid);
      }
      list.sort(
        (a, b) =>
          new Date(String(b.requestedAt || 0)).getTime() - new Date(String(a.requestedAt || 0)).getTime()
      );
      return res.json({ paymentRequests: list });
    } catch (err) {
      return sendRouteError(res, 'GET /api/payments', err);
    }
  });

  app.get('/api/admin/verify', requireFirebaseAuth, requireOwnerAdmin, (req: AuthenticatedRequest, res) => {
    return res.json({
      authorized: true,
      uid: req.authUser!.uid,
      email: req.authUser!.email || '',
      emailVerified: req.authUser!.emailVerified === true,
      signInProvider: req.authUser!.signInProvider,
      role: 'admin'
    });
  });

  app.get('/api/admin/payments', requireFirebaseAuth, requireOwnerAdmin, async (_req: AuthenticatedRequest, res) => {
    try {
      let list: PaymentRequest[];
      if (useFirestore()) {
        const snap = await db.collection('paymentRequests').get();
        list = snap.docs.map(d => ({ id: d.id, ...(d.data() as Omit<PaymentRequest, 'id'>) }));
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        list = [...mirror.paymentRequests];
      }
      list.sort(
        (a, b) =>
          new Date(String(b.requestedAt || 0)).getTime() - new Date(String(a.requestedAt || 0)).getTime()
      );
      return res.json({ paymentRequests: list });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/payments', err);
    }
  });

  app.post('/api/admin/payments/:id/approve', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id || '').trim();
      if (!id || id.includes('/')) {
        return res.status(400).json({ error: 'INVALID_REQUEST', message: 'Valid payment request id is required.' });
      }
      const { verifierName } = req.body || {};
      const verifier =
        typeof verifierName === 'string' && verifierName.trim()
          ? verifierName.trim().slice(0, 100)
          : req.authUser!.email || 'Owner Admin';

      if (useFirestore()) {
        const { updatedPay, newSubscription } = await db.runTransaction(async (tx) => {
          const payRef = db.collection('paymentRequests').doc(id);
          const paySnap = await tx.get(payRef);
          if (!paySnap.exists) {
            throw new HttpError(404, 'NOT_FOUND', 'Payment request not found');
          }
          const reqItem = { id: paySnap.id, ...(paySnap.data() as Omit<PaymentRequest, 'id'>) };

          if (typeof reqItem.userId !== 'string' || !reqItem.userId.trim() || reqItem.userId.includes('/')) {
            throw new HttpError(400, 'INVALID_REQUEST', 'Payment request has an invalid userId.');
          }
          if (typeof reqItem.transactionId !== 'string' || !reqItem.transactionId.trim()) {
            throw new HttpError(400, 'INVALID_REQUEST', 'Payment request has an invalid transactionId.');
          }
          if (!Number.isFinite(Number(reqItem.amount)) || Number(reqItem.amount) <= 0) {
            throw new HttpError(400, 'INVALID_REQUEST', 'Payment request has an invalid amount.');
          }

          if (reqItem.status === 'approved') {
            throw new HttpError(409, 'ALREADY_APPROVED', 'Payment already approved');
          }
          if (reqItem.status === 'rejected') {
            throw new HttpError(400, 'ALREADY_REJECTED', 'Rejected payment request cannot be approved');
          }

          const [sameTrxPaySnap, sameTrxSubSnap, pkgSnap, configSnap] = await Promise.all([
            tx.get(db.collection('paymentRequests').where('transactionId', '==', reqItem.transactionId)),
            tx.get(db.collection('subscriptions').where('transactionId', '==', reqItem.transactionId)),
            tx.get(db.collection('packages').doc(reqItem.packageId)),
            tx.get(db.collection('config').doc('examDate'))
          ]);

          const hasDuplicateApprovedPay = sameTrxPaySnap.docs.some(
            d => d.id !== id && (d.data()?.status === 'approved')
          );
          const hasExistingSubForTrx = !sameTrxSubSnap.empty;
          if (hasDuplicateApprovedPay || hasExistingSubForTrx) {
            throw new HttpError(
              409,
              'TRX_ALREADY_APPROVED',
              'এই TrxID দিয়ে ইতিপূর্বে আরেকটি পেমেন্ট অনুমোদন করা হয়েছে!'
            );
          }

          const pkgData = pkgSnap.exists ? (pkgSnap.data() as Partial<SubscriptionPackage>) : undefined;
          const rawTargetExamDate = configSnap.exists
            ? (configSnap.data()?.targetExamDate as string | null | undefined)
            : mirror.examDateConfig.targetExamDate;
          const targetExamDate =
            typeof rawTargetExamDate === 'string' && rawTargetExamDate.trim()
              ? rawTargetExamDate.trim()
              : undefined;
          const validityType = pkgData?.validityType || reqItem.validityType || 'days';
          const durationDays = pkgData?.durationDays || reqItem.durationDays || 90;
          const packageNameBn = pkgData?.nameBn || reqItem.packageNameBn;
          const packageNameEn = pkgData?.nameEn || reqItem.packageNameEn;

          const activatedAt = new Date().toISOString();
          const expiresAt = calculateSubscriptionExpiry(validityType, durationDays, targetExamDate);

          const subId = `sub_${reqItem.userId}_${reqItem.transactionId}`;
          const createdSub: UserSubscription = {
            id: subId,
            userId: reqItem.userId,
            studentName: reqItem.studentName,
            studentPhone: reqItem.studentPhone,
            packageId: reqItem.packageId,
            packageNameBn,
            packageNameEn,
            pricePaid: reqItem.amount,
            ...(typeof reqItem.originalPrice === 'number' ? { originalPrice: reqItem.originalPrice } : {}),
            ...(typeof reqItem.discountAmount === 'number' ? { discountAmount: reqItem.discountAmount } : {}),
            ...(typeof reqItem.finalPayableAmount === 'number' ? { finalPayableAmount: reqItem.finalPayableAmount } : {}),
            ...(reqItem.appliedCouponCode ? { appliedCouponCode: reqItem.appliedCouponCode } : {}),
            ...(reqItem.discountTitleBn ? { discountTitleBn: reqItem.discountTitleBn } : {}),
            ...(reqItem.discountTitleEn ? { discountTitleEn: reqItem.discountTitleEn } : {}),
            paymentRequestId: reqItem.id,
            paymentMethod: reqItem.method as 'bKash' | 'Nagad',
            transactionId: reqItem.transactionId,
            activatedAt,
            expiresAt,
            validityType,
            status: 'active',
            targetExamDateSnapshot: validityType === 'exam_date' ? targetExamDate : undefined,
            createdAt: activatedAt
          };

          const subRef = db.collection('subscriptions').doc(subId);
          const userRef = db.collection('users').doc(reqItem.userId);
          const auditRef = db.collection('auditLogs').doc(`log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`);

          tx.update(payRef, {
            status: 'approved',
            verifiedAt: activatedAt,
            verifiedBy: verifier,
            subscriptionId: subId
          });
          tx.set(subRef, {
            userId: createdSub.userId,
            studentName: createdSub.studentName,
            studentPhone: createdSub.studentPhone,
            packageId: createdSub.packageId,
            packageNameBn: createdSub.packageNameBn,
            packageNameEn: createdSub.packageNameEn,
            pricePaid: createdSub.pricePaid,
            ...(typeof createdSub.originalPrice === 'number' ? { originalPrice: createdSub.originalPrice } : {}),
            ...(typeof createdSub.discountAmount === 'number' ? { discountAmount: createdSub.discountAmount } : {}),
            ...(typeof createdSub.finalPayableAmount === 'number' ? { finalPayableAmount: createdSub.finalPayableAmount } : {}),
            ...(createdSub.appliedCouponCode ? { appliedCouponCode: createdSub.appliedCouponCode } : {}),
            ...(createdSub.discountTitleBn ? { discountTitleBn: createdSub.discountTitleBn } : {}),
            ...(createdSub.discountTitleEn ? { discountTitleEn: createdSub.discountTitleEn } : {}),
            paymentRequestId: createdSub.paymentRequestId,
            paymentMethod: createdSub.paymentMethod,
            transactionId: createdSub.transactionId,
            activatedAt: isoToTimestamp(activatedAt),
            expiresAt: isoToTimestamp(expiresAt),
            validityType: createdSub.validityType,
            status: 'active',
            targetExamDateSnapshot: createdSub.targetExamDateSnapshot || null,
            createdAt: activatedAt
          });
          tx.set(
            userRef,
            {
              subscriptionStatus: 'pro',
              subscriptionExpiresAt: isoToTimestamp(expiresAt),
              activePackageId: reqItem.packageId,
              activePackageNameBn: packageNameBn,
              activePackageNameEn: packageNameEn
            },
            { merge: true }
          );
          tx.set(auditRef, {
            id: auditRef.id,
            userId: req.authUser!.uid,
            userName: verifier,
            action: 'PAYMENT_APPROVED',
            details: `Approved ${reqItem.method} TrxID: ${reqItem.transactionId} (৳${reqItem.amount}) for UID ${reqItem.userId}.`,
            timestamp: activatedAt
          });

          return {
            updatedPay: {
              ...reqItem,
              status: 'approved' as const,
              verifiedAt: activatedAt,
              verifiedBy: verifier,
              subscriptionId: subId
            },
            newSubscription: createdSub
          };
        });

        return res.json({
          success: true,
          paymentRequest: updatedPay,
          subscription: newSubscription
        });
      }

      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }

      // Development-only memory fallback
      const reqItem = mirror.paymentRequests.find(p => p.id === id);
      if (!reqItem) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Payment request not found' });
      }
      if (typeof reqItem.userId !== 'string' || !reqItem.userId.trim() || reqItem.userId.includes('/')) {
        return res.status(400).json({ error: 'INVALID_REQUEST', message: 'Payment request has an invalid userId.' });
      }
      if (typeof reqItem.transactionId !== 'string' || !reqItem.transactionId.trim()) {
        return res.status(400).json({ error: 'INVALID_REQUEST', message: 'Payment request has an invalid transactionId.' });
      }
      if (!Number.isFinite(Number(reqItem.amount)) || Number(reqItem.amount) <= 0) {
        return res.status(400).json({ error: 'INVALID_REQUEST', message: 'Payment request has an invalid amount.' });
      }
      if (reqItem.status === 'approved') {
        return res.status(409).json({ error: 'ALREADY_APPROVED', message: 'Payment already approved' });
      }
      if (reqItem.status === 'rejected') {
        return res.status(400).json({ error: 'ALREADY_REJECTED', message: 'Rejected payment request cannot be approved' });
      }
      const duplicateApproved = mirror.paymentRequests.find(
        p => p.id !== id && p.transactionId === reqItem.transactionId && p.status === 'approved'
      );
      const existingSubForTrx = mirror.subscriptions.some(
        s => s.transactionId === reqItem.transactionId
      );
      if (duplicateApproved || existingSubForTrx) {
        return res.status(409).json({
          error: 'TRX_ALREADY_APPROVED',
          message: 'এই TrxID দিয়ে ইতিপূর্বে আরেকটি পেমেন্ট অনুমোদন করা হয়েছে!'
        });
      }

      const pkg = mirror.packages.find(p => p.id === reqItem.packageId) || {
        id: reqItem.packageId,
        nameBn: reqItem.packageNameBn,
        nameEn: reqItem.packageNameEn,
        validityType: reqItem.validityType || ('days' as const),
        durationDays: reqItem.durationDays || 90
      };
      const activatedAt = new Date().toISOString();
      const targetExamDate = mirror.examDateConfig.targetExamDate || undefined;
      const expiresAt = calculateSubscriptionExpiry(
        pkg.validityType,
        pkg.durationDays,
        targetExamDate
      );
      const newSubscription: UserSubscription = {
        id: `sub_${reqItem.userId}_${reqItem.transactionId}`,
        userId: reqItem.userId,
        studentName: reqItem.studentName,
        studentPhone: reqItem.studentPhone,
        packageId: reqItem.packageId,
        packageNameBn: reqItem.packageNameBn,
        packageNameEn: reqItem.packageNameEn,
        pricePaid: reqItem.amount,
        ...(typeof reqItem.originalPrice === 'number' ? { originalPrice: reqItem.originalPrice } : {}),
        ...(typeof reqItem.discountAmount === 'number' ? { discountAmount: reqItem.discountAmount } : {}),
        ...(typeof reqItem.finalPayableAmount === 'number' ? { finalPayableAmount: reqItem.finalPayableAmount } : {}),
        ...(reqItem.appliedCouponCode ? { appliedCouponCode: reqItem.appliedCouponCode } : {}),
        ...(reqItem.discountTitleBn ? { discountTitleBn: reqItem.discountTitleBn } : {}),
        ...(reqItem.discountTitleEn ? { discountTitleEn: reqItem.discountTitleEn } : {}),
        paymentRequestId: reqItem.id,
        paymentMethod: reqItem.method as 'bKash' | 'Nagad',
        transactionId: reqItem.transactionId,
        activatedAt,
        expiresAt,
        validityType: pkg.validityType,
        status: 'active',
        targetExamDateSnapshot: pkg.validityType === 'exam_date' ? targetExamDate : undefined,
        createdAt: activatedAt
      };
      reqItem.status = 'approved';
      reqItem.verifiedAt = activatedAt;
      reqItem.verifiedBy = verifier;
      reqItem.subscriptionId = newSubscription.id;
      mirror.subscriptions.unshift(newSubscription);
      const existingUser = mirror.users[reqItem.userId];
      mirror.users[reqItem.userId] = {
        ...(existingUser || {
          uid: reqItem.userId,
          name: reqItem.studentName,
          email: '',
          phone: reqItem.studentPhone,
          role: 'student',
          createdAt: activatedAt
        }),
        subscriptionStatus: 'pro',
        subscriptionExpiresAt: expiresAt,
        activePackageId: reqItem.packageId,
        activePackageNameBn: reqItem.packageNameBn,
        activePackageNameEn: reqItem.packageNameEn
      };
      mirror.auditLogs.unshift({
        id: `log_${Date.now()}`,
        userId: req.authUser!.uid,
        userName: verifier,
        action: 'PAYMENT_APPROVED',
        details: `Approved ${reqItem.method} TrxID: ${reqItem.transactionId} (৳${reqItem.amount}) for UID ${reqItem.userId}.`,
        timestamp: activatedAt
      });

      return res.json({
        success: true,
        paymentRequest: reqItem,
        subscription: newSubscription
      });
    } catch (err) {
      return sendRouteError(
        res,
        'POST /api/admin/payments/:id/approve',
        err,
        'APPROVAL_PERSIST_FAILED',
        'Failed to commit payment approval.'
      );
    }
  });

  app.post('/api/admin/payments/:id/reject', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id || '').trim();
      if (!id || id.includes('/')) {
        return res.status(400).json({ error: 'INVALID_REQUEST', message: 'Valid payment request id is required.' });
      }
      const { reason, verifierName } = req.body || {};
      const verifier =
        typeof verifierName === 'string' && verifierName.trim()
          ? verifierName.trim().slice(0, 100)
          : req.authUser!.email || 'Owner Admin';
      const rejectionReason =
        typeof reason === 'string' && reason.trim()
          ? reason.trim().slice(0, 300)
          : 'Unverified Transaction ID or Amount Mismatch';
      const verifiedAt = new Date().toISOString();

      if (useFirestore()) {
        const updatedPay = await db.runTransaction(async (tx) => {
          const payRef = db.collection('paymentRequests').doc(id);
          const snap = await tx.get(payRef);
          if (!snap.exists) {
            throw new HttpError(404, 'NOT_FOUND', 'Payment request not found');
          }
          const reqItem = { id: snap.id, ...(snap.data() as Omit<PaymentRequest, 'id'>) };
          if (reqItem.status === 'approved') {
            throw new HttpError(400, 'ALREADY_APPROVED', 'Approved payment request cannot be rejected');
          }
          if (reqItem.status === 'rejected') {
            throw new HttpError(409, 'ALREADY_REJECTED', 'Payment request has already been rejected.');
          }
          const auditRef = db.collection('auditLogs').doc(`log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`);
          tx.update(payRef, {
            status: 'rejected',
            rejectionReason,
            verifiedAt,
            verifiedBy: verifier
          });
          tx.set(auditRef, {
            id: auditRef.id,
            userId: req.authUser!.uid,
            userName: verifier,
            action: 'PAYMENT_REJECTED',
            details: `Rejected ${reqItem.method} TrxID: ${reqItem.transactionId}. Reason: ${rejectionReason}`,
            timestamp: verifiedAt
          });
          return {
            ...reqItem,
            status: 'rejected' as const,
            rejectionReason,
            verifiedAt,
            verifiedBy: verifier
          };
        });
        return res.json({ success: true, paymentRequest: updatedPay });
      }

      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }

      const reqItem = mirror.paymentRequests.find(p => p.id === id);
      if (!reqItem) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Payment request not found' });
      }
      if (reqItem.status === 'approved') {
        return res.status(400).json({ error: 'ALREADY_APPROVED', message: 'Approved payment request cannot be rejected' });
      }
      if (reqItem.status === 'rejected') {
        return res.status(409).json({ error: 'ALREADY_REJECTED', message: 'Payment request has already been rejected.' });
      }
      reqItem.status = 'rejected';
      reqItem.rejectionReason = rejectionReason;
      reqItem.verifiedAt = verifiedAt;
      reqItem.verifiedBy = verifier;
      mirror.auditLogs.unshift({
        id: `log_${Date.now()}`,
        userId: req.authUser!.uid,
        userName: verifier,
        action: 'PAYMENT_REJECTED',
        details: `Rejected ${reqItem.method} TrxID: ${reqItem.transactionId}. Reason: ${rejectionReason}`,
        timestamp: verifiedAt
      });

      return res.json({ success: true, paymentRequest: reqItem });
    } catch (err) {
      return sendRouteError(
        res,
        'POST /api/admin/payments/:id/reject',
        err,
        'REJECTION_PERSIST_FAILED',
        'Failed to reject payment in Firestore.'
      );
    }
  });

  // ---------------------------------------------------------
  // ADMIN PACKAGES, CONFIG, SETTINGS & USER MANAGEMENT
  // ---------------------------------------------------------
  app.get('/api/admin/packages', requireFirebaseAuth, requireOwnerAdmin, async (_req, res) => {
    try {
      if (useFirestore()) {
        const [pkgSnap, configSnap] = await Promise.all([
          db.collection('packages').get(),
          db.collection('config').doc('examDate').get()
        ]);
        const mergedMap = new Map<string, SubscriptionPackage>();
        for (const p of INITIAL_PACKAGES) {
          mergedMap.set(p.id, { ...p });
        }
        for (const d of pkgSnap.docs) {
          const p = { id: d.id, ...(d.data() as Omit<SubscriptionPackage, 'id'>) };
          const prev = mergedMap.get(p.id);
          mergedMap.set(p.id, prev ? { ...prev, ...p } : p);
        }
        const examDateConfig = configSnap.exists
          ? { ...mirror.examDateConfig, ...(configSnap.data() as Partial<ExamDateConfig>) }
          : mirror.examDateConfig;
        return res.json({
          packages: sortPackagesByDisplayOrder(Array.from(mergedMap.values())),
          examDateConfig
        });
      }
      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }
      return res.json({
        packages: sortPackagesByDisplayOrder(mirror.packages),
        examDateConfig: mirror.examDateConfig
      });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/packages', err);
    }
  });

  app.post('/api/admin/packages/update', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const { id, price, durationDays, isActive, popular, featuresBn, featuresEn } = req.body || {};
      if (!id || typeof id !== 'string' || !id.trim()) {
        return res.status(400).json({ error: 'INVALID_PACKAGE_ID', message: 'Package id is required' });
      }

      if (price !== undefined) {
        const parsedPrice = Number(price);
        if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
          return res.status(400).json({ error: 'INVALID_PACKAGE_PRICE', message: 'Valid positive price is required.' });
        }
      }
      if (durationDays !== undefined) {
        const parsedDays = Number(durationDays);
        if (!Number.isFinite(parsedDays) || parsedDays <= 0) {
          return res.status(400).json({ error: 'INVALID_DURATION', message: 'Valid positive durationDays is required.' });
        }
      }

      if (useFirestore()) {
        const pkgRef = db.collection('packages').doc(id);
        const snap = await pkgRef.get();
        if (!snap.exists) {
          return res.status(404).json({ error: 'PACKAGE_NOT_FOUND', message: 'Package not found in Firestore' });
        }
        const existing = { id: snap.id, ...(snap.data() as Omit<SubscriptionPackage, 'id'>) };
        const updatedPkg: SubscriptionPackage = {
          ...existing,
          ...(price !== undefined ? { price: Number(price) } : {}),
          ...(durationDays !== undefined ? { durationDays: Number(durationDays) } : {}),
          ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {}),
          ...(popular !== undefined ? { popular: Boolean(popular) } : {}),
          ...(Array.isArray(featuresBn) ? { featuresBn: featuresBn.map(String) } : {}),
          ...(Array.isArray(featuresEn) ? { featuresEn: featuresEn.map(String) } : {}),
          updatedAt: new Date().toISOString()
        };

        const batch = db.batch();
        batch.set(pkgRef, updatedPkg, { merge: true });
        if (updatedPkg.id === 'pkg_exam_pass' && price !== undefined) {
          batch.set(
            db.collection('config').doc('examDate'),
            { examPassPrice: Number(price), lastUpdated: updatedPkg.updatedAt },
            { merge: true }
          );
        }
        const auditEntry: AuditLog = {
          id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          userId: req.authUser!.uid,
          userName: req.authUser!.email || 'Owner Admin',
          action: 'UPDATE_PACKAGE',
          details: `Updated package ${updatedPkg.nameEn}: Price=${updatedPkg.price}, Duration=${updatedPkg.durationDays}d, Active=${updatedPkg.isActive}`,
          timestamp: updatedPkg.updatedAt!
        };
        batch.set(db.collection('auditLogs').doc(auditEntry.id), auditEntry);
        await batch.commit();

        return res.json({ success: true, package: updatedPkg });
      }

      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }

      const pkg = mirror.packages.find(p => p.id === id);
      if (!pkg) {
        return res.status(404).json({ error: 'Package not found' });
      }
      if (price !== undefined) pkg.price = Number(price);
      if (durationDays !== undefined) pkg.durationDays = Number(durationDays);
      if (isActive !== undefined) pkg.isActive = Boolean(isActive);
      if (popular !== undefined) pkg.popular = Boolean(popular);
      if (Array.isArray(featuresBn)) pkg.featuresBn = featuresBn.map(String);
      if (Array.isArray(featuresEn)) pkg.featuresEn = featuresEn.map(String);
      pkg.updatedAt = new Date().toISOString();

      if (pkg.id === 'pkg_exam_pass' && price !== undefined) {
        mirror.examDateConfig.examPassPrice = Number(price);
      }

      mirror.auditLogs.unshift({
        id: `log_${Date.now()}`,
        userId: req.authUser!.uid,
        userName: req.authUser!.email || 'Owner Admin',
        action: 'UPDATE_PACKAGE',
        details: `Updated package ${pkg.nameEn}: Price=${pkg.price}, Duration=${pkg.durationDays}d, Active=${pkg.isActive}`,
        timestamp: pkg.updatedAt
      });

      return res.json({ success: true, package: pkg });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/packages/update', err);
    }
  });

  app.post('/api/admin/packages/:id/details', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      if (!id || !isCanonicalPackageId(id)) {
        return res.status(404).json({ error: 'PACKAGE_NOT_FOUND', message: 'Canonical subscription package not found.' });
      }
      const body = (req.body || {}) as Record<string, unknown>;
      if (body.id !== undefined && String(body.id).trim() !== id) {
        return res.status(400).json({ error: 'IMMUTABLE_PACKAGE_ID', message: 'Canonical package ID cannot be altered.' });
      }

      const nowIso = new Date().toISOString();

      if (useFirestore()) {
        const pkgSnap = await db.collection('packages').get();
        const mergedMap = new Map<string, SubscriptionPackage>();
        for (const p of INITIAL_PACKAGES) {
          mergedMap.set(p.id, { ...p, featuresBn: [...p.featuresBn], featuresEn: [...p.featuresEn] });
        }
        for (const d of pkgSnap.docs) {
          const p = { id: d.id, ...(d.data() as Omit<SubscriptionPackage, 'id'>) };
          const prev = mergedMap.get(p.id);
          mergedMap.set(p.id, prev ? { ...prev, ...p } : p);
        }
        const existing = mergedMap.get(id);
        if (!existing) {
          return res.status(404).json({ error: 'PACKAGE_NOT_FOUND', message: 'Package not found.' });
        }
        const validation = validatePackageDetailsPatch({
          packageId: id,
          patch: body,
          existingPackage: existing,
          allPackages: Array.from(mergedMap.values())
        });
        if (!validation.ok) {
          return res.status(validation.status).json({ error: validation.code, message: validation.message });
        }
        const updatedPkg: SubscriptionPackage = { ...validation.updated, updatedAt: nowIso };
        const batch = db.batch();
        batch.set(db.collection('packages').doc(id), updatedPkg, { merge: true });
        if (updatedPkg.id === 'pkg_exam_pass' && body.price !== undefined) {
          batch.set(
            db.collection('config').doc('examDate'),
            { examPassPrice: Number(updatedPkg.price), lastUpdated: nowIso },
            { merge: true }
          );
        }
        const auditEntry: AuditLog = {
          id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          userId: req.authUser!.uid,
          userName: req.authUser!.email || 'Owner Admin',
          action: 'UPDATE_PACKAGE_DETAILS',
          details: `Updated package ${updatedPkg.id} ("${updatedPkg.nameEn}", order=${updatedPkg.displayOrder}): Price=${updatedPkg.price}, Active=${updatedPkg.isActive}`,
          timestamp: nowIso
        };
        batch.set(db.collection('auditLogs').doc(auditEntry.id), auditEntry);
        await batch.commit();
        return res.json({ success: true, package: updatedPkg });
      }

      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }
      const existing = mirror.packages.find(p => p.id === id);
      if (!existing) {
        return res.status(404).json({ error: 'PACKAGE_NOT_FOUND', message: 'Package not found.' });
      }
      const validation = validatePackageDetailsPatch({
        packageId: id,
        patch: body,
        existingPackage: existing,
        allPackages: mirror.packages
      });
      if (!validation.ok) {
        return res.status(validation.status).json({ error: validation.code, message: validation.message });
      }
      const updatedPkg: SubscriptionPackage = { ...validation.updated, updatedAt: nowIso };
      mirror.packages = mirror.packages.map(p => (p.id === id ? updatedPkg : p));
      if (updatedPkg.id === 'pkg_exam_pass' && body.price !== undefined) {
        mirror.examDateConfig.examPassPrice = Number(updatedPkg.price);
      }
      mirror.auditLogs.unshift({
        id: `log_${Date.now()}`,
        userId: req.authUser!.uid,
        userName: req.authUser!.email || 'Owner Admin',
        action: 'UPDATE_PACKAGE_DETAILS',
        details: `Updated package ${updatedPkg.id} ("${updatedPkg.nameEn}", order=${updatedPkg.displayOrder})`,
        timestamp: nowIso
      });
      return res.json({ success: true, package: updatedPkg });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/packages/:id/details', err);
    }
  });

  app.post('/api/admin/packages/:id/discount', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      if (!id || !isCanonicalPackageId(id)) {
        return res.status(404).json({ error: 'PACKAGE_NOT_FOUND', message: 'Canonical subscription package not found.' });
      }
      const body = (req.body || {}) as Record<string, unknown>;
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      if (useFirestore()) {
        const [pkgSnap, configSnap] = await Promise.all([
          db.collection('packages').doc(id).get(),
          db.collection('config').doc('examDate').get()
        ]);
        const baseline = INITIAL_PACKAGES.find(p => p.id === id);
        const existing = pkgSnap.exists
          ? ({ ...(baseline || {}), id: pkgSnap.id, ...(pkgSnap.data() as Omit<SubscriptionPackage, 'id'>) } as SubscriptionPackage)
          : baseline
          ? { ...baseline }
          : undefined;
        if (!existing) {
          return res.status(404).json({ error: 'PACKAGE_NOT_FOUND', message: 'Package not found.' });
        }
        const examPassPrice = configSnap.exists ? (configSnap.data()?.examPassPrice as number | undefined) : undefined;
        const originalPrice = resolveBasePackagePrice(existing, examPassPrice);
        const discountValidation =
          body.clear === true
            ? {
                ok: true as const,
                discount: { enabled: false, discountType: 'percentage' as const, discountValue: 0, updatedAt: nowIso }
              }
            : validatePackageDiscountInput(body, originalPrice);
        if (!discountValidation.ok) {
          return res.status(400).json({ error: discountValidation.code, message: discountValidation.message });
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
          id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          userId: req.authUser!.uid,
          userName: req.authUser!.email || 'Owner Admin',
          action: updatedPkg.discount?.enabled ? 'UPDATE_PACKAGE_DISCOUNT' : 'DISABLE_PACKAGE_DISCOUNT',
          details: `Discount update on ${id}: preview=৳${preview.finalPrice} (from ৳${originalPrice})`,
          timestamp: nowIso
        };
        const batch = db.batch();
        batch.set(db.collection('packages').doc(id), updatedPkg, { merge: true });
        batch.set(db.collection('auditLogs').doc(auditEntry.id), auditEntry);
        await batch.commit();
        return res.json({ success: true, package: updatedPkg, pricingPreview: preview });
      }

      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }
      const existing = mirror.packages.find(p => p.id === id);
      if (!existing) {
        return res.status(404).json({ error: 'PACKAGE_NOT_FOUND', message: 'Package not found.' });
      }
      const originalPrice = resolveBasePackagePrice(existing, mirror.examDateConfig.examPassPrice);
      const discountValidation =
        body.clear === true
          ? {
              ok: true as const,
              discount: { enabled: false, discountType: 'percentage' as const, discountValue: 0, updatedAt: nowIso }
            }
          : validatePackageDiscountInput(body, originalPrice);
      if (!discountValidation.ok) {
        return res.status(400).json({ error: discountValidation.code, message: discountValidation.message });
      }
      const updatedPkg: SubscriptionPackage = {
        ...existing,
        discount: { ...discountValidation.discount, updatedAt: nowIso },
        updatedAt: nowIso
      };
      mirror.packages = mirror.packages.map(p => (p.id === id ? updatedPkg : p));
      const preview = computeEffectivePackagePrice({
        pkg: updatedPkg,
        examPassPrice: mirror.examDateConfig.examPassPrice,
        couponCode: updatedPkg.discount?.couponCode,
        nowMs
      });
      mirror.auditLogs.unshift({
        id: `log_${Date.now()}`,
        userId: req.authUser!.uid,
        userName: req.authUser!.email || 'Owner Admin',
        action: updatedPkg.discount?.enabled ? 'UPDATE_PACKAGE_DISCOUNT' : 'DISABLE_PACKAGE_DISCOUNT',
        details: `Discount update on ${id}: preview=৳${preview.finalPrice} (from ৳${originalPrice})`,
        timestamp: nowIso
      });
      return res.json({ success: true, package: updatedPkg, pricingPreview: preview });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/packages/:id/discount', err);
    }
  });

  app.post('/api/admin/exam-config', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body || {};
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
              return res.status(400).json({ error: 'INVALID_EXAM_DATE', message: 'Invalid targetExamDate format.' });
            }
            nextTargetExamDatePatch = { targetExamDate: trimmed };
            announcedTargetExamDate = trimmed;
          }
        } else {
          return res.status(400).json({ error: 'INVALID_EXAM_DATE', message: 'Invalid targetExamDate format.' });
        }
      }

      const { examDatePolicy, examPassPrice, examTitleBn, examTitleEn } = body;
      if (examPassPrice !== undefined) {
        const parsedPrice = Number(examPassPrice);
        if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
          return res.status(400).json({ error: 'INVALID_PACKAGE_PRICE', message: 'Valid positive examPassPrice is required.' });
        }
      }
      const targetExamDate = announcedTargetExamDate;
      const nowIso = new Date().toISOString();

      if (useFirestore()) {
        const configRef = db.collection('config').doc('examDate');
        const configSnap = await configRef.get();
        const currentConfig: ExamDateConfig = {
          ...mirror.examDateConfig,
          ...(configSnap.exists ? (configSnap.data() as Partial<ExamDateConfig>) : {})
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

        let affectedSubscribers = 0;
        const pendingUpdates: Array<{ subId: string; userId: string }> = [];

        if (nextConfig.examDatePolicy === 'extend_all' && targetExamDate) {
          const subSnap = await db.collection('subscriptions').where('packageId', '==', 'pkg_exam_pass').get();
          subSnap.forEach(d => {
            const data = d.data();
            if (data.status === 'active') {
              pendingUpdates.push({ subId: d.id, userId: String(data.userId) });
            }
          });
          affectedSubscribers = pendingUpdates.length;
        }

        const nextTs = targetExamDate ? isoToTimestamp(new Date(targetExamDate).toISOString()) : null;
        const writeOps: Array<(batch: ReturnType<Firestore['batch']>) => void> = [];

        writeOps.push(batch => batch.set(configRef, nextConfig, { merge: true }));

        if (examPassPrice !== undefined) {
          const pkgRef = db.collection('packages').doc('pkg_exam_pass');
          const pkgSnap = await pkgRef.get();
          if (pkgSnap.exists) {
            writeOps.push(batch =>
              batch.update(pkgRef, { price: Number(examPassPrice), updatedAt: nowIso })
            );
          }
        }

        for (const item of pendingUpdates) {
          if (nextTs) {
            writeOps.push(batch =>
              batch.update(db.collection('subscriptions').doc(item.subId), {
                expiresAt: nextTs,
                targetExamDateSnapshot: targetExamDate
              })
            );
            writeOps.push(batch =>
              batch.set(
                db.collection('users').doc(item.userId),
                { subscriptionExpiresAt: nextTs },
                { merge: true }
              )
            );
          }
        }

        const auditEntry: AuditLog = {
          id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          userId: req.authUser!.uid,
          userName: req.authUser!.email || 'Owner Admin',
          action: 'UPDATE_EXAM_DATE_CONFIG',
          details: `Updated exam date config (${nextConfig.targetExamDate || 'Unannounced'}). Policy: ${nextConfig.examDatePolicy}. Affected: ${affectedSubscribers}.`,
          timestamp: nowIso
        };
        writeOps.push(batch => batch.set(db.collection('auditLogs').doc(auditEntry.id), auditEntry));

        for (let i = 0; i < writeOps.length; i += 400) {
          const batch = db.batch();
          for (const op of writeOps.slice(i, i + 400)) {
            op(batch);
          }
          await batch.commit();
        }

        return res.json({
          success: true,
          examDateConfig: nextConfig,
          affectedSubscribers
        });
      }

      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }

      if (nextTargetExamDatePatch) mirror.examDateConfig.targetExamDate = nextTargetExamDatePatch.targetExamDate;
      if (examDatePolicy) mirror.examDateConfig.examDatePolicy = examDatePolicy;
      if (examPassPrice !== undefined) {
        mirror.examDateConfig.examPassPrice = Number(examPassPrice);
        const epPkg = mirror.packages.find(p => p.id === 'pkg_exam_pass');
        if (epPkg) epPkg.price = Number(examPassPrice);
      }
      if (examTitleBn) mirror.examDateConfig.examTitleBn = examTitleBn;
      if (examTitleEn) mirror.examDateConfig.examTitleEn = examTitleEn;
      mirror.examDateConfig.lastUpdated = nowIso;

      let affectedSubscribers = 0;
      if (mirror.examDateConfig.examDatePolicy === 'extend_all' && targetExamDate) {
        const nextIso = new Date(targetExamDate).toISOString();
        mirror.subscriptions.forEach(sub => {
          if (sub.packageId === 'pkg_exam_pass' && sub.status === 'active') {
            sub.expiresAt = nextIso;
            sub.targetExamDateSnapshot = targetExamDate;
            affectedSubscribers++;
          }
        });
      }

      return res.json({
        success: true,
        examDateConfig: mirror.examDateConfig,
        affectedSubscribers
      });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/exam-config', err);
    }
  });

  app.post('/api/admin/payment-settings', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const { bkashNumber, nagadNumber, packagePrice, instructionsBn, instructionsEn, whatsappNumber, whatsappMessage } =
        req.body || {};

      const bdWalletRegex = /^01[3-9]\d{8}$/;
      if (bkashNumber !== undefined && !bdWalletRegex.test(String(bkashNumber).trim())) {
        return res.status(400).json({
          error: 'INVALID_PAYMENT_NUMBER',
          message: 'bKash নম্বরটি সঠিক ১১ ডিজিটের বাংলাদেশি মোবাইল নম্বর হতে হবে (যেমন: 017xxxxxxxx)।'
        });
      }
      if (nagadNumber !== undefined && !bdWalletRegex.test(String(nagadNumber).trim())) {
        return res.status(400).json({
          error: 'INVALID_PAYMENT_NUMBER',
          message: 'Nagad নম্বরটি সঠিক ১১ ডিজিটের বাংলাদেশি মোবাইল নম্বর হতে হবে (যেমন: 017xxxxxxxx)।'
        });
      }
      if (packagePrice !== undefined) {
        const parsedPrice = Number(packagePrice);
        if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
          return res.status(400).json({ error: 'INVALID_PACKAGE_PRICE', message: 'Valid positive packagePrice is required.' });
        }
      }
      if (whatsappNumber !== undefined) {
        const waDigits = String(whatsappNumber).replace(/[^0-9]/g, '');
        if (waDigits.length < 10 || waDigits.length > 15) {
          return res.status(400).json({ error: 'INVALID_WHATSAPP_NUMBER', message: 'Valid WhatsApp number (10-15 digits) is required.' });
        }
      }

      if (useFirestore()) {
        const payRef = db.collection('config').doc('paymentSettings');
        const supRef = db.collection('config').doc('supportSettings');
        const [paySnap, supSnap] = await Promise.all([payRef.get(), supRef.get()]);

        const currentPay: PaymentSettings = {
          ...mirror.paymentSettings,
          ...(paySnap.exists ? (paySnap.data() as Partial<PaymentSettings>) : {})
        };
        const currentSup: SupportContactSettings = {
          ...mirror.supportSettings,
          ...(supSnap.exists ? (supSnap.data() as Partial<SupportContactSettings>) : {})
        };

        const nextPay: PaymentSettings = {
          ...currentPay,
          ...(bkashNumber ? { bkashNumber: String(bkashNumber).trim() } : {}),
          ...(nagadNumber ? { nagadNumber: String(nagadNumber).trim() } : {}),
          ...(packagePrice !== undefined ? { packagePrice: Number(packagePrice) } : {}),
          ...(instructionsBn ? { instructionsBn: String(instructionsBn).trim() } : {}),
          ...(instructionsEn ? { instructionsEn: String(instructionsEn).trim() } : {}),
          ...(whatsappNumber ? { whatsappNumber: String(whatsappNumber).trim() } : {}),
          ...(whatsappMessage ? { whatsappMessage: String(whatsappMessage).trim() } : {})
        };

        const nextSup: SupportContactSettings = {
          ...currentSup,
          ...(whatsappNumber ? { whatsappNumber: String(whatsappNumber).trim() } : {}),
          ...(whatsappMessage ? { whatsappMessage: String(whatsappMessage).trim() } : {})
        };

        const nowIso = new Date().toISOString();
        const auditEntry: AuditLog = {
          id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          userId: req.authUser!.uid,
          userName: req.authUser!.email || 'Owner Admin',
          action: 'UPDATE_PAYMENT_SETTINGS',
          details: `Updated Payment Numbers: bKash=${nextPay.bkashNumber}, Nagad=${nextPay.nagadNumber}`,
          timestamp: nowIso
        };

        const batch = db.batch();
        batch.set(payRef, { ...nextPay, updatedAt: nowIso }, { merge: true });
        batch.set(supRef, { ...nextSup, updatedAt: nowIso }, { merge: true });
        batch.set(db.collection('auditLogs').doc(auditEntry.id), auditEntry);
        await batch.commit();

        return res.json({
          success: true,
          paymentSettings: nextPay,
          supportSettings: nextSup
        });
      }

      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }

      if (bkashNumber) mirror.paymentSettings.bkashNumber = String(bkashNumber).trim();
      if (nagadNumber) mirror.paymentSettings.nagadNumber = String(nagadNumber).trim();
      if (packagePrice !== undefined) mirror.paymentSettings.packagePrice = Number(packagePrice);
      if (instructionsBn) mirror.paymentSettings.instructionsBn = String(instructionsBn).trim();
      if (instructionsEn) mirror.paymentSettings.instructionsEn = String(instructionsEn).trim();
      if (whatsappNumber) {
        mirror.paymentSettings.whatsappNumber = String(whatsappNumber).trim();
        mirror.supportSettings.whatsappNumber = String(whatsappNumber).trim();
      }
      if (whatsappMessage) {
        mirror.paymentSettings.whatsappMessage = String(whatsappMessage).trim();
        mirror.supportSettings.whatsappMessage = String(whatsappMessage).trim();
      }
      return res.json({
        success: true,
        paymentSettings: mirror.paymentSettings,
        supportSettings: mirror.supportSettings
      });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/payment-settings', err);
    }
  });

  app.post('/api/admin/support-settings', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const { whatsappNumber, whatsappMessage } = req.body || {};

      if (whatsappNumber !== undefined) {
        const waDigits = String(whatsappNumber).replace(/[^0-9]/g, '');
        if (waDigits.length < 10 || waDigits.length > 15) {
          return res.status(400).json({ error: 'INVALID_WHATSAPP_NUMBER', message: 'Valid WhatsApp number (10-15 digits) is required.' });
        }
      }

      if (useFirestore()) {
        const supRef = db.collection('config').doc('supportSettings');
        const payRef = db.collection('config').doc('paymentSettings');
        const [supSnap, paySnap] = await Promise.all([supRef.get(), payRef.get()]);

        const currentSup: SupportContactSettings = {
          ...mirror.supportSettings,
          ...(supSnap.exists ? (supSnap.data() as Partial<SupportContactSettings>) : {})
        };
        const currentPay: PaymentSettings = {
          ...mirror.paymentSettings,
          ...(paySnap.exists ? (paySnap.data() as Partial<PaymentSettings>) : {})
        };

        const nextSup: SupportContactSettings = {
          ...currentSup,
          ...(whatsappNumber ? { whatsappNumber: String(whatsappNumber).trim() } : {}),
          ...(whatsappMessage ? { whatsappMessage: String(whatsappMessage).trim() } : {})
        };

        const nowIso = new Date().toISOString();
        const auditEntry: AuditLog = {
          id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          userId: req.authUser!.uid,
          userName: req.authUser!.email || 'Owner Admin',
          action: 'UPDATE_SUPPORT_SETTINGS',
          details: `Updated WhatsApp Support: ${nextSup.whatsappNumber}`,
          timestamp: nowIso
        };

        const batch = db.batch();
        batch.set(supRef, { ...nextSup, updatedAt: nowIso }, { merge: true });
        batch.set(
          payRef,
          {
            ...currentPay,
            whatsappNumber: nextSup.whatsappNumber,
            whatsappMessage: nextSup.whatsappMessage,
            updatedAt: nowIso
          },
          { merge: true }
        );
        batch.set(db.collection('auditLogs').doc(auditEntry.id), auditEntry);
        await batch.commit();

        return res.json({ success: true, supportSettings: nextSup });
      }

      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }

      if (whatsappNumber) {
        mirror.supportSettings.whatsappNumber = String(whatsappNumber).trim();
        mirror.paymentSettings.whatsappNumber = String(whatsappNumber).trim();
      }
      if (whatsappMessage) {
        mirror.supportSettings.whatsappMessage = String(whatsappMessage).trim();
        mirror.paymentSettings.whatsappMessage = String(whatsappMessage).trim();
      }
      return res.json({ success: true, supportSettings: mirror.supportSettings });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/support-settings', err);
    }
  });

  app.post('/api/admin/users/update', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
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
      } = req.body || {};

      if (!userId || typeof userId !== 'string' || !userId.trim()) {
        return res.status(400).json({ error: 'MISSING_USER_ID', message: 'userId is required' });
      }
      const cleanName = typeof name === 'string' ? name.trim().slice(0, 100) : '';
      if (!cleanName) {
        return res.status(400).json({ error: 'INVALID_USER_NAME', message: 'Valid user name is required.' });
      }
      const allowedStatuses = new Set(['free', 'pro', 'expired']);
      const safeSubStatus = allowedStatuses.has(String(subscriptionStatus))
        ? (String(subscriptionStatus) as 'free' | 'pro' | 'expired')
        : 'free';

      const targetUid = userId.trim();
      const allowedRoles = new Set<UserRole>(['student', 'question_manager', 'admin']);
      const requestedRole = allowedRoles.has(role as UserRole) ? (role as UserRole) : 'student';
      const safeRole: UserRole =
        requestedRole === 'admin' && targetUid !== OWNER_ADMIN_UID ? 'student' : requestedRole;

      let cleanExpiresIso: string | undefined;
      if (expiresAt !== undefined && expiresAt !== null && String(expiresAt).trim() !== '') {
        const parsedExp = new Date(String(expiresAt));
        if (isNaN(parsedExp.getTime())) {
          return res.status(400).json({ error: 'INVALID_EXPIRES_AT', message: 'Invalid expiresAt date format.' });
        }
        cleanExpiresIso = parsedExp.toISOString();
      }

      const rawEmailInput = typeof email === 'string' ? email.trim() : '';
      if (rawEmailInput) {
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (rawEmailInput.length > 150 || !emailRegex.test(rawEmailInput)) {
          return res.status(400).json({ error: 'INVALID_EMAIL', message: 'Valid email address is required.' });
        }
      }

      const nowIso = new Date().toISOString();
      const cleanPhone = typeof phone === 'string' ? phone.trim().slice(0, 20) : '';
      const cleanSubId = typeof subscriptionId === 'string' && subscriptionId.trim() ? subscriptionId.trim() : '';

      if (useFirestore()) {
        const userRef = db.collection('users').doc(targetUid);
        const requestedPkgIdHint =
          typeof packageId === 'string' && packageId.trim() ? packageId.trim() : '';
        const [userSnap, userSessSnap, queriedSubsSnap, explicitSubSnap, firestorePkgHintSnap] = await Promise.all([
          userRef.get(),
          isSessionRevoked ? db.collection('userSessions').doc(targetUid).get() : Promise.resolve(null),
          db.collection('subscriptions').where('userId', '==', targetUid).get(),
          cleanSubId ? db.collection('subscriptions').doc(cleanSubId).get() : Promise.resolve(null),
          requestedPkgIdHint ? db.collection('packages').doc(requestedPkgIdHint).get().catch(() => null) : Promise.resolve(null)
        ]);

        const targetSubMap = new Map<string, Record<string, unknown> & { id: string }>();
        queriedSubsSnap.forEach(d => {
          const data = d.data() as Record<string, unknown>;
          if (String(data.userId || '') === targetUid) {
            targetSubMap.set(d.id, { ...data, id: d.id });
          }
        });
        if (explicitSubSnap && explicitSubSnap.exists) {
          const explicitData = explicitSubSnap.data() as Record<string, unknown>;
          if (explicitData.userId && String(explicitData.userId) !== targetUid) {
            return res.status(403).json({
              error: 'SUBSCRIPTION_USER_MISMATCH',
              message: 'Subscription record does not belong to target user.'
            });
          }
          targetSubMap.set(explicitSubSnap.id, { ...explicitData, id: explicitSubSnap.id });
        }

        const allUserSubDocs = Array.from(targetSubMap.values()).sort(
          (a, b) =>
            new Date(timestampToIso(b.createdAt) || 0).getTime() -
            new Date(timestampToIso(a.createdAt) || 0).getTime()
        );

        const existingUserData = userSnap.exists ? (userSnap.data() as Record<string, unknown>) : {};
        const existingEmail =
          typeof existingUserData?.email === 'string' ? existingUserData.email.trim() : '';
        const resolvedEmail = rawEmailInput
          ? rawEmailInput.toLowerCase().slice(0, 150)
          : existingEmail;

        const existingExpiresIso = timestampToIso(existingUserData?.subscriptionExpiresAt);
        const effectiveUserExpiresIso = cleanExpiresIso || existingExpiresIso;
        const resolvedActivePackageId =
          typeof packageId === 'string' && packageId
            ? packageId
            : (existingUserData?.activePackageId as string | undefined) ?? null;
        const resolvedActivePackageNameBn =
          typeof packageNameBn === 'string' && packageNameBn
            ? packageNameBn
            : (existingUserData?.activePackageNameBn as string | undefined) ?? null;
        const resolvedActivePackageNameEn =
          typeof packageNameEn === 'string' && packageNameEn
            ? packageNameEn
            : (existingUserData?.activePackageNameEn as string | undefined) ?? null;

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
          createdAt: (existingUserData?.createdAt as string) || nowIso
        };

        const userFirestorePayload: Record<string, unknown> = {
          ...userPayloadForResponse,
          subscriptionExpiresAt: effectiveUserExpiresIso ? isoToTimestamp(effectiveUserExpiresIso) : null
        };
        if (!resolvedEmail) {
          delete userFirestorePayload.email;
        }

        const batch = db.batch();
        batch.set(userRef, userFirestorePayload, { merge: true });

        let persistedSubscription: UserSubscription | null = null;
        const updatedSubscriptions: UserSubscription[] = [];

        if (safeSubStatus === 'pro') {
          const resolvedSubDoc =
            (cleanSubId ? targetSubMap.get(cleanSubId) : undefined) || allUserSubDocs[0] || null;
          const targetSubId = cleanSubId || resolvedSubDoc?.id || `sub_admin_${targetUid}`;
          const effectivePkgId =
            (typeof packageId === 'string' && packageId.trim()) ||
            (resolvedSubDoc?.packageId as string | undefined) ||
            mirror.packages[0].id;
          const livePkgSnap =
            firestorePkgHintSnap && (!requestedPkgIdHint || requestedPkgIdHint === effectivePkgId)
              ? firestorePkgHintSnap
              : await db.collection('packages').doc(effectivePkgId).get().catch(() => null);
          const livePkgData = livePkgSnap?.exists ? (livePkgSnap.data() as Record<string, unknown>) : null;
          const mirrorFallback = mirror.packages.find(p => p.id === effectivePkgId) || mirror.packages[0];
          const pkgMatch = {
            id: effectivePkgId,
            nameBn: (typeof livePkgData?.nameBn === 'string' && livePkgData.nameBn) || mirrorFallback.nameBn,
            nameEn: (typeof livePkgData?.nameEn === 'string' && livePkgData.nameEn) || mirrorFallback.nameEn,
            price:
              typeof livePkgData?.price === 'number' && Number.isFinite(livePkgData.price)
                ? livePkgData.price
                : mirrorFallback.price,
            validityType:
              livePkgData?.validityType === 'exam_date' || livePkgData?.validityType === 'days'
                ? livePkgData.validityType
                : mirrorFallback.validityType
          };
          const effectiveExpiresIso =
            cleanExpiresIso ||
            timestampToIso(resolvedSubDoc?.expiresAt) ||
            new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString();
          const activatedIso = timestampToIso(resolvedSubDoc?.activatedAt) || nowIso;

          const subFirestorePayload: Record<string, unknown> = {
            id: targetSubId,
            userId: targetUid,
            studentName: cleanName,
            studentPhone: cleanPhone,
            packageId:
              (typeof packageId === 'string' && packageId) ||
              (resolvedSubDoc?.packageId as string) ||
              pkgMatch.id,
            packageNameBn:
              (typeof packageNameBn === 'string' && packageNameBn) ||
              (resolvedSubDoc?.packageNameBn as string) ||
              pkgMatch.nameBn,
            packageNameEn:
              (typeof packageNameEn === 'string' && packageNameEn) ||
              (resolvedSubDoc?.packageNameEn as string) ||
              pkgMatch.nameEn,
            pricePaid: typeof resolvedSubDoc?.pricePaid === 'number' ? resolvedSubDoc.pricePaid : pkgMatch.price,
            paymentRequestId: (resolvedSubDoc?.paymentRequestId as string) || `admin_grant_${targetUid}`,
            paymentMethod: (resolvedSubDoc?.paymentMethod as string) || 'bKash',
            transactionId:
              (resolvedSubDoc?.transactionId as string) || `ADMIN_GRANT_${Date.now().toString().slice(-6)}`,
            validityType: (resolvedSubDoc?.validityType as 'days' | 'exam_date') || pkgMatch.validityType,
            status: 'active',
            activatedAt: isoToTimestamp(activatedIso) || activatedIso,
            expiresAt: isoToTimestamp(effectiveExpiresIso),
            createdAt: timestampToIso(resolvedSubDoc?.createdAt) || nowIso,
            updatedAt: nowIso
          };

          batch.set(db.collection('subscriptions').doc(targetSubId), subFirestorePayload, { merge: true });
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
            doc =>
              String(doc.userId || '') === targetUid &&
              (doc.status === 'active' || (cleanSubId && doc.id === cleanSubId))
          );

          for (const subDoc of subsToUpdate) {
            const isPrimaryEdited = Boolean(cleanSubId && subDoc.id === cleanSubId);
            const existingSubExpIso = timestampToIso(subDoc.expiresAt) || nowIso;
            const effectiveExpiresIso =
              isPrimaryEdited && cleanExpiresIso ? cleanExpiresIso : existingSubExpIso;
            const activatedIso = timestampToIso(subDoc.activatedAt) || nowIso;
            const pkgMatch =
              mirror.packages.find(p => p.id === (subDoc.packageId || packageId)) || mirror.packages[0];

            const subFirestorePayload: Record<string, unknown> = {
              id: subDoc.id,
              userId: targetUid,
              studentName: isPrimaryEdited ? cleanName : String(subDoc.studentName || cleanName),
              studentPhone: isPrimaryEdited ? cleanPhone : String(subDoc.studentPhone || cleanPhone),
              packageId:
                (subDoc.packageId as string) || (typeof packageId === 'string' && packageId) || pkgMatch.id,
              packageNameBn: (subDoc.packageNameBn as string) || pkgMatch.nameBn,
              packageNameEn: (subDoc.packageNameEn as string) || pkgMatch.nameEn,
              pricePaid: typeof subDoc.pricePaid === 'number' ? subDoc.pricePaid : pkgMatch.price,
              paymentRequestId: (subDoc.paymentRequestId as string) || `admin_grant_${targetUid}`,
              paymentMethod: (subDoc.paymentMethod as string) || 'bKash',
              transactionId:
                (subDoc.transactionId as string) || `ADMIN_GRANT_${Date.now().toString().slice(-6)}`,
              validityType: (subDoc.validityType as 'days' | 'exam_date') || pkgMatch.validityType,
              status: nextSubStatus,
              activatedAt: isoToTimestamp(activatedIso) || activatedIso,
              expiresAt: isoToTimestamp(effectiveExpiresIso),
              createdAt: timestampToIso(subDoc.createdAt) || nowIso,
              updatedAt: nowIso
            };

            batch.set(db.collection('subscriptions').doc(subDoc.id), subFirestorePayload, { merge: true });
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

        if (isSessionRevoked && userSessSnap?.exists) {
          const activeSessId = userSessSnap.data()?.activeSessionId as string | undefined;
          if (activeSessId) {
            batch.set(
              db.collection('sessions').doc(activeSessId),
              { status: 'revoked', revokedReason: 'Revoked by administrator' },
              { merge: true }
            );
          }
        }

        const auditEntry: AuditLog = {
          id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          userId: req.authUser!.uid,
          userName: req.authUser!.email || 'Owner Admin',
          action: 'USER_EDITED_BY_ADMIN',
          details: `Admin updated user ${targetUid} (role=${safeRole}, status=${safeSubStatus}, subsUpdated=${updatedSubscriptions.length}${
            isSessionRevoked ? ', session_revoked' : ''
          }).`,
          timestamp: nowIso
        };
        batch.set(db.collection('auditLogs').doc(auditEntry.id), auditEntry);
        await batch.commit();

        return res.json({
          success: true,
          user: userPayloadForResponse,
          subscription: persistedSubscription,
          updatedSubscriptions,
          revokedSubscriptionCount: safeSubStatus === 'pro' ? 0 : updatedSubscriptions.length
        });
      }

      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }

      if (cleanSubId) {
        const explicitMirrorSub = mirror.subscriptions.find(s => s.id === cleanSubId);
        if (explicitMirrorSub && explicitMirrorSub.userId && explicitMirrorSub.userId !== targetUid) {
          return res.status(403).json({
            error: 'SUBSCRIPTION_USER_MISMATCH',
            message: 'Subscription record does not belong to target user.'
          });
        }
      }

      const existing = mirror.users[targetUid];
      const existingEmail = typeof existing?.email === 'string' ? existing.email.trim() : '';
      const resolvedEmail = rawEmailInput ? rawEmailInput.toLowerCase().slice(0, 150) : existingEmail;
      const effectiveUserExpiresIso = cleanExpiresIso || existing?.subscriptionExpiresAt;
      const resolvedActivePackageId =
        typeof packageId === 'string' && packageId ? packageId : existing?.activePackageId;
      const resolvedActivePackageNameBn =
        typeof packageNameBn === 'string' && packageNameBn ? packageNameBn : existing?.activePackageNameBn;
      const resolvedActivePackageNameEn =
        typeof packageNameEn === 'string' && packageNameEn ? packageNameEn : existing?.activePackageNameEn;

      mirror.users[targetUid] = {
        ...(existing || { uid: targetUid, createdAt: nowIso }),
        uid: targetUid,
        name: cleanName,
        email: resolvedEmail,
        phone: cleanPhone,
        role: safeRole,
        subscriptionStatus: safeSubStatus,
        subscriptionExpiresAt: effectiveUserExpiresIso,
        activePackageId: resolvedActivePackageId,
        activePackageNameBn: resolvedActivePackageNameBn,
        activePackageNameEn: resolvedActivePackageNameEn
      };

      let mirrorSub: UserSubscription | null = null;
      const updatedSubscriptions: UserSubscription[] = [];

      if (safeSubStatus === 'pro') {
        const targetIdx = mirror.subscriptions.findIndex(s =>
          cleanSubId ? s.id === cleanSubId : s.userId === targetUid
        );
        if (targetIdx >= 0) {
          const prevSub = mirror.subscriptions[targetIdx];
          mirrorSub = {
            ...prevSub,
            studentName: cleanName,
            studentPhone: cleanPhone,
            ...(resolvedEmail ? { studentEmail: resolvedEmail } : {}),
            packageId: (typeof packageId === 'string' && packageId) || prevSub.packageId,
            packageNameBn: (typeof packageNameBn === 'string' && packageNameBn) || prevSub.packageNameBn,
            packageNameEn: (typeof packageNameEn === 'string' && packageNameEn) || prevSub.packageNameEn,
            status: 'active',
            expiresAt: cleanExpiresIso || prevSub.expiresAt
          };
          mirror.subscriptions[targetIdx] = mirrorSub;
        } else {
          const pkgMatch = mirror.packages.find(p => p.id === packageId) || mirror.packages[0];
          mirrorSub = {
            id: cleanSubId || `sub_admin_${targetUid}`,
            userId: targetUid,
            studentName: cleanName,
            studentPhone: cleanPhone,
            ...(resolvedEmail ? { studentEmail: resolvedEmail } : {}),
            packageId: pkgMatch.id,
            packageNameBn: (typeof packageNameBn === 'string' && packageNameBn) || pkgMatch.nameBn,
            packageNameEn: (typeof packageNameEn === 'string' && packageNameEn) || pkgMatch.nameEn,
            pricePaid: pkgMatch.price,
            paymentRequestId: `admin_grant_${Date.now()}`,
            paymentMethod: 'bKash',
            transactionId: `ADMIN_GRANT_${Date.now().toString().slice(-6)}`,
            activatedAt: nowIso,
            expiresAt: cleanExpiresIso || new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString(),
            validityType: pkgMatch.validityType,
            status: 'active',
            createdAt: nowIso
          };
          mirror.subscriptions.unshift(mirrorSub);
        }
        updatedSubscriptions.push(mirrorSub);
      } else {
        const nextSubStatus: 'expired' | 'cancelled' = safeSubStatus === 'expired' ? 'expired' : 'cancelled';
        for (let i = 0; i < mirror.subscriptions.length; i++) {
          const sub = mirror.subscriptions[i];
          if (sub.userId === targetUid && (sub.status === 'active' || (cleanSubId && sub.id === cleanSubId))) {
            const isPrimaryEdited = Boolean(cleanSubId && sub.id === cleanSubId);
            const updated: UserSubscription = {
              ...sub,
              studentName: isPrimaryEdited ? cleanName : sub.studentName,
              studentPhone: isPrimaryEdited ? cleanPhone : sub.studentPhone,
              ...(resolvedEmail ? { studentEmail: resolvedEmail } : {}),
              status: nextSubStatus,
              expiresAt: isPrimaryEdited && cleanExpiresIso ? cleanExpiresIso : sub.expiresAt
            };
            mirror.subscriptions[i] = updated;
            updatedSubscriptions.push(updated);
          }
        }
        mirrorSub =
          (cleanSubId ? updatedSubscriptions.find(s => s.id === cleanSubId) : undefined) ||
          updatedSubscriptions[0] ||
          null;
      }

      if (isSessionRevoked) {
        const sessId = mirror.userActiveSessions[targetUid];
        if (sessId && mirror.sessions[sessId]) {
          mirror.sessions[sessId].status = 'revoked';
          mirror.sessions[sessId].revokedReason = 'Revoked by administrator';
        }
      }

      return res.json({
        success: true,
        user: mirror.users[targetUid],
        subscription: mirrorSub,
        updatedSubscriptions,
        revokedSubscriptionCount: safeSubStatus === 'pro' ? 0 : updatedSubscriptions.length
      });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/users/update', err);
    }
  });

  // ---------------------------------------------------------
  // ADMIN QUESTIONS & EXAMS CRUD
  // (Owner Admin Only - exposes answer keys only here)
  // ---------------------------------------------------------
  app.get('/api/admin/questions', requireFirebaseAuth, requireOwnerAdmin, async (_req, res) => {
    try {
      const list = await getAllQuestionsAuthoritative(
        mirror,
        db,
        allowMemoryFallback,
        useFirestore(),
        { ttlMs: options?.questionBankCacheTtlMs }
      );
      return res.json({ questions: list });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/questions', err);
    }
  });

  app.post('/api/admin/questions', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const q = req.body as Partial<ServerQuestion> | undefined;
      const validSubjectIds = new Set(mirror.subjects.map(s => s.id));
      const cleanQuestionBn = typeof q?.questionBn === 'string' ? q.questionBn.trim() : '';
      const cleanOptionsBn = Array.isArray(q?.optionsBn)
        ? q.optionsBn.map(opt => (typeof opt === 'string' ? opt.trim() : ''))
        : [];
      const correctIdx = q?.correctOptionIndex;

      if (
        !q ||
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
        return res.status(400).json({
          error: 'INVALID_QUESTION',
          message:
            'Valid subjectId, questionBn (<= 1000 chars), 4 non-empty optionsBn, and integer correctOptionIndex (0-3) are required.'
        });
      }

      const cleanOptionsEn =
        Array.isArray(q.optionsEn) && q.optionsEn.length === 4 && q.optionsEn.every(opt => typeof opt === 'string' && opt.trim())
          ? q.optionsEn.map(opt => opt.trim())
          : cleanOptionsBn;

      const now = new Date().toISOString();
      const fullQ: ServerQuestion = {
        id:
          typeof q.id === 'string' && q.id.trim()
            ? q.id.trim().slice(0, 128)
            : `q_custom_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        subjectId: q.subjectId,
        topicId: typeof q.topicId === 'string' && q.topicId.trim() ? q.topicId.trim().slice(0, 64) : undefined,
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
        createdAt: typeof q.createdAt === 'string' && q.createdAt.trim() ? q.createdAt.trim() : now,
        updatedAt: now,
        createdBy:
          typeof q.createdBy === 'string' && q.createdBy.trim() ? q.createdBy.trim().slice(0, 100) : 'Owner Admin'
      };

      const versionPayload = createQuestionBankVersionPayload(now);
      if (useFirestore()) {
        const batch = db.batch();
        batch.set(db.collection('questions').doc(fullQ.id), sanitizeQuestionForClient(fullQ));
        batch.set(db.collection('questionKeys').doc(fullQ.id), {
          correctOptionIndex: fullQ.correctOptionIndex,
          explanationBn: fullQ.explanationBn || '',
          explanationEn: fullQ.explanationEn || '',
          legalReference: fullQ.legalReference || '',
          updatedAt: now
        });
        batch.set(
          db.collection('config').doc('questionBankVersion'),
          versionPayload,
          { merge: true }
        );
        const auditEntry: AuditLog = {
          id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          userId: req.authUser!.uid,
          userName: req.authUser!.email || 'Owner Admin',
          action: 'SAVE_QUESTION',
          details: `Saved question ${fullQ.id} (${fullQ.subjectId})`,
          timestamp: now
        };
        batch.set(db.collection('auditLogs').doc(auditEntry.id), auditEntry);
        await batch.commit();
        invalidateQuestionBankCache(db);
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        const existingIdx = mirror.questions.findIndex(item => item.id === fullQ.id);
        if (existingIdx >= 0) mirror.questions[existingIdx] = fullQ;
        else mirror.questions.unshift(fullQ);
      }
      return res.json({ success: true, question: fullQ, versionToken: versionPayload.versionToken });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/questions', err);
    }
  });

  app.post('/api/admin/questions/invalidate-cache', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const now = new Date().toISOString();
      const versionPayload = createQuestionBankVersionPayload(now);
      if (useFirestore()) {
        const auditEntry: AuditLog = {
          id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          userId: req.authUser!.uid,
          userName: req.authUser!.email || 'Owner Admin',
          action: 'INVALIDATE_QUESTION_CACHE',
          details: `Owner invalidated question bank cache (token: ${versionPayload.versionToken})`,
          timestamp: now
        };
        const batch = db.batch();
        batch.set(db.collection('config').doc('questionBankVersion'), versionPayload, { merge: true });
        batch.set(db.collection('auditLogs').doc(auditEntry.id), auditEntry);
        await batch.commit();
        invalidateQuestionBankCache(db);
        return res.json({ success: true, version: versionPayload });
      }
      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }
      invalidateQuestionBankCache(db);
      return res.json({ success: true, version: versionPayload });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/questions/invalidate-cache', err);
    }
  });

  app.delete('/api/admin/questions/:id', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      if (!id || id.length > 128) {
        return res.status(400).json({ error: 'INVALID_REQUEST', message: 'Valid questionId is required.' });
      }
      const now = new Date().toISOString();
      const versionPayload = createQuestionBankVersionPayload(now);
      if (useFirestore()) {
        const batch = db.batch();
        batch.delete(db.collection('questions').doc(id));
        batch.delete(db.collection('questionKeys').doc(id));
        batch.set(
          db.collection('config').doc('questionBankVersion'),
          versionPayload,
          { merge: true }
        );
        const auditEntry: AuditLog = {
          id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          userId: req.authUser!.uid,
          userName: req.authUser!.email || 'Owner Admin',
          action: 'DELETE_QUESTION',
          details: `Deleted question ${id}`,
          timestamp: now
        };
        batch.set(db.collection('auditLogs').doc(auditEntry.id), auditEntry);
        await batch.commit();
        invalidateQuestionBankCache(db);
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        mirror.questions = mirror.questions.filter(q => q.id !== id);
      }
      return res.json({ success: true, versionToken: versionPayload.versionToken });
    } catch (err) {
      return sendRouteError(res, 'DELETE /api/admin/questions/:id', err);
    }
  });


  app.post('/api/admin/exams/save', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const exam = req.body as Exam;
      if (!exam || !exam.id) {
        return res.status(400).json({ error: 'INVALID_EXAM' });
      }
      if ((exam.type as string) === 'free_demo') {
        return res.status(400).json({
          error: 'INVALID_EXAM_TYPE',
          message: 'Free Demo exams are no longer supported.'
        });
      }
      const cleanId = String(exam.id).trim();
      const existing = await getAuthoritativeExam(
        cleanId,
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      const nextIsActive =
        exam.isActive !== undefined ? Boolean(exam.isActive) : Boolean(existing?.isActive);
      const willBeLive = nextIsActive && exam.published !== false;
      const now = new Date().toISOString();
      const existingLiveDate =
        typeof existing?.liveDate === 'string' && existing.liveDate.trim()
          ? existing.liveDate.trim()
          : undefined;
      const resolvedLiveDate = existingLiveDate || (willBeLive ? now : undefined);

      const normalized: Exam = {
        ...exam,
        id: cleanId,
        isPaid: true,
        isActive: nextIsActive,
        scheduledDate: exam.scheduledDate || undefined,
        ...(resolvedLiveDate ? { liveDate: resolvedLiveDate } : {}),
        isDeleted: false
      };

      if (useFirestore()) {
        const batch = db.batch();
        batch.set(
          db.collection('exams').doc(normalized.id),
          {
            ...normalized,
            scheduledDate: normalized.scheduledDate ?? null,
            liveDate: normalized.liveDate ?? null,
            isDeleted: false,
            updatedAt: now
          },
          { merge: true }
        );
        const auditEntry: AuditLog = {
          id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          userId: req.authUser!.uid,
          userName: req.authUser!.email || 'Owner Admin',
          action: 'SAVE_EXAM',
          details: `Saved exam ${normalized.id} (isActive=${normalized.isActive}, isPaid=${normalized.isPaid}, liveDate=${normalized.liveDate || 'none'})`,
          timestamp: now
        };
        batch.set(db.collection('auditLogs').doc(auditEntry.id), auditEntry);
        await batch.commit();
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        const idx = mirror.exams.findIndex(e => e.id === normalized.id);
        if (idx >= 0) mirror.exams[idx] = normalized;
        else mirror.exams.unshift(normalized);
      }
      if (!willBeLive) {
        await pruneExamFromTrialConfigExpress({
          examId: normalized.id,
          updatedBy: req.authUser!.email || req.authUser!.uid,
          mirror,
          db,
          useFirestoreDb: useFirestore(),
          allowMemoryFallback
        }).catch(() => undefined);
      }

      return res.json({ success: true, exam: normalized });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/exams/save', err);
    }
  });

  app.get('/api/admin/exams', requireFirebaseAuth, requireOwnerAdmin, async (_req, res) => {
    try {
      const merged = new Map<string, Exam>();
      for (const s of [...INITIAL_EXAMS, ...SUBJECT_PRACTICE_TESTS]) {
        merged.set(s.id, s);
      }
      const attemptsByExam = new Map<string, Array<{ status: string; score?: number; passed?: boolean }>>();

      if (useFirestore()) {
        const [examSnap, attemptSnap, resSnap] = await Promise.all([
          db.collection('exams').get(),
          db.collection('examAttempts').get().catch(() => null),
          db.collection('examResults').get().catch(() => null)
        ]);
        examSnap.forEach(d => {
          const e = d.data() as Exam;
          merged.set(d.id, {
            ...e,
            id: d.id,
            isActive: e.isActive !== undefined ? Boolean(e.isActive) : !e.isPaid,
            isDeleted: Boolean(e.isDeleted)
          });
        });
        const resultByAttempt = new Map<string, { finalScore: number; passed: boolean }>();
        resSnap?.forEach(d => {
          const r = d.data() as ExamResult;
          if (r.attemptId) {
            resultByAttempt.set(r.attemptId, {
              finalScore: Number(r.finalScore ?? 0),
              passed: Boolean(r.passed)
            });
          }
        });
        attemptSnap?.forEach(d => {
          const a = d.data() as ExamAttempt;
          if (!a.examId) return;
          const resMeta = resultByAttempt.get(d.id);
          const list = attemptsByExam.get(a.examId) || [];
          list.push({
            status: a.status,
            ...(resMeta ? { score: resMeta.finalScore, passed: resMeta.passed } : {})
          });
          attemptsByExam.set(a.examId, list);
        });
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        for (const e of mirror.exams) {
          merged.set(e.id, e);
        }
        const resultByAttempt = new Map<string, { finalScore: number; passed: boolean }>();
        for (const r of mirror.examResults) {
          if (r.attemptId) {
            resultByAttempt.set(r.attemptId, {
              finalScore: Number(r.finalScore ?? 0),
              passed: Boolean(r.passed)
            });
          }
        }
        for (const a of Object.values(mirror.examAttempts)) {
          const resMeta = resultByAttempt.get(a.id);
          const list = attemptsByExam.get(a.examId) || [];
          list.push({
            status: a.status,
            ...(resMeta ? { score: resMeta.finalScore, passed: resMeta.passed } : {})
          });
          attemptsByExam.set(a.examId, list);
        }
      }

      const examsWithStats: AdminExamWithStats[] = Array.from(merged.values())
        .filter(e => (e.type as string) !== 'free_demo')
        .map(e => {
          const rows = attemptsByExam.get(e.id) || [];
          const completed = rows.filter(r => r.status === 'submitted' || r.status === 'timed_out');
          const scored = rows.filter(r => typeof r.score === 'number');
          const avgScore =
            scored.length > 0
              ? Math.round((scored.reduce((s, r) => s + Number(r.score || 0), 0) / scored.length) * 100) / 100
              : 0;
          const passRate =
            scored.length > 0
              ? Math.round((scored.filter(r => r.passed).length / scored.length) * 100)
              : 0;
          const highestScore =
            scored.length > 0 ? Math.max(...scored.map(r => Number(r.score || 0))) : 0;

          return {
            ...e,
            stats: {
              totalAttempts: rows.length,
              completedCount: rows.filter(r => r.status === 'submitted').length,
              inProgressCount: rows.filter(r => r.status === 'in_progress').length,
              timedOutCount: rows.filter(r => r.status === 'timed_out').length,
              avgScore,
              passRate,
              highestScore
            }
          };
        });

      examsWithStats.sort((a, b) => {
        if (Boolean(a.isDeleted) !== Boolean(b.isDeleted)) return a.isDeleted ? 1 : -1;
        if (a.type === 'full_mock' && b.type !== 'full_mock') return -1;
        if (a.type !== 'full_mock' && b.type === 'full_mock') return 1;
        return String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''));
      });

      return res.json({ exams: examsWithStats });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/exams', err);
    }
  });

  app.get('/api/admin/exams/:id/attempts', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const examId = decodeURIComponent(String(req.params.id || '')).trim();
      const rawAttempts: ExamAttempt[] = [];
      const resultMap = new Map<string, ExamResult>();
      const profMap = new Map<string, { email?: string; studentId?: string }>();

      if (useFirestore()) {
        const [aSnap, rSnap, pSnap] = await Promise.all([
          db.collection('examAttempts').where('examId', '==', examId).get(),
          db.collection('examResults').where('examId', '==', examId).get().catch(() => null),
          db.collection('studentProfiles').get().catch(() => null)
        ]);
        aSnap.forEach(d => rawAttempts.push({ ...(d.data() as ExamAttempt), id: d.id }));
        rSnap?.forEach(d => {
          const r = d.data() as ExamResult;
          if (r.attemptId) resultMap.set(r.attemptId, r);
        });
        pSnap?.forEach(d => {
          const p = d.data() as Record<string, unknown>;
          profMap.set(d.id, {
            email: typeof p.email === 'string' ? p.email : undefined,
            studentId: typeof p.studentId === 'string' ? p.studentId : undefined
          });
        });
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        Object.values(mirror.examAttempts)
          .filter(a => a.examId === examId)
          .forEach(a => rawAttempts.push(a));
        mirror.examResults
          .filter(r => r.examId === examId)
          .forEach(r => {
            if (r.attemptId) resultMap.set(r.attemptId, r);
          });
        Object.values(mirror.studentProfiles).forEach(p => {
          profMap.set(p.uid, { email: p.email, studentId: p.studentId });
        });
      }

      const attempts: AdminExamAttemptSummary[] = rawAttempts
        .map(a => {
          const r = resultMap.get(a.id);
          const p = profMap.get(a.userId);
          return {
            attemptId: a.id,
            examId: a.examId,
            userId: a.userId,
            studentName: a.studentName || 'শিক্ষার্থী',
            ...(p?.email ? { studentEmail: p.email } : {}),
            ...(p?.studentId ? { studentId: p.studentId } : {}),
            status: a.status,
            startTime: a.startTime,
            ...(a.submittedTime || r?.submittedAt ? { submittedTime: a.submittedTime || r?.submittedAt } : {}),
            ...(r ? { finalScore: r.finalScore, totalQuestions: r.totalQuestions, percentage: r.percentage, passed: r.passed, timeSpentSeconds: r.timeSpentSeconds } : {})
          };
        })
        .sort((a, b) => Date.parse(b.startTime) - Date.parse(a.startTime));

      return res.json({ examId, attempts });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/exams/:id/attempts', err);
    }
  });

  app.post('/api/admin/exams/:id/restore', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const targetId = decodeURIComponent(String(req.params.id || '')).trim();
      const existing = await getAuthoritativeExam(
        targetId,
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      if (!existing) {
        return res.status(404).json({ error: 'EXAM_NOT_FOUND', message: 'Exam not found.' });
      }
      const nowIso = new Date().toISOString();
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

      if (useFirestore()) {
        const batch = db.batch();
        batch.set(db.collection('exams').doc(targetId), restoredExam, { merge: true });
        const auditEntry: AuditLog = {
          id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          userId: req.authUser!.uid,
          userName: req.authUser!.email || 'Owner Admin',
          action: 'RESTORE_EXAM',
          details: `Restored exam ${targetId} from Trash`,
          timestamp: nowIso
        };
        batch.set(db.collection('auditLogs').doc(auditEntry.id), auditEntry);
        await batch.commit();
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        const idx = mirror.exams.findIndex(e => e.id === targetId);
        if (idx >= 0) mirror.exams[idx] = restoredExam;
        else mirror.exams.unshift(restoredExam);
      }

      return res.json({ success: true, exam: restoredExam });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/exams/:id/restore', err);
    }
  });

  const handleSoftDeleteExam = async (req: AuthenticatedRequest, res: Response) => {
    try {
      const targetId = decodeURIComponent(String(req.params.id || '')).trim();
      if (!targetId) {
        return res.status(400).json({ error: 'INVALID_EXAM_ID', message: 'Valid exam id is required.' });
      }
      const permanent = req.query.permanent === 'true';
      const confirm = req.query.confirm === 'true';
      const existing = await getAuthoritativeExam(
        targetId,
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      if (!existing) {
        return res.status(404).json({ error: 'EXAM_NOT_FOUND', message: 'Exam not found or already deleted.' });
      }

      const nowIso = new Date().toISOString();
      const actor = req.authUser!.email || req.authUser!.uid;

      if (permanent) {
        if (!confirm) {
          return res.status(400).json({
            error: 'CONFIRMATION_REQUIRED',
            message: 'Permanent delete requires explicit confirmation (?permanent=true&confirm=true).'
          });
        }
        let hasInProgress = false;
        if (useFirestore()) {
          const inProgSnap = await db
            .collection('examAttempts')
            .where('examId', '==', targetId)
            .where('status', '==', 'in_progress')
            .limit(1)
            .get();
          hasInProgress = !inProgSnap.empty;
        } else {
          hasInProgress = Object.values(mirror.examAttempts).some(
            a => a.examId === targetId && a.status === 'in_progress'
          );
        }
        if (hasInProgress) {
          return res.status(409).json({
            error: 'ACTIVE_ATTEMPTS_EXIST',
            message: 'এই পরীক্ষায় বর্তমানে চলমান (in-progress) পরীক্ষা রয়েছে। স্থায়ীভাবে মুছে ফেলা যাবে না।'
          });
        }

        if (useFirestore()) {
          const batch = db.batch();
          batch.delete(db.collection('exams').doc(targetId));
          const auditEntry: AuditLog = {
            id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            userId: req.authUser!.uid,
            userName: actor,
            action: 'PERMANENT_DELETE_EXAM',
            details: `Permanently deleted exam metadata ${targetId} (old examResults & leaderboard preserved)`,
            timestamp: nowIso
          };
          batch.set(db.collection('auditLogs').doc(auditEntry.id), auditEntry);
          await batch.commit();
        } else {
          if (!allowMemoryFallback) {
            return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
          }
          mirror.exams = mirror.exams.filter(e => e.id !== targetId);
          mirror.auditLogs.unshift({
            id: `log_${Date.now()}`,
            userId: req.authUser!.uid,
            userName: actor,
            action: 'PERMANENT_DELETE_EXAM',
            details: `Permanently deleted exam metadata ${targetId} (old examResults & leaderboard preserved)`,
            timestamp: nowIso
          });
        }

        await pruneExamFromTrialConfigExpress({
          examId: targetId,
          updatedBy: actor,
          mirror,
          db,
          useFirestoreDb: useFirestore(),
          allowMemoryFallback
        }).catch(() => undefined);

        return res.json({ success: true, examId: targetId, permanent: true });
      }

      if (existing.isDeleted) {
        return res.status(404).json({ error: 'EXAM_NOT_FOUND', message: 'Exam not found or already deleted.' });
      }
      const deletedBy = actor;
      const softDeletedExam: Exam = {
        ...existing,
        id: targetId,
        isDeleted: true,
        deletedAt: nowIso,
        deletedBy,
        isActive: false,
        published: false,
        updatedAt: nowIso
      };

      if (useFirestore()) {
        const batch = db.batch();
        batch.set(
          db.collection('exams').doc(targetId),
          {
            ...softDeletedExam,
            isDeleted: true,
            deletedAt: nowIso,
            deletedBy,
            isActive: false,
            published: false,
            updatedAt: nowIso
          },
          { merge: true }
        );
        const auditEntry: AuditLog = {
          id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          userId: req.authUser!.uid,
          userName: deletedBy,
          action: 'SOFT_DELETE_EXAM',
          details: `Soft-deleted exam ${targetId} (history/attempts/leaderboard preserved)`,
          timestamp: nowIso
        };
        batch.set(db.collection('auditLogs').doc(auditEntry.id), auditEntry);
        await batch.commit();
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        const idx = mirror.exams.findIndex(e => e.id === targetId);
        if (idx >= 0) mirror.exams[idx] = softDeletedExam;
        else mirror.exams.push(softDeletedExam);
        mirror.auditLogs.unshift({
          id: `log_${Date.now()}`,
          userId: req.authUser!.uid,
          userName: deletedBy,
          action: 'SOFT_DELETE_EXAM',
          details: `Soft-deleted exam ${targetId} (history/attempts/leaderboard preserved)`,
          timestamp: nowIso
        });
      }

      await pruneExamFromTrialConfigExpress({
        examId: targetId,
        updatedBy: deletedBy,
        mirror,
        db,
        useFirestoreDb: useFirestore(),
        allowMemoryFallback
      }).catch(() => undefined);

      return res.json({
        success: true,
        examId: targetId,
        isDeleted: true,
        deletedAt: nowIso,
        exam: softDeletedExam
      });
    } catch (err) {
      return sendRouteError(res, 'SOFT_DELETE_EXAM', err);
    }
  };

  app.post('/api/admin/exams/:id/delete', requireFirebaseAuth, requireOwnerAdmin, handleSoftDeleteExam);
  app.delete('/api/admin/exams/:id', requireFirebaseAuth, requireOwnerAdmin, handleSoftDeleteExam);

  app.post('/api/admin/migrate-timestamps', requireFirebaseAuth, requireOwnerAdmin, async (_req, res) => {
    try {
      if (!useFirestore()) {
        return res.status(isProductionMode ? 503 : 200).json({
          success: false,
          persistenceMode: isProductionMode ? 'unavailable' : persistenceState.mode,
          message: 'Firestore Admin IAM is not attached in this environment. Use migration script with service account or Cloud Run.'
        });
      }
      const summary = await migrateAllSubscriptionTimestampsAdmin();
      return res.json({ success: true, ...summary });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/migrate-timestamps', err);
    }
  });

  app.post('/api/admin/import-questions-to-firestore', requireFirebaseAuth, requireOwnerAdmin, async (_req, res) => {
    try {
      if (!useFirestore()) {
        return res.status(isProductionMode ? 503 : 200).json({
          success: false,
          persistenceMode: isProductionMode ? 'unavailable' : persistenceState.mode,
          message: 'Firestore Admin IAM is not attached in this environment. Use import script with service account or Cloud Run.'
        });
      }
      const summary = await importMissingDataToFirestoreAdmin(mirror);
      return res.json({ success: true, ...summary });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/import-questions-to-firestore', err);
    }
  });

  // ---------------------------------------------------------
  // SUBSCRIPTIONS & ADMIN STATS (Authoritative Firestore Reads)
  // ---------------------------------------------------------
  app.get('/api/admin/subscriptions', requireFirebaseAuth, requireOwnerAdmin, async (_req, res) => {
    try {
      const now = Date.now();
      let subList: UserSubscription[];
      const userEmailMap = new Map<string, string>();
      if (useFirestore()) {
        const snap = await db.collection('subscriptions').get();
        subList = snap.docs.map(d => {
          const raw = d.data() as Record<string, unknown>;
          return {
            ...(raw as Omit<UserSubscription, 'id'>),
            id: d.id,
            activatedAt: timestampToIso(raw.activatedAt) || new Date().toISOString(),
            expiresAt: timestampToIso(raw.expiresAt) || new Date(0).toISOString(),
            createdAt: timestampToIso(raw.createdAt) || new Date().toISOString()
          };
        });

        const uniqueUids = Array.from(
          new Set(subList.map(s => (typeof s.userId === 'string' ? s.userId.trim() : '')).filter(Boolean))
        );
        for (let i = 0; i < uniqueUids.length; i += 50) {
          const chunk = uniqueUids.slice(i, i + 50);
          const userSnaps = await Promise.all(
            chunk.map(uid => db.collection('users').doc(uid).get())
          ).catch(() => []);
          for (const uSnap of userSnaps) {
            if (uSnap.exists) {
              const emailVal = uSnap.data()?.email;
              if (typeof emailVal === 'string' && emailVal.trim()) {
                userEmailMap.set(uSnap.id, emailVal.trim());
              }
            }
          }
        }
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        subList = mirror.subscriptions;
        for (const [uid, u] of Object.entries(mirror.users)) {
          if (typeof u.email === 'string' && u.email.trim()) {
            userEmailMap.set(uid, u.email.trim());
          }
        }
      }

      const mapped = subList.map(s => {
        const expMs = new Date(s.expiresAt).getTime();
        const isExpired = isNaN(expMs) || expMs <= now;
        const daysRemaining = isNaN(expMs) ? 0 : Math.max(0, Math.ceil((expMs - now) / (1000 * 60 * 60 * 24)));
        const rawStudentEmail =
          typeof s.studentEmail === 'string' && s.studentEmail.trim() ? s.studentEmail.trim() : '';
        const resolvedStudentEmail = userEmailMap.get(String(s.userId || '').trim()) || rawStudentEmail;
        return {
          ...s,
          ...(resolvedStudentEmail ? { studentEmail: resolvedStudentEmail } : {}),
          status: isExpired && s.status === 'active' ? ('expired' as const) : s.status,
          daysRemaining
        };
      });
      mapped.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      return res.json({ subscriptions: mapped });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/subscriptions', err);
    }
  });

  app.get('/api/subscriptions/active/:userId', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const { userId } = req.params;
      if (userId !== req.authUser!.uid && !isOwnerUser(req.authUser)) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Cannot access another user subscription.' });
      }
      const requestedUid = String(userId);
      const [subStatus, complimentaryAccess, freeTrial] = await Promise.all([
        checkUserHasActiveSubscription(
          requestedUid,
          mirror,
          db,
          allowMemoryFallback,
          useFirestore()
        ),
        getComplimentaryAccessForUserExpress({
          uid: requestedUid,
          mirror,
          db,
          allowMemoryFallback,
          useFirestoreDb: useFirestore()
        }),
        requestedUid === req.authUser!.uid
          ? getFreeTrialStatusExpress({
              uid: requestedUid,
              isOwner: isOwnerUser(req.authUser),
              mirror,
              db,
              allowMemoryFallback,
              useFirestoreDb: useFirestore()
            })
          : Promise.resolve(undefined)
      ]);
      if (!subStatus.active || !subStatus.activeSubscription) {
        return res.json({
          hasActiveSubscription: false,
          status: subStatus.active ? 'pro' : 'free',
          activeSubscription: null,
          complimentaryAccess,
          ...(freeTrial ? { freeTrial } : {})
        });
      }
      const daysRemaining = Math.max(
        0,
        Math.ceil((new Date(subStatus.activeSubscription.expiresAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
      );
      return res.json({
        hasActiveSubscription: true,
        status: 'pro',
        activeSubscription: subStatus.activeSubscription,
        daysRemaining,
        complimentaryAccess,
        ...(freeTrial ? { freeTrial } : {})
      });
    } catch (err) {
      return sendRouteError(res, 'GET /api/subscriptions/active/:userId', err);
    }
  });

  // ---------------------------------------------------------
  // OWNER ADMIN STUDENT SEARCH & COMPLIMENTARY PACKAGE ACCESS
  // ---------------------------------------------------------
  const MAX_COMPLIMENTARY_DAYS_EXPRESS = 1825;

  const parseComplimentaryDaysExpress = (raw: unknown, fieldName: string): number => {
    const num = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
    if (!Number.isFinite(num) || !Number.isInteger(num) || num < 1 || num > MAX_COMPLIMENTARY_DAYS_EXPRESS) {
      throw new HttpError(
        400,
        'INVALID_DURATION_DAYS',
        `${fieldName} must be a whole number between 1 and ${MAX_COMPLIMENTARY_DAYS_EXPRESS} days.`
      );
    }
    return num;
  };

  const resolveComplimentaryPkgMetaExpress = async (
    packageId: ComplimentaryCanonicalPackageId
  ): Promise<{ nameBn: string; nameEn: string }> => {
    const baseline = INITIAL_PACKAGES.find(p => p.id === packageId);
    if (useFirestore()) {
      const snap = await db.collection('packages').doc(packageId).get().catch(() => null);
      if (snap?.exists) {
        const d = snap.data() || {};
        return {
          nameBn: (typeof d.nameBn === 'string' && d.nameBn.trim()) || baseline?.nameBn || packageId,
          nameEn: (typeof d.nameEn === 'string' && d.nameEn.trim()) || baseline?.nameEn || packageId
        };
      }
    } else if (allowMemoryFallback) {
      const memPkg = mirror.packages.find(p => p.id === packageId);
      if (memPkg) return { nameBn: memPkg.nameBn, nameEn: memPkg.nameEn };
    }
    return {
      nameBn: baseline?.nameBn || packageId,
      nameEn: baseline?.nameEn || packageId
    };
  };

  const resolveRegisteredStudentExpress = async (
    targetUserId: string
  ): Promise<{ uid: string; name: string; email: string; phone: string }> => {
    if (useFirestore()) {
      const [userSnap, trialSnap, subSnap, paySnap, resSnap] = await Promise.all([
        db.collection('users').doc(targetUserId).get().catch(() => null),
        db.collection('freeTrials').doc(targetUserId).get().catch(() => null),
        db.collection('subscriptions').where('userId', '==', targetUserId).limit(1).get().catch(() => null),
        db.collection('paymentRequests').where('userId', '==', targetUserId).limit(1).get().catch(() => null),
        db.collection('examResults').where('userId', '==', targetUserId).limit(1).get().catch(() => null)
      ]);

      if (userSnap?.exists) {
        const u = userSnap.data() || {};
        const t = trialSnap?.exists ? trialSnap.data() || {} : {};
        return {
          uid: targetUserId,
          name: String(u.name || u.displayName || 'শিক্ষার্থী'),
          email: String(u.email || t.normalizedEmail || ''),
          phone: String(u.phone || '')
        };
      }

      const firstSub = subSnap && !subSnap.empty ? subSnap.docs[0].data() : null;
      const firstPay = paySnap && !paySnap.empty ? paySnap.docs[0].data() : null;
      const firstRes = resSnap && !resSnap.empty ? resSnap.docs[0].data() : null;
      if (trialSnap?.exists || firstSub || firstPay || firstRes) {
        return {
          uid: targetUserId,
          name: String(firstPay?.userName || firstSub?.userName || firstRes?.userName || 'শিক্ষার্থী'),
          email: String(firstSub?.studentEmail || trialSnap?.data()?.normalizedEmail || ''),
          phone: String(firstPay?.userPhone || firstSub?.userPhone || '')
        };
      }

      const authRecord = await adminAuth.getUser(targetUserId).catch(() => null);
      if (authRecord) {
        return {
          uid: targetUserId,
          name: authRecord.displayName || 'শিক্ষার্থী',
          email: authRecord.email || '',
          phone: authRecord.phoneNumber || ''
        };
      }

      throw new HttpError(404, 'STUDENT_NOT_FOUND', 'Registered student account not found for this userId.');
    }

    if (!allowMemoryFallback) {
      throw new HttpError(503, 'FIRESTORE_UNAVAILABLE', 'Firestore required.');
    }

    const memUser = mirror.users[targetUserId];
    const memTrial = mirror.freeTrials[targetUserId];
    const memSub = mirror.subscriptions.find(s => s.userId === targetUserId);
    const memPay = mirror.paymentRequests.find(p => p.userId === targetUserId);
    const memRes = mirror.examResults.find(r => r.userId === targetUserId);
    const memComp = mirror.complimentaryAccess[targetUserId];

    if (memUser || memTrial || memSub || memPay || memRes || memComp) {
      const legacyStr = (obj: unknown, key: string): string =>
        obj && typeof obj === 'object' ? String((obj as Record<string, unknown>)[key] || '') : '';
      return {
        uid: targetUserId,
        name: String(
          memUser?.name ||
            memComp?.studentName ||
            memSub?.studentName ||
            legacyStr(memSub, 'userName') ||
            memPay?.studentName ||
            legacyStr(memPay, 'userName') ||
            memRes?.studentName ||
            legacyStr(memRes, 'userName') ||
            'শিক্ষার্থী'
        ),
        email: String(memUser?.email || memComp?.studentEmail || memTrial?.normalizedEmail || memSub?.studentEmail || ''),
        phone: String(
          memUser?.phone ||
            memComp?.studentPhone ||
            memSub?.studentPhone ||
            legacyStr(memSub, 'userPhone') ||
            memPay?.studentPhone ||
            legacyStr(memPay, 'userPhone') ||
            ''
        )
      };
    }

    throw new HttpError(404, 'STUDENT_NOT_FOUND', 'Registered student account not found for this userId.');
  };

  app.get('/api/admin/students/search', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const nowMs = Date.now();
      const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 50;
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 50;
      const legacyStr = (obj: unknown, key: string): string =>
        obj && typeof obj === 'object' ? String((obj as Record<string, unknown>)[key] || '') : '';

      const studentMap = new Map<string, AdminStudentSearchItem>();
      const upsertSeed = (uid: string, seed: Partial<AdminStudentSearchItem>) => {
        const cleanUid = uid.trim();
        if (!cleanUid || cleanUid === OWNER_ADMIN_UID) return;
        const existing = studentMap.get(cleanUid);
        if (!existing) {
          studentMap.set(cleanUid, {
            uid: cleanUid,
            ...(seed.studentId ? { studentId: seed.studentId } : {}),
            name: seed.name || 'শিক্ষার্থী',
            email: seed.email || '',
            phone: seed.phone || '',
            role: seed.role || 'student',
            registeredAt: seed.registeredAt ?? null,
            emailVerified: seed.emailVerified ?? null,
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
          if (seed.emailVerified !== undefined && seed.emailVerified !== null) {
            existing.emailVerified = seed.emailVerified;
          }
          if (seed.paidSubscription) existing.paidSubscription = seed.paidSubscription;
          if (seed.complimentaryAccess) existing.complimentaryAccess = seed.complimentaryAccess;
          if (seed.freeTrial) existing.freeTrial = seed.freeTrial;
        }
      };

      if (useFirestore()) {
        const [userSnap, profSnap, subSnap, compSnap, trialSnap, paySnap] = await Promise.all([
          db.collection('users').get().catch(() => null),
          db.collection('studentProfiles').get().catch(() => null),
          db.collection('subscriptions').get().catch(() => null),
          db.collection('complimentaryAccess').get().catch(() => null),
          db.collection('freeTrials').get().catch(() => null),
          db.collection('paymentRequests').get().catch(() => null)
        ]);
        userSnap?.forEach(d => {
          const u = d.data() || {};
          upsertSeed(d.id, {
            name: String(u.name || u.displayName || 'শিক্ষার্থী'),
            email: String(u.email || ''),
            phone: String(u.phone || ''),
            role: u.role === 'question_manager' ? 'question_manager' : 'student',
            registeredAt: timestampToIso(u.createdAt) ?? null
          });
        });
        profSnap?.forEach(d => {
          const p = d.data() || {};
          upsertSeed(d.id, {
            studentId: typeof p.studentId === 'string' ? p.studentId : undefined,
            name: typeof p.name === 'string' ? p.name : undefined,
            email: typeof p.email === 'string' ? p.email : undefined,
            phone: typeof p.phone === 'string' ? p.phone : undefined
          });
        });
        paySnap?.forEach(d => {
          const p = d.data() || {};
          if (typeof p.userId === 'string') {
            upsertSeed(p.userId, {
              name: String(p.studentName || p.userName || ''),
              phone: String(p.studentPhone || p.userPhone || '')
            });
          }
        });
        subSnap?.forEach(d => {
          const raw = d.data() || {};
          const uid = String(raw.userId || '').trim();
          if (!uid) return;
          const expIso = timestampToIso(raw.expiresAt) || new Date(0).toISOString();
          const sub: UserSubscription = {
            ...(raw as Omit<UserSubscription, 'id'>),
            id: d.id,
            activatedAt: timestampToIso(raw.activatedAt) || new Date(0).toISOString(),
            expiresAt: expIso,
            createdAt: timestampToIso(raw.createdAt) || new Date(0).toISOString()
          };
          upsertSeed(uid, {
            name: sub.studentName || legacyStr(raw, 'userName') || 'শিক্ষার্থী',
            email: sub.studentEmail || '',
            phone: sub.studentPhone || legacyStr(raw, 'userPhone') || ''
          });
          if (sub.status === 'active' && Date.parse(expIso) > nowMs) {
            const entry = studentMap.get(uid);
            if (entry) {
              const prevExp = entry.paidSubscription ? Date.parse(entry.paidSubscription.expiresAt) : 0;
              if (!entry.paidSubscription || Date.parse(expIso) > prevExp) entry.paidSubscription = sub;
            }
          }
        });
        trialSnap?.forEach(d => {
          const t = d.data() || {};
          const expIso = timestampToIso(t.expiresAt);
          const actIso = timestampToIso(t.activatedAt) || expIso;
          const regIso = timestampToIso(t.registeredAt) || actIso;
          if (expIso && actIso && regIso) {
            const expMs = Date.parse(expIso);
            const granted = t.trialGranted !== false;
            const active = granted && Number.isFinite(expMs) && expMs > nowMs;
            upsertSeed(d.id, {
              email: typeof t.normalizedEmail === 'string' ? t.normalizedEmail : '',
              freeTrial: {
                eligible: active,
                status: !granted ? 'ineligible' : active ? 'active' : 'expired',
                trialGranted: granted,
                registeredAt: regIso,
                activatedAt: actIso,
                expiresAt: expIso,
                durationHours: 72,
                remainingMs: active ? Math.max(0, expMs - nowMs) : 0,
                isExpired: !active,
                denialReason: typeof t.denialReason === 'string' ? t.denialReason : null
              }
            });
          }
        });
        compSnap?.forEach(d => {
          const norm = normalizeComplimentaryAccessDocExpress(d.data() || {}, d.id, nowMs);
          if (norm) {
            upsertSeed(norm.userId, {
              name: norm.studentName || 'শিক্ষার্থী',
              email: norm.studentEmail || '',
              phone: norm.studentPhone || '',
              complimentaryAccess: norm
            });
          }
        });
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        Object.values(mirror.users).forEach(u => {
          upsertSeed(u.uid, {
            name: u.name,
            email: u.email || '',
            phone: u.phone || '',
            role: u.role === 'question_manager' ? 'question_manager' : 'student',
            registeredAt: u.createdAt ?? null
          });
        });
        mirror.paymentRequests.forEach(p => {
          if (p.userId) {
            upsertSeed(p.userId, {
              name: p.studentName || legacyStr(p, 'userName'),
              phone: p.studentPhone || legacyStr(p, 'userPhone')
            });
          }
        });
        mirror.subscriptions.forEach(sub => {
          if (!sub.userId) return;
          upsertSeed(sub.userId, {
            name: sub.studentName || legacyStr(sub, 'userName'),
            email: sub.studentEmail || '',
            phone: sub.studentPhone || legacyStr(sub, 'userPhone')
          });
          if (sub.status === 'active' && Date.parse(sub.expiresAt) > nowMs) {
            const entry = studentMap.get(sub.userId);
            if (entry) {
              const prevExp = entry.paidSubscription ? Date.parse(entry.paidSubscription.expiresAt) : 0;
              if (!entry.paidSubscription || Date.parse(sub.expiresAt) > prevExp) entry.paidSubscription = sub;
            }
          }
        });
        Object.values(mirror.freeTrials).forEach(t => {
          const expMs = Date.parse(t.expiresAt);
          const active = t.trialGranted && Number.isFinite(expMs) && expMs > nowMs;
          const freeTrial: FreeTrialAccess = {
            eligible: active,
            status: !t.trialGranted ? 'ineligible' : active ? 'active' : 'expired',
            trialGranted: t.trialGranted,
            registeredAt: t.registeredAt,
            activatedAt: t.activatedAt,
            expiresAt: t.expiresAt,
            durationHours: 72,
            remainingMs: active ? Math.max(0, expMs - nowMs) : 0,
            isExpired: !active,
            denialReason: t.denialReason
          };
          upsertSeed(t.uid, { email: t.normalizedEmail, freeTrial });
        });
        Object.values(mirror.complimentaryAccess).forEach(c => {
          const norm = normalizeComplimentaryAccessDocExpress(
            c as unknown as Record<string, unknown>,
            c.userId,
            nowMs
          );
          if (norm) {
            upsertSeed(norm.userId, {
              name: norm.studentName,
              email: norm.studentEmail,
              phone: norm.studentPhone,
              complimentaryAccess: norm
            });
          }
        });
        Object.values(mirror.studentProfiles).forEach(p => {
          upsertSeed(p.uid, {
            studentId: p.studentId,
            name: p.name,
            email: p.email,
            phone: p.phone,
            registeredAt: p.registeredAt
          });
        });
      }

      // Include Firebase Authentication accounts even when no Firestore profile exists.
      let authPageToken: string | undefined;
      do {
        const authPage = await adminAuth.listUsers(1000, authPageToken);
        for (const authUser of authPage.users) {
          if (!authUser.uid || authUser.uid === OWNER_ADMIN_UID) continue;
          upsertSeed(authUser.uid, {
            name: authUser.displayName || 'শিক্ষার্থী',
            email: authUser.email || '',
            phone: authUser.phoneNumber || '',
            registeredAt: authUser.metadata.creationTime
              ? new Date(authUser.metadata.creationTime).toISOString()
              : null,
            emailVerified: authUser.emailVerified,
            role: 'student'
          });
        }
        authPageToken = authPage.pageToken;
      } while (authPageToken);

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
        students = students.filter(s => `${s.uid} ${s.studentId || ''} ${s.name} ${s.email} ${s.phone}`.toLowerCase().includes(rawQuery));
      }
      students.sort((a, b) => {
        const rank = (t: AdminStudentSearchItem['effectiveAccessSource']) =>
          t === 'complimentary' ? 0 : t === 'paid' ? 1 : t === 'free_trial' ? 2 : 3;
        const diff = rank(a.effectiveAccessSource) - rank(b.effectiveAccessSource);
        if (diff !== 0) return diff;
        return (a.name || a.email || a.uid).localeCompare(b.name || b.email || b.uid);
      });

      return res.json({ students: students.slice(0, limit), total: students.length });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/students/search', err);
    }
  });

  app.post('/api/admin/students/verify-email', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const targetUid = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
      if (!targetUid) {
        return res.status(400).json({
          success: false,
          message: 'A valid userId is required.'
        });
      }
      if (targetUid === OWNER_ADMIN_UID) {
        return res.status(400).json({
          success: false,
          message: 'Owner Admin account cannot be changed through this action.'
        });
      }

      const existingUser = await adminAuth.getUser(targetUid);
      if (existingUser.emailVerified) {
        return res.json({
          success: true,
          emailVerified: true,
          uid: existingUser.uid,
          email: existingUser.email || '',
          alreadyVerified: true
        });
      }

      const updatedUser = await adminAuth.updateUser(targetUid, {
        emailVerified: true
      });

      await recordAuditLog({
        id: `log_${Date.now()}_${targetUid}`,
        userId: req.authUser!.uid,
        userName: req.authUser!.email || 'Owner Admin',
        action: 'ADMIN_MANUAL_EMAIL_VERIFICATION',
        details: `Manually verified student email. UID: ${targetUid}; Email: ${updatedUser.email || ''}`,
        timestamp: new Date().toISOString()
      });

      return res.json({
        success: true,
        emailVerified: true,
        uid: updatedUser.uid,
        email: updatedUser.email || '',
        alreadyVerified: false
      });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/students/verify-email', err);
    }
  });

  app.get('/api/admin/complimentary-access', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const nowMs = Date.now();
      const filterUserId = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';
      let records: ComplimentaryPackageAccess[] = [];
      let auditLogs: ComplimentaryPackageAuditEntry[] = [];

      if (useFirestore()) {
        const [compSnap, auditSnap] = await Promise.all([
          db.collection('complimentaryAccess').get(),
          db.collection('complimentaryAuditLogs').get()
        ]);
        records = compSnap.docs
          .map(d => normalizeComplimentaryAccessDocExpress(d.data() || {}, d.id, nowMs))
          .filter((r): r is ComplimentaryPackageAccess => Boolean(r));
        auditLogs = auditSnap.docs
          .map(d => {
            const raw = d.data() || {};
            const pkgId = String(raw.packageId || '').trim();
            const action = String(raw.action || '').trim() as ComplimentaryPackageAuditEntry['action'];
            if (!isCanonicalComplimentaryPackageId(pkgId) || !['GRANT', 'REPLACE', 'EXTEND', 'REVOKE'].includes(action)) {
              return null;
            }
            const entry: ComplimentaryPackageAuditEntry = {
              id: d.id,
              userId: String(raw.userId || ''),
              studentName: String(raw.studentName || ''),
              studentEmail: String(raw.studentEmail || ''),
              action,
              packageId: pkgId as string,
              packageNameBn: String(raw.packageNameBn || pkgId),
              packageNameEn: String(raw.packageNameEn || pkgId),
              previousPackageId: isCanonicalComplimentaryPackageId(raw.previousPackageId)
                ? raw.previousPackageId
                : null,
              durationDays: Math.max(1, Number(raw.durationDays || 1)),
              startedAt: timestampToIso(raw.startedAt) || new Date(nowMs).toISOString(),
              expiresAt: timestampToIso(raw.expiresAt) || new Date(nowMs).toISOString(),
              previousExpiresAt: raw.previousExpiresAt ? timestampToIso(raw.previousExpiresAt) || null : null,
              actorUid: String(raw.actorUid || ''),
              actorEmail: String(raw.actorEmail || ''),
              reason: typeof raw.reason === 'string' ? raw.reason : null,
              notes: typeof raw.notes === 'string' ? raw.notes : null,
              timestamp: timestampToIso(raw.timestamp) || new Date(nowMs).toISOString()
            };
            return entry;
          })
          .filter((x): x is ComplimentaryPackageAuditEntry => x !== null);
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        records = Object.values(mirror.complimentaryAccess)
          .map(r => normalizeComplimentaryAccessDocExpress(r as unknown as Record<string, unknown>, r.userId, nowMs))
          .filter((r): r is ComplimentaryPackageAccess => Boolean(r));
        auditLogs = [...mirror.complimentaryAuditLogs];
      }

      if (filterUserId) {
        records = records.filter(r => r.userId === filterUserId);
        auditLogs = auditLogs.filter(a => a.userId === filterUserId);
      }

      records.sort((a, b) => {
        if (a.status === 'active' && b.status !== 'active') return -1;
        if (a.status !== 'active' && b.status === 'active') return 1;
        return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      });
      auditLogs.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

      return res.json({ records, auditLogs: auditLogs.slice(0, 300) });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/complimentary-access', err);
    }
  });

  app.post('/api/admin/complimentary-access/grant', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const body = (req.body || {}) as Record<string, unknown>;
      const targetUserId = typeof body.userId === 'string' ? body.userId.trim() : '';
      const packageId = typeof body.packageId === 'string' ? body.packageId.trim() : '';
      const mode = body.mode === 'replace' ? 'replace' : 'grant';
      const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';

      if (!targetUserId || targetUserId.length > 128) {
        return res.status(400).json({ error: 'INVALID_USER_ID', message: 'Valid student userId is required.' });
      }
      if (targetUserId === req.authUser!.uid || targetUserId === OWNER_ADMIN_UID) {
        return res.status(400).json({
          error: 'CANNOT_GRANT_TO_OWNER',
          message: 'Complimentary student access cannot be assigned to the Owner Admin account.'
        });
      }
      if (!isCanonicalComplimentaryPackageId(packageId)) {
        return res.status(400).json({
          error: 'INVALID_COMPLIMENTARY_PACKAGE',
          message: 'Package must be one of pkg_pro_mock, pkg_monthly, pkg_long_course, or pkg_exam_pass.'
        });
      }

      const durationDays = parseComplimentaryDaysExpress(body.durationDays, 'durationDays');
      const [student, pkgMeta, existing] = await Promise.all([
        resolveRegisteredStudentExpress(targetUserId),
        resolveComplimentaryPkgMetaExpress(packageId),
        getComplimentaryAccessForUserExpress({
          uid: targetUserId,
          mirror,
          db,
          allowMemoryFallback,
          useFirestoreDb: useFirestore(),
          nowMs
        })
      ]);

      if (isComplimentaryAccessActive(existing, nowMs) && mode !== 'replace') {
        return res.status(409).json({
          error: 'DUPLICATE_COMPLIMENTARY_ACCESS',
          message: 'This student already has an active complimentary package. Choose Replace or Extend instead.',
          existingAccess: existing
        });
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
        grantedByUid: req.authUser!.uid,
        grantedByEmail: req.authUser!.email || OWNER_ADMIN_EMAIL,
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
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email || OWNER_ADMIN_EMAIL,
        reason: action === 'REPLACE' ? 'Admin replaced active complimentary package' : null,
        notes: notes || null,
        timestamp: nowIso
      };

      const generalAuditId = `log_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
      const generalAudit: AuditLog = {
        id: generalAuditId,
        userId: req.authUser!.uid,
        userName: req.authUser!.email || 'Owner Admin',
        action: action === 'REPLACE' ? 'COMPLIMENTARY_PACKAGE_REPLACED' : 'COMPLIMENTARY_PACKAGE_GRANTED',
        details: `${action === 'REPLACE' ? 'Replaced' : 'Granted'} complimentary ${packageId} for ${student.name} (${targetUserId}) for ${durationDays} days until ${expiresAt}.`,
        timestamp: nowIso
      };

      if (useFirestore()) {
        const batch = db.batch();
        batch.set(db.collection('complimentaryAccess').doc(targetUserId), {
          ...record,
          durationDays: Math.trunc(record.durationDays),
          startedAt: isoToTimestamp(record.startedAt),
          expiresAt: isoToTimestamp(record.expiresAt),
          grantedAt: isoToTimestamp(record.grantedAt),
          updatedAt: isoToTimestamp(record.updatedAt),
          revokedAt: null
        });
        batch.set(db.collection('complimentaryAuditLogs').doc(compAuditId), {
          ...auditEntry,
          durationDays: Math.trunc(auditEntry.durationDays),
          startedAt: isoToTimestamp(auditEntry.startedAt),
          expiresAt: isoToTimestamp(auditEntry.expiresAt),
          previousExpiresAt: auditEntry.previousExpiresAt ? isoToTimestamp(auditEntry.previousExpiresAt) : null,
          timestamp: isoToTimestamp(auditEntry.timestamp)
        });
        batch.set(db.collection('auditLogs').doc(generalAuditId), generalAudit);
        await batch.commit();
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        mirror.complimentaryAccess[targetUserId] = record;
        mirror.complimentaryAuditLogs.unshift(auditEntry);
        mirror.auditLogs.unshift(generalAudit);
      }

      return res.json({ success: true, action, complimentaryAccess: record, auditEntry });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/complimentary-access/grant', err);
    }
  });

  app.post('/api/admin/complimentary-access/extend', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const body = (req.body || {}) as Record<string, unknown>;
      const targetUserId = typeof body.userId === 'string' ? body.userId.trim() : '';
      const requestedPkg = typeof body.packageId === 'string' ? body.packageId.trim() : '';
      const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';

      if (!targetUserId) {
        return res.status(400).json({ error: 'INVALID_USER_ID', message: 'Valid student userId is required.' });
      }
      if (requestedPkg && !isCanonicalComplimentaryPackageId(requestedPkg)) {
        return res.status(400).json({
          error: 'INVALID_COMPLIMENTARY_PACKAGE',
          message: 'Package must be one of pkg_pro_mock, pkg_monthly, pkg_long_course, or pkg_exam_pass.'
        });
      }
      const additionalDays = parseComplimentaryDaysExpress(body.additionalDays, 'additionalDays');

      const existing = await getComplimentaryAccessForUserExpress({
        uid: targetUserId,
        mirror,
        db,
        allowMemoryFallback,
        useFirestoreDb: useFirestore(),
        nowMs
      });

      if (!existing) {
        return res.status(404).json({
          error: 'COMPLIMENTARY_ACCESS_NOT_FOUND',
          message: 'No complimentary access record exists for this student.'
        });
      }
      if (existing.status === 'revoked') {
        return res.status(409).json({
          error: 'COMPLIMENTARY_ACCESS_REVOKED',
          message: 'Revoked complimentary access cannot be extended. Grant a fresh complimentary package instead.'
        });
      }

      const nextPackageId: ComplimentaryCanonicalPackageId = isCanonicalComplimentaryPackageId(requestedPkg)
        ? requestedPkg
        : existing.packageId;
      const pkgMeta = await resolveComplimentaryPkgMetaExpress(nextPackageId);

      const prevExpMs = Date.parse(existing.expiresAt);
      const baseMs = Number.isFinite(prevExpMs) ? Math.max(nowMs, prevExpMs) : nowMs;
      const nextExpMs = baseMs + additionalDays * 24 * 60 * 60 * 1000;
      const startedMs = Date.parse(existing.startedAt);
      const totalDurationDays = Math.max(
        1,
        Math.ceil((nextExpMs - (Number.isFinite(startedMs) ? startedMs : nowMs)) / (1000 * 60 * 60 * 24))
      );
      if (totalDurationDays > MAX_COMPLIMENTARY_DAYS_EXPRESS) {
        return res.status(400).json({
          error: 'DURATION_LIMIT_EXCEEDED',
          message: `Total complimentary duration cannot exceed ${MAX_COMPLIMENTARY_DAYS_EXPRESS} days.`
        });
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
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email || OWNER_ADMIN_EMAIL,
        reason: null,
        notes: notes || null,
        timestamp: nowIso
      };

      const generalAuditId = `log_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
      const generalAudit: AuditLog = {
        id: generalAuditId,
        userId: req.authUser!.uid,
        userName: req.authUser!.email || 'Owner Admin',
        action: 'COMPLIMENTARY_PACKAGE_EXTENDED',
        details: `Extended complimentary ${nextPackageId} for ${updated.studentName} (${targetUserId}) by ${additionalDays} days until ${expiresAt}.`,
        timestamp: nowIso
      };

      if (useFirestore()) {
        const batch = db.batch();
        batch.set(db.collection('complimentaryAccess').doc(targetUserId), {
          ...updated,
          durationDays: Math.trunc(updated.durationDays),
          startedAt: isoToTimestamp(updated.startedAt),
          expiresAt: isoToTimestamp(updated.expiresAt),
          grantedAt: isoToTimestamp(updated.grantedAt),
          updatedAt: isoToTimestamp(updated.updatedAt),
          revokedAt: null
        });
        batch.set(db.collection('complimentaryAuditLogs').doc(compAuditId), {
          ...auditEntry,
          durationDays: Math.trunc(auditEntry.durationDays),
          startedAt: isoToTimestamp(auditEntry.startedAt),
          expiresAt: isoToTimestamp(auditEntry.expiresAt),
          previousExpiresAt: auditEntry.previousExpiresAt ? isoToTimestamp(auditEntry.previousExpiresAt) : null,
          timestamp: isoToTimestamp(auditEntry.timestamp)
        });
        batch.set(db.collection('auditLogs').doc(generalAuditId), generalAudit);
        await batch.commit();
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        mirror.complimentaryAccess[targetUserId] = updated;
        mirror.complimentaryAuditLogs.unshift(auditEntry);
        mirror.auditLogs.unshift(generalAudit);
      }

      return res.json({ success: true, complimentaryAccess: updated, auditEntry });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/complimentary-access/extend', err);
    }
  });

  app.post('/api/admin/complimentary-access/revoke', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const body = (req.body || {}) as Record<string, unknown>;
      const targetUserId = typeof body.userId === 'string' ? body.userId.trim() : '';
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';

      if (!targetUserId) {
        return res.status(400).json({ error: 'INVALID_USER_ID', message: 'Valid student userId is required.' });
      }

      const existing = await getComplimentaryAccessForUserExpress({
        uid: targetUserId,
        mirror,
        db,
        allowMemoryFallback,
        useFirestoreDb: useFirestore(),
        nowMs
      });

      if (!existing) {
        return res.status(404).json({
          error: 'COMPLIMENTARY_ACCESS_NOT_FOUND',
          message: 'No complimentary access record exists for this student.'
        });
      }
      if (existing.status === 'revoked') {
        return res.status(409).json({
          error: 'ALREADY_REVOKED',
          message: 'This complimentary package access is already revoked.'
        });
      }

      const revoked: ComplimentaryPackageAccess = {
        ...existing,
        status: 'revoked',
        updatedAt: nowIso,
        revokedAt: nowIso,
        revokedByUid: req.authUser!.uid,
        revokedByEmail: req.authUser!.email || OWNER_ADMIN_EMAIL,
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
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email || OWNER_ADMIN_EMAIL,
        reason: revoked.revokeReason || null,
        notes: null,
        timestamp: nowIso
      };

      const generalAuditId = `log_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
      const generalAudit: AuditLog = {
        id: generalAuditId,
        userId: req.authUser!.uid,
        userName: req.authUser!.email || 'Owner Admin',
        action: 'COMPLIMENTARY_PACKAGE_REVOKED',
        details: `Revoked complimentary ${revoked.packageId} for ${revoked.studentName} (${targetUserId}). Reason: ${revoked.revokeReason}`,
        timestamp: nowIso
      };

      if (useFirestore()) {
        const batch = db.batch();
        batch.set(db.collection('complimentaryAccess').doc(targetUserId), {
          ...revoked,
          durationDays: Math.trunc(revoked.durationDays),
          startedAt: isoToTimestamp(revoked.startedAt),
          expiresAt: isoToTimestamp(revoked.expiresAt),
          grantedAt: isoToTimestamp(revoked.grantedAt),
          updatedAt: isoToTimestamp(revoked.updatedAt),
          revokedAt: isoToTimestamp(revoked.revokedAt)
        });
        batch.set(db.collection('complimentaryAuditLogs').doc(compAuditId), {
          ...auditEntry,
          durationDays: Math.trunc(auditEntry.durationDays),
          startedAt: isoToTimestamp(auditEntry.startedAt),
          expiresAt: isoToTimestamp(auditEntry.expiresAt),
          previousExpiresAt: auditEntry.previousExpiresAt ? isoToTimestamp(auditEntry.previousExpiresAt) : null,
          timestamp: isoToTimestamp(auditEntry.timestamp)
        });
        batch.set(db.collection('auditLogs').doc(generalAuditId), generalAudit);
        await batch.commit();
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        mirror.complimentaryAccess[targetUserId] = revoked;
        mirror.complimentaryAuditLogs.unshift(auditEntry);
        mirror.auditLogs.unshift(generalAudit);
      }

      return res.json({ success: true, complimentaryAccess: revoked, auditEntry });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/complimentary-access/revoke', err);
    }
  });

  app.get('/api/admin/dashboard-stats', requireFirebaseAuth, requireOwnerAdmin, async (_req, res) => {
    try {
      const now = Date.now();
      let payments: PaymentRequest[];
      let subs: UserSubscription[];
      let results: ExamResult[];
      const studentUserIds = new Set<string>();

      if (useFirestore()) {
        const [userSnap, paySnap, subSnap, resSnap] = await Promise.all([
          db.collection('users').get(),
          db.collection('paymentRequests').get(),
          db.collection('subscriptions').get(),
          db.collection('examResults').get()
        ]);
        userSnap.forEach(d => studentUserIds.add(d.id));
        payments = paySnap.docs.map(d => ({ id: d.id, ...(d.data() as Omit<PaymentRequest, 'id'>) }));
        subs = subSnap.docs.map(d => {
          const raw = d.data() as Record<string, unknown>;
          return {
            ...(raw as Omit<UserSubscription, 'id'>),
            id: d.id,
            activatedAt: timestampToIso(raw.activatedAt) || new Date().toISOString(),
            expiresAt: timestampToIso(raw.expiresAt) || new Date(0).toISOString(),
            createdAt: timestampToIso(raw.createdAt) || new Date().toISOString()
          };
        });
        results = resSnap.docs.map(d => ({ id: d.id, ...(d.data() as Omit<ExamResult, 'id'>) }));
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }
        payments = mirror.paymentRequests;
        subs = mirror.subscriptions;
        results = mirror.examResults;
        Object.keys(mirror.users).forEach(uid => studentUserIds.add(uid));
      }

      payments.forEach(p => { if (p.userId) studentUserIds.add(p.userId); });
      subs.forEach(s => { if (s.userId) studentUserIds.add(s.userId); });
      results.forEach(r => { if (r.userId) studentUserIds.add(r.userId); });

      const totalStudents = studentUserIds.size;
      const activeSubscribers = subs.filter(
        s => s.status === 'active' && new Date(s.expiresAt).getTime() > now
      ).length;
      const pendingPayments = payments.filter(p => p.status === 'pending').length;
      const approvedPayments = payments.filter(p => p.status === 'approved').length;
      const rejectedPayments = payments.filter(p => p.status === 'rejected').length;
      const expiredSubscriptions = subs.filter(
        s => s.status === 'expired' || new Date(s.expiresAt).getTime() <= now
      ).length;
      const totalVerifiedRevenue = payments
        .filter(p => p.status === 'approved')
        .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

      return res.json({
        totalStudents,
        activeSubscribers,
        pendingPayments,
        approvedPayments,
        rejectedPayments,
        expiredSubscriptions,
        totalVerifiedRevenue,
        totalExamsCompleted: results.length,
        monthlyRevenueReport: []
      });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/dashboard-stats', err);
    }
  });

  app.get('/api/admin/audit-logs', requireFirebaseAuth, requireOwnerAdmin, async (_req, res) => {
    try {
      if (useFirestore()) {
        const snap = await db.collection('auditLogs').get();
        const logs = snap.docs
          .map(d => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }))
          .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
          .slice(0, 200);
        return res.json({ auditLogs: logs });
      }
      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }
      return res.json({ auditLogs: mirror.auditLogs });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/audit-logs', err);
    }
  });

  // ---------------------------------------------------------
  // SERVER-SIDE EXAMINATION ENGINE (Atomic Transactions & Multi-Instance Safe)
  // ---------------------------------------------------------
  app.post('/api/exams/start', requireFirebaseAuth, examsStartRateLimiter, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const session = req.session;
      const { examId, studentName } = req.body || {};
      const targetUserId = req.authUser!.uid;
      const isOwner = isOwnerUser(req.authUser);

      if (!examId || typeof examId !== 'string') {
        return res.status(400).json({ error: 'INVALID_EXAM_ID', message: 'Valid examId is required.' });
      }

      const exam = await getAuthoritativeExam(
        examId,
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      if (!exam || exam.isDeleted || (exam.type as string) === 'free_demo') {
        return res.status(404).json({ error: 'EXAM_NOT_FOUND', message: 'Exam not found.' });
      }

      if (exam.type === 'custom_test' && !isOwner) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'অননুমোদিত: অ্যাডমিন ছাড়া কেউ কাস্টম টেস্ট নিতে পারবেন না।'
        });
      }

      if ((exam.isActive === false || exam.published === false) && !isOwner) {
        return res.status(403).json({
          error: 'EXAM_INACTIVE',
          message: 'এই পরীক্ষাটি এখনো অ্যাডমিন কর্তৃক চালু করা হয়নি।'
        });
      }

      let isTrialFullMockLaunch = false;
      let trialMaxAttempts = MAX_TRIAL_MODEL_TESTS;

      if (!isOwner) {
        const [{ access, subCheck }, trialStatus] = await Promise.all([
          resolveExpressPackageAccess(
            targetUserId,
            false,
            mirror,
            db,
            allowMemoryFallback,
            useFirestore()
          ),
          getTrialModelTestStatusExpress({
            uid: targetUserId,
            mirror,
            db,
            useFirestoreDb: useFirestore(),
            allowMemoryFallback
          })
        ]);
        const launchCheck = hasExamLaunchAccess(access, exam, trialStatus);
        if (!launchCheck.allowed) {
          if (launchCheck.reason === 'EXAM_INACTIVE') {
            return res.status(403).json({ error: 'EXAM_INACTIVE', message: 'এই পরীক্ষাটি এখনো অ্যাডমিন কর্তৃক চালু করা হয়নি।' });
          }
          if (launchCheck.reason === 'SUBJECT_LOCKED_IN_FREE_TOUR') {
            return res.status(403).json({
              error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
              message: getSubjectAccessDenialMessage(exam.subjectId, 'bn', access.accessLevel === 'free')
            });
          }
          if (launchCheck.reason === 'TRIAL_MODEL_TEST_LIMIT_REACHED') {
            return res.status(403).json({
              error: 'TRIAL_MODEL_TEST_LIMIT_REACHED',
              message: `ফ্রি অ্যাকাউন্টে সর্বোচ্চ ${trialStatus.maxAttempts}টি মডেল টেস্টে অংশগ্রহণের সীমা পূর্ণ হয়েছে। পরবর্তী মডেল টেস্ট আনলক করতে পেইড সাবস্ক্রিপশন গ্রহণ করুন।`
            });
          }
          return res.status(403).json({
            error: 'SUBSCRIPTION_REQUIRED',
            message: getPackageAccessDenialMessage('fullMock', 'bn', subCheck.active)
          });
        }
        isTrialFullMockLaunch = Boolean(access.accessLevel === 'free' && exam.type === 'full_mock');
        trialMaxAttempts = trialStatus.maxAttempts;
      }

      const loadExpressQuestionsForExam = async (targetQuestionIds?: string[]): Promise<Question[]> => {
        const effectiveExam =
          Array.isArray(targetQuestionIds) && targetQuestionIds.length > 0
            ? { ...exam, questionIds: targetQuestionIds }
            : exam;
        const isSnapshotExam =
          effectiveExam.questionSource === 'previous_year_snapshot' ||
          effectiveExam.questionSource === 'unified_snapshot';
        if (isSnapshotExam) {
          return loadExamSnapshotQuestionsExpress({
            examId: effectiveExam.id,
            expectedQuestionIds: effectiveExam.questionIds || [],
            mirror,
            db,
            useFirestoreDb: useFirestore(),
            allowMemoryFallback
          });
        }
        const allQuestions = await getSanitizedQuestionsAuthoritative(
          mirror,
          db,
          allowMemoryFallback,
          useFirestore(),
          { ttlMs: options?.questionBankCacheTtlMs }
        );
        return getQuestionsForExam(effectiveExam, allQuestions);
      };

      const isDesignatedLockedForStudent = isDesignatedFixedModelTest(exam) && !isOwner;
      const lockDocId = `${targetUserId}__${exam.id}`;
      const durationMinutes = exam.durationMinutes || 60;
      const now = new Date();
      const nowMs = now.getTime();
      const nowIso = now.toISOString();
      const deadline = new Date(nowMs + durationMinutes * 60 * 1000);

      if (useFirestore()) {
        const examQuestions = await loadExpressQuestionsForExam();
        const resolvedQuestionIds = examQuestions.map(q => q.id);

        const attempt: ExamAttempt = {
          id: `attempt_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
          examId: exam.id,
          userId: targetUserId,
          sessionId: session?.sessionId,
          studentName: String(studentName || req.authUser!.name || 'Student').slice(0, 100),
          startTime: nowIso,
          deadlineTime: deadline.toISOString(),
          status: 'in_progress',
          answers: {},
          flaggedQuestionIds: [],
          currentQuestionIndex: 0,
          lastSavedAt: nowIso
        };

        const auditEntry: AuditLog = {
          id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          userId: targetUserId,
          userName: attempt.studentName,
          action: 'START_EXAM',
          details: `Started authoritative exam "${exam.titleEn}" (${attempt.id})`,
          timestamp: nowIso
        };

        let acquiredTrialReservation = false;
        if (isTrialFullMockLaunch && !isDesignatedLockedForStudent) {
          const reservation = await acquireTrialExamReservationExpress({
            uid: targetUserId,
            examId: exam.id,
            attemptId: attempt.id,
            maxAttempts: trialMaxAttempts,
            mirror,
            db,
            useFirestoreDb: true,
            allowMemoryFallback
          });
          if (reservation.outcome === 'existing_in_progress' && reservation.attemptId) {
            const existingSnap = await db.collection('examAttempts').doc(reservation.attemptId).get();
            if (existingSnap.exists) {
              const existingAttempt = {
                id: existingSnap.id,
                ...(existingSnap.data() as Omit<ExamAttempt, 'id'> & { resolvedQuestionIds?: string[] })
              };
              const existingDeadlineMs = Date.parse(existingAttempt.deadlineTime);
              if (existingAttempt.status === 'in_progress' && (!Number.isFinite(existingDeadlineMs) || existingDeadlineMs > nowMs)) {
                const { resolvedQuestionIds: resumedIds, ...publicResumedAttempt } = existingAttempt;
                const resumedQuestions = await loadExpressQuestionsForExam(resumedIds);
                return res.json({
                  success: true,
                  resumed: true,
                  attempt: publicResumedAttempt,
                  exam: { ...exam, questionIds: resumedQuestions.map(q => q.id) },
                  questions: resumedQuestions.map(sanitizeQuestionForClient),
                  durationMinutes,
                  deadlineTime: publicResumedAttempt.deadlineTime
                });
              }
            }
          } else if (reservation.outcome === 'limit_reached') {
            return res.status(403).json({
              error: 'TRIAL_MODEL_TEST_LIMIT_REACHED',
              message: `ফ্রি অ্যাকাউন্টে সর্বোচ্চ ${trialMaxAttempts}টি মডেল টেস্টে অংশগ্রহণের সীমা পূর্ণ হয়েছে। পরবর্তী মডেল টেস্ট আনলক করতে পেইড সাবস্ক্রিপশন গ্রহণ করুন।`
            });
          } else if (reservation.outcome === 'already_used_this_exam') {
            return res.status(409).json({
              error: 'MODEL_TEST_ALREADY_ATTEMPTED',
              message: 'এই মডেল টেস্টটি ফ্রি কোটায় আপনি ইতিমধ্যে একবার দিয়েছেন।'
            });
          }
          acquiredTrialReservation = reservation.outcome === 'acquired';
        }

        if (isDesignatedLockedForStudent) {
          const txOutcome = await db.runTransaction(async (tx) => {
            const lockRef = db.collection('designatedModelTestLocks').doc(lockDocId);
            const resultsSnap = await tx.get(
              db
                .collection('examResults')
                .where('userId', '==', targetUserId)
                .where('examId', '==', exam.id)
                .limit(1)
            );
            if (!resultsSnap.empty) {
              return { kind: 'already_attempted' as const };
            }

            const lockSnap = await tx.get(lockRef);
            if (lockSnap.exists) {
              const lockData = lockSnap.data() as { attemptId?: string; status?: string };
              if (lockData.status !== 'in_progress' || !lockData.attemptId) {
                return { kind: 'already_attempted' as const };
              }
              const existingAttemptRef = db.collection('examAttempts').doc(lockData.attemptId);
              const existingAttemptSnap = await tx.get(existingAttemptRef);
              if (!existingAttemptSnap.exists) {
                return { kind: 'already_attempted' as const };
              }
              const existingAttemptRaw = existingAttemptSnap.data() as ExamAttempt & {
                resolvedQuestionIds?: string[];
              };
              const existingAttempt: ExamAttempt & { resolvedQuestionIds?: string[] } = {
                ...existingAttemptRaw,
                id: existingAttemptSnap.id
              };
              if (existingAttempt.status !== 'in_progress') {
                return { kind: 'already_attempted' as const };
              }
              const existingDeadlineMs = Date.parse(existingAttempt.deadlineTime);
              if (Number.isFinite(existingDeadlineMs) && existingDeadlineMs <= nowMs) {
                tx.update(existingAttemptRef, {
                  status: 'timed_out',
                  submittedTime: existingAttempt.submittedTime || nowIso,
                  lastSavedAt: nowIso
                });
                tx.update(lockRef, { status: 'timed_out', updatedAt: nowIso });
                return { kind: 'expired' as const };
              }
              return { kind: 'resumed' as const, existingAttempt };
            }

            tx.set(lockRef, {
              userId: targetUserId,
              examId: exam.id,
              attemptId: attempt.id,
              status: 'in_progress',
              createdAt: nowIso,
              updatedAt: nowIso
            });
            tx.set(db.collection('examAttempts').doc(attempt.id), {
              ...attempt,
              sessionId: attempt.sessionId || null,
              resolvedQuestionIds
            });
            tx.set(db.collection('auditLogs').doc(auditEntry.id), auditEntry);
            return { kind: 'created' as const };
          });

          if (txOutcome.kind === 'already_attempted' || txOutcome.kind === 'expired') {
            return res.status(409).json({
              error: 'MODEL_TEST_ALREADY_ATTEMPTED',
              message:
                'এই নির্ধারিত মডেল টেস্টটি আপনি ইতিমধ্যে একবার দিয়েছেন। প্রতিটি নির্ধারিত মডেল টেস্টে সর্বোচ্চ ১ বার অংশগ্রহণ করা যায়।'
            });
          }

          if (txOutcome.kind === 'resumed') {
            const { resolvedQuestionIds: resumedIds, ...publicResumedAttempt } = txOutcome.existingAttempt;
            const resumedQuestions = await loadExpressQuestionsForExam(resumedIds);
            return res.json({
              success: true,
              resumed: true,
              attempt: publicResumedAttempt,
              exam: {
                ...exam,
                questionIds: resumedQuestions.map(q => q.id)
              },
              questions: resumedQuestions.map(sanitizeQuestionForClient),
              durationMinutes,
              deadlineTime: publicResumedAttempt.deadlineTime
            });
          }
          if (isTrialFullMockLaunch) {
            await acquireTrialExamReservationExpress({
              uid: targetUserId,
              examId: exam.id,
              attemptId: attempt.id,
              maxAttempts: trialMaxAttempts,
              mirror,
              db,
              useFirestoreDb: true,
              allowMemoryFallback
            }).catch(() => undefined);
          }
        } else {
          try {
            const batch = db.batch();
            batch.set(db.collection('examAttempts').doc(attempt.id), {
              ...attempt,
              sessionId: attempt.sessionId || null,
              resolvedQuestionIds
            });
            batch.set(db.collection('auditLogs').doc(auditEntry.id), auditEntry);
            await batch.commit();
          } catch (persistErr) {
            if (acquiredTrialReservation) {
              await releaseTrialExamReservationExpress({
                uid: targetUserId,
                examId: exam.id,
                attemptId: attempt.id,
                mirror,
                db,
                useFirestoreDb: true,
                allowMemoryFallback
              }).catch(() => undefined);
            }
            throw persistErr;
          }
        }

        return res.json({
          success: true,
          resumed: false,
          attempt,
          exam: {
            ...exam,
            questionIds: resolvedQuestionIds
          },
          questions: examQuestions.map(sanitizeQuestionForClient),
          durationMinutes,
          deadlineTime: attempt.deadlineTime
        });
      } else {
        if (!allowMemoryFallback) {
          return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        }

        if (isDesignatedLockedForStudent) {
          const hasMemResult = mirror.examResults.some(
            r => r.userId === targetUserId && r.examId === exam.id
          );
          if (hasMemResult) {
            return res.status(409).json({
              error: 'MODEL_TEST_ALREADY_ATTEMPTED',
              message:
                'এই নির্ধারিত মডেল টেস্টটি আপনি ইতিমধ্যে একবার দিয়েছেন। প্রতিটি নির্ধারিত মডেল টেস্টে সর্বোচ্চ ১ বার অংশগ্রহণ করা যায়।'
            });
          }
          const memLock = mirror.designatedModelTestLocks[lockDocId];
          if (memLock) {
            if (memLock.status !== 'in_progress') {
              return res.status(409).json({
                error: 'MODEL_TEST_ALREADY_ATTEMPTED',
                message:
                  'এই নির্ধারিত মডেল টেস্টটি আপনি ইতিমধ্যে একবার দিয়েছেন। প্রতিটি নির্ধারিত মডেল টেস্টে সর্বোচ্চ ১ বার অংশগ্রহণ করা যায়।'
              });
            }
            const existingAttempt = mirror.examAttempts[memLock.attemptId] as
              | (ExamAttempt & { resolvedQuestionIds?: string[] })
              | undefined;
            if (existingAttempt && existingAttempt.status === 'in_progress') {
              const existingDeadlineMs = Date.parse(existingAttempt.deadlineTime);
              if (Number.isFinite(existingDeadlineMs) && existingDeadlineMs <= nowMs) {
                existingAttempt.status = 'timed_out';
                existingAttempt.submittedTime = existingAttempt.submittedTime || nowIso;
                existingAttempt.lastSavedAt = nowIso;
                memLock.status = 'timed_out';
                memLock.updatedAt = nowIso;
                return res.status(409).json({
                  error: 'MODEL_TEST_ALREADY_ATTEMPTED',
                  message:
                    'এই নির্ধারিত মডেল টেস্টটির সময় ইতিমধ্যে শেষ হয়ে গেছে। প্রতিটি নির্ধারিত মডেল টেস্টে সর্বোচ্চ ১ বার অংশগ্রহণ করা যায়।'
                });
              }
              const { resolvedQuestionIds: resumedIds, ...publicExistingAttempt } = existingAttempt;
              const resumedQuestions = await loadExpressQuestionsForExam(resumedIds);
              return res.json({
                success: true,
                resumed: true,
                attempt: publicExistingAttempt,
                exam: {
                  ...exam,
                  questionIds: resumedQuestions.map(q => q.id)
                },
                questions: resumedQuestions.map(sanitizeQuestionForClient),
                durationMinutes,
                deadlineTime: publicExistingAttempt.deadlineTime
              });
            }
            return res.status(409).json({
              error: 'MODEL_TEST_ALREADY_ATTEMPTED',
              message:
                'এই নির্ধারিত মডেল টেস্টটি আপনি ইতিমধ্যে একবার দিয়েছেন। প্রতিটি নির্ধারিত মডেল টেস্টে সর্বোচ্চ ১ বার অংশগ্রহণ করা যায়।'
            });
          }
        }

        const examQuestions = await loadExpressQuestionsForExam();
        const resolvedQuestionIds = examQuestions.map(q => q.id);

        const attempt: ExamAttempt & { resolvedQuestionIds?: string[] } = {
          id: `attempt_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
          examId: exam.id,
          userId: targetUserId,
          sessionId: session?.sessionId,
          studentName: String(studentName || req.authUser!.name || 'Student').slice(0, 100),
          startTime: nowIso,
          deadlineTime: deadline.toISOString(),
          status: 'in_progress',
          answers: {},
          flaggedQuestionIds: [],
          currentQuestionIndex: 0,
          lastSavedAt: nowIso,
          resolvedQuestionIds
        };

        if (isTrialFullMockLaunch) {
          const reservation = await acquireTrialExamReservationExpress({
            uid: targetUserId,
            examId: exam.id,
            attemptId: attempt.id,
            maxAttempts: trialMaxAttempts,
            mirror,
            db,
            useFirestoreDb: false,
            allowMemoryFallback
          });
          if (reservation.outcome === 'existing_in_progress' && reservation.attemptId) {
            const existingAttempt = mirror.examAttempts[reservation.attemptId] as
              | (ExamAttempt & { resolvedQuestionIds?: string[] })
              | undefined;
            if (existingAttempt && existingAttempt.status === 'in_progress') {
              const existingDeadlineMs = Date.parse(existingAttempt.deadlineTime);
              if (!Number.isFinite(existingDeadlineMs) || existingDeadlineMs > nowMs) {
                const { resolvedQuestionIds: resumedIds, ...publicExistingAttempt } = existingAttempt;
                const resumedQuestions = await loadExpressQuestionsForExam(resumedIds);
                return res.json({
                  success: true,
                  resumed: true,
                  attempt: publicExistingAttempt,
                  exam: { ...exam, questionIds: resumedQuestions.map(q => q.id) },
                  questions: resumedQuestions.map(sanitizeQuestionForClient),
                  durationMinutes,
                  deadlineTime: publicExistingAttempt.deadlineTime
                });
              }
            }
          } else if (reservation.outcome === 'limit_reached') {
            return res.status(403).json({
              error: 'TRIAL_MODEL_TEST_LIMIT_REACHED',
              message: `ফ্রি অ্যাকাউন্টে সর্বোচ্চ ${trialMaxAttempts}টি মডেল টেস্টে অংশগ্রহণের সীমা পূর্ণ হয়েছে। পরবর্তী মডেল টেস্ট আনলক করতে পেইড সাবস্ক্রিপশন গ্রহণ করুন।`
            });
          } else if (reservation.outcome === 'already_used_this_exam') {
            return res.status(409).json({
              error: 'MODEL_TEST_ALREADY_ATTEMPTED',
              message: 'এই মডেল টেস্টটি ফ্রি কোটায় আপনি ইতিমধ্যে একবার দিয়েছেন।'
            });
          }
        }

        const auditEntry: AuditLog = {
          id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          userId: targetUserId,
          userName: attempt.studentName,
          action: 'START_EXAM',
          details: `Started authoritative exam "${exam.titleEn}" (${attempt.id})`,
          timestamp: nowIso
        };

        mirror.examAttempts[attempt.id] = attempt;
        if (isDesignatedLockedForStudent) {
          mirror.designatedModelTestLocks[lockDocId] = {
            userId: targetUserId,
            examId: exam.id,
            attemptId: attempt.id,
            status: 'in_progress',
            createdAt: nowIso,
            updatedAt: nowIso
          };
        }
        mirror.auditLogs.unshift(auditEntry);

        const { resolvedQuestionIds: _memIds, ...publicAttempt } = attempt;
        return res.json({
          success: true,
          resumed: false,
          attempt: publicAttempt,
          exam: {
            ...exam,
            questionIds: resolvedQuestionIds
          },
          questions: examQuestions.map(sanitizeQuestionForClient),
          durationMinutes,
          deadlineTime: attempt.deadlineTime
        });
      }
    } catch (err) {
      return sendRouteError(res, 'POST /api/exams/start', err, 'START_EXAM_FAILED', 'Failed to start exam.');
    }
  });

  app.post('/api/exams/save-answer', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const { attemptId, answers, flaggedQuestionIds, currentQuestionIndex } = req.body || {};
      if (!attemptId || typeof attemptId !== 'string') {
        return res.status(400).json({ error: 'INVALID_REQUEST' });
      }

      const cleanedAnswers: Record<string, number> | undefined =
        answers && typeof answers === 'object' && !Array.isArray(answers)
          ? Object.entries(answers).reduce<Record<string, number>>((acc, [k, v]) => {
              if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 3) {
                acc[k] = v;
              }
              return acc;
            }, {})
          : undefined;
      const cleanedFlagged = Array.isArray(flaggedQuestionIds)
        ? flaggedQuestionIds.map(String).slice(0, 200)
        : undefined;
      let cleanedIndex: number | undefined;
      if (currentQuestionIndex !== undefined) {
        if (
          typeof currentQuestionIndex !== 'number' ||
          !Number.isInteger(currentQuestionIndex) ||
          currentQuestionIndex < 0
        ) {
          return res.status(400).json({
            error: 'INVALID_REQUEST',
            message: 'currentQuestionIndex must be a non-negative integer.'
          });
        }
        cleanedIndex = currentQuestionIndex;
      }
      const lastSavedAt = new Date().toISOString();

      if (useFirestore()) {
        await db.runTransaction(async (tx) => {
          const attemptRef = db.collection('examAttempts').doc(attemptId);
          const snap = await tx.get(attemptRef);
          if (!snap.exists) {
            throw new HttpError(404, 'ATTEMPT_NOT_FOUND', 'Exam attempt not found.');
          }
          const attempt = { id: snap.id, ...(snap.data() as Omit<ExamAttempt, 'id'>) };
          if (attempt.userId !== req.authUser!.uid) {
            throw new HttpError(403, 'FORBIDDEN', 'Cannot modify another user exam attempt.');
          }
          if (attempt.status !== 'in_progress') {
            throw new HttpError(400, 'ALREADY_SUBMITTED', 'Attempt has already been submitted.');
          }
          tx.update(attemptRef, {
            ...(cleanedAnswers !== undefined ? { answers: cleanedAnswers } : {}),
            ...(cleanedFlagged !== undefined ? { flaggedQuestionIds: cleanedFlagged } : {}),
            ...(cleanedIndex !== undefined ? { currentQuestionIndex: cleanedIndex } : {}),
            lastSavedAt
          });
        });
        return res.json({ success: true });
      }

      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }

      const attempt = mirror.examAttempts[attemptId];
      if (!attempt) {
        return res.status(404).json({ error: 'ATTEMPT_NOT_FOUND' });
      }
      if (attempt.userId !== req.authUser!.uid) {
        return res.status(403).json({ error: 'FORBIDDEN' });
      }
      if (attempt.status !== 'in_progress') {
        return res.status(400).json({ error: 'ALREADY_SUBMITTED' });
      }

      if (cleanedAnswers !== undefined) attempt.answers = cleanedAnswers;
      if (cleanedFlagged !== undefined) attempt.flaggedQuestionIds = cleanedFlagged;
      if (cleanedIndex !== undefined) attempt.currentQuestionIndex = cleanedIndex;
      attempt.lastSavedAt = lastSavedAt;

      return res.json({ success: true });
    } catch (err) {
      return sendRouteError(res, 'POST /api/exams/save-answer', err, 'SAVE_ANSWER_FAILED', 'Failed to save exam progress.');
    }
  });

  // Authoritative server-side scoring with Atomic Firestore Transaction
  app.post('/api/exams/submit', requireFirebaseAuth, examsSubmitRateLimiter, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const { attemptId, answers, isAutoTimeout } = req.body || {};
      const uid = req.authUser!.uid;

      if (!attemptId || typeof attemptId !== 'string') {
        return res.status(400).json({ error: 'INVALID_ATTEMPT_ID', message: 'Valid attemptId is required.' });
      }

      const buildEvaluation = (
        attempt: ExamAttempt,
        exam: Exam,
        authoritativeQuestions: ServerQuestion[]
      ) => {
        const validQIdSet = new Set(authoritativeQuestions.map(q => q.id));
        const rawAnswers: Record<string, unknown> =
          answers && typeof answers === 'object' ? answers : attempt.answers || {};
        const sanitizedAnswers: Record<string, number> = {};
        for (const [qId, optVal] of Object.entries(rawAnswers)) {
          if (validQIdSet.has(qId) && typeof optVal === 'number' && Number.isInteger(optVal) && optVal >= 0 && optVal <= 3) {
            sanitizedAnswers[qId] = optVal;
          }
        }

        const scoreResult = calculateExamScore(sanitizedAnswers, authoritativeQuestions, {
          positiveMarkRatio: exam.positiveMarkRatio ?? 1.0,
          negativeMarkRatio: exam.negativeMarkRatio ?? 0.25,
          passThresholdPercentage: exam.passThresholdPercentage
        });

        const nowMs = Date.now();
        const startTimeMs = new Date(attempt.startTime).getTime();
        const deadlineMs = new Date(attempt.deadlineTime).getTime();
        const submissionTimeMs = Math.min(nowMs, isNaN(deadlineMs) ? nowMs : deadlineMs + 15000);
        const timeSpentSeconds = Math.max(
          1,
          Math.round((submissionTimeMs - (isNaN(startTimeMs) ? nowMs : startTimeMs)) / 1000)
        );

        const subjectScores: ExamResult['subjectWiseScores'] = {};
        for (const sub of mirror.subjects) {
          const subQuestions = authoritativeQuestions.filter(q => q.subjectId === sub.id);
          if (subQuestions.length > 0) {
            let correct = 0;
            let incorrect = 0;
            let unanswered = 0;
            for (const q of subQuestions) {
              const ans = sanitizedAnswers[q.id];
              if (ans === undefined || ans === null) unanswered++;
              else if (ans === q.correctOptionIndex) correct++;
              else incorrect++;
            }
            const score = Math.round((correct * (exam.positiveMarkRatio ?? 1.0) - incorrect * (exam.negativeMarkRatio ?? 0.25)) * 100) / 100;
            subjectScores[sub.id] = {
              subjectNameBn: sub.nameBn,
              subjectNameEn: sub.nameEn,
              total: subQuestions.length,
              correct,
              incorrect,
              unanswered,
              score
            };
          }
        }

        const isServerTimedOut = !isNaN(deadlineMs) && nowMs > deadlineMs + 15000;
        const effectiveTimedOut = Boolean(isAutoTimeout) || isServerTimedOut;
        const submittedAt = new Date(nowMs).toISOString();
        const nextAttemptStatus: ExamAttempt['status'] = effectiveTimedOut ? 'timed_out' : 'submitted';

        const newResult: ExamResult = {
          id: `res_${attempt.id}`,
          attemptId: attempt.id,
          examId: exam.id,
          examTitleBn: exam.titleBn,
          examTitleEn: exam.titleEn,
          examType: exam.type,
          userId: uid,
          studentName: attempt.studentName,
          submittedAt,
          timeSpentSeconds,
          totalQuestions: scoreResult.totalQuestions,
          correctAnswersCount: scoreResult.correctAnswersCount,
          incorrectAnswersCount: scoreResult.incorrectAnswersCount,
          unansweredCount: scoreResult.unansweredCount,
          positiveMarks: scoreResult.positiveMarks,
          negativeMarks: scoreResult.negativeMarks,
          finalScore: scoreResult.finalScore,
          percentage: scoreResult.percentage,
          passed: scoreResult.passed,
          passThresholdPercentage: exam.passThresholdPercentage,
          subjectWiseScores: subjectScores,
          answers: sanitizedAnswers,
          questions: authoritativeQuestions
        };

        const leaderboardEntry: LeaderboardEntry = {
          id: `lead_${uid}_${exam.id}`,
          userId: uid,
          studentName: attempt.studentName,
          examId: exam.id,
          examTitleBn: exam.titleBn,
          examTitleEn: exam.titleEn,
          score: newResult.finalScore,
          totalMarks: newResult.totalQuestions,
          percentage: newResult.percentage,
          correctAnswersCount: newResult.correctAnswersCount,
          incorrectAnswersCount: newResult.incorrectAnswersCount,
          unansweredCount: newResult.unansweredCount,
          timeSpentSeconds,
          completedAt: submittedAt
        };

        return { sanitizedAnswers, submittedAt, nextAttemptStatus, effectiveTimedOut, newResult, leaderboardEntry };
      };

      if (useFirestore()) {
        const txOutcome = await db.runTransaction(async (tx) => {
          const attemptRef = db.collection('examAttempts').doc(attemptId);
          const attemptSnap = await tx.get(attemptRef);

          if (!attemptSnap.exists) {
            throw new HttpError(404, 'ATTEMPT_NOT_FOUND', 'Exam attempt not found.');
          }

          const rawAttempt = attemptSnap.data() as ExamAttempt & { resolvedQuestionIds?: string[] };
          const attempt: ExamAttempt = { ...rawAttempt, id: attemptSnap.id };

          if (attempt.userId !== uid) {
            throw new HttpError(403, 'FORBIDDEN', 'Cannot submit another user exam attempt.');
          }
          if (attempt.status !== 'in_progress') {
            throw new HttpError(400, 'ALREADY_SUBMITTED', 'Attempt has already been submitted.');
          }

          const examRef = db.collection('exams').doc(attempt.examId);
          const examSnap = await tx.get(examRef);
          const fallbackSubExam = !examSnap.exists
            ? SUBJECT_PRACTICE_TESTS.find(e => e.id === attempt.examId)
            : undefined;
          if (!examSnap.exists && !fallbackSubExam) {
            throw new HttpError(404, 'EXAM_NOT_FOUND', 'Exam not found.');
          }
          const resolvedExamId = examSnap.exists ? examSnap.id : fallbackSubExam!.id;
          const examData = (examSnap.exists ? examSnap.data() : fallbackSubExam!) as Omit<Exam, 'id'>;
          const exam: Exam = {
            ...examData,
            id: resolvedExamId,
            isActive:
              examData.isActive !== undefined
                ? examData.isActive
                : !examData.isPaid
          };

          const resolvedIds =
            Array.isArray(rawAttempt.resolvedQuestionIds) && rawAttempt.resolvedQuestionIds.length > 0
              ? rawAttempt.resolvedQuestionIds
              : exam.questionIds || [];

          const isSnapshotExam =
            exam.questionSource === 'previous_year_snapshot' ||
            exam.questionSource === 'unified_snapshot';

          let authoritativeQuestions: ServerQuestion[] = [];
          if (isSnapshotExam) {
    if (
      !Array.isArray(resolvedIds) ||
      resolvedIds.length === 0 ||
      resolvedIds.some((id: unknown) => typeof id !== 'string' || !id.trim()) ||
      new Set(resolvedIds).size !== resolvedIds.length
    ) {
      throw new HttpError(
        503,
        'QUESTIONS_UNAVAILABLE',
        'The authoritative exam question list is invalid or incomplete.'
      );
    }
            if (resolvedIds.length > 0 && resolvedIds.length <= 200) {
              const [qSnaps, kSnaps] = await Promise.all([
                Promise.all(
                  resolvedIds.map(qId =>
                    tx.get(db.collection('examQuestionSnapshots').doc(`${resolvedExamId}__${qId}`))
                  )
                ),
                Promise.all(
                  resolvedIds.map(qId =>
                    tx.get(db.collection('examQuestionKeySnapshots').doc(`${resolvedExamId}__${qId}`))
                  )
                )
              ]);
              for (let i = 0; i < resolvedIds.length; i++) {
                const qS = qSnaps[i];
                const kS = kSnaps[i];
                if (!qS.exists) {
          throw new HttpError(
            503,
            'QUESTIONS_UNAVAILABLE',
            'An authoritative exam question snapshot is unavailable.'
          );
        }
                const qBase = qS.data() as Partial<ServerQuestion> & { questionId?: string };
                const kData = kS.exists ? (kS.data() as Partial<ServerQuestion>) : undefined;
                const rawCorrectIdx = kData?.correctOptionIndex ?? qBase.correctOptionIndex;
                if (
                  typeof rawCorrectIdx !== 'number' ||
                  !Number.isInteger(rawCorrectIdx) ||
                  rawCorrectIdx < 0 ||
                  rawCorrectIdx > 3
                ) {
                  throw new HttpError(
                    503,
                    'QUESTION_KEYS_UNAVAILABLE',
                    'Authoritative exam answer keys could not be loaded.'
                  );
                }
                authoritativeQuestions.push({
                  ...(qBase as ServerQuestion),
                  id: qBase.questionId || resolvedIds[i],
                  correctOptionIndex: rawCorrectIdx,
                  explanationBn: kData?.explanationBn ?? qBase.explanationBn ?? '',
                  explanationEn: kData?.explanationEn ?? qBase.explanationEn ?? ''
                });
              }
            } else {
              authoritativeQuestions = await loadExamSnapshotQuestionsAndKeysExpress({
                examId: resolvedExamId,
                expectedQuestionIds: resolvedIds,
                mirror,
                db,
                useFirestoreDb: true,
                allowMemoryFallback
              });
            }
    if (authoritativeQuestions.length !== resolvedIds.length) {
      throw new HttpError(
        503,
        'QUESTIONS_UNAVAILABLE',
        'The authoritative exam question snapshot is incomplete.'
      );
    }} else if (resolvedIds.length > 0 && resolvedIds.length <= 200) {
            // Read questions and questionKeys atomically inside transaction
            const [qSnaps, kSnaps] = await Promise.all([
              Promise.all(resolvedIds.map(qId => tx.get(db.collection('questions').doc(qId)))),
              Promise.all(resolvedIds.map(qId => tx.get(db.collection('questionKeys').doc(qId))))
            ]);
            for (let i = 0; i < resolvedIds.length; i++) {
              const qS = qSnaps[i];
              const kS = kSnaps[i];
              if (!qS.exists) continue;
              const qBase = qS.data() as Partial<ServerQuestion>;
              const kData = kS.exists ? (kS.data() as Partial<ServerQuestion>) : undefined;
              const rawCorrectIdx = kData?.correctOptionIndex ?? qBase.correctOptionIndex;
              if (
                typeof rawCorrectIdx !== 'number' ||
                !Number.isInteger(rawCorrectIdx) ||
                rawCorrectIdx < 0 ||
                rawCorrectIdx > 3
              ) {
                throw new HttpError(
                  503,
                  'QUESTION_KEYS_UNAVAILABLE',
                  'Authoritative exam answer keys could not be loaded.'
                );
              }
              authoritativeQuestions.push({
                ...(qBase as ServerQuestion),
                id: qS.id,
                correctOptionIndex: rawCorrectIdx,
                explanationBn: kData?.explanationBn ?? qBase.explanationBn ?? '',
                explanationEn: kData?.explanationEn ?? qBase.explanationEn ?? ''
              });
            }
          } else {
            const allQuestions = await getAllQuestionsAuthoritative(
              mirror,
              db,
              allowMemoryFallback,
              true,
              { ttlMs: options?.questionBankCacheTtlMs }
            );
            const examMetaWithIds = resolvedIds.length > 0 ? { ...exam, questionIds: resolvedIds } : exam;
            const examQuestions = getQuestionsForExam(examMetaWithIds, allQuestions) as ServerQuestion[];
            const qMap = await getAuthoritativeQuestionMap(
              examQuestions.map(q => q.id),
              mirror,
              db,
              allowMemoryFallback,
              true
            );
            authoritativeQuestions = examQuestions.map(q => {
              const resolved = qMap.get(q.id) || q;
              if (
                typeof resolved.correctOptionIndex !== 'number' ||
                !Number.isInteger(resolved.correctOptionIndex) ||
                resolved.correctOptionIndex < 0 ||
                resolved.correctOptionIndex > 3
              ) {
                throw new HttpError(
                  503,
                  'QUESTION_KEYS_UNAVAILABLE',
                  'Authoritative exam answer keys could not be loaded.'
                );
              }
              return resolved;
            });
          }

          if (authoritativeQuestions.length === 0) {
            throw new HttpError(500, 'QUESTIONS_UNAVAILABLE', 'Authoritative exam questions could not be loaded.');
          }

          const { sanitizedAnswers, submittedAt, nextAttemptStatus, effectiveTimedOut, newResult, leaderboardEntry } =
            buildEvaluation(attempt, exam, authoritativeQuestions);

          const eligibleForLeaderboard = isLeaderboardEligibleExam(exam);

          const resultRef = db.collection('examResults').doc(newResult.id);
          const leadRef = db.collection('leaderboard').doc(leaderboardEntry.id);
          const auditRef = db.collection('auditLogs').doc(`log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`);

          const { questions: _q, ...firestoreResultPayload } = newResult;

          tx.update(attemptRef, {
            status: nextAttemptStatus,
            submittedTime: submittedAt,
            answers: sanitizedAnswers
          });
          tx.set(resultRef, { ...firestoreResultPayload, score: newResult.finalScore });
          if (eligibleForLeaderboard) {
            tx.set(leadRef, leaderboardEntry, { merge: true });
          }
          if (isDesignatedFixedModelTest(exam)) {
            const lockRef = db.collection('designatedModelTestLocks').doc(`${uid}__${exam.id}`);
            tx.set(
              lockRef,
              {
                userId: uid,
                examId: exam.id,
                attemptId: attempt.id,
                status: nextAttemptStatus,
                updatedAt: submittedAt
              },
              { merge: true }
            );
          }
          tx.set(auditRef, {
            id: auditRef.id,
            userId: uid,
            userName: attempt.studentName,
            action: effectiveTimedOut ? 'EXAM_TIMED_OUT' : 'SUBMIT_EXAM',
            details: `Server graded "${exam.titleEn}": ${newResult.finalScore}/${newResult.totalQuestions} (${newResult.percentage}%)`,
            timestamp: submittedAt
          });

          return { newResult, leaderboardEntry: eligibleForLeaderboard ? leaderboardEntry : null, examId: exam.id, nextAttemptStatus };
        });

        await markTrialExamReservationStatusExpress({
          uid,
          examId: txOutcome.examId,
          status: txOutcome.nextAttemptStatus,
          mirror,
          db,
          useFirestoreDb: true,
          allowMemoryFallback
        }).catch(() => undefined);

        return res.json({
          success: true,
          result: txOutcome.newResult,
          leaderboardEntry: txOutcome.leaderboardEntry
        });
      }

      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }

      // Development-only memory fallback
      const attempt = mirror.examAttempts[attemptId];
      if (!attempt) {
        return res.status(404).json({ error: 'ATTEMPT_NOT_FOUND', message: 'Exam attempt not found.' });
      }
      if (attempt.userId !== uid) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Cannot submit another user exam attempt.' });
      }
      if (attempt.status !== 'in_progress') {
        return res.status(400).json({ error: 'ALREADY_SUBMITTED', message: 'Attempt has already been submitted.' });
      }
      const exam =
        mirror.exams.find(e => e.id === attempt.examId) ||
        SUBJECT_PRACTICE_TESTS.find(e => e.id === attempt.examId);
      if (!exam) {
        return res.status(404).json({ error: 'EXAM_NOT_FOUND', message: 'Exam not found.' });
      }
      const isSnapshotExam =
        exam.questionSource === 'previous_year_snapshot' ||
        exam.questionSource === 'unified_snapshot';
      const examQuestions = isSnapshotExam
        ? await loadExamSnapshotQuestionsAndKeysExpress({
            examId: exam.id,
            expectedQuestionIds: exam.questionIds || [],
            mirror,
            db,
            useFirestoreDb: false,
            allowMemoryFallback
          })
        : (getQuestionsForExam(exam, mirror.questions) as ServerQuestion[]);
      const { sanitizedAnswers, submittedAt, nextAttemptStatus, effectiveTimedOut, newResult, leaderboardEntry } =
        buildEvaluation(attempt, exam, examQuestions);

      attempt.status = nextAttemptStatus;
      attempt.submittedTime = submittedAt;
      attempt.answers = sanitizedAnswers;
      mirror.examResults.unshift(newResult);
      if (isDesignatedFixedModelTest(exam)) {
        const lockDocId = `${uid}__${exam.id}`;
        const existingMemLock = mirror.designatedModelTestLocks[lockDocId];
        mirror.designatedModelTestLocks[lockDocId] = {
          userId: uid,
          examId: exam.id,
          attemptId: attempt.id,
          status: nextAttemptStatus,
          createdAt: existingMemLock?.createdAt || attempt.startTime || submittedAt,
          updatedAt: submittedAt
        };
      }
      const eligibleForLeaderboard = isLeaderboardEligibleExam(exam);
      if (eligibleForLeaderboard) {
        mirror.leaderboard = [
          ...mirror.leaderboard.filter(item => !(item.userId === uid && item.examId === exam.id)),
          leaderboardEntry
        ].sort((a, b) => b.score - a.score || a.timeSpentSeconds - b.timeSpentSeconds);
      }
      await markTrialExamReservationStatusExpress({
        uid,
        examId: exam.id,
        status: nextAttemptStatus,
        mirror,
        db,
        useFirestoreDb: false,
        allowMemoryFallback
      }).catch(() => undefined);
      mirror.auditLogs.unshift({
        id: `log_${Date.now()}`,
        userId: uid,
        userName: attempt.studentName,
        action: effectiveTimedOut ? 'EXAM_TIMED_OUT' : 'SUBMIT_EXAM',
        details: `Server graded "${exam.titleEn}": ${newResult.finalScore}/${newResult.totalQuestions} (${newResult.percentage}%)`,
        timestamp: submittedAt
      });

      return res.json({
        success: true,
        result: newResult,
        leaderboardEntry: eligibleForLeaderboard ? leaderboardEntry : null
      });
    } catch (err) {
      return sendRouteError(
        res,
        'POST /api/exams/submit',
        err,
        'SUBMIT_PERSIST_FAILED',
        'Failed to persist exam result.'
      );
    }
  });

  app.get('/api/exams/results/:userId?', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const requestedUid = req.params.userId ? String(req.params.userId) : req.authUser!.uid;
      const isOwner = isOwnerUser(req.authUser);
      if (requestedUid !== req.authUser!.uid && !isOwner) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Cannot read another user exam results.' });
      }

      if (useFirestore()) {
        const snap = await db.collection('examResults').where('userId', '==', requestedUid).get();
        const list = snap.docs
          .map(d => ({ id: d.id, ...(d.data() as Omit<ExamResult, 'id'>) }))
          .sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
        return res.json({ results: list });
      }

      if (!allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }
      const list = mirror.examResults.filter(r => r.userId === requestedUid);
      return res.json({ results: list });
    } catch (err) {
      return sendRouteError(res, 'GET /api/exams/results', err);
    }
  });

  // ---------------------------------------------------------
  // FEATURE 1: PREVIOUS YEAR QUESTION PRACTICE (Isolated from 3000 bank & snapshots)
  // ---------------------------------------------------------
  const loadAuthoritativePyqPool = async (): Promise<PreviousYearQuestion[]> => {
    if (useFirestore()) {
      const [qSnap, kSnap] = await Promise.all([
        db.collection('previousYearQuestions').get(),
        db.collection('previousYearQuestionKeys').get()
      ]);
      const keyMap = new Map<string, Record<string, unknown>>();
      kSnap.docs.forEach(d => keyMap.set(d.id, d.data() as Record<string, unknown>));
      return qSnap.docs
        .map(d => {
          const data = d.data() as Record<string, unknown>;
          const k = keyMap.get(d.id);
          return {
            ...(data as unknown as PreviousYearQuestion),
            id: d.id,
            correctOptionIndex:
              typeof k?.correctOptionIndex === 'number'
                ? k.correctOptionIndex
                : Number(data.correctOptionIndex ?? 0),
            explanationBn: String(k?.explanationBn ?? data.explanationBn ?? ''),
            explanationEn: String(k?.explanationEn ?? data.explanationEn ?? ''),
            legalReference: String(k?.legalReference ?? data.legalReference ?? '')
          };
        })
        .filter(q => q.status === 'published' && Number(q.examYear) >= MIN_PREVIOUS_EXAM_YEAR);
    }
    return mirror.previousYearQuestions.filter(
      q => q.status === 'published' && Number(q.examYear) >= MIN_PREVIOUS_EXAM_YEAR
    );
  };

  app.get('/api/previous-year-practice/meta', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.authUser!.uid;
      const isOwner = isOwnerUser(req.authUser);
      const { access, subCheck } = await resolveExpressPackageAccess(
        uid,
        isOwner,
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      if (!hasPackageCapability(access, 'pyqPractice')) {
        return res.status(403).json({
          error: 'SUBSCRIPTION_REQUIRED',
          message: getPackageAccessDenialMessage('pyqPractice', 'bn', subCheck.active)
        });
      }

      const examSource = parsePyqExamSource(req.query.examSource);
      if (examSource === null) return res.status(400).json({ error: 'INVALID_EXAM_SOURCE', message: 'Invalid exam source.' });
      const pool = (await loadAuthoritativePyqPool()).filter(q => matchesPyqExamSource(q.legalReference, examSource));
      const subjectCounts: Record<string, number> = {};
      for (const s of INITIAL_SUBJECTS) subjectCounts[s.id] = 0;
      const yearCounts: Record<number, number> = {};
      const subjectYearCounts: Record<string, Record<number, number>> = {};
      const yearSet = new Set<number>();

      for (const q of pool) {
        const yr = Number(q.examYear);
        yearSet.add(yr);
        subjectCounts[q.subjectId] = (subjectCounts[q.subjectId] || 0) + 1;
        yearCounts[yr] = (yearCounts[yr] || 0) + 1;
        if (!subjectYearCounts[q.subjectId]) subjectYearCounts[q.subjectId] = {};
        subjectYearCounts[q.subjectId][yr] = (subjectYearCounts[q.subjectId][yr] || 0) + 1;
      }

      const attempts = useFirestore()
        ? (await db.collection('pyqPracticeAttempts').where('userId', '==', uid).get()).docs.map(
            d => d.data() as PreviousYearPracticeAttempt
          )
        : mirror.pyqPracticeAttempts.filter(a => a.userId === uid);
      const totalAnswered = attempts.reduce((acc, a) => acc + a.correctCount + a.incorrectCount, 0);
      const totalCorrect = attempts.reduce((acc, a) => acc + a.correctCount, 0);

      return res.json({
        availableYears: Array.from(yearSet).sort((a, b) => b - a),
        subjectCounts,
        yearCounts,
        subjectYearCounts,
        totalPublished: pool.length,
        userStats: {
          totalAttempts: attempts.length,
          totalAnswered,
          totalCorrect,
          accuracy: totalAnswered > 0 ? Math.round((totalCorrect / totalAnswered) * 100) : 0
        }
      });
    } catch (err) {
      return sendRouteError(res, 'GET /api/previous-year-practice/meta', err);
    }
  });

  app.get('/api/previous-year-practice/questions', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.authUser!.uid;
      const isOwner = isOwnerUser(req.authUser);
      const { access, subCheck } = await resolveExpressPackageAccess(
        uid,
        isOwner,
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      if (!hasPackageCapability(access, 'pyqPractice')) {
        return res.status(403).json({
          error: 'SUBSCRIPTION_REQUIRED',
          message: getPackageAccessDenialMessage('pyqPractice', 'bn', subCheck.active)
        });
      }

      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId.trim() : '';
      const validSubjects = new Set(INITIAL_SUBJECTS.map(s => s.id));
      if (subjectId && subjectId !== 'all' && !validSubjects.has(subjectId)) {
        return res.status(400).json({ error: 'INVALID_SUBJECT_ID', message: 'Invalid subjectId.' });
      }
      if (subjectId && subjectId !== 'all' && !isSubjectAccessible(access, subjectId)) {
        return res.status(403).json({
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(subjectId, 'bn', access.accessLevel === 'free')
        });
      }

      const rawYears =
        typeof req.query.years === 'string' && req.query.years.trim()
          ? req.query.years.trim()
          : typeof req.query.year === 'string' && req.query.year.trim()
          ? req.query.year.trim()
          : 'all';
      const selectedYears: number[] = [];
      if (rawYears.toLowerCase() !== 'all') {
        for (const part of rawYears.split(',').map(p => p.trim()).filter(Boolean)) {
          const yr = Number(part);
          if (!Number.isInteger(yr) || yr < MIN_PREVIOUS_EXAM_YEAR || yr > MAX_PREVIOUS_EXAM_YEAR) {
            return res.status(400).json({ error: 'INVALID_EXAM_YEAR', message: `Year must be >= ${MIN_PREVIOUS_EXAM_YEAR}.` });
          }
          if (!selectedYears.includes(yr)) selectedYears.push(yr);
        }
      }

      const difficulty = typeof req.query.difficulty === 'string' ? req.query.difficulty.trim() : '';
      const examSource = parsePyqExamSource(req.query.examSource);
      if (examSource === null) return res.status(400).json({ error: 'INVALID_EXAM_SOURCE', message: 'Invalid exam source.' });
      let list = (await loadAuthoritativePyqPool()).filter(q => matchesPyqExamSource(q.legalReference, examSource));
      if (subjectId && subjectId !== 'all') {
        list = list.filter(q => q.subjectId === subjectId);
      } else if (access.accessLevel === 'free') {
        const allowedSet = new Set<string>(FREE_ACCESS_ALLOWED_SUBJECT_IDS);
        list = list.filter(q => allowedSet.has(q.subjectId));
      }
      if (selectedYears.length > 0) list = list.filter(q => selectedYears.includes(Number(q.examYear)));
      if (difficulty && difficulty !== 'all') list = list.filter(q => q.difficulty === (difficulty as QuestionDifficulty));

      list.sort((a, b) => Number(b.examYear) - Number(a.examYear) || a.id.localeCompare(b.id));
      const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100) || 100));
      const offset = Math.max(0, Number(req.query.offset || 0) || 0);
      const sliced = list.slice(offset, offset + limit).map(({ correctOptionIndex: _c, explanationBn: _eb, explanationEn: _ee, ...rest }) => rest);

      return res.json({
        questions: sliced,
        total: list.length,
        limit,
        offset,
        hasMore: offset + sliced.length < list.length
      });
    } catch (err) {
      return sendRouteError(res, 'GET /api/previous-year-practice/questions', err);
    }
  });

  app.post('/api/previous-year-practice/check', (_req, res) => {
    return res.status(404).json({
      error: 'ENDPOINT_DISABLED',
      message: 'Pre-submission answer checking is disabled. Submit the complete practice attempt instead.'
    });
  });

  app.post('/api/previous-year-practice/attempts', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.authUser!.uid;
      const isOwner = isOwnerUser(req.authUser);
      const { access, subCheck } = await resolveExpressPackageAccess(
        uid,
        isOwner,
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      if (!hasPackageCapability(access, 'pyqPractice')) {
        return res.status(403).json({
          error: 'SUBSCRIPTION_REQUIRED',
          message: getPackageAccessDenialMessage('pyqPractice', 'bn', subCheck.active)
        });
      }

      const rawBodyText = (req as Request & { rawBodyText?: string }).rawBodyText;
      if (typeof rawBodyText === 'string' && rawBodyText.trim()) {
        try {
          assertNoDuplicateJsonKeys(rawBodyText);
        } catch (err) {
          if (err instanceof PyqAttemptValidationError) {
            return res.status(err.status).json({ error: err.code, message: err.message });
          }
          throw err;
        }
      }

      let validatedPayload: ReturnType<typeof validatePyqAttemptPayload>;
      try {
        validatedPayload = validatePyqAttemptPayload((req.body || {}) as Record<string, unknown>, {
          canonicalSubjectIds: new Set(INITIAL_SUBJECTS.map(s => s.id)),
          minExamYear: MIN_PREVIOUS_EXAM_YEAR,
          maxExamYear: MAX_PREVIOUS_EXAM_YEAR
        });
      } catch (err) {
        if (err instanceof PyqAttemptValidationError) {
          return res.status(err.status).json({ error: err.code, message: err.message });
        }
        throw err;
      }

      const { subjectId, selectedYears, answers: cleanAnswers } = validatedPayload;
      const examSource = parsePyqExamSource(req.body?.examSource);
      if (examSource === null) return res.status(400).json({ error: 'INVALID_EXAM_SOURCE', message: 'Invalid exam source.' });
      const difficulty = req.body?.difficulty ?? 'all';
      if (difficulty !== 'all' && difficulty !== 'easy' && difficulty !== 'medium' && difficulty !== 'hard') {
        return res.status(400).json({ error: 'INVALID_DIFFICULTY', message: 'Invalid difficulty filter.' });
      }
      if (subjectId !== 'all' && !isSubjectAccessible(access, subjectId)) {
        return res.status(403).json({
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(subjectId, 'bn', access.accessLevel === 'free')
        });
      }
      const selectedYearSet = new Set(selectedYears);
      const { startedAt } = req.body || {};

      const pool = await loadAuthoritativePyqPool();
      const poolMap = new Map(pool.map(q => [q.id, q]));

      let correctCount = 0;
      let incorrectCount = 0;
      const yearSet = new Set<number>();
      const items: PreviousYearPracticeAttemptItem[] = [];
      for (const [qId, option] of cleanAnswers.entries()) {
        const row = poolMap.get(qId);
        if (!row) {
          return res.status(400).json({
            error: 'INVALID_QUESTION_ID',
            message: `Question "${qId}" is not an available published ${MIN_PREVIOUS_EXAM_YEAR}+ question.`
          });
        }
        if (subjectId !== 'all' && row.subjectId !== subjectId) {
          return res.status(400).json({
            error: 'QUESTION_FILTER_MISMATCH',
            message: `Question "${qId}" does not belong to the selected subject.`
          });
        }
        if (!isSubjectAccessible(access, row.subjectId)) {
          return res.status(403).json({
            error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
            message: getSubjectAccessDenialMessage(row.subjectId, 'bn', access.accessLevel === 'free')
          });
        }
        if (!matchesPyqExamSource(row.legalReference, examSource) ||
            (difficulty !== 'all' && row.difficulty !== difficulty)) {
          return res.status(400).json({ error: 'QUESTION_FILTER_MISMATCH', message: 'Question does not match the selected exam source or difficulty.' });
        }
        const examYear = Number(row.examYear);
        if (selectedYearSet.size > 0 && !selectedYearSet.has(examYear)) {
          return res.status(400).json({
            error: 'QUESTION_FILTER_MISMATCH',
            message: `Question "${qId}" does not match the selected exam year filter.`
          });
        }
        const isCorrect = option === row.correctOptionIndex;
        if (isCorrect) correctCount++;
        else incorrectCount++;
        yearSet.add(examYear);
        items.push({
          questionId: row.id,
          examYear,
          subjectId: row.subjectId,
          selectedOption: option,
          correctOptionIndex: row.correctOptionIndex,
          isCorrect,
          explanationBn: row.explanationBn || '',
          explanationEn: row.explanationEn || row.explanationBn || '',
          legalReference: row.legalReference || '',
          questionBn: row.questionBn,
          questionEn: row.questionEn || row.questionBn,
          optionsBn: row.optionsBn,
          optionsEn: row.optionsEn && row.optionsEn.length === 4 ? row.optionsEn : row.optionsBn
        });
      }

      const matchingPool = pool.filter(q => {
        if (!matchesPyqExamSource(q.legalReference, examSource) || (difficulty !== 'all' && q.difficulty !== difficulty)) return false;
        if (subjectId !== 'all' && q.subjectId !== subjectId) return false;
        if (subjectId === 'all' && access.accessLevel === 'free' && !isSubjectAccessible(access, q.subjectId)) return false;
        if (selectedYearSet.size > 0 && !selectedYearSet.has(Number(q.examYear))) return false;
        return true;
      });
      const totalQuestions = Math.max(items.length, matchingPool.length);
      const unansweredCount = Math.max(0, totalQuestions - items.length);

      const nowIso = new Date().toISOString();
      const subjectInfo = INITIAL_SUBJECTS.find(s => s.id === subjectId);
      const attempt: PreviousYearPracticeAttempt = {
        ...(examSource !== 'all' ? { examSource } : {}),
        id: `pyq_att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        userId: req.authUser!.uid,
        subjectId,
        subjectNameBn: subjectId === 'all' ? 'সকল বিষয়' : subjectInfo?.nameBn || subjectId,
        subjectNameEn: subjectId === 'all' ? 'All Subjects' : subjectInfo?.nameEn || subjectId,
        years:
          selectedYears.length > 0
            ? selectedYears
            : Array.from(yearSet).sort((a, b) => b - a),
        totalQuestions,
        correctCount,
        incorrectCount,
        unansweredCount,
        netScore: Number((correctCount - incorrectCount * 0.25).toFixed(2)),
        accuracyPercentage: Math.round((correctCount / items.length) * 100),
        startedAt: typeof startedAt === 'string' && !isNaN(Date.parse(startedAt)) ? startedAt : nowIso,
        submittedAt: nowIso,
        status: 'completed',
        items
      };

      if (useFirestore()) {
        await db.collection('pyqPracticeAttempts').doc(attempt.id).set(attempt);
      } else {
        mirror.pyqPracticeAttempts.unshift(attempt);
      }
      return res.json({ success: true, attempt });
    } catch (err) {
      return sendRouteError(res, 'POST /api/previous-year-practice/attempts', err);
    }
  });

  app.get('/api/previous-year-practice/history', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.authUser!.uid;
      const isOwner = isOwnerUser(req.authUser);
      const { access, subCheck } = await resolveExpressPackageAccess(
        uid,
        isOwner,
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      if (!hasPackageCapability(access, 'pyqPractice')) {
        return res.status(403).json({
          error: 'SUBSCRIPTION_REQUIRED',
          message: getPackageAccessDenialMessage('pyqPractice', 'bn', subCheck.active)
        });
      }

      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId.trim() : '';
      let attempts: PreviousYearPracticeAttempt[];
      if (useFirestore()) {
        const snap = await db.collection('pyqPracticeAttempts').where('userId', '==', uid).get();
        attempts = snap.docs.map(d => d.data() as PreviousYearPracticeAttempt);
      } else {
        attempts = mirror.pyqPracticeAttempts.filter(a => a.userId === uid);
      }
      if (subjectId && subjectId !== 'all') {
        attempts = attempts.filter(a => a.subjectId === subjectId);
      }
      attempts.sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt));
      return res.json({ attempts: attempts.slice(0, 50) });
    } catch (err) {
      return sendRouteError(res, 'GET /api/previous-year-practice/history', err);
    }
  });

  app.get('/api/previous-year-practice/history/:id', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.authUser!.uid;
      const isOwner = isOwnerUser(req.authUser);
      const { access, subCheck } = await resolveExpressPackageAccess(
        uid,
        isOwner,
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      if (!hasPackageCapability(access, 'pyqPractice')) {
        return res.status(403).json({
          error: 'SUBSCRIPTION_REQUIRED',
          message: getPackageAccessDenialMessage('pyqPractice', 'bn', subCheck.active)
        });
      }

      const id = decodeURIComponent(String(req.params.id || '')).trim();
      const attempt = useFirestore()
        ? ((await db.collection('pyqPracticeAttempts').doc(id).get()).data() as PreviousYearPracticeAttempt | undefined)
        : mirror.pyqPracticeAttempts.find(a => a.id === id);
      if (!attempt) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Practice attempt not found.' });
      }
      if (attempt.userId !== uid && !isOwner) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Cannot access another student attempt.' });
      }
      return res.json({ attempt });
    } catch (err) {
      return sendRouteError(res, 'GET /api/previous-year-practice/history/:id', err);
    }
  });

  // ---------------------------------------------------------
  // FEATURE 2: ADMIN NOTICE & ANNOUNCEMENT MANAGEMENT + STUDENT FEED
  // ---------------------------------------------------------
  const isNoticeVisibleExpress = (notice: AdminNotice, nowMs: number, isPro: boolean, activePkgId?: string | null) => {
    if (notice.status === 'draft' || notice.status === 'unpublished') return false;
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
    if (notice.audienceType === 'package') return isPro && Boolean(notice.audiencePackageId) && activePkgId === notice.audiencePackageId;
    return false;
  };

  app.get('/api/admin/notices', requireFirebaseAuth, requireOwnerAdmin, async (_req, res) => {
    try {
      const nowMs = Date.now();
      let notices: AdminNotice[] = [];
      if (useFirestore()) {
        const [nSnap, rSnap] = await Promise.all([db.collection('notices').get(), db.collection('noticeReads').get()]);
        const readCounts: Record<string, number> = {};
        rSnap.forEach(d => {
          const nid = String(d.data()?.noticeId || '');
          if (nid) readCounts[nid] = (readCounts[nid] || 0) + 1;
        });
        notices = nSnap.docs.map(d => ({ ...(d.data() as AdminNotice), id: d.id, readCount: readCounts[d.id] || 0 }));
      } else {
        notices = mirror.notices.map(n => ({ ...n, readCount: (mirror.noticeReads[n.id] || []).length }));
      }
      notices.sort((a, b) => Number(b.isPinned) - Number(a.isPinned) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
      return res.json({
        notices,
        stats: {
          total: notices.length,
          published: notices.filter(n => n.status === 'published' && (!n.scheduledAt || Date.parse(n.scheduledAt) <= nowMs)).length,
          scheduled: notices.filter(n => n.status === 'scheduled' || (n.status === 'published' && Boolean(n.scheduledAt) && Date.parse(n.scheduledAt!) > nowMs)).length,
          draft: notices.filter(n => n.status === 'draft').length,
          unpublished: notices.filter(n => n.status === 'unpublished').length,
          totalReads: notices.reduce((acc, n) => acc + Number(n.readCount || 0), 0)
        }
      });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/notices', err);
    }
  });

  app.post('/api/admin/notices', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body || {};
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const titleBn = String(body.titleBn || body.titleEn || '').trim().slice(0, 160);
      const titleEn = String(body.titleEn || body.titleBn || '').trim().slice(0, 160);
      const messageBn = String(body.messageBn || body.messageEn || '').trim().slice(0, 4000);
      const messageEn = String(body.messageEn || body.messageBn || '').trim().slice(0, 4000);
      if (titleBn.length < 2 || messageBn.length < 2) {
        return res.status(400).json({ error: 'INVALID_NOTICE', message: 'Notice title and message (>=2 chars) are required.' });
      }
      const category = String(body.category || 'general_announcement').trim() as NoticeCategory;
      const audienceType = String(body.audienceType || 'all').trim() as NoticeAudienceType;
      const audiencePackageId = audienceType === 'package' && typeof body.audiencePackageId === 'string' ? body.audiencePackageId.trim() : undefined;
      if (audienceType === 'package' && (!audiencePackageId || !isCanonicalPackageId(audiencePackageId))) {
        return res.status(400).json({ error: 'INVALID_AUDIENCE_PACKAGE', message: 'Valid canonical packageId required.' });
      }
      let status = String(body.status || 'published').trim() as NoticeStatus;
      let scheduledAt: string | undefined;
      if (body.scheduledAt) {
        const parsed = new Date(String(body.scheduledAt));
        if (isNaN(parsed.getTime())) {
          return res.status(400).json({ error: 'INVALID_SCHEDULE_DATE', message: 'Invalid scheduledAt datetime.' });
        }
        scheduledAt = parsed.toISOString();
        if (status === 'published' && parsed.getTime() > nowMs) status = 'scheduled';
      }
      const rawId = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : `notice_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
      const existing = useFirestore()
        ? ((await db.collection('notices').doc(rawId).get()).data() as AdminNotice | undefined)
        : mirror.notices.find(n => n.id === rawId);
      const isDueNow = status === 'published' || (status === 'scheduled' && Boolean(scheduledAt) && Date.parse(scheduledAt!) <= nowMs);
      const notice: AdminNotice = {
        id: rawId,
        titleBn,
        titleEn,
        messageBn,
        messageEn,
        category,
        audienceType,
        ...(audiencePackageId ? { audiencePackageId } : {}),
        status,
        ...(scheduledAt ? { scheduledAt } : {}),
        ...(isDueNow ? { publishedAt: existing?.publishedAt || nowIso } : existing?.publishedAt ? { publishedAt: existing.publishedAt } : {}),
        isPinned: Boolean(body.isPinned),
        sendPush: Boolean(body.sendPush),
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
        createdBy: existing?.createdBy || req.authUser!.email || req.authUser!.uid
      };
      if (useFirestore()) {
        await db.collection('notices').doc(notice.id).set(notice);
      } else {
        const idx = mirror.notices.findIndex(n => n.id === notice.id);
        if (idx >= 0) mirror.notices[idx] = notice;
        else mirror.notices.unshift(notice);
      }
      return res.json({ success: true, notice, pushSummary: { attempted: 0, sent: 0 } });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/notices', err);
    }
  });

  app.post('/api/admin/notices/:id/:action(publish|unpublish)', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      const action = String(req.params.action) as 'publish' | 'unpublish';
      const nowIso = new Date().toISOString();
      const existing = useFirestore()
        ? ((await db.collection('notices').doc(id).get()).data() as AdminNotice | undefined)
        : mirror.notices.find(n => n.id === id);
      if (!existing) {
        return res.status(404).json({ error: 'NOTICE_NOT_FOUND', message: 'Notice not found.' });
      }
      const updated: AdminNotice = {
        ...existing,
        status: action === 'publish' ? 'published' : 'unpublished',
        ...(action === 'publish' ? { publishedAt: nowIso } : {}),
        updatedAt: nowIso
      };
      if (action === 'publish') delete updated.scheduledAt;
      if (useFirestore()) {
        await db.collection('notices').doc(id).set(updated);
      } else {
        mirror.notices = mirror.notices.map(n => (n.id === id ? updated : n));
      }
      return res.json({ success: true, notice: updated, pushSummary: { attempted: 0, sent: 0 } });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/notices/:id/action', err);
    }
  });

  app.delete('/api/admin/notices/:id', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      if (useFirestore()) {
        const snap = await db.collection('notices').doc(id).get();
        if (!snap.exists) return res.status(404).json({ error: 'NOTICE_NOT_FOUND', message: 'Notice not found.' });
        await db.collection('notices').doc(id).delete();
      } else {
        const exists = mirror.notices.some(n => n.id === id);
        if (!exists) return res.status(404).json({ error: 'NOTICE_NOT_FOUND', message: 'Notice not found.' });
        mirror.notices = mirror.notices.filter(n => n.id !== id);
        delete mirror.noticeReads[id];
      }
      return res.json({ success: true, deletedId: id });
    } catch (err) {
      return sendRouteError(res, 'DELETE /api/admin/notices/:id', err);
    }
  });

  app.get('/api/notices', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.authUser!.uid;
      const nowMs = Date.now();
      const subCheck = await checkUserHasActiveSubscription(uid, mirror, db, allowMemoryFallback, useFirestore());
      const activePkgId = subCheck.activeSubscription?.packageId || subCheck.activePackageId || null;
      let rawNotices: AdminNotice[] = [];
      const readSet = new Set<string>();
      if (useFirestore()) {
        const [nSnap, rSnap] = await Promise.all([
          db.collection('notices').get(),
          db.collection('noticeReads').where('userId', '==', uid).get()
        ]);
        rawNotices = nSnap.docs.map(d => ({ ...(d.data() as AdminNotice), id: d.id }));
        rSnap.forEach(d => {
          const nid = String(d.data()?.noticeId || '');
          if (nid) readSet.add(nid);
        });
      } else {
        rawNotices = mirror.notices;
        for (const [nid, uids] of Object.entries(mirror.noticeReads)) {
          if (uids.includes(uid)) readSet.add(nid);
        }
      }
      const visible = rawNotices
        .filter(n => isNoticeVisibleExpress(n, nowMs, subCheck.active, activePkgId))
        .map(n => ({ ...n, isRead: readSet.has(n.id) }))
        .sort((a, b) => Number(b.isPinned) - Number(a.isPinned) || Date.parse(b.publishedAt || b.createdAt) - Date.parse(a.publishedAt || a.createdAt));
      return res.json({ notices: visible, unreadCount: visible.filter(n => !n.isRead).length });
    } catch (err) {
      return sendRouteError(res, 'GET /api/notices', err);
    }
  });

  app.post('/api/notices/:id/read', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      const uid = req.authUser!.uid;
      const nowIso = new Date().toISOString();
      if (useFirestore()) {
        await db.collection('noticeReads').doc(`${id}_${uid}`).set({ noticeId: id, userId: uid, readAt: nowIso }, { merge: true });
      } else {
        const arr = mirror.noticeReads[id] || [];
        if (!arr.includes(uid)) mirror.noticeReads[id] = [...arr, uid];
      }
      return res.json({ success: true, noticeId: id, readAt: nowIso });
    } catch (err) {
      return sendRouteError(res, 'POST /api/notices/:id/read', err);
    }
  });

  app.post('/api/notifications/token', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
      if (token.length < 10) {
        return res.status(400).json({ error: 'INVALID_NOTIFICATION_TOKEN', message: 'Valid token is required.' });
      }
      const nowIso = new Date().toISOString();
      const platform = typeof req.body?.platform === 'string' ? req.body.platform.slice(0, 32) : 'web';
      if (useFirestore()) {
        await db.collection('pushTokens').doc(`${req.authUser!.uid}_${token.slice(-16)}`).set({
          userId: req.authUser!.uid,
          token,
          platform,
          updatedAt: nowIso
        });
      } else {
        mirror.pushTokens = [
          ...mirror.pushTokens.filter(t => !(t.userId === req.authUser!.uid && t.token === token)),
          { userId: req.authUser!.uid, token, platform, updatedAt: nowIso }
        ];
      }
      return res.json({ success: true });
    } catch (err) {
      return sendRouteError(res, 'POST /api/notifications/token', err);
    }
  });

  const resolveOptionalPackageAccess = async (req: Request): Promise<PackageAccessProfile | null> => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7).trim();
    if (!token) return null;
    try {
      const decoded = await verifyIdToken(token);
      if (isOwnerUser(decoded)) return null;
      const { access } = await resolveExpressPackageAccess(
        decoded.uid,
        false,
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      return access;
    } catch {
      return null;
    }
  };

  registerContentRoutes({
    app,
    db,
    mirror,
    useFirestore,
    allowMemoryFallback,
    requireFirebaseAuth,
    authenticateSession,
    requireOwnerAdmin,
    resolveOptionalPackageAccess,
    resolveRequiredPackageAccess: async (req: Request) => {
      const authedReq = req as AuthenticatedRequest;
      const uid = authedReq.authUser!.uid;
      const owner = isOwnerUser(authedReq.authUser);
      const { access } = await resolveExpressPackageAccess(
        uid,
        owner,
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      return access;
    },
    sendRouteError,
    questionBankCacheTtlMs: options?.questionBankCacheTtlMs
  });

  registerWrittenAndVivaRoutes({
    app,
    db,
    mirror,
    useFirestore,
    requireFirebaseAuth,
    authenticateSession,
    requireOwnerAdmin,
    resolveOptionalPackageAccess,
    resolveRequiredPackageAccess: async (req: AuthenticatedRequest) => {
      const uid = req.authUser!.uid;
      const owner = isOwnerUser(req.authUser);
      const { access } = await resolveExpressPackageAccess(
        uid,
        owner,
        mirror,
        db,
        allowMemoryFallback,
        useFirestore()
      );
      return access;
    },
    sendRouteError
  });

  // ---------------------------------------------------------
  // PRIVATE UID-ISOLATED STUDENT PROFILE & ADMIN TRIAL EXAMS
  // ---------------------------------------------------------
  const buildExpressProfileAggregate = async (req: AuthenticatedRequest): Promise<StudentProfileAggregate> => {
    const uid = req.authUser!.uid;
    const owner = isOwnerUser(req.authUser);
    const nowMs = Date.now();
    const useFs = useFirestore();

    const [{ access, subCheck, complimentaryAccess }, freeTrial, trialModelTests, profRecord, practiceSummary, favs] =
      await Promise.all([
        resolveExpressPackageAccess(uid, owner, mirror, db, allowMemoryFallback, useFs, nowMs),
        getFreeTrialStatusExpress({
          uid,
          isOwner: owner,
          mirror,
          db,
          allowMemoryFallback,
          useFirestoreDb: useFs,
          nowMs
        }),
        getTrialModelTestStatusExpress({
          uid,
          mirror,
          db,
          useFirestoreDb: useFs,
          allowMemoryFallback
        }),
        resolveOrProvisionStudentProfileExpress({
          uid,
          email: req.authUser!.email || '',
          name: req.authUser!.name || '',
          mirror,
          db,
          useFirestoreDb: useFs,
          allowMemoryFallback
        }),
        getSubjectPracticeProgressSummaryExpress({
          uid,
          mirror,
          db,
          allowMemoryFallback,
          useFirestoreDb: useFs,
          ttlMs: options?.questionBankCacheTtlMs
        }),
        listFavouriteQuestionsExpress({
          uid,
          mirror,
          db,
          allowMemoryFallback,
          useFirestoreDb: useFs
        })
      ]);

    const syllabusProgress = await computeSyllabusProgressExpress({
      uid,
      access,
      mirror,
      db,
      useFirestoreDb: useFs,
      allowMemoryFallback
    });

    let examHistory: ExamResult[] = [];
    let paymentHistory: PaymentRequest[] = [];
    let pyqAttemptsCount = 0;

    if (useFs) {
      const [rSnap, pSnap, pyqSnap] = await Promise.all([
        db.collection('examResults').where('userId', '==', uid).get().catch(() => null),
        db.collection('paymentRequests').where('userId', '==', uid).get().catch(() => null),
        db.collection('pyqPracticeAttempts').where('userId', '==', uid).get().catch(() => null)
      ]);
      examHistory = rSnap ? rSnap.docs.map(d => ({ ...(d.data() as ExamResult), id: d.id })) : [];
      paymentHistory = pSnap ? pSnap.docs.map(d => ({ ...(d.data() as PaymentRequest), id: d.id })) : [];
      pyqAttemptsCount = pyqSnap ? pyqSnap.size : 0;
    } else if (allowMemoryFallback) {
      examHistory = mirror.examResults.filter(r => r.userId === uid);
      paymentHistory = mirror.paymentRequests.filter(p => p.userId === uid);
      pyqAttemptsCount = mirror.pyqPracticeAttempts.filter(p => p.userId === uid).length;
    }

    examHistory.sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt));
    paymentHistory.sort((a, b) => Date.parse(b.requestedAt) - Date.parse(a.requestedAt));

    const uniquePracticed = practiceSummary.overall.uniqueAnswered;
    const correctCount = practiceSummary.subjects.reduce(
      (acc: number, s: { correctCount?: number }) => acc + (s.correctCount || 0),
      0
    );
    const accuracyPercent =
      uniquePracticed > 0 ? Math.min(100, Math.round((correctCount / uniquePracticed) * 100)) : 0;

    const effectivePaidOrComp =
      Boolean(subCheck.active && subCheck.activeSubscription) ||
      isComplimentaryAccessActive(complimentaryAccess, nowMs);

    const subscriptionStatus: 'free' | 'pro' | 'expired' = effectivePaidOrComp
      ? 'pro'
      : freeTrial?.status === 'expired'
      ? 'expired'
      : 'free';

    return {
      uid,
      studentId: profRecord.studentId,
      name: profRecord.name,
      email: profRecord.email || req.authUser!.email || '',
      phone: profRecord.phone || '',
      photoUrl: profRecord.photoUrl || '',
      avatarUrl: profRecord.photoUrl || '',
      role: owner ? 'admin' : 'student',
      registeredAt: profRecord.registeredAt,
      subscriptionStatus,
      currentSubscription: subCheck.activeSubscription || null,
      complimentaryAccess: complimentaryAccess || null,
      freeTrial: freeTrial || null,
      trialModelTests,
      paymentHistory,
      examHistory,
      academicProgress: practiceSummary,
      practiceStats: {
        uniqueQuestionsPracticed: uniquePracticed,
        totalAnsweredAttempts: uniquePracticed,
        correctCount,
        accuracyPercent,
        pyqAttemptsCount
      },
      favouritesCount: favs.length,
      syllabusProgress
    };
  };

  app.get('/api/profile', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const requestedUid = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';
      if (requestedUid && requestedUid !== req.authUser!.uid) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Cannot read another student profile.'
        });
      }
      const profile = await buildExpressProfileAggregate(req);
      return res.json({ profile });
    } catch (err) {
      return sendRouteError(res, 'GET /api/profile', err);
    }
  });

  const handleUpdateProfileExpress = async (req: AuthenticatedRequest, res: Response) => {
    try {
      const uid = req.authUser!.uid;
      const requestedUid = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';
      if (requestedUid && requestedUid !== uid) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Cannot modify another student profile.'
        });
      }

      const body = (req.body || {}) as Record<string, unknown>;
      if (typeof body.uid === 'string' && body.uid.trim() && body.uid.trim() !== uid) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Cannot modify another student profile.' });
      }
      if ('studentId' in body && body.studentId !== undefined) {
        return res.status(400).json({ error: 'IMMUTABLE_FIELD', message: 'Unique Student ID cannot be modified.' });
      }
      if ('role' in body && body.role !== undefined) {
        return res.status(400).json({ error: 'IMMUTABLE_FIELD', message: 'User role cannot be modified.' });
      }

      let nextName: string | undefined;
      if (body.name !== undefined) {
        if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 100) {
          return res.status(400).json({ error: 'INVALID_NAME', message: 'Name must be between 1 and 100 characters.' });
        }
        nextName = body.name.trim();
      }

      let nextPhone: string | undefined;
      if (body.phone !== undefined) {
        if (typeof body.phone !== 'string' || body.phone.trim().length > 24) {
          return res.status(400).json({ error: 'INVALID_PHONE', message: 'Invalid phone number.' });
        }
        const cleanedPhone = body.phone.trim();
        if (cleanedPhone && !/^[+\d\s-]{6,24}$/.test(cleanedPhone)) {
          return res.status(400).json({ error: 'INVALID_PHONE', message: 'Invalid mobile number format.' });
        }
        nextPhone = cleanedPhone;
      }

      const rawPhoto = body.photoUrl !== undefined ? body.photoUrl : body.avatarUrl;
      let nextPhotoUrl: string | undefined;
      if (rawPhoto !== undefined) {
        if (typeof rawPhoto !== 'string' || rawPhoto.trim().length > 2048) {
          return res.status(400).json({ error: 'INVALID_PHOTO_URL', message: 'Photo URL must be under 2048 characters.' });
        }
        const trimmedPhoto = rawPhoto.trim();
        if (trimmedPhoto && !/^(https?:\/\/|\/)/i.test(trimmedPhoto)) {
          return res.status(400).json({ error: 'INVALID_PHOTO_URL', message: 'Photo URL must start with https:// or /.' });
        }
        nextPhotoUrl = trimmedPhoto;
      }

      await updateStudentProfileExpress({
        uid,
        email: req.authUser!.email || '',
        patch: {
          ...(nextName !== undefined ? { name: nextName } : {}),
          ...(nextPhone !== undefined ? { phone: nextPhone } : {}),
          ...(nextPhotoUrl !== undefined ? { photoUrl: nextPhotoUrl } : {})
        },
        mirror,
        db,
        useFirestoreDb: useFirestore(),
        allowMemoryFallback
      });

      const profile = await buildExpressProfileAggregate(req);
      return res.json({ success: true, profile });
    } catch (err) {
      return sendRouteError(res, 'UPDATE_PROFILE', err);
    }
  };

  app.patch('/api/profile', requireFirebaseAuth, authenticateSession, handleUpdateProfileExpress);
  app.put('/api/profile', requireFirebaseAuth, authenticateSession, handleUpdateProfileExpress);

  app.get('/api/free-model-tests/status', requireFirebaseAuth, authenticateSession, async (req: AuthenticatedRequest, res) => {
    try {
      const status = await getTrialModelTestStatusExpress({
        uid: req.authUser!.uid,
        mirror,
        db,
        useFirestoreDb: useFirestore(),
        allowMemoryFallback
      });
      return res.json({ status });
    } catch (err) {
      return sendRouteError(res, 'GET /api/free-model-tests/status', err);
    }
  });



  app.use('/api', (_req, res) => {
    return res.status(404).json({
      error: 'NOT_FOUND',
      message: 'API endpoint not found.'
    });
  });

  return { app, mirror };
}

async function startServer() {
  await probeFirestoreAdminConnectivity();
  const { app, mirror } = createSanadPrepApp();
  const httpServer = http.createServer(app);

  const distDir = resolveWorkspacePath('dist');
  const distIndex = path.resolve(distDir, 'index.html');
  const isProduction = process.env.NODE_ENV === 'production';

  const isStaticModuleOrAssetRequest = (reqPath: string) =>
    reqPath.startsWith('/assets/') ||
    reqPath.startsWith('/src/') ||
    reqPath.startsWith('/node_modules/') ||
    reqPath.startsWith('/@') ||
    /\.(?:js|mjs|cjs|ts|tsx|jsx|css|map|json|webmanifest|png|jpg|jpeg|gif|svg|ico|woff2?|ttf|eot)$/i.test(reqPath);

  if (isProduction && fs.existsSync(distIndex)) {
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          const base = path.basename(filePath);
          if (base === 'sw.js' || base === 'registerSW.js' || base === 'index.html') {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (base === 'manifest.webmanifest') {
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
          }
        }
      })
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) {
        return next();
      }
      if (isStaticModuleOrAssetRequest(req.path)) {
        return res.status(404).type('text/plain').send('Asset not found');
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(distIndex);
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : { server: httpServer }
      },
      ...(disableHmr
        ? {
            plugins: [
              {
                name: 'sanadprep-disable-hmr-ws-client',
                transform(code: string, id: string) {
                  if (id.endsWith('/vite/dist/client/client.mjs') || id.endsWith('\\vite\\dist\\client\\client.mjs')) {
                    return code
                      .replace('transport.connect(createHMRHandler(handleMessage));', '/* HMR WebSocket disabled */')
                      .replace('setupForwardConsoleHandler(transport, forwardConsole);', '/* Console forwarding disabled */');
                  }
                  return undefined;
                }
              }
            ]
          }
        : {}),
      appType: 'spa'
    });
    app.use(vite.middlewares);

    app.get('*', async (req, res, next) => {
      if (req.path.startsWith('/api')) {
        return next();
      }
      if (isStaticModuleOrAssetRequest(req.path)) {
        return res.status(404).type('text/plain').send('Module or asset not found');
      }
      try {
        const indexPath = resolveWorkspacePath('index.html');
        let template = fs.readFileSync(indexPath, 'utf-8');
        template = await vite.transformIndexHtml(req.originalUrl, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
      } catch (e) {
        next(e);
      }
    });
  }

  const portArgIndex = process.argv.indexOf('--port');
  const cliPort = portArgIndex !== -1 ? Number(process.argv[portArgIndex + 1]) : null;
  const PORT = cliPort || (isProduction ? Number(process.env.PORT || 8080) : 3000);

  if (isProduction && parseAllowedOrigins(process.env.ALLOWED_ORIGIN).size === 0) {
    console.warn(
      '[SanadPrep Server] ALLOWED_ORIGIN is empty in production; browser requests from Cloudflare Workers/custom domains will be rejected by CORS until ALLOWED_ORIGIN is configured.'
    );
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Sanad Prep BD Engine running on port ${PORT} [mode: ${isProduction ? 'production' : 'development'}, persistence: ${persistenceState.mode}, questions: ${mirror.questions.length}]`
    );
  });

  httpServer.on('error', (err: any) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use.`);
    } else {
      console.error('Server error:', err);
    }
  });

  const handleShutdown = () => {
    httpServer.close(() => {
      process.exit(0);
    });
  };
  process.on('SIGTERM', handleShutdown);
  process.on('SIGINT', handleShutdown);
}

const isMainEntry =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMainEntry) {
  startServer();
}
