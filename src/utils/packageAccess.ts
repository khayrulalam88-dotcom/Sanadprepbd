import {
  COMPLIMENTARY_CANONICAL_PACKAGE_IDS,
  FREE_TRIAL_DURATION_HOURS,
  FREE_TRIAL_PACKAGE_ID,
  MAX_TRIAL_MODEL_TESTS,
  type ComplimentaryCanonicalPackageId,
  type ComplimentaryPackageAccess,
  type Exam,
  type FreeTrialAccess,
  type Language,
  type StudentAccessTier,
  type SubscriptionPackage,
  type TrialModelTestStatus,
  type TrialModelTestsConfig,
  type UserSubscription
} from '../types/index.ts';

export { MAX_TRIAL_MODEL_TESTS };

export type PackageCapabilityKey =
  | 'fullMock'
  | 'questionBank'
  | 'subjectPractice'
  | 'pyqPractice'
  | 'favourites';

export const FREE_TOUR_ALLOWED_SUBJECT_IDS = ['sub_cpc', 'sub_sra'] as const;
export type FreeTourAllowedSubjectId = (typeof FREE_TOUR_ALLOWED_SUBJECT_IDS)[number];

export interface PackageAccessProfile {
  hasActiveAccess: boolean;
  isOwner: boolean;
  isTrialAccess?: boolean;
  isComplimentaryAccess?: boolean;
  accessSource?: StudentAccessTier;
  packageId: string | null;
  accessLevel: 'free' | 'free_trial' | 'pro_mock' | 'monthly' | 'long_course' | 'all_inclusive' | 'owner';
  allowedSubjectIds?: string[] | null;
  fullMock: boolean;
  questionBank: boolean;
  subjectPractice: boolean;
  pyqPractice: boolean;
  favourites: boolean;
}

const EMPTY_ACCESS: PackageAccessProfile = {
  hasActiveAccess: false,
  isOwner: false,
  isTrialAccess: false,
  isComplimentaryAccess: false,
  accessSource: 'free',
  packageId: null,
  accessLevel: 'free',
  allowedSubjectIds: [],
  fullMock: false,
  questionBank: false,
  subjectPractice: false,
  pyqPractice: false,
  favourites: false
};

export function isCanonicalComplimentaryPackageId(
  packageId: unknown
): packageId is ComplimentaryCanonicalPackageId {
  return (
    typeof packageId === 'string' &&
    (COMPLIMENTARY_CANONICAL_PACKAGE_IDS as readonly string[]).includes(packageId.trim())
  );
}

export function isComplimentaryAccessActive(
  complimentaryAccess?: Pick<ComplimentaryPackageAccess, 'status' | 'packageId' | 'expiresAt'> | null,
  nowMs: number = Date.now()
): boolean {
  if (!complimentaryAccess || complimentaryAccess.status !== 'active') {
    return false;
  }
  if (!isCanonicalComplimentaryPackageId(complimentaryAccess.packageId)) {
    return false;
  }
  if (!complimentaryAccess.expiresAt) return false;
  const expiresAtMs = Date.parse(complimentaryAccess.expiresAt);
  return Number.isFinite(expiresAtMs) && expiresAtMs > nowMs;
}

export function isFreeTrialActive(
  freeTrial?: Pick<FreeTrialAccess, 'status' | 'trialGranted' | 'expiresAt'> | null,
  nowMs: number = Date.now()
): boolean {
  if (!freeTrial || freeTrial.status !== 'active' || freeTrial.trialGranted === false) {
    return false;
  }
  if (!freeTrial.expiresAt) return false;
  const expiresAtMs = Date.parse(freeTrial.expiresAt);
  return Number.isFinite(expiresAtMs) && expiresAtMs > nowMs;
}

