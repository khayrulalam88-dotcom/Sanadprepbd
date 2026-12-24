export type Language = 'bn' | 'en';

export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export type AppScreen =
  | 'landing'
  | 'dashboard'
  | 'mcq_dashboard'
  | 'written_dashboard'
  | 'exam'
  | 'practice'
  | 'previous_year_practice'
  | 'result'
  | 'admin'
  | 'admin_login'
  | 'tests'
  | 'subjects'
  | 'history'
  | 'question_bank'
  | 'favourites'
  | 'study_materials'
  | 'drafting'
  | 'problem_solution'
  | 'written_mode'
  | 'viva_mode'
  | 'profile'
  | 'leaderboard'
  | 'subscription'
  | 'notices'
  | 'settings'
  | 'syllabus_progress';

export type CanonicalSubjectId =
  | 'sub_cpc'
  | 'sub_sra'
  | 'sub_crpc'
  | 'sub_penal'
  | 'sub_evidence'
  | 'sub_limitation'
  | 'sub_bar_ethics';

export type PrepMode = 'mcq' | 'written' | 'viva';

export type ContentCategoryKey = 'dhara' | 'question_answer' | 'drafting' | 'problem_solution';

export type NonSubjectSectionId = 'sec_drafting' | 'sec_problem_solution';
export type ContentSectionId = CanonicalSubjectId | NonSubjectSectionId;
export type ContentSectionCategory = 'law_subject' | 'drafting' | 'problem_solution';

export const DESIGNATED_MODEL_TEST_IDS = [
  'exam_model_test_01',
  'exam_model_test_02',
  'exam_model_test_03'
] as const;

export type DesignatedModelTestId = typeof DESIGNATED_MODEL_TEST_IDS[number];

export interface ContentSection {
  id: ContentSectionId;
  code: string;
  nameBn: string;
  nameEn: string;
  category: ContentSectionCategory;
  descriptionBn: string;
  descriptionEn: string;
  displayOrder: number;
  isLawSubject: boolean;
  subjectId?: CanonicalSubjectId;
}

export type UserRole = 'student' | 'question_manager' | 'admin';

export interface UserSubscription {
  id: string;
  userId: string;
  studentName: string;
  studentEmail?: string;
  studentPhone: string;
  packageId: string;
  packageNameBn: string;
  packageNameEn: string;
  pricePaid: number;
  paymentRequestId: string;
  paymentMethod: 'bKash' | 'Nagad';
  transactionId: string;
  activatedAt: string; // ISO string
  expiresAt: string; // ISO string
  validityType: 'days' | 'exam_date';
  status: 'active' | 'expired' | 'cancelled';
  source?: 'payment' | 'admin_manual';
  targetExamDateSnapshot?: string;
  originalPrice?: number;
  discountAmount?: number;
  finalPayableAmount?: number;
  appliedCouponCode?: string;
  discountTitleBn?: string;
  discountTitleEn?: string;
  createdAt: string;
}

export interface StudentSession {
  sessionId: string;
  userId: string;
  userEmail: string;
  userName: string;
  deviceInfo: string;
  createdAt: string;
  lastActiveAt: string;
  status: 'active' | 'revoked';
  revokedReason?: string;
}

export const FREE_TRIAL_DURATION_HOURS = 72;
export const FREE_TRIAL_DURATION_MS = FREE_TRIAL_DURATION_HOURS * 60 * 60 * 1000;
export const FREE_TRIAL_PACKAGE_ID = 'pkg_free_trial_72h';

export type FreeTrialStatus = 'active' | 'expired' | 'not_applicable' | 'ineligible';

export interface FreeTrialAccess {
  eligible: boolean;
  status: FreeTrialStatus;
  trialGranted: boolean;
  registeredAt: string | null;
  activatedAt: string | null;
  expiresAt: string | null;
  durationHours: number;
  remainingMs: number;
  isExpired: boolean;
  denialReason?: string | null;
}

export const COMPLIMENTARY_CANONICAL_PACKAGE_IDS = [
  'pkg_pro_mock',
  'pkg_monthly',
  'pkg_long_course',
  'pkg_exam_pass'
] as const;

