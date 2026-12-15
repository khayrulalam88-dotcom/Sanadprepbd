import type { Express, NextFunction, Request, Response } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import {
  isCanonicalLawSubjectId,
  isContentCategoryKey
} from '../../src/data/contentSections.ts';
import type {
  CanonicalSubjectId,
  ContentTrashAuditEntry,
  VivaFavouriteRecord,
  VivaQuestion,
  WrittenQuestion,
  WrittenSubmission
} from '../../src/types/index.ts';
import {
  getSubjectAccessDenialMessage,
  hasPackageCapability,
  isSubjectAccessible,
  type PackageAccessProfile
} from '../../src/utils/packageAccess.ts';
import type { MemoryMirror } from '../services/firestoreBackend.ts';

export interface WrittenVivaExpressDeps {
  app: Express;
  db: Firestore;
  mirror: MemoryMirror;
  useFirestore: () => boolean;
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
}

interface AuthedReq extends Request {
  authUser?: {
    uid: string;
    email?: string;
    name?: string;
  };
}

async function listDocs<T extends { id: string }>(
  collectionName: string,
  mirrorList: T[],
  db: Firestore,
  useFs: boolean
): Promise<T[]> {
  if (!useFs) return [...mirrorList];
  const snap = await db.collection(collectionName).get();
  return snap.docs.map(d => ({ ...(d.data() as T), id: d.id }));
}

