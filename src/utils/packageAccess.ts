import {
  FREE_TRIAL_DURATION_HOURS,
  FREE_TRIAL_PACKAGE_ID,
  type FreeTrialAccess,
  type Language,
  type SubscriptionPackage,
  type UserSubscription
} from '../types/index.ts';

export type PackageCapabilityKey =
  | 'fullMock'
  | 'questionBank'
  | 'subjectPractice'
  | 'pyqPractice'
  | 'favourites';

export interface PackageAccessProfile {
  hasActiveAccess: boolean;
  isOwner: boolean;
  isTrialAccess?: boolean;
  packageId: string | null;
  accessLevel: 'free' | 'free_trial' | 'pro_mock' | 'monthly' | 'long_course' | 'all_inclusive' | 'owner';
  fullMock: boolean;
  questionBank: boolean;
  subjectPractice: boolean;
  pyqPractice: boolean;
  favourites: boolean;
}

const EMPTY_ACCESS: PackageAccessProfile = {
  hasActiveAccess: false,
  isOwner: false,
  packageId: null,
  accessLevel: 'free',
  fullMock: false,
  questionBank: false,
  subjectPractice: false,
  pyqPractice: false,
  favourites: false
};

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

export function evaluatePackageAccess(params: {
  isOwner?: boolean;
  activeSubscription?: Pick<UserSubscription, 'packageId' | 'status' | 'expiresAt'> | null;
  activePackageId?: string | null;
  packageObj?: Pick<SubscriptionPackage, 'id' | 'accessLevel'> | null;
  hasActiveFallback?: boolean;
  freeTrial?: Pick<FreeTrialAccess, 'status' | 'trialGranted' | 'expiresAt'> | null;
  nowMs?: number;
}): PackageAccessProfile {
  if (params.isOwner) {
    return {
      hasActiveAccess: true,
      isOwner: true,
      packageId: 'owner_admin',
      accessLevel: 'owner',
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

    // Final approved package matrix:
    // - Free / inactive / unknown: all 5 capabilities disabled
    // - All paid packages (pkg_pro_mock, pkg_monthly, pkg_long_course, pkg_exam_pass): all 5 capabilities enabled
    if (resolvedPackageId === 'pkg_long_course' || resolvedLevel === 'long_course') {
      return {
        hasActiveAccess: true,
        isOwner: false,
        packageId: resolvedPackageId || 'pkg_long_course',
        accessLevel: 'long_course',
        fullMock: true,
        questionBank: true,
        subjectPractice: true,
        pyqPractice: true,
        favourites: true
      };
    }

    if (resolvedPackageId === 'pkg_exam_pass' || resolvedLevel === 'all_inclusive') {
      return {
        hasActiveAccess: true,
        isOwner: false,
        packageId: resolvedPackageId || 'pkg_exam_pass',
        accessLevel: 'all_inclusive',
        fullMock: true,
        questionBank: true,
        subjectPractice: true,
        pyqPractice: true,
        favourites: true
      };
    }

    if (resolvedPackageId === 'pkg_monthly' || resolvedPackageId === 'pkg_verification_promo') {
      return {
        hasActiveAccess: true,
        isOwner: false,
        packageId: resolvedPackageId,
        accessLevel: 'monthly',
        fullMock: true,
        questionBank: true,
        subjectPractice: true,
        pyqPractice: true,
        favourites: true
      };
    }

    if (
      resolvedPackageId === 'pkg_pro_mock' ||
      resolvedLevel === 'pro_mock' ||
      (params.hasActiveFallback && !resolvedPackageId)
    ) {
      return {
        hasActiveAccess: true,
        isOwner: false,
        packageId: resolvedPackageId || 'pkg_pro_mock',
        accessLevel: 'pro_mock',
        fullMock: true,
        questionBank: true,
        subjectPractice: true,
        pyqPractice: true,
        favourites: true
      };
    }
  }

  // Active 72-hour universal free trial (strictly fallback after paid subscriptions so paid entitlements always win)
  if (isFreeTrialActive(params.freeTrial, nowMs)) {
    return {
      hasActiveAccess: true,
      isOwner: false,
      isTrialAccess: true,
      packageId: FREE_TRIAL_PACKAGE_ID,
      accessLevel: 'free_trial',
      fullMock: true,
      questionBank: true,
      subjectPractice: true,
      pyqPractice: true,
      favourites: true
    };
  }

  // Free / expired / unknown package -> fail closed
  return { ...EMPTY_ACCESS };
}

export function hasPackageCapability(
  access: PackageAccessProfile,
  capability: PackageCapabilityKey
): boolean {
  return Boolean(access[capability]);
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
          ? 'এই ৬০ মিনিটের পূর্ণাঙ্গ মডেল টেস্টটি আনলক করতে সক্রিয় সাবস্ক্রিপশন প্রয়োজন।'
          : 'An active subscription is required to access full 60-minute model tests.';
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
