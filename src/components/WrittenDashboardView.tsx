import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Crown,
  FileEdit,
  FileText,
  Library,
  PenTool,
  Scale,
  TrendingUp
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiFetchMyWrittenSubmissions } from '../lib/api';
import { WrittenModelExamsView } from './WrittenModelExamsView';
import type { WrittenSubmission } from '../types';

export const WrittenDashboardView: React.FC = () => {
  const {
    t,
    isLoggedIn,
    setActiveScreen,
    setStudyMaterialCategory,
    openSubscriptionModal,
    packageAccess,
    syllabusProgress
  } = useApp();

  const [submissions, setSubmissions] = useState<WrittenSubmission[]>([]);

  useEffect(() => {
    if (!isLoggedIn) {
      setSubmissions([]);
      return;
    }
    let cancelled = false;
    apiFetchMyWrittenSubmissions()
      .then(res => {
        if (!cancelled && res.ok && res.data?.submissions) {
          setSubmissions(res.data.submissions);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isLoggedIn]);

  const submissionSummary = useMemo(() => {
    let submitted = 0;
    let reviewed = 0;
    let drafts = 0;
    for (const s of submissions) {
      if (s.status === 'reviewed') reviewed += 1;
      else if (s.status === 'submitted') submitted += 1;
      else drafts += 1;
    }
    return { total: submissions.length, submitted, reviewed, drafts };
  }, [submissions]);

  const isFreeTier = packageAccess.accessLevel === 'free';

  const openMaterialsCategory = (category: 'dhara' | 'question_answer' | 'drafting' | 'problem_solution') => {
    setStudyMaterialCategory(category);
    setActiveScreen('study_materials');
  };

  return (
    <div className="space-y-6 pb-16">
      {/* Header + Back */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => setActiveScreen('dashboard')}
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-[#102A43] dark:hover:text-[#D4AF37] transition mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('মূল ড্যাশবোর্ডে ফিরে যান', 'Back to Main Dashboard')}</span>
          </button>

          <p className="text-xs font-bold uppercase tracking-wider text-[#0D9488] dark:text-teal-400">
            {t('লিখিত প্রস্তুতি হাব', 'Written Preparation Hub')}
          </p>
          <h1 className="text-2xl sm:text-3xl font-black text-[#102A43] dark:text-white tracking-tight mt-0.5">
            {t('Written Preparation', 'Written Preparation')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            {t(
              '৭টি মূল আইনের স্টাডি ম্যাটেরিয়াল, ধারা, প্রশ্ন-উত্তর, ড্রাফটিং, প্রবলেম সল্যুশন এবং উত্তরপত্র মূল্যায়ন।',
              '7-subject Study Materials, Dhara, Q&A, Drafting, Problem Solutions, Written Answer Submission, and Evaluation.'
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setActiveScreen('written_mode')}
          className="px-4 py-2.5 min-h-[44px] rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37]/60 text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer self-start sm:self-auto shrink-0"
        >
          <FileEdit className="w-4 h-4 shrink-0" />
          <span>{t('উত্তর লেখা ও জমা দিন', 'Write & Submit Answers')}</span>
        </button>
      </div>

      <WrittenModelExamsView />

      {/* Free Account Tier Notice for Written */}
      {isFreeTier && (
        <div className="rounded-2xl border border-teal-200 dark:border-teal-800/70 bg-white dark:bg-slate-900 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-bold text-[#0D9488] dark:text-teal-400">
              {t('ফ্রি লিখিত স্টাডি সুবিধা', 'Free Written Study Access')}
            </p>
            <h2 className="text-base font-black text-[#102A43] dark:text-white">
              {t(
                'CPC ও SRA বিষয়ের Study Materials স্থায়ীভাবে ফ্রি',
                'CPC & SRA Study Materials are Permanently Free'
              )}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {t(
                'অন্য ৫টি আইন (CrPC, Penal Code, Evidence, Limitation, Bar Ethics) ও পূর্ণাঙ্গ লিখিত মডিউল আনলক করতে পেইড সাবস্ক্রিপশন গ্রহণ করুন।',
                'Upgrade to a paid subscription to unlock the other 5 acts (CrPC, Penal Code, Evidence, Limitation, Bar Ethics) and full written tools.'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => openSubscriptionModal()}
            className="px-4 py-2.5 min-h-[44px] rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37]/60 font-bold text-xs flex items-center gap-1.5 cursor-pointer shrink-0 self-start sm:self-auto"
          >
            <Crown className="w-3.5 h-3.5" />
            <span>{t('পেইড প্যাকেজ দেখুন', 'View Paid Plans')}</span>
          </button>
        </div>
      )}

      {/* 6 Structured Written Cards */}
      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {/* 1. 7-subject Study Materials */}
        <button
          type="button"
          onClick={() => openMaterialsCategory('dhara')}
          className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#102A43] dark:hover:border-[#D4AF37]/70 transition text-left flex flex-col justify-between gap-4 cursor-pointer"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center shrink-0">
              <Library className="w-5 h-5" />
            </div>
            <ArrowRight className="w-4 h-4 text-slate-400" />
          </div>
          <div>
            <h2 className="text-base font-black text-[#102A43] dark:text-white">
              {t('৭টি বিষয়ের Study Materials', '7-Subject Study Materials')}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
              {t(
                'CPC ও SRA স্থায়ীভাবে ফ্রি; বাকি ৫টি আইন পেইড প্যাকেজে সম্পূর্ণ পাঠযোগ্য।',
                'CPC & SRA free permanently; all 7 canonical subjects unlocked on Paid plans.'
              )}
            </p>
          </div>
        </button>

        {/* 2. ধারা (Statutory Sections) */}
        <button
          type="button"
          onClick={() => openMaterialsCategory('dhara')}
          className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#102A43] dark:hover:border-[#D4AF37]/70 transition text-left flex flex-col justify-between gap-4 cursor-pointer"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="w-11 h-11 rounded-xl bg-teal-50 dark:bg-teal-950/40 text-[#0D9488] dark:text-teal-400 flex items-center justify-center shrink-0">
              <BookOpen className="w-5 h-5" />
            </div>
            <ArrowRight className="w-4 h-4 text-slate-400" />
          </div>
          <div>
            <h2 className="text-base font-black text-[#102A43] dark:text-white">
              {t('ধারা (Statutory Sections)', 'Dhara (Statutory Sections)')}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
              {t(
                'মূল আইনের অধ্যায় ও ধারাভিত্তিক সাজানো নোট ও বুকমার্কিং।',
                'Structured bare-act sections, chapter notes, and bookmarking reader.'
              )}
            </p>
          </div>
        </button>

        {/* 3. প্রশ্ন-উত্তর (Written Q&A) */}
        <button
          type="button"
          onClick={() => openMaterialsCategory('question_answer')}
          className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#102A43] dark:hover:border-[#D4AF37]/70 transition text-left flex flex-col justify-between gap-4 cursor-pointer"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#102A43] dark:text-[#D4AF37] flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <ArrowRight className="w-4 h-4 text-slate-400" />
          </div>
          <div>
            <h2 className="text-base font-black text-[#102A43] dark:text-white">
              {t('প্রশ্ন-উত্তর (Written Q&A)', 'Question & Answer')}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
              {t(
                'বিষয়ভিত্তিক লিখিত প্রশ্ন ও মানসম্মত আদর্শ উত্তর পাঠ করুন।',
                'Subject-wise subjective written prompts and model answers.'
              )}
            </p>
          </div>
        </button>

        {/* 4. Drafting */}
        <button
          type="button"
          onClick={() => setActiveScreen('drafting')}
          className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#102A43] dark:hover:border-[#D4AF37]/70 transition text-left flex flex-col justify-between gap-4 cursor-pointer"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="w-11 h-11 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-[#B38E22] dark:text-[#D4AF37] flex items-center justify-center shrink-0">
              <PenTool className="w-5 h-5" />
            </div>
            <ArrowRight className="w-4 h-4 text-slate-400" />
          </div>
          <div>
            <h2 className="text-base font-black text-[#102A43] dark:text-white">
              {t('Drafting (আরজি ও জবাব)', 'Drafting Guides')}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
              {t(
                'আরজি, লিখিত জবাব, হলফনামা, দরখাস্ত ও লিগ্যাল নোটিশের আদর্শ নমুনা।',
                'Templates for Plaints, Written Statements, Affidavits, Petitions & Legal Notices.'
              )}
            </p>
          </div>
        </button>

        {/* 5. Problem Solution */}
        <button
          type="button"
          onClick={() => setActiveScreen('problem_solution')}
          className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#102A43] dark:hover:border-[#D4AF37]/70 transition text-left flex flex-col justify-between gap-4 cursor-pointer"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="w-11 h-11 rounded-xl bg-teal-50 dark:bg-teal-950/40 text-[#0D9488] dark:text-teal-400 flex items-center justify-center shrink-0">
              <Scale className="w-5 h-5" />
            </div>
            <ArrowRight className="w-4 h-4 text-slate-400" />
          </div>
          <div>
            <h2 className="text-base font-black text-[#102A43] dark:text-white">
              {t('Problem Solution', 'Problem Solutions')}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
              {t(
                'বাস্তব আইনি সমস্যার প্রযোজ্য ধারা ও ধাপে ধাপে বিশ্লেষণ।',
                'Practical legal scenarios with statutory provisions and step-by-step analysis.'
              )}
            </p>
          </div>
        </button>

        {/* 6. Written Answer Submission + Evaluation & Feedback */}
        <button
          type="button"
          onClick={() => setActiveScreen('written_mode')}
          className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-[#D4AF37]/60 hover:border-[#D4AF37] transition text-left flex flex-col justify-between gap-4 cursor-pointer"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <ArrowRight className="w-4 h-4 text-[#D4AF37]" />
          </div>
          <div>
            <h2 className="text-base font-black text-[#102A43] dark:text-white">
              {t('Written Answer Submission ও মূল্যায়ন', 'Written Answer Submission & Feedback')}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
              {t(
                'খসড়া সংরক্ষণ, উত্তর জমা ও অ্যাডমিনের লিখিত মূল্যায়ন/মন্তব্য দেখুন।',
                'Save drafts, submit written answers, and view instructor evaluation & marks.'
              )}
            </p>
            <p className="text-[11px] font-mono tabular-nums font-bold text-[#0D9488] dark:text-teal-400 mt-2">
              {t(
                `জমাকৃত: ${submissionSummary.submitted + submissionSummary.reviewed} · মূল্যায়িত: ${submissionSummary.reviewed} · খসড়া: ${submissionSummary.drafts}`,
                `Submitted: ${submissionSummary.submitted + submissionSummary.reviewed} · Reviewed: ${submissionSummary.reviewed} · Drafts: ${submissionSummary.drafts}`
              )}
            </p>
          </div>
        </button>
      </section>

      {/* Compact Syllabus Progress Card */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/40 text-[#0D9488] dark:text-teal-400 flex items-center justify-center shrink-0">
              <TrendingUp className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-black text-[#102A43] dark:text-white">
                {t('সিলেবাস সম্পূর্ণতার অগ্রগতি', 'Syllabus Completion Progress')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {syllabusProgress?.completedItems ?? 0} / {syllabusProgress?.totalItems ?? 0}{' '}
                {t('টি পাঠ সম্পন্ন', 'topics completed')} ·{' '}
                <span className="font-bold text-[#0D9488] dark:text-teal-400">
                  {syllabusProgress?.overallPercentage ?? 0}%
                </span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setActiveScreen('syllabus_progress')}
            className="px-4 py-2 min-h-[40px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#102A43] dark:text-slate-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
          >
            <span>{t('বিস্তারিত সিলেবাস প্রোগ্রেস', 'View Syllabus Progress')}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </section>
    </div>
  );
};
