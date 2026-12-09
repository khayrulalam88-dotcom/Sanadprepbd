import React, { useMemo, useState } from 'react';
import { useApp, useBackDismissibleModal } from '../context/AppContext';
import { sortNoticesForDisplay } from '../lib/noticeHelpers';
import type { AdminNotice, NoticeCategory } from '../types';
import {
  Bell,
  BellRing,
  CheckCircle2,
  Pin,
  RefreshCw,
  X,
  Calendar,
  Megaphone
} from 'lucide-react';

const CATEGORY_META: Record<
  NoticeCategory,
  { bn: string; en: string; badgeClass: string }
> = {
  exam_announcement: {
    bn: 'পরীক্ষা ঘোষণা',
    en: 'Exam Announcement',
    badgeClass: 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-200 border-indigo-200 dark:border-indigo-800/60'
  },
  important_notice: {
    bn: 'জরুরি নোটিশ',
    en: 'Important Notice',
    badgeClass: 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200 border-rose-200 dark:border-rose-800/60'
  },
  general_announcement: {
    bn: 'সাধারণ ঘোষণা',
    en: 'General Announcement',
    badgeClass: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
  },
  payment_notice: {
    bn: 'পেমেন্ট নোটিশ',
    en: 'Payment Notice',
    badgeClass: 'bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-700/60'
  },
  special_announcement: {
    bn: 'বিশেষ ঘোষণা',
    en: 'Special Announcement',
    badgeClass: 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800/60'
  }
};

