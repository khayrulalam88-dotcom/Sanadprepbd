import React from 'react';
import { useApp } from '../context/AppContext';
import {
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  LogIn,
  PenTool,
  Play,
  Scale,
  UserPlus
} from 'lucide-react';

export const LandingPage: React.FC = () => {
  const {
    language,
    t,
    isLoggedIn,
    setActiveScreen,
    openAuthModal
  } = useApp();

  const handlePrimaryCta = () => {
    if (isLoggedIn) {
      setActiveScreen('dashboard');
    } else {
      openAuthModal('signup');
    }
  };

  const handleSecondaryCta = () => {
    if (isLoggedIn) {
      setActiveScreen('mcq_dashboard');
    } else {
      openAuthModal('signin');
    }
  };

  const handleExploreMode = (target: 'mcq_dashboard' | 'written_dashboard' | 'viva_mode') => {
    if (isLoggedIn) {
      setActiveScreen(target);
    } else {
      // New visitors must register before entering any preparation module.
      openAuthModal('signup');
    }
  };

  const preparationCards = [
    {
      id: 'mcq' as const,
      target: 'mcq_dashboard' as const,
      title: 'MCQ Model Test & Practice',
      descriptionBn: 'মডেল টেস্ট + আইনভিত্তিক MCQ অনুশীলন',
      descriptionEn: 'Model tests + statutory law-wise MCQ practice',
      icon: ClipboardCheck,
      accentBg: 'bg-[#102A43]/8 dark:bg-[#102A43]',
      accentText: 'text-[#102A43] dark:text-[#D4AF37]'
    },
    {
      id: 'written' as const,
      target: 'written_dashboard' as const,
      title: 'Written',
      descriptionBn: 'লিখিত পরীক্ষার প্রস্তুতি + পাঠ্যসামগ্রী ও লিখিত অনুশীলন',
      descriptionEn: 'Written exam preparation + study materials and written practice',
      icon: PenTool,
      accentBg: 'bg-teal-50 dark:bg-teal-950/60',
      accentText: 'text-[#0D9488] dark:text-teal-300'
    },
    {
      id: 'viva' as const,
      target: 'viva_mode' as const,
      title: 'Viva',
      descriptionBn: 'গুরুত্বপূর্ণ ভাইভা প্রশ্ন + আদর্শ উত্তর ও আইনি রেফারেন্স',
      descriptionEn: 'Essential viva questions + model answers and statutory references',
      icon: Scale,
      accentBg: 'bg-amber-50 dark:bg-amber-950/50',
      accentText: 'text-[#B48A1E] dark:text-[#D4AF37]'
    }
  ];

  return (
    <div className="max-w-5xl mx-auto space-y-12 sm:space-y-16 pb-16">
      {/* 1. Hero Section */}
      <section className="relative overflow-hidden rounded-3xl bg-[#102A43] text-white border border-[#243B53] px-6 py-12 sm:px-12 sm:py-16 shadow-lg">
        <div
          aria-hidden="true"
          className="absolute -top-28 -right-28 w-80 h-80 rounded-full bg-[#D4AF37]/10 blur-3xl pointer-events-none"
        />
        <div
          aria-hidden="true"
          className="absolute -bottom-28 -left-24 w-72 h-72 rounded-full bg-[#0D9488]/15 blur-3xl pointer-events-none"
        />

        <div className="relative z-10 max-w-3xl mx-auto text-center space-y-6">
          <div className="inline-flex items-center justify-center gap-2.5 text-xs sm:text-sm font-extrabold tracking-wide text-[#D4AF37]">
            <Scale className="w-4 h-4 shrink-0" />
            <span>সনদ প্রস্তুতি বিডি | SANAD PREP BD</span>
          </div>

          <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-white leading-[1.2]">
            {language === 'bn'
              ? 'অনুশীলনে দক্ষতা, প্রস্তুতিতে আত্মবিশ্বাস।'
              : 'Practice with Discipline. Prepare with Confidence.'}
          </h1>

          <p className="text-sm sm:text-lg text-slate-200 max-w-2xl mx-auto leading-relaxed">
            {language === 'bn'
              ? 'বার কাউন্সিল পরীক্ষার পূর্ণাঙ্গ প্রস্তুতি নিন একটি গোছানো প্ল্যাটফর্মে।'
              : 'Take complete Bar Council exam preparation on one structured, reliable platform.'}
          </p>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3.5 pt-2">
            <button
              type="button"
              onClick={handlePrimaryCta}
              className="w-full sm:w-auto min-h-[48px] px-7 py-3 rounded-xl bg-[#D4AF37] hover:bg-[#c19b2a] text-[#102A43] font-black text-sm sm:text-base transition shadow-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current shrink-0" />
              <span>{isLoggedIn ? t('ড্যাশবোর্ডে প্রবেশ করুন', 'Go to Dashboard') : 'অনুশীলন শুরু করুন'}</span>
            </button>

            <button
              type="button"
              onClick={handleSecondaryCta}
              className="w-full sm:w-auto min-h-[48px] px-7 py-3 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-sm sm:text-base border border-white/25 transition flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogIn className="w-4 h-4 text-[#D4AF37] shrink-0" />
              <span>{isLoggedIn ? t('MCQ প্রস্তুতি', 'Open MCQ Hub') : 'শিক্ষার্থী লগইন'}</span>
            </button>
          </div>
        </div>
      </section>

      {/* 2. Three Main Preparation Cards */}
      <section aria-labelledby="prep-modes-heading" className="space-y-6">
        <div className="text-center space-y-1.5">
          <h2
            id="prep-modes-heading"
            className="text-xl sm:text-2xl font-black text-[#102A43] dark:text-white tracking-tight"
          >
            {t('প্রস্তুতির তিনটি ধাপ', 'Three Pillars of Preparation')}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            {t('আপনার প্রয়োজনীয় অনুশীলন মাধ্যম বেছে নিন', 'Select a preparation mode to begin')}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {preparationCards.map(card => {
            const Icon = card.icon;
            return (
              <article
                key={card.id}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 flex flex-col justify-between gap-6 transition hover:border-[#0D9488] dark:hover:border-teal-500 shadow-xs"
              >
                <div className="space-y-4">
                  <div
                    className={`w-12 h-12 rounded-xl ${card.accentBg} ${card.accentText} flex items-center justify-center border border-slate-200/70 dark:border-slate-700/70`}
                  >
                    <Icon className="w-6 h-6" />
                  </div>
                  <div className="space-y-2">
                    <h3 className="text-lg font-black text-[#102A43] dark:text-white tracking-tight">
                      {card.title}
                    </h3>
                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                      {language === 'bn' ? card.descriptionBn : card.descriptionEn}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleExploreMode(card.target)}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#102A43] hover:bg-[#1b3c5d] text-white font-bold text-xs sm:text-sm transition flex items-center justify-between cursor-pointer"
                >
                  <span>{t('এক্সপ্লোর করুন', 'Explore')}</span>
                  <ArrowRight className="w-4 h-4 text-[#D4AF37]" />
                </button>
              </article>
            );
          })}
        </div>
      </section>

      {/* 3. Small Clean Free Access Section */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-3">
            <h2 className="text-lg sm:text-xl font-black text-[#102A43] dark:text-white">
              নিবন্ধন করেই বিনামূল্যে প্রস্তুতি শুরু করুন।
            </h2>
            <ul className="space-y-2 text-sm text-slate-700 dark:text-slate-300">
              <li className="flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#0D9488] dark:text-teal-400 shrink-0" />
                <span>৩টি সম্পূর্ণ ফ্রি Model Test।</span>
              </li>
              <li className="flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#0D9488] dark:text-teal-400 shrink-0" />
                <span>CPC ও SRA – এই দুটি বিষয়ে স্থায়ী ফ্রি প্রস্তুতি।</span>
              </li>
            </ul>
          </div>

          {!isLoggedIn && (
            <button
              type="button"
              onClick={() => openAuthModal('signup')}
              className="w-full md:w-auto min-h-[44px] px-6 py-3 rounded-xl bg-[#0D9488] hover:bg-[#0f766e] text-white font-bold text-sm transition flex items-center justify-center gap-2 shrink-0 cursor-pointer"
            >
              <UserPlus className="w-4 h-4 shrink-0" />
              <span>{t('ফ্রি নিবন্ধন করুন', 'Register Free')}</span>
            </button>
          )}
        </div>
      </section>
    </div>
  );
};
