import {
  CANONICAL_LAW_SUBJECT_SECTIONS,
  CONTENT_CATEGORIES,
  resolveEffectiveSubjectAndCategory
} from '../data/contentSections.ts';
import type {
  DraftingItem,
  ProblemSolutionItem,
  StudyMaterial,
  SyllabusCatalogItem,
  SyllabusCategoryProgress,
  SyllabusCompletionRecord,
  SyllabusEntityType,
  SyllabusProgressDashboard,
  SyllabusRecentCompletion,
  SyllabusSubjectProgress,
  WrittenQuestion
} from '../types/index.ts';
import { isSubjectAccessible, type PackageAccessProfile } from './packageAccess.ts';

const VALID_ENTITY_TYPES = new Set<SyllabusEntityType>([
  'study_material',
  'written_question',
  'drafting_item',
  'problem_solution'
]);

export function isSyllabusEntityType(value: string): value is SyllabusEntityType {
  return VALID_ENTITY_TYPES.has(value as SyllabusEntityType);
}

export function buildSyllabusItemKey(entityType: SyllabusEntityType, entityId: string): string {
  return `${entityType}:${entityId.trim()}`;
}

export function parseSyllabusItemKey(
  itemKey: string
): { entityType: SyllabusEntityType; entityId: string } | null {
  const raw = String(itemKey || '').trim();
  const sep = raw.indexOf(':');
  if (sep <= 0) return null;
  const prefix = raw.slice(0, sep);
  const entityId = raw.slice(sep + 1).trim();
  if (!isSyllabusEntityType(prefix) || !entityId) return null;
  return { entityType: prefix, entityId };
}

