import type { Express, Request, Response, NextFunction } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import { INITIAL_SUBJECTS } from '../../src/data/mockData.ts';
import type {
  AuditLog,
  Exam,
  ExamType,
  PreviousYearQuestion,
  QuestionDifficulty,
  QuestionStatus,
  ServerQuestion
} from '../../src/types/index.ts';
import { normalizeText, parseCorrectOption } from '../../src/utils/csvParser.ts';
import {
  MIN_PREVIOUS_EXAM_YEAR,
  normalizeDifficulty,
  parseValidExamYear,
  resolveCanonicalPreviousYearSubject
} from '../../src/utils/previousYearCsvParser.ts';
import {
  getAllQuestionsAuthoritative,
  invalidateQuestionBankCache,
  saveExamSnapshotsExpress,
  type MemoryMirror
} from '../services/firestoreBackend.ts';

export interface UnifiedAdminExpressDeps {
  app: Express;
  db: Firestore;
  mirror: MemoryMirror;
  useFirestore: () => boolean;
  allowMemoryFallback: boolean;
  requireFirebaseAuth: (req: Request, res: Response, next: NextFunction) => void;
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

const CANONICAL_SUBJECT_IDS = new Set(INITIAL_SUBJECTS.map(s => s.id));
const MAX_MODEL_TEST_QUESTIONS = 500;
const PYQ_META_DOC_ID = 'previousYearQuestionBankVersion';

type UnifiedExpressQuestion = ServerQuestion & {
  bankType: 'general' | 'previous_year';
  sourceType: 'general' | 'previous_year';
  examYear?: number;
};

function shuffleFisherYates<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function deduplicateUnifiedQuestions(items: UnifiedExpressQuestion[]): UnifiedExpressQuestion[] {
  const out: UnifiedExpressQuestion[] = [];
  const seenIds = new Set<string>();
  const seenStems = new Set<string>();
  for (const item of items) {
    if (!item || !item.id || seenIds.has(item.id)) continue;
    const norm = normalizeText(item.questionBn || item.questionEn || '');
    if (norm.length >= 6 && seenStems.has(norm)) continue;
    seenIds.add(item.id);
    if (norm.length >= 6) seenStems.add(norm);
    out.push(item);
  }
  return out;
}

function parseYearsInput(rawSingle?: unknown, rawMulti?: unknown): number[] | undefined {
  const out: number[] = [];
  const pushVal = (v: unknown) => {
    const parsed = parseValidExamYear(v);
    if (parsed === null) {
      throw Object.assign(
        new Error(`Year filter must be an integer >= ${MIN_PREVIOUS_EXAM_YEAR}.`),
        { statusCode: 400, code: 'INVALID_EXAM_YEAR' }
      );
    }
    out.push(parsed);
  };
  if (typeof rawSingle === 'string' && rawSingle.trim() && rawSingle.trim() !== 'all') {
    pushVal(rawSingle.trim());
  }
  if (typeof rawMulti === 'string' && rawMulti.trim() && rawMulti.trim() !== 'all') {
    for (const part of rawMulti.split(',').map(p => p.trim()).filter(Boolean)) {
      pushVal(part);
    }
  } else if (Array.isArray(rawMulti)) {
    for (const part of rawMulti) pushVal(part);
  }
  const unique = Array.from(new Set(out));
  return unique.length > 0 ? unique : undefined;
}

function parseSubjectsInput(rawSingle?: unknown, rawMulti?: unknown): string[] | undefined {
  const out: string[] = [];
  const pushToken = (tok: string) => {
    const resolved = resolveCanonicalPreviousYearSubject(tok, INITIAL_SUBJECTS);
    if (!resolved || !CANONICAL_SUBJECT_IDS.has(resolved.subjectId)) {
      throw Object.assign(
        new Error(`Invalid subject "${tok}". Must be one of the 7 official subjects.`),
        { statusCode: 400, code: 'INVALID_SUBJECT_ID' }
      );
    }
    out.push(resolved.subjectId);
  };
  if (typeof rawSingle === 'string' && rawSingle.trim() && rawSingle.trim() !== 'all') {
    pushToken(rawSingle.trim());
  }
  if (typeof rawMulti === 'string' && rawMulti.trim() && rawMulti.trim() !== 'all') {
    for (const part of rawMulti.split(',').map(p => p.trim()).filter(Boolean)) {
      pushToken(part);
    }
  } else if (Array.isArray(rawMulti)) {
    for (const part of rawMulti) pushToken(String(part));
  }
  const unique = Array.from(new Set(out));
  return unique.length > 0 ? unique : undefined;
}

function normalizeStatus(raw: unknown): QuestionStatus {
  if (raw === 'draft' || raw === 'reviewed' || raw === 'published') return raw;
  return 'published';
}

function validateAndNormalizePyqInput(
  raw: Record<string, unknown>,
  nowIso: string,
  creatorLabel: string
): PreviousYearQuestion & { correctOptionIndex: number; explanationBn: string; explanationEn: string } {
  const parsedYear = parseValidExamYear(raw.examYear ?? raw.year);
  if (parsedYear === null) {
    throw Object.assign(
      new Error(`Valid examination year (>= ${MIN_PREVIOUS_EXAM_YEAR}) is required.`),
      { statusCode: 400, code: 'INVALID_EXAM_YEAR' }
    );
  }

  const rawSub = String(raw.subjectId ?? raw.subject ?? '').trim();
  const resolvedSub = resolveCanonicalPreviousYearSubject(rawSub, INITIAL_SUBJECTS);
  if (!resolvedSub || !CANONICAL_SUBJECT_IDS.has(resolvedSub.subjectId)) {
    throw Object.assign(
      new Error('Subject must match one of the 7 official Sanad Prep BD subjects.'),
      { statusCode: 400, code: 'INVALID_SUBJECT_ID' }
    );
  }

  const questionBn = String(raw.questionBn ?? raw.question ?? '').trim();
  if (questionBn.length < 3 || questionBn.length > 1000) {
    throw Object.assign(
      new Error('Question text is required and must be 3 to 1000 characters.'),
      { statusCode: 400, code: 'INVALID_QUESTION' }
    );
  }
  const questionEn = (String(raw.questionEn ?? '').trim() || questionBn).slice(0, 1000);

  let optionsBn: string[] = [];
  if (Array.isArray(raw.optionsBn) && raw.optionsBn.length === 4) {
    optionsBn = raw.optionsBn.map(o => String(o ?? '').trim());
  } else if (Array.isArray(raw.options) && raw.options.length === 4) {
    optionsBn = raw.options.map(o => String(o ?? '').trim());
  } else if (
    raw.optionA !== undefined &&
    raw.optionB !== undefined &&
    raw.optionC !== undefined &&
    raw.optionD !== undefined
  ) {
    optionsBn = [
      String(raw.optionA ?? '').trim(),
      String(raw.optionB ?? '').trim(),
      String(raw.optionC ?? '').trim(),
      String(raw.optionD ?? '').trim()
    ];
  }
  if (optionsBn.length !== 4 || optionsBn.some(o => !o)) {
    throw Object.assign(
      new Error('Exactly 4 non-empty options (A-D) are required.'),
      { statusCode: 400, code: 'INVALID_OPTIONS' }
    );
  }

  const rawOptsEn = Array.isArray(raw.optionsEn) ? raw.optionsEn.map(o => String(o ?? '').trim()) : [];
  const optionsEn = rawOptsEn.length === 4 && rawOptsEn.every(Boolean) ? rawOptsEn : [...optionsBn];

  let correctOptionIndex: number | null = null;
  if (
    typeof raw.correctOptionIndex === 'number' &&
    Number.isInteger(raw.correctOptionIndex) &&
    raw.correctOptionIndex >= 0 &&
    raw.correctOptionIndex <= 3
  ) {
    correctOptionIndex = raw.correctOptionIndex;
  } else if (raw.correctAnswer !== undefined || raw.correctOptionIndex !== undefined) {
    const resAns = parseCorrectOption(String(raw.correctAnswer ?? raw.correctOptionIndex ?? '').trim(), [
      optionsBn[0],
      optionsBn[1],
      optionsBn[2],
      optionsBn[3]
    ]);
    if (resAns) correctOptionIndex = resAns.index;
  }
  if (correctOptionIndex === null) {
    throw Object.assign(
      new Error('correctOptionIndex must be 0, 1, 2, or 3.'),
      { statusCode: 400, code: 'INVALID_CORRECT_OPTION' }
    );
  }

  const rawId = typeof raw.id === 'string' ? raw.id.trim() : '';
  const id =
    rawId || `pyq_${parsedYear}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const topicId = String(raw.topicId ?? raw.topic ?? '').trim().slice(0, 200);
  const legalReference = String(raw.legalReference ?? raw.source ?? '').trim().slice(0, 300);
  const explanationBn = String(raw.explanationBn ?? raw.explanation ?? '').trim().slice(0, 2000);
  const explanationEn = (String(raw.explanationEn ?? '').trim() || explanationBn).slice(0, 2000);

  return {
    id,
    examYear: parsedYear,
    subjectId: resolvedSub.subjectId,
    ...(topicId ? { topicId } : {}),
    questionBn,
    questionEn,
    optionsBn,
    optionsEn,
    legalReference,
    difficulty: normalizeDifficulty(raw.difficulty),
    status: normalizeStatus(raw.status),
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt.trim() ? raw.createdAt.trim() : nowIso,
    updatedAt: nowIso,
    createdBy: typeof raw.createdBy === 'string' && raw.createdBy.trim() ? raw.createdBy.trim() : creatorLabel,
    correctOptionIndex,
    explanationBn,
    explanationEn
  };
}

export function registerUnifiedAdminRoutes(deps: UnifiedAdminExpressDeps): void {
  const {
    app,
    db,
    mirror,
    useFirestore,
    allowMemoryFallback,
    requireFirebaseAuth,
    requireOwnerAdmin,
    sendRouteError,
    questionBankCacheTtlMs
  } = deps;

  const loadPyqAdminList = async (): Promise<UnifiedExpressQuestion[]> => {
    if (useFirestore()) {
      const [qSnap, kSnap] = await Promise.all([
        db.collection('previousYearQuestions').get(),
        db.collection('previousYearQuestionKeys').get()
      ]);
      const kMap = new Map<string, Record<string, unknown>>();
      kSnap.docs.forEach(d => kMap.set(d.id, d.data() as Record<string, unknown>));
      return qSnap.docs.map(d => {
        const raw = d.data() as Record<string, unknown>;
        const k = kMap.get(d.id);
        return {
          id: d.id,
          subjectId: String(raw.subjectId ?? ''),
          ...(typeof raw.topicId === 'string' && raw.topicId ? { topicId: raw.topicId } : {}),
          bankType: 'previous_year' as const,
          sourceType: 'previous_year' as const,
          examYear: Number(raw.examYear || MIN_PREVIOUS_EXAM_YEAR),
          questionBn: String(raw.questionBn ?? ''),
          questionEn: String(raw.questionEn ?? raw.questionBn ?? ''),
          optionsBn: Array.isArray(raw.optionsBn) ? raw.optionsBn.map(String) : [],
          optionsEn: Array.isArray(raw.optionsEn) ? raw.optionsEn.map(String) : [],
          legalReference: String(k?.legalReference ?? raw.legalReference ?? ''),
          difficulty: normalizeDifficulty(raw.difficulty),
          status: normalizeStatus(raw.status),
          isDemoSample: false,
          createdAt: String(raw.createdAt ?? ''),
          updatedAt: String(raw.updatedAt ?? ''),
          ...(typeof raw.createdBy === 'string' ? { createdBy: raw.createdBy } : {}),
          correctOptionIndex: Number(k?.correctOptionIndex ?? raw.correctOptionIndex ?? 0),
          explanationBn: String(k?.explanationBn ?? raw.explanationBn ?? ''),
          explanationEn: String(k?.explanationEn ?? raw.explanationEn ?? '')
        };
      });
    }

    if (!allowMemoryFallback) {
      throw new Error('FIRESTORE_UNAVAILABLE');
    }

    return (mirror.previousYearQuestions || []).map(q => ({
      ...q,
      bankType: 'previous_year' as const,
      sourceType: 'previous_year' as const,
      examYear: Number(q.examYear || MIN_PREVIOUS_EXAM_YEAR),
      isDemoSample: false,
      correctOptionIndex: q.correctOptionIndex ?? 0,
      explanationBn: q.explanationBn ?? '',
      explanationEn: q.explanationEn ?? q.explanationBn ?? ''
    }));
  };

  const loadGeneralAdminList = async (): Promise<UnifiedExpressQuestion[]> => {
    const list = await getAllQuestionsAuthoritative(
      mirror,
      db,
      allowMemoryFallback,
      useFirestore(),
      { ttlMs: questionBankCacheTtlMs }
    );
    return list.map(q => ({
      ...q,
      bankType: 'general' as const,
      sourceType: 'general' as const
    }));
  };

  const computePyqStats = (pyqList: UnifiedExpressQuestion[]) => {
    const subjectCounts: Record<string, number> = {};
    for (const s of INITIAL_SUBJECTS) subjectCounts[s.id] = 0;
    const yearCounts: Record<string, number> = {};
    const topicsSet = new Set<string>();
    for (const q of pyqList) {
      if (q.subjectId in subjectCounts) subjectCounts[q.subjectId] += 1;
      if (q.examYear) yearCounts[String(q.examYear)] = (yearCounts[String(q.examYear)] || 0) + 1;
      if (q.topicId) topicsSet.add(q.topicId);
    }
    const yearsAvailable = Object.keys(yearCounts)
      .map(Number)
      .filter(Number.isInteger)
      .sort((a, b) => b - a);
    return {
      totalAll: pyqList.length,
      subjectCounts,
      yearCounts,
      yearsAvailable,
      topics: Array.from(topicsSet).sort()
    };
  };

  // 1. GET /api/admin/previous-year-bank
  app.get('/api/admin/previous-year-bank', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const years = parseYearsInput(req.query.year, req.query.years);
      const subjectIds = parseSubjectsInput(req.query.subjectId, req.query.subjectIds);
      const topic = typeof req.query.topic === 'string' ? req.query.topic.trim().toLowerCase() : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
      const rawDiff = typeof req.query.difficulty === 'string' ? req.query.difficulty.trim() : '';
      const difficulty =
        rawDiff === 'easy' || rawDiff === 'medium' || rawDiff === 'hard'
          ? (rawDiff as QuestionDifficulty)
          : undefined;
      const limit = Math.max(1, Math.min(5000, Number(req.query.limit ?? 200) || 200));
      const offset = Math.max(0, Number(req.query.offset ?? 0) || 0);

      const allPyq = await loadPyqAdminList();
      const baseStats = computePyqStats(allPyq);

      const matchWithoutSub = (q: UnifiedExpressQuestion) => {
        if (years && (!q.examYear || !years.includes(q.examYear))) return false;
        if (difficulty && q.difficulty !== difficulty) return false;
        if (topic && !(q.topicId || '').toLowerCase().includes(topic)) return false;
        if (search) {
          const hay = `${q.questionBn} ${q.questionEn} ${q.topicId || ''} ${q.legalReference || ''} ${q.id}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      };

