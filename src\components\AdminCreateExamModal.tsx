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
  Gift,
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
import type { QuestionDifficulty } from '../types';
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
}

const MANUAL_PAGE_SIZE = 25;

export const AdminCreateExamModal: React.FC<AdminCreateExamModalProps> = ({
  isOpen,
  onClose,
  preSelectedQuestionIds = [],
  initialContext
}) => {
  const {
    language,
    t,
    subjects,
    exams,
    registerCreatedExam,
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
  const [isPaid, setIsPaid] = useState<boolean>(true);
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
    setManualOffset(0);
  }, [isOpen, preSelectedQuestionIds, initialContext, subjects, exams]);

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
      const payload = {
        titleBn,
        titleEn,
        examType: 'full_mock' as const,
        durationMinutes,
        negativeMarkRatio,
        positiveMarkRatio: 1.0,
        passThresholdPercentage: 50,
        isPaid,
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
        status: 'published' as const,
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
        className="bg-white rounded-3xl max-w-3xl w-full shadow-2xl border border-slate-200 overflow-hidden my-6 flex flex-col max-h-[92vh]"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-5 sm:p-6 bg-[#102A43] text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-[#D4AF37]/20 border border-[#D4AF37]/40 flex items-center justify-center text-[#D4AF37] shrink-0">
              <Sparkles className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-[#D4AF37] text-[#102A43] uppercase tracking-wider">
                  UNIFIED MODEL TEST
                </span>
                <span className="text-xs text-[#D4AF37] font-bold">
                  {t('অপরিবর্তনীয় স্ন্যাপশট ও ডুপ্লিকেট-মুক্ত', 'Immutable Snapshot & Deduplicated')}
                </span>
              </div>
              <h3 className="text-base sm:text-xl font-black tracking-tight text-white mt-0.5">
                {t('সমন্বিত প্রশ্ন ব্যাংক থেকে মডেল টেস্ট তৈরি', 'Create Unified Model Test')}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={() => !isCreating && onClose()}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1 text-slate-800 text-xs sm:text-sm">
          {createError && (
            <div className="p-4 rounded-2xl bg-rose-50 border-2 border-rose-300 text-rose-900 font-bold flex items-center gap-2.5">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
              <span>{createError}</span>
            </div>
          )}

          {createdSuccessMsg && (
            <div className="p-4 rounded-2xl bg-emerald-50 border-2 border-emerald-500 text-emerald-900 font-bold flex items-center gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              <span>{createdSuccessMsg}</span>
            </div>
          )}

          {/* Section 1: Titles */}
          <div className="space-y-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
            <h4 className="font-bold text-[#102A43] flex items-center gap-2 text-sm">
              <BookOpen className="w-4 h-4 text-[#D4AF37]" />
              <span>{t('১. মডেল টেস্টের শিরোনাম', '1. Model Test Titles')}</span>
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  {t('বাংলা শিরোনাম', 'Bangla Title')}
                </label>
                <input
                  type="text"
                  value={examTitleBn}
                  onChange={e => setExamTitleBn(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs bg-white font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  {t('ইংরেজি শিরোনাম', 'English Title')}
                </label>
                <input
                  type="text"
                  value={examTitleEn}
                  onChange={e => setExamTitleEn(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs bg-white font-semibold"
                />
              </div>
            </div>
          </div>

          {/* Section 2: Question Source & Selection Mode */}
          <div className="space-y-4 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h4 className="font-bold text-[#102A43] flex items-center gap-2 text-sm">
                <Layers className="w-4 h-4 text-[#D4AF37]" />
                <span>{t('২. প্রশ্নের উৎস ও বাছাই পদ্ধতি', '2. Question Source & Selection')}</span>
              </h4>
              <div className="text-[11px] font-bold text-slate-600 flex items-center gap-2">
                {loadingPool && <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#102A43]" />}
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
                  className={`px-3 py-2.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                    questionSourceMode === src.id
                      ? 'bg-[#102A43] text-[#D4AF37] border-[#102A43] shadow-xs'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {language === 'bn' ? src.bn : src.en}
                </button>
              ))}
            </div>

            {/* Selection Mode Switcher */}
            <div className="flex flex-wrap items-center gap-2 p-1 rounded-xl bg-slate-100 border border-slate-200 text-xs">
              <button
                type="button"
                onClick={() => setSelectionMode('random')}
                className={`flex-1 px-3 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                  selectionMode === 'random'
                    ? 'bg-[#102A43] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('যাদৃচ্ছিক নির্বাচন (Random)', 'Random Mix')}
              </button>
              <button
                type="button"
                onClick={() => setSelectionMode('filtered')}
                className={`flex-1 px-3 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                  selectionMode === 'filtered'
                    ? 'bg-[#102A43] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('ফিল্টারকৃত সব প্রশ্ন', 'All Filtered')}
              </button>
              <button
                type="button"
                onClick={() => setSelectionMode('manual')}
                className={`flex-1 px-3 py-1.5 rounded-lg font-bold transition cursor-pointer flex items-center justify-center gap-1.5 ${
                  selectionMode === 'manual'
                    ? 'bg-[#102A43] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>{t('নির্দিষ্ট প্রশ্ন বাছাই', 'Pick Exact MCQs')}</span>
                {manualSelectedIds.size > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-[#D4AF37] text-[#102A43] text-[10px] font-black">
                    {manualSelectedIds.size}
                  </span>
                )}
              </button>
            </div>

            {/* Year Selector when Previous Year is part of Source */}
            {questionSourceMode !== 'general' && (
              <div className="p-3 rounded-2xl bg-amber-50/60 border border-amber-200 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase text-amber-900 flex items-center gap-1.5">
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
                      className="text-[11px] font-bold text-rose-700 hover:underline cursor-pointer"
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
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border transition cursor-pointer ${
                          active
                            ? 'bg-[#102A43] text-[#D4AF37] border-[#102A43]'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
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
                      className="w-16 px-2 py-1 rounded-lg border border-slate-300 text-[11px] font-mono bg-white"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomYear}
                      className="px-2 py-1 rounded-lg bg-slate-200 hover:bg-slate-300 text-[11px] font-bold text-[#102A43] cursor-pointer"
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
                    <label className="text-[11px] font-bold uppercase text-slate-500">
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
                      className="text-xs text-[#102A43] font-bold hover:underline cursor-pointer"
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
                              ? 'bg-amber-50/50 border-[#D4AF37] shadow-xs'
                              : 'bg-slate-50 border-slate-200 opacity-60 hover:opacity-100'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <div
                              className={`w-4 h-4 rounded flex items-center justify-center text-white ${
                                isSelected ? 'bg-[#102A43]' : 'bg-slate-300'
                              }`}
                            >
                              {isSelected && <Check className="w-3 h-3" />}
                            </div>
                            <span className="font-bold text-xs text-slate-900">
                              {s.code} — {language === 'bn' ? s.nameBn : s.nameEn}
                            </span>
                          </div>
                          <span className="text-[11px] font-mono font-bold text-slate-600 bg-white px-2 py-0.5 rounded border border-slate-200">
                            {count}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      {t('কঠিনতা ফিল্টার', 'Difficulty Filter')}
                    </label>
                    <select
                      value={difficultyFilter}
                      onChange={e => setDifficultyFilter(e.target.value as 'all' | QuestionDifficulty)}
                      className="w-full p-2.5 rounded-xl border border-slate-300 text-xs bg-white font-semibold"
                    >
                      <option value="all">{t('সব কঠিনতা', 'All Difficulties')}</option>
                      <option value="easy">Easy</option>
                      <option value="medium">Medium</option>
                      <option value="hard">Hard</option>
                    </select>
                  </div>

                  {selectionMode === 'filtered' && (
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-900 flex items-center">
                      {t(
                        `ফিল্টারকৃত মোট ${poolTotal}টি প্রশ্ন (সর্বোচ্চ ৫০০টি) যুক্ত হবে।`,
                        `All ${Math.min(500, poolTotal)} matching questions will be added.`
                      )}
                    </div>
                  )}
                </div>

                {selectionMode === 'random' && (
                  <div className="space-y-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                    {questionSourceMode === 'combined' && (
                      <label className="inline-flex items-center gap-2 text-xs font-bold text-[#102A43] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={useSourceSplit}
                          onChange={e => setUseSourceSplit(e.target.checked)}
                          className="rounded accent-[#102A43]"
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
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            {t('সাধারণ ব্যাংক প্রশ্ন সংখ্যা', 'General Bank Count')}
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={500}
                            value={generalCount}
                            onChange={e => setGeneralCount(Math.max(0, Number(e.target.value) || 0))}
                            className="w-full p-2.5 rounded-xl border border-slate-300 font-mono font-bold text-xs bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            {t('বিগত বছরের প্রশ্ন সংখ্যা', 'Previous Year Count')}
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={500}
                            value={pyqCount}
                            onChange={e => setPyqCount(Math.max(0, Number(e.target.value) || 0))}
                            className="w-full p-2.5 rounded-xl border border-slate-300 font-mono font-bold text-xs bg-white"
                          />
                        </div>
                      </div>
                    ) : (
                      <div>
                        <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1.5">
                          {t('প্রশ্নের সংখ্যা (Random Count)', 'Random Question Count')}
                        </label>
                        <div className="grid grid-cols-5 gap-2">
                          {[10, 25, 50, 100].map(cnt => (
                            <button
                              key={cnt}
                              type="button"
                              onClick={() => setRandomCount(cnt)}
                              className={`py-2 rounded-xl font-black text-xs border cursor-pointer ${
                                randomCount === cnt
                                  ? 'bg-[#102A43] text-[#D4AF37] border-[#102A43]'
                                  : 'bg-white text-slate-700 border-slate-300'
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
                            className="px-2 py-2 rounded-xl border border-slate-300 font-mono font-bold text-xs text-center bg-white"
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
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div className="flex items-center gap-2 flex-1">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                      <input
                        type="text"
                        placeholder={t('প্রশ্ন বা ধারা খুঁজুন...', 'Search questions...')}
                        value={manualSearch}
                        onChange={e => setManualSearch(e.target.value)}
                        className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                      />
                    </div>
                    <select
                      value={manualSubjectFilter}
                      onChange={e => setManualSubjectFilter(e.target.value)}
                      className="py-1.5 px-2 rounded-lg border border-slate-300 text-xs bg-white font-semibold"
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
                    <span className="font-bold text-[#102A43]">
                      {t('নির্বাচিত:', 'Selected:')} <strong>{manualSelectedIds.size}</strong>
                    </span>
                    {manualSelectedIds.size > 0 && (
                      <button
                        type="button"
                        onClick={() => setManualSelectedIds(new Set())}
                        className="text-rose-600 hover:underline font-bold cursor-pointer"
                      >
                        {t('মুছুন', 'Clear')}
                      </button>
                    )}
                  </div>
                </div>

                <div className="max-h-60 overflow-y-auto space-y-1.5 border border-slate-200 rounded-xl p-2 divide-y divide-slate-100">
                  {poolItems.length === 0 ? (
                    <p className="text-center text-xs text-slate-500 py-4">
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
                            isChecked ? 'bg-amber-50/80 border border-amber-300' : 'hover:bg-slate-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => {}}
                            className="mt-1 rounded text-[#102A43] focus:ring-[#102A43]"
                          />
                          <div className="space-y-0.5 flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.2 rounded ${
                                  q.bankType === 'previous_year'
                                    ? 'bg-amber-100 text-amber-900'
                                    : 'bg-emerald-100 text-emerald-900'
                                }`}
                              >
                                {q.bankType === 'previous_year' ? `PYQ ${q.examYear || ''}` : 'General'}
                              </span>
                              <span className="font-mono text-[10px] font-bold text-slate-700 bg-slate-100 px-1.5 py-0.2 rounded">
                                {sub?.code || 'LAW'}
                              </span>
                              {q.legalReference && (
                                <span className="text-[10px] text-slate-600 bg-slate-50 px-1.5 py-0.2 rounded border border-slate-200">
                                  {q.legalReference}
                                </span>
                              )}
                            </div>
                            <p className="text-xs font-semibold text-slate-900 truncate">
                              {language === 'bn' ? q.questionBn : q.questionEn || q.questionBn}
                            </p>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="flex items-center justify-between text-xs text-slate-600">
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
                      className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-bold disabled:opacity-40 cursor-pointer flex items-center gap-1"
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
                      className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-bold disabled:opacity-40 cursor-pointer flex items-center gap-1"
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
          <div className="space-y-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
            <h4 className="font-bold text-[#102A43] flex items-center gap-2 text-sm">
              <Clock className="w-4 h-4 text-[#D4AF37]" />
              <span>{t('৩. পরীক্ষার সময়সীমা ও স্কোরিং বিধি', '3. Duration & Scoring Rules')}</span>
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  {t('পরীক্ষার সময়সীমা (মিনিট)', 'Duration (Minutes)')}
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {[15, 30, 45, 60].map(mins => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setDurationMinutes(mins)}
                      className={`py-2 rounded-xl text-xs font-black transition border cursor-pointer ${
                        durationMinutes === mins
                          ? 'bg-[#102A43] text-white border-[#102A43]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {mins} মি.
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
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
                      className={`py-2 rounded-xl text-xs font-bold transition border cursor-pointer ${
                        negativeMarkRatio === neg.val
                          ? 'bg-[#102A43] text-white border-[#102A43]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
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
          <div className="space-y-3 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
            <h4 className="font-bold text-[#102A43] flex items-center gap-2 text-sm">
              <ShieldCheck className="w-4 h-4 text-[#D4AF37]" />
              <span>{t('৪. এক্সেস ক্যাটাগরি ও প্রকাশ নীতি', '4. Access Tier & Schedule')}</span>
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-2">
                <div
                  onClick={() => setIsPaid(true)}
                  className={`p-3 rounded-xl border flex items-center justify-between cursor-pointer ${
                    isPaid ? 'bg-amber-50 border-[#D4AF37]' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Lock className="w-4 h-4 text-[#102A43]" />
                    <span className="font-bold text-xs">{t('পেইড মডেল টেস্ট (Pro)', 'Paid Pro Test')}</span>
                  </div>
                  <input type="radio" checked={isPaid} onChange={() => {}} />
                </div>
                <div
                  onClick={() => setIsPaid(false)}
                  className={`p-3 rounded-xl border flex items-center justify-between cursor-pointer ${
                    !isPaid ? 'bg-emerald-50 border-emerald-500' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Gift className="w-4 h-4 text-emerald-700" />
                    <span className="font-bold text-xs">{t('ফ্রি সবার জন্য', 'Free for All')}</span>
                  </div>
                  <input type="radio" checked={!isPaid} onChange={() => {}} />
                </div>
              </div>

              <div className="space-y-2">
                <div
                  onClick={() => setLaunchStatus('live_now')}
                  className={`p-3 rounded-xl border flex items-center justify-between cursor-pointer ${
                    launchStatus === 'live_now'
                      ? 'bg-emerald-50 border-emerald-500'
                      : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Play className="w-4 h-4 text-emerald-700 fill-current" />
                    <span className="font-bold text-xs">{t('তৎক্ষণাৎ লাইভ চালু করুন', 'Launch Live Now')}</span>
                  </div>
                  <input type="radio" checked={launchStatus === 'live_now'} onChange={() => {}} />
                </div>
                <div
                  onClick={() => setLaunchStatus('scheduled')}
                  className={`p-3 rounded-xl border space-y-2 cursor-pointer ${
                    launchStatus === 'scheduled'
                      ? 'bg-amber-50 border-[#D4AF37]'
                      : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Calendar className="w-4 h-4 text-[#102A43]" />
                      <span className="font-bold text-xs">{t('ভবিষ্যতের তারিখে শিডিউল', 'Schedule Date')}</span>
                    </div>
                    <input type="radio" checked={launchStatus === 'scheduled'} onChange={() => {}} />
                  </div>
                  {launchStatus === 'scheduled' && (
                    <input
                      type="datetime-local"
                      value={scheduledDate}
                      onChange={e => setScheduledDate(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs bg-white font-mono"
                    />
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 sm:p-5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            disabled={isCreating}
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-100 font-bold text-xs cursor-pointer"
          >
            {t('বাতিল করুন', 'Cancel')}
          </button>

          <button
            type="button"
            disabled={isCreating}
            onClick={() => void handleCreateExam(false)}
            className="px-6 py-2.5 rounded-xl bg-[#102A43] hover:bg-[#243B53] disabled:opacity-60 text-[#D4AF37] border border-[#D4AF37] font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-sm cursor-pointer"
          >
            <Save className="w-4 h-4 text-[#D4AF37]" />
            <span>
              {isCreating
                ? t('তৈরি হচ্ছে...', 'Creating Snapshot...')
                : t('সমন্বিত মডেল টেস্ট তৈরি করুন', 'Create Unified Model Test')}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
