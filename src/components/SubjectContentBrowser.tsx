import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  Copy,
  Check,
  ExternalLink,
  FileText,
  Lock,
  PenTool,
  Scale,
  Search
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  CANONICAL_LAW_SUBJECT_SECTIONS,
  CONTENT_CATEGORIES
} from '../data/contentSections';
import { buildSyllabusItemKey } from '../utils/syllabusProgress';
import type {
  CanonicalSubjectId,
  ContentCategoryKey,
  ContentChapter,
  ContentTopic,
  DraftingItem,
  MaterialReadingProgress,
  ProblemSolutionItem,
  StudyMaterial,
  SyllabusEntityType,
  WrittenQuestion
} from '../types';

export interface SubjectContentBrowserProps {
  selectedSubjectId: CanonicalSubjectId | 'all';
  onSelectSubjectId: (next: CanonicalSubjectId | 'all') => void;
  selectedCategory: ContentCategoryKey;
  onSelectCategory: (next: ContentCategoryKey) => void;
  searchQuery: string;
  onSearchQueryChange: (next: string) => void;
  chapters?: ContentChapter[];
  topics?: ContentTopic[];
  selectedChapterId?: string;
  onSelectChapterId?: (next: string) => void;
  selectedTopicId?: string;
  onSelectTopicId?: (next: string) => void;
  materials: StudyMaterial[];
  writtenItems: WrittenQuestion[];
  draftingItems: DraftingItem[];
  problemItems: ProblemSolutionItem[];
  progressMap?: Record<string, MaterialReadingProgress>;
  loading?: boolean;
  onOpenMaterialReader: (mat: StudyMaterial) => void;
  onOpenWrittenMode: () => void;
  onOpenDraftingView: () => void;
  onOpenProblemSolutionView: () => void;
}

const ITEMS_PER_PAGE = 12;

