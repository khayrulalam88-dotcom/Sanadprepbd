import React, { createContext, useContext, useState, useEffect, useRef, ReactNode, useCallback, useMemo } from 'react';
import { 
  Language, 
  AppScreen,
  UserProfile, 
  UserRole, 
  Subject, 
  Question, 
  Exam, 
  ExamAttempt, 
  ExamResult, 
  FavouriteQuestionItem,
  ComplimentaryPackageAccess,
  OverallPracticeProgress,
  PaymentRequest, 
  AuditLog,
  PaymentSettings,
  SupportContactSettings,
  SubscriptionPackage,
  ExamDateConfig,
  UserSubscription,
  StudentSession,
  SubjectPracticeProgress,
  SubjectPracticeProgressSummary,
  AnsweredQuestionRecord,
  PublicLeaderboardEntry,
  AdminNotice,
  PackageDiscountConfig,
  EffectivePackagePricing,
  ThemeMode,
  ResolvedTheme,
  StudentProfileAggregate,
  TrialModelTestStatus,
  SyllabusProgressDashboard,
  SyllabusEntityType
} from '../types';
import { toPublicLeaderboardEntry } from '../utils/leaderboardProjection';
import {
  sortAndFilterPublicPackages,
  sortPackagesByDisplayOrder
} from '../utils/packagePricing';
import {
  evaluatePackageAccess,
  getPackageAccessDenialMessage,
  getSubjectAccessDenialMessage,
  hasExamLaunchAccess,
  hasPackageCapability,
  isSubjectAccessible,
  type PackageAccessProfile,
  type PackageCapabilityKey
} from '../utils/packageAccess';
import { INITIAL_SUBJECTS } from '../data/mockData';
import { mergeSubjectQuestionPage } from '../lib/practiceQuestionHelpers';
import { clearPersistedPracticePages } from '../lib/questionPagination';
import { buildOfflineActionMessage, isBrowserOffline } from '../lib/pwaHelpers';
import { MODEL_TESTS_30 } from '../data/initialExams';
import {
  NavigationHistoryController,
  resolveScreenFromPath
} from '../lib/navigationHistory';
import {
  applyMarkNoticeRead,
  countUnreadNotices
} from '../lib/noticeHelpers';
import { INITIAL_PACKAGES, INITIAL_EXAM_DATE_CONFIG } from '../data/initialPackages';
import { generate30ModelTests } from '../utils/modelTestGenerator';
import {
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  reload,
  signOut,
  onAuthStateChanged
} from 'firebase/auth';
import {
  isFirebaseConnected,
  getFirebaseProjectDetails,
  auth,
  adminGoogleProvider,
  resolveFrontendOwnerAdminUid,
  isVerifiedOwnerAccount,
  type OwnerAuthUserSnapshot
} from '../lib/firebase';
import {
  fetchExamsFromFirestore,
  fetchPaymentRequestsFromFirestore,
  fetchSubscriptionsFromFirestore,
  fetchExamResultsFromFirestore,
  fetchUserProfileStatusFromFirestore,
  saveUserProfileToFirestore,
  updateUserRoleOrSubscriptionInFirestore
} from '../lib/firestoreService';
import { ensureUserProfileInitialized } from '../lib/profileHelpers';
import {
  isGoogleSignInProvider,
  resolveUnauthorizedAdminLoginSessionAction
} from '../lib/adminAuthHelpers';
import { ExamAnswerBatcher } from '../lib/examAnswerBatcher';
import {
  setApiSessionId,
  apiFetchPublicCatalog,
  apiFetchSubjectQuestionCounts,
  apiFetchExams,
  apiFetchLeaderboard,
  apiCreateSession,
  apiCheckSessionStatus,
  apiVerifyAdminAccess,
  apiLogoutSession,
  apiFetchSanitizedQuestions,
  apiFetchAdminQuestions,
  apiAdminSyncQuestionCache,
  apiCheckPracticeAnswer,
  apiFetchPracticeProgress,
  apiRestartPracticeCycle,
  apiFetchFavourites,
  apiAddFavourite,
  apiRemoveFavourite,
  apiStartExam,
  apiSaveExamAnswer,
  apiSubmitExam,
  apiFetchExamResults,
  apiCreatePaymentRequest,
  apiFetchPaymentRequests,
  apiApprovePaymentRequest,
  apiRejectPaymentRequest,
  apiAdminSaveQuestion,
  apiAdminDeleteQuestion,
  apiAdminSaveExam,

  apiAdminFetchExams,
  apiAdminSoftDeleteExam,
  apiAdminFetchSubscriptions,
  apiAdminFetchDashboardStats,
  apiAdminFetchExamResults,
  apiAdminFetchAuditLogs,
  apiAdminUpdateUser,
  apiAdminFetchPackages,
  apiAdminUpdatePackage,
  apiAdminUpdatePackageDetails,
  apiAdminSavePackageDiscount,
  apiAdminUpdateExamConfig,
  apiAdminUpdatePaymentSettings,
  apiAdminUpdateSupportSettings,
  apiGetStudentNotices,
  apiMarkNoticeRead,
  apiFetchProfile,
  apiUpdateProfile,
  apiFetchFreeModelTestStatus,
  apiFetchSyllabusProgress,
  apiToggleSyllabusCompletion,
  type AdminDashboardStatsResponse
} from '../lib/api';
import {
  submitPaymentViaAuthoritativeBackend,
  executeAuthoritativeAdminApi,
  formatBackendApiError
} from '../lib/securityHelpers';
import {
  resolveAdminQuestionBankFetchOutcome,
  type AdminQuestionBankLoadState
} from '../lib/adminQuestionHelpers';

export type { AppScreen };

interface AppContextType {
  language: Language;
  toggleLanguage: () => void;
  t: (bn: string, en: string) => string;
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  setThemeMode: (mode: ThemeMode) => void;
  toggleThemeMode: () => void;
  currentUser: UserProfile;
  switchRole: (role: UserRole) => void;
  updateUserProfile: (data: Partial<UserProfile>) => void;
  
  // Data
  subjects: Subject[];
  questions: Question[];
  subjectQuestionCounts: Record<string, number>;
  totalQuestionCount: number;
  loadMoreSubjectQuestions: (subjectId: string) => Promise<void>;
  getSubjectLoadState: (subjectId: string) => {
    loadedCount: number;
    total: number;
    hasMore: boolean;
    loading: boolean;
  };
  adminDashboardStats: AdminDashboardStatsResponse | null;
  adminQuestionsState: AdminQuestionBankLoadState;
  adminQuestionsPageData: {
    questions: Question[];
    total: number;
    limit: number;
    offset: number;
    hasMore: boolean;
    subjectId: string;
    search: string;
    source: 'd1' | 'firestore';
  };
  loadAdminQuestionsPage: (params?: {
    subjectId?: string;
    search?: string;
    limit?: number;
    offset?: number;
  }) => Promise<void>;
  ensureAdminQuestionPool: () => Promise<void>;
  reloadAdminQuestions: () => Promise<void>;
  syncEdgeQuestionCache: () => Promise<{
    success: boolean;
    questionCount?: number;
    keyCount?: number;
    examsCount?: number;
    message: string;
  }>;
  exams: Exam[];
  registerCreatedExam: (exam: Exam) => void;
  examResults: ExamResult[];
  adminExamResults: ExamResult[];
  paymentRequests: PaymentRequest[];
  paymentSettings: PaymentSettings;
  updatePaymentSettings: (settings: Partial<PaymentSettings>) => Promise<{ success: boolean; error?: string }>;
  supportSettings: SupportContactSettings;
  updateSupportSettings: (settings: Partial<SupportContactSettings>) => Promise<{ success: boolean; error?: string }>;
  isFirebaseActive: boolean;
  firebaseProjectDetails: ReturnType<typeof getFirebaseProjectDetails>;
  auditLogs: AuditLog[];
  
  // Subscription Packages & Exam Date Config
  packages: SubscriptionPackage[];
  adminPackages: SubscriptionPackage[];
  refreshAdminPackages: () => Promise<void>;
  updatePackage: (pkg: Partial<SubscriptionPackage> & { id: string }) => Promise<{ success: boolean; error?: string }>;
  updatePackageDetails: (
    id: string,
    pkg: Partial<SubscriptionPackage>
  ) => Promise<{ success: boolean; error?: string }>;
  updatePackageDiscount: (
    id: string,
    payload: Partial<PackageDiscountConfig> & { clear?: boolean }
  ) => Promise<{ success: boolean; pricingPreview?: EffectivePackagePricing; error?: string }>;
  examDateConfig: ExamDateConfig;
  updateExamDateConfig: (config: Partial<ExamDateConfig>) => Promise<{ success: boolean; error?: string }>;
  subscriptions: UserSubscription[];
  activeSubscription: UserSubscription | null;
  complimentaryAccess: ComplimentaryPackageAccess | null;
  profileAggregate: StudentProfileAggregate | null;
  refreshProfileAggregate: () => Promise<StudentProfileAggregate | null>;
  updateStudentProfile: (payload: { name?: string; phone?: string; photoUrl?: string }) => Promise<{ success: boolean; error?: string; profile?: StudentProfileAggregate }>;
  trialModelTestStatus: TrialModelTestStatus | null;
  refreshTrialModelTestStatus: () => Promise<TrialModelTestStatus | null>;
  syllabusProgress: SyllabusProgressDashboard | null;
  syllabusLoading: boolean;
  refreshSyllabusProgress: () => Promise<SyllabusProgressDashboard | null>;
  toggleSyllabusCompletion: (params: {
    entityType: SyllabusEntityType;
    entityId: string;
    completed: boolean;
  }) => Promise<{ success: boolean; error?: string; dashboard?: SyllabusProgressDashboard }>;
  calculateDaysRemaining: (expiresAt?: string) => number;
  adminUpdateUser: (params: {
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
  }) => Promise<{ success: boolean; message: string }>;
  
  // Single-Active-Session & Security
  currentSession: StudentSession | null;
  isSessionRevoked: boolean;
  sessionRevokedReason: string;
  simulateConcurrentLogin: () => void;
  recoverSession: () => Promise<boolean>;

  // Screen Navigation
  activeScreen: AppScreen;
  setActiveScreen: (
    screen: AppScreen | ((prev: AppScreen) => AppScreen),
    options?: { replaceHistory?: boolean }
  ) => void;
  studyMaterialCategory: 'dhara' | 'question_answer' | 'drafting' | 'problem_solution';
  setStudyMaterialCategory: (category: 'dhara' | 'question_answer' | 'drafting' | 'problem_solution') => void;
  syncModalHistory: (id: string, isOpen: boolean, onClose: () => void) => void;

  // Exams & Custom Model Test
  activeAttempt: ExamAttempt | null;
  refreshSessionSubscription: () => Promise<UserSubscription | null>;
  currentExamForAttempt: Exam | null;
  startExam: (examId: string) => Promise<{ success: boolean; reason?: string }>;
  createAndStartCustomExam: (config: {
    titleBn?: string;
    titleEn?: string;
    durationMinutes: number;
    questionIds: string[];
    negativeMarkRatio?: number;
  }) => Promise<{ success: boolean; examId?: string; reason?: string }>;
  showCustomTestModal: boolean;
  setShowCustomTestModal: (show: boolean) => void;
  saveActiveAnswer: (questionId: string, optionIndex: number) => void;
  clearActiveAnswer: (questionId: string) => void;
  toggleFlagQuestion: (questionId: string) => void;
  updateActiveAttemptQuestionIndex: (questionIndex: number) => void;
  submitExamAttempt: (isAutoTimeout?: boolean) => Promise<ExamResult | null>;
  examLaunchError: string | null;
  setExamLaunchError: (err: string | null) => void;
  
  // Results & Leaderboard
  activeResult: ExamResult | null;
  viewResult: (resultId: string) => void;
  leaderboardEntries: PublicLeaderboardEntry[];
  refreshLeaderboard: () => Promise<void>;
  isProSubscribed: boolean;
  packageAccess: PackageAccessProfile;
  hasCapability: (capability: PackageCapabilityKey) => boolean;
  isSubjectUnlocked: (subjectId?: string | null) => boolean;
  
  // Practice & Progress Tracking
  selectedSubjectForPractice: Subject | null;
  startSubjectPractice: (subjectId: string) => { success: boolean; reason?: string };
  selectedPyqPracticeSubjectId: string | null;
  startPreviousYearPractice: (subjectId?: string) => void;
  answeredQuestions: Record<string, AnsweredQuestionRecord>;
  practiceProgressSummary: Record<string, SubjectPracticeProgressSummary>;
  overallPracticeProgress: OverallPracticeProgress;
  refreshPracticeProgress: () => Promise<void>;
  restartPracticeCycle: (subjectId: string) => Promise<{ success: boolean; error?: string }>;
  recordQuestionAnswer: (
    questionId: string,
    subjectId: string,
    selectedOption: number,
    isCorrect: boolean,
    feedback?: {
      correctOptionIndex?: number;
      explanationBn?: string;
      explanationEn?: string;
      legalReference?: string;
    }
  ) => void;
  checkPracticeAnswer: (
    questionId: string,
    selectedOption: number,
    options?: { silent?: boolean }
  ) => Promise<{
    success: boolean;
    isCorrect?: boolean;
    correctOptionIndex?: number;
    explanationBn?: string;
    explanationEn?: string;
    legalReference?: string;
    subjectProgress?: SubjectPracticeProgressSummary;
    error?: string;
  }>;
  getSubjectProgress: (subjectId: string) => SubjectPracticeProgress;

  // Private Student Favourites / Wishlist
  favourites: FavouriteQuestionItem[];
  favouriteQuestionIds: Set<string>;
  favouritesLoading: boolean;
  refreshFavourites: (options?: { silent?: boolean }) => Promise<void>;
  toggleFavourite: (questionId: string, questionHint?: Question) => Promise<{ success: boolean; isFavourited?: boolean; error?: string }>;
  removeFavourite: (questionId: string) => Promise<{ success: boolean; error?: string }>;

  // Notices & Announcements
  notices: AdminNotice[];
  unreadNoticeCount: number;
  refreshNotices: () => Promise<void>;
  markNoticeRead: (noticeId: string) => Promise<void>;
  
  // Questions & Exams CRUD
  addQuestion: (q: Omit<Question, 'id' | 'createdAt' | 'updatedAt'>) => Promise<{ success: boolean; error?: string }>;
  updateQuestion: (q: Question) => Promise<{ success: boolean; error?: string }>;
  deleteQuestion: (id: string) => Promise<{ success: boolean; error?: string }>;
  addExam: (exam: Omit<Exam, 'id' | 'createdAt'>) => Promise<{ success: boolean; exam?: Exam; error?: string }>;
  updateExam: (exam: Exam) => Promise<{ success: boolean; error?: string }>;
  softDeleteExam: (examId: string) => Promise<{ success: boolean; error?: string }>;
  toggleExamStatus: (examId: string, isActive?: boolean, scheduledDate?: string, targetExam?: Exam) => Promise<{ success: boolean; error?: string }>;
  generateAndSync30ModelTests: () => Promise<{ success: boolean; count: number; message: string }>;
  
  // Payment Flow
  selectedPackageForPayment: SubscriptionPackage | null;
  setSelectedPackageForPayment: (pkg: SubscriptionPackage | null) => void;
  openSubscriptionModal: (packageId?: string) => void;
  createPaymentRequest: (req: { 
    method: 'bKash' | 'Nagad' | 'Rocket'; 
    studentPhone?: string;
    senderNumber: string; 
    transactionId: string; 
    amount?: number; 
    packageId: string;
    packageTitle?: string;
    couponCode?: string;
  }) => Promise<{ success: boolean; error?: string }>;
  approvePaymentRequest: (id: string) => Promise<{ success: boolean; recovered?: boolean; error?: string }>;
  rejectPaymentRequest: (id: string, reason: string) => Promise<{ success: boolean; recovered?: boolean; error?: string }>;
  
  // UI Modals & Auth
  isLoggedIn: boolean;
  isEmailVerified: boolean;
  isVerifiedAdmin: boolean;
  verifiedSignInProvider: string | null;
  isOwnerAuthenticated: boolean;
  loginAsAdminWithGoogle: () => Promise<{ success: boolean; unauthorized?: boolean; error?: string }>;
  loginWithEmail: (
    email: string,
    password: string,
    isSignUp?: boolean,
    candidateName?: string
  ) => Promise<{ success: boolean; needsEmailVerification?: boolean; verificationEmailError?: string; error?: string }>;
  resendVerificationEmail: () => Promise<{ success: boolean; error?: string }>;
  refreshVerificationStatus: () => Promise<{ verified: boolean; error?: string }>;
  sendPasswordReset: (email: string) => Promise<{ success: boolean; error?: string }>;
  getIdToken: () => Promise<string | null>;
  logoutUser: () => void;
  showLoginModal: boolean;
  setShowLoginModal: (show: boolean) => void;
  loginModalInitialMode: 'signin' | 'signup';
  showAuthGate: boolean;
  authGateMessage: string;
  openAuthGateModal: (message?: string) => void;
  closeAuthGateModal: () => void;
  openAuthModal: (mode?: 'signin' | 'signup') => void;
  showSearchModal: boolean;
  setShowSearchModal: (show: boolean) => void;
  showInfoModal: 'about' | 'syllabus' | 'rules' | 'books' | null;
  setShowInfoModal: (modal: 'about' | 'syllabus' | 'rules' | 'books' | null) => void;
  showPaymentModal: boolean;
  setShowPaymentModal: (show: boolean) => void;
  showFirebaseGuide: boolean;
  setShowFirebaseGuide: (show: boolean) => void;
  showTestRunner: boolean;
  setShowTestRunner: (show: boolean) => void;
  isSubmittingExam: boolean;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

// Storage Keys (public UI preferences & non-sensitive local caches only)
const LOCAL_STORAGE_KEY_ATTEMPT = 'barprep_bd_active_attempt';
const LOCAL_STORAGE_KEY_RESULTS = 'barprep_bd_exam_results';
const LOCAL_STORAGE_KEY_PAYMENT_SETTINGS = 'barprep_bd_payment_settings';
const LOCAL_STORAGE_KEY_SUPPORT_SETTINGS = 'barprep_bd_support_settings';
const LOCAL_STORAGE_KEY_PACKAGES = 'barprep_bd_subscription_packages';
const LOCAL_STORAGE_KEY_EXAM_CONFIG = 'barprep_bd_exam_date_config';
const LOCAL_STORAGE_KEY_EXAMS = 'sanadprep_bd_exams';
const LOCAL_STORAGE_KEY_ANSWERED_QUESTIONS = 'sanadprep_answered_questions';
const LOCAL_STORAGE_KEY_LEADERBOARD = 'sanadprep_bd_leaderboard';
const LOCAL_STORAGE_KEY_ACTIVE_SESSION = 'sanadprep_active_session';

function readStoredActiveSession(uid: string): string | null {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY_ACTIVE_SESSION);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { uid?: string; sessionId?: string };
    if (parsed && parsed.uid === uid && typeof parsed.sessionId === 'string' && parsed.sessionId.trim()) {
      return parsed.sessionId.trim();
    }
  } catch {
    // ignore malformed localStorage state
  }
  return null;
}

function writeStoredActiveSession(uid: string, sessionId: string): void {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY_ACTIVE_SESSION, JSON.stringify({ uid, sessionId }));
  } catch {
    // ignore storage quota failures
  }
}

function clearStoredActiveSession(): void {
  try {
    localStorage.removeItem(LOCAL_STORAGE_KEY_ACTIVE_SESSION);
  } catch {
    // ignore storage removal errors
  }
}

const createGuestUserProfile = (): UserProfile => ({
  uid: '',
  name: 'অতিথি শিক্ষার্থী (Guest)',
  email: '',
  phone: '',
  role: 'student',
  subscriptionStatus: 'free',
  createdAt: new Date().toISOString(),
});

const LOCAL_STORAGE_KEY_THEME = 'sanadprep_theme_mode';

