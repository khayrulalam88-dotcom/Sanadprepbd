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
  Heart
} from 'lucide-react';

export const Navbar: React.FC = () => {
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
    hasCapability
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
    setActiveScreen('dashboard');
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

  return (
    <header className="sticky top-0 z-40 bg-white border-b border-slate-200 shadow-xs">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2 py-2.5 md:py-0 md:min-h-[4.5rem] md:flex-nowrap">
          {/* 1. Brand Logo */}
          <div
            className="order-1 cursor-pointer shrink-0"
            onClick={() => setActiveScreen('landing')}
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

          {/* 2. Primary Navigation (Row 2 cleanly wrapped on mobile, inline on md+) */}
          <nav
            aria-label={t('প্রধান মেনু', 'Primary Navigation')}
            className="order-3 w-full pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2 md:order-2 md:w-auto md:pt-0 md:border-t-0 md:gap-2.5 lg:gap-4"
          >
            <button
              type="button"
              onClick={() => setActiveScreen('landing')}
              className={`px-3 sm:px-3.5 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                activeScreen === 'landing'
                  ? 'bg-[#102A43] text-white shadow-xs'
                  : 'text-slate-700 hover:text-[#102A43] hover:bg-slate-100'
              }`}
            >
              <Home className="w-4 h-4 shrink-0" />
              <span>{t('হোম', 'Home')}</span>
            </button>

            {/* Admin-only Navigation */}
            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => setActiveScreen('dashboard')}
                  className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                    activeScreen === 'dashboard'
                      ? 'bg-[#102A43] text-[#D4AF37] shadow-xs'
                      : 'text-slate-700 hover:text-[#102A43] hover:bg-slate-100'
                  }`}
                >
                  <LayoutDashboard className="w-4 h-4 shrink-0" />
                  <span>{t('ড্যাশবোর্ড', 'Dashboard')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveScreen('question_bank')}
                  className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                    activeScreen === 'question_bank'
                      ? 'bg-[#102A43] text-[#D4AF37] shadow-xs'
                      : 'text-slate-700 hover:text-[#102A43] hover:bg-slate-100'
                  }`}
                >
                  <BookOpen className="w-4 h-4 shrink-0" />
                  <span>{t('প্রশ্ন সম্ভার', 'Question Bank')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveScreen('admin')}
                  className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                    activeScreen === 'admin'
                      ? 'bg-[#102A43] text-[#D4AF37] border border-[#D4AF37] shadow-xs'
                      : 'text-[#102A43] bg-amber-50 border border-amber-300 hover:bg-amber-100'
                  }`}
                >
                  <ShieldAlert className="w-4 h-4 text-[#D4AF37] shrink-0" />
                  <span>{t('অ্যাডমিন প্যানেল', 'Admin Panel')}</span>
                </button>
              </>
            )}

            {/* Logged in student navigation */}
            {isStudentLoggedIn && (
              <>
                <button
                  type="button"
                  onClick={() => setActiveScreen('dashboard')}
                  className={`px-3 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                    activeScreen === 'dashboard'
                      ? 'bg-[#102A43] text-white shadow-xs'
                      : 'text-slate-700 hover:text-[#102A43] hover:bg-slate-100'
                  }`}
                >
                  <LayoutDashboard className="w-4 h-4 shrink-0" />
                  <span>{t('ড্যাশবোর্ড', 'Dashboard')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveScreen('favourites')}
                  className={`px-3 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                    activeScreen === 'favourites'
                      ? 'bg-[#102A43] text-[#D4AF37] shadow-xs'
                      : 'text-slate-700 hover:text-[#102A43] hover:bg-slate-100'
                  }`}
                >
                  <Heart
                    className={`w-4 h-4 shrink-0 ${
                      activeScreen === 'favourites' ? 'text-[#D4AF37] fill-current' : 'text-rose-500'
                    }`}
                  />
                  <span>{t('প্রিয় প্রশ্ন', 'Favourites')}</span>
                  {hasCapability('favourites') && favourites.length > 0 && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                        activeScreen === 'favourites'
                          ? 'bg-[#D4AF37] text-[#102A43]'
                          : 'bg-rose-100 text-rose-700'
                      }`}
                    >
                      {favourites.length}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setActiveScreen('dashboard')}
                  className="sm:hidden ml-auto flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 max-w-[140px]"
                >
                  <User className="w-3.5 h-3.5 text-[#102A43] shrink-0" />
                  <span className="truncate">{firstName}</span>
                </button>
              </>
            )}
          </nav>

          {/* 3. Right Utilities: Notification Bell, PWA Install, Language & Auth */}
          <div className="order-2 ml-auto md:order-3 md:ml-0 flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {/* Notification Bell Button (for signed-in users) */}
            {isLoggedIn && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setNotificationPanelOpen(prev => !prev)}
                  className={`relative p-2 rounded-xl border transition flex items-center justify-center cursor-pointer ${
                    notificationPanelOpen
                      ? 'bg-[#102A43] text-[#D4AF37] border-[#102A43] shadow-xs'
                      : 'bg-slate-50 hover:bg-slate-100 text-[#102A43] border-slate-200'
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
                      className="fixed inset-x-3 top-16 z-50 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96 bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
                    >
                      <div className="px-4 py-3 bg-[#102A43] text-white flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Bell className="w-4 h-4 text-[#D4AF37] shrink-0" />
                          <span className="font-bold text-xs sm:text-sm truncate">
                            {t('নোটিশ ও ঘোষণা', 'Notifications')}
                          </span>
                          {unreadNoticeCount > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold shrink-0">
                              {unreadNoticeCount} {t('অপঠিত', 'Unread')}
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

                      <div className="max-h-[60vh] overflow-y-auto divide-y divide-slate-100">
                        {sortedNotices.length === 0 ? (
                          <div className="p-6 text-center text-xs text-slate-500">
                            <Bell className="w-6 h-6 mx-auto mb-1.5 text-slate-300" />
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
                                    ? 'bg-amber-50/50 hover:bg-amber-50'
                                    : 'bg-white hover:bg-slate-50'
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
                                      <Pin className="w-3 h-3 text-[#102A43] shrink-0" />
                                    )}
                                    <span className="text-[10px] text-slate-400 flex items-center gap-1">
                                      <Calendar className="w-3 h-3" />
                                      {new Date(dateStr).toLocaleDateString()}
                                    </span>
                                  </div>

                                  {notice.isRead ? (
                                    <span className="text-[10px] font-semibold text-emerald-700 flex items-center gap-1 shrink-0">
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
                                      className="px-2 py-0.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-[10px] font-bold transition cursor-pointer shrink-0"
                                    >
                                      {t('পঠিত চিহ্নিত করুন', 'Mark as Read')}
                                    </button>
                                  )}
                                </div>

                                <p className="text-xs font-bold text-[#102A43] line-clamp-1">
                                  {title}
                                </p>
                                <p className="text-[11px] text-slate-600 line-clamp-2">{msg}</p>
                              </div>
                            );
                          })
                        )}
                      </div>

                      <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
                        <button
                          type="button"
                          onClick={handleViewAllNoticesOnDashboard}
                          className="text-xs font-bold text-[#102A43] hover:underline cursor-pointer"
                        >
                          {t('ড্যাশবোর্ডে সব নোটিশ দেখুন', 'View All Notices')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setNotificationPanelOpen(false)}
                          className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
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
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-800 hover:bg-slate-50 transition cursor-pointer whitespace-nowrap shrink-0"
              title={t('ভাষা পরিবর্তন করুন', 'Toggle Language')}
            >
              <Languages className="w-3.5 h-3.5 text-[#102A43] shrink-0" />
              <span>{language === 'bn' ? 'বাংলা' : 'English'}</span>
            </button>

            {/* Auth Actions */}
            {!isLoggedIn ? (
              <button
                type="button"
                onClick={() => setShowLoginModal(true)}
                className="flex items-center gap-1.5 px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-bold bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] transition cursor-pointer shadow-xs whitespace-nowrap shrink-0"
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
                  className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-[#102A43] border border-amber-300 font-bold text-xs transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  <ShieldCheck className="w-4 h-4 text-[#D4AF37] shrink-0" />
                  <span className="hidden sm:inline">{t('মো: খাইরুল আলম (Admin)', 'Admin')}</span>
                  <span className="sm:hidden">Admin</span>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                </button>

                {adminDropdownOpen && (
                  <div
                    className="absolute right-0 mt-2 w-52 bg-white rounded-2xl shadow-xl border border-slate-200 py-2 z-50 animate-in fade-in"
                    onMouseLeave={() => setAdminDropdownOpen(false)}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveScreen('admin');
                        setAdminDropdownOpen(false);
                      }}
                      className="w-full text-left px-4 py-2 text-xs font-semibold hover:bg-slate-50 flex items-center gap-2 text-[#102A43]"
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
                      className="w-full text-left px-4 py-2 text-xs font-semibold hover:bg-slate-50 flex items-center gap-2 text-slate-700"
                    >
                      <LayoutDashboard className="w-4 h-4" />
                      <span>{t('ড্যাশবোর্ড', 'Dashboard')}</span>
                    </button>
                    <div className="border-t border-slate-100 mt-1 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          logoutUser();
                          setAdminDropdownOpen(false);
                        }}
                        className="w-full text-left px-4 py-2 text-xs font-semibold hover:bg-rose-50 flex items-center gap-2 text-rose-600"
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
                  onClick={() => setActiveScreen('dashboard')}
                  className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 whitespace-nowrap cursor-pointer"
                >
                  <User className="w-3.5 h-3.5 text-[#102A43]" />
                  <span>{firstName}</span>
                </button>
                <button
                  type="button"
                  onClick={() => logoutUser()}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-rose-50 hover:text-rose-600 text-slate-700 text-xs font-bold transition flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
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
            className="bg-white rounded-3xl max-w-xl w-full p-6 shadow-2xl border border-slate-200 space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="space-y-1">
                <span className="text-xs text-slate-400">
                  {new Date(
                    selectedBellNotice.publishedAt ||
                      selectedBellNotice.scheduledAt ||
                      selectedBellNotice.createdAt
                  ).toLocaleString()}
                </span>
                <h3 className="text-lg font-black text-[#102A43]">
                  {language === 'bn'
                    ? selectedBellNotice.titleBn
                    : selectedBellNotice.titleEn || selectedBellNotice.titleBn}
                </h3>
              </div>

              <button
                type="button"
                onClick={() => setSelectedBellNotice(null)}
                className="p-1.5 rounded-full hover:bg-slate-100 text-slate-500 cursor-pointer"
                aria-label={t('বন্ধ করুন', 'Close')}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="text-xs sm:text-sm text-slate-700 leading-relaxed whitespace-pre-line">
              {language === 'bn'
                ? selectedBellNotice.messageBn
                : selectedBellNotice.messageEn || selectedBellNotice.messageBn}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              <span className="text-xs font-semibold text-emerald-700 flex items-center gap-1">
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
