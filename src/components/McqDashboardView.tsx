import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Compass,
  Crown,
  FileText,
  Flame,
  Heart,
  History,
  Layers,
  Lock,
  Play,
  Trophy
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiGetPyqPracticeHistory } from '../lib/api';
import {
  formatBarCouncilExamDateDhaka,
  formatModelTestScheduledDateDhaka,
  getBarCouncilExamCountdown,
  getModelTestLiveStatusDisplay
} from '../lib/dateTimeDhaka';
import {
  getDesignatedFixedModelTests,
  isDesignatedFixedModelTest,
  isGenuineActiveFullMock,
  isDemoFullMockExam
} from '../lib/fullMockSelection';
import type { PreviousYearPracticeAttempt } from '../types';
import { hasExamLaunchAccess } from '../utils/packageAccess';
import {
  calculateStudyStreak,
  computeExamStats,
  computePracticeStats
} from '../utils/studyAnalytics';
import { TopPerformersLeaderboard } from './TopPerformersLeaderboard';

export const McqDashboardView: React.FC = () => {
  const {
    language,
    t,
    exams,
    examResults,
    startExam,
    startSubjectPractice,
    setActiveScreen,
    viewResult,
    openSubscriptionModal,
    activeSubscription,
    complimentaryAccess,
    trialModelTestStatus,
    calculateDaysRemaining,
    examDateConfig,
    overallPracticeProgress,
    answeredQuestions,
    favouriteQuestionIds,
    hasCapability,
    isProSubscribed,
    packageAccess,
    subjects
  } = useApp();

  const [pyqAttempts, setPyqAttempts] = useState<PreviousYearPracticeAttempt[]>([]);
  const [countdownNowMs, setCountdownNowMs] = useState<number>(() => Date.now());

  const examResultsForAnalytics = useMemo(() => {
    const examById = new Map(exams.map(exam => [exam.id, exam]));
    return examResults.filter(result => {
      if (result.examType !== 'full_mock') return false;
      const exam = examById.get(result.examId);
      if (exam) return !exam.isDeleted && !isDemoFullMockExam(exam);
      const title = (result.examTitleBn + ' ' + result.examTitleEn).toLowerCase();
      return !(
        title.includes('ডেমো') ||
        title.includes('নিজেকে যাচাই') ||
        title.includes('যাচাই করুন') ||
        title.includes('verification') ||
        /\bdemo\b/.test(title)
      );
    });
  }, [examResults, exams]);

  const examStats = useMemo(() => computeExamStats(examResultsForAnalytics), [examResultsForAnalytics]);
  const practiceStats = useMemo(
    () =>
      computePracticeStats({
        answeredQuestions,
        overallPracticeProgress,
        pyqAttempts,
        favouritesCount: favouriteQuestionIds.size
      }),
    [answeredQuestions, overallPracticeProgress, pyqAttempts, favouriteQuestionIds]
  );
  const streakSummary = useMemo(
    () =>
      calculateStudyStreak({
        examResults: examResultsForAnalytics,
        answeredQuestions,
        pyqAttempts
      }),
    [examResultsForAnalytics, answeredQuestions, pyqAttempts]
  );

  const studyProgressPct = practiceStats.coveragePercent;

  const userTakenExamMap = useMemo(() => {
    const map = new Map<string, (typeof examResults)[0]>();
    examResultsForAnalytics.forEach(r => map.set(r.examId, r));
    return map;
  }, [examResultsForAnalytics]);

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
  const isFreeAccount = !hasPaidSubscription && !isComplimentaryActive && packageAccess.accessLevel === 'free';
  const canAccessPaidMocks = hasCapability('fullMock');

  const visibleMockExams = useMemo(() => {
    const designated = getDesignatedFixedModelTests(exams);
    const activeGeneralMocks = exams.filter(e => isGenuineActiveFullMock(e));
    const pool = designated.length > 0 ? designated : activeGeneralMocks;

    return pool.filter(e => {
      if (e.isDeleted) return false;
      if (e.type !== 'full_mock') return false;
      if (userTakenExamMap.has(e.id)) return true;
      if (canAccessPaidMocks) {
        return e.isActive === true;
      }
      if (isFreeAccount) {
        const selectedIds = trialModelTestStatus?.selectedExamIds || [];
        if (selectedIds.length > 0) {
          return e.isActive === true && selectedIds.includes(e.id);
        }
        return isGenuineActiveFullMock(e);
      }
      return false;
    });
  }, [exams, canAccessPaidMocks, isFreeAccount, trialModelTestStatus?.selectedExamIds, userTakenExamMap]);

  const examCountdown = useMemo(
    () => getBarCouncilExamCountdown(examDateConfig.targetExamDate, countdownNowMs),
    [examDateConfig.targetExamDate, countdownNowMs]
  );
  const formattedBarCouncilExamDate = useMemo(
    () => formatBarCouncilExamDateDhaka(examDateConfig.targetExamDate, language, true),
    [examDateConfig.targetExamDate, language]
  );

  useEffect(() => {
    if (!examCountdown.isUpcoming) return;
    const timer = window.setInterval(() => {
      setCountdownNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [examCountdown.isUpcoming]);

  const canPyqHistory = hasCapability('pyqPractice');
  useEffect(() => {
    if (!canPyqHistory) {
      setPyqAttempts([]);
      return;
    }
    let cancelled = false;
    apiGetPyqPracticeHistory('all')
      .then(res => {
        if (!cancelled && res.ok && res.data?.attempts) {
          setPyqAttempts(res.data.attempts);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [canPyqHistory]);

  const freeUsed = trialModelTestStatus?.attemptsUsed ?? 0;
  const freeMax = trialModelTestStatus?.maxAttempts ?? 3;
  const freeRemaining = trialModelTestStatus?.attemptsRemaining ?? Math.max(0, freeMax - freeUsed);

  const quickSubjects = useMemo(
    () => subjects.filter(s => s.id === 'sub_cpc' || s.id === 'sub_sra'),
    [subjects]
  );

  return (
    <div className="space-y-6 pb-16">
      {/* Header + Back */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => setActiveScreen('dashboard')}
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-[#102A43] dark:hover:text-[#D4AF37] transition mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('মূল ড্যাশবোর্ডে ফিরে যান', 'Back to Main Dashboard')}</span>
          </button>

          <p className="text-xs font-bold uppercase tracking-wider text-[#B38E22] dark:text-[#D4AF37]">
            {t('MCQ প্রস্তুতি হাব', 'MCQ Preparation Hub')}
          </p>
          <h1 className="text-2xl sm:text-3xl font-black text-[#102A43] dark:text-white tracking-tight mt-0.5">
            {t('MCQ Model Test & Practice', 'MCQ Model Test & Practice')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            {t(
              '৬০ মিনিটের পূর্ণাঙ্গ মডেল টেস্ট, বিষয়ভিত্তিক অনুশীলন, বিগত বছরের প্রশ্ন, প্রিয় প্রশ্ন ও ফলাফল।',
              '60-minute Model Tests, Subject-wise Practice, Previous Year Questions, Favourites, and Performance.'
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setActiveScreen('tests')}
          className="px-4 py-2.5 min-h-[44px] rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37]/60 text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer self-start sm:self-auto shrink-0"
        >
          <ClipboardCheck className="w-4 h-4 shrink-0" />
          <span>{t('সকল মডেল টেস্ট খুলুন', 'Open All Model Tests')}</span>
        </button>
      </div>

      {/* Free Student Quota Notice + Bar Council Exam Countdown */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {isFreeAccount && (
          <div className="xl:col-span-7 rounded-2xl border border-teal-200 dark:border-teal-800/70 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-4 min-w-0">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[#0D9488] dark:text-teal-400">
                <span>{t('ফ্রি অ্যাকাউন্ট সুবিধা', 'Free Student Access')}</span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span className="font-mono tabular-nums text-[#102A43] dark:text-[#D4AF37]">
                  {t(
                    `ফ্রি মডেল টেস্ট: ব্যবহৃত ${freeUsed}/${freeMax} · অবশিষ্ট ${freeRemaining}টি`,
                    `Free Model Tests: ${freeUsed}/${freeMax} used · ${freeRemaining} left`
                  )}
                </span>
              </div>
              <h2 className="text-base sm:text-lg font-black text-[#102A43] dark:text-white">
                {t(
                  'CPC ও SRA স্থায়ীভাবে ফ্রি এবং প্রথম ৩টি মডেল টেস্ট ফ্রি',
                  'Permanent Free CPC & SRA + First 3 Model Tests'
                )}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {freeRemaining > 0
                  ? t(
                      'যেকোনো সময় CPC ও SRA অনুশীলন করুন এবং আপনার অবশিষ্ট ফ্রি মডেল টেস্ট দিন। বাকি ৫টি আইন ও পরবর্তী মডেল টেস্টের জন্য পেইড সাবস্ক্রিপশন নিন।',
                      'Practice CPC & SRA anytime and launch your remaining free Model Tests. Upgrade for all 7 acts and unlimited Model Tests.'
                    )
                  : t(
                      'আপনার ৩টি ফ্রি মডেল টেস্ট সম্পন্ন হয়েছে। ৪র্থ ও পরবর্তী সকল মডেল টেস্ট এবং বাকি ৫টি আইন আনলক করতে পেইড সাবস্ক্রিপশন গ্রহণ করুন।',
                      'All 3 free Model Tests are used. Subscribe to unlock the 4th+ Model Tests and all 7 Bar Council acts.'
                    )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => openSubscriptionModal()}
                className="px-4 py-2 min-h-[40px] rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37]/60 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Crown className="w-3.5 h-3.5" />
                <span>{t('পেইড প্যাকেজ দেখুন', 'View Paid Plans')}</span>
              </button>
              {quickSubjects.map(sub => (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => startSubjectPractice(sub.id)}
                  className="px-3.5 py-2 min-h-[40px] rounded-xl bg-teal-50 dark:bg-teal-950/40 hover:bg-teal-100 dark:hover:bg-teal-950/70 text-[#0D9488] dark:text-teal-300 border border-teal-200 dark:border-teal-800 font-bold text-xs cursor-pointer"
                >
                  {language === 'bn' ? sub.code : sub.code} · {t('ফ্রি অনুশীলন', 'Free Practice')}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Bar Council Exam Date Card */}
        <div
          data-testid="bar-council-exam-date-banner"
          className={`${isFreeAccount ? 'xl:col-span-5' : 'xl:col-span-12'} rounded-2xl border p-5 flex flex-col justify-between gap-4 min-w-0 ${
            examCountdown.isAnnounced
              ? 'bg-amber-50/50 dark:bg-slate-900 border-[#D4AF37]/50'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
          }`}
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center shrink-0">
              <Calendar className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#102A43] dark:text-[#D4AF37]">
                {t('বার কাউন্সিল মূল পরীক্ষা', 'Bar Council Official Exam')} · {examDateConfig.timezone || 'Asia/Dhaka'}
              </p>
              {examCountdown.isAnnounced && formattedBarCouncilExamDate ? (
                <>
                  <h3 className="text-sm sm:text-base font-black text-[#102A43] dark:text-white mt-0.5 truncate">
                    {language === 'bn' ? examDateConfig.examTitleBn : examDateConfig.examTitleEn}
                  </h3>
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 mt-0.5">
                    {formattedBarCouncilExamDate}
                  </p>
                </>
              ) : (
                <>
                  <h3 className="text-sm sm:text-base font-bold text-[#102A43] dark:text-white mt-0.5">
                    {t('বার কাউন্সিল পরীক্ষার তারিখ এখনো ঘোষণা হয়নি', 'Bar Council Exam Date Not Announced Yet')}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {t('অফিসিয়াল তারিখ ঘোষিত হলেই এখানে কাউন্টডাউন যুক্ত হবে।', 'Countdown starts once announced.')}
                  </p>
                </>
              )}
            </div>
          </div>

          {examCountdown.isAnnounced && examCountdown.isUpcoming && (
            <div className="grid grid-cols-4 gap-2 text-center">
              {[
                { val: examCountdown.days, label: t('দিন', 'Days') },
                { val: String(examCountdown.hours).padStart(2, '0'), label: t('ঘণ্টা', 'Hrs') },
                { val: String(examCountdown.minutes).padStart(2, '0'), label: t('মিনিট', 'Min') },
                { val: String(examCountdown.seconds).padStart(2, '0'), label: t('সেকেন্ড', 'Sec') }
              ].map((cell, idx) => (
                <div key={idx} className="py-2 px-2 rounded-xl bg-[#102A43] text-white">
                  <span className="text-base sm:text-lg font-black font-mono tabular-nums text-[#D4AF37] block leading-none">
                    {cell.val}
                  </span>
                  <span className="text-[10px] text-slate-300 mt-1 block">{cell.label}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 5 Core MCQ Feature Modules */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {[
          {
            screen: 'tests' as const,
            icon: ClipboardCheck,
            bn: 'Model Test',
            en: 'Model Test',
            subBn: isFreeAccount ? `ফ্রি কোটা: ${freeRemaining}/${freeMax} বাকি` : '৬০ মিনিটের পূর্ণাঙ্গ পরীক্ষা',
            subEn: isFreeAccount ? `${freeRemaining}/${freeMax} free remaining` : '60-min timed mock exams'
          },
          {
            screen: 'subjects' as const,
            icon: Layers,
            bn: 'Subject-wise Practice',
            en: 'Subject-wise Practice',
            subBn: isFreeAccount ? 'CPC ও SRA ফ্রি · ৫টি পেইড' : '৭টি আইনে বিষয়ভিত্তিক অনুশীলন',
            subEn: isFreeAccount ? 'CPC & SRA free · 5 Paid' : 'All 7 core law acts'
          },
          {
            screen: 'previous_year_practice' as const,
            icon: BookOpen,
            bn: 'Previous Year Questions',
            en: 'Previous Year Questions',
            subBn: `${practiceStats.pyqAttemptsCount} সেট অনুশীলিত`,
            subEn: `${practiceStats.pyqAttemptsCount} sets practiced`
          },
          {
            screen: 'favourites' as const,
            icon: Heart,
            bn: 'Favourites',
            en: 'Favourites',
            subBn: `${favouriteQuestionIds.size}টি সংরক্ষিত প্রশ্ন`,
            subEn: `${favouriteQuestionIds.size} saved questions`
          },
          {
            screen: 'history' as const,
            icon: History,
            bn: 'Results & Performance',
            en: 'Results & Performance',
            subBn: `${examStats.totalExams}টি পরীক্ষা · গড় ${examStats.avgScoreMarks}`,
            subEn: `${examStats.totalExams} exams · Avg ${examStats.avgScoreMarks}`
          }
        ].map(tile => {
          const Icon = tile.icon;
          return (
            <button
              key={tile.screen}
              type="button"
              onClick={() => setActiveScreen(tile.screen)}
              className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#102A43] dark:hover:border-[#D4AF37]/70 transition flex flex-col justify-between gap-3 text-left cursor-pointer min-w-0"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#102A43] dark:text-[#D4AF37] flex items-center justify-center shrink-0">
                  <Icon className="w-5 h-5" />
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-black text-[#102A43] dark:text-white leading-snug">
                  {t(tile.bn, tile.en)}
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums truncate">
                  {t(tile.subBn, tile.subEn)}
                </p>
              </div>
            </button>
          );
        })}
      </section>

      {/* Active 60-Minute Model Tests List */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-[#102A43] dark:text-white tracking-tight">
              {t('উপলব্ধ ৬০ মিনিটের মডেল টেস্টসমূহ', 'Available 60-Minute Model Tests')}
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              {t(
                'বার কাউন্সিল পরীক্ষার অনুরূপ সময়, +১ / -০.২৫ নেগেটিভ মার্কিং ও ফলাফল পর্যালোচনা',
                'Official 60-minute duration with +1 / -0.25 negative marking and full scorecards'
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setActiveScreen('tests')}
            className="text-xs font-bold text-[#102A43] dark:text-[#D4AF37] hover:underline inline-flex items-center gap-1 cursor-pointer self-start sm:self-auto"
          >
            <span>{t('সকল মডেল টেস্ট দেখুন', 'All Model Tests')}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleMockExams.map(exam => {
            const takenResult = userTakenExamMap.get(exam.id);
            const isCompleted = Boolean(takenResult);
            const liveDisplay = getModelTestLiveStatusDisplay(exam, language);
            const launchCheck = hasExamLaunchAccess(packageAccess, exam, trialModelTestStatus);

            return (
              <div
                key={exam.id}
                className={`p-5 rounded-2xl border transition flex flex-col justify-between ${
                  isCompleted
                    ? 'bg-emerald-50/20 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800'
                    : liveDisplay.isLive
                      ? 'bg-white dark:bg-slate-900 border-[#D4AF37]/70'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                }`}
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-2 font-bold">
                      <span className="uppercase tracking-wider text-slate-600 dark:text-slate-300">
                        {t('পূর্ণাঙ্গ মডেল টেস্ট', 'Full Model Test')}
                      </span>

                      {isCompleted ? (
                        <>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>{t('সম্পন্ন', 'Completed')}</span>
                          </span>
                        </>
                      ) : liveDisplay.isLive ? (
                        <>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                            {liveDisplay.statusText}
                          </span>
                        </>
                      ) : null}
                    </div>

                    <span className="text-xs font-mono tabular-nums font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-[#D4AF37]" />
                      <span>{exam.durationMinutes} {t('মিনিট', 'mins')}</span>
                    </span>
                  </div>

                  <h3 className="font-bold text-slate-900 dark:text-white text-base mb-1">
                    {language === 'bn' ? exam.titleBn : exam.titleEn}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mb-3 line-clamp-2">
                    {language === 'bn' ? exam.descriptionBn : exam.descriptionEn}
                  </p>

                  {isCompleted && takenResult && (
                    <div className="p-3 rounded-xl bg-white dark:bg-slate-950/60 border border-emerald-200 dark:border-emerald-800/70 mb-3 text-xs flex items-center justify-between">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block text-[11px]">
                          {t('আপনার স্কোর:', 'Your Score:')}
                        </span>
                        <strong className="text-emerald-800 dark:text-emerald-400 font-mono tabular-nums text-sm">
                          {takenResult.finalScore} / {takenResult.totalQuestions} ({takenResult.percentage}%)
                        </strong>
                      </div>
                      <div className="text-right">
                        <span className="text-slate-400 block text-[10px]">
                          {formatModelTestScheduledDateDhaka(takenResult.submittedAt, language) || ''}
                        </span>
                        <span
                          className={`font-bold text-[11px] ${
                            takenResult.passed
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {takenResult.passed ? t('উত্তীর্ণ (PASSED)', 'PASSED') : t('পুনর্বিবেচনা (REVIEW)', 'REVIEW')}
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    <span>-{exam.negativeMarkRatio} {t('নেগেটিভ', 'Negative')}</span>
                  </div>

                  {isCompleted && takenResult ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => viewResult(takenResult.id)}
                        className="px-4 py-2 min-h-[40px] rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37]/40 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>{t('ফলাফল দেখুন', 'View Result')}</span>
                      </button>

                      {isDesignatedFixedModelTest(exam) && (
                        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                          <Lock className="w-3 h-3" />
                          <span>{t('১ বার অংশগ্রহণ সম্পন্ন', '1 Attempt Used')}</span>
                        </span>
                      )}
                    </div>
                  ) : launchCheck.allowed ? (
                    <button
                      type="button"
                      onClick={() => startExam(exam.id)}
                      className="px-4 py-2 min-h-[40px] rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>{t('পরীক্ষা দিন', 'Start Exam')}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openSubscriptionModal()}
                      className="px-4 py-2 min-h-[40px] rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-700 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>{t('আনলক করতে আপগ্রেড করুন', 'Upgrade to Unlock')}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Results, Practice Analytics & Study Streak */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Study Streak */}
        <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  streakSummary.currentStreakDays > 0
                    ? 'bg-amber-100 dark:bg-amber-950/50 text-amber-600 dark:text-[#D4AF37]'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-400'
                }`}
              >
                <Flame className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {t('অধ্যয়ন ধারা (ঢাকা সময়)', 'Study Streak (Asia/Dhaka)')}
                </p>
                <p className="text-2xl font-black text-[#102A43] dark:text-white tabular-nums mt-0.5">
                  {streakSummary.currentStreakDays}{' '}
                  {t('দিন', streakSummary.currentStreakDays === 1 ? 'Day' : 'Days')}
                </p>
              </div>
            </div>
            <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
              {streakSummary.activeToday ? t('আজ সক্রিয়', 'Active Today') : t('আজ অনুশীলন করুন', 'Study Today')}
            </span>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>{t('গত ৭ দিন', 'Last 7 Days')}</span>
              <span className="font-mono tabular-nums font-bold text-[#102A43] dark:text-[#D4AF37]">
                {t('সর্বোচ্চ:', 'Best:')} {streakSummary.longestStreakDays} · {t('মোট:', 'Total:')}{' '}
                {streakSummary.totalActiveDays}
              </span>
            </div>
            <div className="grid grid-cols-7 gap-1.5">
              {streakSummary.last7Days.map(day => (
                <div
                  key={day.dateKey}
                  title={day.dateKey}
                  className={`h-7 rounded-lg flex items-center justify-center text-[10px] font-mono tabular-nums border ${
                    day.active
                      ? 'bg-[#102A43] dark:bg-[#D4AF37] text-[#D4AF37] dark:text-[#102A43] border-[#102A43] dark:border-[#D4AF37] font-bold'
                      : 'bg-slate-50 dark:bg-slate-800/60 text-slate-400 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {day.dateKey.slice(8)}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Exam Statistics */}
        <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#102A43] dark:text-[#D4AF37] flex items-center justify-center shrink-0">
                <FileText className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {t('পরীক্ষা পরিসংখ্যান', 'Exam Statistics')}
                </p>
                <p className="text-2xl font-black text-[#102A43] dark:text-white tabular-nums mt-0.5">
                  {examStats.totalExams} {t('টি পরীক্ষা', examStats.totalExams === 1 ? 'Exam' : 'Exams')}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveScreen('history')}
              className="text-xs font-bold text-[#102A43] dark:text-[#D4AF37] hover:underline cursor-pointer shrink-0"
            >
              {t('ইতিহাস', 'History')}
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 dark:border-slate-800 text-center tabular-nums">
            <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60">
              <span className="text-[10px] text-slate-500 dark:text-slate-400 block">{t('গড় স্কোর', 'Avg Score')}</span>
              <strong className="text-sm font-black text-emerald-700 dark:text-emerald-400 font-mono">
                {examStats.avgScoreMarks}
              </strong>
            </div>
            <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60">
              <span className="text-[10px] text-slate-500 dark:text-slate-400 block">{t('সঠিকতা', 'Accuracy')}</span>
              <strong className="text-sm font-black text-[#102A43] dark:text-white font-mono">
                {examStats.mcqAccuracyPercent}%
              </strong>
            </div>
            <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60">
              <span className="text-[10px] text-slate-500 dark:text-slate-400 block">{t('পাসের হার', 'Pass Rate')}</span>
              <strong className="text-sm font-black text-[#102A43] dark:text-[#D4AF37] font-mono">
                {examStats.passRatePercent}%
              </strong>
            </div>
          </div>
        </div>

        {/* Practice Statistics */}
        <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/40 text-[#0D9488] dark:text-teal-400 flex items-center justify-center shrink-0">
                <Compass className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {t('অনুশীলন ও PYQ', 'Practice & PYQ')}
                </p>
                <p className="text-2xl font-black text-[#102A43] dark:text-white tabular-nums mt-0.5">
                  {practiceStats.uniqueQuestionsPracticed}{' '}
                  <span className="text-xs font-semibold text-slate-400">
                    {practiceStats.totalPublishedPool > 0
                      ? `/ ${practiceStats.totalPublishedPool} (${studyProgressPct}%)`
                      : t('টি প্রশ্ন', 'Q')}
                  </span>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveScreen('subjects')}
              className="text-xs font-bold text-[#0D9488] dark:text-teal-400 hover:underline cursor-pointer shrink-0"
            >
              {t('অনুশীলন', 'Practice')}
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 dark:border-slate-800 text-center tabular-nums">
            <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60">
              <span className="text-[10px] text-slate-500 dark:text-slate-400 block">{t('সঠিকতা', 'Accuracy')}</span>
              <strong className="text-sm font-black text-emerald-700 dark:text-emerald-400 font-mono">
                {practiceStats.practiceAccuracyPercent}%
              </strong>
            </div>
            <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60">
              <span className="text-[10px] text-slate-500 dark:text-slate-400 block">{t('PYQ সেট', 'PYQ Sets')}</span>
              <strong className="text-sm font-black text-[#102A43] dark:text-white font-mono">
                {practiceStats.pyqAttemptsCount}
              </strong>
            </div>
            <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60">
              <span className="text-[10px] text-slate-500 dark:text-slate-400 block inline-flex items-center justify-center gap-0.5">
                <Heart className="w-2.5 h-2.5 text-rose-500" />
                {t('প্রিয়', 'Saved')}
              </span>
              <strong className="text-sm font-black text-rose-600 dark:text-rose-400 font-mono">
                {practiceStats.favouritesCount}
              </strong>
            </div>
          </div>
        </div>
      </section>

      {/* Top Merit Standings */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base sm:text-lg font-black text-[#102A43] dark:text-white flex items-center gap-2">
            <Trophy className="w-5 h-5 text-[#D4AF37]" />
            <span>{t('শীর্ষ মেধা তালিকা (Top 5)', 'Top Merit Standings')}</span>
          </h2>
          <button
            type="button"
            onClick={() => setActiveScreen('leaderboard')}
            className="text-xs font-bold text-[#102A43] dark:text-[#D4AF37] hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <span>{t('সম্পূর্ণ মেধা তালিকা', 'Full Leaderboard')}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <TopPerformersLeaderboard limitEntries={5} />
      </section>
    </div>
  );
};
