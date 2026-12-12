import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Compass,
  FileText,
  Flame,
  History,
  Layers,
  Play,
  Target,
  XCircle
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiGetPyqPracticeHistory } from '../lib/api';
import { formatModelTestScheduledDateDhaka } from '../lib/dateTimeDhaka';
import type { AnsweredQuestionRecord, PreviousYearPracticeAttempt } from '../types';
import {
  calculateStudyStreak,
  computeExamStats,
  computePracticeStats
} from '../utils/studyAnalytics';

type HistoryTab = 'all' | 'exams' | 'practice' | 'pyq';

export const HistoryView: React.FC = () => {
  const {
    language,
    t,
    subjects,
    examResults,
    answeredQuestions,
    overallPracticeProgress,
    favouriteQuestionIds,
    isLoggedIn,
    hasCapability,
    viewResult,
    setActiveScreen,
    startSubjectPractice
  } = useApp();

  const [activeTab, setActiveTab] = useState<HistoryTab>('all');
  const [pyqAttempts, setPyqAttempts] = useState<PreviousYearPracticeAttempt[]>([]);
  const [loadingPyq, setLoadingPyq] = useState<boolean>(false);

  const canPyq = isLoggedIn && hasCapability('pyqPractice');

  useEffect(() => {
    if (!canPyq) {
      setPyqAttempts([]);
      return;
    }
    let cancelled = false;
    setLoadingPyq(true);
    apiGetPyqPracticeHistory('all')
      .then(res => {
        if (!cancelled && res.ok && res.data?.attempts) {
          setPyqAttempts(res.data.attempts);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPyq(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canPyq]);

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

  const subjectLookup = useMemo(() => new Map(subjects.map(s => [s.id, s])), [subjects]);

  const subjectPracticeBreakdown = useMemo(() => {
    const map = new Map<string, { total: number; correct: number; lastAt: string }>();
    for (const rec of Object.values(answeredQuestions) as AnsweredQuestionRecord[]) {
      if (!rec?.subjectId) continue;
      const cur = map.get(rec.subjectId) || { total: 0, correct: 0, lastAt: '' };
      cur.total += 1;
      if (rec.isCorrect) cur.correct += 1;
      if (rec.timestamp && (!cur.lastAt || rec.timestamp > cur.lastAt)) {
        cur.lastAt = rec.timestamp;
      }
      map.set(rec.subjectId, cur);
    }
    return subjects
      .map(sub => {
        const stat = map.get(sub.id) || { total: 0, correct: 0, lastAt: '' };
        const accuracy = stat.total > 0 ? Math.round((stat.correct / stat.total) * 100) : 0;
        return { subject: sub, ...stat, accuracy };
      })
      .filter(entry => entry.total > 0);
  }, [answeredQuestions, subjects]);

  const recentPracticeRecords = useMemo(() => {
    return (Object.values(answeredQuestions) as AnsweredQuestionRecord[])
      .filter(r => r && r.questionId && r.timestamp)
      .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
      .slice(0, 12);
  }, [answeredQuestions]);

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-16">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-xs font-bold text-[#B48A1E] dark:text-[#D4AF37] uppercase tracking-wider">
            Sanad Prep BD · {t('অধ্যয়ন ও ফলাফল ইতিহাস', 'Performance & Practice Archive')}
          </span>
          <h1 className="text-2xl sm:text-3xl font-black text-[#102A43] dark:text-white tracking-tight mt-1">
            {t('পরীক্ষা, অনুশীলন ও স্টাডি স্ট্রিক ইতিহাস', 'Exam, Practice & Study Streak History')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            {t(
              'মডেল টেস্ট ফলাফল, বিষয়ভিত্তিক অনুশীলন, বিগত বছরের প্রশ্ন (PYQ) ও ঢাকা সময়ভিত্তিক ধারাবাহিকতা',
              'Separate tracking for Model Tests, Subject Practice, Previous Year Questions (PYQ), and Asia/Dhaka Study Streaks.'
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setActiveScreen('tests')}
          className="px-5 py-2.5 bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] rounded-xl font-bold text-xs sm:text-sm flex items-center gap-1.5 transition shadow-sm cursor-pointer min-h-[44px] self-start sm:self-auto"
        >
          <Play className="w-3.5 h-3.5 fill-current" />
          <span>{t('নতুন পরীক্ষা দিন', 'Take a Mock Test')}</span>
        </button>
      </div>

      {/* Study Streak & Exam vs Practice Summary Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-950/50 text-amber-600 dark:text-[#D4AF37] flex items-center justify-center shrink-0">
              <Flame className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
                {t('অধ্যয়ন ধারা (ঢাকা)', 'Study Streak')}
              </p>
              <p className="text-xl font-black text-[#102A43] dark:text-white tabular-nums">
                {streakSummary.currentStreakDays} {t('দিন', 'd')}
                <span className="text-xs font-normal text-slate-400 ml-1.5">
                  ({t('সর্বোচ্চ', 'Best')} {streakSummary.longestStreakDays})
                </span>
              </p>
            </div>
          </div>
          <span className="text-xs font-mono font-bold text-slate-500 dark:text-slate-400 tabular-nums">
            {streakSummary.totalActiveDays} {t('সক্রিয় দিন', 'active')}
          </span>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#102A43] dark:text-[#D4AF37] flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
                {t('মডেল টেস্ট (Exam)', 'Model Tests')}
              </p>
              <p className="text-xl font-black text-[#102A43] dark:text-white tabular-nums">
                {examStats.totalExams} · {examStats.avgScoreMarks} {t('গড়', 'avg')}
              </p>
            </div>
          </div>
          <span className="text-xs font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {examStats.mcqAccuracyPercent}% {t('সঠিক', 'acc')}
          </span>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/40 text-[#0D9488] dark:text-teal-400 flex items-center justify-center shrink-0">
              <Target className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
                {t('অনুশীলন ও PYQ', 'Practice & PYQ')}
              </p>
              <p className="text-xl font-black text-[#102A43] dark:text-white tabular-nums">
                {practiceStats.uniqueQuestionsPracticed} {t('প্রশ্ন', 'Q')} · {practiceStats.pyqAttemptsCount} PYQ
              </p>
            </div>
          </div>
          <span className="text-xs font-mono font-bold text-[#0D9488] dark:text-teal-400 tabular-nums">
            {practiceStats.practiceAccuracyPercent}% {t('সঠিক', 'acc')}
          </span>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-slate-900 p-2 rounded-2xl border border-slate-200 dark:border-slate-800">
        {(
          [
            { id: 'all', icon: History, labelBn: 'সকল ইতিহাস', labelEn: 'All Activity' },
            { id: 'exams', icon: FileText, labelBn: `মডেল টেস্ট (${examResults.length})`, labelEn: `Model Tests (${examResults.length})` },
            { id: 'practice', icon: BookOpen, labelBn: `বিষয় অনুশীলন (${practiceStats.uniqueQuestionsPracticed})`, labelEn: `Subject Practice (${practiceStats.uniqueQuestionsPracticed})` },
            { id: 'pyq', icon: Layers, labelBn: `বিগত বছর PYQ (${pyqAttempts.length})`, labelEn: `PYQ Practice (${pyqAttempts.length})` }
          ] as const
        ).map(tab => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer tabular-nums ${
                active
                  ? 'bg-[#102A43] dark:bg-[#D4AF37] text-[#D4AF37] dark:text-[#102A43]'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{language === 'bn' ? tab.labelBn : tab.labelEn}</span>
            </button>
          );
        })}
      </div>

      {/* SECTION 1: MODEL TEST RESULTS */}
      {(activeTab === 'all' || activeTab === 'exams') && (
        <section className="space-y-3">
          <h2 className="text-base font-black text-[#102A43] dark:text-white flex items-center gap-2">
            <FileText className="w-4 h-4 text-[#D4AF37]" />
            <span>{t('মডেল টেস্ট ফলাফল ইতিহাস', 'Model Test Submission History')}</span>
          </h2>

          {examResults.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 text-center">
              <p className="text-sm font-bold text-[#102A43] dark:text-white mb-1">
                {t('এখনো কোনো পরীক্ষার ইতিহাস নেই', 'No Exam Attempts Recorded Yet')}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
                {t(
                  'আপনার প্রথম ৬০ মিনিটের মডেল টেস্ট শুরু করে স্কোরিং পর্যালোচনা দেখুন।',
                  'Take your first 60-minute Bar Council mock exam to track real scores.'
                )}
              </p>
              <button
                type="button"
                onClick={() => setActiveScreen('tests')}
                className="px-5 py-2.5 bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs rounded-xl transition cursor-pointer"
              >
                {t('মডেল টেস্ট দেখুন', 'Browse Mock Exams')}
              </button>
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
              {examResults.map(result => {
                const timeMins = Math.floor(result.timeSpentSeconds / 60);
                return (
                  <div
                    key={result.id}
                    className="p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-5 hover:bg-slate-50/70 dark:hover:bg-slate-800/50 transition"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2 mb-2">
                        <span
                          className={`text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-md ${
                            result.passed !== undefined
                              ? result.passed
                                ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                                : 'bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-300'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {result.passed !== undefined
                            ? result.passed
                              ? t('পাস (PASSED)', 'PASSED')
                              : t('ফেল (FAILED)', 'FAILED')
                            : t('সম্পন্ন', 'COMPLETED')}
                        </span>

                        <span className="text-xs text-slate-400 dark:text-slate-500 flex items-center gap-1 tabular-nums">
                          <Calendar className="w-3.5 h-3.5" />
                          <span>{formatModelTestScheduledDateDhaka(result.submittedAt, language) || new Date(result.submittedAt).toLocaleDateString()}</span>
                        </span>

                        <span className="text-xs text-slate-400 dark:text-slate-500 flex items-center gap-1 tabular-nums">
                          <Clock className="w-3.5 h-3.5" />
                          <span>{timeMins} {t('মিনিট', 'mins')}</span>
                        </span>
                      </div>

                      <h3 className="text-base sm:text-lg font-bold text-[#102A43] dark:text-white mb-1">
                        {language === 'bn' ? result.examTitleBn : result.examTitleEn}
                      </h3>

                      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>
                          {t('সঠিক:', 'Correct:')} <strong className="text-emerald-700 dark:text-emerald-400">{result.correctAnswersCount}</strong>
                        </span>
                        <span>
                          {t('ভুল:', 'Incorrect:')} <strong className="text-rose-600 dark:text-rose-400">{result.incorrectAnswersCount}</strong>
                        </span>
                        <span>
                          {t('অনুত্তর:', 'Skipped:')} <strong className="dark:text-slate-200">{result.unansweredCount}</strong>
                        </span>
                        <span>{t('পজিটিভ:', 'Positive:')} +{result.positiveMarks.toFixed(2)}</span>
                        <span>{t('কর্তন:', 'Deduction:')} -{result.negativeMarks.toFixed(2)}</span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between md:justify-end gap-5 shrink-0 pt-3 md:pt-0 border-t md:border-t-0 border-slate-100 dark:border-slate-800">
                      <div className="text-right">
                        <span className="text-[11px] text-slate-400 uppercase font-semibold block">
                          {t('চূড়ান্ত স্কোর', 'Final Score')}
                        </span>
                        <span className="text-2xl font-black text-[#102A43] dark:text-white font-mono tabular-nums">
                          {result.finalScore}{' '}
                          <span className="text-xs text-slate-400 font-normal">/ {result.totalQuestions}</span>
                        </span>
                        <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 block tabular-nums">
                          {result.percentage}%
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => viewResult(result.id)}
                        className="px-4 py-2.5 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs sm:text-sm flex items-center gap-1.5 transition shadow-xs cursor-pointer min-h-[44px]"
                      >
                        <span>{t('রিভিউ দেখুন', 'View Review')}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* SECTION 2: SUBJECT PRACTICE PROGRESS & RECENT PRACTICE LOG */}
      {(activeTab === 'all' || activeTab === 'practice') && (
        <section className="space-y-4">
          <h2 className="text-base font-black text-[#102A43] dark:text-white flex items-center gap-2">
            <Compass className="w-4 h-4 text-[#0D9488]" />
            <span>{t('বিষয়ভিত্তিক অনুশীলন পরিসংখ্যান', 'Subject Practice Progress')}</span>
          </h2>

          {subjectPracticeBreakdown.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 text-center">
              <p className="text-sm font-bold text-[#102A43] dark:text-white mb-1">
                {t('এখনো বিষয়ভিত্তিক অনুশীলনের রেকর্ড নেই', 'No Subject Practice Recorded Yet')}
              </p>
              <button
                type="button"
                onClick={() => setActiveScreen('subjects')}
                className="mt-3 px-5 py-2.5 bg-[#102A43] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs rounded-xl cursor-pointer"
              >
                {t('বিষয়ভিত্তিক অনুশীলন শুরু করুন', 'Start Subject Practice')}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {subjectPracticeBreakdown.map(({ subject, total, correct, accuracy }) => (
                  <div
                    key={subject.id}
                    className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="font-mono font-bold text-[#0D9488] dark:text-teal-400">
                          {subject.code}
                        </span>
                        <span className="font-mono font-bold text-slate-600 dark:text-slate-300 tabular-nums">
                          {accuracy}% {t('সঠিক', 'acc')}
                        </span>
                      </div>
                      <h3 className="text-sm font-bold text-[#102A43] dark:text-white line-clamp-1">
                        {language === 'bn' ? subject.nameBn : subject.nameEn}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                        {correct}/{total} {t('টি সঠিক উত্তর', 'correct answers')}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => startSubjectPractice(subject.id)}
                      className="text-xs font-bold text-[#102A43] dark:text-[#D4AF37] hover:underline flex items-center gap-1 cursor-pointer self-start"
                    >
                      <span>{t('পুনরায় অনুশীলন', 'Continue Practice')}</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>

              {recentPracticeRecords.length > 0 && (
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                  <p className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                    {t('সাম্প্রতিক অনুশীলনকৃত প্রশ্ন', 'Recent Practiced Items')}
                  </p>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {recentPracticeRecords.map(rec => {
                      const sub = subjectLookup.get(rec.subjectId);
                      return (
                        <div key={`${rec.questionId}_${rec.timestamp}`} className="py-2 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2 min-w-0">
                            {rec.isCorrect ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                            ) : (
                              <XCircle className="w-4 h-4 text-rose-500 shrink-0" />
                            )}
                            <span className="font-semibold text-[#102A43] dark:text-slate-100 truncate">
                              {sub ? (language === 'bn' ? sub.nameBn : sub.nameEn) : rec.subjectId}
                            </span>
                            {rec.legalReference && (
                              <span className="text-slate-400 font-mono truncate hidden sm:inline">
                                · {rec.legalReference}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-400 font-mono tabular-nums shrink-0">
                            {formatModelTestScheduledDateDhaka(rec.timestamp, language) || new Date(rec.timestamp).toLocaleDateString()}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* SECTION 3: PREVIOUS YEAR QUESTION (PYQ) PRACTICE HISTORY */}
      {(activeTab === 'all' || activeTab === 'pyq') && (
        <section className="space-y-3">
          <h2 className="text-base font-black text-[#102A43] dark:text-white flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#D4AF37]" />
            <span>{t('বিগত বছরের প্রশ্ন (PYQ) অনুশীলন ইতিহাস', 'Previous Year Questions (PYQ) History')}</span>
          </h2>

          {loadingPyq ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 text-center text-xs text-slate-500">
              {t('PYQ ইতিহাস লোড হচ্ছে...', 'Loading PYQ attempts...')}
            </div>
          ) : pyqAttempts.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 text-center">
              <p className="text-sm font-bold text-[#102A43] dark:text-white mb-1">
                {t('এখনো কোনো PYQ অনুশীলন সম্পন্ন হয়নি', 'No PYQ Practice Attempts Yet')}
              </p>
              <button
                type="button"
                onClick={() => setActiveScreen('previous_year_practice')}
                className="mt-3 px-5 py-2.5 bg-[#102A43] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs rounded-xl cursor-pointer"
              >
                {t('PYQ অনুশীলন শুরু করুন', 'Start PYQ Practice')}
              </button>
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
              {pyqAttempts.map(attempt => (
                <div key={attempt.id} className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-bold text-[#102A43] dark:text-[#D4AF37]">
                        {language === 'bn'
                          ? attempt.subjectNameBn || attempt.subjectId
                          : attempt.subjectNameEn || attempt.subjectId}
                      </span>
                      {attempt.years && attempt.years.length > 0 && (
                        <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          · {attempt.years.join(', ')}
                        </span>
                      )}
                      <span className="text-slate-400 font-mono tabular-nums">
                        · {formatModelTestScheduledDateDhaka(attempt.submittedAt, language) || new Date(attempt.submittedAt).toLocaleDateString()}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>{t('সঠিক:', 'Correct:')} <strong className="text-emerald-600 dark:text-emerald-400">{attempt.correctCount}</strong></span>
                      <span>{t('ভুল:', 'Wrong:')} <strong className="text-rose-600 dark:text-rose-400">{attempt.incorrectCount}</strong></span>
                      <span>{t('অনুত্তর:', 'Skipped:')} {attempt.unansweredCount}</span>
                    </div>
                  </div>

                  <div className="text-right shrink-0 tabular-nums">
                    <span className="text-lg font-black text-[#102A43] dark:text-white font-mono">
                      {attempt.netScore} / {attempt.totalQuestions}
                    </span>
                    <span className="block text-xs font-bold text-[#0D9488] dark:text-teal-400">
                      {Math.round(attempt.accuracyPercentage)}% {t('সঠিক', 'accuracy')}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
