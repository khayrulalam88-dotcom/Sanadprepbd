import type {
  VerificationAttempt,
  VerificationExamConfig,
  VerificationParticipant,
  VerificationPromoGrant
} from '../types/index.ts';

export const MAX_VERIFICATION_PROMO_GRANTS = 20;
export const VERIFICATION_PROMO_DURATION_DAYS = 30;
export const DEFAULT_VERIFICATION_EXAM_CONFIG_ID = 'default_verification_exam';

export function buildDefaultVerificationExamConfig(nowIso = new Date().toISOString()): VerificationExamConfig {
  return {
    id: DEFAULT_VERIFICATION_EXAM_CONFIG_ID,
    titleBn: 'সানাদ প্রিপ বিডি ৬০ মিনিটের অনলাইন ভেরিফিকেশন পরীক্ষা',
    titleEn: 'Sanad Prep BD 60-Minute Online Verification Exam',
    descriptionBn:
      'যোগ্য অংশগ্রহণকারীদের জন্য ৬০ মিনিটের নির্ধারিত ভেরিফিকেশন মূল্যায়ন। অ্যাডমিন নির্ধারিত শর্ত সাপেক্ষে পরবর্তী ২০ জন যোগ্য পরীক্ষার্থী ১ মাসের (৩০ দিন) ফ্রি প্রো অ্যাক্সেস পাবেন।',
    descriptionEn:
      'Dedicated 60-minute online verification assessment. Subject to Admin-configured eligibility, the next 20 eligible participants receive 1 month (30 days) of free Pro access.',
    durationMinutes: 60,
    questionIds: [],
    promoGrantLimit: MAX_VERIFICATION_PROMO_GRANTS,
    requireConsent: true,
    requireCompletedExam: true,
    minAnsweredCount: 1,
    minScorePercentage: null,
    allowDuplicateAttempt: false,
    isActive: true,
    updatedAt: nowIso
  };
}

export function normalizeVerificationMobile(raw: string): string {
  const digitsOnly = String(raw || '').replace(/[\s\-().+]/g, '');
  if (!digitsOnly) return '';
  if (digitsOnly.startsWith('8801') && digitsOnly.length === 13) {
    return `0${digitsOnly.slice(3)}`;
  }
  if (digitsOnly.startsWith('88001') && digitsOnly.length === 14) {
    return digitsOnly.slice(3);
  }
  return digitsOnly;
}

export function isValidVerificationMobile(normalized: string): boolean {
  if (/^01[3-9]\d{8}$/.test(normalized)) return true;
  // Also allow standard 10-15 digit E.164-like numbers if someone uses a non-BD test number,
  // while keeping BD 013..019 canonical
  return /^[0-9]{10,15}$/.test(normalized);
}

export function normalizeVerificationEmail(raw: string): string {
  return String(raw || '').trim().toLowerCase();
}

export function isValidVerificationEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

export function clampPromoGrantLimit(rawLimit: unknown): number {
  const n = Number(rawLimit ?? MAX_VERIFICATION_PROMO_GRANTS);
  if (!Number.isFinite(n) || n < 1) return MAX_VERIFICATION_PROMO_GRANTS;
  return Math.min(MAX_VERIFICATION_PROMO_GRANTS, Math.floor(n));
}

export function evaluateVerificationEligibility(
  config: VerificationExamConfig,
  participant: Pick<VerificationParticipant, 'consentAccepted'>,
  attempt: Pick<VerificationAttempt, 'status' | 'answeredCount' | 'percentage'>
): { eligible: boolean; reasonBn: string; reasonEn: string } {
  if (config.requireConsent && !participant.consentAccepted) {
    return {
      eligible: false,
      reasonBn: 'অংশগ্রহণকারীর সম্মতি (Consent) পাওয়া যায়নি।',
      reasonEn: 'Participant consent was not accepted.'
    };
  }
  if (config.requireCompletedExam && attempt.status !== 'submitted' && attempt.status !== 'timed_out') {
    return {
      eligible: false,
      reasonBn: 'ভেরিফিকেশন পরীক্ষাটি এখনো জমা দেওয়া হয়নি।',
      reasonEn: 'Verification exam has not been completed.'
    };
  }
  const minAnswered = Math.max(0, Number(config.minAnsweredCount ?? 0));
  if (Number(attempt.answeredCount || 0) < minAnswered) {
    return {
      eligible: false,
      reasonBn: `ন্যূনতম ${minAnswered}টি প্রশ্নের উত্তর দেওয়া আবশ্যক।`,
      reasonEn: `At least ${minAnswered} answered questions are required.`
    };
  }
  if (
    config.minScorePercentage !== null &&
    config.minScorePercentage !== undefined &&
    Number.isFinite(Number(config.minScorePercentage))
  ) {
    const minPct = Number(config.minScorePercentage);
    if (Number(attempt.percentage ?? 0) < minPct) {
      return {
        eligible: false,
        reasonBn: `নির্ধারিত ন্যূনতম ${minPct}% নম্বর অর্জিত হয়নি।`,
        reasonEn: `Minimum ${minPct}% score requirement was not met.`
      };
    }
  }
  return {
    eligible: true,
    reasonBn: 'প্রোমো অ্যাক্সেসের জন্য যোগ্য হিসেবে বিবেচিত হয়েছেন।',
    reasonEn: 'Eligible for promotional access.'
  };
}

/**
 * Neutralizes CSV/Excel formula injection payloads (=, +, -, @, \t, \r)
 * before quoting according to RFC 4180.
 */
export function sanitizeCsvCell(rawValue: unknown): string {
  const str = String(rawValue ?? '');
  const trimmedStart = str.replace(/^[\u0000-\u0020]+/, '');
  const needsPrefix =
    /^[=+\-@\t\r]/.test(str) || /^[=+\-@]/.test(trimmedStart);
  const safe = needsPrefix ? `'${str}` : str;
  const escaped = safe.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function buildVerificationCandidatesCsv(rows: Array<{
  participant: VerificationParticipant;
  attempt?: VerificationAttempt | null;
  grant?: VerificationPromoGrant | null;
}>): string {
  const headers = [
    'Participant ID',
    'Full Name',
    'Mobile',
    'Email',
    'Institution',
    'Education Level',
    'Consent Accepted',
    'Attempt ID',
    'Attempt Status',
    'Answered Count',
    'Total Questions',
    'Correct Count',
    'Incorrect Count',
    'Final Score',
    'Percentage',
    'Eligible For Promo',
    'Promo Granted',
    'Grant Number',
    'Grant Status',
    'Promo Expires At',
    'Started At',
    'Submitted At'
  ];

  const lines = [headers.map(sanitizeCsvCell).join(',')];

  for (const row of rows) {
    const { participant: p, attempt: a, grant: g } = row;
    lines.push(
      [
        p.id,
        p.fullName,
        p.mobile,
        p.email,
        p.institution || '',
        p.educationLevel || '',
        p.consentAccepted ? 'YES' : 'NO',
        a?.id || '',
        a?.status || 'not_started',
        a?.answeredCount ?? 0,
        a?.totalQuestions ?? 0,
        a?.correctCount ?? 0,
        a?.incorrectCount ?? 0,
        a?.finalScore ?? 0,
        a?.percentage ?? 0,
        a?.eligibleForPromo ? 'YES' : 'NO',
        a?.promoGranted || g?.status === 'granted' ? 'YES' : 'NO',
        g?.grantNumber ?? '',
        g?.status || '',
        g?.expiresAt || '',
        a?.startTime || p.createdAt,
        a?.submittedTime || ''
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
  }

  return lines.join('\r\n');
}
