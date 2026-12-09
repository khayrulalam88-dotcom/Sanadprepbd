import React, { useState } from 'react';
import { useApp } from '../context/AppContext';
import { 
  CheckCircle2, 
  XCircle, 
  AlertCircle, 
  HelpCircle, 
  RotateCcw, 
  Award, 
  Clock, 
  BookOpen, 
  ChevronDown, 
  ChevronUp, 
  ArrowLeft,
  Check,
  X,
  Minus,
  Sparkles,
  Share2,
  Heart
} from 'lucide-react';
import { formatSecondsToTime } from '../utils/scoring';

export const ResultsScreen: React.FC = () => {
  const { 
    language, 
    t, 
    activeResult, 
    setActiveScreen, 
    startExam, 
    subjects,
    favouriteQuestionIds,
    toggleFavourite
  } = useApp();

  const [filter, setFilter] = useState<'all' | 'correct' | 'incorrect' | 'unanswered'>('all');
  const [expandedExplanations, setExpandedExplanations] = useState<Record<string, boolean>>({});
  const [togglingFavId, setTogglingFavId] = useState<string | null>(null);
  const [favError, setFavError] = useState<string | null>(null);

  const handleToggleFav = async (questionId: string) => {
    if (togglingFavId) return;
    setFavError(null);
    setTogglingFavId(questionId);
    try {
      const res = await toggleFavourite(questionId);
      if (!res.success && res.error) {
        setFavError(res.error);
      }
    } finally {
      setTogglingFavId(null);
    }
  };

  if (!activeResult) {
    return (
      <div className="text-center py-20">
        <p className="text-slate-600 dark:text-slate-300 mb-4">{t('কোনো পরীক্ষার ফলাফল পাওয়া যায়নি।', 'No result found.')}</p>
        <button
          onClick={() => setActiveScreen('dashboard')}
          className="px-4 py-2 bg-emerald-600 text-white rounded-xl font-bold cursor-pointer"
        >
          {t('ড্যাশবোর্ডে ফিরে যান', 'Back to Dashboard')}
        </button>
      </div>
    );
  }

  const toggleExplanation = (qid: string) => {
    setExpandedExplanations(prev => ({
      ...prev,
      [qid]: !prev[qid]
    }));
  };

  // Filter questions safely
  const resultQuestions = activeResult.questions || [];
  const filteredQuestions = resultQuestions.filter(q => {
    const studentAns = activeResult.answers[q.id];
    if (filter === 'all') return true;
    if (filter === 'correct') return q.correctOptionIndex !== undefined && studentAns === q.correctOptionIndex;
    if (filter === 'incorrect') return studentAns !== undefined && q.correctOptionIndex !== undefined && studentAns !== q.correctOptionIndex;
    if (filter === 'unanswered') return studentAns === undefined;
    return true;
  });

  const optionPrefixesBn = ['ক', 'খ', 'গ', 'ঘ'];
  const optionPrefixesEn = ['A', 'B', 'C', 'D'];

  const timeMinutes = Math.floor(activeResult.timeSpentSeconds / 60);
  const timeSeconds = activeResult.timeSpentSeconds % 60;

  return (
    <div className="max-w-5xl mx-auto space-y-8 pb-16">
      
      {/* Back button */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <button
          onClick={() => setActiveScreen('dashboard')}
          className="inline-flex items-center gap-2 text-xs sm:text-sm font-bold text-slate-600 dark:text-slate-300 hover:text-[#102A43] dark:hover:text-[#D4AF37] transition cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t('ড্যাশবোর্ডে ফিরে যান', 'Back to Dashboard')}</span>
        </button>

        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-[#B48A1E] dark:text-[#D4AF37] uppercase tracking-wider">
            Sanad Prep BD Official Evaluation
          </span>
        </div>
      </div>

      {/* Main Score Hero Card */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
        
        {/* Banner Top */}
        <div className="p-6 sm:p-8 text-white bg-[#102A43] border-b border-[#243B53]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-2 text-[#D4AF37] text-xs font-semibold mb-2">
                <Award className="w-4 h-4" />
                <span>Sanad Prep BD • {t('পরীক্ষার ফলাফল ও মূল্যায়ন পত্র', 'Official Evaluation Sheet')}</span>
              </div>
              <h1 className="text-xl sm:text-2xl font-black tracking-tight text-white">
                {language === 'bn' ? activeResult.examTitleBn : activeResult.examTitleEn}
              </h1>
              <p className="text-xs sm:text-sm text-slate-300 mt-1">
                {t('পরীক্ষার্থী:', 'Candidate:')} <strong className="text-white">{activeResult.studentName}</strong> • {new Date(activeResult.submittedAt).toLocaleString()}
              </p>
            </div>

            {/* Pass / Fail Badge */}
            {activeResult.passed !== undefined && (
              <div className={`px-5 py-2.5 rounded-2xl text-center border font-bold text-sm sm:text-base shrink-0 ${
                activeResult.passed 
                  ? 'bg-emerald-600/30 border-emerald-400 text-emerald-200' 
                  : 'bg-rose-600/30 border-rose-400 text-rose-200'
              }`}>
                <span className="block text-xs font-normal uppercase tracking-wider opacity-90">{t('ফলাফল', 'Result')}</span>
                <span>{activeResult.passed ? t('উত্তীর্ণ (PASSED)', 'PASSED') : t('অনুত্তীর্ণ (FAILED)', 'FAILED')}</span>
              </div>
            )}
          </div>
        </div>

        {/* Score Breakdown Metrics Grid */}
        <div className="p-6 sm:p-8 bg-slate-50/50 dark:bg-slate-900/60">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            
            {/* Final Score */}
            <div className="bg-white dark:bg-slate-800/80 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 block uppercase tracking-wider">{t('চূড়ান্ত প্রাপ্ত স্কোর', 'Final Score')}</span>
              <div className="flex items-baseline gap-1 mt-1">
                <span className={`text-3xl font-extrabold font-mono tabular-nums ${activeResult.finalScore >= 0 ? 'text-slate-900 dark:text-white' : 'text-rose-600 dark:text-rose-400'}`}>
                  {activeResult.finalScore}
                </span>
                <span className="text-xs text-slate-400 font-medium tabular-nums">/ {activeResult.totalQuestions}</span>
              </div>
              <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 mt-1 block tabular-nums">
                {activeResult.percentage}% {t('নম্বর', 'marks')}
              </span>
            </div>

            {/* Correct Answers */}
            <div className="bg-white dark:bg-slate-800/80 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 block uppercase tracking-wider">{t('সঠিক উত্তর (+১.০০)', 'Correct (+1.00)')}</span>
              <div className="flex items-baseline gap-2 mt-1">
                <span className="text-3xl font-extrabold text-emerald-600 dark:text-emerald-400 font-mono tabular-nums">
                  {activeResult.correctAnswersCount}
                </span>
                <CheckCircle2 className="w-5 h-5 text-emerald-500" />
              </div>
              <span className="text-xs text-slate-400 mt-1 block tabular-nums">
                +{activeResult.positiveMarks.toFixed(2)} {t('মার্ক যোগ', 'positive marks')}
              </span>
            </div>

            {/* Incorrect Answers */}
            <div className="bg-white dark:bg-slate-800/80 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 block uppercase tracking-wider">{t('ভুল উত্তর (-০.২৫)', 'Incorrect (-0.25)')}</span>
              <div className="flex items-baseline gap-2 mt-1">
                <span className="text-3xl font-extrabold text-rose-600 dark:text-rose-400 font-mono tabular-nums">
                  {activeResult.incorrectAnswersCount}
                </span>
                <XCircle className="w-5 h-5 text-rose-500" />
              </div>
              <span className="text-xs text-rose-600 dark:text-rose-400 font-semibold mt-1 block tabular-nums">
                -{activeResult.negativeMarks.toFixed(2)} {t('মার্ক কর্তন', 'negative deduction')}
              </span>
            </div>

            {/* Unanswered & Time */}
            <div className="bg-white dark:bg-slate-800/80 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 block uppercase tracking-wider">{t('অনুত্তর ও সময়', 'Unanswered & Time')}</span>
              <div className="flex items-baseline gap-1 mt-1">
                <span className="text-3xl font-extrabold text-slate-700 dark:text-slate-200 font-mono tabular-nums">
                  {activeResult.unansweredCount}
                </span>
                <span className="text-xs text-slate-400 font-medium">{t('টি প্রশ্ন', 'items')}</span>
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400 mt-1 block flex items-center gap-1 tabular-nums">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                <span>{timeMinutes} {t('মি.', 'm')} {timeSeconds} {t('সে.', 's')}</span>
              </span>
            </div>

          </div>

          {/* Negative Marking Formula Callout */}
          <div className="mt-4 p-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono tabular-nums">
              <strong>{t('স্কোরিং সূত্র:', 'Formula:')}</strong> ({activeResult.correctAnswersCount} × 1.0) − ({activeResult.incorrectAnswersCount} × 0.25) = <strong>{activeResult.finalScore}</strong>
            </span>
            {activeResult.passThresholdPercentage && (
              <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                {t('পাস মার্ক ন্যূনতম:', 'Pass Criteria:')} {activeResult.passThresholdPercentage}%
              </span>
            )}
          </div>
        </div>

      </div>

      {/* Subject-Wise Performance Breakdown */}
      {Object.keys(activeResult.subjectWiseScores).length > 0 && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs">
          <h3 className="font-bold text-slate-900 dark:text-white text-base mb-4 flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <span>{t('আইনভিত্তিক ফলাফল বিশ্লেষণ (Subject-Wise Analysis)', 'Subject-Wise Performance Breakdown')}</span>
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {Object.entries(activeResult.subjectWiseScores).map(([subId, stat]) => (
              <div key={subId} className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/60">
                <div className="flex items-center justify-between mb-2 gap-2">
                  <h4 className="font-bold text-xs sm:text-sm text-slate-800 dark:text-slate-100 line-clamp-1">
                    {language === 'bn' ? stat.subjectNameBn : stat.subjectNameEn}
                  </h4>
                  <span className="text-xs font-mono tabular-nums font-bold text-slate-900 dark:text-white bg-white dark:bg-slate-900 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 shrink-0">
                    {stat.score} / {stat.total}
                  </span>
                </div>

                <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">{t('সঠিক:', 'Correct:')} {stat.correct}</span>
                  <span className="text-rose-600 dark:text-rose-400 font-semibold">{t('ভুল:', 'Incorrect:')} {stat.incorrect}</span>
                  <span>{t('বাদ:', 'Skipped:')} {stat.unanswered}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Question-Wise Review Section */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs p-5 sm:p-6 space-y-6">
        
        {/* Review Header & Filters */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
          <div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              {t('প্রশ্নোত্তর বিশদ পর্যালোচনা (Question-by-Question Review)', 'Question-by-Question Review')}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('প্রতিটি প্রশ্নের সঠিক উত্তর ও আইনগত ধারা বিশ্লেষণ করুন', 'Review your answers alongside statutory sections and explanations')}
            </p>
          </div>

          {/* Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs font-bold">
            <button
              onClick={() => setFilter('all')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                filter === 'all' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t('সকল', 'All')} ({resultQuestions.length})
            </button>
            <button
              onClick={() => setFilter('correct')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                filter === 'correct' ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400'
              }`}
            >
              {t('সঠিক', 'Correct')} ({activeResult.correctAnswersCount})
            </button>
            <button
              onClick={() => setFilter('incorrect')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                filter === 'incorrect' ? 'bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-400 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-rose-700 dark:hover:text-rose-400'
              }`}
            >
              {t('ভুল', 'Incorrect')} ({activeResult.incorrectAnswersCount})
            </button>
            <button
              onClick={() => setFilter('unanswered')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                filter === 'unanswered' ? 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t('অনুত্তর', 'Skipped')} ({activeResult.unansweredCount})
            </button>
          </div>
        </div>

        {favError && (
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs font-semibold flex items-center justify-between gap-2">
            <span>{favError}</span>
            <button
              type="button"
              onClick={() => setFavError(null)}
              className="text-amber-800 dark:text-amber-200 hover:text-amber-950 font-bold cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {/* Questions List */}
        <div className="space-y-6">
          {filteredQuestions.map((q, idx) => {
            const studentAns = activeResult.answers[q.id];
            const isCorrect = q.correctOptionIndex !== undefined && studentAns === q.correctOptionIndex;
            const isUnanswered = studentAns === undefined;
            const isExpanded = expandedExplanations[q.id] ?? true; // expanded by default
            const isFavourited = favouriteQuestionIds.has(q.id);

            return (
              <div 
                key={q.id}
                className={`rounded-2xl border p-5 transition ${
                  isCorrect 
                    ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/20 dark:bg-emerald-950/15' 
                    : isUnanswered 
                    ? 'border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-800/40' 
                    : 'border-rose-200 dark:border-rose-800/70 bg-rose-50/20 dark:bg-rose-950/15'
                }`}
              >
                {/* Question Item Header */}
                <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="w-7 h-7 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 font-bold text-xs flex items-center justify-center shrink-0 tabular-nums">
                      {idx + 1}
                    </span>

                    <span className={`px-2 py-0.5 rounded text-[11px] font-bold flex items-center gap-1 ${
                      isCorrect 
                        ? 'bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300' 
                        : isUnanswered 
                        ? 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200' 
                        : 'bg-rose-100 dark:bg-rose-950/80 text-rose-800 dark:text-rose-300'
                    }`}>
                      {isCorrect && <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />}
                      {!isCorrect && !isUnanswered && <X className="w-3 h-3 text-rose-700 dark:text-rose-400" />}
                      {isUnanswered && <Minus className="w-3 h-3 text-slate-600 dark:text-slate-300" />}
                      <span>
                        {isCorrect ? t('সঠিক (+১.০০)', 'Correct (+1.00)') : isUnanswered ? t('অনুত্তর (০.০০)', 'Skipped (0.00)') : t('ভুল (-০.২৫)', 'Incorrect (-0.25)')}
                      </span>
                    </span>

                    {q.examYear && (
                      <span className="text-[10px] font-bold text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 px-2 py-0.5 rounded tabular-nums">
                        {t(`বিগত বছর ${q.examYear}`, `PYQ ${q.examYear}`)}
                      </span>
                    )}
                    {q.legalReference && (
                      <span className="text-[10px] font-mono font-medium text-slate-500 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-2 py-0.5 rounded hidden sm:inline">
                        {q.legalReference}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={togglingFavId === q.id}
                      onClick={() => void handleToggleFav(q.id)}
                      className={`px-2.5 py-1 rounded-lg border text-xs font-bold flex items-center gap-1 transition cursor-pointer disabled:opacity-60 ${
                        isFavourited
                          ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-rose-300 hover:text-rose-700'
                      }`}
                    >
                      <Heart className={`w-3.5 h-3.5 ${isFavourited ? 'fill-current text-rose-600 dark:text-rose-400' : ''}`} />
                      <span>
                        {isFavourited
                          ? t('প্রিয়তে সংরক্ষিত', 'Saved')
                          : t('প্রিয়তে রাখুন', 'Save Favourite')}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleExplanation(q.id)}
                      className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:text-emerald-800 flex items-center gap-1 cursor-pointer"
                    >
                      <span>{isExpanded ? t('ব্যাখ্যা লুকান', 'Hide explanation') : t('ব্যাখ্যা দেখুন', 'Show explanation')}</span>
                      {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                {/* Question Text */}
                <h4 className="text-base font-bold text-slate-900 dark:text-white mb-4 leading-relaxed">
                  {language === 'bn' ? q.questionBn : q.questionEn}
                </h4>

                {/* Options List */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-4">
                  {(language === 'bn' ? q.optionsBn : q.optionsEn).map((optText, optIdx) => {
                    const isStudentChoice = studentAns === optIdx;
                    const isTheCorrectOption = q.correctOptionIndex === optIdx;
                    const prefix = language === 'bn' ? optionPrefixesBn[optIdx] : optionPrefixesEn[optIdx];

                    let optionStyle = 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-700 dark:text-slate-200';
                    if (isTheCorrectOption) {
                      optionStyle = 'border-emerald-500 bg-emerald-100/60 dark:bg-emerald-950/60 text-emerald-950 dark:text-emerald-200 font-bold ring-1 ring-emerald-500';
                    } else if (isStudentChoice && !isCorrect) {
                      optionStyle = 'border-rose-400 bg-rose-100/60 dark:bg-rose-950/60 text-rose-950 dark:text-rose-200 font-medium';
                    }

                    return (
                      <div
                        key={optIdx}
                        className={`p-3 rounded-xl border text-xs sm:text-sm flex items-start gap-2.5 ${optionStyle}`}
                      >
                        <span className={`w-5 h-5 rounded-full flex items-center justify-center font-bold text-xs shrink-0 mt-0.5 ${
                          isTheCorrectOption 
                            ? 'bg-emerald-600 text-white' 
                            : (isStudentChoice ? 'bg-rose-600 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-200')
                        }`}>
                          {prefix}
                        </span>

                        <div className="flex-1">
                          <span>{optText}</span>
                          {isTheCorrectOption && (
                            <span className="ml-2 text-[10px] font-bold text-emerald-800 dark:text-emerald-300 uppercase bg-emerald-200/80 dark:bg-emerald-900/70 px-1.5 py-0.5 rounded">
                              {t('সঠিক উত্তর', 'Correct Answer')}
                            </span>
                          )}
                          {isStudentChoice && !isTheCorrectOption && (
                            <span className="ml-2 text-[10px] font-bold text-rose-800 dark:text-rose-300 uppercase bg-rose-200/80 dark:bg-rose-900/70 px-1.5 py-0.5 rounded">
                              {t('আপনার ভুল উত্তর', 'Your Choice')}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Statutory Explanation Card */}
                {isExpanded && (
                  <div className="p-4 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm space-y-2">
                    <div className="flex items-center gap-1.5 font-bold text-emerald-800 dark:text-emerald-300">
                      <BookOpen className="w-4 h-4" />
                      <span>{t('আইনগত ব্যাখ্যা ও রেফারেন্স:', 'Statutory Explanation & Legal Reference:')}</span>
                    </div>

                    <p className="text-slate-700 dark:text-slate-200 leading-relaxed">
                      {language === 'bn' ? q.explanationBn : q.explanationEn}
                    </p>

                    {q.legalReference && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono pt-1 border-t border-slate-100 dark:border-slate-700">
                        {t('আইনগত সূত্র:', 'Reference:')} {q.legalReference}
                      </p>
                    )}
                  </div>
                )}

              </div>
            );
          })}
        </div>

      </div>

      {/* Retake or Back Actions */}
      <div className="flex flex-wrap items-center justify-center gap-4 pt-4">
        <button
          onClick={() => setActiveScreen('dashboard')}
          className="px-6 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-sm transition shadow-xs cursor-pointer min-h-[44px]"
        >
          {t('ড্যাশবোর্ডে ফিরে যান', 'Return to Dashboard')}
        </button>

        <button
          onClick={() => startExam(activeResult.examId)}
          className="px-6 py-3 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-sm transition shadow-sm flex items-center gap-2 cursor-pointer min-h-[44px]"
        >
          <RotateCcw className="w-4 h-4" />
          <span>{t('পুনরায় পরীক্ষা দিন', 'Retake Examination')}</span>
        </button>
      </div>

    </div>
  );
};
