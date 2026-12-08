import { INITIAL_SUBJECTS } from '../data/mockData.ts';
import type { PreviousYearQuestion, QuestionDifficulty, Subject } from '../types/index.ts';
import { normalizeText, parseCorrectOption, parseCsvRows } from './csvParser.ts';

export const MIN_PREVIOUS_EXAM_YEAR = 2012;
export const MAX_PREVIOUS_EXAM_YEAR = 2100;
export const MAX_PREVIOUS_YEAR_CSV_ROWS = 5000;

export function getAvailablePreviousExamYears(
  extraYears: number[] = [],
  referenceDate: Date = new Date()
): number[] {
  const currentYear = referenceDate.getFullYear();
  const dynamicUpper = Math.max(currentYear + 4, 2028);
  const yearSet = new Set<number>();

  for (let y = MIN_PREVIOUS_EXAM_YEAR; y <= dynamicUpper; y++) {
    yearSet.add(y);
  }
  for (const extra of extraYears) {
    if (
      Number.isInteger(extra) &&
      extra >= MIN_PREVIOUS_EXAM_YEAR &&
      extra <= MAX_PREVIOUS_EXAM_YEAR
    ) {
      yearSet.add(extra);
    }
  }

  return Array.from(yearSet).sort((a, b) => a - b);
}

export function parseValidExamYear(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!trimmed || !/^\d{4}$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (
    !Number.isInteger(parsed) ||
    parsed < MIN_PREVIOUS_EXAM_YEAR ||
    parsed > MAX_PREVIOUS_EXAM_YEAR
  ) {
    return null;
  }
  return parsed;
}

export function resolveCanonicalPreviousYearSubject(
  rawSubject: string,
  subjects: Subject[] = INITIAL_SUBJECTS
): { subjectId: string; subjectCode: string; nameBn: string; nameEn: string } | null {
  const clean = String(rawSubject || '').trim().toLowerCase();
  if (!clean) return null;

  const canonicalIds = new Set(INITIAL_SUBJECTS.map(s => s.id));
  const pool = subjects.filter(s => canonicalIds.has(s.id));
  const targetList = pool.length === INITIAL_SUBJECTS.length ? pool : INITIAL_SUBJECTS;

  const byId = targetList.find(s => s.id.toLowerCase() === clean);
  if (byId) {
    return { subjectId: byId.id, subjectCode: byId.code, nameBn: byId.nameBn, nameEn: byId.nameEn };
  }

  const byCode = targetList.find(s => s.code.toLowerCase() === clean);
  if (byCode) {
    return {
      subjectId: byCode.id,
      subjectCode: byCode.code,
      nameBn: byCode.nameBn,
      nameEn: byCode.nameEn
    };
  }

  const byName = targetList.find(
    s => s.nameEn.toLowerCase() === clean || s.nameBn.toLowerCase() === clean
  );
  if (byName) {
    return {
      subjectId: byName.id,
      subjectCode: byName.code,
      nameBn: byName.nameBn,
      nameEn: byName.nameEn
    };
  }

  const pick = (id: string) => {
    const found = targetList.find(s => s.id === id) || INITIAL_SUBJECTS.find(s => s.id === id)!;
    return {
      subjectId: found.id,
      subjectCode: found.code,
      nameBn: found.nameBn,
      nameEn: found.nameEn
    };
  };

  // Match CrPC before CPC since 'crpc' contains 'cpc' characters only partially, still check exact ordering
  if (
    clean.includes('crpc') ||
    clean.includes('criminal procedure') ||
    clean.includes('ফৌজদারী') ||
    clean.includes('ফৌজদারি')
  ) {
    return pick('sub_crpc');
  }
  if (
    clean.includes('cpc') ||
    clean.includes('civil procedure') ||
    clean.includes('দেওয়ানী') ||
    clean.includes('দেওয়ানী') ||
    clean.includes('দেওয়ানি')
  ) {
    return pick('sub_cpc');
  }
  if (
    clean.includes('specific relief') ||
    clean.includes('sr act') ||
    clean === 'sra' ||
    clean.includes('সুনির্দিষ্ট প্রতিকার')
  ) {
    return pick('sub_sra');
  }
  if (
    clean.includes('penal') ||
    clean.includes('dandabidhi') ||
    clean.includes('দণ্ডবিধি') ||
    clean.includes('দন্ডবিধি')
  ) {
    return pick('sub_penal');
  }
  if (clean.includes('evidence') || clean.includes('sakkho') || clean.includes('সাক্ষ্য')) {
    return pick('sub_evidence');
  }
  if (clean.includes('limitation') || clean.includes('tamadi') || clean.includes('তামাদি')) {
    return pick('sub_limitation');
  }
  if (
    clean.includes('ethics') ||
    clean.includes('bar council') ||
    clean.includes('legal practitioners') ||
    clean === 'bco' ||
    clean.includes('বার কাউন্সিল') ||
    clean.includes('পেশাগত') ||
    clean.includes('শিষ্টাচার') ||
    clean.includes('নৈতিকতা')
  ) {
    return pick('sub_bar_ethics');
  }

  return null;
}

