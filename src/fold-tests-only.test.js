'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { foldTestsOnlyPieces, foldHub, isTestsOnly, filesOf, IDLE_STATES } = require('./fold-tests-only.js');

function pipeline() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fold-tests-'));
  for (const s of ['adhoc', 'pending', 'blocked', 'needs-clarification', 'coordinating', 'done', 'review']) fs.mkdirSync(path.join(dir, 'queue', s), { recursive: true });
  return dir;
}
function put(dir, state, rec) { fs.writeFileSync(path.join(dir, 'queue', state, `${rec.id}.json`), JSON.stringify(rec)); }
function get(dir, state, id) { const f = path.join(dir, 'queue', state, `${id}.json`); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; }
function piece(id, files, extra = {}) { return { id, title: id, promptContext: { rawText: `Do ${id}.\nFiles: ${files.join(', ')}` }, ...extra }; }
function hub(dir, ids) { put(dir, 'coordinating', { id: 'hub-1', subTasks: ids.map((id) => ({ id })) }); }

test('a code piece followed by a tests-only piece ends as one piece carrying both', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02', 'P-03']);
  put(dir, 'pending', piece('P-01', ['src/a.js']));
  put(dir, 'adhoc', piece('P-02', ['src/a.test.js'], { dependsOn: ['P-01'] }));
  put(dir, 'adhoc', piece('P-03', ['src/b.js'], { dependsOn: ['P-02'] }));
  const r = foldTestsOnlyPieces(dir);
  assert.deepStrictEqual(r.folded.map((f) => [f.tests, f.into]), [['P-02', 'P-01']]);
  const code = get(dir, 'pending', 'P-01');
  assert.match(code.promptContext.rawText, /FOLDED TESTS \(from P-02/);
  assert.match(code.promptContext.rawText, /Do P-02\./);
  assert.match(code.promptContext.rawText, /^Files: src\/a\.js, src\/a\.test\.js$/m);
  assert.strictEqual((code.promptContext.rawText.match(/^Files:/gm) || []).length, 1);
  assert.deepStrictEqual(code.foldedFrom, ['P-02']);
  assert.strictEqual(get(dir, 'adhoc', 'P-02'), null);
  const closed = get(dir, 'done', 'P-02');
  assert.strictEqual(closed.terminalDisposition, 'superseded');
  assert.strictEqual(closed.supersededBy, 'P-01');
  assert.deepStrictEqual(get(dir, 'adhoc', 'P-03').dependsOn, ['P-01']);
});

test('a built or in-flight code piece is never touched and its tests piece stays', () => {
  for (const state of ['done', 'review']) {
    const dir = pipeline();
    hub(dir, ['P-01', 'P-02']);
    put(dir, state, piece('P-01', ['src/a.js']));
    put(dir, 'adhoc', piece('P-02', ['tests/test_a.py']));
    assert.deepStrictEqual(foldTestsOnlyPieces(dir).folded, []);
    assert.ok(get(dir, 'adhoc', 'P-02'));
  }
});

test('a leased code piece is not folded into', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02']);
  put(dir, 'pending', piece('P-01', ['src/a.js'], { leasedTo: 'worker-x' }));
  put(dir, 'adhoc', piece('P-02', ['src/a.test.js']));
  assert.deepStrictEqual(foldTestsOnlyPieces(dir).folded, []);
});

test('running it again changes nothing', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02']);
  put(dir, 'pending', piece('P-01', ['src/a.js']));
  put(dir, 'adhoc', piece('P-02', ['src/a.test.js']));
  foldTestsOnlyPieces(dir);
  const once = get(dir, 'pending', 'P-01').promptContext.rawText;
  assert.deepStrictEqual(foldTestsOnlyPieces(dir).folded, []);
  assert.strictEqual(get(dir, 'pending', 'P-01').promptContext.rawText, once);
});

test('a first piece that is tests-only has nothing before it and stays', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02']);
  put(dir, 'adhoc', piece('P-01', ['src/a.test.js']));
  put(dir, 'pending', piece('P-02', ['src/a.js']));
  assert.deepStrictEqual(foldTestsOnlyPieces(dir).folded, []);
});

