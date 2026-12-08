import { auth } from './firebase';
import { formatBackendApiError } from './securityHelpers';
import { buildOfflineActionMessage, isBrowserOffline } from './pwaHelpers';
import type {
  AdminNotice,
  AuditLog,
  EffectivePackagePricing,
  Exam,
  ExamAttempt,
  ExamDateConfig,
  ExamResult,
  FavouriteQuestionItem,
  LeaderboardEntry,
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
  PublicLeaderboardEntry,
  Question,
  QuestionDifficulty,
  QuestionStatus,
  StudentSession,
  Subject,
  SubjectPracticeProgressSummary,
  SubjectPracticeQueueResponse,
  SubscriptionPackage,
  SupportContactSettings,
  UserProfile,
  UserRole,
  UserSubscription
} from '../types';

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
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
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
export async function apiCreateSession(userName?: string, deviceInfo?: string) {
  return apiRequest<{
    success: boolean;
    sessionId: string;
    session: StudentSession;
    activeSubscription: UserSubscription | null;
  }>('/api/auth/session', {
    method: 'POST',
    body: { userName, deviceInfo },
    requireAuth: true
  });
}

export async function apiCheckSessionStatus() {
  return apiRequest<{
    active: boolean;
    session: StudentSession | null;
    activeSubscription: UserSubscription | null;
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

export async function apiFetchPracticeQueue(subjectId: string, limit = 25) {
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
  years?: number[];
  subjectIds?: string[];
  topic?: string;
  difficulty?: QuestionDifficulty | 'all';
  search?: string;
  limit?: number;
  offset?: number;
}) {
  const sp = new URLSearchParams();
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
// FEATURE 1: STUDENT PREVIOUS YEAR QUESTION PRACTICE
// =========================================================================
export async function apiGetPyqPracticeMeta() {
  return apiRequest<PreviousYearPracticeMeta>('/api/previous-year-practice/meta', {
    requireAuth: true
  });
}

export async function apiGetPyqPracticeQuestions(params?: {
  subjectId?: string;
  years?: number[] | 'all';
  difficulty?: QuestionDifficulty | 'all';
  limit?: number;
  offset?: number;
}) {
  const sp = new URLSearchParams();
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


