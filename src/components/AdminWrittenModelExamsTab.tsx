import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ClipboardList, Plus, Printer, RefreshCw, Send, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  apiAdminCreateWrittenModelExam,
  apiAdminFetchWrittenModelExamAttempts,
  apiAdminFetchWrittenModelExams,
  apiAdminFetchWrittenQuestions,
  apiAdminGradeWrittenModelExamAttempt,
  apiAdminMarkWrittenModelExamReceived,
  apiAdminPublishWrittenModelExamResult,
  apiAdminSetWrittenModelExamStatus
} from '../lib/api';
import { CANONICAL_LAW_SUBJECT_SECTIONS } from '../data/contentSections';
import { buildWrittenModelExamCsv } from '../utils/csvExport';
import type { CanonicalSubjectId, WrittenModelExam, WrittenModelExamAttempt, WrittenQuestion } from '../types';

type GradeDraft = { awardedMarks: string; feedback: string };

export const AdminWrittenModelExamsTab: React.FC = () => {
  const { t, language } = useApp();
  const [questions, setQuestions] = useState<WrittenQuestion[]>([]);
  const [exams, setExams] = useState<WrittenModelExam[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [marks, setMarks] = useState<Record<string, string>>({});
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [duration, setDuration] = useState('90');
  const [publishNow, setPublishNow] = useState(false);
  const [subjectFilter, setSubjectFilter] = useState<CanonicalSubjectId | 'all'>('all');
  const [selectedExam, setSelectedExam] = useState<WrittenModelExam | null>(null);
  const [attempts, setAttempts] = useState<WrittenModelExamAttempt[]>([]);
  const [selectedAttempt, setSelectedAttempt] = useState<WrittenModelExamAttempt | null>(null);
  const [gradeDrafts, setGradeDrafts] = useState<Record<string, GradeDraft>>({});
  const [overallFeedback, setOverallFeedback] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [qRes, eRes] = await Promise.all([
        apiAdminFetchWrittenQuestions({ subjectId: 'all' }),
        apiAdminFetchWrittenModelExams()
      ]);
      if (qRes.ok && qRes.data) setQuestions((qRes.data.items || []).filter(q => q.published && !q.isDeleted));
      if (eRes.ok && eRes.data) setExams(eRes.data.exams || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const filteredQuestions = useMemo(
    () => questions.filter(q => subjectFilter === 'all' || q.subjectId === subjectFilter),
    [questions, subjectFilter]
  );

  const totalMarks = useMemo(
    () => selectedIds.reduce((sum, id) => sum + Math.max(0, Number(marks[id] || 0)), 0),
    [selectedIds, marks]
  );

  const loadAttempts = async (exam: WrittenModelExam) => {
    setSelectedExam(exam);
    setSelectedAttempt(null);
    const res = await apiAdminFetchWrittenModelExamAttempts(exam.id);
    if (res.ok && res.data) {
      const nextAttempts = res.data.attempts || [];
      setAttempts(nextAttempts);
      setSelectedAttempt(prev => prev ? nextAttempts.find(item => item.id === prev.id) || prev : prev);
    }
    else setAttempts([]);
  };

  const selectAttempt = (attempt: WrittenModelExamAttempt) => {
    setSelectedAttempt(attempt);
    setOverallFeedback(attempt.overallFeedback || '');
    const initial: Record<string, GradeDraft> = {};
    for (const q of selectedExam?.questions || []) {
      const existing = attempt.grades?.find(g => g.questionId === q.id);
      initial[q.id] = {
        awardedMarks: existing ? String(existing.awardedMarks) : '',
        feedback: existing?.feedback || ''
      };
    }
    setGradeDrafts(initial);
  };

  const createExam = async (event: React.FormEvent) => {
    event.preventDefault();
    const chosen = questions.filter(q => selectedIds.includes(q.id));
    if (!title.trim() || chosen.length === 0 || Number(duration) < 5) {
      setNotice(t('পরীক্ষার নাম, প্রশ্ন এবং কমপক্ষে ৫ মিনিট সময় দিন।', 'Enter an exam title, select questions, and set at least 5 minutes.'));
      return;
    }
    setBusy(true);
    try {
      const res = await apiAdminCreateWrittenModelExam({
        title: title.trim(),
        description: description.trim(),
        durationMinutes: Number(duration),
        status: publishNow ? 'live' : 'draft',
        questions: chosen.map(q => ({
          id: q.id,
          subjectId: q.subjectId,
          titleBn: q.titleBn,
          promptBn: q.promptBn,
          statutoryReference: q.statutoryReference || '',
          maxMarks: Math.max(1, Number(marks[q.id] || q.maxMarks))
        }))
      });
      if (!res.ok) throw new Error(res.message || 'Unable to create exam');
      setTitle(''); setDescription(''); setSelectedIds([]); setMarks({}); setPublishNow(false);
      setNotice(t('লিখিত মডেল পরীক্ষা তৈরি হয়েছে।', 'Written model exam created.'));
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Error');
    } finally { setBusy(false); }
  };

  const setExamStatus = async (exam: WrittenModelExam, status: 'draft' | 'live' | 'closed') => {
    setBusy(true);
    try {
      const res = await apiAdminSetWrittenModelExamStatus(exam.id, status);
      if (!res.ok) throw new Error(res.message || 'Unable to update status');
      setNotice(t('পরীক্ষার অবস্থা আপডেট হয়েছে।', 'Exam status updated.'));
      await load();
      if (selectedExam?.id === exam.id) await loadAttempts({ ...exam, status });
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Error'); }
    finally { setBusy(false); }
  };

  const markReceived = async (attempt: WrittenModelExamAttempt) => {
    setBusy(true);
    try {
      const res = await apiAdminMarkWrittenModelExamReceived(attempt.id);
      if (!res.ok) throw new Error(res.message || 'Unable to update submission');
      if (selectedExam) await loadAttempts(selectedExam);
      setSelectedAttempt(prev => prev ? { ...prev, status: 'received', receivedAt: new Date().toISOString() } : prev);
      setNotice(t('WhatsApp খাতা গ্রহণ করা হয়েছে হিসেবে চিহ্নিত হয়েছে।', 'Submission marked as received.'));
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Error'); }
    finally { setBusy(false); }
  };

  const saveGrades = async () => {
    if (!selectedAttempt || !selectedExam?.questions?.length) return;
    const grades = selectedExam.questions.map(q => ({
      questionId: q.id,
      awardedMarks: Number(gradeDrafts[q.id]?.awardedMarks),
      maxMarks: q.maxMarks,
      feedback: gradeDrafts[q.id]?.feedback || ''
    }));
    if (grades.some(g => !Number.isFinite(g.awardedMarks) || g.awardedMarks < 0 || g.awardedMarks > g.maxMarks)) {
      setNotice(t('প্রতিটি প্রশ্নের নম্বর ০ থেকে সর্বোচ্চ নম্বরের মধ্যে দিন।', 'Enter valid marks within each question maximum.'));
      return;
    }
    setBusy(true);
    try {
      const res = await apiAdminGradeWrittenModelExamAttempt(selectedAttempt.id, { grades, overallFeedback });
      if (!res.ok) throw new Error(res.message || 'Unable to save grades');
      setNotice(t('ফলাফল খসড়া হিসেবে সংরক্ষিত হয়েছে।', 'Grades saved as a draft.'));
      await loadAttempts(selectedExam);
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Error'); }
    finally { setBusy(false); }
  };

  const publishResult = async () => {
    if (!selectedAttempt) return;
    setBusy(true);
    try {
      const res = await apiAdminPublishWrittenModelExamResult(selectedAttempt.id);
      if (!res.ok) throw new Error(res.message || 'Unable to publish result');
      setNotice(t('ফলাফল শিক্ষার্থীর অ্যাকাউন্টে প্রকাশিত হয়েছে।', 'Result published to the student account.'));
      if (selectedExam) await loadAttempts(selectedExam);
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Error'); }
    finally { setBusy(false); }
  };

  const downloadWrittenExamCsv = (fileName: string, rows: WrittenModelExamAttempt[]) => {
    if (!selectedExam || rows.length === 0) return;
    const csv = buildWrittenModelExamCsv(selectedExam, rows);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const selectedTotal = selectedExam?.questions?.reduce((sum, q) => sum + Number(gradeDrafts[q.id]?.awardedMarks || 0), 0) || 0;

  return (
    <div className="space-y-5">
      <style>{'@media print { body * { visibility: hidden !important; } .written-model-result-print, .written-model-result-print * { visibility: visible !important; } .written-model-result-print { position: absolute; inset: 0; } }'}</style>
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-2">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="font-black text-[#102A43] dark:text-white flex items-center gap-2"><ClipboardList className="w-5 h-5 text-[#D4AF37]"/>{t('লিখিত মডেল পরীক্ষা', 'Written Model Exams')}</h3>
            <p className="text-xs text-slate-500 mt-1">{t('প্রশ্ন নির্বাচন, পরীক্ষার সময় নির্ধারণ, WhatsApp-এ PDF খাতা গ্রহণ এবং ফলাফল প্রকাশ।', 'Create exams, receive handwritten PDFs via WhatsApp, grade and publish results.')}</p>
          </div>
          <button onClick={() => void load()} className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800" aria-label="Refresh"><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`}/></button>
        </div>
        {notice && <p className="text-xs font-semibold text-teal-700 dark:text-teal-300">{notice}</p>}
      </div>

      <form onSubmit={createExam} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
        <h4 className="font-black text-sm text-[#102A43] dark:text-white">{t('নতুন লিখিত মডেল পরীক্ষা তৈরি', 'Create a Written Model Exam')}</h4>
        <input value={title} onChange={e => setTitle(e.target.value)} required maxLength={240} placeholder={t('পরীক্ষার নাম', 'Exam title')} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2.5 text-sm"/>
        <textarea value={description} onChange={e => setDescription(e.target.value)} rows={2} placeholder={t('নির্দেশনা (ঐচ্ছিক)', 'Instructions (optional)')} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2.5 text-sm"/>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-bold">{t('সময় (মিনিট)', 'Duration (minutes)')}</label>
          <input type="number" min={5} max={600} value={duration} onChange={e => setDuration(e.target.value)} className="w-28 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-sm"/>
          <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={publishNow} onChange={e => setPublishNow(e.target.checked)}/>{t('তৈরির সঙ্গে Live করুন', 'Publish Live immediately')}</label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={subjectFilter} onChange={e => setSubjectFilter(e.target.value as CanonicalSubjectId | 'all')} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs">
            <option value="all">{t('সকল বিষয়', 'All subjects')}</option>
            {CANONICAL_LAW_SUBJECT_SECTIONS.map(s => <option key={s.id} value={s.id}>{language === 'bn' ? s.nameBn : s.nameEn}</option>)}
          </select>
          <span className="text-xs text-slate-500">{selectedIds.length} {t('টি প্রশ্ন নির্বাচিত', 'questions selected')} · {totalMarks} {t('নম্বর', 'marks')}</span>
        </div>
        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-100 dark:border-slate-800 rounded-xl">
          {filteredQuestions.map(q => (
            <div key={q.id} className="p-3 flex flex-wrap items-center gap-2 text-xs">
              <input type="checkbox" checked={selectedIds.includes(q.id)} onChange={e => setSelectedIds(prev => e.target.checked ? [...prev, q.id] : prev.filter(id => id !== q.id))}/>
              <div className="min-w-0 flex-1"><p className="font-bold">{q.titleBn}</p><p className="text-slate-500">{q.subjectId} · {q.contentCategory}</p></div>
              {selectedIds.includes(q.id) && <input type="number" min={1} max={100} value={marks[q.id] ?? String(q.maxMarks)} onChange={e => setMarks(prev => ({ ...prev, [q.id]: e.target.value }))} aria-label={t('প্রশ্নের নম্বর','Question marks')} className="w-20 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-2 py-1.5"/>}
            </div>
          ))}
          {filteredQuestions.length === 0 && <p className="p-4 text-xs text-slate-500">{t('কোনো প্রকাশিত লিখিত প্রশ্ন পাওয়া যায়নি।','No published written questions found.')}</p>}
        </div>
        <button disabled={busy || selectedIds.length === 0} className="inline-flex items-center gap-2 rounded-xl bg-[#102A43] px-4 py-2.5 text-sm font-bold text-[#D4AF37] disabled:opacity-50"><Plus className="w-4 h-4"/>{t('পরীক্ষা তৈরি করুন','Create Exam')}</button>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
          <h4 className="font-black text-sm">{t('পরীক্ষার তালিকা','Exam List')}</h4>
          {exams.map(exam => <div key={exam.id} className={`rounded-xl border p-3 space-y-2 ${selectedExam?.id === exam.id ? 'border-[#D4AF37]' : 'border-slate-200 dark:border-slate-700'}`}>
            <button onClick={() => void loadAttempts(exam)} className="w-full text-left"><p className="font-bold text-sm">{exam.title}</p><p className="text-[11px] text-slate-500">{exam.questionCount} {t('প্রশ্ন','questions')} · {exam.totalMarks} {t('নম্বর','marks')} · {exam.durationMinutes} {t('মিনিট','min')} · {exam.status}</p></button>
            <div className="flex flex-wrap gap-2">
              {(['draft','live','closed'] as const).filter(s => s !== exam.status).map(s => <button key={s} disabled={busy} onClick={() => void setExamStatus(exam,s)} className="rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold">{s === 'live' ? t('Live করুন','Go Live') : s === 'closed' ? t('বন্ধ করুন','Close') : t('Draft করুন','Set Draft')}</button>)}
            </div>
          </div>)}
          {exams.length === 0 && <p className="text-xs text-slate-500">{t('এখনো কোনো পরীক্ষা তৈরি হয়নি।','No exams created yet.')}</p>}
        </section>

        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-black text-sm">{t('পরীক্ষার্থী ও খাতা মূল্যায়ন','Candidates & Grading')}</h4>
            <button
              type="button"
              disabled={!selectedExam || attempts.length === 0}
              onClick={() => selectedExam && downloadWrittenExamCsv(
                `written_exam_${selectedExam.id}_all_students.csv`, attempts
              )}
              className="rounded-lg bg-[#102A43] text-[#D4AF37] px-3 py-2 text-xs font-bold disabled:opacity-40"
            >
              {t('সব শিক্ষার্থীর রিপোর্ট CSV','Export all students CSV')} ({attempts.length})
            </button>
          </div>
          {!selectedExam ? <p className="text-xs text-slate-500">{t('বাম পাশ থেকে একটি পরীক্ষা নির্বাচন করুন।','Select an exam from the list.')}</p> : <>
            {attempts.map(attempt => <button key={attempt.id} onClick={() => selectAttempt(attempt)} className={`w-full rounded-xl border p-3 text-left ${selectedAttempt?.id === attempt.id ? 'border-[#D4AF37]' : 'border-slate-200 dark:border-slate-700'}`}>
              <span className="block text-sm font-bold">{attempt.studentName}</span><span className="block text-[11px] text-slate-500">{attempt.studentEmail} · {attempt.status}</span>
            </button>)}
            {attempts.length === 0 && <p className="text-xs text-slate-500">{t('এখনো কেউ পরীক্ষা শুরু করেনি।','No candidates yet.')}</p>}
          </>}
          {selectedAttempt && selectedExam?.questions && <div className="border-t border-slate-200 dark:border-slate-700 pt-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-bold text-sm">{selectedAttempt.studentName}</p>
                <span className="text-xs text-slate-500">{selectedAttempt.status}</span>
              </div>
              <button
                type="button"
                onClick={() => downloadWrittenExamCsv(
                  `written_exam_${selectedExam.id}_student_${selectedAttempt.userId}.csv`,
                  [selectedAttempt]
                )}
                className="rounded-lg bg-teal-700 text-white px-3 py-2 text-xs font-bold"
              >
                {t('এই শিক্ষার্থীর রিপোর্ট CSV','Export this student CSV')}
              </button>
            </div>
            {selectedAttempt.status === 'whatsapp_opened' && <button disabled={busy} onClick={() => void markReceived(selectedAttempt)} className="rounded-lg bg-teal-50 text-teal-800 px-3 py-2 text-xs font-bold"><CheckCircle2 className="inline w-3.5 h-3.5 mr-1"/>{t('PDF খাতা পেয়েছি','Mark PDF received')}</button>}
            {(selectedAttempt.status === 'received' || selectedAttempt.status === 'graded') && selectedExam.questions.map(q => <div key={q.id} className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3 space-y-2">
              <p className="text-xs font-bold">{q.titleBn} · {q.maxMarks} {t('নম্বর','marks')}</p>
              <input type="number" min={0} max={q.maxMarks} step="0.5" value={gradeDrafts[q.id]?.awardedMarks ?? ''} onChange={e => setGradeDrafts(prev => ({ ...prev, [q.id]: { awardedMarks: e.target.value, feedback: prev[q.id]?.feedback || '' } }))} placeholder={t('প্রাপ্ত নম্বর','Awarded marks')} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-sm"/>
              <textarea rows={2} value={gradeDrafts[q.id]?.feedback ?? ''} onChange={e => setGradeDrafts(prev => ({ ...prev, [q.id]: { awardedMarks: prev[q.id]?.awardedMarks || '', feedback: e.target.value } }))} placeholder={t('প্রশ্নভিত্তিক মন্তব্য (ঐচ্ছিক)','Question feedback (optional)')} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs"/>
            </div>)}
            {(selectedAttempt.status === 'received' || selectedAttempt.status === 'graded') && <textarea rows={2} value={overallFeedback} onChange={e => setOverallFeedback(e.target.value)} placeholder={t('সামগ্রিক মন্তব্য','Overall feedback')} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs"/>}
            {(selectedAttempt.status === 'received' || selectedAttempt.status === 'graded') && <p className="text-xs font-bold">{t('মোট প্রাপ্ত নম্বর:','Total awarded:')} {selectedTotal} / {selectedExam.totalMarks}</p>}
            {(selectedAttempt.status === 'received' || selectedAttempt.status === 'graded') && <div className="flex flex-wrap gap-2 print:hidden">
              <button disabled={busy} onClick={() => void saveGrades()} className="rounded-lg bg-[#102A43] text-[#D4AF37] px-3 py-2 text-xs font-bold"><ShieldCheck className="inline w-3.5 h-3.5 mr-1"/>{t('ফলাফল সংরক্ষণ','Save grades')}</button>
              <button disabled={busy || selectedAttempt.status !== 'graded'} onClick={() => void publishResult()} className="rounded-lg bg-teal-700 text-white px-3 py-2 text-xs font-bold"><Send className="inline w-3.5 h-3.5 mr-1"/>{t('শিক্ষার্থীর কাছে প্রকাশ','Publish to student')}</button>
              <button onClick={() => window.print()} className="rounded-lg bg-slate-100 dark:bg-slate-800 px-3 py-2 text-xs font-bold"><Printer className="inline w-3.5 h-3.5 mr-1"/>{t('মার্কশিট প্রিন্ট / PDF','Print / PDF marksheet')}</button>
            </div>}
            {(selectedAttempt.status === 'received' || selectedAttempt.status === 'graded') && <div className="written-model-result-print hidden print:block text-black bg-white p-8">
              <h1 className="text-2xl font-bold text-center">সনদ প্রস্তুতি বিডি</h1><h2 className="text-lg font-bold text-center mt-2">{selectedExam.title}</h2>
              <p className="mt-5">শিক্ষার্থী: {selectedAttempt.studentName} ({selectedAttempt.studentEmail})</p>
              <table className="w-full border-collapse mt-5 text-sm"><thead><tr><th className="border p-2 text-left">প্রশ্ন</th><th className="border p-2">প্রাপ্ত নম্বর</th><th className="border p-2">পূর্ণমান</th></tr></thead><tbody>{selectedExam.questions.map(q => <tr key={q.id}><td className="border p-2">{q.titleBn}</td><td className="border p-2 text-center">{gradeDrafts[q.id]?.awardedMarks || 0}</td><td className="border p-2 text-center">{q.maxMarks}</td></tr>)}</tbody></table>
              <p className="font-bold mt-5">মোট নম্বর: {selectedTotal} / {selectedExam.totalMarks}</p><p className="mt-4">মন্তব্য: {overallFeedback}</p><p className="mt-12">পরীক্ষা নিয়ন্ত্রক</p>
            </div>}
          </div>}
        </section>
      </div>
    </div>
  );
};
