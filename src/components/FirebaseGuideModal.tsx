import React from 'react';
import { useApp } from '../context/AppContext';
import { 
  X, 
  Database, 
  CheckCircle2, 
  Lock, 
  Layers, 
  ShieldCheck, 
  ExternalLink,
  Server
} from 'lucide-react';

export const FirebaseGuideModal: React.FC = () => {
  const { language, t, showFirebaseGuide, setShowFirebaseGuide, isFirebaseActive, firebaseProjectDetails } = useApp();

  if (!showFirebaseGuide) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-xs">
      <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-2xl w-full p-6 sm:p-8 shadow-2xl border border-slate-100 dark:border-slate-800 max-h-[90vh] overflow-y-auto relative animate-in fade-in zoom-in-95">
        
        <button
          onClick={() => setShowFirebaseGuide(false)}
          className="absolute right-5 top-5 min-h-[36px] min-w-[36px] p-1.5 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer transition"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-4">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 text-[#102A43] dark:text-[#D4AF37] flex items-center justify-center shrink-0">
            <Database className="w-6 h-6 text-[#D4AF37]" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-[#D4AF37] uppercase tracking-wider bg-[#102A43] px-2.5 py-0.5 rounded border border-[#D4AF37]/30">
                Sanad Prep BD Cloud Architecture
              </span>
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold ${
                isFirebaseActive
                  ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800/60'
                  : 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200'
              }`}>
                <span className={`w-2 h-2 rounded-full ${isFirebaseActive ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                <span>{isFirebaseActive ? t('সংযুক্ত ও সক্রিয় (Active)', 'Connected & Active') : t('কনফিগারেশন অপেক্ষমান', 'Pending Setup')}</span>
              </span>
            </div>
            <h2 className="text-xl font-black text-[#102A43] dark:text-slate-100 mt-1">
              {t('সিস্টেম অথেনটিকেশন ও ক্লাউড ডাটাবেজ গাইড', 'Cloud Auth & Database Architecture Guide')}
            </h2>
          </div>
        </div>

        {/* Live Config Summary Box */}
        {isFirebaseActive && (
          <div className="mb-6 p-4 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 space-y-2">
            <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300 font-bold text-xs">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>{t('ক্লাউড ডাটাবেজ সফলভাবে কানেক্টেড!', 'Cloud Database Successfully Initialized!')}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono text-slate-700 dark:text-slate-300 pt-1">
              <div className="bg-white/80 dark:bg-slate-800/80 p-2 rounded-lg border border-emerald-100 dark:border-emerald-800/40">
                <span className="text-slate-400 block text-[10px]">Project ID:</span>
                <strong className="text-[#102A43] dark:text-slate-100">{firebaseProjectDetails.projectId}</strong>
              </div>
              <div className="bg-white/80 dark:bg-slate-800/80 p-2 rounded-lg border border-emerald-100 dark:border-emerald-800/40">
                <span className="text-slate-400 block text-[10px]">Database ID:</span>
                <strong className="text-[#102A43] dark:text-slate-100 truncate block" title={firebaseProjectDetails.databaseId}>{firebaseProjectDetails.databaseId}</strong>
              </div>
            </div>
          </div>
        )}

        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-6">
          {t(
            'Sanad Prep BD প্ল্যাটফর্মে নিরাপদ অ্যাকাউন্ট অথেনটিকেশন এবং ক্লাউড ডাটাবেজ প্রোভিশনিং ও ইনিশিয়ালাইজেশন সম্পন্ন হয়েছে। ৬০ মিনিটের টাইমার, নেগেটিভ মার্কিং স্কোরিং এবং রিয়েল-টাইম ডাটা সিঙ্ক সক্রিয়।',
            'Sanad Prep BD is fully connected to secure Cloud Database and Account Authentication. 60-min timer, negative marking scoring, and real-time data sync are active.'
          )}
        </p>

        {/* Database Collections Schema Designed */}
        <div className="space-y-4 mb-6">
          <h3 className="font-bold text-[#102A43] dark:text-slate-100 text-sm flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#D4AF37]" />
            <span>{t('ক্লাউড ডাটাবেজ স্কিমা (Database Schema)', 'Cloud Database Collections')}</span>
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono">
            {[
              { col: 'users', desc: 'UID, Role (student/admin/mgr), Profile, Phone' },
              { col: 'subjects', desc: '7 Statutory Bar Council acts & marks weights' },
              { col: 'questions', desc: 'Syllabus questions, legal sections, options' },
              { col: 'exams', desc: '60-min mocks, negative marking ratios, pass thresholds' },
              { col: 'examAttempts', desc: 'Server deadline, autosaved answers, state' },
              { col: 'examResults', desc: 'Score, correct, incorrect, positive, negative' },
              { col: 'paymentRequests', desc: 'bKash/Nagad TrxID, sender number, status' },
              { col: 'auditLogs', desc: 'Administrative audit trails for compliance' }
            ].map(item => (
              <div key={item.col} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
                <span className="font-bold text-[#102A43] dark:text-[#D4AF37] block">/{item.col}</span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 font-sans">{item.desc}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Architecture Checklist */}
        <div className="space-y-3 mb-6 p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm">
          <h4 className="font-bold text-[#102A43] dark:text-slate-100">{t('প্রোডাকশন আর্কিটেকচার স্ট্যাটাস:', 'Production Architecture Checklist:')}</h4>
          <ol className="list-decimal list-inside space-y-1.5 text-slate-600 dark:text-slate-300">
            <li><strong className="text-slate-800 dark:text-slate-100">Active:</strong> Sanad Prep BD UI, 60-minute timed exam engine, +1/-0.25 scoring, and answer review.</li>
            <li><strong className="text-slate-800 dark:text-slate-100">Active:</strong> Account Authentication (Google Sign-In &amp; Email/Password) with email verification enforcement.</li>
            <li><strong className="text-slate-800 dark:text-slate-100">Active:</strong> Server-authoritative timing, exam scoring, and question key isolation on edge workers &amp; cloud storage.</li>
            <li><strong className="text-slate-800 dark:text-slate-100">Active:</strong> Owner Admin Panel with single-owner authorization, manual bKash/Nagad approval, and audit logs.</li>
            <li><strong className="text-slate-800 dark:text-slate-100">Active:</strong> Fail-closed cloud security rules and D1 edge session/rate-limit enforcement.</li>
          </ol>
        </div>

        <div className="flex justify-end">
          <button
            onClick={() => setShowFirebaseGuide(false)}
            className="min-h-[40px] px-5 py-2.5 rounded-xl bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] font-bold text-xs cursor-pointer transition"
          >
            {t('বুঝেছি (Got It)', 'Close')}
          </button>
        </div>

      </div>
    </div>
  );
};
