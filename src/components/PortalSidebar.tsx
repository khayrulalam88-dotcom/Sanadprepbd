import React from 'react';
import {
  Award,
  ClipboardCheck,
  Heart,
  LayoutDashboard,
  PenTool,
  ShieldAlert,
  X
} from 'lucide-react';
import { useApp } from '../context/AppContext';

interface PortalSidebarProps {
  mobileDrawerOpen: boolean;
  onCloseMobileDrawer: () => void;
}

export const PortalSidebar: React.FC<PortalSidebarProps> = ({
  mobileDrawerOpen,
  onCloseMobileDrawer
}) => {
  const {
    t,
    currentUser,
    activeScreen,
    setActiveScreen,
    isVerifiedAdmin,
    favourites,
    packageAccess,
    trialModelTestStatus
  } = useApp();

  const items = [
    { screen: 'dashboard' as const, labelBn: 'ড্যাশবোর্ড', labelEn: 'Dashboard', icon: LayoutDashboard, badge: undefined },
    { screen: 'mcq_dashboard' as const, labelBn: 'MCQ', labelEn: 'MCQ', icon: ClipboardCheck, badge: undefined },
    { screen: 'written_dashboard' as const, labelBn: 'লিখিত', labelEn: 'Written', icon: PenTool, badge: undefined },
    { screen: 'viva_mode' as const, labelBn: 'ভাইভা', labelEn: 'Viva', icon: Award, badge: undefined },
    { screen: 'favourites' as const, labelBn: 'প্রিয়', labelEn: 'Saved', icon: Heart, badge: favourites.length || undefined },
  ];

  const renderBody = (isMobile: boolean) => (
    <div className="flex h-full flex-col">
      <div className="border-b border-white/10 bg-[#0D2239] p-4 text-white">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] font-extrabold tracking-[0.16em] text-[#E2C477]">
              {t('স্টুডেন্ট পোর্টাল', 'STUDENT PORTAL')}
            </p>
            <p className="mt-1 truncate text-sm font-extrabold">{currentUser.name || t('শিক্ষার্থী', 'Student')}</p>
            {currentUser.studentId && (
              <p className="mt-0.5 font-mono text-[10px] text-slate-300">{currentUser.studentId}</p>
            )}
          </div>
          {isMobile && (
            <button
              type="button"
              onClick={onCloseMobileDrawer}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white transition hover:bg-white/20"
              aria-label={t('মেনু বন্ধ করুন', 'Close menu')}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/10 pt-3 text-[10px]">
          <span className="truncate font-semibold text-slate-200">
            {packageAccess.accessSource === 'paid'
              ? t('পেইড পাস সক্রিয়', 'Paid Pass Active')
              : packageAccess.isComplimentaryAccess
                ? t('অ্যাডমিন প্রদত্ত পাস', 'Complimentary Pass')
                : t('ফ্রি অ্যাকাউন্ট · CPC ও SRA', 'Free Account · CPC & SRA')}
          </span>
          {trialModelTestStatus && (
            <span className="shrink-0 font-mono font-bold text-[#E2C477]">
              {trialModelTestStatus.attemptsUsed}/{trialModelTestStatus.maxAttempts}
            </span>
          )}
        </div>
      </div>

      <nav aria-label={t('পোর্টাল নেভিগেশন', 'Portal Navigation')} className="flex-1 space-y-1 p-3">
        <p className="px-3 pb-2 pt-1 text-[10px] font-extrabold tracking-[0.15em] text-slate-400">
          {t('প্রস্তুতির বিভাগ', 'PREPARATION')}
        </p>
        {items.map(item => {
          const Icon = item.icon;
          const isActive = activeScreen === item.screen ||
            (item.screen === 'mcq_dashboard' && ['subjects', 'practice', 'previous_year_practice', 'tests', 'exam', 'history', 'result'].includes(activeScreen)) ||
            (item.screen === 'written_dashboard' && ['study_materials', 'drafting', 'problem_solution', 'written_mode', 'syllabus_progress'].includes(activeScreen));
          return (
            <button
              key={item.screen}
              type="button"
              onClick={() => {
                setActiveScreen(item.screen);
                onCloseMobileDrawer();
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-sm font-bold transition ${isActive
                ? 'bg-[#0D2239] text-[#E2C477] shadow-sm'
                : 'text-slate-600 hover:bg-slate-100 hover:text-[#102A43] dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'}`}
            >
              <span className="flex min-w-0 items-center gap-3">
                <Icon className={`h-[18px] w-[18px] shrink-0 ${isActive ? 'text-[#E2C477]' : 'text-slate-400'}`} />
                <span className="truncate">{t(item.labelBn, item.labelEn)}</span>
              </span>
              {item.badge !== undefined && (
                <span className={`font-mono text-[11px] ${isActive ? 'text-[#E2C477]' : 'text-slate-400'}`}>{item.badge}</span>
              )}
            </button>
          );
        })}
      </nav>

      {isVerifiedAdmin && (
        <div className="border-t border-slate-200 p-3 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              setActiveScreen('admin');
              onCloseMobileDrawer();
            }}
            className={`flex min-h-11 w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-sm font-bold transition ${activeScreen === 'admin'
              ? 'border-[#D4AF37] bg-[#0D2239] text-[#E2C477]'
              : 'border-amber-200 bg-amber-50 text-[#765817] hover:bg-amber-100 dark:border-amber-900 dark:bg-amber-950/30 dark:text-[#E2C477]'}`}
          >
            <ShieldAlert className="h-[18px] w-[18px]" />
            {t('অ্যাডমিন প্যানেল', 'Admin Panel')}
          </button>
        </div>
      )}
      <div className="border-t border-slate-200 px-4 py-3 text-[10px] font-semibold tracking-wide text-slate-400 dark:border-slate-800">
        SANAD PREP BD
      </div>
    </div>
  );

  return (
    <>
      <aside className="sticky top-24 hidden max-h-[calc(100vh-7rem)] w-60 shrink-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_5px_24px_rgba(15,35,55,0.04)] dark:border-slate-800 dark:bg-slate-900 lg:flex">
        {renderBody(false)}
      </aside>
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <button
            type="button"
            aria-label={t('মেনু বন্ধ করুন', 'Close menu')}
            onClick={onCloseMobileDrawer}
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-[2px]"
          />
          <aside
            role="dialog"
            aria-label={t('স্টুডেন্ট পোর্টাল মেনু', 'Student Portal Menu')}
            className="relative z-10 flex h-full w-72 max-w-[86vw] flex-col border-r border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            {renderBody(true)}
          </aside>
        </div>
      )}
    </>
  );
};