export function normalizeDifficulty(raw: unknown): QuestionDifficulty {
  const clean = String(raw ?? '').trim().toLowerCase();
  if (clean === 'easy' || clean === 'সহজ') return 'easy';
  if (clean === 'hard' || clean === 'কঠিন') return 'hard';
  return 'medium';
}

export interface ParsedPreviousYearCsvQuestion {
  rowNumber: number;
  examYear: number | null;
  subjectCode: string;
  subjectId: string;
  topic?: string;
  question: string;
  questionEn?: string;
  options: [string, string, string, string];
  correctAnswer: 'A' | 'B' | 'C' | 'D' | '?';
  correctOptionIndex: number;
  explanation: string;
  legalReference: string;
  difficulty: QuestionDifficulty;
  isValid: boolean;
  isDuplicate: boolean;
  errors: string[];
  warnings: string[];
}

export interface PreviousYearCsvValidationResult {
  totalRows: number;
  validCount: number;
  invalidCount: number;
  duplicateCount: number;
  exceedsRowLimit: boolean;
  subjectBreakdown: Record<string, number>;
  yearBreakdown: Record<string, number>;
  parsedQuestions: ParsedPreviousYearCsvQuestion[];
}

export function validatePreviousYearCsv(
  csvText: string,
  existingQuestions: Pick<PreviousYearQuestion, 'questionBn'>[],
  subjects: Subject[] = INITIAL_SUBJECTS
): PreviousYearCsvValidationResult {
  const rawRows = parseCsvRows(csvText);

  const emptySubjectBreakdown: Record<string, number> = {};
  for (const s of INITIAL_SUBJECTS) {
    emptySubjectBreakdown[s.id] = 0;
  }

  if (rawRows.length <= 1) {
    return {
      totalRows: 0,
      validCount: 0,
      invalidCount: 0,
      duplicateCount: 0,
      exceedsRowLimit: false,
      subjectBreakdown: emptySubjectBreakdown,
      yearBreakdown: {},
      parsedQuestions: []
    };
  }

  const header = rawRows[0].map(h => h.toLowerCase().replace(/[^a-z0-9\u0980-\u09ff]/g, ''));

  const yearIdx = header.findIndex(
    h => h === 'year' || h === 'examyear' || h.includes('year') || h === 'সন' || h === 'সাল' || h === 'বছর'
  );
  const subjectIdx = header.findIndex(
    h => h === 'subject' || h === 'subjectid' || h === 'sub' || h.includes('subject') || h === 'আইন' || h === 'বিষয়'
  );
  const topicIdx = header.findIndex(
    h => h.includes('topic') || h.includes('chapter') || h.includes('অধ্যায়') || h.includes('টপিক')
  );
  const questionBnIdx = header.findIndex(
    h =>
      h === 'question' ||
      h === 'questionbn' ||
      h === 'q' ||
      (h.includes('question') && !h.includes('en')) ||
      h.includes('প্রশ্ন')
  );
  const questionEnIdx = header.findIndex(h => h === 'questionen' || h.includes('questionen'));
  const optAIdx = header.findIndex(h => h === 'optiona' || h === 'opta' || h === 'a' || h === 'option1');
  const optBIdx = header.findIndex(h => h === 'optionb' || h === 'optb' || h === 'b' || h === 'option2');
  const optCIdx = header.findIndex(h => h === 'optionc' || h === 'optc' || h === 'c' || h === 'option3');
  const optDIdx = header.findIndex(h => h === 'optiond' || h === 'optd' || h === 'd' || h === 'option4');
  const correctIdx = header.findIndex(
    h => h.includes('correct') || h.includes('answer') || h === 'ans' || h === 'উত্তর'
  );
  const explanationIdx = header.findIndex(h => h.includes('explanation') || h.includes('ব্যাখ্যা'));
  const sourceIdx = header.findIndex(
    h => h.includes('source') || h.includes('legalreference') || h.includes('reference') || h === 'ref' || h === 'সূত্র'
  );
  const difficultyIdx = header.findIndex(h => h.includes('difficulty') || h === 'level');

  const existingNormalizedSet = new Set(
    existingQuestions.map(q => normalizeText(q.questionBn || '')).filter(Boolean)
  );
  const currentBatchNormalizedSet = new Set<string>();

  const dataRows = rawRows.slice(1).filter(row => row.some(cell => cell.trim().length > 0));
  const exceedsRowLimit = dataRows.length > MAX_PREVIOUS_YEAR_CSV_ROWS;
  const boundedRows = dataRows.slice(0, MAX_PREVIOUS_YEAR_CSV_ROWS);

  const parsedQuestions: ParsedPreviousYearCsvQuestion[] = [];
  const yearBreakdown: Record<string, number> = {};
  let validCount = 0;
  let invalidCount = 0;
  let duplicateCount = 0;

  for (let i = 0; i < boundedRows.length; i++) {
    const row = boundedRows[i];
    const rowNumber = i + 2;

    const rawYear = yearIdx >= 0 ? row[yearIdx] || '' : '';
    const rawSubject = subjectIdx >= 0 ? row[subjectIdx] || '' : '';
    const rawTopic = topicIdx >= 0 ? row[topicIdx] || '' : '';
    const rawQuestion = questionBnIdx >= 0 ? row[questionBnIdx] || '' : '';
    const rawQuestionEn = questionEnIdx >= 0 ? row[questionEnIdx] || '' : '';
    const rawOptA = optAIdx >= 0 ? row[optAIdx] || '' : '';
    const rawOptB = optBIdx >= 0 ? row[optBIdx] || '' : '';
    const rawOptC = optCIdx >= 0 ? row[optCIdx] || '' : '';
    const rawOptD = optDIdx >= 0 ? row[optDIdx] || '' : '';
    const rawCorrect = correctIdx >= 0 ? row[correctIdx] || '' : '';
    const rawExplanation = explanationIdx >= 0 ? row[explanationIdx] || '' : '';
    const rawSource = sourceIdx >= 0 ? row[sourceIdx] || '' : '';
    const rawDifficulty = difficultyIdx >= 0 ? row[difficultyIdx] || '' : '';

    const errors: string[] = [];
    const warnings: string[] = [];

    const parsedYear = parseValidExamYear(rawYear);
    if (parsedYear === null) {
      errors.push(
        rawYear.trim()
          ? `অবৈধ পরীক্ষার বছর "${rawYear.trim()}"। ২০১২ বা তার পরবর্তী চার অঙ্কের বছর দিন (Year must be >= 2012).`
          : 'পরীক্ষার বছর (year) অনুপস্থিত। ২০১২ বা পরবর্তী বছর উল্লেখ করুন (Exam year is required).'
      );
    }

    const resolvedSubject = resolveCanonicalPreviousYearSubject(rawSubject, subjects);
    if (!resolvedSubject) {
      errors.push(
        rawSubject.trim()
          ? `অবৈধ বিষয় "${rawSubject.trim()}"। কেবল অনুমোদিত ৭টি বিষয়ের (CPC, SRA, CrPC, PC, EA, LA, BCO) একটি দিন।`
          : 'বিষয় (subject) অনুপস্থিত। অনুমোদিত ৭টি বিষয়ের একটি উল্লেখ করুন।'
      );
    }

    const cleanQuestion = rawQuestion.trim();
    if (!cleanQuestion || cleanQuestion.length < 5) {
      errors.push('প্রশ্নের বিবরণ অনুপস্থিত বা অত্যন্ত সংক্ষিপ্ত (Question text required).');
    } else if (cleanQuestion.length > 1000) {
      errors.push('প্রশ্নের বিবরণ সর্বোচ্চ ১০০০ অক্ষরের মধ্যে হতে হবে (Question exceeds 1000 chars).');
    }

    const options: [string, string, string, string] = [
      rawOptA.trim(),
      rawOptB.trim(),
      rawOptC.trim(),
      rawOptD.trim()
    ];
    if (!options[0]) errors.push('অপশন ক/A খালি রাখা যাবে না (Option A missing).');
    if (!options[1]) errors.push('অপশন খ/B খালি রাখা যাবে না (Option B missing).');
    if (!options[2]) errors.push('অপশন গ/C খালি রাখা যাবে না (Option C missing).');
    if (!options[3]) errors.push('অপশন ঘ/D খালি রাখা যাবে না (Option D missing).');

    const resolvedCorrect = parseCorrectOption(rawCorrect, options);
    if (!resolvedCorrect) {
      errors.push(
        `সঠিক উত্তর "${rawCorrect.trim()}" গ্রহণযোগ্য নয়। A/B/C/D, 1/2/3/4 অথবা ক/খ/গ/ঘ উল্লেখ করুন।`
      );
    }

    const norm = normalizeText(cleanQuestion);
    let isDuplicate = false;
    if (norm.length >= 5) {
      if (existingNormalizedSet.has(norm)) {
        isDuplicate = true;
        warnings.push(
          'ডুপ্লিকেট প্রশ্ন: এটি ইতিপূর্বে বিগত বছরের প্রশ্ন সম্ভারে সংরক্ষিত রয়েছে (Already in Previous Year Bank).'
        );
      } else if (currentBatchNormalizedSet.has(norm)) {
        isDuplicate = true;
        warnings.push(
          'ডুপ্লিকেট প্রশ্ন: একই CSV ফাইলে এই প্রশ্নটি একাধিকবার রয়েছে (Duplicate inside CSV).'
        );
      }
      currentBatchNormalizedSet.add(norm);
    }

    const isValid = errors.length === 0;
    if (isValid) {
      validCount++;
      if (!isDuplicate && resolvedSubject && parsedYear !== null) {
        emptySubjectBreakdown[resolvedSubject.subjectId] =
          (emptySubjectBreakdown[resolvedSubject.subjectId] || 0) + 1;
        yearBreakdown[String(parsedYear)] = (yearBreakdown[String(parsedYear)] || 0) + 1;
      }
    } else {
      invalidCount++;
    }
    if (isDuplicate) {
      duplicateCount++;
    }

    parsedQuestions.push({
      rowNumber,
      examYear: parsedYear,
      subjectCode: resolvedSubject ? resolvedSubject.subjectCode : rawSubject.trim() || 'INVALID',
      subjectId: resolvedSubject ? resolvedSubject.subjectId : '',
      topic: rawTopic.trim() || undefined,
      question: cleanQuestion,
      questionEn: rawQuestionEn.trim() || cleanQuestion,
      options,
      correctAnswer: resolvedCorrect ? resolvedCorrect.letter : '?',
      correctOptionIndex: resolvedCorrect ? resolvedCorrect.index : -1,
      explanation: rawExplanation.trim(),
      legalReference: rawSource.trim(),
      difficulty: normalizeDifficulty(rawDifficulty),
      isValid,
      isDuplicate,
      errors,
      warnings
    });
  }

  return {
    totalRows: parsedQuestions.length,
    validCount,
    invalidCount,
    duplicateCount,
    exceedsRowLimit,
    subjectBreakdown: emptySubjectBreakdown,
    yearBreakdown,
    parsedQuestions
  };
}

