/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Component, Suspense, lazy, useEffect, useState } from 'react';
import { AppProvider, useApp, useBackDismissibleModal } from './context/AppContext';
import { Navbar } from './components/Navbar';
import { LandingPage } from './components/LandingPage';
import { Logo } from './components/Logo';
import { PWAStatusAndUpdateBanner } from './components/PWAStatusAndUpdateBanner';
import { MobileBottomNav } from './components/MobileBottomNav';
import { PortalSidebar } from './components/PortalSidebar';
import { AlertTriangle, X } from 'lucide-react';

const Dashboard = lazy(() =>
  import('./components/Dashboard').then(m => ({ default: m.Dashboard }))
);
const McqDashboardView = lazy(() =>
  import('./components/McqDashboardView').then(m => ({ default: m.McqDashboardView }))
);
const WrittenDashboardView = lazy(() =>
  import('./components/WrittenDashboardView').then(m => ({ default: m.WrittenDashboardView }))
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
const StudyMaterialsView = lazy(() =>
  import('./components/StudyMaterialsView').then(m => ({ default: m.StudyMaterialsView }))
);
const DraftingView = lazy(() =>
  import('./components/DraftingView').then(m => ({ default: m.DraftingView }))
);
const ProblemSolutionView = lazy(() =>
  import('./components/ProblemSolutionView').then(m => ({ default: m.ProblemSolutionView }))
);
const WrittenModeView = lazy(() =>
  import('./components/WrittenModeView').then(m => ({ default: m.WrittenModeView }))
);
const VivaModeView = lazy(() =>
  import('./components/VivaModeView').then(m => ({ default: m.VivaModeView }))
);
const ProfileView = lazy(() =>
  import('./components/ProfileView').then(m => ({ default: m.ProfileView }))
);
const SyllabusProgressView = lazy(() =>
  import('./components/SyllabusProgressView').then(m => ({ default: m.SyllabusProgressView }))
);
const LeaderboardView = lazy(() =>
  import('./components/LeaderboardView').then(m => ({ default: m.LeaderboardView }))
);
const SubscriptionView = lazy(() =>
  import('./components/SubscriptionView').then(m => ({ default: m.SubscriptionView }))
);
const NoticesView = lazy(() =>
  import('./components/NoticesView').then(m => ({ default: m.NoticesView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then(m => ({ default: m.SettingsView }))
);

const ScreenLoaderFallback: React.FC = () => (
  <div className="py-20 text-center text-sm font-semibold text-slate-500 dark:text-slate-400">
    লোড হচ্ছে...
  </div>
);

const MainContent: React.FC = () => {
  const {
    activeScreen,
    language,
    t,
    isLoggedIn,
    setActiveScreen,
    openAuthModal,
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
    setExamLaunchError,
    activeAttempt
  } = useApp();
  const [showPolicyModal, setShowPolicyModal] = useState<'privacy' | 'terms' | 'contact' | null>(null);
  const [mobilePortalDrawerOpen, setMobilePortalDrawerOpen] = useState(false);

  useBackDismissibleModal('login_modal', showLoginModal, () => setShowLoginModal(false));
  useBackDismissibleModal('payment_modal', showPaymentModal, () => setShowPaymentModal(false));
  useBackDismissibleModal('search_modal', showSearchModal, () => setShowSearchModal(false));
  useBackDismissibleModal('info_modal', Boolean(showInfoModal), () => setShowInfoModal(null));
  useBackDismissibleModal('custom_test_modal', showCustomTestModal, () => setShowCustomTestModal(false));
  useBackDismissibleModal('firebase_guide_modal', showFirebaseGuide, () => setShowFirebaseGuide(false));
  useBackDismissibleModal('test_runner_modal', showTestRunner, () => setShowTestRunner(false));
  useBackDismissibleModal('policy_modal', Boolean(showPolicyModal), () => setShowPolicyModal(null));
  useBackDismissibleModal('mobile_portal_drawer', mobilePortalDrawerOpen, () =>
    setMobilePortalDrawerOpen(false)
  );

  // Student preparation routes must never render for unauthenticated visitors,
  // including direct URLs, restored browser history, and stale navigation state.
  useEffect(() => {
    const studentOnlyScreens = new Set([
      'dashboard',
      'mcq_dashboard',
      'written_dashboard',
      'viva_mode',
      'tests',
      'exam',
      'practice',
      'previous_year_practice',
      'result',
      'subjects',
      'favourites',
      'question_bank',
      'history',
      'study_materials',
      'drafting',
      'problem_solution',
      'written_mode',
      'profile',
      'syllabus_progress',
      'leaderboard',
      'subscription',
      'notices',
      'settings'
    ]);
    if (!isLoggedIn && studentOnlyScreens.has(activeScreen)) {
      setActiveScreen('landing', { replaceHistory: true });
      openAuthModal('signup');
    }
  }, [activeScreen, isLoggedIn, openAuthModal, setActiveScreen]);

  const hideMobileBottomNav =
    (activeScreen === 'exam' && activeAttempt?.status === 'in_progress') ||
    activeScreen === 'admin_login';

  const isBlockedStudentRoute =
    !isLoggedIn &&
    [
      'dashboard', 'mcq_dashboard', 'written_dashboard', 'viva_mode', 'tests',
      'exam', 'practice', 'previous_year_practice', 'result', 'subjects',
      'favourites', 'question_bank', 'history', 'study_materials', 'drafting',
      'problem_solution', 'written_mode', 'profile', 'syllabus_progress',
      'leaderboard', 'subscription', 'notices', 'settings'
    ].includes(activeScreen);

  const showPortalSidebar =
    isLoggedIn &&
    activeScreen !== 'landing' &&
    activeScreen !== 'admin_login' &&
    !(activeScreen === 'exam' && activeAttempt?.status === 'in_progress');

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F7FA] dark:bg-slate-950 text-[#243447] dark:text-slate-100 transition-colors">
      <Navbar
        onOpenPortalDrawer={
          showPortalSidebar ? () => setMobilePortalDrawerOpen(true) : undefined
        }
      />
      <PWAStatusAndUpdateBanner />

      {examLaunchError && (
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-4">
          <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200 text-xs sm:text-sm font-semibold flex items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span>{examLaunchError}</span>
            </div>
            <button
              type="button"
              onClick={() => setExamLaunchError(null)}
              className="p-1 rounded-lg hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 cursor-pointer shrink-0"
              aria-label="Dismiss error"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {showPortalSidebar ? (
        <div className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 pt-5 sm:pt-7 flex items-start gap-6">
          <PortalSidebar
            mobileDrawerOpen={mobilePortalDrawerOpen}
            onCloseMobileDrawer={() => setMobilePortalDrawerOpen(false)}
          />
          <main className={`flex-1 min-w-0 ${hideMobileBottomNav ? '' : 'pb-16 md:pb-0'}`}>
            <Suspense fallback={<ScreenLoaderFallback />}>
              {activeScreen === 'dashboard' && <Dashboard />}
              {activeScreen === 'mcq_dashboard' && <McqDashboardView />}
              {activeScreen === 'written_dashboard' && <WrittenDashboardView />}
              {activeScreen === 'tests' && <FullMockExamsView />}
              {activeScreen === 'exam' && <ExamScreen />}
              {activeScreen === 'practice' && <PracticeScreen />}
              {activeScreen === 'previous_year_practice' && <PreviousYearPracticeScreen />}
              {activeScreen === 'result' && <ResultsScreen />}
              {activeScreen === 'subjects' && <SubjectsView />}
              {activeScreen === 'favourites' && <FavouritesView />}
              {activeScreen === 'question_bank' && <QuestionBankView />}
              {activeScreen === 'history' && <HistoryView />}
              {activeScreen === 'study_materials' && <StudyMaterialsView />}
              {activeScreen === 'drafting' && <DraftingView />}
              {activeScreen === 'problem_solution' && <ProblemSolutionView />}
              {activeScreen === 'written_mode' && <WrittenModeView />}
              {activeScreen === 'viva_mode' && <VivaModeView />}
              {activeScreen === 'profile' && <ProfileView />}
              {activeScreen === 'syllabus_progress' && <SyllabusProgressView />}
              {activeScreen === 'leaderboard' && <LeaderboardView />}
              {activeScreen === 'subscription' && <SubscriptionView />}
              {activeScreen === 'notices' && <NoticesView />}
              {activeScreen === 'settings' && <SettingsView />}
              {activeScreen === 'admin' && <AdminPanel />}
            </Suspense>
          </main>
        </div>
      ) : (
        <main className={`flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8 ${hideMobileBottomNav ? '' : 'pb-16 md:pb-0'}`}>
          {activeScreen === 'landing' || isBlockedStudentRoute ? (
            <LandingPage />
          ) : (
            <Suspense fallback={<ScreenLoaderFallback />}>
              {activeScreen === 'dashboard' && <Dashboard />}
              {activeScreen === 'mcq_dashboard' && <McqDashboardView />}
              {activeScreen === 'written_dashboard' && <WrittenDashboardView />}
              {activeScreen === 'tests' && <FullMockExamsView />}
              {activeScreen === 'exam' && <ExamScreen />}
              {activeScreen === 'practice' && <PracticeScreen />}
              {activeScreen === 'previous_year_practice' && <PreviousYearPracticeScreen />}
              {activeScreen === 'result' && <ResultsScreen />}
              {activeScreen === 'subjects' && <SubjectsView />}
              {activeScreen === 'favourites' && <FavouritesView />}
              {activeScreen === 'question_bank' && <QuestionBankView />}
              {activeScreen === 'history' && <HistoryView />}
              {activeScreen === 'study_materials' && <StudyMaterialsView />}
              {activeScreen === 'drafting' && <DraftingView />}
              {activeScreen === 'problem_solution' && <ProblemSolutionView />}
              {activeScreen === 'written_mode' && <WrittenModeView />}
              {activeScreen === 'viva_mode' && <VivaModeView />}
              {activeScreen === 'profile' && <ProfileView />}
              {activeScreen === 'syllabus_progress' && <SyllabusProgressView />}
              {activeScreen === 'leaderboard' && <LeaderboardView />}
              {activeScreen === 'subscription' && <SubscriptionView />}
              {activeScreen === 'notices' && <NoticesView />}
              {activeScreen === 'settings' && <SettingsView />}
              {activeScreen === 'admin_login' && <AdminLoginPage />}
              {activeScreen === 'admin' && <AdminPanel />}
            </Suspense>
          )}
        </main>
      )}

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

      {/* Contact / Privacy / Terms Modal */}
      {showPolicyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-lg w-full p-6 sm:p-8 shadow-2xl border border-slate-100 dark:border-slate-800">
            <h3 className="text-xl font-bold text-[#102A43] dark:text-white mb-3">
              {showPolicyModal === 'contact'
                ? t('যোগাযোগ (Contact)', 'Contact Support')
                : showPolicyModal === 'privacy'
                ? t('গোপনীয়তা নীতি (Privacy Policy)', 'Privacy Policy')
                : t('ব্যবহারের শর্তাবলী (Terms of Service)', 'Terms of Service')}
            </h3>
            {showPolicyModal === 'contact' ? (
              <div className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed space-y-2 mb-6">
                <p>
                  {t(
                    'অ্যাকাউন্ট, পেমেন্ট বা পরীক্ষা সংক্রান্ত যেকোনো সহায়তার জন্য যোগাযোগ করুন:',
                    'For any help regarding your account, subscription, or exams:'
                  )}
                </p>
                <a
                  href="https://wa.me/8801671819027"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 font-bold text-[#102A43] hover:text-[#16877D] dark:text-[#D4AF37] dark:hover:text-teal-300"
                  aria-label="WhatsApp support at +880 1671-819027"
                >
                  <span>WhatsApp: +880 1671-819027</span>
                </a>
                <p>{t('ঢাকা, বাংলাদেশ', 'Dhaka, Bangladesh')}</p>
              </div>
            ) : (
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-6">
                {showPolicyModal === 'privacy'
                  ? language === 'bn'
                    ? 'Sanad Prep BD ব্যবহারকারীদের ব্যক্তিগত গোপনীয়তাকে সর্বোচ্চ গুরুত্ব প্রদান করে। পরীক্ষার ফলাফল, সংরক্ষিত উত্তর এবং একাউন্ট তথ্য সম্পূর্ণ সুরক্ষিত রাখা হয়। আমরা কখনোই কোনো তৃতীয় পক্ষের সাথে শিক্ষার্থীদের ব্যক্তিগত তথ্য শেয়ার বা বিক্রয় করি না।'
                    : 'Sanad Prep BD respects candidate privacy. Exam results, practice attempts, and account information are maintained securely. We do not sell or share student data with unauthorized third parties.'
                  : language === 'bn'
                  ? 'Sanad Prep BD একটি উন্মুক্ত প্রস্তুতিমূলক শিক্ষা সেবা। এই প্ল্যাটফর্মের সকল প্রশ্ন এবং ব্যাখ্যা পরীক্ষার্থীদের ব্যক্তিগত দক্ষতা বৃদ্ধির উদ্দেশ্যে প্রণীত। এটি অফিসিয়াল পরীক্ষার কোনো নিশ্চিত গ্যারান্টি বা সরকারি সনদ নয়।'
                  : 'Sanad Prep BD is an independent educational preparatory service. Practice questions and answers are designed for self-assessment. It does not confer official certification or replace direct Bare Act study.'}
              </p>
            )}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowPolicyModal(null)}
                className="px-5 py-2.5 rounded-xl bg-[#102A43] text-[#D4AF37] font-bold text-xs cursor-pointer"
              >
                {t('বন্ধ করুন', 'Close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Minimal Footer */}
      <footer className={`mt-auto border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-8 text-xs text-slate-500 dark:text-slate-400 transition-colors ${hideMobileBottomNav ? '' : 'pb-24 md:pb-8'}`}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <Logo size="sm" variant="full" language={language} />
            <nav aria-label={t('ফুটার লিংক', 'Footer links')} className="flex flex-wrap items-center gap-5 font-semibold text-slate-600 dark:text-slate-300">
              <button
                type="button"
                onClick={() => setShowPolicyModal('contact')}
                className="hover:text-[#102A43] dark:hover:text-[#D4AF37] cursor-pointer"
              >
                {t('যোগাযোগ', 'Contact')}
              </button>
              <button
                type="button"
                onClick={() => setShowPolicyModal('privacy')}
                className="hover:text-[#102A43] dark:hover:text-[#D4AF37] cursor-pointer"
              >
                {t('গোপনীয়তা নীতি', 'Privacy Policy')}
              </button>
              <button
                type="button"
                onClick={() => setShowPolicyModal('terms')}
                className="hover:text-[#102A43] dark:hover:text-[#D4AF37] cursor-pointer"
              >
                {t('ব্যবহারের শর্তাবলী', 'Terms of Service')}
              </button>
            </nav>
          </div>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3 text-[11px] text-slate-500 dark:text-slate-400">
            <p>© {new Date().getFullYear()} Sanad Prep BD. All rights reserved.</p>
            <p className="text-center sm:text-right max-w-xl">
              {t(
                'আইনগত ঘোষণা: Sanad Prep BD একটি স্বাধীন আইন শিক্ষা ও প্রস্তুতিমূলক প্ল্যাটফর্ম। এটি বাংলাদেশ বার কাউন্সিলের অফিসিয়াল অঙ্গ নয় এবং কোনো সরকারি অনুমোদন দাবি করে না।',
                'Legal Disclaimer: Sanad Prep BD is an independent legal education and preparatory platform. It is not affiliated with or endorsed by the Bangladesh Bar Council.'
              )}
            </p>
          </div>
        </div>
      </footer>

      <MobileBottomNav
        onOpenPortalDrawer={
          showPortalSidebar ? () => setMobilePortalDrawerOpen(true) : undefined
        }
      />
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
        <div className="min-h-screen flex items-center justify-center bg-[#F5F7FA] dark:bg-slate-950 p-4 text-[#243447] dark:text-slate-100">
          <div className="max-w-md w-full bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-lg p-6 sm:p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-extrabold text-[#102A43] dark:text-white">
              অ্যাপ্লিকেশন লোড করতে সমস্যা হয়েছে
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              ব্রাউজার ক্যাশ বা সাময়িক ত্রুটির কারণে পেজটি সঠিকভাবে রেন্ডার করা যায়নি। নিচের বাটনে ক্লিক করে রিলোড করুন।
            </p>
            {this.state.errorMessage && (
              <p className="text-[11px] font-mono text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 rounded-xl p-2.5 break-words text-left">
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
