import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import {
  ALL_TOP_LEVEL_SECTIONS,
  isCanonicalLawSubjectId,
  isContentSectionId
} from '../../src/data/contentSections.ts';
import type {
  AuditLog,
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
  ServerQuestion,
  StudyMaterial,
  StudyMaterialBlock
} from '../../src/types/index.ts';
import { normalizeText } from '../../src/utils/csvParser.ts';
import {
  getCsvSampleTemplate,
  previewMasterCsvImport
} from '../../src/utils/masterCsvParser.ts';
import {
  buildBlocksFromPlainTextLines,
  deriveJobStatusFromExtraction,
  extractPdfStudyMaterial,
  renderStudyMaterialBlocksToHtml,
  validateUploadedPdfFile
} from '../services/pdfOcrService.ts';
import {
  getAllQuestionsAuthoritative,
  invalidateQuestionBankCache,
  type MemoryMirror
} from '../services/firestoreBackend.ts';

export interface ContentExpressDeps {
  app: Express;
  db: Firestore;
  mirror: MemoryMirror;
  useFirestore: () => boolean;
  allowMemoryFallback: boolean;
  requireFirebaseAuth: (req: Request, res: Response, next: NextFunction) => void;
  authenticateSession: (req: Request, res: Response, next: NextFunction) => void;
  requireOwnerAdmin: (req: Request, res: Response, next: NextFunction) => void;
  sendRouteError: (
    res: Response,
    routeLabel: string,
    err: unknown,
    fallbackCode?: string,
    fallbackMessage?: string
  ) => Response;
  questionBankCacheTtlMs?: number;
}

interface AuthedReq extends Request {
  authUser?: {
    uid: string;
    email?: string;
    name?: string;
  };
}

/**
 * Strictly strips any internal PDF processing job references or source file hints
 * so students ONLY ever receive web-based HTML/text blocks and NEVER any raw PDF URL.
 */
export function sanitizeStudyMaterialForStudent(m: StudyMaterial): Omit<StudyMaterial, 'pdfJobId'> {
  const { pdfJobId: _omit, ...rest } = m;
  return {
    ...rest,
    blocks: Array.isArray(rest.blocks) ? rest.blocks : [],
    lowConfidencePages: Array.isArray(rest.lowConfidencePages) ? rest.lowConfidencePages : []
  };
}

function stableHashId(prefix: string, raw: string, nowMs: number): string {
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(36);
  return `${prefix}_${hex}_${nowMs.toString(36)}`;
}

async function listCollectionDocs<T extends { id: string }>(
  collectionName: string,
  mirrorList: T[],
  db: Firestore,
  useFs: boolean
): Promise<T[]> {
  if (!useFs) return [...mirrorList];
  const snap = await db.collection(collectionName).get();
  return snap.docs.map(d => ({ ...(d.data() as T), id: d.id }));
}

async function saveCollectionDoc<T extends { id: string }>(
  collectionName: string,
  doc: T,
  mirrorList: T[],
  db: Firestore,
  useFs: boolean
): Promise<void> {
  if (useFs) {
    await db.collection(collectionName).doc(doc.id).set(doc);
  } else {
    const idx = mirrorList.findIndex(item => item.id === doc.id);
    if (idx >= 0) mirrorList[idx] = doc;
    else mirrorList.unshift(doc);
  }
}

async function deleteCollectionDoc<T extends { id: string }>(
  collectionName: string,
  docId: string,
  mirrorList: T[],
  db: Firestore,
  useFs: boolean
): Promise<boolean> {
  if (useFs) {
    const ref = db.collection(collectionName).doc(docId);
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.delete();
    return true;
  }
  const prevLen = mirrorList.length;
  const remaining = mirrorList.filter(item => item.id !== docId);
  mirrorList.length = 0;
  mirrorList.push(...remaining);
  return remaining.length < prevLen;
}

async function appendAuditLog(
  entry: AuditLog,
  mirror: MemoryMirror,
  db: Firestore,
  useFs: boolean
): Promise<void> {
  if (useFs) {
    await db.collection('auditLogs').doc(entry.id).set(entry).catch(() => undefined);
  } else {
    mirror.auditLogs.unshift(entry);
  }
}

