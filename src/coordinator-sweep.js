'use strict';

// Moved from agent-manager core (S5e of the hub-tasks extraction, 2026-09-25). Invoked
// directly by scripts/queue-watcher.sh as its own `node <file>.js` process (resolved by
// name via resolve_plugin_root, S5a) -- same discipline hygiene's sweep scripts already
// use. hub-serial.js, hub-status-grounding.js, and apply-adhoc-diff.js's queueSubTasks all
// stay in core -- each has a core-side caller that isn't moving (apply-adhoc-diff.js /
// hub-apply-routing.js; local-draft.js / local-agentic-write-draft.js; task-sources.js,
// respectively), so moving them would break the one-way plugin-depends-on-core rule.
// hub-rename.js, hub-restack.js, decompose-auto-merge.js, decompose-integration-gate.js
// moved here too -- each had no core-side caller. wire-decomposed-blueprints.js briefly
// moved here too, then moved BACK to core the same day: agent-manager-hygiene's
// decompose-flask-blueprint.js (moved there in S4a) also needs it -- a cross-plugin
// dependency neither plugin should have on the other -- so it reaches back into core the
// normal way instead.
//
// Coordinator sweep (2026-09-02). A RESOLUTION: decompose parent no longer goes to done/
// and is forgotten -- applyAdhocDiff routes it to queue/coordinating/ with a `subTasks`
// checklist, and its children flow through the normal adhoc pipeline. This sweep runs on
// the queue-watchdog tick: for each coordinating parent it re-derives every child's real
// state, writes the checklist + progress back onto the parent, and once every child has
// reached a terminal-good state (done / merged / gone) it moves the parent to done/.
//
// Cheap by construction -- one readdirSync of a small dir plus a bounded findTaskRecordById
// per child -- so it runs unconditionally every tick (no --check-due gate). Best-effort per
// file: a malformed parent JSON is skipped, never fatal, same discipline as
// reject-retry-check.js / blocked-drain.js.

const fs = require('fs');
const path = require('path');
const { getConfig, ensureRegistered } = require('agent-manager/src/config.js');
const { findTaskRecordById } = require('agent-manager/src/forensic-bundle.js');
const { findChildRecord } = require('./child-record.js');
const { listReplacements } = require('./replaced-pieces.js');
const { appendHistoryEvent } = require('agent-manager/src/task-history.js');
const { runIntegrationGate, realExec } = require('./decompose-integration-gate.js');
const { wireDecomposedBlueprints } = require('agent-manager/src/wire-decomposed-blueprints.js');
const { taskCommitOnMain, STABLE_TERMINAL_STAGES } = require('agent-manager/src/task-disposition.js');
const { autoMergeVerifiedMoveChild, isMechanicalMoveChild } = require('./decompose-auto-merge.js');
const { ungatedMainPushAllowed } = require('agent-manager/src/lib/main-push-policy.js');
const { hubHasUnmergedEarlierSibling } = require('agent-manager/src/hub-priority.js');
const { restackHubChain } = require('./hub-restack.js');
const { assignMissingHubSerials, retitleHubMembers } = require('agent-manager/src/hub-serial.js');
const { repairStaleHubRefs } = require('./hub-rename.js');
const { applyCarryHold } = require('./carry-hold.js');
const { foldTestsOnlyPieces } = require('./fold-tests-only.js');

// S4a of the hub-tasks extraction (2026-09-24): populate the registry with this repo's
// built-ins AND any AGENT_MANAGER_REGISTER_PATH plugin sources (agent-manager-hygiene)
// BEFORE isMechanicalMoveChild/decompose-review-registry's dispatch ever runs -- this
// sweep runs as its own one-shot `node coordinator-sweep.js` process (queue-watcher.sh),
// so a plugin's registerMechanicalMoveKind/registerDeterministicReview call (once the
// file-decompose family moves to hygiene) only reaches THIS process if something loads
// the plugin here. Matches apply-task.js / review-task.js, which already call this at
// load for the exact same reason. Confirmed live 2026-09-24: this sweep had never called
// it at all -- harmless today (mechanical-move-registry.js/decompose-review-registry.js
// are populated by requires still inside THIS repo), but would have silently made every
// mechanical-move-kind / deterministic-review lookup here always miss once those
// registrations move to a plugin.
ensureRegistered();

// On by default (2026-09-09, after a shakeout release as opt-in): the sweep merges a
// verified mechanical move child's branch to main itself, instead of a human clicking
// merge once per move. Only ever a `script-extract` / `one-pass-decompose` child that
// still merges clean AND passes the integration gate -- see decompose-auto-merge.js.
// Kill switch: AGENT_MANAGER_COORDINATOR_AUTO_MERGE_MOVES=false.
// 2026-09-19: also requires the ungated-main-push opt-in (lib/main-push-policy.js) -- an unattended
// merge+push to main is exactly what must not happen without a human gate, so a verified move now
// waits as `pending-merge` for a click like every other branch.
function autoMergeEnabled() {
  return ungatedMainPushAllowed() && process.env.AGENT_MANAGER_COORDINATOR_AUTO_MERGE_MOVES !== 'false';
}

// Enforce the terminalDisposition invariant on a task record before it is persisted:
// when `terminalDisposition` has been set to something other than 'merged' (e.g. 'noop',
// 'dismissed', 'filed' -- see apply-task.js / classifyChildStatus), any stale
// mergedAt / mergedAtSource / autoMergeCommit fields on the SAME record must go,
// otherwise downstream consumers (dashboards, human inspection) keep seeing a record
// that claims both "merged" and "not-merged". terminalDisposition is the later,
// authoritative correction (2026-09-14, hand-corrected live 3 times: a manual
// disposition correction away from 'merged' did not always clear the merge fields too).
function sanitizeTaskDisposition(task) {
  if (task && task.terminalDisposition && task.terminalDisposition !== 'merged') {
    delete task.mergedAt;
    delete task.mergedAtSource;
    delete task.autoMergeCommit;
  }
  return task;
}

