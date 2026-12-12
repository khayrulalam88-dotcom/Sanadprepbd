import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateStudyStreak,
  computeExamStats,
  computePracticeStats,
  shiftDhakaDateKey,
  toDhakaDateKey
} from '../src/utils/studyAnalytics.ts';
import type {
  AnsweredQuestionRecord,
  ExamResult,
  PreviousYearPracticeAttempt
} from '../src/types/index.ts';

function makeExamResult(overrides: Partial<ExamResult>): ExamResult {
  return {
    id: 'er1',
    attemptId: 'att1',
    examId: 'ex1',
    examTitleBn: 'মক ১',
    examTitleEn: 'Mock 1',
    examType: 'full_mock',
    userId: 'u1',
    studentName: 'Student',
    submittedAt: '2026-12-10T10:00:00.000Z',
    timeSpentSeconds: 2400,
    totalQuestions: 100,
    correctAnswersCount: 60,
    incorrectAnswersCount: 20,
    unansweredCount: 20,
    positiveMarks: 60,
    negativeMarks: 5,
    finalScore: 55,
    percentage: 55,
    passed: true,
    subjectWiseScores: {},
    answers: {},
    questions: [],
    ...overrides
  };
}

describe('Sanad Prep BD — Real Study Streak (Asia/Dhaka) & Separated Exam vs Practice Analytics', () => {
  test('1. Converts timestamps accurately to Asia/Dhaka (UTC+6) calendar dates', () => {
    // 2026-12-10 17:59:59 UTC = 2026-12-10 23:59:59 Dhaka
    assert.equal(toDhakaDateKey('2026-12-10T17:59:59.000Z'), '2026-12-10');
    // 2026-12-10 18:00:00 UTC = 2026-12-11 00:00:00 Dhaka
    assert.equal(toDhakaDateKey('2026-12-10T18:00:00.000Z'), '2026-12-11');
    assert.equal(shiftDhakaDateKey('2026-12-01', -1), '2026-11-30');
    assert.equal(toDhakaDateKey(''), null);
  });

  test('2. Computes real consecutive Study Streak across exams, practice, and PYQ attempts', () => {
    // Today in Dhaka = 2026-12-11 (2026-12-11T06:00:00Z = 12:00 PM Dhaka)
    const nowMs = Date.parse('2026-12-11T06:00:00.000Z');

    const exams: ExamResult[] = [
      makeExamResult({
        id: 'er1',
        submittedAt: '2026-12-10T19:00:00.000Z' // 2026-12-11 01:00 Dhaka (Today!)
      }),
      makeExamResult({
        id: 'er_old1',
        examTitleBn: 'মক ২',
        examTitleEn: 'Mock 2',
        finalScore: 32.5,
        percentage: 32.5,
        passed: false,
        submittedAt: '2026-11-01T08:00:00.000Z'
      })
    ];

    const answeredQuestions: Record<string, AnsweredQuestionRecord> = {
      q1: {
        questionId: 'q1',
        subjectId: 'sub_cpc',
        selectedOption: 0,
        isCorrect: true,
        timestamp: '2026-12-10T10:00:00.000Z' // 2026-12-10 Dhaka
      },
      q2: {
        questionId: 'q2',
        subjectId: 'sub_sra',
        selectedOption: 1,
        isCorrect: false,
        timestamp: '2026-11-02T10:00:00.000Z' // 2026-11-02 Dhaka
      }
    };

    const pyqAttempts: PreviousYearPracticeAttempt[] = [
      {
        id: 'pyq1',
        userId: 'u1',
        subjectId: 'sub_cpc',
        years: [2023],
        totalQuestions: 10,
        correctCount: 8,
        incorrectCount: 2,
        unansweredCount: 0,
        netScore: 7.5,
        accuracyPercentage: 80,
        startedAt: '2026-12-09T09:00:00.000Z',
        submittedAt: '2026-12-09T09:10:00.000Z', // 2026-12-09 Dhaka
        status: 'completed'
      }
    ];

    const streak = calculateStudyStreak({
      examResults: exams,
      answeredQuestions,
      pyqAttempts,
      nowMs
    });

    assert.equal(streak.activeToday, true);
    assert.equal(streak.currentStreakDays, 3); // Dec 11, Dec 10, Dec 9
    assert.equal(streak.longestStreakDays, 3);
    assert.equal(streak.totalActiveDays, 5);
    assert.equal(streak.last7Days.length, 7);
    assert.equal(streak.last7Days[6].dateKey, '2026-12-11');
    assert.equal(streak.last7Days[6].active, true);
    assert.equal(streak.last7Days[5].active, true);
    assert.equal(streak.last7Days[4].active, true);
    assert.equal(streak.last7Days[3].active, false);

    // If 2 full days pass with no activity -> streak resets to 0, longest remains 3
    const twoDaysLater = calculateStudyStreak({
      examResults: exams,
      answeredQuestions,
      pyqAttempts,
      nowMs: Date.parse('2026-12-13T06:00:00.000Z')
    });
    assert.equal(twoDaysLater.activeToday, false);
    assert.equal(twoDaysLater.currentStreakDays, 0);
    assert.equal(twoDaysLater.longestStreakDays, 3);
  });

  test('3. Keeps Exam statistics strictly separated from Practice & PYQ statistics', () => {
    const exams: ExamResult[] = [
      makeExamResult({
        totalQuestions: 100,
        correctAnswersCount: 72,
        incorrectAnswersCount: 18,
        unansweredCount: 10,
        positiveMarks: 72,
        negativeMarks: 4.5,
        finalScore: 67.5,
        percentage: 67.5,
        passed: true,
        timeSpentSeconds: 3000
      })
    ];

    const examStats = computeExamStats(exams);
    assert.equal(examStats.totalExams, 1);
    assert.equal(examStats.passedExams, 1);
    assert.equal(examStats.passRatePercent, 100);
    assert.equal(examStats.avgScoreMarks, 67.5);
    assert.equal(examStats.mcqAccuracyPercent, 80);

    const practiceStats = computePracticeStats({
      answeredQuestions: {
        a1: { questionId: 'a1', subjectId: 'sub_cpc', selectedOption: 0, isCorrect: true, timestamp: '2026-12-10T11:00:00.000Z' },
        a2: { questionId: 'a2', subjectId: 'sub_cpc', selectedOption: 1, isCorrect: false, timestamp: '2026-12-10T11:01:00.000Z' }
      },
      overallPracticeProgress: {
        totalPublished: 200,
        uniqueAnswered: 50,
        percentage: 25
      },
      pyqAttempts: [
        {
          id: 'pyq1',
          userId: 'u1',
          subjectId: 'sub_sra',
          years: [2024],
          totalQuestions: 10,
          correctCount: 9,
          incorrectCount: 1,
          unansweredCount: 0,
          netScore: 8.75,
          accuracyPercentage: 90,
          startedAt: '2026-12-10T12:00:00.000Z',
          submittedAt: '2026-12-10T12:05:00.000Z',
          status: 'completed'
        }
      ],
      favouritesCount: 4
    });

    assert.equal(practiceStats.uniqueQuestionsPracticed, 50);
    assert.equal(practiceStats.totalPublishedPool, 200);
    assert.equal(practiceStats.coveragePercent, 25);
    assert.equal(practiceStats.practiceAccuracyPercent, 50);
    assert.equal(practiceStats.pyqAttemptsCount, 1);
    assert.equal(practiceStats.pyqAccuracyPercent, 90);
    assert.equal(practiceStats.favouritesCount, 4);
  });
});
