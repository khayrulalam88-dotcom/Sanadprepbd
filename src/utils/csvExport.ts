import type { ExamResult, Question } from '../types';

/**
 * RFC-4180 CSV escaping with spreadsheet formula-injection protection.
 */
export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const isFormulaTrigger =
    /^[=+\-@\t\r]/.test(raw) ||
    /^[=+\-@\t\r]/.test(normalized) ||
    /^[=+\-@]/.test(normalized.trimStart());
  const safeValue = isFormulaTrigger ? `'${normalized}` : normalized;
  return `"${safeValue.replace(/"/g, '""')}"`;
}

function csvRow(values: unknown[]): string {
  return values.map(escapeCsvCell).join(',');
}

function getExamTypeLabel(type: ExamResult['examType']): string {
  const labels: Record<ExamResult['examType'], string> = {
    full_mock: 'Full Mock',
    subject_test: 'Subject Test',
    practice_quiz: 'Practice Quiz',
    custom_test: 'Custom Test'
  };
  return labels[type] || type;
}

function getOptionText(question: Question, index: number | undefined): string {
  if (index === undefined || index === null || index < 0) return '';
  const bn = question.optionsBn?.[index] || '';
  const en = question.optionsEn?.[index] || '';
  if (bn && en) return `${bn} / ${en}`;
  return bn || en || `Option ${index + 1}`;
}

function getSubjectSummary(result: ExamResult): string {
  return Object.entries(result.subjectWiseScores || {})
    .map(([subjectId, score]) =>
      `${score.subjectNameBn || score.subjectNameEn || subjectId}: ` +
      `${score.score} marks; Correct ${score.correct}; Incorrect ${score.incorrect}; ` +
      `Unanswered ${score.unanswered}; Total ${score.total}`
    )
    .join(' | ');
}

const SUMMARY_HEADERS = [
  'Attempt ID',
  'Student ID',
  'Student Name',
  'Exam ID',
  'Exam Title (Bangla)',
  'Exam Title (English)',
  'Exam Type',
  'Submitted At',
  'Time Spent (Seconds)',
  'Time Spent (Minutes)',
  'Total Questions',
  'Correct Answers',
  'Incorrect Answers',
  'Unanswered',
  'Positive Marks',
  'Negative Marks',
  'Final Score',
  'Percentage',
  'Pass Status',
  'Pass Threshold (%)',
  'Subject-wise Results'
];

function summaryRow(r: ExamResult): unknown[] {
  return [
    r.attemptId,
    r.userId,
    r.studentName,
    r.examId,
    r.examTitleBn,
    r.examTitleEn,
    getExamTypeLabel(r.examType),
    r.submittedAt,
    r.timeSpentSeconds,
    Math.round((r.timeSpentSeconds / 60) * 100) / 100,
    r.totalQuestions,
    r.correctAnswersCount,
    r.incorrectAnswersCount,
    r.unansweredCount,
    r.positiveMarks,
    r.negativeMarks,
    r.finalScore,
    `${r.percentage}%`,
    r.passed === undefined ? 'Not configured' : r.passed ? 'PASSED' : 'FAILED',
    r.passThresholdPercentage ?? '',
    getSubjectSummary(r)
  ];
}

export function buildExamResultsCsv(results: ExamResult[]): string {
  const rows = results.map(summaryRow);
  return [
    csvRow(SUMMARY_HEADERS),
    ...rows.map(csvRow)
  ].join('\r\n');
}

/**
 * Detailed question-level report for all attempts by one student in one exam.
 * Each row represents one question in one attempt.
 */
