import type {
  ContentCategoryKey,
  ContentSection,
  ContentSectionId,
  CanonicalSubjectId
} from '../types/index.ts';
import { INITIAL_SUBJECTS } from './mockData.ts';

export const CANONICAL_LAW_SUBJECT_IDS: CanonicalSubjectId[] = [
  'sub_cpc',
  'sub_sra',
  'sub_crpc',
  'sub_penal',
  'sub_evidence',
  'sub_limitation',
  'sub_bar_ethics'
];

export interface ContentCategorySpec {
  id: ContentCategoryKey;
  order: string;
  labelBn: string;
  labelEn: string;
  templateFileName: string;
  descriptionBn: string;
  descriptionEn: string;
}

export const CONTENT_CATEGORIES: ContentCategorySpec[] = [
  {
    id: 'dhara',
    order: '01',
    labelBn: 'ধারা',
    labelEn: 'Dhara / Sections',
    templateFileName: '01_Dhara.csv',
    descriptionBn: 'মূল আইন ও ধারাভিত্তিক সুবিন্যস্ত পাঠ্য নোট।',
    descriptionEn: 'Structured bare-act sections and statutory study notes.'
  },
  {
    id: 'question_answer',
    order: '02',
    labelBn: 'প্রশ্ন-উত্তর',
    labelEn: 'Question & Answer',
    templateFileName: '02_Question_Answer.csv',
    descriptionBn: 'লিখিত ও বিষয়ভিত্তিক প্রশ্ন-উত্তর ও মডেল উত্তর।',
    descriptionEn: 'Structured subjective questions, prompts, and model answers.'
  },
  {
    id: 'drafting',
    order: '03',
    labelBn: 'ড্রাফটিং',
    labelEn: 'Drafting',
    templateFileName: '03_Drafting.csv',
    descriptionBn: 'আরজি, জবাব, হলফনামা, দরখাস্ত ও লিগ্যাল নোটিশ টেমপ্লেট।',
    descriptionEn: 'Pleading templates for Plaint, Written Statement, Affidavit, Petition, and Legal Notice.'
  },
  {
    id: 'problem_solution',
    order: '04',
    labelBn: 'প্রবলেম সল্যুশন',
    labelEn: 'Problem Solution',
    templateFileName: '04_Problem_Solution.csv',
    descriptionBn: 'বাস্তব আইনি সমস্যা, প্রযোজ্য ধারা ও ধাপে ধাপে সমাধান।',
    descriptionEn: 'Practical legal problem scenarios with step-by-step reasoning and model answers.'
  }
];

export const NON_SUBJECT_SECTIONS: ContentSection[] = [
  {
    id: 'sec_drafting',
    code: 'DRAFT',
    nameBn: 'ড্রাফটিং (Plaint, Written Statement ও দরখাস্ত)',
    nameEn: 'Drafting (Plaints, Written Statements & Petitions)',
    category: 'drafting',
    descriptionBn: 'আরজি, জবাব, হলফনামা, দরখাস্ত/পিটিশন ও লিগ্যাল নোটিশ লেখার কাঠামোগত গাইড ও নমুনা।',
    descriptionEn: 'Structured templates and guides for Plaint, Written Statement, Affidavit, Petition, and Legal Notice.',
    displayOrder: 8,
    isLawSubject: false
  },
  {
    id: 'sec_problem_solution',
    code: 'PROB',
    nameBn: 'সমস্যা ও সমাধান (Problem Solution)',
    nameEn: 'Problem Solution (Case Scenarios & Legal Reasoning)',
    category: 'problem_solution',
    descriptionBn: 'বাস্তব আইনগত সমস্যা, প্রযোজ্য ধারা, ধাপে ধাপে বিশ্লেষণ এবং মডেল উত্তর।',
    descriptionEn: 'Practical legal scenarios with statutory provisions, step-by-step reasoning, and model answers.',
    displayOrder: 9,
    isLawSubject: false
  }
];

export const ALL_TOP_LEVEL_SECTIONS: ContentSection[] = [
  ...INITIAL_SUBJECTS.map((sub, idx) => ({
    id: sub.id as CanonicalSubjectId,
    code: sub.code,
    nameBn: sub.nameBn,
    nameEn: sub.nameEn,
    category: 'law_subject' as const,
    descriptionBn: `${sub.actTitle} — বার কাউন্সিল মূল আইন বিষয় (${sub.marksWeight} নম্বর)`,
    descriptionEn: `${sub.actTitle} — Canonical Bar Council Law Subject (${sub.marksWeight} marks)`,
    displayOrder: idx + 1,
    isLawSubject: true,
    subjectId: sub.id as CanonicalSubjectId
  })),
  ...NON_SUBJECT_SECTIONS
];

export const CANONICAL_LAW_SUBJECT_SECTIONS: ContentSection[] = ALL_TOP_LEVEL_SECTIONS.filter(
  s => s.isLawSubject
);

export const ALL_CONTENT_SECTION_IDS: ContentSectionId[] = ALL_TOP_LEVEL_SECTIONS.map(s => s.id);

const LAW_SUBJECT_SET = new Set<string>(CANONICAL_LAW_SUBJECT_IDS);
const SECTION_SET = new Set<string>(ALL_CONTENT_SECTION_IDS);
const CATEGORY_SET = new Set<string>(CONTENT_CATEGORIES.map(c => c.id));

export function isCanonicalLawSubjectId(value: string): value is CanonicalSubjectId {
  return LAW_SUBJECT_SET.has(value);
}

export function isContentSectionId(value: string): value is ContentSectionId {
  return SECTION_SET.has(value);
}

export function isContentCategoryKey(value: string): value is ContentCategoryKey {
  return CATEGORY_SET.has(value);
}

export function getContentSectionById(sectionId: string): ContentSection | undefined {
  return ALL_TOP_LEVEL_SECTIONS.find(s => s.id === sectionId);
}

export function resolveEffectiveSubjectAndCategory(item: {
  sectionId?: string;
  subjectId?: string;
  relatedSubjectId?: string;
  contentCategory?: string;
  category?: string;
  templateTextBn?: string;
  scenarioBn?: string;
  applicableProvisions?: string;
  promptBn?: string;
}): { subjectId: CanonicalSubjectId; contentCategory: ContentCategoryKey } {
  const candidateSub = [item.subjectId, item.relatedSubjectId, item.sectionId].find(
    v => typeof v === 'string' && isCanonicalLawSubjectId(v)
  );
  const subjectId: CanonicalSubjectId = (candidateSub as CanonicalSubjectId) || 'sub_cpc';

  let contentCategory: ContentCategoryKey = 'dhara';
  if (typeof item.contentCategory === 'string' && isContentCategoryKey(item.contentCategory)) {
    contentCategory = item.contentCategory;
  } else if (item.sectionId === 'sec_drafting' || typeof item.templateTextBn === 'string') {
    contentCategory = 'drafting';
  } else if (
    item.sectionId === 'sec_problem_solution' ||
    typeof item.applicableProvisions === 'string'
  ) {
    contentCategory = 'problem_solution';
  } else if (typeof item.promptBn === 'string') {
    contentCategory = 'question_answer';
  }

  return { subjectId, contentCategory };
}