      const filteredSubjectCounts: Record<string, number> = {};
      for (const s of INITIAL_SUBJECTS) filteredSubjectCounts[s.id] = 0;
      const filtered: UnifiedExpressQuestion[] = [];
      for (const q of allPyq) {
        if (!matchWithoutSub(q)) continue;
        if (q.subjectId in filteredSubjectCounts) filteredSubjectCounts[q.subjectId] += 1;
        if (subjectIds && !subjectIds.includes(q.subjectId)) continue;
        filtered.push(q);
      }

      filtered.sort(
        (a, b) =>
          (b.examYear || 0) - (a.examYear || 0) ||
          a.subjectId.localeCompare(b.subjectId) ||
          a.id.localeCompare(b.id)
      );
      const sliced = filtered.slice(offset, offset + limit);

      return res.json({
        questions: sliced,
        total: filtered.length,
        totalAll: baseStats.totalAll,
        subjectCounts: baseStats.subjectCounts,
        filteredSubjectCounts,
        yearCounts: baseStats.yearCounts,
        yearsAvailable: baseStats.yearsAvailable,
        topics: baseStats.topics,
        limit,
        offset,
        hasMore: offset + sliced.length < filtered.length,
        source: useFirestore() ? 'firestore' : 'memory'
      });
    } catch (err) {
      const e = err as { statusCode?: number; code?: string; message?: string };
      if (e.statusCode === 400) {
        return res.status(400).json({ error: e.code || 'INVALID_REQUEST', message: e.message });
      }
      return sendRouteError(res, 'GET /api/admin/previous-year-bank', err);
    }
  });

  // 2. POST /api/admin/previous-year-bank
  app.post('/api/admin/previous-year-bank', requireFirebaseAuth, requireOwnerAdmin, async (req: Request & { authUser?: { uid: string; email?: string; name?: string } }, res) => {
    try {
      const nowIso = new Date().toISOString();
      const creator = req.authUser?.email || req.authUser?.name || 'Owner Admin';
      const normalized = validateAndNormalizePyqInput((req.body || {}) as Record<string, unknown>, nowIso, creator);
      const { correctOptionIndex, explanationBn, explanationEn, ...sanitized } = normalized;

      if (useFirestore()) {
        const batch = db.batch();
        batch.set(db.collection('previousYearQuestions').doc(normalized.id), sanitized);
        batch.set(db.collection('previousYearQuestionKeys').doc(normalized.id), {
          id: normalized.id,
          examYear: normalized.examYear,
          subjectId: normalized.subjectId,
          correctOptionIndex,
          explanationBn,
          explanationEn,
          legalReference: normalized.legalReference || '',
          updatedAt: nowIso
        });
        batch.set(db.collection('config').doc(PYQ_META_DOC_ID), { updatedAt: nowIso }, { merge: true });
        await batch.commit();
      } else {
        if (!allowMemoryFallback) return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        const idx = mirror.previousYearQuestions.findIndex(q => q.id === normalized.id);
        if (idx >= 0) mirror.previousYearQuestions[idx] = normalized;
        else mirror.previousYearQuestions.unshift(normalized);
      }

      const stats = computePyqStats(await loadPyqAdminList());
      return res.json({
        success: true,
        question: normalized,
        subjectCounts: stats.subjectCounts,
        yearCounts: stats.yearCounts,
        totalAll: stats.totalAll
      });
    } catch (err) {
      const e = err as { statusCode?: number; code?: string; message?: string };
      if (e.statusCode === 400) {
        return res.status(400).json({ error: e.code || 'INVALID_REQUEST', message: e.message });
      }
      return sendRouteError(res, 'POST /api/admin/previous-year-bank', err);
    }
  });

  // 3. DELETE /api/admin/previous-year-bank/:id
  app.delete('/api/admin/previous-year-bank/:id', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      if (!id) return res.status(400).json({ error: 'INVALID_QUESTION_ID', message: 'Valid id required.' });

      if (useFirestore()) {
        const batch = db.batch();
        batch.delete(db.collection('previousYearQuestions').doc(id));
        batch.delete(db.collection('previousYearQuestionKeys').doc(id));
        batch.set(db.collection('config').doc(PYQ_META_DOC_ID), { updatedAt: new Date().toISOString() }, { merge: true });
        await batch.commit();
      } else {
        if (!allowMemoryFallback) return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        mirror.previousYearQuestions = mirror.previousYearQuestions.filter(q => q.id !== id);
      }

      const stats = computePyqStats(await loadPyqAdminList());
      return res.json({
        success: true,
        deletedId: id,
        subjectCounts: stats.subjectCounts,
        yearCounts: stats.yearCounts,
        totalAll: stats.totalAll
      });
    } catch (err) {
      return sendRouteError(res, 'DELETE /api/admin/previous-year-bank/:id', err);
    }
  });

  // 4. POST /api/admin/previous-year-bank/import
  app.post('/api/admin/previous-year-bank/import', requireFirebaseAuth, requireOwnerAdmin, async (req: Request & { authUser?: { uid: string; email?: string; name?: string } }, res) => {
    try {
      const rawItems = req.body?.items;
      const skipDuplicates = req.body?.skipDuplicates !== false;
      if (!Array.isArray(rawItems) || rawItems.length === 0) {
        return res.status(400).json({ error: 'EMPTY_IMPORT', message: 'items array is required.' });
      }

      const existing = await loadPyqAdminList();
      const existingNorm = new Set(existing.map(q => normalizeText(q.questionBn)).filter(Boolean));
      const batchNorm = new Set<string>();
      const nowIso = new Date().toISOString();
      const creator = req.authUser?.email || req.authUser?.name || 'Owner Admin';

      const errors: Array<{ rowIndex: number; message: string }> = [];
      const duplicates: Array<{ rowIndex: number; questionBn: string; reason: string }> = [];
      const toPersist: Array<PreviousYearQuestion & { correctOptionIndex: number; explanationBn: string; explanationEn: string }> = [];

      for (let i = 0; i < rawItems.length; i++) {
        try {
          const normalized = validateAndNormalizePyqInput(
            (rawItems[i] || {}) as Record<string, unknown>,
            nowIso,
            creator
          );
          const norm = normalizeText(normalized.questionBn);
          if (norm.length >= 5 && (existingNorm.has(norm) || batchNorm.has(norm))) {
            duplicates.push({
              rowIndex: i + 1,
              questionBn: normalized.questionBn.slice(0, 80),
              reason: existingNorm.has(norm) ? 'Already exists in PYQ Bank' : 'Duplicate inside batch'
            });
            if (skipDuplicates) continue;
            errors.push({ rowIndex: i + 1, message: 'Duplicate question' });
            continue;
          }
          batchNorm.add(norm);
          toPersist.push(normalized);
        } catch (e) {
          errors.push({ rowIndex: i + 1, message: e instanceof Error ? e.message : 'Validation failed' });
        }
      }

      if (toPersist.length > 0) {
        if (useFirestore()) {
          for (let i = 0; i < toPersist.length; i += 180) {
            const batch = db.batch();
            for (const entry of toPersist.slice(i, i + 180)) {
              const { correctOptionIndex, explanationBn, explanationEn, ...sanitized } = entry;
              batch.set(db.collection('previousYearQuestions').doc(entry.id), sanitized);
              batch.set(db.collection('previousYearQuestionKeys').doc(entry.id), {
                id: entry.id,
                examYear: entry.examYear,
                subjectId: entry.subjectId,
                correctOptionIndex,
                explanationBn,
                explanationEn,
                legalReference: entry.legalReference || '',
                updatedAt: nowIso
              });
            }
            await batch.commit();
          }
        } else {
          if (!allowMemoryFallback) return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
          mirror.previousYearQuestions.unshift(...toPersist);
        }
      }

      const stats = computePyqStats(await loadPyqAdminList());
      return res.json({
        success: true,
        importedCount: toPersist.length,
        duplicateCount: duplicates.length,
        invalidCount: errors.length,
        errors: errors.slice(0, 200),
        duplicates: duplicates.slice(0, 200),
        subjectCounts: stats.subjectCounts,
        yearCounts: stats.yearCounts,
        totalAll: stats.totalAll
      });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/previous-year-bank/import', err);
    }
  });

  // 5. POST /api/admin/previous-year-bank/sync-cache
  app.post('/api/admin/previous-year-bank/sync-cache', requireFirebaseAuth, requireOwnerAdmin, async (_req, res) => {
    try {
      const stats = computePyqStats(await loadPyqAdminList());
      return res.json({
        success: true,
        questionCount: stats.totalAll,
        synced: true,
        subjectCounts: stats.subjectCounts,
        yearCounts: stats.yearCounts,
        totalAll: stats.totalAll
      });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/previous-year-bank/sync-cache', err);
    }
  });

  // 6. GET /api/admin/question-bank/unified
  app.get('/api/admin/question-bank/unified', requireFirebaseAuth, requireOwnerAdmin, async (req, res) => {
    try {
      const rawSource = String(req.query.source ?? 'all').trim();
      if (rawSource !== 'all' && rawSource !== 'general' && rawSource !== 'previous_year') {
        return res.status(400).json({ error: 'INVALID_SOURCE', message: 'Invalid source filter.' });
      }
      const source = rawSource as 'all' | 'general' | 'previous_year';
      const years = parseYearsInput(req.query.year, req.query.years);
      const subjectIds = parseSubjectsInput(req.query.subjectId, req.query.subjectIds);
      const difficulty =
        req.query.difficulty === 'easy' || req.query.difficulty === 'medium' || req.query.difficulty === 'hard'
          ? (req.query.difficulty as QuestionDifficulty)
          : undefined;
      const status =
        req.query.status === 'draft' || req.query.status === 'reviewed' || req.query.status === 'published'
          ? (req.query.status as QuestionStatus)
          : undefined;
      const topic = typeof req.query.topic === 'string' ? req.query.topic.trim().toLowerCase() : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
      const limit = Math.max(1, Math.min(5000, Number(req.query.limit ?? 50) || 50));
      const offset = Math.max(0, Number(req.query.offset ?? 0) || 0);

      const [generalList, pyqList] = await Promise.all([loadGeneralAdminList(), loadPyqAdminList()]);
      const allUnified = [...pyqList, ...generalList];

      const subjectCounts: Record<string, number> = {};
      const generalSubjectCounts: Record<string, number> = {};
      const previousYearSubjectCounts: Record<string, number> = {};
      const filteredSubjectCounts: Record<string, number> = {};
      for (const s of INITIAL_SUBJECTS) {
        subjectCounts[s.id] = 0;
        generalSubjectCounts[s.id] = 0;
        previousYearSubjectCounts[s.id] = 0;
        filteredSubjectCounts[s.id] = 0;
      }

      for (const q of generalList) {
        if (q.subjectId in generalSubjectCounts) {
          generalSubjectCounts[q.subjectId] += 1;
          subjectCounts[q.subjectId] += 1;
        }
      }
      const yearCounts: Record<string, number> = {};
      for (const q of pyqList) {
        if (q.subjectId in previousYearSubjectCounts) {
          previousYearSubjectCounts[q.subjectId] += 1;
          subjectCounts[q.subjectId] += 1;
        }
        if (q.examYear) yearCounts[String(q.examYear)] = (yearCounts[String(q.examYear)] || 0) + 1;
      }

      const filtered: UnifiedExpressQuestion[] = [];
      for (const q of allUnified) {
        if (source !== 'all' && q.bankType !== source) continue;
        if (years && (!q.examYear || !years.includes(q.examYear))) continue;
        if (difficulty && q.difficulty !== difficulty) continue;
        if (status && q.status !== status) continue;
        if (topic && !(q.topicId || '').toLowerCase().includes(topic)) continue;
        if (search) {
          const hay = `${q.questionBn} ${q.questionEn} ${q.topicId || ''} ${q.legalReference || ''} ${q.id}`.toLowerCase();
          if (!hay.includes(search)) continue;
        }
        if (q.subjectId in filteredSubjectCounts) filteredSubjectCounts[q.subjectId] += 1;
        if (subjectIds && !subjectIds.includes(q.subjectId)) continue;
        filtered.push(q);
      }

      const sliced = filtered.slice(offset, offset + limit);
      const yearsAvailable = Object.keys(yearCounts).map(Number).filter(Number.isInteger).sort((a, b) => b - a);

      return res.json({
        questions: sliced,
        total: filtered.length,
        totalAll: allUnified.length,
        generalTotal: generalList.length,
        previousYearTotal: pyqList.length,
        subjectCounts,
        generalSubjectCounts,
        previousYearSubjectCounts,
        filteredSubjectCounts,
        yearCounts,
        yearsAvailable,
        limit,
        offset,
        hasMore: offset + sliced.length < filtered.length,
        source: useFirestore() ? 'firestore' : 'memory'
      });
    } catch (err) {
      const e = err as { statusCode?: number; code?: string; message?: string };
      if (e.statusCode === 400) {
        return res.status(400).json({ error: e.code || 'INVALID_REQUEST', message: e.message });
      }
      return sendRouteError(res, 'GET /api/admin/question-bank/unified', err);
    }
  });

  // 7. POST /api/admin/question-bank/unified/sync-cache
  app.post('/api/admin/question-bank/unified/sync-cache', requireFirebaseAuth, requireOwnerAdmin, async (_req, res) => {
    try {
      invalidateQuestionBankCache(db);
      const [generalList, pyqList] = await Promise.all([loadGeneralAdminList(), loadPyqAdminList()]);
      const stats = computePyqStats(pyqList);
      return res.json({
        success: true,
        generalCount: generalList.length,
        previousYearCount: pyqList.length,
        totalAll: generalList.length + pyqList.length,
        subjectCounts: stats.subjectCounts,
        yearCounts: stats.yearCounts
      });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/question-bank/unified/sync-cache', err);
    }
  });

  // 8. POST /api/admin/model-tests/unified & POST /api/admin/previous-year-bank/model-test
  const handleCreateSnapshotModelTest = async (
    req: Request & { authUser?: { uid: string; email?: string; name?: string } },
    res: Response,
    forcedSourceMode?: 'previous_year'
  ) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const rawSource = forcedSourceMode ?? String(body.sourceMode ?? 'combined').trim();
      const sourceMode: 'general' | 'previous_year' | 'combined' =
        rawSource === 'general' || rawSource === 'previous_year' || rawSource === 'combined'
          ? rawSource
          : 'combined';

      const rawSel = String(body.selectionMode ?? 'filtered').trim();
      const selectionMode: 'manual' | 'filtered' | 'random' =
        rawSel === 'manual' || rawSel === 'random' ? rawSel : 'filtered';

      const titleBn = String(body.titleBn ?? '').trim().slice(0, 200);
      const titleEn = String(body.titleEn ?? '').trim().slice(0, 200);
      if (!titleBn && !titleEn) {
        return res.status(400).json({ error: 'INVALID_EXAM_TITLE', message: 'Title is required.' });
      }

      const durationMinutes = Number(body.durationMinutes ?? 60);
      const negativeMarkRatio = Number(body.negativeMarkRatio ?? 0.25);
      const positiveMarkRatio = Number(body.positiveMarkRatio ?? 1.0);
      const examTypeRaw = String(body.examType ?? 'full_mock').trim() as ExamType;
      const examType: ExamType = (['full_mock', 'subject_test', 'practice_quiz', 'custom_test'] as ExamType[]).includes(examTypeRaw)
        ? examTypeRaw
        : 'full_mock';

      const filterYears = parseYearsInput(undefined, body.years);
      const filterSubjectIds = parseSubjectsInput(undefined, body.subjectIds);
      const topic = typeof body.topic === 'string' && body.topic.trim() ? body.topic.trim().toLowerCase() : '';
      const search = typeof body.search === 'string' && body.search.trim() ? body.search.trim().toLowerCase() : '';
      const difficulty =
        body.difficulty === 'easy' || body.difficulty === 'medium' || body.difficulty === 'hard'
          ? (body.difficulty as QuestionDifficulty)
          : undefined;

      const [generalList, pyqList] = await Promise.all([
        sourceMode === 'previous_year' ? Promise.resolve([]) : loadGeneralAdminList(),
        sourceMode === 'general' ? Promise.resolve([]) : loadPyqAdminList()
      ]);

      const matchesFilters = (q: UnifiedExpressQuestion, ignoreYears = false) => {
        if (q.status && q.status !== 'published') return false;
        if (!ignoreYears && filterYears && (!q.examYear || !filterYears.includes(q.examYear))) return false;
        if (filterSubjectIds && !filterSubjectIds.includes(q.subjectId)) return false;
        if (difficulty && q.difficulty !== difficulty) return false;
        if (topic && !(q.topicId || '').toLowerCase().includes(topic)) return false;
        if (search) {
          const hay = `${q.questionBn} ${q.questionEn} ${q.topicId || ''} ${q.legalReference || ''} ${q.id}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      };

      let selectedQuestions: UnifiedExpressQuestion[] = [];

      if (selectionMode === 'manual') {
        const requestedIds = Array.isArray(body.questionIds)
          ? Array.from(new Set(body.questionIds.map(x => String(x).trim()).filter(Boolean)))
          : [];
        if (requestedIds.length === 0) {
          return res.status(400).json({ error: 'NO_QUESTIONS_SELECTED', message: 'At least one question ID is required.' });
        }
        const byId = new Map<string, UnifiedExpressQuestion>();
        for (const q of [...generalList, ...pyqList]) byId.set(q.id, q);
        const missing = requestedIds.filter(id => !byId.has(id));
        if (missing.length > 0) {
          return res.status(400).json({
            error: 'QUESTIONS_NOT_FOUND',
            message: `Questions not found: ${missing.slice(0, 5).join(', ')}`
          });
        }
        selectedQuestions = deduplicateUnifiedQuestions(requestedIds.map(id => byId.get(id)!));
      } else {
        const hasSplitQuotas =
          sourceMode === 'combined' &&
          selectionMode === 'random' &&
          (body.generalCount !== undefined || body.pyqCount !== undefined);

        if (hasSplitQuotas) {
          const reqGen = Math.max(0, Math.floor(Number(body.generalCount ?? 0)));
          const reqPyq = Math.max(0, Math.floor(Number(body.pyqCount ?? 0)));
          const genPicked = shuffleFisherYates(
            deduplicateUnifiedQuestions(generalList.filter(q => matchesFilters(q, true)))
          ).slice(0, reqGen);
          const pyqPicked = shuffleFisherYates(
            deduplicateUnifiedQuestions(pyqList.filter(q => matchesFilters(q, false)))
          ).slice(0, reqPyq);
          selectedQuestions = deduplicateUnifiedQuestions([...genPicked, ...pyqPicked]).slice(
            0,
            MAX_MODEL_TEST_QUESTIONS
          );
        } else {
          const genPool = generalList.filter(q => matchesFilters(q, true));
          const pyqPool = pyqList.filter(q => matchesFilters(q, false));
          const deduped = deduplicateUnifiedQuestions([...pyqPool, ...genPool]);
          if (deduped.length === 0) {
            return res.status(400).json({ error: 'NO_MATCHING_QUESTIONS', message: 'No matching questions found.' });
          }
          if (selectionMode === 'random') {
            const reqCount = Math.min(
              MAX_MODEL_TEST_QUESTIONS,
              Math.max(1, Math.floor(Number(body.randomCount ?? deduped.length))),
              deduped.length
            );
            selectedQuestions = shuffleFisherYates(deduped).slice(0, reqCount);
          } else {
            selectedQuestions = deduped.slice(0, MAX_MODEL_TEST_QUESTIONS);
          }
        }
      }

      if (selectedQuestions.length === 0) {
        return res.status(400).json({ error: 'NO_MATCHING_QUESTIONS', message: 'No eligible questions selected.' });
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const examId = `${forcedSourceMode === 'previous_year' ? 'exam_pyq' : 'exam_unified'}_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
      const sourceTypes = Array.from(new Set(selectedQuestions.map(q => q.bankType)));
      const sourceYears = Array.from(
        new Set(selectedQuestions.map(q => q.examYear).filter((y): y is number => typeof y === 'number'))
      ).sort((a, b) => a - b);
      const sourceSubjectIds = Array.from(new Set(selectedQuestions.map(q => q.subjectId)));

      const subjectBreakdown: Record<string, number> = {};
      for (const s of INITIAL_SUBJECTS) subjectBreakdown[s.id] = 0;
      const yearBreakdown: Record<string, number> = {};
      const sourceBreakdown: Record<'general' | 'previous_year', number> = {
        general: 0,
        previous_year: 0
      };
      for (const q of selectedQuestions) {
        subjectBreakdown[q.subjectId] = (subjectBreakdown[q.subjectId] || 0) + 1;
        sourceBreakdown[q.bankType] += 1;
        if (q.examYear) yearBreakdown[String(q.examYear)] = (yearBreakdown[String(q.examYear)] || 0) + 1;
      }

      const isStrictlyPyq =
        forcedSourceMode === 'previous_year' ||
        (sourceTypes.length === 1 && sourceTypes[0] === 'previous_year' && sourceYears.length > 0);
      const isActive = body.isActive !== undefined ? Boolean(body.isActive) : true;
      const scheduledDate =
        typeof body.scheduledDate === 'string' && body.scheduledDate.trim()
          ? body.scheduledDate.trim()
          : undefined;

      const exam: Exam = {
        id: examId,
        titleBn: titleBn || titleEn,
        titleEn: titleEn || titleBn,
        descriptionBn:
          String(body.descriptionBn ?? '').trim() ||
          `সমন্বিত প্রশ্ন ব্যাংক থেকে গঠিত ${selectedQuestions.length}টি প্রশ্নের মডেল টেস্ট।`,
        descriptionEn:
          String(body.descriptionEn ?? '').trim() ||
          `Model test of ${selectedQuestions.length} MCQs curated from Question Bank.`,
        type: examType,
        durationMinutes,
        totalMarks: Math.round(selectedQuestions.length * positiveMarkRatio * 100) / 100,
        passThresholdPercentage:
          typeof body.passThresholdPercentage === 'number' ? body.passThresholdPercentage : 50,
        questionIds: selectedQuestions.map(q => q.id),
        isPaid: body.isPaid !== undefined ? Boolean(body.isPaid) : true,
        published: true,
        releaseExplanationsImmediately: true,
        ...(sourceSubjectIds.length === 1 ? { subjectId: sourceSubjectIds[0] } : {}),
        negativeMarkRatio,
        positiveMarkRatio,
        createdAt: nowIso,
        isActive,
        ...(scheduledDate ? { scheduledDate } : {}),
        ...(isActive ? { liveDate: nowIso } : {}),
        questionSource: isStrictlyPyq ? 'previous_year_snapshot' : 'unified_snapshot',
        sourceTypes,
        ...(sourceYears.length > 0 ? { sourceYears } : {}),
        sourceSubjectIds
      };

      const auditEntry: AuditLog = {
        id: `log_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
        userId: req.authUser?.uid || 'admin',
        userName: req.authUser?.email || 'Owner Admin',
        action: isStrictlyPyq ? 'CREATE_PREVIOUS_YEAR_MODEL_TEST' : 'CREATE_UNIFIED_MODEL_TEST',
        details: `Created snapshot Model Test ${exam.id} ("${exam.titleEn}") with ${selectedQuestions.length} MCQs`,
        timestamp: nowIso
      };

      if (useFirestore()) {
        await db.collection('exams').doc(exam.id).set({
          ...exam,
          scheduledDate: exam.scheduledDate ?? null,
          liveDate: exam.liveDate ?? null,
          isDeleted: false,
          updatedAt: nowIso
        });
        await db.collection('auditLogs').doc(auditEntry.id).set(auditEntry);
      } else {
        if (!allowMemoryFallback) return res.status(503).json({ error: 'FIRESTORE_UNAVAILABLE' });
        mirror.exams.unshift(exam);
        mirror.auditLogs.unshift(auditEntry);
      }

      await saveExamSnapshotsExpress({
        examId: exam.id,
        items: selectedQuestions,
        mirror,
        db,
        useFirestoreDb: useFirestore(),
        allowMemoryFallback
      });

      return res.json({
        success: true,
        exam,
        selectedCount: selectedQuestions.length,
        subjectBreakdown,
        yearBreakdown,
        sourceBreakdown
      });
    } catch (err) {
      const e = err as { statusCode?: number; code?: string; message?: string };
      if (e.statusCode === 400) {
        return res.status(400).json({ error: e.code || 'INVALID_REQUEST', message: e.message });
      }
      return sendRouteError(res, 'POST snapshot model test', err);
    }
  };

  app.post('/api/admin/previous-year-bank/model-test', requireFirebaseAuth, requireOwnerAdmin, (req, res) =>
    handleCreateSnapshotModelTest(req, res, 'previous_year')
  );
  app.post('/api/admin/model-tests/unified', requireFirebaseAuth, requireOwnerAdmin, (req, res) =>
    handleCreateSnapshotModelTest(req, res)
  );
}
