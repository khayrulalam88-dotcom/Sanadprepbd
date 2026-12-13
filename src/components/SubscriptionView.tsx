import React, { useState } from 'react';
import { ArrowLeft, Clock, Crown, Receipt } from 'lucide-react';
import { useApp, useBackDismissibleModal } from '../context/AppContext';
import { SubscriptionPlansSection } from './SubscriptionPlansSection';
import { StudentPaymentHistoryModal } from './StudentPaymentHistoryModal';
import { formatFreeTrialRemainingDhaka, formatModelTestScheduledDateDhaka } from '../lib/dateTimeDhaka';

export const SubscriptionView: React.FC = () => {
  const {
    t,
    language,
    setActiveScreen,
    activeSubscription,
    complimentaryAccess,
    freeTrial,
    packageAccess,
    trialModelTestStatus,
    openSubscriptionModal
  } = useApp();

  const [showPaymentHistoryModal, setShowPaymentHistoryModal] = useState(false);
  useBackDismissibleModal('subscription_view_payment_history', showPaymentHistoryModal, () =>
    setShowPaymentHistoryModal(false)
  );

  const trialRemainingText =
    packageAccess.isTrialAccess && freeTrial?.expiresAt
      ? formatFreeTrialRemainingDhaka(freeTrial.expiresAt, Date.now(), language)
      : '';

  return (
    <div className="space-y-6 pb-16">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center shrink-0">
            <Crown className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-xl sm:text-2xl font-black text-[#102A43] dark:text-white">
              {t('সাবস্ক্রিপশন ও এক্সেস পাস', 'Subscription & Access Pass')}
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
              {packageAccess.accessSource === 'paid' && activeSubscription ? (
                <>
                  {t('বর্তমান সক্রিয় পাস:', 'Active Pass:')}{' '}
                  <strong className="text-[#102A43] dark:text-[#D4AF37]">
                    {language === 'bn' ? activeSubscription.packageNameBn : activeSubscription.packageNameEn}
                  </strong>{' '}
                  · {t('মেয়াদ:', 'Expires:')}{' '}
                  {formatModelTestScheduledDateDhaka(activeSubscription.expiresAt, language) || '-'}
                </>
              ) : packageAccess.isComplimentaryAccess && complimentaryAccess ? (
                <>
                  {t('কমপ্লিমেন্টারি পাস সক্রিয়:', 'Complimentary Pass Active:')}{' '}
                  <strong className="text-[#0D9488] dark:text-teal-300">
                    {language === 'bn' ? complimentaryAccess.packageNameBn : complimentaryAccess.packageNameEn}
                  </strong>
                </>
              ) : packageAccess.isTrialAccess ? (
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span>{t('৭২ ঘণ্টার ফ্রি ট্রায়াল সক্রিয়', '72-Hour Free Trial Active')}</span>
                  {trialRemainingText && (
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-bold">
                      <Clock className="w-3.5 h-3.5" />
                      {trialRemainingText}
                    </span>
                  )}
                  {trialModelTestStatus && (
                    <span className="font-mono tabular-nums font-bold text-[#102A43] dark:text-[#D4AF37]">
                      · {t('ট্রায়াল মক টেস্ট:', 'Trial Mocks:')}{' '}
                      {trialModelTestStatus.attemptsUsed}/{trialModelTestStatus.maxAttempts}
                    </span>
                  )}
                </span>
              ) : (
                t('সকল ৭টি আইন, পূর্ণাঙ্গ মডেল টেস্ট ও প্রশ্নব্যাংক আনলক করতে একটি পাস বেছে নিন।', 'Choose a subscription pass to unlock all 7 laws, Model Tests, and the full Question Bank.')
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveScreen('dashboard')}
            className="px-4 py-2.5 min-h-[44px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('ড্যাশবোর্ড', 'Dashboard')}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowPaymentHistoryModal(true)}
            className="px-4 py-2.5 min-h-[44px] rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#102A43] dark:text-slate-100 border border-slate-300 dark:border-slate-700 font-bold text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Receipt className="w-4 h-4 text-[#D4AF37]" />
            <span>{t('পেমেন্ট ইতিহাস', 'Payment History')}</span>
          </button>
          <button
            type="button"
            onClick={() => openSubscriptionModal()}
            className="px-4 py-2.5 min-h-[44px] rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Crown className="w-4 h-4" />
            <span>{t('পেমেন্ট / আপগ্রেড', 'Pay / Upgrade')}</span>
          </button>
        </div>
      </div>

      <SubscriptionPlansSection />

      <StudentPaymentHistoryModal
        isOpen={showPaymentHistoryModal}
        onClose={() => setShowPaymentHistoryModal(false)}
      />
    </div>
  );
};
