import {
  ALL_TOP_LEVEL_SECTIONS,
  CANONICAL_LAW_SUBJECT_SECTIONS,
  CONTENT_CATEGORIES,
  isCanonicalLawSubjectId,
  isContentCategoryKey,
  isContentSectionId,
  resolveEffectiveSubjectAndCategory
} from '../src/data/contentSections.ts';
import type {
  CanonicalSubjectId,
  ContentCategoryKey,
  ContentChapter,
  ContentSectionId,
  ContentTopic,
  ContentTrashAuditEntry,
  CsvImportLog,
  CsvImportTargetType,
  DraftingItem,
  MaterialBookmark,
  MaterialReadingProgress,
  PreviousYearQuestion,
  ProblemSolutionItem,
  StudyMaterial,
  TrashEntityType,
  VivaQuestion,
  WrittenQuestion
} from '../src/types/index.ts';
import {
  getPackageAccessDenialMessage,
  getSubjectAccessDenialMessage,
  isSubjectAccessible,
  type PackageAccessProfile
} from '../src/utils/packageAccess.ts';
import {
  buildSyllabusCatalogFromEntities,
  buildSyllabusItemKey,
  computeSyllabusProgressDashboard,
  isSyllabusEntityType
} from '../src/utils/syllabusProgress.ts';
import { normalizeText } from '../src/utils/csvParser.ts';
import {
  buildCsvExport,
  getCsvSampleTemplate,
  previewMasterCsvImport
} from '../src/utils/masterCsvParser.ts';
import {
  buildBlocksFromPlainTextLines,
  renderStudyMaterialBlocksToHtml
} from '../src/utils/studyMaterialFormatter.ts';
import {
  listSyllabusCompletionsByUserD1,
  resolveUserPackageAccessKeyless,
  upsertSyllabusCompletionD1,
  validateAndTouchSessionD1
} from './d1Store.ts';
import {
  assertOwnerAdmin,
  authenticateFirebaseRequest,
  isOwnerUser,
  type JwksFetcher
} from './firebaseAuth.ts';
import type { FirestoreRestClient } from './firestoreRest.ts';
import { invalidateLocalD1QuestionCache } from './questionCache.ts';
import {
  ensureWrittenVivaTablesD1,
  listVivaQuestionsD1,
  listWrittenQuestionsD1,
  recordContentTrashAuditD1,
  upsertVivaQuestionD1,
  upsertWrittenQuestionD1
} from './writtenAndViva.ts';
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

