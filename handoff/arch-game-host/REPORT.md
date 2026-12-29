# The game host, shared

Branch `agent/arch-game-host-s8a1`, cut from `aa60f46d`. All seven steps are built, in order, each one or more commits, so any prefix can be taken. The three decided behaviours are in. Nothing else a user or a game can see was changed on purpose; the small effects I know of are listed under "Worth knowing".

Findings 1 and 3 were reproduced in a real browser on unchanged code before any fix.

## Steps

### 1. One worker host (`64b8dfc8`)

- **Moved:** message dispatch, layout and pose returns, the start wait and failure reporting went from `apps/editor/src/services/game-worker-host.ts` and `apps/player/src/worker-host.ts` to `createGameWorkerHost` in `packages/bridge/src/game-worker-host.ts`. The lint boundaries allow it (pure code, no React or Babylon), and the package map now names it.
- **Stayed in each app:** the `new Worker(new URL(…))` line, the wording of failures and prewarming.
- **Options that remain:** when the start wait begins (Play: at once; player: when the boot adopts the worker), and whether a start error also reaches the page's own error handlers (it does in the player, as before).
- **Tests:** `packages/bridge/src/game-worker-host.test.ts`, 8 cases, pins existing behaviour. Both hosts' test files passed unchanged.

### 2. An uncaught error after the start (`7a960884`)

- **Now:** the shared host has one rule: after the start it is no failure, and the game goes on.
- **The player's channel for it:** the worker already sends the error as a `runtime.uncaught` diagnostic. The player records it once in its diagnostics, which a Preview Build shows in the Session Report. In an exported game it reaches the browser's console, as the page's own copy of the error always did.
- **Unchanged:** a worker that never starts, one that errors before it starts, an unreadable message, and an infinite loop.
- **Failed first:** the same case in both hosts' test files (Play's existed already and passed; the player's failed), and one in `boot.test.ts`. In the browser an exported game whose script throws from a timer showed the error screen before, and keeps running now. That spec was a throwaway and is not on the branch.
- **Docs:** `docs/publishing/index.md`, `bridge.md`, `exporter.md`.

### 3. Stats (`a57580c3`)

- **Moved:** `mergeStatsCommand` and `mergeFpsSample` in `packages/debugger/src/stats.ts`, with the type `GameStats`. Play adds the frame id and live counts; the player adds draws and memory.
- **Tests:** 3 new cases in `stats.test.ts`, pin existing behaviour. `hud.test.ts` and `play-session.test.ts` passed unchanged.

### 4. A failed Scene load (`504034c9`)

- **Now:** `sceneLoadFailure` in `packages/render/src/scene-load-readiness.ts` gives code, message and Scene to both. The player's old code is gone.
- **Failed first:** 2 new cases in `boot.test.ts` (a failed load, a lost graphics context) and 1 changed expectation. `play-session-actors.test.ts` already held Play's codes and needed no change.
- **Reference:** `render.md`. No user page named the old code.

### 5. Stop runs the game's end (`31b8b5e4`)

- **Player:** a deliberate stop releases the view at once, posts `stop`, and keeps the worker and save server until `runtimeStopped` or 3 seconds. What the ending game saves, logs and reports still arrives, as in Play. Play and the player share this as `endGameWorker` in `packages/bridge`.
- **Editor:** the frame and its save host stay until the player answers with a new message, `PREVIEW_STOPPED_MESSAGE`, or 3 seconds pass. It waits for nothing when the game had not started. Meanwhile the preview's overlay stays, with Stop disabled, as it already does while a recording ends.
- **Failed first:** 2 of 3 new cases in `boot.test.ts` (the third pins that a failure still ends the worker at once), and the browser test "Stop runs Event On End in Play and in a Preview Build, and the next start finds what it saved" in `save-game-parity.spec.ts` (27 s; on `main` the preview's save was lost while Play's was kept).
- **Changed tests:** two `boot.test.ts` cases now wait for the end before they expect the worker gone.
- **Docs:** `preview-build.md`, `event-on-end.md`, `game-instance.md`, `bridge.md`, `exporter.md`.

### 6. Content messages (`a055dca4`)

- **One builder:** `packedPlayControls`, now also for Play's first load. The three builders in `play-content.ts` are gone; nothing else in that file changed but its imports.
- **One reader:** `applyRuntimeContentControl` in `source-content-control.ts`, used by the worker for every type except scripts and the navigation mesh, and by `applyRuntimeSourceControl`. It is a function of its own because it must run at once: through the asynchronous one, an error in it would have reached the page differently.
- **In the page:** `bootRuntimeInProcess` in `packages/runtime` starts a runtime from the message list, for both hosts.
- **Tests:** `in-process-boot.test.ts`, 4 cases, and 2 in `hydrate.test.ts`, which replace the three removed with the builders. Two cases of `play-session.test.ts` give their messages in one list now, since the function they call takes one; what they expect is unchanged.