const writeChildDone = (pipelineDir, task) => {
  sanitizeTaskDisposition(task); // clear stale merge fields before any persistence
  try {
    const doneFile = path.join(pipelineDir, 'queue', 'done', `${task.id}.json`);
    if (fs.existsSync(doneFile)) fs.writeFileSync(doneFile, JSON.stringify(task, null, 2));
  } catch { /* best-effort */ }
};

// A non-stacked decompose hub ([[hub-task-integration]]) must not complete until every
// move child is actually MERGED to main, not merely `done` on its own agent/<id> branch --
// otherwise the hub's mergedAt stamp lies and the dependent feature task unblocks against a
// main that doesn't have the split yet. Nothing else reconciles these children (they carry
// no dependsOn). Two mechanisms here, tried in order per `done`-not-`merged` child:
//   1. auto-merge (on by default): if the child is a verified mechanical move and its branch still
//      merges clean + the integration gate passes, merge it to origin/<main> now. A
//      conflict or gate failure is terminal for the machine -- stamp coordinatorBlocked
//      and leave it for a human (and remember, so the expensive gate is not re-run every
//      tick). Transient failures (branch not fetched yet, gate errored, push race) just
//      fall through and retry next tick.
//   2. trailer reconcile (always, unless disabled): grep origin/<main> for the child's
//      `Task: <id>` commit trailer -- catches a human merge, or a merge from a prior run.
// Memoised per process; env-gated.
const _childMergeConfirmed = new Set();
const _autoMergeGaveUp = new Set(); // child id -> conflict/gate-failed this process; don't re-attempt
function reconcileDecomposeChildMerges(pipelineDir, repoRoot, subTasks, recById, parent, runAutoMerge = autoMergeVerifiedMoveChild) {
  const trailerDisabled = process.env.AGENT_MANAGER_COORDINATOR_RECONCILE_CHILD_MERGE === 'false';
  const autoMerge = autoMergeEnabled();
  if (trailerDisabled && !autoMerge) return;
  let mainBranch;
  try { ({ mainBranch } = require('agent-manager/src/git-runner.js').createRealGitRunner(repoRoot)); } catch { return; }
  const git = (root, args) => {
    try { return require('child_process').execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15_000 }).trim(); }
    catch { return ''; }
  };
  for (const st of subTasks) {
    if (!st || !st.id || st.status !== 'done') continue; // only `done`-not-`merged`
    const rec = recById.get(st.id);
    if (!rec || !rec.task || rec.task.mergedAt || rec.state !== 'done') continue;

    // 1. Auto-merge a verified mechanical move (opt-in).
    if (autoMerge && !_childMergeConfirmed.has(st.id) && !_autoMergeGaveUp.has(st.id)
        && !rec.task.autoMergeBlocked && isMechanicalMoveChild(rec.task)) {
      const r = runAutoMerge({ repoRoot, childId: st.id, childTask: rec.task, mainBranch, pipelineDir });
      if (r.merged) {
        _childMergeConfirmed.add(st.id);
        rec.task.mergedAt = new Date().toISOString();
        rec.task.mergedAtSource = 'coordinator-auto-merge-verified-move';
        if (r.mergeCommit) rec.task.autoMergeCommit = r.mergeCommit;
        writeChildDone(pipelineDir, rec.task);
        st.status = 'merged';
        if (parent) appendHistoryEvent(parent, 'advisory', `auto-merged verified mechanical move ${st.id}${r.mergeCommit ? ` (${r.mergeCommit.slice(0, 9)})` : ''}`);
        continue;
      }
      if (r.reason === 'conflict' || r.reason === 'gate-failed') {
        // Terminal for the machine. Persist the reason on the child so findStuckChildren
        // surfaces it through the same coordinatorBlocked / escalation / dashboard path a
        // stuck child uses -- and so the expensive gate is not re-run every tick (also
        // guarded per-process by _autoMergeGaveUp). Cleared when the child finally merges
        // (the trailer branch below deletes it).
        _autoMergeGaveUp.add(st.id);
        rec.task.autoMergeBlocked = {
          reason: r.reason,
          at: new Date().toISOString(),
          ...(r.conflictFiles && r.conflictFiles.length ? { conflictFiles: r.conflictFiles } : {}),
        };
        writeChildDone(pipelineDir, rec.task);
        // fall through to the trailer check in case a human has since merged it
      }
      // transient (no-branch / gate-errored / push-race / setup-failed): fall through, retry next tick
    }

    // 2. Trailer reconcile.
    if (trailerDisabled) continue;
    if (!_childMergeConfirmed.has(st.id) && !taskCommitOnMain(git, repoRoot, mainBranch, st.id)) continue;
    _childMergeConfirmed.add(st.id);
    rec.task.mergedAt = new Date().toISOString();
    rec.task.mergedAtSource = rec.task.mergedAtSource || 'coordinator-sweep-decompose-child-trailer';
    if (rec.task.autoMergeBlocked) delete rec.task.autoMergeBlocked; // a human resolved it
    writeChildDone(pipelineDir, rec.task);
    st.status = 'merged';
  }
}