export function buildExamStudentDetailsCsv(results: ExamResult[]): string {
  const headers = [
    ...SUMMARY_HEADERS,
    'Question ID',
    'Subject ID',
    'Question (Bangla)',
    'Question (English)',
    'Student Answer Index',
    'Student Answer',
    'Correct Answer Index',
    'Correct Answer',
    'Answer Status',
    'Explanation (Bangla)',
    'Explanation (English)'
  ];

  const rows: unknown[][] = [];

  for (const result of results) {
    const questions = result.questions || [];

    for (const question of questions) {
      const selectedIndex = result.answers?.[question.id];
      const correctIndex = question.correctOptionIndex;
      const hasAnswer = selectedIndex !== undefined && selectedIndex !== null;
      const hasCorrectAnswer = correctIndex !== undefined && correctIndex !== null;

      let answerStatus = 'Unknown';
      if (!hasAnswer) {
        answerStatus = 'Unanswered';
      } else if (hasCorrectAnswer) {
        answerStatus = selectedIndex === correctIndex ? 'Correct' : 'Incorrect';
      }

      rows.push([
        ...summaryRow(result),
        question.id,
        question.subjectId,
        question.questionBn,
        question.questionEn,
        hasAnswer ? selectedIndex + 1 : '',
        hasAnswer ? getOptionText(question, selectedIndex) : '',
        hasCorrectAnswer ? correctIndex + 1 : '',
        hasCorrectAnswer ? getOptionText(question, correctIndex) : '',
        answerStatus,
        question.explanationBn || '',
        question.explanationEn || ''
      ]);
    }
  }

  return [
    csvRow(headers),
    ...rows.map(csvRow)
  ].join('\r\n');
}
/** Written model exam: one row per student per question. */
export function buildWrittenModelExamCsv(
  exam: import('../types').WrittenModelExam,
  attempts: import('../types').WrittenModelExamAttempt[]
): string {
  const headers = [
    'Exam ID', 'Exam Title', 'Student ID', 'Student Name', 'Student Email',
    'Attempt ID', 'Status', 'Started At', 'Due At', 'Received At',
    'Graded At', 'Result Published At', 'Total Awarded', 'Total Marks',
    'Percentage', 'Overall Feedback', 'Question ID', 'Question Title',
    'Question Prompt', 'Statutory Reference', 'Awarded Marks', 'Maximum Marks',
    'Question Feedback'
  ];

  const rows: unknown[][] = [];

  for (const attempt of attempts) {
    const grades = attempt.grades || [];
    const questions = exam.questions || [];

    if (questions.length === 0) {
      rows.push([
        exam.id, exam.title, attempt.userId, attempt.studentName,
        attempt.studentEmail, attempt.id, attempt.status, attempt.startedAt,
        attempt.dueAt, attempt.receivedAt || '', attempt.gradedAt || '',
        attempt.resultPublishedAt || '', attempt.totalAwarded ?? '',
        exam.totalMarks,
        exam.totalMarks > 0
          ? `${Math.round(((attempt.totalAwarded || 0) / exam.totalMarks) * 10000) / 100}%`
          : '',
        attempt.overallFeedback || '', '', '', '', '', '', '', ''
      ]);
      continue;
    }

    for (const question of questions) {
      const grade = grades.find(item => item.questionId === question.id);
      rows.push([
        exam.id, exam.title, attempt.userId, attempt.studentName,
        attempt.studentEmail, attempt.id, attempt.status, attempt.startedAt,
        attempt.dueAt, attempt.receivedAt || '', attempt.gradedAt || '',
        attempt.resultPublishedAt || '', attempt.totalAwarded ?? '',
        exam.totalMarks,
        exam.totalMarks > 0
          ? `${Math.round(((attempt.totalAwarded || 0) / exam.totalMarks) * 10000) / 100}%`
          : '',
        attempt.overallFeedback || '', question.id, question.titleBn,
        question.promptBn, question.statutoryReference,
        grade?.awardedMarks ?? '', grade?.maxMarks ?? question.maxMarks,
        grade?.feedback || ''
      ]);
    }
  }

  return [csvRow(headers), ...rows.map(csvRow)].join('\r\n');
}

/** Written submissions: one row per submitted answer. */
export function buildWrittenSubmissionsCsv(
  submissions: import('../types').WrittenSubmission[],
  questions: import('../types').WrittenQuestion[]
): string {
  const headers = [
    'Submission ID', 'Student ID', 'Student Name', 'Student Email',
    'Written Question ID', 'Question Title', 'Question Prompt',
    'Answer', 'Word Count', 'Status', 'Awarded Marks', 'Maximum Marks',
    'Admin Feedback', 'Reviewed By', 'Reviewed At', 'Submitted At', 'Updated At'
  ];

  const rows = submissions.map(submission => {
    const question = questions.find(item => item.id === submission.writtenQuestionId);
    return [
      submission.id, submission.userId, submission.studentName,
      submission.studentEmail || '', submission.writtenQuestionId,
      question?.titleBn || '', question?.promptBn || '',
      submission.answerText, submission.wordCount, submission.status,
      submission.awardedMarks ?? '', question?.maxMarks ?? '',
      submission.adminFeedback || '', submission.reviewedBy || '',
      submission.reviewedAt || '', submission.submittedAt, submission.updatedAt
    ];
  });

  return [csvRow(headers), ...rows.map(csvRow)].join('\r\n');
}