export type ComplimentaryCanonicalPackageId = typeof COMPLIMENTARY_CANONICAL_PACKAGE_IDS[number];
export type ComplimentaryPackageStatus = 'active' | 'expired' | 'revoked';
export type ComplimentaryAuditAction = 'GRANT' | 'REPLACE' | 'EXTEND' | 'REVOKE';
export type StudentAccessTier = 'owner' | 'paid' | 'complimentary' | 'free_trial' | 'free';

export interface ComplimentaryPackageAccess {
  id: string;
  userId: string;
  studentName: string;
  studentEmail: string;
  studentPhone: string;
  packageId: ComplimentaryCanonicalPackageId;
  packageNameBn: string;
  packageNameEn: string;
  status: ComplimentaryPackageStatus;
  durationDays: number;
  startedAt: string;
  expiresAt: string;
  grantedByUid: string;
  grantedByEmail: string;
  grantedAt: string;
  updatedAt: string;
  revokedAt?: string | null;
  revokedByUid?: string | null;
  revokedByEmail?: string | null;
  revokeReason?: string | null;
  notes?: string | null;
  source: 'admin_complimentary';
  isComplimentary: true;
}

export interface ComplimentaryPackageAuditEntry {
  id: string;
  userId: string;
  studentName: string;
  studentEmail: string;
  action: ComplimentaryAuditAction;
  packageId: string;
  packageNameBn: string;
  packageNameEn: string;
  previousPackageId?: string | null;
  previousExpiresAt?: string | null;
  durationDays: number;
  startedAt: string;
  expiresAt: string;
  actorUid: string;
  actorEmail: string;
  reason?: string | null;
  notes?: string | null;
  timestamp: string;
}

export interface AdminStudentSearchItem {
  uid: string;
  emailVerified?: boolean | null;
  studentId?: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  registeredAt: string | null;
  paidSubscription: UserSubscription | null;
  complimentaryAccess: ComplimentaryPackageAccess | null;
  freeTrial: FreeTrialAccess | null;
  effectiveAccessSource: StudentAccessTier;
}

export interface UserProfile {
  uid: string;
  studentId?: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  subscriptionStatus: 'free' | 'pro' | 'expired';
  subscriptionExpiresAt?: string;
  activePackageId?: string;
  activePackageNameBn?: string;
  activePackageNameEn?: string;
  currentSubscription?: UserSubscription;
  complimentaryAccess?: ComplimentaryPackageAccess | null;
  freeTrial?: FreeTrialAccess | null;
  currentSessionId?: string;
  createdAt: string;
  registeredAt?: string;
  photoUrl?: string;
  avatarUrl?: string;
}

export interface StudentProfileRecord {
  uid: string;
  studentId: string;
  name: string;
  email: string;
  phone: string;
  photoUrl?: string;
  registeredAt: string;
  updatedAt: string;
}

export const MAX_TRIAL_MODEL_TESTS = 3;

export interface TrialModelTestsConfig {
  examIds: string[];
  maxAttempts: number;
  updatedAt: string;
  updatedBy?: string;
}

export interface TrialModelTestStatus {
  selectedExamIds: string[];
  maxAttempts: number;
  attemptsUsed: number;
  attemptsRemaining: number;
  attemptedExamIds: string[];
  inProgressExamId: string | null;
}

export interface StudentProfileAggregate {
  uid: string;
  studentId: string;
  name: string;
  email: string;
  phone: string;
  photoUrl: string;
  avatarUrl: string;
  role: UserRole;
  registeredAt: string;
  subscriptionStatus: 'free' | 'pro' | 'expired';
  currentSubscription: UserSubscription | null;
  complimentaryAccess: ComplimentaryPackageAccess | null;
  freeTrial: FreeTrialAccess | null;
  trialModelTests: TrialModelTestStatus;
  paymentHistory: PaymentRequest[];
  examHistory: ExamResult[];
  academicProgress: {
    subjects: SubjectPracticeProgressSummary[];
    overall: OverallPracticeProgress;
  };
  practiceStats: {
    uniqueQuestionsPracticed: number;
    totalAnsweredAttempts: number;
    correctCount: number;
    accuracyPercent: number;
    pyqAttemptsCount: number;
  };
  favouritesCount: number;
  syllabusProgress?: SyllabusProgressDashboard;
}

