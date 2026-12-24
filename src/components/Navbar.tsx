import React, { useMemo, useState } from 'react';
import { useApp, useBackDismissibleModal } from '../context/AppContext';
import { auth, isVerifiedOwnerAccount } from '../lib/firebase';
import { sortNoticesForDisplay } from '../lib/noticeHelpers';
import type { AdminNotice } from '../types';
import { Logo } from './Logo';
import { PWAInstallButton } from './PWAInstallButton';
import {
  Home,
  Languages,
  User,
  ShieldCheck,
  LogOut,
  LayoutDashboard,
  ShieldAlert,
  ChevronDown,
  BookOpen,
  Bell,
  RefreshCw,
  X,
  CheckCircle2,
  Pin,
  Calendar,
  Heart,
  Sun,
  Moon,
  Monitor,
  Layers,
  ClipboardCheck,
  BookMarked,
  Menu
} from 'lucide-react';

interface NavbarProps {
  onOpenPortalDrawer?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({ onOpenPortalDrawer }) => {
  const {
    language,
    toggleLanguage,
    t,
    currentUser,
    isLoggedIn,
    isVerifiedAdmin,
    verifiedSignInProvider,
    logoutUser,
    activeScreen,
    setActiveScreen,
    setShowLoginModal,
    notices,
    unreadNoticeCount,
    refreshNotices,
    markNoticeRead,
    favourites,
    hasCapability,
    themeMode,
    toggleThemeMode
  } = useApp();

  const [adminDropdownOpen, setAdminDropdownOpen] = useState(false);
  const [notificationPanelOpen, setNotificationPanelOpen] = useState(false);
  const [refreshingNotices, setRefreshingNotices] = useState(false);
  const [selectedBellNotice, setSelectedBellNotice] = useState<AdminNotice | null>(null);

  useBackDismissibleModal('navbar_admin_dropdown', adminDropdownOpen, () => setAdminDropdownOpen(false));
  useBackDismissibleModal('navbar_notification_panel', notificationPanelOpen, () =>
    setNotificationPanelOpen(false)
  );
  useBackDismissibleModal('navbar_notice_detail', Boolean(selectedBellNotice), () =>
    setSelectedBellNotice(null)
  );

  // Super Admin Check (requires live Firebase Auth owner UID + Google provider + server-verified Google admin session)
  const isAdmin =
    isLoggedIn &&
    isVerifiedAdmin &&
    Boolean(auth?.currentUser) &&
    isVerifiedOwnerAccount(
      auth?.currentUser
        ? {
            uid: auth.currentUser.uid,
            email: auth.currentUser.email,
            emailVerified: auth.currentUser.emailVerified,
            signInProvider: verifiedSignInProvider
          }
        : null
    ) &&
    currentUser.role === 'admin';
  const isStudentLoggedIn = isLoggedIn && !isAdmin;

  const sortedNotices = useMemo(() => sortNoticesForDisplay(notices), [notices]);

  const handleBellRefresh = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (refreshingNotices) return;
    setRefreshingNotices(true);
    try {
      await refreshNotices();
    } finally {
      setRefreshingNotices(false);
    }
  };

  const handleOpenBellNotice = (notice: AdminNotice) => {
    setSelectedBellNotice(notice);
    setNotificationPanelOpen(false);
    if (!notice.isRead) {
      void markNoticeRead(notice.id);
    }
  };

