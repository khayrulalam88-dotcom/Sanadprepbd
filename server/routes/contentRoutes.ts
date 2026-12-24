import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import {
  ALL_TOP_LEVEL_SECTIONS,
  CANONICAL_LAW_SUBJECT_SECTIONS,
  CONTENT_CATEGORIES,
  isCanonicalLawSubjectId,
  isContentCategoryKey,
  isContentSectionId,
  resolveEffectiveSubjectAndCategory
} from '../../src/data/contentSections.ts';
import type {
  AuditLog,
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
  ServerQuestion,
  StudyMaterial,
  StudyMaterialBlock,
  TrashEntityType,
  VivaQuestion,
  WrittenQuestion
} from '../../src/types/index.ts';
import { normalizeText } from '../../src/utils/csvParser.ts';
import {
  buildCsvExport,
  getCsvSampleTemplate,
  previewMasterCsvImport
} from '../../src/utils/masterCsvParser.ts';
import {
  buildBlocksFromPlainTextLines,
  renderStudyMaterialBlocksToHtml
} from '../../src/utils/studyMaterialFormatter.ts';
import {
  computeSyllabusProgressExpress,
  getAllQuestionsAuthoritative,
  invalidateQuestionBankCache,
  resolveSyllabusCatalogItemExpress,
  upsertSyllabusCompletionExpress,
  type MemoryMirror
} from '../services/firestoreBackend.ts';
import {
  buildSyllabusItemKey,
  isSyllabusEntityType
} from '../../src/utils/syllabusProgress.ts';

import {
  getPackageAccessDenialMessage,
  getSubjectAccessDenialMessage,
  isSubjectAccessible,
  type PackageAccessProfile
} from '../../src/utils/packageAccess.ts';

