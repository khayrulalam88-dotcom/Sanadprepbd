import type {
  AnsweredQuestionRecord,
  ExamResult,
  OverallPracticeProgress,
  PreviousYearPracticeAttempt
} from '../types';

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

export interface StudyStreakDay {
  dateKey: string;
  active: boolean;
}

export interface StudyStreakSummary {
  currentStreakDays: number;
  longestStreakDays: number;
  activeToday: boolean;
  totalActiveDays: number;
  last7Days: StudyStreakDay[];
}

export interface ExamAnalyticsSummary {
  totalExams: number;
  passedExams: number;
  passRatePercent: number;
  avgScorePercent: number;
  avgScoreMarks: number;
  bestScorePercent: number;
  totalCorrect: number;
  totalWrong: number;
  mcqAccuracyPercent: number;
  totalTimeMinutes: number;
}

export interface PracticeAnalyticsSummary {
  uniqueQuestionsPracticed: number;
  totalPublishedPool: number;
  coveragePercent: number;
  practiceCorrect: number;
  practiceWrong: number;
  practiceAccuracyPercent: number;
  pyqAttemptsCount: number;
  pyqAnsweredCount: number;
  pyqAccuracyPercent: number;
  favouritesCount: number;
}

export function toDhakaDateKey(input: string | number | undefined | null): string | null {
  if (input === undefined || input === null || input === '') return null;
  const ms = typeof input === 'number' ? input : Date.parse(String(input));
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms + DHAKA_OFFSET_MS);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function shiftDhakaDateKey(dateKey: string, deltaDays: number): string {
  const [yStr, mStr, dStr] = dateKey.split('-');
  const shifted = new Date(
    Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr) + deltaDays)
  );
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function calculateStudyStreak(params: {
  examResults?: ExamResult[];
  answeredQuestions?: Record<string, AnsweredQuestionRecord>;
  pyqAttempts?: PreviousYearPracticeAttempt[];
  nowMs?: number;
}): StudyStreakSummary {
  const nowMs = params.nowMs ?? Date.now();
  const todayKey = toDhakaDateKey(nowMs) || '1970-01-01';
  const yesterdayKey = shiftDhakaDateKey(todayKey, -1);

  const activeSet = new Set<string>();
  const addTimestamp = (ts: string | number | undefined | null) => {
    const key = toDhakaDateKey(ts);
    if (key && key <= todayKey) {
      activeSet.add(key);
    }
  };

  for (const r of params.examResults || []) {
    addTimestamp(r.submittedAt);
  }
  if (params.answeredQuestions) {
    for (const rec of Object.values(params.answeredQuestions)) {
      addTimestamp(rec?.timestamp);
    }
  }
  for (const attempt of params.pyqAttempts || []) {
    addTimestamp(attempt.submittedAt || attempt.startedAt);
  }

  const activeToday = activeSet.has(todayKey);

  let currentStreakDays = 0;
  let cursor = activeToday ? todayKey : activeSet.has(yesterdayKey) ? yesterdayKey : null;
  while (cursor && activeSet.has(cursor)) {
    currentStreakDays += 1;
    cursor = shiftDhakaDateKey(cursor, -1);
  }

  const sortedKeys = Array.from(activeSet).sort();
  let longestStreakDays = 0;
  let running = 0;
  let prevKey: string | null = null;
  for (const key of sortedKeys) {
    if (prevKey && shiftDhakaDateKey(prevKey, 1) === key) {
      running += 1;
    } else {
      running = 1;
    }
    if (running > longestStreakDays) {
      longestStreakDays = running;
    }
    prevKey = key;
  }

  const last7Days: StudyStreakDay[] = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const dateKey = shiftDhakaDateKey(todayKey, offset);
    last7Days.push({
      dateKey,
      active: activeSet.has(dateKey)
    });
  }

  return {
    currentStreakDays,
    longestStreakDays,
    activeToday,
    totalActiveDays: activeSet.size,
    last7Days
  };
}

