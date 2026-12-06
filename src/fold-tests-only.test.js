'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { foldTestsOnlyPieces, isTestsOnly } = require('./fold-tests-only.js');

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
