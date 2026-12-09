import type {
  Question,
  ServerQuestion,
  UserSubscription,
  VerificationAttempt,
  VerificationExamConfig,
  VerificationParticipant,
  VerificationPromoGrant
} from '../src/types/index.ts';
import {
  buildDefaultVerificationExamConfig,
  buildVerificationCandidatesCsv,
  clampPromoGrantLimit,
  DEFAULT_VERIFICATION_EXAM_CONFIG_ID,
  evaluateVerificationEligibility,
  isValidVerificationEmail,
  isValidVerificationMobile,
  normalizeVerificationEmail,
  normalizeVerificationMobile,
  VERIFICATION_PROMO_DURATION_DAYS
} from '../src/utils/verificationExamHelpers.ts';
import { upsertSubscriptionD1 } from './d1Store.ts';
import { assertOwnerAdmin, authenticateFirebaseRequest, type JwksFetcher } from './firebaseAuth.ts';
import type { FirestoreRestClient } from './firestoreRest.ts';
import {
  WorkerHttpError,
  type D1Database,
  type DecodedAuthUser,
  type WorkerEnv
} from './types.ts';

export interface VerificationWorkerContext {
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

export interface VerificationWorkerResult {
  status: number;
  payload: unknown;
  headers?: Record<string, string>;
  rawTextBody?: string;
}

const ensuredVerifDbs = new WeakSet<D1Database>();

export async function ensureVerificationTablesD1(db: D1Database): Promise<void> {
  if (ensuredVerifDbs.has(db)) return;
  const stmts = [
    `CREATE TABLE IF NOT EXISTS edge_verification_config (
      id TEXT PRIMARY KEY,
      title_bn TEXT NOT NULL,
      title_en TEXT NOT NULL,
      description_bn TEXT NOT NULL,
      description_en TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL DEFAULT 60,
      question_ids_json TEXT NOT NULL,
      promo_grant_limit INTEGER NOT NULL DEFAULT 20,
      require_consent INTEGER NOT NULL DEFAULT 1,
      require_completed_exam INTEGER NOT NULL DEFAULT 1,
      min_answered_count INTEGER NOT NULL DEFAULT 1,
      min_score_percentage REAL,
      allow_duplicate_attempt INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL,
      updated_by TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS edge_verification_participants (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      mobile TEXT NOT NULL,
      normalized_mobile TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL,
      normalized_email TEXT NOT NULL UNIQUE,
      institution TEXT,
      education_level TEXT,
      user_id TEXT,
      consent_accepted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS edge_verification_attempts (
      id TEXT PRIMARY KEY,
      participant_id TEXT NOT NULL,
      config_id TEXT NOT NULL,
      user_id TEXT,
      full_name TEXT NOT NULL,
      mobile TEXT NOT NULL,
      email TEXT NOT NULL,
      start_time TEXT NOT NULL,
      deadline_time TEXT NOT NULL,
      submitted_time TEXT,
      status TEXT NOT NULL,
      answers_json TEXT NOT NULL DEFAULT '{}',
      total_questions INTEGER NOT NULL DEFAULT 0,
      answered_count INTEGER NOT NULL DEFAULT 0,
      correct_count INTEGER NOT NULL DEFAULT 0,
      incorrect_count INTEGER NOT NULL DEFAULT 0,
      unanswered_count INTEGER NOT NULL DEFAULT 0,
      final_score REAL NOT NULL DEFAULT 0,
      percentage REAL NOT NULL DEFAULT 0,
      eligible_for_promo INTEGER NOT NULL DEFAULT 0,
      promo_granted INTEGER NOT NULL DEFAULT 0,
      last_saved_at TEXT NOT NULL,
      questions_snapshot_json TEXT NOT NULL DEFAULT '[]'
    )`,
    `CREATE TABLE IF NOT EXISTS edge_verification_promo_grants (
      id TEXT PRIMARY KEY,
      participant_id TEXT NOT NULL UNIQUE,
      attempt_id TEXT NOT NULL UNIQUE,
      user_id TEXT,
      normalized_mobile TEXT NOT NULL UNIQUE,
      normalized_email TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      mobile TEXT NOT NULL,
      email TEXT NOT NULL,
      grant_number INTEGER NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'granted',
      duration_days INTEGER NOT NULL DEFAULT 30,
      granted_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      granted_by TEXT NOT NULL,
      notes TEXT
    )`
  ];
  for (const sql of stmts) {
    await db.prepare(sql).run().catch(() => undefined);
  }
  ensuredVerifDbs.add(db);
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function loadConfigD1(db: D1Database, nowMs: number): Promise<VerificationExamConfig> {
  await ensureVerificationTablesD1(db);
  const row = await db
    .prepare(`SELECT * FROM edge_verification_config WHERE id = ?1`)
    .bind(DEFAULT_VERIFICATION_EXAM_CONFIG_ID)
    .first<Record<string, unknown>>();
  if (!row) {
    return buildDefaultVerificationExamConfig(new Date(nowMs).toISOString());
  }
  return {
    id: String(row.id),
    titleBn: String(row.title_bn),
    titleEn: String(row.title_en),
    descriptionBn: String(row.description_bn),
    descriptionEn: String(row.description_en),
    durationMinutes: Number(row.duration_minutes || 60),
    questionIds: safeJson(String(row.question_ids_json || '[]'), []),
    promoGrantLimit: clampPromoGrantLimit(row.promo_grant_limit),
    requireConsent: Number(row.require_consent) === 1,
    requireCompletedExam: Number(row.require_completed_exam) === 1,
    minAnsweredCount: Number(row.min_answered_count ?? 1),
    minScorePercentage:
      row.min_score_percentage !== null && row.min_score_percentage !== undefined
        ? Number(row.min_score_percentage)
        : null,
    allowDuplicateAttempt: Number(row.allow_duplicate_attempt) === 1,
    isActive: Number(row.is_active) === 1,
    updatedAt: String(row.updated_at),
    ...(row.updated_by ? { updatedBy: String(row.updated_by) } : {})
  };
}

function rowToParticipant(r: Record<string, unknown>): VerificationParticipant {
  return {
    id: String(r.id),
    fullName: String(r.full_name),
    mobile: String(r.mobile),
    normalizedMobile: String(r.normalized_mobile),
    email: String(r.email),
    normalizedEmail: String(r.normalized_email),
    ...(r.institution ? { institution: String(r.institution) } : {}),
    ...(r.education_level ? { educationLevel: String(r.education_level) } : {}),
    ...(r.user_id ? { userId: String(r.user_id) } : {}),
    consentAccepted: Number(r.consent_accepted) === 1,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at)
  };
}

function rowToAttempt(r: Record<string, unknown>): VerificationAttempt {
  return {
    id: String(r.id),
    participantId: String(r.participant_id),
    configId: String(r.config_id),
    ...(r.user_id ? { userId: String(r.user_id) } : {}),
    fullName: String(r.full_name),
    mobile: String(r.mobile),
    email: String(r.email),
    startTime: String(r.start_time),
    deadlineTime: String(r.deadline_time),
    ...(r.submitted_time ? { submittedTime: String(r.submitted_time) } : {}),
    status: String(r.status) as VerificationAttempt['status'],
    answers: safeJson(String(r.answers_json || '{}'), {}),
    totalQuestions: Number(r.total_questions || 0),
    answeredCount: Number(r.answered_count || 0),
    correctCount: Number(r.correct_count || 0),
    incorrectCount: Number(r.incorrect_count || 0),
    unansweredCount: Number(r.unanswered_count || 0),
    finalScore: Number(r.final_score || 0),
    percentage: Number(r.percentage || 0),
    eligibleForPromo: Number(r.eligible_for_promo) === 1,
    promoGranted: Number(r.promo_granted) === 1,
    lastSavedAt: String(r.last_saved_at),
    questions: safeJson(String(r.questions_snapshot_json || '[]'), [])
  };
}

function rowToGrant(r: Record<string, unknown>): VerificationPromoGrant {
  return {
    id: String(r.id),
    participantId: String(r.participant_id),
    attemptId: String(r.attempt_id),
    ...(r.user_id ? { userId: String(r.user_id) } : {}),
    fullName: String(r.full_name),
    mobile: String(r.mobile),
    email: String(r.email),
    grantNumber: Number(r.grant_number),
    status: String(r.status) as VerificationPromoGrant['status'],
    durationDays: Number(r.duration_days || VERIFICATION_PROMO_DURATION_DAYS),
    grantedAt: String(r.granted_at),
    expiresAt: String(r.expires_at),
    grantedBy: String(r.granted_by),
    ...(r.notes ? { notes: String(r.notes) } : {})
  };
}

async function listGrantsD1(db: D1Database): Promise<VerificationPromoGrant[]> {
  await ensureVerificationTablesD1(db);
  const res = await db
    .prepare(`SELECT * FROM edge_verification_promo_grants ORDER BY grant_number ASC`)
    .all<Record<string, unknown>>();
  return res.results.map(rowToGrant);
}

/**
 * Atomically allocates a promotional 1-month grant using D1 UNIQUE constraint
 * on grant_number + normalized_mobile + normalized_email + participant_id,
 * plus conditional sub-select limit check.
 */
export async function tryAllocateVerificationPromoGrantD1(params: {
  db: D1Database;
  config: VerificationExamConfig;
  participant: VerificationParticipant;
  attempt: VerificationAttempt;
  grantedBy: string;
  nowMs: number;
}): Promise<{
  granted: boolean;
  alreadyGranted?: boolean;
  grant?: VerificationPromoGrant;
  reasonBn: string;
  reasonEn: string;
  activeGrantsCount: number;
  remainingPromoSlots: number;
}> {
  const { db, config, participant, attempt, grantedBy, nowMs } = params;
  await ensureVerificationTablesD1(db);
  const limit = clampPromoGrantLimit(config.promoGrantLimit);
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + VERIFICATION_PROMO_DURATION_DAYS * 24 * 60 * 60 * 1000).toISOString();

