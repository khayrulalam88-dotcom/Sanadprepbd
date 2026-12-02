import type { Question } from '../types';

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
