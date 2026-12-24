import { DESIGNATED_MODEL_TEST_IDS, type Exam } from '../types';

export type FullMockSelectionReason =
  | 'SUBSCRIPTION_REQUIRED'
  | 'NO_ACTIVE_FULL_MOCK';

export interface FullMockSelectionResult {
  exam: Exam | null;
  reason?: FullMockSelectionReason;
  messageBn?: string;
  messageEn?: string;
}

export interface SelectEligibleFullMockParams {
  exams: Exam[];
  isSubscriptionActive: boolean;
  isVerifiedAdmin?: boolean;
  takenExamIds?: ReadonlySet<string> | string[];
}

export function isDesignatedFixedModelTest(
  examOrId: Pick<Exam, 'id' | 'isDesignatedFixedModelTest'> | string | null | undefined
): boolean {
  if (!examOrId) return false;
  if (typeof examOrId === 'string') {
    return (DESIGNATED_MODEL_TEST_IDS as readonly string[]).includes(examOrId.trim());
  }
  if (examOrId.isDesignatedFixedModelTest === true) return true;
  return (DESIGNATED_MODEL_TEST_IDS as readonly string[]).includes(String(examOrId.id || '').trim());
}

export function getDesignatedFixedModelTests(exams: readonly Exam[]): Exam[] {
  const rankMap = new Map<string, number>(
    DESIGNATED_MODEL_TEST_IDS.map((id, idx) => [id, idx])
  );
  return exams
    .filter(e => !e.isDeleted && isDesignatedFixedModelTest(e))
    .slice()
    .sort((a, b) => {
      const ra = rankMap.get(a.id) ?? 999;
      const rb = rankMap.get(b.id) ?? 999;
      return ra - rb || a.id.localeCompare(b.id);
    });
}

/**
 * Identifies demo full mock exams without hardcoding any specific exam ID.
 * In Sanad Prep BD, unpaid full mocks (!exam.isPaid) and exams explicitly labeled
 * as Demo / ডেমো represent the Free Demo experience and must not be launched by
 * the genuine "Start 60-Minute Mock Test" CTA.
 */
export function isDemoFullMockExam(exam: Exam): boolean {
  if (!exam || exam.isDeleted === true) return false;
  if ((exam.type as string) === 'free_demo') return true;
  if (exam.type !== 'full_mock') return false;
  const meta = exam as Exam & { isDemo?: boolean; isDemoSample?: boolean };
  if (meta.isDemo === true || meta.isDemoSample === true) return true;

  const combinedText = `${exam.titleBn || ''} ${exam.titleEn || ''} ${exam.descriptionBn || ''} ${exam.descriptionEn || ''}`.toLowerCase();
  return (
    combinedText.includes('free demo') ||
    combinedText.includes('নিজেকে যাচাই') ||
    combinedText.includes('যাচাই করুন') ||
    combinedText.includes('verification exam') ||
    combinedText.includes('verification test') ||
    combinedText.includes('ফ্রি ডেমো') ||
    /\bdemo\b/.test(combinedText) ||
    combinedText.includes('ডেমো')
  );
}

/**
 * Checks whether an exam is a genuine, published, active full mock test
 * (excluding deleted exams, demo exams, drafts/unpublished exams, inactive exams, and exams
 * currently undergoing snapshot conversion).
 */
export function isGenuineActiveFullMock(exam: Exam, nowMs: number = Date.now()): boolean {
  if (!exam || exam.type !== 'full_mock' || exam.isDeleted === true) return false;
  if (exam.published === false) return false;
  if (exam.isActive !== true) return false;

  const scheduledDate = typeof exam.scheduledDate === 'string' ? exam.scheduledDate.trim() : '';
  if (scheduledDate) {
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(scheduledDate);
    const scheduledMs = Date.parse(dateOnly ? `${scheduledDate}T12:00:00+06:00` : scheduledDate);
    if (!Number.isFinite(scheduledMs) || scheduledMs > nowMs) return false;
  }

  const pendingConversion =
    (exam as Exam & { conversionState?: { status?: string } }).conversionState?.status === 'pending';
  if (pendingConversion) return false;


  if (isDemoFullMockExam(exam)) return false;
  return true;
}

/**
 * Checks whether an exam is eligible to appear in official leaderboard rankings.
 * Excludes subject tests, custom tests, demo tests, unpublished/inactive exams, and deleted exams.
 */
