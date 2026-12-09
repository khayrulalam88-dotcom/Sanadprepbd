import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Download,
  Edit,
  FileSpreadsheet,
  FileText,
  FileUp,
  Layers,
  Loader2,
  PenTool,
  Plus,
  RefreshCw,
  Scale,
  Trash2,
  Upload
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  ALL_TOP_LEVEL_SECTIONS,
  CANONICAL_LAW_SUBJECT_SECTIONS
} from '../data/contentSections';
import {
  apiAdminApproveMaterial,
  apiAdminDeleteChapter,
  apiAdminDeleteDrafting,
  apiAdminDeleteMaterial,
  apiAdminDeleteProblemSolution,
  apiAdminDeleteTopic,
  apiAdminFetchChapters,
  apiAdminFetchDrafting,
  apiAdminFetchMaterials,
  apiAdminFetchProblemSolutions,
  apiAdminGetCsvLogs,
  apiAdminGetCsvTemplate,
  apiAdminImportCsv,
  apiAdminPreviewCsv,
  apiAdminSaveChapter,
  apiAdminSaveDrafting,
  apiAdminSaveMaterial,
  apiAdminSaveProblemSolution,
  apiAdminSaveTopic,
  apiAdminUploadPdfMaterial
} from '../lib/api';
import type {
  CanonicalSubjectId,
  ContentChapter,
  ContentSectionId,
  ContentTopic,
  CsvImportLog,
  CsvImportTargetType,
  DraftingCategory,
  DraftingItem,
  PdfProcessingJob,
  ProblemSolutionItem,
  StudyMaterial
} from '../types';
import type { CsvImportPreviewReport, CsvTemplateSpec } from '../utils/masterCsvParser';

type ContentSubView = 'chapters' | 'materials' | 'drafting' | 'problems' | 'csv';

const DRAFTING_CATEGORIES: Array<{ id: DraftingCategory; labelBn: string; labelEn: string }> = [
  { id: 'plaint', labelBn: 'আরজি (Plaint)', labelEn: 'Plaint' },
  { id: 'written_statement', labelBn: 'লিখিত জবাব (Written Statement)', labelEn: 'Written Statement' },
  { id: 'affidavit', labelBn: 'হলফনামা (Affidavit)', labelEn: 'Affidavit' },
  { id: 'application_petition', labelBn: 'দরখাস্ত / পিটিশন (Petition)', labelEn: 'Application / Petition' },
  { id: 'legal_notice', labelBn: 'লিগ্যাল নোটিশ (Legal Notice)', labelEn: 'Legal Notice' }
];

const CSV_TARGETS: Array<{ id: CsvImportTargetType; labelBn: string; labelEn: string }> = [
  { id: 'chapters_topics', labelBn: 'অধ্যায় ও টপিক (Chapters/Topics)', labelEn: 'Chapters & Topics' },
  { id: 'study_materials', labelBn: 'স্টাডি ম্যাটেরিয়াল (Study Materials)', labelEn: 'Study Materials' },
  { id: 'drafting_items', labelBn: 'ড্রাফটিং টেমপ্লেট (Drafting)', labelEn: 'Drafting Items' },
  { id: 'problem_solutions', labelBn: 'সমস্যা ও সমাধান (Problem Solutions)', labelEn: 'Problem Solutions' },
  { id: 'general_questions', labelBn: 'সাধারণ প্রশ্ন (General Questions)', labelEn: 'General Questions' },
  { id: 'previous_year_questions', labelBn: 'বিগত বছরের প্রশ্ন (PYQ)', labelEn: 'Previous Year Questions' }
];

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(reader.error || new Error('File read failed'));
    reader.readAsDataURL(file);
  });
}

