import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Download,
  Edit,
  FileSpreadsheet,
  FileText,
  Layers,
  Loader2,
  PenTool,
  Plus,
  RefreshCw,
  RotateCcw,
  Scale,
  Trash2
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  ALL_TOP_LEVEL_SECTIONS,
  CANONICAL_LAW_SUBJECT_SECTIONS,
  CONTENT_CATEGORIES
} from '../data/contentSections';
import {
  apiAdminApproveMaterial,
  apiAdminDeleteChapter,
  apiAdminDeleteDrafting,
  apiAdminDeleteMaterial,
  apiAdminDeleteProblemSolution,
  apiAdminDeleteTopic,
  apiAdminExportCsv,
  apiAdminFetchChapters,
  apiAdminFetchContentTrash,
  apiAdminFetchDrafting,
  apiAdminFetchMaterials,
  apiAdminFetchProblemSolutions,
  apiAdminGetCsvLogs,
  apiAdminGetCsvTemplate,
  apiAdminImportCsv,
  apiAdminPermanentDeleteContent,
  apiAdminPreviewCsv,
  apiAdminRestoreContent,
  apiAdminSaveChapter,
  apiAdminSaveDrafting,
  apiAdminSaveMaterial,
  apiAdminSaveProblemSolution,
  apiAdminSaveTopic,
  type TrashedContentSummaryItem
} from '../lib/api';
import type {
  CanonicalSubjectId,
  ContentCategoryKey,
  ContentChapter,
  ContentSectionId,
  ContentTopic,
  ContentTrashAuditEntry,
  CsvImportLog,
  CsvImportTargetType,
  DraftingCategory,
  DraftingItem,
  ProblemSolutionItem,
  StudyMaterial,
  TrashEntityType
} from '../types';
import {
  buildCsvErrorReport,
  type CsvImportPreviewReport,
  type CsvTemplateSpec
} from '../utils/masterCsvParser';

type ContentSubView = 'chapters' | 'materials' | 'drafting' | 'problems' | 'csv' | 'trash';

const DRAFTING_CATEGORIES: Array<{ id: DraftingCategory; labelBn: string; labelEn: string }> = [
  { id: 'plaint', labelBn: 'আরজি (Plaint)', labelEn: 'Plaint' },
  { id: 'written_statement', labelBn: 'লিখিত জবাব (Written Statement)', labelEn: 'Written Statement' },
  { id: 'affidavit', labelBn: 'হলফনামা (Affidavit)', labelEn: 'Affidavit' },
  { id: 'application_petition', labelBn: 'দরখাস্ত / পিটিশন (Petition)', labelEn: 'Application / Petition' },
  { id: 'legal_notice', labelBn: 'লিগ্যাল নোটিশ (Legal Notice)', labelEn: 'Legal Notice' }
];

const CSV_TARGETS: Array<{ id: CsvImportTargetType; labelBn: string; labelEn: string }> = [
  { id: 'dhara', labelBn: '০১. ধারা (01_Dhara.csv)', labelEn: '01. Dhara / Sections (01_Dhara.csv)' },
  { id: 'question_answer', labelBn: '০২. প্রশ্ন-উত্তর / লিখিত (02_Question_Answer.csv)', labelEn: '02. Question & Answer (02_Question_Answer.csv)' },
  { id: 'drafting', labelBn: '০৩. ড্রাফটিং (03_Drafting.csv)', labelEn: '03. Drafting (03_Drafting.csv)' },
  { id: 'problem_solution', labelBn: '০৪. প্রবলেম সল্যুশন (04_Problem_Solution.csv)', labelEn: '04. Problem Solution (04_Problem_Solution.csv)' },
  { id: 'viva_questions', labelBn: 'ভাইভা Q&A (Read-Only Viva)', labelEn: 'Read-Only Viva Q&A' },
  { id: 'chapters_topics', labelBn: 'অধ্যায় ও টপিক (Chapters/Topics)', labelEn: 'Chapters & Topics' },
  { id: 'general_questions', labelBn: 'MCQ প্রশ্ন সম্ভার (General Questions)', labelEn: 'General MCQ Questions' },
  { id: 'previous_year_questions', labelBn: 'বিগত বছরের MCQ প্রশ্ন (PYQ)', labelEn: 'Previous Year MCQ Questions' }
];

