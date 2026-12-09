import React from 'react';
import { LogIn, UserPlus, X, ShieldCheck } from 'lucide-react';
import { useApp, useBackDismissibleModal } from '../context/AppContext';

export const AuthGateModal: React.FC = () => {
  const {
    showAuthGate,
    authGateMessage,
    closeAuthGateModal,
    openAuthModal,
    t
  } = useApp();

  useBackDismissibleModal('auth_gate_modal', showAuthGate, closeAuthGateModal);

  if (!showAuthGate) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-gate-title"
    >
      <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-md w-full p-6 sm:p-8 shadow-2xl border border-slate-100 dark:border-slate-800 relative animate-in fade-in zoom-in-95 duration-200">
        <button
          type="button"
          onClick={closeAuthGateModal}
          aria-label={t('বন্ধ করুন', 'Close')}
          className="absolute right-4 top-4 p-2 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex flex-col items-center text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-[#102A43] text-[#D4AF37] border border-[#D4AF37]/40 flex items-center justify-center shadow-md">
            <ShieldCheck className="w-7 h-7" />
          </div>

          <div className="space-y-2">
            <h3 id="auth-gate-title" className="text-lg sm:text-xl font-black text-[#102A43] dark:text-white">
              {t('অ্যাকাউন্ট প্রবেশ প্রয়োজন', 'Sign In or Register')}
            </h3>
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed font-medium">
              {authGateMessage ||
                'পরীক্ষা শুরু করতে অনুগ্রহ করে প্রথমে লগইন করুন অথবা নতুন অ্যাকাউন্ট তৈরি করুন।'}
            </p>
          </div>

          <div className="w-full grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            <button
              type="button"
              onClick={() => openAuthModal('signin')}
              className="w-full py-3 px-4 min-h-[44px] rounded-xl bg-[#102A43] hover:bg-[#1B3A5C] text-[#D4AF37] border border-[#D4AF37] font-bold text-sm transition flex items-center justify-center gap-2 shadow-sm cursor-pointer"
            >
              <LogIn className="w-4 h-4 shrink-0" />
              <span>লগইন করুন</span>
            </button>
            <button
              type="button"
              onClick={() => openAuthModal('signup')}
              className="w-full py-3 px-4 min-h-[44px] rounded-xl bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-[#102A43] dark:text-amber-200 border border-amber-300 dark:border-amber-700/60 font-bold text-sm transition flex items-center justify-center gap-2 shadow-xs cursor-pointer"
            >
              <UserPlus className="w-4 h-4 shrink-0" />
              <span>রেজিস্ট্রেশন করুন</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
