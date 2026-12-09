import {
  ALL_TOP_LEVEL_SECTIONS,
  isCanonicalLawSubjectId,
  isContentSectionId
} from '../src/data/contentSections.ts';
import type {
  ContentChapter,
  ContentSectionId,
  ContentTopic,
  CsvImportLog,
  CsvImportTargetType,
  DraftingItem,
  MaterialBookmark,
  MaterialReadingProgress,
  PdfProcessingJob,
  PreviousYearQuestion,
  ProblemSolutionItem,
  StudyMaterial
} from '../src/types/index.ts';
import { normalizeText } from '../src/utils/csvParser.ts';
import {
  getCsvSampleTemplate,
  previewMasterCsvImport
} from '../src/utils/masterCsvParser.ts';
import {
  buildBlocksFromPlainTextLines,
  renderStudyMaterialBlocksToHtml
} from '../src/utils/studyMaterialFormatter.ts';
import {
  assertOwnerAdmin,
  authenticateFirebaseRequest,
  type JwksFetcher
} from './firebaseAuth.ts';
import type { FirestoreRestClient } from './firestoreRest.ts';
import { invalidateLocalD1QuestionCache } from './questionCache.ts';
import {
  WorkerHttpError,
  type AuditLog,
  type D1Database,
  type DecodedAuthUser,
  type ServerQuestion,
  type WorkerEnv
} from './types.ts';

export interface ContentWorkerContext {
  request: Request;
  url: URL;
  pathname: string;
  method: string;
  env: WorkerEnv;
  projectId: string;
  nowMs: number;
  firestoreClient: FirestoreRestClient;
  jwksFetcher?: JwksFetcher;
  tokenVerifier?: (idToken: string) => Promise<DecodedAuthUser>;
}

export interface ContentWorkerResult {
  status: number;
  payload: unknown;
  headers?: Record<string, string>;
}

