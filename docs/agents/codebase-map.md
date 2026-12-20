# Codebase Map

Where each file of agent-manager-hub-tasks is, and what it is for. Written once by the wiki index from git's file list; add or correct
rows by hand. The last column of each table, Context, holds wiki links only.

## Section 1 — root folder

| File | What it is for | Context |
|---|---|---|
| `.gitignore` | Excludes node_modules, package-lock.json, and all log files from version control. | [[doc/index/agent-manager-hub-tasks-root]] |
| `README.md` | A README describing the hub-task kernel and task-level producers for the agent-manager pipeline, including layering, deployment order, and development setup. | [[doc/index/agent-manager-hub-tasks-root]] |
| `package.json` | A package.json defining a private Node.js project named agent-manager-hub-tasks with MIT license and a test script. | [[doc/index/agent-manager-hub-tasks-root]] |
| `register.js` | It registers two producers and requires six kernel modules for an agent-manager hub-tasks plugin. | [[doc/index/agent-manager-hub-tasks-root]] |

## Section 2 — `.vendor-core/agent-manager/src/`

| File | What it is for | Context |
|---|---|---|
| `.vendor-core/agent-manager/src/task-sources.js` | Exports QUEUE_STATES, findRecord, nestedHubBuilt, and isDependencySatisfied for checking task queue records. | [[doc/index/agent-manager-hub-tasks-vendor-core-agent-manager-src]] |

## Section 3 — `Docs/`

| File | What it is for | Context |
|---|---|---|
| `Docs/FUNCTION_LENGTH_CANDIDATES.md` | A JavaScript function that runs an integration gate checking Python files via compile, import, and entrypoint smoke tests. | [[doc/index/agent-manager-hub-tasks-docs]] |
| `Docs/OBSERVABILITY_FIX_CANDIDATES.md` | Lists three observability fix candidates with code snippets, problems, solutions, and benefits. | [[doc/index/agent-manager-hub-tasks-docs]] |
| `Docs/PERFORMANCE_FIX_CANDIDATES.md` | Lists four performance fix candidates for synchronous Node.js file I/O operations across three source files. | [[doc/index/agent-manager-hub-tasks-docs]] |

## Section 4 — `scripts/`

| File | What it is for | Context |
|---|---|---|
| `scripts/carry-hold.js` | A Node script that calls holdPiece, releasePiece, or takePiece functions based on a command-line argument. | [[doc/index/agent-manager-hub-tasks-scripts]] |

## Section 5 — `src/`