// findTaskRecordById state -> the status shown on the parent's checklist.
function classifyChildStatus(rec) {
  if (!rec) return 'gone'; // not found anywhere -- completed and aged out, or hand-removed
  const state = rec.state;
  const task = rec.task || {};
  const merged = task.mergedAt;
  if (state === 'done' || state === 'archived') {
    // terminalDisposition wins whenever it is explicitly set to something other than
    // 'merged' -- it is the later, authoritative correction (a human or the reconcile
    // sweep discovering the branch was actually deleted before merge, dismissed, etc.),
    // while mergedAt is just a timestamp stamped once and easy to leave stale behind it.
    // 2026-09-14, hand-corrected live 3 separate times this session: a manual disposition
    // correction away from 'merged' did not always also clear mergedAt/mergeCommit on the
    // SAME record, and checking mergedAt truthiness first (the previous behavior here)
    // kept reporting 'merged' on the parent's checklist forever regardless of what
    // terminalDisposition said. One shared rule now covers both 'done' and 'archived':
    // a done-archive.js month-bucket move is unconditional housekeeping ("archived ==
    // shipped" was only ever true for the common case) and a plain 'done' record can
    // carry the exact same stale-mergedAt shape, so there is no reason for the two
    // states to disagree on precedence.
    const disp = task.terminalDisposition;
    if (disp && disp !== 'merged') return disp;
    if (merged) return 'merged';
    // 2026-10-24, HUB0004: a piece built on the parent's stacked branch is `done` (code
    // committed) but not yet merged -- report 'pending-merge' so the hub's checklist shows
    // real progress and hub-priority.js does not block later pieces behind it. Without this,
    // a stacked hub's pieces would read 'done' forever until the whole branch merged, making
    // the hub appear complete prematurely and preventing dependent work from unblocking.
    if (state === 'done' && task.stacked && task.stacked.branch) return 'pending-merge';
    return state === 'done' ? 'done' : 'merged'; // 'archived' + no disposition (pre-terminalDisposition-tracking record) falls back to the old default
  }
  if (state === 'archived_no_action') return 'abandoned';
  if (state === 'blocked' || state === 'needs-clarification' || state === 'awaiting-confirm') return state;
  // A NESTED hub (queue/coordinating/) whose every piece is finished -- merged, or built on the shared stacked branch and waiting for a merge -- is itself
  // 'pending-merge' for the hub above it (2026-10-23, chat plugin HUB0003: its first piece became sub-hub HUB0004 with all three pieces built on the parent's
  // stacked branch; reported 'in-progress' for ever, so hub-priority.js held pieces 2-5 behind it, a deadlock no merge could clear because the sub-hub's pieces
  // merge only with the whole branch). A sub-hub with any piece still open, or no pieces, stays 'in-progress'.
  if (state === 'coordinating') {
    const subs = Array.isArray(task.subTasks) ? task.subTasks : [];
    if (subs.length > 0 && subs.every((sub) => sub && typeof sub.status === 'string' && (TERMINAL_GOOD.has(sub.status) || sub.status === 'pending-merge'))) return 'pending-merge';
  }
  return 'in-progress'; // pending / adhoc / drafting / review / approved / coordinating
}

// A child in one of these is finished as far as the parent is concerned. `abandoned` is
// deliberately terminal-good too: a human archived that sub-task on purpose, so it should
// not hold the parent open forever.
//
// 2026-09-15, root-caused live: this used to be a hand-picked list of only 4 statuses,
// which classifyChildStatus() could rarely even produce before PR #253 fixed it to report
// a child's REAL terminalDisposition (noop, dismissed, filed, superseded, applied-direct)
// instead of collapsing almost everything to 'merged' or 'done'. Once that fix landed, a
// hub with e.g. a 'noop'-resolved child (a sub-task correctly closed as "already
// satisfied, no code change needed" -- a real, common, legitimate outcome, not a failure)
// could never auto-complete again: TERMINAL_GOOD didn't recognize 'noop' as done, so the
// hub sat open forever even with every child in a genuinely finished state. Reuses task-
// disposition.js's own STABLE_TERMINAL_STAGES (its authoritative closed vocabulary, minus
// 'pending-merge' -- a child still awaiting merge is NOT done) instead of a second,
// independently-hand-maintained list that can drift out of sync with it again.
const TERMINAL_GOOD = new Set(['done', 'gone', ...STABLE_TERMINAL_STAGES]);

// The phase a child is in, for the hub's checklist and progress. THE one definition -- the dashboard reads `subTasks[].phase` (and
// `progress`) off the hub record instead of keeping its own status set (python/dashboard/app.py had one that had drifted: no noop /
// dismissed / filed / superseded, and no notion of "built").
//   merged  finished AND landed or closed (counts toward `done`; this is what completes a hub)
//   built   finished, code committed on the hub's branch (or its own), waiting on a merge -- real progress, shown as such, but it does
//           NOT complete the hub (2026-09-20 gripe: a hub of pending-merge pieces read "0/3 done" for its whole life and never "ready
//           to merge"). For a strict-merge hub a bare `done` is also only built.
//   open    anything still in flight or stuck
function childPhase(status, strictMergeHub = false) {
  if (strictMergeHub) {
    if (status === 'merged' || status === 'gone' || status === 'abandoned') return 'merged';
    return status === 'done' || status === 'pending-merge' ? 'built' : 'open';
  }
  if (TERMINAL_GOOD.has(status)) return 'merged';
  return status === 'pending-merge' ? 'built' : 'open';
}

// A child in one of these cannot progress on its own -- the pipeline has given up on it and
// is waiting for a human. If a sibling `dependsOn` one of these, that sibling is frozen
// forever (isDependencySatisfied never clears for a needs-clarification / blocked task, and
// an `abandoned` one has no branch on master either). Without this the hub just sits at
// partial progress silently -- caught live 2026-09-03: two coordinator hubs stuck at 0/2
// and 2/4 for days, every runnable child behind a sibling that had died in
// needs-clarification, while the workers ran observability tasks "instead".
const STUCK_STATES = new Set(['needs-clarification', 'blocked', 'replaced-missing']);
const DEP_UNCLEARABLE = new Set(['needs-clarification', 'blocked', 'abandoned', 'replaced-missing']);

