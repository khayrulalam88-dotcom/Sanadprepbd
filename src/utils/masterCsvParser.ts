import type {
  CanonicalSubjectId,
  ContentSectionId,
  CsvImportTargetType,
  DraftingCategory
} from '../types/index.ts';
import {
  isCanonicalLawSubjectId,
  isContentSectionId
} from '../data/contentSections.ts';
import { INITIAL_SUBJECTS } from '../data/mockData.ts';
import {
  normalizeText,
  parseCorrectOption,
  parseCsvRows
} from './csvParser.ts';
import {
  normalizeDifficulty,
  parseValidExamYear,
  resolveCanonicalPreviousYearSubject
} from './previousYearCsvParser.ts';

export interface CsvTemplateSpec {
  targetType: CsvImportTargetType;
  fileName: string;
  headers: string[];
  csvContent: string;
  descriptionBn: string;
  descriptionEn: string;
}

export interface CsvPreviewRowResult {
  rowNumber: number;
  status: 'valid' | 'duplicate' | 'invalid';
  fingerprint: string;
  errorMessage?: string;
  summaryLabel: string;
  record?: Record<string, unknown>;
}

export interface CsvImportPreviewReport {
  targetType: CsvImportTargetType;
  sectionId: ContentSectionId;
  totalRows: number;
  validRows: number;
  duplicateRows: number;
  invalidRows: number;
  rows: CsvPreviewRowResult[];
}

