/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Component, Suspense, lazy, useState } from 'react';
import { AppProvider, useApp, useBackDismissibleModal } from './context/AppContext';
import { Navbar } from './components/Navbar';
import { LandingPage } from './components/LandingPage';
import { Logo } from './components/Logo';
import { PWAStatusAndUpdateBanner } from './components/PWAStatusAndUpdateBanner';
import { AlertTriangle, X } from 'lucide-react';

const Dashboard = lazy(() =>
  import('./components/Dashboard').then(m => ({ default: m.Dashboard }))
);
const FullMockExamsView = lazy(() =>
  import('./components/FullMockExamsView').then(m => ({ default: m.FullMockExamsView }))
);
const ExamScreen = lazy(() =>
  import('./components/ExamScreen').then(m => ({ default: m.ExamScreen }))
);
const PracticeScreen = lazy(() =>
  import('./components/PracticeScreen').then(m => ({ default: m.PracticeScreen }))
);
const PreviousYearPracticeScreen = lazy(() =>
  import('./components/PreviousYearPracticeScreen').then(m => ({ default: m.PreviousYearPracticeScreen }))
);
const ResultsScreen = lazy(() =>
  import('./components/ResultsScreen').then(m => ({ default: m.ResultsScreen }))
);
const SubjectsView = lazy(() =>
  import('./components/SubjectsView').then(m => ({ default: m.SubjectsView }))
);
const HistoryView = lazy(() =>
  import('./components/HistoryView').then(m => ({ default: m.HistoryView }))
);
const QuestionBankView = lazy(() =>
  import('./components/QuestionBankView').then(m => ({ default: m.QuestionBankView }))
);
const CustomTestModal = lazy(() =>
  import('./components/CustomTestModal').then(m => ({ default: m.CustomTestModal }))
);
const SubscriptionModal = lazy(() =>
  import('./components/SubscriptionModal').then(m => ({ default: m.SubscriptionModal }))
);
const FirebaseGuideModal = lazy(() =>
  import('./components/FirebaseGuideModal').then(m => ({ default: m.FirebaseGuideModal }))
);
const LoginModal = lazy(() =>
  import('./components/LoginModal').then(m => ({ default: m.LoginModal }))
);
const InfoAndSearchModals = lazy(() =>
  import('./components/InfoAndSearchModals').then(m => ({ default: m.InfoAndSearchModals }))
);
const TestingSuiteModal = lazy(() =>
  import('./components/TestingSuiteModal').then(m => ({ default: m.TestingSuiteModal }))
);
const AdminPanel = lazy(() =>
  import('./components/AdminPanel').then(m => ({ default: m.AdminPanel }))
);
const AdminLoginPage = lazy(() =>
  import('./components/AdminLoginPage').then(m => ({ default: m.AdminLoginPage }))
);
const FavouritesView = lazy(() =>
  import('./components/FavouritesView').then(m => ({ default: m.FavouritesView }))
);
const AuthGateModal = lazy(() =>
  import('./components/AuthGateModal').then(m => ({ default: m.AuthGateModal }))
);

const ScreenLoaderFallback: React.FC = () => (
  <div className="py-20 text-center text-sm font-semibold text-slate-500">
    লোড হচ্ছে...
  </div>
);

