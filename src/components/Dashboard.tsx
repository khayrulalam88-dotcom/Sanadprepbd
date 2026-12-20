
import React from 'react';
import {
  ArrowUpRight,
  Award,
  CheckCircle2,
  ClipboardCheck,
  PenTool,
  RefreshCw,
  Smartphone,
  Scale,
  BookOpen,
  ShieldCheck,
} from 'lucide-react';
import { useApp } from '../context/AppContext';

export const Dashboard: React.FC = () => {
  const {
    language,
    t,
    openAuthModal,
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
    calculateDaysRemaining,
  } = useApp();

  const freeUsed = trialModelTestStatus?.attemptsUsed ?? 0;
  const freeMax = trialModelTestStatus?.maxAttempts ?? 3;
  const freeRemaining =
    trialModelTestStatus?.attemptsRemaining ??
    Math.max(0, freeMax - freeUsed);

  const daysRemaining = activeSubscription
    ? calculateDaysRemaining(activeSubscription.expiresAt)
    : 0;

  const hasPaid =
    Boolean(activeSubscription && daysRemaining > 0) ||
    Boolean(isProSubscribed && packageAccess.accessSource === 'paid');

  const complimentaryDays = complimentaryAccess
    ? calculateDaysRemaining(complimentaryAccess.expiresAt)
    : 0;

  const hasComplimentary = Boolean(
    packageAccess.isComplimentaryAccess &&
    complimentaryAccess &&
    complimentaryDays > 0
  );

  const accessLabel = hasPaid
    ? (language === 'bn'
        ? activeSubscription?.packageNameBn
        : activeSubscription?.packageNameEn) ||
      currentUser.activePackageNameBn ||
      t('সক্রিয় পেইড পাস', 'Active Paid Pass')
    : hasComplimentary && complimentaryAccess
      ? (language === 'bn'
          ? complimentaryAccess.packageNameBn
          : complimentaryAccess.packageNameEn)
      : t('ফ্রি অ্যাকাউন্ট · CPC ও SRA', 'Free Account · CPC & SRA');

  const firstName = (currentUser.name || t('শিক্ষার্থী', 'Student'))
    .trim()
    .split(/\s+/)[0];

  const studentId = profileAggregate?.studentId || currentUser.studentId;

  const stats = profileAggregate?.practiceStats;

  const cards = [
    {
      id: 'mcq',
      number: '01',
      eyebrow: 'ASSESSMENT & PRACTICE',
      title: 'MCQ',
      subtitle: 'Model Test & Practice',
      description: language === 'bn'
        ? 'পূর্ণাঙ্গ মডেল টেস্ট, বিষয়ভিত্তিক অনুশীলন, বিগত বছরের প্রশ্ন ও ফলাফল বিশ্লেষণ।'
        : 'Full model examinations, subject-wise practice, previous questions and performance insights.',
      note: language === 'bn'
        ? `ফ্রি মডেল টেস্ট বাকি ${freeRemaining} / ${freeMax}`
        : `${freeRemaining} of ${freeMax} free tests remaining`,
      target: 'mcq_dashboard' as const,
      icon: ClipboardCheck,
      featured: true,
    },
    {
      id: 'written',
      number: '02',
      eyebrow: 'KNOWLEDGE & APPLICATION',
      title: 'Written',
      subtitle: language === 'bn' ? 'লিখিত প্রস্তুতি' : 'Written Preparation',
      description: language === 'bn'
        ? 'সাতটি বিষয়ের স্টাডি ম্যাটেরিয়াল, প্রশ্নোত্তর, ড্রাফটিং ও লিখিত অনুশীলন।'
        : 'Study materials, legal Q&A, drafting guides and structured written practice.',
      note: language === 'bn'
        ? 'পাঠ্যসামগ্রী ও উত্তর অনুশীলন'
        : 'Study materials & answer practice',
      target: 'written_dashboard' as const,
      icon: PenTool,
      featured: false,
    },
    {
      id: 'viva',
      number: '03',
      eyebrow: 'ORAL EXAMINATION',
      title: 'Viva',
      subtitle: language === 'bn' ? 'মৌখিক প্রস্তুতি' : 'Viva Preparation',
      description: language === 'bn'
        ? 'গুরুত্বপূর্ণ ভাইভা প্রশ্ন, আদর্শ উত্তর ও প্রয়োজনীয় আইনি রেফারেন্স।'
        : 'Essential viva questions, model answers and important legal references.',
      note: language === 'bn'
        ? 'Read-only প্রশ্নোত্তর'
        : 'Read-only question reader',
      target: 'viva_mode' as const,
      icon: Award,
      featured: false,
    },
  ];

  return (
    <main className="mx-auto w-full max-w-[1440px] space-y-10 pb-16 sm:space-y-14">

      {/* Session security */}
      {isSessionRevoked && (
        <section className="flex flex-col justify-between gap-5 border border-rose-200 bg-rose-50 p-5 sm:flex-row sm:items-center sm:p-6 dark:border-rose-900/70 dark:bg-rose-950/30">
          <div className="flex items-start gap-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center bg-rose-700 text-white">
              <Smartphone className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-bold text-rose-950 dark:text-rose-200">
                {t(
                  'অ্যাকাউন্ট নিরাপত্তা: সেশন বাতিল করা হয়েছে',
                  'Account Security: Session Revoked'
                )}
              </h3>
              <p className="mt-1 text-sm leading-6 text-rose-700 dark:text-rose-300">
                {sessionRevokedReason ||
                  t(
                    'নিরাপত্তার কারণে পূর্ববর্তী সেশনটি বন্ধ করা হয়েছে।',
                    'The previous session was closed for account security.'
                  )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={recoverSession}
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 bg-rose-700 px-5 text-sm font-bold text-white transition-colors hover:bg-rose-800"
          >
            <RefreshCw className="h-4 w-4" />
            {t('সেশন পুনরায় সক্রিয় করুন', 'Restore Session')}
          </button>
        </section>
      )}

      {/* Editorial welcome area */}
      <section className="relative overflow-hidden bg-[#102D23] text-white">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-28 h-[420px] w-[420px] rounded-full border border-white/[0.07]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-10 -top-14 h-[300px] w-[300px] rounded-full border border-[#B99A52]/20"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 right-[18%] h-1/2 w-px bg-gradient-to-b from-transparent via-white/10 to-transparent"
        />

        <div className="relative grid gap-9 px-6 py-9 sm:px-10 sm:py-12 lg:grid-cols-[1fr_300px] lg:items-end lg:px-14 lg:py-14">

          <div className="max-w-3xl">
            <div className="mb-7 flex flex-wrap items-center gap-3">
              <span className="text-[10px] font-bold uppercase tracking-[0.28em] text-[#B99A52]">
                SANAD PREP BD
              </span>
              <span className="h-px w-9 bg-[#B99A52]/60" />
              <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-[#A8D5BC]">
                STUDENT PORTAL
              </span>
            </div>

            <p className="text-sm font-medium tracking-wide text-[#B99A52]">
              {t('আপনার প্রস্তুতির নতুন অধ্যায়', 'YOUR NEXT CHAPTER STARTS HERE')}
            </p>

            <h1 className="mt-3 text-3xl font-semibold leading-tight tracking-tight sm:text-4xl lg:text-[3.35rem]">
              {language === 'bn'
                ? `স্বাগতম, ${firstName}`
                : `Welcome, ${firstName}`}
              <span className="text-[#B99A52]">.</span>
            </h1>

            <p className="mt-5 max-w-2xl text-sm leading-7 text-[#E5F0E9] sm:text-base sm:leading-8">
              {hasPaid || hasComplimentary
                ? t(
                    'আপনার প্রস্তুতি চালিয়ে যেতে একটি বিভাগ নির্বাচন করুন।',
                    'Choose a preparation area and continue your journey.'
                  )
                : t(
                    `CPC ও SRA স্থায়ীভাবে ফ্রি। আপনার আরও ${freeRemaining}টি ফ্রি Model Test বাকি আছে।`,
                    `CPC & SRA are permanently free. You have ${freeRemaining} free Model Tests remaining.`
                  )}
            </p>

            {studentId && (
              <div className="mt-8 inline-flex items-center gap-3 border-t border-white/15 pt-5">
                <span className="text-[9px] font-bold uppercase tracking-[0.2em] text-[#A8D5BC]">
                  STUDENT ID
                </span>
                <span className="font-mono text-sm tracking-wider text-white">
                  {studentId}
                </span>
              </div>
            )}
          </div>

          <div className="border-t border-white/15 pt-6 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0">
            <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.2em] text-[#A8D5BC]">
              <ShieldCheck className="h-4 w-4 text-[#B99A52]" />
              ACCOUNT STATUS
            </div>

            <p className="mt-4 text-lg font-semibold leading-snug text-white">
              {accessLabel}
            </p>

            <div className="mt-5 h-px w-full bg-white/15" />

            <div className="mt-5 flex items-center gap-3">
              <Scale className="h-6 w-6 text-[#B99A52]" />
              <p className="text-xs leading-6 text-[#A8D5BC]">
                {t(
                  'অনুশীলনে দক্ষতা, প্রস্তুতিতে আত্মবিশ্বাস',
                  'Practice with Discipline. Prepare with Confidence.'
                )}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Learning statistics */}
      {stats && (
        <section aria-label={t('আপনার প্রস্তুতির অগ্রগতি', 'Your Learning Progress')}>
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.24em] text-[#987B3F] dark:text-[#B99A52]">
                PERFORMANCE AT A GLANCE
              </p>
              <h2 className="mt-2 text-xl font-semibold tracking-tight text-[#285442] dark:text-white sm:text-2xl">
                {t('আপনার প্রস্তুতির অগ্রগতি', 'Your Learning Progress')}
              </h2>
            </div>
          </div>

          <div className="grid grid-cols-1 divide-y divide-[#DCE5DC] border-y border-[#DCE5DC] bg-white sm:grid-cols-3 sm:divide-x sm:divide-y-0 dark:divide-[#365849] dark:border-[#365849] dark:bg-[#285442]">
            <div className="px-5 py-6 sm:px-7 sm:py-7">
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#64796E] dark:text-[#A8D5BC]">
                QUESTIONS PRACTICED
              </p>
              <p className="mt-3 text-3xl font-semibold tracking-tight text-[#285442] dark:text-white sm:text-4xl">
                {stats.uniqueQuestionsPracticed.toLocaleString(
                  language === 'bn' ? 'bn-BD' : 'en-US'
                )}
              </p>
              <p className="mt-2 text-xs text-[#64796E] dark:text-[#A8D5BC]">
                {t('অনুশীলিত প্রশ্ন', 'Unique questions attempted')}
              </p>
            </div>

            <div className="px-5 py-6 sm:px-7 sm:py-7">
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#64796E] dark:text-[#A8D5BC]">
                ANSWER ACCURACY
              </p>
              <p className="mt-3 text-3xl font-semibold tracking-tight text-[#285442] dark:text-white sm:text-4xl">
                {stats.accuracyPercent}%
              </p>
              <p className="mt-2 text-xs text-[#64796E] dark:text-[#A8D5BC]">
                {t('সঠিক উত্তরের হার', 'Correct answer rate')}
              </p>
            </div>

            <div className="bg-[#F4F2E8] px-5 py-6 sm:px-7 sm:py-7 dark:bg-[#193A2E]">
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#987B3F] dark:text-[#B99A52]">
                FREE MODEL TESTS
              </p>
              <p className="mt-3 text-3xl font-semibold tracking-tight text-[#285442] dark:text-white sm:text-4xl">
                {freeRemaining}
                <span className="ml-1 text-lg font-medium text-[#987B3F] dark:text-[#B99A52]">
                  / {freeMax}
                </span>
              </p>
              <p className="mt-2 text-xs text-[#987B3F] dark:text-[#B99A52]">
                {t('ফ্রি মডেল টেস্ট বাকি', 'Free tests remaining')}
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Preparation workspace */}
      <section aria-labelledby="student-preparation-heading">
        <div className="mb-7 flex flex-col justify-between gap-3 border-b border-[#DCE5DC] pb-5 sm:flex-row sm:items-end dark:border-[#365849]">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.24em] text-[#987B3F] dark:text-[#B99A52]">
              YOUR LEARNING SPACE
            </p>
            <h2
              id="student-preparation-heading"
              className="mt-2 text-2xl font-semibold tracking-tight text-[#285442] dark:text-white sm:text-3xl"
            >
              {t('আপনার প্রস্তুতি', 'Your Preparation')}
            </h2>
          </div>

          <p className="max-w-sm text-sm leading-6 text-[#64796E] dark:text-[#A8D5BC]">
            {t(
              'আপনার লক্ষ্য অনুযায়ী প্রস্তুতির বিভাগ নির্বাচন করুন।',
              'Select the learning area that matches your preparation goals.'
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {cards.map((card) => {
            const Icon = card.icon;

            return (
              <article
                key={card.id}
                className={
                  card.featured
                    ? 'group relative flex min-h-[370px] flex-col overflow-hidden bg-[#16835D] p-8 text-white transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_22px_45px_rgba(16,42,67,0.18)] sm:p-8 motion-reduce:transform-none motion-reduce:transition-none'
                    : card.id === 'written'
                      ? 'group relative flex min-h-[370px] flex-col overflow-hidden border border-[#DCE5DC] border-l-4 border-l-[#16835D] bg-[#FFFFFF] p-8 text-[#285442] shadow-sm transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_20px_42px_rgba(16,42,67,0.10)] sm:p-8 dark:border-[#36566F] dark:border-l-[#43B889] dark:bg-[#193A2E] dark:text-white motion-reduce:transform-none motion-reduce:transition-none'
                      : 'group relative flex min-h-[370px] flex-col overflow-hidden border border-[#DCE5DC] border-l-4 border-l-[#285442] bg-[#F6F8F3] p-8 text-[#285442] shadow-sm transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_20px_42px_rgba(16,42,67,0.10)] sm:p-8 dark:border-[#365849] dark:border-l-[#43B889] dark:bg-[#193A2E] dark:text-white motion-reduce:transform-none motion-reduce:transition-none'
                }
              >
                <div className="flex items-start justify-between">
                  <div
                    className={
                      card.featured
                        ? 'flex h-14 w-14 items-center justify-center bg-[#B99A52] text-[#285442]'
                        : card.id === 'written'
                          ? 'flex h-14 w-14 items-center justify-center bg-[#E3EFE8] text-[#285442] ring-1 ring-[#B8D3C3] dark:bg-[#24465E] dark:text-[#A8D5BC]'
                          : 'flex h-14 w-14 items-center justify-center bg-[#E3EFE8] text-[#285442] ring-1 ring-[#B8D3C3] dark:bg-[#285442] dark:text-[#A8D5BC]'
                    }
                  >
                    <Icon className="h-6 w-6" strokeWidth={1.6} />
                  </div>

                  <span
                    className={
                      card.featured
                        ? 'font-mono text-sm tracking-[0.2em] text-[#B99A52]'
                        : 'font-mono text-sm tracking-[0.2em] text-[#A8D5BC] dark:text-[#64796E]'
                    }
                  >
                    {card.number}
                  </span>
                </div>

                <div className="mt-7 flex-1">
                  <p
                    className={
                      card.featured
                        ? 'text-[9px] font-bold uppercase tracking-[0.2em] text-[#B99A52]'
                        : 'text-[9px] font-bold uppercase tracking-[0.2em] text-[#987B3F] dark:text-[#B99A52]'
                    }
                  >
                    {card.eyebrow}
                  </p>

                  <h3 className="mt-3 text-[2rem] leading-tight font-semibold tracking-tight">
                    {card.title}
                  </h3>

                  <p
                    className={
                      card.featured
                        ? 'mt-1 text-sm font-medium text-[#B99A52]'
                        : 'mt-1 text-sm font-medium text-[#64796E] dark:text-[#A8D5BC]'
                    }
                  >
                    {card.subtitle}
                  </p>

                  <p
                    className={
                      card.featured
                        ? 'mt-4 text-sm leading-7 text-[#E5F0E9]'
                        : 'mt-4 text-sm leading-7 text-[#52685C] dark:text-[#E5F0E9]'
                    }
                  >
                    {card.description}
                  </p>
                </div>

                <div
                  className={
                    card.featured
                      ? 'mt-6 flex items-center justify-between border-t border-white/15 pt-5'
                      : 'mt-6 flex items-center justify-between border-t border-[#DCE5DC] pt-5 dark:border-[#365849]'
                  }
                >
                  <div className="flex items-center gap-2">
                    <BookOpen
                      className={
                        card.featured
                          ? 'h-4 w-4 text-[#B99A52]'
                          : 'h-4 w-4 text-[#987B3F] dark:text-[#B99A52]'
                      }
                    />
                    <span
                      className={
                        card.featured
                          ? 'text-[11px] font-semibold text-[#E5F0E9]'
                          : 'text-[11px] font-semibold text-[#64796E] dark:text-[#A8D5BC]'
                      }
                    >
                      {card.note}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveScreen(card.target)}
                  className={
                    card.featured
                      ? 'mt-4 flex min-h-12 w-full items-center justify-between bg-gradient-to-r from-[#16835D] to-[#285442] px-5 text-sm font-bold text-white transition-colors hover:bg-[#D2B66F] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#B99A52]'
                      : card.id === 'written'
                        ? 'mt-4 flex min-h-12 w-full items-center justify-between bg-gradient-to-r from-[#16835D] to-[#285442] px-5 text-sm font-bold text-white transition-colors hover:bg-[#285442] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#43B889] dark:bg-[#43B889] dark:text-[#285442] dark:hover:bg-[#A8D5BC]'
                        : 'mt-4 flex min-h-12 w-full items-center justify-between bg-[#3E7568] px-5 text-sm font-bold text-white transition-colors hover:bg-[#193A2E] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#43B889] dark:bg-[#43B889] dark:text-[#285442] dark:hover:bg-[#A8D5BC]'
                  }
                >
                  <span>{t('বিভাগে প্রবেশ করুন', 'Enter Section')}</span>
                  <ArrowUpRight className="h-5 w-5 transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
                </button>
              </article>
            );
          })}
        </div>
      </section>

      <section className="relative isolate overflow-hidden border-2 border-[#D9A441]/70 bg-[#08182B] px-5 py-6 text-white shadow-[0_16px_40px_rgba(8,24,43,0.28)] sm:px-8 sm:py-7">
        <div className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full border-2 border-[#65B9AA]/20" />
        <div className="relative grid gap-6 md:grid-cols-[1.05fr_0.95fr] md:items-center md:gap-8">
          <div>
            <span className="inline-flex items-center gap-2 rounded-sm bg-[#D9A441] px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.2em] text-[#08182B]">
              START WITH FREE ACCESS
            </span>
            <h2 className="mt-3 max-w-2xl text-2xl font-extrabold leading-snug tracking-tight text-white sm:text-3xl">
              {t(
                'নিবন্ধন করেই বিনামূল্যে প্রস্তুতি শুরু করুন।',
                'Register and start your preparation for free.'
              )}
            </h2>
          </div>
          <div className="grid gap-3">
            <div className="flex items-center gap-3 border border-[#F0C66E] bg-[#F0C66E] px-4 py-3.5 text-[#08182B] shadow-sm">
              <span className="text-2xl font-black leading-none">03</span>
              <p className="text-sm font-extrabold leading-snug sm:text-base">
                {t('৩টি সম্পূর্ণ ফ্রি Model Test', '3 Completely Free Model Tests')}
              </p>
            </div>
            <div className="flex items-center gap-3 border border-[#65B9AA] bg-[#65B9AA] px-4 py-3.5 text-[#08182B] shadow-sm">
              <span className="text-2xl font-black leading-none">✓</span>
              <p className="text-sm font-extrabold leading-snug sm:text-base">
                {t('CPC ও SRA বিষয়ে স্থায়ী ফ্রি প্রস্তুতি', 'Permanent Free Preparation for CPC & SRA')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => openAuthModal('signup')}
              className="mt-2 inline-flex min-h-12 w-full items-center justify-center gap-2 border-2 border-[#F0C66E] bg-[#F0C66E] px-5 py-3 text-sm font-extrabold text-[#08182B] shadow-md transition hover:-translate-y-0.5 hover:bg-[#FFE09A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              {t('ফ্রি নিবন্ধন করুন', 'Register Free')}
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>
      </section>
      <footer className="flex flex-col justify-between gap-3 border-t border-[#D9E2EC] pt-5 sm:flex-row sm:items-center dark:border-[#334E68]">
        <div className="flex items-center gap-2">
          <Scale className="h-4 w-4 text-[#A17D2D] dark:text-[#D4AF37]" />
          <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#627D98] dark:text-[#BCCCDC]">
            SANAD PREP BD
          </span>
        </div>
        <p className="text-xs text-[#627D98] dark:text-[#BCCCDC]">
          {t(
            'অনুশীলনে দক্ষতা, প্রস্তুতিতে আত্মবিশ্বাস',
            'Practice with Discipline. Prepare with Confidence.'
          )}
        </p>
      </footer>
    </main>
  );
};



