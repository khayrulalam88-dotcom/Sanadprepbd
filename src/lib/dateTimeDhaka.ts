import type { Language } from '../types/index.ts';

export const DHAKA_TIMEZONE = 'Asia/Dhaka';
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_DATETIME_REGEX = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

export interface BarCouncilExamCountdown {
  isAnnounced: boolean;
  isUpcoming: boolean;
  hasPassed: boolean;
  remainingMs: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

export interface ModelTestLiveStatusDisplay {
  isLive: boolean;
  hasScheduledDate: boolean;
  formattedDate: string | null;
  statusText: string;
  dateLineText: string | null;
}

export function normalizeOptionalExamDate(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) return null;
  return trimmed;
}

export function isBarCouncilExamDateAnnounced(targetExamDate?: string | null): boolean {
  return normalizeOptionalExamDate(targetExamDate) !== null;
}

export function formatBarCouncilExamDateDhaka(
  targetExamDate?: string | null,
  language: Language = 'bn',
  includeTime = false
): string | null {
  const normalized = normalizeOptionalExamDate(targetExamDate);
  if (!normalized) return null;

  const dateObj = new Date(normalized);
  if (Number.isNaN(dateObj.getTime())) return null;

  const locale = language === 'bn' ? 'bn-BD' : 'en-US';
  const options: Intl.DateTimeFormatOptions = {
    timeZone: DHAKA_TIMEZONE,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    ...(includeTime
      ? {
          hour: 'numeric',
          minute: '2-digit',
          hour12: true
        }
      : {})
  };

  return new Intl.DateTimeFormat(locale, options).format(dateObj);
}

