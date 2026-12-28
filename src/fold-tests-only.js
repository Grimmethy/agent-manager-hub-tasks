'use strict';

// Fold existing tests-only hub pieces into their code piece (Feature Forge 'feature-work-is-lost-when-hubs-are-retired-...', FF-6/6b).
//
// FF-6 'Never plan a tests-only piece': tests-only pieces were the most common stalled first piece (36 percent). 6a made the planners fold
// tests into the piece they test for NEW hubs; this step does the same for hubs already filed. A piece is tests-only when its 'Files:' line
// (the authoritative scope core's queueSubTasks writes, see piece-files.js) names only test files. It is folded into the nearest EARLIER piece
// of the same hub that is still unbuilt and is not tests-only itself: that piece's text gets the tests piece's text appended and its Files:
// line gets the test files, and the tests piece is closed as superseded (moved to queue/done/ with terminalDisposition 'superseded' and
// supersededBy, which the coordinator counts as finished). Siblings that depended on the tests piece now depend on the piece it was folded into (its target), not on the tests piece's own dependencies.
//
// Only idle, unbuilt records are touched: a piece in adhoc/, pending/, blocked/ or needs-clarification/ with no lease. A piece being drafted,
// reviewed, approved or already built is never changed, and when the earlier code piece is no longer idle the tests piece is left as it is.
// Running it again changes nothing (the folded piece is gone from the live folders). Called once per coordinator sweep, so it runs on the
// sweep's own events and catches up every existing hub the first time.

const fs = require('node:fs');
const path = require('node:path');

const IDLE_STATES = ['adhoc', 'pending', 'blocked', 'needs-clarification'];
const TEST_PATH_RE = /(^|\/)(tests?|__tests__)\/|(^|\/)test_[^/]+\.py$|(^|\/)[^/]+_test\.py$|\.(test|spec)\.[cm]?[jt]sx?$/;
const FILES_LINE_RE = /^Files:[ \t]*(.*)$/m;

function readJson(file, fsImpl) {
  try { return JSON.parse(fsImpl.readFileSync(file, 'utf8')); } catch { return null; }
}

function filesOf(rec) {
  const text = String(((rec && rec.promptContext) || {}).rawText || '');
  const m = text.match(FILES_LINE_RE);
  if (!m) return [];
  return m[1].split(',').map((s) => s.trim()).filter(Boolean);
}

function isTestsOnly(rec) {
  const files = filesOf(rec);
  return files.length > 0 && files.every((f) => TEST_PATH_RE.test(f));
}

function idleRecord(pipelineDir, id, fsImpl) {
  for (const state of IDLE_STATES) {
    const file = path.join(pipelineDir, 'queue', state, `${id}.json`);
    const rec = readJson(file, fsImpl);
    if (rec && !rec.leasedTo && !rec.pinnedWorker) return { rec, state, file };
  }
  return null;
}

function withFiles(text, files) {
  const line = `Files: ${files.join(', ')}`;
  return FILES_LINE_RE.test(text) ? text.replace(FILES_LINE_RE, line) : `${text}\n${line}`;
}

function historyEvent(rec, stage, detail, now) {
  rec.history = Array.isArray(rec.history) ? rec.history : [];
  rec.history.push({ stage, at: new Date(now).toISOString(), detail });
}

function writeJson(file, rec, fsImpl) {
  const tmp = `${file}.tmp-${process.pid}`;
  fsImpl.writeFileSync(tmp, JSON.stringify(rec, null, 2));
  fsImpl.renameSync(tmp, file);
}

