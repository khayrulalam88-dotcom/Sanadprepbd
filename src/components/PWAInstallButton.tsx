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
        className="flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl border border-emerald-300 dark:border-emerald-700/70 bg-gradient-to-br from-[#42B987] via-[#16805A] to-[#0B5A40] hover:brightness-110 text-white text-xs font-bold shadow-[inset_0_1px_0_rgba(255,255,255,0.6),0_3px_9px_rgba(16,105,75,0.22)] transition-all duration-200 hover:-translate-y-0.5 cursor-pointer"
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
          className="flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl border border-emerald-200 dark:border-emerald-700/70 bg-gradient-to-b from-white to-[#EAF5EF] dark:from-[#285442] dark:to-[#17382D] hover:from-[#F5FFF9] hover:to-[#DDF2E5] text-[#176B50] dark:text-emerald-100 text-xs font-bold shadow-sm transition-all duration-200 hover:-translate-y-0.5 cursor-pointer"
          title={t('iPhone / iPad-এ ইনস্টল করুন', 'Install on iPhone / iPad')}
        >
          <Smartphone className="w-3.5 h-3.5 text-[#176B50] dark:text-emerald-300" />
          <span className="hidden sm:inline">{t('ইনস্টল', 'Install')}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
            <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-extrabold text-[#176B50] dark:text-emerald-100">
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
                className="w-full rounded-xl bg-gradient-to-br from-[#42B987] via-[#16805A] to-[#0B5A40] py-2.5 min-h-[44px] text-xs sm:text-sm font-bold text-white border border-emerald-300 shadow-md hover:brightness-110 transition-all duration-200 cursor-pointer"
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

