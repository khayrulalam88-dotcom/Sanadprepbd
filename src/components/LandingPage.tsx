import React from 'react';
import { useApp } from '../context/AppContext';
import {
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  LogIn,
  PenLine,
  Play,
  Scale,
  UserPlus
} from 'lucide-react';

type PreparationTarget = 'mcq_dashboard' | 'written_dashboard' | 'viva_mode';

export const LandingPage: React.FC = () => {
  const { language, t, isLoggedIn, setActiveScreen, openAuthModal } = useApp();

  const openPreparation = (target: PreparationTarget) => {
    if (isLoggedIn) {
      setActiveScreen(target);
      return;
    }
    // Registration is required before entering any student preparation area.
    openAuthModal('signup');
  };

  const cards = [
    {
      id: 'mcq',
      number: '01',
      title: 'MCQ Model Test & Practice',
      description: language === 'bn'
        ? 'আইনভিত্তিক MCQ অনুশীলন ও পূর্ণাঙ্গ মডেল টেস্ট।'
        : 'Law-wise MCQ practice and full-length model tests.',
      detail: language === 'bn' ? 'অনুশীলন ও পরীক্ষা' : 'Practice & Assessment',
      target: 'mcq_dashboard' as const,
      icon: ClipboardCheck,
      iconClass: 'bg-[#EBDCF0] text-[#5B365D]',
    },
    {
      id: 'written',
      number: '02',
      title: 'Written',
      description: language === 'bn'
        ? 'লিখিত প্রস্তুতি, পাঠ্যসামগ্রী ও উত্তর অনুশীলন।'
        : 'Study materials, structured preparation and answer practice.',
      detail: language === 'bn' ? 'পড়া ও লিখিত অনুশীলন' : 'Study & Answer Practice',
      target: 'written_dashboard' as const,
      icon: PenLine,
      iconClass: 'bg-[#FFF8EE] text-[#9A513C]',
    },
    {
      id: 'viva',
      number: '03',
      title: 'Viva',
      description: language === 'bn'
        ? 'গুরুত্বপূর্ণ ভাইভা প্রশ্ন, আদর্শ উত্তর ও আইনি রেফারেন্স।'
        : 'Important viva questions, model answers and legal references.',
      detail: language === 'bn' ? 'প্রশ্নোত্তর পাঠ' : 'Question & Answer Reader',
      target: 'viva_mode' as const,
      icon: Scale,
      iconClass: 'bg-[#F3FAF7] text-[#31594B]',
    },
  ];

  return (
    <div className="w-full max-w-6xl mx-auto pb-16 sm:pb-20">
      <section className="relative isolate overflow-hidden rounded-[1.75rem] sm:rounded-[2rem] bg-[#0D2239] text-white shadow-[0_24px_70px_rgba(13,34,57,0.16)]">
        <div aria-hidden="true" className="absolute inset-0 -z-10">
          <div className="absolute -right-24 -top-32 h-96 w-96 rounded-full border border-[#D4AF37]/15" />
          <div className="absolute -right-10 -top-16 h-64 w-64 rounded-full border border-[#D4AF37]/15" />
          <div className="absolute -bottom-40 -left-20 h-80 w-80 rounded-full bg-[#0D9488]/10 blur-3xl" />
          <div className="absolute inset-y-0 right-0 w-1/2 bg-gradient-to-l from-white/[0.035] to-transparent" />
        </div>

        <div className="grid items-center gap-10 px-6 py-11 sm:px-10 sm:py-14 lg:grid-cols-[1.25fr_0.75fr] lg:gap-8 lg:px-14 lg:py-[4.5rem]">
          <div className="max-w-2xl">
            <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-[#D4AF37]/30 bg-white/[0.06] px-3.5 py-2 text-[11px] font-bold tracking-[0.12em] text-[#E7CD8B] sm:text-xs">
              <Scale className="h-4 w-4" />
              <span>সনদ প্রস্তুতি বিডি <span className="mx-1 text-white/35">/</span> SANAD PREP BD</span>
            </div>

            <h1 className="max-w-[15ch] text-[2.15rem] font-extrabold leading-[1.2] tracking-tight text-white sm:text-5xl lg:text-[3.35rem]">
              {language === 'bn'
                ? 'অনুশীলনে দক্ষতা, প্রস্তুতিতে আত্মবিশ্বাস।'
                : 'Practice with Discipline. Prepare with Confidence.'}
            </h1>

            <p className="mt-5 max-w-xl text-sm leading-7 text-slate-300 sm:text-base sm:leading-8">
              {language === 'bn'
                ? 'বার কাউন্সিল পরীক্ষার প্রস্তুতি হোক পরিকল্পিত, নিয়মিত ও আত্মবিশ্বাসের সঙ্গে।'
                : 'Prepare for the Bar Council examination with a structured, focused and consistent approach.'}
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                onClick={() => isLoggedIn ? setActiveScreen('dashboard') : openAuthModal('signup')}
                className="inline-flex min-h-12 items-center justify-center gap-2.5 rounded-xl bg-[#D4AF37] px-6 py-3 text-sm font-extrabold text-[#102A43] shadow-lg shadow-black/10 transition hover:-translate-y-0.5 hover:bg-[#E2C477] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E2C477] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0D2239]"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>{isLoggedIn ? t('ড্যাশবোর্ডে প্রবেশ করুন', 'Go to Dashboard') : 'প্রস্তুতি শুরু করুন'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
              {!isLoggedIn && (
                <button
                  type="button"
                  onClick={() => openAuthModal('signin')}
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/[0.06] px-6 py-3 text-sm font-bold text-white transition hover:border-white/35 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                >
                  <LogIn className="h-4 w-4 text-[#E2C477]" />
                  শিক্ষার্থী লগইন
                </button>
              )}
            </div>
          </div>

          <div className="hidden lg:flex lg:justify-end">
            <div className="relative flex h-[19rem] w-[19rem] items-center justify-center rounded-full border border-[#D4AF37]/20 bg-white/[0.025]">
              <div className="absolute inset-5 rounded-full border border-white/10" />
              <div className="absolute inset-10 rounded-full border border-[#D4AF37]/20" />
              <div className="relative flex h-40 w-40 items-center justify-center rounded-[2rem] border border-[#D4AF37]/30 bg-gradient-to-br from-white/10 to-white/[0.025] shadow-2xl shadow-black/20">
                <Scale className="h-[4.5rem] w-[4.5rem] stroke-[1.15] text-[#E2C477]" />
              </div>
              <div className="absolute bottom-7 left-0 rounded-xl border border-white/10 bg-[#17334F]/90 px-4 py-2.5 shadow-xl backdrop-blur">
                <p className="text-[10px] font-semibold tracking-[0.16em] text-slate-400">BAR COUNCIL</p>
                <p className="mt-0.5 text-sm font-bold text-white">Exam Preparation</p>
              </div>
              <div className="absolute right-0 top-9 rounded-full border border-[#D4AF37]/30 bg-[#17334F] p-3 text-[#E2C477]">
                <CheckCircle2 className="h-5 w-5" />
              </div>
            </div>
          </div>
        </div>
        <div className="h-1 w-full bg-gradient-to-r from-transparent via-[#D4AF37]/80 to-transparent" />
      </section>

      <section aria-labelledby="prep-modes-heading" className="mt-14 sm:mt-[4.5rem]">
        <div className="mb-7 flex flex-col gap-2 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="mb-2 text-[11px] font-extrabold tracking-[0.18em] text-[#A17D2D] dark:text-[#D4AF37]">
              YOUR PREPARATION
            </p>
            <h2 id="prep-modes-heading" className="text-2xl font-extrabold tracking-tight text-[#102A43] dark:text-white sm:text-[1.8rem]">
              {t('প্রস্তুতির তিনটি ধাপ', 'Three Pillars of Preparation')}
            </h2>
          </div>
          <p className="max-w-md text-sm leading-6 text-slate-500 dark:text-slate-400 sm:text-right">
            {t('আপনার প্রয়োজন অনুযায়ী প্রস্তুতির বিভাগ বেছে নিন।', 'Choose the preparation area that matches your next step.')}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3 md:gap-5">
          {cards.map(card => {
            const Icon = card.icon;
            return (
              <article className={`group relative flex min-h-[370px] flex-col overflow-hidden rounded-[26px] border p-7 shadow-[0_12px_32px_rgba(35,25,35,0.10)] transition-all duration-300 hover:-translate-y-1.5 hover:shadow-[0_22px_42px_rgba(35,25,35,0.16)] ${
                card.id === "mcq"
                  ? "border-[#76547A] bg-[#5B365D]"
                  : card.id === "written"
                    ? "border-[#D8BFA2] bg-[#F3E5D3]"
                    : "border-[#B7CEC4] bg-[#DCE9E5]"
              }`}>
                <div className={`absolute inset-x-0 top-0 h-1.5 ${
                  card.id === "mcq" ? "bg-[#D8B8E0]" : card.id === "written" ? "bg-[#B95D42]" : "bg-[#648D7D]"
                }`} />

                <div className="flex items-center justify-between">
                  <div className={`flex h-14 w-14 items-center justify-center rounded-2xl border border-white/30 shadow-[0_5px_14px_rgba(0,0,0,0.10)] transition-transform duration-300 group-hover:scale-105 ${
                    card.id === "mcq"
                      ? "bg-white/15 text-[#F0D9F4]"
                      : card.id === "written"
                        ? "bg-[#E7D1B8] text-[#79513E]"
                        : "bg-[#C4DCD2] text-[#315D4D]"
                  }`}>
                    <Icon className="h-7 w-7" strokeWidth={1.9} />
                  </div>
                  <span className={`rounded-full border border-white/30 px-3.5 py-1.5 font-mono text-sm font-extrabold tracking-wider shadow-sm ${
                    card.id === "mcq"
                      ? "bg-white/10 text-[#F0D9F4]"
                      : card.id === "written"
                        ? "bg-white/65 text-[#79513E]"
                        : "bg-white/65 text-[#315D4D]"
                  }`}>
                    {card.number}
                  </span>
                </div>

                <div className="mt-8 flex-1">
                  <h3 className={`text-[25px] font-extrabold leading-tight tracking-tight ${
                    card.id === "mcq"
                      ? "text-white"
                      : card.id === "written"
                        ? "text-[#4B3028]"
                        : "text-[#244B40]"
                  }`}>
                    {card.title}
                  </h3>

                  <p className={`mt-4 min-h-[5rem] text-[17px] font-medium leading-[1.85] ${
                    card.id === "mcq"
                      ? "text-[#F2EAF4]"
                      : card.id === "written"
                        ? "text-[#654A3D]"
                        : "text-[#42675D]"
                  }`}>
                    {card.description}
                  </p>

                  <div className={`mt-5 inline-flex items-center rounded-lg px-3 py-2 text-sm font-bold ${
                    card.id === "mcq"
                      ? "bg-white/10 text-[#F0D9F4]"
                      : card.id === "written"
                        ? "bg-white/65 text-[#79513E]"
                        : "bg-white/65 text-[#315D4D]"
                  }`}>
                    {card.detail}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => openPreparation(card.target)}
                  className={`mt-8 inline-flex min-h-13 w-full items-center justify-between rounded-xl border border-white/20 px-5 py-3 text-base font-extrabold shadow-[0_5px_14px_rgba(30,25,30,0.12)] transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_9px_20px_rgba(30,25,30,0.18)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
                    card.id === "mcq"
                      ? "bg-[#E8D4EC] text-[#4B2850] hover:bg-white focus-visible:ring-[#E8D4EC]"
                      : card.id === "written"
                        ? "bg-[#B95D42] text-white hover:bg-[#984630] focus-visible:ring-[#B95D42]"
                        : "bg-[#355F50] text-white hover:bg-[#264B3E] focus-visible:ring-[#648D7D]"
                  }`}
                >
                  <span>{t('প্রবেশ করুন', 'Explore')}</span>
                  <ArrowRight className="h-5 w-5 transition-transform group-hover:translate-x-1" />
                </button>
              </article>
            );
          })}
        </div>
      </section>

      <section className="mt-8 overflow-hidden rounded-2xl border border-[#D8C58E]/50 bg-[#FBF9F2] dark:border-slate-700 dark:bg-slate-900">
        <div className="grid gap-6 p-6 sm:p-8 md:grid-cols-[1fr_auto] md:items-center">
          <div>
            <div className="flex items-center gap-2 text-[#8A6A25] dark:text-[#D4AF37]">
              <CheckCircle2 className="h-4 w-4" />
              <p className="text-[11px] font-extrabold tracking-[0.15em]">START WITH FREE ACCESS</p>
            </div>
            <h2 className="mt-2 text-lg font-extrabold text-[#102A43] dark:text-white sm:text-xl">
              নিবন্ধন করেই বিনামূল্যে প্রস্তুতি শুরু করুন।
            </h2>
            <div className="mt-4 flex flex-col gap-2.5 text-sm text-slate-700 dark:text-slate-300 sm:flex-row sm:gap-7">
              <p className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16877D]" />
                ৩টি সম্পূর্ণ ফ্রি Model Test
              </p>
              <p className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16877D]" />
                CPC ও SRA বিষয়ে স্থায়ী ফ্রি প্রস্তুতি
              </p>
            </div>
          </div>
          {!isLoggedIn && (
            <button
              type="button"
              onClick={() => openAuthModal('signup')}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#102A43] px-6 py-3 text-sm font-extrabold text-white transition hover:bg-[#183B5C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37] focus-visible:ring-offset-2 dark:bg-[#D4AF37] dark:text-[#102A43] dark:hover:bg-[#E2C477]"
            >
              <UserPlus className="h-4 w-4" />
              {t('ফ্রি নিবন্ধন করুন', 'Register Free')}
            </button>
          )}
        </div>
      </section>
    </div>
  );
};
