import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = (name: string) => readFileSync(new URL('../src/components/' + name + '.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('MCQ hub offers five navigation cards without duplicate exams, notices or leaderboard', () => {
  const hub = source('McqDashboardView');
  for (const screen of ['tests', 'subjects', 'previous_year_practice', 'favourites', 'history']) {
    assert.ok(hub.includes("screen: '" + screen + "' as const"));
  }
  assert.ok(hub.includes('setActiveScreen(tile.screen)'));
  assert.equal(hub.includes('TopPerformersLeaderboard'), false);
  assert.equal(hub.includes('visibleMockExams'), false);
  assert.equal(hub.includes('bar-council-exam-date-banner'), false);
  assert.equal(hub.includes('সকল মডেল টেস্ট দেখুন'), false);
  assert.equal(hub.includes('সকল মডেল টেস্ট খুলুন'), false);
});

test('Model Test page retains live list, results, access checks and owns the Top 5 leaderboard', () => {
  const mocks = source('FullMockExamsView');
  assert.ok(mocks.includes('isGenuineActiveFullMock(e)'));
  assert.ok(mocks.includes('hasExamLaunchAccess(packageAccess, exam, trialModelTestStatus)'));
  assert.ok(mocks.includes('viewResult(takenResult.id)'));
  assert.ok(mocks.includes('setActiveScreen(\'leaderboard\')'));
  assert.ok(mocks.includes('<TopPerformersLeaderboard limitEntries={5} />'));
  assert.ok(mocks.indexOf('<TopPerformersLeaderboard limitEntries={5} />') > mocks.indexOf('displayedExams.map'));
  assert.equal(mocks.includes('Model Test Integrity Banner'), false);
});

test('Written library opens complete reader in the question row instead of clipped preview', () => {
  const browser = source('SubjectContentBrowser');
  const reader = source('StudyMaterialsView');
  assert.ok(browser.includes('onClick={toggleExpanded}'));
  assert.ok(browser.includes('aria-expanded={isExpanded}'));
  assert.ok(browser.includes('onOpenMaterialReader(row.rawMaterial)'));
  assert.ok(browser.includes('row.rawMaterial && renderMaterialReader()'));
  assert.equal(browser.includes('ওয়েব রিডার'), false);
  assert.equal(browser.includes('line-clamp-4'), false);
  assert.ok(reader.includes('renderMaterialReader={renderMaterialReader}'));
  assert.ok(reader.includes('visibleBlocks.map'));
  assert.ok(reader.includes('activeMaterial.plainText'));
  assert.ok(reader.includes('apiSaveMaterialProgress'));
  assert.ok(reader.includes('handleToggleBookmark'));
});

test('Viva question heading opens full read-only answer and examiner tips without separate answer button', () => {
  const viva = source('VivaModeView');
  assert.ok(viva.includes('onClick={() => toggleReveal(item.id)}'));
  assert.ok(viva.includes('aria-expanded={isRevealed}'));
  assert.ok(viva.includes('item.modelAnswerBn'));
  assert.ok(viva.includes('item.examinerTipBn'));
  assert.equal(viva.includes('মডেল উত্তর দেখুন'), false);
  assert.equal(viva.includes('MediaRecorder'), false);
});

test('Subject practice and previous-year modules use equal prominent cards and independent entry routes', () => {
  const hub = source('McqDashboardView');
  assert.ok(hub.includes("tile.screen === 'subjects' || tile.screen === 'previous_year_practice'"));
  assert.ok(hub.includes('sm:col-span-3 min-h-[148px]'));
  assert.ok(hub.includes("startPreviousYearPractice('all')"));
  assert.ok(hub.includes('setActiveScreen(tile.screen)'));
});

test('Subject dashboard retains real progress and all subject practice while excluding unrelated module navigation', () => {
  const subjects = source('SubjectsView');
  assert.ok(subjects.includes('overallPracticeProgress.uniqueAnswered'));
  assert.ok(subjects.includes('getSubjectProgress(sub.id)'));
  assert.ok(subjects.includes('subjects.map'));
  assert.ok(subjects.includes('startSubjectPractice(sub.id)'));
  assert.ok(subjects.includes("setActiveScreen('mcq_dashboard')"));
  for (const redundant of ['startPreviousYearPractice', "setActiveScreen('tests')", "setActiveScreen('written_mode')", "setActiveScreen('viva_mode')", "setActiveScreen('study_materials')"]) {
    assert.equal(subjects.includes(redundant), false);
  }
});

test('Previous-year dashboard does not immediately load question sessions and preserves year filters and result history', () => {
  const pyq = source('PreviousYearPracticeScreen');
  assert.ok(pyq.includes('useState(false)'));
  assert.ok(pyq.includes('const [sessionStarted, setSessionStarted]'));
  assert.ok(pyq.includes('onClick={startSession}'));
  assert.ok(pyq.includes('sessionStarted &&'));
  assert.ok(pyq.includes('meta?.availableYears'));
  assert.ok(pyq.includes('toggleYear(yr)'));
  assert.ok(pyq.includes('apiSubmitPyqPracticeAttempt'));
  assert.ok(pyq.includes('apiGetPyqPracticeHistory'));
  assert.ok(pyq.includes("setActiveScreen('mcq_dashboard')"));
  assert.equal(pyq.includes("canAccessPyq && activeTab === 'practice'"), false);
});

test('Merged PYQ dashboard preserves examination source and latest local request handling', () => {
  const pyq = source('PreviousYearPracticeScreen');
  assert.ok(pyq.includes("useState<PyqExamSource>('bar_council')"));
  assert.ok(pyq.includes("{ id: 'bjs'"));
  assert.ok(pyq.includes('apiGetPyqPracticeMeta(examSource)'));
  assert.ok(pyq.includes('apiGetPyqPracticeQuestions({\n        examSource,'));
  assert.ok(pyq.includes('apiSubmitPyqPracticeAttempt({\n      examSource,\n      difficulty,'));
  assert.ok(pyq.includes('requestId !== questionsRequestRef.current'));
  assert.ok(pyq.includes('pyqExamSourceLabel(q.legalReference, q.examYear'));
  assert.ok(pyq.includes('next === examSource || !resetToDashboard()'));
  assert.ok(pyq.includes('onClick={startSession} disabled={metaLoading || questionsLoading}'));
});