// A PREMIUM hub (premiumPriority on its record) escalates in hours: 2026-10-23, the multi-chat hubs sat stuck for a day or more with nobody working
// the blocked piece, so lanes ran dry and borrowed other projects' work. AGENT_MANAGER_COORDINATOR_PREMIUM_STUCK_ESCALATE_HOURS (default 6; 0 = never;
// anything invalid falls back to 6). Called with no argument (or a non-premium hub) it returns exactly the days-based value.
function stuckEscalateMs(hub) {
  if (hub && hub.premiumPriority === true) {
    const rawH = process.env.AGENT_MANAGER_COORDINATOR_PREMIUM_STUCK_ESCALATE_HOURS;
    const hours = rawH == null || rawH === '' ? 6 : Number(rawH);
    if (!Number.isFinite(hours) || hours < 0) return 6 * 3600000;
    return hours * 3600000;
  }
  const raw = process.env.AGENT_MANAGER_COORDINATOR_STUCK_ESCALATE_DAYS;
  const days = raw == null || raw === '' ? 3 : Number(raw);
  if (!Number.isFinite(days) || days < 0) return 3 * 86400000;
  return days * 86400000; // 0 -> never escalate (only stamp blockedReason)
}

// { subTasks:[{id,status}], recById: Map<id, rec|null> } -> [{ id, why }] for every
// non-terminal child that can't proceed: it is itself stuck, OR it depends on a sibling
// whose state can never clear.
function findStuckChildren(subTasks, recById) {
  const statusById = new Map(subTasks.map((st) => [st.id, st.status]));
  const out = [];
  for (const st of subTasks) {
    // A decompose move child that reached `done` but whose verified-mechanical auto-merge
    // hit a conflict / gate failure ([[hub-task-integration]]): `done` is terminal-good for
    // a normal hub, but this one needs a human merge -- surface it here so it gets the same
    // blockedReason + escalation treatment.
    const recAM = recById.get(st.id);
    if (recAM && recAM.task && recAM.task.autoMergeBlocked) {
      const b = recAM.task.autoMergeBlocked;
      out.push({ id: st.id, why: `auto-merge blocked (${b.reason}${b.conflictFiles && b.conflictFiles.length ? `: ${b.conflictFiles.join(', ')}` : ''}) -- needs a human merge` });
      continue;
    }
    if (TERMINAL_GOOD.has(st.status)) continue;
    if (STUCK_STATES.has(st.status)) {
      out.push({ id: st.id, why: `child is in ${st.status}` });
      continue;
    }
    const rec = recById.get(st.id);
    const deps = (rec && rec.task && Array.isArray(rec.task.dependsOn)) ? rec.task.dependsOn : [];
    const badDeps = deps.filter((d) => DEP_UNCLEARABLE.has(statusById.get(d)));
    if (badDeps.length > 0) {
      out.push({ id: st.id, why: `waiting on ${badDeps.join(', ')} (state can never clear)` });
    }
  }
  return out;
}

// Stacked file-decompose hub: all children have committed to the shared branch, but a
// per-file py_compile and three diff-reading votes never actually imported the app. Run
// the real integration gate (decompose-integration-gate.js) ONCE, on the transition to
// all-children-done, before the hub is marked merged. Pass fails -> hub stays in
// coordinating/ with a blockedReason naming the failing check; a human requeues the wiring
// child with the detail as feedback. Set AGENT_MANAGER_DECOMPOSE_INTEGRATION_GATE=false to
// skip (the branch then merges on review alone, the pre-stacked behaviour).
function runStackedGate(parent, repoRoot) {
  if (process.env.AGENT_MANAGER_DECOMPOSE_INTEGRATION_GATE === 'false') return { ok: true, skipped: true };
  if (!repoRoot || !parent.branch || !parent.sourceFile) return { ok: true, skipped: true };
  let mainBranch = 'master';
  try { ({ mainBranch } = require('agent-manager/src/git-runner.js').createRealGitRunner(repoRoot)); } catch (e) { console.error(`[coordinator-sweep] createRealGitRunner() failed, falling back to default: ${e.message}`); }
  try {
    return runIntegrationGate({ repoRoot, branch: parent.branch, mainBranch, sourceFile: parent.sourceFile });
  } catch (e) {
    return { ok: false, errored: true, checks: [{ name: 'gate', status: 'fail', detail: e.message }] };
  }
}

// Deterministic blueprint wiring (wire-decomposed-blueprints.js). Runs once, on the
// transition to all-move-children-done, BEFORE the integration gate: splices the
// `register_blueprint` block onto the shared branch so the gate has something to verify.
// Only fires for hubs `fileHub()` stamped `wiringPending` + `wiringMoves` (all-blueprint
// decompositions); a mixed decomposition still has an LLM wiring child in its subTasks.
//
// Error contract: runStackedWiring does not rethrow.
// - Missing repoRoot/branch/sourceFile/wiringMoves: returns { ok: false, detail } without logging.
// - Exception thrown by wireDecomposedBlueprints: logged with console.error under the
//   "[coordinator-sweep]" prefix (message and stack when available), then returned as
//   { ok: false, detail: <error message> }.
// - Otherwise returns wireDecomposedBlueprints' result unchanged.
function runStackedWiring(parent, repoRoot) {
  if (!repoRoot || !parent.branch || !parent.sourceFile || !Array.isArray(parent.wiringMoves)) {
    return { ok: false, detail: 'missing repoRoot/branch/sourceFile/wiringMoves' };
  }
  try {
    return wireDecomposedBlueprints({
      repoRoot, branch: parent.branch, sourceFile: parent.sourceFile,
      moves: parent.wiringMoves, exec: realExec,
    });
  } catch (e) {
    console.error(`[coordinator-sweep] runStackedWiring failed: ${e && e.message ? e.message : String(e)}${e && e.stack ? `\n${e.stack}` : ''}`);
    return { ok: false, detail: e && e.message ? e.message : String(e) };
  }
}