export function generatePreviousYearCsvTemplate(): string {
  const headers = [
    'year',
    'subject',
    'topic',
    'question',
    'optionA',
    'optionB',
    'optionC',
    'optionD',
    'correctAnswer',
    'explanation',
    'source',
    'difficulty'
  ];

  const sampleRows = [
    [
      '2012',
      'CPC',
      'Section 11 Res Judicata',
      'দেওয়ানী কার্যবিধির ১১ ধারা অনুযায়ী দোবারা দোষ (Res Judicata) নীতির মূল উদ্দেশ্য কী?',
      'একই বিষয়ে একাধিক মোকদ্দমা নিষিদ্ধ করা',
      'অস্থায়ী নিষেধাজ্ঞা জারি করা',
      'আপিলের সময়সীমা বাড়ানো',
      'সমন জারি সহজ করা',
      'A',
      'ধারা ১১ অনুযায়ী চূড়ান্তভাবে নিষ্পত্তিকৃত বিষয়ে পক্ষদ্বয়ের মধ্যে পুনরায় মোকদ্দমা দায়ের করা যায় না।',
      'Bar Council Exam 2012',
      'medium'
    ],
    [
      '2017',
      'PC',
      'Section 34 Common Intention',
      'দণ্ডবিধির ৩৪ ধারা প্রযোজ্য হতে ন্যূনতম কতজন ব্যক্তির সাধারণ অভিপ্রায় থাকা আবশ্যক?',
      '১ জন',
      '২ জন বা ততোধিক',
      '৫ জন বা ততোধিক',
      '৭ জন বা ততোধিক',
      'B',
      'দণ্ডবিধি ১৮৬০ এর ৩৪ ধারা অনুসারে যৌথ দায়বদ্ধতার জন্য অন্তত দুই বা ততোধিক ব্যক্তির সাধারণ অভিপ্রায় প্রয়োজন।',
      'Bar Council Exam 2017',
      'easy'
    ],
    [
      '2022',
      'CrPC',
      'Section 164 Confession',
      'ফৌজদারী কার্যবিধির ১৬৪ ধারায় আসামির দোষস্বীকারোক্তিমূলক জবানবন্দি কে লিপিবদ্ধ করতে পারেন?',
      'পুলিশ পরিদর্শক',
      'প্রথম শ্রেণীর ম্যাজিস্ট্রেট বা বিশেষভাবে ক্ষমতাপ্রাপ্ত দ্বিতীয় শ্রেণীর ম্যাজিস্ট্রেট',
      'পাবলিক প্রসিকিউটর',
      'কারা কর্তৃপক্ষ',
      'B',
      'ধারা ১৬৪(১) অনুযায়ী মেট্রোপলিটন ম্যাজিস্ট্রেট, প্রথম শ্রেণীর ম্যাজিস্ট্রেট বা সরকার কর্তৃক বিশেষভাবে ক্ষমতাপ্রাপ্ত দ্বিতীয় শ্রেণীর ম্যাজিস্ট্রেট জবানবন্দি গ্রহণ করতে পারেন।',
      'Bar Council Exam 2022',
      'medium'
    ],
    [
      '2025',
      'EA',
      'Section 115 Estoppel',
      'সাক্ষ্য আইনের ১১৫ ধারায় কোন নীতির উল্লেখ রয়েছে?',
      'মৃত্যুকালীন ঘোষণা',
      'স্বীকারোক্তি',
      'বৈপরীত্য নিরোধ (Estoppel)',
      'বিশেষাধিকারপ্রাপ্ত যোগাযোগ',
      'C',
      'সাক্ষ্য আইন ১৮৭২ এর ১১৫ ধারায় Estoppel বা বৈপরীত্য নিরোধ নীতি বর্ণিত হয়েছে।',
      'Bar Council Exam 2025',
      'easy'
    ],
    [
      '2026',
      'BCO',
      'Canons of Professional Conduct',
      'বাংলাদেশ বার কাউন্সিল অর্ডার ১৯৭২ অনুযায়ী অ্যাডভোকেট তালিকাভুক্তির ন্যূনতম বয়স কত?',
      '১৮ বছর',
      '২১ বছর',
      '২৫ বছর',
      '৩০ বছর',
      'B',
      'বার কাউন্সিল অর্ডারের ২৭ অনুচ্ছেদ অনুযায়ী তালিকাভুক্তির জন্য প্রার্থীর বয়স কমপক্ষে ২১ বছর হতে হবে।',
      'Bar Council Exam 2026',
      'easy'
    ]
  ];

  const escapeCsv = (val: string) => {
    if (val.includes(',') || val.includes('"') || val.includes('\n')) {
      return `"${val.replace(/"/g, '""')}"`;
    }
    return val;
  };

  return [headers.join(','), ...sampleRows.map(row => row.map(escapeCsv).join(','))].join('\n');
}
