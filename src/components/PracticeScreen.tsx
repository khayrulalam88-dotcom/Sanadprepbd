import React, { useState, useEffect, useRef } from 'react';
import { useApp } from '../context/AppContext';
import { auth, isVerifiedOwnerAccount } from '../lib/firebase';
import {
  resolvePracticeQuestionState,
  type PracticeCheckFeedback
} from '../lib/practiceQuestionHelpers';
import {
  QUESTIONS_PER_PAGE,
  clampPageIndex,
  getPageIndexForQuestionIndex,
  paginateQuestions,
  readPersistedPracticePage,
  writePersistedPracticePage
} from '../lib/questionPagination';
import {
  ArrowLeft,
  ChevronRight,
  ChevronLeft,
  Lightbulb,
  Check,
  X,
  Lock,
  Sparkles,
  AlertTriangle
} from 'lucide-react';

export const PracticeScreen: React.FC = () => {
  const {
    language,
    t,
    selectedSubjectForPractice,
    questions,
    subjects,
    setActiveScreen,
    startSubjectPractice,
    answeredQuestions,
    checkPracticeAnswer,
    getSubjectProgress,
    loadMoreSubjectQuestions,
    getSubjectLoadState,
    activeSubscription,
    calculateDaysRemaining,
    currentUser,
    isVerifiedAdmin: isServerVerifiedAdmin,
    verifiedSignInProvider,
    openSubscriptionModal,
    isProSubscribed
  } = useApp();

  const daysRemaining = activeSubscription ? calculateDaysRemaining(activeSubscription.expiresAt) : 0;
  const isSubscriptionActive = isProSubscribed || (!!activeSubscription && daysRemaining > 0);

  const [currentPage, setCurrentPage] = useState<number>(() =>
    selectedSubjectForPractice?.id
      ? readPersistedPracticePage(selectedSubjectForPractice.id, currentUser.uid)
      : 0
  );
  const [focusedQuestionId, setFocusedQuestionId] = useState<string | null>(null);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number>>({});
  const [checkedResults, setCheckedResults] = useState<Record<string, PracticeCheckFeedback>>({});
  const [checkingIds, setCheckingIds] = useState<Record<string, boolean>>({});
  const [hydratingIds, setHydratingIds] = useState<Record<string, boolean>>({});
  const [questionErrors, setQuestionErrors] = useState<Record<string, string>>({});
  const hydratedAttemptIdsRef = useRef<Set<string>>(new Set());
  const topAnchorRef = useRef<HTMLDivElement | null>(null);

  // Filter practice questions for selected subject
  const practiceQuestions = questions.filter(
    q => !selectedSubjectForPractice || q.subjectId === selectedSubjectForPractice.id
  );

  const currentSubject =
    selectedSubjectForPractice ||
    (practiceQuestions[0] ? subjects.find(s => s.id === practiceQuestions[0].subjectId) || null : null);
  const currentSubjectProgress = currentSubject ? getSubjectProgress(currentSubject.id) : null;
  const subjectLoadState = currentSubject
    ? getSubjectLoadState(currentSubject.id)
    : { loadedCount: practiceQuestions.length, total: practiceQuestions.length, hasMore: false, loading: false };
  const displayTotal = Math.max(practiceQuestions.length, subjectLoadState.total);

  // Compute safe page slice (25 questions per page)
  const effectivePageIndex =
    practiceQuestions.length > 0
      ? clampPageIndex(currentPage, practiceQuestions.length, QUESTIONS_PER_PAGE)
      : currentPage;
  const pageSlice = paginateQuestions(practiceQuestions, effectivePageIndex, QUESTIONS_PER_PAGE);
  const totalDisplayPages = Math.max(
    pageSlice.totalPages,
    Math.ceil(displayTotal / QUESTIONS_PER_PAGE)
  );

  // Gate: Paid subscription requirement for Subject Practice
  const isVerifiedAdmin =
    isServerVerifiedAdmin &&
    isVerifiedOwnerAccount(
      auth?.currentUser
        ? {
            uid: auth.currentUser.uid,
            email: auth.currentUser.email,
            emailVerified: auth.currentUser.emailVerified,
            signInProvider: verifiedSignInProvider
          }
        : null
    ) &&
    currentUser.role === 'admin';

  // Restore persisted page when subject or user changes
  useEffect(() => {
    const restored = selectedSubjectForPractice?.id
      ? readPersistedPracticePage(selectedSubjectForPractice.id, currentUser.uid)
      : 0;
    setCurrentPage(restored);
    setFocusedQuestionId(null);
    setQuestionErrors({});
  }, [selectedSubjectForPractice?.id, currentUser.uid]);

  // Persist current practice page for the active subject
  useEffect(() => {
    if (!currentSubject?.id || practiceQuestions.length === 0) return;
    writePersistedPracticePage(currentSubject.id, pageSlice.pageIndex, currentUser.uid);
  }, [currentSubject?.id, pageSlice.pageIndex, practiceQuestions.length, currentUser.uid]);

  // Prefetch additional batches when viewing near the end of loaded questions or restoring a later page
  useEffect(() => {
    if (!currentSubject || (!isSubscriptionActive && !isVerifiedAdmin)) return;
    const requestedEndIndex = (currentPage + 1) * QUESTIONS_PER_PAGE;
    const needsMoreForCurrentOrNextPage =
      practiceQuestions.length === 0 ||
      requestedEndIndex >= practiceQuestions.length ||
      pageSlice.endIndex >= practiceQuestions.length - QUESTIONS_PER_PAGE;

    if (subjectLoadState.hasMore && !subjectLoadState.loading && needsMoreForCurrentOrNextPage) {
      void loadMoreSubjectQuestions(currentSubject.id);
    }
  }, [
    currentSubject,
    isSubscriptionActive,
    isVerifiedAdmin,
    subjectLoadState.hasMore,
    subjectLoadState.loading,
    practiceQuestions.length,
    currentPage,
    pageSlice.endIndex,
    loadMoreSubjectQuestions
  ]);

  // Hydrate feedback/explanations for any legacy-answered questions visible on the current 25-question page
  useEffect(() => {
    if (!isSubscriptionActive && !isVerifiedAdmin) return;
    if (pageSlice.items.length === 0) return;

    const toHydrate: Array<{ questionId: string; answeredIdx: number }> = [];
    for (const q of pageSlice.items) {
      if (hydratedAttemptIdsRef.current.has(q.id)) continue;
      const st = resolvePracticeQuestionState({
        question: q,
        selectedAnswers,
        checkedResults,
        answeredQuestions,
        currentUserId: currentUser.uid
      });
      if (st.needsFeedbackHydration && st.answeredIdx !== undefined) {
        hydratedAttemptIdsRef.current.add(q.id);
        toHydrate.push({ questionId: q.id, answeredIdx: st.answeredIdx });
      }
    }

    if (toHydrate.length === 0) return;

    let cancelled = false;

    const runHydration = async () => {
      for (const item of toHydrate) {
        if (cancelled) break;
        setHydratingIds(prev => ({ ...prev, [item.questionId]: true }));
        try {
          const res = await checkPracticeAnswer(item.questionId, item.answeredIdx, {
            silent: true
          });
          if (cancelled) break;
          if (res.success && res.correctOptionIndex !== undefined) {
            setCheckedResults(prev => ({
              ...prev,
              [item.questionId]: {
                questionId: item.questionId,
                isCorrect: !!res.isCorrect,
                correctOptionIndex: res.correctOptionIndex!,
                explanationBn: res.explanationBn,
                explanationEn: res.explanationEn,
                legalReference: res.legalReference
              }
            }));
          }
        } finally {
          if (!cancelled) {
            setHydratingIds(prev => {
              const next = { ...prev };
              delete next[item.questionId];
              return next;
            });
          }
        }
      }
    };

    void runHydration();

    return () => {
      cancelled = true;
    };
  }, [
    pageSlice.items,
    selectedAnswers,
    checkedResults,
    answeredQuestions,
    currentUser.uid,
    isSubscriptionActive,
    isVerifiedAdmin,
    checkPracticeAnswer
  ]);

  // Smooth scroll to a question clicked from the Question Number Grid
  useEffect(() => {
    if (!focusedQuestionId) return;
    const existsOnPage = pageSlice.items.some(q => q.id === focusedQuestionId);
    if (!existsOnPage) return;

    const rafId = window.requestAnimationFrame(() => {
      const el = document.getElementById(`practice-question-${focusedQuestionId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [focusedQuestionId, pageSlice.items]);

  const handleSelectOption = async (questionId: string, optIdx: number, alreadyAnswered: boolean) => {
    if (alreadyAnswered || checkingIds[questionId]) return;
    setQuestionErrors(prev => {
      if (!prev[questionId]) return prev;
      const next = { ...prev };
      delete next[questionId];
      return next;
    });
    setCheckingIds(prev => ({ ...prev, [questionId]: true }));
    try {
      const res = await checkPracticeAnswer(questionId, optIdx);
      if (!res.success || res.correctOptionIndex === undefined) {
        setQuestionErrors(prev => ({
          ...prev,
          [questionId]: res.error || t('উত্তর যাচাই করা যায়নি।', 'Unable to verify answer.')
        }));
        return;
      }
      hydratedAttemptIdsRef.current.add(questionId);
      setCheckedResults(prev => ({
        ...prev,
        [questionId]: {
          questionId,
          isCorrect: !!res.isCorrect,
          correctOptionIndex: res.correctOptionIndex!,
          explanationBn: res.explanationBn,
          explanationEn: res.explanationEn,
          legalReference: res.legalReference
        }
      }));
      setSelectedAnswers(prev => ({
        ...prev,
        [questionId]: optIdx
      }));
    } finally {
      setCheckingIds(prev => {
        const next = { ...prev };
        delete next[questionId];
        return next;
      });
    }
  };

  const scrollToTopOfList = () => {
    if (topAnchorRef.current) {
      topAnchorRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleGoToPage = (targetPage: number) => {
    setFocusedQuestionId(null);
    const maxLoadedPage = Math.max(0, pageSlice.totalPages - 1);
    if (targetPage <= maxLoadedPage) {
      setCurrentPage(Math.max(0, targetPage));
      scrollToTopOfList();
      return;
    }
    if (currentSubject && subjectLoadState.hasMore && !subjectLoadState.loading) {
      setCurrentPage(targetPage);
      void loadMoreSubjectQuestions(currentSubject.id);
      scrollToTopOfList();
    }
  };

  const handlePrevPage = () => {
    if (pageSlice.hasPrevPage) {
      handleGoToPage(pageSlice.pageIndex - 1);
    }
  };

  const handleNextPage = () => {
    if (pageSlice.hasNextPage) {
      handleGoToPage(pageSlice.pageIndex + 1);
    } else if (currentSubject && subjectLoadState.hasMore && !subjectLoadState.loading) {
      setCurrentPage(pageSlice.pageIndex + 1);
      void loadMoreSubjectQuestions(currentSubject.id);
      scrollToTopOfList();
    }
  };

  const handleJumpToQuestion = (globalIndex: number, questionId: string) => {
    const targetPage = getPageIndexForQuestionIndex(globalIndex, QUESTIONS_PER_PAGE);
    setCurrentPage(targetPage);
    setFocusedQuestionId(questionId);
  };

  const optionPrefixesBn = ['ক', 'খ', 'গ', 'ঘ'];
  const optionPrefixesEn = ['A', 'B', 'C', 'D'];

  if (!isSubscriptionActive && !isVerifiedAdmin) {
    return (
      <div className="max-w-2xl mx-auto py-12 px-4">
        <div className="bg-white rounded-3xl p-8 border-2 border-[#D4AF37] shadow-lg text-center space-y-6">
          <div className="w-16 h-16 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center mx-auto shadow-md">
            <Lock className="w-8 h-8 text-[#D4AF37]" />
          </div>

          <div className="space-y-2">
            <span className="px-3 py-1 rounded-full text-xs font-black bg-[#102A43] text-[#D4AF37] uppercase">
              PRO ACCESS REQUIRED
            </span>
            <h2 className="text-2xl font-black text-[#102A43]">
              {t(
                '৭টি মূল আইনের বিষয়ভিত্তিক অনুশীলন পেইড সাবস্ক্রিপশন ফিচার',
                'Subject-wise Practice Requires Pro Subscription'
              )}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 max-w-lg mx-auto">
              {t(
                'সিলেবাস কাঠামো: ৭টি মূল আইনের বিষয়ভিত্তিক অনুশীলন। অফিসিয়াল নম্বর বিন্যাস অনুযায়ী প্রতিটি কোড অধ্যয়ন করুন। এটাও পেইড করার পর অনুশীলন করতে পারবে।',
                'Syllabus Framework: 7 Core Statutory Subjects Practice. Study each code according to the official marks distribution. Unlocked for practice after activating a paid subscription.'
              )}
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-700 max-w-md mx-auto space-y-2 text-left">
            <div className="font-bold text-[#102A43] flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>{t('পেইড সাবস্ক্রিপশনে যা যা অন্তর্ভুক্ত:', 'Included with Pro Subscription:')}</span>
            </div>
            <ul className="space-y-1 text-slate-600 pl-4 list-disc">
              <li>
                {t(
                  '৭টি মূল আইনের প্রতিটি অধ্যায় ও ধারা অনুযায়ী অনুশীলন',
                  'Chapter and section-by-section practice of all 7 legal subjects'
                )}
              </li>
              <li>
                {t(
                  'আইনি রেফারেন্স ও বিস্তারিত ব্যাখ্যা সম্বলিত সমাধান',
                  'Detailed legal references & explanations'
                )}
              </li>
              <li>
                {t(
                  'পূর্ণাঙ্গ ৬০ মিনিটের লাইভ মডেল টেস্ট ও মেধা তালিকা',
                  'Full 60-Minute Live Model Tests and Merit Leaderboard'
                )}
              </li>
            </ul>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <button
              onClick={() => openSubscriptionModal()}
              className="w-full sm:w-auto px-6 py-3 rounded-xl bg-[#D4AF37] hover:bg-[#b89528] text-[#102A43] font-black text-sm shadow-md transition flex items-center justify-center gap-2 cursor-pointer"
            >
              <Sparkles className="w-4 h-4 text-[#102A43]" />
              <span>{t('পেইড সাবস্ক্রিপশন প্যাকেজ দেখুন', 'View Subscription Plans')}</span>
            </button>
            <button
              onClick={() => setActiveScreen('subjects')}
              className="w-full sm:w-auto px-5 py-3 rounded-xl border border-slate-200 text-slate-700 font-bold text-sm hover:bg-slate-50 transition cursor-pointer"
            >
              {t('সিলেবাসে ফিরে যান', 'Back to Subjects')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (practiceQuestions.length === 0) {
    if (subjectLoadState.loading || (currentSubject && subjectLoadState.hasMore)) {
      return (
        <div className="max-w-2xl mx-auto text-center py-20 space-y-3">
          <div className="w-8 h-8 border-2 border-[#102A43] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-slate-600 font-medium text-sm">
            {t('বিষয়ভিত্তিক অনুশীলনের প্রশ্ন লোড হচ্ছে...', 'Loading subject practice questions...')}
          </p>
        </div>
      );
    }
    return (
      <div className="text-center py-20">
        <p className="text-slate-600 mb-4">
          {t('এই বিষয়ে এখনো কোনো প্রশ্ন পাওয়া যায়নি।', 'No questions available for this subject.')}
        </p>
        <button
          onClick={() => setActiveScreen('dashboard')}
          className="px-4 py-2 bg-emerald-600 text-white rounded-xl font-bold cursor-pointer"
        >
          {t('ফিরে যান', 'Return')}
        </button>
      </div>
    );
  }

  // Count answered vs remaining across loaded subject questions
  let loadedAnsweredCount = 0;
  let loadedCorrectCount = 0;
  const questionStatesById = new Map<
    string,
    ReturnType<typeof resolvePracticeQuestionState>
  >();

  for (const q of practiceQuestions) {
    const st = resolvePracticeQuestionState({
      question: q,
      selectedAnswers,
      checkedResults,
      answeredQuestions,
      currentUserId: currentUser.uid
    });
    questionStatesById.set(q.id, st);
    if (st.isAnswered) {
      loadedAnsweredCount += 1;
      if (st.isCorrect) loadedCorrectCount += 1;
    }
  }
  const loadedRemainingCount = Math.max(0, displayTotal - loadedAnsweredCount);

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-16">
      {/* Header Bar */}
      <div ref={topAnchorRef} className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <button
            onClick={() => setActiveScreen('dashboard')}
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-600 hover:text-emerald-700 transition mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('ড্যাশবোর্ডে ফিরে যান', 'Back to Dashboard')}</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-900 border border-amber-200">
              {t('সময়হীন অনুশীলন মোড (Untimed Practice)', 'Untimed Practice Mode')}
            </span>
            <span className="text-xs text-slate-500 font-medium">
              {t('প্রতি পেজে ২৫টি প্রশ্ন • তাৎক্ষণিক উত্তর ও ব্যাখ্যা', '25 Questions / Page • Instant Answer & Explanation')}
            </span>
          </div>

          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-1">
            {selectedSubjectForPractice
              ? language === 'bn'
                ? selectedSubjectForPractice.nameBn
                : selectedSubjectForPractice.nameEn
              : t('সার্বিক অনুশীলন', 'General Practice')}
          </h1>
        </div>

        {/* Subject Filter Dropdown */}
        <div className="flex items-center gap-2">
          <select
            value={selectedSubjectForPractice?.id || ''}
            onChange={(e) => startSubjectPractice(e.target.value)}
            className="text-xs sm:text-sm rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-800 font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
          >
            {subjects.map(s => (
              <option key={s.id} value={s.id}>
                {language === 'bn' ? s.nameBn : s.nameEn} ({s.code})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Subject Practice Completion Progress Bar */}
      {currentSubjectProgress && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-[#102A43]">
                {t('বিষয়ভিত্তিক সমাপ্তি অগ্রগতি:', 'Subject Completion Status:')}
              </span>
              <span className="text-xs font-extrabold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                {currentSubjectProgress.percentage}% {t('সম্পন্ন', 'Done')}
              </span>
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-500 font-medium">
              <span>
                <strong className="text-slate-800">{currentSubjectProgress.answeredCount}</strong> /{' '}
                {currentSubjectProgress.totalQuestions} {t('টি প্রশ্ন', 'Questions')}
              </span>
              {currentSubjectProgress.answeredCount > 0 && (
                <span className="text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded font-bold">
                  {t('নির্ভুলতা:', 'Accuracy:')} {currentSubjectProgress.accuracy}%
                </span>
              )}
            </div>
          </div>
          <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-emerald-500 to-teal-600 rounded-full transition-all duration-500"
              style={{ width: `${currentSubjectProgress.percentage}%` }}
            />
          </div>
        </div>
      )}

      {/* Question Number Navigator Grid + Pagination Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-extrabold text-[#102A43]">
              {t('প্রশ্ন নম্বর ও পেজ নেভিগেশন', 'Question Navigator & Pages')}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t(
                `পেজ ${pageSlice.pageNumber} / ${totalDisplayPages} • প্রশ্ন ${pageSlice.startNumber}–${pageSlice.endNumber} (মোট ${displayTotal})`,
                `Page ${pageSlice.pageNumber} of ${totalDisplayPages} • Questions ${pageSlice.startNumber}–${pageSlice.endNumber} (of ${displayTotal})`
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600" />
              {t(`সঠিক (${loadedCorrectCount})`, `Correct (${loadedCorrectCount})`)}
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-50 text-rose-800 border border-rose-200">
              <span className="w-2.5 h-2.5 rounded-xs bg-rose-600" />
              {t(
                `ভুল (${Math.max(0, loadedAnsweredCount - loadedCorrectCount)})`,
                `Wrong (${Math.max(0, loadedAnsweredCount - loadedCorrectCount)})`
              )}
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 text-slate-700 border border-slate-200">
              <span className="w-2.5 h-2.5 rounded-xs bg-slate-200 border border-slate-300" />
              {t(`বাকি (${loadedRemainingCount})`, `Remaining (${loadedRemainingCount})`)}
            </span>
          </div>
        </div>

        {/* Page Selector Buttons */}
        {totalDisplayPages > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <button
              type="button"
              onClick={handlePrevPage}
              disabled={!pageSlice.hasPrevPage}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>{t('পূর্ববর্তী পেজ', 'Prev Page')}</span>
            </button>

            {Array.from({ length: pageSlice.totalPages }, (_, pIdx) => {
              const rangeStart = pIdx * QUESTIONS_PER_PAGE + 1;
              const rangeEnd = Math.min((pIdx + 1) * QUESTIONS_PER_PAGE, practiceQuestions.length);
              const isCurrPage = pIdx === pageSlice.pageIndex;
              return (
                <button
                  key={pIdx}
                  type="button"
                  onClick={() => handleGoToPage(pIdx)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                    isCurrPage
                      ? 'bg-[#102A43] text-[#D4AF37] border-[#102A43] shadow-xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {rangeStart}–{rangeEnd}
                </button>
              );
            })}

            <button
              type="button"
              onClick={handleNextPage}
              disabled={
                !pageSlice.hasNextPage && (!subjectLoadState.hasMore || subjectLoadState.loading)
              }
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold border border-[#D4AF37] bg-[#102A43] text-[#D4AF37] hover:bg-[#243B53] disabled:opacity-40 cursor-pointer"
            >
              <span>
                {subjectLoadState.loading && !pageSlice.hasNextPage
                  ? t('লোড হচ্ছে...', 'Loading...')
                  : t('পরবর্তী পেজ', 'Next Page')}
              </span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Direct Question Number Grid */}
        <div className="pt-2 border-t border-slate-100">
          <div className="flex items-center justify-between text-[11px] text-slate-500 font-semibold mb-2">
            <span>
              {t(
                'যেকোনো প্রশ্ন নম্বরে ক্লিক করে সরাসরি সেই প্রশ্নে যান:',
                'Click any question number to jump directly:'
              )}
            </span>
            {subjectLoadState.hasMore && (
              <span className="text-amber-700">
                {t(
                  `লোডকৃত ${practiceQuestions.length} / ${displayTotal}`,
                  `Loaded ${practiceQuestions.length} of ${displayTotal}`
                )}
              </span>
            )}
          </div>
          <div className="grid grid-cols-7 sm:grid-cols-10 md:grid-cols-12 gap-1.5 max-h-44 overflow-y-auto pr-1">
            {practiceQuestions.map((q, idx) => {
              const st = questionStatesById.get(q.id);
              const isOnCurrentPage = idx >= pageSlice.startIndex && idx <= pageSlice.endIndex;
              const isFocused = focusedQuestionId === q.id;

              let cellStyle =
                'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100';
              if (st?.isAnswered) {
                if (st.isCorrect) {
                  cellStyle = 'bg-emerald-600 text-white border-emerald-600';
                } else {
                  cellStyle = 'bg-rose-600 text-white border-rose-600';
                }
              } else if (isOnCurrentPage) {
                cellStyle = 'bg-amber-50 text-[#102A43] border-[#D4AF37]';
              }

              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => handleJumpToQuestion(idx, q.id)}
                  title={`${t('প্রশ্ন', 'Question')} #${idx + 1}`}
                  className={`h-8 rounded-lg font-bold text-xs border transition flex items-center justify-center cursor-pointer ${cellStyle} ${
                    isFocused
                      ? 'ring-2 ring-[#D4AF37] ring-offset-1'
                      : isOnCurrentPage
                      ? 'ring-1 ring-[#102A43]/30'
                      : ''
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 25 Question Cards for Active Page */}
      <div className="space-y-5">
        {pageSlice.items.map((currentQ, localIdx) => {
          const globalQuestionNumber = pageSlice.startIndex + localIdx + 1;
          const practiceState =
            questionStatesById.get(currentQ.id) ||
            resolvePracticeQuestionState({
              question: currentQ,
              selectedAnswers,
              checkedResults,
              answeredQuestions,
              currentUserId: currentUser.uid
            });
          const answeredIdx = practiceState.answeredIdx;
          const isAnswered = practiceState.isAnswered;
          const resolvedCorrectIdx = practiceState.correctOptionIndex;
          const resolvedExpBn = practiceState.explanationBn;
          const resolvedExpEn = practiceState.explanationEn;
          const resolvedLegalRef = practiceState.legalReference;
          const isChecking = !!checkingIds[currentQ.id];
          const isHydrating = !!hydratingIds[currentQ.id];
          const qError = questionErrors[currentQ.id];
          const isFocused = focusedQuestionId === currentQ.id;

          return (
            <div
              key={currentQ.id}
              id={`practice-question-${currentQ.id}`}
              className={`bg-white rounded-3xl border shadow-sm p-5 sm:p-7 transition ${
                isFocused
                  ? 'border-[#D4AF37] ring-2 ring-[#D4AF37]/40'
                  : 'border-slate-200'
              }`}
            >
              {/* Top Info */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-100 mb-5">
                <div className="flex items-center gap-2">
                  <span
                    className={`w-8 h-8 rounded-lg font-bold flex items-center justify-center text-sm ${
                      isAnswered
                        ? practiceState.isCorrect
                          ? 'bg-emerald-100 text-emerald-900'
                          : 'bg-rose-100 text-rose-900'
                        : 'bg-slate-100 text-[#102A43]'
                    }`}
                  >
                    {globalQuestionNumber}
                  </span>
                  <span className="text-xs text-slate-500 font-semibold">
                    {globalQuestionNumber} / {displayTotal}
                  </span>
                  {currentQ.isDemoSample && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">
                      DEMO
                    </span>
                  )}
                  <span
                    className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                      isAnswered
                        ? practiceState.isCorrect
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-rose-50 text-rose-700 border border-rose-200'
                        : 'bg-slate-50 text-slate-600 border border-slate-200'
                    }`}
                  >
                    {isAnswered
                      ? practiceState.isCorrect
                        ? t('সঠিক উত্তর', 'Answered Correct')
                        : t('ভুল উত্তর', 'Answered Wrong')
                      : t('বাকি আছে', 'Remaining')}
                  </span>
                </div>

                {resolvedLegalRef && (
                  <span className="text-xs font-mono font-medium text-slate-600 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded">
                    {resolvedLegalRef}
                  </span>
                )}
              </div>

              {/* Question Text */}
              <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-relaxed mb-5">
                {language === 'bn' ? currentQ.questionBn : currentQ.questionEn}
              </h2>

              {qError && (
                <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs sm:text-sm font-semibold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{qError}</span>
                </div>
              )}

              {/* Options */}
              <div className="space-y-2.5 mb-5">
                {(language === 'bn' ? currentQ.optionsBn : currentQ.optionsEn).map((optText, optIdx) => {
                  const isSelected = answeredIdx === optIdx;
                  const isTheCorrectOption =
                    resolvedCorrectIdx !== undefined
                      ? resolvedCorrectIdx === optIdx
                      : isSelected && practiceState.isCorrect === true;
                  const prefix = language === 'bn' ? optionPrefixesBn[optIdx] : optionPrefixesEn[optIdx];

                  let optionStyle =
                    'border-slate-200 hover:border-slate-300 hover:bg-slate-50 bg-white text-slate-800 cursor-pointer';
                  if (isAnswered) {
                    if (isTheCorrectOption) {
                      optionStyle =
                        'border-emerald-500 bg-emerald-100/60 text-emerald-950 font-bold ring-2 ring-emerald-500';
                    } else if (isSelected && !isTheCorrectOption) {
                      optionStyle = 'border-rose-400 bg-rose-100/60 text-rose-950 font-semibold';
                    } else {
                      optionStyle = 'border-slate-100 bg-slate-50 text-slate-400 opacity-60';
                    }
                  }

                  return (
                    <button
                      key={optIdx}
                      type="button"
                      disabled={isAnswered || isChecking}
                      onClick={() => void handleSelectOption(currentQ.id, optIdx, isAnswered)}
                      className={`w-full p-3.5 sm:p-4 rounded-xl text-left border-2 transition-all flex items-start gap-3.5 ${optionStyle}`}
                    >
                      <span
                        className={`w-6 h-6 rounded-full flex items-center justify-center font-bold text-xs shrink-0 mt-0.5 ${
                          isAnswered && isTheCorrectOption
                            ? 'bg-emerald-600 text-white'
                            : isAnswered && isSelected
                            ? 'bg-rose-600 text-white'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {prefix}
                      </span>

                      <div className="flex-1 text-sm sm:text-base leading-relaxed flex items-center justify-between">
                        <span>{optText}</span>
                        {isAnswered && isTheCorrectOption && (
                          <span className="text-xs font-bold text-emerald-800 flex items-center gap-1 shrink-0 ml-2">
                            <Check className="w-4 h-4" />
                            <span>{t('সঠিক', 'Correct')}</span>
                          </span>
                        )}
                        {isAnswered && isSelected && !isTheCorrectOption && (
                          <span className="text-xs font-bold text-rose-700 flex items-center gap-1 shrink-0 ml-2">
                            <X className="w-4 h-4" />
                            <span>{t('ভুল', 'Wrong')}</span>
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Immediate / Restored Explanation Card */}
              {isAnswered && isHydrating && !resolvedExpBn && !resolvedExpEn && (
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-slate-600 text-xs sm:text-sm flex items-center gap-2">
                  <div className="w-4 h-4 border-2 border-[#102A43] border-t-transparent rounded-full animate-spin shrink-0" />
                  <span>
                    {t(
                      'সঠিক উত্তর ও আইনগত ব্যাখ্যা লোড হচ্ছে...',
                      'Loading correct answer and legal explanation...'
                    )}
                  </span>
                </div>
              )}

              {isAnswered && (resolvedExpBn || resolvedExpEn || resolvedLegalRef) && (
                <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 border border-[#D4AF37]/60 text-slate-800 space-y-2 animate-in fade-in">
                  <div className="flex items-center gap-2 font-bold text-[#102A43] text-sm">
                    <Lightbulb className="w-4 h-4 text-[#D4AF37]" />
                    <span>
                      {t('আইনগত সমাধান ও প্রাসঙ্গিক ব্যাখ্যা', 'Legal Analysis & Statutory Explanation')}
                    </span>
                  </div>

                  {(resolvedExpBn || resolvedExpEn) && (
                    <p className="text-xs sm:text-sm leading-relaxed text-slate-700">
                      {language === 'bn' ? resolvedExpBn || resolvedExpEn : resolvedExpEn || resolvedExpBn}
                    </p>
                  )}

                  {resolvedLegalRef && (
                    <p className="text-xs text-slate-500 font-mono pt-2 border-t border-slate-200">
                      <strong>{t('রেফারেন্স:', 'Reference:')}</strong> {resolvedLegalRef}
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Bottom Pagination Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={handlePrevPage}
          disabled={!pageSlice.hasPrevPage}
          className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold border border-slate-200 text-slate-700 hover:bg-slate-50 transition disabled:opacity-40 cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>{t('পূর্ববর্তী পেজ', 'Previous Page')}</span>
        </button>

        <span className="text-xs text-slate-600 font-semibold">
          {t(
            `পেজ ${pageSlice.pageNumber} / ${totalDisplayPages} (প্রশ্ন ${pageSlice.startNumber}–${pageSlice.endNumber})`,
            `Page ${pageSlice.pageNumber} of ${totalDisplayPages} (Questions ${pageSlice.startNumber}–${pageSlice.endNumber})`
          )}
        </span>

        <button
          type="button"
          onClick={handleNextPage}
          disabled={!pageSlice.hasNextPage && !subjectLoadState.hasMore}
          className="flex items-center gap-1.5 px-5 py-2 rounded-xl text-sm font-bold bg-[#102A43] text-[#D4AF37] border border-[#D4AF37] hover:bg-[#243B53] transition disabled:opacity-40 cursor-pointer"
        >
          <span>
            {subjectLoadState.loading && !pageSlice.hasNextPage
              ? t('লোড হচ্ছে...', 'Loading...')
              : t('পরবর্তী পেজ', 'Next Page')}
          </span>
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
