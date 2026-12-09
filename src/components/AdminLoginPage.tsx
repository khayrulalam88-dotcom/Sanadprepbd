import React, { useEffect, useState } from 'react';
import { Lock, ShieldCheck, AlertTriangle, ArrowLeft } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { auth, isVerifiedOwnerAccount, resolveFrontendOwnerAdminUid } from '../lib/firebase';
import { Logo } from './Logo';

export const AdminLoginPage: React.FC = () => {
  const {
    language,
    t,
    isLoggedIn,
    isVerifiedAdmin,
    verifiedSignInProvider,
    currentUser,
    loginAsAdminWithGoogle,
    setActiveScreen
  } = useApp();

  const [isVerifying, setIsVerifying] = useState(false);
  const [authError, setAuthError] = useState('');
  const [unauthorizedAttempt, setUnauthorizedAttempt] = useState(false);

  const effectiveOwnerAdminUid = resolveFrontendOwnerAdminUid();
  const hasRealFirebaseAuth = Boolean(auth?.currentUser);
  const isOwnerClientMatch =
    hasRealFirebaseAuth &&
    Boolean(effectiveOwnerAdminUid) &&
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
    currentUser.uid === effectiveOwnerAdminUid;

  const isAuthorizedSuperAdmin = isLoggedIn && isOwnerClientMatch && isVerifiedAdmin;

  useEffect(() => {
    if (isAuthorizedSuperAdmin) {
      setActiveScreen('admin', { replaceHistory: true });
    }
  }, [isAuthorizedSuperAdmin, setActiveScreen]);

  const handleGoogleAdminSignIn = async () => {
    if (isVerifying) return;
    setAuthError('');
    setIsVerifying(true);
    try {
      const res = await loginAsAdminWithGoogle();
      if (!res.success) {
        setUnauthorizedAttempt(Boolean(res.unauthorized));
        setAuthError(
          res.error ||
            'This admin panel and question manager are strictly restricted to the verified Super Administrator. Access is forbidden for other accounts.'
        );
        return;
      }
      setUnauthorizedAttempt(false);
    } finally {
      setIsVerifying(false);
    }
  };

  // Unauthorized logged-in student/secondary account OR failed Super Admin verification shows strict 403 UI
  const isBlockedAccount =
    unauthorizedAttempt ||
    (isLoggedIn && !isAuthorizedSuperAdmin) ||
    (hasRealFirebaseAuth && !isOwnerClientMatch);

  return (
    <div className="max-w-md mx-auto py-12 sm:py-16 px-4 text-center">
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden">
        {/* Header */}
        <div className="bg-gradient-to-br from-[#102A43] to-[#243B53] text-white px-6 py-5 flex items-center justify-between">
          <Logo size="sm" theme="light" variant="navbar" language={language} />
          <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-amber-500/20 text-[#D4AF37] border border-[#D4AF37]/40">
            Super Admin Gate
          </span>
        </div>

        <div className="p-7 sm:p-8 space-y-5">
          {isBlockedAccount ? (
            <>
              <div className="w-16 h-16 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800/60 mx-auto flex items-center justify-center shadow-xs">
                <Lock className="w-8 h-8" />
              </div>

              <div className="space-y-2">
                <span className="inline-block text-[11px] font-bold tracking-wider uppercase text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 px-3 py-1 rounded-full border border-rose-200 dark:border-rose-800/60">
                  403 • Access Restricted
                </span>
                <h1 className="text-xl font-black text-slate-900 dark:text-slate-100">
                  {t('অননুমোদিত প্রবেশাধিকার', 'Access Restricted')}
                </h1>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  This admin panel and question manager are strictly restricted to the verified Super Administrator. Access is forbidden for other accounts.
                </p>
                {language === 'bn' && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    এই প্রশাসনিক প্যানেল ও প্রশ্ন ব্যবস্থাপনা শুধুমাত্র প্রধান প্রশাসকের যাচাইকৃত গুগল অ্যাকাউন্টের জন্য সংরক্ষিত। অন্য কোনো অ্যাকাউন্ট থেকে প্রবেশ অনুমোদিত নয়।
                  </p>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="w-16 h-16 rounded-2xl bg-[#102A43] text-[#D4AF37] border-2 border-[#D4AF37]/40 mx-auto flex items-center justify-center shadow-md">
                <ShieldCheck className="w-8 h-8" />
              </div>

              <div className="space-y-2">
                <span className="inline-block text-[11px] font-bold tracking-wider uppercase text-[#D4AF37] bg-[#102A43] px-3 py-1 rounded-full">
                  Sanad Prep BD • Super Admin Login
                </span>
                <h1 className="text-xl font-black text-slate-900 dark:text-slate-100">
                  {t('সুপার অ্যাডমিন গুগল যাচাইকরণ', 'Super Administrator Verification')}
                </h1>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  This admin panel and question manager are strictly restricted to the verified Super Administrator. Access is forbidden for other accounts.
                </p>
              </div>
            </>
          )}

          {authError && (
            <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 text-xs font-semibold flex items-start gap-2 text-left">
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}

          <div className="pt-1 space-y-2.5">
            <button
              type="button"
              onClick={handleGoogleAdminSignIn}
              disabled={isVerifying}
              className="min-h-[44px] w-full py-3 px-4 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs transition cursor-pointer shadow-sm flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
              </svg>
              <span>
                {isVerifying
                  ? t('সুপার অ্যাডমিন যাচাই করা হচ্ছে...', 'Verifying Super Admin...')
                  : 'Verify Super Admin via Google'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveScreen('dashboard')}
              className="min-h-[44px] w-full py-2.5 px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs transition cursor-pointer flex items-center justify-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Return to Student Dashboard</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
