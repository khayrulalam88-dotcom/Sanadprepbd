import type { ContentSection, ContentSectionId, CanonicalSubjectId } from '../types/index.ts';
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

export function isCanonicalLawSubjectId(value: string): value is CanonicalSubjectId {
  return LAW_SUBJECT_SET.has(value);
}

export function isContentSectionId(value: string): value is ContentSectionId {
  return SECTION_SET.has(value);
}

export function getContentSectionById(sectionId: string): ContentSection | undefined {
  return ALL_TOP_LEVEL_SECTIONS.find(s => s.id === sectionId);
}
