import React from 'react';
import { ArrowLeft, ClipboardCheck, Trophy } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { TopPerformersLeaderboard } from './TopPerformersLeaderboard';

export const LeaderboardView: React.FC = () => {
  const { t, setActiveScreen } = useApp();

  return (
    <div className="space-y-6 pb-16">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xs">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center shrink-0">
            <Trophy className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-[#102A43] dark:text-white">
              {t('সর্বভারতীয় নয় — বার কাউন্সিল মেধা তালিকা', 'Bar Council Merit Leaderboard')}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              {t(
                'পূর্ণাঙ্গ ৬০ মিনিটের মডেল টেস্টের আসল স্কোর ও নির্ভুলতার ভিত্তিতে স্বয়ংক্রিয় র‍্যাংকিং।',
                'Live merit ranking computed strictly from verified full-length Model Test submissions.'
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveScreen('dashboard')}
            className="px-4 py-2.5 min-h-[44px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('ড্যাশবোর্ড', 'Dashboard')}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveScreen('tests')}
            className="px-4 py-2.5 min-h-[44px] rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] font-bold text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <ClipboardCheck className="w-4 h-4" />
            <span>{t('মডেল টেস্টসমূহ', 'Model Tests')}</span>
          </button>
        </div>
      </div>

      <TopPerformersLeaderboard />
    </div>
  );
};
