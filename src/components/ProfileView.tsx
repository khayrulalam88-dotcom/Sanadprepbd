import React, { useEffect, useState } from 'react';
import {
  Award,
  BookOpen,
  Check,
  Clock,
  Copy,
  CreditCard,
  Crown,
  Edit3,
  FileEdit,
  Heart,
  History,
  Languages,
  Loader2,
  LogIn,
  LogOut,
  Monitor,
  Moon,
  Save,
  ShieldAlert,
  Sun,
  TrendingUp,
  User,
  X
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
    trialModelTestStatus,
    profileAggregate,
    syllabusProgress,
    examResults,
    paymentRequests,
    calculateDaysRemaining,
    refreshProfileAggregate,
    updateStudentProfile,
    openAuthModal,
    openSubscriptionModal,
    logoutUser,
    viewResult,
    setActiveScreen
  } = useApp();

  const [trialNowMs, setTrialNowMs] = useState<number>(() => Date.now());
  const [copiedId, setCopiedId] = useState<boolean>(false);
  const [editing, setEditing] = useState<boolean>(false);
  const [editName, setEditName] = useState<string>(currentUser.name || '');
  const [editPhone, setEditPhone] = useState<string>(currentUser.phone || '');
  const [editPhotoUrl, setEditPhotoUrl] = useState<string>(currentUser.photoUrl || '');
  const [savingProfile, setSavingProfile] = useState<boolean>(false);
  const [profileNotice, setProfileNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (isLoggedIn) {
      void refreshProfileAggregate();
    }
  }, [isLoggedIn, refreshProfileAggregate]);

  useEffect(() => {
    const srcName = profileAggregate?.name ?? currentUser.name ?? '';
    const srcPhone = profileAggregate?.phone ?? currentUser.phone ?? '';
    const srcPhoto = profileAggregate?.photoUrl ?? currentUser.photoUrl ?? '';
    setEditName(srcName);
    setEditPhone(srcPhone);
    setEditPhotoUrl(srcPhoto);
  }, [profileAggregate, currentUser.name, currentUser.phone, currentUser.photoUrl]);

  const daysRemaining = activeSubscription ? calculateDaysRemaining(activeSubscription.expiresAt) : 0;
  const hasPaidSubscription =
    Boolean(activeSubscription && daysRemaining > 0) ||
    Boolean(isProSubscribed && !packageAccess.isTrialAccess && !packageAccess.isComplimentaryAccess);
  const compDaysRemaining = complimentaryAccess ? calculateDaysRemaining(complimentaryAccess.expiresAt) : 0;
  const isComplimentaryActive =
    !hasPaidSubscription &&
    Boolean(packageAccess.isComplimentaryAccess && complimentaryAccess && compDaysRemaining > 0);
  const isTrialActive =
    !hasPaidSubscription && !isComplimentaryActive && Boolean(packageAccess.isTrialAccess && freeTrial?.expiresAt);
  const isTrialExpired =
    !hasPaidSubscription && !isComplimentaryActive && !isTrialActive && freeTrial?.status === 'expired';

  useEffect(() => {
    if (!isTrialActive) return;
    const timer = window.setInterval(() => {
      setTrialNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isTrialActive]);

  const displayStudentId = profileAggregate?.studentId || currentUser.studentId || '';
  const displayName = profileAggregate?.name || currentUser.name;
  const displayEmail = profileAggregate?.email || currentUser.email;
  const displayPhone = profileAggregate?.phone || currentUser.phone;
  const displayPhoto = profileAggregate?.photoUrl || currentUser.photoUrl || '';
  const registeredAt = profileAggregate?.registeredAt || currentUser.createdAt;
  const effectiveTrialStatus = profileAggregate?.trialModelTests || trialModelTestStatus;
  const effectiveSyllabus = profileAggregate?.syllabusProgress || syllabusProgress;
  const effectiveExamHistory = profileAggregate?.examHistory || examResults;
  const effectivePaymentHistory = profileAggregate?.paymentHistory || paymentRequests;
  const practiceStats = profileAggregate?.practiceStats;
  const favouritesCount = profileAggregate?.favouritesCount ?? 0;

  const handleCopyStudentId = async () => {
    if (!displayStudentId) return;
    try {
      await navigator.clipboard.writeText(displayStudentId);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingProfile) return;
    setProfileNotice(null);
    setSavingProfile(true);
    try {
      const res = await updateStudentProfile({
        name: editName.trim(),
        phone: editPhone.trim(),
        photoUrl: editPhotoUrl.trim()
      });
      if (!res.success) {
        setProfileNotice({
          type: 'err',
          text: res.error || t('প্রোফাইল আপডেট করা যায়নি।', 'Failed to update profile.')
        });
        return;
      }
      setEditing(false);
      setProfileNotice({
        type: 'ok',
        text: t('আপনার প্রোফাইল তথ্য সফলভাবে হালনাগাদ হয়েছে।', 'Profile updated successfully.')
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const themeOptions: Array<{ id: ThemeMode; labelBn: string; labelEn: string; icon: typeof Sun }> = [
    { id: 'light', labelBn: 'লাইট মোড', labelEn: 'Light', icon: Sun },
    { id: 'dark', labelBn: 'ডার্ক মোড', labelEn: 'Dark', icon: Moon },
    { id: 'system', labelBn: 'সিস্টেম ডিফল্ট', labelEn: 'System', icon: Monitor }
  ];

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-16">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-[#B38E22] dark:text-[#D4AF37]">
          Sanad Prep BD · {t('শিক্ষার্থী প্রোফাইল ও অ্যাকাউন্ট', 'Student Profile & Account')}
        </p>
        <h1 className="text-2xl sm:text-3xl font-black text-[#102A43] dark:text-white tracking-tight mt-1">
          {t('আমার প্রোফাইল ও অগ্রগতি', 'My Profile & Progress')}
        </h1>
      </div>

      {profileNotice && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-semibold flex items-center justify-between gap-2 ${
            profileNotice.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span>{profileNotice.text}</span>
          <button type="button" onClick={() => setProfileNotice(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* User Identity Card */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4 min-w-0">
            {displayPhoto ? (
              <img
                src={displayPhoto}
                alt={displayName}
                className="w-14 h-14 rounded-2xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
            ) : (
              <div className="w-14 h-14 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center shrink-0">
                <User className="w-7 h-7" />
              </div>
            )}

            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg sm:text-xl font-black text-[#102A43] dark:text-white truncate">
                  {displayName}
                </h2>
                {isLoggedIn && displayStudentId && (
                  <button
                    type="button"
                    onClick={() => void handleCopyStudentId()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#102A43] text-[#D4AF37] font-mono text-xs font-bold tabular-nums cursor-pointer"
                    title={t('স্টুডেন্ট আইডি কপি করুন', 'Copy Student ID')}
                  >
                    <span>{displayStudentId}</span>
                    {copiedId ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  </button>
                )}
              </div>

              <div className="text-xs text-slate-600 dark:text-slate-300 space-y-0.5">
                <p>
                  <span className="text-slate-400">{t('ইমেইল:', 'Email:')}</span>{' '}
                  <strong>{isLoggedIn ? displayEmail || t('নির্ধারিত নয়', 'Not set') : t('অতিথি মোড', 'Guest Mode')}</strong>
                </p>
                {isLoggedIn && (
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 tabular-nums">
                    <span>
                      <span className="text-slate-400">{t('মোবাইল:', 'Mobile:')}</span>{' '}
                      <strong>{displayPhone || t('যোগ করা হয়নি', 'Not added')}</strong>
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span>
                      <span className="text-slate-400">{t('নিবন্ধন:', 'Joined:')}</span>{' '}
                      <strong>{formatBarCouncilExamDateDhaka(registeredAt, language, false) || '-'}</strong>
                    </span>
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isLoggedIn && (
              <button
                type="button"
                onClick={() => setEditing(v => !v)}
                className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-[#102A43] dark:text-slate-100 hover:border-[#D4AF37] flex items-center gap-1.5 cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5 text-[#D4AF37]" />
                <span>{editing ? t('সম্পাদনা বন্ধ করুন', 'Close Edit') : t('প্রোফাইল সম্পাদনা', 'Edit Profile')}</span>
              </button>
            )}

            {!isLoggedIn ? (
              <button
                type="button"
                onClick={() => openAuthModal('signin')}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-[#102A43] text-[#D4AF37] border border-[#D4AF37] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                <span>{t('লগইন করুন', 'Log In')}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => logoutUser()}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>{t('লগআউট', 'Log Out')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Allowlisted Edit Form (Name, Phone, Photo URL only; Email & SPB ID remain read-only) */}
        {isLoggedIn && editing && (
          <form
            onSubmit={e => void handleSaveProfile(e)}
            className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {t('পূর্ণ নাম', 'Full Name')}
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={editName}
                  onChange={e => setEditName(e.target.value)}
                  className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-[#102A43] dark:text-white"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {t('মোবাইল নম্বর', 'Mobile Number')}
                </label>
                <input
                  type="text"
                  maxLength={30}
                  value={editPhone}
                  onChange={e => setEditPhone(e.target.value)}
                  placeholder="01XXXXXXXXX"
                  className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-mono text-[#102A43] dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {t('প্রোফাইল ছবির লিংক (ঐচ্ছিক)', 'Profile Photo URL (Optional)')}
                </label>
                <input
                  type="url"
                  maxLength={500}
                  value={editPhotoUrl}
                  onChange={e => setEditPhotoUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-[#102A43] dark:text-white"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-500 dark:text-slate-400 mb-1">
                  {t('স্টুডেন্ট আইডি ও ইমেইল (অপরিবর্তনীয়)', 'Student ID & Email (Read-only)')}
                </label>
                <div className="min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 font-mono text-[11px] flex items-center">
                  {displayStudentId || 'SPB-PENDING'} · {displayEmail}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="min-h-[36px] px-3.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-600 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                {t('বাতিল', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={savingProfile}
                className="min-h-[36px] px-4 py-1.5 rounded-xl bg-[#102A43] text-[#D4AF37] border border-[#D4AF37] text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {savingProfile ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>{t('সংরক্ষণ করুন', 'Save Changes')}</span>
              </button>
            </div>
          </form>
        )}

        {/* Access / Package / 72h Trial + Trial Model Tests Counter */}
        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-bold text-[#102A43] dark:text-[#D4AF37]">
              <Crown className="w-4 h-4" />
              <span>
                {hasPaidSubscription
                  ? `${language === 'bn' ? activeSubscription?.packageNameBn || 'প্রো সাবস্ক্রিপশন' : activeSubscription?.packageNameEn || 'Pro Subscription'}`
                  : isComplimentaryActive
                    ? t('কমপ্লিমেন্টারি এক্সেস সক্রিয় (Owner Granted)', 'Complimentary Access (Owner Granted)')
                    : isTrialActive
                      ? t('৭২ ঘণ্টার ফ্রি ট্রায়াল সক্রিয়', '72-Hour Free Trial Active')
                      : isTrialExpired
                        ? t('৭২ ঘণ্টার ফ্রি ট্রায়াল মেয়াদ উত্তীর্ণ', '72-Hour Free Trial Expired')
                        : t('ফ্রি অ্যাকাউন্ট', 'Free Tier')}
              </span>
            </div>
            {hasPaidSubscription && activeSubscription?.expiresAt && (
              <p className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                {t('শুরু:', 'Started:')}{' '}
                <strong>{formatModelTestScheduledDateDhaka(activeSubscription.activatedAt, language) || '-'}</strong>{' '}
                · {t('মেয়াদ শেষ:', 'Expires:')}{' '}
                <strong>{formatModelTestScheduledDateDhaka(activeSubscription.expiresAt, language) || '-'}</strong>{' '}
                · <span className="font-mono">{daysRemaining} {t('দিন বাকি', 'days left')}</span>
              </p>
            )}
            {isComplimentaryActive && complimentaryAccess && (
              <p className="text-xs text-teal-800 dark:text-teal-300 tabular-nums">
                <strong>{language === 'bn' ? complimentaryAccess.packageNameBn : complimentaryAccess.packageNameEn}</strong>{' '}
                · {t('শুরু:', 'Started:')}{' '}
                <strong>{formatModelTestScheduledDateDhaka(complimentaryAccess.startedAt, language) || '-'}</strong>{' '}
                · {t('মেয়াদ শেষ:', 'Expires:')}{' '}
                <strong>{formatModelTestScheduledDateDhaka(complimentaryAccess.expiresAt, language) || '-'}</strong>{' '}
                · <span className="font-mono">{compDaysRemaining} {t('দিন বাকি', 'days left')}</span>
              </p>
            )}
            {isTrialActive && freeTrial?.expiresAt && (
              <div className="text-xs text-emerald-700 dark:text-emerald-300 flex flex-wrap items-center gap-2 tabular-nums">
                <span className="inline-flex items-center gap-1 font-mono font-bold">
                  <Clock className="w-3.5 h-3.5" />
                  <span>{formatFreeTrialRemainingDhaka(freeTrial.expiresAt, trialNowMs, language)}</span>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {t('ট্রায়াল মডেল টেস্ট:', 'Trial Model Tests:')}{' '}
                  <strong className="font-mono">
                    {effectiveTrialStatus?.attemptsUsed ?? 0}/{effectiveTrialStatus?.maxAttempts ?? 3}
                  </strong>
                </span>
              </div>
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

      {/* Syllabus & Practice KPI Strip */}
      {isLoggedIn && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => setActiveScreen('syllabus_progress')}
            className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-left hover:border-[#D4AF37] transition cursor-pointer"
          >
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>{t('সিলেবাস অগ্রগতি', 'Syllabus Progress')}</span>
              <TrendingUp className="w-4 h-4 text-[#0D9488]" />
            </div>
            <p className="text-xl font-black text-[#102A43] dark:text-white mt-1 tabular-nums">
              {effectiveSyllabus ? `${effectiveSyllabus.overallPercentage}%` : '0%'}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {effectiveSyllabus
                ? `${effectiveSyllabus.completedItems}/${effectiveSyllabus.totalItems} ${t('সম্পন্ন', 'done')}`
                : t('বিস্তারিত দেখুন', 'Open details')}
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActiveScreen('practice')}
            className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-left hover:border-[#D4AF37] transition cursor-pointer"
          >
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>{t('অনুশীলন প্রশ্ন', 'Practice Solved')}</span>
              <BookOpen className="w-4 h-4 text-[#D4AF37]" />
            </div>
            <p className="text-xl font-black text-[#102A43] dark:text-white mt-1 tabular-nums">
              {practiceStats?.uniqueQuestionsPracticed ?? 0}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {t('সঠিকতা:', 'Accuracy:')} {practiceStats?.accuracyPercent ?? 0}%
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActiveScreen('history')}
            className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-left hover:border-[#D4AF37] transition cursor-pointer"
          >
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>{t('মডেল টেস্ট', 'Model Tests')}</span>
              <Award className="w-4 h-4 text-[#0D9488]" />
            </div>
            <p className="text-xl font-black text-[#102A43] dark:text-white mt-1 tabular-nums">
              {effectiveExamHistory.length}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {t('ইতিহাস দেখুন', 'View attempt history')}
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActiveScreen('favourites')}
            className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-left hover:border-[#D4AF37] transition cursor-pointer"
          >
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>{t('প্রিয় তালিকা', 'Favourites')}</span>
              <Heart className="w-4 h-4 text-rose-500" />
            </div>
            <p className="text-xl font-black text-[#102A43] dark:text-white mt-1 tabular-nums">
              {favouritesCount}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {t('সংরক্ষিত প্রশ্ন', 'Saved items')}
            </p>
          </button>
        </div>
      )}

      {/* Recent Model Test History & Payment History */}
      {isLoggedIn && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-[#102A43] dark:text-white flex items-center gap-1.5">
                <History className="w-4 h-4 text-[#0D9488]" />
                <span>{t('সাম্প্রতিক মডেল টেস্ট ইতিহাস', 'Model Test History')}</span>
              </h3>
              <button
                type="button"
                onClick={() => setActiveScreen('history')}
                className="text-xs font-bold text-[#0D9488] hover:underline cursor-pointer"
              >
                {t('সব দেখুন', 'View All')}
              </button>
            </div>
            {effectiveExamHistory.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
                {t('এখনো কোনো মডেল টেস্ট দেওয়া হয়নি।', 'No model tests completed yet.')}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {effectiveExamHistory.slice(0, 5).map(r => (
                  <div key={r.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-bold text-[#102A43] dark:text-white truncate">
                        {language === 'bn' ? r.examTitleBn : r.examTitleEn}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {r.finalScore}/{r.totalQuestions} ({r.percentage}%)
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => viewResult(r.id)}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-[#102A43] dark:text-[#D4AF37] cursor-pointer shrink-0"
                    >
                      {t('দেখুন', 'View')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-[#102A43] dark:text-white flex items-center gap-1.5">
                <CreditCard className="w-4 h-4 text-[#D4AF37]" />
                <span>{t('পেমেন্ট ইতিহাস', 'Payment History')}</span>
              </h3>
              <button
                type="button"
                onClick={() => setActiveScreen('subscription')}
                className="text-xs font-bold text-[#0D9488] hover:underline cursor-pointer"
              >
                {t('সাবস্ক্রিপশন', 'Plans')}
              </button>
            </div>
            {effectivePaymentHistory.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
                {t('কোনো পেমেন্ট রিকোয়েস্ট পাওয়া যায়নি।', 'No payment submissions yet.')}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {effectivePaymentHistory.slice(0, 5).map(p => (
                  <div key={p.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-bold text-[#102A43] dark:text-white truncate">
                        {language === 'bn' ? p.packageNameBn : p.packageNameEn}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
                        {p.method} · {p.transactionId} · ৳{p.amount}
                      </p>
                    </div>
                    <span
                      className={`text-[11px] font-bold uppercase shrink-0 ${
                        p.status === 'approved'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : p.status === 'rejected'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {p.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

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
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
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
