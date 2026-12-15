import React from 'react';
import { useApp } from '../context/AppContext';
import { getPackageAccessDenialMessage } from '../utils/packageAccess';
import {
  Clock,
  CheckCircle,
  TrendingUp,
  Sparkles,
  Lock,
  History,
  BookOpen,
  Heart,
  PenTool,
  Scale,
  Library
} from 'lucide-react';

export const SubjectsView: React.FC = () => {
  const {
    language,
    t,
    subjects,
    questions,
    totalQuestionCount,
    overallPracticeProgress,
    startSubjectPractice,
    startPreviousYearPractice,
    getSubjectProgress,
    answeredQuestions,
    openSubscriptionModal,
    isProSubscribed,
    packageAccess,
    hasCapability,
    isSubjectUnlocked,
    packages,
    setActiveScreen
  } = useApp();

  const canPracticeSubjects = hasCapability('subjectPractice');
  const canPracticePyq = hasCapability('pyqPractice');
  const isTrialTour = Boolean(packageAccess.accessLevel === 'free');

  const fallbackTotalAll = Math.max(questions.length, totalQuestionCount);
  const answeredQuestionIds = Object.keys(answeredQuestions);
  const totalQuestionsAllSubjects =
    overallPracticeProgress.totalPublished > 0
      ? overallPracticeProgress.totalPublished
      : fallbackTotalAll;
  const totalAnsweredAllSubjects =
    overallPracticeProgress.totalPublished > 0
      ? overallPracticeProgress.uniqueAnswered
      : answeredQuestionIds.length;
  const overallPercentage =
    overallPracticeProgress.totalPublished > 0
      ? overallPracticeProgress.percentage
      : totalQuestionsAllSubjects > 0
      ? Math.min(100, Math.round((totalAnsweredAllSubjects / totalQuestionsAllSubjects) * 100))
      : 0;

  let totalCorrectAll = 0;
  if (overallPracticeProgress.totalPublished > 0) {
    subjects.forEach(s => {
      totalCorrectAll += getSubjectProgress(s.id).correctCount;
    });
  } else {
    answeredQuestionIds.forEach(id => {
      if (answeredQuestions[id]?.isCorrect) {
        totalCorrectAll++;
      }
    });
  }
  const overallAccuracy =
    totalAnsweredAllSubjects > 0
      ? Math.round((totalCorrectAll / totalAnsweredAllSubjects) * 100)
      : 0;

  return (
    <div className="space-y-8 pb-16 max-w-7xl mx-auto">
      {/* Title */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <span className="text-xs font-bold text-[#102A43] dark:text-[#D4AF37] uppercase tracking-wider">
            Sanad Prep BD · {t('সিলেবাস কাঠামো ও অগ্রগতি', 'Syllabus Framework & Progress')}
          </span>
          <h1 className="text-2xl sm:text-3xl font-black text-[#102A43] dark:text-white tracking-tight mt-1">
            {t(
              'বার কাউন্সিল নির্ধারিত বিষয়ভিত্তিক অনুশীলন ও অগ্রগতি',
              'Bar Council Statutory Subjects Practice & Progress'
            )}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            {t(
              'সিলেবাসের ৭টি মূল আইনের প্রতিটি প্রশ্নের অনুশীলন স্থিতি ও প্রগ্রেস বার পর্যবেক্ষণ করুন',
              'Practice every published question and track completion across all 7 Bar Council statutory subjects'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveScreen('favourites')}
            className="px-4 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-xs"
          >
            <Heart className="w-4 h-4 fill-current" />
            <span>{t('প্রিয় প্রশ্ন', 'Favourites')}</span>
          </button>

          <button
            type="button"
            onClick={() => startPreviousYearPractice('all')}
            className="px-4 py-2.5 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs flex items-center gap-2 cursor-pointer shadow-xs"
          >
            {!canPracticePyq && <Lock className="w-3.5 h-3.5" />}
            <History className="w-4 h-4" />
            <span>{t('বিগত বছরের প্রশ্ন অনুশীলন (২০১২+)', 'Previous Year Practice (2012+)')}</span>
          </button>
        </div>
      </div>

      {/* 2-Subject Permanent Free Access Banner */}
      {isTrialTour && (
        <div className="bg-gradient-to-r from-[#102A43]/5 via-amber-500/10 to-transparent dark:from-slate-900 dark:via-amber-950/30 dark:to-slate-900 rounded-3xl p-5 sm:p-6 border border-[#D4AF37]/70 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-extrabold text-[#B38E22] dark:text-[#D4AF37] uppercase tracking-wider">
              {t('স্থায়ী ফ্রি প্রস্তুতি (CPC ও SRA)', 'Permanent Free Subjects (CPC & SRA)')}
            </p>
            <h3 className="text-base sm:text-lg font-black text-[#102A43] dark:text-white">
              {t(
                'দেওয়ানি কার্যবিধি (CPC) ও সুনির্দিষ্ট প্রতিকার আইন (SRA) স্থায়ীভাবে আনলক রয়েছে',
                'CPC & Specific Relief Act (SRA) are Permanently Unlocked'
              )}
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
              {t(
                'ফ্রি অ্যাকাউন্টে আপনি এই ২টি মূল আইনের পূর্ণ অনুশীলন করতে পারবেন। বাকি ৫টি আইন ও সম্পূর্ণ ৭টি বিষয়ের অনুশীলন আনলক করতে যেকোনো পেইড প্যাকেজ বেছে নিন।',
                'You can practice these 2 core subjects permanently on a free account. Upgrade to any paid package to unlock all 7 statutory subjects.'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => openSubscriptionModal(packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id)}
            className="px-5 py-2.5 rounded-xl bg-[#D4AF37] hover:bg-[#b89528] text-[#102A43] font-black text-xs shrink-0 transition flex items-center justify-center gap-2 shadow-sm cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-[#102A43]" />
            <span>{t('সব ৭টি বিষয় আনলক করুন', 'Unlock All 7 Subjects')}</span>
          </button>
        </div>
      )}

      {/* Paid Subscription Requirement Banner when Subject Practice is locked */}
      {!canPracticeSubjects && (
        <div className="bg-gradient-to-r from-amber-500/10 via-[#102A43]/5 to-transparent dark:from-amber-950/30 dark:via-slate-900 dark:to-slate-900 rounded-3xl p-6 border-2 border-[#D4AF37] shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center shrink-0 shadow-sm mt-0.5">
              <Lock className="w-6 h-6 text-[#D4AF37]" />
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-bold">
                <span className="text-[#102A43] dark:text-[#D4AF37]">
                  {t('পেইড সাবস্ক্রিপশন ফিচার', 'Paid Subscription Required')}
                </span>
              </div>
              <h3 className="text-base sm:text-lg font-black text-[#102A43] dark:text-white">
                {t(
                  'সিলেবাস কাঠামো: ৭টি মূল আইনের বিষয়ভিত্তিক অনুশীলন',
                  'Syllabus Framework: 7 Core Statutory Subjects Practice'
                )}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                {getPackageAccessDenialMessage('subjectPractice', language, isProSubscribed)}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => openSubscriptionModal(packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id)}
            className="px-5 py-2.5 rounded-xl bg-[#D4AF37] hover:bg-[#b89528] text-[#102A43] font-black text-xs shrink-0 transition flex items-center justify-center gap-2 shadow-sm cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-[#102A43]" />
            <span>{t('সাবস্ক্রিপশন আনলক করুন', 'Unlock Access')}</span>
          </button>
        </div>
      )}

      {/* Overall Syllabus Practice Completion Card */}
      <div className="bg-gradient-to-br from-[#102A43] via-[#1E3A5F] to-[#0D1F30] rounded-3xl p-6 sm:p-8 text-white shadow-lg relative overflow-hidden border border-slate-700">
        <div className="absolute top-0 right-0 w-72 h-72 bg-[#D4AF37]/10 rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10 space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-2">
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#D4AF37] text-[#102A43] flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5" />
                  {t('সিলেবাস সমাপ্তি ট্র্যাক', 'Syllabus Tracker')}
                </span>
                <span className="text-xs text-slate-300">
                  {t('৭টি অফিসিয়াল আইনের সার্বিক অগ্রগতি', 'Combined 7 Statutory Codes Progress')}
                </span>
              </div>
              <h2 className="text-xl sm:text-2xl font-black text-white">
                {t('সামগ্রিক সিলেবাস প্রস্তুতি সমাপ্তি স্থিতি', 'Overall Syllabus Practice Completion')}
              </h2>
            </div>

            <div className="flex items-center gap-4 bg-white/10 backdrop-blur-md px-5 py-3 rounded-2xl border border-white/15">
              <div className="text-right">
                <div className="text-xs text-slate-300 font-medium">{t('মোট সমাপ্তি হার', 'Completion Rate')}</div>
                <div className="text-2xl sm:text-3xl font-black text-[#D4AF37]">{overallPercentage}%</div>
              </div>
              <div className="h-10 w-px bg-white/20" />
              <div>
                <div className="text-xs text-slate-300 font-medium">{t('গড় নির্ভুলতা', 'Accuracy')}</div>
                <div className="text-2xl sm:text-3xl font-black text-emerald-400">{overallAccuracy}%</div>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-xs text-slate-300 font-semibold">
              <span>
                {t('অনুশীলন সম্পন্ন প্রশ্ন:', 'Answered Questions:')}{' '}
                <strong className="text-white">{totalAnsweredAllSubjects}</strong> / {totalQuestionsAllSubjects}
              </span>
              <span>
                {overallPercentage}% {t('সিলেবাস সমাপ্ত', 'Completed')}
              </span>
            </div>
            <div className="h-4 w-full bg-slate-900/60 rounded-full overflow-hidden p-0.5 border border-white/10 shadow-inner">
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-teal-400 to-[#D4AF37] transition-all duration-700"
                style={{ width: `${Math.max(overallPercentage, totalAnsweredAllSubjects > 0 ? 3 : 0)}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 text-xs">
            <div className="bg-white/5 rounded-xl p-3 border border-white/10">
              <span className="text-slate-400 block">{t('মোট আইন বিষয়', 'Statutory Codes')}</span>
              <strong className="text-white text-sm sm:text-base">৭ টি বিষয়</strong>
            </div>
            <div className="bg-white/5 rounded-xl p-3 border border-white/10">
              <span className="text-slate-400 block">{t('প্রকাশিত প্রশ্ন সম্ভার', 'Published Question Pool')}</span>
              <strong className="text-white text-sm sm:text-base">{totalQuestionsAllSubjects} টি</strong>
            </div>
            <div className="bg-white/5 rounded-xl p-3 border border-white/10">
              <span className="text-slate-400 block">{t('সঠিক উত্তর দিয়েছেন', 'Correct Answers')}</span>
              <strong className="text-emerald-400 text-sm sm:text-base">{totalCorrectAll} টি</strong>
            </div>
            <div className="bg-white/5 rounded-xl p-3 border border-white/10">
              <span className="text-slate-400 block">{t('ভুল উত্তর দিয়েছেন', 'Incorrect Answers')}</span>
              <strong className="text-rose-400 text-sm sm:text-base">
                {Math.max(0, totalAnsweredAllSubjects - totalCorrectAll)} টি
              </strong>
            </div>
          </div>
        </div>
      </div>

      {/* Three Exam Preparation Modes (MCQ, Written, Read-Only Viva) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => setActiveScreen('tests')}
          className="text-left p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#D4AF37] transition cursor-pointer space-y-2"
        >
          <p className="text-[11px] font-mono uppercase font-bold text-[#B38E22] dark:text-[#D4AF37]">
            {t('প্রস্তুতি মোড ০১ · এমসিকিউ', 'Mode 01 · MCQ Exam')}
          </p>
          <h3 className="text-base font-black text-[#102A43] dark:text-white">
            {t('এমসিকিউ ও ৩টি মডেল টেস্ট', 'MCQ & 3 Fixed Model Tests')}
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {t('১০০ নম্বরের লাইভ এমসিকিউ পরীক্ষা, বিষয়ভিত্তিক অনুশীলন ও বিগত বছরের প্রশ্ন।', '100-mark live timed MCQs, subject practice, and PYQ bank.')}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActiveScreen('written_mode')}
          className="text-left p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#D4AF37] transition cursor-pointer space-y-2"
        >
          <p className="text-[11px] font-mono uppercase font-bold text-[#0D9488] dark:text-teal-400">
            {t('প্রস্তুতি মোড ০২ · লিখিত', 'Mode 02 · Written Exam')}
          </p>
          <h3 className="text-base font-black text-[#102A43] dark:text-white">
            {t('লিখিত পরীক্ষা ও উত্তর মূল্যায়ন', 'Written Exam Practice')}
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {t('৭টি আইনে ধারা, প্রশ্ন-উত্তর, ড্রাফটিং ও প্রবলেম সল্যুশনের উত্তর লিখুন ও জমা দিন।', 'Write subjective answers across all 7 subjects, save drafts, and get feedback.')}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActiveScreen('viva_mode')}
          className="text-left p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#D4AF37] transition cursor-pointer space-y-2"
        >
          <p className="text-[11px] font-mono uppercase font-bold text-slate-500 dark:text-slate-400">
            {t('প্রস্তুতি মোড ০৩ · ভাইভা (Read-Only)', 'Mode 03 · Read-Only Viva')}
          </p>
          <h3 className="text-base font-black text-[#102A43] dark:text-white">
            {t('ভাইভা প্রশ্ন ও মডেল উত্তর নির্দেশিকা', 'Viva Board Q&A Guide')}
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {t('মৌখিক পরীক্ষার সম্ভাব্য প্রশ্ন, নির্ভুল উত্তর ও বোর্ড টিপস পড়ুন। (Read-Only)', 'Read-only curated Viva board questions, crisp answers, and examiner tips.')}
          </p>
        </button>
      </div>

      {/* Bar Council Marks Allocation Guide */}
      <div className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center font-black text-lg tabular-nums">
            100
          </div>
          <div>
            <span className="text-xs text-slate-500 dark:text-slate-400 uppercase font-semibold block">
              {t('মোট পূর্ণমান', 'Total Bar Council Marks')}
            </span>
            <span className="text-sm sm:text-base font-bold text-[#102A43] dark:text-white">
              {t('১০০ টি নৈর্ব্যক্তিক প্রশ্ন (এমসিকিউ)', '100 Multiple Choice Questions')}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
          <span className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 rounded-lg font-semibold text-slate-800 dark:text-slate-200">
            <strong>+১.০০</strong> {t('সঠিক উত্তর', 'per correct')}
          </span>
          <span className="px-3 py-1.5 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 rounded-lg font-semibold border border-rose-200 dark:border-rose-800">
            <strong>-০.২৫</strong> {t('ভুল উত্তর কর্তন', 'per wrong answer')}
          </span>
          <span className="px-3 py-1.5 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 rounded-lg font-semibold border border-emerald-200 dark:border-emerald-800">
            <strong>৫০%</strong> {t('পাস মার্ক', 'pass threshold')}
          </span>
        </div>
      </div>

      {/* 7 Subjects Cards with Visual Progress Bar */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {subjects.map(sub => {
          const progress = getSubjectProgress(sub.id);
          const subjectAllowed = canPracticeSubjects && isSubjectUnlocked(sub.id);

          return (
            <div
              key={sub.id}
              className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs hover:border-[#102A43] dark:hover:border-[#D4AF37]/60 hover:shadow-md transition-all flex flex-col justify-between"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2 font-bold">
                    <span className="font-mono text-[#102A43] dark:text-[#D4AF37]">
                      {sub.code}
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="text-slate-700 dark:text-slate-200 tabular-nums">
                      {sub.marksWeight} {t('নম্বর', 'Marks')}
                    </span>
                    {!subjectAllowed && (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span className="text-amber-700 dark:text-amber-400 inline-flex items-center gap-1">
                          <Lock className="w-3 h-3" />
                          <span>{isTrialTour ? t('পেইড লক', 'Locked') : 'Pro'}</span>
                        </span>
                      </>
                    )}
                  </div>

                  {progress.percentage === 100 ? (
                    <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                      <CheckCircle className="w-3.5 h-3.5" />
                      {t('সম্পূর্ণ সম্পন্ন', '100% Completed')}
                    </span>
                  ) : progress.percentage > 0 ? (
                    <span className="text-xs font-bold text-blue-700 dark:text-blue-400 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" />
                      {progress.percentage}% {t('সম্পন্ন', 'Done')}
                    </span>
                  ) : (
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      {t('শুরু হয়নি', 'Not Started')}
                    </span>
                  )}
                </div>

                <h3 className="text-lg font-bold text-[#102A43] dark:text-white mb-1">
                  {language === 'bn' ? sub.nameBn : sub.nameEn}
                </h3>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mb-4">{sub.actTitle}</p>

                {/* Visual Progress Bar Section */}
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 mb-5 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#102A43] dark:text-slate-100 flex items-center gap-1.5">
                      <TrendingUp className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      {t('প্রশ্ন সমাপ্তি অগ্রগতি:', 'Question Completion:')}
                    </span>
                    <span className="font-extrabold text-[#102A43] dark:text-white tabular-nums">
                      {progress.answeredCount} / {progress.totalQuestions} {t('টি প্রশ্ন', 'Questions')} (
                      {progress.percentage}%)
                    </span>
                  </div>

                  <div className="w-full h-3 bg-slate-200/80 dark:bg-slate-950 rounded-full overflow-hidden p-0.5 shadow-inner">
                    <div
                      className={`h-full rounded-full transition-all duration-700 ${
                        progress.percentage === 100
                          ? 'bg-emerald-600'
                          : 'bg-gradient-to-r from-emerald-500 to-teal-500'
                      }`}
                      style={{
                        width: `${Math.max(progress.percentage, progress.answeredCount > 0 ? 4 : 0)}%`
                      }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-200/60 dark:border-slate-700">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-500 dark:text-slate-400">{t('নির্ভুলতা:', 'Accuracy:')}</span>
                      <strong
                        className={`font-bold px-2 py-0.5 rounded tabular-nums ${
                          progress.accuracy >= 70
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                            : progress.accuracy >= 50
                            ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                            : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {progress.accuracy}%
                      </strong>
                    </div>

                    <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300 text-[11px] tabular-nums">
                      <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                        {t('সঠিক:', 'Correct:')} {progress.correctCount}
                      </span>
                      <span>·</span>
                      <span className="text-rose-600 dark:text-rose-400 font-semibold">
                        {t('ভুল:', 'Wrong:')} {progress.incorrectCount}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="px-3.5 py-2.5 rounded-xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 mb-5 space-y-1">
                  <div className="flex justify-between">
                    <span>{t('প্রতি মডেল টেস্টে প্রশ্নের সংখ্যা:', 'MCQs per Model Test:')}</span>
                    <strong className="text-slate-900 dark:text-white tabular-nums">
                      {sub.marksWeight} {t('টি প্রশ্ন', 'MCQs')}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span>{t('বার কাউন্সিল সিলেবাস মান:', 'Bar Council Syllabus Weight:')}</span>
                    <strong className="text-[#102A43] dark:text-[#D4AF37] tabular-nums">
                      {sub.marksWeight}% ({sub.marksWeight} {t('নম্বর', 'Marks')})
                    </strong>
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => startSubjectPractice(sub.id)}
                  className={`w-full py-2.5 px-4 rounded-xl font-bold text-xs transition flex items-center justify-center gap-2 cursor-pointer shadow-xs ${
                    subjectAllowed
                      ? 'bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37]'
                      : 'bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700'
                  }`}
                >
                  {!subjectAllowed ? (
                    <Lock className="w-3.5 h-3.5" />
                  ) : (
                    <BookOpen className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {subjectAllowed
                      ? t('বিষয়ভিত্তিক অনুশীলন শুরু করুন', 'Start Subject Practice')
                      : t('পেইড প্যাকেজে আনলক করুন', 'Unlock with Paid Plan')}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => startPreviousYearPractice(sub.id)}
                  className="w-full py-2.5 px-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-950/50 text-[#102A43] dark:text-[#D4AF37] border border-[#D4AF37]/60 font-bold text-xs transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  {(!canPracticePyq || !isSubjectUnlocked(sub.id)) && (
                    <Lock className="w-3.5 h-3.5 text-[#102A43] dark:text-[#D4AF37]" />
                  )}
                  <History className="w-3.5 h-3.5 text-[#102A43] dark:text-[#D4AF37]" />
                  <span>
                    {t(
                      'বিগত বছরের প্রশ্ন অনুশীলন (Previous Year Practice)',
                      'Previous Year Practice (2012+)'
                    )}
                  </span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Sibling Non-MCQ Modules Strip (Drafting, Problem Solution & Study Materials) */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-black text-[#102A43] dark:text-white">
            {t(
              'লিখিত প্রস্তুতি ও স্টাডি ম্যাটেরিয়াল (পৃথক মডিউল)',
              'Dedicated Written Prep & Study Reader Modules'
            )}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {t(
              'ড্রাফটিং, প্রবলেম সলিউশন এবং অধ্যায়ভিত্তিক স্টাডি ম্যাটেরিয়াল উপরের ৭টি MCQ বিষয় থেকে আলাদাভাবে সাজানো হয়েছে।',
              'Legal Drafting, Problem Solutions, and Study Materials are kept cleanly separated from the 7 statutory MCQ subjects.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveScreen('study_materials')}
            className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#102A43] dark:text-slate-100 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Library className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>{t('স্টাডি ম্যাটেরিয়াল', 'Materials')}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveScreen('drafting')}
            className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#102A43] dark:text-slate-100 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <PenTool className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>{t('ড্রাফটিং', 'Drafting')}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveScreen('problem_solution')}
            className="px-3.5 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Scale className="w-3.5 h-3.5" />
            <span>{t('প্রবলেম সলিউশন', 'Problem Solution')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

