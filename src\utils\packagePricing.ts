import type {
  EffectivePackagePricing,
  PackageDiscountConfig,
  PackageDiscountType,
  SubscriptionPackage
} from '../types/index.ts';

export const CANONICAL_PACKAGE_IDS = [
  'pkg_monthly',
  'pkg_long_course',
  'pkg_exam_pass',
  'pkg_pro_mock'
] as const;

export function isCanonicalPackageId(packageId: string): boolean {
  return (CANONICAL_PACKAGE_IDS as readonly string[]).includes(packageId);
}

export function getCanonicalOrderIndex(packageId: string): number {
  const idx = (CANONICAL_PACKAGE_IDS as readonly string[]).indexOf(packageId);
  return idx >= 0 ? idx + 1 : 99;
}

export function resolveBasePackagePrice(
  pkg: Pick<SubscriptionPackage, 'id' | 'price'>,
  examPassPrice?: number
): number {
  if (
    pkg.id === 'pkg_exam_pass' &&
    typeof examPassPrice === 'number' &&
    Number.isFinite(examPassPrice) &&
    examPassPrice > 0
  ) {
    return Math.round(examPassPrice);
  }
  const raw = Number(pkg.price);
  return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
}

export function isDiscountWindowActive(
  discount?: PackageDiscountConfig | null,
  nowMs: number = Date.now()
): boolean {
  if (!discount || !discount.enabled) return false;
  const val = Number(discount.discountValue);
  if (!Number.isFinite(val) || val <= 0) return false;
  if (discount.discountType !== 'percentage' && discount.discountType !== 'fixed') {
    return false;
  }

  if (discount.startAt) {
    const startMs = Date.parse(discount.startAt);
    if (!Number.isFinite(startMs) || nowMs < startMs) {
      return false;
    }
  }
  if (discount.endAt) {
    const endMs = Date.parse(discount.endAt);
    if (!Number.isFinite(endMs) || nowMs > endMs) {
      return false;
    }
  }
  return true;
}

