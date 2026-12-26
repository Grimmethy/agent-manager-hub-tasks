# agent-manager-hub-tasks: src/

<!-- wiki-index:start -->
Back to the [[doc/index/agent-manager-hub-tasks|repo map]].

## candidate

- `src/candidate-split-hub.js` -- It exports functions to split oversized candidate tasks into chained sub-tasks and a registration function.
- `src/candidate-split-hub.test.js` -- The file contains Node.js tests for candidate splitting and hub coordination functions.

## carry

- `src/carry-hold.js` -- It defines functions to mark a piece as carried by an operator and manage the associated hold state.
- `src/carry-hold.test.js` -- The file contains JavaScript unit tests for carry-hold and coordinator-sweep functionality.

## child

- `src/child-record.js` -- Exports a function that prefers a done/ copy over a live queue record for a given id.
- `src/child-record.test.js` -- Tests that done/ copies win over live records and that missing or malformed files fall back silently or with a warning.

## contract

- `src/contract-block.js` -- A Node.js module providing contract validation, name annotation, and git-based verification functions for code pieces.
- `src/contract-block.test.js` -- A Node test file verifying contract validation, name annotation, and decompose pass functions.

## coordinator

- `src/coordinator-sweep-carried-copy.test.js` -- A Node.js test file verifying coordinator sweep behavior with carried copies in pending, adhoc, and done queues.
- `src/coordinator-sweep.js` -- It contains JavaScript code with comments describing a coordinator sweep for task management.
- `src/coordinator-sweep.test.js` -- The file contains Node.js tests for coordinator-sweep functions including classifyChildStatus and coordinatorSweep.

## cross

- `src/cross-hub-prereqs.js` -- The file defines functions to detect cross-hub file prerequisites during decomposition and annotate pieces with prerequisite checks.
- `src/cross-hub-prereqs.test.js` -- A Node.js test file verifying cross-hub prerequisite detection, annotation, and real git context extraction functions.

## decompose

- `src/decompose-auto-merge.js` -- The file defines auto-merging logic for verified mechanical move children in a git repository using worktrees and integration gates.
- `src/decompose-auto-merge.test.js` -- The file contains JavaScript tests for auto-merge verification and mechanical move child detection functions.
- `src/decompose-integration-gate-cleanup.test.js` -- Tests verify that failing worktree removal and ref deletion produce warnings without throwing, while successful cleanup omits the warnings property.
- `src/decompose-integration-gate.js` -- The file defines a Python integration gate that py_compiles, imports, diffs routes, and optionally boots moved files.
- `src/decompose-integration-gate.test.js` -- The file contains Node.js tests for a Python integration gate that checks route diffs, imports, and worktree setup.
- `src/decompose-pass-coverage.test.js` -- The file defines tests for the decompose pass coverage feature, verifying prompt generation and split-covers gate behavior.
- `src/decompose-pass.js` -- The file defines a decompose-only pass that decides whether an adhoc task needs splitting and produces sub-task JSON.
- `src/decompose-pass.test.js` -- It contains Node.js tests for the decompose-pass module, covering runDecomposePass and extractSubTasks with stubbed calls and assertions.
- `src/decompose-working-steps.test.js` -- A test verifying that two functions reference a constant defining a working step rule about building and merging pieces one at a time.

## fold

- `src/fold-tests-only.js` -- The file defines a function that folds tests-only pieces into earlier code pieces by merging files and closing the tests pieces as superseded.
- `src/fold-tests-only.test.js` -- The file contains Node.js tests for a function that merges test pieces into preceding code pieces.

## hub

- `src/hub-rename.js` -- It contains JavaScript code for renaming a hub record and updating its references.
- `src/hub-rename.test.js` -- The file contains JavaScript tests for hub renaming and reference repair functions with fixture data and assertions.
- `src/hub-restack.js` -- Exports restackHubChain to join unstarted hub children onto a single branch with sequential dependencies.
- `src/hub-restack.test.js` -- The file contains JavaScript tests for hub-restack and coordinator-sweep functions.

## impact

- `src/impact-files.js` -- It exports functions to find callers and tests of symbols a piece changes, using git grep.
- `src/impact-files.test.js` -- A Node test file verifying changedNames, impactNote, annotateWithImpact, and runDecomposePass functions.

## piece

- `src/piece-files.js` -- Exports functions to parse, attach, and normalize file lists from model-generated subtask objects.
- `src/piece-files.test.js` -- A Node test file verifying rawSubtaskItems, attachFiles, normalizeFiles, runDecomposePass, and extractSubTasks functions.
- `src/piece-lint.js` -- It exports findContradictions and resolveContradictions functions that detect and fix forbidden-and-required contradictions in decompose pieces.
- `src/piece-lint.test.js` -- Tests for findContradictions, resolveContradictions, and runDecomposePass functions with various input scenarios.

## rejected

- `src/rejected-hub-disposition-backfill.js` -- A Node.js script that backfills mislabeled rejected hub tasks by relabeling them and moving them to an archive directory.
- `src/rejected-hub-disposition-backfill.test.js` -- Tests for backfillRejectedHubDisposition that relabels mislabeled rejected hubs to noop and archives them.

## other

- `src/nested-hub-chain.test.js` -- A Node test file verifying that claimNext returns P-03 when P-02 has correct stacked metadata, and documenting a seq mismatch bug.
- `src/register.test.js` -- A Node.js test that requires register.js and asserts it does not throw.
<!-- wiki-index:end -->
