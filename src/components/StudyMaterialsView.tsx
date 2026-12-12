import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookMarked,
  Bookmark,
  BookmarkCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  List,
  Lock,
  Minus,
  PenTool,
  Plus,
  Scale,
  Search,
  Sparkles,
  X
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  ALL_TOP_LEVEL_SECTIONS,
  CANONICAL_LAW_SUBJECT_SECTIONS,
  CONTENT_CATEGORIES
} from '../data/contentSections';
import {
  apiBookmarkMaterial,
  apiFetchDraftingItems,
  apiFetchMaterials,
  apiFetchMyMaterialBookmarks,
  apiFetchProblemSolutions,
  apiFetchWrittenQuestions,
  apiRemoveMaterialBookmark,
  apiSaveMaterialProgress
} from '../lib/api';
import type {
  CanonicalSubjectId,
  ContentCategoryKey,
  ContentChapter,
  ContentTopic,
  DraftingItem,
  MaterialBookmark,
  MaterialReadingProgress,
  ProblemSolutionItem,
  StudyMaterial,
  WrittenQuestion
} from '../types';

type ReaderContrast = 'light' | 'sepia' | 'dark';

export const StudyMaterialsView: React.FC = () => {
  const {
    language,
    t,
    isLoggedIn,
    packageAccess,
    isSubjectUnlocked,
    openAuthModal,
    openSubscriptionModal,
    packages,
    resolvedTheme,
    setActiveScreen
  } = useApp();

  const [selectedSubjectId, setSelectedSubjectId] = useState<CanonicalSubjectId | 'all'>('all');
  const [selectedCategory, setSelectedCategory] = useState<ContentCategoryKey>('dhara');
  const [selectedChapterId, setSelectedChapterId] = useState<string>('');
  const [selectedTopicId, setSelectedTopicId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [chapters, setChapters] = useState<ContentChapter[]>([]);
  const [topics, setTopics] = useState<ContentTopic[]>([]);
  const [materials, setMaterials] = useState<StudyMaterial[]>([]);
  const [writtenItems, setWrittenItems] = useState<WrittenQuestion[]>([]);
  const [draftingItems, setDraftingItems] = useState<DraftingItem[]>([]);
  const [problemItems, setProblemItems] = useState<ProblemSolutionItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [bookmarks, setBookmarks] = useState<MaterialBookmark[]>([]);
  const [progressMap, setProgressMap] = useState<Record<string, MaterialReadingProgress>>({});

  // Web HTML Reader State
  const [activeMaterialId, setActiveMaterialId] = useState<string | null>(null);
  const [readerFontPx, setReaderFontPx] = useState<number>(16);
  const [readerContrast, setReaderContrast] = useState<ReaderContrast>(() =>
    resolvedTheme === 'dark' ? 'dark' : 'light'
  );
  const [readerSearch, setReaderSearch] = useState<string>('');
  const [tocOpen, setTocOpen] = useState<boolean>(false);
  const [bookmarkBusy, setBookmarkBusy] = useState<boolean>(false);

  const loadCategoryContent = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const needle = searchQuery.trim() || undefined;

    if (selectedCategory === 'dhara') {
      const res = await apiFetchMaterials({
        subjectId: selectedSubjectId,
        contentCategory: 'dhara',
        chapterId: selectedChapterId || undefined,
        topicId: selectedTopicId || undefined,
        search: needle
      });
      if (!res.ok || !res.data) {
        setErrorMsg(res.message || t('পাঠ্যসামগ্রী লোড করা যায়নি।', 'Failed to load study materials.'));
        setLoading(false);
        return;
      }
      setChapters(res.data.chapters || []);
      setTopics(res.data.topics || []);
      setMaterials(res.data.materials || []);
      setLoading(false);
      return;
    }

    if (selectedCategory === 'question_answer') {
      const res = await apiFetchWrittenQuestions({
        subjectId: selectedSubjectId,
        contentCategory: 'question_answer',
        search: needle
      });
      if (!res.ok || !res.data) {
        setErrorMsg(res.message || t('প্রশ্ন-উত্তর লোড করা যায়নি।', 'Failed to load Q&A items.'));
        setLoading(false);
        return;
      }
      setWrittenItems(res.data.items || []);
      setLoading(false);
      return;
    }

    if (selectedCategory === 'drafting') {
      const res = await apiFetchDraftingItems('all', needle, selectedSubjectId);
      if (!res.ok || !res.data) {
        setErrorMsg(res.message || t('ড্রাফটিং লোড করা যায়নি।', 'Failed to load drafting templates.'));
        setLoading(false);
        return;
      }
      setDraftingItems(res.data.items || []);
      setLoading(false);
      return;
    }

    const res = await apiFetchProblemSolutions('all', needle, selectedSubjectId);
    if (!res.ok || !res.data) {
      setErrorMsg(res.message || t('প্রবলেম সল্যুশন লোড করা যায়নি।', 'Failed to load problem solutions.'));
      setLoading(false);
      return;
    }
    setProblemItems(res.data.items || []);
    setLoading(false);
  }, [selectedSubjectId, selectedCategory, selectedChapterId, selectedTopicId, searchQuery, t]);

  useEffect(() => {
    void loadCategoryContent();
  }, [loadCategoryContent]);

  useEffect(() => {
    if (!isLoggedIn) {
      setBookmarks([]);
      setProgressMap({});
      return;
    }
    void apiFetchMyMaterialBookmarks().then(res => {
      if (res.ok && res.data) {
        setBookmarks(res.data.bookmarks || []);
        const nextMap: Record<string, MaterialReadingProgress> = {};
        for (const p of res.data.progress || []) {
          nextMap[p.materialId] = p;
        }
        setProgressMap(nextMap);
      }
    });
  }, [isLoggedIn]);

  const sectionLookup = useMemo(() => {
    return new Map(ALL_TOP_LEVEL_SECTIONS.map(s => [s.id, s]));
  }, []);

  const bookmarkedIds = useMemo(() => new Set(bookmarks.map(b => b.materialId)), [bookmarks]);

  const activeMaterialIndex = useMemo(
    () => (activeMaterialId ? materials.findIndex(m => m.id === activeMaterialId) : -1),
    [activeMaterialId, materials]
  );

  const activeMaterial = activeMaterialIndex >= 0 ? materials[activeMaterialIndex] : null;

  const tocItems = useMemo(() => {
    if (!activeMaterial) return [];
    return (activeMaterial.blocks || []).filter(
      b => b.blockType === 'heading' || b.blockType === 'section_ref'
    );
  }, [activeMaterial]);

  const handleOpenReader = (mat: StudyMaterial) => {
    setActiveMaterialId(mat.id);
    setReaderSearch('');
    setTocOpen(false);
    if (isLoggedIn) {
      const existing = progressMap[mat.id];
      const nextPct = existing ? Math.max(existing.progressPercentage, 15) : 15;
      void apiSaveMaterialProgress(
        mat.id,
        mat.blocks?.[0]?.id,
        nextPct,
        existing?.completed || false
      ).then(res => {
        if (res.ok && res.data?.progress) {
          setProgressMap(prev => ({ ...prev, [mat.id]: res.data!.progress }));
        }
      });
    }
  };

  const handleToggleBookmark = async (materialId: string) => {
    if (!isLoggedIn) {
      openAuthModal('signin');
      return;
    }
    setBookmarkBusy(true);
    try {
      if (bookmarkedIds.has(materialId)) {
        const res = await apiRemoveMaterialBookmark(materialId);
        if (res.ok) {
          setBookmarks(prev => prev.filter(b => b.materialId !== materialId));
        }
      } else {
        const res = await apiBookmarkMaterial(materialId);
        if (res.ok && res.data?.bookmark) {
          setBookmarks(prev => [res.data!.bookmark, ...prev.filter(b => b.materialId !== materialId)]);
        }
      }
    } finally {
      setBookmarkBusy(false);
    }
  };

  const handleMarkCompleted = async (materialId: string) => {
    if (!isLoggedIn) {
      openAuthModal('signin');
      return;
    }
    const lastBlock = activeMaterial?.blocks?.[activeMaterial.blocks.length - 1]?.id;
    const res = await apiSaveMaterialProgress(materialId, lastBlock, 100, true);
    if (res.ok && res.data?.progress) {
      setProgressMap(prev => ({ ...prev, [materialId]: res.data!.progress }));
    }
  };

  const handleJumpToBlock = (blockId: string) => {
    setTocOpen(false);
    const el = document.getElementById(`mat-block-${blockId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (isLoggedIn && activeMaterial) {
      const idx = activeMaterial.blocks.findIndex(b => b.id === blockId);
      const pct =
        idx >= 0 && activeMaterial.blocks.length > 0
          ? Math.min(100, Math.round(((idx + 1) / activeMaterial.blocks.length) * 100))
          : 50;
      void apiSaveMaterialProgress(activeMaterial.id, blockId, pct, pct >= 100).then(res => {
        if (res.ok && res.data?.progress) {
          setProgressMap(prev => ({ ...prev, [activeMaterial.id]: res.data!.progress }));
        }
      });
    }
  };

  // Dedicated In-Browser HTML Study Reader View
  if (activeMaterial) {
    const sec = sectionLookup.get(activeMaterial.subjectId || activeMaterial.sectionId);
    const isBookmarked = bookmarkedIds.has(activeMaterial.id);
    const prog = progressMap[activeMaterial.id];
    const prevMat = activeMaterialIndex > 0 ? materials[activeMaterialIndex - 1] : null;
    const nextMat =
      activeMaterialIndex < materials.length - 1 ? materials[activeMaterialIndex + 1] : null;

    const readerThemeClasses =
      readerContrast === 'dark'
        ? 'bg-slate-950 text-slate-100 border-slate-800'
        : readerContrast === 'sepia'
        ? 'bg-[#F8F1E3] text-[#3B2F23] border-[#E4D5B7]'
        : 'bg-white text-[#243447] border-slate-200';

    const needle = readerSearch.trim().toLowerCase();
    const visibleBlocks = needle
      ? (activeMaterial.blocks || []).filter(
          b =>
            b.text.toLowerCase().includes(needle) ||
            (b.heading && b.heading.toLowerCase().includes(needle)) ||
            (b.rows && b.rows.some(r => r.some(c => c.toLowerCase().includes(needle))))
        )
      : activeMaterial.blocks || [];

    return (
      <div className="max-w-6xl mx-auto pb-16 space-y-4">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3 sticky top-[4.6rem] z-30">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setActiveMaterialId(null)}
              className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#102A43] dark:text-slate-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{t('তালিকায় ফিরুন', 'Back')}</span>
            </button>
            <div className="min-w-0">
              <p className="text-[11px] font-bold text-[#B38E22] dark:text-[#D4AF37] truncate tabular-nums">
                {sec ? (language === 'bn' ? sec.nameBn : sec.nameEn) : activeMaterial.sectionId}
                {activeMaterial.pageCount ? ` · ${activeMaterial.pageCount} ${t('পৃষ্ঠা', 'pages')}` : ''}
              </p>
              <h2 className="text-sm sm:text-base font-black text-[#102A43] dark:text-white truncate">
                {language === 'bn' ? activeMaterial.titleBn : activeMaterial.titleEn || activeMaterial.titleBn}
              </h2>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {tocItems.length > 0 && (
              <button
                type="button"
                onClick={() => setTocOpen(v => !v)}
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
              >
                <List className="w-3.5 h-3.5" />
                <span>{t('সূচিপত্র', 'TOC')}</span>
              </button>
            )}

            <div className="flex items-center rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
              <button
                type="button"
                onClick={() => setReaderFontPx(px => Math.max(13, px - 2))}
                className="px-2 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                aria-label="Decrease font size"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 text-[11px] font-mono font-bold text-slate-600 dark:text-slate-300 tabular-nums">
                {readerFontPx}px
              </span>
              <button
                type="button"
                onClick={() => setReaderFontPx(px => Math.min(24, px + 2))}
                className="px-2 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                aria-label="Increase font size"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center rounded-xl border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-100 dark:bg-slate-800 text-[11px] font-bold">
              {(['light', 'sepia', 'dark'] as ReaderContrast[]).map(mode => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setReaderContrast(mode)}
                  className={`px-2 py-1 rounded-lg transition cursor-pointer ${
                    readerContrast === mode
                      ? 'bg-[#102A43] text-[#D4AF37]'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {mode === 'light'
                    ? t('লাইট', 'Light')
                    : mode === 'sepia'
                    ? t('সেপিয়া', 'Sepia')
                    : t('ডার্ক', 'Dark')}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={bookmarkBusy}
              onClick={() => void handleToggleBookmark(activeMaterial.id)}
              className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1 cursor-pointer transition ${
                isBookmarked
                  ? 'bg-amber-50 dark:bg-amber-950/50 border-[#D4AF37] text-[#102A43] dark:text-[#D4AF37]'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {isBookmarked ? <BookmarkCheck className="w-3.5 h-3.5" /> : <Bookmark className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">
                {isBookmarked ? t('বুকমার্ক করা', 'Saved') : t('বুকমার্ক', 'Save')}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleMarkCompleted(activeMaterial.id)}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer ${
                prog?.completed
                  ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700'
                  : 'bg-[#102A43] text-[#D4AF37] border border-[#D4AF37]'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{prog?.completed ? t('পঠিত সম্পন্ন', 'Completed') : t('সম্পন্ন চিহ্নিত করুন', 'Complete')}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-5 items-start">
          {tocItems.length > 0 && (
            <aside
              className={`lg:col-span-1 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 ${
                tocOpen ? 'block' : 'hidden lg:block'
              } lg:sticky lg:top-36 max-h-[70vh] overflow-y-auto`}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black uppercase tracking-wider text-[#102A43] dark:text-[#D4AF37]">
                  {t('সূচিপত্র ও ধারা', 'Table of Contents')}
                </h3>
                <button
                  type="button"
                  onClick={() => setTocOpen(false)}
                  className="lg:hidden p-1 text-slate-400 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ul className="space-y-1.5 text-xs">
                {tocItems.map(block => (
                  <li key={block.id}>
                    <button
                      type="button"
                      onClick={() => handleJumpToBlock(block.id)}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium leading-snug cursor-pointer"
                    >
                      <span className="font-mono text-[10px] text-slate-400 mr-1.5 tabular-nums">
                        P.{block.pageNumber}
                      </span>
                      <span>{block.text}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </aside>
          )}

          <div className={tocItems.length > 0 ? 'lg:col-span-3 space-y-4' : 'lg:col-span-4 space-y-4'}>
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex items-center gap-2.5">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                type="text"
                value={readerSearch}
                onChange={e => setReaderSearch(e.target.value)}
                placeholder={t('এই পাঠ্যে নির্দিষ্ট শব্দ বা ধারা খুঁজুন...', 'Search within this study material...')}
                className="w-full bg-transparent text-xs sm:text-sm outline-none text-[#102A43] dark:text-slate-100"
              />
              {readerSearch && (
                <button
                  type="button"
                  onClick={() => setReaderSearch('')}
                  className="text-xs font-bold text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                >
                  {t('মুছুন', 'Clear')}
                </button>
              )}
            </div>

            <article
              className={`rounded-2xl border p-6 sm:p-10 transition-colors ${readerThemeClasses}`}
              style={{ fontSize: `${readerFontPx}px` }}
            >
              <header className="border-b border-slate-200/60 dark:border-slate-800 pb-5 mb-6 space-y-2">
                <p className="text-xs font-bold opacity-75 tabular-nums">
                  {sec ? (language === 'bn' ? sec.nameBn : sec.nameEn) : ''}
                  {prog ? ` · ${prog.progressPercentage}% ${t('পঠিত', 'read')}` : ''}
                </p>
                <h1 className="text-xl sm:text-2xl font-black leading-snug">
                  {language === 'bn' ? activeMaterial.titleBn : activeMaterial.titleEn || activeMaterial.titleBn}
                </h1>
                {(activeMaterial.summaryBn || activeMaterial.summaryEn) && (
                  <p className="text-sm opacity-80 leading-relaxed">
                    {language === 'bn'
                      ? activeMaterial.summaryBn || activeMaterial.summaryEn
                      : activeMaterial.summaryEn || activeMaterial.summaryBn}
                  </p>
                )}
              </header>

              {visibleBlocks.length === 0 ? (
                <p className="text-sm opacity-70 py-8 text-center">
                  {t('অনুসন্ধানের সাথে মিলে এমন কোনো অংশ পাওয়া যায়নি।', 'No matching passages found in this document.')}
                </p>
              ) : (
                <div className="space-y-3">
                  {visibleBlocks.map((block, idx) => {
                    const prevPage = idx > 0 ? visibleBlocks[idx - 1].pageNumber : null;
                    const showPageMarker = block.pageNumber !== prevPage;

                    return (
                      <div key={block.id} id={`mat-block-${block.id}`}>
                        {showPageMarker && (
                          <div className="mt-5 mb-2 pt-3 border-t border-dashed border-slate-300/60 dark:border-slate-700/60">
                            <span className="sanad-mat-page-badge">
                              {t(`পৃষ্ঠা ${block.pageNumber}`, `Page ${block.pageNumber}`)}
                            </span>
                          </div>
                        )}

                        {block.blockType === 'heading' ? (
                          <h3 className="sanad-mat-heading text-[1.12em]">{block.text}</h3>
                        ) : block.blockType === 'section_ref' ? (
                          <div className="sanad-mat-section-ref">{block.text}</div>
                        ) : block.blockType === 'table' && block.rows && block.rows.length > 0 ? (
                          <div className="sanad-mat-table-wrap">
                            <table className="sanad-mat-table">
                              <tbody>
                                {block.rows.map((row, rIdx) => (
                                  <tr key={rIdx}>
                                    {row.map((cell, cIdx) => (
                                      <td key={cIdx}>{cell}</td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : (
                          <p className="sanad-mat-paragraph">{block.text}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </article>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                disabled={!prevMat}
                onClick={() => prevMat && handleOpenReader(prevMat)}
                className="px-4 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-bold text-[#102A43] dark:text-slate-100 disabled:opacity-40 flex items-center gap-1.5 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                <span className="truncate max-w-[180px]">
                  {prevMat
                    ? language === 'bn'
                      ? prevMat.titleBn
                      : prevMat.titleEn || prevMat.titleBn
                    : t('পূর্ববর্তী পাঠ্য নেই', 'No Previous Material')}
                </span>
              </button>

              <button
                type="button"
                disabled={!nextMat}
                onClick={() => nextMat && handleOpenReader(nextMat)}
                className="px-4 py-2.5 rounded-xl bg-[#102A43] text-[#D4AF37] border border-[#D4AF37] text-xs font-bold disabled:opacity-40 flex items-center gap-1.5 cursor-pointer"
              >
                <span className="truncate max-w-[180px]">
                  {nextMat
                    ? language === 'bn'
                      ? nextMat.titleBn
                      : nextMat.titleEn || nextMat.titleBn
                    : t('পরবর্তী পাঠ্য নেই', 'No Next Material')}
                </span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-16">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#B38E22] dark:text-[#D4AF37]">
            Sanad Prep BD · {t('৭টি মূল আইন × ৪টি অধ্যায়ভিত্তিক লাইব্রেরি', '7 Law Subjects × 4 Structured Categories')}
          </p>
          <h1 className="text-2xl sm:text-3xl font-black text-[#102A43] dark:text-white tracking-tight mt-1">
            {t('আইন পাঠাগার ও লিখিত/ভাইভা স্টাডি মডিউল', 'Statutory Study Library & Practice Hub')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            {t(
              '৭টি মূল আইনের প্রতিটি বিষয়ে ০১. ধারা, ০২. প্রশ্ন-উত্তর, ০৩. ড্রাফটিং এবং ০৪. প্রবলেম সল্যুশন পড়ুন।',
              'Explore structured study notes across all 7 Bar Council laws: Dhara, Question & Answer, Drafting, and Problem Solutions.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveScreen('written_mode')}
            className="min-h-[38px] px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-[#102A43] dark:text-slate-100 hover:border-[#D4AF37] flex items-center gap-1.5 cursor-pointer"
          >
            <PenTool className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>{t('লিখিত পরীক্ষা মোড', 'Written Mode')}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveScreen('viva_mode')}
            className="min-h-[38px] px-3.5 py-2 rounded-xl bg-[#102A43] text-[#D4AF37] border border-[#D4AF37]/60 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Scale className="w-3.5 h-3.5" />
            <span>{t('ভাইভা Q&A (Read-Only)', 'Read-Only Viva')}</span>
          </button>
        </div>
      </div>

      {/* 7 Canonical Subjects & 4 Nested Categories */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSelectedSubjectId('all');
              setSelectedChapterId('');
              setSelectedTopicId('');
            }}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              selectedSubjectId === 'all'
                ? 'bg-[#102A43] text-[#D4AF37]'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            {t('সকল ৭টি আইন', 'All 7 Subjects')}
          </button>

          {CANONICAL_LAW_SUBJECT_SECTIONS.map(sec => {
            const lockedInTour = Boolean(packageAccess.isTrialAccess && !isSubjectUnlocked(sec.id));
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => {
                  if (lockedInTour) {
                    openSubscriptionModal(packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id);
                    return;
                  }
                  setSelectedSubjectId(sec.id as CanonicalSubjectId);
                  setSelectedChapterId('');
                  setSelectedTopicId('');
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5 ${
                  selectedSubjectId === sec.id
                    ? 'bg-[#102A43] text-[#D4AF37]'
                    : lockedInTour
                    ? 'bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {lockedInTour && <Lock className="w-3 h-3" />}
                <span>{sec.code}</span>
              </button>
            );
          })}
        </div>

        {/* 4 Nested Categories inside Selected Subject */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          {CONTENT_CATEGORIES.map(cat => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategory(cat.id)}
              className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                selectedCategory === cat.id
                  ? 'bg-[#0D9488] text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {cat.order}. {language === 'bn' ? cat.labelBn : cat.labelEn}
            </button>
          ))}
        </div>

        {/* Search & Chapter / Topic Dropdowns */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder={t('শিরোনাম বা ধারা খুঁজুন...', 'Search title or statutory text...')}
              className="w-full bg-transparent text-xs outline-none text-[#102A43] dark:text-slate-100"
            />
          </div>

          {selectedCategory === 'dhara' && (
            <>
              <select
                value={selectedChapterId}
                onChange={e => {
                  setSelectedChapterId(e.target.value);
                  setSelectedTopicId('');
                }}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-[#102A43] dark:text-slate-100 outline-none"
              >
                <option value="">{t('সকল অধ্যায় (All Chapters)', 'All Chapters')}</option>
                {chapters.map(ch => (
                  <option key={ch.id} value={ch.id}>
                    {language === 'bn' ? ch.titleBn : ch.titleEn || ch.titleBn}
                  </option>
                ))}
              </select>

              <select
                value={selectedTopicId}
                onChange={e => setSelectedTopicId(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-[#102A43] dark:text-slate-100 outline-none"
              >
                <option value="">{t('সকল টপিক (All Topics)', 'All Topics')}</option>
                {topics.map(tp => (
                  <option key={tp.id} value={tp.id}>
                    {language === 'bn' ? tp.titleBn : tp.titleEn || tp.titleBn}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-semibold">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center text-sm text-slate-500 dark:text-slate-400">
          {t('পাঠ্যসামগ্রী লোড হচ্ছে...', 'Loading content...')}
        </div>
      ) : selectedCategory === 'dhara' ? (
        materials.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center space-y-3">
            <BookMarked className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
            <h3 className="text-base font-bold text-[#102A43] dark:text-white">
              {t('এই বিভাগে এখনো কোনো অনুমোদিত ধারা নোট যুক্ত হয়নি', 'No Published Dhara Notes Found')}
            </h3>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {materials.map(mat => {
              const sec = sectionLookup.get(mat.subjectId || mat.sectionId);
              const prog = progressMap[mat.id];
              const isSaved = bookmarkedIds.has(mat.id);

              return (
                <div
                  key={mat.id}
                  className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 hover:border-[#D4AF37] transition flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                      <span className="text-[#102A43] dark:text-[#D4AF37]">
                        {sec?.code || mat.subjectId || mat.sectionId} · {mat.pageCount} {t('পৃষ্ঠা', 'pp')}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleToggleBookmark(mat.id)}
                        className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-300 cursor-pointer"
                        aria-label={t('বুকমার্ক টগল করুন', 'Toggle bookmark')}
                      >
                        {isSaved ? (
                          <BookmarkCheck className="w-4 h-4 text-[#D4AF37]" />
                        ) : (
                          <Bookmark className="w-4 h-4" />
                        )}
                      </button>
                    </div>

                    <h3 className="text-base font-black text-[#102A43] dark:text-white leading-snug line-clamp-2">
                      {language === 'bn' ? mat.titleBn : mat.titleEn || mat.titleBn}
                    </h3>

                    {(mat.summaryBn || mat.summaryEn) && (
                      <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-3 leading-relaxed">
                        {language === 'bn' ? mat.summaryBn || mat.summaryEn : mat.summaryEn || mat.summaryBn}
                      </p>
                    )}
                  </div>

                  <div className="space-y-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
                    {prog && (
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          <span>{prog.completed ? t('সম্পন্ন', 'Completed') : t('অগ্রগতি', 'Progress')}</span>
                          <span>{prog.progressPercentage}%</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-[#218838] rounded-full"
                            style={{ width: `${prog.progressPercentage}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => handleOpenReader(mat)}
                      className="w-full py-2.5 px-4 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37]/70 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{t('ওয়েব রিডারে পড়ুন', 'Read in Web Reader')}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : selectedCategory === 'question_answer' ? (
        writtenItems.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center space-y-3">
            <PenTool className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
            <h3 className="text-base font-bold text-[#102A43] dark:text-white">
              {t('এই বিষয়ে এখনো কোনো প্রশ্ন-উত্তর যুক্ত হয়নি', 'No Published Question & Answers Yet')}
            </h3>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {writtenItems.map(item => (
              <div
                key={item.id}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <p className="text-[11px] font-mono text-[#0D9488] dark:text-teal-400 tabular-nums">
                    {sectionLookup.get(item.subjectId)?.code || item.subjectId} · {item.maxMarks} {t('নম্বর', 'Marks')}
                  </p>
                  <h3 className="text-base font-black text-[#102A43] dark:text-white leading-snug">
                    {language === 'bn' ? item.titleBn : item.titleEn || item.titleBn}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-3">
                    {language === 'bn' ? item.promptBn : item.promptEn || item.promptBn}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveScreen('written_mode')}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#102A43] text-[#D4AF37] border border-[#D4AF37]/70 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <PenTool className="w-3.5 h-3.5" />
                  <span>{t('লিখিত অনুশীলন ও মডেল উত্তর দেখুন', 'Open in Written Mode')}</span>
                </button>
              </div>
            ))}
          </div>
        )
      ) : selectedCategory === 'drafting' ? (
        draftingItems.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center space-y-3">
            <FileText className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
            <h3 className="text-base font-bold text-[#102A43] dark:text-white">
              {t('এই বিষয়ে এখনো কোনো ড্রাফটিং টেমপ্লেট যুক্ত হয়নি', 'No Published Drafting Templates Yet')}
            </h3>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {draftingItems.map(item => (
              <div
                key={item.id}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <p className="text-[11px] font-mono text-[#B38E22] dark:text-[#D4AF37]">
                    {sectionLookup.get(item.subjectId || 'sub_cpc')?.code || 'DRAFT'} · {item.category}
                  </p>
                  <h3 className="text-base font-black text-[#102A43] dark:text-white">
                    {language === 'bn' ? item.titleBn : item.titleEn || item.titleBn}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-3">
                    {language === 'bn' ? item.templateTextBn : item.templateTextEn || item.templateTextBn}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveScreen('drafting')}
                  className="w-full py-2.5 px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#102A43] dark:text-slate-100 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-[#D4AF37]" />
                  <span>{t('সম্পূর্ণ ড্রাফট ও কপি করুন', 'Open Drafting Reader')}</span>
                </button>
              </div>
            ))}
          </div>
        )
      ) : problemItems.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center space-y-3">
          <Scale className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
          <h3 className="text-base font-bold text-[#102A43] dark:text-white">
            {t('এই বিষয়ে এখনো কোনো প্রবলেম সল্যুশন যুক্ত হয়নি', 'No Published Problem Solutions Yet')}
          </h3>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {problemItems.map(item => (
            <div
              key={item.id}
              className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <p className="text-[11px] font-mono text-[#0D9488] dark:text-teal-400">
                  {sectionLookup.get(item.subjectId || item.relatedSubjectId || 'sub_cpc')?.code || 'PROB'} ·{' '}
                  {item.applicableProvisions || t('প্রযোজ্য ধারা', 'Provisions')}
                </p>
                <h3 className="text-base font-black text-[#102A43] dark:text-white">
                  {language === 'bn' ? item.titleBn : item.titleEn || item.titleBn}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-3">
                  {language === 'bn' ? item.scenarioBn : item.scenarioEn || item.scenarioBn}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveScreen('problem_solution')}
                className="w-full py-2.5 px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#102A43] dark:text-slate-100 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Scale className="w-3.5 h-3.5 text-[#D4AF37]" />
                <span>{t('ধাপে ধাপে সমাধান পড়ুন', 'Open Problem Solution Reader')}</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

