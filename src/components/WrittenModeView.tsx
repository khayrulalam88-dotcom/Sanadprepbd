import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Eye,
  EyeOff,
  FileEdit,
  Loader2,
  Lock,
  PenTool,
  Save,
  Search,
  Send
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { CANONICAL_LAW_SUBJECT_SECTIONS, CONTENT_CATEGORIES } from '../data/contentSections';
import {
  apiFetchMyWrittenSubmissions,
  apiFetchWrittenQuestions,
  apiSubmitWrittenAnswer
} from '../lib/api';
import { buildSyllabusItemKey } from '../utils/syllabusProgress';
import type {
  CanonicalSubjectId,
  ContentCategoryKey,
  WrittenQuestion,
  WrittenSubmission
} from '../types';

const ITEMS_PER_PAGE = 10;

export const WrittenModeView: React.FC = () => {
  const {
    language,
    t,
    isLoggedIn,
    packageAccess,
    isSubjectUnlocked,
    openAuthModal,
    openSubscriptionModal,
    packages,
    syllabusProgress,
    toggleSyllabusCompletion,
    setActiveScreen
  } = useApp();

  const [subjectId, setSubjectId] = useState<CanonicalSubjectId | 'all'>('all');
  const [contentCategory, setContentCategory] = useState<ContentCategoryKey | 'all'>('all');
  const [search, setSearch] = useState<string>('');
  const [questions, setQuestions] = useState<WrittenQuestion[]>([]);
  const [submissions, setSubmissions] = useState<Record<string, WrittenSubmission>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [answerDraft, setAnswerDraft] = useState<string>('');
  const [showModelAnswer, setShowModelAnswer] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [page, setPage] = useState<number>(1);
  const [feedbackBanner, setFeedbackBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const completedSet = useMemo(
    () => new Set(syllabusProgress?.completedItemKeys || []),
    [syllabusProgress?.completedItemKeys]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    const [qRes, subRes] = await Promise.all([
      apiFetchWrittenQuestions({
        subjectId,
        contentCategory,
        search: search.trim() || undefined
      }),
      isLoggedIn ? apiFetchMyWrittenSubmissions() : Promise.resolve(null)
    ]);

    if (qRes.ok && qRes.data) {
      const list = qRes.data.items || [];
      setQuestions(list);
      if (list.length > 0 && !list.some(q => q.id === selectedId)) {
        setSelectedId(list[0].id);
      }
    }

    if (subRes && subRes.ok && subRes.data) {
      const map: Record<string, WrittenSubmission> = {};
      for (const s of subRes.data.submissions || []) {
        map[s.writtenQuestionId] = s;
      }
      setSubmissions(map);
    } else if (!isLoggedIn) {
      setSubmissions({});
    }

    setLoading(false);
  }, [subjectId, contentCategory, search, isLoggedIn, selectedId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const totalPages = Math.max(1, Math.ceil(questions.length / ITEMS_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const pagedQuestions = questions.slice((safePage - 1) * ITEMS_PER_PAGE, safePage * ITEMS_PER_PAGE);

  const activeQuestion = useMemo(
    () => questions.find(q => q.id === selectedId) || pagedQuestions[0] || null,
    [questions, pagedQuestions, selectedId]
  );

  const activeSubmission = activeQuestion ? submissions[activeQuestion.id] : undefined;
  const activeCompleted = activeQuestion
    ? completedSet.has(buildSyllabusItemKey('written_question', activeQuestion.id))
    : false;

  useEffect(() => {
    if (!activeQuestion) {
      setAnswerDraft('');
      return;
    }
    setAnswerDraft(submissions[activeQuestion.id]?.answerText || '');
    setShowModelAnswer(false);
    setFeedbackBanner(null);
  }, [activeQuestion, submissions]);

  const wordCount = useMemo(
    () => answerDraft.trim().split(/\s+/).filter(Boolean).length,
    [answerDraft]
  );

  const handleToggleCompleted = async (q: WrittenQuestion) => {
    if (!isLoggedIn) {
      openAuthModal('signin');
      return;
    }
    const key = buildSyllabusItemKey('written_question', q.id);
    const currentlyDone = completedSet.has(key);
    setTogglingId(q.id);
    try {
      await toggleSyllabusCompletion({
        entityType: 'written_question',
        entityId: q.id,
        completed: !currentlyDone
      });
    } finally {
      setTogglingId(null);
    }
  };

  const handleSaveAnswer = async (status: 'draft' | 'submitted') => {
    if (!activeQuestion) return;
    if (!isLoggedIn) {
      openAuthModal('signin');
      return;
    }
    if (!answerDraft.trim()) {
      setFeedbackBanner({
        type: 'err',
        text: t('উত্তর জমা দেওয়ার আগে অনুগ্রহ করে কিছু লিখুন।', 'Please write your answer before saving.')
      });
      return;
    }
    setSaving(true);
    setFeedbackBanner(null);
    try {
      const res = await apiSubmitWrittenAnswer({
        writtenQuestionId: activeQuestion.id,
        answerText: answerDraft.trim(),
        status
      });
      if (!res.ok || !res.data?.submission) {
        setFeedbackBanner({
          type: 'err',
          text: res.message || t('উত্তর সংরক্ষণ করা যায়নি।', 'Failed to save written answer.')
        });
        return;
      }
      const saved = res.data.submission;
      setSubmissions(prev => ({ ...prev, [saved.writtenQuestionId]: saved }));
      setFeedbackBanner({
        type: 'ok',
        text:
          status === 'draft'
            ? t('আপনার লিখিত উত্তর খসড়া হিসেবে সংরক্ষিত হয়েছে।', 'Draft saved securely.')
            : t('আপনার লিখিত উত্তর মূল্যায়নের জন্য জমা হয়েছে।', 'Submitted for evaluation.')
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-16">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={() => setActiveScreen('subjects')}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 dark:text-slate-400 hover:text-[#102A43] dark:hover:text-[#D4AF37] mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('বিষয় ও প্রস্তুতি মডিউলে ফিরুন', 'Back to Subjects & Modes')}</span>
          </button>
          <p className="text-xs font-bold uppercase tracking-wider text-[#B38E22] dark:text-[#D4AF37]">
            {t('প্রস্তুতি মোড ২ · লিখিত পরীক্ষা (Written Mode)', 'Prep Mode 2 · Written Exam Practice')}
          </p>
          <h1 className="text-2xl sm:text-3xl font-black text-[#102A43] dark:text-white tracking-tight mt-1">
            {t('লিখিত পরীক্ষা ও মডেল উত্তর অনুশীলন', 'Bar Council Written Exam & Model Answers')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            {t(
              '৭টি মূল আইন এবং প্রতিটি আইনের ৪টি অধ্যায়ভিত্তিক কাঠামোয় লিখিত উত্তর অনুশীলন, খসড়া সংরক্ষণ ও মূল্যায়ন ফিডব্যাক দেখুন।',
              'Practice subjective answers across all 7 statutory codes and 4 nested categories, save drafts, and view examiner feedback.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveScreen('viva_mode')}
            className="min-h-[38px] px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-[#102A43] dark:text-slate-100 hover:border-[#D4AF37] flex items-center gap-1.5 cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5 text-[#0D9488]" />
            <span>{t('ভাইভা প্রশ্ন-উত্তর (Read-Only)', 'Read-Only Viva Q&A')}</span>
          </button>
        </div>
      </div>

      {/* 7 Subjects × 4 Categories Filter Strip */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSubjectId('all');
              setPage(1);
            }}
            className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              subjectId === 'all'
                ? 'bg-[#102A43] text-[#D4AF37]'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {packageAccess.accessLevel === 'free'
              ? t('ফ্রি বিষয় (CPC ও SRA)', 'Free Subjects (CPC & SRA)')
              : t('সকল ৭টি আইন', 'All 7 Subjects')}
          </button>
          {CANONICAL_LAW_SUBJECT_SECTIONS.map(sec => {
            const lockedInTour = Boolean(isLoggedIn && !isSubjectUnlocked(sec.id));
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => {
                  if (!isLoggedIn) {
                    openAuthModal('signin');
                    return;
                  }
                  if (!isSubjectUnlocked(sec.id)) {
                    openSubscriptionModal(packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id);
                    return;
                  }
                  setSubjectId(sec.id as CanonicalSubjectId);
                  setPage(1);
                }}
                className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5 ${
                  subjectId === sec.id
                    ? 'bg-[#102A43] text-[#D4AF37]'
                    : lockedInTour
                    ? 'bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                {lockedInTour && <Lock className="w-3 h-3" />}
                <span>{sec.code}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setContentCategory('all');
                setPage(1);
              }}
              className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                contentCategory === 'all'
                  ? 'bg-[#0D9488] text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {t('সকল ক্যাটাগরি', 'All Categories')}
            </button>
            {CONTENT_CATEGORIES.map(cat => (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setContentCategory(cat.id);
                  setPage(1);
                }}
                className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                  contentCategory === cat.id
                    ? 'bg-[#0D9488] text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {cat.order}. {language === 'bn' ? cat.labelBn : cat.labelEn}
              </button>
            ))}
          </div>

          <div className="sm:ml-auto flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              type="text"
              value={search}
              onChange={e => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={t('লিখিত প্রশ্ন বা ধারা খুঁজুন...', 'Search written prompts...')}
              className="w-full bg-transparent text-xs outline-none text-[#102A43] dark:text-slate-100"
            />
          </div>
        </div>
      </div>

      {loading ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center text-sm text-slate-500 dark:text-slate-400">
          {t('লিখিত প্রশ্ন লোড হচ্ছে...', 'Loading written prompts...')}
        </div>
      ) : questions.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center space-y-3">
          <PenTool className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
          <h3 className="text-base font-bold text-[#102A43] dark:text-white">
            {t('এই বিভাগে এখনো কোনো লিখিত প্রশ্ন প্রকাশিত হয়নি', 'No Published Written Prompts Found')}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {t(
              'অ্যাডমিন অনুমোদিত লিখিত প্রশ্ন ও মডেল উত্তর CSV অথবা প্যানেল থেকে যুক্ত হলে এখানে দেখা যাবে।',
              'Published written prompts and model answers will appear here once added by the Owner Admin.'
            )}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* Compact Paginated Prompt List */}
          <div className="lg:col-span-1 space-y-3">
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
              {pagedQuestions.map(q => {
                const isSelected = activeQuestion?.id === q.id;
                const sub = submissions[q.id];
                const isDone = completedSet.has(buildSyllabusItemKey('written_question', q.id));
                const sec = CANONICAL_LAW_SUBJECT_SECTIONS.find(s => s.id === q.subjectId);
                const cat = CONTENT_CATEGORIES.find(c => c.id === q.contentCategory);
                return (
                  <div
                    key={q.id}
                    className={`p-3.5 transition flex items-start justify-between gap-2 ${
                      isSelected
                        ? 'bg-[#102A43] text-white'
                        : 'bg-white dark:bg-slate-900 text-[#102A43] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedId(q.id)}
                      className="text-left flex-1 min-w-0 cursor-pointer space-y-1"
                    >
                      <div
                        className={`flex flex-wrap items-center gap-1.5 text-[11px] font-mono tabular-nums ${
                          isSelected ? 'text-[#D4AF37]' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <span>{sec?.code || q.subjectId}</span>
                        <span>·</span>
                        <span>{cat ? (language === 'bn' ? cat.labelBn : cat.labelEn) : q.contentCategory}</span>
                        <span>·</span>
                        <span>{q.maxMarks} {t('নম্বর', 'Marks')}</span>
                      </div>
                      <h3 className="text-sm font-bold leading-snug">
                        {language === 'bn' ? q.titleBn : q.titleEn || q.titleBn}
                      </h3>
                      {sub && (
                        <p
                          className={`text-[11px] font-semibold tabular-nums ${
                            sub.status === 'reviewed'
                              ? 'text-emerald-400'
                              : isSelected
                              ? 'text-slate-200'
                              : 'text-[#0D9488]'
                          }`}
                        >
                          {sub.status === 'reviewed'
                            ? t(`মূল্যায়িত · ${sub.awardedMarks ?? 0}/${q.maxMarks}`, `Reviewed · ${sub.awardedMarks ?? 0}/${q.maxMarks}`)
                            : sub.status === 'draft'
                            ? t('খসড়া সংরক্ষিত', 'Draft saved')
                            : t('জমা দেওয়া হয়েছে', 'Submitted')}
                        </p>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={togglingId === q.id}
                      onClick={() => void handleToggleCompleted(q)}
                      aria-label={isDone ? t('সম্পন্ন হয়েছে', 'Completed') : t('সম্পন্ন করেছি', 'Mark Done')}
                      className={`p-1.5 rounded-lg shrink-0 cursor-pointer ${
                        isDone
                          ? 'text-[#0D9488] dark:text-teal-400'
                          : isSelected
                            ? 'text-slate-300 hover:text-white'
                            : 'text-slate-400 hover:text-[#0D9488]'
                      }`}
                    >
                      {isDone ? <CheckCircle2 className="w-4 h-4" /> : <Circle className="w-4 h-4" />}
                    </button>
                  </div>
                );
              })}
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between text-xs font-bold">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>{t('পূর্ববর্তী', 'Prev')}</span>
                </button>
                <span className="font-mono tabular-nums text-slate-500">
                  {safePage}/{totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                  className="px-3 py-1.5 rounded-xl bg-[#102A43] text-[#D4AF37] disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
                >
                  <span>{t('পরবর্তী', 'Next')}</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Written Workspace & Model Answer */}
          {activeQuestion && (
            <div className="lg:col-span-2 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 sm:p-7 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[#B38E22] dark:text-[#D4AF37] tabular-nums">
                    <span>
                      {CANONICAL_LAW_SUBJECT_SECTIONS.find(s => s.id === activeQuestion.subjectId)?.nameBn ||
                        activeQuestion.subjectId}{' '}
                      · {activeQuestion.maxMarks} {t('নম্বর', 'Marks')}
                    </span>
                    {activeQuestion.statutoryReference && (
                      <span className="text-slate-500 dark:text-slate-400">· {activeQuestion.statutoryReference}</span>
                    )}
                  </div>
                  <h2 className="text-xl font-black text-[#102A43] dark:text-white">
                    {language === 'bn' ? activeQuestion.titleBn : activeQuestion.titleEn || activeQuestion.titleBn}
                  </h2>
                </div>

                <button
                  type="button"
                  disabled={togglingId === activeQuestion.id}
                  onClick={() => void handleToggleCompleted(activeQuestion)}
                  className={`min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border cursor-pointer transition shrink-0 ${
                    activeCompleted
                      ? 'bg-[#0D9488] text-white border-[#0D9488]'
                      : 'bg-slate-50 dark:bg-slate-800 text-[#102A43] dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:border-[#0D9488]'
                  }`}
                >
                  {activeCompleted ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Circle className="w-3.5 h-3.5" />}
                  <span>{activeCompleted ? t('সম্পন্ন', 'Completed') : t('সম্পন্ন করেছি', 'Mark Done')}</span>
                </button>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-line">
                {language === 'bn' ? activeQuestion.promptBn : activeQuestion.promptEn || activeQuestion.promptBn}
              </div>

              {/* Admin Grading & Feedback (if reviewed) */}
              {activeSubmission?.status === 'reviewed' && (
                <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-1.5 text-xs sm:text-sm">
                  <div className="flex items-center justify-between font-bold text-emerald-800 dark:text-emerald-300 tabular-nums">
                    <span className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      {t('পরীক্ষকের মূল্যায়ন সম্পন্ন', 'Examiner Evaluation Completed')}
                    </span>
                    <span>
                      {activeSubmission.awardedMarks ?? 0} / {activeQuestion.maxMarks}
                    </span>
                  </div>
                  {activeSubmission.adminFeedback && (
                    <p className="text-slate-700 dark:text-slate-200 leading-relaxed">
                      {activeSubmission.adminFeedback}
                    </p>
                  )}
                </div>
              )}

              {/* Student Written Answer Editor */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs font-bold text-slate-600 dark:text-slate-300">
                  <span className="flex items-center gap-1.5">
                    <FileEdit className="w-3.5 h-3.5 text-[#D4AF37]" />
                    <span>{t('আপনার লিখিত উত্তর খাতা', 'Your Written Answer Sheet')}</span>
                  </span>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {wordCount} {t('শব্দ', 'words')}
                  </span>
                </div>

                <textarea
                  rows={8}
                  value={answerDraft}
                  onChange={e => setAnswerDraft(e.target.value)}
                  placeholder={t(
                    'ভূমিকা, প্রযোজ্য আইন ও ধারা, যুক্তি বিশ্লেষণ এবং উপসংহার অনুযায়ী আপনার লিখিত উত্তর লিখুন...',
                    'Write your structured legal answer with introduction, statutory provisions, reasoning, and conclusion...'
                  )}
                  className="w-full p-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs sm:text-sm text-[#102A43] dark:text-slate-100 leading-relaxed focus:outline-none focus:border-[#D4AF37]"
                />

                {feedbackBanner && (
                  <div
                    className={`p-3 rounded-xl text-xs font-semibold border ${
                      feedbackBanner.type === 'ok'
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                        : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                    }`}
                  >
                    {feedbackBanner.text}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowModelAnswer(v => !v)}
                    className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-[#102A43] dark:text-slate-100 flex items-center gap-1.5 cursor-pointer"
                  >
                    {showModelAnswer ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    <span>
                      {showModelAnswer
                        ? t('মডেল উত্তর লুকান', 'Hide Model Answer')
                        : t('মডেল উত্তর দেখুন', 'View Model Answer')}
                    </span>
                  </button>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveAnswer('draft')}
                      className="min-h-[38px] px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#102A43] dark:text-slate-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{t('খসড়া সংরক্ষণ', 'Save Draft')}</span>
                    </button>

                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveAnswer('submitted')}
                      className="min-h-[38px] px-4 py-2 rounded-xl bg-[#102A43] hover:bg-[#1E3A5F] text-[#D4AF37] border border-[#D4AF37]/70 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                      <span>{t('জমা দিন', 'Submit Answer')}</span>
                    </button>
                  </div>
                </div>
              </div>

              {showModelAnswer && (
                <div className="p-4 sm:p-5 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200 dark:border-[#D4AF37]/40 space-y-2">
                  <h3 className="text-xs font-black uppercase tracking-wider text-[#102A43] dark:text-[#D4AF37]">
                    {t('আদর্শ মডেল উত্তর (Model Answer)', 'Model Answer')}
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-line">
                    {language === 'bn'
                      ? activeQuestion.modelAnswerBn
                      : activeQuestion.modelAnswerEn || activeQuestion.modelAnswerBn}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
