# What handlers read outside their arguments

At apack `1b6afd4107`, **660 of 1,516 synchronous callbacks** refer to a name outside the function.
In the exemplars at `4d5a51db`, **45 of 129** do. This includes calls to pure helpers. Even a rule allowing
those calls would miss shared forms, a model catalogue, reads of mutable stores and writes through captured services.
A handler's result needs the same protection as an incoming event.

| What was examined | apack | With outside references | Exemplars | With outside references |
|---|---:|---:|---:|---:|
| Synchronous step callbacks, including synchronous answers | 1,516 | 660 | 129 | 45 |
| Answers that can return a promise in the installed API | 227 | 227 | 0 | 0 |
| Installed API's `setup` and `run` hooks | 53 | 40 | 0 | 0 |
| Work and resource callbacks, including acquire and release | 14 | 14 | 28 | 25 |
| **All callbacks above** | **1,810** | **941** | **157** | **70** |
| Definition builders | 90 | 14 | 29 | 4 |
| Initial data expressions | 79 | 49 | 23 | 11 |

The apack count includes 986 `on` bodies, 50 `internal`, 207 `done`, 120 `args`, 25 `updated`, 15 `failed`,
13 `expired`, 12 `given`, six `progress`, two `initial` and 80 synchronous answers. Of those, outside names occur
in 407 `on`, 33 `internal`, 109 `done`, 18 `updated`, seven `failed`, six `expired` and all 80 answers.
The 45 exemplar cases are nine `on`, four `internal`, one `entered`, one `updated`, eight `prepare`, 13 `done`
and nine one-step answers. A callback that returns a promise can still read a store before the first await.

apack defines 307 answer functions across 24 tables. Appendix A.8 of the RFC counted 205 entries including
one spread. `code/be/system.ts` 186–289, 588 expands that spread to 103 functions. There are 221 promise results
and six branches that can be synchronous or return a promise, all six in `library/be/system.ts` 213, 238, 257,
277, 288, 303. The 12 form update functions in actions and prompts each appear in two states. Each body counts once.

## Shared values handed back

Paths below begin at `packages/default-setup/src/features/`. A leading `host/` means
`packages/apack-host/src/features/`. The exemplar index is relative to `exemplars/`.

| Source lines | What enters a result or definition |
|---|---|
| `actions/fe/state.ts` 73, 83, 88, 91, 100–107 | `CLEAR_SELECTED` and `selectActionData` reuse `EMPTY_FORM_DATA`. |
| Same file 216, 220, 223, 270, 308, 321, 350 | Select, return to list, save and missing action use that form. |
| Same file 293–294 | Creation spreads the reset and substitutes `CREATE_FORM_DATA`. |
| `prompts/fe/state.ts` 74, 84, 89, 92, 101–108 | `CLEAR_SELECTED` and `selectPromptData` reuse `EMPTY_FORM_DATA`. |
| Same file 217, 221, 224, 271, 309, 322, 351 | Select, return to list, save and missing prompt use that form. |
| Same file 294–295 | Creation substitutes `CREATE_FORM_DATA`. |
| `threads/fe/state/shared.ts` 32–45 | `defaultThread` and `defaultViewThread` share `tags` and `linkedThreads`. |
| `threads/fe/state.ts` 129, 166, 380, 386, 410, 505 | `createStart` spreads the default on entry and in resets. |
| `threads/fe/state/detail.ts` 83, 124, 157, 165 | The view inherits these arrays unless fields replace them. |
| `threads/fe/state/shared.ts` 47–55 | `defaultChatThread` holds `messages` and `artifacts`. |
| `threads/fe/state/active-chat.ts` 226 | Initial data uses `defaultChatThread` itself. |
| Same file 147, 157, 250, 324, 515, 586, 602, 618 | Spreads replace `messages` and can retain `artifacts`. |
| `flows/fe/state.ts` 236–240, 259, 271, 500, 821, 835 | `CLEAR_GRAPH_WRITES` shares `pendingGraphWrites`. |
| Same file 203, 266, 821, 835, 848, 1387 | `LEAVE_VIEW` contributes only scalar fields. |
| `flows/be/system.ts` 76 and `flows/fe/state.ts` 533–534 | `GET_MODEL_CATALOG` returns `availableModels`. |
| `packages/apack-sdk/src/services/models.ts` 70–71, 77–90 | Entries share `TEXT_VISION_TOOLS` or `TEXT_TOOLS`. |
| `brain/be/repository/index.ts` 50, 190 | `rootData` can return `EMPTY_FLOW_DATA` with three arrays. |
| `brain/be/system.ts` 216, 340 | Both surface data and going back can use this fallback. |
| `logs/be/system.ts` 19, 71–73 | `GET_LOGS` can return `DEFAULT_SETTINGS` with its `excludedSources` array. |
| `exemplars/actions.ts` 56, 72, 77, 101 | `CLEAR_SELECTED` is spread into data and returned. All fields are scalar. |

Check both levels of identity. Reusing a reset must leave an unchanged form quiet. A fresh spread still has its
own identity and keeps unchanged children. The catalogue also tests sharing between distinct records in one result.
Test these within one system. A transport that serializes an answer may already deliver a fresh source.

I checked lookup tables separately. For instance `code/fe/state.ts` 1185, 1405, 1410 reads `ALL_PANELS`,
`database/fe/state.ts` 234, 257, 273 iterates `ROW_ASKS` and `flows/fe/state.ts` 97–98 clones node defaults.
The shell starts with scalar fields from `host/application/fe/layout.ts` 6–14 via `machine.ts` 1592.
These reads keep no reference to the original table. I found no required comparison of the shared defaults above
with a caller's object.

## What the handlers keep beside the state

Rerunning Appendix A.8 found the same 17 bindings in nine state files. The counts below include a reference
through a source-resolved helper. They count possible paths from distinct callbacks, including writes and closures,
once per binding. They overlap. In total 182 callbacks refer to at least one of the 17 directly or through helpers.
The declaration, name and number of callbacks are grouped by file.

| File | Bindings and callback counts |
|---|---|
| `code/be/services/open-file-watcher.ts` | 49 `nextWatcherInstanceId` (1), 50 `watcherRuntimes` (5) |
| `code/be/features/github.ts` | 62 `nextGitHubRuntimeId` (1), 63 `githubRuntimes` (32) |
| `threads/fe/state.ts` | 51 `mouseX` (2), 52 `mouseY` (2) |
| `code/fe/state.ts` | 68 `_editorSelectionGetter` (1) |
| `code/be/git-watcher-actor.ts` | 22 `stoppingWatchers` (3), 24 `watcherAbortControllers` (3) |
| `code/be/features/terminal.ts` | 73 `nextTerminalRuntimeId` (1), 74 `terminalRuntimes` (20) |
| `code/be/system.ts` | 163 `ASK_ENDS` (103, a lookup in `unwrapChildOutcome`) |
| `host/application/fe/entity-opening.ts` | 28 `nextBindingToken` (3), 29 `bindingTokens` (6) |
| `host/packs/be/system.ts` | 206 `teardowns` (1), 212 `active` (10), 213 `pendingCommits` (10) |

The last three live in a factory. The other 14 live in modules. Helpers outside these files can have storage too.
For example, 62 callbacks call `freshKey` from `packages/apack-sdk/src/fe/fresh-key.ts` 4, which increments
a module counter. In the exemplars, `entity-opening.ts` 313, 332–335 writes a captured event list. In
`terminal-restart.ts` 187, 225 the two `done` callbacks call the outside service, separately from `work`.
In `pack-install.ts` 74, 92, 110 the same service is used in all of `prepare`, `work` and `done`.

Eight host callbacks depend on the identity of a request, including through `canResetApp` at
`host/settings/be/system.ts` 142, 239–240. The tables in `host/settings/be/access.ts` 10 and
`host/packs/be/dev-access.ts` 5 live outside the nine files above. A copy loses the link to those entries.
The consumer audit covers how to preserve each delivery.

## How to read the index

I used TypeScript 5.9.3 over the five projects in Appendix A.7 of the RFC and the exemplar sources.
This found 66 apack definitions in 55 files and 20 exemplar definitions in 14 files. I followed state tables,
aliases, spreads, builders and their returned options. All configuration functions were classified. A nested
closure counts in its owning callback, except for separately registered options such as a builder's `done`.

The index gives the first line and name of each body, builder or data initializer with an outside reference.
After `<-` are the outside value names shared by the listed sites. A star marks a promise and a tilde a possible
promise. A bare `starts`, `arms` or other table name denotes a builder. `cb` denotes an inline callback.
The count by each file includes builders and data. The extra 24 callbacks using only standard built-ins beyond
their arguments and locals are listed separately. Literals, `undefined`, types and property names are excluded.
Clock, randomness, browser and I/O references count, including `Math.random`.

This is a static inventory of direct reads and captures. For the shared values and side tables I also followed
references to functions and calls with source bodies, including imported helpers. The counts make no assumption
about which branch ran. Arbitrary injected implementations, reflective dispatch and package declarations without
a source body can hide further reads. Test harnesses, templates and Vue component code are outside this handler count.

<details>
<summary>Exemplars · 85 sites with outside references in 14 files examined</summary>

```text
actions.ts  (3)
  67 data, 77 on.BACK, 100 follows.open.updated  <- CLEAR_SELECTED

entity-opening.ts  (16)
  145 data  <- givenOf
  147 entered  <- refuse options destinationProblem resolveTarget
  171 on.REFUSED, 176 on.UNLOADED, 181 on.RUNTIMES_UPDATED  <- refuse
  187 on.CHANGED  <- destinationProblem options refuse
  198 on.CHANGED  <- options refuse destinationProblem resolveTarget
  219 run.work*  <- options
  220 run.done  <- refuse
  244 on.READY, 260 on.DELIVER  <- destinationProblem options refuse
  325 starts  <- opener
  332 internal.ENTITY_OPEN_FINISHED, 333 internal.OPEN_SURFACE  <- events
  334 internal.DELIVER_ENTITY, 335 internal.NOTIFY_ERROR  <- events

flow-runs.ts  (3)
  63 data  <- given
  71 holds.log.cb, 81 run.work*  <- outside

forwarding.ts  (0)

library.ts  (34)
  206 on.FEATURE_SETTINGS_UPDATED  <- outside
  218 answers.CREATE_DOCUMENT.prepare  <- outside answered
  238 answers.CREATE_DOCUMENT.work*  <- outside
  246 answers.CREATE_DOCUMENT.done  <- diskFailure
  254 answers.UPDATE_DOCUMENT.prepare  <- outside answered
  270 answers.UPDATE_DOCUMENT.work*  <- outside
  273 answers.UPDATE_DOCUMENT.done  <- diskFailure
  280 answers.DELETE_DOCUMENT, 286 answers.GET_DOCUMENT.work*  <- outside
  287 answers.GET_DOCUMENT.done  <- diskFailure
  295 answers.CREATE_COLLECTION.prepare  <- outside answered
  304 answers.CREATE_COLLECTION.work*  <- outside
  307 answers.CREATE_COLLECTION.done  <- diskFailure
  314 answers.UPDATE_COLLECTION, 319 answers.DELETE_COLLECTION  <- outside
  324 answers.MOVE_DOCUMENT, 330 answers.GET_FOLDER_CONTENTS.work*  <- outside
  331 answers.GET_FOLDER_CONTENTS.done  <- diskFailure
  335 answers.CHECK_SYMLINKS.work*  <- outside
  339 answers.RENAME_ITEM.prepare  <- outside answered
  346 answers.RENAME_ITEM.work*  <- outside
  349 answers.RENAME_ITEM.done  <- diskFailure
  357 answers.DELETE_ITEMS.prepare  <- outside answered
  366 answers.DELETE_ITEMS.work*  <- outside
  369 answers.DELETE_ITEMS.done  <- diskFailure outside
  378 answers.MOVE_ITEMS.prepare  <- outside answered
  389 answers.MOVE_ITEMS.work*  <- outside
  392 answers.MOVE_ITEMS.done  <- diskFailure outside
  400 answers.CREATE_SYMLINK_COLLECTION  <- outside
  409 answers.UPDATE_SYMLINK_PATH.prepare  <- outside
  410 answers.UPDATE_SYMLINK_PATH.work*  <- outside
  411 answers.UPDATE_SYMLINK_PATH.done, 419 answers.EXPORT_LIBRARY  <- outside
  421 answers.IMPORT_LIBRARY  <- outside

listing.ts  (3)
  29 data  <- given
  33 run.work*  <- list
  40 data  <- given

open-files.ts  (2)
  26 data  <- given
  30 holds.watcher.acquire  <- watch

pack-install.ts  (3)
  74 answers.INSTALL_PACK.prepare  <- prepared outside
  92 answers.INSTALL_PACK.work*  <- outside PackBusyError
  110 answers.INSTALL_PACK.done  <- outside answered

saving.ts  (3)
  18 data  <- given
  22 answers.SAVE.work  <- write
  56 starts  <- tab write

staging.ts  (2)
  22 answers.STAGE_HUNK.work*  <- stage
  54 calls.commit.work*  <- commit

surface-data.ts  (1)
  45 answers.REQUEST_SURFACE_DATA.work*  <- rows

tabs.ts  (3)
  18 data  <- given
  23 loads.file.work*  <- read
  39 starts  <- tab read

terminal-restart.ts  (10)
  109 data  <- given
  127 answers.BEGIN_RESTART, 142 answers.BEGIN_RESTART  <- answered
  151 data  <- given
  170 write.work*, 187 write.done, 217 write.work*, 225 write.done  <- outside
  274 write.work*  <- outside
  284 starts  <- childDef

transaction.ts  (2)
  29 data  <- given
  34 write.work*  <- execute
```