export function computeEffectivePackagePrice(params: {
  pkg: SubscriptionPackage;
  examPassPrice?: number;
  couponCode?: string;
  nowMs?: number;
}): EffectivePackagePricing {
  const nowMs = params.nowMs ?? Date.now();
  const originalPrice = resolveBasePackagePrice(params.pkg, params.examPassPrice);
  const discount = params.pkg.discount;
  const windowActive = isDiscountWindowActive(discount, nowMs);

  const normalizedInputCoupon = (params.couponCode || '').trim().toUpperCase();
  const normalizedPkgCoupon = (discount?.couponCode || '').trim().toUpperCase();

  if (!windowActive || !discount || originalPrice <= 0) {
    return {
      originalPrice,
      discountAmount: 0,
      finalPrice: originalPrice,
      hasActiveDiscount: false,
      couponRequired: false,
      couponApplied: false,
      couponInvalid: Boolean(normalizedInputCoupon)
    };
  }

  if (normalizedPkgCoupon) {
    if (!normalizedInputCoupon) {
      return {
        originalPrice,
        discountAmount: 0,
        finalPrice: originalPrice,
        hasActiveDiscount: false,
        couponRequired: true,
        couponApplied: false,
        couponInvalid: false,
        discountType: discount.discountType,
        discountValue: discount.discountValue,
        promoTitleBn: discount.promoTitleBn,
        promoTitleEn: discount.promoTitleEn,
        promoDescriptionBn: discount.promoDescriptionBn,
        promoDescriptionEn: discount.promoDescriptionEn,
        endAt: discount.endAt
      };
    }

    if (normalizedInputCoupon !== normalizedPkgCoupon) {
      return {
        originalPrice,
        discountAmount: 0,
        finalPrice: originalPrice,
        hasActiveDiscount: false,
        couponRequired: true,
        couponApplied: false,
        couponInvalid: true,
        discountType: discount.discountType,
        discountValue: discount.discountValue,
        promoTitleBn: discount.promoTitleBn,
        promoTitleEn: discount.promoTitleEn,
        promoDescriptionBn: discount.promoDescriptionBn,
        promoDescriptionEn: discount.promoDescriptionEn,
        endAt: discount.endAt
      };
    }
  } else if (normalizedInputCoupon) {
    // Package discount does not use a coupon code, yet user entered an unknown coupon code
    return {
      originalPrice,
      discountAmount: 0,
      finalPrice: originalPrice,
      hasActiveDiscount: false,
      couponRequired: false,
      couponApplied: false,
      couponInvalid: true
    };
  }

  let rawDiscount = 0;
  if (discount.discountType === 'percentage') {
    const pct = Math.max(0, Math.min(100, Number(discount.discountValue)));
    rawDiscount = Math.round((originalPrice * pct) / 100);
  } else {
    rawDiscount = Math.round(Math.max(0, Number(discount.discountValue)));
  }

  const discountAmount = Math.max(0, Math.min(originalPrice, rawDiscount));
  const finalPrice = Math.max(0, Math.min(originalPrice, originalPrice - discountAmount));

  return {
    originalPrice,
    discountAmount,
    finalPrice,
    hasActiveDiscount: discountAmount > 0,
    couponRequired: Boolean(normalizedPkgCoupon),
    couponApplied: Boolean(normalizedPkgCoupon) && discountAmount > 0,
    couponInvalid: false,
    ...(normalizedPkgCoupon && discountAmount > 0 ? { appliedCouponCode: normalizedPkgCoupon } : {}),
    discountType: discount.discountType,
    discountValue: Number(discount.discountValue),
    promoTitleBn: discount.promoTitleBn,
    promoTitleEn: discount.promoTitleEn,
    promoDescriptionBn: discount.promoDescriptionBn,
    promoDescriptionEn: discount.promoDescriptionEn,
    endAt: discount.endAt
  };
}

export function sanitizeDiscountForPublic(
  discount?: PackageDiscountConfig | null
): PackageDiscountConfig | undefined {
  if (!discount) return undefined;
  const { couponCode: _omitted, ...safe } = discount;
  return safe;
}

export function toPublicPackageView(
  pkg: SubscriptionPackage,
  examPassPrice?: number,
  nowMs: number = Date.now()
): SubscriptionPackage {
  const originalPrice = resolveBasePackagePrice(pkg, examPassPrice);
  const autoPricing = computeEffectivePackagePrice({ pkg, examPassPrice, nowMs });
  const hasCouponCode = Boolean(pkg.discount?.enabled && pkg.discount?.couponCode?.trim());
  const couponWindowActive = isDiscountWindowActive(pkg.discount, nowMs);

  return {
    ...pkg,
    price: originalPrice,
    displayOrder: pkg.displayOrder ?? getCanonicalOrderIndex(pkg.id),
    discount: sanitizeDiscountForPublic(pkg.discount),
    originalPrice,
    effectivePrice: autoPricing.finalPrice,
    discountAmount: autoPricing.discountAmount,
    hasActiveDiscount: autoPricing.hasActiveDiscount,
    hasCouponCode: hasCouponCode && couponWindowActive,
    ...(autoPricing.hasActiveDiscount || (hasCouponCode && couponWindowActive)
      ? {
          activeDiscountType: pkg.discount?.discountType,
          activeDiscountValue: pkg.discount?.discountValue,
          activeDiscountEndAt: pkg.discount?.endAt,
          promoTitleBn: pkg.discount?.promoTitleBn,
          promoTitleEn: pkg.discount?.promoTitleEn,
          promoDescriptionBn: pkg.discount?.promoDescriptionBn,
          promoDescriptionEn: pkg.discount?.promoDescriptionEn
        }
      : {})
  };
}