function stableHashId(prefix: string, raw: string, nowMs: number): string {
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${prefix}_${(hash >>> 0).toString(36)}_${nowMs.toString(36)}`;
}

async function parseBody(request: Request, maxBytes = 10_485_760): Promise<Record<string, unknown>> {
  const len = Number(request.headers.get('content-length') || '0');
  if (Number.isFinite(len) && len > maxBytes) {
    throw new WorkerHttpError(413, 'PAYLOAD_TOO_LARGE', 'Request payload too large.');
  }
  const raw = await request.text();
  if (!raw || !raw.trim()) return {};
  if (raw.length > maxBytes) {
    throw new WorkerHttpError(413, 'PAYLOAD_TOO_LARGE', 'Request payload too large.');
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new WorkerHttpError(400, 'INVALID_REQUEST', 'Body must be a JSON object.');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof WorkerHttpError) throw err;
    throw new WorkerHttpError(400, 'INVALID_JSON', 'Invalid JSON body.');
  }
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const ensuredContentTables = new WeakSet<D1Database>();

export async function ensureMasterContentTablesD1(db: D1Database): Promise<void> {
  if (ensuredContentTables.has(db)) return;
  const ddl = [
    `CREATE TABLE IF NOT EXISTS edge_content_chapters (
      id TEXT PRIMARY KEY,
      section_id TEXT NOT NULL,
      title_bn TEXT NOT NULL,
      title_en TEXT NOT NULL,
      description_bn TEXT,
      description_en TEXT,
      display_order INTEGER NOT NULL DEFAULT 1,
      published INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS edge_content_topics (
      id TEXT PRIMARY KEY,
      section_id TEXT NOT NULL,
      chapter_id TEXT NOT NULL,
      title_bn TEXT NOT NULL,
      title_en TEXT NOT NULL,
      description_bn TEXT,
      description_en TEXT,
      display_order INTEGER NOT NULL DEFAULT 1,
      published INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS edge_study_materials (
      id TEXT PRIMARY KEY,
      section_id TEXT NOT NULL,
      chapter_id TEXT,
      topic_id TEXT,
      title_bn TEXT NOT NULL,
      title_en TEXT NOT NULL,
      summary_bn TEXT,
      summary_en TEXT,
      content_html TEXT NOT NULL,
      plain_text TEXT NOT NULL,
      blocks_json TEXT NOT NULL,
      source_file_name TEXT,
      page_count INTEGER NOT NULL DEFAULT 1,
      extraction_method TEXT NOT NULL DEFAULT 'manual',
      ocr_language TEXT,
      average_confidence REAL,
      low_confidence_pages_json TEXT NOT NULL DEFAULT '[]',
      needs_manual_review INTEGER NOT NULL DEFAULT 0,
      approved_by_admin INTEGER NOT NULL DEFAULT 0,
      approved_at TEXT,
      published INTEGER NOT NULL DEFAULT 0,
      pdf_job_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS edge_pdf_jobs (
      id TEXT PRIMARY KEY,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      byte_size INTEGER NOT NULL,
      status TEXT NOT NULL,
      page_count INTEGER NOT NULL DEFAULT 0,
      digital_pages INTEGER NOT NULL DEFAULT 0,
      ocr_pages INTEGER NOT NULL DEFAULT 0,
      average_confidence REAL NOT NULL DEFAULT 100,
      low_confidence_pages_json TEXT NOT NULL DEFAULT '[]',
      error_message TEXT,
      material_id TEXT,
      section_id TEXT,
      chapter_id TEXT,
      topic_id TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS edge_material_bookmarks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      material_id TEXT NOT NULL,
      block_id TEXT,
      note TEXT,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS edge_material_progress (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      material_id TEXT NOT NULL,
      last_block_id TEXT,
      progress_percentage INTEGER NOT NULL DEFAULT 0,
      completed INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS edge_drafting_items (
      id TEXT PRIMARY KEY,
      section_id TEXT NOT NULL DEFAULT 'sec_drafting',
      chapter_id TEXT,
      topic_id TEXT,
      category TEXT NOT NULL,
      title_bn TEXT NOT NULL,
      title_en TEXT NOT NULL,
      scenario_bn TEXT,
      scenario_en TEXT,
      template_text_bn TEXT NOT NULL,
      template_text_en TEXT NOT NULL,
      explanation_bn TEXT NOT NULL,
      explanation_en TEXT NOT NULL,
      statutory_basis TEXT,
      published INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS edge_problem_solutions (
      id TEXT PRIMARY KEY,
      section_id TEXT NOT NULL DEFAULT 'sec_problem_solution',
      chapter_id TEXT,
      topic_id TEXT,
      related_subject_id TEXT,
      title_bn TEXT NOT NULL,
      title_en TEXT NOT NULL,
      scenario_bn TEXT NOT NULL,
      scenario_en TEXT NOT NULL,
      applicable_provisions TEXT NOT NULL,
      reasoning_steps_bn_json TEXT NOT NULL,
      reasoning_steps_en_json TEXT NOT NULL,
      model_answer_bn TEXT NOT NULL,
      model_answer_en TEXT NOT NULL,
      explanation_bn TEXT NOT NULL,
      explanation_en TEXT NOT NULL,
      published INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS edge_csv_import_logs (
      id TEXT PRIMARY KEY,
      target_type TEXT NOT NULL,
      section_id TEXT NOT NULL,
      file_name TEXT NOT NULL,
      total_rows INTEGER NOT NULL,
      valid_rows INTEGER NOT NULL,
      imported_count INTEGER NOT NULL,
      duplicate_count INTEGER NOT NULL,
      failed_count INTEGER NOT NULL,
      status TEXT NOT NULL,
      error_summary TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`
  ];
  for (const sql of ddl) {
    await db.prepare(sql).run().catch(() => undefined);
  }
  ensuredContentTables.add(db);
}

export function sanitizeStudyMaterialForStudentWorker(m: StudyMaterial): Omit<StudyMaterial, 'pdfJobId'> {
  const { pdfJobId: _omit, ...rest } = m;
  return {
    ...rest,
    blocks: Array.isArray(rest.blocks) ? rest.blocks : [],
    lowConfidencePages: Array.isArray(rest.lowConfidencePages) ? rest.lowConfidencePages : []
  };
}

async function listChaptersD1(db: D1Database): Promise<ContentChapter[]> {
  await ensureMasterContentTablesD1(db);
  const res = await db
    .prepare(`SELECT * FROM edge_content_chapters ORDER BY display_order ASC, id ASC`)
    .all<Record<string, unknown>>();
  return res.results.map(r => ({
    id: String(r.id),
    sectionId: String(r.section_id) as ContentSectionId,
    titleBn: String(r.title_bn),
    titleEn: String(r.title_en),
    ...(r.description_bn ? { descriptionBn: String(r.description_bn) } : {}),
    ...(r.description_en ? { descriptionEn: String(r.description_en) } : {}),
    displayOrder: Number(r.display_order || 1),
    published: Number(r.published) === 1,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at)
  }));
}

async function upsertChapterD1(db: D1Database, c: ContentChapter): Promise<void> {
  await ensureMasterContentTablesD1(db);
  await db
    .prepare(
      `INSERT INTO edge_content_chapters (
         id, section_id, title_bn, title_en, description_bn, description_en, display_order, published, created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
       ON CONFLICT(id) DO UPDATE SET
         section_id = excluded.section_id,
         title_bn = excluded.title_bn,
         title_en = excluded.title_en,
         description_bn = excluded.description_bn,
         description_en = excluded.description_en,
         display_order = excluded.display_order,
         published = excluded.published,
         updated_at = excluded.updated_at`
    )
    .bind(
      c.id,
      c.sectionId,
      c.titleBn,
      c.titleEn,
      c.descriptionBn || null,
      c.descriptionEn || null,
      c.displayOrder,
      c.published ? 1 : 0,
      c.createdAt,
      c.updatedAt
    )
    .run();
}

async function listTopicsD1(db: D1Database): Promise<ContentTopic[]> {
  await ensureMasterContentTablesD1(db);
  const res = await db
    .prepare(`SELECT * FROM edge_content_topics ORDER BY display_order ASC, id ASC`)
    .all<Record<string, unknown>>();
  return res.results.map(r => ({
    id: String(r.id),
    sectionId: String(r.section_id) as ContentSectionId,
    chapterId: String(r.chapter_id),
    titleBn: String(r.title_bn),
    titleEn: String(r.title_en),
    ...(r.description_bn ? { descriptionBn: String(r.description_bn) } : {}),
    ...(r.description_en ? { descriptionEn: String(r.description_en) } : {}),
    displayOrder: Number(r.display_order || 1),
    published: Number(r.published) === 1,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at)
  }));
}

async function upsertTopicD1(db: D1Database, t: ContentTopic): Promise<void> {
  await ensureMasterContentTablesD1(db);
  await db
    .prepare(
      `INSERT INTO edge_content_topics (
         id, section_id, chapter_id, title_bn, title_en, description_bn, description_en, display_order, published, created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
       ON CONFLICT(id) DO UPDATE SET
         section_id = excluded.section_id,
         chapter_id = excluded.chapter_id,
         title_bn = excluded.title_bn,
         title_en = excluded.title_en,
         description_bn = excluded.description_bn,
         description_en = excluded.description_en,
         display_order = excluded.display_order,
         published = excluded.published,
         updated_at = excluded.updated_at`
    )
    .bind(
      t.id,
      t.sectionId,
      t.chapterId,
      t.titleBn,
      t.titleEn,
      t.descriptionBn || null,
      t.descriptionEn || null,
      t.displayOrder,
      t.published ? 1 : 0,
      t.createdAt,
      t.updatedAt
    )
    .run();
}

function rowToStudyMaterial(r: Record<string, unknown>): StudyMaterial {
  return {
    id: String(r.id),
    sectionId: String(r.section_id) as ContentSectionId,
    ...(r.chapter_id ? { chapterId: String(r.chapter_id) } : {}),
    ...(r.topic_id ? { topicId: String(r.topic_id) } : {}),
    titleBn: String(r.title_bn),
    titleEn: String(r.title_en),
    ...(r.summary_bn ? { summaryBn: String(r.summary_bn) } : {}),
    ...(r.summary_en ? { summaryEn: String(r.summary_en) } : {}),
    contentHtml: String(r.content_html),
    plainText: String(r.plain_text),
    blocks: safeParseJson(String(r.blocks_json || '[]'), []),
    ...(r.source_file_name ? { sourceFileName: String(r.source_file_name) } : {}),
    pageCount: Number(r.page_count || 1),
    extractionMethod: String(r.extraction_method || 'manual') as StudyMaterial['extractionMethod'],
    ...(r.ocr_language ? { ocrLanguage: String(r.ocr_language) } : {}),
    ...(r.average_confidence !== null && r.average_confidence !== undefined
      ? { averageConfidence: Number(r.average_confidence) }
      : {}),
    lowConfidencePages: safeParseJson(String(r.low_confidence_pages_json || '[]'), []),
    needsManualReview: Number(r.needs_manual_review) === 1,
    approvedByAdmin: Number(r.approved_by_admin) === 1,
    ...(r.approved_at ? { approvedAt: String(r.approved_at) } : {}),
    published: Number(r.published) === 1,
    ...(r.pdf_job_id ? { pdfJobId: String(r.pdf_job_id) } : {}),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at)
  };
}

async function listMaterialsD1(db: D1Database): Promise<StudyMaterial[]> {
  await ensureMasterContentTablesD1(db);
  const res = await db
    .prepare(`SELECT * FROM edge_study_materials ORDER BY updated_at DESC`)
    .all<Record<string, unknown>>();
  return res.results.map(rowToStudyMaterial);
}

async function upsertMaterialD1(db: D1Database, m: StudyMaterial): Promise<void> {
  await ensureMasterContentTablesD1(db);
  await db
    .prepare(
      `INSERT INTO edge_study_materials (
         id, section_id, chapter_id, topic_id, title_bn, title_en, summary_bn, summary_en,
         content_html, plain_text, blocks_json, source_file_name, page_count, extraction_method,
         ocr_language, average_confidence, low_confidence_pages_json, needs_manual_review,
         approved_by_admin, approved_at, published, pdf_job_id, created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24)
       ON CONFLICT(id) DO UPDATE SET
         section_id = excluded.section_id,
         chapter_id = excluded.chapter_id,
         topic_id = excluded.topic_id,
         title_bn = excluded.title_bn,
         title_en = excluded.title_en,
         summary_bn = excluded.summary_bn,
         summary_en = excluded.summary_en,
         content_html = excluded.content_html,
         plain_text = excluded.plain_text,
         blocks_json = excluded.blocks_json,
         page_count = excluded.page_count,
         extraction_method = excluded.extraction_method,
         average_confidence = excluded.average_confidence,
         low_confidence_pages_json = excluded.low_confidence_pages_json,
         needs_manual_review = excluded.needs_manual_review,
         approved_by_admin = excluded.approved_by_admin,
         approved_at = excluded.approved_at,
         published = excluded.published,
         updated_at = excluded.updated_at`
    )
    .bind(
      m.id,
      m.sectionId,
      m.chapterId || null,
      m.topicId || null,
      m.titleBn,
      m.titleEn,
      m.summaryBn || null,
      m.summaryEn || null,
      m.contentHtml,
      m.plainText,
      JSON.stringify(m.blocks || []),
      m.sourceFileName || null,
      m.pageCount || 1,
      m.extractionMethod,
      m.ocrLanguage || null,
      m.averageConfidence ?? 100,
      JSON.stringify(m.lowConfidencePages || []),
      m.needsManualReview ? 1 : 0,
      m.approvedByAdmin ? 1 : 0,
      m.approvedAt || null,
      m.published ? 1 : 0,
      m.pdfJobId || null,
      m.createdAt,
      m.updatedAt
    )
    .run();
}

async function listPdfJobsD1(db: D1Database): Promise<PdfProcessingJob[]> {
  await ensureMasterContentTablesD1(db);
  const res = await db
    .prepare(`SELECT * FROM edge_pdf_jobs ORDER BY updated_at DESC`)
    .all<Record<string, unknown>>();
  return res.results.map(r => ({
    id: String(r.id),
    fileName: String(r.file_name),
    mimeType: String(r.mime_type),
    byteSize: Number(r.byte_size || 0),
    status: String(r.status) as PdfProcessingJob['status'],
    pageCount: Number(r.page_count || 0),
    digitalPages: Number(r.digital_pages || 0),
    ocrPages: Number(r.ocr_pages || 0),
    averageConfidence: Number(r.average_confidence || 100),
    lowConfidencePages: safeParseJson(String(r.low_confidence_pages_json || '[]'), []),
    ...(r.error_message ? { errorMessage: String(r.error_message) } : {}),
    ...(r.material_id ? { materialId: String(r.material_id) } : {}),
    ...(r.section_id ? { sectionId: String(r.section_id) as ContentSectionId } : {}),
    ...(r.chapter_id ? { chapterId: String(r.chapter_id) } : {}),
    ...(r.topic_id ? { topicId: String(r.topic_id) } : {}),
    createdBy: String(r.created_by),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at)
  }));
}

async function upsertPdfJobD1(db: D1Database, j: PdfProcessingJob): Promise<void> {
  await ensureMasterContentTablesD1(db);
  await db
    .prepare(
      `INSERT INTO edge_pdf_jobs (
         id, file_name, mime_type, byte_size, status, page_count, digital_pages, ocr_pages,
         average_confidence, low_confidence_pages_json, error_message, material_id, section_id,
         chapter_id, topic_id, created_by, created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
       ON CONFLICT(id) DO UPDATE SET
         status = excluded.status,
         page_count = excluded.page_count,
         digital_pages = excluded.digital_pages,
         ocr_pages = excluded.ocr_pages,
         average_confidence = excluded.average_confidence,
         low_confidence_pages_json = excluded.low_confidence_pages_json,
         error_message = excluded.error_message,
         material_id = excluded.material_id,
         updated_at = excluded.updated_at`
    )
    .bind(
      j.id,
      j.fileName,
      j.mimeType,
      j.byteSize,
      j.status,
      j.pageCount,
      j.digitalPages,
      j.ocrPages,
      j.averageConfidence,
      JSON.stringify(j.lowConfidencePages || []),
      j.errorMessage || null,
      j.materialId || null,
      j.sectionId || null,
      j.chapterId || null,
      j.topicId || null,
      j.createdBy,
      j.createdAt,
      j.updatedAt
    )
    .run();
}

async function listDraftingD1(db: D1Database): Promise<DraftingItem[]> {
  await ensureMasterContentTablesD1(db);
  const res = await db
    .prepare(`SELECT * FROM edge_drafting_items ORDER BY updated_at DESC`)
    .all<Record<string, unknown>>();
  return res.results.map(r => ({
    id: String(r.id),
    sectionId: 'sec_drafting',
    ...(r.chapter_id ? { chapterId: String(r.chapter_id) } : {}),
    ...(r.topic_id ? { topicId: String(r.topic_id) } : {}),
    category: String(r.category) as DraftingItem['category'],
    titleBn: String(r.title_bn),
    titleEn: String(r.title_en),
    ...(r.scenario_bn ? { scenarioBn: String(r.scenario_bn) } : {}),
    ...(r.scenario_en ? { scenarioEn: String(r.scenario_en) } : {}),
    templateTextBn: String(r.template_text_bn),
    templateTextEn: String(r.template_text_en),
    explanationBn: String(r.explanation_bn || ''),
    explanationEn: String(r.explanation_en || ''),
    ...(r.statutory_basis ? { statutoryBasis: String(r.statutory_basis) } : {}),
    published: Number(r.published) === 1,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at)
  }));
}

async function upsertDraftingD1(db: D1Database, d: DraftingItem): Promise<void> {
  await ensureMasterContentTablesD1(db);
  await db
    .prepare(
      `INSERT INTO edge_drafting_items (
         id, section_id, chapter_id, topic_id, category, title_bn, title_en, scenario_bn, scenario_en,
         template_text_bn, template_text_en, explanation_bn, explanation_en, statutory_basis, published, created_at, updated_at
       ) VALUES (?1, 'sec_drafting', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
       ON CONFLICT(id) DO UPDATE SET
         category = excluded.category,
         title_bn = excluded.title_bn,
         title_en = excluded.title_en,
         scenario_bn = excluded.scenario_bn,
         scenario_en = excluded.scenario_en,
         template_text_bn = excluded.template_text_bn,
         template_text_en = excluded.template_text_en,
         explanation_bn = excluded.explanation_bn,
         explanation_en = excluded.explanation_en,
         statutory_basis = excluded.statutory_basis,
         published = excluded.published,
         updated_at = excluded.updated_at`
    )
    .bind(
      d.id,
      d.chapterId || null,
      d.topicId || null,
      d.category,
      d.titleBn,
      d.titleEn,
      d.scenarioBn || null,
      d.scenarioEn || null,
      d.templateTextBn,
      d.templateTextEn,
      d.explanationBn,
      d.explanationEn,
      d.statutoryBasis || null,
      d.published ? 1 : 0,
      d.createdAt,
      d.updatedAt
    )
    .run();
}

async function listProblemSolutionsD1(db: D1Database): Promise<ProblemSolutionItem[]> {
  await ensureMasterContentTablesD1(db);
  const res = await db
    .prepare(`SELECT * FROM edge_problem_solutions ORDER BY updated_at DESC`)
    .all<Record<string, unknown>>();
  return res.results.map(r => ({
    id: String(r.id),
    sectionId: 'sec_problem_solution',
    ...(r.chapter_id ? { chapterId: String(r.chapter_id) } : {}),
    ...(r.topic_id ? { topicId: String(r.topic_id) } : {}),
    ...(r.related_subject_id
      ? { relatedSubjectId: String(r.related_subject_id) as ProblemSolutionItem['relatedSubjectId'] }
      : {}),
    titleBn: String(r.title_bn),
    titleEn: String(r.title_en),
    scenarioBn: String(r.scenario_bn),
    scenarioEn: String(r.scenario_en),
    applicableProvisions: String(r.applicable_provisions || ''),
    reasoningStepsBn: safeParseJson(String(r.reasoning_steps_bn_json || '[]'), []),
    reasoningStepsEn: safeParseJson(String(r.reasoning_steps_en_json || '[]'), []),
    modelAnswerBn: String(r.model_answer_bn),
    modelAnswerEn: String(r.model_answer_en),
    explanationBn: String(r.explanation_bn || ''),
    explanationEn: String(r.explanation_en || ''),
    published: Number(r.published) === 1,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at)
  }));
}

async function upsertProblemSolutionD1(db: D1Database, p: ProblemSolutionItem): Promise<void> {
  await ensureMasterContentTablesD1(db);
  await db
    .prepare(
      `INSERT INTO edge_problem_solutions (
         id, section_id, chapter_id, topic_id, related_subject_id, title_bn, title_en, scenario_bn, scenario_en,
         applicable_provisions, reasoning_steps_bn_json, reasoning_steps_en_json, model_answer_bn, model_answer_en,
         explanation_bn, explanation_en, published, created_at, updated_at
       ) VALUES (?1, 'sec_problem_solution', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
       ON CONFLICT(id) DO UPDATE SET
         related_subject_id = excluded.related_subject_id,
         title_bn = excluded.title_bn,
         title_en = excluded.title_en,
         scenario_bn = excluded.scenario_bn,
         scenario_en = excluded.scenario_en,
         applicable_provisions = excluded.applicable_provisions,
         reasoning_steps_bn_json = excluded.reasoning_steps_bn_json,
         reasoning_steps_en_json = excluded.reasoning_steps_en_json,
         model_answer_bn = excluded.model_answer_bn,
         model_answer_en = excluded.model_answer_en,
         explanation_bn = excluded.explanation_bn,
         explanation_en = excluded.explanation_en,
         published = excluded.published,
         updated_at = excluded.updated_at`
    )
    .bind(
      p.id,
      p.chapterId || null,
      p.topicId || null,
      p.relatedSubjectId || null,
      p.titleBn,
      p.titleEn,
      p.scenarioBn,
      p.scenarioEn,
      p.applicableProvisions,
      JSON.stringify(p.reasoningStepsBn || []),
      JSON.stringify(p.reasoningStepsEn || []),
      p.modelAnswerBn,
      p.modelAnswerEn,
      p.explanationBn,
      p.explanationEn,
      p.published ? 1 : 0,
      p.createdAt,
      p.updatedAt
    )
    .run();
}

export async function handleContentAndMaterialsRoutes(
  ctx: ContentWorkerContext
): Promise<ContentWorkerResult | null> {
  const { request, url, pathname, method, env, projectId, nowMs, firestoreClient } = ctx;
  const db = env.DB;
  if (!db) return null;

  const isHandledPath =
    pathname === '/api/sections' ||
    pathname === '/api/materials' ||
    pathname.startsWith('/api/materials/') ||
    pathname === '/api/drafting' ||
    pathname === '/api/problem-solutions' ||
    pathname === '/api/admin/chapters' ||
    pathname.startsWith('/api/admin/chapters/') ||
    pathname === '/api/admin/topics' ||
    pathname.startsWith('/api/admin/topics/') ||
    pathname === '/api/admin/materials' ||
    pathname.startsWith('/api/admin/materials/') ||
    pathname === '/api/admin/pdf-jobs' ||
    pathname === '/api/admin/drafting' ||
    pathname.startsWith('/api/admin/drafting/') ||
    pathname === '/api/admin/problem-solutions' ||
    pathname.startsWith('/api/admin/problem-solutions/') ||
    pathname.startsWith('/api/admin/csv/');

  if (!isHandledPath) return null;

  // -------------------------------------------------------
  // PUBLIC READ ENDPOINTS
  // -------------------------------------------------------
  if (pathname === '/api/sections' && method === 'GET') {
    const [chapters, topics, materials] = await Promise.all([
      listChaptersD1(db),
      listTopicsD1(db),
      listMaterialsD1(db)
    ]);
    const sections = ALL_TOP_LEVEL_SECTIONS.map(sec => ({
      ...sec,
      chapterCount: chapters.filter(c => c.published && c.sectionId === sec.id).length,
      topicCount: topics.filter(t => t.published && t.sectionId === sec.id).length,
      materialCount: materials.filter(m => m.published && m.approvedByAdmin && m.sectionId === sec.id).length
    }));
    return { status: 200, payload: { sections } };
  }

  if (pathname === '/api/materials' && method === 'GET') {
    const sectionId = (url.searchParams.get('sectionId') || '').trim();
    const chapterId = (url.searchParams.get('chapterId') || '').trim();
    const topicId = (url.searchParams.get('topicId') || '').trim();
    const search = (url.searchParams.get('search') || '').trim().toLowerCase();

    if (sectionId && sectionId !== 'all' && !isContentSectionId(sectionId)) {
      return { status: 400, payload: { error: 'INVALID_SECTION_ID', message: 'Invalid content section.' } };
    }

    const [allChapters, allTopics, allMaterials] = await Promise.all([
      listChaptersD1(db),
      listTopicsD1(db),
      listMaterialsD1(db)
    ]);

    const chapters = allChapters.filter(
      c => c.published && (!sectionId || sectionId === 'all' || c.sectionId === sectionId)
    );
    const topics = allTopics.filter(
      t =>
        t.published &&
        (!sectionId || sectionId === 'all' || t.sectionId === sectionId) &&
        (!chapterId || t.chapterId === chapterId)
    );
    let materials = allMaterials.filter(m => m.published && m.approvedByAdmin);
    if (sectionId && sectionId !== 'all') materials = materials.filter(m => m.sectionId === sectionId);
    if (chapterId) materials = materials.filter(m => m.chapterId === chapterId);
    if (topicId) materials = materials.filter(m => m.topicId === topicId);
    if (search) {
      materials = materials.filter(
        m =>
          m.titleBn.toLowerCase().includes(search) ||
          m.titleEn.toLowerCase().includes(search) ||
          (m.summaryBn || '').toLowerCase().includes(search) ||
          m.plainText.toLowerCase().includes(search)
      );
    }

    return {
      status: 200,
      payload: {
        sections: ALL_TOP_LEVEL_SECTIONS,
        chapters,
        topics,
        materials: materials.map(sanitizeStudyMaterialForStudentWorker)
      }
    };
  }

  if (pathname === '/api/materials/bookmarks/my' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    await ensureMasterContentTablesD1(db);
    const [bRes, pRes] = await Promise.all([
      db
        .prepare(`SELECT * FROM edge_material_bookmarks WHERE user_id = ?1 ORDER BY created_at DESC`)
        .bind(authUser.uid)
        .all<Record<string, unknown>>(),
      db
        .prepare(`SELECT * FROM edge_material_progress WHERE user_id = ?1 ORDER BY updated_at DESC`)
        .bind(authUser.uid)
        .all<Record<string, unknown>>()
    ]);
    const bookmarks: MaterialBookmark[] = bRes.results.map(r => ({
      id: String(r.id),
      userId: String(r.user_id),
      materialId: String(r.material_id),
      ...(r.block_id ? { blockId: String(r.block_id) } : {}),
      ...(r.note ? { note: String(r.note) } : {}),
      createdAt: String(r.created_at)
    }));
    const progress: MaterialReadingProgress[] = pRes.results.map(r => ({
      userId: String(r.user_id),
      materialId: String(r.material_id),
      ...(r.last_block_id ? { lastBlockId: String(r.last_block_id) } : {}),
      progressPercentage: Number(r.progress_percentage || 0),
      completed: Number(r.completed) === 1,
      updatedAt: String(r.updated_at)
    }));
    return { status: 200, payload: { bookmarks, progress } };
  }

  if (pathname.startsWith('/api/materials/')) {
    const rest = pathname.slice('/api/materials/'.length);
    const parts = rest.split('/').filter(Boolean);
    const materialId = decodeURIComponent(parts[0] || '');

    if (parts.length === 1 && method === 'GET') {
      const mats = await listMaterialsD1(db);
      const item = mats.find(m => m.id === materialId && m.published && m.approvedByAdmin);
      if (!item) {
        return { status: 404, payload: { error: 'MATERIAL_NOT_FOUND', message: 'Study material not found.' } };
      }
      return { status: 200, payload: { material: sanitizeStudyMaterialForStudentWorker(item) } };
    }

    if (parts.length === 2 && parts[1] === 'bookmark') {
      const authUser = await authenticateFirebaseRequest(request, {
        projectId,
        environment: env.ENVIRONMENT,
        jwksFetcher: ctx.jwksFetcher,
        tokenVerifier: ctx.tokenVerifier,
        nowMs
      });
      await ensureMasterContentTablesD1(db);
      if (method === 'POST') {
        const body = await parseBody(request);
        const nowIso = new Date(nowMs).toISOString();
        const bookmark: MaterialBookmark = {
          id: `${authUser.uid}_${materialId}`,
          userId: authUser.uid,
          materialId,
          blockId: typeof body.blockId === 'string' ? body.blockId.slice(0, 128) : undefined,
          note: typeof body.note === 'string' ? body.note.slice(0, 500) : undefined,
          createdAt: nowIso
        };
        await db
          .prepare(
            `INSERT INTO edge_material_bookmarks (id, user_id, material_id, block_id, note, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(id) DO UPDATE SET block_id = excluded.block_id, note = excluded.note`
          )
          .bind(bookmark.id, bookmark.userId, bookmark.materialId, bookmark.blockId || null, bookmark.note || null, nowIso)
          .run();
        return { status: 200, payload: { success: true, bookmark } };
      }
      if (method === 'DELETE') {
        await db
          .prepare(`DELETE FROM edge_material_bookmarks WHERE user_id = ?1 AND material_id = ?2`)
          .bind(authUser.uid, materialId)
          .run();
        return { status: 200, payload: { success: true, removed: true } };
      }
    }

    if (parts.length === 2 && parts[1] === 'progress' && method === 'POST') {
      const authUser = await authenticateFirebaseRequest(request, {
        projectId,
        environment: env.ENVIRONMENT,
        jwksFetcher: ctx.jwksFetcher,
        tokenVerifier: ctx.tokenVerifier,
        nowMs
      });
      await ensureMasterContentTablesD1(db);
      const body = await parseBody(request);
      const pct = Math.min(100, Math.max(0, Math.round(Number(body.progressPercentage ?? 0) || 0)));
      const nowIso = new Date(nowMs).toISOString();
      const progress: MaterialReadingProgress & { id: string } = {
        id: `${authUser.uid}_${materialId}`,
        userId: authUser.uid,
        materialId,
        lastBlockId: typeof body.lastBlockId === 'string' ? body.lastBlockId.slice(0, 128) : undefined,
        progressPercentage: pct,
        completed: Boolean(body.completed) || pct >= 100,
        updatedAt: nowIso
      };
      await db
        .prepare(
          `INSERT INTO edge_material_progress (id, user_id, material_id, last_block_id, progress_percentage, completed, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
           ON CONFLICT(id) DO UPDATE SET
             last_block_id = excluded.last_block_id,
             progress_percentage = excluded.progress_percentage,
             completed = excluded.completed,
             updated_at = excluded.updated_at`
        )
        .bind(
          progress.id,
          progress.userId,
          progress.materialId,
          progress.lastBlockId || null,
          progress.progressPercentage,
          progress.completed ? 1 : 0,
          nowIso
        )
        .run();
      return { status: 200, payload: { success: true, progress } };
    }
  }

  if (pathname === '/api/drafting' && method === 'GET') {
    const category = (url.searchParams.get('category') || '').trim();
    const search = (url.searchParams.get('search') || '').trim().toLowerCase();
    let items = (await listDraftingD1(db)).filter(d => d.published);
    if (category && category !== 'all') items = items.filter(d => d.category === category);
    if (search) {
      items = items.filter(
        d =>
          d.titleBn.toLowerCase().includes(search) ||
          d.titleEn.toLowerCase().includes(search) ||
          d.templateTextBn.toLowerCase().includes(search)
      );
    }
    return { status: 200, payload: { items } };
  }

  if (pathname === '/api/problem-solutions' && method === 'GET') {
    const related = (url.searchParams.get('relatedSubjectId') || '').trim();
    const search = (url.searchParams.get('search') || '').trim().toLowerCase();
    let items = (await listProblemSolutionsD1(db)).filter(p => p.published);
    if (related && related !== 'all') items = items.filter(p => p.relatedSubjectId === related);
    if (search) {
      items = items.filter(
        p =>
          p.titleBn.toLowerCase().includes(search) ||
          p.titleEn.toLowerCase().includes(search) ||
          p.scenarioBn.toLowerCase().includes(search)
      );
    }
    return { status: 200, payload: { items } };
  }

  // -------------------------------------------------------
  // OWNER ADMIN ENDPOINTS BELOW
  // -------------------------------------------------------
  const authUser = await authenticateFirebaseRequest(request, {
    projectId,
    environment: env.ENVIRONMENT,
    jwksFetcher: ctx.jwksFetcher,
    tokenVerifier: ctx.tokenVerifier,
    nowMs
  });
  assertOwnerAdmin(authUser, env);
  const ownerClient = firestoreClient.withToken(authUser.idToken);

  if (pathname === '/api/admin/chapters' && method === 'GET') {
    const sec = (url.searchParams.get('sectionId') || '').trim();
    let [chapters, topics] = await Promise.all([listChaptersD1(db), listTopicsD1(db)]);
    if (sec && sec !== 'all') {
      chapters = chapters.filter(c => c.sectionId === sec);
      topics = topics.filter(t => t.sectionId === sec);
    }
    return { status: 200, payload: { chapters, topics } };
  }

  if (pathname === '/api/admin/chapters' && method === 'POST') {
    const body = await parseBody(request);
    const sectionId = String(body.sectionId || '').trim();
    const titleBn = String(body.titleBn || body.titleEn || '').trim().slice(0, 200);
    if (!isContentSectionId(sectionId) || !titleBn) {
      return { status: 400, payload: { error: 'INVALID_CHAPTER', message: 'Valid sectionId and chapter title are required.' } };
    }
    const nowIso = new Date(nowMs).toISOString();
    const chapter: ContentChapter = {
      id: typeof body.id === 'string' && body.id.trim() ? body.id.trim().slice(0, 128) : `chap_${sectionId}_${nowMs.toString(36)}`,
      sectionId,
      titleBn,
      titleEn: String(body.titleEn || titleBn).trim().slice(0, 200),
      descriptionBn: typeof body.descriptionBn === 'string' ? body.descriptionBn.trim().slice(0, 500) : undefined,
      descriptionEn: typeof body.descriptionEn === 'string' ? body.descriptionEn.trim().slice(0, 500) : undefined,
      displayOrder: Math.max(1, Number(body.displayOrder || 1)),
      published: body.published !== false,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    await upsertChapterD1(db, chapter);
    await ownerClient.setDocument('contentChapters', chapter.id, chapter as unknown as Record<string, unknown>).catch(() => undefined);
    return { status: 200, payload: { success: true, chapter } };
  }

  if (pathname.startsWith('/api/admin/chapters/') && method === 'DELETE') {
    const id = decodeURIComponent(pathname.slice('/api/admin/chapters/'.length));
    await ensureMasterContentTablesD1(db);
    await db.prepare(`DELETE FROM edge_content_chapters WHERE id = ?1`).bind(id).run();
    await ownerClient.deleteDocument('contentChapters', id).catch(() => undefined);
    return { status: 200, payload: { success: true, deleted: true } };
  }

  if (pathname === '/api/admin/topics' && method === 'POST') {
    const body = await parseBody(request);
    const sectionId = String(body.sectionId || '').trim();
    const chapterId = String(body.chapterId || '').trim();
    const titleBn = String(body.titleBn || body.titleEn || '').trim().slice(0, 200);
    if (!isContentSectionId(sectionId) || !chapterId || !titleBn) {
      return { status: 400, payload: { error: 'INVALID_TOPIC', message: 'Valid sectionId, chapterId, and titleBn are required.' } };
    }
    const nowIso = new Date(nowMs).toISOString();
    const topic: ContentTopic = {
      id: typeof body.id === 'string' && body.id.trim() ? body.id.trim().slice(0, 128) : `topic_${sectionId}_${nowMs.toString(36)}`,
      sectionId,
      chapterId,
      titleBn,
      titleEn: String(body.titleEn || titleBn).trim().slice(0, 200),
      descriptionBn: typeof body.descriptionBn === 'string' ? body.descriptionBn.trim().slice(0, 500) : undefined,
      descriptionEn: typeof body.descriptionEn === 'string' ? body.descriptionEn.trim().slice(0, 500) : undefined,
      displayOrder: Math.max(1, Number(body.displayOrder || 1)),
      published: body.published !== false,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    await upsertTopicD1(db, topic);
    await ownerClient.setDocument('contentTopics', topic.id, topic as unknown as Record<string, unknown>).catch(() => undefined);
    return { status: 200, payload: { success: true, topic } };
  }

  if (pathname.startsWith('/api/admin/topics/') && method === 'DELETE') {
    const id = decodeURIComponent(pathname.slice('/api/admin/topics/'.length));
    await ensureMasterContentTablesD1(db);
    await db.prepare(`DELETE FROM edge_content_topics WHERE id = ?1`).bind(id).run();
    await ownerClient.deleteDocument('contentTopics', id).catch(() => undefined);
    return { status: 200, payload: { success: true, deleted: true } };
  }

  if (pathname === '/api/admin/materials' && method === 'GET') {
    const sec = (url.searchParams.get('sectionId') || '').trim();
    let [materials, jobs] = await Promise.all([listMaterialsD1(db), listPdfJobsD1(db)]);
    if (sec && sec !== 'all') materials = materials.filter(m => m.sectionId === sec);
    return { status: 200, payload: { materials, jobs } };
  }

  if (pathname === '/api/admin/pdf-jobs' && method === 'GET') {
    const jobs = await listPdfJobsD1(db);
    return { status: 200, payload: { jobs } };
  }

  if (pathname === '/api/admin/materials/upload-pdf' && method === 'POST') {
    const body = await parseBody(request, 28_000_000);
    const fileName = String(body.fileName || 'uploaded.pdf').trim().slice(0, 200);
    const mimeType = String(body.mimeType || 'application/pdf').trim().slice(0, 100);
    const sectionId = String(body.sectionId || '').trim();
    const rawBase64 = String(body.base64Data || '').replace(/^data:[^;]+;base64,/, '').trim();

    if (!isContentSectionId(sectionId) || !rawBase64) {
      return { status: 400, payload: { error: 'INVALID_PDF_REQUEST', message: 'Valid sectionId and PDF file are required.' } };
    }

    let decodedBytes: Uint8Array;
    try {
      const bin = atob(rawBase64);
      decodedBytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) decodedBytes[i] = bin.charCodeAt(i);
    } catch {
      return { status: 400, payload: { error: 'INVALID_PDF_ENCODING', message: 'PDF base64 data could not be decoded.' } };
    }

    const headerSig = new TextDecoder().decode(decodedBytes.slice(0, 5));
    const maxBytes = 20 * 1024 * 1024;
    if (decodedBytes.length > maxBytes || headerSig !== '%PDF-') {
      return {
        status: 400,
        payload: {
          error: decodedBytes.length > maxBytes ? 'PDF_TOO_LARGE' : 'INVALID_PDF_HEADER',
          message: decodedBytes.length > maxBytes ? 'PDF 20 MB সীমা অতিক্রম করেছে।' : 'ফাইলটি বৈধ PDF (%PDF-) নয়।'
        }
      };
    }

    const nowIso = new Date(nowMs).toISOString();
    const preExtractedText = String(body.extractedPlainText || '').trim();
    const blocks = preExtractedText
      ? buildBlocksFromPlainTextLines(preExtractedText, 1, 'digital', 100)
      : buildBlocksFromPlainTextLines(
          `[Manual Review Required] Uploaded PDF "${fileName}" (${Math.round(decodedBytes.length / 1024)} KB). Paste or refine extracted text before publishing.`,
          1,
          'ocr',
          50
        );
    const lowConfidencePages = preExtractedText ? [] : [1];
    const materialId = `mat_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
    const jobId = `pdfjob_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
    const defaultTitle = fileName.replace(/\.pdf$/i, '').slice(0, 200);
    const titleBn = String(body.titleBn || defaultTitle).trim().slice(0, 240);

    const job: PdfProcessingJob = {
      id: jobId,
      fileName,
      mimeType,
      byteSize: decodedBytes.length,
      status: 'needs_review',
      pageCount: 1,
      digitalPages: preExtractedText ? 1 : 0,
      ocrPages: preExtractedText ? 0 : 1,
      averageConfidence: preExtractedText ? 100 : 50,
      lowConfidencePages,
      materialId,
      sectionId,
      chapterId: typeof body.chapterId === 'string' && body.chapterId.trim() ? body.chapterId.trim() : undefined,
      topicId: typeof body.topicId === 'string' && body.topicId.trim() ? body.topicId.trim() : undefined,
      createdBy: authUser.email || authUser.uid,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    const material: StudyMaterial = {
      id: materialId,
      sectionId,
      chapterId: job.chapterId,
      topicId: job.topicId,
      titleBn,
      titleEn: String(body.titleEn || titleBn).trim().slice(0, 240),
      summaryBn: typeof body.summaryBn === 'string' ? body.summaryBn.trim().slice(0, 600) : '',
      summaryEn: typeof body.summaryEn === 'string' ? body.summaryEn.trim().slice(0, 600) : '',
      contentHtml: renderStudyMaterialBlocksToHtml(blocks),
      plainText: preExtractedText || blocks.map(b => b.text).join('\n'),
      blocks,
      sourceFileName: fileName,
      pageCount: 1,
      extractionMethod: preExtractedText ? 'digital_pdf' : 'ocr_pdf',
      ocrLanguage: 'ben+eng',
      averageConfidence: job.averageConfidence,
      lowConfidencePages,
      needsManualReview: !preExtractedText,
      approvedByAdmin: false,
      published: false,
      pdfJobId: job.id,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    await Promise.all([
      upsertPdfJobD1(db, job),
      upsertMaterialD1(db, material),
      ownerClient.setDocument('pdfJobs', job.id, job as unknown as Record<string, unknown>).catch(() => undefined),
      ownerClient.setDocument('studyMaterials', material.id, material as unknown as Record<string, unknown>).catch(() => undefined)
    ]);

    return { status: 200, payload: { success: true, job, material, warnings: preExtractedText ? [] : ['Full raster OCR requires Express Node runtime or manual text review before approval.'] } };
  }

  if (pathname === '/api/admin/materials' && method === 'POST') {
    const body = await parseBody(request);
    const sectionId = String(body.sectionId || '').trim();
    const titleBn = String(body.titleBn || body.titleEn || '').trim().slice(0, 240);
    const plainText = String(body.plainText || '').trim();
    if (!isContentSectionId(sectionId) || !titleBn || !plainText) {
      return { status: 400, payload: { error: 'INVALID_MATERIAL', message: 'Valid section, title, and content text are required.' } };
    }
    const nowIso = new Date(nowMs).toISOString();
    const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim().slice(0, 128) : `mat_${nowMs}`;
    const existing = (await listMaterialsD1(db)).find(m => m.id === id);
    const blocks =
      Array.isArray(body.blocks) && body.blocks.length > 0
        ? (body.blocks as StudyMaterial['blocks'])
        : buildBlocksFromPlainTextLines(plainText, 1, 'digital', 100);
    const approvedByAdmin = body.approvedByAdmin !== undefined ? Boolean(body.approvedByAdmin) : Boolean(existing?.approvedByAdmin);
    const published = approvedByAdmin && Boolean(body.published);

    const material: StudyMaterial = {
      id,
      sectionId,
      chapterId: typeof body.chapterId === 'string' && body.chapterId.trim() ? body.chapterId.trim() : existing?.chapterId,
      topicId: typeof body.topicId === 'string' && body.topicId.trim() ? body.topicId.trim() : existing?.topicId,
      titleBn,
      titleEn: String(body.titleEn || titleBn).trim().slice(0, 240),
      summaryBn: typeof body.summaryBn === 'string' ? body.summaryBn.trim().slice(0, 600) : existing?.summaryBn || '',
      summaryEn: typeof body.summaryEn === 'string' ? body.summaryEn.trim().slice(0, 600) : existing?.summaryEn || '',
      contentHtml: renderStudyMaterialBlocksToHtml(blocks),
      plainText,
      blocks,
      sourceFileName: existing?.sourceFileName,
      pageCount: existing?.pageCount || 1,
      extractionMethod: existing?.extractionMethod || 'manual',
      ocrLanguage: existing?.ocrLanguage,
      averageConfidence: existing?.averageConfidence ?? 100,
      lowConfidencePages: body.needsManualReview === false ? [] : existing?.lowConfidencePages || [],
      needsManualReview: body.needsManualReview !== undefined ? Boolean(body.needsManualReview) : Boolean(existing?.needsManualReview),
      approvedByAdmin,
      ...(approvedByAdmin ? { approvedAt: existing?.approvedAt || nowIso } : {}),
      published,
      pdfJobId: existing?.pdfJobId,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso
    };
    await upsertMaterialD1(db, material);
    await ownerClient.setDocument('studyMaterials', material.id, material as unknown as Record<string, unknown>).catch(() => undefined);
    return { status: 200, payload: { success: true, material } };
  }

  if (pathname.startsWith('/api/admin/materials/') && pathname.endsWith('/approve') && method === 'POST') {
    const id = decodeURIComponent(pathname.slice('/api/admin/materials/'.length, -'/approve'.length));
    const body = await parseBody(request);
    const mats = await listMaterialsD1(db);
    const existing = mats.find(m => m.id === id);
    if (!existing) {
      return { status: 404, payload: { error: 'MATERIAL_NOT_FOUND', message: 'Study material not found.' } };
    }
    const nowIso = new Date(nowMs).toISOString();
    const updated: StudyMaterial = {
      ...existing,
      needsManualReview: false,
      approvedByAdmin: true,
      approvedAt: nowIso,
      published: body.published !== false,
      updatedAt: nowIso
    };
    await upsertMaterialD1(db, updated);
    await ownerClient.setDocument('studyMaterials', updated.id, updated as unknown as Record<string, unknown>).catch(() => undefined);
    if (existing.pdfJobId) {
      const job = (await listPdfJobsD1(db)).find(j => j.id === existing.pdfJobId);
      if (job) {
        const nextJob: PdfProcessingJob = { ...job, status: 'approved', updatedAt: nowIso };
        await upsertPdfJobD1(db, nextJob);
        await ownerClient.setDocument('pdfJobs', nextJob.id, nextJob as unknown as Record<string, unknown>).catch(() => undefined);
      }
    }
    return { status: 200, payload: { success: true, material: updated } };
  }

  if (pathname.startsWith('/api/admin/materials/') && method === 'DELETE') {
    const id = decodeURIComponent(pathname.slice('/api/admin/materials/'.length));
    await ensureMasterContentTablesD1(db);
    await db.prepare(`DELETE FROM edge_study_materials WHERE id = ?1`).bind(id).run();
    await ownerClient.deleteDocument('studyMaterials', id).catch(() => undefined);
    return { status: 200, payload: { success: true, deleted: true } };
  }

  if (pathname === '/api/admin/drafting' && method === 'GET') {
    return { status: 200, payload: { items: await listDraftingD1(db) } };
  }

  if (pathname === '/api/admin/drafting' && method === 'POST') {
    const body = await parseBody(request);
    const category = String(body.category || 'plaint').trim() as DraftingItem['category'];
    const titleBn = String(body.titleBn || body.titleEn || '').trim().slice(0, 200);
    const templateTextBn = String(body.templateTextBn || body.templateTextEn || '').trim();
    if (!titleBn || !templateTextBn) {
      return { status: 400, payload: { error: 'INVALID_DRAFTING_ITEM', message: 'Title and template text are required.' } };
    }
    const nowIso = new Date(nowMs).toISOString();
    const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim().slice(0, 128) : `draft_${nowMs}`;
    const existing = (await listDraftingD1(db)).find(d => d.id === id);
    const item: DraftingItem = {
      id,
      sectionId: 'sec_drafting',
      chapterId: typeof body.chapterId === 'string' && body.chapterId.trim() ? body.chapterId.trim() : undefined,
      topicId: typeof body.topicId === 'string' && body.topicId.trim() ? body.topicId.trim() : undefined,
      category,
      titleBn,
      titleEn: String(body.titleEn || titleBn).trim().slice(0, 200),
      scenarioBn: typeof body.scenarioBn === 'string' ? body.scenarioBn.trim() : undefined,
      scenarioEn: typeof body.scenarioEn === 'string' ? body.scenarioEn.trim() : undefined,
      templateTextBn,
      templateTextEn: String(body.templateTextEn || templateTextBn).trim(),
      explanationBn: String(body.explanationBn || '').trim(),
      explanationEn: String(body.explanationEn || '').trim(),
      statutoryBasis: typeof body.statutoryBasis === 'string' ? body.statutoryBasis.trim() : undefined,
      published: body.published !== false,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso
    };
    await upsertDraftingD1(db, item);
    await ownerClient.setDocument('draftingItems', item.id, item as unknown as Record<string, unknown>).catch(() => undefined);
    return { status: 200, payload: { success: true, item } };
  }

  if (pathname.startsWith('/api/admin/drafting/') && method === 'DELETE') {
    const id = decodeURIComponent(pathname.slice('/api/admin/drafting/'.length));
    await ensureMasterContentTablesD1(db);
    await db.prepare(`DELETE FROM edge_drafting_items WHERE id = ?1`).bind(id).run();
    await ownerClient.deleteDocument('draftingItems', id).catch(() => undefined);
    return { status: 200, payload: { success: true, deleted: true } };
  }

  if (pathname === '/api/admin/problem-solutions' && method === 'GET') {
    return { status: 200, payload: { items: await listProblemSolutionsD1(db) } };
  }

  if (pathname === '/api/admin/problem-solutions' && method === 'POST') {
    const body = await parseBody(request);
    const titleBn = String(body.titleBn || body.titleEn || '').trim().slice(0, 200);
    const scenarioBn = String(body.scenarioBn || body.scenarioEn || '').trim();
    const modelAnswerBn = String(body.modelAnswerBn || body.modelAnswerEn || '').trim();
    if (!titleBn || !scenarioBn || !modelAnswerBn) {
      return { status: 400, payload: { error: 'INVALID_PROBLEM_SOLUTION', message: 'Title, scenario, and model answer are required.' } };
    }
    const relatedSub = typeof body.relatedSubjectId === 'string' && body.relatedSubjectId.trim() ? body.relatedSubjectId.trim() : undefined;
    if (relatedSub && !isCanonicalLawSubjectId(relatedSub)) {
      return { status: 400, payload: { error: 'INVALID_SUBJECT_ID', message: 'Invalid relatedSubjectId.' } };
    }
    const nowIso = new Date(nowMs).toISOString();
    const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim().slice(0, 128) : `prob_${nowMs}`;
    const existing = (await listProblemSolutionsD1(db)).find(p => p.id === id);
    const stepsBn = Array.isArray(body.reasoningStepsBn)
      ? body.reasoningStepsBn.map(s => String(s || '').trim()).filter(Boolean)
      : String(body.reasoningStepsBn || '').split('\n').map(s => s.trim()).filter(Boolean);
    const stepsEn = Array.isArray(body.reasoningStepsEn)
      ? body.reasoningStepsEn.map(s => String(s || '').trim()).filter(Boolean)
      : String(body.reasoningStepsEn || '').split('\n').map(s => s.trim()).filter(Boolean);

    const item: ProblemSolutionItem = {
      id,
      sectionId: 'sec_problem_solution',
      chapterId: typeof body.chapterId === 'string' && body.chapterId.trim() ? body.chapterId.trim() : undefined,
      topicId: typeof body.topicId === 'string' && body.topicId.trim() ? body.topicId.trim() : undefined,
      relatedSubjectId: relatedSub as ProblemSolutionItem['relatedSubjectId'],
      titleBn,
      titleEn: String(body.titleEn || titleBn).trim().slice(0, 200),
      scenarioBn,
      scenarioEn: String(body.scenarioEn || scenarioBn).trim(),
      applicableProvisions: String(body.applicableProvisions || '').trim(),
      reasoningStepsBn: stepsBn,
      reasoningStepsEn: stepsEn.length > 0 ? stepsEn : stepsBn,
      modelAnswerBn,
      modelAnswerEn: String(body.modelAnswerEn || modelAnswerBn).trim(),
      explanationBn: String(body.explanationBn || '').trim(),
      explanationEn: String(body.explanationEn || '').trim(),
      published: body.published !== false,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso
    };
    await upsertProblemSolutionD1(db, item);
    await ownerClient.setDocument('problemSolutions', item.id, item as unknown as Record<string, unknown>).catch(() => undefined);
    return { status: 200, payload: { success: true, item } };
  }

  if (pathname.startsWith('/api/admin/problem-solutions/') && method === 'DELETE') {
    const id = decodeURIComponent(pathname.slice('/api/admin/problem-solutions/'.length));
    await ensureMasterContentTablesD1(db);
    await db.prepare(`DELETE FROM edge_problem_solutions WHERE id = ?1`).bind(id).run();
    await ownerClient.deleteDocument('problemSolutions', id).catch(() => undefined);
    return { status: 200, payload: { success: true, deleted: true } };
  }

  // -------------------------------------------------------
  // CSV BULK IMPORT ROUTES
  // -------------------------------------------------------
  if (pathname === '/api/admin/csv/template' && method === 'GET') {
    const targetType = String(url.searchParams.get('targetType') || 'general_questions').trim() as CsvImportTargetType;
    const rawSec = String(url.searchParams.get('sectionId') || 'sub_cpc').trim();
    const sectionId: ContentSectionId = isContentSectionId(rawSec) ? rawSec : 'sub_cpc';
    return { status: 200, payload: { template: getCsvSampleTemplate(targetType, sectionId) } };
  }

  if (pathname === '/api/admin/csv/logs' && method === 'GET') {
    await ensureMasterContentTablesD1(db);
    const res = await db
      .prepare(`SELECT * FROM edge_csv_import_logs ORDER BY created_at DESC LIMIT 50`)
      .all<Record<string, unknown>>();
    const logs: CsvImportLog[] = res.results.map(r => ({
      id: String(r.id),
      targetType: String(r.target_type) as CsvImportTargetType,
      sectionId: String(r.section_id) as ContentSectionId,
      fileName: String(r.file_name),
      totalRows: Number(r.total_rows || 0),
      validRows: Number(r.valid_rows || 0),
      importedCount: Number(r.imported_count || 0),
      duplicateCount: Number(r.duplicate_count || 0),
      failedCount: Number(r.failed_count || 0),
      status: String(r.status) as CsvImportLog['status'],
      ...(r.error_summary ? { errorSummary: String(r.error_summary) } : {}),
      createdBy: String(r.created_by),
      createdAt: String(r.created_at)
    }));
    return { status: 200, payload: { logs } };
  }

  async function buildFingerprintsWorker(database: D1Database, targetType: CsvImportTargetType): Promise<Set<string>> {
    const fp = new Set<string>();
    if (targetType === 'chapters_topics') {
      const [chapters, topics] = await Promise.all([listChaptersD1(database), listTopicsD1(database)]);
      const chapMap = new Map(chapters.map(c => [c.id, c]));
      chapters.forEach(c => fp.add(normalizeText(`ct_${c.sectionId}_${c.titleBn}_`)));
      topics.forEach(t => fp.add(normalizeText(`ct_${t.sectionId}_${chapMap.get(t.chapterId)?.titleBn || ''}_${t.titleBn}`)));
    } else if (targetType === 'study_materials') {
      (await listMaterialsD1(database)).forEach(m => fp.add(normalizeText(`mat_${m.sectionId}_${m.titleBn}`)));
    } else if (targetType === 'drafting_items') {
      (await listDraftingD1(database)).forEach(d => fp.add(normalizeText(`draft_${d.category}_${d.titleBn}`)));
    } else if (targetType === 'problem_solutions') {
      (await listProblemSolutionsD1(database)).forEach(p => fp.add(normalizeText(`prob_${p.titleBn}_${p.scenarioBn.slice(0, 60)}`)));
    } else if (targetType === 'general_questions') {
      const res = await database.prepare(`SELECT subject_id, question_bn FROM question_bank_cache`).all<{ subject_id: string; question_bn: string }>().catch(() => ({ results: [] }));
      res.results.forEach(r => fp.add(normalizeText(`general_questions_${r.subject_id}__${r.question_bn}`)));
    } else if (targetType === 'previous_year_questions') {
      const res = await database.prepare(`SELECT subject_id, exam_year, question_bn FROM previous_year_questions_cache`).all<{ subject_id: string; exam_year: number; question_bn: string }>().catch(() => ({ results: [] }));
      res.results.forEach(r => fp.add(normalizeText(`previous_year_questions_${r.subject_id}_${r.exam_year}_${r.question_bn}`)));
    }
    return fp;
  }

  if (pathname === '/api/admin/csv/preview' && method === 'POST') {
    const body = await parseBody(request);
    const targetType = String(body.targetType || '').trim() as CsvImportTargetType;
    const sectionId = String(body.sectionId || '').trim();
    const csvText = String(body.csvText || '');
    if (!isContentSectionId(sectionId) || !csvText.trim()) {
      return { status: 400, payload: { error: 'INVALID_CSV_PREVIEW', message: 'Valid sectionId and csvText are required.' } };
    }
    const fps = await buildFingerprintsWorker(db, targetType);
    const preview = previewMasterCsvImport({ csvText, targetType, sectionId, existingFingerprints: fps });
    return { status: 200, payload: { preview } };
  }

  if (pathname === '/api/admin/csv/import' && method === 'POST') {
    const body = await parseBody(request);
    const targetType = String(body.targetType || '').trim() as CsvImportTargetType;
    const sectionId = String(body.sectionId || '').trim();
    const csvText = String(body.csvText || '');
    const fileName = String(body.fileName || 'bulk_import.csv').trim().slice(0, 200);
    if (!isContentSectionId(sectionId) || !csvText.trim()) {
      return { status: 400, payload: { error: 'INVALID_CSV_IMPORT', message: 'Valid sectionId and csvText are required.' } };
    }
    const fps = await buildFingerprintsWorker(db, targetType);
    const preview = previewMasterCsvImport({ csvText, targetType, sectionId, existingFingerprints: fps });
    const nowIso = new Date(nowMs).toISOString();
    let importedCount = 0;
    const runtimeErrors: string[] = [];

    for (let idx = 0; idx < preview.rows.length; idx += 1) {
      const item = preview.rows[idx];
      if (item.status !== 'valid' || !item.record) continue;
      const rec = item.record;
      try {
        if (targetType === 'chapters_topics') {
          const existingChaps = await listChaptersD1(db);
          let chap = existingChaps.find(c => c.sectionId === rec.sectionId && normalizeText(c.titleBn) === normalizeText(String(rec.chapterTitleBn)));
          if (!chap) {
            chap = {
              id: stableHashId('chap', `${rec.sectionId}_${rec.chapterTitleBn}`, nowMs + idx),
              sectionId: rec.sectionId as ContentSectionId,
              titleBn: String(rec.chapterTitleBn),
              titleEn: String(rec.chapterTitleEn),
              displayOrder: Number(rec.displayOrder || idx + 1),
              published: Boolean(rec.published),
              createdAt: nowIso,
              updatedAt: nowIso
            };
            await upsertChapterD1(db, chap);
            await ownerClient.setDocument('contentChapters', chap.id, chap as unknown as Record<string, unknown>).catch(() => undefined);
          }
          if (rec.topicTitleBn) {
            const topic: ContentTopic = {
              id: stableHashId('topic', `${chap.id}_${rec.topicTitleBn}`, nowMs + idx),
              sectionId: rec.sectionId as ContentSectionId,
              chapterId: chap.id,
              titleBn: String(rec.topicTitleBn),
              titleEn: String(rec.topicTitleEn || rec.topicTitleBn),
              displayOrder: Number(rec.displayOrder || idx + 1),
              published: Boolean(rec.published),
              createdAt: nowIso,
              updatedAt: nowIso
            };
            await upsertTopicD1(db, topic);
            await ownerClient.setDocument('contentTopics', topic.id, topic as unknown as Record<string, unknown>).catch(() => undefined);
          }
          importedCount += 1;
        } else if (targetType === 'study_materials') {
          const plain = String(rec.contentText || '');
          const blocks = buildBlocksFromPlainTextLines(plain, 1, 'digital', 100);
          const mat: StudyMaterial = {
            id: stableHashId('mat', `${rec.sectionId}_${rec.titleBn}`, nowMs + idx),
            sectionId: rec.sectionId as ContentSectionId,
            titleBn: String(rec.titleBn),
            titleEn: String(rec.titleEn),
            summaryBn: String(rec.summaryBn || ''),
            summaryEn: String(rec.summaryEn || ''),
            contentHtml: renderStudyMaterialBlocksToHtml(blocks),
            plainText: plain,
            blocks,
            pageCount: 1,
            extractionMethod: 'csv',
            averageConfidence: 100,
            lowConfidencePages: [],
            needsManualReview: false,
            approvedByAdmin: Boolean(rec.published),
            ...(rec.published ? { approvedAt: nowIso } : {}),
            published: Boolean(rec.published),
            createdAt: nowIso,
            updatedAt: nowIso
          };
          await upsertMaterialD1(db, mat);
          await ownerClient.setDocument('studyMaterials', mat.id, mat as unknown as Record<string, unknown>).catch(() => undefined);
          importedCount += 1;
        } else if (targetType === 'drafting_items') {
          const draft: DraftingItem = {
            id: stableHashId('draft', `${rec.category}_${rec.titleBn}`, nowMs + idx),
            sectionId: 'sec_drafting',
            category: rec.category as DraftingItem['category'],
            titleBn: String(rec.titleBn),
            titleEn: String(rec.titleEn),
            scenarioBn: rec.scenarioBn ? String(rec.scenarioBn) : undefined,
            scenarioEn: rec.scenarioEn ? String(rec.scenarioEn) : undefined,
            templateTextBn: String(rec.templateTextBn),
            templateTextEn: String(rec.templateTextEn),
            explanationBn: String(rec.explanationBn || ''),
            explanationEn: String(rec.explanationEn || ''),
            statutoryBasis: rec.statutoryBasis ? String(rec.statutoryBasis) : undefined,
            published: Boolean(rec.published),
            createdAt: nowIso,
            updatedAt: nowIso
          };
          await upsertDraftingD1(db, draft);
          await ownerClient.setDocument('draftingItems', draft.id, draft as unknown as Record<string, unknown>).catch(() => undefined);
          importedCount += 1;
        } else if (targetType === 'problem_solutions') {
          const prob: ProblemSolutionItem = {
            id: stableHashId('prob', `${rec.titleBn}_${idx}`, nowMs + idx),
            sectionId: 'sec_problem_solution',
            relatedSubjectId: rec.relatedSubjectId as ProblemSolutionItem['relatedSubjectId'],
            titleBn: String(rec.titleBn),
            titleEn: String(rec.titleEn),
            scenarioBn: String(rec.scenarioBn),
            scenarioEn: String(rec.scenarioEn),
            applicableProvisions: String(rec.applicableProvisions || ''),
            reasoningStepsBn: Array.isArray(rec.reasoningStepsBn) ? (rec.reasoningStepsBn as string[]) : [],
            reasoningStepsEn: Array.isArray(rec.reasoningStepsEn) ? (rec.reasoningStepsEn as string[]) : [],
            modelAnswerBn: String(rec.modelAnswerBn),
            modelAnswerEn: String(rec.modelAnswerEn),
            explanationBn: String(rec.explanationBn || ''),
            explanationEn: String(rec.explanationEn || ''),
            published: Boolean(rec.published),
            createdAt: nowIso,
            updatedAt: nowIso
          };
          await upsertProblemSolutionD1(db, prob);
          await ownerClient.setDocument('problemSolutions', prob.id, prob as unknown as Record<string, unknown>).catch(() => undefined);
          importedCount += 1;
        } else if (targetType === 'general_questions') {
          const qId = stableHashId('q_csv', `${rec.subjectId}_${rec.questionBn}`, nowMs + idx);
          const fullQ: ServerQuestion = {
            id: qId,
            subjectId: String(rec.subjectId),
            ...(rec.topicId ? { topicId: String(rec.topicId) } : {}),
            questionBn: String(rec.questionBn),
            questionEn: String(rec.questionEn),
            optionsBn: rec.optionsBn as string[],
            optionsEn: rec.optionsEn as string[],
            correctOptionIndex: Number(rec.correctOptionIndex),
            explanationBn: String(rec.explanationBn || ''),
            explanationEn: String(rec.explanationEn || ''),
            legalReference: String(rec.legalReference || ''),
            difficulty: rec.difficulty as ServerQuestion['difficulty'],
            status: rec.status as ServerQuestion['status'],
            isDemoSample: false,
            createdAt: nowIso,
            updatedAt: nowIso,
            createdBy: authUser.email || 'Owner Admin'
          };
          await db.batch([
            db
              .prepare(
                `INSERT OR REPLACE INTO question_bank_cache (
                   id, subject_id, topic_id, question_bn, question_en, options_bn_json, options_en_json,
                   legal_reference, difficulty, status, is_demo_sample, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, ?11, ?12)`
              )
              .bind(
                fullQ.id,
                fullQ.subjectId,
                fullQ.topicId || null,
                fullQ.questionBn,
                fullQ.questionEn,
                JSON.stringify(fullQ.optionsBn),
                JSON.stringify(fullQ.optionsEn),
                fullQ.legalReference || '',
                fullQ.difficulty,
                fullQ.status,
                nowIso,
                nowIso
              ),
            db
              .prepare(
                `INSERT OR REPLACE INTO question_keys_cache (
                   question_id, correct_option_index, explanation_bn, explanation_en, legal_reference, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`
              )
              .bind(
                fullQ.id,
                fullQ.correctOptionIndex,
                fullQ.explanationBn,
                fullQ.explanationEn,
                fullQ.legalReference || '',
                nowIso
              )
          ]);
          const { correctOptionIndex, explanationBn, explanationEn, ...sanitized } = fullQ;
          await ownerClient
            .commitWrites([
              { type: 'set', collection: 'questions', docId: fullQ.id, data: sanitized as unknown as Record<string, unknown> },
              {
                type: 'set',
                collection: 'questionKeys',
                docId: fullQ.id,
                data: { correctOptionIndex, explanationBn, explanationEn, legalReference: fullQ.legalReference || '', updatedAt: nowIso }
              }
            ])
            .catch(() => undefined);
          importedCount += 1;
        } else if (targetType === 'previous_year_questions') {
          const pyqId = stableHashId('pyq_csv', `${rec.subjectId}_${rec.examYear}_${rec.questionBn}`, nowMs + idx);
          const fullPyq: PreviousYearQuestion = {
            id: pyqId,
            examYear: Number(rec.examYear),
            subjectId: String(rec.subjectId),
            ...(rec.topicId ? { topicId: String(rec.topicId) } : {}),
            questionBn: String(rec.questionBn),
            questionEn: String(rec.questionEn),
            optionsBn: rec.optionsBn as string[],
            optionsEn: rec.optionsEn as string[],
            correctOptionIndex: Number(rec.correctOptionIndex),
            explanationBn: String(rec.explanationBn || ''),
            explanationEn: String(rec.explanationEn || ''),
            legalReference: String(rec.legalReference || ''),
            difficulty: rec.difficulty as PreviousYearQuestion['difficulty'],
            status: rec.status as PreviousYearQuestion['status'],
            createdAt: nowIso,
            updatedAt: nowIso,
            createdBy: authUser.email || 'Owner Admin'
          };
          await db.batch([
            db
              .prepare(
                `INSERT OR REPLACE INTO previous_year_questions_cache (
                   id, exam_year, subject_id, topic_id, question_bn, question_en, options_bn_json, options_en_json,
                   legal_reference, difficulty, status, created_at, updated_at, created_by
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`
              )
              .bind(
                fullPyq.id,
                fullPyq.examYear,
                fullPyq.subjectId,
                fullPyq.topicId || null,
                fullPyq.questionBn,
                fullPyq.questionEn,
                JSON.stringify(fullPyq.optionsBn),
                JSON.stringify(fullPyq.optionsEn),
                fullPyq.legalReference || '',
                fullPyq.difficulty,
                fullPyq.status,
                nowIso,
                nowIso,
                fullPyq.createdBy || 'Owner Admin'
              ),
            db
              .prepare(
                `INSERT OR REPLACE INTO previous_year_question_keys_cache (
                   question_id, exam_year, subject_id, correct_option_index, explanation_bn, explanation_en, legal_reference, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
              )
              .bind(
                fullPyq.id,
                fullPyq.examYear,
                fullPyq.subjectId,
                fullPyq.correctOptionIndex,
                fullPyq.explanationBn,
                fullPyq.explanationEn,
                fullPyq.legalReference || '',
                nowIso
              )
          ]);
          const { correctOptionIndex, explanationBn, explanationEn, ...sanitizedPyq } = fullPyq;
          await ownerClient
            .commitWrites([
              { type: 'set', collection: 'previousYearQuestions', docId: fullPyq.id, data: sanitizedPyq as unknown as Record<string, unknown> },
              {
                type: 'set',
                collection: 'previousYearQuestionKeys',
                docId: fullPyq.id,
                data: {
                  examYear: fullPyq.examYear,
                  subjectId: fullPyq.subjectId,
                  correctOptionIndex: Number(correctOptionIndex ?? 0),
                  explanationBn: explanationBn || '',
                  explanationEn: explanationEn || '',
                  legalReference: fullPyq.legalReference || '',
                  updatedAt: nowIso
                }
              }
            ])
            .catch(() => undefined);
          importedCount += 1;
        }
      } catch (e) {
        runtimeErrors.push(`Row ${item.rowNumber}: ${e instanceof Error ? e.message : 'Write error'}`);
      }
    }

    if (targetType === 'general_questions' && importedCount > 0) {
      await invalidateLocalD1QuestionCache(db).catch(() => undefined);
    }

    const failedCount = preview.invalidRows + runtimeErrors.length;
    const log: CsvImportLog = {
      id: `csvlog_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      targetType,
      sectionId,
      fileName,
      totalRows: preview.totalRows,
      validRows: preview.validRows,
      importedCount,
      duplicateCount: preview.duplicateRows,
      failedCount,
      status: importedCount === 0 && failedCount > 0 ? 'failed' : failedCount > 0 || preview.duplicateRows > 0 ? 'partial' : 'completed',
      ...(runtimeErrors.length > 0 ? { errorSummary: runtimeErrors.slice(0, 5).join('; ') } : {}),
      createdBy: authUser.email || authUser.uid,
      createdAt: nowIso
    };
    await ensureMasterContentTablesD1(db);
    await db
      .prepare(
        `INSERT INTO edge_csv_import_logs (
           id, target_type, section_id, file_name, total_rows, valid_rows, imported_count, duplicate_count, failed_count, status, error_summary, created_by, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`
      )
      .bind(
        log.id,
        log.targetType,
        log.sectionId,
        log.fileName,
        log.totalRows,
        log.validRows,
        log.importedCount,
        log.duplicateCount,
        log.failedCount,
        log.status,
        log.errorSummary || null,
        log.createdBy,
        log.createdAt
      )
      .run();

    const auditEntry: AuditLog = {
      id: `log_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      userId: authUser.uid,
      userName: authUser.email || 'Owner Admin',
      action: 'CSV_BULK_IMPORT',
      details: `CSV bulk import (${targetType} -> ${sectionId}): imported ${importedCount}, duplicates ${preview.duplicateRows}, failed ${failedCount}`,
      timestamp: nowIso
    };
    await ownerClient.setDocument('csvImportLogs', log.id, log as unknown as Record<string, unknown>).catch(() => undefined);
    await ownerClient.setDocument('auditLogs', auditEntry.id, auditEntry as unknown as Record<string, unknown>).catch(() => undefined);

    return { status: 200, payload: { success: true, log, preview } };
  }

  return { status: 404, payload: { error: 'NOT_FOUND', message: 'Content API endpoint not found.' } };
}