export interface AdminExamStats {
  totalAttempts: number;
  completedCount: number;
  inProgressCount: number;
  timedOutCount: number;
  avgScore: number;
  passRate: number;
  highestScore: number;
}

export interface AdminExamWithStats extends Exam {
  stats?: AdminExamStats;
}

export interface AdminExamAttemptSummary {
  attemptId: string;
  examId: string;
  userId: string;
  studentName: string;
  studentEmail?: string;
  studentId?: string;
  status: 'in_progress' | 'submitted' | 'timed_out';
  startTime: string;
  submittedTime?: string | null;
  finalScore?: number | null;
  totalQuestions?: number | null;
  percentage?: number | null;
  passed?: boolean | null;
  timeSpentSeconds?: number | null;
}

export interface Subject {
  id: string;
  code: string;
  nameBn: string;
  nameEn: string;
  marksWeight: number; // e.g. 20 for CPC, 20 for CrPC, etc.
  totalQuestions: number;
  iconName: string;
  color: string;
  actTitle: string;
}

export interface Topic {
  id: string;
  subjectId: string;
  nameBn: string;
  nameEn: string;
  questionCount: number;
}

export interface AnsweredQuestionRecord {
  questionId: string;
  subjectId: string;
  selectedOption: number;
  isCorrect: boolean;
  correctOptionIndex?: number;
  explanationBn?: string;
  explanationEn?: string;
  legalReference?: string;
  userId?: string;
  timestamp: string;
}

export interface SubjectPracticeProgressSummary {
  subjectId: string;
  totalPublished: number;
  uniqueAnswered: number;
  correctCount: number;
  percentage: number;
  cycleNumber: number;
  cycleAnsweredCount: number;
  cycleRemainingCount: number;
}

export interface OverallPracticeProgress {
  totalPublished: number;
  uniqueAnswered: number;
  percentage: number;
}

export interface SubjectPracticeProgress {
  subjectId: string;
  totalQuestions: number;
  answeredCount: number;
  correctCount: number;
  incorrectCount: number;
  percentage: number;
  accuracy: number;
  cycleNumber?: number;
  cycleAnsweredCount?: number;
  remainingInCycle?: number;
}

export interface SubjectPracticeQueueResponse {
  subjectId: string;
  questions: Question[];
  totalPublished: number;
  uniqueAnsweredCount: number;
  cycleNumber: number;
  cycleAnsweredCount: number;
  cycleRemainingCount: number;
  isCycleComplete: boolean;
}

export interface FavouriteQuestionItem {
  questionId: string;
  subjectId: string;
  createdAt: string;
  bankType?: 'general' | 'previous_year' | 'snapshot';
  examYear?: number;
  question: ServerQuestion;
}

export type QuestionDifficulty = 'easy' | 'medium' | 'hard';
export type QuestionStatus = 'draft' | 'reviewed' | 'published';

export interface Question {
  id: string;
  subjectId: string;
  topicId?: string;
  bankType?: 'general' | 'previous_year';
  sourceType?: 'general' | 'previous_year';
  examYear?: number;
  questionBn: string;
  questionEn: string;
  optionsBn: string[];
  optionsEn: string[];
  correctOptionIndex?: number; // Restricted to scoring backend, owner admin, and post-submission review
  explanationBn?: string;
  explanationEn?: string;
  legalReference?: string; // e.g., "Section 9, Code of Civil Procedure, 1908"
  difficulty: QuestionDifficulty;
  status: QuestionStatus;
  isDemoSample: boolean; // clearly indicates demo sample
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
}

export type SanitizedQuestion = Omit<Question, 'correctOptionIndex' | 'explanationBn' | 'explanationEn'>;
export type SubjectPracticeQueueItem = SanitizedQuestion;

export interface ServerQuestion extends Question {
  correctOptionIndex: number;
  explanationBn: string;
  explanationEn: string;
}

export interface PreviousYearQuestion {
  id: string;
  examYear: number;
  subjectId: string;
  topicId?: string;
  questionBn: string;
  questionEn: string;
  optionsBn: string[];
  optionsEn: string[];
  correctOptionIndex?: number;
  explanationBn?: string;
  explanationEn?: string;
  legalReference?: string;
  difficulty: QuestionDifficulty;
  status: QuestionStatus;
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
}

