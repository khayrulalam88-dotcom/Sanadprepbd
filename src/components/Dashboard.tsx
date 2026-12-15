import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Award,
  CheckCircle2,
  ClipboardCheck,
  Crown,
  PenTool,
  RefreshCw,
  Smartphone,
  BookOpen,
  Lock,
  Trophy
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiFetchLeaderboard } from '../lib/api';
import type { PublicLeaderboardEntry } from '../types';

export const Dashboard: React.FC = () => {
  const {
    language,
    t,
    currentUser,
    profileAggregate,
    setActiveScreen,
    openSubscriptionModal,
    activeSubscription,
    complimentaryAccess,
    trialModelTestStatus,
    calculateDaysRemaining,
    isSessionRevoked,
    sessionRevokedReason,
    recoverSession,
    isProSubscribed,
    packageAccess,
    subjects
  } = useApp();

  const [leaderboard, setLeaderboard] = useState<PublicLeaderboardEntry[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(true);

  useEffect(() => {
    let active = true;
    void apiFetchLeaderboard().then(res => {
      if (!active) return;
      if (res.ok && res.data?.leaderboard) setLeaderboard(res.data.leaderboard.slice(0, 5));
      setLeaderboardLoading(false);
    }).catch(() => {
      if (active) setLeaderboardLoading(false);
    });
    return () => { active = false; };
  }, []);

  const studentIdBadge = profileAggregate?.studentId || currentUser.studentId;

  const getFirstName = () => {
    const raw = currentUser.name || t('শিক্ষার্থী', 'Student');
    if (language === 'bn') {
      const match = raw.match(/খাইরুল|আলম|করিম|রহিম|[^\s(]+/);
      return match ? match[0] : raw.split(' ')[0];
    }
    const match = raw.match(/\(([^)]+)\)/);
    if (match) {
      return match[1].split(' ')[0];
    }
    return raw.split(' ')[0];
  };

  const studentFirstName = getFirstName();

  const daysRemaining = activeSubscription ? calculateDaysRemaining(activeSubscription.expiresAt) : 0;
  const hasPaidSubscription =
    Boolean(activeSubscription && daysRemaining > 0) ||
    Boolean(isProSubscribed && !packageAccess.isTrialAccess && !packageAccess.isComplimentaryAccess);
  const compDaysRemaining = complimentaryAccess
    ? calculateDaysRemaining(complimentaryAccess.expiresAt)
    : 0;
  const isComplimentaryActive =
    !hasPaidSubscription &&
    Boolean(packageAccess.isComplimentaryAccess && complimentaryAccess && compDaysRemaining > 0);
  const isFreeStudent = !hasPaidSubscription && !isComplimentaryActive;

  const freeUsed = trialModelTestStatus?.attemptsUsed ?? 0;
  const freeMax = trialModelTestStatus?.maxAttempts ?? 3;
  const freeRemaining = trialModelTestStatus?.attemptsRemaining ?? Math.max(0, freeMax - freeUsed);

  const accessSummaryLabel = hasPaidSubscription
    ? activeSubscription
      ? language === 'bn'
        ? activeSubscription.packageNameBn
        : activeSubscription.packageNameEn
      : currentUser.activePackageNameBn || t('সক্রিয় পেইড পাস', 'Active Paid Pass')
    : isComplimentaryActive && complimentaryAccess
      ? language === 'bn'
        ? complimentaryAccess.packageNameBn
        : complimentaryAccess.packageNameEn
      : t('ফ্রি অ্যাকাউন্ট (CPC ও SRA)', 'Free Account (CPC & SRA)');

  return (
    <div className="space-y-8 pb-16">
      {/* Session Revocation Alert */}
      {isSessionRevoked && (
        <div className="p-4 sm:p-5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-rose-950 dark:text-rose-200 text-sm sm:text-base">
                {t('একাউন্ট শেয়ারিং সতর্কতা: সেশন বাতিল করা হয়েছে', 'Session Revoked: Account Sharing Protection')}
              </h3>
              <p className="text-xs text-rose-700 dark:text-rose-300 mt-0.5 leading-relaxed">
                {sessionRevokedReason ||
                  t(
                    'একই অ্যাকাউন্ট অন্য কোনো ডিভাইস থেকে ব্যবহার করা হচ্ছে। নিরাপত্তা বিধির কারণে পূর্ববর্তী সেশনটি বন্ধ করা হয়েছে।',
                    'Your account was authenticated on another device or tab. Previous session has been revoked.'
                  )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={recoverSession}
            className="px-4 py-2.5 min-h-[44px] rounded-xl bg-rose-700 hover:bg-rose-800 text-white font-bold text-xs flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t('সেশন সক্রিয় করুন', 'Re-Authenticate')}</span>
          </button>
        </div>
      )}

      {/* Clean Welcome Header */}
      <section className="rounded-3xl bg-[#102A43] text-white border border-[#243B53] p-6 sm:p-8 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <span className="font-bold uppercase tracking-wider text-[#D4AF37]">
                {t('সনদ প্রস্তুতি বিডি · স্টুডেন্ট পোর্টাল', 'Sanad Prep BD · Student Portal')}
              </span>
              {studentIdBadge && (
                <>
                  <span aria-hidden="true" className="text-slate-500">·</span>
                  <span className="font-mono tabular-nums font-bold text-slate-200">
                    {studentIdBadge}
                  </span>
                </>
              )}
              <span aria-hidden="true" className="text-slate-500">·</span>
              <span className="font-semibold text-teal-300">{accessSummaryLabel}</span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
              {language === 'bn' ? `স্বাগতম, ${studentFirstName}!` : `Welcome, ${studentFirstName}!`}
            </h1>

            <p className="text-slate-300 text-xs sm:text-sm leading-relaxed max-w-2xl">
              {isFreeStudent
                ? t(
                    `আপনার অ্যাকাউন্টে CPC ও SRA স্থায়ীভাবে আনলক এবং ${freeRemaining}/${freeMax}টি ফ্রি মডেল টেস্ট অবশিষ্ট রয়েছে। নিচের যেকোনো প্রস্তুতি মোড বেছে নিন।`,
                    `CPC & SRA are permanently unlocked on your free account with ${freeRemaining}/${freeMax} free Model Tests available. Choose a preparation mode below.`
                  )
                : t(
                    'আপনার বার কাউন্সিল প্রস্তুতির জন্য নিচের MCQ, লিখিত অথবা ভাইভা মডিউল নির্বাচন করুন।',
                    'Choose MCQ, Written, or Viva below to continue your Bar Council preparation.'
                  )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => openSubscriptionModal()}
              className="px-5 py-3 min-h-[44px] rounded-xl bg-[#D4AF37] hover:bg-[#b89528] text-[#102A43] font-black text-xs sm:text-sm transition flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <Crown className="w-4 h-4 shrink-0" />
              <span>
                {hasPaidSubscription
                  ? t('প্ল্যান দেখুন', 'Manage Plan')
                  : t('প্রো আনলক করুন', 'Unlock Pro Plans')}
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* ONLY 3 Main Preparation Cards */}
      <section aria-label={t('প্রধান প্রস্তুতি মডিউল', 'Core Preparation Modes')} className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* 1. MCQ Model Test & Practice */}
        <div
          data-testid="portal-card-mcq"
          className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#102A43] dark:hover:border-[#D4AF37]/70 p-6 sm:p-7 flex flex-col justify-between gap-6 transition min-w-0"
        >
          <div className="space-y-4 min-w-0">
            <div className="flex items-center justify-between gap-3">
              <div className="w-12 h-12 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center shrink-0">
                <ClipboardCheck className="w-6 h-6" />
              </div>
              {isFreeStudent && (
                <span className="text-xs font-mono tabular-nums font-bold text-[#0D9488] dark:text-teal-400">
                  {t(`ফ্রি মক: ${freeRemaining}/${freeMax}`, `Free Mocks: ${freeRemaining}/${freeMax}`)}
                </span>
              )}
            </div>

            <div className="space-y-2 min-w-0">
              <h2 className="text-xl font-black text-[#102A43] dark:text-white tracking-tight">
                {t('MCQ Model Test & Practice', 'MCQ Model Test & Practice')}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {t(
                  '৬০ মিনিটের মডেল টেস্ট, বিষয়ভিত্তিক অনুশীলন, বিগত বছরের প্রশ্ন, প্রিয় প্রশ্ন এবং ফলাফল বিশ্লেষণ।',
                  '60-minute Model Tests, Subject-wise Practice, Previous Year Questions, Favourites, and Results.'
                )}
              </p>
            </div>

            <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300 pt-1">
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#0D9488] dark:text-teal-400 shrink-0" />
                <span>{t('Model Test (প্রথম ৩টি ফ্রি)', 'Model Test (First 3 Free)')}</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#0D9488] dark:text-teal-400 shrink-0" />
                <span>{t('Subject Practice (CPC ও SRA স্থায়ী ফ্রি)', 'Subject Practice (CPC & SRA Free)')}</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#0D9488] dark:text-teal-400 shrink-0" />
                <span>{t('Previous Year Questions, Favourites ও Results', 'PYQ, Favourites & Results')}</span>
              </li>
            </ul>
          </div>

          <button
            type="button"
            onClick={() => setActiveScreen('mcq_dashboard')}
            className="w-full py-3.5 px-5 min-h-[48px] rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] font-black text-sm flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <span>{t('MCQ ড্যাশবোর্ড খুলুন', 'Open MCQ Hub')}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* 2. Written */}
        <div
          data-testid="portal-card-written"
          className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#0D9488] p-6 sm:p-7 flex flex-col justify-between gap-6 transition min-w-0"
        >
          <div className="space-y-4 min-w-0">
            <div className="flex items-center justify-between gap-3">
              <div className="w-12 h-12 rounded-2xl bg-teal-50 dark:bg-teal-950/50 text-[#0D9488] dark:text-teal-400 flex items-center justify-center shrink-0">
                <PenTool className="w-6 h-6" />
              </div>
              <span className="text-xs font-bold text-[#0D9488] dark:text-teal-400">
                {t('৭টি বিষয়', '7 Subjects')}
              </span>
            </div>

            <div className="space-y-2 min-w-0">
              <h2 className="text-xl font-black text-[#102A43] dark:text-white tracking-tight">
                {t('Written', 'Written')}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {t(
                  '৭টি বিষয়ের স্টাডি ম্যাটেরিয়াল, ধারা, প্রশ্ন-উত্তর, ড্রাফটিং, প্রবলেম সল্যুশন ও উত্তরপত্র মূল্যায়ন।',
                  '7-subject Study Materials, Dhara, Q&A, Drafting, Problem Solution, and Answer Evaluation.'
                )}
              </p>
            </div>

            <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300 pt-1">
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#0D9488] dark:text-teal-400 shrink-0" />
                <span>{t('Study Materials (CPC ও SRA ফ্রি)', 'Study Materials (CPC & SRA Free)')}</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#0D9488] dark:text-teal-400 shrink-0" />
                <span>{t('ধারা, প্রশ্ন-উত্তর, Drafting ও Problem Solution', 'Dhara, Q&A, Drafting & Problem Solution')}</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#0D9488] dark:text-teal-400 shrink-0" />
                <span>{t('Written Answer Submission ও মূল্যায়ন', 'Written Submission & Feedback')}</span>
              </li>
            </ul>
          </div>

          <button
            type="button"
            onClick={() => setActiveScreen('written_dashboard')}
            className="w-full py-3.5 px-5 min-h-[48px] rounded-xl bg-[#0D9488] hover:bg-[#0b7e73] text-white font-black text-sm flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <span>{t('Written ড্যাশবোর্ড খুলুন', 'Open Written Hub')}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* 3. Viva */}
        <div
          data-testid="portal-card-viva"
          className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#D4AF37] p-6 sm:p-7 flex flex-col justify-between gap-6 transition min-w-0"
        >
          <div className="space-y-4 min-w-0">
            <div className="flex items-center justify-between gap-3">
              <div className="w-12 h-12 rounded-2xl bg-amber-50 dark:bg-amber-950/40 text-[#B38E22] dark:text-[#D4AF37] flex items-center justify-center shrink-0">
                <Award className="w-6 h-6" />
              </div>
              <span className="text-xs font-bold text-[#B38E22] dark:text-[#D4AF37]">
                {t('Read-Only', 'Read-Only')}
              </span>
            </div>

            <div className="space-y-2 min-w-0">
              <h2 className="text-xl font-black text-[#102A43] dark:text-white tracking-tight">
                {t('Viva', 'Viva')}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {t(
                  'বার কাউন্সিল মৌখিক পরীক্ষার জন্য ৭টি আইনের গুরুত্বপূর্ণ ভাইভা প্রশ্ন, আদর্শ উত্তর ও আইনি রেফারেন্স পড়ুন।',
                  'Browse curated Viva questions, model answers, and statutory references across all 7 Bar Council laws.'
                )}
              </p>
            </div>

            <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300 pt-1">
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#0D9488] dark:text-teal-400 shrink-0" />
                <span>{t('৭টি আইনের বিষয়ভিত্তিক ভাইভা প্রশ্ন', '7-Subject Viva Question Bank')}</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#0D9488] dark:text-teal-400 shrink-0" />
                <span>{t('আদর্শ উত্তর ও আইনি রেফারেন্স', 'Model Answers & Legal References')}</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#0D9488] dark:text-teal-400 shrink-0" />
                <span>{t('গুরুত্বপূর্ণ প্রশ্ন প্রিয় তালিকায় সংরক্ষণ', 'Save Favourite Viva Questions')}</span>
              </li>
            </ul>
          </div>

          <button
            type="button"
            onClick={() => setActiveScreen('viva_mode')}
            className="w-full py-3.5 px-5 min-h-[48px] rounded-xl bg-slate-900 dark:bg-[#D4AF37] hover:bg-[#102A43] dark:hover:bg-[#b89528] text-[#D4AF37] dark:text-[#102A43] font-black text-sm flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <span>{t('Viva পাঠক খুলুন', 'Open Viva Reader')}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </section>

      {/* Complete seven-subject syllabus board */}
      <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-7 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-[#0D9488] dark:text-teal-400">
              <BookOpen className="w-5 h-5" />
              <span className="text-[11px] font-black uppercase tracking-wider">{t('সম্পূর্ণ সিলেবাস বোর্ড', 'Complete Syllabus Board')}</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-black text-[#102A43] dark:text-white mt-1">
              {t('৭টি আইনের প্রস্তুতির অগ্রগতি', 'Progress Across All 7 Laws')}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {t('ধারা, প্রশ্ন-উত্তর, ড্রাফটিং ও প্রবলেম সল্যুশন—প্রতিটি ক্যাটাগরির অগ্রগতি এখানে দেখুন।', 'Track Dhara, Q&A, Drafting, and Problem Solution progress for every subject.')}
            </p>
          </div>
          <button type="button" onClick={() => setActiveScreen('syllabus_progress')} className="text-xs font-bold text-[#0D9488] hover:underline inline-flex items-center gap-1">
            {t('বিস্তারিত অগ্রগতি', 'View Full Progress')} <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {profileAggregate?.syllabusProgress && (
          <div className="space-y-2">
            <div className="flex justify-between text-xs font-bold text-slate-600 dark:text-slate-300">
              <span>{t('সামগ্রিক সিলেবাস সম্পন্ন', 'Overall Syllabus Completion')}</span>
              <span className="tabular-nums">{profileAggregate.syllabusProgress.completedItems}/{profileAggregate.syllabusProgress.totalItems} · {profileAggregate.syllabusProgress.overallPercentage}%</span>
            </div>
            <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div className="h-full rounded-full bg-[#0D9488] transition-all" style={{ width: `${profileAggregate.syllabusProgress.overallPercentage}%` }} />
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {subjects.map(subject => {
            const progress = profileAggregate?.syllabusProgress?.subjects?.find(item => item.subjectId === subject.id);
            const locked = progress?.locked ?? (packageAccess.accessLevel === 'free' && !(packageAccess.allowedSubjectIds || []).includes(subject.id));
            const percent = progress?.percentage ?? 0;
            return (
              <div key={subject.id} className={`rounded-2xl border p-4 space-y-3 ${locked ? 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-black text-[#102A43] dark:text-white">{language === 'bn' ? subject.nameBn : subject.nameEn}</p>
                    <p className="text-[10px] text-slate-500 font-mono">{subject.code}</p>
                  </div>
                  {locked ? <Lock className="w-4 h-4 text-slate-400 shrink-0" /> : <span className="text-xs font-black text-[#0D9488] tabular-nums">{percent}%</span>}
                </div>
                <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div className="h-full rounded-full bg-[#0D9488]" style={{ width: `${locked ? 0 : percent}%` }} />
                </div>
                <div className="flex justify-between text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>{locked ? t('পেইড প্যাকেজে আনলক হবে', 'Unlock with a paid plan') : `${progress?.completedItems ?? 0}/${progress?.totalItems ?? 0} ${t('সম্পন্ন', 'completed')}`}</span>
                  {!locked && <span>{progress?.remainingItems ?? 0} {t('বাকি', 'left')}</span>}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(progress?.categories || []).map(category => (
                    <div key={category.category} className="rounded-lg bg-slate-50 dark:bg-slate-800/70 px-2 py-1.5">
                      <p className="text-[9px] text-slate-500 truncate">{language === 'bn' ? category.labelBn : category.labelEn}</p>
                      <p className="text-[10px] font-bold text-slate-700 dark:text-slate-200 tabular-nums">{category.completedItems}/{category.totalItems}</p>
                    </div>
                  ))}
                  {(!progress?.categories || progress.categories.length === 0) && (
                    <p className="col-span-2 text-[10px] text-slate-400">{t('সিলেবাস কনটেন্ট প্রস্তুত হচ্ছে', 'Syllabus content is being prepared')}</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Real student leaderboard preview; no fabricated ranks */}
      <section className="rounded-3xl bg-[#102A43] text-white border border-[#243B53] p-5 sm:p-7 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-[#D4AF37]">
              <Trophy className="w-5 h-5" />
              <span className="text-[11px] font-black uppercase tracking-wider">{t('শিক্ষার্থী লিডারবোর্ড', 'Student Leaderboard')}</span>
            </div>
            <h2 className="text-xl font-black mt-1">{t('মেধার স্বীকৃতি', 'Merit & Achievement')}</h2>
          </div>
          <button type="button" onClick={() => setActiveScreen('leaderboard')} className="text-xs font-bold text-[#D4AF37] hover:underline inline-flex items-center gap-1">
            {t('সম্পূর্ণ তালিকা', 'Full Leaderboard')} <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
        {leaderboardLoading ? (
          <p className="text-xs text-slate-300">{t('লিডারবোর্ড লোড হচ্ছে...', 'Loading leaderboard...')}</p>
        ) : leaderboard.length > 0 ? (
          <div className="divide-y divide-white/10">
            {leaderboard.map((entry, index) => (
              <div key={`${entry.studentName}-${entry.examTitleEn}-${entry.completedAt}-${index}`} className="py-3 flex items-center gap-3">
                <span className="w-8 h-8 rounded-full bg-white/10 text-[#D4AF37] flex items-center justify-center text-xs font-black tabular-nums">{entry.rank || index + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold truncate">{entry.studentName}</p>
                  <p className="text-[10px] text-slate-300 truncate">{language === 'bn' ? entry.examTitleBn : entry.examTitleEn}</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-black text-[#D4AF37] tabular-nums">{entry.percentage.toFixed(1)}%</p>
                  <p className="text-[10px] text-slate-300 tabular-nums">{entry.score}/{entry.totalMarks}</p>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-white/10 bg-white/5 p-5 text-center">
            <Trophy className="w-7 h-7 mx-auto text-[#D4AF37] mb-2" />
            <p className="text-sm font-bold">{t('এখনো কোনো প্রকাশিত ফলাফল নেই', 'No published results yet')}</p>
            <p className="text-xs text-slate-300 mt-1">{t('শিক্ষার্থীরা মডেল টেস্ট সম্পন্ন করলে প্রকৃত ফলাফলের ভিত্তিতে লিডারবোর্ড তৈরি হবে।', 'The leaderboard will populate from real completed Model Test results.')}</p>
          </div>
        )}
      </section>
    </div>
  );
};
