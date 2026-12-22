'use strict';

// The preliminary split is told that review judges coverage, is given the acceptance lines by number, and its answer's `covers` reaches
// agent-manager's split-covers gate (src/decompose-pass.js, coverageAsk / attachCovers).

const test = require('node:test');
const assert = require('node:assert/strict');

const { runDecomposePass, preliminaryPrompt, COVERAGE_RULE } = require('./decompose-pass.js');
const { uncoveredBlockReason } = require('agent-manager/src/split-covers.js');

const PLAN = [
  '1. Add the module.',
  '2. Wire it in.',
  '',
  'CRITERIA:',
  '- node --test src/thing.test.js passes',
  '- the dashboard row shows the count at 375 px',
  '- the stored records are swept once',
].join('\n');

const task = () => ({ title: 'thing', source: 'manual', promptContext: { rawText: 'Add the thing and show it.' }, planResponse: PLAN });

const answer = (covers) => JSON.stringify({
  one_pass: false,
  subtasks: covers.map((c, i) => ({ title: `piece ${i + 1}`, rawText: `do part ${i + 1}`, ...(c === null ? {} : { covers: c }) })),
});

async function split(response, t = task()) {
  return runDecomposePass(t, { call: async () => ({ response }), impactGrep: null, repoHas: () => true, crossHubContext: null });
}

test('the preliminary prompt states the coverage rule and numbers the acceptance lines', () => {
  const prompt = preliminaryPrompt(task());
  assert.ok(prompt.includes(COVERAGE_RULE));
  assert.match(prompt, /^1\. node --test src\/thing\.test\.js passes$/m);
  assert.match(prompt, /^3\. the stored records are swept once$/m);
  assert.match(prompt, /Add "covers": \[/);
});

test('a task with no acceptance lines is told the rule and asked for no covers', () => {
  const prompt = preliminaryPrompt({ title: 'thing', promptContext: { rawText: 'x' }, planResponse: '1. do it' });
  assert.ok(prompt.includes(COVERAGE_RULE));
  assert.doesNotMatch(prompt, /"covers"/);
  assert.doesNotMatch(prompt, /acceptance lines of the task, numbered/);
});

test('covers is kept per piece, as sorted distinct positive line numbers', async () => {
  const out = await split(answer([[3, 1, 1, 0, -2, '2', 2.5], null]));
  assert.deepEqual(out.subTasks[0].covers, [1, 3]);
  assert.equal('covers' in out.subTasks[1], false);
});

test('a line no piece covers is caught by the split-covers gate', async () => {
  const t = task();
  const out = await split(answer([[1], [2]]), t);
  const reason = uncoveredBlockReason({ ...t, adhocResolution: 'decompose', subTaskProposals: out.subTasks });
  assert.match(reason, /split-covers/);
  assert.match(reason, /3\. the stored records are swept once/);
});

test('a split that covers every line passes the gate', async () => {
  const t = task();
  const out = await split(answer([[1, 2], [3]]), t);
  assert.equal(uncoveredBlockReason({ ...t, adhocResolution: 'decompose', subTaskProposals: out.subTasks }), null);
});
