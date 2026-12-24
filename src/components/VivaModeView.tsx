import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FolderTree,
  Heart,
  HelpCircle,
  Lock,
  PenTool,
  Search
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { CANONICAL_LAW_SUBJECT_SECTIONS, CONTENT_CATEGORIES } from '../data/contentSections';
import {
  apiAddVivaFavourite,
  apiFetchVivaFavourites,
  apiFetchVivaQuestions,
  apiRemoveVivaFavourite
} from '../lib/api';
import type { CanonicalSubjectId, ContentCategoryKey, VivaQuestion } from '../types';

/**
 * Strictly Read-Only Viva Preparation View.
 * No microphone access, no audio recording, and no student viva submission forms.
 */
export const VivaModeView: React.FC = () => {
  const {
    language,
    t,
    isLoggedIn,
    packageAccess,
    isSubjectUnlocked,
    hasCapability,
    openAuthModal,
    openSubscriptionModal,
    packages,
    setActiveScreen
  } = useApp();

  const [subjectId, setSubjectId] = useState<CanonicalSubjectId | 'all'>('all');
  const [contentCategory, setContentCategory] = useState<ContentCategoryKey | 'all'>('all');
  const [topicFilter, setTopicFilter] = useState<string>('all');
  const [groupByTopic, setGroupByTopic] = useState<boolean>(false);
  const [favouritesOnly, setFavouritesOnly] = useState<boolean>(false);
  const [search, setSearch] = useState<string>('');
  const [items, setItems] = useState<VivaQuestion[]>([]);
  const [availableTopics, setAvailableTopics] = useState<string[]>([]);
  const [favouriteIds, setFavouriteIds] = useState<Set<string>>(new Set());
  const [togglingFavId, setTogglingFavId] = useState<string | null>(null);
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState<boolean>(true);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);

  const canFavourite = isLoggedIn && hasCapability('favourites');
  const vivaRequestRef = useRef(0);

  const loadViva = useCallback(async () => {
    const requestId = ++vivaRequestRef.current;
    setLoading(true);
    setBannerMessage(null);
    setRevealedIds(new Set());
    const [qRes, favRes] = await Promise.all([
      apiFetchVivaQuestions({
        subjectId,
        contentCategory,
        topicId: topicFilter,
        search: search.trim() || undefined
      }),
      canFavourite ? apiFetchVivaFavourites(subjectId) : Promise.resolve(null)
    ]);

    if (requestId !== vivaRequestRef.current) return;
    if (qRes.ok && qRes.data) {
      setItems(qRes.data.items || []);
      setAvailableTopics(qRes.data.topics || []);
    } else {
      setItems([]);
      setAvailableTopics([]);
      setBannerMessage(qRes.message || t('ভাইভা প্রশ্ন লোড করা যায়নি।', 'Could not load Viva questions.'));
    }
    if (favRes && favRes.ok && favRes.data) {
      setFavouriteIds(new Set((favRes.data.favourites || []).map(f => f.vivaQuestionId)));
    } else {
      setFavouriteIds(new Set());
    }
    setLoading(false);
  }, [subjectId, contentCategory, topicFilter, search, canFavourite, t]);

  useEffect(() => {
    void loadViva();
    return () => { vivaRequestRef.current += 1; };
  }, [loadViva]);

  const toggleReveal = (id: string) => {
    setRevealedIds(prev => {
      if (prev.has(id)) {
        const next = new Set(prev);
        next.delete(id);
        return next;
      }
      return new Set([id]);
    });
  };

  const visibleItems = useMemo(() => {
    if (!favouritesOnly) return items;
    return items.filter(item => favouriteIds.has(item.id));
  }, [items, favouritesOnly, favouriteIds]);

  const revealAll = () => {
    if (visibleItems.length > 0 && visibleItems.every(i => revealedIds.has(i.id))) {
      setRevealedIds(new Set());
    } else {
      setRevealedIds(new Set(visibleItems.map(i => i.id)));
    }
  };

  const handleToggleFavourite = async (item: VivaQuestion) => {
    if (!isLoggedIn) {
      openAuthModal('signin');
      return;
    }
    if (!hasCapability('favourites')) {
      openSubscriptionModal(packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id);
      return;
    }
    if (!isSubjectUnlocked(item.subjectId)) {
      openSubscriptionModal(packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id);
      return;
    }

    setTogglingFavId(item.id);
    setBannerMessage(null);
    const isFav = favouriteIds.has(item.id);
    try {
      if (isFav) {
        const res = await apiRemoveVivaFavourite(item.id);
        if (res.ok) {
          setFavouriteIds(prev => {
            const next = new Set(prev);
            next.delete(item.id);
            return next;
          });
        } else {
          setBannerMessage(res.message || t('পছন্দ তালিকা আপডেট করা যায়নি।', 'Failed to update favourites.'));
        }
      } else {
        const res = await apiAddVivaFavourite(item.id);
        if (res.ok) {
          setFavouriteIds(prev => new Set([...prev, item.id]));
        } else if (res.code === 'SUBSCRIPTION_REQUIRED' || res.code === 'SUBJECT_LOCKED_IN_FREE_TOUR') {
          openSubscriptionModal(packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id);
        } else {
          setBannerMessage(res.message || t('পছন্দ তালিকায় যোগ করা যায়নি।', 'Failed to save favourite.'));
        }
      }
    } finally {
      setTogglingFavId(null);
    }
  };

  const subjectLookup = useMemo(
    () => new Map(CANONICAL_LAW_SUBJECT_SECTIONS.map(s => [s.id, s])),
    []
  );

  const groupedByTopic = useMemo(() => {
    if (!groupByTopic) return [];
    const map = new Map<string, VivaQuestion[]>();
    for (const item of visibleItems) {
      const key = (item.topicId || '').trim() || t('সাধারণ ও নির্ধারিত প্রশ্ন', 'General & Core Questions');
      const existing = map.get(key) || [];
      existing.push(item);
      map.set(key, existing);
    }
    return Array.from(map.entries());
  }, [groupByTopic, visibleItems, t]);

  const allVisibleRevealed =
    visibleItems.length > 0 && visibleItems.every(item => revealedIds.has(item.id));

  const renderVivaCard = (item: VivaQuestion, idx: number) => {
    const sec = subjectLookup.get(item.subjectId);
    const cat = CONTENT_CATEGORIES.find(c => c.id === item.contentCategory);
    const isRevealed = revealedIds.has(item.id);
    const isFav = favouriteIds.has(item.id);
    const isFavBusy = togglingFavId === item.id;

    return (
      <article
        key={item.id}
        className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-4"
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            <span className="font-bold text-[#102A43] dark:text-[#D4AF37]">
              #{idx + 1} · {sec?.code || item.subjectId} ·{' '}
              {cat ? (language === 'bn' ? cat.labelBn : cat.labelEn) : item.contentCategory}
              {item.topicId ? ` · ${item.topicId}` : ''}
            </span>
            <div className="flex items-center gap-2">
              {item.statutoryReference && <span>{item.statutoryReference}</span>}
              <button
                type="button"
                disabled={isFavBusy}
                onClick={() => void handleToggleFavourite(item)}
                aria-label={isFav ? t('পছন্দ তালিকা থেকে সরান', 'Remove from Viva Favourites') : t('পছন্দ তালিকায় যোগ করুন', 'Save to Viva Favourites')}
                className={`p-1.5 rounded-lg border transition cursor-pointer disabled:opacity-50 ${
                  isFav
                    ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400'
                    : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-400 hover:text-rose-500'
                }`}
              >
                <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
              </button>
            </div>
          </div>

          <h2>
            <button
              type="button"
              onClick={() => toggleReveal(item.id)}
              aria-expanded={isRevealed}
              className="w-full flex items-start justify-between gap-3 text-left text-base font-black text-[#102A43] dark:text-white leading-snug cursor-pointer hover:text-[#0D9488] dark:hover:text-[#D4AF37]"
            >
              <span>{language === 'bn' ? item.questionBn : item.questionEn || item.questionBn}</span>
              {isRevealed ? <ChevronUp className="w-5 h-5 shrink-0" /> : <ChevronDown className="w-5 h-5 shrink-0" />}
            </button>
          </h2>

          {isRevealed && (
            <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-800 dark:text-slate-100 leading-relaxed whitespace-pre-line">
                <strong className="block text-[11px] uppercase tracking-wider text-[#0D9488] dark:text-teal-400 mb-1">
                  {t('মডেল উত্তর (Read-Only):', 'Model Answer:')}
                </strong>
                {language === 'bn'
                  ? item.modelAnswerBn
                  : item.modelAnswerEn || item.modelAnswerBn}
              </div>

              {(item.examinerTipBn || item.examinerTipEn) && (
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  <strong className="text-[#102A43] dark:text-[#D4AF37]">
                    {t('বোর্ড টিপস:', 'Examiner Tip:')}{' '}
                  </strong>
                  {language === 'bn'
                    ? item.examinerTipBn || item.examinerTipEn
                    : item.examinerTipEn || item.examinerTipBn}
                </p>
              )}
            </div>
          )}
        </div>

        {isRevealed && item.relatedWrittenId && (
          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setActiveScreen('written_mode')}
              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#0D9488]" />
              <span>{t('লিখিত প্রশ্নে যান', 'Related Written')}</span>
            </button>
          </div>
        )}
      </article>
    );
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-16">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={() => setActiveScreen('subjects')}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 dark:text-slate-400 hover:text-[#102A43] dark:hover:text-[#D4AF37] mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('বিষয় ও প্রস্তুতি মডিউলে ফিরুন', 'Back to Subjects & Modes')}</span>
          </button>
          <p className="text-xs font-bold uppercase tracking-wider text-[#0D9488] dark:text-teal-400">
            {t('প্রস্তুতি মোড ৩ · ভাইভা (শুধুমাত্র পাঠযোগ্য প্রশ্ন-উত্তর)', 'Prep Mode 3 · Read-Only Viva Q&A Bank')}
          </p>
          <h1 className="text-2xl sm:text-3xl font-black text-[#102A43] dark:text-white tracking-tight mt-1">
            {t('মৌখিক পরীক্ষা (ভাইভা) প্রশ্ন ও উত্তর নির্দেশিকা', 'Bar Council Viva Board Q&A Guide')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            {t(
              '৭টি আইন বিষয় থেকে টপিকভিত্তিক ভাইভা বোর্ডের সম্ভাব্য প্রশ্ন, মডেল উত্তর, পরীক্ষকের টিপস পড়ুন এবং গুরুত্বপূর্ণ প্রশ্ন পছন্দ তালিকায় সংরক্ষণ করুন।',
              'Study topic-wise Viva board questions, crisp model answers, and examiner tips in read-only mode, and bookmark key questions to Favourites.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {visibleItems.length > 0 && (
            <button
              type="button"
              onClick={revealAll}
              className="min-h-[38px] px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-bold text-[#102A43] dark:text-slate-100 flex items-center gap-1.5 cursor-pointer"
            >
              {allVisibleRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>
                {allVisibleRevealed
                  ? t('সকল উত্তর লুকান', 'Hide All Answers')
                  : t('সকল উত্তর দেখুন', 'Show All Answers')}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveScreen('written_mode')}
            className="min-h-[38px] px-3.5 py-2 rounded-xl bg-[#102A43] text-[#D4AF37] border border-[#D4AF37]/60 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <PenTool className="w-3.5 h-3.5" />
            <span>{t('লিখিত অনুশীলন মোড', 'Written Mode')}</span>
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSubjectId('all');
              setTopicFilter('all');
            }}
            className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              subjectId === 'all'
                ? 'bg-[#102A43] text-[#D4AF37]'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {packageAccess.accessLevel === 'free'
              ? t('ফ্রি বিষয় (CPC ও SRA)', 'Free Subjects (CPC & SRA)')
              : t('সকল ৭টি আইন', 'All 7 Subjects')}
          </button>
          {CANONICAL_LAW_SUBJECT_SECTIONS.map(sec => {
            const lockedInTour = Boolean(packageAccess.accessLevel === 'free' && !isSubjectUnlocked(sec.id));
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => {
                  if (lockedInTour) {
                    openSubscriptionModal(packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id);
                    return;
                  }
                  setSubjectId(sec.id as CanonicalSubjectId);
                  setTopicFilter('all');
                }}
                className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5 ${
                  subjectId === sec.id
                    ? 'bg-[#102A43] text-[#D4AF37]'
                    : lockedInTour
                    ? 'bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                {lockedInTour && <Lock className="w-3 h-3" />}
                <span>{sec.code}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setContentCategory('all')}
              className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                contentCategory === 'all'
                  ? 'bg-[#0D9488] text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {t('সকল ক্যাটাগরি', 'All Categories')}
            </button>
            {CONTENT_CATEGORIES.map(cat => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setContentCategory(cat.id)}
                className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                  contentCategory === cat.id
                    ? 'bg-[#0D9488] text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {cat.order}. {language === 'bn' ? cat.labelBn : cat.labelEn}
              </button>
            ))}
          </div>

          <div className="lg:ml-auto flex flex-wrap items-center gap-2">
            {availableTopics.length > 0 && (
              <select
                value={topicFilter}
                onChange={e => setTopicFilter(e.target.value)}
                aria-label={t('টপিক ফিল্টার', 'Filter by Viva Topic')}
                className="min-h-[34px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-[#102A43] dark:text-slate-100"
              >
                <option value="all">{t('সকল টপিক', 'All Topics')}</option>
                {availableTopics.map(tp => (
                  <option key={tp} value={tp}>
                    {tp}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => setGroupByTopic(prev => !prev)}
              className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer border ${
                groupByTopic
                  ? 'bg-[#102A43] text-[#D4AF37] border-[#D4AF37]/60'
                  : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              <FolderTree className="w-3.5 h-3.5" />
              <span>{t('টপিক অনুযায়ী', 'Group by Topic')}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (!isLoggedIn) {
                  openAuthModal('signin');
                  return;
                }
                if (!hasCapability('favourites')) {
                  openSubscriptionModal(packages.find(p => p.id === 'pkg_monthly')?.id || packages[0]?.id);
                  return;
                }
                setFavouritesOnly(prev => !prev);
              }}
              className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer border tabular-nums ${
                favouritesOnly
                  ? 'bg-rose-600 text-white border-rose-600'
                  : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              <Heart className={`w-3.5 h-3.5 ${favouritesOnly ? 'fill-current' : ''}`} />
              <span>
                {t('পছন্দের প্রশ্ন', 'Favourites')} ({favouriteIds.size})
              </span>
            </button>

            <div className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder={t('ভাইভা প্রশ্ন বা ধারা খুঁজুন...', 'Search Viva questions...')}
                className="w-full bg-transparent text-xs outline-none text-[#102A43] dark:text-slate-100"
              />
            </div>
          </div>
        </div>
      </div>

      {bannerMessage && (
        <div className="p-3 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-xs font-semibold text-rose-700 dark:text-rose-300">
          {bannerMessage}
        </div>
      )}

      {loading ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center text-sm text-slate-500 dark:text-slate-400">
          {t('ভাইভা প্রশ্ন-উত্তর লোড হচ্ছে...', 'Loading Viva Q&A bank...')}
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center space-y-3">
          <HelpCircle className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
          <h3 className="text-base font-bold text-[#102A43] dark:text-white">
            {favouritesOnly
              ? t('আপনার পছন্দের তালিকায় এখনো কোনো ভাইভা প্রশ্ন সংরক্ষিত নেই', 'No Saved Viva Favourites Yet')
              : t('এই বিভাগে এখনো কোনো ভাইভা প্রশ্ন যুক্ত হয়নি', 'No Published Viva Questions Found')}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {favouritesOnly
              ? t(
                  'ভাইভা প্রশ্ন কার্ডের হার্ট আইকনে ক্লিক করে দ্রুত রিভিশনের জন্য প্রশ্ন সংরক্ষণ করুন।',
                  'Tap the heart button on any Viva card to save it here for focused revision.'
                )
              : t(
                  'অ্যাডমিন অনুমোদিত Read-Only ভাইভা প্রশ্ন ও উত্তর যুক্ত হলে এখানে দেখতে পাবেন।',
                  'Published read-only Viva Q&A cards will appear here once uploaded by the Owner Admin.'
                )}
          </p>
        </div>
      ) : groupByTopic ? (
        <div className="space-y-6">
          {groupedByTopic.map(([topicName, groupItems]) => (
            <section key={topicName} className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-sm font-black text-[#102A43] dark:text-[#D4AF37] uppercase tracking-wide flex items-center gap-2">
                  <FolderTree className="w-4 h-4 text-[#0D9488]" />
                  <span>{topicName}</span>
                </h2>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  {groupItems.length} {t('টি প্রশ্ন', 'Q&A')}
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {groupItems.map((item, idx) => renderVivaCard(item, idx))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleItems.map((item, idx) => renderVivaCard(item, idx))}
        </div>
      )}
    </div>
  );
};
