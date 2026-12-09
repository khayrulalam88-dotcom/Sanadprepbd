import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { useApp, useBackDismissibleModal } from '../context/AppContext';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { t } = useApp();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  useBackDismissibleModal('pwa_ios_guide', showIOSGuide, () => setShowIOSGuide(false));

  // Suppress install UI if already running as installed standalone PWA
  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl border border-emerald-300 dark:border-emerald-700/60 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-900 dark:text-emerald-200 text-xs font-bold transition cursor-pointer shadow-xs"
        title={t('মোবাইল বা ডেস্কটপে অ্যাপ ইনস্টল করুন', 'Install Sanad Prep BD App')}
      >
        <Download className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
        <span className="hidden md:inline">{t('অ্যাপ ইনস্টল', 'Install App')}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold transition cursor-pointer"
          title={t('iPhone / iPad-এ ইনস্টল করুন', 'Install on iPhone / iPad')}
        >
          <Smartphone className="w-3.5 h-3.5 text-[#102A43] dark:text-[#D4AF37]" />
          <span className="hidden sm:inline">{t('ইনস্টল', 'Install')}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
            <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-extrabold text-[#102A43] dark:text-white">
                  {t('iPhone / iPad-এ অ্যাপ ইনস্টল করুন', 'Install on iPhone / iPad')}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 space-y-2 list-decimal pl-4 leading-relaxed">
                <li>
                  {t(
                    'Safari ব্রাউজারের নিচের বা উপরের Share বাটনে ট্যাপ করুন।',
                    'Tap the Share button in Safari toolbar.'
                  )}
                </li>
                <li>
                  {t(
                    'নিচে স্ক্রল করে "Add to Home Screen" অপশনে ট্যাপ করুন।',
                    'Scroll down and tap "Add to Home Screen".'
                  )}
                </li>
                <li>
                  {t(
                    'উপরে ডানে "Add" বাটনে ট্যাপ করলেই Sanad Prep BD ইনস্টল হবে।',
                    'Tap "Add" in the top right to install Sanad Prep BD.'
                  )}
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full rounded-xl bg-[#102A43] py-2.5 min-h-[44px] text-xs sm:text-sm font-bold text-[#D4AF37] border border-[#D4AF37]/40 hover:bg-[#243B53] transition cursor-pointer"
              >
                {t('বুঝেছি', 'Got It')}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