export function buildFreeTrialAccessSummary(params: {
  registeredAt: string;
  activatedAt: string;
  expiresAt: string;
  trialGranted: boolean;
  denialReason?: string | null;
  nowMs?: number;
}): FreeTrialAccess {
  const nowMs = params.nowMs ?? Date.now();
  const expiresAtMs = Date.parse(params.expiresAt);
  const validExpiry = Number.isFinite(expiresAtMs);
  const remainingMs = validExpiry ? Math.max(0, expiresAtMs - nowMs) : 0;
  const isActive = Boolean(params.trialGranted && validExpiry && expiresAtMs > nowMs);
  return {
    eligible: isActive,
    status: isActive ? 'active' : 'expired',
    trialGranted: Boolean(params.trialGranted),
    registeredAt: params.registeredAt,
    activatedAt: params.activatedAt,
    expiresAt: params.expiresAt,
    durationHours: FREE_TRIAL_DURATION_HOURS,
    remainingMs,
    isExpired: !isActive,
    denialReason: params.denialReason ?? null
  };
}

export function createIneligibleFreeTrialSummary(
  status: 'not_applicable' | 'ineligible' = 'ineligible',
  denialReason?: string | null
): FreeTrialAccess {
  return {
    eligible: false,
    status,
    trialGranted: false,
    registeredAt: null,
    activatedAt: null,
    expiresAt: null,
    durationHours: FREE_TRIAL_DURATION_HOURS,
    remainingMs: 0,
    isExpired: status === 'ineligible',
    denialReason: denialReason ?? null
  };
}

function resolveAccessProfileForPackage(params: {
  packageId: string;
  accessLevel?: SubscriptionPackage['accessLevel'];
  allowEmptyFallback?: boolean;
  accessSource: 'paid' | 'complimentary';
}): PackageAccessProfile | null {
  const { packageId, accessLevel, allowEmptyFallback, accessSource } = params;
  const isComplimentaryAccess = accessSource === 'complimentary';

  // Final approved package matrix:
  // - Free / inactive / unknown: all 5 capabilities disabled
  // - All paid & complimentary canonical packages (pkg_pro_mock, pkg_monthly, pkg_long_course, pkg_exam_pass): all 5 capabilities enabled
  if (packageId === 'pkg_long_course' || accessLevel === 'long_course') {
    return {
      hasActiveAccess: true,
      isOwner: false,
      isTrialAccess: false,
      isComplimentaryAccess,
      accessSource,
      packageId: packageId || 'pkg_long_course',
      accessLevel: 'long_course',
      allowedSubjectIds: null,
      fullMock: true,
      questionBank: true,
      subjectPractice: true,
      pyqPractice: true,
      favourites: true
    };
  }

  if (packageId === 'pkg_exam_pass' || accessLevel === 'all_inclusive') {
    return {
      hasActiveAccess: true,
      isOwner: false,
      isTrialAccess: false,
      isComplimentaryAccess,
      accessSource,
      packageId: packageId || 'pkg_exam_pass',
      accessLevel: 'all_inclusive',
      allowedSubjectIds: null,
      fullMock: true,
      questionBank: true,
      subjectPractice: true,
      pyqPractice: true,
      favourites: true
    };
  }

  if (packageId === 'pkg_monthly') {
    return {
      hasActiveAccess: true,
      isOwner: false,
      isTrialAccess: false,
      isComplimentaryAccess,
      accessSource,
      packageId,
      accessLevel: 'monthly',
      allowedSubjectIds: null,
      fullMock: true,
      questionBank: true,
      subjectPractice: true,
      pyqPractice: true,
      favourites: true
    };
  }

  if (
    packageId === 'pkg_pro_mock' ||
    accessLevel === 'pro_mock' ||
    (allowEmptyFallback && !packageId)
  ) {
    return {
      hasActiveAccess: true,
      isOwner: false,
      isTrialAccess: false,
      isComplimentaryAccess,
      accessSource,
      packageId: packageId || 'pkg_pro_mock',
      accessLevel: 'pro_mock',
      allowedSubjectIds: null,
      fullMock: true,
      questionBank: true,
      subjectPractice: true,
      pyqPractice: true,
      favourites: true
    };
  }

  return null;
}

