import {
  COMPLIMENTARY_CANONICAL_PACKAGE_IDS,
  FREE_TRIAL_DURATION_HOURS,
  FREE_TRIAL_PACKAGE_ID,
  type ComplimentaryCanonicalPackageId,
  type ComplimentaryPackageAccess,
  type FreeTrialAccess,
  type Language,
  type StudentAccessTier,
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
  isComplimentaryAccess?: boolean;
  accessSource?: StudentAccessTier;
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
  isTrialAccess: false,
  isComplimentaryAccess: false,
  accessSource: 'free',
  packageId: null,
  accessLevel: 'free',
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
      fullMock: true,
      questionBank: true,
      subjectPractice: true,
      pyqPractice: true,
      favourites: true
    };
  }

  if (packageId === 'pkg_monthly' || (!isComplimentaryAccess && packageId === 'pkg_verification_promo')) {
    return {
      hasActiveAccess: true,
      isOwner: false,
      isTrialAccess: false,
      isComplimentaryAccess,
      accessSource,
      packageId,
      accessLevel: 'monthly',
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

  // Active 72-hour universal free trial (strictly fallback after paid & complimentary entitlements)
  if (isFreeTrialActive(params.freeTrial, nowMs)) {
    return {
      hasActiveAccess: true,
      isOwner: false,
      isTrialAccess: true,
      isComplimentaryAccess: false,
      accessSource: 'free_trial',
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