export const SubjectContentBrowser: React.FC<SubjectContentBrowserProps> = ({
  selectedSubjectId,
  onSelectSubjectId,
  selectedCategory,
  onSelectCategory,
  searchQuery,
  onSearchQueryChange,
  chapters = [],
  topics = [],
  selectedChapterId = '',
  onSelectChapterId,
  selectedTopicId = '',
  onSelectTopicId,
  materials,
  writtenItems,
  draftingItems,
  problemItems,
  progressMap = {},
  loading = false,
  onOpenMaterialReader,
  onOpenWrittenMode,
  onOpenDraftingView,
  onOpenProblemSolutionView
}) => {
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
    toggleSyllabusCompletion
  } = useApp();

  const [completionFilter, setCompletionFilter] = useState<'all' | 'completed' | 'pending'>('all');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [togglingKey, setTogglingKey] = useState<string | null>(null);
  const [page, setPage] = useState<number>(1);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const completedSet = useMemo(
    () => new Set(syllabusProgress?.completedItemKeys || []),
    [syllabusProgress?.completedItemKeys]
  );

  const subjectLookup = useMemo(
    () => new Map(CANONICAL_LAW_SUBJECT_SECTIONS.map(s => [s.id, s])),
    []
  );

  const handleToggleDone = async (
    entityType: SyllabusEntityType,
    entityId: string,
    currentlyCompleted: boolean
  ) => {
    if (!isLoggedIn) {
      openAuthModal('signin');
      return;
    }
    const key = buildSyllabusItemKey(entityType, entityId);
    setTogglingKey(key);
    try {
      await toggleSyllabusCompletion({
        entityType,
        entityId,
        completed: !currentlyCompleted
      });
    } finally {
      setTogglingKey(null);
    }
  };

  const handleCopyDraft = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  type NormalizedRow = {
    itemKey: string;
    entityType: SyllabusEntityType;
    entityId: string;
    subjectCode: string;
    title: string;
    metaLine: string;
    completed: boolean;
    rawMaterial?: StudyMaterial;
    rawWritten?: WrittenQuestion;
    rawDrafting?: DraftingItem;
    rawProblem?: ProblemSolutionItem;
  };

  const rows: NormalizedRow[] = useMemo(() => {
    let list: NormalizedRow[] = [];
    if (selectedCategory === 'dhara') {
      list = materials.filter(mat => { const id = (mat.subjectId || mat.sectionId || 'sub_cpc') as CanonicalSubjectId; return (selectedSubjectId === 'all' || id === selectedSubjectId) && isSubjectUnlocked(id); }).map(mat => {
        const subId = (mat.subjectId || mat.sectionId || 'sub_cpc') as CanonicalSubjectId;
        const sec = subjectLookup.get(subId);
        const itemKey = buildSyllabusItemKey('study_material', mat.id);
        return {
          itemKey,
          entityType: 'study_material',
          entityId: mat.id,
          subjectCode: sec?.code || 'ACT',
          title: language === 'bn' ? mat.titleBn : mat.titleEn || mat.titleBn,
          metaLine: language === 'bn' ? mat.summaryBn || '' : mat.summaryEn || mat.summaryBn || '',
          completed: completedSet.has(itemKey),
          rawMaterial: mat
        };
      });
    } else if (selectedCategory === 'question_answer') {
      list = writtenItems.filter(item => (selectedSubjectId === 'all' || item.subjectId === selectedSubjectId) && isSubjectUnlocked(item.subjectId)).map(item => {
        const sec = subjectLookup.get(item.subjectId);
        const itemKey = buildSyllabusItemKey('written_question', item.id);
        return {
          itemKey,
          entityType: 'written_question',
          entityId: item.id,
          subjectCode: sec?.code || 'ACT',
          title: language === 'bn' ? item.titleBn : item.titleEn || item.titleBn,
          metaLine: item.statutoryReference
            ? `${item.statutoryReference} · ${item.maxMarks} ${t('নম্বর', 'Marks')}`
            : `${item.maxMarks} ${t('নম্বর', 'Marks')}`,
          completed: completedSet.has(itemKey),
          rawWritten: item
        };
      });
    } else if (selectedCategory === 'drafting') {
      list = draftingItems.filter(item => { const id = (item.subjectId || 'sub_cpc') as CanonicalSubjectId; return (selectedSubjectId === 'all' || id === selectedSubjectId) && isSubjectUnlocked(id); }).map(item => {
        const subId = (item.subjectId || 'sub_cpc') as CanonicalSubjectId;
        const sec = subjectLookup.get(subId);
        const itemKey = buildSyllabusItemKey('drafting_item', item.id);
        return {
          itemKey,
          entityType: 'drafting_item',
          entityId: item.id,
          subjectCode: sec?.code || 'DRAFT',
          title: language === 'bn' ? item.titleBn : item.titleEn || item.titleBn,
          metaLine: item.statutoryBasis || item.category.replace('_', ' '),
          completed: completedSet.has(itemKey),
          rawDrafting: item
        };
      });
    } else {
      list = problemItems.filter(item => { const id = (item.subjectId || item.relatedSubjectId || 'sub_cpc') as CanonicalSubjectId; return (selectedSubjectId === 'all' || id === selectedSubjectId) && isSubjectUnlocked(id); }).map(item => {
        const subId = (item.subjectId || item.relatedSubjectId || 'sub_cpc') as CanonicalSubjectId;
        const sec = subjectLookup.get(subId);
        const itemKey = buildSyllabusItemKey('problem_solution', item.id);
        return {
          itemKey,
          entityType: 'problem_solution',
          entityId: item.id,
          subjectCode: sec?.code || 'PROB',
          title: language === 'bn' ? item.titleBn : item.titleEn || item.titleBn,
          metaLine: item.applicableProvisions || t('ঘটনাভিত্তিক সমস্যা', 'Case Scenario'),
          completed: completedSet.has(itemKey),
          rawProblem: item
        };
      });
    }

    if (completionFilter === 'completed') {
      return list.filter(r => r.completed);
    }
    if (completionFilter === 'pending') {
      return list.filter(r => !r.completed);
    }
    return list;
  }, [
    selectedCategory,
    materials,
    writtenItems,
    draftingItems,
    problemItems,
    subjectLookup,
    language,
    completedSet,
    completionFilter,
    selectedSubjectId,
    isSubjectUnlocked,
    t
  ]);

  const totalPages = Math.max(1, Math.ceil(rows.length / ITEMS_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const pagedRows = rows.slice((safePage - 1) * ITEMS_PER_PAGE, safePage * ITEMS_PER_PAGE);

  const completedInView = rows.filter(r => r.completed).length;

  return (
    <div className="space-y-4">
      {/* 7 Canonical Subjects & 4 Categories Filter Panel */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        {/* Only the 7 Canonical Bar Council Law Subjects */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              onSelectSubjectId('all');
              onSelectChapterId?.('');
              onSelectTopicId?.('');
              setPage(1);
            }}
            className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              selectedSubjectId === 'all'
                ? 'bg-[#102A43] text-[#D4AF37]'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            {packageAccess.isTrialAccess
              ? t('ফ্রি বিষয় (CPC ও SRA)', 'Free Subjects (CPC & SRA)')
              : t('সকল ৭টি আইন', 'All 7 Subjects')}
          </button>

          {CANONICAL_LAW_SUBJECT_SECTIONS.map(sec => {
            const lockedInTour = !isSubjectUnlocked(sec.id);
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => {
                  if (lockedInTour) {
                    openSubscriptionModal(
                      packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id
                    );
                    return;
                  }
                  onSelectSubjectId(sec.id as CanonicalSubjectId);
                  onSelectChapterId?.('');
                  onSelectTopicId?.('');
                  setPage(1);
                }}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5 ${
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

        {/* 4 Categories */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1.5">
            {CONTENT_CATEGORIES.map(cat => (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  onSelectCategory(cat.id);
                  setExpandedKey(null);
                  setPage(1);
                }}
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

          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-[11px] font-bold">
            {(['all', 'pending', 'completed'] as const).map(f => (
              <button
                key={f}
                type="button"
                onClick={() => {
                  setCompletionFilter(f);
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition ${
                  completionFilter === f
                    ? 'bg-white dark:bg-slate-900 text-[#102A43] dark:text-[#D4AF37] shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {f === 'all'
                  ? t('সব', 'All')
                  : f === 'pending'
                    ? t('বাকি', 'Pending')
                    : t('সম্পন্ন', 'Done')}
              </button>
            ))}
          </div>
        </div>

        {/* Search & Optional Chapter/Topic Filter */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => {
                onSearchQueryChange(e.target.value);
                setPage(1);
              }}
              placeholder={t('শিরোনাম বা ধারা খুঁজুন...', 'Search title or statutory text...')}
              className="w-full bg-transparent text-xs outline-none text-[#102A43] dark:text-slate-100"
            />
          </div>

          {selectedCategory === 'dhara' && onSelectChapterId && onSelectTopicId && (
            <>
              <select
                value={selectedChapterId}
                onChange={e => {
                  onSelectChapterId(e.target.value);
                  onSelectTopicId('');
                  setPage(1);
                }}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-[#102A43] dark:text-slate-100 outline-none"
              >
                <option value="">{t('সকল অধ্যায়', 'All Chapters')}</option>
                {chapters.map(ch => (
                  <option key={ch.id} value={ch.id}>
                    {language === 'bn' ? ch.titleBn : ch.titleEn || ch.titleBn}
                  </option>
                ))}
              </select>

              <select
                value={selectedTopicId}
                onChange={e => {
                  onSelectTopicId(e.target.value);
                  setPage(1);
                }}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-[#102A43] dark:text-slate-100 outline-none"
              >
                <option value="">{t('সকল টপিক', 'All Topics')}</option>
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

      {/* Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-600 dark:text-slate-400 font-semibold tabular-nums">
        <span>
          {t('মোট পাঠ:', 'Showing:')} <strong className="text-[#102A43] dark:text-white">{rows.length}</strong> ·{' '}
          {t('সম্পন্ন:', 'Completed:')}{' '}
          <strong className="text-[#0D9488] dark:text-teal-400">{completedInView}</strong>
        </span>
        {totalPages > 1 && (
          <span>
            {t('পৃষ্ঠা', 'Page')} {safePage} / {totalPages}
          </span>
        )}
      </div>

      {/* Compact Expandable Accordion List (Zero Repetitive Pill/Page Clutter) */}
      {loading ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          {t('বিষয়বস্তু লোড হচ্ছে...', 'Loading content...')}
        </div>
      ) : pagedRows.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-10 text-center space-y-2">
          <BookOpen className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
          <p className="text-sm font-bold text-[#102A43] dark:text-white">
            {t('এই ফিল্টারে কোনো বিষয়বস্তু পাওয়া যায়নি', 'No matching topics found')}
          </p>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          {pagedRows.map(row => {
            const isExpanded = expandedKey === row.itemKey;
            const isToggling = togglingKey === row.itemKey;
            const matProgress = row.rawMaterial ? progressMap[row.rawMaterial.id] : undefined;

            return (
              <div
                key={row.itemKey}
                className={`transition-colors ${
                  row.completed ? 'bg-emerald-50/25 dark:bg-emerald-950/10' : ''
                }`}
              >
                {/* Row Header */}
                <div className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    {/* Explicit Manual Completion Toggle Button */}
                    <button
                      type="button"
                      disabled={isToggling}
                      onClick={() => void handleToggleDone(row.entityType, row.entityId, row.completed)}
                      aria-pressed={row.completed}
                      title={
                        row.completed
                          ? t('অসম্পূর্ণ চিহ্নিত করুন', 'Mark as incomplete')
                          : t('সম্পন্ন করেছি হিসেবে চিহ্নিত করুন', 'Mark as completed')
                      }
                      className={`mt-0.5 min-h-[36px] px-2.5 py-1.5 rounded-xl text-[11px] font-bold inline-flex items-center gap-1.5 border transition cursor-pointer shrink-0 disabled:opacity-50 ${
                        row.completed
                          ? 'bg-[#0D9488] text-white border-[#0D9488]'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#0D9488]'
                      }`}
                    >
                      {row.completed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Circle className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                      )}
                      <span className="whitespace-nowrap">
                        {row.completed ? t('সম্পন্ন', 'Completed') : t('সম্পন্ন করেছি', 'Mark Done')}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setExpandedKey(isExpanded ? null : row.itemKey)}
                      className="text-left min-w-0 flex-1 cursor-pointer group"
                    >
                      <div className="flex items-center gap-2 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                        <span className="text-[#102A43] dark:text-[#D4AF37] font-mono">
                          {row.subjectCode}
                        </span>
                        {row.metaLine && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate font-medium">{row.metaLine}</span>
                          </>
                        )}
                        {matProgress && matProgress.progressPercentage > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums text-[#0D9488] dark:text-teal-400">
                              {matProgress.progressPercentage}%
                            </span>
                          </>
                        )}
                      </div>
                      <h3 className="text-sm font-bold text-[#102A43] dark:text-white group-hover:text-[#0D9488] dark:group-hover:text-[#D4AF37] transition mt-0.5">
                        {row.title}
                      </h3>
                    </button>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    {row.rawMaterial && (
                      <button
                        type="button"
                        onClick={() => onOpenMaterialReader(row.rawMaterial!)}
                        className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <BookOpen className="w-3.5 h-3.5" />
                        <span>{t('ওয়েব রিডার', 'Read')}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setExpandedKey(isExpanded ? null : row.itemKey)}
                      aria-expanded={isExpanded}
                      className="min-h-[36px] min-w-[36px] p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center cursor-pointer"
                      aria-label={isExpanded ? t('সংক্ষিপ্ত করুন', 'Collapse') : t('বিস্তারিত দেখুন', 'Expand')}
                    >
                      {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {/* Expanded Inline Detail */}
                {isExpanded && (
                  <div className="px-4 pb-4 pt-1 border-t border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-950/40 space-y-3 text-xs sm:text-sm">
                    {row.rawMaterial && (
                      <div className="space-y-2">
                        <p className="text-slate-700 dark:text-slate-300 leading-relaxed line-clamp-4">
                          {row.rawMaterial.plainText ||
                            row.rawMaterial.summaryBn ||
                            row.rawMaterial.summaryEn}
                        </p>
                        <button
                          type="button"
                          onClick={() => onOpenMaterialReader(row.rawMaterial!)}
                          className="inline-flex items-center gap-1.5 text-xs font-bold text-[#102A43] dark:text-[#D4AF37] hover:underline cursor-pointer"
                        >
                          <span>{t('সম্পূর্ণ অধ্যায় ওয়েব রিডারে খুলুন', 'Open Full Chapter in Web Reader')}</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    {row.rawWritten && (
                      <div className="space-y-2.5">
                        <p className="text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                          {language === 'bn'
                            ? row.rawWritten.promptBn
                            : row.rawWritten.promptEn || row.rawWritten.promptBn}
                        </p>
                        <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                          <strong className="block text-[#0D9488] dark:text-teal-400 mb-1">
                            {t('মডেল উত্তর সারসংক্ষেপ:', 'Model Answer Summary:')}
                          </strong>
                          {language === 'bn'
                            ? row.rawWritten.modelAnswerBn
                            : row.rawWritten.modelAnswerEn || row.rawWritten.modelAnswerBn}
                        </div>
                        <button
                          type="button"
                          onClick={onOpenWrittenMode}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#102A43] text-[#D4AF37] text-xs font-bold cursor-pointer"
                        >
                          <PenTool className="w-3.5 h-3.5" />
                          <span>{t('লিখিত অনুশীলন খাতায় লিখুন', 'Practice Writing Answer')}</span>
                        </button>
                      </div>
                    )}

                    {row.rawDrafting && (
                      <div className="space-y-2.5">
                        {(row.rawDrafting.scenarioBn || row.rawDrafting.scenarioEn) && (
                          <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                            {language === 'bn'
                              ? row.rawDrafting.scenarioBn
                              : row.rawDrafting.scenarioEn || row.rawDrafting.scenarioBn}
                          </p>
                        )}
                        <pre className="whitespace-pre-wrap font-sans text-xs p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[#102A43] dark:text-slate-100 max-h-64 overflow-y-auto">
                          {language === 'bn'
                            ? row.rawDrafting.templateTextBn
                            : row.rawDrafting.templateTextEn || row.rawDrafting.templateTextBn}
                        </pre>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopyDraft(
                                row.rawDrafting!.id,
                                language === 'bn'
                                  ? row.rawDrafting!.templateTextBn
                                  : row.rawDrafting!.templateTextEn || row.rawDrafting!.templateTextBn
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-[#102A43] dark:text-slate-100 cursor-pointer"
                          >
                            {copiedId === row.rawDrafting.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {copiedId === row.rawDrafting.id ? t('কপি হয়েছে', 'Copied') : t('খসড়া কপি', 'Copy Draft')}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={onOpenDraftingView}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#102A43] text-[#D4AF37] text-xs font-bold cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            <span>{t('ড্রাফটিং ভিউতে খুলুন', 'Open Full Drafting View')}</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {row.rawProblem && (
                      <div className="space-y-2.5">
                        <p className="text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                          {language === 'bn'
                            ? row.rawProblem.scenarioBn
                            : row.rawProblem.scenarioEn || row.rawProblem.scenarioBn}
                        </p>
                        <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-line">
                          <strong className="block text-emerald-800 dark:text-emerald-300 mb-1">
                            {t('সিদ্ধান্ত ও সমাধান:', 'Conclusion & Reasoning:')}
                          </strong>
                          {language === 'bn'
                            ? row.rawProblem.modelAnswerBn
                            : row.rawProblem.modelAnswerEn || row.rawProblem.modelAnswerBn}
                        </div>
                        <button
                          type="button"
                          onClick={onOpenProblemSolutionView}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#102A43] text-[#D4AF37] text-xs font-bold cursor-pointer"
                        >
                          <Scale className="w-3.5 h-3.5" />
                          <span>{t('পূর্ণ সমাধান পড়ুন', 'Open Full Solution')}</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between gap-3 pt-1">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setPage(p => Math.max(1, p - 1))}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-bold text-[#102A43] dark:text-slate-200 disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>{t('পূর্ববর্তী', 'Previous')}</span>
          </button>

          <span className="text-xs font-mono tabular-nums font-bold text-slate-600 dark:text-slate-300">
            {safePage} / {totalPages}
          </span>

          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setPage(p => Math.min(totalPages, p + 1))}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-[#102A43] text-[#D4AF37] border border-[#D4AF37]/40 text-xs font-bold disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <span>{t('পরবর্তী', 'Next')}</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};
