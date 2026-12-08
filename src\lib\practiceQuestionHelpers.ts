import type { AnsweredQuestionRecord, Question } from '../types';

export interface PracticeCheckFeedback {
  questionId?: string;
  isCorrect: boolean;
  correctOptionIndex: number;
  explanationBn?: string;
  explanationEn?: string;
  legalReference?: string;
}

export interface ResolvedPracticeQuestionState {
  isAnswered: boolean;
  answeredIdx?: number;
  isCorrect?: boolean;
  correctOptionIndex?: number;
  explanationBn?: string;
  explanationEn?: string;
  legalReference?: string;
  needsFeedbackHydration: boolean;
}

/**
 * Legacy static placeholder IDs from src/data/mockData.ts (SAMPLE_QUESTIONS).
 * These static stubs do not exist in D1 or Firestore and must never sit ahead of
 * authoritative backend questions in Subject Practice.
 */
export const LEGACY_UNBACKED_DEMO_IDS: ReadonlySet<string> = new Set([
  'q_cpc_1',
  'q_sra_1',
  'q_crpc_1',
  'q_penal_1',
  'q_evi_1',
  'q_lim_1',
  'q_bco_1'
]);

/**
 * Merges a page of authoritative subject questions fetched from the backend API
 * into client state without leaving unbacked static demo placeholders pinned at index 0.
 */
export function mergeSubjectQuestionPage(
  prev: Question[],
  fetched: Question[],
  subjectId: string,
  options?: {
    isOwner?: boolean;
    isInitialPage?: boolean;
  }
): Question[] {
  const isOwner = Boolean(options?.isOwner);
  const isInitialPage = Boolean(options?.isInitialPage);
  const fetchedIds = new Set(fetched.map(q => q.id));
  const prevById = new Map<string, Question>();

  for (const q of prev) {
    if (LEGACY_UNBACKED_DEMO_IDS.has(q.id) && !fetchedIds.has(q.id)) {
      continue;
    }
    prevById.set(q.id, q);
  }

  const mergeQuestion = (sq: Question): Question => {
    const existing = prevById.get(sq.id);
    return existing && isOwner ? { ...sq, ...existing } : sq;
  };

  if (isInitialPage) {
    const remaining: Question[] = [];
    for (const q of prev) {
      if (LEGACY_UNBACKED_DEMO_IDS.has(q.id) && !fetchedIds.has(q.id)) {
        continue;
      }
      if (!fetchedIds.has(q.id)) {
        remaining.push(q);
      }
    }
    return [...fetched.map(mergeQuestion), ...remaining];
  }

  const map = new Map<string, Question>();
  for (const q of prev) {
    if (LEGACY_UNBACKED_DEMO_IDS.has(q.id) && !fetchedIds.has(q.id)) {
      continue;
    }
    map.set(q.id, q);
  }
  for (const sq of fetched) {
    map.set(sq.id, mergeQuestion(sq));
  }
  return Array.from(map.values());
}

function isValidOptionIndex(val: unknown): val is number {
  return typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= 3;
}

/**
 * Resolves practice answer & explanation feedback strictly by question.id (never array position).
 * Never mutates or overwrites canonical fields on the sanitized Question object itself:
 * canonical Question fields (when present, e.g. owner view) take precedence over cached attempt
 * metadata, while live session check responses and persisted AnsweredQuestionRecord feedback
 * supply post-attempt correctOptionIndex and explanations cleanly for revisited questions.
 */
export function resolvePracticeQuestionState(params: {
  question?: Question | null;
  selectedAnswers?: Record<string, number>;
  checkedResults?: Record<string, PracticeCheckFeedback>;
  answeredQuestions?: Record<string, AnsweredQuestionRecord>;
  currentUserId?: string;
}): ResolvedPracticeQuestionState {
  const { question, selectedAnswers, checkedResults, answeredQuestions, currentUserId } = params;
  if (!question || !question.id) {
    return {
      isAnswered: false,
      needsFeedbackHydration: false
    };
  }

  const qId = question.id;
  const rawRecord = answeredQuestions?.[qId];
  const previousRecord =
    rawRecord &&
    rawRecord.questionId === qId &&
    (!rawRecord.userId || !currentUserId || rawRecord.userId === currentUserId)
      ? rawRecord
      : undefined;

  const sessionSelected = selectedAnswers?.[qId];
  const answeredIdx = isValidOptionIndex(sessionSelected)
    ? sessionSelected
    : previousRecord && isValidOptionIndex(previousRecord.selectedOption)
      ? previousRecord.selectedOption
      : undefined;

  const isAnswered = answeredIdx !== undefined;
  const checkedInfo = checkedResults?.[qId];
  const validChecked =
    checkedInfo && (!checkedInfo.questionId || checkedInfo.questionId === qId)
      ? checkedInfo
      : undefined;

  // Authoritative canonical question fields (if present) are never overwritten by stale attempt data
  const canonicalCorrectIdx = isValidOptionIndex(question.correctOptionIndex)
    ? question.correctOptionIndex
    : undefined;
  const checkedCorrectIdx =
    validChecked && isValidOptionIndex(validChecked.correctOptionIndex)
      ? validChecked.correctOptionIndex
      : undefined;
  const persistedCorrectIdx =
    previousRecord && isValidOptionIndex(previousRecord.correctOptionIndex)
      ? previousRecord.correctOptionIndex
      : undefined;

  const correctOptionIndex = canonicalCorrectIdx ?? checkedCorrectIdx ?? persistedCorrectIdx;

  const hasPersistedExplanation =
    previousRecord !== undefined &&
    (previousRecord.explanationBn !== undefined || previousRecord.explanationEn !== undefined);
  const hasCheckedExplanation =
    validChecked !== undefined &&
    (validChecked.explanationBn !== undefined || validChecked.explanationEn !== undefined);

  const explanationBn =
    question.explanationBn !== undefined && question.explanationBn !== ''
      ? question.explanationBn
      : validChecked?.explanationBn ?? previousRecord?.explanationBn;
  const explanationEn =
    question.explanationEn !== undefined && question.explanationEn !== ''
      ? question.explanationEn
      : validChecked?.explanationEn ?? previousRecord?.explanationEn;
  const legalReference =
    question.legalReference || validChecked?.legalReference || previousRecord?.legalReference;

  const isCorrect = isAnswered
    ? correctOptionIndex !== undefined
      ? answeredIdx === correctOptionIndex
      : validChecked?.isCorrect ?? previousRecord?.isCorrect
    : undefined;

  const hasCanonicalFeedback =
    correctOptionIndex !== undefined &&
    (question.explanationBn !== undefined ||
      question.explanationEn !== undefined ||
      hasCheckedExplanation ||
      hasPersistedExplanation);

  return {
    isAnswered,
    answeredIdx,
    isCorrect,
    correctOptionIndex,
    explanationBn,
    explanationEn,
    legalReference,
    needsFeedbackHydration: isAnswered && !hasCanonicalFeedback
  };
}

