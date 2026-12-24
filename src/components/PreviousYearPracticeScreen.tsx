import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { pyqExamSourceLabel, type PyqExamSource } from '../utils/pyqExamSource';
import { useApp, useBackDismissibleModal } from '../context/AppContext';
import { getPackageAccessDenialMessage } from '../utils/packageAccess';
import {
  apiGetPyqPracticeMeta,
  apiGetPyqPracticeQuestions,
  apiSubmitPyqPracticeAttempt,
  apiGetPyqPracticeHistory,
  apiGetPyqPracticeAttemptDetail
} from '../lib/api';
import type {
  PreviousYearPracticeAttempt,
  PreviousYearPracticeAttemptItem,
  PreviousYearPracticeMeta,
  PreviousYearQuestion,
  QuestionDifficulty
} from '../types';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Filter,
  History,
  Info,
  Loader2,
  RotateCcw,
  Scale,
  Sparkles,
  Target,
  Trophy,
  X,
  XCircle,
  Lock,
  Crown,
  LogIn,
  UserPlus
} from 'lucide-react';

export const PreviousYearPracticeScreen: React.FC = () => {
  const {
    language,
    t,
    subjects,
    selectedPyqPracticeSubjectId,
    setActiveScreen,
    isLoggedIn,
    hasCapability,
    isSubjectUnlocked,
    packageAccess,
    isProSubscribed,
    openAuthModal,
    openSubscriptionModal,
    packages
  } = useApp();

  const [activeTab, setActiveTab] = useState<'practice' | 'history'>('practice');
  const [sessionStarted, setSessionStarted] = useState(false);
  const [meta, setMeta] = useState<PreviousYearPracticeMeta | null>(null);
  const [metaLoading, setMetaLoading] = useState<boolean>(true);
  const [metaError, setMetaError] = useState<string>('');

  // Filters
  // Bar Council is the default; All also retains legacy questions with no explicit source.
  const [examSource, setExamSource] = useState<PyqExamSource>('bar_council');
  const metaRequestRef = useRef(0);
  const questionsRequestRef = useRef(0);
  const [subjectId, setSubjectId] = useState<string>(selectedPyqPracticeSubjectId || 'all');
  const [yearMode, setYearMode] = useState<'all' | 'custom'>('all');
  const [selectedYears, setSelectedYears] = useState<number[]>([]);
  const [difficulty, setDifficulty] = useState<QuestionDifficulty | 'all'>('all');

  // Questions pool
  const [questions, setQuestions] = useState<PreviousYearQuestion[]>([]);
  const [totalMatching, setTotalMatching] = useState<number>(0);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [questionsLoading, setQuestionsLoading] = useState<boolean>(false);
  const [questionsError, setQuestionsError] = useState<string>('');

  // Practice session state
  const [startedAt, setStartedAt] = useState<string>(() => new Date().toISOString());
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number>>({});
  const [submittingAttempt, setSubmittingAttempt] = useState<boolean>(false);
  const [submittedAttempt, setSubmittedAttempt] = useState<PreviousYearPracticeAttempt | null>(null);
  const [submitError, setSubmitError] = useState<string>('');

  // History state
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);
  const [historyError, setHistoryError] = useState<string>('');
  const [historyAttempts, setHistoryAttempts] = useState<PreviousYearPracticeAttempt[]>([]);
  const [historySubjectFilter, setHistorySubjectFilter] = useState<string>('all');
  const [detailAttempt, setDetailAttempt] = useState<PreviousYearPracticeAttempt | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  useBackDismissibleModal('pyq_detail_modal', Boolean(detailAttempt), () => setDetailAttempt(null));

  // Sync subject filter if user clicked from a specific subject card
  useEffect(() => {
    if (selectedPyqPracticeSubjectId) {
      setSubjectId(selectedPyqPracticeSubjectId);
      setActiveTab('practice');
    }
  }, [selectedPyqPracticeSubjectId]);

  const canAccessPyq = hasCapability('pyqPractice');

  const loadMeta = useCallback(async () => {
    if (!isLoggedIn || !canAccessPyq) {
      setMetaLoading(false);
      return;
    }
    setMetaLoading(true);
    setMetaError('');
    const requestId = ++metaRequestRef.current;
    const res = await apiGetPyqPracticeMeta(examSource);
    if (requestId !== metaRequestRef.current) return;
    if (res.ok && res.data) {
      setMeta(res.data);
    } else {
      setMetaError(res.message || t('মেটাডাটা লোড করা যায়নি।', 'Failed to load practice metadata.'));
    }
    setMetaLoading(false);
  }, [isLoggedIn, canAccessPyq, examSource, t]);

  const loadQuestions = useCallback(
    async (opts?: { offset?: number; append?: boolean }) => {
      if (!isLoggedIn || !canAccessPyq) return;
      const requestId = ++questionsRequestRef.current;
      if (subjectId !== 'all' && !isSubjectUnlocked(subjectId)) {
        setQuestions([]);
        setTotalMatching(0);
        setHasMore(false);
        setQuestionsLoading(false);
        return;
      }
      const offset = opts?.offset ?? 0;
      const append = opts?.append ?? false;
      setQuestionsLoading(true);
      setQuestionsError('');
      if (!append) {
        setSubmittedAttempt(null);
        setSubmitError('');
        setQuestions([]);
        setSelectedAnswers({});
        setTotalMatching(0);
        setHasMore(false);
      }

      const res = await apiGetPyqPracticeQuestions({
        examSource,
        subjectId: subjectId === 'all' ? undefined : subjectId,
        years: yearMode === 'all' || selectedYears.length === 0 ? 'all' : selectedYears,
        difficulty,
        limit: 50,
        offset
      });
      if (requestId !== questionsRequestRef.current) return;

      if (res.ok && res.data) {
        if (append) {
          setQuestions(prev => {
            const seen = new Set(prev.map(q => q.id));
            const next = [...prev];
            for (const q of res.data!.questions) {
              if (!seen.has(q.id)) next.push(q);
            }
            return next;
          });
        } else {
          setQuestions(res.data.questions);
          setSelectedAnswers({});
          setStartedAt(new Date().toISOString());
        }
        setTotalMatching(res.data.total);
        setHasMore(res.data.hasMore);
      } else {
        setQuestionsError(res.message || t('প্রশ্ন লোড করতে সমস্যা হয়েছে।', 'Failed to load questions.'));
      }
      setQuestionsLoading(false);
    },
    [isLoggedIn, canAccessPyq, isSubjectUnlocked, examSource, subjectId, yearMode, selectedYears, difficulty, t]
  );

  const loadHistory = useCallback(async () => {
    if (!isLoggedIn || !canAccessPyq) return;
    setHistoryLoading(true);
    setHistoryError('');
    const res = await apiGetPyqPracticeHistory(historySubjectFilter);
    if (res.ok && res.data) {
      setHistoryAttempts(res.data.attempts || []);
    } else {
      setHistoryError(res.message || t('ইতিহাস লোড করা যায়নি।', 'Failed to load practice history.'));
    }
    setHistoryLoading(false);
  }, [isLoggedIn, canAccessPyq, historySubjectFilter, t]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    if (isLoggedIn && canAccessPyq && activeTab === 'history') {
      void loadHistory();
    }
  }, [isLoggedIn, canAccessPyq, activeTab, loadHistory]);

  const resetToDashboard = () => {
    if (submittingAttempt) return false;
    if (!submittedAttempt && Object.keys(selectedAnswers).length > 0 &&
      !window.confirm(t('জমা না দেওয়া উত্তরগুলো মুছে যাবে। নতুন অনুশীলন নির্বাচন করবেন?', 'Unsubmitted answers will be cleared. Choose a new practice session?'))) return false;
    questionsRequestRef.current += 1;
    setSessionStarted(false);
    setQuestions([]);
    setTotalMatching(0);
    setHasMore(false);
    setQuestionsLoading(false);
    setQuestionsError('');
    setSelectedAnswers({});
    setSubmittedAttempt(null);
    setSubmitError('');
    return true;
  };

  const changeExamSource = (next: PyqExamSource) => {
    if (next === examSource || !resetToDashboard()) return;
    ++metaRequestRef.current;
    setExamSource(next);
    setYearMode('all');
    setSelectedYears([]);
    setMeta(null);
    setMetaLoading(true);
    setMetaError('');
  };

  const startSession = () => {
    if (metaLoading || questionsLoading || submittingAttempt) return;
    setSessionStarted(true);
    void loadQuestions({ offset: 0, append: false });
  };

  const toggleYear = (yr: number) => {
    if (!resetToDashboard()) return;
    setYearMode('custom');
    setSelectedYears(prev => {
      if (prev.includes(yr)) {
        const next = prev.filter(y => y !== yr);
        if (next.length === 0) {
          setYearMode('all');
        }
        return next;
      }
      return [...prev, yr].sort((a, b) => b - a);
    });
  };

  const handleSelectOption = (questionId: string, optIdx: number) => {
    if (submittedAttempt) return;
    setSelectedAnswers(prev => ({ ...prev, [questionId]: optIdx }));
  };

  const handleSubmitPractice = async () => {
    if (questionsLoading || submittingAttempt) return;
    const answeredKeys = Object.keys(selectedAnswers);
    if (answeredKeys.length === 0) {
      setSubmitError(
        t('সাবমিট করার আগে অন্তত একটি প্রশ্নের উত্তর নির্বাচন করুন।', 'Please select at least one answer before submitting.')
      );
      return;
    }

    setSubmittingAttempt(true);
    setSubmitError('');
    const effectiveYears =
      yearMode === 'all' || selectedYears.length === 0
        ? []
        : selectedYears;

    const res = await apiSubmitPyqPracticeAttempt({
      examSource,
      difficulty,
      subjectId,
      years: effectiveYears,
      answers: selectedAnswers,
      totalQuestionsPool: questions.length,
      startedAt
    });

    if (res.ok && res.data) {
      setSubmittedAttempt(res.data.attempt);
      void loadMeta();
    } else {
      setSubmitError(res.message || t('অনুশীলন সাবমিট করতে ব্যর্থ হয়েছে।', 'Failed to submit practice attempt.'));
    }
    setSubmittingAttempt(false);
  };

  const handleResetSession = () => {
    setSelectedAnswers({});
    setSubmittedAttempt(null);
    setSubmitError('');
    setStartedAt(new Date().toISOString());
  };

  const handleOpenAttemptDetail = async (attemptId: string) => {
    setDetailLoading(true);
    const res = await apiGetPyqPracticeAttemptDetail(attemptId);
    if (res.ok && res.data) {
      setDetailAttempt(res.data.attempt);
    } else {
      setHistoryError(res.message || t('বিস্তারিত ফলাফল লোড করা যায়নি।', 'Failed to load attempt details.'));
    }
    setDetailLoading(false);
  };

  const subjectLookup = useMemo(() => {
    const map = new Map<string, (typeof subjects)[number]>();
    subjects.forEach(s => map.set(s.id, s));
    return map;
  }, [subjects]);

  const gradedItemByQuestionId = useMemo(() => {
    const map = new Map<string, PreviousYearPracticeAttemptItem>();
    if (submittedAttempt?.items) {
      for (const item of submittedAttempt.items) {
        map.set(item.questionId, item);
      }
    }
    return map;
  }, [submittedAttempt]);

  const answeredCount = Object.keys(selectedAnswers).length;

  if (!isLoggedIn) {
    return (
      <div className="max-w-xl mx-auto py-16 text-center space-y-4">
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-8 shadow-sm space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center mx-auto">
            <History className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-black text-[#102A43] dark:text-slate-100">
            {t('বিগত বছরের প্রশ্ন অনুশীলন (২০০৭+)', 'Previous Year Question Practice (2007+)')}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
            {t(
              'বিগত বার কাউন্সিল ও BJS পরীক্ষার প্রশ্নসমূহ বিষয় ও সাল অনুযায়ী অনুশীলন করতে অনুগ্রহ করে প্রথমে লগইন করুন অথবা নতুন অ্যাকাউন্ট তৈরি করুন।',
              'Please sign in or create a new account to practice published Bar Council and BJS previous year questions (2007+).'
            )}
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => openAuthModal('signin')}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] font-bold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>{t('লগইন করুন', 'Log In')}</span>
            </button>
            <button
              type="button"
              onClick={() => openAuthModal('signup')}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#D4AF37] hover:bg-[#b89528] text-[#102A43] font-bold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{t('রেজিস্ট্রেশন করুন', 'Register')}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveScreen('mcq_dashboard')}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs cursor-pointer"
            >
              {t('MCQ ড্যাশবোর্ডে ফিরে যান', 'Back to MCQ Hub')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!canAccessPyq) {
    const preferredPkg =
      packages.find(p => p.id === 'pkg_exam_pass') ||
      packages.find(p => p.id === 'pkg_long_course') ||
      packages[0];

    return (
      <div className="max-w-xl mx-auto py-16 text-center space-y-4">
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-amber-200 dark:border-amber-800/60 p-8 shadow-sm space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60 flex items-center justify-center mx-auto">
            <Lock className="w-7 h-7" />
          </div>
          <span className="inline-block px-3 py-1 rounded-full bg-amber-100 dark:bg-amber-900/50 text-amber-900 dark:text-amber-200 text-[11px] font-bold">
            {t('লং কোর্স ও এক্সাম পাস ফিচার', 'Long Course & Exam Pass Feature')}
          </span>
          <h2 className="text-xl font-black text-[#102A43] dark:text-slate-100">
            {t('বিগত বছরের প্রশ্ন অনুশীলন (২০০৭+) লক করা আছে', 'Previous Year Question Practice is Locked')}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {getPackageAccessDenialMessage('pyqPractice', language, isProSubscribed)}
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => openSubscriptionModal(preferredPkg?.id)}
              className="min-h-[44px] px-6 py-2.5 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <Crown className="w-4 h-4" />
              <span>{t('লং কোর্স বা এক্সাম পাস দেখুন', 'Upgrade Subscription')}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveScreen('mcq_dashboard')}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs cursor-pointer"
            >
              {t('MCQ ড্যাশবোর্ডে ফিরে যান', 'Back to MCQ Hub')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-4 sm:space-y-5 pb-16">
      <header>
        <button type="button" onClick={() => setActiveScreen('mcq_dashboard')}
          className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-[#0D9488] mb-2 cursor-pointer">
          <ArrowLeft className="w-4 h-4" /> {t('MCQ ড্যাশবোর্ডে ফিরে যান', 'Back to MCQ Hub')}
        </button>
        <h1 className="text-2xl sm:text-3xl font-black text-[#102A43] dark:text-white tracking-tight">
          {t('বিগত বছরের প্রশ্ন অনুশীলন', 'Previous Year Question Practice')}
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
          {t('২০০৭ সাল থেকে বার কাউন্সিল ও BJS-এর প্রশ্ন পরীক্ষা, সাল ও বিষয় অনুযায়ী অনুশীলন করুন।', 'Practice Bar Council and BJS questions from 2007 onward by examination, year and subject.')}
        </p>
      </header>

      <section aria-label={t('বিগত বছরের অনুশীলন পরিসংখ্যান', 'Previous-year practice statistics')}
        className="rounded-2xl bg-gradient-to-br from-[#102A43] via-[#193B53] to-[#164E48] border border-[#305A5D] text-white p-4 sm:p-5 shadow-sm">
        <div className="flex items-center gap-2.5 mb-3">
          <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/15 text-teal-300 flex items-center justify-center shrink-0">
            <History className="w-5 h-5" />
          </div>
          <h2 className="text-sm sm:text-base font-bold">{t('আপনার অনুশীলনের অগ্রগতি', 'Your practice progress')}</h2>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs tabular-nums">
          {[
            { label: t('প্রকাশিত প্রশ্ন', 'Published'), value: meta?.totalPublished, color: 'text-[#F1D478]' },
            { label: t('পরীক্ষার সাল', 'Exam years'), value: meta?.availableYears.length, color: 'text-white' },
            { label: t('অনুশীলন সেশন', 'Attempts'), value: meta?.userStats.totalAttempts, color: 'text-white' },
            { label: t('নির্ভুলতা', 'Accuracy'), value: meta ? `${meta.userStats.accuracy}%` : undefined, color: 'text-teal-300' }
          ].map(stat => (
            <div key={stat.label} className="bg-white/8 border border-white/10 rounded-xl p-3">
              <span className="block text-[11px] text-slate-300">{stat.label}</span>
              <strong className={`block text-xl sm:text-2xl font-black mt-0.5 ${stat.color}`}>{stat.value ?? '—'}</strong>
            </div>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3">
        {([
          { id: 'practice', icon: BookOpen, bn: 'অনুশীলন', en: 'Practice' },
          { id: 'history', icon: History, bn: 'অনুশীলনের ইতিহাস', en: 'Practice History' }
        ] as const).map(tab => (
          <button key={tab.id} type="button" aria-pressed={activeTab === tab.id} onClick={() => setActiveTab(tab.id)}
            className={`min-h-[46px] rounded-xl px-3 py-2.5 flex items-center justify-center gap-2 font-bold text-xs sm:text-sm border cursor-pointer transition ${activeTab === tab.id
              ? 'bg-[#102A43] text-[#F1D478] border-[#102A43] dark:border-teal-600'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-teal-500'}`}>
            <tab.icon className="w-4 h-4 shrink-0" /> {t(tab.bn, tab.en)}
          </button>
        ))}
      </div>

      {metaError && (
        <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 text-xs font-semibold">
          {metaError}
        </div>
      )}

      {activeTab === 'practice' ? (
        <div className="space-y-6">
          {/* Filters Panel */}
          <fieldset disabled={submittingAttempt} className="min-w-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2 font-bold text-[#102A43] dark:text-slate-100 text-sm">
                <Filter className="w-4 h-4 text-[#D4AF37]" />
                <span>{t('পরীক্ষা, বিষয়, সাল ও কঠিনতা ফিল্টার', 'Filter by Exam, Subject, Year & Difficulty')}</span>
              </div>
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                {metaLoading
                  ? t('লোড হচ্ছে...', 'Loading...')
                  : sessionStarted ? t(`${totalMatching} টি প্রশ্ন পাওয়া গেছে`, `${totalMatching} matching questions`) : null}
              </span>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">
                {t('পরীক্ষার ধরন নির্বাচন করুন', 'Choose examination')}
              </label>
              <div className="grid grid-cols-3 gap-2">
                {([
                  { id: 'bar_council', bn: 'বার কাউন্সিল', en: 'Bar Council' },
                  { id: 'bjs', bn: 'BJS', en: 'BJS' },
                  { id: 'all', bn: 'সব প্রশ্ন', en: 'All Questions' }
                ] as const).map(source => (
                  <button
                    key={source.id}
                    type="button"
                    aria-pressed={examSource === source.id}
                    disabled={submittingAttempt}
                    onClick={() => changeExamSource(source.id)}
                    className={`min-h-[42px] rounded-xl border px-2 py-2 font-bold text-xs sm:text-sm transition cursor-pointer disabled:opacity-50 ${examSource === source.id
                      ? 'bg-[#102A43] text-[#D4AF37] border-[#102A43] dark:border-[#D4AF37]'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'}`}
                  >
                    {language === 'bn' ? source.bn : source.en}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Subject Filter */}
              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">
                  {t('আইন বিষয় (Subject)', 'Statutory Subject')}
                </label>
                <select
                  value={subjectId}
                  onChange={e => {
                    const nextVal = e.target.value;
                    if (nextVal !== 'all' && !isSubjectUnlocked(nextVal)) {
                      openSubscriptionModal(packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id);
                      return;
                    }
                    if (nextVal !== subjectId && resetToDashboard()) setSubjectId(nextVal);
                  }}
                  className="w-full min-h-[42px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-[#102A43] dark:focus:ring-[#D4AF37]"
                >
                  <option value="all">
                    {packageAccess.isTrialAccess
                      ? t('ফ্রি বিষয়সমূহ (CPC ও SRA)', 'Free Subjects (CPC & SRA)')
                      : `${t('সকল ৭টি আইন বিষয়', 'All 7 Statutory Subjects')} (${meta?.totalPublished ?? 0})`}
                  </option>
                  {subjects.map(sub => {
                    const count = meta?.subjectCounts?.[sub.id] ?? 0;
                    const unlocked = isSubjectUnlocked(sub.id);
                    return (
                      <option key={sub.id} value={sub.id}>
                        {!unlocked ? '🔒 ' : ''}{language === 'bn' ? sub.nameBn : sub.nameEn} ({count}){!unlocked ? ` — ${t('পেইড লক', 'Locked')}` : ''}
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Difficulty Filter */}
              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">
                  {t('প্রশ্নের মান (Difficulty)', 'Difficulty Level')}
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {(
                    [
                      { id: 'all', bn: 'সব', en: 'All' },
                      { id: 'easy', bn: 'সহজ', en: 'Easy' },
                      { id: 'medium', bn: 'মধ্যম', en: 'Medium' },
                      { id: 'hard', bn: 'কঠিন', en: 'Hard' }
                    ] as const
                  ).map(d => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => { if (difficulty !== d.id && resetToDashboard()) setDifficulty(d.id); }}
                      className={`min-h-[40px] py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        difficulty === d.id
                          ? 'bg-[#102A43] text-[#D4AF37] border-[#102A43] dark:border-[#D4AF37]'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      {language === 'bn' ? d.bn : d.en}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Year Selector: All Years vs Single/Multi Year */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[#102A43] dark:text-[#D4AF37]" />
                  <span>{t('পরীক্ষার সাল নির্বাচন (একক, একাধিক বা সকল সাল ২০০৭+)', 'Exam Years (All 2007+, Single, or Multi-Year)')}</span>
                </label>
                {selectedYears.length > 0 && yearMode === 'custom' && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!resetToDashboard()) return;
                      setSelectedYears([]);
                      setYearMode('all');
                    }}
                    className="text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                  >
                    {t('সকল সাল সিলেক্ট করুন', 'Reset to All Years')}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                <button type="button" aria-pressed={yearMode === 'all' || selectedYears.length === 0}
                  onClick={() => { if (!resetToDashboard()) return; setYearMode('all'); setSelectedYears([]); }}
                  className={`min-h-[78px] p-3 rounded-xl border transition cursor-pointer flex flex-col items-start justify-center gap-1 text-left ${yearMode === 'all' || selectedYears.length === 0
                    ? 'bg-[#102A43] border-[#102A43] text-white dark:border-teal-500'
                    : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-[#102A43] dark:text-slate-100 hover:border-teal-500'}`}>
                  <span className="font-black text-sm">{t('সকল সাল', 'All years')}</span>
                  <span className="text-[11px] opacity-80 tabular-nums">{(subjectId === 'all' ? meta?.totalPublished : meta?.subjectCounts?.[subjectId]) ?? '—'} {t('প্রশ্ন', 'questions')}</span>
                </button>
                {(meta?.availableYears || []).map(yr => {
                  const isSelected = yearMode === 'custom' && selectedYears.includes(yr);
                  const count = subjectId !== 'all' ? meta?.subjectYearCounts?.[subjectId]?.[yr] ?? 0 : meta?.yearCounts?.[yr] ?? 0;
                  return (
                    <button key={yr} type="button" aria-pressed={isSelected} onClick={() => toggleYear(yr)}
                      className={`min-h-[78px] p-3 rounded-xl border transition cursor-pointer flex flex-col items-start justify-center gap-1 text-left ${isSelected
                        ? 'bg-[#102A43] border-[#102A43] text-white dark:border-teal-500'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-[#102A43] dark:text-slate-100 hover:border-teal-500'}`}>
                      <span className="w-full flex items-center justify-between gap-1 font-black text-lg tabular-nums">
                        {yr} {isSelected && <CheckCircle2 className="w-4 h-4 text-teal-300" />}
                      </span>
                      <span className="text-[11px] opacity-80 tabular-nums">{count} {t('প্রশ্ন', 'questions')}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                {yearMode === 'custom' && selectedYears.length
                  ? `${selectedYears.length} ${t('টি সাল নির্বাচিত', 'years selected')}`
                  : t('সকল প্রকাশিত সাল নির্বাচিত', 'All published years selected')}
              </span>
              {!sessionStarted ? (
                <button type="button" onClick={startSession} disabled={metaLoading || questionsLoading}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#102A43] hover:bg-[#243B53] border border-[#D4AF37]/60 text-[#F1D478] text-sm font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50">
                  {t('অনুশীলন শুরু করুন', 'Start practice')} <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <button type="button" onClick={() => { resetToDashboard(); }} disabled={submittingAttempt}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer disabled:opacity-50">
                  {t('নতুন অনুশীলন নির্বাচন করুন', 'Choose a new practice session')}
                </button>
              )}
            </div>
          </fieldset>

          {sessionStarted && (<>
          {/* Post-Submission Result Summary Banner */}
          {submittedAttempt && (
            <div className="bg-gradient-to-br from-emerald-950 via-[#102A43] to-[#1E3A5F] text-white rounded-3xl p-6 border border-[#D4AF37]/50 shadow-lg space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-[#D4AF37] text-[#102A43] flex items-center justify-center shrink-0">
                    <Trophy className="w-6 h-6" />
                  </div>
                  <div>
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#D4AF37]">
                      {t('অনুশীলন মূল্যায়ন সম্পন্ন', 'Practice Evaluation Complete')}
                    </span>
                    <h2 className="text-xl font-black">
                      {t('আপনার সার্ভার-যাচাইকৃত ফলাফল', 'Your Server-Verified Score Breakdown')}
                    </h2>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleResetSession}
                  className="px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{t('নতুন অনুশীলন শুরু করুন', 'Start Fresh Session')}</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-center">
                <div className="bg-white/10 rounded-2xl p-3 border border-white/10">
                  <div className="text-[11px] text-slate-300">{t('মোট প্রশ্ন', 'Total Questions')}</div>
                  <div className="text-xl font-black font-mono tabular-nums mt-0.5">{submittedAttempt.totalQuestions}</div>
                </div>
                <div className="bg-emerald-500/20 rounded-2xl p-3 border border-emerald-400/30">
                  <div className="text-[11px] text-emerald-200">{t('সঠিক', 'Correct')}</div>
                  <div className="text-xl font-black font-mono tabular-nums text-emerald-300 mt-0.5">
                    {submittedAttempt.correctCount}
                  </div>
                </div>
                <div className="bg-rose-500/20 rounded-2xl p-3 border border-rose-400/30">
                  <div className="text-[11px] text-rose-200">{t('ভুল', 'Incorrect')}</div>
                  <div className="text-xl font-black font-mono tabular-nums text-rose-300 mt-0.5">
                    {submittedAttempt.incorrectCount}
                  </div>
                </div>
                <div className="bg-amber-500/20 rounded-2xl p-3 border border-amber-400/30">
                  <div className="text-[11px] text-amber-200">{t('নেট স্কোর', 'Net Score')}</div>
                  <div className="text-xl font-black font-mono tabular-nums text-[#D4AF37] mt-0.5">
                    {submittedAttempt.netScore}
                  </div>
                </div>
                <div className="bg-white/10 rounded-2xl p-3 border border-white/10">
                  <div className="text-[11px] text-slate-300">{t('নির্ভুলতা', 'Accuracy')}</div>
                  <div className="text-xl font-black font-mono tabular-nums text-white mt-0.5">
                    {submittedAttempt.accuracyPercentage}%
                  </div>
                </div>
              </div>
            </div>
          )}

          {questionsError && (
            <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 text-xs font-semibold">
              {questionsError}
            </div>
          )}

          {submitError && (
            <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 text-xs font-semibold">
              {submitError}
            </div>
          )}

          {/* Action Sticky Bar */}
          {questions.length > 0 && !submittedAttempt && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-3 tabular-nums">
                <span className="font-bold text-[#102A43] dark:text-slate-100">
                  {t(`লোডকৃত প্রশ্ন: ${questions.length} টি`, `Loaded: ${questions.length} Questions`)}
                </span>
                <span>•</span>
                <span className="font-bold text-emerald-700 dark:text-emerald-400">
                  {t(`উত্তর দেওয়া হয়েছে: ${answeredCount} টি`, `Answered: ${answeredCount}`)}
                </span>
                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                  {t('(সাবমিটের পর উত্তর ও ব্যাখ্যা প্রদর্শিত হবে)', '(Answer keys & explanations unlock after submit)')}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleResetSession}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs cursor-pointer"
                >
                  {t('রিসেট', 'Reset')}
                </button>
                <button
                  type="button"
                  disabled={questionsLoading || submittingAttempt || answeredCount === 0}
                  onClick={() => void handleSubmitPractice()}
                  className="min-h-[40px] px-5 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] disabled:opacity-50 text-[#D4AF37] border border-[#D4AF37] font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  {submittingAttempt && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{t('সাবমিট ও ফলাফল দেখুন', 'Finish & Submit Practice')}</span>
                </button>
              </div>
            </div>
          )}

          {/* Questions List */}
          {questionsLoading && questions.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-12 text-center space-y-2 text-slate-500 dark:text-slate-400">
              <Loader2 className="w-7 h-7 animate-spin mx-auto text-[#102A43] dark:text-[#D4AF37]" />
              <p className="text-xs font-semibold">{t('বিগত বছরের প্রশ্ন লোড হচ্ছে...', 'Loading previous year questions...')}</p>
            </div>
          ) : questions.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-12 text-center space-y-2 text-slate-500 dark:text-slate-400">
              <Scale className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-600" />
              <h3 className="font-bold text-slate-700 dark:text-slate-200 text-sm">
                {t('নির্বাচিত ফিল্টারে কোনো প্রকাশিত বিগত বছরের প্রশ্ন পাওয়া যায়নি।', 'No published previous year questions found for this filter.')}
              </h3>
              <p className="text-xs text-slate-400 dark:text-slate-500">
                {t('অনুগ্রহ করে অন্য সাল বা বিষয় নির্বাচন করুন।', 'Try switching to All Years (2007+) or another subject.')}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {questions.map((q, qIdx) => {
                const selectedOpt = selectedAnswers[q.id];
                const gradedResult = submittedAttempt ? gradedItemByQuestionId.get(q.id) : undefined;
                const hasGradedKey =
                  gradedResult !== undefined && typeof gradedResult.correctOptionIndex === 'number';
                const subInfo = subjectLookup.get(q.subjectId);
                const opts =
                  language === 'bn'
                    ? q.optionsBn
                    : q.optionsEn && q.optionsEn.some(o => o.trim().length > 0)
                      ? q.optionsEn
                      : q.optionsBn;
                const questionTitle =
                  language === 'bn' ? q.questionBn : q.questionEn?.trim() || q.questionBn;

                return (
                  <div
                    key={q.id}
                    className={`bg-white dark:bg-slate-900 rounded-3xl border p-5 sm:p-6 shadow-xs space-y-4 ${
                      hasGradedKey
                        ? gradedResult.isCorrect
                          ? 'border-emerald-300 dark:border-emerald-700/70'
                          : 'border-rose-300 dark:border-rose-700/70'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    {/* Question Meta Header */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-full bg-[#102A43] text-[#D4AF37] text-[11px] font-mono tabular-nums font-bold">
                          #{qIdx + 1}
                        </span>
                        <span className="px-2.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700/60 text-[11px] font-mono tabular-nums font-bold">
                          {pyqExamSourceLabel(q.legalReference, q.examYear, t('পরীক্ষার সাল', 'Exam Year'))}
                        </span>
                        {subInfo && (
                          <span className="px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-bold">
                            {language === 'bn' ? subInfo.nameBn : subInfo.nameEn}
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                          {q.difficulty}
                        </span>
                      </div>

                      {hasGradedKey && (
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold flex items-center gap-1 ${
                            gradedResult.isCorrect
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                              : 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300'
                          }`}
                        >
                          {gradedResult.isCorrect ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>{t('সঠিক', 'Correct')}</span>
                            </>
                          ) : (
                            <>
                              <XCircle className="w-3.5 h-3.5" />
                              <span>{t('ভুল', 'Incorrect')}</span>
                            </>
                          )}
                        </span>
                      )}
                    </div>

                    {/* Question Stem */}
                    <h3 className="text-sm sm:text-base font-bold text-[#102A43] dark:text-slate-100 leading-relaxed">
                      {questionTitle}
                    </h3>

                    {/* Options */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {opts.map((optText, optIdx) => {
                        const isSelected = selectedOpt === optIdx;
                        const isCorrectOpt =
                          hasGradedKey && gradedResult.correctOptionIndex === optIdx;
                        const isWrongSelected =
                          hasGradedKey && isSelected && gradedResult.correctOptionIndex !== optIdx;

                        return (
                          <button
                            key={optIdx}
                            type="button"
                            disabled={Boolean(submittedAttempt)}
                            onClick={() => handleSelectOption(q.id, optIdx)}
                            className={`min-h-[44px] p-3 rounded-2xl border text-left text-xs sm:text-sm font-medium transition flex items-start gap-2.5 cursor-pointer disabled:cursor-default ${
                              isCorrectOpt
                                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 text-emerald-950 dark:text-emerald-200 font-bold'
                                : isWrongSelected
                                  ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-400 text-rose-950 dark:text-rose-200 font-bold'
                                  : isSelected
                                    ? 'bg-[#102A43]/5 dark:bg-[#D4AF37]/15 border-[#102A43] dark:border-[#D4AF37] text-[#102A43] dark:text-[#D4AF37] font-bold'
                                    : 'bg-slate-50/70 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-slate-400 dark:hover:border-slate-500'
                            }`}
                          >
                            <span
                              className={`w-6 h-6 rounded-lg text-xs font-mono font-bold flex items-center justify-center shrink-0 ${
                                isCorrectOpt
                                  ? 'bg-emerald-600 text-white'
                                  : isWrongSelected
                                    ? 'bg-rose-600 text-white'
                                    : isSelected
                                      ? 'bg-[#102A43] text-[#D4AF37]'
                                      : 'bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {['A', 'B', 'C', 'D'][optIdx] || optIdx + 1}
                            </span>
                            <span className="leading-snug pt-0.5">{optText}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Post-Submission Explanation */}
                    {hasGradedKey && (
                      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs space-y-1.5">
                        <div className="font-bold text-[#102A43] dark:text-[#D4AF37] flex items-center gap-1.5">
                          <Info className="w-4 h-4 text-[#D4AF37]" />
                          <span>{t('আইনগত ব্যাখ্যা ও রেফারেন্স:', 'Legal Explanation & Reference:')}</span>
                        </div>
                        <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                          {language === 'bn'
                            ? gradedResult.explanationBn || gradedResult.explanationEn || t('ব্যাখ্যা উপলব্ধ নেই।', 'No explanation recorded.')
                            : gradedResult.explanationEn || gradedResult.explanationBn || 'No explanation recorded.'}
                        </p>
                        {gradedResult.legalReference && (
                          <p className="text-[11px] font-mono font-semibold text-emerald-800 dark:text-emerald-300 pt-1">
                            {t('ধারা/রেফারেন্স:', 'Reference:')} {gradedResult.legalReference}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {hasMore && (
                <div className="text-center pt-2">
                  <button
                    type="button"
                    disabled={questionsLoading}
                    onClick={() => void loadQuestions({ offset: questions.length, append: true })}
                    className="min-h-[42px] px-6 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:border-[#102A43] dark:hover:border-[#D4AF37] text-[#102A43] dark:text-slate-100 font-bold text-xs cursor-pointer shadow-xs"
                  >
                    {questionsLoading ? t('লোড হচ্ছে...', 'Loading...') : t('আরও প্রশ্ন লোড করুন', 'Load More Questions')}
                  </button>
                </div>
              )}
            </div>
          )}
          </>)}
        </div>
      ) : (
        /* Practice History Tab */
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-bold text-[#102A43] dark:text-slate-100 text-base">
                {t('সংরক্ষিত অনুশীলন ইতিহাস', 'Saved Previous Year Practice History')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('শুধুমাত্র আপনার নিজের অনুশীলন রেকর্ড এখানে প্রদর্শিত হয়।', 'Only your own verified previous-year practice attempts are shown here.')}
              </p>
            </div>

            <select
              value={historySubjectFilter}
              onChange={e => setHistorySubjectFilter(e.target.value)}
              className="min-h-[40px] p-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
            >
              <option value="all">{t('সকল বিষয়', 'All Subjects')}</option>
              {subjects.map(sub => (
                <option key={sub.id} value={sub.id}>
                  {language === 'bn' ? sub.nameBn : sub.nameEn}
                </option>
              ))}
            </select>
          </div>

          {historyError && (
            <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 text-xs font-semibold">
              {historyError}
            </div>
          )}

          {historyLoading ? (
            <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-10 text-center text-slate-500 dark:text-slate-400 text-xs">
              <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-[#102A43] dark:text-[#D4AF37]" />
              {t('ইতিহাস লোড হচ্ছে...', 'Loading history...')}
            </div>
          ) : historyAttempts.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-10 text-center text-slate-500 dark:text-slate-400 text-xs space-y-2">
              <Clock className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
              <p className="font-bold text-slate-700 dark:text-slate-200">
                {t('এখনো কোনো বিগত বছরের প্রশ্ন অনুশীলন সাবমিট করা হয়নি।', 'No previous year practice attempts submitted yet.')}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {historyAttempts.map(att => (
                <div
                  key={att.id}
                  className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-[#102A43] dark:text-slate-100 text-sm">
                        {att.subjectId === 'all'
                          ? t('সকল ৭টি আইন বিষয়', 'All 7 Statutory Subjects')
                          : language === 'bn'
                            ? att.subjectNameBn || att.subjectId
                            : att.subjectNameEn || att.subjectId}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-200 text-[10px] font-mono tabular-nums font-bold">
                        {att.examSource === 'bjs' ? 'BJS • ' : att.examSource === 'bar_council' ? 'Bar Council • ' : ''}{att.years && att.years.length > 0 ? att.years.join(', ') : '2007+'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-3 tabular-nums">
                      <span>{new Date(att.submittedAt).toLocaleString()}</span>
                      <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                        {t('সঠিক:', 'Correct:')} {att.correctCount}/{att.totalQuestions}
                      </span>
                      <span className="text-rose-600 dark:text-rose-400 font-bold">
                        {t('ভুল:', 'Incorrect:')} {att.incorrectCount}
                      </span>
                      <span className="font-mono font-bold text-[#102A43] dark:text-[#D4AF37]">
                        {t('নেট স্কোর:', 'Net:')} {att.netScore} ({att.accuracyPercentage}%)
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={detailLoading}
                    onClick={() => void handleOpenAttemptDetail(att.id)}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] font-bold text-xs cursor-pointer shrink-0"
                  >
                    {t('বিস্তারিত দেখুন', 'View Breakdown')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Attempt Detail Modal */}
      {detailAttempt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs overflow-y-auto"
          onClick={() => setDetailAttempt(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-3xl max-w-3xl w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 max-h-[88vh] overflow-y-auto space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-black text-[#102A43] dark:text-slate-100 text-lg">
                  {t('অনুশীলন বিস্তারিত ফলাফল', 'Practice Attempt Breakdown')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {new Date(detailAttempt.submittedAt).toLocaleString()} • {t('নেট স্কোর:', 'Net Score:')}{' '}
                  <strong className="text-slate-900 dark:text-slate-100">{detailAttempt.netScore}</strong> ({detailAttempt.accuracyPercentage}%)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailAttempt(null)}
                className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              {(detailAttempt.items || []).map((item, idx) => (
                <div
                  key={item.questionId}
                  className={`p-4 rounded-2xl border text-xs space-y-2 ${
                    item.isCorrect
                      ? 'bg-emerald-50/40 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60'
                      : 'bg-rose-50/40 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono tabular-nums font-bold text-[#102A43] dark:text-slate-100">
                      #{idx + 1} • {pyqExamSourceLabel(item.legalReference, item.examYear, t('পরীক্ষার সাল', 'Exam Year'))}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                        item.isCorrect
                          ? 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300'
                          : 'bg-rose-100 dark:bg-rose-900/50 text-rose-800 dark:text-rose-300'
                      }`}
                    >
                      {item.isCorrect ? t('সঠিক', 'Correct') : t('ভুল', 'Incorrect')}
                    </span>
                  </div>
                  <p className="font-bold text-slate-900 dark:text-slate-100">
                    {language === 'bn' ? item.questionBn : item.questionEn || item.questionBn}
                  </p>
                  <div className="text-slate-600 dark:text-slate-300 flex flex-wrap gap-4 tabular-nums">
                    <span>
                      {t('আপনার উত্তর:', 'Your Answer:')}{' '}
                      <strong>{['A', 'B', 'C', 'D'][item.selectedOption] ?? item.selectedOption}</strong>
                    </span>
                    {typeof item.correctOptionIndex === 'number' && (
                      <span className="text-emerald-800 dark:text-emerald-300">
                        {t('সঠিক উত্তর:', 'Correct:')}{' '}
                        <strong>{['A', 'B', 'C', 'D'][item.correctOptionIndex] ?? item.correctOptionIndex}</strong>
                      </span>
                    )}
                  </div>
                  {(item.explanationBn || item.explanationEn) && (
                    <p className="text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 p-2.5 rounded-xl border border-slate-100 dark:border-slate-700">
                      {language === 'bn' ? item.explanationBn || item.explanationEn : item.explanationEn || item.explanationBn}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
