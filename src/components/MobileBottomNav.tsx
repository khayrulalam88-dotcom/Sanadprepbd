import React from 'react';
import { Award, ClipboardCheck, Home, Menu, PenTool } from 'lucide-react';
import { useApp } from '../context/AppContext';

interface MobileBottomNavProps {
  onOpenPortalDrawer?: () => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({ onOpenPortalDrawer }) => {
  const { t, isLoggedIn, activeScreen, setActiveScreen, activeAttempt } = useApp();

  const hideForExam =
    (activeScreen === 'exam' && activeAttempt?.status === 'in_progress') ||
    activeScreen === 'admin_login';

  if (hideForExam) return null;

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
      key: 'mcq',
      label: 'MCQ',
      icon: ClipboardCheck,
      isActive:
        activeScreen === 'mcq_dashboard' ||
        activeScreen === 'subjects' ||
        activeScreen === 'practice' ||
        activeScreen === 'previous_year_practice' ||
        activeScreen === 'tests' ||
        activeScreen === 'exam' ||
        activeScreen === 'history' ||
        activeScreen === 'result',
      onClick: () => setActiveScreen('mcq_dashboard')
    },
    {
      key: 'written',
      label: t('লিখিত', 'Written'),
      icon: PenTool,
      isActive:
        activeScreen === 'written_dashboard' ||
        activeScreen === 'study_materials' ||
        activeScreen === 'written_mode' ||
        activeScreen === 'drafting' ||
        activeScreen === 'problem_solution' ||
        activeScreen === 'syllabus_progress',
      onClick: () => setActiveScreen('written_dashboard')
    },
    {
      key: 'viva',
      label: t('ভাইভা', 'Viva'),
      icon: Award,
      isActive: activeScreen === 'viva_mode',
      onClick: () => setActiveScreen('viva_mode')
    },
  ];

  if (isLoggedIn && onOpenPortalDrawer) {
    items.push({
      key: 'menu',
      label: t('মেনু', 'Menu'),
      icon: Menu,
      isActive:
        activeScreen === 'profile' ||
        activeScreen === 'favourites' ||
        activeScreen === 'leaderboard' ||
        activeScreen === 'subscription' ||
        activeScreen === 'notices' ||
        activeScreen === 'settings' ||
        activeScreen === 'admin',
      onClick: onOpenPortalDrawer
    });
  }

  return (
    <nav
      aria-label={t('মোবাইল নেভিগেশন', 'Mobile Navigation')}
      className="fixed inset-x-0 bottom-0 z-40 border-t border-[#D9E2EC] bg-[#F8FAFD]/95 shadow-[0_-6px_24px_rgba(16,42,67,0.10)] backdrop-blur-md dark:border-[#243B53] dark:bg-[#102A43]/95 md:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <div className={`mx-auto grid max-w-lg items-stretch px-1 ${isLoggedIn && onOpenPortalDrawer ? 'grid-cols-5' : 'grid-cols-4'}`}>
        {items.map(item => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              onClick={item.onClick}
              aria-current={item.isActive ? 'page' : undefined}
              className={`flex min-h-[58px] cursor-pointer flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[10px] font-bold transition-all duration-200 ${item.isActive
                ? 'text-[#102A43] dark:text-[#D4AF37]'
                : 'text-[#627D98] hover:text-[#102A43] dark:text-[#BCCCDC] dark:hover:text-white'}`}
            >
              <span className={`flex h-7 w-9 items-center justify-center rounded-lg transition ${item.isActive ? 'bg-[#102A43]/[0.10] ring-1 ring-[#D4AF37]/35 dark:bg-[#D4AF37]/[0.16] dark:ring-[#D4AF37]/30' : ''}`}>
                <Icon className="h-4 w-4 shrink-0" />
              </span>
              <span className="max-w-full truncate leading-tight">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

