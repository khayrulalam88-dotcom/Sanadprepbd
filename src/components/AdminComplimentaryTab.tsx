import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Gift,
  History,
  RefreshCw,
  Search,
  ShieldCheck,
  UserCheck,
  XCircle
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  apiAdminExtendComplimentaryAccess,
  apiAdminFetchComplimentaryAccess,
  apiAdminFetchStudentSyllabusProgress,
  apiAdminGrantComplimentaryAccess,
  apiAdminRevokeComplimentaryAccess,
  apiAdminSearchStudents,
  apiAdminVerifyStudentEmail
} from '../lib/api';
import { formatBarCouncilExamDateDhaka } from '../lib/dateTimeDhaka';
import {
  COMPLIMENTARY_CANONICAL_PACKAGE_IDS,
  type AdminStudentSearchItem,
  type ComplimentaryCanonicalPackageId,
  type ComplimentaryPackageAccess,
  type ComplimentaryPackageAuditEntry,
  type SyllabusProgressDashboard
} from '../types';

const PACKAGE_META: Record<
  ComplimentaryCanonicalPackageId,
  { nameBn: string; nameEn: string; defaultDays: number }
> = {
  pkg_pro_mock: {
    nameBn: 'প্রো মডেল টেস্ট পাস',
    nameEn: 'Pro Mock Pass',
    defaultDays: 30
  },
  pkg_monthly: {
    nameBn: 'মান্থলি সাবস্ক্রিপশন পাস',
    nameEn: 'Monthly Pass',
    defaultDays: 30
  },
  pkg_long_course: {
    nameBn: 'লং কোর্স পাস',
    nameEn: 'Long Course Pass',
    defaultDays: 90
  },
  pkg_exam_pass: {
    nameBn: 'বার কাউন্সিল এক্সাম পাস',
    nameEn: 'Bar Council Exam Pass',
    defaultDays: 120
  }
};

const QUICK_DAY_PRESETS = [7, 15, 30, 60, 90, 180, 365];

function formatDaysLeft(expiresAt: string): number {
  const expMs = Date.parse(expiresAt);
  if (!Number.isFinite(expMs)) return 0;
  return Math.max(0, Math.ceil((expMs - Date.now()) / (24 * 60 * 60 * 1000)));
}

