import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  History,
  Layers,
  Lock,
  Play,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Sliders,
  Sparkles,
  X
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  apiAdminCreateUnifiedModelTest,
  apiAdminFetchUnifiedQuestions,
  type UnifiedQuestionItem
} from '../lib/api';
import { auth, isVerifiedOwnerAccount } from '../lib/firebase';
import { executeAuthoritativeAdminApi } from '../lib/securityHelpers';
import type { Exam, QuestionDifficulty } from '../types';
import {
  getAvailablePreviousExamYears,
  MIN_PREVIOUS_EXAM_YEAR,
  parseValidExamYear
} from '../utils/previousYearCsvParser';

export interface AdminCreateExamModalContext {
  sourceMode?: 'general' | 'previous_year' | 'combined';
  years?: number[];
  subjectIds?: string[];
}

interface AdminCreateExamModalProps {
  isOpen: boolean;
  onClose: () => void;
  preSelectedQuestionIds?: string[];
  initialContext?: AdminCreateExamModalContext;
  examToEdit?: Exam | null;
}

const MANUAL_PAGE_SIZE = 25;

export const AdminCreateExamModal: React.FC<AdminCreateExamModalProps> = ({
  isOpen,
  onClose,
  preSelectedQuestionIds = [],
  initialContext,
  examToEdit = null
}) => {
  const {
    language,
    t,
    subjects,
    exams,
    registerCreatedExam,
    updateExam,
    startExam,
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

  // Source & Selection Mode
  const [questionSourceMode, setQuestionSourceMode] = useState<'combined' | 'general' | 'previous_year'>(
    initialContext?.sourceMode || 'combined'
  );
  const [selectionMode, setSelectionMode] = useState<'random' | 'filtered' | 'manual'>(
    preSelectedQuestionIds.length > 0 ? 'manual' : 'random'
  );

  // Titles & Exam Type
  const defaultExamNumber = exams.filter(e => !e.isDeleted && e.type === 'full_mock').length + 1;
  const [examTitleBn, setExamTitleBn] = useState<string>(
    `মডেল টেস্ট ${defaultExamNumber < 10 ? '০' + defaultExamNumber : defaultExamNumber}: সমন্বিত প্রস্তুতি পরীক্ষা`
  );
  const [examTitleEn, setExamTitleEn] = useState<string>(
    `Model Test ${defaultExamNumber}: Unified Preparation Exam`
  );

  // Criteria for Random / Filtered
  const [selectedSubjectIds, setSelectedSubjectIds] = useState<string[]>(
    initialContext?.subjectIds && initialContext.subjectIds.length > 0
      ? initialContext.subjectIds
      : subjects.map(s => s.id)
  );
  const [selectedYears, setSelectedYears] = useState<number[]>(initialContext?.years || []);
  const [customYearInput, setCustomYearInput] = useState<string>('');
  const [difficultyFilter, setDifficultyFilter] = useState<'all' | QuestionDifficulty>('all');
  const [randomCount, setRandomCount] = useState<number>(100);
  const [useSourceSplit, setUseSourceSplit] = useState<boolean>(false);
  const [generalCount, setGeneralCount] = useState<number>(50);
  const [pyqCount, setPyqCount] = useState<number>(50);

  // Manual Mode State (backed by Unified Question Bank API)
  const [manualSelectedIds, setManualSelectedIds] = useState<Set<string>>(
    new Set(preSelectedQuestionIds)
  );
  const [manualSearch, setManualSearch] = useState<string>('');
  const [manualSubjectFilter, setManualSubjectFilter] = useState<string>('all');
  const [manualOffset, setManualOffset] = useState<number>(0);

  // Live Pool Metadata from Unified Bank
  const [poolItems, setPoolItems] = useState<UnifiedQuestionItem[]>([]);
  const [poolTotal, setPoolTotal] = useState<number>(0);
  const [poolGeneralTotal, setPoolGeneralTotal] = useState<number>(0);
  const [poolPyqTotal, setPoolPyqTotal] = useState<number>(0);
  const [poolSubjectCounts, setPoolSubjectCounts] = useState<Record<string, number>>({});
  const [yearsAvailable, setYearsAvailable] = useState<number[]>([]);
  const [loadingPool, setLoadingPool] = useState<boolean>(false);

  // Exam Settings
  const [durationMinutes, setDurationMinutes] = useState<number>(60);
  const [negativeMarkRatio, setNegativeMarkRatio] = useState<number>(0.25);
  const [examDescBn, setExamDescBn] = useState<string>('');
  const [examDescEn, setExamDescEn] = useState<string>('');
  const [isPublished, setIsPublished] = useState<boolean>(true);
  const [launchStatus, setLaunchStatus] = useState<'live_now' | 'scheduled'>('live_now');
  const [scheduledDate, setScheduledDate] = useState<string>(
    new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 16)
  );

  // Submit State
  const [createdSuccessMsg, setCreatedSuccessMsg] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState<boolean>(false);

  // Sync initial props each time modal opens
  useEffect(() => {
    if (!isOpen) return;
    setCreatedSuccessMsg(null);
    setCreateError(null);

    if (examToEdit) {
      setExamTitleBn(examToEdit.titleBn || '');
      setExamTitleEn(examToEdit.titleEn || '');
      setExamDescBn(examToEdit.descriptionBn || '');
      setExamDescEn(examToEdit.descriptionEn || '');
      setDurationMinutes(examToEdit.durationMinutes || 60);
      setNegativeMarkRatio(examToEdit.negativeMarkRatio ?? 0.25);
      setIsPublished(examToEdit.published !== false);
      setLaunchStatus(examToEdit.scheduledDate && !examToEdit.isActive ? 'scheduled' : 'live_now');
      setScheduledDate(
        examToEdit.scheduledDate
          ? new Date(examToEdit.scheduledDate).toISOString().slice(0, 16)
          : new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 16)
      );
      setManualSelectedIds(new Set(examToEdit.questionIds || []));
      setSelectionMode('manual');
      setQuestionSourceMode('combined');
      setManualOffset(0);
      return;
    }

    const hasPreselected = preSelectedQuestionIds.length > 0;
    setManualSelectedIds(new Set(preSelectedQuestionIds));
    setSelectionMode(hasPreselected ? 'manual' : 'random');
    setQuestionSourceMode(initialContext?.sourceMode || 'combined');
    setSelectedYears(initialContext?.years || []);
    setSelectedSubjectIds(
      initialContext?.subjectIds && initialContext.subjectIds.length > 0
        ? initialContext.subjectIds
        : subjects.map(s => s.id)
    );
    const nextNum = exams.filter(e => !e.isDeleted && e.type === 'full_mock').length + 1;
    setExamTitleBn(
      `মডেল টেস্ট ${nextNum < 10 ? '০' + nextNum : nextNum}: সমন্বিত প্রস্তুতি পরীক্ষা`
    );
    setExamTitleEn(`Model Test ${nextNum}: Unified Preparation Exam`);
    setExamDescBn('');
    setExamDescEn('');
    setDurationMinutes(60);
    setNegativeMarkRatio(0.25);
    setIsPublished(true);
    setLaunchStatus('live_now');
    setManualOffset(0);
  }, [isOpen, examToEdit, preSelectedQuestionIds, initialContext, subjects, exams]);

  const availableYears = useMemo(
    () => getAvailablePreviousExamYears(yearsAvailable),
    [yearsAvailable]
  );

  const loadUnifiedPool = useCallback(
    async (targetOffset: number) => {
      if (!isOpen) return;
      setLoadingPool(true);
      try {
        const effectiveSource =
          questionSourceMode === 'combined' ? 'all' : questionSourceMode;
        const effectiveSubjects =
          selectionMode === 'manual'
            ? manualSubjectFilter !== 'all'
              ? [manualSubjectFilter]
              : undefined
            : selectedSubjectIds.length < subjects.length
            ? selectedSubjectIds
            : undefined;

        const res = await executeAuthoritativeAdminApi({
          isVerifiedOwner: checkVerifiedOwner(),
          operation: () =>
            apiAdminFetchUnifiedQuestions({
              source: effectiveSource,
              years:
                questionSourceMode !== 'general' && selectedYears.length > 0
                  ? selectedYears
                  : undefined,
              subjectIds: effectiveSubjects,
              difficulty: difficultyFilter,
              status: 'published',
              search: selectionMode === 'manual' ? manualSearch.trim() || undefined : undefined,
              limit: selectionMode === 'manual' ? MANUAL_PAGE_SIZE : 1,
              offset: selectionMode === 'manual' ? targetOffset : 0
            })
        });
        if (res.success && res.data) {
          setPoolItems(res.data.questions || []);
          setPoolTotal(res.data.total || 0);
          setPoolGeneralTotal(res.data.generalTotal || 0);
          setPoolPyqTotal(res.data.previousYearTotal || 0);
          setPoolSubjectCounts(res.data.subjectCounts || {});
          setYearsAvailable(res.data.yearsAvailable || []);
        }
      } finally {
        setLoadingPool(false);
      }
    },
    [
      isOpen,
      questionSourceMode,
      selectionMode,
      manualSubjectFilter,
      selectedSubjectIds,
      subjects.length,
      selectedYears,
      difficultyFilter,
      manualSearch,
      checkVerifiedOwner
    ]
  );

  useEffect(() => {
    if (!isOpen) return;
    setManualOffset(0);
    void loadUnifiedPool(0);
  }, [
    isOpen,
    questionSourceMode,
    selectionMode,
    selectedSubjectIds,
    selectedYears,
    difficultyFilter,
    manualSubjectFilter,
    manualSearch,
    loadUnifiedPool
  ]);

  if (!isOpen) return null;

  const toggleSubject = (subId: string) => {
    setSelectedSubjectIds(prev => {
      if (prev.includes(subId)) {
        if (prev.length === 1) return prev;
        return prev.filter(id => id !== subId);
      }
      return [...prev, subId];
    });
  };

  const toggleYear = (yr: number) => {
    setSelectedYears(prev =>
      prev.includes(yr) ? prev.filter(y => y !== yr) : [...prev, yr].sort((a, b) => a - b)
    );
  };

  const handleAddCustomYear = () => {
    const parsed = parseValidExamYear(customYearInput);
    if (parsed === null) return;
    setSelectedYears(prev => (prev.includes(parsed) ? prev : [...prev, parsed].sort((a, b) => a - b)));
    setCustomYearInput('');
  };

  const toggleManualQuestion = (qId: string) => {
    setManualSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(qId)) next.delete(qId);
      else next.add(qId);
      return next;
    });
  };

  const handleCreateExam = async (andStartNow = false) => {
    if (isCreating) return;
    setCreateError(null);
    setCreatedSuccessMsg(null);

    if (selectionMode === 'manual' && manualSelectedIds.size === 0) {
      setCreateError(
        t('অনুগ্রহ করে ম্যানুয়াল মোডে অন্তত ১টি প্রশ্ন নির্বাচন করুন।', 'Select at least 1 question in manual mode.')
      );
      return;
    }

    if (
      selectionMode === 'random' &&
      questionSourceMode === 'combined' &&
      useSourceSplit &&
      generalCount + pyqCount <= 0
    ) {
      setCreateError(
        t('সাধারণ এবং বিগত বছরের মিলিয়ে কমপক্ষে ১টি প্রশ্ন সংখ্যা দিন।', 'Total split question count must be at least 1.')
      );
      return;
    }

    const titleBn = examTitleBn.trim() || `মডেল টেস্ট: সমন্বিত প্রস্তুতি পরীক্ষা`;
    const titleEn = examTitleEn.trim() || `Model Test: Unified Exam`;

    setIsCreating(true);
    try {
      if (examToEdit) {
        const nextQuestionIds =
          selectionMode === 'manual' && manualSelectedIds.size > 0
            ? Array.from(manualSelectedIds)
            : examToEdit.questionIds || [];
        const updatedExam: Exam = {
          ...examToEdit,
          titleBn,
          titleEn,
          descriptionBn: examDescBn.trim() || examToEdit.descriptionBn,
          descriptionEn: examDescEn.trim() || examToEdit.descriptionEn,
          durationMinutes,
          negativeMarkRatio,
          totalMarks: nextQuestionIds.length || examToEdit.totalMarks,
          questionIds: nextQuestionIds,
          published: isPublished,
          isActive: launchStatus === 'live_now',
          scheduledDate:
            launchStatus === 'scheduled' && scheduledDate
              ? new Date(scheduledDate).toISOString()
              : examToEdit.scheduledDate
        };
        const updRes = await updateExam(updatedExam);
        if (!updRes.success) {
          setCreateError(
            updRes.error || t('মডেল টেস্ট হালনাগাদ করতে ব্যর্থ হয়েছে।', 'Failed to update model test.')
          );
          return;
        }
        setCreatedSuccessMsg(
          t(`"${titleBn}" সফলভাবে হালনাগাদ হয়েছে।`, `"${titleEn}" updated successfully.`)
        );
        setTimeout(() => onClose(), 700);
        return;
      }

      const payload = {
        titleBn,
        titleEn,
        descriptionBn: examDescBn.trim() || undefined,
        descriptionEn: examDescEn.trim() || undefined,
        examType: 'full_mock' as const,
        durationMinutes,
        negativeMarkRatio,
        positiveMarkRatio: 1.0,
        passThresholdPercentage: 50,
        isPaid: true,
        isActive: launchStatus === 'live_now',
        scheduledDate:
          launchStatus === 'scheduled' && scheduledDate
            ? new Date(scheduledDate).toISOString()
            : undefined,
        questionSourceMode,
        selectionMode,
        questionIds: selectionMode === 'manual' ? Array.from(manualSelectedIds) : undefined,
        years: questionSourceMode !== 'general' && selectedYears.length > 0 ? selectedYears : undefined,
        subjectIds:
          selectionMode !== 'manual' && selectedSubjectIds.length < subjects.length
            ? selectedSubjectIds
            : undefined,
        difficulty: difficultyFilter,
        status: isPublished ? ('published' as const) : ('draft' as const),
        randomCount:
          selectionMode === 'random' && !(questionSourceMode === 'combined' && useSourceSplit)
            ? randomCount
            : undefined,
        generalCount:
          selectionMode === 'random' && questionSourceMode === 'combined' && useSourceSplit
            ? generalCount
            : undefined,
        pyqCount:
          selectionMode === 'random' && questionSourceMode === 'combined' && useSourceSplit
            ? pyqCount
            : undefined
      };

      const res = await executeAuthoritativeAdminApi({
        isVerifiedOwner: checkVerifiedOwner(),
        operation: () => apiAdminCreateUnifiedModelTest(payload)
      });

      if (!res.success || !res.data?.exam) {
        setCreateError(
          res.error || t('মডেল টেস্ট তৈরি করতে ব্যর্থ হয়েছে।', 'Failed to create unified model test.')
        );
        return;
      }

      registerCreatedExam(res.data.exam);

      const { selectedCount, sourceBreakdown } = res.data;
      setCreatedSuccessMsg(
        t(
          `"${titleBn}" সফলভাবে তৈরি হয়েছে (${selectedCount}টি প্রশ্ন: সাধারণ ${sourceBreakdown.general}টি + বিগত বছর ${sourceBreakdown.previous_year}টি)।`,
          `"${titleEn}" created with ${selectedCount} snapshot MCQs (${sourceBreakdown.general} General + ${sourceBreakdown.previous_year} PYQ).`
        )
      );

      const createdExamId = res.data.exam.id;
      setTimeout(() => {
        onClose();
        if (andStartNow && createdExamId) {
          void startExam(createdExamId);
        }
      }, 900);
    } finally {
      setIsCreating(false);
    }
  };

  const manualTotalPages = Math.max(1, Math.ceil(poolTotal / MANUAL_PAGE_SIZE));
  const manualCurrentPage = Math.floor(manualOffset / MANUAL_PAGE_SIZE) + 1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/70 backdrop-blur-xs overflow-y-auto"
      onClick={() => !isCreating && onClose()}
    >
      <div
        className="bg-white dark:bg-slate-900 rounded-3xl max-w-3xl w-full shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden my-6 flex flex-col max-h-[92vh]"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-5 sm:p-6 bg-[#102A43] text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-[#D4AF37]/20 border border-[#D4AF37]/40 flex items-center justify-center text-[#D4AF37] shrink-0">
              <Sparkles className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-[#D4AF37] text-[#102A43] uppercase tracking-wider">
                  UNIFIED MODEL TEST
                </span>
                <span className="text-xs text-[#D4AF37] font-bold">
                  {t('অপরিবর্তনীয় স্ন্যাপশট ও ডুপ্লিকেট-মুক্ত', 'Immutable Snapshot & Deduplicated')}
                </span>
              </div>
              <h3 className="text-base sm:text-xl font-black tracking-tight text-white mt-0.5">
                {examToEdit
                  ? t('মডেল টেস্ট সম্পাদনা করুন', 'Edit Model Test')
                  : t('সমন্বিত প্রশ্ন ব্যাংক থেকে মডেল টেস্ট তৈরি', 'Create Unified Model Test')}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={() => !isCreating && onClose()}
            className="min-h-[36px] min-w-[36px] rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1 text-slate-800 dark:text-slate-100 text-xs sm:text-sm">
          {createError && (
            <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border-2 border-rose-300 dark:border-rose-800/60 text-rose-900 dark:text-rose-200 font-bold flex items-center gap-2.5">
              <AlertCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
              <span>{createError}</span>
            </div>
          )}

          {createdSuccessMsg && (
            <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border-2 border-emerald-500 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200 font-bold flex items-center gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>{createdSuccessMsg}</span>
            </div>
          )}

          {/* Section 1: Titles */}
          <div className="space-y-3 bg-slate-50 dark:bg-slate-800/60 p-4 rounded-2xl border border-slate-200 dark:border-slate-700">
            <h4 className="font-bold text-[#102A43] dark:text-slate-100 flex items-center gap-2 text-sm">
              <BookOpen className="w-4 h-4 text-[#D4AF37]" />
              <span>{t('১. মডেল টেস্টের শিরোনাম ও বিবরণ', '1. Model Test Titles & Description')}</span>
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                  {t('বাংলা শিরোনাম', 'Bangla Title')}
                </label>
                <input
                  type="text"
                  value={examTitleBn}
                  onChange={e => setExamTitleBn(e.target.value)}
                  className="w-full min-h-[40px] px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                  {t('ইংরেজি শিরোনাম', 'English Title')}
                </label>
                <input
                  type="text"
                  value={examTitleEn}
                  onChange={e => setExamTitleEn(e.target.value)}
                  className="w-full min-h-[40px] px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                  {t('সংক্ষিপ্ত বিবরণ (বাংলা)', 'Description (Bangla)')}
                </label>
                <input
                  type="text"
                  value={examDescBn}
                  onChange={e => setExamDescBn(e.target.value)}
                  className="w-full min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                  {t('সংক্ষিপ্ত বিবরণ (ইংরেজি)', 'Description (English)')}
                </label>
                <input
                  type="text"
                  value={examDescEn}
                  onChange={e => setExamDescEn(e.target.value)}
                  className="w-full min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          </div>

          {/* Section 2: Question Source & Selection Mode */}
          <div className="space-y-4 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h4 className="font-bold text-[#102A43] dark:text-slate-100 flex items-center gap-2 text-sm">
                <Layers className="w-4 h-4 text-[#D4AF37]" />
                <span>{t('২. প্রশ্নের উৎস ও বাছাই পদ্ধতি', '2. Question Source & Selection')}</span>
              </h4>
              <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-2 tabular-nums">
                {loadingPool && <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#102A43] dark:text-[#D4AF37]" />}
                <span>
                  {t(
                    `উপলব্ধ পুল: ${poolTotal}টি (সাধারণ ${poolGeneralTotal} + বিগত বছর ${poolPyqTotal})`,
                    `Available Pool: ${poolTotal} (${poolGeneralTotal} General + ${poolPyqTotal} PYQ)`
                  )}
                </span>
              </div>
            </div>

            {/* Source Mode Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  {
                    id: 'combined',
                    bn: 'সমন্বিত (সাধারণ + বিগত বছর)',
                    en: 'Combined (General + PYQ)'
                  },
                  {
                    id: 'general',
                    bn: 'শুধুমাত্র সাধারণ ব্যাংক',
                    en: 'General Bank Only'
                  },
                  {
                    id: 'previous_year',
                    bn: 'শুধুমাত্র বিগত বছর (২০১২+)',
                    en: 'Previous Year Only (2012+)'
                  }
                ] as const
              ).map(src => (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => setQuestionSourceMode(src.id)}
                  className={`min-h-[40px] px-3 py-2.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                    questionSourceMode === src.id
                      ? 'bg-[#102A43] text-[#D4AF37] border-[#102A43] dark:border-[#D4AF37] shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  {language === 'bn' ? src.bn : src.en}
                </button>
              ))}
            </div>

            {/* Selection Mode Switcher */}
            <div className="flex flex-wrap items-center gap-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
              <button
                type="button"
                onClick={() => setSelectionMode('random')}
                className={`flex-1 min-h-[36px] px-3 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                  selectionMode === 'random'
                    ? 'bg-[#102A43] text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t('যাদৃচ্ছিক নির্বাচন (Random)', 'Random Mix')}
              </button>
              <button
                type="button"
                onClick={() => setSelectionMode('filtered')}
                className={`flex-1 min-h-[36px] px-3 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                  selectionMode === 'filtered'
                    ? 'bg-[#102A43] text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t('ফিল্টারকৃত সব প্রশ্ন', 'All Filtered')}
              </button>
              <button
                type="button"
                onClick={() => setSelectionMode('manual')}
                className={`flex-1 min-h-[36px] px-3 py-1.5 rounded-lg font-bold transition cursor-pointer flex items-center justify-center gap-1.5 ${
                  selectionMode === 'manual'
                    ? 'bg-[#102A43] text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <span>{t('নির্দিষ্ট প্রশ্ন বাছাই', 'Pick Exact MCQs')}</span>
                {manualSelectedIds.size > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-[#D4AF37] text-[#102A43] text-[10px] font-black tabular-nums">
                    {manualSelectedIds.size}
                  </span>
                )}
              </button>
            </div>

            {/* Year Selector when Previous Year is part of Source */}
            {questionSourceMode !== 'general' && (
              <div className="p-3 rounded-2xl bg-amber-50/60 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/50 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase text-amber-900 dark:text-amber-300 flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5" />
                    <span>
                      {t(
                        'বিগত বছরের সাল ফিল্টার (খালি রাখলে সব সাল)',
                        'Previous Year Filter (Leave empty for all years)'
                      )}
                    </span>
                  </span>
                  {selectedYears.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedYears([])}
                      className="text-[11px] font-bold text-rose-700 dark:text-rose-400 hover:underline cursor-pointer"
                    >
                      {t('সব সাল রিসেট', 'Reset Years')}
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {availableYears.map(yr => {
                    const active = selectedYears.includes(yr);
                    return (
                      <button
                        key={yr}
                        type="button"
                        onClick={() => toggleYear(yr)}
                        className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border transition cursor-pointer tabular-nums ${
                          active
                            ? 'bg-[#102A43] text-[#D4AF37] border-[#102A43] dark:border-[#D4AF37]'
                            : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        {yr}
                      </button>
                    );
                  })}
                  <div className="flex items-center gap-1 ml-1">
                    <input
                      type="number"
                      min={MIN_PREVIOUS_EXAM_YEAR}
                      value={customYearInput}
                      onChange={e => setCustomYearInput(e.target.value)}
                      placeholder="2028"
                      className="w-16 min-h-[32px] px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-mono bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomYear}
                      className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-[11px] font-bold text-[#102A43] dark:text-slate-100 cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* RANDOM / FILTERED OPTIONS */}
            {selectionMode !== 'manual' && (
              <div className="space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
                      {t('সিলেবাসের ৭টি বিষয় নির্বাচন করুন', 'Select Official Subjects')}
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedSubjectIds(
                          selectedSubjectIds.length === subjects.length
                            ? [subjects[0].id]
                            : subjects.map(s => s.id)
                        )
                      }
                      className="text-xs text-[#102A43] dark:text-[#D4AF37] font-bold hover:underline cursor-pointer"
                    >
                      {selectedSubjectIds.length === subjects.length
                        ? t('রিসেট', 'Reset')
                        : t('সব বিষয় নির্বাচন', 'Select All')}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {subjects.map(s => {
                      const isSelected = selectedSubjectIds.includes(s.id);
                      const count = poolSubjectCounts[s.id] ?? 0;
                      return (
                        <div
                          key={s.id}
                          onClick={() => toggleSubject(s.id)}
                          className={`p-2.5 rounded-xl border flex items-center justify-between cursor-pointer transition ${
                            isSelected
                              ? 'bg-amber-50/50 dark:bg-amber-950/25 border-[#D4AF37] shadow-xs'
                              : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 opacity-60 hover:opacity-100'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <div
                              className={`w-4 h-4 rounded flex items-center justify-center text-white shrink-0 ${
                                isSelected ? 'bg-[#102A43]' : 'bg-slate-300 dark:bg-slate-600'
                              }`}
                            >
                              {isSelected && <Check className="w-3 h-3" />}
                            </div>
                            <span className="font-bold text-xs text-slate-900 dark:text-slate-100">
                              {s.code} — {language === 'bn' ? s.nameBn : s.nameEn}
                            </span>
                          </div>
                          <span className="text-[11px] font-mono font-bold text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 tabular-nums">
                            {count}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                      {t('কঠিনতা ফিল্টার', 'Difficulty Filter')}
                    </label>
                    <select
                      value={difficultyFilter}
                      onChange={e => setDifficultyFilter(e.target.value as 'all' | QuestionDifficulty)}
                      className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold"
                    >
                      <option value="all">{t('সব কঠিনতা', 'All Difficulties')}</option>
                      <option value="easy">Easy</option>
                      <option value="medium">Medium</option>
                      <option value="hard">Hard</option>
                    </select>
                  </div>

                  {selectionMode === 'filtered' && (
                    <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-xs font-bold text-emerald-900 dark:text-emerald-200 flex items-center tabular-nums">
                      {t(
                        `ফিল্টারকৃত মোট ${poolTotal}টি প্রশ্ন (সর্বোচ্চ ৫০০টি) যুক্ত হবে।`,
                        `All ${Math.min(500, poolTotal)} matching questions will be added.`
                      )}
                    </div>
                  )}
                </div>

                {selectionMode === 'random' && (
                  <div className="space-y-3 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                    {questionSourceMode === 'combined' && (
                      <label className="inline-flex items-center gap-2 text-xs font-bold text-[#102A43] dark:text-[#D4AF37] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={useSourceSplit}
                          onChange={e => setUseSourceSplit(e.target.checked)}
                          className="rounded accent-[#102A43] dark:accent-[#D4AF37]"
                        />
                        <span>
                          {t(
                            'সাধারণ ও বিগত বছরের প্রশ্ন সংখ্যা আলাদাভাবে নির্ধারণ করুন',
                            'Specify exact split between General & Previous Year MCQs'
                          )}
                        </span>
                      </label>
                    )}

                    {questionSourceMode === 'combined' && useSourceSplit ? (
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                            {t('সাধারণ ব্যাংক প্রশ্ন সংখ্যা', 'General Bank Count')}
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={500}
                            value={generalCount}
                            onChange={e => setGeneralCount(Math.max(0, Number(e.target.value) || 0))}
                            className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 font-mono font-bold text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                            {t('বিগত বছরের প্রশ্ন সংখ্যা', 'Previous Year Count')}
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={500}
                            value={pyqCount}
                            onChange={e => setPyqCount(Math.max(0, Number(e.target.value) || 0))}
                            className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 font-mono font-bold text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 tabular-nums"
                          />
                        </div>
                      </div>
                    ) : (
                      <div>
                        <label className="block text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1.5">
                          {t('প্রশ্নের সংখ্যা (Random Count)', 'Random Question Count')}
                        </label>
                        <div className="grid grid-cols-5 gap-2">
                          {[10, 25, 50, 100].map(cnt => (
                            <button
                              key={cnt}
                              type="button"
                              onClick={() => setRandomCount(cnt)}
                              className={`min-h-[38px] py-2 rounded-xl font-black text-xs border cursor-pointer tabular-nums transition ${
                                randomCount === cnt
                                  ? 'bg-[#102A43] text-[#D4AF37] border-[#102A43] dark:border-[#D4AF37]'
                                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                              }`}
                            >
                              {cnt}
                            </button>
                          ))}
                          <input
                            type="number"
                            min={1}
                            max={500}
                            value={randomCount}
                            onChange={e => setRandomCount(Math.max(1, Math.min(500, Number(e.target.value) || 1)))}
                            className="min-h-[38px] px-2 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-mono font-bold text-xs text-center bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 tabular-nums"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* MANUAL PICK FROM UNIFIED POOL */}
            {selectionMode === 'manual' && (
              <div className="space-y-3 pt-1">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl border border-slate-200 dark:border-slate-700">
                  <div className="flex items-center gap-2 flex-1">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-3" />
                      <input
                        type="text"
                        placeholder={t('প্রশ্ন বা ধারা খুঁজুন...', 'Search questions...')}
                        value={manualSearch}
                        onChange={e => setManualSearch(e.target.value)}
                        className="w-full min-h-[38px] pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                      />
                    </div>
                    <select
                      value={manualSubjectFilter}
                      onChange={e => setManualSubjectFilter(e.target.value)}
                      className="min-h-[38px] py-1.5 px-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold"
                    >
                      <option value="all">{t('সকল বিষয়', 'All Subjects')}</option>
                      {subjects.map(s => (
                        <option key={s.id} value={s.id}>
                          {s.code}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 text-xs">
                    <span className="font-bold text-[#102A43] dark:text-slate-200 tabular-nums">
                      {t('নির্বাচিত:', 'Selected:')} <strong>{manualSelectedIds.size}</strong>
                    </span>
                    {manualSelectedIds.size > 0 && (
                      <button
                        type="button"
                        onClick={() => setManualSelectedIds(new Set())}
                        className="text-rose-600 dark:text-rose-400 hover:underline font-bold cursor-pointer"
                      >
                        {t('মুছুন', 'Clear')}
                      </button>
                    )}
                  </div>
                </div>

                <div className="max-h-60 overflow-y-auto space-y-1.5 border border-slate-200 dark:border-slate-700 rounded-xl p-2 divide-y divide-slate-100 dark:divide-slate-800">
                  {poolItems.length === 0 ? (
                    <p className="text-center text-xs text-slate-500 dark:text-slate-400 py-4">
                      {loadingPool ? t('লোড হচ্ছে...', 'Loading...') : t('কোনো প্রশ্ন পাওয়া যায়নি।', 'No questions found.')}
                    </p>
                  ) : (
                    poolItems.map(q => {
                      const isChecked = manualSelectedIds.has(q.id);
                      const sub = subjects.find(s => s.id === q.subjectId);
                      return (
                        <div
                          key={`${q.bankType}_${q.id}`}
                          onClick={() => toggleManualQuestion(q.id)}
                          className={`p-2 rounded-lg flex items-start gap-2.5 cursor-pointer transition ${
                            isChecked ? 'bg-amber-50/80 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700/60' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => {}}
                            className="mt-1 rounded text-[#102A43] dark:accent-[#D4AF37] focus:ring-[#102A43]"
                          />
                          <div className="space-y-0.5 flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.2 rounded tabular-nums ${
                                  q.bankType === 'previous_year'
                                    ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-200'
                                    : 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-300'
                                }`}
                              >
                                {q.bankType === 'previous_year' ? `PYQ ${q.examYear || ''}` : 'General'}
                              </span>
                              <span className="font-mono text-[10px] font-bold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.2 rounded">
                                {sub?.code || 'LAW'}
                              </span>
                              {q.legalReference && (
                                <span className="text-[10px] text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 px-1.5 py-0.2 rounded border border-slate-200 dark:border-slate-700">
                                  {q.legalReference}
                                </span>
                              )}
                            </div>
                            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {language === 'bn' ? q.questionBn : q.questionEn || q.questionBn}
                            </p>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  <span>
                    {t(
                      `পৃষ্ঠা ${manualCurrentPage} / ${manualTotalPages} (মোট ${poolTotal}টি)`,
                      `Page ${manualCurrentPage} / ${manualTotalPages} (${poolTotal} total)`
                    )}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={loadingPool || manualOffset <= 0}
                      onClick={() => {
                        const prevOff = Math.max(0, manualOffset - MANUAL_PAGE_SIZE);
                        setManualOffset(prevOff);
                        void loadUnifiedPool(prevOff);
                      }}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold disabled:opacity-40 cursor-pointer flex items-center gap-1"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>{t('পূর্ববর্তী', 'Prev')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={loadingPool || manualOffset + poolItems.length >= poolTotal}
                      onClick={() => {
                        const nextOff = manualOffset + MANUAL_PAGE_SIZE;
                        setManualOffset(nextOff);
                        void loadUnifiedPool(nextOff);
                      }}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold disabled:opacity-40 cursor-pointer flex items-center gap-1"
                    >
                      <span>{t('পরবর্তী', 'Next')}</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Section 3: Time & Scoring Rules */}
          <div className="space-y-3 bg-slate-50 dark:bg-slate-800/60 p-4 rounded-2xl border border-slate-200 dark:border-slate-700">
            <h4 className="font-bold text-[#102A43] dark:text-slate-100 flex items-center gap-2 text-sm">
              <Clock className="w-4 h-4 text-[#D4AF37]" />
              <span>{t('৩. পরীক্ষার সময়সীমা ও স্কোরিং বিধি', '3. Duration & Scoring Rules')}</span>
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                  {t('পরীক্ষার সময়সীমা (মিনিট)', 'Duration (Minutes)')}
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {[15, 30, 45, 60].map(mins => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setDurationMinutes(mins)}
                      className={`min-h-[38px] py-2 rounded-xl text-xs font-black transition border cursor-pointer tabular-nums ${
                        durationMinutes === mins
                          ? 'bg-[#102A43] text-white border-[#102A43] dark:border-[#D4AF37]'
                          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      {mins} মি.
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-1">
                  {t('নেগেটিভ মার্কিং অনুপাত', 'Negative Mark Ratio')}
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { label: '১:০.২৫', val: 0.25 },
                    { label: '১:০.৫০', val: 0.5 },
                    { label: 'নেই (০)', val: 0 }
                  ].map(neg => (
                    <button
                      key={neg.val}
                      type="button"
                      onClick={() => setNegativeMarkRatio(neg.val)}
                      className={`min-h-[38px] py-2 rounded-xl text-xs font-bold transition border cursor-pointer tabular-nums ${
                        negativeMarkRatio === neg.val
                          ? 'bg-[#102A43] text-white border-[#102A43] dark:border-[#D4AF37]'
                          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      {neg.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Section 4: Access Tier & Launch Schedule */}
          <div className="space-y-3 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
            <h4 className="font-bold text-[#102A43] dark:text-slate-100 flex items-center gap-2 text-sm">
              <ShieldCheck className="w-4 h-4 text-[#D4AF37]" />
              <span>{t('৪. এক্সেস ক্যাটাগরি ও প্রকাশ নীতি', '4. Access Tier & Schedule')}</span>
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-2">
                <div className="p-3 rounded-xl border bg-amber-50 dark:bg-amber-950/30 border-[#D4AF37] flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Lock className="w-4 h-4 text-[#102A43] dark:text-[#D4AF37]" />
                    <span className="font-bold text-xs text-slate-900 dark:text-slate-100">{t('পেইড মডেল টেস্ট (Pro Only)', 'Paid Pro Model Test')}</span>
                  </div>
                  <span className="text-[11px] font-bold text-amber-800 dark:text-amber-300">{t('সক্রিয়', 'Enforced')}</span>
                </div>

                <label className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between cursor-pointer">
                  <span className="font-bold text-xs text-slate-900 dark:text-slate-100">
                    {t('প্রকাশিত (Published)', 'Published to Eligible Students')}
                  </span>
                  <input
                    type="checkbox"
                    checked={isPublished}
                    onChange={e => setIsPublished(e.target.checked)}
                    className="w-4 h-4 accent-[#102A43] dark:accent-[#D4AF37]"
                  />
                </label>
              </div>

              <div className="space-y-2">
                <div
                  onClick={() => setLaunchStatus('live_now')}
                  className={`p-3 rounded-xl border flex items-center justify-between cursor-pointer transition ${
                    launchStatus === 'live_now'
                      ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-500'
                      : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Play className="w-4 h-4 text-emerald-700 dark:text-emerald-400 fill-current" />
                    <span className="font-bold text-xs text-slate-900 dark:text-slate-100">{t('তৎক্ষণাৎ লাইভ চালু করুন', 'Launch Live Now')}</span>
                  </div>
                  <input type="radio" checked={launchStatus === 'live_now'} onChange={() => {}} className="accent-[#102A43] dark:accent-[#D4AF37]" />
                </div>
                <div
                  onClick={() => setLaunchStatus('scheduled')}
                  className={`p-3 rounded-xl border space-y-2 cursor-pointer transition ${
                    launchStatus === 'scheduled'
                      ? 'bg-amber-50 dark:bg-amber-950/30 border-[#D4AF37]'
                      : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Calendar className="w-4 h-4 text-[#102A43] dark:text-[#D4AF37]" />
                      <span className="font-bold text-xs text-slate-900 dark:text-slate-100">{t('ভবিষ্যতের তারিখে শিডিউল', 'Schedule Date')}</span>
                    </div>
                    <input type="radio" checked={launchStatus === 'scheduled'} onChange={() => {}} className="accent-[#102A43] dark:accent-[#D4AF37]" />
                  </div>
                  {launchStatus === 'scheduled' && (
                    <input
                      type="datetime-local"
                      value={scheduledDate}
                      onChange={e => setScheduledDate(e.target.value)}
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono tabular-nums"
                    />
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 sm:p-5 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            disabled={isCreating}
            onClick={onClose}
            className="min-h-[40px] px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 font-bold text-xs cursor-pointer transition"
          >
            {t('বাতিল করুন', 'Cancel')}
          </button>

          <button
            type="button"
            disabled={isCreating}
            onClick={() => void handleCreateExam(false)}
            className="min-h-[42px] px-6 py-2.5 rounded-xl bg-[#102A43] hover:bg-[#243B53] disabled:opacity-60 text-[#D4AF37] border border-[#D4AF37] font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-sm cursor-pointer transition"
          >
            <Save className="w-4 h-4 text-[#D4AF37]" />
            <span>
              {isCreating
                ? examToEdit
                  ? t('হালনাগাদ হচ্ছে...', 'Saving Changes...')
                  : t('তৈরি হচ্ছে...', 'Creating Snapshot...')
                : examToEdit
                  ? t('পরিবর্তন সংরক্ষণ করুন', 'Save Exam Changes')
                  : t('সমন্বিত মডেল টেস্ট তৈরি করুন', 'Create Unified Model Test')}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
