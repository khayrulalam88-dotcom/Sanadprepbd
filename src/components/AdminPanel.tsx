import React, { useState, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { 
  Users, 
  FileQuestion, 
  Award, 
  CreditCard, 
  ShieldCheck, 
  Plus, 
  Trash2, 
  Edit, 
  CheckCircle, 
  XCircle, 
  Clock, 
  Download,
  AlertTriangle,
  Lock,
  Search,
  Filter,
  Save,
  Check,
  Phone,
  Coins,
  Settings,
  X,
  Calendar,
  Layers,
  Sparkles,
  Smartphone,
  RefreshCw,
  Eye,
  CheckCircle2,
  CalendarDays,
  MessageCircle,
  ExternalLink,
  FileSpreadsheet,
  UserCog,
  Play,
  TrendingUp,
  DollarSign,
  Receipt,
  History,
  Percent,
  Megaphone,
  BookOpen,
  Gift,
  RotateCcw,
  BarChart3
} from 'lucide-react';
import {
  Question,
  QuestionDifficulty,
  QuestionStatus,
  Exam,
  SubscriptionPackage,
  ExamDateConfig,
  AdminExamWithStats,
  AdminExamAttemptSummary,
  MAX_TRIAL_MODEL_TESTS
} from '../types';
import { BulkImportModal } from './BulkImportModal';
import { EditUserModal, EditableUserData } from './EditUserModal';
import { AdminCreateExamModal, type AdminCreateExamModalContext } from './AdminCreateExamModal';
import { UnifiedQuestionBankAdmin, type UnifiedQuestionBankCreatorContext } from './UnifiedQuestionBankAdmin';
import { AdminDiscountsTab } from './AdminDiscountsTab';
import { AdminNoticesTab } from './AdminNoticesTab';
import { AdminContentTab } from './AdminContentTab';
import { AdminComplimentaryTab } from './AdminComplimentaryTab';
import { AdminWrittenVivaTab } from './AdminWrittenVivaTab';
import {
  apiAdminDeleteExam,
  apiAdminFetchExamAttempts,
  apiAdminFetchExams,
  apiAdminFetchTrialModelTests,
  apiAdminRestoreExam,
  apiAdminSaveTrialModelTests
} from '../lib/api';
import { auth, OWNER_ADMIN_EMAIL, isVerifiedOwnerAccount, resolveFrontendOwnerAdminUid } from '../lib/firebase';
import { buildManualQuestionInput } from '../lib/adminQuestionHelpers';
import { buildExamResultsCsv } from '../utils/csvExport';
import { sortPackagesByDisplayOrder } from '../utils/packagePricing';
import {
  getDesignatedFixedModelTests,
  isDesignatedFixedModelTest
} from '../lib/fullMockSelection';
import {
  formatBarCouncilExamDateDhaka,
  formatDhakaDateTimeInputValue,
  formatModelTestScheduledDateDhaka,
  getTodayDateInputDhaka,
  parseDhakaDateTimeInputToIso
} from '../lib/dateTimeDhaka';

export const AdminPanel: React.FC = () => {
  const { 
    language, 
    t, 
    currentUser, 
    switchRole,
    isVerifiedAdmin,
    verifiedSignInProvider,
    loginAsAdminWithGoogle,
    questions, 
    subjectQuestionCounts,
    addQuestion, 
    deleteQuestion, 
    exams, 
    addExam, 
    updateExam,
    softDeleteExam,
    toggleExamStatus,
    generateAndSync30ModelTests,
    setActiveScreen,
    subjects, 
    paymentRequests, 
    approvePaymentRequest, 
    rejectPaymentRequest, 
    paymentSettings,
    updatePaymentSettings,
    supportSettings,
    updateSupportSettings,
    packages,
    adminPackages,
    refreshAdminPackages,
    updatePackage,
    updatePackageDetails,
    examDateConfig,
    updateExamDateConfig,
    subscriptions,
    currentSession,
    isSessionRevoked,
    recoverSession,
    auditLogs,
    examResults,
    adminDashboardStats,
    adminQuestionsState,
    adminQuestionsPageData,
    loadAdminQuestionsPage,
    ensureAdminQuestionPool,
    reloadAdminQuestions,
    syncEdgeQuestionCache
  } = useApp();

  const [isSyncingEdgeCache, setIsSyncingEdgeCache] = useState<boolean>(false);

  const [activeTab, setActiveTab] = useState<'overview' | 'packages' | 'complimentary' | 'discounts' | 'notices' | 'content' | 'written_viva' | 'subscribers' | 'payments' | 'questions' | 'previous_year_bank' | 'exams' | 'sessions' | 'audit'>('overview');

  // 8 Authoritative Admin Overview Metrics (Section 5 Requirement)
  const totalStudents = React.useMemo(() => {
    const studentIds = new Set<string>();
    subscriptions.forEach(s => s.userId && studentIds.add(s.userId));
    paymentRequests.forEach(p => p.userId && studentIds.add(p.userId));
    examResults.forEach(r => r.userId && studentIds.add(r.userId));
    return adminDashboardStats
      ? Math.max(adminDashboardStats.totalStudents, studentIds.size)
      : studentIds.size;
  }, [adminDashboardStats, subscriptions, paymentRequests, examResults]);

  const activeSubscribers = React.useMemo(() => {
    const now = Date.now();
    return subscriptions.filter(s => s.status === 'active' && new Date(s.expiresAt).getTime() > now).length;
  }, [subscriptions]);

  const pendingPayments = React.useMemo(() => {
    return paymentRequests.filter(p => p.status === 'pending').length;
  }, [paymentRequests]);

  const approvedPayments = React.useMemo(() => {
    return paymentRequests.filter(p => p.status === 'approved').length;
  }, [paymentRequests]);

  const rejectedPayments = React.useMemo(() => {
    return paymentRequests.filter(p => p.status === 'rejected').length;
  }, [paymentRequests]);

  const expiredSubscriptions = React.useMemo(() => {
    const now = Date.now();
    return subscriptions.filter(s => s.status === 'expired' || new Date(s.expiresAt).getTime() <= now).length;
  }, [subscriptions]);

  const totalVerifiedRevenue = React.useMemo(() => {
    return paymentRequests
      .filter(p => p.status === 'approved')
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  }, [paymentRequests]);

  const monthlyRevenueReport = React.useMemo(() => {
    const map = new Map<string, {
      monthKey: string;
      totalRevenue: number;
      approvedCount: number;
      bkashAmount: number;
      nagadAmount: number;
      packages: Record<string, number>;
    }>();

    paymentRequests
      .filter(p => p.status === 'approved')
      .forEach(p => {
        const date = p.verifiedAt ? new Date(p.verifiedAt) : new Date(p.requestedAt || Date.now());
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, '0');
        const key = `${y}-${m}`;

        if (!map.has(key)) {
          map.set(key, {
            monthKey: key,
            totalRevenue: 0,
            approvedCount: 0,
            bkashAmount: 0,
            nagadAmount: 0,
            packages: {}
          });
        }

        const entry = map.get(key)!;
        const amount = Number(p.amount) || 0;
        entry.totalRevenue += amount;
        entry.approvedCount += 1;
        if (p.method?.toLowerCase() === 'bkash') {
          entry.bkashAmount += amount;
        } else {
          entry.nagadAmount += amount;
        }
        const pkgName = p.packageNameBn || p.packageNameEn || p.packageId;
        entry.packages[pkgName] = (entry.packages[pkgName] || 0) + 1;
      });

    return Array.from(map.values()).sort((a, b) => b.monthKey.localeCompare(a.monthKey));
  }, [paymentRequests]);

  // Admin Google verification portal state
  const [adminLoginError, setAdminLoginError] = useState<string>('');
  const [adminLoginLoading, setAdminLoginLoading] = useState<boolean>(false);
  
  // Package & Exam Date editing state (Asia/Dhaka)
  const [targetExamDateInput, setTargetExamDateInput] = useState<string>(() =>
    formatDhakaDateTimeInputValue(examDateConfig.targetExamDate)
  );
  const [examPolicyInput, setExamPolicyInput] = useState<'extend_all' | 'new_only'>(examDateConfig.examDatePolicy);
  const [examPassPriceInput, setExamPassPriceInput] = useState<number>(examDateConfig.examPassPrice);
  const [examConfigSaved, setExamConfigSaved] = useState<boolean>(false);

  useEffect(() => {
    setTargetExamDateInput(formatDhakaDateTimeInputValue(examDateConfig.targetExamDate));
    setExamPolicyInput(examDateConfig.examDatePolicy);
    setExamPassPriceInput(examDateConfig.examPassPrice);
  }, [examDateConfig.targetExamDate, examDateConfig.examDatePolicy, examDateConfig.examPassPrice]);

  // New Question Form State
  const [showAddQuestionModal, setShowAddQuestionModal] = useState<boolean>(false);
  const [showBulkImportModal, setShowBulkImportModal] = useState<boolean>(false);
  const [showEditUserModal, setShowEditUserModal] = useState<boolean>(false);
  const [selectedUserToEdit, setSelectedUserToEdit] = useState<EditableUserData | null>(null);
  const [newSubjectId, setNewSubjectId] = useState<string>('sub_cpc');
  const [newQuestionBn, setNewQuestionBn] = useState<string>('');
  const [newQuestionEn, setNewQuestionEn] = useState<string>('');
  const [newOptionsBn, setNewOptionsBn] = useState<string[]>(['', '', '', '']);
  const [newOptionsEn, setNewOptionsEn] = useState<string[]>(['', '', '', '']);
  const [newCorrectOptionIndex, setNewCorrectOptionIndex] = useState<number>(0);
  const [newExplanationBn, setNewExplanationBn] = useState<string>('');
  const [newExplanationEn, setNewExplanationEn] = useState<string>('');
  const [newLegalReference, setNewLegalReference] = useState<string>('');
  const [newDifficulty, setNewDifficulty] = useState<QuestionDifficulty>('medium');
  const [newStatus, setNewStatus] = useState<QuestionStatus>('published');
  const [newIsDemoSample, setNewIsDemoSample] = useState<boolean>(false);

  // Question search & filter (D1 server-backed pagination, 50 per page)
  const [questionSearch, setQuestionSearch] = useState<string>('');
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const ADMIN_PAGE_SIZE = 50;

  // Payment Settings Editing State
  const [editBkash, setEditBkash] = useState<string>(paymentSettings.bkashNumber || '01712607777');
  const [editNagad, setEditNagad] = useState<string>(paymentSettings.nagadNumber || '01712607777');
  const [settingsSavedSuccess, setSettingsSavedSuccess] = useState<boolean>(false);

  // WhatsApp Support Settings State
  const [editWhatsApp, setEditWhatsApp] = useState<string>(supportSettings?.whatsappNumber || '+8801671819027');
  const [editWhatsAppMsg, setEditWhatsAppMsg] = useState<string>(
    supportSettings?.whatsappMessage || 'Hello Sanad Prep BD Support, I need help with my account or subscription.'
  );
  const [supportSavedSuccess, setSupportSavedSuccess] = useState<boolean>(false);

  // Payments verification queue filters
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [paymentSearch, setPaymentSearch] = useState<string>('');
  const [paymentActionError, setPaymentActionError] = useState<string>('');
  const [paymentActionSuccess, setPaymentActionSuccess] = useState<string>('');
  const [processingPaymentId, setProcessingPaymentId] = useState<string | null>(null);
  const [adminActionError, setAdminActionError] = useState<string>('');
  const [adminActionSuccess, setAdminActionSuccess] = useState<string>('');
  const [questionModalError, setQuestionModalError] = useState<string>('');
  const [isSavingQuestion, setIsSavingQuestion] = useState<boolean>(false);
  const effectiveAdminPackages = React.useMemo(
    () => sortPackagesByDisplayOrder(adminPackages.length > 0 ? adminPackages : packages),
    [adminPackages, packages]
  );

  const [savingPackageId, setSavingPackageId] = useState<string | null>(null);
  const [packageDrafts, setPackageDrafts] = useState<Record<string, { price: number; durationDays: number }>>(() => {
    const initial: Record<string, { price: number; durationDays: number }> = {};
    effectiveAdminPackages.forEach(p => {
      initial[p.id] = { price: p.price, durationDays: p.durationDays || 90 };
    });
    return initial;
  });

  // Full Package Details Editor Modal State
  const [editingPackage, setEditingPackage] = useState<SubscriptionPackage | null>(null);
  const [pkgDetailsForm, setPkgDetailsForm] = useState<{
    nameBn: string;
    nameEn: string;
    taglineBn: string;
    taglineEn: string;
    fullDescriptionBn: string;
    fullDescriptionEn: string;
    featuresBnText: string;
    featuresEnText: string;
    badgeBn: string;
    badgeEn: string;
    displayOrder: number;
    price: number;
    durationDays: number;
    isActive: boolean;
    popular: boolean;
  } | null>(null);
  const [savingPackageDetails, setSavingPackageDetails] = useState<boolean>(false);
  const [pkgDetailsError, setPkgDetailsError] = useState<string>('');

  useEffect(() => {
    setPackageDrafts(prev => {
      const next: Record<string, { price: number; durationDays: number }> = { ...prev };
      effectiveAdminPackages.forEach(p => {
        next[p.id] = { price: p.price, durationDays: p.durationDays || 90 };
      });
      return next;
    });
  }, [effectiveAdminPackages]);

  // Subscribers filter
  const [subscriberFilter, setSubscriberFilter] = useState<'all' | 'active' | 'expired'>('all');
  const [subscriberSearch, setSubscriberSearch] = useState<string>('');

  // Exam Management filters, stats, edit & 72h Trial Model Tests selector
  const [examFilter, setExamFilter] = useState<'all' | 'active' | 'inactive' | 'trash'>('all');
  const [examSearch, setExamSearch] = useState<string>('');
  const [editingExamDateId, setEditingExamDateId] = useState<string | null>(null);
  const [scheduledDateInput, setScheduledDateInput] = useState<string>('');
  const [pendingDeleteExam, setPendingDeleteExam] = useState<Exam | null>(null);
  const [deletingExam, setDeletingExam] = useState<boolean>(false);
  const [pendingPermanentDeleteExam, setPendingPermanentDeleteExam] = useState<Exam | null>(null);
  const [permDeletingExam, setPermDeletingExam] = useState<boolean>(false);
  const [editingExam, setEditingExam] = useState<Exam | null>(null);

  const [adminExamsList, setAdminExamsList] = useState<AdminExamWithStats[]>([]);
  const [loadingAdminExams, setLoadingAdminExams] = useState<boolean>(false);
  const [trialSelectedIds, setTrialSelectedIds] = useState<string[]>([]);
  const [savingTrialSelection, setSavingTrialSelection] = useState<boolean>(false);
  const [trialSelectionBanner, setTrialSelectionBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [attemptsModalExam, setAttemptsModalExam] = useState<AdminExamWithStats | null>(null);
  const [attemptsList, setAttemptsList] = useState<AdminExamAttemptSummary[]>([]);
  const [loadingAttempts, setLoadingAttempts] = useState<boolean>(false);

  // Admin Question Bank Exam Creator states
  const [showAdminCreateExamModal, setShowAdminCreateExamModal] = useState<boolean>(false);
  const [adminSelectedQuestionIds, setAdminSelectedQuestionIds] = useState<string[]>([]);
  const [adminCreateExamContext, setAdminCreateExamContext] = useState<AdminCreateExamModalContext | undefined>(undefined);
  const [adminCheckedQuestions, setAdminCheckedQuestions] = useState<Set<string>>(new Set());

  // Rejection modal
  const [rejectingPaymentId, setRejectingPaymentId] = useState<string | null>(null);
  const [rejectionReasonInput, setRejectionReasonInput] = useState<string>('ভুল ট্রানজাকশন আইডি অথবা টাকা পৌঁছায়নি');

  const isAdmin = currentUser.role === 'admin';
  const isQuestionManager = currentUser.role === 'question_manager' || isAdmin;

  // Save Exam Date Config (optional / announcement-based, Asia/Dhaka)
  const handleSaveExamDateConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminActionError('');
    setAdminActionSuccess('');
    setExamConfigSaved(false);
    let formattedIso = '';
    try {
      formattedIso = parseDhakaDateTimeInputToIso(targetExamDateInput);
    } catch {
      setAdminActionError(t('সঠিক পরীক্ষার তারিখ নির্বাচন করুন।', 'Please provide a valid target exam date.'));
      return;
    }
    const res = await updateExamDateConfig({
      targetExamDate: formattedIso,
      examDatePolicy: examPolicyInput,
      examPassPrice: Number(examPassPriceInput)
    });
    if (!res.success) {
      setAdminActionError(res.error || t('পরীক্ষার তারিখ কনফিগ সেভ ব্যর্থ হয়েছে।', 'Failed to save exam date configuration.'));
      return;
    }
    setExamConfigSaved(true);
    setAdminActionSuccess(
      formattedIso
        ? t('পরীক্ষার তারিখ ও নীতি সফলভাবে সংরক্ষিত হয়েছে।', 'Exam date configuration saved.')
        : t('পরীক্ষার তারিখ অঘোষিত হিসেবে সংরক্ষিত হয়েছে।', 'Bar Council exam date cleared (unannounced).')
    );
    setTimeout(() => setExamConfigSaved(false), 3000);
  };

  const handleClearExamDateConfig = async () => {
    setAdminActionError('');
    setAdminActionSuccess('');
    setExamConfigSaved(false);
    const res = await updateExamDateConfig({
      targetExamDate: '',
      examDatePolicy: examPolicyInput,
      examPassPrice: Number(examPassPriceInput)
    });
    if (!res.success) {
      setAdminActionError(res.error || t('পরীক্ষার তারিখ মুছে ফেলা যায়নি।', 'Failed to clear exam date.'));
      return;
    }
    setTargetExamDateInput('');
    setExamConfigSaved(true);
    setAdminActionSuccess(
      t('বার কাউন্সিল পরীক্ষার তারিখ মুছে ফেলা হয়েছে (অঘোষিত)।', 'Bar Council exam date cleared (unannounced).')
    );
    setTimeout(() => setExamConfigSaved(false), 3000);
  };

  // Handle saving payment numbers
  const handleSavePaymentSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminActionError('');
    setAdminActionSuccess('');
    setSettingsSavedSuccess(false);
    const res = await updatePaymentSettings({
      bkashNumber: editBkash.trim() || '01712607777',
      nagadNumber: editNagad.trim() || '01712607777'
    });
    if (!res.success) {
      setAdminActionError(res.error || t('পেমেন্ট নম্বর সংরক্ষণ ব্যর্থ হয়েছে।', 'Failed to save payment settings.'));
      return;
    }
    setSettingsSavedSuccess(true);
    setAdminActionSuccess(t('পেমেন্ট নম্বর সফলভাবে আপডেট হয়েছে।', 'Payment settings updated.'));
    setTimeout(() => {
      setSettingsSavedSuccess(false);
    }, 3000);
  };

  // Handle saving WhatsApp Support settings
  const handleSaveSupportSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminActionError('');
    setAdminActionSuccess('');
    setSupportSavedSuccess(false);
    const res = await updateSupportSettings({
      whatsappNumber: editWhatsApp.trim() || '+8801671819027',
      whatsappMessage: editWhatsAppMsg.trim() || 'Hello Sanad Prep BD Support, I need help with my account or subscription.'
    });
    if (!res.success) {
      setAdminActionError(res.error || t('সাপোর্ট সেটিংস সংরক্ষণ ব্যর্থ হয়েছে।', 'Failed to save support settings.'));
      return;
    }
    setSupportSavedSuccess(true);
    setAdminActionSuccess(t('হোয়াটসঅ্যাপ সাপোর্ট সেটিংস আপডেট হয়েছে।', 'Support settings updated.'));
    setTimeout(() => {
      setSupportSavedSuccess(false);
    }, 3000);
  };

  // Payment approval with double-submit guard & D1 recovery support
  const handleApprovePayment = async (id: string) => {
    if (processingPaymentId) return;
    setPaymentActionError('');
    setPaymentActionSuccess('');
    setProcessingPaymentId(id);
    try {
      const res = await approvePaymentRequest(id);
      if (!res.success) {
        setPaymentActionError(res.error || 'Approval failed');
        return;
      }
      setPaymentActionSuccess(
        res.recovered
          ? t('পেমেন্ট অনুমোদন পুনরুদ্ধার ও সিঙ্ক সফল হয়েছে।', 'Payment approval recovered and synced successfully.')
          : t('পেমেন্ট সফলভাবে অনুমোদিত ও সাবস্ক্রিপশন সক্রিয় হয়েছে।', 'Payment approved and subscription activated.')
      );
    } finally {
      setProcessingPaymentId(null);
    }
  };

  // Package save handler
  const handleSavePackage = async (pkg: SubscriptionPackage) => {
    const draft = packageDrafts[pkg.id] || { price: pkg.price, durationDays: pkg.durationDays || 90 };
    setAdminActionError('');
    setAdminActionSuccess('');
    setSavingPackageId(pkg.id);
    try {
      const res = await updatePackage({
        id: pkg.id,
        price: Number(draft.price),
        ...(pkg.validityType === 'days' ? { durationDays: Number(draft.durationDays) } : {})
      });
      if (!res.success) {
        setAdminActionError(res.error || t('প্যাকেজ আপডেট ব্যর্থ হয়েছে।', 'Failed to update package.'));
        return;
      }
      setAdminActionSuccess(t(`প্যাকেজ (${pkg.nameBn}) সফলভাবে আপডেট হয়েছে।`, `Package "${pkg.nameEn}" updated.`));
    } finally {
      setSavingPackageId(null);
    }
  };

  const openPackageDetailsEditor = (pkg: SubscriptionPackage) => {
    setEditingPackage(pkg);
    setPkgDetailsError('');
    setPkgDetailsForm({
      nameBn: pkg.nameBn || '',
      nameEn: pkg.nameEn || '',
      taglineBn: pkg.taglineBn || '',
      taglineEn: pkg.taglineEn || '',
      fullDescriptionBn: pkg.fullDescriptionBn || '',
      fullDescriptionEn: pkg.fullDescriptionEn || '',
      featuresBnText: (pkg.featuresBn || []).join('\n'),
      featuresEnText: (pkg.featuresEn || []).join('\n'),
      badgeBn: pkg.badgeBn || '',
      badgeEn: pkg.badgeEn || '',
      displayOrder: pkg.displayOrder ?? 1,
      price: pkg.price,
      durationDays: pkg.durationDays || 30,
      isActive: Boolean(pkg.isActive),
      popular: Boolean(pkg.popular)
    });
  };

  const handleSavePackageDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPackage || !pkgDetailsForm || savingPackageDetails) return;
    setPkgDetailsError('');
    setAdminActionError('');
    setAdminActionSuccess('');
    setSavingPackageDetails(true);
    try {
      const res = await updatePackageDetails(editingPackage.id, {
        nameBn: pkgDetailsForm.nameBn.trim(),
        nameEn: pkgDetailsForm.nameEn.trim(),
        taglineBn: pkgDetailsForm.taglineBn.trim(),
        taglineEn: pkgDetailsForm.taglineEn.trim(),
        fullDescriptionBn: pkgDetailsForm.fullDescriptionBn.trim(),
        fullDescriptionEn: pkgDetailsForm.fullDescriptionEn.trim(),
        featuresBn: pkgDetailsForm.featuresBnText
          .split('\n')
          .map(s => s.trim())
          .filter(Boolean),
        featuresEn: pkgDetailsForm.featuresEnText
          .split('\n')
          .map(s => s.trim())
          .filter(Boolean),
        badgeBn: pkgDetailsForm.badgeBn.trim(),
        badgeEn: pkgDetailsForm.badgeEn.trim(),
        displayOrder: Number(pkgDetailsForm.displayOrder) || 1,
        price: Number(pkgDetailsForm.price),
        ...(editingPackage.validityType === 'days'
          ? { durationDays: Number(pkgDetailsForm.durationDays) }
          : {}),
        isActive: pkgDetailsForm.isActive,
        popular: pkgDetailsForm.popular
      });
      if (!res.success) {
        setPkgDetailsError(res.error || t('প্যাকেজের বিস্তারিত আপডেট ব্যর্থ হয়েছে।', 'Failed to update package details.'));
        return;
      }
      setAdminActionSuccess(
        t(
          `প্যাকেজ "${pkgDetailsForm.nameBn}" এর নাম ও বিবরণ সফলভাবে আপডেট হয়েছে।`,
          `Updated details for "${pkgDetailsForm.nameEn}".`
        )
      );
      setEditingPackage(null);
      setPkgDetailsForm(null);
    } finally {
      setSavingPackageDetails(false);
    }
  };

  // Question form submit
  const handleCreateQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingQuestion) return;
    setQuestionModalError('');
    if (!newQuestionBn.trim() || !newOptionsBn[0].trim()) {
      setQuestionModalError(t('অনুগ্রহ করে প্রশ্নের বিবরণ ও অপশনসমূহ পূরণ করুন', 'Please provide question text and options'));
      return;
    }

    setIsSavingQuestion(true);
    try {
      const questionPayload = buildManualQuestionInput({
        subjectId: newSubjectId,
        questionBn: newQuestionBn,
        questionEn: newQuestionEn || newQuestionBn,
        optionsBn: newOptionsBn,
        optionsEn: newOptionsEn[0] ? newOptionsEn : newOptionsBn,
        correctOptionIndex: newCorrectOptionIndex,
        explanationBn: newExplanationBn,
        explanationEn: newExplanationEn || newExplanationBn,
        legalReference: newLegalReference,
        difficulty: newDifficulty,
        status: newStatus,
        isDemoSample: newIsDemoSample
      });
      const res = await addQuestion(questionPayload);

      if (!res.success) {
        setQuestionModalError(res.error || t('প্রশ্ন সংরক্ষণ ব্যর্থ হয়েছে।', 'Failed to save question.'));
        return;
      }

      // Reset form only on authoritative backend success
      setNewQuestionBn('');
      setNewQuestionEn('');
      setNewOptionsBn(['', '', '', '']);
      setNewOptionsEn(['', '', '', '']);
      setNewExplanationBn('');
      setNewExplanationEn('');
      setNewLegalReference('');
      setNewIsDemoSample(false);
      setShowAddQuestionModal(false);
      setAdminActionSuccess(t('নতুন প্রশ্ন সফলভাবে ডাটাবেজে সংরক্ষিত হয়েছে।', 'Question saved to backend.'));
    } finally {
      setIsSavingQuestion(false);
    }
  };

  // Debounced server-backed D1 filter/search for Admin Question Bank
  useEffect(() => {
    if (!isLoggedInOrReady()) return;
    if (activeTab !== 'questions') return;
    if (
      subjectFilter === adminQuestionsPageData.subjectId &&
      questionSearch === adminQuestionsPageData.search
    ) {
      return;
    }
    const timer = setTimeout(() => {
      void loadAdminQuestionsPage({
        subjectId: subjectFilter,
        search: questionSearch,
        limit: ADMIN_PAGE_SIZE,
        offset: 0
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [
    activeTab,
    subjectFilter,
    questionSearch,
    adminQuestionsPageData.subjectId,
    adminQuestionsPageData.search,
    loadAdminQuestionsPage,
    currentUser.uid,
    currentUser.role
  ]);

  const loadAdminExamControls = React.useCallback(async () => {
    setLoadingAdminExams(true);
    try {
      const [examsRes, trialRes] = await Promise.all([
        apiAdminFetchExams(),
        apiAdminFetchTrialModelTests()
      ]);
      if (examsRes.ok && examsRes.data?.exams) {
        setAdminExamsList(examsRes.data.exams);
      }
      if (trialRes.ok && trialRes.data?.config) {
        setTrialSelectedIds(trialRes.data.config.examIds || []);
      }
    } finally {
      setLoadingAdminExams(false);
    }
  }, []);

  useEffect(() => {
    if (!isLoggedInOrReady()) return;
    if (activeTab !== 'exams') return;
    void loadAdminExamControls();
  }, [activeTab, loadAdminExamControls, currentUser.uid, currentUser.role]);

  const mergedAdminExams = React.useMemo<AdminExamWithStats[]>(() => {
    if (adminExamsList.length === 0) return exams;
    const statsById = new Map(adminExamsList.map(e => [e.id, e]));
    const out: AdminExamWithStats[] = [];
    const seen = new Set<string>();
    for (const ex of adminExamsList) {
      out.push(ex);
      seen.add(ex.id);
    }
    for (const ex of exams) {
      if (!seen.has(ex.id)) {
        out.push(statsById.get(ex.id) || ex);
      }
    }
    return out;
  }, [adminExamsList, exams]);

  const handleToggleTrialExamId = (examId: string) => {
    setTrialSelectionBanner(null);
    setTrialSelectedIds(prev => {
      if (prev.includes(examId)) {
        return prev.filter(id => id !== examId);
      }
      if (prev.length >= MAX_TRIAL_MODEL_TESTS) {
        setTrialSelectionBanner({
          type: 'err',
          text: t(
            `৭২ ঘণ্টার ফ্রি ট্রায়ালের জন্য সর্বোচ্চ ${MAX_TRIAL_MODEL_TESTS}টি মডেল টেস্ট নির্বাচন করা যাবে।`,
            `Maximum ${MAX_TRIAL_MODEL_TESTS} Model Tests can be selected for the 72-Hour Free Trial.`
          )
        });
        return prev;
      }
      return [...prev, examId];
    });
  };

  const handleSaveTrialModelTests = async () => {
    if (savingTrialSelection) return;
    setSavingTrialSelection(true);
    setTrialSelectionBanner(null);
    try {
      const res = await apiAdminSaveTrialModelTests(trialSelectedIds);
      if (!res.ok || !res.data?.success) {
        setTrialSelectionBanner({
          type: 'err',
          text: res.message || t('ট্রায়াল মডেল টেস্ট সংরক্ষণ করা যায়নি।', 'Failed to save Trial Model Tests.')
        });
        return;
      }
      setTrialSelectedIds(res.data.config.examIds || []);
      setTrialSelectionBanner({
        type: 'ok',
        text: t(
          `৭২ ঘণ্টার ফ্রি ট্রায়ালে ${res.data.config.examIds.length}টি মডেল টেস্ট সফলভাবে সংরক্ষিত হয়েছে।`,
          `Saved ${res.data.config.examIds.length} Model Test(s) for 72-Hour Free Trial.`
        )
      });
    } finally {
      setSavingTrialSelection(false);
    }
  };

  const handleOpenAttemptsModal = async (exam: AdminExamWithStats) => {
    setAttemptsModalExam(exam);
    setAttemptsList([]);
    setLoadingAttempts(true);
    try {
      const res = await apiAdminFetchExamAttempts(exam.id);
      if (res.ok && res.data?.attempts) {
        setAttemptsList(res.data.attempts);
      }
    } finally {
      setLoadingAttempts(false);
    }
  };

  function isLoggedInOrReady(): boolean {
    const uid = resolveFrontendOwnerAdminUid();
    return Boolean(
      auth?.currentUser &&
        uid &&
        isVerifiedOwnerAccount({
          uid: auth.currentUser.uid,
          email: auth.currentUser.email,
          emailVerified: auth.currentUser.emailVerified,
          signInProvider: verifiedSignInProvider
        }) &&
        currentUser.uid === uid
    );
  }

  // Server-paginated D1 question list
  const filteredQuestions = adminQuestionsPageData.questions;
  const currentAdminPage = Math.floor((adminQuestionsPageData.offset || 0) / ADMIN_PAGE_SIZE) + 1;
  const totalAdminPages = Math.max(1, Math.ceil((adminQuestionsPageData.total || 0) / ADMIN_PAGE_SIZE));

  // Filter payments
  const filteredPayments = paymentRequests.filter(req => {
    const matchesStatus = paymentFilter === 'all' || req.status === paymentFilter;
    const matchesSearch = paymentSearch === '' ||
      req.studentName.toLowerCase().includes(paymentSearch.toLowerCase()) ||
      req.studentPhone.toLowerCase().includes(paymentSearch.toLowerCase()) ||
      req.senderNumber.toLowerCase().includes(paymentSearch.toLowerCase()) ||
      req.transactionId.toLowerCase().includes(paymentSearch.toLowerCase());
    return matchesStatus && matchesSearch;
  });

  // Filter subscribers
  const filteredSubscribers = subscriptions.filter(sub => {
    const isExpired = new Date(sub.expiresAt).getTime() <= Date.now();
    const effectiveStatus = isExpired ? 'expired' : sub.status;
    const matchesStatus = subscriberFilter === 'all' || effectiveStatus === subscriberFilter;
    const matchesSearch = subscriberSearch === '' ||
      sub.studentName.toLowerCase().includes(subscriberSearch.toLowerCase()) ||
      sub.studentPhone.toLowerCase().includes(subscriberSearch.toLowerCase()) ||
      sub.transactionId.toLowerCase().includes(subscriberSearch.toLowerCase()) ||
      sub.packageNameEn.toLowerCase().includes(subscriberSearch.toLowerCase());
    return matchesStatus && matchesSearch;
  });

  // Export report to CSV (RFC-4180 escaped + spreadsheet formula injection hardened + Blob download)
  const handleExportCSV = () => {
    const csvContent = buildExamResultsCsv(examResults);
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', blobUrl);
    link.setAttribute('download', `bar_council_exam_results_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  };

  const handleConfirmReject = async () => {
    if (!rejectingPaymentId || processingPaymentId) return;
    const targetId = rejectingPaymentId;
    setPaymentActionError('');
    setPaymentActionSuccess('');
    setProcessingPaymentId(targetId);
    try {
      const res = await rejectPaymentRequest(targetId, rejectionReasonInput);
      if (!res.success) {
        setPaymentActionError(res.error || 'Rejection failed');
      } else {
        setPaymentActionSuccess(
          t('পেমেন্ট রিকোয়েস্ট বাতিল হিসেবে সংরক্ষিত হয়েছে।', 'Payment request rejected.')
        );
      }
      setRejectingPaymentId(null);
    } finally {
      setProcessingPaymentId(null);
    }
  };

  const handleAdminGoogleVerify = async () => {
    if (adminLoginLoading) return;
    setAdminLoginError('');
    setAdminLoginLoading(true);
    try {
      const res = await loginAsAdminWithGoogle();
      if (!res.success) {
        setAdminLoginError(
          res.error ||
            'This admin panel and question manager are strictly restricted to the verified Super Administrator. Access is forbidden for other accounts.'
        );
        return;
      }
      switchRole('admin');
    } finally {
      setAdminLoginLoading(false);
    }
  };

  const handleAdminLogout = () => {
    switchRole('student');
  };

  // Access Control: Requires verified Firebase Super Admin claims AND server-side /api/admin/verify confirmation
  const hasRealFirebaseAuth = Boolean(auth?.currentUser);
  const effectiveOwnerAdminUid = resolveFrontendOwnerAdminUid();
  const isOwnerAuthenticated =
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
    currentUser.uid === effectiveOwnerAdminUid &&
    isVerifiedAdmin;

  if (!isOwnerAuthenticated) {
    return (
      <div className="max-w-md mx-auto py-16 px-4 text-center">
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xl p-8 space-y-4">
          <div className="w-16 h-16 rounded-2xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800/60 mx-auto flex items-center justify-center shadow-xs">
            <Lock className="w-8 h-8" />
          </div>
          <p className="text-[11px] font-bold tracking-wider uppercase tabular-nums text-rose-700 dark:text-rose-400">
            403 • Access Restricted
          </p>
          <h2 className="text-xl font-black text-slate-900 dark:text-slate-100 mt-2">
            {t('অননুমোদিত প্রবেশাধিকার', 'Access Restricted')}
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            This admin panel and question manager are strictly restricted to the verified Super Administrator. Access is forbidden for other accounts.
          </p>
          {language === 'bn' && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              এই প্রশাসনিক প্যানেল ও প্রশ্ন ব্যবস্থাপনা শুধুমাত্র প্রধান প্রশাসকের যাচাইকৃত অ্যাকাউন্টের জন্য সংরক্ষিত। অন্যান্য শিক্ষার্থী বা পরীক্ষার্থীদের জন্য এই অংশে প্রবেশের অনুমতি নেই।
            </p>
          )}
          {adminLoginError && (
            <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 text-xs font-semibold text-left">
              {adminLoginError}
            </div>
          )}
          <div className="pt-2 space-y-2">
            <button
              type="button"
              onClick={handleAdminGoogleVerify}
              disabled={adminLoginLoading}
              className="w-full min-h-[42px] py-3 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs transition cursor-pointer shadow-sm disabled:opacity-60"
            >
              {adminLoginLoading ? t('যাচাই করা হচ্ছে...', 'Verifying...') : 'Verify Super Admin via Google'}
            </button>
            <button
              type="button"
              onClick={() => setActiveScreen('dashboard')}
              className="w-full min-h-[40px] py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs transition cursor-pointer"
            >
              Return to Student Dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }

  // If super admin switched temporarily to student view, require Google re-verification to re-enter Admin Mode
  if (!isAdmin && !isQuestionManager) {
    return (
      <div className="max-w-md mx-auto py-12 px-4">
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden p-8 space-y-6">
          <div className="text-center space-y-3">
            <div className="w-16 h-16 rounded-2xl bg-[#102A43] text-[#D4AF37] border-2 border-[#D4AF37]/40 mx-auto flex items-center justify-center shadow-md">
              <Lock className="w-8 h-8" />
            </div>
            <div>
              <p className="text-[11px] font-bold tracking-wider uppercase text-[#B48A1E] dark:text-[#D4AF37]">
                Sanad Prep BD Admin Portal
              </p>
              <h2 className="text-2xl font-black text-slate-900 dark:text-slate-100 mt-2">
                {t('প্রশাসনিক নিয়ন্ত্রণ কেন্দ্র', 'Admin Control Portal')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {t('স্বাগতম মো: খাইরুল আলম। অ্যাডমিন প্যানেলে প্রবেশ করতে গুগল দিয়ে প্রধান প্রশাসকের অ্যাকাউন্ট যাচাই করুন।', 'Welcome Khayrul Alam. Please verify via Google Sign-In to enter Admin Mode.')}
              </p>
            </div>
          </div>

          {adminLoginError && (
            <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span>{adminLoginError}</span>
            </div>
          )}

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handleAdminGoogleVerify}
              disabled={adminLoginLoading}
              className="w-full min-h-[42px] py-3 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs transition flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:opacity-50"
            >
              <ShieldCheck className="w-4 h-4 text-[#D4AF37]" />
              <span>{adminLoginLoading ? t('যাচাই করা হচ্ছে...', 'Verifying...') : 'Verify Super Admin via Google'}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveScreen('dashboard')}
              className="w-full min-h-[40px] py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs transition cursor-pointer"
            >
              Return to Student Dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-16">
      
      {/* Top Banner */}
      <div className="bg-[#102A43] text-white rounded-3xl p-6 sm:p-8 shadow-sm border border-[#243B53] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#D4AF37] mb-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>Sanad Prep BD · {t('প্রশাসনিক ও সাবস্ক্রিপশন নিয়ন্ত্রণ কেন্দ্র', 'Administrative & Subscription Control Panel')}</span>
          </p>
          <h1 className="text-xl sm:text-2xl font-black text-white">
            {isAdmin ? t('সুপার অ্যাডমিন ড্যাশবোর্ড', 'Sanad Prep BD Super Admin Panel') : t('প্রশ্ন ব্যবস্থাপক প্যানেল', 'Question Manager Panel')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 mt-1">
            {t(`লগইনকৃত ভূমিকা: ${currentUser.role.replace('_', ' ').toUpperCase()} (${currentUser.name})`, `Active Role: ${currentUser.role.replace('_', ' ').toUpperCase()} (${currentUser.name})`)}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={handleAdminLogout}
            className="min-h-[38px] px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition flex items-center gap-1.5 border border-slate-600 cursor-pointer"
            title="Log out to Student View"
          >
            <span>{t('লগআউট', 'Logout')}</span>
          </button>

          {isAdmin && (
            <button
              onClick={handleExportCSV}
              className="min-h-[38px] px-4 py-2 rounded-xl bg-[#243B53] hover:bg-[#1A365D] text-[#D4AF37] text-xs font-bold transition flex items-center gap-1.5 border border-slate-600 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>{t('ফলাফল CSV ডাউনলোড', 'Export Results CSV')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Tabs Navigation */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2 overflow-x-auto">
        <button
          onClick={() => setActiveTab('overview')}
          className={`min-h-[38px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition whitespace-nowrap cursor-pointer ${
            activeTab === 'overview' ? 'bg-[#102A43] dark:bg-[#D4AF37] text-white dark:text-[#102A43] shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          {t('পরিসংখ্যান', 'Overview')}
        </button>

        {isAdmin && (
          <button
            onClick={() => {
              setActiveTab('packages');
              void refreshAdminPackages();
            }}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'packages' ? 'bg-[#102A43] dark:bg-[#D4AF37] text-white dark:text-[#102A43] shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Layers className="w-4 h-4" />
            <span>{t('প্যাকেজ ও পরীক্ষার তারিখ', 'Packages & Exam Date')}</span>
          </button>
        )}

        {isAdmin && (
          <button
            onClick={() => {
              setActiveTab('complimentary');
              void refreshAdminPackages();
            }}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'complimentary' ? 'bg-[#102A43] dark:bg-[#D4AF37] text-white dark:text-[#102A43] shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Gift className="w-4 h-4" />
            <span>{t('কমপ্লিমেন্টারি এক্সেস', 'Complimentary Access')}</span>
          </button>
        )}

        {isAdmin && (
          <button
            onClick={() => {
              setActiveTab('discounts');
              void refreshAdminPackages();
            }}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'discounts' ? 'bg-[#102A43] dark:bg-[#D4AF37] text-white dark:text-[#102A43] shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Percent className="w-4 h-4" />
            <span>{t('প্যাকেজ ডিসকাউন্ট', 'Discounts')}</span>
          </button>
        )}

        {isAdmin && (
          <button
            onClick={() => setActiveTab('notices')}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'notices' ? 'bg-[#102A43] dark:bg-[#D4AF37] text-white dark:text-[#102A43] shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Megaphone className="w-4 h-4" />
            <span>{t('নোটিশ ও ঘোষণা', 'Notices')}</span>
          </button>
        )}

        {isAdmin && (
          <button
            onClick={() => setActiveTab('content')}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'content' ? 'bg-[#102A43] dark:bg-[#D4AF37] text-white dark:text-[#102A43] shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            <span>{t('কন্টেন্ট ও Pure CSV', 'Content & Pure CSV')}</span>
          </button>
        )}

        {isAdmin && (
          <button
            onClick={() => setActiveTab('written_viva')}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'written_viva' ? 'bg-[#102A43] dark:bg-[#D4AF37] text-white dark:text-[#102A43] shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Edit className="w-4 h-4" />
            <span>{t('লিখিত ও ভাইভা', 'Written & Viva')}</span>
          </button>
        )}

        {isAdmin && (
          <button
            onClick={() => setActiveTab('subscribers')}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition whitespace-nowrap flex items-center gap-1.5 tabular-nums cursor-pointer ${
              activeTab === 'subscribers' ? 'bg-[#102A43] dark:bg-[#D4AF37] text-white dark:text-[#102A43] shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>{t('সাবস্ক্রাইবার লেজার', 'Subscribers Ledger')} ({subscriptions.length})</span>
          </button>
        )}

        {isAdmin && (
          <button
            onClick={() => setActiveTab('payments')}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'payments' ? 'bg-[#102A43] dark:bg-[#D4AF37] text-white dark:text-[#102A43] shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <CreditCard className="w-4 h-4" />
            <span>{t('পেমেন্ট যাচাই (bKash/Nagad)', 'Payments')}</span>
            {paymentRequests.filter(p => p.status === 'pending').length > 0 && (
              <span className="text-[11px] font-mono font-bold tabular-nums text-rose-600 dark:text-rose-400">
                ({paymentRequests.filter(p => p.status === 'pending').length})
              </span>
            )}
          </button>
        )}

        {isAdmin && (
          <button
            onClick={() => setActiveTab('sessions')}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'sessions' ? 'bg-[#102A43] dark:bg-[#D4AF37] text-white dark:text-[#102A43] shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Smartphone className="w-4 h-4" />
            <span>{t('সেশন ও একাউন্ট শেয়ারিং রোধ', 'Session Security')}</span>
          </button>
        )}

        {isQuestionManager && (
          <button
            onClick={() => setActiveTab('questions')}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'questions' ? 'bg-[#102A43] dark:bg-[#D4AF37] text-white dark:text-[#102A43] shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <FileQuestion className="w-4 h-4" />
            <span>{t('সমন্বিত প্রশ্ন সম্ভার (Bank)', 'Unified Question Bank')}</span>
          </button>
        )}

        {isQuestionManager && (
          <button
            onClick={() => setActiveTab('exams')}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'exams' ? 'bg-[#102A43] dark:bg-[#D4AF37] text-white dark:text-[#102A43] shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Award className="w-4 h-4" />
            <span>{t('মডেল পরীক্ষা (Exams)', 'Exams')}</span>
          </button>
        )}

        {isAdmin && (
          <button
            onClick={() => setActiveTab('audit')}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'audit' ? 'bg-[#102A43] dark:bg-[#D4AF37] text-white dark:text-[#102A43] shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Clock className="w-4 h-4" />
            <span>{t('অডিট লগ (Audit)', 'Audit Logs')}</span>
          </button>
        )}
      </div>

      {adminActionError && (
        <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 text-xs sm:text-sm font-semibold flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>{adminActionError}</span>
          </span>
          <button
            type="button"
            onClick={() => setAdminActionError('')}
            className="min-h-[32px] min-w-[32px] flex items-center justify-center text-rose-700 dark:text-rose-300 hover:text-rose-900 dark:hover:text-rose-100 font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {adminActionSuccess && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200 text-xs sm:text-sm font-semibold flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{adminActionSuccess}</span>
          </span>
          <button
            type="button"
            onClick={() => setAdminActionSuccess('')}
            className="min-h-[32px] min-w-[32px] flex items-center justify-center text-emerald-700 dark:text-emerald-300 hover:text-emerald-900 dark:hover:text-emerald-100 font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* TAB 1: Overview */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Zero-Trust Firebase Free Spark Security Card */}
          <div className="bg-gradient-to-r from-slate-900 via-[#102A43] to-slate-900 text-white p-6 rounded-3xl border border-[#D4AF37]/30 shadow-lg relative overflow-hidden">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-wider">
                  <span className="text-emerald-400">
                    Cloud Security
                  </span>
                  <span aria-hidden="true" className="text-slate-500">·</span>
                  <span className="text-[#D4AF37]">
                    Zero-Trust Enforced
                  </span>
                </div>
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-[#D4AF37]" />
                  <span>{t('ক্লাউড সিকিউরিটি ও অ্যাডমিন অথরাইজেশন স্ট্যাটাস', 'Cloud Security & Admin Authorization Status')}</span>
                </h3>
                <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
                  {t(
                    'আপনার অ্যাপটি সার্ভার-স্তরের সিকিউরিটি রুলস ও এজ অথেনটিকেশন দ্বারা সুরক্ষিত। সাধারণ কোনো শিক্ষার্থী প্রোফাইল, ব্রাউজার ডাটা বা লোকালস্টোরেজ পরিবর্তন করে অ্যাডমিন হতে পারবে না এবং সাবস্ক্রিপশন চালু করতে পারবে না।',
                    'Your app is secured at the cloud layer with strict server-side security rules. Students cannot escalate privileges or manipulate subscriptions.'
                  )}
                </p>
              </div>

              <div className="bg-slate-800/80 p-4 rounded-2xl border border-slate-700/80 text-xs space-y-1.5 shrink-0">
                <div className="flex items-center justify-between gap-4">
                  <span className="text-slate-400 font-medium">{t('প্রধান অ্যাডমিন ইমেইল:', 'Super Admin Email:')}</span>
                  <span className="font-mono text-emerald-400 font-bold">{OWNER_ADMIN_EMAIL}</span>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <span className="text-slate-400 font-medium">{t('বর্তমান ইউজার UID:', 'Active Account UID:')}</span>
                  <span className="font-mono text-[#D4AF37] font-bold text-[11px] select-all">{currentUser.uid}</span>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <span className="text-slate-400 font-medium">{t('হোস্টিং টার্গেট:', 'Hosting Platform:')}</span>
                  <span className="text-white font-semibold">Cloudflare Pages (Free)</span>
                </div>
              </div>
            </div>
          </div>
          {/* 8 Essential Admin Performance Metrics (Section 5 Requirement) */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            
            {/* Metric 1: Total Students */}
            <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs flex items-center justify-between">
              <div>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-semibold">{t('মোট শিক্ষার্থী', 'Total Students')}</span>
                <p className="text-2xl font-black text-[#102A43] dark:text-slate-100 mt-1 tabular-nums">{totalStudents}</p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#102A43] dark:text-[#D4AF37] flex items-center justify-center shrink-0">
                <Users className="w-5 h-5" />
              </div>
            </div>

            {/* Metric 2: Active Subscribers */}
            <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-emerald-200 dark:border-emerald-800/60 shadow-xs flex items-center justify-between bg-emerald-50/20 dark:bg-emerald-950/20">
              <div>
                <span className="text-xs text-emerald-800 dark:text-emerald-300 font-semibold">{t('সক্রিয় সাবস্ক্রাইবার', 'Active Subscribers')}</span>
                <p className="text-2xl font-black text-emerald-700 dark:text-emerald-400 mt-1 tabular-nums">{activeSubscribers}</p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
            </div>

            {/* Metric 3: Pending Payments */}
            <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-amber-200 dark:border-amber-800/60 shadow-xs flex items-center justify-between bg-amber-50/30 dark:bg-amber-950/20">
              <div>
                <span className="text-xs text-amber-800 dark:text-amber-300 font-semibold">{t('অপেক্ষমান পেমেন্ট', 'Pending Payments')}</span>
                <p className="text-2xl font-black text-amber-600 dark:text-amber-400 mt-1 tabular-nums">{pendingPayments}</p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                <Clock className="w-5 h-5" />
              </div>
            </div>

            {/* Metric 4: Approved Payments */}
            <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-emerald-200 dark:border-emerald-800/60 shadow-xs flex items-center justify-between">
              <div>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-semibold">{t('অনুমোদিত পেমেন্ট', 'Approved Payments')}</span>
                <p className="text-2xl font-black text-emerald-800 dark:text-emerald-400 mt-1 tabular-nums">{approvedPayments}</p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
            </div>

            {/* Metric 5: Rejected Payments */}
            <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-rose-200 dark:border-rose-800/60 shadow-xs flex items-center justify-between bg-rose-50/30 dark:bg-rose-950/20">
              <div>
                <span className="text-xs text-rose-800 dark:text-rose-300 font-semibold">{t('বাতিলকৃত পেমেন্ট', 'Rejected Payments')}</span>
                <p className="text-2xl font-black text-rose-700 dark:text-rose-400 mt-1 tabular-nums">{rejectedPayments}</p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-300 flex items-center justify-center shrink-0">
                <XCircle className="w-5 h-5" />
              </div>
            </div>

            {/* Metric 6: Expired Subscriptions */}
            <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs flex items-center justify-between">
              <div>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-semibold">{t('মেয়াদোত্তীর্ণ সাবস্ক্রিপশন', 'Expired Subscriptions')}</span>
                <p className="text-2xl font-black text-slate-600 dark:text-slate-300 mt-1 tabular-nums">{expiredSubscriptions}</p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center shrink-0">
                <Clock className="w-5 h-5" />
              </div>
            </div>

            {/* Metric 7: Total Verified Revenue */}
            <div className="bg-gradient-to-br from-[#102A43] to-[#243B53] text-white p-5 rounded-2xl border border-[#D4AF37]/40 shadow-xs flex items-center justify-between col-span-2 md:col-span-1">
              <div>
                <span className="text-xs text-[#D4AF37] font-bold">{t('মোট সংগৃহীত রাজস্ব', 'Total Verified Revenue')}</span>
                <p className="text-2xl font-black text-white mt-1 tabular-nums">৳{totalVerifiedRevenue.toLocaleString()}</p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-[#D4AF37]/20 text-[#D4AF37] flex items-center justify-center shrink-0">
                <Coins className="w-5 h-5" />
              </div>
            </div>

            {/* Metric 8: Quick Stats Summary / Active Ratio */}
            <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs flex items-center justify-between col-span-2 md:col-span-1">
              <div>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-semibold">{t('পেইড কনভার্শন অনুপাত', 'Subscribers Ratio')}</span>
                <p className="text-2xl font-black text-[#102A43] dark:text-slate-100 mt-1 tabular-nums">
                  {totalStudents > 0 ? `${Math.round((activeSubscribers / totalStudents) * 100)}%` : '0%'}
                </p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 flex items-center justify-center shrink-0">
                <TrendingUp className="w-5 h-5" />
              </div>
            </div>
          </div>

          {/* Monthly Revenue Report (Section 5 Requirement) */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                  <Receipt className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-slate-900 dark:text-slate-100 text-base">
                    {t('মাসিক রাজস্ব প্রতিবেদন (Monthly Revenue Report)', 'Monthly Verified Revenue Report')}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t('অনুমোদিত পেমেন্ট ও প্যাকেজভিত্তিক আয়ের মাসিক পরিসংখ্যান', 'Month-by-month verified revenue & package breakdowns')}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs font-mono tabular-nums font-bold text-[#102A43] dark:text-[#D4AF37]">
                  {t('সর্বমোট রাজস্ব:', 'Total:')} ৳{totalVerifiedRevenue.toLocaleString()}
                </span>
              </div>
            </div>

            {monthlyRevenueReport.length === 0 ? (
              <div className="py-8 text-center text-slate-400 dark:text-slate-500 text-xs">
                {t('কোনো অনুমোদিত পেমেন্ট রেকর্ড নেই। নতুন পেমেন্ট অনুমোদনের পর এখানে স্বয়ংক্রিয়ভাবে মাসিক প্রতিবেদন প্রদর্শিত হবে।', 'No approved payment records yet.')}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 font-bold uppercase text-[11px] border-b border-slate-200 dark:border-slate-700">
                    <tr>
                      <th className="p-3">{t('মাস (Month)', 'Month')}</th>
                      <th className="p-3">{t('মোট রাজস্ব (Revenue)', 'Total Revenue')}</th>
                      <th className="p-3">{t('অনুমোদিত লেনদেন', 'Approved Count')}</th>
                      <th className="p-3">{t('বিকাশ (bKash)', 'bKash')}</th>
                      <th className="p-3">{t('নগদ (Nagad)', 'Nagad')}</th>
                      <th className="p-3">{t('প্যাকেজ বিস্তার', 'Packages')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {monthlyRevenueReport.map((m) => (
                      <tr key={m.monthKey} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition">
                        <td className="p-3 font-mono font-bold text-[#102A43] dark:text-slate-100">
                          {m.monthKey}
                        </td>
                        <td className="p-3 font-mono font-black text-emerald-700 dark:text-emerald-400 text-sm">
                          ৳{m.totalRevenue.toLocaleString()}
                        </td>
                        <td className="p-3">
                          <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono font-bold text-slate-800 dark:text-slate-200">
                            {m.approvedCount} টি
                          </span>
                        </td>
                        <td className="p-3 font-mono text-slate-600 dark:text-slate-300">
                          ৳{m.bkashAmount.toLocaleString()}
                        </td>
                        <td className="p-3 font-mono text-slate-600 dark:text-slate-300">
                          ৳{m.nagadAmount.toLocaleString()}
                        </td>
                        <td className="p-3">
                          <div className="flex flex-wrap gap-1">
                            {Object.entries(m.packages).map(([pkg, cnt]) => (
                              <span key={pkg} className="px-2 py-0.5 bg-slate-100 dark:bg-slate-800 rounded text-[10px] text-slate-700 dark:text-slate-300 font-medium">
                                {pkg}: <strong>{cnt}</strong>
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Quick Target Exam Date Card */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-[#D4AF37]/50 p-6 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2 mb-1 text-xs">
                <span className="font-bold uppercase tracking-wider text-[#B48A1E] dark:text-[#D4AF37]">
                  Target Exam Schedule
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                  Timezone: {examDateConfig.timezone}
                </span>
              </div>
              <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg tabular-nums">
                {formatBarCouncilExamDateDhaka(examDateConfig.targetExamDate, language, true) ||
                  t('বার কাউন্সিল পরীক্ষার তারিখ এখনো ঘোষণা হয়নি', 'Bar Council exam date has not been announced yet')}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                {t('পলিসি:', 'Policy:')} {examDateConfig.examDatePolicy === 'extend_all' 
                  ? t('তারিখ পরিবর্তনে বিদ্যমান সকল পরীক্ষার্থীর মেয়াদ স্বয়ংক্রিয়ভাবে সমন্বয় হবে (Affects All)', 'Affects all existing and new Exam Pass subscribers') 
                  : t('শুধুমাত্র নতুন ক্রয়ের ক্ষেত্রে প্রযোজ্য (New Only)', 'Affects new purchases only')}
              </p>
            </div>

            <button
              onClick={() => setActiveTab('packages')}
              className="min-h-[38px] px-4 py-2 rounded-xl bg-[#102A43] text-[#D4AF37] border border-[#D4AF37]/40 text-xs font-bold transition hover:bg-[#243B53] shrink-0 cursor-pointer"
            >
              {t('কনফিগারেশন পরিবর্তন করুন', 'Edit Exam Config')}
            </button>
          </div>

          {/* Subject Weightage */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs">
            <h3 className="font-bold text-slate-900 dark:text-slate-100 text-base mb-4">
              {t('আইনভিত্তিক প্রশ্ন সংখ্যা ও সিলেবাস ভারসাম্য', 'Subject Question Distribution & Weightage')}
            </h3>

            <div className="space-y-3">
              {subjects.map(s => {
                const count =
                  subjectQuestionCounts[s.id] !== undefined
                    ? subjectQuestionCounts[s.id]
                    : questions.filter(q => q.subjectId === s.id).length;
                return (
                  <div key={s.id} className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 text-xs sm:text-sm">
                    <span className="font-bold text-slate-800 dark:text-slate-200">
                      {language === 'bn' ? s.nameBn : s.nameEn} ({s.code})
                    </span>
                    <div className="flex items-center gap-3 tabular-nums">
                      <span className="text-slate-500 dark:text-slate-400">{t('সিলেবাস ওজন:', 'Weight:')} {s.marksWeight}%</span>
                      <span className="px-2.5 py-1 bg-white dark:bg-slate-900 font-mono font-bold rounded border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100">
                        {count} {t('প্রশ্ন', 'questions')}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 72-Hour Free Trial Model Tests Selector (0 to 3 published full mocks) */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-[#D4AF37]/50 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#B48A1E] dark:text-[#D4AF37]">
                  {t('৭২ ঘণ্টার ফ্রি ট্রায়াল নিয়ন্ত্রণ', '72-Hour Free Trial Allowance')}
                </p>
                <h3 className="text-base sm:text-lg font-black text-[#102A43] dark:text-white mt-0.5">
                  {t('৭২ ঘণ্টার ফ্রি ট্রায়াল — মডেল টেস্ট নির্বাচন', 'Select Model Tests for 72-Hour Free Trial')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  {t(
                    `নিবন্ধনের প্রথম ৭২ ঘণ্টায় একজন শিক্ষার্থী সর্বোচ্চ ${MAX_TRIAL_MODEL_TESTS}টি নির্বাচিত মডেল টেস্ট দিতে পারবেন (নির্বাচিত: ${trialSelectedIds.length}/${MAX_TRIAL_MODEL_TESTS})।`,
                    `Students in their first 72h Trial can attempt up to ${MAX_TRIAL_MODEL_TESTS} selected Model Tests (${trialSelectedIds.length}/${MAX_TRIAL_MODEL_TESTS} selected).`
                  )}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="font-mono text-xs font-black px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#102A43] dark:text-[#D4AF37] tabular-nums">
                  {trialSelectedIds.length}/{MAX_TRIAL_MODEL_TESTS}
                </span>
                <button
                  type="button"
                  disabled={savingTrialSelection}
                  onClick={() => void handleSaveTrialModelTests()}
                  className="min-h-[38px] px-4 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingTrialSelection ? t('সংরক্ষণ হচ্ছে...', 'Saving...') : t('ট্রায়াল তালিকা সংরক্ষণ', 'Save Trial Selection')}</span>
                </button>
              </div>
            </div>

            {trialSelectionBanner && (
              <div
                className={`p-3 rounded-xl border text-xs font-semibold ${
                  trialSelectionBanner.type === 'ok'
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                    : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                }`}
              >
                {trialSelectionBanner.text}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-60 overflow-y-auto pr-1">
              {mergedAdminExams
                .filter(ex => !ex.isDeleted && ex.type === 'full_mock' && ex.isActive && ex.published !== false)
                .map(ex => {
                  const selected = trialSelectedIds.includes(ex.id);
                  return (
                    <label
                      key={`trial_pick_${ex.id}`}
                      className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition text-xs ${
                        selected
                          ? 'bg-amber-50/70 dark:bg-amber-950/30 border-[#D4AF37]'
                          : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => handleToggleTrialExamId(ex.id)}
                        className="mt-0.5 w-4 h-4 accent-[#102A43] dark:accent-[#D4AF37] shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="font-bold text-[#102A43] dark:text-white truncate">
                          {language === 'bn' ? ex.titleBn : ex.titleEn}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          {ex.questionIds?.length || 0} MCQs · {ex.durationMinutes}m
                        </p>
                      </div>
                    </label>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Packages & Exam Date Config (Section 1 & 2 requirements) */}
      {activeTab === 'packages' && (
        <div className="space-y-6">
          
          {/* Section 2.1: Target Bar Council Exam Date & Policy Form */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center">
                  <Calendar className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 dark:text-slate-100 text-base">
                    {t('টার্গেট বার কাউন্সিল পরীক্ষার তারিখ ও এক্সাম পাস পলিসি', 'Target Bar Council Exam Date & Exam Pass Policy')}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t('অফিসিয়াল সময় অঞ্চল: Asia/Dhaka (বাংলাদেশ মান সময়, UTC+6)', 'Official Timezone: Asia/Dhaka (Bangladesh Standard Time, UTC+6)')}
                  </p>
                </div>
              </div>

              {examConfigSaved && (
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-xs font-bold">
                  <Check className="w-3.5 h-3.5" />
                  <span>{t('সফলভাবে সংরক্ষিত হয়েছে!', 'Updated & Synced!')}</span>
                </div>
              )}
            </div>

            <form onSubmit={handleSaveExamDateConfig} className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs sm:text-sm">
              {/* Target Date (Optional / Announcement-based) */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-bold text-slate-700 dark:text-slate-300 block">
                    {t('টার্গেট পরীক্ষার তারিখ ও সময় (ঐচ্ছিক)', 'Target Exam Date & Time (Optional)')}
                  </label>
                  {targetExamDateInput && (
                    <button
                      type="button"
                      onClick={handleClearExamDateConfig}
                      className="text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                    >
                      {t('অঘোষিত রাখুন / মুছুন', 'Clear / Mark Unannounced')}
                    </button>
                  )}
                </div>
                <input
                  type="datetime-local"
                  value={targetExamDateInput}
                  onChange={(e) => setTargetExamDateInput(e.target.value)}
                  className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono tabular-nums text-xs focus:ring-2 focus:ring-[#102A43]"
                />
                <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5 tabular-nums">
                  {t('বর্তমান সেভকৃত: ', 'Current: ')}{' '}
                  {formatBarCouncilExamDateDhaka(examDateConfig.targetExamDate, language, true) ||
                    t('বার কাউন্সিল পরীক্ষার তারিখ এখনো ঘোষণা হয়নি', 'Not announced yet')}
                </span>
              </div>

              {/* Policy Selector */}
              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  {t('তারিখ পরিবর্তন পলিসি (Policy)', 'Date Shift Policy')}
                </label>
                <select
                  value={examPolicyInput}
                  onChange={(e) => setExamPolicyInput(e.target.value as 'extend_all' | 'new_only')}
                  className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold text-xs focus:ring-2 focus:ring-[#102A43]"
                >
                  <option value="extend_all">
                    {t('Extend All: বিদ্যমান ও নতুন সকল গ্রাহকের মেয়াদ সমন্বয় হবে', 'Extend All: Affect all existing and new Exam Pass subscribers')}
                  </option>
                  <option value="new_only">
                    {t('New Only: শুধুমাত্র নতুন ক্রয়ের ক্ষেত্রে প্রযোজ্য হবে', 'New Only: Affect new purchases only')}
                  </option>
                </select>
                <span className="text-[10px] text-slate-400 dark:text-slate-500 block mt-0.5">
                  {examPolicyInput === 'extend_all' 
                    ? t('তারিখ পেছালে বা এগুলে বর্তমান গ্রাহকদের এক্সাম পাস স্বয়ংক্রিয়ভাবে বাড়বে', 'Automatically updates expiry on all active Exam Pass accounts')
                    : t('বর্তমান গ্রাহকদের পূর্বের তারিখ অক্ষুণ্ণ থাকবে', 'Existing accounts retain previous expiration date')}
                </span>
              </div>

              {/* Exam Pass Configurable Price */}
              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  {t('বার কাউন্সিল এক্সাম পাস ফি (৳ BDT)', 'Exam Pass Price (BDT)')}
                </label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    required
                    min={100}
                    value={examPassPriceInput}
                    onChange={(e) => setExamPassPriceInput(Number(e.target.value))}
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono tabular-nums font-bold text-xs"
                  />
                  <button
                    type="submit"
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs shrink-0 cursor-pointer flex items-center gap-1.5"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{t('সেভ', 'Save')}</span>
                  </button>
                </div>
                <span className="text-[10px] text-slate-400 dark:text-slate-500 block mt-0.5">
                  {t('Package C এর জন্য অ্যাডমিন কনফিগারেবল মূল্য', 'Configurable price for Package C')}
                </span>
              </div>
            </form>
          </div>

          {/* Section 2.2: Packages Cards, Quick Price & Full Details Management */}
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="font-bold text-slate-900 dark:text-slate-100 text-base">
                {t('সাবস্ক্রিপশন প্যাকেজসমূহ (নাম, বিবরণ ও মূল্য ব্যবস্থাপনা)', 'Subscription Packages (Name, Details & Pricing)')}
              </h3>
              <button
                type="button"
                onClick={() => void refreshAdminPackages()}
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-bold text-[#102A43] dark:text-[#D4AF37] flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{t('রিফ্রেশ', 'Refresh')}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {effectiveAdminPackages.map(pkg => (
                <div key={pkg.id} className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 shadow-xs flex flex-col justify-between">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400">
                          {pkg.id}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-mono tabular-nums font-bold">
                          Order #{pkg.displayOrder ?? 1}
                        </span>
                      </div>
                      <span className={`text-[11px] font-bold uppercase tracking-wider ${pkg.isActive ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}`}>
                        {pkg.isActive ? 'ACTIVE' : 'INACTIVE'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <h4 className="font-bold text-slate-900 dark:text-slate-100 text-base">
                        {language === 'bn' ? pkg.nameBn : pkg.nameEn}
                      </h4>
                      {(pkg.badgeBn || pkg.badgeEn) && (
                        <span className="text-[11px] font-bold text-[#B48A1E] dark:text-[#D4AF37] shrink-0">
                          {language === 'bn' ? pkg.badgeBn : pkg.badgeEn}
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {language === 'bn' ? pkg.taglineBn : pkg.taglineEn}
                    </p>

                    {(pkg.fullDescriptionBn || pkg.fullDescriptionEn) && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 p-2.5 rounded-xl border border-slate-100 dark:border-slate-800 line-clamp-2">
                        {language === 'bn' ? pkg.fullDescriptionBn : pkg.fullDescriptionEn}
                      </p>
                    )}

                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs">
                      <div className="flex justify-between">
                        <span className="text-slate-500 dark:text-slate-400">{t('মূল ফি:', 'Base Price:')}</span>
                        <strong className="text-base font-mono tabular-nums font-black text-[#102A43] dark:text-[#D4AF37]">৳ {pkg.price} BDT</strong>
                      </div>

                      <div className="flex justify-between">
                        <span className="text-slate-500 dark:text-slate-400">{t('মেয়াদ:', 'Validity:')}</span>
                        <strong className="text-slate-900 dark:text-slate-100 tabular-nums">
                          {pkg.validityType === 'days'
                            ? `${pkg.durationDays} Days`
                            : `Exam Date (${formatBarCouncilExamDateDhaka(examDateConfig.targetExamDate, language, false) || t('অঘোষিত', 'Unannounced')})`}
                        </strong>
                      </div>

                      <div className="flex justify-between">
                        <span className="text-slate-500 dark:text-slate-400">{t('এক্সেস লেভেল:', 'Access:')}</span>
                        <span className="font-mono text-emerald-700 dark:text-emerald-400 font-bold">{pkg.accessLevel}</span>
                      </div>
                    </div>
                  </div>

                  {/* Inline Quick Price / Duration + Full Details Editor */}
                  <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    {pkg.validityType === 'days' && (
                      <div className="flex items-center gap-1 text-xs">
                        <span className="text-slate-400">Days:</span>
                        <input
                          type="number"
                          className="w-16 min-h-[36px] px-1.5 py-1 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded text-xs font-mono tabular-nums font-bold"
                          value={packageDrafts[pkg.id]?.durationDays ?? pkg.durationDays ?? 90}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setPackageDrafts(prev => ({
                              ...prev,
                              [pkg.id]: {
                                price: prev[pkg.id]?.price ?? pkg.price,
                                durationDays: val
                              }
                            }));
                          }}
                        />
                      </div>
                    )}

                    <div className="flex items-center gap-1 text-xs ml-auto">
                      <span className="text-slate-400">৳</span>
                      <input
                        type="number"
                        className="w-20 min-h-[36px] px-1.5 py-1 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded text-xs font-mono tabular-nums font-bold"
                        value={packageDrafts[pkg.id]?.price ?? pkg.price}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setPackageDrafts(prev => ({
                            ...prev,
                            [pkg.id]: {
                              price: val,
                              durationDays: prev[pkg.id]?.durationDays ?? pkg.durationDays ?? 90
                            }
                          }));
                        }}
                      />
                    </div>

                    <button
                      type="button"
                      disabled={savingPackageId === pkg.id}
                      onClick={() => void handleSavePackage(pkg)}
                      className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[#102A43] hover:bg-[#243B53] disabled:opacity-60 text-[#D4AF37] border border-[#D4AF37]/40 text-xs font-bold cursor-pointer shrink-0"
                    >
                      {savingPackageId === pkg.id ? t('সেভ হচ্ছে...', 'Saving...') : t('সেভ', 'Save')}
                    </button>

                    <button
                      type="button"
                      onClick={() => openPackageDetailsEditor(pkg)}
                      className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[#102A43] dark:text-slate-100 text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Edit className="w-3 h-3" />
                      <span>{t('বিস্তারিত এডিট', 'Edit Details')}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2A: Complimentary Package Access */}
      {activeTab === 'complimentary' && isAdmin && <AdminComplimentaryTab />}

      {/* TAB 2B: Discounts & Promo Management */}
      {activeTab === 'discounts' && isAdmin && <AdminDiscountsTab />}

      {/* TAB 2C: Notices & Announcements */}
      {activeTab === 'notices' && isAdmin && <AdminNoticesTab />}

      {activeTab === 'content' && isAdmin && <AdminContentTab />}
      {activeTab === 'written_viva' && isAdmin && <AdminWrittenVivaTab />}

      {/* TAB 3: Subscribers Ledger (Section 2 requirement) */}
      {activeTab === 'subscribers' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {/* Filter */}
            <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-2xl text-xs font-bold">
              {(['all', 'active', 'expired'] as const).map(f => {
                const now = Date.now();
                const count = f === 'all'
                  ? subscriptions.length
                  : f === 'active'
                  ? subscriptions.filter(s => s.status === 'active' && new Date(s.expiresAt).getTime() > now).length
                  : subscriptions.filter(s => s.status === 'expired' || new Date(s.expiresAt).getTime() <= now).length;
                return (
                  <button
                    key={f}
                    onClick={() => setSubscriberFilter(f)}
                    className={`min-h-[36px] px-3 py-1.5 rounded-xl capitalize tabular-nums transition cursor-pointer ${
                      subscriberFilter === f ? 'bg-white dark:bg-slate-900 text-[#102A43] dark:text-[#D4AF37] shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {f} ({count})
                  </button>
                );
              })}
            </div>

            {/* Search and Quick Edit */}
            <div className="flex items-center gap-2 flex-1 sm:justify-end">
              <div className="relative max-w-xs w-full">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder={t('নাম, ফোন বা প্যাকেজে সার্চ...', 'Search student or package...')}
                  value={subscriberSearch}
                  onChange={(e) => setSubscriberSearch(e.target.value)}
                  className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-xs focus:ring-2 focus:ring-[#102A43]"
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  setSelectedUserToEdit({
                    userId: currentUser.uid,
                    name: currentUser.name,
                    email: currentUser.email,
                    phone: currentUser.phone,
                    role: currentUser.role,
                    subscriptionStatus: currentUser.subscriptionStatus === 'pro' ? 'pro' : 'free',
                    packageId: currentUser.activePackageId || packages[0]?.id,
                    packageNameBn: currentUser.activePackageNameBn || 'প্রো মডেল টেস্ট পাস',
                    packageNameEn: currentUser.activePackageNameEn || 'Pro Model Test Pass',
                    expiresAt: currentUser.subscriptionExpiresAt || new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString(),
                    isSessionRevoked
                  });
                  setShowEditUserModal(true);
                }}
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] text-xs font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs"
              >
                <UserCog className="w-3.5 h-3.5" />
                <span>{t('একটিভ ইউজার এডিট', 'Edit Active User')}</span>
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xs divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
            {filteredSubscribers.length === 0 ? (
              <div className="p-8 text-center text-slate-400 dark:text-slate-500 text-xs sm:text-sm">
                {t('কোনো সাবস্ক্রিপশন রেকর্ড পাওয়া যায়নি।', 'No subscription records found.')}
              </div>
            ) : (
              filteredSubscribers.map(sub => {
                const isExpired = new Date(sub.expiresAt).getTime() <= Date.now();
                const remainingDays = Math.max(0, Math.ceil((new Date(sub.expiresAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24)));

                return (
                  <div key={sub.id} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`text-[11px] font-bold uppercase tracking-wider ${
                          !isExpired ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'
                        }`}>
                          {!isExpired ? 'ACTIVE' : 'EXPIRED'}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span className="font-bold text-slate-900 dark:text-slate-100 text-sm">
                          {sub.packageNameEn}
                        </span>
                        <span className="text-xs font-mono tabular-nums font-bold text-slate-500 dark:text-slate-400">
                          ৳ {sub.pricePaid} BDT
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-4 text-xs text-slate-600 dark:text-slate-300 pt-1">
                        <span>{t('শিক্ষার্থী:', 'Student:')} <strong>{sub.studentName}</strong> ({sub.studentPhone})</span>
                        <span>{t('পেমেন্ট:', 'Method:')} <strong>{sub.paymentMethod}</strong> (TrxID: <strong className="font-mono text-emerald-700 dark:text-emerald-400">{sub.transactionId}</strong>)</span>
                      </div>

                      <div className="flex flex-wrap gap-4 text-xs text-slate-500 dark:text-slate-400 pt-0.5 tabular-nums">
                        <span>{t('সক্রিয়তার তারিখ:', 'Activated:')} {new Date(sub.activatedAt).toLocaleDateString()}</span>
                        <span>{t('মেয়াদোত্তীর্ণ তারিখ:', 'Expires:')} <strong className="text-slate-800 dark:text-slate-200">{new Date(sub.expiresAt).toLocaleString()}</strong></span>
                        <span className={`font-bold ${remainingDays > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          {remainingDays > 0 ? `(${remainingDays} ${t('দিন বাকি', 'days remaining')})` : t('(মেয়াদ শেষ)', '(Expired)')}
                        </span>
                      </div>
                    </div>

                    <div className="shrink-0 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedUserToEdit({
                            userId: sub.userId,
                            subscriptionId: sub.id,
                            name: sub.studentName,
                            email: sub.studentEmail || (sub.userId === currentUser.uid ? currentUser.email : ''),
                            phone: sub.studentPhone || '',
                            role: effectiveOwnerAdminUid && sub.userId === effectiveOwnerAdminUid ? 'admin' : 'student',
                            subscriptionStatus: !isExpired ? 'pro' : 'expired',
                            packageId: sub.packageId,
                            packageNameBn: sub.packageNameBn,
                            packageNameEn: sub.packageNameEn,
                            expiresAt: sub.expiresAt,
                            isSessionRevoked: isSessionRevoked && sub.userId === currentUser.uid
                          });
                          setShowEditUserModal(true);
                        }}
                        className="min-h-[38px] px-3.5 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs"
                        title={t('এই ইউজারের তথ্য ও সাবস্ক্রিপশন এডিট করুন', 'Edit this user profile & subscription')}
                      >
                        <UserCog className="w-3.5 h-3.5" />
                        <span>{t('ইউজার এডিট', 'Edit User')}</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 4: Payments Verification Queue (Sections 2 & 3 requirements) */}
      {activeTab === 'payments' && (
        <div className="space-y-6">

          {paymentActionError && (
            <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 text-xs font-semibold flex items-center justify-between">
              <span>{paymentActionError}</span>
              <button type="button" onClick={() => setPaymentActionError('')} className="min-h-[32px] min-w-[32px] flex items-center justify-center p-1 hover:text-rose-950 dark:hover:text-rose-100 cursor-pointer">✕</button>
            </div>
          )}

          {paymentActionSuccess && (
            <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200 text-xs font-semibold flex items-center justify-between">
              <span>{paymentActionSuccess}</span>
              <button type="button" onClick={() => setPaymentActionSuccess('')} className="min-h-[32px] min-w-[32px] flex items-center justify-center p-1 hover:text-emerald-950 dark:hover:text-emerald-100 cursor-pointer">✕</button>
            </div>
          )}

          {/* Section 4.1: Gateway Numbers Card */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 mb-4">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center">
                  <Settings className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 dark:text-slate-100 text-base">
                    {t('বিকাশ ও নগদ পার্সোনাল নম্বর সেটিংস', 'bKash & Nagad Personal Gateway Numbers')}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t('শিক্ষার্থীদের পেমেন্ট পেজে এই নম্বরদ্বয় ও কপি বাটন প্রদর্শিত হয়।', 'Editable numbers displayed with instant Copy buttons on the student checkout screen.')}
                  </p>
                </div>
              </div>

              {settingsSavedSuccess && (
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-xs font-bold">
                  <Check className="w-3.5 h-3.5" />
                  <span>{t('সংরক্ষিত হয়েছে!', 'Saved!')}</span>
                </div>
              )}
            </div>

            <form onSubmit={handleSavePaymentSettings} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  bKash Personal:
                </label>
                <input
                  type="text"
                  required
                  value={editBkash}
                  onChange={(e) => setEditBkash(e.target.value)}
                  className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono tabular-nums font-bold text-xs"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Nagad Personal:
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={editNagad}
                    onChange={(e) => setEditNagad(e.target.value)}
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono tabular-nums font-bold text-xs"
                  />
                  <button
                    type="submit"
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs shrink-0 cursor-pointer flex items-center gap-1"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{t('সেভ', 'Save')}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>

          {/* Section 4.1B: WhatsApp Official Support Settings Card */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 mb-4">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-[#25D366] text-white flex items-center justify-center">
                  <MessageCircle className="w-4 h-4 fill-current" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 dark:text-slate-100 text-base">
                    {t('অফিসিয়াল হোয়াটসঅ্যাপ সাপোর্ট কনফিগারেশন', 'Official WhatsApp Support Settings')}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t('শিক্ষার্থীদের লগইন, ড্যাশবোর্ড, সাবস্ক্রিপশন ও পেমেন্ট পেজের সাপোর্ট বাটন কনফিগার করুন।', 'Configurable contact number & prefilled message for student support buttons across the app.')}
                  </p>
                </div>
              </div>

              {supportSavedSuccess && (
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-xs font-bold">
                  <Check className="w-3.5 h-3.5" />
                  <span>{t('সংরক্ষিত হয়েছে!', 'Saved!')}</span>
                </div>
              )}
            </div>

            <form onSubmit={handleSaveSupportSettings} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('হোয়াটসঅ্যাপ নম্বর (WhatsApp Number):', 'WhatsApp Support Number:')}
                  </label>
                  <input
                    type="text"
                    required
                    value={editWhatsApp}
                    onChange={(e) => setEditWhatsApp(e.target.value)}
                    placeholder="+8801671819027"
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono tabular-nums font-bold text-xs"
                  />
                  <span className="text-[10px] text-slate-400 dark:text-slate-500 block mt-0.5 tabular-nums">
                    {t('ডিফল্ট: +8801671819027 (আন্তর্জাতিক ফরম্যাট)', 'Default: +8801671819027 (International format)')}
                  </span>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('সরাসরি চ্যাট লিংক প্রিভিউ (Live Link):', 'Direct WhatsApp Link Preview:')}
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      readOnly
                      value={`https://wa.me/${editWhatsApp.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(editWhatsAppMsg)}`}
                      className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate"
                    />
                    <a
                      href={`https://wa.me/${editWhatsApp.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(editWhatsAppMsg)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[40px] px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shrink-0 flex items-center gap-1"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{t('টেস্ট', 'Test')}</span>
                    </a>
                  </div>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  {t('প্রি-ফিল্ড সহায়তা বার্তা (Prefilled Support Message):', 'Prefilled WhatsApp Support Message:')}
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    required
                    value={editWhatsAppMsg}
                    onChange={(e) => setEditWhatsAppMsg(e.target.value)}
                    placeholder="Hello Sanad Prep BD Support, I need help with my account or subscription."
                    className="flex-1 min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-xs"
                  />
                  <button
                    type="submit"
                    className="min-h-[40px] px-5 py-2.5 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs shrink-0 cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{t('হোয়াটসঅ্যাপ সেটিংস সংরক্ষণ', 'Save WhatsApp Settings')}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>

          {/* Section 4.2: Strict Verification Warning */}
          <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs sm:text-sm text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-amber-950 dark:text-amber-100">
                {t('কঠোর ম্যানুয়াল যাচাইকরণ নীতি (Strict Manual Verification Policy):', 'Strict Manual Verification Policy:')}
              </p>
              <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                {t(
                  'কোনো ভুয়া বা অটোপেমেন্ট ভেরিফিকেশন নেই। প্রতিটি ট্রানজাকশন ব্যাংক বা মার্চেন্ট স্টেটমেন্টের সাথে যাচাই করে অনুমোদন করুন। একই TrxID পুনরাবৃত্তি সম্পূর্ণ নিষিদ্ধ।',
                  'No fake automatic payment claims. Verify incoming funds against your statement. Duplicate TrxID reuse is automatically blocked upon approval.'
                )}
              </p>
            </div>
          </div>

          {/* Section 4.3: Payments Ledger */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-2xl text-xs font-bold">
                {(['all', 'pending', 'approved', 'rejected'] as const).map(f => {
                  const count = f === 'all' 
                    ? paymentRequests.length 
                    : paymentRequests.filter(p => p.status === f).length;
                  return (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setPaymentFilter(f)}
                      className={`min-h-[36px] px-3 py-1.5 rounded-xl transition cursor-pointer capitalize tabular-nums ${
                        paymentFilter === f ? 'bg-white dark:bg-slate-900 text-[#102A43] dark:text-[#D4AF37] shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {f} ({count})
                    </button>
                  );
                })}
              </div>

              <div className="relative max-w-xs w-full">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder={t('TrxID বা ফোনে সার্চ...', 'Search TrxID or phone...')}
                  value={paymentSearch}
                  onChange={(e) => setPaymentSearch(e.target.value)}
                  className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-xs focus:ring-2 focus:ring-[#102A43]"
                />
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xs divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
              {filteredPayments.length === 0 ? (
                <div className="p-8 text-center text-slate-400 dark:text-slate-500 text-xs sm:text-sm">
                  {t('কোনো পেমেন্ট রিকোয়েস্ট পাওয়া যায়নি।', 'No payment requests found.')}
                </div>
              ) : (
                filteredPayments.map(req => (
                  <div key={req.id} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className={`text-[11px] font-bold uppercase tracking-wider ${
                          req.status === 'approved' 
                            ? 'text-emerald-700 dark:text-emerald-400' 
                            : req.status === 'rejected' 
                            ? 'text-rose-700 dark:text-rose-400' 
                            : 'text-amber-800 dark:text-amber-300'
                        }`}>
                          {req.status.toUpperCase()}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span className={`font-mono font-bold ${
                          req.method === 'bKash' ? 'text-[#D12053] dark:text-[#FF6B93]' : 'text-[#E2136E] dark:text-[#FDBB63]'
                        }`}>
                          {req.method}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                          {new Date(req.requestedAt).toLocaleString()}
                        </span>
                      </div>

                      <h4 className="font-bold text-slate-900 dark:text-slate-100 text-sm sm:text-base">
                        {req.packageTitle}
                      </h4>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-slate-600 dark:text-slate-300 pt-1">
                        <div>
                          <span className="text-slate-400 block text-[10px]">{t('শিক্ষার্থী', 'Student')}</span>
                          <strong className="text-slate-800 dark:text-slate-200">{req.studentName}</strong>
                          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 block">{req.studentPhone}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[10px]">{t('প্রেরক নম্বর', 'Sender Mobile')}</span>
                          <strong className="font-mono tabular-nums text-slate-800 dark:text-slate-200">{req.senderNumber}</strong>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[10px]">{t('TrxID', 'TrxID')}</span>
                          <strong className="font-mono text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 px-1.5 py-0.5 rounded border border-emerald-200 dark:border-emerald-800/60">
                            {req.transactionId}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[10px]">{t('পরিশোধিত ফি', 'Amount')}</span>
                          <div className="flex items-baseline gap-1.5 flex-wrap tabular-nums">
                            {req.discountAmount && req.discountAmount > 0 && req.originalPrice && (
                              <span className="text-[11px] text-slate-400 line-through font-mono">
                                ৳{req.originalPrice}
                              </span>
                            )}
                            <strong className="text-[#102A43] dark:text-[#D4AF37] text-sm">৳ {req.amount} BDT</strong>
                          </div>
                          {(req.discountAmount && req.discountAmount > 0) || req.appliedCouponCode ? (
                            <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 block tabular-nums">
                              {req.discountAmount ? `-৳${req.discountAmount} off` : ''} {req.appliedCouponCode ? `(${req.appliedCouponCode})` : ''}
                            </span>
                          ) : null}
                        </div>
                      </div>

                      {req.status === 'approved' && req.verifiedAt && (
                        <div className="text-[11px] text-emerald-700 dark:text-emerald-400 pt-1 flex items-center gap-1 font-medium tabular-nums">
                          <CheckCircle className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          <span>Verified by {req.verifiedBy || 'Admin'} at {new Date(req.verifiedAt).toLocaleString()}</span>
                        </div>
                      )}

                      {req.status === 'rejected' && (
                        <div className="text-[11px] text-rose-700 dark:text-rose-400 pt-1 flex items-center gap-1 font-medium">
                          <XCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                          <span>Rejection reason: {req.rejectionReason}</span>
                        </div>
                      )}
                    </div>

                    {req.status === 'pending' && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={processingPaymentId === req.id}
                          onClick={() => handleApprovePayment(req.id)}
                          className="min-h-[38px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold text-xs flex items-center gap-1.5 transition shadow-xs cursor-pointer"
                        >
                          <CheckCircle className="w-4 h-4" />
                          <span>
                            {processingPaymentId === req.id
                              ? t('যাচাই হচ্ছে...', 'Processing...')
                              : t('অনুমোদন (Approve)', 'Approve')}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={processingPaymentId === req.id}
                          onClick={() => setRejectingPaymentId(req.id)}
                          className="min-h-[38px] px-3 py-2 rounded-xl border border-rose-300 dark:border-rose-800/60 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-60 font-bold text-xs flex items-center gap-1.5 transition cursor-pointer"
                        >
                          <XCircle className="w-4 h-4" />
                          <span>{t('বাতিল (Reject)', 'Reject')}</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: Single-Active-Session & Security (Section 5 requirement) */}
      {activeTab === 'sessions' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center">
                  <Smartphone className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 dark:text-slate-100 text-base">
                    {t('একাউন্ট শেয়ারিং রোধ ও সিঙ্গেল একটিভ সেশন ব্যবস্থাপনা', 'Account Sharing Protection & Single-Active-Session')}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t('একই একাউন্টে একসাথে একাধিক ডিভাইস থেকে লগইন রোধ করা হয়।', 'Strict enforcement of 1 active authenticated session per student.')}
                  </p>
                </div>
              </div>

              <span className={`text-xs font-bold uppercase tracking-wider ${
                isSessionRevoked ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'
              }`}>
                {isSessionRevoked ? 'SESSION REVOKED' : 'SESSION ACTIVE'}
              </span>
            </div>

            {/* Current Session Info */}
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Active Session ID:</span>
                <span className="font-mono font-bold text-slate-900 dark:text-slate-100">{currentSession?.sessionId || 'None'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Bound Student Account:</span>
                <span className="font-bold text-slate-900 dark:text-slate-100">{currentUser.name} ({currentUser.email})</span>
              </div>
              <div className="flex justify-between items-center pt-1">
                <span className="text-slate-500 dark:text-slate-400">{t('ইউজার অ্যাকশন:', 'User Actions:')}</span>
                <button
                  type="button"
                  onClick={() => {
                    const targetSub = subscriptions.find(s => s.userId === currentUser.uid);
                    setSelectedUserToEdit({
                      userId: currentUser.uid,
                      name: currentUser.name,
                      email: currentUser.email,
                      phone: currentUser.phone || '',
                      role: currentUser.role,
                      subscriptionStatus: currentUser.subscriptionStatus,
                      packageId: targetSub?.packageId || (currentUser.subscriptionStatus === 'pro' ? (packages.find(p => p.isActive)?.id || packages[0]?.id || 'pkg_monthly') : 'free_tier'),
                      expiresAt: targetSub?.expiresAt || new Date(Date.now() + 90 * 86400000).toISOString(),
                      isSessionRevoked: isSessionRevoked,
                    });
                    setShowEditUserModal(true);
                  }}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37]/40 font-bold text-xs transition cursor-pointer"
                >
                  <UserCog className="w-3.5 h-3.5" />
                  <span>{t('এই ইউজারের প্রোফাইল, সাবস্ক্রিপশন ও সেশন এডিট করুন', 'Edit Profile, Subscription & Session')}</span>
                </button>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Client / Device:</span>
                <span className="font-mono text-slate-800 dark:text-slate-200">{currentSession?.deviceInfo || 'Standard Web Browser'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Session Status:</span>
                <span className={`font-bold ${isSessionRevoked ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                  {isSessionRevoked ? 'Revoked (Multi-Device Protection Active)' : 'Active & Protected'}
                </span>
              </div>
            </div>

            {/* Session Recovery Controls */}
            <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
              <h4 className="font-bold text-xs uppercase tracking-wider text-slate-700 dark:text-slate-300">
                {t('সক্রিয় সেশন নিয়ন্ত্রণ (Single-Device Session Enforcement):', 'Active Session Controls:')}
              </h4>

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={recoverSession}
                  className="min-h-[38px] px-4 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37]/40 font-bold text-xs transition cursor-pointer flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{t('সেশন রিকভার / নতুন ফ্রেশ লগইন (Recover Session)', 'Re-Establish Active Session')}</span>
                </button>
              </div>

              {isSessionRevoked && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 text-xs">
                  <strong>সতর্কতা:</strong> বর্তমান সেশনটি বাতিল করা হয়েছে। নিরাপদ সেশন পুনঃস্থাপন না করা পর্যন্ত পেইড টেস্ট শুরু বা উত্তর জমা নেওয়া হবে না।
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 6: Questions Bank (Unified for Owner Admin, scoped fallback for question_manager) */}
      {activeTab === 'questions' && isAdmin && (
        <UnifiedQuestionBankAdmin
          initialSource="all"
          onOpenModelTestCreator={(selectedIds: string[], ctx?: UnifiedQuestionBankCreatorContext) => {
            setAdminSelectedQuestionIds(selectedIds);
            setAdminCreateExamContext(ctx);
            setShowAdminCreateExamModal(true);
          }}
        />
      )}

      {activeTab === 'questions' && !isAdmin && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-1">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="text"
                  placeholder={t('ধারা, বিষয় বা প্রশ্নে সার্চ করুন...', 'Search questions...')}
                  value={questionSearch}
                  onChange={(e) => setQuestionSearch(e.target.value)}
                  className="w-full min-h-[38px] pl-9 pr-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-xs focus:ring-2 focus:ring-[#102A43]"
                />
              </div>

              <select
                value={subjectFilter}
                onChange={(e) => setSubjectFilter(e.target.value)}
                className="min-h-[38px] py-2 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs font-semibold"
              >
                <option value="all">{t('সকল বিষয়', 'All Subjects')}</option>
                {subjects.map(s => (
                  <option key={s.id} value={s.id}>{s.code}</option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  void reloadAdminQuestions();
                }}
                disabled={adminQuestionsState.status === 'loading'}
                className="min-h-[38px] px-3 py-2 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 font-bold text-xs flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                title={t('D1 এজ ক্যাশ থেকে প্রশ্ন সম্ভার রিফ্রেশ করুন', 'Refresh Question Bank from D1 Edge Cache')}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${adminQuestionsState.status === 'loading' ? 'animate-spin' : ''}`} />
                <span>{t('রিফ্রেশ (D1)', 'Refresh')}</span>
              </button>

              {isAdmin && (
                <button
                  type="button"
                  disabled={isSyncingEdgeCache}
                  onClick={async () => {
                    setAdminActionError('');
                    setAdminActionSuccess('');
                    setIsSyncingEdgeCache(true);
                    try {
                      const syncRes = await syncEdgeQuestionCache();
                      if (!syncRes.success) {
                        setAdminActionError(syncRes.message);
                      } else {
                        setAdminActionSuccess(syncRes.message);
                      }
                    } finally {
                      setIsSyncingEdgeCache(false);
                    }
                  }}
                  className="min-h-[38px] px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#102A43] dark:text-[#D4AF37] border border-slate-300 dark:border-slate-700 font-bold text-xs flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                  title={t('Firestore থেকে D1 Edge Cache সিঙ্ক করুন', 'Sync D1 Edge Cache from Firestore')}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncingEdgeCache ? 'animate-spin' : ''}`} />
                  <span>{isSyncingEdgeCache ? t('সিঙ্ক হচ্ছে...', 'Syncing...') : t('D1 ক্যাশ সিঙ্ক', 'Sync D1 Cache')}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  void ensureAdminQuestionPool();
                  setAdminSelectedQuestionIds(Array.from(adminCheckedQuestions));
                  setShowAdminCreateExamModal(true);
                }}
                className="min-h-[38px] px-3.5 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs flex items-center gap-1.5 transition cursor-pointer shadow-xs tabular-nums"
              >
                <Sparkles className="w-4 h-4 text-[#D4AF37]" />
                <span>
                  {adminCheckedQuestions.size > 0 
                    ? t(`নির্বাচিত ${adminCheckedQuestions.size}টি প্রশ্ন দিয়ে টেস্ট তৈরি`, `Create Test with ${adminCheckedQuestions.size} MCQs`)
                    : t('প্রশ্ন দ্বারা মডেল টেস্ট তৈরি', 'Create Test from Bank')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowBulkImportModal(true)}
                className="min-h-[38px] px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs flex items-center gap-1.5 transition cursor-pointer shadow-xs"
                title={t('সিএসভি ফাইলের মাধ্যমে বাল্ক প্রশ্ন আপলোড করুন', 'Bulk import multiple questions from a CSV file')}
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-100" />
                <span>{t('বাল্ক ইমপোর্ট (CSV)', 'Bulk Import CSV')}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowAddQuestionModal(true)}
                className="min-h-[38px] px-3.5 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs flex items-center gap-1.5 transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{t('নতুন প্রশ্ন যোগ', 'Add Question')}</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl text-xs">
            <div className="font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
              {t(
                `মোট ${adminQuestionsPageData.total} টি প্রশ্ন (D1 এজ ক্যাশ) • পৃষ্ঠা ${currentAdminPage} / ${totalAdminPages}`,
                `Total ${adminQuestionsPageData.total} questions (D1 Edge Cache) • Page ${currentAdminPage} / ${totalAdminPages}`
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={adminQuestionsState.status === 'loading' || adminQuestionsPageData.offset <= 0}
                onClick={() => {
                  const prevOffset = Math.max(0, adminQuestionsPageData.offset - ADMIN_PAGE_SIZE);
                  void loadAdminQuestionsPage({
                    subjectId: subjectFilter,
                    search: questionSearch,
                    limit: ADMIN_PAGE_SIZE,
                    offset: prevOffset
                  });
                }}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
              >
                {t('পূর্ববর্তী', 'Previous')}
              </button>
              <button
                type="button"
                disabled={adminQuestionsState.status === 'loading' || !adminQuestionsPageData.hasMore}
                onClick={() => {
                  const nextOffset = adminQuestionsPageData.offset + ADMIN_PAGE_SIZE;
                  void loadAdminQuestionsPage({
                    subjectId: subjectFilter,
                    search: questionSearch,
                    limit: ADMIN_PAGE_SIZE,
                    offset: nextOffset
                  });
                }}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
              >
                {t('পরবর্তী', 'Next')}
              </button>
            </div>
          </div>

          {adminQuestionsState.status === 'loading' && (
            <div className="p-4 bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/60 rounded-2xl flex items-center gap-3 text-xs text-sky-900 dark:text-sky-200 font-semibold">
              <RefreshCw className="w-4 h-4 text-sky-700 dark:text-sky-400 animate-spin shrink-0" />
              <span>
                {t(
                  'D1 এজ ক্যাশ থেকে অনুমোদিত প্রশ্ন সম্ভার লোড হচ্ছে...',
                  'Loading authoritative Question Bank from D1 Edge Cache...'
                )}
              </span>
            </div>
          )}

          {adminQuestionsState.status === 'error' && (
            <div
              role="alert"
              className="p-5 bg-rose-50 dark:bg-rose-950/40 border-2 border-rose-300 dark:border-rose-800/60 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="font-black text-rose-900 dark:text-rose-200 text-sm">
                      {adminQuestionsState.errorCategory === 'auth' || adminQuestionsState.errorCategory === 'forbidden'
                        ? t('প্রশ্ন সম্ভার অনুমোদন ত্রুটি (Authentication / Permission Error)', 'Question Bank Authorization Error')
                        : adminQuestionsState.errorCategory === 'quota'
                        ? t('Firestore কোটা সীমা অতিক্রম করেছে (429 RESOURCE_EXHAUSTED)', 'Firestore Quota Exhausted (429 RESOURCE_EXHAUSTED)')
                        : t('ব্যাকএন্ড বা D1 ক্যাশ থেকে প্রশ্ন সম্ভার লোড করা যায়নি', 'Failed to Load Question Bank from Backend')}
                    </h4>
                    {(adminQuestionsState.httpStatus !== undefined || adminQuestionsState.errorCode) && (
                      <span className="px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-900/50 text-rose-800 dark:text-rose-200 font-mono tabular-nums text-[11px] font-bold">
                        {adminQuestionsState.httpStatus ? `HTTP ${adminQuestionsState.httpStatus}` : ''}
                        {adminQuestionsState.errorCode ? ` • ${adminQuestionsState.errorCode}` : ''}
                      </span>
                    )}
                  </div>
                  <p className="text-rose-800 dark:text-rose-300 font-medium">
                    {adminQuestionsState.errorMessage ||
                      t(
                        'প্রশ্ন সম্ভার লোড করার সময় ব্যাকএন্ড ত্রুটি ঘটেছে। দয়া করে আবার চেষ্টা করুন।',
                        'An error occurred while loading questions from the backend.'
                      )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  void reloadAdminQuestions();
                }}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white font-bold text-xs flex items-center gap-1.5 shrink-0 transition cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{t('পুনরায় চেষ্টা করুন', 'Retry Load')}</span>
              </button>
            </div>
          )}

          {adminCheckedQuestions.size > 0 && (
            <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800/60 rounded-2xl flex flex-wrap items-center justify-between gap-2 text-xs animate-in fade-in">
              <span className="font-bold text-[#102A43] dark:text-[#D4AF37] tabular-nums">
                {t(`মোট নির্বাচিত প্রশ্ন: ${adminCheckedQuestions.size} টি`, `Total Selected: ${adminCheckedQuestions.size} questions`)}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAdminCheckedQuestions(new Set())}
                  className="min-h-[34px] px-3 py-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 font-bold hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  {t('সিলেকশন বাতিল', 'Clear')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void ensureAdminQuestionPool();
                    setAdminSelectedQuestionIds(Array.from(adminCheckedQuestions));
                    setShowAdminCreateExamModal(true);
                  }}
                  className="min-h-[34px] px-4 py-1.5 bg-[#102A43] text-[#D4AF37] border border-[#D4AF37]/40 font-bold rounded-lg shadow-xs hover:bg-[#243B53] cursor-pointer"
                >
                  {t('মডেল টেস্ট তৈরি করুন ও পরীক্ষা নিন', 'Create Model Test & Host Exam')}
                </button>
              </div>
            </div>
          )}

          {adminQuestionsState.status !== 'error' &&
            adminQuestionsState.status !== 'loading' &&
            adminQuestionsPageData.total === 0 &&
            adminQuestionsPageData.questions.length === 0 &&
            subjectFilter === 'all' &&
            questionSearch.trim() === '' && (
              <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-8 text-center space-y-3">
                <FileQuestion className="w-10 h-10 text-amber-500 mx-auto" />
                <h4 className="font-black text-slate-900 dark:text-slate-100 text-base">
                  {t('D1 প্রশ্ন সম্ভার ক্যাশ এখনও খালি (০টি প্রশ্ন)', 'D1 Question Bank Cache is Currently Empty (0 Questions)')}
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-400 max-w-lg mx-auto">
                  {t(
                    'D1 এজ ক্যাশে কোনো প্রশ্ন পাওয়া যায়নি। নতুন প্রশ্ন যোগ করুন অথবা Firestore থেকে D1 ক্যাশ সিঙ্ক বাটনে ক্লিক করুন।',
                    'No questions were found in D1 edge cache. Add questions manually or click Sync D1 Cache to populate from Firestore.'
                  )}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    void reloadAdminQuestions();
                  }}
                  className="min-h-[38px] px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#102A43] dark:text-[#D4AF37] font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{t('পুনরায় যাচাই করুন', 'Check Again')}</span>
                </button>
              </div>
            )}

          {adminQuestionsState.status !== 'loading' &&
            filteredQuestions.length === 0 &&
            (subjectFilter !== 'all' || questionSearch.trim() !== '') && (
              <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-600 dark:text-slate-400 font-semibold">
                {t('সার্চ বা ফিল্টারের সাথে মিলে এমন কোনো প্রশ্ন পাওয়া যায়নি।', 'No questions match your current search or subject filter.')}
              </div>
            )}

          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xs divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
            {filteredQuestions.map((q) => {
              const sub = subjects.find(s => s.id === q.subjectId);
              const isChecked = adminCheckedQuestions.has(q.id);
              return (
                <div key={q.id} className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                  <div className="flex items-start gap-3 max-w-3xl">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => {
                        setAdminCheckedQuestions(prev => {
                          const next = new Set(prev);
                          if (next.has(q.id)) next.delete(q.id);
                          else next.add(q.id);
                          return next;
                        });
                      }}
                      className="mt-1 rounded text-[#102A43] focus:ring-[#102A43] cursor-pointer"
                    />
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[#102A43] dark:text-[#D4AF37] bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded">
                        {sub?.code || 'LAW'}
                      </span>
                      {q.legalReference && (
                        <span className="text-[11px] font-mono text-slate-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded border border-amber-200 dark:border-amber-800/60">
                          {q.legalReference}
                        </span>
                      )}
                      <span className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400">
                        {q.difficulty}
                      </span>
                    </div>

                    <h4 className="font-bold text-slate-900 dark:text-slate-100 text-sm leading-snug">
                      {language === 'bn' ? q.questionBn : q.questionEn}
                    </h4>

                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t('সঠিক উত্তর:', 'Correct Ans:')}{' '}
                      <strong className="text-emerald-700 dark:text-emerald-400">
                        {q.correctOptionIndex !== undefined ? q.optionsBn[q.correctOptionIndex] : '—'}
                      </strong>
                    </p>
                  </div>
                </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={async () => {
                        setAdminActionError('');
                        setAdminActionSuccess('');
                        const res = await deleteQuestion(q.id);
                        if (!res.success) {
                          setAdminActionError(res.error || t('প্রশ্ন মুছে ফেলতে ব্যর্থ হয়েছে।', 'Failed to delete question.'));
                        } else {
                          setAdminActionSuccess(t('প্রশ্ন মুছে ফেলা হয়েছে।', 'Question deleted.'));
                        }
                      }}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center p-2 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 transition cursor-pointer"
                      title="Delete Question"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 6B: Legacy Previous Year Tab alias -> Unified Bank filtered to Previous Year */}
      {activeTab === 'previous_year_bank' && isAdmin && (
        <UnifiedQuestionBankAdmin
          initialSource="previous_year"
          onOpenModelTestCreator={(selectedIds: string[], ctx?: UnifiedQuestionBankCreatorContext) => {
            setAdminSelectedQuestionIds(selectedIds);
            setAdminCreateExamContext(ctx);
            setShowAdminCreateExamModal(true);
          }}
        />
      )}

      {/* TAB 7: Exams */}
      {activeTab === 'exams' && (
        <div className="space-y-6">

          {/* 3 Fixed Designated Model Tests Control Strip */}
          <div
            data-testid="admin-designated-model-tests"
            className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-[#102A43]/20 dark:border-[#D4AF37]/40 shadow-xs space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-[#B48A1E] dark:text-[#D4AF37]">
                  <span>{t('৩টি নির্ধারিত মডেল টেস্ট নিয়ন্ত্রণ', '3 Fixed Designated Model Tests')}</span>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="text-[#0D9488] dark:text-teal-300 normal-case">
                    {t('প্রতি শিক্ষার্থীর জন্য ১ বার অংশগ্রহণ লক সক্রিয়', '1-Attempt Per Student Lock Enforced')}
                  </span>
                </div>
                <h3 className="text-base sm:text-lg font-black text-[#102A43] dark:text-white mt-1">
                  {t('নির্ধারিত মডেল টেস্ট ০১, ০২ এবং ০৩', 'Designated Model Tests 01, 02 & 03')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  {t(
                    '১০০টি MCQ · ৬০ মিনিট · +১ / -০.২৫ · পাস ৫০% · ২৫টি প্রশ্ন/পেজ',
                    '100 MCQs · 60 mins · +1 / -0.25 · 50% Pass · 25 questions/page'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('questions')}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#102A43] dark:text-slate-100 border border-slate-300 dark:border-slate-700 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
              >
                <Edit className="w-3.5 h-3.5 text-[#D4AF37]" />
                <span>{t('প্রশ্নব্যাংকে প্রশ্ন সম্পাদনা', 'Edit Questions in Bank')}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              {getDesignatedFixedModelTests(exams).map((dex, idx) => {
                const isLive = dex.isActive === true;
                return (
                  <div
                    key={dex.id}
                    className={`p-4 rounded-2xl border flex flex-col justify-between gap-3 ${
                      isLive
                        ? 'bg-emerald-50/30 dark:bg-emerald-950/20 border-emerald-300 dark:border-emerald-700'
                        : 'bg-slate-50/70 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                        <span className="text-[#102A43] dark:text-[#D4AF37] tabular-nums">
                          {t(`টেস্ট ০${idx + 1}`, `Test 0${idx + 1}`)}
                        </span>
                        <span className={isLive ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}>
                          {isLive ? t('লাইভ (LIVE)', 'LIVE') : t('বন্ধ (INACTIVE)', 'INACTIVE')}
                        </span>
                      </div>
                      <h4 className="font-bold text-sm text-slate-900 dark:text-white line-clamp-1">
                        {language === 'bn' ? dex.titleBn : dex.titleEn}
                      </h4>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {dex.questionIds?.length || 100} MCQs · {dex.durationMinutes}m · -{dex.negativeMarkRatio ?? 0.25}
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                        {formatModelTestScheduledDateDhaka(dex.liveDate || dex.scheduledDate, language) ||
                          (isLive ? t('এখনই লাইভ', 'Live Now') : t('শিডিউল নির্ধারিত নয়', 'Not Scheduled'))}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200/70 dark:border-slate-700">
                      <button
                        type="button"
                        onClick={async () => {
                          setAdminActionError('');
                          const res = await toggleExamStatus(dex.id, !isLive);
                          if (!res.success) {
                            setAdminActionError(res.error || t('পরীক্ষার স্ট্যাটাস পরিবর্তন ব্যর্থ হয়েছে।', 'Failed to update exam status.'));
                          }
                        }}
                        className={`min-h-[34px] px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition flex items-center gap-1 ${
                          isLive
                            ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                            : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        }`}
                      >
                        <Play className="w-3 h-3" />
                        <span>{isLive ? t('বন্ধ করুন', 'Deactivate') : t('লাইভ করুন', 'Go Live')}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setEditingExamDateId(dex.id);
                          setScheduledDateInput(dex.scheduledDate || getTodayDateInputDhaka());
                        }}
                        className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 text-[11px] font-bold cursor-pointer flex items-center gap-1"
                      >
                        <Calendar className="w-3 h-3" />
                        <span>{t('শিডিউল', 'Schedule')}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setAdminSelectedQuestionIds(dex.questionIds || []);
                          setActiveTab('questions');
                        }}
                        className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-[#102A43] text-[#D4AF37] text-[11px] font-bold cursor-pointer flex items-center gap-1"
                      >
                        <Edit className="w-3 h-3" />
                        <span>{t('প্রশ্ন', 'Questions')}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Dedicated Question Bank Test Creator Callout (User Requirement) */}
          <div className="bg-gradient-to-r from-amber-500/10 via-[#102A43]/5 to-transparent dark:from-amber-500/15 dark:via-slate-900 dark:to-slate-900 rounded-3xl p-6 border-2 border-[#D4AF37] shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-5">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-2xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center shrink-0 shadow-sm mt-0.5">
                <Sparkles className="w-6 h-6 text-[#D4AF37]" />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-black text-[#B48A1E] dark:text-[#D4AF37] uppercase tracking-wider">
                    ADMIN EXAM BUILDER
                  </span>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="font-bold text-[#102A43] dark:text-slate-200 tabular-nums">
                    {t('৩,০০০+ প্রশ্নের সমৃদ্ধ সংগ্রহশালা', '3,000+ Question Repository')}
                  </span>
                </div>
                <h3 className="text-base sm:text-lg font-black text-[#102A43] dark:text-slate-100">
                  {t('প্রশ্ন সম্ভার থেকে নিজের মতো করে মডেল টেস্ট তৈরি করুন ও পরীক্ষা নিন', 'Create Model Tests from Question Bank & Conduct Exams')}
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 max-w-xl">
                  {t(
                    'প্রশ্ন সম্ভার থেকে প্রশ্ন বাছাই করুন অথবা আইনভিত্তিক প্রশ্ন সংখ্যা (১০/২৫/৫০/১০০), নেগেটিভ মার্কিং ও সময় নির্ধারণ করে কাস্টম মডেল টেস্ট তৈরি করুন এবং শিক্ষার্থীদের জন্য পরীক্ষা চালু করুন।',
                    'Curate model tests using the question repository, customize rules and negative marking, and conduct exams for candidates.'
                  )}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setAdminSelectedQuestionIds([]);
                  setAdminCreateExamContext(undefined);
                  setShowAdminCreateExamModal(true);
                }}
                className="min-h-[42px] px-5 py-3 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-black text-xs sm:text-sm transition flex items-center gap-2 cursor-pointer shadow-sm"
              >
                <Plus className="w-4 h-4 text-[#D4AF37]" />
                <span>{t('প্রশ্ন সম্ভার থেকে মডেল টেস্ট তৈরি করুন', 'Create Model Test')}</span>
              </button>
            </div>
          </div>

          {/* Header & Re-sync */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xs">
            <div>
              <p className="text-xs font-bold text-[#B48A1E] dark:text-[#D4AF37] uppercase tracking-wider">
                Sanad Prep BD · {t('মডেল টেস্ট প্রশাসন', 'Model Test Administration')}
              </p>
              <h3 className="font-black text-slate-900 dark:text-slate-100 text-lg sm:text-xl mt-2">
                {t('বার কাউন্সিল স্পেশাল মডেল টেস্ট ও লাইভ পরীক্ষা নিয়ন্ত্রণ', 'Special Model Tests & Live Exam Launcher')}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t('অ্যাডমিন প্যানেল থেকে যেকোনো সংখ্যক মডেল টেস্ট তৈরি, শিডিউল ও লাইভ চালু বা বন্ধ করুন।', 'Create, schedule, and activate or deactivate any number of model tests on demand.')}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setAdminSelectedQuestionIds([]);
                  setAdminCreateExamContext(undefined);
                  setShowAdminCreateExamModal(true);
                }}
                className="min-h-[40px] px-4 py-2.5 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] text-xs font-bold transition flex items-center gap-1.5 shrink-0 cursor-pointer shadow-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('নতুন মডেল টেস্ট তৈরি', 'Create Test')}</span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  setAdminActionError('');
                  setAdminActionSuccess('');
                  const res = await generateAndSync30ModelTests();
                  if (!res.success) {
                    setAdminActionError(res.message);
                  } else {
                    setAdminActionSuccess(res.message);
                  }
                }}
                className="min-h-[40px] px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#102A43] dark:text-slate-200 border border-slate-300 dark:border-slate-700 text-xs font-bold transition flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{t('ডিফল্ট টেস্ট সিঙ্ক', 'Sync Baseline Tests')}</span>
              </button>
            </div>
          </div>

          {/* Stats Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block">{t('মোট মডেল টেস্ট', 'Total Model Tests')}</span>
              <p className="text-2xl font-black text-[#102A43] dark:text-slate-100 mt-1 tabular-nums">{exams.filter(e => !e.isDeleted && e.type === 'full_mock').length} {t('টি', '')}</p>
            </div>

            <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-emerald-200 dark:border-emerald-800/60 shadow-xs bg-emerald-50/30 dark:bg-emerald-950/20">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 block">
                {t('বর্তমানে চালু আছে', 'Active / Live Now')}
              </span>
              <p className="text-2xl font-black text-emerald-800 dark:text-emerald-400 mt-1 tabular-nums">
                {exams.filter(e => !e.isDeleted && e.type === 'full_mock' && e.isActive).length} {t('টি', '')}
              </p>
            </div>

            <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">{t('বন্ধ / ড্রাফট টেস্ট', 'Inactive / Scheduled')}</span>
              <p className="text-2xl font-black text-slate-700 dark:text-slate-300 mt-1 tabular-nums">
                {exams.filter(e => !e.isDeleted && e.type === 'full_mock' && !e.isActive).length} {t('টি', '')}
              </p>
            </div>
          </div>

          {/* Policy Guide Banner */}
          <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-3">
            <Sparkles className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold text-amber-950 dark:text-amber-100">
                {t('পরীক্ষা চালু ও প্রদর্শন বিধি (Exam Visibility & Launching Rules):', 'Exam Visibility & Launching Rules:')}
              </p>
              <ul className="list-disc list-inside space-y-0.5 text-xs text-amber-800 dark:text-amber-300">
                <li>{t('সকল মডেল টেস্ট ও বিষয়ভিত্তিক সময়বদ্ধ পরীক্ষা শুধুমাত্র সক্রিয় পেইড সাবস্ক্রাইবার ও কমপ্লিমেন্টারি এক্সেসপ্রাপ্ত শিক্ষার্থীদের জন্য উন্মুক্ত।', 'All Model Tests and subject timed exams require an active paid subscription or Owner complimentary access (not included in the 72-hour Free App Tour).')}</li>
                <li>{t('কোনো মডেল টেস্ট Delete করলে তা তালিকা থেকে সরে যাবে, তবে পূর্ববর্তী পরীক্ষার্থীদের ইতিহাস ও লিডারবোর্ড সংরক্ষিত থাকবে।', 'Soft-deleting a model test hides it from active lists while preserving existing candidate exam history and leaderboard entries.')}</li>
              </ul>
            </div>
          </div>

          {/* Search & Filters */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'active', 'inactive', 'trash'] as const).map(f => {
                const activeNonDeleted = mergedAdminExams.filter(e => !e.isDeleted);
                const trashedList = mergedAdminExams.filter(e => e.isDeleted === true);
                const count =
                  f === 'all'
                    ? activeNonDeleted.length
                    : f === 'active'
                      ? activeNonDeleted.filter(e => e.isActive).length
                      : f === 'inactive'
                        ? activeNonDeleted.filter(e => !e.isActive).length
                        : trashedList.length;

                return (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setExamFilter(f)}
                    className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer tabular-nums ${
                      examFilter === f 
                        ? 'bg-[#102A43] dark:bg-[#D4AF37] text-[#D4AF37] dark:text-[#102A43]' 
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    <span>
                      {f === 'all' && t('সকল পরীক্ষা', 'All')}
                      {f === 'active' && t('চালু আছে', 'Active')}
                      {f === 'inactive' && t('বন্ধ আছে', 'Inactive')}
                      {f === 'trash' && t('ট্র্যাশ', 'Trash')}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums opacity-80">
                      ({count})
                    </span>
                  </button>
                );
              })}
              {loadingAdminExams && (
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-slate-400 ml-1" />
              )}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={examSearch}
                onChange={e => setExamSearch(e.target.value)}
                placeholder={t('মডেল টেস্ট খুঁজুন (যেমন: ০১)...', 'Search tests...')}
                className="w-full min-h-[38px] pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#102A43]"
              />
            </div>
          </div>

          {/* Exams Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {mergedAdminExams
              .filter(ex => (examFilter === 'trash' ? ex.isDeleted === true : !ex.isDeleted))
              .filter(ex => {
                if (examFilter === 'active') return ex.isActive;
                if (examFilter === 'inactive') return !ex.isActive;
                return true;
              })
              .filter(ex => {
                if (!examSearch) return true;
                const query = examSearch.toLowerCase();
                return ex.titleBn.toLowerCase().includes(query) || ex.titleEn.toLowerCase().includes(query) || ex.id.toLowerCase().includes(query);
              })
              .map(ex => {
                const isLive = ex.isActive === true;
                const isEditingDate = editingExamDateId === ex.id;
                const examStats = ex.stats;

                return (
                  <div 
                    key={ex.id} 
                    className={`p-5 rounded-2xl bg-white dark:bg-slate-900 border shadow-xs flex flex-col justify-between transition-all ${
                      ex.isDeleted
                        ? 'border-rose-200 dark:border-rose-800/60 opacity-90'
                        : isLive 
                          ? 'border-emerald-300 dark:border-emerald-700/70 ring-1 ring-emerald-200 dark:ring-emerald-800/40' 
                          : 'border-slate-200 dark:border-slate-800 opacity-90'
                    }`}
                  >
                    <div>
                      {/* Top Metadata */}
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs">
                        <div className="flex flex-wrap items-center gap-2 font-bold">
                          <span className={ex.isDeleted ? 'text-rose-600' : isLive ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}>
                            {ex.isDeleted
                              ? t('ট্র্যাশ / মুছে ফেলা', 'TRASHED')
                              : isLive
                                ? t('পরীক্ষা চালু আছে (LIVE)', 'ACTIVE / LIVE')
                                : t('পরীক্ষা বন্ধ (INACTIVE)', 'INACTIVE')}
                          </span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="text-amber-800 dark:text-amber-300">
                            {ex.published === false ? t('ড্রাফট (Unpublished)', 'UNPUBLISHED') : 'PRO ONLY (পেইড)'}
                          </span>
                        </div>

                        <span className="text-xs font-mono tabular-nums font-semibold text-slate-500 dark:text-slate-300">
                          {ex.durationMinutes} {t('মিনিট', 'mins')}
                        </span>
                      </div>

                      {/* Title & Desc */}
                      <h4 className="font-bold text-slate-900 dark:text-slate-100 text-base mb-1">
                        {language === 'bn' ? ex.titleBn : ex.titleEn}
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mb-3 line-clamp-2">
                        {language === 'bn' ? ex.descriptionBn : ex.descriptionEn}
                      </p>

                      {examStats && (
                        <div className="mb-3 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          <span>{t('অংশগ্রহণ:', 'Attempts:')} <strong>{examStats.totalAttempts}</strong></span>
                          <span>{t('গড়:', 'Avg:')} <strong>{examStats.avgScore}</strong></span>
                          <span>{t('পাস:', 'Pass:')} <strong>{examStats.passRate}%</strong></span>
                          <span>{t('সর্বোচ্চ:', 'High:')} <strong>{examStats.highestScore}</strong></span>
                        </div>
                      )}

                      {/* Scheduled / Live Date Section */}
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 mb-4 text-xs space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5 text-[#102A43] dark:text-[#D4AF37]" />
                            <span>{t('লাইভ / প্রকাশের তারিখ (এশিয়া/ঢাকা):', 'Live / Publication Date (Asia/Dhaka):')}</span>
                          </span>
                          <strong className="font-mono tabular-nums text-slate-800 dark:text-slate-200 text-right">
                            {formatModelTestScheduledDateDhaka(ex.liveDate || ex.scheduledDate, language) ||
                              (isLive ? t('লাইভ হয়েছে', 'Live Now') : t('তারিখ নির্ধারিত নয়', 'Not Scheduled'))}
                          </strong>
                        </div>

                        {isEditingDate && (
                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
                            <input
                              type="date"
                              value={scheduledDateInput}
                              onChange={e => setScheduledDateInput(e.target.value)}
                              className="min-h-[34px] p-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 grow font-mono tabular-nums"
                            />
                            <button
                              type="button"
                              onClick={async () => {
                                setAdminActionError('');
                                const res = await toggleExamStatus(ex.id, ex.isActive, scheduledDateInput || '');
                                if (!res.success) {
                                  setAdminActionError(res.error || t('পরীক্ষার তারিখ আপডেট ব্যর্থ হয়েছে।', 'Failed to update exam schedule.'));
                                  return;
                                }
                                setEditingExamDateId(null);
                                void loadAdminExamControls();
                              }}
                              className="min-h-[34px] px-3 py-1.5 bg-[#102A43] text-[#D4AF37] font-bold text-xs rounded-lg cursor-pointer"
                            >
                              {t('সংরক্ষণ', 'Save')}
                            </button>
                            {ex.scheduledDate && (
                              <button
                                type="button"
                                onClick={async () => {
                                  setAdminActionError('');
                                  const res = await toggleExamStatus(ex.id, ex.isActive, '');
                                  if (!res.success) {
                                    setAdminActionError(res.error || t('তারিখ মুছে ফেলা ব্যর্থ হয়েছে।', 'Failed to clear exam date.'));
                                    return;
                                  }
                                  setScheduledDateInput('');
                                  setEditingExamDateId(null);
                                  void loadAdminExamControls();
                                }}
                                className="min-h-[34px] px-2.5 py-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-bold text-xs rounded-lg cursor-pointer"
                              >
                                {t('মুছুন', 'Clear')}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setEditingExamDateId(null)}
                              className="min-h-[34px] px-2 py-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 text-xs cursor-pointer"
                            >
                              {t('বাতিল', 'Cancel')}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Action Controls */}
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-3 text-slate-600 dark:text-slate-300 tabular-nums">
                        <span>{t('প্রশ্ন:', 'MCQs:')} <strong>{ex.questionIds?.length || 100}</strong></span>
                        <span>{t('নেগেটিভ:', 'Neg:')} <strong>-{ex.negativeMarkRatio ?? 0.25}</strong></span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleOpenAttemptsModal(ex)}
                          className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#102A43] dark:text-[#D4AF37] font-bold text-xs border border-slate-300 dark:border-slate-700 cursor-pointer flex items-center gap-1"
                        >
                          <BarChart3 className="w-3.5 h-3.5" />
                          <span>{t('অংশগ্রহণ', 'Attempts')}</span>
                        </button>

                        {ex.isDeleted ? (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                setAdminActionError('');
                                setAdminActionSuccess('');
                                const res = await apiAdminRestoreExam(ex.id);
                                if (!res.ok) {
                                  setAdminActionError(res.message || t('পুনরুদ্ধার ব্যর্থ হয়েছে।', 'Restore failed.'));
                                  return;
                                }
                                setAdminActionSuccess(t('মডেল টেস্ট পুনরুদ্ধার হয়েছে।', 'Model Test restored.'));
                                void loadAdminExamControls();
                              }}
                              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs cursor-pointer flex items-center gap-1"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>{t('পুনরুদ্ধার', 'Restore')}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setAdminActionError('');
                                setPendingPermanentDeleteExam(ex);
                              }}
                              className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs cursor-pointer flex items-center gap-1"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>{t('স্থায়ীভাবে মুছুন', 'Delete Forever')}</span>
                            </button>
                          </>
                        ) : (
                          <>
                            {/* Edit Exam */}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingExam(ex);
                                setShowAdminCreateExamModal(true);
                              }}
                              className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[#102A43] dark:text-slate-100 font-bold text-xs border border-slate-300 dark:border-slate-700 cursor-pointer flex items-center gap-1"
                            >
                              <Edit className="w-3.5 h-3.5 text-[#D4AF37]" />
                              <span>{t('সম্পাদনা', 'Edit')}</span>
                            </button>

                            {/* Toggle Active / Inactive */}
                            <button
                              type="button"
                              onClick={async () => {
                                setAdminActionError('');
                                const res = await toggleExamStatus(ex.id, !isLive);
                                if (!res.success) {
                                  setAdminActionError(res.error || t('পরীক্ষার স্ট্যাটাস পরিবর্তন ব্যর্থ হয়েছে।', 'Failed to update exam status.'));
                                  return;
                                }
                                void loadAdminExamControls();
                              }}
                              className={`min-h-[36px] px-3 py-1.5 rounded-xl font-bold text-xs transition cursor-pointer flex items-center gap-1.5 shadow-xs ${
                                isLive
                                  ? 'bg-rose-100 dark:bg-rose-950/60 hover:bg-rose-200 dark:hover:bg-rose-900/60 text-rose-800 dark:text-rose-300 border border-rose-300 dark:border-rose-800/60'
                                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              }`}
                              title={isLive ? t('পরীক্ষা বন্ধ করুন', 'Deactivate') : t('পরীক্ষা চালু করুন', 'Activate')}
                            >
                              <Play className={`w-3.5 h-3.5 ${isLive ? 'fill-transparent' : 'fill-current'}`} />
                              <span>{isLive ? t('বন্ধ করুন', 'Deactivate') : t('চালু করুন', 'Launch Live')}</span>
                            </button>

                            {/* Quick Date Setter */}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingExamDateId(ex.id);
                                setScheduledDateInput(ex.scheduledDate || getTodayDateInputDhaka());
                              }}
                              className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs border border-slate-300 dark:border-slate-700 cursor-pointer flex items-center gap-1"
                              title={t('তারিখ পরিবর্তন করুন', 'Edit Date')}
                            >
                              <Calendar className="w-3.5 h-3.5" />
                              <span>{t('তারিখ', 'Date')}</span>
                            </button>

                            {/* Soft Delete Exam (disabled for the 3 fixed designated Model Tests) */}
                            {isDesignatedFixedModelTest(ex) ? (
                              <span className="min-h-[36px] px-2.5 py-1.5 rounded-xl text-[11px] font-bold text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 flex items-center gap-1">
                                <Lock className="w-3 h-3" />
                                <span>{t('নির্ধারিত ফিক্সড', 'Fixed')}</span>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setAdminActionError('');
                                  setPendingDeleteExam(ex);
                                }}
                                className="min-h-[36px] px-2.5 py-1.5 rounded-xl text-xs font-bold bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800/60 transition cursor-pointer flex items-center gap-1"
                                title={t('মডেল টেস্ট ট্র্যাশে সরান', 'Move to Trash')}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>{t('মুছুন', 'Trash')}</span>
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* TAB 8: Audit Logs */}
      {activeTab === 'audit' && (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs space-y-4">
          <h3 className="font-bold text-slate-900 dark:text-slate-100 text-sm uppercase tracking-wider">{t('সিস্টেম ও অ্যাডমিন অডিট কার্যতালিকা', 'System Audit Trail')}</h3>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {auditLogs.map(log => (
              <div key={log.id} className="py-2.5 flex items-start justify-between gap-4">
                <div>
                  <span className="font-mono font-bold text-[#102A43] dark:text-[#D4AF37] block mb-0.5">{log.action}</span>
                  <span className="text-slate-600 dark:text-slate-300">{log.details}</span>
                </div>
                <span className="text-slate-400 text-[11px] shrink-0 font-mono tabular-nums">
                  {new Date(log.timestamp).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Rejection Modal */}
      {rejectingPaymentId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 mb-4">
              <h3 className="font-bold text-rose-700 dark:text-rose-400 text-base flex items-center gap-2">
                <XCircle className="w-5 h-5 text-rose-600 dark:text-rose-400" />
                <span>{t('পেমেন্ট রিকোয়েস্ট বাতিলকরণ', 'Reject Payment Request')}</span>
              </h3>
              <button
                type="button"
                onClick={() => setRejectingPaymentId(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 mb-3">
              {t('বাতিল করার কারণ উল্লেখ করুন (শিক্ষার্থী এই কারণটি দেখতে পারবেন):', 'State the reason for rejection:')}
            </p>

            <select
              value={rejectionReasonInput}
              onChange={(e) => setRejectionReasonInput(e.target.value)}
              className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 mb-4 focus:outline-none focus:ring-2 focus:ring-rose-500/30"
            >
              <option value="ভুল ট্রানজাকশন আইডি (TrxID Not Found)">ভুল ট্রানজাকশন আইডি (TrxID Not Found)</option>
              <option value="পরিশোধিত টাকার পরিমাণ অপর্যাপ্ত (Amount Mismatch)">পরিশোধিত টাকার পরিমাণ অপর্যাপ্ত (Amount Mismatch)</option>
              <option value="টাকা ব্যাংক স্টেটমেন্টে জমা হয়নি (No Incoming Fund)">টাকা ব্যাংক স্টেটমেন্টে জমা হয়নি (No Incoming Fund)</option>
              <option value="ভুয়া ট্রানজাকশন তথ্য (Invalid/Fake Submission)">ভুয়া ট্রানজাকশন তথ্য (Invalid/Fake Submission)</option>
            </select>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(processingPaymentId)}
                onClick={() => setRejectingPaymentId(null)}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold disabled:opacity-60 cursor-pointer transition"
              >
                {t('বাতিল', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={Boolean(processingPaymentId)}
                onClick={handleConfirmReject}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer transition"
              >
                {processingPaymentId ? t('বাতিল হচ্ছে...', 'Rejecting...') : t('বাতিল নিশ্চিত করুন', 'Confirm Reject')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Question Modal */}
      {showAddQuestionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-2xl w-full p-6 sm:p-8 shadow-2xl border border-slate-100 dark:border-slate-800 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800 mb-6">
              <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                {t('নতুন প্রশ্ন যোগ করুন (Add Question)', 'Add New Exam Question')}
              </h3>
              <button
                type="button"
                onClick={() => setShowAddQuestionModal(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-bold text-sm transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateQuestion} className="space-y-4 text-xs sm:text-sm">
              {questionModalError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-300 font-semibold text-xs">
                  {questionModalError}
                </div>
              )}
              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">{t('বিষয় (Subject)', 'Subject')}</label>
                <select
                  value={newSubjectId}
                  onChange={(e) => setNewSubjectId(e.target.value)}
                  className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                >
                  {subjects.map(s => (
                    <option key={s.id} value={s.id}>{s.nameBn} ({s.code})</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">{t('প্রশ্ন (বাংলায়)', 'Question Text (Bangla)')}</label>
                <textarea
                  rows={2}
                  required
                  value={newQuestionBn}
                  onChange={(e) => setNewQuestionBn(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  placeholder="যেমন: দেওয়ানী কার্যবিধির কত ধারায় সহজাত ক্ষমতা..."
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[0, 1, 2, 3].map((optIdx) => (
                  <div key={optIdx}>
                    <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                      {t(`অপশন ${['ক', 'খ', 'গ', 'ঘ'][optIdx]}`, `Option ${['A', 'B', 'C', 'D'][optIdx]}`)}
                    </label>
                    <input
                      type="text"
                      required
                      value={newOptionsBn[optIdx]}
                      onChange={(e) => {
                        const next = [...newOptionsBn];
                        next[optIdx] = e.target.value;
                        setNewOptionsBn(next);
                      }}
                      className="w-full min-h-[40px] p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                    />
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">{t('সঠিক অপশন নির্বাচন', 'Correct Option')}</label>
                  <select
                    value={newCorrectOptionIndex}
                    onChange={(e) => setNewCorrectOptionIndex(parseInt(e.target.value, 10))}
                    className="w-full min-h-[40px] p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  >
                    {[0, 1, 2, 3].map((idx) => (
                      <option key={idx} value={idx}>
                        {['ক (Option A)', 'খ (Option B)', 'গ (Option C)', 'ঘ (Option D)'][idx]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">{t('আইনগত ধারা / সূত্র', 'Statutory Section / Ref')}</label>
                  <input
                    type="text"
                    value={newLegalReference}
                    onChange={(e) => setNewLegalReference(e.target.value)}
                    placeholder="যেমন: Section 151, CPC 1908"
                    className="w-full min-h-[40px] p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                </div>
              </div>

              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">{t('আইনগত ব্যাখ্যা (Explanation)', 'Explanation')}</label>
                <textarea
                  rows={2}
                  value={newExplanationBn}
                  onChange={(e) => setNewExplanationBn(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  placeholder="সঠিক উত্তরের আইনি যুক্তি ও ব্যাখ্যা..."
                />
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newIsDemoSample}
                  onChange={(e) => setNewIsDemoSample(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded border-slate-300 dark:border-slate-600 accent-[#102A43] dark:accent-[#D4AF37]"
                />
                <span className="text-xs text-slate-700 dark:text-slate-300">
                  <strong className="block text-[#102A43] dark:text-[#D4AF37]">
                    {t('নমুনা অনুশীলন প্রশ্ন হিসেবে যুক্ত করুন (ঐচ্ছিক)', 'Include in Practice Sample Pool (Optional)')}
                  </strong>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {t(
                      'ডিফল্টভাবে নতুন প্রশ্ন মূল প্রশ্নব্যাংকে যুক্ত হয় (isDemoSample: false)। কেবল স্যাম্পল পুলে রাখতে চাইলে টিক দিন।',
                      'By default, newly created questions belong to the standard question bank (isDemoSample: false).'
                    )}
                  </span>
                </span>
              </label>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowAddQuestionModal(false)}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold cursor-pointer transition"
                >
                  {t('বাতিল', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={isSavingQuestion}
                  className="min-h-[40px] px-5 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] disabled:opacity-60 text-[#D4AF37] border border-[#D4AF37] font-bold cursor-pointer transition"
                >
                  {isSavingQuestion ? t('সংরক্ষণ হচ্ছে...', 'Saving...') : t('সংরক্ষণ করুন', 'Save Question')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Import Questions Modal */}
      <BulkImportModal
        isOpen={showBulkImportModal}
        onClose={() => setShowBulkImportModal(false)}
      />

      {/* Edit Active User Modal */}
      {showEditUserModal && selectedUserToEdit && (
        <EditUserModal
          key={`${selectedUserToEdit.userId}_${selectedUserToEdit.subscriptionId || 'profile'}`}
          user={selectedUserToEdit}
          isOpen={showEditUserModal}
          onClose={() => {
            setShowEditUserModal(false);
            setSelectedUserToEdit(null);
          }}
        />
      )}

      {/* Admin Question Bank Model Test Creator / Editor Modal */}
      <AdminCreateExamModal
        isOpen={showAdminCreateExamModal}
        onClose={() => {
          setShowAdminCreateExamModal(false);
          setAdminCreateExamContext(undefined);
          setEditingExam(null);
          if (activeTab === 'exams') {
            void loadAdminExamControls();
          }
        }}
        preSelectedQuestionIds={adminSelectedQuestionIds}
        initialContext={adminCreateExamContext}
        examToEdit={editingExam}
      />

      {/* Full Package Details Editor Modal */}
      {editingPackage && pkgDetailsForm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 dark:bg-slate-950/85 backdrop-blur-xs overflow-y-auto"
          onClick={() => {
            setEditingPackage(null);
            setPkgDetailsForm(null);
          }}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 max-h-[90vh] overflow-y-auto space-y-4 text-xs"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <span className="text-[10px] font-mono font-bold uppercase text-slate-400 dark:text-slate-500">
                  {t('অপরিবর্তনীয় ক্যাননিকাল আইডি:', 'Immutable Canonical ID:')} {editingPackage.id}
                </span>
                <h3 className="text-lg font-black text-[#102A43] dark:text-slate-100">
                  {t('প্যাকেজের নাম ও বিস্তারিত সম্পাদনা', 'Edit Package Name & Details')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingPackage(null);
                  setPkgDetailsForm(null);
                }}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-pointer transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {pkgDetailsError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 font-semibold">
                {pkgDetailsError}
              </div>
            )}

            <form onSubmit={handleSavePackageDetails} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('প্যাকেজ নাম (বাংলা) [২-৮০ অক্ষর]', 'Package Name (Bangla) [2-80 chars]')}
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={pkgDetailsForm.nameBn}
                    onChange={e => setPkgDetailsForm(f => f && ({ ...f, nameBn: e.target.value }))}
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('প্যাকেজ নাম (ইংরেজি) [২-৮০ অক্ষর]', 'Package Name (English) [2-80 chars]')}
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={pkgDetailsForm.nameEn}
                    onChange={e => setPkgDetailsForm(f => f && ({ ...f, nameEn: e.target.value }))}
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('সংক্ষিপ্ত ট্যাগলাইন (বাংলা)', 'Short Tagline (Bangla)')}
                  </label>
                  <input
                    type="text"
                    maxLength={240}
                    value={pkgDetailsForm.taglineBn}
                    onChange={e => setPkgDetailsForm(f => f && ({ ...f, taglineBn: e.target.value }))}
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('সংক্ষিপ্ত ট্যাগলাইন (ইংরেজি)', 'Short Tagline (English)')}
                  </label>
                  <input
                    type="text"
                    maxLength={240}
                    value={pkgDetailsForm.taglineEn}
                    onChange={e => setPkgDetailsForm(f => f && ({ ...f, taglineEn: e.target.value }))}
                    className="w-full min-h-[40px] p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('বিস্তারিত বিবরণ (বাংলা)', 'Full Description (Bangla)')}
                  </label>
                  <textarea
                    rows={3}
                    maxLength={2000}
                    value={pkgDetailsForm.fullDescriptionBn}
                    onChange={e => setPkgDetailsForm(f => f && ({ ...f, fullDescriptionBn: e.target.value }))}
                    className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('বিস্তারিত বিবরণ (ইংরেজি)', 'Full Description (English)')}
                  </label>
                  <textarea
                    rows={3}
                    maxLength={2000}
                    value={pkgDetailsForm.fullDescriptionEn}
                    onChange={e => setPkgDetailsForm(f => f && ({ ...f, fullDescriptionEn: e.target.value }))}
                    className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('সুবিধাসমূহ — প্রতি লাইনে একটি (বাংলা)', 'Features — 1 per line (Bangla)')}
                  </label>
                  <textarea
                    rows={4}
                    value={pkgDetailsForm.featuresBnText}
                    onChange={e => setPkgDetailsForm(f => f && ({ ...f, featuresBnText: e.target.value }))}
                    className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    {t('সুবিধাসমূহ — প্রতি লাইনে একটি (ইংরেজি)', 'Features — 1 per line (English)')}
                  </label>
                  <textarea
                    rows={4}
                    value={pkgDetailsForm.featuresEnText}
                    onChange={e => setPkgDetailsForm(f => f && ({ ...f, featuresEnText: e.target.value }))}
                    className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">{t('ব্যাজ (বাংলা)', 'Badge (Bn)')}</label>
                  <input
                    type="text"
                    maxLength={60}
                    value={pkgDetailsForm.badgeBn}
                    onChange={e => setPkgDetailsForm(f => f && ({ ...f, badgeBn: e.target.value }))}
                    className="w-full min-h-[38px] p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">{t('ব্যাজ (ইংরেজি)', 'Badge (En)')}</label>
                  <input
                    type="text"
                    maxLength={60}
                    value={pkgDetailsForm.badgeEn}
                    onChange={e => setPkgDetailsForm(f => f && ({ ...f, badgeEn: e.target.value }))}
                    className="w-full min-h-[38px] p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">{t('ক্রম (Order)', 'Display Order')}</label>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={pkgDetailsForm.displayOrder}
                    onChange={e => setPkgDetailsForm(f => f && ({ ...f, displayOrder: Number(e.target.value) }))}
                    className="w-full min-h-[38px] p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono tabular-nums text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">{t('মূল ফি (৳)', 'Base Price (৳)')}</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={pkgDetailsForm.price}
                    onChange={e => setPkgDetailsForm(f => f && ({ ...f, price: Number(e.target.value) }))}
                    className="w-full min-h-[38px] p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono font-bold tabular-nums text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center pt-1">
                {editingPackage.validityType === 'days' && (
                  <div>
                    <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">{t('মেয়াদ (দিন)', 'Duration (Days)')}</label>
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      value={pkgDetailsForm.durationDays}
                      onChange={e => setPkgDetailsForm(f => f && ({ ...f, durationDays: Number(e.target.value) }))}
                      className="w-full min-h-[38px] p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono tabular-nums text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                    />
                  </div>
                )}

                <label className="flex items-center gap-2 font-bold text-slate-700 dark:text-slate-300 cursor-pointer pt-2">
                  <input
                    type="checkbox"
                    checked={pkgDetailsForm.isActive}
                    onChange={e => setPkgDetailsForm(f => f && ({ ...f, isActive: e.target.checked }))}
                    className="w-4 h-4 accent-[#102A43] dark:accent-[#D4AF37]"
                  />
                  <span>{t('প্যাকেজ সক্রিয় (Active / Visible)', 'Package Active / Visible')}</span>
                </label>

                <label className="flex items-center gap-2 font-bold text-slate-700 dark:text-slate-300 cursor-pointer pt-2">
                  <input
                    type="checkbox"
                    checked={pkgDetailsForm.popular}
                    onChange={e => setPkgDetailsForm(f => f && ({ ...f, popular: e.target.checked }))}
                    className="w-4 h-4 accent-[#102A43] dark:accent-[#D4AF37]"
                  />
                  <span>{t('জনপ্রিয় হাইলাইট (Popular)', 'Highlight as Popular')}</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setEditingPackage(null);
                    setPkgDetailsForm(null);
                  }}
                  className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold cursor-pointer transition"
                >
                  {t('বাতিল', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingPackageDetails}
                  className="min-h-[38px] px-5 py-2 rounded-xl bg-[#102A43] hover:bg-[#243B53] disabled:opacity-50 text-[#D4AF37] border border-[#D4AF37] font-bold flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingPackageDetails ? t('সংরক্ষণ হচ্ছে...', 'Saving...') : t('বিস্তারিত সংরক্ষণ করুন', 'Save Package Details')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Model Test Soft Delete Confirmation Modal */}
      {pendingDeleteExam && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 dark:bg-slate-950/85 backdrop-blur-xs"
          onClick={() => !deletingExam && setPendingDeleteExam(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800/60 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-black text-[#102A43] dark:text-slate-100">
                  {t('মডেল টেস্ট অপসারণ নিশ্চিত করুন', 'Confirm Model Test Removal')}
                </h3>
                <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  {language === 'bn' ? pendingDeleteExam.titleBn : pendingDeleteExam.titleEn}
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200 leading-relaxed space-y-1.5">
              <p className="font-bold text-amber-950 dark:text-amber-100">
                {t('নিরাপদ সফট-ডিলিট (Safe Soft Delete):', 'Safe Soft-Delete Guarantee:')}
              </p>
              <p>
                {t(
                  'এই মডেল টেস্টটি শুধু বর্তমান পরীক্ষার তালিকা থেকে সরানো হবে। পূর্বে পরীক্ষায় অংশ নেওয়া শিক্ষার্থীদের ফলাফল (examResults), উত্তরপত্র (examAttempts), ফলাফল ইতিহাস (History) এবং মেরিট লিডারবোর্ডের কোনো ডেটা মুছে ফেলা হবে না।',
                  'This model test will be removed from active listings only. All existing candidate exam attempts, evaluation results, History records, and Leaderboard rankings remain completely intact.'
                )}
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deletingExam}
                onClick={() => setPendingDeleteExam(null)}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer disabled:opacity-50 transition"
              >
                {t('বাতিল', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={deletingExam}
                onClick={async () => {
                  if (deletingExam) return;
                  setDeletingExam(true);
                  setAdminActionError('');
                  setAdminActionSuccess('');
                  try {
                    const res = await softDeleteExam(pendingDeleteExam.id);
                    if (!res.success) {
                      setAdminActionError(res.error || t('মডেল টেস্ট মুছে ফেলা ব্যর্থ হয়েছে।', 'Failed to delete model test.'));
                    } else {
                      setAdminActionSuccess(
                        t(
                          `"${pendingDeleteExam.titleBn}" তালিকা থেকে সফলভাবে অপসারণ করা হয়েছে (ইতিহাস সংরক্ষিত)।`,
                          `"${pendingDeleteExam.titleEn}" moved to Trash (candidate history preserved).`
                        )
                      );
                      setPendingDeleteExam(null);
                      void loadAdminExamControls();
                    }
                  } finally {
                    setDeletingExam(false);
                  }
                }}
                className="min-h-[38px] px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  {deletingExam ? t('অপসারণ হচ্ছে...', 'Deleting...') : t('হ্যাঁ, তালিকা থেকে সরান', 'Confirm Delete')}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Permanent Delete Exam Confirmation Modal */}
      {pendingPermanentDeleteExam && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/75 backdrop-blur-xs"
          onClick={() => !permDeletingExam && setPendingPermanentDeleteExam(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-3xl max-w-md w-full p-6 shadow-2xl border border-rose-200 dark:border-rose-800 space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <h3 className="text-base font-black text-rose-700 dark:text-rose-400">
              {t('মডেল টেস্ট স্থায়ীভাবে মুছে ফেলুন', 'Permanently Delete Model Test')}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {t(
                `আপনি কি "${pendingPermanentDeleteExam.titleBn}" স্থায়ীভাবে মুছে ফেলতে চান? যদি এতে কোনো শিক্ষার্থীর চলমান প্রচেষ্টা থাকে তবে মুছে ফেলা ব্লক করা হবে।`,
                `Permanently delete "${pendingPermanentDeleteExam.titleEn}"? Deletion will be rejected if active in-progress attempts exist.`
              )}
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={permDeletingExam}
                onClick={() => setPendingPermanentDeleteExam(null)}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold cursor-pointer"
              >
                {t('বাতিল', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={permDeletingExam}
                onClick={async () => {
                  setPermDeletingExam(true);
                  setAdminActionError('');
                  try {
                    const res = await apiAdminDeleteExam(pendingPermanentDeleteExam.id, true);
                    if (!res.ok) {
                      setAdminActionError(res.message || t('স্থায়ীভাবে মুছে ফেলা যায়নি।', 'Permanent deletion failed.'));
                    } else {
                      setAdminActionSuccess(t('মডেল টেস্ট স্থায়ীভাবে মুছে ফেলা হয়েছে।', 'Model Test permanently deleted.'));
                      void loadAdminExamControls();
                    }
                    setPendingPermanentDeleteExam(null);
                  } finally {
                    setPermDeletingExam(false);
                  }
                }}
                className="min-h-[38px] px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
              >
                {permDeletingExam ? t('মুছে ফেলা হচ্ছে...', 'Deleting...') : t('স্থায়ীভাবে মুছুন', 'Confirm Permanent Delete')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Exam Attempts & Participation Modal */}
      {attemptsModalExam && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs"
          onClick={() => setAttemptsModalExam(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 max-h-[85vh] flex flex-col space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#B48A1E] dark:text-[#D4AF37]">
                  {t('মডেল টেস্ট অংশগ্রহণ ও ফলাফল', 'Model Test Attempts & Participation')}
                </p>
                <h3 className="text-base font-black text-[#102A43] dark:text-white mt-0.5">
                  {language === 'bn' ? attemptsModalExam.titleBn : attemptsModalExam.titleEn}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setAttemptsModalExam(null)}
                className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-y-auto flex-1 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {loadingAttempts ? (
                <p className="py-8 text-center text-slate-400">{t('অংশগ্রহণ তথ্য লোড হচ্ছে...', 'Loading attempts...')}</p>
              ) : attemptsList.length === 0 ? (
                <p className="py-8 text-center text-slate-400">{t('এই পরীক্ষায় এখনো কোনো অংশগ্রহণ নেই।', 'No candidate attempts recorded yet.')}</p>
              ) : (
                attemptsList.map(att => (
                  <div key={att.attemptId} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-bold text-[#102A43] dark:text-white truncate">
                        {att.studentName}{' '}
                        {att.studentId && (
                          <span className="font-mono text-[10px] text-[#0D9488] ml-1">{att.studentId}</span>
                        )}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {att.studentEmail || att.userId} · {att.status}
                      </p>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0">
                      {att.finalScore !== null && att.finalScore !== undefined ? (
                        <>
                          <p className="font-black text-[#102A43] dark:text-[#D4AF37]">
                            {att.finalScore}/{att.totalQuestions ?? 100} ({att.percentage ?? 0}%)
                          </p>
                          <p className={`text-[10px] font-bold ${att.passed ? 'text-emerald-600' : 'text-rose-500'}`}>
                            {att.passed ? 'PASSED' : 'FAILED'}
                          </p>
                        </>
                      ) : (
                        <span className="text-amber-600 font-bold">IN PROGRESS</span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
