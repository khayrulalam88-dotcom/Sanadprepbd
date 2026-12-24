import type { PyqExamSource } from '../utils/pyqExamSource';
import { auth } from './firebase';
import { formatBackendApiError } from './securityHelpers';
import { buildOfflineActionMessage, isBrowserOffline } from './pwaHelpers';
import type {
  AdminExamAttemptSummary,
  AdminExamWithStats,
  AdminNotice,
  AdminStudentSearchItem,
  AuditLog,
  CanonicalSubjectId,
  ComplimentaryCanonicalPackageId,
  ComplimentaryPackageAccess,
  ComplimentaryPackageAuditEntry,
  ContentCategoryKey,
  ContentChapter,
  ContentSection,
  ContentSectionId,
  ContentTopic,
  ContentTrashAuditEntry,
  CsvImportLog,
  CsvImportTargetType,
  DraftingCategory,
  DraftingItem,
  EffectivePackagePricing,
  Exam,
  ExamAttempt,
  ExamDateConfig,
  ExamResult,
  FavouriteQuestionItem,
  FreeTrialAccess,
  LeaderboardEntry,
  MaterialBookmark,
  MaterialReadingProgress,
  NoticeAudienceType,
  NoticeCategory,
  NoticeStatus,
  OverallPracticeProgress,
  PackageDiscountConfig,
  PaymentRequest,
  PaymentSettings,
  PreviousYearPracticeAttempt,
  PreviousYearPracticeMeta,
  PreviousYearQuestion,
  ProblemSolutionItem,
  PublicLeaderboardEntry,
  Question,
  QuestionDifficulty,
  QuestionStatus,
  StudentProfileAggregate,
  StudentProfileRecord,
  StudentSession,
  StudyMaterial,
  Subject,
  SubjectPracticeProgressSummary,
  SubjectPracticeQueueResponse,
  SubscriptionPackage,
  SupportContactSettings,
  SyllabusCompletionRecord,
  SyllabusEntityType,
  SyllabusProgressDashboard,
  TrashEntityType,
  TrialModelTestStatus,
  UserProfile,
  UserRole,
  UserSubscription,
  VivaFavouriteRecord,
  VivaQuestion,
  WrittenQuestion,
  WrittenSubmission,
  WrittenModelExam,
  WrittenModelExamAttempt,
  WrittenModelExamGrade
} from '../types';
import type { CsvImportPreviewReport, CsvTemplateSpec } from '../utils/masterCsvParser';

const rawBase =
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL
    ? String(import.meta.env.VITE_API_BASE_URL).trim()
    : '';

export function normalizeApiBaseUrl(raw: string): string {
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin + parsed.pathname.replace(/\/+$/, '');
    }
  } catch {
    // Invalid URL format
  }
  return '';
}

export const API_BASE_URL = normalizeApiBaseUrl(rawBase);

