export const QUESTIONS_PER_PAGE = 25;

export const LOCAL_STORAGE_KEY_PRACTICE_PAGES = 'sanadprep_practice_page_by_subject';

export interface QuestionPaginationSlice<T> {
  items: T[];
  pageIndex: number; // 0-based
  pageNumber: number; // 1-based
  totalPages: number;
  totalItems: number;
  pageSize: number;
  startIndex: number; // 0-based global index
  endIndex: number; // 0-based global inclusive index (-1 if empty)
  startNumber: number; // 1-based display number (0 if empty)
  endNumber: number; // 1-based display number (0 if empty)
  hasPrevPage: boolean;
  hasNextPage: boolean;
}

export function normalizePageSize(pageSize?: number): number {
  if (typeof pageSize !== 'number' || !Number.isFinite(pageSize) || pageSize < 1) {
    return QUESTIONS_PER_PAGE;
  }
  return Math.floor(pageSize);
}

export function getTotalPages(totalItems: number, pageSize: number = QUESTIONS_PER_PAGE): number {
  if (!Number.isFinite(totalItems) || totalItems <= 0) return 0;
  const safeSize = normalizePageSize(pageSize);
  return Math.ceil(totalItems / safeSize);
}

export function clampPageIndex(
  pageIndex: number,
  totalItems: number,
  pageSize: number = QUESTIONS_PER_PAGE
): number {
  const totalPages = getTotalPages(totalItems, pageSize);
  if (totalPages === 0) return 0;
  const safeIndex = Number.isFinite(pageIndex) ? Math.floor(pageIndex) : 0;
  return Math.max(0, Math.min(safeIndex, totalPages - 1));
}

export function getPageIndexForQuestionIndex(
  questionIndex: number,
  pageSize: number = QUESTIONS_PER_PAGE
): number {
  const safeSize = normalizePageSize(pageSize);
  const safeQIndex = Number.isFinite(questionIndex) ? Math.max(0, Math.floor(questionIndex)) : 0;
  return Math.floor(safeQIndex / safeSize);
}

export function paginateQuestions<T>(
  allItems: readonly T[],
  requestedPageIndex: number,
  pageSize: number = QUESTIONS_PER_PAGE
): QuestionPaginationSlice<T> {
  const safeSize = normalizePageSize(pageSize);
  const totalItems = allItems.length;
  const totalPages = getTotalPages(totalItems, safeSize);

  if (totalItems === 0 || totalPages === 0) {
    return {
      items: [],
      pageIndex: 0,
      pageNumber: 1,
      totalPages: 0,
      totalItems: 0,
      pageSize: safeSize,
      startIndex: 0,
      endIndex: -1,
      startNumber: 0,
      endNumber: 0,
      hasPrevPage: false,
      hasNextPage: false
    };
  }

  const pageIndex = clampPageIndex(requestedPageIndex, totalItems, safeSize);
  const startIndex = pageIndex * safeSize;
  const items = allItems.slice(startIndex, startIndex + safeSize);
  const endIndex = startIndex + items.length - 1;

  return {
    items,
    pageIndex,
    pageNumber: pageIndex + 1,
    totalPages,
    totalItems,
    pageSize: safeSize,
    startIndex,
    endIndex,
    startNumber: startIndex + 1,
    endNumber: endIndex + 1,
    hasPrevPage: pageIndex > 0,
    hasNextPage: pageIndex < totalPages - 1
  };
}

export function computeRemainingSecondsFromDeadline(
  deadlineTimeIso?: string | null,
  nowMs: number = Date.now()
): number {
  if (!deadlineTimeIso) return 0;
  const deadlineMs = new Date(deadlineTimeIso).getTime();
  if (!Number.isFinite(deadlineMs)) return 0;
  return Math.max(0, Math.floor((deadlineMs - nowMs) / 1000));
}

export function shouldAutoSubmitExam(
  deadlineTimeIso?: string | null,
  status?: string | null,
  nowMs: number = Date.now()
): boolean {
  if (status !== 'in_progress') return false;
  if (!deadlineTimeIso) return false;
  const deadlineMs = new Date(deadlineTimeIso).getTime();
  if (!Number.isFinite(deadlineMs)) return false;
  return computeRemainingSecondsFromDeadline(deadlineTimeIso, nowMs) <= 0;
}

export interface PersistedPracticePagesState {
  userId?: string;
  pagesBySubject: Record<string, number>;
}

export function readPersistedPracticePage(
  subjectId: string,
  userId?: string,
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null
): number {
  if (!subjectId || !storage) return 0;
  try {
    const raw = storage.getItem(LOCAL_STORAGE_KEY_PRACTICE_PAGES);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as PersistedPracticePagesState;
    if (!parsed || typeof parsed !== 'object' || !parsed.pagesBySubject) return 0;
    if (parsed.userId && userId && parsed.userId !== userId) return 0;
    const pageVal = parsed.pagesBySubject[subjectId];
    return typeof pageVal === 'number' && Number.isFinite(pageVal) && pageVal >= 0
      ? Math.floor(pageVal)
      : 0;
  } catch {
    return 0;
  }
}

export function writePersistedPracticePage(
  subjectId: string,
  pageIndex: number,
  userId?: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null =
    typeof localStorage !== 'undefined' ? localStorage : null
): void {
  if (!subjectId || !storage) return;
  try {
    let existing: PersistedPracticePagesState = { pagesBySubject: {} };
    const raw = storage.getItem(LOCAL_STORAGE_KEY_PRACTICE_PAGES);
    if (raw) {
      const parsed = JSON.parse(raw) as PersistedPracticePagesState;
      if (parsed && typeof parsed === 'object' && parsed.pagesBySubject) {
        if (!parsed.userId || !userId || parsed.userId === userId) {
          existing = parsed;
        }
      }
    }
    const next: PersistedPracticePagesState = {
      ...(userId ? { userId } : existing.userId ? { userId: existing.userId } : {}),
      pagesBySubject: {
        ...existing.pagesBySubject,
        [subjectId]: Math.max(0, Math.floor(pageIndex))
      }
    };
    storage.setItem(LOCAL_STORAGE_KEY_PRACTICE_PAGES, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

export function clearPersistedPracticePages(
  storage: Pick<Storage, 'removeItem'> | null =
    typeof localStorage !== 'undefined' ? localStorage : null
): void {
  if (!storage) return;
  try {
    storage.removeItem(LOCAL_STORAGE_KEY_PRACTICE_PAGES);
  } catch {
    // ignore storage errors
  }
}