### 7. One way to the game (`f7aacf76`, `41aced7d`, `26a83fbc`)

- **(a) and (b):** `packages/runtime/src/runtime-port.ts` has `runtimePort`, `viewToRuntimeCallbacks` and, for the Scene and streaming readiness both hosts also wired by hand, `readinessToRuntime`. Play keeps its two Simulation checks on top.
- **Different from the plan:** the port has one `send(control)` instead of one method per message. The table that maps a message to its runtime call is then the one the worker uses too, so the two cannot differ, and a message without an entry does not compile.
- **(c):** `gameLoadControl` in `packages/bridge/src/game-load.ts`. Its type names every field; a host that sends none says `undefined`. A test holds that leaving out the Timeline Clips does not compile. I compared the start messages before and after: the same in 76 player boots and 6 Play cases.
- **Tests:** `runtime-port.test.ts`, 22 cases: each callback gives a worker, the worker's runtime and an in-process runtime the same call. `game-load.test.ts`, 2 cases. They pin existing behaviour.

New unit cases take under 0.15 s each. Loading the worker for `runtime-port.test.ts` takes about 1.7 s, once, with a limit of 60 s.

## Callers of `stopPlayer`

| Caller | Kind |
| --- | --- |
| `haltWithError` through `haltPlayback`: a failed Scene load | failed, ends at once |
| `haltWithError`: an infinite loop | failed, ends at once |
| `haltWithError`: a worker that cannot run | failed, ends at once |
| `restartStartup` through `haltPlayback`: the one restart after lost graphics while starting | failed, ends at once |
| `stop` of the player's handle, from `main.ts`: the editor's Stop of a Preview Build | deliberate |
| The same, from `main.ts`: Quit Game in an exported game. The game has already ended itself and saved; a second `stop` does nothing in the runtime. | deliberate |
| The same, from `main.ts`: a stop that arrives while the game is still starting | deliberate |
| The same, from the test hook | deliberate |

## Worth knowing

- **A worker that dies without a word.** If a browser ended a running worker with only an error event, a Preview Build or an exported game would now stand still, as Play does, where it showed the error screen before. I found no such case and cannot tell one from an ordinary error by the event. A page can notice it, since the worker stops answering frames, which is logged. Options: leave it (my recommendation, as it follows the decision); or end the game when a frame stays unanswered for a set time after an error, which would be new behaviour in Play too.
- **Stop can take up to 3 seconds** in a Preview Build whose Event On End hangs. The editor's Scenes return after that.
- **After Stop, Play's worker host hears nothing more** from a terminated worker, as the player's already did.
- **Play sends no empty Water message** at its start any more when a game has no Water. The runtime has none by default.

## Not built

- The frame pump (step 4 of finding 11) and the source tracker (finding 12), as asked.
- `play-session-sources.ts` and the player's `publishAssetStates` and `receivePreload` still choose between worker and runtime by hand. They belong to finding 12.

## Checks

Two commits matter here. `26a83fbc` is the head of the code. It differs from `41aced7d` only in one test file, so product code is the same in both.

| Check | Commit | Result |
| --- | --- | --- |
| Browser: 103 specs, every one that plays, previews, exports, saves, or uses a worker or the Session Report | `41aced7d` | 254 passed, 3 skipped, 0 failed, no retries needed |
| Unit tests of changed files and of the tests that use them, 68 files | `41aced7d` | 1,607 passed, 12 skipped, 0 failed |
| `apps/player/src/hydrate.test.ts` with 7 other files | `41aced7d` | 105 passed |
| The 11 test files this branch changes and the two always-run tests | `26a83fbc` | 296 passed |
| Type checks: bridge, runtime, player, editor, debugger, exporter, render | `41aced7d`; runtime again on `26a83fbc` | pass |
| eslint on changed files, and `pnpm lint:promises` | `41aced7d`; the changed test file again on `26a83fbc` | 0 problems |
| Policy tests and the public hygiene check | `26a83fbc` with this report | pass |

- **Skipped in the browser:** the frame cost and GPU step measurements in Play, and the 20-cycle Simulation test. They skip themselves in an ordinary run. The route and performance specs that the Playwright configuration leaves out were not run.
- **Browser used:** desktop Chromium, an older build than the pinned Playwright asks for. WebKit and an iPad were not tried.
- **Not run:** the full CI. There is no pull request.
