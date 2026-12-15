import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Clock3, Download, ExternalLink, FileText, MessageCircle, RefreshCw } from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  apiFetchMyWrittenModelExamResults,
  apiFetchWrittenModelExam,
  apiFetchWrittenModelExams,
  apiMarkWrittenModelExamWhatsAppOpened,
  apiStartWrittenModelExam
} from '../lib/api';
import type { WrittenModelExam, WrittenModelExamAttempt } from '../types';

const WHATSAPP_NUMBER = '8801671819027';

export const WrittenModelExamsView: React.FC = () => {
  const { t } = useApp();
  const [exams, setExams] = useState<WrittenModelExam[]>([]);
  const [results, setResults] = useState<WrittenModelExamAttempt[]>([]);
  const [selectedExam, setSelectedExam] = useState<WrittenModelExam | null>(null);
  const [attempt, setAttempt] = useState<WrittenModelExamAttempt | null>(null);
  const [whatsappNumber, setWhatsappNumber] = useState(WHATSAPP_NUMBER);
  const [now, setNow] = useState(Date.now());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [examRes, resultRes] = await Promise.all([
        apiFetchWrittenModelExams(),
        apiFetchMyWrittenModelExamResults()
      ]);
      if (examRes.ok && examRes.data) setExams(examRes.data.exams || []);
      if (resultRes.ok && resultRes.data) setResults(resultRes.data.results || []);
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const remainingMs = attempt ? Math.max(0, Date.parse(attempt.dueAt) - now) : 0;
  const remainingLabel = useMemo(() => {
    const seconds = Math.floor(remainingMs / 1000);
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return [h, m, s].map(n => String(n).padStart(2, '0')).join(':');
  }, [remainingMs]);

  const openExam = async (exam: WrittenModelExam) => {
    setLoading(true); setError('');
    try {
      const res = await apiFetchWrittenModelExam(exam.id);
      if (!res.ok || !res.data) throw new Error(res.message || t('পরীক্ষা খোলা যায়নি।','Unable to open exam.'));
      setSelectedExam(res.data.exam);
      setWhatsappNumber(res.data.whatsappNumber || WHATSAPP_NUMBER);
      setAttempt(exam.attempt || null);
    } catch (e) { setError(e instanceof Error ? e.message : 'Error'); }
    finally { setLoading(false); }
  };

  const startExam = async () => {
    if (!selectedExam) return;
    setLoading(true); setError('');
    try {
      const res = await apiStartWrittenModelExam(selectedExam.id);
      if (!res.ok || !res.data) throw new Error(res.message || t('পরীক্ষা শুরু করা যায়নি।','Unable to start exam.'));
      setSelectedExam(res.data.exam);
      setAttempt(res.data.attempt);
      setWhatsappNumber(res.data.whatsappNumber || WHATSAPP_NUMBER);
    } catch (e) { setError(e instanceof Error ? e.message : 'Error'); }
    finally { setLoading(false); }
  };

  const openWhatsApp = () => {
    if (!attempt || !selectedExam || remainingMs <= 0) return;
    const message = [
      'সনদ প্রস্তুতি বিডি — লিখিত মডেল পরীক্ষার উত্তরপত্র',
      `পরীক্ষা: ${selectedExam.title}`,
      `শিক্ষার্থী: ${attempt.studentName}`,
      `ইমেইল: ${attempt.studentEmail || 'N/A'}`,
      `Attempt ID: ${attempt.id}`,
      'আমার হাতে লেখা উত্তরপত্রের PDF সংযুক্ত করা হলো।'
    ].join('\n');
    const url = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(message)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    void apiMarkWrittenModelExamWhatsAppOpened(attempt.id).then(res => {
      if (res.ok) setAttempt(prev => prev ? { ...prev, status: 'whatsapp_opened' } : prev);
    });
  };

  const backToList = () => { setSelectedExam(null); setAttempt(null); void load(); };

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
      <style>{'@media print { body * { visibility: hidden !important; } .student-written-result-print, .student-written-result-print * { visibility: visible !important; } .student-written-result-print { position: absolute; inset: 0; } }'}</style>
      <div className="flex items-center justify-between gap-3">
        <div><h2 className="text-base font-black text-[#102A43] dark:text-white flex items-center gap-2"><FileText className="w-5 h-5 text-[#D4AF37]"/>{t('লিখিত মডেল পরীক্ষা','Written Model Exams')}</h2>
          <p className="text-xs text-slate-500 mt-1">{t('হাতে লিখে PDF খাতা WhatsApp-এ জমা দিন।','Write by hand and submit your PDF answer script through WhatsApp.')}</p></div>
        <button onClick={() => void load()} className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800" aria-label="Refresh"><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`}/></button>
      </div>
      {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}
      {selectedExam ? <>
        <button onClick={backToList} className="inline-flex items-center gap-1 text-xs font-bold text-slate-500"><ArrowLeft className="w-4 h-4"/>{t('পরীক্ষার তালিকায় ফিরুন','Back to exam list')}</button>
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-4 space-y-2">
          <h3 className="font-black text-lg">{selectedExam.title}</h3>
          {selectedExam.description && <p className="text-sm text-slate-600 dark:text-slate-300">{selectedExam.description}</p>}
          <p className="text-xs text-slate-500">{selectedExam.questionCount} {t('টি প্রশ্ন','questions')} · {selectedExam.totalMarks} {t('নম্বর','marks')} · {selectedExam.durationMinutes} {t('মিনিট','minutes')}</p>
        </div>
        {!attempt ? <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 p-4 space-y-3">
          <p className="text-sm font-semibold">{t('পরীক্ষা শুরু করলে নির্ধারিত সময় গণনা শুরু হবে। সময়ের মধ্যে হাতে লিখে উত্তরপত্র তৈরি করে WhatsApp-এ পাঠাতে হবে।','The timer starts when you begin. Write your answers by hand and send the PDF through WhatsApp before time expires.')}</p>
          <button disabled={loading} onClick={() => void startExam()} className="rounded-xl bg-[#102A43] text-[#D4AF37] px-4 py-2.5 text-sm font-bold">{t('পরীক্ষা শুরু করুন','Start Exam')}</button>
        </div> : <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
            <span className="text-xs font-bold">{t('পরীক্ষার সময় বাকি','Time remaining')}</span>
            <span className={`font-mono text-lg font-black tabular-nums ${remainingMs <= 0 ? 'text-rose-600' : 'text-[#0D9488]'}`}><Clock3 className="inline w-4 h-4 mr-1"/>{remainingLabel}</span>
          </div>
          <div className="space-y-3">
            {selectedExam.questions?.map((q, index) => <article key={q.id} className="rounded-xl border border-slate-200 dark:border-slate-700 p-4">
              <p className="text-xs font-bold text-[#0D9488]">{t('প্রশ্ন','Question')} {index + 1} · {q.maxMarks} {t('নম্বর','marks')}</p>
              <h4 className="font-bold mt-2">{q.titleBn}</h4>
              <p className="text-sm whitespace-pre-wrap mt-2">{q.promptBn}</p>
              {q.statutoryReference && <p className="text-xs text-slate-500 mt-2">{q.statutoryReference}</p>}
            </article>)}
          </div>
          <div className="rounded-xl border border-teal-200 dark:border-teal-900 bg-teal-50 dark:bg-teal-950/30 p-4 space-y-3">
            <p className="text-sm font-bold">{t('PDF খাতা WhatsApp-এ জমা দিন','Submit your PDF answer sheet via WhatsApp')}</p>
            <p className="text-xs text-slate-600 dark:text-slate-300">{t('বাটনে চাপলে WhatsApp খুলবে এবং পরীক্ষার তথ্যসহ মেসেজ তৈরি হবে। আপনার PDF ফাইলটি নিজে সংযুক্ত করে Send করবেন।','WhatsApp opens with your exam details prefilled. Attach your PDF answer sheet manually and press Send.')}</p>
            <p className="text-xs font-bold">WhatsApp: +{whatsappNumber}</p>
            <button disabled={remainingMs <= 0} onClick={openWhatsApp} className="inline-flex items-center gap-2 rounded-xl bg-[#128C7E] text-white px-4 py-3 text-sm font-bold disabled:opacity-40"><MessageCircle className="w-4 h-4"/>{t('WhatsApp-এ PDF জমা দিন','Submit PDF via WhatsApp')}<ExternalLink className="w-3.5 h-3.5"/></button>
            {remainingMs <= 0 && <p className="text-xs font-bold text-rose-600">{t('পরীক্ষার সময় শেষ হয়েছে।','The exam time has expired.')}</p>}
            {attempt.status === 'whatsapp_opened' && <p className="text-xs font-semibold text-teal-800 dark:text-teal-300">{t('WhatsApp খোলার তথ্য সংরক্ষিত হয়েছে। PDF পাঠানো সম্পন্ন হলে নিশ্চিত করুন।','WhatsApp was opened. Make sure you attach and send the PDF.')}</p>}
          </div>
        </>}
      </> : <>
        {exams.length === 0 && <p className="text-xs text-slate-500 py-3">{t('এই মুহূর্তে কোনো Live লিখিত মডেল পরীক্ষা নেই।','There are no live written model exams right now.')}</p>}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {exams.map(exam => <div key={exam.id} className="rounded-xl border border-slate-200 dark:border-slate-700 p-4 space-y-2">
            <h3 className="font-bold">{exam.title}</h3><p className="text-xs text-slate-500">{exam.questionCount} {t('প্রশ্ন','questions')} · {exam.totalMarks} {t('নম্বর','marks')} · {exam.durationMinutes} {t('মিনিট','minutes')}</p>
            {exam.attempt && <p className="text-xs font-semibold text-teal-700 dark:text-teal-300">{t('আপনার অবস্থা:','Your status:')} {exam.attempt.status}</p>}
            <button disabled={loading} onClick={() => void openExam(exam)} className="rounded-lg bg-[#102A43] text-[#D4AF37] px-3 py-2 text-xs font-bold">{exam.attempt ? t('পরীক্ষা খুলুন','Open Exam') : t('বিস্তারিত ও শুরু','Details & Start')}</button>
          </div>)}
        </div>
        {results.length > 0 && <div className="border-t border-slate-200 dark:border-slate-700 pt-4 space-y-3">
          <h3 className="font-black text-sm">{t('প্রকাশিত লিখিত পরীক্ষার ফলাফল','Published Written Exam Results')}</h3>
          {results.map(result => <div key={result.id} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3">
            <p className="font-bold text-sm">{result.examTitle}</p><p className="text-xs text-slate-500 mt-1">{result.totalAwarded} / {result.examTotalMarks} {t('নম্বর','marks')}</p>
            {result.overallFeedback && <p className="text-xs mt-2">{result.overallFeedback}</p>}
            <button onClick={() => { setSelectedExam({ id: result.examId, title: result.examTitle || '', description: '', durationMinutes: 0, status: 'closed', totalMarks: result.examTotalMarks || 0, questionCount: result.examQuestions?.length || 0, questions: result.examQuestions || [] }); setAttempt(result); }} className="mt-2 inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 px-3 py-2 text-xs font-bold"><Download className="w-3.5 h-3.5"/>{t('ফলাফল দেখুন / PDF প্রিন্ট','View result / Print PDF')}</button>
          </div>)}
        </div>}
      </>}
      {selectedExam && attempt?.resultPublishedAt && <div className="student-written-result-print rounded-xl border border-slate-200 bg-white p-5 text-black">
        <h3 className="text-center font-black text-lg">সনদ প্রস্তুতি বিডি — {selectedExam.title}</h3><p className="mt-3 text-sm">{t('শিক্ষার্থী:','Student:')} {attempt.studentName}</p>
        <p className="text-sm font-bold mt-2">{t('প্রাপ্ত নম্বর:','Score:')} {attempt.totalAwarded} / {selectedExam.totalMarks}</p>
        {attempt.grades?.map(g => <p key={g.questionId} className="text-xs mt-2">{selectedExam.questions?.find(q => q.id === g.questionId)?.titleBn || g.questionId}: {g.awardedMarks}/{g.maxMarks} — {g.feedback}</p>)}
        {attempt.overallFeedback && <p className="text-sm mt-3">{attempt.overallFeedback}</p>}
        <button onClick={() => window.print()} className="mt-3 inline-flex items-center gap-2 rounded-lg bg-[#102A43] text-white px-3 py-2 text-xs font-bold print:hidden"><Download className="w-4 h-4"/>{t('PDF ডাউনলোড / প্রিন্ট','Download PDF / Print')}</button>
      </div>}
    </section>
  );
};
