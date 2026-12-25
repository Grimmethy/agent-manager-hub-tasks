'use strict';

function findTaskRecordById(pipelineDir, taskId) {
  const fs = require('fs');
  const path = require('path');
  const states = ['coordinating', 'adhoc', 'blocked', 'needs-clarification', 'done', 'review', 'approved', 'awaiting-confirm'];
  // The first state that holds <taskId>.json in this order decides the result. If that file is corrupt, the
  // catch below returns null from the whole function, so later states are not searched (owner decision pending).
  for (const state of states) {
    const file = path.join(pipelineDir, 'queue', state, `${taskId}.json`);
    if (fs.existsSync(file)) {
      try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch (err) {
        console.warn(`forensic-bundle: ${file} is unreadable or malformed; returning null, search stops here: ${err.message}`);
        return null;
      }
    }
  }
  return null;
}

module.exports = { findTaskRecordById };