// Fold the tests-only pieces of one hub. -> [{ tests, into, files }] for every fold done.
function foldHub(pipelineDir, hub, { fsImpl = fs, now = Date.now() } = {}) {
  const ids = (Array.isArray(hub.subTasks) ? hub.subTasks : []).map((s) => String(s && typeof s === 'object' ? s.id : s || '')).filter(Boolean);
  // Every subtask's idle record is read once, up front, in one batched pass. The loop below and the sibling
  // repoint work from this cache (kept current as folds write and close records), so no file is re-read per iteration.
  // Eager read is acceptable: the loop below reaches every id from 1 to n-1 and the sibling repoint reads every id too,
  // so a lazy lookup would perform the same reads; each id is read exactly once here and never re-read in the loop.
  const cache = new Map(ids.map((id) => [id, idleRecord(pipelineDir, id, fsImpl)]));
  const idle = (id) => cache.get(id) || null;
  const folds = [];
  for (let i = 1; i < ids.length; i++) {
    const t = idle(ids[i]);
    if (!t || !isTestsOnly(t.rec)) continue;
    let target = null;
    let targetId = null;
    for (let k = i - 1; k >= 0; k--) {
      const c = idle(ids[k]);
      if (!c) break;                                   // the nearest earlier piece is built or in flight: leave the tests piece alone
      if (!isTestsOnly(c.rec)) { target = c; targetId = ids[k]; break; }
    }
    if (!target) continue;
    const doneFile = path.join(pipelineDir, 'queue', 'done', `${ids[i]}.json`);
    if (fsImpl.existsSync(doneFile)) continue;         // never overwrite a done record of the same id
    const testFiles = filesOf(t.rec);
    const merged = [...new Set([...filesOf(target.rec), ...testFiles])];
    const tText = String(t.rec.promptContext.rawText || '').replace(FILES_LINE_RE, '').trim();
    target.rec.promptContext.rawText = withFiles(
      `${String(target.rec.promptContext.rawText || '')}\n\nFOLDED TESTS (from ${ids[i]}, a tests-only piece; every piece carries its own tests -- write these tests in THIS piece, with the code they test):\n${tText}`,
      merged,
    );
    target.rec.foldedFrom = [...new Set([...(target.rec.foldedFrom || []), ids[i]])];
    historyEvent(target.rec, 'folded-tests', `tests-only piece ${ids[i]} folded into this piece (FF-6/6b)`, now);
    // Close the tests piece as superseded: moved to done/.
    t.rec.status = 'done';
    t.rec.terminalDisposition = 'superseded';
    t.rec.supersededBy = targetId;
    historyEvent(t.rec, 'superseded', `folded into ${t.rec.supersededBy} (tests-only piece, FF-6/6b)`, now);
    writeJson(target.file, target.rec, fsImpl);
    writeJson(doneFile, t.rec, fsImpl);
    fsImpl.unlinkSync(t.file);
    cache.set(ids[i], null);   // the tests piece is closed: no longer an idle record
    // Siblings that waited for the tests piece now wait for the piece it was folded into (the target), which carries its text and files.
    for (const sid of ids) {
      const s = idle(sid);
      if (!s || !Array.isArray(s.rec.dependsOn) || !s.rec.dependsOn.includes(ids[i])) continue;
      s.rec.dependsOn = [...new Set(s.rec.dependsOn.flatMap((d) => (d === ids[i] ? [targetId] : [d])))];
      historyEvent(s.rec, 'deps-repointed', `dependency ${ids[i]} was folded into ${t.rec.supersededBy}`, now);
      writeJson(s.file, s.rec, fsImpl);
    }
    folds.push({ tests: ids[i], into: t.rec.supersededBy, files: testFiles });
  }
  return folds;
}

// Every coordinating hub of one pipeline. -> { hubs, folded: [{ hub, tests, into, files }] }
function foldTestsOnlyPieces(pipelineDir, { fsImpl = fs, now = Date.now() } = {}) {
  const coordDir = path.join(pipelineDir, 'queue', 'coordinating');
  let names = [];
  try { names = fsImpl.readdirSync(coordDir).filter((f) => f.endsWith('.json')); } catch { return { hubs: 0, folded: [] }; }
  const folded = [];
  for (const name of names) {
    const hub = readJson(path.join(coordDir, name), fsImpl);
    if (!hub) continue;
    for (const f of foldHub(pipelineDir, hub, { fsImpl, now })) folded.push({ hub: name.replace(/\.json$/, ''), ...f });
  }
  return { hubs: names.length, folded };
}

module.exports = { foldTestsOnlyPieces, foldHub, isTestsOnly, filesOf, TEST_PATH_RE, IDLE_STATES };