export function computeExamStats(examResults: ExamResult[]): ExamAnalyticsSummary {
  const totalExams = examResults.length;
  if (totalExams === 0) {
    return {
      totalExams: 0,
      passedExams: 0,
      passRatePercent: 0,
      avgScorePercent: 0,
      avgScoreMarks: 0,
      bestScorePercent: 0,
      totalCorrect: 0,
      totalWrong: 0,
      mcqAccuracyPercent: 0,
      totalTimeMinutes: 0
    };
  }

  let passedExams = 0;
  let sumPercent = 0;
  let sumMarks = 0;
  let bestScorePercent = 0;
  let totalCorrect = 0;
  let totalWrong = 0;
  let totalSeconds = 0;

  for (const r of examResults) {
    const pct = Number.isFinite(r.percentage) ? r.percentage : 0;
    const isPassed = r.passed !== undefined ? Boolean(r.passed) : pct >= 50;
    if (isPassed) passedExams += 1;
    sumPercent += pct;
    sumMarks += Number.isFinite(r.finalScore) ? r.finalScore : 0;
    if (pct > bestScorePercent) bestScorePercent = pct;
    totalCorrect += Math.max(0, r.correctAnswersCount || 0);
    totalWrong += Math.max(0, r.incorrectAnswersCount || 0);
    totalSeconds += Math.max(0, r.timeSpentSeconds || 0);
  }

  const attemptedMcq = totalCorrect + totalWrong;
  return {
    totalExams,
    passedExams,
    passRatePercent: Math.round((passedExams / totalExams) * 100),
    avgScorePercent: Math.round((sumPercent / totalExams) * 10) / 10,
    avgScoreMarks: Math.round((sumMarks / totalExams) * 10) / 10,
    bestScorePercent: Math.round(bestScorePercent * 10) / 10,
    totalCorrect,
    totalWrong,
    mcqAccuracyPercent: attemptedMcq > 0 ? Math.round((totalCorrect / attemptedMcq) * 100) : 0,
    totalTimeMinutes: Math.round(totalSeconds / 60)
  };
}

export function computePracticeStats(params: {
  answeredQuestions?: Record<string, AnsweredQuestionRecord>;
  overallPracticeProgress?: OverallPracticeProgress;
  pyqAttempts?: PreviousYearPracticeAttempt[];
  favouritesCount?: number;
}): PracticeAnalyticsSummary {
  const records = params.answeredQuestions ? Object.values(params.answeredQuestions) : [];
  let practiceCorrect = 0;
  let practiceWrong = 0;
  for (const rec of records) {
    if (!rec) continue;
    if (rec.isCorrect) practiceCorrect += 1;
    else practiceWrong += 1;
  }

  const practiceTotal = practiceCorrect + practiceWrong;
  const totalPublishedPool = Math.max(0, params.overallPracticeProgress?.totalPublished ?? 0);
  const uniqueQuestionsPracticed =
    totalPublishedPool > 0
      ? Math.max(0, params.overallPracticeProgress?.uniqueAnswered ?? records.length)
      : records.length;
  const coveragePercent =
    totalPublishedPool > 0
      ? Math.min(100, Math.round((uniqueQuestionsPracticed / totalPublishedPool) * 100))
      : Math.max(0, params.overallPracticeProgress?.percentage ?? 0);

  const pyqAttempts = params.pyqAttempts || [];
  let pyqCorrect = 0;
  let pyqWrong = 0;
  for (const attempt of pyqAttempts) {
    pyqCorrect += Math.max(0, attempt.correctCount || 0);
    pyqWrong += Math.max(0, attempt.incorrectCount || 0);
  }
  const pyqAnsweredCount = pyqCorrect + pyqWrong;

  return {
    uniqueQuestionsPracticed,
    totalPublishedPool,
    coveragePercent,
    practiceCorrect,
    practiceWrong,
    practiceAccuracyPercent: practiceTotal > 0 ? Math.round((practiceCorrect / practiceTotal) * 100) : 0,
    pyqAttemptsCount: pyqAttempts.length,
    pyqAnsweredCount,
    pyqAccuracyPercent: pyqAnsweredCount > 0 ? Math.round((pyqCorrect / pyqAnsweredCount) * 100) : 0,
    favouritesCount: Math.max(0, params.favouritesCount ?? 0)
  };
}
