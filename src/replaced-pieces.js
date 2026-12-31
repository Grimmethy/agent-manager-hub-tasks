'use strict';

// A hub piece retired as "replaced by X" (or "re-filed as X") is not finished until X is. The archived record reads 'abandoned', which counts as
// finished, so the hub closed and released whatever waited on it while the replacement was unbuilt (2026-12-30, HUB0002: retiring piece HUB0008-01
// would have released the fix stage before the module existed). So X is listed in the hub, right after the piece it replaces; where the reason names
// something that cannot be listed (no record, or a record in another project) the old piece stays open instead.

const fs = require('node:fs');
const path = require('node:path');

const TOKEN = '(?:(?:adhoc-|HUB\\d{3,}-\\d{2}-)[A-Za-z0-9-]+|(?:\\.\\.\\.-?)?\\d{13})';
const PHRASE = new RegExp(`(?:replaced by|re-filed as)\\s+(${TOKEN}(?:\\s*(?:,|\\band\\b|\\+)\\s*${TOKEN})*)`, 'gi');
const EACH = new RegExp(TOKEN, 'g');
const STATES = ['adhoc', 'derived', 'pending', 'review', 'approved', 'blocked', 'needs-clarification', 'awaiting-confirm', 'coordinating', 'done', 'done/_archived_no_action'];

// The task ids (or bare 13-digit serials) the reason names as the replacement. [] when it names none: "replaced by what exists" is a plain give-up.
function replacementTokens(reason) {
  const out = [];
  for (const m of String(reason || '').matchAll(PHRASE)) {
    for (const token of m[1].match(EACH)) {
      const clean = token.replace(/^\.\.\.-?/, '');
      if (!out.includes(clean)) out.push(clean);
    }
  }
  return out;
}

const matches = (id, token) => (/^\d{13}$/.test(token) ? new RegExp(`-${token}(-\\d+)?$`).test(id) : id === token);

// Is `id` a replacement the archived record `rec` names?
const isReplacedBy = (rec, id) => Boolean(rec && rec.state === 'archived_no_action'
  && replacementTokens(rec.task && rec.task.manualArchive && rec.task.manualArchive.reason).some((t) => matches(id, t)));

function recordIds(queueDir) {
  const dirs = STATES.map((s) => path.join(queueDir, s));
  for (const [root, sub] of [['drafting', ''], ['done', '_archived']]) {
    try { for (const name of fs.readdirSync(path.join(queueDir, root, sub))) dirs.push(path.join(queueDir, root, sub, name)); } catch { /* none */ }
  }
  const ids = [];
  for (const dir of dirs) {
    try { for (const f of fs.readdirSync(dir)) if (f.endsWith('.json')) ids.push(f.slice(0, -5)); } catch { /* no such folder */ }
  }
  return ids;
}

// Adds each named replacement to parent.subTasks after the piece it replaces (a replacement of a replacement follows in the same pass).
// find(id) -> { state, task } | null. -> { added: [{id, replaces}], unlisted: Map<oldId, [token]> }
function listReplacements(parent, queueDir, find) {
  const added = [];
  const unlisted = new Map();
  let ids = null;
  const subs = parent.subTasks;
  for (let i = 0; i < subs.length; i += 1) {
    const st = subs[i];
    const rec = st && st.id ? find(st.id) : null;
    if (!rec || rec.state !== 'archived_no_action') continue;
    let at = i + 1;
    for (const token of replacementTokens(rec.task && rec.task.manualArchive && rec.task.manualArchive.reason)) {
      if (subs.some((s) => s && s.id !== st.id && matches(s.id, token))) continue;
      if (!ids) ids = recordIds(queueDir);
      const found = [...new Set(ids.filter((id) => id !== st.id && matches(id, token)))];
      const next = found.length === 1 ? find(found[0]) : null;
      if (!next) { unlisted.set(st.id, [...(unlisted.get(st.id) || []), token]); continue; }
      subs.splice(at, 0, { id: found[0], title: (next.task && next.task.title) || found[0], status: 'pending' });
      at += 1;
      added.push({ id: found[0], replaces: st.id });
    }
  }
  return { added, unlisted };
}

module.exports = { replacementTokens, listReplacements, isReplacedBy };