export const StudentNoticesSection: React.FC = () => {
  const {
    language,
    t,
    notices,
    unreadNoticeCount,
    refreshNotices,
    markNoticeRead
  } = useApp();

  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [selectedNotice, setSelectedNotice] = useState<AdminNotice | null>(null);
  useBackDismissibleModal('dashboard_notice_detail', Boolean(selectedNotice), () => setSelectedNotice(null));
  const [alertMessage, setAlertMessage] = useState<string>('');

  const filteredNotices = useMemo(() => {
    const list = filter === 'unread' ? notices.filter(n => !n.isRead) : notices;
    return sortNoticesForDisplay(list);
  }, [notices, filter]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await refreshNotices();
    setRefreshing(false);
  };

  const handleOpenNotice = async (notice: AdminNotice) => {
    setSelectedNotice(notice);
    if (!notice.isRead) {
      await markNoticeRead(notice.id);
    }
  };

  const handleEnableBrowserAlerts = async () => {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') {
      setAlertMessage(
        t('এই ব্রাউজারে নোটিফিকেশন সমর্থিত নয়।', 'Browser notifications are not supported on this device.')
      );
      return;
    }
    try {
      const permission = await Notification.requestPermission();
      if (permission === 'granted') {
        setAlertMessage(
          t(
            'ব্রাউজার নোটিফিকেশন অনুমতি সক্রিয় করা হয়েছে। নতুন ঘোষণা ড্যাশবোর্ডে সরাসরি প্রদর্শিত হবে।',
            'Browser alert permission enabled. New announcements will appear in your dashboard feed.'
          )
        );
      } else {
        setAlertMessage(
          t(
            'ব্রাউজার নোটিফিকেশন অনুমতি দেওয়া হয়নি। আপনি ড্যাশবোর্ডে সকল নোটিশ দেখতে পারবেন।',
            'Browser notification permission was not granted. All notices remain visible here.'
          )
        );
      }
    } catch {
      setAlertMessage(
        t('নোটিফিকেশন সেটআপ সম্পন্ন করা যায়নি।', 'Unable to request notification permission.')
      );
    }
  };

  return (
    <section id="student-notices-section" className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-4 sm:p-6 shadow-xs space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center shrink-0 relative">
            <Megaphone className="w-5 h-5" />
            {unreadNoticeCount > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-600 text-white text-[10px] font-black flex items-center justify-center tabular-nums">
                {unreadNoticeCount > 9 ? '9+' : unreadNoticeCount}
              </span>
            )}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base sm:text-lg font-black text-[#102A43] dark:text-white">
                {t('নোটিশ ও গুরুত্বপূর্ণ ঘোষণা', 'Notices & Official Announcements')}
              </h2>
              {unreadNoticeCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200 border border-rose-200 dark:border-rose-800/60 text-[10px] font-bold tabular-nums">
                  {unreadNoticeCount} {t('অপঠিত', 'Unread')}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('পরীক্ষার সময়সূচি, পেমেন্ট ও কোর্স সংক্রান্ত সর্বশেষ আপডেট', 'Exam schedules, payment updates, and course announcements')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs font-bold">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer tabular-nums ${
                filter === 'all' ? 'bg-white dark:bg-slate-900 text-[#102A43] dark:text-[#D4AF37] shadow-xs' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {t('সকল', 'All')} ({notices.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('unread')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer tabular-nums ${
                filter === 'unread' ? 'bg-white dark:bg-slate-900 text-[#102A43] dark:text-[#D4AF37] shadow-xs' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {t('অপঠিত', 'Unread')} ({unreadNoticeCount})
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleEnableBrowserAlerts()}
            className="px-3 py-2 min-h-[38px] rounded-xl bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700/60 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <BellRing className="w-3.5 h-3.5 shrink-0" />
            <span>{t('অ্যালার্ট চালু', 'Enable Alerts')}</span>
          </button>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
            className="p-2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
            title={t('রিফ্রেশ করুন', 'Refresh notices')}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {alertMessage && (
        <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/60 text-blue-900 dark:text-blue-200 text-xs flex items-center justify-between gap-2">
          <span>{alertMessage}</span>
          <button
            type="button"
            onClick={() => setAlertMessage('')}
            className="text-blue-700 dark:text-blue-300 hover:text-blue-950 dark:hover:text-white font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {filteredNotices.length === 0 ? (
        <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-800">
          <Bell className="w-6 h-6 mx-auto mb-1.5 text-slate-300 dark:text-slate-600" />
          <p className="font-semibold text-slate-600 dark:text-slate-300">
            {filter === 'unread'
              ? t('কোনো অপঠিত নোটিশ নেই।', 'No unread notices right now.')
              : t('বর্তমানে কোনো নোটিশ প্রকাশিত নেই।', 'No official notices published yet.')}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredNotices.slice(0, 6).map(notice => {
            const cat = CATEGORY_META[notice.category] || CATEGORY_META.general_announcement;
            const title = language === 'bn' ? notice.titleBn : notice.titleEn || notice.titleBn;
            const msg = language === 'bn' ? notice.messageBn : notice.messageEn || notice.messageBn;
            const publishedDate = notice.publishedAt || notice.scheduledAt || notice.createdAt;

            return (
              <div
                key={notice.id}
                onClick={() => void handleOpenNotice(notice)}
                className={`p-4 rounded-2xl border transition cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  !notice.isRead
                    ? 'bg-amber-50/40 dark:bg-amber-950/20 border-[#D4AF37]/60 hover:bg-amber-50/70 dark:hover:bg-amber-950/35'
                    : 'bg-slate-50/50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {!notice.isRead && (
                      <span className="w-2 h-2 rounded-full bg-rose-600 shrink-0" title="Unread" />
                    )}
                    {notice.isPinned && (
                      <span className="px-2 py-0.5 rounded-full bg-[#102A43] text-[#D4AF37] text-[10px] font-bold flex items-center gap-1">
                        <Pin className="w-2.5 h-2.5" />
                        <span>{t('পিন করা', 'Pinned')}</span>
                      </span>
                    )}
                    <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${cat.badgeClass}`}>
                      {language === 'bn' ? cat.bn : cat.en}
                    </span>
                    <span className="text-[11px] text-slate-400 flex items-center gap-1 tabular-nums">
                      <Calendar className="w-3 h-3" />
                      {new Date(publishedDate).toLocaleDateString()}
                    </span>
                  </div>

                  <h3 className="font-bold text-[#102A43] dark:text-slate-100 text-sm">{title}</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">{msg}</p>
                </div>

                <div className="shrink-0 flex flex-wrap items-center gap-2">
                  {notice.isRead ? (
                    <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{t('পঠিত', 'Read')}</span>
                    </span>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          void markNoticeRead(notice.id);
                        }}
                        className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 text-[11px] font-bold transition cursor-pointer whitespace-nowrap"
                      >
                        {t('পঠিত চিহ্নিত করুন', 'Mark as Read')}
                      </button>
                      <span className="px-3 py-1.5 rounded-xl bg-[#102A43] text-[#D4AF37] text-xs font-bold whitespace-nowrap">
                        {t('বিস্তারিত পড়ুন', 'Read Notice')}
                      </span>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Notice Detail Modal */}
      {selectedNotice && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs"
          onClick={() => setSelectedNotice(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-3xl max-w-xl w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${
                      (CATEGORY_META[selectedNotice.category] || CATEGORY_META.general_announcement).badgeClass
                    }`}
                  >
                    {language === 'bn'
                      ? (CATEGORY_META[selectedNotice.category] || CATEGORY_META.general_announcement).bn
                      : (CATEGORY_META[selectedNotice.category] || CATEGORY_META.general_announcement).en}
                  </span>
                  <span className="text-xs text-slate-400 tabular-nums">
                    {new Date(
                      selectedNotice.publishedAt || selectedNotice.scheduledAt || selectedNotice.createdAt
                    ).toLocaleString()}
                  </span>
                </div>
                <h3 className="text-lg font-black text-[#102A43] dark:text-white">
                  {language === 'bn'
                    ? selectedNotice.titleBn
                    : selectedNotice.titleEn || selectedNotice.titleBn}
                </h3>
              </div>

              <button
                type="button"
                onClick={() => setSelectedNotice(null)}
                className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">
              {language === 'bn'
                ? selectedNotice.messageBn
                : selectedNotice.messageEn || selectedNotice.messageBn}
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setSelectedNotice(null)}
                className="px-5 py-2.5 min-h-[40px] rounded-xl bg-[#102A43] text-[#D4AF37] border border-[#D4AF37]/40 font-bold text-xs cursor-pointer"
              >
                {t('বন্ধ করুন', 'Close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
