/** A date-only model-test schedule opens at noon in Asia/Dhaka. */
export function isExamScheduleOpen(scheduledDate?: string | null, nowMs: number = Date.now()): boolean {
  const value = typeof scheduledDate === 'string' ? scheduledDate.trim() : '';
  if (!value) return true;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const scheduledMs = Date.parse(dateOnly ? `${value}T12:00:00+06:00` : value);
  return Number.isFinite(scheduledMs) && scheduledMs <= nowMs;
}