export interface PreviousYearPracticeCheckResult {
  questionId: string;
  isCorrect: boolean;
  correctOptionIndex: number;
  explanationBn: string;
  explanationEn: string;
  legalReference: string;
}

export interface PreviousYearPracticeAttemptItem {
  questionId: string;
  examYear: number;
  subjectId: string;
  selectedOption: number;
  correctOptionIndex?: number;
  isCorrect?: boolean;
  explanationBn?: string;
  explanationEn?: string;
  legalReference?: string;
  questionBn?: string;
  questionEn?: string;
  optionsBn?: string[];
  optionsEn?: string[];
}

export interface PreviousYearPracticeAttempt {
  examSource?: 'all' | 'bar_council' | 'bjs';
  id: string;
  userId: string;
  subjectId: string;
  subjectNameBn?: string;
  subjectNameEn?: string;
  years: number[];
  totalQuestions: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  netScore: number;
  accuracyPercentage: number;
  startedAt: string;
  submittedAt: string;
  status: 'completed';
  items?: PreviousYearPracticeAttemptItem[];
}

export interface PreviousYearPracticeMeta {
  availableYears: number[];
  subjectCounts: Record<string, number>;
  yearCounts: Record<number, number>;
  subjectYearCounts: Record<string, Record<number, number>>;
  totalPublished: number;
  userStats: {
    totalAttempts: number;
    totalAnswered: number;
    totalCorrect: number;
    accuracy: number;
  };
}

export type ExamType = 'full_mock' | 'subject_test' | 'practice_quiz' | 'custom_test';

export interface Exam {
  id: string;
  titleBn: string;
  titleEn: string;
  descriptionBn: string;
  descriptionEn: string;
  type: ExamType;
  durationMinutes: number; // Exactly 60 for full mock
  totalMarks: number;
  passThresholdPercentage?: number; // Configurable pass threshold, e.g. 50%
  questionIds: string[];
  isPaid: boolean;
  published: boolean;
  releaseExplanationsImmediately: boolean; // release immediately or after exam window
  subjectId?: string; // for subject-specific exams
  negativeMarkRatio: number; // 0.25
  positiveMarkRatio: number; // 1.0
  createdAt: string;
  updatedAt?: string;
  isActive?: boolean; // Admin can toggle active on whichever day
  isDesignatedFixedModelTest?: boolean; // Marks the 3 fixed designated Model Tests with 1-attempt lock
  scheduledDate?: string; // Optional designated launch date (YYYY-MM-DD)
  liveDate?: string; // Authoritative ISO timestamp set once when first activated/published
  isDeleted?: boolean; // Soft-delete flag preserving examAttempts/examResults/leaderboard
  deletedAt?: string | null;
  deletedBy?: string | null;
  questionSource?: 'standard' | 'previous_year_snapshot' | 'unified_snapshot';
  sourceTypes?: Array<'general' | 'previous_year'>;
  sourceYears?: number[];
  sourceSubjectIds?: string[];
}

export interface ExamAttempt {
  id: string;
  examId: string;
  userId: string;
  sessionId?: string;
  studentName: string;
  startTime: string; // ISO string
  deadlineTime: string; // ISO string - server deadline
  submittedTime?: string;
  status: 'in_progress' | 'submitted' | 'timed_out';
  answers: Record<string, number>; // questionId -> selectedOptionIndex (0-3)
  flaggedQuestionIds: string[]; // questions marked for review
  currentQuestionIndex: number;
  lastSavedAt: string;
}

export interface ExamResult {
  id: string;
  attemptId: string;
  examId: string;
  examTitleBn: string;
  examTitleEn: string;
  examType: ExamType;
  userId: string;
  studentName: string;
  submittedAt: string;
  timeSpentSeconds: number;
  totalQuestions: number;
  correctAnswersCount: number;
  incorrectAnswersCount: number;
  unansweredCount: number;
  positiveMarks: number;
  negativeMarks: number;
  finalScore: number; // (correct * 1) - (incorrect * 0.25)
  percentage: number;
  passed?: boolean; // undefined if no threshold configured
  passThresholdPercentage?: number;
  subjectWiseScores: Record<string, {
    subjectNameBn: string;
    subjectNameEn: string;
    total: number;
    correct: number;
    incorrect: number;
    unanswered: number;
    score: number;
  }>;
  answers: Record<string, number>;
  questions: Question[];
}

