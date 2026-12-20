# agent-manager-hub-tasks: stub-agent-manager/src/

<!-- wiki-index:start -->
Back to the [[doc/index/agent-manager-hub-tasks|repo map]].

## hub

- `stub-agent-manager/src/hub-priority.js` -- It exports a stub function hubHasUnmergedEarlierSibling that always returns null.
- `stub-agent-manager/src/hub-serial.js` -- It exports stub functions assignMissingHubSerials and retitleHubMembers that both return null.

## task

- `stub-agent-manager/src/task-disposition.js` -- It exports a Set of terminal stages and a function that always returns false.
- `stub-agent-manager/src/task-history.js` -- It exports a function that appends a timestamped stage and detail object to a task's history array.

## other

- `stub-agent-manager/src/branch-removal-ledger.js` -- A stub module exporting a no-op recordBranchRemoval function.
- `stub-agent-manager/src/config.js` -- It exports two functions that return configuration from environment variables and define an empty function.
- `stub-agent-manager/src/forensic-bundle.js` -- It exports a function that reads a JSON file from a pipeline directory by searching multiple state subdirectories.
- `stub-agent-manager/src/git-runner.js` -- It exports a createRealGitRunner function that returns an object with a mainBranch property set to master.
- `stub-agent-manager/src/mechanical-move-registry.js` -- A stub module exporting a function isVerifiedMechanicalMove that always returns false.
- `stub-agent-manager/src/script-extract.js` -- A stub file exporting an empty object with a comment stating it exports nothing needed for tests.
- `stub-agent-manager/src/wire-decomposed-blueprints.js` -- It exports a function returning an object with ok, registered, sha, and skipped properties.
<!-- wiki-index:end -->
