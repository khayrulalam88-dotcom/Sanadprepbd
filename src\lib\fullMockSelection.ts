import type { Exam } from '../types';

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

/**
 * Identifies demo full mock exams without hardcoding any specific exam ID.
 * In Sanad Prep BD, unpaid full mocks (!exam.isPaid) and exams explicitly labeled
 * as Demo / ডেমো represent the Free Demo experience and must not be launched by
 * the genuine "Start 60-Minute Mock Test" CTA.
 */
export function isDemoFullMockExam(exam: Exam): boolean {
  if (!exam || exam.type !== 'full_mock' || exam.isDeleted === true) return false;
  const meta = exam as Exam & { isDemo?: boolean; isDemoSample?: boolean };
  if (meta.isDemo === true || meta.isDemoSample === true) return true;
  if (!exam.isPaid) return true;

  const combinedText = `${exam.titleBn || ''} ${exam.titleEn || ''} ${exam.descriptionBn || ''} ${exam.descriptionEn || ''}`.toLowerCase();
  return (
    combinedText.includes('free demo') ||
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
export function isGenuineActiveFullMock(exam: Exam): boolean {
  if (!exam || exam.type !== 'full_mock' || exam.isDeleted === true) return false;
  if (exam.published === false) return false;
  if (exam.isActive !== true) return false;

  const pendingConversion =
    (exam as Exam & { conversionState?: { status?: string } }).conversionState?.status === 'pending';
  if (pendingConversion) return false;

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
  exams,
  isSubscriptionActive,
  isVerifiedAdmin = false
}: Omit<SelectEligibleFullMockParams, 'takenExamIds'>): FullMockExamListResult {
  const activePublishedFullMocks = exams.filter(isGenuineActiveFullMock);
  const canAccessPaidMocks = Boolean(isSubscriptionActive || isVerifiedAdmin);

  const accessibleFullMocks = activePublishedFullMocks.filter(
    exam => !exam.isPaid || canAccessPaidMocks
  );

  if (accessibleFullMocks.length === 0) {
    if (activePublishedFullMocks.length > 0 && !canAccessPaidMocks) {
      return {
        exams: [],
        reason: 'SUBSCRIPTION_REQUIRED',
        messageBn:
          'সক্রিয় ৬০ মিনিটের পূর্ণাঙ্গ মডেল টেস্টে অংশ নিতে প্রো সাবস্ক্রিপশন প্রয়োজন। অনুগ্রহ করে সাবস্ক্রিপশন প্যাকেজ সক্রিয় করুন অথবা ড্যাশবোর্ডের ফ্রি ডেমো টেস্টটি অনুশীলন করুন।',
        messageEn:
          'An active Pro subscription is required to access live 60-minute full mock tests. Please activate a subscription plan or try the Free Demo on the dashboard.'
      };
    }

    return {
      exams: [],
      reason: 'NO_ACTIVE_FULL_MOCK',
      messageBn:
        'বর্তমানে কোনো সক্রিয় ৬০ মিনিটের পূর্ণাঙ্গ মডেল টেস্ট চালু নেই। অ্যাডমিন কর্তৃক পূর্ণাঙ্গ মডেল টেস্ট চালু হলে এখান থেকেই অংশগ্রহণ করতে পারবেন।',
      messageEn:
        'No active 60-minute full mock test is currently available. Please check back once an admin activates a full mock exam.'
    };
  }

  return {
    exams: accessibleFullMocks
  };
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

  const untakenExam = listResult.exams.find(exam => !takenSet.has(exam.id));
  return {
    exam: untakenExam ?? listResult.exams[0]
  };
}
