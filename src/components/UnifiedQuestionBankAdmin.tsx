import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit,
  FileSpreadsheet,
  History,
  Layers,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import { INITIAL_SUBJECTS } from '../data/mockData';
import { useApp } from '../context/AppContext';
import {
  apiAdminDeletePreviousYearQuestion,
  apiAdminFetchUnifiedQuestions,
  apiAdminImportPreviousYearQuestions,
  apiAdminSavePreviousYearQuestion,
  apiAdminSaveQuestion,
  apiAdminSyncUnifiedQuestionBank,
  type PreviousYearImportItemInput,
  type UnifiedQuestionItem,
  type UnifiedQuestionSourceFilter
} from '../lib/api';
import { buildManualQuestionInput } from '../lib/adminQuestionHelpers';
import { auth, isVerifiedOwnerAccount } from '../lib/firebase';
import { executeAuthoritativeAdminApi } from '../lib/securityHelpers';
import type { Question, QuestionDifficulty, QuestionStatus } from '../types';
import {
  generatePreviousYearCsvTemplate,
  getAvailablePreviousExamYears,
  MAX_PREVIOUS_EXAM_YEAR,
  MAX_PREVIOUS_YEAR_CSV_ROWS,
  MIN_PREVIOUS_EXAM_YEAR,
  parseValidExamYear,
  validatePreviousYearCsv,
  type PreviousYearCsvValidationResult
} from '../utils/previousYearCsvParser';
import { BulkImportModal } from './BulkImportModal';

const PAGE_SIZE = 25;
const IMPORT_CHUNK_SIZE = 250;

export interface UnifiedQuestionBankCreatorContext {
  sourceMode: 'general' | 'previous_year' | 'combined';
  years?: number[];
  subjectIds?: string[];
}

interface UnifiedQuestionBankAdminProps {
  initialSource?: UnifiedQuestionSourceFilter;
  onOpenModelTestCreator: (
    selectedIds: string[],
    context?: UnifiedQuestionBankCreatorContext
  ) => void;
}

