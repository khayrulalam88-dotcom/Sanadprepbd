// Keep the source classification identical in UI, Express and D1.
export type PyqExamSource = 'all' | 'bar_council' | 'bjs';
export type KnownPyqExamSource = Exclude<PyqExamSource, 'all'>;

const BJS_MARKERS = ['bjs', 'বিজেএস', 'জুডিশিয়াল সার্ভিস', 'জুডিশিয়াল সার্ভিস'];
const BAR_MARKERS = ['bar council', 'barcouncil', 'বার কাউন্সিল'];

export function parsePyqExamSource(raw: unknown): PyqExamSource | null {
  if (raw === undefined || raw === null || raw === '') return 'all';
  return raw === 'all' || raw === 'bar_council' || raw === 'bjs' ? raw : null;
}

export function identifyPyqExamSource(reference: unknown): KnownPyqExamSource | 'unknown' {
  const value = String(reference ?? '').toLowerCase();
  const bjs = BJS_MARKERS.some(marker => value.includes(marker));
  const bar = BAR_MARKERS.some(marker => value.includes(marker));
  return bjs === bar ? 'unknown' : bjs ? 'bjs' : 'bar_council';
}

export function matchesPyqExamSource(reference: unknown, source: PyqExamSource): boolean {
  return source === 'all' || identifyPyqExamSource(reference) === source;
}

// Column expressions are fixed internal identifiers, never request parameters.
export function pyqExamSourceSql(
  source: PyqExamSource,
  column: 'legal_reference' | 'q.legal_reference' = 'legal_reference'
): string {
  if (source === 'all') return '1 = 1';
  const contains = (markers: string[]) => '(' + markers
    .map(marker => `instr(lower(coalesce(${column}, '')), '${marker}') > 0`)
    .join(' OR ') + ')';
  const bjs = contains(BJS_MARKERS);
  const bar = contains(BAR_MARKERS);
  return source === 'bjs' ? `(${bjs} AND NOT ${bar})` : `(${bar} AND NOT ${bjs})`;
}

export function pyqExamSourceLabel(reference: unknown, year: number, fallback = 'Exam Year'): string {
  const source = identifyPyqExamSource(reference);
  return `${source === 'bjs' ? 'BJS' : source === 'bar_council' ? 'Bar Council' : fallback} ${year}`;
}
