export class PyqAttemptValidationError extends Error {
  readonly status = 400;
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'PyqAttemptValidationError';
    this.code = code;
  }
}

/**
 * Scans raw JSON text before/alongside JSON.parse to reject any JSON object
 * containing duplicate keys (including escaped forms like "\u00711" vs "q1"),
 * ensuring duplicate question IDs or inconsistent answer values in "answers"
 * cannot be silently overwritten by standard JSON.parse.
 */
export function assertNoDuplicateJsonKeys(rawText: string): void {
  const len = rawText.length;
  let i = 0;

  const skipWs = () => {
    while (i < len) {
      const ch = rawText.charCodeAt(i);
      if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) {
        i++;
      } else {
        break;
      }
    }
  };

  const readStringToken = (): string => {
    const start = i;
    i++; // opening '"'
    while (i < len) {
      const ch = rawText.charCodeAt(i);
      if (ch === 0x5c) {
        // backslash escape
        i += 2;
        continue;
      }
      if (ch === 0x22) {
        i++;
        return JSON.parse(rawText.slice(start, i)) as string;
      }
      i++;
    }
    throw new PyqAttemptValidationError('INVALID_JSON', 'Unterminated JSON string.');
  };

  const scanValue = (): void => {
    skipWs();
    if (i >= len) return;
    const ch = rawText.charCodeAt(i);
    if (ch === 0x7b) {
      // '{'
      i++;
      skipWs();
      const seenKeys = new Set<string>();
      if (i < len && rawText.charCodeAt(i) === 0x7d) {
        i++;
        return;
      }
      while (i < len) {
        skipWs();
        if (rawText.charCodeAt(i) !== 0x22) {
          return; // Let standard JSON.parse throw syntax error if malformed
        }
        const key = readStringToken();
        if (seenKeys.has(key)) {
          throw new PyqAttemptValidationError(
            'DUPLICATE_QUESTION_ID',
            `Duplicate JSON key "${key}" is not allowed.`
          );
        }
        seenKeys.add(key);
        skipWs();
        if (rawText.charCodeAt(i) !== 0x3a) return; // ':'
        i++;
        scanValue();
        skipWs();
        if (rawText.charCodeAt(i) === 0x2c) {
          // ','
          i++;
          continue;
        }
        if (rawText.charCodeAt(i) === 0x7d) {
          // '}'
          i++;
          return;
        }
        return;
      }
    } else if (ch === 0x5b) {
      // '['
      i++;
      skipWs();
      if (i < len && rawText.charCodeAt(i) === 0x5d) {
        i++;
        return;
      }
      while (i < len) {
        scanValue();
        skipWs();
        if (rawText.charCodeAt(i) === 0x2c) {
          i++;
          continue;
        }
        if (rawText.charCodeAt(i) === 0x5d) {
          i++;
          return;
        }
        return;
      }
    } else if (ch === 0x22) {
      readStringToken();
    } else {
      while (i < len) {
        const c = rawText.charCodeAt(i);
        if (
          c === 0x2c ||
          c === 0x7d ||
          c === 0x5d ||
          c === 0x20 ||
          c === 0x09 ||
          c === 0x0a ||
          c === 0x0d
        ) {
          break;
        }
        i++;
      }
    }
  };

  scanValue();
}

export interface ValidatedPyqAttemptPayload {
  subjectId: string;
  selectedYears: number[];
  answers: Map<string, number>;
}

/**
 * Validates previous year practice attempt request payload strictly on the server.
 * Deliberately ignores any client-supplied totalQuestionsPool, score, or summary counts.
 */
export function validatePyqAttemptPayload(
  body: Record<string, unknown>,
  options: {
    canonicalSubjectIds: ReadonlySet<string>;
    minExamYear: number;
    maxExamYear: number;
  }
): ValidatedPyqAttemptPayload {
  const { canonicalSubjectIds, minExamYear, maxExamYear } = options;

  let subjectId = 'all';
  if (body.subjectId !== undefined && body.subjectId !== null) {
    if (typeof body.subjectId !== 'string') {
      throw new PyqAttemptValidationError('INVALID_SUBJECT_ID', 'Invalid subjectId.');
    }
    const trimmed = body.subjectId.trim();
    if (trimmed) {
      if (trimmed !== 'all' && !canonicalSubjectIds.has(trimmed)) {
        throw new PyqAttemptValidationError('INVALID_SUBJECT_ID', 'Invalid subjectId.');
      }
      subjectId = trimmed;
    }
  }

  let selectedYears: number[] = [];
  if (body.years !== undefined && body.years !== null) {
    if (!Array.isArray(body.years)) {
      throw new PyqAttemptValidationError(
        'INVALID_EXAM_YEAR',
        `years must be an array of integer exam years (${minExamYear}-${maxExamYear}).`
      );
    }
    const yearSet = new Set<number>();
    for (const rawYear of body.years) {
      if (
        typeof rawYear !== 'number' ||
        !Number.isInteger(rawYear) ||
        rawYear < minExamYear ||
        rawYear > maxExamYear
      ) {
        throw new PyqAttemptValidationError(
          'INVALID_EXAM_YEAR',
          `Every exam year must be an integer between ${minExamYear} and ${maxExamYear}.`
        );
      }
      yearSet.add(rawYear);
    }
    selectedYears = Array.from(yearSet).sort((a, b) => b - a);
  }

  const rawAnswers = body.answers;
  if (!rawAnswers || typeof rawAnswers !== 'object' || Array.isArray(rawAnswers)) {
    throw new PyqAttemptValidationError('INVALID_ANSWERS', 'answers object is required.');
  }

  const entries = Object.entries(rawAnswers as Record<string, unknown>);
  if (entries.length === 0 || entries.length > 200) {
    throw new PyqAttemptValidationError(
      'INVALID_ANSWERS',
      'Submit between 1 and 200 question answers.'
    );
  }

  const answers = new Map<string, number>();
  for (const [rawKey, rawOption] of entries) {
    if (
      typeof rawKey !== 'string' ||
      !rawKey ||
      rawKey !== rawKey.trim() ||
      rawKey.length > 128
    ) {
      throw new PyqAttemptValidationError(
        'INVALID_ANSWERS',
        'Question IDs must be non-empty trimmed strings.'
      );
    }
    if (answers.has(rawKey)) {
      throw new PyqAttemptValidationError(
        'DUPLICATE_QUESTION_ID',
        `Duplicate question ID "${rawKey}".`
      );
    }
    if (
      typeof rawOption !== 'number' ||
      !Number.isInteger(rawOption) ||
      rawOption < 0 ||
      rawOption > 3
    ) {
      throw new PyqAttemptValidationError(
        'INVALID_ANSWERS',
        `Answer option for "${rawKey}" must be an integer between 0 and 3.`
      );
    }
    answers.set(rawKey, rawOption);
  }

  return {
    subjectId,
    selectedYears,
    answers
  };
}
