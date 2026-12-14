import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { apiFetchPracticeQueue } from '../lib/api';
import {
  QUESTIONS_PER_PAGE,
  paginateQuestions,
  readPersistedPracticePage,
  writePersistedPracticePage
} from '../lib/questionPagination';
import {
  getPackageAccessDenialMessage,
  getSubjectAccessDenialMessage
} from '../utils/packageAccess';
import type { Question, SubjectPracticeQueueResponse } from '../types';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Crown,
  Heart,
  HelpCircle,
  Loader2,
  Lock,
  LogIn,
  RotateCcw,
  Sparkles,
  UserPlus,
  XCircle
} from 'lucide-react';

interface CheckedFeedback {
  selectedOption: number;
  isCorrect: boolean;
  correctOptionIndex: number;
  explanationBn: string;
  explanationEn: string;
  legalReference: string;
}

export const PracticeScreen: React.FC = () => {
  const {
    language,
    t,
    subjects,
    currentUser,
    selectedSubjectForPractice,
    setActiveScreen,
    isLoggedIn,
    isProSubscribed,
    packageAccess,
    hasCapability,
    isSubjectUnlocked,
    openAuthModal,
    openSubscriptionModal,
    packages,
    checkPracticeAnswer,
    restartPracticeCycle,
    getSubjectProgress,
    favouriteQuestionIds,
    toggleFavourite
  } = useApp();

  const [activeSubjectId, setActiveSubjectId] = useState<string>(
    selectedSubjectForPractice?.id || subjects[0]?.id || 'sub_cpc'
  );
  const [queueData, setQueueData] = useState<SubjectPracticeQueueResponse | null>(null);
  const [pageIndex, setPageIndex] = useState<number>(0);
  const [questionInPageIndex, setQuestionInPageIndex] = useState<number>(0);
  const [loadingQueue, setLoadingQueue] = useState<boolean>(false);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [checkingOption, setCheckingOption] = useState<number | null>(null);
  const [checkedById, setCheckedById] = useState<Record<string, CheckedFeedback>>({});
  const [actionError, setActionError] = useState<string | null>(null);
  const [restartingCycle, setRestartingCycle] = useState<boolean>(false);
  const [togglingFavId, setTogglingFavId] = useState<string | null>(null);

  const tRef = useRef(t);
  tRef.current = t;
  const userIdRef = useRef(currentUser?.uid);
  userIdRef.current = currentUser?.uid;

  useEffect(() => {
    if (selectedSubjectForPractice?.id) {
      setActiveSubjectId(selectedSubjectForPractice.id);
    }
  }, [selectedSubjectForPractice?.id]);

  const activeSubject =
    subjects.find(s => s.id === activeSubjectId) || subjects[0];

  const canPracticeSubjects = hasCapability('subjectPractice');
  const activeSubjectUnlocked = activeSubject ? isSubjectUnlocked(activeSubject.id) : false;

  const loadSubjectQueue = useCallback(
    async (subjectId: string, options?: { preserveChecked?: boolean; resetPage?: boolean }) => {
      if (!isLoggedIn || !canPracticeSubjects || !isSubjectUnlocked(subjectId)) {
        setQueueData(null);
        setLoadingQueue(false);
        return;
      }
      setLoadingQueue(true);
      setQueueError(null);
      setActionError(null);
      if (!options?.preserveChecked) {
        setCheckedById({});
      }

      const res = await apiFetchPracticeQueue(subjectId, 500);
      if (res.ok && res.data) {
        const fetchedList = res.data.questions || [];
        const savedPage = options?.resetPage
          ? 0
          : readPersistedPracticePage(subjectId, userIdRef.current);
        const clampedSlice = paginateQuestions(fetchedList, savedPage, QUESTIONS_PER_PAGE);
        setQueueData(res.data);
        setPageIndex(clampedSlice.pageIndex);
        setQuestionInPageIndex(0);
      } else {
        setQueueError(
          res.message ||
            tRef.current('অনুশীলনের প্রশ্ন লোড করা যায়নি।', 'Failed to load practice queue.')
        );
      }
      setLoadingQueue(false);
    },
    [canPracticeSubjects, isLoggedIn, isSubjectUnlocked]
  );

  useEffect(() => {
    if (activeSubject?.id) {
      void loadSubjectQueue(activeSubject.id);
    }
  }, [activeSubject?.id, loadSubjectQueue]);

  const currentQuestions = queueData?.questions || [];
  const pageSlice = useMemo(
    () => paginateQuestions(currentQuestions, pageIndex, QUESTIONS_PER_PAGE),
    [currentQuestions, pageIndex]
  );
  const safeQuestionInPageIndex =
    pageSlice.items.length > 0
      ? Math.min(Math.max(0, questionInPageIndex), pageSlice.items.length - 1)
      : 0;
  const currentQuestion: Question | undefined = pageSlice.items[safeQuestionInPageIndex];
  const globalQuestionNumber = pageSlice.startNumber + safeQuestionInPageIndex;

  const goToPage = useCallback(
    (targetPageIndex: number, targetQuestionIndexInPage = 0) => {
      const nextSlice = paginateQuestions(currentQuestions, targetPageIndex, QUESTIONS_PER_PAGE);
      setPageIndex(nextSlice.pageIndex);
      setQuestionInPageIndex(
        nextSlice.items.length > 0
          ? Math.min(Math.max(0, targetQuestionIndexInPage), nextSlice.items.length - 1)
          : 0
      );
      setActionError(null);
      if (activeSubject?.id) {
        writePersistedPracticePage(activeSubject.id, nextSlice.pageIndex, currentUser?.uid);
      }
    },
    [activeSubject?.id, currentQuestions, currentUser?.uid]
  );

  if (!isLoggedIn) {
    return (
      <div className="max-w-xl mx-auto py-16 px-4 text-center">
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-8 shadow-sm space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center mx-auto">
            <BookOpen className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-black text-[#102A43] dark:text-white">
            {t('বিষয়ভিত্তিক অনুশীলন', 'Subject-Wise Practice')}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            পরীক্ষা শুরু করতে অনুগ্রহ করে প্রথমে লগইন করুন অথবা নতুন অ্যাকাউন্ট তৈরি করুন।
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => openAuthModal('signin')}
              className="px-5 py-2.5 min-h-[44px] rounded-xl bg-[#102A43] hover:bg-[#1B3A5C] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>লগইন করুন</span>
            </button>
            <button
              type="button"
              onClick={() => openAuthModal('signup')}
              className="px-5 py-2.5 min-h-[44px] rounded-xl bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/40 text-[#102A43] dark:text-amber-200 border border-amber-300 dark:border-amber-700/60 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              <span>রেজিস্ট্রেশন করুন</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!canPracticeSubjects) {
    const monthlyOrFirst = packages.find(p => p.id === 'pkg_monthly') || packages[0];
    return (
      <div className="max-w-xl mx-auto py-14 px-4 text-center">
        <div className="bg-white dark:bg-slate-900 rounded-3xl border-2 border-[#D4AF37]/70 p-8 shadow-sm space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center mx-auto">
            <Lock className="w-7 h-7" />
          </div>
          <span className="inline-block px-3 py-1 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 text-xs font-black border border-amber-300 dark:border-amber-700/60">
            {t('পেইড সাবস্ক্রিপশন ফিচার', 'Paid Subscription Required')}
          </span>
          <h2 className="text-xl font-black text-[#102A43] dark:text-white">
            {t('৭টি মূল আইনের বিষয়ভিত্তিক অনুশীলন', 'Subject-Wise Legal Practice')}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {getPackageAccessDenialMessage('subjectPractice', language, isProSubscribed)}
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => openSubscriptionModal(monthlyOrFirst?.id)}
              className="px-6 py-3 min-h-[44px] rounded-xl bg-[#D4AF37] hover:bg-[#b89528] text-[#102A43] font-black text-xs sm:text-sm flex items-center gap-2 shadow-sm cursor-pointer"
            >
              <Crown className="w-4 h-4" />
              <span>{t('প্যাকেজ দেখুন ও আনলক করুন', 'Upgrade Subscription')}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveScreen('subjects')}
              className="px-5 py-3 min-h-[44px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs sm:text-sm cursor-pointer"
            >
              {t('বিষয় তালিকায় ফিরুন', 'Back to Subjects')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const subjectProgress = activeSubject ? getSubjectProgress(activeSubject.id) : null;
  const feedback = currentQuestion ? checkedById[currentQuestion.id] || null : null;
  const isCycleDone =
    !loadingQueue &&
    Boolean(queueData) &&
    (queueData?.isCycleComplete || currentQuestions.length === 0 || !currentQuestion);

  const optionPrefixesBn = ['ক', 'খ', 'গ', 'ঘ'];
  const optionPrefixesEn = ['A', 'B', 'C', 'D'];

  const handleSelectOption = async (optIdx: number) => {
    if (!currentQuestion || feedback || checkingOption !== null) return;
    setCheckingOption(optIdx);
    setActionError(null);

    const targetId = currentQuestion.id;
    const res = await checkPracticeAnswer(targetId, optIdx);
    setCheckingOption(null);

    if (!res.success || res.correctOptionIndex === undefined) {
      setActionError(res.error || t('উত্তর যাচাই করা যায়নি।', 'Could not verify answer.'));
      return;
    }

    setCheckedById(prev => ({
      ...prev,
      [targetId]: {
        selectedOption: optIdx,
        isCorrect: Boolean(res.isCorrect),
        correctOptionIndex: res.correctOptionIndex!,
        explanationBn: res.explanationBn || '',
        explanationEn: res.explanationEn || '',
        legalReference: res.legalReference || currentQuestion.legalReference || ''
      }
    }));

    if (res.subjectProgress) {
      setQueueData(prev =>
        prev
          ? {
              ...prev,
              totalPublished: res.subjectProgress!.totalPublished,
              uniqueAnsweredCount: res.subjectProgress!.uniqueAnswered,
              cycleNumber: res.subjectProgress!.cycleNumber,
              cycleAnsweredCount: res.subjectProgress!.cycleAnsweredCount,
              cycleRemainingCount: res.subjectProgress!.cycleRemainingCount
            }
          : prev
      );
    }
  };

  const handlePrevQuestion = () => {
    setActionError(null);
    if (safeQuestionInPageIndex > 0) {
      setQuestionInPageIndex(prev => Math.max(0, prev - 1));
      return;
    }
    if (pageSlice.hasPrevPage) {
      goToPage(pageSlice.pageIndex - 1, QUESTIONS_PER_PAGE - 1);
    }
  };

  const handleNextQuestion = async () => {
    setActionError(null);
    if (safeQuestionInPageIndex + 1 < pageSlice.items.length) {
      setQuestionInPageIndex(prev => prev + 1);
      return;
    }
    if (pageSlice.hasNextPage) {
      goToPage(pageSlice.pageIndex + 1, 0);
      return;
    }
    if (activeSubject) {
      await loadSubjectQueue(activeSubject.id, { resetPage: true });
    }
  };

  const handleRestartCycle = async () => {
    if (!activeSubject || restartingCycle) return;
    setRestartingCycle(true);
    setActionError(null);
    const res = await restartPracticeCycle(activeSubject.id);
    if (!res.success) {
      setActionError(
        res.error || t('নতুন করে অনুশীলন শুরু করা যায়নি।', 'Failed to start new practice cycle.')
      );
      setRestartingCycle(false);
      return;
    }
    writePersistedPracticePage(activeSubject.id, 0, currentUser?.uid);
    await loadSubjectQueue(activeSubject.id, { resetPage: true });
    setRestartingCycle(false);
  };

  const handleToggleFavourite = async (question: Question) => {
    if (togglingFavId) return;
    setTogglingFavId(question.id);
    setActionError(null);
    const res = await toggleFavourite(question.id, question);
    if (!res.success && res.error) {
      setActionError(res.error);
    }
    setTogglingFavId(null);
  };

  const isFavourited = currentQuestion ? favouriteQuestionIds.has(currentQuestion.id) : false;

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-16">
      {/* Top Navigation & Subject Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setActiveScreen('subjects')}
          className="inline-flex items-center gap-1.5 min-h-[40px] text-xs sm:text-sm font-bold text-slate-600 dark:text-slate-300 hover:text-[#102A43] dark:hover:text-[#D4AF37] transition cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t('বিষয় তালিকায় ফিরে যান', 'Back to Subjects')}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveScreen('favourites')}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/60 text-xs font-bold transition cursor-pointer"
        >
          <Heart className="w-3.5 h-3.5 fill-current" />
          <span>{t('প্রিয় প্রশ্নসমূহ', 'Favourites')}</span>
        </button>
      </div>

      {/* 7 Statutory Subjects Tabs */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-2.5 shadow-xs overflow-x-auto">
        <div className="flex items-center gap-1.5 min-w-max">
          {subjects.map(sub => {
            const isActive = sub.id === activeSubject?.id;
            const unlocked = isSubjectUnlocked(sub.id);
            return (
              <button
                key={sub.id}
                type="button"
                onClick={() => {
                  if (!unlocked && packageAccess.isTrialAccess) {
                    setActiveSubjectId(sub.id);
                    openSubscriptionModal(packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id);
                    return;
                  }
                  setActiveSubjectId(sub.id);
                }}
                className={`px-3 py-2 min-h-[40px] rounded-xl text-xs font-bold transition cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
                  isActive
                    ? 'bg-[#102A43] text-[#D4AF37] shadow-xs border border-[#D4AF37]/40'
                    : unlocked
                    ? 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                    : 'bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60'
                }`}
              >
                {!unlocked && <Lock className="w-3 h-3 shrink-0" />}
                <span>{sub.code} • {language === 'bn' ? sub.nameBn : sub.nameEn}</span>
              </button>
            );
          })}
        </div>
      </div>

      {canPracticeSubjects && activeSubject && !activeSubjectUnlocked && (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border-2 border-[#D4AF37] p-6 sm:p-8 text-center space-y-4 shadow-sm">
          <div className="w-12 h-12 rounded-2xl bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h3 className="text-lg font-black text-[#102A43] dark:text-white">
            {t('ফ্রি অ্যাকাউন্টে এই বিষয়টি লক করা আছে', 'This Subject Requires a Paid Subscription')}
          </h3>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 max-w-xl mx-auto">
            {getSubjectAccessDenialMessage(activeSubject.id, language, Boolean(packageAccess.isTrialAccess))}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => openSubscriptionModal(packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id)}
              className="px-5 py-2.5 rounded-xl bg-[#D4AF37] hover:bg-[#b89528] text-[#102A43] font-black text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Crown className="w-4 h-4" />
              <span>{t('সব ৭টি বিষয় আনলক করুন', 'Unlock All 7 Subjects')}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSubjectId('sub_cpc')}
              className="px-4 py-2.5 rounded-xl bg-[#102A43] text-white font-bold text-xs cursor-pointer"
            >
              {t('CPC অনুশীলনে যান', 'Practice CPC')}
            </button>
          </div>
        </div>
      )}

      {/* Active Subject Header & Persistent Progress Card */}
      {activeSubject && (
        <div className="bg-gradient-to-br from-[#102A43] to-[#1D3B5C] text-white rounded-3xl p-5 sm:p-6 shadow-md border border-[#243B53] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2 mb-1.5">
                <span className="px-2.5 py-0.5 rounded-md bg-[#D4AF37] text-[#102A43] font-mono font-black text-xs">
                  {activeSubject.code}
                </span>
                <span className="text-xs text-amber-200 font-semibold tabular-nums">
                  {t('সাইকেল', 'Cycle')} #{queueData?.cycleNumber ?? subjectProgress?.cycleNumber ?? 1}
                </span>
              </div>
              <h1 className="text-lg sm:text-2xl font-black text-white">
                {language === 'bn' ? activeSubject.nameBn : activeSubject.nameEn}
              </h1>
              <p className="text-xs text-slate-300 mt-0.5">{activeSubject.actTitle}</p>
            </div>

            <div className="flex items-center gap-4 bg-white/10 px-4 py-2.5 rounded-2xl border border-white/15 shrink-0">
              <div className="text-right">
                <span className="text-[11px] text-slate-300 block">
                  {t('সিলেবাস সমাপ্তি', 'Coverage')}
                </span>
                <strong className="text-xl font-black text-[#D4AF37] tabular-nums">
                  {subjectProgress?.percentage ?? 0}%
                </strong>
              </div>
              <div className="h-8 w-px bg-white/20" />
              <div>
                <span className="text-[11px] text-slate-300 block">
                  {t('নির্ভুলতা', 'Accuracy')}
                </span>
                <strong className="text-xl font-black text-emerald-400 tabular-nums">
                  {subjectProgress?.accuracy ?? 0}%
                </strong>
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200 tabular-nums">
              <span>
                {t('সম্পন্ন প্রশ্ন:', 'Unique Completed:')}{' '}
                <strong className="text-white">
                  {subjectProgress?.answeredCount ?? queueData?.uniqueAnsweredCount ?? 0}
                </strong>{' '}
                / {subjectProgress?.totalQuestions ?? queueData?.totalPublished ?? 0}
              </span>
              <span>
                {t('এই সাইকেলে বাকি:', 'Remaining in Cycle:')}{' '}
                <strong className="text-[#D4AF37]">
                  {queueData?.cycleRemainingCount ?? subjectProgress?.remainingInCycle ?? 0}
                </strong>
              </span>
            </div>
            <div className="h-2.5 w-full bg-slate-900/60 rounded-full overflow-hidden border border-white/10">
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-[#D4AF37] transition-all duration-500"
                style={{
                  width: `${Math.max(
                    subjectProgress?.percentage ?? 0,
                    (subjectProgress?.answeredCount ?? 0) > 0 ? 3 : 0
                  )}%`
                }}
              />
            </div>
          </div>
        </div>
      )}

      {(queueError || actionError) && (
        <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 text-xs sm:text-sm font-semibold">
          {queueError || actionError}
        </div>
      )}

      {/* Main Practice Workspace with 25-Per-Page Pagination */}
      {loadingQueue ? (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-12 text-center shadow-xs space-y-3">
          <Loader2 className="w-8 h-8 animate-spin text-[#102A43] dark:text-[#D4AF37] mx-auto" />
          <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
            {t('অনুশীলনের প্রশ্ন প্রস্তুত হচ্ছে...', 'Loading unanswered practice questions...')}
          </p>
        </div>
      ) : isCycleDone ? (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border-2 border-emerald-200 dark:border-emerald-800/60 p-8 sm:p-10 text-center shadow-sm space-y-5">
          <div className="w-16 h-16 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center mx-auto">
            <Sparkles className="w-8 h-8" />
          </div>

          <div className="space-y-2 max-w-lg mx-auto">
            <span className="inline-block px-3 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-xs font-black">
              {t('সাইকেল সম্পন্ন!', 'Practice Cycle Complete!')}
            </span>
            <h2 className="text-xl sm:text-2xl font-black text-[#102A43] dark:text-white">
              {queueData && queueData.totalPublished === 0
                ? t('এই বিষয়ে এখনো প্রকাশিত প্রশ্ন নেই', 'No Published Questions Yet')
                : t(
                    'অভিনন্দন! এই বিষয়ের সকল প্রকাশিত প্রশ্ন অনুশীলন সম্পন্ন হয়েছে',
                    'Congratulations! You have practiced every published question in this subject'
                  )}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {queueData && queueData.totalPublished === 0
                ? t(
                    'অ্যাডমিন প্যানেল থেকে এই বিষয়ের প্রশ্ন প্রকাশিত হলে এখানে অনুশীলন করতে পারবেন।',
                    'Once questions are published for this subject, you can practice them here.'
                  )
                : t(
                    `আপনি ${subjectProgress?.totalQuestions ?? 0}টি প্রকাশিত প্রশ্নের মধ্যে ${subjectProgress?.answeredCount ?? 0}টি ইউনিক প্রশ্ন সমাধান করেছেন। পুনরায় অনুশীলন শুরু করলে ইউনিক সিলেবাস কভারেজ শতকরা হার অপরিবর্তিত রেখে নতুন সাইকেল শুরু হবে।`,
                    `You completed ${subjectProgress?.answeredCount ?? 0} of ${subjectProgress?.totalQuestions ?? 0} published questions. Restarting starts a fresh practice cycle without inflating unique coverage percentage.`
                  )}
            </p>
          </div>

          {queueData && queueData.totalPublished > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                disabled={restartingCycle}
                onClick={handleRestartCycle}
                className="px-6 py-3 min-h-[44px] rounded-xl bg-[#102A43] hover:bg-[#1B3A5C] text-[#D4AF37] border border-[#D4AF37] font-black text-xs sm:text-sm flex items-center gap-2 shadow-sm cursor-pointer disabled:opacity-60"
              >
                {restartingCycle ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RotateCcw className="w-4 h-4" />
                )}
                <span>নতুন করে অনুশীলন শুরু করুন</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveScreen('subjects')}
                className="px-5 py-3 min-h-[44px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs sm:text-sm cursor-pointer"
              >
                {t('বিষয় তালিকায় ফিরুন', 'Back to Subjects')}
              </button>
            </div>
          )}
        </div>
      ) : currentQuestion ? (
        <div className="space-y-4">
          {/* 25-Per-Page Pagination & Numbered Grid */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-[#102A43] dark:text-slate-200 tabular-nums">
                {t(
                  `পাতা ${pageSlice.pageNumber} / ${Math.max(1, pageSlice.totalPages)} • প্রশ্ন ${pageSlice.startNumber}–${pageSlice.endNumber} (মোট ${pageSlice.totalItems})`,
                  `Page ${pageSlice.pageNumber} / ${Math.max(1, pageSlice.totalPages)} • Questions ${pageSlice.startNumber}–${pageSlice.endNumber} of ${pageSlice.totalItems}`
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!pageSlice.hasPrevPage}
                  onClick={() => goToPage(pageSlice.pageIndex - 1, 0)}
                  className="inline-flex items-center gap-1 px-3 py-2 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer disabled:cursor-default"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>{t('আগের পাতা', 'Prev Page')}</span>
                </button>
                <button
                  type="button"
                  disabled={!pageSlice.hasNextPage}
                  onClick={() => goToPage(pageSlice.pageIndex + 1, 0)}
                  className="inline-flex items-center gap-1 px-3 py-2 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer disabled:cursor-default"
                >
                  <span>{t('পরের পাতা', 'Next Page')}</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Numbered Question Navigator (25 per page) */}
            <div className="flex flex-wrap gap-1.5">
              {pageSlice.items.map((item, idxOnPage) => {
                const displayNumber = pageSlice.startNumber + idxOnPage;
                const isSelected = idxOnPage === safeQuestionInPageIndex;
                const itemFeedback = checkedById[item.id];
                let cellStyle =
                  'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700';
                if (itemFeedback) {
                  cellStyle = itemFeedback.isCorrect
                    ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
                    : 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 border-rose-300 dark:border-rose-700';
                }
                if (isSelected) {
                  cellStyle =
                    'bg-[#102A43] text-[#D4AF37] border-[#D4AF37] ring-2 ring-[#D4AF37]/50';
                }

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setQuestionInPageIndex(idxOnPage)}
                    className={`w-9 h-9 rounded-lg border text-xs font-bold tabular-nums transition cursor-pointer flex items-center justify-center ${cellStyle}`}
                  >
                    {displayNumber}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Question Card */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-sm space-y-6">
            {/* Question Card Top Row */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[#102A43] dark:text-slate-100 text-xs font-black tabular-nums">
                  #{globalQuestionNumber}
                </span>
                <span className="px-3 py-1 rounded-lg bg-[#102A43] text-[#D4AF37] text-xs font-mono font-bold">
                  {activeSubject?.code}
                </span>
              </div>

              <button
                type="button"
                disabled={togglingFavId === currentQuestion.id}
                onClick={() => handleToggleFavourite(currentQuestion)}
                className={`px-3 py-2 min-h-[38px] rounded-xl text-xs font-bold border transition flex items-center gap-1.5 cursor-pointer disabled:opacity-60 ${
                  isFavourited
                    ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800 hover:bg-rose-100 dark:hover:bg-rose-900/50'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
                title={
                  isFavourited
                    ? t('প্রিয় তালিকা থেকে সরান', 'Remove from Favourites')
                    : t('প্রিয় প্রশ্নে সংরক্ষণ করুন', 'Save to Favourites')
                }
              >
                <Heart className={`w-3.5 h-3.5 ${isFavourited ? 'fill-current text-rose-600 dark:text-rose-400' : ''}`} />
                <span>
                  {isFavourited
                    ? t('প্রিয়তে সংরক্ষিত', 'Saved')
                    : t('প্রিয় প্রশ্নে রাখুন', 'Save Favourite')}
                </span>
              </button>
            </div>

            {/* Question Stem */}
            <div className="space-y-2">
              <h2 className="text-base sm:text-xl font-bold text-[#102A43] dark:text-slate-100 leading-relaxed">
                {language === 'bn'
                  ? currentQuestion.questionBn
                  : currentQuestion.questionEn || currentQuestion.questionBn}
              </h2>
              {language === 'bn' &&
                currentQuestion.questionEn &&
                currentQuestion.questionEn !== currentQuestion.questionBn && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">{currentQuestion.questionEn}</p>
                )}
            </div>

            {/* Options Grid */}
            <div className="space-y-3">
              {(language === 'bn'
                ? currentQuestion.optionsBn
                : currentQuestion.optionsEn?.length
                ? currentQuestion.optionsEn
                : currentQuestion.optionsBn
              ).map((optText, idx) => {
                const prefix =
                  language === 'bn' ? optionPrefixesBn[idx] : optionPrefixesEn[idx];
                const isSelected = feedback?.selectedOption === idx;
                const isCorrectOption = feedback?.correctOptionIndex === idx;
                const isCheckingThis = checkingOption === idx;

                let btnClasses =
                  'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 hover:border-[#102A43] dark:hover:border-[#D4AF37] hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100';
                let badgeClasses = 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200';

                if (feedback) {
                  if (isCorrectOption) {
                    btnClasses =
                      'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-950 dark:text-emerald-100 ring-1 ring-emerald-500 font-bold';
                    badgeClasses = 'bg-emerald-600 text-white';
                  } else if (isSelected && !feedback.isCorrect) {
                    btnClasses = 'border-rose-400 bg-rose-50 dark:bg-rose-950/50 text-rose-950 dark:text-rose-100 font-semibold';
                    badgeClasses = 'bg-rose-600 text-white';
                  } else {
                    btnClasses = 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400';
                  }
                }

                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={Boolean(feedback) || checkingOption !== null}
                    onClick={() => handleSelectOption(idx)}
                    className={`w-full p-4 min-h-[52px] rounded-2xl border text-left transition flex items-start gap-3 cursor-pointer disabled:cursor-default ${btnClasses}`}
                  >
                    <span
                      className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 mt-0.5 ${badgeClasses}`}
                    >
                      {prefix}
                    </span>

                    <span className="flex-1 text-sm sm:text-base leading-snug">{optText}</span>

                    {isCheckingThis && (
                      <Loader2 className="w-4 h-4 animate-spin text-[#102A43] dark:text-[#D4AF37] shrink-0 mt-1" />
                    )}
                    {feedback && isCorrectOption && (
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    )}
                    {feedback && isSelected && !feedback.isCorrect && (
                      <XCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Instant Feedback + Explanation */}
            {feedback && (
              <div className="space-y-4 pt-2 animate-in fade-in duration-200">
                <div
                  className={`p-4 sm:p-5 rounded-2xl border space-y-2 ${
                    feedback.isCorrect
                      ? 'bg-emerald-50/80 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/60 text-emerald-950 dark:text-emerald-100'
                      : 'bg-rose-50/70 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/60 text-rose-950 dark:text-rose-100'
                  }`}
                >
                  <div className="flex items-center gap-2 font-black text-sm">
                    {feedback.isCorrect ? (
                      <>
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                        <span>{t('সঠিক উত্তর!', 'Correct Answer!')}</span>
                      </>
                    ) : (
                      <>
                        <XCircle className="w-5 h-5 text-rose-600 dark:text-rose-400" />
                        <span>
                          {t(
                            `ভুল উত্তর! সঠিক উত্তর: ${optionPrefixesBn[feedback.correctOptionIndex] || ''}`,
                            `Incorrect! Correct option: ${optionPrefixesEn[feedback.correctOptionIndex] || ''}`
                          )}
                        </span>
                      </>
                    )}
                  </div>

                  {(feedback.explanationBn || feedback.explanationEn) && (
                    <p className="text-xs sm:text-sm text-slate-800 dark:text-slate-200 leading-relaxed pt-1">
                      {language === 'bn'
                        ? feedback.explanationBn || feedback.explanationEn
                        : feedback.explanationEn || feedback.explanationBn}
                    </p>
                  )}

                  {feedback.legalReference && (
                    <p className="text-xs font-mono text-slate-600 dark:text-slate-300 pt-1.5 border-t border-black/10 dark:border-white/10 flex items-center gap-1.5">
                      <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {t('আইনগত সূত্র:', 'Legal Reference:')} {feedback.legalReference}
                      </span>
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Question Prev / Next Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={safeQuestionInPageIndex === 0 && !pageSlice.hasPrevPage}
                onClick={handlePrevQuestion}
                className="px-4 py-2.5 min-h-[44px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs sm:text-sm flex items-center gap-1.5 disabled:opacity-40 cursor-pointer disabled:cursor-default"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>{t('আগের প্রশ্ন', 'Previous')}</span>
              </button>

              <button
                type="button"
                onClick={handleNextQuestion}
                className="px-6 py-2.5 min-h-[44px] rounded-xl bg-[#102A43] hover:bg-[#1B3A5C] text-[#D4AF37] border border-[#D4AF37] font-black text-xs sm:text-sm flex items-center gap-2 shadow-sm cursor-pointer transition"
              >
                <span>
                  {safeQuestionInPageIndex + 1 === pageSlice.items.length && !pageSlice.hasNextPage
                    ? t('পরবর্তী ব্যাচ / সম্পন্ন করুন', 'Next Batch / Finish')
                    : t('পরবর্তী প্রশ্ন', 'Next Question')}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};