export function registerContentRoutes(deps: ContentExpressDeps): void {
  const {
    app,
    db,
    mirror,
    useFirestore,
    allowMemoryFallback,
    requireFirebaseAuth,
    authenticateSession,
    requireOwnerAdmin,
    sendRouteError
  } = deps;

  // ---------------------------------------------------------
  // 1. 9 TOP-LEVEL CONTENT SECTIONS (PUBLIC READ)
  // ---------------------------------------------------------
  app.get('/api/sections', async (_req, res) => {
    try {
      const useFs = useFirestore();
      const [chapters, topics, materials] = await Promise.all([
        listCollectionDocs<ContentChapter>('contentChapters', mirror.contentChapters, db, useFs),
        listCollectionDocs<ContentTopic>('contentTopics', mirror.contentTopics, db, useFs),
        listCollectionDocs<StudyMaterial>('studyMaterials', mirror.studyMaterials, db, useFs)
      ]);
      const publishedMaterials = materials.filter(m => m.published && m.approvedByAdmin);
      const publishedChapters = chapters.filter(c => c.published);
      const publishedTopics = topics.filter(t => t.published);

      const sections = ALL_TOP_LEVEL_SECTIONS.map(sec => ({
        ...sec,
        chapterCount: publishedChapters.filter(c => c.sectionId === sec.id).length,
        topicCount: publishedTopics.filter(t => t.sectionId === sec.id).length,
        materialCount: publishedMaterials.filter(m => m.sectionId === sec.id).length
      }));

      return res.json({ sections });
    } catch (err) {
      return sendRouteError(res, 'GET /api/sections', err);
    }
  });

  // ---------------------------------------------------------
  // 2. STUDY MATERIALS STUDENT READER (STRICTLY WEB HTML/TEXT ONLY)
  // ---------------------------------------------------------
  app.get('/api/materials', async (req: AuthedReq, res) => {
    try {
      const useFs = useFirestore();
      const sectionId = typeof req.query.sectionId === 'string' ? req.query.sectionId.trim() : '';
      const chapterId = typeof req.query.chapterId === 'string' ? req.query.chapterId.trim() : '';
      const topicId = typeof req.query.topicId === 'string' ? req.query.topicId.trim() : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

      if (sectionId && sectionId !== 'all' && !isContentSectionId(sectionId)) {
        return res.status(400).json({ error: 'INVALID_SECTION_ID', message: 'Invalid content section.' });
      }

      const [allChapters, allTopics, allMaterials] = await Promise.all([
        listCollectionDocs<ContentChapter>('contentChapters', mirror.contentChapters, db, useFs),
        listCollectionDocs<ContentTopic>('contentTopics', mirror.contentTopics, db, useFs),
        listCollectionDocs<StudyMaterial>('studyMaterials', mirror.studyMaterials, db, useFs)
      ]);

      const chapters = allChapters
        .filter(c => c.published && (!sectionId || sectionId === 'all' || c.sectionId === sectionId))
        .sort((a, b) => a.displayOrder - b.displayOrder);
      const topics = allTopics
        .filter(
          t =>
            t.published &&
            (!sectionId || sectionId === 'all' || t.sectionId === sectionId) &&
            (!chapterId || t.chapterId === chapterId)
        )
        .sort((a, b) => a.displayOrder - b.displayOrder);

      let materials = allMaterials.filter(m => m.published && m.approvedByAdmin);
      if (sectionId && sectionId !== 'all') {
        materials = materials.filter(m => m.sectionId === sectionId);
      }
      if (chapterId) {
        materials = materials.filter(m => m.chapterId === chapterId);
      }
      if (topicId) {
        materials = materials.filter(m => m.topicId === topicId);
      }
      if (search) {
        materials = materials.filter(
          m =>
            m.titleBn.toLowerCase().includes(search) ||
            m.titleEn.toLowerCase().includes(search) ||
            (m.summaryBn || '').toLowerCase().includes(search) ||
            (m.summaryEn || '').toLowerCase().includes(search) ||
            m.plainText.toLowerCase().includes(search)
        );
      }

      materials.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

      return res.json({
        sections: ALL_TOP_LEVEL_SECTIONS,
        chapters,
        topics,
        materials: materials.map(sanitizeStudyMaterialForStudent)
      });
    } catch (err) {
      return sendRouteError(res, 'GET /api/materials', err);
    }
  });

  app.get('/api/materials/bookmarks/my', requireFirebaseAuth, authenticateSession, async (req: AuthedReq, res) => {
    try {
      const uid = req.authUser!.uid;
      const useFs = useFirestore();
      const [bookmarks, progressList] = await Promise.all([
        listCollectionDocs<MaterialBookmark>('materialBookmarks', mirror.materialBookmarks, db, useFs),
        listCollectionDocs<MaterialReadingProgress & { id: string }>(
          'materialProgress',
          mirror.materialProgress as Array<MaterialReadingProgress & { id: string }>,
          db,
          useFs
        )
      ]);
      return res.json({
        bookmarks: bookmarks.filter(b => b.userId === uid),
        progress: progressList.filter(p => p.userId === uid)
      });
    } catch (err) {
      return sendRouteError(res, 'GET /api/materials/bookmarks/my', err);
    }
  });

  app.get('/api/materials/:id', async (req, res) => {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      const useFs = useFirestore();
      const materials = await listCollectionDocs<StudyMaterial>(
        'studyMaterials',
        mirror.studyMaterials,
        db,
        useFs
      );
      const item = materials.find(m => m.id === id);
      if (!item || !item.published || !item.approvedByAdmin) {
        return res.status(404).json({ error: 'MATERIAL_NOT_FOUND', message: 'Study material not found.' });
      }
      return res.json({ material: sanitizeStudyMaterialForStudent(item) });
    } catch (err) {
      return sendRouteError(res, 'GET /api/materials/:id', err);
    }
  });

  app.post('/api/materials/:id/bookmark', requireFirebaseAuth, authenticateSession, async (req: AuthedReq, res) => {
    try {
      const uid = req.authUser!.uid;
      const materialId = decodeURIComponent(String(req.params.id || '')).trim();
      const useFs = useFirestore();
      const materials = await listCollectionDocs<StudyMaterial>(
        'studyMaterials',
        mirror.studyMaterials,
        db,
        useFs
      );
      const target = materials.find(m => m.id === materialId && m.published && m.approvedByAdmin);
      if (!target) {
        return res.status(404).json({ error: 'MATERIAL_NOT_FOUND', message: 'Study material not found.' });
      }
      const bookmark: MaterialBookmark = {
        id: `${uid}_${materialId}`,
        userId: uid,
        materialId,
        blockId: typeof req.body?.blockId === 'string' ? req.body.blockId.slice(0, 128) : undefined,
        note: typeof req.body?.note === 'string' ? req.body.note.slice(0, 500) : undefined,
        createdAt: new Date().toISOString()
      };
      await saveCollectionDoc('materialBookmarks', bookmark, mirror.materialBookmarks, db, useFs);
      return res.json({ success: true, bookmark });
    } catch (err) {
      return sendRouteError(res, 'POST /api/materials/:id/bookmark', err);
    }
  });

  app.delete('/api/materials/:id/bookmark', requireFirebaseAuth, authenticateSession, async (req: AuthedReq, res) => {
    try {
      const uid = req.authUser!.uid;
      const materialId = decodeURIComponent(String(req.params.id || '')).trim();
      const useFs = useFirestore();
      const deleted = await deleteCollectionDoc(
        'materialBookmarks',
        `${uid}_${materialId}`,
        mirror.materialBookmarks,
        db,
        useFs
      );
      return res.json({ success: true, removed: deleted });
    } catch (err) {
      return sendRouteError(res, 'DELETE /api/materials/:id/bookmark', err);
    }
  });

  app.post('/api/materials/:id/progress', requireFirebaseAuth, authenticateSession, async (req: AuthedReq, res) => {
    try {
      const uid = req.authUser!.uid;
      const materialId = decodeURIComponent(String(req.params.id || '')).trim();
      const useFs = useFirestore();
      const pctRaw = Number(req.body?.progressPercentage ?? 0);
      const progressPercentage = Number.isFinite(pctRaw) ? Math.min(100, Math.max(0, Math.round(pctRaw))) : 0;
      const record: MaterialReadingProgress & { id: string } = {
        id: `${uid}_${materialId}`,
        userId: uid,
        materialId,
        lastBlockId: typeof req.body?.lastBlockId === 'string' ? req.body.lastBlockId.slice(0, 128) : undefined,
        progressPercentage,
        completed: Boolean(req.body?.completed) || progressPercentage >= 100,
        updatedAt: new Date().toISOString()
      };
      if (useFs) {
        await db.collection('materialProgress').doc(record.id).set(record);
      } else {
        const idx = mirror.materialProgress.findIndex(
          p => p.userId === uid && p.materialId === materialId
        );
        if (idx >= 0) mirror.materialProgress[idx] = record;
        else mirror.materialProgress.unshift(record);
      }
      return res.json({ success: true, progress: record });
    } catch (err) {
      return sendRouteError(res, 'POST /api/materials/:id/progress', err);
    }
  });

  // ---------------------------------------------------------
  // 3. DEDICATED DRAFTING & PROBLEM SOLUTION PUBLIC/STUDENT APIS
  // ---------------------------------------------------------
  app.get('/api/drafting', async (req, res) => {
    try {
      const useFs = useFirestore();
      const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
      let items = (
        await listCollectionDocs<DraftingItem>('draftingItems', mirror.draftingItems, db, useFs)
      ).filter(d => d.published);
      if (category && category !== 'all') {
        items = items.filter(d => d.category === category);
      }
      if (search) {
        items = items.filter(
          d =>
            d.titleBn.toLowerCase().includes(search) ||
            d.titleEn.toLowerCase().includes(search) ||
            d.templateTextBn.toLowerCase().includes(search) ||
            d.templateTextEn.toLowerCase().includes(search)
        );
      }
      items.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      return res.json({ items });
    } catch (err) {
      return sendRouteError(res, 'GET /api/drafting', err);
    }
  });

  app.get('/api/problem-solutions', async (req, res) => {
    try {
      const useFs = useFirestore();
      const subjectFilter = typeof req.query.relatedSubjectId === 'string' ? req.query.relatedSubjectId.trim() : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
      let items = (
        await listCollectionDocs<ProblemSolutionItem>('problemSolutions', mirror.problemSolutions, db, useFs)
      ).filter(p => p.published);
      if (subjectFilter && subjectFilter !== 'all') {
        items = items.filter(p => p.relatedSubjectId === subjectFilter);
      }
      if (search) {
        items = items.filter(
          p =>
            p.titleBn.toLowerCase().includes(search) ||
            p.titleEn.toLowerCase().includes(search) ||
            p.scenarioBn.toLowerCase().includes(search) ||
            p.applicableProvisions.toLowerCase().includes(search)
        );
      }
      items.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      return res.json({ items });
    } catch (err) {
      return sendRouteError(res, 'GET /api/problem-solutions', err);
    }
  });

  // ---------------------------------------------------------
  // 4. OWNER ADMIN: TAXONOMY (CHAPTERS & TOPICS ACROSS 9 SECTIONS)
  // ---------------------------------------------------------
  app.get('/api/admin/chapters', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const useFs = useFirestore();
      const sectionId = typeof req.query.sectionId === 'string' ? req.query.sectionId.trim() : '';
      let chapters = await listCollectionDocs<ContentChapter>(
        'contentChapters',
        mirror.contentChapters,
        db,
        useFs
      );
      let topics = await listCollectionDocs<ContentTopic>(
        'contentTopics',
        mirror.contentTopics,
        db,
        useFs
      );
      if (sectionId && sectionId !== 'all') {
        chapters = chapters.filter(c => c.sectionId === sectionId);
        topics = topics.filter(t => t.sectionId === sectionId);
      }
      chapters.sort((a, b) => a.displayOrder - b.displayOrder);
      topics.sort((a, b) => a.displayOrder - b.displayOrder);
      return res.json({ chapters, topics });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/chapters', err);
    }
  });

  app.post('/api/admin/chapters', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthedReq, res) => {
    try {
      const body = req.body || {};
      const sectionId = String(body.sectionId || '').trim();
      const titleBn = String(body.titleBn || body.titleEn || '').trim().slice(0, 200);
      const titleEn = String(body.titleEn || body.titleBn || '').trim().slice(0, 200);
      if (!isContentSectionId(sectionId) || !titleBn) {
        return res.status(400).json({ error: 'INVALID_CHAPTER', message: 'Valid sectionId and chapter title are required.' });
      }
      const useFs = useFirestore();
      const nowIso = new Date().toISOString();
      const id =
        typeof body.id === 'string' && body.id.trim()
          ? body.id.trim().slice(0, 128)
          : `chap_${sectionId}_${Date.now().toString(36)}`;
      const existing = (
        await listCollectionDocs<ContentChapter>('contentChapters', mirror.contentChapters, db, useFs)
      ).find(c => c.id === id);
      const chapter: ContentChapter = {
        id,
        sectionId,
        titleBn,
        titleEn: titleEn || titleBn,
        descriptionBn: typeof body.descriptionBn === 'string' ? body.descriptionBn.trim().slice(0, 500) : undefined,
        descriptionEn: typeof body.descriptionEn === 'string' ? body.descriptionEn.trim().slice(0, 500) : undefined,
        displayOrder: Number.isFinite(Number(body.displayOrder)) ? Math.max(1, Number(body.displayOrder)) : 1,
        published: body.published !== false,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso
      };
      await saveCollectionDoc('contentChapters', chapter, mirror.contentChapters, db, useFs);
      return res.json({ success: true, chapter });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/chapters', err);
    }
  });

  app.delete('/api/admin/chapters/:id', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      const deleted = await deleteCollectionDoc(
        'contentChapters',
        id,
        mirror.contentChapters,
        db,
        useFirestore()
      );
      return res.json({ success: true, deleted });
    } catch (err) {
      return sendRouteError(res, 'DELETE /api/admin/chapters/:id', err);
    }
  });

  app.post('/api/admin/topics', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const body = req.body || {};
      const sectionId = String(body.sectionId || '').trim();
      const chapterId = String(body.chapterId || '').trim();
      const titleBn = String(body.titleBn || body.titleEn || '').trim().slice(0, 200);
      const titleEn = String(body.titleEn || body.titleBn || '').trim().slice(0, 200);
      if (!isContentSectionId(sectionId) || !chapterId || !titleBn) {
        return res.status(400).json({ error: 'INVALID_TOPIC', message: 'Valid sectionId, chapterId, and titleBn are required.' });
      }
      const useFs = useFirestore();
      const nowIso = new Date().toISOString();
      const id =
        typeof body.id === 'string' && body.id.trim()
          ? body.id.trim().slice(0, 128)
          : `topic_${sectionId}_${Date.now().toString(36)}`;
      const existing = (
        await listCollectionDocs<ContentTopic>('contentTopics', mirror.contentTopics, db, useFs)
      ).find(t => t.id === id);
      const topic: ContentTopic = {
        id,
        sectionId,
        chapterId,
        titleBn,
        titleEn: titleEn || titleBn,
        descriptionBn: typeof body.descriptionBn === 'string' ? body.descriptionBn.trim().slice(0, 500) : undefined,
        descriptionEn: typeof body.descriptionEn === 'string' ? body.descriptionEn.trim().slice(0, 500) : undefined,
        displayOrder: Number.isFinite(Number(body.displayOrder)) ? Math.max(1, Number(body.displayOrder)) : 1,
        published: body.published !== false,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso
      };
      await saveCollectionDoc('contentTopics', topic, mirror.contentTopics, db, useFs);
      return res.json({ success: true, topic });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/topics', err);
    }
  });

  app.delete('/api/admin/topics/:id', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      const deleted = await deleteCollectionDoc(
        'contentTopics',
        id,
        mirror.contentTopics,
        db,
        useFirestore()
      );
      return res.json({ success: true, deleted });
    } catch (err) {
      return sendRouteError(res, 'DELETE /api/admin/topics/:id', err);
    }
  });

  // ---------------------------------------------------------
  // 5. OWNER ADMIN: PDF UPLOAD, FAITHFUL DIGITAL/OCR EXTRACTION & APPROVAL
  // ---------------------------------------------------------
  app.get('/api/admin/materials', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const useFs = useFirestore();
      const sectionId = typeof req.query.sectionId === 'string' ? req.query.sectionId.trim() : '';
      let [materials, jobs] = await Promise.all([
        listCollectionDocs<StudyMaterial>('studyMaterials', mirror.studyMaterials, db, useFs),
        listCollectionDocs<PdfProcessingJob>('pdfJobs', mirror.pdfJobs, db, useFs)
      ]);
      if (sectionId && sectionId !== 'all') {
        materials = materials.filter(m => m.sectionId === sectionId);
      }
      materials.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      jobs.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      return res.json({ materials, jobs });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/materials', err);
    }
  });

  app.get('/api/admin/pdf-jobs', requireFirebaseAuth, requireOwnerAdmin, async (_req, res) => {
    try {
      const jobs = await listCollectionDocs<PdfProcessingJob>(
        'pdfJobs',
        mirror.pdfJobs,
        db,
        useFirestore()
      );
      jobs.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      return res.json({ jobs });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/pdf-jobs', err);
    }
  });

  app.post(
    '/api/admin/materials/upload-pdf',
    express.json({ limit: '30mb' }),
    requireFirebaseAuth,
    requireOwnerAdmin,
    async (req: AuthedReq, res) => {
      const useFs = useFirestore();
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const body = req.body || {};
      const fileName = String(body.fileName || 'uploaded.pdf').trim().slice(0, 200);
      const mimeType = String(body.mimeType || 'application/pdf').trim().slice(0, 100);
      const rawBase64 = String(body.base64Data || '').replace(/^data:[^;]+;base64,/, '').trim();
      const sectionId = String(body.sectionId || '').trim();

      if (!isContentSectionId(sectionId)) {
        return res.status(400).json({
          error: 'INVALID_SECTION_ID',
          message: 'দয়া করে ৯টি অনুমোদিত সেকশনের একটি নির্বাচন করুন।'
        });
      }

      if (!rawBase64) {
        return res.status(400).json({
          error: 'EMPTY_PDF_DATA',
          message: 'PDF ফাইলের ডেটা পাওয়া যায়নি।'
        });
      }

      const buffer = Buffer.from(rawBase64, 'base64');
      const validation = validateUploadedPdfFile({ fileName, mimeType, buffer });
      const jobId = `pdfjob_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;

      if (!validation.valid) {
        const failedJob: PdfProcessingJob = {
          id: jobId,
          fileName,
          mimeType,
          byteSize: buffer.length,
          status: 'failed',
          pageCount: 0,
          digitalPages: 0,
          ocrPages: 0,
          averageConfidence: 0,
          lowConfidencePages: [],
          errorMessage: validation.message,
          sectionId,
          createdBy: req.authUser!.email || req.authUser!.uid,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        await saveCollectionDoc('pdfJobs', failedJob, mirror.pdfJobs, db, useFs);
        return res.status(400).json({
          error: validation.code || 'INVALID_PDF',
          message: validation.message,
          job: failedJob
        });
      }

      try {
        const extraction = await extractPdfStudyMaterial(buffer, {
          ocrLanguage: typeof body.ocrLanguage === 'string' && body.ocrLanguage.trim() ? body.ocrLanguage.trim() : 'ben+eng'
        });

        const materialId = `mat_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
        const defaultTitle = fileName.replace(/\.pdf$/i, '').slice(0, 200);
        const titleBn = String(body.titleBn || defaultTitle).trim().slice(0, 240) || defaultTitle;
        const titleEn = String(body.titleEn || titleBn).trim().slice(0, 240) || titleBn;

        const job: PdfProcessingJob = {
          id: jobId,
          fileName,
          mimeType,
          byteSize: buffer.length,
          status: deriveJobStatusFromExtraction(extraction),
          pageCount: extraction.pageCount,
          digitalPages: extraction.digitalPages,
          ocrPages: extraction.ocrPages,
          averageConfidence: extraction.averageConfidence,
          lowConfidencePages: extraction.lowConfidencePages,
          ...(extraction.warnings.length > 0 ? { errorMessage: extraction.warnings.join(' | ') } : {}),
          materialId,
          sectionId,
          chapterId: typeof body.chapterId === 'string' && body.chapterId.trim() ? body.chapterId.trim() : undefined,
          topicId: typeof body.topicId === 'string' && body.topicId.trim() ? body.topicId.trim() : undefined,
          createdBy: req.authUser!.email || req.authUser!.uid,
          createdAt: nowIso,
          updatedAt: nowIso
        };

        const material: StudyMaterial = {
          id: materialId,
          sectionId,
          chapterId: job.chapterId,
          topicId: job.topicId,
          titleBn,
          titleEn,
          summaryBn: typeof body.summaryBn === 'string' ? body.summaryBn.trim().slice(0, 600) : '',
          summaryEn: typeof body.summaryEn === 'string' ? body.summaryEn.trim().slice(0, 600) : '',
          contentHtml: extraction.contentHtml,
          plainText: extraction.plainText,
          blocks: extraction.blocks,
          sourceFileName: fileName,
          pageCount: extraction.pageCount,
          extractionMethod: extraction.extractionMethod,
          ocrLanguage: extraction.ocrLanguage,
          averageConfidence: extraction.averageConfidence,
          lowConfidencePages: extraction.lowConfidencePages,
          needsManualReview: extraction.needsManualReview,
          approvedByAdmin: false, // Explicit Admin review & approval required before publishing
          published: false,
          pdfJobId: job.id,
          createdAt: nowIso,
          updatedAt: nowIso
        };

        await Promise.all([
          saveCollectionDoc('pdfJobs', job, mirror.pdfJobs, db, useFs),
          saveCollectionDoc('studyMaterials', material, mirror.studyMaterials, db, useFs),
          appendAuditLog(
            {
              id: `log_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
              userId: req.authUser!.uid,
              userName: req.authUser!.email || 'Owner Admin',
              action: 'PDF_MATERIAL_EXTRACTED',
              details: `Extracted PDF "${fileName}" (${extraction.extractionMethod}, ${extraction.pageCount} pages, avg confidence ${extraction.averageConfidence}%)`,
              timestamp: nowIso
            },
            mirror,
            db,
            useFs
          )
        ]);

        return res.json({
          success: true,
          job,
          material,
          warnings: extraction.warnings
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'PDF extraction failed.';
        const failedJob: PdfProcessingJob = {
          id: jobId,
          fileName,
          mimeType,
          byteSize: buffer.length,
          status: 'failed',
          pageCount: 0,
          digitalPages: 0,
          ocrPages: 0,
          averageConfidence: 0,
          lowConfidencePages: [],
          errorMessage: msg,
          sectionId,
          createdBy: req.authUser!.email || req.authUser!.uid,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        await saveCollectionDoc('pdfJobs', failedJob, mirror.pdfJobs, db, useFs);
        return res.status(422).json({
          error: 'PDF_EXTRACTION_FAILED',
          message: `PDF প্রক্রিয়াকরণ ব্যর্থ হয়েছে: ${msg}`,
          job: failedJob
        });
      }
    }
  );

  app.post('/api/admin/materials', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthedReq, res) => {
    try {
      const useFs = useFirestore();
      const body = req.body || {};
      const sectionId = String(body.sectionId || '').trim();
      const titleBn = String(body.titleBn || body.titleEn || '').trim().slice(0, 240);
      const titleEn = String(body.titleEn || body.titleBn || '').trim().slice(0, 240);
      const plainText = String(body.plainText || '').trim();

      if (!isContentSectionId(sectionId) || !titleBn || !plainText) {
        return res.status(400).json({
          error: 'INVALID_MATERIAL',
          message: 'বৈধ সেকশন, শিরোনাম এবং মূল পাঠ্য (plainText) আবশ্যক।'
        });
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const id =
        typeof body.id === 'string' && body.id.trim()
          ? body.id.trim().slice(0, 128)
          : `mat_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;

      const existing = (
        await listCollectionDocs<StudyMaterial>('studyMaterials', mirror.studyMaterials, db, useFs)
      ).find(m => m.id === id);

      const blocks: StudyMaterialBlock[] =
        Array.isArray(body.blocks) && body.blocks.length > 0
          ? (body.blocks as StudyMaterialBlock[])
          : buildBlocksFromPlainTextLines(plainText, 1, 'digital', 100);

      const contentHtml = renderStudyMaterialBlocksToHtml(blocks);
      const approvedByAdmin = body.approvedByAdmin !== undefined ? Boolean(body.approvedByAdmin) : Boolean(existing?.approvedByAdmin);
      const published = approvedByAdmin && Boolean(body.published);

      const material: StudyMaterial = {
        id,
        sectionId,
        chapterId: typeof body.chapterId === 'string' && body.chapterId.trim() ? body.chapterId.trim() : existing?.chapterId,
        topicId: typeof body.topicId === 'string' && body.topicId.trim() ? body.topicId.trim() : existing?.topicId,
        titleBn,
        titleEn: titleEn || titleBn,
        summaryBn: typeof body.summaryBn === 'string' ? body.summaryBn.trim().slice(0, 600) : existing?.summaryBn || '',
        summaryEn: typeof body.summaryEn === 'string' ? body.summaryEn.trim().slice(0, 600) : existing?.summaryEn || '',
        contentHtml,
        plainText,
        blocks,
        sourceFileName: existing?.sourceFileName,
        pageCount: existing?.pageCount || Math.max(1, new Set(blocks.map(b => b.pageNumber)).size),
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

      await saveCollectionDoc('studyMaterials', material, mirror.studyMaterials, db, useFs);
      return res.json({ success: true, material });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/materials', err);
    }
  });

  app.post('/api/admin/materials/:id/approve', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthedReq, res) => {
    try {
      const useFs = useFirestore();
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      const materials = await listCollectionDocs<StudyMaterial>(
        'studyMaterials',
        mirror.studyMaterials,
        db,
        useFs
      );
      const existing = materials.find(m => m.id === id);
      if (!existing) {
        return res.status(404).json({ error: 'MATERIAL_NOT_FOUND', message: 'Study material not found.' });
      }
      const nowIso = new Date().toISOString();
      const publishNow = req.body?.published !== false;
      const updated: StudyMaterial = {
        ...existing,
        needsManualReview: false,
        approvedByAdmin: true,
        approvedAt: nowIso,
        published: publishNow,
        updatedAt: nowIso
      };
      await saveCollectionDoc('studyMaterials', updated, mirror.studyMaterials, db, useFs);

      if (existing.pdfJobId) {
        const jobs = await listCollectionDocs<PdfProcessingJob>('pdfJobs', mirror.pdfJobs, db, useFs);
        const linkedJob = jobs.find(j => j.id === existing.pdfJobId);
        if (linkedJob) {
          await saveCollectionDoc(
            'pdfJobs',
            { ...linkedJob, status: 'approved', updatedAt: nowIso },
            mirror.pdfJobs,
            db,
            useFs
          );
        }
      }

      await appendAuditLog(
        {
          id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          userId: req.authUser!.uid,
          userName: req.authUser!.email || 'Owner Admin',
          action: 'APPROVE_STUDY_MATERIAL',
          details: `Approved & ${publishNow ? 'published' : 'staged'} study material "${updated.titleBn}" (${updated.sectionId})`,
          timestamp: nowIso
        },
        mirror,
        db,
        useFs
      );

      return res.json({ success: true, material: updated });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/materials/:id/approve', err);
    }
  });

  app.delete('/api/admin/materials/:id', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      const deleted = await deleteCollectionDoc(
        'studyMaterials',
        id,
        mirror.studyMaterials,
        db,
        useFirestore()
      );
      return res.json({ success: true, deleted });
    } catch (err) {
      return sendRouteError(res, 'DELETE /api/admin/materials/:id', err);
    }
  });

  // ---------------------------------------------------------
  // 6. OWNER ADMIN: DEDICATED DRAFTING & PROBLEM SOLUTION CRUD
  // ---------------------------------------------------------
  app.get('/api/admin/drafting', requireFirebaseAuth, requireOwnerAdmin, async (_req, res) => {
    try {
      const items = await listCollectionDocs<DraftingItem>(
        'draftingItems',
        mirror.draftingItems,
        db,
        useFirestore()
      );
      items.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      return res.json({ items });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/drafting', err);
    }
  });

  app.post('/api/admin/drafting', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const body = req.body || {};
      const titleBn = String(body.titleBn || body.titleEn || '').trim().slice(0, 200);
      const templateTextBn = String(body.templateTextBn || body.templateTextEn || '').trim();
      const category = String(body.category || 'plaint').trim() as DraftingItem['category'];
      const validCats = new Set(['plaint', 'written_statement', 'affidavit', 'application_petition', 'legal_notice']);
      if (!validCats.has(category) || !titleBn || !templateTextBn) {
        return res.status(400).json({ error: 'INVALID_DRAFTING_ITEM', message: 'Valid category, title, and template text are required.' });
      }
      const useFs = useFirestore();
      const nowIso = new Date().toISOString();
      const id =
        typeof body.id === 'string' && body.id.trim()
          ? body.id.trim().slice(0, 128)
          : `draft_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const existing = (
        await listCollectionDocs<DraftingItem>('draftingItems', mirror.draftingItems, db, useFs)
      ).find(d => d.id === id);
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
      await saveCollectionDoc('draftingItems', item, mirror.draftingItems, db, useFs);
      return res.json({ success: true, item });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/drafting', err);
    }
  });

  app.delete('/api/admin/drafting/:id', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      const deleted = await deleteCollectionDoc('draftingItems', id, mirror.draftingItems, db, useFirestore());
      return res.json({ success: true, deleted });
    } catch (err) {
      return sendRouteError(res, 'DELETE /api/admin/drafting/:id', err);
    }
  });

  app.get('/api/admin/problem-solutions', requireFirebaseAuth, requireOwnerAdmin, async (_req, res) => {
    try {
      const items = await listCollectionDocs<ProblemSolutionItem>(
        'problemSolutions',
        mirror.problemSolutions,
        db,
        useFirestore()
      );
      items.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      return res.json({ items });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/problem-solutions', err);
    }
  });

  app.post('/api/admin/problem-solutions', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const body = req.body || {};
      const titleBn = String(body.titleBn || body.titleEn || '').trim().slice(0, 200);
      const scenarioBn = String(body.scenarioBn || body.scenarioEn || '').trim();
      const modelAnswerBn = String(body.modelAnswerBn || body.modelAnswerEn || '').trim();
      if (!titleBn || !scenarioBn || !modelAnswerBn) {
        return res.status(400).json({ error: 'INVALID_PROBLEM_SOLUTION', message: 'Title, scenario, and model answer are required.' });
      }
      const relatedSub = typeof body.relatedSubjectId === 'string' && body.relatedSubjectId.trim()
        ? body.relatedSubjectId.trim()
        : undefined;
      if (relatedSub && !isCanonicalLawSubjectId(relatedSub)) {
        return res.status(400).json({ error: 'INVALID_SUBJECT_ID', message: 'relatedSubjectId must be a valid canonical law subject.' });
      }
      const useFs = useFirestore();
      const nowIso = new Date().toISOString();
      const id =
        typeof body.id === 'string' && body.id.trim()
          ? body.id.trim().slice(0, 128)
          : `prob_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const existing = (
        await listCollectionDocs<ProblemSolutionItem>('problemSolutions', mirror.problemSolutions, db, useFs)
      ).find(p => p.id === id);

      const stepsBn = Array.isArray(body.reasoningStepsBn)
        ? body.reasoningStepsBn.map((s: unknown) => String(s || '').trim()).filter(Boolean)
        : String(body.reasoningStepsBn || '')
            .split('\n')
            .map(s => s.trim())
            .filter(Boolean);
      const stepsEn = Array.isArray(body.reasoningStepsEn)
        ? body.reasoningStepsEn.map((s: unknown) => String(s || '').trim()).filter(Boolean)
        : String(body.reasoningStepsEn || '')
            .split('\n')
            .map(s => s.trim())
            .filter(Boolean);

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
      await saveCollectionDoc('problemSolutions', item, mirror.problemSolutions, db, useFs);
      return res.json({ success: true, item });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/problem-solutions', err);
    }
  });

  app.delete('/api/admin/problem-solutions/:id', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      const deleted = await deleteCollectionDoc('problemSolutions', id, mirror.problemSolutions, db, useFirestore());
      return res.json({ success: true, deleted });
    } catch (err) {
      return sendRouteError(res, 'DELETE /api/admin/problem-solutions/:id', err);
    }
  });

  // ---------------------------------------------------------
  // 7. OWNER ADMIN: UNIFIED CSV TEMPLATES, PREVIEW & BULK IMPORT
  // ---------------------------------------------------------
  app.get('/api/admin/csv/template', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const targetType = String(req.query.targetType || 'general_questions').trim() as CsvImportTargetType;
      const rawSec = String(req.query.sectionId || 'sub_cpc').trim();
      const sectionId: ContentSectionId = isContentSectionId(rawSec) ? rawSec : 'sub_cpc';
      const template = getCsvSampleTemplate(targetType, sectionId);
      return res.json({ template });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/csv/template', err);
    }
  });

  app.get('/api/admin/csv/logs', requireFirebaseAuth, requireOwnerAdmin, async (_req, res) => {
    try {
      const logs = await listCollectionDocs<CsvImportLog>(
        'csvImportLogs',
        mirror.csvImportLogs,
        db,
        useFirestore()
      );
      logs.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      return res.json({ logs: logs.slice(0, 50) });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/csv/logs', err);
    }
  });

  async function buildExistingFingerprintsForTarget(
    targetType: CsvImportTargetType,
    useFs: boolean
  ): Promise<Set<string>> {
    const fingerprints = new Set<string>();
    if (targetType === 'chapters_topics') {
      const [chapters, topics] = await Promise.all([
        listCollectionDocs<ContentChapter>('contentChapters', mirror.contentChapters, db, useFs),
        listCollectionDocs<ContentTopic>('contentTopics', mirror.contentTopics, db, useFs)
      ]);
      const chapMap = new Map(chapters.map(c => [c.id, c]));
      for (const c of chapters) {
        fingerprints.add(normalizeText(`ct_${c.sectionId}_${c.titleBn}_`));
      }
      for (const t of topics) {
        const chap = chapMap.get(t.chapterId);
        fingerprints.add(normalizeText(`ct_${t.sectionId}_${chap?.titleBn || ''}_${t.titleBn}`));
      }
    } else if (targetType === 'study_materials') {
      const mats = await listCollectionDocs<StudyMaterial>('studyMaterials', mirror.studyMaterials, db, useFs);
      mats.forEach(m => fingerprints.add(normalizeText(`mat_${m.sectionId}_${m.titleBn}`)));
    } else if (targetType === 'drafting_items') {
      const drafts = await listCollectionDocs<DraftingItem>('draftingItems', mirror.draftingItems, db, useFs);
      drafts.forEach(d => fingerprints.add(normalizeText(`draft_${d.category}_${d.titleBn}`)));
    } else if (targetType === 'problem_solutions') {
      const probs = await listCollectionDocs<ProblemSolutionItem>('problemSolutions', mirror.problemSolutions, db, useFs);
      probs.forEach(p => fingerprints.add(normalizeText(`prob_${p.titleBn}_${p.scenarioBn.slice(0, 60)}`)));
    } else if (targetType === 'general_questions') {
      const qs = await getAllQuestionsAuthoritative(mirror, db, allowMemoryFallback, useFs, {
        ttlMs: deps.questionBankCacheTtlMs
      });
      qs.forEach(q => fingerprints.add(normalizeText(`general_questions_${q.subjectId}__${q.questionBn}`)));
    } else if (targetType === 'previous_year_questions') {
      const pyqs = await listCollectionDocs<PreviousYearQuestion>(
        'previousYearQuestions',
        mirror.previousYearQuestions,
        db,
        useFs
      );
      pyqs.forEach(q =>
        fingerprints.add(normalizeText(`previous_year_questions_${q.subjectId}_${q.examYear}_${q.questionBn}`))
      );
    }
    return fingerprints;
  }

  app.post(
    '/api/admin/csv/preview',
    express.json({ limit: '10mb' }),
    requireFirebaseAuth,
    requireOwnerAdmin,
    async (req, res) => {
      try {
        const targetType = String(req.body?.targetType || '').trim() as CsvImportTargetType;
        const sectionId = String(req.body?.sectionId || '').trim();
        const csvText = String(req.body?.csvText || '');
        if (!isContentSectionId(sectionId) || !csvText.trim()) {
          return res.status(400).json({ error: 'INVALID_CSV_PREVIEW', message: 'Valid sectionId and csvText are required.' });
        }
        const existingFingerprints = await buildExistingFingerprintsForTarget(targetType, useFirestore());
        const preview = previewMasterCsvImport({
          csvText,
          targetType,
          sectionId,
          existingFingerprints
        });
        return res.json({ preview });
      } catch (err) {
        return sendRouteError(res, 'POST /api/admin/csv/preview', err);
      }
    }
  );

  app.post(
    '/api/admin/csv/import',
    express.json({ limit: '10mb' }),
    requireFirebaseAuth,
    requireOwnerAdmin,
    async (req: AuthedReq, res) => {
      try {
        const useFs = useFirestore();
        const targetType = String(req.body?.targetType || '').trim() as CsvImportTargetType;
        const sectionId = String(req.body?.sectionId || '').trim();
        const csvText = String(req.body?.csvText || '');
        const fileName = String(req.body?.fileName || 'bulk_import.csv').trim().slice(0, 200);

        if (!isContentSectionId(sectionId) || !csvText.trim()) {
          return res.status(400).json({ error: 'INVALID_CSV_IMPORT', message: 'Valid sectionId and csvText are required.' });
        }

        const existingFingerprints = await buildExistingFingerprintsForTarget(targetType, useFs);
        const preview = previewMasterCsvImport({
          csvText,
          targetType,
          sectionId,
          existingFingerprints
        });

        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        let importedCount = 0;
        const runtimeErrors: string[] = [];

        const validItems = preview.rows.filter(r => r.status === 'valid' && r.record);
        for (let idx = 0; idx < validItems.length; idx += 1) {
          const item = validItems[idx];
          const rec = item.record!;
          try {
            if (targetType === 'chapters_topics') {
              const chapId = stableHashId(
                'chap',
                `${rec.sectionId}_${rec.chapterTitleBn}`,
                nowMs + idx
              );
              const existingChapters = await listCollectionDocs<ContentChapter>(
                'contentChapters',
                mirror.contentChapters,
                db,
                useFs
              );
              let matchedChap = existingChapters.find(
                c =>
                  c.sectionId === rec.sectionId &&
                  normalizeText(c.titleBn) === normalizeText(String(rec.chapterTitleBn))
              );
              if (!matchedChap) {
                matchedChap = {
                  id: chapId,
                  sectionId: rec.sectionId as ContentSectionId,
                  titleBn: String(rec.chapterTitleBn),
                  titleEn: String(rec.chapterTitleEn),
                  displayOrder: Number(rec.displayOrder || idx + 1),
                  published: Boolean(rec.published),
                  createdAt: nowIso,
                  updatedAt: nowIso
                };
                await saveCollectionDoc('contentChapters', matchedChap, mirror.contentChapters, db, useFs);
              }
              if (rec.topicTitleBn) {
                const topic: ContentTopic = {
                  id: stableHashId('topic', `${matchedChap.id}_${rec.topicTitleBn}`, nowMs + idx),
                  sectionId: rec.sectionId as ContentSectionId,
                  chapterId: matchedChap.id,
                  titleBn: String(rec.topicTitleBn),
                  titleEn: String(rec.topicTitleEn || rec.topicTitleBn),
                  displayOrder: Number(rec.displayOrder || idx + 1),
                  published: Boolean(rec.published),
                  createdAt: nowIso,
                  updatedAt: nowIso
                };
                await saveCollectionDoc('contentTopics', topic, mirror.contentTopics, db, useFs);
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
              await saveCollectionDoc('studyMaterials', mat, mirror.studyMaterials, db, useFs);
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
              await saveCollectionDoc('draftingItems', draft, mirror.draftingItems, db, useFs);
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
              await saveCollectionDoc('problemSolutions', prob, mirror.problemSolutions, db, useFs);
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
                createdBy: req.authUser!.email || 'Owner Admin'
              };
              if (useFs) {
                const { correctOptionIndex, explanationBn, explanationEn, ...sanitized } = fullQ;
                const batch = db.batch();
                batch.set(db.collection('questions').doc(fullQ.id), sanitized);
                batch.set(db.collection('questionKeys').doc(fullQ.id), {
                  correctOptionIndex,
                  explanationBn,
                  explanationEn,
                  legalReference: fullQ.legalReference || '',
                  updatedAt: nowIso
                });
                await batch.commit();
              } else {
                mirror.questions.push(fullQ);
              }
              importedCount += 1;
            } else if (targetType === 'previous_year_questions') {
              const pyqId = stableHashId(
                'pyq_csv',
                `${rec.subjectId}_${rec.examYear}_${rec.questionBn}`,
                nowMs + idx
              );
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
                createdBy: req.authUser!.email || 'Owner Admin'
              };
              if (useFs) {
                const { correctOptionIndex, explanationBn, explanationEn, ...sanitizedPyq } = fullPyq;
                const batch = db.batch();
                batch.set(db.collection('previousYearQuestions').doc(fullPyq.id), sanitizedPyq);
                batch.set(db.collection('previousYearQuestionKeys').doc(fullPyq.id), {
                  examYear: fullPyq.examYear,
                  subjectId: fullPyq.subjectId,
                  correctOptionIndex: Number(correctOptionIndex ?? 0),
                  explanationBn: explanationBn || '',
                  explanationEn: explanationEn || '',
                  legalReference: fullPyq.legalReference || '',
                  updatedAt: nowIso
                });
                await batch.commit();
              } else {
                mirror.previousYearQuestions.push(fullPyq);
              }
              importedCount += 1;
            }
          } catch (rowErr) {
            runtimeErrors.push(
              `Row ${item.rowNumber}: ${rowErr instanceof Error ? rowErr.message : 'Write failed'}`
            );
          }
        }

        if (targetType === 'general_questions' && importedCount > 0) {
          invalidateQuestionBankCache(db);
        }

        const totalFailed = preview.invalidRows + runtimeErrors.length;
        const status: CsvImportLog['status'] =
          importedCount === 0 && totalFailed > 0
            ? 'failed'
            : totalFailed > 0 || preview.duplicateRows > 0
            ? 'partial'
            : 'completed';

        const log: CsvImportLog = {
          id: `csvlog_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
          targetType,
          sectionId,
          fileName,
          totalRows: preview.totalRows,
          validRows: preview.validRows,
          importedCount,
          duplicateCount: preview.duplicateRows,
          failedCount: totalFailed,
          status,
          ...(runtimeErrors.length > 0 ? { errorSummary: runtimeErrors.slice(0, 5).join('; ') } : {}),
          createdBy: req.authUser!.email || req.authUser!.uid,
          createdAt: nowIso
        };

        await Promise.all([
          saveCollectionDoc('csvImportLogs', log, mirror.csvImportLogs, db, useFs),
          appendAuditLog(
            {
              id: `log_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
              userId: req.authUser!.uid,
              userName: req.authUser!.email || 'Owner Admin',
              action: 'CSV_BULK_IMPORT',
              details: `CSV bulk import (${targetType} -> ${sectionId}): imported ${importedCount}, duplicates ${preview.duplicateRows}, failed ${totalFailed}`,
              timestamp: nowIso
            },
            mirror,
            db,
            useFs
          )
        ]);

        return res.json({
          success: true,
          log,
          preview
        });
      } catch (err) {
        return sendRouteError(res, 'POST /api/admin/csv/import', err);
      }
    }
  );
}