export const UnifiedQuestionBankAdmin: React.FC<UnifiedQuestionBankAdminProps> = ({
  initialSource = 'all',
  onOpenModelTestCreator
}) => {
  const {
    language,
    t,
    subjects,
    deleteQuestion,
    reloadAdminQuestions,
    verifiedSignInProvider
  } = useApp();

  const checkVerifiedOwner = useCallback(
    () =>
      isVerifiedOwnerAccount(
        auth?.currentUser
          ? {
              uid: auth.currentUser.uid,
              email: auth.currentUser.email,
              emailVerified: auth.currentUser.emailVerified,
              signInProvider: verifiedSignInProvider
            }
          : null
      ),
    [verifiedSignInProvider]
  );

  // Unified query & stats state
  const [items, setItems] = useState<UnifiedQuestionItem[]>([]);
  const [totalFiltered, setTotalFiltered] = useState<number>(0);
  const [totalAll, setTotalAll] = useState<number>(0);
  const [generalTotal, setGeneralTotal] = useState<number>(0);
  const [previousYearTotal, setPreviousYearTotal] = useState<number>(0);
  const [subjectCounts, setSubjectCounts] = useState<Record<string, number>>({});
  const [yearCounts, setYearCounts] = useState<Record<string, number>>({});
  const [yearsAvailable, setYearsAvailable] = useState<number[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [bannerError, setBannerError] = useState<string>('');
  const [bannerSuccess, setBannerSuccess] = useState<string>('');

  // Filter state
  const [sourceFilter, setSourceFilter] = useState<UnifiedQuestionSourceFilter>(initialSource);
  const [filterSubjectId, setFilterSubjectId] = useState<string>('all');
  const [filterYear, setFilterYear] = useState<string>('all');
  const [filterCustomYear, setFilterCustomYear] = useState<string>('');
  const [filterDifficulty, setFilterDifficulty] = useState<'all' | QuestionDifficulty>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | QuestionStatus>('all');
  const [filterSearch, setFilterSearch] = useState<string>('');
  const [offset, setOffset] = useState<number>(0);

  // Checked questions for Model Test creation
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());

  // Unified Add / Edit modal state
  const [showFormModal, setShowFormModal] = useState<boolean>(false);
  const [editingItem, setEditingItem] = useState<UnifiedQuestionItem | null>(null);
  const [formBankType, setFormBankType] = useState<'general' | 'previous_year'>('general');
  const [formExamYear, setFormExamYear] = useState<string>(String(new Date().getFullYear()));
  const [formSubjectId, setFormSubjectId] = useState<string>(INITIAL_SUBJECTS[0].id);
  const [formTopic, setFormTopic] = useState<string>('');
  const [formLegalRef, setFormLegalRef] = useState<string>('');
  const [formDifficulty, setFormDifficulty] = useState<QuestionDifficulty>('medium');
  const [formStatus, setFormStatus] = useState<QuestionStatus>('published');
  const [formQuestionBn, setFormQuestionBn] = useState<string>('');
  const [formQuestionEn, setFormQuestionEn] = useState<string>('');
  const [formOptionsBn, setFormOptionsBn] = useState<[string, string, string, string]>(['', '', '', '']);
  const [formOptionsEn, setFormOptionsEn] = useState<[string, string, string, string]>(['', '', '', '']);
  const [formCorrectIdx, setFormCorrectIdx] = useState<number>(0);
  const [formExplanationBn, setFormExplanationBn] = useState<string>('');
  const [formExplanationEn, setFormExplanationEn] = useState<string>('');
  const [showEnglishFields, setShowEnglishFields] = useState<boolean>(false);
  const [formError, setFormError] = useState<string>('');
  const [isSavingForm, setIsSavingForm] = useState<boolean>(false);

  // Delete confirmation modal
  const [deletingItem, setDeletingItem] = useState<UnifiedQuestionItem | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // CSV modals (General & Previous Year)
  const [showGeneralCsvModal, setShowGeneralCsvModal] = useState<boolean>(false);
  const [showPyqCsvModal, setShowPyqCsvModal] = useState<boolean>(false);
  const [pyqCsvFileName, setPyqCsvFileName] = useState<string>('');
  const [pyqCsvValidation, setPyqCsvValidation] = useState<PreviousYearCsvValidationResult | null>(null);
  const [pyqCsvSkipDups, setPyqCsvSkipDups] = useState<boolean>(true);
  const [pyqCsvImporting, setPyqCsvImporting] = useState<boolean>(false);
  const [pyqCsvProgress, setPyqCsvProgress] = useState<{ sent: number; total: number } | null>(null);
  const [pyqCsvSuccess, setPyqCsvSuccess] = useState<string>('');
  const [pyqCsvError, setPyqCsvError] = useState<string>('');

  useEffect(() => {
    setSourceFilter(initialSource);
  }, [initialSource]);

  const availableYears = useMemo(
    () => getAvailablePreviousExamYears(yearsAvailable),
    [yearsAvailable]
  );

  const effectiveFilterYears = useMemo(() => {
    if (sourceFilter === 'general') return undefined;
    if (filterYear === 'custom') {
      const parsed = parseValidExamYear(filterCustomYear);
      return parsed !== null ? [parsed] : undefined;
    }
    if (filterYear !== 'all') {
      const parsed = parseValidExamYear(filterYear);
      return parsed !== null ? [parsed] : undefined;
    }
    return undefined;
  }, [sourceFilter, filterYear, filterCustomYear]);

  const loadUnified = useCallback(
    async (customOffset?: number) => {
      const targetOffset = customOffset !== undefined ? customOffset : offset;
      setIsLoading(true);
      setBannerError('');
      try {
        const res = await executeAuthoritativeAdminApi({
          isVerifiedOwner: checkVerifiedOwner(),
          operation: () =>
            apiAdminFetchUnifiedQuestions({
              source: sourceFilter,
              years: effectiveFilterYears,
              subjectIds: filterSubjectId !== 'all' ? [filterSubjectId] : undefined,
              difficulty: filterDifficulty,
              status: filterStatus,
              search: filterSearch.trim() || undefined,
              limit: PAGE_SIZE,
              offset: targetOffset
            })
        });
        if (!res.success || !res.data) {
          setBannerError(
            res.error ||
              t('সমন্বিত প্রশ্ন ব্যাংক লোড করা যায়নি।', 'Failed to load unified question bank.')
          );
          return;
        }
        setItems(res.data.questions || []);
        setTotalFiltered(res.data.total || 0);
        setTotalAll(res.data.totalAll || 0);
        setGeneralTotal(res.data.generalTotal || 0);
        setPreviousYearTotal(res.data.previousYearTotal || 0);
        setSubjectCounts(res.data.subjectCounts || {});
        setYearCounts(res.data.yearCounts || {});
        setYearsAvailable(res.data.yearsAvailable || []);
      } finally {
        setIsLoading(false);
      }
    },
    [
      checkVerifiedOwner,
      sourceFilter,
      effectiveFilterYears,
      filterSubjectId,
      filterDifficulty,
      filterStatus,
      filterSearch,
      offset,
      t
    ]
  );

  useEffect(() => {
    setOffset(0);
    void loadUnified(0);
  }, [sourceFilter, effectiveFilterYears, filterSubjectId, filterDifficulty, filterStatus, filterSearch]);

  const currentPage = Math.floor(offset / PAGE_SIZE) + 1;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / PAGE_SIZE));

  const handleSyncUnifiedCache = async () => {
    setIsSyncing(true);
    setBannerError('');
    setBannerSuccess('');
    try {
      const res = await executeAuthoritativeAdminApi({
        isVerifiedOwner: checkVerifiedOwner(),
        operation: () => apiAdminSyncUnifiedQuestionBank()
      });
      if (!res.success || !res.data) {
        setBannerError(
          res.error || t('D1 ক্যাশ সিঙ্ক ব্যর্থ হয়েছে।', 'Failed to sync unified D1 cache.')
        );
        return;
      }
      setBannerSuccess(
        t(
          `D1 ক্যাশ সফলভাবে সিঙ্ক হয়েছে (মোট ${res.data.totalCount}টি প্রশ্ন: সাধারণ ${res.data.generalCount}টি + বিগত বছর ${res.data.previousYearCount}টি)।`,
          `Unified D1 cache synced (${res.data.totalCount} total: ${res.data.generalCount} General + ${res.data.previousYearCount} Previous Year).`
        )
      );
      void reloadAdminQuestions();
      await loadUnified(0);
    } finally {
      setIsSyncing(false);
    }
  };

  const openAddModal = () => {
    setEditingItem(null);
    setFormBankType(sourceFilter === 'previous_year' ? 'previous_year' : 'general');
    setFormExamYear(
      effectiveFilterYears?.[0]
        ? String(effectiveFilterYears[0])
        : String(Math.max(MIN_PREVIOUS_EXAM_YEAR, new Date().getFullYear()))
    );
    setFormSubjectId(filterSubjectId !== 'all' ? filterSubjectId : INITIAL_SUBJECTS[0].id);
    setFormTopic('');
    setFormLegalRef('');
    setFormDifficulty('medium');
    setFormStatus('published');
    setFormQuestionBn('');
    setFormQuestionEn('');
    setFormOptionsBn(['', '', '', '']);
    setFormOptionsEn(['', '', '', '']);
    setFormCorrectIdx(0);
    setFormExplanationBn('');
    setFormExplanationEn('');
    setShowEnglishFields(false);
    setFormError('');
    setShowFormModal(true);
  };

  const openEditModal = (q: UnifiedQuestionItem) => {
    setEditingItem(q);
    setFormBankType(q.bankType === 'previous_year' ? 'previous_year' : 'general');
    setFormExamYear(String(q.examYear || new Date().getFullYear()));
    setFormSubjectId(q.subjectId || INITIAL_SUBJECTS[0].id);
    setFormTopic(q.topicId || '');
    setFormLegalRef(q.legalReference || '');
    setFormDifficulty(q.difficulty || 'medium');
    setFormStatus(q.status || 'published');
    setFormQuestionBn(q.questionBn || '');
    setFormQuestionEn(q.questionEn || '');
    setFormOptionsBn([
      q.optionsBn?.[0] || '',
      q.optionsBn?.[1] || '',
      q.optionsBn?.[2] || '',
      q.optionsBn?.[3] || ''
    ]);
    setFormOptionsEn([
      q.optionsEn?.[0] || '',
      q.optionsEn?.[1] || '',
      q.optionsEn?.[2] || '',
      q.optionsEn?.[3] || ''
    ]);
    setFormCorrectIdx(
      typeof q.correctOptionIndex === 'number' && q.correctOptionIndex >= 0 && q.correctOptionIndex <= 3
        ? q.correctOptionIndex
        : 0
    );
    setFormExplanationBn(q.explanationBn || '');
    setFormExplanationEn(q.explanationEn || '');
    setShowEnglishFields(Boolean(q.questionEn && q.questionEn !== q.questionBn));
    setFormError('');
    setShowFormModal(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const qBn = formQuestionBn.trim();
    if (qBn.length < 5) {
      setFormError(t('প্রশ্নের বিবরণ কমপক্ষে ৫ অক্ষরের হতে হবে।', 'Question text must be at least 5 characters.'));
      return;
    }
    const cleanOptsBn = formOptionsBn.map(o => o.trim());
    if (cleanOptsBn.some(o => !o)) {
      setFormError(t('সব ৪টি অপশন পূরণ করা আবশ্যক।', 'All 4 options are required.'));
      return;
    }

    setIsSavingForm(true);
    try {
      if (formBankType === 'previous_year') {
        const parsedYear = parseValidExamYear(formExamYear);
        if (parsedYear === null) {
          setFormError(
            t(
              `সঠিক পরীক্ষার বছর দিন (${MIN_PREVIOUS_EXAM_YEAR}–${MAX_PREVIOUS_EXAM_YEAR})।`,
              `Enter a valid exam year (${MIN_PREVIOUS_EXAM_YEAR}–${MAX_PREVIOUS_EXAM_YEAR}).`
            )
          );
          return;
        }
        const cleanOptsEn = formOptionsEn.map((o, idx) => o.trim() || cleanOptsBn[idx]);
        const res = await executeAuthoritativeAdminApi({
          isVerifiedOwner: checkVerifiedOwner(),
          operation: () =>
            apiAdminSavePreviousYearQuestion({
              ...(editingItem ? { id: editingItem.id } : {}),
              examYear: parsedYear,
              subjectId: formSubjectId,
              topicId: formTopic.trim() || undefined,
              questionBn: qBn,
              questionEn: formQuestionEn.trim() || qBn,
              optionsBn: cleanOptsBn,
              optionsEn: cleanOptsEn,
              correctOptionIndex: formCorrectIdx,
              explanationBn: formExplanationBn.trim(),
              explanationEn: formExplanationEn.trim() || formExplanationBn.trim(),
              legalReference: formLegalRef.trim() || `Bar Council Exam ${parsedYear}`,
              difficulty: formDifficulty,
              status: formStatus
            })
        });
        if (!res.success) {
          setFormError(res.error || t('প্রশ্ন সংরক্ষণ ব্যর্থ হয়েছে।', 'Failed to save question.'));
          return;
        }
        setBannerSuccess(
          editingItem
            ? t('বিগত বছরের প্রশ্ন আপডেট করা হয়েছে।', 'Previous year question updated.')
            : t('নতুন বিগত বছরের প্রশ্ন যুক্ত করা হয়েছে।', 'Previous year question added.')
        );
      } else {
        const nowIso = new Date().toISOString();
        const manualPayload = buildManualQuestionInput({
          subjectId: formSubjectId,
          questionBn: qBn,
          questionEn: formQuestionEn.trim() || qBn,
          optionsBn: cleanOptsBn,
          optionsEn: formOptionsEn.map((o, idx) => o.trim() || cleanOptsBn[idx]),
          correctOptionIndex: formCorrectIdx,
          explanationBn: formExplanationBn.trim(),
          explanationEn: formExplanationEn.trim() || formExplanationBn.trim(),
          legalReference: formLegalRef.trim(),
          difficulty: formDifficulty,
          status: formStatus,
          isDemoSample: editingItem?.isDemoSample ?? false
        });
        const fullGeneralQuestion: Question = {
          ...manualPayload,
          id: editingItem?.id || `q_custom_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          topicId: formTopic.trim() || editingItem?.topicId || '',
          createdAt: editingItem?.createdAt || nowIso,
          updatedAt: nowIso
        };
        const res = await executeAuthoritativeAdminApi({
          isVerifiedOwner: checkVerifiedOwner(),
          operation: () => apiAdminSaveQuestion(fullGeneralQuestion)
        });
        if (!res.success) {
          setFormError(res.error || t('সাধারণ প্রশ্ন সংরক্ষণ ব্যর্থ হয়েছে।', 'Failed to save general question.'));
          return;
        }
        setBannerSuccess(
          editingItem
            ? t('সাধারণ প্রশ্ন আপডেট করা হয়েছে।', 'General question updated.')
            : t('নতুন সাধারণ প্রশ্ন যুক্ত করা হয়েছে।', 'General question added.')
        );
        void reloadAdminQuestions();
      }
      setShowFormModal(false);
      await loadUnified(editingItem ? offset : 0);
    } finally {
      setIsSavingForm(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingItem || isDeleting) return;
    setIsDeleting(true);
    setBannerError('');
    setBannerSuccess('');
    try {
      if (deletingItem.bankType === 'previous_year') {
        const res = await executeAuthoritativeAdminApi({
          isVerifiedOwner: checkVerifiedOwner(),
          operation: () => apiAdminDeletePreviousYearQuestion(deletingItem.id)
        });
        if (!res.success) {
          setBannerError(res.error || t('প্রশ্ন মুছে ফেলা যায়নি।', 'Failed to delete question.'));
          return;
        }
      } else {
        const res = await deleteQuestion(deletingItem.id);
        if (!res.success) {
          setBannerError(res.error || t('প্রশ্ন মুছে ফেলা যায়নি।', 'Failed to delete question.'));
          return;
        }
      }
      setCheckedIds(prev => {
        const next = new Set(prev);
        next.delete(deletingItem.id);
        return next;
      });
      setDeletingItem(null);
      setBannerSuccess(t('প্রশ্ন সফলভাবে মুছে ফেলা হয়েছে।', 'Question deleted successfully.'));
      await loadUnified(offset);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDownloadPyqTemplate = () => {
    const csvText = generatePreviousYearCsvTemplate();
    const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sanad_prep_previous_year_questions_template.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handlePyqFileChange = (file: File | undefined) => {
    if (!file) return;
    setPyqCsvFileName(file.name);
    setPyqCsvSuccess('');
    setPyqCsvError('');
    const reader = new FileReader();
    reader.onload = ev => {
      const content = String(ev.target?.result || '');
      const result = validatePreviousYearCsv(content, [], subjects);
      setPyqCsvValidation(result);
    };
    reader.readAsText(file, 'UTF-8');
  };

  const handleImportPyqCsv = async () => {
    if (!pyqCsvValidation || pyqCsvImporting) return;
    const validRows = pyqCsvValidation.parsedQuestions.filter(
      row => row.isValid && (!pyqCsvSkipDups || !row.isDuplicate)
    );
    if (validRows.length === 0) {
      setPyqCsvError(
        t('ইমপোর্ট করার উপযোগী কোনো বৈধ প্রশ্ন পাওয়া যায়নি।', 'No valid rows selected to import.')
      );
      return;
    }

    setPyqCsvImporting(true);
    setPyqCsvError('');
    setPyqCsvSuccess('');
    let totalImported = 0;
    let totalDups = 0;

    try {
      for (let i = 0; i < validRows.length; i += IMPORT_CHUNK_SIZE) {
        const chunk = validRows.slice(i, i + IMPORT_CHUNK_SIZE);
        const payload: PreviousYearImportItemInput[] = chunk.map(row => ({
          examYear: row.examYear!,
          subjectId: row.subjectId!,
          topicId: row.topic || undefined,
          questionBn: row.question,
          questionEn: row.questionEn || row.question,
          optionsBn: row.options,
          optionsEn: row.options,
          correctOptionIndex: row.correctOptionIndex,
          explanationBn: row.explanation || '',
          explanationEn: row.explanation || '',
          legalReference: row.legalReference || `Bar Council Exam ${row.examYear}`,
          difficulty: row.difficulty
        }));

        const res = await executeAuthoritativeAdminApi({
          isVerifiedOwner: checkVerifiedOwner(),
          operation: () => apiAdminImportPreviousYearQuestions(payload, pyqCsvSkipDups)
        });
        if (!res.success || !res.data) {
          setPyqCsvError(res.error || t('CSV ইমপোর্ট ব্যর্থ হয়েছে।', 'CSV import failed.'));
          return;
        }
        totalImported += res.data.importedCount || 0;
        totalDups += res.data.duplicateCount || 0;
        setPyqCsvProgress({ sent: Math.min(i + chunk.length, validRows.length), total: validRows.length });
      }
      setPyqCsvSuccess(
        t(
          `সফলভাবে ${totalImported}টি বিগত বছরের প্রশ্ন যুক্ত হয়েছে (ডুপ্লিকেট এড়ানো হয়েছে: ${totalDups}টি)।`,
          `Imported ${totalImported} previous year questions (${totalDups} duplicates skipped).`
        )
      );
      await loadUnified(0);
    } finally {
      setPyqCsvImporting(false);
    }
  };

  const toggleSelectAllOnPage = () => {
    const pageIds = items.map(i => i.id);
    const allSelected = pageIds.length > 0 && pageIds.every(id => checkedIds.has(id));
    setCheckedIds(prev => {
      const next = new Set(prev);
      if (allSelected) {
        pageIds.forEach(id => next.delete(id));
      } else {
        pageIds.forEach(id => next.add(id));
      }
      return next;
    });
  };

  const openCreatorWithContext = () => {
    const contextSourceMode: UnifiedQuestionBankCreatorContext['sourceMode'] =
      sourceFilter === 'general'
        ? 'general'
        : sourceFilter === 'previous_year'
        ? 'previous_year'
        : 'combined';
    onOpenModelTestCreator(Array.from(checkedIds), {
      sourceMode: contextSourceMode,
      years: effectiveFilterYears,
      subjectIds: filterSubjectId !== 'all' ? [filterSubjectId] : undefined
    });
  };

  const pageAllChecked = items.length > 0 && items.every(item => checkedIds.has(item.id));
  const pyqPreviewCount = useMemo(
    () =>
      pyqCsvValidation
        ? pyqCsvValidation.parsedQuestions.filter(
            r => r.isValid && (!pyqCsvSkipDups || !r.isDuplicate)
          ).length
        : 0,
    [pyqCsvValidation, pyqCsvSkipDups]
  );

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-[#102A43] via-[#1B3A57] to-[#102A43] text-white rounded-3xl p-5 sm:p-6 border border-[#D4AF37]/30 shadow-md">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#D4AF37]/15 border border-[#D4AF37]/40 text-[#D4AF37] text-[11px] font-bold">
              <Layers className="w-3.5 h-3.5" />
              <span>{t('সমন্বিত প্রশ্ন ব্যাংক • ৭টি নির্ধারিত বিষয়', 'UNIFIED QUESTION BANK • 7 SUBJECTS')}</span>
            </div>
            <h2 className="text-lg sm:text-xl font-black text-white">
              {t('সমন্বিত প্রশ্ন সম্ভার (সাধারণ + বিগত বছর ২০১২+)', 'Unified Question Bank (General + Previous Year 2012+)')}
            </h2>
            <p className="text-xs text-slate-300 max-w-2xl">
              {t(
                'একই জায়গা থেকে সাধারণ প্রশ্ন ব্যাংক ও ২০১২ থেকে বর্তমান/ভবিষ্যৎ বিগত বছরের প্রশ্ন পরিচালনা, CSV আপলোড ও সরাসরি সমন্বিত মডেল টেস্ট তৈরি করুন।',
                'Manage General Questions and 2012+ Previous Year Questions in one place, upload via CSV, and launch unified Model Tests.'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadUnified(offset)}
              disabled={isLoading}
              className="min-h-[38px] px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/20 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>{t('রিফ্রেশ', 'Refresh')}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleSyncUnifiedCache()}
              disabled={isSyncing}
              className="min-h-[38px] px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/20 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? t('সিঙ্ক হচ্ছে...', 'Syncing...') : t('D1 ক্যাশ সিঙ্ক', 'Sync D1 Cache')}</span>
            </button>

            <button
              type="button"
              onClick={openCreatorWithContext}
              className="min-h-[38px] px-3.5 py-2 rounded-xl bg-[#D4AF37] hover:bg-[#c59f2c] text-[#102A43] font-black text-xs flex items-center gap-1.5 cursor-pointer shadow-sm tabular-nums transition"
            >
              <Sparkles className="w-4 h-4" />
              <span>
                {checkedIds.size > 0
                  ? t(`নির্বাচিত ${checkedIds.size}টি দিয়ে মডেল টেস্ট`, `Create Test (${checkedIds.size} Selected)`)
                  : t('মডেল টেস্ট তৈরি', 'Create Model Test')}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowGeneralCsvModal(true)}
              className="min-h-[38px] px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer transition"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>{t('সাধারণ CSV', 'General CSV')}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setPyqCsvError('');
                setPyqCsvSuccess('');
                setShowPyqCsvModal(true);
              }}
              className="min-h-[38px] px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer transition"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{t('বিগত বছর CSV', 'PYQ CSV')}</span>
            </button>

            <button
              type="button"
              onClick={openAddModal}
              className="min-h-[38px] px-3.5 py-2 rounded-xl bg-white text-[#102A43] hover:bg-slate-100 font-black text-xs flex items-center gap-1.5 cursor-pointer shadow-xs transition"
            >
              <Plus className="w-4 h-4" />
              <span>{t('নতুন প্রশ্ন যোগ', 'Add Question')}</span>
            </button>
          </div>
        </div>

        {/* Summary KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-5">
          <div className="p-3.5 rounded-2xl bg-white/10 border border-white/15">
            <span className="text-[11px] font-semibold text-slate-300 block">
              {t('সর্বমোট সমন্বিত প্রশ্ন', 'Total Unified Bank')}
            </span>
            <p className="text-xl sm:text-2xl font-black text-white mt-0.5 tabular-nums">{totalAll}</p>
          </div>
          <div className="p-3.5 rounded-2xl bg-white/10 border border-white/15">
            <span className="text-[11px] font-semibold text-emerald-200 block">
              {t('সাধারণ প্রশ্ন ব্যাংক', 'General Question Bank')}
            </span>
            <p className="text-xl sm:text-2xl font-black text-emerald-300 mt-0.5 tabular-nums">{generalTotal}</p>
          </div>
          <div className="p-3.5 rounded-2xl bg-white/10 border border-white/15">
            <span className="text-[11px] font-semibold text-amber-200 block">
              {t('বিগত বছরের প্রশ্ন (২০১২+)', 'Previous Year (2012+)')}
            </span>
            <p className="text-xl sm:text-2xl font-black text-[#D4AF37] mt-0.5 tabular-nums">{previousYearTotal}</p>
          </div>
        </div>
      </div>

      {bannerError && (
        <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 text-xs font-semibold flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>{bannerError}</span>
          </span>
          <button type="button" onClick={() => setBannerError('')} className="font-bold cursor-pointer px-2 py-1">
            ✕
          </button>
        </div>
      )}

      {bannerSuccess && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200 text-xs font-semibold flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{bannerSuccess}</span>
          </span>
          <button type="button" onClick={() => setBannerSuccess('')} className="font-bold cursor-pointer px-2 py-1">
            ✕
          </button>
        </div>
      )}

      {/* Source Tabs + Filters */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-4">
        {/* Source Selector Pills */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'all', bn: `সকল প্রশ্ন (${totalAll})`, en: `All Questions (${totalAll})` },
                { id: 'general', bn: `সাধারণ ব্যাংক (${generalTotal})`, en: `General Bank (${generalTotal})` },
                {
                  id: 'previous_year',
                  bn: `বিগত বছর ২০১২+ (${previousYearTotal})`,
                  en: `Previous Year 2012+ (${previousYearTotal})`
                }
              ] as const
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSourceFilter(tab.id)}
                className={`min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-bold border transition cursor-pointer tabular-nums ${
                  sourceFilter === tab.id
                    ? 'bg-[#102A43] text-[#D4AF37] border-[#102A43] dark:border-[#D4AF37] shadow-xs'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                {language === 'bn' ? tab.bn : tab.en}
              </button>
            ))}
          </div>

          {checkedIds.size > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <span className="font-bold text-[#102A43] dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 px-3 py-1 rounded-xl tabular-nums">
                {t(`নির্বাচিত: ${checkedIds.size}টি`, `Selected: ${checkedIds.size}`)}
              </span>
              <button
                type="button"
                onClick={() => setCheckedIds(new Set())}
                className="min-h-[32px] px-2.5 py-1 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {t('বাতিল', 'Clear')}
              </button>
            </div>
          )}
        </div>

        {/* 7 Canonical Subjects Bar */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFilterSubjectId('all')}
            className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
              filterSubjectId === 'all'
                ? 'bg-emerald-700 text-white border-emerald-700'
                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
            }`}
          >
            {t('সকল বিষয় (৭টি)', 'All 7 Subjects')}
          </button>
          {INITIAL_SUBJECTS.map(sub => (
            <button
              key={sub.id}
              type="button"
              onClick={() => setFilterSubjectId(sub.id)}
              className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center gap-1.5 ${
                filterSubjectId === sub.id
                  ? 'bg-[#102A43] text-white border-[#102A43] dark:border-[#D4AF37]'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              <span>{sub.code}</span>
              <span className="px-1.5 py-0.2 rounded-full bg-black/10 dark:bg-white/10 text-[10px] font-mono tabular-nums">
                {subjectCounts[sub.id] ?? 0}
              </span>
            </button>
          ))}
        </div>

        {/* Search, Year, Difficulty, Status Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div className="relative sm:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              type="text"
              value={filterSearch}
              onChange={e => setFilterSearch(e.target.value)}
              placeholder={t('প্রশ্ন, ধারা বা টপিক দিয়ে খুঁজুন...', 'Search question, section, topic...')}
              className="w-full min-h-[40px] pl-9 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-xs focus:ring-2 focus:ring-[#102A43] dark:focus:ring-[#D4AF37]"
            />
          </div>

          {sourceFilter !== 'general' && (
            <div className="flex items-center gap-1.5">
              <select
                value={filterYear}
                onChange={e => setFilterYear(e.target.value)}
                className="w-full min-h-[40px] py-2 px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold"
              >
                <option value="all">{t('সকল সাল (২০১২+)', 'All Years (2012+)')}</option>
                {availableYears.map(yr => (
                  <option key={yr} value={String(yr)}>
                    {yr} ({yearCounts[String(yr)] ?? 0})
                  </option>
                ))}
                <option value="custom">{t('কাস্টম সাল লিখুন...', 'Custom Year...')}</option>
              </select>
              {filterYear === 'custom' && (
                <input
                  type="number"
                  min={MIN_PREVIOUS_EXAM_YEAR}
                  max={MAX_PREVIOUS_EXAM_YEAR}
                  value={filterCustomYear}
                  onChange={e => setFilterCustomYear(e.target.value)}
                  placeholder="2028"
                  className="w-20 min-h-[40px] py-2 px-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs font-mono tabular-nums"
                />
              )}
            </div>
          )}

          <select
            value={filterDifficulty}
            onChange={e => setFilterDifficulty(e.target.value as 'all' | QuestionDifficulty)}
            className="min-h-[40px] py-2 px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold"
          >
            <option value="all">{t('সকল কঠিনতা', 'All Difficulties')}</option>
            <option value="easy">{t('সহজ (Easy)', 'Easy')}</option>
            <option value="medium">{t('মাঝারি (Medium)', 'Medium')}</option>
            <option value="hard">{t('কঠিন (Hard)', 'Hard')}</option>
          </select>

          <select
            value={filterStatus}
            onChange={e => setFilterStatus(e.target.value as 'all' | QuestionStatus)}
            className="min-h-[40px] py-2 px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold"
          >
            <option value="all">{t('সকল স্ট্যাটাস', 'All Status')}</option>
            <option value="published">{t('প্রকাশিত (Published)', 'Published')}</option>
            <option value="reviewed">{t('পর্যালোচিত (Reviewed)', 'Reviewed')}</option>
            <option value="draft">{t('ড্রাফট (Draft)', 'Draft')}</option>
          </select>
        </div>
      </div>

      {/* Pagination & Page Selection Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 font-bold text-[#102A43] dark:text-[#D4AF37] cursor-pointer">
            <input
              type="checkbox"
              checked={pageAllChecked}
              onChange={toggleSelectAllOnPage}
              className="rounded accent-[#102A43] dark:accent-[#D4AF37] cursor-pointer"
            />
            <span>{t('এই পৃষ্ঠার সব নির্বাচন', 'Select Page')}</span>
          </label>
          <span className="text-slate-600 dark:text-slate-300 font-semibold tabular-nums">
            {t(
              `ফিল্টারকৃত ${totalFiltered}টি প্রশ্ন • পৃষ্ঠা ${currentPage} / ${totalPages}`,
              `Showing ${totalFiltered} filtered • Page ${currentPage} / ${totalPages}`
            )}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isLoading || offset <= 0}
            onClick={() => {
              const prevOffset = Math.max(0, offset - PAGE_SIZE);
              setOffset(prevOffset);
              void loadUnified(prevOffset);
            }}
            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center gap-1 cursor-pointer transition"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>{t('পূর্ববর্তী', 'Previous')}</span>
          </button>
          <button
            type="button"
            disabled={isLoading || offset + items.length >= totalFiltered}
            onClick={() => {
              const nextOffset = offset + PAGE_SIZE;
              setOffset(nextOffset);
              void loadUnified(nextOffset);
            }}
            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center gap-1 cursor-pointer transition"
          >
            <span>{t('পরবর্তী', 'Next')}</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Questions List */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xs divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
        {isLoading && items.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-600 dark:text-slate-300 font-semibold flex items-center justify-center gap-2">
            <RefreshCw className="w-4 h-4 animate-spin text-[#102A43] dark:text-[#D4AF37]" />
            <span>{t('সমন্বিত প্রশ্ন ব্যাংক লোড হচ্ছে...', 'Loading Unified Question Bank...')}</span>
          </div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <BookOpen className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
              {t('বর্তমান ফিল্টার অনুযায়ী কোনো প্রশ্ন পাওয়া যায়নি।', 'No questions found matching your filters.')}
            </p>
          </div>
        ) : (
          items.map(q => {
            const sub = subjects.find(s => s.id === q.subjectId);
            const isChecked = checkedIds.has(q.id);
            const isPyq = q.bankType === 'previous_year';
            const correctText =
              q.correctOptionIndex !== undefined && q.optionsBn?.[q.correctOptionIndex]
                ? q.optionsBn[q.correctOptionIndex]
                : '—';
            return (
              <div
                key={`${q.bankType}_${q.id}`}
                className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition"
              >
                <div className="flex items-start gap-3 max-w-3xl">
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => {
                      setCheckedIds(prev => {
                        const next = new Set(prev);
                        if (next.has(q.id)) next.delete(q.id);
                        else next.add(q.id);
                        return next;
                      });
                    }}
                    className="mt-1 rounded text-[#102A43] dark:accent-[#D4AF37] focus:ring-[#102A43] cursor-pointer"
                  />

                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border flex items-center gap-1 tabular-nums ${
                          isPyq
                            ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-700/60'
                            : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60'
                        }`}
                      >
                        {isPyq ? <History className="w-3 h-3" /> : <BookOpen className="w-3 h-3" />}
                        <span>
                          {isPyq
                            ? t(`বিগত বছর ${q.examYear || ''}`, `PYQ ${q.examYear || ''}`)
                            : t('সাধারণ ব্যাংক', 'General Bank')}
                        </span>
                      </span>

                      <span className="font-mono text-[11px] font-bold text-[#102A43] dark:text-[#D4AF37] bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded">
                        {sub?.code || 'LAW'}
                      </span>

                      {q.legalReference && (
                        <span className="text-[11px] font-mono text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700">
                          {q.legalReference}
                        </span>
                      )}

                      <span className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 px-1.5 py-0.5 bg-slate-100 dark:bg-slate-800 rounded">
                        {q.difficulty}
                      </span>

                      {q.status !== 'published' && (
                        <span className="text-[10px] uppercase font-bold text-amber-700 dark:text-amber-300 bg-amber-100 dark:bg-amber-900/40 px-1.5 py-0.5 rounded">
                          {q.status}
                        </span>
                      )}
                    </div>

                    <h4 className="font-bold text-slate-900 dark:text-slate-100 text-sm leading-snug">
                      {language === 'bn' ? q.questionBn : q.questionEn || q.questionBn}
                    </h4>

                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {t('সঠিক উত্তর:', 'Correct Answer:')}{' '}
                      <strong className="text-emerald-700 dark:text-emerald-400">{correctText}</strong>
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditModal(q)}
                    className="min-h-[36px] min-w-[36px] p-2 rounded-lg text-[#102A43] dark:text-[#D4AF37] hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center transition cursor-pointer"
                    title={t('সম্পাদনা করুন', 'Edit Question')}
                  >
                    <Edit className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeletingItem(q)}
                    className="min-h-[36px] min-w-[36px] p-2 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 flex items-center justify-center transition cursor-pointer"
                    title={t('মুছে ফেলুন', 'Delete Question')}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Add / Edit Unified Question Modal */}
      {showFormModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs overflow-y-auto"
          onClick={() => !isSavingForm && setShowFormModal(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-3xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4 text-xs"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-base font-black text-[#102A43] dark:text-[#D4AF37]">
                {editingItem
                  ? t('প্রশ্ন সম্পাদনা করুন', 'Edit Question')
                  : t('সমন্বিত প্রশ্ন ব্যাংকে নতুন প্রশ্ন যোগ করুন', 'Add Question to Unified Bank')}
              </h3>
              <button
                type="button"
                onClick={() => !isSavingForm && setShowFormModal(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveForm} className="space-y-4">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 font-semibold">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('প্রশ্নের ধরন (Bank)', 'Question Source')}
                  </label>
                  <select
                    disabled={Boolean(editingItem)}
                    value={formBankType}
                    onChange={e => setFormBankType(e.target.value as 'general' | 'previous_year')}
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold disabled:bg-slate-100 dark:disabled:bg-slate-800/50"
                  >
                    <option value="general">{t('সাধারণ প্রশ্ন ব্যাংক', 'General Bank')}</option>
                    <option value="previous_year">{t('বিগত বছরের প্রশ্ন (২০১২+)', 'Previous Year (2012+)')}</option>
                  </select>
                </div>

                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('বিষয় (৭টি অনুমোদিত বিষয়)', 'Subject (7 Official)')}
                  </label>
                  <select
                    value={formSubjectId}
                    onChange={e => setFormSubjectId(e.target.value)}
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold"
                  >
                    {INITIAL_SUBJECTS.map(s => (
                      <option key={s.id} value={s.id}>
                        {s.code} — {language === 'bn' ? s.nameBn : s.nameEn}
                      </option>
                    ))}
                  </select>
                </div>

                {formBankType === 'previous_year' ? (
                  <div>
                    <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                      {t('পরীক্ষার সাল (২০১২+)', 'Exam Year (2012+)')}
                    </label>
                    <input
                      type="number"
                      min={MIN_PREVIOUS_EXAM_YEAR}
                      max={MAX_PREVIOUS_EXAM_YEAR}
                      required
                      value={formExamYear}
                      onChange={e => setFormExamYear(e.target.value)}
                      className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono tabular-nums font-bold"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                      {t('স্ট্যাটাস', 'Status')}
                    </label>
                    <select
                      value={formStatus}
                      onChange={e => setFormStatus(e.target.value as QuestionStatus)}
                      className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold"
                    >
                      <option value="published">Published</option>
                      <option value="reviewed">Reviewed</option>
                      <option value="draft">Draft</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('টপিক / অধ্যায়', 'Topic / Chapter')}
                  </label>
                  <input
                    type="text"
                    value={formTopic}
                    onChange={e => setFormTopic(e.target.value)}
                    placeholder="e.g., Section 9"
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('আইনগত সূত্র / রেফারেন্স', 'Legal Reference')}
                  </label>
                  <input
                    type="text"
                    value={formLegalRef}
                    onChange={e => setFormLegalRef(e.target.value)}
                    placeholder="CPC Section 115"
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('কঠিনতা', 'Difficulty')}
                  </label>
                  <select
                    value={formDifficulty}
                    onChange={e => setFormDifficulty(e.target.value as QuestionDifficulty)}
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold"
                  >
                    <option value="easy">Easy</option>
                    <option value="medium">Medium</option>
                    <option value="hard">Hard</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  {t('প্রশ্ন (বাংলা) *', 'Question (Bangla) *')}
                </label>
                <textarea
                  rows={2}
                  required
                  value={formQuestionBn}
                  onChange={e => setFormQuestionBn(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(['ক', 'খ', 'গ', 'ঘ'] as const).map((label, idx) => (
                  <div key={label}>
                    <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                      {t(`অপশন ${label} *`, `Option ${String.fromCharCode(65 + idx)} *`)}
                    </label>
                    <input
                      type="text"
                      required
                      value={formOptionsBn[idx]}
                      onChange={e =>
                        setFormOptionsBn(prev => {
                          const next: [string, string, string, string] = [...prev] as [
                            string,
                            string,
                            string,
                            string
                          ];
                          next[idx] = e.target.value;
                          return next;
                        })
                      }
                      className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('সঠিক উত্তর *', 'Correct Option *')}
                  </label>
                  <select
                    value={formCorrectIdx}
                    onChange={e => setFormCorrectIdx(Number(e.target.value))}
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-bold text-emerald-800 dark:text-emerald-300"
                  >
                    <option value={0}>ক / Option A</option>
                    <option value={1}>খ / Option B</option>
                    <option value={2}>গ / Option C</option>
                    <option value={3}>ঘ / Option D</option>
                  </select>
                </div>
                <div className="flex items-end">
                  <button
                    type="button"
                    onClick={() => setShowEnglishFields(v => !v)}
                    className="min-h-[40px] px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer transition"
                  >
                    {showEnglishFields
                      ? t('ইংরেজি ফিল্ড লুকান', 'Hide English Fields')
                      : t('ইংরেজি অনুবাদ যোগ করুন (ঐচ্ছিক)', 'Add English Fields (Optional)')}
                  </button>
                </div>
              </div>

              {showEnglishFields && (
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
                  <div>
                    <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Question (English)</label>
                    <textarea
                      rows={2}
                      value={formQuestionEn}
                      onChange={e => setFormQuestionEn(e.target.value)}
                      className="w-full p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {(['A', 'B', 'C', 'D'] as const).map((lbl, idx) => (
                      <input
                        key={lbl}
                        type="text"
                        placeholder={`Option ${lbl} (En)`}
                        value={formOptionsEn[idx]}
                        onChange={e =>
                          setFormOptionsEn(prev => {
                            const next: [string, string, string, string] = [...prev] as [
                              string,
                              string,
                              string,
                              string
                            ];
                            next[idx] = e.target.value;
                            return next;
                          })
                        }
                        className="w-full min-h-[38px] p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                      />
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  {t('ব্যাখ্যা (বাংলা)', 'Explanation (Bangla)')}
                </label>
                <textarea
                  rows={2}
                  value={formExplanationBn}
                  onChange={e => setFormExplanationBn(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={isSavingForm}
                  onClick={() => setShowFormModal(false)}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-bold cursor-pointer transition"
                >
                  {t('বাতিল', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={isSavingForm}
                  className="min-h-[40px] px-5 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold cursor-pointer disabled:opacity-50 transition"
                >
                  {isSavingForm
                    ? t('সংরক্ষণ হচ্ছে...', 'Saving...')
                    : editingItem
                    ? t('পরিবর্তন সংরক্ষণ করুন', 'Save Changes')
                    : t('প্রশ্ন সংরক্ষণ করুন', 'Save Question')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 dark:bg-slate-950/80 backdrop-blur-xs"
          onClick={() => !isDeleting && setDeletingItem(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4 text-xs"
            onClick={e => e.stopPropagation()}
          >
            <h3 className="text-base font-black text-rose-800 dark:text-rose-300">
              {t('প্রশ্ন মুছে ফেলা নিশ্চিত করুন', 'Confirm Question Deletion')}
            </h3>
            <p className="text-slate-700 dark:text-slate-300 font-medium leading-relaxed">{deletingItem.questionBn}</p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeletingItem(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer transition"
              >
                {t('বাতিল', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void handleConfirmDelete()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer disabled:opacity-50 transition"
              >
                {isDeleting ? t('মুছে ফেলা হচ্ছে...', 'Deleting...') : t('হ্যাঁ, মুছে ফেলুন', 'Confirm Delete')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* General Bank CSV Import Modal */}
      <BulkImportModal
        isOpen={showGeneralCsvModal}
        onClose={() => setShowGeneralCsvModal(false)}
        onImportComplete={() => {
          void reloadAdminQuestions();
          void loadUnified(0);
        }}
      />

      {/* Previous Year (2012+) CSV Import Modal */}
      {showPyqCsvModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs overflow-y-auto"
          onClick={() => !pyqCsvImporting && setShowPyqCsvModal(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-3xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4 text-xs"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="text-base font-black text-[#102A43] dark:text-[#D4AF37]">
                  {t('বিগত বছরের প্রশ্ন CSV ইমপোর্ট (২০১২+)', 'Previous Year CSV Import (2012+)')}
                </h3>
                <p className="text-slate-500 dark:text-slate-400 tabular-nums">
                  {t(
                    `সর্বোচ্চ ${MAX_PREVIOUS_YEAR_CSV_ROWS} সারি • কলাম: year, subject, question, optionA..D, correctOption, explanation`,
                    `Up to ${MAX_PREVIOUS_YEAR_CSV_ROWS} rows • Columns: year, subject, question, optionA..D, correctOption, explanation`
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => !pyqCsvImporting && setShowPyqCsvModal(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={e => handlePyqFileChange(e.target.files?.[0])}
                className="text-xs font-semibold text-slate-700 dark:text-slate-200"
              />
              <button
                type="button"
                onClick={handleDownloadPyqTemplate}
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-[#102A43] dark:text-[#D4AF37] font-bold flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t('নমুনা CSV ডাউনলোড', 'Download Sample CSV')}</span>
              </button>
            </div>

            {pyqCsvValidation && (
              <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-700 dark:bg-slate-800/40 space-y-2 tabular-nums">
                <p className="font-bold text-[#102A43] dark:text-slate-100">
                  {pyqCsvFileName}: {t('মোট সারি', 'Total Rows')} {pyqCsvValidation.totalRows} •{' '}
                  <span className="text-emerald-700 dark:text-emerald-400">{t('বৈধ', 'Valid')}: {pyqCsvValidation.validCount}</span> •{' '}
                  <span className="text-rose-700 dark:text-rose-400">{t('ত্রুটিপূর্ণ', 'Invalid')}: {pyqCsvValidation.invalidCount}</span> •{' '}
                  <span className="text-amber-700 dark:text-amber-400">{t('ডুপ্লিকেট', 'Duplicates')}: {pyqCsvValidation.duplicateCount}</span>
                </p>
                <label className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pyqCsvSkipDups}
                    onChange={e => setPyqCsvSkipDups(e.target.checked)}
                    className="rounded accent-[#102A43]"
                  />
                  <span>{t('ডুপ্লিকেট প্রশ্ন বাদ দিন', 'Skip duplicate questions')}</span>
                </label>
              </div>
            )}

            {pyqCsvProgress && pyqCsvImporting && (
              <p className="font-bold text-sky-800 dark:text-sky-300 tabular-nums">
                {t(
                  `আপলোড হচ্ছে: ${pyqCsvProgress.sent} / ${pyqCsvProgress.total}...`,
                  `Uploading: ${pyqCsvProgress.sent} / ${pyqCsvProgress.total}...`
                )}
              </p>
            )}

            {pyqCsvError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 font-semibold">
                {pyqCsvError}
              </div>
            )}

            {pyqCsvSuccess && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200 font-semibold">
                {pyqCsvSuccess}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={pyqCsvImporting}
                onClick={() => setShowPyqCsvModal(false)}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-bold cursor-pointer transition"
              >
                {t('বন্ধ করুন', 'Close')}
              </button>
              <button
                type="button"
                disabled={pyqCsvImporting || pyqPreviewCount === 0}
                onClick={() => void handleImportPyqCsv()}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer disabled:opacity-50 tabular-nums transition"
              >
                {pyqCsvImporting
                  ? t('ইমপোর্ট হচ্ছে...', 'Importing...')
                  : t(`${pyqPreviewCount}টি প্রশ্ন ইমপোর্ট করুন`, `Import ${pyqPreviewCount} Questions`)}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
