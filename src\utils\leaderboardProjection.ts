import type { PublicLeaderboardEntry } from '../types/index.ts';

/**
 * Projects an internal leaderboard record into a strictly sanitized public merit entry.
 * Strips all internal identifiers (userId, document id, examId, etc.) and emits only
 * the fields required for public merit display.
 */
export function toPublicLeaderboardEntry(
  raw: Record<string, unknown>,
  rank?: number
): PublicLeaderboardEntry {
  const numericRank =
    typeof rank === 'number' && Number.isFinite(rank)
      ? rank
      : typeof raw.rank === 'number' && Number.isFinite(raw.rank)
        ? raw.rank
        : undefined;

  const entry: PublicLeaderboardEntry = {
    ...(numericRank !== undefined ? { rank: numericRank } : {}),
    studentName: String(raw.studentName ?? 'Student'),
    examTitleBn: String(raw.examTitleBn ?? ''),
    examTitleEn: String(raw.examTitleEn ?? ''),
    score: Number(raw.score ?? 0),
    totalMarks: Number(raw.totalMarks ?? 0),
    percentage: Number(raw.percentage ?? 0),
    correctAnswersCount: Number(raw.correctAnswersCount ?? 0),
    incorrectAnswersCount: Number(raw.incorrectAnswersCount ?? 0),
    unansweredCount: Number(raw.unansweredCount ?? 0),
    timeSpentSeconds: Number(raw.timeSpentSeconds ?? 0),
    completedAt: String(raw.completedAt ?? '')
  };

  return entry;
}
