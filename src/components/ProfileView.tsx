import React, { useEffect, useState } from 'react';
import {
  Award,
  BookOpen,
  Clock,
  Crown,
  FileEdit,
  Heart,
  History,
  Languages,
  LogIn,
  LogOut,
  Monitor,
  Moon,
  ShieldAlert,
  Sun,
  User
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  formatBarCouncilExamDateDhaka,
  formatFreeTrialRemainingDhaka,
  formatModelTestScheduledDateDhaka
} from '../lib/dateTimeDhaka';
import type { ThemeMode } from '../types';

export const ProfileView: React.FC = () => {
  const {
    language,
    toggleLanguage,
    t,
    themeMode,
    setThemeMode,
    currentUser,
    isLoggedIn,
    isVerifiedAdmin,
    isProSubscribed,
    packageAccess,
    activeSubscription,
    complimentaryAccess,
    freeTrial,
    calculateDaysRemaining,
    openAuthModal,
    openSubscriptionModal,
    logoutUser,
    setActiveScreen
  } = useApp();

  const [trialNowMs, setTrialNowMs] = useState<number>(() => Date.now());
  const daysRemaining = activeSubscription ? calculateDaysRemaining(activeSubscription.expiresAt) : 0;
  const isPromoSub =
    activeSubscription?.source === 'verification_promo' ||
    activeSubscription?.packageId === 'pkg_verification_promo';
  const hasPaidSubscription = Boolean(activeSubscription && daysRemaining > 0) || Boolean(
    isProSubscribed && !packageAccess.isTrialAccess && !packageAccess.isComplimentaryAccess
  );
  const compDaysRemaining = complimentaryAccess ? calculateDaysRemaining(complimentaryAccess.expiresAt) : 0;
  const isComplimentaryActive =
    !hasPaidSubscription &&
    Boolean(packageAccess.isComplimentaryAccess && complimentaryAccess && compDaysRemaining > 0);
  const isTrialActive = !hasPaidSubscription && !isComplimentaryActive && Boolean(packageAccess.isTrialAccess && freeTrial?.expiresAt);
  const isTrialExpired = !hasPaidSubscription && !isComplimentaryActive && !isTrialActive && freeTrial?.status === 'expired';

  useEffect(() => {
    if (!isTrialActive) return;
    const timer = window.setInterval(() => {
      setTrialNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isTrialActive]);

  const themeOptions: Array<{ id: ThemeMode; labelBn: string; labelEn: string; icon: typeof Sun }> = [
    { id: 'light', labelBn: 'লাইট মোড', labelEn: 'Light', icon: Sun },
    { id: 'dark', labelBn: 'ডার্ক মোড', labelEn: 'Dark', icon: Moon },
    { id: 'system', labelBn: 'সিস্টেম ডিফল্ট', labelEn: 'System', icon: Monitor }
  ];

  return (
    <div className="max-w-3xl mx-auto space-y-6 pb-16">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-[#B38E22] dark:text-[#D4AF37]">
          Sanad Prep BD · {t('অ্যাকাউন্ট ও সেটিংস', 'Account & Preferences')}
        </p>
        <h1 className="text-2xl sm:text-3xl font-black text-[#102A43] dark:text-white tracking-tight mt-1">
          {t('আমার প্রোফাইল ও থিম সেটিংস', 'My Profile & App Settings')}
        </h1>
      </div>

      {/* User Identity Card */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center shrink-0">
              <User className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-black text-[#102A43] dark:text-white">
                {currentUser.name}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isLoggedIn
                  ? currentUser.email || currentUser.phone || t('যাচাইকৃত শিক্ষার্থী', 'Verified Student')
                  : t('অতিথি ব্যবহারকারী — অনুগ্রহ করে সাইন ইন করুন', 'Guest User — Sign in to save progress')}
              </p>
            </div>
          </div>

          {!isLoggedIn ? (
            <button
              type="button"
              onClick={() => openAuthModal('signin')}
              className="px-4 py-2.5 rounded-xl bg-[#102A43] text-[#D4AF37] border border-[#D4AF37] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>{t('লগইন করুন', 'Log In')}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => logoutUser()}
              className="px-4 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>{t('লগআউট', 'Log Out')}</span>
            </button>
          )}
        </div>

        {/* Subscription / Complimentary / 3-Day Free Trial / Promo Status */}
        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-bold text-[#102A43] dark:text-[#D4AF37]">
              <Crown className="w-4 h-4" />
              <span>
                {hasPaidSubscription
                  ? isPromoSub
                    ? t('ভেরিফিকেশন প্রোমো প্রো অ্যাক্সেস সক্রিয়', 'Verification Promo Pro Active')
                    : t('প্রো সাবস্ক্রিপশন সক্রিয়', 'Pro Subscription Active')
                  : isComplimentaryActive
                    ? t('কমপ্লিমেন্টারি এক্সেস সক্রিয় (Admin Granted)', 'Complimentary Access (Owner Granted)')
                    : isTrialActive
                      ? t('৩ দিনের ফ্রি এক্সেস সক্রিয় (৭২ ঘণ্টা)', '3-Day Free Access Active (72h)')
                      : isTrialExpired
                        ? t('৩ দিনের ফ্রি এক্সেস মেয়াদ উত্তীর্ণ', '3-Day Free Access Expired')
                        : t('ফ্রি অ্যাকাউন্ট', 'Free Tier')}
              </span>
            </div>
            {hasPaidSubscription && activeSubscription?.expiresAt && (
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {t('মেয়াদ শেষ:', 'Expires:')}{' '}
                <strong>{formatModelTestScheduledDateDhaka(activeSubscription.expiresAt, language) || '-'}</strong>{' '}
                · <span className="font-mono tabular-nums">{daysRemaining} {t('দিন বাকি', 'days left')}</span>
              </p>
            )}
            {isComplimentaryActive && complimentaryAccess && (
              <p className="text-xs text-teal-800 dark:text-teal-300">
                <strong>{language === 'bn' ? complimentaryAccess.packageNameBn : complimentaryAccess.packageNameEn}</strong>{' '}
                · {t('শুরু:', 'Started:')}{' '}
                <strong>{formatModelTestScheduledDateDhaka(complimentaryAccess.startedAt, language) || '-'}</strong>{' '}
                · {t('মেয়াদ শেষ:', 'Expires:')}{' '}
                <strong>{formatModelTestScheduledDateDhaka(complimentaryAccess.expiresAt, language) || '-'}</strong>{' '}
                · <span className="font-mono tabular-nums">{compDaysRemaining} {t('দিন বাকি', 'days left')}</span>
              </p>
            )}
            {isTrialActive && freeTrial?.expiresAt && (
              <p className="text-xs text-emerald-700 dark:text-emerald-300 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 font-mono tabular-nums font-bold">
                  <Clock className="w-3.5 h-3.5" />
                  <span>{formatFreeTrialRemainingDhaka(freeTrial.expiresAt, trialNowMs, language)}</span>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {t('মেয়াদ শেষ:', 'Expires:')}{' '}
                  <strong>{formatBarCouncilExamDateDhaka(freeTrial.expiresAt, language, true) || '-'}</strong>
                </span>
              </p>
            )}
            {isTrialExpired && (
              <p className="text-xs text-amber-800 dark:text-amber-300">
                {t(
                  'আপনার ৭২ ঘণ্টার ফ্রি ট্রায়ালের মেয়াদ শেষ হয়েছে। পেইড পাসের মাধ্যমে সকল সুবিধা চালু রাখুন।',
                  'Your 72-hour free trial has expired. Upgrade to a Pro pass to unlock full features.'
                )}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => openSubscriptionModal()}
            className="px-4 py-2 rounded-xl bg-[#102A43] text-[#D4AF37] text-xs font-bold cursor-pointer"
          >
            {hasPaidSubscription ? t('প্ল্যান দেখুন', 'Manage Plan') : t('প্রো আনলক করুন', 'Upgrade Pro')}
          </button>
        </div>
      </div>

      {/* Persisted Light / Dark / System Theme Selector */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-black text-[#102A43] dark:text-white">
              {t('অ্যাপ থিম ও রঙের মোড', 'Appearance & Theme Mode')}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t(
                'আপনার পছন্দ করা থিম ব্রাউজারে স্থায়ীভাবে সংরক্ষিত থাকবে।',
                'Your selected theme is persisted across sessions.'
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={toggleLanguage}
            className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-[#102A43] dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <Languages className="w-4 h-4 text-[#D4AF37]" />
            <span>{language === 'bn' ? 'ভাষা: বাংলা' : 'Language: English'}</span>
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          {themeOptions.map(opt => {
            const Icon = opt.icon;
            const active = themeMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setThemeMode(opt.id)}
                className={`p-3.5 rounded-2xl border text-xs font-bold flex flex-col items-center gap-2 transition cursor-pointer ${
                  active
                    ? 'bg-[#102A43] text-[#D4AF37] border-[#D4AF37]'
                    : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-[#D4AF37]'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span>{language === 'bn' ? opt.labelBn : opt.labelEn}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Quick Navigation Shortcuts */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <button
          type="button"
          onClick={() => setActiveScreen('written_mode')}
          className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#D4AF37] text-left flex items-center gap-3 cursor-pointer"
        >
          <FileEdit className="w-5 h-5 text-[#102A43] dark:text-[#D4AF37] shrink-0" />
          <div>
            <span className="text-sm font-bold text-[#102A43] dark:text-white block">
              {t('লিখিত অনুশীলন', 'Written Mode')}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {t('উত্তর জমা ও মূল্যায়ন', 'Submit & review')}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveScreen('viva_mode')}
          className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#D4AF37] text-left flex items-center gap-3 cursor-pointer"
        >
          <BookOpen className="w-5 h-5 text-[#102A43] dark:text-[#D4AF37] shrink-0" />
          <div>
            <span className="text-sm font-bold text-[#102A43] dark:text-white block">
              {t('ভাইভা রিডার', 'Viva Q&A')}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {t('পঠন-ভিত্তিক প্রস্তুতি', 'Read-Only Q&A')}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveScreen('favourites')}
          className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#D4AF37] text-left flex items-center gap-3 cursor-pointer"
        >
          <Heart className="w-5 h-5 text-rose-500 shrink-0" />
          <div>
            <span className="text-sm font-bold text-[#102A43] dark:text-white block">
              {t('প্রিয় প্রশ্ন', 'Favourites')}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {t('সংরক্ষিত প্রশ্ন দেখুন', 'View saved questions')}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveScreen('history')}
          className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#D4AF37] text-left flex items-center gap-3 cursor-pointer"
        >
          <History className="w-5 h-5 text-[#102A43] dark:text-[#D4AF37] shrink-0" />
          <div>
            <span className="text-sm font-bold text-[#102A43] dark:text-white block">
              {t('পরীক্ষার ইতিহাস', 'Exam History')}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {t('ফলাফল ও বিশ্লেষণ', 'Past scores & review')}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveScreen('verification_exam')}
          className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#D4AF37] text-left flex items-center gap-3 cursor-pointer"
        >
          <Award className="w-5 h-5 text-[#D4AF37] shrink-0" />
          <div>
            <span className="text-sm font-bold text-[#102A43] dark:text-white block">
              {t('ভেরিফিকেশন পরীক্ষা', 'Verification Exam')}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {t('প্রথম ২০ জন ফ্রি প্রোমো', 'First 20 promo slots')}
            </span>
          </div>
        </button>
      </div>

      {isVerifiedAdmin && (
        <button
          type="button"
          onClick={() => setActiveScreen('admin')}
          className="w-full p-4 rounded-2xl bg-[#102A43] text-[#D4AF37] border border-[#D4AF37] font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
        >
          <ShieldAlert className="w-5 h-5" />
          <span>{t('অ্যাডমিন কন্ট্রোল প্যানেল খুলুন', 'Open Owner Admin Panel')}</span>
        </button>
      )}
    </div>
  );
};