async function coordinatorSweep({ pipelineDir, repoRoot, runGate = runStackedGate, runWiring = runStackedWiring, runAutoMerge = autoMergeVerifiedMoveChild } = {}) {
  const coordDir = path.join(pipelineDir, 'queue', 'coordinating');
  const doneDir = path.join(pipelineDir, 'queue', 'done');
  let resolvedRepoRoot = repoRoot;
  if (resolvedRepoRoot === undefined) { try { ({ repoRoot: resolvedRepoRoot } = getConfig()); } catch { resolvedRepoRoot = null; } }
  const summary = { checked: 0, updated: 0, completed: 0, errors: 0 };

  // Label every hub that has no HUB#### yet (oldest first), before the loop below reads them.
  try { const labelled = assignMissingHubSerials(pipelineDir); if (labelled) summary.hubsLabelled = labelled; } catch (e) { console.warn(`[coordinator-sweep] hub serial backfill failed (advisory): ${e.message}`); }

  // FF-6/6b: fold tests-only pieces of existing hubs into the code piece before them (src/fold-tests-only.js). HUB_FOLD_TESTS_ONLY=off turns it off.
  if (String(process.env.HUB_FOLD_TESTS_ONLY || '').trim().toLowerCase() !== 'off') {
    try {
      const fold = foldTestsOnlyPieces(pipelineDir);
      if (fold.folded.length) {
        summary.testsFolded = fold.folded.length;
        for (const f of fold.folded) console.log(`[coordinator-sweep] folded tests-only piece ${f.tests} into ${f.into} (${f.files.join(', ')})`);
      }
    } catch (e) { console.warn(`[coordinator-sweep] tests-only fold failed (advisory): ${e.message}`); }
  }

  let names;
  try {
    names = fs.readdirSync(coordDir).filter((f) => f.endsWith('.json'));
  } catch (err) {
    if (err.code === 'ENOENT') { console.warn(`[coordinator-sweep] ${coordDir} does not exist yet -- nothing to sweep`); return summary; }
    summary.errors += 1;
    console.error(`[coordinator-sweep] readdirSync failed for ${coordDir}: ${err.code || 'UNKNOWN'} -- ${err.message}`);
    return summary;
  }

  const readResults = await Promise.allSettled(
    names.map((name) => fs.promises.readFile(path.join(coordDir, name), 'utf8'))
  );
  for (let _si = 0; _si < names.length; _si++) {
    const name = names[_si];
    const file = path.join(coordDir, name);
    let parent;
    if (readResults[_si].status !== 'fulfilled') {
      summary.errors += 1;
      continue; // a malformed coordinating file is not this sweep's problem to fix
    }
    try {
      parent = JSON.parse(readResults[_si].value);
    } catch {
      summary.errors += 1;
      continue; // a malformed coordinating file is not this sweep's problem to fix
    }
    if (!Array.isArray(parent.subTasks) || parent.subTasks.length === 0) {
      // A coordinating parent with no checklist is a bug upstream -- complete it out so it
      // does not sit here forever.
      //
      // 2026-09-14, screaminggoatclubmt: "fix the mislabeling" -- a hub that carries
      // `coordinatorBlocked` from the moment it was filed (file-decompose-to-hub.js's
      // fileBlockedHub(): validatePlan() found a hard problem, subTasks was `[]` from
      // creation, ZERO children were ever attempted) was being routed through
      // stampHubMerged() exactly like a hub whose children ALL genuinely shipped, so its
      // history read "created -> merged -> done" and the dashboard reported it as a
      // successful merge. Confirmed live: 33 `Decompose <file> -- plan needs revision`
      // records in queue/done/ carry this exact false "merged" disposition. Route the
      // rejected-at-creation case through `noop` instead (task-disposition.js's own
      // definition: "the apply produced no change... no code change") -- still stamps
      // mergedAt so any (unlikely, since no children ever existed) dependsOn sibling isn't
      // blocked forever, per stampHubMerged's own reasoning, just without the false
      // "merged" label.
      const rejectedAtCreation = !!parent.coordinatorBlocked;
      parent.status = 'done';
      parent.doneMarker = rejectedAtCreation
        ? 'coordinator hub rejected at creation -- no sub-tasks were ever filed'
        : 'coordinator had no sub-tasks -- completed';
      stampHubMerged(parent, rejectedAtCreation ? {
        disposition: 'noop',
        detail: 'coordinator hub: plan rejected at creation, no sub-tasks were ever filed',
      } : undefined);
      appendHistoryEvent(parent, 'done', parent.doneMarker);
      // 2026-09-14, screaminggoatclubmt: "fold it into the watchdog sweep" -- file
      // straight into done/_archived_no_action/ instead of done/'s top level for the
      // rejected-at-creation case: it produced zero real work, so there is nothing for a
      // human to review or a dependent to wait on, the exact "no action" meaning this
      // folder already carries elsewhere (staleness-auto-archive.js's own DENY-vote and
      // archive-recommendation paths file directly here the same way, with no human
      // click in between -- established precedent for an automated sweep to use this
      // folder, not only the dashboard's own Archive button). Otherwise these hubs would
      // just sit in done/'s top level for up to done-archive.js's 30-day retention window
      // before its generic time-based pass finally moved them. The genuine
      // all-children-succeeded case is unaffected -- it still lands in done/ normally.
      const destDir = rejectedAtCreation ? path.join(doneDir, '_archived_no_action') : doneDir;
      if (rejectedAtCreation) {
        appendHistoryEvent(parent, 'archived', 'Auto-archived: coordinator hub rejected at creation, no sub-tasks were ever filed -- nothing to review or wait on');
      }
      moveToDone(file, destDir, name, parent);
      summary.checked += 1;
      summary.completed += 1;
      continue;
    }

    summary.checked += 1;
    const recById = new Map();
    // A piece retired as "replaced by X": X joins the checklist first, so this same pass cannot complete the hub without it.
    const replaced = listReplacements(parent, path.join(pipelineDir, 'queue'), (id) => findChildRecord(pipelineDir, id, findTaskRecordById));
    for (const r of replaced.added) appendHistoryEvent(parent, 'advisory', `listed ${r.id}: it replaces ${r.replaces}`);
    for (const st of parent.subTasks) {
      const rec = st && st.id ? findChildRecord(pipelineDir, st.id, findTaskRecordById) : null;
      recById.set(st && st.id, rec);
      const carried = applyCarryHold(st, classifyChildStatus(rec), Date.now());
      st.status = replaced.unlisted.has(st.id) ? 'replaced-missing' : carried.status;
      if (carried.event) appendHistoryEvent(parent, 'advisory', carried.event);
    }
    // A hub built before "one hub = one stacked chain" may be mixed (some pieces stacked, some independent and stuck behind a merge):
    // put its not-yet-started pieces onto the chain (hub-restack.js). Before the held-marker below, which reads the fresh fields.
    try {
      const restacked = restackHubChain(parent, recById);
      if (restacked.length) { summary.restacked = (summary.restacked || 0) + restacked.length; appendHistoryEvent(parent, 'advisory', `restacked ${restacked.length} piece(s) onto the hub's shared branch`); }
    } catch { /* repair is best-effort */ }
    // Members lead with their hub's label (hub-serial.js): queueSubTasks does it for the hubs it builds, this covers older hubs and the
    // producers that mint their own child ids. The checklist titles always follow; a member's record is only rewritten while it is idle.
    try { const n = retitleHubMembers(parent, recById); if (n) summary.membersRetitled = (summary.membersRetitled || 0) + n; } catch { /* cosmetic */ }
    // A hub renamed to its HUB#### id (hub-rename.js) may have a member a worker was mid-way through: point its decomposedFrom at the new id once idle.
    try { const n = repairStaleHubRefs(parent, recById); if (n) summary.staleHubRefsRepaired = (summary.staleHubRefsRepaired || 0) + n; } catch { /* cosmetic */ }
    // A piece that is only waiting for an earlier sibling to land (hub-priority.js hubHasUnmergedEarlierSibling) reads 'in-progress' and
    // looks stuck; say what it is waiting for so the checklist is honest. Computed after every status above is fresh (the check reads
    // sibling statuses off `parent`), and cleared as soon as the piece is released.
    for (const st of parent.subTasks) {
      const rec = st && st.id ? recById.get(st.id) : null;
      let held = null;
      if (st && st.status === 'in-progress' && rec && rec.task) {
        try { const h = hubHasUnmergedEarlierSibling(pipelineDir, rec.task, parent); if (h.blocked) held = { id: h.blockingSiblingId, status: h.blockingSiblingStatus }; } catch { /* advisory */ }
      }
      if (st && held) st.heldFor = held; else if (st) delete st.heldFor;
    }

    // A non-stacked decompose hub: its move children carry no dependsOn, so nothing else
    // reconciles their merge. Confirm each `done` child against origin/<main>'s commit
    // trailer and flip it to `merged` -- then the hub only completes on all-MERGED, so its
    // mergedAt stamp is honest and dependents don't unblock against a pre-split main.
    const strictMergeHub = parent.decomposeHub === true && parent.mode !== 'stacked';
    if (strictMergeHub) {
      reconcileDecomposeChildMerges(pipelineDir, resolvedRepoRoot, parent.subTasks, recById, parent, runAutoMerge);
    }

    let doneCount = 0;
    let builtCount = 0;
    for (const st of parent.subTasks) {
      st.phase = childPhase(st.status, strictMergeHub); // bare `done` is NOT enough to complete a strict-merge hub
      if (st.phase === 'merged') { doneCount += 1; builtCount += 1; } else if (st.phase === 'built') builtCount += 1;
    }
    // done = merged/closed (completion, unchanged); built = done + finished-but-awaiting-merge (what the UI shows as progress).
    parent.progress = { done: doneCount, built: builtCount, total: parent.subTasks.length };
    parent.lastReconciledAt = new Date().toISOString();

    // Stuck-chain detection: surface a hub that can never complete on its own instead of
    // leaving it frozen at partial progress. The hub STAYS in coordinating/ so the sweep
    // keeps reconciling it (and auto-clears / auto-completes if the children get unstuck);
    // what changes is a `coordinatorBlocked` marker + a `blockedReason` the dashboard
    // renders, and after a grace period an `escalated` flag + a louder history event.
    if (doneCount < parent.subTasks.length) {
      const stuck = findStuckChildren(parent.subTasks, recById);
      const now = new Date().toISOString();
      if (stuck.length > 0) {
        const signature = stuck.map((s) => `${s.id}:${s.why}`).sort().join(' | ');
        if (!parent.coordinatorBlocked || parent.coordinatorBlocked.signature !== signature) {
          parent.coordinatorBlocked = { signature, since: now, children: stuck, escalated: false };
          appendHistoryEvent(parent, 'blocked', `coordinator stuck: ${stuck.map((s) => `${s.id} -- ${s.why}`).join('; ')}`.slice(0, 500));
          summary.blocked = (summary.blocked || 0) + 1;
        }
        parent.blockedReason = `${stuck.length} sub-task(s) can't proceed: ${stuck.map((s) => `${s.id.replace(/^adhoc-/, '')} (${s.why})`).join('; ')}`.slice(0, 400);
        const escalateMs = stuckEscalateMs(parent);
        const stuckForMs = Date.now() - Date.parse(parent.coordinatorBlocked.since || now);
        if (escalateMs > 0 && stuckForMs >= escalateMs && !parent.coordinatorBlocked.escalated) {
          parent.coordinatorBlocked.escalated = true;
          parent.coordinatorBlocked.escalatedAt = now;
          appendHistoryEvent(parent, 'advisory',
            `coordinator hub stuck ${stuckForMs >= 86400000 ? `${Math.floor(stuckForMs / 86400000)}d` : `${Math.floor(stuckForMs / 3600000)}h`} -- needs a human: resolve/requeue/archive ${stuck.map((s) => s.id).join(', ')}, or archive this hub`);
          console.log(`[coordinator-sweep] ${parent.id}: escalated after ${Math.floor(stuckForMs / 3600000)}h stuck -- needs a human`);
          summary.escalated = (summary.escalated || 0) + 1;
        }
      } else if (parent.coordinatorBlocked) {
        delete parent.coordinatorBlocked;
        delete parent.blockedReason;
        appendHistoryEvent(parent, 'advisory', 'coordinator unblocked -- sub-tasks progressing again');
        summary.unblocked = (summary.unblocked || 0) + 1;
      }
    }

    // For stacked hubs, "all done" means all children have at least built (done or pending-merge),
    // because the gate checks the shared branch, not individual merges. For non-stacked hubs,
    // "all done" means all children are merged (doneCount).
    const allChildrenDone = parent.mode === 'stacked'
      ? builtCount === parent.subTasks.length
      : doneCount === parent.subTasks.length;

    // A child went back to work (e.g. a human requeued the wiring step after a gate
    // failure) -- re-arm the gate so the next all-done transition re-checks the branch.
    if (!allChildrenDone && parent.integrationGate
        && ['failed', 'errored'].includes(parent.integrationGate.status)) {
      const clearedReason = parent.blockedReason || null;
      parent.integrationGate = { status: 'pending', reArmedAt: new Date().toISOString() };
      appendHistoryEvent(parent, 'advisory',
        `integration gate re-armed -- blocker cleared${clearedReason ? `: ${clearedReason}` : ' (no blockedReason set)'}`.slice(0, 500));
      console.log(`[coordinator-sweep] ${parent.id}: integration gate re-armed, blocker cleared${clearedReason ? `: ${clearedReason}` : ''}`);
      delete parent.blockedReason;
      delete parent.coordinatorBlocked;
    }

    // Stacked all-blueprint decompose hub: every move child committed its Blueprint module
    // to the branch, but nothing registered them yet. Do the `register_blueprint` splice
    // deterministically now, before the gate. On failure the hub stays in coordinating/
    // with a blockedReason; on success wiringPending clears and the next tick runs the gate
    // against the wired branch.
    if (allChildrenDone && parent.mode === 'stacked' && parent.wiringPending
        && (!parent.integrationGate || parent.integrationGate.status === 'pending')) {
      const res = runWiring(parent, resolvedRepoRoot);
      const now = new Date().toISOString();
      if (res && res.ok) {
        parent.wiringPending = false;
        appendHistoryEvent(parent, 'advisory', res.skipped
          ? `blueprint wiring already present on ${parent.branch}`
          : `wired ${res.registered} blueprint(s) onto ${parent.branch}${res.sha ? ` @ ${res.sha.slice(0, 10)}` : ''}`);
        summary.wired = (summary.wired || 0) + 1;
      } else {
        parent.blockedReason = `deterministic blueprint wiring failed on ${parent.branch}: ${res && res.detail ? res.detail : 'unknown'}`.slice(0, 600);
        parent.coordinatorBlocked = {
          signature: 'blueprint-wiring:failed', since: now, escalated: false,
          children: [{ id: parent.subTasks[parent.subTasks.length - 1].id, why: (res && res.detail) || 'wiring failed' }],
        };
        appendHistoryEvent(parent, 'blocked', parent.blockedReason);
        summary.wiringFailed = (summary.wiringFailed || 0) + 1;
      }
      try { fs.writeFileSync(file, JSON.stringify(parent, null, 2)); summary.updated += 1; }
      catch (err) { console.error(`coordinator-sweep: failed to write ${file}: ${err.message}`); summary.errors += 1; }
      continue;
    }

    // Stacked decompose hub: children done is necessary but not sufficient -- the shared
    // branch must actually import and keep its route table. Gate runs once; its result is
    // cached on the hub so a quiet every-tick sweep never re-runs a worktree build.
    if (allChildrenDone && parent.mode === 'stacked' && parent.integrationGate
        && parent.integrationGate.status === 'pending') {
      const res = runGate(parent, resolvedRepoRoot);
      const now = new Date().toISOString();
      if (res.skipped) {
        parent.integrationGate = { status: 'skipped', at: now };
      } else if (res.ok) {
        parent.integrationGate = { status: 'passed', at: now, checks: res.checks || [] };
        appendHistoryEvent(parent, 'advisory', `integration gate passed on ${parent.branch} -- ${(res.checks || []).map((c) => `${c.name}:${c.status}`).join(' ')}`);
        summary.gatePassed = (summary.gatePassed || 0) + 1;
      } else {
        const failing = (res.checks || []).filter((c) => c.status === 'fail');
        parent.integrationGate = { status: res.errored ? 'errored' : 'failed', at: now, checks: res.checks || [] };
        parent.blockedReason = `decompose integration gate ${res.errored ? 'errored' : 'failed'} on ${parent.branch}: ${failing.map((c) => `${c.name} -- ${c.detail}`).join(' | ')}`.slice(0, 600);
        parent.coordinatorBlocked = {
          signature: `integration-gate:${failing.map((c) => c.name).sort().join(',')}`,
          since: now, escalated: false,
          children: [{ id: parent.subTasks[parent.subTasks.length - 1].id, why: `integration gate failed: ${failing.map((c) => c.name).join(', ')}` }],
        };
        appendHistoryEvent(parent, 'blocked', parent.blockedReason);
        summary.gateFailed = (summary.gateFailed || 0) + 1;
        // errored (not failed) -> let a later tick retry the gate itself.
        if (res.errored) parent.integrationGate.status = 'pending';
        try { fs.writeFileSync(file, JSON.stringify(parent, null, 2)); summary.updated += 1; }
        catch (err) { console.error(`coordinator-sweep: failed to write ${file}: ${err.message}`); summary.errors += 1; }
        continue;
      }
    }

    const gateClear = !(parent.mode === 'stacked' && parent.integrationGate
      && ['failed', 'pending'].includes(parent.integrationGate.status) && allChildrenDone);

    if (allChildrenDone && gateClear) {
      parent.status = 'done';
      parent.doneMarker = `coordinator complete: all ${parent.subTasks.length} sub-task(s) done`;
      stampHubMerged(parent);
      appendHistoryEvent(parent, 'done', parent.doneMarker);
      moveToDone(file, doneDir, name, parent);
      summary.completed += 1;
    } else {
      try {
        fs.writeFileSync(file, JSON.stringify(parent, null, 2));
        summary.updated += 1;
      } catch (err) {
        console.error(`coordinator-sweep: failed to write ${file}: ${err.message}`);
        summary.errors += 1;
      }
    }
  }

  return summary;
}

