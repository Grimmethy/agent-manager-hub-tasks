'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { findChildRecord, LIVE_STATES } = require('./child-record.js');

const pipeline = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'child-record-'));
  for (const s of ['pending', 'adhoc', 'done']) fs.mkdirSync(path.join(dir, 'queue', s), { recursive: true });
  return dir;
};
const put = (dir, state, task) => fs.writeFileSync(path.join(dir, 'queue', state, `${task.id}.json`), JSON.stringify(task));
// core's findTaskRecordById answers the first queue state in this order; the stand-in answers the state given by `order`.
const finder = (order) => (dir, id) => {
  for (const state of order) {
    const file = path.join(dir, 'queue', state, `${id}.json`);
    if (fs.existsSync(file)) return { task: JSON.parse(fs.readFileSync(file, 'utf8')), state, file };
  }
  return null;
};
// readJson is private to child-record.js; load a copy of that module with readJson exported, in a sandbox, so its return values can be tested directly.
const loadReadJson = () => {
  const src = fs.readFileSync(path.join(__dirname, 'child-record.js'), 'utf8') + '\nmodule.exports.readJson = readJson;';
  const mod = { exports: {} };
  vm.runInNewContext(src, { module: mod, exports: mod.exports, require, console, __dirname, __filename }, { filename: 'child-record.js' });
  return mod.exports.readJson;
};

test('an applied copy in done/ wins over the same id still waiting in a live queue (a hand-carried piece leaves its original behind)', () => {
  for (const live of ['pending', 'adhoc']) {
    const dir = pipeline();
    put(dir, live, { id: 'p-1', status: 'pending' });
    put(dir, 'done', { id: 'p-1', status: 'done', branch: 'agent/hub' });
    const r = findChildRecord(dir, 'p-1', finder([live, 'done']));
    assert.equal(r.state, 'done', live);
    assert.equal(r.task.branch, 'agent/hub');
    assert.equal(r.file, path.join(dir, 'queue', 'done', 'p-1.json'));
  }
});

test('every other case is exactly what the finder answers: no done copy, a done copy that is not done, a different id inside, an unreadable file, or no record at all', () => {
  const dir = pipeline();
  const find = finder(['pending', 'adhoc', 'done']);
  put(dir, 'pending', { id: 'only-live', status: 'pending' });
  assert.equal(findChildRecord(dir, 'only-live', find).state, 'pending');
  put(dir, 'pending', { id: 'half', status: 'pending' });
  put(dir, 'done', { id: 'half', status: 'blocked' });
  assert.equal(findChildRecord(dir, 'half', find).state, 'pending');
  put(dir, 'pending', { id: 'wrong-id', status: 'pending' });
  put(dir, 'done', { id: 'someone-else', status: 'done' });
  fs.renameSync(path.join(dir, 'queue', 'done', 'someone-else.json'), path.join(dir, 'queue', 'done', 'wrong-id.json'));
  assert.equal(findChildRecord(dir, 'wrong-id', find).state, 'pending');
  put(dir, 'pending', { id: 'broken', status: 'pending' });
  fs.writeFileSync(path.join(dir, 'queue', 'done', 'broken.json'), '{not json');
  assert.equal(findChildRecord(dir, 'broken', find).state, 'pending');
  assert.equal(findChildRecord(dir, 'nothing', find), null);
});

test('a record the finder already found in done, or anywhere that is not a live queue, is returned unchanged and done/ is not read', () => {
  const dir = pipeline();
  put(dir, 'done', { id: 'd-1', status: 'done' });
  const seen = [];
  const spy = { readFileSync: (f, e) => { seen.push(f); return fs.readFileSync(f, e); } };
  const r = findChildRecord(dir, 'd-1', finder(['done']), spy);
  assert.equal(r.state, 'done');
  assert.deepEqual(seen, [], 'no second read when the finder already answered done');
  const archived = { task: { id: 'a' }, state: 'archived', file: '/x' };
  assert.equal(findChildRecord(dir, 'a', () => archived), archived);
  assert.equal(findChildRecord(dir, 'a', () => null), null);
});

test('LIVE_STATES lists the queue states a hub piece can wait in, and never done or an archive', () => {
  for (const s of ['pending', 'adhoc', 'approved', 'review', 'blocked', 'needs-clarification', 'awaiting-confirm']) assert.ok(LIVE_STATES.includes(s), s);
  for (const s of ['done', 'archived', 'archived_no_action', 'drafting']) assert.ok(!LIVE_STATES.includes(s), s);
});

test('a malformed done copy warns once with the exact parse error and falls back to the live record; a missing done copy stays silent', () => {
  const dir = pipeline();
  put(dir, 'pending', { id: 'w-1', status: 'pending' });
  const badFile = path.join(dir, 'queue', 'done', 'w-1.json');
  fs.writeFileSync(badFile, '{not json');
  let parseMsg;
  try { JSON.parse('{not json'); } catch (e) { parseMsg = e.message; }
  const warnings = [];
  const savedWarn = console.warn;
  console.warn = (m) => warnings.push(String(m));
  try {
    assert.equal(findChildRecord(dir, 'w-1', finder(['pending', 'done'])).state, 'pending');
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0], `child-record: treating unreadable record ${badFile} as absent: ${parseMsg}`);
    warnings.length = 0;
    put(dir, 'pending', { id: 'x-1', status: 'pending' });
    assert.equal(findChildRecord(dir, 'x-1', finder(['pending'])).state, 'pending');
    assert.equal(warnings.length, 0, 'a missing done copy must not warn');
  } finally {
    console.warn = savedWarn;
  }
});

test('readJson answers null for any unreadable file (silent for ENOENT, one warning otherwise), never a stand-in value', () => {
  const readJson = loadReadJson();
  const warnings = [];
  const savedWarn = console.warn;
  console.warn = (m) => warnings.push(String(m));
  try {
    const enoent = { readFileSync: () => { const e = new Error('gone'); e.code = 'ENOENT'; throw e; } };
    assert.strictEqual(readJson('/missing.json', enoent), null);
    assert.equal(warnings.length, 0, 'ENOENT must stay silent');
    const denied = { readFileSync: () => { const e = new Error('denied'); e.code = 'EACCES'; throw e; } };
    assert.strictEqual(readJson('/locked.json', denied), null);
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0], 'child-record: treating unreadable record /locked.json as absent: denied');
    const good = { readFileSync: () => '{"id":"r-1"}' };
    assert.equal(JSON.stringify(readJson('/ok.json', good)), '{"id":"r-1"}');
  } finally {
    console.warn = savedWarn;
  }
});
