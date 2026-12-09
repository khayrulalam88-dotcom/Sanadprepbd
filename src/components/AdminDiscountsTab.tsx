import React, { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import type { PackageDiscountType, SubscriptionPackage } from '../types';
import {
  computeEffectivePackagePrice,
  resolveBasePackagePrice,
  sortPackagesByDisplayOrder
} from '../utils/packagePricing';
import {
  Loader2,
  Percent,
  RefreshCw,
  Save,
  Tag,
  Trash2,
  Zap
} from 'lucide-react';

interface DiscountDraft {
  enabled: boolean;
  discountType: PackageDiscountType;
  discountValue: number;
  startAt: string;
  endAt: string;
  promoTitleBn: string;
  promoTitleEn: string;
  promoDescriptionBn: string;
  promoDescriptionEn: string;
  couponCode: string;
}

function toDatetimeLocalValue(iso?: string): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function buildDraftFromPackage(pkg: SubscriptionPackage): DiscountDraft {
  const d = pkg.discount;
  return {
    enabled: Boolean(d?.enabled),
    discountType: d?.discountType === 'fixed' ? 'fixed' : 'percentage',
    discountValue: Number(d?.discountValue ?? 0),
    startAt: toDatetimeLocalValue(d?.startAt),
    endAt: toDatetimeLocalValue(d?.endAt),
    promoTitleBn: d?.promoTitleBn || '',
    promoTitleEn: d?.promoTitleEn || '',
    promoDescriptionBn: d?.promoDescriptionBn || '',
    promoDescriptionEn: d?.promoDescriptionEn || '',
    couponCode: d?.couponCode || ''
  };
}

export const AdminDiscountsTab: React.FC = () => {
  const {
    language,
    t,
    adminPackages,
    packages,
    examDateConfig,
    refreshAdminPackages,
    updatePackageDiscount
  } = useApp();

  const sourcePackages = React.useMemo(
    () => sortPackagesByDisplayOrder(adminPackages.length > 0 ? adminPackages : packages),
    [adminPackages, packages]
  );

  const [drafts, setDrafts] = useState<Record<string, DiscountDraft>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  useEffect(() => {
    void refreshAdminPackages();
  }, [refreshAdminPackages]);

  useEffect(() => {
    setDrafts(prev => {
      const next: Record<string, DiscountDraft> = { ...prev };
      for (const pkg of sourcePackages) {
        next[pkg.id] = buildDraftFromPackage(pkg);
      }
      return next;
    });
  }, [sourcePackages]);

  const updateDraft = (pkgId: string, patch: Partial<DiscountDraft>) => {
    setDrafts(prev => ({
      ...prev,
      [pkgId]: {
        ...(prev[pkgId] || {
          enabled: false,
          discountType: 'percentage',
          discountValue: 0,
          startAt: '',
          endAt: '',
          promoTitleBn: '',
          promoTitleEn: '',
          promoDescriptionBn: '',
          promoDescriptionEn: '',
          couponCode: ''
        }),
        ...patch
      }
    }));
  };

  const handleSave = async (pkg: SubscriptionPackage) => {
    const draft = drafts[pkg.id];
    if (!draft) return;
    setErrorMsg('');
    setSuccessMsg('');
    setSavingId(pkg.id);
    try {
      const res = await updatePackageDiscount(pkg.id, {
        enabled: draft.enabled,
        discountType: draft.discountType,
        discountValue: Number(draft.discountValue) || 0,
        startAt: draft.startAt ? new Date(draft.startAt).toISOString() : '',
        endAt: draft.endAt ? new Date(draft.endAt).toISOString() : '',
        promoTitleBn: draft.promoTitleBn.trim(),
        promoTitleEn: draft.promoTitleEn.trim(),
        promoDescriptionBn: draft.promoDescriptionBn.trim(),
        promoDescriptionEn: draft.promoDescriptionEn.trim(),
        couponCode: draft.couponCode.trim().toUpperCase()
      });

      if (!res.success) {
        setErrorMsg(res.error || t('ডিসকাউন্ট সংরক্ষণ ব্যর্থ হয়েছে।', 'Failed to save package discount.'));
        return;
      }
      setSuccessMsg(
        t(
          `"${pkg.nameBn}" প্যাকেজের ডিসকাউন্ট সফলভাবে সংরক্ষিত হয়েছে।`,
          `Discount configuration saved for "${pkg.nameEn}".`
        )
      );
    } finally {
      setSavingId(null);
    }
  };

  const handleClear = async (pkg: SubscriptionPackage) => {
    setErrorMsg('');
    setSuccessMsg('');
    setSavingId(pkg.id);
    try {
      const res = await updatePackageDiscount(pkg.id, { clear: true });
      if (!res.success) {
        setErrorMsg(res.error || t('ডিসকাউন্ট মুছে ফেলা যায়নি।', 'Failed to clear package discount.'));
        return;
      }
      setSuccessMsg(
        t(
          `"${pkg.nameBn}" প্যাকেজের ডিসকাউন্ট রিসেট করা হয়েছে।`,
          `Discount cleared for "${pkg.nameEn}".`
        )
      );
    } finally {
      setSavingId(null);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    await refreshAdminPackages();
    setRefreshing(false);
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center shrink-0">
            <Percent className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-black text-[#102A43] dark:text-slate-100 text-base">
              {t('প্যাকেজ ডিসকাউন্ট ও প্রোমোশন ম্যানেজমেন্ট', 'Package Discounts & Promo Code Management')}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t(
                'প্রতিটি ক্যাননিকাল প্যাকেজের জন্য শতাংশ (%) বা নির্দিষ্ট টাকা (৳) ছাড়, সময়সূচি ও কুপন কোড নির্ধারণ করুন। পূর্বের পেমেন্ট বা সাবস্ক্রিপশন অপরিবর্তিত থাকবে।',
                'Configure percentage or fixed BDT discounts, schedules, and optional coupon codes per canonical package. Historical payments/subscriptions remain untouched.'
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={refreshing}
          onClick={() => void handleRefresh()}
          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#102A43] dark:text-slate-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>{t('রিফ্রেশ', 'Refresh')}</span>
        </button>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 text-xs font-semibold flex items-center justify-between">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg('')} className="cursor-pointer font-bold">✕</button>
        </div>
      )}

      {successMsg && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200 text-xs font-semibold flex items-center justify-between">
          <span>{successMsg}</span>
          <button type="button" onClick={() => setSuccessMsg('')} className="cursor-pointer font-bold">✕</button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {sourcePackages.map(pkg => {
          const draft = drafts[pkg.id] || buildDraftFromPackage(pkg);
          const originalPrice = resolveBasePackagePrice(pkg, examDateConfig.examPassPrice);
          const previewPkg: SubscriptionPackage = {
            ...pkg,
            price: originalPrice,
            discount: {
              enabled: draft.enabled,
              discountType: draft.discountType,
              discountValue: Number(draft.discountValue) || 0,
              startAt: draft.startAt ? new Date(draft.startAt).toISOString() : undefined,
              endAt: draft.endAt ? new Date(draft.endAt).toISOString() : undefined,
              promoTitleBn: draft.promoTitleBn,
              promoTitleEn: draft.promoTitleEn,
              promoDescriptionBn: draft.promoDescriptionBn,
              promoDescriptionEn: draft.promoDescriptionEn,
              couponCode: draft.couponCode.trim().toUpperCase() || undefined
            }
          };
          const preview = computeEffectivePackagePrice({
            pkg: previewPkg,
            examPassPrice: examDateConfig.examPassPrice,
            couponCode: draft.couponCode.trim().toUpperCase() || undefined
          });

          return (
            <div
              key={pkg.id}
              className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-xs space-y-4"
            >
              {/* Package Header + Live Price Preview */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-mono font-bold uppercase text-slate-400">
                      {pkg.id}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        pkg.isActive
                          ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {pkg.isActive ? 'ACTIVE' : 'INACTIVE'}
                    </span>
                  </div>
                  <h4 className="font-black text-[#102A43] dark:text-slate-100 text-base mt-0.5">
                    {language === 'bn' ? pkg.nameBn : pkg.nameEn}
                  </h4>
                </div>

                {/* Live Original -> Discounted Preview */}
                <div className="bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-2xl px-4 py-2 text-right shrink-0">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">
                    {t('লাইভ প্রিভিউ মূল্য', 'Live Price Preview')}
                  </span>
                  <div className="flex items-baseline justify-end gap-2 tabular-nums">
                    <span className="text-xs font-mono text-slate-400 line-through">
                      ৳{originalPrice}
                    </span>
                    <span className="text-xl font-black font-mono text-[#102A43] dark:text-[#D4AF37]">
                      ৳{preview.finalPrice}
                    </span>
                  </div>
                  {preview.discountAmount > 0 && (
                    <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                      -{t('ছাড়', 'Save')} ৳{preview.discountAmount}
                    </span>
                  )}
                </div>
              </div>

              {/* Enable + Type + Value */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 cursor-pointer font-bold text-[#102A43] dark:text-slate-100">
                  <input
                    type="checkbox"
                    checked={draft.enabled}
                    onChange={e => updateDraft(pkg.id, { enabled: e.target.checked })}
                    className="w-4 h-4 accent-[#102A43]"
                  />
                  <span>{t('ডিসকাউন্ট চালু', 'Enable Discount')}</span>
                </label>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                    {t('ডিসকাউন্ট ধরন', 'Discount Type')}
                  </label>
                  <select
                    value={draft.discountType}
                    onChange={e =>
                      updateDraft(pkg.id, {
                        discountType: e.target.value as PackageDiscountType
                      })
                    }
                    className="w-full p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold text-xs"
                  >
                    <option value="percentage">{t('শতাংশ (% Percentage)', 'Percentage (%)')}</option>
                    <option value="fixed">{t('নির্দিষ্ট টাকা (৳ Fixed)', 'Fixed Amount (৳)')}</option>
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                    {draft.discountType === 'percentage'
                      ? t('ছাড় (% মান)', 'Discount (%)')
                      : t('ছাড় (৳ পরিমাণ)', 'Discount (৳)')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={draft.discountType === 'percentage' ? 99 : Math.max(0, originalPrice - 1)}
                    value={draft.discountValue}
                    onChange={e =>
                      updateDraft(pkg.id, { discountValue: Number(e.target.value) })
                    }
                    className="w-full p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono tabular-nums font-bold text-xs"
                  />
                </div>
              </div>

              {/* Schedule Window */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                    {t('শুরু হওয়ার সময় (ঐচ্ছিক)', 'Start Date/Time (Optional)')}
                  </label>
                  <input
                    type="datetime-local"
                    value={draft.startAt}
                    onChange={e => updateDraft(pkg.id, { startAt: e.target.value })}
                    className="w-full p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                    {t('শেষ হওয়ার সময় (ঐচ্ছিক)', 'End Date/Time (Optional)')}
                  </label>
                  <input
                    type="datetime-local"
                    value={draft.endAt}
                    onChange={e => updateDraft(pkg.id, { endAt: e.target.value })}
                    className="w-full p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono text-xs"
                  />
                </div>
              </div>

              {/* Promo Copy + Coupon */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                    {t('প্রোমো শিরোনাম (বাংলা)', 'Promo Title (Bangla)')}
                  </label>
                  <input
                    type="text"
                    value={draft.promoTitleBn}
                    onChange={e => updateDraft(pkg.id, { promoTitleBn: e.target.value })}
                    placeholder="যেমন: ঈদ স্পেশাল ছাড়"
                    className="w-full p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                    {t('প্রোমো শিরোনাম (ইংরেজি)', 'Promo Title (English)')}
                  </label>
                  <input
                    type="text"
                    value={draft.promoTitleEn}
                    onChange={e => updateDraft(pkg.id, { promoTitleEn: e.target.value })}
                    placeholder="e.g. Early Bird Offer"
                    className="w-full p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                    {t('প্রোমো বিবরণ (বাংলা)', 'Promo Description (Bangla)')}
                  </label>
                  <input
                    type="text"
                    value={draft.promoDescriptionBn}
                    onChange={e => updateDraft(pkg.id, { promoDescriptionBn: e.target.value })}
                    placeholder="সীমিত সময়ের জন্য বিশেষ মূল্যছাড়"
                    className="w-full p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                    {t('প্রোমো বিবরণ (ইংরেজি)', 'Promo Description (English)')}
                  </label>
                  <input
                    type="text"
                    value={draft.promoDescriptionEn}
                    onChange={e => updateDraft(pkg.id, { promoDescriptionEn: e.target.value })}
                    placeholder="Limited time enrollment discount"
                    className="w-full p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs"
                  />
                </div>
              </div>

              <div className="text-xs">
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1 mb-1">
                  <Tag className="w-3 h-3 text-[#102A43] dark:text-[#D4AF37]" />
                  <span>{t('কুপন কোড (ঐচ্ছিক — খালি রাখলে সবার জন্য স্বয়ংক্রিয় ছাড়)', 'Optional Coupon Code (leave blank for automatic public discount)')}</span>
                </label>
                <input
                  type="text"
                  value={draft.couponCode}
                  onChange={e => updateDraft(pkg.id, { couponCode: e.target.value.toUpperCase() })}
                  placeholder="BAR2026"
                  className="w-full p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono uppercase font-bold text-xs"
                />
              </div>

              {/* Actions */}
              <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={savingId === pkg.id}
                  onClick={() => void handleClear(pkg)}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t('ডিসকাউন্ট রিসেট', 'Clear Discount')}</span>
                </button>

                <button
                  type="button"
                  disabled={savingId === pkg.id}
                  onClick={() => void handleSave(pkg)}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] disabled:opacity-50 text-[#D4AF37] border border-[#D4AF37] font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  {savingId === pkg.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>{t('ডিসকাউন্ট সংরক্ষণ', 'Save Discount')}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
