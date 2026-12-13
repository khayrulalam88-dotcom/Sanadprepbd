import React, { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Languages,
  LogOut,
  Monitor,
  Moon,
  RefreshCw,
  Settings,
  ShieldCheck,
  Smartphone,
  Sun
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { PWAInstallButton } from './PWAInstallButton';
import { WhatsAppSupportButton } from './WhatsAppSupportButton';
import type { ThemeMode } from '../types';

export const SettingsView: React.FC = () => {
  const {
    t,
    language,
    toggleLanguage,
    themeMode,
    setThemeMode,
    setActiveScreen,
    currentUser,
    profileAggregate,
    currentSession,
    isSessionRevoked,
    sessionRevokedReason,
    recoverSession,
    logoutUser
  } = useApp();

  const [recovering, setRecovering] = useState(false);
  const [policyTab, setPolicyTab] = useState<'privacy' | 'terms'>('privacy');

  const handleRecoverSession = async () => {
    setRecovering(true);
    try {
      await recoverSession();
    } finally {
      setRecovering(false);
    }
  };

  const themeOptions: Array<{ mode: ThemeMode; labelBn: string; labelEn: string; icon: React.ComponentType<{ className?: string }> }> = [
    { mode: 'light', labelBn: 'লাইট', labelEn: 'Light', icon: Sun },
    { mode: 'dark', labelBn: 'ডার্ক', labelEn: 'Dark', icon: Moon },
    { mode: 'system', labelBn: 'সিস্টেম (Auto)', labelEn: 'System Auto', icon: Monitor }
  ];

  return (
    <div className="space-y-6 pb-16">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center shrink-0">
            <Settings className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-[#102A43] dark:text-white">
              {t('অ্যাপ সেটিংস ও নিরাপত্তা', 'App Settings & Security')}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              {t(
                'ভাষা, থিম, একক-ডিভাইস সেশন নিরাপত্তা এবং সহায়তা সেটিংস এখান থেকে নিয়ন্ত্রণ করুন।',
                'Manage display language, theme appearance, device session security, and help resources.'
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setActiveScreen('dashboard')}
          className="px-4 py-2.5 min-h-[44px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap self-start sm:self-auto"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t('ড্যাশবোর্ড', 'Dashboard')}</span>
        </button>
      </div>

      {/* Preferences Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Language */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <Languages className="w-5 h-5 text-[#102A43] dark:text-[#D4AF37]" />
            <h2 className="text-sm font-black text-[#102A43] dark:text-white">
              {t('ইন্টারফেস ভাষা', 'Interface Language')}
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {t(
              'বাংলা ও ইংরেজি মাধ্যমের মধ্যে তাৎক্ষণিকভাবে পরিবর্তন করুন।',
              'Switch immediately between Bengali and English portal interface.'
            )}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (language !== 'bn') toggleLanguage();
              }}
              className={`flex-1 min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                language === 'bn'
                  ? 'bg-[#102A43] text-[#D4AF37] border-[#102A43]'
                  : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
              }`}
            >
              বাংলা (Bengali)
            </button>
            <button
              type="button"
              onClick={() => {
                if (language !== 'en') toggleLanguage();
              }}
              className={`flex-1 min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                language === 'en'
                  ? 'bg-[#102A43] text-[#D4AF37] border-[#102A43]'
                  : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
              }`}
            >
              English
            </button>
          </div>
        </div>

        {/* Theme */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <Sun className="w-5 h-5 text-[#D4AF37]" />
            <h2 className="text-sm font-black text-[#102A43] dark:text-white">
              {t('থিম ও প্রদর্শন মোড', 'Display Theme')}
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {t(
              'দীর্ঘসময় পড়াশোনার সুবিধার্থে লাইট, ডার্ক অথবা সিস্টেম থিম বেছে নিন।',
              'Choose Light, Dark, or System appearance tailored for comfortable reading.'
            )}
          </p>
          <div className="grid grid-cols-3 gap-2">
            {themeOptions.map(opt => {
              const Icon = opt.icon;
              const selected = themeMode === opt.mode;
              return (
                <button
                  key={opt.mode}
                  type="button"
                  onClick={() => setThemeMode(opt.mode)}
                  className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold border flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    selected
                      ? 'bg-[#102A43] text-[#D4AF37] border-[#102A43]'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t(opt.labelBn, opt.labelEn)}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Device Session & Security */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/40 text-[#0D9488] dark:text-teal-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-black text-[#102A43] dark:text-white">
                {t('একক-ডিভাইস সেশন নিরাপত্তা', 'Single-Device Session Protection')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t(
                  'অ্যাকাউন্ট শেয়ারিং প্রতিরোধে একটি অ্যাকাউন্ট একসাথে কেবল একটি সক্রিয় ডিভাইসে ব্যবহার করা যায়।',
                  'Only one active browser or device session is authorized at a time to protect your account.'
                )}
              </p>
            </div>
          </div>

          <span
            className={`text-xs font-bold inline-flex items-center gap-1.5 shrink-0 ${
              isSessionRevoked ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{isSessionRevoked ? t('সেশন বাতিল', 'Revoked') : t('সক্রিয় সেশন', 'Session Active')}</span>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 text-xs">
          <div>
            <span className="text-[11px] text-slate-400 block">{t('স্টুডেন্ট আইডি', 'Student ID')}</span>
            <strong className="font-mono tabular-nums text-[#102A43] dark:text-white">
              {profileAggregate?.studentId || currentUser.studentId || '-'}
            </strong>
          </div>
          <div>
            <span className="text-[11px] text-slate-400 block">{t('নিবন্ধিত ইমেইল', 'Registered Email')}</span>
            <strong className="text-slate-700 dark:text-slate-200 truncate block">{currentUser.email || '-'}</strong>
          </div>
          <div>
            <span className="text-[11px] text-slate-400 block">{t('ডিভাইস / সেশন আইডি', 'Session Reference')}</span>
            <strong className="font-mono text-slate-700 dark:text-slate-200 truncate block">
              {currentSession?.sessionId ? currentSession.sessionId.slice(0, 14) : t('সক্রিয়', 'Active')}
            </strong>
          </div>
        </div>

        {isSessionRevoked && sessionRevokedReason && (
          <p className="text-xs text-rose-700 dark:text-rose-300 font-semibold">{sessionRevokedReason}</p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRecoverSession()}
              disabled={recovering}
              className="px-4 py-2.5 min-h-[44px] rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${recovering ? 'animate-spin' : ''}`} />
              <span>{t('এই ডিভাইসে সেশন নবায়ন করুন', 'Refresh Device Session')}</span>
            </button>
            <div className="flex items-center gap-1.5">
              <Smartphone className="w-4 h-4 text-slate-400" />
              <PWAInstallButton />
            </div>
          </div>

          <button
            type="button"
            onClick={() => void logoutUser()}
            className="px-4 py-2.5 min-h-[44px] rounded-xl bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t('লগআউট করুন', 'Log Out')}</span>
          </button>
        </div>
      </div>

      {/* Legal & Support */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-black text-[#102A43] dark:text-white">
            {t('নীতিমালা ও যোগাযোগ', 'Legal Policies & Support')}
          </h2>
          <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs font-bold">
            <button
              type="button"
              onClick={() => setPolicyTab('privacy')}
              className={`px-3 py-1.5 rounded-lg cursor-pointer transition ${
                policyTab === 'privacy'
                  ? 'bg-white dark:bg-slate-900 text-[#102A43] dark:text-[#D4AF37] shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {t('গোপনীয়তা নীতি', 'Privacy Policy')}
            </button>
            <button
              type="button"
              onClick={() => setPolicyTab('terms')}
              className={`px-3 py-1.5 rounded-lg cursor-pointer transition ${
                policyTab === 'terms'
                  ? 'bg-white dark:bg-slate-900 text-[#102A43] dark:text-[#D4AF37] shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {t('ব্যবহারের শর্তাবলী', 'Terms')}
            </button>
          </div>
        </div>

        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          {policyTab === 'privacy'
            ? t(
                'Sanad Prep BD শিক্ষার্থীদের ব্যক্তিগত তথ্য, পরীক্ষার ফলাফল ও প্রোফাইল সম্পূর্ণ সুরক্ষিত রাখে। আপনার স্টুডেন্ট আইডি ও প্রোফাইল তথ্য শুধুমাত্র আপনার নিজস্ব অনুশীলন ও মূল্যায়নের জন্য ব্যবহৃত হয়।',
                'Sanad Prep BD keeps candidate personal records, exam results, and syllabus completion strictly isolated to each verified account and never sells data to third parties.'
              )
            : t(
                'Sanad Prep BD বাংলাদেশ বার কাউন্সিল এনরোলমেন্ট পরীক্ষার একটি স্বাধীন প্রস্তুতিমূলক শিক্ষা প্ল্যাটফর্ম। এটি বার কাউন্সিলের অফিসিয়াল অঙ্গ নয়।',
                'Sanad Prep BD is an independent preparatory education platform for the Bangladesh Bar Council Enrollment Exam and is not affiliated with the Bangladesh Bar Council.'
              )}
        </p>

        <WhatsAppSupportButton variant="card" />
      </div>
    </div>
  );
};
