import React from 'react';
import { RefreshCw, WifiOff, X, AlertTriangle } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { usePWAUpdate } from '../hooks/usePWAUpdate';
import { isSafeRefreshAllowedDuringExam } from '../lib/pwaHelpers';

export const PWAStatusAndUpdateBanner: React.FC = () => {
  const { t, activeAttempt } = useApp();
  const isOnline = useOnlineStatus();
  const { needRefresh, isUpdating, updateError, applyUpdate, dismissUpdate } = usePWAUpdate(
    activeAttempt?.status
  );

  const examInProgress = !isSafeRefreshAllowedDuringExam(activeAttempt?.status);

  return (
    <>
      {/* Clear Bengali Offline Status Indicator */}
      {!isOnline && (
        <div
          role="status"
          aria-live="polite"
          className="bg-amber-50 dark:bg-amber-950/90 border-b border-amber-300 dark:border-amber-800 text-amber-950 dark:text-amber-100 px-4 py-2.5"
        >
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm font-semibold">
            <div className="flex items-center gap-2">
              <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                {t(
                  'আপনি বর্তমানে অফলাইনে আছেন — ইন্টারনেট সংযোগ বিচ্ছিন্ন। অফলাইনে পরীক্ষা জমা, উত্তর যাচাই, লগইন বা পেমেন্ট সম্পন্ন করা যাবে না।',
                  'You are currently offline — Internet connection is unavailable. Exam submissions, answer checks, login, and payments cannot be completed offline.'
                )}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* New Version Available Notification + Safe Refresh */}
      {needRefresh && (
        <div
          role="dialog"
          aria-label={t('নতুন আপডেট পাওয়া গেছে — Update Now', 'New App Version Available')}
          className="fixed bottom-4 right-4 left-4 sm:left-auto sm:max-w-md z-50 bg-[#102A43] text-white rounded-2xl border border-[#D4AF37] shadow-2xl p-4 space-y-3"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <RefreshCw className="w-5 h-5 text-[#D4AF37] shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-extrabold text-[#D4AF37]">
                  নতুন আপডেট পাওয়া গেছে — Update Now
                </h4>
                <p className="text-xs text-slate-200 mt-1 leading-relaxed">
                  {t(
                    'সর্বশেষ ফিচার ও নিরাপত্তা আপডেট পেতে অ্যাপটি নিরাপদে রিফ্রেশ করুন। আপনার লগইন সেশন ও পরীক্ষার ডেটা অক্ষত থাকবে।',
                    'Refresh safely to load the latest features and security updates. Your session and progress remain intact.'
                  )}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={dismissUpdate}
              className="p-1 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
              aria-label="Dismiss update notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {examInProgress && (
            <div className="p-2.5 rounded-xl bg-amber-950/60 border border-amber-400/50 text-amber-200 text-[11px] font-semibold flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                {t(
                  'আপনার একটি পরীক্ষা চলমান আছে। পরীক্ষা জমা দেওয়ার পর আপডেট করা সবচেয়ে নিরাপদ।',
                  'An exam attempt is currently in progress. Wait until you submit your exam before refreshing.'
                )}
              </span>
            </div>
          )}

          {updateError && (
            <div className="p-2.5 rounded-xl bg-rose-950/70 border border-rose-400/50 text-rose-200 text-[11px] font-semibold flex items-center justify-between gap-2">
              <span>{updateError}</span>
              <button
                type="button"
                disabled={examInProgress || isUpdating}
                onClick={() => { if (!examInProgress && !isUpdating) window.location.reload(); }}
                className="disabled:opacity-50 disabled:cursor-not-allowed px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white font-bold shrink-0 cursor-pointer"
              >
                {t('রিফ্রেশ', 'Refresh')}
              </button>
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={dismissUpdate}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold text-slate-200 hover:bg-white/10 transition cursor-pointer"
            >
              {t('পরে আপডেট করব', 'Later')}
            </button>
            <button
              type="button"
              disabled={isUpdating || examInProgress}
              onClick={() => void applyUpdate()}
              className="min-h-[38px] px-4 py-1.5 rounded-xl bg-[#D4AF37] hover:bg-[#b89528] text-[#102A43] text-xs font-black transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isUpdating ? 'animate-spin' : ''}`} />
              <span>
                {isUpdating
                  ? t('আপডেট হচ্ছে...', 'Updating...')
                  : t('নিরাপদে আপডেট করুন', 'Update Now')}
              </span>
            </button>
          </div>
        </div>
      )}
    </>
  );
};