function escapeCsvField(val: unknown): string {
  const s = String(val ?? '');
  if (/[,"\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function toCsvLine(fields: unknown[]): string {
  return fields.map(escapeCsvField).join(',');
}

function parseBooleanCell(raw: string | undefined, defaultValue = true): boolean {
  const clean = (raw || '').trim().toLowerCase();
  if (!clean) return defaultValue;
  if (['true', '1', 'yes', 'y', 'published'].includes(clean)) return true;
  if (['false', '0', 'no', 'n', 'draft'].includes(clean)) return false;
  return defaultValue;
}

function normalizeDraftingCategory(raw: string | undefined): DraftingCategory | null {
  const clean = (raw || '').trim().toLowerCase();
  if (clean === 'plaint' || clean === 'আরজি') return 'plaint';
  if (clean === 'written_statement' || clean === 'written statement' || clean === 'জবাব') {
    return 'written_statement';
  }
  if (clean === 'affidavit' || clean === 'হলফনামা') return 'affidavit';
  if (
    clean === 'application_petition' ||
    clean === 'application' ||
    clean === 'petition' ||
    clean === 'দরখাস্ত'
  ) {
    return 'application_petition';
  }
  if (clean === 'legal_notice' || clean === 'legal notice' || clean === 'লিগ্যাল নোটিশ') {
    return 'legal_notice';
  }
  return null;
}

export function getCsvSampleTemplate(
  targetType: CsvImportTargetType,
  sectionId: ContentSectionId = 'sub_cpc'
): CsvTemplateSpec {
  const safeLawSection: CanonicalSubjectId = isCanonicalLawSubjectId(sectionId)
    ? sectionId
    : 'sub_cpc';

  switch (targetType) {
    case 'chapters_topics': {
      const headers = [
        'sectionId',
        'chapterTitleBn',
        'chapterTitleEn',
        'topicTitleBn',
        'topicTitleEn',
        'displayOrder',
        'published'
      ];
      const sampleRows = [
        [
          sectionId,
          'অধ্যায় ১: প্রাথমিক ও এখতিয়ার',
          'Chapter 1: Preliminary & Jurisdiction',
          'দেওয়ানী আদালতের এখতিয়ার (ধারা ৯)',
          'Jurisdiction of Civil Courts (Section 9)',
          '1',
          'true'
        ],
        [
          sectionId,
          'অধ্যায় ১: প্রাথমিক ও এখতিয়ার',
          'Chapter 1: Preliminary & Jurisdiction',
          'মোকদ্দমা স্থগিত ও রেস জুডিকাটা (ধারা ১০-১১)',
          'Stay of Suit & Res Judicata (Sections 10-11)',
          '2',
          'true'
        ]
      ];
      return {
        targetType,
        fileName: `sample_chapters_topics_${sectionId}.csv`,
        headers,
        csvContent: [toCsvLine(headers), ...sampleRows.map(toCsvLine)].join('\n'),
        descriptionBn: '৯টি সেকশনের যেকোনোটিতে অধ্যায় ও টপিক একসাথে আপলোড করার নমুনা CSV।',
        descriptionEn: 'Sample CSV to bulk import Chapters & Topics into any of the 9 sections.'
      };
    }

    case 'study_materials': {
      const headers = [
        'sectionId',
        'chapterTitleEn',
        'topicTitleEn',
        'titleBn',
        'titleEn',
        'summaryBn',
        'summaryEn',
        'contentText',
        'published'
      ];
      const sampleRows = [
        [
          sectionId,
          'Chapter 1: Preliminary & Jurisdiction',
          'Jurisdiction of Civil Courts (Section 9)',
          'ধারা ৯: দেওয়ানী আদালতের সাধারণ এখতিয়ার',
          'Section 9: Courts to try all civil suits unless barred',
          'দেওয়ানী কার্যবিধির ধারা ৯-এর মূল বিধান ও প্রাসঙ্গিক ব্যতিক্রম।',
          'Core provision of Section 9 CPC and express/implied bar principles.',
          'ধারা ৯ (Section 9, CPC 1908):\nআদালতসমূহ দেওয়ানী প্রকৃতির যাবতীয় মোকদ্দমা বিচার করার এখতিয়ার রাখে, যদি না প্রত্যক্ষ বা পরোক্ষভাবে বারিত থাকে।',
          'true'
        ]
      ];
      return {
        targetType,
        fileName: `sample_study_materials_${sectionId}.csv`,
        headers,
        csvContent: [toCsvLine(headers), ...sampleRows.map(toCsvLine)].join('\n'),
        descriptionBn: 'নিরাপদ ওয়েব স্টাডি নোট বা বেয়ার অ্যাক্ট পাঠ্য CSV ফরম্যাটে যুক্ত করুন।',
        descriptionEn: 'Sample CSV for structured Study Materials (web reader HTML/text only).'
      };
    }

    case 'drafting_items': {
      const headers = [
        'category',
        'titleBn',
        'titleEn',
        'scenarioBn',
        'scenarioEn',
        'templateTextBn',
        'templateTextEn',
        'explanationBn',
        'explanationEn',
        'statutoryBasis',
        'published'
      ];
      const sampleRows = [
        [
          'plaint',
          'দখল পুনরুদ্ধারের আরজির নমুনা (SRA ধারা ৯)',
          'Sample Plaint for Recovery of Possession (SRA Sec 9)',
          'বাদী ৬ মাস পূর্বে বেদখল হয়েছেন।',
          'Plaintiff was dispossessed without consent within 6 months.',
          'মোকাম বিজ্ঞ সহকারী জজ আদালত, ঢাকা\nদেওয়ানী মোকদ্দমা নং .../২০২৬\nবাদী বনাম বিবাদী\nসত্যপাঠসহ আরজি...',
          'In the Court of the Senior Assistant Judge, Dhaka\nTitle Suit No. ... of 2026\nPlaintiff vs Defendant...',
          'আরজিতে Order VII Rule 1 অনুযায়ী আদালতের নাম, পক্ষগণের পরিচয়, নালিশের কারণ ও তামাদি উল্লেখ করতে হবে।',
          'A Plaint must contain court name, party particulars, cause of action, valuation, and verification under Order VII Rule 1 CPC.',
          'Order VII Rule 1 CPC; Section 9 Specific Relief Act 1877',
          'true'
        ]
      ];
      return {
        targetType,
        fileName: 'sample_drafting_items.csv',
        headers,
        csvContent: [toCsvLine(headers), ...sampleRows.map(toCsvLine)].join('\n'),
        descriptionBn: 'Drafting সেকশনের আরজি, জবাব, হলফনামা, দরখাস্ত বা লিগ্যাল নোটিশ আপলোড করুন।',
        descriptionEn: 'Sample CSV for dedicated Drafting templates (Plaint, Written Statement, Affidavit, Petition, Legal Notice).'
      };
    }

    case 'problem_solutions': {
      const headers = [
        'relatedSubjectId',
        'titleBn',
        'titleEn',
        'scenarioBn',
        'scenarioEn',
        'applicableProvisions',
        'reasoningStepsBn',
        'reasoningStepsEn',
        'modelAnswerBn',
        'modelAnswerEn',
        'explanationBn',
        'explanationEn',
        'published'
      ];
      const sampleRows = [
        [
          'sub_cpc',
          'একই পক্ষের মধ্যে বিচারাধীন মোকদ্দমা বনাম রেস জুডিকাটা',
          'Pending Suit vs Res Judicata Between Same Parties',
          'ক ও খ-এর মধ্যে একই বিষয়বস্তু নিয়ে পূর্বে দায়েরকৃত মোকদ্দমা এখনো বিচারাধীন থাকাকালীন ক পুনরায় নতুন মোকদ্দমা দায়ের করলে আদালত কী করবেন?',
          'While a prior suit between A and B on the same matter is still pending, A files a second suit. What order should the Court pass?',
          'Section 10 & Section 11, Code of Civil Procedure, 1908',
          '১. পূর্ববর্তী মোকদ্দমা বিচারাধীন কিনা যাচাই|২. ধারা ১০ অনুযায়ী পরবর্তী মোকদ্দমা স্থগিত (Stay) হবে, খারিজ নয়',
          '1. Check if earlier suit is still pending|2. Apply Section 10 CPC to stay the subsequent suit rather than dismissing it',
          'আদালত ধারা ১০ অনুযায়ী পরবর্তী মোকদ্দমার বিচারকার্য স্থগিত (Stay of Suit) রাখবেন।',
          'The Court shall stay the trial of the subsequent suit under Section 10 CPC (Res Sub-Judice).',
          'চূড়ান্ত নিষ্পত্তি না হওয়ায় ধারা ১১ প্রযোজ্য নয়; বিচারাধীন অবস্থায় ধারা ১০ প্রযোজ্য।',
          'Section 11 applies only after final adjudication; pending status triggers Section 10.',
          'true'
        ]
      ];
      return {
        targetType,
        fileName: 'sample_problem_solutions.csv',
        headers,
        csvContent: [toCsvLine(headers), ...sampleRows.map(toCsvLine)].join('\n'),
        descriptionBn: 'Problem Solution সেকশনের বাস্তবসম্মত আইনি সমস্যা ও ধাপে ধাপে সমাধানের নমুনা CSV।',
        descriptionEn: 'Sample CSV for dedicated Problem Solution scenarios and step-by-step model answers.'
      };
    }

    case 'previous_year_questions': {
      const headers = [
        'examYear',
        'subjectId',
        'questionBn',
        'questionEn',
        'optionA_bn',
        'optionB_bn',
        'optionC_bn',
        'optionD_bn',
        'correctOption',
        'explanationBn',
        'explanationEn',
        'legalReference',
        'difficulty',
        'status'
      ];
      const sampleRows = [
        [
          '2022',
          safeLawSection,
          'দেওয়ানী কার্যবিধির কত ধারায় সহজাত ক্ষমতা (Inherent Power) বর্ণিত আছে?',
          'Which section of CPC provides Inherent Powers of the Court?',
          'ধারা ১৪৮',
          'ধারা ১৫১',
          'ধারা ১৫২',
          'ধারা ১৫৩',
          '2',
          'ধারা ১৫১ অনুযায়ী আদালত ন্যায়বিচারের স্বার্থে সহজাত ক্ষমতা প্রয়োগ করতে পারেন।',
          'Section 151 preserves inherent power of civil courts to make orders necessary for ends of justice.',
          'Section 151, Code of Civil Procedure, 1908',
          'easy',
          'published'
        ]
      ];
      return {
        targetType,
        fileName: `sample_pyq_${safeLawSection}.csv`,
        headers,
        csvContent: [toCsvLine(headers), ...sampleRows.map(toCsvLine)].join('\n'),
        descriptionBn: 'বিগত সালের বার কাউন্সিল প্রশ্ন (৭টি মূল আইন বিষয়) ইমপোর্ট করার নমুনা CSV।',
        descriptionEn: 'Sample CSV for Previous Year Questions (restricted strictly to the 7 canonical law subjects).'
      };
    }

    case 'general_questions':
    default: {
      const headers = [
        'subjectId',
        'questionBn',
        'questionEn',
        'optionA_bn',
        'optionB_bn',
        'optionC_bn',
        'optionD_bn',
        'optionA_en',
        'optionB_en',
        'optionC_en',
        'optionD_en',
        'correctOption',
        'explanationBn',
        'explanationEn',
        'legalReference',
        'difficulty',
        'status'
      ];
      const sampleRows = [
        [
          safeLawSection,
          'দেওয়ানী কার্যবিধির কোন ধারায় দেওয়ানী আদালতের এখতিয়ার বর্ণিত হয়েছে?',
          'Which section of CPC states jurisdiction of civil courts?',
          'ধারা ৬',
          'ধারা ৯',
          'ধারা ১০',
          'ধারা ১১',
          'Section 6',
          'Section 9',
          'Section 10',
          'Section 11',
          '2',
          'ধারা ৯ অনুযায়ী বারিত না হলে দেওয়ানী আদালত সকল দেওয়ানী মোকদ্দমা বিচার করবেন।',
          'Section 9 grants civil courts jurisdiction over all suits of civil nature unless barred.',
          'Section 9, Code of Civil Procedure, 1908',
          'easy',
          'published'
        ]
      ];
      return {
        targetType: 'general_questions',
        fileName: `sample_general_mcqs_${safeLawSection}.csv`,
        headers,
        csvContent: [toCsvLine(headers), ...sampleRows.map(toCsvLine)].join('\n'),
        descriptionBn: 'সাধারণ MCQ প্রশ্ন (৭টি মূল আইন বিষয়) বাল্ক ইমপোর্ট করার নমুনা CSV।',
        descriptionEn: 'Sample CSV for General MCQs (strictly restricted to the 7 canonical law subjects).'
      };
    }
  }
}

export function previewMasterCsvImport(params: {
  csvText: string;
  targetType: CsvImportTargetType;
  sectionId: ContentSectionId;
  existingFingerprints?: Set<string>;
}): CsvImportPreviewReport {
  const { csvText, targetType, sectionId } = params;
  const parsedRows = parseCsvRows(csvText);
  const existingSet = params.existingFingerprints || new Set<string>();
  const batchSeen = new Set<string>();

  if (parsedRows.length < 2) {
    return {
      targetType,
      sectionId,
      totalRows: 0,
      validRows: 0,
      duplicateRows: 0,
      invalidRows: parsedRows.length === 1 ? 0 : 1,
      rows:
        parsedRows.length === 0
          ? [
              {
                rowNumber: 1,
                status: 'invalid',
                fingerprint: '',
                errorMessage: 'CSV ফাইলটি খালি বা হেডার সারি পাওয়া যায়নি।',
                summaryLabel: 'Empty CSV'
              }
            ]
          : []
    };
  }

  const rawHeaders = parsedRows[0].map(h => h.trim().replace(/^\uFEFF/, ''));
  const headerLookup = new Map<string, number>();
  rawHeaders.forEach((h, i) => headerLookup.set(h.toLowerCase(), i));

  const getCell = (row: string[], ...candidates: string[]): string => {
    for (const c of candidates) {
      const idx = headerLookup.get(c.toLowerCase());
      if (idx !== undefined && row[idx] !== undefined) {
        return row[idx].trim();
      }
    }
    return '';
  };

  const results: CsvPreviewRowResult[] = [];
  let validCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;

  for (let i = 1; i < parsedRows.length; i += 1) {
    const row = parsedRows[i];
    const rowNumber = i + 1;
    if (row.every(c => !c.trim())) continue;

    let errorMessage: string | undefined;
    let fingerprint = '';
    let summaryLabel = `Row ${rowNumber}`;
    let normalizedRecord: Record<string, unknown> | undefined;

    if (targetType === 'chapters_topics') {
      const rawSec = getCell(row, 'sectionId', 'section') || sectionId;
      if (!isContentSectionId(rawSec)) {
        errorMessage = `অবৈধ সেকশন ID "${rawSec}" (৯টি অনুমোদিত সেকশনের একটি হতে হবে)।`;
      } else {
        const chapterTitleBn = getCell(row, 'chapterTitleBn', 'chapter_bn', 'titleBn');
        const chapterTitleEn = getCell(row, 'chapterTitleEn', 'chapter_en', 'titleEn') || chapterTitleBn;
        const topicTitleBn = getCell(row, 'topicTitleBn', 'topic_bn');
        const topicTitleEn = getCell(row, 'topicTitleEn', 'topic_en') || topicTitleBn;
        if (!chapterTitleBn && !topicTitleBn) {
          errorMessage = 'কমপক্ষে অধ্যায়ের নাম (chapterTitleBn) অথবা টপিকের নাম (topicTitleBn) আবশ্যক।';
        } else {
          fingerprint = normalizeText(
            `ct_${rawSec}_${chapterTitleBn}_${topicTitleBn}`
          );
          summaryLabel = topicTitleBn
            ? `${chapterTitleBn || rawSec} → ${topicTitleBn}`
            : chapterTitleBn;
          normalizedRecord = {
            sectionId: rawSec,
            chapterTitleBn: chapterTitleBn || topicTitleBn,
            chapterTitleEn: chapterTitleEn || topicTitleEn,
            topicTitleBn: topicTitleBn || undefined,
            topicTitleEn: topicTitleEn || undefined,
            displayOrder: Math.max(1, Number.parseInt(getCell(row, 'displayOrder') || String(i), 10) || i),
            published: parseBooleanCell(getCell(row, 'published'), true)
          };
        }
      }
    } else if (targetType === 'study_materials') {
      const rawSec = getCell(row, 'sectionId', 'section') || sectionId;
      const titleBn = getCell(row, 'titleBn', 'title_bn');
      const titleEn = getCell(row, 'titleEn', 'title_en') || titleBn;
      const contentText = getCell(row, 'contentText', 'plainText', 'body', 'content');
      if (!isContentSectionId(rawSec)) {
        errorMessage = `অবৈধ সেকশন ID "${rawSec}"।`;
      } else if (!titleBn || !contentText) {
        errorMessage = 'titleBn এবং contentText উভয় ফিল্ড আবশ্যক।';
      } else {
        fingerprint = normalizeText(`mat_${rawSec}_${titleBn}`);
        summaryLabel = titleBn;
        normalizedRecord = {
          sectionId: rawSec,
          chapterTitleEn: getCell(row, 'chapterTitleEn', 'chapterId'),
          topicTitleEn: getCell(row, 'topicTitleEn', 'topicId'),
          titleBn,
          titleEn,
          summaryBn: getCell(row, 'summaryBn'),
          summaryEn: getCell(row, 'summaryEn'),
          contentText,
          published: parseBooleanCell(getCell(row, 'published'), true)
        };
      }
    } else if (targetType === 'drafting_items') {
      if (sectionId !== 'sec_drafting') {
        errorMessage = 'Drafting CSV শুধুমাত্র sec_drafting সেকশনের জন্য অনুমোদিত।';
      } else {
        const category = normalizeDraftingCategory(getCell(row, 'category'));
        const titleBn = getCell(row, 'titleBn', 'title_bn');
        const templateTextBn = getCell(row, 'templateTextBn', 'templateBn', 'template');
        if (!category) {
          errorMessage = 'অবৈধ category (plaint, written_statement, affidavit, application_petition, legal_notice হতে হবে)।';
        } else if (!titleBn || !templateTextBn) {
          errorMessage = 'titleBn এবং templateTextBn আবশ্যক।';
        } else {
          fingerprint = normalizeText(`draft_${category}_${titleBn}`);
          summaryLabel = `${category}: ${titleBn}`;
          normalizedRecord = {
            sectionId: 'sec_drafting',
            category,
            titleBn,
            titleEn: getCell(row, 'titleEn', 'title_en') || titleBn,
            scenarioBn: getCell(row, 'scenarioBn'),
            scenarioEn: getCell(row, 'scenarioEn'),
            templateTextBn,
            templateTextEn: getCell(row, 'templateTextEn', 'templateEn') || templateTextBn,
            explanationBn: getCell(row, 'explanationBn') || '',
            explanationEn: getCell(row, 'explanationEn') || '',
            statutoryBasis: getCell(row, 'statutoryBasis'),
            published: parseBooleanCell(getCell(row, 'published'), true)
          };
        }
      }
    } else if (targetType === 'problem_solutions') {
      if (sectionId !== 'sec_problem_solution') {
        errorMessage = 'Problem Solution CSV শুধুমাত্র sec_problem_solution সেকশনের জন্য অনুমোদিত।';
      } else {
        const titleBn = getCell(row, 'titleBn', 'title_bn');
        const scenarioBn = getCell(row, 'scenarioBn');
        const modelAnswerBn = getCell(row, 'modelAnswerBn');
        const relSub = getCell(row, 'relatedSubjectId');
        const resolvedSub = relSub ? resolveCanonicalPreviousYearSubject(relSub, INITIAL_SUBJECTS) : null;
        if (relSub && !resolvedSub) {
          errorMessage = `অবৈধ relatedSubjectId "${relSub}" (সঠিক আইন বিষয় দিন)।`;
        } else if (!titleBn || !scenarioBn || !modelAnswerBn) {
          errorMessage = 'titleBn, scenarioBn এবং modelAnswerBn আবশ্যক।';
        } else {
          fingerprint = normalizeText(`prob_${titleBn}_${scenarioBn.slice(0, 60)}`);
          summaryLabel = titleBn;
          const stepsBn = getCell(row, 'reasoningStepsBn')
            .split(/\||\n/)
            .map(s => s.trim())
            .filter(Boolean);
          const stepsEn = getCell(row, 'reasoningStepsEn')
            .split(/\||\n/)
            .map(s => s.trim())
            .filter(Boolean);
          normalizedRecord = {
            sectionId: 'sec_problem_solution',
            ...(resolvedSub ? { relatedSubjectId: resolvedSub.subjectId } : {}),
            titleBn,
            titleEn: getCell(row, 'titleEn') || titleBn,
            scenarioBn,
            scenarioEn: getCell(row, 'scenarioEn') || scenarioBn,
            applicableProvisions: getCell(row, 'applicableProvisions') || '',
            reasoningStepsBn: stepsBn,
            reasoningStepsEn: stepsEn.length > 0 ? stepsEn : stepsBn,
            modelAnswerBn,
            modelAnswerEn: getCell(row, 'modelAnswerEn') || modelAnswerBn,
            explanationBn: getCell(row, 'explanationBn') || '',
            explanationEn: getCell(row, 'explanationEn') || '',
            published: parseBooleanCell(getCell(row, 'published'), true)
          };
        }
      }
    } else if (targetType === 'general_questions' || targetType === 'previous_year_questions') {
      const rawSub = getCell(row, 'subjectId', 'subject') || sectionId;
      const resolvedSub = resolveCanonicalPreviousYearSubject(rawSub, INITIAL_SUBJECTS);
      if (!resolvedSub || !isCanonicalLawSubjectId(resolvedSub.subjectId)) {
        errorMessage = `MCQ ইমপোর্ট শুধুমাত্র ৭টি মূল আইন বিষয়ের জন্য অনুমোদিত; "${rawSub}" গ্রহণযোগ্য নয়।`;
      } else {
        const questionBn = getCell(row, 'questionBn', 'question_bn', 'question');
        const optsBn = [
          getCell(row, 'optionA_bn', 'optionA', 'a'),
          getCell(row, 'optionB_bn', 'optionB', 'b'),
          getCell(row, 'optionC_bn', 'optionC', 'c'),
          getCell(row, 'optionD_bn', 'optionD', 'd')
        ];
        const parsedCorrect = parseCorrectOption(
          getCell(row, 'correctOption', 'correctAnswer', 'answer'),
          [optsBn[0], optsBn[1], optsBn[2], optsBn[3]]
        );
        const correctIdx = parsedCorrect ? parsedCorrect.index : null;
        const examYear =
          targetType === 'previous_year_questions'
            ? parseValidExamYear(getCell(row, 'examYear', 'year'))
            : undefined;

        if (targetType === 'previous_year_questions' && examYear === null) {
          errorMessage = 'বিগত সালের প্রশ্নের জন্য বৈধ examYear (>= 2012) আবশ্যক।';
        } else if (!questionBn || optsBn.some(o => !o) || correctIdx === null) {
          errorMessage = 'questionBn, ৪টি অপশন (optionA_bn..optionD_bn) এবং সঠিক উত্তর (1-4 বা A-D) আবশ্যক।';
        } else {
          const optsEn = [
            getCell(row, 'optionA_en') || optsBn[0],
            getCell(row, 'optionB_en') || optsBn[1],
            getCell(row, 'optionC_en') || optsBn[2],
            getCell(row, 'optionD_en') || optsBn[3]
          ];
          fingerprint = normalizeText(
            `${targetType}_${resolvedSub.subjectId}_${examYear || ''}_${questionBn}`
          );
          summaryLabel = `${resolvedSub.subjectId}${examYear ? ` (${examYear})` : ''}: ${questionBn.slice(0, 55)}`;
          const rawStatus = getCell(row, 'status').toLowerCase();
          normalizedRecord = {
            subjectId: resolvedSub.subjectId,
            ...(examYear ? { examYear } : {}),
            ...(getCell(row, 'topicId') ? { topicId: getCell(row, 'topicId') } : {}),
            questionBn,
            questionEn: getCell(row, 'questionEn', 'question_en') || questionBn,
            optionsBn: optsBn,
            optionsEn: optsEn,
            correctOptionIndex: correctIdx,
            explanationBn: getCell(row, 'explanationBn'),
            explanationEn: getCell(row, 'explanationEn'),
            legalReference: getCell(row, 'legalReference', 'reference'),
            difficulty: normalizeDifficulty(getCell(row, 'difficulty')),
            status: rawStatus === 'draft' || rawStatus === 'reviewed' ? rawStatus : 'published'
          };
        }
      }
    }

    if (errorMessage) {
      invalidCount += 1;
      results.push({
        rowNumber,
        status: 'invalid',
        fingerprint: '',
        errorMessage,
        summaryLabel
      });
      continue;
    }

    if (fingerprint && (existingSet.has(fingerprint) || batchSeen.has(fingerprint))) {
      duplicateCount += 1;
      results.push({
        rowNumber,
        status: 'duplicate',
        fingerprint,
        errorMessage: 'ডুপ্লিকেট এন্ট্রি — পূর্বেই বিদ্যমান বা একই ফাইলে পুনরাবৃত্ত।',
        summaryLabel
      });
      continue;
    }

    if (fingerprint) {
      batchSeen.add(fingerprint);
    }
    validCount += 1;
    results.push({
      rowNumber,
      status: 'valid',
      fingerprint,
      summaryLabel,
      record: normalizedRecord
    });
  }

  return {
    targetType,
    sectionId,
    totalRows: results.length,
    validRows: validCount,
    duplicateRows: duplicateCount,
    invalidRows: invalidCount,
    rows: results
  };
}
