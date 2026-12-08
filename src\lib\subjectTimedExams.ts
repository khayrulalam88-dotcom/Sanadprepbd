import type { Exam } from '../types/index.ts';

/**
 * Resolves the active, published Timed Exam (`subject_test`) for a given statutory subject.
 */
export function findSubjectTimedExam(exams: Exam[], subjectId: string): Exam | undefined {
  const activePublished = exams.filter(
    e =>
      e.type === 'subject_test' &&
      e.subjectId === subjectId &&
      e.isActive !== false &&
      e.published !== false
  );
  if (activePublished.length > 0) {
    return activePublished[0];
  }
  return (
    exams.find(e => e.type === 'subject_test' && e.subjectId === subjectId) ||
    exams.find(e => e.subjectId === subjectId)
  );
}

/**
 * Ensures every statutory subject has its canonical default Timed Exam (`subject_test`)
 * when missing from persisted/cached exam catalogs, without overriding customized DB exams.
 */
export function mergeDefaultSubjectTimedExams(
  exams: Exam[],
  defaultSubjectTests: Exam[]
): Exam[] {
  const result = [...exams];
  const existingIds = new Set(result.map(e => e.id));
  const coveredSubjectIds = new Set(
    result
      .filter(
        e =>
          e.type === 'subject_test' &&
          typeof e.subjectId === 'string' &&
          e.subjectId.length > 0
      )
      .map(e => e.subjectId as string)
  );

  for (const def of defaultSubjectTests) {
    if (def.type !== 'subject_test' || !def.subjectId) continue;
    if (!existingIds.has(def.id) && !coveredSubjectIds.has(def.subjectId)) {
      result.push(def);
      existingIds.add(def.id);
      coveredSubjectIds.add(def.subjectId);
    }
  }

  return result;
}
