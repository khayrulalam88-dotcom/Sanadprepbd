import React from 'react';
import {
  ArrowRight,
  Award,
  CheckCircle2,
  ClipboardCheck,
  PenTool,
  RefreshCw,
  Smartphone,
  Scale
} from 'lucide-react';
import { useApp } from '../context/AppContext';

export const Dashboard: React.FC = () => {
  const {
    language,
    t,
    currentUser,
    profileAggregate,
    setActiveScreen,
    trialModelTestStatus,
    isSessionRevoked,
    sessionRevokedReason,
    recoverSession,
    activeSubscription,
    complimentaryAccess,
    packageAccess,
    isProSubscribed,
    calculateDaysRemaining
  } = useApp();

  const freeUsed = trialModelTestStatus?.attemptsUsed ?? 0;
  const freeMax = trialModelTestStatus?.maxAttempts ?? 3;
  const freeRemaining = trialModelTestStatus?.attemptsRemaining ?? Math.max(0, freeMax - freeUsed);
  const daysRemaining = activeSubscription ? calculateDaysRemaining(activeSubscription.expiresAt) : 0;
  const hasPaid = Boolean(activeSubscription && daysRemaining > 0) ||
    Boolean(isProSubscribed && packageAccess.accessSource === 'paid');
  const complimentaryDays = complimentaryAccess ? calculateDaysRemaining(complimentaryAccess.expiresAt) : 0;
  const hasComplimentary = Boolean(packageAccess.isComplimentaryAccess && complimentaryAccess && complimentaryDays > 0);
  const accessLabel = hasPaid
    ? (language === 'bn' ? activeSubscription?.packageNameBn : activeSubscription?.packageNameEn) || currentUser.activePackageNameBn || t('সক্রিয় পেইড পাস', 'Active Paid Pass')
    : hasComplimentary && complimentaryAccess
      ? (language === 'bn' ? complimentaryAccess.packageNameBn : complimentaryAccess.packageNameEn)
      : t('ফ্রি অ্যাকাউন্ট · CPC ও SRA', 'Free Account · CPC & SRA');

  const firstName = (currentUser.name || t('শিক্ষার্থী', 'Student')).trim().split(/\s+/)[0];
  const studentId = profileAggregate?.studentId || currentUser.studentId;

  const cards = [
    {
      id: 'mcq',
      title: 'MCQ Model Test & Practice',
      description: language === 'bn'
        ? 'পূর্ণাঙ্গ মডেল টেস্ট, বিষয়ভিত্তিক MCQ অনুশীলন, বিগত বছরের প্রশ্ন ও ফলাফল।'
        : 'Full model tests, subject-wise MCQ practice, previous questions and results.',
      note: language === 'bn' ? `ফ্রি মডেল টেস্ট বাকি: ${freeRemaining}/${freeMax}` : `Free model tests remaining: ${freeRemaining}/${freeMax}`,
      target: 'mcq_dashboard' as const,
      icon: ClipboardCheck,
      iconStyle: 'bg-[#102A43] text-[#E2C477]',
      actionStyle: 'bg-[#102A43] text-white hover:bg-[#1B3B5B]',
    },
    {
      id: 'written',
      title: 'Written',
      description: language === 'bn'
        ? 'সাতটি বিষয়ের স্টাডি ম্যাটেরিয়াল, প্রশ্নোত্তর, ড্রাফটিং ও লিখিত অনুশীলন।'
        : 'Study materials, Q&A, drafting guides and written practice across seven subjects.',
      note: language === 'bn' ? 'পাঠ্যসামগ্রী ও উত্তর অনুশীলন' : 'Study materials & answer practice',
      target: 'written_dashboard' as const,
      icon: PenTool,
      iconStyle: 'bg-teal-50 text-[#167B73] dark:bg-teal-950 dark:text-teal-300',
      actionStyle: 'bg-[#167B73] text-white hover:bg-[#11675F]',
    },
    {
      id: 'viva',
      title: 'Viva',
      description: language === 'bn'
        ? 'গুরুত্বপূর্ণ ভাইভা প্রশ্ন, আদর্শ উত্তর ও আইনি রেফারেন্স পড়ুন।'
        : 'Read important viva questions, model answers and legal references.',
      note: language === 'bn' ? 'Read-only প্রশ্নোত্তর' : 'Read-only question reader',
      target: 'viva_mode' as const,
      icon: Award,
      iconStyle: 'bg-amber-50 text-[#9A762A] dark:bg-amber-950 dark:text-amber-300',
      actionStyle: 'bg-[#17334F] text-[#E2C477] hover:bg-[#102A43] dark:bg-[#D4AF37] dark:text-[#102A43]',
    },
  ];

  return (
    <div className="mx-auto w-full max-w-6xl space-y-8 pb-16 sm:space-y-10">
      {isSessionRevoked && (
        <div className="flex flex-col justify-between gap-4 rounded-2xl border border-rose-200 bg-rose-50 p-4 dark:border-rose-900 dark:bg-rose-950/40 sm:flex-row sm:items-center sm:p-5">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-white">
              <Smartphone className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-rose-950 dark:text-rose-200 sm:text-base">
                {t('অ্যাকাউন্ট নিরাপত্তা: সেশন বাতিল করা হয়েছে', 'Account Security: Session Revoked')}
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-rose-700 dark:text-rose-300">
                {sessionRevokedReason || t('নিরাপত্তার কারণে পূর্ববর্তী সেশনটি বন্ধ করা হয়েছে।', 'The previous session was closed for account security.')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={recoverSession}
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-rose-700 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-rose-800"
          >
            <RefreshCw className="h-4 w-4" />
            {t('সেশন পুনরায় সক্রিয় করুন', 'Restore Session')}
          </button>
        </div>
      )}

      <section className="relative isolate overflow-hidden rounded-[1.75rem] bg-[#0D2239] px-6 py-8 text-white shadow-[0_20px_55px_rgba(13,34,57,0.14)] sm:px-9 sm:py-10">
        <div aria-hidden="true" className="absolute -right-20 -top-28 -z-10 h-72 w-72 rounded-full border border-[#D4AF37]/20" />
        <div aria-hidden="true" className="absolute -right-8 -top-16 -z-10 h-48 w-48 rounded-full border border-white/10" />
        <div className="flex flex-col justify-between gap-6 sm:flex-row sm:items-center">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-bold">
              <span className="tracking-[0.14em] text-[#E2C477]">SANAD PREP BD</span>
              {studentId && <span className="font-mono text-slate-300">· {studentId}</span>}
            </div>
            <h1 className="mt-3 text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
              {language === 'bn' ? `স্বাগতম, ${firstName}!` : `Welcome, ${firstName}!`}
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-7 text-slate-300">
              {hasPaid || hasComplimentary
                ? t('আপনার প্রস্তুতি চালিয়ে যেতে একটি বিভাগ নির্বাচন করুন।', 'Choose a preparation area to continue.')
                : t(`CPC ও SRA স্থায়ীভাবে ফ্রি। আপনার আরও ${freeRemaining}টি ফ্রি Model Test বাকি আছে।`, `CPC & SRA are permanently free. You have ${freeRemaining} free Model Tests remaining.`)}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#D4AF37]/30 bg-white/[0.07] px-3.5 py-2 text-xs font-bold text-[#E9D59D]">
              <CheckCircle2 className="h-4 w-4" />
              {accessLabel}
            </span>
            {!hasPaid && !hasComplimentary && (
              <span className="text-[11px] text-slate-400">
                {t('আপনার প্রস্তুতি এখান থেকেই শুরু করুন', 'Your preparation starts here')}
              </span>
            )}
          </div>
        </div>
        <div className="mt-7 h-px w-full bg-gradient-to-r from-[#D4AF37]/70 via-white/15 to-transparent" />
        <div className="mt-4 flex items-center gap-2 text-xs font-semibold text-slate-300">
          <Scale className="h-4 w-4 text-[#E2C477]" />
          {t('অনুশীলনে দক্ষতা, প্রস্তুতিতে আত্মবিশ্বাস', 'Practice with Discipline. Prepare with Confidence.')}
        </div>
      </section>

      <section aria-labelledby="student-preparation-heading">
        <div className="mb-6">
          <p className="text-[10px] font-extrabold tracking-[0.18em] text-[#A17D2D] dark:text-[#D4AF37]">YOUR LEARNING SPACE</p>
          <h2 id="student-preparation-heading" className="mt-1.5 text-2xl font-extrabold tracking-tight text-[#102A43] dark:text-white">
            {t('আপনার প্রস্তুতি', 'Your Preparation')}
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {t('শুরু করতে একটি বিভাগ নির্বাচন করুন।', 'Select a section to get started.')}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3 md:gap-5">
          {cards.map(card => {
            const Icon = card.icon;
            return (
              <article key={card.id} className="group flex min-h-[19rem] flex-col rounded-2xl border border-slate-200 bg-white p-6 shadow-[0_5px_24px_rgba(15,35,55,0.035)] transition duration-200 hover:-translate-y-1 hover:border-[#C8A64D]/60 hover:shadow-[0_16px_36px_rgba(15,35,55,0.09)] dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-start justify-between">
                  <div className={`flex h-12 w-12 items-center justify-center rounded-2xl ${card.iconStyle}`}>
                    <Icon className="h-5 w-5" />
                  </div>
                  <span className="font-mono text-xs font-bold tracking-[0.15em] text-slate-300 dark:text-slate-600">
                    {card.id === 'mcq' ? '01' : card.id === 'written' ? '02' : '03'}
                  </span>
                </div>
                <div className="mt-6 flex-1">
                  <h3 className="text-xl font-extrabold tracking-tight text-[#102A43] dark:text-white">{card.title}</h3>
                  <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-slate-300">{card.description}</p>
                  <p className="mt-4 text-[11px] font-bold text-slate-400 dark:text-slate-500">{card.note}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveScreen(card.target)}
                  className={`mt-6 inline-flex min-h-11 w-full items-center justify-between rounded-xl px-4 py-3 text-sm font-bold transition ${card.actionStyle}`}
                >
                  <span>{t('প্রবেশ করুন', 'Open Section')}</span>
                  <ArrowRight className="h-4 w-4 transition group-hover:translate-x-1" />
                </button>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
};