export function resolveApiRequestUrl(path: string, configuredBaseUrl: string = API_BASE_URL): string {
  const normalizedBase = normalizeApiBaseUrl(configuredBaseUrl.trim());
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${normalizedBase}${normalizedPath}`;
}

export interface ApiResponse<T> {
  ok: boolean;
  status: number;
  code?: string;
  message?: string;
  data?: T;
}

let activeSessionIdForHeader: string | null = null;

export function setApiSessionId(sessionId: string | null) {
  activeSessionIdForHeader = sessionId;
}

async function getBearerToken(): Promise<string | null> {
  try {
    if (auth?.currentUser) {
      return await auth.currentUser.getIdToken();
    }
  } catch {
    // ignore token acquisition failure
  }
  return null;
}

async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    requireAuth?: boolean;
  } = {}
): Promise<ApiResponse<T>> {
  const { method = 'GET', body, requireAuth = false } = options;
  const headers: Record<string, string> = {};

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const token = await getBearerToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  } else if (requireAuth) {
    return {
      ok: false,
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'অ্যাকাউন্টে লগইন করা নেই। অনুগ্রহ করে প্রথমে সাইন ইন করুন।'
    };
  }

  if (activeSessionIdForHeader) {
    headers['X-Session-Id'] = activeSessionIdForHeader;
  }

  if (isBrowserOffline()) {
    const offlineAction = path.startsWith('/api/exams/submit')
      ? 'exam_submit'
      : path.startsWith('/api/practice') || path.startsWith('/api/previous-year-practice')
      ? 'practice_check'
      : path.startsWith('/api/payments')
      ? 'payment'
      : path.startsWith('/api/auth')
      ? 'auth'
      : 'general';
    return {
      ok: false,
      status: 0,
      code: 'NETWORK_ERROR',
      message: buildOfflineActionMessage(offlineAction)
    };
  }

  try {
    const response = await fetch(resolveApiRequestUrl(path), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      const nonJsonCode = response.status >= 500 ? `HTTP_${response.status}` : 'NON_JSON_RESPONSE';
      if (contentType.includes('text/html')) {
        console.error(
          `[SanadPrep Frontend] ${path} returned HTML instead of JSON. Check same-origin Worker /api/* routing or VITE_API_BASE_URL.`
        );
      }
      return {
        ok: false,
        status: response.status,
        code: nonJsonCode,
        message: formatBackendApiError({
          status: response.status,
          code: nonJsonCode,
          isJson: false
        })
      };
    }

    const payload = (await response.json()) as Record<string, unknown>;
    if (!response.ok) {
      const errCode = typeof payload.error === 'string' ? payload.error : `HTTP_${response.status}`;
      const rawMessage =
        typeof payload.message === 'string'
          ? payload.message
          : typeof payload.error === 'string'
          ? payload.error
          : undefined;
      return {
        ok: false,
        status: response.status,
        code: errCode,
        message: formatBackendApiError({
          status: response.status,
          code: errCode,
          serverMessage: rawMessage,
          isJson: true
        })
      };
    }

    return {
      ok: true,
      status: response.status,
      data: payload as T
    };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 0,
      code: 'NETWORK_ERROR',
      message: formatBackendApiError({
        status: 0,
        code: 'NETWORK_ERROR',
        serverMessage: err instanceof Error ? err.message : undefined
      })
    };
  }
}

// Catalog & Public Configuration
export async function apiFetchPublicCatalog() {
  return Promise.all([
    apiRequest<{ exams: Exam[] }>('/api/exams'),
    apiRequest<{ packages: SubscriptionPackage[] }>('/api/packages'),
    apiRequest<{ examDateConfig: ExamDateConfig }>('/api/exam-config'),
    apiRequest<{ paymentSettings: PaymentSettings; supportSettings: SupportContactSettings }>('/api/payment-settings'),
    apiRequest<{ subjects: Subject[] }>('/api/subjects'),
    apiRequest<{ leaderboard: PublicLeaderboardEntry[] }>('/api/leaderboard')
  ]);
}

export async function apiFetchLeaderboard(examId?: string) {
  const qs = examId && examId !== 'all' ? `?examId=${encodeURIComponent(examId)}` : '';
  return apiRequest<{ leaderboard: PublicLeaderboardEntry[] }>(`/api/leaderboard${qs}`);
}

export async function apiFetchSubjectQuestionCounts() {
  return apiRequest<{ counts: Record<string, number>; total: number }>('/api/subjects/counts');
}

export async function apiFetchExams() {
  return apiRequest<{ exams: Exam[] }>('/api/exams');
}

// Auth & Session
export async function apiCreateSession(
  userName?: string,
  deviceInfo?: string,
  isNewRegistration?: boolean
) {
  return apiRequest<{
    success: boolean;
    sessionId: string;
    session: StudentSession;
    activeSubscription: UserSubscription | null;
    complimentaryAccess?: ComplimentaryPackageAccess | null;
    freeTrial?: FreeTrialAccess | null;
    studentId?: string;
    profile?: StudentProfileRecord;
    trialModelTestStatus?: TrialModelTestStatus;
  }>('/api/auth/session', {
    method: 'POST',
    body: { userName, deviceInfo, isNewRegistration },
    requireAuth: true
  });
}

export async function apiCheckSessionStatus() {
  return apiRequest<{
    active: boolean;
    session: StudentSession | null;
    activeSubscription: UserSubscription | null;
    complimentaryAccess?: ComplimentaryPackageAccess | null;
    freeTrial?: FreeTrialAccess | null;
    studentId?: string;
    profile?: StudentProfileRecord;
    trialModelTestStatus?: TrialModelTestStatus;
  }>('/api/auth/session/status', {
    method: 'GET',
    requireAuth: true
  });
}

export async function apiVerifyAdminAccess() {
  return apiRequest<{
    authorized: boolean;
    uid: string;
    email: string;
    emailVerified: boolean;
    signInProvider?: string;
    role: 'admin';
  }>('/api/admin/verify', {
    method: 'GET',
    requireAuth: true
  });
}

export async function apiLogoutSession(overrideAuth?: { token: string; sessionId: string }) {
  if (overrideAuth) {
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${overrideAuth.token}`,
          'X-Session-Id': overrideAuth.sessionId
        }
      });
      return { ok: response.ok, status: response.status };
    } catch {
      return { ok: false, status: 0 };
    }
  }
  return apiRequest<{ success: boolean }>('/api/auth/logout', {
    method: 'POST',
    requireAuth: true
  });
}

// Questions & Practice (Sanitized for Students; Full Keys for Owner Admin)
export async function apiFetchSanitizedQuestions(params?: {
  subjectId?: string;
  examId?: string;
  search?: string;
  limit?: number;
  offset?: number;
}) {
  const search = new URLSearchParams();
  if (params?.subjectId) search.set('subjectId', params.subjectId);
  if (params?.examId) search.set('examId', params.examId);
  if (params?.search) search.set('search', params.search);
  if (params?.limit !== undefined) search.set('limit', String(params.limit));
  if (params?.offset !== undefined) search.set('offset', String(params.offset));
  const qs = search.toString() ? `?${search.toString()}` : '';
  return apiRequest<{
    questions: Question[];
    total?: number;
    limit?: number | null;
    offset?: number;
    hasMore?: boolean;
  }>(`/api/questions${qs}`, { requireAuth: true });
}

export async function apiCheckPracticeAnswer(questionId: string, selectedOption: number) {
  return apiRequest<{
    success: boolean;
    questionId: string;
    subjectId?: string;
    isCorrect: boolean;
    correctOptionIndex: number;
    explanationBn: string;
    explanationEn: string;
    legalReference: string;
    subjectProgress?: SubjectPracticeProgressSummary;
  }>('/api/practice/check', {
    method: 'POST',
    body: { questionId, selectedOption },
    requireAuth: true
  });
}

export async function apiFetchPracticeProgress() {
  return apiRequest<{
    subjects: SubjectPracticeProgressSummary[];
    overall: OverallPracticeProgress;
  }>('/api/practice/progress', {
    method: 'GET',
    requireAuth: true
  });
}

export async function apiFetchPracticeQueue(subjectId: string, limit = 10000) {
  const qs = new URLSearchParams({
    subjectId,
    limit: String(limit)
  });
  return apiRequest<SubjectPracticeQueueResponse>(`/api/practice/queue?${qs.toString()}`, {
    method: 'GET',
    requireAuth: true
  });
}

export async function apiRestartPracticeCycle(subjectId: string) {
  return apiRequest<SubjectPracticeQueueResponse & { success: boolean }>('/api/practice/restart', {
    method: 'POST',
    body: { subjectId },
    requireAuth: true
  });
}

// Private Per-Student Favourite / Wishlist Questions
export async function apiFetchFavourites(subjectId?: string) {
  const qs = subjectId && subjectId !== 'all' ? `?subjectId=${encodeURIComponent(subjectId)}` : '';
  return apiRequest<{
    favourites: FavouriteQuestionItem[];
    total: number;
  }>(`/api/favourites${qs}`, {
    method: 'GET',
    requireAuth: true
  });
}

export async function apiAddFavourite(questionId: string) {
  return apiRequest<{
    success: boolean;
    questionId: string;
    subjectId: string;
    bankType?: 'general' | 'previous_year' | 'snapshot';
    examYear?: number;
    favouritedAt: string;
  }>('/api/favourites', {
    method: 'POST',
    body: { questionId },
    requireAuth: true
  });
}

export async function apiRemoveFavourite(questionId: string) {
  return apiRequest<{
    success: boolean;
    questionId: string;
    removed: boolean;
  }>(`/api/favourites/${encodeURIComponent(questionId)}`, {
    method: 'DELETE',
    requireAuth: true
  });
}

// Exam Flow (Server Authoritative)
export async function apiStartExam(examId: string, studentName?: string) {
  return apiRequest<{
    success: boolean;
    resumed?: boolean;
    attempt: ExamAttempt;
    exam: Exam;
    questions: Question[];
    durationMinutes: number;
    deadlineTime: string;
  }>('/api/exams/start', {
    method: 'POST',
    body: { examId, studentName },
    requireAuth: true
  });
}

export async function apiSaveExamAnswer(params: {
  attemptId: string;
  answers: Record<string, number>;
  flaggedQuestionIds: string[];
  currentQuestionIndex: number;
}) {
  return apiRequest<{ success: boolean }>('/api/exams/save-answer', {
    method: 'POST',
    body: params,
    requireAuth: true
  });
}

export async function apiSubmitExam(attemptId: string, answers: Record<string, number>, isAutoTimeout = false) {
  return apiRequest<{
    success: boolean;
    result: ExamResult;
    leaderboardEntry: LeaderboardEntry;
  }>('/api/exams/submit', {
    method: 'POST',
    body: { attemptId, answers, isAutoTimeout },
    requireAuth: true
  });
}

export async function apiFetchExamResults(userId?: string) {
  const path = userId ? `/api/exams/results/${encodeURIComponent(userId)}` : '/api/exams/results';
  return apiRequest<{ results: ExamResult[] }>(path, { requireAuth: true });
}

// Payments & Subscriptions (Server Pricing + Duplicate TrxID Protection)
export async function apiValidatePackageCoupon(packageId: string, couponCode?: string) {
  return apiRequest<{
    success: boolean;
    packageId: string;
    pricing: EffectivePackagePricing;
  }>('/api/packages/validate-coupon', {
    method: 'POST',
    body: { packageId, couponCode }
  });
}

export async function apiCreatePaymentRequest(params: {
  method: 'bKash' | 'Nagad' | 'Rocket';
  studentPhone?: string;
  senderNumber: string;
  transactionId: string;
  packageId: string;
  studentName?: string;
  couponCode?: string;
}) {
  return apiRequest<{
    success: boolean;
    message: string;
    paymentRequest: PaymentRequest;
  }>('/api/payments/create', {
    method: 'POST',
    body: params,
    requireAuth: true
  });
}

export async function apiFetchPaymentRequests() {
  return apiRequest<{ paymentRequests: PaymentRequest[] }>('/api/payments', { requireAuth: true });
}

export async function apiApprovePaymentRequest(id: string, verifierName?: string) {
  return apiRequest<{
    success: boolean;
    recovered?: boolean;
    message?: string;
    paymentRequest: PaymentRequest;
    subscription: UserSubscription;
  }>(`/api/admin/payments/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    body: { verifierName },
    requireAuth: true
  });
}

export async function apiRejectPaymentRequest(id: string, reason: string, verifierName?: string) {
  return apiRequest<{
    success: boolean;
    recovered?: boolean;
    message?: string;
    paymentRequest: PaymentRequest;
  }>(`/api/admin/payments/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    body: { reason, verifierName },
    requireAuth: true
  });
}

// Admin Endpoints (Verified Owner Admin Only)
export async function apiFetchAdminQuestions(params?: {
  subjectId?: string;
  topicId?: string;
  difficulty?: 'easy' | 'medium' | 'hard';
  status?: 'draft' | 'reviewed' | 'published';
  search?: string;
  limit?: number;
  offset?: number;
}) {
  const searchParams = new URLSearchParams();
  if (params?.subjectId && params.subjectId !== 'all') searchParams.set('subjectId', params.subjectId);
  if (params?.topicId) searchParams.set('topicId', params.topicId);
  if (params?.difficulty) searchParams.set('difficulty', params.difficulty);
  if (params?.status) searchParams.set('status', params.status);
  if (params?.search) searchParams.set('search', params.search);
  if (params?.limit !== undefined) searchParams.set('limit', String(params.limit));
  if (params?.offset !== undefined) searchParams.set('offset', String(params.offset));
  const qs = searchParams.toString() ? `?${searchParams.toString()}` : '';
  return apiRequest<{
    questions: Question[];
    total?: number;
    limit?: number;
    offset?: number;
    hasMore?: boolean;
    source?: 'd1' | 'firestore';
  }>(`/api/admin/questions${qs}`, { requireAuth: true });
}

export async function apiAdminSyncQuestionCache() {
  return apiRequest<{
    success: boolean;
    versionToken: string;
    questionCount: number;
    keyCount: number;
    examsCount: number;
  }>('/api/admin/questions/sync-cache', {
    method: 'POST',
    requireAuth: true
  });
}

export async function apiAdminSaveQuestion(q: Question) {
  return apiRequest<{ success: boolean; question: Question }>('/api/admin/questions', {
    method: 'POST',
    body: q,
    requireAuth: true
  });
}

export async function apiAdminDeleteQuestion(id: string) {
  return apiRequest<{ success: boolean }>(`/api/admin/questions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    requireAuth: true
  });
}

export async function apiAdminSaveExam(exam: Exam) {
  return apiRequest<{ success: boolean; exam: Exam }>('/api/admin/exams/save', {
    method: 'POST',
    body: exam,
    requireAuth: true
  });
}

export async function apiAdminSoftDeleteExam(examId: string) {
  return apiRequest<{
    success: boolean;
    examId: string;
    isDeleted: boolean;
    deletedAt: string;
    exam?: Exam;
  }>(`/api/admin/exams/${encodeURIComponent(examId)}/delete`, {
    method: 'POST',
    requireAuth: true
  });
}

export async function apiAdminFetchSubscriptions() {
  return apiRequest<{ subscriptions: UserSubscription[] }>('/api/admin/subscriptions', { requireAuth: true });
}

export async function apiAdminUpdateUser(params: {
  userId: string;
  subscriptionId?: string;
  name: string;
  email?: string;
  phone: string;
  role: UserRole;
  subscriptionStatus: 'free' | 'pro' | 'expired';
  packageId?: string;
  packageNameBn?: string;
  packageNameEn?: string;
  expiresAt?: string;
  isSessionRevoked?: boolean;
}) {
  return apiRequest<{
    success: boolean;
    user: UserProfile;
    subscription?: UserSubscription | null;
    updatedSubscriptions?: UserSubscription[];
  }>('/api/admin/users/update', {
    method: 'POST',
    body: params,
    requireAuth: true
  });
}

export async function apiAdminFetchPackages() {
  return apiRequest<{
    packages: SubscriptionPackage[];
    examDateConfig?: ExamDateConfig;
  }>('/api/admin/packages', { requireAuth: true });
}

export async function apiAdminUpdatePackage(pkg: Partial<SubscriptionPackage> & { id: string }) {
  return apiRequest<{ success: boolean; package: SubscriptionPackage }>('/api/admin/packages/update', {
    method: 'POST',
    body: pkg,
    requireAuth: true
  });
}

export async function apiAdminUpdatePackageDetails(
  id: string,
  pkg: Partial<SubscriptionPackage>
) {
  return apiRequest<{ success: boolean; package: SubscriptionPackage }>(
    `/api/admin/packages/${encodeURIComponent(id)}/details`,
    {
      method: 'POST',
      body: pkg,
      requireAuth: true
    }
  );
}

export async function apiAdminSavePackageDiscount(
  id: string,
  payload: Partial<PackageDiscountConfig> & { clear?: boolean }
) {
  return apiRequest<{
    success: boolean;
    package: SubscriptionPackage;
    pricingPreview: EffectivePackagePricing;
  }>(`/api/admin/packages/${encodeURIComponent(id)}/discount`, {
    method: 'POST',
    body: payload,
    requireAuth: true
  });
}

export async function apiAdminUpdateExamConfig(config: Partial<ExamDateConfig>) {
  return apiRequest<{ success: boolean; examDateConfig: ExamDateConfig; affectedSubscribers: number }>(
    '/api/admin/exam-config',
    {
      method: 'POST',
      body: config,
      requireAuth: true
    }
  );
}

export async function apiAdminUpdatePaymentSettings(settings: Partial<PaymentSettings>) {
  return apiRequest<{
    success: boolean;
    paymentSettings: PaymentSettings;
    supportSettings: SupportContactSettings;
  }>('/api/admin/payment-settings', {
    method: 'POST',
    body: settings,
    requireAuth: true
  });
}

export async function apiAdminUpdateSupportSettings(settings: Partial<SupportContactSettings>) {
  return apiRequest<{ success: boolean; supportSettings: SupportContactSettings }>('/api/admin/support-settings', {
    method: 'POST',
    body: settings,
    requireAuth: true
  });
}

export interface AdminDashboardStatsResponse {
  totalStudents: number;
  activeSubscribers: number;
  pendingPayments: number;
  approvedPayments: number;
  rejectedPayments: number;
  expiredSubscriptions: number;
  totalVerifiedRevenue: number;
  totalExamsCompleted: number;
}

export async function apiAdminFetchDashboardStats() {
  return apiRequest<AdminDashboardStatsResponse>('/api/admin/dashboard-stats', {
    requireAuth: true
  });
}

export async function apiAdminFetchExamResults() {
  return apiRequest<{ results: ExamResult[] }>('/api/admin/exam-results', {
    requireAuth: true
  });
}

export async function apiAdminFetchAuditLogs() {
  return apiRequest<{ auditLogs: AuditLog[] }>('/api/admin/audit-logs', {
    requireAuth: true
  });
}

// ---------------------------------------------------------
// PREVIOUS YEAR QUESTION BANK API (2012 Onward, 7 Subjects)
// Strictly Isolated Owner-Admin Endpoints
// ---------------------------------------------------------
export interface PreviousYearBankQueryResponse {
  questions: PreviousYearQuestion[];
  total: number;
  totalAll: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  subjectCounts: Record<string, number>;
  filteredSubjectCounts: Record<string, number>;
  yearCounts: Record<string, number>;
  yearsAvailable: number[];
  topics: string[];
  source: 'd1' | 'firestore';
}

export interface PreviousYearImportItemInput {
  examYear: number;
  subjectId: string;
  topicId?: string;
  questionBn: string;
  questionEn?: string;
  optionsBn: string[];
  optionsEn?: string[];
  correctOptionIndex: number;
  explanationBn?: string;
  explanationEn?: string;
  legalReference?: string;
  difficulty?: QuestionDifficulty;
}

export interface PreviousYearImportResponse {
  success: boolean;
  importedCount: number;
  duplicateCount: number;
  invalidCount: number;
  errors: Array<{ rowIndex: number; message: string }>;
  duplicates: Array<{ rowIndex: number; questionBn: string; reason: string }>;
  subjectCounts: Record<string, number>;
  yearCounts: Record<string, number>;
  totalAll: number;
}

export interface PreviousYearModelTestCreateInput {
  examSource?: PyqExamSource;
  titleBn: string;
  titleEn: string;
  descriptionBn?: string;
  descriptionEn?: string;
  examType?: 'full_mock' | 'subject_test' | 'practice_quiz' | 'custom_test';
  durationMinutes: number;
  negativeMarkRatio?: number;
  positiveMarkRatio?: number;
  passThresholdPercentage?: number;
  isPaid: boolean;
  isActive: boolean;
  scheduledDate?: string;
  selectionMode: 'manual' | 'filtered' | 'random';
  questionIds?: string[];
  years?: number[];
  subjectIds?: string[];
  topic?: string;
  difficulty?: QuestionDifficulty;
  search?: string;
  randomCount?: number;
}

export interface PreviousYearModelTestCreateResponse {
  success: boolean;
  exam: Exam;
  selectedCount: number;
  subjectBreakdown: Record<string, number>;
  yearBreakdown: Record<string, number>;
}

export async function apiAdminFetchPreviousYearQuestions(params?: {
  examSource?: PyqExamSource;
  years?: number[];
  subjectIds?: string[];
  topic?: string;
  difficulty?: QuestionDifficulty | 'all';
  search?: string;
  limit?: number;
  offset?: number;
}) {
  const sp = new URLSearchParams();
  if (params?.examSource && params.examSource !== 'all') sp.set('examSource', params.examSource);
  if (params?.years && params.years.length > 0) sp.set('years', params.years.join(','));
  if (params?.subjectIds && params.subjectIds.length > 0) {
    sp.set('subjectIds', params.subjectIds.join(','));
  }
  if (params?.topic) sp.set('topic', params.topic);
  if (params?.difficulty && params.difficulty !== 'all') sp.set('difficulty', params.difficulty);
  if (params?.search) sp.set('search', params.search);
  if (params?.limit !== undefined) sp.set('limit', String(params.limit));
  if (params?.offset !== undefined) sp.set('offset', String(params.offset));
  const qs = sp.toString() ? `?${sp.toString()}` : '';
  return apiRequest<PreviousYearBankQueryResponse>(`/api/admin/previous-year-bank${qs}`, {
    requireAuth: true
  });
}

export async function apiAdminSavePreviousYearQuestion(
  q: Partial<PreviousYearQuestion> & {
    examYear: number;
    subjectId: string;
    questionBn: string;
    optionsBn: string[];
    correctOptionIndex: number;
  }
) {
  return apiRequest<{
    success: boolean;
    question: PreviousYearQuestion;
    subjectCounts: Record<string, number>;
    yearCounts: Record<string, number>;
    totalAll: number;
  }>('/api/admin/previous-year-bank', {
    method: 'POST',
    body: q,
    requireAuth: true
  });
}

export async function apiAdminDeletePreviousYearQuestion(id: string) {
  return apiRequest<{
    success: boolean;
    deletedId: string;
    subjectCounts: Record<string, number>;
    yearCounts: Record<string, number>;
    totalAll: number;
  }>(`/api/admin/previous-year-bank/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    requireAuth: true
  });
}

export async function apiAdminImportPreviousYearQuestions(
  items: PreviousYearImportItemInput[],
  skipDuplicates = true
) {
  return apiRequest<PreviousYearImportResponse>('/api/admin/previous-year-bank/import', {
    method: 'POST',
    body: { items, skipDuplicates },
    requireAuth: true
  });
}

export async function apiAdminCreatePreviousYearModelTest(
  payload: PreviousYearModelTestCreateInput
) {
  return apiRequest<PreviousYearModelTestCreateResponse>('/api/admin/previous-year-bank/model-test', {
    method: 'POST',
    body: payload,
    requireAuth: true
  });
}

export async function apiAdminSyncPreviousYearBank() {
  return apiRequest<{
    success: boolean;
    questionCount: number;
    synced: boolean;
    subjectCounts: Record<string, number>;
    yearCounts: Record<string, number>;
    totalAll: number;
  }>('/api/admin/previous-year-bank/sync-cache', {
    method: 'POST',
    requireAuth: true
  });
}

// =========================================================================
// OWNER ADMIN COMPLIMENTARY PACKAGE ACCESS (STUDENT SEARCH & GRANTS)
// =========================================================================
export async function apiAdminSearchStudents(query = '', limit = 50) {
  const sp = new URLSearchParams();
  if (query.trim()) sp.set('q', query.trim());
  if (Number.isFinite(limit)) sp.set('limit', String(limit));
  const qs = sp.toString() ? `?${sp.toString()}` : '';
  return apiRequest<{ students: AdminStudentSearchItem[]; total: number; authDirectoryPartial?: boolean }>(
    `/api/admin/students/search${qs}`,
    { requireAuth: true }
  );
}

export async function apiAdminVerifyStudentEmail(userId: string) {
  return apiRequest<{
    success: boolean;
    emailVerified: true;
    uid: string;
    email: string;
    alreadyVerified: boolean;
  }>('/api/admin/students/verify-email', {
    method: 'POST',
    body: { userId },
    requireAuth: true
  });
}

export async function apiAdminFetchComplimentaryAccess(userId?: string) {
  const qs = userId?.trim() ? `?userId=${encodeURIComponent(userId.trim())}` : '';
  return apiRequest<{
    records: ComplimentaryPackageAccess[];
    auditLogs: ComplimentaryPackageAuditEntry[];
  }>(`/api/admin/complimentary-access${qs}`, { requireAuth: true });
}

export async function apiAdminGrantComplimentaryAccess(payload: {
  userId: string;
  packageId: ComplimentaryCanonicalPackageId;
  durationDays: number;
  mode?: 'grant' | 'replace';
  notes?: string;
}) {
  return apiRequest<{
    success: boolean;
    action: 'GRANT' | 'REPLACE';
    complimentaryAccess: ComplimentaryPackageAccess;
    auditEntry: ComplimentaryPackageAuditEntry;
    existingAccess?: ComplimentaryPackageAccess;
  }>('/api/admin/complimentary-access/grant', {
    method: 'POST',
    body: payload,
    requireAuth: true
  });
}

export async function apiAdminExtendComplimentaryAccess(payload: {
  userId: string;
  additionalDays: number;
  packageId?: ComplimentaryCanonicalPackageId;
  notes?: string;
}) {
  return apiRequest<{
    success: boolean;
    complimentaryAccess: ComplimentaryPackageAccess;
    auditEntry: ComplimentaryPackageAuditEntry;
  }>('/api/admin/complimentary-access/extend', {
    method: 'POST',
    body: payload,
    requireAuth: true
  });
}

export async function apiAdminRevokeComplimentaryAccess(payload: {
  userId: string;
  reason?: string;
}) {
  return apiRequest<{
    success: boolean;
    complimentaryAccess: ComplimentaryPackageAccess;
    auditEntry: ComplimentaryPackageAuditEntry;
  }>('/api/admin/complimentary-access/revoke', {
    method: 'POST',
    body: payload,
    requireAuth: true
  });
}

// =========================================================================
// FEATURE 1: STUDENT PREVIOUS YEAR QUESTION PRACTICE
// =========================================================================
export async function apiGetPyqPracticeMeta(examSource: PyqExamSource = 'all') {
  const query = examSource === 'all' ? '' : `?examSource=${encodeURIComponent(examSource)}`;
  return apiRequest<PreviousYearPracticeMeta>(`/api/previous-year-practice/meta${query}`, {
    requireAuth: true
  });
}

export async function apiGetPyqPracticeQuestions(params?: {
  examSource?: PyqExamSource;
  subjectId?: string;
  years?: number[] | 'all';
  difficulty?: QuestionDifficulty | 'all';
  limit?: number;
  offset?: number;
}) {
  const sp = new URLSearchParams();
  if (params?.examSource && params.examSource !== 'all') sp.set('examSource', params.examSource);
  if (params?.subjectId && params.subjectId !== 'all') sp.set('subjectId', params.subjectId);
  if (params?.years && params.years !== 'all' && params.years.length > 0) {
    sp.set('years', params.years.join(','));
  } else if (params?.years === 'all') {
    sp.set('years', 'all');
  }
  if (params?.difficulty && params.difficulty !== 'all') sp.set('difficulty', params.difficulty);
  if (params?.limit !== undefined) sp.set('limit', String(params.limit));
  if (params?.offset !== undefined) sp.set('offset', String(params.offset));
  const qs = sp.toString() ? `?${sp.toString()}` : '';
  return apiRequest<{
    questions: PreviousYearQuestion[];
    total: number;
    limit: number;
    offset: number;
    hasMore: boolean;
  }>(`/api/previous-year-practice/questions${qs}`, {
    requireAuth: true
  });
}

export async function apiSubmitPyqPracticeAttempt(payload: {
  examSource?: PyqExamSource;
  difficulty?: QuestionDifficulty | 'all';
  subjectId: string;
  years?: number[];
  answers: Record<string, number>;
  totalQuestionsPool?: number;
  startedAt?: string;
}) {
  return apiRequest<{ success: boolean; attempt: PreviousYearPracticeAttempt }>(
    '/api/previous-year-practice/attempts',
    {
      method: 'POST',
      body: payload,
      requireAuth: true
    }
  );
}

export async function apiGetPyqPracticeHistory(subjectId?: string) {
  const qs = subjectId && subjectId !== 'all' ? `?subjectId=${encodeURIComponent(subjectId)}` : '';
  return apiRequest<{ attempts: PreviousYearPracticeAttempt[] }>(
    `/api/previous-year-practice/history${qs}`,
    { requireAuth: true }
  );
}

export async function apiGetPyqPracticeAttemptDetail(attemptId: string) {
  return apiRequest<{ attempt: PreviousYearPracticeAttempt }>(
    `/api/previous-year-practice/history/${encodeURIComponent(attemptId)}`,
    { requireAuth: true }
  );
}

// =========================================================================
// FEATURE 2: ADMIN NOTICE & ANNOUNCEMENT MANAGEMENT + STUDENT FEED
// =========================================================================
export interface AdminNoticeInput {
  id?: string;
  titleBn: string;
  titleEn: string;
  messageBn: string;
  messageEn: string;
  category: NoticeCategory;
  audienceType: NoticeAudienceType;
  audiencePackageId?: string;
  status: NoticeStatus;
  scheduledAt?: string;
  isPinned?: boolean;
  sendPush?: boolean;
}

export interface AdminNoticesStats {
  total: number;
  published: number;
  scheduled: number;
  draft: number;
  unpublished: number;
  totalReads: number;
}

export async function apiAdminGetNotices() {
  return apiRequest<{ notices: AdminNotice[]; stats: AdminNoticesStats }>('/api/admin/notices', {
    requireAuth: true
  });
}

export async function apiAdminSaveNotice(payload: AdminNoticeInput) {
  return apiRequest<{
    success: boolean;
    notice: AdminNotice;
    pushSummary?: { attempted: number; sent: number; skippedReason?: string };
  }>('/api/admin/notices', {
    method: 'POST',
    body: payload,
    requireAuth: true
  });
}

export async function apiAdminPublishNotice(id: string) {
  return apiRequest<{
    success: boolean;
    notice: AdminNotice;
    pushSummary?: { attempted: number; sent: number; skippedReason?: string };
  }>(`/api/admin/notices/${encodeURIComponent(id)}/publish`, {
    method: 'POST',
    requireAuth: true
  });
}

export async function apiAdminUnpublishNotice(id: string) {
  return apiRequest<{ success: boolean; notice: AdminNotice }>(
    `/api/admin/notices/${encodeURIComponent(id)}/unpublish`,
    {
      method: 'POST',
      requireAuth: true
    }
  );
}

export async function apiAdminDeleteNotice(id: string) {
  return apiRequest<{ success: boolean; deletedId: string }>(
    `/api/admin/notices/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
      requireAuth: true
    }
  );
}

export async function apiGetStudentNotices() {
  return apiRequest<{ notices: AdminNotice[]; unreadCount: number }>('/api/notices', {
    requireAuth: true
  });
}

export async function apiMarkNoticeRead(noticeId: string) {
  return apiRequest<{ success: boolean; noticeId: string; alreadyRead?: boolean; readAt: string }>(
    `/api/notices/${encodeURIComponent(noticeId)}/read`,
    {
      method: 'POST',
      requireAuth: true
    }
  );
}

export async function apiRegisterNotificationToken(token: string, platform = 'web') {
  return apiRequest<{ success: boolean }>('/api/notifications/token', {
    method: 'POST',
    body: { token, platform },
    requireAuth: true
  });
}

// =========================================================================
// UNIFIED QUESTION BANK & UNIFIED MODEL TEST CREATOR API
// =========================================================================
export type UnifiedQuestionSourceFilter = 'all' | 'general' | 'previous_year';

export interface UnifiedQuestionItem extends Question {
  bankType: 'general' | 'previous_year';
  sourceType: 'general' | 'previous_year';
  examYear?: number;
}

export interface UnifiedQuestionBankQueryResponse {
  questions: UnifiedQuestionItem[];
  total: number;
  totalAll: number;
  generalTotal: number;
  previousYearTotal: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  subjectCounts: Record<string, number>;
  filteredSubjectCounts: Record<string, number>;
  yearCounts: Record<string, number>;
  yearsAvailable: number[];
  topics: string[];
  source: 'd1' | 'firestore';
}

export interface UnifiedModelTestCreateInput {
  titleBn: string;
  titleEn: string;
  descriptionBn?: string;
  descriptionEn?: string;
  examType?: 'full_mock' | 'subject_test' | 'practice_quiz' | 'custom_test';
  durationMinutes: number;
  negativeMarkRatio?: number;
  positiveMarkRatio?: number;
  passThresholdPercentage?: number;
  isPaid: boolean;
  isActive: boolean;
  scheduledDate?: string;
  questionSourceMode: 'general' | 'previous_year' | 'combined';
  selectionMode: 'manual' | 'filtered' | 'random';
  questionIds?: string[];
  years?: number[];
  subjectIds?: string[];
  topic?: string;
  difficulty?: QuestionDifficulty | 'all';
  status?: QuestionStatus | 'all';
  search?: string;
  randomCount?: number;
  generalCount?: number;
  pyqCount?: number;
}

export interface UnifiedModelTestCreateResponse {
  success: boolean;
  exam: Exam;
  selectedCount: number;
  subjectBreakdown: Record<string, number>;
  yearBreakdown: Record<string, number>;
  sourceBreakdown: {
    general: number;
    previous_year: number;
  };
}

export async function apiAdminFetchUnifiedQuestions(params?: {
  source?: UnifiedQuestionSourceFilter;
  years?: number[];
  subjectIds?: string[];
  topic?: string;
  difficulty?: QuestionDifficulty | 'all';
  status?: QuestionStatus | 'all';
  search?: string;
  limit?: number;
  offset?: number;
}) {
  const sp = new URLSearchParams();
  if (params?.source) sp.set('source', params.source);
  if (params?.years && params.years.length > 0) sp.set('years', params.years.join(','));
  if (params?.subjectIds && params.subjectIds.length > 0) {
    sp.set('subjectIds', params.subjectIds.join(','));
  }
  if (params?.topic) sp.set('topic', params.topic);
  if (params?.difficulty && params.difficulty !== 'all') sp.set('difficulty', params.difficulty);
  if (params?.status && params.status !== 'all') sp.set('status', params.status);
  if (params?.search) sp.set('search', params.search);
  if (params?.limit !== undefined) sp.set('limit', String(params.limit));
  if (params?.offset !== undefined) sp.set('offset', String(params.offset));
  const qs = sp.toString() ? `?${sp.toString()}` : '';
  return apiRequest<UnifiedQuestionBankQueryResponse>(`/api/admin/question-bank/unified${qs}`, {
    requireAuth: true
  });
}

export async function apiAdminSyncUnifiedQuestionBank() {
  return apiRequest<{
    success: boolean;
    generalCount: number;
    previousYearCount: number;
    totalCount: number;
    synced: boolean;
  }>('/api/admin/question-bank/unified/sync-cache', {
    method: 'POST',
    requireAuth: true
  });
}

export async function apiAdminCreateUnifiedModelTest(payload: UnifiedModelTestCreateInput) {
  return apiRequest<UnifiedModelTestCreateResponse>('/api/admin/model-tests/unified', {
    method: 'POST',
    body: payload,
    requireAuth: true
  });
}

// =========================================================================
// 7 CANONICAL SUBJECTS x 4 CATEGORIES, STUDY MATERIALS, DRAFTING & PROBLEM SOLUTION API
// =========================================================================
export interface SectionWithCounts extends ContentSection {
  chapterCount: number;
  topicCount: number;
  materialCount: number;
}

export interface SubjectCategorySummaryItem {
  subjectId: CanonicalSubjectId;
  code: string;
  nameBn: string;
  nameEn: string;
  categories: Record<ContentCategoryKey, number>;
}

export async function apiFetchSections() {
  return apiRequest<{
    sections: SectionWithCounts[];
    subjectsHierarchy?: SubjectCategorySummaryItem[];
    categoriesMeta?: Array<{
      id: ContentCategoryKey;
      order: string;
      labelBn: string;
      labelEn: string;
      templateFileName: string;
    }>;
  }>('/api/sections');
}

export async function apiFetchMaterials(params?: {
  sectionId?: ContentSectionId | 'all';
  subjectId?: CanonicalSubjectId | 'all';
  contentCategory?: ContentCategoryKey | 'all';
  chapterId?: string;
  topicId?: string;
  search?: string;
}) {
  const sp = new URLSearchParams();
  if (params?.sectionId && params.sectionId !== 'all') sp.set('sectionId', params.sectionId);
  if (params?.subjectId && params.subjectId !== 'all') sp.set('subjectId', params.subjectId);
  if (params?.contentCategory && params.contentCategory !== 'all') {
    sp.set('contentCategory', params.contentCategory);
  }
  if (params?.chapterId) sp.set('chapterId', params.chapterId);
  if (params?.topicId) sp.set('topicId', params.topicId);
  if (params?.search) sp.set('search', params.search);
  const qs = sp.toString() ? `?${sp.toString()}` : '';
  return apiRequest<{
    sections: ContentSection[];
    chapters: ContentChapter[];
    topics: ContentTopic[];
    materials: StudyMaterial[];
  }>(`/api/materials${qs}`, { requireAuth: true });
}

export async function apiFetchMaterialById(id: string) {
  return apiRequest<{ material: StudyMaterial }>(`/api/materials/${encodeURIComponent(id)}`, { requireAuth: true });
}

export async function apiFetchMyMaterialBookmarks() {
  return apiRequest<{
    bookmarks: MaterialBookmark[];
    progress: MaterialReadingProgress[];
  }>('/api/materials/bookmarks/my', { requireAuth: true });
}

export async function apiBookmarkMaterial(id: string, blockId?: string, note?: string) {
  return apiRequest<{ success: boolean; bookmark: MaterialBookmark }>(
    `/api/materials/${encodeURIComponent(id)}/bookmark`,
    {
      method: 'POST',
      body: { blockId, note },
      requireAuth: true
    }
  );
}

export async function apiRemoveMaterialBookmark(id: string) {
  return apiRequest<{ success: boolean; removed: boolean }>(
    `/api/materials/${encodeURIComponent(id)}/bookmark`,
    {
      method: 'DELETE',
      requireAuth: true
    }
  );
}

export async function apiSaveMaterialProgress(
  id: string,
  lastBlockId: string | undefined,
  progressPercentage: number,
  completed = false
) {
  return apiRequest<{ success: boolean; progress: MaterialReadingProgress }>(
    `/api/materials/${encodeURIComponent(id)}/progress`,
    {
      method: 'POST',
      body: { lastBlockId, progressPercentage, completed },
      requireAuth: true
    }
  );
}

export async function apiFetchDraftingItems(
  category?: DraftingCategory | 'all',
  search?: string,
  subjectId?: CanonicalSubjectId | 'all'
) {
  const sp = new URLSearchParams();
  if (category && category !== 'all') sp.set('category', category);
  if (subjectId && subjectId !== 'all') sp.set('subjectId', subjectId);
  if (search) sp.set('search', search);
  const qs = sp.toString() ? `?${sp.toString()}` : '';
  return apiRequest<{ items: DraftingItem[] }>(`/api/drafting${qs}`, { requireAuth: true });
}

export async function apiFetchProblemSolutions(
  relatedSubjectId?: string,
  search?: string,
  subjectId?: CanonicalSubjectId | 'all'
) {
  const sp = new URLSearchParams();
  if (relatedSubjectId && relatedSubjectId !== 'all') sp.set('relatedSubjectId', relatedSubjectId);
  if (subjectId && subjectId !== 'all') sp.set('subjectId', subjectId);
  if (search) sp.set('search', search);
  const qs = sp.toString() ? `?${sp.toString()}` : '';
  return apiRequest<{ items: ProblemSolutionItem[] }>(`/api/problem-solutions${qs}`, { requireAuth: true });
}

// Owner Admin: Chapters, Topics & Pure Text/CSV Study Materials
export async function apiAdminFetchChapters(sectionId?: ContentSectionId | 'all') {
  const qs = sectionId && sectionId !== 'all' ? `?sectionId=${encodeURIComponent(sectionId)}` : '';
  return apiRequest<{ chapters: ContentChapter[]; topics: ContentTopic[] }>(`/api/admin/chapters${qs}`, {
    requireAuth: true
  });
}

export async function apiAdminSaveChapter(payload: Partial<ContentChapter> & { sectionId: ContentSectionId; titleBn: string }) {
  return apiRequest<{ success: boolean; chapter: ContentChapter }>('/api/admin/chapters', {
    method: 'POST',
    body: payload,
    requireAuth: true
  });
}

export async function apiAdminDeleteChapter(id: string) {
  return apiRequest<{ success: boolean; deleted: boolean }>(`/api/admin/chapters/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    requireAuth: true
  });
}

export async function apiAdminSaveTopic(
  payload: Partial<ContentTopic> & { sectionId: ContentSectionId; chapterId: string; titleBn: string }
) {
  return apiRequest<{ success: boolean; topic: ContentTopic }>('/api/admin/topics', {
    method: 'POST',
    body: payload,
    requireAuth: true
  });
}

export async function apiAdminDeleteTopic(id: string) {
  return apiRequest<{ success: boolean; deleted: boolean }>(`/api/admin/topics/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    requireAuth: true
  });
}

export async function apiAdminFetchMaterials(params?: {
  sectionId?: ContentSectionId | 'all';
  subjectId?: CanonicalSubjectId | 'all';
  contentCategory?: ContentCategoryKey | 'all';
  includeDeleted?: boolean;
}) {
  const sp = new URLSearchParams();
  if (params?.sectionId && params.sectionId !== 'all') sp.set('sectionId', params.sectionId);
  if (params?.subjectId && params.subjectId !== 'all') sp.set('subjectId', params.subjectId);
  if (params?.contentCategory && params.contentCategory !== 'all') {
    sp.set('contentCategory', params.contentCategory);
  }
  if (params?.includeDeleted) sp.set('includeDeleted', '1');
  const qs = sp.toString() ? `?${sp.toString()}` : '';
  return apiRequest<{ materials: StudyMaterial[] }>(`/api/admin/materials${qs}`, {
    requireAuth: true
  });
}

export async function apiAdminSaveMaterial(
  payload: Partial<StudyMaterial> & { sectionId: ContentSectionId; titleBn: string; plainText: string }
) {
  return apiRequest<{ success: boolean; material: StudyMaterial }>('/api/admin/materials', {
    method: 'POST',
    body: payload,
    requireAuth: true
  });
}

export async function apiAdminApproveMaterial(id: string, published = true) {
  return apiRequest<{ success: boolean; material: StudyMaterial }>(
    `/api/admin/materials/${encodeURIComponent(id)}/approve`,
    {
      method: 'POST',
      body: { published },
      requireAuth: true
    }
  );
}

export async function apiAdminDeleteMaterial(id: string, permanent = false) {
  const qs = permanent ? '?permanent=true' : '';
  return apiRequest<{ success: boolean; deleted: boolean; softDeleted?: boolean }>(
    `/api/admin/materials/${encodeURIComponent(id)}${qs}`,
    {
      method: 'DELETE',
      requireAuth: true
    }
  );
}

// Owner Admin: Drafting & Problem Solutions CRUD
export async function apiAdminFetchDrafting(subjectId?: CanonicalSubjectId | 'all') {
  const qs = subjectId && subjectId !== 'all' ? `?subjectId=${encodeURIComponent(subjectId)}` : '';
  return apiRequest<{ items: DraftingItem[] }>(`/api/admin/drafting${qs}`, { requireAuth: true });
}

export async function apiAdminSaveDrafting(
  payload: Partial<DraftingItem> & { category: DraftingCategory; titleBn: string; templateTextBn: string }
) {
  return apiRequest<{ success: boolean; item: DraftingItem }>('/api/admin/drafting', {
    method: 'POST',
    body: payload,
    requireAuth: true
  });
}

export async function apiAdminDeleteDrafting(id: string, permanent = false) {
  const qs = permanent ? '?permanent=true' : '';
  return apiRequest<{ success: boolean; deleted: boolean; softDeleted?: boolean }>(
    `/api/admin/drafting/${encodeURIComponent(id)}${qs}`,
    {
      method: 'DELETE',
      requireAuth: true
    }
  );
}

export async function apiAdminFetchProblemSolutions(subjectId?: CanonicalSubjectId | 'all') {
  const qs = subjectId && subjectId !== 'all' ? `?subjectId=${encodeURIComponent(subjectId)}` : '';
  return apiRequest<{ items: ProblemSolutionItem[] }>(`/api/admin/problem-solutions${qs}`, {
    requireAuth: true
  });
}

export async function apiAdminSaveProblemSolution(
  payload: Partial<ProblemSolutionItem> & { titleBn: string; scenarioBn: string; modelAnswerBn: string }
) {
  return apiRequest<{ success: boolean; item: ProblemSolutionItem }>('/api/admin/problem-solutions', {
    method: 'POST',
    body: payload,
    requireAuth: true
  });
}

export async function apiAdminDeleteProblemSolution(id: string, permanent = false) {
  const qs = permanent ? '?permanent=true' : '';
  return apiRequest<{ success: boolean; deleted: boolean; softDeleted?: boolean }>(
    `/api/admin/problem-solutions/${encodeURIComponent(id)}${qs}`,
    {
      method: 'DELETE',
      requireAuth: true
    }
  );
}

// Owner Admin: Pure CSV Bulk Import & Export
export async function apiAdminGetCsvTemplate(targetType: CsvImportTargetType, sectionId: ContentSectionId) {
  const qs = new URLSearchParams({ targetType, sectionId }).toString();
  return apiRequest<{ template: CsvTemplateSpec }>(`/api/admin/csv/template?${qs}`, {
    requireAuth: true
  });
}

export async function apiAdminPreviewCsv(payload: {
  targetType: CsvImportTargetType;
  sectionId: ContentSectionId;
  csvText: string;
}) {
  return apiRequest<{ preview: CsvImportPreviewReport }>('/api/admin/csv/preview', {
    method: 'POST',
    body: payload,
    requireAuth: true
  });
}

export async function apiAdminImportCsv(payload: {
  targetType: CsvImportTargetType;
  sectionId: ContentSectionId;
  csvText: string;
  fileName?: string;
}) {
  return apiRequest<{
    success: boolean;
    log: CsvImportLog;
    preview: CsvImportPreviewReport;
  }>('/api/admin/csv/import', {
    method: 'POST',
    body: payload,
    requireAuth: true
  });
}

export async function apiAdminExportCsv(params: {
  targetType: CsvImportTargetType;
  subjectId?: CanonicalSubjectId | 'all';
  contentCategory?: ContentCategoryKey | 'all';
}) {
  const sp = new URLSearchParams({ targetType: params.targetType });
  if (params.subjectId && params.subjectId !== 'all') sp.set('subjectId', params.subjectId);
  if (params.contentCategory && params.contentCategory !== 'all') {
    sp.set('contentCategory', params.contentCategory);
  }
  return apiRequest<{
    success: boolean;
    fileName: string;
    totalRows: number;
    csvContent: string;
  }>(`/api/admin/csv/export?${sp.toString()}`, { requireAuth: true });
}

export async function apiAdminGetCsvLogs() {
  return apiRequest<{ logs: CsvImportLog[] }>('/api/admin/csv/logs', { requireAuth: true });
}

// =========================================================================
// WRITTEN PREPARATION MODE & STRICTLY READ-ONLY VIVA PREPARATION MODE API
// =========================================================================
export async function apiFetchWrittenQuestions(params?: {
  subjectId?: CanonicalSubjectId | 'all';
  contentCategory?: ContentCategoryKey | 'all';
  search?: string;
}) {
  const sp = new URLSearchParams();
  if (params?.subjectId && params.subjectId !== 'all') sp.set('subjectId', params.subjectId);
  if (params?.contentCategory && params.contentCategory !== 'all') {
    sp.set('contentCategory', params.contentCategory);
  }
  if (params?.search) sp.set('search', params.search);
  const qs = sp.toString() ? `?${sp.toString()}` : '';
  return apiRequest<{ items: WrittenQuestion[] }>(`/api/written/questions${qs}`, { requireAuth: true });
}

export async function apiFetchMyWrittenSubmissions() {
  return apiRequest<{ submissions: WrittenSubmission[] }>('/api/written/submissions/my', {
    requireAuth: true
  });
}

export async function apiSubmitWrittenAnswer(payload: {
  writtenQuestionId: string;
  answerText: string;
  status?: 'draft' | 'submitted';
}) {
  return apiRequest<{ success: boolean; submission: WrittenSubmission }>('/api/written/submissions', {
    method: 'POST',
    body: payload,
    requireAuth: true
  });
}

export async function apiAdminFetchWrittenQuestions(params?: {
  subjectId?: CanonicalSubjectId | 'all';
  contentCategory?: ContentCategoryKey | 'all';
  includeDeleted?: boolean;
}) {
  const sp = new URLSearchParams();
  if (params?.subjectId && params.subjectId !== 'all') sp.set('subjectId', params.subjectId);
  if (params?.contentCategory && params.contentCategory !== 'all') {
    sp.set('contentCategory', params.contentCategory);
  }
  if (params?.includeDeleted) sp.set('includeDeleted', '1');
  const qs = sp.toString() ? `?${sp.toString()}` : '';
  return apiRequest<{ items: WrittenQuestion[] }>(`/api/admin/written/questions${qs}`, {
    requireAuth: true
  });
}

export async function apiAdminSaveWrittenQuestion(
  payload: Partial<WrittenQuestion> & {
    subjectId: CanonicalSubjectId;
    contentCategory: ContentCategoryKey;
    titleBn: string;
    modelAnswerBn: string;
  }
) {
  return apiRequest<{ success: boolean; item: WrittenQuestion }>('/api/admin/written/questions', {
    method: 'POST',
    body: payload,
    requireAuth: true
  });
}

export async function apiAdminDeleteWrittenQuestion(id: string, permanent = false) {
  const qs = permanent ? '?permanent=true' : '';
  return apiRequest<{ success: boolean; deleted: boolean; softDeleted?: boolean }>(
    `/api/admin/written/questions/${encodeURIComponent(id)}${qs}`,
    { method: 'DELETE', requireAuth: true }
  );
}

export async function apiAdminFetchWrittenSubmissions(status?: 'all' | 'draft' | 'submitted' | 'reviewed') {
  const qs = status && status !== 'all' ? `?status=${encodeURIComponent(status)}` : '';
  return apiRequest<{ submissions: WrittenSubmission[] }>(`/api/admin/written/submissions${qs}`, {
    requireAuth: true
  });
}

export async function apiAdminReviewWrittenSubmission(
  id: string,
  payload: { awardedMarks?: number | null; adminFeedback?: string }
) {
  return apiRequest<{ success: boolean; submission: WrittenSubmission }>(
    `/api/admin/written/submissions/${encodeURIComponent(id)}/review`,
    {
      method: 'POST',
      body: payload,
      requireAuth: true
    }
  );
}

/** Strictly Read-Only Viva Q&A Bank (NO student recording or submission). */
export async function apiFetchVivaQuestions(params?: {
  subjectId?: CanonicalSubjectId | 'all';
  contentCategory?: ContentCategoryKey | 'all';
  topicId?: string;
  search?: string;
}) {
  const sp = new URLSearchParams();
  if (params?.subjectId && params.subjectId !== 'all') sp.set('subjectId', params.subjectId);
  if (params?.contentCategory && params.contentCategory !== 'all') {
    sp.set('contentCategory', params.contentCategory);
  }
  if (params?.topicId && params.topicId !== 'all') sp.set('topicId', params.topicId);
  if (params?.search) sp.set('search', params.search);
  const qs = sp.toString() ? `?${sp.toString()}` : '';
  return apiRequest<{ items: VivaQuestion[]; topics?: string[]; readOnly: true }>(`/api/viva/questions${qs}`, { requireAuth: true });
}

export async function apiFetchVivaFavourites(subjectId?: CanonicalSubjectId | 'all') {
  const qs = subjectId && subjectId !== 'all' ? `?subjectId=${encodeURIComponent(subjectId)}` : '';
  return apiRequest<{ favourites: VivaFavouriteRecord[]; readOnly: true }>(`/api/viva/favourites${qs}`, {
    requireAuth: true
  });
}

export async function apiAddVivaFavourite(vivaQuestionId: string) {
  return apiRequest<{ success: boolean; favourite: VivaFavouriteRecord; readOnly: true }>('/api/viva/favourites', {
    method: 'POST',
    body: { vivaQuestionId },
    requireAuth: true
  });
}

export async function apiRemoveVivaFavourite(vivaQuestionId: string) {
  return apiRequest<{ success: boolean; deleted: boolean; vivaQuestionId: string }>(
    `/api/viva/favourites/${encodeURIComponent(vivaQuestionId)}`,
    { method: 'DELETE', requireAuth: true }
  );
}

export async function apiAdminFetchVivaQuestions(params?: {
  subjectId?: CanonicalSubjectId | 'all';
  contentCategory?: ContentCategoryKey | 'all';
  includeDeleted?: boolean;
}) {
  const sp = new URLSearchParams();
  if (params?.subjectId && params.subjectId !== 'all') sp.set('subjectId', params.subjectId);
  if (params?.contentCategory && params.contentCategory !== 'all') {
    sp.set('contentCategory', params.contentCategory);
  }
  if (params?.includeDeleted) sp.set('includeDeleted', '1');
  const qs = sp.toString() ? `?${sp.toString()}` : '';
  return apiRequest<{ items: VivaQuestion[]; readOnly: true }>(`/api/admin/viva/questions${qs}`, {
    requireAuth: true
  });
}

export async function apiAdminSaveVivaQuestion(
  payload: Partial<VivaQuestion> & {
    subjectId: CanonicalSubjectId;
    contentCategory: ContentCategoryKey;
    questionBn: string;
    modelAnswerBn: string;
  }
) {
  return apiRequest<{ success: boolean; item: VivaQuestion }>('/api/admin/viva/questions', {
    method: 'POST',
    body: payload,
    requireAuth: true
  });
}

export async function apiAdminDeleteVivaQuestion(id: string, permanent = false) {
  const qs = permanent ? '?permanent=true' : '';
  return apiRequest<{ success: boolean; deleted: boolean; softDeleted?: boolean }>(
    `/api/admin/viva/questions/${encodeURIComponent(id)}${qs}`,
    { method: 'DELETE', requireAuth: true }
  );
}

// =========================================================================
// SOFT-DELETE TRASH, RESTORE, BULK PERMANENT DELETE & AUDIT LOGS
// =========================================================================
export interface TrashedContentSummaryItem {
  entityType: TrashEntityType;
  entityId: string;
  subjectId: CanonicalSubjectId;
  contentCategory: ContentCategoryKey;
  titleBn: string;
  titleEn: string;
  deletedAt: string;
  deletedBy: string;
}

export async function apiAdminFetchContentTrash(params?: {
  entityType?: TrashEntityType | 'all';
  subjectId?: CanonicalSubjectId | 'all';
}) {
  const sp = new URLSearchParams();
  if (params?.entityType && params.entityType !== 'all') sp.set('entityType', params.entityType);
  if (params?.subjectId && params.subjectId !== 'all') sp.set('subjectId', params.subjectId);
  const qs = sp.toString() ? `?${sp.toString()}` : '';
  return apiRequest<{ items: TrashedContentSummaryItem[]; auditLogs: ContentTrashAuditEntry[] }>(
    `/api/admin/content/trash${qs}`,
    { requireAuth: true }
  );
}

export async function apiAdminSoftDeleteContent(
  items: Array<{ entityType: TrashEntityType; entityId: string }>,
  reason?: string
) {
  return apiRequest<{ success: boolean; action: 'SOFT_DELETE'; processedCount: number }>(
    '/api/admin/content/trash/soft-delete',
    {
      method: 'POST',
      body: { items, reason },
      requireAuth: true
    }
  );
}

export async function apiAdminRestoreContent(
  items: Array<{ entityType: TrashEntityType; entityId: string }>,
  reason?: string
) {
  return apiRequest<{ success: boolean; action: 'RESTORE'; processedCount: number }>(
    '/api/admin/content/trash/restore',
    {
      method: 'POST',
      body: { items, reason },
      requireAuth: true
    }
  );
}

export async function apiAdminPermanentDeleteContent(
  items: Array<{ entityType: TrashEntityType; entityId: string }>,
  reason?: string
) {
  return apiRequest<{ success: boolean; action: 'PERMANENT_DELETE'; processedCount: number }>(
    '/api/admin/content/trash/permanent-delete',
    {
      method: 'POST',
      body: { items, reason },
      requireAuth: true
    }
  );
}

// =========================================================================
// STUDENT PROFILE, 72H TRIAL MODEL TESTS, ADMIN EXAMS & SYLLABUS PROGRESS
// =========================================================================

export async function apiFetchProfile() {
  return apiRequest<{ profile: StudentProfileAggregate }>('/api/profile', {
    method: 'GET',
    requireAuth: true
  });
}

export async function apiUpdateProfile(payload: {
  name?: string;
  phone?: string;
  photoUrl?: string;
}) {
  return apiRequest<{ success: boolean; profile: StudentProfileAggregate }>('/api/profile', {
    method: 'PATCH',
    body: payload,
    requireAuth: true
  });
}

export async function apiFetchFreeModelTestStatus() {
  return apiRequest<{ status: TrialModelTestStatus }>('/api/free-model-tests/status', {
    method: 'GET',
    requireAuth: true
  });
}

export async function apiAdminFetchExams() {
  return apiRequest<{ exams: AdminExamWithStats[] }>('/api/admin/exams', {
    method: 'GET',
    requireAuth: true
  });
}

export async function apiAdminFetchExamAttempts(examId: string) {
  return apiRequest<{ examId: string; attempts: AdminExamAttemptSummary[] }>(
    `/api/admin/exams/${encodeURIComponent(examId)}/attempts`,
    { method: 'GET', requireAuth: true }
  );
}

export async function apiAdminRestoreExam(examId: string) {
  return apiRequest<{ success: boolean; exam: Exam }>(
    `/api/admin/exams/${encodeURIComponent(examId)}/restore`,
    { method: 'POST', requireAuth: true }
  );
}

export async function apiAdminDeleteExam(examId: string, permanent = false) {
  const qs = permanent ? '?permanent=true&confirm=true' : '';
  return apiRequest<{ success: boolean; examId: string; permanent?: boolean; isDeleted?: boolean }>(
    `/api/admin/exams/${encodeURIComponent(examId)}${qs}`,
    { method: 'DELETE', requireAuth: true }
  );
}

export async function apiFetchSyllabusProgress() {
  return apiRequest<{ dashboard: SyllabusProgressDashboard }>('/api/syllabus/progress', {
    method: 'GET',
    requireAuth: true
  });
}

export async function apiToggleSyllabusCompletion(params: {
  entityType: SyllabusEntityType;
  entityId: string;
  completed: boolean;
}) {
  return apiRequest<{
    success: boolean;
    record: SyllabusCompletionRecord;
    dashboard: SyllabusProgressDashboard;
  }>('/api/syllabus/toggle', {
    method: 'POST',
    body: params,
    requireAuth: true
  });
}

export async function apiAdminFetchStudentSyllabusProgress(userId: string) {
  return apiRequest<{ userId: string; dashboard: SyllabusProgressDashboard }>(
    `/api/admin/syllabus/progress?userId=${encodeURIComponent(userId)}`,
    { method: 'GET', requireAuth: true }
  );
}



export async function apiFetchWrittenModelExams() {
  return apiRequest<{ exams: WrittenModelExam[] }>('/api/written-model-exams', { requireAuth: true });
}

export async function apiFetchWrittenModelExam(id: string) {
  return apiRequest<{ exam: WrittenModelExam; whatsappNumber: string }>(
    `/api/written-model-exams/${encodeURIComponent(id)}`,
    { requireAuth: true }
  );
}

export async function apiStartWrittenModelExam(id: string) {
  return apiRequest<{ attempt: WrittenModelExamAttempt; exam: WrittenModelExam; whatsappNumber: string }>(
    `/api/written-model-exams/${encodeURIComponent(id)}/start`,
    { method: 'POST', body: {}, requireAuth: true }
  );
}

export async function apiMarkWrittenModelExamWhatsAppOpened(attemptId: string) {
  return apiRequest<{ success: boolean; status: string }>(
    `/api/written-model-exams/attempts/${encodeURIComponent(attemptId)}/whatsapp-opened`,
    { method: 'POST', body: {}, requireAuth: true }
  );
}

export async function apiFetchMyWrittenModelExamResults() {
  return apiRequest<{ results: WrittenModelExamAttempt[] }>('/api/written-model-exams/my/results', {
    requireAuth: true
  });
}

export async function apiAdminFetchWrittenModelExams() {
  return apiRequest<{ exams: WrittenModelExam[] }>('/api/admin/written-model-exams', {
    requireAuth: true
  });
}

export async function apiAdminCreateWrittenModelExam(payload: {
  title: string;
  description: string;
  durationMinutes: number;
  status: 'draft' | 'live';
  startsAt?: string | null;
  endsAt?: string | null;
  questions: Array<{
    id: string;
    subjectId: CanonicalSubjectId;
    titleBn: string;
    promptBn: string;
    statutoryReference?: string;
    maxMarks: number;
  }>;
}) {
  return apiRequest<{ success: boolean; exam: WrittenModelExam }>('/api/admin/written-model-exams', {
    method: 'POST', body: payload, requireAuth: true
  });
}

export async function apiAdminSetWrittenModelExamStatus(id: string, status: 'draft' | 'live' | 'closed') {
  return apiRequest<{ success: boolean; status: string }>(
    `/api/admin/written-model-exams/${encodeURIComponent(id)}/status`,
    { method: 'POST', body: { status }, requireAuth: true }
  );
}

export async function apiAdminFetchWrittenModelExamAttempts(id: string) {
  return apiRequest<{ exam: WrittenModelExam; attempts: WrittenModelExamAttempt[] }>(
    `/api/admin/written-model-exams/${encodeURIComponent(id)}/attempts`,
    { requireAuth: true }
  );
}

export async function apiAdminMarkWrittenModelExamReceived(attemptId: string) {
  return apiRequest<{ success: boolean; status: string }>(
    `/api/admin/written-model-exams/attempts/${encodeURIComponent(attemptId)}/received`,
    { method: 'POST', body: {}, requireAuth: true }
  );
}

export async function apiAdminGradeWrittenModelExamAttempt(
  attemptId: string,
  payload: { grades: WrittenModelExamGrade[]; overallFeedback: string }
) {
  return apiRequest<{ success: boolean; totalAwarded: number; totalMarks: number; published: boolean }>(
    `/api/admin/written-model-exams/attempts/${encodeURIComponent(attemptId)}/grade`,
    { method: 'POST', body: payload, requireAuth: true }
  );
}

export async function apiAdminPublishWrittenModelExamResult(attemptId: string) {
  return apiRequest<{ success: boolean; publishedAt: string }>(
    `/api/admin/written-model-exams/attempts/${encodeURIComponent(attemptId)}/publish`,
    { method: 'POST', body: {}, requireAuth: true }
  );
}
