import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Edit,
  Loader2,
  PenTool,
  Plus,
  RefreshCw,
  Trash2
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { AdminWrittenModelExamsTab } from './AdminWrittenModelExamsTab';
import { CANONICAL_LAW_SUBJECT_SECTIONS, CONTENT_CATEGORIES } from '../data/contentSections';
import {
  apiAdminDeleteVivaQuestion,
  apiAdminDeleteWrittenQuestion,
  apiAdminFetchVivaQuestions,
  apiAdminFetchWrittenQuestions,
  apiAdminFetchWrittenSubmissions,
  apiAdminReviewWrittenSubmission,
  apiAdminSaveVivaQuestion,
  apiAdminSaveWrittenQuestion
} from '../lib/api';
import type {
  CanonicalSubjectId,
  ContentCategoryKey,
  VivaQuestion,
  WrittenQuestion,
  WrittenSubmission
} from '../types';
import { buildWrittenSubmissionsCsv } from '../utils/csvExport';

type SubTab = 'written_questions' | 'written_submissions' | 'written_model_exams' | 'viva_questions';

export const AdminWrittenVivaTab: React.FC = () => {
  const { language, t } = useApp();

  const downloadWrittenSubmissionsCsv = (
    fileName: string,
    rows: WrittenSubmission[]
  ) => {
    if (rows.length === 0) return;
    const csv = buildWrittenSubmissionsCsv(rows, writtenQuestions);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const [subTab, setSubTab] = useState<SubTab>('written_questions');
  const [subjectFilter, setSubjectFilter] = useState<CanonicalSubjectId | 'all'>('all');
  const [loading, setLoading] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Written Questions State
  const [writtenQuestions, setWrittenQuestions] = useState<WrittenQuestion[]>([]);
  const [editingWqId, setEditingWqId] = useState<string | undefined>(undefined);
  const [wqSubjectId, setWqSubjectId] = useState<CanonicalSubjectId>('sub_cpc');
  const [wqCategory, setWqCategory] = useState<ContentCategoryKey>('question_answer');
  const [wqTitleBn, setWqTitleBn] = useState('');
  const [wqTitleEn, setWqTitleEn] = useState('');
  const [wqPromptBn, setWqPromptBn] = useState('');
  const [wqPromptEn, setWqPromptEn] = useState('');
  const [wqModelBn, setWqModelBn] = useState('');
  const [wqModelEn, setWqModelEn] = useState('');
  const [wqRef, setWqRef] = useState('');
  const [wqTopicId, setWqTopicId] = useState('');
  const [wqMaxMarks, setWqMaxMarks] = useState<number>(15);
  const [wqPublished, setWqPublished] = useState<boolean>(true);

  // Written Submissions Review State
  const [submissions, setSubmissions] = useState<WrittenSubmission[]>([]);
  const [reviewMarks, setReviewMarks] = useState<Record<string, string>>({});
  const [reviewFeedback, setReviewFeedback] = useState<Record<string, string>>({});

  // Strictly Read-Only Viva Q&A State
  const [vivaQuestions, setVivaQuestions] = useState<VivaQuestion[]>([]);
  const [editingVivaId, setEditingVivaId] = useState<string | undefined>(undefined);
  const [vivaSubjectId, setVivaSubjectId] = useState<CanonicalSubjectId>('sub_cpc');
  const [vivaCategory, setVivaCategory] = useState<ContentCategoryKey>('question_answer');
  const [vivaTopicId, setVivaTopicId] = useState('');
  const [vivaRelatedWrittenId, setVivaRelatedWrittenId] = useState<string>('');
  const [vivaQuestionBn, setVivaQuestionBn] = useState('');
  const [vivaQuestionEn, setVivaQuestionEn] = useState('');
  const [vivaModelBn, setVivaModelBn] = useState('');
  const [vivaModelEn, setVivaModelEn] = useState('');
  const [vivaRef, setVivaRef] = useState('');
  const [vivaTipBn, setVivaTipBn] = useState('');
  const [vivaTipEn, setVivaTipEn] = useState('');
  const [vivaPublished, setVivaPublished] = useState<boolean>(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [wqRes, subRes, vqRes] = await Promise.all([
        apiAdminFetchWrittenQuestions({ subjectId: subjectFilter }),
        apiAdminFetchWrittenSubmissions('all'),
        apiAdminFetchVivaQuestions({ subjectId: subjectFilter })
      ]);
      if (wqRes.ok && wqRes.data) setWrittenQuestions(wqRes.data.items || []);
      if (subRes.ok && subRes.data) {
        const list = subRes.data.submissions || [];
        setSubmissions(list);
        const marksInit: Record<string, string> = {};
        const fbInit: Record<string, string> = {};
        for (const s of list) {
          marksInit[s.id] = s.awardedMarks !== null && s.awardedMarks !== undefined ? String(s.awardedMarks) : '';
          fbInit[s.id] = s.adminFeedback || '';
        }
        setReviewMarks(marksInit);
        setReviewFeedback(fbInit);
      }
      if (vqRes.ok && vqRes.data) setVivaQuestions(vqRes.data.items || []);
    } finally {
      setLoading(false);
    }
  }, [subjectFilter]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveWritten = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wqTitleBn.trim() || !wqModelBn.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await apiAdminSaveWrittenQuestion({
        id: editingWqId,
        subjectId: wqSubjectId,
        contentCategory: wqCategory,
        topicId: wqTopicId.trim() || undefined,
        titleBn: wqTitleBn.trim(),
        titleEn: wqTitleEn.trim() || wqTitleBn.trim(),
        promptBn: wqPromptBn.trim() || wqTitleBn.trim(),
        promptEn: wqPromptEn.trim() || wqPromptBn.trim() || wqTitleBn.trim(),
        modelAnswerBn: wqModelBn.trim(),
        modelAnswerEn: wqModelEn.trim() || wqModelBn.trim(),
        statutoryReference: wqRef.trim(),
        maxMarks: Number(wqMaxMarks) || 15,
        published: wqPublished
      });
      if (!res.ok || !res.data?.success) {
        setMsg({ type: 'err', text: res.message || t('লিখিত প্রশ্ন সংরক্ষণ ব্যর্থ।', 'Save failed.') });
        return;
      }
      setEditingWqId(undefined);
      setWqTopicId('');
      setWqTitleBn('');
      setWqTitleEn('');
      setWqPromptBn('');
      setWqPromptEn('');
      setWqModelBn('');
      setWqModelEn('');
      setWqRef('');
      setMsg({ type: 'ok', text: t('লিখিত প্রশ্ন সফলভাবে সংরক্ষিত হয়েছে।', 'Written question saved.') });
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const handleSoftDeleteWritten = async (id: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await apiAdminDeleteWrittenQuestion(id, false);
      if (!res.ok) {
        setMsg({ type: 'err', text: res.message || t('সফট-ডিলিট ব্যর্থ।', 'Delete failed.') });
        return;
      }
      setMsg({ type: 'ok', text: t('প্রশ্নটি ট্র্যাশে স্থানান্তর করা হয়েছে।', 'Moved written question to Trash.') });
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const handleReviewSubmission = async (sub: WrittenSubmission) => {
    setBusy(true);
    setMsg(null);
    try {
      const rawMarks = (reviewMarks[sub.id] || '').trim();
      const awardedMarks = rawMarks ? Number(rawMarks) : null;
      const res = await apiAdminReviewWrittenSubmission(sub.id, {
        awardedMarks: awardedMarks !== null && !Number.isNaN(awardedMarks) ? awardedMarks : null,
        adminFeedback: (reviewFeedback[sub.id] || '').trim()
      });
      if (!res.ok) {
        setMsg({ type: 'err', text: res.message || t('মূল্যায়ন সংরক্ষণ ব্যর্থ।', 'Failed to review.') });
        return;
      }
      setMsg({ type: 'ok', text: t('শিক্ষার্থীর উত্তর মূল্যায়িত হয়েছে।', 'Submission reviewed.') });
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveViva = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vivaQuestionBn.trim() || !vivaModelBn.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await apiAdminSaveVivaQuestion({
        id: editingVivaId,
        subjectId: vivaSubjectId,
        contentCategory: vivaCategory,
        topicId: vivaTopicId.trim() || undefined,
        relatedWrittenId: vivaRelatedWrittenId || null,
        questionBn: vivaQuestionBn.trim(),
        questionEn: vivaQuestionEn.trim() || vivaQuestionBn.trim(),
        modelAnswerBn: vivaModelBn.trim(),
        modelAnswerEn: vivaModelEn.trim() || vivaModelBn.trim(),
        statutoryReference: vivaRef.trim(),
        examinerTipBn: vivaTipBn.trim(),
        examinerTipEn: vivaTipEn.trim() || vivaTipBn.trim(),
        published: vivaPublished
      });
      if (!res.ok || !res.data?.success) {
        setMsg({ type: 'err', text: res.message || t('ভাইভা প্রশ্ন সংরক্ষণ ব্যর্থ।', 'Save failed.') });
        return;
      }
      setEditingVivaId(undefined);
      setVivaTopicId('');
      setVivaRelatedWrittenId('');
      setVivaQuestionBn('');
      setVivaQuestionEn('');
      setVivaModelBn('');
      setVivaModelEn('');
      setVivaRef('');
      setVivaTipBn('');
      setVivaTipEn('');
      setMsg({ type: 'ok', text: t('Read-Only ভাইভা প্রশ্ন সংরক্ষিত হয়েছে।', 'Read-only Viva Q&A saved.') });
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const handleSoftDeleteViva = async (id: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await apiAdminDeleteVivaQuestion(id, false);
      if (!res.ok) {
        setMsg({ type: 'err', text: res.message || t('সফট-ডিলিট ব্যর্থ।', 'Delete failed.') });
        return;
      }
      setMsg({ type: 'ok', text: t('ভাইভা প্রশ্নটি ট্র্যাশে পাঠানো হয়েছে।', 'Moved Viva Q&A to Trash.') });
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-black text-[#102A43] dark:text-white flex items-center gap-2">
              <PenTool className="w-5 h-5 text-[#D4AF37]" />
              <span>{t('লিখিত প্রস্তুতি ও Read-Only ভাইভা ব্যবস্থাপনা', 'Written Mode & Read-Only Viva Management')}</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t(
                '৭টি আইন × ৪টি ক্যাটাগরি অনুযায়ী লিখিত প্রশ্ন, শিক্ষার্থীদের খাতা মূল্যায়ন এবং Read-Only ভাইভা প্রশ্ন-উত্তর পরিচালনা করুন।',
                'Manage Written prompts, review student written answers, and curate Strictly Read-Only Viva Q&As.'
              )}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'written_questions', icon: PenTool, labelBn: `লিখিত প্রশ্ন (${writtenQuestions.length})`, labelEn: `Written Qs (${writtenQuestions.length})` },
                { id: 'written_submissions', icon: ClipboardCheck, labelBn: `উত্তর মূল্যায়ন (${submissions.length})`, labelEn: `Submissions (${submissions.length})` },
                { id: 'written_model_exams', icon: ClipboardList, labelBn: 'লিখিত মডেল পরীক্ষা', labelEn: 'Written Model Exams' },
                { id: 'viva_questions', icon: BookOpen, labelBn: `ভাইভা Q&A (${vivaQuestions.length})`, labelEn: `Read-Only Viva (${vivaQuestions.length})` }
              ] as const
            ).map(tab => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSubTab(tab.id)}
                  className={`min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer tabular-nums ${
                    subTab === tab.id
                      ? 'bg-[#102A43] dark:bg-[#D4AF37] text-[#D4AF37] dark:text-[#102A43]'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{language === 'bn' ? tab.labelBn : tab.labelEn}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
            {t('আইন বিষয় ফিল্টার:', 'Law Subject Filter:')}
          </label>
          <select
            value={subjectFilter}
            onChange={e => setSubjectFilter(e.target.value as CanonicalSubjectId | 'all')}
            className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold"
          >
            <option value="all">{t('সকল ৭টি আইন', 'All 7 Law Subjects')}</option>
            {CANONICAL_LAW_SUBJECT_SECTIONS.map(sec => (
              <option key={sec.id} value={sec.id}>
                {sec.code} — {language === 'bn' ? sec.nameBn : sec.nameEn}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t('রিফ্রেশ', 'Refresh')}</span>
          </button>
        </div>
      </div>

      {msg && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
            msg.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{msg.text}</span>
        </div>
      )}

      {/* SUBTAB 1: Written Questions CRUD */}
      {subTab === 'written_questions' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={handleSaveWritten} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 text-xs">
            <h3 className="text-sm font-black text-[#102A43] dark:text-white">
              {editingWqId ? t('লিখিত প্রশ্ন সম্পাদনা', 'Edit Written Prompt') : t('নতুন লিখিত প্রশ্ন যুক্ত করুন', 'Add Written Prompt')}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                value={wqSubjectId}
                onChange={e => setWqSubjectId(e.target.value as CanonicalSubjectId)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {CANONICAL_LAW_SUBJECT_SECTIONS.map(sec => (
                  <option key={sec.id} value={sec.id}>{language === 'bn' ? sec.nameBn : sec.nameEn}</option>
                ))}
              </select>
              <select
                value={wqCategory}
                onChange={e => setWqCategory(e.target.value as ContentCategoryKey)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {CONTENT_CATEGORIES.map(c => (
                  <option key={c.id} value={c.id}>{c.order}. {language === 'bn' ? c.labelBn : c.labelEn}</option>
                ))}
              </select>
            </div>
            <input
              type="text"
              value={wqTitleBn}
              onChange={e => setWqTitleBn(e.target.value)}
              placeholder={t('শিরোনাম (বাংলা) *', 'Title (Bn) *')}
              className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              required
            />
            <input
              type="text"
              value={wqTitleEn}
              onChange={e => setWqTitleEn(e.target.value)}
              placeholder={t('শিরোনাম (ইংরেজি)', 'Title (En)')}
              className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <textarea
              rows={3}
              value={wqPromptBn}
              onChange={e => setWqPromptBn(e.target.value)}
              placeholder={t('প্রশ্নের বিস্তারিত বিবরণ', 'Full Written Prompt')}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <textarea
              rows={5}
              value={wqModelBn}
              onChange={e => setWqModelBn(e.target.value)}
              placeholder={t('আদর্শ মডেল উত্তর (বাংলা) *', 'Model Answer (Bn) *')}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              required
            />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                value={wqTopicId}
                onChange={e => setWqTopicId(e.target.value)}
                placeholder={t('টপিক (যেমন: Jurisdiction)', 'Topic (Optional)')}
                className="min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <input
                type="text"
                value={wqRef}
                onChange={e => setWqRef(e.target.value)}
                placeholder={t('আইনগত ধারা (যেমন: Sec 11 CPC)', 'Statutory Reference')}
                className="min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <input
                type="number"
                min={1}
                max={100}
                value={wqMaxMarks}
                onChange={e => setWqMaxMarks(Number(e.target.value) || 15)}
                className="min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 tabular-nums"
              />
            </div>
            <div className="flex items-center justify-between pt-1">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={wqPublished} onChange={e => setWqPublished(e.target.checked)} />
                <span>{t('প্রকাশিত', 'Published')}</span>
              </label>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-[#102A43] text-[#D4AF37] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                <span>{editingWqId ? t('আপডেট', 'Update') : t('সংরক্ষণ করুন', 'Save Written')}</span>
              </button>
            </div>
          </form>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h3 className="text-sm font-black text-[#102A43] dark:text-white">
              {t('সংরক্ষিত লিখিত প্রশ্ন', 'Saved Written Questions')} ({writtenQuestions.length})
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-[520px] overflow-y-auto">
              {writtenQuestions.map(q => (
                <div key={q.id} className="py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 dark:text-white truncate">{q.titleBn}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {q.subjectId} · {q.contentCategory}{q.topicId ? ` · ${q.topicId}` : ''} · {q.maxMarks} {t('নম্বর', 'marks')}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingWqId(q.id);
                        setWqSubjectId(q.subjectId);
                        setWqCategory(q.contentCategory);
                        setWqTopicId(q.topicId || '');
                        setWqTitleBn(q.titleBn);
                        setWqTitleEn(q.titleEn);
                        setWqPromptBn(q.promptBn);
                        setWqPromptEn(q.promptEn);
                        setWqModelBn(q.modelAnswerBn);
                        setWqModelEn(q.modelAnswerEn);
                        setWqRef(q.statutoryReference || '');
                        setWqMaxMarks(q.maxMarks);
                        setWqPublished(q.published);
                      }}
                      className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 cursor-pointer"
                    >
                      <Edit className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSoftDeleteWritten(q.id)}
                      className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 cursor-pointer"
                      title={t('ট্র্যাশে পাঠান', 'Move to Trash')}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 2: Student Written Submissions Review */}
      {subTab === 'written_submissions' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <h3 className="text-sm font-black text-[#102A43] dark:text-white">
            {t('শিক্ষার্থীদের জমাকৃত লিখিত উত্তর ও নম্বর প্রদান', 'Student Written Submissions & Grading')}
          </h3>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500">
              {t('মোট জমা:', 'Total submissions:')} {submissions.length}
            </p>
            <button
              type="button"
              disabled={submissions.length === 0}
              onClick={() => downloadWrittenSubmissionsCsv(
                `written_submissions_all_${Date.now()}.csv`, submissions
              )}
              className="rounded-lg bg-[#102A43] text-[#D4AF37] px-3 py-2 text-xs font-bold disabled:opacity-40"
            >
              {t('সব জমার CSV ডাউনলোড','Export all submissions CSV')}
            </button>
          </div>
          {submissions.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
              {t('এখনো কোনো লিখিত উত্তর জমা পড়েনি।', 'No student written submissions yet.')}
            </p>
          ) : (
            <div className="space-y-4">
              {submissions.map(sub => {
                const q = writtenQuestions.find(w => w.id === sub.writtenQuestionId);
                return (
                  <div
                    key={sub.id}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-[#102A43] dark:text-white">
                          {sub.studentName} · {sub.studentEmail || sub.userId}
                        </p>
                        <p className="text-slate-500 dark:text-slate-400 tabular-nums">
                          {q?.titleBn || sub.writtenQuestionId} · {sub.wordCount} {t('শব্দ', 'words')} · {sub.status}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {new Date(sub.updatedAt).toLocaleString()}
                      </span>
                      <button
                        type="button"
                        onClick={() => downloadWrittenSubmissionsCsv(`written_submission_${sub.id}.csv`, [sub])}
                        className="rounded-lg bg-teal-700 text-white px-3 py-2 text-xs font-bold"
                      >
                        {t('এই শিক্ষার্থীর CSV', 'Export this student CSV')}
                      </button>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 text-slate-800 dark:text-slate-100 whitespace-pre-line">
                      {sub.answerText}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-center">
                      <input
                        type="number"
                        min={0}
                        max={q?.maxMarks || 100}
                        value={reviewMarks[sub.id] ?? ''}
                        onChange={e => setReviewMarks(prev => ({ ...prev, [sub.id]: e.target.value }))}
                        placeholder={t(`নম্বর (/${q?.maxMarks || 15})`, `Marks (/${q?.maxMarks || 15})`)}
                        className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 tabular-nums"
                      />
                      <input
                        type="text"
                        value={reviewFeedback[sub.id] ?? ''}
                        onChange={e => setReviewFeedback(prev => ({ ...prev, [sub.id]: e.target.value }))}
                        placeholder={t('পরীক্ষকের মন্তব্য ও সংশোধনী নির্দেশনা', 'Examiner feedback')}
                        className="sm:col-span-2 min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleReviewSubmission(sub)}
                        className="min-h-[36px] px-4 py-1.5 rounded-xl bg-[#102A43] text-[#D4AF37] font-bold cursor-pointer disabled:opacity-50"
                      >
                        {t('নম্বর ও মন্তব্য সংরক্ষণ', 'Save Evaluation')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {subTab === 'written_model_exams' && <AdminWrittenModelExamsTab />}

      {/* SUBTAB 3: Strictly Read-Only Viva Q&A CRUD */}
      {subTab === 'viva_questions' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={handleSaveViva} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 text-xs">
            <h3 className="text-sm font-black text-[#102A43] dark:text-white">
              {editingVivaId ? t('ভাইভা Q&A সম্পাদনা', 'Edit Read-Only Viva Q&A') : t('নতুন ভাইভা Q&A যুক্ত করুন', 'Add Read-Only Viva Q&A')}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                value={vivaSubjectId}
                onChange={e => setVivaSubjectId(e.target.value as CanonicalSubjectId)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {CANONICAL_LAW_SUBJECT_SECTIONS.map(sec => (
                  <option key={sec.id} value={sec.id}>{language === 'bn' ? sec.nameBn : sec.nameEn}</option>
                ))}
              </select>
              <select
                value={vivaCategory}
                onChange={e => setVivaCategory(e.target.value as ContentCategoryKey)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {CONTENT_CATEGORIES.map(c => (
                  <option key={c.id} value={c.id}>{c.order}. {language === 'bn' ? c.labelBn : c.labelEn}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                list="viva-topic-suggestions"
                value={vivaTopicId}
                onChange={e => setVivaTopicId(e.target.value)}
                placeholder={t('ভাইভা টপিক (যেমন: জামিন, ইনজাংশন, সাক্ষ্য)', 'Viva Topic (e.g., Bail, Injunction)')}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <datalist id="viva-topic-suggestions">
                {Array.from(new Set(vivaQuestions.map(v => (v.topicId || '').trim()).filter(Boolean))).map(tp => (
                  <option key={tp} value={tp} />
                ))}
              </datalist>
              <select
                value={vivaRelatedWrittenId}
                onChange={e => setVivaRelatedWrittenId(e.target.value)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="">{t('সংশ্লিষ্ট লিখিত প্রশ্ন (ঐচ্ছিক)', 'Link Related Written Prompt (Optional)')}</option>
                {writtenQuestions.map(wq => (
                  <option key={wq.id} value={wq.id}>{wq.titleBn}</option>
                ))}
              </select>
            </div>
            <textarea
              rows={3}
              value={vivaQuestionBn}
              onChange={e => setVivaQuestionBn(e.target.value)}
              placeholder={t('ভাইভা বোর্ড প্রশ্ন (বাংলা) *', 'Viva Question (Bn) *')}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              required
            />
            <textarea
              rows={4}
              value={vivaModelBn}
              onChange={e => setVivaModelBn(e.target.value)}
              placeholder={t('সংক্ষিপ্ত ও নির্ভুল মডেল উত্তর *', 'Crisp Model Answer *')}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              required
            />
            <input
              type="text"
              value={vivaRef}
              onChange={e => setVivaRef(e.target.value)}
              placeholder={t('ধারা বা নজির সূত্র', 'Statutory / Case Citation')}
              className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <input
              type="text"
              value={vivaTipBn}
              onChange={e => setVivaTipBn(e.target.value)}
              placeholder={t('পরীক্ষক ও বোর্ড টিপস (ঐচ্ছিক)', 'Examiner Tip (Optional)')}
              className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <div className="flex items-center justify-between pt-1">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={vivaPublished} onChange={e => setVivaPublished(e.target.checked)} />
                <span>{t('প্রকাশিত (Read-Only)', 'Published (Read-Only)')}</span>
              </label>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-[#102A43] text-[#D4AF37] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{editingVivaId ? t('আপডেট', 'Update') : t('সংরক্ষণ করুন', 'Save Viva Q&A')}</span>
              </button>
            </div>
          </form>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h3 className="text-sm font-black text-[#102A43] dark:text-white">
              {t('সংরক্ষিত Read-Only ভাইভা প্রশ্ন', 'Saved Read-Only Viva Q&As')} ({vivaQuestions.length})
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-[520px] overflow-y-auto">
              {vivaQuestions.map(v => (
                <div key={v.id} className="py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 dark:text-white truncate">{v.questionBn}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {v.subjectId} · {v.contentCategory}{v.topicId ? ` · ${v.topicId}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingVivaId(v.id);
                        setVivaSubjectId(v.subjectId);
                        setVivaCategory(v.contentCategory);
                        setVivaTopicId(v.topicId || '');
                        setVivaRelatedWrittenId(v.relatedWrittenId || '');
                        setVivaQuestionBn(v.questionBn);
                        setVivaQuestionEn(v.questionEn);
                        setVivaModelBn(v.modelAnswerBn);
                        setVivaModelEn(v.modelAnswerEn);
                        setVivaRef(v.statutoryReference || '');
                        setVivaTipBn(v.examinerTipBn || '');
                        setVivaTipEn(v.examinerTipEn || '');
                        setVivaPublished(v.published);
                      }}
                      className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 cursor-pointer"
                    >
                      <Edit className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSoftDeleteViva(v.id)}
                      className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 cursor-pointer"
                      title={t('ট্র্যাশে পাঠান', 'Move to Trash')}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