</details>

<details>
<summary>apack · 1,004 sites with outside references in 55 files examined</summary>

```text
actions/be/system.ts  (6)
  30 on.FEATURE_SETTINGS_UPDATED  <- toMap toIdentifierSet featureSettings repository mapScalar
  53 answers.CREATE_ACTION, 63 answers.UPDATE_ACTION  <- repository
  73 answers.DELETE_ACTION  <- repository
  76 answers.IMPORT_ACTIONS  <- logger repository errorMessage
  111 answers.EXPORT_ACTIONS  <- logger exportActions

actions/fe/state.ts  (10)
  161 data  <- ACTIONS_PAGE_SIZE
  214 on.OPEN_ENTITY  <- entityIs selectActionData
  219 on.ACTION.SELECT  <- selectActionData
  223 on.VIEW_LIST  <- CLEAR_SELECTED
  233 on.ACTIONS.LOAD_MORE  <- ACTIONS_PAGE_SIZE
  269 on.TRAIL_CLICK  <- CLEAR_SELECTED
  290 on.ACTION.CREATE  <- CLEAR_SELECTED CREATE_FORM_DATA
  305 on.ACTION.SAVE, 317 follows.open.updated, 347 on.ACTION.SAVE  <- CLEAR_SELECTED

brain/be/flow-system.ts  (10)
  557 data  <- given
  573 starts  <- stepState
  581 arms.schedule.expired  <- armDelayFor nextScheduleAt
  612 setup  <- stepRegistry repository brainLogger
  672 internal.REGISTER_SCHEDULE  <- nextScheduleAt armDelayFor
  687 on.KILL_FLOW  <- completeFlow
  696 on.SET_PAUSED  <- brainLogger spawnChildNode reportError
  757 on.TRACK_EVENT  <- brainLogger repository createLogger spawnChildNode reportError
  874 on.STEP_COMPLETED, 876 on.SUBFLOW_COMPLETED  <- handleChildCompletion

brain/be/step-system.ts  (5)
  69 data  <- given
  73 run*  <- stepRegistry ownServicesForAction executeStep queueMicrotask errorMessage
  186 failed  <- errorMessage updateIfActive finishIfActive
  215 internal.STEP_SUCCEEDED, 242 internal.STEP_FAILED  <- updateIfActive finishIfActive

brain/be/system.ts  (18)
  177 on.SEND_STATE  <- within buildBrainState
  194 on.TOGGLE_INSPECT  <- isDebugEnabled setDebugEnabled featureSettings
  208 answers.REQUEST_SURFACE_DATA  <- within repository buildBrainState
  233 run  <- emptyRunningData
  238 on.SEND_STATE  <- noRootFlowError buildBrainState reportStartError
  249 on.START_BRAIN, 250 on.RESTART_BRAIN  <- emptyRunningData
  261 starts  <- flowState
  270 run  <- services rootFlowToRun noRootFlowError logger reportStartError repository loadFlowTriggers
  328 answers.OPEN_RUN_NODE  <- repository openedRun
  335 answers.GO_BACK_RUN_NODE, 343 answers.GET_RUN_NODE_DETAILS  <- repository
  359 on.KILL_BRAIN, 367 on.DATA_REPLACED  <- logger
  372 on.RESTART_BRAIN  <- logger emptyRunningData
  384 on.FLOW_COMPLETED  <- logger collectDescendantFlowIds stopActiveSubtree
  432 on.TRIGGER_BRAIN_EVENT, 435 on.HANDLE_BRAIN_EVENT  <- dispatchBrainEvent

brain/fe/state.ts  (16)
  255 arms  <- PULSE_DURATION_MS
  262 on.BRAIN_STATE  <- brainStateContext
  276 on.BRAIN_RUNTIME_ERROR  <- addRuntimeErrorData
  284 loads.surfaceData.done  <- answeredTree
  316 on.RUN_NODE_SPAWNED  <- applyRunNodeSpawn denormalizeRunNodeTree
  388 on.TRAIL_CLICK  <- trailFlow
  397 on.NODE.CLICK  <- selectAndAskDetailsData
  400 on.SELECT_AND_SHOW_FIRST_NODE  <- firstChildNode console selectAndAskDetailsData
  409 on.BRAIN_RUNTIME_ERROR  <- addRuntimeErrorData selectAndAskDetailsData
  416 on.RUN_NODE_UPDATED  <- applyRunNodeUpdate
  451 data  <- given
  456 loads.surfaceData.done  <- answeredTree
  465 data  <- given
  470 loads.openRun.done  <- runContext
  486 data  <- given
  491 loads.goBack.done  <- runContext

browser/be/system.ts  (3)
  15 on.SYNC_TABS, 18 on.SYNC_BOOKMARKS  <- repository
  23 answers.GET_SAVED_SESSION  <- repository logger

browser/fe/state.ts  (30)
  234 setup  <- window
  252 arms.tabSync.expired  <- sendSyncTabs
  258 arms.bookmarkSync.expired  <- sendSyncBookmarks
  264 arms.autocomplete.expired  <- loadHistory autocompleteHistory displayUrl
  291 calls.savedSession.done  <- normalizeSavedTabs console loadTabGroups storage
  331 calls.restoreTabs.work*  <- window
  349 calls.restoreTabs.done  <- console
  368 on.TAB.CREATE  <- window
  371 on.LINK.OPEN  <- openSurface window
  379 on.TAB.CLOSE, 382 on.TAB.SELECT, 385 on.TAB.DUPLICATE  <- window
  388 on.TAB.CLOSE_OTHERS, 395 on.TAB.TOGGLE_MUTE  <- window
  402 on.TAB.ADD_TO_GROUP  <- persistGroupsOnly
  410 on.TAB.REMOVE_FROM_GROUP  <- deleteEmptyGroups persistGroupsOnly
  419 on.GROUP.CREATE  <- getNextAvailableColor generateGroupId persistGroupsOnly
  436 on.GROUP.RENAME, 443 on.GROUP.CHANGE_COLOR  <- persistGroupsOnly
  450 on.GROUP.DELETE  <- window persistGroupsOnly
  466 on.GROUP.TOGGLE_COLLAPSE  <- persistGroupsOnly
  473 on.NAV.GO  <- navigateTo
  490 on.NAV.BACK, 491 on.NAV.FORWARD, 492 on.NAV.RELOAD  <- runNav
  493 on.NAV.STOP  <- runNav
  606 on.BOOKMARK.NAVIGATE  <- navigateTo
  617 on.IPC.TAB_CREATED  <- ensurePersistedTabId
  652 on.IPC.TAB_REMOVED  <- deleteEmptyGroups persistGroupsOnly sendSyncTabs
  671 on.IPC.TAB_UPDATED  <- isBrowserTabPersistedId recordVisitInHistory updateHistoryMetaInEntries

code/be/features/actions.ts  (2)
  11 answers.codeActions.OPEN_ACTION, 16 answers.codeActions.SAVE_ACTION  <- repository

code/be/features/commit.ts  (67)
  272 data  <- given
  283 arms.writeDebounce.expired, 328 on.CHECK  <- mergeRequest
  346 data  <- given
  347 run*  <- repositoryOf NOTHING_CHANGED changedAnything
  364 on.ASKED, 372 on.CHECK  <- mergeRequest
  429 data  <- given
  435 calls.fetchIfDue.work*  <- repositoryOf
  463 data  <- given
  464 setup  <- repositoryOf
  525 data  <- given
  530 starts  <- statusRefreshState autoFetchState
  538 run  <- registerRepository openGitRepository storedSignIn releaseRepository
  557 internal.COMMIT_TRUST  <- trustRepository afterCommit
  612 answers.commit.GET_GIT_STATUS*  <- repositoryIn COUNTED_FILES canSpeedUp FILE_MONITOR_HERE failureOf
  659 answers.commit.GET_GIT_DIFF*, 733 answers.commit.STAGE_FILES*  <- git repositoryIn
  742 answers.commit.UNSTAGE_FILES*  <- git repositoryIn
  760 answers.commit.REVERT_FILE*, 773 answers.commit.REVERT_FILES*  <- git repositoryIn Date
  788 answers.commit.RESOLVE_CONFLICT*  <- git repositoryIn
  797 answers.commit.MARK_RESOLVED*  <- git repositoryIn
  806 answers.commit.RESOLVE_ALL_CONFLICTS*  <- git repositoryIn
  822 answers.commit.MOVE_OPERATION*  <- git repositoryIn
  834 answers.commit.AMEND*  <- git repositoryIn asCommitted published undoableAfter answered
  848 answers.commit.GET_COMMIT_MESSAGE*  <- git repositoryIn
  851 answers.commit.READ_TRAILERS*, 854 answers.commit.REMOVE_TRAILER*  <- git repositoryIn
  863 answers.commit.REWRITE_COMMIT*  <- git repositoryIn rewriteOf published undoableAfter
  875 answers.commit.START_OPERATION*  <- repositoryIn git undoableAfter
  905 answers.commit.PREVIEW_MERGE*  <- git repositoryIn
  908 answers.commit.COMMIT*  <- repositoryIn asCommitted undoableAfter failureOf
  931 answers.commit.GET_ALL_BRANCHES*  <- git repositoryIn
  952 answers.commit.CHECKOUT_BRANCH*  <- repositoryIn progressDuring failureOf git remoteRefusal
  974 answers.commit.CREATE_BRANCH*  <- git repositoryIn
  987 answers.commit.PUBLISH_BRANCH*, 1002 answers.commit.PULL_BRANCH*  <- repositoryIn git progressDuring
    remoteRefusal
  1020 answers.commit.GENERATE_MESSAGE*  <- currentClient git repositoryIn featureSettings
  1043 answers.commit.PREVIEW_DISCARD*  <- git repositoryIn
  1051 answers.commit.TRUST_OWNERSHIP*  <- git repositoryIn UnsafeOwnershipError
  1075 answers.commit.TRUST_REPOSITORY*  <- git repositoryIn Cancelled
  1115 answers.commit.UNDO_LAST*  <- git repositoryIn lastUndoable published undoableAfter
  1128 answers.commit.RESTORE_DISCARDED*  <- git repositoryIn Date
  1146 answers.commit.LIST_UNTRACKED*  <- git repositoryIn
  1150 answers.commit.APPLY_HUNK*  <- git repositoryIn NOTHING_CHANGED
  1171 answers.commit.SET_UP_SIGN_IN  <- repositoryOf isHostName storedSignIn
  1193 answers.commit.STASH_PUSH*, 1202 answers.commit.CREATE_TAG*  <- git repositoryIn
  1208 answers.commit.DELETE_TAG*, 1214 answers.commit.PUSH_TAG*  <- git repositoryIn
  1220 answers.commit.RENAME_BRANCH*  <- git repositoryIn
  1230 answers.commit.SPEED_UP_STATUS*, 1239 answers.commit.STASH_LIST*  <- git repositoryIn
  1246 answers.commit.STASH_APPLY*, 1262 answers.commit.STASH_POP*  <- git repositoryIn StashConflictError
  1279 answers.commit.GET_STASH_CHANGES*, 1286 answers.commit.GET_BLAME*  <- git repositoryIn
  1289 answers.commit.STASH_DROP*, 1300 answers.commit.STASH_CLEAR*  <- git repositoryIn undoableAfter answered
  1315 answers.commit.LOG_LIST*  <- git repositoryIn LOG_PAGE
  1349 answers.commit.UPDATE_SUBMODULE*  <- git repositoryIn progressDuring
  1360 answers.commit.REVERT_COMMIT*  <- git repositoryIn
  1369 answers.commit.RESET_TO_COMMIT*  <- git repositoryIn undoableAfter
  1378 answers.commit.WORKTREE_LIST*, 1381 answers.commit.WORKTREE_ADD*  <- git repositoryIn
  1390 answers.commit.WORKTREE_REMOVE*  <- git repositoryIn

code/be/features/explorer.ts  (11)
  70 data  <- given
  73 starts  <- openFileWatcherState
  97 answers.explorer.LIST_FILES*, 101 answers.explorer.READ_FILE*  <- overFiles
  112 answers.explorer.WRITE_FILE*, 117 answers.explorer.DELETE_FILE*  <- overFiles
  122 answers.explorer.RENAME_FILE*  <- overFiles
  127 answers.explorer.CREATE_DIRECTORY*  <- overFiles
  132 answers.explorer.QUICK_OPEN_SEARCH*  <- overFiles
  134 answers.explorer.MOVE_FILES*, 144 answers.explorer.COPY_FILES*  <- overFiles

code/be/features/github.ts  (5)
  205 data  <- given
  209 on.SECRETS_CHANGED  <- clearGitHubRuntime
  212 on.github.SIGN_OUT  <- storedSignIn services SECRET githubRuntimes forgetInGit agentChildEnvironment process
  225 answers.github.GET_ACCOUNT  <- storedSignIn
  232 answers.github.SIGN_IN*  <- services SECRET githubRuntimes logger signInFailureOf

code/be/features/prompts.ts  (2)
  11 answers.codePrompts.OPEN_PROMPT, 16 answers.codePrompts.SAVE_PROMPT  <- repository

code/be/features/pull-request.ts  (28)
  222 data  <- given
  235 calls.postWriteFetch.work*  <- repositoryOf
  250 on.pr.GIT_STATUS_CHANGED  <- Date
  262 answers.pr.GET_SMART_BASE_BRANCH*  <- gitRepositoryOf
  266 answers.pr.GET_BRANCH_DIFF*  <- gitRepositoryOf compare comparisonKey answered
  286 answers.pr.GET_BRANCH_FILE_DIFF*  <- gitRepositoryOf comparisonKey compare answered
  352 answers.pr.CHECK_GITHUB_ACCESS*  <- gitHubOf gitRepositoryOf GitHubApiError
  366 answers.pr.LIST_PRS*  <- onGitHub
  382 answers.pr.CHECKOUT_PR*  <- onGitHub fetchSide baseRemoteOf
  402 answers.pr.SELECT_PR*  <- onGitHub settledDetails
  407 answers.pr.CREATE_PR*  <- onGitHub headBranchOf onNoBranch DETACHED
  433 answers.pr.MERGE_PR*  <- gitRepositoryOf gitHubOf refusedBy GitHubApiError detailsIfRead
  452 answers.pr.CLOSE_PR*  <- onGitHub
  457 answers.pr.TOGGLE_DRAFT*  <- onGitHub detailsIfRead
  471 answers.pr.CHECK_BRANCH_PR*  <- onGitHub headBranchOf shown onNoBranch
  487 answers.pr.GET_PR_AUTOFILL*  <- gitRepositoryOf autofillOf
  497 answers.pr.UPDATE_PR*  <- onGitHub detailsIfRead
  508 answers.pr.CREATE_COMMENT*, 513 answers.pr.EDIT_COMMENT*  <- onGitHub
  518 answers.pr.DELETE_COMMENT*  <- onGitHub
  524 answers.pr.GET_COMMENTS*  <- onGitHub shown logger
  536 answers.pr.GET_REVIEW_THREADS*, 540 answers.pr.REPLY_TO_THREAD*  <- onGitHub
  545 answers.pr.RESOLVE_THREAD*, 550 answers.pr.UNRESOLVE_THREAD*  <- onGitHub
  555 answers.pr.EDIT_REVIEW_COMMENT*  <- onGitHub
  560 answers.pr.DELETE_REVIEW_COMMENT*, 570 answers.pr.DELETE_BRANCH*  <- onGitHub

code/be/features/search.ts  (2)
  19 data  <- given
  34 answers.search.SEARCH_FILES*  <- FileSystemRepository

code/be/features/terminal.ts  (40)
  690 data  <- given
  699 setup  <- nextTerminalRuntimeId onConnectionEnded terminalRuntimes
  767 calls.forgetClient.work*  <- terminalRuntimes dispatchStep closeRewindHandle executeResizePlan
  786 calls.forgetClient.done  <- logger surfaceId
  798 calls.writeInput.work*  <- terminalRuntimes
  807 calls.writeInput.done  <- failTerminal
  819 calls.stoppedFitting.work*  <- terminalRuntimes dispatchStep executeResizePlan
  830 calls.stoppedFitting.done  <- logger surfaceId
  845 calls.closeRewind.work*  <- terminalRuntimes closeRewindHandle
  850 calls.closeRewind.done  <- logger
  856 calls.resizeRewind.work*  <- terminalRuntimes
  860 calls.resizeRewind.done  <- logger
  874 internal.COMMIT_CREATED  <- applyTerminalDbWrite surfaceId afterCommit
  934 internal.COMMIT_RESTARTED  <- applyTerminalDbWrite publishedTerminal surfaceId afterCommit
  974 internal.BEGIN_CLOSE  <- services recordingFor applyTerminalDbWrite surfaceId logger
  1035 internal.REMOVE_TERMINAL  <- terminalRuntimes services recordingFor applyTerminalDbWrite surfaceId logger
  1054 internal.COMMIT_RESTORED_TERMINAL  <- applyTerminalDbWrite
  1062 internal.MARK_RESTORE_FAILED  <- applyTerminalDbWrite
  1065 internal.COMMIT_KEPT  <- surfaceId
  1079 internal.PLAN_RESIZE, 1118 internal.COLLECT_CLIENT_FITS  <- planTerminalResize
  1147 internal.BROKER_EXITED  <- terminalRuntimes services recordingFor applyTerminalDbWrite surfaceId logger
  1181 internal.BROKER_EVENT  <- cwdAsReported path sanitizeTitle repository surfaceId featureSettings
    publishedTerminal statusMoves
  1281 internal.BROKER_CRASHED  <- surfaceId logger
  1307 on.terminal.STOPPED_FITTING  <- currentClient
  1317 on.terminal.APPLY_CURSOR_DEFAULTS  <- terminalRuntimes arrangeCursor
  1328 answers.terminal.CREATE_TERMINAL*  <- terminalRuntimes awaitRestore featureSettings newId EARS targetNamed
    TerminalTargetError shellFor directoryFor sanitizeTitle path dispatchStep openTerminalSession submitFor
    targetOf publishedTerminal
  1409 answers.terminal.RESTART_TERMINAL*  <- terminalRuntimes awaitRestore restartTerminalOnce
  1425 answers.terminal.CLOSE_TERMINAL*  <- terminalRuntimes awaitRestore dispatchStep targetNamed services logger
  1470 answers.terminal.RESIZE_TERMINAL*  <- currentClient terminalRuntimes dispatchStep executeResizePlan
    surfaceId
  1490 answers.terminal.RENAME_TERMINAL  <- sanitizeTitle repository surfaceId answered
  1507 answers.terminal.REFRESH_LIST*  <- awaitRestore terminalRuntimes publishedTerminal
  1512 answers.terminal.OPEN_TERMINAL_TAB*  <- awaitRestore terminalRuntimes publishedTerminal
  1519 answers.terminal.KEEP_TERMINAL*  <- terminalRuntimes awaitRestore recordsTerminals
  1537 answers.terminal.REWIND*  <- currentClient terminalRuntimes awaitRestore closeRewindHandle services
    recordingFor
  1573 answers.terminal.REWIND_SEEK*  <- terminalRuntimes awaitRestore
  1591 run*  <- terminalRuntimes featureSettings logger restoreAllTerminals endUnclaimedKeptSessions
  1612 failed  <- reportError
  1623 setup  <- terminalRuntimes
  1627 on.terminal.STATUS_SEEN  <- repository publishedTerminal surfaceId

code/be/git-watcher-actor.ts  (12)
  81 data  <- given
  84 run  <- activeOf
  93 on.WATCH  <- activeOf releaseWatcher
  106 data  <- given
  107 run*  <- watcherOf repositoryOf releaseWatcher AbortController watcherAbortControllers stopWatcherOnce logger
  146 failed  <- logger
  167 data  <- given
  168 setup  <- watcherOf repositoryOf stopWatcherOnce
  202 data  <- given
  206 run*  <- releaseWatcher stopWatcherOnce activeOf
  227 failed  <- logger
  232 on.WATCH  <- releaseWatcher

code/be/services/open-file-watcher.ts  (9)
  177 setup  <- nextWatcherInstanceId watcherRuntimes
  195 arms  <- QUIET_MS
  208 calls.initialStat.work*, 226 calls.compare.work*  <- signatureOf
  227 calls.compare.done, 245 internal.APPLY_SIGNATURE  <- applyFileSignature
  254 on.OPEN  <- path ensureChokidarWatcher
  280 on.CLOSE  <- path watcherRuntimes withoutKey
  300 answers.CHECK*  <- signatureOf

code/be/system.ts  (118)
  92 data, 107 data  <- given
  108 setup  <- releaseRepository cliLogger
  187 answers.explorer.LIST_FILES*, 188 answers.explorer.READ_FILE*  <- answered unwrapChildOutcome
  189 answers.explorer.WRITE_FILE*, 190 answers.explorer.DELETE_FILE*  <- answered unwrapChildOutcome
  191 answers.explorer.RENAME_FILE*  <- answered unwrapChildOutcome
  192 answers.explorer.CREATE_DIRECTORY*  <- answered unwrapChildOutcome
  193 answers.explorer.QUICK_OPEN_SEARCH*  <- answered unwrapChildOutcome
  194 answers.explorer.MOVE_FILES*, 195 answers.explorer.COPY_FILES*  <- answered unwrapChildOutcome
  196 answers.search.SEARCH_FILES*, 197 answers.commit.GET_GIT_STATUS*  <- answered unwrapChildOutcome
  198 answers.commit.GET_GIT_DIFF*, 199 answers.commit.STAGE_FILES*  <- answered unwrapChildOutcome
  200 answers.commit.UNSTAGE_FILES*, 201 answers.commit.COMMIT*  <- answered unwrapChildOutcome
  202 answers.commit.REVERT_FILE*, 203 answers.commit.REVERT_FILES*  <- answered unwrapChildOutcome
  204 answers.commit.PREVIEW_DISCARD*  <- answered unwrapChildOutcome
  205 answers.commit.RESTORE_DISCARDED*  <- answered unwrapChildOutcome
  206 answers.commit.TRUST_REPOSITORY*  <- answered unwrapChildOutcome
  207 answers.commit.TRUST_OWNERSHIP*  <- answered unwrapChildOutcome
  208 answers.commit.GET_ALL_BRANCHES*  <- answered unwrapChildOutcome
  209 answers.commit.CHECKOUT_BRANCH*, 210 answers.commit.CREATE_BRANCH*  <- answered unwrapChildOutcome
  211 answers.commit.PUBLISH_BRANCH*, 212 answers.commit.PULL_BRANCH*  <- answered unwrapChildOutcome
  213 answers.commit.GENERATE_MESSAGE*, 214 answers.commit.STASH_PUSH*  <- answered unwrapChildOutcome
  215 answers.commit.CREATE_TAG*, 216 answers.commit.DELETE_TAG*  <- answered unwrapChildOutcome
  217 answers.commit.PUSH_TAG*, 218 answers.commit.RENAME_BRANCH*  <- answered unwrapChildOutcome
  219 answers.commit.SPEED_UP_STATUS*, 220 answers.commit.STASH_LIST*  <- answered unwrapChildOutcome
  221 answers.commit.STASH_APPLY*, 222 answers.commit.STASH_POP*  <- answered unwrapChildOutcome
  223 answers.commit.STASH_DROP*, 224 answers.commit.STASH_CLEAR*  <- answered unwrapChildOutcome
  225 answers.commit.GET_STASH_CHANGES*, 226 answers.commit.GET_BLAME*  <- answered unwrapChildOutcome
  227 answers.commit.UPDATE_SUBMODULE*, 228 answers.commit.UNDO_LAST*  <- answered unwrapChildOutcome
  229 answers.commit.WORKTREE_LIST*, 230 answers.commit.WORKTREE_ADD*  <- answered unwrapChildOutcome
  231 answers.commit.WORKTREE_REMOVE*  <- answered unwrapChildOutcome
  232 answers.commit.RESOLVE_CONFLICT*  <- answered unwrapChildOutcome
  233 answers.commit.MARK_RESOLVED*  <- answered unwrapChildOutcome
  234 answers.commit.RESOLVE_ALL_CONFLICTS*  <- answered unwrapChildOutcome
  235 answers.commit.MOVE_OPERATION*  <- answered unwrapChildOutcome
  236 answers.commit.START_OPERATION*, 237 answers.commit.AMEND*  <- answered unwrapChildOutcome
  238 answers.commit.GET_COMMIT_MESSAGE*  <- answered unwrapChildOutcome
  239 answers.commit.READ_TRAILERS*, 240 answers.commit.REMOVE_TRAILER*  <- answered unwrapChildOutcome
  241 answers.commit.REWRITE_COMMIT*, 242 answers.commit.PREVIEW_MERGE*  <- answered unwrapChildOutcome
  243 answers.commit.LIST_UNTRACKED*, 244 answers.commit.APPLY_HUNK*  <- answered unwrapChildOutcome
  245 answers.commit.SET_UP_SIGN_IN*, 246 answers.commit.LOG_LIST*  <- answered unwrapChildOutcome
  247 answers.commit.REVERT_COMMIT*, 248 answers.commit.RESET_TO_COMMIT*  <- answered unwrapChildOutcome
  249 answers.pr.GET_BRANCH_DIFF*, 250 answers.pr.GET_BRANCH_FILE_DIFF*  <- answered unwrapChildOutcome
  251 answers.pr.LIST_PRS*, 252 answers.pr.CHECKOUT_PR*  <- answered unwrapChildOutcome
  253 answers.pr.SELECT_PR*, 254 answers.pr.CREATE_PR*  <- answered unwrapChildOutcome
  255 answers.pr.MERGE_PR*, 256 answers.pr.CLOSE_PR*  <- answered unwrapChildOutcome
  257 answers.pr.TOGGLE_DRAFT*, 258 answers.pr.CHECK_BRANCH_PR*  <- answered unwrapChildOutcome
  259 answers.pr.CHECK_GITHUB_ACCESS*, 260 answers.pr.GET_PR_AUTOFILL*  <- answered unwrapChildOutcome
  261 answers.pr.GET_SMART_BASE_BRANCH*, 262 answers.pr.DELETE_BRANCH*  <- answered unwrapChildOutcome
  263 answers.pr.UPDATE_PR*, 264 answers.pr.CREATE_COMMENT*  <- answered unwrapChildOutcome
  265 answers.pr.EDIT_COMMENT*, 266 answers.pr.DELETE_COMMENT*  <- answered unwrapChildOutcome
  267 answers.pr.GET_COMMENTS*, 268 answers.pr.GET_REVIEW_THREADS*  <- answered unwrapChildOutcome
  269 answers.pr.REPLY_TO_THREAD*, 270 answers.pr.RESOLVE_THREAD*  <- answered unwrapChildOutcome
  271 answers.pr.UNRESOLVE_THREAD*, 272 answers.pr.EDIT_REVIEW_COMMENT*  <- answered unwrapChildOutcome
  273 answers.pr.DELETE_REVIEW_COMMENT*  <- answered unwrapChildOutcome
  274 answers.terminal.CREATE_TERMINAL*  <- answered unwrapChildOutcome
  275 answers.terminal.CLOSE_TERMINAL*  <- answered unwrapChildOutcome
  276 answers.terminal.RESTART_TERMINAL*  <- answered unwrapChildOutcome
  277 answers.terminal.RESIZE_TERMINAL*  <- answered unwrapChildOutcome
  278 answers.terminal.RENAME_TERMINAL*  <- answered unwrapChildOutcome
  279 answers.terminal.REFRESH_LIST*  <- answered unwrapChildOutcome
  280 answers.terminal.OPEN_TERMINAL_TAB*  <- answered unwrapChildOutcome
  281 answers.terminal.KEEP_TERMINAL*, 282 answers.terminal.REWIND*  <- answered unwrapChildOutcome
  283 answers.terminal.REWIND_SEEK*  <- answered unwrapChildOutcome
  284 answers.codeActions.OPEN_ACTION*  <- answered unwrapChildOutcome
  285 answers.codeActions.SAVE_ACTION*  <- answered unwrapChildOutcome
  286 answers.codePrompts.OPEN_PROMPT*  <- answered unwrapChildOutcome
  287 answers.codePrompts.SAVE_PROMPT*, 288 answers.github.GET_ACCOUNT*  <- answered unwrapChildOutcome
  289 answers.github.SIGN_IN*  <- answered unwrapChildOutcome
  304 run  <- createGitHubRuntime featureSettings services resolveInitialDirectory setDebugEnabled GIT_COMMAND_LOG
    openGitRepository storedSignIn registerRepository registerWatcher openGitWatcher releaseRepository
    destroyGitHubRuntime
  349 setup  <- destroyGitHubRuntime
  352 starts  <- repositoryOwnerState gitWatcherState explorerSystem searchSystem commitSystem pullRequestSystem
    terminalSystem githubSystem actionsSystem promptsSystem
  388 calls.testCli.work*  <- testCli
  389 calls.testCli.done  <- featureSettings cliLogger
  410 on.TEST_CLI_PROVIDER  <- isCliName featureSettings
  429 on.CHECK_FOR_EXTERNAL_CHANGES  <- watcherOf
  440 on.FEATURE_SETTINGS_UPDATED  <- clearCliPathCache setDebugEnabled GIT_COMMAND_LOG repositoryOf
  480 on.SET_BASE_DIRECTORY  <- featureSettings openGitRepository storedSignIn registerRepository registerWatcher
    openGitWatcher
  565 answers.GET_CODE_START  <- featureSettings
  570 answers.commit.LIST_REPOSITORIES*  <- AppGitRepository
  577 answers.commit.WORKTREE_SWITCH*  <- repositoryOf

code/fe/features/actions/state.ts  (0)

code/fe/features/commit/state.ts  (32)
  204 loads.trailers.done, 259 calls.removeTrailer.done  <- trailerParagraph
  288 on.MESSAGE_CHANGED  <- trailerParagraph
  970 loads.stashes.done  <- sameStashes
  1146 data, 1159 data, 1172 data  <- given
  1383 on.CODE_STARTED  <- openInitialData
  1410 data  <- given
  1440 starts  <- composerState recoveryState historyState remotesState stashesState worktreesState
  1450 loads.status.done  <- failureShown applyStatus
  1492 loads.repositories.done, 1500 loads.blame.done  <- failureShown
  1509 calls.stage.done, 1516 calls.unstage.done  <- failureShown
  1523 calls.trustRepository.done, 1530 calls.trustOwnership.done  <- failureShown
  1537 calls.resolveConflict.done, 1544 calls.markResolved.done  <- failureShown
  1551 calls.resolveAllConflicts.done, 1559 calls.untracked.done  <- failureShown
  1571 calls.hunk.done  <- failureShown diffTabPath
  1584 calls.speedUp.done, 1593 calls.submodule.done  <- failureShown
  1607 calls.diff.done  <- failureShown withoutAppliedHunks diffTabPath
  1618 calls.diffRefresh.done  <- withoutAppliedHunks diffTabPath
  1628 on.commit.VIEW_DIFF  <- diffTabPath
  1637 on.CODE_STARTED  <- openInitialData
  1677 on.commit.STAGE_FILES  <- withStaged
  1681 on.commit.UNSTAGE_FILES  <- withUnstaged
  1753 on.CHILD_ERROR  <- failureShown
  1793 on.commit.REPOSITORY_CHANGED  <- bothChanges

code/fe/features/explorer/state.ts  (13)
  141 data  <- emptyTreeState
  145 calls.list.done, 174 calls.read.done, 190 calls.write.done  <- reportFailure
  199 calls.delete.done, 211 calls.rename.done, 229 calls.mkdir.done  <- reportFailure getParentDir
  246 calls.move.done  <- reportFailure getParentDir
  263 calls.copy.done  <- reportFailure
  276 on.CODE_STARTED, 332 on.explorer.SET_BASE_DIRECTORY  <- emptyTreeState
  372 on.explorer.REVEAL_IN_TREE  <- getParentDir
  410 data  <- given

code/fe/features/github/state.ts  (2)
  92 calls.signIn.done  <- SIGN_IN_REFUSALS
  115 calls.handOver.work*  <- globalThis

code/fe/features/prompts/state.ts  (0)

code/fe/features/pull-request/state.ts  (56)
  226 loads.access.done  <- accessFailureReason
  280 data  <- listStart
  322 loads.more.done  <- joined
  768 on.SYNC_BASE_DIRECTORY, 772 on.CODE_STARTED, 783 data  <- openStart
  785 starts  <- prAuthState prListState
  792 calls.branchPR.done  <- routeFailure within handleBranchPRResult
  805 calls.diff.done  <- routeFailure
  817 on.CODE_STARTED  <- openStart
  828 on.LIST_FAILED  <- routeFailure
  838 on.pr.NEW_PR  <- createStart
  867 calls.details.done  <- routeFailure enterSelectedWithDetails
  875 calls.fileDiff.done  <- handleFileDiffDone
  884 on.pr.VIEW_DIFF, 888 on.pr.FETCH_MISSING_DIFF  <- fileKey
  915 loads.initialBranchCheck.done  <- routeFailure handleBranchPRResult
  927 loads.smartBase.done  <- routeFailure refKey
  943 on.pr.REFRESH_STATUS  <- refKey
  958 data  <- createStart
  961 loads.autofill.done  <- routeFailure
  975 calls.details.done  <- routeFailure enterSelectedWithDetails
  982 calls.createPR.done  <- routeFailure selectedStart
  1028 on.pr.SET_VIEW_MODE  <- refKey requestPRDiff selectedStart
  1072 data  <- selectedStart
  1078 loads.threads.done  <- withWrites routeFailure
  1091 calls.details.done  <- routeFailure applySamePrDetails enterSelectedWithDetails
  1102 calls.comments.done  <- withWrites
  1117 calls.fileDiff.done  <- handleFileDiffDone
  1122 calls.checkoutBase.done, 1132 calls.checkout.done  <- routeFailure
  1139 calls.merge.done  <- applySamePrDetails routeFailure
  1172 calls.close.done  <- routeFailure
  1190 calls.toggleDraft.done  <- routeFailure applySamePrDetails
  1211 calls.deleteBranch.done  <- routeFailure
  1225 calls.updatePR.done  <- routeFailure applySamePrDetails
  1257 calls.createComment.done, 1263 calls.editComment.done  <- endDiscussionWrite
  1269 calls.deleteComment.done, 1275 calls.replyToThread.done  <- endDiscussionWrite
  1281 calls.resolveThread.done, 1287 calls.unresolveThread.done  <- endDiscussionWrite
  1293 calls.editReviewComment.done, 1299 calls.deleteReviewComment.done  <- endDiscussionWrite
  1320 on.pr.VIEW_DIFF, 1329 on.pr.FETCH_MISSING_DIFF  <- fileKey
  1365 on.pr.DELETE_BRANCH  <- branchDeletable
  1386 on.pr.CREATE_COMMENT  <- Date freshKey recordDiscussionWrite
  1407 on.pr.EDIT_COMMENT, 1418 on.pr.DELETE_COMMENT  <- freshKey recordDiscussionWrite
  1429 on.pr.REPLY_TO_THREAD  <- Date freshKey recordDiscussionWrite
  1450 on.pr.RESOLVE_THREAD, 1461 on.pr.UNRESOLVE_THREAD  <- freshKey recordDiscussionWrite
  1472 on.pr.EDIT_REVIEW_COMMENT, 1483 on.pr.DELETE_REVIEW_COMMENT  <- freshKey recordDiscussionWrite
  1506 on.pr.NAVIGATE_TO_HELP  <- untypedOpenSurface HOST_SETTINGS

code/fe/features/search/state.ts  (0)

code/fe/features/terminal/state.ts  (23)
  221 arms  <- BELL_FLASH_MS BELL_WINDOW_MS BELL_NOTIFY_WINDOW_MS
  248 calls.list.done  <- withFailure terminalPool
  260 calls.create.done, 276 calls.close.done, 280 calls.restart.done  <- withFailure
  284 calls.resize.done  <- withFailure applyTerminalGrid
  293 calls.rename.done, 297 calls.openTab.done, 303 calls.keep.done  <- withFailure
  307 calls.rewind.done  <- withFailure terminalPool rewindViewId
  317 calls.seek.done  <- withFailure
  389 on.terminal.CLOSED, 396 on.terminal.CRASHED  <- terminalPool
  405 on.terminal.RESTARTED, 420 on.terminal.CWD_CHANGED  <- terminalPool
  436 on.terminal.CLIPBOARD  <- window
  439 on.terminal.BELL  <- document showBellNotification
  470 on.terminal.NOTIFIED  <- document Notification
  491 on.terminal.STATUS  <- lookedAt newlyWanting document showStatusNotification terminalNameFor
  532 on.terminal.SEEN  <- needsLooking
  564 on.terminal.KEPT  <- terminalPool
  576 on.terminal.REWIND_CLOSE  <- terminalPool rewindViewId
  588 on.terminal.RESIZED  <- applyTerminalGrid

code/fe/state.ts  (67)
  480 data  <- createNavHistory
  510 starts  <- explorerState terminalState searchState commitState pullRequestState actionsState promptsState
    githubState
  524 setup  <- window terminalPool
  548 run  <- loadPersistedTabs prunePersistedTabGroups loadTabGroups storage console
  615 calls.codeStart.done  <- extractHotkeys terminalPool viewSettingsOf loadRecentFiles
  654 on.FEATURE_SETTINGS_UPDATED  <- extractHotkeys terminalPool viewSettingsOf
  699 on.explorer.FILE_CHANGED_EXTERNALLY  <- saveTabs
  778 on.CODE_ACTIONS_SHOW_TAB  <- pushTabViewHistory saveTabs addTabPatch
  791 on.CODE_ACTIONS_ACTION_SAVED  <- saveTabs
  800 on.CODE_PROMPTS_SHOW_TAB  <- pushTabViewHistory saveTabs addTabPatch
  813 on.CODE_PROMPTS_PROMPT_SAVED  <- saveTabs
  824 on.EXPLORER_FILE_READ  <- addRecentFile imageExtensions videoExtensions addTabPatch openDiffRefsOf saveTabs
  866 on.EXPLORER_FILE_SAVED  <- saveTabs
  882 on.EXPLORER_FILE_DELETED  <- removeTabs pruneEmptyTabGroups openDiffRefsOf saveTabs
  897 on.EXPLORER_FILE_RENAMED  <- renameInTabViewHistory saveTabs
  906 on.EXPLORER_ERROR  <- removeTabs pruneEmptyTabGroups openDiffRefsOf saveTabs
  923 on.EXPLORER_BASE_DIRECTORY_SET  <- loadRecentFiles
  946 on.TERMINAL_LIST_LOADED  <- addTabPatch createTerminalTab getTabbedTerminalIds saveTabs
  995 on.TERMINAL_CREATED_FOR_WINDOW  <- addTabPatch createTerminalTab saveTabs
  1008 on.TERMINAL_CLOSED_REPORT  <- removeTabs nextActiveFromHistory pruneEmptyTabGroups getTabbedTerminalIds
    saveTabs
  1038 on.TERMINAL_TAB_INFO_CHANGED  <- saveTabs
  1052 on.TERMINAL_OPEN_TAB_REQUEST  <- pushTabViewHistory saveTabs addTabPatch createTerminalTab
  1074 on.OPEN_DIFF_TAB  <- addTabPatch diffTab openDiffRefsOf saveTabs
  1081 on.ACTIVATE_DIFF_TAB  <- pushTabViewHistory saveTabs
  1089 on.REFRESH_DIFF_TAB  <- diffTabPath refreshedDiffTab
  1096 on.OPEN_FILE_TAB, 1121 on.PR_OPEN_DIFF_TAB  <- addTabPatch saveTabs
  1137 on.ADD_TAB  <- addTabPatch openDiffRefsOf saveTabs
  1148 on.SELECT_TAB  <- pushTabViewHistory saveTabs
  1155 on.UPDATE_TAB_CONTENT  <- saveTabs
  1178 on.REORDER_TABS  <- reorderTabs saveTabs
  1185 on.SELECT_PANEL  <- ALL_PANELS pushNavHistory
  1203 on.NAVIGATE_BACK  <- canGoBack goBack
  1212 on.NAVIGATE_FORWARD  <- canGoForward goForward
  1223 on.PROMOTE_PREVIEW_TAB  <- saveTabs
  1230 on.PIN_TAB, 1241 on.UNPIN_TAB, 1251 on.PIN_TAB_AT  <- deleteEmptyGroups saveTabs
  1269 on.UNPIN_TAB_AT  <- deleteEmptyGroups saveTabs
  1282 on.PIN_GROUP, 1291 on.UNPIN_GROUP  <- saveTabs
  1299 on.CREATE_GROUP  <- getNextAvailableColor Math saveTabs
  1326 on.RENAME_GROUP, 1331 on.CHANGE_GROUP_COLOR  <- saveTabs
  1336 on.DELETE_GROUP  <- nextActiveFromHistory openDiffRefsOf saveTabs
  1355 on.TOGGLE_GROUP_COLLAPSE, 1362 on.ADD_TAB_TO_GROUP  <- saveTabs
  1372 on.REMOVE_TAB_FROM_GROUP  <- deleteEmptyGroups saveTabs
  1382 on.REORDER_GROUPS  <- saveTabs
  1392 on.HOTKEY_PRESSED  <- processHotkeys
  1405 on.NAVIGATE_PREV_PANEL, 1410 on.NAVIGATE_NEXT_PANEL  <- ALL_PANELS
  1415 on.FOCUS_SEARCH  <- _editorSelectionGetter
  1437 on.OPEN_TERMINAL  <- getTabbedTerminalIds
  1457 on.OPEN_TERMINAL_TAB, 1461 on.SELECT_PANEL_TERMINAL  <- saveTabs
  1465 on.CLOSE_PANEL_TERMINAL, 1473 on.TOGGLE_PANEL_TERMINAL  <- saveTabs
  1478 on.OPEN_TERMINAL_IN_TAB  <- getTabbedTerminalIds saveTabs
  1495 on.MOVE_TERMINAL_TO_PANEL  <- nextActiveFromHistory pruneEmptyTabGroups saveTabs
  1564 on.OPEN_QUICK_OPEN_RESULT  <- addRecentFile
  1581 on.SAVE_ACTIVE_FILE  <- isEditableDiff
  1602 on.CLOSE_ACTIVE_TAB, 1628 on.CLOSE_TAB  <- terminalNameFor removeTabPatch openDiffRefsOf saveTabs
  1652 on.CONFIRM_CLOSE_TERMINAL, 1669 on.KILL_TERMINAL  <- removeTabPatch openDiffRefsOf saveTabs
  1689 on.RESTORE_PERSISTED_TABS_SETTLED  <- finalizeRestoreState console

database/be/system.ts  (11)
  70 answers.EXECUTE_QUERY*  <- ran executeQuery
  71 answers.EXECUTE_TRANSACTION*  <- busyMessage ran executeTransaction
  86 answers.GET_FLOW_RUNS, 97 answers.GET_FLOW_EVENTS  <- services logger errorMessage
  110 answers.GET_NODE_DETAILS, 120 answers.GET_BACKUP_INFO*  <- services logger errorMessage
  133 answers.GENERATE_AI_QUERY  <- currentClient featureSettings
  146 answers.EXPORT_DATABASE*  <- services logger errorMessage
  157 answers.IMPORT_DATABASE*  <- busyMessage services AppDataBusyError errorMessage logger
    UnknownBackupDatabasesError
  195 answers.RESET_DATABASE*  <- busyMessage logger services repository AppDataBusyError errorMessage
  232 data  <- given

database/fe/state.ts  (6)
  129 data  <- emptyDatabaseResults exampleQuery
  234 calls.import.done, 257 calls.reset.done, 273 on.DATABASE_REPLACED  <- ROW_ASKS emptyDatabaseResults
  310 on.SCHEMA.SELECT  <- generateQueryForSchemaItem
  316 on.AI_QUERY.GENERATE  <- console

flows/be/system.ts  (14)
  76 answers.GET_MODEL_CATALOG  <- availableModels
  77 answers.CREATE_FLOW  <- repository logger
  83 answers.UPDATE_FLOW_LABEL  <- repository
  84 answers.DELETE_FLOW  <- repository logger
  88 answers.CREATE_NODE, 92 answers.UPDATE_NODE, 93 answers.DELETE_NODE  <- repository
  94 answers.CREATE_EDGE, 99 answers.DELETE_EDGE  <- repository
  100 answers.UPDATE_EDGE, 108 answers.REINDEX_HANDLES  <- repository
  109 answers.SET_ROOT_FLOW  <- repository logger
  117 answers.IMPORT_DSL  <- logger repository validateFlowDSL formatValidationErrors compileFlowDSL
  143 answers.EXPORT_DSL  <- logger exportFlowsToDSL EARS

flows/fe/state.ts  (41)
  393 data  <- createNavHistory
  448 follows.graph.updated  <- hasPendingGraphWrites applyServerGraph
  463 follows.pendingGraph.updated  <- layoutGraph pushNavHistory CLEAR_GRAPH_WRITES
  509 calls.layout.work*  <- calculateLayoutAsync
  552 calls.createNode.done  <- settleGraphWrite freshKey trackGraphWrite hasPendingGraphWrites applyServerGraph
  650 calls.createEdge.done  <- settleGraphWrite hasPendingGraphWrites applyServerGraph
  713 calls.updateNode.done, 717 calls.deleteNode.done  <- settleGraphWrite
  721 calls.deleteEdge.done, 725 calls.updateEdge.done  <- settleGraphWrite
  729 calls.reindexHandles.done  <- settleGraphWrite
  758 on.OPEN_ENTITY  <- entityIs selectFlowData
  763 on.FLOW.SELECT, 767 on.NODE.REVEAL  <- selectFlowData
  773 on.SURFACE_STARTED, 776 on.ROOT_FLOW.SET, 781 on.DSL.IMPORT  <- freshKey
  799 on.DSL.EXPORT  <- freshKey
  815 on.NAVIGATE_BACK  <- canGoBack goBack LEAVE_VIEW CLEAR_GRAPH_WRITES selectFlowData
  829 on.NAVIGATE_FORWARD  <- canGoForward goForward LEAVE_VIEW CLEAR_GRAPH_WRITES selectFlowData
  843 on.TRAIL_CLICK  <- LEAVE_VIEW pushNavHistory
  861 on.FLOW.PREVIEW, 865 on.SELECT_ROOT_FLOW  <- selectFlowData
  869 on.FLOW.CREATE, 872 on.FLOW.DELETE, 875 on.FLOW.UPDATE_LABEL  <- freshKey
  882 on.FLOW.SELECT, 886 on.SELECT_ROOT_FLOW  <- selectFlowData
  890 on.SELECT_AND_EDIT_FIRST_NODE  <- console
  903 on.NODE.CLICK  <- isTriggerNode isHandleOccupied HANDLE_OCCUPIED_ERROR randId freshKey trackGraphWrite
  981 on.HANDLE.REINDEX  <- reindexEdges freshKey trackGraphWrite
  1011 on.NODE.DELETE  <- freshKey trackGraphWrite
  1034 on.EDGE.CONNECT  <- isTriggerNode isHandleOccupied HANDLE_OCCUPIED_ERROR randId freshKey trackGraphWrite
  1077 on.EDGE.DISCONNECT, 1095 on.EDGE.RECONNECT  <- freshKey trackGraphWrite
  1131 on.NODE.CREATE  <- randId getNodeConfig freshKey trackGraphWrite LAYOUT_CONFIG computeMaxBottom
    isTriggerNode getStepDeclaration nextHandleIndex isHandleOccupied applyNodeTypeDefaults
    layoutComponentAroundSource HANDLE_OCCUPIED_ERROR
  1238 on.NODE.CREATE_CONNECTED  <- randId getNodeConfig applyNodeTypeDefaults LAYOUT_CONFIG getStepDeclaration
    nextHandleIndex isTriggerNode isHandleOccupied HANDLE_OCCUPIED_ERROR freshKey trackGraphWrite
    layoutComponentAroundSource
  1321 on.NODE.UPDATE  <- console freshKey trackGraphWrite
  1375 on.FLOW.DELETE, 1378 on.FLOW.UPDATE_LABEL  <- freshKey
  1384 on.GO.BACK  <- LEAVE_VIEW pushNavHistory

library/be/system.ts  (22)
  158 internal.DISK_CHANGED  <- diskChanged
  161 internal.COMMIT_DELETE_ITEMS, 171 internal.COMMIT_MOVE_ITEMS  <- repository diskChanged afterCommit
  181 internal.COMMIT_UPDATE_SYMLINK_PATH  <- repository diskChanged afterCommit
  193 on.FEATURE_SETTINGS_UPDATED  <- toMap toIdentifierSet repository mapArray
  213 answers.CREATE_DOCUMENT~  <- repository symlink runDiskRefusal libraryService createDbDocument
  238 answers.UPDATE_DOCUMENT~  <- symlink diskParentOf runDiskRefusal libraryService repository updateDbDocument
  251 answers.DELETE_DOCUMENT  <- repository
  252 answers.GET_DOCUMENT*  <- withDiskRefusal libraryService
  257 answers.CREATE_COLLECTION~  <- repository symlink runDiskRefusalEmpty libraryService
  271 answers.UPDATE_COLLECTION, 272 answers.DELETE_COLLECTION  <- repository
  273 answers.MOVE_DOCUMENT  <- repository
  275 answers.GET_FOLDER_CONTENTS*  <- withDiskRefusal repository
  276 answers.CHECK_SYMLINKS*  <- repository
  277 answers.RENAME_ITEM~  <- symlink diskParentOf runDiskRefusal libraryService repository
  288 answers.DELETE_ITEMS~  <- symlink repository runDiskRefusal removeSymlinkItems commitInStep
  303 answers.MOVE_ITEMS~  <- symlink repository diskChanged runDiskRefusal moveSymlinkItems commitInStep
  322 answers.CREATE_SYMLINK_COLLECTION  <- repository resolveHomePath
  325 answers.UPDATE_SYMLINK_PATH*  <- resolveHomePath fs commitInStep
  340 answers.EXPORT_LIBRARY  <- exportLibrary
  342 answers.IMPORT_LIBRARY  <- importLibrary

library/fe/state.ts  (18)
  316 data  <- createNavHistory
  358 follows.currentFolder.updated  <- contentsKey symlinksIn folderShown
  391 follows.expandedFolders.updated  <- folderShown contentsKey symlinksIn
  427 follows.index.updated  <- tagStorage
  438 calls.contents.done  <- symlinksIn folderShown
  513 on.OPEN_ENTITY  <- entityIs editingDocumentData navigateData
  528 on.EDIT_DOCUMENT  <- editingDocumentData
  532 on.FOLDER_CHANGED  <- shownFolders contentsKey
  555 on.NAVIGATE_TO_FOLDER, 563 on.BREADCRUMB_CLICK  <- navigateData
  564 on.NAVIGATE_BACK  <- canGoBack goBack
  577 on.NAVIGATE_FORWARD  <- canGoForward goForward
  590 on.DOUBLE_CLICK_ITEM  <- navigateData editingDocumentData
  612 on.SELECT_ITEMS  <- findItemById documentItemToDTO
  630 on.RENAME_ITEM  <- findItemById
  670 on.REFRESH_FOLDER  <- contentsKey
  710 on.SAVE_DOCUMENT, 777 on.SAVE_DOCUMENT  <- tagStorage

logs/be/system.ts  (4)
  32 setup  <- onLog
  39 on.FEATURE_SETTINGS_UPDATED  <- featureSettings
  48 internal.ADD_LOG  <- randomId featureSettings effectiveExcludedSources isSourceExcluded
  70 answers.GET_LOGS  <- featureSettings DEFAULT_SETTINGS filterLogsByExcludedSources effectiveExcludedSources

logs/fe/state.ts  (1)
  80 on.CLEAR_LOGS  <- id

notes/be/system.ts  (13)
  31 run  <- repository logger
  44 on.VIEW_NOTE, 50 answers.CREATE_NOTE  <- repository
  75 answers.UPDATE_NOTE  <- repository query EARS
  127 answers.DELETE_NOTE, 192 answers.SOFT_DELETE_NOTE  <- repository
  193 answers.RESTORE_NOTE  <- repository
  194 answers.MOVE_NOTE  <- wouldNestInItself query EARS repository
  211 answers.REORDER_NOTE  <- wouldNestInItself repository
  219 answers.PERMANENTLY_DELETE_NOTE, 220 answers.EMPTY_TRASH  <- repository
  229 answers.EXPORT_NOTES  <- exportNotes
  230 answers.IMPORT_NOTES  <- importNotes

notes/fe/state.ts  (48)
  415 data  <- createNavHistory
  447 follows.tree.updated  <- hasPendingWrites applyServerTree
  460 calls.createNote.done  <- settleNoteWrite hasPendingWrites withNote reconcileContentsAfterWrites
    pruneServerContents findNearestTaskList getAncestorChain id pushNavHistory applyServerTree followed
  634 calls.updateNote.done, 638 calls.deleteNote.done  <- settleNoteWrite
  642 calls.softDeleteNote.done, 646 calls.restoreNote.done  <- settleNoteWrite
  650 calls.moveNote.done, 654 calls.reorderNote.done  <- settleNoteWrite
  658 calls.permanentlyDeleteNote.done, 661 calls.emptyTrash.done  <- settleNoteWrite
  671 on.OPEN_ENTITY  <- entityIs id openNoteData
  689 on.NOTE.SOFT_DELETE, 694 on.NOTE.RESTORE, 731 on.NOTE.MOVE  <- freshKey trackWrite
  736 on.NOTE.REORDER, 741 on.NOTE.UPDATE_CONTENT  <- freshKey trackWrite
  751 on.NOTE.UPDATE_TITLE, 764 on.NOTE.UPDATE_ICON  <- freshKey trackWrite
  777 on.NOTE.TOGGLE_FAVORITE, 806 on.TASK.TOGGLE_COMPLETE  <- freshKey trackWrite
  813 on.TASK.UPDATE_CONTENT, 823 on.TASK.UPDATE_TITLE  <- freshKey trackWrite
  836 on.TASK.DELETE, 841 on.TASK.TOGGLE_SHOW_COMPLETED  <- freshKey trackWrite
  849 on.TASK.TOGGLE_HIDE_COMPLETED_CHILDREN  <- freshKey trackWrite
  858 on.NOTE.PERMANENTLY_DELETE, 863 on.NOTE.EMPTY_TRASH  <- freshKey trackWrite
  872 on.NAVIGATE_BACK  <- canGoBack goBack
  898 on.NAVIGATE_FORWARD  <- canGoForward goForward
  924 on.TRAIL_CLICK  <- pushNavHistory id findNearestTaskList
  991 on.NOTE.CREATE, 1001 on.NOTE.CREATE_TASKLIST, 1010 on.TASK.CREATE  <- freshKey trackWrite
  1020 on.NOTE.SELECT  <- id selectNoteData
  1024 on.NOTE.OPEN  <- id openNoteData
  1028 on.NOTE.DELETE  <- freshKey trackWrite
  1040 follows.openNote.updated, 1045 follows.openTask.updated  <- applyOrHoldNoteContent
  1049 on.NOTE.SELECT  <- id selectNoteData
  1053 on.NOTE.OPEN  <- id openNoteData
  1057 on.NOTE.CREATE, 1067 on.NOTE.CREATE_TASKLIST, 1076 on.TASK.CREATE  <- freshKey trackWrite
  1086 on.NOTE.DELETE  <- freshKey trackWrite
  1091 on.NOTE.LINK_CLICKED  <- id selectNoteData
  1095 on.NOTE.REQUEST_DOCUMENT_INSERT  <- freshKey trackWrite
  1110 on.VIEW_WELCOME  <- pushNavHistory

prompts/be/system.ts  (6)
  28 on.FEATURE_SETTINGS_UPDATED  <- toMap toIdentifierSet repository mapScalar
  49 answers.CREATE_PROMPT, 59 answers.UPDATE_PROMPT  <- repository
  71 answers.DELETE_PROMPT  <- repository
  74 answers.IMPORT_PROMPTS  <- logger repository errorMessage
  109 answers.EXPORT_PROMPTS  <- logger exportPrompts

prompts/fe/state.ts  (10)
  162 data  <- PROMPTS_PAGE_SIZE
  215 on.OPEN_ENTITY  <- entityIs selectPromptData
  220 on.PROMPT.SELECT  <- selectPromptData
  224 on.VIEW_LIST  <- CLEAR_SELECTED
  234 on.PROMPTS.LOAD_MORE  <- PROMPTS_PAGE_SIZE
  270 on.TRAIL_CLICK  <- CLEAR_SELECTED
  291 on.PROMPT.CREATE  <- CLEAR_SELECTED CREATE_FORM_DATA
  306 on.PROMPT.SAVE, 318 follows.open.updated, 348 on.PROMPT.SAVE  <- CLEAR_SELECTED

threads/be/system.ts  (19)
  74 on.FEATURE_SETTINGS_UPDATED  <- featureSettings toMap toIdentifierSet repository mapScalar mapArray
  120 on.VIEW_THREAD  <- repository
  123 on.INTERACTIVE_MSG_RESPONSE  <- repository generateAsideText write logger
  148 on.REVERT_THREAD, 198 on.SUMMARIZE_THREAD  <- repository stopActiveThreadTurns logger
  237 on.TOGGLE_COMPACTED  <- repository
  240 on.DELETE_MESSAGE  <- repository write
  257 answers.CREATE_THREAD  <- reported reportThreadOperationError repository
  269 answers.UPDATE_THREAD_FIELD  <- reported logger RepositoryError RepositoryErrorCode
    reportThreadOperationError repository
  281 answers.UPDATE_THREAD_STATUS, 293 answers.SET_THREAD_PARENT  <- reported logger reportThreadOperationError
    repository
  301 answers.DELETE_THREAD  <- stopActiveThreadTurns reported logger reportThreadOperationError repository
  309 answers.EXPORT_THREADS  <- exportThreads
  310 answers.IMPORT_THREADS  <- importThreads
  315 answers.GET_CHAT_START  <- repository
  316 answers.OPEN_THREAD_CHAT  <- services logger errorMessage
  324 answers.USER_MSG, 385 answers.USER_COMMAND  <- currentClient repository logger
  449 answers.FORK_THREAD  <- currentClient repository services isRefusal logger

threads/fe/state.ts  (24)
  246 data  <- createNavHistory
  250 run  <- getInitialView createNavHistory
  257 setup  <- window mouseX mouseY
  267 starts  <- threadsCatalogState threadsActiveChatState threadsTabBarState threadsDetailState
  276 calls.chatStart.done  <- extractChatSettings loadTabsFromStorage loadThreadTabGroups
  322 on.FEATURE_SETTINGS_UPDATED  <- extractChatSettings
  330 on.OPEN_ENTITY  <- entityIs viewHeaderStart pushNavHistory
  342 on.SELECT_THREAD  <- viewHeaderStart pushNavHistory
  356 on.SHOW_THREAD, 364 on.OPEN_THREAD_CHAT  <- pushNavHistory
  377 on.SHOW_CREATE_FORM  <- createStart pushNavHistory
  384 on.SHOW_CREATE_FORM_AS_CHILD  <- createStart
  391 on.VIEW_LIST, 395 on.VIEW_KANBAN, 399 on.VIEW_DASHBOARD  <- pushNavHistory
  403 on.NAVIGATE_BACK, 405 on.NAVIGATE_FORWARD  <- navigateHistory
  407 on.TRAIL_CLICK  <- pushNavHistory createStart
  414 on.HOTKEY_PRESSED  <- processHotkeys mouseX mouseY
  487 run  <- persistDashboardView
  493 run  <- persistListView
  499 run  <- persistKanbanView
  505 data  <- createStart
  532 data  <- viewHeaderStart

threads/fe/state/active-chat.ts  (19)
  225 data  <- defaultChatThread
  242 calls.opened.done  <- within defaultChatThread
  291 data  <- openStart
  297 follows.messages.updated  <- applyMessageUpdate messagesOf
  319 on.CLOSE_IF_MATCHING  <- defaultChatThread
  334 on.MESSAGE_TEXT_APPENDED  <- finishedRun messagesOf
  364 on.MESSAGE_BLOCK_TEXT_APPENDED  <- messagesOf
  394 on.DISMISS_MESSAGE  <- pruneMessageStore messagesOf
  420 data  <- MESSAGE_PAGE_SIZE
  425 follows.chat.updated, 436 on.SET_WRITES_LOCKED  <- applyChatPage
  450 on.LOAD_MORE_MESSAGES, 460 on.OPEN_MESSAGE  <- MESSAGE_PAGE_SIZE
  483 on.SETTINGS_UPDATED  <- extractChatSettings resolveDefaultModePhase
  507 on.OPEN_CHAT  <- within defaultChatThread openStart
  581 on.CLEAR_THREAD, 597 on.NEW_THREAD_IN_PROJECT  <- resolveDefaultModePhase defaultChatThread
  613 on.NEW_THREAD_NO_PROJECT  <- resolveDefaultModePhase defaultChatThread
  657 on.RESPOND_TO_BLOCK_INTERACTION  <- console

threads/fe/state/catalog.ts  (23)
  232 data  <- emptyLists
  257 arms  <- NEW_THREAD_ANIMATION_MS
  260 arms.newThreadFlag.expired  <- patchThread
  279 follows.list.updated, 293 follows.archived.updated  <- applyOrHoldLists
  308 follows.recent.updated  <- applyOrHoldLists
  341 calls.created.done, 377 calls.statusWrite.done  <- settleCatalogWrite
  381 calls.fieldWrite.done, 393 calls.deleteWrite.done  <- settleCatalogWrite
  397 calls.parentWrite.done  <- settleCatalogWrite
  402 on.SETTINGS_UPDATED  <- recentArgs
  409 on.CREATE_THREAD_SUBMIT  <- freshKey beginWrite
  414 on.VIEW_FIELD_WRITE  <- beginWrite patchThread
  437 on.UPDATE_THREAD_STATUS  <- freshKey beginWrite
  442 on.RENAME_THREAD  <- freshKey beginWrite patchThread
  453 on.DELETE_THREAD  <- freshKey beginWrite
  458 on.TOGGLE_VIEW_ARCHIVE  <- threadStore
  472 on.ARCHIVE_THREAD, 483 on.UNARCHIVE_THREAD  <- freshKey beginWrite removeThread
  493 on.UNPIN_THREAD, 504 on.PIN_THREAD  <- freshKey beginWrite patchThread
  515 on.SET_THREAD_PARENT  <- freshKey beginWrite

threads/fe/state/detail.ts  (9)
  155 on.OPEN_DETAIL, 165 data  <- detailStart
  170 follows.detail.updated  <- applyServerDetail
  182 follows.detailMessages.updated  <- applyMessageUpdate messagesOf
  204 on.SET_WRITES_LOCKED  <- applyServerDetail
  215 on.OPTIMISTIC_FIELD  <- headerOf
  227 on.UPDATE_THREAD_FIELD  <- freshKey
  244 on.MESSAGE_TEXT_APPENDED  <- finishedRun messagesOf
  274 on.MESSAGE_BLOCK_TEXT_APPENDED  <- messagesOf

threads/fe/state/tab-bar.ts  (22)
  155 follows.tabs.updated  <- dropTab applyServerTab saveTabsToStorage
  183 on.RESTORE_TABS, 189 on.ENSURE_TAB  <- syncTabs
  198 on.DROP_TAB  <- dropTab
  202 on.SET_WRITES_LOCKED  <- cleanupAndPersistGroups applyServerTab syncTabs
  276 on.SELECT_TAB  <- saveTabsToStorage
  280 on.CLOSE_TAB, 300 on.CLOSE_ACTIVE_TAB  <- cleanupAndPersistGroups syncTabs
  325 on.REORDER_TABS, 332 on.PIN_TAB_AT, 342 on.UNPIN_TAB_AT  <- saveTabsToStorage
  352 on.CREATE_TAB_GROUP  <- getNextAvailableColor crypto saveTabsToStorage saveThreadTabGroups
  372 on.RENAME_TAB_GROUP, 377 on.CHANGE_TAB_GROUP_COLOR  <- saveThreadTabGroups
  382 on.TOGGLE_TAB_GROUP_COLLAPSE  <- saveThreadTabGroups
  387 on.ADD_TAB_TO_GROUP, 395 on.ADD_TAB_TO_GROUP_AT  <- saveTabsToStorage saveThreadTabGroups
  408 on.REMOVE_TAB_FROM_GROUP  <- saveTabsToStorage
  413 on.UNGROUP_ALL_IN_GROUP  <- saveTabsToStorage saveThreadTabGroups
  420 on.CLOSE_ALL_IN_GROUP  <- saveThreadTabGroups syncTabs
  439 on.PIN_TAB_GROUP, 446 on.UNPIN_TAB_GROUP  <- saveTabsToStorage saveThreadTabGroups

host/application/be/system.ts  (7)
  46 setup  <- commandsFromDocuments queueMicrotask documentRepository
  75 on.SET_SURFACE_VISIBILITY  <- splitRef appState surfaceVisibility registry
  81 on.SET_LAST_ACTIVE_SURFACE  <- splitRef appState
  90 on.COMMANDS_CHANGED  <- commandsFromDocuments
  94 on.SEND_STATE  <- surfaceVisibility registry commandsFromDocuments
  106 answers.ENTITY_EXISTS  <- boundEars
  109 answers.COMPLETE_ONBOARDING  <- appState

host/application/fe/entity-opening.ts  (10)
  143 on.OPEN_ENTITY  <- newCall refuse options catalog destinationProblem selectEntityDestination entityTypeOf
    getEligibleSurface bindings bindingIdentityOf
  180 on.REFUSED, 186 on.UNLOADED, 192 on.RUNTIMES_UPDATED  <- refuse
  199 on.CHANGED  <- destinationProblem options refuse
  212 on.CHANGED  <- options refuse catalog destinationProblem selectEntityDestination entityTypeOf
    getEligibleSurface bindings bindingIdentityOf
  241 run*  <- client refuse
  252 failed  <- refuse errorMessage
  271 on.READY  <- destinationProblem options refuse bindingIdentityOf bindings
  292 on.DELIVER  <- destinationProblem options getEligibleSurface catalog bindings refuse

host/application/fe/machine.ts  (28)
  263 data  <- given
  289 starts  <- entityOpeningState packLoaderState
  293 setup  <- runtime catalog listenHotkeys target listenMouse
  311 on.ONBOARDING_COMPLETE  <- saved chatRestored
  319 on.CLOSE_DEV_LETTER  <- packs
  341 on.CLIENT_CONNECTED  <- applyShellState
  360 run*  <- notify UNREACHABLE client
  367 on.CLIENT_CONNECTED, 385 on.CLIENT_CONNECTED  <- applyShellState
  405 on.SURFACE_DECLARATIONS_CHANGED  <- selectedDefaultSurfaceId packs getEligibleSurface catalog currentSurface
    unavailable packFrontendsPending splitRef refusal selectSurfaceDeclaration senderSuffix
  524 on.PACK_FRONTENDS_SETTLED  <- catalog unavailable refusal selectSurfaceDeclaration senderSuffix
  613 on.PACK_FRONTEND_LOADED  <- packs getEligibleSurface catalog selectSurfaceDeclaration
  691 on._COMMIT_PACK_FRONTEND  <- withHostLast selectedDefaultSurfaceId
  791 on.PACK_SURFACES_UNLOADED  <- splitRef selectedDefaultSurfaceId
  870 on.OPEN_SURFACE  <- supersedeWaitingOpens unavailable refusal selectSurfaceDeclaration catalog
    checkEntityOpening entityOptions currentSurface packFrontendsPending
  929 on.SEND_TO_SURFACE  <- refusal unavailable selectSurfaceDeclaration catalog senderSuffix currentSurface
    packFrontendsPending
  980 on.OPEN_SURFACE_FROM_APP  <- isPlainObject
  995 on.DELIVER_SURFACE_EVENTS  <- currentSurface runtime refusal
  1032 on.SELECT_SURFACE  <- supersedeWaitingOpens currentSurface saved chatRestored historyAfter
  1060 on.SELECT_SURFACE_BY_SHELL  <- currentSurface saved chatRestored historyAfter
  1084 on.RESIZE_PANEL  <- saved resized
  1088 on.TOGGLE_INSPECTION_PANEL  <- saved inspectionToggled
  1092 on.MAXIMIZE_CHAT  <- saved chatMaximized
  1096 on.RESTORE_CHAT  <- saved chatRestored
  1100 on.SWITCH_SURFACE_UP, 1110 on.SWITCH_SURFACE_DOWN  <- neighbourOf surfaceNavigationItems catalog packs
  1130 on.FORWARD_HOTKEY  <- packs
  1151 on.PROCESS_GLOBAL_HOTKEY  <- processHotkeys

host/application/fe/pack-frontends.ts  (1)
  53 run*  <- client Cancelled errorMessage packFrontends

host/help/be/system.ts  (4)
  23 setup  <- onPackCatalogChanged
  25 on.GET_HELP, 28 on.CLIENT_CONNECTED, 33 internal.CATALOG_CHANGED  <- getPackHelp

host/packs/be/system.ts  (27)
  292 setup  <- active pendingCommits
  304 calls.checkForUpdates.work*  <- checkForUpdates getAppVersion
  305 calls.checkForUpdates.done  <- emitPacksList registry console
  312 internal.COMMIT_INSTALL, 334 internal.COMMIT_UPDATE  <- runWithBufferedBus activationProblem registry
    afterCommittedOperation emitPacksList
  356 internal.COMMIT_UNINSTALL  <- clearPackRequireCache afterCommittedOperation emitPacksList registry
  369 internal.COMMIT_DISABLE  <- afterCommittedOperation emitPacksList registry
  379 internal.COMMIT_ENABLE  <- runWithBufferedBus afterCommittedOperation emitPacksList registry
  396 internal.EMIT_ENABLED  <- afterCommittedOperation
  402 internal.EMIT_LIST  <- afterCommittedOperation emitPacksList registry
  408 internal.COMMIT_DEV  <- runWithBufferedBus afterCommittedOperation publishPacksList registry
  424 on.SEND_STATE  <- publishPacksList registry
  428 on.GET_INSTALLED_PACKS  <- emitPacksList registry
  438 on.PREVIEW_PACK_CONTENT  <- previewPackContent errorMessage
  446 on.IMPORT_PACK_CONTENT  <- toContentSelection previewPackContent applyRecord importCompiledContent
    appliedContent errorMessage
  486 on.RESTORE_CONTENT_ITEM  <- contentKeySelection reportError compiledDirOf registeredContentKeys
    describeContentKey applyRecord importCompiledContent appliedContent emitPacksList registry
  538 on.DISMISS_CONTENT_OFFER  <- appliedContent emitPacksList registry
  551 on.DELETE_CONTENT_ITEM  <- appliedContent contentEntity removeContentEntity reportError emitPacksList
    registry
  567 answers.INSTALL_PACK*  <- registry operationInProgress DisposableStack console resolveInstallSourceKind
    busTarget runInstall resolveAppEnvironment getAppVersion PACK_SNAPSHOT_FORMAT HOST_PACK_ID packRecord
    PackBusyError acceptInstalledPack recordInstalled teardownPack commitInStep isRefusal Cancelled errorMessage
  639 answers.REPLACE_PACK*  <- registry operationInProgress DisposableStack console resolveInstallSourceKind
    busTarget runInstall resolveAppEnvironment getAppVersion PACK_SNAPSHOT_FORMAT HOST_PACK_ID PackBusyError
    acceptInstalledPack recordInstalled teardownPack commitInStep isRefusal Cancelled errorMessage
  705 answers.RESTORE_PACK*  <- HOST_PACK_ID PACK_ID_PATTERN registry operationInProgress DisposableStack busTarget
    resolveAppEnvironment restoreShippedPack getAppVersion PACK_SNAPSHOT_FORMAT acceptInstalledPack commitInStep
    isRefusal Cancelled errorMessage
  760 answers.UNINSTALL_PACK*  <- HOST_PACK_ID isInstalled registry operationInProgress DisposableStack console fs
    path resolveAppEnvironment runUninstall teardownPack busTarget commitInStep isRefusal Cancelled errorMessage
  787 answers.UPDATE_APP_PACK*  <- registry operationInProgress DisposableStack busTarget resolveAppEnvironment
    updateShippedPack getAppVersion PACK_SNAPSHOT_FORMAT packRecord acceptInstalledPack commitInStep isRefusal
    Cancelled errorMessage
  847 answers.UPDATE_PACK*  <- packRecord registry operationInProgress DisposableStack console busTarget
    installPackFromGitHub getAppVersion PACK_SNAPSHOT_FORMAT acceptInstalledPack recordUpdateInstalled teardownPack
    commitInStep isRefusal Cancelled errorMessage
  915 answers.TOGGLE_PACK_ENABLED*  <- HOST_PACK_ID registry teardowns reportError operationInProgress isInstalled
    commitInStep packRecord Cancelled DisposableStack resolveAppEnvironment errorMessage setPackEnabled
    teardownPack busTarget prepareActivatePack
  1006 answers.DEV_RELOAD*  <- resolveAppEnvironment isDevPackRequestAuthorized registry DisposableStack
    preparePackReload commitInStep isRefusal Cancelled errorMessage
  1030 answers.DEV_INSTALL*  <- resolveAppEnvironment isDevPackRequestAuthorized prepareDevPackInstall registry
    commitInStep DevPackBusyError isRefusal Cancelled errorMessage

host/packs/fe/machine.ts  (0)

host/settings/be/system.ts  (17)
  169 run  <- appliedFeatureSettings
  170 setup  <- _isFlushingUnitCommit queueMicrotask preferences
  193 answers.GET_SETTINGS  <- preferences stored
  197 answers.RECOVER_SETTINGS  <- change busyReason settingsRequestAdmin preferences
  202 answers.UPDATE_SETTINGS  <- change busyReason settingsRequestAccess stored
  206 answers.REPLACE_SETTINGS  <- change busyReason settingsRequestAdmin stored
  210 answers.RESET_SETTINGS  <- change busyReason settingsRequestAccess stored
  214 answers.RESET_ALL_SETTINGS  <- change busyReason settingsRequestAdmin stored
  221 on.SECRETS_CHANGED  <- sendSecrets
  224 on.SEND_STATE  <- broadcastSettings sendSecrets
  235 on.PACK_CHANGED  <- broadcastSettings tellChangedFeatures
  239 on.RESET_APP  <- canResetApp
  249 internal.SETTINGS_WRITTEN  <- broadcastSettings tellChangedFeatures
  261 run  <- broadcastSettings
  273 internal.DATA_REPLACED  <- broadcastSettings tellEveryFeature
  292 run*  <- hostService broadcastSettings tellEveryFeature
  302 failed  <- AppDataBusyError broadcastSettings tellChangedFeatures tellEveryFeature logger errorMessage

host/settings/fe/machine.ts  (13)
  118 data  <- freshContentImport createHelpContext
  134 on.HELP_CATALOG, 135 on.HELP.OPEN, 136 on.HELP.READ  <- reduceHelp
  137 on.HELP.BACK, 138 on.HELP.SEARCH  <- reduceHelp
  141 on.FEATURE.SELECT  <- splitRef console
  324 on.PACK_CONTENT.CANCEL, 327 on.PACK_CONTENT.RESET_STATUS  <- freshContentImport
  352 on.APP_RESET_COMPLETE, 356 on.APP_RESET_FAILED, 368 run*  <- io
  369 failed  <- io
```

