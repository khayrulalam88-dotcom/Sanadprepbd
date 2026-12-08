import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { getPackageAccessDenialMessage } from '../utils/packageAccess';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Crown,
  Heart,
  Loader2,
  Lock,
  LogIn,
  Trash2,
  UserPlus,
  XCircle
} from 'lucide-react';

export const FavouritesView: React.FC = () => {
  const {
    language,
    t,
    subjects,
    favourites,
    favouritesLoading,
    refreshFavourites,
    removeFavourite,
    isLoggedIn,
    isProSubscribed,
    hasCapability,
    openAuthModal,
    openSubscriptionModal,
    packages,
    setActiveScreen
  } = useApp();

  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [selectedChoices, setSelectedChoices] = useState<Record<string, number>>({});
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canUseFavourites = hasCapability('favourites');

  useEffect(() => {
    if (isLoggedIn && canUseFavourites) {
      void refreshFavourites({ silent: favourites.length > 0 });
    }
  }, [isLoggedIn, canUseFavourites, refreshFavourites]);

  const subjectLookup = useMemo(() => {
    const map = new Map<string, (typeof subjects)[number]>();
    subjects.forEach(s => map.set(s.id, s));
    return map;
  }, [subjects]);

  const countsBySubject = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const fav of favourites) {
      counts[fav.subjectId] = (counts[fav.subjectId] || 0) + 1;
    }
    return counts;
  }, [favourites]);

  const filteredFavourites = useMemo(() => {
    if (subjectFilter === 'all') return favourites;
    return favourites.filter(item => item.subjectId === subjectFilter);
  }, [favourites, subjectFilter]);

  if (!isLoggedIn) {
    return (
      <div className="max-w-xl mx-auto py-16 px-4 text-center">
        <div className="bg-white rounded-3xl border border-slate-200 p-8 shadow-sm space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center mx-auto">
            <Heart className="w-7 h-7 fill-current" />
          </div>
          <h2 className="text-xl font-black text-[#102A43]">
            {t('প্রিয় প্রশ্ন তালিকা (Favourites)', 'Favourite Questions')}
          </h2>
          <p className="text-sm text-slate-600">
            পরীক্ষা শুরু করতে অনুগ্রহ করে প্রথমে লগইন করুন অথবা নতুন অ্যাকাউন্ট তৈরি করুন।
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => openAuthModal('signin')}
              className="px-5 py-2.5 rounded-xl bg-[#102A43] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>লগইন করুন</span>
            </button>
            <button
              type="button"
              onClick={() => openAuthModal('signup')}
              className="px-5 py-2.5 rounded-xl bg-amber-50 text-[#102A43] border border-amber-300 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              <span>রেজিস্ট্রেশন করুন</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!canUseFavourites) {
    const monthlyOrFirst = packages.find(p => p.id === 'pkg_monthly') || packages[0];
    return (
      <div className="max-w-xl mx-auto py-14 px-4 text-center">
        <div className="bg-white rounded-3xl border-2 border-[#D4AF37]/70 p-8 shadow-sm space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center mx-auto">
            <Lock className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-black text-[#102A43]">
            {t('প্রিয় প্রশ্ন তালিকা (Favourites)', 'Private Favourite Questions')}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            {getPackageAccessDenialMessage('favourites', language, isProSubscribed)}
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => openSubscriptionModal(monthlyOrFirst?.id)}
              className="px-6 py-3 rounded-xl bg-[#D4AF37] hover:bg-[#b89528] text-[#102A43] font-black text-xs sm:text-sm flex items-center gap-2 cursor-pointer"
            >
              <Crown className="w-4 h-4" />
              <span>{t('প্যাকেজ আনলক করুন', 'Upgrade Subscription')}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveScreen('dashboard')}
              className="px-5 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs sm:text-sm cursor-pointer"
            >
              {t('ড্যাশবোর্ডে ফিরুন', 'Back to Dashboard')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const handleRemove = async (questionId: string) => {
    setRemovingId(questionId);
    setErrorMsg(null);
    const res = await removeFavourite(questionId);
    if (!res.success && res.error) {
      setErrorMsg(res.error);
    }
    setRemovingId(null);
  };

  const optionPrefixesBn = ['ক', 'খ', 'গ', 'ঘ'];
  const optionPrefixesEn = ['A', 'B', 'C', 'D'];

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-16">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={() => setActiveScreen('dashboard')}
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-slate-600 hover:text-[#102A43] mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('ড্যাশবোর্ডে ফিরে যান', 'Back to Dashboard')}</span>
          </button>

          <h1 className="text-2xl sm:text-3xl font-black text-[#102A43] flex items-center gap-2.5">
            <Heart className="w-6 h-6 text-rose-600 fill-current shrink-0" />
            <span>{t('আমার প্রিয় প্রশ্নসমূহ', 'My Favourite Questions')}</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            {t(
              'আপনার একান্ত ব্যক্তিগত সংরক্ষিত প্রশ্নসমূহ যেকোনো সময় পুনরালোচনা ও অনুশীলন করুন।',
              'Review and self-test your private saved questions anytime.'
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setActiveScreen('subjects')}
          className="px-4 py-2.5 rounded-xl bg-[#102A43] hover:bg-[#1B3A5C] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs flex items-center gap-2 shrink-0 cursor-pointer"
        >
          <BookOpen className="w-4 h-4" />
          <span>{t('বিষয়ভিত্তিক অনুশীলন', 'Practice Subjects')}</span>
        </button>
      </div>

      {/* 7-Subject Filter Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-xs flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setSubjectFilter('all')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
            subjectFilter === 'all'
              ? 'bg-[#102A43] text-[#D4AF37]'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          }`}
        >
          {t('সব বিষয়', 'All')} ({favourites.length})
        </button>

        {subjects.map(sub => (
          <button
            key={sub.id}
            type="button"
            onClick={() => setSubjectFilter(sub.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              subjectFilter === sub.id
                ? 'bg-[#102A43] text-[#D4AF37]'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {sub.code} ({countsBySubject[sub.id] || 0})
          </button>
        ))}
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
          {errorMsg}
        </div>
      )}

      {favouritesLoading && favourites.length === 0 ? (
        <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center shadow-xs space-y-3">
          <Loader2 className="w-7 h-7 animate-spin text-[#102A43] mx-auto" />
          <p className="text-xs sm:text-sm text-slate-500">
            {t('প্রিয় প্রশ্ন লোড হচ্ছে...', 'Loading your favourite questions...')}
          </p>
        </div>
      ) : filteredFavourites.length === 0 ? (
        <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center shadow-xs space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-rose-50 text-rose-500 flex items-center justify-center mx-auto">
            <Heart className="w-7 h-7" />
          </div>
          <h3 className="text-lg font-bold text-[#102A43]">
            {t('কোনো প্রিয় প্রশ্ন সংরক্ষিত নেই', 'No Favourite Questions Yet')}
          </h3>
          <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
            {t(
              'বিষয়ভিত্তিক অনুশীলন বা পরীক্ষার ফলাফল রিভিউ করার সময় যেকোনো প্রশ্ন প্রিয় তালিকায় যোগ করুন।',
              'Tap the heart icon during Subject Practice or Exam Review to save questions here.'
            )}
          </p>
          <button
            type="button"
            onClick={() => setActiveScreen('subjects')}
            className="px-6 py-2.5 rounded-xl bg-[#102A43] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs cursor-pointer"
          >
            {t('অনুশীলন শুরু করুন', 'Start Subject Practice')}
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredFavourites.map((item, idx) => {
            const q = item.question;
            const sub = subjectLookup.get(item.subjectId);
            const selectedOpt = selectedChoices[item.questionId];
            const isRevealed = Boolean(revealedIds[item.questionId]) || selectedOpt !== undefined;
            const resolvedYear = item.examYear || q.examYear;

            return (
              <div
                key={item.questionId}
                className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="w-7 h-7 rounded-lg bg-slate-100 text-[#102A43] font-bold text-xs flex items-center justify-center">
                      {idx + 1}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-md bg-[#102A43] text-[#D4AF37] font-mono font-bold text-xs">
                      {sub?.code || item.subjectId}
                    </span>
                    {item.bankType === 'previous_year' ? (
                      <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold">
                        PYQ {resolvedYear || ''}
                      </span>
                    ) : item.bankType === 'snapshot' ? (
                      <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200 text-[11px] font-bold">
                        {t('মডেল টেস্ট', 'Model Test')}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px] font-semibold">
                        {t('সাধারণ ব্যাংক', 'General QB')}
                      </span>
                    )}
                    <span className="text-xs font-semibold text-slate-600">
                      {sub ? (language === 'bn' ? sub.nameBn : sub.nameEn) : ''}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setRevealedIds(prev => ({
                          ...prev,
                          [item.questionId]: !prev[item.questionId]
                        }))
                      }
                      className="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                    >
                      {isRevealed ? t('উত্তর লুকান', 'Hide Answer') : t('উত্তর দেখুন', 'Show Answer')}
                    </button>

                    <button
                      type="button"
                      disabled={removingId === item.questionId}
                      onClick={() => handleRemove(item.questionId)}
                      className="px-3 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-60"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t('সরান', 'Remove')}</span>
                    </button>
                  </div>
                </div>

                <h3 className="text-sm sm:text-base font-bold text-[#102A43] leading-relaxed">
                  {language === 'bn' ? q.questionBn : q.questionEn || q.questionBn}
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(language === 'bn' ? q.optionsBn : q.optionsEn?.length ? q.optionsEn : q.optionsBn).map(
                    (optText, optIdx) => {
                      const prefix =
                        language === 'bn' ? optionPrefixesBn[optIdx] : optionPrefixesEn[optIdx];
                      const isCorrectOpt = q.correctOptionIndex === optIdx;
                      const isPicked = selectedOpt === optIdx;

                      let style = 'border-slate-200 bg-white text-slate-700 hover:border-[#102A43]';
                      if (isRevealed) {
                        if (isCorrectOpt) {
                          style =
                            'border-emerald-500 bg-emerald-50 text-emerald-950 font-bold ring-1 ring-emerald-400';
                        } else if (isPicked) {
                          style = 'border-rose-400 bg-rose-50 text-rose-950';
                        }
                      }

                      return (
                        <button
                          key={optIdx}
                          type="button"
                          onClick={() =>
                            setSelectedChoices(prev => ({
                              ...prev,
                              [item.questionId]: optIdx
                            }))
                          }
                          className={`p-3 rounded-xl border text-left text-xs sm:text-sm flex items-start gap-2 transition cursor-pointer ${style}`}
                        >
                          <span className="font-bold shrink-0">{prefix}.</span>
                          <span className="flex-1">{optText}</span>
                          {isRevealed && isCorrectOpt && (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                          )}
                          {isRevealed && isPicked && !isCorrectOpt && (
                            <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                          )}
                        </button>
                      );
                    }
                  )}
                </div>

                {isRevealed && (q.explanationBn || q.explanationEn || q.legalReference) && (
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1.5">
                    {(q.explanationBn || q.explanationEn) && (
                      <p className="leading-relaxed">
                        {language === 'bn'
                          ? q.explanationBn || q.explanationEn
                          : q.explanationEn || q.explanationBn}
                      </p>
                    )}
                    {q.legalReference && (
                      <p className="font-mono text-slate-500">
                        {t('আইনগত সূত্র:', 'Reference:')} {q.legalReference}
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