// A coordinator hub has no branch of its own -- it never applies a diff, it only tracks
// the sub-tasks it decomposed into. So the dashboard's merge button (the only thing that
// normally stamps `mergedAt`) can never fire for it. Without a `mergedAt`, any sibling
// task carrying `dependsOn: [<hubId>]` is blocked FOREVER by isDependencySatisfied()
// (task-sources.js), which treats "done but not merged" as unsatisfied. "Every sub-task
// reached a terminal-good state" IS the ship signal for a hub -- stamp it here so the
// dependency gate can clear. Confirmed live 2026-09-02: the plugins-marketplace
// coordinator chain, every downstream child frozen behind an unmergeable hub id.
// 2026-09-14: `opts.disposition`/`opts.detail` let the zero-sub-tasks-ever-filed case above
// stamp an honest `noop` instead of `merged` while still reusing the mergedAt-for-
// isDependencySatisfied() plumbing this function exists for -- see that call site's own
// comment. Every other caller (the real all-children-succeeded path) is unaffected: with
// opts omitted this behaves exactly as before.
function stampHubMerged(parent, opts) {
  const disposition = (opts && opts.disposition) || 'merged';
  const detail = (opts && opts.detail) || 'coordinator hub: every decomposed sub-task reached a terminal-good state';
  if (!parent.mergedAt) {
    parent.mergedAt = new Date().toISOString();
    parent.mergedAtSource = 'coordinator-hub-all-subtasks-done';
    // Close the hub's task log with a terminal event (task-disposition.js) -- a hub has no
    // branch of its own, so "every sub-task shipped" IS its merge.
    if (parent.terminalDisposition !== disposition) {
      appendHistoryEvent(parent, disposition, detail);
      parent.terminalDisposition = disposition;
    }
  }
}

