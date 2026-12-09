import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Check, Copy, FileText, Search } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiFetchDraftingItems } from '../lib/api';
import type { DraftingCategory, DraftingItem } from '../types';

const DRAFTING_CATEGORIES: Array<{ id: DraftingCategory | 'all'; labelBn: string; labelEn: string }> = [
  { id: 'all', labelBn: 'সকল খসড়া', labelEn: 'All Templates' },
  { id: 'plaint', labelBn: 'আরজি (Plaint)', labelEn: 'Plaint' },
  { id: 'written_statement', labelBn: 'লিখিত জবাব', labelEn: 'Written Statement' },
  { id: 'affidavit', labelBn: 'হলফনামা', labelEn: 'Affidavit' },
  { id: 'application_petition', labelBn: 'আবেদন ও দরখাস্ত', labelEn: 'Application / Petition' },
  { id: 'legal_notice', labelBn: 'আইনি নোটিশ', labelEn: 'Legal Notice' }
];

export const DraftingView: React.FC = () => {
  const { language, t, setActiveScreen } = useApp();

  const [category, setCategory] = useState<DraftingCategory | 'all'>('all');
  const [search, setSearch] = useState<string>('');
  const [items, setItems] = useState<DraftingItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadDrafting = useCallback(async () => {
    setLoading(true);
    const res = await apiFetchDraftingItems(category, search.trim() || undefined);
    if (res.ok && res.data) {
      const list = res.data.items || [];
      setItems(list);
      if (list.length > 0 && !list.some(i => i.id === selectedId)) {
        setSelectedId(list[0].id);
      }
    }
    setLoading(false);
  }, [category, search, selectedId]);

  useEffect(() => {
    void loadDrafting();
  }, [loadDrafting]);

  const activeItem = items.find(i => i.id === selectedId) || items[0] || null;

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
            {t('স্বতন্ত্র বিভাগ · ড্রাফটিং ও প্লিডিংস', 'Dedicated Non-Subject Section · Pleadings & Drafting')}
          </p>
          <h1 className="text-2xl sm:text-3xl font-black text-[#102A43] dark:text-white tracking-tight mt-1">
            {t('ড্রাফটিং, আরজি ও জবাব লিখন গাইড', 'Drafting Templates & Legal Forms')}
          </h1>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {DRAFTING_CATEGORIES.map(cat => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategory(cat.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                category === cat.id
                  ? 'bg-[#102A43] text-[#D4AF37]'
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
            onChange={e => setSearch(e.target.value)}
            placeholder={t('আরজি, জবাব বা খসড়ার শিরোনাম খুঁজুন...', 'Search plaint, written statement, petition...')}
            className="w-full bg-transparent text-xs sm:text-sm outline-none text-[#102A43] dark:text-slate-100"
          />
        </div>
      </div>

      {loading ? (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-12 text-center text-sm text-slate-500">
          {t('ড্রাফটিং টেমপ্লেট লোড হচ্ছে...', 'Loading drafting templates...')}
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-12 text-center space-y-3">
          <FileText className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
          <h3 className="text-base font-bold text-[#102A43] dark:text-white">
            {t('এখনো কোনো ড্রাফটিং টেমপ্লেট প্রকাশিত হয়নি', 'No Published Drafting Templates Yet')}
          </h3>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* Template List */}
          <div className="lg:col-span-1 space-y-2.5">
            {items.map(item => {
              const isSelected = activeItem?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={`w-full text-left p-4 rounded-2xl border transition cursor-pointer space-y-1 ${
                    isSelected
                      ? 'bg-[#102A43] text-white border-[#D4AF37] shadow-sm'
                      : 'bg-white dark:bg-slate-900 text-[#102A43] dark:text-slate-100 border-slate-200 dark:border-slate-800 hover:border-[#D4AF37]/60'
                  }`}
                >
                  <p
                    className={`text-[10px] font-mono uppercase font-bold ${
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
              );
            })}
          </div>

          {/* Detail Reader */}
          {activeItem && (
            <div className="lg:col-span-2 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-xs space-y-5">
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

                <button
                  type="button"
                  onClick={() => void handleCopy(activeItem)}
                  className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#102A43] dark:text-slate-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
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

              {(activeItem.scenarioBn || activeItem.scenarioEn) && (
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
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
                <pre className="whitespace-pre-wrap font-sans text-xs sm:text-sm leading-relaxed p-5 rounded-2xl bg-[#F8FAFC] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[#102A43] dark:text-slate-100">
                  {language === 'bn'
                    ? activeItem.templateTextBn
                    : activeItem.templateTextEn || activeItem.templateTextBn}
                </pre>
              </div>

              {(activeItem.explanationBn || activeItem.explanationEn) && (
                <div className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-[#D4AF37]/30 text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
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