export interface ContentExpressDeps {
  app: Express;
  db: Firestore;
  mirror: MemoryMirror;
  useFirestore: () => boolean;
  allowMemoryFallback: boolean;
  requireFirebaseAuth: (req: Request, res: Response, next: NextFunction) => void;
  authenticateSession: (req: Request, res: Response, next: NextFunction) => void;
  requireOwnerAdmin: (req: Request, res: Response, next: NextFunction) => void;
  resolveOptionalPackageAccess?: (req: Request) => Promise<PackageAccessProfile | null>;
  resolveRequiredPackageAccess?: (req: Request) => Promise<PackageAccessProfile>;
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
    resolveOptionalPackageAccess,
    resolveRequiredPackageAccess,
    sendRouteError
  } = deps;

  // ---------------------------------------------------------
  // 1. 7 CANONICAL SUBJECTS x 4 CATEGORIES HIERARCHY (PUBLIC READ)
  // ---------------------------------------------------------
  app.get('/api/sections', async (_req, res) => {
    try {
      const useFs = useFirestore();
      const [chapters, topics, materials, writtenQs, drafting, problems, vivaQs] = await Promise.all([
        listCollectionDocs<ContentChapter>('contentChapters', mirror.contentChapters, db, useFs),
        listCollectionDocs<ContentTopic>('contentTopics', mirror.contentTopics, db, useFs),
        listCollectionDocs<StudyMaterial>('studyMaterials', mirror.studyMaterials, db, useFs),
        listCollectionDocs<WrittenQuestion>('writtenQuestions', mirror.writtenQuestions, db, useFs),
        listCollectionDocs<DraftingItem>('draftingItems', mirror.draftingItems, db, useFs),
        listCollectionDocs<ProblemSolutionItem>('problemSolutions', mirror.problemSolutions, db, useFs),
        listCollectionDocs<VivaQuestion>('vivaQuestions', mirror.vivaQuestions, db, useFs)
      ]);
      const activeMaterials = materials.filter(m => !m.isDeleted && m.published && m.approvedByAdmin);
      const activeWritten = writtenQs.filter(w => !w.isDeleted && w.published);
      const activeDrafting = drafting.filter(d => !d.isDeleted && d.published);
      const activeProblems = problems.filter(p => !p.isDeleted && p.published);
      const activeViva = vivaQs.filter(v => !v.isDeleted && v.published);
      const publishedChapters = chapters.filter(c => c.published);
      const publishedTopics = topics.filter(t => t.published);

      const sections = ALL_TOP_LEVEL_SECTIONS.map(sec => ({
        ...sec,
        chapterCount: publishedChapters.filter(c => c.sectionId === sec.id).length,
        topicCount: publishedTopics.filter(t => t.sectionId === sec.id).length,
        materialCount: activeMaterials.filter(m => m.sectionId === sec.id || m.subjectId === sec.id).length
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

      return res.json({ sections, subjectsHierarchy, categoriesMeta: CONTENT_CATEGORIES });
    } catch (err) {
      return sendRouteError(res, 'GET /api/sections', err);
    }
  });

  // ---------------------------------------------------------
  // 2. STUDY MATERIALS STUDENT READER (STRICTLY WEB HTML/TEXT ONLY)
  // ---------------------------------------------------------
  app.get('/api/materials', requireFirebaseAuth, authenticateSession, async (req: AuthedReq, res) => {
    try {
      const useFs = useFirestore();
      const sectionId = typeof req.query.sectionId === 'string' ? req.query.sectionId.trim() : '';
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId.trim() : '';
      const contentCategory = typeof req.query.contentCategory === 'string' ? req.query.contentCategory.trim() : '';
      const chapterId = typeof req.query.chapterId === 'string' ? req.query.chapterId.trim() : '';
      const topicId = typeof req.query.topicId === 'string' ? req.query.topicId.trim() : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

      if (sectionId && sectionId !== 'all' && !isContentSectionId(sectionId)) {
        return res.status(400).json({ error: 'INVALID_SECTION_ID', message: 'Invalid content section.' });
      }
      if (subjectId && subjectId !== 'all' && !isCanonicalLawSubjectId(subjectId)) {
        return res.status(400).json({ error: 'INVALID_SUBJECT_ID', message: 'Invalid subjectId.' });
      }
      if (contentCategory && contentCategory !== 'all' && !isContentCategoryKey(contentCategory)) {
        return res.status(400).json({ error: 'INVALID_CATEGORY', message: 'Invalid contentCategory.' });
      }

      if (!resolveRequiredPackageAccess) throw new Error('PACKAGE_ACCESS_RESOLVER_UNAVAILABLE');
      const optionalAccess = await resolveRequiredPackageAccess(req);
      const targetSub =
        subjectId && subjectId !== 'all'
          ? subjectId
          : sectionId && isCanonicalLawSubjectId(sectionId)
          ? sectionId
          : '';
      if (optionalAccess.accessLevel === 'free' && targetSub && !isSubjectAccessible(optionalAccess, targetSub)) {
        return res.status(403).json({
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(targetSub, 'bn', true)
        });
      }

      const [allChapters, allTopics, allMaterials] = await Promise.all([
        listCollectionDocs<ContentChapter>('contentChapters', mirror.contentChapters, db, useFs),
        listCollectionDocs<ContentTopic>('contentTopics', mirror.contentTopics, db, useFs),
        listCollectionDocs<StudyMaterial>('studyMaterials', mirror.studyMaterials, db, useFs)
      ]);

      const effectiveSecFilter = subjectId && subjectId !== 'all' ? subjectId : sectionId;
      const chapters = allChapters
        .filter(c => c.published && (!effectiveSecFilter || effectiveSecFilter === 'all' || c.sectionId === effectiveSecFilter))
        .sort((a, b) => a.displayOrder - b.displayOrder);
      const topics = allTopics
        .filter(
          t =>
            t.published &&
            (!effectiveSecFilter || effectiveSecFilter === 'all' || t.sectionId === effectiveSecFilter) &&
            (!chapterId || t.chapterId === chapterId)
        )
        .sort((a, b) => a.displayOrder - b.displayOrder);

      let materials = allMaterials.filter(m => !m.isDeleted && m.published && m.approvedByAdmin);
      if (optionalAccess.accessLevel === 'free') {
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
        materials = materials.filter(m => resolveEffectiveSubjectAndCategory(m).contentCategory === contentCategory);
      }
      if (chapterId) materials = materials.filter(m => m.chapterId === chapterId);
      if (topicId) materials = materials.filter(m => m.topicId === topicId);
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

  app.get('/api/materials/:id', requireFirebaseAuth, authenticateSession, async (req: AuthedReq, res) => {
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
      if (!item || item.isDeleted || !item.published || !item.approvedByAdmin) {
        return res.status(404).json({ error: 'MATERIAL_NOT_FOUND', message: 'Study material not found.' });
      }
      if (!resolveRequiredPackageAccess) throw new Error('PACKAGE_ACCESS_RESOLVER_UNAVAILABLE');
      const optionalAccess = await resolveRequiredPackageAccess(req);
      if (optionalAccess.accessLevel === 'free') {
        const effSub = resolveEffectiveSubjectAndCategory(item).subjectId;
        if (!isSubjectAccessible(optionalAccess, effSub)) {
          return res.status(403).json({
            error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
            message: getSubjectAccessDenialMessage(effSub, 'bn', true)
          });
        }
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
      const target = materials.find(m => m.id === materialId && !m.isDeleted && m.published && m.approvedByAdmin);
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
  // 3. DRAFTING & PROBLEM SOLUTION PUBLIC/STUDENT APIS
  // ---------------------------------------------------------
  app.get('/api/drafting', requireFirebaseAuth, authenticateSession, async (req: AuthedReq, res) => {
    try {
      const useFs = useFirestore();
      const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId.trim() : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
      if (!resolveRequiredPackageAccess) throw new Error('PACKAGE_ACCESS_RESOLVER_UNAVAILABLE');
      const requiredAccess = await resolveRequiredPackageAccess(req);
      if (requiredAccess.accessLevel === 'free' && subjectId && subjectId !== 'all' && !isSubjectAccessible(requiredAccess, subjectId)) {
        return res.status(403).json({
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(subjectId, 'bn', true)
        });
      }
      let items = (
        await listCollectionDocs<DraftingItem>('draftingItems', mirror.draftingItems, db, useFs)
      ).filter(d => !d.isDeleted && d.published);
      if (requiredAccess.accessLevel === 'free') {
        items = items.filter(d => isSubjectAccessible(requiredAccess, resolveEffectiveSubjectAndCategory(d).subjectId));
      }
      if (subjectId && subjectId !== 'all') {
        items = items.filter(d => resolveEffectiveSubjectAndCategory(d).subjectId === subjectId);
      }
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

  app.get('/api/problem-solutions', requireFirebaseAuth, authenticateSession, async (req: AuthedReq, res) => {
    try {
      const useFs = useFirestore();
      const subjectFilter =
        typeof req.query.relatedSubjectId === 'string'
          ? req.query.relatedSubjectId.trim()
          : typeof req.query.subjectId === 'string'
          ? req.query.subjectId.trim()
          : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
      if (!resolveRequiredPackageAccess) throw new Error('PACKAGE_ACCESS_RESOLVER_UNAVAILABLE');
      const requiredAccess = await resolveRequiredPackageAccess(req);
      if (requiredAccess.accessLevel === 'free' && subjectFilter && subjectFilter !== 'all' && !isSubjectAccessible(requiredAccess, subjectFilter)) {
        return res.status(403).json({
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(subjectFilter, 'bn', true)
        });
      }
      let items = (
        await listCollectionDocs<ProblemSolutionItem>('problemSolutions', mirror.problemSolutions, db, useFs)
      ).filter(p => !p.isDeleted && p.published);
      if (requiredAccess.accessLevel === 'free') {
        items = items.filter(p =>
          isSubjectAccessible(requiredAccess, p.relatedSubjectId || resolveEffectiveSubjectAndCategory(p).subjectId)
        );
      }
      if (subjectFilter && subjectFilter !== 'all') {
        items = items.filter(
          p => (p.relatedSubjectId || resolveEffectiveSubjectAndCategory(p).subjectId) === subjectFilter
        );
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
  // 4. OWNER ADMIN: TAXONOMY (CHAPTERS & TOPICS)
  // ---------------------------------------------------------
  app.get('/api/admin/chapters', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const useFs = useFirestore();
      const sectionId = typeof req.query.sectionId === 'string' ? req.query.sectionId.trim() : '';
      let chapters = await listCollectionDocs<ContentChapter>('contentChapters', mirror.contentChapters, db, useFs);
      let topics = await listCollectionDocs<ContentTopic>('contentTopics', mirror.contentTopics, db, useFs);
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
      const deleted = await deleteCollectionDoc('contentChapters', id, mirror.contentChapters, db, useFirestore());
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
      const deleted = await deleteCollectionDoc('contentTopics', id, mirror.contentTopics, db, useFirestore());
      return res.json({ success: true, deleted });
    } catch (err) {
      return sendRouteError(res, 'DELETE /api/admin/topics/:id', err);
    }
  });

  // ---------------------------------------------------------
  // 5. OWNER ADMIN: STUDY MATERIALS (PURE WEB/CSV — NO PDF UPLOAD/OCR)
  // ---------------------------------------------------------
  app.get('/api/admin/materials', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const useFs = useFirestore();
      const sectionId = typeof req.query.sectionId === 'string' ? req.query.sectionId.trim() : '';
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId.trim() : '';
      const contentCategory = typeof req.query.contentCategory === 'string' ? req.query.contentCategory.trim() : '';
      const includeDeleted = req.query.includeDeleted === '1';

      let materials = await listCollectionDocs<StudyMaterial>('studyMaterials', mirror.studyMaterials, db, useFs);
      if (!includeDeleted) materials = materials.filter(m => !m.isDeleted);
      if (sectionId && sectionId !== 'all') {
        materials = materials.filter(m => m.sectionId === sectionId || m.subjectId === sectionId);
      }
      if (subjectId && subjectId !== 'all') {
        materials = materials.filter(m => resolveEffectiveSubjectAndCategory(m).subjectId === subjectId);
      }
      if (contentCategory && contentCategory !== 'all') {
        materials = materials.filter(m => resolveEffectiveSubjectAndCategory(m).contentCategory === contentCategory);
      }
      materials.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      return res.json({ materials });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/materials', err);
    }
  });

  app.post('/api/admin/materials', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthedReq, res) => {
    try {
      const useFs = useFirestore();
      const body = req.body || {};
      const sectionId = String(body.subjectId || body.sectionId || '').trim();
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
        titleEn: titleEn || titleBn,
        summaryBn: typeof body.summaryBn === 'string' ? body.summaryBn.trim().slice(0, 600) : existing?.summaryBn || '',
        summaryEn: typeof body.summaryEn === 'string' ? body.summaryEn.trim().slice(0, 600) : existing?.summaryEn || '',
        contentHtml,
        plainText,
        blocks,
        sourceFileName: existing?.sourceFileName,
        pageCount: existing?.pageCount || Math.max(1, new Set(blocks.map(b => b.pageNumber)).size),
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
      const materials = await listCollectionDocs<StudyMaterial>('studyMaterials', mirror.studyMaterials, db, useFs);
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

  app.delete('/api/admin/materials/:id', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthedReq, res) => {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      const permanent = req.query.permanent === 'true';
      const useFs = useFirestore();
      const existing = (await listCollectionDocs<StudyMaterial>('studyMaterials', mirror.studyMaterials, db, useFs)).find(
        m => m.id === id
      );
      if (!existing) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Study material not found.' });
      }
      const nowIso = new Date().toISOString();
      if (permanent) {
        await deleteCollectionDoc('studyMaterials', id, mirror.studyMaterials, db, useFs);
      } else {
        await saveCollectionDoc(
          'studyMaterials',
          { ...existing, isDeleted: true, deletedAt: nowIso, deletedBy: req.authUser!.uid, updatedAt: nowIso },
          mirror.studyMaterials,
          db,
          useFs
        );
      }
      const eff = resolveEffectiveSubjectAndCategory(existing);
      const audit: ContentTrashAuditEntry = {
        id: `tr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        entityType: 'study_material',
        entityId: existing.id,
        subjectId: eff.subjectId,
        contentCategory: eff.contentCategory,
        titlePreview: existing.titleBn.slice(0, 120),
        action: permanent ? 'PERMANENT_DELETE' : 'SOFT_DELETE',
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email || '',
        timestamp: nowIso
      };
      await saveCollectionDoc('contentTrashAudit', audit, mirror.contentTrashAudit, db, useFs);
      return res.json({ success: true, deleted: true, softDeleted: !permanent });
    } catch (err) {
      return sendRouteError(res, 'DELETE /api/admin/materials/:id', err);
    }
  });

  // ---------------------------------------------------------
  // 6. OWNER ADMIN: DRAFTING & PROBLEM SOLUTION CRUD
  // ---------------------------------------------------------
  app.get('/api/admin/drafting', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const sub = typeof req.query.subjectId === 'string' ? req.query.subjectId.trim() : '';
      const includeDeleted = req.query.includeDeleted === '1';
      let items = await listCollectionDocs<DraftingItem>('draftingItems', mirror.draftingItems, db, useFirestore());
      if (!includeDeleted) items = items.filter(d => !d.isDeleted);
      if (sub && sub !== 'all') items = items.filter(d => resolveEffectiveSubjectAndCategory(d).subjectId === sub);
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
      const rawSub = String(body.subjectId || body.sectionId || '').trim();
      const subjectId: CanonicalSubjectId = isCanonicalLawSubjectId(rawSub) ? rawSub : 'sub_cpc';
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
      await saveCollectionDoc('draftingItems', item, mirror.draftingItems, db, useFs);
      return res.json({ success: true, item });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/drafting', err);
    }
  });

  app.delete('/api/admin/drafting/:id', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthedReq, res) => {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      const permanent = req.query.permanent === 'true';
      const useFs = useFirestore();
      const existing = (await listCollectionDocs<DraftingItem>('draftingItems', mirror.draftingItems, db, useFs)).find(
        d => d.id === id
      );
      if (!existing) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Drafting item not found.' });
      }
      const nowIso = new Date().toISOString();
      if (permanent) {
        await deleteCollectionDoc('draftingItems', id, mirror.draftingItems, db, useFs);
      } else {
        await saveCollectionDoc(
          'draftingItems',
          { ...existing, isDeleted: true, deletedAt: nowIso, deletedBy: req.authUser!.uid, updatedAt: nowIso },
          mirror.draftingItems,
          db,
          useFs
        );
      }
      const audit: ContentTrashAuditEntry = {
        id: `tr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        entityType: 'drafting_item',
        entityId: existing.id,
        subjectId: resolveEffectiveSubjectAndCategory(existing).subjectId,
        contentCategory: 'drafting',
        titlePreview: existing.titleBn.slice(0, 120),
        action: permanent ? 'PERMANENT_DELETE' : 'SOFT_DELETE',
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email || '',
        timestamp: nowIso
      };
      await saveCollectionDoc('contentTrashAudit', audit, mirror.contentTrashAudit, db, useFs);
      return res.json({ success: true, deleted: true, softDeleted: !permanent });
    } catch (err) {
      return sendRouteError(res, 'DELETE /api/admin/drafting/:id', err);
    }
  });

  app.get('/api/admin/problem-solutions', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const sub = typeof req.query.subjectId === 'string' ? req.query.subjectId.trim() : '';
      const includeDeleted = req.query.includeDeleted === '1';
      let items = await listCollectionDocs<ProblemSolutionItem>('problemSolutions', mirror.problemSolutions, db, useFirestore());
      if (!includeDeleted) items = items.filter(p => !p.isDeleted);
      if (sub && sub !== 'all') items = items.filter(p => resolveEffectiveSubjectAndCategory(p).subjectId === sub);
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
      const relatedSub =
        typeof body.relatedSubjectId === 'string' && body.relatedSubjectId.trim()
          ? body.relatedSubjectId.trim()
          : typeof body.subjectId === 'string' && body.subjectId.trim()
          ? body.subjectId.trim()
          : undefined;
      if (relatedSub && !isCanonicalLawSubjectId(relatedSub)) {
        return res.status(400).json({ error: 'INVALID_SUBJECT_ID', message: 'relatedSubjectId must be a valid canonical law subject.' });
      }
      const subjectId: CanonicalSubjectId = (relatedSub as CanonicalSubjectId) || 'sub_cpc';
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
        : String(body.reasoningStepsBn || '').split('\n').map(s => s.trim()).filter(Boolean);
      const stepsEn = Array.isArray(body.reasoningStepsEn)
        ? body.reasoningStepsEn.map((s: unknown) => String(s || '').trim()).filter(Boolean)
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
      await saveCollectionDoc('problemSolutions', item, mirror.problemSolutions, db, useFs);
      return res.json({ success: true, item });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/problem-solutions', err);
    }
  });

  app.delete('/api/admin/problem-solutions/:id', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthedReq, res) => {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      const permanent = req.query.permanent === 'true';
      const useFs = useFirestore();
      const existing = (await listCollectionDocs<ProblemSolutionItem>('problemSolutions', mirror.problemSolutions, db, useFs)).find(
        p => p.id === id
      );
      if (!existing) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Problem solution not found.' });
      }
      const nowIso = new Date().toISOString();
      if (permanent) {
        await deleteCollectionDoc('problemSolutions', id, mirror.problemSolutions, db, useFs);
      } else {
        await saveCollectionDoc(
          'problemSolutions',
          { ...existing, isDeleted: true, deletedAt: nowIso, deletedBy: req.authUser!.uid, updatedAt: nowIso },
          mirror.problemSolutions,
          db,
          useFs
        );
      }
      const audit: ContentTrashAuditEntry = {
        id: `tr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        entityType: 'problem_solution',
        entityId: existing.id,
        subjectId: resolveEffectiveSubjectAndCategory(existing).subjectId,
        contentCategory: 'problem_solution',
        titlePreview: existing.titleBn.slice(0, 120),
        action: permanent ? 'PERMANENT_DELETE' : 'SOFT_DELETE',
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email || '',
        timestamp: nowIso
      };
      await saveCollectionDoc('contentTrashAudit', audit, mirror.contentTrashAudit, db, useFs);
      return res.json({ success: true, deleted: true, softDeleted: !permanent });
    } catch (err) {
      return sendRouteError(res, 'DELETE /api/admin/problem-solutions/:id', err);
    }
  });

  // ---------------------------------------------------------
  // 7. OWNER ADMIN: SOFT-DELETE TRASH / RESTORE / BULK DELETE
  // ---------------------------------------------------------
  app.get('/api/admin/content/trash', requireFirebaseAuth, requireOwnerAdmin, async (_req, res) => {
    try {
      const useFs = useFirestore();
      const [materials, drafting, problems, writtenQs, vivaQs, auditLogs] = await Promise.all([
        listCollectionDocs<StudyMaterial>('studyMaterials', mirror.studyMaterials, db, useFs),
        listCollectionDocs<DraftingItem>('draftingItems', mirror.draftingItems, db, useFs),
        listCollectionDocs<ProblemSolutionItem>('problemSolutions', mirror.problemSolutions, db, useFs),
        listCollectionDocs<WrittenQuestion>('writtenQuestions', mirror.writtenQuestions, db, useFs),
        listCollectionDocs<VivaQuestion>('vivaQuestions', mirror.vivaQuestions, db, useFs),
        listCollectionDocs<ContentTrashAuditEntry>('contentTrashAudit', mirror.contentTrashAudit, db, useFs)
      ]);
      const items = [
        ...materials.filter(m => m.isDeleted).map(m => ({
          entityType: 'study_material' as TrashEntityType,
          entityId: m.id,
          subjectId: resolveEffectiveSubjectAndCategory(m).subjectId,
          contentCategory: resolveEffectiveSubjectAndCategory(m).contentCategory,
          titleBn: m.titleBn,
          titleEn: m.titleEn,
          deletedAt: m.deletedAt || m.updatedAt,
          deletedBy: m.deletedBy || ''
        })),
        ...drafting.filter(d => d.isDeleted).map(d => ({
          entityType: 'drafting_item' as TrashEntityType,
          entityId: d.id,
          subjectId: resolveEffectiveSubjectAndCategory(d).subjectId,
          contentCategory: 'drafting' as ContentCategoryKey,
          titleBn: d.titleBn,
          titleEn: d.titleEn,
          deletedAt: d.deletedAt || d.updatedAt,
          deletedBy: d.deletedBy || ''
        })),
        ...problems.filter(p => p.isDeleted).map(p => ({
          entityType: 'problem_solution' as TrashEntityType,
          entityId: p.id,
          subjectId: resolveEffectiveSubjectAndCategory(p).subjectId,
          contentCategory: 'problem_solution' as ContentCategoryKey,
          titleBn: p.titleBn,
          titleEn: p.titleEn,
          deletedAt: p.deletedAt || p.updatedAt,
          deletedBy: p.deletedBy || ''
        })),
        ...writtenQs.filter(w => w.isDeleted).map(w => ({
          entityType: 'written_question' as TrashEntityType,
          entityId: w.id,
          subjectId: w.subjectId,
          contentCategory: w.contentCategory,
          titleBn: w.titleBn,
          titleEn: w.titleEn,
          deletedAt: w.deletedAt || w.updatedAt,
          deletedBy: w.deletedBy || ''
        })),
        ...vivaQs.filter(v => v.isDeleted).map(v => ({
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

      auditLogs.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
      return res.json({ items, auditLogs: auditLogs.slice(0, 100) });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/content/trash', err);
    }
  });

  app.post(
    ['/api/admin/content/trash/soft-delete', '/api/admin/content/trash/restore', '/api/admin/content/trash/permanent-delete'],
    requireFirebaseAuth,
    requireOwnerAdmin,
    async (req: AuthedReq, res) => {
      try {
        const useFs = useFirestore();
        const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
        const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : undefined;
        if (rawItems.length === 0) {
          return res.status(400).json({ error: 'EMPTY_SELECTION', message: 'Select at least one content item.' });
        }

        const mode: 'SOFT_DELETE' | 'RESTORE' | 'PERMANENT_DELETE' = req.path.endsWith('/soft-delete')
          ? 'SOFT_DELETE'
          : req.path.endsWith('/restore')
          ? 'RESTORE'
          : 'PERMANENT_DELETE';

        const nowIso = new Date().toISOString();
        let processedCount = 0;

        const [materials, drafting, problems, writtenQs, vivaQs] = await Promise.all([
          listCollectionDocs<StudyMaterial>('studyMaterials', mirror.studyMaterials, db, useFs),
          listCollectionDocs<DraftingItem>('draftingItems', mirror.draftingItems, db, useFs),
          listCollectionDocs<ProblemSolutionItem>('problemSolutions', mirror.problemSolutions, db, useFs),
          listCollectionDocs<WrittenQuestion>('writtenQuestions', mirror.writtenQuestions, db, useFs),
          listCollectionDocs<VivaQuestion>('vivaQuestions', mirror.vivaQuestions, db, useFs)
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
                await deleteCollectionDoc('studyMaterials', entityId, mirror.studyMaterials, db, useFs);
              } else {
                await saveCollectionDoc(
                  'studyMaterials',
                  {
                    ...m,
                    isDeleted: mode === 'SOFT_DELETE',
                    deletedAt: mode === 'SOFT_DELETE' ? nowIso : null,
                    deletedBy: mode === 'SOFT_DELETE' ? req.authUser!.uid : null,
                    updatedAt: nowIso
                  },
                  mirror.studyMaterials,
                  db,
                  useFs
                );
              }
            }
          } else if (entityType === 'drafting_item') {
            const d = drafting.find(x => x.id === entityId);
            if (d) {
              matched = true;
              titlePreview = d.titleBn.slice(0, 120);
              ({ subjectId, contentCategory } = resolveEffectiveSubjectAndCategory(d));
              if (mode === 'PERMANENT_DELETE') {
                await deleteCollectionDoc('draftingItems', entityId, mirror.draftingItems, db, useFs);
              } else {
                await saveCollectionDoc(
                  'draftingItems',
                  {
                    ...d,
                    isDeleted: mode === 'SOFT_DELETE',
                    deletedAt: mode === 'SOFT_DELETE' ? nowIso : null,
                    deletedBy: mode === 'SOFT_DELETE' ? req.authUser!.uid : null,
                    updatedAt: nowIso
                  },
                  mirror.draftingItems,
                  db,
                  useFs
                );
              }
            }
          } else if (entityType === 'problem_solution') {
            const p = problems.find(x => x.id === entityId);
            if (p) {
              matched = true;
              titlePreview = p.titleBn.slice(0, 120);
              ({ subjectId, contentCategory } = resolveEffectiveSubjectAndCategory(p));
              if (mode === 'PERMANENT_DELETE') {
                await deleteCollectionDoc('problemSolutions', entityId, mirror.problemSolutions, db, useFs);
              } else {
                await saveCollectionDoc(
                  'problemSolutions',
                  {
                    ...p,
                    isDeleted: mode === 'SOFT_DELETE',
                    deletedAt: mode === 'SOFT_DELETE' ? nowIso : null,
                    deletedBy: mode === 'SOFT_DELETE' ? req.authUser!.uid : null,
                    updatedAt: nowIso
                  },
                  mirror.problemSolutions,
                  db,
                  useFs
                );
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
                await deleteCollectionDoc('writtenQuestions', entityId, mirror.writtenQuestions, db, useFs);
              } else {
                await saveCollectionDoc(
                  'writtenQuestions',
                  {
                    ...w,
                    isDeleted: mode === 'SOFT_DELETE',
                    deletedAt: mode === 'SOFT_DELETE' ? nowIso : null,
                    deletedBy: mode === 'SOFT_DELETE' ? req.authUser!.uid : null,
                    updatedAt: nowIso
                  },
                  mirror.writtenQuestions,
                  db,
                  useFs
                );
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
                await deleteCollectionDoc('vivaQuestions', entityId, mirror.vivaQuestions, db, useFs);
              } else {
                await saveCollectionDoc(
                  'vivaQuestions',
                  {
                    ...v,
                    isDeleted: mode === 'SOFT_DELETE',
                    deletedAt: mode === 'SOFT_DELETE' ? nowIso : null,
                    deletedBy: mode === 'SOFT_DELETE' ? req.authUser!.uid : null,
                    updatedAt: nowIso
                  },
                  mirror.vivaQuestions,
                  db,
                  useFs
                );
              }
            }
          }

          if (matched) {
            processedCount += 1;
            const audit: ContentTrashAuditEntry = {
              id: `tr_${Date.now().toString(36)}_${i}_${Math.random().toString(36).slice(2, 5)}`,
              entityType,
              entityId,
              subjectId,
              contentCategory,
              titlePreview,
              action: mode,
              actorUid: req.authUser!.uid,
              actorEmail: req.authUser!.email || '',
              reason,
              timestamp: nowIso
            };
            await saveCollectionDoc('contentTrashAudit', audit, mirror.contentTrashAudit, db, useFs);
          }
        }

        return res.json({ success: true, action: mode, processedCount });
      } catch (err) {
        return sendRouteError(res, 'POST /api/admin/content/trash', err);
      }
    }
  );

  // ---------------------------------------------------------
  // 8. OWNER ADMIN: PURE CSV TEMPLATES, PREVIEW, IMPORT & EXPORT
  // ---------------------------------------------------------
  app.get('/api/admin/csv/template', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const targetType = String(req.query.targetType || 'dhara').trim() as CsvImportTargetType;
      const rawSec = String(req.query.sectionId || 'sub_cpc').trim();
      const sectionId: ContentSectionId = isContentSectionId(rawSec) ? rawSec : 'sub_cpc';
      const template = getCsvSampleTemplate(targetType, sectionId);
      return res.json({ template });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/csv/template', err);
    }
  });

  app.get('/api/admin/csv/export', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const useFs = useFirestore();
      const targetType = String(req.query.targetType || 'dhara').trim() as CsvImportTargetType;
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId.trim() : '';
      const contentCategory = typeof req.query.contentCategory === 'string' ? req.query.contentCategory.trim() : '';

      if (targetType === 'dhara' || targetType === 'study_materials') {
        let mats = (await listCollectionDocs<StudyMaterial>('studyMaterials', mirror.studyMaterials, db, useFs)).filter(m => !m.isDeleted);
        if (subjectId && subjectId !== 'all') mats = mats.filter(m => resolveEffectiveSubjectAndCategory(m).subjectId === subjectId);
        if (contentCategory && contentCategory !== 'all') mats = mats.filter(m => resolveEffectiveSubjectAndCategory(m).contentCategory === contentCategory);
        const headers = ['subjectId', 'contentCategory', 'titleBn', 'titleEn', 'summaryBn', 'summaryEn', 'contentText', 'published'];
        const rows = mats.map(m => {
          const eff = resolveEffectiveSubjectAndCategory(m);
          return [eff.subjectId, eff.contentCategory, m.titleBn, m.titleEn, m.summaryBn || '', m.summaryEn || '', m.plainText, String(m.published)];
        });
        return res.json({
          success: true,
          fileName: targetType === 'dhara' ? '01_Dhara_export.csv' : 'study_materials_export.csv',
          totalRows: rows.length,
          csvContent: buildCsvExport(headers, rows)
        });
      }

      if (targetType === 'question_answer' || targetType === 'written_questions') {
        let qs = (await listCollectionDocs<WrittenQuestion>('writtenQuestions', mirror.writtenQuestions, db, useFs)).filter(w => !w.isDeleted);
        if (subjectId && subjectId !== 'all') qs = qs.filter(w => w.subjectId === subjectId);
        const headers = ['subjectId', 'contentCategory', 'titleBn', 'titleEn', 'promptBn', 'promptEn', 'modelAnswerBn', 'modelAnswerEn', 'statutoryReference', 'maxMarks', 'published'];
        const rows = qs.map(w => [w.subjectId, w.contentCategory, w.titleBn, w.titleEn, w.promptBn, w.promptEn, w.modelAnswerBn, w.modelAnswerEn, w.statutoryReference || '', w.maxMarks, String(w.published)]);
        return res.json({ success: true, fileName: '02_Question_Answer_export.csv', totalRows: rows.length, csvContent: buildCsvExport(headers, rows) });
      }

      if (targetType === 'drafting' || targetType === 'drafting_items') {
        let ds = (await listCollectionDocs<DraftingItem>('draftingItems', mirror.draftingItems, db, useFs)).filter(d => !d.isDeleted);
        if (subjectId && subjectId !== 'all') ds = ds.filter(d => resolveEffectiveSubjectAndCategory(d).subjectId === subjectId);
        const headers = ['subjectId', 'contentCategory', 'category', 'titleBn', 'titleEn', 'scenarioBn', 'scenarioEn', 'templateTextBn', 'templateTextEn', 'explanationBn', 'explanationEn', 'statutoryBasis', 'published'];
        const rows = ds.map(d => [resolveEffectiveSubjectAndCategory(d).subjectId, 'drafting', d.category, d.titleBn, d.titleEn, d.scenarioBn || '', d.scenarioEn || '', d.templateTextBn, d.templateTextEn, d.explanationBn, d.explanationEn, d.statutoryBasis || '', String(d.published)]);
        return res.json({ success: true, fileName: '03_Drafting_export.csv', totalRows: rows.length, csvContent: buildCsvExport(headers, rows) });
      }

      if (targetType === 'problem_solution' || targetType === 'problem_solutions') {
        let ps = (await listCollectionDocs<ProblemSolutionItem>('problemSolutions', mirror.problemSolutions, db, useFs)).filter(p => !p.isDeleted);
        if (subjectId && subjectId !== 'all') ps = ps.filter(p => resolveEffectiveSubjectAndCategory(p).subjectId === subjectId);
        const headers = ['subjectId', 'contentCategory', 'relatedSubjectId', 'titleBn', 'titleEn', 'scenarioBn', 'scenarioEn', 'applicableProvisions', 'reasoningStepsBn', 'reasoningStepsEn', 'modelAnswerBn', 'modelAnswerEn', 'explanationBn', 'explanationEn', 'published'];
        const rows = ps.map(p => [resolveEffectiveSubjectAndCategory(p).subjectId, 'problem_solution', p.relatedSubjectId || '', p.titleBn, p.titleEn, p.scenarioBn, p.scenarioEn, p.applicableProvisions, (p.reasoningStepsBn || []).join('|'), (p.reasoningStepsEn || []).join('|'), p.modelAnswerBn, p.modelAnswerEn, p.explanationBn, p.explanationEn, String(p.published)]);
        return res.json({ success: true, fileName: '04_Problem_Solution_export.csv', totalRows: rows.length, csvContent: buildCsvExport(headers, rows) });
      }

      if (targetType === 'viva_questions') {
        let vs = (await listCollectionDocs<VivaQuestion>('vivaQuestions', mirror.vivaQuestions, db, useFs)).filter(v => !v.isDeleted);
        if (subjectId && subjectId !== 'all') vs = vs.filter(v => v.subjectId === subjectId);
        const headers = ['subjectId', 'contentCategory', 'relatedWrittenId', 'questionBn', 'questionEn', 'modelAnswerBn', 'modelAnswerEn', 'statutoryReference', 'examinerTipBn', 'examinerTipEn', 'published'];
        const rows = vs.map(v => [v.subjectId, v.contentCategory, v.relatedWrittenId || '', v.questionBn, v.questionEn, v.modelAnswerBn, v.modelAnswerEn, v.statutoryReference || '', v.examinerTipBn || '', v.examinerTipEn || '', String(v.published)]);
        return res.json({ success: true, fileName: 'viva_questions_export.csv', totalRows: rows.length, csvContent: buildCsvExport(headers, rows) });
      }

      return res.status(400).json({ error: 'UNSUPPORTED_EXPORT_TARGET', message: 'Unsupported CSV export target.' });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/csv/export', err);
    }
  });

  app.get('/api/admin/csv/logs', requireFirebaseAuth, requireOwnerAdmin, async (_req, res) => {
    try {
      const logs = await listCollectionDocs<CsvImportLog>('csvImportLogs', mirror.csvImportLogs, db, useFirestore());
      logs.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      return res.json({ logs: logs.slice(0, 50) });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/csv/logs', err);
    }
  });

  async function buildExistingFingerprintsForTarget(targetType: CsvImportTargetType, useFs: boolean): Promise<Set<string>> {
    const fingerprints = new Set<string>();
    if (targetType === 'chapters_topics') {
      const [chapters, topics] = await Promise.all([
        listCollectionDocs<ContentChapter>('contentChapters', mirror.contentChapters, db, useFs),
        listCollectionDocs<ContentTopic>('contentTopics', mirror.contentTopics, db, useFs)
      ]);
      const chapMap = new Map(chapters.map(c => [c.id, c]));
      for (const c of chapters) fingerprints.add(normalizeText(`ct_${c.sectionId}_${c.titleBn}_`));
      for (const t of topics) fingerprints.add(normalizeText(`ct_${t.sectionId}_${chapMap.get(t.chapterId)?.titleBn || ''}_${t.titleBn}`));
    } else if (targetType === 'dhara' || targetType === 'study_materials') {
      (await listCollectionDocs<StudyMaterial>('studyMaterials', mirror.studyMaterials, db, useFs))
        .filter(m => !m.isDeleted)
        .forEach(m => fingerprints.add(normalizeText(`mat_${resolveEffectiveSubjectAndCategory(m).subjectId}_${m.titleBn}`)));
    } else if (targetType === 'question_answer' || targetType === 'written_questions') {
      (await listCollectionDocs<WrittenQuestion>('writtenQuestions', mirror.writtenQuestions, db, useFs))
        .filter(w => !w.isDeleted)
        .forEach(w => fingerprints.add(normalizeText(`written_${w.subjectId}_${w.titleBn}`)));
    } else if (targetType === 'viva_questions') {
      (await listCollectionDocs<VivaQuestion>('vivaQuestions', mirror.vivaQuestions, db, useFs))
        .filter(v => !v.isDeleted)
        .forEach(v => fingerprints.add(normalizeText(`viva_${v.subjectId}_${v.questionBn}`)));
    } else if (targetType === 'drafting' || targetType === 'drafting_items') {
      (await listCollectionDocs<DraftingItem>('draftingItems', mirror.draftingItems, db, useFs))
        .filter(d => !d.isDeleted)
        .forEach(d => fingerprints.add(normalizeText(`draft_${d.category}_${d.titleBn}`)));
    } else if (targetType === 'problem_solution' || targetType === 'problem_solutions') {
      (await listCollectionDocs<ProblemSolutionItem>('problemSolutions', mirror.problemSolutions, db, useFs))
        .filter(p => !p.isDeleted)
        .forEach(p => fingerprints.add(normalizeText(`prob_${p.titleBn}_${p.scenarioBn.slice(0, 60)}`)));
    } else if (targetType === 'general_questions') {
      const qs = await getAllQuestionsAuthoritative(mirror, db, allowMemoryFallback, useFs, { ttlMs: deps.questionBankCacheTtlMs });
      qs.forEach(q => fingerprints.add(normalizeText(`general_questions_${q.subjectId}__${q.questionBn}`)));
    } else if (targetType === 'previous_year_questions') {
      const pyqs = await listCollectionDocs<PreviousYearQuestion>('previousYearQuestions', mirror.previousYearQuestions, db, useFs);
      pyqs.forEach(q => fingerprints.add(normalizeText(`previous_year_questions_${q.subjectId}_${q.examYear}_${q.questionBn}`)));
    }
    return fingerprints;
  }

  app.post('/api/admin/csv/preview', express.json({ limit: '10mb' }), requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const targetType = String(req.body?.targetType || '').trim() as CsvImportTargetType;
      const sectionId = String(req.body?.sectionId || 'sub_cpc').trim();
      const csvText = String(req.body?.csvText || '');
      if (!isContentSectionId(sectionId) || !csvText.trim()) {
        return res.status(400).json({ error: 'INVALID_CSV_PREVIEW', message: 'Valid sectionId and csvText are required.' });
      }
      const existingFingerprints = await buildExistingFingerprintsForTarget(targetType, useFirestore());
      const preview = previewMasterCsvImport({ csvText, targetType, sectionId, existingFingerprints });
      return res.json({ preview });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/csv/preview', err);
    }
  });

  app.post('/api/admin/csv/import', express.json({ limit: '10mb' }), requireFirebaseAuth, requireOwnerAdmin, async (req: AuthedReq, res) => {
    try {
      const useFs = useFirestore();
      const targetType = String(req.body?.targetType || '').trim() as CsvImportTargetType;
      const sectionId = String(req.body?.sectionId || 'sub_cpc').trim();
      const csvText = String(req.body?.csvText || '');
      const fileName = String(req.body?.fileName || 'bulk_import.csv').trim().slice(0, 200);
      if (!isContentSectionId(sectionId) || !csvText.trim()) {
        return res.status(400).json({ error: 'INVALID_CSV_IMPORT', message: 'Valid sectionId and csvText are required.' });
      }

      const existingFingerprints = await buildExistingFingerprintsForTarget(targetType, useFs);
      const preview = previewMasterCsvImport({ csvText, targetType, sectionId, existingFingerprints });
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
            const chapId = stableHashId('chap', `${rec.sectionId}_${rec.chapterTitleBn}`, nowMs + idx);
            const existingChapters = await listCollectionDocs<ContentChapter>('contentChapters', mirror.contentChapters, db, useFs);
            let matchedChap = existingChapters.find(
              c => c.sectionId === rec.sectionId && normalizeText(c.titleBn) === normalizeText(String(rec.chapterTitleBn))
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
            await saveCollectionDoc('studyMaterials', mat, mirror.studyMaterials, db, useFs);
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
              createdBy: req.authUser!.email || req.authUser!.uid,
              createdAt: nowIso,
              updatedAt: nowIso
            };
            await saveCollectionDoc('writtenQuestions', wq, mirror.writtenQuestions, db, useFs);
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
              createdBy: req.authUser!.email || req.authUser!.uid,
              createdAt: nowIso,
              updatedAt: nowIso
            };
            await saveCollectionDoc('vivaQuestions', vq, mirror.vivaQuestions, db, useFs);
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
            await saveCollectionDoc('draftingItems', draft, mirror.draftingItems, db, useFs);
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
          runtimeErrors.push(`Row ${item.rowNumber}: ${rowErr instanceof Error ? rowErr.message : 'Write failed'}`);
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

      return res.json({ success: true, log, preview });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/csv/import', err);
    }
  });

  // ---------------------------------------------------------
  // 10. REAL SYLLABUS PROGRESS & EXPLICIT COMPLETION TOGGLE
  // ---------------------------------------------------------
  app.get('/api/syllabus/progress', requireFirebaseAuth, authenticateSession, async (req: AuthedReq, res) => {
    try {
      const uid = req.authUser!.uid;
      const requestedUid = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';
      if (requestedUid && requestedUid !== uid) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Cannot access another user syllabus progress.'
        });
      }
      const access = resolveOptionalPackageAccess ? await resolveOptionalPackageAccess(req) : null;
      const dashboard = await computeSyllabusProgressExpress({
        uid,
        access,
        mirror,
        db,
        useFirestoreDb: useFirestore(),
        allowMemoryFallback
      });
      return res.json({ dashboard });
    } catch (err) {
      return sendRouteError(res, 'GET /api/syllabus/progress', err);
    }
  });

  app.post('/api/syllabus/toggle', requireFirebaseAuth, authenticateSession, async (req: AuthedReq, res) => {
    try {
      const uid = req.authUser!.uid;
      const body = (req.body || {}) as Record<string, unknown>;
      const entityType = typeof body.entityType === 'string' ? body.entityType.trim() : '';
      const entityId = typeof body.entityId === 'string' ? body.entityId.trim() : '';
      const completed = body.completed === true;

      if (!isSyllabusEntityType(entityType) || !entityId) {
        return res.status(400).json({
          error: 'INVALID_REQUEST',
          message: 'Valid entityType and entityId are required.'
        });
      }

      const useFs = useFirestore();
      if (!useFs && !allowMemoryFallback) {
        return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
      }

      const item = await resolveSyllabusCatalogItemExpress({
        entityType,
        entityId,
        mirror,
        db,
        useFirestoreDb: useFs,
        allowMemoryFallback
      });
      if (!item) {
        return res.status(404).json({
          error: 'CONTENT_NOT_FOUND',
          message: 'Syllabus content item not found.'
        });
      }

      const access = resolveOptionalPackageAccess ? await resolveOptionalPackageAccess(req) : null;
      if (access) {
        if (!access.hasActiveAccess) {
          return res.status(403).json({
            error: 'SUBSCRIPTION_REQUIRED',
            message: getPackageAccessDenialMessage('subjectPractice', 'bn', false)
          });
        }
        if (access.isTrialAccess && !isSubjectAccessible(access, item.subjectId)) {
          return res.status(403).json({
            error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
            message: getSubjectAccessDenialMessage(item.subjectId, 'bn', true)
          });
        }
      }

      const nowIso = new Date().toISOString();
      const record = await upsertSyllabusCompletionExpress({
        record: {
          userId: uid,
          itemKey: buildSyllabusItemKey(entityType, entityId),
          entityType,
          entityId,
          subjectId: item.subjectId,
          contentCategory: item.contentCategory,
          completed,
          completedAt: completed ? nowIso : null,
          updatedAt: nowIso
        },
        mirror,
        db,
        useFirestoreDb: useFs,
        allowMemoryFallback
      });

      const dashboard = await computeSyllabusProgressExpress({
        uid,
        access,
        mirror,
        db,
        useFirestoreDb: useFs,
        allowMemoryFallback
      });

      return res.json({ success: true, record, dashboard });
    } catch (err) {
      return sendRouteError(res, 'POST /api/syllabus/toggle', err);
    }
  });

  app.get('/api/admin/syllabus/progress', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthedReq, res) => {
    try {
      const targetUid = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';
      if (!targetUid) {
        return res.status(400).json({
          error: 'INVALID_REQUEST',
          message: 'Target userId is required.'
        });
      }
      const dashboard = await computeSyllabusProgressExpress({
        uid: targetUid,
        access: null,
        mirror,
        db,
        useFirestoreDb: useFirestore(),
        allowMemoryFallback
      });
      return res.json({ userId: targetUid, dashboard });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/syllabus/progress', err);
    }
  });
}
