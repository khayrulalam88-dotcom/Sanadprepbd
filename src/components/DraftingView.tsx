import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Copy,
  FileText,
  Lock,
  Search
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { CANONICAL_LAW_SUBJECT_SECTIONS } from '../data/contentSections';
import { apiFetchDraftingItems } from '../lib/api';
import { buildSyllabusItemKey } from '../utils/syllabusProgress';
import type { CanonicalSubjectId, DraftingCategory, DraftingItem } from '../types';

const DRAFTING_CATEGORIES: Array<{ id: DraftingCategory | 'all'; labelBn: string; labelEn: string }> = [
  { id: 'all', labelBn: 'সকল খসড়া', labelEn: 'All Templates' },
  { id: 'plaint', labelBn: 'আরজি (Plaint)', labelEn: 'Plaint' },
  { id: 'written_statement', labelBn: 'লিখিত জবাব', labelEn: 'Written Statement' },
  { id: 'affidavit', labelBn: 'হলফনামা', labelEn: 'Affidavit' },
  { id: 'application_petition', labelBn: 'আবেদন ও দরখাস্ত', labelEn: 'Application / Petition' },
  { id: 'legal_notice', labelBn: 'আইনি নোটিশ', labelEn: 'Legal Notice' }
];

const ITEMS_PER_PAGE = 10;

