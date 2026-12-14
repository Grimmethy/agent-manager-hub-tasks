'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, 'decompose-pass.js'), 'utf8');

// Both split prompts ask for steps that each leave main working (owner 2026-12-13: a split is a chain merged one step at a time).
test('the preliminary and the post-exhaustion split prompts both carry the working-step rule', () => {
  const body = (name) => {
    const from = source.indexOf(`function ${name}(`);
    return source.slice(from, source.indexOf('\n}\n', from));
  };
  assert.match(source, /const WORKING_STEP_RULE = 'The pieces are built and merged into the main branch ONE AT A TIME.*remove the old thing last\.';/);
  for (const name of ['preliminaryPrompt', 'postExhaustionPrompt']) assert.match(body(name), /^ {4}WORKING_STEP_RULE,$/m, name);
});