  const handleViewAllNoticesOnDashboard = () => {
    setNotificationPanelOpen(false);
    setActiveScreen('notices');
    if (typeof window !== 'undefined') {
      setTimeout(() => {
        const el = document.getElementById('student-notices-section');
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 150);
    }
  };

  const firstName = (currentUser.name || 'Student').split(' ')[0];

  const themeIcon =
    themeMode === 'dark' ? (
      <Moon className="w-3.5 h-3.5 text-[#D4AF37] shrink-0" />
    ) : themeMode === 'light' ? (
      <Sun className="w-3.5 h-3.5 text-amber-500 shrink-0" />
    ) : (
      <Monitor className="w-3.5 h-3.5 text-[#102A43] dark:text-slate-300 shrink-0" />
    );


  return (
    <header className={`${['study_materials', 'written_mode', 'viva_mode'].includes(activeScreen) ? 'relative md:sticky md:top-0' : 'sticky top-0'} z-40 bg-[#F8FAFD] dark:bg-[#102A43] border-b border-[#D9E2EC] dark:border-[#243B53] shadow-sm transition-colors duration-200`}>
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2 py-2.5 md:py-0 md:min-h-[4.5rem] md:flex-nowrap">
          {/* 1. Brand Logo + Mobile Portal Drawer Button */}
          <div className="order-1 flex items-center gap-2 shrink-0">
            {isLoggedIn &&
              activeScreen !== 'landing' &&
              activeScreen !== 'admin_login' &&
              onOpenPortalDrawer && (
                <button
                  type="button"
                  onClick={onOpenPortalDrawer}
                  className="lg:hidden min-w-[42px] min-h-[42px] p-2 rounded-xl border border-[#D9E2EC] dark:border-[#D4AF37]/30 bg-white dark:bg-[#1B354F] hover:bg-[#E8EEF6] dark:hover:bg-[#243B53] text-[#102A43] dark:text-[#D4AF37] flex items-center justify-center cursor-pointer shrink-0 shadow-xs transition-all duration-200"
                  aria-label={t('পোর্টাল মেনু খুলুন', 'Open portal menu')}
                  title={t('পোর্টাল মেনু', 'Portal Menu')}
                >
                  <Menu className="w-5 h-5" />
                </button>
              )}

            <div
              className="cursor-pointer shrink-0"
              onClick={() => setActiveScreen(isLoggedIn ? 'dashboard' : 'landing')}
              title="Sanad Prep BD Home"
            >
              <Logo
                size="md"
                variant="navbar"
                language={language}
                showTagline={true}
                hideTaglineOnMobile={true}
              />
            </div>
          </div>

          {/* 2. Primary Navigation (Desktop & Tablet inline; Mobile uses bottom bar + compact links) */}
          <nav
            aria-label={t('প্রধান মেনু', 'Primary Navigation')}
            className="order-3 hidden md:flex items-center gap-1.5 lg:gap-2 md:order-2"
          >
            <button
              type="button"
              onClick={() => setActiveScreen(isLoggedIn ? 'dashboard' : 'landing')}
              className={`px-3.5 py-2 rounded-xl text-xs lg:text-sm font-bold border transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0 shadow-sm hover:-translate-y-0.5 ${
                activeScreen === 'landing' || activeScreen === 'dashboard'
                  ? 'bg-gradient-to-br from-[#42B987] via-[#16805A] to-[#0B5A40] text-white border-emerald-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.6),0_4px_12px_rgba(16,105,75,0.28)] ring-1 ring-white/40'
                  : 'bg-gradient-to-b from-white to-[#EAF5EF] dark:from-[#285442] dark:to-[#17382D] text-[#176B50] dark:text-emerald-100 border-emerald-200 dark:border-emerald-700/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_2px_6px_rgba(16,105,75,0.12)] hover:from-[#F5FFF9] hover:to-[#DDF2E5] dark:hover:from-[#2A5A47] dark:hover:to-[#1B4738] hover:shadow-md'
              }`}
            >
              {isLoggedIn ? t('ড্যাশবোর্ড', 'Dashboard') : t('হোম', 'Home')}
            </button>

            <button
              type="button"
              onClick={() => setActiveScreen('mcq_dashboard')}
              className={`px-3.5 py-2 rounded-xl text-xs lg:text-sm font-bold border transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0 shadow-sm hover:-translate-y-0.5 ${
                activeScreen === 'mcq_dashboard' ||
                activeScreen === 'subjects' ||
                activeScreen === 'practice' ||
                activeScreen === 'previous_year_practice' ||
                activeScreen === 'tests' ||
                activeScreen === 'exam' ||
                activeScreen === 'history' ||
                activeScreen === 'result'
                  ? 'bg-gradient-to-br from-[#42B987] via-[#16805A] to-[#0B5A40] text-white border-emerald-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.6),0_4px_12px_rgba(16,105,75,0.28)] ring-1 ring-white/40'
                  : 'bg-gradient-to-b from-white to-[#EAF5EF] dark:from-[#285442] dark:to-[#17382D] text-[#176B50] dark:text-emerald-100 border-emerald-200 dark:border-emerald-700/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_2px_6px_rgba(16,105,75,0.12)] hover:from-[#F5FFF9] hover:to-[#DDF2E5] dark:hover:from-[#2A5A47] dark:hover:to-[#1B4738] hover:shadow-md'
              }`}
            >
              {t('MCQ', 'MCQ')}
            </button>

            <button
              type="button"
              onClick={() => setActiveScreen('written_dashboard')}
              className={`px-3.5 py-2 rounded-xl text-xs lg:text-sm font-bold border transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0 shadow-sm hover:-translate-y-0.5 ${
                activeScreen === 'written_dashboard' ||
                activeScreen === 'study_materials' ||
                activeScreen === 'drafting' ||
                activeScreen === 'problem_solution' ||
                activeScreen === 'written_mode' ||
                activeScreen === 'syllabus_progress'
                  ? 'bg-gradient-to-br from-[#42B987] via-[#16805A] to-[#0B5A40] text-white border-emerald-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.6),0_4px_12px_rgba(16,105,75,0.28)] ring-1 ring-white/40'
                  : 'bg-gradient-to-b from-white to-[#EAF5EF] dark:from-[#285442] dark:to-[#17382D] text-[#176B50] dark:text-emerald-100 border-emerald-200 dark:border-emerald-700/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_2px_6px_rgba(16,105,75,0.12)] hover:from-[#F5FFF9] hover:to-[#DDF2E5] dark:hover:from-[#2A5A47] dark:hover:to-[#1B4738] hover:shadow-md'
              }`}
            >
              {t('লিখিত', 'Written')}
            </button>

            <button
              type="button"
              onClick={() => setActiveScreen('viva_mode')}
              className={`px-3.5 py-2 rounded-xl text-xs lg:text-sm font-bold border transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0 shadow-sm hover:-translate-y-0.5 ${
                activeScreen === 'viva_mode'
                  ? 'bg-gradient-to-br from-[#42B987] via-[#16805A] to-[#0B5A40] text-white border-emerald-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.6),0_4px_12px_rgba(16,105,75,0.28)] ring-1 ring-white/40'
                  : 'bg-gradient-to-b from-white to-[#EAF5EF] dark:from-[#285442] dark:to-[#17382D] text-[#176B50] dark:text-emerald-100 border-emerald-200 dark:border-emerald-700/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_2px_6px_rgba(16,105,75,0.12)] hover:from-[#F5FFF9] hover:to-[#DDF2E5] dark:hover:from-[#2A5A47] dark:hover:to-[#1B4738] hover:shadow-md'
              }`}
            >
              {t('ভাইভা', 'Viva')}
            </button>
            {/* Admin-only Navigation */}
            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => setActiveScreen('question_bank')}
                  className={`px-2.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                    activeScreen === 'question_bank'
                      ? 'bg-[#102A43] text-[#D4AF37] shadow-xs'
                      : 'text-[#334E68] dark:text-[#DCE6F1] hover:text-[#102A43] dark:hover:text-white hover:bg-[#E8EEF6] dark:hover:bg-[#1B354F]'
                  }`}
                >
                  <BookOpen className="w-4 h-4 shrink-0" />
                  <span>{t('প্রশ্ন সম্ভার', 'Bank')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveScreen('admin')}
                  className={`px-2.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                    activeScreen === 'admin'
                      ? 'bg-[#102A43] text-[#D4AF37] border border-[#D4AF37] shadow-xs'
                      : 'text-[#102A43] dark:text-[#D4AF37] bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-[#D4AF37]/40 hover:bg-amber-100'
                  }`}
                >
                  <ShieldAlert className="w-4 h-4 text-[#D4AF37] shrink-0" />
                  <span>{t('অ্যাডমিন', 'Admin')}</span>
                </button>
              </>
            )}

            {/* Logged in student Favourites shortcut */}
            {isStudentLoggedIn && (
              <button
                type="button"
                onClick={() => setActiveScreen('favourites')}
                className={`px-2.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                  activeScreen === 'favourites'
                    ? 'bg-[#102A43] text-[#D4AF37] shadow-xs'
                    : 'text-[#334E68] dark:text-[#DCE6F1] hover:text-[#102A43] dark:hover:text-white hover:bg-[#E8EEF6] dark:hover:bg-[#1B354F]'
                }`}
              >
                <Heart
                  className={`w-4 h-4 shrink-0 ${
                    activeScreen === 'favourites' ? 'text-[#D4AF37] fill-current' : 'text-rose-500'
                  }`}
                />
                <span>{t('প্রিয়', 'Saved')}</span>
                {hasCapability('favourites') && favourites.length > 0 && (
                  <span
                    className={`text-[11px] font-mono tabular-nums ${
                      activeScreen === 'favourites'
                        ? 'text-[#D4AF37]'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    ({favourites.length})
                  </span>
                )}
              </button>
            )}
          </nav>

          {/* 3. Right Utilities: Theme Switcher, Notification Bell, PWA Install, Language & Auth */}
          <div className="order-2 ml-auto md:order-3 md:ml-0 flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleThemeMode}
              className="w-9 h-9 flex items-center justify-center rounded-xl border border-emerald-200 dark:border-emerald-700/70 bg-gradient-to-b from-white to-[#DDEFE4] dark:from-[#285442] dark:to-[#17382D] text-[#176B50] dark:text-emerald-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_2px_7px_rgba(16,105,75,0.15)] hover:-translate-y-0.5 hover:shadow-md transition-all duration-200 cursor-pointer shrink-0"
              title={t('থিম পরিবর্তন করুন (Light / Dark / System)', 'Switch Theme (Light / Dark / System)')}
              aria-label={t('থিম পরিবর্তন করুন', 'Switch Theme')}
            >
              {themeIcon}
              
            </button>
            {/* Notification Bell Button (for signed-in users) */}
            {isLoggedIn && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setNotificationPanelOpen(prev => !prev)}
                  className={`relative p-2 rounded-xl border transition flex items-center justify-center cursor-pointer ${
                    notificationPanelOpen
                      ? 'bg-gradient-to-br from-[#42B987] via-[#16805A] to-[#0B5A40] text-white border-emerald-300 shadow-md'
                      : 'bg-gradient-to-b from-white to-[#EAF5EF] dark:from-[#285442] dark:to-[#17382D] hover:from-[#F5FFF9] hover:to-[#DDF2E5] text-[#176B50] dark:text-emerald-100 border-emerald-200 dark:border-emerald-700/70 shadow-sm'
                  }`}
                  aria-label={t('নোটিশ ও ঘোষণা', 'Notifications')}
                  aria-expanded={notificationPanelOpen}
                  title={t('নোটিশ ও ঘোষণা', 'Notifications')}
                >
                  <Bell className="w-4 h-4" />
                  {unreadNoticeCount > 0 && (
                    <span
                      data-testid="notification-unread-badge"
                      className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-black flex items-center justify-center shadow-xs"
                    >
                      {unreadNoticeCount > 9 ? '9+' : unreadNoticeCount}
                    </span>
                  )}
                </button>

                {/* Notification Popover / Mobile Sheet */}
                {notificationPanelOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40 bg-slate-950/30 sm:bg-transparent"
                      onClick={() => setNotificationPanelOpen(false)}
                    />
                    <div
                      role="dialog"
                      aria-label={t('নোটিশ ও ঘোষণা', 'Notifications')}
                      className="fixed inset-x-3 top-16 z-50 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96 bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden"
                    >
                      <div className="px-4 py-3 bg-[#102A43] text-white flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Bell className="w-4 h-4 text-[#D4AF37] shrink-0" />
                          <span className="font-bold text-xs sm:text-sm truncate">
                            {t('নোটিশ ও ঘোষণা', 'Notifications')}
                          </span>
                          {unreadNoticeCount > 0 && (
                            <span className="text-[11px] font-bold text-[#D4AF37] tabular-nums shrink-0">
                              · {unreadNoticeCount} {t('অপঠিত', 'Unread')}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={handleBellRefresh}
                            disabled={refreshingNotices}
                            className="p-1.5 rounded-lg hover:bg-white/10 text-slate-200 cursor-pointer disabled:opacity-50"
                            title={t('রিফ্রেশ করুন', 'Refresh')}
                            aria-label={t('রিফ্রেশ করুন', 'Refresh notifications')}
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${refreshingNotices ? 'animate-spin' : ''}`}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => setNotificationPanelOpen(false)}
                            className="p-1.5 rounded-lg hover:bg-white/10 text-slate-200 cursor-pointer"
                            aria-label={t('বন্ধ করুন', 'Close notifications')}
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div className="max-h-[60vh] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                        {sortedNotices.length === 0 ? (
                          <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                            <Bell className="w-6 h-6 mx-auto mb-1.5 text-slate-300 dark:text-slate-600" />
                            <p>{t('বর্তমানে কোনো নোটিশ নেই।', 'No notifications available right now.')}</p>
                          </div>
                        ) : (
                          sortedNotices.slice(0, 8).map(notice => {
                            const title =
                              language === 'bn' ? notice.titleBn : notice.titleEn || notice.titleBn;
                            const msg =
                              language === 'bn'
                                ? notice.messageBn
                                : notice.messageEn || notice.messageBn;
                            const dateStr = notice.publishedAt || notice.scheduledAt || notice.createdAt;
                            return (
                              <div
                                key={notice.id}
                                onClick={() => handleOpenBellNotice(notice)}
                                className={`p-3.5 transition cursor-pointer space-y-1.5 ${
                                  !notice.isRead
                                    ? 'bg-amber-50/50 dark:bg-amber-950/20 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                                    : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    {!notice.isRead && (
                                      <span
                                        className="w-2 h-2 rounded-full bg-rose-600 shrink-0"
                                        title={t('অপঠিত', 'Unread')}
                                      />
                                    )}
                                    {notice.isPinned && (
                                      <Pin className="w-3 h-3 text-[#102A43] dark:text-[#D4AF37] shrink-0" />
                                    )}
                                    <span className="text-[10px] text-slate-400 flex items-center gap-1">
                                      <Calendar className="w-3 h-3" />
                                      {new Date(dateStr).toLocaleDateString()}
                                    </span>
                                  </div>

                                  {notice.isRead ? (
                                    <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1 shrink-0">
                                      <CheckCircle2 className="w-3 h-3" />
                                      <span>{t('পঠিত', 'Read')}</span>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={e => {
                                        e.stopPropagation();
                                        void markNoticeRead(notice.id);
                                      }}
                                      className="px-2 py-0.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 text-[10px] font-bold transition cursor-pointer shrink-0"
                                    >
                                      {t('পঠিত চিহ্নিত করুন', 'Mark as Read')}
                                    </button>
                                  )}
                                </div>

                                <p className="text-xs font-bold text-[#102A43] dark:text-white line-clamp-1">
                                  {title}
                                </p>
                                <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">{msg}</p>
                              </div>
                            );
                          })
                        )}
                      </div>

                      <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-800/70 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                        <button
                          type="button"
                          onClick={handleViewAllNoticesOnDashboard}
                          className="text-xs font-bold text-[#102A43] dark:text-[#D4AF37] hover:underline cursor-pointer"
                        >
                          {t('ড্যাশবোর্ডে সব নোটিশ দেখুন', 'View All Notices')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setNotificationPanelOpen(false)}
                          className="text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                        >
                          {t('বন্ধ করুন', 'Close')}
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            <PWAInstallButton />

            {/* বাংলা / English Language Switcher */}
            <button
              type="button"
              onClick={toggleLanguage}
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl border border-emerald-200 dark:border-emerald-700/70 bg-gradient-to-b from-white to-[#EAF5EF] dark:from-[#285442] dark:to-[#17382D] text-xs font-bold text-[#176B50] dark:text-emerald-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_2px_7px_rgba(16,105,75,0.12)] hover:-translate-y-0.5 hover:shadow-md transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0"
              title={t('ভাষা পরিবর্তন করুন', 'Toggle Language')}
            >
              <Languages className="w-3.5 h-3.5 text-[#102A43] dark:text-[#D4AF37] shrink-0" />
              <span>{language === 'bn' ? 'বাংলা' : 'English'}</span>
            </button>

            {/* Auth Actions */}
            {!isLoggedIn ? (
              <button
                type="button"
                onClick={() => setShowLoginModal(true)}
                className="flex items-center gap-1.5 px-3.5 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold bg-gradient-to-br from-[#42B987] via-[#16805A] to-[#0B5A40] hover:brightness-110 text-white border border-emerald-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.6),0_4px_12px_rgba(16,105,75,0.3)] transition-all duration-200 hover:-translate-y-0.5 cursor-pointer whitespace-nowrap shrink-0"
                title="লগইন করুন"
              >
                <User className="w-4 h-4 shrink-0" />
                <span>{t('লগ ইন', 'Log In')}</span>
              </button>
            ) : isAdmin ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setAdminDropdownOpen(!adminDropdownOpen)}
                  className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl bg-[#F8F4E8] dark:bg-[#1B354F] hover:bg-[#F1E8CE] text-[#102A43] dark:text-[#D4AF37] border border-[#D4AF37]/50 dark:border-[#D4AF37]/40 font-bold text-xs transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  <ShieldCheck className="w-4 h-4 text-[#D4AF37] shrink-0" />
                  <span className="hidden sm:inline">{t('মো: খাইরুল আলম (Admin)', 'Admin')}</span>
                  <span className="sm:hidden">Admin</span>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                </button>

                {adminDropdownOpen && (
                  <div
                    className="absolute right-0 mt-2 w-52 bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-700 py-2 z-50 animate-in fade-in"
                    onMouseLeave={() => setAdminDropdownOpen(false)}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveScreen('admin');
                        setAdminDropdownOpen(false);
                      }}
                      className="w-full text-left px-4 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 text-[#102A43] dark:text-[#D4AF37]"
                    >
                      <ShieldAlert className="w-4 h-4 text-[#D4AF37]" />
                      <span>{t('অ্যাডমিন প্যানেল', 'Admin Panel')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveScreen('dashboard');
                        setAdminDropdownOpen(false);
                      }}
                      className="w-full text-left px-4 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 text-slate-700 dark:text-slate-200"
                    >
                      <LayoutDashboard className="w-4 h-4" />
                      <span>{t('ড্যাশবোর্ড', 'Dashboard')}</span>
                    </button>
                    <div className="border-t border-slate-100 dark:border-slate-800 mt-1 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          logoutUser();
                          setAdminDropdownOpen(false);
                        }}
                        className="w-full text-left px-4 py-2 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-2 text-rose-600 dark:text-rose-400"
                      >
                        <LogOut className="w-4 h-4" />
                        <span>{t('লগআউট করুন', 'Log Out')}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveScreen('profile')}
                  className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#D9E2EC] dark:border-[#D4AF37]/25 bg-white dark:bg-[#1B354F] text-xs font-bold text-[#334E68] dark:text-[#DCE6F1] whitespace-nowrap cursor-pointer hover:border-[#D4AF37] hover:bg-[#E8EEF6] dark:hover:bg-[#243B53] transition-all duration-200"
                >
                  <User className="w-3.5 h-3.5 text-[#102A43] dark:text-[#D4AF37]" />
                  <span>{firstName}</span>
                </button>
                <button
                  type="button"
                  onClick={() => logoutUser()}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-600 dark:hover:text-rose-400 text-slate-700 dark:text-slate-200 text-xs font-bold transition flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                  title={t('লগআউট', 'Log Out')}
                  aria-label={t('লগআউট', 'Log Out')}
                >
                  <LogOut className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">{t('লগআউট', 'Log Out')}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Notice Detail Modal (opened from Notification Bell Panel) */}
      {selectedBellNotice && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs"
          onClick={() => setSelectedBellNotice(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-3xl max-w-xl w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="space-y-1">
                <span className="text-xs text-slate-400">
                  {new Date(
                    selectedBellNotice.publishedAt ||
                      selectedBellNotice.scheduledAt ||
                      selectedBellNotice.createdAt
                  ).toLocaleString()}
                </span>
                <h3 className="text-lg font-black text-[#102A43] dark:text-white">
                  {language === 'bn'
                    ? selectedBellNotice.titleBn
                    : selectedBellNotice.titleEn || selectedBellNotice.titleBn}
                </h3>
              </div>

              <button
                type="button"
                onClick={() => setSelectedBellNotice(null)}
                className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                aria-label={t('বন্ধ করুন', 'Close')}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">
              {language === 'bn'
                ? selectedBellNotice.messageBn
                : selectedBellNotice.messageEn || selectedBellNotice.messageBn}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
              <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{t('পঠিত', 'Read')}</span>
              </span>
              <button
                type="button"
                onClick={() => setSelectedBellNotice(null)}
                className="px-5 py-2 rounded-xl bg-[#102A43] text-[#D4AF37] font-bold text-xs cursor-pointer"
              >
                {t('বন্ধ করুন', 'Close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
};





