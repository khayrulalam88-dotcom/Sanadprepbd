import React, { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { getEligibleFullMockExams } from '../lib/fullMockSelection';
import { getModelTestLiveStatusDisplay } from '../lib/dateTimeDhaka';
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
  Calendar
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
    hasCapability
  } = useApp();

  const [startingExamId, setStartingExamId] = useState<string | null>(null);
  const [launchError, setLaunchError] = useState<string | null>(null);

  const canAccessFullMocks = hasCapability('fullMock');

  const userTakenExamMap = useMemo(() => {
    const map = new Map<string, (typeof examResults)[0]>();
    examResults.forEach(r => map.set(r.examId, r));
    return map;
  }, [examResults]);

  const eligibleResult = useMemo(() => {
    return getEligibleFullMockExams({
      exams: exams.filter(e => !e.isDeleted),
      isSubscriptionActive: canAccessFullMocks,
      isVerifiedAdmin
    });
  }, [exams, canAccessFullMocks, isVerifiedAdmin]);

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
            onClick={() => setActiveScreen('dashboard')}
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-[#102A43] dark:hover:text-[#D4AF37] transition mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('ড্যাশবোর্ডে ফিরে যান', 'Back to Dashboard')}</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-[#B48A1E] dark:text-[#D4AF37] uppercase tracking-wider">
              {t('সক্রিয় পূর্ণাঙ্গ মডেল টেস্ট তালিকা', 'Active Full Mock Exam List')}
            </span>
          </div>

          <h1 className="text-2xl sm:text-3xl font-black text-[#102A43] dark:text-white tracking-tight mt-2">
            {t('৬০ মিনিটের পূর্ণাঙ্গ মডেল টেস্ট সমূহ', '60-Minute Full Mock Model Tests')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            {t(
              'অ্যাডমিন কর্তৃক সক্রিয়কৃত প্রকাশিত পূর্ণাঙ্গ মডেল টেস্টসমূহ থেকে আপনার পছন্দের পরীক্ষা শুরু করুন।',
              'Choose any active, published full mock examination below.'
            )}
          </p>
        </div>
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

      {eligibleResult.exams.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border-2 border-slate-200 dark:border-slate-800 p-8 sm:p-12 text-center shadow-xs space-y-5">
          <div className="w-16 h-16 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center mx-auto shadow-sm">
            {eligibleResult.reason === 'SUBSCRIPTION_REQUIRED' ? (
              <Crown className="w-8 h-8" />
            ) : (
              <Sparkles className="w-8 h-8" />
            )}
          </div>

          <div className="space-y-2 max-w-xl mx-auto">
            <h2 className="text-xl sm:text-2xl font-black text-[#102A43] dark:text-white">
              {eligibleResult.reason === 'SUBSCRIPTION_REQUIRED'
                ? t('প্রো সাবস্ক্রিপশন প্রয়োজন', 'Pro Subscription Required')
                : t('কোনো সক্রিয় পূর্ণাঙ্গ মডেল টেস্ট নেই', 'No Active Full Mock Tests Available')}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {language === 'bn'
                ? eligibleResult.messageBn ||
                  'বর্তমানে কোনো সক্রিয় ৬০ মিনিটের পূর্ণাঙ্গ মডেল টেস্ট চালু নেই।'
                : eligibleResult.messageEn ||
                  'No active 60-minute full mock test is currently available.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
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
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {eligibleResult.exams.map(exam => {
            const takenResult = userTakenExamMap.get(exam.id);
            const isCompleted = Boolean(takenResult);
            const liveDisplay = getModelTestLiveStatusDisplay(exam, language);
            const isStartingThis = startingExamId === exam.id;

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
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-[#102A43] text-[#D4AF37]">
                        BAR SPECIAL MOCK
                      </span>

                      {isCompleted ? (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                          <span>{t('সম্পন্ন', 'Completed')}</span>
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400" />
                          <span>{liveDisplay.statusText}</span>
                        </span>
                      )}
                    </div>

                    <span className="text-xs font-mono tabular-nums font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700">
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

                  {liveDisplay.dateLineText && (
                    <div className="mb-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      <Calendar className="w-3.5 h-3.5 text-[#102A43] dark:text-[#D4AF37] shrink-0" />
                      <span>{liveDisplay.dateLineText}</span>
                    </div>
                  )}

                  {isCompleted && takenResult && (
                    <div className="p-3 rounded-2xl bg-white dark:bg-slate-800 border border-emerald-200 dark:border-emerald-800/60 mb-4 text-xs flex items-center justify-between">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block text-[11px]">
                          {t('আপনার সর্বশেষ স্কোর:', 'Your Latest Score:')}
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

                <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-600 dark:text-slate-400 font-semibold flex items-center gap-3 tabular-nums">
                    <span>
                      -{exam.negativeMarkRatio} {t('নেগেটিভ', 'Negative')}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {isCompleted && takenResult && (
                      <button
                        type="button"
                        onClick={() => viewResult(takenResult.id)}
                        className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer min-h-[40px]"
                      >
                        <FileText className="w-3.5 h-3.5 text-[#102A43] dark:text-[#D4AF37]" />
                        <span>{t('ফলাফল দেখুন', 'View Result')}</span>
                      </button>
                    )}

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
                          : isCompleted
                            ? t('পুনরায় শুরু করুন', 'Start Again')
                            : t('পরীক্ষা শুরু করুন', 'Start Exam')}
                      </span>
                    </button>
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