export const DraftingView: React.FC = () => {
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
  const [category, setCategory] = useState<DraftingCategory | 'all'>('all');
  const [search, setSearch] = useState<string>('');
  const [items, setItems] = useState<DraftingItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [page, setPage] = useState<number>(1);

  const completedSet = useMemo(
    () => new Set(syllabusProgress?.completedItemKeys || []),
    [syllabusProgress?.completedItemKeys]
  );

  const loadDrafting = useCallback(async () => {
    setLoading(true);
    const res = await apiFetchDraftingItems(
      category,
      search.trim() || undefined,
      subjectId === 'all' ? undefined : subjectId
    );
    if (res.ok && res.data) {
      const list = res.data.items || [];
      setItems(list);
      if (list.length > 0 && !list.some(i => i.id === selectedId)) {
        setSelectedId(list[0].id);
      }
    }
    setLoading(false);
  }, [category, search, subjectId, selectedId]);

  useEffect(() => {
    void loadDrafting();
  }, [loadDrafting]);

  const totalPages = Math.max(1, Math.ceil(items.length / ITEMS_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const pagedItems = items.slice((safePage - 1) * ITEMS_PER_PAGE, safePage * ITEMS_PER_PAGE);
  const activeItem = items.find(i => i.id === selectedId) || pagedItems[0] || null;

  const handleToggleCompleted = async (item: DraftingItem) => {
    if (!isLoggedIn) {
      openAuthModal('signin');
      return;
    }
    const key = buildSyllabusItemKey('drafting_item', item.id);
    const currentlyDone = completedSet.has(key);
    setTogglingId(item.id);
    try {
      await toggleSyllabusCompletion({
        entityType: 'drafting_item',
        entityId: item.id,
        completed: !currentlyDone
      });
    } finally {
      setTogglingId(null);
    }
  };

  const handleCopy = async (item: DraftingItem) => {
    const text = language === 'bn' ? item.templateTextBn : item.templateTextEn || item.templateTextBn;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(item.id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const activeCompleted = activeItem
    ? completedSet.has(buildSyllabusItemKey('drafting_item', activeItem.id))
    : false;

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-16">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={() => setActiveScreen('study_materials')}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 dark:text-slate-400 hover:text-[#102A43] dark:hover:text-[#D4AF37] mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('পাঠ্য লাইব্রেরিতে ফিরুন', 'Back to Study Materials')}</span>
          </button>
          <p className="text-xs font-bold uppercase tracking-wider text-[#B38E22] dark:text-[#D4AF37]">
            {t('৭টি আইন × ড্রাফটিং ও প্লিডিংস', '7 Law Subjects · Pleadings & Drafting')}
          </p>
          <h1 className="text-2xl sm:text-3xl font-black text-[#102A43] dark:text-white tracking-tight mt-1">
            {t('ড্রাফটিং, আরজি ও জবাব লিখন গাইড', 'Drafting Templates & Legal Forms')}
          </h1>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-xs space-y-3">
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
            {packageAccess.accessLevel === 'free' ? t('ফ্রি বিষয় (CPC ও SRA)', 'Free Subjects (CPC & SRA)') : t('সকল ৭টি আইন', 'All 7 Subjects')}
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

        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
          {DRAFTING_CATEGORIES.map(cat => (
            <button
              key={cat.id}
              type="button"
              onClick={() => {
                setCategory(cat.id);
                setPage(1);
              }}
              className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                category === cat.id
                  ? 'bg-[#0D9488] text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {language === 'bn' ? cat.labelBn : cat.labelEn}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            value={search}
            onChange={e => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={t('আরজি, জবাব বা খসড়ার শিরোনাম খুঁজুন...', 'Search plaint, written statement, petition...')}
            className="w-full bg-transparent text-xs sm:text-sm outline-none text-[#102A43] dark:text-slate-100"
          />
        </div>
      </div>

      {loading ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center text-sm text-slate-500">
          {t('ড্রাফটিং টেমপ্লেট লোড হচ্ছে...', 'Loading drafting templates...')}
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center space-y-3">
          <FileText className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
          <h3 className="text-base font-bold text-[#102A43] dark:text-white">
            {t('এখনো কোনো ড্রাফটিং টেমপ্লেট প্রকাশিত হয়নি', 'No Published Drafting Templates Yet')}
          </h3>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* Compact Template List */}
          <div className="lg:col-span-1 space-y-3">
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
              {pagedItems.map(item => {
                const isSelected = activeItem?.id === item.id;
                const isDone = completedSet.has(buildSyllabusItemKey('drafting_item', item.id));
                return (
                  <div
                    key={item.id}
                    className={`p-3.5 transition flex items-start justify-between gap-2 ${
                      isSelected
                        ? 'bg-[#102A43] text-white'
                        : 'bg-white dark:bg-slate-900 text-[#102A43] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className="text-left flex-1 min-w-0 cursor-pointer space-y-1"
                    >
                      <p
                        className={`text-[10px] font-mono uppercase font-bold truncate ${
                          isSelected ? 'text-[#D4AF37]' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {item.category.replace('_', ' ')}
                        {item.statutoryBasis ? ` · ${item.statutoryBasis}` : ''}
                      </p>
                      <h3 className="text-sm font-bold leading-snug">
                        {language === 'bn' ? item.titleBn : item.titleEn || item.titleBn}
                      </h3>
                    </button>

                    <button
                      type="button"
                      disabled={togglingId === item.id}
                      onClick={() => void handleToggleCompleted(item)}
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

          {/* Detail Reader */}
          {activeItem && (
            <div className="lg:col-span-2 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-xs space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                <div>
                  <p className="text-xs font-mono font-bold text-[#B38E22] dark:text-[#D4AF37] uppercase">
                    {activeItem.category.replace('_', ' ')}
                    {activeItem.statutoryBasis ? ` · ${activeItem.statutoryBasis}` : ''}
                  </p>
                  <h2 className="text-xl font-black text-[#102A43] dark:text-white mt-1">
                    {language === 'bn' ? activeItem.titleBn : activeItem.titleEn || activeItem.titleBn}
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={togglingId === activeItem.id}
                    onClick={() => void handleToggleCompleted(activeItem)}
                    className={`min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border cursor-pointer transition ${
                      activeCompleted
                        ? 'bg-[#0D9488] text-white border-[#0D9488]'
                        : 'bg-slate-50 dark:bg-slate-800 text-[#102A43] dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:border-[#0D9488]'
                    }`}
                  >
                    {activeCompleted ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Circle className="w-3.5 h-3.5" />}
                    <span>{activeCompleted ? t('সম্পন্ন', 'Completed') : t('সম্পন্ন করেছি', 'Mark Done')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleCopy(activeItem)}
                    className="min-h-[38px] px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#102A43] dark:text-slate-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedId === activeItem.id ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {copiedId === activeItem.id ? t('কপি হয়েছে', 'Copied') : t('খসড়া কপি করুন', 'Copy Draft')}
                    </span>
                  </button>
                </div>
              </div>

              {(activeItem.scenarioBn || activeItem.scenarioEn) && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                  <strong className="block text-[#102A43] dark:text-[#D4AF37] mb-1">
                    {t('প্রসঙ্গ / পটভূমি:', 'Fact Scenario:')}
                  </strong>
                  {language === 'bn'
                    ? activeItem.scenarioBn || activeItem.scenarioEn
                    : activeItem.scenarioEn || activeItem.scenarioBn}
                </div>
              )}

              <div>
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                  {t('আদর্শ খসড়া নমুনা (Model Draft)', 'Model Legal Template')}
                </h3>
                <pre className="whitespace-pre-wrap font-sans text-xs sm:text-sm leading-relaxed p-5 rounded-xl bg-[#F8FAFC] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[#102A43] dark:text-slate-100">
                  {language === 'bn'
                    ? activeItem.templateTextBn
                    : activeItem.templateTextEn || activeItem.templateTextBn}
                </pre>
              </div>

              {(activeItem.explanationBn || activeItem.explanationEn) && (
                <div className="p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-[#D4AF37]/30 text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                  <strong className="block text-[#102A43] dark:text-[#D4AF37] mb-1">
                    {t('আইনগত ব্যাখ্যা ও করণীয়:', 'Drafting Notes & Legal Guidance:')}
                  </strong>
                  {language === 'bn'
                    ? activeItem.explanationBn || activeItem.explanationEn
                    : activeItem.explanationEn || activeItem.explanationBn}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