test('an existing done record of the same id is never overwritten', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02']);
  put(dir, 'pending', piece('P-01', ['src/a.js']));
  put(dir, 'adhoc', piece('P-02', ['src/a.test.js']));
  put(dir, 'done', { id: 'P-02', status: 'done', mergedAt: 'x' });
  assert.deepStrictEqual(foldTestsOnlyPieces(dir).folded, []);
  assert.strictEqual(get(dir, 'done', 'P-02').mergedAt, 'x');
});

test('a piece with any code file, or with no Files line, is not tests-only', () => {
  assert.strictEqual(isTestsOnly(piece('x', ['src/a.js', 'src/a.test.js'])), false);
  assert.strictEqual(isTestsOnly({ promptContext: { rawText: 'no files line' } }), false);
  assert.strictEqual(isTestsOnly(piece('x', ['python/dashboard/test_x.py'])), true);
  assert.strictEqual(isTestsOnly(piece('x', ['test/foo.js'])), true);
});

test('a tests piece is never folded past a piece that is in flight', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02', 'P-03']);
  put(dir, 'pending', piece('P-01', ['src/a.js']));
  put(dir, 'review', piece('P-02', ['src/b.js']));
  put(dir, 'adhoc', piece('P-03', ['src/b.test.js']));
  assert.deepStrictEqual(foldTestsOnlyPieces(dir).folded, []);
  assert.doesNotMatch(get(dir, 'pending', 'P-01').promptContext.rawText, /FOLDED TESTS/);
});

test('a dependent of a folded tests piece waits for the target it was folded into, not for the tests piece own dependencies', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02', 'P-03']);
  put(dir, 'pending', piece('P-01', ['src/a.js']));
  put(dir, 'adhoc', piece('P-02', ['src/a.test.js'], { dependsOn: ['EXT-9'] }));
  put(dir, 'adhoc', piece('P-03', ['src/b.js'], { dependsOn: ['P-02'] }));
  foldTestsOnlyPieces(dir);
  assert.deepStrictEqual(get(dir, 'adhoc', 'P-03').dependsOn, ['P-01']);
});

test('a dependent keeps its other dependsOn entries with no duplicates after a fold', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02', 'P-03']);
  put(dir, 'pending', piece('P-01', ['src/a.js']));
  put(dir, 'adhoc', piece('P-02', ['src/a.test.js']));
  put(dir, 'done', piece('P-00', ['src/z.js']));
  put(dir, 'adhoc', piece('P-03', ['src/b.js'], { dependsOn: ['P-02', 'P-00', 'P-01'] }));
  foldTestsOnlyPieces(dir);
  assert.deepStrictEqual(get(dir, 'adhoc', 'P-03').dependsOn, ['P-01', 'P-00']);
});

test('foldHub reads each subtask record a bounded number of times, however many folds happen', () => {
  // Counts synchronous reads of queue records while folding a hub. Every subtask after the first is a tests-only piece
  // in adhoc/ (one read per lookup); the bound is one read per subtask per idle state, whatever the hub size.
  function readsFor(n) {
    const dir = pipeline();
    const ids = Array.from({ length: n }, (_, i) => `P-${String(i + 1).padStart(2, '0')}`);
    put(dir, 'pending', piece(ids[0], ['src/a.js']));
    for (const id of ids.slice(1)) put(dir, 'adhoc', piece(id, [`src/${id}.test.js`]));
    let reads = 0;
    const perPath = new Map();
    const fsImpl = Object.assign({}, fs, {
      readFileSync(file, enc) {
        if (String(file).includes(`${path.sep}queue${path.sep}`)) {
          reads++;
          perPath.set(String(file), (perPath.get(String(file)) || 0) + 1);
        }
        return fs.readFileSync(file, enc);
      },
    });
    foldHub(dir, { subTasks: ids.map((id) => ({ id })) }, { fsImpl });
    for (const [f, c] of perPath) assert.ok(c <= 1, `${f} was read ${c} times`);
    return reads;
  }
  for (const n of [2, 10]) {
    const reads = readsFor(n);
    assert.ok(reads <= n * IDLE_STATES.length, `${n} subtasks made ${reads} reads`);
  }
});

