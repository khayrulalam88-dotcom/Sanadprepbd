import React, { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { Logo } from './Logo';
import {
  X,
  Mail,
  Lock,
  Eye,
  EyeOff,
  CheckCircle2,
  User,
  LogOut,
  RefreshCw,
  KeyRound
} from 'lucide-react';

export const LoginModal: React.FC = () => {
  const {
    showLoginModal,
    setShowLoginModal,
    loginModalInitialMode,
    isLoggedIn,
    isEmailVerified,
    currentUser,
    loginWithEmail,
    resendVerificationEmail,
    refreshVerificationStatus,
    sendPasswordReset,
    logoutUser,
    t,
    language
  } = useApp();

  const [emailMode, setEmailMode] = useState<'signin' | 'signup' | 'forgot'>(loginModalInitialMode || 'signin');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Email login state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [candidateName, setCandidateName] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Feedback state
  const [successMessage, setSuccessMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    if (showLoginModal) {
      setEmailMode(loginModalInitialMode || 'signin');
      setErrorMessage('');
      setSuccessMessage('');
      setPassword('');
      setShowPassword(false);
    }
  }, [showLoginModal, loginModalInitialMode]);

  if (!showLoginModal) return null;

  // Email & Password Login / Registration / Password Reset
  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    setSuccessMessage('');

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setErrorMessage(language === 'bn' ? 'ইমেইল অ্যাড্রেস প্রদান করুন।' : 'Please provide your email address.');
      return;
    }

    if (emailMode === 'forgot') {
      setIsSubmitting(true);
      try {
        const res = await sendPasswordReset(cleanEmail);
        if (!res.success) {
          setErrorMessage(res.error || (language === 'bn' ? 'পাসওয়ার্ড রিসেট ইমেইল পাঠানো যায়নি।' : 'Could not send password reset email.'));
        } else {
          setSuccessMessage(
            language === 'bn'
              ? 'পাসওয়ার্ড রিসেট লিংক আপনার ইমেইলে পাঠানো হয়েছে। অনুগ্রহ করে ইনবক্স ও স্প্যাম ফোল্ডার দেখুন।'
              : 'Password reset link sent to your email. Please check your inbox and spam folder.'
          );
          setEmailMode('signin');
        }
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    if (!password || password.length < 6) {
      setErrorMessage(language === 'bn' ? 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।' : 'Password must be at least 6 characters.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await loginWithEmail(cleanEmail, password, emailMode === 'signup', candidateName.trim());
      if (!res.success) {
        setErrorMessage(res.error || (language === 'bn' ? 'প্রমাণীকরণ সম্পন্ন করা যায়নি।' : 'Authentication failed.'));
      } else if (res.needsEmailVerification) {
        if (res.verificationEmailError) {
          setErrorMessage(
            language === 'bn'
              ? 'অ্যাকাউন্ট তৈরি হয়েছে, কিন্তু ভেরিফিকেশন ইমেইল পাঠানো যায়নি। নিচের বাটন দিয়ে আবার চেষ্টা করুন।'
              : 'Account created, but the verification email could not be sent. Please try again using the button below.'
          );
        } else {
          setSuccessMessage(
            language === 'bn'
              ? 'নিবন্ধন সম্পন্ন হয়েছে! একই ফোনে Gmail খুলে ভেরিফিকেশন লিংকে ক্লিক করে ইমেইল যাচাই করুন।'
              : 'Account created! Open Gmail on this phone and click the verification link.'
          );
        }
      } else {
        setSuccessMessage(
          emailMode === 'signup'
            ? (language === 'bn' ? 'নিবন্ধন সফলভাবে সম্পন্ন হয়েছে!' : 'Account registered successfully!')
            : (language === 'bn' ? 'সফলভাবে লগইন হয়েছে!' : 'Logged in successfully!')
        );
        setTimeout(() => {
          setShowLoginModal(false);
          setSuccessMessage('');
        }, 600);
      }
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Authentication error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    setErrorMessage('');
    setSuccessMessage('');
    setIsSubmitting(true);
    try {
      const res = await resendVerificationEmail();
      if (!res.success) {
        setErrorMessage(res.error || t('ভেরিফিকেশন ইমেইল পাঠানো যায়নি।', 'Failed to send verification email.'));
      } else {
        setSuccessMessage(
          t(
            'ভেরিফিকেশন লিংক পুনরায় পাঠানো হয়েছে। অনুগ্রহ করে ইমেইল যাচাই করে নিচের বাটনে ক্লিক করুন।',
            'Verification link re-sent. Check your inbox and click verify below.'
          )
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCheckVerified = async () => {
    setErrorMessage('');
    setSuccessMessage('');
    setIsSubmitting(true);
    try {
      const res = await refreshVerificationStatus();
      if (res.verified) {
        setSuccessMessage(t('ইমেইল সফলভাবে যাচাই সম্পন্ন হয়েছে!', 'Email verified successfully!'));
        setTimeout(() => {
          setShowLoginModal(false);
          setSuccessMessage('');
        }, 500);
      } else {
        setErrorMessage(
          res.error ||
            t(
              'ইমেইল এখনো যাচাইকৃত হিসেবে পাওয়া যায়নি। অনুগ্রহ করে ইমেইলের লিংকে ক্লিক করে আবার চেষ্টা করুন।',
              'Email is not verified yet. Please click the verification link in your email and try again.'
            )
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-3 sm:p-5 bg-[#102D23]/75 backdrop-blur-md animate-in fade-in duration-200">
      <div
        className="bg-[#FFFFFF] dark:bg-[#193A2E] rounded-[28px] max-w-lg w-full max-h-[calc(100dvh-2rem)] overflow-y-auto shadow-[0_28px_90px_rgba(0,0,0,0.28)] border border-[#DCE5DC] dark:border-[#365849] overflow-hidden relative"
        role="dialog"
        aria-labelledby="student-auth-title"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close Button */}
        <button
          type="button"
          aria-label={t('বন্ধ করুন', 'Close')}
          onClick={() => setShowLoginModal(false)}
          className="absolute top-4 right-4 z-10 w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center text-slate-500 dark:text-slate-300 hover:text-slate-800 dark:hover:text-white transition cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Modal Header */}
        <div className="bg-gradient-to-br from-[#16835D] via-[#176D50] to-[#285442] text-white p-6 sm:p-8 pb-7">
          <div className="flex items-center justify-between mb-3">
            <Logo size="sm" theme="light" variant="navbar" language={language} />
            <span className="text-base font-bold px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/30">
              Student Auth
            </span>
          </div>

          <h2 id="student-auth-title" className="text-2xl font-extrabold text-white tracking-tight">
            {isLoggedIn
              ? t('শিক্ষার্থী অ্যাকাউন্ট', 'Student Account')
              : emailMode === 'signup'
                ? t('শিক্ষার্থী নিবন্ধন', 'Create Student Account')
                : emailMode === 'forgot'
                  ? t('পাসওয়ার্ড রিসেট', 'Reset Password')
                  : t('শিক্ষার্থী লগইন', 'Sign In to Your Account')}
          </h2>
          <p className="text-base text-emerald-50/90 mt-2 leading-relaxed">
            {language === 'bn'
              ? 'বার কাউন্সিল পরীক্ষার পূর্ণাঙ্গ প্রস্তুতি ও ৬০ মিনিটের লাইভ মক টেস্ট।'
              : 'Access timed mock tests, questions & legal statutory references.'}
          </p>
        </div>

        {/* Content Body */}
        <div className="p-6 sm:p-8 space-y-5 bg-[#F6F8F3] dark:bg-[#102D23]">
          {/* Already logged in status */}
          {isLoggedIn && (
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-base space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider text-base">
                  {t('বর্তমান একাউন্ট', 'Current Account')}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full font-bold text-base ${
                    isEmailVerified
                      ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                      : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200'
                  }`}
                >
                  {isEmailVerified ? 'VERIFIED' : 'EMAIL UNVERIFIED'}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-[#102A43] text-white flex items-center justify-center font-bold text-base">
                  {currentUser.name.charAt(0)}
                </div>
                <div>
                  <h4 className="font-bold text-slate-900 dark:text-white text-base">{currentUser.name}</h4>
                  <p className="text-slate-500 dark:text-slate-400 text-base">{currentUser.phone || currentUser.email}</p>
                  <p className="text-[#D4AF37] font-semibold text-base capitalize">
                    {currentUser.role} · {currentUser.subscriptionStatus === 'pro' ? 'Pro Member' : 'Free Tier'}
                  </p>
                </div>
              </div>

              {!isEmailVerified && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 space-y-2">
                  <p className="text-base text-amber-900 dark:text-amber-200 font-semibold leading-relaxed">
                    {t(
                      'পরীক্ষা, অনুশীলন এবং পেমেন্ট সুবিধা চালু করতে আপনার ইমেইল ভেরিফিকেশন সম্পন্ন করুন।',
                      'Verify your email address to unlock exams, practice, and payment requests.'
                    )}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={handleResendVerification}
                      className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700/60 text-amber-900 dark:text-amber-200 font-bold text-base hover:bg-amber-100 dark:hover:bg-slate-700 transition cursor-pointer disabled:opacity-50"
                    >
                      {t('ভেরিফিকেশন ইমেইল পুনরায় পাঠান', 'Resend Email')}
                    </button>
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={handleCheckVerified}
                      className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-[#16835D] to-[#285442] text-white shadow-md shadow-emerald-900/15 font-bold text-base hover:bg-[#243B53] transition cursor-pointer flex items-center gap-1 disabled:opacity-50"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>{t('যাচাই সম্পন্ন — চালিয়ে যান', 'I Verified — Continue')}</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
                <button
                  onClick={() => {
                    logoutUser();
                    setSuccessMessage(t('লগআউট সফল হয়েছে', 'Logged out successfully'));
                  }}
                  className="px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-800/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-bold text-base flex items-center gap-1.5 transition cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>{t('লগআউট', 'Log Out')}</span>
                </button>
              </div>
            </div>
          )}

          {/* Feedback Messages */}
          {errorMessage && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-200 text-base font-semibold">
              {errorMessage}
            </div>
          )}
          {successMessage && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200 text-base font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>{successMessage}</span>
            </div>
          )}

          {/* Student Email & Password (Real Firebase Auth) */}
          <form onSubmit={handleEmailSubmit} className="space-y-3">
            {/* Sign In vs Sign Up vs Forgot Toggle */}
            <div className="grid grid-cols-3 gap-1.5 p-1.5 bg-[#EAF0E9] dark:bg-[#193A2E] border border-[#DCE5DC] dark:border-[#365849] rounded-2xl text-base font-bold">
              <button
                type="button"
                onClick={() => { setEmailMode('signin'); setErrorMessage(''); }}
                className={`flex-1 min-h-10 px-2 py-2 rounded-xl transition-all duration-200 cursor-pointer ${
                  emailMode === 'signin' ? 'bg-gradient-to-r from-[#16835D] to-[#285442] text-white shadow-md shadow-emerald-900/15' : 'text-[#52685C] dark:text-[#C5DCCF] hover:bg-white/80 dark:hover:bg-white/5'
                }`}
              >
                {t('সাইন ইন', 'Sign In')}
              </button>
              <button
                type="button"
                onClick={() => { setEmailMode('signup'); setErrorMessage(''); }}
                className={`flex-1 min-h-10 px-2 py-2 rounded-xl transition-all duration-200 cursor-pointer ${
                  emailMode === 'signup' ? 'bg-gradient-to-r from-[#16835D] to-[#285442] text-white shadow-md shadow-emerald-900/15' : 'text-[#52685C] dark:text-[#C5DCCF] hover:bg-white/80 dark:hover:bg-white/5'
                }`}
              >
                {t('নতুন একাউন্ট', 'Sign Up')}
              </button>
              <button
                type="button"
                onClick={() => { setEmailMode('forgot'); setErrorMessage(''); }}
                className={`flex-1 min-h-10 px-2 py-2 rounded-xl transition-all duration-200 cursor-pointer ${
                  emailMode === 'forgot' ? 'bg-gradient-to-r from-[#16835D] to-[#285442] text-white shadow-md shadow-emerald-900/15' : 'text-[#52685C] dark:text-[#C5DCCF] hover:bg-white/80 dark:hover:bg-white/5'
                }`}
              >
                {t('পাসওয়ার্ড রিসেট', 'Reset')}
              </button>
            </div>

            {emailMode === 'signup' && (
              <>
                <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-base font-semibold text-emerald-800 dark:text-emerald-200">
                  {t(
                    'নিবন্ধন করেই ৩টি সম্পূর্ণ ফ্রি মডেল টেস্ট এবং CPC ও SRA বিষয়ে স্থায়ী ফ্রি প্রস্তুতি শুরু করুন।',
                    'Sign up to unlock 3 free Model Tests and permanent free access to CPC & SRA.'
                  )}
                </div>
                <div>
                  <label htmlFor="student-auth-name" className="block text-base font-bold text-[#285442] dark:text-[#E5F0E9] mb-2">
                    {t('আপনার পূর্ণ নাম', 'Full Name')}
                  </label>
                  <div className="flex items-center rounded-2xl border border-[#D5E0D6] dark:border-[#426653] p-3.5 bg-white dark:bg-[#193A2E] shadow-sm focus-within:border-[#16835D] dark:focus-within:border-[#43B889] focus-within:ring-2 focus-within:ring-[#16835D]/10 transition-all">
                    <User className="w-4 h-4 text-slate-400 mr-2" />
                    <input
                      id="student-auth-name"
                      autoComplete="name"
                      type="text"
                      value={candidateName}
                      onChange={(e) => setCandidateName(e.target.value)}
                      placeholder={t('যেমন: মো: রাহাত ইসলাম', 'e.g. Adv. Rahat Islam')}
                      className="flex-1 min-w-0 text-base text-[#263B32] dark:text-[#E5F0E9] placeholder:text-slate-400 bg-transparent outline-none"
                      required={emailMode === 'signup'}
                    />
                  </div>
                </div>
              </>
            )}

            <div>
              <label htmlFor="student-auth-email" className="block text-base font-bold text-[#285442] dark:text-[#E5F0E9] mb-2">
                {t('ইমেইল অ্যাড্রেস', 'Email Address')}
              </label>
              <div className="flex items-center rounded-2xl border border-[#D5E0D6] dark:border-[#426653] p-3.5 bg-white dark:bg-[#193A2E] shadow-sm focus-within:border-[#16835D] dark:focus-within:border-[#43B889] focus-within:ring-2 focus-within:ring-[#16835D]/10 transition-all">
                <Mail className="w-4 h-4 text-slate-400 mr-2" />
                <input
                  id="student-auth-email"
                  autoComplete="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="student@example.com"
                  className="flex-1 min-w-0 text-base text-[#263B32] dark:text-[#E5F0E9] placeholder:text-slate-400 bg-transparent outline-none"
                  required
                />
              </div>
            </div>

            {emailMode !== 'forgot' && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="student-auth-password" className="block text-base font-bold text-[#285442] dark:text-[#E5F0E9]">
                    {t('পাসওয়ার্ড', 'Password')}
                  </label>
                  {emailMode === 'signin' && (
                    <button
                      type="button"
                      onClick={() => { setEmailMode('forgot'); setErrorMessage(''); setSuccessMessage(''); }}
                      className="text-base font-bold text-[#16835D] dark:text-[#8AD5B3] hover:underline cursor-pointer"
                    >
                      {t('পাসওয়ার্ড ভুলে গেছেন?', 'Forgot password?')}
                    </button>
                  )}
                </div>
                <div className="flex items-center rounded-2xl border border-[#D5E0D6] dark:border-[#426653] p-3.5 bg-white dark:bg-[#193A2E] shadow-sm focus-within:border-[#16835D] dark:focus-within:border-[#43B889] focus-within:ring-2 focus-within:ring-[#16835D]/10 transition-all">
                  <Lock className="w-4 h-4 text-slate-400 mr-2" />
                  <input
                    id="student-auth-password"
                    autoComplete={emailMode === 'signup' ? 'new-password' : 'current-password'}
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="flex-1 min-w-0 text-base text-[#263B32] dark:text-[#E5F0E9] placeholder:text-slate-400 bg-transparent outline-none"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? t('পাসওয়ার্ড লুকান', 'Hide password') : t('পাসওয়ার্ড দেখান', 'Show password')}
                    aria-pressed={showPassword}
                    className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3.5 min-h-[52px] rounded-2xl bg-gradient-to-r from-[#16835D] via-[#177653] to-[#285442] hover:from-[#126D4D] hover:to-[#193F30] text-white font-extrabold text-base transition-all duration-200 shadow-lg shadow-emerald-900/15 hover:shadow-xl cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
            >
              {emailMode === 'forgot' && <KeyRound className="w-3.5 h-3.5" />}
              {isSubmitting ? (
                <span>{t('যাচাই করা হচ্ছে...', 'Processing...')}</span>
              ) : (
                <span>
                  {emailMode === 'forgot'
                    ? t('পাসওয়ার্ড রিসেট লিংক পাঠান', 'Send Reset Link')
                    : emailMode === 'signup'
                      ? t('নিবন্ধন সম্পন্ন করুন', 'Register Account')
                      : t('নিরাপদ সাইন ইন', 'Sign In')}
                </span>
              )}
            </button>
          </form>

          {/* Privacy Note */}
          <p className="text-base text-center text-[#64796E] dark:text-[#B8D3C3] pt-5 border-t border-[#DCE5DC] dark:border-[#365849] leading-relaxed">
            {t('নিরাপদ ও এনক্রিপ্টেড ডাটাবেস। একাউন্ট শেয়ারিং সুরক্ষা সক্রিয়।', 'Secure & encrypted authentication. Account sharing protection active.')}
          </p>
        </div>
      </div>
    </div>
  );
};