export function evaluatePackageAccess(params: {
  isOwner?: boolean;
  isAuthenticated?: boolean;
  activeSubscription?: Pick<UserSubscription, 'packageId' | 'status' | 'expiresAt'> | null;
  activePackageId?: string | null;
  packageObj?: Pick<SubscriptionPackage, 'id' | 'accessLevel'> | null;
  hasActiveFallback?: boolean;
  complimentaryAccess?: Pick<ComplimentaryPackageAccess, 'status' | 'packageId' | 'expiresAt'> | null;
  freeTrial?: Pick<FreeTrialAccess, 'status' | 'trialGranted' | 'expiresAt'> | null;
  nowMs?: number;
}): PackageAccessProfile {
  if (params.isOwner) {
    return {
      hasActiveAccess: true,
      isOwner: true,
      isTrialAccess: false,
      isComplimentaryAccess: false,
      accessSource: 'owner',
      packageId: 'owner_admin',
      accessLevel: 'owner',
      allowedSubjectIds: null,
      fullMock: true,
      questionBank: true,
      subjectPractice: true,
      pyqPractice: true,
      favourites: true
    };
  }

  const nowMs = params.nowMs ?? Date.now();
  const sub = params.activeSubscription;

  let isSubActive = false;
  if (sub) {
    const expMs = Date.parse(sub.expiresAt);
    isSubActive = sub.status === 'active' && Number.isFinite(expMs) && expMs > nowMs;
  } else if (params.hasActiveFallback) {
    isSubActive = true;
  }

  if (isSubActive) {
    const resolvedPackageId = String(sub?.packageId || params.activePackageId || params.packageObj?.id || '').trim();
    const resolvedLevel = params.packageObj?.accessLevel;
    const paidProfile = resolveAccessProfileForPackage({
      packageId: resolvedPackageId,
      accessLevel: resolvedLevel,
      allowEmptyFallback: Boolean(params.hasActiveFallback),
      accessSource: 'paid'
    });
    if (paidProfile) {
      return paidProfile;
    }
  }

  // Active Admin-granted complimentary package (identical 5-capability unlock without creating fake payments)
  if (isComplimentaryAccessActive(params.complimentaryAccess, nowMs)) {
    const compPkgId = String(params.complimentaryAccess!.packageId).trim();
    const compProfile = resolveAccessProfileForPackage({
      packageId: compPkgId,
      accessSource: 'complimentary'
    });
    if (compProfile) {
      return compProfile;
    }
  }

  // Unauthenticated guest visitors have no active student session access
  if (params.isAuthenticated === false) {
    return { ...EMPTY_ACCESS };
  }

  // Permanent Free Student Tier (no 72h expiry): CPC & Specific Relief Act (SRA) + 3 Free Model Tests
  return {
    hasActiveAccess: true,
    isOwner: false,
    isTrialAccess: true,
    isComplimentaryAccess: false,
    accessSource: 'free',
    packageId: FREE_TRIAL_PACKAGE_ID,
    accessLevel: 'free',
    allowedSubjectIds: [...FREE_TOUR_ALLOWED_SUBJECT_IDS],
    fullMock: false,
    questionBank: true,
    subjectPractice: true,
    pyqPractice: true,
    favourites: true
  };
}

export function hasPackageCapability(
  access: PackageAccessProfile,
  capability: PackageCapabilityKey
): boolean {
  return Boolean(access[capability]);
}

export function isTrialModelTestUnlocked(
  examId: string,
  trialConfigOrStatus?:
    | Partial<Pick<TrialModelTestsConfig, 'examIds'>>
    | Partial<Pick<TrialModelTestStatus, 'selectedExamIds'>>
    | null
): boolean {
  const cleanId = typeof examId === 'string' ? examId.trim() : '';
  if (!cleanId || !trialConfigOrStatus) return false;
  const ids = Array.isArray((trialConfigOrStatus as { selectedExamIds?: unknown }).selectedExamIds)
    ? (trialConfigOrStatus as { selectedExamIds: string[] }).selectedExamIds
    : Array.isArray((trialConfigOrStatus as { examIds?: unknown }).examIds)
    ? (trialConfigOrStatus as { examIds: string[] }).examIds
    : [];
  return ids.slice(0, MAX_TRIAL_MODEL_TESTS).includes(cleanId);
}