async function saveDoc<T extends { id: string }>(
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

async function deleteDoc<T extends { id: string }>(
  collectionName: string,
  id: string,
  mirrorList: T[],
  db: Firestore,
  useFs: boolean
): Promise<boolean> {
  if (useFs) {
    const ref = db.collection(collectionName).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.delete();
    return true;
  }
  const prevLen = mirrorList.length;
  const remaining = mirrorList.filter(i => i.id !== id);
  mirrorList.length = 0;
  mirrorList.push(...remaining);
  return remaining.length < prevLen;
}

export function registerWrittenAndVivaRoutes(deps: WrittenVivaExpressDeps): void {
  const {
    app,
    db,
    mirror,
    useFirestore,
    requireFirebaseAuth,
    authenticateSession,
    requireOwnerAdmin,
    resolveOptionalPackageAccess,
    resolveRequiredPackageAccess,
    sendRouteError
  } = deps;

  // -------------------------------------------------------
  // WRITTEN MODE PUBLIC/STUDENT READ & SUBMISSIONS
  // -------------------------------------------------------
  app.get('/api/written/questions', requireFirebaseAuth, authenticateSession, async (req, res) => {
    try {
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId.trim() : '';
      const contentCategory =
        typeof req.query.contentCategory === 'string' ? req.query.contentCategory.trim() : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

      if (subjectId && subjectId !== 'all' && !isCanonicalLawSubjectId(subjectId)) {
        return res.status(400).json({ error: 'INVALID_SUBJECT_ID', message: 'Invalid subjectId.' });
      }
      if (contentCategory && contentCategory !== 'all' && !isContentCategoryKey(contentCategory)) {
        return res.status(400).json({ error: 'INVALID_CATEGORY', message: 'Invalid contentCategory.' });
      }

      if (!resolveRequiredPackageAccess) throw new Error('PACKAGE_ACCESS_RESOLVER_UNAVAILABLE');
      const requiredAccess = await resolveRequiredPackageAccess(req);
      if (requiredAccess.accessLevel === 'free' && subjectId && subjectId !== 'all' && !isSubjectAccessible(requiredAccess, subjectId)) {
        return res.status(403).json({
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(subjectId, 'bn', true)
        });
      }

      let items = (
        await listDocs<WrittenQuestion>('writtenQuestions', mirror.writtenQuestions, db, useFirestore())
      ).filter(q => q.published && !q.isDeleted);

      if (requiredAccess.accessLevel === 'free') {
        items = items.filter(q => isSubjectAccessible(requiredAccess, q.subjectId));
      }
      if (subjectId && subjectId !== 'all') items = items.filter(q => q.subjectId === subjectId);
      if (contentCategory && contentCategory !== 'all') {
        items = items.filter(q => q.contentCategory === contentCategory);
      }
      if (search) {
        items = items.filter(
          q =>
            q.titleBn.toLowerCase().includes(search) ||
            q.titleEn.toLowerCase().includes(search) ||
            q.promptBn.toLowerCase().includes(search) ||
            (q.statutoryReference || '').toLowerCase().includes(search)
        );
      }
      items.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      return res.json({ items });
    } catch (err) {
      return sendRouteError(res, 'GET /api/written/questions', err);
    }
  });

  app.get('/api/written/submissions/my', requireFirebaseAuth, authenticateSession, async (req: AuthedReq, res) => {
    try {
      const uid = req.authUser!.uid;
      const all = await listDocs<WrittenSubmission>(
        'writtenSubmissions',
        mirror.writtenSubmissions,
        db,
        useFirestore()
      );
      const submissions = all
        .filter(s => s.userId === uid)
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      return res.json({ submissions });
    } catch (err) {
      return sendRouteError(res, 'GET /api/written/submissions/my', err);
    }
  });

  app.post('/api/written/submissions', requireFirebaseAuth, authenticateSession, async (req: AuthedReq, res) => {
    try {
      const uid = req.authUser!.uid;
      const body = req.body || {};
      const writtenQuestionId = String(body.writtenQuestionId || '').trim();
      const answerText = String(body.answerText || '').trim().slice(0, 20000);
      const nextStatus: WrittenSubmission['status'] = body.status === 'draft' ? 'draft' : 'submitted';

      if (!writtenQuestionId || !answerText) {
        return res.status(400).json({
          error: 'INVALID_SUBMISSION',
          message: 'writtenQuestionId and answerText are required.'
        });
      }

      const useFs = useFirestore();
      const questions = await listDocs<WrittenQuestion>(
        'writtenQuestions',
        mirror.writtenQuestions,
        db,
        useFs
      );
      const question = questions.find(q => q.id === writtenQuestionId && q.published && !q.isDeleted);
      if (!question) {
        return res.status(404).json({ error: 'WRITTEN_QUESTION_NOT_FOUND', message: 'Written question not found.' });
      }

      if (resolveRequiredPackageAccess) {
        const access = await resolveRequiredPackageAccess(req);
        if (access.accessLevel === 'free' && !isSubjectAccessible(access, question.subjectId)) {
          return res.status(403).json({
            error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
            message: getSubjectAccessDenialMessage(question.subjectId, 'bn', true)
          });
        }
      }

      const nowIso = new Date().toISOString();
      const subId = `wsub_${uid}_${writtenQuestionId}`;
      const existing = (
        await listDocs<WrittenSubmission>('writtenSubmissions', mirror.writtenSubmissions, db, useFs)
      ).find(s => s.id === subId);

      const submission: WrittenSubmission = {
        id: subId,
        writtenQuestionId,
        userId: uid,
        studentName: req.authUser!.name || req.authUser!.email?.split('@')[0] || 'Student',
        studentEmail: req.authUser!.email || '',
        answerText,
        wordCount: answerText.split(/\s+/).filter(Boolean).length,
        status: nextStatus,
        awardedMarks: existing?.awardedMarks ?? null,
        adminFeedback: existing?.adminFeedback ?? null,
        reviewedBy: existing?.reviewedBy ?? null,
        reviewedAt: existing?.reviewedAt ?? null,
        submittedAt: existing?.submittedAt || nowIso,
        updatedAt: nowIso
      };

      await saveDoc('writtenSubmissions', submission, mirror.writtenSubmissions, db, useFs);
      return res.json({ success: true, submission });
    } catch (err) {
      return sendRouteError(res, 'POST /api/written/submissions', err);
    }
  });

  // -------------------------------------------------------
  // STRICTLY READ-ONLY VIVA MODE & FAVOURITES (ZERO SUBMISSION/AUDIO ENDPOINTS)
  // -------------------------------------------------------
  app.get('/api/viva/questions', requireFirebaseAuth, authenticateSession, async (req, res) => {
    try {
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId.trim() : '';
      const contentCategory =
        typeof req.query.contentCategory === 'string' ? req.query.contentCategory.trim() : '';
      const topicId = typeof req.query.topicId === 'string' ? req.query.topicId.trim() : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

      if (subjectId && subjectId !== 'all' && !isCanonicalLawSubjectId(subjectId)) {
        return res.status(400).json({ error: 'INVALID_SUBJECT_ID', message: 'Invalid subjectId.' });
      }
      if (contentCategory && contentCategory !== 'all' && !isContentCategoryKey(contentCategory)) {
        return res.status(400).json({ error: 'INVALID_CATEGORY', message: 'Invalid contentCategory.' });
      }

      if (!resolveRequiredPackageAccess) throw new Error('PACKAGE_ACCESS_RESOLVER_UNAVAILABLE');
      const requiredAccess = await resolveRequiredPackageAccess(req);
      if (requiredAccess.accessLevel === 'free' && subjectId && subjectId !== 'all' && !isSubjectAccessible(requiredAccess, subjectId)) {
        return res.status(403).json({
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(subjectId, 'bn', true)
        });
      }

      let items = (
        await listDocs<VivaQuestion>('vivaQuestions', mirror.vivaQuestions, db, useFirestore())
      ).filter(v => v.published && !v.isDeleted);

      if (requiredAccess.accessLevel === 'free') {
        items = items.filter(v => isSubjectAccessible(requiredAccess, v.subjectId));
      }
      if (subjectId && subjectId !== 'all') items = items.filter(v => v.subjectId === subjectId);
      if (contentCategory && contentCategory !== 'all') {
        items = items.filter(v => v.contentCategory === contentCategory);
      }

      const topics = Array.from(
        new Set(items.map(v => (v.topicId || '').trim()).filter(Boolean))
      ).sort((a, b) => a.localeCompare(b));

      if (topicId && topicId !== 'all') {
        items = items.filter(v => (v.topicId || '').trim() === topicId);
      }
      if (search) {
        items = items.filter(
          v =>
            v.questionBn.toLowerCase().includes(search) ||
            v.questionEn.toLowerCase().includes(search) ||
            v.modelAnswerBn.toLowerCase().includes(search) ||
            (v.statutoryReference || '').toLowerCase().includes(search) ||
            (v.topicId || '').toLowerCase().includes(search)
        );
      }
      items.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      return res.json({ items, topics, readOnly: true });
    } catch (err) {
      return sendRouteError(res, 'GET /api/viva/questions', err);
    }
  });

  app.get('/api/viva/favourites', requireFirebaseAuth, authenticateSession, async (req: AuthedReq, res) => {
    try {
      const uid = req.authUser!.uid;
      const access = resolveRequiredPackageAccess ? await resolveRequiredPackageAccess(req) : null;
      if (access && !hasPackageCapability(access, 'favourites')) {
        return res.status(403).json({
          error: 'SUBSCRIPTION_REQUIRED',
          message: 'Active student account is required for Viva favourites.'
        });
      }

      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId.trim() : '';
      if (subjectId && subjectId !== 'all' && !isCanonicalLawSubjectId(subjectId)) {
        return res.status(400).json({ error: 'INVALID_SUBJECT_ID', message: 'Invalid subjectId.' });
      }
      if (access?.accessLevel === 'free' && subjectId && subjectId !== 'all' && !isSubjectAccessible(access, subjectId)) {
        return res.status(403).json({
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(subjectId, 'bn', true)
        });
      }

      const useFs = useFirestore();
      const rawFavs: Array<{ vivaQuestionId: string; subjectId: string; createdAt: string }> = useFs
        ? (await db.collection('vivaFavourites').where('userId', '==', uid).get()).docs.map(d => {
            const data = d.data() as Record<string, unknown>;
            return {
              vivaQuestionId: String(data.vivaQuestionId || ''),
              subjectId: String(data.subjectId || ''),
              createdAt: String(data.createdAt || '')
            };
          })
        : [...(mirror.vivaFavourites[uid] || [])];

      rawFavs.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

      const vivaMap = new Map(
        (await listDocs<VivaQuestion>('vivaQuestions', mirror.vivaQuestions, db, useFs))
          .filter(v => v.published && !v.isDeleted)
          .map(v => [v.id, v])
      );

      const favourites: VivaFavouriteRecord[] = [];
      for (const fav of rawFavs) {
        const q = vivaMap.get(fav.vivaQuestionId);
        if (!q) continue;
        if (subjectId && subjectId !== 'all' && q.subjectId !== subjectId) continue;
        if (access?.accessLevel === 'free' && !isSubjectAccessible(access, q.subjectId)) continue;
        favourites.push({
          vivaQuestionId: q.id,
          subjectId: q.subjectId,
          createdAt: fav.createdAt,
          question: q
        });
      }

      return res.json({ favourites, readOnly: true });
    } catch (err) {
      return sendRouteError(res, 'GET /api/viva/favourites', err);
    }
  });

  app.post('/api/viva/favourites', requireFirebaseAuth, authenticateSession, async (req: AuthedReq, res) => {
    try {
      const uid = req.authUser!.uid;
      const access = resolveRequiredPackageAccess ? await resolveRequiredPackageAccess(req) : null;
      if (access && !hasPackageCapability(access, 'favourites')) {
        return res.status(403).json({
          error: 'SUBSCRIPTION_REQUIRED',
          message: 'Active student account is required for Viva favourites.'
        });
      }

      const vivaQuestionId = String(req.body?.vivaQuestionId || '').trim();
      if (!vivaQuestionId) {
        return res.status(400).json({ error: 'INVALID_VIVA_ID', message: 'vivaQuestionId is required.' });
      }

      const useFs = useFirestore();
      const vivaList = await listDocs<VivaQuestion>('vivaQuestions', mirror.vivaQuestions, db, useFs);
      const item = vivaList.find(v => v.id === vivaQuestionId && v.published && !v.isDeleted);
      if (!item) {
        return res.status(404).json({ error: 'VIVA_QUESTION_NOT_FOUND', message: 'Viva question not found.' });
      }
      if (access && !isSubjectAccessible(access, item.subjectId)) {
        return res.status(403).json({
          error: 'SUBJECT_LOCKED_IN_FREE_TOUR',
          message: getSubjectAccessDenialMessage(item.subjectId, 'bn', access.accessLevel === 'free')
        });
      }

      const nowIso = new Date().toISOString();
      if (useFs) {
        await db.collection('vivaFavourites').doc(`${uid}_${item.id}`).set({
          userId: uid,
          vivaQuestionId: item.id,
          subjectId: item.subjectId,
          createdAt: nowIso
        });
      } else {
        const list = (mirror.vivaFavourites[uid] || []).filter(f => f.vivaQuestionId !== item.id);
        mirror.vivaFavourites[uid] = [
          { vivaQuestionId: item.id, subjectId: item.subjectId, createdAt: nowIso },
          ...list
        ];
      }

      return res.json({
        success: true,
        favourite: {
          vivaQuestionId: item.id,
          subjectId: item.subjectId as CanonicalSubjectId,
          createdAt: nowIso,
          question: item
        },
        readOnly: true
      });
    } catch (err) {
      return sendRouteError(res, 'POST /api/viva/favourites', err);
    }
  });

  app.delete('/api/viva/favourites/:id', requireFirebaseAuth, authenticateSession, async (req: AuthedReq, res) => {
    try {
      const uid = req.authUser!.uid;
      const access = resolveRequiredPackageAccess ? await resolveRequiredPackageAccess(req) : null;
      if (access && !hasPackageCapability(access, 'favourites')) {
        return res.status(403).json({
          error: 'SUBSCRIPTION_REQUIRED',
          message: 'Active student account is required for Viva favourites.'
        });
      }

      const vivaQuestionId = decodeURIComponent(String(req.params.id || '')).trim();
      if (!vivaQuestionId) {
        return res.status(400).json({ error: 'INVALID_VIVA_ID', message: 'vivaQuestionId is required.' });
      }

      if (useFirestore()) {
        await db.collection('vivaFavourites').doc(`${uid}_${vivaQuestionId}`).delete();
      } else {
        mirror.vivaFavourites[uid] = (mirror.vivaFavourites[uid] || []).filter(
          f => f.vivaQuestionId !== vivaQuestionId
        );
      }

      return res.json({ success: true, deleted: true, vivaQuestionId });
    } catch (err) {
      return sendRouteError(res, 'DELETE /api/viva/favourites/:id', err);
    }
  });

  // -------------------------------------------------------
  // OWNER ADMIN: WRITTEN Q&A + SUBMISSION GRADING + READ-ONLY VIVA Q&A
  // -------------------------------------------------------
  app.get('/api/admin/written/questions', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId.trim() : '';
      const contentCategory =
        typeof req.query.contentCategory === 'string' ? req.query.contentCategory.trim() : '';
      const includeDeleted = req.query.includeDeleted === '1';

      let items = await listDocs<WrittenQuestion>('writtenQuestions', mirror.writtenQuestions, db, useFirestore());
      if (!includeDeleted) items = items.filter(q => !q.isDeleted);
      if (subjectId && subjectId !== 'all') items = items.filter(q => q.subjectId === subjectId);
      if (contentCategory && contentCategory !== 'all') items = items.filter(q => q.contentCategory === contentCategory);
      items.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      return res.json({ items });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/written/questions', err);
    }
  });

  app.post('/api/admin/written/questions', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthedReq, res) => {
    try {
      const body = req.body || {};
      const subjectId = String(body.subjectId || 'sub_cpc').trim();
      const contentCategory = String(body.contentCategory || 'question_answer').trim();
      const titleBn = String(body.titleBn || body.titleEn || '').trim().slice(0, 240);
      const promptBn = String(body.promptBn || body.promptEn || titleBn).trim();
      const modelAnswerBn = String(body.modelAnswerBn || body.modelAnswerEn || '').trim();

      if (!isCanonicalLawSubjectId(subjectId) || !isContentCategoryKey(contentCategory) || !titleBn || !modelAnswerBn) {
        return res.status(400).json({
          error: 'INVALID_WRITTEN_QUESTION',
          message: 'Valid subjectId, contentCategory, titleBn, and modelAnswerBn are required.'
        });
      }

      const useFs = useFirestore();
      const nowIso = new Date().toISOString();
      const id =
        typeof body.id === 'string' && body.id.trim()
          ? body.id.trim().slice(0, 128)
          : `wq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const existing = (
        await listDocs<WrittenQuestion>('writtenQuestions', mirror.writtenQuestions, db, useFs)
      ).find(q => q.id === id);

      const question: WrittenQuestion = {
        id,
        subjectId,
        contentCategory,
        chapterId: typeof body.chapterId === 'string' && body.chapterId.trim() ? body.chapterId.trim() : undefined,
        topicId: typeof body.topicId === 'string' && body.topicId.trim() ? body.topicId.trim() : undefined,
        titleBn,
        titleEn: String(body.titleEn || titleBn).trim().slice(0, 240),
        promptBn,
        promptEn: String(body.promptEn || promptBn).trim(),
        modelAnswerBn,
        modelAnswerEn: String(body.modelAnswerEn || modelAnswerBn).trim(),
        statutoryReference: typeof body.statutoryReference === 'string' ? body.statutoryReference.trim() : '',
        maxMarks: Math.max(1, Math.min(100, Number(body.maxMarks || 15))),
        published: body.published !== false,
        isDeleted: false,
        deletedAt: null,
        deletedBy: null,
        createdBy: existing?.createdBy || req.authUser!.email || req.authUser!.uid,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso
      };

      await saveDoc('writtenQuestions', question, mirror.writtenQuestions, db, useFs);
      return res.json({ success: true, item: question });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/written/questions', err);
    }
  });

  app.delete('/api/admin/written/questions/:id', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthedReq, res) => {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      const permanent = req.query.permanent === 'true';
      const useFs = useFirestore();
      const items = await listDocs<WrittenQuestion>('writtenQuestions', mirror.writtenQuestions, db, useFs);
      const existing = items.find(q => q.id === id);
      if (!existing) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Written question not found.' });
      }
      const nowIso = new Date().toISOString();
      if (permanent) {
        await deleteDoc('writtenQuestions', id, mirror.writtenQuestions, db, useFs);
      } else {
        const softDeleted: WrittenQuestion = {
          ...existing,
          isDeleted: true,
          deletedAt: nowIso,
          deletedBy: req.authUser!.uid,
          updatedAt: nowIso
        };
        await saveDoc('writtenQuestions', softDeleted, mirror.writtenQuestions, db, useFs);
      }
      const audit: ContentTrashAuditEntry = {
        id: `tr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        entityType: 'written_question',
        entityId: existing.id,
        subjectId: existing.subjectId,
        contentCategory: existing.contentCategory,
        titlePreview: existing.titleBn.slice(0, 120),
        action: permanent ? 'PERMANENT_DELETE' : 'SOFT_DELETE',
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email || '',
        timestamp: nowIso
      };
      await saveDoc('contentTrashAudit', audit, mirror.contentTrashAudit, db, useFs);
      return res.json({ success: true, deleted: true, softDeleted: !permanent });
    } catch (err) {
      return sendRouteError(res, 'DELETE /api/admin/written/questions/:id', err);
    }
  });

  app.get('/api/admin/written/submissions', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const writtenQuestionId =
        typeof req.query.writtenQuestionId === 'string' ? req.query.writtenQuestionId.trim() : '';
      let submissions = await listDocs<WrittenSubmission>(
        'writtenSubmissions',
        mirror.writtenSubmissions,
        db,
        useFirestore()
      );
      if (statusFilter && statusFilter !== 'all') {
        submissions = submissions.filter(s => s.status === statusFilter);
      }
      if (writtenQuestionId) {
        submissions = submissions.filter(s => s.writtenQuestionId === writtenQuestionId);
      }
      submissions.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      return res.json({ submissions });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/written/submissions', err);
    }
  });

  app.post('/api/admin/written/submissions/:id/review', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthedReq, res) => {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      const useFs = useFirestore();
      const submissions = await listDocs<WrittenSubmission>(
        'writtenSubmissions',
        mirror.writtenSubmissions,
        db,
        useFs
      );
      const existing = submissions.find(s => s.id === id);
      if (!existing) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Submission not found.' });
      }
      const nowIso = new Date().toISOString();
      const awardedMarks =
        req.body?.awardedMarks !== undefined && req.body?.awardedMarks !== null
          ? Math.max(0, Number(req.body.awardedMarks))
          : null;
      const adminFeedback =
        typeof req.body?.adminFeedback === 'string' ? req.body.adminFeedback.trim().slice(0, 4000) : '';
      const updated: WrittenSubmission = {
        ...existing,
        status: 'reviewed',
        awardedMarks,
        adminFeedback,
        reviewedBy: req.authUser!.email || req.authUser!.uid,
        reviewedAt: nowIso,
        updatedAt: nowIso
      };
      await saveDoc('writtenSubmissions', updated, mirror.writtenSubmissions, db, useFs);
      return res.json({ success: true, submission: updated });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/written/submissions/:id/review', err);
    }
  });

  app.get('/api/admin/viva/questions', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId.trim() : '';
      const contentCategory =
        typeof req.query.contentCategory === 'string' ? req.query.contentCategory.trim() : '';
      const includeDeleted = req.query.includeDeleted === '1';

      let items = await listDocs<VivaQuestion>('vivaQuestions', mirror.vivaQuestions, db, useFirestore());
      if (!includeDeleted) items = items.filter(v => !v.isDeleted);
      if (subjectId && subjectId !== 'all') items = items.filter(v => v.subjectId === subjectId);
      if (contentCategory && contentCategory !== 'all') items = items.filter(v => v.contentCategory === contentCategory);
      items.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      return res.json({ items, readOnly: true });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/viva/questions', err);
    }
  });

  app.post('/api/admin/viva/questions', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthedReq, res) => {
    try {
      const body = req.body || {};
      const subjectId = String(body.subjectId || 'sub_cpc').trim();
      const contentCategory = String(body.contentCategory || 'question_answer').trim();
      const questionBn = String(body.questionBn || body.questionEn || '').trim();
      const modelAnswerBn = String(body.modelAnswerBn || body.modelAnswerEn || '').trim();

      if (!isCanonicalLawSubjectId(subjectId) || !isContentCategoryKey(contentCategory) || !questionBn || !modelAnswerBn) {
        return res.status(400).json({
          error: 'INVALID_VIVA_QUESTION',
          message: 'Valid subjectId, contentCategory, questionBn, and modelAnswerBn are required.'
        });
      }

      const useFs = useFirestore();
      const nowIso = new Date().toISOString();
      const id =
        typeof body.id === 'string' && body.id.trim()
          ? body.id.trim().slice(0, 128)
          : `vq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const existing = (
        await listDocs<VivaQuestion>('vivaQuestions', mirror.vivaQuestions, db, useFs)
      ).find(v => v.id === id);

      const viva: VivaQuestion = {
        id,
        subjectId,
        contentCategory,
        chapterId: typeof body.chapterId === 'string' && body.chapterId.trim() ? body.chapterId.trim() : undefined,
        topicId: typeof body.topicId === 'string' && body.topicId.trim() ? body.topicId.trim() : undefined,
        relatedWrittenId:
          typeof body.relatedWrittenId === 'string' && body.relatedWrittenId.trim()
            ? body.relatedWrittenId.trim()
            : null,
        questionBn,
        questionEn: String(body.questionEn || questionBn).trim(),
        modelAnswerBn,
        modelAnswerEn: String(body.modelAnswerEn || modelAnswerBn).trim(),
        statutoryReference: typeof body.statutoryReference === 'string' ? body.statutoryReference.trim() : '',
        examinerTipBn: typeof body.examinerTipBn === 'string' ? body.examinerTipBn.trim() : '',
        examinerTipEn: typeof body.examinerTipEn === 'string' ? body.examinerTipEn.trim() : '',
        published: body.published !== false,
        isDeleted: false,
        deletedAt: null,
        deletedBy: null,
        createdBy: existing?.createdBy || req.authUser!.email || req.authUser!.uid,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso
      };

      await saveDoc('vivaQuestions', viva, mirror.vivaQuestions, db, useFs);
      return res.json({ success: true, item: viva });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/viva/questions', err);
    }
  });

  app.delete('/api/admin/viva/questions/:id', requireFirebaseAuth, requireOwnerAdmin, async (req: AuthedReq, res) => {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      const permanent = req.query.permanent === 'true';
      const useFs = useFirestore();
      const items = await listDocs<VivaQuestion>('vivaQuestions', mirror.vivaQuestions, db, useFs);
      const existing = items.find(v => v.id === id);
      if (!existing) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Viva question not found.' });
      }
      const nowIso = new Date().toISOString();
      if (permanent) {
        await deleteDoc('vivaQuestions', id, mirror.vivaQuestions, db, useFs);
      } else {
        const softDeleted: VivaQuestion = {
          ...existing,
          isDeleted: true,
          deletedAt: nowIso,
          deletedBy: req.authUser!.uid,
          updatedAt: nowIso
        };
        await saveDoc('vivaQuestions', softDeleted, mirror.vivaQuestions, db, useFs);
      }
      const audit: ContentTrashAuditEntry = {
        id: `tr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        entityType: 'viva_question',
        entityId: existing.id,
        subjectId: existing.subjectId,
        contentCategory: existing.contentCategory,
        titlePreview: existing.questionBn.slice(0, 120),
        action: permanent ? 'PERMANENT_DELETE' : 'SOFT_DELETE',
        actorUid: req.authUser!.uid,
        actorEmail: req.authUser!.email || '',
        timestamp: nowIso
      };
      await saveDoc('contentTrashAudit', audit, mirror.contentTrashAudit, db, useFs);
      return res.json({ success: true, deleted: true, softDeleted: !permanent });
    } catch (err) {
      return sendRouteError(res, 'DELETE /api/admin/viva/questions/:id', err);
    }
  });
}
