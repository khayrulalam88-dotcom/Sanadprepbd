import React from 'react';
import { ClipboardCheck, Home, Layers, Menu, TrendingUp, User, BookMarked } from 'lucide-react';
import { useApp } from '../context/AppContext';

interface MobileBottomNavProps {
  onOpenPortalDrawer?: () => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({ onOpenPortalDrawer }) => {
  const {
    t,
    isLoggedIn,
    activeScreen,
    setActiveScreen,
    activeAttempt
  } = useApp();

  // Hide mobile bottom bar during distraction-free timed exams or admin login
  const hideForExam =
    (activeScreen === 'exam' && activeAttempt?.status === 'in_progress') ||
    activeScreen === 'admin_login';

  if (hideForExam) {
    return null;
  }

  const homeTarget = isLoggedIn ? 'dashboard' : 'landing';
  const items = [
    {
      key: 'home',
      label: t('হোম', 'Home'),
      icon: Home,
      isActive: activeScreen === 'landing' || activeScreen === 'dashboard',
      onClick: () => setActiveScreen(homeTarget)
    },
    {
      key: 'practice',
      label: t('অনুশীলন', 'Practice'),
      icon: Layers,
      isActive:
        activeScreen === 'subjects' ||
        activeScreen === 'practice' ||
        activeScreen === 'previous_year_practice',
      onClick: () => setActiveScreen('subjects')
    },
    {
      key: 'exams',
      label: t('পরীক্ষা', 'Exams'),
      icon: ClipboardCheck,
      isActive:
        activeScreen === 'tests' ||
        activeScreen === 'exam' ||
        activeScreen === 'result',
      onClick: () => setActiveScreen('tests')
    },
    isLoggedIn
      ? {
          key: 'syllabus',
          label: t('সিলেবাস', 'Syllabus'),
          icon: TrendingUp,
          isActive: activeScreen === 'syllabus_progress' || activeScreen === 'study_materials',
          onClick: () => setActiveScreen('syllabus_progress')
        }
      : {
          key: 'materials',
          label: t('পাঠ্যসামগ্রী', 'Materials'),
          icon: BookMarked,
          isActive:
            activeScreen === 'study_materials' ||
            activeScreen === 'drafting' ||
            activeScreen === 'problem_solution',
          onClick: () => setActiveScreen('study_materials')
        },
    isLoggedIn && onOpenPortalDrawer
      ? {
          key: 'menu',
          label: t('মেনু', 'Menu'),
          icon: Menu,
          isActive:
            activeScreen === 'profile' ||
            activeScreen === 'favourites' ||
            activeScreen === 'history' ||
            activeScreen === 'leaderboard' ||
            activeScreen === 'subscription' ||
            activeScreen === 'notices' ||
            activeScreen === 'settings' ||
            activeScreen === 'admin',
          onClick: onOpenPortalDrawer
        }
      : {
          key: 'profile',
          label: t('প্রোফাইল', 'Profile'),
          icon: User,
          isActive:
            activeScreen === 'profile' ||
            activeScreen === 'favourites' ||
            activeScreen === 'history' ||
            activeScreen === 'admin',
          onClick: () => setActiveScreen('profile')
        }
  ];

  return (
    <nav
      aria-label={t('মোবাইল নেভিগেশন', 'Mobile Bottom Navigation')}
      className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 shadow-[0_-4px_20px_rgba(16,42,67,0.08)]"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <div className="grid grid-cols-5 items-stretch max-w-lg mx-auto px-1">
        {items.map(item => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              onClick={item.onClick}
              aria-current={item.isActive ? 'page' : undefined}
              className={`min-h-[52px] py-1.5 px-1 flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition cursor-pointer ${
                item.isActive
                  ? 'text-[#102A43] dark:text-[#D4AF37]'
                  : 'text-slate-500 dark:text-slate-400 hover:text-[#102A43] dark:hover:text-slate-200'
              }`}
            >
              <span
                className={`w-8 h-6 rounded-lg flex items-center justify-center transition ${
                  item.isActive ? 'bg-[#102A43]/10 dark:bg-[#D4AF37]/15' : ''
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
              </span>
              <span className="truncate max-w-full leading-tight">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
