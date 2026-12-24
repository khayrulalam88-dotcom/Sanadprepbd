/** The first valid choice saved for a question is final. Missing keys never clear it. */
export function mergeLockedExamAnswers(
  saved: unknown,
  incoming: unknown,
  validQuestionIds?: ReadonlySet<string>
): Record<string, number> {
  const merged = new Map<string, number>();
  for (const source of [saved, incoming]) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
    for (const [questionId, answer] of Object.entries(source)) {
      if (!merged.has(questionId) &&
          (!validQuestionIds || validQuestionIds.has(questionId)) &&
          typeof answer === 'number' && Number.isInteger(answer) && answer >= 0 && answer <= 3) {
        merged.set(questionId, answer);
      }
    }
  }
  return Object.fromEntries(merged);
}
