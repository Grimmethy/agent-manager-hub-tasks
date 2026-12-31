'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.AGENT_MANAGER_REPO_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'replaced-pieces-'));
process.env.AGENT_MANAGER_PIPELINE_DIR = process.env.AGENT_MANAGER_REPO_ROOT;

const { replacementTokens } = require('./replaced-pieces.js');
const { coordinatorSweep } = require('./coordinator-sweep.js');

const OLD = 'HUB0008-01-module';
const NEW = 'adhoc-module-again-1798668290573';

function scenario(reason, withReplacement) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'replaced-pieces-q-'));
  const write = (state, rec) => {
    fs.mkdirSync(path.join(dir, 'queue', state), { recursive: true });
    fs.writeFileSync(path.join(dir, 'queue', state, `${rec.id}.json`), JSON.stringify(rec));
  };
  write('coordinating', { id: 'hub', history: [], subTasks: [{ id: OLD, status: 'needs-clarification' }] });
  write('done/_archived_no_action', { id: OLD, terminalDisposition: 'abandoned', manualArchive: { reason }, history: [] });
  if (withReplacement) write('pending', { id: NEW, title: 'module again', history: [] });
  return dir;
}
async function sweep(dir) {
  const quiet = () => ({ ok: true, skipped: true });
  await coordinatorSweep({ pipelineDir: dir, repoRoot: process.env.AGENT_MANAGER_REPO_ROOT, runGate: quiet, runWiring: quiet, runAutoMerge: () => null });
  const done = path.join(dir, 'queue', 'done', 'hub.json');
  const closed = fs.existsSync(done);
  const hub = JSON.parse(fs.readFileSync(closed ? done : path.join(dir, 'queue', 'coordinating', 'hub.json'), 'utf8'));
  return { closed, pieces: hub.subTasks.map((s) => `${s.id}=${s.status}`) };
}

test('replacementTokens reads ids and short serials, and ignores prose', () => {
  assert.deepEqual(replacementTokens(`replaced by ${NEW} (second try)`), [NEW]);
  assert.deepEqual(replacementTokens('replaced by ...-1798656118607: the chain lost the patch'), ['1798656118607']);
  assert.deepEqual(replacementTokens('replaced by what exists: apply-task.js refuses it'), []);
});

test('a replaced piece: its replacement is listed and the hub stays open', async () => {
  const out = await sweep(scenario(`replaced by ${NEW}`, true));
  assert.equal(out.closed, false);
  assert.deepEqual(out.pieces, [`${OLD}=abandoned`, `${NEW}=in-progress`]);
});

test('a second sweep does not list the replacement twice', async () => {
  const dir = scenario('replaced by 1798668290573', true);
  await sweep(dir);
  assert.equal((await sweep(dir)).pieces.length, 2);
});

test('a named replacement with no record holds the old piece open', async () => {
  const out = await sweep(scenario(`replaced by ${NEW}`, false));
  assert.equal(out.closed, false);
  assert.deepEqual(out.pieces, [`${OLD}=replaced-missing`]);
});

test('a piece archived with no replacement named still closes its hub', async () => {
  const out = await sweep(scenario('not needed any more', false));
  assert.equal(out.closed, true);
});

test('a replacement put onto the hub chain does not wait on the piece it replaces', async () => {
  const dir = scenario(`replaced by ${NEW}`, true);
  const put = (state, rec) => {
    fs.mkdirSync(path.join(dir, 'queue', state), { recursive: true });
    fs.writeFileSync(path.join(dir, 'queue', state, `${rec.id}.json`), JSON.stringify(rec));
  };
  const branch = 'agent/adhoc-hub';
  put('coordinating', { id: 'hub', history: [], subTasks: [{ id: 'p1', status: 'pending' }, { id: OLD, status: 'pending' }] });
  put('done', { id: 'p1', stacked: { branch, seq: 1, total: 2 }, history: [] });
  await sweep(dir);
  const rec = JSON.parse(fs.readFileSync(path.join(dir, 'queue', 'pending', `${NEW}.json`), 'utf8'));
  assert.deepEqual(rec.dependsOn, ['p1']);
  const hub = JSON.parse(fs.readFileSync(path.join(dir, 'queue', 'coordinating', 'hub.json'), 'utf8'));
  assert.equal(hub.blockedReason, undefined);
});
