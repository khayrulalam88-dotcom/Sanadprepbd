import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { initializeApp as initializeAdminApp, getApps as getAdminApps, App } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore, Firestore, Timestamp } from 'firebase-admin/firestore';
import {
  FREE_TRIAL_DURATION_MS,
  type ServerQuestion,
  type Question,
  type Exam,
  type ExamAttempt,
  type ExamResult,
  type PaymentRequest,
  type UserSubscription,
  type UserProfile,
  type LeaderboardEntry,
  type Subject,
  type SubscriptionPackage,
  type ExamDateConfig,
  type AuditLog,
  type PreviousYearQuestion,
  type PreviousYearPracticeAttempt,
  type AdminNotice,
  type FavouriteQuestionItem,
  type FreeTrialAccess,
  type SubjectPracticeProgressSummary,
  type SubjectPracticeQueueItem,
  type ContentChapter,
  type ContentTopic,
  type StudyMaterial,
  type PdfProcessingJob,
  type MaterialBookmark,
  type MaterialReadingProgress,
  type DraftingItem,
  type ProblemSolutionItem,
  type CsvImportLog,
  type ComplimentaryCanonicalPackageId,
  type ComplimentaryPackageAccess,
  type ComplimentaryPackageAuditEntry,
  type AdminExamStats,
  type AdminExamAttemptSummary,
  type StudentProfileRecord,
  type TrialModelTestsConfig,
  type TrialModelTestStatus,
  type SyllabusCompletionRecord,
  type SyllabusEntityType,
  type SyllabusProgressDashboard,
  type CanonicalSubjectId,
  type ContentCategoryKey,
  type WrittenQuestion
} from '../../src/types/index.ts';
import { INITIAL_SUBJECTS } from '../../src/data/mockData.ts';
import { INITIAL_EXAMS, SUBJECT_PRACTICE_TESTS } from '../../src/data/initialExams.ts';
import { INITIAL_PACKAGES, INITIAL_EXAM_DATE_CONFIG } from '../../src/data/initialPackages.ts';
import {
  buildFreeTrialAccessSummary,
  createIneligibleFreeTrialSummary,
  evaluatePackageAccess,
  isCanonicalComplimentaryPackageId,
  isComplimentaryAccessActive,
  MAX_TRIAL_MODEL_TESTS,
  type PackageAccessProfile
} from '../../src/utils/packageAccess.ts';
import {
  buildSyllabusCatalogFromEntities,
  buildSyllabusItemKey,
  computeSyllabusProgressDashboard
} from '../../src/utils/syllabusProgress.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function resolveWorkspacePath(...segments: string[]): string {
  const candidates = [
    path.resolve(process.cwd(), ...segments),
    path.resolve(__dirname, ...segments),
    path.resolve(__dirname, '..', ...segments),
    path.resolve(__dirname, '../..', ...segments)
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[0];
}

export const OWNER_ADMIN_UID = 'PjBRV7LAQ8cIwOdM3z474A16dWg2';
export const OWNER_ADMIN_EMAIL = 'khayrulalam88@gmail.com';
function loadServerJson<T>(relativePath: string, fallback: T): T {
  try {
    const fullPath = resolveWorkspacePath(...relativePath.split('/'));
    if (fs.existsSync(fullPath)) {
      return JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as T;
    }
  } catch (err) {
    console.warn(`Failed to load ${relativePath}:`, err);
  }
  return fallback;
}

const appletFirebaseConfig = loadServerJson<{ projectId?: string; firestoreDatabaseId?: string }>(
  'firebase-applet-config.json',
  {}
);

export const EXPECTED_FIREBASE_PROJECT_ID =
  appletFirebaseConfig.projectId?.trim() || 'galvanic-aviary-tzp2g';
export const EXPECTED_FIREBASE_DATABASE_ID =
  appletFirebaseConfig.firestoreDatabaseId?.trim() ||
  'ai-studio-barcouncilmcqpre-9a5aecc8-3819-4aeb-b7e2-c6066b637cab';

export const FIREBASE_PROJECT_ID =
  (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || EXPECTED_FIREBASE_PROJECT_ID).trim() ||
  EXPECTED_FIREBASE_PROJECT_ID;

export function resolveEffectiveDatabaseId(rawEnvDbId?: string): string {
  const trimmed = (rawEnvDbId || '').trim();
  if (!trimmed) {
    return EXPECTED_FIREBASE_DATABASE_ID;
  }
  if (trimmed === FIREBASE_PROJECT_ID || trimmed === EXPECTED_FIREBASE_PROJECT_ID) {
    console.warn(
      `[SanadPrep Server] Ignoring FIREBASE_DATABASE_ID "${trimmed}" because it matches the Firebase Project ID; using named database "${EXPECTED_FIREBASE_DATABASE_ID}".`
    );
    return EXPECTED_FIREBASE_DATABASE_ID;
  }
  return trimmed;
}

export const FIREBASE_DATABASE_ID = resolveEffectiveDatabaseId(
  process.env.FIREBASE_DATABASE_ID || process.env.VITE_FIREBASE_DATABASE_ID
);

export function initFirebaseAdminApp(): App {
  if (getAdminApps().length > 0) {
    return getAdminApps()[0];
  }
  // Keyless Application Default Credentials (ADC / Workload Identity on Cloud Run / local gcloud ADC)
  return initializeAdminApp({ projectId: FIREBASE_PROJECT_ID });
}

export const adminApp = initFirebaseAdminApp();
export const adminAuth = getAdminAuth(adminApp);
export const adminDb: Firestore = getFirestore(adminApp, FIREBASE_DATABASE_ID);

export function getConfiguredDatabaseInfo(db: Firestore = adminDb): {
  projectId: string;
  configuredDatabaseId: string;
  sdkDatabaseId: string | undefined;
  expectedDatabaseId: string;
  matchesExpected: boolean;
} {
  const sdkDatabaseId =
    (db as unknown as { databaseId?: string; _settings?: { databaseId?: string } }).databaseId ||
    (db as unknown as { _settings?: { databaseId?: string } })._settings?.databaseId;
  const resolvedDbId = sdkDatabaseId || FIREBASE_DATABASE_ID;
  const matchesExpected =
    FIREBASE_DATABASE_ID === EXPECTED_FIREBASE_DATABASE_ID &&
    resolvedDbId === EXPECTED_FIREBASE_DATABASE_ID;

  return {
    projectId: FIREBASE_PROJECT_ID,
    configuredDatabaseId: FIREBASE_DATABASE_ID,
    sdkDatabaseId,
    expectedDatabaseId: EXPECTED_FIREBASE_DATABASE_ID,
    matchesExpected
  };
}

export function assertExpectedNamedDatabase(db: Firestore = adminDb): {
  valid: boolean;
  reason?: string;
} {
  const info = getConfiguredDatabaseInfo(db);
  if (!info.configuredDatabaseId || info.configuredDatabaseId === '(default)') {
    return {
      valid: false,
      reason: `Refusing default/empty Firestore database "${info.configuredDatabaseId}". Expected "${EXPECTED_FIREBASE_DATABASE_ID}".`
    };
  }
  if (info.configuredDatabaseId !== EXPECTED_FIREBASE_DATABASE_ID) {
    return {
      valid: false,
      reason: `Configured FIREBASE_DATABASE_ID "${info.configuredDatabaseId}" does not match expected "${EXPECTED_FIREBASE_DATABASE_ID}".`
    };
  }
  if (info.sdkDatabaseId && info.sdkDatabaseId !== EXPECTED_FIREBASE_DATABASE_ID) {
    return {
      valid: false,
      reason: `Firestore SDK instance bound to "${info.sdkDatabaseId}" instead of "${EXPECTED_FIREBASE_DATABASE_ID}".`
    };
  }
  return { valid: true };
}

export function isPermissionOrCredentialError(err: unknown): boolean {
  const code = (err as { code?: number | string })?.code;
  const msg = String((err as { message?: string })?.message || err || '').toLowerCase();
  return (
    code === 7 ||
    code === 16 ||
    code === 'permission-denied' ||
    msg.includes('permission_denied') ||
    msg.includes('permission denied') ||
    msg.includes('could not load the default credentials') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('unauthenticated')
  );
}

export function isAlreadyExistsError(err: unknown): boolean {
  const code = (err as { code?: number | string })?.code;
  const msg = String((err as { message?: string })?.message || err || '').toLowerCase();
  return code === 6 || code === 'already-exists' || msg.includes('already exists') || msg.includes('already_exists');
}

export function timestampToIso(value: unknown): string | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  if (typeof value === 'string') {
    const d = new Date(value);
    return isNaN(d.getTime()) ? value : d.toISOString();
  }
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof (value as { toDate?: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === 'object' && value !== null) {
    const t = value as {
      seconds?: number;
      nanoseconds?: number;
      _seconds?: number;
      _nanoseconds?: number;
    };
    const seconds = typeof t.seconds === 'number' ? t.seconds : t._seconds;
    const nanoseconds = typeof t.nanoseconds === 'number'
      ? t.nanoseconds
      : (typeof t._nanoseconds === 'number' ? t._nanoseconds : 0);

    if (typeof seconds === 'number' && Number.isFinite(seconds) &&
        Number.isFinite(nanoseconds)) {
      const date = new Date(seconds * 1000 + Math.floor(nanoseconds / 1e6));
      return isNaN(date.getTime()) ? undefined : date.toISOString();
    }
  }
  if (value instanceof Date) {
    return isNaN(value.getTime()) ? undefined : value.toISOString();
  }
  return undefined;
}

export function isoToTimestamp(value?: string | Date | null): Timestamp | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (isNaN(d.getTime())) return null;
  return Timestamp.fromDate(d);
}

export function sanitizeQuestionForClient(q: ServerQuestion | Question): Question {
  const { correctOptionIndex: _c, explanationBn: _eb, explanationEn: _ee, ...sanitized } = q;
  return sanitized;
}

export function getSafeDiagnosticError(err: unknown): { code?: string | number; message: string } {
  const code = (err as { code?: number | string })?.code;
  const rawMessage = err instanceof Error ? err.message : String(err || 'Unknown database error');
  // Redact any accidental bearer tokens, private keys, API keys, or key query params from diagnostics
  const sanitizedMessage = rawMessage
    .replace(/-----BEGIN [A-Z ]+-----[\s\S]*?-----END [A-Z ]+-----/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/([?&](?:key|api_key|apiKey)=)[^&\s"']+/gi, '$1[REDACTED]')
    .slice(0, 240);
  return { ...(code !== undefined ? { code } : {}), message: sanitizedMessage };
}

export interface PersistenceState {
  mode: 'firestore' | 'memory-fallback' | 'unavailable';
  lastCheckedAt: string;
  reason?: string;
}

export const persistenceState: PersistenceState = {
  mode: 'firestore',
  lastCheckedAt: new Date().toISOString()
};

export async function probeFirestoreAdminConnectivity(db: Firestore = adminDb): Promise<PersistenceState> {
  const isProd = process.env.NODE_ENV === 'production';
  const dbGuard = assertExpectedNamedDatabase(db);
  if (!dbGuard.valid) {
    persistenceState.lastCheckedAt = new Date().toISOString();
    persistenceState.mode = isProd ? 'unavailable' : 'memory-fallback';
    persistenceState.reason = dbGuard.reason;
    console.error('[SanadPrep Server] Named database check failed:', dbGuard.reason);
    return persistenceState;
  }

  const probeTimeoutMs = isProd ? 6000 : 2000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`PERMISSION_DENIED_TIMEOUT: Firestore Admin probe timed out after ${probeTimeoutMs}ms`));
      }, probeTimeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
    });

    await Promise.race([db.collection('config').limit(1).get(), timeoutPromise]);
    persistenceState.mode = 'firestore';
    persistenceState.lastCheckedAt = new Date().toISOString();
    delete persistenceState.reason;
  } catch (err: unknown) {
    const safeErr = getSafeDiagnosticError(err);
    persistenceState.lastCheckedAt = new Date().toISOString();
    if (isProd) {
      persistenceState.mode = 'unavailable';
      persistenceState.reason =
        'Authoritative Firestore connectivity unavailable in production; in-memory fallback disabled.';
      console.error('[SanadPrep Server] Production Firestore probe failed:', safeErr.code || '', safeErr.message);
    } else if (isPermissionOrCredentialError(err)) {
      persistenceState.mode = 'memory-fallback';
      persistenceState.reason =
        'Development mode: Admin SDK lacks Firestore IAM permissions; using development memory store alongside Auth verification.';
      console.warn('[SanadPrep Server]', persistenceState.reason);
    } else {
      persistenceState.mode = 'memory-fallback';
      persistenceState.reason = safeErr.message;
      console.warn('[SanadPrep Server] Development Firestore probe notice:', safeErr.message);
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
  return persistenceState;
}

let inFlightProdProbe: Promise<PersistenceState> | null = null;
let lastProdProbeAttemptMs = 0;

export async function ensureProductionFirestoreReady(
  db: Firestore = adminDb,
  minRetryIntervalMs = 15_000
): Promise<PersistenceState> {
  if (process.env.NODE_ENV !== 'production') {
    return persistenceState;
  }
  if (persistenceState.mode === 'firestore') {
    return persistenceState;
  }
  if (!assertExpectedNamedDatabase(db).valid) {
    persistenceState.mode = 'unavailable';
    return persistenceState;
  }
  const now = Date.now();
  if (inFlightProdProbe) {
    return inFlightProdProbe;
  }
  if (now - lastProdProbeAttemptMs < minRetryIntervalMs) {
    return persistenceState;
  }
  lastProdProbeAttemptMs = now;
  inFlightProdProbe = probeFirestoreAdminConnectivity(db).finally(() => {
    inFlightProdProbe = null;
  });
  return inFlightProdProbe;
}

// Initial authoritative question bank store loaded ONLY on backend
const FULL_QUESTIONS_RAW = loadServerJson<ServerQuestion[]>('server/data/questionBankFull.json', []);

export interface MemoryMirror {
  packages: SubscriptionPackage[];
  examDateConfig: ExamDateConfig;
  paymentSettings: {
    bkashNumber: string;
    nagadNumber: string;
    packagePrice: number;
    instructionsBn?: string;
    instructionsEn?: string;
    whatsappNumber: string;
    whatsappMessage: string;
  };
  supportSettings: {
    whatsappNumber: string;
    whatsappMessage: string;
  };
  subjects: Subject[];
  questions: ServerQuestion[];
  exams: Exam[];
  users: Record<string, UserProfile>;
  paymentRequests: PaymentRequest[];
  subscriptions: UserSubscription[];
  sessions: Record<string, {
    sessionId: string;
    userId: string;
    userEmail: string;
    userName: string;
    deviceInfo: string;
    createdAt: string;
    lastActiveAt: string;
    status: 'active' | 'revoked';
    revokedReason?: string;
  }>;
  userActiveSessions: Record<string, string>;
  examAttempts: Record<string, ExamAttempt>;
  examResults: ExamResult[];
  leaderboard: LeaderboardEntry[];
  auditLogs: AuditLog[];
  previousYearQuestions: PreviousYearQuestion[];
  pyqPracticeAttempts: PreviousYearPracticeAttempt[];
  notices: AdminNotice[];
  noticeReads: Record<string, string[]>;
  pushTokens: Array<{ userId: string; token: string; platform: string; updatedAt: string }>;
  practiceProgress: Record<
    string,
    Record<
      string,
      {
        subjectId: string;
        firstAnsweredAt: string;
        lastAnsweredAt: string;
        attemptsCount: number;
        lastSelectedOption: number;
        lastIsCorrect: boolean;
      }
    >
  >;
  practiceCycles: Record<
    string,
    Record<
      string,
      {
        cycleNumber: number;
        answeredIds: string[];
        updatedAt: string;
      }
    >
  >;
  favourites: Record<string, Array<{ questionId: string; subjectId: string; createdAt: string }>>;
  examQuestionSnapshots: Record<
    string,
    Array<Question & { examYear?: number | null; bankType?: 'general' | 'previous_year' }>
  >;
  examQuestionKeySnapshots: Record<
    string,
    Record<
      string,
      {
        correctOptionIndex: number;
        explanationBn: string;
        explanationEn: string;
        legalReference: string;
      }
    >
  >;
  contentChapters: ContentChapter[];
  contentTopics: ContentTopic[];
  studyMaterials: StudyMaterial[];
  pdfJobs: PdfProcessingJob[];
  materialBookmarks: MaterialBookmark[];
  materialProgress: MaterialReadingProgress[];
  draftingItems: DraftingItem[];
  problemSolutions: ProblemSolutionItem[];
  csvImportLogs: CsvImportLog[];
  freeTrials: Record<string, FreeTrialRecord>;
  complimentaryAccess: Record<string, ComplimentaryPackageAccess>;
  complimentaryAuditLogs: ComplimentaryPackageAuditEntry[];
  designatedModelTestLocks: Record<
    string,
    {
      userId: string;
      examId: string;
      attemptId: string;
      status: 'in_progress' | 'submitted' | 'timed_out';
      createdAt: string;
      updatedAt: string;
    }
  >;
  writtenQuestions: import('../../src/types/index.ts').WrittenQuestion[];
  writtenSubmissions: import('../../src/types/index.ts').WrittenSubmission[];
  vivaQuestions: import('../../src/types/index.ts').VivaQuestion[];
  vivaFavourites: Record<string, Array<{ vivaQuestionId: string; subjectId: string; createdAt: string }>>;
  contentTrashAudit: import('../../src/types/index.ts').ContentTrashAuditEntry[];
  studentProfiles: Record<string, StudentProfileRecord>;
  trialModelTestsConfig: TrialModelTestsConfig;
  trialExamReservations: Record<
    string,
    {
      userId: string;
      examId: string;
      attemptId: string;
      status: 'in_progress' | 'submitted' | 'timed_out';
      createdAt: string;
      updatedAt: string;
    }
  >;
  syllabusCompletions: Record<string, SyllabusCompletionRecord[]>;
}

export interface FreeTrialRecord {
  uid: string;
  normalizedEmail: string;
  registeredAt: string;
  activatedAt: string;
  expiresAt: string;
  status: 'active' | 'expired';
  trialGranted: boolean;
  denialReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export function createMemoryMirror(): MemoryMirror {
  return {
    packages: INITIAL_PACKAGES.map(p => ({ ...p })),
    examDateConfig: { ...INITIAL_EXAM_DATE_CONFIG },
    paymentSettings: {
      bkashNumber: '01712607777',
      nagadNumber: '01712607777',
      packagePrice: 300,
      instructionsBn: 'বিকাশ বা নগদ সেন্ড মানি (Personal) করে ট্রানজেকশন আইডি দিন।',
      instructionsEn: 'Send Money to the bKash or Nagad Personal number above and submit your TrxID.',
      whatsappNumber: '+8801671819027',
      whatsappMessage: 'Hello Sanad Prep BD Support, I need help with my account or subscription.'
    },
    supportSettings: {
      whatsappNumber: '+8801671819027',
      whatsappMessage: 'Hello Sanad Prep BD Support, I need help with my account or subscription.'
    },
    subjects: INITIAL_SUBJECTS.map(s => ({ ...s })),
    questions: FULL_QUESTIONS_RAW.map(q => ({ ...q })),
    exams: INITIAL_EXAMS.map(e => ({ ...e })),
    users: {},
    paymentRequests: [],
    subscriptions: [],
    sessions: {},
    userActiveSessions: {},
    examAttempts: {},
    examResults: [],
    leaderboard: [],
    auditLogs: [
      {
        id: 'log_boot',
        userId: 'admin_sys',
        userName: 'Sanad Prep BD System',
        action: 'SERVER_BOOT',
        details: `Initialized with ${FULL_QUESTIONS_RAW.length} full MCQs and ${INITIAL_EXAMS.length} exams.`,
        timestamp: new Date().toISOString()
      }
    ],
    previousYearQuestions: [],
    pyqPracticeAttempts: [],
    notices: [],
    noticeReads: {},
    pushTokens: [],
    practiceProgress: {},
    practiceCycles: {},
    favourites: {},
    examQuestionSnapshots: {},
    examQuestionKeySnapshots: {},
    contentChapters: [],
    contentTopics: [],
    studyMaterials: [],
    pdfJobs: [],
    materialBookmarks: [],
    materialProgress: [],
    draftingItems: [],
    problemSolutions: [],
    freeTrials: {},
    complimentaryAccess: {},
    complimentaryAuditLogs: [],
    designatedModelTestLocks: {},
    writtenQuestions: [],
    writtenSubmissions: [],
    vivaQuestions: [],
    vivaFavourites: {},
    contentTrashAudit: [],
    csvImportLogs: [],
    studentProfiles: {},
    trialModelTestsConfig: {
      examIds: [],
      maxAttempts: MAX_TRIAL_MODEL_TESTS,
      updatedAt: new Date(0).toISOString()
    },
    trialExamReservations: {},
    syllabusCompletions: {}
  };
}

// =========================================================================
// DISTRIBUTED FIRESTORE-BACKED RATE LIMITER (Fixed Window Counter)
// =========================================================================
interface MemoryRateLimitBucket {
  count: number;
  windowStartMs: number;
  windowEndMs: number;
}

const memoryRateLimitBuckets = new Map<string, MemoryRateLimitBucket>();

export function clearRateLimitBucketsForTests(): void {
  memoryRateLimitBuckets.clear();
}

export async function consumeRateLimit(options: {
  key: string;
  windowMs: number;
  maxRequests: number;
  db?: Firestore;
  useFirestoreDb: boolean;
  nowMs?: number;
}): Promise<{ allowed: boolean; remaining: number; limit: number; retryAfterSeconds: number }> {
  const nowMs = options.nowMs ?? Date.now();
  const safeKey = options.key.replace(/[^a-zA-Z0-9_.:-]/g, '_').slice(0, 180);
  const windowStartMs = Math.floor(nowMs / options.windowMs) * options.windowMs;
  const windowEndMs = windowStartMs + options.windowMs;
  const retryAfterSeconds = Math.max(1, Math.ceil((windowEndMs - nowMs) / 1000));

  if (options.useFirestoreDb) {
    const db = options.db || adminDb;
    const bucketRef = db.collection('rateLimits').doc(safeKey);
    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(bucketRef);
      const data = snap.exists ? (snap.data() as Partial<MemoryRateLimitBucket>) : undefined;
      const isSameWindow =
        typeof data?.windowStartMs === 'number' && data.windowStartMs === windowStartMs;
      const currentCount = isSameWindow && typeof data?.count === 'number' ? data.count : 0;

      if (currentCount >= options.maxRequests) {
        return {
          allowed: false,
          remaining: 0,
          limit: options.maxRequests,
          retryAfterSeconds
        };
      }

      const nextCount = currentCount + 1;
      tx.set(bucketRef, {
        count: nextCount,
        windowStartMs,
        windowEndMs,
        updatedAt: new Date(nowMs).toISOString()
      });

      return {
        allowed: true,
        remaining: Math.max(0, options.maxRequests - nextCount),
        limit: options.maxRequests,
        retryAfterSeconds
      };
    });
    return result;
  }

  const existing = memoryRateLimitBuckets.get(safeKey);
  const currentCount =
    existing && existing.windowStartMs === windowStartMs ? existing.count : 0;

  if (currentCount >= options.maxRequests) {
    return {
      allowed: false,
      remaining: 0,
      limit: options.maxRequests,
      retryAfterSeconds
    };
  }

  const nextCount = currentCount + 1;
  memoryRateLimitBuckets.set(safeKey, {
    count: nextCount,
    windowStartMs,
    windowEndMs
  });

  // Periodic cleanup of stale buckets to keep memory bounded
  if (memoryRateLimitBuckets.size > 5000) {
    for (const [k, b] of memoryRateLimitBuckets.entries()) {
      if (b.windowEndMs <= nowMs) {
        memoryRateLimitBuckets.delete(k);
      }
    }
  }

  return {
    allowed: true,
    remaining: Math.max(0, options.maxRequests - nextCount),
    limit: options.maxRequests,
    retryAfterSeconds
  };
}

