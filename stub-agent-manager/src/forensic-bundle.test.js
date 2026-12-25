'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { findTaskRecordById } = require('./forensic-bundle.js');

// Fake fs: `files` maps a path to its content. Records every readFileSync so a test can prove a file was never read.
function fakeFs(files) {
  const reads = [];
  return {
    reads,
    existsSync: (f) => Object.prototype.hasOwnProperty.call(files, f),
    readFileSync: (f) => { reads.push(f); return files[f]; },
  };
}

const PIPE = '/pipe';
const fileIn = (state, id) => path.join(PIPE, 'queue', state, `${id}.json`);

// findTaskRecordById requires 'fs' inside its body, so exercise it by swapping in the fake via a module-level stub.
function withFs(fake, fn) {
  const realFs = require('fs');
  const saved = { existsSync: realFs.existsSync, readFileSync: realFs.readFileSync };
  realFs.existsSync = fake.existsSync;
  realFs.readFileSync = fake.readFileSync;
  try { return fn(); } finally {
    realFs.existsSync = saved.existsSync;
    realFs.readFileSync = saved.readFileSync;
  }
}

test('valid JSON in the first existing state is returned parsed', () => {
  const fake = fakeFs({ [fileIn('adhoc', 't-1')]: '{"id":"t-1","status":"pending"}' });
  const r = withFs(fake, () => findTaskRecordById(PIPE, 't-1'));
  assert.deepEqual(r, { id: 't-1', status: 'pending' });
});

test('a corrupt first-found state returns null, warns once with the path, and never reads a later state', () => {
  const fake = fakeFs({
    [fileIn('coordinating', 't-2')]: '{bad',
    [fileIn('adhoc', 't-2')]: '{"id":"t-2"}',
  });
  const warnings = [];
  const savedWarn = console.warn;
  console.warn = (msg) => warnings.push(String(msg));
  let r;
  try {
    r = withFs(fake, () => findTaskRecordById(PIPE, 't-2'));
  } finally {
    console.warn = savedWarn;
  }
  assert.equal(r, null);
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0].includes(fileIn('coordinating', 't-2')), warnings[0]);
  assert.ok(!fake.reads.includes(fileIn('adhoc', 't-2')), 'later-state file must not be read');
});
