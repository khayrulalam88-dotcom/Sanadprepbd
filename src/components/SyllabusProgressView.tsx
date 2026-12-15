import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crown,
  Lock,
  Play,
  RefreshCw,
  TrendingUp
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { ContentCategoryKey } from '../types';

export const SyllabusProgressView: React.FC = () => {
  const {
    language,
    t,
    syllabusProgress,
    syllabusLoading,
    refreshSyllabusProgress,
    setActiveScreen,
    openSubscriptionModal
  } = useApp();

  const [expandedSubjects, setExpandedSubjects] = useState<Set<string>>(
    () => new Set(['sub_cpc', 'sub_sra'])
  );

  useEffect(() => {
    void refreshSyllabusProgress();
  }, [refreshSyllabusProgress]);

  const toggleSubjectAccordion = (subId: string) => {
    setExpandedSubjects(prev => {
      const next = new Set(prev);
      if (next.has(subId)) next.delete(subId);
      else next.add(subId);
      return next;
    });
  };

  const handleOpenCategoryScreen = (cat: ContentCategoryKey) => {
    if (cat === 'drafting') {
      setActiveScreen('drafting');
    } else if (cat === 'problem_solution') {
      setActiveScreen('problem_solution');
    } else if (cat === 'question_answer') {
      setActiveScreen('written_mode');
    } else {
      setActiveScreen('study_materials');
    }
  };

  const handleContinueLearning = () => {
    const rec = syllabusProgress?.nextRecommendedItem;
    if (!rec) {
      setActiveScreen('study_materials');
      return;
    }
    handleOpenCategoryScreen(rec.contentCategory);
  };

  return (
    <div className="space-y-6 pb-16">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center shrink-0">
            <TrendingUp className="w-6 h-6" />
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#0D9488] dark:text-teal-400">
              {t('৭টি আইন × ৪টি ক্যাটাগরি', '7 Canonical Acts × 4 Categories')}
            </p>
            <h1 className="text-xl sm:text-2xl font-black text-[#102A43] dark:text-white mt-0.5">
              {t('সিলেবাস সম্পূর্ণতার ড্যাশবোর্ড', 'Syllabus Completion Dashboard')}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              {t(
                'প্রতিটি পাঠ "সম্পন্ন করেছি" চিহ্নিত করার সাথে সাথে প্রকৃত অগ্রগতি হিসাব করা হয় — স্বয়ংক্রিয়ভাবে ভুয়া নম্বর যোগ হয় না।',
                'Calculated strictly from your explicit "Completed" confirmations across all published topics.'
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveScreen('dashboard')}
            className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('ড্যাশবোর্ড', 'Dashboard')}</span>
          </button>

          <button
            type="button"
            disabled={syllabusLoading}
            onClick={() => void refreshSyllabusProgress()}
            className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-[#102A43] dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syllabusLoading ? 'animate-spin' : ''}`} />
            <span>{t('হালনাগাদ', 'Refresh')}</span>
          </button>

          <button
            type="button"
            onClick={handleContinueLearning}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37]/60 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{t('পড়া চালিয়ে যান', 'Continue Learning')}</span>
          </button>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 tabular-nums">
        <div className="bg-[#102A43] text-white rounded-2xl p-4 sm:p-5 border border-[#243B53]">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300 block">
            {t('মোট অগ্রগতি', 'Overall Completion')}
          </span>
          <strong className="text-2xl sm:text-3xl font-black font-mono text-[#D4AF37] block mt-1">
            {syllabusProgress?.overallPercentage ?? 0}%
          </strong>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200 dark:border-slate-800">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
            {t('মোট প্রকাশিত পাঠ', 'Total Topics')}
          </span>
          <strong className="text-2xl sm:text-3xl font-black font-mono text-[#102A43] dark:text-white block mt-1">
            {syllabusProgress?.totalItems ?? 0}
          </strong>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200 dark:border-slate-800">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
            {t('সম্পন্ন পাঠ', 'Completed Topics')}
          </span>
          <strong className="text-2xl sm:text-3xl font-black font-mono text-[#0D9488] dark:text-teal-400 block mt-1">
            {syllabusProgress?.completedItems ?? 0}
          </strong>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200 dark:border-slate-800">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
            {t('অবশিষ্ট পাঠ', 'Remaining Topics')}
          </span>
          <strong className="text-2xl sm:text-3xl font-black font-mono text-amber-700 dark:text-amber-400 block mt-1">
            {syllabusProgress?.remainingItems ?? 0}
          </strong>
        </div>
      </div>

      {/* Overall Progress Bar + Free Access Notice */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold tabular-nums">
          <span className="text-[#102A43] dark:text-white">
            {t('সমন্বিত বার কাউন্সিল সিলেবাস সম্পূর্ণতা', 'Consolidated Bar Council Syllabus Progress')}
          </span>
          <span className="text-[#0D9488] dark:text-teal-400">
            {syllabusProgress?.completedItems ?? 0} / {syllabusProgress?.totalItems ?? 0} ({syllabusProgress?.overallPercentage ?? 0}%)
          </span>
        </div>

        <div className="w-full h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
          <div
            className="h-full bg-[#0D9488] dark:bg-teal-400 transition-all duration-300"
            style={{ width: `${Math.min(100, Math.max(0, syllabusProgress?.overallPercentage ?? 0))}%` }}
          />
        </div>

        {syllabusProgress?.isTrialRestricted && (
          <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200 bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 p-3 rounded-xl">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Lock className="w-4 h-4 shrink-0" />
              <span>
                {t(
                  'ফ্রি অ্যাকাউন্টে CPC ও SRA স্থায়ীভাবে আনলক রয়েছে। বাকি ৫টি বিষয় সম্পূর্ণ আনলক করতে সাবস্ক্রিপশন পাস চালু করুন।',
                  'CPC & SRA are permanently unlocked on Free accounts. Activate a paid pass to unlock all 7 acts.'
                )}
              </span>
            </span>
            <button
              type="button"
              onClick={() => openSubscriptionModal()}
              className="px-3 py-1.5 rounded-lg bg-[#102A43] text-[#D4AF37] font-bold text-xs inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <Crown className="w-3.5 h-3.5" />
              <span>{t('আনলক করুন', 'Upgrade')}</span>
            </button>
          </div>
        )}
      </div>

      {/* 7 Subject Progress Cards with Expandable 4-Category Breakdown */}
      <section className="space-y-3">
        <h2 className="text-base sm:text-lg font-black text-[#102A43] dark:text-white">
          {t('৭টি বিষয়ভিত্তিক সিলেবাস অগ্রগতি', 'Subject-Wise Breakdown (7 Canonical Laws)')}
        </h2>

        <div className="space-y-3">
          {(syllabusProgress?.subjects || []).map(sub => {
            const isOpen = expandedSubjects.has(sub.subjectId);
            return (
              <div
                key={sub.subjectId}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => toggleSubjectAccordion(sub.subjectId)}
                  aria-expanded={isOpen}
                  className="w-full p-4 sm:p-5 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition cursor-pointer"
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-mono font-black text-[#102A43] dark:text-[#D4AF37]">
                        {sub.code}
                      </span>
                      <span className="text-sm sm:text-base font-black text-[#102A43] dark:text-white">
                        {language === 'bn' ? sub.nameBn : sub.nameEn}
                      </span>
                      {sub.locked && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                          <Lock className="w-3 h-3" />
                          <span>{t('পেইড পাসে আনলক', 'Paid Pass')}</span>
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3">
                      <div className="flex-1 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full transition-all duration-300 ${
                            sub.locked ? 'bg-slate-400' : 'bg-[#0D9488] dark:bg-teal-400'
                          }`}
                          style={{ width: `${sub.percentage}%` }}
                        />
                      </div>
                      <span className="text-xs font-mono tabular-nums font-bold text-[#102A43] dark:text-slate-200 w-24 text-right shrink-0">
                        {sub.completedItems}/{sub.totalItems} ({sub.percentage}%)
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center text-xs font-bold text-slate-500 dark:text-slate-400">
                    <span>{isOpen ? t('সংক্ষিপ্ত', 'Hide') : t('৪ ক্যাটাগরি', '4 Categories')}</span>
                    {isOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </div>
                </button>

                {isOpen && (
                  <div className="px-4 sm:px-5 pb-4 pt-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/30 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    {sub.categories.map(cat => (
                      <div
                        key={cat.category}
                        className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-2.5"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2 text-xs font-bold">
                            <span className="text-[#102A43] dark:text-white">
                              {language === 'bn' ? cat.labelBn : cat.labelEn}
                            </span>
                            <span className="font-mono tabular-nums text-[#0D9488] dark:text-teal-400">
                              {cat.percentage}%
                            </span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 mt-2 overflow-hidden">
                            <div
                              className="h-full bg-[#0D9488] dark:bg-teal-400"
                              style={{ width: `${cat.percentage}%` }}
                            />
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 tabular-nums">
                            {cat.completedItems} / {cat.totalItems} {t('সম্পন্ন', 'done')} · {cat.remainingItems}{' '}
                            {t('বাকি', 'left')}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleOpenCategoryScreen(cat.category)}
                          className="text-[11px] font-bold text-[#102A43] dark:text-[#D4AF37] hover:underline inline-flex items-center gap-1 cursor-pointer self-start"
                        >
                          <span>{t('পড়া শুরু করুন', 'Open Module')}</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Recently Completed Topics */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-black text-[#102A43] dark:text-white">
            {t('সাম্প্রতিক সম্পন্নকৃত পাঠসমূহ', 'Recently Completed Topics')}
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {syllabusProgress?.recentlyCompleted?.length ?? 0}
          </span>
        </div>

        {!syllabusProgress?.recentlyCompleted?.length ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
            {t(
              'স্টাডি ম্যাটেরিয়াল, লিখিত বা ড্রাফটিং পাঠ পড়ার পর "সম্পন্ন করেছি" বাটনে ক্লিক করলে এখানে সংরক্ষিত হবে।',
              'Topics you confirm with "Mark Done" across Study Materials, Drafting, Written Mode, or Problem Solutions will appear here.'
            )}
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {syllabusProgress.recentlyCompleted.map(rec => (
              <div
                key={rec.itemKey}
                className="py-2.5 flex items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-[#0D9488] dark:text-teal-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="font-bold text-[#102A43] dark:text-white truncate">
                      {language === 'bn' ? rec.titleBn : rec.titleEn || rec.titleBn}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {rec.subjectId.replace('sub_', '').toUpperCase()} · {rec.contentCategory.replace('_', ' ')}
                    </p>
                  </div>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                  {new Date(rec.completedAt).toLocaleDateString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
