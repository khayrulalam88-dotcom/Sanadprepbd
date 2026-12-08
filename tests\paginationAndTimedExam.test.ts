import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  QUESTIONS_PER_PAGE,
  clampPageIndex,
  computeRemainingSecondsFromDeadline,
  getPageIndexForQuestionIndex,
  getTotalPages,
  paginateQuestions,
  readPersistedPracticePage,
  shouldAutoSubmitExam,
  writePersistedPracticePage,
  clearPersistedPracticePages
} from '../src/lib/questionPagination.ts';
import { resolvePracticeQuestionState } from '../src/lib/practiceQuestionHelpers.ts';
import type { AnsweredQuestionRecord, Question } from '../src/types/index.ts';

function makeMockQuestions(count: number, subjectId = 'sub_cpc'): Question[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `q_test_${idx + 1}`,
    subjectId,
    questionBn: `প্রশ্ন ${idx + 1}`,
    questionEn: `Question ${idx + 1}`,
    optionsBn: ['ক', 'খ', 'গ', 'ঘ'],
    optionsEn: ['A', 'B', 'C', 'D'],
    difficulty: 'medium',
    status: 'published',
    isDemoSample: idx === 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }));
}

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string) {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string) {
    this.map.set(key, value);
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
}

describe('Practice & Timed Exam 25-Per-Page Pagination Regression Tests', () => {
  test('1. Paginates exactly 25 questions per page and shows remaining questions on the last page', () => {
    assert.equal(QUESTIONS_PER_PAGE, 25);

    const sixty = makeMockQuestions(60);
    assert.equal(getTotalPages(sixty.length), 3);

    const p1 = paginateQuestions(sixty, 0);
    assert.equal(p1.items.length, 25);
    assert.equal(p1.pageIndex, 0);
    assert.equal(p1.pageNumber, 1);
    assert.equal(p1.startNumber, 1);
    assert.equal(p1.endNumber, 25);
    assert.equal(p1.hasPrevPage, false);
    assert.equal(p1.hasNextPage, true);
    assert.equal(p1.items[0].id, 'q_test_1');
    assert.equal(p1.items[24].id, 'q_test_25');

    const p2 = paginateQuestions(sixty, 1);
    assert.equal(p2.items.length, 25);
    assert.equal(p2.startNumber, 26);
    assert.equal(p2.endNumber, 50);
    assert.equal(p2.hasPrevPage, true);
    assert.equal(p2.hasNextPage, true);
    assert.equal(p2.items[0].id, 'q_test_26');
    assert.equal(p2.items[24].id, 'q_test_50');

    // Last page receives only the remaining 10 items
    const p3 = paginateQuestions(sixty, 2);
    assert.equal(p3.items.length, 10);
    assert.equal(p3.startNumber, 51);
    assert.equal(p3.endNumber, 60);
    assert.equal(p3.hasPrevPage, true);
    assert.equal(p3.hasNextPage, false);
    assert.equal(p3.items[0].id, 'q_test_51');
    assert.equal(p3.items[9].id, 'q_test_60');

    // Exact 100-question full mock test yields 4 pages of 25
    const hundred = makeMockQuestions(100);
    assert.equal(getTotalPages(hundred.length), 4);
    assert.equal(paginateQuestions(hundred, 3).items.length, 25);
    assert.equal(paginateQuestions(hundred, 3).startNumber, 76);
    assert.equal(paginateQuestions(hundred, 3).endNumber, 100);

    // Clamping out-of-range page requests safely
    assert.equal(clampPageIndex(-5, sixty.length), 0);
    assert.equal(clampPageIndex(99, sixty.length), 2);
    assert.equal(paginateQuestions([], 0).totalPages, 0);
    assert.equal(paginateQuestions([], 0).items.length, 0);
  });

  test('2. Direct jump to any question number maps accurately to target 25-item page', () => {
    assert.equal(getPageIndexForQuestionIndex(0), 0); // Q#1 -> Page 1 (index 0)
    assert.equal(getPageIndexForQuestionIndex(24), 0); // Q#25 -> Page 1 (index 0)
    assert.equal(getPageIndexForQuestionIndex(25), 1); // Q#26 -> Page 2 (index 1)
    assert.equal(getPageIndexForQuestionIndex(49), 1); // Q#50 -> Page 2 (index 1)
    assert.equal(getPageIndexForQuestionIndex(50), 2); // Q#51 -> Page 3 (index 2)
    assert.equal(getPageIndexForQuestionIndex(99), 3); // Q#100 -> Page 4 (index 3)
  });

  test('3. Practice pagination preserves page index & question progress across page switches and reload (user-scoped)', () => {
    const storage = new MemoryStorage();
    const qs = makeMockQuestions(60, 'sub_cpc');

    // User saves page 1 (Q#26-50) for sub_cpc and page 2 for sub_crpc
    writePersistedPracticePage('sub_cpc', 1, 'student_a', storage);
    writePersistedPracticePage('sub_crpc', 2, 'student_a', storage);

    assert.equal(readPersistedPracticePage('sub_cpc', 'student_a', storage), 1);
    assert.equal(readPersistedPracticePage('sub_crpc', 'student_a', storage), 2);

    // Isolated by user ID
    assert.equal(readPersistedPracticePage('sub_cpc', 'student_b', storage), 0);

    // Clear removes persisted pages cleanly on signout
    clearPersistedPracticePages(storage);
    assert.equal(readPersistedPracticePage('sub_cpc', 'student_a', storage), 0);

    // Answers across Page 1 (Q#2) and Page 2 (Q#27) remain intact when switching pages or reloading
    const persistedAnswers: Record<string, AnsweredQuestionRecord> = {
      q_test_2: {
        questionId: 'q_test_2',
        subjectId: 'sub_cpc',
        selectedOption: 1,
        isCorrect: true,
        correctOptionIndex: 1,
        explanationBn: 'ব্যাখ্যা ২',
        explanationEn: 'Explanation 2',
        legalReference: 'Sec 10',
        userId: 'student_a',
        timestamp: '2026-12-01T00:00:00.000Z'
      },
      q_test_27: {
        questionId: 'q_test_27',
        subjectId: 'sub_cpc',
        selectedOption: 0,
        isCorrect: false,
        correctOptionIndex: 3,
        explanationBn: 'ব্যাখ্যা ২৭',
        explanationEn: 'Explanation 27',
        legalReference: 'Sec 27',
        userId: 'student_a',
        timestamp: '2026-12-01T00:05:00.000Z'
      }
    };

    const page1 = paginateQuestions(qs, 0);
    const page2 = paginateQuestions(qs, 1);

    const q2State = resolvePracticeQuestionState({
      question: page1.items[1], // Q#2 on Page 1
      answeredQuestions: persistedAnswers,
      currentUserId: 'student_a'
    });
    const q27State = resolvePracticeQuestionState({
      question: page2.items[1], // Q#27 on Page 2
      answeredQuestions: persistedAnswers,
      currentUserId: 'student_a'
    });
    const q3State = resolvePracticeQuestionState({
      question: page1.items[2], // Unanswered Q#3 on Page 1
      answeredQuestions: persistedAnswers,
      currentUserId: 'student_a'
    });

    assert.equal(q2State.isAnswered, true);
    assert.equal(q2State.isCorrect, true);
    assert.equal(q2State.explanationBn, 'ব্যাখ্যা ২');

    assert.equal(q27State.isAnswered, true);
    assert.equal(q27State.isCorrect, false);
    assert.equal(q27State.correctOptionIndex, 3);
    assert.equal(q27State.explanationBn, 'ব্যাখ্যা ২৭');

    assert.equal(q3State.isAnswered, false);
    assert.equal(q3State.correctOptionIndex, undefined);
  });

  test('4. Timed Exam countdown timer continues monotonically from server deadline without resetting on page change, and auto-submits on expiry', () => {
    const startMs = Date.UTC(2026, 11, 2, 12, 0, 0);
    const deadlineIso = new Date(startMs + 3600 * 1000).toISOString();

    // At start: 3600s
    assert.equal(computeRemainingSecondsFromDeadline(deadlineIso, startMs), 3600);
    assert.equal(shouldAutoSubmitExam(deadlineIso, 'in_progress', startMs), false);

    // 15 minutes elapsed across multiple page hops: continues smoothly at 2700s
    const after15m = startMs + 15 * 60 * 1000;
    assert.equal(computeRemainingSecondsFromDeadline(deadlineIso, after15m), 2700);
    assert.equal(shouldAutoSubmitExam(deadlineIso, 'in_progress', after15m), false);

    // At exact expiry & past expiry: triggers auto-submit only if status === 'in_progress'
    const atExpiry = startMs + 3600 * 1000;
    assert.equal(computeRemainingSecondsFromDeadline(deadlineIso, atExpiry), 0);
    assert.equal(shouldAutoSubmitExam(deadlineIso, 'in_progress', atExpiry), true);
    assert.equal(shouldAutoSubmitExam(deadlineIso, 'submitted', atExpiry), false);
    assert.equal(shouldAutoSubmitExam(deadlineIso, 'in_progress', atExpiry + 5000), true);
  });

  test('5. PracticeScreen.tsx and ExamScreen.tsx implement 25-per-page pagination, non-resetting timer, and never leak exam answer keys', () => {
    const practiceSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/PracticeScreen.tsx'),
      'utf-8'
    );
    const examSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ExamScreen.tsx'),
      'utf-8'
    );

    // PracticeScreen uses QUESTIONS_PER_PAGE & paginateQuestions & persists page
    assert.ok(practiceSrc.includes('QUESTIONS_PER_PAGE'));
    assert.ok(practiceSrc.includes('paginateQuestions'));
    assert.ok(practiceSrc.includes('readPersistedPracticePage'));
    assert.ok(practiceSrc.includes('writePersistedPracticePage'));

    // ExamScreen uses QUESTIONS_PER_PAGE & paginateQuestions & deadline-keyed timer
    assert.ok(examSrc.includes('QUESTIONS_PER_PAGE'));
    assert.ok(examSrc.includes('paginateQuestions'));
    assert.ok(examSrc.includes('activeAttemptDeadline'));
    assert.ok(examSrc.includes('shouldAutoSubmitExam'));
    assert.ok(examSrc.includes('submitExamAttempt(true)'));

    // Security guarantee: ExamScreen must NEVER expose correct answers or explanations
    assert.equal(examSrc.includes('answeredQuestions'), false);
    assert.equal(examSrc.includes('correctOptionIndex'), false);
    assert.equal(examSrc.includes('explanationBn'), false);
    assert.equal(examSrc.includes('explanationEn'), false);
  });
});