| File | What it is for | Context |
|---|---|---|
| `src/candidate-split-hub.js` | It exports functions to split oversized candidate tasks into chained sub-tasks and a registration function. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/candidate-split-hub.test.js` | The file contains Node.js tests for candidate splitting and hub coordination functions. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/carry-hold.js` | It defines functions to mark a piece as carried by an operator and manage the associated hold state. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/carry-hold.test.js` | The file contains JavaScript unit tests for carry-hold and coordinator-sweep functionality. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/child-record.js` | It exports findChildRecord and LIVE_STATES, with findChildRecord preferring a done queue entry over a live queue entry for a given id. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/child-record.test.js` | It tests findChildRecord's done-wins behavior, edge cases, caching, and LIVE_STATES membership. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/contract-block.js` | A Node.js module providing contract validation, name annotation, and git-based verification functions for code pieces. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/contract-block.test.js` | A Node test file verifying contract validation, name annotation, and decompose pass functions. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/coordinator-sweep-carried-copy.test.js` | A Node.js test file verifying coordinator sweep behavior with carried copies in pending, adhoc, and done queues. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/coordinator-sweep.js` | It contains JavaScript code with comments describing a coordinator sweep for task management. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/coordinator-sweep.test.js` | The file contains Node.js tests for coordinator-sweep functions including classifyChildStatus and coordinatorSweep. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/cross-hub-prereqs.js` | The file defines functions to detect cross-hub file prerequisites during decomposition and annotate pieces with prerequisite checks. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/cross-hub-prereqs.test.js` | A Node.js test file verifying cross-hub prerequisite detection, annotation, and real git context extraction functions. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/decompose-auto-merge.js` | The file defines auto-merging logic for verified mechanical move children in a git repository using worktrees and integration gates. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/decompose-auto-merge.test.js` | The file contains JavaScript tests for auto-merge verification and mechanical move child detection functions. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/decompose-integration-gate-cleanup.test.js` | Tests verify that failing worktree removal and ref deletion produce warnings without throwing, while successful cleanup omits the warnings property. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/decompose-integration-gate.js` | The file defines a Python integration gate that py_compiles, imports, diffs routes, and optionally boots moved files. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/decompose-integration-gate.test.js` | The file contains Node.js tests for a Python integration gate that checks route diffs, imports, and worktree setup. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/decompose-pass.js` | A JavaScript module implementing a decompose pass that decides whether tasks need splitting and produces sub-task JSON. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/decompose-pass.test.js` | It contains Node.js tests for the decompose-pass module, covering runDecomposePass and extractSubTasks with stubbed calls and assertions. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/decompose-working-steps.test.js` | A test verifying that two functions reference a constant defining a working step rule about building and merging pieces one at a time. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/fold-tests-only.js` | It folds tests-only pieces into the nearest earlier unbuilt non-tests piece of the same hub. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/fold-tests-only.test.js` | It defines eight node:test cases for fold-tests-only.js functions foldTestsOnlyPieces and isTestsOnly. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/hub-rename.js` | It contains JavaScript code for renaming a hub record and updating its references. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/hub-rename.test.js` | The file contains JavaScript tests for hub renaming and reference repair functions with fixture data and assertions. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/hub-restack.js` | Exports restackHubChain to join unstarted hub children onto a single branch with sequential dependencies. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/hub-restack.test.js` | The file contains JavaScript tests for hub-restack and coordinator-sweep functions. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/impact-files.js` | It exports functions to find callers and tests of symbols a piece changes, using git grep. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/impact-files.test.js` | A Node test file verifying changedNames, impactNote, annotateWithImpact, and runDecomposePass functions. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/piece-files.js` | Exports functions to parse, attach, and normalize file lists from model-generated subtask objects. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/piece-files.test.js` | A Node test file verifying rawSubtaskItems, attachFiles, normalizeFiles, runDecomposePass, and extractSubTasks functions. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/piece-lint.js` | It exports findContradictions and resolveContradictions functions that detect and fix forbidden-and-required contradictions in decompose pieces. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/piece-lint.test.js` | Tests for findContradictions, resolveContradictions, and runDecomposePass functions with various input scenarios. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/rejected-hub-disposition-backfill.js` | A Node.js script that backfills mislabeled rejected hub tasks by relabeling them and moving them to an archive directory. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/rejected-hub-disposition-backfill.test.js` | Tests for backfillRejectedHubDisposition that relabels mislabeled rejected hubs to noop and archives them. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/nested-hub-chain.test.js` | A Node test file verifying that claimNext returns P-03 when P-02 has correct stacked metadata, and documenting a seq mismatch bug. | [[doc/index/agent-manager-hub-tasks-src]] |
| `src/register.test.js` | A Node.js test that requires register.js and asserts it does not throw. | [[doc/index/agent-manager-hub-tasks-src]] |

## Section 6 — `stub-agent-manager/`

| File | What it is for | Context |
|---|---|---|
| `stub-agent-manager/package.json` | It declares a package named agent-manager version 1.0.0 with MIT license and main entry src/index.js. | [[doc/index/agent-manager-hub-tasks-stub-agent-manager]] |

## Section 7 — `stub-agent-manager/src/`

| File | What it is for | Context |
|---|---|---|
| `stub-agent-manager/src/hub-priority.js` | It exports a stub function hubHasUnmergedEarlierSibling that always returns null. | [[doc/index/agent-manager-hub-tasks-stub-agent-manager-src]] |
| `stub-agent-manager/src/hub-serial.js` | It exports stub functions assignMissingHubSerials and retitleHubMembers that both return null. | [[doc/index/agent-manager-hub-tasks-stub-agent-manager-src]] |
| `stub-agent-manager/src/task-disposition.js` | It exports a Set of terminal stages and a function that always returns false. | [[doc/index/agent-manager-hub-tasks-stub-agent-manager-src]] |
| `stub-agent-manager/src/task-history.js` | It exports a function that appends a timestamped stage and detail object to a task's history array. | [[doc/index/agent-manager-hub-tasks-stub-agent-manager-src]] |
| `stub-agent-manager/src/branch-removal-ledger.js` | A stub module exporting a no-op recordBranchRemoval function. | [[doc/index/agent-manager-hub-tasks-stub-agent-manager-src]] |
| `stub-agent-manager/src/config.js` | It exports two functions that return configuration from environment variables and define an empty function. | [[doc/index/agent-manager-hub-tasks-stub-agent-manager-src]] |
| `stub-agent-manager/src/forensic-bundle.js` | It exports a function that reads a JSON file from a pipeline directory by searching multiple state subdirectories. | [[doc/index/agent-manager-hub-tasks-stub-agent-manager-src]] |
| `stub-agent-manager/src/git-runner.js` | It exports a createRealGitRunner function that returns an object with a mainBranch property set to master. | [[doc/index/agent-manager-hub-tasks-stub-agent-manager-src]] |
| `stub-agent-manager/src/mechanical-move-registry.js` | A stub module exporting a function isVerifiedMechanicalMove that always returns false. | [[doc/index/agent-manager-hub-tasks-stub-agent-manager-src]] |
| `stub-agent-manager/src/script-extract.js` | A stub file exporting an empty object with a comment stating it exports nothing needed for tests. | [[doc/index/agent-manager-hub-tasks-stub-agent-manager-src]] |
| `stub-agent-manager/src/wire-decomposed-blueprints.js` | It exports a function returning an object with ok, registered, sha, and skipped properties. | [[doc/index/agent-manager-hub-tasks-stub-agent-manager-src]] |

## Section 8 — `stub-agent-manager/src/lib/`

| File | What it is for | Context |
|---|---|---|
| `stub-agent-manager/src/lib/main-push-policy.js` | It exports a function returning false by default to prevent unattended pushes to main. | [[doc/index/agent-manager-hub-tasks-stub-agent-manager-src-lib]] |