export interface PaymentRequest {
  id: string;
  userId: string;
  studentName: string;
  studentPhone: string;
  method: 'bKash' | 'Nagad' | 'Rocket';
  senderNumber: string;
  transactionId: string;
  amount: number;
  originalPrice?: number;
  discountAmount?: number;
  finalPayableAmount?: number;
  appliedCouponCode?: string;
  discountTitleBn?: string;
  discountTitleEn?: string;
  packageId: string;
  packageNameBn: string;
  packageNameEn: string;
  packageTitle: string;
  durationDays: number;
  validityType?: 'days' | 'exam_date';
  status: 'pending' | 'approved' | 'rejected';
  rejectionReason?: string;
  requestedAt: string;
  verifiedAt?: string;
  verifiedBy?: string;
  subscriptionId?: string;
}

export interface AuditLog {
  id: string;
  userId: string;
  userName: string;
  action: string;
  details: string;
  timestamp: string;
}

export interface SupportContactSettings {
  whatsappNumber: string;
  whatsappMessage: string;
}

export interface PaymentSettings {
  bkashNumber: string;
  nagadNumber: string;
  packagePrice: number;
  instructionsBn?: string;
  instructionsEn?: string;
  whatsappNumber?: string;
  whatsappMessage?: string;
}

export type PackageDiscountType = 'percentage' | 'fixed';

export interface PackageDiscountConfig {
  enabled: boolean;
  discountType: PackageDiscountType;
  discountValue: number;
  startAt?: string;
  endAt?: string;
  promoTitleBn?: string;
  promoTitleEn?: string;
  promoDescriptionBn?: string;
  promoDescriptionEn?: string;
  couponCode?: string;
  updatedAt?: string;
}

export interface EffectivePackagePricing {
  originalPrice: number;
  discountAmount: number;
  finalPrice: number;
  hasActiveDiscount: boolean;
  couponRequired: boolean;
  couponApplied: boolean;
  couponInvalid: boolean;
  appliedCouponCode?: string;
  discountType?: PackageDiscountType;
  discountValue?: number;
  promoTitleBn?: string;
  promoTitleEn?: string;
  promoDescriptionBn?: string;
  promoDescriptionEn?: string;
  endAt?: string;
}

export interface SubscriptionPackage {
  id: string; // 'pkg_monthly' | 'pkg_pro_mock' | 'pkg_long_course' | 'pkg_exam_pass'
  nameBn: string;
  nameEn: string;
  taglineBn: string;
  taglineEn: string;
  fullDescriptionBn?: string;
  fullDescriptionEn?: string;
  price: number;
  validityType: 'days' | 'exam_date';
  durationDays?: number; // 30 for Monthly, 90 for Pro, 365 for Long Course
  accessLevel: 'pro_mock' | 'long_course' | 'all_inclusive';
  billingType?: 'monthly' | 'onetime';
  featuresBn: string[];
  featuresEn: string[];
  badgeBn?: string;
  badgeEn?: string;
  popular?: boolean;
  displayOrder?: number;
  isActive: boolean;
  isArchived: boolean;
  discount?: PackageDiscountConfig;
  // Computed server/public view fields (never exposes raw secret couponCode on public endpoints)
  originalPrice?: number;
  effectivePrice?: number;
  discountAmount?: number;
  hasActiveDiscount?: boolean;
  hasCouponCode?: boolean;
  activeDiscountType?: PackageDiscountType;
  activeDiscountValue?: number;
  activeDiscountEndAt?: string;
  promoTitleBn?: string;
  promoTitleEn?: string;
  promoDescriptionBn?: string;
  promoDescriptionEn?: string;
  createdAt: string;
  updatedAt: string;
}

export type NoticeCategory =
  | 'exam_announcement'
  | 'important_notice'
  | 'general_announcement'
  | 'payment_notice'
  | 'special_announcement';

export type NoticeAudienceType = 'all' | 'package' | 'free' | 'pro';
export type NoticeStatus = 'draft' | 'scheduled' | 'published' | 'unpublished';