export function formatDhakaDateTimeInputValue(targetExamDate?: string | null): string {
  const normalized = normalizeOptionalExamDate(targetExamDate);
  if (!normalized) return '';
  const utcMs = Date.parse(normalized);
  if (!Number.isFinite(utcMs)) return '';

  const dhakaDate = new Date(utcMs + DHAKA_OFFSET_MS);
  const year = dhakaDate.getUTCFullYear();
  const month = String(dhakaDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(dhakaDate.getUTCDate()).padStart(2, '0');
  const hours = String(dhakaDate.getUTCHours()).padStart(2, '0');
  const minutes = String(dhakaDate.getUTCMinutes()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

export function parseDhakaDateTimeInputToIso(input?: string | null): string {
  const trimmed = typeof input === 'string' ? input.trim() : '';
  if (!trimmed) return '';

  const localMatch = LOCAL_DATETIME_REGEX.exec(trimmed);
  if (localMatch) {
    const year = Number(localMatch[1]);
    const month = Number(localMatch[2]);
    const day = Number(localMatch[3]);
    const hours = Number(localMatch[4]);
    const minutes = Number(localMatch[5]);
    const seconds = localMatch[6] ? Number(localMatch[6]) : 0;

    if (
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > 31 ||
      hours > 23 ||
      minutes > 59 ||
      seconds > 59
    ) {
      throw new Error('INVALID_EXAM_DATE_INPUT');
    }

    const isoWithOffset = `${localMatch[1]}-${localMatch[2]}-${localMatch[3]}T${localMatch[4]}:${localMatch[5]}:${String(seconds).padStart(2, '0')}+06:00`;
    const ms = Date.parse(isoWithOffset);
    if (!Number.isFinite(ms)) {
      throw new Error('INVALID_EXAM_DATE_INPUT');
    }
    const checkDate = new Date(ms + DHAKA_OFFSET_MS);
    if (
      checkDate.getUTCFullYear() !== year ||
      checkDate.getUTCMonth() + 1 !== month ||
      checkDate.getUTCDate() !== day
    ) {
      throw new Error('INVALID_EXAM_DATE_INPUT');
    }
    return isoWithOffset;
  }

  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) {
    throw new Error('INVALID_EXAM_DATE_INPUT');
  }
  return trimmed;
}

export function getBarCouncilExamCountdown(
  targetExamDate?: string | null,
  nowMs: number = Date.now()
): BarCouncilExamCountdown {
  const normalized = normalizeOptionalExamDate(targetExamDate);
  if (!normalized) {
    return {
      isAnnounced: false,
      isUpcoming: false,
      hasPassed: false,
      remainingMs: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0
    };
  }

  const targetMs = Date.parse(normalized);
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return {
      isAnnounced: true,
      isUpcoming: false,
      hasPassed: true,
      remainingMs: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0
    };
  }

  const totalSeconds = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  return {
    isAnnounced: true,
    isUpcoming: true,
    hasPassed: false,
    remainingMs: diffMs,
    days,
    hours,
    minutes,
    seconds
  };
}

export function parseModelTestScheduledDateDhaka(scheduledDate?: string | null): Date | null {
  if (typeof scheduledDate !== 'string') return null;
  const trimmed = scheduledDate.trim();
  if (!trimmed) return null;

  const dateOnlyMatch = DATE_ONLY_REGEX.exec(trimmed);
  if (dateOnlyMatch) {
    const anchored = new Date(`${trimmed}T12:00:00+06:00`);
    return Number.isNaN(anchored.getTime()) ? null : anchored;
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatModelTestScheduledDateDhaka(
  scheduledDate?: string | null,
  language: Language = 'bn'
): string | null {
  const parsed = parseModelTestScheduledDateDhaka(scheduledDate);
  if (!parsed) return null;

  const locale = language === 'bn' ? 'bn-BD' : 'en-US';
  return new Intl.DateTimeFormat(locale, {
    timeZone: DHAKA_TIMEZONE,
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }).format(parsed);
}

export function getTodayDateInputDhaka(nowMs: number = Date.now()): string {
  const dhakaDate = new Date(nowMs + DHAKA_OFFSET_MS);
  const year = dhakaDate.getUTCFullYear();
  const month = String(dhakaDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(dhakaDate.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getModelTestLiveStatusDisplay(
  exam: { isActive?: boolean; liveDate?: string | null; scheduledDate?: string | null },
  language: Language = 'bn'
): ModelTestLiveStatusDisplay {
  const isLive = exam.isActive === true;
  const authoritativeDate = isLive ? (exam.liveDate || exam.scheduledDate) : exam.scheduledDate;
  const formattedDate = formatModelTestScheduledDateDhaka(authoritativeDate, language);
  const hasScheduledDate = Boolean(formattedDate);

  const statusText = isLive
    ? language === 'bn'
      ? 'লাইভ হয়েছে'
      : 'Live Now'
    : hasScheduledDate
      ? language === 'bn'
        ? 'নির্ধারিত সূচি'
        : 'Scheduled'
      : language === 'bn'
        ? 'প্রস্তুত হচ্ছে'
        : 'Upcoming';

  const dateLineText = hasScheduledDate
    ? isLive
      ? language === 'bn'
        ? `মডেল টেস্ট লাইভ তারিখ: ${formattedDate} (এশিয়া/ঢাকা)`
        : `Model Test Live Date: ${formattedDate} (Asia/Dhaka)`
      : language === 'bn'
        ? `মডেল টেস্ট পাবলিশের তারিখ: ${formattedDate} (এশিয়া/ঢাকা)`
        : `Model Test Publication Date: ${formattedDate} (Asia/Dhaka)`
    : null;

  return {
    isLive,
    hasScheduledDate,
    formattedDate,
    statusText,
    dateLineText
  };
}

export function formatFreeTrialRemainingDhaka(
  expiresAt?: string | null,
  nowMs: number = Date.now(),
  language: Language = 'bn'
): string {
  if (!expiresAt) {
    return language === 'bn' ? 'মেয়াদ উত্তীর্ণ' : 'Expired';
  }
  const expiresMs = Date.parse(expiresAt);
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    return language === 'bn' ? 'মেয়াদ উত্তীর্ণ' : 'Expired';
  }
  const diffMs = expiresMs - nowMs;
  const totalSeconds = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (language === 'bn') {
    if (days > 0) {
      return `${days} দিন ${hours} ঘণ্টা ${minutes} মিনিট বাকি`;
    }
    if (hours > 0) {
      return `${hours} ঘণ্টা ${minutes} মিনিট বাকি`;
    }
    return `${minutes} মিনিট ${String(seconds).padStart(2, '0')} সেকেন্ড বাকি`;
  }

  if (days > 0) {
    return `${days}d ${hours}h ${minutes}m left`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m left`;
  }
  return `${minutes}m ${String(seconds).padStart(2, '0')}s left`;
}