export interface ExamLaunchAccessCheck {
  allowed: boolean;
  reason?:
    | 'SUBSCRIPTION_REQUIRED'
    | 'SUBJECT_LOCKED_IN_FREE_TOUR'
    | 'TRIAL_MODEL_TEST_LIMIT_REACHED'
    | 'EXAM_INACTIVE';
}

export function hasExamLaunchAccess(
  access: Pick<PackageAccessProfile, 'hasActiveAccess' | 'isOwner' | 'isTrialAccess' | 'fullMock'>,
  exam: Pick<Exam, 'id' | 'type' | 'isActive' | 'published' | 'isDeleted' | 'subjectId'>,
  trialStatus?: Pick<
    TrialModelTestStatus,
    'selectedExamIds' | 'attemptsRemaining' | 'attemptedExamIds' | 'inProgressExamId'
  > | null
): ExamLaunchAccessCheck {
  if (access.isOwner) return { allowed: true };
  if (!access.hasActiveAccess) return { allowed: false, reason: 'SUBSCRIPTION_REQUIRED' };
  if (exam.isDeleted || exam.published === false || exam.isActive === false) {
    return { allowed: false, reason: 'EXAM_INACTIVE' };
  }

  if (exam.type === 'subject_test' && exam.subjectId && !isSubjectAccessible(access, exam.subjectId)) {
    return { allowed: false, reason: 'SUBJECT_LOCKED_IN_FREE_TOUR' };
  }

  if (access.fullMock) {
    return { allowed: true };
  }

  // Free Student Tier (no time expiry): first 3 Model Tests are free anytime
  if (access.isTrialAccess) {
    if (exam.type !== 'full_mock') {
      return { allowed: false, reason: 'SUBSCRIPTION_REQUIRED' };
    }
    if (trialStatus?.inProgressExamId === exam.id) {
      return { allowed: true };
    }
    const selectedIds = Array.isArray(trialStatus?.selectedExamIds)
      ? trialStatus!.selectedExamIds.filter(Boolean)
      : [];
    if (selectedIds.length > 0 && !isTrialModelTestUnlocked(exam.id, trialStatus)) {
      return { allowed: false, reason: 'SUBSCRIPTION_REQUIRED' };
    }
    const alreadyAttempted = Array.isArray(trialStatus?.attemptedExamIds)
      ? trialStatus!.attemptedExamIds.includes(exam.id)
      : false;
    if (alreadyAttempted) {
      return { allowed: true };
    }
    if (Number(trialStatus?.attemptsRemaining ?? 0) <= 0) {
      return { allowed: false, reason: 'TRIAL_MODEL_TEST_LIMIT_REACHED' };
    }
    return { allowed: true };
  }

  return { allowed: false, reason: 'SUBSCRIPTION_REQUIRED' };
}

export function isSubjectAccessible(
  access: Pick<PackageAccessProfile, 'hasActiveAccess' | 'isOwner' | 'isTrialAccess' | 'allowedSubjectIds'>,
  subjectId?: string | null
): boolean {
  if (access.isOwner) return true;
  if (!access.hasActiveAccess) return false;
  const cleanId = typeof subjectId === 'string' ? subjectId.trim() : '';
  const allowedList =
    access.allowedSubjectIds !== undefined
      ? access.allowedSubjectIds
      : access.isTrialAccess
      ? [...FREE_TOUR_ALLOWED_SUBJECT_IDS]
      : null;

  if (allowedList === null) return true;
  if (!cleanId || cleanId === 'all') {
    return allowedList.length > 0;
  }
  return allowedList.includes(cleanId);
}