export const AdminContentTab: React.FC = () => {
  const { language, t } = useApp();

  const [subView, setSubView] = useState<ContentSubView>('chapters');
  const [selectedSectionId, setSelectedSectionId] = useState<ContentSectionId>('sub_cpc');
  const [loading, setLoading] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  // Chapters & Topics State
  const [chapters, setChapters] = useState<ContentChapter[]>([]);
  const [topics, setTopics] = useState<ContentTopic[]>([]);
  const [editingChapterId, setEditingChapterId] = useState<string | undefined>(undefined);
  const [chapterTitleBn, setChapterTitleBn] = useState('');
  const [chapterTitleEn, setChapterTitleEn] = useState('');
  const [chapterOrder, setChapterOrder] = useState<number>(1);
  const [chapterPublished, setChapterPublished] = useState<boolean>(true);

  const [editingTopicId, setEditingTopicId] = useState<string | undefined>(undefined);
  const [topicChapterId, setTopicChapterId] = useState<string>('');
  const [topicTitleBn, setTopicTitleBn] = useState('');
  const [topicTitleEn, setTopicTitleEn] = useState('');
  const [topicOrder, setTopicOrder] = useState<number>(1);
  const [topicPublished, setTopicPublished] = useState<boolean>(true);

  // Study Materials & PDF OCR State
  const [materials, setMaterials] = useState<StudyMaterial[]>([]);
  const [pdfJobs, setPdfJobs] = useState<PdfProcessingJob[]>([]);
  const [editingMaterialId, setEditingMaterialId] = useState<string | undefined>(undefined);
  const [matChapterId, setMatChapterId] = useState('');
  const [matTopicId, setMatTopicId] = useState('');
  const [matTitleBn, setMatTitleBn] = useState('');
  const [matTitleEn, setMatTitleEn] = useState('');
  const [matSummaryBn, setMatSummaryBn] = useState('');
  const [matSummaryEn, setMatSummaryEn] = useState('');
  const [matPlainText, setMatPlainText] = useState('');
  const [matPublished, setMatPublished] = useState<boolean>(true);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfOcrLang, setPdfOcrLang] = useState('ben+eng');

  // Drafting Items State
  const [draftingItems, setDraftingItems] = useState<DraftingItem[]>([]);
  const [editingDraftId, setEditingDraftId] = useState<string | undefined>(undefined);
  const [draftCategory, setDraftCategory] = useState<DraftingCategory>('plaint');
  const [draftTitleBn, setDraftTitleBn] = useState('');
  const [draftTitleEn, setDraftTitleEn] = useState('');
  const [draftScenarioBn, setDraftScenarioBn] = useState('');
  const [draftTemplateBn, setDraftTemplateBn] = useState('');
  const [draftTemplateEn, setDraftTemplateEn] = useState('');
  const [draftExplanationBn, setDraftExplanationBn] = useState('');
  const [draftStatutoryBasis, setDraftStatutoryBasis] = useState('');
  const [draftPublished, setDraftPublished] = useState(true);

  // Problem Solutions State
  const [problemItems, setProblemItems] = useState<ProblemSolutionItem[]>([]);
  const [editingProblemId, setEditingProblemId] = useState<string | undefined>(undefined);
  const [probSubjectId, setProbSubjectId] = useState<CanonicalSubjectId>('sub_cpc');
  const [probTitleBn, setProbTitleBn] = useState('');
  const [probTitleEn, setProbTitleEn] = useState('');
  const [probScenarioBn, setProbScenarioBn] = useState('');
  const [probProvisions, setProbProvisions] = useState('');
  const [probStepsText, setProbStepsText] = useState('');
  const [probAnswerBn, setProbAnswerBn] = useState('');
  const [probExplanationBn, setProbExplanationBn] = useState('');
  const [probPublished, setProbPublished] = useState(true);

  // Master CSV Bulk Import State
  const [csvTargetType, setCsvTargetType] = useState<CsvImportTargetType>('study_materials');
  const [csvSectionId, setCsvSectionId] = useState<ContentSectionId>('sub_cpc');
  const [csvText, setCsvText] = useState('');
  const [csvFileName, setCsvFileName] = useState('import.csv');
  const [csvTemplate, setCsvTemplate] = useState<CsvTemplateSpec | null>(null);
  const [csvPreview, setCsvPreview] = useState<CsvImportPreviewReport | null>(null);
  const [csvLogs, setCsvLogs] = useState<CsvImportLog[]>([]);

  const sectionTopicsForChapter = useMemo(
    () => topics.filter(tp => !matChapterId || tp.chapterId === matChapterId),
    [matChapterId, topics]
  );

  const loadChaptersAndMaterials = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [chapRes, matRes] = await Promise.all([
        apiAdminFetchChapters(selectedSectionId),
        apiAdminFetchMaterials(selectedSectionId)
      ]);
      if (chapRes.ok && chapRes.data) {
        const chaps = chapRes.data.chapters || [];
        setChapters(chaps);
        setTopics(chapRes.data.topics || []);
        if (chaps.length > 0 && !topicChapterId) {
          setTopicChapterId(chaps[0].id);
        }
      } else {
        setErrorMsg(chapRes.message || t('অধ্যায় লোড করা যায়নি।', 'Failed to load chapters.'));
      }
      if (matRes.ok && matRes.data) {
        setMaterials(matRes.data.materials || []);
        setPdfJobs(matRes.data.jobs || []);
      }
    } finally {
      setLoading(false);
    }
  }, [selectedSectionId, t, topicChapterId]);

  const loadDrafting = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await apiAdminFetchDrafting();
      if (res.ok && res.data) {
        setDraftingItems(res.data.items || []);
      } else {
        setErrorMsg(res.message || t('ড্রাফটিং আইটেম লোড করা যায়নি।', 'Failed to load drafting items.'));
      }
    } finally {
      setLoading(false);
    }
  }, [t]);

  const loadProblems = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await apiAdminFetchProblemSolutions();
      if (res.ok && res.data) {
        setProblemItems(res.data.items || []);
      } else {
        setErrorMsg(res.message || t('প্রবলেম সলিউশন লোড করা যায়নি।', 'Failed to load problem solutions.'));
      }
    } finally {
      setLoading(false);
    }
  }, [t]);

  const loadCsvLogs = useCallback(async () => {
    const res = await apiAdminGetCsvLogs();
    if (res.ok && res.data) {
      setCsvLogs(res.data.logs || []);
    }
  }, []);

  useEffect(() => {
    if (subView === 'chapters' || subView === 'materials') {
      void loadChaptersAndMaterials();
    } else if (subView === 'drafting') {
      void loadDrafting();
    } else if (subView === 'problems') {
      void loadProblems();
    } else if (subView === 'csv') {
      void loadCsvLogs();
    }
  }, [subView, loadChaptersAndMaterials, loadDrafting, loadProblems, loadCsvLogs]);

  const handleSaveChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chapterTitleBn.trim()) return;
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await apiAdminSaveChapter({
        id: editingChapterId,
        sectionId: selectedSectionId,
        titleBn: chapterTitleBn.trim(),
        titleEn: chapterTitleEn.trim() || chapterTitleBn.trim(),
        displayOrder: chapterOrder,
        published: chapterPublished
      });
      if (!res.ok || !res.data?.success) {
        setErrorMsg(res.message || t('অধ্যায় সংরক্ষণ ব্যর্থ হয়েছে।', 'Failed to save chapter.'));
        return;
      }
      setEditingChapterId(undefined);
      setChapterTitleBn('');
      setChapterTitleEn('');
      setChapterOrder(chapters.length + 2);
      setSuccessMsg(t('অধ্যায় সফলভাবে সংরক্ষিত হয়েছে।', 'Chapter saved successfully.'));
      await loadChaptersAndMaterials();
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteChapter = async (id: string) => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiAdminDeleteChapter(id);
      if (!res.ok) {
        setErrorMsg(res.message || t('অধ্যায় মুছে ফেলা যায়নি।', 'Failed to delete chapter.'));
        return;
      }
      await loadChaptersAndMaterials();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topicChapterId || !topicTitleBn.trim()) return;
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await apiAdminSaveTopic({
        id: editingTopicId,
        sectionId: selectedSectionId,
        chapterId: topicChapterId,
        titleBn: topicTitleBn.trim(),
        titleEn: topicTitleEn.trim() || topicTitleBn.trim(),
        displayOrder: topicOrder,
        published: topicPublished
      });
      if (!res.ok || !res.data?.success) {
        setErrorMsg(res.message || t('টপিক সংরক্ষণ ব্যর্থ হয়েছে।', 'Failed to save topic.'));
        return;
      }
      setEditingTopicId(undefined);
      setTopicTitleBn('');
      setTopicTitleEn('');
      setTopicOrder(topics.length + 2);
      setSuccessMsg(t('টপিক সফলভাবে সংরক্ষিত হয়েছে।', 'Topic saved successfully.'));
      await loadChaptersAndMaterials();
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteTopic = async (id: string) => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiAdminDeleteTopic(id);
      if (!res.ok) {
        setErrorMsg(res.message || t('টপিক মুছে ফেলা যায়নি।', 'Failed to delete topic.'));
        return;
      }
      await loadChaptersAndMaterials();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!matTitleBn.trim() || !matPlainText.trim()) return;
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await apiAdminSaveMaterial({
        id: editingMaterialId,
        sectionId: selectedSectionId,
        chapterId: matChapterId || undefined,
        topicId: matTopicId || undefined,
        titleBn: matTitleBn.trim(),
        titleEn: matTitleEn.trim() || matTitleBn.trim(),
        summaryBn: matSummaryBn.trim() || undefined,
        summaryEn: matSummaryEn.trim() || undefined,
        plainText: matPlainText.trim(),
        published: matPublished
      });
      if (!res.ok || !res.data?.success) {
        setErrorMsg(res.message || t('স্টাডি ম্যাটেরিয়াল সংরক্ষণ ব্যর্থ হয়েছে।', 'Failed to save material.'));
        return;
      }
      setEditingMaterialId(undefined);
      setMatTitleBn('');
      setMatTitleEn('');
      setMatSummaryBn('');
      setMatSummaryEn('');
      setMatPlainText('');
      setSuccessMsg(t('স্টাডি ম্যাটেরিয়াল সংরক্ষিত হয়েছে।', 'Study material saved.'));
      await loadChaptersAndMaterials();
    } finally {
      setBusy(false);
    }
  };

  const handleUploadPdf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pdfFile) return;
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const base64Data = await readFileAsBase64(pdfFile);
      const res = await apiAdminUploadPdfMaterial({
        fileName: pdfFile.name,
        mimeType: pdfFile.type || 'application/pdf',
        base64Data,
        sectionId: selectedSectionId,
        chapterId: matChapterId || undefined,
        topicId: matTopicId || undefined,
        titleBn: matTitleBn.trim() || undefined,
        titleEn: matTitleEn.trim() || undefined,
        ocrLanguage: pdfOcrLang
      });
      if (!res.ok || !res.data?.success) {
        setErrorMsg(res.message || t('PDF আপলোড ও OCR ব্যর্থ হয়েছে।', 'PDF upload & extraction failed.'));
        return;
      }
      setPdfFile(null);
      setSuccessMsg(
        t(
          `PDF প্রক্রিয়াকরণ সম্পন্ন (${res.data.job.pageCount} পৃষ্ঠা)। অনুগ্রহ করে রিভিউ করে অনুমোদন দিন।`,
          `PDF processed (${res.data.job.pageCount} pages). Review and approve below.`
        )
      );
      await loadChaptersAndMaterials();
    } finally {
      setBusy(false);
    }
  };

  const handleApproveMaterial = async (id: string, published: boolean) => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiAdminApproveMaterial(id, published);
      if (!res.ok || !res.data?.success) {
        setErrorMsg(res.message || t('অনুমোদন আপডেট ব্যর্থ হয়েছে।', 'Approval failed.'));
        return;
      }
      setSuccessMsg(published ? t('ম্যাটেরিয়াল প্রকাশিত হয়েছে।', 'Material approved & published.') : t('প্রকাশ স্থগিত হয়েছে।', 'Material unpublished.'));
      await loadChaptersAndMaterials();
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteMaterial = async (id: string) => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiAdminDeleteMaterial(id);
      if (!res.ok) {
        setErrorMsg(res.message || t('মুছে ফেলা যায়নি।', 'Delete failed.'));
        return;
      }
      await loadChaptersAndMaterials();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDrafting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftTitleBn.trim() || !draftTemplateBn.trim()) return;
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await apiAdminSaveDrafting({
        id: editingDraftId,
        category: draftCategory,
        titleBn: draftTitleBn.trim(),
        titleEn: draftTitleEn.trim() || draftTitleBn.trim(),
        scenarioBn: draftScenarioBn.trim() || undefined,
        templateTextBn: draftTemplateBn.trim(),
        templateTextEn: draftTemplateEn.trim() || draftTemplateBn.trim(),
        explanationBn: draftExplanationBn.trim() || '',
        statutoryBasis: draftStatutoryBasis.trim() || undefined,
        published: draftPublished
      });
      if (!res.ok || !res.data?.success) {
        setErrorMsg(res.message || t('ড্রাফটিং সংরক্ষণ ব্যর্থ হয়েছে।', 'Failed to save drafting item.'));
        return;
      }
      setEditingDraftId(undefined);
      setDraftTitleBn('');
      setDraftTitleEn('');
      setDraftScenarioBn('');
      setDraftTemplateBn('');
      setDraftTemplateEn('');
      setDraftExplanationBn('');
      setDraftStatutoryBasis('');
      setSuccessMsg(t('ড্রাফটিং টেমপ্লেট সংরক্ষিত হয়েছে।', 'Drafting template saved.'));
      await loadDrafting();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProblem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!probTitleBn.trim() || !probScenarioBn.trim() || !probAnswerBn.trim()) return;
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const reasoningStepsBn = probStepsText
        .split('\n')
        .map(s => s.trim())
        .filter(Boolean);
      const res = await apiAdminSaveProblemSolution({
        id: editingProblemId,
        relatedSubjectId: probSubjectId,
        titleBn: probTitleBn.trim(),
        titleEn: probTitleEn.trim() || probTitleBn.trim(),
        scenarioBn: probScenarioBn.trim(),
        scenarioEn: probScenarioBn.trim(),
        applicableProvisions: probProvisions.trim() || '',
        reasoningStepsBn,
        reasoningStepsEn: reasoningStepsBn,
        modelAnswerBn: probAnswerBn.trim(),
        modelAnswerEn: probAnswerBn.trim(),
        explanationBn: probExplanationBn.trim() || '',
        published: probPublished
      });
      if (!res.ok || !res.data?.success) {
        setErrorMsg(res.message || t('প্রবলেম সলিউশন সংরক্ষণ ব্যর্থ হয়েছে।', 'Failed to save problem solution.'));
        return;
      }
      setEditingProblemId(undefined);
      setProbTitleBn('');
      setProbTitleEn('');
      setProbScenarioBn('');
      setProbProvisions('');
      setProbStepsText('');
      setProbAnswerBn('');
      setProbExplanationBn('');
      setSuccessMsg(t('প্রবলেম সলিউশন সংরক্ষিত হয়েছে।', 'Problem solution saved.'));
      await loadProblems();
    } finally {
      setBusy(false);
    }
  };

  const handleFetchCsvTemplate = async () => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiAdminGetCsvTemplate(csvTargetType, csvSectionId);
      if (res.ok && res.data?.template) {
        setCsvTemplate(res.data.template);
        if (!csvText.trim()) {
          setCsvText(res.data.template.csvContent);
        }
      } else {
        setErrorMsg(res.message || t('CSV টেমপ্লেট পাওয়া যায়নি।', 'Failed to fetch CSV template.'));
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewCsv = async () => {
    if (!csvText.trim()) return;
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await apiAdminPreviewCsv({
        targetType: csvTargetType,
        sectionId: csvSectionId,
        csvText
      });
      if (res.ok && res.data?.preview) {
        setCsvPreview(res.data.preview);
      } else {
        setErrorMsg(res.message || t('CSV প্রিভিউ ব্যর্থ হয়েছে।', 'CSV preview failed.'));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCommitCsv = async () => {
    if (!csvText.trim()) return;
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await apiAdminImportCsv({
        targetType: csvTargetType,
        sectionId: csvSectionId,
        csvText,
        fileName: csvFileName
      });
      if (res.ok && res.data?.success) {
        setCsvPreview(res.data.preview);
        setSuccessMsg(
          t(
            `CSV ইমপোর্ট সম্পন্ন: ${res.data.log.importedCount}টি যুক্ত, ${res.data.log.duplicateCount}টি ডুপ্লিকেট বাদ, ${res.data.log.failedCount}টি ব্যর্থ।`,
            `CSV import finished: ${res.data.log.importedCount} imported, ${res.data.log.duplicateCount} duplicates, ${res.data.log.failedCount} failed.`
          )
        );
        await loadCsvLogs();
      } else {
        setErrorMsg(res.message || t('CSV ইমপোর্ট ব্যর্থ হয়েছে।', 'CSV import failed.'));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Sub-navigation & Section selector */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-black text-[#102A43] dark:text-white flex items-center gap-2">
              <Layers className="w-5 h-5 text-[#D4AF37]" />
              <span>{t('৯-সেকশন কন্টেন্ট, PDF ও CSV ব্যবস্থাপনা', '9-Section Content, PDF & CSV Management')}</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t(
                'অধ্যায়, টপিক, স্টাডি ম্যাটেরিয়াল, PDF/OCR আপলোড, ড্রাফটিং, প্রবলেম সলিউশন এবং মাস্টার CSV ইমপোর্ট।',
                'Manage Chapters, Topics, Study Materials, PDF OCR uploads, Drafting templates, Problem Solutions & Bulk CSV.'
              )}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'chapters', icon: BookOpen, labelBn: 'অধ্যায় ও টপিক', labelEn: 'Chapters & Topics' },
                { id: 'materials', icon: FileText, labelBn: 'ম্যাটেরিয়াল ও PDF', labelEn: 'Materials & PDF' },
                { id: 'drafting', icon: PenTool, labelBn: 'ড্রাফটিং', labelEn: 'Drafting' },
                { id: 'problems', icon: Scale, labelBn: 'প্রবলেম সলিউশন', labelEn: 'Problem Solutions' },
                { id: 'csv', icon: FileSpreadsheet, labelBn: 'মাস্টার CSV', labelEn: 'Bulk CSV' }
              ] as const
            ).map(tab => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setSubView(tab.id);
                    setErrorMsg('');
                    setSuccessMsg('');
                  }}
                  className={`min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                    subView === tab.id
                      ? 'bg-[#102A43] dark:bg-[#D4AF37] text-[#D4AF37] dark:text-[#102A43]'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{language === 'bn' ? tab.labelBn : tab.labelEn}</span>
                </button>
              );
            })}
          </div>
        </div>

        {(subView === 'chapters' || subView === 'materials') && (
          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
              {t('৯টি কন্টেন্ট সেকশন:', 'Content Section:')}
            </label>
            <select
              value={selectedSectionId}
              onChange={e => {
                setSelectedSectionId(e.target.value as ContentSectionId);
                setMatChapterId('');
                setMatTopicId('');
                setTopicChapterId('');
              }}
              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-slate-100"
            >
              {ALL_TOP_LEVEL_SECTIONS.map(sec => (
                <option key={sec.id} value={sec.id}>
                  {sec.displayOrder}. {language === 'bn' ? sec.nameBn : sec.nameEn}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void loadChaptersAndMaterials()}
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{t('রিফ্রেশ', 'Refresh')}</span>
            </button>
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-semibold">
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* SUBVIEW 1: Chapters & Topics */}
      {subView === 'chapters' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Chapters Form + List */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="text-sm font-black text-[#102A43] dark:text-white">
              {editingChapterId ? t('অধ্যায় সম্পাদনা', 'Edit Chapter') : t('নতুন অধ্যায় যুক্ত করুন', 'Add Chapter')}
            </h3>
            <form onSubmit={handleSaveChapter} className="space-y-3 text-xs">
              <input
                type="text"
                value={chapterTitleBn}
                onChange={e => setChapterTitleBn(e.target.value)}
                placeholder={t('অধ্যায়ের বাংলা শিরোনাম *', 'Chapter Title (Bn) *')}
                className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                required
              />
              <input
                type="text"
                value={chapterTitleEn}
                onChange={e => setChapterTitleEn(e.target.value)}
                placeholder={t('ইংরেজি শিরোনাম', 'Chapter Title (En)')}
                className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
              />
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                  <span>{t('ক্রম:', 'Order:')}</span>
                  <input
                    type="number"
                    min={1}
                    value={chapterOrder}
                    onChange={e => setChapterOrder(Number(e.target.value) || 1)}
                    className="w-20 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 tabular-nums"
                  />
                </label>
                <label className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={chapterPublished}
                    onChange={e => setChapterPublished(e.target.checked)}
                  />
                  <span>{t('প্রকাশিত', 'Published')}</span>
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="ml-auto min-h-[38px] px-4 py-2 rounded-xl bg-[#102A43] text-[#D4AF37] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{editingChapterId ? t('আপডেট', 'Update') : t('অধ্যায় সংরক্ষণ', 'Save Chapter')}</span>
                </button>
              </div>
            </form>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 pt-2">
              {chapters.map(ch => (
                <div key={ch.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 dark:text-white truncate">
                      {ch.displayOrder}. {language === 'bn' ? ch.titleBn : ch.titleEn}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {ch.published ? t('প্রকাশিত', 'Published') : t('খসড়া', 'Draft')} · {topics.filter(tp => tp.chapterId === ch.id).length} {t('টপিক', 'topics')}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingChapterId(ch.id);
                        setChapterTitleBn(ch.titleBn);
                        setChapterTitleEn(ch.titleEn);
                        setChapterOrder(ch.displayOrder);
                        setChapterPublished(ch.published);
                      }}
                      className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      <Edit className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeleteChapter(ch.id)}
                      className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
              {!loading && chapters.length === 0 && (
                <p className="py-4 text-xs text-slate-500 dark:text-slate-400">{t('কোনো অধ্যায় পাওয়া যায়নি।', 'No chapters yet.')}</p>
              )}
            </div>
          </div>

          {/* Topics Form + List */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="text-sm font-black text-[#102A43] dark:text-white">
              {editingTopicId ? t('টপিক সম্পাদনা', 'Edit Topic') : t('নতুন টপিক যুক্ত করুন', 'Add Topic')}
            </h3>
            <form onSubmit={handleSaveTopic} className="space-y-3 text-xs">
              <select
                value={topicChapterId}
                onChange={e => setTopicChapterId(e.target.value)}
                className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                required
              >
                <option value="">{t('-- অধ্যায় নির্বাচন করুন --', '-- Select Chapter --')}</option>
                {chapters.map(ch => (
                  <option key={ch.id} value={ch.id}>
                    {language === 'bn' ? ch.titleBn : ch.titleEn}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={topicTitleBn}
                onChange={e => setTopicTitleBn(e.target.value)}
                placeholder={t('টপিকের বাংলা শিরোনাম *', 'Topic Title (Bn) *')}
                className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                required
              />
              <input
                type="text"
                value={topicTitleEn}
                onChange={e => setTopicTitleEn(e.target.value)}
                placeholder={t('ইংরেজি শিরোনাম', 'Topic Title (En)')}
                className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
              />
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                  <span>{t('ক্রম:', 'Order:')}</span>
                  <input
                    type="number"
                    min={1}
                    value={topicOrder}
                    onChange={e => setTopicOrder(Number(e.target.value) || 1)}
                    className="w-20 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 tabular-nums"
                  />
                </label>
                <label className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={topicPublished}
                    onChange={e => setTopicPublished(e.target.checked)}
                  />
                  <span>{t('প্রকাশিত', 'Published')}</span>
                </label>
                <button
                  type="submit"
                  disabled={busy || chapters.length === 0}
                  className="ml-auto min-h-[38px] px-4 py-2 rounded-xl bg-[#102A43] text-[#D4AF37] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{editingTopicId ? t('আপডেট', 'Update') : t('টপিক সংরক্ষণ', 'Save Topic')}</span>
                </button>
              </div>
            </form>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 pt-2">
              {topics.map(tp => (
                <div key={tp.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 dark:text-white truncate">
                      {tp.displayOrder}. {language === 'bn' ? tp.titleBn : tp.titleEn}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {chapters.find(c => c.id === tp.chapterId)?.titleBn || tp.chapterId}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingTopicId(tp.id);
                        setTopicChapterId(tp.chapterId);
                        setTopicTitleBn(tp.titleBn);
                        setTopicTitleEn(tp.titleEn);
                        setTopicOrder(tp.displayOrder);
                        setTopicPublished(tp.published);
                      }}
                      className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      <Edit className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeleteTopic(tp.id)}
                      className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
              {!loading && topics.length === 0 && (
                <p className="py-4 text-xs text-slate-500 dark:text-slate-400">{t('কোনো টপিক পাওয়া যায়নি।', 'No topics yet.')}</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUBVIEW 2: Study Materials & PDF/OCR Upload */}
      {subView === 'materials' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Manual Study Material Editor */}
            <form onSubmit={handleSaveMaterial} className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 text-xs">
              <h3 className="text-sm font-black text-[#102A43] dark:text-white">
                {editingMaterialId ? t('স্টাডি ম্যাটেরিয়াল সম্পাদনা', 'Edit Study Material') : t('নতুন স্টাডি ম্যাটেরিয়াল লিখুন', 'Create Study Material')}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  value={matChapterId}
                  onChange={e => {
                    setMatChapterId(e.target.value);
                    setMatTopicId('');
                  }}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                >
                  <option value="">{t('অধ্যায় (ঐচ্ছিক)', 'Chapter (Optional)')}</option>
                  {chapters.map(ch => (
                    <option key={ch.id} value={ch.id}>{ch.titleBn}</option>
                  ))}
                </select>
                <select
                  value={matTopicId}
                  onChange={e => setMatTopicId(e.target.value)}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                >
                  <option value="">{t('টপিক (ঐচ্ছিক)', 'Topic (Optional)')}</option>
                  {sectionTopicsForChapter.map(tp => (
                    <option key={tp.id} value={tp.id}>{tp.titleBn}</option>
                  ))}
                </select>
              </div>
              <input
                type="text"
                value={matTitleBn}
                onChange={e => setMatTitleBn(e.target.value)}
                placeholder={t('শিরোনাম (বাংলা) *', 'Title (Bn) *')}
                className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                required
              />
              <input
                type="text"
                value={matTitleEn}
                onChange={e => setMatTitleEn(e.target.value)}
                placeholder={t('শিরোনাম (ইংরেজি)', 'Title (En)')}
                className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
              />
              <input
                type="text"
                value={matSummaryBn}
                onChange={e => setMatSummaryBn(e.target.value)}
                placeholder={t('সংক্ষিপ্ত সারসংক্ষেপ', 'Short Summary')}
                className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
              />
              <textarea
                rows={5}
                value={matPlainText}
                onChange={e => setMatPlainText(e.target.value)}
                placeholder={t('মূল পাঠ্য / ধারা ও বিশ্লেষণ লিখুন *', 'Main legal text & notes *')}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                required
              />
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input type="checkbox" checked={matPublished} onChange={e => setMatPublished(e.target.checked)} />
                  <span>{t('সরাসরি প্রকাশ করুন', 'Publish Immediately')}</span>
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[38px] px-4 py-2 rounded-xl bg-[#102A43] text-[#D4AF37] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  <span>{editingMaterialId ? t('আপডেট', 'Update') : t('সংরক্ষণ করুন', 'Save Material')}</span>
                </button>
              </div>
            </form>

            {/* PDF Upload & OCR Pipeline */}
            <form onSubmit={handleUploadPdf} className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 text-xs flex flex-col justify-between">
              <div className="space-y-3">
                <h3 className="text-sm font-black text-[#102A43] dark:text-white flex items-center gap-2">
                  <FileUp className="w-4 h-4 text-[#D4AF37]" />
                  <span>{t('PDF আপলোড ও বাংলা/ইংরেজি OCR', 'Upload PDF & Run OCR Extraction')}</span>
                </h3>
                <p className="text-slate-500 dark:text-slate-400">
                  {t(
                    'ডিজিটাল বা স্ক্যান করা PDF আপলোড করুন। স্বয়ংক্রিয়ভাবে ব্লক ও পৃষ্ঠা বিভাজন তৈরি হবে এবং অ্যাডমিন অনুমোদনের পর পাঠকের কাছে দৃশ্যমান হবে।',
                    'Upload digital or scanned PDFs. Pages and structured text blocks are extracted for admin review and approval.'
                  )}
                </p>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={e => setPdfFile(e.target.files?.[0] || null)}
                  className="w-full p-2.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-slate-700 dark:text-slate-200"
                />
                <div className="flex items-center gap-3">
                  <label className="text-slate-600 dark:text-slate-300 font-semibold">{t('OCR ভাষা:', 'OCR Language:')}</label>
                  <select
                    value={pdfOcrLang}
                    onChange={e => setPdfOcrLang(e.target.value)}
                    className="min-h-[36px] px-3 py-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value="ben+eng">Bengali + English (ben+eng)</option>
                    <option value="ben">Bengali Only (ben)</option>
                    <option value="eng">English Only (eng)</option>
                  </select>
                </div>
                {pdfJobs.length > 0 && (
                  <div className="pt-2 space-y-1.5">
                    <p className="font-bold text-slate-700 dark:text-slate-300">{t('সাম্প্রতিক PDF প্রক্রিয়াকরণ:', 'Recent PDF Jobs:')}</p>
                    {pdfJobs.slice(0, 4).map(job => (
                      <div key={job.id} className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 flex items-center justify-between gap-2">
                        <span className="truncate font-medium">{job.fileName}</span>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                          {job.status} · {job.pageCount}p ({Math.round(job.averageConfidence || 0)}%)
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <button
                type="submit"
                disabled={busy || !pdfFile}
                className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-[#D4AF37] text-[#102A43] font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-4 h-4" />
                <span>{t('PDF আপলোড ও বিশ্লেষণ শুরু করুন', 'Upload PDF & Extract Text')}</span>
              </button>
            </form>
          </div>

          {/* Materials List */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h3 className="text-sm font-black text-[#102A43] dark:text-white">
              {t('সংরক্ষিত স্টাডি ম্যাটেরিয়াল', 'Saved Study Materials')} ({materials.length})
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {materials.map(mat => (
                <div key={mat.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-bold text-slate-900 dark:text-white truncate">
                      {language === 'bn' ? mat.titleBn : mat.titleEn}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {mat.extractionMethod} · {mat.pageCount}p ·{' '}
                      {mat.published ? t('প্রকাশিত', 'Published') : t('অননুমোদিত / খসড়া', 'Pending Review')}
                      {mat.needsManualReview ? ` · ${t('রিভিউ প্রয়োজন', 'Needs Review')}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleApproveMaterial(mat.id, !mat.published)}
                      className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer ${
                        mat.published
                          ? 'bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                          : 'bg-emerald-600 text-white'
                      }`}
                    >
                      {mat.published ? t('অপ্রকাশিত করুন', 'Unpublish') : t('অনুমোদন ও প্রকাশ', 'Approve & Publish')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingMaterialId(mat.id);
                        setMatChapterId(mat.chapterId || '');
                        setMatTopicId(mat.topicId || '');
                        setMatTitleBn(mat.titleBn);
                        setMatTitleEn(mat.titleEn);
                        setMatSummaryBn(mat.summaryBn || '');
                        setMatSummaryEn(mat.summaryEn || '');
                        setMatPlainText(mat.plainText);
                        setMatPublished(mat.published);
                      }}
                      className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 cursor-pointer"
                    >
                      <Edit className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeleteMaterial(mat.id)}
                      className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
              {!loading && materials.length === 0 && (
                <p className="py-4 text-slate-500 dark:text-slate-400">{t('এই সেকশনে কোনো ম্যাটেরিয়াল নেই।', 'No materials in this section.')}</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUBVIEW 3: Drafting Templates */}
      {subView === 'drafting' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={handleSaveDrafting} className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 text-xs">
            <h3 className="text-sm font-black text-[#102A43] dark:text-white">
              {editingDraftId ? t('ড্রাফটিং সম্পাদনা', 'Edit Drafting Template') : t('নতুন ড্রাফটিং টেমপ্লেট', 'Create Drafting Template')}
            </h3>
            <select
              value={draftCategory}
              onChange={e => setDraftCategory(e.target.value as DraftingCategory)}
              className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {DRAFTING_CATEGORIES.map(c => (
                <option key={c.id} value={c.id}>{language === 'bn' ? c.labelBn : c.labelEn}</option>
              ))}
            </select>
            <input
              type="text"
              value={draftTitleBn}
              onChange={e => setDraftTitleBn(e.target.value)}
              placeholder={t('শিরোনাম (বাংলা) *', 'Title (Bn) *')}
              className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              required
            />
            <input
              type="text"
              value={draftTitleEn}
              onChange={e => setDraftTitleEn(e.target.value)}
              placeholder={t('শিরোনাম (ইংরেজি)', 'Title (En)')}
              className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <input
              type="text"
              value={draftStatutoryBasis}
              onChange={e => setDraftStatutoryBasis(e.target.value)}
              placeholder={t('সংশ্লিষ্ট ধারা (যেমন: Order VII Rule 1 CPC)', 'Statutory Basis')}
              className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <textarea
              rows={5}
              value={draftTemplateBn}
              onChange={e => setDraftTemplateBn(e.target.value)}
              placeholder={t('ড্রাফট টেমপ্লেট (বাংলা) *', 'Drafting Template Text (Bn) *')}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              required
            />
            <textarea
              rows={3}
              value={draftExplanationBn}
              onChange={e => setDraftExplanationBn(e.target.value)}
              placeholder={t('আইনি ব্যাখ্যা ও নির্দেশিকা', 'Explanation & Notes')}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={draftPublished} onChange={e => setDraftPublished(e.target.checked)} />
                <span>{t('প্রকাশিত', 'Published')}</span>
              </label>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-[#102A43] text-[#D4AF37] font-bold cursor-pointer disabled:opacity-50"
              >
                {t('সংরক্ষণ করুন', 'Save Drafting')}
              </button>
            </div>
          </form>

          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h3 className="text-sm font-black text-[#102A43] dark:text-white">
              {t('সংরক্ষিত ড্রাফটিং নমুনা', 'Saved Drafting Templates')} ({draftingItems.length})
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {draftingItems.map(item => (
                <div key={item.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 dark:text-white truncate">{item.titleBn}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {item.category} · {item.published ? t('প্রকাশিত', 'Published') : t('খসড়া', 'Draft')}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingDraftId(item.id);
                        setDraftCategory(item.category);
                        setDraftTitleBn(item.titleBn);
                        setDraftTitleEn(item.titleEn);
                        setDraftScenarioBn(item.scenarioBn || '');
                        setDraftTemplateBn(item.templateTextBn);
                        setDraftTemplateEn(item.templateTextEn);
                        setDraftExplanationBn(item.explanationBn);
                        setDraftStatutoryBasis(item.statutoryBasis || '');
                        setDraftPublished(item.published);
                      }}
                      className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 cursor-pointer"
                    >
                      <Edit className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void apiAdminDeleteDrafting(item.id).then(() => loadDrafting())}
                      className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SUBVIEW 4: Problem Solutions */}
      {subView === 'problems' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={handleSaveProblem} className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 text-xs">
            <h3 className="text-sm font-black text-[#102A43] dark:text-white">
              {editingProblemId ? t('প্রবলেম সলিউশন সম্পাদনা', 'Edit Problem Solution') : t('নতুন প্রবলেম সলিউশন', 'Create Problem Solution')}
            </h3>
            <select
              value={probSubjectId}
              onChange={e => setProbSubjectId(e.target.value as CanonicalSubjectId)}
              className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {CANONICAL_LAW_SUBJECT_SECTIONS.map(sub => (
                <option key={sub.id} value={sub.id}>{language === 'bn' ? sub.nameBn : sub.nameEn}</option>
              ))}
            </select>
            <input
              type="text"
              value={probTitleBn}
              onChange={e => setProbTitleBn(e.target.value)}
              placeholder={t('শিরোনাম (বাংলা) *', 'Title (Bn) *')}
              className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              required
            />
            <textarea
              rows={3}
              value={probScenarioBn}
              onChange={e => setProbScenarioBn(e.target.value)}
              placeholder={t('ঘটনা / সমস্যার বিবরণ *', 'Case Scenario *')}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              required
            />
            <input
              type="text"
              value={probProvisions}
              onChange={e => setProbProvisions(e.target.value)}
              placeholder={t('প্রযোজ্য ধারা (Applicable Provisions)', 'Applicable Statutory Provisions')}
              className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <textarea
              rows={3}
              value={probStepsText}
              onChange={e => setProbStepsText(e.target.value)}
              placeholder={t('ধাপে ধাপে যুক্তি (প্রতি লাইনে একটি ধাপ)', 'Reasoning Steps (one per line)')}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <textarea
              rows={4}
              value={probAnswerBn}
              onChange={e => setProbAnswerBn(e.target.value)}
              placeholder={t('মডেল উত্তর *', 'Model Answer *')}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              required
            />
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={probPublished} onChange={e => setProbPublished(e.target.checked)} />
                <span>{t('প্রকাশিত', 'Published')}</span>
              </label>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-[#102A43] text-[#D4AF37] font-bold cursor-pointer disabled:opacity-50"
              >
                {t('সংরক্ষণ করুন', 'Save Problem Solution')}
              </button>
            </div>
          </form>

          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h3 className="text-sm font-black text-[#102A43] dark:text-white">
              {t('সংরক্ষিত প্রবলেম সলিউশন', 'Saved Problem Solutions')} ({problemItems.length})
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {problemItems.map(item => (
                <div key={item.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 dark:text-white truncate">{item.titleBn}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {item.relatedSubjectId || 'general'} · {item.published ? t('প্রকাশিত', 'Published') : t('খসড়া', 'Draft')}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingProblemId(item.id);
                        setProbSubjectId(item.relatedSubjectId || 'sub_cpc');
                        setProbTitleBn(item.titleBn);
                        setProbTitleEn(item.titleEn);
                        setProbScenarioBn(item.scenarioBn);
                        setProbProvisions(item.applicableProvisions);
                        setProbStepsText((item.reasoningStepsBn || []).join('\n'));
                        setProbAnswerBn(item.modelAnswerBn);
                        setProbExplanationBn(item.explanationBn || '');
                        setProbPublished(item.published);
                      }}
                      className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 cursor-pointer"
                    >
                      <Edit className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void apiAdminDeleteProblemSolution(item.id).then(() => loadProblems())}
                      className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SUBVIEW 5: Master CSV Bulk Import */}
      {subView === 'csv' && (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={csvTargetType}
              onChange={e => {
                setCsvTargetType(e.target.value as CsvImportTargetType);
                setCsvPreview(null);
              }}
              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {CSV_TARGETS.map(tg => (
                <option key={tg.id} value={tg.id}>{language === 'bn' ? tg.labelBn : tg.labelEn}</option>
              ))}
            </select>

            <select
              value={csvSectionId}
              onChange={e => setCsvSectionId(e.target.value as ContentSectionId)}
              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {ALL_TOP_LEVEL_SECTIONS.map(sec => (
                <option key={sec.id} value={sec.id}>{language === 'bn' ? sec.nameBn : sec.nameEn}</option>
              ))}
            </select>

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleFetchCsvTemplate()}
              className="min-h-[38px] px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('নমুনা টেমপ্লেট লোড', 'Load CSV Template')}</span>
            </button>

            <input
              type="file"
              accept=".csv,text/csv"
              onChange={async e => {
                const file = e.target.files?.[0];
                if (!file) return;
                setCsvFileName(file.name);
                setCsvText(await file.text());
                setCsvPreview(null);
              }}
              className="text-xs"
            />
          </div>

          {csvTemplate && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1">
              <p className="font-bold">{t('কলামসমূহ:', 'Required Columns:')}</p>
              <p className="font-mono text-[11px]">{csvTemplate.headers.join(', ')}</p>
            </div>
          )}

          <textarea
            rows={7}
            value={csvText}
            onChange={e => setCsvText(e.target.value)}
            placeholder={t('এখানে CSV ডাটা পেস্ট করুন অথবা ফাইল নির্বাচন করুন...', 'Paste CSV content or upload a .csv file...')}
            className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-[11px]"
          />

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || !csvText.trim()}
              onClick={() => void handlePreviewCsv()}
              className="min-h-[38px] px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-bold cursor-pointer disabled:opacity-50"
            >
              {t('যাচাই ও প্রিভিউ', 'Validate & Preview')}
            </button>
            <button
              type="button"
              disabled={busy || !csvText.trim()}
              onClick={() => void handleCommitCsv()}
              className="min-h-[38px] px-4 py-2 rounded-xl bg-[#102A43] text-[#D4AF37] font-bold cursor-pointer disabled:opacity-50"
            >
              {t('ডাটাবেজে ইমপোর্ট করুন', 'Commit CSV Import')}
            </button>
          </div>

          {csvPreview && (
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1">
              <p className="font-bold tabular-nums">
                {t('মোট সারি:', 'Total:')} {csvPreview.totalRows} · {t('বৈধ:', 'Valid:')} {csvPreview.validRows} ·{' '}
                {t('ডুপ্লিকেট:', 'Duplicates:')} {csvPreview.duplicateRows} · {t('ত্রুটি:', 'Errors:')} {csvPreview.invalidRows}
              </p>
              {csvPreview.rows
                .filter(row => row.status === 'invalid')
                .slice(0, 5)
                .map((row, i) => (
                  <p key={i} className="text-rose-600 dark:text-rose-400">
                    Row {row.rowNumber}: {row.errorMessage || t('অবৈধ তথ্য', 'Invalid row')}
                  </p>
                ))}
            </div>
          )}

          {csvLogs.length > 0 && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
              <p className="font-bold">{t('সাম্প্রতিক ইমপোর্ট লগ:', 'Recent CSV Import Logs:')}</p>
              {csvLogs.slice(0, 5).map(log => (
                <div key={log.id} className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                  <span>{log.fileName} ({log.targetType})</span>
                  <span className="font-mono tabular-nums">
                    +{log.importedCount} / dup:{log.duplicateCount} / err:{log.failedCount}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