  for (let attemptIdx = 0; attemptIdx < 5; attemptIdx += 1) {
    const existingGrants = await listGrantsD1(db);
    const activeGrants = existingGrants.filter(g => g.status === 'granted');
    const existing = activeGrants.find(
      g =>
        g.participantId === participant.id ||
        normalizeVerificationMobile(g.mobile) === participant.normalizedMobile ||
        normalizeVerificationEmail(g.email) === participant.normalizedEmail ||
        (participant.userId && g.userId && g.userId === participant.userId)
    );
    if (existing) {
      return {
        granted: true,
        alreadyGranted: true,
        grant: existing,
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

    const nextNumber = existingGrants.reduce((m, g) => Math.max(m, g.grantNumber), 0) + 1;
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

    try {
      const insertRes = await db
        .prepare(
          `INSERT INTO edge_verification_promo_grants (
             id, participant_id, attempt_id, user_id, normalized_mobile, normalized_email,
             full_name, mobile, email, grant_number, status, duration_days, granted_at, expires_at, granted_by, notes
           )
           SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'granted', ?11, ?12, ?13, ?14, ?15
           WHERE (SELECT COUNT(*) FROM edge_verification_promo_grants WHERE status = 'granted') < ?16`
        )
        .bind(
          grant.id,
          grant.participantId,
          grant.attemptId,
          grant.userId || null,
          participant.normalizedMobile,
          participant.normalizedEmail,
          grant.fullName,
          grant.mobile,
          grant.email,
          grant.grantNumber,
          grant.durationDays,
          grant.grantedAt,
          grant.expiresAt,
          grant.grantedBy,
          grant.notes || null,
          limit
        )
        .run();

      const changes = Number(insertRes.meta?.changes ?? 0);
      if (changes === 0) {
        const recheck = (await listGrantsD1(db)).filter(g => g.status === 'granted');
        return {
          granted: false,
          reasonBn: `দুঃখিত, এই ভেরিফিকেশন পরীক্ষার প্রথম ${limit} জন ফ্রি প্রোমো কোটা পূর্ণ হয়ে গেছে।`,
          reasonEn: `The promotional quota of ${limit} free 1-month grants has already been filled.`,
          activeGrantsCount: recheck.length,
          remainingPromoSlots: 0
        };
      }

      await db
        .prepare(`UPDATE edge_verification_attempts SET promo_granted = 1, eligible_for_promo = 1 WHERE id = ?1`)
        .bind(attempt.id)
        .run();

      if (grant.userId) {
        const promoSub: UserSubscription = {
          id: `sub_promo_${grant.id}`,
          userId: grant.userId,
          studentName: grant.fullName,
          studentEmail: grant.email,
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
        await upsertSubscriptionD1(db, promoSub, false);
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
    } catch (err) {
      const msg = String((err as { message?: string })?.message || err || '');
      if (/unique/i.test(msg)) {
        continue;
      }
      throw err;
    }
  }

  const latest = (await listGrantsD1(db)).filter(g => g.status === 'granted');
  return {
    granted: false,
    reasonBn: `দুঃখিত, এই ভেরিফিকেশন পরীক্ষার প্রথম ${limit} জন ফ্রি প্রোমো কোটা পূর্ণ হয়ে গেছে।`,
    reasonEn: `The promotional quota of ${limit} free 1-month grants has already been filled.`,
    activeGrantsCount: latest.length,
    remainingPromoSlots: Math.max(0, limit - latest.length)
  };
}

async function parseJsonBody(request: Request): Promise<Record<string, unknown>> {
  const raw = await request.text();
  if (!raw || !raw.trim()) return {};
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

export async function handleVerificationExamRoutes(
  ctx: VerificationWorkerContext
): Promise<VerificationWorkerResult | null> {
  const { request, pathname, method, env, projectId, nowMs, firestoreClient } = ctx;
  const db = env.DB;
  if (!db) return null;

  const isVerifPath =
    pathname.startsWith('/api/verification-exam/') ||
    pathname === '/api/admin/verification-exam' ||
    pathname.startsWith('/api/admin/verification-exam/');
  if (!isVerifPath) return null;

  await ensureVerificationTablesD1(db);

  let optionalAuthUser: DecodedAuthUser | undefined;
  if (request.headers.get('authorization')?.startsWith('Bearer ')) {
    try {
      optionalAuthUser = await authenticateFirebaseRequest(request, {
        projectId,
        environment: env.ENVIRONMENT,
        jwksFetcher: ctx.jwksFetcher,
        tokenVerifier: ctx.tokenVerifier,
        nowMs
      });
    } catch {
      optionalAuthUser = undefined;
    }
  }

  if (pathname === '/api/verification-exam/overview' && method === 'GET') {
    const [config, grants] = await Promise.all([loadConfigD1(db, nowMs), listGrantsD1(db)]);
    const activeGrants = grants.filter(g => g.status === 'granted');
    const limit = clampPromoGrantLimit(config.promoGrantLimit);
    let myAttempt: VerificationAttempt | null = null;
    if (optionalAuthUser) {
      const attRow = await db
        .prepare(`SELECT * FROM edge_verification_attempts WHERE user_id = ?1 ORDER BY start_time DESC LIMIT 1`)
        .bind(optionalAuthUser.uid)
        .first<Record<string, unknown>>();
      if (attRow) myAttempt = rowToAttempt(attRow);
    }
    const myGrant = optionalAuthUser
      ? activeGrants.find(
          g =>
            g.userId === optionalAuthUser!.uid ||
            (optionalAuthUser!.email && normalizeVerificationEmail(g.email) === normalizeVerificationEmail(optionalAuthUser!.email))
        ) || null
      : null;

    return {
      status: 200,
      payload: {
        config: { ...config, promoGrantLimit: limit, questionCount: config.questionIds.length },
        activeGrantsCount: activeGrants.length,
        remainingPromoSlots: Math.max(0, limit - activeGrants.length),
        myAttempt,
        myGrant
      }
    };
  }

  if (pathname === '/api/verification-exam/start' && method === 'POST') {
    const body = await parseJsonBody(request);
    const fullName = String(body.fullName || '').trim().slice(0, 120);
    const rawMobile = String(body.mobile || '').trim().slice(0, 32);
    const normalizedMobile = normalizeVerificationMobile(rawMobile);
    const rawEmail = String(body.email || optionalAuthUser?.email || '').trim().slice(0, 140);
    const normalizedEmail = normalizeVerificationEmail(rawEmail);
    const institution = typeof body.institution === 'string' ? body.institution.trim().slice(0, 160) : undefined;
    const educationLevel = typeof body.educationLevel === 'string' ? body.educationLevel.trim().slice(0, 100) : undefined;
    const consentAccepted = body.consentAccepted === true;

    if (fullName.length < 2) return { status: 400, payload: { error: 'INVALID_NAME', message: 'Full name is required.' } };
    if (!isValidVerificationMobile(normalizedMobile)) return { status: 400, payload: { error: 'INVALID_MOBILE', message: 'Valid mobile number is required.' } };
    if (!isValidVerificationEmail(normalizedEmail)) return { status: 400, payload: { error: 'INVALID_EMAIL', message: 'Valid email address is required.' } };

    const config = await loadConfigD1(db, nowMs);
    if (!config.isActive) return { status: 403, payload: { error: 'VERIFICATION_EXAM_INACTIVE', message: 'Verification exam is currently closed.' } };
    if (config.requireConsent && !consentAccepted) return { status: 400, payload: { error: 'CONSENT_REQUIRED', message: 'Consent must be accepted.' } };

    const existingPartRow = await db
      .prepare(`SELECT * FROM edge_verification_participants WHERE normalized_mobile = ?1 OR normalized_email = ?2 LIMIT 1`)
      .bind(normalizedMobile, normalizedEmail)
      .first<Record<string, unknown>>();
    let participant = existingPartRow ? rowToParticipant(existingPartRow) : null;

    if (
      participant &&
      (participant.normalizedMobile !== normalizedMobile ||
        participant.normalizedEmail !== normalizedEmail ||
        (optionalAuthUser?.uid && participant.userId && participant.userId !== optionalAuthUser.uid))
    ) {
      return { status: 409, payload: { error: 'DUPLICATE_PARTICIPANT', message: 'Mobile or email already registered.' } };
    }

    if (!config.allowDuplicateAttempt) {
      const attRow = await db
        .prepare(
          `SELECT * FROM edge_verification_attempts
           WHERE participant_id = ?1 OR mobile = ?2 OR email = ?3 OR (?4 IS NOT NULL AND user_id = ?4)
           ORDER BY start_time DESC LIMIT 1`
        )
        .bind(participant?.id || '__none__', rawMobile, rawEmail, optionalAuthUser?.uid || null)
        .first<Record<string, unknown>>();
      if (attRow) {
        const existingAttempt = rowToAttempt(attRow);
        const deadlineMs = Date.parse(existingAttempt.deadlineTime);
        if (existingAttempt.status === 'in_progress' && Number.isFinite(deadlineMs) && deadlineMs > nowMs) {
          return {
            status: 200,
            payload: {
              success: true,
              resumed: true,
              participant,
              attempt: existingAttempt,
              questions: existingAttempt.questions || [],
              durationMinutes: config.durationMinutes,
              deadlineTime: existingAttempt.deadlineTime
            }
          };
        }
        return {
          status: 409,
          payload: {
            error: 'DUPLICATE_VERIFICATION_ATTEMPT',
            message: 'Duplicate verification exam participation is not allowed.'
          }
        };
      }
    }

    const nowIso = new Date(nowMs).toISOString();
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
        ...(optionalAuthUser?.uid ? { userId: optionalAuthUser.uid } : {}),
        consentAccepted,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      await db
        .prepare(
          `INSERT INTO edge_verification_participants (
             id, full_name, mobile, normalized_mobile, email, normalized_email, institution, education_level, user_id, consent_accepted, created_at, updated_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`
        )
        .bind(
          participant.id,
          participant.fullName,
          participant.mobile,
          participant.normalizedMobile,
          participant.email,
          participant.normalizedEmail,
          participant.institution || null,
          participant.educationLevel || null,
          participant.userId || null,
          participant.consentAccepted ? 1 : 0,
          nowIso,
          nowIso
        )
        .run();
    }

    const qRes = await db
      .prepare(
        `SELECT id, subject_id, topic_id, question_bn, question_en, options_bn_json, options_en_json,
                legal_reference, difficulty, status, is_demo_sample, created_at, updated_at
         FROM question_bank_cache WHERE status = 'published' ORDER BY id ASC LIMIT 250`
      )
      .all<Record<string, unknown>>();

    const allSanitized: Question[] = qRes.results.map(r => ({
      id: String(r.id),
      subjectId: String(r.subject_id),
      ...(r.topic_id ? { topicId: String(r.topic_id) } : {}),
      questionBn: String(r.question_bn),
      questionEn: String(r.question_en || r.question_bn),
      optionsBn: safeJson(String(r.options_bn_json || '[]'), []),
      optionsEn: safeJson(String(r.options_en_json || '[]'), []),
      legalReference: String(r.legal_reference || ''),
      difficulty: String(r.difficulty || 'medium') as Question['difficulty'],
      status: 'published',
      isDemoSample: Number(r.is_demo_sample) === 1,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }));

    let selected: Question[] = [];
    if (config.questionIds.length > 0) {
      const map = new Map(allSanitized.map(q => [q.id, q]));
      selected = config.questionIds.map(id => map.get(id)).filter((q): q is Question => Boolean(q));
    }
    if (selected.length === 0) selected = allSanitized.slice(0, 100);
    if (selected.length === 0) {
      return { status: 400, payload: { error: 'NO_QUESTIONS_AVAILABLE', message: 'No published questions available.' } };
    }

    const deadlineTime = new Date(nowMs + Math.max(1, config.durationMinutes) * 60_000).toISOString();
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
      totalQuestions: selected.length,
      answeredCount: 0,
      lastSavedAt: nowIso,
      questions: selected
    };

    await db
      .prepare(
        `INSERT INTO edge_verification_attempts (
           id, participant_id, config_id, user_id, full_name, mobile, email, start_time, deadline_time,
           status, answers_json, total_questions, answered_count, last_saved_at, questions_snapshot_json
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'in_progress', '{}', ?10, 0, ?11, ?12)`
      )
      .bind(
        attempt.id,
        attempt.participantId,
        attempt.configId,
        attempt.userId || null,
        attempt.fullName,
        attempt.mobile,
        attempt.email,
        attempt.startTime,
        attempt.deadlineTime,
        attempt.totalQuestions,
        nowIso,
        JSON.stringify(selected)
      )
      .run();

    return {
      status: 200,
      payload: {
        success: true,
        resumed: false,
        participant,
        attempt,
        questions: selected,
        durationMinutes: config.durationMinutes,
        deadlineTime
      }
    };
  }

  if (pathname === '/api/verification-exam/answer' && method === 'POST') {
    const body = await parseJsonBody(request);
    const attemptId = String(body.attemptId || '').trim();
    const rawAnswers = body.answers;
    if (!attemptId || !rawAnswers || typeof rawAnswers !== 'object' || Array.isArray(rawAnswers)) {
      return { status: 400, payload: { error: 'INVALID_PAYLOAD', message: 'attemptId and answers object are required.' } };
    }
    const cleanAnswers: Record<string, number> = {};
    for (const [qid, opt] of Object.entries(rawAnswers as Record<string, unknown>)) {
      const n = Number(opt);
      if (Number.isInteger(n) && n >= 0 && n <= 3) cleanAnswers[qid] = n;
    }
    const nowIso = new Date(nowMs).toISOString();
    const res = await db
      .prepare(
        `UPDATE edge_verification_attempts
         SET answers_json = ?1, answered_count = ?2, last_saved_at = ?3
         WHERE id = ?4 AND status = 'in_progress'`
      )
      .bind(JSON.stringify(cleanAnswers), Object.keys(cleanAnswers).length, nowIso, attemptId)
      .run();
    if (Number(res.meta?.changes ?? 0) === 0) {
      return { status: 409, payload: { error: 'ATTEMPT_NOT_EDITABLE', message: 'Attempt not found or already finalized.' } };
    }
    return { status: 200, payload: { success: true, answeredCount: Object.keys(cleanAnswers).length, lastSavedAt: nowIso } };
  }

  if (pathname === '/api/verification-exam/submit' && method === 'POST') {
    const body = await parseJsonBody(request);
    const attemptId = String(body.attemptId || '').trim();
    if (!attemptId) return { status: 400, payload: { error: 'INVALID_PAYLOAD', message: 'attemptId is required.' } };

    const attRow = await db
      .prepare(`SELECT * FROM edge_verification_attempts WHERE id = ?1`)
      .bind(attemptId)
      .first<Record<string, unknown>>();
    if (!attRow) return { status: 404, payload: { error: 'ATTEMPT_NOT_FOUND', message: 'Attempt not found.' } };
    const attempt = rowToAttempt(attRow);
    const partRow = await db
      .prepare(`SELECT * FROM edge_verification_participants WHERE id = ?1`)
      .bind(attempt.participantId)
      .first<Record<string, unknown>>();
    if (!partRow) return { status: 404, payload: { error: 'PARTICIPANT_NOT_FOUND', message: 'Participant not found.' } };
    const participant = rowToParticipant(partRow);
    const config = await loadConfigD1(db, nowMs);

    if (attempt.status !== 'in_progress') {
      const grants = await listGrantsD1(db);
      const existingGrant = grants.find(g => g.attemptId === attempt.id && g.status === 'granted') || null;
      return {
        status: 200,
        payload: {
          success: true,
          alreadySubmitted: true,
          attempt,
          promoResult: {
            granted: Boolean(existingGrant),
            grant: existingGrant,
            remainingPromoSlots: Math.max(0, clampPromoGrantLimit(config.promoGrantLimit) - grants.filter(g => g.status === 'granted').length)
          }
        }
      };
    }

    const rawAnswers = body.answers && typeof body.answers === 'object' && !Array.isArray(body.answers) ? body.answers : attempt.answers;
    const cleanAnswers: Record<string, number> = {};
    for (const [qid, opt] of Object.entries(rawAnswers as Record<string, unknown>)) {
      const n = Number(opt);
      if (Number.isInteger(n) && n >= 0 && n <= 3) cleanAnswers[qid] = n;
    }

    const qIds = (attempt.questions || []).map(q => q.id);
    const keyMap = new Map<string, number>();
    for (let i = 0; i < qIds.length; i += 80) {
      const chunk = qIds.slice(i, i + 80);
      const placeholders = chunk.map((_, idx) => `?${idx + 1}`).join(', ');
      const kRes = await db
        .prepare(`SELECT question_id, correct_option_index FROM question_keys_cache WHERE question_id IN (${placeholders})`)
        .bind(...chunk)
        .all<{ question_id: string; correct_option_index: number }>();
      kRes.results.forEach(r => keyMap.set(r.question_id, Number(r.correct_option_index)));
    }

    let correctCount = 0;
    let incorrectCount = 0;
    let unansweredCount = 0;
    for (const qId of qIds) {
      const picked = cleanAnswers[qId];
      if (picked === undefined) unansweredCount += 1;
      else if (picked === (keyMap.get(qId) ?? -1)) correctCount += 1;
      else incorrectCount += 1;
    }
    const totalQuestions = qIds.length;
    const answeredCount = correctCount + incorrectCount;
    const finalScore = Number(Math.max(0, correctCount - incorrectCount * 0.25).toFixed(2));
    const percentage = totalQuestions > 0 ? Math.max(0, Math.round((finalScore / totalQuestions) * 1000) / 10) : 0;

    const nowIso = new Date(nowMs).toISOString();
    const deadlineMs = Date.parse(attempt.deadlineTime);
    const status: VerificationAttempt['status'] = Boolean(body.isAutoTimeout) || (Number.isFinite(deadlineMs) && nowMs > deadlineMs + 5000)
      ? 'timed_out'
      : 'submitted';

    const finalized: VerificationAttempt = {
      ...attempt,
      ...(optionalAuthUser?.uid && !attempt.userId ? { userId: optionalAuthUser.uid } : {}),
      answers: cleanAnswers,
      status,
      submittedTime: nowIso,
      lastSavedAt: nowIso,
      totalQuestions,
      answeredCount,
      correctCount,
      incorrectCount,
      unansweredCount,
      finalScore,
      percentage
    };
    const eligibility = evaluateVerificationEligibility(config, participant, finalized);
    finalized.eligibleForPromo = eligibility.eligible;
    finalized.promoGranted = false;

    await db
      .prepare(
        `UPDATE edge_verification_attempts
         SET user_id = ?1, status = ?2, submitted_time = ?3, last_saved_at = ?3,
             answers_json = ?4, total_questions = ?5, answered_count = ?6, correct_count = ?7,
             incorrect_count = ?8, unanswered_count = ?9, final_score = ?10, percentage = ?11,
             eligible_for_promo = ?12
         WHERE id = ?13`
      )
      .bind(
        finalized.userId || null,
        finalized.status,
        nowIso,
        JSON.stringify(finalized.answers),
        totalQuestions,
        answeredCount,
        correctCount,
        incorrectCount,
        unansweredCount,
        finalScore,
        percentage,
        eligibility.eligible ? 1 : 0,
        finalized.id
      )
      .run();

    let promoResult;
    if (eligibility.eligible) {
      promoResult = await tryAllocateVerificationPromoGrantD1({
        db,
        config,
        participant: { ...participant, ...(optionalAuthUser?.uid && !participant.userId ? { userId: optionalAuthUser.uid } : {}) },
        attempt: finalized,
        grantedBy: 'system_auto_atomic',
        nowMs
      });
      finalized.promoGranted = promoResult.granted;
    } else {
      const activeCount = (await listGrantsD1(db)).filter(g => g.status === 'granted').length;
      promoResult = {
        granted: false,
        reasonBn: eligibility.reasonBn,
        reasonEn: eligibility.reasonEn,
        remainingPromoSlots: Math.max(0, clampPromoGrantLimit(config.promoGrantLimit) - activeCount)
      };
    }

    return { status: 200, payload: { success: true, attempt: finalized, eligibility, promoResult } };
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

  if (pathname === '/api/admin/verification-exam' && method === 'GET') {
    const [config, pRes, aRes, grants] = await Promise.all([
      loadConfigD1(db, nowMs),
      db.prepare(`SELECT * FROM edge_verification_participants ORDER BY created_at DESC`).all<Record<string, unknown>>(),
      db.prepare(`SELECT * FROM edge_verification_attempts ORDER BY start_time DESC`).all<Record<string, unknown>>(),
      listGrantsD1(db)
    ]);
    const participants = pRes.results.map(rowToParticipant);
    const attempts = aRes.results.map(rowToAttempt);
    const attemptByPart = new Map<string, VerificationAttempt>();
    attempts.forEach(a => {
      if (!attemptByPart.has(a.participantId)) attemptByPart.set(a.participantId, a);
    });
    const grantByPart = new Map<string, VerificationPromoGrant>();
    grants.forEach(g => {
      if (!grantByPart.has(g.participantId) || g.status === 'granted') grantByPart.set(g.participantId, g);
    });
    const activeGrantsCount = grants.filter(g => g.status === 'granted').length;
    const limit = clampPromoGrantLimit(config.promoGrantLimit);
    return {
      status: 200,
      payload: {
        config: { ...config, promoGrantLimit: limit },
        candidates: participants.map(p => ({
          participant: p,
          attempt: attemptByPart.get(p.id) || null,
          grant: grantByPart.get(p.id) || null
        })),
        grants,
        stats: {
          totalParticipants: participants.length,
          completedAttempts: attempts.filter(a => a.status === 'submitted' || a.status === 'timed_out').length,
          activeGrantsCount,
          promoGrantLimit: limit,
          remainingPromoSlots: Math.max(0, limit - activeGrantsCount)
        }
      }
    };
  }

  if (pathname === '/api/admin/verification-exam/config' && method === 'POST') {
    const prev = await loadConfigD1(db, nowMs);
    const body = await parseJsonBody(request);
    const nowIso = new Date(nowMs).toISOString();
    const minScoreRaw = body.minScorePercentage === null || body.minScorePercentage === '' || body.minScorePercentage === undefined ? null : Number(body.minScorePercentage);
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
      promoGrantLimit: clampPromoGrantLimit(body.promoGrantLimit ?? prev.promoGrantLimit),
      requireConsent: body.requireConsent !== undefined ? Boolean(body.requireConsent) : prev.requireConsent,
      requireCompletedExam: body.requireCompletedExam !== undefined ? Boolean(body.requireCompletedExam) : prev.requireCompletedExam,
      minAnsweredCount: Math.max(0, Number(body.minAnsweredCount ?? prev.minAnsweredCount) || 0),
      minScorePercentage: minScoreRaw !== null && Number.isFinite(minScoreRaw) ? Math.min(100, Math.max(0, minScoreRaw)) : null,
      allowDuplicateAttempt: body.allowDuplicateAttempt !== undefined ? Boolean(body.allowDuplicateAttempt) : prev.allowDuplicateAttempt,
      isActive: body.isActive !== undefined ? Boolean(body.isActive) : prev.isActive,
      updatedAt: nowIso,
      updatedBy: authUser.email || authUser.uid
    };
    await db
      .prepare(
        `INSERT INTO edge_verification_config (
           id, title_bn, title_en, description_bn, description_en, duration_minutes, question_ids_json,
           promo_grant_limit, require_consent, require_completed_exam, min_answered_count, min_score_percentage,
           allow_duplicate_attempt, is_active, updated_at, updated_by
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
         ON CONFLICT(id) DO UPDATE SET
           title_bn = excluded.title_bn, title_en = excluded.title_en,
           description_bn = excluded.description_bn, description_en = excluded.description_en,
           duration_minutes = excluded.duration_minutes, question_ids_json = excluded.question_ids_json,
           promo_grant_limit = excluded.promo_grant_limit, require_consent = excluded.require_consent,
           require_completed_exam = excluded.require_completed_exam, min_answered_count = excluded.min_answered_count,
           min_score_percentage = excluded.min_score_percentage, allow_duplicate_attempt = excluded.allow_duplicate_attempt,
           is_active = excluded.is_active, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
      )
      .bind(
        updated.id,
        updated.titleBn,
        updated.titleEn,
        updated.descriptionBn,
        updated.descriptionEn,
        updated.durationMinutes,
        JSON.stringify(updated.questionIds),
        updated.promoGrantLimit,
        updated.requireConsent ? 1 : 0,
        updated.requireCompletedExam ? 1 : 0,
        updated.minAnsweredCount,
        updated.minScorePercentage,
        updated.allowDuplicateAttempt ? 1 : 0,
        updated.isActive ? 1 : 0,
        updated.updatedAt,
        updated.updatedBy || null
      )
      .run();
    await ownerClient.setDocument('verificationConfigs', updated.id, updated as unknown as Record<string, unknown>).catch(() => undefined);
    return { status: 200, payload: { success: true, config: updated } };
  }

  if (pathname.startsWith('/api/admin/verification-exam/grants/') && method === 'POST') {
    const attemptId = decodeURIComponent(pathname.slice('/api/admin/verification-exam/grants/'.length));
    const body = await parseJsonBody(request);
    const action = body.action === 'revoke' ? 'revoke' : 'grant';
    const attRow = await db.prepare(`SELECT * FROM edge_verification_attempts WHERE id = ?1`).bind(attemptId).first<Record<string, unknown>>();
    if (!attRow) return { status: 404, payload: { error: 'ATTEMPT_NOT_FOUND', message: 'Attempt not found.' } };
    const attempt = rowToAttempt(attRow);
    const partRow = await db.prepare(`SELECT * FROM edge_verification_participants WHERE id = ?1`).bind(attempt.participantId).first<Record<string, unknown>>();
    if (!partRow) return { status: 404, payload: { error: 'PARTICIPANT_NOT_FOUND', message: 'Participant not found.' } };
    const participant = rowToParticipant(partRow);

    if (action === 'revoke') {
      await db
        .prepare(`UPDATE edge_verification_promo_grants SET status = 'revoked' WHERE attempt_id = ?1 AND status = 'granted'`)
        .bind(attemptId)
        .run();
      await db.prepare(`UPDATE edge_verification_attempts SET promo_granted = 0 WHERE id = ?1`).bind(attemptId).run();
      return { status: 200, payload: { success: true, granted: false } };
    }

    const config = await loadConfigD1(db, nowMs);
    const allocated = await tryAllocateVerificationPromoGrantD1({
      db,
      config,
      participant,
      attempt,
      grantedBy: authUser.email || authUser.uid,
      nowMs
    });
    if (!allocated.granted) {
      return { status: 409, payload: { error: 'PROMO_QUOTA_FULL', message: allocated.reasonBn, remainingPromoSlots: 0 } };
    }
    return { status: 200, payload: { success: true, ...allocated } };
  }

  if (pathname === '/api/admin/verification-exam/export' && method === 'GET') {
    const [pRes, aRes, grants] = await Promise.all([
      db.prepare(`SELECT * FROM edge_verification_participants ORDER BY created_at DESC`).all<Record<string, unknown>>(),
      db.prepare(`SELECT * FROM edge_verification_attempts ORDER BY start_time DESC`).all<Record<string, unknown>>(),
      listGrantsD1(db)
    ]);
    const participants = pRes.results.map(rowToParticipant);
    const attempts = aRes.results.map(rowToAttempt);
    const attemptByPart = new Map<string, VerificationAttempt>();
    attempts.forEach(a => {
      if (!attemptByPart.has(a.participantId)) attemptByPart.set(a.participantId, a);
    });
    const grantByPart = new Map<string, VerificationPromoGrant>();
    grants.forEach(g => {
      if (!grantByPart.has(g.participantId) || g.status === 'granted') grantByPart.set(g.participantId, g);
    });
    const csv = buildVerificationCandidatesCsv(
      participants.map(p => ({
        participant: p,
        attempt: attemptByPart.get(p.id) || null,
        grant: grantByPart.get(p.id) || null
      }))
    );
    return {
      status: 200,
      payload: null,
      rawTextBody: `\uFEFF${csv}`,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="sanadprep-verification-candidates.csv"'
      }
    };
  }

  return { status: 404, payload: { error: 'NOT_FOUND', message: 'Verification Exam endpoint not found.' } };
}
