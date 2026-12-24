// @ts-ignore - provided by Bun test runtime
import { describe, expect, test } from 'bun:test';
// @ts-ignore - provided by Bun SQLite runtime
import { Database } from 'bun:sqlite';
import {
  identifyPyqExamSource, matchesPyqExamSource, parsePyqExamSource,
  pyqExamSourceLabel, pyqExamSourceSql
} from '../src/utils/pyqExamSource.ts';

const samples = [
  { id: 1, source: '17th BJS Preliminary Exam 2024', year: 2024, difficulty: 'easy' },
  { id: 2, source: 'Bar Council Exam 2024', year: 2024, difficulty: 'easy' },
  { id: 3, source: '3rd BJS Preliminary Exam 2007', year: 2007, difficulty: 'medium' },
  { id: 4, source: 'ধারা ৪২', year: 2024, difficulty: 'easy' },
  { id: 5, source: 'বিজেএস', year: 2024, difficulty: 'medium' },
  { id: 6, source: 'বার কাউন্সিল পরীক্ষা', year: 2024, difficulty: 'medium' },
  { id: 7, source: 'BJS / Bar Council', year: 2024, difficulty: 'easy' },
  { id: 8, source: null, year: 2024, difficulty: 'easy' }
] as const;

describe('PYQ exam source isolation', () => {
  test('classifies explicit exam sources without mislabeling unknown or ambiguous sources', () => {
    expect(samples.map(row => identifyPyqExamSource(row.source))).toEqual([
      'bjs', 'bar_council', 'bjs', 'unknown', 'bjs', 'bar_council', 'unknown', 'unknown'
    ]);
    expect(pyqExamSourceLabel(samples[0].source, 2024)).toBe('BJS 2024');
    expect(pyqExamSourceLabel(samples[1].source, 2024)).toBe('Bar Council 2024');
  });

  test('omitted source is backwards compatible and invalid source is rejected', () => {
    expect(parsePyqExamSource(undefined)).toBe('all');
    expect(parsePyqExamSource(null)).toBe('all');
    expect(parsePyqExamSource('bjs')).toBe('bjs');
    expect(parsePyqExamSource('bar_council')).toBe('bar_council');
    expect(parsePyqExamSource('x')).toBeNull();
    expect(parsePyqExamSource(['bjs'])).toBeNull();
  });

  test('SQL counts and paginated lists use the exact same source predicate as grading', () => {
    const db = new Database(':memory:');
    try {
      db.run('CREATE TABLE questions (id INTEGER, legal_reference TEXT, exam_year INTEGER, difficulty TEXT)');
      const insert = db.query('INSERT INTO questions VALUES (?, ?, ?, ?)');
      for (const row of samples) insert.run(row.id, row.source, row.year, row.difficulty);
      for (const source of ['all', 'bjs', 'bar_council'] as const) {
        const expected = samples.filter(row => matchesPyqExamSource(row.source, source)).map(row => row.id);
        const predicate = pyqExamSourceSql(source, 'q.legal_reference');
        const ids = db.query(`SELECT id FROM questions q WHERE ${predicate} ORDER BY id`).all() as { id: number }[];
        expect(ids.map(row => row.id)).toEqual(expected);
        const count = db.query(`SELECT COUNT(*) AS count FROM questions q WHERE ${predicate}`).get() as { count: number };
        expect(count.count).toBe(expected.length);
        const page = db.query(`SELECT id FROM questions q WHERE ${predicate} ORDER BY id LIMIT 1 OFFSET 1`).all() as { id: number }[];
        expect(page.map(row => row.id)).toEqual(expected.slice(1, 2));
      }
      const selected = db.query(`SELECT id FROM questions q WHERE ${pyqExamSourceSql('bjs', 'q.legal_reference')} AND exam_year = ? AND difficulty = ? ORDER BY id`).all(2024, 'easy') as { id: number }[];
      expect(selected.map(row => row.id)).toEqual([1]);
      expect(matchesPyqExamSource(samples[1].source, 'bjs')).toBe(false);
      expect(matchesPyqExamSource(samples[2].source, 'bjs')).toBe(true);
    } finally {
      db.close();
    }
  });
});