export function sortPackagesByDisplayOrder(packages: SubscriptionPackage[]): SubscriptionPackage[] {
  return [...packages].sort((a, b) => {
    const orderA = Number.isFinite(Number(a.displayOrder))
      ? Number(a.displayOrder)
      : getCanonicalOrderIndex(a.id);
    const orderB = Number.isFinite(Number(b.displayOrder))
      ? Number(b.displayOrder)
      : getCanonicalOrderIndex(b.id);
    if (orderA !== orderB) return orderA - orderB;
    return getCanonicalOrderIndex(a.id) - getCanonicalOrderIndex(b.id);
  });
}

export function sortAndFilterPublicPackages(
  packages: SubscriptionPackage[],
  examPassPrice?: number,
  nowMs: number = Date.now()
): SubscriptionPackage[] {
  return sortPackagesByDisplayOrder(packages)
    .filter(p => p.isActive && !p.isArchived)
    .map(p => toPublicPackageView(p, examPassPrice, nowMs));
}

export function validatePackageDiscountInput(
  raw: Record<string, unknown>,
  originalPrice: number
): { ok: true; discount: PackageDiscountConfig } | { ok: false; code: string; message: string } {
  const enabled = Boolean(raw.enabled);
  const discountTypeRaw = String(raw.discountType || 'percentage').trim();
  if (discountTypeRaw !== 'percentage' && discountTypeRaw !== 'fixed') {
    return {
      ok: false,
      code: 'INVALID_DISCOUNT_TYPE',
      message: 'Discount type must be percentage or fixed.'
    };
  }
  const discountType = discountTypeRaw as PackageDiscountType;
  const discountValue = Number(raw.discountValue ?? 0);

  if (enabled) {
    if (!Number.isFinite(discountValue) || discountValue <= 0) {
      return {
        ok: false,
        code: 'INVALID_DISCOUNT_VALUE',
        message: 'Active discount value must be a positive number.'
      };
    }
    if (discountType === 'percentage' && discountValue >= 100) {
      return {
        ok: false,
        code: 'INVALID_DISCOUNT_VALUE',
        message: 'Percentage discount must be greater than 0 and less than 100%.'
      };
    }
    if (discountType === 'fixed' && originalPrice > 0 && discountValue >= originalPrice) {
      return {
        ok: false,
        code: 'INVALID_DISCOUNT_VALUE',
        message: 'Fixed discount amount must be strictly less than package original price.'
      };
    }
  } else if (!Number.isFinite(discountValue) || discountValue < 0) {
    return {
      ok: false,
      code: 'INVALID_DISCOUNT_VALUE',
      message: 'Discount value cannot be negative.'
    };
  }

  let startAt: string | undefined;
  let endAt: string | undefined;
  if (raw.startAt !== undefined && raw.startAt !== null && String(raw.startAt).trim() !== '') {
    const parsed = new Date(String(raw.startAt).trim());
    if (isNaN(parsed.getTime())) {
      return {
        ok: false,
        code: 'INVALID_DISCOUNT_SCHEDULE',
        message: 'Valid ISO startAt datetime is required.'
      };
    }
    startAt = parsed.toISOString();
  }
  if (raw.endAt !== undefined && raw.endAt !== null && String(raw.endAt).trim() !== '') {
    const parsed = new Date(String(raw.endAt).trim());
    if (isNaN(parsed.getTime())) {
      return {
        ok: false,
        code: 'INVALID_DISCOUNT_SCHEDULE',
        message: 'Valid ISO endAt datetime is required.'
      };
    }
    endAt = parsed.toISOString();
  }
  if (startAt && endAt && Date.parse(endAt) <= Date.parse(startAt)) {
    return {
      ok: false,
      code: 'INVALID_DISCOUNT_SCHEDULE',
      message: 'Discount end time must be after start time.'
    };
  }

  const couponRaw = typeof raw.couponCode === 'string' ? raw.couponCode.trim().toUpperCase() : '';
  if (couponRaw && !/^[A-Z0-9_-]{3,32}$/.test(couponRaw)) {
    return {
      ok: false,
      code: 'INVALID_COUPON_FORMAT',
      message: 'Coupon code must be 3–32 characters using A-Z, 0-9, underscore, or hyphen.'
    };
  }

  const promoTitleBn = typeof raw.promoTitleBn === 'string' ? raw.promoTitleBn.trim().slice(0, 100) : '';
  const promoTitleEn = typeof raw.promoTitleEn === 'string' ? raw.promoTitleEn.trim().slice(0, 100) : '';
  const promoDescriptionBn =
    typeof raw.promoDescriptionBn === 'string' ? raw.promoDescriptionBn.trim().slice(0, 300) : '';
  const promoDescriptionEn =
    typeof raw.promoDescriptionEn === 'string' ? raw.promoDescriptionEn.trim().slice(0, 300) : '';

  return {
    ok: true,
    discount: {
      enabled,
      discountType,
      discountValue: Number.isFinite(discountValue) ? Number(discountValue) : 0,
      ...(startAt ? { startAt } : {}),
      ...(endAt ? { endAt } : {}),
      ...(promoTitleBn ? { promoTitleBn } : {}),
      ...(promoTitleEn ? { promoTitleEn } : {}),
      ...(promoDescriptionBn ? { promoDescriptionBn } : {}),
      ...(promoDescriptionEn ? { promoDescriptionEn } : {}),
      ...(couponRaw ? { couponCode: couponRaw } : {}),
      updatedAt: new Date().toISOString()
    }
  };
}