export function isLeaderboardEligibleExam(exam: Exam | null | undefined): boolean {
  if (!exam || exam.type !== 'full_mock' || exam.isDeleted === true) return false;
  if (exam.published === false) return false;
  if (exam.isActive !== true) return false;
  if (isDemoFullMockExam(exam)) return false;
  return true;
}

export interface FullMockExamListResult {
  exams: Exam[];
  reason?: FullMockSelectionReason;
  messageBn?: string;
  messageEn?: string;
}

/**
 * Returns all eligible, genuine, active, published, student-accessible full mock tests.
 * Demo exams are strictly excluded, no exam IDs are hardcoded, and when none are
 * available a clear localized message is returned without falling back to Demo.
 */
export function getEligibleFullMockExams({
  exams
}: Omit<SelectEligibleFullMockParams, 'takenExamIds'>): FullMockExamListResult {
  const activePublishedFullMocks = exams.filter(exam => isGenuineActiveFullMock(exam));

  if (activePublishedFullMocks.length === 0) {
    return {
      exams: [],
      reason: 'NO_ACTIVE_FULL_MOCK',
      messageBn:
        'বর্তমানে কোনো সক্রিয় ৬০ মিনিটের পূর্ণাঙ্গ মডেল টেস্ট চালু নেই। অ্যাডমিন কর্তৃক পূর্ণাঙ্গ মডেল টেস্ট চালু হলে এখান থেকেই অংশগ্রহণ করতে পারবেন।',
      messageEn:
        'No active 60-minute full mock test is currently available. Please check back once an admin activates a full mock exam.'
    };
  }

  // Free, Paid and Complimentary students see the same LIVE Model Test list.
  // Access and the three-test free quota are enforced at launch by the backend.
  return {
    exams: activePublishedFullMocks
  };
}
export function getEligibleDesignatedModelTests({
  exams,
  isSubscriptionActive,
  isVerifiedAdmin = false
}: Omit<SelectEligibleFullMockParams, 'takenExamIds'>): FullMockExamListResult {
  return getEligibleFullMockExams({
    exams: getDesignatedFixedModelTests(exams),
    isSubscriptionActive,
    isVerifiedAdmin
  });
}

/**
 * Selects an eligible, genuine, active, published, student-accessible full mock test.
 * Never hardcodes an exam ID and never falls back to a demo exam when no eligible
 * full mock exists.
 */
export function selectEligibleFullMockExam({
  exams,
  isSubscriptionActive,
  isVerifiedAdmin = false,
  takenExamIds
}: SelectEligibleFullMockParams): FullMockSelectionResult {
  const listResult = getEligibleFullMockExams({
    exams,
    isSubscriptionActive,
    isVerifiedAdmin
  });

  if (listResult.exams.length === 0) {
    return {
      exam: null,
      reason: listResult.reason,
      messageBn: listResult.messageBn,
      messageEn: listResult.messageEn
    };
  }

  const takenSet =
    takenExamIds instanceof Set
      ? takenExamIds
      : new Set(Array.isArray(takenExamIds) ? takenExamIds : []);

  // A Free student may start at most three distinct Model Tests.
  if (!isSubscriptionActive && !isVerifiedAdmin && takenSet.size >= 3) {
    return {
      exam: null,
      reason: 'SUBSCRIPTION_REQUIRED',
      messageBn:
        'আপনার ফ্রি ৩টি মডেল টেস্টের সুযোগ শেষ হয়েছে। পরবর্তী মডেল টেস্টে অংশ নিতে পেইড সাবস্ক্রিপশন অথবা কমপ্লিমেন্টারি প্যাকেজ প্রয়োজন।',
      messageEn:
        'Your three free Model Tests have been used. An active Paid Subscription or Complimentary Package is required for further Model Tests.'
    };
  }

  const untakenExam = listResult.exams.find(exam => !takenSet.has(exam.id));

  if (!untakenExam) {
    return {
      exam: null,
      reason: 'NO_ACTIVE_FULL_MOCK',
      messageBn: 'আপনি বর্তমানে সব সক্রিয় মডেল টেস্টে অংশগ্রহণ করেছেন।',
      messageEn: 'You have already attempted all currently active Model Tests.'
    };
  }

  return {
    exam: untakenExam
  };
}