import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crown,
  Send,
  ShieldCheck,
  Sparkles,
  WifiOff
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import {
  apiFetchVerificationOverview,
  apiSaveVerificationAnswer,
  apiStartVerificationExam,
  apiSubmitVerificationExam,
  type VerificationExamOverviewResponse
} from '../lib/api';
import {
  QUESTIONS_PER_PAGE,
  computeRemainingSecondsFromDeadline,
  paginateQuestions,
  shouldAutoSubmitExam
} from '../lib/questionPagination';
import type { Question, VerificationAttempt, VerificationPromoGrant } from '../types';
import { formatSecondsToTime } from '../utils/scoring';

export const VerificationExamView: React.FC = () => {
  const {
    language,
    t,
    currentUser,
    isLoggedIn,
    setActiveScreen,
    setActiveVerificationAttemptStatus,
    refreshSessionSubscription
  } = useApp();

  const isOnline = useOnlineStatus();

  const [overview, setOverview] = useState<VerificationExamOverviewResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Participant intake state
  const [fullName, setFullName] = useState<string>(isLoggedIn ? currentUser.name : '');
  const [mobile, setMobile] = useState<string>(isLoggedIn ? currentUser.phone : '');
  const [email, setEmail] = useState<string>(isLoggedIn ? currentUser.email : '');
  const [institution, setInstitution] = useState<string>('');
  const [educationLevel, setEducationLevel] = useState<string>('');
  const [consentAccepted, setConsentAccepted] = useState<boolean>(false);
  const [starting, setStarting] = useState<boolean>(false);

  // Active timed session state
  const [attempt, setAttempt] = useState<VerificationAttempt | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [currentPage, setCurrentPage] = useState<number>(0);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(3600);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [showSubmitConfirm, setShowSubmitConfirm] = useState<boolean>(false);

  // Post-submission promo scorecard state
  const [submittedResult, setSubmittedResult] = useState<{
    attempt: VerificationAttempt;
    eligibility?: { eligible: boolean; reasonBn: string; reasonEn: string };
    promoGranted: boolean;
    promoMessage?: string;
    grant?: VerificationPromoGrant | null;
    remainingPromoSlots: number;
  } | null>(null);

  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoSubmittedRef = useRef<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    const res = await apiFetchVerificationOverview();
    if (res.ok && res.data) {
      setOverview(res.data);
      if (res.data.myAttempt && res.data.myAttempt.status === 'in_progress') {
        setAttempt(res.data.myAttempt);
        setQuestions(res.data.myAttempt.questions || []);
        setAnswers(res.data.myAttempt.answers || {});
        setActiveVerificationAttemptStatus('in_progress');
      } else {
        setActiveVerificationAttemptStatus(null);
      }
    } else if (!res.ok) {
      setErrorMsg(res.message || t('তথ্য লোড করা যায়নি।', 'Failed to load verification exam details.'));
    }
    setLoading(false);
  }, [setActiveVerificationAttemptStatus, t]);

  useEffect(() => {
    void loadOverview();
    return () => {
      setActiveVerificationAttemptStatus(null);
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, [loadOverview, setActiveVerificationAttemptStatus]);

  useEffect(() => {
    if (isLoggedIn) {
      if (!fullName && currentUser.name) setFullName(currentUser.name);
      if (!mobile && currentUser.phone) setMobile(currentUser.phone);
      if (!email && currentUser.email) setEmail(currentUser.email);
    }
  }, [isLoggedIn, currentUser.name, currentUser.phone, currentUser.email, fullName, mobile, email]);

  const handleSubmitExam = useCallback(
    async (isAutoTimeout = false) => {
      if (!attempt || submitting) return;
      setSubmitting(true);
      setShowSubmitConfirm(false);
      setErrorMsg(null);
      try {
        const res = await apiSubmitVerificationExam(attempt.id, answers, isAutoTimeout);
        if (!res.ok || !res.data) {
          setErrorMsg(res.message || t('পরীক্ষা জমা দেওয়া যায়নি।', 'Failed to submit verification exam.'));
          setSubmitting(false);
          return;
        }
        const finalAttempt = res.data.attempt;
        setAttempt(finalAttempt);
        setActiveVerificationAttemptStatus(finalAttempt.status);
        setSubmittedResult({
          attempt: finalAttempt,
          eligibility: res.data.eligibility,
          promoGranted: Boolean(res.data.promoResult?.granted),
          promoMessage:
            language === 'bn'
              ? res.data.promoResult?.reasonBn || res.data.eligibility?.reasonBn
              : res.data.promoResult?.reasonEn || res.data.eligibility?.reasonEn,
          grant: res.data.promoResult?.grant,
          remainingPromoSlots: res.data.promoResult?.remainingPromoSlots ?? 0
        });
        if (res.data.promoResult?.granted) {
          await refreshSessionSubscription();
        }
        await apiFetchVerificationOverview().then(ov => {
          if (ov.ok && ov.data) setOverview(ov.data);
        });
      } finally {
        setSubmitting(false);
      }
    },
    [attempt, answers, language, refreshSessionSubscription, setActiveVerificationAttemptStatus, submitting, t]
  );

  // Authoritative server deadline timer
  const attemptId = attempt?.id;
  const attemptStatus = attempt?.status;
  const attemptDeadline = attempt?.deadlineTime;

  useEffect(() => {
    if (!attemptId || attemptStatus !== 'in_progress' || !attemptDeadline) return;
    const sync = () => {
      const diff = computeRemainingSecondsFromDeadline(attemptDeadline);
      setRemainingSeconds(diff);
      if (shouldAutoSubmitExam(attemptDeadline, attemptStatus) && autoSubmittedRef.current !== attemptId) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
        autoSubmittedRef.current = attemptId;
        void handleSubmitExam(true);
        return true;
      }
      return false;
    };
    if (sync()) return;
    const timer = setInterval(() => {
      if (sync()) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [attemptId, attemptStatus, attemptDeadline, handleSubmitExam]);

  // Tab reload / close guard while attempt is active
  useEffect(() => {
    if (typeof window === 'undefined' || attemptStatus !== 'in_progress') return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [attemptStatus]);

  const handleStartExam = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStarting(true);
    try {
      const res = await apiStartVerificationExam({
        fullName: fullName.trim(),
        mobile: mobile.trim(),
        email: email.trim(),
        institution: institution.trim() || undefined,
        educationLevel: educationLevel.trim() || undefined,
        consentAccepted
      });
      if (!res.ok || !res.data?.success) {
        setErrorMsg(res.message || t('পরীক্ষা শুরু করা যায়নি।', 'Unable to start verification exam.'));
        return;
      }
      setAttempt(res.data.attempt);
      setQuestions(res.data.questions || res.data.attempt.questions || []);
      setAnswers(res.data.attempt.answers || {});
      setCurrentPage(0);
      setRemainingSeconds(computeRemainingSecondsFromDeadline(res.data.deadlineTime));
      setActiveVerificationAttemptStatus('in_progress');
    } finally {
      setStarting(false);
    }
  };

  const handlePickOption = (questionId: string, optIdx: number) => {
    const nextAnswers = { ...answers, [questionId]: optIdx };
    setAnswers(nextAnswers);
    if (attempt && attempt.status === 'in_progress') {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
      const targetAttemptId = attempt.id;
      autoSaveTimerRef.current = setTimeout(() => {
        void apiSaveVerificationAnswer(targetAttemptId, nextAnswers);
      }, 900);
    }
  };

  const pageSlice = useMemo(
    () => paginateQuestions(questions, currentPage, QUESTIONS_PER_PAGE),
    [questions, currentPage]
  );

  if (loading && !overview) {
    return (
      <div className="max-w-4xl mx-auto py-16 text-center text-sm text-slate-500 dark:text-slate-400">
        {t('ভেরিফিকেশন পরীক্ষার তথ্য লোড হচ্ছে...', 'Loading Verification Exam portal...')}
      </div>
    );
  }

  // Post-Submission Result Card
  if (submittedResult) {
    const att = submittedResult.attempt;
    return (
      <div className="max-w-3xl mx-auto pb-16 space-y-6">
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-sm space-y-6">
          <div className="flex items-start gap-4">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
                submittedResult.promoGranted
                  ? 'bg-[#102A43] text-[#D4AF37]'
                  : 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {submittedResult.promoGranted ? <Crown className="w-6 h-6" /> : <CheckCircle2 className="w-6 h-6" />}
            </div>
            <div className="space-y-1">
              <p className="text-xs font-bold uppercase tracking-wider text-[#B38E22] dark:text-[#D4AF37]">
                {t('৬০ মিনিটের ভেরিফিকেশন পরীক্ষা সম্পন্ন', '60-Minute Verification Exam Completed')}
              </p>
              <h1 className="text-xl sm:text-2xl font-black text-[#102A43] dark:text-white">
                {att.fullName}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {att.mobile} · {att.email}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 block">{t('স্কোর', 'Net Score')}</span>
              <strong className="text-lg font-mono font-black text-[#102A43] dark:text-[#D4AF37]">
                {att.finalScore ?? 0} / {att.totalQuestions}
              </strong>
            </div>
            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 block">{t('শতাংশ', 'Percentage')}</span>
              <strong className="text-lg font-mono font-black text-[#102A43] dark:text-white">
                {att.percentage ?? 0}%
              </strong>
            </div>
            <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
              <span className="text-[11px] text-emerald-700 dark:text-emerald-300 block">{t('সঠিক', 'Correct')}</span>
              <strong className="text-lg font-mono font-black text-emerald-800 dark:text-emerald-300">
                {att.correctCount ?? 0}
              </strong>
            </div>
            <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800">
              <span className="text-[11px] text-rose-700 dark:text-rose-300 block">{t('ভুল', 'Wrong')}</span>
              <strong className="text-lg font-mono font-black text-rose-800 dark:text-rose-300">
                {att.incorrectCount ?? 0}
              </strong>
            </div>
          </div>

          <div
            className={`p-5 rounded-2xl border space-y-2 ${
              submittedResult.promoGranted
                ? 'bg-gradient-to-r from-[#102A43] to-[#243B53] text-white border-[#D4AF37]'
                : 'bg-amber-50 dark:bg-amber-950/30 text-amber-950 dark:text-amber-100 border-amber-200 dark:border-amber-800'
            }`}
          >
            <div className="flex items-center gap-2 font-black text-sm">
              <Award className="w-5 h-5 text-[#D4AF37]" />
              <span>
                {submittedResult.promoGranted
                  ? t('১ মাসের ফ্রি প্রো অ্যাক্সেস সক্রিয় হয়েছে!', '1-Month Free Pro Promo Granted!')
                  : t('প্রোমো অ্যাক্সেস স্ট্যাটাস', 'Promotional Grant Status')}
              </span>
            </div>
            <p className="text-xs sm:text-sm leading-relaxed opacity-90">
              {submittedResult.promoMessage}
            </p>
            {submittedResult.grant && (
              <p className="text-[11px] font-mono text-[#D4AF37]">
                Grant #{submittedResult.grant.grantNumber} · {t('মেয়াদ:', 'Valid until:')}{' '}
                {new Date(submittedResult.grant.expiresAt).toLocaleDateString()}
              </p>
            )}
            <p className="text-[11px] opacity-75">
              {t(
                `অবশিষ্ট প্রোমো স্লট: ${submittedResult.remainingPromoSlots}টি`,
                `Remaining promo slots: ${submittedResult.remainingPromoSlots}`
              )}
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setActiveScreen(isLoggedIn ? 'dashboard' : 'landing')}
              className="px-5 py-2.5 rounded-xl bg-[#102A43] text-[#D4AF37] border border-[#D4AF37] text-xs font-bold cursor-pointer"
            >
              {isLoggedIn ? t('ড্যাশবোর্ডে যান', 'Go to Dashboard') : t('হোমে ফিরুন', 'Return Home')}
            </button>
            <button
              type="button"
              onClick={() => setActiveScreen('subjects')}
              className="px-5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#102A43] dark:text-slate-100 text-xs font-bold cursor-pointer"
            >
              {t('বিষয়ভিত্তিক অনুশীলন', 'Practice Subjects')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Active Timed 60-Min Verification Exam Mode
  if (attempt && attempt.status === 'in_progress' && questions.length > 0) {
    const answeredCount = Object.keys(answers).length;
    const optionPrefixesBn = ['ক', 'খ', 'গ', 'ঘ'];
    const optionPrefixesEn = ['A', 'B', 'C', 'D'];
    const isCritical = remainingSeconds <= 300;

    return (
      <div className="max-w-5xl mx-auto pb-16 space-y-5">
        {!isOnline && (
          <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-200 text-xs font-semibold flex items-center gap-2">
            <WifiOff className="w-4 h-4 shrink-0" />
            <span>
              {t(
                'ইন্টারনেট সংযোগ বিচ্ছিন্ন। জমা দেওয়ার আগে সংযোগ পুনঃস্থাপন করুন।',
                'Offline detected. Reconnect before submitting your verification exam.'
              )}
            </span>
          </div>
        )}

        {/* Sticky Timer Header */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-sm sticky top-[4.6rem] z-30 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase text-[#B38E22] dark:text-[#D4AF37]">
              {t('অনলাইন ভেরিফিকেশন মূল্যায়ন', 'Online Verification Assessment')}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {t('উত্তর সম্পন্ন:', 'Answered:')}{' '}
              <strong className="font-mono text-[#102A43] dark:text-white">
                {answeredCount} / {questions.length}
              </strong>{' '}
              · {t('পেজ', 'Page')} {pageSlice.pageNumber}/{pageSlice.totalPages}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div
              className={`px-3.5 py-2 rounded-xl font-mono font-bold text-base border flex items-center gap-2 ${
                isCritical
                  ? 'bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-700'
                  : 'bg-[#102A43] text-[#D4AF37] border-[#243B53]'
              }`}
            >
              <Clock className="w-4 h-4" />
              <span>{formatSecondsToTime(remainingSeconds)}</span>
            </div>

            <button
              type="button"
              onClick={() => setShowSubmitConfirm(true)}
              disabled={submitting || !isOnline}
              className="px-4 py-2 rounded-xl bg-[#218838] hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{t('জমা দিন', 'Submit')}</span>
            </button>
          </div>
        </div>

        {/* Questions List */}
        <div className="space-y-4">
          {pageSlice.items.map((q, localIdx) => {
            const globalIdx = pageSlice.startIndex + localIdx;
            const picked = answers[q.id];
            const opts = language === 'bn' ? q.optionsBn : q.optionsEn?.length ? q.optionsEn : q.optionsBn;

            return (
              <div
                key={q.id}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4"
              >
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-mono font-bold text-[#102A43] dark:text-[#D4AF37]">
                    {t(`প্রশ্ন ${globalIdx + 1}`, `Question ${globalIdx + 1}`)}
                  </span>
                  <span>{picked !== undefined ? t('উত্তরিত', 'Answered') : t('বাকি', 'Pending')}</span>
                </div>

                <h3 className="text-sm sm:text-base font-bold text-[#102A43] dark:text-white leading-relaxed">
                  {language === 'bn' ? q.questionBn : q.questionEn || q.questionBn}
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {opts.map((optText, optIdx) => {
                    const selected = picked === optIdx;
                    const prefix =
                      language === 'bn' ? optionPrefixesBn[optIdx] : optionPrefixesEn[optIdx];
                    return (
                      <button
                        key={optIdx}
                        type="button"
                        onClick={() => handlePickOption(q.id, optIdx)}
                        className={`p-3.5 rounded-xl border text-left text-xs sm:text-sm flex items-start gap-2.5 cursor-pointer transition ${
                          selected
                            ? 'bg-[#102A43] text-white border-[#D4AF37] ring-1 ring-[#D4AF37]'
                            : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#D4AF37]'
                        }`}
                      >
                        <span className="font-bold shrink-0">{prefix}.</span>
                        <span>{optText}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* Pagination Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <button
            type="button"
            disabled={!pageSlice.hasPrevPage}
            onClick={() => {
              setCurrentPage(p => Math.max(0, p - 1));
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="px-4 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-bold text-[#102A43] dark:text-slate-100 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>{t('পূর্ববর্তী', 'Previous')}</span>
          </button>

          {pageSlice.hasNextPage ? (
            <button
              type="button"
              onClick={() => {
                setCurrentPage(p => p + 1);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="px-5 py-2.5 rounded-xl bg-[#102A43] text-[#D4AF37] text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <span>{t('পরবর্তী পেজ', 'Next Page')}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowSubmitConfirm(true)}
              disabled={submitting || !isOnline}
              className="px-5 py-2.5 rounded-xl bg-[#218838] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{t('চূড়ান্ত জমা দিন', 'Final Submit')}</span>
            </button>
          )}
        </div>

        {showSubmitConfirm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
            <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 space-y-4">
              <h3 className="text-lg font-black text-[#102A43] dark:text-white">
                {t('ভেরিফিকেশন পরীক্ষা জমা দেবেন?', 'Submit Verification Exam?')}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                {t(
                  `আপনি ${questions.length}টি প্রশ্নের মধ্যে ${answeredCount}টির উত্তর দিয়েছেন। জমা দিলে সার্ভার তাৎক্ষণিক স্কোর ও প্রোমো যোগ্যতা নির্ধারণ করবে।`,
                  `You have answered ${answeredCount} of ${questions.length} questions. Submission evaluates your score and promotional eligibility immediately.`
                )}
              </p>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowSubmitConfirm(false)}
                  className="w-1/2 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  {t('ফিরে যান', 'Cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => void handleSubmitExam(false)}
                  disabled={submitting}
                  className="w-1/2 py-2.5 rounded-xl bg-[#218838] text-white text-xs font-bold cursor-pointer"
                >
                  {submitting ? t('জমা হচ্ছে...', 'Submitting...') : t('হ্যাঁ, জমা দিন', 'Confirm Submit')}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Landing / Participant Intake Screen
  const cfg = overview?.config;
  const remainingSlots = overview?.remainingPromoSlots ?? 20;
  const promoLimit = cfg?.promoGrantLimit ?? 20;
  const myExistingGrant = overview?.myGrant;
  const myCompletedAttempt =
    overview?.myAttempt && overview.myAttempt.status !== 'in_progress' ? overview.myAttempt : null;

  return (
    <div className="max-w-4xl mx-auto pb-16 space-y-6">
      <button
        type="button"
        onClick={() => setActiveScreen(isLoggedIn ? 'dashboard' : 'tests')}
        className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 dark:text-slate-400 hover:text-[#102A43] dark:hover:text-[#D4AF37] cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>{t('ফিরে যান', 'Back')}</span>
      </button>

      {/* Promo Hero Card */}
      <div className="rounded-3xl bg-[#102A43] text-white border border-[#243B53] p-6 sm:p-8 shadow-xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2 text-xs font-bold text-[#D4AF37]">
            <Sparkles className="w-4 h-4" />
            <span>{t('স্বতন্ত্র ৬০ মিনিটের অনলাইন মূল্যায়ন', 'Dedicated 60-Minute Online Assessment')}</span>
          </div>
          <span className="font-mono text-xs font-black px-3 py-1 rounded-xl bg-[#D4AF37] text-[#102A43]">
            {remainingSlots} / {promoLimit} {t('ফ্রি স্লট বাকি', 'Promo Slots Left')}
          </span>
        </div>

        <h1 className="text-2xl sm:text-3xl font-black tracking-tight">
          {cfg ? (language === 'bn' ? cfg.titleBn : cfg.titleEn) : t('অনলাইন ভেরিফিকেশন পরীক্ষা', 'Online Verification Exam')}
        </h1>
        <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-2xl">
          {cfg
            ? language === 'bn'
              ? cfg.descriptionBn
              : cfg.descriptionEn
            : t(
                '৬০ মিনিটের নির্ধারিত ভেরিফিকেশন পরীক্ষায় অংশ নিন। প্রথম ২০ জন যোগ্য পরীক্ষার্থী পাবেন ১ মাসের (৩০ দিন) ফ্রি প্রো অ্যাক্সেস।',
                'Take the dedicated 60-minute assessment. The first 20 eligible participants receive 1 month (30 days) of free Pro access.'
              )}
        </p>

        <div className="flex flex-wrap gap-4 text-xs text-slate-300 pt-1">
          <span className="flex items-center gap-1.5">
            <Clock className="w-4 h-4 text-[#D4AF37]" />
            <strong>{cfg?.durationMinutes ?? 60} {t('মিনিট', 'Minutes')}</strong>
          </span>
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[#D4AF37]" />
            <span>{t('সার্ভার-টাইমড ও ডুপ্লিকেট সুরক্ষিত', 'Server-timed & duplicate protected')}</span>
          </span>
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {myExistingGrant ? (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-[#D4AF37] p-6 sm:p-8 space-y-3">
          <div className="flex items-center gap-2.5 text-[#102A43] dark:text-[#D4AF37] font-black text-lg">
            <Crown className="w-5 h-5" />
            <span>{t('আপনার ১ মাসের ফ্রি প্রোমো অ্যাক্সেস সক্রিয় আছে', 'Your 1-Month Promo Access is Active')}</span>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
            Grant #{myExistingGrant.grantNumber} · {myExistingGrant.fullName} ·{' '}
            {t('মেয়াদ শেষ:', 'Expires:')} {new Date(myExistingGrant.expiresAt).toLocaleDateString()}
          </p>
          <button
            type="button"
            onClick={() => setActiveScreen('subjects')}
            className="px-5 py-2.5 rounded-xl bg-[#102A43] text-[#D4AF37] text-xs font-bold cursor-pointer"
          >
            {t('প্রস্তুতি শুরু করুন', 'Start Practicing')}
          </button>
        </div>
      ) : myCompletedAttempt && !cfg?.allowDuplicateAttempt ? (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-3">
          <h2 className="text-lg font-black text-[#102A43] dark:text-white">
            {t('আপনি ইতিমধ্যেই ভেরিফিকেশন পরীক্ষা সম্পন্ন করেছেন', 'You Already Completed the Verification Exam')}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
            {t('অর্জিত স্কোর:', 'Score:')}{' '}
            <strong className="font-mono">
              {myCompletedAttempt.finalScore ?? 0} / {myCompletedAttempt.totalQuestions} ({myCompletedAttempt.percentage ?? 0}%)
            </strong>
          </p>
        </div>
      ) : cfg && !cfg.isActive ? (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-600 dark:text-slate-400">
          {t(
            'ভেরিফিকেশন পরীক্ষাটি বর্তমানে বন্ধ রয়েছে। অ্যাডমিন পুনরায় চালু করলে এখানে অংশ নিতে পারবেন।',
            'The verification exam is currently closed by the Administrator.'
          )}
        </div>
      ) : (
        <form
          onSubmit={handleStartExam}
          className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-xs space-y-5"
        >
          <div>
            <h2 className="text-lg font-black text-[#102A43] dark:text-white">
              {t('অংশগ্রহণকারীর তথ্য ও সম্মতি (Intake Form)', 'Participant Details & Consent')}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {t(
                'সঠিক নাম, মোবাইল নম্বর ও ইমেইল দিন। একই মোবাইল বা ইমেইলে একবারই পরীক্ষা দেওয়া যাবে।',
                'Provide accurate name, mobile, and email. Duplicate mobile numbers or emails are blocked.'
              )}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                {t('পূর্ণ নাম *', 'Full Name *')}
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={e => setFullName(e.target.value)}
                placeholder={t('আপনার পূর্ণ নাম', 'Your full name')}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#102A43] dark:text-white outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                {t('মোবাইল নম্বর (বাংলাদেশ) *', 'Mobile Number (BD) *')}
              </label>
              <input
                type="tel"
                required
                value={mobile}
                onChange={e => setMobile(e.target.value)}
                placeholder="01XXXXXXXXX"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#102A43] dark:text-white outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                {t('ইমেইল ঠিকানা *', 'Email Address *')}
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#102A43] dark:text-white outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                {t('শিক্ষা প্রতিষ্ঠান / বার (ঐচ্ছিক)', 'Institution / Bar (Optional)')}
              </label>
              <input
                type="text"
                value={institution}
                onChange={e => setInstitution(e.target.value)}
                placeholder={t('বিশ্ববিদ্যালয় / জেলা বার', 'University / District Bar')}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#102A43] dark:text-white outline-none focus:border-[#D4AF37]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              {t('শিক্ষাগত যোগ্যতা (ঐচ্ছিক)', 'Education Level (Optional)')}
            </label>
            <input
              type="text"
              value={educationLevel}
              onChange={e => setEducationLevel(e.target.value)}
              placeholder={t('যেমন: LL.B (Hons) / LL.M', 'e.g., LL.B (Hons) / LL.M')}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-[#102A43] dark:text-white outline-none focus:border-[#D4AF37]"
            />
          </div>

          <label className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={consentAccepted}
              onChange={e => setConsentAccepted(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-[#102A43]"
            />
            <span className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              {t(
                'আমি নিশ্চিত করছি যে প্রদত্ত তথ্য সঠিক এবং ৬০ মিনিটের ভেরিফিকেশন পরীক্ষার নিয়মাবলি মেনে অংশগ্রহণ করতে সম্মত আছি।',
                'I confirm my details are accurate and consent to participate under the 60-minute Verification Exam rules.'
              )}
            </span>
          </label>

          <button
            type="submit"
            disabled={starting || !isOnline}
            className="w-full sm:w-auto px-6 py-3 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-black text-sm cursor-pointer disabled:opacity-50"
          >
            {starting
              ? t('পরীক্ষা প্রস্তুত হচ্ছে...', 'Preparing Exam...')
              : t('৬০ মিনিটের ভেরিফিকেশন পরীক্ষা শুরু করুন', 'Start 60-Minute Verification Exam')}
          </button>
        </form>
      )}
    </div>
  );
};
