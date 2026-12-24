import React from 'react';
import { useApp } from '../context/AppContext';
import { getPackageAccessDenialMessage } from '../utils/packageAccess';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle,
  Lock,
  Sparkles,
  TrendingUp
} from 'lucide-react';

export const SubjectsView: React.FC = () => {
  const {
    language, t, subjects, questions, totalQuestionCount, overallPracticeProgress,
    startSubjectPractice, getSubjectProgress, answeredQuestions, openSubscriptionModal,
    isProSubscribed, packageAccess, hasCapability, isSubjectUnlocked, packages, setActiveScreen
  } = useApp();

  const canPracticeSubjects = hasCapability('subjectPractice');
  const isFreeAccount = packageAccess.accessLevel === 'free';
  const fallbackTotalAll = Math.max(questions.length, totalQuestionCount);
  const answeredQuestionIds = Object.keys(answeredQuestions);
  const totalQuestionsAllSubjects = overallPracticeProgress.totalPublished > 0
    ? overallPracticeProgress.totalPublished : fallbackTotalAll;
  const totalAnsweredAllSubjects = overallPracticeProgress.totalPublished > 0
    ? overallPracticeProgress.uniqueAnswered : answeredQuestionIds.length;
  const overallPercentage = overallPracticeProgress.totalPublished > 0
    ? overallPracticeProgress.percentage
    : totalQuestionsAllSubjects > 0
      ? Math.min(100, Math.round((totalAnsweredAllSubjects / totalQuestionsAllSubjects) * 100))
      : 0;

  let totalCorrectAll = 0;
  if (overallPracticeProgress.totalPublished > 0) {
    subjects.forEach(s => { totalCorrectAll += getSubjectProgress(s.id).correctCount; });
  } else {
    answeredQuestionIds.forEach(id => { if (answeredQuestions[id]?.isCorrect) totalCorrectAll++; });
  }
  const overallAccuracy = totalAnsweredAllSubjects > 0
    ? Math.round((totalCorrectAll / totalAnsweredAllSubjects) * 100) : 0;
  const openPlans = () => openSubscriptionModal(packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id);

  return (
    <div className="max-w-7xl mx-auto space-y-4 sm:space-y-5 pb-16">
      <header>
        <button type="button" onClick={() => setActiveScreen('mcq_dashboard')}
          className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-[#0D9488] mb-2 cursor-pointer">
          <ArrowLeft className="w-4 h-4" /> {t('MCQ ড্যাশবোর্ডে ফিরে যান', 'Back to MCQ Hub')}
        </button>
        <h1 className="text-2xl sm:text-3xl font-black text-[#102A43] dark:text-white tracking-tight">
          {t('বিষয়ভিত্তিক অনুশীলন', 'Subject-wise Practice')}
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
          {t('বার কাউন্সিলের ৭টি মূল আইন', '7 Bar Council statutory subjects')}
        </p>
      </header>

      {/* Compact overall syllabus progress — existing server-backed statistics. */}
      <section aria-labelledby="syllabus-progress-title"
        className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#102A43] via-[#193B53] to-[#164E48] text-white p-4 sm:p-5 shadow-sm">
        <div className="relative space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/15 text-teal-300 flex items-center justify-center shrink-0">
                <TrendingUp className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2 id="syllabus-progress-title" className="font-bold text-sm sm:text-base">
                  {t('সামগ্রিক সিলেবাস প্রস্তুতির অগ্রগতি', 'Overall syllabus progress')}
                </h2>
                <p className="text-[11px] text-slate-300 mt-0.5 tabular-nums">
                  {totalAnsweredAllSubjects} / {totalQuestionsAllSubjects} {t('টি প্রশ্ন অনুশীলন করা হয়েছে', 'questions practiced')}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-4 tabular-nums">
              <div><span className="block text-[10px] text-slate-300">{t('সম্পন্ন', 'Completion')}</span>
                <strong className="text-xl sm:text-2xl leading-none text-[#F1D478]">{overallPercentage}%</strong></div>
              <div className="w-px h-8 bg-white/15" />
              <div><span className="block text-[10px] text-slate-300">{t('নির্ভুলতা', 'Accuracy')}</span>
                <strong className="text-xl sm:text-2xl leading-none text-teal-300">{overallAccuracy}%</strong></div>
            </div>
          </div>
          <div role="progressbar" aria-label={t('সিলেবাস অগ্রগতি', 'Syllabus progress')} aria-valuemin={0} aria-valuemax={100}
            aria-valuenow={Math.max(0, Math.min(100, overallPercentage))}
            className="h-2 w-full rounded-full overflow-hidden bg-white/15">
            <div className="h-full rounded-full bg-teal-300 transition-all duration-500"
              style={{ width: `${Math.max(0, Math.min(100, overallPercentage))}%` }} />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
            {[
              { label: t('আইন বিষয়', 'Subjects'), value: subjects.length, color: 'text-white' },
              { label: t('প্রকাশিত প্রশ্ন', 'Published'), value: totalQuestionsAllSubjects, color: 'text-white' },
              { label: t('সঠিক উত্তর', 'Correct'), value: totalCorrectAll, color: 'text-teal-300' },
              { label: t('ভুল উত্তর', 'Incorrect'), value: Math.max(0, totalAnsweredAllSubjects - totalCorrectAll), color: 'text-rose-300' }
            ].map(stat => (
              <div key={stat.label} className="rounded-lg bg-white/8 border border-white/10 px-3 py-2">
                <span className="block text-[11px] text-slate-300">{stat.label}</span>
                <strong className={`text-base font-black ${stat.color}`}>{stat.value}</strong>
              </div>
            ))}
          </div>
        </div>
      </section>

      {(isFreeAccount || !canPracticeSubjects) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/25 p-3 text-xs">
          <p className="font-semibold text-amber-900 dark:text-amber-200 min-w-0 flex-1">
            {canPracticeSubjects
              ? t('CPC ও SRA স্থায়ীভাবে ফ্রি। বাকি ৫টি আইনের জন্য পেইড প্যাকেজ প্রযোজ্য।', 'CPC and SRA are permanently free; a paid plan unlocks the other 5 laws.')
              : getPackageAccessDenialMessage('subjectPractice', language, isProSubscribed)}
          </p>
          <button type="button" onClick={openPlans}
            className="min-h-[40px] rounded-lg px-3 py-2 bg-[#102A43] text-[#D4AF37] font-bold cursor-pointer flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" /> {t('প্যাকেজ দেখুন', 'View plans')}
          </button>
        </div>
      )}

      {/* Equal-height, compact subject practice cards. */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-4">
        {subjects.map(sub => {
          const progress = getSubjectProgress(sub.id);
          const subjectAllowed = canPracticeSubjects && isSubjectUnlocked(sub.id);
          const percent = Math.max(0, Math.min(100, progress.percentage));
          return (
            <article key={sub.id}
              className="min-w-0 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 shadow-xs hover:border-[#0D9488]/50 transition flex flex-col gap-3">
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 rounded-xl bg-teal-50 dark:bg-teal-950/50 text-[#0D9488] dark:text-teal-300 border border-teal-100 dark:border-teal-900 flex items-center justify-center shrink-0 font-black text-[10px]">
                  {sub.code}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>{sub.marksWeight} {t('নম্বর', 'marks')}</span>
                    {!subjectAllowed ? <span className="text-amber-700 dark:text-amber-300 flex gap-1 items-center font-bold"><Lock className="w-3 h-3" />{t('লক', 'Locked')}</span>
                      : isFreeAccount ? <span className="text-teal-700 dark:text-teal-300 font-bold">{t('ফ্রি', 'Free')}</span> : null}
                  </div>
                  <h3 className="text-sm sm:text-base font-black leading-snug text-[#102A43] dark:text-white mt-1">
                    {language === 'bn' ? sub.nameBn : sub.nameEn}
                  </h3>
                </div>
              </div>

              <div className="space-y-2 bg-slate-50 dark:bg-slate-800/60 rounded-xl px-3 py-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                  <span className="text-slate-600 dark:text-slate-300">{progress.answeredCount} / {progress.totalQuestions} {t('প্রশ্ন', 'questions')}</span>
                  <strong className="text-[#0D9488] dark:text-teal-300 flex items-center gap-1">
                    {percent === 100 && <CheckCircle className="w-3 h-3" />}{percent}%
                  </strong>
                </div>
                <div role="progressbar" aria-label={language === 'bn' ? sub.nameBn : sub.nameEn}
                  aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                  <div className="h-full bg-[#0D9488] rounded-full transition-all" style={{ width: `${percent}%` }} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] tabular-nums">
                  <span className="text-slate-600 dark:text-slate-300">{t('নির্ভুলতা', 'Accuracy')} <strong>{progress.accuracy}%</strong></span>
                  <span className="text-emerald-700 dark:text-emerald-300">{t('সঠিক', 'Correct')} {progress.correctCount}</span>
                  <span className="text-rose-700 dark:text-rose-300">{t('ভুল', 'Wrong')} {progress.incorrectCount}</span>
                </div>
              </div>

              <button type="button" onClick={() => startSubjectPractice(sub.id)}
                className={`mt-auto min-h-[44px] w-full flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-bold cursor-pointer transition ${subjectAllowed
                  ? 'bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37]'
                  : 'bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-800'}`}>
                {subjectAllowed ? <BookOpen className="w-4 h-4 shrink-0" /> : <Lock className="w-4 h-4 shrink-0" />}
                <span className="flex-1 text-left">{subjectAllowed
                  ? t('অনুশীলন শুরু করুন', 'Start practice') : t('পেইড প্যাকেজে আনলক করুন', 'Unlock with paid plan')}</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            </article>
          );
        })}
      </section>
    </div>
  );
};