function triggerCsvDownload(fileName: string, csvText: string) {
  const withBom = csvText.startsWith('\uFEFF') ? csvText : `\uFEFF${csvText}`;
  const blob = new Blob([withBom], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const AdminContentTab: React.FC = () => {
  const { language, t } = useApp();

  const [subView, setSubView] = useState<ContentSubView>('csv');
  const [selectedSubjectId, setSelectedSubjectId] = useState<CanonicalSubjectId>('sub_cpc');
  const [selectedCategory, setSelectedCategory] = useState<ContentCategoryKey>('dhara');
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

  // Study Materials / Dhara State (Pure Text & CSV — Zero PDF/OCR)
  const [materials, setMaterials] = useState<StudyMaterial[]>([]);
  const [editingMaterialId, setEditingMaterialId] = useState<string | undefined>(undefined);
  const [matChapterId, setMatChapterId] = useState('');
  const [matTopicId, setMatTopicId] = useState('');
  const [matTitleBn, setMatTitleBn] = useState('');
  const [matTitleEn, setMatTitleEn] = useState('');
  const [matSummaryBn, setMatSummaryBn] = useState('');
  const [matSummaryEn, setMatSummaryEn] = useState('');
  const [matPlainText, setMatPlainText] = useState('');
  const [matPublished, setMatPublished] = useState<boolean>(true);

  // Drafting Items State
  const [draftingItems, setDraftingItems] = useState<DraftingItem[]>([]);
  const [editingDraftId, setEditingDraftId] = useState<string | undefined>(undefined);
  const [draftSubjectId, setDraftSubjectId] = useState<CanonicalSubjectId>('sub_cpc');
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

  // Pure CSV Import / Export State
  const [csvTargetType, setCsvTargetType] = useState<CsvImportTargetType>('dhara');
  const [csvSectionId, setCsvSectionId] = useState<ContentSectionId>('sub_cpc');
  const [csvText, setCsvText] = useState('');
  const [csvFileName, setCsvFileName] = useState('01_Dhara.csv');
  const [csvTemplate, setCsvTemplate] = useState<CsvTemplateSpec | null>(null);
  const [csvPreview, setCsvPreview] = useState<CsvImportPreviewReport | null>(null);
  const [csvLogs, setCsvLogs] = useState<CsvImportLog[]>([]);

  // Soft-Delete Trash / Restore / Bulk Permanent Delete State
  const [trashItems, setTrashItems] = useState<TrashedContentSummaryItem[]>([]);
  const [trashAuditLogs, setTrashAuditLogs] = useState<ContentTrashAuditEntry[]>([]);
  const [trashFilterType, setTrashFilterType] = useState<TrashEntityType | 'all'>('all');
  const [selectedTrashKeys, setSelectedTrashKeys] = useState<Set<string>>(new Set());
  const [trashActionReason, setTrashActionReason] = useState<string>('');
  const [confirmBulkPermanentDelete, setConfirmBulkPermanentDelete] = useState<boolean>(false);

  const sectionTopicsForChapter = useMemo(
    () => topics.filter(tp => !matChapterId || tp.chapterId === matChapterId),
    [matChapterId, topics]
  );

  const loadChaptersAndMaterials = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [chapRes, matRes] = await Promise.all([
        apiAdminFetchChapters(selectedSubjectId),
        apiAdminFetchMaterials({
          subjectId: selectedSubjectId,
          contentCategory: selectedCategory
        })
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
      }
    } finally {
      setLoading(false);
    }
  }, [selectedSubjectId, selectedCategory, t, topicChapterId]);

  const loadDrafting = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await apiAdminFetchDrafting(selectedSubjectId);
      if (res.ok && res.data) {
        setDraftingItems(res.data.items || []);
      } else {
        setErrorMsg(res.message || t('ড্রাফটিং আইটেম লোড করা যায়নি।', 'Failed to load drafting items.'));
      }
    } finally {
      setLoading(false);
    }
  }, [selectedSubjectId, t]);

  const loadProblems = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await apiAdminFetchProblemSolutions(selectedSubjectId);
      if (res.ok && res.data) {
        setProblemItems(res.data.items || []);
      } else {
        setErrorMsg(res.message || t('প্রবলেম সলিউশন লোড করা যায়নি।', 'Failed to load problem solutions.'));
      }
    } finally {
      setLoading(false);
    }
  }, [selectedSubjectId, t]);

  const loadCsvLogs = useCallback(async () => {
    const res = await apiAdminGetCsvLogs();
    if (res.ok && res.data) {
      setCsvLogs(res.data.logs || []);
    }
  }, []);

  const loadTrash = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await apiAdminFetchContentTrash({
        entityType: trashFilterType
      });
      if (res.ok && res.data) {
        setTrashItems(res.data.items || []);
        setTrashAuditLogs(res.data.auditLogs || []);
        setSelectedTrashKeys(new Set());
        setConfirmBulkPermanentDelete(false);
      } else {
        setErrorMsg(res.message || t('ট্র্যাশ আইটেম লোড করা যায়নি।', 'Failed to load trash items.'));
      }
    } finally {
      setLoading(false);
    }
  }, [trashFilterType, t]);

  useEffect(() => {
    if (subView === 'chapters' || subView === 'materials') {
      void loadChaptersAndMaterials();
    } else if (subView === 'drafting') {
      void loadDrafting();
    } else if (subView === 'problems') {
      void loadProblems();
    } else if (subView === 'csv') {
      void loadCsvLogs();
    } else if (subView === 'trash') {
      void loadTrash();
    }
  }, [subView, loadChaptersAndMaterials, loadDrafting, loadProblems, loadCsvLogs, loadTrash]);

  const handleSaveChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chapterTitleBn.trim()) return;
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await apiAdminSaveChapter({
        id: editingChapterId,
        sectionId: selectedSubjectId,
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
        sectionId: selectedSubjectId,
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
        sectionId: selectedSubjectId,
        subjectId: selectedSubjectId,
        contentCategory: selectedCategory,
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
        setErrorMsg(res.message || t('পাঠ্য নোট সংরক্ষণ ব্যর্থ হয়েছে।', 'Failed to save material.'));
        return;
      }
      setEditingMaterialId(undefined);
      setMatTitleBn('');
      setMatTitleEn('');
      setMatSummaryBn('');
      setMatSummaryEn('');
      setMatPlainText('');
      setSuccessMsg(t('পাঠ্য নোট সংরক্ষিত হয়েছে।', 'Study material saved.'));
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
      setSuccessMsg(
        published
          ? t('নোট প্রকাশিত হয়েছে।', 'Material approved & published.')
          : t('প্রকাশ স্থগিত হয়েছে।', 'Material unpublished.')
      );
      await loadChaptersAndMaterials();
    } finally {
      setBusy(false);
    }
  };

  const handleSoftDeleteMaterial = async (id: string) => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiAdminDeleteMaterial(id, false);
      if (!res.ok) {
        setErrorMsg(res.message || t('ট্র্যাশে পাঠানো যায়নি।', 'Soft-delete failed.'));
        return;
      }
      setSuccessMsg(t('নোটটি ট্র্যাশে স্থানান্তর করা হয়েছে।', 'Moved material to Trash.'));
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
        sectionId: draftSubjectId,
        subjectId: draftSubjectId,
        contentCategory: 'drafting',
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
        sectionId: probSubjectId,
        subjectId: probSubjectId,
        contentCategory: 'problem_solution',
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

  const handleFetchCsvTemplate = async (
    targetOverride?: CsvImportTargetType,
    downloadDirectly = false
  ) => {
    const target = targetOverride || csvTargetType;
    setBusy(true);
    setErrorMsg('');
    try {
      if (targetOverride) {
        setCsvTargetType(targetOverride);
        setCsvPreview(null);
      }
      const res = await apiAdminGetCsvTemplate(target, csvSectionId);
      if (res.ok && res.data?.template) {
        setCsvTemplate(res.data.template);
        setCsvFileName(res.data.template.fileName);
        setCsvText(res.data.template.csvContent);
        if (downloadDirectly) {
          triggerCsvDownload(res.data.template.fileName, res.data.template.csvContent);
          setSuccessMsg(
            t(
              `UTF-8 BOM টেমপ্লেট (${res.data.template.fileName}) ডাউনলোড সম্পন্ন।`,
              `Downloaded UTF-8 BOM template (${res.data.template.fileName}).`
            )
          );
        }
      } else {
        setErrorMsg(res.message || t('CSV টেমপ্লেট পাওয়া যায়নি।', 'Failed to fetch CSV template.'));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = async () => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiAdminExportCsv({
        targetType: csvTargetType,
        subjectId: (CANONICAL_LAW_SUBJECT_SECTIONS.some(s => s.id === csvSectionId)
          ? csvSectionId
          : 'all') as CanonicalSubjectId | 'all'
      });
      if (!res.ok || !res.data?.csvContent) {
        setErrorMsg(res.message || t('CSV এক্সপোর্ট ব্যর্থ হয়েছে।', 'CSV export failed.'));
        return;
      }
      triggerCsvDownload(res.data.fileName, res.data.csvContent);
      setSuccessMsg(
        t(
          `${res.data.totalRows}টি সারি সহ ${res.data.fileName} ডাউনলোড হয়েছে।`,
          `Exported ${res.data.totalRows} rows to ${res.data.fileName}.`
        )
      );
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

  const makeTrashKey = (item: Pick<TrashedContentSummaryItem, 'entityType' | 'entityId'>) =>
    `${item.entityType}::${item.entityId}`;

  const toggleTrashSelection = (item: TrashedContentSummaryItem) => {
    const k = makeTrashKey(item);
    setSelectedTrashKeys(prev => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  const getSelectedTrashPayload = () =>
    trashItems
      .filter(it => selectedTrashKeys.has(makeTrashKey(it)))
      .map(it => ({ entityType: it.entityType, entityId: it.entityId }));

  const handleRestoreSelectedTrash = async () => {
    const items = getSelectedTrashPayload();
    if (items.length === 0) return;
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await apiAdminRestoreContent(items, trashActionReason.trim() || undefined);
      if (!res.ok) {
        setErrorMsg(res.message || t('পুনরুদ্ধার ব্যর্থ হয়েছে।', 'Restore failed.'));
        return;
      }
      setSuccessMsg(
        t(
          `${res.data?.processedCount || items.length}টি আইটেম পুনরুদ্ধার হয়েছে।`,
          `Restored ${res.data?.processedCount || items.length} items.`
        )
      );
      await loadTrash();
    } finally {
      setBusy(false);
    }
  };

  const handlePermanentDeleteSelectedTrash = async () => {
    const items = getSelectedTrashPayload();
    if (items.length === 0) return;
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await apiAdminPermanentDeleteContent(items, trashActionReason.trim() || undefined);
      if (!res.ok) {
        setErrorMsg(res.message || t('স্থায়ী ডিলিট ব্যর্থ হয়েছে।', 'Permanent delete failed.'));
        return;
      }
      setSuccessMsg(
        t(
          `${res.data?.processedCount || items.length}টি আইটেম স্থায়ীভাবে মুছে ফেলা হয়েছে।`,
          `Permanently deleted ${res.data?.processedCount || items.length} items.`
        )
      );
      await loadTrash();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Sub-navigation & 7 Canonical Subjects Selector */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-black text-[#102A43] dark:text-white flex items-center gap-2">
              <Layers className="w-5 h-5 text-[#D4AF37]" />
              <span>{t('৭-বিষয় × ৪-ক্যাটাগরি Pure CSV ও কন্টেন্ট ব্যবস্থাপনা', '7-Subject × 4-Category Pure CSV & Content Manager')}</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t(
                'PDF/OCR সম্পূর্ণ অপসারিত। UTF-8 BOM CSV (01_Dhara, 02_Question_Answer, 03_Drafting, 04_Problem_Solution), অধ্যায় ও ট্র্যাশ পরিচালনা করুন।',
                'Pure CSV workflow only (zero PDF/OCR). Manage all 7 subjects × 4 nested categories, exports, and soft-delete Trash.'
              )}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'csv', icon: FileSpreadsheet, labelBn: 'Pure CSV ও টেমপ্লেট', labelEn: 'Pure CSV Import/Export' },
                { id: 'materials', icon: FileText, labelBn: 'ধারা ও পাঠ্য নোট', labelEn: 'Dhara & Notes' },
                { id: 'chapters', icon: BookOpen, labelBn: 'অধ্যায় ও টপিক', labelEn: 'Chapters & Topics' },
                { id: 'drafting', icon: PenTool, labelBn: 'ড্রাফটিং (০৩)', labelEn: 'Drafting (03)' },
                { id: 'problems', icon: Scale, labelBn: 'প্রবলেম সল্যুশন (০৪)', labelEn: 'Problems (04)' },
                { id: 'trash', icon: Trash2, labelBn: 'ট্র্যাশ ও অডিট', labelEn: 'Trash & Audit' }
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

        {(subView === 'chapters' || subView === 'materials' || subView === 'drafting' || subView === 'problems') && (
          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
              {t('৭টি মূল আইন বিষয়:', 'Canonical Subject:')}
            </label>
            <select
              value={selectedSubjectId}
              onChange={e => {
                const nextSub = e.target.value as CanonicalSubjectId;
                setSelectedSubjectId(nextSub);
                setDraftSubjectId(nextSub);
                setProbSubjectId(nextSub);
                setMatChapterId('');
                setMatTopicId('');
                setTopicChapterId('');
              }}
              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-slate-100"
            >
              {CANONICAL_LAW_SUBJECT_SECTIONS.map(sec => (
                <option key={sec.id} value={sec.id}>
                  {sec.displayOrder}. {language === 'bn' ? sec.nameBn : sec.nameEn}
                </option>
              ))}
            </select>

            {subView === 'materials' && (
              <select
                value={selectedCategory}
                onChange={e => setSelectedCategory(e.target.value as ContentCategoryKey)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-slate-100"
              >
                {CONTENT_CATEGORIES.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.order}. {language === 'bn' ? c.labelBn : c.labelEn} ({c.templateFileName})
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => {
                if (subView === 'drafting') void loadDrafting();
                else if (subView === 'problems') void loadProblems();
                else void loadChaptersAndMaterials();
              }}
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{t('রিফ্রেশ', 'Refresh')}</span>
            </button>
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-semibold">
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* SUBVIEW 1: Pure CSV Import / Export */}
      {subView === 'csv' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-5 text-xs">
          {/* Quick-Download 4 Official UTF-8 BOM Category CSV Templates */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2.5">
            <p className="font-black text-[#102A43] dark:text-[#D4AF37] uppercase tracking-wider text-[11px]">
              {t('অফিসিয়াল UTF-8 BOM নমুনা CSV ডাউনলোড করুন (বাংলা সাপোর্ট)', 'Download Official UTF-8 BOM Sample Templates (Bengali Excel-Safe)')}
            </p>
            <div className="flex flex-wrap gap-2">
              {CONTENT_CATEGORIES.map(cat => (
                <button
                  key={cat.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void handleFetchCsvTemplate(cat.id as CsvImportTargetType, true)}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:border-[#D4AF37] font-bold text-[#102A43] dark:text-slate-100 flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#D4AF37]" />
                  <span>{cat.templateFileName}</span>
                </button>
              ))}
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleFetchCsvTemplate('viva_questions', true)}
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:border-[#0D9488] font-bold text-[#102A43] dark:text-slate-100 flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#0D9488]" />
                <span>sample_viva_questions.csv</span>
              </button>
            </div>
          </div>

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
              <span>{t('এডিটরে টেমপ্লেট লোড', 'Load Template Into Editor')}</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleExportCsv()}
              className="min-h-[38px] px-3.5 py-2 rounded-xl bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('বর্তমান ডাটা CSV এক্সপোর্ট', 'Export Current CSV')}</span>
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
              <p className="font-bold">
                {csvTemplate.fileName} — {language === 'bn' ? csvTemplate.descriptionBn : csvTemplate.descriptionEn}
              </p>
              <p className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                {csvTemplate.headers.join(', ')}
              </p>
            </div>
          )}

          <textarea
            rows={8}
            value={csvText}
            onChange={e => setCsvText(e.target.value)}
            placeholder={t('এখানে Pure CSV ডাটা পেস্ট করুন অথবা .csv ফাইল নির্বাচন করুন...', 'Paste Pure CSV content or upload a UTF-8 .csv file...')}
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
            {csvPreview && (csvPreview.invalidRows > 0 || csvPreview.duplicateRows > 0) && (
              <button
                type="button"
                onClick={() => triggerCsvDownload(`error_report_${csvFileName}`, buildCsvErrorReport(csvPreview))}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t('ত্রুটি ও ডুপ্লিকেট রিপোর্ট CSV', 'Download Error Report CSV')}</span>
              </button>
            )}
          </div>

          {csvPreview && (
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
              <p className="font-bold tabular-nums">
                {t('মোট সারি:', 'Total:')} {csvPreview.totalRows} · {t('বৈধ:', 'Valid:')} {csvPreview.validRows} ·{' '}
                {t('ডুপ্লিকেট:', 'Duplicates:')} {csvPreview.duplicateRows} · {t('ত্রুটি:', 'Errors:')} {csvPreview.invalidRows}
              </p>
              {csvPreview.rows
                .filter(row => row.status !== 'valid')
                .slice(0, 8)
                .map((row, i) => (
                  <p
                    key={i}
                    className={
                      row.status === 'invalid'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-amber-700 dark:text-amber-300'
                    }
                  >
                    Row {row.rowNumber} ({row.status}): {row.summaryLabel} — {row.errorMessage || t('ডুপ্লিকেট বা ত্রুটি', 'Duplicate or invalid row')}
                  </p>
                ))}
            </div>
          )}

          {csvLogs.length > 0 && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
              <p className="font-bold">{t('সাম্প্রতিক ইমপোর্ট লগ:', 'Recent CSV Import Logs:')}</p>
              {csvLogs.slice(0, 6).map(log => (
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

      {/* SUBVIEW 2: Study Materials / Dhara (Pure Text Editor — Zero PDF/OCR) */}
      {subView === 'materials' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={handleSaveMaterial} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 text-xs">
            <h3 className="text-sm font-black text-[#102A43] dark:text-white">
              {editingMaterialId ? t('নোট সম্পাদনা', 'Edit Note / Dhara') : t('নতুন ধারা / পাঠ্য নোট লিখুন', 'Create Dhara / Study Note')}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                value={matChapterId}
                onChange={e => {
                  setMatChapterId(e.target.value);
                  setMatTopicId('');
                }}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="">{t('অধ্যায় (ঐচ্ছিক)', 'Chapter (Optional)')}</option>
                {chapters.map(ch => (
                  <option key={ch.id} value={ch.id}>{ch.titleBn}</option>
                ))}
              </select>
              <select
                value={matTopicId}
                onChange={e => setMatTopicId(e.target.value)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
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
              className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              required
            />
            <input
              type="text"
              value={matTitleEn}
              onChange={e => setMatTitleEn(e.target.value)}
              placeholder={t('শিরোনাম (ইংরেজি)', 'Title (En)')}
              className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <input
              type="text"
              value={matSummaryBn}
              onChange={e => setMatSummaryBn(e.target.value)}
              placeholder={t('সংক্ষিপ্ত সারসংক্ষেপ', 'Short Summary')}
              className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
            <textarea
              rows={7}
              value={matPlainText}
              onChange={e => setMatPlainText(e.target.value)}
              placeholder={t('মূল পাঠ্য / ধারা ও বিশ্লেষণ লিখুন *', 'Main statutory text & legal notes *')}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              required
            />
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 cursor-pointer">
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

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h3 className="text-sm font-black text-[#102A43] dark:text-white">
              {t('সংরক্ষিত ধারা ও পাঠ্য নোট', 'Saved Materials')} ({materials.length})
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-[540px] overflow-y-auto">
              {materials.map(mat => (
                <div key={mat.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-bold text-slate-900 dark:text-white truncate">
                      {language === 'bn' ? mat.titleBn : mat.titleEn}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {mat.subjectId || mat.sectionId} · {mat.contentCategory || 'dhara'} ·{' '}
                      {mat.published ? t('প্রকাশিত', 'Published') : t('খসড়া', 'Draft')}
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
                      {mat.published ? t('অপ্রকাশিত', 'Unpublish') : t('প্রকাশ করুন', 'Publish')}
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
                      onClick={() => void handleSoftDeleteMaterial(mat.id)}
                      className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 cursor-pointer"
                      title={t('ট্র্যাশে পাঠান', 'Move to Trash')}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
              {!loading && materials.length === 0 && (
                <p className="py-4 text-slate-500 dark:text-slate-400">
                  {t('এই বিষয় ও ক্যাটাগরিতে কোনো নোট নেই।', 'No notes in this subject & category.')}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUBVIEW 3: Chapters & Topics */}
      {subView === 'chapters' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="text-sm font-black text-[#102A43] dark:text-white">
              {editingChapterId ? t('অধ্যায় সম্পাদনা', 'Edit Chapter') : t('নতুন অধ্যায় যুক্ত করুন', 'Add Chapter')}
            </h3>
            <form onSubmit={handleSaveChapter} className="space-y-3 text-xs">
              <input
                type="text"
                value={chapterTitleBn}
                onChange={e => setChapterTitleBn(e.target.value)}
                placeholder={t('অধ্যায়ের বাংলা শিরোনাম *', 'Chapter Title (Bn) *')}
                className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                required
              />
              <input
                type="text"
                value={chapterTitleEn}
                onChange={e => setChapterTitleEn(e.target.value)}
                placeholder={t('ইংরেজি শিরোনাম', 'Chapter Title (En)')}
                className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="number"
                  min={1}
                  value={chapterOrder}
                  onChange={e => setChapterOrder(Number(e.target.value) || 1)}
                  className="w-20 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 tabular-nums"
                />
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={chapterPublished} onChange={e => setChapterPublished(e.target.checked)} />
                  <span>{t('প্রকাশিত', 'Published')}</span>
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="ml-auto min-h-[38px] px-4 py-2 rounded-xl bg-[#102A43] text-[#D4AF37] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{editingChapterId ? t('আপডেট', 'Update') : t('সংরক্ষণ', 'Save Chapter')}</span>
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
                      className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 cursor-pointer"
                    >
                      <Edit className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeleteChapter(ch.id)}
                      className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="text-sm font-black text-[#102A43] dark:text-white">
              {editingTopicId ? t('টপিক সম্পাদনা', 'Edit Topic') : t('নতুন টপিক যুক্ত করুন', 'Add Topic')}
            </h3>
            <form onSubmit={handleSaveTopic} className="space-y-3 text-xs">
              <select
                value={topicChapterId}
                onChange={e => setTopicChapterId(e.target.value)}
                className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                required
              >
                <option value="">{t('-- অধ্যায় নির্বাচন করুন --', '-- Select Chapter --')}</option>
                {chapters.map(ch => (
                  <option key={ch.id} value={ch.id}>{language === 'bn' ? ch.titleBn : ch.titleEn}</option>
                ))}
              </select>
              <input
                type="text"
                value={topicTitleBn}
                onChange={e => setTopicTitleBn(e.target.value)}
                placeholder={t('টপিকের বাংলা শিরোনাম *', 'Topic Title (Bn) *')}
                className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                required
              />
              <input
                type="text"
                value={topicTitleEn}
                onChange={e => setTopicTitleEn(e.target.value)}
                placeholder={t('ইংরেজি শিরোনাম', 'Topic Title (En)')}
                className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="number"
                  min={1}
                  value={topicOrder}
                  onChange={e => setTopicOrder(Number(e.target.value) || 1)}
                  className="w-20 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 tabular-nums"
                />
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={topicPublished} onChange={e => setTopicPublished(e.target.checked)} />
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
                      className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 cursor-pointer"
                    >
                      <Edit className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeleteTopic(tp.id)}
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

      {/* SUBVIEW 4: Drafting Templates */}
      {subView === 'drafting' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={handleSaveDrafting} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 text-xs">
            <h3 className="text-sm font-black text-[#102A43] dark:text-white">
              {editingDraftId ? t('ড্রাফটিং সম্পাদনা', 'Edit Drafting Template') : t('নতুন ড্রাফটিং টেমপ্লেট', 'Create Drafting Template')}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                value={draftSubjectId}
                onChange={e => setDraftSubjectId(e.target.value as CanonicalSubjectId)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {CANONICAL_LAW_SUBJECT_SECTIONS.map(sec => (
                  <option key={sec.id} value={sec.id}>{language === 'bn' ? sec.nameBn : sec.nameEn}</option>
                ))}
              </select>
              <select
                value={draftCategory}
                onChange={e => setDraftCategory(e.target.value as DraftingCategory)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {DRAFTING_CATEGORIES.map(c => (
                  <option key={c.id} value={c.id}>{language === 'bn' ? c.labelBn : c.labelEn}</option>
                ))}
              </select>
            </div>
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

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h3 className="text-sm font-black text-[#102A43] dark:text-white">
              {t('সংরক্ষিত ড্রাফটিং নমুনা', 'Saved Drafting Templates')} ({draftingItems.length})
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {draftingItems.map(item => (
                <div key={item.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 dark:text-white truncate">{item.titleBn}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {item.subjectId || 'sub_cpc'} · {item.category} · {item.published ? t('প্রকাশিত', 'Published') : t('খসড়া', 'Draft')}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingDraftId(item.id);
                        setDraftSubjectId((item.subjectId as CanonicalSubjectId) || 'sub_cpc');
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
                      onClick={() =>
                        void apiAdminDeleteDrafting(item.id, false).then(() => {
                          setSuccessMsg(t('ট্র্যাশে স্থানান্তরিত হয়েছে।', 'Moved to Trash.'));
                          return loadDrafting();
                        })
                      }
                      className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 cursor-pointer"
                      title={t('ট্র্যাশে পাঠান', 'Move to Trash')}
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

      {/* SUBVIEW 5: Problem Solutions */}
      {subView === 'problems' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={handleSaveProblem} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 text-xs">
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

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h3 className="text-sm font-black text-[#102A43] dark:text-white">
              {t('সংরক্ষিত প্রবলেম সলিউশন', 'Saved Problem Solutions')} ({problemItems.length})
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {problemItems.map(item => (
                <div key={item.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 dark:text-white truncate">{item.titleBn}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {item.subjectId || item.relatedSubjectId || 'sub_cpc'} · {item.published ? t('প্রকাশিত', 'Published') : t('খসড়া', 'Draft')}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingProblemId(item.id);
                        setProbSubjectId((item.subjectId || item.relatedSubjectId || 'sub_cpc') as CanonicalSubjectId);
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
                      onClick={() =>
                        void apiAdminDeleteProblemSolution(item.id, false).then(() => {
                          setSuccessMsg(t('ট্র্যাশে স্থানান্তরিত হয়েছে।', 'Moved to Trash.'));
                          return loadProblems();
                        })
                      }
                      className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 cursor-pointer"
                      title={t('ট্র্যাশে পাঠান', 'Move to Trash')}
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

      {/* SUBVIEW 6: Soft-Delete Trash / Restore / Bulk Permanent Delete + Audit */}
      {subView === 'trash' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={trashFilterType}
                  onChange={e => setTrashFilterType(e.target.value as TrashEntityType | 'all')}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold"
                >
                  <option value="all">{t('সকল ধরন (All Types)', 'All Content Types')}</option>
                  <option value="study_material">{t('ধারা ও পাঠ্য নোট', 'Dhara / Materials')}</option>
                  <option value="written_question">{t('লিখিত প্রশ্ন', 'Written Questions')}</option>
                  <option value="viva_question">{t('ভাইভা প্রশ্ন (Read-Only)', 'Viva Questions')}</option>
                  <option value="drafting_item">{t('ড্রাফটিং টেমপ্লেট', 'Drafting Items')}</option>
                  <option value="problem_solution">{t('প্রবলেম সলিউশন', 'Problem Solutions')}</option>
                </select>

                <input
                  type="text"
                  value={trashActionReason}
                  onChange={e => setTrashActionReason(e.target.value)}
                  placeholder={t('পুনরুদ্ধার বা স্থায়ী ডিলিটের কারণ (ঐচ্ছিক)', 'Audit reason (optional)')}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 min-w-[220px]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy || selectedTrashKeys.size === 0}
                  onClick={() => void handleRestoreSelectedTrash()}
                  className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-emerald-600 text-white font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>
                    {t('পুনরুদ্ধার করুন', 'Restore Selected')} ({selectedTrashKeys.size})
                  </span>
                </button>

                {!confirmBulkPermanentDelete ? (
                  <button
                    type="button"
                    disabled={busy || selectedTrashKeys.size === 0}
                    onClick={() => setConfirmBulkPermanentDelete(true)}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-rose-600 text-white font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{t('স্থায়ীভাবে মুছুন', 'Permanent Delete')}</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handlePermanentDeleteSelectedTrash()}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-700 text-white font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>{t('নিশ্চিত স্থায়ী ডিলিট', 'Confirm Purge')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmBulkPermanentDelete(false)}
                      className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-slate-200 dark:bg-slate-800 font-bold cursor-pointer"
                    >
                      {t('বাতিল', 'Cancel')}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {trashItems.length === 0 ? (
              <p className="py-6 text-center text-slate-500 dark:text-slate-400">
                {t('ট্র্যাশ বিনে কোনো আইটেম নেই। (MCQ এবং বিগত বছরের প্রশ্ন এই ট্র্যাশ দ্বারা প্রভাবিত হয় না)', 'Trash bin is empty. MCQ Question Bank & PYQ records are completely isolated from content trash.')}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {trashItems.map(item => {
                  const key = makeTrashKey(item);
                  const checked = selectedTrashKeys.has(key);
                  return (
                    <label
                      key={key}
                      className="py-3 flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleTrashSelection(item)}
                        />
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 dark:text-white truncate">{item.titleBn}</p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {item.entityType} · {item.subjectId} · {item.contentCategory} · {new Date(item.deletedAt).toLocaleString()}
                          </p>
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {trashAuditLogs.length > 0 && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-2.5 text-xs">
              <h3 className="text-sm font-black text-[#102A43] dark:text-white">
                {t('ট্র্যাশ ও স্থায়ী ডিলিট অডিট লগ', 'Content Trash & Purge Audit Logs')}
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {trashAuditLogs.slice(0, 20).map(log => (
                  <div key={log.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {log.action} · {log.entityType} · {log.titlePreview}
                    </span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {log.actorEmail || log.actorUid} · {new Date(log.timestamp).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