test('foldHub returns the same folds for a tests-only piece, a code piece and a missing record', () => {
  const dir = pipeline();
  put(dir, 'pending', piece('P-01', ['src/a.js']));
  put(dir, 'adhoc', piece('P-02', ['src/a.test.js']));
  put(dir, 'adhoc', piece('P-04', ['src/b.js']));
  // P-03 has no record in any idle folder: skipped.
  const folds = foldHub(dir, { subTasks: [{ id: 'P-01' }, { id: 'P-02' }, { id: 'P-03' }, { id: 'P-04' }] });
  assert.deepStrictEqual(folds, [{ tests: 'P-02', into: 'P-01', files: ['src/a.test.js'] }]);
  assert.strictEqual(get(dir, 'adhoc', 'P-04').id, 'P-04');
});

test('a piece that mixes a test file with a code file is not folded, at fold level', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02']);
  put(dir, 'pending', piece('P-01', ['src/a.js']));
  put(dir, 'adhoc', piece('P-02', ['src/a.test.js', 'src/a.js']));
  assert.deepStrictEqual(foldTestsOnlyPieces(dir).folded, []);
  assert.ok(get(dir, 'adhoc', 'P-02'));
  assert.ok(!get(dir, 'pending', 'P-01').promptContext.rawText.includes('FOLDED TESTS'));
});

test('a piece with no Files line is never folded', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02']);
  put(dir, 'pending', piece('P-01', ['src/a.js']));
  put(dir, 'adhoc', { id: 'P-02', title: 'P-02', promptContext: { rawText: 'Do P-02 with no files line.' } });
  assert.deepStrictEqual(foldTestsOnlyPieces(dir).folded, []);
  assert.ok(get(dir, 'adhoc', 'P-02'));
});

test('every test-path family is recognised and near-misses are not', () => {
  for (const f of ['tests/a.js', '__tests__/a.js', 'x/test_x.py', 'x_test.py', 'src/x.spec.ts', 'src/x.test.mjs']) {
    assert.strictEqual(isTestsOnly(piece('x', [f])), true, f);
  }
  for (const f of ['src/latest.js', 'src/contest_data.py']) {
    assert.strictEqual(isTestsOnly(piece('x', [f])), false, f);
  }
});

test('a code piece with a pinned worker is never folded into', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02']);
  put(dir, 'pending', piece('P-01', ['src/a.js'], { pinnedWorker: 'worker-y' }));
  put(dir, 'adhoc', piece('P-02', ['src/a.test.js']));
  assert.deepStrictEqual(foldTestsOnlyPieces(dir).folded, []);
  assert.ok(get(dir, 'adhoc', 'P-02'));
  assert.ok(!get(dir, 'pending', 'P-01').promptContext.rawText.includes('FOLDED TESTS'));
});

test('a tests piece folds into the nearest earlier unbuilt code piece, not the first', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02', 'P-03']);
  put(dir, 'pending', piece('P-01', ['src/a.js']));
  put(dir, 'pending', piece('P-02', ['src/b.js']));
  put(dir, 'adhoc', piece('P-03', ['src/b.test.js']));
  const r = foldTestsOnlyPieces(dir);
  assert.deepStrictEqual(r.folded.map((f) => [f.tests, f.into]), [['P-03', 'P-02']]);
  assert.ok(get(dir, 'pending', 'P-02').promptContext.rawText.includes('FOLDED TESTS (from P-03'));
  assert.ok(!get(dir, 'pending', 'P-01').promptContext.rawText.includes('FOLDED TESTS'));
});

