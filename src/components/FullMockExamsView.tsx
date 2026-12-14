import React, { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  getDesignatedFixedModelTests,
  getEligibleFullMockExams,
  isDesignatedFixedModelTest,
  isGenuineActiveFullMock
} from '../lib/fullMockSelection';
import { hasExamLaunchAccess } from '../utils/packageAccess';
import { getModelTestLiveStatusDisplay } from '../lib/dateTimeDhaka';
import { QUESTIONS_PER_PAGE } from '../lib/questionPagination';
import {
  ArrowLeft,
  Clock,
  FileText,
  Play,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Crown,
  Sparkles,
  Calendar,
  Lock,
  ShieldCheck
} from 'lucide-react';

export const FullMockExamsView: React.FC = () => {
  const {
    language,
    t,
    exams,
    examResults,
    startExam,
    viewResult,
    setActiveScreen,
    isVerifiedAdmin,
    openSubscriptionModal,
    packages,
    packageAccess,
    trialModelTestStatus,
    hasCapability
  } = useApp();

  const [startingExamId, setStartingExamId] = useState<string | null>(null);
  const [launchError, setLaunchError] = useState<string | null>(null);

  const canAccessFullMocks = hasCapability('fullMock');

  const userTakenExamMap = useMemo(() => {
    const map = new Map<string, (typeof examResults)[0]>();
    examResults.forEach(r => {
      if (!map.has(r.examId)) {
        map.set(r.examId, r);
      }
    });
    return map;
  }, [examResults]);

  const designatedModelTests = useMemo(
    () => getDesignatedFixedModelTests(exams),
    [exams]
  );

  // Free Student Model Tests: if Admin selected specific examIds, show those; otherwise show eligible active Model Tests
  const trialSelectedExams = useMemo(() => {
    if (!packageAccess.isTrialAccess || !trialModelTestStatus) return [];
    const selectedIds = (trialModelTestStatus.selectedExamIds || []).filter(Boolean);
    if (selectedIds.length > 0) {
      const selectedSet = new Set(selectedIds);
      return exams.filter(e => isGenuineActiveFullMock(e) && selectedSet.has(e.id));
    }
    return exams.filter(e => isGenuineActiveFullMock(e));
  }, [exams, packageAccess.isTrialAccess, trialModelTestStatus]);

  const eligibleResult = useMemo(() => {
    return getEligibleFullMockExams({
      exams: designatedModelTests,
      isSubscriptionActive: canAccessFullMocks,
      isVerifiedAdmin
    });
  }, [designatedModelTests, canAccessFullMocks, isVerifiedAdmin]);

  // Keep already-attempted designated tests visible so candidates can always review their result
  // even if the exam was later deactivated, while never allowing a retake on designated tests.
  // For Free students, show eligible Model Tests for their 3 free attempts plus any already-taken tests.
  const displayedExams = useMemo(() => {
    const byId = new Map(eligibleResult.exams.map(e => [e.id, e]));
    for (const exam of trialSelectedExams) {
      if (!byId.has(exam.id)) byId.set(exam.id, exam);
    }
    for (const exam of designatedModelTests) {
      if (userTakenExamMap.has(exam.id) && !byId.has(exam.id)) {
        byId.set(exam.id, exam);
      }
    }
    // Preserve designated order first, then any additional admin-selected trial full mocks
    const ordered: typeof exams = [];
    for (const d of designatedModelTests) {
      if (byId.has(d.id)) {
        ordered.push(d);
        byId.delete(d.id);
      }
    }
    for (const extra of byId.values()) {
      ordered.push(extra);
    }
    return ordered;
  }, [designatedModelTests, eligibleResult.exams, trialSelectedExams, userTakenExamMap]);

  const handleStartExam = async (examId: string) => {
    if (startingExamId) return;
    setLaunchError(null);
    setStartingExamId(examId);
    try {
      const res = await startExam(examId);
      if (!res.success && res.reason) {
        setLaunchError(res.reason);
      }
    } finally {
      setStartingExamId(null);
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-16">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={() => setActiveScreen('mcq_dashboard')}
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-[#102A43] dark:hover:text-[#D4AF37] transition mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('MCQ ড্যাশবোর্ডে ফিরে যান', 'Back to MCQ Hub')}</span>
          </button>

          <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[#B48A1E] dark:text-[#D4AF37] uppercase tracking-wider">
            <span>{t('নির্ধারিত পূর্ণাঙ্গ মডেল টেস্ট', 'Designated Full Model Tests')}</span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="text-slate-500 dark:text-slate-400 normal-case font-semibold">
              {t('প্রতিটিতে ১ বার অংশগ্রহণের সুযোগ', 'Single Attempt Per Test')}
            </span>
          </div>

          <h1 className="text-2xl sm:text-3xl font-black text-[#102A43] dark:text-white tracking-tight mt-2">
            {t('৬০ মিনিটের নির্ধারিত মডেল টেস্ট সমূহ', '60-Minute Designated Model Tests')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            {t(
              `প্রতিটি টেস্টে ১০০টি MCQ · ৬০ মিনিট · +১ / -০.২৫ নেগেটিভ · পাস ৫০% · প্রতি পেজে ${QUESTIONS_PER_PAGE}টি প্রশ্ন`,
              `100 MCQs · 60 mins · +1 / -0.25 negative marking · 50% pass · ${QUESTIONS_PER_PAGE} questions/page`
            )}
          </p>
        </div>
      </div>

      {/* Free Student 3-Model-Test Quota Banner */}
      {packageAccess.isTrialAccess && (
        <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="space-y-0.5">
            <p className="font-black text-[#102A43] dark:text-[#D4AF37]">
              {t('ফ্রি মডেল টেস্ট কোটা', 'Free Model Test Allowance')}
            </p>
            <p className="text-amber-900 dark:text-amber-200 tabular-nums">
              {t(
                `ব্যবহৃত: ${trialModelTestStatus?.attemptsUsed ?? 0}/${trialModelTestStatus?.maxAttempts ?? 3} · অবশিষ্ট: ${trialModelTestStatus?.attemptsRemaining ?? 0}টি ফ্রি মডেল টেস্ট — কোনো সময়ের সীমা নেই`,
                `Used: ${trialModelTestStatus?.attemptsUsed ?? 0}/${trialModelTestStatus?.maxAttempts ?? 3} · Remaining: ${trialModelTestStatus?.attemptsRemaining ?? 0} free Model Tests — no time expiry`
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => openSubscriptionModal(packages[0]?.id)}
            className="px-3.5 py-2 rounded-xl bg-[#102A43] text-[#D4AF37] border border-[#D4AF37] font-bold cursor-pointer"
          >
            {t('সকল টেস্ট আনলক করুন', 'Unlock All Tests')}
          </button>
        </div>
      )}

      {/* Designated Exam Integrity Banner */}
      <div className="rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-3 flex items-start gap-3 text-xs text-slate-600 dark:text-slate-300">
        <ShieldCheck className="w-4 h-4 text-[#0D9488] dark:text-teal-400 shrink-0 mt-0.5" />
        <span>
          {t(
            'অ্যাডমিন নির্ধারিত ৩টি মডেল টেস্টের প্রতিটি একজন শিক্ষার্থী সর্বোচ্চ ১ বার দিতে পারবেন। অসম্পূর্ণ সেশন সময় থাকা পর্যন্ত পুনরায় চালু করা যাবে, কিন্তু একবার সাবমিট হলে কেবল ফলাফল দেখা যাবে।',
            'Each of the 3 designated Model Tests is locked to 1 attempt per student. An in-progress session resumes until its server deadline; once submitted, only result review is permitted.'
          )}
        </span>
      </div>

      {launchError && (
        <div
          role="alert"
          className="rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-4 py-3 text-xs sm:text-sm text-rose-800 dark:text-rose-200 font-semibold flex items-center gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          <span>{launchError}</span>
        </div>
      )}

      {displayedExams.length === 0 && (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-7 sm:p-10 text-center shadow-xs space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center mx-auto shadow-sm">
            {eligibleResult.reason === 'SUBSCRIPTION_REQUIRED' ? (
              <Crown className="w-7 h-7" />
            ) : (
              <Sparkles className="w-7 h-7" />
            )}
          </div>

          <div className="space-y-2 max-w-xl mx-auto">
            <h2 className="text-xl sm:text-2xl font-black text-[#102A43] dark:text-white">
              {eligibleResult.reason === 'SUBSCRIPTION_REQUIRED'
                ? t('প্রো সাবস্ক্রিপশন প্রয়োজন', 'Pro Subscription Required')
                : t('কোনো নির্ধারিত মডেল টেস্ট এখন লাইভ নেই', 'No Designated Model Tests Live Yet')}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {language === 'bn'
                ? eligibleResult.messageBn ||
                  'বর্তমানে কোনো সক্রিয় ৬০ মিনিটের পূর্ণাঙ্গ মডেল টেস্ট চালু নেই।'
                : eligibleResult.messageEn ||
                  'No active 60-minute full mock test is currently available.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            {eligibleResult.reason === 'SUBSCRIPTION_REQUIRED' && (
              <button
                type="button"
                onClick={() => openSubscriptionModal(packages[0]?.id)}
                className="px-6 py-3 rounded-xl bg-[#D4AF37] hover:bg-[#b89528] text-[#102A43] font-black text-xs sm:text-sm shadow-sm transition cursor-pointer flex items-center gap-2 min-h-[44px]"
              >
                <Crown className="w-4 h-4" />
                <span>{t('সাবস্ক্রিপশন প্যাকেজ দেখুন', 'View Subscription Plans')}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setActiveScreen('dashboard')}
              className="px-5 py-3 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-white font-bold text-xs sm:text-sm transition cursor-pointer flex items-center gap-2 min-h-[44px]"
            >
              <ArrowLeft className="w-4 h-4 text-[#D4AF37]" />
              <span>{t('ড্যাশবোর্ডে ফিরে যান', 'Return to Dashboard')}</span>
            </button>
          </div>
        </div>
      )}

      {displayedExams.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {displayedExams.map((exam, idx) => {
            const takenResult = userTakenExamMap.get(exam.id);
            const isCompleted = Boolean(takenResult);
            const isDesignated = isDesignatedFixedModelTest(exam);
            const liveDisplay = getModelTestLiveStatusDisplay(exam, language);
            const isStartingThis = startingExamId === exam.id;
            const totalQuestionCount = exam.questionIds?.length || 100;
            const launchCheck = hasExamLaunchAccess(packageAccess, exam, trialModelTestStatus);
            const isTrialSelected = Boolean(
              packageAccess.isTrialAccess && trialModelTestStatus?.selectedExamIds.includes(exam.id)
            );
            const isInProgressTrial = trialModelTestStatus?.inProgressExamId === exam.id;

            return (
              <div
                key={exam.id}
                className={`p-6 rounded-3xl border transition flex flex-col justify-between ${
                  isCompleted
                    ? 'bg-emerald-50/20 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/60 shadow-xs'
                    : 'bg-white dark:bg-slate-900 border-[#D4AF37]/60 shadow-sm hover:border-[#D4AF37]'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3 text-[11px]">
                    <div className="flex items-center gap-2 font-bold">
                      <span className="uppercase tracking-wider text-[#102A43] dark:text-[#D4AF37] tabular-nums">
                        {isTrialSelected
                          ? t('ফ্রি মডেল টেস্ট', 'Free Model Test')
                          : t(`মডেল টেস্ট ০${idx + 1}`, `Model Test 0${idx + 1}`)}
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      {isCompleted ? (
                        <span className="text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{t('সম্পন্ন (১/১)', 'Attempted (1/1)')}</span>
                        </span>
                      ) : (
                        <span className="text-emerald-700 dark:text-emerald-400">
                          {liveDisplay.statusText}
                        </span>
                      )}
                    </div>

                    <span className="text-xs font-mono tabular-nums font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-[#D4AF37]" />
                      <span>
                        {exam.durationMinutes} {t('মিনিট', 'mins')}
                      </span>
                    </span>
                  </div>

                  <h2 className="text-lg font-extrabold text-[#102A43] dark:text-white mb-1.5">
                    {language === 'bn' ? exam.titleBn : exam.titleEn}
                  </h2>

                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-3 line-clamp-2">
                    {language === 'bn' ? exam.descriptionBn : exam.descriptionEn}
                  </p>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-3 tabular-nums">
                    <span>{totalQuestionCount} {t('প্রশ্ন', 'MCQs')}</span>
                    <span aria-hidden="true">·</span>
                    <span>+{exam.positiveMarkRatio ?? 1} / -{exam.negativeMarkRatio ?? 0.25}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t(`পাস ${exam.passThresholdPercentage ?? 50}%`, `Pass ${exam.passThresholdPercentage ?? 50}%`)}</span>
                  </div>

                  {liveDisplay.dateLineText && (
                    <div className="mb-3 inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      <Calendar className="w-3.5 h-3.5 text-[#102A43] dark:text-[#D4AF37] shrink-0" />
                      <span>{liveDisplay.dateLineText}</span>
                    </div>
                  )}

                  {isCompleted && takenResult && (
                    <div className="p-3 rounded-2xl bg-white dark:bg-slate-800 border border-emerald-200 dark:border-emerald-800/60 mb-4 text-xs flex items-center justify-between">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block text-[11px]">
                          {t('আপনার অর্জিত স্কোর:', 'Your Final Score:')}
                        </span>
                        <strong className="text-emerald-800 dark:text-emerald-300 font-mono tabular-nums text-sm">
                          {takenResult.finalScore} / {takenResult.totalQuestions} ({takenResult.percentage}%)
                        </strong>
                      </div>
                      <span
                        className={`font-bold text-[11px] ${
                          takenResult.passed ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {takenResult.passed ? t('উত্তীর্ণ (PASSED)', 'PASSED') : t('পর্যালোচনা', 'REVIEW')}
                      </span>
                    </div>
                  )}
                </div>

                <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-semibold flex items-center gap-1.5">
                    {isCompleted && isDesignated ? (
                      <>
                        <Lock className="w-3.5 h-3.5 text-slate-400" />
                        <span>{t('১ বার অংশগ্রহণ সম্পন্ন', '1-Attempt Completed')}</span>
                      </>
                    ) : (
                      <span>{t(`${QUESTIONS_PER_PAGE} প্রশ্ন/পেজ`, `${QUESTIONS_PER_PAGE} MCQs/page`)}</span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {isCompleted && takenResult && (
                      <button
                        type="button"
                        onClick={() => viewResult(takenResult.id)}
                        className="px-4 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37]/40 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer min-h-[40px]"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>{t('ফলাফল দেখুন', 'View Result')}</span>
                      </button>
                    )}

                    {(!isCompleted || (isVerifiedAdmin && !isDesignated)) && (
                      launchCheck.allowed || isVerifiedAdmin ? (
                        <button
                          type="button"
                          disabled={Boolean(startingExamId)}
                          onClick={() => handleStartExam(exam.id)}
                          className="px-4 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37]/40 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-60 min-h-[40px]"
                        >
                          {isCompleted ? <RefreshCw className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                          <span>
                            {isStartingThis
                              ? t('শুরু হচ্ছে...', 'Starting...')
                              : isInProgressTrial
                                ? t('চলমান পরীক্ষা চালান', 'Resume Exam')
                                : t('পরীক্ষা শুরু করুন', 'Start Exam')}
                          </span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openSubscriptionModal(packages[0]?.id)}
                          className="px-4 py-2 rounded-xl bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-700 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer min-h-[40px]"
                        >
                          <Crown className="w-3.5 h-3.5" />
                          <span>{t('প্ল্যান আপগ্রেড', 'Upgrade to Unlock')}</span>
                        </button>
                      )
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