// Fail closed: only a verified Owner can bypass student package restrictions.
async function resolveRequiredContentAccess(
  ctx: ContentWorkerContext
): Promise<PackageAccessProfile | null> {
  const db = ctx.env.DB;
  if (!db) throw new WorkerHttpError(503, 'DATABASE_UNAVAILABLE', 'Student content is temporarily unavailable.');
  const authUser = await authenticateFirebaseRequest(ctx.request, {
    projectId: ctx.projectId,
    environment: ctx.env.ENVIRONMENT,
    jwksFetcher: ctx.jwksFetcher,
    tokenVerifier: ctx.tokenVerifier,
    nowMs: ctx.nowMs
  });
  await validateAndTouchSessionD1(db, {
    sessionId: ctx.request.headers.get('x-session-id') || '',
    uid: authUser.uid,
    nowIso: new Date(ctx.nowMs).toISOString()
  });
  if (isOwnerUser(authUser, ctx.env)) return null;
  const userClient = ctx.firestoreClient.withToken(authUser.idToken);
  const { access } = await resolveUserPackageAccessKeyless(
    db, userClient, authUser, ctx.env, ctx.nowMs
  );
  return access;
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
      subject_id TEXT,
      content_category TEXT NOT NULL DEFAULT 'dhara',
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
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      deleted_by TEXT,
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
      subject_id TEXT NOT NULL DEFAULT 'sub_cpc',
      content_category TEXT NOT NULL DEFAULT 'drafting',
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
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      deleted_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS edge_problem_solutions (
      id TEXT PRIMARY KEY,
      section_id TEXT NOT NULL DEFAULT 'sec_problem_solution',
      subject_id TEXT NOT NULL DEFAULT 'sub_cpc',
      content_category TEXT NOT NULL DEFAULT 'problem_solution',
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
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      deleted_by TEXT,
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
    )`,
    // Idempotent column guards for pre-0011 D1 test databases
    `ALTER TABLE edge_study_materials ADD COLUMN subject_id TEXT`,
    `ALTER TABLE edge_study_materials ADD COLUMN content_category TEXT NOT NULL DEFAULT 'dhara'`,
    `ALTER TABLE edge_study_materials ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE edge_study_materials ADD COLUMN deleted_at TEXT`,
    `ALTER TABLE edge_study_materials ADD COLUMN deleted_by TEXT`,
    `ALTER TABLE edge_drafting_items ADD COLUMN subject_id TEXT NOT NULL DEFAULT 'sub_cpc'`,
    `ALTER TABLE edge_drafting_items ADD COLUMN content_category TEXT NOT NULL DEFAULT 'drafting'`,
    `ALTER TABLE edge_drafting_items ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE edge_drafting_items ADD COLUMN deleted_at TEXT`,
    `ALTER TABLE edge_drafting_items ADD COLUMN deleted_by TEXT`,
    `ALTER TABLE edge_problem_solutions ADD COLUMN subject_id TEXT NOT NULL DEFAULT 'sub_cpc'`,
    `ALTER TABLE edge_problem_solutions ADD COLUMN content_category TEXT NOT NULL DEFAULT 'problem_solution'`,
    `ALTER TABLE edge_problem_solutions ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE edge_problem_solutions ADD COLUMN deleted_at TEXT`,
    `ALTER TABLE edge_problem_solutions ADD COLUMN deleted_by TEXT`
  ];
  for (const sql of ddl) {
    await db.prepare(sql).run().catch(() => undefined);
  }
  await ensureWrittenVivaTablesD1(db);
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
  const sectionId = String(r.section_id) as ContentSectionId;
  const resolved = resolveEffectiveSubjectAndCategory({
    sectionId,
    subjectId: r.subject_id ? String(r.subject_id) : undefined,
    contentCategory: r.content_category ? String(r.content_category) : undefined
  });
  return {
    id: String(r.id),
    sectionId,
    subjectId: resolved.subjectId,
    contentCategory: resolved.contentCategory,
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
    isDeleted: Number(r.is_deleted || 0) === 1,
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    deletedBy: r.deleted_by ? String(r.deleted_by) : null,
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
  const resolved = resolveEffectiveSubjectAndCategory(m);
  await db
    .prepare(
      `INSERT INTO edge_study_materials (
         id, section_id, subject_id, content_category, chapter_id, topic_id, title_bn, title_en, summary_bn, summary_en,
         content_html, plain_text, blocks_json, source_file_name, page_count, extraction_method,
         ocr_language, average_confidence, low_confidence_pages_json, needs_manual_review,
         approved_by_admin, approved_at, published, pdf_job_id, is_deleted, deleted_at, deleted_by, created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29)
       ON CONFLICT(id) DO UPDATE SET
         section_id = excluded.section_id,
         subject_id = excluded.subject_id,
         content_category = excluded.content_category,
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
         is_deleted = excluded.is_deleted,
         deleted_at = excluded.deleted_at,
         deleted_by = excluded.deleted_by,
         updated_at = excluded.updated_at`
    )
    .bind(
      m.id,
      m.sectionId,
      resolved.subjectId,
      resolved.contentCategory,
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
      m.isDeleted ? 1 : 0,
      m.deletedAt || null,
      m.deletedBy || null,
      m.createdAt,
      m.updatedAt
    )
    .run();
}

async function listDraftingD1(db: D1Database): Promise<DraftingItem[]> {
  await ensureMasterContentTablesD1(db);
  const res = await db
    .prepare(`SELECT * FROM edge_drafting_items ORDER BY updated_at DESC`)
    .all<Record<string, unknown>>();
  return res.results.map(r => {
    const rawSec = String(r.section_id || 'sec_drafting');
    const resolvedSub = r.subject_id
      ? (String(r.subject_id) as CanonicalSubjectId)
      : isCanonicalLawSubjectId(rawSec)
      ? rawSec
      : ('sub_cpc' as CanonicalSubjectId);
    return {
      id: String(r.id),
      sectionId: isCanonicalLawSubjectId(rawSec) ? rawSec : 'sec_drafting',
      subjectId: resolvedSub,
      contentCategory: 'drafting',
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
      isDeleted: Number(r.is_deleted || 0) === 1,
      deletedAt: r.deleted_at ? String(r.deleted_at) : null,
      deletedBy: r.deleted_by ? String(r.deleted_by) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    };
  });
}

async function upsertDraftingD1(db: D1Database, d: DraftingItem): Promise<void> {
  await ensureMasterContentTablesD1(db);
  const subjectId = d.subjectId || (isCanonicalLawSubjectId(d.sectionId) ? d.sectionId : 'sub_cpc');
  await db
    .prepare(
      `INSERT INTO edge_drafting_items (
         id, section_id, subject_id, content_category, chapter_id, topic_id, category, title_bn, title_en, scenario_bn, scenario_en,
         template_text_bn, template_text_en, explanation_bn, explanation_en, statutory_basis, published,
         is_deleted, deleted_at, deleted_by, created_at, updated_at
       ) VALUES (?1, ?2, ?3, 'drafting', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)
       ON CONFLICT(id) DO UPDATE SET
         section_id = excluded.section_id,
         subject_id = excluded.subject_id,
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
         is_deleted = excluded.is_deleted,
         deleted_at = excluded.deleted_at,
         deleted_by = excluded.deleted_by,
         updated_at = excluded.updated_at`
    )
    .bind(
      d.id,
      d.sectionId || 'sec_drafting',
      subjectId,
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
      d.isDeleted ? 1 : 0,
      d.deletedAt || null,
      d.deletedBy || null,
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
  return res.results.map(r => {
    const rawSec = String(r.section_id || 'sec_problem_solution');
    const relSub = r.related_subject_id
      ? (String(r.related_subject_id) as CanonicalSubjectId)
      : undefined;
    const subjectId = r.subject_id
      ? (String(r.subject_id) as CanonicalSubjectId)
      : relSub || (isCanonicalLawSubjectId(rawSec) ? rawSec : 'sub_cpc');
    return {
      id: String(r.id),
      sectionId: isCanonicalLawSubjectId(rawSec) ? rawSec : 'sec_problem_solution',
      subjectId,
      contentCategory: 'problem_solution',
      ...(r.chapter_id ? { chapterId: String(r.chapter_id) } : {}),
      ...(r.topic_id ? { topicId: String(r.topic_id) } : {}),
      ...(relSub ? { relatedSubjectId: relSub } : { relatedSubjectId: subjectId }),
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
      isDeleted: Number(r.is_deleted || 0) === 1,
      deletedAt: r.deleted_at ? String(r.deleted_at) : null,
      deletedBy: r.deleted_by ? String(r.deleted_by) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    };
  });
}

async function upsertProblemSolutionD1(db: D1Database, p: ProblemSolutionItem): Promise<void> {
  await ensureMasterContentTablesD1(db);
  const subjectId =
    p.subjectId ||
    p.relatedSubjectId ||
    (isCanonicalLawSubjectId(p.sectionId) ? p.sectionId : 'sub_cpc');
  await db
    .prepare(
      `INSERT INTO edge_problem_solutions (
         id, section_id, subject_id, content_category, chapter_id, topic_id, related_subject_id, title_bn, title_en, scenario_bn, scenario_en,
         applicable_provisions, reasoning_steps_bn_json, reasoning_steps_en_json, model_answer_bn, model_answer_en,
         explanation_bn, explanation_en, published, is_deleted, deleted_at, deleted_by, created_at, updated_at
       ) VALUES (?1, ?2, ?3, 'problem_solution', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23)
       ON CONFLICT(id) DO UPDATE SET
         section_id = excluded.section_id,
         subject_id = excluded.subject_id,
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
         is_deleted = excluded.is_deleted,
         deleted_at = excluded.deleted_at,
         deleted_by = excluded.deleted_by,
         updated_at = excluded.updated_at`
    )
    .bind(
      p.id,
      p.sectionId || 'sec_problem_solution',
      subjectId,
      p.chapterId || null,
      p.topicId || null,
      p.relatedSubjectId || subjectId,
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
      p.isDeleted ? 1 : 0,
      p.deletedAt || null,
      p.deletedBy || null,
      p.createdAt,
      p.updatedAt
    )
    .run();
}

export async function computeUserSyllabusProgressD1(
  db: D1Database,
  userId: string,
  access?: PackageAccessProfile | null
) {
  const [materials, writtenQuestions, draftingItems, problemSolutions, completions] = await Promise.all([
    listMaterialsD1(db),
    listWrittenQuestionsD1(db),
    listDraftingD1(db),
    listProblemSolutionsD1(db),
    listSyllabusCompletionsByUserD1(db, userId)
  ]);
  const catalog = buildSyllabusCatalogFromEntities({
    materials,
    writtenQuestions,
    draftingItems,
    problemSolutions
  });
  return computeSyllabusProgressDashboard({ catalog, completions, access });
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
    pathname === '/api/syllabus/progress' ||
    pathname === '/api/syllabus/toggle' ||
    pathname === '/api/admin/syllabus/progress' ||
    pathname === '/api/admin/chapters' ||
    pathname.startsWith('/api/admin/chapters/') ||
    pathname === '/api/admin/topics' ||
    pathname.startsWith('/api/admin/topics/') ||
    pathname === '/api/admin/materials' ||
    pathname.startsWith('/api/admin/materials/') ||
    pathname === '/api/admin/drafting' ||
    pathname.startsWith('/api/admin/drafting/') ||
    pathname === '/api/admin/problem-solutions' ||
    pathname.startsWith('/api/admin/problem-solutions/') ||
    pathname.startsWith('/api/admin/csv/') ||
    pathname === '/api/admin/content/trash' ||
    pathname.startsWith('/api/admin/content/trash/');

  if (!isHandledPath) return null;

  // -------------------------------------------------------
  // PUBLIC READ ENDPOINTS (EXCLUDE SOFT-DELETED ITEMS)
  // -------------------------------------------------------
  if (pathname === '/api/sections' && method === 'GET') {
    const [chapters, topics, materials, writtenQs, drafting, problems, vivaQs] = await Promise.all([
      listChaptersD1(db),
      listTopicsD1(db),
      listMaterialsD1(db),
      listWrittenQuestionsD1(db),
      listDraftingD1(db),
      listProblemSolutionsD1(db),
      listVivaQuestionsD1(db)
    ]);

    const activeMaterials = materials.filter(m => !m.isDeleted && m.published && m.approvedByAdmin);
    const activeWritten = writtenQs.filter(w => !w.isDeleted && w.published);
    const activeDrafting = drafting.filter(d => !d.isDeleted && d.published);
    const activeProblems = problems.filter(p => !p.isDeleted && p.published);
    const activeViva = vivaQs.filter(v => !v.isDeleted && v.published);

    const sections = ALL_TOP_LEVEL_SECTIONS.map(sec => ({
      ...sec,
      chapterCount: chapters.filter(c => c.published && c.sectionId === sec.id).length,
      topicCount: topics.filter(t => t.published && t.sectionId === sec.id).length,
      materialCount: activeMaterials.filter(
        m => m.sectionId === sec.id || m.subjectId === sec.id
      ).length
    }));

    const subjectsHierarchy = CANONICAL_LAW_SUBJECT_SECTIONS.map(sec => {
      const subId = sec.id as CanonicalSubjectId;
      return {
        ...sec,
        subjectId: subId,
        categories: {
          dhara: activeMaterials.filter(
            m =>
              resolveEffectiveSubjectAndCategory(m).subjectId === subId &&
              resolveEffectiveSubjectAndCategory(m).contentCategory === 'dhara'
          ).length,
          question_answer:
            activeWritten.filter(w => w.subjectId === subId).length +
            activeMaterials.filter(
              m =>
                resolveEffectiveSubjectAndCategory(m).subjectId === subId &&
                resolveEffectiveSubjectAndCategory(m).contentCategory === 'question_answer'
            ).length,
          drafting: activeDrafting.filter(
            d => resolveEffectiveSubjectAndCategory(d).subjectId === subId
          ).length,
          problem_solution: activeProblems.filter(
            p => resolveEffectiveSubjectAndCategory(p).subjectId === subId
          ).length
        },
        vivaCount: activeViva.filter(v => v.subjectId === subId).length
      };
    });

    return {
      status: 200,
      payload: {
        sections,
        subjectsHierarchy,
        categoriesMeta: CONTENT_CATEGORIES
      }
    };
  }

  if (pathname === '/api/materials' && method === 'GET') {
    const sectionId = (url.searchParams.get('sectionId') || '').trim();
    const subjectId = (url.searchParams.get('subjectId') || '').trim();
    const contentCategory = (url.searchParams.get('contentCategory') || '').trim();
    const chapterId = (url.searchParams.get('chapterId') || '').trim();
    const topicId = (url.searchParams.get('topicId') || '').trim();
    const search = (url.searchParams.get('search') || '').trim().toLowerCase();

    if (sectionId && sectionId !== 'all' && !isContentSectionId(sectionId)) {
      return { status: 400, payload: { error: 'INVALID_SECTION_ID', message: 'Invalid content section.' } };
    }
    if (subjectId && subjectId !== 'all' && !isCanonicalLawSubjectId(subjectId)) {
      return { status: 400, payload: { error: 'INVALID_SUBJECT_ID', message: 'Invalid subjectId.' } };
    }
    if (contentCategory && contentCategory !== 'all' && !isContentCategoryKey(contentCategory)) {
      return { status: 400, payload: { error: 'INVALID_CATEGORY', message: 'Invalid contentCategory.' } };
    }

    const optionalAccess = await resolveRequiredContentAccess(ctx);
    const targetSub =
      subjectId && subjectId !== 'all'
        ? subjectId
        : sectionId && isCanonicalLawSubjectId(sectionId)
        ? sectionId
        : '';
    if (optionalAccess?.accessLevel === 'free' && targetSub && !isSubjectAccessible(optionalAccess, targetSub)) {
      return {
        status: 403,
        payload: {
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(targetSub, 'bn', true)
        }
      };
    }

    const [allChapters, allTopics, allMaterials] = await Promise.all([
      listChaptersD1(db),
      listTopicsD1(db),
      listMaterialsD1(db)
    ]);

    const effectiveSecFilter = subjectId && subjectId !== 'all' ? subjectId : sectionId;

    const chapters = allChapters.filter(
      c => c.published && (!effectiveSecFilter || effectiveSecFilter === 'all' || c.sectionId === effectiveSecFilter)
    );
    const topics = allTopics.filter(
      t =>
        t.published &&
        (!effectiveSecFilter || effectiveSecFilter === 'all' || t.sectionId === effectiveSecFilter) &&
        (!chapterId || t.chapterId === chapterId)
    );
    let materials = allMaterials.filter(m => !m.isDeleted && m.published && m.approvedByAdmin);
    if (optionalAccess?.accessLevel === 'free') {
      materials = materials.filter(m =>
        isSubjectAccessible(optionalAccess, resolveEffectiveSubjectAndCategory(m).subjectId)
      );
    }
    if (sectionId && sectionId !== 'all') {
      materials = materials.filter(m => m.sectionId === sectionId || m.subjectId === sectionId);
    }
    if (subjectId && subjectId !== 'all') {
      materials = materials.filter(m => resolveEffectiveSubjectAndCategory(m).subjectId === subjectId);
    }
    if (contentCategory && contentCategory !== 'all') {
      materials = materials.filter(
        m => resolveEffectiveSubjectAndCategory(m).contentCategory === contentCategory
      );
    }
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
      const optionalAccess = await resolveRequiredContentAccess(ctx);
      const mats = await listMaterialsD1(db);
      const item = mats.find(m => m.id === materialId && !m.isDeleted && m.published && m.approvedByAdmin);
      if (!item) {
        return { status: 404, payload: { error: 'MATERIAL_NOT_FOUND', message: 'Study material not found.' } };
      }
      if (optionalAccess?.accessLevel === 'free') {
        const effSub = resolveEffectiveSubjectAndCategory(item).subjectId;
        if (!isSubjectAccessible(optionalAccess, effSub)) {
          return {
            status: 403,
            payload: {
              error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
              message: getSubjectAccessDenialMessage(effSub, 'bn', true)
            }
          };
        }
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
    const subjectId = (url.searchParams.get('subjectId') || '').trim();
    const search = (url.searchParams.get('search') || '').trim().toLowerCase();
    const optionalAccess = await resolveRequiredContentAccess(ctx);
    if (optionalAccess?.accessLevel === 'free' && subjectId && subjectId !== 'all' && !isSubjectAccessible(optionalAccess, subjectId)) {
      return {
        status: 403,
        payload: {
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(subjectId, 'bn', true)
        }
      };
    }
    let items = (await listDraftingD1(db)).filter(d => !d.isDeleted && d.published);
    if (optionalAccess?.accessLevel === 'free') {
      items = items.filter(d => isSubjectAccessible(optionalAccess, resolveEffectiveSubjectAndCategory(d).subjectId));
    }
    if (subjectId && subjectId !== 'all') {
      items = items.filter(d => resolveEffectiveSubjectAndCategory(d).subjectId === subjectId);
    }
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
    const related = (url.searchParams.get('relatedSubjectId') || url.searchParams.get('subjectId') || '').trim();
    const search = (url.searchParams.get('search') || '').trim().toLowerCase();
    const optionalAccess = await resolveRequiredContentAccess(ctx);
    if (optionalAccess?.accessLevel === 'free' && related && related !== 'all' && !isSubjectAccessible(optionalAccess, related)) {
      return {
        status: 403,
        payload: {
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(related, 'bn', true)
        }
      };
    }
    let items = (await listProblemSolutionsD1(db)).filter(p => !p.isDeleted && p.published);
    if (optionalAccess?.accessLevel === 'free') {
      items = items.filter(p => isSubjectAccessible(optionalAccess, p.relatedSubjectId || resolveEffectiveSubjectAndCategory(p).subjectId));
    }
    if (related && related !== 'all') {
      items = items.filter(
        p => p.relatedSubjectId === related || resolveEffectiveSubjectAndCategory(p).subjectId === related
      );
    }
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
  // STUDENT SYLLABUS PROGRESS & COMPLETION TRACKING
  // -------------------------------------------------------
  if (pathname === '/api/syllabus/progress' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    const requestedUid = (url.searchParams.get('userId') || '').trim();
    if (requestedUid && requestedUid !== authUser.uid) {
      return {
        status: 403,
        payload: { error: 'FORBIDDEN', message: 'Cannot access another student syllabus progress.' }
      };
    }
    const userClient = firestoreClient.withToken(authUser.idToken);
    const { access } = await resolveUserPackageAccessKeyless(
      db,
      userClient,
      authUser,
      env,
      nowMs
    );
    const dashboard = await computeUserSyllabusProgressD1(db, authUser.uid, access);
    return { status: 200, payload: { dashboard } };
  }

  if (pathname === '/api/syllabus/toggle' && method === 'POST') {
    const authUser = await authenticateFirebaseRequest(request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    const body = await parseBody(request);
    const entityType = typeof body.entityType === 'string' ? body.entityType.trim() : '';
    const entityId = typeof body.entityId === 'string' ? body.entityId.trim() : '';
    const completed = body.completed === true;

    if (!isSyllabusEntityType(entityType) || !entityId) {
      return {
        status: 400,
        payload: { error: 'INVALID_REQUEST', message: 'Valid entityType and entityId are required.' }
      };
    }

    const [materials, writtenQuestions, draftingItems, problemSolutions] = await Promise.all([
      listMaterialsD1(db),
      listWrittenQuestionsD1(db),
      listDraftingD1(db),
      listProblemSolutionsD1(db)
    ]);
    const catalog = buildSyllabusCatalogFromEntities({
      materials,
      writtenQuestions,
      draftingItems,
      problemSolutions
    });
    const item = catalog.find(entry => entry.entityType === entityType && entry.entityId === entityId);
    if (!item) {
      return {
        status: 404,
        payload: { error: 'CONTENT_NOT_FOUND', message: 'Syllabus content item not found.' }
      };
    }

    let callerAccess: PackageAccessProfile | null = null;
    if (!isOwnerUser(authUser, env)) {
      const userClient = firestoreClient.withToken(authUser.idToken);
      const { access, subCheck } = await resolveUserPackageAccessKeyless(
        db,
        userClient,
        authUser,
        env,
        nowMs
      );
      callerAccess = access;
      if (!access.hasActiveAccess) {
        return {
          status: 403,
          payload: {
            error: 'SUBSCRIPTION_REQUIRED',
            message: getPackageAccessDenialMessage('subjectPractice', 'bn', subCheck.active)
          }
        };
      }
      if (access.accessLevel === 'free' && !isSubjectAccessible(access, item.subjectId)) {
        return {
          status: 403,
          payload: {
            error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
            message: getSubjectAccessDenialMessage(item.subjectId, 'bn', true)
          }
        };
      }
    }

    const nowIso = new Date(nowMs).toISOString();
    const record = {
      userId: authUser.uid,
      itemKey: buildSyllabusItemKey(entityType, entityId),
      entityType,
      entityId,
      subjectId: item.subjectId,
      contentCategory: item.contentCategory,
      completed,
      completedAt: completed ? nowIso : '',
      updatedAt: nowIso
    };
    await upsertSyllabusCompletionD1(db, record);

    const completions = await listSyllabusCompletionsByUserD1(db, authUser.uid);
    const dashboard = computeSyllabusProgressDashboard({
      catalog,
      completions,
      access: callerAccess
    });
    return {
      status: 200,
      payload: {
        success: true,
        record,
        dashboard
      }
    };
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
    const sub = (url.searchParams.get('subjectId') || '').trim();
    const cat = (url.searchParams.get('contentCategory') || '').trim();
    const includeDeleted = url.searchParams.get('includeDeleted') === '1';

    let materials = await listMaterialsD1(db);
    if (!includeDeleted) materials = materials.filter(m => !m.isDeleted);
    if (sec && sec !== 'all') materials = materials.filter(m => m.sectionId === sec || m.subjectId === sec);
    if (sub && sub !== 'all') {
      materials = materials.filter(m => resolveEffectiveSubjectAndCategory(m).subjectId === sub);
    }
    if (cat && cat !== 'all') {
      materials = materials.filter(m => resolveEffectiveSubjectAndCategory(m).contentCategory === cat);
    }
    return { status: 200, payload: { materials } };
  }

  if (pathname === '/api/admin/materials' && method === 'POST') {
    const body = await parseBody(request);
    const sectionId = String(body.subjectId || body.sectionId || '').trim();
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
    const approvedByAdmin = body.approvedByAdmin !== undefined ? Boolean(body.approvedByAdmin) : body.published !== false;
    const published = approvedByAdmin && body.published !== false;

    const rawCategory = String(body.contentCategory || existing?.contentCategory || 'dhara').trim();
    const contentCategory: ContentCategoryKey = isContentCategoryKey(rawCategory) ? rawCategory : 'dhara';
    const subjectId: CanonicalSubjectId = isCanonicalLawSubjectId(sectionId)
      ? sectionId
      : existing?.subjectId || 'sub_cpc';

    const material: StudyMaterial = {
      id,
      sectionId,
      subjectId,
      contentCategory,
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
      averageConfidence: existing?.averageConfidence ?? 100,
      lowConfidencePages: body.needsManualReview === false ? [] : existing?.lowConfidencePages || [],
      needsManualReview: body.needsManualReview !== undefined ? Boolean(body.needsManualReview) : false,
      approvedByAdmin,
      ...(approvedByAdmin ? { approvedAt: existing?.approvedAt || nowIso } : {}),
      published,
      isDeleted: false,
      deletedAt: null,
      deletedBy: null,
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
    return { status: 200, payload: { success: true, material: updated } };
  }

  if (pathname.startsWith('/api/admin/materials/') && method === 'DELETE') {
    const id = decodeURIComponent(pathname.slice('/api/admin/materials/'.length));
    const permanent = url.searchParams.get('permanent') === 'true';
    const existing = (await listMaterialsD1(db)).find(m => m.id === id);
    if (!existing) {
      return { status: 404, payload: { error: 'NOT_FOUND', message: 'Material not found.' } };
    }
    const nowIso = new Date(nowMs).toISOString();
    if (permanent) {
      await db.prepare(`DELETE FROM edge_study_materials WHERE id = ?1`).bind(id).run();
      await ownerClient.deleteDocument('studyMaterials', id).catch(() => undefined);
    } else {
      const softDeleted: StudyMaterial = {
        ...existing,
        isDeleted: true,
        deletedAt: nowIso,
        deletedBy: authUser.uid,
        updatedAt: nowIso
      };
      await upsertMaterialD1(db, softDeleted);
      await ownerClient.setDocument('studyMaterials', id, softDeleted as unknown as Record<string, unknown>).catch(() => undefined);
    }
    const audit: ContentTrashAuditEntry = {
      id: `tr_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      entityType: 'study_material',
      entityId: existing.id,
      subjectId: resolveEffectiveSubjectAndCategory(existing).subjectId,
      contentCategory: resolveEffectiveSubjectAndCategory(existing).contentCategory,
      titlePreview: existing.titleBn.slice(0, 120),
      action: permanent ? 'PERMANENT_DELETE' : 'SOFT_DELETE',
      actorUid: authUser.uid,
      actorEmail: authUser.email || '',
      timestamp: nowIso
    };
    await recordContentTrashAuditD1(db, audit);
    await ownerClient.setDocument('contentTrashAudit', audit.id, audit as unknown as Record<string, unknown>).catch(() => undefined);
    return { status: 200, payload: { success: true, deleted: true, softDeleted: !permanent } };
  }

  if (pathname === '/api/admin/drafting' && method === 'GET') {
    const sub = (url.searchParams.get('subjectId') || '').trim();
    const includeDeleted = url.searchParams.get('includeDeleted') === '1';
    let items = await listDraftingD1(db);
    if (!includeDeleted) items = items.filter(d => !d.isDeleted);
    if (sub && sub !== 'all') items = items.filter(d => resolveEffectiveSubjectAndCategory(d).subjectId === sub);
    return { status: 200, payload: { items } };
  }

  if (pathname === '/api/admin/drafting' && method === 'POST') {
    const body = await parseBody(request);
    const category = String(body.category || 'plaint').trim() as DraftingItem['category'];
    const titleBn = String(body.titleBn || body.titleEn || '').trim().slice(0, 200);
    const templateTextBn = String(body.templateTextBn || body.templateTextEn || '').trim();
    if (!titleBn || !templateTextBn) {
      return { status: 400, payload: { error: 'INVALID_DRAFTING_ITEM', message: 'Title and template text are required.' } };
    }
    const rawSub = String(body.subjectId || body.sectionId || '').trim();
    const subjectId: CanonicalSubjectId = isCanonicalLawSubjectId(rawSub) ? rawSub : 'sub_cpc';
    const nowIso = new Date(nowMs).toISOString();
    const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim().slice(0, 128) : `draft_${nowMs}`;
    const existing = (await listDraftingD1(db)).find(d => d.id === id);
    const item: DraftingItem = {
      id,
      sectionId: isCanonicalLawSubjectId(rawSub) ? rawSub : 'sec_drafting',
      subjectId,
      contentCategory: 'drafting',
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
      isDeleted: false,
      deletedAt: null,
      deletedBy: null,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso
    };
    await upsertDraftingD1(db, item);
    await ownerClient.setDocument('draftingItems', item.id, item as unknown as Record<string, unknown>).catch(() => undefined);
    return { status: 200, payload: { success: true, item } };
  }

  if (pathname.startsWith('/api/admin/drafting/') && method === 'DELETE') {
    const id = decodeURIComponent(pathname.slice('/api/admin/drafting/'.length));
    const permanent = url.searchParams.get('permanent') === 'true';
    const existing = (await listDraftingD1(db)).find(d => d.id === id);
    if (!existing) {
      return { status: 404, payload: { error: 'NOT_FOUND', message: 'Drafting item not found.' } };
    }
    const nowIso = new Date(nowMs).toISOString();
    if (permanent) {
      await db.prepare(`DELETE FROM edge_drafting_items WHERE id = ?1`).bind(id).run();
      await ownerClient.deleteDocument('draftingItems', id).catch(() => undefined);
    } else {
      const softDeleted: DraftingItem = {
        ...existing,
        isDeleted: true,
        deletedAt: nowIso,
        deletedBy: authUser.uid,
        updatedAt: nowIso
      };
      await upsertDraftingD1(db, softDeleted);
      await ownerClient.setDocument('draftingItems', id, softDeleted as unknown as Record<string, unknown>).catch(() => undefined);
    }
    const audit: ContentTrashAuditEntry = {
      id: `tr_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      entityType: 'drafting_item',
      entityId: existing.id,
      subjectId: resolveEffectiveSubjectAndCategory(existing).subjectId,
      contentCategory: 'drafting',
      titlePreview: existing.titleBn.slice(0, 120),
      action: permanent ? 'PERMANENT_DELETE' : 'SOFT_DELETE',
      actorUid: authUser.uid,
      actorEmail: authUser.email || '',
      timestamp: nowIso
    };
    await recordContentTrashAuditD1(db, audit);
    await ownerClient.setDocument('contentTrashAudit', audit.id, audit as unknown as Record<string, unknown>).catch(() => undefined);
    return { status: 200, payload: { success: true, deleted: true, softDeleted: !permanent } };
  }

  if (pathname === '/api/admin/problem-solutions' && method === 'GET') {
    const sub = (url.searchParams.get('subjectId') || '').trim();
    const includeDeleted = url.searchParams.get('includeDeleted') === '1';
    let items = await listProblemSolutionsD1(db);
    if (!includeDeleted) items = items.filter(p => !p.isDeleted);
    if (sub && sub !== 'all') items = items.filter(p => resolveEffectiveSubjectAndCategory(p).subjectId === sub);
    return { status: 200, payload: { items } };
  }

  if (pathname === '/api/admin/problem-solutions' && method === 'POST') {
    const body = await parseBody(request);
    const titleBn = String(body.titleBn || body.titleEn || '').trim().slice(0, 200);
    const scenarioBn = String(body.scenarioBn || body.scenarioEn || '').trim();
    const modelAnswerBn = String(body.modelAnswerBn || body.modelAnswerEn || '').trim();
    if (!titleBn || !scenarioBn || !modelAnswerBn) {
      return { status: 400, payload: { error: 'INVALID_PROBLEM_SOLUTION', message: 'Title, scenario, and model answer are required.' } };
    }
    const relatedSub = typeof body.relatedSubjectId === 'string' && body.relatedSubjectId.trim()
      ? body.relatedSubjectId.trim()
      : typeof body.subjectId === 'string' && body.subjectId.trim()
      ? body.subjectId.trim()
      : undefined;
    if (relatedSub && !isCanonicalLawSubjectId(relatedSub)) {
      return { status: 400, payload: { error: 'INVALID_SUBJECT_ID', message: 'Invalid relatedSubjectId.' } };
    }
    const subjectId: CanonicalSubjectId = (relatedSub as CanonicalSubjectId) || 'sub_cpc';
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
      sectionId: relatedSub ? (relatedSub as CanonicalSubjectId) : 'sec_problem_solution',
      subjectId,
      contentCategory: 'problem_solution',
      chapterId: typeof body.chapterId === 'string' && body.chapterId.trim() ? body.chapterId.trim() : undefined,
      topicId: typeof body.topicId === 'string' && body.topicId.trim() ? body.topicId.trim() : undefined,
      relatedSubjectId: subjectId,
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
      isDeleted: false,
      deletedAt: null,
      deletedBy: null,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso
    };
    await upsertProblemSolutionD1(db, item);
    await ownerClient.setDocument('problemSolutions', item.id, item as unknown as Record<string, unknown>).catch(() => undefined);
    return { status: 200, payload: { success: true, item } };
  }

  if (pathname.startsWith('/api/admin/problem-solutions/') && method === 'DELETE') {
    const id = decodeURIComponent(pathname.slice('/api/admin/problem-solutions/'.length));
    const permanent = url.searchParams.get('permanent') === 'true';
    const existing = (await listProblemSolutionsD1(db)).find(p => p.id === id);
    if (!existing) {
      return { status: 404, payload: { error: 'NOT_FOUND', message: 'Problem solution not found.' } };
    }
    const nowIso = new Date(nowMs).toISOString();
    if (permanent) {
      await db.prepare(`DELETE FROM edge_problem_solutions WHERE id = ?1`).bind(id).run();
      await ownerClient.deleteDocument('problemSolutions', id).catch(() => undefined);
    } else {
      const softDeleted: ProblemSolutionItem = {
        ...existing,
        isDeleted: true,
        deletedAt: nowIso,
        deletedBy: authUser.uid,
        updatedAt: nowIso
      };
      await upsertProblemSolutionD1(db, softDeleted);
      await ownerClient.setDocument('problemSolutions', id, softDeleted as unknown as Record<string, unknown>).catch(() => undefined);
    }
    const audit: ContentTrashAuditEntry = {
      id: `tr_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      entityType: 'problem_solution',
      entityId: existing.id,
      subjectId: resolveEffectiveSubjectAndCategory(existing).subjectId,
      contentCategory: 'problem_solution',
      titlePreview: existing.titleBn.slice(0, 120),
      action: permanent ? 'PERMANENT_DELETE' : 'SOFT_DELETE',
      actorUid: authUser.uid,
      actorEmail: authUser.email || '',
      timestamp: nowIso
    };
    await recordContentTrashAuditD1(db, audit);
    await ownerClient.setDocument('contentTrashAudit', audit.id, audit as unknown as Record<string, unknown>).catch(() => undefined);
    return { status: 200, payload: { success: true, deleted: true, softDeleted: !permanent } };
  }

  // -------------------------------------------------------
  // SOFT-DELETE TRASH / RESTORE / BULK PERMANENT DELETE + AUDIT
  // (Strictly isolated from question_bank_cache & previous_year_questions_cache)
  // -------------------------------------------------------
  if (pathname === '/api/admin/content/trash' && method === 'GET') {
    await ensureMasterContentTablesD1(db);
    const [materials, drafting, problems, writtenQs, vivaQs, auditRes] = await Promise.all([
      listMaterialsD1(db),
      listDraftingD1(db),
      listProblemSolutionsD1(db),
      listWrittenQuestionsD1(db),
      listVivaQuestionsD1(db),
      db.prepare(`SELECT * FROM edge_content_trash_audit ORDER BY timestamp DESC LIMIT 100`).all<Record<string, unknown>>()
    ]);

    const trashedItems = [
      ...materials
        .filter(m => m.isDeleted)
        .map(m => ({
          entityType: 'study_material' as TrashEntityType,
          entityId: m.id,
          subjectId: resolveEffectiveSubjectAndCategory(m).subjectId,
          contentCategory: resolveEffectiveSubjectAndCategory(m).contentCategory,
          titleBn: m.titleBn,
          titleEn: m.titleEn,
          deletedAt: m.deletedAt || m.updatedAt,
          deletedBy: m.deletedBy || ''
        })),
      ...drafting
        .filter(d => d.isDeleted)
        .map(d => ({
          entityType: 'drafting_item' as TrashEntityType,
          entityId: d.id,
          subjectId: resolveEffectiveSubjectAndCategory(d).subjectId,
          contentCategory: 'drafting' as ContentCategoryKey,
          titleBn: d.titleBn,
          titleEn: d.titleEn,
          deletedAt: d.deletedAt || d.updatedAt,
          deletedBy: d.deletedBy || ''
        })),
      ...problems
        .filter(p => p.isDeleted)
        .map(p => ({
          entityType: 'problem_solution' as TrashEntityType,
          entityId: p.id,
          subjectId: resolveEffectiveSubjectAndCategory(p).subjectId,
          contentCategory: 'problem_solution' as ContentCategoryKey,
          titleBn: p.titleBn,
          titleEn: p.titleEn,
          deletedAt: p.deletedAt || p.updatedAt,
          deletedBy: p.deletedBy || ''
        })),
      ...writtenQs
        .filter(w => w.isDeleted)
        .map(w => ({
          entityType: 'written_question' as TrashEntityType,
          entityId: w.id,
          subjectId: w.subjectId,
          contentCategory: w.contentCategory,
          titleBn: w.titleBn,
          titleEn: w.titleEn,
          deletedAt: w.deletedAt || w.updatedAt,
          deletedBy: w.deletedBy || ''
        })),
      ...vivaQs
        .filter(v => v.isDeleted)
        .map(v => ({
          entityType: 'viva_question' as TrashEntityType,
          entityId: v.id,
          subjectId: v.subjectId,
          contentCategory: v.contentCategory,
          titleBn: v.questionBn,
          titleEn: v.questionEn,
          deletedAt: v.deletedAt || v.updatedAt,
          deletedBy: v.deletedBy || ''
        }))
    ].sort((a, b) => Date.parse(b.deletedAt || '') - Date.parse(a.deletedAt || ''));

    const auditLogs: ContentTrashAuditEntry[] = auditRes.results.map(r => ({
      id: String(r.id),
      entityType: String(r.entity_type) as TrashEntityType,
      entityId: String(r.entity_id),
      ...(r.subject_id ? { subjectId: String(r.subject_id) as CanonicalSubjectId } : {}),
      ...(r.content_category ? { contentCategory: String(r.content_category) as ContentCategoryKey } : {}),
      titlePreview: String(r.title_preview || ''),
      action: String(r.action) as ContentTrashAuditEntry['action'],
      actorUid: String(r.actor_uid),
      actorEmail: String(r.actor_email || ''),
      ...(r.reason ? { reason: String(r.reason) } : {}),
      timestamp: String(r.timestamp)
    }));

    return { status: 200, payload: { items: trashedItems, auditLogs } };
  }

  if (
    (pathname === '/api/admin/content/trash/soft-delete' ||
      pathname === '/api/admin/content/trash/restore' ||
      pathname === '/api/admin/content/trash/permanent-delete') &&
    method === 'POST'
  ) {
    await ensureMasterContentTablesD1(db);
    const body = await parseBody(request);
    const rawItems = Array.isArray(body.items) ? body.items : [];
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : undefined;
    if (rawItems.length === 0) {
      return { status: 400, payload: { error: 'EMPTY_SELECTION', message: 'Select at least one content item.' } };
    }

    const mode: 'SOFT_DELETE' | 'RESTORE' | 'PERMANENT_DELETE' = pathname.endsWith('/soft-delete')
      ? 'SOFT_DELETE'
      : pathname.endsWith('/restore')
      ? 'RESTORE'
      : 'PERMANENT_DELETE';

    const nowIso = new Date(nowMs).toISOString();
    let processedCount = 0;

    const [materials, drafting, problems, writtenQs, vivaQs] = await Promise.all([
      listMaterialsD1(db),
      listDraftingD1(db),
      listProblemSolutionsD1(db),
      listWrittenQuestionsD1(db),
      listVivaQuestionsD1(db)
    ]);

    for (let i = 0; i < rawItems.length; i += 1) {
      const entry = rawItems[i] as { entityType?: string; entityId?: string };
      const entityType = String(entry?.entityType || '').trim() as TrashEntityType;
      const entityId = String(entry?.entityId || '').trim();
      if (!entityId) continue;

      let titlePreview = '';
      let subjectId: CanonicalSubjectId | undefined;
      let contentCategory: ContentCategoryKey | undefined;
      let matched = false;

      if (entityType === 'study_material') {
        const m = materials.find(x => x.id === entityId);
        if (m) {
          matched = true;
          titlePreview = m.titleBn.slice(0, 120);
          ({ subjectId, contentCategory } = resolveEffectiveSubjectAndCategory(m));
          if (mode === 'PERMANENT_DELETE') {
            await db.prepare(`DELETE FROM edge_study_materials WHERE id = ?1`).bind(entityId).run();
            await ownerClient.deleteDocument('studyMaterials', entityId).catch(() => undefined);
          } else {
            const next: StudyMaterial = {
              ...m,
              isDeleted: mode === 'SOFT_DELETE',
              deletedAt: mode === 'SOFT_DELETE' ? nowIso : null,
              deletedBy: mode === 'SOFT_DELETE' ? authUser.uid : null,
              updatedAt: nowIso
            };
            await upsertMaterialD1(db, next);
            await ownerClient.setDocument('studyMaterials', entityId, next as unknown as Record<string, unknown>).catch(() => undefined);
          }
        }
      } else if (entityType === 'drafting_item') {
        const d = drafting.find(x => x.id === entityId);
        if (d) {
          matched = true;
          titlePreview = d.titleBn.slice(0, 120);
          ({ subjectId, contentCategory } = resolveEffectiveSubjectAndCategory(d));
          if (mode === 'PERMANENT_DELETE') {
            await db.prepare(`DELETE FROM edge_drafting_items WHERE id = ?1`).bind(entityId).run();
            await ownerClient.deleteDocument('draftingItems', entityId).catch(() => undefined);
          } else {
            const next: DraftingItem = {
              ...d,
              isDeleted: mode === 'SOFT_DELETE',
              deletedAt: mode === 'SOFT_DELETE' ? nowIso : null,
              deletedBy: mode === 'SOFT_DELETE' ? authUser.uid : null,
              updatedAt: nowIso
            };
            await upsertDraftingD1(db, next);
            await ownerClient.setDocument('draftingItems', entityId, next as unknown as Record<string, unknown>).catch(() => undefined);
          }
        }
      } else if (entityType === 'problem_solution') {
        const p = problems.find(x => x.id === entityId);
        if (p) {
          matched = true;
          titlePreview = p.titleBn.slice(0, 120);
          ({ subjectId, contentCategory } = resolveEffectiveSubjectAndCategory(p));
          if (mode === 'PERMANENT_DELETE') {
            await db.prepare(`DELETE FROM edge_problem_solutions WHERE id = ?1`).bind(entityId).run();
            await ownerClient.deleteDocument('problemSolutions', entityId).catch(() => undefined);
          } else {
            const next: ProblemSolutionItem = {
              ...p,
              isDeleted: mode === 'SOFT_DELETE',
              deletedAt: mode === 'SOFT_DELETE' ? nowIso : null,
              deletedBy: mode === 'SOFT_DELETE' ? authUser.uid : null,
              updatedAt: nowIso
            };
            await upsertProblemSolutionD1(db, next);
            await ownerClient.setDocument('problemSolutions', entityId, next as unknown as Record<string, unknown>).catch(() => undefined);
          }
        }
      } else if (entityType === 'written_question') {
        const w = writtenQs.find(x => x.id === entityId);
        if (w) {
          matched = true;
          titlePreview = w.titleBn.slice(0, 120);
          subjectId = w.subjectId;
          contentCategory = w.contentCategory;
          if (mode === 'PERMANENT_DELETE') {
            await db.prepare(`DELETE FROM edge_written_questions WHERE id = ?1`).bind(entityId).run();
            await ownerClient.deleteDocument('writtenQuestions', entityId).catch(() => undefined);
          } else {
            const next: WrittenQuestion = {
              ...w,
              isDeleted: mode === 'SOFT_DELETE',
              deletedAt: mode === 'SOFT_DELETE' ? nowIso : null,
              deletedBy: mode === 'SOFT_DELETE' ? authUser.uid : null,
              updatedAt: nowIso
            };
            await upsertWrittenQuestionD1(db, next);
            await ownerClient.setDocument('writtenQuestions', entityId, next as unknown as Record<string, unknown>).catch(() => undefined);
          }
        }
      } else if (entityType === 'viva_question') {
        const v = vivaQs.find(x => x.id === entityId);
        if (v) {
          matched = true;
          titlePreview = v.questionBn.slice(0, 120);
          subjectId = v.subjectId;
          contentCategory = v.contentCategory;
          if (mode === 'PERMANENT_DELETE') {
            await db.prepare(`DELETE FROM edge_viva_questions WHERE id = ?1`).bind(entityId).run();
            await ownerClient.deleteDocument('vivaQuestions', entityId).catch(() => undefined);
          } else {
            const next: VivaQuestion = {
              ...v,
              isDeleted: mode === 'SOFT_DELETE',
              deletedAt: mode === 'SOFT_DELETE' ? nowIso : null,
              deletedBy: mode === 'SOFT_DELETE' ? authUser.uid : null,
              updatedAt: nowIso
            };
            await upsertVivaQuestionD1(db, next);
            await ownerClient.setDocument('vivaQuestions', entityId, next as unknown as Record<string, unknown>).catch(() => undefined);
          }
        }
      }

      if (matched) {
        processedCount += 1;
        const audit: ContentTrashAuditEntry = {
          id: `tr_${nowMs}_${i}_${Math.random().toString(36).slice(2, 5)}`,
          entityType,
          entityId,
          subjectId,
          contentCategory,
          titlePreview,
          action: mode,
          actorUid: authUser.uid,
          actorEmail: authUser.email || '',
          reason,
          timestamp: nowIso
        };
        await recordContentTrashAuditD1(db, audit);
        await ownerClient.setDocument('contentTrashAudit', audit.id, audit as unknown as Record<string, unknown>).catch(() => undefined);
      }
    }

    return { status: 200, payload: { success: true, action: mode, processedCount } };
  }

  // -------------------------------------------------------
  // PURE CSV TEMPLATES, PREVIEW, IMPORT & EXPORT
  // -------------------------------------------------------
  if (pathname === '/api/admin/csv/template' && method === 'GET') {
    const targetType = String(url.searchParams.get('targetType') || 'dhara').trim() as CsvImportTargetType;
    const rawSec = String(url.searchParams.get('sectionId') || 'sub_cpc').trim();
    const sectionId: ContentSectionId = isContentSectionId(rawSec) ? rawSec : 'sub_cpc';
    return { status: 200, payload: { template: getCsvSampleTemplate(targetType, sectionId) } };
  }

  if (pathname === '/api/admin/csv/export' && method === 'GET') {
    const targetType = String(url.searchParams.get('targetType') || 'dhara').trim() as CsvImportTargetType;
    const subjectId = (url.searchParams.get('subjectId') || '').trim();
    const contentCategory = (url.searchParams.get('contentCategory') || '').trim();

    if (targetType === 'dhara' || targetType === 'study_materials') {
      let mats = (await listMaterialsD1(db)).filter(m => !m.isDeleted);
      if (subjectId && subjectId !== 'all') {
        mats = mats.filter(m => resolveEffectiveSubjectAndCategory(m).subjectId === subjectId);
      }
      if (contentCategory && contentCategory !== 'all') {
        mats = mats.filter(m => resolveEffectiveSubjectAndCategory(m).contentCategory === contentCategory);
      }
      const headers = ['subjectId', 'contentCategory', 'titleBn', 'titleEn', 'summaryBn', 'summaryEn', 'contentText', 'published'];
      const rows = mats.map(m => {
        const eff = resolveEffectiveSubjectAndCategory(m);
        return [eff.subjectId, eff.contentCategory, m.titleBn, m.titleEn, m.summaryBn || '', m.summaryEn || '', m.plainText, String(m.published)];
      });
      return {
        status: 200,
        payload: {
          success: true,
          fileName: targetType === 'dhara' ? '01_Dhara_export.csv' : 'study_materials_export.csv',
          totalRows: rows.length,
          csvContent: buildCsvExport(headers, rows)
        }
      };
    }

    if (targetType === 'question_answer' || targetType === 'written_questions') {
      let qs = (await listWrittenQuestionsD1(db)).filter(w => !w.isDeleted);
      if (subjectId && subjectId !== 'all') qs = qs.filter(w => w.subjectId === subjectId);
      if (contentCategory && contentCategory !== 'all') qs = qs.filter(w => w.contentCategory === contentCategory);
      const headers = ['subjectId', 'contentCategory', 'titleBn', 'titleEn', 'promptBn', 'promptEn', 'modelAnswerBn', 'modelAnswerEn', 'statutoryReference', 'maxMarks', 'published'];
      const rows = qs.map(w => [w.subjectId, w.contentCategory, w.titleBn, w.titleEn, w.promptBn, w.promptEn, w.modelAnswerBn, w.modelAnswerEn, w.statutoryReference || '', w.maxMarks, String(w.published)]);
      return {
        status: 200,
        payload: {
          success: true,
          fileName: '02_Question_Answer_export.csv',
          totalRows: rows.length,
          csvContent: buildCsvExport(headers, rows)
        }
      };
    }

    if (targetType === 'drafting' || targetType === 'drafting_items') {
      let ds = (await listDraftingD1(db)).filter(d => !d.isDeleted);
      if (subjectId && subjectId !== 'all') {
        ds = ds.filter(d => resolveEffectiveSubjectAndCategory(d).subjectId === subjectId);
      }
      const headers = ['subjectId', 'contentCategory', 'category', 'titleBn', 'titleEn', 'scenarioBn', 'scenarioEn', 'templateTextBn', 'templateTextEn', 'explanationBn', 'explanationEn', 'statutoryBasis', 'published'];
      const rows = ds.map(d => [resolveEffectiveSubjectAndCategory(d).subjectId, 'drafting', d.category, d.titleBn, d.titleEn, d.scenarioBn || '', d.scenarioEn || '', d.templateTextBn, d.templateTextEn, d.explanationBn, d.explanationEn, d.statutoryBasis || '', String(d.published)]);
      return {
        status: 200,
        payload: {
          success: true,
          fileName: '03_Drafting_export.csv',
          totalRows: rows.length,
          csvContent: buildCsvExport(headers, rows)
        }
      };
    }

    if (targetType === 'problem_solution' || targetType === 'problem_solutions') {
      let ps = (await listProblemSolutionsD1(db)).filter(p => !p.isDeleted);
      if (subjectId && subjectId !== 'all') {
        ps = ps.filter(p => resolveEffectiveSubjectAndCategory(p).subjectId === subjectId);
      }
      const headers = ['subjectId', 'contentCategory', 'relatedSubjectId', 'titleBn', 'titleEn', 'scenarioBn', 'scenarioEn', 'applicableProvisions', 'reasoningStepsBn', 'reasoningStepsEn', 'modelAnswerBn', 'modelAnswerEn', 'explanationBn', 'explanationEn', 'published'];
      const rows = ps.map(p => [resolveEffectiveSubjectAndCategory(p).subjectId, 'problem_solution', p.relatedSubjectId || '', p.titleBn, p.titleEn, p.scenarioBn, p.scenarioEn, p.applicableProvisions, (p.reasoningStepsBn || []).join('|'), (p.reasoningStepsEn || []).join('|'), p.modelAnswerBn, p.modelAnswerEn, p.explanationBn, p.explanationEn, String(p.published)]);
      return {
        status: 200,
        payload: {
          success: true,
          fileName: '04_Problem_Solution_export.csv',
          totalRows: rows.length,
          csvContent: buildCsvExport(headers, rows)
        }
      };
    }

    if (targetType === 'viva_questions') {
      let vs = (await listVivaQuestionsD1(db)).filter(v => !v.isDeleted);
      if (subjectId && subjectId !== 'all') vs = vs.filter(v => v.subjectId === subjectId);
      const headers = ['subjectId', 'contentCategory', 'relatedWrittenId', 'questionBn', 'questionEn', 'modelAnswerBn', 'modelAnswerEn', 'statutoryReference', 'examinerTipBn', 'examinerTipEn', 'published'];
      const rows = vs.map(v => [v.subjectId, v.contentCategory, v.relatedWrittenId || '', v.questionBn, v.questionEn, v.modelAnswerBn, v.modelAnswerEn, v.statutoryReference || '', v.examinerTipBn || '', v.examinerTipEn || '', String(v.published)]);
      return {
        status: 200,
        payload: {
          success: true,
          fileName: 'viva_questions_export.csv',
          totalRows: rows.length,
          csvContent: buildCsvExport(headers, rows)
        }
      };
    }

    return { status: 400, payload: { error: 'UNSUPPORTED_EXPORT_TARGET', message: 'Unsupported CSV export target.' } };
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
    } else if (targetType === 'dhara' || targetType === 'study_materials') {
      (await listMaterialsD1(database))
        .filter(m => !m.isDeleted)
        .forEach(m => fp.add(normalizeText(`mat_${resolveEffectiveSubjectAndCategory(m).subjectId}_${m.titleBn}`)));
    } else if (targetType === 'question_answer' || targetType === 'written_questions') {
      (await listWrittenQuestionsD1(database))
        .filter(w => !w.isDeleted)
        .forEach(w => fp.add(normalizeText(`written_${w.subjectId}_${w.titleBn}`)));
    } else if (targetType === 'viva_questions') {
      (await listVivaQuestionsD1(database))
        .filter(v => !v.isDeleted)
        .forEach(v => fp.add(normalizeText(`viva_${v.subjectId}_${v.questionBn}`)));
    } else if (targetType === 'drafting' || targetType === 'drafting_items') {
      (await listDraftingD1(database))
        .filter(d => !d.isDeleted)
        .forEach(d => fp.add(normalizeText(`draft_${d.category}_${d.titleBn}`)));
    } else if (targetType === 'problem_solution' || targetType === 'problem_solutions') {
      (await listProblemSolutionsD1(database))
        .filter(p => !p.isDeleted)
        .forEach(p => fp.add(normalizeText(`prob_${p.titleBn}_${p.scenarioBn.slice(0, 60)}`)));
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
    const sectionId = String(body.sectionId || 'sub_cpc').trim();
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
    const sectionId = String(body.sectionId || 'sub_cpc').trim();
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
        } else if (targetType === 'dhara' || targetType === 'study_materials') {
          const plain = String(rec.contentText || '');
          const blocks = buildBlocksFromPlainTextLines(plain, 1, 'digital', 100);
          const effSub = (rec.subjectId as CanonicalSubjectId) || 'sub_cpc';
          const mat: StudyMaterial = {
            id: stableHashId('mat', `${effSub}_${rec.titleBn}`, nowMs + idx),
            sectionId: effSub,
            subjectId: effSub,
            contentCategory: (rec.contentCategory as ContentCategoryKey) || 'dhara',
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
            isDeleted: false,
            deletedAt: null,
            deletedBy: null,
            createdAt: nowIso,
            updatedAt: nowIso
          };
          await upsertMaterialD1(db, mat);
          await ownerClient.setDocument('studyMaterials', mat.id, mat as unknown as Record<string, unknown>).catch(() => undefined);
          importedCount += 1;
        } else if (targetType === 'question_answer' || targetType === 'written_questions') {
          const wq: WrittenQuestion = {
            id: stableHashId('wq_csv', `${rec.subjectId}_${rec.titleBn}`, nowMs + idx),
            subjectId: rec.subjectId as CanonicalSubjectId,
            contentCategory: (rec.contentCategory as ContentCategoryKey) || 'question_answer',
            titleBn: String(rec.titleBn),
            titleEn: String(rec.titleEn),
            promptBn: String(rec.promptBn),
            promptEn: String(rec.promptEn),
            modelAnswerBn: String(rec.modelAnswerBn),
            modelAnswerEn: String(rec.modelAnswerEn),
            statutoryReference: String(rec.statutoryReference || ''),
            maxMarks: Number(rec.maxMarks || 15),
            published: Boolean(rec.published),
            isDeleted: false,
            deletedAt: null,
            deletedBy: null,
            createdBy: authUser.email || authUser.uid,
            createdAt: nowIso,
            updatedAt: nowIso
          };
          await upsertWrittenQuestionD1(db, wq);
          await ownerClient.setDocument('writtenQuestions', wq.id, wq as unknown as Record<string, unknown>).catch(() => undefined);
          importedCount += 1;
        } else if (targetType === 'viva_questions') {
          const vq: VivaQuestion = {
            id: stableHashId('vq_csv', `${rec.subjectId}_${rec.questionBn}`, nowMs + idx),
            subjectId: rec.subjectId as CanonicalSubjectId,
            contentCategory: (rec.contentCategory as ContentCategoryKey) || 'question_answer',
            relatedWrittenId: rec.relatedWrittenId ? String(rec.relatedWrittenId) : null,
            questionBn: String(rec.questionBn),
            questionEn: String(rec.questionEn),
            modelAnswerBn: String(rec.modelAnswerBn),
            modelAnswerEn: String(rec.modelAnswerEn),
            statutoryReference: String(rec.statutoryReference || ''),
            examinerTipBn: String(rec.examinerTipBn || ''),
            examinerTipEn: String(rec.examinerTipEn || ''),
            published: Boolean(rec.published),
            isDeleted: false,
            deletedAt: null,
            deletedBy: null,
            createdBy: authUser.email || authUser.uid,
            createdAt: nowIso,
            updatedAt: nowIso
          };
          await upsertVivaQuestionD1(db, vq);
          await ownerClient.setDocument('vivaQuestions', vq.id, vq as unknown as Record<string, unknown>).catch(() => undefined);
          importedCount += 1;
        } else if (targetType === 'drafting' || targetType === 'drafting_items') {
          const effSub = (rec.subjectId as CanonicalSubjectId) || 'sub_cpc';
          const draft: DraftingItem = {
            id: stableHashId('draft', `${rec.category}_${rec.titleBn}`, nowMs + idx),
            sectionId: (rec.sectionId as DraftingItem['sectionId']) || effSub,
            subjectId: effSub,
            contentCategory: 'drafting',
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
            isDeleted: false,
            deletedAt: null,
            deletedBy: null,
            createdAt: nowIso,
            updatedAt: nowIso
          };
          await upsertDraftingD1(db, draft);
          await ownerClient.setDocument('draftingItems', draft.id, draft as unknown as Record<string, unknown>).catch(() => undefined);
          importedCount += 1;
        } else if (targetType === 'problem_solution' || targetType === 'problem_solutions') {
          const effSub = (rec.subjectId as CanonicalSubjectId) || (rec.relatedSubjectId as CanonicalSubjectId) || 'sub_cpc';
          const prob: ProblemSolutionItem = {
            id: stableHashId('prob', `${rec.titleBn}_${idx}`, nowMs + idx),
            sectionId: (rec.sectionId as ProblemSolutionItem['sectionId']) || effSub,
            subjectId: effSub,
            contentCategory: 'problem_solution',
            relatedSubjectId: effSub,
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
            isDeleted: false,
            deletedAt: null,
            deletedBy: null,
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

  if (pathname === '/api/admin/syllabus/progress' && method === 'GET') {
    const authUser = await authenticateFirebaseRequest(request, {
      projectId,
      environment: env.ENVIRONMENT,
      jwksFetcher: ctx.jwksFetcher,
      tokenVerifier: ctx.tokenVerifier,
      nowMs
    });
    assertOwnerAdmin(authUser, env);

    const targetUid = (url.searchParams.get('userId') || '').trim();
    if (!targetUid) {
      return {
        status: 400,
        payload: { error: 'INVALID_REQUEST', message: 'Target userId is required.' }
      };
    }
    const dashboard = await computeUserSyllabusProgressD1(db, targetUid);
    return { status: 200, payload: { userId: targetUid, dashboard } };
  }

  return { status: 404, payload: { error: 'NOT_FOUND', message: 'Content API endpoint not found.' } };
}
