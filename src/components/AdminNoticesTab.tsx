import React, { useCallback, useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  apiAdminDeleteNotice,
  apiAdminGetNotices,
  apiAdminPublishNotice,
  apiAdminSaveNotice,
  apiAdminUnpublishNotice,
  type AdminNoticeInput,
  type AdminNoticesStats
} from '../lib/api';
import type {
  AdminNotice,
  NoticeAudienceType,
  NoticeCategory,
  NoticeStatus
} from '../types';
import {
  CheckCircle2,
  Edit,
  Eye,
  Loader2,
  Megaphone,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  XCircle
} from 'lucide-react';

function toDatetimeLocalValue(iso?: string): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const AdminNoticesTab: React.FC = () => {
  const { language, t, adminPackages, packages } = useApp();
  const packageList = adminPackages.length > 0 ? adminPackages : packages;

  const [notices, setNotices] = useState<AdminNotice[]>([]);
  const [stats, setStats] = useState<AdminNoticesStats | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  // Create / Edit Form State
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [titleBn, setTitleBn] = useState<string>('');
  const [titleEn, setTitleEn] = useState<string>('');
  const [messageBn, setMessageBn] = useState<string>('');
  const [messageEn, setMessageEn] = useState<string>('');
  const [category, setCategory] = useState<NoticeCategory>('general_announcement');
  const [audienceType, setAudienceType] = useState<NoticeAudienceType>('all');
  const [audiencePackageId, setAudiencePackageId] = useState<string>('pkg_monthly');
  const [status, setStatus] = useState<NoticeStatus>('published');
  const [scheduledAt, setScheduledAt] = useState<string>('');
  const [isPinned, setIsPinned] = useState<boolean>(false);
  const [sendPush, setSendPush] = useState<boolean>(false);

  const loadNotices = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    const res = await apiAdminGetNotices();
    if (res.ok && res.data) {
      setNotices(res.data.notices || []);
      setStats(res.data.stats || null);
    } else {
      setErrorMsg(res.message || t('নোটিশ তালিকা লোড করা যায়নি।', 'Failed to load admin notices.'));
    }
    setLoading(false);
  }, [t]);

  useEffect(() => {
    void loadNotices();
  }, [loadNotices]);

  const resetForm = () => {
    setEditingId(undefined);
    setTitleBn('');
    setTitleEn('');
    setMessageBn('');
    setMessageEn('');
    setCategory('general_announcement');
    setAudienceType('all');
    setAudiencePackageId(packageList[0]?.id || 'pkg_monthly');
    setStatus('published');
    setScheduledAt('');
    setIsPinned(false);
    setSendPush(false);
  };

  const handleEditNotice = (notice: AdminNotice) => {
    setEditingId(notice.id);
    setTitleBn(notice.titleBn);
    setTitleEn(notice.titleEn);
    setMessageBn(notice.messageBn);
    setMessageEn(notice.messageEn);
    setCategory(notice.category);
    setAudienceType(notice.audienceType);
    setAudiencePackageId(notice.audiencePackageId || packageList[0]?.id || 'pkg_monthly');
    setStatus(notice.status);
    setScheduledAt(toDatetimeLocalValue(notice.scheduledAt));
    setIsPinned(notice.isPinned);
    setSendPush(notice.sendPush);
    setErrorMsg('');
    setSuccessMsg('');
  };

  const handleSubmitNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');
    setSaving(true);
    try {
      const payload: AdminNoticeInput = {
        ...(editingId ? { id: editingId } : {}),
        titleBn: titleBn.trim(),
        titleEn: titleEn.trim(),
        messageBn: messageBn.trim(),
        messageEn: messageEn.trim(),
        category,
        audienceType,
        ...(audienceType === 'package' ? { audiencePackageId } : {}),
        status,
        ...(scheduledAt ? { scheduledAt: new Date(scheduledAt).toISOString() } : {}),
        isPinned,
        sendPush
      };
      const res = await apiAdminSaveNotice(payload);
      if (!res.ok) {
        setErrorMsg(res.message || t('নোটিশ সংরক্ষণ ব্যর্থ হয়েছে।', 'Failed to save notice.'));
        return;
      }
      resetForm();
      setSuccessMsg(
        editingId
          ? t('নোটিশ সফলভাবে আপডেট করা হয়েছে।', 'Notice updated successfully.')
          : t('নতুন নোটিশ সফলভাবে সংরক্ষিত হয়েছে।', 'Notice created successfully.')
      );
      await loadNotices();
    } finally {
      setSaving(false);
    }
  };

  const handlePublishToggle = async (notice: AdminNotice) => {
    setBusyId(notice.id);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res =
        notice.status === 'published'
          ? await apiAdminUnpublishNotice(notice.id)
          : await apiAdminPublishNotice(notice.id);
      if (!res.ok) {
        setErrorMsg(res.message || t('স্ট্যাটাস পরিবর্তন ব্যর্থ হয়েছে।', 'Failed to change notice status.'));
        return;
      }
      setSuccessMsg(
        notice.status === 'published'
          ? t('নোটিশ আনপাবলিশ করা হয়েছে।', 'Notice unpublished.')
          : t('নোটিশ প্রকাশিত হয়েছে।', 'Notice published.')
      );
      await loadNotices();
    } finally {
      setBusyId(null);
    }
  };

  const handlePinToggle = async (notice: AdminNotice) => {
    setBusyId(notice.id);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await apiAdminSaveNotice({
        id: notice.id,
        titleBn: notice.titleBn,
        titleEn: notice.titleEn,
        messageBn: notice.messageBn,
        messageEn: notice.messageEn,
        category: notice.category,
        audienceType: notice.audienceType,
        audiencePackageId: notice.audiencePackageId,
        status: notice.status,
        scheduledAt: notice.scheduledAt,
        isPinned: !notice.isPinned,
        sendPush: notice.sendPush
      });
      if (!res.ok) {
        setErrorMsg(res.message || t('পিন স্ট্যাটাস পরিবর্তন ব্যর্থ হয়েছে।', 'Failed to toggle pin status.'));
        return;
      }
      await loadNotices();
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (notice: AdminNotice) => {
    setBusyId(notice.id);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await apiAdminDeleteNotice(notice.id);
      if (!res.ok) {
        setErrorMsg(res.message || t('নোটিশ মুছে ফেলা যায়নি।', 'Failed to delete notice.'));
        return;
      }
      if (editingId === notice.id) resetForm();
      setSuccessMsg(t('নোটিশ স্থায়ীভাবে মুছে ফেলা হয়েছে।', 'Notice deleted permanently.'));
      await loadNotices();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header + Stats */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center shrink-0">
              <Megaphone className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-black text-[#102A43] dark:text-slate-100 text-base">
                {t('নোটিশ ও ঘোষণা ব্যবস্থাপনা (Notice Center)', 'Admin Notice & Announcement Management')}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t(
                  'বাংলা ও ইংরেজিতে নোটিশ প্রকাশ, সময়সূচি নির্ধারণ, পিন এবং নির্দিষ্ট দর্শক টার্গেট করুন।',
                  'Publish bilingual announcements, schedule future releases, pin alerts, and target specific student tiers.'
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadNotices()}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#102A43] dark:text-slate-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t('রিফ্রেশ', 'Refresh')}</span>
          </button>
        </div>

        {stats && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-center text-xs">
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
              <span className="text-slate-500 dark:text-slate-400 block">{t('মোট নোটিশ', 'Total')}</span>
              <strong className="text-lg font-black text-[#102A43] dark:text-slate-100 font-mono tabular-nums">{stats.total}</strong>
            </div>
            <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60">
              <span className="text-emerald-700 dark:text-emerald-300 block">{t('প্রকাশিত', 'Published')}</span>
              <strong className="text-lg font-black text-emerald-800 dark:text-emerald-200 font-mono tabular-nums">{stats.published}</strong>
            </div>
            <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60">
              <span className="text-amber-800 dark:text-amber-300 block">{t('শিডিউলড', 'Scheduled')}</span>
              <strong className="text-lg font-black text-amber-900 dark:text-amber-200 font-mono tabular-nums">{stats.scheduled}</strong>
            </div>
            <div className="p-3 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <span className="text-slate-600 dark:text-slate-300 block">{t('খসড়া / বন্ধ', 'Draft / Unpub')}</span>
              <strong className="text-lg font-black text-slate-800 dark:text-slate-100 font-mono tabular-nums">
                {stats.draft + stats.unpublished}
              </strong>
            </div>
            <div className="p-3 rounded-2xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/60">
              <span className="text-blue-700 dark:text-blue-300 block">{t('মোট পঠন', 'Total Reads')}</span>
              <strong className="text-lg font-black text-blue-900 dark:text-blue-200 font-mono tabular-nums">{stats.totalReads}</strong>
            </div>
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 text-xs font-semibold flex items-center justify-between">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg('')} className="cursor-pointer font-bold">✕</button>
        </div>
      )}

      {successMsg && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200 text-xs font-semibold flex items-center justify-between">
          <span>{successMsg}</span>
          <button type="button" onClick={() => setSuccessMsg('')} className="cursor-pointer font-bold">✕</button>
        </div>
      )}

      {/* Create / Edit Form */}
      <form
        onSubmit={handleSubmitNotice}
        className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs space-y-4 text-xs"
      >
        <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
          <h4 className="font-black text-[#102A43] dark:text-slate-100 text-sm flex items-center gap-2">
            <Plus className="w-4 h-4 text-[#D4AF37]" />
            <span>
              {editingId
                ? t('নোটিশ সম্পাদনা করুন', 'Edit Existing Notice')
                : t('নতুন নোটিশ তৈরি করুন', 'Create New Notice / Announcement')}
            </span>
          </h4>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-bold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
            >
              {t('নতুন তৈরি মোডে ফিরুন', 'Cancel Edit')}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
              {t('শিরোনাম (বাংলা)', 'Title (Bangla)')} <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              value={titleBn}
              onChange={e => setTitleBn(e.target.value)}
              placeholder="পরীক্ষার জরুরি নোটিশ"
              className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs"
            />
          </div>

          <div>
            <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
              {t('শিরোনাম (ইংরেজি)', 'Title (English)')} <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              value={titleEn}
              onChange={e => setTitleEn(e.target.value)}
              placeholder="Important Exam Announcement"
              className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
              {t('বিস্তারিত বার্তা (বাংলা)', 'Message (Bangla)')} <span className="text-rose-500">*</span>
            </label>
            <textarea
              required
              rows={3}
              value={messageBn}
              onChange={e => setMessageBn(e.target.value)}
              className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs"
            />
          </div>

          <div>
            <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
              {t('বিস্তারিত বার্তা (ইংরেজি)', 'Message (English)')} <span className="text-rose-500">*</span>
            </label>
            <textarea
              required
              rows={3}
              value={messageEn}
              onChange={e => setMessageEn(e.target.value)}
              className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">{t('ক্যাটাগরি', 'Category')}</label>
            <select
              value={category}
              onChange={e => setCategory(e.target.value as NoticeCategory)}
              className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs font-semibold"
            >
              <option value="exam_announcement">Exam Announcement</option>
              <option value="important_notice">Important Notice</option>
              <option value="general_announcement">General Announcement</option>
              <option value="payment_notice">Payment Notice</option>
              <option value="special_announcement">Special Announcement</option>
            </select>
          </div>

          <div>
            <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">{t('টার্গেট দর্শক', 'Audience')}</label>
            <select
              value={audienceType}
              onChange={e => setAudienceType(e.target.value as NoticeAudienceType)}
              className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs font-semibold"
            >
              <option value="all">{t('সকল শিক্ষার্থী (All)', 'All Students')}</option>
              <option value="pro">{t('শুধুমাত্র প্রো (Pro)', 'Pro Subscribers Only')}</option>
              <option value="free">{t('শুধুমাত্র ফ্রি (Free)', 'Free Tier Users Only')}</option>
              <option value="package">{t('নির্দিষ্ট প্যাকেজ', 'Specific Package')}</option>
            </select>
          </div>

          {audienceType === 'package' && (
            <div>
              <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">{t('প্যাকেজ নির্বাচন', 'Target Package')}</label>
              <select
                value={audiencePackageId}
                onChange={e => setAudiencePackageId(e.target.value)}
                className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs font-semibold"
              >
                {packageList.map(p => (
                  <option key={p.id} value={p.id}>
                    {language === 'bn' ? p.nameBn : p.nameEn}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">{t('প্রকাশের অবস্থা', 'Status')}</label>
            <select
              value={status}
              onChange={e => setStatus(e.target.value as NoticeStatus)}
              className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs font-semibold"
            >
              <option value="published">{t('এখনই প্রকাশ (Published)', 'Published Now')}</option>
              <option value="scheduled">{t('সময়সূচি অনুযায়ী (Scheduled)', 'Scheduled')}</option>
              <option value="draft">{t('খসড়া (Draft)', 'Draft')}</option>
              <option value="unpublished">{t('অপ্রকাশিত (Unpublished)', 'Unpublished')}</option>
            </select>
          </div>

          <div>
            <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
              {t('প্রকাশের নির্ধারিত সময় (ঐচ্ছিক)', 'Scheduled At (Optional)')}
            </label>
            <input
              type="datetime-local"
              value={scheduledAt}
              onChange={e => setScheduledAt(e.target.value)}
              className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono text-xs tabular-nums"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={isPinned}
                onChange={e => setIsPinned(e.target.checked)}
                className="w-4 h-4 accent-[#102A43] dark:accent-[#D4AF37]"
              />
              <span>{t('উপরে পিন করে রাখুন (Pinned)', 'Pin to Top')}</span>
            </label>

            <label className="flex items-center gap-2 font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={sendPush}
                onChange={e => setSendPush(e.target.checked)}
                className="w-4 h-4 accent-[#102A43] dark:accent-[#D4AF37]"
              />
              <span>{t('সক্রিয় ডিভাইসে পুশ পাঠান (FCM)', 'Send Optional Push Alert')}</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="min-h-[40px] px-5 py-2.5 rounded-xl bg-[#102A43] hover:bg-[#243B53] disabled:opacity-50 text-[#D4AF37] border border-[#D4AF37] font-bold text-xs flex items-center gap-1.5 cursor-pointer transition"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span>{editingId ? t('আপডেট সংরক্ষণ', 'Save Updates') : t('নোটিশ সংরক্ষণ করুন', 'Save Notice')}</span>
          </button>
        </div>
      </form>

      {/* Notices List */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xs divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
            <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-[#102A43] dark:text-[#D4AF37]" />
            {t('নোটিশ লোড হচ্ছে...', 'Loading notices...')}
          </div>
        ) : notices.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-400 dark:text-slate-500">
            {t('এখনো কোনো নোটিশ তৈরি করা হয়নি।', 'No notices created yet.')}
          </div>
        ) : (
          notices.map(notice => (
            <div
              key={notice.id}
              className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                      notice.status === 'published'
                        ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60'
                        : notice.status === 'scheduled'
                          ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700/60'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {notice.status}
                  </span>
                  {notice.isPinned && (
                    <span className="px-2 py-0.5 rounded-full bg-[#102A43] text-[#D4AF37] border border-[#D4AF37]/40 text-[10px] font-bold flex items-center gap-1">
                      <Pin className="w-2.5 h-2.5" />
                      PINNED
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[10px] font-bold">
                    {notice.category}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-300 text-[10px] font-bold">
                    Audience: {notice.audienceType}
                    {notice.audienceType === 'package' && notice.audiencePackageId
                      ? ` (${notice.audiencePackageId})`
                      : ''}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 font-mono tabular-nums">
                    <Eye className="w-3 h-3" />
                    {notice.readCount ?? 0} reads
                  </span>
                </div>

                <h4 className="font-bold text-[#102A43] dark:text-slate-100 text-sm">
                  {language === 'bn' ? notice.titleBn : notice.titleEn}
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                  {language === 'bn' ? notice.messageBn : notice.messageEn}
                </p>
                {notice.scheduledAt && (
                  <p className="text-[11px] text-amber-800 dark:text-amber-300 font-mono tabular-nums">
                    Scheduled: {new Date(notice.scheduledAt).toLocaleString()}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busyId === notice.id}
                  onClick={() => void handlePinToggle(notice)}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1 cursor-pointer transition"
                >
                  {notice.isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                  <span>{notice.isPinned ? t('আনপিন', 'Unpin') : t('পিন', 'Pin')}</span>
                </button>

                <button
                  type="button"
                  disabled={busyId === notice.id}
                  onClick={() => void handlePublishToggle(notice)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer transition ${
                    notice.status === 'published'
                      ? 'bg-amber-100 dark:bg-amber-900/40 hover:bg-amber-200 dark:hover:bg-amber-900/60 text-amber-900 dark:text-amber-200'
                      : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  }`}
                >
                  {notice.status === 'published' ? (
                    <>
                      <XCircle className="w-3.5 h-3.5" />
                      <span>{t('আনপাবলিশ', 'Unpublish')}</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{t('প্রকাশ করুন', 'Publish')}</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => handleEditNotice(notice)}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37]/40 text-xs font-bold flex items-center gap-1 cursor-pointer transition"
                >
                  <Edit className="w-3.5 h-3.5" />
                  <span>{t('এডিট', 'Edit')}</span>
                </button>

                <button
                  type="button"
                  disabled={busyId === notice.id}
                  onClick={() => void handleDelete(notice)}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-bold flex items-center gap-1 cursor-pointer transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t('মুছুন', 'Delete')}</span>
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
