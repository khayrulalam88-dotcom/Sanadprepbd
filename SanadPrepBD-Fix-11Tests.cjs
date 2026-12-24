'use strict';
const fs = require('node:fs');
const cp = require('node:child_process');
const path = require('node:path');
const root = process.cwd();
const files = new Map();
function load(name) {
  if (!files.has(name)) {
    const raw = fs.readFileSync(path.join(root, name), 'utf8');
    files.set(name, { raw, text: raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'), crlf: raw.includes('\r\n') });
  }
  return files.get(name);
}
function change(name, from, to) {
  const f = load(name);
  if (f.text.includes(to)) return;
  const n = f.text.split(from).length - 1;
  if (n !== 1) {
    throw new Error(name + ': expected one exact match, found ' + n + ' for ' + from.slice(0, 100));
  }
  f.text = f.text.replace(from, () => to);
}
function repairBengali(name, required) {
  const f = load(name);
  const base = cp.execFileSync('git', ['show', 'HEAD:' + name], { cwd: root, encoding: 'utf8', maxBuffer: 24 * 1024 * 1024 });
  // Windows PowerShell 5.1 can interpret BOM-less UTF-8 as Windows-1252.
  // Reconstruct each original Unicode character, not its surrounding code.
  const cp1252 = [0x20ac,0x81,0x201a,0x192,0x201e,0x2026,0x2020,0x2021,0x2c6,0x2030,0x160,0x2039,0x152,0x8d,0x17d,0x8f,0x90,0x2018,0x2019,0x201c,0x201d,0x2022,0x2013,0x2014,0x2dc,0x2122,0x161,0x203a,0x153,0x9d,0x17e,0x178];
  const moj = (s, latin = false) => Array.from(Buffer.from(s, 'utf8'), b => String.fromCharCode(!latin && b >= 0x80 && b <= 0x9f ? cp1252[b-0x80] : b)).join('');
  const chars = new Set(Array.from(base).filter(c => c.codePointAt(0) >= 0x900));
  for(let i=0x0964;i<=0x09ff;i++) chars.add(String.fromCodePoint(i));
  for(let i=0x2000;i<=0x206f;i++) chars.add(String.fromCodePoint(i));
  const map = new Map();
  for (const c of chars) {
    for(const latin of [false,true]) {
      let s=c;
      for(let j=0;j<3;j++) {
        s=moj(s,latin);
        if(s!==c) map.set(s,c);
      }
    }
  }
  for (const [bad,good] of [...map].sort((a,b)=>b[0].length-a[0].length)) f.text=f.text.split(bad).join(good);
  if (!f.text.includes(required) || /à[¦§¥]|Ã[ €]|�/.test(f.text)) throw new Error(name + ': Bengali repair needs manual inspection; no files written.');
}
try {
  if (!fs.existsSync(path.join(root,'wrangler.production.jsonc'))) throw new Error('Run from the Sanadprepbd-fresh repository directory.');
  repairBengali('src/lib/fullMockSelection.ts', 'বর্তমানে কোনো সক্রিয় ৬০ মিনিটের পূর্ণাঙ্গ মডেল টেস্ট চালু নেই।');
  repairBengali('src/context/AppContext.tsx', 'পরীক্ষা শুরু করতে অনুগ্রহ করে প্রথমে লগইন করুন অথবা নতুন অ্যাকাউন্ট তৈরি করুন।');

  const w = 'worker/paymentsAndAdmin.ts';
  change(w, '    const authVerificationByUid = new Map<string, boolean>();\n    if (env.FIREBASE_AUTH) {\n      let nextPageToken', '    const authVerificationByUid = new Map<string, boolean>();\n    let authDirectoryPartial = !env.FIREBASE_AUTH;\n    if (env.FIREBASE_AUTH) {\n      try {\n      let nextPageToken');
  change(w, "        nextPageToken = batchData.nextPageToken || '';\n        if (!nextPageToken) break;\n      }\n    }\n    let students", "        nextPageToken = batchData.nextPageToken || '';\n        if (!nextPageToken) break;\n      }\n      if (nextPageToken) authDirectoryPartial = true;\n      } catch (err) {\n        if (studentMap.size === 0) throw err;\n        authDirectoryPartial = true;\n        console.warn('[SanadPrep] Firebase Auth directory unavailable; using existing student profiles.');\n      }\n    }\n    let students");
  change(w, "      const diff = rank(a.effectiveAccessSource) - rank(b.effectiveAccessSource);", "      const aTime = Date.parse(a.registeredAt || '') || 0;\n      const bTime = Date.parse(b.registeredAt || '') || 0;\n      if (aTime !== bTime) return bTime - aTime;\n      const diff = rank(a.effectiveAccessSource) - rank(b.effectiveAccessSource);");
  change(w, '        students: selectedStudents,\n        total: students.length', '        students: selectedStudents,\n        total: students.length,\n        authDirectoryPartial');
  // Keep the partial-directory indication visible to the owner.
  change('src/lib/api.ts', 'apiRequest<{ students: AdminStudentSearchItem[]; total: number }>', 'apiRequest<{ students: AdminStudentSearchItem[]; total: number; authDirectoryPartial?: boolean }>');
  const a='src/components/AdminComplimentaryTab.tsx';
  change(a, '  const [searching, setSearching] = useState<boolean>(false);', '  const [searching, setSearching] = useState<boolean>(false);\n  const [authDirectoryPartial, setAuthDirectoryPartial] = useState(false);');
  change(a, '        const list = res.data.students || [];\n        setStudents(list);', '        const list = res.data.students || [];\n        setAuthDirectoryPartial(res.data.authDirectoryPartial === true);\n        setStudents(list);');
  change(a, '          <form onSubmit={handleSearchSubmit} className="flex gap-2">', '          {authDirectoryPartial && <p role="status" className="text-xs text-amber-700 dark:text-amber-300">{t("সম্পূর্ণ নিবন্ধন তালিকা আপাতত পাওয়া যাচ্ছে না। সংরক্ষিত শিক্ষার্থী দেখানো হচ্ছে।", "The complete authentication directory is temporarily unavailable. Showing saved student profiles.")}</p>}\n          <form onSubmit={handleSearchSubmit} className="flex gap-2">');

  const admin='tests/adminComplimentaryAccess.test.ts';
  change(admin, '    const allSearchData = (await allSearchRes.json()) as {\n      students: Array<{ uid: string; registeredAt: string | null }>;\n    };', '    const allSearchData = (await allSearchRes.json()) as {\n      students: Array<{ uid: string; registeredAt: string | null; emailVerified: boolean | null }>;\n      authDirectoryPartial: boolean;\n    };\n    assert.equal(allSearchData.authDirectoryPartial, true);\n    assert.equal(allSearchData.students.find(s => s.uid === studentUid)?.emailVerified, null);');
  const d='tests/dashboardFullMockAndPracticeRevisit.test.ts';
  change(d, '// Pure PYQ exams must not appear in the Live Model Test list.', '// Owner-activated full mocks may use PYQ snapshots.');
  change(d, "      false,\n      'Pure PYQ snapshot exams must be excluded'", "      true,\n      'Active published PYQ full mocks must be included'");
  change(d, '// Legacy or inconsistent metadata must also exclude PYQ-only exams.', '// Active published full mocks may use PYQ-only unified snapshots.');
  change(d, "      false,\n      'PYQ-only sourceTypes must be excluded'", "      true,\n      'Active published PYQ-only full mocks must be included'");
  change('tests/phase2Implementation.test.ts', "assert.equal(visibleIds.includes(purePyqMock.id), false, 'Pure PYQ snapshot must stay hidden');", "assert.equal(visibleIds.includes(purePyqMock.id), true, 'Owner-activated PYQ full mock must appear');");

  const p='tests/previousYearPractice.test.ts';
  change(p, 'filters published >= 2012', 'filters published >= 2007');
  change(p, '// Even if a corrupt <2012 row were ever directly in D1 cache, practice routes strictly exclude exam_year < 2012', '// Even if a corrupt pre-2007 row is directly in D1 cache, practice routes strictly exclude it.');
  change(p, "VALUES ('pyq_legacy_2010', 2010, 'sub_cpc', '', 'Legacy 2010', 'Legacy 2010'", "VALUES ('pyq_legacy_2006', 2006, 'sub_cpc', '', 'Legacy 2006', 'Legacy 2006'");
  change(p, '// 1. Metadata endpoint counts only published >= 2012 questions', '// 1. Metadata endpoint counts only published >= 2007 questions');
  change(p, "q.id === 'pyq_legacy_2010'", "q.id === 'pyq_legacy_2006'");
  change(p, '// Invalid pre-2012 year query rejected', '// Invalid pre-2007 year query rejected');
  change(p, 'questions?years=2011', 'questions?years=2006');

  const b='tests/previousYearQuestionBank.test.ts';
  for (const [from,to] of [
    ['(2012 Onward, 7 Subjects, Snapshots)', '(2007 Onward, 7 Subjects, Snapshots)'],
    ['(2012 onward, 2026, dynamic future years 2027+) and strict <2012 rejection', '(2007 onward, 2026, dynamic future years 2027+) and strict <2007 rejection'],
    ['assert.equal(years2026[0], 2012);','assert.equal(years2026[0], 2007);'],
    ['for (let y = 2012;','for (let y = 2007;'],
    ['assert.equal(years2028[0], 2012);','assert.equal(years2028[0], 2007);'],
    ['assert.equal(parseValidExamYear(2011), null);','assert.equal(parseValidExamYear(2007), 2007);\n    assert.equal(parseValidExamYear(2011), 2011);\n    assert.equal(parseValidExamYear(2006), null);'],
    ['assert.equal(MIN_PREVIOUS_EXAM_YEAR, 2012);','assert.equal(MIN_PREVIOUS_EXAM_YEAR, 2007);'],
    ['flags pre-2012/unknown/duplicates','flags pre-2007/unknown/duplicates'],
    ["'2012,CPC,Res Judicata,", "'2007,CPC,Res Judicata,"],
    ['Bar Council 2012,easy','Bar Council 2007,easy'],
    ['2011,CPC,Jurisdiction,২০১১ সালের','2006,CPC,Jurisdiction,২০০৬ সালের'],
    ['// 2011 year + Unknown Law','// 2006 year + Unknown Law'],
    ["res.yearBreakdown['2012']", "res.yearBreakdown['2007']"],
    ['const yr = 2012 + (i % 15);','const yr = 2007 + (i % 15);'],
    ['// 3. Reject year < 2012 and invalid subject ID','// 3. Reject year < 2007 and invalid subject ID'],
    ['examYear: 2011,','examYear: 2006,'],
    ['// 4. Create valid PYQ items (2012 and future 2028)','// 4. Create valid PYQ items (2007 and future 2028)'],
    ['examYear: 2012,','examYear: 2007,'],
    ['assert.equal(createdJson.question.examYear, 2012);','assert.equal(createdJson.question.examYear, 2007);'],
    ['?years=2012&subjectId=sub_cpc','?years=2007&subjectId=sub_cpc'],
    ['examYear: 2012 + (i % 15),','examYear: 2007 + (i % 15),'],
    ['// Add 1 duplicate + 1 invalid (<2012)','// Add 1 duplicate + 1 invalid (<2007)'],
    ['examYear: 2010,','examYear: 2006,']
  ]) change(b,from,to);
  load(b).text=load(b).text.split('pyq_2012_cpc_1').join('pyq_2007_cpc_1');
  change('tests/studentHubAndInlineReadingUi.test.ts', "name + '.tsx', import.meta.url), 'utf8');", "name + '.tsx', import.meta.url), 'utf8').replace(/\\r\\n/g, '\\n');");

  // Validate every precondition before changing anything on disk.
  const changed = [...files].filter(([name,f]) => f.raw.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n') !== f.text);
  for (const [name,f] of changed) {
    fs.writeFileSync(path.join(root,name), f.crlf ? f.text.replace(/\n/g,'\r\n') : f.text, 'utf8');
    console.log('UPDATED', name);
  }
  console.log('DONE: run bun run lint, then bun test --only-failures. No deploy attempted.');
} catch (err) {
  console.error('STOP:', err.message);
  process.exitCode = 1;
}
