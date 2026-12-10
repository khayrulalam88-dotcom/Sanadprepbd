import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Eye,
  EyeOff,
  HelpCircle,
  PenTool,
  Search
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { CANONICAL_LAW_SUBJECT_SECTIONS, CONTENT_CATEGORIES } from '../data/contentSections';
import { apiFetchVivaQuestions } from '../lib/api';
import type { CanonicalSubjectId, ContentCategoryKey, VivaQuestion } from '../types';

/**
 * Strictly Read-Only Viva Preparation View.
 * No microphone access, no audio recording, and no student viva submission forms.
 */
export const VivaModeView: React.FC = () => {
  const { language, t, setActiveScreen } = useApp();

  const [subjectId, setSubjectId] = useState<CanonicalSubjectId | 'all'>('all');
  const [contentCategory, setContentCategory] = useState<ContentCategoryKey | 'all'>('all');
  const [search, setSearch] = useState<string>('');
  const [items, setItems] = useState<VivaQuestion[]>([]);
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState<boolean>(true);

  const loadViva = useCallback(async () => {
    setLoading(true);
    const res = await apiFetchVivaQuestions({
      subjectId,
      contentCategory,
      search: search.trim() || undefined
    });
    if (res.ok && res.data) {
      setItems(res.data.items || []);
    }
    setLoading(false);
  }, [subjectId, contentCategory, search]);

  useEffect(() => {
    void loadViva();
  }, [loadViva]);

  const toggleReveal = (id: string) => {
    setRevealedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const revealAll = () => {
    if (revealedIds.size === items.length) {
      setRevealedIds(new Set());
    } else {
      setRevealedIds(new Set(items.map(i => i.id)));
    }
  };

  const subjectLookup = useMemo(
    () => new Map(CANONICAL_LAW_SUBJECT_SECTIONS.map(s => [s.id, s])),
    []
  );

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
          <p className="text-xs font-bold uppercase tracking-wider text-[#0D9488] dark:text-teal-400">
            {t('প্রস্তুতি মোড ৩ · ভাইভা (শুধুমাত্র পাঠযোগ্য প্রশ্ন-উত্তর)', 'Prep Mode 3 · Read-Only Viva Q&A Bank')}
          </p>
          <h1 className="text-2xl sm:text-3xl font-black text-[#102A43] dark:text-white tracking-tight mt-1">
            {t('মৌখিক পরীক্ষা (ভাইভা) প্রশ্ন ও উত্তর নির্দেশিকা', 'Bar Council Viva Board Q&A Guide')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            {t(
              '৭টি আইন বিষয় থেকে ভাইভা বোর্ডের সম্ভাব্য প্রশ্ন, নির্ভুল মডেল উত্তর এবং পরীক্ষকের টিপস পড়ুন ও রিভিশন দিন। (কোনো অডিও বা ভয়েস রেকর্ড নয়)',
              'Study curated Viva board questions, crisp model answers, and examiner tips across all 7 law subjects in read-only mode.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {items.length > 0 && (
            <button
              type="button"
              onClick={revealAll}
              className="min-h-[38px] px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-bold text-[#102A43] dark:text-slate-100 flex items-center gap-1.5 cursor-pointer"
            >
              {revealedIds.size === items.length ? (
                <EyeOff className="w-3.5 h-3.5" />
              ) : (
                <Eye className="w-3.5 h-3.5" />
              )}
              <span>
                {revealedIds.size === items.length
                  ? t('সকল উত্তর লুকান', 'Hide All Answers')
                  : t('সকল উত্তর দেখুন', 'Show All Answers')}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveScreen('written_mode')}
            className="min-h-[38px] px-3.5 py-2 rounded-xl bg-[#102A43] text-[#D4AF37] border border-[#D4AF37]/60 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <PenTool className="w-3.5 h-3.5" />
            <span>{t('লিখিত অনুশীলন মোড', 'Written Mode')}</span>
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubjectId('all')}
            className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              subjectId === 'all'
                ? 'bg-[#102A43] text-[#D4AF37]'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {t('সকল ৭টি আইন', 'All 7 Subjects')}
          </button>
          {CANONICAL_LAW_SUBJECT_SECTIONS.map(sec => (
            <button
              key={sec.id}
              type="button"
              onClick={() => setSubjectId(sec.id as CanonicalSubjectId)}
              className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                subjectId === sec.id
                  ? 'bg-[#102A43] text-[#D4AF37]'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              {sec.code}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setContentCategory('all')}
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
                onClick={() => setContentCategory(cat.id)}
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
              onChange={e => setSearch(e.target.value)}
              placeholder={t('ভাইভা প্রশ্ন বা ধারা খুঁজুন...', 'Search Viva questions...')}
              className="w-full bg-transparent text-xs outline-none text-[#102A43] dark:text-slate-100"
            />
          </div>
        </div>
      </div>

      {loading ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center text-sm text-slate-500 dark:text-slate-400">
          {t('ভাইভা প্রশ্ন-উত্তর লোড হচ্ছে...', 'Loading Viva Q&A bank...')}
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center space-y-3">
          <HelpCircle className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
          <h3 className="text-base font-bold text-[#102A43] dark:text-white">
            {t('এই বিভাগে এখনো কোনো ভাইভা প্রশ্ন যুক্ত হয়নি', 'No Published Viva Questions Found')}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {t(
              'অ্যাডমিন অনুমোদিত Read-Only ভাইভা প্রশ্ন ও উত্তর যুক্ত হলে এখানে দেখতে পাবেন।',
              'Published read-only Viva Q&A cards will appear here once uploaded by the Owner Admin.'
            )}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {items.map((item, idx) => {
            const sec = subjectLookup.get(item.subjectId);
            const cat = CONTENT_CATEGORIES.find(c => c.id === item.contentCategory);
            const isRevealed = revealedIds.has(item.id);
            return (
              <article
                key={item.id}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    <span className="font-bold text-[#102A43] dark:text-[#D4AF37]">
                      #{idx + 1} · {sec?.code || item.subjectId} ·{' '}
                      {cat ? (language === 'bn' ? cat.labelBn : cat.labelEn) : item.contentCategory}
                    </span>
                    {item.statutoryReference && <span>{item.statutoryReference}</span>}
                  </div>

                  <h2 className="text-base font-black text-[#102A43] dark:text-white leading-snug">
                    {language === 'bn' ? item.questionBn : item.questionEn || item.questionBn}
                  </h2>

                  {isRevealed && (
                    <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-line">
                        <strong className="block text-[11px] uppercase tracking-wider text-[#0D9488] dark:text-teal-400 mb-1">
                          {t('মডেল উত্তর (Read-Only):', 'Model Answer:')}
                        </strong>
                        {language === 'bn'
                          ? item.modelAnswerBn
                          : item.modelAnswerEn || item.modelAnswerBn}
                      </div>

                      {(item.examinerTipBn || item.examinerTipEn) && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                          <strong className="text-[#102A43] dark:text-[#D4AF37]">
                            {t('বোর্ড টিপস:', 'Examiner Tip:')}{' '}
                          </strong>
                          {language === 'bn'
                            ? item.examinerTipBn || item.examinerTipEn
                            : item.examinerTipEn || item.examinerTipBn}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => toggleReveal(item.id)}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-[#102A43] text-[#D4AF37] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    {isRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    <span>{isRevealed ? t('উত্তর লুকান', 'Hide Answer') : t('মডেল উত্তর দেখুন', 'Reveal Answer')}</span>
                  </button>

                  {item.relatedWrittenId && (
                    <button
                      type="button"
                      onClick={() => setActiveScreen('written_mode')}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-[#0D9488]" />
                      <span>{t('লিখিত প্রশ্নে যান', 'Related Written')}</span>
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