export function getSubjectAccessDenialMessage(
  _subjectId?: string | null,
  language: Language = 'bn',
  isTrialActive = false
): string {
  if (isTrialActive) {
    return language === 'bn'
      ? 'ফ্রি অ্যাকাউন্টে দেওয়ানি কার্যবিধি (CPC) এবং সুনির্দিষ্ট প্রতিকার আইন (SRA) স্থায়ীভাবে আনলক রয়েছে। এই বিষয়সহ সকল ৭টি বিষয় আনলক করতে পেইড সাবস্ক্রিপশন গ্রহণ করুন।'
      : 'Free accounts permanently unlock Code of Civil Procedure (CPC) and Specific Relief Act (SRA). Upgrade to a paid subscription to unlock all 7 Bar Council subjects.';
  }
  return getPackageAccessDenialMessage('subjectPractice', language, false);
}

export function getPackageAccessDenialMessage(
  capability: PackageCapabilityKey,
  language: Language = 'bn',
  hasActiveSub = false
): string {
  if (!hasActiveSub) {
    switch (capability) {
      case 'fullMock':
        return language === 'bn'
          ? '৬০ মিনিটের পূর্ণাঙ্গ মডেল টেস্ট ও বিষয়ভিত্তিক সময়বদ্ধ পরীক্ষায় অংশ নিতে সক্রিয় পেইড সাবস্ক্রিপশন প্রয়োজন।'
          : 'An active paid subscription is required to access 60-minute Model Tests and timed exams.';
      case 'questionBank':
        return language === 'bn'
          ? 'প্রশ্ন সম্ভার (Question Bank) দেখতে সক্রিয় পেইড সাবস্ক্রিপশন প্রয়োজন।'
          : 'An active paid subscription is required to access the Question Bank.';
      case 'subjectPractice':
        return language === 'bn'
          ? '৭টি মূল আইনের বিষয়ভিত্তিক অনুশীলন করতে সক্রিয় পেইড সাবস্ক্রিপশন প্রয়োজন।'
          : 'An active paid subscription is required for subject-wise practice.';
      case 'pyqPractice':
        return language === 'bn'
          ? 'বিগত বছরের প্রশ্ন অনুশীলন করতে সক্রিয় পেইড সাবস্ক্রিপশন প্রয়োজন।'
          : 'An active paid subscription is required for Previous Year Question Practice.';
      case 'favourites':
        return language === 'bn'
          ? 'প্রিয় প্রশ্ন সংরক্ষণ ও অনুশীলন করতে সক্রিয় পেইড সাবস্ক্রিপশন প্রয়োজন।'
          : 'An active paid subscription is required to save and review favourite questions.';
    }
  }

  switch (capability) {
    case 'pyqPractice':
      return language === 'bn'
        ? 'বিগত বছরের প্রশ্ন অনুশীলন করতে সক্রিয় পেইড সাবস্ক্রিপশন প্রয়োজন।'
        : 'An active paid subscription is required for Previous Year Question Practice.';
    case 'questionBank':
      return language === 'bn'
        ? 'প্রশ্ন সম্ভার (Question Bank) দেখতে সক্রিয় পেইড সাবস্ক্রিপশন প্রয়োজন।'
        : 'An active paid subscription is required to access the Question Bank.';
    case 'subjectPractice':
      return language === 'bn'
        ? '৭টি মূল আইনের বিষয়ভিত্তিক অনুশীলন করতে সক্রিয় পেইড সাবস্ক্রিপশন প্রয়োজন।'
        : 'An active paid subscription is required for subject-wise practice.';
    case 'favourites':
      return language === 'bn'
        ? 'প্রিয় প্রশ্ন সংরক্ষণ ও অনুশীলন করতে সক্রিয় পেইড সাবস্ক্রিপশন প্রয়োজন।'
        : 'An active paid subscription is required to save and review favourite questions.';
    case 'fullMock':
    default:
      return language === 'bn'
        ? 'এই ৬০ মিনিটের পূর্ণাঙ্গ মডেল টেস্টে অংশ নিতে সক্রিয় পেইড সাবস্ক্রিপশন প্রয়োজন।'
        : 'An active paid subscription is required for this full model test.';
  }
}