export interface AdminNotice {
  id: string;
  titleBn: string;
  titleEn: string;
  messageBn: string;
  messageEn: string;
  category: NoticeCategory;
  audienceType: NoticeAudienceType;
  audiencePackageId?: string;
  status: NoticeStatus;
  scheduledAt?: string;
  publishedAt?: string;
  isPinned: boolean;
  sendPush: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  readCount?: number;
  isRead?: boolean;
  readAt?: string;
}

export interface ExamDateConfig {
  targetExamDate?: string | null; // Optional ISO string e.g. "2026-11-28T09:00:00+06:00", empty/null when unannounced
  timezone: string; // "Asia/Dhaka" (BST UTC+6)
  examDatePolicy: 'extend_all' | 'new_only'; // whether exam-date changes affect existing subscribers or only new purchases
  examPassPrice: number; // configurable price for Package C (default 650)
  examTitleBn: string;
  examTitleEn: string;
  lastUpdated: string;
}

export interface AdminAuthResponse {
  success: boolean;
  token?: string;
  adminUser?: {
    uid: string;
    email: string;
    name: string;
    role: 'admin';
  };
  error?: string;
}

export interface LeaderboardEntry {
  id: string;
  userId: string;
  studentName: string;
  examId: string;
  examTitleBn: string;
  examTitleEn: string;
  score: number;
  totalMarks: number;
  percentage: number;
  correctAnswersCount: number;
  incorrectAnswersCount: number;
  unansweredCount?: number;
  timeSpentSeconds: number;
  completedAt: string; // ISO string
  rank?: number;
}

export interface PublicLeaderboardEntry {
  rank?: number;
  studentName: string;
  examTitleBn: string;
  examTitleEn: string;
  score: number;
  totalMarks: number;
  percentage: number;
  correctAnswersCount: number;
  incorrectAnswersCount: number;
  unansweredCount: number;
  timeSpentSeconds: number;
  completedAt: string; // ISO string
}