test('a fold records one folded-tests history entry and leaves no temp file behind', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02']);
  put(dir, 'pending', piece('P-01', ['src/a.js']));
  put(dir, 'adhoc', piece('P-02', ['src/a.test.js']));
  foldTestsOnlyPieces(dir);
  const code = get(dir, 'pending', 'P-01');
  const entries = (code.history || []).filter((h) => h.stage === 'folded-tests');
  assert.strictEqual(entries.length, 1);
  assert.ok(entries[0].detail.includes('P-02'));
  assert.ok(code.promptContext.rawText.includes('Files: src/a.js, src/a.test.js'));
  for (const s of ['adhoc', 'pending', 'done', 'coordinating']) {
    for (const f of fs.readdirSync(path.join(dir, 'queue', s))) assert.ok(!f.includes('.tmp-'), `${s}/${f}`);
  }
});

test('a sibling that waited on a folded tests piece depends on what it waited for, once, and keeps its other dependency', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02', 'P-03', 'P-04']);
  put(dir, 'pending', piece('P-01', ['src/a.js']));
  put(dir, 'adhoc', piece('P-02', ['src/a.test.js'], { dependsOn: ['P-01'] }));
  put(dir, 'adhoc', piece('P-03', ['src/b.js'], { dependsOn: ['P-02', 'P-01', 'P-04'] }));
  put(dir, 'pending', piece('P-04', ['src/c.js']));
  assert.deepStrictEqual(foldTestsOnlyPieces(dir).folded.map((f) => f.tests), ['P-02']);
  const sib = get(dir, 'adhoc', 'P-03');
  assert.deepStrictEqual(sib.dependsOn, ['P-01', 'P-04']);
  assert.strictEqual(sib.dependsOn.filter((d) => d === 'P-01').length, 1);
  assert.ok(!sib.dependsOn.includes('P-02'));
  assert.ok((sib.history || []).some((h) => h.stage === 'deps-repointed'));
});

test('a code piece with no Files line gets a Files line made of the tests piece files', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02']);
  put(dir, 'pending', { id: 'P-01', title: 'P-01', promptContext: { rawText: 'Do P-01 with no files line.' } });
  put(dir, 'adhoc', piece('P-02', ['src/a.test.js']));
  assert.deepStrictEqual(foldTestsOnlyPieces(dir).folded.map((f) => [f.tests, f.into]), [['P-02', 'P-01']]);
  const text = get(dir, 'pending', 'P-01').promptContext.rawText;
  assert.ok(text.endsWith('\nFiles: src/a.test.js'), text);
  assert.strictEqual((text.match(/^Files:/gm) || []).length, 1);
});

test('near-miss paths such as src/contest/x.js and src/testing/x.js are not tests-only', () => {
  for (const f of ['src/contest/x.js', 'src/testing/x.js']) {
    assert.strictEqual(isTestsOnly(piece('x', [f])), false, f);
  }
});

test('a tests-only piece with a pinned worker is never folded and stays where it is', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02']);
  put(dir, 'pending', piece('P-01', ['src/a.js']));
  put(dir, 'adhoc', piece('P-02', ['src/a.test.js'], { pinnedWorker: 'worker-z' }));
  assert.deepStrictEqual(foldTestsOnlyPieces(dir).folded, []);
  assert.ok(get(dir, 'adhoc', 'P-02'));
  assert.strictEqual(get(dir, 'done', 'P-02'), null);
  assert.ok(!get(dir, 'pending', 'P-01').promptContext.rawText.includes('FOLDED TESTS'));
});

test('every test-path family named by the task is tests-only', () => {
  assert.strictEqual(isTestsOnly(piece('t1', ['tests/test_a.py', 'src/a.test.js', 'src/a_test.py', 'src/__tests__/x.js'])), true);
});

test('a code file, and a mixed list with a code file, are not tests-only', () => {
  assert.strictEqual(isTestsOnly(piece('c1', ['src/a.js'])), false);
  assert.strictEqual(isTestsOnly(piece('c2', ['src/a.test.js', 'src/a.js'])), false);
});

test('src/mytests/a.js is not tests-only (the path anchor must not match mytests/)', () => {
  assert.strictEqual(isTestsOnly(piece('m1', ['src/mytests/a.js'])), false);
});

test('a piece with no Files line, or an empty Files line, is not tests-only', () => {
  const noFiles = { id: 'n1', promptContext: { rawText: 'Do n1 with no Files line.' } };
  assert.strictEqual(isTestsOnly(noFiles), false);
  assert.deepStrictEqual(filesOf(noFiles), []);
  const empty = piece('e1', []);
  assert.strictEqual(isTestsOnly(empty), false);
  assert.deepStrictEqual(filesOf(empty), []);
});