export function buildSyllabusCatalogFromEntities(params: {
  materials: StudyMaterial[];
  writtenQuestions: WrittenQuestion[];
  draftingItems: DraftingItem[];
  problemSolutions: ProblemSolutionItem[];
}): SyllabusCatalogItem[] {
  const items: SyllabusCatalogItem[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (item: SyllabusCatalogItem) => {
    if (seenKeys.has(item.itemKey)) return;
    seenKeys.add(item.itemKey);
    items.push(item);
  };

  for (const m of params.materials) {
    if (m.isDeleted || !m.published || !m.approvedByAdmin) continue;
    const resolved = resolveEffectiveSubjectAndCategory(m);
    pushUnique({
      itemKey: buildSyllabusItemKey('study_material', m.id),
      entityType: 'study_material',
      entityId: m.id,
      subjectId: resolved.subjectId,
      contentCategory: resolved.contentCategory,
      titleBn: m.titleBn || m.titleEn,
      titleEn: m.titleEn || m.titleBn,
      subtitleBn: m.summaryBn,
      subtitleEn: m.summaryEn,
      updatedAt: m.updatedAt
    });
  }

  for (const w of params.writtenQuestions) {
    if (w.isDeleted || !w.published) continue;
    const resolved = resolveEffectiveSubjectAndCategory({
      subjectId: w.subjectId,
      contentCategory: w.contentCategory,
      promptBn: w.promptBn
    });
    pushUnique({
      itemKey: buildSyllabusItemKey('written_question', w.id),
      entityType: 'written_question',
      entityId: w.id,
      subjectId: resolved.subjectId,
      contentCategory: resolved.contentCategory,
      titleBn: w.titleBn || w.promptBn,
      titleEn: w.titleEn || w.promptEn || w.titleBn,
      subtitleBn: w.statutoryReference,
      subtitleEn: w.statutoryReference,
      updatedAt: w.updatedAt
    });
  }

  for (const d of params.draftingItems) {
    if (d.isDeleted || !d.published) continue;
    const resolved = resolveEffectiveSubjectAndCategory(d);
    pushUnique({
      itemKey: buildSyllabusItemKey('drafting_item', d.id),
      entityType: 'drafting_item',
      entityId: d.id,
      subjectId: resolved.subjectId,
      contentCategory: 'drafting',
      titleBn: d.titleBn || d.titleEn,
      titleEn: d.titleEn || d.titleBn,
      subtitleBn: d.statutoryBasis || d.scenarioBn,
      subtitleEn: d.statutoryBasis || d.scenarioEn,
      updatedAt: d.updatedAt
    });
  }

  for (const p of params.problemSolutions) {
    if (p.isDeleted || !p.published) continue;
    const resolved = resolveEffectiveSubjectAndCategory(p);
    pushUnique({
      itemKey: buildSyllabusItemKey('problem_solution', p.id),
      entityType: 'problem_solution',
      entityId: p.id,
      subjectId: resolved.subjectId,
      contentCategory: 'problem_solution',
      titleBn: p.titleBn || p.titleEn,
      titleEn: p.titleEn || p.titleBn,
      subtitleBn: p.applicableProvisions,
      subtitleEn: p.applicableProvisions,
      updatedAt: p.updatedAt
    });
  }

  return items;
}

export function computeSyllabusProgressDashboard(params: {
  catalog: SyllabusCatalogItem[];
  completions: SyllabusCompletionRecord[];
  access?: PackageAccessProfile | null;
  nowIso?: string;
}): SyllabusProgressDashboard {
  const { catalog, completions, access } = params;
  const nowIso = params.nowIso || new Date().toISOString();
  const isTrialRestricted = Boolean(access && access.isTrialAccess);

  const catalogByKey = new Map<string, SyllabusCatalogItem>();
  for (const item of catalog) {
    catalogByKey.set(item.itemKey, item);
  }

  const activeCompletions = new Map<string, SyllabusCompletionRecord>();
  for (const rec of completions) {
    if (!rec.completed) continue;
    if (!catalogByKey.has(rec.itemKey)) continue;
    const existing = activeCompletions.get(rec.itemKey);
    if (!existing || (rec.completedAt || '') >= (existing.completedAt || '')) {
      activeCompletions.set(rec.itemKey, rec);
    }
  }

  const subjects: SyllabusSubjectProgress[] = CANONICAL_LAW_SUBJECT_SECTIONS.map(sec => {
    const subjectId = sec.id as SyllabusSubjectProgress['subjectId'];
    const subjectItems = catalog.filter(item => item.subjectId === subjectId);
    const locked = access ? !isSubjectAccessible(access, subjectId) : false;

    const categories: SyllabusCategoryProgress[] = CONTENT_CATEGORIES.map(cat => {
      const catItems = subjectItems.filter(item => item.contentCategory === cat.id);
      const totalItems = catItems.length;
      const completedItems = catItems.reduce(
        (acc, item) => (activeCompletions.has(item.itemKey) ? acc + 1 : acc),
        0
      );
      const remainingItems = Math.max(0, totalItems - completedItems);
      const percentage =
        totalItems > 0 ? Math.min(100, Math.round((completedItems / totalItems) * 100)) : 0;

      return {
        category: cat.id,
        labelBn: cat.labelBn,
        labelEn: cat.labelEn,
        totalItems,
        completedItems,
        remainingItems,
        percentage
      };
    });

    const totalItems = categories.reduce((acc, c) => acc + c.totalItems, 0);
    const completedItems = categories.reduce((acc, c) => acc + c.completedItems, 0);
    const remainingItems = Math.max(0, totalItems - completedItems);
    const percentage =
      totalItems > 0 ? Math.min(100, Math.round((completedItems / totalItems) * 100)) : 0;

    return {
      subjectId,
      code: sec.code,
      nameBn: sec.nameBn,
      nameEn: sec.nameEn,
      locked,
      totalItems,
      completedItems,
      remainingItems,
      percentage,
      categories
    };
  });

  const totalItems = subjects.reduce((acc, s) => acc + s.totalItems, 0);
  const completedItems = subjects.reduce((acc, s) => acc + s.completedItems, 0);
  const remainingItems = Math.max(0, totalItems - completedItems);
  const overallPercentage =
    totalItems > 0 ? Math.min(100, Math.round((completedItems / totalItems) * 100)) : 0;

  const recentlyCompleted: SyllabusRecentCompletion[] = Array.from(activeCompletions.values())
    .filter((rec): rec is SyllabusCompletionRecord & { completedAt: string } => Boolean(rec.completedAt))
    .sort((a, b) => b.completedAt.localeCompare(a.completedAt))
    .slice(0, 12)
    .map(rec => {
      const catItem = catalogByKey.get(rec.itemKey)!;
      return {
        itemKey: rec.itemKey,
        entityType: catItem.entityType,
        entityId: catItem.entityId,
        subjectId: catItem.subjectId,
        contentCategory: catItem.contentCategory,
        titleBn: catItem.titleBn,
        titleEn: catItem.titleEn,
        completedAt: rec.completedAt
      };
    });

  let nextRecommendedItem: SyllabusCatalogItem | null = null;
  for (const sub of subjects) {
    if (sub.locked) continue;
    const candidate = catalog.find(
      item => item.subjectId === sub.subjectId && !activeCompletions.has(item.itemKey)
    );
    if (candidate) {
      nextRecommendedItem = candidate;
      break;
    }
  }

  return {
    totalItems,
    completedItems,
    remainingItems,
    overallPercentage,
    completedItemKeys: Array.from(activeCompletions.keys()),
    subjects,
    recentlyCompleted,
    nextRecommendedItem,
    isTrialRestricted,
    calculatedAt: nowIso
  };
}
