import React, { useMemo, useState, useEffect } from 'react';
import { useApp, useBackDismissibleModal } from '../context/AppContext';
import { Logo } from './Logo';
import { SubscriptionPlansSection } from './SubscriptionPlansSection';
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
  CheckCircle, 
  Flame,
  Lock, 
  ArrowRight, 
  HelpCircle,
  FileText,
  AlertTriangle,
  Scale,
  Sparkles,
  BookOpen,
  Compass,
  CheckCircle2,
  Lightbulb,
  Crown,
  Calendar,
  Smartphone,
  RefreshCw,
  Zap,
  Receipt,
  Heart,
  PenTool,
  Library
} from 'lucide-react';
import { StudentPaymentHistoryModal } from './StudentPaymentHistoryModal';

export const Dashboard: React.FC = () => {
  const { 
    language, 
    t, 
    currentUser, 
    subjects, 
    exams, 
    examResults, 
    startExam, 
    setActiveScreen, 
    viewResult,
    openSubscriptionModal,
    activeSubscription,
    complimentaryAccess,
    freeTrial,
    calculateDaysRemaining,
    packages,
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

  // Extract student first name
  const getFirstName = () => {
    const raw = currentUser.name;
    if (language === 'bn') {
      const match = raw.match(/খাইরুল|আলম|করিম|রহিম|[^\s(]+/);
      return match ? match[0] : raw.split(' ')[0];
    } else {
      const match = raw.match(/\(([^)]+)\)/);
      if (match) {
        return match[1].split(' ')[0];
      }
      return raw.split(' ')[0];
    }
  };

  const studentFirstName = getFirstName();

  // Calculate real separated Exam vs Practice statistics + Study Streak (Asia/Dhaka)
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

  // Recommended practice
  let recommendedSubject = subjects[0];
  if (examResults.length > 0) {
    let lowestScoreRate = 999;
    for (const sub of subjects) {
      let subCorrect = 0;
      let subTotal = 0;
      examResults.forEach(r => {
        const stat = r.subjectWiseScores?.[sub.id];
        if (stat) {
          subCorrect += stat.correct;
          subTotal += stat.total;
        }
      });
      if (subTotal > 0) {
        const rate = subCorrect / subTotal;
        if (rate < lowestScoreRate) {
          lowestScoreRate = rate;
          recommendedSubject = sub;
        }
      }
    }
  }

  // User submission records map (examId -> ExamResult)
  const userTakenExamMap = useMemo(() => {
    const map = new Map<string, typeof examResults[0]>();
    examResults.forEach(r => map.set(r.examId, r));
    return map;
  }, [examResults]);

  const daysRemaining = activeSubscription ? calculateDaysRemaining(activeSubscription.expiresAt) : 0;
  const hasPaidSubscription = Boolean(activeSubscription && daysRemaining > 0) || Boolean(
    isProSubscribed && !packageAccess.isTrialAccess && !packageAccess.isComplimentaryAccess
  );
  const compDaysRemaining = complimentaryAccess ? calculateDaysRemaining(complimentaryAccess.expiresAt) : 0;
  const isComplimentaryActive =
    !hasPaidSubscription &&
    Boolean(packageAccess.isComplimentaryAccess && complimentaryAccess && compDaysRemaining > 0);
  const isTrialActive = !hasPaidSubscription && !isComplimentaryActive && Boolean(packageAccess.isTrialAccess && freeTrial?.expiresAt);
  const isTrialExpired = !hasPaidSubscription && !isComplimentaryActive && !isTrialActive && freeTrial?.status === 'expired';
  const isSubscriptionActive = hasPaidSubscription || isComplimentaryActive || isTrialActive;
  const canAccessPaidMocks = hasCapability('fullMock');

  // VISIBILITY LOGIC:
  // 1. Deleted exams are excluded everywhere (student history/results stay preserved separately)
  // 2. Dashboard displays the 3 fixed designated Model Tests (preserving all historical results separately)
  // 3. If student has already taken a designated Model Test, keep it visible so they can review their result
  // 4. Otherwise, visible ONLY when capability permits fullMock & Admin has activated them (isActive === true)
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
    () => (isTrialActive && freeTrial?.expiresAt ? formatFreeTrialRemainingDhaka(freeTrial.expiresAt, countdownNowMs, language) : ''),
    [countdownNowMs, freeTrial?.expiresAt, isTrialActive, language]
  );

  return (
    <div className="space-y-8 pb-16">
      
      {/* Session Revocation Alert (Section 5 requirement) */}
      {isSessionRevoked && (
        <div className="p-4 sm:p-5 rounded-3xl bg-rose-50 dark:bg-rose-950/40 border-2 border-rose-300 dark:border-rose-800 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4 animate-in fade-in">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-2xl bg-rose-600 text-white flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-rose-950 dark:text-rose-200 text-sm sm:text-base">
                {t('একাউন্ট শেয়ারিং সতর্কতা: সেশন বাতিল করা হয়েছে', 'Session Revoked: Account Sharing Protection')}
              </h3>
              <p className="text-xs text-rose-700 dark:text-rose-300 mt-0.5 leading-relaxed">
                {sessionRevokedReason || t(
                  'একই অ্যাকাউন্ট অন্য কোনো ডিভাইস থেকে ব্যবহার করা হচ্ছে। নিরাপত্তা বিধির কারণে আপনার পূর্ববর্তী সেশনটি বন্ধ করা হয়েছে।',
                  'Your account was authenticated on another device or tab. Previous session has been revoked.'
                )}
              </p>
            </div>
          </div>

          <button
            onClick={recoverSession}
            className="px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white font-bold text-xs flex items-center gap-1.5 shrink-0 shadow-xs cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t('এই ডিভাইসে পুনরায় সেশন সক্রিয় করুন', 'Re-Authenticate Session')}</span>
          </button>
        </div>
      )}

      {/* Welcome Banner */}
      <div className="relative overflow-hidden rounded-3xl bg-[#102A43] text-white shadow-xl border border-[#243B53] p-6 sm:p-8">
        <div className="absolute right-0 top-0 translate-x-8 -translate-y-8 w-64 h-64 bg-[#D4AF37]/10 rounded-full blur-2xl pointer-events-none" />

        <div className="relative z-10 max-w-3xl">
          <p className="text-xs font-bold uppercase tracking-wider text-[#D4AF37] mb-2">
            {t('সনদ প্রেপ বিডি স্টুডেন্ট পোর্টাল', 'Sanad Prep BD Student Portal')}
          </p>

          <h1 className="text-2xl sm:text-4xl font-black tracking-tight text-white mb-2">
            {language === 'bn' ? `স্বাগতম, ${studentFirstName}!` : `Welcome, ${studentFirstName}!`}
          </h1>

          <p className="text-slate-300 text-xs sm:text-base leading-relaxed mb-6">
            {t(
              'অনুশীলনে দক্ষতা, প্রস্তুতিতে আত্মবিশ্বাস। ৬০ মিনিটের অফিসিয়াল লাইভ টাইমার এবং ১:০.২৫ নেগেটিভ মার্কিং ফরম্যাটে প্রস্তুতি নিন।',
              'Practice Smart. Become an Advocate. Prepare with strict 60-minute timed mock tests and exact 1:0.25 negative scoring.'
            )}
          </p>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setActiveScreen('tests')}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#D4AF37] hover:bg-[#b89528] text-[#102A43] font-black transition shadow-md shadow-[#D4AF37]/20 text-xs sm:text-sm cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>{t('৬০ মিনিটের পূর্ণাঙ্গ মডেল টেস্ট শুরু করুন', 'Start 60-Minute Mock Test')}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveScreen('subjects')}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#243B53] hover:bg-[#1A365D] text-white font-bold border border-slate-600 transition text-xs sm:text-sm cursor-pointer"
            >
              <BookOpen className="w-4 h-4 text-[#D4AF37]" />
              <span>{t('আইনভিত্তিক অনুশীলন', 'Practice by Code')}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveScreen('favourites')}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#243B53] hover:bg-[#1A365D] text-white font-bold border border-slate-600 transition text-xs sm:text-sm cursor-pointer"
            >
              <Heart className="w-4 h-4 text-rose-400" />
              <span>{t('প্রিয় প্রশ্ন', 'Favourites')}</span>
            </button>

            <WhatsAppSupportButton 
              className="px-5 py-3"
            />
          </div>
        </div>
      </div>

      {/* Dedicated Active Paid / Complimentary / 3-Day Free Access / Expired Subscription Card */}
      <div
        data-testid="student-access-status-card"
        className={`rounded-3xl border p-5 sm:p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-5 relative overflow-hidden ${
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
        <div className="flex items-start gap-4">
          <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
            hasPaidSubscription
              ? 'bg-[#102A43] text-[#D4AF37]'
              : isComplimentaryActive
                ? 'bg-[#0D9488] text-white'
                : isTrialActive
                  ? 'bg-emerald-700 text-white'
                  : currentUser.subscriptionStatus === 'expired' || isTrialExpired
                    ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
          }`}>
            <Crown className="w-6 h-6" />
          </div>

          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
              <span className={`${
                hasPaidSubscription
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : isComplimentaryActive
                    ? 'text-[#0D9488] dark:text-teal-300'
                    : isTrialActive
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : currentUser.subscriptionStatus === 'expired' || isTrialExpired
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-slate-600 dark:text-slate-400'
              }`}>
                {hasPaidSubscription
                  ? t('সক্রিয় সাবস্ক্রিপশন (Pro Active)', 'Pro Pass Active')
                  : isComplimentaryActive
                    ? t('কমপ্লিমেন্টারি এক্সেস সক্রিয় (Admin Granted)', 'Complimentary Access (Owner Granted)')
                    : isTrialActive
                      ? t('৩ দিনের ফ্রি এক্সেস সক্রিয় (৭২ ঘণ্টা)', '3-Day Free Access Active (72h)')
                      : isTrialExpired
                        ? t('৩ দিনের ফ্রি এক্সেসের মেয়াদ শেষ', '3-Day Free Access Expired')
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
            </div>

            <h3 className="text-lg sm:text-xl font-black text-[#102A43] dark:text-white">
              {hasPaidSubscription
                ? (activeSubscription
                    ? (language === 'bn' ? activeSubscription.packageNameBn : activeSubscription.packageNameEn)
                    : (currentUser.activePackageNameBn || t('অ্যাডমিন / প্রো সক্রিয় অ্যাক্সেস', 'Verified Pro Access')))
                : isComplimentaryActive && complimentaryAccess
                  ? (language === 'bn' ? complimentaryAccess.packageNameBn : complimentaryAccess.packageNameEn)
                  : isTrialActive
                    ? t('সর্বজনীন ৭২ ঘণ্টার ফ্রি ট্রায়াল পাস', 'Universal 72-Hour Free Trial Access')
                    : isTrialExpired
                      ? t('আপনার ৩ দিনের ফ্রি ট্রায়ালের মেয়াদ শেষ হয়েছে', 'Your 3-Day Free Trial Has Expired')
                      : currentUser.subscriptionStatus === 'expired'
                        ? t('আপনার পূর্ববর্তী পাসের মেয়াদ শেষ হয়েছে', 'Your Previous Pass Has Expired')
                        : t('সনদ প্রেপ বিডি স্টুডেন্ট অ্যাকাউন্ট', 'Sanad Prep BD Student Account')}
            </h3>

            {hasPaidSubscription && activeSubscription ? (
              <div className="flex flex-wrap gap-4 text-xs text-slate-600 dark:text-slate-300 pt-1">
                <span>
                  {t('ক্রয়ের তারিখ:', 'Purchased:')}{' '}
                  <strong>{formatModelTestScheduledDateDhaka(activeSubscription.activatedAt, language) || '-'}</strong>
                </span>
                <span>
                  {t('মেয়াদোত্তীর্ণ তারিখ:', 'Expires:')}{' '}
                  <strong className="text-emerald-800 dark:text-emerald-400">
                    {formatModelTestScheduledDateDhaka(activeSubscription.expiresAt, language) || '-'}
                  </strong>{' '}
                  ({examDateConfig.timezone})
                </span>
                <span>
                  {t('পেমেন্ট TrxID:', 'TrxID:')} <strong className="font-mono text-[#102A43] dark:text-[#D4AF37]">{activeSubscription.transactionId}</strong>
                </span>
              </div>
            ) : hasPaidSubscription ? (
              <p className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold pt-1">
                {currentUser.subscriptionExpiresAt
                  ? `${t('মেয়াদোত্তীর্ণ তারিখ:', 'Expires:')} ${formatModelTestScheduledDateDhaka(currentUser.subscriptionExpiresAt, language) || '-'}`
                  : t('যাচাইকৃত প্রো ও অ্যাডমিন অ্যাক্সেস সক্রিয় রয়েছে।', 'Verified Pro access is active.')}
              </p>
            ) : isComplimentaryActive && complimentaryAccess ? (
              <div className="flex flex-wrap gap-4 text-xs text-slate-600 dark:text-slate-300 pt-1">
                <span>
                  {t('শুরুর তারিখ:', 'Started:')}{' '}
                  <strong>{formatModelTestScheduledDateDhaka(complimentaryAccess.startedAt, language) || '-'}</strong>
                </span>
                <span>
                  {t('মেয়াদোত্তীর্ণ তারিখ:', 'Expires:')}{' '}
                  <strong className="text-[#0D9488] dark:text-teal-300">
                    {formatModelTestScheduledDateDhaka(complimentaryAccess.expiresAt, language) || '-'}
                  </strong>{' '}
                  ({examDateConfig.timezone})
                </span>
                <span className="font-semibold text-teal-800 dark:text-teal-300">
                  {t('অ্যাডমিন প্রদত্ত ফ্রি অ্যাক্সেস (পেমেন্ট ছাড়া)', 'Admin Granted Access · No Charge')}
                </span>
              </div>
            ) : isTrialActive && freeTrial?.expiresAt ? (
              <div className="space-y-1.5 pt-1">
                <div className="flex flex-wrap gap-4 text-xs text-slate-600 dark:text-slate-300">
                  <span>
                    {t('অবশিষ্ট সময়:', 'Time Remaining:')}{' '}
                    <strong className="font-mono tabular-nums text-emerald-800 dark:text-emerald-300">{trialRemainingText}</strong>
                  </span>
                  <span>
                    {t('মেয়াদ শেষ:', 'Expires:')}{' '}
                    <strong>{formatBarCouncilExamDateDhaka(freeTrial.expiresAt, language, true) || '-'}</strong>{' '}
                    ({examDateConfig.timezone})
                  </span>
                </div>
                <p className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                  {t(
                    'অ্যাপ ট্যুরে ২টি বিষয় আনলক: দেওয়ানী কার্যবিধি (CPC) ও সুনির্দিষ্ট প্রতিকার আইন (SRA) · বাকি ৫টি বিষয় ও মডেল টেস্ট পেইড প্যাকেজে',
                    'Free Tour Subjects Unlocked: CPC & Specific Relief Act · Remaining 5 subjects & Mock Exams require a Paid Pass'
                  )}
                </p>
              </div>
            ) : isTrialExpired ? (
              <p className="text-xs text-amber-900 dark:text-amber-300">
                {t(
                  '৭২ ঘণ্টার ফ্রি ট্রায়াল সম্পন্ন হয়েছে। সকল মডেল টেস্ট, প্রশ্নব্যাংক, অনুশীলন ও প্রিয় প্রশ্ন পুনরায় চালু করতে প্রো সাবস্ক্রিপশন অ্যাক্টিভ করুন।',
                  'Your 72-hour trial has ended. Activate a Pro subscription pass to restore Model Tests, Question Bank, Practice, and Favourites.'
                )}
              </p>
            ) : currentUser.subscriptionStatus === 'expired' ? (
              <p className="text-xs text-amber-900 dark:text-amber-300">
                {t(
                  'পেইড MCQ ব্যাংক ও ৬০ মিনিটের লাইভ মডেল টেস্টের সুবিধা বন্ধ রয়েছে। প্রবেশাধিকার পুনরায় চালু করতে অনুগ্রহ করে সাবস্ক্রিপশন রিনিউ করুন।',
                  'Access to paid MCQs and full-length mock tests is locked. Please renew to continue preparation.'
                )}
              </p>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t(
                  'সকল ১০০ নম্বরের পূর্ণাঙ্গ মডেল টেস্ট ও আনলিমিটেড প্র্যাকটিস আনলক করতে আপনার পছন্দমতো পাস বেছে নিন।',
                  'Upgrade to Pro Model Test Pass, Long Course Pass, or Bar Council Exam Pass to unlock all timed 100-mark tests.'
                )}
              </p>
            )}
          </div>
        </div>

        <div className="shrink-0 flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => setShowPaymentHistoryModal(true)}
            className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#102A43] dark:text-slate-100 font-bold text-xs sm:text-sm transition flex items-center justify-center gap-1.5 cursor-pointer shadow-xs border border-slate-300 dark:border-slate-700"
          >
            <Receipt className="w-4 h-4 text-[#102A43] dark:text-[#D4AF37]" />
            <span>{t('পেমেন্ট ইতিহাস', 'Payment History')}</span>
          </button>

          <button
            onClick={() => openSubscriptionModal()}
            className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs sm:text-sm transition flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
          >
            <Crown className="w-4 h-4 text-[#D4AF37]" />
            <span>
              {hasPaidSubscription
                ? t('প্ল্যান পরিবর্তন / বৃদ্ধি', 'Change / Extend Plan')
                : currentUser.subscriptionStatus === 'expired' || isTrialExpired
                  ? t('সাবস্ক্রিপশন কিনুন / রিনিউ', 'Renew / Buy Pass')
                  : t('প্রো সাবস্ক্রিপশন কিনুন', 'Upgrade to Pro Pass')}
            </span>
          </button>
        </div>
      </div>

      {/* Study Modules, Written Practice & Read-Only Viva Quick Access */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
        <button
          type="button"
          onClick={() => setActiveScreen('study_materials')}
          className="text-left p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#102A43] dark:hover:border-[#D4AF37]/60 shadow-xs transition flex flex-col justify-between gap-3 cursor-pointer group"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#102A43] dark:text-[#D4AF37] flex items-center justify-center shrink-0">
              <Library className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
              {t('৭ আইন × ৪ ধাপ', '7 Laws × 4 Modes')}
            </span>
          </div>
          <div>
            <h3 className="text-sm font-black text-[#102A43] dark:text-white group-hover:text-[#D4AF37] transition">
              {t('স্টাডি ম্যাটেরিয়াল রিডার', 'Study Materials Reader')}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
              {t('৭টি আইনের ধারা, প্রশ্ন-উত্তর, ড্রাফটিং ও প্রবলেম সল্যুশন রিডার।', 'Structured Bare Act sections, Q&A, drafting, and problem guides.')}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveScreen('written_mode')}
          className="text-left p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#102A43] dark:hover:border-[#D4AF37]/60 shadow-xs transition flex flex-col justify-between gap-3 cursor-pointer group"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#102A43] dark:text-[#D4AF37] flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              {t('উত্তর জমা ও মূল্যায়ন', 'Admin Graded')}
            </span>
          </div>
          <div>
            <h3 className="text-sm font-black text-[#102A43] dark:text-white group-hover:text-[#D4AF37] transition">
              {t('লিখিত অনুশীলন মোড', 'Written Practice Mode')}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
              {t('রচনামূলক, ড্রাফটিং ও কেস-ভিত্তিক উত্তর লিখে জমা দিন এবং নম্বর দেখুন।', 'Write descriptive, drafting & problem answers for Owner grading.')}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveScreen('viva_mode')}
          className="text-left p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#102A43] dark:hover:border-[#D4AF37]/60 shadow-xs transition flex flex-col justify-between gap-3 cursor-pointer group"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#102A43] dark:text-[#D4AF37] flex items-center justify-center shrink-0">
              <BookOpen className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
              {t('পঠন-ভিত্তিক (Read-Only)', 'Read-Only Q&A')}
            </span>
          </div>
          <div>
            <h3 className="text-sm font-black text-[#102A43] dark:text-white group-hover:text-[#D4AF37] transition">
              {t('ভাইভা প্রশ্নোত্তর রিডার', 'Viva Q&A Reader')}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
              {t('ভাইভা বোর্ডের গুরুত্বপূর্ণ প্রশ্ন, আদর্শ উত্তর ও আইনি রেফারেন্স পড়ুন।', 'Read curated Viva Board questions, model answers, and statutory notes.')}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveScreen('drafting')}
          className="text-left p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#102A43] dark:hover:border-[#D4AF37]/60 shadow-xs transition flex flex-col justify-between gap-3 cursor-pointer group"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#102A43] dark:text-[#D4AF37] flex items-center justify-center shrink-0">
              <PenTool className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              {t('পৃথক মডিউল', 'Dedicated')}
            </span>
          </div>
          <div>
            <h3 className="text-sm font-black text-[#102A43] dark:text-white group-hover:text-[#D4AF37] transition">
              {t('ড্রাফটিং টেমপ্লেট', 'Legal Drafting')}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
              {t('আর্জি, জবাব, দরখাস্ত ও আইনি ড্রাফটিং নমুনা অনুশীলন।', 'Plaints, written statements, petitions, and drafting models.')}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveScreen('problem_solution')}
          className="text-left p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#102A43] dark:hover:border-[#D4AF37]/60 shadow-xs transition flex flex-col justify-between gap-3 cursor-pointer group"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#102A43] dark:text-[#D4AF37] flex items-center justify-center shrink-0">
              <Scale className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              {t('পৃথক মডিউল', 'Dedicated')}
            </span>
          </div>
          <div>
            <h3 className="text-sm font-black text-[#102A43] dark:text-white group-hover:text-[#D4AF37] transition">
              {t('প্রবলেম সলিউশন ব্যাংক', 'Problem Solutions')}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
              {t('ঘটনাভিত্তিক প্রশ্ন ও ধাপে ধাপে আইনি যুক্তি সমাধান।', 'Scenario-based legal problems with step-by-step reasoning.')}
            </p>
          </div>
        </button>
      </section>

      {/* Bar Council Official Exam Date & Countdown (Announcement-Based) */}
      <div
        data-testid="bar-council-exam-date-banner"
        className={`rounded-3xl border p-5 sm:p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4 ${
          examCountdown.isAnnounced
            ? 'bg-gradient-to-r from-amber-50 via-white to-amber-50/70 dark:from-slate-900 dark:via-slate-900 dark:to-amber-950/20 border-[#D4AF37]/60'
            : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800'
        }`}
      >
        <div className="flex items-start gap-3.5">
          <div
            className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
              examCountdown.isAnnounced
                ? 'bg-[#102A43] text-[#D4AF37]'
                : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Calendar className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="font-bold uppercase tracking-wider text-[#102A43] dark:text-[#D4AF37]">
                {t('বার কাউন্সিল মূল পরীক্ষা', 'Bar Council Official Exam')}
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className="text-slate-500 dark:text-slate-400 font-medium">
                {examDateConfig.timezone || 'Asia/Dhaka'}
              </span>
            </div>

            {examCountdown.isAnnounced && formattedBarCouncilExamDate ? (
              <>
                <h3 className="text-base sm:text-lg font-black text-[#102A43] dark:text-white">
                  {language === 'bn' ? examDateConfig.examTitleBn : examDateConfig.examTitleEn}
                </h3>
                <p className="text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-300">
                  {t('ঘোষিত পরীক্ষার তারিখ:', 'Announced Exam Date:')}{' '}
                  <strong className="text-[#102A43] dark:text-[#D4AF37]">{formattedBarCouncilExamDate}</strong>
                </p>
              </>
            ) : (
              <>
                <h3 className="text-base sm:text-lg font-bold text-[#102A43] dark:text-white">
                  {t('বার কাউন্সিল পরীক্ষার তারিখ এখনো ঘোষণা হয়নি', 'Bar Council exam date has not been announced yet')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t(
                    'বাংলাদেশ বার কাউন্সিল কর্তৃক পরীক্ষার অফিসিয়াল তারিখ প্রকাশিত হলে এখানে প্রদর্শিত হবে।',
                    'The official Bar Council examination schedule will appear here once announced.'
                  )}
                </p>
              </>
            )}
          </div>
        </div>

        {examCountdown.isAnnounced && (
          <div className="shrink-0">
            {examCountdown.isUpcoming ? (
              <div className="grid grid-cols-4 gap-2 text-center">
                <div className="px-3 py-2 rounded-2xl bg-[#102A43] text-white min-w-[58px]">
                  <span className="text-lg sm:text-xl font-black font-mono tabular-nums text-[#D4AF37] block leading-none">
                    {examCountdown.days}
                  </span>
                  <span className="text-[10px] text-slate-300 mt-1 block">{t('দিন', 'Days')}</span>
                </div>
                <div className="px-3 py-2 rounded-2xl bg-[#102A43] text-white min-w-[58px]">
                  <span className="text-lg sm:text-xl font-black font-mono tabular-nums text-[#D4AF37] block leading-none">
                    {String(examCountdown.hours).padStart(2, '0')}
                  </span>
                  <span className="text-[10px] text-slate-300 mt-1 block">{t('ঘণ্টা', 'Hrs')}</span>
                </div>
                <div className="px-3 py-2 rounded-2xl bg-[#102A43] text-white min-w-[58px]">
                  <span className="text-lg sm:text-xl font-black font-mono tabular-nums text-[#D4AF37] block leading-none">
                    {String(examCountdown.minutes).padStart(2, '0')}
                  </span>
                  <span className="text-[10px] text-slate-300 mt-1 block">{t('মিনিট', 'Min')}</span>
                </div>
                <div className="px-3 py-2 rounded-2xl bg-[#102A43] text-white min-w-[58px]">
                  <span className="text-lg sm:text-xl font-black font-mono tabular-nums text-[#D4AF37] block leading-none">
                    {String(examCountdown.seconds).padStart(2, '0')}
                  </span>
                  <span className="text-[10px] text-slate-300 mt-1 block">{t('সেকেন্ড', 'Sec')}</span>
                </div>
              </div>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold border border-slate-200 dark:border-slate-700">
                <Clock className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                <span>{t('নির্ধারিত সময় অতিক্রান্ত হয়েছে', 'Scheduled Date Passed')}</span>
              </span>
            )}
          </div>
        )}
      </div>

      {/* Official Notices & Announcements Feed */}
      <StudentNoticesSection />

      {/* Study Streak & Separated Exam vs Practice Analytics */}
      <section className="space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Card 1: Real Asia/Dhaka Study Streak */}
          <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between gap-4 min-w-0">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                  streakSummary.currentStreakDays > 0
                    ? 'bg-amber-100 dark:bg-amber-950/50 text-amber-600 dark:text-[#D4AF37]'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-400'
                }`}>
                  <Flame className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {t('দৈনিক অধ্যয়ন ধারা (ঢাকা সময়)', 'Study Streak (Asia/Dhaka)')}
                  </p>
                  <p className="text-2xl font-black text-[#102A43] dark:text-white tabular-nums mt-0.5">
                    {streakSummary.currentStreakDays} {t('দিন', streakSummary.currentStreakDays === 1 ? 'Day' : 'Days')}
                  </p>
                </div>
              </div>
              <span className={`text-[11px] font-bold px-2.5 py-1 rounded-lg ${
                streakSummary.activeToday
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
              }`}>
                {streakSummary.activeToday ? t('আজ সক্রিয়', 'Active Today') : t('আজ অনুশীলন করুন', 'Study Today')}
              </span>
            </div>

            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>{t('গত ৭ দিনের কার্যকলাপ', 'Last 7 Days')}</span>
                <span className="font-mono tabular-nums font-bold text-[#102A43] dark:text-[#D4AF37]">
                  {t('সর্বোচ্চ:', 'Best:')} {streakSummary.longestStreakDays} {t('দিন', 'd')} · {t('মোট:', 'Total:')} {streakSummary.totalActiveDays}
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

          {/* Card 2: Model Test / Exam Statistics */}
          <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between gap-4 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#102A43] dark:text-[#D4AF37] flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {t('পরীক্ষা পরিসংখ্যান (Model Tests)', 'Exam Statistics')}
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

          {/* Card 3: Subject & PYQ Practice Statistics */}
          <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between gap-4 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-teal-50 dark:bg-teal-950/40 text-[#0D9488] dark:text-teal-400 flex items-center justify-center shrink-0">
                  <Compass className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {t('অনুশীলন পরিসংখ্যান (Practice & PYQ)', 'Practice Statistics')}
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
                className="text-xs font-bold text-[#0D9488] dark:text-teal-400 hover:underline cursor-pointer"
              >
                {t('অনুশীলন', 'Practice')}
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 dark:border-slate-800 text-center tabular-nums">
              <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <span className="text-[10px] text-slate-500 dark:text-slate-400 block">{t('বিষয় সঠিকতা', 'Practice Acc.')}</span>
                <strong className="text-sm font-black text-emerald-700 dark:text-emerald-400 font-mono">
                  {practiceStats.practiceAccuracyPercent}%
                </strong>
              </div>
              <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <span className="text-[10px] text-slate-500 dark:text-slate-400 block">{t('PYQ টেস্ট', 'PYQ Sets')}</span>
                <strong className="text-sm font-black text-[#102A43] dark:text-white font-mono">
                  {practiceStats.pyqAttemptsCount}
                </strong>
              </div>
              <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <span className="text-[10px] text-slate-500 dark:text-slate-400 block">{t('প্রিয় প্রশ্ন', 'Favourites')}</span>
                <strong className="text-sm font-black text-rose-600 dark:text-rose-400 font-mono">
                  {practiceStats.favouritesCount}
                </strong>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Available 60-Minute Mock Tests */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold text-[#102A43] dark:text-white tracking-tight flex items-center gap-2">
              <span>{t('উপলব্ধ ৬০ মিনিটের মডেল টেস্টসমূহ', 'Available 60-Minute Mock Tests')}</span>
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              {t('বার কাউন্সিলের অফিসিয়াল পরীক্ষার অনুরূপ সময় ও নেগেটিভ মার্কিং', 'Official 60-minute duration with server-timed countdown')}
            </p>
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
            {hasPaidSubscription ? (
              <span className="text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>{t('প্রো এক্সেস সক্রিয়: অ্যাডমিন নির্ধারিত লাইভ পরীক্ষা দৃশ্যমান', 'Pro Access Active')}</span>
              </span>
            ) : isComplimentaryActive ? (
              <span className="text-[#0D9488] dark:text-teal-300 font-semibold flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#0D9488] dark:text-teal-300" />
                <span>{t('কমপ্লিমেন্টারি এক্সেস সক্রিয়: লাইভ পরীক্ষা দৃশ্যমান', 'Complimentary Access Active')}</span>
              </span>
            ) : isTrialActive ? (
              <span className="text-amber-800 dark:text-amber-300 font-semibold flex items-center gap-1">
                <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>{t('মডেল টেস্টের জন্য পেইড পাস প্রয়োজন', 'Paid Pass Required for Model Tests')}</span>
              </span>
            ) : (
              <span className="text-amber-800 dark:text-amber-300 font-semibold flex items-center gap-1">
                <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>{t('সক্রিয় পেইড পাস প্রয়োজন', 'Active Paid Pass Required')}</span>
              </span>
            )}
          </div>
        </div>

        {/* Mock Exam Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleMockExams.map((exam) => {
            const takenResult = userTakenExamMap.get(exam.id);
            const isCompleted = !!takenResult;
            const liveDisplay = getModelTestLiveStatusDisplay(exam, language);
            const isLive = liveDisplay.isLive;

            return (
              <div 
                key={exam.id} 
                className={`p-5 rounded-3xl border transition flex flex-col justify-between ${
                  isCompleted 
                    ? 'bg-emerald-50/20 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800 shadow-xs' 
                    : isLive
                      ? 'bg-white dark:bg-slate-900 border-[#D4AF37] ring-1 ring-[#D4AF37]/40 shadow-sm'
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

                  {liveDisplay.dateLineText && (
                    <div className="mb-3 inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      <Calendar className="w-3.5 h-3.5 text-[#102A43] dark:text-[#D4AF37] shrink-0" />
                      <span>{liveDisplay.dateLineText}</span>
                    </div>
                  )}

                  {/* Previous Result Summary if completed */}
                  {isCompleted && (
                    <div className="p-3 rounded-2xl bg-white dark:bg-slate-950/60 border border-emerald-200 dark:border-emerald-800/70 mb-3 text-xs flex items-center justify-between">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block text-[11px]">{t('আপনার অর্জিত স্কোর:', 'Your Score:')}</span>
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
                  <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-3">
                    <span>-{exam.negativeMarkRatio} {t('নেগেটিভ', 'Negative')}</span>
                  </div>

                  {isCompleted ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={() => viewResult(takenResult.id)}
                        className="px-4 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37]/40 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>{t('ফলাফল দেখুন', 'View Result')}</span>
                      </button>

                      {isDesignatedFixedModelTest(exam) ? (
                        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                          <Lock className="w-3 h-3" />
                          <span>{t('১ বার অংশগ্রহণ সম্পন্ন', '1 Attempt Used')}</span>
                        </span>
                      ) : (
                        <button
                          onClick={() => startExam(exam.id)}
                          className="px-3.5 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] text-xs font-bold transition flex items-center gap-1 cursor-pointer"
                          title={t('পুনরায় পরীক্ষা দিন', 'Retake Exam')}
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>{t('পুনরায় দিন', 'Retake')}</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <button
                      onClick={() => startExam(exam.id)}
                      className="px-4 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs"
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

        {/* Free Tier Teaser Card */}
        {!canAccessPaidMocks && (
          <div className="p-5 rounded-3xl bg-gradient-to-r from-[#102A43] to-[#243B53] text-white border border-[#D4AF37]/40 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4 mt-2">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-[#D4AF37] font-black uppercase tracking-wider">
                  PRO PASS
                </span>
                <span aria-hidden="true" className="text-slate-500">·</span>
                <span className="text-slate-200 font-semibold">
                  {t('স্পেশাল পূর্ণাঙ্গ মডেল টেস্ট সিরিজ', 'Special Full Mock Test Suite')}
                </span>
              </div>
              <h4 className="font-bold text-sm sm:text-base text-white">
                {t('অ্যাডমিন কর্তৃক নির্ধারিত দিনে প্রতিদিনের লাইভ মডেল টেস্ট অনুষ্ঠিত হবে', 'Daily live mock tests will be opened on scheduled dates by the Admin')}
              </h4>
              <p className="text-xs text-slate-300">
                {t('সকল ৬০ মিনিটের পূর্ণাঙ্গ মডেল টেস্টে অংশ নিতে এবং রিয়েলটাইম মেরিট লিস্ট দেখতে প্রো প্যাকেজ আনলক করুন।', 'Upgrade to Pro to participate in all scheduled 60-minute mock tests.')}
              </p>
            </div>
            <button
              onClick={() => openSubscriptionModal()}
              className="px-5 py-2.5 rounded-xl bg-[#D4AF37] hover:bg-[#b89528] text-[#102A43] font-bold text-xs shrink-0 cursor-pointer transition shadow-sm"
            >
              {t('প্রো প্যাকেজ আনলক করুন', 'Unlock Pro Access')}
            </button>
          </div>
        )}
      </section>

      {/* Top Performers Merit Leaderboard (Firestore Tracked & Synced) */}
      <section className="space-y-4">
        <TopPerformersLeaderboard />
      </section>

      {/* Subscription Plans Section (Dynamic from Admin Packages & Discounts) */}
      {(() => {
        const activeList = packages.filter(p => p.isActive && !p.isArchived);
        const bnSummary = activeList
          .map(p => `${p.nameBn} (৳${p.effectivePrice ?? p.price})`)
          .join(', ');
        const enSummary = activeList
          .map(p => `${p.nameEn} (${p.effectivePrice ?? p.price} BDT)`)
          .join(', ');
        return (
          <SubscriptionPlansSection
            className="pt-4"
            titleBn="বার কাউন্সিল প্রস্তুতি সাবস্ক্রিপশন প্যাকেজসমূহ"
            titleEn="Bar Council Enrollment Subscription Passes"
            subtitleBn={bnSummary ? `${bnSummary} থেকে আপনার প্রয়োজনীয় প্যাকেজটি বেছে নিন।` : undefined}
            subtitleEn={enSummary ? `Choose from ${enSummary}.` : undefined}
          />
        );
      })()}

      {/* Student Payment History Modal */}
      <StudentPaymentHistoryModal 
        isOpen={showPaymentHistoryModal} 
        onClose={() => setShowPaymentHistoryModal(false)} 
      />

    </div>
  );
};
