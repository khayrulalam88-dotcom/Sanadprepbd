import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  List,
  Minus,
  PenTool,
  Plus,
  Scale,
  Search,
  X
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { SubjectContentBrowser } from './SubjectContentBrowser';
import { ALL_TOP_LEVEL_SECTIONS } from '../data/contentSections';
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
    openAuthModal,
    resolvedTheme,
    setActiveScreen,
    studyMaterialCategory
  } = useApp();

  const [selectedSubjectId, setSelectedSubjectId] = useState<CanonicalSubjectId | 'all'>('all');
  const [selectedCategory, setSelectedCategory] = useState<ContentCategoryKey>(studyMaterialCategory || 'dhara');

  useEffect(() => {
    if (studyMaterialCategory) {
      setSelectedCategory(studyMaterialCategory);
    }
  }, [studyMaterialCategory]);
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
    setMaterials([]);
    setWrittenItems([]);
    setDraftingItems([]);
    setProblemItems([]);
    setChapters([]);
    setTopics([]);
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
          <button
            type="button"
            onClick={() => setActiveScreen('written_dashboard')}
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-[#102A43] dark:hover:text-[#D4AF37] transition mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('Written ড্যাশবোর্ডে ফিরে যান', 'Back to Written Hub')}</span>
          </button>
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

      {errorMsg && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-semibold">
          {errorMsg}
        </div>
      )}

      <SubjectContentBrowser
        selectedSubjectId={selectedSubjectId}
        onSelectSubjectId={setSelectedSubjectId}
        selectedCategory={selectedCategory}
        onSelectCategory={setSelectedCategory}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        chapters={chapters}
        topics={topics}
        selectedChapterId={selectedChapterId}
        onSelectChapterId={setSelectedChapterId}
        selectedTopicId={selectedTopicId}
        onSelectTopicId={setSelectedTopicId}
        materials={materials}
        writtenItems={writtenItems}
        draftingItems={draftingItems}
        problemItems={problemItems}
        progressMap={progressMap}
        loading={loading}
        onOpenMaterialReader={handleOpenReader}
        onOpenWrittenMode={() => setActiveScreen('written_mode')}
        onOpenDraftingView={() => setActiveScreen('drafting')}
        onOpenProblemSolutionView={() => setActiveScreen('problem_solution')}
      />
    </div>
  );
};

