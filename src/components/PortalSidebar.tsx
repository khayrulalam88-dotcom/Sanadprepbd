import React from 'react';
import {
  Award,
  Bell,
  BookMarked,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Crown,
  FileText,
  Heart,
  History,
  Layers,
  LayoutDashboard,
  Library,
  PenTool,
  Scale,
  Settings,
  ShieldAlert,
  TrendingUp,
  Trophy,
  User,
  X
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { AppScreen } from '../types';

interface PortalSidebarProps {
  mobileDrawerOpen: boolean;
  onCloseMobileDrawer: () => void;
}

interface NavGroup {
  id: string;
  titleBn: string;
  titleEn: string;
  items: Array<{
    screen: AppScreen;
    labelBn: string;
    labelEn: string;
    icon: React.ComponentType<{ className?: string }>;
    matchScreens?: AppScreen[];
    badge?: number | string;
  }>;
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
    unreadNoticeCount,
    favourites,
    profileAggregate,
    syllabusProgress,
    packageAccess,
    trialModelTestStatus
  } = useApp();

  const studentId = profileAggregate?.studentId || currentUser.studentId;
  const overallPct = syllabusProgress?.overallPercentage ?? 0;

  const navGroups: NavGroup[] = [
    {
      id: 'core',
      titleBn: 'মূল পোর্টাল',
      titleEn: 'Core Portal',
      items: [
        {
          screen: 'dashboard',
          labelBn: 'ড্যাশবোর্ড',
          labelEn: 'Dashboard',
          icon: LayoutDashboard
        },
        {
          screen: 'mcq_dashboard',
          labelBn: 'MCQ হাব',
          labelEn: 'MCQ Hub',
          icon: ClipboardCheck
        },
        {
          screen: 'written_dashboard',
          labelBn: 'Written হাব',
          labelEn: 'Written Hub',
          icon: PenTool
        },
        {
          screen: 'viva_mode',
          labelBn: 'Viva (Read-Only)',
          labelEn: 'Viva (Read-Only)',
          icon: Award
        },
        {
          screen: 'profile',
          labelBn: 'স্টুডেন্ট প্রোফাইল',
          labelEn: 'Student Profile',
          icon: User
        },
        {
          screen: 'syllabus_progress',
          labelBn: 'সিলেবাস প্রোগ্রেস',
          labelEn: 'Syllabus Progress',
          icon: TrendingUp,
          badge: syllabusProgress ? `${overallPct}%` : undefined
        }
      ]
    },
    {
      id: 'study',
      titleBn: 'অধ্যয়ন ও অনুশীলন',
      titleEn: 'Study & Practice',
      items: [
        {
          screen: 'study_materials',
          labelBn: 'স্টাডি ম্যাটেরিয়াল',
          labelEn: 'Study Materials',
          icon: Library
        },
        {
          screen: 'subjects',
          labelBn: 'বিষয়ভিত্তিক অনুশীলন',
          labelEn: 'Subject Practice',
          icon: Layers,
          matchScreens: ['subjects', 'practice']
        },
        {
          screen: 'previous_year_practice',
          labelBn: 'বিগত বছরের প্রশ্ন',
          labelEn: 'Previous Year Qs',
          icon: BookOpen
        },
        {
          screen: 'written_mode',
          labelBn: 'লিখিত অনুশীলন',
          labelEn: 'Written Mode',
          icon: FileText
        },
        {
          screen: 'viva_mode',
          labelBn: 'ভাইভা প্রশ্নোত্তর',
          labelEn: 'Viva Q&A Reader',
          icon: Award
        },
        {
          screen: 'drafting',
          labelBn: 'ড্রাফটিং টেমপ্লেট',
          labelEn: 'Drafting Guides',
          icon: PenTool
        },
        {
          screen: 'problem_solution',
          labelBn: 'প্রবলেম সলিউশন',
          labelEn: 'Problem Solutions',
          icon: Scale
        }
      ]
    },
    {
      id: 'exams',
      titleBn: 'পরীক্ষা ও মেধা তালিকা',
      titleEn: 'Exams & Merit',
      items: [
        {
          screen: 'tests',
          labelBn: 'পূর্ণাঙ্গ মডেল টেস্ট',
          labelEn: 'Model Tests',
          icon: ClipboardCheck,
          matchScreens: ['tests', 'exam']
        },
        {
          screen: 'history',
          labelBn: 'পরীক্ষার ইতিহাস',
          labelEn: 'Exam History',
          icon: History,
          matchScreens: ['history', 'result']
        },
        {
          screen: 'favourites',
          labelBn: 'প্রিয় প্রশ্নসমূহ',
          labelEn: 'Favourites',
          icon: Heart,
          badge: favourites.length > 0 ? favourites.length : undefined
        },
        {
          screen: 'leaderboard',
          labelBn: 'মেধা তালিকা',
          labelEn: 'Leaderboard',
          icon: Trophy
        }
      ]
    },
    {
      id: 'account',
      titleBn: 'পাস, নোটিশ ও সেটিংস',
      titleEn: 'Account & Info',
      items: [
        {
          screen: 'subscription',
          labelBn: 'সাবস্ক্রিপশন পাস',
          labelEn: 'Subscription Plans',
          icon: Crown
        },
        {
          screen: 'notices',
          labelBn: 'নোটিশ বোর্ড',
          labelEn: 'Notices',
          icon: Bell,
          badge: unreadNoticeCount > 0 ? unreadNoticeCount : undefined
        },
        {
          screen: 'settings',
          labelBn: 'সেটিংস ও সহায়তা',
          labelEn: 'Settings & Help',
          icon: Settings
        }
      ]
    }
  ];

  const handleSelectScreen = (screen: AppScreen) => {
    setActiveScreen(screen);
    onCloseMobileDrawer();
  };

  const renderSidebarBody = (isMobile: boolean) => (
    <div className="flex flex-col h-full">
      {/* Compact Institutional Candidate Identity Card */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 bg-[#102A43] text-white">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#D4AF37]">
              {t('স্টুডেন্ট পোর্টাল', 'Student Portal')}
            </p>
            <p className="text-sm font-black truncate mt-0.5">{currentUser.name || t('শিক্ষার্থী', 'Student')}</p>
            {studentId && (
              <p className="text-[11px] font-mono tabular-nums text-slate-300 mt-0.5">{studentId}</p>
            )}
          </div>
          {isMobile && (
            <button
              type="button"
              onClick={onCloseMobileDrawer}
              className="p-2 min-w-[40px] min-h-[40px] rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0"
              aria-label={t('মেনু বন্ধ করুন', 'Close menu')}
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        <div className="mt-3 pt-2.5 border-t border-white/10 flex items-center justify-between gap-2 text-[11px]">
          <span className="font-semibold text-slate-200 truncate">
            {packageAccess.accessSource === 'paid'
              ? t('প্রো পাস সক্রিয়', 'Pro Pass Active')
              : packageAccess.isComplimentaryAccess
                ? t('অ্যাডমিন প্রদত্ত পাস', 'Complimentary Pass')
                : t('ফ্রি অ্যাকাউন্ট (CPC ও SRA)', 'Free Account (CPC & SRA)')}
          </span>
          {packageAccess.isTrialAccess && trialModelTestStatus && (
            <span className="font-mono tabular-nums font-bold text-[#D4AF37] shrink-0">
              {t('ফ্রি মক:', 'Free Mocks:')} {trialModelTestStatus.attemptsUsed}/{trialModelTestStatus.maxAttempts}
            </span>
          )}
          {!packageAccess.isTrialAccess && syllabusProgress && (
            <span className="font-mono tabular-nums font-bold text-[#D4AF37] shrink-0">
              {overallPct}%
            </span>
          )}
        </div>
      </div>

      {/* Scrollable Navigation Groups */}
      <nav
        aria-label={t('পোর্টাল নেভিগেশন', 'Portal Navigation')}
        className="flex-1 overflow-y-auto p-3 space-y-5"
      >
        {isVerifiedAdmin && (
          <div className="space-y-1">
            <p className="px-2.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-700 dark:text-[#D4AF37]">
              {t('মালিকানাধীন কন্ট্রোল', 'Owner Administration')}
            </p>
            <button
              type="button"
              onClick={() => handleSelectScreen('admin')}
              className={`w-full min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between gap-2 transition cursor-pointer ${
                activeScreen === 'admin'
                  ? 'bg-[#102A43] text-[#D4AF37] border border-[#D4AF37]'
                  : 'bg-amber-50 dark:bg-amber-950/30 text-[#102A43] dark:text-[#D4AF37] border border-amber-200 dark:border-[#D4AF37]/30 hover:bg-amber-100'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <ShieldAlert className="w-4 h-4 shrink-0 text-[#D4AF37]" />
                <span className="truncate">{t('অ্যাডমিন প্যানেল', 'Admin Panel')}</span>
              </span>
            </button>
          </div>
        )}

        {navGroups.map(group => (
          <div key={group.id} className="space-y-1">
            <p className="px-2.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              {t(group.titleBn, group.titleEn)}
            </p>
            <div className="space-y-0.5">
              {group.items.map(item => {
                const Icon = item.icon;
                const isActive = item.matchScreens
                  ? item.matchScreens.includes(activeScreen)
                  : activeScreen === item.screen;

                return (
                  <button
                    key={item.screen}
                    type="button"
                    onClick={() => handleSelectScreen(item.screen)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`w-full min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between gap-2 transition cursor-pointer ${
                      isActive
                        ? 'bg-[#102A43] text-[#D4AF37] shadow-xs'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isActive ? 'text-[#D4AF37]' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      />
                      <span className="truncate">{t(item.labelBn, item.labelEn)}</span>
                    </span>
                    {item.badge !== undefined && (
                      <span
                        className={`text-[11px] font-mono tabular-nums font-bold shrink-0 ${
                          isActive ? 'text-[#D4AF37]' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Footer Note */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <BookMarked className="w-3.5 h-3.5 text-[#0D9488]" />
          <span>{t('৭টি মূল আইন', '7 Core Acts')}</span>
        </span>
        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>{t('নিরাপদ', 'Verified')}</span>
        </span>
      </div>
    </div>
  );

  return (
    <>
      {/* Persistent Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl overflow-hidden shadow-xs sticky top-24 max-h-[calc(100vh-7rem)]">
        {renderSidebarBody(false)}
      </aside>

      {/* Mobile & Tablet Slide-Over Portal Drawer */}
      {mobileDrawerOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={onCloseMobileDrawer}
          />
          <aside
            role="dialog"
            aria-label={t('স্টুডেন্ট পোর্টাল মেনু', 'Student Portal Menu')}
            className="relative z-10 w-72 max-w-[85vw] h-full bg-white dark:bg-slate-900 shadow-2xl border-r border-slate-200 dark:border-slate-800 flex flex-col"
          >
            {renderSidebarBody(true)}
          </aside>
        </div>
      )}
    </>
  );
};
