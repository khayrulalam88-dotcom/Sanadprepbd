import React, { useState } from 'react';
import { useApp } from '../context/AppContext';
import { Logo } from './Logo';
import { SubscriptionPlansSection } from './SubscriptionPlansSection';
import { TopPerformersLeaderboard } from './TopPerformersLeaderboard';
import { WhatsAppSupportButton } from './WhatsAppSupportButton';
import { 
  Play, 
  BookOpen, 
  Clock, 
  Award, 
  CheckCircle, 
  ArrowRight, 
  Scale, 
  ShieldCheck, 
  ChevronDown, 
  ChevronUp, 
  Layers, 
  HelpCircle,
  FileCheck2,
  Sparkles,
  BarChart3,
  Flame,
  Lock,
  FileSignature,
  Lightbulb
} from 'lucide-react';

export const LandingPage: React.FC = () => {
  const { 
    language, 
    t, 
    subjects, 
    startSubjectPractice,
    setActiveScreen,
    currentUser,
    setShowPaymentModal,
    openSubscriptionModal,
    openAuthModal,
    hasCapability,
    isSubjectUnlocked,
    isLoggedIn
  } = useApp();

  const [openFaq, setOpenFaq] = useState<number | null>(null);

  const toggleFaq = (idx: number) => {
    setOpenFaq(prev => prev === idx ? null : idx);
  };

  const faqs = [
    {
      qBn: 'বার কাউন্সিল এনরোলমেন্ট এমসিকিউ পরীক্ষার মোট সময় ও নম্বর কত?',
      qEn: 'What is the total duration and marks for the Bar Council Enrollment MCQ exam?',
      aBn: 'বার কাউন্সিল এনরোলমেন্ট এমসিকিউ পরীক্ষার পূর্ণমান ১০০ নম্বর এবং নির্ধারিত সময় ঠিক ৬০ মিনিট (১ ঘণ্টা)। ১০০টি প্রশ্ন থাকে, প্রতিটি সঠিক উত্তরের জন্য ১ নম্বর।',
      aEn: 'The Bar Council MCQ exam consists of 100 questions for a total of 100 marks, with an exact duration of 60 minutes (1 hour). Each correct answer carries 1 mark.'
    },
    {
      qBn: 'নেগেটিভ মার্কিং কীভাবে হিসাব করা হয়?',
      qEn: 'How does negative marking work in the examination?',
      aBn: 'প্রতিটি ভুল উত্তরের জন্য ০.২৫ নম্বর কর্তন করা হয়। সূত্র: প্রাপ্ত নম্বর = (সঠিক উত্তর সংখ্যা × ১.০০) − (ভুল উত্তর সংখ্যা × ০.২৫)। অনুত্তর প্রশ্নের জন্য কোনো নম্বর কাটা যায় না।',
      aEn: 'Each incorrect answer deducts 0.25 marks. The formula is: Final Score = (Correct × 1.0) - (Incorrect × 0.25). Unanswered questions carry zero penalty.'
    },
    {
      qBn: 'Sanad Prep BD-তে কোন কোন আইন অন্তর্ভুক্ত রয়েছে?',
      qEn: 'Which legal codes are covered in Sanad Prep BD?',
      aBn: 'বাংলাদেশ বার কাউন্সিলের অফিসিয়াল সিলেবাসভুক্ত ৭টি মূল আইন অন্তর্ভুক্ত: দেওয়ানী কার্যবিধি, সুনির্দিষ্ট প্রতিকার আইন, ফৌজদারী কার্যবিধি, দণ্ডবিধি, সাক্ষ্য আইন, তামাদি আইন, এবং বার কাউন্সিল অর্ডার ও পেশাগত শিষ্টাচার।',
      aEn: 'All 7 official syllabus codes: The Code of Civil Procedure 1908, The Specific Relief Act 1877, The Code of Criminal Procedure 1898, The Penal Code 1860, The Evidence Act 1872, The Limitation Act 1908, and Legal Practitioners Order & Canons of Professional Conduct.'
    },
    {
      qBn: 'পরীক্ষা চলাকালীন ইন্টারনেট সংযোগ বিচ্ছিন্ন হলে বা রিলোড দিলে কী হবে?',
      qEn: 'What happens if the internet disconnects or the page is refreshed during a test?',
      aBn: 'Sanad Prep BD-র পরীক্ষা সার্ভার-নিয়ন্ত্রিত সময়সীমা (Server-Authoritative Deadline) অনুসরণ করে। পেজ রিফ্রেশ করলেও পূর্বে সংরক্ষিত উত্তর বহাল থাকে এবং অবশিষ্ট সময় অক্ষুণ্ণ রেখে পরীক্ষা পুনরায় চালু হয়।',
      aEn: 'Sanad Prep BD uses server-authoritative timing. Your saved answers are preserved in active storage, and the deadline cannot be reset or extended by page reloads.'
    },
    {
      qBn: 'Sanad Prep BD কি বাংলাদেশ বার কাউন্সিলের অফিসিয়াল অ্যাপ্লিকেশন?',
      qEn: 'Is Sanad Prep BD an official Bar Council application?',
      aBn: 'না। Sanad Prep BD একটি স্বাধীন আইন শিক্ষা ও প্রস্তুতিমূলক প্ল্যাটফর্ম। এটি বাংলাদেশ বার কাউন্সিলের অফিসিয়াল অঙ্গ বা অনুমোদিত সংস্থা নয়। প্ল্যাটফর্মের সকল প্রশ্ন ও নমুনা শুধুমাত্র বার কাউন্সিল প্রস্তুতিমূলক শিক্ষার উদ্দেশ্যে প্রণীত।',
      aEn: 'No. Sanad Prep BD is an independent legal education and examination preparatory tool. It is not affiliated with, nor officially endorsed by, the Bangladesh Bar Council.'
    }
  ];

  return (
    <div className="space-y-16 pb-20">
      
      {/* Hero Section */}
      <section className="relative overflow-hidden rounded-3xl bg-[#102A43] text-white shadow-xl border border-[#243B53] px-6 py-12 sm:px-12 sm:py-16">
        
        {/* Subtle Gold Ambient Highlight */}
        <div className="absolute -top-24 -right-24 w-96 h-96 bg-[#D4AF37]/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -left-24 w-96 h-96 bg-[#243B53]/50 rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10 max-w-4xl mx-auto text-center space-y-6">
          
          {/* Brand Eyebrow */}
          <p className="text-xs font-bold uppercase tracking-wider text-[#D4AF37] mb-2">
            {language === 'bn' ? 'অনুশীলনে দক্ষতা, প্রস্তুতিতে আত্মবিশ্বাস' : 'Practice Smart. Become an Advocate.'}
          </p>

          <div className="flex justify-center mb-4">
            <Logo size="xl" theme="light" variant="full" language={language} />
          </div>

          <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-white leading-tight">
            {language === 'bn' 
              ? 'বার কাউন্সিল MCQ পরীক্ষার প্রস্তুতি হোক আরও গোছানো' 
              : 'Prepare for Your Bar Council MCQ Examination'}
          </h1>

          <p className="text-sm sm:text-lg text-slate-300 max-w-2xl mx-auto leading-relaxed">
            {language === 'bn'
              ? '৬০ মিনিটের সময়াবদ্ধ মডেল টেস্ট, আইনভিত্তিক অধ্যায় অনুশীলন, তাৎক্ষণিক নেগেটিভ মার্কিং হিসাব এবং প্রতিটি প্রশ্নের প্রাসঙ্গিক ধারা ও ব্যাখ্যাসহ পূর্ণাঙ্গ প্রস্তুতি প্ল্যাটফর্ম।'
              : 'Experience strict 60-minute timed mock tests, subject-wise practice, automated negative scoring (+1 / -0.25), and in-depth statutory explanations.'}
          </p>

          {/* Action CTA Buttons */}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4 pt-4">
            <button
              onClick={() => setActiveScreen('dashboard')}
              className="w-full sm:w-auto px-8 py-3.5 rounded-xl bg-[#D4AF37] hover:bg-[#b89528] text-[#102A43] font-black text-sm sm:text-base transition shadow-lg shadow-[#D4AF37]/20 flex items-center justify-center gap-2 cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>{language === 'bn' ? 'অনুশীলন শুরু করুন (Start Practicing)' : 'Start Practicing'}</span>
            </button>

            <button
              onClick={() => {
                const el = document.getElementById('mock-section');
                if (el) el.scrollIntoView({ behavior: 'smooth' });
              }}
              className="w-full sm:w-auto px-7 py-3.5 rounded-xl bg-[#243B53] hover:bg-[#1A365D] text-white font-bold text-sm sm:text-base border border-slate-600 transition flex items-center justify-center gap-2 cursor-pointer"
            >
              <Clock className="w-4 h-4 text-[#D4AF37]" />
              <span>{language === 'bn' ? 'মডেল টেস্ট দেখুন (Explore Mock Tests)' : 'Explore Mock Tests'}</span>
            </button>

            <WhatsAppSupportButton 
              className="w-full sm:w-auto py-3.5"
            />
          </div>

          {/* Trust Badges Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-8 border-t border-slate-700/60 text-xs text-slate-300">
            <div className="flex items-center justify-center gap-2">
              <Clock className="w-4 h-4 text-[#D4AF37]" />
              <span>{t('ঠিক ৬০ মিনিট সময়সীমা', 'Exact 60:00 Timer')}</span>
            </div>
            <div className="flex items-center justify-center gap-2">
              <Scale className="w-4 h-4 text-[#D4AF37]" />
              <span>{t('অফিসিয়াল নেগেটিভ মার্কিং (-০.২৫)', '-0.25 Negative Marking')}</span>
            </div>
            <div className="flex items-center justify-center gap-2">
              <BookOpen className="w-4 h-4 text-[#D4AF37]" />
              <span>{t('৭টি মূল আইনসমূহ', '7 Statutory Codes')}</span>
            </div>
            <div className="flex items-center justify-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#D4AF37]" />
              <span>{t('সার্ভার সুরক্ষিত মূল্যায়ন', 'Server-Authoritative')}</span>
            </div>
          </div>

        </div>
      </section>

      {/* Feature Pillars: Why Sanad Prep BD */}
      <section className="space-y-6">
        <div className="text-center max-w-2xl mx-auto">
          <span className="text-xs font-bold uppercase tracking-wider text-[#B48A1E] dark:text-[#D4AF37]">
            {t('প্ল্যাটফর্মের মূল সুবিধাসমূহ', 'Core Capabilities')}
          </span>
          <h2 className="text-2xl sm:text-3xl font-extrabold text-[#102A43] dark:text-white mt-2">
            {t('বার কাউন্সিল পরীক্ষার নিয়ম মেনে বাস্তব অভিজ্ঞতা', 'Built Specifically for Bar Council MCQ Preparation')}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            {t('পরীক্ষার প্রতিটি ক্ষেত্রে কঠোর আইনি নির্ভুলতা এবং সহজ ইন্টারফেস', 'Rigorous legal accuracy with distraction-free candidate UX')}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs hover:border-[#D4AF37] transition">
            <div className="w-12 h-12 rounded-xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center mb-4">
              <Clock className="w-6 h-6" />
            </div>
            <h3 className="font-bold text-lg text-[#102A43] dark:text-white mb-2">
              {t('বাস্তবসম্মত ৬০ মিনিটের লাইভ মক', 'Realistic 60-Minute Timed Mock')}
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {t(
                'বার কাউন্সিলের আসল পরীক্ষার মতো ঘড়ির কাঁটায় ৬০ মিনিট। ৫ মিনিট ও ১ মিনিটের অ্যালার্ট এবং সময় শেষ হলে স্বয়ংক্রিয় জমা।',
                'Strict 60-minute countdown with automatic submission and warning alerts when 5m and 1m remain.'
              )}
            </p>
          </div>

          <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs hover:border-[#D4AF37] transition">
            <div className="w-12 h-12 rounded-xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center mb-4">
              <Scale className="w-6 h-6" />
            </div>
            <h3 className="font-bold text-lg text-[#102A43] dark:text-white mb-2">
              {t('সঠিক নেগেটিভ মার্কিং হিসাব', 'Exact Negative Marking (+1 / -0.25)')}
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {t(
                'সঠিক উত্তরে +১, প্রতি ভুল উত্তরে -০.২৫ এবং অনুত্তরে ০। প্রাপ্ত স্কোর কোনো কৃত্রিম ফ্লোর ছাড়াই বাস্তবসম্মতভাবে প্রদর্শিত হয়।',
                'Each correct answer earns +1, incorrect deducts 0.25, with unanswered awarding 0. Preserves true score calculation.'
              )}
            </p>
          </div>

          <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs hover:border-[#D4AF37] transition">
            <div className="w-12 h-12 rounded-xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center mb-4">
              <BookOpen className="w-6 h-6" />
            </div>
            <h3 className="font-bold text-lg text-[#102A43] dark:text-white mb-2">
              {t('ধারাভিত্তিক ব্যাখ্যা ও বিশ্লেষণ', 'Statutory Section Analysis')}
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {t(
                'প্রতিটি প্রশ্নের সাথে মূল আইনের সংশ্লিষ্ট ধারা ও সুস্পষ্ট ব্যাখ্যা উল্লেখ থাকে, যা প্রস্তুতিকে আরও মজবুত করে।',
                'Every sample question includes relevant statutory Bare Act citations, options review, and detailed reasoning.'
              )}
            </p>
          </div>
        </div>
      </section>

      {/* Study Reader, Written & Read-Only Viva Showcase */}
      <section className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-[#B48A1E] dark:text-[#D4AF37]">
              {t('পাঠ্যসামগ্রী, লিখিত ও ভাইভা মডিউল', 'Study, Written & Read-Only Viva')}
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-[#102A43] dark:text-white mt-1">
              {t('স্টাডি রিডার, লিখিত, ভাইভা ও ড্রাফটিং', 'Study Reader, Written, Viva & Legal Drafting')}
            </h2>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <button
            type="button"
            onClick={() => setActiveScreen('study_materials')}
            className="text-left p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#D4AF37] transition flex flex-col justify-between gap-3 cursor-pointer shadow-xs"
          >
            <div>
              <div className="w-10 h-10 rounded-xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center mb-3">
                <BookOpen className="w-5 h-5" />
              </div>
              <h3 className="font-bold text-sm text-[#102A43] dark:text-white mb-1">
                {t('স্টাডি ম্যাটেরিয়ালস (৭ × ৪)', 'Study Materials Reader')}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {t('৭টি মূল আইনের ধারা, প্রশ্ন-উত্তর, ড্রাফটিং ও প্রবলেম সল্যুশনসহ সুবিন্যস্ত পাঠ্যসূচি।', 'All 7 statutory codes organized into Sections, Q&A, Drafting, and Problem Solutions.')}
              </p>
            </div>
            <span className="text-xs font-bold text-[#102A43] dark:text-[#D4AF37] flex items-center gap-1">
              <span>{t('পড়া শুরু করুন', 'Open Reader')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveScreen('written_mode')}
            className="text-left p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#D4AF37] transition flex flex-col justify-between gap-3 cursor-pointer shadow-xs"
          >
            <div>
              <div className="w-10 h-10 rounded-xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center mb-3">
                <FileSignature className="w-5 h-5" />
              </div>
              <h3 className="font-bold text-sm text-[#102A43] dark:text-white mb-1">
                {t('লিখিত অনুশীলন ও মূল্যায়ন', 'Written Practice Mode')}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {t('রচনামূলক, ড্রাফটিং ও কেস সমস্যার লিখিত উত্তর জমা দিন এবং প্রাপ্ত নম্বর ও ফিডব্যাক দেখুন।', 'Submit written, drafting, and problem answers for official grading and feedback.')}
              </p>
            </div>
            <span className="text-xs font-bold text-[#102A43] dark:text-[#D4AF37] flex items-center gap-1">
              <span>{t('লিখিত মোডে যান', 'Open Written Mode')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveScreen('viva_mode')}
            className="text-left p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#D4AF37] transition flex flex-col justify-between gap-3 cursor-pointer shadow-xs"
          >
            <div>
              <div className="w-10 h-10 rounded-xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center mb-3">
                <Scale className="w-5 h-5" />
              </div>
              <h3 className="font-bold text-sm text-[#102A43] dark:text-white mb-1">
                {t('ভাইভা প্রশ্নোত্তর (Read-Only)', 'Viva Q&A Reader (Read-Only)')}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {t('বার কাউন্সিল ভাইভা বোর্ডের গুরুত্বপূর্ণ প্রশ্ন, আদর্শ উত্তর ও আইনি রেফারেন্স পড়ুন।', 'Read structured Viva Board questions, ideal answers, and statutory notes.')}
              </p>
            </div>
            <span className="text-xs font-bold text-[#102A43] dark:text-[#D4AF37] flex items-center gap-1">
              <span>{t('ভাইভা প্রশ্ন পড়ুন', 'Read Viva Q&A')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveScreen('drafting')}
            className="text-left p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#D4AF37] transition flex flex-col justify-between gap-3 cursor-pointer shadow-xs"
          >
            <div>
              <div className="w-10 h-10 rounded-xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center mb-3">
                <FileCheck2 className="w-5 h-5" />
              </div>
              <h3 className="font-bold text-sm text-[#102A43] dark:text-white mb-1">
                {t('ড্রাফটিং (আরজি-জবাব)', 'Legal Drafting')}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {t('দেওয়ানী ও ফৌজদারী মামলার আরজি, জবাব ও দরখাস্তের স্ট্যান্ডার্ড নমুনা।', 'Plaint, written statement, bail & revision drafting formats.')}
              </p>
            </div>
            <span className="text-xs font-bold text-[#102A43] dark:text-[#D4AF37] flex items-center gap-1">
              <span>{t('ড্রাফটিং দেখুন', 'Explore Drafting')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveScreen('problem_solution')}
            className="text-left p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#D4AF37] transition flex flex-col justify-between gap-3 cursor-pointer shadow-xs"
          >
            <div>
              <div className="w-10 h-10 rounded-xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center mb-3">
                <Lightbulb className="w-5 h-5" />
              </div>
              <h3 className="font-bold text-sm text-[#102A43] dark:text-white mb-1">
                {t('প্রবলেম সল্যুশন', 'Problem Solutions')}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {t('বাস্তব কেস-ভিত্তিক সমস্যার আইনি যুক্তি, ধারা ও সমাধান কাঠামো।', 'Case-scenario reasoning with statutory citations and answers.')}
              </p>
            </div>
            <span className="text-xs font-bold text-[#102A43] dark:text-[#D4AF37] flex items-center gap-1">
              <span>{t('সমাধান দেখুন', 'View Solutions')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </button>
        </div>
      </section>

      {/* Mock Examination Section */}
      <section id="mock-section" className="space-y-6 scroll-mt-24">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="text-xs font-bold text-[#B48A1E] dark:text-[#D4AF37] uppercase tracking-wider block">
              {t('মডেল টেস্ট সম্ভার', 'Examination Suite')}
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-[#102A43] dark:text-white mt-1">
              {t('৬০ মিনিটের পূর্ণাঙ্গ মডেল টেস্ট', 'Available 60-Minute Mock Examinations')}
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              {t('১০০ নম্বরের অফিসিয়াল সিলেবাস ফরম্যাট', 'Standard 100-mark syllabus structure with live timer')}
            </p>
          </div>

          <button
            onClick={() => setActiveScreen('dashboard')}
            className="text-xs sm:text-sm font-bold text-[#102A43] dark:text-[#D4AF37] hover:text-[#D4AF37] flex items-center gap-1.5 transition cursor-pointer"
          >
            <span>{t('ড্যাশবোর্ডে সকল পরীক্ষা দেখুন', 'View All in Dashboard')}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Universal 3-Day (72-Hour) Free Trial Showcase Card */}
          <div className="rounded-2xl border p-6 bg-white dark:bg-slate-900 shadow-xs flex flex-col justify-between transition-all hover:shadow-md border-emerald-300 dark:border-emerald-700/60 ring-1 ring-emerald-100 dark:ring-emerald-900/30">
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <span className="px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                  <Award className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                  <span>{t('নতুন নিবন্ধনে ৩ দিনের ফ্রি এক্সেস', '72-HOUR FREE TRIAL')}</span>
                </span>

                <span className="text-xs font-mono tabular-nums font-bold text-[#102A43] dark:text-slate-200 bg-slate-100 dark:bg-slate-800 px-2.5 py-1 rounded-md flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span>{t('৭২ ঘণ্টা · ২টি বিষয় উন্মুক্ত', '72 Hours · 2 Core Subjects')}</span>
                </span>
              </div>

              <h3 className="text-lg font-bold text-[#102A43] dark:text-white mb-2">
                {t('প্রথম লগইনে ৭২ ঘণ্টার ফ্রি অ্যাপ ট্যুর', 'Automatic 3-Day Free App Tour on First Login')}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mb-5 leading-relaxed">
                {t(
                  'কোনো পেমেন্ট ছাড়াই নতুন শিক্ষার্থীর প্রথম সফল লগইনের সাথে সাথে ৭২ ঘণ্টার ফ্রি অ্যাপ ট্যুর চালু হয় — যেখানে দেওয়ানী কার্যবিধি (CPC) ও সুনির্দিষ্ট প্রতিকার আইন (SRA) অনুশীলন, প্রশ্নব্যাংক ও প্রিয় প্রশ্ন সুবিধা উন্মুক্ত থাকে। সকল ৭টি বিষয় ও ৬০ মিনিটের মডেল টেস্ট পেইড প্যাকেজে আনলক হয়।',
                  'Every newly registered student automatically receives a single 72-hour Free App Tour starting on first successful login, unlocking Code of Civil Procedure (CPC) and Specific Relief Act (SRA) learning along with Question Bank and Favourites. All 7 subjects and 60-minute Mock Exams unlock with a paid subscription.'
                )}
              </p>

              <div className="grid grid-cols-3 gap-2 py-3 border-y border-slate-100 dark:border-slate-800 text-center mb-6">
                <div>
                  <span className="text-[11px] text-slate-400 uppercase font-medium block">{t('সময়সীমা', 'Duration')}</span>
                  <span className="text-sm font-black text-slate-800 dark:text-white tabular-nums">{t('৭২ ঘণ্টা', '72 Hours')}</span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-400 uppercase font-medium block">{t('অনুমোদন', 'Activation')}</span>
                  <span className="text-sm font-black text-emerald-600 dark:text-emerald-400">{t('স্বয়ংক্রিয়', 'Instant')}</span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-400 uppercase font-medium block">{t('পেমেন্ট', 'Payment')}</span>
                  <span className="text-sm font-black text-slate-800 dark:text-white">{t('প্রয়োজন নেই', 'Not Required')}</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => (isLoggedIn ? setActiveScreen('dashboard') : openAuthModal('signup'))}
              className="w-full py-3 rounded-xl font-bold text-sm transition flex items-center justify-center gap-2 bg-[#102A43] hover:bg-[#243B53] text-[#D4AF37] border border-[#D4AF37] shadow-sm cursor-pointer min-h-[44px]"
            >
              <Play className="w-4 h-4 fill-current text-[#D4AF37]" />
              <span>
                {isLoggedIn
                  ? t('স্টুডেন্ট ড্যাশবোর্ডে প্রবেশ করুন', 'Open Student Dashboard')
                  : t('এখনই নিবন্ধন করে ৩ দিন ফ্রি শুরু করুন', 'Register Now for 3-Day Free Access')}
              </span>
            </button>
          </div>

          {/* Pro Tests Schedule Preview Card */}
          <div className="rounded-2xl border p-6 bg-gradient-to-br from-[#102A43] to-[#1A365D] text-white shadow-sm flex flex-col justify-between border-[#D4AF37]/50 relative overflow-hidden">
            <div className="absolute top-0 right-0 -translate-y-4 translate-x-4 w-32 h-32 bg-[#D4AF37]/10 rounded-full blur-xl pointer-events-none"></div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs">
                <span className="font-bold text-[#D4AF37] uppercase tracking-wider inline-flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5" />
                  <span>{t('প্রো স্পেশাল মডেল টেস্ট', 'PRO MOCK TEST SUITE')}</span>
                </span>

                <span className="font-semibold text-slate-200">
                  {t('অ্যাডমিন নির্ধারিত দিনে লাইভ', 'Live on Scheduled Days')}
                </span>
              </div>

              <h3 className="text-lg font-bold text-white mb-2">
                {t('বার কাউন্সিল স্পেশাল পূর্ণাঙ্গ মডেল টেস্ট সিরিজ', 'Bar Council Special Full Mock Test Suite')}
              </h3>
              <p className="text-xs sm:text-sm text-slate-300 mb-5 leading-relaxed">
                {t(
                  'অ্যাডমিন প্যানেল থেকে নির্ধারিত তারিখে প্রতিটি লাইভ মডেল টেস্ট চালু করা হবে। শুধুমাত্র প্রো পরীক্ষার্থীরা সক্রিয় লাইভ পরীক্ষায় অংশ নিতে পারবেন।',
                  'Full mock tests are launched live by the Admin on scheduled dates. Pro members can access and take each test as it goes live.'
                )}
              </p>

              <div className="p-3.5 rounded-xl bg-white/10 border border-white/10 text-xs space-y-1.5 mb-6 text-slate-200">
                <div className="flex justify-between">
                  <span>{t('মডেল টেস্ট ফরম্যাট:', 'Test Format:')}</span>
                  <strong className="text-[#D4AF37]">{t('১০০ নম্বরের পূর্ণাঙ্গ লাইভ মডেল টেস্ট', '100-Mark Full Live Model Tests')}</strong>
                </div>
                <div className="flex justify-between">
                  <span>{t('পরীক্ষা চালু নীতি:', 'Activation Policy:')}</span>
                  <strong className="text-white">{t('অ্যাডমিন নির্ধারিত দিনে উন্মুক্ত', 'Admin On-Demand Launch')}</strong>
                </div>
              </div>
            </div>

            <button
              onClick={() => setShowPaymentModal(true)}
              className="w-full py-3 rounded-xl font-bold text-sm transition flex items-center justify-center gap-2 bg-[#D4AF37] hover:bg-[#b89528] text-[#102A43] shadow-md cursor-pointer"
            >
              <Sparkles className="w-4 h-4 text-[#102A43]" />
              <span>{t('প্রো সাবস্ক্রিপশন পাস সংগ্রহ করুন (Upgrade to Pro)', 'Upgrade to Pro Access')}</span>
            </button>
          </div>
        </div>
      </section>

      {/* 7 Core Statutory Subjects Breakdown */}
      <section className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-1 text-xs">
              <span className="font-bold text-[#B48A1E] dark:text-[#D4AF37] uppercase tracking-wider">
                {t('সিলেবাস কাঠামো', 'Syllabus Framework')}
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className="font-bold text-amber-800 dark:text-amber-300 inline-flex items-center gap-1">
                <Lock className="w-3 h-3" />
                <span>{t('পেইড সাবস্ক্রিপশন ফিচার', 'Paid Feature')}</span>
              </span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-[#102A43] dark:text-white">
              {t('৭টি মূল আইনের বিষয়ভিত্তিক অনুশীলন', '7 Core Bar Council Subject Categories')}
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
              {t('অফিসিয়াল নম্বর বিন্যাস অনুযায়ী প্রতিটি কোড অধ্যয়ন করুন। এটাও পেইড করার পর অনুশীলন করতে পারবে।', 'Study each statutory code according to the official marks distribution. Unlocked for practice after activating a paid subscription.')}
            </p>
          </div>

          <button
            onClick={() => setActiveScreen('subjects')}
            className="text-xs sm:text-sm font-bold text-[#102A43] dark:text-[#D4AF37] hover:text-[#D4AF37] flex items-center gap-1.5 transition cursor-pointer"
          >
            <span>{t('সবগুলো বিষয় ও অগ্রগতি দেখুন', 'View All Subjects & Progress')}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {subjects.map((sub) => {
            const canPracticeSubjects = hasCapability('subjectPractice');
            const isSubjectOpen = !isLoggedIn || (canPracticeSubjects && isSubjectUnlocked(sub.id));
            const isLocked = isLoggedIn && !isSubjectOpen;
            return (
              <div
                key={sub.id}
                className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs hover:border-[#102A43] dark:hover:border-[#D4AF37] transition flex flex-col justify-between group"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3 text-xs">
                    <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                      {sub.code}
                    </span>
                    <div className="flex items-center gap-2 font-bold tabular-nums">
                      {isLocked && (
                        <>
                          <span className="text-amber-800 dark:text-amber-300 inline-flex items-center gap-1">
                            <Lock className="w-3 h-3" />
                            <span>PRO</span>
                          </span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        </>
                      )}
                      <span className="text-[#102A43] dark:text-[#D4AF37]">
                        {sub.marksWeight} {t('নম্বর', 'Marks')}
                      </span>
                    </div>
                  </div>

                  <h4 className="font-bold text-sm text-[#102A43] dark:text-white mb-1 line-clamp-2">
                    {language === 'bn' ? sub.nameBn : sub.nameEn}
                  </h4>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mb-4">
                    {sub.actTitle}
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-500 dark:text-slate-400 font-semibold tabular-nums">
                    {sub.marksWeight} {t('নম্বর মান', 'Marks Weight')}
                  </span>

                  {isLocked ? (
                    <button
                      type="button"
                      onClick={() => openSubscriptionModal()}
                      className="px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700 text-xs font-bold transition flex items-center gap-1 cursor-pointer"
                      title={t('পেইড আনলক', 'Unlock Pro')}
                    >
                      <Lock className="w-3 h-3 text-amber-700 dark:text-amber-400" />
                      <span>{t('পেইড আনলক', 'Unlock Pro')}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => startSubjectPractice(sub.id)}
                      className="px-3 py-1.5 rounded-lg bg-[#102A43] hover:bg-[#1E3A5F] text-[#D4AF37] text-xs font-bold transition flex items-center gap-1 cursor-pointer"
                    >
                      <BookOpen className="w-3 h-3" />
                      <span>{t('বিষয়ভিত্তিক অনুশীলন', 'Practice Subject')}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Previous Year Questions (PYQ) Showcase */}
      <section
        id="pyq-showcase"
        className="rounded-3xl bg-gradient-to-br from-[#102A43] to-[#1A365D] text-white border border-[#D4AF37]/40 p-6 sm:p-10 shadow-md flex flex-col lg:flex-row lg:items-center justify-between gap-6"
      >
        <div className="space-y-3 max-w-2xl">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#D4AF37]">
            <Layers className="w-4 h-4" />
            <span>{t('বিগত বছরের প্রশ্ন ব্যাংক (PYQ)', 'Previous Year Question Bank')}</span>
          </span>
          <h2 className="text-2xl sm:text-3xl font-extrabold text-white leading-snug">
            {t(
              'বিগত বার কাউন্সিল পরীক্ষার প্রশ্ন সমাধান ও নির্ভুল ব্যাখ্যা',
              'Practice Real Past Bangladesh Bar Council Exam Questions'
            )}
          </h2>
          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
            {t(
              'সালভিত্তিক ও বিষয়ভিত্তিক বিগত বছরের প্রশ্ন অনুশীলন করুন, রিয়েল-টাইম নেগেটিভ মার্কিং স্কোর পান এবং পূর্ববর্তী পরীক্ষায় বারবার আসা গুরুত্বপূর্ণ ধারাগুলো আয়ত্ত করুন।',
              'Filter real previous-year questions by year and statutory code, track negative-marking accuracy, and master recurring Bar Council exam patterns.'
            )}
          </p>
          <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-200">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle className="w-4 h-4 text-[#D4AF37]" />
              <span>{t('সাল ও আইনভিত্তিক ফিল্টার', 'Year & Subject Filtering')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle className="w-4 h-4 text-[#D4AF37]" />
              <span>{t('মূল ধারাসহ সমাধান', 'Statutory Explanations')}</span>
            </span>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row lg:flex-col gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setActiveScreen('previous_year_practice')}
            className="px-6 py-3.5 rounded-xl bg-[#D4AF37] hover:bg-[#b89528] text-[#102A43] font-black text-sm transition flex items-center justify-center gap-2 shadow-lg cursor-pointer min-h-[44px]"
          >
            <Layers className="w-4 h-4" />
            <span>{t('বিগত বছরের প্রশ্ন অনুশীলন করুন', 'Start PYQ Practice')}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setActiveScreen('question_bank')}
            className="px-6 py-3 rounded-xl bg-white/10 hover:bg-white/15 text-white border border-white/20 font-bold text-xs sm:text-sm transition flex items-center justify-center gap-2 cursor-pointer min-h-[44px]"
          >
            <BookOpen className="w-4 h-4 text-[#D4AF37]" />
            <span>{t('সম্পূর্ণ প্রশ্ন ব্যাংক দেখুন', 'Browse Full Question Bank')}</span>
          </button>
        </div>
      </section>

      {/* Student Performance & Progress Features Section */}
      <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 sm:p-10 shadow-xs">
        <div className="max-w-3xl mx-auto text-center space-y-3 mb-10">
          <span className="text-xs font-bold text-[#B48A1E] dark:text-[#D4AF37] uppercase tracking-wider">
            {t('দক্ষতা বৃদ্ধি ও অগ্রগতি', 'Performance Analytics')}
          </span>
          <h2 className="text-2xl sm:text-3xl font-extrabold text-[#102A43] dark:text-white">
            {t('আপনার প্রস্তুতির প্রতিটি ধাপে ধারাবাহিক মূল্যায়ন', 'Track Every Metric That Determines Your Result')}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            {t('পরীক্ষা শেষে নির্ভুল বিশ্লেষণ আপনাকে দুর্বল ক্ষেত্রগুলো দ্রুত চিহ্নিত করতে সাহায্য করে।', 'Immediate post-exam feedback highlights gaps across statutory sections.')}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-center space-y-2">
            <div className="w-10 h-10 rounded-xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center mx-auto mb-3">
              <BarChart3 className="w-5 h-5" />
            </div>
            <h4 className="font-bold text-slate-900 dark:text-white text-sm">{t('বিষয়ভিত্তিক ফলাফল বিশ্লেষণ', 'Subject-Wise Performance')}</h4>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {t('৭টি আইনের প্রতিটিতে কয়টি সঠিক, ভুল বা অনুত্তর হয়েছে তার পৃথক হিসাব।', 'Breakdown of correct, incorrect, and skipped counts for every Bare Act.')}
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-center space-y-2">
            <div className="w-10 h-10 rounded-xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center mx-auto mb-3">
              <FileCheck2 className="w-5 h-5" />
            </div>
            <h4 className="font-bold text-slate-900 dark:text-white text-sm">{t('প্রশ্নোত্তর বিশদ সমাধান', 'Complete Answer Key Review')}</h4>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {t('আপনার প্রদত্ত উত্তর, সঠিক উত্তর এবং আইনের সুনির্দিষ্ট বিধান পাশাপাশি দেখার সুবিধা।', 'Review your selected option side-by-side with statutory explanations.')}
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-center space-y-2">
            <div className="w-10 h-10 rounded-xl bg-[#102A43] text-[#D4AF37] flex items-center justify-center mx-auto mb-3">
              <Award className="w-5 h-5" />
            </div>
            <h4 className="font-bold text-slate-900 dark:text-white text-sm">{t('ধারাবাহিক ইতিহাস ও ট্র্যাকিং', 'Historical Submission Archive')}</h4>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {t('পূর্ববর্তী সকল পরীক্ষার স্কোর ও সময় ব্যয়ের ইতিহাস স্থায়ীভাবে সংরক্ষিত।', 'Review past mock attempts to observe preparation trends and score growth.')}
            </p>
          </div>
        </div>
      </section>

      {/* Top Performers Merit Leaderboard Showcase */}
      <section className="space-y-4">
        <TopPerformersLeaderboard limitEntries={5} />
      </section>

      {/* Subscription Plans Section (Package A, B, C) */}
      <SubscriptionPlansSection />

      {/* Frequently Asked Questions Section (FAQ) */}
      <section className="max-w-4xl mx-auto space-y-6">
        <div className="text-center">
          <span className="text-xs font-bold text-[#B48A1E] dark:text-[#D4AF37] uppercase tracking-wider">
            {t('সাধারণ জিজ্ঞাসা', 'FAQ')}
          </span>
          <h2 className="text-2xl sm:text-3xl font-extrabold text-[#102A43] dark:text-white mt-2">
            {t('সচরাচর জিজ্ঞাসিত প্রশ্নাবলী (FAQ)', 'Frequently Asked Questions')}
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            {t('বার কাউন্সিল পরীক্ষা ও Sanad Prep BD প্ল্যাটফর্ম সম্পর্কিত জরুরি তথ্যাবলী', 'Essential guidance regarding Bar Council exam rules and platform usage')}
          </p>
        </div>

        <div className="space-y-3">
          {faqs.map((faq, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div 
                key={idx}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs transition"
              >
                <button
                  onClick={() => toggleFaq(idx)}
                  className="w-full p-5 text-left flex items-center justify-between gap-4 font-bold text-sm sm:text-base text-[#102A43] dark:text-white hover:text-[#D4AF37] transition cursor-pointer"
                >
                  <span>{language === 'bn' ? faq.qBn : faq.qEn}</span>
                  <span className="text-slate-400 shrink-0">
                    {isOpen ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                  </span>
                </button>

                {isOpen && (
                  <div className="px-5 pb-5 pt-2 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40">
                    {language === 'bn' ? faq.aBn : faq.aEn}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Candidate Registration / Quick Start Banner */}
      <section className="rounded-3xl bg-[#102A43] text-white p-8 sm:p-12 text-center border border-[#243B53] space-y-5">
        <h3 className="text-2xl sm:text-4xl font-extrabold text-white">
          {language === 'bn' ? 'আজই আপনার প্রথম ৬০ মিনিটের মডেল টেস্ট দিন' : 'Take Your First 60-Minute Mock Test Today'}
        </h3>
        <p className="text-xs sm:text-base text-slate-300 max-w-xl mx-auto">
          {language === 'bn' 
            ? 'Sanad Prep BD প্ল্যাটফর্মের সাথে প্রতিটি আইন সহজে আয়ত্ত করুন এবং আত্মবিশ্বাসের সাথে পরীক্ষা হলে প্রবেশ করুন।'
            : 'Build statutory clarity, exam stamina, and time management before sitting for the enrollment exam.'}
        </p>

        <div className="pt-2">
          <button
            onClick={() => setActiveScreen('dashboard')}
            className="px-8 py-3.5 rounded-xl bg-[#D4AF37] hover:bg-[#b89528] text-[#102A43] font-black text-sm sm:text-base transition shadow-lg cursor-pointer"
          >
            {language === 'bn' ? 'স্টুডেন্ট ড্যাশবোর্ডে প্রবেশ করুন' : 'Access Student Dashboard'}
          </button>
        </div>
      </section>

    </div>
  );
};