test('filesOf parses the comma-separated Files line in order', () => {
  assert.deepStrictEqual(filesOf(piece('f1', ['tests/test_a.py', 'src/a.js'])), ['tests/test_a.py', 'src/a.js']);
});

test('a code piece with pinnedWorker is not folded into, and its tests piece stays (own named case)', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02']);
  put(dir, 'pending', piece('P-01', ['src/a.js'], { pinnedWorker: 'worker-y' }));
  put(dir, 'adhoc', piece('P-02', ['src/a.test.js']));
  assert.deepStrictEqual(foldTestsOnlyPieces(dir).folded, []);
  assert.ok(get(dir, 'adhoc', 'P-02'));
  assert.strictEqual(get(dir, 'pending', 'P-01').promptContext.rawText, 'Do P-01.\nFiles: src/a.js');
});

test('a tests piece with pinnedWorker is not folded (source-side idle check)', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02']);
  put(dir, 'pending', piece('P-01', ['src/a.js']));
  put(dir, 'adhoc', piece('P-02', ['src/a.test.js'], { pinnedWorker: 'worker-p' }));
  assert.deepStrictEqual(foldTestsOnlyPieces(dir).folded, []);
  assert.ok(get(dir, 'adhoc', 'P-02'));
  assert.strictEqual(get(dir, 'done', 'P-02'), null);
});

test('a tests piece with leasedTo is not folded', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02']);
  put(dir, 'pending', piece('P-01', ['src/a.js']));
  put(dir, 'adhoc', piece('P-02', ['src/a.test.js'], { leasedTo: 'worker-q' }));
  assert.deepStrictEqual(foldTestsOnlyPieces(dir).folded, []);
  assert.ok(get(dir, 'adhoc', 'P-02'));
  assert.strictEqual(get(dir, 'done', 'P-02'), null);
});

test('a tests piece in blocked is folded (pins blocked in IDLE_STATES)', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02']);
  put(dir, 'pending', piece('P-01', ['src/a.js']));
  put(dir, 'blocked', piece('P-02', ['src/a.test.js']));
  const r = foldTestsOnlyPieces(dir);
  assert.deepStrictEqual(r.folded.map((f) => [f.tests, f.into]), [['P-02', 'P-01']]);
  assert.strictEqual(get(dir, 'blocked', 'P-02'), null);
  assert.strictEqual(get(dir, 'done', 'P-02').supersededBy, 'P-01');
});

test('a tests piece in review is not folded', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02']);
  put(dir, 'pending', piece('P-01', ['src/a.js']));
  put(dir, 'review', piece('P-02', ['src/a.test.js']));
  assert.deepStrictEqual(foldTestsOnlyPieces(dir).folded, []);
  assert.ok(get(dir, 'review', 'P-02'));
  assert.strictEqual(get(dir, 'done', 'P-02'), null);
  assert.strictEqual(get(dir, 'pending', 'P-01').promptContext.rawText, 'Do P-01.\nFiles: src/a.js');
});

test('P-03 folds into the nearest earlier code piece P-02 and P-01 text is byte-for-byte unchanged', () => {
  const dir = pipeline();
  hub(dir, ['P-01', 'P-02', 'P-03']);
  put(dir, 'pending', piece('P-01', ['src/a.js']));
  put(dir, 'pending', piece('P-02', ['src/b.js']));
  put(dir, 'adhoc', piece('P-03', ['src/b.test.js']));
  const r = foldTestsOnlyPieces(dir);
  assert.deepStrictEqual(r.folded.map((f) => [f.tests, f.into]), [['P-03', 'P-02']]);
  assert.strictEqual(get(dir, 'pending', 'P-01').promptContext.rawText, 'Do P-01.\nFiles: src/a.js');
  assert.match(get(dir, 'pending', 'P-02').promptContext.rawText, /FOLDED TESTS \(from P-03/);
});