// 2026-09-18 (pipeline hardening -- confirmed live): a hub id is date-slugged
// (file-decompose-to-hub.js's fileBlockedHub(): `file-decompose-hub-${slugify(request.id)}`,
// and request.id itself embeds the day), so it's possible -- confirmed via real evidence,
// 6 real hubs hit this exact shape -- for a SECOND coordinating/ record to be written
// under the SAME id later the same day (e.g. a request whose hubFiledAt got force-reset,
// or a stale-caused re-open racing this same sweep). Before this fix, `dest` already
// existing made this function return with NEITHER file touched: the archived copy stayed
// (correct), but the newer duplicate sitting in coordinating/ was never cleaned up --
// EVERY future sweep hit the identical short-circuit forever, since `dest` never stops
// existing. Confirmed live: 6 hubs sat in coordinating/ for hours, re-checked on every
// tick, silently skipped every single time. Since the archived copy already fully
// describes this exact failure (same target file, same day, same preflight-rejection
// signature -- there is no new information in a second identical rejection), the
// duplicate is safe to discard outright rather than preserved under a uniquified name.
function moveToDone(srcFile, doneDir, name, parent) {
  try {
    fs.mkdirSync(doneDir, { recursive: true });
    const dest = path.join(doneDir, name);
    if (fs.existsSync(dest)) {
      fs.unlinkSync(srcFile); // already archived under this id -- just clear the stray duplicate
      return;
    }
    fs.writeFileSync(dest, JSON.stringify(parent, null, 2));
    fs.unlinkSync(srcFile);
  } catch { /* best-effort -- next tick retries */ }
}

module.exports = { coordinatorSweep, stuckEscalateMs, classifyChildStatus, childPhase, findStuckChildren, TERMINAL_GOOD, sanitizeTaskDisposition };

if (require.main === module) {
  const { pipelineDir, repoRoot } = getConfig();
  // coordinatorSweep is async (it reads the coordinating/ files concurrently): the CLI must await it, or this would print `{}` (a Promise).
  coordinatorSweep({ pipelineDir, repoRoot })
    .then((summary) => process.stdout.write(JSON.stringify(summary)))
    .catch((e) => { console.error(e); process.exit(1); });
}
