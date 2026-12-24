import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { pyqExamSourceLabel, type PyqExamSource } from '../utils/pyqExamSource';
import { INITIAL_SUBJECTS } from '../data/mockData';
import { useApp } from '../context/AppContext';
import {
  apiAdminCreatePreviousYearModelTest,
  apiAdminDeletePreviousYearQuestion,
  apiAdminFetchPreviousYearQuestions,
  apiAdminImportPreviousYearQuestions,
  apiAdminSavePreviousYearQuestion,
  apiAdminSyncPreviousYearBank,
  type PreviousYearImportItemInput
} from '../lib/api';
import { auth, isVerifiedOwnerAccount } from '../lib/firebase';
import { executeAuthoritativeAdminApi } from '../lib/securityHelpers';
import type { Exam, PreviousYearQuestion, QuestionDifficulty } from '../types';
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

const PAGE_SIZE = 50;
const IMPORT_CHUNK_SIZE = 250;

export const PreviousYearQuestionBankAdmin: React.FC = () => {
  const { language, t, registerCreatedExam, verifiedSignInProvider } = useApp();
  const languageRef = useRef(language);
  languageRef.current = language;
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

  // Data & Stats State
  const [questions, setQuestions] = useState<PreviousYearQuestion[]>([]);
  const [totalFiltered, setTotalFiltered] = useState<number>(0);
  const [totalAll, setTotalAll] = useState<number>(0);
  const [subjectCounts, setSubjectCounts] = useState<Record<string, number>>({});
  const [filteredSubjectCounts, setFilteredSubjectCounts] = useState<Record<string, number>>({});
  const [yearCounts, setYearCounts] = useState<Record<string, number>>({});
  const [yearsAvailable, setYearsAvailable] = useState<number[]>([]);
  const [topicsAvailable, setTopicsAvailable] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [bannerError, setBannerError] = useState<string>('');
  const [bannerSuccess, setBannerSuccess] = useState<string>('');

  // Filter State
  const [filterExamSource, setFilterExamSource] = useState<PyqExamSource>('all');
  const listRequestRef = useRef(0);
  const [filterYear, setFilterYear] = useState<string>('all');
  const [filterCustomYear, setFilterCustomYear] = useState<string>('');
  const [filterSubjectId, setFilterSubjectId] = useState<string>('all');
  const [filterTopic, setFilterTopic] = useState<string>('');
  const [filterDifficulty, setFilterDifficulty] = useState<'all' | QuestionDifficulty>('all');
  const [filterSearch, setFilterSearch] = useState<string>('');
  const [offset, setOffset] = useState<number>(0);

  // Selected Question Checkboxes for Model Test Creation
  const [checkedMap, setCheckedMap] = useState<Map<string, PreviousYearQuestion>>(new Map());

  // Add / Edit Modal State
  const [showFormModal, setShowFormModal] = useState<boolean>(false);
  const [editingQuestion, setEditingQuestion] = useState<PreviousYearQuestion | null>(null);
  const [formExamYear, setFormExamYear] = useState<string>(String(new Date().getFullYear()));
  const [formSubjectId, setFormSubjectId] = useState<string>(INITIAL_SUBJECTS[0].id);
  const [formTopic, setFormTopic] = useState<string>('');
  const [formQuestionBn, setFormQuestionBn] = useState<string>('');
  const [formQuestionEn, setFormQuestionEn] = useState<string>('');
  const [formOptionsBn, setFormOptionsBn] = useState<[string, string, string, string]>(['', '', '', '']);
  const [formOptionsEn, setFormOptionsEn] = useState<[string, string, string, string]>(['', '', '', '']);
  const [formCorrectIdx, setFormCorrectIdx] = useState<number>(0);
  const [formExplanationBn, setFormExplanationBn] = useState<string>('');
  const [formExplanationEn, setFormExplanationEn] = useState<string>('');
  const [formLegalRef, setFormLegalRef] = useState<string>('');
  const [formDifficulty, setFormDifficulty] = useState<QuestionDifficulty>('medium');
  const [showEnglishFields, setShowEnglishFields] = useState<boolean>(false);
  const [formError, setFormError] = useState<string>('');
  const [isSavingQuestion, setIsSavingQuestion] = useState<boolean>(false);

  // Delete Confirmation Modal State
  const [deletingQuestion, setDeletingQuestion] = useState<PreviousYearQuestion | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // Bulk CSV Import Modal State
  const [showCsvModal, setShowCsvModal] = useState<boolean>(false);
  const [csvFileName, setCsvFileName] = useState<string>('');
  const [csvValidation, setCsvValidation] = useState<PreviousYearCsvValidationResult | null>(null);
  const [csvSkipDuplicates, setCsvSkipDuplicates] = useState<boolean>(true);
  const [csvReviewFilter, setCsvReviewFilter] = useState<'all' | 'valid' | 'invalid' | 'duplicate'>('all');
  const [csvImporting, setCsvImporting] = useState<boolean>(false);
  const [csvProgress, setCsvProgress] = useState<{ sent: number; total: number } | null>(null);
  const [csvResultMsg, setCsvResultMsg] = useState<string>('');
  const [csvErrorMsg, setCsvErrorMsg] = useState<string>('');

  // Model Test Creator Modal State
  const [showModelTestModal, setShowModelTestModal] = useState<boolean>(false);
  const [mtTitleBn, setMtTitleBn] = useState<string>('বিগত বছরের প্রশ্ন মডেল টেস্ট');
  const [mtTitleEn, setMtTitleEn] = useState<string>('Previous Year Questions Model Test');
  const [mtDuration, setMtDuration] = useState<number>(60);
  const [mtNegativeMark, setMtNegativeMark] = useState<number>(0.25);
  const [mtIsPaid, setMtIsPaid] = useState<boolean>(true);
  const [mtIsActive, setMtIsActive] = useState<boolean>(true);
  const [mtSelectionMode, setMtSelectionMode] = useState<'manual' | 'filtered' | 'random'>('filtered');
  const [mtYears, setMtYears] = useState<number[]>([]);
  const [mtExamSource, setMtExamSource] = useState<PyqExamSource>('all');
  const [mtSubjectIds, setMtSubjectIds] = useState<string[]>([]);
  const [mtTopic, setMtTopic] = useState<string>('');
  const [mtDifficulty, setMtDifficulty] = useState<'all' | QuestionDifficulty>('all');
  const [mtSearch, setMtSearch] = useState<string>('');
  const [mtRandomCount, setMtRandomCount] = useState<number>(100);
  const [mtPoolPreview, setMtPoolPreview] = useState<{
    total: number;
    subjectCounts: Record<string, number>;
    questions: PreviousYearQuestion[];
  }>({ total: 0, subjectCounts: {}, questions: [] });
  const [mtLoadingPool, setMtLoadingPool] = useState<boolean>(false);
  const [mtCreating, setMtCreating] = useState<boolean>(false);
  const [mtError, setMtError] = useState<string>('');
  const [mtCreatedExam, setMtCreatedExam] = useState<Exam | null>(null);

  const availableYears = useMemo(
    () => getAvailablePreviousExamYears(yearsAvailable),
    [yearsAvailable]
  );

  const effectiveFilterYears = useMemo(() => {
    if (filterYear === 'custom') {
      const parsed = parseValidExamYear(filterCustomYear);
      return parsed !== null ? [parsed] : undefined;
    }
    if (filterYear !== 'all') {
      const parsed = parseValidExamYear(filterYear);
      return parsed !== null ? [parsed] : undefined;
    }
    return undefined;
  }, [filterYear, filterCustomYear]);

  const loadQuestions = useCallback(
    async (customOffset?: number) => {
      const targetOffset = customOffset !== undefined ? customOffset : offset;
      const requestId = ++listRequestRef.current;
      setIsLoading(true);
      setBannerError('');
      try {
        const res = await executeAuthoritativeAdminApi({
          isVerifiedOwner: checkVerifiedOwner(),
          operation: () =>
            apiAdminFetchPreviousYearQuestions({
              years: effectiveFilterYears,
              examSource: filterExamSource,
              subjectIds: filterSubjectId !== 'all' ? [filterSubjectId] : undefined,
              topic: filterTopic.trim() || undefined,
              difficulty: filterDifficulty,
              search: filterSearch.trim() || undefined,
              limit: PAGE_SIZE,
              offset: targetOffset
            })
        });
        if (requestId !== listRequestRef.current) return;

        if (!res.success || !res.data) {
          setBannerError(
            res.error ||
              (languageRef.current === 'bn'
                ? 'বিগত বছরের প্রশ্ন লোড করা যায়নি।'
                : 'Failed to load Previous Year questions.')
          );
          return;
        }

        setQuestions(res.data.questions || []);
        setTotalFiltered(res.data.total ?? 0);
        setTotalAll(res.data.totalAll ?? 0);
        setSubjectCounts(res.data.subjectCounts || {});
        setFilteredSubjectCounts(res.data.filteredSubjectCounts || {});
        setYearCounts(res.data.yearCounts || {});
        setYearsAvailable(res.data.yearsAvailable || []);
        setTopicsAvailable(res.data.topics || []);
      } finally {
        if (requestId === listRequestRef.current) setIsLoading(false);
      }
    },
    [
      checkVerifiedOwner,
      effectiveFilterYears,
      filterExamSource,
      filterDifficulty,
      filterSearch,
      filterSubjectId,
      filterTopic,
      offset
    ]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadQuestions();
    }, 200);
    return () => clearTimeout(timer);
  }, [loadQuestions]);

  const changeExamSource = (next: PyqExamSource) => {
    if (next === filterExamSource) return;
    ++listRequestRef.current;
    setFilterExamSource(next);
    setFilterYear('all');
    setFilterCustomYear('');
    setOffset(0);
    setCheckedMap(new Map());
    setQuestions([]);
    setTotalFiltered(0);
    setSubjectCounts({});
    setFilteredSubjectCounts({});
    setYearsAvailable([]);
    setYearCounts({});
    setTopicsAvailable([]);
    setIsLoading(true);
  };

  const handleSyncCache = async () => {
    setIsSyncing(true);
    setBannerError('');
    setBannerSuccess('');
    try {
      const res = await executeAuthoritativeAdminApi({
        isVerifiedOwner: checkVerifiedOwner(),
        operation: () => apiAdminSyncPreviousYearBank()
      });
      if (!res.success || !res.data) {
        setBannerError(res.error || t('ক্যাশ সিঙ্ক ব্যর্থ হয়েছে।', 'Failed to sync cache.'));
        return;
      }
      setBannerSuccess(
        t(
          `সিঙ্ক সম্পন্ন: মোট ${res.data.totalAll}টি বিগত বছরের প্রশ্ন আপডেট হয়েছে।`,
          `Synced ${res.data.totalAll} Previous Year questions.`
        )
      );
      await loadQuestions(0);
    } finally {
      setIsSyncing(false);
    }
  };

  const openAddModal = () => {
    setEditingQuestion(null);
    const defaultYr =
      effectiveFilterYears && effectiveFilterYears.length === 1
        ? String(effectiveFilterYears[0])
        : String(Math.max(MIN_PREVIOUS_EXAM_YEAR, new Date().getFullYear()));
    setFormExamYear(defaultYr);
    setFormSubjectId(filterSubjectId !== 'all' ? filterSubjectId : INITIAL_SUBJECTS[0].id);
    setFormTopic('');
    setFormQuestionBn('');
    setFormQuestionEn('');
    setFormOptionsBn(['', '', '', '']);
    setFormOptionsEn(['', '', '', '']);
    setFormCorrectIdx(0);
    setFormExplanationBn('');
    setFormExplanationEn('');
    setFormLegalRef('');
    setFormDifficulty('medium');
    setShowEnglishFields(false);
    setFormError('');
    setShowFormModal(true);
  };

  const openEditModal = (q: PreviousYearQuestion) => {
    setEditingQuestion(q);
    setFormExamYear(String(q.examYear));
    setFormSubjectId(q.subjectId);
    setFormTopic(q.topicId || '');
    setFormQuestionBn(q.questionBn);
    setFormQuestionEn(q.questionEn || '');
    setFormOptionsBn([
      q.optionsBn[0] || '',
      q.optionsBn[1] || '',
      q.optionsBn[2] || '',
      q.optionsBn[3] || ''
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
    setFormLegalRef(q.legalReference || '');
    setFormDifficulty(q.difficulty || 'medium');
    setShowEnglishFields(
      Boolean(q.questionEn && q.questionEn !== q.questionBn) ||
        Boolean(q.explanationEn && q.explanationEn !== q.explanationBn)
    );
    setFormError('');
    setShowFormModal(true);
  };

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingQuestion) return;
    setFormError('');

    const parsedYear = parseValidExamYear(formExamYear);
    if (parsedYear === null) {
      setFormError(
        t(
          `পরীক্ষার বছর অবশ্যই ${MIN_PREVIOUS_EXAM_YEAR} বা তার পরবর্তী চার অঙ্কের সংখ্যা হতে হবে।`,
          `Examination year must be a valid 4-digit year >= ${MIN_PREVIOUS_EXAM_YEAR}.`
        )
      );
      return;
    }

    if (!INITIAL_SUBJECTS.some(s => s.id === formSubjectId)) {
      setFormError(t('অনুমোদিত ৭টি বিষয়ের একটি নির্বাচন করুন।', 'Select one of the 7 official subjects.'));
      return;
    }

    const cleanQBn = formQuestionBn.trim();
    if (cleanQBn.length < 3 || cleanQBn.length > 1000) {
      setFormError(
        t('প্রশ্নের বিবরণ ৩ থেকে ১০০০ অক্ষরের মধ্যে হতে হবে।', 'Question text must be 3–1000 characters.')
      );
      return;
    }

    const cleanOptsBn = formOptionsBn.map(o => o.trim());
    if (cleanOptsBn.some(o => !o)) {
      setFormError(t('ক, খ, গ ও ঘ — চারটি অপশনই পূরণ করুন।', 'All 4 options (A-D) are required.'));
      return;
    }

    setIsSavingQuestion(true);
    try {
      const cleanOptsEn = formOptionsEn.map((o, i) => o.trim() || cleanOptsBn[i]);
      const res = await executeAuthoritativeAdminApi({
        isVerifiedOwner: checkVerifiedOwner(),
        operation: () =>
          apiAdminSavePreviousYearQuestion({
            ...(editingQuestion ? { id: editingQuestion.id } : {}),
            examYear: parsedYear,
            subjectId: formSubjectId,
            topicId: formTopic.trim() || undefined,
            questionBn: cleanQBn,
            questionEn: formQuestionEn.trim() || cleanQBn,
            optionsBn: cleanOptsBn,
            optionsEn: cleanOptsEn,
            correctOptionIndex: formCorrectIdx,
            explanationBn: formExplanationBn.trim(),
            explanationEn: formExplanationEn.trim() || formExplanationBn.trim(),
            legalReference: formLegalRef.trim(),
            difficulty: formDifficulty,
            status: 'published'
          })
      });

      if (!res.success || !res.data?.question) {
        setFormError(res.error || t('প্রশ্ন সংরক্ষণ ব্যর্থ হয়েছে।', 'Failed to save question.'));
        return;
      }

      setShowFormModal(false);
      setBannerSuccess(
        editingQuestion
          ? t('প্রশ্নটি সফলভাবে আপডেট করা হয়েছে।', 'Previous year question updated.')
          : t('নতুন বিগত বছরের প্রশ্ন সংরক্ষিত হয়েছে।', 'New previous year question added.')
      );
      await loadQuestions();
    } finally {
      setIsSavingQuestion(false);
    }
  };

  const confirmDeleteQuestion = async () => {
    if (!deletingQuestion || isDeleting) return;
    setIsDeleting(true);
    setBannerError('');
    try {
      const targetId = deletingQuestion.id;
      const res = await executeAuthoritativeAdminApi({
        isVerifiedOwner: checkVerifiedOwner(),
        operation: () => apiAdminDeletePreviousYearQuestion(targetId)
      });
      if (!res.success) {
        setBannerError(res.error || t('প্রশ্ন মুছে ফেলা যায়নি।', 'Failed to delete question.'));
        return;
      }
      setCheckedMap(prev => {
        if (!prev.has(targetId)) return prev;
        const next = new Map(prev);
        next.delete(targetId);
        return next;
      });
      setDeletingQuestion(null);
      setBannerSuccess(
        t(
          'প্রশ্নটি ব্যাংক থেকে মুছে ফেলা হয়েছে (তৈরিকৃত মডেল টেস্টের প্রশ্ন অপরিবর্তিত রয়েছে)।',
          'Question deleted from bank (existing Model Test snapshots remain intact).'
        )
      );
      await loadQuestions();
    } finally {
      setIsDeleting(false);
    }
  };

  // CSV Handling (Up to 5,000 questions)
  const handleDownloadCsvTemplate = () => {
    const csvContent = generatePreviousYearCsvTemplate();
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'sanad_prep_previous_year_template.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleCsvFileSelected = async (file: File) => {
    setCsvFileName(file.name);
    setCsvResultMsg('');
    setCsvErrorMsg('');

    const text = await file.text();
    // Fetch existing questions for accurate duplicate detection across up to 5000 items
    let existingPool: PreviousYearQuestion[] = questions;
    if (totalAll > questions.length) {
      const fullRes = await executeAuthoritativeAdminApi({
        isVerifiedOwner: checkVerifiedOwner(),
        operation: () => apiAdminFetchPreviousYearQuestions({ limit: 5000, offset: 0 })
      });
      if (fullRes.success && fullRes.data?.questions) {
        existingPool = fullRes.data.questions;
      }
    }

    const validation = validatePreviousYearCsv(text, existingPool, INITIAL_SUBJECTS);
    setCsvValidation(validation);
    setCsvReviewFilter('all');
  };

  const handleExecuteCsvImport = async () => {
    if (!csvValidation || csvImporting) return;
    setCsvErrorMsg('');
    setCsvResultMsg('');

    if (csvValidation.exceedsRowLimit) {
      setCsvErrorMsg(
        t(
          `সর্বোচ্চ ${MAX_PREVIOUS_YEAR_CSV_ROWS}টি প্রশ্ন একবারে ইমপোর্ট করা যাবে।`,
          `CSV exceeds the ${MAX_PREVIOUS_YEAR_CSV_ROWS}-question per-batch limit.`
        )
      );
      return;
    }

    const eligibleRows = csvValidation.parsedQuestions.filter(
      row => row.isValid && (!csvSkipDuplicates || !row.isDuplicate) && row.examYear !== null
    );

    if (eligibleRows.length === 0) {
      setCsvErrorMsg(
        t('ইমপোর্ট করার মতো কোনো বৈধ প্রশ্ন পাওয়া যায়নি।', 'No valid non-duplicate rows to import.')
      );
      return;
    }

    const items: PreviousYearImportItemInput[] = eligibleRows.map(row => ({
      examYear: row.examYear!,
      subjectId: row.subjectId,
      topicId: row.topic,
      questionBn: row.question,
      questionEn: row.questionEn || row.question,
      optionsBn: [...row.options],
      optionsEn: [...row.options],
      correctOptionIndex: row.correctOptionIndex,
      explanationBn: row.explanation,
      explanationEn: row.explanation,
      legalReference: row.legalReference,
      difficulty: row.difficulty
    }));

    setCsvImporting(true);
    setCsvProgress({ sent: 0, total: items.length });

    let totalImported = 0;
    let totalDupSkipped = 0;
    let totalServerInvalid = 0;

    try {
      for (let i = 0; i < items.length; i += IMPORT_CHUNK_SIZE) {
        const chunk = items.slice(i, i + IMPORT_CHUNK_SIZE);
        const res = await executeAuthoritativeAdminApi({
          isVerifiedOwner: checkVerifiedOwner(),
          operation: () => apiAdminImportPreviousYearQuestions(chunk, csvSkipDuplicates)
        });
        if (!res.success || !res.data) {
          setCsvErrorMsg(
            res.error ||
              t(
                `ব্যাচ আপলোড ত্রুটি (${i + 1}–${i + chunk.length}): আংশিক ইমপোর্ট হয়েছে।`,
                `Chunk upload failed at rows ${i + 1}–${i + chunk.length}.`
              )
          );
          break;
        }
        totalImported += res.data.importedCount;
        totalDupSkipped += res.data.duplicateCount;
        totalServerInvalid += res.data.invalidCount;
        setCsvProgress({ sent: Math.min(items.length, i + chunk.length), total: items.length });
      }

      setCsvResultMsg(
        t(
          `ইমপোর্ট সম্পন্ন: ${totalImported}টি নতুন প্রশ্ন সংরক্ষিত হয়েছে (ডুপ্লিকেট বাদ: ${totalDupSkipped + csvValidation.duplicateCount}, ত্রুটিপূর্ণ: ${csvValidation.invalidCount + totalServerInvalid})।`,
          `Import complete: ${totalImported} imported, ${totalDupSkipped + csvValidation.duplicateCount} duplicates skipped, ${csvValidation.invalidCount + totalServerInvalid} invalid.`
        )
      );
      await loadQuestions(0);
    } finally {
      setCsvImporting(false);
    }
  };

  // Model Test Creator Pool Preview Loader
  const loadModelTestPoolPreview = useCallback(async () => {
    setMtLoadingPool(true);
    try {
      const res = await executeAuthoritativeAdminApi({
        isVerifiedOwner: checkVerifiedOwner(),
        operation: () =>
          apiAdminFetchPreviousYearQuestions({
            years: mtYears.length > 0 ? mtYears : undefined,
            examSource: mtExamSource,
            subjectIds: mtSubjectIds.length > 0 ? mtSubjectIds : undefined,
            topic: mtTopic.trim() || undefined,
            difficulty: mtDifficulty,
            search: mtSearch.trim() || undefined,
            limit: 500,
            offset: 0
          })
      });
      if (res.success && res.data) {
        setMtPoolPreview({
          total: res.data.total,
          subjectCounts: res.data.filteredSubjectCounts || res.data.subjectCounts || {},
          questions: res.data.questions || []
        });
      }
    } finally {
      setMtLoadingPool(false);
    }
  }, [checkVerifiedOwner, mtDifficulty, mtExamSource, mtSearch, mtSubjectIds, mtTopic, mtYears]);

  useEffect(() => {
    if (!showModelTestModal) return;
    const timer = setTimeout(() => {
      void loadModelTestPoolPreview();
    }, 200);
    return () => clearTimeout(timer);
  }, [loadModelTestPoolPreview, showModelTestModal]);

  const openModelTestCreator = () => {
    setMtError('');
    setMtCreatedExam(null);
    if (checkedMap.size > 0) {
      setMtSelectionMode('manual');
    } else {
      setMtSelectionMode('filtered');
    }
    setMtYears(effectiveFilterYears ? [...effectiveFilterYears] : []);
    setMtExamSource(filterExamSource);
    setMtSubjectIds(filterSubjectId !== 'all' ? [filterSubjectId] : []);
    setMtTopic(filterTopic);
    setMtDifficulty(filterDifficulty);
    setMtSearch(filterSearch);
    setShowModelTestModal(true);
  };

  // Live selected count & 7-subject distribution before creation
  const modelTestPreviewBreakdown = useMemo(() => {
    const breakdown: Record<string, number> = {};
    for (const s of INITIAL_SUBJECTS) breakdown[s.id] = 0;

    if (mtSelectionMode === 'manual') {
      const selectedList = Array.from(checkedMap.values());
      for (const q of selectedList) {
        if (q.subjectId in breakdown) breakdown[q.subjectId] += 1;
      }
      return {
        selectedCount: selectedList.length,
        breakdown,
        isEstimate: false
      };
    }

    if (mtSelectionMode === 'filtered') {
      let sum = 0;
      for (const s of INITIAL_SUBJECTS) {
        if (mtSubjectIds.length > 0 && !mtSubjectIds.includes(s.id)) {
          breakdown[s.id] = 0;
        } else {
          const cnt = mtPoolPreview.subjectCounts[s.id] || 0;
          breakdown[s.id] = cnt;
          sum += cnt;
        }
      }
      return {
        selectedCount: Math.min(sum, mtPoolPreview.total),
        breakdown,
        isEstimate: false
      };
    }

    // Random mode
    const bounded = Math.min(Math.max(1, mtRandomCount || 0), mtPoolPreview.total);
    return {
      selectedCount: mtPoolPreview.total > 0 ? bounded : 0,
      breakdown: mtPoolPreview.subjectCounts,
      isEstimate: true
    };
  }, [checkedMap, mtPoolPreview, mtRandomCount, mtSelectionMode, mtSubjectIds]);

  const handleCreateModelTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mtCreating) return;
    setMtError('');
    setMtCreatedExam(null);

    if (!mtTitleBn.trim() && !mtTitleEn.trim()) {
      setMtError(t('মডেল টেস্টের শিরোনাম দিন।', 'Model test title is required.'));
      return;
    }

    if (mtSelectionMode === 'manual' && checkedMap.size === 0) {
      setMtError(t('অন্তত ১টি প্রশ্ন নির্বাচন করুন।', 'Select at least 1 question for manual mode.'));
      return;
    }

    if (mtSelectionMode !== 'manual' && mtPoolPreview.total === 0) {
      setMtError(t('নির্বাচিত ফিল্টারে কোনো প্রশ্ন পাওয়া যায়নি।', 'No questions match the selected filters.'));
      return;
    }

    setMtCreating(true);
    try {
      const res = await executeAuthoritativeAdminApi({
        isVerifiedOwner: checkVerifiedOwner(),
        operation: () =>
          apiAdminCreatePreviousYearModelTest({
            titleBn: mtTitleBn.trim() || mtTitleEn.trim(),
            titleEn: mtTitleEn.trim() || mtTitleBn.trim(),
            examType: 'full_mock',
            durationMinutes: Number(mtDuration) || 60,
            negativeMarkRatio: Number(mtNegativeMark) || 0,
            positiveMarkRatio: 1.0,
            passThresholdPercentage: 50,
            isPaid: mtIsPaid,
            isActive: mtIsActive,
            selectionMode: mtSelectionMode,
            examSource: mtExamSource,
            ...(mtSelectionMode === 'manual'
              ? { questionIds: Array.from(checkedMap.keys()) }
              : {
                  years: mtYears.length > 0 ? mtYears : undefined,
                  subjectIds: mtSubjectIds.length > 0 ? mtSubjectIds : undefined,
                  topic: mtTopic.trim() || undefined,
                  difficulty: mtDifficulty !== 'all' ? mtDifficulty : undefined,
                  search: mtSearch.trim() || undefined,
                  ...(mtSelectionMode === 'random' ? { randomCount: Number(mtRandomCount) } : {})
                })
          })
      });

      if (!res.success || !res.data?.exam) {
        setMtError(res.error || t('মডেল টেস্ট তৈরি করা যায়নি।', 'Failed to create Model Test.'));
        return;
      }

      registerCreatedExam(res.data.exam);
      setMtCreatedExam(res.data.exam);
      setBannerSuccess(
        t(
          `মডেল টেস্ট "${res.data.exam.titleBn}" সফলভাবে তৈরি হয়েছে (${res.data.selectedCount}টি ইমিউটেবল প্রশ্ন স্ন্যাপশটসহ)।`,
          `Created Model Test "${res.data.exam.titleEn}" with ${res.data.selectedCount} immutable question snapshots.`
        )
      );
    } finally {
      setMtCreating(false);
    }
  };

  const toggleCheckQuestion = (q: PreviousYearQuestion) => {
    setCheckedMap(prev => {
      const next = new Map(prev);
      if (next.has(q.id)) next.delete(q.id);
      else next.set(q.id, q);
      return next;
    });
  };

  const handleTogglePageSelection = () => {
    const allPageSelected = questions.length > 0 && questions.every(q => checkedMap.has(q.id));
    setCheckedMap(prev => {
      const next = new Map(prev);
      if (allPageSelected) {
        questions.forEach(q => next.delete(q.id));
      } else {
        questions.forEach(q => next.set(q.id, q));
      }
      return next;
    });
  };

  const currentPage = Math.floor(offset / PAGE_SIZE) + 1;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / PAGE_SIZE));

  return (
    <div className="space-y-6">
      {/* Section Header */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#102A43] text-[#D4AF37] border border-[#D4AF37]/30 text-[11px] font-bold uppercase tracking-wider">
            <History className="w-3.5 h-3.5" />
            <span>{t('বিগত বছরের প্রশ্ন সম্ভার (২০০৭–চলমান)', 'Previous Year Bank (2007 Onward)')}</span>
          </span>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-slate-100 mt-2">
            {t('বিগত বছরের প্রশ্ন ও মডেল টেস্ট নির্মাতা', 'Previous Year Question Bank & Snapshot Test Builder')}
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            {t(
              '২০০৭ সাল থেকে ২০২৬ ও ভবিষ্যৎ বছরের প্রশ্ন ৭টি মূল বিষয়ের অধীনে সংরক্ষণ করুন এবং অপরিবর্তনীয় মডেল টেস্ট তৈরি করুন।',
              'Manage 2007+ exam questions strictly categorized under the 7 official subjects and build immutable snapshot Model Tests.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleSyncCache()}
            disabled={isSyncing}
            className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{t('সিঙ্ক (D1)', 'Sync Cache')}</span>
          </button>

          <button
            type="button"
            onClick={openModelTestCreator}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-[#102A43] dark:text-amber-200 border border-amber-300 dark:border-amber-800/60 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer tabular-nums"
          >
            <Sparkles className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            <span>
              {checkedMap.size > 0
                ? t(`নির্বাচিত ${checkedMap.size}টি দিয়ে মডেল টেস্ট`, `Create Test (${checkedMap.size} Selected)`)
                : t('মডেল টেস্ট তৈরি করুন', 'Create Model Test')}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setCsvErrorMsg('');
              setCsvResultMsg('');
              setShowCsvModal(true);
            }}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-xs"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>{t('CSV ইমপোর্ট (৫০০০ পর্যন্ত)', 'Bulk CSV Import')}</span>
          </button>

          <button
            type="button"
            onClick={openAddModal}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-xs"
          >
            <Plus className="w-4 h-4" />
            <span>{t('নতুন প্রশ্ন যোগ', 'Add Question')}</span>
          </button>
        </div>
      </div>

      {bannerError && (
        <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 text-xs sm:text-sm font-semibold flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>{bannerError}</span>
          </span>
          <button
            type="button"
            onClick={() => setBannerError('')}
            className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-rose-700 dark:text-rose-300 hover:text-rose-900 dark:hover:text-rose-100 hover:bg-rose-100 dark:hover:bg-rose-900/50 font-bold cursor-pointer transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {bannerSuccess && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200 text-xs sm:text-sm font-semibold flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{bannerSuccess}</span>
          </span>
          <button
            type="button"
            onClick={() => setBannerSuccess('')}
            className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-emerald-700 dark:text-emerald-300 hover:text-emerald-900 dark:hover:text-emerald-100 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 font-bold cursor-pointer transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
        <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
          {t('পরীক্ষার ধরন', 'Examination source')}
        </label>
        <div className="grid grid-cols-3 gap-2">
          {([
            { id: 'bar_council', bn: 'বার কাউন্সিল', en: 'Bar Council' },
            { id: 'bjs', bn: 'BJS', en: 'BJS' },
            { id: 'all', bn: 'সব প্রশ্ন', en: 'All Questions' }
          ] as const).map(source => (
            <button
              key={source.id}
              type="button"
              aria-pressed={filterExamSource === source.id}
              onClick={() => changeExamSource(source.id)}
              className={`min-h-[40px] rounded-xl border px-2 py-2 text-xs font-bold cursor-pointer ${filterExamSource === source.id
                ? 'bg-[#102A43] border-[#102A43] text-[#D4AF37] dark:border-[#D4AF37]'
                : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'}`}
            >
              {language === 'bn' ? source.bn : source.en}
            </button>
          ))}
        </div>
      </div>

      {/* 7 Official Subject Breakdown Strip (Interactive Quick Filter) */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#102A43] dark:text-[#D4AF37]" />
            <span>{t('৭টি অনুমোদিত বিষয়ভিত্তিক প্রশ্ন সংখ্যা', 'Question Counts Across All 7 Official Subjects')}</span>
          </h3>
          <div className="flex items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-bold tabular-nums">
              {t(`সমগ্র প্রশ্নব্যাংক: ${totalAll}`, `Entire Question Bank: ${totalAll}`)}
            </span>
            {filterSubjectId !== 'all' && (
              <button
                type="button"
                onClick={() => {
                  setFilterSubjectId('all');
                  setOffset(0);
                }}
                className="min-h-[32px] px-2 text-xs font-bold text-[#102A43] dark:text-[#D4AF37] underline cursor-pointer"
              >
                {t('সব বিষয় দেখান', 'Show All Subjects')}
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
          {INITIAL_SUBJECTS.map(sub => {
            const isSelected = filterSubjectId === sub.id;
            const overallCount = subjectCounts[sub.id] ?? 0;
            const yearMatchedCount = filteredSubjectCounts[sub.id] ?? overallCount;
            const hasActiveNonSubjectFilter =
              Boolean(effectiveFilterYears) ||
              Boolean(filterTopic.trim()) ||
              filterDifficulty !== 'all' ||
              Boolean(filterSearch.trim());

            return (
              <button
                key={sub.id}
                type="button"
                onClick={() => {
                  setFilterSubjectId(prev => (prev === sub.id ? 'all' : sub.id));
                  setOffset(0);
                }}
                className={`min-h-[44px] p-3 rounded-2xl border text-left transition cursor-pointer ${
                  isSelected
                    ? 'bg-[#102A43] text-white border-[#102A43] dark:border-[#D4AF37] shadow-sm'
                    : 'bg-slate-50/70 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className={`text-[11px] font-black uppercase tracking-wide ${
                      isSelected ? 'text-[#D4AF37]' : 'text-[#102A43] dark:text-[#D4AF37]'
                    }`}
                  >
                    {sub.code}
                  </span>
                  <span
                    className={`text-sm font-black tabular-nums ${
                      isSelected ? 'text-white' : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {hasActiveNonSubjectFilter ? yearMatchedCount : overallCount}
                  </span>
                </div>
                <p
                  className={`text-[11px] mt-1 line-clamp-1 font-medium ${
                    isSelected ? 'text-slate-200' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {language === 'bn' ? sub.nameBn : sub.nameEn}
                </p>
                {hasActiveNonSubjectFilter && (
                  <p
                    className={`text-[10px] mt-0.5 tabular-nums ${
                      isSelected ? 'text-slate-300' : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {t(`মোট: ${overallCount}`, `All yrs: ${overallCount}`)}
                  </p>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Filters & Search Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-4 shadow-xs space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          {/* Year Filter */}
          <div>
            <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
              {t('পরীক্ষার বছর (২০০৭+)', 'Exam Year (2007+)')}
            </label>
            <select
              value={filterYear}
              onChange={e => {
                setFilterYear(e.target.value);
                setOffset(0);
              }}
              className="w-full min-h-[38px] py-2 px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
            >
              <option value="all">{t('সকল বছর (২০০৭+)', 'All Years (2007+)')}</option>
              {(filterExamSource === 'all' ? availableYears : yearsAvailable).map(yr => (
                <option key={yr} value={String(yr)}>
                  {yr} {yearCounts[String(yr)] ? `(${yearCounts[String(yr)]})` : ''}
                </option>
              ))}
              <option value="custom">{t('কাস্টম বছর লিখুন...', 'Enter Custom Year...')}</option>
            </select>
            {filterYear === 'custom' && (
              <input
                type="number"
                min={MIN_PREVIOUS_EXAM_YEAR}
                max={MAX_PREVIOUS_EXAM_YEAR}
                placeholder="e.g. 2029"
                value={filterCustomYear}
                onChange={e => {
                  setFilterCustomYear(e.target.value);
                  setOffset(0);
                }}
                className="w-full min-h-[36px] mt-1.5 py-1.5 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
              />
            )}
          </div>

          {/* Subject Filter */}
          <div>
            <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
              {t('বিষয় (৭টি মূল আইন)', 'Subject (7 Official)')}
            </label>
            <select
              value={filterSubjectId}
              onChange={e => {
                setFilterSubjectId(e.target.value);
                setOffset(0);
              }}
              className="w-full min-h-[38px] py-2 px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
            >
              <option value="all">{t('সকল বিষয় (৭টি)', 'All 7 Subjects')}</option>
              {INITIAL_SUBJECTS.map(s => (
                <option key={s.id} value={s.id}>
                  {s.code} — {language === 'bn' ? s.nameBn : s.nameEn}
                </option>
              ))}
            </select>
          </div>

          {/* Topic Filter */}
          <div>
            <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
              {t('টপিক / ধারা (ঐচ্ছিক)', 'Topic / Section')}
            </label>
            <input
              type="text"
              list="pyq-topic-options"
              placeholder={t('টপিক লিখুন বা বাছাই করুন', 'Filter by topic...')}
              value={filterTopic}
              onChange={e => {
                setFilterTopic(e.target.value);
                setOffset(0);
              }}
              className="w-full min-h-[38px] py-2 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
            />
            <datalist id="pyq-topic-options">
              {topicsAvailable.map(tp => (
                <option key={tp} value={tp} />
              ))}
            </datalist>
          </div>

          {/* Difficulty Filter */}
          <div>
            <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
              {t('কঠিনতার স্তর', 'Difficulty')}
            </label>
            <select
              value={filterDifficulty}
              onChange={e => {
                setFilterDifficulty(e.target.value as 'all' | QuestionDifficulty);
                setOffset(0);
              }}
              className="w-full min-h-[38px] py-2 px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
            >
              <option value="all">{t('সকল স্তর', 'All Difficulties')}</option>
              <option value="easy">{t('সহজ (Easy)', 'Easy')}</option>
              <option value="medium">{t('মাঝারি (Medium)', 'Medium')}</option>
              <option value="hard">{t('কঠিন (Hard)', 'Hard')}</option>
            </select>
          </div>

          {/* Search */}
          <div className="lg:col-span-2">
            <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
              {t('প্রশ্ন / সূত্র সার্চ করুন', 'Search Text / Source')}
            </label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder={t('প্রশ্ন, ধারা বা সূত্র খুঁজুন...', 'Search question or reference...')}
                  value={filterSearch}
                  onChange={e => {
                    setFilterSearch(e.target.value);
                    setOffset(0);
                  }}
                  className="w-full min-h-[38px] pl-9 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  changeExamSource('all');
                  setFilterYear('all');
                  setFilterCustomYear('');
                  setFilterSubjectId('all');
                  setFilterTopic('');
                  setFilterDifficulty('all');
                  setFilterSearch('');
                  setOffset(0);
                }}
                className="min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer shrink-0 transition"
              >
                {t('রিসেট', 'Reset')}
              </button>
            </div>
          </div>
        </div>

        {/* Status & Pagination Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleTogglePageSelection}
              disabled={questions.length === 0}
              className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-bold cursor-pointer disabled:opacity-40 transition"
            >
              {questions.length > 0 && questions.every(q => checkedMap.has(q.id))
                ? t('এই পৃষ্ঠা আনসিলেক্ট', 'Unselect Page')
                : t('এই পৃষ্ঠা সব নির্বাচন', 'Select Page')}
            </button>
            {checkedMap.size > 0 && (
              <span className="font-bold text-[#102A43] dark:text-[#D4AF37] flex items-center gap-2 tabular-nums">
                <span>{t(`${checkedMap.size}টি প্রশ্ন নির্বাচিত`, `${checkedMap.size} selected`)}</span>
                <button
                  type="button"
                  onClick={() => setCheckedMap(new Map())}
                  className="text-rose-600 dark:text-rose-400 underline cursor-pointer font-semibold"
                >
                  {t('মুছুন', 'Clear')}
                </button>
              </span>
            )}
            <span className="text-slate-600 dark:text-slate-300 font-medium tabular-nums">
              {t(
                `মিল পাওয়া গেছে: ${totalFiltered}টি প্রশ্ন • পৃষ্ঠা ${currentPage}/${totalPages}`,
                `Showing ${questions.length} of ${totalFiltered} matching questions • Page ${currentPage}/${totalPages}`
              )}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={isLoading || offset <= 0}
              onClick={() => setOffset(prev => Math.max(0, prev - PAGE_SIZE))}
              className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1 disabled:opacity-40 cursor-pointer transition"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>{t('পূর্ববর্তী', 'Prev')}</span>
            </button>
            <button
              type="button"
              disabled={isLoading || offset + questions.length >= totalFiltered}
              onClick={() => setOffset(prev => prev + PAGE_SIZE)}
              className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1 disabled:opacity-40 cursor-pointer transition"
            >
              <span>{t('পরবর্তী', 'Next')}</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Question List */}
      <div className="space-y-3">
        {isLoading && questions.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-10 text-center text-slate-500 dark:text-slate-400 text-sm">
            {t('প্রশ্ন লোড হচ্ছে...', 'Loading Previous Year questions...')}
          </div>
        ) : questions.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-10 text-center space-y-3">
            <BookOpen className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
            <h4 className="font-bold text-slate-800 dark:text-slate-100 text-base">
              {t('কোনো প্রশ্ন পাওয়া যায়নি', 'No Previous Year Questions Found')}
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {t(
                'নতুন প্রশ্ন যোগ করুন অথবা CSV ফাইলের মাধ্যমে ২০০৭ সাল থেকে বার কাউন্সিল ও BJS প্রশ্ন ইমপোর্ট করুন।',
                'Add a question manually or bulk import via CSV for years 2007 onward.'
              )}
            </p>
          </div>
        ) : (
          questions.map((q, index) => {
            const sub = INITIAL_SUBJECTS.find(s => s.id === q.subjectId);
            const isChecked = checkedMap.has(q.id);
            const optionLetters = ['A', 'B', 'C', 'D'];

            return (
              <div
                key={q.id}
                className={`bg-white dark:bg-slate-900 rounded-2xl border p-4 sm:p-5 transition ${
                  isChecked
                    ? 'border-[#102A43] dark:border-[#D4AF37] ring-1 ring-[#102A43]/20 dark:ring-[#D4AF37]/30'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="flex items-start gap-3 flex-1">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleCheckQuestion(q)}
                      className="mt-1 h-4 w-4 rounded border-slate-300 dark:border-slate-600 accent-[#102A43] dark:accent-[#D4AF37] cursor-pointer shrink-0"
                    />
                    <div className="space-y-2 flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="font-mono text-slate-400 dark:text-slate-500 font-bold tabular-nums">
                          #{offset + index + 1}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-[#102A43] text-[#D4AF37] border border-[#D4AF37]/30 font-black tabular-nums">
                          {pyqExamSourceLabel(q.legalReference, q.examYear, t('পরীক্ষার সাল', 'Exam Year'))}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/50 text-blue-900 dark:text-blue-300 border border-blue-200 dark:border-blue-800/60 font-bold">
                          {sub ? `${sub.code} (${language === 'bn' ? sub.nameBn : sub.nameEn})` : q.subjectId}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold uppercase">
                          {q.difficulty}
                        </span>
                        {q.topicId && (
                          <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60 font-semibold">
                            {q.topicId}
                          </span>
                        )}
                      </div>

                      <h4 className="font-bold text-slate-900 dark:text-slate-100 text-sm sm:text-base leading-snug">
                        {q.questionBn}
                      </h4>
                      {q.questionEn && q.questionEn !== q.questionBn && (
                        <p className="text-xs text-slate-500 dark:text-slate-400">{q.questionEn}</p>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                        {q.optionsBn.map((opt, idx) => {
                          const isCorrect = idx === q.correctOptionIndex;
                          return (
                            <div
                              key={idx}
                              className={`px-3 py-1.5 rounded-xl border text-xs flex items-center gap-2 ${
                                isCorrect
                                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200 font-bold'
                                  : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              <span
                                className={`w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-black shrink-0 ${
                                  isCorrect
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {optionLetters[idx]}
                              </span>
                              <span className="truncate">{opt}</span>
                            </div>
                          );
                        })}
                      </div>

                      {(q.explanationBn || q.legalReference) && (
                        <div className="pt-1 text-xs text-slate-600 dark:text-slate-300 space-y-0.5">
                          {q.explanationBn && (
                            <p>
                              <strong className="text-slate-700 dark:text-slate-200">{t('ব্যাখ্যা:', 'Explanation:')}</strong>{' '}
                              {q.explanationBn}
                            </p>
                          )}
                          {q.legalReference && (
                            <p className="text-slate-500 dark:text-slate-400">
                              <strong>{t('সূত্র / রেফারেন্স:', 'Source / Reference:')}</strong>{' '}
                              {q.legalReference}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-start">
                    <button
                      type="button"
                      onClick={() => openEditModal(q)}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center gap-1 cursor-pointer transition"
                    >
                      <Edit className="w-3.5 h-3.5" />
                      <span>{t('এডিট', 'Edit')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingQuestion(q)}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50/50 dark:bg-rose-950/30 hover:bg-rose-50 dark:hover:bg-rose-900/40 text-rose-700 dark:text-rose-400 font-bold text-xs flex items-center gap-1 cursor-pointer transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t('মুছুন', 'Delete')}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* ADD / EDIT QUESTION MODAL */}
      {showFormModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto">
            <div className="sticky top-0 bg-white dark:bg-slate-900 z-10 px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-black text-slate-900 dark:text-slate-100 text-lg">
                  {editingQuestion
                    ? t('বিগত বছরের প্রশ্ন সম্পাদনা', 'Edit Previous Year Question')
                    : t('নতুন বিগত বছরের প্রশ্ন যোগ করুন', 'Add Previous Year Question')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t('২০০৭ সাল বা তার পরবর্তী যেকোনো বছর এবং অনুমোদিত ৭টি বিষয়ের একটি নির্বাচন করুন।', 'Mandatory: Examination year (>= 2007) and one of the 7 official subjects.')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-pointer transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveQuestion} className="p-6 space-y-4 text-xs sm:text-sm">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 text-xs font-semibold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('পরীক্ষার বছর (২০০৭ থেকে চলমান) *', 'Examination Year (2007+) *')}
                  </label>
                  <div className="flex gap-2">
                    <select
                      value={availableYears.includes(Number(formExamYear)) ? formExamYear : 'custom'}
                      onChange={e => {
                        if (e.target.value !== 'custom') setFormExamYear(e.target.value);
                      }}
                      className="min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs font-bold tabular-nums flex-1 focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                    >
                      {availableYears.map(y => (
                        <option key={y} value={String(y)}>
                          {y}
                        </option>
                      ))}
                      <option value="custom">{t('অন্য বছর (২০০৭+)', 'Custom Year (2007+)')}</option>
                    </select>
                    <input
                      type="number"
                      min={MIN_PREVIOUS_EXAM_YEAR}
                      max={MAX_PREVIOUS_EXAM_YEAR}
                      required
                      value={formExamYear}
                      onChange={e => setFormExamYear(e.target.value)}
                      className="w-24 min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs font-mono font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                    />
                  </div>
                </div>

                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('বিষয় (অনুমোদিত ৭টি) *', 'Subject (7 Official Subjects) *')}
                  </label>
                  <select
                    required
                    value={formSubjectId}
                    onChange={e => setFormSubjectId(e.target.value)}
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  >
                    {INITIAL_SUBJECTS.map(s => (
                      <option key={s.id} value={s.id}>
                        {s.code} — {language === 'bn' ? s.nameBn : s.nameEn}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('টপিক / ধারা (ঐচ্ছিক)', 'Topic (Optional)')}
                  </label>
                  <input
                    type="text"
                    value={formTopic}
                    onChange={e => setFormTopic(e.target.value)}
                    placeholder="e.g. Section 144 CrPC"
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('সূত্র / রেফারেন্স (ঐচ্ছিক)', 'Source / Reference')}
                  </label>
                  <input
                    type="text"
                    value={formLegalRef}
                    onChange={e => setFormLegalRef(e.target.value)}
                    placeholder="e.g. BJS Exam 2024 / Bar Council Exam 2017"
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('কঠিনতার স্তর', 'Difficulty')}
                  </label>
                  <select
                    value={formDifficulty}
                    onChange={e => setFormDifficulty(e.target.value as QuestionDifficulty)}
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  >
                    <option value="easy">Easy</option>
                    <option value="medium">Medium</option>
                    <option value="hard">Hard</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-bold text-slate-700 dark:text-slate-300">
                    {t('প্রশ্নের বিবরণ *', 'Question Text *')}
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowEnglishFields(prev => !prev)}
                    className="text-[11px] font-bold text-[#102A43] dark:text-[#D4AF37] underline cursor-pointer"
                  >
                    {showEnglishFields
                      ? t('ইংরেজি ক্ষেত্র লুকান', 'Hide Optional English Fields')
                      : t('ইংরেজি অনুবাদ যোগ করুন (ঐচ্ছিক)', 'Add Optional English Fields')}
                  </button>
                </div>
                <textarea
                  rows={2}
                  required
                  value={formQuestionBn}
                  onChange={e => setFormQuestionBn(e.target.value)}
                  placeholder={t('প্রশ্নটি লিখুন...', 'Enter MCQ question stem...')}
                  className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                />
                {showEnglishFields && (
                  <textarea
                    rows={2}
                    value={formQuestionEn}
                    onChange={e => setFormQuestionEn(e.target.value)}
                    placeholder="Optional English question text..."
                    className="w-full mt-2 p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                )}
              </div>

              <div className="space-y-2">
                <label className="font-bold text-slate-700 dark:text-slate-300 block">
                  {t('৪টি অপশন ও সঠিক উত্তর নির্বাচন করুন *', '4 Options & Select Correct Answer *')}
                </label>
                {(['A', 'B', 'C', 'D'] as const).map((letter, idx) => (
                  <div key={letter} className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setFormCorrectIdx(idx)}
                      className={`w-10 h-10 rounded-xl font-black text-xs flex items-center justify-center border shrink-0 cursor-pointer transition ${
                        formCorrectIdx === idx
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                      title={t('সঠিক উত্তর হিসেবে নির্বাচন করুন', 'Mark as correct answer')}
                    >
                      {letter}
                    </button>
                    <input
                      type="text"
                      required
                      value={formOptionsBn[idx]}
                      onChange={e => {
                        const next = [...formOptionsBn] as [string, string, string, string];
                        next[idx] = e.target.value;
                        setFormOptionsBn(next);
                      }}
                      placeholder={`${t('অপশন', 'Option')} ${letter}`}
                      className="flex-1 min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                    />
                    {showEnglishFields && (
                      <input
                        type="text"
                        value={formOptionsEn[idx]}
                        onChange={e => {
                          const next = [...formOptionsEn] as [string, string, string, string];
                          next[idx] = e.target.value;
                          setFormOptionsEn(next);
                        }}
                        placeholder={`Option ${letter} (En)`}
                        className="flex-1 min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                      />
                    )}
                  </div>
                ))}
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  {t('ব্যাখ্যা (ঐচ্ছিক)', 'Explanation (Optional)')}
                </label>
                <textarea
                  rows={2}
                  value={formExplanationBn}
                  onChange={e => setFormExplanationBn(e.target.value)}
                  placeholder={t('সঠিক উত্তরের সংক্ষিপ্ত ব্যাখ্যা...', 'Short legal explanation...')}
                  className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                />
                {showEnglishFields && (
                  <textarea
                    rows={2}
                    value={formExplanationEn}
                    onChange={e => setFormExplanationEn(e.target.value)}
                    placeholder="Optional English explanation..."
                    className="w-full mt-2 p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowFormModal(false)}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs cursor-pointer transition"
                >
                  {t('বাতিল', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={isSavingQuestion}
                  className="min-h-[40px] px-5 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs cursor-pointer disabled:opacity-50 transition"
                >
                  {isSavingQuestion
                    ? t('সংরক্ষণ হচ্ছে...', 'Saving...')
                    : editingQuestion
                    ? t('আপডেট সংরক্ষণ', 'Save Changes')
                    : t('প্রশ্ন সংরক্ষণ করুন', 'Save Question')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DELETE CONFIRMATION MODAL */}
      {deletingQuestion && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800/60 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h4 className="font-black text-slate-900 dark:text-slate-100 text-base">
                  {t('প্রশ্নটি মুছে ফেলবেন?', 'Delete Previous Year Question?')}
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                  {t(
                    'এই প্রশ্নটি বিগত বছরের ব্যাংক থেকে মুছে ফেলা হবে। পূর্বে তৈরি করা কোনো মডেল টেস্টের প্রশ্ন বা উত্তর পরিবর্তিত হবে না।',
                    'This removes the record from Previous Year Question Bank. Any already-created Model Tests remain completely unchanged.'
                  )}
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-200 font-medium line-clamp-3 tabular-nums">
              [{deletingQuestion.examYear}] {deletingQuestion.questionBn}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeletingQuestion(null)}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer transition"
              >
                {t('বাতিল', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void confirmDeleteQuestion()}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50 transition"
              >
                {isDeleting ? t('মুছে ফেলা হচ্ছে...', 'Deleting...') : t('হ্যাঁ, মুছে ফেলুন', 'Confirm Delete')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* BULK CSV IMPORT MODAL (Up to 5,000 Questions) */}
      {showCsvModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-4xl max-h-[92vh] overflow-y-auto">
            <div className="sticky top-0 bg-white dark:bg-slate-900 z-10 px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-black text-slate-900 dark:text-slate-100 text-lg">
                  {t('বাল্ক CSV ইমপোর্ট (সর্বোচ্চ ৫,০০০ প্রশ্ন)', 'Bulk CSV Import (Up to 5,000 Questions)')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t(
                    'সমর্থিত কলাম: year (২০০৭+), subject, topic, question, optionA..D, correctAnswer, explanation, source, difficulty',
                    'Supported columns: year (>=2007), subject (7 official), topic, question, optionA..D, correctAnswer, explanation, source, difficulty'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCsvModal(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-pointer transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                <div className="space-y-1">
                  <p className="font-bold text-slate-800 dark:text-slate-100">
                    {t('ধাপ ১: নমুনা CSV টেমপ্লেট দেখুন বা ফাইল আপলোড করুন', 'Step 1: Download template or choose a CSV file')}
                  </p>
                  <p className="text-slate-500 dark:text-slate-400">
                    {t(
                      'সকল প্রশ্ন ২০০৭ বা পরবর্তী বছরের এবং অনুমোদিত ৭টি বিষয়ের (CPC, SRA, CrPC, PC, EA, LA, BCO) হতে হবে।',
                      'Every row requires a valid year (>= 2007) and one of the 7 official subjects.'
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadCsvTemplate}
                    className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <Download className="w-4 h-4" />
                    <span>{t('নমুনা CSV', 'Sample CSV')}</span>
                  </button>
                  <label className="min-h-[38px] px-4 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold flex items-center gap-1.5 cursor-pointer transition">
                    <Upload className="w-4 h-4" />
                    <span>{csvFileName || t('CSV ফাইল বাছাই করুন', 'Choose CSV File')}</span>
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      className="hidden"
                      onChange={e => {
                        const file = e.target.files?.[0];
                        if (file) void handleCsvFileSelected(file);
                      }}
                    />
                  </label>
                </div>
              </div>

              {csvErrorMsg && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 font-semibold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{csvErrorMsg}</span>
                </div>
              )}

              {csvResultMsg && (
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200 font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{csvResultMsg}</span>
                </div>
              )}

              {csvValidation && (
                <div className="space-y-4">
                  {/* Validation Summary */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                      <span className="text-slate-500 dark:text-slate-400 block">{t('মোট সারি', 'Total Rows')}</span>
                      <strong className="text-lg font-black text-slate-900 dark:text-slate-100 tabular-nums">
                        {csvValidation.totalRows}
                      </strong>
                    </div>
                    <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60">
                      <span className="text-emerald-700 dark:text-emerald-400 block">{t('বৈধ প্রশ্ন', 'Valid Rows')}</span>
                      <strong className="text-lg font-black text-emerald-900 dark:text-emerald-200 tabular-nums">
                        {csvValidation.validCount}
                      </strong>
                    </div>
                    <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60">
                      <span className="text-amber-700 dark:text-amber-400 block">{t('ডুপ্লিকেট', 'Duplicates')}</span>
                      <strong className="text-lg font-black text-amber-900 dark:text-amber-200 tabular-nums">
                        {csvValidation.duplicateCount}
                      </strong>
                    </div>
                    <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60">
                      <span className="text-rose-700 dark:text-rose-400 block">{t('ত্রুটিপূর্ণ', 'Invalid Rows')}</span>
                      <strong className="text-lg font-black text-rose-900 dark:text-rose-200 tabular-nums">
                        {csvValidation.invalidCount}
                      </strong>
                    </div>
                  </div>

                  {/* Subject & Year Breakdown Preview */}
                  <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
                    <p className="font-bold text-slate-700 dark:text-slate-200">
                      {t('ইমপোর্ট-যোগ্য প্রশ্নের বিষয়ভিত্তিক হিসাব:', 'Valid Non-Duplicate Subject Distribution:')}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {INITIAL_SUBJECTS.map(s => (
                        <span
                          key={s.id}
                          className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold text-slate-700 dark:text-slate-200 tabular-nums"
                        >
                          {s.code}: {csvValidation.subjectBreakdown[s.id] || 0}
                        </span>
                      ))}
                    </div>
                    {Object.keys(csvValidation.yearBreakdown).length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {Object.entries(csvValidation.yearBreakdown)
                          .sort(([a], [b]) => Number(a) - Number(b))
                          .map(([yr, cnt]) => (
                            <span
                              key={yr}
                              className="px-2 py-0.5 rounded-md bg-[#102A43] text-[#D4AF37] border border-[#D4AF37]/30 font-bold tabular-nums"
                            >
                              {yr}: {cnt}
                            </span>
                          ))}
                      </div>
                    )}
                  </div>

                  {/* Filter Review Rows */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {(['all', 'valid', 'invalid', 'duplicate'] as const).map(tab => (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => setCsvReviewFilter(tab)}
                          className={`min-h-[36px] px-3 py-1.5 rounded-xl font-bold cursor-pointer transition ${
                            csvReviewFilter === tab
                              ? 'bg-[#102A43] text-white border border-[#102A43] dark:border-[#D4AF37]'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                          }`}
                        >
                          {tab.toUpperCase()}
                        </button>
                      ))}
                    </div>

                    <label className="flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={csvSkipDuplicates}
                        onChange={e => setCsvSkipDuplicates(e.target.checked)}
                        className="w-4 h-4 accent-[#102A43] dark:accent-[#D4AF37]"
                      />
                      <span>{t('ডুপ্লিকেট প্রশ্ন স্বয়ংক্রিয়ভাবে বাদ দিন', 'Automatically skip duplicate questions')}</span>
                    </label>
                  </div>

                  {/* Preview Table (bounded to first 150 matching rows for smooth UI) */}
                  <div className="max-h-64 overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800">
                    {csvValidation.parsedQuestions
                      .filter(r => {
                        if (csvReviewFilter === 'valid') return r.isValid && !r.isDuplicate;
                        if (csvReviewFilter === 'invalid') return !r.isValid;
                        if (csvReviewFilter === 'duplicate') return r.isDuplicate;
                        return true;
                      })
                      .slice(0, 150)
                      .map(row => (
                        <div key={row.rowNumber} className="p-3 flex flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-slate-400 dark:text-slate-500 tabular-nums">Row {row.rowNumber}</span>
                            <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-bold tabular-nums">
                              {row.examYear === null ? 'INVALID YEAR' : pyqExamSourceLabel(row.legalReference, row.examYear, t('পরীক্ষার সাল', 'Exam Year'))}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/50 text-blue-800 dark:text-blue-300 font-bold">
                              {row.subjectCode}
                            </span>
                            {row.isValid && !row.isDuplicate && (
                              <span className="text-emerald-700 dark:text-emerald-400 font-bold">VALID</span>
                            )}
                            {row.isDuplicate && (
                              <span className="text-amber-700 dark:text-amber-400 font-bold">DUPLICATE</span>
                            )}
                            {!row.isValid && (
                              <span className="text-rose-700 dark:text-rose-400 font-bold">INVALID</span>
                            )}
                          </div>
                          <p className="text-slate-800 dark:text-slate-200 font-medium line-clamp-1">{row.question}</p>
                          {row.errors.map((err, i) => (
                            <p key={i} className="text-rose-700 dark:text-rose-400 font-semibold">
                              • {err}
                            </p>
                          ))}
                          {row.warnings.map((w, i) => (
                            <p key={i} className="text-amber-700 dark:text-amber-400 font-semibold">
                              • {w}
                            </p>
                          ))}
                        </div>
                      ))}
                  </div>

                  {csvProgress && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] font-bold text-slate-700 dark:text-slate-300">
                        <span>{t('আপলোড অগ্রগতি:', 'Upload Progress:')}</span>
                        <span className="tabular-nums">
                          {csvProgress.sent} / {csvProgress.total}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                        <div
                          className="h-full bg-emerald-600 transition-all"
                          style={{
                            width: `${Math.round((csvProgress.sent / Math.max(1, csvProgress.total)) * 100)}%`
                          }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setShowCsvModal(false)}
                      className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 font-bold text-slate-700 dark:text-slate-200 cursor-pointer transition"
                    >
                      {t('বন্ধ করুন', 'Close')}
                    </button>
                    <button
                      type="button"
                      disabled={csvImporting || csvValidation.validCount === 0}
                      onClick={() => void handleExecuteCsvImport()}
                      className="min-h-[40px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer disabled:opacity-50 transition"
                    >
                      {csvImporting
                        ? t('ইমপোর্ট হচ্ছে...', 'Importing...')
                        : t('বৈধ প্রশ্ন ইমপোর্ট করুন', 'Confirm Bulk Import')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* CREATE IMMUTABLE MODEL TEST MODAL */}
      {showModelTestModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-3xl max-h-[92vh] overflow-y-auto">
            <div className="sticky top-0 bg-white dark:bg-slate-900 z-10 px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{t('ইমিউটেবল স্ন্যাপশট নির্মাতা', 'Immutable Snapshot Model Test Creator')}</span>
                </span>
                <h3 className="font-black text-slate-900 dark:text-slate-100 text-lg">
                  {t('বিগত বছরের প্রশ্ন থেকে মডেল টেস্ট তৈরি করুন', 'Create Model Test from Previous Year Bank')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowModelTestModal(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-pointer transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateModelTest} className="p-6 space-y-5 text-xs">
              {mtError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 font-semibold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{mtError}</span>
                </div>
              )}

              {mtCreatedExam && (
                <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200 space-y-1">
                  <div className="flex items-center gap-2 font-black">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>{t('মডেল টেস্ট সফলভাবে তৈরি হয়েছে!', 'Model Test Created Successfully!')}</span>
                  </div>
                  <p className="tabular-nums">
                    {mtCreatedExam.titleBn} • {mtCreatedExam.questionIds.length} MCQs •{' '}
                    {mtCreatedExam.durationMinutes} mins
                  </p>
                </div>
              )}

              {/* Titles & Settings */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('পরীক্ষার নাম (বাংলা) *', 'Title (Bangla) *')}
                  </label>
                  <input
                    type="text"
                    required
                    value={mtTitleBn}
                    onChange={e => setMtTitleBn(e.target.value)}
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('পরীক্ষার নাম (ইংরেজি) *', 'Title (English) *')}
                  </label>
                  <input
                    type="text"
                    required
                    value={mtTitleEn}
                    onChange={e => setMtTitleEn(e.target.value)}
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('সময় (মিনিট)', 'Duration (min)')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={300}
                    value={mtDuration}
                    onChange={e => setMtDuration(Number(e.target.value))}
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('নেগেটিভ মার্ক', 'Negative Mark')}
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    min={0}
                    max={2}
                    value={mtNegativeMark}
                    onChange={e => setMtNegativeMark(Number(e.target.value))}
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                </div>
                <label className="flex items-center gap-2 min-h-[40px] p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 font-bold text-slate-700 dark:text-slate-200 cursor-pointer mt-5">
                  <input
                    type="checkbox"
                    checked={mtIsPaid}
                    onChange={e => setMtIsPaid(e.target.checked)}
                    className="w-4 h-4 accent-[#102A43] dark:accent-[#D4AF37]"
                  />
                  <span>{t('পেইড (Pro)', 'Paid (Pro Only)')}</span>
                </label>
                <label className="flex items-center gap-2 min-h-[40px] p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 font-bold text-slate-700 dark:text-slate-200 cursor-pointer mt-5">
                  <input
                    type="checkbox"
                    checked={mtIsActive}
                    onChange={e => setMtIsActive(e.target.checked)}
                    className="w-4 h-4 accent-[#102A43] dark:accent-[#D4AF37]"
                  />
                  <span>{t('লাইভ / চালু', 'Active Immediately')}</span>
                </label>
              </div>

              {/* Selection Mode Tabs */}
              <div className="space-y-3 p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      { id: 'filtered', label: t('ফিল্টারকৃত সব প্রশ্ন', 'All Filtered Questions') },
                      { id: 'random', label: t('র‍্যান্ডম (N সংখ্যক)', 'Random Selection (N)') },
                      {
                        id: 'manual',
                        label: t(`ম্যানুয়াল নির্বাচন (${checkedMap.size})`, `Manual Selection (${checkedMap.size})`)
                      }
                    ] as const
                  ).map(mode => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setMtSelectionMode(mode.id)}
                      className={`min-h-[38px] px-3.5 py-2 rounded-xl font-bold cursor-pointer transition tabular-nums ${
                        mtSelectionMode === mode.id
                          ? 'bg-[#102A43] text-[#D4AF37] border border-[#102A43] dark:border-[#D4AF37]'
                          : 'bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>

                <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  {t('নির্বাচিত পরীক্ষার ধরন:', 'Selected examination:')}{' '}
                  {mtExamSource === 'bjs' ? 'BJS' : mtExamSource === 'bar_council' ? 'Bar Council' : t('সব প্রশ্ন', 'All Questions')}
                </p>

                {mtSelectionMode !== 'manual' && (
                  <div className="space-y-3 pt-2">
                    {/* Multi-Year Selection */}
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="font-bold text-slate-700 dark:text-slate-200">
                          {t('বছর নির্বাচন করুন (একাধিক বা সব):', 'Select Years (1, Multiple, or All):')}
                        </span>
                        <button
                          type="button"
                          onClick={() => setMtYears([])}
                          className="text-[11px] font-bold text-[#102A43] dark:text-[#D4AF37] underline cursor-pointer"
                        >
                          {t('সকল বছর', 'All Years')}
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(mtExamSource === 'all' ? availableYears : yearsAvailable).map(yr => {
                          const active = mtYears.includes(yr);
                          const hasQs = Boolean(yearCounts[String(yr)]);
                          return (
                            <button
                              key={yr}
                              type="button"
                              onClick={() =>
                                setMtYears(prev =>
                                  prev.includes(yr) ? prev.filter(x => x !== yr) : [...prev, yr]
                                )
                              }
                              className={`min-h-[32px] px-2.5 py-1 rounded-lg font-bold tabular-nums cursor-pointer border transition ${
                                active
                                  ? 'bg-[#102A43] text-[#D4AF37] border-[#102A43] dark:border-[#D4AF37]'
                                  : hasQs
                                  ? 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                                  : 'bg-slate-100 dark:bg-slate-800/50 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-slate-700'
                              }`}
                            >
                              {yr}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Multi-Subject Selection */}
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="font-bold text-slate-700 dark:text-slate-200">
                          {t('বিষয় নির্বাচন করুন (১টি, একাধিক বা ৭টি):', 'Select Subjects (1, Multiple, or All 7):')}
                        </span>
                        <button
                          type="button"
                          onClick={() => setMtSubjectIds([])}
                          className="text-[11px] font-bold text-[#102A43] dark:text-[#D4AF37] underline cursor-pointer"
                        >
                          {t('৭টি বিষয়ই অন্তর্ভুক্ত', 'All 7 Subjects')}
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {INITIAL_SUBJECTS.map(s => {
                          const active = mtSubjectIds.includes(s.id);
                          return (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() =>
                                setMtSubjectIds(prev =>
                                  prev.includes(s.id)
                                    ? prev.filter(x => x !== s.id)
                                    : [...prev, s.id]
                                )
                              }
                              className={`min-h-[34px] px-3 py-1.5 rounded-lg font-bold tabular-nums cursor-pointer border transition ${
                                active
                                  ? 'bg-[#102A43] text-[#D4AF37] border-[#102A43] dark:border-[#D4AF37]'
                                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                              }`}
                            >
                              {s.code} ({subjectCounts[s.id] ?? 0})
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Optional Topic, Difficulty, Search, Random N */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        placeholder={t('টপিক ফিল্টার (ঐচ্ছিক)', 'Topic filter (optional)')}
                        value={mtTopic}
                        onChange={e => setMtTopic(e.target.value)}
                        className="min-h-[38px] p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                      />
                      <select
                        value={mtDifficulty}
                        onChange={e => setMtDifficulty(e.target.value as 'all' | QuestionDifficulty)}
                        className="min-h-[38px] p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                      >
                        <option value="all">{t('সকল কঠিনতা', 'All Difficulties')}</option>
                        <option value="easy">Easy</option>
                        <option value="medium">Medium</option>
                        <option value="hard">Hard</option>
                      </select>
                      {mtSelectionMode === 'random' ? (
                        <input
                          type="number"
                          min={1}
                          max={500}
                          value={mtRandomCount}
                          onChange={e => setMtRandomCount(Number(e.target.value))}
                          placeholder="Random count (e.g. 100)"
                          className="min-h-[38px] p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                        />
                      ) : (
                        <input
                          type="text"
                          placeholder={t('সার্চ (ঐচ্ছিক)', 'Search text (optional)')}
                          value={mtSearch}
                          onChange={e => setMtSearch(e.target.value)}
                          className="min-h-[38px] p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                        />
                      )}
                    </div>
                  </div>
                )}

                {/* Live Selection Count & 7-Subject Breakdown Preview */}
                <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-800 dark:text-slate-100">
                      {t('তৈরির পূর্বে নির্বাচিত প্রশ্নের সারসংক্ষেপ:', 'Live Selected Question Preview:')}
                    </span>
                    <span className="px-3 py-1 rounded-lg bg-[#102A43] text-[#D4AF37] border border-[#D4AF37]/30 font-black tabular-nums">
                      {mtLoadingPool && mtSelectionMode !== 'manual'
                        ? t('হিসাব করা হচ্ছে...', 'Calculating...')
                        : t(
                            `মোট নির্বাচিত প্রশ্ন: ${modelTestPreviewBreakdown.selectedCount}টি`,
                            `Selected Questions: ${modelTestPreviewBreakdown.selectedCount}`
                          )}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {INITIAL_SUBJECTS.map(s => (
                      <span
                        key={s.id}
                        className="px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold text-slate-700 dark:text-slate-200 tabular-nums"
                      >
                        {s.code}: {modelTestPreviewBreakdown.breakdown[s.id] || 0}
                      </span>
                    ))}
                  </div>
                  {modelTestPreviewBreakdown.isEstimate && mtPoolPreview.total > 0 && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {t(
                        `ফিল্টারকৃত মোট ${mtPoolPreview.total}টি প্রশ্ন থেকে দৈবচয়নভাবে ${modelTestPreviewBreakdown.selectedCount}টি নেওয়া হবে।`,
                        `Randomly samples ${modelTestPreviewBreakdown.selectedCount} from ${mtPoolPreview.total} matching questions.`
                      )}
                    </p>
                  )}
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
                    {t(
                      'স্ন্যাপশট সুরক্ষা: মডেল টেস্ট তৈরি হওয়ার পর মূল প্রশ্ন ব্যাংকে কোনো প্রশ্ন এডিট বা ডিলিট করলেও এই পরীক্ষার প্রশ্ন ও উত্তর অপরিবর্তিত থাকবে।',
                      'Snapshot Protection: Later edits or deletions in Previous Year Question Bank will never alter this Model Test.'
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowModelTestModal(false)}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 font-bold text-slate-700 dark:text-slate-200 cursor-pointer transition"
                >
                  {t('বন্ধ করুন', 'Close')}
                </button>
                <button
                  type="submit"
                  disabled={mtCreating || modelTestPreviewBreakdown.selectedCount === 0}
                  className="min-h-[40px] px-5 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold cursor-pointer disabled:opacity-50 transition"
                >
                  {mtCreating
                    ? t('মডেল টেস্ট তৈরি হচ্ছে...', 'Creating Model Test...')
                    : t('ইমিউটেবল মডেল টেস্ট তৈরি করুন', 'Create Immutable Model Test')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
