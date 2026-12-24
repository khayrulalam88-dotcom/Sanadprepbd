import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, ClipboardCheck, Heart, History, Layers } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiGetPyqPracticeHistory } from '../lib/api';
import { isDemoFullMockExam } from '../lib/fullMockSelection';
import type { PreviousYearPracticeAttempt } from '../types';
import { computeExamStats, computePracticeStats } from '../utils/studyAnalytics';

export const McqDashboardView: React.FC = () => {
  const {
    t,
    exams,
    examResults,
    setActiveScreen,
    startPreviousYearPractice,
    activeSubscription,
    complimentaryAccess,
    trialModelTestStatus,
    calculateDaysRemaining,
    overallPracticeProgress,
    answeredQuestions,
    favouriteQuestionIds,
    hasCapability,
    isProSubscribed,
    packageAccess
  } = useApp();

  const [pyqAttempts, setPyqAttempts] = useState<PreviousYearPracticeAttempt[]>([]);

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
      </div>

      {/* 5 Core MCQ Feature Modules */}
      <section className="grid grid-cols-1 sm:grid-cols-6 gap-3 sm:gap-4">
        {[
          {
            screen: 'subjects' as const,
            icon: Layers,
            bn: 'বিষয়ভিত্তিক অনুশীলন',
            en: 'Subject-wise Practice',
            subBn: isFreeAccount ? 'CPC ও SRA ফ্রি · ৫টি পেইড' : '৭টি আইনে বিষয়ভিত্তিক অনুশীলন',
            subEn: isFreeAccount ? 'CPC & SRA free · 5 Paid' : 'All 7 core law acts'
          },
          {
            screen: 'previous_year_practice' as const,
            icon: BookOpen,
            bn: 'বিগত বছরের প্রশ্ন',
            en: 'Previous Year Questions',
            subBn: `সাল ও বিষয় অনুযায়ী প্রশ্ন · ${practiceStats.pyqAttemptsCount} সেট অনুশীলিত`,
            subEn: `By year and subject · ${practiceStats.pyqAttemptsCount} sets practiced`
          },
          {
            screen: 'tests' as const,
            icon: ClipboardCheck,
            bn: 'Model Test',
            en: 'Model Test',
            subBn: isFreeAccount ? `ফ্রি কোটা: ${freeRemaining}/${freeMax} বাকি` : '৬০ মিনিটের পূর্ণাঙ্গ পরীক্ষা',
            subEn: isFreeAccount ? `${freeRemaining}/${freeMax} free remaining` : '60-min timed mock exams'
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
          const isPracticeModule = tile.screen === 'subjects' || tile.screen === 'previous_year_practice';
          return (
            <button
              key={tile.screen}
              type="button"
              onClick={() => {
                if (tile.screen === 'previous_year_practice') startPreviousYearPractice('all');
                else setActiveScreen(tile.screen);
              }}
              className={`rounded-2xl border transition flex flex-col justify-between gap-3 text-left cursor-pointer min-w-0 ${isPracticeModule
                ? 'sm:col-span-3 min-h-[148px] sm:min-h-[160px] p-4 sm:p-5 bg-gradient-to-br from-[#102A43] to-[#174E4A] border-[#305A5D] text-white shadow-sm hover:shadow-md hover:border-[#D4AF37]'
                : 'sm:col-span-2 p-4 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-[#102A43] dark:hover:border-[#D4AF37]/70'}`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className={`rounded-xl flex items-center justify-center shrink-0 ${isPracticeModule ? 'w-11 h-11 bg-white/10 text-teal-200' : 'w-10 h-10 bg-slate-100 dark:bg-slate-800 text-[#102A43] dark:text-[#D4AF37]'}`}>
                  <Icon className="w-5 h-5" />
                </div>
                <ArrowRight className={`w-4 h-4 ${isPracticeModule ? 'text-[#D4AF37]' : 'text-slate-400'}`} />
              </div>
              <div className="min-w-0">
                <h2 className={`font-black leading-snug ${isPracticeModule ? 'text-base sm:text-xl text-white' : 'text-sm text-[#102A43] dark:text-white'}`}>
                  {t(tile.bn, tile.en)}
                </h2>
                <p className={`mt-1 tabular-nums ${isPracticeModule ? 'text-xs sm:text-sm text-slate-200' : 'text-[11px] text-slate-500 dark:text-slate-400'}`}>
                  {t(tile.subBn, tile.subEn)}
                </p>
              </div>
            </button>
          );
        })}
      </section>
    </div>
  );
};