const MainContent: React.FC = () => {
  const {
    activeScreen,
    language,
    t,
    setActiveScreen,
    showCustomTestModal,
    setShowCustomTestModal,
    showLoginModal,
    setShowLoginModal,
    showPaymentModal,
    setShowPaymentModal,
    showSearchModal,
    setShowSearchModal,
    showInfoModal,
    setShowInfoModal,
    showFirebaseGuide,
    setShowFirebaseGuide,
    showTestRunner,
    setShowTestRunner,
    examLaunchError,
    setExamLaunchError
  } = useApp();
  const [showPolicyModal, setShowPolicyModal] = useState<'privacy' | 'terms' | null>(null);

  useBackDismissibleModal('login_modal', showLoginModal, () => setShowLoginModal(false));
  useBackDismissibleModal('payment_modal', showPaymentModal, () => setShowPaymentModal(false));
  useBackDismissibleModal('search_modal', showSearchModal, () => setShowSearchModal(false));
  useBackDismissibleModal('info_modal', Boolean(showInfoModal), () => setShowInfoModal(null));
  useBackDismissibleModal('custom_test_modal', showCustomTestModal, () => setShowCustomTestModal(false));
  useBackDismissibleModal('firebase_guide_modal', showFirebaseGuide, () => setShowFirebaseGuide(false));
  useBackDismissibleModal('test_runner_modal', showTestRunner, () => setShowTestRunner(false));
  useBackDismissibleModal('policy_modal', Boolean(showPolicyModal), () => setShowPolicyModal(null));

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F7FA] text-[#243447]">
      <Navbar />
      <PWAStatusAndUpdateBanner />

      {examLaunchError && (
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-4">
          <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-semibold flex items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{examLaunchError}</span>
            </div>
            <button
              type="button"
              onClick={() => setExamLaunchError(null)}
              className="p-1 rounded-lg hover:bg-rose-100 text-rose-700 cursor-pointer shrink-0"
              aria-label="Dismiss error"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8">
        {activeScreen === 'landing' ? (
          <LandingPage />
        ) : (
          <Suspense fallback={<ScreenLoaderFallback />}>
            {activeScreen === 'dashboard' && <Dashboard />}
            {activeScreen === 'tests' && <FullMockExamsView />}
            {activeScreen === 'exam' && <ExamScreen />}
            {activeScreen === 'practice' && <PracticeScreen />}
            {activeScreen === 'previous_year_practice' && <PreviousYearPracticeScreen />}
            {activeScreen === 'result' && <ResultsScreen />}
            {activeScreen === 'subjects' && <SubjectsView />}
            {activeScreen === 'favourites' && <FavouritesView />}
            {activeScreen === 'question_bank' && <QuestionBankView />}
            {activeScreen === 'history' && <HistoryView />}
            {activeScreen === 'admin_login' && <AdminLoginPage />}
            {activeScreen === 'admin' && <AdminPanel />}
          </Suspense>
        )}
      </main>

      {/* Global Modals */}
      <Suspense fallback={null}>
        <SubscriptionModal />
        <TestingSuiteModal />
        <FirebaseGuideModal />
        <LoginModal />
        <AuthGateModal />
        <InfoAndSearchModals />
        <CustomTestModal 
          isOpen={showCustomTestModal} 
          onClose={() => setShowCustomTestModal(false)} 
        />
      </Suspense>

      {/* Privacy / Terms Modal */}
      {showPolicyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 sm:p-8 shadow-2xl border border-slate-100">
            <h3 className="text-xl font-bold text-[#102A43] mb-3">
              {showPolicyModal === 'privacy' 
                ? t('গোপনীয়তা নীতি (Privacy Policy)', 'Privacy Policy') 
                : t('ব্যবহারের শর্তাবলী (Terms of Service)', 'Terms of Service')}
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed mb-6">
              {showPolicyModal === 'privacy' ? (
                language === 'bn' 
                  ? 'Sanad Prep BD ব্যবহারকারীদের ব্যক্তিগত গোপনীয়তাকে সর্বোচ্চ গুরুত্ব প্রদান করে। পরীক্ষার ফলাফল, সংরক্ষিত উত্তর এবং একাউন্ট তথ্য সম্পূর্ণ সুরক্ষিত রাখা হয়। আমরা কখনোই কোনো তৃতীয় পক্ষের সাথে শিক্ষার্থীদের ব্যক্তিগত তথ্য শেয়ার বা বিক্রয় করি না।'
                  : 'Sanad Prep BD respects candidate privacy. Exam results, practice attempts, and account information are maintained securely. We do not sell or share student data with unauthorized third parties.'
              ) : (
                language === 'bn'
                  ? 'Sanad Prep BD একটি উন্মুক্ত প্রস্তুতিমূলক শিক্ষা সেবা। এই প্ল্যাটফর্মের সকল প্রশ্ন এবং ব্যাখ্যা পরীক্ষার্থীদের ব্যক্তিগত দক্ষতা বৃদ্ধির উদ্দেশ্যে প্রণীত। এটি অফিসিয়াল পরীক্ষার কোনো নিশ্চিত গ্যারান্টি বা সরকারি সনদ নয়।'
                  : 'Sanad Prep BD is an independent educational preparatory service. Practice questions and answers are designed for self-assessment. It does not confer official certification or replace direct Bare Act study.'
              )}
            </p>
            <div className="flex justify-end">
              <button
                onClick={() => setShowPolicyModal(null)}
                className="px-5 py-2.5 rounded-xl bg-[#102A43] text-white font-bold text-xs cursor-pointer"
              >
                {t('বন্ধ করুন', 'Close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Footer (Section 4 & 1 requirement) */}
      <footer className="mt-auto border-t border-slate-200 bg-white py-12 text-xs text-slate-500">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-8">
            {/* Logo and Taglines */}
            <div className="space-y-2 max-w-sm">
              <Logo size="md" variant="full" language={language} />
              <p className="text-xs text-slate-500 leading-relaxed pt-2">
                {language === 'bn'
                  ? 'বাংলাদেশ বার কাউন্সিল এনরোলমেন্ট পরীক্ষার জন্য আধুনিক, নির্ভরযোগ্য ও কার্যকরী ৬০ মিনিটের লাইভ এমসিকিউ প্রস্তুতি প্ল্যাটফর্ম।'
                  : 'Modern, reliable, and timed preparation platform tailored for the Bangladesh Bar Council Enrollment Examination.'}
              </p>
            </div>

            {/* Quick Links */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-8 text-xs">
              <div>
                <h4 className="font-bold text-[#102A43] uppercase tracking-wider mb-3">
                  {t('প্ল্যাটফর্ম', 'Platform')}
                </h4>
                <ul className="space-y-2 text-slate-600 font-medium">
                  <li>
                    <button onClick={() => setActiveScreen('landing')} className="hover:text-[#102A43]">
                      {t('হোম পেজ', 'Home')}
                    </button>
                  </li>
                  <li>
                    <button onClick={() => setActiveScreen('dashboard')} className="hover:text-[#102A43]">
                      {t('স্টুডেন্ট ড্যাশবোর্ড', 'Dashboard')}
                    </button>
                  </li>
                  <li>
                    <button onClick={() => setActiveScreen('subjects')} className="hover:text-[#102A43]">
                      {t('আইনভিত্তিক অধ্যায়', 'Subjects')}
                    </button>
                  </li>
                  <li>
                    <button onClick={() => setActiveScreen('question_bank')} className="hover:text-[#102A43]">
                      {t('প্রশ্ন সম্ভার ও কাস্টম টেস্ট', 'Question Bank & Custom Tests')}
                    </button>
                  </li>
                  <li>
                    <button onClick={() => setActiveScreen('history')} className="hover:text-[#102A43]">
                      {t('ফলাফল ইতিহাস', 'Exam History')}
                    </button>
                  </li>
                </ul>
              </div>

              <div>
                <h4 className="font-bold text-[#102A43] uppercase tracking-wider mb-3">
                  {t('আইনগত নীতি', 'Legal & Policy')}
                </h4>
                <ul className="space-y-2 text-slate-600 font-medium">
                  <li>
                    <button onClick={() => setShowPolicyModal('privacy')} className="hover:text-[#102A43]">
                      {t('গোপনীয়তা নীতি', 'Privacy Policy')}
                    </button>
                  </li>
                  <li>
                    <button onClick={() => setShowPolicyModal('terms')} className="hover:text-[#102A43]">
                      {t('ব্যবহারের শর্তাবলী', 'Terms of Service')}
                    </button>
                  </li>
                </ul>
              </div>

              <div>
                <h4 className="font-bold text-[#102A43] uppercase tracking-wider mb-3">
                  {t('যোগাযোগ ও সহায়তা', 'Contact & Help')}
                </h4>
                <p className="text-slate-600 leading-relaxed">
                  support@sanadprepbd.com<br />
                  {t('ঢাকা, বাংলাদেশ', 'Dhaka, Bangladesh')}
                </p>
              </div>
            </div>
          </div>

          {/* Bottom Copyright & Strict Non-affiliation Disclaimer */}
          <div className="pt-8 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-4 text-[11px] text-slate-400">
            <p>
              © {new Date().getFullYear()} Sanad Prep BD. All rights reserved.
            </p>

            <p className="text-center sm:text-right max-w-xl">
              {t(
                'আইনগত ঘোষণা: Sanad Prep BD একটি স্বাধীন আইন শিক্ষা ও প্রস্তুতিমূলক প্ল্যাটফর্ম। এটি বাংলাদেশ বার কাউন্সিলের অফিসিয়াল অঙ্গ নয় এবং কোনো সরকারি অনুমোদন বা প্রতিনিধিত্ব দাবি করে না।',
                'Disclaimer: Sanad Prep BD is an independent legal education and preparatory tool. It is not affiliated with, sponsored by, or endorsed by the Bangladesh Bar Council.'
              )}
            </p>
          </div>

        </div>
      </footer>
    </div>
  );
};

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class AppErrorBoundary extends Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error instanceof Error ? error.message : 'Unexpected application error'
    };
  }

  componentDidCatch(error: unknown) {
    console.error('[SanadPrep UI ErrorBoundary]', error);
  }

  private handleResetAndReload = () => {
    try {
      [
        'barprep_bd_active_attempt',
        'barprep_bd_exam_results',
        'barprep_bd_payment_settings',
        'barprep_bd_support_settings',
        'barprep_bd_subscription_packages',
        'barprep_bd_exam_date_config',
        'sanadprep_bd_exams',
        'sanadprep_answered_questions',
        'sanadprep_practice_page_by_subject',
        'sanadprep_bd_leaderboard'
      ].forEach(key => localStorage.removeItem(key));
    } catch {
      // ignore storage errors
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F5F7FA] p-4 text-[#243447]">
          <div className="max-w-md w-full bg-white rounded-3xl border border-slate-200 shadow-lg p-6 sm:p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-extrabold text-[#102A43]">
              অ্যাপ্লিকেশন লোড করতে সমস্যা হয়েছে
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              ব্রাউজার ক্যাশ বা সাময়িক ত্রুটির কারণে পেজটি সঠিকভাবে রেন্ডার করা যায়নি। নিচের বাটনে ক্লিক করে রিলোড করুন।
            </p>
            {this.state.errorMessage && (
              <p className="text-[11px] font-mono text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-2.5 break-words text-left">
                {this.state.errorMessage}
              </p>
            )}
            <button
              type="button"
              onClick={this.handleResetAndReload}
              className="w-full py-3 px-4 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] font-bold text-sm cursor-pointer transition"
            >
              রিসেট ও রিলোড করুন (Reload App)
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <AppErrorBoundary>
      <AppProvider>
        <MainContent />
      </AppProvider>
    </AppErrorBoundary>
  );
}
