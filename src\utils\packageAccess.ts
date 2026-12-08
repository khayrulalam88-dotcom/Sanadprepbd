import type { Language, SubscriptionPackage, UserSubscription } from '../types/index.ts';

export type PackageCapabilityKey =
  | 'fullMock'
  | 'questionBank'
  | 'subjectPractice'
  | 'pyqPractice'
  | 'favourites';

export interface PackageAccessProfile {
  hasActiveAccess: boolean;
  isOwner: boolean;
  packageId: string | null;
  accessLevel: 'free' | 'pro_mock' | 'monthly' | 'long_course' | 'all_inclusive' | 'owner';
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

export function evaluatePackageAccess(params: {
  isOwner?: boolean;
  activeSubscription?: Pick<UserSubscription, 'packageId' | 'status' | 'expiresAt'> | null;
  activePackageId?: string | null;
  packageObj?: Pick<SubscriptionPackage, 'id' | 'accessLevel'> | null;
  hasActiveFallback?: boolean;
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

  if (!isSubActive) {
    return { ...EMPTY_ACCESS };
  }

  const resolvedPackageId = String(sub?.packageId || params.activePackageId || params.packageObj?.id || '').trim();
  const resolvedLevel = params.packageObj?.accessLevel;

  // Explicit package matrix — never collapse distinct packages into identical access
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

  // Monthly (৳150 / 30 days): Model tests + 7-subject Question Bank & Practice + Favourites (no PYQ pass)
  if (resolvedPackageId === 'pkg_monthly') {
    return {
      hasActiveAccess: true,
      isOwner: false,
      packageId: 'pkg_monthly',
      accessLevel: 'monthly',
      fullMock: true,
      questionBank: true,
      subjectPractice: true,
      pyqPractice: true,
      favourites: true
    };
  }

  // Legacy Pro Mock Pass or legacy pro document without packageId: all paid capabilities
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

  // Unknown package without recognized capability mapping -> fail closed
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
          ? 'বিগত বছরের প্রশ্ন অনুশীলন করতে লং কোর্স বা এক্সাম পাস সাবস্ক্রিপশন প্রয়োজন।'
          : 'Long Course or Bar Council Exam Pass is required for Previous Year Question Practice.';
      case 'favourites':
        return language === 'bn'
          ? 'প্রিয় প্রশ্ন সংরক্ষণ ও অনুশীলন করতে সক্রিয় পেইড সাবস্ক্রিপশন প্রয়োজন।'
          : 'An active paid subscription is required to save and review favourite questions.';
    }
  }

  // User has a limited active package (e.g., pkg_pro_mock or pkg_monthly) that excludes this capability
  switch (capability) {
    case 'pyqPractice':
      return language === 'bn'
        ? 'আপনার বর্তমান প্যাকেজে বিগত বছরের প্রশ্ন অনুশীলন অন্তর্ভুক্ত নয়। লং কোর্স বা বার কাউন্সিল এক্সাম পাস প্যাকেজে আপগ্রেড করুন।'
        : 'Previous Year Question Practice is not included in your current plan. Upgrade to Long Course or Exam Pass.';
    case 'questionBank':
      return language === 'bn'
        ? 'আপনার বর্তমান মডেল টেস্ট পাস প্যাকেজে প্রশ্ন সম্ভার অন্তর্ভুক্ত নয়। মাসিক, লং কোর্স বা এক্সাম পাস প্যাকেজে আপগ্রেড করুন।'
        : 'Question Bank is not included in your current Mock-only plan. Upgrade to Monthly, Long Course, or Exam Pass.';
    case 'subjectPractice':
      return language === 'bn'
        ? 'আপনার বর্তমান প্যাকেজে বিষয়ভিত্তিক অনুশীলন অন্তর্ভুক্ত নয়। মাসিক, লং কোর্স বা এক্সাম পাস প্যাকেজে আপগ্রেড করুন।'
        : 'Subject-wise practice is not included in your current plan. Upgrade to Monthly, Long Course, or Exam Pass.';
    case 'favourites':
      return language === 'bn'
        ? 'আপনার বর্তমান প্যাকেজে প্রিয় প্রশ্ন (Favourites) সুবিধা অন্তর্ভুক্ত নয়। মাসিক, লং কোর্স বা এক্সাম পাস প্যাকেজে আপগ্রেড করুন।'
        : 'Favourite questions are not included in your current plan. Upgrade to Monthly, Long Course, or Exam Pass.';
    case 'fullMock':
    default:
      return language === 'bn'
        ? 'এই পূর্ণাঙ্গ মডেল টেস্টে অংশ নিতে বৈধ সাবস্ক্রিপশন প্রয়োজন।'
        : 'A valid subscription package is required for this full model test.';
  }
}