function resolveThemeFromMode(mode: ThemeMode): ResolvedTheme {
  if (mode === 'dark') return 'dark';
  if (mode === 'light') return 'light';
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

export const AppProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [language, setLanguage] = useState<Language>('bn');
  const [themeMode, setThemeModeState] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_KEY_THEME);
      if (saved === 'light' || saved === 'dark' || saved === 'system') {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 'system';
  });
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveThemeFromMode(
      (() => {
        try {
          const saved = localStorage.getItem(LOCAL_STORAGE_KEY_THEME);
          if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
        } catch {}
        return 'system';
      })()
    )
  );
  const [currentUser, setCurrentUser] = useState<UserProfile>(createGuestUserProfile);

  const [subjects] = useState<Subject[]>(INITIAL_SUBJECTS);
  
  // Sanitized questions (hydrated cleanly from backend API or Owner Admin endpoint; never seeded from unbacked static stubs)
  const [questions, setQuestions] = useState<Question[]>([]);

  const [exams, setExams] = useState<Exam[]>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_KEY_EXAMS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (
          Array.isArray(parsed) &&
          parsed.length >= 1 &&
          parsed.every((e: unknown) => !!e && typeof e === 'object' && typeof (e as Exam).id === 'string' && Array.isArray((e as Exam).questionIds))
        ) {
          const filtered = (parsed as Exam[]).filter(e => !e.isDeleted);
          const test1 = filtered.find((e: Exam) => e.id === 'exam_model_test_01');
          if (test1 && test1.questionIds.length === 100) {
            return filtered.map((e: Exam) => ({
              ...e,
              isActive: e.isActive !== undefined ? e.isActive : !e.isPaid
            }));
          }
        }
      }
    } catch (e) {}
    return MODEL_TESTS_30;
  });

  // Results
  const [adminExamResults, setAdminExamResults] = useState<ExamResult[]>([]);
  const [examResults, setExamResults] = useState<ExamResult[]>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_KEY_RESULTS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {}
    return [];
  });

  // Top Performers Leaderboard (sanitized public merit entries only — no userId/internal IDs)
  const [leaderboardEntries, setLeaderboardEntries] = useState<PublicLeaderboardEntry[]>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_KEY_LEADERBOARD);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed
            .filter(
              (item: Record<string, unknown>) =>
                item &&
                typeof item === 'object' &&
                typeof item.studentName === 'string' &&
                !(typeof item.id === 'string' && /^lead_(farhana|mahmud|nusrat|rakib|tanvir|sadia|imran|shamima)_/.test(item.id))
            )
            .map((item: Record<string, unknown>, idx: number) => toPublicLeaderboardEntry(item, idx + 1));
        }
      }
    } catch (e) {}
    return [];
  });

  // Packages (Monthly Pass, Pro Mock Pass, Exam Pass, Long Course Pass)
  const [packages, setPackages] = useState<SubscriptionPackage[]>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_KEY_PACKAGES);
      if (saved) {
        const parsed: SubscriptionPackage[] = JSON.parse(saved);
        if (
          Array.isArray(parsed) &&
          parsed.some(p => p && p.id === 'pkg_monthly') &&
          parsed.length >= 3 &&
          parsed.every(p => p && typeof p.id === 'string' && Array.isArray(p.featuresBn) && Array.isArray(p.featuresEn))
        ) {
          return sortAndFilterPublicPackages(parsed);
        }
      }
    } catch (e) {}
    return sortAndFilterPublicPackages(INITIAL_PACKAGES);
  });

  const [adminPackages, setAdminPackages] = useState<SubscriptionPackage[]>(() =>
    sortPackagesByDisplayOrder(INITIAL_PACKAGES)
  );
  const [notices, setNotices] = useState<AdminNotice[]>([]);
  const noticesRef = useRef<AdminNotice[]>(notices);
  noticesRef.current = notices;
  const [unreadNoticeCount, setUnreadNoticeCount] = useState<number>(0);

  // Exam Date Config (Target Bar Council exam date & policy)
  const [examDateConfig, setExamDateConfig] = useState<ExamDateConfig>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_KEY_EXAM_CONFIG);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && typeof parsed.examPassPrice === 'number') {
          return {
            ...INITIAL_EXAM_DATE_CONFIG,
            ...parsed,
            targetExamDate: typeof parsed.targetExamDate === 'string' ? parsed.targetExamDate : ''
          };
        }
      }
    } catch (e) {}
    return INITIAL_EXAM_DATE_CONFIG;
  });

  // Subscriptions Ledger (Loaded strictly from Firestore for authenticated session)
  const [subscriptions, setSubscriptions] = useState<UserSubscription[]>([]);
  const [complimentaryAccess, setComplimentaryAccess] = useState<ComplimentaryPackageAccess | null>(null);
  const [profileAggregate, setProfileAggregate] = useState<StudentProfileAggregate | null>(null);
  const [trialModelTestStatus, setTrialModelTestStatus] = useState<TrialModelTestStatus | null>(null);
  const [syllabusProgress, setSyllabusProgress] = useState<SyllabusProgressDashboard | null>(null);
  const [syllabusLoading, setSyllabusLoading] = useState<boolean>(false);
  const [accessNowMs, setAccessNowMs] = useState<number>(() => Date.now());
  const [studyMaterialCategory, setStudyMaterialCategory] = useState<
    'dhara' | 'question_answer' | 'drafting' | 'problem_solution'
  >('dhara');

  // Payment Settings (Configurable bKash & Nagad numbers)
  const [paymentSettings, setPaymentSettings] = useState<PaymentSettings>(() => {
    const defaults: PaymentSettings = {
      bkashNumber: '01712607777',
      nagadNumber: '01712607777',
      packagePrice: 300,
      instructionsBn: 'বিকাশ বা নগদ সেন্ড মানি (Personal) করে ট্রানজেকশন আইডি দিন।',
      instructionsEn: 'Send Money to the bKash or Nagad Personal number above and submit your TrxID.',
      whatsappNumber: '+8801671819027',
      whatsappMessage: 'Hello Sanad Prep BD Support, I need help with my account or subscription.'
    };
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_KEY_PAYMENT_SETTINGS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return { ...defaults, ...parsed };
        }
      }
    } catch (e) {}
    return defaults;
  });

  // Support Contact Settings (Configurable WhatsApp Support)
  const [supportSettings, setSupportSettings] = useState<SupportContactSettings>(() => {
    const defaults: SupportContactSettings = {
      whatsappNumber: '+8801671819027',
      whatsappMessage: 'Hello Sanad Prep BD Support, I need help with my account or subscription.'
    };
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_KEY_SUPPORT_SETTINGS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return { ...defaults, ...parsed };
        }
      }
    } catch (e) {}
    return defaults;
  });

  // Payments Requests (Loaded strictly from Firestore for authenticated session)
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequest[]>([]);

  // Single-Active-Session State (Created only on verified Firebase login)
  const [currentSession, setCurrentSession] = useState<StudentSession | null>(null);

  const [isSessionRevoked, setIsSessionRevoked] = useState<boolean>(false);
  const [sessionRevokedReason, setSessionRevokedReason] = useState<string>('');

  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([
    {
      id: 'log_1',
      userId: 'admin_sys',
      userName: 'Sanad Prep BD System',
      action: 'SYSTEM_BOOT',
      details: 'Sanad Prep BD Production Subscription Engine initialized with 3 Packages (Pro, Long Course, Exam Pass).',
      timestamp: new Date().toISOString()
    }
  ]);

  const resolveInitialScreenFromPath = (): AppScreen => {
    if (typeof window === 'undefined') return 'landing';
    const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
    if (pathname === '/admin-login') return 'admin_login';
    if (pathname === '/admin') return 'admin';
    return resolveScreenFromPath(pathname);
  };

  const [activeScreen, setActiveScreenState] = useState<AppScreen>(resolveInitialScreenFromPath);
  const activeScreenRef = useRef<AppScreen>(activeScreen);
  activeScreenRef.current = activeScreen;

  const navControllerRef = useRef<NavigationHistoryController | null>(null);
  const pendingModalCloseTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  if (typeof window !== 'undefined' && !navControllerRef.current) {
    navControllerRef.current = new NavigationHistoryController({
      initialScreen: activeScreen,
      getCurrentPathname: () => window.location.pathname,
      history: {
        getState: () => window.history.state,
        pushState: (data, unused, url) => window.history.pushState(data, unused, url),
        replaceState: (data, unused, url) => window.history.replaceState(data, unused, url),
        back: () => window.history.back()
      },
      onApplyScreen: (screen) => {
        activeScreenRef.current = screen;
        setActiveScreenState(screen);
      }
    });
  }

  useEffect(() => {
    if (typeof window === 'undefined' || !navControllerRef.current) return;
    navControllerRef.current.init();
    const handlePopState = (event: PopStateEvent) => {
      navControllerRef.current?.handlePopState(event.state, window.location.pathname);
    };
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      pendingModalCloseTimersRef.current.forEach(timer => clearTimeout(timer));
      pendingModalCloseTimersRef.current.clear();
    };
  }, []);

  const setActiveScreen = useCallback(
    (
      screenOrUpdater: AppScreen | ((prev: AppScreen) => AppScreen),
      options?: { replaceHistory?: boolean }
    ) => {
      const nextScreen =
        typeof screenOrUpdater === 'function'
          ? screenOrUpdater(activeScreenRef.current)
          : screenOrUpdater;

      if (typeof window !== 'undefined' && navControllerRef.current) {
        if (pendingModalCloseTimersRef.current.size > 0) {
          pendingModalCloseTimersRef.current.forEach(timer => clearTimeout(timer));
          pendingModalCloseTimersRef.current.clear();
          navControllerRef.current.navigateToScreen(nextScreen, { replace: true });
        } else {
          navControllerRef.current.navigateToScreen(nextScreen, {
            replace: Boolean(options?.replaceHistory)
          });
        }
      }

      if (nextScreen !== activeScreenRef.current) {
        activeScreenRef.current = nextScreen;
        setActiveScreenState(nextScreen);
      }
    },
    []
  );

  const syncModalHistory = useCallback((id: string, isOpen: boolean, onClose: () => void) => {
    if (typeof window === 'undefined' || !navControllerRef.current) return;
    if (isOpen) {
      const existingTimer = pendingModalCloseTimersRef.current.get(id);
      if (existingTimer) {
        clearTimeout(existingTimer);
        pendingModalCloseTimersRef.current.delete(id);
      }
      navControllerRef.current.openModal(id, onClose);
      return;
    }

    const existingTimer = pendingModalCloseTimersRef.current.get(id);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }
    const timer = setTimeout(() => {
      pendingModalCloseTimersRef.current.delete(id);
      navControllerRef.current?.closeModalFromUI(id);
    }, 0);
    pendingModalCloseTimersRef.current.set(id, timer);
  }, []);

  const [showCustomTestModal, setShowCustomTestModal] = useState<boolean>(false);
  const [activeAttempt, setActiveAttempt] = useState<ExamAttempt | null>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_KEY_ATTEMPT);
      if (saved) {
        const parsed: ExamAttempt = JSON.parse(saved);
        if (parsed && typeof parsed === 'object' && parsed.status === 'in_progress') {
          const deadlineMs = Date.parse(parsed.deadlineTime);
          if (!Number.isFinite(deadlineMs) || deadlineMs <= Date.now()) {
            localStorage.removeItem(LOCAL_STORAGE_KEY_ATTEMPT);
            return null;
          }
          return parsed;
        }
      }
    } catch (e) {}
    return null;
  });

  useEffect(() => {
    const applyResolved = () => {
      const next = resolveThemeFromMode(themeMode);
      setResolvedTheme(next);
      if (typeof document !== 'undefined') {
        document.documentElement.classList.toggle('dark', next === 'dark');
        document.documentElement.style.colorScheme = next;
        const themeMeta = document.querySelector('meta[name="theme-color"]');
        if (themeMeta) {
          themeMeta.setAttribute('content', next === 'dark' ? '#020617' : '#102A43');
        }
      }
    };

    applyResolved();
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY_THEME, themeMode);
    } catch {
      // ignore storage failure
    }

    if (themeMode !== 'system' || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }

    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => applyResolved();
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handleChange);
      return () => mql.removeEventListener('change', handleChange);
    }
    return undefined;
  }, [themeMode]);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    setThemeModeState(mode);
  }, []);

  const toggleThemeMode = useCallback(() => {
    setThemeModeState(prev => (prev === 'light' ? 'dark' : prev === 'dark' ? 'system' : 'light'));
  }, []);

  const [activeResult, setActiveResult] = useState<ExamResult | null>(null);
  const [selectedSubjectForPractice, setSelectedSubjectForPractice] = useState<Subject | null>(null);
  const [selectedPyqPracticeSubjectId, setSelectedPyqPracticeSubjectId] = useState<string | null>(null);
  const [examLaunchError, setExamLaunchError] = useState<string | null>(null);
  
  const [showPaymentModal, setShowPaymentModal] = useState<boolean>(false);
  const [selectedPackageForPayment, setSelectedPackageForPayment] = useState<SubscriptionPackage | null>(packages[0]);
  const [showFirebaseGuide, setShowFirebaseGuide] = useState<boolean>(false);
  const [showTestRunner, setShowTestRunner] = useState<boolean>(false);
  const [isSubmittingExam, setIsSubmittingExam] = useState<boolean>(false);

  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(false);
  const [isEmailVerified, setIsEmailVerified] = useState<boolean>(false);
  const [isVerifiedAdmin, setIsVerifiedAdmin] = useState<boolean>(false);
  const [verifiedSignInProvider, setVerifiedSignInProvider] = useState<string | null>(null);
  const verifiedSignInProviderRef = useRef<string | null>(null);
  verifiedSignInProviderRef.current = verifiedSignInProvider;
  const getVerifiedOwnerSnapshot = useCallback(
    (
      fbUser: { uid: string; email?: string | null; emailVerified?: boolean | null } | null | undefined,
      providerOverride?: string | null
    ): OwnerAuthUserSnapshot | null => {
      if (!fbUser) return null;
      return {
        uid: fbUser.uid,
        email: fbUser.email ?? null,
        emailVerified: Boolean(fbUser.emailVerified),
        signInProvider: providerOverride !== undefined ? providerOverride : verifiedSignInProviderRef.current
      };
    },
    []
  );
  const [showLoginModal, setShowLoginModal] = useState<boolean>(false);
  const [loginModalInitialMode, setLoginModalInitialMode] = useState<'signin' | 'signup'>('signin');
  const [showAuthGate, setShowAuthGate] = useState<boolean>(false);
  const [authGateMessage, setAuthGateMessage] = useState<string>(
    'পরীক্ষা শুরু করতে অনুগ্রহ করে প্রথমে লগইন করুন অথবা নতুন অ্যাকাউন্ট তৈরি করুন।'
  );
  const [showSearchModal, setShowSearchModal] = useState<boolean>(false);
  const [showInfoModal, setShowInfoModal] = useState<'about' | 'syllabus' | 'rules' | 'books' | null>(null);
  const paymentSubmitLockRef = useRef<boolean>(false);
  const explicitAuthInProgressRef = useRef<boolean>(false);
  const activeSyncRef = useRef<{ uid: string; promise: Promise<void> } | null>(null);
  const questionsLoadedModeRef = useRef<'none' | 'sanitized' | 'admin'>('none');
  const questionsLoadedFromApiRef = useRef<boolean>(false);
  const questionsFetchInFlightRef = useRef<{ mode: 'sanitized' | 'admin'; promise: Promise<void> } | null>(null);
  const [subjectQuestionCounts, setSubjectQuestionCounts] = useState<Record<string, number>>({});
  const [totalQuestionCount, setTotalQuestionCount] = useState<number>(0);
  const [subjectPagination, setSubjectPagination] = useState<
    Record<string, { loadedCount: number; total: number; hasMore: boolean; loading: boolean }>
  >({});
  const subjectLoadedMetaRef = useRef<
    Record<string, { nextOffset: number; total: number; hasMore: boolean; initialized: boolean }>
  >({});
  const subjectFetchInFlightRef = useRef<Map<string, Promise<void>>>(new Map());
  const [adminDashboardStats, setAdminDashboardStats] = useState<AdminDashboardStatsResponse | null>(null);
  const [adminQuestionsState, setAdminQuestionsState] = useState<AdminQuestionBankLoadState>({
    status: 'idle',
    questionCount: 0
  });
  const [adminQuestionsPageData, setAdminQuestionsPageData] = useState<{
    questions: Question[];
    total: number;
    limit: number;
    offset: number;
    hasMore: boolean;
    subjectId: string;
    search: string;
    source: 'd1' | 'firestore';
  }>({
    questions: [],
    total: 0,
    limit: 50,
    offset: 0,
    hasMore: false,
    subjectId: 'all',
    search: '',
    source: 'd1'
  });
  const adminQuestionsPageDataRef = useRef(adminQuestionsPageData);
  adminQuestionsPageDataRef.current = adminQuestionsPageData;
  const adminPageRequestSeqRef = useRef<number>(0);
  const activeAttemptRef = useRef<ExamAttempt | null>(activeAttempt);
  const handleSessionRevokedRef = useRef<(reason: string) => void>(() => {});
  const examBatcherRef = useRef<ExamAnswerBatcher | null>(null);

  if (!examBatcherRef.current) {
    examBatcherRef.current = new ExamAnswerBatcher({
      saveFn: async (snapshot) => apiSaveExamAnswer(snapshot),
      debounceMs: 2500,
      maxWaitMs: 10000,
      maxRetries: 3,
      retryBaseDelayMs: 1000,
      onLockedError: ({ code, message }) => {
        if (code === 'SESSION_REVOKED') {
          handleSessionRevokedRef.current(
            message || 'একই অ্যাকাউন্ট অন্য ডিভাইস থেকে লগইন করা হয়েছে। নিরাপত্তা বিধির কারণে এই সেশনটি বন্ধ করা হয়েছে।'
          );
        } else if (code === 'ALREADY_SUBMITTED') {
          setExamLaunchError(
            message || 'এই পরীক্ষাটি ইতিমধ্যে জমা দেওয়া হয়েছে। আর উত্তর পরিবর্তন করা যাবে না।'
          );
        } else if (code === 'EXAM_ATTEMPT_TIMED_OUT') {
          examBatcherRef.current?.reset();
          activeAttemptRef.current = null;
          setActiveAttempt(null);
          setActiveScreen('dashboard');
          setExamLaunchError(
            message || 'পরীক্ষার নির্ধারিত সময় শেষ হয়েছে। এই পরীক্ষা আর চালিয়ে যাওয়া যাবে না।'
          );
        }
      },
      onTransientError: (err) => {
        console.warn('Exam answer batched auto-save notice:', err);
      }
    });
  }

  // Student's Answered Questions Ledger for Subject Practice Completion Progress
  const [answeredQuestions, setAnsweredQuestions] = useState<Record<string, AnsweredQuestionRecord>>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_KEY_ANSWERED_QUESTIONS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      }
    } catch (e) {}
    return {};
  });
  const [practiceProgressSummary, setPracticeProgressSummary] = useState<Record<string, SubjectPracticeProgressSummary>>({});
  const [overallPracticeProgress, setOverallPracticeProgress] = useState<OverallPracticeProgress>({
    totalPublished: 0,
    uniqueAnswered: 0,
    percentage: 0
  });
  const [favourites, setFavourites] = useState<FavouriteQuestionItem[]>([]);
  const favouritesRef = useRef<FavouriteQuestionItem[]>(favourites);
  favouritesRef.current = favourites;
  const [favouritesLoading, setFavouritesLoading] = useState<boolean>(false);

  const getIdToken = async (): Promise<string | null> => {
    try {
      if (auth?.currentUser) {
        return await auth.currentUser.getIdToken();
      }
      return null;
    } catch (e) {
      return null;
    }
  };

  const updateQuestionCountsFromPool = useCallback((pool: Question[]) => {
    const counts: Record<string, number> = {};
    for (const q of pool) {
      if (q.subjectId) {
        counts[q.subjectId] = (counts[q.subjectId] || 0) + 1;
      }
    }
    setSubjectQuestionCounts(prev => ({ ...prev, ...counts }));
    setTotalQuestionCount(pool.length);
  }, []);

  const ensureQuestionsLoaded = useCallback(async (opts?: { forceReload?: boolean }) => {
    const fbUser = auth?.currentUser;
    if (!fbUser || !fbUser.emailVerified) {
      if (activeScreen === 'admin' || activeScreen === 'question_bank') {
        setAdminQuestionsState(prev => ({
          status: 'error',
          questionCount: prev.questionCount,
          httpStatus: 401,
          errorCode: 'UNAUTHORIZED',
          errorCategory: 'auth',
          errorMessage: 'অ্যাডমিন প্রশ্ন সম্ভার দেখতে যাচাইকৃত অ্যাকাউন্ট দিয়ে সাইন ইন করুন।'
        }));
      }
      return;
    }

    const isOwner = isVerifiedAdmin && isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(fbUser));
    const desiredMode: 'sanitized' | 'admin' = isOwner ? 'admin' : 'sanitized';

    if (opts?.forceReload) {
      questionsLoadedModeRef.current = 'none';
    }

    if (
      questionsLoadedModeRef.current === desiredMode ||
      (desiredMode === 'sanitized' && questionsLoadedModeRef.current === 'admin')
    ) {
      return;
    }

    if (questionsFetchInFlightRef.current?.mode === desiredMode) {
      return questionsFetchInFlightRef.current.promise;
    }

    const runFetch = async () => {
      try {
        if (isOwner) {
          setAdminQuestionsState(prev => ({
            ...prev,
            status: 'loading',
            errorMessage: undefined
          }));
          const adminQRes = await apiFetchAdminQuestions();
          const outcome = resolveAdminQuestionBankFetchOutcome(adminQRes, {
            previousQuestionCount: questionsLoadedFromApiRef.current
              ? adminQuestionsPageDataRef.current.total || totalQuestionCount
              : 0
          });
          if (outcome.ok) {
            questionsLoadedFromApiRef.current = true;
            setQuestions(outcome.questions);
            updateQuestionCountsFromPool(outcome.questions);
            questionsLoadedModeRef.current = 'admin';
            setAdminQuestionsState(outcome.state);
          } else {
            if (outcome.state.errorCode === 'SESSION_REVOKED') {
              handleSessionRevokedRef.current(outcome.state.errorMessage || 'Session revoked');
            }
            if (!questionsLoadedFromApiRef.current) {
              setQuestions([]);
            }
            questionsLoadedModeRef.current = 'none';
            setAdminQuestionsState(outcome.state);
          }
        } else {
          const qRes = await apiFetchSanitizedQuestions();
          if (qRes.ok && qRes.data?.questions?.length) {
            questionsLoadedFromApiRef.current = true;
            setQuestions(qRes.data.questions);
            updateQuestionCountsFromPool(qRes.data.questions);
            questionsLoadedModeRef.current = 'sanitized';
          }
        }
      } catch (err) {
        console.warn('Lazy question bank load notice:', err);
        if (isOwner) {
          if (!questionsLoadedFromApiRef.current) {
            setQuestions([]);
          }
          questionsLoadedModeRef.current = 'none';
          setAdminQuestionsState(prev => ({
            status: 'error',
            questionCount: questionsLoadedFromApiRef.current ? prev.questionCount : 0,
            httpStatus: 0,
            errorCode: 'NETWORK_ERROR',
            errorCategory: 'unavailable',
            errorMessage: formatBackendApiError({ status: 0, code: 'NETWORK_ERROR' })
          }));
        }
      }
    };

    const promise = runFetch().finally(() => {
      if (questionsFetchInFlightRef.current?.promise === promise) {
        questionsFetchInFlightRef.current = null;
      }
    });
    questionsFetchInFlightRef.current = { mode: desiredMode, promise };
    return promise;
  }, [activeScreen, isVerifiedAdmin, totalQuestionCount, updateQuestionCountsFromPool]);

  const loadAdminQuestionsPage = useCallback(
    async (params?: { subjectId?: string; search?: string; limit?: number; offset?: number }) => {
      const fbUser = auth?.currentUser;
      if (!fbUser || !fbUser.emailVerified || !isVerifiedAdmin || !isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(fbUser))) {
        setAdminQuestionsState(prev => ({
          status: 'error',
          questionCount: prev.questionCount,
          httpStatus: 401,
          errorCode: 'UNAUTHORIZED',
          errorCategory: 'auth',
          errorMessage: 'অ্যাডমিন প্রশ্ন সম্ভার দেখতে যাচাইকৃত অ্যাকাউন্ট দিয়ে সাইন ইন করুন।'
        }));
        return;
      }

      const current = adminQuestionsPageDataRef.current;
      const subjectId = params?.subjectId !== undefined ? params.subjectId : current.subjectId;
      const search = params?.search !== undefined ? params.search : current.search;
      const limit = params?.limit !== undefined ? params.limit : current.limit || 50;
      const offset = params?.offset !== undefined ? params.offset : current.offset;
      const reqSeq = ++adminPageRequestSeqRef.current;

      setAdminQuestionsState(prev => ({
        ...prev,
        status: 'loading',
        errorMessage: undefined
      }));

      try {
        const res = await apiFetchAdminQuestions({
          subjectId,
          search: search.trim() || undefined,
          limit,
          offset
        });
        if (reqSeq !== adminPageRequestSeqRef.current) return;

        const outcome = resolveAdminQuestionBankFetchOutcome(res, {
          previousQuestionCount: current.total
        });

        if (outcome.ok) {
          questionsLoadedFromApiRef.current = true;
          const total = outcome.total;
          const hasMore =
            typeof res.data?.hasMore === 'boolean'
              ? res.data.hasMore
              : offset + outcome.questions.length < total;
          const source = res.data?.source || 'd1';

          setAdminQuestionsPageData({
            questions: outcome.questions,
            total,
            limit,
            offset,
            hasMore,
            subjectId,
            search,
            source
          });
          setAdminQuestionsState(outcome.state);

          if ((subjectId === 'all' || !subjectId) && !search.trim()) {
            setTotalQuestionCount(total);
          }

          if (questionsLoadedModeRef.current !== 'admin' && outcome.questions.length > 0) {
            setQuestions(prev => {
              const map = new Map<string, Question>();
              prev.forEach(q => map.set(q.id, q));
              outcome.questions.forEach(q => map.set(q.id, q));
              return Array.from(map.values());
            });
          }
        } else {
          if (outcome.state.errorCode === 'SESSION_REVOKED') {
            handleSessionRevokedRef.current(outcome.state.errorMessage || 'Session revoked');
          }
          // Never wipe previously cached questions on refresh/error
          setAdminQuestionsState(outcome.state);
        }
      } catch (err) {
        if (reqSeq !== adminPageRequestSeqRef.current) return;
        console.warn('Admin D1 question page load notice:', err);
        setAdminQuestionsState({
          status: 'error',
          questionCount: current.total,
          totalCount: current.total,
          httpStatus: 0,
          errorCode: 'NETWORK_ERROR',
          errorCategory: 'unavailable',
          errorMessage: formatBackendApiError({ status: 0, code: 'NETWORK_ERROR' })
        });
      }
    },
    [isVerifiedAdmin]
  );

  const ensureAdminQuestionPool = useCallback(async () => {
    await ensureQuestionsLoaded();
  }, [ensureQuestionsLoaded]);

  const reloadAdminQuestions = useCallback(async () => {
    questionsLoadedModeRef.current = 'none';
    const [countsRes] = await Promise.all([
      apiFetchSubjectQuestionCounts(),
      loadAdminQuestionsPage()
    ]);
    if (countsRes.ok && countsRes.data) {
      setSubjectQuestionCounts(countsRes.data.counts || {});
      setTotalQuestionCount(Number(countsRes.data.total || 0));
    }
  }, [loadAdminQuestionsPage]);

  const syncEdgeQuestionCache = useCallback(async () => {
    const res = await executeAuthoritativeAdminApi({
      isVerifiedOwner: isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)),
      operation: () => apiAdminSyncQuestionCache(),
      onSessionRevoked: reason => handleSessionRevokedRef.current(reason)
    });
    if (!res.success || !res.data) {
      return {
        success: false,
        message: res.error || 'D1 Edge Cache সিঙ্ক করা যায়নি।'
      };
    }
    const { questionCount, keyCount, examsCount } = res.data;
    setTotalQuestionCount(questionCount);
    await reloadAdminQuestions();
    return {
      success: true,
      questionCount,
      keyCount,
      examsCount,
      message: `Edge Cache সিঙ্ক সম্পন্ন: ${questionCount}টি প্রশ্ন, ${keyCount}টি উত্তর কী এবং ${examsCount}টি পরীক্ষা D1-এ আপডেট হয়েছে।`
    };
  }, [reloadAdminQuestions]);

  const ensureSubjectQuestionsLoaded = useCallback(
    async (subjectId: string, opts?: { loadNextPage?: boolean }) => {
      const cleanSubjectId = subjectId.trim();
      if (!cleanSubjectId) return;

      const fbUser = auth?.currentUser;
      if (!fbUser || !fbUser.emailVerified) return;
      if (questionsLoadedModeRef.current === 'admin') return;

      const loadNext = Boolean(opts?.loadNextPage);
      const currentMeta = subjectLoadedMetaRef.current[cleanSubjectId];

      if (!loadNext && currentMeta?.initialized) {
        return;
      }
      if (loadNext && currentMeta && !currentMeta.hasMore) {
        return;
      }

      const existingPromise = subjectFetchInFlightRef.current.get(cleanSubjectId);
      if (existingPromise) {
        await existingPromise;
        if (!loadNext) return;
      }

      const offset = loadNext && currentMeta ? currentMeta.nextOffset : 0;
      const pageSize = 100;

      const runSubjectFetch = async () => {
        setSubjectPagination(prev => ({
          ...prev,
          [cleanSubjectId]: {
            loadedCount: prev[cleanSubjectId]?.loadedCount ?? offset,
            total: prev[cleanSubjectId]?.total ?? (subjectQuestionCounts[cleanSubjectId] || 0),
            hasMore: prev[cleanSubjectId]?.hasMore ?? true,
            loading: true
          }
        }));

        try {
          const qRes = await apiFetchSanitizedQuestions({
            subjectId: cleanSubjectId,
            limit: pageSize,
            offset
          });

          if (qRes.ok && qRes.data) {
            const fetched = qRes.data.questions || [];
            const total =
              typeof qRes.data.total === 'number'
                ? qRes.data.total
                : Math.max(offset + fetched.length, subjectQuestionCounts[cleanSubjectId] || 0);
            const nextOffset = offset + fetched.length;
            const hasMore =
              typeof qRes.data.hasMore === 'boolean'
                ? qRes.data.hasMore
                : nextOffset < total && fetched.length > 0;

            if (fetched.length > 0) {
              const isOwner = isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser));
              setQuestions(prev =>
                mergeSubjectQuestionPage(prev, fetched, cleanSubjectId, {
                  isOwner,
                  isInitialPage: offset === 0
                })
              );
            }

            subjectLoadedMetaRef.current[cleanSubjectId] = {
              nextOffset,
              total,
              hasMore,
              initialized: true
            };

            setSubjectQuestionCounts(prev => {
              const nextCounts = { ...prev, [cleanSubjectId]: total };
              const summed = Object.values(nextCounts).reduce((acc, n) => acc + n, 0);
              setTotalQuestionCount(prevTotal => Math.max(prevTotal, summed));
              return nextCounts;
            });

            setSubjectPagination(prev => ({
              ...prev,
              [cleanSubjectId]: {
                loadedCount: nextOffset,
                total,
                hasMore,
                loading: false
              }
            }));
          } else {
            setSubjectPagination(prev => ({
              ...prev,
              [cleanSubjectId]: {
                loadedCount: prev[cleanSubjectId]?.loadedCount ?? offset,
                total: prev[cleanSubjectId]?.total ?? (subjectQuestionCounts[cleanSubjectId] || 0),
                hasMore: false,
                loading: false
              }
            }));
          }
        } catch (err) {
          console.warn('Subject question page load notice:', err);
          setSubjectPagination(prev => ({
            ...prev,
            [cleanSubjectId]: {
              loadedCount: prev[cleanSubjectId]?.loadedCount ?? offset,
              total: prev[cleanSubjectId]?.total ?? (subjectQuestionCounts[cleanSubjectId] || 0),
              hasMore: prev[cleanSubjectId]?.hasMore ?? false,
              loading: false
            }
          }));
        }
      };

      const promise = runSubjectFetch().finally(() => {
        if (subjectFetchInFlightRef.current.get(cleanSubjectId) === promise) {
          subjectFetchInFlightRef.current.delete(cleanSubjectId);
        }
      });
      subjectFetchInFlightRef.current.set(cleanSubjectId, promise);
      return promise;
    },
    [subjectQuestionCounts]
  );

  const loadMoreSubjectQuestions = useCallback(
    async (subjectId: string) => {
      await ensureSubjectQuestionsLoaded(subjectId, { loadNextPage: true });
    },
    [ensureSubjectQuestionsLoaded]
  );

  const getSubjectLoadState = useCallback(
    (subjectId: string) => {
      const pag = subjectPagination[subjectId];
      if (pag) return pag;
      const loaded = questions.filter(q => q.subjectId === subjectId).length;
      const total = Math.max(loaded, subjectQuestionCounts[subjectId] || 0);
      const initialized = Boolean(subjectLoadedMetaRef.current[subjectId]?.initialized);
      return {
        loadedCount: loaded,
        total,
        hasMore:
          questionsLoadedModeRef.current === 'admin'
            ? false
            : initialized
            ? total > loaded
            : true,
        loading: false
      };
    },
    [subjectPagination, questions, subjectQuestionCounts]
  );

  const syncAuthenticatedUserData = useCallback(
    async (
      fbUser: { uid: string; email?: string | null; displayName?: string | null; emailVerified?: boolean | null },
      isAdmin: boolean,
      opts?: { forceNewSession?: boolean; signInProvider?: string | null; isNewRegistration?: boolean }
    ) => {
      const uid = fbUser.uid;
      if (!opts?.forceNewSession && activeSyncRef.current?.uid === uid) {
        return activeSyncRef.current.promise;
      }

      const runSync = async () => {
        const isOwner = isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(fbUser, opts?.signInProvider));
        const isOwnerAdminSession = isAdmin && isOwner;
        const isProdEnv = typeof import.meta !== 'undefined' && Boolean(import.meta.env?.PROD);

        try {
          // 1. Validate existing session on page reload OR establish a fresh single-device session on explicit login
          let activeSessData: {
            session: StudentSession;
            sessionId: string;
            activeSubscription: UserSubscription | null;
            complimentaryAccess?: ComplimentaryPackageAccess | null;
            trialModelTestStatus?: TrialModelTestStatus;
            studentId?: string;
            profile?: import('../types').StudentProfileRecord;
          } | null = null;
          const storedSessionId = !opts?.forceNewSession ? readStoredActiveSession(uid) : null;

          if (storedSessionId) {
            setApiSessionId(storedSessionId);
            const statusRes = await apiCheckSessionStatus();
            if (statusRes.ok && statusRes.data?.active && statusRes.data.session) {
              activeSessData = {
                sessionId: storedSessionId,
                session: statusRes.data.session,
                activeSubscription: statusRes.data.activeSubscription ?? null,
                complimentaryAccess: statusRes.data.complimentaryAccess ?? null,
                trialModelTestStatus: statusRes.data.trialModelTestStatus,
                studentId: statusRes.data.studentId,
                profile: statusRes.data.profile
              };
            } else if (statusRes.code === 'SESSION_REVOKED') {
              setApiSessionId(null);
              clearStoredActiveSession();
              setCurrentSession(null);
              setComplimentaryAccess(null);
                        setProfileAggregate(null);
              setTrialModelTestStatus(null);
              setSyllabusProgress(null);
              setIsSessionRevoked(true);
              setSessionRevokedReason(
                statusRes.message ||
                  'একই অ্যাকাউন্ট অন্য ডিভাইস থেকে লগইন করা হয়েছে। নিরাপত্তা বিধির কারণে এই সেশনটি বন্ধ করা হয়েছে।'
              );
              return;
            } else if (statusRes.code === 'SESSION_REQUIRED') {
              setApiSessionId(null);
              clearStoredActiveSession();
              const recreated = await apiCreateSession(
                fbUser.displayName || undefined,
                typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 80) : 'Web Browser',
                Boolean(opts?.isNewRegistration)
              );
              if (recreated.ok && recreated.data) {
                activeSessData = {
                  sessionId: recreated.data.sessionId,
                  session: recreated.data.session,
                  activeSubscription: recreated.data.activeSubscription ?? null,
                  complimentaryAccess: recreated.data.complimentaryAccess ?? null,
                  trialModelTestStatus: recreated.data.trialModelTestStatus,
                  studentId: recreated.data.studentId,
                  profile: recreated.data.profile
                };
              }
            } else {
              // Fail closed on backend/network unavailability without clobbering another active device
              setApiSessionId(null);
              setCurrentSession(null);
              return;
            }
          } else {
            const sessionRes = await apiCreateSession(
              fbUser.displayName || undefined,
              typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 80) : 'Web Browser',
              Boolean(opts?.isNewRegistration)
            );
            if (sessionRes.ok && sessionRes.data) {
              activeSessData = {
                sessionId: sessionRes.data.sessionId,
                session: sessionRes.data.session,
                activeSubscription: sessionRes.data.activeSubscription ?? null,
                complimentaryAccess: sessionRes.data.complimentaryAccess ?? null,
                trialModelTestStatus: sessionRes.data.trialModelTestStatus,
                studentId: sessionRes.data.studentId,
                profile: sessionRes.data.profile
              };
            } else {
              setApiSessionId(null);
              clearStoredActiveSession();
              setCurrentSession(null);
              return;
            }
          }

          if (!activeSessData) {
            setApiSessionId(null);
            setCurrentSession(null);
            return;
          }

          setCurrentSession(activeSessData.session);
          setApiSessionId(activeSessData.sessionId);
          writeStoredActiveSession(uid, activeSessData.sessionId);
          if (activeSessData.complimentaryAccess !== undefined) {
            setComplimentaryAccess(activeSessData.complimentaryAccess ?? null);
          }

          if (activeSessData.trialModelTestStatus) {
            setTrialModelTestStatus(activeSessData.trialModelTestStatus);
          }
          if (activeSessData.studentId || activeSessData.profile) {
            setCurrentUser(prev => ({
              ...prev,
              ...(activeSessData.studentId ? { studentId: activeSessData.studentId } : {}),
              ...(activeSessData.profile?.name ? { name: activeSessData.profile.name } : {}),
              ...(activeSessData.profile?.phone ? { phone: activeSessData.profile.phone } : {}),
              ...(activeSessData.profile?.photoUrl ? { photoUrl: activeSessData.profile.photoUrl, avatarUrl: activeSessData.profile.photoUrl } : {}),
              ...(activeSessData.profile?.registeredAt ? { registeredAt: activeSessData.profile.registeredAt } : {})
            }));
          }
          setIsSessionRevoked(false);
          setSessionRevokedReason('');

          // 2. Fetch payments, subscriptions (owner ledger or student active subscription from session),
          //    exam results, exams, and Owner-only dashboard stats/audit logs via authoritative backend APIs.
          //    The 3,000-question bank is lazy-loaded only when needed.
          const [
            apiPaymentsRes,
            apiSubsRes,
            apiResultsRes,
            apiExamsRes,
            apiAdminStatsRes,
            apiAdminResultsRes,
            apiAdminAuditRes,
            apiNoticesRes,
            apiAdminPkgsRes
          ] = await Promise.all([
            apiFetchPaymentRequests(),
            isOwnerAdminSession ? apiAdminFetchSubscriptions() : Promise.resolve(null),
            apiFetchExamResults(uid),
            apiFetchExams(),
            isOwnerAdminSession ? apiAdminFetchDashboardStats() : Promise.resolve(null),
            isOwnerAdminSession ? apiAdminFetchExamResults() : Promise.resolve(null),
            isOwnerAdminSession ? apiAdminFetchAuditLogs() : Promise.resolve(null),
            apiGetStudentNotices(),
            isOwnerAdminSession ? apiAdminFetchPackages() : Promise.resolve(null)
          ]);

          if (apiNoticesRes.ok && apiNoticesRes.data) {
            setNotices(apiNoticesRes.data.notices || []);
            setUnreadNoticeCount(Number(apiNoticesRes.data.unreadCount || 0));
          }

          if (isOwnerAdminSession && apiAdminPkgsRes?.ok && apiAdminPkgsRes.data?.packages) {
            const sortedAdmin = sortPackagesByDisplayOrder(apiAdminPkgsRes.data.packages);
            setAdminPackages(sortedAdmin);
            setPackages(
              sortAndFilterPublicPackages(
                sortedAdmin,
                apiAdminPkgsRes.data.examDateConfig?.examPassPrice
              )
            );
          }

          const mergedPayments = apiPaymentsRes.ok
            ? apiPaymentsRes.data?.paymentRequests || []
            : (!isProdEnv ? await fetchPaymentRequestsFromFirestore(uid, isAdmin) : []);
          mergedPayments.sort(
            (a, b) => new Date(b.requestedAt).getTime() - new Date(a.requestedAt).getTime()
          );
          setPaymentRequests(mergedPayments);

          const mergedSubs: UserSubscription[] = isOwnerAdminSession
            ? (apiSubsRes?.ok
                ? apiSubsRes.data?.subscriptions || []
                : (!isProdEnv ? await fetchSubscriptionsFromFirestore(uid, isAdmin) : []))
            : (activeSessData.activeSubscription ? [activeSessData.activeSubscription] : []);
          setSubscriptions(mergedSubs);

          const mergedResults = apiResultsRes.ok
            ? apiResultsRes.data?.results || []
            : (!isProdEnv ? await fetchExamResultsFromFirestore(uid, isAdmin) : []);
          mergedResults.sort(
            (a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime()
          );
          setExamResults(mergedResults);

          if (isOwnerAdminSession) {
            const allAdminResults = apiAdminResultsRes?.ok
              ? apiAdminResultsRes.data?.results || []
              : [];
            allAdminResults.sort(
              (a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime()
            );
            setAdminExamResults(allAdminResults);

            if (apiAdminStatsRes?.ok && apiAdminStatsRes.data) {
              setAdminDashboardStats(apiAdminStatsRes.data);
            }
            if (apiAdminAuditRes?.ok && apiAdminAuditRes.data?.auditLogs?.length) {
              const serverLogs = apiAdminAuditRes.data.auditLogs;
              setAuditLogs(prev => {
                const map = new Map<string, AuditLog>();
                serverLogs.forEach(item => map.set(item.id, item));
                prev.forEach(item => {
                  if (!map.has(item.id)) map.set(item.id, item);
                });
                return Array.from(map.values())
                  .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
                  .slice(0, 200);
              });
            }
          } else {
            setAdminDashboardStats(null);
            setAdminExamResults([]);
          }

          const hasActiveSub = mergedSubs.some(
            s => s.userId === uid && s.status === 'active' && new Date(s.expiresAt).getTime() > Date.now()
          );
          if (hasActiveSub) {
            setCurrentUser(prev => ({ ...prev, subscriptionStatus: 'pro' }));
          }

          const examSource =
            apiExamsRes.ok && apiExamsRes.data?.exams?.length
              ? apiExamsRes.data.exams
              : (!isProdEnv ? await fetchExamsFromFirestore(hasActiveSub || isAdmin) : []);
          if (examSource && examSource.length > 0) {
            const visibleFromSource = examSource.filter(e => !e.isDeleted);
            const deletedIds = new Set(examSource.filter(e => e.isDeleted).map(e => e.id));
            setExams(prev => {
              const map = new Map<string, Exam>();
              visibleFromSource.forEach(e => map.set(e.id, e));
              prev.forEach(e => {
                if (!e.isDeleted && !deletedIds.has(e.id) && !map.has(e.id)) {
                  map.set(e.id, e);
                }
              });
              return Array.from(map.values());
            });
          }

          // Hydrate server-backed per-student Practice Progress & Private Favourites
          const activeSubForCap =
            activeSessData.activeSubscription ||
            mergedSubs.find(
              s => s.userId === uid && s.status === 'active' && new Date(s.expiresAt).getTime() > Date.now()
            ) ||
            null;
          const syncCapProfile = evaluatePackageAccess({
            isOwner: isOwnerAdminSession,
            activeSubscription: activeSubForCap,
            hasActiveFallback: hasActiveSub,
            complimentaryAccess: activeSessData.complimentaryAccess ?? null,
          });

          const [practiceProgRes, favRes, syllabusRes] = await Promise.all([
            apiFetchPracticeProgress(),
            syncCapProfile.favourites ? apiFetchFavourites() : Promise.resolve(null),
            apiFetchSyllabusProgress().catch(() => null)
          ]);

          if (practiceProgRes.ok && practiceProgRes.data) {
            const map: Record<string, SubjectPracticeProgressSummary> = {};
            for (const item of practiceProgRes.data.subjects || []) {
              map[item.subjectId] = item;
            }
            setPracticeProgressSummary(map);
            setOverallPracticeProgress(
              practiceProgRes.data.overall || { totalPublished: 0, uniqueAnswered: 0, percentage: 0 }
            );
          }

          if (favRes?.ok && favRes.data) {
            setFavourites(favRes.data.favourites || []);
          } else if (!syncCapProfile.favourites) {
            setFavourites([]);
          }

          if (syllabusRes?.ok && syllabusRes.data?.dashboard) {
            setSyllabusProgress(syllabusRes.data.dashboard);
          }
        } catch (err) {
          console.warn('Post-login sync notice:', err);
        }
      };

      const promise = runSync().finally(() => {
        if (activeSyncRef.current?.promise === promise) {
          activeSyncRef.current = null;
        }
      });
      activeSyncRef.current = { uid, promise };
      return promise;
    },
    []
  );

  const loginWithEmail = async (
    email: string,
    password: string,
    isSignUp = false,
    candidateName?: string
  ): Promise<{ success: boolean; needsEmailVerification?: boolean; verificationEmailError?: string; error?: string }> => {
    explicitAuthInProgressRef.current = true;
    try {
      if (!auth) {
        return { success: false, error: 'Authentication service is not available.' };
      }
      const trimmedEmail = email.trim().toLowerCase();
      const userCredential = isSignUp
        ? await createUserWithEmailAndPassword(auth, trimmedEmail, password)
        : await signInWithEmailAndPassword(auth, trimmedEmail, password);
      const fbUser = userCredential.user;
      let verificationEmailError: string | undefined;
      if (isSignUp && !fbUser.emailVerified) {
        await sendEmailVerification(fbUser).catch(err => {
          console.warn('Send email verification notice:', err);
          verificationEmailError = err instanceof Error ? err.message : 'Verification email could not be sent.';
        });
      }

      const uid = fbUser.uid;
      const resolvedEmail = fbUser.email || trimmedEmail;
      const idTokenResult = await fbUser.getIdTokenResult().catch(() => null);
      const signInProvider = idTokenResult?.signInProvider ?? 'password';
      verifiedSignInProviderRef.current = signInProvider;
      setVerifiedSignInProvider(signInProvider);
      const resolvedName = fbUser.displayName || candidateName || 'শিক্ষার্থী';

      let existingProfile: UserProfile;
      let isNewlyCreatedProfile = isSignUp;
      if (fbUser.emailVerified) {
        const initRes = await ensureUserProfileInitialized({
          authUser: {
            uid,
            email: resolvedEmail,
            emailVerified: Boolean(fbUser.emailVerified),
            signInProvider
          },
          candidateName: resolvedName,
          allowAdminRole: false,
          fetchProfileStatus: fetchUserProfileStatusFromFirestore,
          createProfile: async (docData) => {
            await saveUserProfileToFirestore(docData, { allowAdminRole: false });
          }
        });

        if (!initRes.ok) {
          await signOut(auth).catch(() => undefined);
          verifiedSignInProviderRef.current = null;
          setVerifiedSignInProvider(null);
          setApiSessionId(null);
          clearStoredActiveSession();
          return {
            success: false,
            error:
              language === 'bn'
                ? 'অ্যাকাউন্ট প্রোফাইল তৈরি বা যাচাই করতে ব্যর্থ হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।'
                : `Failed to initialize user profile: ${initRes.error}`
          };
        }
        existingProfile = initRes.profile;
        isNewlyCreatedProfile = Boolean(isSignUp || initRes.created);
      } else {
        existingProfile = {
          uid,
          name: resolvedName,
          email: resolvedEmail,
          phone: fbUser.phoneNumber || '',
          role: 'student',
          subscriptionStatus: 'free',
          createdAt: new Date().toISOString()
        };
      }

      setIsEmailVerified(Boolean(fbUser.emailVerified));
      // Student Email/Password login must never grant Admin role or access without /admin-login Google + server verification
      setIsVerifiedAdmin(false);
      setCurrentUser({ ...existingProfile, role: 'student' });
      setIsLoggedIn(true);
      setExamLaunchError(null);

      if (!fbUser.emailVerified) {
        setApiSessionId(null);
        clearStoredActiveSession();
        setCurrentSession(null);
        return { success: true, needsEmailVerification: true, verificationEmailError };
      }

      await syncAuthenticatedUserData(fbUser, false, {
        forceNewSession: true,
        signInProvider,
        isNewRegistration: isNewlyCreatedProfile
      });

      setActiveScreen('dashboard');
      return { success: true };
    } catch (err: any) {
      console.error('Email Authentication failed:', err);
      let errMsg = err?.message || 'Authentication failed';
      if (err?.code === 'auth/wrong-password' || err?.code === 'auth/invalid-credential') {
        errMsg = language === 'bn' ? 'ভুল পাসওয়ার্ড অথবা ইমেইল। সঠিক তথ্য প্রদান করুন।' : 'Invalid email or password.';
      } else if (err?.code === 'auth/user-not-found') {
        errMsg = language === 'bn' ? 'এই ইমেইল দিয়ে কোনো অ্যাকাউন্ট খুঁজে পাওয়া যায়নি। সাইন আপ করুন।' : 'No account found with this email. Please sign up.';
      } else if (err?.code === 'auth/email-already-in-use') {
        errMsg = language === 'bn' ? 'এই ইমেইলটি ইতিপূর্বে নিবন্ধিত হয়েছে। অনুগ্রহ করে লগইন করুন।' : 'This email is already in use. Please sign in.';
      } else if (err?.code === 'auth/weak-password') {
        errMsg = language === 'bn' ? 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।' : 'Password should be at least 6 characters.';
      }
      return { success: false, error: errMsg };
    } finally {
      explicitAuthInProgressRef.current = false;
    }
  };

  const resendVerificationEmail = async (): Promise<{ success: boolean; error?: string }> => {
    try {
      if (!auth?.currentUser) {
        return { success: false, error: 'অ্যাকাউন্টে লগইন করা নেই।' };
      }
      await sendEmailVerification(auth.currentUser);
      return { success: true };
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : 'Verification email failed' };
    }
  };

  const refreshVerificationStatus = async (): Promise<{ verified: boolean; error?: string }> => {
    try {
      if (!auth?.currentUser) {
        return { verified: false, error: 'অ্যাকাউন্টে লগইন করা নেই।' };
      }
      await reload(auth.currentUser);
      const verified = Boolean(auth.currentUser.emailVerified);
      setIsEmailVerified(verified);
      if (verified) {
        const fbUser = auth.currentUser;
        setIsVerifiedAdmin(false);
        await fbUser.getIdToken(true);
        const idTokenResult = await fbUser.getIdTokenResult().catch(() => null);
        const signInProvider = idTokenResult?.signInProvider ?? 'password';
        verifiedSignInProviderRef.current = signInProvider;
        setVerifiedSignInProvider(signInProvider);

        const initRes = await ensureUserProfileInitialized({
          authUser: {
            uid: fbUser.uid,
            email: fbUser.email,
            emailVerified: true,
            signInProvider
          },
          candidateName: currentUser.name || fbUser.displayName || undefined,
          allowAdminRole: false,
          fetchProfileStatus: fetchUserProfileStatusFromFirestore,
          createProfile: async (docData) => {
            await saveUserProfileToFirestore(docData, { allowAdminRole: false });
          }
        });

        if (!initRes.ok) {
          return {
            verified: true,
            error:
              language === 'bn'
                ? 'ইমেইল ভেরিফাই হয়েছে, কিন্তু প্রোফাইল সংরক্ষণ করা যায়নি। পুনরায় চেষ্টা করুন।'
                : `Email verified, but profile initialization failed: ${initRes.error}`
          };
        }

        setCurrentUser({ ...initRes.profile, role: 'student' });
        setExamLaunchError(null);
        await syncAuthenticatedUserData(fbUser, false, {
          forceNewSession: true,
          signInProvider,
          isNewRegistration: Boolean(initRes.created)
        });
        setActiveScreen('dashboard');
      }
      return { verified };
    } catch (err: unknown) {
      return { verified: false, error: err instanceof Error ? err.message : 'Status check failed' };
    }
  };

  const sendPasswordReset = async (email: string): Promise<{ success: boolean; error?: string }> => {
    try {
      if (!auth) {
        return { success: false, error: 'Authentication service is not available.' };
      }
      await sendPasswordResetEmail(auth, email.trim().toLowerCase());
      return { success: true };
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : 'Password reset failed' };
    }
  };

  const loginAsAdminWithGoogle = async (): Promise<{
    success: boolean;
    unauthorized?: boolean;
    error?: string;
  }> => {
    explicitAuthInProgressRef.current = true;
    const hadExistingStudentSession = isLoggedIn && !isVerifiedAdmin;
    const previousStudentUid = hadExistingStudentSession ? (auth?.currentUser?.uid || currentUser.uid || null) : null;
    const previousSignInProvider = verifiedSignInProviderRef.current;
    let popupCompletedUid: string | null = null;
    let popupSignInProvider: string | null = null;

    const cleanupUnauthorizedAttempt = async (attemptedUid: string, attemptedProvider?: string | null) => {
      const action = resolveUnauthorizedAdminLoginSessionAction({
        hadExistingStudentSession,
        previousUserUid: previousStudentUid,
        attemptedUserUid: attemptedUid,
        ownerAdminUid: resolveFrontendOwnerAdminUid(),
        previousSignInProvider,
        attemptedSignInProvider: attemptedProvider
      });
      setIsVerifiedAdmin(false);
      setAdminDashboardStats(null);
      setAdminQuestionsState({ status: 'idle', questionCount: 0 });
      questionsLoadedModeRef.current = 'none';
      if (action === 'clear_and_sign_out') {
        if (auth) {
          await signOut(auth).catch(() => undefined);
        }
        verifiedSignInProviderRef.current = null;
        setVerifiedSignInProvider(null);
        setIsEmailVerified(false);
        setIsLoggedIn(false);
        setCurrentUser(createGuestUserProfile());
        setQuestions([]);
        setApiSessionId(null);
        clearStoredActiveSession();
        setCurrentSession(null);
      } else {
        setCurrentUser(prev => ({ ...prev, role: 'student' }));
        setQuestions(prev =>
          prev.map(q => {
            const { correctOptionIndex: _c, explanationBn: _eb, explanationEn: _ee, ...rest } = q;
            return rest as Question;
          })
        );
      }
    };

    try {
      if (!auth || !adminGoogleProvider) {
        return { success: false, error: 'Authentication service is not available.' };
      }
      const result = await signInWithPopup(auth, adminGoogleProvider);
      const fbUser = result.user;
      popupCompletedUid = fbUser.uid;
      const idTokenResult = await fbUser.getIdTokenResult(true).catch(() => null);
      const signInProvider = idTokenResult?.signInProvider ?? null;
      popupSignInProvider = signInProvider;
      const isGoogleProvider = isGoogleSignInProvider(signInProvider);
      const isOwner =
        isGoogleProvider &&
        isVerifiedOwnerAccount({
          uid: fbUser.uid,
          email: fbUser.email,
          emailVerified: fbUser.emailVerified,
          signInProvider
        });

      if (!isOwner) {
        await cleanupUnauthorizedAttempt(fbUser.uid, signInProvider);
        return {
          success: false,
          unauthorized: true,
          error:
            'This admin panel and question manager are strictly restricted to the verified Super Administrator. Access is forbidden for other accounts.'
        };
      }

      const verifyRes = await apiVerifyAdminAccess();
      if (!verifyRes.ok || !verifyRes.data?.authorized) {
        await cleanupUnauthorizedAttempt(fbUser.uid, signInProvider);
        const isAuthReject = verifyRes.status === 401 || verifyRes.status === 403 || verifyRes.status === 200;
        return {
          success: false,
          unauthorized: isAuthReject,
          error:
            verifyRes.message ||
            'This admin panel and question manager are strictly restricted to the verified Super Administrator. Access is forbidden for other accounts.'
        };
      }

      const initRes = await ensureUserProfileInitialized({
        authUser: {
          uid: fbUser.uid,
          email: fbUser.email,
          emailVerified: Boolean(fbUser.emailVerified),
          signInProvider
        },
        candidateName: fbUser.displayName || 'মো: খাইরুল আলম',
        allowAdminRole: true,
        fetchProfileStatus: fetchUserProfileStatusFromFirestore,
        createProfile: async (docData) => {
          await saveUserProfileToFirestore(docData, { allowAdminRole: true });
        },
        updateOwnerRole: (targetUid) => updateUserRoleOrSubscriptionInFirestore(targetUid, { role: 'admin' })
      });

      if (!initRes.ok) {
        await cleanupUnauthorizedAttempt(fbUser.uid, signInProvider);
        return {
          success: false,
          error:
            language === 'bn'
              ? 'অ্যাডমিন প্রোফাইল লোড করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।'
              : `Admin profile initialization failed: ${initRes.error}`
        };
      }

      verifiedSignInProviderRef.current = signInProvider;
      setVerifiedSignInProvider(signInProvider);
      setIsEmailVerified(true);
      setIsVerifiedAdmin(true);
      setCurrentUser(initRes.profile);
      setIsLoggedIn(true);
      setExamLaunchError(null);

      await syncAuthenticatedUserData(fbUser, true, { forceNewSession: true, signInProvider });
      setActiveScreen('admin');
      return { success: true };
    } catch (err: any) {
      console.error('Super Admin Google Sign-In failed:', err);
      if (popupCompletedUid) {
        await cleanupUnauthorizedAttempt(popupCompletedUid, popupSignInProvider);
      } else {
        setIsVerifiedAdmin(false);
      }
      return { success: false, error: err?.message || 'Google Sign-In failed' };
    } finally {
      explicitAuthInProgressRef.current = false;
    }
  };

  const logoutUser = async () => {
    const activeSessionId = currentSession?.sessionId || (currentUser.uid ? readStoredActiveSession(currentUser.uid) : null);
    let capturedToken: string | null = null;
    if (auth?.currentUser && activeSessionId) {
      try {
        capturedToken = await auth.currentUser.getIdToken();
      } catch {
        capturedToken = null;
      }
    }

    examBatcherRef.current?.reset();
    activeAttemptRef.current = null;
    setApiSessionId(null);
    clearStoredActiveSession();
    setIsSessionRevoked(false);
    setSessionRevokedReason('');
    setIsLoggedIn(false);
    setIsEmailVerified(false);
    setIsVerifiedAdmin(false);
    verifiedSignInProviderRef.current = null;
    setVerifiedSignInProvider(null);
    setCurrentUser(createGuestUserProfile());
    questionsLoadedModeRef.current = 'none';
    questionsFetchInFlightRef.current = null;
    subjectLoadedMetaRef.current = {};
    subjectFetchInFlightRef.current.clear();
    setSubjectPagination({});
    setAdminDashboardStats(null);
    setAdminQuestionsState({ status: 'idle', questionCount: 0 });
    setQuestions([]);
    setSubscriptions([]);
    setComplimentaryAccess(null);
    setProfileAggregate(null);
    setTrialModelTestStatus(null);
    setSyllabusProgress(null);
    setPaymentRequests([]);
    setExamResults([]);
    setAdminExamResults([]);
    setAnsweredQuestions({});
    setPracticeProgressSummary({});
    setOverallPracticeProgress({ totalPublished: 0, uniqueAnswered: 0, percentage: 0 });
    setFavourites([]);
    setNotices([]);
    setUnreadNoticeCount(0);
    setAdminPackages(sortPackagesByDisplayOrder(INITIAL_PACKAGES));
    setSelectedPyqPracticeSubjectId(null);
    setCurrentSession(null);
    setActiveAttempt(null);
    setActiveScreen('landing');
    try {
      clearPersistedPracticePages();
      localStorage.removeItem('sanadprep_is_logged_in');
      localStorage.removeItem(LOCAL_STORAGE_KEY_RESULTS);
      localStorage.removeItem(LOCAL_STORAGE_KEY_ATTEMPT);
      localStorage.removeItem(LOCAL_STORAGE_KEY_ANSWERED_QUESTIONS);
      localStorage.removeItem('barprep_bd_custom_questions');
      localStorage.removeItem('barprep_bd_payment_requests');
      localStorage.removeItem('barprep_bd_user_subscriptions');
      localStorage.removeItem('barprep_bd_current_session');
      localStorage.removeItem('sanadprep_previous_questions');
    } catch (e) {}

    if (capturedToken && activeSessionId) {
      apiLogoutSession({ token: capturedToken, sessionId: activeSessionId }).catch(err =>
        console.warn('Server logout notice:', err)
      );
    }
    if (auth) {
      signOut(auth).catch(e => console.warn('Firebase sign out notice:', e));
    }
  };

  // Firebase Auth State Listener (Auto-restores session on page reload / navigation)
  useEffect(() => {
    if (!auth) return;
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        if (explicitAuthInProgressRef.current) {
          return;
        }
        const uid = fbUser.uid;
        const email = fbUser.email || '';
        const name = fbUser.displayName || 'ব্যবহারকারী';
        const phone = fbUser.phoneNumber || '';

        const verified = Boolean(fbUser.emailVerified);
        const idTokenResult = await fbUser.getIdTokenResult().catch(() => null);
        const signInProvider = idTokenResult?.signInProvider ?? null;
        verifiedSignInProviderRef.current = signInProvider;
        setVerifiedSignInProvider(signInProvider);
        const isGoogleProvider = isGoogleSignInProvider(signInProvider);
        const isOwner =
          isGoogleProvider &&
          isVerifiedOwnerAccount({
            uid,
            email,
            emailVerified: verified,
            signInProvider
          });
        let serverAdminVerified = false;
        if (isOwner) {
          const verifyRes = await apiVerifyAdminAccess();
          serverAdminVerified = Boolean(verifyRes.ok && verifyRes.data?.authorized);
        }

        setIsEmailVerified(verified);
        setIsVerifiedAdmin(serverAdminVerified);

        if (!verified && !isOwner) {
          setCurrentUser({
            uid,
            name,
            email,
            phone,
            role: 'student',
            subscriptionStatus: 'free',
            createdAt: new Date().toISOString()
          });
          setIsLoggedIn(true);
          setApiSessionId(null);
          clearStoredActiveSession();
          setCurrentSession(null);
          return;
        }

        const initRes = await ensureUserProfileInitialized({
          authUser: {
            uid,
            email,
            emailVerified: verified,
            signInProvider
          },
          candidateName: name,
          allowAdminRole: serverAdminVerified,
          fetchProfileStatus: fetchUserProfileStatusFromFirestore,
          createProfile: async (docData) => {
            await saveUserProfileToFirestore(docData, { allowAdminRole: serverAdminVerified });
          },
          ...(serverAdminVerified
            ? {
                updateOwnerRole: (targetUid: string) =>
                  updateUserRoleOrSubscriptionInFirestore(targetUid, { role: 'admin' })
              }
            : {})
        });

        if (!initRes.ok) {
          console.error('Auth restore profile initialization error:', initRes.error);
          setExamLaunchError(
            language === 'bn'
              ? 'প্রোফাইল তথ্য লোড বা তৈরি করা যায়নি। অনুগ্রহ করে পেজ রিলোড করে পুনরায় চেষ্টা করুন।'
              : 'Failed to load or initialize your user profile. Please refresh and try again.'
          );
          setCurrentUser({
            uid,
            name,
            email,
            phone,
            role: 'student',
            subscriptionStatus: 'free',
            createdAt: new Date().toISOString()
          });
          setIsVerifiedAdmin(false);
          setIsLoggedIn(false);
          setApiSessionId(null);
          clearStoredActiveSession();
          setCurrentSession(null);
          return;
        }

        setCurrentUser(
          serverAdminVerified
            ? initRes.profile
            : { ...initRes.profile, role: 'student' }
        );
        setExamLaunchError(null);
        setIsLoggedIn(true);
        await syncAuthenticatedUserData(fbUser, serverAdminVerified, {
          forceNewSession: false,
          signInProvider,
          isNewRegistration: Boolean(initRes.created && !serverAdminVerified)
        });
      } else {
        examBatcherRef.current?.reset();
        activeAttemptRef.current = null;
        setApiSessionId(null);
        clearStoredActiveSession();
        setIsSessionRevoked(false);
        setSessionRevokedReason('');
        setIsLoggedIn(false);
        setIsEmailVerified(false);
        setIsVerifiedAdmin(false);
        verifiedSignInProviderRef.current = null;
        setVerifiedSignInProvider(null);
        setCurrentUser(createGuestUserProfile());
        questionsLoadedModeRef.current = 'none';
        questionsLoadedFromApiRef.current = false;
        questionsFetchInFlightRef.current = null;
        subjectLoadedMetaRef.current = {};
        subjectFetchInFlightRef.current.clear();
        setSubjectPagination({});
        setAdminDashboardStats(null);
        setAdminQuestionsState({ status: 'idle', questionCount: 0 });
        setAdminQuestionsPageData({
          questions: [],
          total: 0,
          limit: 50,
          offset: 0,
          hasMore: false,
          subjectId: 'all',
          search: '',
          source: 'd1'
        });
        setQuestions([]);
        setSubscriptions([]);
        setComplimentaryAccess(null);
            setPaymentRequests([]);
        setExamResults([]);
    setAdminExamResults([]);
        setAnsweredQuestions({});
        setPracticeProgressSummary({});
        setOverallPracticeProgress({ totalPublished: 0, uniqueAnswered: 0, percentage: 0 });
        setFavourites([]);
        setNotices([]);
        setUnreadNoticeCount(0);
        setAdminPackages(sortPackagesByDisplayOrder(INITIAL_PACKAGES));
        setSelectedPyqPracticeSubjectId(null);
        setActiveAttempt(null);
        setCurrentSession(null);
        setActiveScreen(prev => (prev === 'question_bank' || prev === 'favourites' ? 'landing' : prev));
        try {
          clearPersistedPracticePages();
          localStorage.removeItem('sanadprep_is_logged_in');
          localStorage.removeItem(LOCAL_STORAGE_KEY_RESULTS);
          localStorage.removeItem(LOCAL_STORAGE_KEY_ATTEMPT);
          localStorage.removeItem(LOCAL_STORAGE_KEY_ANSWERED_QUESTIONS);
          localStorage.removeItem('barprep_bd_payment_requests');
          localStorage.removeItem('barprep_bd_user_subscriptions');
          localStorage.removeItem('barprep_bd_current_session');
          localStorage.removeItem('barprep_bd_custom_questions');
          localStorage.removeItem('sanadprep_previous_questions');
        } catch (e) {}
      }
    });

    return () => unsubscribe();
  }, [language, syncAuthenticatedUserData]);

  // Lazy-load paginated D1 questions for Owner Admin views, full D1 pool for QuestionBankView, or subject slice for Practice
  useEffect(() => {
    if (!isLoggedIn || !isEmailVerified || isSessionRevoked || !currentSession) return;
    if (activeScreen === 'admin') {
      if (isVerifiedAdmin && isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser))) {
        void loadAdminQuestionsPage();
      }
    } else if (activeScreen === 'question_bank') {
      if (isVerifiedAdmin && isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser))) {
        void ensureQuestionsLoaded();
      }
    } else if (activeScreen === 'practice' && selectedSubjectForPractice) {
      void ensureSubjectQuestionsLoaded(selectedSubjectForPractice.id);
    }
  }, [
    isLoggedIn,
    isEmailVerified,
    isVerifiedAdmin,
    isSessionRevoked,
    currentSession,
    activeScreen,
    selectedSubjectForPractice,
    loadAdminQuestionsPage,
    ensureQuestionsLoaded,
    ensureSubjectQuestionsLoaded
  ]);

  // Synchronize public catalog & subject question counts with Backend API & Firestore on Mount
  useEffect(() => {
    let isMounted = true;
    async function loadDatabaseData() {
      try {
        const [
          [examsRes, packagesRes, configRes, paySettingsRes, _subjectsRes, leaderboardRes],
          subjectCountsRes
        ] = await Promise.all([
          apiFetchPublicCatalog(),
          apiFetchSubjectQuestionCounts()
        ]);

        if (isMounted && subjectCountsRes.ok && subjectCountsRes.data) {
          setSubjectQuestionCounts(subjectCountsRes.data.counts || {});
          setTotalQuestionCount(Number(subjectCountsRes.data.total || 0));
        }

        if (isMounted && examsRes.ok && examsRes.data?.exams?.length) {
          setExams(examsRes.data.exams.filter(e => !e.isDeleted));
        } else {
          const dbExams = await fetchExamsFromFirestore(false);
          if (isMounted && dbExams && dbExams.length > 0) {
            setExams(dbExams.filter(e => !e.isDeleted));
          }
        }

        if (isMounted && packagesRes.ok && packagesRes.data?.packages?.length) {
          setPackages(
            sortAndFilterPublicPackages(
              packagesRes.data.packages,
              configRes.ok ? configRes.data?.examDateConfig?.examPassPrice : undefined
            )
          );
        }
        if (isMounted && configRes.ok && configRes.data?.examDateConfig) {
          setExamDateConfig(configRes.data.examDateConfig);
        }
        if (isMounted && paySettingsRes.ok && paySettingsRes.data) {
          if (paySettingsRes.data.paymentSettings) setPaymentSettings(paySettingsRes.data.paymentSettings);
          if (paySettingsRes.data.supportSettings) setSupportSettings(paySettingsRes.data.supportSettings);
        }

        const apiLeaderboard = leaderboardRes.ok
          ? (leaderboardRes.data?.leaderboard || []).map((item, idx) =>
              toPublicLeaderboardEntry(item as unknown as Record<string, unknown>, idx + 1)
            )
          : [];
        if (isMounted && apiLeaderboard.length > 0) {
          setLeaderboardEntries(apiLeaderboard);
        }
      } catch (err) {
        console.warn('Initial catalog sync notice:', err);
      }
    }

    loadDatabaseData();
    return () => { isMounted = false; };
  }, []);

  // Sync non-sensitive UI preferences & catalog to Storage (never store answer keys, payments, or subscriptions in localStorage)
  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY_RESULTS, JSON.stringify(examResults));
    } catch (e) {}
  }, [examResults]);

  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY_LEADERBOARD, JSON.stringify(leaderboardEntries));
    } catch (e) {}
  }, [leaderboardEntries]);

  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY_PACKAGES, JSON.stringify(packages));
    } catch (e) {}
  }, [packages]);

  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY_EXAM_CONFIG, JSON.stringify(examDateConfig));
    } catch (e) {}
  }, [examDateConfig]);

  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY_PAYMENT_SETTINGS, JSON.stringify(paymentSettings));
    } catch (e) {}
  }, [paymentSettings]);

  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY_SUPPORT_SETTINGS, JSON.stringify(supportSettings));
    } catch (e) {}
  }, [supportSettings]);

  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY_EXAMS, JSON.stringify(exams));
    } catch (e) {}
  }, [exams]);

  useEffect(() => {
    if (activeAttempt) {
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY_ATTEMPT, JSON.stringify(activeAttempt));
      } catch (e) {}
    } else {
      try {
        localStorage.removeItem(LOCAL_STORAGE_KEY_ATTEMPT);
      } catch (e) {}
    }
  }, [activeAttempt]);

  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY_ANSWERED_QUESTIONS, JSON.stringify(answeredQuestions));
    } catch (e) {}
  }, [answeredQuestions]);

  // Derive Active Subscription for Current User
  const activeSubscription = useMemo(
    () =>
      isLoggedIn && currentUser.uid
        ? subscriptions.find(
            s =>
              s.userId === currentUser.uid &&
              s.status === 'active' &&
              !!s.expiresAt &&
              new Date(s.expiresAt).getTime() > Date.now()
          ) || null
        : null,
    [currentUser.uid, isLoggedIn, subscriptions]
  );

  // Keep currentUser.subscriptionStatus synced with real subscription
  useEffect(() => {
    if (!isLoggedIn || !currentUser.uid) return;
    if (activeSubscription) {
      setCurrentUser(prev => ({
        ...prev,
        subscriptionStatus: 'pro',
        subscriptionExpiresAt: activeSubscription.expiresAt,
        activePackageId: activeSubscription.packageId,
        activePackageNameBn: activeSubscription.packageNameBn,
        activePackageNameEn: activeSubscription.packageNameEn
      }));
    } else {
      const userSubs = subscriptions.filter(s => s.userId === currentUser.uid);
      const isPastExpired = userSubs.some(s => s.status === 'expired' || (!!s.expiresAt && new Date(s.expiresAt).getTime() <= Date.now()));
      setCurrentUser(prev => {
        const nextStatus = isPastExpired
          ? 'expired'
          : (prev.subscriptionStatus === 'pro' && (!prev.subscriptionExpiresAt || new Date(prev.subscriptionExpiresAt).getTime() <= Date.now()) ? 'expired' : (prev.subscriptionStatus === 'pro' ? 'pro' : 'free'));
        if (prev.subscriptionStatus !== nextStatus || (nextStatus !== 'pro' && prev.subscriptionExpiresAt !== undefined)) {
          return {
            ...prev,
            subscriptionStatus: nextStatus,
            subscriptionExpiresAt: nextStatus === 'pro' ? prev.subscriptionExpiresAt : undefined,
            activePackageId: nextStatus === 'pro' ? prev.activePackageId : undefined,
            activePackageNameBn: nextStatus === 'pro' ? prev.activePackageNameBn : undefined,
            activePackageNameEn: nextStatus === 'pro' ? prev.activePackageNameEn : undefined
          };
        }
        return prev;
      });
    }
  }, [activeSubscription, subscriptions, currentUser.uid, isLoggedIn]);

  // Helper to calculate remaining days
  const calculateDaysRemaining = (expiresAt?: string): number => {
    if (!expiresAt) return 0;
    const diff = new Date(expiresAt).getTime() - Date.now();
    return Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)));
  };



  useEffect(() => {
    if (!complimentaryAccess || complimentaryAccess.status !== 'active' || !complimentaryAccess.expiresAt) return;
    const expiresMs = Date.parse(complimentaryAccess.expiresAt);
    if (!Number.isFinite(expiresMs)) return;
    const delayMs = expiresMs - Date.now();
    if (delayMs <= 0) {
      setAccessNowMs(Date.now());
      setComplimentaryAccess(prev => (prev ? { ...prev, status: 'expired' } : prev));
      return;
    }
    const timer = window.setTimeout(() => {
      setAccessNowMs(Date.now());
      setComplimentaryAccess(prev => (prev ? { ...prev, status: 'expired' } : prev));
    }, Math.min(delayMs + 250, 2147483000));
    return () => window.clearTimeout(timer);
  }, [complimentaryAccess]);

  // Check if current user has active Pro access & explicit package capabilities
  const isOwnerAuthenticated = isLoggedIn && isVerifiedAdmin && isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser, verifiedSignInProvider));
  const activePackageObj = useMemo(
    () =>
      packages.find(
        p =>
          p.id ===
          (activeSubscription?.packageId ||
            (complimentaryAccess?.status === 'active' ? complimentaryAccess.packageId : undefined) ||
            currentUser.activePackageId)
      ) || null,
    [
      activeSubscription?.packageId,
      complimentaryAccess?.packageId,
      complimentaryAccess?.status,
      currentUser.activePackageId,
      packages
    ]
  );
  const packageAccess: PackageAccessProfile = useMemo(
    () =>
      evaluatePackageAccess({
        isOwner: isOwnerAuthenticated,
        isAuthenticated: isLoggedIn,
        activeSubscription,
        activePackageId: currentUser.activePackageId,
        packageObj: activePackageObj,
        hasActiveFallback:
          isLoggedIn &&
          !!currentUser.uid &&
          currentUser.subscriptionStatus === 'pro' &&
          !!currentUser.subscriptionExpiresAt &&
          new Date(currentUser.subscriptionExpiresAt).getTime() > accessNowMs,
        complimentaryAccess,
        nowMs: accessNowMs
      }),
    [
      activePackageObj,
      activeSubscription,
      complimentaryAccess,
      currentUser.activePackageId,
      currentUser.subscriptionExpiresAt,
      currentUser.subscriptionStatus,
      currentUser.uid,
      isLoggedIn,
      isOwnerAuthenticated,
      accessNowMs
    ]
  );
  const hasCapability = useCallback(
    (capability: PackageCapabilityKey): boolean => hasPackageCapability(packageAccess, capability),
    [packageAccess]
  );
  const isSubjectUnlocked = useCallback(
    (subjectId?: string | null): boolean => isSubjectAccessible(packageAccess, subjectId),
    [packageAccess]
  );
  const isProSubscribed = packageAccess.hasActiveAccess && packageAccess.accessLevel !== 'free';

  const openAuthGateModal = useCallback((message?: string) => {
    setAuthGateMessage(
      message || 'পরীক্ষা শুরু করতে অনুগ্রহ করে প্রথমে লগইন করুন অথবা নতুন অ্যাকাউন্ট তৈরি করুন।'
    );
    setShowAuthGate(true);
  }, []);

  const closeAuthGateModal = useCallback(() => {
    setShowAuthGate(false);
  }, []);

  const openAuthModal = useCallback((mode: 'signin' | 'signup' = 'signin') => {
    setShowAuthGate(false);
    setLoginModalInitialMode(mode);
    setShowLoginModal(true);
  }, []);

  // Refresh leaderboard strictly from sanitized Backend API /api/leaderboard
  const refreshLeaderboard = async () => {
    try {
      const apiRes = await apiFetchLeaderboard();
      if (apiRes.ok) {
        const projected = (apiRes.data?.leaderboard || []).map((item, idx) =>
          toPublicLeaderboardEntry(item as unknown as Record<string, unknown>, idx + 1)
        );
        setLeaderboardEntries(projected);
      }
    } catch (e) {
      console.warn('Leaderboard refresh error:', e);
    }
  };

  const toggleLanguage = useCallback(() => {
    setLanguage(prev => (prev === 'bn' ? 'en' : 'bn'));
  }, []);

  const t = useCallback(
    (bnText: string, enText: string) => (language === 'bn' ? bnText : enText),
    [language]
  );

  const switchRole = (role: UserRole) => {
    if (
      (role === 'admin' || role === 'question_manager') &&
      (!isVerifiedAdmin || !isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)))
    ) {
      console.warn('Unauthorized role switch attempt prevented: verified Google owner session only.');
      return;
    }
    setCurrentUser(prev => ({ ...prev, role }));
  };

  const updateUserProfile = (data: Partial<UserProfile>) => {
    // Strip protected fields from client-side profile updates
    const { role: _r, subscriptionStatus: _s, subscriptionExpiresAt: _e, uid: _u, ...safeData } = data;
    setCurrentUser(prev => ({ ...prev, ...safeData }));
  };

  // Open subscription modal with specific package pre-selected
  const openSubscriptionModal = useCallback(
    (packageId?: string) => {
      if (packageId) {
        const target = packages.find(p => p.id === packageId);
        if (target) {
          setSelectedPackageForPayment(target);
        }
      }
      setShowPaymentModal(true);
    },
    [packages]
  );

  const handleAdminUnauthorized = () => {
    setIsVerifiedAdmin(false);
    setActiveScreen('admin_login');
  };
  const handleAdminSessionRevoked = useCallback((reason: string) => {
    examBatcherRef.current?.reset();
    setApiSessionId(null);
    clearStoredActiveSession();
    setCurrentSession(null);
    setIsSessionRevoked(true);
    setSessionRevokedReason(reason);
  }, []);
  handleSessionRevokedRef.current = handleAdminSessionRevoked;

  const refreshNotices = useCallback(async () => {
    if (!auth?.currentUser || !auth.currentUser.emailVerified) return;
    const res = await apiGetStudentNotices();
    if (res.ok && res.data) {
      const nextList = res.data.notices || [];
      noticesRef.current = nextList;
      setNotices(nextList);
      setUnreadNoticeCount(
        typeof res.data.unreadCount === 'number'
          ? Math.max(0, res.data.unreadCount)
          : countUnreadNotices(nextList)
      );
    }
  }, []);

  const markNoticeRead = useCallback(async (noticeId: string) => {
    if (!auth?.currentUser || !noticeId) return;
    const { notices: nextNotices, unreadCount, changed } = applyMarkNoticeRead(
      noticesRef.current,
      noticeId
    );
    if (changed) {
      noticesRef.current = nextNotices;
      setNotices(nextNotices);
      setUnreadNoticeCount(unreadCount);
    }
    await apiMarkNoticeRead(noticeId).catch(() => undefined);
  }, []);

  const refreshAdminPackages = useCallback(async () => {
    if (!isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser))) return;
    const res = await apiAdminFetchPackages();
    if (res.ok && res.data?.packages) {
      const sorted = sortPackagesByDisplayOrder(res.data.packages);
      setAdminPackages(sorted);
      setPackages(
        sortAndFilterPublicPackages(
          sorted,
          res.data.examDateConfig?.examPassPrice ?? examDateConfig.examPassPrice
        )
      );
    }
  }, [examDateConfig.examPassPrice, getVerifiedOwnerSnapshot]);

  // Update Package (Verified Owner Admin only — Authoritative Backend API)
  const updatePackage = async (
    updated: Partial<SubscriptionPackage> & { id: string }
  ): Promise<{ success: boolean; error?: string }> => {
    const res = await executeAuthoritativeAdminApi({
      isVerifiedOwner: isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)),
      operation: () => apiAdminUpdatePackage(updated),
      onUnauthorized: handleAdminUnauthorized,
      onSessionRevoked: handleAdminSessionRevoked
    });

    if (!res.success || !res.data?.package) {
      return { success: false, error: res.error || 'প্যাকেজ আপডেট করা যায়নি।' };
    }

    const savedPkg = res.data.package;
    const nextExamPassPrice =
      savedPkg.id === 'pkg_exam_pass' ? Number(savedPkg.price) : examDateConfig.examPassPrice;

    setAdminPackages(prev => {
      const mapped = prev.some(p => p.id === savedPkg.id)
        ? prev.map(p => (p.id === savedPkg.id ? savedPkg : p))
        : [...prev, savedPkg];
      const sorted = sortPackagesByDisplayOrder(mapped);
      setPackages(sortAndFilterPublicPackages(sorted, nextExamPassPrice));
      return sorted;
    });

    if (savedPkg.id === 'pkg_exam_pass') {
      setExamDateConfig(prev => ({ ...prev, examPassPrice: Number(savedPkg.price) }));
    }

    setAuditLogs(prev => [
      {
        id: `log_${Date.now()}`,
        userId: currentUser.uid,
        userName: currentUser.name,
        action: 'UPDATE_PACKAGE',
        details: `Updated package ID ${savedPkg.id}: Price=৳${savedPkg.price}, Validity=${savedPkg.durationDays || 'exam_date'}d`,
        timestamp: new Date().toISOString()
      },
      ...prev
    ]);

    return { success: true };
  };

  // Update Package Name & Details (Verified Owner Admin only — Feature 4)
  const updatePackageDetails = async (
    id: string,
    pkg: Partial<SubscriptionPackage>
  ): Promise<{ success: boolean; error?: string }> => {
    const res = await executeAuthoritativeAdminApi({
      isVerifiedOwner: isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)),
      operation: () => apiAdminUpdatePackageDetails(id, pkg),
      onUnauthorized: handleAdminUnauthorized,
      onSessionRevoked: handleAdminSessionRevoked
    });

    if (!res.success || !res.data?.package) {
      return { success: false, error: res.error || 'প্যাকেজের তথ্য আপডেট করা যায়নি।' };
    }

    const savedPkg = res.data.package;
    const nextExamPassPrice =
      savedPkg.id === 'pkg_exam_pass' ? Number(savedPkg.price) : examDateConfig.examPassPrice;

    setAdminPackages(prev => {
      const mapped = prev.some(p => p.id === savedPkg.id)
        ? prev.map(p => (p.id === savedPkg.id ? savedPkg : p))
        : [...prev, savedPkg];
      const sorted = sortPackagesByDisplayOrder(mapped);
      setPackages(sortAndFilterPublicPackages(sorted, nextExamPassPrice));
      return sorted;
    });

    if (savedPkg.id === 'pkg_exam_pass') {
      setExamDateConfig(prev => ({ ...prev, examPassPrice: Number(savedPkg.price) }));
    }

    setAuditLogs(prev => [
      {
        id: `log_pkg_details_${Date.now()}`,
        userId: currentUser.uid,
        userName: currentUser.name,
        action: 'UPDATE_PACKAGE_DETAILS',
        details: `Updated package details for ${savedPkg.id} ("${savedPkg.nameEn}", order=${savedPkg.displayOrder ?? 0}, active=${savedPkg.isActive})`,
        timestamp: new Date().toISOString()
      },
      ...prev
    ]);

    return { success: true };
  };

  // Update Package Discount (Verified Owner Admin only — Feature 3)
  const updatePackageDiscount = async (
    id: string,
    payload: Partial<PackageDiscountConfig> & { clear?: boolean }
  ): Promise<{ success: boolean; pricingPreview?: EffectivePackagePricing; error?: string }> => {
    const res = await executeAuthoritativeAdminApi({
      isVerifiedOwner: isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)),
      operation: () => apiAdminSavePackageDiscount(id, payload),
      onUnauthorized: handleAdminUnauthorized,
      onSessionRevoked: handleAdminSessionRevoked
    });

    if (!res.success || !res.data?.package) {
      return { success: false, error: res.error || 'প্যাকেজ ডিসকাউন্ট সংরক্ষণ করা যায়নি।' };
    }

    const savedPkg = res.data.package;
    setAdminPackages(prev => {
      const mapped = prev.some(p => p.id === savedPkg.id)
        ? prev.map(p => (p.id === savedPkg.id ? savedPkg : p))
        : [...prev, savedPkg];
      const sorted = sortPackagesByDisplayOrder(mapped);
      setPackages(sortAndFilterPublicPackages(sorted, examDateConfig.examPassPrice));
      return sorted;
    });

    setAuditLogs(prev => [
      {
        id: `log_pkg_disc_${Date.now()}`,
        userId: currentUser.uid,
        userName: currentUser.name,
        action: payload.clear ? 'CLEAR_PACKAGE_DISCOUNT' : 'UPDATE_PACKAGE_DISCOUNT',
        details: payload.clear
          ? `Cleared discount for package ${savedPkg.id}`
          : `Updated discount for ${savedPkg.id}: enabled=${Boolean(savedPkg.discount?.enabled)}, finalPrice=৳${res.data?.pricingPreview?.finalPrice ?? savedPkg.price}`,
        timestamp: new Date().toISOString()
      },
      ...prev
    ]);

    return { success: true, pricingPreview: res.data.pricingPreview };
  };

  // Update Exam Date Configuration & Apply Policy (Verified Owner Admin only — Authoritative Backend API)
  const updateExamDateConfig = async (
    config: Partial<ExamDateConfig>
  ): Promise<{ success: boolean; error?: string }> => {
    const res = await executeAuthoritativeAdminApi({
      isVerifiedOwner: isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)),
      operation: () => apiAdminUpdateExamConfig(config),
      onUnauthorized: handleAdminUnauthorized,
      onSessionRevoked: handleAdminSessionRevoked
    });

    if (!res.success || !res.data?.examDateConfig) {
      return { success: false, error: res.error || 'পরীক্ষার তারিখ কনফিগারেশন সংরক্ষণ করা যায়নি।' };
    }

    const savedConfig = res.data.examDateConfig;
    const affectedCount = res.data.affectedSubscribers ?? 0;
    setExamDateConfig(savedConfig);

    if (savedConfig.examPassPrice !== undefined) {
      setPackages(prev =>
        prev.map(p => (p.id === 'pkg_exam_pass' ? { ...p, price: Number(savedConfig.examPassPrice) } : p))
      );
    }

    if (savedConfig.examDatePolicy === 'extend_all' && savedConfig.targetExamDate) {
      const targetIso = savedConfig.targetExamDate;
      const parsedTargetMs = Date.parse(targetIso);
      if (Number.isFinite(parsedTargetMs)) {
        setSubscriptions(prev =>
          prev.map(sub => {
            if (sub.packageId === 'pkg_exam_pass' && sub.status === 'active') {
              return {
                ...sub,
                expiresAt: new Date(parsedTargetMs).toISOString(),
                targetExamDateSnapshot: targetIso
              };
            }
            return sub;
          })
        );
      }
    }

    setAuditLogs(prev => [
      {
        id: `log_${Date.now()}`,
        userId: currentUser.uid,
        userName: currentUser.name,
        action: 'UPDATE_EXAM_DATE_CONFIG',
        details: `Exam Date set to ${savedConfig.targetExamDate || 'Unannounced'} (${savedConfig.timezone}). Policy: ${savedConfig.examDatePolicy}. Affected active subscribers: ${affectedCount}`,
        timestamp: new Date().toISOString()
      },
      ...prev
    ]);

    return { success: true };
  };

  const updatePaymentSettings = async (
    settings: Partial<PaymentSettings>
  ): Promise<{ success: boolean; error?: string }> => {
    const res = await executeAuthoritativeAdminApi({
      isVerifiedOwner: isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)),
      operation: () => apiAdminUpdatePaymentSettings(settings),
      onUnauthorized: handleAdminUnauthorized,
      onSessionRevoked: handleAdminSessionRevoked
    });

    if (!res.success || !res.data?.paymentSettings) {
      return { success: false, error: res.error || 'পেমেন্ট সেটিংস সংরক্ষণ করা যায়নি।' };
    }

    const savedPayment = res.data.paymentSettings;
    setPaymentSettings(savedPayment);
    if (res.data.supportSettings) {
      setSupportSettings(res.data.supportSettings);
    }

    setAuditLogs(prev => [
      {
        id: `log_${Date.now()}`,
        userId: currentUser.uid,
        userName: currentUser.name,
        action: 'UPDATE_PAYMENT_SETTINGS',
        details: `Updated Payment Numbers: bKash: ${savedPayment.bkashNumber}, Nagad: ${savedPayment.nagadNumber}`,
        timestamp: new Date().toISOString()
      },
      ...prev
    ]);

    return { success: true };
  };

  const updateSupportSettings = async (
    settings: Partial<SupportContactSettings>
  ): Promise<{ success: boolean; error?: string }> => {
    const res = await executeAuthoritativeAdminApi({
      isVerifiedOwner: isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)),
      operation: () => apiAdminUpdateSupportSettings(settings),
      onUnauthorized: handleAdminUnauthorized,
      onSessionRevoked: handleAdminSessionRevoked
    });

    if (!res.success || !res.data?.supportSettings) {
      return { success: false, error: res.error || 'সাপোর্ট সেটিংস সংরক্ষণ করা যায়নি।' };
    }

    const savedSupport = res.data.supportSettings;
    setSupportSettings(savedSupport);
    setPaymentSettings(prev => ({
      ...prev,
      whatsappNumber: savedSupport.whatsappNumber,
      whatsappMessage: savedSupport.whatsappMessage
    }));

    setAuditLogs(prev => [
      {
        id: `log_${Date.now()}`,
        userId: currentUser.uid,
        userName: currentUser.name,
        action: 'UPDATE_SUPPORT_SETTINGS',
        details: `Updated WhatsApp Support: ${savedSupport.whatsappNumber}`,
        timestamp: new Date().toISOString()
      },
      ...prev
    ]);

    return { success: true };
  };

  // Single Active Session Simulation (Account sharing protection test)
  const simulateConcurrentLogin = () => {
    setIsSessionRevoked(true);
    setSessionRevokedReason('একই অ্যাকাউন্ট অন্য ডিভাইস বা ব্রাউজার থেকে লগইন করা হয়েছে। নিরাপত্তা বিধির কারণে আপনার পূর্ববর্তী সেশনটি বন্ধ করা হয়েছে। (Multi-device account sharing protection triggered)');
    if (currentSession) {
      setCurrentSession(prev => prev ? { ...prev, status: 'revoked' } : null);
    }
    setAuditLogs(prev => [
      {
        id: `log_${Date.now()}`,
        userId: currentUser.uid,
        userName: currentUser.name,
        action: 'CONCURRENT_SESSION_DETECTED',
        details: 'Active session revoked due to concurrent login detected from another client.',
        timestamp: new Date().toISOString()
      },
      ...prev
    ]);
  };

  const recoverSession = async (): Promise<boolean> => {
    if (!auth?.currentUser) return false;
    const res = await apiCreateSession(
      currentUser.name || auth.currentUser.displayName || undefined,
      typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 80) : 'Web Browser'
    );
    if (!res.ok || !res.data?.success) {
      return false;
    }
    setApiSessionId(res.data.sessionId);
    writeStoredActiveSession(auth.currentUser.uid, res.data.sessionId);
    setCurrentSession(res.data.session);
    setIsSessionRevoked(false);
    setSessionRevokedReason('');
    setAuditLogs(prev => [
      {
        id: `log_${Date.now()}`,
        userId: currentUser.uid,
        userName: currentUser.name,
        action: 'SESSION_RECOVERED',
        details: `Single active session re-established: ${res.data!.sessionId}.`,
        timestamp: new Date().toISOString()
      },
      ...prev
    ]);
    return true;
  };

  const refreshProfileAggregate = useCallback(async (): Promise<StudentProfileAggregate | null> => {
    if (!auth?.currentUser) return null;
    const res = await apiFetchProfile();
    if (!res.ok || !res.data?.profile) return null;
    const prof = res.data.profile;
    setProfileAggregate(prof);
    if (prof.trialModelTests) setTrialModelTestStatus(prof.trialModelTests);
    if (prof.syllabusProgress) setSyllabusProgress(prof.syllabusProgress);
    setCurrentUser(prev => ({
      ...prev,
      studentId: prof.studentId,
      name: prof.name || prev.name,
      phone: prof.phone ?? prev.phone,
      ...(prof.photoUrl ? { photoUrl: prof.photoUrl, avatarUrl: prof.photoUrl } : {}),
      registeredAt: prof.registeredAt || prev.registeredAt
    }));
    return prof;
  }, []);

  const updateStudentProfile = useCallback(
    async (payload: { name?: string; phone?: string; photoUrl?: string }) => {
      const res = await apiUpdateProfile(payload);
      if (!res.ok || !res.data?.profile) {
        return {
          success: false,
          error: res.message || 'প্রোফাইল আপডেট করা যায়নি।'
        };
      }
      const prof = res.data.profile;
      setProfileAggregate(prof);
      if (prof.trialModelTests) setTrialModelTestStatus(prof.trialModelTests);
      if (prof.syllabusProgress) setSyllabusProgress(prof.syllabusProgress);
      setCurrentUser(prev => ({
        ...prev,
        studentId: prof.studentId,
        name: prof.name || prev.name,
        phone: prof.phone ?? prev.phone,
        ...(prof.photoUrl ? { photoUrl: prof.photoUrl, avatarUrl: prof.photoUrl } : {}),
        registeredAt: prof.registeredAt || prev.registeredAt
      }));
      return { success: true, profile: prof };
    },
    []
  );

  const refreshTrialModelTestStatus = useCallback(async (): Promise<TrialModelTestStatus | null> => {
    if (!auth?.currentUser) return null;
    const res = await apiFetchFreeModelTestStatus();
    if (!res.ok || !res.data?.status) return null;
    setTrialModelTestStatus(res.data.status);
    return res.data.status;
  }, []);

  const refreshSyllabusProgress = useCallback(async (): Promise<SyllabusProgressDashboard | null> => {
    if (!auth?.currentUser) return null;
    setSyllabusLoading(true);
    try {
      const res = await apiFetchSyllabusProgress();
      if (res.ok && res.data?.dashboard) {
        setSyllabusProgress(res.data.dashboard);
        return res.data.dashboard;
      }
      return null;
    } finally {
      setSyllabusLoading(false);
    }
  }, []);

  const toggleSyllabusCompletion = useCallback(
    async (params: {
      entityType: SyllabusEntityType;
      entityId: string;
      completed: boolean;
    }) => {
      const res = await apiToggleSyllabusCompletion(params);
      if (!res.ok || !res.data?.dashboard) {
        if (res.code === 'SUBSCRIPTION_REQUIRED' || res.code === 'SUBJECT_LOCKED_IN_FREE_TOUR') {
          openSubscriptionModal(packages[0]?.id);
        }
        return {
          success: false,
          error: res.message || 'সিলেবাস অগ্রগতি আপডেট করা যায়নি।'
        };
      }
      setSyllabusProgress(res.data.dashboard);
      return { success: true, dashboard: res.data.dashboard };
    },
    [packages]
  );

  const refreshSessionSubscription = useCallback(async (): Promise<UserSubscription | null> => {
    if (!auth?.currentUser) return null;
    const statusRes = await apiCheckSessionStatus();
    if (!statusRes.ok || !statusRes.data) return null;
    if (statusRes.data.complimentaryAccess !== undefined) {
      setComplimentaryAccess(statusRes.data.complimentaryAccess ?? null);
    }
    if (statusRes.data.trialModelTestStatus) {
      setTrialModelTestStatus(statusRes.data.trialModelTestStatus);
    }
    const sub = statusRes.data.activeSubscription ?? null;
    if (sub) {
      setSubscriptions(prev => {
        const exists = prev.some(item => item.id === sub.id);
        return exists ? prev.map(item => (item.id === sub.id ? sub : item)) : [sub, ...prev];
      });
      setCurrentUser(prev => ({
        ...prev,
        subscriptionStatus: 'pro',
        subscriptionExpiresAt: sub.expiresAt,
        activePackageId: sub.packageId,
        activePackageNameBn: sub.packageNameBn,
        activePackageNameEn: sub.packageNameEn
      }));
    }
    return sub;
  }, []);

  const currentExamForAttempt = activeAttempt 
    ? (exams.find(e => e.id === activeAttempt.examId) || null)
    : null;

  // Start exam via server-authoritative /api/exams/start with subscription & token verification
  const startExam = async (examId: string): Promise<{ success: boolean; reason?: string }> => {
    setExamLaunchError(null);

    if (isSessionRevoked || (currentSession && currentSession.status === 'revoked')) {
      const msg = 'সেশনটি অন্য ডিভাইস থেকে ব্যবহারের কারণে বন্ধ করা হয়েছে। অনুগ্রহ করে পুনরায় লগইন করুন।';
      setExamLaunchError(msg);
      return { success: false, reason: msg };
    }

    if (!isLoggedIn || !auth?.currentUser) {
      const msg = language === 'bn'
        ? 'পরীক্ষা শুরু করতে অনুগ্রহ করে প্রথমে লগইন করুন অথবা নতুন অ্যাকাউন্ট তৈরি করুন।'
        : 'Please sign in or create an account to start an exam.';
      setExamLaunchError(msg);
      openAuthGateModal('পরীক্ষা শুরু করতে অনুগ্রহ করে প্রথমে লগইন করুন অথবা নতুন অ্যাকাউন্ট তৈরি করুন।');
      return { success: false, reason: msg };
    }

    const exam = exams.find(e => e.id === examId);
    const isOwnerStarting = isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth.currentUser));
    if (exam) {
      if (exam.isDeleted || (exam.type as string) === 'free_demo') {
        const msg = 'এই মডেল টেস্টটি আর উপলব্ধ নেই।';
        setExamLaunchError(msg);
        return { success: false, reason: msg };
      }
      if (!isOwnerStarting) {
        const launchCheck = hasExamLaunchAccess(packageAccess, exam, trialModelTestStatus);
        if (!launchCheck.allowed) {
          if (launchCheck.reason === 'SUBJECT_LOCKED_IN_FREE_TOUR') {
            openSubscriptionModal(packages[0]?.id);
            return {
              success: false,
              reason: getSubjectAccessDenialMessage(exam.subjectId, language, packageAccess.accessLevel === 'free')
            };
          }
          if (launchCheck.reason === 'TRIAL_MODEL_TEST_LIMIT_REACHED') {
            const msg = language === 'bn'
              ? `ফ্রি অ্যাকাউন্টে সর্বোচ্চ ${trialModelTestStatus?.maxAttempts ?? 3}টি মডেল টেস্টের সীমা পূর্ণ হয়েছে। পরবর্তী মডেল টেস্ট আনলক করতে পেইড সাবস্ক্রিপশন গ্রহণ করুন।`
              : `You have completed all ${trialModelTestStatus?.maxAttempts ?? 3} free Model Tests. Please upgrade to a paid subscription to unlock all Model Tests.`;
            setExamLaunchError(msg);
            openSubscriptionModal(packages[0]?.id);
            return { success: false, reason: msg };
          }
          openSubscriptionModal(packages[0]?.id);
          return {
            success: false,
            reason: getPackageAccessDenialMessage('fullMock', language, isProSubscribed)
          };
        }
      }
      if (exam.isActive === false && !isOwnerStarting) {
        const msg = 'এই মডেল টেস্টটি এখনো চালু করা হয়নি। অ্যাডমিন কর্তৃক নির্ধারিত দিনে পরীক্ষাটি চালু করা হবে।';
        setExamLaunchError(msg);
        return { success: false, reason: msg };
      }
      if (exam.type === 'custom_test' && !isOwnerStarting) {
        const msg = 'অননুমোদিত: অ্যাডমিন ছাড়া কেউ কাস্টম টেস্ট নিতে পারবেন না।';
        setExamLaunchError(msg);
        return { success: false, reason: msg };
      }
      if (
        exam.type === 'full_mock' &&
        !isOwnerStarting &&
        examResults.some(r => r.examId === exam.id)
      ) {
        const msg =
          language === 'bn'
            ? 'এই মডেল টেস্টটি আপনি ইতিমধ্যে একবার দিয়েছেন। প্রতিটি মডেল টেস্টে সর্বোচ্চ ১ বার অংশগ্রহণ করা যায়।'
            : 'You have already attempted this Model Test. Only 1 attempt is allowed per student.';
        setExamLaunchError(msg);
        return { success: false, reason: msg };
      }
    }

    const res = await apiStartExam(examId, currentUser.name);
    if (!res.ok || !res.data?.success) {
      if (
        res.code === 'SUBSCRIPTION_REQUIRED' ||
        res.code === 'SUBJECT_LOCKED_IN_FREE_TOUR' ||
        res.code === 'TRIAL_MODEL_TEST_LIMIT_REACHED'
      ) {
        openSubscriptionModal(packages[0]?.id);
      } else if (res.code === 'SESSION_REVOKED') {
        setIsSessionRevoked(true);
        setSessionRevokedReason(res.message || 'Session revoked');
      } else if (res.code === 'MODEL_TEST_ALREADY_ATTEMPTED') {
        if (activeAttemptRef.current?.examId === examId) {
          examBatcherRef.current?.reset();
          activeAttemptRef.current = null;
          setActiveAttempt(null);
          setActiveScreen('dashboard');
        }
        void apiFetchExamResults().then(r => {
          if (r.ok && r.data?.results) {
            setExamResults(r.data.results);
          }
        });
      } else if (res.status === 401) {
        setShowLoginModal(true);
      }
      const errReason = res.message || 'পরীক্ষা শুরু করা যায়নি।';
      setExamLaunchError(errReason);
      return { success: false, reason: errReason };
    }

    const { attempt, exam: serverExam, questions: serverQuestions } = res.data;
    void refreshTrialModelTestStatus();

    // Merge sanitized exam questions into questions state without exposing keys
    if (Array.isArray(serverQuestions) && serverQuestions.length > 0) {
      setQuestions(prev => {
        const map = new Map<string, Question>();
        prev.forEach(q => map.set(q.id, q));
        serverQuestions.forEach(sq => {
          const existing = map.get(sq.id);
          // Preserve admin-held keys only if already loaded for verified owner; otherwise keep sanitized question
          map.set(sq.id, existing && isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)) ? { ...sq, ...existing } : sq);
        });
        return Array.from(map.values());
      });
    }

    setExams(prev => {
      const exists = prev.some(e => e.id === serverExam.id);
      if (exists) return prev.map(e => (e.id === serverExam.id ? serverExam : e));
      return [serverExam, ...prev];
    });

    examBatcherRef.current?.reset();
    activeAttemptRef.current = attempt;
    setActiveAttempt(attempt);
    setActiveScreen('exam');

    setAuditLogs(prev => [
      {
        id: `log_${Date.now()}`,
        userId: auth.currentUser!.uid,
        userName: currentUser.name,
        action: 'START_EXAM',
        details: `Started authoritative exam "${serverExam.titleEn}" (${attempt.id})`,
        timestamp: new Date().toISOString()
      },
      ...prev
    ]);

    return { success: true };
  };

  // Create & Start Custom Model Test directly from Question Bank (Owner Admin Only)
  const createAndStartCustomExam = async (config: {
    titleBn?: string;
    titleEn?: string;
    durationMinutes: number;
    questionIds: string[];
    negativeMarkRatio?: number;
  }): Promise<{ success: boolean; examId?: string; reason?: string }> => {
    if (!isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser))) {
      return {
        success: false,
        reason: 'অননুমোদিত: অ্যাডমিন ছাড়া কেউ কাস্টম টেস্ট তৈরি বা পরিচালনা করতে পারবে না।'
      };
    }

    if (isSessionRevoked || (currentSession && currentSession.status === 'revoked')) {
      return {
        success: false,
        reason: 'সেশনটি অন্য ডিভাইস থেকে ব্যবহারের কারণে বন্ধ করা হয়েছে। অনুগ্রহ করে পুনরায় লগইন করুন।'
      };
    }

    if (!config.questionIds || config.questionIds.length === 0) {
      return {
        success: false,
        reason: 'কোনো প্রশ্ন নির্বাচন করা হয়নি।'
      };
    }

    const testId = `exam_custom_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const titleBn = config.titleBn || `কাস্টম মডেল টেস্ট (${config.questionIds.length} টি প্রশ্ন)`;
    const titleEn = config.titleEn || `Custom Model Test (${config.questionIds.length} MCQs)`;

    const newCustomExam: Exam = {
      id: testId,
      titleBn,
      titleEn,
      descriptionBn: `প্রশ্ন সম্ভার থেকে তৈরিকৃত কাস্টম মডেল টেস্ট। প্রশ্ন সংখ্যা: ${config.questionIds.length}টি, সময়: ${config.durationMinutes} মিনিট। নেগেটিভ মার্কিং: ${config.negativeMarkRatio ?? 0.25}।`,
      descriptionEn: `Custom mock test curated from the question repository. Questions: ${config.questionIds.length}, Duration: ${config.durationMinutes} mins. Negative mark: ${config.negativeMarkRatio ?? 0.25}.`,
      type: 'custom_test',
      durationMinutes: config.durationMinutes,
      totalMarks: config.questionIds.length,
      passThresholdPercentage: 50,
      questionIds: config.questionIds,
      isPaid: true,
      isActive: true,
      published: true,
      releaseExplanationsImmediately: true,
      negativeMarkRatio: config.negativeMarkRatio ?? 0.25,
      positiveMarkRatio: 1.0,
      createdAt: new Date().toISOString()
    };

    const saveRes = await executeAuthoritativeAdminApi({
      isVerifiedOwner: isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)),
      operation: () => apiAdminSaveExam(newCustomExam),
      onUnauthorized: handleAdminUnauthorized,
      onSessionRevoked: handleAdminSessionRevoked
    });

    if (!saveRes.success || !saveRes.data?.exam) {
      return {
        success: false,
        reason: saveRes.error || 'কাস্টম মডেল টেস্ট ব্যাকএন্ডে সংরক্ষণ করা যায়নি।'
      };
    }

    const persistedExam = saveRes.data.exam;
    setExams(prev => [persistedExam, ...prev]);

    const startRes = await startExam(persistedExam.id);
    if (!startRes.success) {
      return { success: false, reason: startRes.reason };
    }
    return { success: true, examId: persistedExam.id };
  };

  useEffect(() => {
    activeAttemptRef.current = activeAttempt;
  }, [activeAttempt]);

  // Flush pending exam answers safely when tab loses visibility or hides
  useEffect(() => {
    if (!activeAttempt || activeAttempt.status !== 'in_progress') return;
    const attemptId = activeAttempt.id;
    const handleFlush = () => {
      if (document.visibilityState === 'hidden') {
        void examBatcherRef.current?.flush(attemptId);
      }
    };
    const handlePageHide = () => {
      void examBatcherRef.current?.flush(attemptId);
    };
    document.addEventListener('visibilitychange', handleFlush);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleFlush);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [activeAttempt?.id, activeAttempt?.status]);

  const saveActiveAnswer = (questionId: string, optionIndex: number) => {
    if (isSessionRevoked || isSubmittingExam) return;
    const prev = activeAttemptRef.current;
    if (!prev || prev.status !== 'in_progress') return;

    if (prev.answers[questionId] !== undefined) return;
    const nextAnswers = { ...prev.answers, [questionId]: optionIndex };
    const nextAttempt: ExamAttempt = {
      ...prev,
      answers: nextAnswers,
      lastSavedAt: new Date().toISOString()
    };
    activeAttemptRef.current = nextAttempt;
    setActiveAttempt(nextAttempt);

    examBatcherRef.current?.enqueue({
      attemptId: nextAttempt.id,
      answers: nextAttempt.answers,
      flaggedQuestionIds: nextAttempt.flaggedQuestionIds,
      currentQuestionIndex: nextAttempt.currentQuestionIndex
    });
  };

  const clearActiveAnswer = (questionId: string) => {
    if (isSessionRevoked || isSubmittingExam) return;
    const prev = activeAttemptRef.current;
    if (!prev || prev.status !== 'in_progress') return;

    const updatedAnswers = { ...prev.answers };
    delete updatedAnswers[questionId];
    const nextAttempt: ExamAttempt = {
      ...prev,
      answers: updatedAnswers,
      lastSavedAt: new Date().toISOString()
    };
    activeAttemptRef.current = nextAttempt;
    setActiveAttempt(nextAttempt);

    examBatcherRef.current?.enqueue({
      attemptId: nextAttempt.id,
      answers: nextAttempt.answers,
      flaggedQuestionIds: nextAttempt.flaggedQuestionIds,
      currentQuestionIndex: nextAttempt.currentQuestionIndex
    });
  };

  const toggleFlagQuestion = (questionId: string) => {
    if (isSessionRevoked || isSubmittingExam) return;
    const prev = activeAttemptRef.current;
    if (!prev || prev.status !== 'in_progress') return;

    const exists = prev.flaggedQuestionIds.includes(questionId);
    const flagged = exists
      ? prev.flaggedQuestionIds.filter(id => id !== questionId)
      : [...prev.flaggedQuestionIds, questionId];
    const nextAttempt: ExamAttempt = {
      ...prev,
      flaggedQuestionIds: flagged,
      lastSavedAt: new Date().toISOString()
    };
    activeAttemptRef.current = nextAttempt;
    setActiveAttempt(nextAttempt);

    examBatcherRef.current?.enqueue({
      attemptId: nextAttempt.id,
      answers: nextAttempt.answers,
      flaggedQuestionIds: nextAttempt.flaggedQuestionIds,
      currentQuestionIndex: nextAttempt.currentQuestionIndex
    });
  };

  const updateActiveAttemptQuestionIndex = useCallback(
    (questionIndex: number) => {
      if (isSessionRevoked || isSubmittingExam) return;
      const prev = activeAttemptRef.current;
      if (!prev || prev.status !== 'in_progress') return;
      const safeIndex = Math.max(0, Math.floor(questionIndex));
      if (prev.currentQuestionIndex === safeIndex) return;

      const nextAttempt: ExamAttempt = {
        ...prev,
        currentQuestionIndex: safeIndex,
        lastSavedAt: new Date().toISOString()
      };
      activeAttemptRef.current = nextAttempt;
      setActiveAttempt(nextAttempt);

      examBatcherRef.current?.enqueue({
        attemptId: nextAttempt.id,
        answers: nextAttempt.answers,
        flaggedQuestionIds: nextAttempt.flaggedQuestionIds,
        currentQuestionIndex: nextAttempt.currentQuestionIndex
      });
    },
    [isSessionRevoked, isSubmittingExam]
  );

  // Authoritative server-side exam submission & scoring (NO client-side score calculation)
  const submitExamAttempt = async (isAutoTimeout = false): Promise<ExamResult | null> => {
    const targetAttempt = activeAttemptRef.current || activeAttempt;
    if (!targetAttempt || targetAttempt.status !== 'in_progress' || isSubmittingExam) {
      return null;
    }

    if (isSessionRevoked) {
      setExamLaunchError('আপনার সেশনটি অন্য ডিভাইস থেকে ব্যবহারের কারণে বন্ধ করা হয়েছে। উত্তর জমা নেওয়া সম্ভব নয়।');
      return null;
    }

    if (isBrowserOffline()) {
      setExamLaunchError(buildOfflineActionMessage('exam_submit', isAutoTimeout));
      return null;
    }

    setIsSubmittingExam(true);
    try {
      await examBatcherRef.current?.flush(targetAttempt.id);
      const latestAttempt = activeAttemptRef.current || targetAttempt;

      const res = await apiSubmitExam(latestAttempt.id, latestAttempt.answers, isAutoTimeout);
      if (!res.ok || !res.data?.success || !res.data.result) {
        if (res.code === 'ALREADY_SUBMITTED') {
          examBatcherRef.current?.markSubmitted(latestAttempt.id);
        } else if (res.code === 'SESSION_REVOKED') {
          handleAdminSessionRevoked(
            res.message || 'একই অ্যাকাউন্ট অন্য ডিভাইস থেকে লগইন করা হয়েছে। উত্তর জমা নেওয়া সম্ভব নয়।'
          );
        }
        const errMsg =
          isBrowserOffline() || res.status === 0 || res.code === 'NETWORK_ERROR'
            ? buildOfflineActionMessage('exam_submit', isAutoTimeout)
            : res.message || 'পরীক্ষা জমা দিতে সমস্যা হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।';
        setExamLaunchError(errMsg);
        return null;
      }

      const { result: serverResult, leaderboardEntry } = res.data;

      examBatcherRef.current?.markSubmitted(latestAttempt.id);
      activeAttemptRef.current = null;
      setActiveAttempt(null);
      setExamResults(prev => [serverResult, ...prev.filter(r => r.id !== serverResult.id)]);

      if (leaderboardEntry) {
        const publicEntry = toPublicLeaderboardEntry(
          leaderboardEntry as unknown as Record<string, unknown>
        );
        setLeaderboardEntries(prev => {
          const filtered = prev.filter(
            item =>
              !(
                item.studentName === publicEntry.studentName &&
                item.examTitleEn === publicEntry.examTitleEn &&
                item.completedAt === publicEntry.completedAt
              )
          );
          const list = [...filtered, publicEntry];
          list.sort((a, b) => b.score - a.score || a.timeSpentSeconds - b.timeSpentSeconds);
          return list.map((item, idx) => ({ ...item, rank: idx + 1 }));
        });
      }

      try {
        localStorage.removeItem(LOCAL_STORAGE_KEY_ATTEMPT);
      } catch (e) {}

      setActiveResult(serverResult);
      setActiveScreen('result', { replaceHistory: true });
      void refreshTrialModelTestStatus();

      setAuditLogs(prev => [
        {
          id: `log_${Date.now()}`,
          userId: serverResult.userId,
          userName: serverResult.studentName,
          action: isAutoTimeout ? 'EXAM_TIMED_OUT' : 'SUBMIT_EXAM',
          details: `Server evaluated "${serverResult.examTitleEn}": ${serverResult.finalScore}/${serverResult.totalQuestions} (${serverResult.percentage}%)`,
          timestamp: serverResult.submittedAt
        },
        ...prev
      ]);

      return serverResult;
    } finally {
      setIsSubmittingExam(false);
    }
  };

  const viewResult = (resultId: string) => {
    const res = examResults.find(r => r.id === resultId);
    if (res) {
      setActiveResult(res);
      setActiveScreen('result');
    }
  };

  const startSubjectPractice = (subjectId: string): { success: boolean; reason?: string } => {
    if (!isLoggedIn || !auth?.currentUser) {
      openAuthGateModal('পরীক্ষা শুরু করতে অনুগ্রহ করে প্রথমে লগইন করুন অথবা নতুন অ্যাকাউন্ট তৈরি করুন।');
      return {
        success: false,
        reason: 'পরীক্ষা শুরু করতে অনুগ্রহ করে প্রথমে লগইন করুন অথবা নতুন অ্যাকাউন্ট তৈরি করুন।'
      };
    }

    if (!hasCapability('subjectPractice')) {
      const targetPkg = packages.find(p => p.id === 'pkg_monthly') || packages[0];
      openSubscriptionModal(targetPkg?.id);
      return {
        success: false,
        reason: getPackageAccessDenialMessage('subjectPractice', language, isProSubscribed)
      };
    }

    if (!isSubjectUnlocked(subjectId)) {
      const targetPkg = packages.find(p => p.id === 'pkg_monthly') || packages[0];
      openSubscriptionModal(targetPkg?.id);
      return {
        success: false,
        reason: getSubjectAccessDenialMessage(subjectId, language, packageAccess.accessLevel === 'free')
      };
    }

    const sub = subjects.find(s => s.id === subjectId);
    if (sub) {
      setSelectedSubjectForPractice(sub);
      setActiveScreen('practice');
      return { success: true };
    }
    return { success: false, reason: 'Subject not found' };
  };

  const startPreviousYearPractice = (subjectId?: string) => {
    if (!isLoggedIn || !auth?.currentUser) {
      openAuthGateModal('পরীক্ষা শুরু করতে অনুগ্রহ করে প্রথমে লগইন করুন অথবা নতুন অ্যাকাউন্ট তৈরি করুন।');
      return;
    }
    if (subjectId && subjectId !== 'all' && !isSubjectUnlocked(subjectId)) {
      const targetPkg = packages.find(p => p.id === 'pkg_monthly') || packages[0];
      openSubscriptionModal(targetPkg?.id);
      return;
    }
    setSelectedPyqPracticeSubjectId(subjectId || 'all');
    setActiveScreen('previous_year_practice');
  };

  const recordQuestionAnswer = useCallback(
    (
      questionId: string,
      subjectId: string,
      selectedOption: number,
      isCorrect: boolean,
      feedback?: {
        correctOptionIndex?: number;
        explanationBn?: string;
        explanationEn?: string;
        legalReference?: string;
      }
    ) => {
      const resolvedUid = auth?.currentUser?.uid || currentUser.uid || undefined;
      setAnsweredQuestions(prev => {
        const existing = prev[questionId];
        return {
          ...prev,
          [questionId]: {
            questionId,
            subjectId: subjectId || existing?.subjectId || '',
            selectedOption,
            isCorrect,
            ...(feedback?.correctOptionIndex !== undefined
              ? { correctOptionIndex: feedback.correctOptionIndex }
              : existing?.correctOptionIndex !== undefined
                ? { correctOptionIndex: existing.correctOptionIndex }
                : {}),
            ...(feedback?.explanationBn !== undefined
              ? { explanationBn: feedback.explanationBn }
              : existing?.explanationBn !== undefined
                ? { explanationBn: existing.explanationBn }
                : {}),
            ...(feedback?.explanationEn !== undefined
              ? { explanationEn: feedback.explanationEn }
              : existing?.explanationEn !== undefined
                ? { explanationEn: existing.explanationEn }
                : {}),
            ...(feedback?.legalReference !== undefined
              ? { legalReference: feedback.legalReference }
              : existing?.legalReference !== undefined
                ? { legalReference: existing.legalReference }
                : {}),
            ...(resolvedUid ? { userId: resolvedUid } : existing?.userId ? { userId: existing.userId } : {}),
            timestamp: new Date().toISOString()
          }
        };
      });
    },
    [currentUser.uid]
  );

  const refreshPracticeProgress = useCallback(async () => {
    if (!isLoggedIn || !auth?.currentUser || !auth.currentUser.emailVerified) return;
    const res = await apiFetchPracticeProgress();
    if (res.ok && res.data) {
      const map: Record<string, SubjectPracticeProgressSummary> = {};
      for (const item of res.data.subjects || []) {
        map[item.subjectId] = item;
      }
      setPracticeProgressSummary(map);
      setOverallPracticeProgress(
        res.data.overall || { totalPublished: 0, uniqueAnswered: 0, percentage: 0 }
      );
    }
  }, [isLoggedIn]);

  const restartPracticeCycle = useCallback(
    async (subjectId: string): Promise<{ success: boolean; error?: string }> => {
      if (!isLoggedIn || !auth?.currentUser) {
        openAuthGateModal();
        return { success: false, error: 'অনুগ্রহ করে প্রথমে লগইন করুন।' };
      }
      if (!hasCapability('subjectPractice')) {
        openSubscriptionModal(packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id);
        return {
          success: false,
          error: getPackageAccessDenialMessage('subjectPractice', language, isProSubscribed)
        };
      }
      if (!isSubjectUnlocked(subjectId)) {
        openSubscriptionModal(packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id);
        return {
          success: false,
          error: getSubjectAccessDenialMessage(subjectId, language, packageAccess.accessLevel === 'free')
        };
      }
      const res = await apiRestartPracticeCycle(subjectId);
      if (!res.ok || !res.data?.success) {
        return { success: false, error: res.message || 'নতুন করে অনুশীলন শুরু করা যায়নি।' };
      }
      await refreshPracticeProgress();
      return { success: true };
    },
    [hasCapability, isLoggedIn, isProSubscribed, isSubjectUnlocked, language, openAuthGateModal, openSubscriptionModal, packageAccess.accessLevel, packages, refreshPracticeProgress]
  );

  const checkPracticeAnswer = useCallback(
    async (questionId: string, selectedOption: number, options?: { silent?: boolean }) => {
      if (!isLoggedIn || !auth?.currentUser) {
        if (!options?.silent) {
          openAuthGateModal();
        }
        return { success: false, error: 'অনুগ্রহ করে প্রথমে লগইন করুন।' };
      }
      const res = await apiCheckPracticeAnswer(questionId, selectedOption);
      if (!res.ok || !res.data?.success) {
        if (!options?.silent) {
          if (res.code === 'SUBSCRIPTION_REQUIRED') {
            openSubscriptionModal(packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id);
          } else if (res.code === 'SESSION_REVOKED') {
            handleAdminSessionRevoked(res.message || 'সেশনটি অন্য ডিভাইস থেকে ব্যবহারের কারণে বন্ধ করা হয়েছে।');
          }
        }
        return { success: false, error: res.message || 'উত্তর যাচাই করা যায়নি।' };
      }
      const targetQ = questions.find(q => q.id === questionId);
      const resolvedSubjectId = res.data.subjectId || targetQ?.subjectId || '';
      recordQuestionAnswer(questionId, resolvedSubjectId, selectedOption, res.data.isCorrect, {
        correctOptionIndex: res.data.correctOptionIndex,
        explanationBn: res.data.explanationBn,
        explanationEn: res.data.explanationEn,
        legalReference: res.data.legalReference
      });
      if (res.data.subjectProgress) {
        const sp = res.data.subjectProgress;
        setPracticeProgressSummary(prev => {
          const next = { ...prev, [sp.subjectId]: sp };
          const allValues = Object.values(next);
          const totalPublished = allValues.reduce((sum, item) => sum + Number(item.totalPublished || 0), 0);
          const uniqueAnswered = allValues.reduce((sum, item) => sum + Number(item.uniqueAnswered || 0), 0);
          setOverallPracticeProgress({
            totalPublished,
            uniqueAnswered,
            percentage: totalPublished > 0 ? Math.min(100, Math.round((uniqueAnswered / totalPublished) * 100)) : 0
          });
          return next;
        });
      }
      return {
        success: true,
        isCorrect: res.data.isCorrect,
        correctOptionIndex: res.data.correctOptionIndex,
        explanationBn: res.data.explanationBn,
        explanationEn: res.data.explanationEn,
        legalReference: res.data.legalReference,
        subjectProgress: res.data.subjectProgress
      };
    },
    [handleAdminSessionRevoked, isLoggedIn, openAuthGateModal, packages, questions, recordQuestionAnswer]
  );

  const getSubjectProgress = useCallback(
    (subjectId: string): SubjectPracticeProgress => {
      const serverSummary = practiceProgressSummary[subjectId];
      if (serverSummary) {
        const totalQuestions = Math.max(0, Number(serverSummary.totalPublished || 0));
        const answeredCount = Math.min(totalQuestions, Math.max(0, Number(serverSummary.uniqueAnswered || 0)));
        const correctCount = Math.min(answeredCount, Math.max(0, Number(serverSummary.correctCount || 0)));
        const incorrectCount = Math.max(0, answeredCount - correctCount);
        const percentage =
          typeof serverSummary.percentage === 'number'
            ? serverSummary.percentage
            : totalQuestions > 0
            ? Math.min(100, Math.round((answeredCount / totalQuestions) * 100))
            : 0;
        const accuracy = answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : 0;

        return {
          subjectId,
          totalQuestions,
          answeredCount,
          correctCount,
          incorrectCount,
          percentage,
          accuracy,
          cycleNumber: serverSummary.cycleNumber,
          cycleAnsweredCount: serverSummary.cycleAnsweredCount,
          remainingInCycle: serverSummary.cycleRemainingCount
        };
      }

      const subQuestions = questions.filter(
        q => q.subjectId === subjectId && (!q.status || q.status === 'published')
      );
      const totalCountForSubject = Math.max(subQuestions.length, subjectQuestionCounts[subjectId] || 0);
      const denominator = totalCountForSubject > 0 ? totalCountForSubject : 1;
      const subQuestionIdSet = new Set(subQuestions.map(q => q.id));

      let answeredCount = 0;
      let correctCount = 0;
      let incorrectCount = 0;

      for (const [qId, record] of Object.entries(answeredQuestions) as [string, AnsweredQuestionRecord][]) {
        if (record && (record.subjectId === subjectId || subQuestionIdSet.has(qId))) {
          answeredCount++;
          if (record.isCorrect) {
            correctCount++;
          } else {
            incorrectCount++;
          }
        }
      }

      const clampedAnswered = totalCountForSubject > 0 ? Math.min(totalCountForSubject, answeredCount) : 0;
      const percentage =
        totalCountForSubject > 0 ? Math.min(100, Math.round((clampedAnswered / denominator) * 100)) : 0;
      const accuracy = answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : 0;

      return {
        subjectId,
        totalQuestions: totalCountForSubject,
        answeredCount: clampedAnswered,
        correctCount,
        incorrectCount,
        percentage,
        accuracy
      };
    },
    [practiceProgressSummary, questions, answeredQuestions, subjectQuestionCounts]
  );

  // Private Per-Student Favourite / Wishlist Questions
  const favouriteQuestionIds = useMemo(
    () => new Set(favourites.map(item => item.questionId)),
    [favourites]
  );

  const refreshFavourites = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!isLoggedIn || !auth?.currentUser || !hasCapability('favourites')) {
        setFavourites([]);
        return;
      }
      const showSpinner = !options?.silent && favouritesRef.current.length === 0;
      if (showSpinner) {
        setFavouritesLoading(true);
      }
      try {
        const res = await apiFetchFavourites();
        if (res.ok && res.data) {
          setFavourites(res.data.favourites || []);
        }
      } finally {
        if (showSpinner) {
          setFavouritesLoading(false);
        }
      }
    },
    [hasCapability, isLoggedIn]
  );

  const removeFavourite = useCallback(
    async (questionId: string): Promise<{ success: boolean; error?: string }> => {
      if (!isLoggedIn || !auth?.currentUser) {
        openAuthGateModal();
        return { success: false, error: 'অনুগ্রহ করে প্রথমে লগইন করুন।' };
      }
      if (!hasCapability('favourites')) {
        openSubscriptionModal(packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id);
        return {
          success: false,
          error: getPackageAccessDenialMessage('favourites', language, isProSubscribed)
        };
      }
      const res = await apiRemoveFavourite(questionId);
      if (!res.ok || !res.data?.success) {
        return { success: false, error: res.message || 'পছন্দের তালিকা থেকে সরানো যায়নি।' };
      }
      setFavourites(prev => prev.filter(item => item.questionId !== questionId));
      return { success: true };
    },
    [hasCapability, isLoggedIn, isProSubscribed, language, openAuthGateModal, openSubscriptionModal, packages]
  );

  const toggleFavourite = useCallback(
    async (
      questionId: string,
      questionHint?: Question
    ): Promise<{ success: boolean; isFavourited?: boolean; error?: string }> => {
      if (!isLoggedIn || !auth?.currentUser) {
        openAuthGateModal('পছন্দের প্রশ্ন সংরক্ষণ করতে অনুগ্রহ করে প্রথমে লগইন করুন অথবা নতুন অ্যাকাউন্ট তৈরি করুন।');
        return { success: false, error: 'অনুগ্রহ করে প্রথমে লগইন করুন।' };
      }
      if (!hasCapability('favourites')) {
        openSubscriptionModal(packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id);
        return {
          success: false,
          error: getPackageAccessDenialMessage('favourites', language, isProSubscribed)
        };
      }

      if (favouriteQuestionIds.has(questionId)) {
        const removed = await removeFavourite(questionId);
        return removed.success ? { success: true, isFavourited: false } : removed;
      }

      const res = await apiAddFavourite(questionId);
      if (!res.ok || !res.data?.success) {
        if (res.code === 'SUBSCRIPTION_REQUIRED') {
          openSubscriptionModal(packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id);
        }
        return { success: false, error: res.message || 'প্রিয় প্রশ্নে সংরক্ষণ করা যায়নি।' };
      }

      const localQuestion = questionHint || questions.find(q => q.id === questionId);
      if (localQuestion) {
        const optimisticItem: FavouriteQuestionItem = {
          questionId,
          subjectId: res.data.subjectId || localQuestion.subjectId,
          createdAt: res.data.favouritedAt || new Date().toISOString(),
          bankType:
            localQuestion.bankType === 'previous_year'
              ? 'previous_year'
              : res.data.bankType || 'general',
          ...(localQuestion.examYear ? { examYear: localQuestion.examYear } : {}),
          question: {
            ...localQuestion,
            correctOptionIndex:
              typeof localQuestion.correctOptionIndex === 'number'
                ? localQuestion.correctOptionIndex
                : 0,
            explanationBn: localQuestion.explanationBn || '',
            explanationEn: localQuestion.explanationEn || ''
          }
        };
        setFavourites(prev =>
          prev.some(item => item.questionId === questionId) ? prev : [optimisticItem, ...prev]
        );
        void refreshFavourites({ silent: true });
      } else {
        await refreshFavourites({ silent: true });
      }
      return { success: true, isFavourited: true };
    },
    [
      favouriteQuestionIds,
      hasCapability,
      isLoggedIn,
      isProSubscribed,
      language,
      openAuthGateModal,
      openSubscriptionModal,
      packages,
      questions,
      refreshFavourites,
      removeFavourite
    ]
  );

  const addQuestion = async (
    newQ: Omit<Question, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<{ success: boolean; error?: string }> => {
    const candidate: Question = {
      ...newQ,
      id: `q_custom_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: currentUser.name
    };

    const res = await executeAuthoritativeAdminApi({
      isVerifiedOwner: isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)),
      operation: () => apiAdminSaveQuestion(candidate),
      onUnauthorized: handleAdminUnauthorized,
      onSessionRevoked: handleAdminSessionRevoked
    });

    if (!res.success || !res.data?.question) {
      return { success: false, error: res.error || 'প্রশ্ন সংরক্ষণ করা যায়নি।' };
    }

    const savedQ = res.data.question;
    setQuestions(prev => [savedQ, ...prev]);
    setSubjectQuestionCounts(prev => ({
      ...prev,
      [savedQ.subjectId]: (prev[savedQ.subjectId] || 0) + 1
    }));
    setTotalQuestionCount(prev => (prev > 0 ? prev + 1 : 1));
    void loadAdminQuestionsPage();
    return { success: true };
  };

  const updateQuestion = async (updated: Question): Promise<{ success: boolean; error?: string }> => {
    const withTime = { ...updated, updatedAt: new Date().toISOString() };
    const res = await executeAuthoritativeAdminApi({
      isVerifiedOwner: isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)),
      operation: () => apiAdminSaveQuestion(withTime),
      onUnauthorized: handleAdminUnauthorized,
      onSessionRevoked: handleAdminSessionRevoked
    });

    if (!res.success || !res.data?.question) {
      return { success: false, error: res.error || 'প্রশ্ন আপডেট করা যায়নি।' };
    }

    const saved = res.data.question;
    setQuestions(prev => prev.map(q => (q.id === saved.id ? saved : q)));
    setAdminQuestionsPageData(prev => ({
      ...prev,
      questions: prev.questions.map(q => (q.id === saved.id ? saved : q))
    }));
    return { success: true };
  };

  const deleteQuestion = async (id: string): Promise<{ success: boolean; error?: string }> => {
    const targetQ =
      questions.find(q => q.id === id) ||
      adminQuestionsPageDataRef.current.questions.find(q => q.id === id);
    const res = await executeAuthoritativeAdminApi({
      isVerifiedOwner: isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)),
      operation: () => apiAdminDeleteQuestion(id),
      onUnauthorized: handleAdminUnauthorized,
      onSessionRevoked: handleAdminSessionRevoked
    });

    if (!res.success) {
      return { success: false, error: res.error || 'প্রশ্ন মুছে ফেলা যায়নি।' };
    }

    setQuestions(prev => prev.filter(q => q.id !== id));
    setAdminQuestionsPageData(prev => ({
      ...prev,
      questions: prev.questions.filter(q => q.id !== id),
      total: Math.max(0, prev.total - 1)
    }));
    if (targetQ?.subjectId) {
      setSubjectQuestionCounts(prev => ({
        ...prev,
        [targetQ.subjectId]: Math.max(0, (prev[targetQ.subjectId] || 0) - 1)
      }));
    }
    setTotalQuestionCount(prev => Math.max(0, prev - 1));
    void loadAdminQuestionsPage();
    return { success: true };
  };

  const addExam = async (
    newExam: Omit<Exam, 'id' | 'createdAt'>
  ): Promise<{ success: boolean; exam?: Exam; error?: string }> => {
    const created: Exam = {
      ...newExam,
      id: `exam_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      createdAt: new Date().toISOString()
    };

    const res = await executeAuthoritativeAdminApi({
      isVerifiedOwner: isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)),
      operation: () => apiAdminSaveExam(created),
      onUnauthorized: handleAdminUnauthorized,
      onSessionRevoked: handleAdminSessionRevoked
    });

    if (!res.success || !res.data?.exam) {
      return { success: false, error: res.error || 'মডেল টেস্ট সংরক্ষণ করা যায়নি।' };
    }

    const saved = res.data.exam;
    setExams(prev => [...prev, saved]);
    return { success: true, exam: saved };
  };

  const registerCreatedExam = useCallback((saved: Exam) => {
    setExams(prev => {
      const exists = prev.some(e => e.id === saved.id);
      if (exists) {
        return prev.map(e => (e.id === saved.id ? saved : e));
      }
      return [saved, ...prev];
    });
  }, []);

  const updateExam = async (updated: Exam): Promise<{ success: boolean; error?: string }> => {
    const res = await executeAuthoritativeAdminApi({
      isVerifiedOwner: isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)),
      operation: () => apiAdminSaveExam(updated),
      onUnauthorized: handleAdminUnauthorized,
      onSessionRevoked: handleAdminSessionRevoked
    });

    if (!res.success || !res.data?.exam) {
      return { success: false, error: res.error || 'পরীক্ষা আপডেট করা যায়নি।' };
    }

    const saved = res.data.exam;
    setExams(prev =>
      prev.some(e => e.id === saved.id)
        ? prev.map(e => (e.id === saved.id ? saved : e))
        : [saved, ...prev]
    );
    return { success: true };
  };

  const softDeleteExam = async (examId: string): Promise<{ success: boolean; error?: string }> => {
    const target = exams.find(e => e.id === examId);
    const res = await executeAuthoritativeAdminApi({
      isVerifiedOwner: isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)),
      operation: () => apiAdminSoftDeleteExam(examId),
      onUnauthorized: handleAdminUnauthorized,
      onSessionRevoked: handleAdminSessionRevoked
    });

    if (!res.success || !res.data?.success) {
      return { success: false, error: res.error || 'মডেল টেস্ট ডিলিট করা যায়নি।' };
    }

    setExams(prev => prev.filter(e => e.id !== examId));
    setAuditLogs(prev => [
      {
        id: `log_soft_del_${examId}_${Date.now()}`,
        userId: currentUser.uid,
        userName: currentUser.name,
        action: 'SOFT_DELETE_EXAM',
        details: `Soft-deleted model test ${examId} (${target?.titleEn || 'Model Test'}); preserved historical examAttempts, examResults, and leaderboard.`,
        timestamp: new Date().toISOString()
      },
      ...prev
    ]);

    return { success: true };
  };

  const toggleExamStatus = async (
    examId: string,
    isActive?: boolean,
    scheduledDate?: string,
    targetExam?: Exam
  ): Promise<{ success: boolean; error?: string }> => {
    let target = targetExam || exams.find(e => e.id === examId);

    if (!target) {
      const adminExamsRes = await apiAdminFetchExams();

      if (!adminExamsRes.ok) {
        return {
          success: false,
          error: adminExamsRes.message || 'Exam list could not be loaded.'
        };
      }

      target = adminExamsRes.data?.exams?.find(e => e.id === examId);
    }

    if (!target) {
      return { success: false, error: 'Exam not found.' };
    }

    const nextActive = isActive !== undefined ? isActive : !target.isActive;
    const resolvedScheduledDate =
      scheduledDate !== undefined ? scheduledDate.trim() || undefined : target.scheduledDate;
    const candidate: Exam = {
      ...target,
      isActive: nextActive,
      published: nextActive ? true : target.published,
      scheduledDate: resolvedScheduledDate
    };

    const res = await executeAuthoritativeAdminApi({
      isVerifiedOwner: isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)),
      operation: () => apiAdminSaveExam(candidate),
      onUnauthorized: handleAdminUnauthorized,
      onSessionRevoked: handleAdminSessionRevoked
    });

    if (!res.success || !res.data?.exam) {
      return { success: false, error: res.error || 'পরীক্ষার স্ট্যাটাস পরিবর্তন করা যায়নি।' };
    }

    const saved = res.data.exam;
    setExams(prev =>
      prev.some(e => e.id === saved.id)
        ? prev.map(e => (e.id === saved.id ? saved : e))
        : [saved, ...prev]
    );

    setAuditLogs(prev => [
      {
        id: `log_${Date.now()}`,
        userId: currentUser.uid,
        userName: currentUser.name,
        action: nextActive ? 'LAUNCH_EXAM' : 'DEACTIVATE_EXAM',
        details: `${nextActive ? 'Launched' : 'Deactivated'} exam ${examId} (${target.titleEn || 'Model Test'}) - Scheduled: ${scheduledDate || target.scheduledDate || 'Immediate'}`,
        timestamp: new Date().toISOString()
      },
      ...prev
    ]);

    return { success: true };
  };

  const generateAndSync30ModelTests = async (): Promise<{ success: boolean; count: number; message: string }> => {
    if (!isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser))) {
      return { success: false, count: 0, message: 'অননুমোদিত: শুধুমাত্র অ্যাডমিন মডেল টেস্ট সিঙ্ক করতে পারবেন।' };
    }
    let questionPool = questions;
    if (questionPool.length < 3000) {
      const adminQRes = await apiFetchAdminQuestions();
      if (!adminQRes.ok) {
        return {
          success: false,
          count: 0,
          message: formatBackendApiError({
            status: adminQRes.status,
            code: adminQRes.code,
            serverMessage: adminQRes.message,
            isJson: adminQRes.code !== 'NON_JSON_RESPONSE'
          })
        };
      }
      if (adminQRes.data?.questions?.length) {
        questionPool = adminQRes.data.questions;
        setQuestions(questionPool);
      }
    }

    const generated = generate30ModelTests(questionPool);
    const savedExams: Exam[] = [];
    const errors: string[] = [];

    for (const ex of generated.slice(0, 30)) {
      const saveRes = await apiAdminSaveExam(ex);
      if (saveRes.ok && saveRes.data?.exam) {
        savedExams.push(saveRes.data.exam);
      } else {
        errors.push(
          saveRes.message ||
            formatBackendApiError({
              status: saveRes.status,
              code: saveRes.code,
              isJson: saveRes.code !== 'NON_JSON_RESPONSE'
            })
        );
      }
    }

    if (savedExams.length > 0) {
      setExams(prev => {
        const savedMap = new Map(savedExams.map(e => [e.id, e]));
        const retained = prev.filter(e => !savedMap.has(e.id));
        return [...savedExams, ...retained];
      });
    }

    if (errors.length > 0) {
      return {
        success: false,
        count: savedExams.length,
        message: `${savedExams.length}/${generated.length}টি টেস্ট সেভ হয়েছে, কিন্তু ${errors.length}টি ব্যর্থ: ${errors[0]}`
      };
    }

    return {
      success: true,
      count: savedExams.length,
      message: `${savedExams.length}টি পূর্ণাঙ্গ মডেল টেস্ট সফলভাবে প্রস্তুত ও সমন্বিত হয়েছে।`
    };
  };

  // Create Payment Request (Strictly Authenticated Backend API — Zero Firestore fallback, Zero client pricing)
  const createPaymentRequest = async (req: {
    method: 'bKash' | 'Nagad' | 'Rocket';
    studentPhone?: string;
    senderNumber: string;
    transactionId: string;
    amount?: number;
    packageId: string;
    packageTitle?: string;
    couponCode?: string;
  }): Promise<{ success: boolean; error?: string }> => {
    if (paymentSubmitLockRef.current) {
      return {
        success: false,
        error: 'পেমেন্ট রিকোয়েস্ট ইতিমধ্যে পাঠানো হচ্ছে। অনুগ্রহ করে কয়েক সেকেন্ড অপেক্ষা করুন।'
      };
    }

    const authenticatedUid = isLoggedIn ? auth?.currentUser?.uid : null;
    paymentSubmitLockRef.current = true;

    try {
      const result = await submitPaymentViaAuthoritativeBackend({
        authenticatedUid,
        method: req.method,
        studentPhone: req.studentPhone || currentUser.phone,
        senderNumber: req.senderNumber,
        transactionId: req.transactionId,
        packageId: req.packageId,
        studentName: currentUser.name,
        couponCode: req.couponCode,
        existingRequests: paymentRequests,
        apiBaseUrl: typeof import.meta !== 'undefined' ? import.meta.env?.VITE_API_BASE_URL : '',
        isProduction: typeof import.meta !== 'undefined' ? Boolean(import.meta.env?.PROD) : false,
        callCreatePaymentApi: apiCreatePaymentRequest,
        onUnauthorized: () => setShowLoginModal(true),
        onSessionRevoked: handleAdminSessionRevoked
      });

      if (!result.success || !result.paymentRequest) {
        return {
          success: false,
          error: result.error || 'পেমেন্ট রিকোয়েস্ট জমা দেওয়া যায়নি। অনুগ্রহ করে পুনরায় চেষ্টা করুন।'
        };
      }

      const persistedReq = result.paymentRequest;
      setPaymentRequests(prev => [persistedReq, ...prev.filter(p => p.id !== persistedReq.id)]);
      setAuditLogs(prev => [
        {
          id: `log_${Date.now()}`,
          userId: authenticatedUid!,
          userName: currentUser.name,
          action: 'PAYMENT_REQUEST_SUBMITTED',
          details: `${persistedReq.method} TrxID: ${persistedReq.transactionId} (৳${persistedReq.amount}) submitted for package "${persistedReq.packageNameEn}".`,
          timestamp: new Date().toISOString()
        },
        ...prev
      ]);
      return { success: true };
    } finally {
      paymentSubmitLockRef.current = false;
    }
  };

  // Approve Payment Request & Atomically Activate Subscription (Owner Admin Only — Authoritative Backend API)
  const approvePaymentRequest = async (
    id: string
  ): Promise<{ success: boolean; recovered?: boolean; error?: string }> => {
    const req = paymentRequests.find(r => r.id === id);
    if (!req) return { success: false, error: 'Payment request not found' };
    if (req.status === 'approved') {
      return { success: false, error: 'Payment request is already approved' };
    }

    const res = await executeAuthoritativeAdminApi({
      isVerifiedOwner: isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)),
      operation: () => apiApprovePaymentRequest(id, currentUser.name),
      onUnauthorized: handleAdminUnauthorized,
      onSessionRevoked: handleAdminSessionRevoked
    });

    if (!res.success || !res.data?.success) {
      return {
        success: false,
        error: res.error || 'পেমেন্ট অনুমোদন করা যায়নি।'
      };
    }

    const { paymentRequest: updatedPay, subscription: newSub, recovered } = res.data;
    setPaymentRequests(prev => prev.map(r => (r.id === id ? updatedPay : r)));
    setSubscriptions(prev => [newSub, ...prev.filter(s => s.id !== newSub.id)]);

    if (updatedPay.userId === currentUser.uid) {
      setCurrentUser(prev => ({
        ...prev,
        subscriptionStatus: 'pro',
        subscriptionExpiresAt: newSub.expiresAt,
        activePackageId: updatedPay.packageId,
        activePackageNameBn: updatedPay.packageNameBn,
        activePackageNameEn: updatedPay.packageNameEn
      }));
    }

    setAuditLogs(prev => [
      {
        id: `log_pay_approve_${id}_${Date.now()}`,
        userId: currentUser.uid,
        userName: currentUser.name,
        action: 'PAYMENT_APPROVED',
        details: `Approved ${updatedPay.method} payment TrxID ${updatedPay.transactionId} (৳${updatedPay.amount}) for ${updatedPay.studentName} (${updatedPay.packageNameEn}).`,
        timestamp: new Date().toISOString()
      },
      ...prev
    ]);

    void Promise.all([apiAdminFetchDashboardStats(), apiAdminFetchAuditLogs()])
      .then(([statsRes, auditRes]) => {
        if (statsRes.ok && statsRes.data) {
          setAdminDashboardStats(statsRes.data);
        }
        if (auditRes.ok && auditRes.data?.auditLogs?.length) {
          setAuditLogs(auditRes.data.auditLogs);
        }
      })
      .catch(() => undefined);

    return { success: true, recovered: Boolean(recovered) };
  };

  const rejectPaymentRequest = async (
    id: string,
    reason: string
  ): Promise<{ success: boolean; recovered?: boolean; error?: string }> => {
    const res = await executeAuthoritativeAdminApi({
      isVerifiedOwner: isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)),
      operation: () => apiRejectPaymentRequest(id, reason, currentUser.name),
      onUnauthorized: handleAdminUnauthorized,
      onSessionRevoked: handleAdminSessionRevoked
    });

    if (!res.success || !res.data?.success) {
      return {
        success: false,
        error: res.error || 'পেমেন্ট বাতিল করা যায়নি।'
      };
    }

    const updatedPay = res.data.paymentRequest;
    setPaymentRequests(prev => prev.map(r => (r.id === id ? updatedPay : r)));

    setAuditLogs(prev => [
      {
        id: `log_pay_reject_${id}_${Date.now()}`,
        userId: currentUser.uid,
        userName: currentUser.name,
        action: 'PAYMENT_REJECTED',
        details: `Rejected ${updatedPay.method} payment TrxID ${updatedPay.transactionId} (${updatedPay.studentName}). Reason: ${reason}`,
        timestamp: new Date().toISOString()
      },
      ...prev
    ]);

    void Promise.all([apiAdminFetchDashboardStats(), apiAdminFetchAuditLogs()])
      .then(([statsRes, auditRes]) => {
        if (statsRes.ok && statsRes.data) {
          setAdminDashboardStats(statsRes.data);
        }
        if (auditRes.ok && auditRes.data?.auditLogs?.length) {
          setAuditLogs(auditRes.data.auditLogs);
        }
      })
      .catch(() => undefined);

    return { success: true, recovered: Boolean(res.data.recovered) };
  };

  const adminUpdateUser = async (params: {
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
  }): Promise<{ success: boolean; message: string }> => {
    const effectiveOwnerAdminUid = resolveFrontendOwnerAdminUid();
    const safeRole: UserRole =
      params.role === 'admin' && (!effectiveOwnerAdminUid || params.userId !== effectiveOwnerAdminUid)
        ? 'student'
        : params.role;

    const res = await executeAuthoritativeAdminApi({
      isVerifiedOwner: isVerifiedOwnerAccount(getVerifiedOwnerSnapshot(auth?.currentUser)),
      operation: () => apiAdminUpdateUser({ ...params, role: safeRole }),
      onUnauthorized: handleAdminUnauthorized,
      onSessionRevoked: handleAdminSessionRevoked
    });

    if (!res.success || !res.data?.success) {
      return { success: false, message: res.error || 'আপডেট ব্যর্থ হয়েছে।' };
    }

    const updatedUser = res.data.user;
    const persistedSub = res.data.subscription;
    const updatedSubsList = res.data.updatedSubscriptions;

    if (params.userId === currentUser.uid) {
      setCurrentUser(prev => ({
        ...prev,
        name: updatedUser?.name ?? params.name,
        email: updatedUser?.email || params.email || prev.email,
        phone: updatedUser?.phone ?? params.phone,
        role: updatedUser?.role ?? safeRole,
        subscriptionStatus: updatedUser?.subscriptionStatus ?? params.subscriptionStatus,
        subscriptionExpiresAt: updatedUser?.subscriptionExpiresAt ?? params.expiresAt,
        activePackageId: updatedUser?.activePackageId ?? params.packageId,
        activePackageNameBn: updatedUser?.activePackageNameBn ?? params.packageNameBn,
        activePackageNameEn: updatedUser?.activePackageNameEn ?? params.packageNameEn
      }));

      if (params.isSessionRevoked !== undefined) {
        setIsSessionRevoked(params.isSessionRevoked);
        if (params.isSessionRevoked) {
          setSessionRevokedReason('প্রশাসক কর্তৃক একাউন্ট নিরাপত্তা পর্যালোচনার স্বার্থে সেশন স্থগিত করা হয়েছে।');
        } else {
          setSessionRevokedReason('');
        }
      }
    }

    if (Array.isArray(updatedSubsList) && updatedSubsList.length > 0) {
      const byId = new Map(updatedSubsList.map(item => [item.id, item]));
      setSubscriptions(prev => {
        const mapped = prev.map(existing => byId.get(existing.id) || existing);
        const existingIds = new Set(mapped.map(s => s.id));
        const additions = updatedSubsList.filter(item => !existingIds.has(item.id));
        return additions.length > 0 ? [...additions, ...mapped] : mapped;
      });
    } else if (persistedSub) {
      const targetInactiveStatus: 'expired' | 'cancelled' =
        params.subscriptionStatus === 'expired' ? 'expired' : 'cancelled';
      setSubscriptions(prev => {
        const exists = prev.some(s => s.id === persistedSub.id);
        if (exists) {
          return prev.map(s => {
            if (s.id === persistedSub.id) return persistedSub;
            if (params.subscriptionStatus !== 'pro' && s.userId === params.userId && s.status === 'active') {
              return { ...s, status: targetInactiveStatus };
            }
            return s;
          });
        }
        return [persistedSub, ...prev];
      });
    } else if (params.subscriptionStatus !== 'pro') {
      setSubscriptions(prev =>
        prev.map(sub => {
          if (sub.userId === params.userId || (params.subscriptionId && sub.id === params.subscriptionId)) {
            return {
              ...sub,
              studentName: params.name,
              studentPhone: params.phone,
              status: params.subscriptionStatus === 'expired' ? 'expired' : 'cancelled',
              expiresAt: params.expiresAt || sub.expiresAt
            };
          }
          return sub;
        })
      );
    }

    if (currentSession && currentSession.userId === params.userId) {
      setCurrentSession(prev => prev ? {
        ...prev,
        userName: params.name,
        userEmail: updatedUser?.email || params.email || prev.userEmail,
        status: params.isSessionRevoked ? 'revoked' : 'active'
      } : null);
    }

    setAuditLogs(prev => [
      {
        id: `log_${Date.now()}`,
        userId: currentUser.uid,
        userName: currentUser.name,
        action: 'USER_EDITED_BY_ADMIN',
        details: `অ্যাডমিন কর্তৃক ইউজার "${params.name}" (${params.phone}) এর প্রোফাইল ও সাবস্ক্রিপশন সফলভাবে আপডেট করা হয়েছে।`,
        timestamp: new Date().toISOString()
      },
      ...prev
    ]);

    return { success: true, message: `ইউজার "${params.name}" এর তথ্য সফলভাবে আপডেট করা হয়েছে।` };
  };

  return (
    <AppContext.Provider
      value={{
        language,
        toggleLanguage,
        t,
        themeMode,
        resolvedTheme,
        setThemeMode,
        toggleThemeMode,
        currentUser,
        switchRole,
        updateUserProfile,
        subjects,
        questions,
        subjectQuestionCounts,
        totalQuestionCount,
        loadMoreSubjectQuestions,
        getSubjectLoadState,
        adminDashboardStats,
        adminQuestionsState,
        adminQuestionsPageData,
        loadAdminQuestionsPage,
        ensureAdminQuestionPool,
        reloadAdminQuestions,
        syncEdgeQuestionCache,
        exams,
        registerCreatedExam,
        examResults,
        adminExamResults,
        paymentRequests,
        paymentSettings,
        updatePaymentSettings,
        supportSettings,
        updateSupportSettings,
        isFirebaseActive: isFirebaseConnected(),
        firebaseProjectDetails: getFirebaseProjectDetails(),
        auditLogs,
        packages,
        adminPackages,
        refreshAdminPackages,
        updatePackage,
        updatePackageDetails,
        updatePackageDiscount,
        examDateConfig,
        updateExamDateConfig,
        subscriptions,
        activeSubscription,
        complimentaryAccess,
        profileAggregate,
        refreshProfileAggregate,
        updateStudentProfile,
        trialModelTestStatus,
        refreshTrialModelTestStatus,
        syllabusProgress,
        syllabusLoading,
        refreshSyllabusProgress,
        toggleSyllabusCompletion,
        calculateDaysRemaining,
        adminUpdateUser,
        currentSession,
        isSessionRevoked,
        sessionRevokedReason,
        simulateConcurrentLogin,
        recoverSession,
        activeScreen,
        setActiveScreen,
        studyMaterialCategory,
        setStudyMaterialCategory,
        syncModalHistory,
        activeAttempt,
        refreshSessionSubscription,
        currentExamForAttempt,
        startExam,
        createAndStartCustomExam,
        showCustomTestModal,
        setShowCustomTestModal,
        saveActiveAnswer,
        clearActiveAnswer,
        toggleFlagQuestion,
        updateActiveAttemptQuestionIndex,
        submitExamAttempt,
        examLaunchError,
        setExamLaunchError,
        activeResult,
        viewResult,
        leaderboardEntries,
        refreshLeaderboard,
        isProSubscribed,
        packageAccess,
        hasCapability,
        isSubjectUnlocked,
        selectedSubjectForPractice,
        startSubjectPractice,
        selectedPyqPracticeSubjectId,
        startPreviousYearPractice,
        answeredQuestions,
        practiceProgressSummary,
        overallPracticeProgress,
        refreshPracticeProgress,
        restartPracticeCycle,
        recordQuestionAnswer,
        checkPracticeAnswer,
        getSubjectProgress,
        favourites,
        favouriteQuestionIds,
        favouritesLoading,
        refreshFavourites,
        toggleFavourite,
        removeFavourite,
        notices,
        unreadNoticeCount,
        refreshNotices,
        markNoticeRead,
        addQuestion,
        updateQuestion,
        deleteQuestion,
        addExam,
        updateExam,
        softDeleteExam,
        toggleExamStatus,
        generateAndSync30ModelTests,
        selectedPackageForPayment,
        setSelectedPackageForPayment,
        openSubscriptionModal,
        createPaymentRequest,
        approvePaymentRequest,
        rejectPaymentRequest,
        isLoggedIn,
        isEmailVerified,
        isVerifiedAdmin,
        verifiedSignInProvider,
        isOwnerAuthenticated,
        loginAsAdminWithGoogle,
        loginWithEmail,
        resendVerificationEmail,
        refreshVerificationStatus,
        sendPasswordReset,
        getIdToken,
        logoutUser,
        showLoginModal,
        setShowLoginModal,
        loginModalInitialMode,
        showAuthGate,
        authGateMessage,
        openAuthGateModal,
        closeAuthGateModal,
        openAuthModal,
        showSearchModal,
        setShowSearchModal,
        showInfoModal,
        setShowInfoModal,
        showPaymentModal,
        setShowPaymentModal,
        showFirebaseGuide,
        setShowFirebaseGuide,
        showTestRunner,
        setShowTestRunner,
        isSubmittingExam
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};

export function useBackDismissibleModal(
  modalId: string,
  isOpen: boolean,
  onClose: () => void
): void {
  const context = useContext(AppContext);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const syncModalHistory = context?.syncModalHistory;

  useEffect(() => {
    if (!syncModalHistory || !isOpen) return;
    syncModalHistory(modalId, true, () => onCloseRef.current());
    return () => {
      syncModalHistory(modalId, false, () => onCloseRef.current());
    };
  }, [syncModalHistory, modalId, isOpen]);
}
