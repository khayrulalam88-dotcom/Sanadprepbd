import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = (name: string) => readFileSync(new URL('../src/components/' + name + '.tsx', import.meta.url), 'utf8');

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
