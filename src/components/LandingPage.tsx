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
      <section className="relative isolate overflow-hidden rounded-[1.75rem] sm:rounded-[2rem] bg-gradient-to-br from-[#C7D9C8] via-[#B5CEBA] to-[#A4C3AD] text-[#153B2D] shadow-[0_24px_70px_rgba(13,34,57,0.16)]">
        <div aria-hidden="true" className="absolute inset-0 -z-10">
          <div className="absolute -right-24 -top-32 h-96 w-96 rounded-full border border-[#477D60]/15" />
          <div className="absolute -right-10 -top-16 h-64 w-64 rounded-full border border-[#477D60]/15" />
          <div className="absolute -bottom-40 -left-20 h-80 w-80 rounded-full bg-[#3B8B65]/15 blur-3xl" />
          <div className="absolute inset-y-0 right-0 w-1/2 bg-gradient-to-l from-[#3B8B65]/[0.07] to-transparent" />
        </div>

        <div className="grid items-center gap-4 px-5 py-6 sm:px-8 sm:py-7 lg:grid-cols-[1.3fr_0.7fr] lg:gap-4 lg:px-10 lg:py-8">
          <div className="max-w-2xl">
            <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-4">
              <div className="flex shrink-0 items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#B99A52]/60 bg-[#B99A52]/10">
                  <Scale className="h-7 w-7 stroke-[1.5] text-[#A17D32]" />
                </div>
                <div className="flex flex-col">
                  <span className="text-lg font-extrabold leading-tight text-[#153B2D]">
                    সনদ প্রস্তুতি বিডি
                  </span>
                  <span className="mt-1 text-[10px] font-bold tracking-[0.18em] text-[#A17D32]">
                    SANAD PREP BD
                  </span>
                </div>
              </div>

              <h1 className="max-w-[520px] text-[1.35rem] font-extrabold leading-[1.3] tracking-tight text-[#153B2D] sm:text-[1.45rem] lg:text-[1.6rem]">
                {language === 'bn'
                  ? 'আপনার বার কাউন্সিল পরীক্ষার প্রস্তুতি এবার হোক আরও সহজ, স্মার্ট ও আত্মবিশ্বাসী!'
                  : 'Make your Bar Council exam preparation easier, smarter and more confident!'}
              </h1>
            </div>

            <p className="mt-3 text-sm font-extrabold tracking-wide text-[#A17D32]">
              অনুশীলনে দক্ষতা, প্রস্তুতিতে আত্মবিশ্বাস।
            </p>

            <p className="mt-3 max-w-xl text-sm font-bold leading-6 text-[#153B2D]/90 sm:text-base sm:leading-7">
              {language === 'bn'
                ? 'MCQ, লিখিত ও ভাইভা—প্রস্তুতির প্রতিটি ধাপে অনুশীলন করুন একটি নির্ভরযোগ্য প্ল্যাটফর্মে।'
                : 'Prepare for the Bar Council examination with a structured, focused and consistent approach.'}
            </p>

            <div className="mt-5 flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => isLoggedIn ? setActiveScreen('dashboard') : openAuthModal('signup')}
                className="group inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#F5D98B] bg-gradient-to-r from-[#E7BD55] via-[#F4D47E] to-[#D9A936] px-5 py-2.5 text-sm font-extrabold tracking-tight text-[#10243A] shadow-[0_8px_24px_rgba(212,175,55,0.25)] transition-all duration-300 hover:-translate-y-1 hover:from-[#F2D17C] hover:via-[#FFE6A0] hover:to-[#E7BD55] hover:shadow-[0_12px_30px_rgba(212,175,55,0.35)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5D98B] focus-visible:ring-offset-2 focus-visible:ring-offset-[#EDF3E9]"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>{t('ড্যাশবোর্ডে প্রবেশ করুন', 'Go to Dashboard')}</span>
                <ArrowRight className="h-5 w-5 transition-transform duration-300 group-hover:translate-x-1" />
              </button>
              {!isLoggedIn && (
                <button
                  type="button"
                  onClick={() => openAuthModal('signin')}
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#477D60]/30 bg-white/55 px-6 py-3 text-sm font-bold text-[#153B2D] transition hover:border-[#477D60]/50 hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                >
                  <LogIn className="h-4 w-4 text-[#E2C477]" />
                  শিক্ষার্থী লগইন
                </button>
              )}
            </div>
          </div>

          <div className="hidden lg:flex lg:justify-end">
            <div className="relative flex h-[15rem] w-[15rem] items-center justify-center">
              <div className="absolute inset-0 rounded-full border border-[#D4AF37]/35" />
              <div className="absolute inset-5 rounded-full border border-[#477D60]/20" />
              <div className="absolute inset-11 rounded-full border border-[#D4AF37]/25" />
              <div className="absolute h-72 w-72 rounded-full bg-[#D4AF37]/10 blur-3xl" />

              <div className="relative z-10 flex h-36 w-36 flex-col items-center justify-center rounded-full border border-[#D4AF37]/60 bg-gradient-to-br from-[#397B59] via-[#245C43] to-[#173D32] shadow-[0_20px_60px_rgba(0,0,0,0.4)]">
                <div className="flex h-16 w-16 items-center justify-center rounded-full border border-[#D4AF37]/50 bg-[#D4AF37]/10 shadow-inner">
                  <Scale className="h-14 w-14 stroke-[1.1] text-[#A17D32]" />
                </div>
                <p className="mt-4 text-[11px] font-extrabold tracking-[0.22em] text-[#A17D32]">
                  BAR COUNCIL
                </p>
                <p className="mt-1 text-sm font-bold tracking-wide text-[#153B2D]">
                  Exam Preparation
                </p>
              </div>

              <div className="absolute bottom-7 left-3 z-20 w-44 -rotate-3 rounded-md border border-[#D4AF37]/50 bg-gradient-to-r from-[#397B59] to-[#245C43] px-4 py-3 shadow-xl">
                <div className="h-1 rounded-full bg-[#D4AF37]/70" />
                <p className="mt-2 text-[10px] font-bold tracking-[0.16em] text-[#A17D32]">LAW & JUSTICE</p>
              </div>

              <div className="absolute bottom-1 left-10 z-10 h-3 w-52 rounded-full bg-[#D4AF37]/80 shadow-[0_5px_18px_rgba(212,175,55,0.25)]" />

              <div className="absolute right-5 top-8 flex h-12 w-12 items-center justify-center rounded-full border border-[#D4AF37]/50 bg-[#E5EFE5] text-[#A17D32] shadow-lg">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div className="absolute left-10 top-12 h-2.5 w-2.5 rounded-full bg-[#E8C66F]" />
            </div>
          </div>        </div>
        <div className="h-1 w-full bg-gradient-to-r from-transparent via-[#D4AF37]/80 to-transparent" />
      </section>

      <section aria-labelledby="prep-modes-heading" className="mt-14 sm:mt-[4.5rem]">
        <div className="mb-7 flex flex-col gap-2 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="mb-2 text-[11px] font-extrabold tracking-[0.18em] text-[#A17D2D] dark:text-[#D4AF37]">
              YOUR PREPARATION
            </p>
            <h2 id="prep-modes-heading" className="text-2xl font-extrabold tracking-tight text-[#285442] dark:text-[#E5F0E9] sm:text-[1.8rem]">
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
                        ? "bg-white/55 text-[#79513E]"
                        : "bg-white/55 text-[#315D4D]"
                  }`}>
                    {card.number}
                  </span>
                </div>

                <div className="mt-8 flex-1">
                  <h3 className={`text-[25px] font-extrabold leading-tight tracking-tight ${
                    card.id === "mcq"
                      ? "text-[#F2EAF4]"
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
                        ? "bg-white/55 text-[#79513E]"
                        : "bg-white/55 text-[#315D4D]"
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
                        ? "bg-[#B95D42] text-[#153B2D] hover:bg-[#984630] focus-visible:ring-[#B95D42]"
                        : "bg-[#355F50] text-[#153B2D] hover:bg-[#264B3E] focus-visible:ring-[#648D7D]"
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
            <h2 className="mt-2 text-lg font-extrabold text-[#285442] dark:text-[#E5F0E9] sm:text-xl">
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