</details>

<details>
<summary>Other uses of built-ins in apack · 24 additional callbacks</summary>

```text
brain/be/system.ts:438 on.PAUSE_BRAIN  <- Object
brain/be/system.ts:465 on.RESUME_BRAIN  <- Object
code/be/features/terminal.ts:917 internal.ATTACH_RESTARTED  <- Boolean
code/be/features/terminal.ts:1141 internal.REMOVE_REWIND  <- Object
code/be/services/open-file-watcher.ts:293 on.CHECK_ALL  <- Object
code/fe/features/commit/state.ts:985 calls.stashFiles.args  <- Number
code/fe/features/commit/state.ts:1055 on.TOGGLE_STASH_FILES  <- String
code/fe/features/commit/state.ts:1153 failed  <- Error String
code/fe/features/commit/state.ts:1166 failed  <- Error String
code/fe/features/commit/state.ts:1178 failed  <- Error String
code/fe/features/commit/state.ts:1796 on.commit.SHOWN  <- Object
code/fe/features/commit/state.ts:1830 on.commit.REPOSITORY_CHANGED  <- Object
code/fe/features/explorer/state.ts:284 on.explorer.REFRESH_TREE  <- Object
code/fe/state.ts:1560 on.SELECT_QUICK_OPEN_RESULT  <- Math
database/fe/state.ts:165 calls.transaction.done  <- Boolean
flows/fe/state.ts:433 follows.list.updated  <- Object
flows/fe/state.ts:514 calls.layout.done  <- Object
host/application/fe/machine.ts:780 on.PACK_RUNTIMES_UPDATED  <- Object
host/settings/fe/machine.ts:198 on.PACK_CONTENT_PREVIEW  <- Object
host/settings/fe/machine.ts:291 on.PACK_CONTENT.CONFIRM_IMPORT  <- Object
library/fe/state.ts:454 calls.symlinks.done  <- Object
library/fe/state.ts:662 on.CREATE_SYMLINK  <- Boolean
library/fe/state.ts:770 failed  <- Error String
threads/fe/state/tab-bar.ts:269 on.OPTIMISTIC_FIELD  <- Boolean
```

</details>

[Return to the row 18 audit](audit.md)
