import React from 'react';
import { ArrowLeft, Bell } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { StudentNoticesSection } from './StudentNoticesSection';

export const NoticesView: React.FC = () => {
  const { t, setActiveScreen, unreadNoticeCount } = useApp();

  return (
    <div className="space-y-6 pb-16">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center shrink-0">
            <Bell className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-[#102A43] dark:text-white">
              {t('অফিসিয়াল নোটিশ বোর্ড', 'Official Notices Board')}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {unreadNoticeCount > 0
                ? t(
                    `আপনার ${unreadNoticeCount}টি অপঠিত ঘোষণা রয়েছে।`,
                    `You have ${unreadNoticeCount} unread official announcement(s).`
                  )
                : t(
                    'পরীক্ষা সূচি, কোর্স আপডেট ও গুরুত্বপূর্ণ প্রশাসনিক বিজ্ঞপ্তি এখানে পাবেন।',
                    'Official exam schedules, course updates, and administrative notices appear here.'
                  )}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setActiveScreen('dashboard')}
          className="px-4 py-2.5 min-h-[44px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap self-start sm:self-auto"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t('ড্যাশবোর্ড', 'Dashboard')}</span>
        </button>
      </div>

      <StudentNoticesSection />
    </div>
  );
};