export const AdminComplimentaryTab: React.FC = () => {
  const { language, t, examDateConfig } = useApp();

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [students, setStudents] = useState<AdminStudentSearchItem[]>([]);
  const [searching, setSearching] = useState<boolean>(false);
  const [authDirectoryPartial, setAuthDirectoryPartial] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState<AdminStudentSearchItem | null>(null);

  const [records, setRecords] = useState<ComplimentaryPackageAccess[]>([]);
  const [auditLogs, setAuditLogs] = useState<ComplimentaryPackageAuditEntry[]>([]);
  const [loadingLedger, setLoadingLedger] = useState<boolean>(false);

  const [selectedPackageId, setSelectedPackageId] = useState<ComplimentaryCanonicalPackageId>('pkg_monthly');
  const [durationDaysInput, setDurationDaysInput] = useState<string>('30');
  const [extendDaysInput, setExtendDaysInput] = useState<string>('15');
  const [notesInput, setNotesInput] = useState<string>('');
  const [revokeReasonInput, setRevokeReasonInput] = useState<string>('');
  const [showReplacePrompt, setShowReplacePrompt] = useState<boolean>(false);

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string>('');
  const [actionSuccess, setActionSuccess] = useState<string>('');
  const [studentSyllabus, setStudentSyllabus] = useState<SyllabusProgressDashboard | null>(null);
  const [loadingSyllabus, setLoadingSyllabus] = useState<boolean>(false);

  const loadLedger = useCallback(async () => {
    setLoadingLedger(true);
    try {
      const res = await apiAdminFetchComplimentaryAccess();
      if (res.ok && res.data) {
        setRecords(res.data.records || []);
        setAuditLogs(res.data.auditLogs || []);
      }
    } finally {
      setLoadingLedger(false);
    }
  }, []);

  const searchStudents = useCallback(async (q: string) => {
    setSearching(true);
    try {
      const res = await apiAdminSearchStudents(q, 50);
      if (res.ok && res.data) {
        const list = res.data.students || [];
        setAuthDirectoryPartial(res.data.authDirectoryPartial === true);
        setStudents(list);
        setSelectedStudent(prev => (prev ? list.find(s => s.uid === prev.uid) || prev : null));
      } else if (res.message) {
        setActionError(res.message);
      }
    } finally {
      setSearching(false);
    }
  }, []);

  const handleManualEmailVerification = useCallback(async () => {
    if (!selectedStudent || selectedStudent.emailVerified !== false || submitting) return;

    setSubmitting(true);
    setActionError('');
    setActionSuccess('');

    try {
      const res = await apiAdminVerifyStudentEmail(selectedStudent.uid);

      if (!res.ok || !res.data?.success) {
        setActionError(res.message || t('ইমেইল ভেরিফিকেশন সম্পন্ন হয়নি।', 'Email verification could not be completed.'));
        return;
      }

      setSelectedStudent(prev =>
        prev?.uid === selectedStudent.uid ? { ...prev, emailVerified: true } : prev
      );
      setStudents(prev =>
        prev.map(student =>
          student.uid === selectedStudent.uid
            ? { ...student, emailVerified: true }
            : student
        )
      );

      setActionSuccess(
        res.data.alreadyVerified
          ? t('শিক্ষার্থীর ইমেইল আগেই ভেরিফাই করা আছে।', 'Student email was already verified.')
          : t('শিক্ষার্থীর ইমেইল সফলভাবে ভেরিফাই করা হয়েছে।', 'Student email verified successfully.')
      );

      await searchStudents(searchQuery);
    } catch {
      setActionError(t('ইমেইল ভেরিফিকেশনে সমস্যা হয়েছে। আবার চেষ্টা করুন।', 'Email verification failed. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  }, [selectedStudent, submitting, t, searchStudents, searchQuery]);
  useEffect(() => {
    void loadLedger();
    void searchStudents('');
  }, [loadLedger, searchStudents]);

  const loadStudentSyllabus = useCallback(async (uid: string) => {
    setLoadingSyllabus(true);
    try {
      const res = await apiAdminFetchStudentSyllabusProgress(uid);
      if (res.ok && res.data?.dashboard) {
        setStudentSyllabus(res.data.dashboard);
      } else {
        setStudentSyllabus(null);
      }
    } finally {
      setLoadingSyllabus(false);
    }
  }, []);

  const recordByUserId = useMemo(() => {
    const map = new Map<string, ComplimentaryPackageAccess>();
    records.forEach(r => map.set(r.userId, r));
    return map;
  }, [records]);

  const selectedComplimentaryRecord = useMemo(() => {
    if (!selectedStudent) return null;
    return recordByUserId.get(selectedStudent.uid) || selectedStudent.complimentaryAccess || null;
  }, [recordByUserId, selectedStudent]);

  const hasActiveComplimentaryOnSelected = useMemo(() => {
    if (!selectedComplimentaryRecord) return false;
    return (
      selectedComplimentaryRecord.status === 'active' &&
      Date.parse(selectedComplimentaryRecord.expiresAt) > Date.now()
    );
  }, [selectedComplimentaryRecord]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActionError('');
    void searchStudents(searchQuery);
  };

  const handleGrant = async (mode: 'grant' | 'replace' = 'grant') => {
    if (!selectedStudent) {
      setActionError(t('অনুগ্রহ করে প্রথমে একজন শিক্ষার্থী নির্বাচন করুন।', 'Please select a registered student first.'));
      return;
    }
    const parsedDays = Number(durationDaysInput);
    if (!Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > 1825) {
      setActionError(t('মেয়াদ ১ থেকে ১৮২৫ দিনের মধ্যে একটি পূর্ণ সংখ্যা হতে হবে।', 'Duration must be an integer between 1 and 1825 days.'));
      return;
    }

    setSubmitting(true);
    setActionError('');
    setActionSuccess('');
    setShowReplacePrompt(false);

    try {
      const res = await apiAdminGrantComplimentaryAccess({
        userId: selectedStudent.uid,
        packageId: selectedPackageId,
        durationDays: parsedDays,
        mode,
        notes: notesInput.trim() || undefined
      });
      if (!res.ok || !res.data?.success) {
        if (res.code === 'DUPLICATE_COMPLIMENTARY_ACCESS') {
          setShowReplacePrompt(true);
          setActionError(
            t(
              'এই শিক্ষার্থীর ইতিমধ্যে একটি সক্রিয় কমপ্লিমেন্টারি প্যাকেজ রয়েছে। প্রতিস্থাপন (Replace) অথবা মেয়াদ বৃদ্ধি (Extend) করুন।',
              'Student already has an active complimentary package. Choose Replace or Extend instead.'
            )
          );
        } else {
          setActionError(res.message || t('কমপ্লিমেন্টারি প্যাকেজ প্রদান ব্যর্থ হয়েছে।', 'Failed to grant complimentary access.'));
        }
        return;
      }

      setActionSuccess(
        res.data.action === 'REPLACE'
          ? t(
              `${selectedStudent.name}-এর কমপ্লিমেন্টারি প্যাকেজ প্রতিস্থাপন করা হয়েছে (${parsedDays} দিন)।`,
              `Replaced complimentary package for ${selectedStudent.name} (${parsedDays} days).`
            )
          : t(
              `${selectedStudent.name}-কে বিনামূল্যে ${parsedDays} দিনের কমপ্লিমেন্টারি এক্সেস প্রদান করা হয়েছে।`,
              `Granted complimentary access to ${selectedStudent.name} for ${parsedDays} days.`
            )
      );
      setNotesInput('');
      await Promise.all([loadLedger(), searchStudents(searchQuery)]);
    } finally {
      setSubmitting(false);
    }
  };

  const handleExtend = async () => {
    if (!selectedStudent) return;
    const parsedDays = Number(extendDaysInput);
    if (!Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > 1825) {
      setActionError(t('অতিরিক্ত দিন ১ থেকে ১৮২৫-এর মধ্যে হতে হবে।', 'Additional days must be between 1 and 1825.'));
      return;
    }

    setSubmitting(true);
    setActionError('');
    setActionSuccess('');

    try {
      const res = await apiAdminExtendComplimentaryAccess({
        userId: selectedStudent.uid,
        additionalDays: parsedDays,
        packageId: selectedPackageId,
        notes: notesInput.trim() || undefined
      });
      if (!res.ok || !res.data?.success) {
        setActionError(res.message || t('মেয়াদ বাড়ানো ব্যর্থ হয়েছে।', 'Failed to extend complimentary access.'));
        return;
      }
      setActionSuccess(
        t(
          `${selectedStudent.name}-এর কমপ্লিমেন্টারি এক্সেস আরও ${parsedDays} দিন বাড়ানো হয়েছে।`,
          `Extended complimentary access for ${selectedStudent.name} by ${parsedDays} days.`
        )
      );
      setNotesInput('');
      await Promise.all([loadLedger(), searchStudents(searchQuery)]);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async () => {
    if (!selectedStudent) return;
    setSubmitting(true);
    setActionError('');
    setActionSuccess('');

    try {
      const res = await apiAdminRevokeComplimentaryAccess({
        userId: selectedStudent.uid,
        reason: revokeReasonInput.trim() || 'Revoked by Owner Admin'
      });
      if (!res.ok || !res.data?.success) {
        setActionError(res.message || t('এক্সেস বাতিল করা যায়নি।', 'Failed to revoke complimentary access.'));
        return;
      }
      setActionSuccess(
        t(
          `${selectedStudent.name}-এর কমপ্লিমেন্টারি এক্সেস বাতিল করা হয়েছে।`,
          `Revoked complimentary access for ${selectedStudent.name}.`
        )
      );
      setRevokeReasonInput('');
      await Promise.all([loadLedger(), searchStudents(searchQuery)]);
    } finally {
      setSubmitting(false);
    }
  };

  const getTierLabel = (tier: AdminStudentSearchItem['effectiveAccessSource']) => {
    if (tier === 'paid') return { text: t('পেইড পাস', 'Paid'), cls: 'text-emerald-700 dark:text-emerald-400' };
    if (tier === 'complimentary') return { text: t('কমপ্লিমেন্টারি', 'Complimentary'), cls: 'text-[#0D9488] dark:text-teal-400' };
    if (tier === 'free_trial') return { text: t('ফ্রি অ্যাক্সেস', 'Free Access'), cls: 'text-slate-500 dark:text-slate-400' };
    return { text: t('ফ্রি', 'Free'), cls: 'text-slate-500 dark:text-slate-400' };
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center shrink-0">
            <Gift className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-[#102A43] dark:text-white">
              {t('অ্যাডমিন কমপ্লিমেন্টারি প্যাকেজ এক্সেস', 'Admin Complimentary Package Access')}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 max-w-2xl leading-relaxed">
              {t(
                'পেমেন্ট ছাড়াই নিবন্ধিত যেকোনো শিক্ষার্থীকে বিদ্যমান যেকোনো প্যাকেজের সম্পূর্ণ সুবিধা (৫টি পেইড ফিচার) নির্দিষ্ট মেয়াদের জন্য দিন। এটি পেইড রেভিনিউ হিসাবের বাইরে থাকে এবং সকল অ্যাকশন অডিট লগে সংরক্ষিত হয়।',
                'Grant any canonical package (all 5 capabilities unlocked) free of charge to any registered student with custom days. Excluded from paid revenue reports and audited in full.'
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            void loadLedger();
            void searchStudents(searchQuery);
          }}
          className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-[#102A43] dark:text-slate-200 hover:border-[#D4AF37] flex items-center gap-1.5 self-start cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingLedger || searching ? 'animate-spin' : ''}`} />
          <span>{t('তথ্য রিফ্রেশ', 'Refresh')}</span>
        </button>
      </div>

      {actionError && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-semibold flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{actionError}</span>
          </span>
          <button type="button" onClick={() => setActionError('')} className="cursor-pointer font-bold">✕</button>
        </div>
      )}

      {actionSuccess && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 text-xs font-semibold flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{actionSuccess}</span>
          </span>
          <button type="button" onClick={() => setActionSuccess('')} className="cursor-pointer font-bold">✕</button>
        </div>
      )}

      {/* Search + Assignment Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Registered Student Search & Selector */}
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#102A43] dark:text-white flex items-center gap-2">
              <Search className="w-4 h-4 text-[#D4AF37]" />
              <span>{t('১. নিবন্ধিত শিক্ষার্থী খুঁজুন', '1. Search Registered Student')}</span>
            </h3>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {students.length} {t('জন পাওয়া গেছে', 'found')}
            </span>
          </div>

          {authDirectoryPartial && <p role="status" className="text-xs text-amber-700 dark:text-amber-300">{t("সম্পূর্ণ নিবন্ধন তালিকা আপাতত পাওয়া যাচ্ছে না। সংরক্ষিত শিক্ষার্থী দেখানো হচ্ছে।", "The complete authentication directory is temporarily unavailable. Showing saved student profiles.")}</p>}
          <form onSubmit={handleSearchSubmit} className="flex gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder={t('নাম, ইমেইল, মোবাইল, SPB-ID বা UID লিখুন...', 'Search by name, email, phone, SPB-ID, or UID...')}
              className="flex-1 min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#D4AF37]"
            />
            <button
              type="submit"
              disabled={searching}
              className="px-4 py-2 rounded-xl bg-[#102A43] text-[#D4AF37] font-bold text-xs cursor-pointer disabled:opacity-60"
            >
              {searching ? t('খুঁজছে...', 'Searching...') : t('খুঁজুন', 'Search')}
            </button>
          </form>

          <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
            {students.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                {searching ? t('শিক্ষার্থী তালিকা লোড হচ্ছে...', 'Loading students...') : t('কোনো শিক্ষার্থী পাওয়া যায়নি।', 'No matching students found.')}
              </div>
            ) : (
              students.map(student => {
                const isSelected = selectedStudent?.uid === student.uid;
                const tier = getTierLabel(student.effectiveAccessSource);
                const compRec = recordByUserId.get(student.uid) || student.complimentaryAccess;
                const compActive = compRec && compRec.status === 'active' && Date.parse(compRec.expiresAt) > Date.now();
                return (
                  <button
                    key={student.uid}
                    type="button"
                    onClick={() => {
                      setSelectedStudent(student);
                      setShowReplacePrompt(false);
                      setActionError('');
                      setStudentSyllabus(null);
                      if (compRec?.packageId) {
                        setSelectedPackageId(compRec.packageId);
                      }
                      void loadStudentSyllabus(student.uid);
                    }}
                    className={`w-full text-left p-3.5 transition cursor-pointer flex items-start justify-between gap-3 ${
                      isSelected
                        ? 'bg-[#102A43]/5 dark:bg-[#D4AF37]/10'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[#102A43] dark:text-white">
                        <span className="truncate">{student.name || 'শিক্ষার্থী'}</span>
                        {student.studentId && (
                          <span className="font-mono text-[10px] text-[#0D9488] dark:text-teal-400 tabular-nums">
                            {student.studentId}
                          </span>
                        )}
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span className={tier.cls}>{tier.text}</span>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                        {student.email || t('ইমেইল নেই', 'No email')}
                        {student.phone ? ` · ${student.phone}` : ''}
                      </p>
                      <p className="text-[10px] font-mono text-slate-400 truncate">UID: {student.uid}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      {compActive && compRec ? (
                        <span className="text-[11px] font-mono tabular-nums font-bold text-[#0D9488] dark:text-teal-400">
                          {formatDaysLeft(compRec.expiresAt)}d
                        </span>
                      ) : isSelected ? (
                        <UserCheck className="w-4 h-4 text-[#D4AF37]" />
                      ) : null}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Grant / Replace / Extend / Revoke Controls */}
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-5">
          <h3 className="text-sm font-bold text-[#102A43] dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#D4AF37]" />
            <span>{t('২. কমপ্লিমেন্টারি এক্সেস পরিচালনা', '2. Manage Complimentary Access')}</span>
          </h3>

          {!selectedStudent ? (
            <div className="p-8 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
              {t('বাম পাশের তালিকা থেকে একজন শিক্ষার্থী নির্বাচন করুন।', 'Select a student from the left list to inspect and manage complimentary access.')}
            </div>
          ) : (
            <div className="space-y-5">
              {/* Student Current Status Card */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-[#102A43] dark:text-white flex flex-wrap items-center gap-2">
                      <span>{selectedStudent.name}</span>
                      {selectedStudent.studentId && (
                        <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-[#102A43] text-[#D4AF37] tabular-nums">
                          {selectedStudent.studentId}
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {selectedStudent.email || selectedStudent.uid} {selectedStudent.phone ? `· ${selectedStudent.phone}` : ''}
                    </p>
                  </div>
                  <span className={`text-xs font-bold ${getTierLabel(selectedStudent.effectiveAccessSource).cls}`}>
                    {getTierLabel(selectedStudent.effectiveAccessSource).text}
                  </span>
                </div>

                <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs">
                    <span className="text-slate-500 dark:text-slate-400">
                      {t('ইমেইল ভেরিফিকেশন:', 'Email verification:')}
                    </span>
                    {selectedStudent.emailVerified === true ? (
                      <span className="ml-2 inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 size={13} />
                        {t('ভেরিফাইড', 'Verified')}
                      </span>
                    ) : selectedStudent.emailVerified === false ? (
                      <span className="ml-2 inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-400">
                        <XCircle size={13} />
                        {t('ভেরিফাই করা হয়নি', 'Not verified')}
                      </span>
                    ) : (
                      <span className="ml-2 font-semibold text-slate-400">
                        {t('স্ট্যাটাস পাওয়া যায়নি', 'Status unavailable')}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleManualEmailVerification()}
                    disabled={selectedStudent.emailVerified !== false || submitting}
                    className="rounded-lg px-3 py-1.5 text-xs font-bold bg-[#102A43] text-white hover:bg-[#183B59] disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {submitting
                      ? t('প্রক্রিয়াধীন...', 'Processing...')
                      : t('ম্যানুয়ালি ভেরিফাই', 'Verify manually')}
                  </button>
                </div>
                {/* Syllabus Progress Readout for Owner Admin */}
                <div className="pt-2 border-t border-slate-200 dark:border-slate-700 text-[11px] flex flex-wrap items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">
                    {t('সিলেবাস অগ্রগতি:', 'Syllabus Progress:')}
                  </span>
                  {loadingSyllabus ? (
                    <span className="text-slate-400">{t('হিসাব হচ্ছে...', 'Loading...')}</span>
                  ) : studentSyllabus ? (
                    <span className="font-mono font-bold text-[#0D9488] dark:text-teal-400 tabular-nums">
                      {studentSyllabus.overallPercentage}% ({studentSyllabus.completedItems}/{studentSyllabus.totalItems})
                    </span>
                  ) : (
                    <span className="text-slate-400">-</span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-slate-200 dark:border-slate-700 text-[11px]">
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block">{t('পেইড সাবস্ক্রিপশন:', 'Paid Subscription:')}</span>
                    <strong className="text-slate-800 dark:text-slate-200">
                      {selectedStudent.paidSubscription && Date.parse(selectedStudent.paidSubscription.expiresAt) > Date.now()
                        ? `${selectedStudent.paidSubscription.packageNameEn} (${formatDaysLeft(selectedStudent.paidSubscription.expiresAt)}d)`
                        : t('নেই (অপরিবর্তিত থাকবে)', 'None (Preserved)')}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block">{t('কমপ্লিমেন্টারি অবস্থা:', 'Complimentary Status:')}</span>
                    {selectedComplimentaryRecord ? (
                      <strong className={hasActiveComplimentaryOnSelected ? 'text-[#0D9488] dark:text-teal-400' : 'text-rose-600 dark:text-rose-400'}>
                        {language === 'bn' ? selectedComplimentaryRecord.packageNameBn : selectedComplimentaryRecord.packageNameEn} ·{' '}
                        {selectedComplimentaryRecord.status.toUpperCase()}
                        {hasActiveComplimentaryOnSelected ? ` (${formatDaysLeft(selectedComplimentaryRecord.expiresAt)}d)` : ''}
                      </strong>
                    ) : (
                      <strong className="text-slate-500">{t('কখনো দেওয়া হয়নি', 'Never granted')}</strong>
                    )}
                  </div>
                </div>

                {selectedComplimentaryRecord && (
                  <div className="flex flex-wrap gap-3 text-[11px] text-slate-600 dark:text-slate-400 pt-1 tabular-nums">
                    <span>
                      {t('শুরু:', 'Start:')} <strong>{formatBarCouncilExamDateDhaka(selectedComplimentaryRecord.startedAt, language, true) || '-'}</strong>
                    </span>
                    <span>
                      {t('মেয়াদ শেষ:', 'Expires:')} <strong>{formatBarCouncilExamDateDhaka(selectedComplimentaryRecord.expiresAt, language, true) || '-'}</strong>
                      {' '}({examDateConfig.timezone})
                    </span>
                  </div>
                )}
              </div>

              {/* Package Selector */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                  {t('প্যাকেজ নির্বাচন করুন (৫টি সুবিধাই চালু থাকবে)', 'Select Canonical Package (All 5 capabilities unlocked)')}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {COMPLIMENTARY_CANONICAL_PACKAGE_IDS.map(pkgId => {
                    const meta = PACKAGE_META[pkgId];
                    const active = selectedPackageId === pkgId;
                    return (
                      <button
                        key={pkgId}
                        type="button"
                        onClick={() => setSelectedPackageId(pkgId)}
                        className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                          active
                            ? 'bg-[#102A43] text-white border-[#D4AF37]'
                            : 'bg-slate-50 dark:bg-slate-800/70 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#D4AF37]'
                        }`}
                      >
                        <div className="text-xs font-bold">{language === 'bn' ? meta.nameBn : meta.nameEn}</div>
                        <div className={`text-[10px] font-mono mt-0.5 ${active ? 'text-[#D4AF37]' : 'text-slate-400'}`}>{pkgId}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Duration Days + Quick Presets */}
              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                  {t('মেয়াদকাল (দিন — কাস্টম সংখ্যা লিখুন)', 'Access Duration (Custom Days: 1–1825)')}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_DAY_PRESETS.map(d => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDurationDaysInput(String(d))}
                      className={`px-2.5 py-1 rounded-lg border text-xs font-mono tabular-nums font-bold cursor-pointer ${
                        durationDaysInput === String(d)
                          ? 'bg-[#102A43] text-[#D4AF37] border-[#D4AF37]'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {d}d
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={1}
                  max={1825}
                  value={durationDaysInput}
                  onChange={e => setDurationDaysInput(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono tabular-nums text-xs font-bold text-slate-900 dark:text-white"
                />
              </div>

              {/* Optional Admin Note */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                  {t('প্রশাসনিক নোট (ঐচ্ছিক)', 'Admin Note (Optional)')}
                </label>
                <input
                  type="text"
                  maxLength={500}
                  value={notesInput}
                  onChange={e => setNotesInput(e.target.value)}
                  placeholder={t('যেমন: স্কলারশিপ / অফলাইন স্টুডেন্ট / ম্যানুয়াল ভেরিফিকেশন', 'e.g., Scholarship / Offline cohort / Courtesy grant')}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                />
              </div>

              {/* Primary Grant / Replace Action */}
              <div className="flex flex-wrap gap-2">
                {!hasActiveComplimentaryOnSelected ? (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleGrant('grant')}
                    className="flex-1 min-h-[42px] px-4 py-2.5 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <Gift className="w-4 h-4" />
                    <span>{t('বিনামূল্যে প্যাকেজ প্রদান করুন', 'Grant Complimentary Access')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleGrant('replace')}
                    className="flex-1 min-h-[42px] px-4 py-2.5 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>{t('প্যাকেজ প্রতিস্থাপন করুন (Replace)', 'Replace Complimentary Package')}</span>
                  </button>
                )}

                {showReplacePrompt && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleGrant('replace')}
                    className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs cursor-pointer"
                  >
                    {t('নিশ্চিত প্রতিস্থাপন', 'Confirm Replace')}
                  </button>
                )}
              </div>

              {/* Extend & Revoke Box (only if a record exists) */}
              {selectedComplimentaryRecord && selectedComplimentaryRecord.status !== 'revoked' && (
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <CalendarClock className="w-3.5 h-3.5 text-[#0D9488]" />
                      <span>{t('মেয়াদ বৃদ্ধি (দিন)', 'Extend Duration (Days)')}</span>
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        min={1}
                        max={1825}
                        value={extendDaysInput}
                        onChange={e => setExtendDaysInput(e.target.value)}
                        className="w-24 min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono tabular-nums text-xs font-bold"
                      />
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleExtend()}
                        className="flex-1 min-h-[38px] px-3 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-bold text-xs cursor-pointer disabled:opacity-60"
                      >
                        {t('মেয়াদ বাড়ান', 'Extend')}
                      </button>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-900/60 space-y-2">
                    <label className="text-xs font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                      <XCircle className="w-3.5 h-3.5" />
                      <span>{t('এক্সেস বাতিল (Revoke)', 'Revoke Access')}</span>
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={revokeReasonInput}
                        onChange={e => setRevokeReasonInput(e.target.value)}
                        placeholder={t('বাতিলের কারণ...', 'Reason...')}
                        className="flex-1 min-h-[38px] px-2.5 rounded-lg border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-800 text-xs"
                      />
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleRevoke()}
                        className="min-h-[38px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs cursor-pointer disabled:opacity-60"
                      >
                        {t('বাতিল', 'Revoke')}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Records & Audit Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#102A43] dark:text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#D4AF37]" />
              <span>{t('কমপ্লিমেন্টারি এক্সেস তালিকা', 'Complimentary Records')} ({records.length})</span>
            </h3>
          </div>
          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {records.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                {t('এখনো কোনো কমপ্লিমেন্টারি এক্সেস দেওয়া হয়নি।', 'No complimentary grants recorded yet.')}
              </div>
            ) : (
              records.map(r => {
                const active = r.status === 'active' && Date.parse(r.expiresAt) > Date.now();
                return (
                  <div key={r.userId} className="p-4 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <strong className="text-[#102A43] dark:text-white">{r.studentName || r.studentEmail || r.userId}</strong>
                      <span className={`font-bold ${active ? 'text-[#0D9488] dark:text-teal-400' : 'text-rose-600 dark:text-rose-400'}`}>
                        {active ? `${formatDaysLeft(r.expiresAt)}d left` : r.status.toUpperCase()}
                      </span>
                    </div>
                    <div className="text-slate-600 dark:text-slate-300">
                      {language === 'bn' ? r.packageNameBn : r.packageNameEn} · {r.durationDays}d
                    </div>
                    <div className="text-[11px] text-slate-400 tabular-nums">
                      {formatBarCouncilExamDateDhaka(r.startedAt, language, true)} → {formatBarCouncilExamDateDhaka(r.expiresAt, language, true)}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#102A43] dark:text-white flex items-center gap-2">
              <History className="w-4 h-4 text-[#D4AF37]" />
              <span>{t('কমপ্লিমেন্টারি অডিট লগ', 'Complimentary Audit Trail')} ({auditLogs.length})</span>
            </h3>
          </div>
          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {auditLogs.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                {t('কোনো অডিট লগ নেই।', 'No audit logs yet.')}
              </div>
            ) : (
              auditLogs.map(log => (
                <div key={log.id} className="p-4 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-[#102A43] dark:text-[#D4AF37]">{log.action}</span>
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      {formatBarCouncilExamDateDhaka(log.timestamp, language, true)}
                    </span>
                  </div>
                  <div className="text-slate-700 dark:text-slate-200">
                    {log.studentName || log.studentEmail || log.userId} · {language === 'bn' ? log.packageNameBn : log.packageNameEn} ({log.durationDays}d)
                  </div>
                  {(log.notes || log.reason) && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {log.notes || log.reason}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
