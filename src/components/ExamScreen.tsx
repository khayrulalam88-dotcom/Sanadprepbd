import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useApp, useBackDismissibleModal } from '../context/AppContext';
import { formatSecondsToTime } from '../utils/scoring';
import { getQuestionsForExam } from '../utils/modelTestGenerator';
import {
  QUESTIONS_PER_PAGE,
  clampPageIndex,
  computeRemainingSecondsFromDeadline,
  getPageIndexForQuestionIndex,
  paginateQuestions,
  shouldAutoSubmitExam
} from '../lib/questionPagination';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import {
  Clock,
  Flag,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  Send,
  Eraser,
  AlertTriangle,
  Menu,
  X,
  ShieldCheck,
  WifiOff,
  LogOut
} from 'lucide-react';

export const ExamScreen: React.FC = () => {
  const {
    language,
    t,
    activeAttempt,
    currentExamForAttempt,
    questions,
    saveActiveAnswer,
    clearActiveAnswer,
    toggleFlagQuestion,
    updateActiveAttemptQuestionIndex,
    submitExamAttempt,
    setActiveScreen,
    isSubmittingExam
  } = useApp();

  const isOnline = useOnlineStatus();
  const [currentPage, setCurrentPage] = useState<number>(() =>
    getPageIndexForQuestionIndex(activeAttempt?.currentQuestionIndex || 0, QUESTIONS_PER_PAGE)
  );
  const [focusedQuestionId, setFocusedQuestionId] = useState<string | null>(null);
  const [showSubmitModal, setShowSubmitModal] = useState<boolean>(false);
  const [showExitModal, setShowExitModal] = useState<boolean>(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);
  useBackDismissibleModal('exam_mobile_drawer', mobileDrawerOpen, () => setMobileDrawerOpen(false));
  useBackDismissibleModal('exam_submit_modal', showSubmitModal, () => setShowSubmitModal(false));
  useBackDismissibleModal('exam_exit_modal', showExitModal, () => setShowExitModal(false));
  const [warning5MinDismissed, setWarning5MinDismissed] = useState<boolean>(false);
  const [warning1MinDismissed, setWarning1MinDismissed] = useState<boolean>(false);

  const autoSubmittedAttemptIdRef = useRef<string | null>(null);
  const lastAttemptIdRef = useRef<string | null>(activeAttempt?.id || null);
  const topQuestionsRef = useRef<HTMLDivElement | null>(null);

  // Sync page position only when switching to a different exam attempt (never on answer clicks)
  useEffect(() => {
    const attemptId = activeAttempt?.id || null;
    if (attemptId && attemptId !== lastAttemptIdRef.current) {
      lastAttemptIdRef.current = attemptId;
      setCurrentPage(
        getPageIndexForQuestionIndex(activeAttempt?.currentQuestionIndex || 0, QUESTIONS_PER_PAGE)
      );
      setFocusedQuestionId(null);
    }
  }, [activeAttempt?.id, activeAttempt?.currentQuestionIndex]);

  // If no active attempt, redirect to dashboard replacing dead history entry
  useEffect(() => {
    if (!activeAttempt || activeAttempt.status !== 'in_progress') {
      setActiveScreen('dashboard', { replaceHistory: true });
    }
  }, [activeAttempt, setActiveScreen]);

  // Exam questions
  const examQuestions = useMemo(() => {
    if (!currentExamForAttempt) return [];
    return getQuestionsForExam(currentExamForAttempt, questions);
  }, [currentExamForAttempt, questions]);

  // Calculate server-authoritative remaining time using deadlineTime
  const [remainingSeconds, setRemainingSeconds] = useState<number>(() =>
    computeRemainingSecondsFromDeadline(activeAttempt?.deadlineTime)
  );

  // Countdown timer effect keyed strictly on attempt ID, status, and server deadlineTime
  // so changing pages or selecting answers never resets or stutters the timer.
  const activeAttemptId = activeAttempt?.id;
  const activeAttemptStatus = activeAttempt?.status;
  const activeAttemptDeadline = activeAttempt?.deadlineTime;

  useEffect(() => {
    if (!activeAttemptId || activeAttemptStatus !== 'in_progress' || !activeAttemptDeadline) {
      return;
    }

    const syncTick = () => {
      const diff = computeRemainingSecondsFromDeadline(activeAttemptDeadline);
      setRemainingSeconds(diff);

      if (
        shouldAutoSubmitExam(activeAttemptDeadline, activeAttemptStatus) &&
        autoSubmittedAttemptIdRef.current !== activeAttemptId
      ) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          return true;
        }
        autoSubmittedAttemptIdRef.current = activeAttemptId;
        void submitExamAttempt(true);
        return true;
      }
      return false;
    };

    if (syncTick()) {
      return;
    }

    const timer = setInterval(() => {
      if (syncTick()) {
        clearInterval(timer);
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [activeAttemptId, activeAttemptStatus, activeAttemptDeadline, submitExamAttempt]);

  useEffect(() => {
    if (typeof window === 'undefined' || activeAttemptStatus !== 'in_progress') {
      return;
    }
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [activeAttemptStatus]);

  const pageSlice = paginateQuestions(examQuestions, currentPage, QUESTIONS_PER_PAGE);

  // Smooth-scroll to a question jumped to via the question grid
  useEffect(() => {
    if (!focusedQuestionId) return;
    const isVisibleOnPage = pageSlice.items.some(q => q.id === focusedQuestionId);
    if (!isVisibleOnPage) return;

    const rafId = window.requestAnimationFrame(() => {
      const el = document.getElementById(`exam-question-${focusedQuestionId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [focusedQuestionId, pageSlice.items]);

  if (!activeAttempt || !currentExamForAttempt || examQuestions.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-center p-6">
        <AlertCircle className="w-12 h-12 text-slate-400 dark:text-slate-500 mb-3 animate-spin" />
        <p className="text-slate-600 dark:text-slate-300 font-medium">
          {t('পরীক্ষা লোড হচ্ছে...', 'Loading examination environment...')}
        </p>
      </div>
    );
  }

  // Summary counts across entire exam
  const answeredCount = examQuestions.reduce(
    (acc, q) => (activeAttempt.answers[q.id] !== undefined ? acc + 1 : acc),
    0
  );
  const unansweredCount = Math.max(0, examQuestions.length - answeredCount);
  const flaggedCount = activeAttempt.flaggedQuestionIds.length;

  const scrollToPageTop = () => {
    if (topQuestionsRef.current) {
      topQuestionsRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const goToPage = (requestedPage: number) => {
    const safePage = clampPageIndex(requestedPage, examQuestions.length, QUESTIONS_PER_PAGE);
    setFocusedQuestionId(null);
    setCurrentPage(safePage);
    updateActiveAttemptQuestionIndex(safePage * QUESTIONS_PER_PAGE);
    scrollToPageTop();
  };

  const jumpToQuestion = (globalIndex: number, questionId: string) => {
    const targetPage = getPageIndexForQuestionIndex(globalIndex, QUESTIONS_PER_PAGE);
    setCurrentPage(targetPage);
    setFocusedQuestionId(questionId);
    updateActiveAttemptQuestionIndex(globalIndex);
    setMobileDrawerOpen(false);
  };

  const confirmSubmit = () => {
    setShowSubmitModal(false);
    void submitExamAttempt(false);
  };

  // Warning thresholds
  const is5MinWarning = remainingSeconds <= 300 && remainingSeconds > 60 && !warning5MinDismissed;
  const is1MinWarning = remainingSeconds <= 60 && remainingSeconds > 0 && !warning1MinDismissed;
  const isCriticalTime = remainingSeconds <= 300;

  const optionPrefixesBn = ['ক', 'খ', 'গ', 'ঘ'];
  const optionPrefixesEn = ['A', 'B', 'C', 'D'];

  return (
    <div className="max-w-7xl mx-auto pb-12">
      {/* Offline Guard Banner during Active Exam */}
      {!isOnline && (
        <div className="mb-4 bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-900 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2 text-rose-900 dark:text-rose-200 shadow-xs">
          <div className="flex items-center gap-2.5">
            <WifiOff className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
            <span className="text-xs sm:text-sm font-semibold">
              {t(
                'ইন্টারনেট সংযোগ বিচ্ছিন্ন (অফলাইন): আপনার উত্তর ব্রাউজারে সংরক্ষিত আছে, তবে অনলাইন না হলে পরীক্ষা সার্ভারে জমা দেওয়া যাবে না।',
                'You are offline: your selected answers are saved locally, but you must reconnect before submitting the exam.'
              )}
            </span>
          </div>
        </div>
      )}

      {/* Time Expired Pending Submission Notice (e.g., if offline when timer hit 00:00) */}
      {remainingSeconds <= 0 && activeAttempt.status === 'in_progress' && (
        <div className="mb-4 bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 text-amber-950 dark:text-amber-100 shadow-sm">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="text-xs sm:text-sm font-semibold">
              {isOnline
                ? t(
                    'পরীক্ষার সময় শেষ হয়েছে। আপনার সংরক্ষিত উত্তর জমা দিতে নিচের বাটনে ক্লিক করুন।',
                    'Exam time has expired. Click below to submit your saved answers.'
                  )
                : t(
                    'পরীক্ষার সময় শেষ হয়েছে, কিন্তু অফলাইনের কারণে উত্তর জমা হয়নি। সংযোগ ফিরে এলে পুনরায় জমা দিন।',
                    'Exam time expired while offline. Reconnect and click Submit to finalize.'
                  )}
            </span>
          </div>
          <button
            type="button"
            disabled={!isOnline || isSubmittingExam}
            onClick={() => void submitExamAttempt(true)}
            className="px-3.5 py-1.5 rounded-lg bg-[#102A43] text-[#D4AF37] border border-[#D4AF37] text-xs font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {t('পুনরায় জমা দিন', 'Retry Submit')}
          </button>
        </div>
      )}

      {/* 5-minute Warning Banner */}
      {is5MinWarning && (
        <div className="mb-4 bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 rounded-xl p-3.5 flex items-center justify-between text-amber-900 dark:text-amber-100 shadow-sm">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="text-xs sm:text-sm font-semibold">
              {t(
                'সতর্কতা: পরীক্ষার সময় বাকি মাত্র ৫ মিনিট! দ্রুত উত্তরপত্র পর্যালোচনা করুন।',
                'Warning: Only 5 minutes remaining! Review your answers.'
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setWarning5MinDismissed(true)}
            className="text-xs bg-amber-200 dark:bg-amber-900 hover:bg-amber-300 dark:hover:bg-amber-800 px-2.5 py-1 rounded text-amber-900 dark:text-amber-100 font-bold cursor-pointer shrink-0"
          >
            {t('ঠিক আছে', 'OK')}
          </button>
        </div>
      )}

      {/* 1-minute Warning Banner */}
      {is1MinWarning && (
        <div className="mb-4 bg-rose-600 border border-rose-700 text-white rounded-xl p-3.5 flex items-center justify-between shadow-md">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-5 h-5 text-white shrink-0" />
            <span className="text-xs sm:text-sm font-bold">
              {t(
                'জরুরি সতর্কতা: সময় শেষ হতে ১ মিনিটেরও কম বাকি! স্বয়ংক্রিয়ভাবে জমা হবে।',
                'CRITICAL: Less than 1 minute remaining! Examination will auto-submit.'
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setWarning1MinDismissed(true)}
            className="text-xs bg-white text-rose-700 px-2.5 py-1 rounded font-bold cursor-pointer shrink-0"
          >
            {t('বুঝেছি', 'Got it')}
          </button>
        </div>
      )}

      {/* Sticky Exam Control Header */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-4 mb-6 sticky top-20 z-30 transition-colors">
        <div className="flex flex-wrap items-center justify-between gap-4">
          {/* Title & Progress */}
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <span className="text-xs font-bold text-[#B38E22] dark:text-[#D4AF37] uppercase tracking-wider">
                {currentExamForAttempt.type === 'full_mock'
                  ? t('পূর্ণাঙ্গ ৬০ মিনিট মক', '60-Min Mock')
                  : t('প্র্যাকটিস কুইজ', 'Practice Quiz')}
              </span>
              <span className="text-xs text-slate-600 dark:text-slate-300 font-semibold truncate hidden sm:inline">
                · {language === 'bn' ? currentExamForAttempt.titleBn : currentExamForAttempt.titleEn}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
              <span>
                {t('পেজ:', 'Page:')}{' '}
                <strong className="text-[#102A43] dark:text-white">
                  {pageSlice.pageNumber} / {pageSlice.totalPages}
                </strong>{' '}
                <span className="text-slate-400">
                  ({pageSlice.startNumber}–{pageSlice.endNumber} / {examQuestions.length})
                </span>
              </span>
              <span className="hidden sm:inline">·</span>
              <span className="text-emerald-700 dark:text-emerald-400">
                {t('উত্তর সম্পন্ন:', 'Answered:')} <strong>{answeredCount}</strong>
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                {t('বাকি:', 'Remaining:')} <strong>{unansweredCount}</strong>
              </span>
              <span className="hidden sm:inline text-amber-700 dark:text-amber-400">
                {t('পর্যালোচনা:', 'Flagged:')} <strong>{flaggedCount}</strong>
              </span>
            </div>
          </div>

          {/* Central Countdown Timer + Actions */}
          <div className="flex items-center gap-2 sm:gap-2.5">
            <div
              className={`flex items-center gap-2 px-3.5 sm:px-4 py-2 rounded-xl font-bold font-mono tabular-nums text-base sm:text-lg border transition ${
                isCriticalTime
                  ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800'
                  : 'bg-[#102A43] text-white border-[#243B53] shadow-inner'
              }`}
            >
              <Clock className={`w-4 h-4 ${isCriticalTime ? 'text-rose-600 dark:text-rose-400' : 'text-[#D4AF37]'}`} />
              <span>{formatSecondsToTime(remainingSeconds)}</span>
            </div>

            {/* Exit Warning Trigger */}
            <button
              type="button"
              onClick={() => setShowExitModal(true)}
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
              title={t('পরীক্ষা থেকে বের হন', 'Exit Exam')}
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t('বের হন', 'Exit')}</span>
            </button>

            {/* Mobile Navigation Drawer Toggle */}
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              className="lg:hidden min-h-[40px] p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              title="Question Palette"
            >
              <Menu className="w-5 h-5" />
            </button>

            {/* Submit Button */}
            <button
              type="button"
              onClick={() => setShowSubmitModal(true)}
              disabled={isSubmittingExam}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs sm:text-sm flex items-center gap-1.5 shadow-sm transition disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{t('জমা দিন', 'Submit')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Examination Layout: Paged Questions (Left 3 Cols) + Question Palette (Right 1 Col) */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 items-start">
        {/* Question Area (3 Cols) */}
        <div ref={topQuestionsRef} className="lg:col-span-3 space-y-4">
          {/* Top Pagination Controls */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs sm:text-sm font-bold text-[#102A43] dark:text-white tabular-nums">
              {t(
                `প্রশ্ন ${pageSlice.startNumber}–${pageSlice.endNumber} (মোট ${examQuestions.length}টি)`,
                `Questions ${pageSlice.startNumber}–${pageSlice.endNumber} of ${examQuestions.length}`
              )}
            </div>

            {pageSlice.totalPages > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => goToPage(pageSlice.pageIndex - 1)}
                  disabled={!pageSlice.hasPrevPage}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>{t('পূর্ববর্তী', 'Prev')}</span>
                </button>

                {Array.from({ length: pageSlice.totalPages }, (_, pIdx) => {
                  const rStart = pIdx * QUESTIONS_PER_PAGE + 1;
                  const rEnd = Math.min((pIdx + 1) * QUESTIONS_PER_PAGE, examQuestions.length);
                  const isCurrPage = pIdx === pageSlice.pageIndex;
                  return (
                    <button
                      key={pIdx}
                      type="button"
                      onClick={() => goToPage(pIdx)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer tabular-nums ${
                        isCurrPage
                          ? 'bg-[#102A43] text-[#D4AF37] border-[#102A43] dark:border-[#D4AF37]'
                          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                      }`}
                    >
                      {rStart}–{rEnd}
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={() => goToPage(pageSlice.pageIndex + 1)}
                  disabled={!pageSlice.hasNextPage}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold bg-[#102A43] text-white hover:bg-[#243B53] disabled:opacity-40 cursor-pointer"
                >
                  <span>{t('পরবর্তী', 'Next')}</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* 25 Questions on the Current Page */}
          {pageSlice.items.map((q, localIdx) => {
            const globalIndex = pageSlice.startIndex + localIdx;
            const selectedOptionIndex = activeAttempt.answers[q.id];
            const isQuestionAnswered = selectedOptionIndex !== undefined;
            const isFlagged = activeAttempt.flaggedQuestionIds.includes(q.id);
            const isFocused = focusedQuestionId === q.id;

            return (
              <div
                key={q.id}
                id={`exam-question-${q.id}`}
                className={`bg-white dark:bg-slate-900 rounded-2xl border shadow-sm p-5 sm:p-7 transition ${
                  isFocused
                    ? 'border-[#D4AF37] ring-2 ring-[#D4AF37]/40'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                {/* Question Header Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-4 mb-5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`w-8 h-8 rounded-lg font-bold flex items-center justify-center text-sm tabular-nums ${
                        isQuestionAnswered
                          ? 'bg-[#102A43] text-[#D4AF37]'
                          : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-300'
                      }`}
                    >
                      {globalIndex + 1}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 font-semibold uppercase tracking-wider">
                      {q.difficulty.toUpperCase()} · 1.0 {t('নম্বর', 'Mark')}
                    </span>
                    <span
                      className={`font-bold ${
                        isQuestionAnswered
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      · {isQuestionAnswered ? t('উত্তর সম্পন্ন', 'Answered') : t('বাকি', 'Remaining')}
                    </span>
                    {q.examYear && (
                      <span className="text-amber-800 dark:text-amber-300 font-bold">
                        · {t(`বার কাউন্সিল ${q.examYear}`, `Bar Council ${q.examYear}`)}
                      </span>
                    )}
                    {q.isDemoSample && (
                      <span className="text-[11px] font-bold text-amber-700 dark:text-amber-300">
                        · DEMO
                      </span>
                    )}
                  </div>

                  {/* Action Buttons: Mark for Review & Clear */}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleFlagQuestion(q.id)}
                      className={`min-h-[36px] flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition border cursor-pointer ${
                        isFlagged
                          ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-700'
                          : 'text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                      title="Mark this question to review later"
                    >
                      <Flag
                        className={`w-3.5 h-3.5 ${
                          isFlagged ? 'fill-amber-600 text-amber-600 dark:text-amber-400' : 'text-slate-400'
                        }`}
                      />
                      <span>
                        {isFlagged
                          ? t('চিহ্নিত', 'Flagged')
                          : t('পর্যালোচনা', 'Review')}
                      </span>
                    </button>

                    {isQuestionAnswered && (
                      <button
                        type="button"
                        onClick={() => clearActiveAnswer(q.id)}
                        className="min-h-[36px] flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-rose-200 dark:border-rose-900 transition cursor-pointer"
                        title="Clear selected option"
                      >
                        <Eraser className="w-3.5 h-3.5" />
                        <span>{t('মুছে ফেলুন', 'Clear')}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Question Text */}
                <div className="mb-6">
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white leading-relaxed">
                    {language === 'bn' ? q.questionBn : q.questionEn}
                  </h2>
                  {q.questionEn && q.questionEn !== q.questionBn && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 font-serif italic pl-3 border-l border-slate-200 dark:border-slate-700">
                      {language === 'bn' ? q.questionEn : q.questionBn}
                    </p>
                  )}
                </div>

                {/* Options List (No answers or explanations revealed during active timed exam) */}
                <div className="space-y-2.5">
                  {(language === 'bn' ? q.optionsBn : q.optionsEn).map((optText, optIdx) => {
                    const isSelected = selectedOptionIndex === optIdx;
                    const prefix = language === 'bn' ? optionPrefixesBn[optIdx] : optionPrefixesEn[optIdx];

                    return (
                      <button
                        key={optIdx}
                        type="button"
                        onClick={() => saveActiveAnswer(q.id, optIdx)}
                        className={`min-h-[48px] w-full p-3.5 sm:p-4 rounded-xl text-left border-2 transition-all flex items-start gap-3.5 group cursor-pointer ${
                          isSelected
                            ? 'border-[#102A43] dark:border-[#D4AF37] bg-slate-50 dark:bg-slate-800 shadow-sm ring-1 ring-[#D4AF37]'
                            : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50/60 dark:hover:bg-slate-800/60 bg-white dark:bg-slate-900'
                        }`}
                      >
                        <span
                          className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs shrink-0 mt-0.5 transition ${
                            isSelected
                              ? 'bg-[#102A43] text-[#D4AF37]'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 group-hover:bg-slate-200 dark:group-hover:bg-slate-700'
                          }`}
                        >
                          {prefix}
                        </span>

                        <span
                          className={`text-sm sm:text-base leading-relaxed ${
                            isSelected ? 'font-bold text-[#102A43] dark:text-white' : 'text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {optText}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Bottom Page Navigation Controls */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-4 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => goToPage(pageSlice.pageIndex - 1)}
              disabled={!pageSlice.hasPrevPage}
              className="min-h-[44px] flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>{t('পূর্ববর্তী পেজ', 'Previous Page')}</span>
            </button>

            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
              {t(
                `পেজ ${pageSlice.pageNumber} / ${pageSlice.totalPages} (প্রশ্ন ${pageSlice.startNumber}–${pageSlice.endNumber})`,
                `Page ${pageSlice.pageNumber} / ${pageSlice.totalPages} (${pageSlice.startNumber}–${pageSlice.endNumber})`
              )}
            </span>

            {pageSlice.hasNextPage ? (
              <button
                type="button"
                onClick={() => goToPage(pageSlice.pageIndex + 1)}
                className="min-h-[44px] flex items-center gap-1.5 px-5 py-2 rounded-xl text-sm font-bold bg-[#102A43] text-white hover:bg-[#243B53] transition cursor-pointer"
              >
                <span>{t('পরবর্তী পেজ', 'Next Page')}</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowSubmitModal(true)}
                disabled={isSubmittingExam}
                className="min-h-[44px] flex items-center gap-1.5 px-5 py-2 rounded-xl text-sm font-bold bg-[#102A43] text-[#D4AF37] border border-[#D4AF37] hover:bg-[#243B53] transition shadow-sm cursor-pointer disabled:opacity-50"
              >
                <span>{t('ফলাফল জমা দিন', 'Submit Exam')}</span>
                <Send className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Anti-Cheating & Exam Integrity Notice */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-500 dark:text-slate-400 flex items-start gap-3">
            <ShieldCheck className="w-4 h-4 text-[#D4AF37] shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-slate-700 dark:text-slate-200 block mb-0.5">
                {t(
                  'পরীক্ষার নিয়ম ও সার্ভার অখণ্ডতা (Exam Rules & Timing Authority)',
                  'Exam Rules & Timing Authority'
                )}
              </span>
              <span>
                {t(
                  'সার্ভার নিয়ন্ত্রিত সময়সীমা অপরিবর্তনীয়। পেজ পরিবর্তন বা ব্রাউজার রিফ্রেশ করলেও মূল শেষ সময় বজায় থাকবে এবং আপনার উত্তর সংরক্ষিত থাকবে।',
                  'Server-authoritative timer cannot be reset by changing pages or reloading. Your answers remain saved.'
                )}
              </span>
            </div>
          </div>
        </div>

        {/* Right Palette (Question Navigation Grid - Desktop) */}
        <div className="hidden lg:block lg:col-span-1">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-5 sticky top-40">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-bold text-[#102A43] dark:text-white text-sm">
                {t('প্রশ্ন সূচি ও অবস্থা', 'Question Palette')}
              </h3>
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                {answeredCount}/{examQuestions.length}
              </span>
            </div>

            {/* Legend */}
            <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-600 dark:text-slate-300 mb-4 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm bg-[#102A43] dark:bg-[#D4AF37]" />
                <span>{t('উত্তর সম্পন্ন', 'Answered')}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700" />
                <span>{t('অনুত্তর', 'Remaining')}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm bg-amber-100 dark:bg-amber-900/60 border border-[#D4AF37]" />
                <span>{t('পর্যালোচনা', 'Review')}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm ring-2 ring-[#D4AF37] bg-white dark:bg-slate-900" />
                <span>{t('বর্তমান পেজ', 'Current Page')}</span>
              </div>
            </div>

            {/* Numbers Grid */}
            <div className="grid grid-cols-5 gap-2 max-h-[380px] overflow-y-auto pr-1">
              {examQuestions.map((q, idx) => {
                const isAns = activeAttempt.answers[q.id] !== undefined;
                const isFlg = activeAttempt.flaggedQuestionIds.includes(q.id);
                const isOnPage = idx >= pageSlice.startIndex && idx <= pageSlice.endIndex;
                const isCurrFocus = focusedQuestionId === q.id;

                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => jumpToQuestion(idx, q.id)}
                    className={`h-9 rounded-lg font-bold text-xs font-mono tabular-nums transition flex items-center justify-center relative cursor-pointer ${
                      isCurrFocus
                        ? 'ring-2 ring-[#D4AF37] ring-offset-1 dark:ring-offset-slate-900 font-extrabold'
                        : isOnPage
                        ? 'ring-1 ring-[#D4AF37]'
                        : ''
                    } ${
                      isFlg
                        ? 'bg-amber-100 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200 border border-[#D4AF37]'
                        : isAns
                        ? 'bg-[#102A43] dark:bg-[#D4AF37] text-white dark:text-[#102A43]'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {idx + 1}
                    {isFlg && (
                      <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-[#D4AF37]" />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Submit Action in Sidebar */}
            <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowSubmitModal(true)}
                disabled={isSubmittingExam}
                className="w-full py-2.5 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{t('চূড়ান্ত জমা দিন', 'Final Submit')}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Mobile Question Palette Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <div className="relative ml-auto w-80 max-w-full bg-white dark:bg-slate-900 h-full shadow-2xl p-5 flex flex-col z-10 border-l border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-bold text-slate-900 dark:text-white">{t('প্রশ্ন সূচি', 'Question Palette')}</h3>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="py-4 grid grid-cols-5 gap-2 overflow-y-auto flex-1">
              {examQuestions.map((q, idx) => {
                const isAns = activeAttempt.answers[q.id] !== undefined;
                const isFlg = activeAttempt.flaggedQuestionIds.includes(q.id);
                const isOnPage = idx >= pageSlice.startIndex && idx <= pageSlice.endIndex;
                const isCurrFocus = focusedQuestionId === q.id;

                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => jumpToQuestion(idx, q.id)}
                    className={`h-10 rounded-lg font-bold text-xs font-mono tabular-nums flex items-center justify-center cursor-pointer ${
                      isCurrFocus
                        ? 'ring-2 ring-[#D4AF37] ring-offset-1 dark:ring-offset-slate-900'
                        : isOnPage
                        ? 'ring-1 ring-[#D4AF37]'
                        : ''
                    } ${
                      isFlg
                        ? 'bg-amber-100 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700'
                        : isAns
                        ? 'bg-[#102A43] dark:bg-[#D4AF37] text-white dark:text-[#102A43]'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setMobileDrawerOpen(false);
                  setShowSubmitModal(true);
                }}
                className="w-full py-3 rounded-xl bg-[#102A43] text-[#D4AF37] border border-[#D4AF37] font-bold text-sm cursor-pointer"
              >
                {t('পরীক্ষা জমা দিন', 'Submit Exam')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Exit Warning Modal */}
      {showExitModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/65 backdrop-blur-xs"
          onClick={() => setShowExitModal(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800"
            onClick={e => e.stopPropagation()}
          >
            <div className="w-12 h-12 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 flex items-center justify-center mb-4">
              <AlertTriangle className="w-6 h-6" />
            </div>

            <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-2">
              {t('পরীক্ষা ছেড়ে বের হতে চান?', 'Leave Active Exam?')}
            </h3>

            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mb-6 leading-relaxed">
              {t(
                'সার্ভার-নিয়ন্ত্রিত ৬০ মিনিটের ঘড়ি থামানো যায় না। আপনি এখন ড্যাশবোর্ডে ফিরে গেলেও আপনার সংরক্ষিত উত্তর অক্ষত থাকবে, তবে নির্ধারিত সময় শেষ হওয়ার আগেই ফিরে এসে জমা দিতে হবে।',
                'The server-authoritative countdown will NOT pause if you leave. Your saved answers stay preserved, so make sure to return and submit before time expires.'
              )}
            </p>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowExitModal(false)}
                className="w-1/2 min-h-[44px] py-2.5 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs sm:text-sm transition cursor-pointer"
              >
                {t('পরীক্ষা চালিয়ে যান', 'Continue Exam')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowExitModal(false);
                  setActiveScreen('dashboard');
                }}
                className="w-1/2 min-h-[44px] py-2.5 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-bold text-xs sm:text-sm transition cursor-pointer"
              >
                {t('ড্যাশবোর্ডে যান', 'Exit to Dashboard')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Submission Confirmation Modal */}
      {showSubmitModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-100 dark:border-slate-800">
            <div className="w-12 h-12 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 flex items-center justify-center mb-4">
              <Send className="w-6 h-6" />
            </div>

            <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-2">
              {t('পরীক্ষা কি নিশ্চিতভাবে জমা দিতে চান?', 'Confirm Exam Submission')}
            </h3>

            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mb-6 leading-relaxed">
              {t(
                'জমা দেওয়ার পর আর উত্তর পরিবর্তন করা সম্ভব হবে না। আপনার ফলাফল তাৎক্ষণিকভাবে নেগেটিভ মার্কিংসহ স্বয়ংক্রিয়ভাবে হিসাব করা হবে।',
                'Once submitted, answers cannot be modified. Your score will be calculated immediately according to official marking rules.'
              )}
            </p>

            {/* Submission Status Summary */}
            <div className="bg-slate-50 dark:bg-slate-800/70 rounded-xl p-4 border border-slate-200 dark:border-slate-700 mb-6 space-y-2 text-xs sm:text-sm tabular-nums">
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">{t('মোট প্রশ্ন:', 'Total Questions:')}</span>
                <strong className="text-slate-900 dark:text-white">{examQuestions.length}</strong>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">{t('উত্তর দেওয়া সম্পন্ন:', 'Answered:')}</span>
                <strong className="text-emerald-700 dark:text-emerald-400 font-bold">{answeredCount}</strong>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">{t('অনুত্তর অবশিষ্ট:', 'Unanswered:')}</span>
                <strong className="text-rose-600 dark:text-rose-400 font-bold">{unansweredCount}</strong>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">{t('পর্যালোচনায় চিহ্নিত:', 'Marked for Review:')}</span>
                <strong className="text-amber-600 dark:text-amber-400 font-bold">{flaggedCount}</strong>
              </div>
            </div>

            {!isOnline && (
              <div className="mb-4 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200 text-xs font-semibold flex items-start gap-2">
                <WifiOff className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <span>
                  {t(
                    'অফলাইন অবস্থায় পরীক্ষা জমা দেওয়া সম্ভব নয়। ইন্টারনেট সংযোগ ফিরে এলে জমা দিন।',
                    'Cannot submit exam while offline. Please reconnect to the internet.'
                  )}
                </span>
              </div>
            )}

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowSubmitModal(false)}
                className="w-1/2 min-h-[44px] py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs sm:text-sm hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer"
              >
                {t('ফিরে যান', 'Return to Exam')}
              </button>
              <button
                type="button"
                onClick={confirmSubmit}
                disabled={isSubmittingExam || !isOnline}
                className="w-1/2 min-h-[44px] py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs sm:text-sm transition shadow-sm cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {t('হ্যাঁ, জমা দিন', 'Yes, Finalize')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