export interface ContentChapter {
  id: string;
  sectionId: ContentSectionId;
  titleBn: string;
  titleEn: string;
  descriptionBn?: string;
  descriptionEn?: string;
  displayOrder: number;
  published: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ContentTopic {
  id: string;
  sectionId: ContentSectionId;
  chapterId: string;
  titleBn: string;
  titleEn: string;
  descriptionBn?: string;
  descriptionEn?: string;
  displayOrder: number;
  published: boolean;
  createdAt: string;
  updatedAt: string;
}

export type MaterialExtractionMethod = 'manual' | 'digital_pdf' | 'ocr_pdf' | 'hybrid_pdf' | 'csv';

export interface StudyMaterialBlock {
  id: string;
  pageNumber: number;
  heading?: string;
  blockType: 'heading' | 'paragraph' | 'section_ref' | 'table' | 'ocr_text';
  text: string;
  rows?: string[][];
  extractionMethod: 'digital' | 'ocr';
  confidence?: number;
  needsReview?: boolean;
}

export interface StudyMaterial {
  id: string;
  sectionId: ContentSectionId;
  subjectId?: CanonicalSubjectId;
  contentCategory?: ContentCategoryKey;
  chapterId?: string;
  topicId?: string;
  titleBn: string;
  titleEn: string;
  summaryBn?: string;
  summaryEn?: string;
  contentHtml: string;
  plainText: string;
  blocks: StudyMaterialBlock[];
  sourceFileName?: string;
  pageCount: number;
  extractionMethod: MaterialExtractionMethod;
  ocrLanguage?: string;
  averageConfidence?: number;
  lowConfidencePages: number[];
  needsManualReview: boolean;
  approvedByAdmin: boolean;
  approvedAt?: string;
  published: boolean;
  pdfJobId?: string;
  isDeleted?: boolean;
  deletedAt?: string | null;
  deletedBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PdfProcessingJob {
  id: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  status: 'uploaded' | 'processing' | 'needs_review' | 'approved' | 'rejected' | 'failed';
  pageCount: number;
  digitalPages: number;
  ocrPages: number;
  averageConfidence: number;
  lowConfidencePages: number[];
  errorMessage?: string;
  materialId?: string;
  sectionId?: ContentSectionId;
  chapterId?: string;
  topicId?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface MaterialBookmark {
  id: string;
  userId: string;
  materialId: string;
  blockId?: string;
  note?: string;
  createdAt: string;
}

export interface MaterialReadingProgress {
  userId: string;
  materialId: string;
  lastBlockId?: string;
  progressPercentage: number;
  completed: boolean;
  updatedAt: string;
}

export type DraftingCategory =
  | 'plaint'
  | 'written_statement'
  | 'affidavit'
  | 'application_petition'
  | 'legal_notice';

export interface DraftingItem {
  id: string;
  sectionId: 'sec_drafting' | CanonicalSubjectId;
  subjectId?: CanonicalSubjectId;
  contentCategory?: ContentCategoryKey;
  chapterId?: string;
  topicId?: string;
  category: DraftingCategory;
  titleBn: string;
  titleEn: string;
  scenarioBn?: string;
  scenarioEn?: string;
  templateTextBn: string;
  templateTextEn: string;
  explanationBn: string;
  explanationEn: string;
  statutoryBasis?: string;
  published: boolean;
  isDeleted?: boolean;
  deletedAt?: string | null;
  deletedBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProblemSolutionItem {
  id: string;
  sectionId: 'sec_problem_solution' | CanonicalSubjectId;
  subjectId?: CanonicalSubjectId;
  contentCategory?: ContentCategoryKey;
  chapterId?: string;
  topicId?: string;
  relatedSubjectId?: CanonicalSubjectId;
  titleBn: string;
  titleEn: string;
  scenarioBn: string;
  scenarioEn: string;
  applicableProvisions: string;
  reasoningStepsBn: string[];
  reasoningStepsEn: string[];
  modelAnswerBn: string;
  modelAnswerEn: string;
  explanationBn: string;
  explanationEn: string;
  published: boolean;
  isDeleted?: boolean;
  deletedAt?: string | null;
  deletedBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type CsvImportTargetType =
  | 'chapters_topics'
  | 'study_materials'
  | 'drafting_items'
  | 'problem_solutions'
  | 'written_questions'
  | 'viva_questions'
  | 'dhara'
  | 'question_answer'
  | 'drafting'
  | 'problem_solution'
  | 'general_questions'
  | 'previous_year_questions';

export interface CsvImportLog {
  id: string;
  targetType: CsvImportTargetType;
  sectionId: ContentSectionId;
  fileName: string;
  totalRows: number;
  validRows: number;
  importedCount: number;
  duplicateCount: number;
  failedCount: number;
  status: 'completed' | 'partial' | 'failed';
  errorSummary?: string;
  createdBy: string;
  createdAt: string;
}

export interface WrittenQuestion {
  id: string;
  subjectId: CanonicalSubjectId;
  contentCategory: ContentCategoryKey;
  chapterId?: string;
  topicId?: string;
  titleBn: string;
  titleEn: string;
  promptBn: string;
  promptEn: string;
  modelAnswerBn: string;
  modelAnswerEn: string;
  statutoryReference?: string;
  maxMarks: number;
  published: boolean;
  isDeleted?: boolean;
  deletedAt?: string | null;
  deletedBy?: string | null;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WrittenSubmission {
  id: string;
  writtenQuestionId: string;
  userId: string;
  studentName: string;
  studentEmail?: string;
  answerText: string;
  wordCount: number;
  status: 'draft' | 'submitted' | 'reviewed';
  awardedMarks?: number | null;
  adminFeedback?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  submittedAt: string;
  updatedAt: string;
}

export interface WrittenModelExamQuestion {
  id: string;
  subjectId: CanonicalSubjectId;
  titleBn: string;
  promptBn: string;
  statutoryReference: string;
  maxMarks: number;
}

export interface WrittenModelExam {
  id: string;
  title: string;
  description: string;
  durationMinutes: number;
  status: 'draft' | 'live' | 'closed';
  startsAt?: string | null;
  endsAt?: string | null;
  totalMarks: number;
  questionCount: number;
  createdAt?: string;
  updatedAt?: string;
  questions?: WrittenModelExamQuestion[];
  attempt?: WrittenModelExamAttempt | null;
}

export interface WrittenModelExamGrade {
  questionId: string;
  awardedMarks: number;
  maxMarks: number;
  feedback: string;
}

export interface WrittenModelExamAttempt {
  id: string;
  examId: string;
  userId: string;
  studentName: string;
  studentEmail: string;
  startedAt: string;
  dueAt: string;
  whatsappOpenedAt?: string | null;
  receivedAt?: string | null;
  status: 'in_progress' | 'whatsapp_opened' | 'received' | 'graded';
  totalAwarded?: number | null;
  overallFeedback?: string;
  resultPublishedAt?: string | null;
  gradedAt?: string | null;
  grades?: WrittenModelExamGrade[];
  examTitle?: string;
  examTotalMarks?: number;
  examQuestions?: WrittenModelExamQuestion[];
}

/** Strictly Read-Only Viva Q&A item (no audio/voice recording or viva submission records). */
export interface VivaQuestion {
  id: string;
  subjectId: CanonicalSubjectId;
  contentCategory: ContentCategoryKey;
  chapterId?: string;
  topicId?: string;
  relatedWrittenId?: string | null;
  questionBn: string;
  questionEn: string;
  modelAnswerBn: string;
  modelAnswerEn: string;
  statutoryReference?: string;
  examinerTipBn?: string;
  examinerTipEn?: string;
  published: boolean;
  isDeleted?: boolean;
  deletedAt?: string | null;
  deletedBy?: string | null;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface VivaFavouriteRecord {
  vivaQuestionId: string;
  subjectId: CanonicalSubjectId;
  createdAt: string;
  question?: VivaQuestion;
}

export type TrashEntityType =
  | 'study_material'
  | 'drafting_item'
  | 'problem_solution'
  | 'written_question'
  | 'viva_question';

export interface ContentTrashAuditEntry {
  id: string;
  entityType: TrashEntityType;
  entityId: string;
  subjectId?: CanonicalSubjectId;
  contentCategory?: ContentCategoryKey;
  titlePreview: string;
  action: 'SOFT_DELETE' | 'RESTORE' | 'PERMANENT_DELETE';
  actorUid: string;
  actorEmail?: string;
  reason?: string | null;
  timestamp: string;
}

export type SyllabusEntityType =
  | 'study_material'
  | 'written_question'
  | 'drafting_item'
  | 'problem_solution';

export interface SyllabusCatalogItem {
  itemKey: string;
  entityType: SyllabusEntityType;
  entityId: string;
  subjectId: CanonicalSubjectId;
  contentCategory: ContentCategoryKey;
  titleBn: string;
  titleEn: string;
  subtitleBn?: string;
  subtitleEn?: string;
  updatedAt?: string;
}

export interface SyllabusCompletionRecord {
  id?: string;
  userId: string;
  itemKey: string;
  entityType: SyllabusEntityType;
  entityId: string;
  subjectId: CanonicalSubjectId;
  contentCategory: ContentCategoryKey;
  completed: boolean;
  completedAt: string | null;
  updatedAt: string;
}

export interface SyllabusCategoryProgress {
  category: ContentCategoryKey;
  labelBn: string;
  labelEn: string;
  totalItems: number;
  completedItems: number;
  remainingItems: number;
  percentage: number;
}

export interface SyllabusSubjectProgress {
  subjectId: CanonicalSubjectId;
  code: string;
  nameBn: string;
  nameEn: string;
  locked: boolean;
  totalItems: number;
  completedItems: number;
  remainingItems: number;
  percentage: number;
  categories: SyllabusCategoryProgress[];
}

export interface SyllabusRecentCompletion {
  itemKey: string;
  entityType: SyllabusEntityType;
  entityId: string;
  subjectId: CanonicalSubjectId;
  contentCategory: ContentCategoryKey;
  titleBn: string;
  titleEn: string;
  completedAt: string;
}

export interface SyllabusProgressDashboard {
  totalItems: number;
  completedItems: number;
  remainingItems: number;
  overallPercentage: number;
  completedItemKeys: string[];
  subjects: SyllabusSubjectProgress[];
  recentlyCompleted: SyllabusRecentCompletion[];
  nextRecommendedItem: SyllabusCatalogItem | null;
  isTrialRestricted: boolean;
  calculatedAt: string;
}