// Authoritative check whether a user currently holds an active non-expired Pro subscription
export async function checkUserHasActiveSubscription(
  uid: string,
  mirror: MemoryMirror,
  db: Firestore = adminDb,
  allowMemoryFallback = false,
  useFirestoreDb = true
): Promise<{
  active: boolean;
  activeSubscription: UserSubscription | null;
  activePackageId?: string | null;
  reason?: string;
}> {
  const nowMs = Date.now();

  if (useFirestoreDb) {
    try {
      const [userSnap, subSnap] = await Promise.all([
        db.collection('users').doc(uid).get(),
        db.collection('subscriptions').where('userId', '==', uid).get()
      ]);

      let matchedSub: UserSubscription | null = null;
      subSnap.forEach(d => {
        const raw = d.data();
        const subExp = timestampToIso(raw.expiresAt);
        if (!matchedSub && raw.status === 'active' && subExp && new Date(subExp).getTime() > nowMs) {
          matchedSub = {
            ...(raw as Omit<UserSubscription, 'id'>),
            id: d.id,
            activatedAt: timestampToIso(raw.activatedAt) || new Date().toISOString(),
            expiresAt: subExp,
            createdAt: timestampToIso(raw.createdAt) || new Date().toISOString()
          };
        }
      });

      const userActivePackageId =
        userSnap.exists && typeof userSnap.data()?.activePackageId === 'string'
          ? (userSnap.data()?.activePackageId as string).trim() || null
          : null;

      if (matchedSub) {
        return {
          active: true,
          activeSubscription: matchedSub,
          activePackageId: (matchedSub as UserSubscription).packageId || userActivePackageId
        };
      }

      if (userSnap.exists) {
        const uData = userSnap.data() || {};
        const expiryIso = timestampToIso(uData.subscriptionExpiresAt);
        if (uData.subscriptionStatus === 'pro' && expiryIso && new Date(expiryIso).getTime() > nowMs) {
          return {
            active: true,
            activeSubscription: null,
            activePackageId: userActivePackageId
          };
        }
      }

      return { active: false, activeSubscription: null, activePackageId: null, reason: 'NO_ACTIVE_SUBSCRIPTION' };
    } catch (err) {
      if (!allowMemoryFallback) {
        throw err;
      }
      if (!isPermissionOrCredentialError(err)) {
        console.warn('[SubscriptionCheck] Development fallback:', getSafeDiagnosticError(err).message);
      }
    }
  }

  if (!allowMemoryFallback) {
    throw new Error('FIRESTORE_UNAVAILABLE: Subscription check requires Firestore in production.');
  }

  // Development-only memory fallback
  const memUser = mirror.users[uid];
  if (
    memUser &&
    memUser.subscriptionStatus === 'pro' &&
    memUser.subscriptionExpiresAt &&
    new Date(memUser.subscriptionExpiresAt).getTime() > nowMs
  ) {
    const matchedSub =
      mirror.subscriptions.find(
        s => s.userId === uid && s.status === 'active' && new Date(s.expiresAt).getTime() > nowMs
      ) || null;
    return {
      active: true,
      activeSubscription: matchedSub,
      activePackageId: matchedSub?.packageId || memUser.activePackageId || null
    };
  }

  const activeSub =
    mirror.subscriptions.find(
      s => s.userId === uid && s.status === 'active' && new Date(s.expiresAt).getTime() > nowMs
    ) || null;
  if (activeSub) {
    return {
      active: true,
      activeSubscription: activeSub,
      activePackageId: activeSub.packageId || null
    };
  }

  return { active: false, activeSubscription: null, activePackageId: null, reason: 'EXPIRED_OR_FREE' };
}

function normalizeTrialEmailExpress(rawEmail?: string | null): string {
  return typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
}

function recordToFreeTrialAccess(rec: FreeTrialRecord, nowMs: number): FreeTrialAccess {
  if (!rec.trialGranted) {
    return createIneligibleFreeTrialSummary(
      'ineligible',
      rec.denialReason || 'TRIAL_ALREADY_USED'
    );
  }
  return buildFreeTrialAccessSummary({
    registeredAt: rec.registeredAt,
    activatedAt: rec.activatedAt,
    expiresAt: rec.expiresAt,
    trialGranted: true,
    denialReason: rec.denialReason,
    nowMs
  });
}

function docToFreeTrialRecord(raw: Record<string, unknown>, docId: string): FreeTrialRecord | null {
  const registeredAt = timestampToIso(raw.registeredAt);
  const activatedAt = timestampToIso(raw.activatedAt) || registeredAt;
  const expiresAt = timestampToIso(raw.expiresAt);
  if (!registeredAt || !activatedAt || !expiresAt) return null;
  const trialGranted = raw.trialGranted !== false;
  const expMs = Date.parse(expiresAt);
  return {
    uid: typeof raw.uid === 'string' && raw.uid.trim() ? raw.uid.trim() : docId,
    normalizedEmail: normalizeTrialEmailExpress(
      typeof raw.normalizedEmail === 'string' ? raw.normalizedEmail : ''
    ),
    registeredAt,
    activatedAt,
    expiresAt,
    status: trialGranted && Number.isFinite(expMs) && expMs > Date.now() ? 'active' : 'expired',
    trialGranted,
    denialReason: typeof raw.denialReason === 'string' && raw.denialReason ? raw.denialReason : null,
    createdAt: timestampToIso(raw.createdAt) || registeredAt,
    updatedAt: timestampToIso(raw.updatedAt) || registeredAt
  };
}

export async function getFreeTrialStatusExpress(params: {
  uid: string;
  isOwner?: boolean;
  mirror: MemoryMirror;
  db?: Firestore;
  allowMemoryFallback?: boolean;
  useFirestoreDb?: boolean;
  nowMs?: number;
}): Promise<FreeTrialAccess> {
  const nowMs = params.nowMs ?? Date.now();
  if (params.isOwner) {
    return createIneligibleFreeTrialSummary('not_applicable', 'OWNER_ADMIN');
  }
  const db = params.db || adminDb;
  const useFirestoreDb = params.useFirestoreDb !== false;

  if (useFirestoreDb) {
    try {
      const snap = await db.collection('freeTrials').doc(params.uid).get();
      if (snap.exists) {
        const rec = docToFreeTrialRecord((snap.data() || {}) as Record<string, unknown>, snap.id);
        if (rec) return recordToFreeTrialAccess(rec, nowMs);
      }
      return createIneligibleFreeTrialSummary('ineligible', 'NO_TRIAL_RECORD');
    } catch (err) {
      if (!params.allowMemoryFallback) throw err;
    }
  }

  if (!params.allowMemoryFallback) {
    throw new Error('FIRESTORE_UNAVAILABLE: Trial check requires Firestore in production.');
  }

  const memRec = params.mirror.freeTrials[params.uid];
  if (memRec) {
    return recordToFreeTrialAccess(memRec, nowMs);
  }
  return createIneligibleFreeTrialSummary('ineligible', 'NO_TRIAL_RECORD');
}

async function hasPriorAccountActivityExpress(params: {
  uid: string;
  mirror: MemoryMirror;
  db: Firestore;
  allowMemoryFallback: boolean;
  useFirestoreDb: boolean;
}): Promise<boolean> {
  const { uid, mirror, db, useFirestoreDb } = params;
  if (useFirestoreDb) {
    try {
      const [subSnap, paySnap, resSnap, attSnap] = await Promise.all([
        db.collection('subscriptions').where('userId', '==', uid).limit(1).get(),
        db.collection('paymentRequests').where('userId', '==', uid).limit(1).get(),
        db.collection('examResults').where('userId', '==', uid).limit(1).get(),
        db.collection('examAttempts').where('userId', '==', uid).limit(1).get()
      ]);
      return !subSnap.empty || !paySnap.empty || !resSnap.empty || !attSnap.empty;
    } catch (err) {
      if (!params.allowMemoryFallback) throw err;
    }
  }

  const hasSub = mirror.subscriptions.some(s => s.userId === uid);
  const hasPay = mirror.paymentRequests.some(p => p.userId === uid);
  const hasResult = mirror.examResults.some(r => r.userId === uid);
  const hasAttempt = Object.values(mirror.examAttempts).some(a => a.userId === uid);
  return hasSub || hasPay || hasResult || hasAttempt;
}