export function validatePackageDetailsPatch(params: {
  packageId: string;
  patch: Record<string, unknown>;
  existingPackage: SubscriptionPackage;
  allPackages: SubscriptionPackage[];
}): { ok: true; updated: SubscriptionPackage } | { ok: false; code: string; message: string; status: number } {
  const { packageId, patch, existingPackage, allPackages } = params;

  if (!isCanonicalPackageId(packageId)) {
    return {
      ok: false,
      status: 404,
      code: 'PACKAGE_NOT_FOUND',
      message: 'Canonical subscription package not found.'
    };
  }

  const nextNameBn =
    patch.nameBn !== undefined ? String(patch.nameBn).trim() : existingPackage.nameBn;
  const nextNameEn =
    patch.nameEn !== undefined ? String(patch.nameEn).trim() : existingPackage.nameEn;

  if (nextNameBn.length < 2 || nextNameBn.length > 80) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PACKAGE_NAME',
      message: 'Bangla package display name must be between 2 and 80 characters.'
    };
  }
  if (nextNameEn.length < 2 || nextNameEn.length > 80) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PACKAGE_NAME',
      message: 'English package display name must be between 2 and 80 characters.'
    };
  }

  // Prevent duplicate display names across other canonical packages
  const dupBn = allPackages.find(
    p => p.id !== packageId && p.nameBn.trim().toLowerCase() === nextNameBn.toLowerCase()
  );
  if (dupBn) {
    return {
      ok: false,
      status: 409,
      code: 'DUPLICATE_PACKAGE_NAME',
      message: `Duplicate Bangla package name already used by ${dupBn.id}.`
    };
  }
  const dupEn = allPackages.find(
    p => p.id !== packageId && p.nameEn.trim().toLowerCase() === nextNameEn.toLowerCase()
  );
  if (dupEn) {
    return {
      ok: false,
      status: 409,
      code: 'DUPLICATE_PACKAGE_NAME',
      message: `Duplicate English package name already used by ${dupEn.id}.`
    };
  }

  const nextTaglineBn =
    patch.taglineBn !== undefined ? String(patch.taglineBn).trim() : existingPackage.taglineBn;
  const nextTaglineEn =
    patch.taglineEn !== undefined ? String(patch.taglineEn).trim() : existingPackage.taglineEn;
  if (nextTaglineBn.length > 240 || nextTaglineEn.length > 240) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PACKAGE_TAGLINE',
      message: 'Short description (tagline) cannot exceed 240 characters.'
    };
  }

  const nextFullDescBn =
    patch.fullDescriptionBn !== undefined
      ? String(patch.fullDescriptionBn).trim()
      : existingPackage.fullDescriptionBn || '';
  const nextFullDescEn =
    patch.fullDescriptionEn !== undefined
      ? String(patch.fullDescriptionEn).trim()
      : existingPackage.fullDescriptionEn || '';
  if (nextFullDescBn.length > 2000 || nextFullDescEn.length > 2000) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PACKAGE_DESCRIPTION',
      message: 'Full description cannot exceed 2000 characters.'
    };
  }

  const nextPrice =
    patch.price !== undefined ? Number(patch.price) : Number(existingPackage.price);
  if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PACKAGE_PRICE',
      message: 'Valid positive price is required.'
    };
  }

  let nextDurationDays = existingPackage.durationDays;
  if (patch.durationDays !== undefined && existingPackage.validityType === 'days') {
    const parsedDays = Number(patch.durationDays);
    if (!Number.isFinite(parsedDays) || parsedDays <= 0 || parsedDays > 3650) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_DURATION',
        message: 'Duration must be between 1 and 3650 days.'
      };
    }
    nextDurationDays = Math.round(parsedDays);
  }

  const nextDisplayOrder =
    patch.displayOrder !== undefined
      ? Number(patch.displayOrder)
      : existingPackage.displayOrder ?? getCanonicalOrderIndex(packageId);
  if (!Number.isInteger(nextDisplayOrder) || nextDisplayOrder < 1 || nextDisplayOrder > 99) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_DISPLAY_ORDER',
      message: 'Display order must be an integer between 1 and 99.'
    };
  }

  const normalizeFeatures = (raw: unknown, fallback: string[]): string[] => {
    if (raw === undefined) return fallback;
    if (!Array.isArray(raw)) return fallback;
    return raw
      .map(item => String(item ?? '').trim().slice(0, 200))
      .filter(Boolean)
      .slice(0, 15);
  };

  const nextFeaturesBn = normalizeFeatures(patch.featuresBn, existingPackage.featuresBn);
  const nextFeaturesEn = normalizeFeatures(patch.featuresEn, existingPackage.featuresEn);

  const nextBadgeBn =
    patch.badgeBn !== undefined ? String(patch.badgeBn).trim().slice(0, 60) : existingPackage.badgeBn;
  const nextBadgeEn =
    patch.badgeEn !== undefined ? String(patch.badgeEn).trim().slice(0, 60) : existingPackage.badgeEn;

  const nextIsActive =
    patch.isActive !== undefined ? Boolean(patch.isActive) : existingPackage.isActive;
  const nextPopular =
    patch.popular !== undefined ? Boolean(patch.popular) : existingPackage.popular;

  return {
    ok: true,
    updated: {
      ...existingPackage,
      id: existingPackage.id, // strictly immutable canonical ID
      nameBn: nextNameBn,
      nameEn: nextNameEn,
      taglineBn: nextTaglineBn,
      taglineEn: nextTaglineEn,
      fullDescriptionBn: nextFullDescBn,
      fullDescriptionEn: nextFullDescEn,
      price: Math.round(nextPrice),
      ...(existingPackage.validityType === 'days' ? { durationDays: nextDurationDays } : {}),
      displayOrder: nextDisplayOrder,
      featuresBn: nextFeaturesBn,
      featuresEn: nextFeaturesEn,
      badgeBn: nextBadgeBn,
      badgeEn: nextBadgeEn,
      popular: nextPopular,
      isActive: nextIsActive,
      isArchived: nextIsActive ? false : existingPackage.isArchived && packageId === 'pkg_pro_mock' && patch.isActive === undefined,
      updatedAt: new Date().toISOString()
    }
  };
}
