import React, { useMemo, useState, useEffect } from 'react';
import { useApp, useBackDismissibleModal } from '../context/AppContext';
import { TopPerformersLeaderboard } from './TopPerformersLeaderboard';
import { WhatsAppSupportButton } from './WhatsAppSupportButton';
import { StudentNoticesSection } from './StudentNoticesSection';
import {
  formatBarCouncilExamDateDhaka,
  formatFreeTrialRemainingDhaka,
  formatModelTestScheduledDateDhaka,
  getBarCouncilExamCountdown,
  getModelTestLiveStatusDisplay
} from '../lib/dateTimeDhaka';
import {
  getDesignatedFixedModelTests,
  isDesignatedFixedModelTest
} from '../lib/fullMockSelection';
import { hasExamLaunchAccess } from '../utils/packageAccess';
import { apiGetPyqPracticeHistory } from '../lib/api';
import type { PreviousYearPracticeAttempt } from '../types';
import {
  calculateStudyStreak,
  computeExamStats,
  computePracticeStats
} from '../utils/studyAnalytics';
import {
  Play,
  Clock,
  Flame,
  Lock,
  ArrowRight,
  FileText,
  Scale,
  BookOpen,
  Compass,
  CheckCircle2,
  Crown,
  Calendar,
  Smartphone,
  RefreshCw,
  Receipt,
  Heart,
  PenTool,
  Library,
  TrendingUp,
  Trophy,
  Award
} from 'lucide-react';
import { StudentPaymentHistoryModal } from './StudentPaymentHistoryModal';