export async function provisionOrGetFreeTrialExpress(params: {
  uid: string;
  email?: string | null;
  isOwner?: boolean;
  isNewRegistration?: boolean;
  mirror: MemoryMirror;
  db?: Firestore;
  allowMemoryFallback?: boolean;
  useFirestoreDb?: boolean;
  nowMs?: number;
}): Promise<FreeTrialAccess> {
  const nowMs = params.nowMs ?? Date.now();
  if (params.isOwner) {
    return createIneligibleFreeTrialSummary('not_applicable', 'OWNER_ADMIN');
  }

  const db = params.db || adminDb;
  const useFirestoreDb = params.useFirestoreDb !== false;
  const allowMemoryFallback = Boolean(params.allowMemoryFallback);

  const existing = await getFreeTrialStatusExpress({
    uid: params.uid,
    isOwner: false,
    mirror: params.mirror,
    db,
    allowMemoryFallback,
    useFirestoreDb,
    nowMs
  });
  if (
    existing.trialGranted ||
    (existing.denialReason && existing.denialReason !== 'NO_TRIAL_RECORD')
  ) {
    return existing;
  }

  const normalizedEmail = normalizeTrialEmailExpress(params.email);
  const nowIso = new Date(nowMs).toISOString();

  // Check normalized email uniqueness across all existing granted trials
  let duplicateEmailUid: string | null = null;
  if (normalizedEmail) {
    if (useFirestoreDb) {
      try {
        const emailSnap = await db
          .collection('freeTrials')
          .where('normalizedEmail', '==', normalizedEmail)
          .get();
        if (emailSnap && !emailSnap.empty) {
          const hitDoc = emailSnap.docs.find(
            d => d.id !== params.uid && d.data()?.trialGranted === true
          );
          if (hitDoc) {
            duplicateEmailUid = hitDoc.id;
          }
        }
      } catch {
        // Non-fatal fallback if index or query unavailable
      }
    } else if (allowMemoryFallback) {
      const memDup = Object.values(params.mirror.freeTrials).find(
        t => t.normalizedEmail === normalizedEmail && t.trialGranted && t.uid !== params.uid
      );
      if (memDup) duplicateEmailUid = memDup.uid;
    }
  }

  const saveTrialRecord = async (rec: FreeTrialRecord): Promise<void> => {
    if (useFirestoreDb) {
      await db.collection('freeTrials').doc(rec.uid).set({
        uid: rec.uid,
        normalizedEmail: rec.normalizedEmail,
        registeredAt: isoToTimestamp(rec.registeredAt),
        activatedAt: isoToTimestamp(rec.activatedAt),
        expiresAt: isoToTimestamp(rec.expiresAt),
        status: rec.status,
        trialGranted: rec.trialGranted,
        denialReason: rec.denialReason,
        createdAt: isoToTimestamp(rec.createdAt),
        updatedAt: isoToTimestamp(rec.updatedAt)
      });
    } else if (allowMemoryFallback) {
      params.mirror.freeTrials[rec.uid] = rec;
    }
  };

  if (duplicateEmailUid) {
    await saveTrialRecord({
      uid: params.uid,
      normalizedEmail,
      registeredAt: nowIso,
      activatedAt: nowIso,
      expiresAt: nowIso,
      status: 'expired',
      trialGranted: false,
      denialReason: 'TRIAL_ALREADY_USED_FOR_EMAIL',
      createdAt: nowIso,
      updatedAt: nowIso
    }).catch(() => undefined);
    return createIneligibleFreeTrialSummary('ineligible', 'TRIAL_ALREADY_USED_FOR_EMAIL');
  }

  let registeredAtMs: number | null = null;
  if (useFirestoreDb) {
    const userSnap = await db.collection('users').doc(params.uid).get().catch(() => null);
    if (userSnap?.exists) {
      const uData = userSnap.data() || {};
      const candidateIso =
        timestampToIso(userSnap.createTime) ||
        timestampToIso(uData.createdAt) ||
        (typeof uData.createdAt === 'string' ? uData.createdAt : undefined);
      if (candidateIso) {
        const parsed = Date.parse(candidateIso);
        if (Number.isFinite(parsed)) registeredAtMs = Math.min(parsed, nowMs);
      }
    }
    if (registeredAtMs === null && adminAuth) {
      const authRecord = await adminAuth.getUser(params.uid).catch(() => null);
      if (authRecord?.metadata?.creationTime) {
        const parsed = Date.parse(authRecord.metadata.creationTime);
        if (Number.isFinite(parsed)) registeredAtMs = Math.min(parsed, nowMs);
      }
    }
  } else if (allowMemoryFallback) {
    const memUser = params.mirror.users[params.uid];
    if (memUser?.createdAt) {
      const parsed = Date.parse(memUser.createdAt);
      if (Number.isFinite(parsed)) registeredAtMs = Math.min(parsed, nowMs);
    }
  }

  const hasPriorActivity = await hasPriorAccountActivityExpress({
    uid: params.uid,
    mirror: params.mirror,
    db,
    allowMemoryFallback,
    useFirestoreDb
  });

  if (registeredAtMs === null) {
    if (!params.isNewRegistration || hasPriorActivity) {
      return createIneligibleFreeTrialSummary(
        'ineligible',
        hasPriorActivity ? 'TRIAL_INELIGIBLE_EXISTING_ACCOUNT' : 'REGISTRATION_TIMESTAMP_REQUIRED'
      );
    }
    registeredAtMs = nowMs;
  } else if (hasPriorActivity) {
    await saveTrialRecord({
      uid: params.uid,
      normalizedEmail,
      registeredAt: new Date(registeredAtMs).toISOString(),
      activatedAt: new Date(registeredAtMs).toISOString(),
      expiresAt: new Date(registeredAtMs).toISOString(),
      status: 'expired',
      trialGranted: false,
      denialReason: 'TRIAL_INELIGIBLE_EXISTING_ACCOUNT',
      createdAt: nowIso,
      updatedAt: nowIso
    }).catch(() => undefined);
    return createIneligibleFreeTrialSummary('ineligible', 'TRIAL_INELIGIBLE_EXISTING_ACCOUNT');
  }

  const registeredAtIso = new Date(registeredAtMs).toISOString();
  const activatedAtMs = nowMs;
  const activatedAtIso = new Date(activatedAtMs).toISOString();
  const expiresAtMs = activatedAtMs + FREE_TRIAL_DURATION_MS;
  const expiresAtIso = new Date(expiresAtMs).toISOString();
  const isActive = expiresAtMs > nowMs;

  const rec: FreeTrialRecord = {
    uid: params.uid,
    normalizedEmail,
    registeredAt: registeredAtIso,
    activatedAt: activatedAtIso,
    expiresAt: expiresAtIso,
    status: isActive ? 'active' : 'expired',
    trialGranted: true,
    denialReason: null,
    createdAt: nowIso,
    updatedAt: nowIso
  };
  await saveTrialRecord(rec);

  return buildFreeTrialAccessSummary({
    registeredAt: registeredAtIso,
    activatedAt: activatedAtIso,
    expiresAt: expiresAtIso,
    trialGranted: true,
    denialReason: null,
    nowMs
  });
}

