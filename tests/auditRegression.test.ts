import test from 'node:test';
import { mergeLockedExamAnswers } from '../src/lib/lockedExamAnswers.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isExamScheduleOpen } from '../src/lib/examAvailability.ts';
import { isGenuineActiveFullMock } from '../src/lib/fullMockSelection.ts';
import { evaluatePackageAccess, hasExamLaunchAccess } from '../src/utils/packageAccess.ts';
import type { Exam } from '../src/types/index.ts';

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('Live schedule and direct exam launch agree for free and paid students at Dhaka noon', () => {
  const now = Date.parse('2026-12-24T05:59:59Z');
  const noon = now + 1000;
  const exam = {
    id: 'scheduled_audit_test', type: 'full_mock', titleEn: 'Scheduled test', titleBn: 'পরীক্ষা',
    isPaid: true, isActive: true, published: true, scheduledDate: '2026-12-24'
  } as Exam;
  const free = evaluatePackageAccess({ isAuthenticated: true, nowMs: now });
  const paid = evaluatePackageAccess({
    isAuthenticated: true, nowMs: now,
    activeSubscription: { packageId: 'pkg_monthly', status: 'active', expiresAt: '2027-01-01T00:00:00Z' }
  });
  assert.equal(free.accessLevel, 'free');
  assert.equal(paid.fullMock, true);
  assert.equal(isExamScheduleOpen(exam.scheduledDate, now), false);
  assert.equal(isGenuineActiveFullMock(exam, now), false);
  for (const access of [free, paid]) {
    assert.deepEqual(hasExamLaunchAccess(access, exam, null, now), { allowed: false, reason: 'EXAM_INACTIVE' });
    assert.equal(hasExamLaunchAccess(access, exam, null, noon).allowed, true);
  }
  assert.equal(isExamScheduleOpen(exam.scheduledDate, noon), true);
  assert.equal(isGenuineActiveFullMock(exam, noon), true);
  assert.equal(isExamScheduleOpen('invalid', noon), false);
  assert.equal(isExamScheduleOpen(undefined, noon), true);
});

test('Student model test cards contain only the shared live catalogue', () => {
  const view = read('src/components/FullMockExamsView.tsx');
  assert.ok(view.includes('isGenuineActiveFullMock(e)'));
  assert.ok(view.includes('const displayedExams = liveModelTestExams;'));
  assert.ok(view.includes('viewResult(takenResult.id)'));
});

test('Reading interface retains single explicit completion and ignores superseded requests', () => {
  const reader = read('src/components/StudyMaterialsView.tsx');
  const browser = read('src/components/SubjectContentBrowser.tsx');
  const viva = read('src/components/VivaModeView.tsx');
  assert.equal(reader.includes('handleMarkCompleted'), false);
  assert.equal(reader.includes('activeMaterial.titleBn'), false);
  assert.ok(browser.includes('handleToggleDone(row.entityType, row.entityId, row.completed)'));
  assert.equal(reader.match(/requestId !== contentRequestRef.current/g)?.length, 4);
  assert.ok(viva.includes('requestId !== vivaRequestRef.current'));
  assert.ok(reader.includes('setPendingJumpBlockId(blockId)'));
  assert.ok(reader.includes('scroll-mt-4 md:scroll-mt-24'));
  assert.ok(browser.includes('setPage(Math.max(1, safePage - 1))'));
});

test('Registration dialog exposes mode-accurate title and accessible control names', () => {
  const login = read('src/components/LoginModal.tsx');
  assert.ok(login.includes("t('শিক্ষার্থী নিবন্ধন', 'Create Student Account')"));
  for (const id of ['student-auth-name', 'student-auth-email', 'student-auth-password']) {
    assert.ok(login.includes(`htmlFor="${id}"`));
    assert.ok(login.includes(`id="${id}"`));
  }
  assert.ok(login.includes("t('পাসওয়ার্ড দেখান', 'Show password')"));
});

test('PWA fallback refresh is disabled while an exam is in progress and worker dismissal uses worker identity', () => {
  const banner = read('src/components/PWAStatusAndUpdateBanner.tsx');
  const hook = read('src/hooks/usePWAUpdate.ts');
  assert.ok(banner.includes('disabled={examInProgress || isUpdating}'));
  assert.ok(banner.includes('if (!examInProgress && !isUpdating) window.location.reload()'));
  assert.ok(hook.includes('return reg?.waiting ?? null'));
  assert.equal(hook.includes('reg.waiting.scriptURL ||'), false);
});

test('Protected reading routes fail closed and Firestore prevents direct student content bypass', () => {
  const edge = read('worker/contentAndMaterials.ts');
  const express = read('server/routes/contentRoutes.ts');
  const rules = read('firestore.rules');
  const helper = edge.slice(edge.indexOf('async function resolveRequiredContentAccess'), edge.indexOf('function stableHashId'));
  assert.ok(helper.includes('authenticateFirebaseRequest'));
  assert.ok(helper.includes('validateAndTouchSessionD1'));
  assert.equal(helper.includes('catch'), false);
  assert.ok(helper.includes('if (isOwnerUser(authUser, ctx.env)) return null'));
  assert.equal(edge.includes('resolveOptionalContentAccess'), false);
  for (const route of ['/api/materials', '/api/materials/:id']) {
    assert.ok(express.includes(`app.get('${route}', requireFirebaseAuth, authenticateSession`));
  }
  for (const collection of ['studyMaterials', 'draftingItems', 'problemSolutions']) {
    const section = rules.slice(rules.indexOf('match /' + collection + '/'));
    assert.ok(section.slice(0, section.indexOf('\n    }')).includes('allow read, write: if isOwnerAccount();'));
  }
});


test('First saved exam answers survive changing, omitting and adding choices', () => {
  assert.deepEqual(mergeLockedExamAnswers({ q1: 0, q2: 3 }, { q1: 2, q3: 1 }), { q1: 0, q2: 3, q3: 1 });
  assert.deepEqual(mergeLockedExamAnswers({ q1: 0 }, {}), { q1: 0 });
  assert.deepEqual(mergeLockedExamAnswers({ q1: 0, extra: 2 }, { q2: 7, q3: 1 }, new Set(['q1','q2','q3'])), { q1: 0, q3: 1 });
});