export const Dashboard: React.FC = () => {
  const {
    language,
    t,
    currentUser,
    profileAggregate,
    exams,
    examResults,
    startExam,
    setActiveScreen,
    viewResult,
    openSubscriptionModal,
    activeSubscription,
    complimentaryAccess,
    freeTrial,
    trialModelTestStatus,
    syllabusProgress,
    calculateDaysRemaining,
    examDateConfig,
    isSessionRevoked,
    sessionRevokedReason,
    recoverSession,
    overallPracticeProgress,
    answeredQuestions,
    favouriteQuestionIds,
    hasCapability,
    isProSubscribed,
    packageAccess
  } = useApp();

  const [pyqAttempts, setPyqAttempts] = useState<PreviousYearPracticeAttempt[]>([]);
  const [showPaymentHistoryModal, setShowPaymentHistoryModal] = React.useState<boolean>(false);
  useBackDismissibleModal('dashboard_payment_history', showPaymentHistoryModal, () =>
    setShowPaymentHistoryModal(false)
  );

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

  // Separated Exam vs Practice statistics + Study Streak (Asia/Dhaka)
  const examStats = useMemo(() => computeExamStats(examResults), [examResults]);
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
        examResults,
        answeredQuestions,
        pyqAttempts
      }),
    [examResults, answeredQuestions, pyqAttempts]
  );

  const studyProgressPct = practiceStats.coveragePercent;

  // User submission records map (examId -> ExamResult)
  const userTakenExamMap = useMemo(() => {
    const map = new Map<string, typeof examResults[0]>();
    examResults.forEach(r => map.set(r.examId, r));
    return map;
  }, [examResults]);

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
  const isTrialActive =
    !hasPaidSubscription && !isComplimentaryActive && Boolean(packageAccess.isTrialAccess && freeTrial?.expiresAt);
  const isTrialExpired =
    !hasPaidSubscription && !isComplimentaryActive && !isTrialActive && freeTrial?.status === 'expired';
  const canAccessPaidMocks = hasCapability('fullMock');

  // Designated fixed Model Tests
  const visibleMockExams = useMemo(() => {
    return getDesignatedFixedModelTests(exams).filter(e => {
      if (e.isDeleted) return false;
      if (e.type !== 'full_mock') return false;
      if (userTakenExamMap.has(e.id)) return true;
      if (canAccessPaidMocks) {
        return e.isActive === true;
      }
      return false;
    });
  }, [exams, canAccessPaidMocks, userTakenExamMap]);

  // Admin-selected Trial Model Tests for 72h Free Trial students
  const trialSelectedMockExams = useMemo(() => {
    if (!isTrialActive || !trialModelTestStatus?.selectedExamIds?.length) return [];
    const selectedSet = new Set(trialModelTestStatus.selectedExamIds);
    return exams.filter(
      e =>
        !e.isDeleted &&
        e.type === 'full_mock' &&
        e.isActive === true &&
        e.published !== false &&
        selectedSet.has(e.id)
    );
  }, [exams, isTrialActive, trialModelTestStatus?.selectedExamIds]);

  const [countdownNowMs, setCountdownNowMs] = useState<number>(() => Date.now());
  const examCountdown = useMemo(
    () => getBarCouncilExamCountdown(examDateConfig.targetExamDate, countdownNowMs),
    [examDateConfig.targetExamDate, countdownNowMs]
  );
  const formattedBarCouncilExamDate = useMemo(
    () => formatBarCouncilExamDateDhaka(examDateConfig.targetExamDate, language, true),
    [examDateConfig.targetExamDate, language]
  );

  useEffect(() => {
    if (!examCountdown.isUpcoming && !isTrialActive) return;
    const timer = window.setInterval(() => {
      setCountdownNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [examCountdown.isUpcoming, isTrialActive]);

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

  const trialRemainingText = useMemo(
    () =>
      isTrialActive && freeTrial?.expiresAt
        ? formatFreeTrialRemainingDhaka(freeTrial.expiresAt, countdownNowMs, language)
        : '',
    [countdownNowMs, freeTrial?.expiresAt, isTrialActive, language]
  );

  const handleContinueLearning = () => {
    const rec = syllabusProgress?.nextRecommendedItem;
    if (!rec) {
      setActiveScreen('subjects');
      return;
    }
    if (rec.entityType === 'drafting_item') {
      setActiveScreen('drafting');
    } else if (rec.entityType === 'problem_solution') {
      setActiveScreen('problem_solution');
    } else if (rec.entityType === 'written_question') {
      setActiveScreen('written_mode');
    } else {
      setActiveScreen('study_materials');
    }
  };

  return (
    <div className="space-y-6 pb-16">
      {/* Session Revocation Alert */}
      {isSessionRevoked && (
        <div className="p-4 sm:p-5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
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

      {/* Institutional Welcome Hero + Continue Learning CTA */}
      <div className="relative overflow-hidden rounded-3xl bg-[#102A43] text-white shadow-lg border border-[#243B53] p-6 sm:p-7">
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <span className="font-bold uppercase tracking-wider text-[#D4AF37]">
                {t('সনদ প্রেপ বিডি স্টুডেন্ট পোর্টাল', 'Sanad Prep BD Student Portal')}
              </span>
              {studentIdBadge && (
                <>
                  <span aria-hidden="true" className="text-slate-500">·</span>
                  <span className="font-mono tabular-nums font-bold text-slate-200">
                    {studentIdBadge}
                  </span>
                </>
              )}
            </div>

            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
              {language === 'bn' ? `স্বাগতম, ${studentFirstName}!` : `Welcome back, ${studentFirstName}!`}
            </h1>

            <p className="text-slate-300 text-xs sm:text-sm leading-relaxed">
              {syllabusProgress?.nextRecommendedItem
                ? t(
                    `পরবর্তী পাঠ্য বিষয়: ${syllabusProgress.nextRecommendedItem.titleBn}`,
                    `Next up in syllabus: ${syllabusProgress.nextRecommendedItem.titleEn}`
                  )
                : t(
                    '৭টি মূল আইন, ৬০ মিনিটের লাইভ মডেল টেস্ট ও বাস্তব সিলেবাস প্রোগ্রেসের মাধ্যমে বার কাউন্সিল প্রস্তুতি এগিয়ে নিন।',
                    'Advance your Bar Council preparation across 7 core acts, 60-minute timed mock exams, and real syllabus progress tracking.'
                  )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleContinueLearning}
              className="px-5 py-3 min-h-[44px] rounded-xl bg-[#D4AF37] hover:bg-[#b89528] text-[#102A43] font-black text-xs sm:text-sm transition flex items-center gap-2 cursor-pointer whitespace-nowrap shadow-xs"
            >
              <Play className="w-4 h-4 fill-current shrink-0" />
              <span>{t('পড়াশোনা চালিয়ে যান', 'Continue Learning')}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveScreen('tests')}
              className="px-4 py-3 min-h-[44px] rounded-xl bg-[#243B53] hover:bg-[#1A365D] text-white font-bold border border-slate-600 text-xs sm:text-sm transition flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <BookOpen className="w-4 h-4 text-[#D4AF37] shrink-0" />
              <span>{t('মডেল টেস্টসমূহ', 'Model Tests')}</span>
            </button>

            <WhatsAppSupportButton className="px-4 py-3 min-h-[44px]" />
          </div>
        </div>
      </div>

      {/* Row 1: Access Status & Official Bar Council Exam Countdown */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Access Status Card */}
        <div
          data-testid="student-access-status-card"
          className={`xl:col-span-7 rounded-2xl border p-5 shadow-xs flex flex-col justify-between gap-4 min-w-0 ${
            hasPaidSubscription
              ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
              : isComplimentaryActive
                ? 'bg-teal-50/40 dark:bg-teal-950/20 border-teal-500/50 dark:border-teal-700'
                : isTrialActive
                  ? 'bg-emerald-50/40 dark:bg-emerald-950/20 border-emerald-400 dark:border-emerald-700'
                  : currentUser.subscriptionStatus === 'expired' || isTrialExpired
                    ? 'bg-amber-50/50 dark:bg-amber-950/20 border-amber-300 dark:border-amber-800'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
          }`}
        >
          <div className="flex items-start gap-3.5">
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                hasPaidSubscription
                  ? 'bg-[#102A43] text-[#D4AF37]'
                  : isComplimentaryActive
                    ? 'bg-[#0D9488] text-white'
                    : isTrialActive
                      ? 'bg-emerald-700 text-white'
                      : currentUser.subscriptionStatus === 'expired' || isTrialExpired
                        ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
              }`}
            >
              <Crown className="w-5 h-5" />
            </div>

            <div className="space-y-1 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                <span
                  className={
                    hasPaidSubscription
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : isComplimentaryActive
                        ? 'text-[#0D9488] dark:text-teal-300'
                        : isTrialActive
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : currentUser.subscriptionStatus === 'expired' || isTrialExpired
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-slate-600 dark:text-slate-400'
                  }
                >
                  {hasPaidSubscription
                    ? t('সক্রিয় সাবস্ক্রিপশন (Pro Active)', 'Pro Pass Active')
                    : isComplimentaryActive
                      ? t('কমপ্লিমেন্টারি এক্সেস সক্রিয় (Admin Granted)', 'Complimentary Access')
                      : isTrialActive
                        ? t('৭২ ঘণ্টার ফ্রি ট্রায়াল সক্রিয়', '72-Hour Free Trial Active')
                        : isTrialExpired
                          ? t('৭২ ঘণ্টার ফ্রি ট্রায়াল শেষ', '72-Hour Free Trial Expired')
                          : currentUser.subscriptionStatus === 'expired'
                            ? t('সাবস্ক্রিপশনের মেয়াদ উত্তীর্ণ', 'Pass Expired')
                            : t('ফ্রি একাউন্ট', 'Free Tier')}
                </span>

                {hasPaidSubscription && (
                  <>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="text-amber-800 dark:text-amber-300 font-mono tabular-nums inline-flex items-center gap-1">
                      <Clock className="w-3 h-3 text-[#D4AF37]" />
                      <span>{daysRemaining} {t('দিন বাকি', 'days left')}</span>
                    </span>
                  </>
                )}

                {isComplimentaryActive && (
                  <>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="text-teal-800 dark:text-teal-300 font-mono tabular-nums inline-flex items-center gap-1">
                      <Clock className="w-3 h-3 text-[#0D9488]" />
                      <span>{compDaysRemaining} {t('দিন বাকি', 'days left')}</span>
                    </span>
                  </>
                )}

                {isTrialActive && trialRemainingText && (
                  <>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span
                      data-testid="free-trial-remaining-badge"
                      className="text-emerald-800 dark:text-emerald-300 font-mono tabular-nums inline-flex items-center gap-1"
                    >
                      <Clock className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                      <span>{trialRemainingText}</span>
                    </span>
                  </>
                )}

                {isTrialActive && trialModelTestStatus && (
                  <>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="text-[#102A43] dark:text-[#D4AF37] font-mono tabular-nums">
                      {t('ট্রায়াল মডেল টেস্ট:', 'Trial Model Tests:')}{' '}
                      {trialModelTestStatus.attemptsUsed}/{trialModelTestStatus.maxAttempts}
                    </span>
                  </>
                )}
              </div>

              <h2 className="text-base sm:text-lg font-black text-[#102A43] dark:text-white truncate">
                {hasPaidSubscription
                  ? activeSubscription
                    ? language === 'bn'
                      ? activeSubscription.packageNameBn
                      : activeSubscription.packageNameEn
                    : currentUser.activePackageNameBn || t('যাচাইকৃত প্রো অ্যাক্সেস', 'Verified Pro Access')
                  : isComplimentaryActive && complimentaryAccess
                    ? language === 'bn'
                      ? complimentaryAccess.packageNameBn
                      : complimentaryAccess.packageNameEn
                    : isTrialActive
                      ? t('৭২ ঘণ্টার সর্বজনীন ফ্রি ট্রায়াল', 'Universal 72-Hour Free Trial')
                      : t('সাবস্ক্রিপশন পাস বেছে নিন', 'Upgrade to Unlock All Features')}
              </h2>

              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {hasPaidSubscription && activeSubscription
                  ? `${t('মেয়াদ শেষ:', 'Expires:')} ${formatModelTestScheduledDateDhaka(activeSubscription.expiresAt, language) || '-'}`
                  : isComplimentaryActive && complimentaryAccess
                    ? `${t('মেয়াদ শেষ:', 'Expires:')} ${formatModelTestScheduledDateDhaka(complimentaryAccess.expiresAt, language) || '-'}`
                    : isTrialActive
                      ? t(
                          'ট্রায়াল সময়ে CPC ও SRA সম্পূর্ণ আনলক এবং অ্যাডমিন নির্বাচিত সর্বোচ্চ ৩টি মডেল টেস্টে অংশ নেওয়া যাবে।',
                          'CPC & SRA subjects are unlocked plus up to 3 attempts on Admin-designated Trial Model Tests.'
                        )
                      : t(
                          'সকল ৭টি আইন, পূর্ণাঙ্গ মডেল টেস্ট ও প্রশ্নব্যাংক আনলক করতে সাবস্ক্রিপশন চালু করুন।',
                          'Activate a subscription pass for full access to all 7 acts, Model Tests, and Question Bank.'
                        )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowPaymentHistoryModal(true)}
              className="px-3.5 py-2 min-h-[40px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#102A43] dark:text-slate-100 font-bold text-xs transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Receipt className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>{t('পেমেন্ট ইতিহাস', 'Payment History')}</span>
            </button>
            <button
              type="button"
              onClick={() => openSubscriptionModal()}
              className="px-4 py-2 min-h-[40px] rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37]/60 font-bold text-xs transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Crown className="w-3.5 h-3.5" />
              <span>
                {hasPaidSubscription
                  ? t('প্ল্যান পরিবর্তন / বৃদ্ধি', 'Extend Plan')
                  : t('প্যাকেজ দেখুন / কিনুন', 'View Passes / Buy')}
              </span>
            </button>
          </div>
        </div>

        {/* Bar Council Exam Countdown Card */}
        <div
          data-testid="bar-council-exam-date-banner"
          className={`xl:col-span-5 rounded-2xl border p-5 shadow-xs flex flex-col justify-between gap-4 min-w-0 ${
            examCountdown.isAnnounced
              ? 'bg-gradient-to-br from-amber-50/80 via-white to-amber-50/40 dark:from-slate-900 dark:via-slate-900 dark:to-amber-950/20 border-[#D4AF37]/50'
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

      {/* Row 2: Real Syllabus Completion Summary Card */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/40 text-[#0D9488] dark:text-teal-400 flex items-center justify-center shrink-0">
              <TrendingUp className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black text-[#102A43] dark:text-white">
                {t('বাস্তব সিলেবাস সম্পূর্ণতার অগ্রগতি', 'Real Syllabus Completion Progress')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t(
                  '৭টি আইনের ৪টি ক্যাটাগরি (ধারা, প্রশ্ন-উত্তর, ড্রাফটিং, প্রবলেম সল্যুশন) ভিত্তিক সম্পন্নকৃত পাঠ',
                  'Tracked across 7 acts and 4 categories via explicit completion toggles'
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setActiveScreen('syllabus_progress')}
            className="px-4 py-2 min-h-[40px] rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap self-start sm:self-auto"
          >
            <span>{t('বিস্তারিত সিলেবাস ড্যাশবোর্ড', 'View Full Syllabus Progress')}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold tabular-nums">
            <span className="text-[#102A43] dark:text-white">
              {t('সামগ্রিক অগ্রগতি:', 'Overall Completion:')}{' '}
              <span className="text-[#0D9488] dark:text-teal-400 text-sm font-black">
                {syllabusProgress?.overallPercentage ?? 0}%
              </span>
            </span>
            <span className="text-slate-500 dark:text-slate-400">
              {syllabusProgress?.completedItems ?? 0} / {syllabusProgress?.totalItems ?? 0}{' '}
              {t('টি পাঠ সম্পন্ন', 'topics completed')} · {syllabusProgress?.remainingItems ?? 0}{' '}
              {t('টি বাকি', 'remaining')}
            </span>
          </div>
          <div className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-[#0D9488] dark:bg-teal-400 transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(0, syllabusProgress?.overallPercentage ?? 0))}%` }}
            />
          </div>
        </div>

        {syllabusProgress && syllabusProgress.subjects.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
            {syllabusProgress.subjects.map(sub => (
              <button
                key={sub.subjectId}
                type="button"
                onClick={() => setActiveScreen('syllabus_progress')}
                className={`text-left p-3 rounded-xl border transition cursor-pointer ${
                  sub.locked
                    ? 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 opacity-85'
                    : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 hover:border-[#0D9488]'
                }`}
              >
                <div className="flex items-center justify-between gap-1 text-xs font-bold">
                  <span className="text-[#102A43] dark:text-white truncate">
                    {language === 'bn' ? sub.nameBn : sub.nameEn}
                  </span>
                  {sub.locked ? (
                    <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  ) : (
                    <span className="font-mono tabular-nums text-[#0D9488] dark:text-teal-400 shrink-0">
                      {sub.percentage}%
                    </span>
                  )}
                </div>
                <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 mt-2 overflow-hidden">
                  <div
                    className={`h-full ${sub.locked ? 'bg-slate-400' : 'bg-[#0D9488]'}`}
                    style={{ width: `${sub.percentage}%` }}
                  />
                </div>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1.5 tabular-nums">
                  {sub.completedItems}/{sub.totalItems} {t('সম্পন্ন', 'done')}
                </p>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Row 3: Quick Study Module Links (5 concise tiles) */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {[
          {
            screen: 'study_materials' as const,
            icon: Library,
            bn: 'স্টাডি ম্যাটেরিয়াল',
            en: 'Study Materials'
          },
          {
            screen: 'written_mode' as const,
            icon: FileText,
            bn: 'লিখিত অনুশীলন',
            en: 'Written Mode'
          },
          {
            screen: 'viva_mode' as const,
            icon: Award,
            bn: 'ভাইভা প্রশ্নোত্তর',
            en: 'Viva Reader'
          },
          {
            screen: 'drafting' as const,
            icon: PenTool,
            bn: 'ড্রাফটিং গাইড',
            en: 'Drafting'
          },
          {
            screen: 'problem_solution' as const,
            icon: Scale,
            bn: 'প্রবলেম সল্যুশন',
            en: 'Problem Solutions'
          }
        ].map(tile => {
          const Icon = tile.icon;
          return (
            <button
              key={tile.screen}
              type="button"
              onClick={() => setActiveScreen(tile.screen)}
              className="p-3.5 min-h-[60px] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#102A43] dark:hover:border-[#D4AF37]/60 shadow-xs transition flex items-center gap-2.5 text-left cursor-pointer"
            >
              <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#102A43] dark:text-[#D4AF37] flex items-center justify-center shrink-0">
                <Icon className="w-4 h-4" />
              </div>
              <span className="text-xs font-extrabold text-[#102A43] dark:text-white leading-tight">
                {t(tile.bn, tile.en)}
              </span>
            </button>
          );
        })}
      </section>

      {/* Row 4: Study Streak & Separated Exam vs Practice Analytics */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Daily Study Streak */}
        <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between gap-4 min-w-0">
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
                  {streakSummary.currentStreakDays} {t('দিন', streakSummary.currentStreakDays === 1 ? 'Day' : 'Days')}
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
        <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between gap-4 min-w-0">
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
        <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between gap-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/40 text-[#0D9488] dark:text-teal-400 flex items-center justify-center shrink-0">
                <Compass className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {t('অনুশীলন পরিসংখ্যান', 'Practice & PYQ')}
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

      {/* Row 5: 72-Hour Trial Selected Model Tests (when Trial active) */}
      {isTrialActive && trialSelectedMockExams.length > 0 && (
        <section className="space-y-3 bg-emerald-50/40 dark:bg-emerald-950/15 border border-emerald-300 dark:border-emerald-800 rounded-2xl p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base sm:text-lg font-black text-[#102A43] dark:text-white">
                {t('৭২ ঘণ্টার ফ্রি ট্রায়াল মডেল টেস্ট', '72-Hour Free Trial Model Tests')}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {t(
                  'অ্যাডমিন নির্ধারিত ট্রায়াল মডেল টেস্টসমূহ — ট্রায়াল পর্বে সর্বোচ্চ ৩টি পূর্ণাঙ্গ মডেল টেস্টে অংশ নেওয়া যাবে।',
                  'Admin-designated trial mock tests — up to 3 total mock test attempts allowed during your 72h trial.'
                )}
              </p>
            </div>
            {trialModelTestStatus && (
              <span className="text-xs font-mono tabular-nums font-black text-emerald-800 dark:text-emerald-300">
                {t('ব্যবহৃত:', 'Used:')} {trialModelTestStatus.attemptsUsed}/{trialModelTestStatus.maxAttempts}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {trialSelectedMockExams.map(exam => {
              const takenResult = userTakenExamMap.get(exam.id);
              const launchAllowed = hasExamLaunchAccess(
                packageAccess,
                exam,
                trialModelTestStatus
              ).allowed;
              return (
                <div
                  key={exam.id}
                  className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800/70 flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center justify-between text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                      <span>{t('ট্রায়াল আনলকড', 'Trial Unlocked')}</span>
                      <span className="font-mono tabular-nums">
                        {exam.durationMinutes} {t('মি.', 'm')}
                      </span>
                    </div>
                    <h3 className="font-bold text-sm text-[#102A43] dark:text-white mt-1">
                      {language === 'bn' ? exam.titleBn : exam.titleEn}
                    </h3>
                  </div>

                  {takenResult ? (
                    <button
                      type="button"
                      onClick={() => viewResult(takenResult.id)}
                      className="w-full py-2 px-3 min-h-[40px] rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>{t('ফলাফল দেখুন', 'View Result')}</span>
                    </button>
                  ) : launchAllowed ? (
                    <button
                      type="button"
                      onClick={() => startExam(exam.id)}
                      className="w-full py-2 px-3 min-h-[40px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>{t('পরীক্ষা শুরু করুন', 'Start Trial Mock')}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openSubscriptionModal()}
                      className="w-full py-2 px-3 min-h-[40px] rounded-xl bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>{t('সীমা সম্পন্ন — আপগ্রেড', 'Limit Used — Upgrade')}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Row 6: Available 60-Minute Designated Model Tests */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-[#102A43] dark:text-white tracking-tight">
              {t('উপলব্ধ ৬০ মিনিটের মডেল টেস্টসমূহ', 'Available 60-Minute Mock Tests')}
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              {t('বার কাউন্সিলের অফিসিয়াল পরীক্ষার অনুরূপ সময় ও নেগেটিভ মার্কিং', 'Official 60-minute duration with server-timed countdown')}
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
            const isCompleted = !!takenResult;
            const liveDisplay = getModelTestLiveStatusDisplay(exam, language);
            const isLive = liveDisplay.isLive;

            return (
              <div
                key={exam.id}
                className={`p-5 rounded-2xl border transition flex flex-col justify-between ${
                  isCompleted
                    ? 'bg-emerald-50/20 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800 shadow-xs'
                    : isLive
                      ? 'bg-white dark:bg-slate-900 border-[#D4AF37] ring-1 ring-[#D4AF37]/40 shadow-xs'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-xs hover:border-[#D4AF37]/50'
                }`}
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-2 font-bold">
                      <span className="uppercase tracking-wider text-slate-600 dark:text-slate-300">
                        {t('বার স্পেশাল মক', 'Bar Special Mock')}
                      </span>

                      {isCompleted ? (
                        <>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>{t('সম্পন্ন', 'Completed')}</span>
                          </span>
                        </>
                      ) : isLive ? (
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

                  {isCompleted && (
                    <div className="p-3 rounded-xl bg-white dark:bg-slate-950/60 border border-emerald-200 dark:border-emerald-800/70 mb-3 text-xs flex items-center justify-between">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block text-[11px]">{t('আপনার স্কোর:', 'Your Score:')}</span>
                        <strong className="text-emerald-800 dark:text-emerald-400 font-mono tabular-nums text-sm">
                          {takenResult.finalScore} / {takenResult.totalQuestions} ({takenResult.percentage}%)
                        </strong>
                      </div>
                      <div className="text-right">
                        <span className="text-slate-400 block text-[10px]">
                          {formatModelTestScheduledDateDhaka(takenResult.submittedAt, language) || ''}
                        </span>
                        <span className={`font-bold text-[11px] ${takenResult.passed ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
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

                  {isCompleted ? (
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
                  ) : (
                    <button
                      type="button"
                      onClick={() => startExam(exam.id)}
                      className="px-4 py-2 min-h-[40px] rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>{t('পরীক্ষা দিন', 'Start Exam')}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {!canAccessPaidMocks && (
          <div className="p-5 rounded-2xl bg-gradient-to-r from-[#102A43] to-[#243B53] text-white border border-[#D4AF37]/40 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-[#D4AF37] font-black uppercase tracking-wider">PRO PASS</span>
                <span aria-hidden="true" className="text-slate-500">·</span>
                <span className="text-slate-200 font-semibold">
                  {t('স্পেশাল পূর্ণাঙ্গ মডেল টেস্ট সিরিজ', 'Special Full Mock Test Suite')}
                </span>
              </div>
              <p className="text-xs text-slate-300">
                {t(
                  'সকল ৬০ মিনিটের পূর্ণাঙ্গ মডেল টেস্ট ও ৭টি আইনের প্রশ্নব্যাংক আনলক করতে প্রো প্যাকেজ বেছে নিন।',
                  'Upgrade to Pro to unlock all full-length 60-minute mock tests and all 7 canonical acts.'
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => openSubscriptionModal()}
              className="px-5 py-2.5 min-h-[44px] rounded-xl bg-[#D4AF37] hover:bg-[#b89528] text-[#102A43] font-bold text-xs shrink-0 cursor-pointer transition whitespace-nowrap"
            >
              {t('প্রো প্যাকেজ আনলক করুন', 'Unlock Pro Access')}
            </button>
          </div>
        )}
      </section>

      {/* Row 7: Notices & Compact Top Performers */}
      <StudentNoticesSection />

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

      <StudentPaymentHistoryModal
        isOpen={showPaymentHistoryModal}
        onClose={() => setShowPaymentHistoryModal(false)}
      />
    </div>
  );
};