export function normalizeComplimentaryAccessDocExpress(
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
  const status =
    rawStatus === 'revoked'
      ? ('revoked' as const)
      : rawStatus === 'active' && Number.isFinite(expMs) && expMs > nowMs
      ? ('active' as const)
      : ('expired' as const);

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

export async function getComplimentaryAccessForUserExpress(params: {
  uid: string;
  mirror: MemoryMirror;
  db?: Firestore;
  allowMemoryFallback?: boolean;
  useFirestoreDb?: boolean;
  nowMs?: number;
}): Promise<ComplimentaryPackageAccess | null> {
  const nowMs = params.nowMs ?? Date.now();
  const db = params.db || adminDb;
  const useFirestoreDb = params.useFirestoreDb !== false;

  if (useFirestoreDb) {
    try {
      const snap = await db.collection('complimentaryAccess').doc(params.uid).get();
      if (snap.exists) {
        return normalizeComplimentaryAccessDocExpress(
          (snap.data() || {}) as Record<string, unknown>,
          snap.id,
          nowMs
        );
      }
      return null;
    } catch (err) {
      if (!params.allowMemoryFallback) throw err;
    }
  }

  if (!params.allowMemoryFallback) {
    throw new Error('FIRESTORE_UNAVAILABLE: Complimentary access check requires Firestore in production.');
  }

  const memRec = params.mirror.complimentaryAccess[params.uid];
  if (!memRec) return null;
  return normalizeComplimentaryAccessDocExpress(
    memRec as unknown as Record<string, unknown>,
    params.uid,
    nowMs
  );
}

export async function resolveExpressPackageAccess(
  uid: string,
  isOwner: boolean,
  mirror: MemoryMirror,
  db: Firestore = adminDb,
  allowMemoryFallback = false,
  useFirestoreDb = true,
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
}> {
  if (isOwner) {
    return {
      access: evaluatePackageAccess({ isOwner: true, nowMs }),
      subCheck: { active: true, activeSubscription: null, activePackageId: 'owner_admin' },
      complimentaryAccess: null
    };
  }

  const [subCheck, complimentaryAccess, freeTrial] = await Promise.all([
    checkUserHasActiveSubscription(
      uid,
      mirror,
      db,
      allowMemoryFallback,
      useFirestoreDb
    ),
    getComplimentaryAccessForUserExpress({
      uid,
      mirror,
      db,
      allowMemoryFallback,
      useFirestoreDb,
      nowMs
    }),
    getFreeTrialStatusExpress({
      uid,
      isOwner: false,
      mirror,
      db,
      allowMemoryFallback,
      useFirestoreDb,
      nowMs
    })
  ]);
  const resolvedPkgId =
    subCheck.activeSubscription?.packageId ||
    subCheck.activePackageId ||
    (isComplimentaryAccessActive(complimentaryAccess, nowMs) ? complimentaryAccess!.packageId : null);
  let packageObj: SubscriptionPackage | null = null;
  if (resolvedPkgId) {
    if (useFirestoreDb) {
      const pkgSnap = await db.collection('packages').doc(resolvedPkgId).get().catch(() => null);
      if (pkgSnap?.exists) {
        packageObj = { id: pkgSnap.id, ...(pkgSnap.data() as Omit<SubscriptionPackage, 'id'>) };
      }
    }
    if (!packageObj) {
      packageObj =
        mirror.packages.find(p => p.id === resolvedPkgId) ||
        INITIAL_PACKAGES.find(p => p.id === resolvedPkgId) ||
        null;
    }
  }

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

  return { access, subCheck, complimentaryAccess };
}

// =========================================================================
// VERSION-COORDINATED, CONFIGURABLE-TTL QUESTION BANK CACHE
// Never caches payment, subscription, session, or admin-auth data!
// =========================================================================
export const DEFAULT_QUESTION_BANK_CACHE_TTL_MS = 300_000;
const QUESTION_BANK_VERSION_DOC_ID = 'questionBankVersion';
let questionBankVersionSeq = 0;

interface QuestionBankCacheEntry {
  sanitized?: Question[];
  sanitizedFetchedAt: number;
  sanitizedVersion?: string;
  sanitizedInFlight?: Promise<Question[]>;
  full?: ServerQuestion[];
  fullFetchedAt: number;
  fullVersion?: string;
  fullInFlight?: Promise<ServerQuestion[]>;
}

const questionBankCacheByDb = new WeakMap<Firestore, QuestionBankCacheEntry>();

function getCacheEntry(db: Firestore): QuestionBankCacheEntry {
  let entry = questionBankCacheByDb.get(db);
  if (!entry) {
    entry = {
      sanitizedFetchedAt: 0,
      fullFetchedAt: 0
    };
    questionBankCacheByDb.set(db, entry);
  }
  return entry;
}

export function getQuestionBankCacheTtlMs(overrideMs?: number): number {
  if (typeof overrideMs === 'number' && Number.isFinite(overrideMs) && overrideMs >= 0) {
    return overrideMs;
  }
  const raw = process.env.QUESTION_BANK_CACHE_TTL_MS;
  if (raw !== undefined && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  return DEFAULT_QUESTION_BANK_CACHE_TTL_MS;
}

export function createQuestionBankVersionPayload(updatedAt = new Date().toISOString()): {
  version: number;
  versionToken: string;
  updatedAt: string;
} {
  questionBankVersionSeq += 1;
  const nowMs = Date.now();
  return {
    version: nowMs * 1000 + (questionBankVersionSeq % 1000),
    versionToken: `${nowMs}_${questionBankVersionSeq}_${Math.random().toString(36).slice(2, 7)}`,
    updatedAt
  };
}

export function invalidateQuestionBankCache(db: Firestore = adminDb): void {
  const entry = questionBankCacheByDb.get(db);
  if (!entry) return;
  delete entry.sanitized;
  delete entry.sanitizedVersion;
  entry.sanitizedFetchedAt = 0;
  delete entry.sanitizedInFlight;
  delete entry.full;
  delete entry.fullVersion;
  entry.fullFetchedAt = 0;
  delete entry.fullInFlight;
}

async function fetchRemoteQuestionBankVersion(db: Firestore): Promise<string> {
  const snap = await db.collection('config').doc(QUESTION_BANK_VERSION_DOC_ID).get();
  if (!snap.exists) return '__initial__';
  const data = snap.data() as { versionToken?: string; version?: number } | undefined;
  if (data?.versionToken) return String(data.versionToken);
  if (data?.version !== undefined) return String(data.version);
  return '__initial__';
}

export async function getSanitizedQuestionsAuthoritative(
  mirror: MemoryMirror,
  db: Firestore = adminDb,
  allowMemoryFallback = false,
  useFirestoreDb = true,
  options?: { ttlMs?: number; bypassCache?: boolean }
): Promise<Question[]> {
  if (useFirestoreDb) {
    const ttlMs = getQuestionBankCacheTtlMs(options?.ttlMs);
    const cache = getCacheEntry(db);
    try {
      const remoteVersion = options?.bypassCache ? '__bypass__' : await fetchRemoteQuestionBankVersion(db);
      const now = Date.now();

      if (
        !options?.bypassCache &&
        ttlMs > 0 &&
        cache.sanitized &&
        cache.sanitizedVersion === remoteVersion &&
        now - cache.sanitizedFetchedAt < ttlMs
      ) {
        return cache.sanitized;
      }

      if (!options?.bypassCache && cache.sanitizedInFlight) {
        return await cache.sanitizedInFlight;
      }

      const loadPromise = (async () => {
        const isPublishedQ = (status?: unknown) =>
          status !== 'draft' && status !== 'reviewed';
        // Read ONLY /questions collection (NEVER /questionKeys) for sanitized endpoints
        const qSnap = await db.collection('questions').get();
        if (qSnap.empty && allowMemoryFallback) {
          return mirror.questions
            .filter(q => isPublishedQ(q.status))
            .map(sanitizeQuestionForClient);
        }
        const list: Question[] = [];
        qSnap.forEach(d => {
          const data = d.data() as Partial<ServerQuestion>;
          if (!isPublishedQ(data.status)) return;
          list.push(
            sanitizeQuestionForClient({
              ...(data as ServerQuestion),
              status: 'published',
              id: d.id
            })
          );
        });
        if (!options?.bypassCache && ttlMs > 0) {
          cache.sanitized = list;
          cache.sanitizedFetchedAt = Date.now();
          cache.sanitizedVersion = remoteVersion;
        }
        return list;
      })();

      if (!options?.bypassCache) {
        cache.sanitizedInFlight = loadPromise;
      }
      try {
        return await loadPromise;
      } finally {
        if (cache.sanitizedInFlight === loadPromise) {
          delete cache.sanitizedInFlight;
        }
      }
    } catch (err) {
      if (!allowMemoryFallback) {
        throw err;
      }
      if (!isPermissionOrCredentialError(err)) {
        console.warn('Development sanitized questions fallback:', getSafeDiagnosticError(err).message);
      }
    }
  }

  if (!allowMemoryFallback) {
    throw new Error('FIRESTORE_UNAVAILABLE: Questions require Firestore in production.');
  }
  return mirror.questions
    .filter(q => q.status !== 'draft' && q.status !== 'reviewed')
    .map(sanitizeQuestionForClient);
}

export async function getAllQuestionsAuthoritative(
  mirror: MemoryMirror,
  db: Firestore = adminDb,
  allowMemoryFallback = false,
  useFirestoreDb = true,
  options?: { ttlMs?: number; bypassCache?: boolean }
): Promise<ServerQuestion[]> {
  if (useFirestoreDb) {
    const ttlMs = getQuestionBankCacheTtlMs(options?.ttlMs);
    const cache = getCacheEntry(db);
    try {
      const remoteVersion = options?.bypassCache ? '__bypass__' : await fetchRemoteQuestionBankVersion(db);
      const now = Date.now();

      if (
        !options?.bypassCache &&
        ttlMs > 0 &&
        cache.full &&
        cache.fullVersion === remoteVersion &&
        now - cache.fullFetchedAt < ttlMs
      ) {
        return cache.full;
      }

      if (!options?.bypassCache && cache.fullInFlight) {
        return await cache.fullInFlight;
      }

      const loadPromise = (async () => {
        const hasWarmSanitized =
          !options?.bypassCache &&
          ttlMs > 0 &&
          cache.sanitized &&
          cache.sanitizedVersion === remoteVersion &&
          now - cache.sanitizedFetchedAt < ttlMs;

        const [sanitizedDocs, keySnap] = hasWarmSanitized
          ? [null, await db.collection('questionKeys').get()]
          : await Promise.all([db.collection('questions').get(), db.collection('questionKeys').get()]);

        const fallbackMap = allowMemoryFallback
          ? new Map(mirror.questions.map(q => [q.id, q]))
          : new Map<string, ServerQuestion>();
        const keyMap = new Map<string, Record<string, unknown>>();
        keySnap.forEach(d => keyMap.set(d.id, d.data()));

        const list: ServerQuestion[] = [];
        const sanitizedOut: Question[] = [];

        if (sanitizedDocs) {
          if (sanitizedDocs.empty && allowMemoryFallback) {
            return mirror.questions;
          }
          sanitizedDocs.forEach(d => {
            const data = d.data() as Partial<ServerQuestion>;
            const key = keyMap.get(d.id) as Partial<ServerQuestion> | undefined;
            const fb = fallbackMap.get(d.id);
            const fullItem: ServerQuestion = {
              ...(data as ServerQuestion),
              id: d.id,
              correctOptionIndex: key?.correctOptionIndex ?? data.correctOptionIndex ?? fb?.correctOptionIndex ?? 0,
              explanationBn: key?.explanationBn ?? data.explanationBn ?? fb?.explanationBn ?? '',
              explanationEn: key?.explanationEn ?? data.explanationEn ?? fb?.explanationEn ?? ''
            };
            list.push(fullItem);
            sanitizedOut.push(sanitizeQuestionForClient(fullItem));
          });
        } else if (cache.sanitized) {
          if (cache.sanitized.length === 0 && allowMemoryFallback) {
            return mirror.questions;
          }
          for (const base of cache.sanitized) {
            const key = keyMap.get(base.id) as Partial<ServerQuestion> | undefined;
            const fb = fallbackMap.get(base.id);
            list.push({
              ...base,
              correctOptionIndex: key?.correctOptionIndex ?? fb?.correctOptionIndex ?? 0,
              explanationBn: key?.explanationBn ?? fb?.explanationBn ?? '',
              explanationEn: key?.explanationEn ?? fb?.explanationEn ?? ''
            });
          }
        }

        if (!options?.bypassCache && ttlMs > 0) {
          const updatedAt = Date.now();
          cache.full = list;
          cache.fullFetchedAt = updatedAt;
          cache.fullVersion = remoteVersion;
          if (sanitizedDocs) {
            cache.sanitized = sanitizedOut;
            cache.sanitizedFetchedAt = updatedAt;
            cache.sanitizedVersion = remoteVersion;
          }
        }
        return list;
      })();

      if (!options?.bypassCache) {
        cache.fullInFlight = loadPromise;
      }
      try {
        return await loadPromise;
      } finally {
        if (cache.fullInFlight === loadPromise) {
          delete cache.fullInFlight;
        }
      }
    } catch (err) {
      if (!allowMemoryFallback) {
        throw err;
      }
      if (!isPermissionOrCredentialError(err)) {
        console.warn('Development questions fallback:', getSafeDiagnosticError(err).message);
      }
    }
  }

  if (!allowMemoryFallback) {
    throw new Error('FIRESTORE_UNAVAILABLE: Questions require Firestore in production.');
  }
  return mirror.questions;
}

export async function getAuthoritativeExam(
  examId: string,
  mirror: MemoryMirror,
  db: Firestore = adminDb,
  allowMemoryFallback = false,
  useFirestoreDb = true
): Promise<Exam | null> {
  if (useFirestoreDb) {
    try {
      const snap = await db.collection('exams').doc(examId).get();
      if (snap.exists) {
        const data = snap.data() as Omit<Exam, 'id'>;
        return {
          id: snap.id,
          ...data,
          isActive: data.isActive !== undefined ? data.isActive : !data.isPaid,
          scheduledDate: data.scheduledDate || undefined,
          liveDate: typeof data.liveDate === 'string' && data.liveDate ? data.liveDate : undefined,
          isDeleted: Boolean(data.isDeleted)
        };
      }
      if (!allowMemoryFallback) {
        const defaultSubExam = SUBJECT_PRACTICE_TESTS.find(e => e.id === examId);
        return defaultSubExam ? { ...defaultSubExam } : null;
      }
    } catch (err) {
      if (!allowMemoryFallback) {
        throw err;
      }
      if (!isPermissionOrCredentialError(err)) {
        console.warn('Development exam fallback:', getSafeDiagnosticError(err).message);
      }
    }
  }

  if (!allowMemoryFallback) {
    throw new Error('FIRESTORE_UNAVAILABLE: Exam lookup requires Firestore in production.');
  }
  const foundMirror = mirror.exams.find(e => e.id === examId);
  if (foundMirror) return foundMirror;
  const defaultSubExam = SUBJECT_PRACTICE_TESTS.find(e => e.id === examId);
  return defaultSubExam ? { ...defaultSubExam } : null;
}

export async function getAuthoritativeQuestionMap(
  questionIds: string[],
  mirror: MemoryMirror,
  db: Firestore = adminDb,
  allowMemoryFallback = false,
  useFirestoreDb = true
): Promise<Map<string, ServerQuestion>> {
  const map = new Map<string, ServerQuestion>();
  const mirrorMap = allowMemoryFallback ? new Map(mirror.questions.map(q => [q.id, q])) : new Map<string, ServerQuestion>();

  if (useFirestoreDb && questionIds.length > 0) {
    try {
      for (let i = 0; i < questionIds.length; i += 30) {
        const chunk = questionIds.slice(i, i + 30);
        const [qSnap, kSnap] = await Promise.all([
          db.collection('questions').where('__name__', 'in', chunk).get(),
          db.collection('questionKeys').where('__name__', 'in', chunk).get()
        ]);
        const keyMap = new Map<string, Record<string, unknown>>();
        kSnap.forEach(d => keyMap.set(d.id, d.data()));
        qSnap.forEach(d => {
          const data = d.data() as Partial<ServerQuestion>;
          const key = keyMap.get(d.id) as Partial<ServerQuestion> | undefined;
          const fb = mirrorMap.get(d.id);
          map.set(d.id, {
            ...(data as ServerQuestion),
            id: d.id,
            correctOptionIndex: key?.correctOptionIndex ?? data.correctOptionIndex ?? fb?.correctOptionIndex ?? 0,
            explanationBn: key?.explanationBn ?? data.explanationBn ?? fb?.explanationBn ?? '',
            explanationEn: key?.explanationEn ?? data.explanationEn ?? fb?.explanationEn ?? ''
          });
        });
      }
      if (!allowMemoryFallback) {
        return map;
      }
    } catch (err) {
      if (!allowMemoryFallback) {
        throw err;
      }
      if (!isPermissionOrCredentialError(err)) {
        console.warn('Development question batch fallback:', getSafeDiagnosticError(err).message);
      }
    }
  }

  if (!allowMemoryFallback) {
    throw new Error('FIRESTORE_UNAVAILABLE: Question lookup requires Firestore in production.');
  }

  for (const id of questionIds) {
    if (!map.has(id)) {
      const fb = mirrorMap.get(id);
      if (fb) map.set(id, fb);
    }
  }
  return map;
}

export async function migrateAllSubscriptionTimestampsAdmin(db: Firestore = adminDb): Promise<{
  updatedUsers: number;
  updatedSubscriptions: number;
}> {
  let updatedUsers = 0;
  let updatedSubscriptions = 0;

  const usersSnap = await db.collection('users').get();
  for (const docSnap of usersSnap.docs) {
    const data = docSnap.data();
    if (typeof data.subscriptionExpiresAt === 'string' && data.subscriptionExpiresAt.trim()) {
      const ts = isoToTimestamp(data.subscriptionExpiresAt);
      if (ts) {
        await docSnap.ref.update({ subscriptionExpiresAt: ts });
        updatedUsers++;
      }
    }
  }

  const subsSnap = await db.collection('subscriptions').get();
  for (const docSnap of subsSnap.docs) {
    const data = docSnap.data();
    const patch: Record<string, unknown> = {};
    if (typeof data.expiresAt === 'string' && data.expiresAt.trim()) {
      const ts = isoToTimestamp(data.expiresAt);
      if (ts) patch.expiresAt = ts;
    }
    if (typeof data.activatedAt === 'string' && data.activatedAt.trim()) {
      const ts = isoToTimestamp(data.activatedAt);
      if (ts) patch.activatedAt = ts;
    }
    if (Object.keys(patch).length > 0) {
      await docSnap.ref.update(patch);
      updatedSubscriptions++;
    }
  }

  return { updatedUsers, updatedSubscriptions };
}

export async function importMissingDataToFirestoreAdmin(
  mirror: MemoryMirror,
  db: Firestore = adminDb
): Promise<{
  addedQuestions: number;
  sanitizedExistingQuestions: number;
  addedExams: number;
}> {
  let addedQuestions = 0;
  let sanitizedExistingQuestions = 0;
  let addedExams = 0;

  const [existingQSnap, existingKeySnap, existingExamSnap] = await Promise.all([
    db.collection('questions').get(),
    db.collection('questionKeys').get(),
    db.collection('exams').get()
  ]);

  const existingQMap = new Map(existingQSnap.docs.map(d => [d.id, d.data()]));
  const existingKeyIds = new Set(existingKeySnap.docs.map(d => d.id));
  const existingExamIds = new Set(existingExamSnap.docs.map(d => d.id));

  // Safely seed missing questions AND extract keys out of any legacy /questions docs without deleting any question!
  for (let i = 0; i < mirror.questions.length; i += 200) {
    const chunk = mirror.questions.slice(i, i + 200);
    const batch = db.batch();
    let batchWrites = 0;

    for (const q of chunk) {
      const qRef = db.collection('questions').doc(q.id);
      const kRef = db.collection('questionKeys').doc(q.id);
      const existingData = existingQMap.get(q.id);

      if (!existingData) {
        const sanitized = sanitizeQuestionForClient(q);
        batch.set(qRef, sanitized);
        batch.set(kRef, {
          correctOptionIndex: q.correctOptionIndex,
          explanationBn: q.explanationBn || '',
          explanationEn: q.explanationEn || '',
          legalReference: q.legalReference || '',
          updatedAt: q.updatedAt || new Date().toISOString()
        });
        batchWrites += 2;
        addedQuestions++;
      } else {
        if (!existingKeyIds.has(q.id)) {
          batch.set(kRef, {
            correctOptionIndex: existingData.correctOptionIndex ?? q.correctOptionIndex,
            explanationBn: existingData.explanationBn ?? q.explanationBn ?? '',
            explanationEn: existingData.explanationEn ?? q.explanationEn ?? '',
            legalReference: existingData.legalReference ?? q.legalReference ?? '',
            updatedAt: new Date().toISOString()
          });
          batchWrites++;
        }
        // Strip legacy answer key fields from public /questions/{id} doc if present
        if (
          'correctOptionIndex' in existingData ||
          'explanationBn' in existingData ||
          'explanationEn' in existingData
        ) {
          const cleanCopy = { ...existingData };
          delete cleanCopy.correctOptionIndex;
          delete cleanCopy.explanationBn;
          delete cleanCopy.explanationEn;
          batch.set(qRef, cleanCopy);
          batchWrites++;
          sanitizedExistingQuestions++;
        }
      }
    }

    if (batchWrites > 0) {
      await batch.commit();
    }
  }

  // Safely add missing exams (never overwrite existing customized exams)
  const missingExams = mirror.exams.filter(e => !existingExamIds.has(e.id));
  for (let i = 0; i < missingExams.length; i += 200) {
    const chunk = missingExams.slice(i, i + 200);
    const batch = db.batch();
    for (const exam of chunk) {
      batch.set(db.collection('exams').doc(exam.id), {
        titleBn: exam.titleBn,
        titleEn: exam.titleEn,
        descriptionBn: exam.descriptionBn || '',
        descriptionEn: exam.descriptionEn || '',
        type: exam.type || 'full_mock',
        durationMinutes: exam.durationMinutes || 60,
        totalMarks: exam.totalMarks || 100,
        passThresholdPercentage: exam.passThresholdPercentage || 50,
        isPaid: Boolean(exam.isPaid),
        published: Boolean(exam.published),
        isActive: exam.isActive !== undefined ? Boolean(exam.isActive) : !exam.isPaid,
        scheduledDate: exam.scheduledDate ?? null,
        releaseExplanationsImmediately: exam.releaseExplanationsImmediately ?? true,
        subjectId: exam.subjectId ?? null,
        negativeMarkRatio: exam.negativeMarkRatio ?? 0.25,
        positiveMarkRatio: exam.positiveMarkRatio ?? 1.0,
        questionIds: exam.questionIds || [],
        createdAt: exam.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
      addedExams++;
    }
    await batch.commit();
  }

  if (addedQuestions > 0 || sanitizedExistingQuestions > 0) {
    await db
      .collection('config')
      .doc(QUESTION_BANK_VERSION_DOC_ID)
      .set(createQuestionBankVersionPayload(), { merge: true });
    invalidateQuestionBankCache(db);
  }

  return {
    addedQuestions,
    sanitizedExistingQuestions,
    addedExams
  };
}

// =========================================================================
// STAGE 2: SAFE, IDEMPOTENT, CONFLICT-AWARE MIGRATION PLANNER & EXECUTOR
// =========================================================================
export interface MigrationIssue {
  collection: string;
  docId?: string;
  code: string;
  message: string;
}

export interface MigrationPlanReport {
  mode: 'dry-run' | 'execute';
  inspectedAt: string;
  missingCollectionsOrConfig: string[];
  counts: {
    usersScanned: number;
    usersTimestampToUpdate: number;
    subscriptionsScanned: number;
    subscriptionsTimestampToUpdate: number;
    packagesExistingValid: number;
    packagesToCreate: number;
    examDateConfigAction: 'preserve' | 'create' | 'skip_ambiguous' | 'conflict';
    questionsExisting: number;
    questionsToCreate: number;
    questionsToSanitize: number;
    questionKeysToCreate: number;
    examsExisting: number;
    examsToCreate: number;
  };
  warnings: MigrationIssue[];
  conflicts: MigrationIssue[];
  errors: MigrationIssue[];
  totalPlannedWrites: number;
  safeToExecute: boolean;
}

export interface MigrationExecutionResult {
  executed: boolean;
  abortedDueToIssues: boolean;
  writesCommitted: number;
  report: MigrationPlanReport;
}

type PlannedWriteOp =
  | { type: 'set'; collection: string; docId: string; data: Record<string, unknown>; merge?: boolean }
  | { type: 'update'; collection: string; docId: string; data: Record<string, unknown> };

function isValidPackageDoc(data: Record<string, unknown> | undefined): { valid: boolean; reason?: string } {
  if (!data) return { valid: false, reason: 'Document data is empty.' };
  if (typeof data.nameBn !== 'string' || !data.nameBn.trim()) {
    return { valid: false, reason: 'Missing or empty nameBn.' };
  }
  if (typeof data.nameEn !== 'string' || !data.nameEn.trim()) {
    return { valid: false, reason: 'Missing or empty nameEn.' };
  }
  if (typeof data.price !== 'number' || !Number.isFinite(data.price) || data.price <= 0) {
    return { valid: false, reason: 'Price must be a finite number > 0.' };
  }
  if (data.validityType !== 'days' && data.validityType !== 'exam_date') {
    return { valid: false, reason: `Invalid validityType: ${String(data.validityType)}.` };
  }
  if (
    data.validityType === 'days' &&
    (typeof data.durationDays !== 'number' || !Number.isFinite(data.durationDays) || data.durationDays <= 0)
  ) {
    return { valid: false, reason: 'validityType="days" requires durationDays > 0.' };
  }
  if (!Array.isArray(data.featuresBn) || !Array.isArray(data.featuresEn)) {
    return { valid: false, reason: 'featuresBn and featuresEn must be arrays.' };
  }
  return { valid: true };
}

function validateExamDateConfigShape(
  cfg: Partial<ExamDateConfig> | Record<string, unknown> | undefined
): { valid: boolean; reason?: string; normalized?: ExamDateConfig } {
  if (!cfg || typeof cfg !== 'object') {
    return { valid: false, reason: 'examDate configuration object is missing.' };
  }
  const c = cfg as Record<string, unknown>;
  let normalizedTargetExamDate = '';
  if (c.targetExamDate !== undefined && c.targetExamDate !== null) {
    if (typeof c.targetExamDate !== 'string') {
      return { valid: false, reason: 'targetExamDate must be a string or empty when unannounced.' };
    }
    const trimmedDate = c.targetExamDate.trim();
    if (trimmedDate.length > 0) {
      const parsedDate = new Date(trimmedDate);
      if (isNaN(parsedDate.getTime())) {
        return { valid: false, reason: `targetExamDate is not a valid date: "${c.targetExamDate}".` };
      }
      normalizedTargetExamDate = trimmedDate;
    }
  }
  if (typeof c.timezone !== 'string' || !c.timezone.trim()) {
    return { valid: false, reason: 'timezone is missing or empty.' };
  }
  if (c.examDatePolicy !== 'extend_all' && c.examDatePolicy !== 'new_only') {
    return { valid: false, reason: `Invalid examDatePolicy: "${String(c.examDatePolicy)}".` };
  }
  if (typeof c.examPassPrice !== 'number' || !Number.isFinite(c.examPassPrice) || c.examPassPrice <= 0) {
    return { valid: false, reason: `Invalid examPassPrice: ${String(c.examPassPrice)}.` };
  }
  if (typeof c.examTitleBn !== 'string' || !c.examTitleBn.trim()) {
    return { valid: false, reason: 'examTitleBn is missing or empty.' };
  }
  if (typeof c.examTitleEn !== 'string' || !c.examTitleEn.trim()) {
    return { valid: false, reason: 'examTitleEn is missing or empty.' };
  }
  return {
    valid: true,
    normalized: {
      targetExamDate: normalizedTargetExamDate,
      timezone: c.timezone,
      examDatePolicy: c.examDatePolicy,
      examPassPrice: c.examPassPrice,
      examTitleBn: c.examTitleBn,
      examTitleEn: c.examTitleEn,
      lastUpdated: typeof c.lastUpdated === 'string' && c.lastUpdated.trim() ? c.lastUpdated : new Date().toISOString()
    }
  };
}

async function buildFirestoreMigrationPlan(options: {
  mirror: MemoryMirror;
  db?: Firestore;
  mode: 'dry-run' | 'execute';
  examDateConfigOverride?: Partial<ExamDateConfig> | null;
}): Promise<{ report: MigrationPlanReport; plannedOps: PlannedWriteOp[] }> {
  const db = options.db || adminDb;
  const mirror = options.mirror;
  const nowIso = new Date().toISOString();

  const [
    usersSnap,
    subsSnap,
    pkgSnap,
    examDateSnap,
    paySettingsSnap,
    supportSettingsSnap,
    subjectsSnap,
    existingQSnap,
    existingKeySnap,
    existingExamSnap
  ] = await Promise.all([
    db.collection('users').get(),
    db.collection('subscriptions').get(),
    db.collection('packages').get(),
    db.collection('config').doc('examDate').get(),
    db.collection('config').doc('paymentSettings').get(),
    db.collection('config').doc('supportSettings').get(),
    db.collection('subjects').get(),
    db.collection('questions').get(),
    db.collection('questionKeys').get(),
    db.collection('exams').get()
  ]);

  const missingCollectionsOrConfig: string[] = [];
  if (pkgSnap.empty) missingCollectionsOrConfig.push('packages');
  if (!examDateSnap.exists) missingCollectionsOrConfig.push('config/examDate');
  if (!paySettingsSnap.exists) missingCollectionsOrConfig.push('config/paymentSettings');
  if (!supportSettingsSnap.exists) missingCollectionsOrConfig.push('config/supportSettings');
  if (subjectsSnap.empty) missingCollectionsOrConfig.push('subjects');
  if (existingQSnap.empty) missingCollectionsOrConfig.push('questions');
  if (existingKeySnap.empty) missingCollectionsOrConfig.push('questionKeys');
  if (existingExamSnap.empty) missingCollectionsOrConfig.push('exams');

  const warnings: MigrationIssue[] = [];
  const conflicts: MigrationIssue[] = [];
  const errors: MigrationIssue[] = [];
  const plannedOps: PlannedWriteOp[] = [];

  if (!paySettingsSnap.exists) {
    warnings.push({
      collection: 'config',
      docId: 'paymentSettings',
      code: 'MISSING_PAYMENT_SETTINGS',
      message: 'config/paymentSettings does not exist yet in Firestore; configure via Owner Admin Panel or verify numbers before production launch.'
    });
  }
  if (!supportSettingsSnap.exists) {
    warnings.push({
      collection: 'config',
      docId: 'supportSettings',
      code: 'MISSING_SUPPORT_SETTINGS',
      message: 'config/supportSettings does not exist yet in Firestore; configure via Owner Admin Panel.'
    });
  }

  // 1. Inspect users & subscriptions timestamp fields
  let usersTimestampToUpdate = 0;
  for (const docSnap of usersSnap.docs) {
    const data = docSnap.data();
    if (typeof data.subscriptionExpiresAt === 'string' && data.subscriptionExpiresAt.trim()) {
      const ts = isoToTimestamp(data.subscriptionExpiresAt);
      if (!ts) {
        errors.push({
          collection: 'users',
          docId: docSnap.id,
          code: 'INVALID_TIMESTAMP_STRING',
          message: `Unparseable subscriptionExpiresAt string: "${data.subscriptionExpiresAt}"`
        });
      } else {
        plannedOps.push({
          type: 'update',
          collection: 'users',
          docId: docSnap.id,
          data: { subscriptionExpiresAt: ts }
        });
        usersTimestampToUpdate++;
      }
    }
  }

  let subscriptionsTimestampToUpdate = 0;
  for (const docSnap of subsSnap.docs) {
    const data = docSnap.data();
    const patch: Record<string, unknown> = {};
    if (typeof data.expiresAt === 'string' && data.expiresAt.trim()) {
      const ts = isoToTimestamp(data.expiresAt);
      if (!ts) {
        errors.push({
          collection: 'subscriptions',
          docId: docSnap.id,
          code: 'INVALID_TIMESTAMP_STRING',
          message: `Unparseable expiresAt string: "${data.expiresAt}"`
        });
      } else {
        patch.expiresAt = ts;
      }
    }
    if (typeof data.activatedAt === 'string' && data.activatedAt.trim()) {
      const ts = isoToTimestamp(data.activatedAt);
      if (!ts) {
        errors.push({
          collection: 'subscriptions',
          docId: docSnap.id,
          code: 'INVALID_TIMESTAMP_STRING',
          message: `Unparseable activatedAt string: "${data.activatedAt}"`
        });
      } else {
        patch.activatedAt = ts;
      }
    }
    if (Object.keys(patch).length > 0) {
      plannedOps.push({
        type: 'update',
        collection: 'subscriptions',
        docId: docSnap.id,
        data: patch
      });
      subscriptionsTimestampToUpdate++;
    }
  }

  // 2. Inspect & plan /packages seeding (never overwrite existing valid package docs)
  const existingPkgMap = new Map(pkgSnap.docs.map(d => [d.id, d.data()]));
  const baselinePkgMap = new Map(mirror.packages.map(p => [p.id, p]));
  let packagesExistingValid = 0;
  let packagesToCreate = 0;

  for (const [pkgId, existingData] of existingPkgMap.entries()) {
    const validation = isValidPackageDoc(existingData);
    if (!validation.valid) {
      conflicts.push({
        collection: 'packages',
        docId: pkgId,
        code: 'INVALID_EXISTING_PACKAGE',
        message: `Existing package "${pkgId}" is invalid or incomplete (${validation.reason}); preserved without overwrite for manual review.`
      });
      continue;
    }
    packagesExistingValid++;
    const baseline = baselinePkgMap.get(pkgId);
    if (baseline) {
      if (
        existingData.price !== baseline.price ||
        existingData.validityType !== baseline.validityType ||
        (baseline.validityType === 'days' && existingData.durationDays !== baseline.durationDays)
      ) {
        warnings.push({
          collection: 'packages',
          docId: pkgId,
          code: 'PACKAGE_DIFFERS_FROM_BASELINE',
          message: `Existing package "${pkgId}" (price=${existingData.price}, validity=${existingData.validityType}) differs from static app baseline (price=${baseline.price}); existing Firestore package will be preserved.`
        });
      }
    }
  }

  for (const pkg of mirror.packages) {
    if (!existingPkgMap.has(pkg.id)) {
      const pkgValidation = isValidPackageDoc(pkg as unknown as Record<string, unknown>);
      if (!pkgValidation.valid) {
        errors.push({
          collection: 'packages',
          docId: pkg.id,
          code: 'INVALID_BASELINE_PACKAGE',
          message: `Application package definition "${pkg.id}" is invalid (${pkgValidation.reason}).`
        });
        continue;
      }
      plannedOps.push({
        type: 'set',
        collection: 'packages',
        docId: pkg.id,
        data: { ...pkg }
      });
      packagesToCreate++;
    }
  }

  // 3. Inspect & plan /config/examDate (never guess missing/ambiguous config)
  let examDateConfigAction: 'preserve' | 'create' | 'skip_ambiguous' | 'conflict' = 'preserve';
  const existingExamPassPkg = existingPkgMap.get('pkg_exam_pass');
  const existingExamDateData = examDateSnap.exists ? examDateSnap.data() : undefined;

  if (examDateSnap.exists) {
    const existingValidation = validateExamDateConfigShape(existingExamDateData);
    if (!existingValidation.valid || !existingValidation.normalized) {
      examDateConfigAction = 'conflict';
      conflicts.push({
        collection: 'config',
        docId: 'examDate',
        code: 'INVALID_EXISTING_EXAM_CONFIG',
        message: `Existing config/examDate is incomplete or ambiguous (${existingValidation.reason}); manual review required.`
      });
    } else if (
      existingExamPassPkg &&
      typeof existingExamPassPkg.price === 'number' &&
      existingExamPassPkg.price !== existingValidation.normalized.examPassPrice
    ) {
      examDateConfigAction = 'conflict';
      conflicts.push({
        collection: 'config',
        docId: 'examDate',
        code: 'EXAM_PASS_PRICE_CONFLICT',
        message: `config/examDate.examPassPrice (${existingValidation.normalized.examPassPrice}) conflicts with packages/pkg_exam_pass.price (${existingExamPassPkg.price}).`
      });
    } else {
      examDateConfigAction = 'preserve';
    }
  } else {
    const candidateConfig =
      options.examDateConfigOverride === null
        ? undefined
        : options.examDateConfigOverride !== undefined
          ? options.examDateConfigOverride
          : mirror.examDateConfig;
    const candidateValidation = validateExamDateConfigShape(candidateConfig);
    if (!candidateValidation.valid || !candidateValidation.normalized) {
      examDateConfigAction = 'skip_ambiguous';
      conflicts.push({
        collection: 'config',
        docId: 'examDate',
        code: 'MISSING_OR_AMBIGUOUS_APP_EXAM_CONFIG',
        message: `Cannot initialize config/examDate because application config is missing or ambiguous (${candidateValidation.reason}). No guessed values will be inserted.`
      });
    } else {
      const appExamPassPkg = mirror.packages.find(p => p.id === 'pkg_exam_pass');
      const firestorePkgPrice =
        existingExamPassPkg && typeof existingExamPassPkg.price === 'number' ? existingExamPassPkg.price : undefined;
      if (firestorePkgPrice !== undefined && firestorePkgPrice !== candidateValidation.normalized.examPassPrice) {
        examDateConfigAction = 'conflict';
        conflicts.push({
          collection: 'config',
          docId: 'examDate',
          code: 'AMBIGUOUS_EXAM_PASS_PRICE',
          message: `Existing packages/pkg_exam_pass.price (${firestorePkgPrice}) differs from app INITIAL_EXAM_DATE_CONFIG.examPassPrice (${candidateValidation.normalized.examPassPrice}); resolve ambiguity manually.`
        });
      } else if (appExamPassPkg && appExamPassPkg.price !== candidateValidation.normalized.examPassPrice) {
        examDateConfigAction = 'conflict';
        conflicts.push({
          collection: 'config',
          docId: 'examDate',
          code: 'APP_EXAM_PASS_PRICE_MISMATCH',
          message: `App pkg_exam_pass.price (${appExamPassPkg.price}) differs from INITIAL_EXAM_DATE_CONFIG.examPassPrice (${candidateValidation.normalized.examPassPrice}).`
        });
      } else {
        examDateConfigAction = 'create';
        plannedOps.push({
          type: 'set',
          collection: 'config',
          docId: 'examDate',
          data: { ...candidateValidation.normalized }
        });
      }
    }
  }

  // 4. Inspect & plan /questions & /questionKeys + /exams
  const existingQMap = new Map(existingQSnap.docs.map(d => [d.id, d.data()]));
  const existingKeyMap = new Map(existingKeySnap.docs.map(d => [d.id, d.data()]));
  const mirrorQMap = new Map(mirror.questions.map(q => [q.id, q]));
  let questionsToCreate = 0;
  let questionsToSanitize = 0;
  let questionKeysToCreate = 0;

  for (const [qId, existingData] of existingQMap.entries()) {
    const existingKey = existingKeyMap.get(qId);
    const hasLegacyFields =
      'correctOptionIndex' in existingData || 'explanationBn' in existingData || 'explanationEn' in existingData;

    if (
      existingKey &&
      typeof existingData.correctOptionIndex === 'number' &&
      typeof existingKey.correctOptionIndex === 'number' &&
      existingData.correctOptionIndex !== existingKey.correctOptionIndex
    ) {
      conflicts.push({
        collection: 'questions',
        docId: qId,
        code: 'QUESTION_KEY_CONFLICT',
        message: `Question "${qId}" has embedded correctOptionIndex (${existingData.correctOptionIndex}) conflicting with questionKeys/${qId} (${existingKey.correctOptionIndex}).`
      });
      continue;
    }

    if (!existingKey) {
      const seed = mirrorQMap.get(qId);
      const resolvedCorrect =
        typeof existingData.correctOptionIndex === 'number' ? existingData.correctOptionIndex : seed?.correctOptionIndex;
      if (typeof resolvedCorrect !== 'number') {
        errors.push({
          collection: 'questions',
          docId: qId,
          code: 'MISSING_QUESTION_KEY',
          message: `Question "${qId}" exists without questionKeys/${qId} and has no correctOptionIndex.`
        });
        continue;
      }
      plannedOps.push({
        type: 'set',
        collection: 'questionKeys',
        docId: qId,
        data: {
          correctOptionIndex: resolvedCorrect,
          explanationBn: String(existingData.explanationBn ?? seed?.explanationBn ?? ''),
          explanationEn: String(existingData.explanationEn ?? seed?.explanationEn ?? ''),
          legalReference: String(existingData.legalReference ?? seed?.legalReference ?? ''),
          updatedAt: nowIso
        }
      });
      questionKeysToCreate++;
    }

    if (hasLegacyFields) {
      const cleanCopy = { ...existingData };
      delete cleanCopy.correctOptionIndex;
      delete cleanCopy.explanationBn;
      delete cleanCopy.explanationEn;
      plannedOps.push({
        type: 'set',
        collection: 'questions',
        docId: qId,
        data: cleanCopy
      });
      questionsToSanitize++;
    }
  }

  for (const q of mirror.questions) {
    if (!existingQMap.has(q.id)) {
      plannedOps.push({
        type: 'set',
        collection: 'questions',
        docId: q.id,
        data: { ...sanitizeQuestionForClient(q) }
      });
      questionsToCreate++;
      if (!existingKeyMap.has(q.id)) {
        plannedOps.push({
          type: 'set',
          collection: 'questionKeys',
          docId: q.id,
          data: {
            correctOptionIndex: q.correctOptionIndex,
            explanationBn: q.explanationBn || '',
            explanationEn: q.explanationEn || '',
            legalReference: q.legalReference || '',
            updatedAt: q.updatedAt || nowIso
          }
        });
        questionKeysToCreate++;
      }
    }
  }

  const existingExamIds = new Set(existingExamSnap.docs.map(d => d.id));
  let examsToCreate = 0;
  for (const exam of mirror.exams) {
    if (!existingExamIds.has(exam.id)) {
      plannedOps.push({
        type: 'set',
        collection: 'exams',
        docId: exam.id,
        data: {
          titleBn: exam.titleBn,
          titleEn: exam.titleEn,
          descriptionBn: exam.descriptionBn || '',
          descriptionEn: exam.descriptionEn || '',
          type: exam.type || 'full_mock',
          durationMinutes: exam.durationMinutes || 60,
          totalMarks: exam.totalMarks || 100,
          passThresholdPercentage: exam.passThresholdPercentage || 50,
          isPaid: Boolean(exam.isPaid),
          published: Boolean(exam.published),
          isActive: exam.isActive !== undefined ? Boolean(exam.isActive) : !exam.isPaid,
          scheduledDate: exam.scheduledDate ?? null,
          releaseExplanationsImmediately: exam.releaseExplanationsImmediately ?? true,
          subjectId: exam.subjectId ?? null,
          negativeMarkRatio: exam.negativeMarkRatio ?? 0.25,
          positiveMarkRatio: exam.positiveMarkRatio ?? 1.0,
          questionIds: exam.questionIds || [],
          createdAt: exam.createdAt || nowIso,
          updatedAt: nowIso
        }
      });
      examsToCreate++;
    }
  }

  const safeToExecute = conflicts.length === 0 && errors.length === 0;
  const report: MigrationPlanReport = {
    mode: options.mode,
    inspectedAt: nowIso,
    missingCollectionsOrConfig,
    counts: {
      usersScanned: usersSnap.size,
      usersTimestampToUpdate,
      subscriptionsScanned: subsSnap.size,
      subscriptionsTimestampToUpdate,
      packagesExistingValid,
      packagesToCreate,
      examDateConfigAction,
      questionsExisting: existingQMap.size,
      questionsToCreate,
      questionsToSanitize,
      questionKeysToCreate,
      examsExisting: existingExamIds.size,
      examsToCreate
    },
    warnings,
    conflicts,
    errors,
    totalPlannedWrites: plannedOps.length,
    safeToExecute
  };

  return { report, plannedOps };
}

export async function planFirestoreMigration(options: {
  mirror: MemoryMirror;
  db?: Firestore;
  examDateConfigOverride?: Partial<ExamDateConfig> | null;
}): Promise<MigrationPlanReport> {
  const { report } = await buildFirestoreMigrationPlan({
    mirror: options.mirror,
    db: options.db,
    mode: 'dry-run',
    examDateConfigOverride: options.examDateConfigOverride
  });
  return report;
}

export async function executeFirestoreMigration(options: {
  mirror: MemoryMirror;
  db?: Firestore;
  dryRun?: boolean;
  execute?: boolean;
  examDateConfigOverride?: Partial<ExamDateConfig> | null;
}): Promise<MigrationExecutionResult> {
  const isExecute = options.execute === true && options.dryRun !== true;
  const { report, plannedOps } = await buildFirestoreMigrationPlan({
    mirror: options.mirror,
    db: options.db,
    mode: isExecute ? 'execute' : 'dry-run',
    examDateConfigOverride: options.examDateConfigOverride
  });

  if (!isExecute) {
    return {
      executed: false,
      abortedDueToIssues: false,
      writesCommitted: 0,
      report
    };
  }

  if (!report.safeToExecute) {
    return {
      executed: false,
      abortedDueToIssues: true,
      writesCommitted: 0,
      report
    };
  }

  const db = options.db || adminDb;
  let writesCommitted = 0;
  for (let i = 0; i < plannedOps.length; i += 200) {
    const chunk = plannedOps.slice(i, i + 200);
    const batch = db.batch();
    for (const op of chunk) {
      const ref = db.collection(op.collection).doc(op.docId);
      if (op.type === 'update') {
        batch.update(ref, op.data);
      } else if (op.merge) {
        batch.set(ref, op.data, { merge: true });
      } else {
        batch.set(ref, op.data);
      }
    }
    await batch.commit();
    writesCommitted += chunk.length;
  }

  if (
    report.counts.questionsToCreate > 0 ||
    report.counts.questionsToSanitize > 0 ||
    report.counts.questionKeysToCreate > 0
  ) {
    await db
      .collection('config')
      .doc(QUESTION_BANK_VERSION_DOC_ID)
      .set(createQuestionBankVersionPayload(new Date().toISOString()), { merge: true });
    writesCommitted += 1;
    invalidateQuestionBankCache(db);
  }

  return {
    executed: true,
    abortedDueToIssues: false,
    writesCommitted,
    report
  };
}

// =========================================================================
// PERSISTENT SUBJECT PRACTICE PROGRESS, QUEUE & PRIVATE FAVOURITES
// =========================================================================

function isPublishedStatus(status?: unknown): boolean {
  return status !== 'draft' && status !== 'reviewed';
}

export async function getSubjectPracticeProgressSummaryExpress(params: {
  uid: string;
  mirror: MemoryMirror;
  db?: Firestore;
  allowMemoryFallback: boolean;
  useFirestoreDb: boolean;
  ttlMs?: number;
}): Promise<{
  subjects: SubjectPracticeProgressSummary[];
  overall: { totalPublished: number; uniqueAnswered: number; percentage: number };
}> {
  const db = params.db || adminDb;
  const publishedQuestions = await getSanitizedQuestionsAuthoritative(
    params.mirror,
    db,
    params.allowMemoryFallback,
    params.useFirestoreDb,
    { ttlMs: params.ttlMs }
  );

  const publishedBySubject = new Map<string, Set<string>>();
  for (const s of INITIAL_SUBJECTS) {
    publishedBySubject.set(s.id, new Set<string>());
  }
  const publishedSubjectByQId = new Map<string, string>();
  for (const q of publishedQuestions) {
    if (!q.subjectId) continue;
    if (!publishedBySubject.has(q.subjectId)) {
      publishedBySubject.set(q.subjectId, new Set<string>());
    }
    publishedBySubject.get(q.subjectId)!.add(q.id);
    publishedSubjectByQId.set(q.id, q.subjectId);
  }

  const progressEntries: Array<{ questionId: string; lastIsCorrect: boolean }> = [];
  const cycleMap = new Map<string, { cycleNumber: number; answeredIds: string[] }>();

  if (params.useFirestoreDb) {
    const [progSnap, cycleSnap] = await Promise.all([
      db.collection('subjectPracticeProgress').where('userId', '==', params.uid).get(),
      db.collection('subjectPracticeCycles').where('userId', '==', params.uid).get()
    ]);
    progSnap.forEach(d => {
      const data = d.data() as Record<string, unknown>;
      const qId = String(data.questionId || '').trim();
      if (qId) {
        progressEntries.push({
          questionId: qId,
          lastIsCorrect: Boolean(data.lastIsCorrect)
        });
      }
    });
    cycleSnap.forEach(d => {
      const data = d.data() as Record<string, unknown>;
      const sId = String(data.subjectId || '').trim();
      if (sId) {
        const rawIds = Array.isArray(data.answeredIds)
          ? Array.from(new Set(data.answeredIds.map(v => String(v || '').trim()).filter(Boolean)))
          : [];
        cycleMap.set(sId, {
          cycleNumber: Math.max(1, Number(data.cycleNumber ?? 1)),
          answeredIds: rawIds
        });
      }
    });
  } else {
    const userProg = params.mirror.practiceProgress[params.uid] || {};
    for (const [qId, rec] of Object.entries(userProg)) {
      progressEntries.push({ questionId: qId, lastIsCorrect: rec.lastIsCorrect });
    }
    const userCycles = params.mirror.practiceCycles[params.uid] || {};
    for (const [sId, rec] of Object.entries(userCycles)) {
      cycleMap.set(sId, {
        cycleNumber: Math.max(1, Number(rec.cycleNumber ?? 1)),
        answeredIds: Array.from(new Set(rec.answeredIds))
      });
    }
  }

  const uniqueAnsweredMap = new Map<string, { uniqueIds: Set<string>; correctCount: number }>();
  for (const entry of progressEntries) {
    const subjId = publishedSubjectByQId.get(entry.questionId);
    if (!subjId) continue;
    let bucket = uniqueAnsweredMap.get(subjId);
    if (!bucket) {
      bucket = { uniqueIds: new Set<string>(), correctCount: 0 };
      uniqueAnsweredMap.set(subjId, bucket);
    }
    if (!bucket.uniqueIds.has(entry.questionId)) {
      bucket.uniqueIds.add(entry.questionId);
      if (entry.lastIsCorrect) bucket.correctCount += 1;
    }
  }

  const subjects: SubjectPracticeProgressSummary[] = [];
  let totalPublishedAll = 0;
  let totalUniqueAll = 0;

  for (const sub of INITIAL_SUBJECTS) {
    const pubSet = publishedBySubject.get(sub.id) || new Set<string>();
    const totalPublished = pubSet.size;
    const progBucket = uniqueAnsweredMap.get(sub.id);
    const uniqueAnswered = Math.min(totalPublished, progBucket?.uniqueIds.size ?? 0);
    const correctCount = Math.min(uniqueAnswered, progBucket?.correctCount ?? 0);
    const cycle = cycleMap.get(sub.id);
    const cycleNumber = cycle?.cycleNumber ?? 1;
    const validCycleAnswered = (cycle?.answeredIds || []).filter(qId => pubSet.has(qId));
    const cycleAnsweredCount = Math.min(totalPublished, validCycleAnswered.length);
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

export async function getSubjectPracticeQueueExpress(params: {
  uid: string;
  subjectId: string;
  limit?: number;
  mirror: MemoryMirror;
  db?: Firestore;
  allowMemoryFallback: boolean;
  useFirestoreDb: boolean;
  ttlMs?: number;
}): Promise<{
  subjectId: string;
  questions: SubjectPracticeQueueItem[];
  totalPublished: number;
  uniqueAnsweredCount: number;
  cycleNumber: number;
  cycleAnsweredCount: number;
  cycleRemainingCount: number;
  isCycleComplete: boolean;
}> {
  const db = params.db || adminDb;
  const allPublished = (
    await getSanitizedQuestionsAuthoritative(
      params.mirror,
      db,
      params.allowMemoryFallback,
      params.useFirestoreDb,
      { ttlMs: params.ttlMs }
    )
  )
    .filter(q => q.subjectId === params.subjectId)
    .sort((a, b) => a.id.localeCompare(b.id));

  const publishedIds = new Set(allPublished.map(q => q.id));
  const uniqueAnsweredIds = new Set<string>();
  let cycleNumber = 1;
  let rawCycleIds: string[] = [];

  if (params.useFirestoreDb) {
    const [progSnap, cycleSnap] = await Promise.all([
      db
        .collection('subjectPracticeProgress')
        .where('userId', '==', params.uid)
        .get(),
      db.collection('subjectPracticeCycles').doc(`${params.uid}_${params.subjectId}`).get()
    ]);
    progSnap.forEach(d => {
      const qId = String(d.data()?.questionId || '').trim();
      if (qId && publishedIds.has(qId)) uniqueAnsweredIds.add(qId);
    });
    if (cycleSnap.exists) {
      const cData = cycleSnap.data() as Record<string, unknown>;
      cycleNumber = Math.max(1, Number(cData.cycleNumber ?? 1));
      if (Array.isArray(cData.answeredIds)) {
        rawCycleIds = cData.answeredIds.map(v => String(v || '').trim()).filter(Boolean);
      }
    }
  } else {
    const userProg = params.mirror.practiceProgress[params.uid] || {};
    for (const qId of Object.keys(userProg)) {
      if (publishedIds.has(qId)) uniqueAnsweredIds.add(qId);
    }
    const cycleRec = params.mirror.practiceCycles[params.uid]?.[params.subjectId];
    if (cycleRec) {
      cycleNumber = Math.max(1, Number(cycleRec.cycleNumber ?? 1));
      rawCycleIds = [...cycleRec.answeredIds];
    }
  }

  const activeCycleAnsweredSet = new Set(rawCycleIds.filter(id => publishedIds.has(id)));
  const unanswered = allPublished.filter(q => !activeCycleAnsweredSet.has(q.id));
  const sliced =
    params.limit !== undefined && params.limit > 0 ? unanswered.slice(0, params.limit) : unanswered;

  const totalPublished = allPublished.length;
  const cycleAnsweredCount = activeCycleAnsweredSet.size;
  const cycleRemainingCount = Math.max(0, totalPublished - cycleAnsweredCount);
  const uniqueAnsweredCount = Math.min(totalPublished, uniqueAnsweredIds.size);

  return {
    subjectId: params.subjectId,
    questions: sliced.map(q => sanitizeQuestionForClient(q)),
    totalPublished,
    uniqueAnsweredCount,
    cycleNumber,
    cycleAnsweredCount,
    cycleRemainingCount,
    isCycleComplete: totalPublished > 0 && unanswered.length === 0
  };
}

export async function recordSubjectPracticeAnswerExpress(params: {
  uid: string;
  subjectId: string;
  questionId: string;
  selectedOption: number;
  isCorrect: boolean;
  nowIso: string;
  mirror: MemoryMirror;
  db?: Firestore;
  allowMemoryFallback: boolean;
  useFirestoreDb: boolean;
  ttlMs?: number;
}): Promise<SubjectPracticeProgressSummary | undefined> {
  const db = params.db || adminDb;
  if (params.useFirestoreDb) {
    const progRef = db.collection('subjectPracticeProgress').doc(`${params.uid}_${params.questionId}`);
    const cycleRef = db.collection('subjectPracticeCycles').doc(`${params.uid}_${params.subjectId}`);

    await db.runTransaction(async tx => {
      const [progSnap, cycleSnap] = await Promise.all([tx.get(progRef), tx.get(cycleRef)]);
      const prevProg = progSnap.exists ? (progSnap.data() as Record<string, unknown>) : undefined;
      const firstAnsweredAt =
        typeof prevProg?.firstAnsweredAt === 'string' && prevProg.firstAnsweredAt
          ? prevProg.firstAnsweredAt
          : params.nowIso;
      const attemptsCount = Number(prevProg?.attemptsCount ?? 0) + 1;

      tx.set(progRef, {
        userId: params.uid,
        questionId: params.questionId,
        subjectId: params.subjectId,
        firstAnsweredAt,
        lastAnsweredAt: params.nowIso,
        attemptsCount,
        lastSelectedOption: params.selectedOption,
        lastIsCorrect: params.isCorrect
      });

      const prevCycle = cycleSnap.exists ? (cycleSnap.data() as Record<string, unknown>) : undefined;
      const cycleNumber = Math.max(1, Number(prevCycle?.cycleNumber ?? 1));
      const answeredIds = Array.isArray(prevCycle?.answeredIds)
        ? Array.from(new Set(prevCycle.answeredIds.map(v => String(v || '').trim()).filter(Boolean)))
        : [];
      if (!answeredIds.includes(params.questionId)) {
        answeredIds.push(params.questionId);
      }

      tx.set(cycleRef, {
        userId: params.uid,
        subjectId: params.subjectId,
        cycleNumber,
        answeredIds,
        updatedAt: params.nowIso
      });
    });
  } else {
    if (!params.mirror.practiceProgress[params.uid]) {
      params.mirror.practiceProgress[params.uid] = {};
    }
    const existingProg = params.mirror.practiceProgress[params.uid][params.questionId];
    params.mirror.practiceProgress[params.uid][params.questionId] = {
      subjectId: params.subjectId,
      firstAnsweredAt: existingProg?.firstAnsweredAt || params.nowIso,
      lastAnsweredAt: params.nowIso,
      attemptsCount: (existingProg?.attemptsCount ?? 0) + 1,
      lastSelectedOption: params.selectedOption,
      lastIsCorrect: params.isCorrect
    };

    if (!params.mirror.practiceCycles[params.uid]) {
      params.mirror.practiceCycles[params.uid] = {};
    }
    const existingCycle = params.mirror.practiceCycles[params.uid][params.subjectId];
    const answeredIds = existingCycle ? [...existingCycle.answeredIds] : [];
    if (!answeredIds.includes(params.questionId)) {
      answeredIds.push(params.questionId);
    }
    params.mirror.practiceCycles[params.uid][params.subjectId] = {
      cycleNumber: existingCycle?.cycleNumber ?? 1,
      answeredIds,
      updatedAt: params.nowIso
    };
  }

  const summary = await getSubjectPracticeProgressSummaryExpress({
    uid: params.uid,
    mirror: params.mirror,
    db,
    allowMemoryFallback: params.allowMemoryFallback,
    useFirestoreDb: params.useFirestoreDb,
    ttlMs: params.ttlMs
  });
  return summary.subjects.find(s => s.subjectId === params.subjectId);
}

export async function restartSubjectPracticeCycleExpress(params: {
  uid: string;
  subjectId: string;
  nowIso: string;
  mirror: MemoryMirror;
  db?: Firestore;
  useFirestoreDb: boolean;
}): Promise<{ cycleNumber: number }> {
  const db = params.db || adminDb;
  if (params.useFirestoreDb) {
    const cycleRef = db.collection('subjectPracticeCycles').doc(`${params.uid}_${params.subjectId}`);
    return await db.runTransaction(async tx => {
      const snap = await tx.get(cycleRef);
      const prevCycleNumber = snap.exists ? Math.max(1, Number(snap.data()?.cycleNumber ?? 1)) : 1;
      const nextCycleNumber = prevCycleNumber + 1;
      tx.set(cycleRef, {
        userId: params.uid,
        subjectId: params.subjectId,
        cycleNumber: nextCycleNumber,
        answeredIds: [],
        updatedAt: params.nowIso
      });
      return { cycleNumber: nextCycleNumber };
    });
  }

  if (!params.mirror.practiceCycles[params.uid]) {
    params.mirror.practiceCycles[params.uid] = {};
  }
  const prevCycleNumber = params.mirror.practiceCycles[params.uid][params.subjectId]?.cycleNumber ?? 1;
  const nextCycleNumber = prevCycleNumber + 1;
  params.mirror.practiceCycles[params.uid][params.subjectId] = {
    cycleNumber: nextCycleNumber,
    answeredIds: [],
    updatedAt: params.nowIso
  };
  return { cycleNumber: nextCycleNumber };
}

export async function listFavouriteQuestionsExpress(params: {
  uid: string;
  subjectId?: string;
  mirror: MemoryMirror;
  db?: Firestore;
  allowMemoryFallback: boolean;
  useFirestoreDb: boolean;
  ttlMs?: number;
}): Promise<FavouriteQuestionItem[]> {
  const db = params.db || adminDb;
  let favDocs: Array<{ questionId: string; subjectId: string; createdAt: string }> = [];

  if (params.useFirestoreDb) {
    const snap = await db.collection('favouriteQuestions').where('userId', '==', params.uid).get();
    favDocs = snap.docs
      .map(d => {
        const data = d.data() as Record<string, unknown>;
        return {
          questionId: String(data.questionId || '').trim(),
          subjectId: String(data.subjectId || '').trim(),
          createdAt: String(data.createdAt || '')
        };
      })
      .filter(f => Boolean(f.questionId));
  } else {
    favDocs = [...(params.mirror.favourites[params.uid] || [])];
  }

  if (favDocs.length === 0) return [];

  const [allFull, pyqPool] = await Promise.all([
    getAllQuestionsAuthoritative(
      params.mirror,
      db,
      params.allowMemoryFallback,
      params.useFirestoreDb,
      { ttlMs: params.ttlMs }
    ),
    params.useFirestoreDb
      ? Promise.all([
          db.collection('previousYearQuestions').get(),
          db.collection('previousYearQuestionKeys').get()
        ]).then(([qSnap, kSnap]) => {
          const kMap = new Map<string, Record<string, unknown>>();
          for (const d of kSnap.docs) kMap.set(d.id, d.data() as Record<string, unknown>);
          return qSnap.docs.map(d => {
            const raw = d.data() as Record<string, unknown>;
            const k = kMap.get(d.id);
            return {
              ...raw,
              id: d.id,
              bankType: 'previous_year' as const,
              sourceType: 'previous_year' as const,
              examYear: Number(raw.examYear || 2012),
              isDemoSample: false,
              correctOptionIndex: Number(k?.correctOptionIndex ?? raw.correctOptionIndex ?? 0),
              explanationBn: String(k?.explanationBn ?? raw.explanationBn ?? ''),
              explanationEn: String(k?.explanationEn ?? raw.explanationEn ?? ''),
              legalReference: String(k?.legalReference ?? raw.legalReference ?? '')
            } as unknown as ServerQuestion;
          });
        }).catch(() => [] as ServerQuestion[])
      : Promise.resolve(
          (params.mirror.previousYearQuestions || []).map(p => ({
            ...p,
            bankType: 'previous_year' as const,
            sourceType: 'previous_year' as const,
            isDemoSample: false,
            correctOptionIndex: p.correctOptionIndex ?? 0,
            explanationBn: p.explanationBn || '',
            explanationEn: p.explanationEn || p.explanationBn || ''
          })) as unknown as ServerQuestion[]
        )
  ]);

  const fullMap = new Map<string, ServerQuestion>();
  for (const q of allFull) fullMap.set(q.id, q);
  for (const p of pyqPool) {
    if (!fullMap.has(p.id)) fullMap.set(p.id, p);
  }

  const hasSubjectFilter = Boolean(params.subjectId && params.subjectId !== 'all');
  const out: FavouriteQuestionItem[] = [];
  for (const fav of favDocs) {
    let q = fullMap.get(fav.questionId);
    if (!q && params.useFirestoreDb) {
      // Fallback: check examQuestionSnapshots + examQuestionKeySnapshots if question came from a snapshot exam
      try {
        const snapDocs = await db
          .collection('examQuestionSnapshots')
          .where('questionId', '==', fav.questionId)
          .limit(1)
          .get();
        if (!snapDocs.empty) {
          const sDoc = snapDocs.docs[0];
          const sData = sDoc.data() as Record<string, unknown>;
          const keySnap = await db.collection('examQuestionKeySnapshots').doc(sDoc.id).get();
          const kData = keySnap.exists ? (keySnap.data() as Record<string, unknown>) : undefined;
          q = {
            id: fav.questionId,
            subjectId: String(sData.subjectId || fav.subjectId || ''),
            bankType: (sData.examYear ? 'previous_year' : 'general'),
            examYear: typeof sData.examYear === 'number' ? sData.examYear : undefined,
            questionBn: String(sData.questionBn || ''),
            questionEn: String(sData.questionEn || sData.questionBn || ''),
            optionsBn: Array.isArray(sData.optionsBn) ? sData.optionsBn.map(String) : [],
            optionsEn: Array.isArray(sData.optionsEn) ? sData.optionsEn.map(String) : [],
            legalReference: String(kData?.legalReference ?? sData.legalReference ?? ''),
            difficulty: (sData.difficulty === 'easy' || sData.difficulty === 'hard' ? sData.difficulty : 'medium'),
            status: 'published',
            isDemoSample: false,
            createdAt: String(sData.createdAt || fav.createdAt || ''),
            updatedAt: String(sData.updatedAt || fav.createdAt || ''),
            correctOptionIndex: Number(kData?.correctOptionIndex ?? 0),
            explanationBn: String(kData?.explanationBn ?? ''),
            explanationEn: String(kData?.explanationEn ?? kData?.explanationBn ?? '')
          };
        }
      } catch {
        // Ignore snapshot lookup failures
      }
    }
    if (!q || !isPublishedStatus(q.status)) continue;
    if (hasSubjectFilter && q.subjectId !== params.subjectId) continue;
    const sanitized = sanitizeQuestionForClient(q);
    out.push({
      questionId: q.id,
      subjectId: q.subjectId,
      createdAt: fav.createdAt,
      bankType: q.bankType || (q.examYear ? 'previous_year' : 'general'),
      examYear: q.examYear,
      question: {
        ...sanitized,
        status: 'published',
        correctOptionIndex: q.correctOptionIndex,
        explanationBn: q.explanationBn || '',
        explanationEn: q.explanationEn || q.explanationBn || '',
        legalReference: q.legalReference || ''
      }
    });
  }

  out.sort(
    (a, b) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || '')) ||
      a.questionId.localeCompare(b.questionId)
  );
  return out;
}

export async function addFavouriteQuestionExpress(params: {
  uid: string;
  questionId: string;
  subjectId: string;
  nowIso: string;
  mirror: MemoryMirror;
  db?: Firestore;
  useFirestoreDb: boolean;
}): Promise<void> {
  const db = params.db || adminDb;
  if (params.useFirestoreDb) {
    await db
      .collection('favouriteQuestions')
      .doc(`${params.uid}_${params.questionId}`)
      .set(
        {
          userId: params.uid,
          questionId: params.questionId,
          subjectId: params.subjectId,
          createdAt: params.nowIso
        },
        { merge: true }
      );
    return;
  }

  const list = params.mirror.favourites[params.uid] || [];
  if (!list.some(item => item.questionId === params.questionId)) {
    params.mirror.favourites[params.uid] = [
      { questionId: params.questionId, subjectId: params.subjectId, createdAt: params.nowIso },
      ...list
    ];
  }
}

export async function removeFavouriteQuestionExpress(params: {
  uid: string;
  questionId: string;
  mirror: MemoryMirror;
  db?: Firestore;
  useFirestoreDb: boolean;
}): Promise<boolean> {
  const db = params.db || adminDb;
  if (params.useFirestoreDb) {
    const ref = db.collection('favouriteQuestions').doc(`${params.uid}_${params.questionId}`);
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.delete();
    return true;
  }

  const list = params.mirror.favourites[params.uid] || [];
  const next = list.filter(item => item.questionId !== params.questionId);
  const removed = next.length < list.length;
  params.mirror.favourites[params.uid] = next;
  return removed;
}

export async function saveExamSnapshotsExpress(params: {
  examId: string;
  items: Array<
    ServerQuestion & {
      examYear?: number | null;
      bankType?: 'general' | 'previous_year';
    }
  >;
  mirror: MemoryMirror;
  db?: Firestore;
  useFirestoreDb: boolean;
  allowMemoryFallback: boolean;
}): Promise<void> {
  const db = params.db || adminDb;
  if (params.useFirestoreDb) {
    const writes: Array<{
      col: string;
      docId: string;
      data: Record<string, unknown>;
    }> = [];
    for (let idx = 0; idx < params.items.length; idx++) {
      const q = params.items[idx];
      const snapshotId = `${params.examId}__${q.id}`;
      const resolvedBankType: 'general' | 'previous_year' =
        q.bankType || (typeof q.examYear === 'number' ? 'previous_year' : 'general');
      writes.push(
        {
          col: 'examQuestionSnapshots',
          docId: snapshotId,
          data: {
            examId: params.examId,
            questionId: q.id,
            bankType: resolvedBankType,
            examYear: typeof q.examYear === 'number' ? q.examYear : null,
            subjectId: q.subjectId,
            topicId: q.topicId ?? null,
            sortOrder: idx,
            questionBn: q.questionBn,
            questionEn: q.questionEn || q.questionBn,
            optionsBn: [...q.optionsBn],
            optionsEn: [...(q.optionsEn?.length === 4 ? q.optionsEn : q.optionsBn)],
            legalReference: q.legalReference ?? '',
            difficulty: q.difficulty,
            status: q.status,
            createdAt: q.createdAt,
            updatedAt: q.updatedAt
          }
        },
        {
          col: 'examQuestionKeySnapshots',
          docId: snapshotId,
          data: {
            examId: params.examId,
            questionId: q.id,
            bankType: resolvedBankType,
            examYear: typeof q.examYear === 'number' ? q.examYear : null,
            subjectId: q.subjectId,
            correctOptionIndex: q.correctOptionIndex,
            explanationBn: q.explanationBn ?? '',
            explanationEn: q.explanationEn ?? q.explanationBn ?? '',
            legalReference: q.legalReference ?? ''
          }
        }
      );
    }

    for (let i = 0; i < writes.length; i += 400) {
      const batch = db.batch();
      for (const w of writes.slice(i, i + 400)) {
        batch.set(db.collection(w.col).doc(w.docId), w.data);
      }
      await batch.commit();
    }
    return;
  }

  if (!params.allowMemoryFallback) {
    throw new Error('FIRESTORE_UNAVAILABLE');
  }

  params.mirror.examQuestionSnapshots[params.examId] = params.items.map(q => {
    const sanitized = sanitizeQuestionForClient(q);
    const resolvedBankType: 'general' | 'previous_year' =
      q.bankType || (typeof q.examYear === 'number' ? 'previous_year' : 'general');
    return {
      ...sanitized,
      bankType: resolvedBankType,
      sourceType: resolvedBankType,
      ...(typeof q.examYear === 'number' ? { examYear: q.examYear } : {})
    };
  });
  const keyRecs: Record<
    string,
    {
      correctOptionIndex: number;
      explanationBn: string;
      explanationEn: string;
      legalReference: string;
    }
  > = {};
  for (const q of params.items) {
    keyRecs[q.id] = {
      correctOptionIndex: q.correctOptionIndex,
      explanationBn: q.explanationBn ?? '',
      explanationEn: q.explanationEn ?? q.explanationBn ?? '',
      legalReference: q.legalReference ?? ''
    };
  }
  params.mirror.examQuestionKeySnapshots[params.examId] = keyRecs;
}

export class ExamSnapshotValidationError extends Error {
  readonly status = 503;
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ExamSnapshotValidationError';
    this.code = code;
  }
}

function validateExamSnapshotQuestionIds(
  questions: Array<{ id: string }>,
  expectedQuestionIds?: string[]
): void {
  if (expectedQuestionIds === undefined) return;

  const expected = expectedQuestionIds;
  const actual = questions.map(q => String(q.id ?? '').trim());

  if (
    expected.some(id => typeof id !== 'string' || !id.trim()) ||
    new Set(expected).size !== expected.length ||
    actual.some(id => !id) ||
    new Set(actual).size !== actual.length ||
    actual.length !== expected.length ||
    expected.some(id => !actual.includes(id))
  ) {
    throw new ExamSnapshotValidationError(
      'QUESTIONS_UNAVAILABLE',
      'The authoritative exam question snapshot is incomplete or invalid.'
    );
  }
}

function isValidSnapshotAnswerIndex(value: unknown): value is number {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 3;
}

export async function loadExamSnapshotQuestionsExpress(params: {
  examId: string;
  expectedQuestionIds?: string[];
  mirror: MemoryMirror;
  db?: Firestore;
  useFirestoreDb: boolean;
  allowMemoryFallback: boolean;
}): Promise<Question[]> {
  const db = params.db || adminDb;
  if (params.useFirestoreDb) {
    const snap = await db
      .collection('examQuestionSnapshots')
      .where('examId', '==', params.examId)
      .get();
    const docs: Array<Record<string, unknown> & { id: string; sortOrder?: number }> = snap.docs
      .map(d => ({
        id: d.id,
        ...(d.data() as Record<string, unknown>)
      }) as Record<string, unknown> & { id: string; sortOrder?: number })
      .sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0));

    return docs.map(raw => {
      const qId = String(raw.questionId ?? '').trim() || raw.id.replace(`${params.examId}__`, '');
      const parsedYear =
        typeof raw.examYear === 'number' && Number.isInteger(raw.examYear)
          ? raw.examYear
          : undefined;
      const bankType: 'general' | 'previous_year' =
        raw.bankType === 'previous_year' || parsedYear !== undefined ? 'previous_year' : 'general';
      return sanitizeQuestionForClient({
        id: qId,
        subjectId: String(raw.subjectId ?? ''),
        ...(typeof raw.topicId === 'string' && raw.topicId.trim()
          ? { topicId: raw.topicId.trim() }
          : {}),
        bankType,
        sourceType: bankType,
        ...(parsedYear !== undefined ? { examYear: parsedYear } : {}),
        questionBn: String(raw.questionBn ?? ''),
        questionEn: String(raw.questionEn ?? raw.questionBn ?? ''),
        optionsBn: Array.isArray(raw.optionsBn) ? raw.optionsBn.map(String) : [],
        optionsEn: Array.isArray(raw.optionsEn) ? raw.optionsEn.map(String) : [],
        legalReference: String(raw.legalReference ?? ''),
        difficulty:
          raw.difficulty === 'easy' || raw.difficulty === 'hard' ? raw.difficulty : 'medium',
        status:
          raw.status === 'draft' || raw.status === 'reviewed' ? raw.status : 'published',
        isDemoSample: false,
        createdAt: String(raw.createdAt ?? ''),
        updatedAt: String(raw.updatedAt ?? '')
      });
    });
  }

  if (!params.allowMemoryFallback) {
    return [];
  }

  const stored = params.mirror.examQuestionSnapshots[params.examId] || [];
  if (stored.length > 0) {
    return stored.map(sanitizeQuestionForClient);
  }
  return [];
}

export async function loadExamSnapshotQuestionsAndKeysExpress(params: {
  examId: string;
  expectedQuestionIds?: string[];
  mirror: MemoryMirror;
  db?: Firestore;
  useFirestoreDb: boolean;
  allowMemoryFallback: boolean;
}): Promise<ServerQuestion[]> {
  const db = params.db || adminDb;
  const sanitized = await loadExamSnapshotQuestionsExpress(params);
  validateExamSnapshotQuestionIds(sanitized, params.expectedQuestionIds);
  if (sanitized.length === 0) return [];

  const keyMap = new Map<
    string,
    {
      correctOptionIndex: number;
      explanationBn: string;
      explanationEn: string;
      legalReference: string;
    }
  >();

  if (params.useFirestoreDb) {
    const keySnap = await db
      .collection('examQuestionKeySnapshots')
      .where('examId', '==', params.examId)
      .get();
    for (const d of keySnap.docs) {
      const k = d.data() as Record<string, unknown>;
      const qId = String(k.questionId ?? '').trim() || d.id.replace(`${params.examId}__`, '');
      if (isValidSnapshotAnswerIndex(k.correctOptionIndex)) {
        keyMap.set(qId, {
          correctOptionIndex: k.correctOptionIndex,
          explanationBn: String(k.explanationBn ?? ''),
          explanationEn: String(k.explanationEn ?? k.explanationBn ?? ''),
          legalReference: String(k.legalReference ?? '')
        });
      }
    }
  } else if (params.allowMemoryFallback) {
    const memKeys = params.mirror.examQuestionKeySnapshots[params.examId] || {};
    for (const [qId, k] of Object.entries(memKeys)) {
      if (isValidSnapshotAnswerIndex(k?.correctOptionIndex)) {
        keyMap.set(qId, k);
      }
    }
  }

  return sanitized.map(q => {
    const kRec = keyMap.get(q.id);
    if (!kRec) {
      throw new ExamSnapshotValidationError('QUESTION_KEYS_UNAVAILABLE', 'Authoritative snapshot answer keys unavailable.');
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

// =========================================================================
// SECTION 10: STUDENT PROFILES (SPB-XXXXXX), TRIAL MODEL TESTS & SYLLABUS PROGRESS
// =========================================================================

export function generateCandidateStudentIdFromUidExpress(uid: string, salt = 0): string {
  const input = salt === 0 ? uid : `${uid}:${salt}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const num = (hash >>> 0) % 900000 + 100000;
  return `SPB-${num}`;
}

export async function resolveOrProvisionStudentProfileExpress(params: {
  uid: string;
  email?: string;
  name?: string;
  phone?: string;
  photoUrl?: string;
  registeredAt?: string;
  mirror: MemoryMirror;
  db?: Firestore;
  useFirestoreDb: boolean;
  allowMemoryFallback: boolean;
}): Promise<StudentProfileRecord> {
  const db = params.db || adminDb;
  const nowIso = new Date().toISOString();
  const cleanEmail = String(params.email || '').trim();
  const cleanName = String(params.name || '').trim() || (cleanEmail ? cleanEmail.split('@')[0] : 'শিক্ষার্থী');
  const cleanPhone = String(params.phone || '').trim();
  const cleanPhoto = String(params.photoUrl || '').trim();

  if (params.useFirestoreDb) {
    const profRef = db.collection('studentProfiles').doc(params.uid);
    const snap = await profRef.get();
    if (snap.exists) {
      const existing = snap.data() as Record<string, unknown>;
      const studentId = String(existing.studentId || '').trim() || generateCandidateStudentIdFromUidExpress(params.uid);
      const record: StudentProfileRecord = {
        uid: params.uid,
        studentId,
        name: String(existing.name || cleanName),
        email: String(existing.email || cleanEmail),
        phone: String(existing.phone || cleanPhone),
        ...(existing.photoUrl ? { photoUrl: String(existing.photoUrl) } : cleanPhoto ? { photoUrl: cleanPhoto } : {}),
        registeredAt: timestampToIso(existing.registeredAt) || params.registeredAt || nowIso,
        updatedAt: timestampToIso(existing.updatedAt) || nowIso
      };
      if (!existing.studentId) {
        await profRef.set({ ...record, updatedAt: nowIso }, { merge: true }).catch(() => undefined);
      }
      return record;
    }

    const userSnap = await db.collection('users').doc(params.uid).get().catch(() => null);
    const userRaw = userSnap?.exists ? (userSnap.data() as Record<string, unknown>) : {};
    const resolvedName = String(userRaw?.name || userRaw?.displayName || cleanName);
    const resolvedEmail = String(userRaw?.email || cleanEmail);
    const resolvedPhone = String(userRaw?.phone || cleanPhone);
    const resolvedPhoto = String(userRaw?.photoUrl || userRaw?.avatarUrl || cleanPhoto || '').trim();
    const resolvedReg =
      timestampToIso(userRaw?.createdAt) || params.registeredAt || nowIso;

    let studentId = generateCandidateStudentIdFromUidExpress(params.uid, 0);
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const dupSnap = await db
        .collection('studentProfiles')
        .where('studentId', '==', studentId)
        .limit(1)
        .get()
        .catch(() => null);
      if (!dupSnap || dupSnap.empty) break;
      studentId = generateCandidateStudentIdFromUidExpress(params.uid, attempt);
    }

    const record: StudentProfileRecord = {
      uid: params.uid,
      studentId,
      name: resolvedName,
      email: resolvedEmail,
      phone: resolvedPhone,
      ...(resolvedPhoto ? { photoUrl: resolvedPhoto } : {}),
      registeredAt: resolvedReg,
      updatedAt: nowIso
    };
    await profRef.set(record, { merge: true });
    return record;
  }

  if (!params.allowMemoryFallback) {
    throw new Error('FIRESTORE_UNAVAILABLE');
  }

  const existingMem = params.mirror.studentProfiles[params.uid];
  if (existingMem) {
    if (!existingMem.studentId) {
      existingMem.studentId = generateCandidateStudentIdFromUidExpress(params.uid);
    }
    return existingMem;
  }

  const userMem = params.mirror.users[params.uid];
  const takenIds = new Set(
    Object.values(params.mirror.studentProfiles).map(p => p.studentId)
  );
  let studentId = generateCandidateStudentIdFromUidExpress(params.uid, 0);
  for (let attempt = 1; attempt <= 8; attempt += 1) {
    if (!takenIds.has(studentId)) break;
    studentId = generateCandidateStudentIdFromUidExpress(params.uid, attempt);
  }

  const created: StudentProfileRecord = {
    uid: params.uid,
    studentId,
    name: userMem?.name || cleanName,
    email: userMem?.email || cleanEmail,
    phone: userMem?.phone || cleanPhone,
    ...(cleanPhoto ? { photoUrl: cleanPhoto } : {}),
    registeredAt: userMem?.createdAt || params.registeredAt || nowIso,
    updatedAt: nowIso
  };
  params.mirror.studentProfiles[params.uid] = created;
  return created;
}

export async function updateStudentProfileExpress(params: {
  uid: string;
  email?: string;
  patch: {
    name?: string;
    phone?: string;
    photoUrl?: string | null;
  };
  mirror: MemoryMirror;
  db?: Firestore;
  useFirestoreDb: boolean;
  allowMemoryFallback: boolean;
}): Promise<StudentProfileRecord> {
  const db = params.db || adminDb;
  const current = await resolveOrProvisionStudentProfileExpress({
    uid: params.uid,
    email: params.email,
    mirror: params.mirror,
    db,
    useFirestoreDb: params.useFirestoreDb,
    allowMemoryFallback: params.allowMemoryFallback
  });
  const nowIso = new Date().toISOString();
  const nextName =
    params.patch.name !== undefined ? String(params.patch.name).trim() : current.name;
  const nextPhone =
    params.patch.phone !== undefined ? String(params.patch.phone).trim() : current.phone;
  const nextPhotoUrl =
    params.patch.photoUrl === null
      ? undefined
      : params.patch.photoUrl !== undefined
      ? String(params.patch.photoUrl).trim() || undefined
      : current.photoUrl;

  const updated: StudentProfileRecord = {
    ...current,
    name: nextName,
    phone: nextPhone,
    ...(nextPhotoUrl ? { photoUrl: nextPhotoUrl } : {}),
    updatedAt: nowIso
  };
  if (params.patch.photoUrl === null) {
    delete updated.photoUrl;
  }

  if (params.useFirestoreDb) {
    const batch = db.batch();
    batch.set(
      db.collection('studentProfiles').doc(params.uid),
      {
        uid: updated.uid,
        studentId: updated.studentId,
        name: updated.name,
        email: updated.email,
        phone: updated.phone,
        photoUrl: updated.photoUrl || null,
        registeredAt: updated.registeredAt,
        updatedAt: updated.updatedAt
      },
      { merge: true }
    );
    batch.set(
      db.collection('users').doc(params.uid),
      {
        name: updated.name,
        phone: updated.phone,
        photoUrl: updated.photoUrl || null,
        updatedAt: updated.updatedAt
      },
      { merge: true }
    );
    await batch.commit();
    return updated;
  }

  params.mirror.studentProfiles[params.uid] = updated;
  if (params.mirror.users[params.uid]) {
    params.mirror.users[params.uid] = {
      ...params.mirror.users[params.uid],
      name: updated.name,
      phone: updated.phone
    };
  }
  return updated;
}

export async function getTrialModelTestsConfigExpress(params: {
  mirror: MemoryMirror;
  db?: Firestore;
  useFirestoreDb: boolean;
  allowMemoryFallback: boolean;
}): Promise<TrialModelTestsConfig> {
  const db = params.db || adminDb;
  if (params.useFirestoreDb) {
    const snap = await db.collection('config').doc('trialModelTests').get().catch(() => null);
    if (snap?.exists) {
      const d = (snap.data() || {}) as Record<string, unknown>;
      const examIds = Array.isArray(d.examIds)
        ? Array.from(new Set(d.examIds.map(v => String(v || '').trim()).filter(Boolean))).slice(
            0,
            MAX_TRIAL_MODEL_TESTS
          )
        : [];
      return {
        examIds,
        maxAttempts: Math.max(1, Number(d.maxAttempts ?? MAX_TRIAL_MODEL_TESTS)),
        updatedAt: timestampToIso(d.updatedAt) || new Date(0).toISOString(),
        ...(typeof d.updatedBy === 'string' && d.updatedBy ? { updatedBy: d.updatedBy } : {})
      };
    }
    return {
      examIds: [],
      maxAttempts: MAX_TRIAL_MODEL_TESTS,
      updatedAt: new Date(0).toISOString()
    };
  }
  if (!params.allowMemoryFallback) {
    throw new Error('FIRESTORE_UNAVAILABLE');
  }
  return {
    ...params.mirror.trialModelTestsConfig,
    examIds: [...params.mirror.trialModelTestsConfig.examIds]
  };
}

export async function saveTrialModelTestsConfigExpress(params: {
  examIds: string[];
  updatedBy: string;
  mirror: MemoryMirror;
  db?: Firestore;
  useFirestoreDb: boolean;
  allowMemoryFallback: boolean;
}): Promise<TrialModelTestsConfig> {
  const db = params.db || adminDb;
  const cleanedIds = Array.from(
    new Set(params.examIds.map(v => String(v || '').trim()).filter(Boolean))
  ).slice(0, MAX_TRIAL_MODEL_TESTS);
  const next: TrialModelTestsConfig = {
    examIds: cleanedIds,
    maxAttempts: MAX_TRIAL_MODEL_TESTS,
    updatedAt: new Date().toISOString(),
    updatedBy: params.updatedBy
  };

  if (params.useFirestoreDb) {
    await db.collection('config').doc('trialModelTests').set(next, { merge: true });
    return next;
  }
  if (!params.allowMemoryFallback) {
    throw new Error('FIRESTORE_UNAVAILABLE');
  }
  params.mirror.trialModelTestsConfig = next;
  return next;
}

export async function pruneExamFromTrialConfigExpress(params: {
  examId: string;
  updatedBy: string;
  mirror: MemoryMirror;
  db?: Firestore;
  useFirestoreDb: boolean;
  allowMemoryFallback: boolean;
}): Promise<void> {
  const cfg = await getTrialModelTestsConfigExpress(params);
  if (!cfg.examIds.includes(params.examId)) return;
  await saveTrialModelTestsConfigExpress({
    examIds: cfg.examIds.filter(id => id !== params.examId),
    updatedBy: params.updatedBy,
    mirror: params.mirror,
    db: params.db,
    useFirestoreDb: params.useFirestoreDb,
    allowMemoryFallback: params.allowMemoryFallback
  });
}

export async function getTrialModelTestStatusExpress(params: {
  uid: string;
  mirror: MemoryMirror;
  db?: Firestore;
  useFirestoreDb: boolean;
  allowMemoryFallback: boolean;
}): Promise<TrialModelTestStatus> {
  const db = params.db || adminDb;
  const config = await getTrialModelTestsConfigExpress(params);
  const reservations: Array<{
    examId: string;
    attemptId: string;
    status: 'in_progress' | 'submitted' | 'timed_out';
  }> = [];

  if (params.useFirestoreDb) {
    const snap = await db
      .collection('trialExamAttempts')
      .where('userId', '==', params.uid)
      .get()
      .catch(() => null);
    snap?.forEach(d => {
      const r = (d.data() || {}) as Record<string, unknown>;
      const eId = String(r.examId || '').trim();
      if (!eId) return;
      const st = String(r.status || 'in_progress');
      reservations.push({
        examId: eId,
        attemptId: String(r.attemptId || ''),
        status: st === 'submitted' ? 'submitted' : st === 'timed_out' ? 'timed_out' : 'in_progress'
      });
    });
  } else if (params.allowMemoryFallback) {
    Object.values(params.mirror.trialExamReservations)
      .filter(r => r.userId === params.uid)
      .forEach(r => {
        reservations.push({
          examId: r.examId,
          attemptId: r.attemptId,
          status: r.status
        });
      });
  }

  const attemptedExamIds = Array.from(new Set(reservations.map(r => r.examId)));
  const inProgress = reservations.find(r => r.status === 'in_progress');
  const maxAttempts = Math.max(1, config.maxAttempts || MAX_TRIAL_MODEL_TESTS);
  const attemptsUsed = attemptedExamIds.length;
  return {
    selectedExamIds: config.examIds,
    maxAttempts,
    attemptsUsed,
    attemptsRemaining: Math.max(0, maxAttempts - attemptsUsed),
    attemptedExamIds,
    inProgressExamId: inProgress ? inProgress.examId : null
  };
}

export async function acquireTrialExamReservationExpress(params: {
  uid: string;
  examId: string;
  attemptId: string;
  maxAttempts: number;
  mirror: MemoryMirror;
  db?: Firestore;
  useFirestoreDb: boolean;
  allowMemoryFallback: boolean;
}): Promise<{
  outcome: 'acquired' | 'existing_in_progress' | 'already_used_this_exam' | 'limit_reached';
  attemptId?: string;
}> {
  const db = params.db || adminDb;
  const nowIso = new Date().toISOString();
  const docId = `${params.uid}__${params.examId}`;

  if (params.useFirestoreDb) {
    return db.runTransaction(async (tx) => {
      const userResSnap = await tx.get(
        db.collection('trialExamAttempts').where('userId', '==', params.uid)
      );
      const list = userResSnap.docs.map(d => d.data() as {
        userId: string;
        examId: string;
        attemptId: string;
        status: 'in_progress' | 'submitted' | 'timed_out';
      });
      const sameExam = list.find(r => r.examId === params.examId);
      if (sameExam) {
        if (sameExam.status === 'in_progress') {
          return { outcome: 'existing_in_progress' as const, attemptId: sameExam.attemptId };
        }
        return { outcome: 'already_used_this_exam' as const };
      }
      if (list.length >= params.maxAttempts) {
        return { outcome: 'limit_reached' as const };
      }
      tx.set(db.collection('trialExamAttempts').doc(docId), {
        userId: params.uid,
        examId: params.examId,
        attemptId: params.attemptId,
        status: 'in_progress',
        createdAt: nowIso,
        updatedAt: nowIso
      });
      return { outcome: 'acquired' as const, attemptId: params.attemptId };
    });
  }

  if (!params.allowMemoryFallback) {
    throw new Error('FIRESTORE_UNAVAILABLE');
  }
  const list = Object.values(params.mirror.trialExamReservations).filter(
    r => r.userId === params.uid
  );
  const sameExam = list.find(r => r.examId === params.examId);
  if (sameExam) {
    if (sameExam.status === 'in_progress') {
      return { outcome: 'existing_in_progress', attemptId: sameExam.attemptId };
    }
    return { outcome: 'already_used_this_exam' };
  }
  if (list.length >= params.maxAttempts) {
    return { outcome: 'limit_reached' };
  }
  params.mirror.trialExamReservations[docId] = {
    userId: params.uid,
    examId: params.examId,
    attemptId: params.attemptId,
    status: 'in_progress',
    createdAt: nowIso,
    updatedAt: nowIso
  };
  return { outcome: 'acquired', attemptId: params.attemptId };
}

export async function markTrialExamReservationStatusExpress(params: {
  uid: string;
  examId: string;
  status: 'submitted' | 'timed_out';
  mirror: MemoryMirror;
  db?: Firestore;
  useFirestoreDb: boolean;
  allowMemoryFallback: boolean;
}): Promise<void> {
  const db = params.db || adminDb;
  const docId = `${params.uid}__${params.examId}`;
  const nowIso = new Date().toISOString();
  if (params.useFirestoreDb) {
    const ref = db.collection('trialExamAttempts').doc(docId);
    const snap = await ref.get().catch(() => null);
    if (snap?.exists) {
      await ref.update({ status: params.status, updatedAt: nowIso }).catch(() => undefined);
    }
    return;
  }
  if (params.allowMemoryFallback && params.mirror.trialExamReservations[docId]) {
    params.mirror.trialExamReservations[docId].status = params.status;
    params.mirror.trialExamReservations[docId].updatedAt = nowIso;
  }
}

export async function releaseTrialExamReservationExpress(params: {
  uid: string;
  examId: string;
  attemptId: string;
  mirror: MemoryMirror;
  db?: Firestore;
  useFirestoreDb: boolean;
  allowMemoryFallback: boolean;
}): Promise<void> {
  const db = params.db || adminDb;
  const docId = `${params.uid}__${params.examId}`;
  if (params.useFirestoreDb) {
    const ref = db.collection('trialExamAttempts').doc(docId);
    const snap = await ref.get().catch(() => null);
    if (snap?.exists && snap.data()?.attemptId === params.attemptId && snap.data()?.status === 'in_progress') {
      await ref.delete().catch(() => undefined);
    }
    return;
  }
  const existing = params.mirror.trialExamReservations[docId];
  if (existing && existing.attemptId === params.attemptId && existing.status === 'in_progress') {
    delete params.mirror.trialExamReservations[docId];
  }
}

export async function listSyllabusCompletionsExpress(params: {
  uid: string;
  mirror: MemoryMirror;
  db?: Firestore;
  useFirestoreDb: boolean;
  allowMemoryFallback: boolean;
}): Promise<SyllabusCompletionRecord[]> {
  const db = params.db || adminDb;
  if (params.useFirestoreDb) {
    const snap = await db
      .collection('syllabusCompletions')
      .where('userId', '==', params.uid)
      .get()
      .catch(() => null);
    if (!snap) return [];
    return snap.docs
      .map(d => {
        const raw = (d.data() || {}) as Record<string, unknown>;
        return {
          userId: String(raw.userId || params.uid),
          itemKey: String(raw.itemKey || ''),
          entityType: String(raw.entityType || 'study_material') as SyllabusEntityType,
          entityId: String(raw.entityId || ''),
          subjectId: String(raw.subjectId || 'sub_cpc') as CanonicalSubjectId,
          contentCategory: String(raw.contentCategory || 'dhara') as ContentCategoryKey,
          completed: Boolean(raw.completed),
          completedAt: timestampToIso(raw.completedAt) ?? null,
          updatedAt: timestampToIso(raw.updatedAt) || new Date().toISOString()
        } satisfies SyllabusCompletionRecord;
      })
      .filter(r => Boolean(r.itemKey));
  }
  if (!params.allowMemoryFallback) {
    throw new Error('FIRESTORE_UNAVAILABLE');
  }
  return [...(params.mirror.syllabusCompletions[params.uid] || [])];
}

export async function upsertSyllabusCompletionExpress(params: {
  record: SyllabusCompletionRecord;
  mirror: MemoryMirror;
  db?: Firestore;
  useFirestoreDb: boolean;
  allowMemoryFallback: boolean;
}): Promise<SyllabusCompletionRecord> {
  const db = params.db || adminDb;
  const docId = `${params.record.userId}__${params.record.itemKey.replace(/[^a-zA-Z0-9_.:-]/g, '_')}`;
  if (params.useFirestoreDb) {
    await db.collection('syllabusCompletions').doc(docId).set(params.record, { merge: true });
    return params.record;
  }
  if (!params.allowMemoryFallback) {
    throw new Error('FIRESTORE_UNAVAILABLE');
  }
  const existingList = params.mirror.syllabusCompletions[params.record.userId] || [];
  const nextList = existingList.filter(r => r.itemKey !== params.record.itemKey);
  nextList.unshift(params.record);
  params.mirror.syllabusCompletions[params.record.userId] = nextList;
  return params.record;
}

export async function computeSyllabusProgressExpress(params: {
  uid: string;
  access?: PackageAccessProfile | null;
  mirror: MemoryMirror;
  db?: Firestore;
  useFirestoreDb: boolean;
  allowMemoryFallback: boolean;
}): Promise<SyllabusProgressDashboard> {
  const db = params.db || adminDb;
  let materials: StudyMaterial[] = [];
  let writtenQuestions: WrittenQuestion[] = [];
  let draftingItems: DraftingItem[] = [];
  let problemSolutions: ProblemSolutionItem[] = [];

  if (params.useFirestoreDb) {
    const [mSnap, wSnap, dSnap, pSnap] = await Promise.all([
      db.collection('studyMaterials').get().catch(() => null),
      db.collection('writtenQuestions').get().catch(() => null),
      db.collection('draftingItems').get().catch(() => null),
      db.collection('problemSolutions').get().catch(() => null)
    ]);
    materials = mSnap ? mSnap.docs.map(d => ({ ...(d.data() as StudyMaterial), id: d.id })) : [];
    writtenQuestions = wSnap ? wSnap.docs.map(d => ({ ...(d.data() as WrittenQuestion), id: d.id })) : [];
    draftingItems = dSnap ? dSnap.docs.map(d => ({ ...(d.data() as DraftingItem), id: d.id })) : [];
    problemSolutions = pSnap ? pSnap.docs.map(d => ({ ...(d.data() as ProblemSolutionItem), id: d.id })) : [];
  } else if (params.allowMemoryFallback) {
    materials = [...params.mirror.studyMaterials];
    writtenQuestions = [...params.mirror.writtenQuestions];
    draftingItems = [...params.mirror.draftingItems];
    problemSolutions = [...params.mirror.problemSolutions];
  } else {
    throw new Error('FIRESTORE_UNAVAILABLE');
  }

  const [completions] = await Promise.all([
    listSyllabusCompletionsExpress({
      uid: params.uid,
      mirror: params.mirror,
      db,
      useFirestoreDb: params.useFirestoreDb,
      allowMemoryFallback: params.allowMemoryFallback
    })
  ]);

  const catalog = buildSyllabusCatalogFromEntities({
    materials,
    writtenQuestions,
    draftingItems,
    problemSolutions
  });

  return computeSyllabusProgressDashboard({
    catalog,
    completions,
    access: params.access
  });
}

export async function resolveSyllabusCatalogItemExpress(params: {
  entityType: SyllabusEntityType;
  entityId: string;
  mirror: MemoryMirror;
  db?: Firestore;
  useFirestoreDb: boolean;
  allowMemoryFallback: boolean;
}) {
  const db = params.db || adminDb;
  let materials: StudyMaterial[] = [];
  let writtenQuestions: WrittenQuestion[] = [];
  let draftingItems: DraftingItem[] = [];
  let problemSolutions: ProblemSolutionItem[] = [];

  if (params.useFirestoreDb) {
    if (params.entityType === 'study_material') {
      const s = await db.collection('studyMaterials').doc(params.entityId).get();
      if (s.exists) materials = [{ ...(s.data() as StudyMaterial), id: s.id }];
    } else if (params.entityType === 'written_question') {
      const s = await db.collection('writtenQuestions').doc(params.entityId).get();
      if (s.exists) writtenQuestions = [{ ...(s.data() as WrittenQuestion), id: s.id }];
    } else if (params.entityType === 'drafting_item') {
      const s = await db.collection('draftingItems').doc(params.entityId).get();
      if (s.exists) draftingItems = [{ ...(s.data() as DraftingItem), id: s.id }];
    } else if (params.entityType === 'problem_solution') {
      const s = await db.collection('problemSolutions').doc(params.entityId).get();
      if (s.exists) problemSolutions = [{ ...(s.data() as ProblemSolutionItem), id: s.id }];
    }
  } else if (params.allowMemoryFallback) {
    materials = params.mirror.studyMaterials.filter(m => m.id === params.entityId);
    writtenQuestions = params.mirror.writtenQuestions.filter(w => w.id === params.entityId);
    draftingItems = params.mirror.draftingItems.filter(d => d.id === params.entityId);
    problemSolutions = params.mirror.problemSolutions.filter(p => p.id === params.entityId);
  }

  const catalog = buildSyllabusCatalogFromEntities({
    materials,
    writtenQuestions,
    draftingItems,
    problemSolutions
  });
  const targetKey = buildSyllabusItemKey(params.entityType, params.entityId);
  return catalog.find(item => item.itemKey === targetKey) || null;
}




