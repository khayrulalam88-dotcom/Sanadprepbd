import type { Express, NextFunction, Request, Response } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import type {
  AuditLog,
  Question,
  ServerQuestion,
  UserSubscription,
  VerificationAttempt,
  VerificationExamConfig,
  VerificationParticipant,
  VerificationPromoGrant
} from '../../src/types/index.ts';
import {
  buildDefaultVerificationExamConfig,
  buildVerificationCandidatesCsv,
  clampPromoGrantLimit,
  DEFAULT_VERIFICATION_EXAM_CONFIG_ID,
  evaluateVerificationEligibility,
  isValidVerificationEmail,
  isValidVerificationMobile,
  MAX_VERIFICATION_PROMO_GRANTS,
  normalizeVerificationEmail,
  normalizeVerificationMobile,
  VERIFICATION_PROMO_DURATION_DAYS
} from '../../src/utils/verificationExamHelpers.ts';
import {
  getAllQuestionsAuthoritative,
  getSanitizedQuestionsAuthoritative,
  sanitizeQuestionForClient,
  type MemoryMirror
} from '../services/firestoreBackend.ts';

export interface VerificationExpressDeps {
  app: Express;
  db: Firestore;
  mirror: MemoryMirror;
  useFirestore: () => boolean;
  allowMemoryFallback: boolean;
  verifyIdToken: (idToken: string) => Promise<{
    uid: string;
    email?: string;
    emailVerified?: boolean;
    signInProvider?: string;
    name?: string;
  }>;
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

interface MaybeAuthedReq extends Request {
  authUser?: {
    uid: string;
    email?: string;
    emailVerified?: boolean;
    name?: string;
  };
}

// Per-mirror serialized async lock to make 20-grant allocation atomic in memory fallback & tests
const promoAllocationLocks = new WeakMap<MemoryMirror, Promise<unknown>>();

function withMirrorLock<T>(mirror: MemoryMirror, fn: () => Promise<T>): Promise<T> {
  const prev = promoAllocationLocks.get(mirror) || Promise.resolve();
  const next = prev.then(fn, fn);
  promoAllocationLocks.set(mirror, next.catch(() => undefined));
  return next;
}

async function resolveOptionalAuthUser(
  req: MaybeAuthedReq,
  verifyIdToken: VerificationExpressDeps['verifyIdToken']
): Promise<{ uid: string; email?: string; name?: string } | undefined> {
  if (req.authUser) return req.authUser;
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return undefined;
  const token = authHeader.substring(7).trim();
  if (!token) return undefined;
  try {
    const decoded = await verifyIdToken(token);
    if (decoded.emailVerified !== true) return undefined;
    req.authUser = decoded;
    return decoded;
  } catch {
    return undefined;
  }
}

async function loadVerificationConfig(
  mirror: MemoryMirror,
  db: Firestore,
  useFs: boolean
): Promise<VerificationExamConfig> {
  if (useFs) {
    const snap = await db.collection('verificationConfigs').doc(DEFAULT_VERIFICATION_EXAM_CONFIG_ID).get();
    if (snap.exists) {
      const data = snap.data() as Partial<VerificationExamConfig>;
      return {
        ...buildDefaultVerificationExamConfig(data.updatedAt || new Date().toISOString()),
        ...data,
        id: DEFAULT_VERIFICATION_EXAM_CONFIG_ID,
        promoGrantLimit: clampPromoGrantLimit(data.promoGrantLimit)
      };
    }
  }
  const existing = mirror.verificationConfigs[DEFAULT_VERIFICATION_EXAM_CONFIG_ID];
  if (existing) {
    return {
      ...existing,
      promoGrantLimit: clampPromoGrantLimit(existing.promoGrantLimit)
    };
  }
  const def = buildDefaultVerificationExamConfig();
  mirror.verificationConfigs[DEFAULT_VERIFICATION_EXAM_CONFIG_ID] = def;
  return def;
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

async function recordAudit(entry: AuditLog, mirror: MemoryMirror, db: Firestore, useFs: boolean) {
  if (useFs) {
    await db.collection('auditLogs').doc(entry.id).set(entry).catch(() => undefined);
  } else {
    mirror.auditLogs.unshift(entry);
  }
}

function buildPromoSubscriptionForGrant(
  grant: VerificationPromoGrant,
  nowIso: string
): UserSubscription {
  return {
    id: `sub_promo_${grant.id}`,
    userId: grant.userId!,
    studentName: grant.fullName,
    ...(grant.email ? { studentEmail: grant.email } : {}),
    studentPhone: grant.mobile,
    packageId: 'pkg_verification_promo',
    packageNameBn: 'ভেরিফিকেশন প্রোমো অ্যাক্সেস (১ মাস ফ্রি)',
    packageNameEn: 'Verification Promo Access (1 Month Free)',
    pricePaid: 0,
    paymentRequestId: `promo_${grant.attemptId}`,
    paymentMethod: 'Promo',
    transactionId: `VERIF_PROMO_${String(grant.grantNumber).padStart(2, '0')}_${grant.id.slice(-6).toUpperCase()}`,
    activatedAt: nowIso,
    expiresAt: grant.expiresAt,
    validityType: 'days',
    status: 'active',
    source: 'verification_promo',
    promoGrantId: grant.id,
    createdAt: nowIso
  };
}

export async function tryAllocateVerificationPromoGrantExpress(params: {
  config: VerificationExamConfig;
  participant: VerificationParticipant;
  attempt: VerificationAttempt;
  grantedBy: string;
  mirror: MemoryMirror;
  db: Firestore;
  useFs: boolean;
  nowMs?: number;
}): Promise<{
  granted: boolean;
  alreadyGranted?: boolean;
  grant?: VerificationPromoGrant;
  reasonBn: string;
  reasonEn: string;
  activeGrantsCount: number;
  remainingPromoSlots: number;
}> {
  const { config, participant, attempt, grantedBy, mirror, db, useFs } = params;
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + VERIFICATION_PROMO_DURATION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const limit = clampPromoGrantLimit(config.promoGrantLimit);

  if (useFs) {
    return db.runTransaction(async tx => {
      const grantsSnap = await tx.get(db.collection('verificationPromoGrants'));
      const grants = grantsSnap.docs.map(d => ({ ...(d.data() as VerificationPromoGrant), id: d.id }));
      const activeGrants = grants.filter(g => g.status === 'granted');

      const existingForParticipant = activeGrants.find(
        g =>
          g.participantId === participant.id ||
          normalizeVerificationMobile(g.mobile) === participant.normalizedMobile ||
          normalizeVerificationEmail(g.email) === participant.normalizedEmail ||
          (participant.userId && g.userId && g.userId === participant.userId)
      );
      if (existingForParticipant) {
        return {
          granted: true,
          alreadyGranted: true,
          grant: existingForParticipant,
          reasonBn: 'আপনি ইতিমধ্যেই ভেরিফিকেশন প্রোমো অ্যাক্সেস পেয়েছেন।',
          reasonEn: 'Promotional access was already granted for this participant.',
          activeGrantsCount: activeGrants.length,
          remainingPromoSlots: Math.max(0, limit - activeGrants.length)
        };
      }

      if (activeGrants.length >= limit) {
        return {
          granted: false,
          reasonBn: `দুঃখিত, এই ভেরিফিকেশন পরীক্ষার প্রথম ${limit} জন ফ্রি প্রোমো কোটা পূর্ণ হয়ে গেছে।`,
          reasonEn: `The promotional quota of ${limit} free 1-month grants has already been filled.`,
          activeGrantsCount: activeGrants.length,
          remainingPromoSlots: 0
        };
      }

      const maxNumber = grants.reduce((m, g) => Math.max(m, Number(g.grantNumber || 0)), 0);
      const nextNumber = maxNumber + 1;
      const grantId = `vgrant_${String(nextNumber).padStart(2, '0')}_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;
      const grant: VerificationPromoGrant = {
        id: grantId,
        participantId: participant.id,
        attemptId: attempt.id,
        ...(participant.userId || attempt.userId ? { userId: participant.userId || attempt.userId } : {}),
        fullName: participant.fullName,
        mobile: participant.mobile,
        email: participant.email,
        grantNumber: nextNumber,
        status: 'granted',
        durationDays: VERIFICATION_PROMO_DURATION_DAYS,
        grantedAt: nowIso,
        expiresAt,
        grantedBy,
        notes: 'Atomic 1-month verification promo grant'
      };

      tx.set(db.collection('verificationPromoGrants').doc(grant.id), grant);
      tx.set(
        db.collection('verificationAttempts').doc(attempt.id),
        { promoGranted: true, eligibleForPromo: true },
        { merge: true }
      );

      if (grant.userId) {
        const promoSub = buildPromoSubscriptionForGrant(grant, nowIso);
        tx.set(db.collection('subscriptions').doc(promoSub.id), promoSub);
        tx.set(
          db.collection('users').doc(grant.userId),
          {
            subscriptionStatus: 'pro',
            activePackageId: promoSub.packageId,
            activePackageNameBn: promoSub.packageNameBn,
            activePackageNameEn: promoSub.packageNameEn,
            subscriptionExpiresAt: promoSub.expiresAt,
            updatedAt: nowIso
          },
          { merge: true }
        );
      }

      const nextCount = activeGrants.length + 1;
      return {
        granted: true,
        alreadyGranted: false,
        grant,
        reasonBn: `অভিনন্দন! (${nextCount}/${limit}) আপনি ১ মাসের (৩০ দিন) ফ্রি প্রো অ্যাক্সেস পেয়েছেন।`,
        reasonEn: `Congratulations! (${nextCount}/${limit}) You received 1 month (30 days) of free Pro access.`,
        activeGrantsCount: nextCount,
        remainingPromoSlots: Math.max(0, limit - nextCount)
      };
    });
  }

  return withMirrorLock(mirror, async () => {
    const activeGrants = mirror.verificationPromoGrants.filter(g => g.status === 'granted');
    const existingForParticipant = activeGrants.find(
      g =>
        g.participantId === participant.id ||
        normalizeVerificationMobile(g.mobile) === participant.normalizedMobile ||
        normalizeVerificationEmail(g.email) === participant.normalizedEmail ||
        (participant.userId && g.userId && g.userId === participant.userId)
    );
    if (existingForParticipant) {
      return {
        granted: true,
        alreadyGranted: true,
        grant: existingForParticipant,
        reasonBn: 'আপনি ইতিমধ্যেই ভেরিফিকেশন প্রোমো অ্যাক্সেস পেয়েছেন।',
        reasonEn: 'Promotional access was already granted for this participant.',
        activeGrantsCount: activeGrants.length,
        remainingPromoSlots: Math.max(0, limit - activeGrants.length)
      };
    }

    if (activeGrants.length >= limit) {
      return {
        granted: false,
        reasonBn: `দুঃখিত, এই ভেরিফিকেশন পরীক্ষার প্রথম ${limit} জন ফ্রি প্রোমো কোটা পূর্ণ হয়ে গেছে।`,
        reasonEn: `The promotional quota of ${limit} free 1-month grants has already been filled.`,
        activeGrantsCount: activeGrants.length,
        remainingPromoSlots: 0
      };
    }

    const maxNumber = mirror.verificationPromoGrants.reduce((m, g) => Math.max(m, Number(g.grantNumber || 0)), 0);
    const nextNumber = maxNumber + 1;
    const grant: VerificationPromoGrant = {
      id: `vgrant_${String(nextNumber).padStart(2, '0')}_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      participantId: participant.id,
      attemptId: attempt.id,
      ...(participant.userId || attempt.userId ? { userId: participant.userId || attempt.userId } : {}),
      fullName: participant.fullName,
      mobile: participant.mobile,
      email: participant.email,
      grantNumber: nextNumber,
      status: 'granted',
      durationDays: VERIFICATION_PROMO_DURATION_DAYS,
      grantedAt: nowIso,
      expiresAt,
      grantedBy,
      notes: 'Atomic 1-month verification promo grant'
    };

    mirror.verificationPromoGrants.push(grant);
    const attIdx = mirror.verificationAttempts.findIndex(a => a.id === attempt.id);
    if (attIdx >= 0) {
      mirror.verificationAttempts[attIdx] = {
        ...mirror.verificationAttempts[attIdx],
        promoGranted: true,
        eligibleForPromo: true
      };
    }

    if (grant.userId) {
      const promoSub = buildPromoSubscriptionForGrant(grant, nowIso);
      mirror.subscriptions.unshift(promoSub);
      if (mirror.users[grant.userId]) {
        mirror.users[grant.userId] = {
          ...mirror.users[grant.userId],
          subscriptionStatus: 'pro',
          activePackageId: promoSub.packageId,
          activePackageNameBn: promoSub.packageNameBn,
          activePackageNameEn: promoSub.packageNameEn,
          subscriptionExpiresAt: promoSub.expiresAt
        };
      }
    }

    const nextCount = activeGrants.length + 1;
    return {
      granted: true,
      alreadyGranted: false,
      grant,
      reasonBn: `অভিনন্দন! (${nextCount}/${limit}) আপনি ১ মাসের (৩০ দিন) ফ্রি প্রো অ্যাক্সেস পেয়েছেন।`,
      reasonEn: `Congratulations! (${nextCount}/${limit}) You received 1 month (30 days) of free Pro access.`,
      activeGrantsCount: nextCount,
      remainingPromoSlots: Math.max(0, limit - nextCount)
    };
  });
}

function scoreAttemptAnswers(
  questions: ServerQuestion[],
  answers: Record<string, number>
): {
  totalQuestions: number;
  answeredCount: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  finalScore: number;
  percentage: number;
} {
  let correctCount = 0;
  let incorrectCount = 0;
  let unansweredCount = 0;

  for (const q of questions) {
    const picked = answers[q.id];
    if (typeof picked !== 'number' || !Number.isInteger(picked) || picked < 0 || picked > 3) {
      unansweredCount += 1;
    } else if (picked === q.correctOptionIndex) {
      correctCount += 1;
    } else {
      incorrectCount += 1;
    }
  }

  const totalQuestions = questions.length;
  const answeredCount = correctCount + incorrectCount;
  const finalScore = Number(Math.max(0, correctCount - incorrectCount * 0.25).toFixed(2));
  const percentage =
    totalQuestions > 0 ? Math.max(0, Math.round((finalScore / totalQuestions) * 1000) / 10) : 0;

  return {
    totalQuestions,
    answeredCount,
    correctCount,
    incorrectCount,
    unansweredCount,
    finalScore,
    percentage
  };
}

export function registerVerificationExamRoutes(deps: VerificationExpressDeps): void {
  const {
    app,
    db,
    mirror,
    useFirestore,
    allowMemoryFallback,
    verifyIdToken,
    requireFirebaseAuth,
    requireOwnerAdmin,
    sendRouteError
  } = deps;

  // ---------------------------------------------------------
  // 1. PUBLIC OVERVIEW + USER PROMO STATUS
  // ---------------------------------------------------------
  app.get('/api/verification-exam/overview', async (req: MaybeAuthedReq, res) => {
    try {
      const useFs = useFirestore();
      const authUser = await resolveOptionalAuthUser(req, verifyIdToken);
      const [config, grants, attempts] = await Promise.all([
        loadVerificationConfig(mirror, db, useFs),
        listDocs<VerificationPromoGrant>('verificationPromoGrants', mirror.verificationPromoGrants, db, useFs),
        authUser
          ? listDocs<VerificationAttempt>('verificationAttempts', mirror.verificationAttempts, db, useFs)
          : Promise.resolve([])
      ]);

      const activeGrants = grants.filter(g => g.status === 'granted');
      const limit = clampPromoGrantLimit(config.promoGrantLimit);
      const remainingPromoSlots = Math.max(0, limit - activeGrants.length);

      const myAttempt = authUser
        ? attempts
            .filter(a => a.userId === authUser.uid)
            .sort((a, b) => Date.parse(b.startTime) - Date.parse(a.startTime))[0] || null
        : null;

      const myGrant = authUser
        ? activeGrants.find(
            g => g.userId === authUser.uid || (authUser.email && normalizeVerificationEmail(g.email) === normalizeVerificationEmail(authUser.email))
          ) || null
        : null;

      return res.json({
        config: {
          ...config,
          promoGrantLimit: limit,
          questionCount: config.questionIds.length
        },
        activeGrantsCount: activeGrants.length,
        remainingPromoSlots,
        myAttempt,
        myGrant
      });
    } catch (err) {
      return sendRouteError(res, 'GET /api/verification-exam/overview', err);
    }
  });

  // ---------------------------------------------------------
  // 2. PARTICIPANT INTAKE & START 60-MIN VERIFICATION EXAM
  // ---------------------------------------------------------
  app.post('/api/verification-exam/start', async (req: MaybeAuthedReq, res) => {
    try {
      const useFs = useFirestore();
      const authUser = await resolveOptionalAuthUser(req, verifyIdToken);
      const body = req.body || {};

      const fullName = String(body.fullName || '').trim().slice(0, 120);
      const rawMobile = String(body.mobile || '').trim().slice(0, 32);
      const normalizedMobile = normalizeVerificationMobile(rawMobile);
      const rawEmail = String(body.email || authUser?.email || '').trim().slice(0, 140);
      const normalizedEmail = normalizeVerificationEmail(rawEmail);
      const institution = typeof body.institution === 'string' ? body.institution.trim().slice(0, 160) : undefined;
      const educationLevel = typeof body.educationLevel === 'string' ? body.educationLevel.trim().slice(0, 100) : undefined;
      const consentAccepted = body.consentAccepted === true;

      if (fullName.length < 2) {
        return res.status(400).json({ error: 'INVALID_NAME', message: 'আপনার পূর্ণ নাম দিন (কমপক্ষে ২ অক্ষর)।' });
      }
      if (!isValidVerificationMobile(normalizedMobile)) {
        return res.status(400).json({ error: 'INVALID_MOBILE', message: 'সঠিক মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)।' });
      }
      if (!isValidVerificationEmail(normalizedEmail)) {
        return res.status(400).json({ error: 'INVALID_EMAIL', message: 'সঠিক ইমেইল ঠিকানা দিন।' });
      }

      const config = await loadVerificationConfig(mirror, db, useFs);
      if (!config.isActive) {
        return res.status(403).json({
          error: 'VERIFICATION_EXAM_INACTIVE',
          message: 'অনলাইন ভেরিফিকেশন পরীক্ষাটি বর্তমানে বন্ধ রয়েছে।'
        });
      }
      if (config.requireConsent && !consentAccepted) {
        return res.status(400).json({
          error: 'CONSENT_REQUIRED',
          message: 'পরীক্ষায় অংশগ্রহণ করতে সম্মতি (Consent) বক্সে টিক দিন।'
        });
      }

      const [participants, attempts] = await Promise.all([
        listDocs<VerificationParticipant>('verificationParticipants', mirror.verificationParticipants, db, useFs),
        listDocs<VerificationAttempt>('verificationAttempts', mirror.verificationAttempts, db, useFs)
      ]);

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      let participant = participants.find(
        p => p.normalizedMobile === normalizedMobile || p.normalizedEmail === normalizedEmail
      );

      if (participant) {
        if (
          participant.normalizedMobile !== normalizedMobile ||
          participant.normalizedEmail !== normalizedEmail ||
          (authUser?.uid && participant.userId && participant.userId !== authUser.uid)
        ) {
          return res.status(409).json({
            error: 'DUPLICATE_PARTICIPANT',
            message: 'এই মোবাইল নম্বর বা ইমেইল দিয়ে ইতিপূর্বে ভেরিফিকেশন পরীক্ষায় অংশগ্রহণ করা হয়েছে।'
          });
        }
      }

      if (!config.allowDuplicateAttempt) {
        const existingAttempt = attempts.find(
          a =>
            (participant && a.participantId === participant.id) ||
            normalizeVerificationMobile(a.mobile) === normalizedMobile ||
            normalizeVerificationEmail(a.email) === normalizedEmail ||
            (authUser?.uid && a.userId === authUser.uid)
        );
        if (existingAttempt) {
          const deadlineMs = Date.parse(existingAttempt.deadlineTime);
          if (existingAttempt.status === 'in_progress' && Number.isFinite(deadlineMs) && deadlineMs > nowMs) {
            return res.json({
              success: true,
              resumed: true,
              participant,
              attempt: existingAttempt,
              questions: existingAttempt.questions || [],
              durationMinutes: config.durationMinutes,
              deadlineTime: existingAttempt.deadlineTime
            });
          }
          return res.status(409).json({
            error: 'DUPLICATE_VERIFICATION_ATTEMPT',
            message: 'একই মোবাইল, ইমেইল বা অ্যাকাউন্ট থেকে একবারের বেশি ভেরিফিকেশন পরীক্ষা দেওয়া যাবে না।'
          });
        }
      }

      if (!participant) {
        participant = {
          id: `vpart_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
          fullName,
          mobile: rawMobile || normalizedMobile,
          normalizedMobile,
          email: rawEmail,
          normalizedEmail,
          ...(institution ? { institution } : {}),
          ...(educationLevel ? { educationLevel } : {}),
          ...(authUser?.uid ? { userId: authUser.uid } : {}),
          consentAccepted,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        await saveDoc('verificationParticipants', participant, mirror.verificationParticipants, db, useFs);
      } else {
        participant = {
          ...participant,
          fullName,
          ...(institution ? { institution } : {}),
          ...(educationLevel ? { educationLevel } : {}),
          ...(authUser?.uid && !participant.userId ? { userId: authUser.uid } : {}),
          consentAccepted,
          updatedAt: nowIso
        };
        await saveDoc('verificationParticipants', participant, mirror.verificationParticipants, db, useFs);
      }

      // Resolve authoritative question pool (never expose keys!)
      const allSanitized = await getSanitizedQuestionsAuthoritative(
        mirror,
        db,
        allowMemoryFallback,
        useFs,
        { ttlMs: deps.questionBankCacheTtlMs }
      );
      let selectedQuestions: Question[];
      if (config.questionIds.length > 0) {
        const byId = new Map(allSanitized.map(q => [q.id, q]));
        selectedQuestions = config.questionIds.map(id => byId.get(id)).filter((q): q is Question => Boolean(q));
        if (selectedQuestions.length === 0) {
          selectedQuestions = allSanitized.slice(0, 100);
        }
      } else {
        selectedQuestions = allSanitized.slice(0, 100);
      }

      if (selectedQuestions.length === 0) {
        return res.status(400).json({
          error: 'NO_QUESTIONS_AVAILABLE',
          message: 'ভেরিফিকেশন পরীক্ষার জন্য কোনো প্রকাশিত প্রশ্ন পাওয়া যায়নি।'
        });
      }

      const sanitizedQuestions = selectedQuestions.map(sanitizeQuestionForClient);
      const durationMs = Math.max(1, Number(config.durationMinutes || 60)) * 60 * 1000;
      const deadlineTime = new Date(nowMs + durationMs).toISOString();

      const attempt: VerificationAttempt = {
        id: `vatt_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
        participantId: participant.id,
        configId: config.id,
        ...(participant.userId ? { userId: participant.userId } : {}),
        fullName: participant.fullName,
        mobile: participant.mobile,
        email: participant.email,
        startTime: nowIso,
        deadlineTime,
        status: 'in_progress',
        answers: {},
        totalQuestions: sanitizedQuestions.length,
        answeredCount: 0,
        lastSavedAt: nowIso,
        questions: sanitizedQuestions
      };

      await saveDoc('verificationAttempts', attempt, mirror.verificationAttempts, db, useFs);

      return res.json({
        success: true,
        resumed: false,
        participant,
        attempt,
        questions: sanitizedQuestions,
        durationMinutes: config.durationMinutes,
        deadlineTime
      });
    } catch (err) {
      return sendRouteError(res, 'POST /api/verification-exam/start', err);
    }
  });

  // ---------------------------------------------------------
  // 3. AUTOSAVE VERIFICATION ANSWERS & SUBMIT WITH ATOMIC PROMO CHECK
  // ---------------------------------------------------------
  app.post('/api/verification-exam/answer', async (req: MaybeAuthedReq, res) => {
    try {
      const useFs = useFirestore();
      const attemptId = String(req.body?.attemptId || '').trim();
      const rawAnswers = req.body?.answers;
      if (!attemptId || !rawAnswers || typeof rawAnswers !== 'object' || Array.isArray(rawAnswers)) {
        return res.status(400).json({ error: 'INVALID_PAYLOAD', message: 'attemptId and answers object are required.' });
      }

      const attempts = await listDocs<VerificationAttempt>(
        'verificationAttempts',
        mirror.verificationAttempts,
        db,
        useFs
      );
      const attempt = attempts.find(a => a.id === attemptId);
      if (!attempt) {
        return res.status(404).json({ error: 'ATTEMPT_NOT_FOUND', message: 'Verification attempt not found.' });
      }
      if (attempt.status !== 'in_progress') {
        return res.status(409).json({ error: 'ATTEMPT_ALREADY_SUBMITTED', message: 'Attempt has already been finalized.' });
      }

      const cleanAnswers: Record<string, number> = {};
      for (const [qid, opt] of Object.entries(rawAnswers as Record<string, unknown>)) {
        const n = Number(opt);
        if (Number.isInteger(n) && n >= 0 && n <= 3) {
          cleanAnswers[qid] = n;
        }
      }

      const nowIso = new Date().toISOString();
      const updated: VerificationAttempt = {
        ...attempt,
        answers: cleanAnswers,
        answeredCount: Object.keys(cleanAnswers).length,
        lastSavedAt: nowIso
      };
      await saveDoc('verificationAttempts', updated, mirror.verificationAttempts, db, useFs);
      return res.json({ success: true, answeredCount: updated.answeredCount, lastSavedAt: nowIso });
    } catch (err) {
      return sendRouteError(res, 'POST /api/verification-exam/answer', err);
    }
  });

  app.post('/api/verification-exam/submit', async (req: MaybeAuthedReq, res) => {
    try {
      const useFs = useFirestore();
      const authUser = await resolveOptionalAuthUser(req, verifyIdToken);
      const attemptId = String(req.body?.attemptId || '').trim();
      if (!attemptId) {
        return res.status(400).json({ error: 'INVALID_PAYLOAD', message: 'attemptId is required.' });
      }

      const [attempts, participants, config, fullPool] = await Promise.all([
        listDocs<VerificationAttempt>('verificationAttempts', mirror.verificationAttempts, db, useFs),
        listDocs<VerificationParticipant>('verificationParticipants', mirror.verificationParticipants, db, useFs),
        loadVerificationConfig(mirror, db, useFs),
        getAllQuestionsAuthoritative(mirror, db, allowMemoryFallback, useFs, {
          ttlMs: deps.questionBankCacheTtlMs
        })
      ]);

      const attempt = attempts.find(a => a.id === attemptId);
      if (!attempt) {
        return res.status(404).json({ error: 'ATTEMPT_NOT_FOUND', message: 'Verification attempt not found.' });
      }
      const participant = participants.find(p => p.id === attempt.participantId);
      if (!participant) {
        return res.status(404).json({ error: 'PARTICIPANT_NOT_FOUND', message: 'Participant record not found.' });
      }

      if (attempt.status !== 'in_progress') {
        const grants = await listDocs<VerificationPromoGrant>(
          'verificationPromoGrants',
          mirror.verificationPromoGrants,
          db,
          useFs
        );
        const existingGrant = grants.find(g => g.attemptId === attempt.id && g.status === 'granted') || null;
        return res.json({
          success: true,
          alreadySubmitted: true,
          attempt,
          promoResult: {
            granted: Boolean(existingGrant),
            grant: existingGrant,
            remainingPromoSlots: Math.max(
              0,
              clampPromoGrantLimit(config.promoGrantLimit) - grants.filter(g => g.status === 'granted').length
            )
          }
        });
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const deadlineMs = Date.parse(attempt.deadlineTime);
      const timedOut = Number.isFinite(deadlineMs) && nowMs > deadlineMs + 5000;
      const isAutoTimeout = Boolean(req.body?.isAutoTimeout) || timedOut;

      const rawAnswers = req.body?.answers && typeof req.body.answers === 'object' ? req.body.answers : attempt.answers;
      const cleanAnswers: Record<string, number> = {};
      for (const [qid, opt] of Object.entries(rawAnswers as Record<string, unknown>)) {
        const n = Number(opt);
        if (Number.isInteger(n) && n >= 0 && n <= 3) {
          cleanAnswers[qid] = n;
        }
      }

      const keyMap = new Map(fullPool.map(q => [q.id, q]));
      const attemptQuestionIds = (attempt.questions || []).map(q => q.id);
      const authoritativeQuestions: ServerQuestion[] = attemptQuestionIds
        .map(id => keyMap.get(id))
        .filter((q): q is ServerQuestion => Boolean(q));

      const scores = scoreAttemptAnswers(authoritativeQuestions, cleanAnswers);
      const finalizedBase: VerificationAttempt = {
        ...attempt,
        ...(authUser?.uid && !attempt.userId ? { userId: authUser.uid } : {}),
        answers: cleanAnswers,
        status: isAutoTimeout ? 'timed_out' : 'submitted',
        submittedTime: nowIso,
        lastSavedAt: nowIso,
        totalQuestions: scores.totalQuestions,
        answeredCount: scores.answeredCount,
        correctCount: scores.correctCount,
        incorrectCount: scores.incorrectCount,
        unansweredCount: scores.unansweredCount,
        finalScore: scores.finalScore,
        percentage: scores.percentage
      };

      const eligibility = evaluateVerificationEligibility(config, participant, finalizedBase);
      finalizedBase.eligibleForPromo = eligibility.eligible;
      finalizedBase.promoGranted = false;

      await saveDoc('verificationAttempts', finalizedBase, mirror.verificationAttempts, db, useFs);

      let promoResult: {
        granted: boolean;
        alreadyGranted?: boolean;
        grant?: VerificationPromoGrant;
        reasonBn: string;
        reasonEn: string;
        remainingPromoSlots: number;
      };

      if (eligibility.eligible) {
        const allocated = await tryAllocateVerificationPromoGrantExpress({
          config,
          participant: {
            ...participant,
            ...(authUser?.uid && !participant.userId ? { userId: authUser.uid } : {})
          },
          attempt: finalizedBase,
          grantedBy: 'system_auto_atomic',
          mirror,
          db,
          useFs,
          nowMs
        });
        promoResult = allocated;
        finalizedBase.promoGranted = allocated.granted;
        await saveDoc('verificationAttempts', finalizedBase, mirror.verificationAttempts, db, useFs);
      } else {
        const grants = await listDocs<VerificationPromoGrant>(
          'verificationPromoGrants',
          mirror.verificationPromoGrants,
          db,
          useFs
        );
        const activeCount = grants.filter(g => g.status === 'granted').length;
        promoResult = {
          granted: false,
          reasonBn: eligibility.reasonBn,
          reasonEn: eligibility.reasonEn,
          remainingPromoSlots: Math.max(0, clampPromoGrantLimit(config.promoGrantLimit) - activeCount)
        };
      }

      return res.json({
        success: true,
        attempt: finalizedBase,
        eligibility,
        promoResult
      });
    } catch (err) {
      return sendRouteError(res, 'POST /api/verification-exam/submit', err);
    }
  });

  // ---------------------------------------------------------
  // 4. OWNER ADMIN: VERIFICATION EXAM CONFIG, CANDIDATES, GRANTS & CSV EXPORT
  // ---------------------------------------------------------
  app.get('/api/admin/verification-exam', requireFirebaseAuth, requireOwnerAdmin, async (_req, res) => {
    try {
      const useFs = useFirestore();
      const [config, participants, attempts, grants] = await Promise.all([
        loadVerificationConfig(mirror, db, useFs),
        listDocs<VerificationParticipant>('verificationParticipants', mirror.verificationParticipants, db, useFs),
        listDocs<VerificationAttempt>('verificationAttempts', mirror.verificationAttempts, db, useFs),
        listDocs<VerificationPromoGrant>('verificationPromoGrants', mirror.verificationPromoGrants, db, useFs)
      ]);

      const attemptByPart = new Map<string, VerificationAttempt>();
      for (const a of attempts) {
        const prev = attemptByPart.get(a.participantId);
        if (!prev || Date.parse(a.startTime) > Date.parse(prev.startTime)) {
          attemptByPart.set(a.participantId, a);
        }
      }
      const grantByPart = new Map<string, VerificationPromoGrant>();
      for (const g of grants) {
        const prev = grantByPart.get(g.participantId);
        if (!prev || g.status === 'granted') {
          grantByPart.set(g.participantId, g);
        }
      }

      const candidates = participants
        .map(p => ({
          participant: p,
          attempt: attemptByPart.get(p.id) || null,
          grant: grantByPart.get(p.id) || null
        }))
        .sort((a, b) => Date.parse(b.participant.createdAt) - Date.parse(a.participant.createdAt));

      const activeGrantsCount = grants.filter(g => g.status === 'granted').length;
      const limit = clampPromoGrantLimit(config.promoGrantLimit);

      return res.json({
        config: { ...config, promoGrantLimit: limit },
        candidates,
        grants: grants.sort((a, b) => a.grantNumber - b.grantNumber),
        stats: {
          totalParticipants: participants.length,
          completedAttempts: attempts.filter(a => a.status === 'submitted' || a.status === 'timed_out').length,
          activeGrantsCount,
          promoGrantLimit: limit,
          remainingPromoSlots: Math.max(0, limit - activeGrantsCount)
        }
      });
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/verification-exam', err);
    }
  });

  app.post('/api/admin/verification-exam/config', requireFirebaseAuth, requireOwnerAdmin, async (req: MaybeAuthedReq, res) => {
    try {
      const useFs = useFirestore();
      const prev = await loadVerificationConfig(mirror, db, useFs);
      const body = req.body || {};
      const nowIso = new Date().toISOString();

      const minScoreRaw =
        body.minScorePercentage === null || body.minScorePercentage === '' || body.minScorePercentage === undefined
          ? null
          : Number(body.minScorePercentage);

      const updated: VerificationExamConfig = {
        ...prev,
        id: DEFAULT_VERIFICATION_EXAM_CONFIG_ID,
        titleBn: typeof body.titleBn === 'string' && body.titleBn.trim() ? body.titleBn.trim().slice(0, 200) : prev.titleBn,
        titleEn: typeof body.titleEn === 'string' && body.titleEn.trim() ? body.titleEn.trim().slice(0, 200) : prev.titleEn,
        descriptionBn: typeof body.descriptionBn === 'string' ? body.descriptionBn.trim().slice(0, 600) : prev.descriptionBn,
        descriptionEn: typeof body.descriptionEn === 'string' ? body.descriptionEn.trim().slice(0, 600) : prev.descriptionEn,
        durationMinutes: Math.min(180, Math.max(5, Number(body.durationMinutes ?? prev.durationMinutes) || 60)),
        questionIds: Array.isArray(body.questionIds)
          ? Array.from(new Set(body.questionIds.map((x: unknown) => String(x || '').trim()).filter(Boolean)))
          : prev.questionIds,
        promoGrantLimit: clampPromoGrantLimit(body.promoGrantLimit ?? prev.promoGrantLimit ?? MAX_VERIFICATION_PROMO_GRANTS),
        requireConsent: body.requireConsent !== undefined ? Boolean(body.requireConsent) : prev.requireConsent,
        requireCompletedExam: body.requireCompletedExam !== undefined ? Boolean(body.requireCompletedExam) : prev.requireCompletedExam,
        minAnsweredCount: Math.max(0, Number(body.minAnsweredCount ?? prev.minAnsweredCount) || 0),
        minScorePercentage: minScoreRaw !== null && Number.isFinite(minScoreRaw) ? Math.min(100, Math.max(0, minScoreRaw)) : null,
        allowDuplicateAttempt: body.allowDuplicateAttempt !== undefined ? Boolean(body.allowDuplicateAttempt) : prev.allowDuplicateAttempt,
        isActive: body.isActive !== undefined ? Boolean(body.isActive) : prev.isActive,
        updatedAt: nowIso,
        updatedBy: req.authUser?.email || req.authUser?.uid
      };

      if (useFs) {
        await db.collection('verificationConfigs').doc(DEFAULT_VERIFICATION_EXAM_CONFIG_ID).set(updated);
      } else {
        mirror.verificationConfigs[DEFAULT_VERIFICATION_EXAM_CONFIG_ID] = updated;
      }

      await recordAudit(
        {
          id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          userId: req.authUser!.uid,
          userName: req.authUser!.email || 'Owner Admin',
          action: 'UPDATE_VERIFICATION_CONFIG',
          details: `Updated 60-min verification exam config (limit ${updated.promoGrantLimit}, active=${updated.isActive}, questions=${updated.questionIds.length})`,
          timestamp: nowIso
        },
        mirror,
        db,
        useFs
      );

      return res.json({ success: true, config: updated });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/verification-exam/config', err);
    }
  });

  app.post('/api/admin/verification-exam/grants/:attemptId', requireFirebaseAuth, requireOwnerAdmin, async (req: MaybeAuthedReq, res) => {
    try {
      const useFs = useFirestore();
      const attemptId = decodeURIComponent(String(req.params.attemptId || '')).trim();
      const action = req.body?.action === 'revoke' ? 'revoke' : 'grant';
      const [config, participants, attempts, grants] = await Promise.all([
        loadVerificationConfig(mirror, db, useFs),
        listDocs<VerificationParticipant>('verificationParticipants', mirror.verificationParticipants, db, useFs),
        listDocs<VerificationAttempt>('verificationAttempts', mirror.verificationAttempts, db, useFs),
        listDocs<VerificationPromoGrant>('verificationPromoGrants', mirror.verificationPromoGrants, db, useFs)
      ]);
      const attempt = attempts.find(a => a.id === attemptId);
      if (!attempt) {
        return res.status(404).json({ error: 'ATTEMPT_NOT_FOUND', message: 'Attempt not found.' });
      }
      const participant = participants.find(p => p.id === attempt.participantId);
      if (!participant) {
        return res.status(404).json({ error: 'PARTICIPANT_NOT_FOUND', message: 'Participant not found.' });
      }

      if (action === 'revoke') {
        const existingGrant = grants.find(g => g.attemptId === attemptId && g.status === 'granted');
        if (!existingGrant) {
          return res.status(404).json({ error: 'GRANT_NOT_FOUND', message: 'Active grant not found for attempt.' });
        }
        const revoked: VerificationPromoGrant = { ...existingGrant, status: 'revoked' };
        await saveDoc('verificationPromoGrants', revoked, mirror.verificationPromoGrants, db, useFs);
        await saveDoc(
          'verificationAttempts',
          { ...attempt, promoGranted: false },
          mirror.verificationAttempts,
          db,
          useFs
        );
        return res.json({ success: true, granted: false, grant: revoked });
      }

      const allocated = await tryAllocateVerificationPromoGrantExpress({
        config,
        participant,
        attempt,
        grantedBy: req.authUser?.email || req.authUser?.uid || 'owner_admin',
        mirror,
        db,
        useFs
      });
      if (!allocated.granted) {
        return res.status(409).json({
          error: 'PROMO_QUOTA_FULL',
          message: allocated.reasonBn,
          remainingPromoSlots: allocated.remainingPromoSlots
        });
      }
      return res.json({ success: true, ...allocated });
    } catch (err) {
      return sendRouteError(res, 'POST /api/admin/verification-exam/grants/:attemptId', err);
    }
  });

  app.get('/api/admin/verification-exam/export', requireFirebaseAuth, requireOwnerAdmin, async (_req, res) => {
    try {
      const useFs = useFirestore();
      const [participants, attempts, grants] = await Promise.all([
        listDocs<VerificationParticipant>('verificationParticipants', mirror.verificationParticipants, db, useFs),
        listDocs<VerificationAttempt>('verificationAttempts', mirror.verificationAttempts, db, useFs),
        listDocs<VerificationPromoGrant>('verificationPromoGrants', mirror.verificationPromoGrants, db, useFs)
      ]);
      const attemptByPart = new Map<string, VerificationAttempt>();
      attempts.forEach(a => {
        const prev = attemptByPart.get(a.participantId);
        if (!prev || Date.parse(a.startTime) > Date.parse(prev.startTime)) attemptByPart.set(a.participantId, a);
      });
      const grantByPart = new Map<string, VerificationPromoGrant>();
      grants.forEach(g => {
        const prev = grantByPart.get(g.participantId);
        if (!prev || g.status === 'granted') grantByPart.set(g.participantId, g);
      });

      const csv = buildVerificationCandidatesCsv(
        participants.map(p => ({
          participant: p,
          attempt: attemptByPart.get(p.id) || null,
          grant: grantByPart.get(p.id) || null
        }))
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="sanadprep-verification-candidates.csv"');
      return res.send(`\uFEFF${csv}`);
    } catch (err) {
      return sendRouteError(res, 'GET /api/admin/verification-exam/export', err);
    }
  });
}
