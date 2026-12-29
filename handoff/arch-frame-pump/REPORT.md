# The shared frame pump

Branch `agent/arch-frame-pump-s8a7`, cut from `dd83e819`, the code's head of `agent/arch-compile-followups-s8a6`. All four steps are built. The code's head is `6ee06bb5`. Nothing a user or a game can see was changed on purpose.

## Where Play and the player differ

Each host keeps what it did. The first three are arguments of the shared part, the rest stay in the hosts.

| # | Case | Play | Exported game and Preview Build | What a user could see | I would keep |
| --- | --- | --- | --- | --- | --- |
| 1 | The log line about an unanswered frame | "Play went on with the next frame." | "it went on with the next frame." | The wording | The player's, for both |
| 2 | A frame, run in the page, that stops the game | Still reads the Stats if their second is over | Reads nothing more | Nothing: the overlay is closing | The player's |
| 3 | In the page: a load finishes with a pose while an earlier one still waits for its pose | Shows both at once, in order | Shows the new one, and the earlier one with the next frame | One frame's delay, and only if a pose could not be copied | Play's: it keeps the order |
| 4 | A hidden page | Pauses the game, and still sends a frame if the view asks for one | Pauses the game and sends no frames | Nothing: a browser asks for no frames then, and a paused game runs no logic | The player's |
| 5 | The first frame after a pause | Carries no elapsed time | Preview Build: as Play. Exported game: carries one frame's time, since frames went on during the pause | The game is one frame's time further | Play's |
| 6 | Graphics lost while a Scene loads | Frames go on until the overlay stops the session | Frames stop at once, with the error screen or the one restart | Nothing: both show their own error | Both: the error screens belong to the host |
| 7 | An unanswered frame is also counted and written to the session trail | Yes | No | Only the editor's own diagnostics | Both |

Cases 2, 3 and 5 are oddities more than choices. Each is one line to change if the owner agrees.

## Steps

| Step | Commit | What moved |
| --- | --- | --- |
| 1. One table of cases | `b0651034` | `describeGameFrames` in `packages/runtime/src/test-support/game-frame-cases.ts`: 17 cases, on a worker and in the page. `boot.frames.test.ts` runs it for an exported game and a Preview Build, `play-session.frames.test.ts` for Play. |
| 2. Snapshots | `20a6d053` | `createGameSnapshots` in `packages/runtime/src/game-snapshots.ts`: to the view, the tick count, loads that wait for a pose. Both hosts use it. |
| 3. The pump | `e9769d3a` | `createGameFramePump` in `packages/runtime/src/game-frame-pump.ts`: input, sending, the run in the page, the worker's answers, the log of an unanswered frame. No host used it yet; the table passed against it alone. |
| 4a. The player's copy removed | `02ea436e` | `boot.ts` |
| 4b. Play's copy removed | `6ee06bb5` | `play-session.ts`, and `bridge.md` |

- **What was already shared:** `HostFrameDriver`, which decides when a frame is sent. The doubled part was the wiring around it.
- **What stays in the hosts:** pausing, Simulation, tracing, error screens, Play's tick waiters and session trail.
- **Tests, step 1:** all 51 (17 for each of three hosts) passed against both unchanged copies. They pin existing behaviour, so none failed first on the product. The slowest took 0.12 s.
- **Tests, step 3:** the same 51 against the shared part alone, in `game-frame-pump.test.ts`.
- **After steps 2, 4a and 4b** the changed hosts' suites passed with no existing test changed: `boot.test.ts`, `play-session.test.ts`, `play-session-actors.test.ts` and `runtime-port.test.ts`.

## Allocation per frame

I ran 400,000 frames of each wiring in Node with room enough that nothing was collected, and divided the growth of the heap by the frames. The old wirings were copied into the script; view, runtime and worker were stand-ins, so the numbers compare the wiring and are no measure of a game.

| Where the game runs | Host | Old, bytes | Shared, bytes |
| --- | --- | --- | --- |
| Worker | Play | 353 | 352 |
| Worker | Player | 352 | 353 |
| In the page | Play | 747 | 352 |
| In the page | Player | 424 | 355 |

In the page both copies made an empty list every frame. The shared part makes none while nothing waits.

## The source tracker, for the owner to decide

Not started. The three places where `createPlaySourceTracker` and the player differ, by reading:

**1. Which scripts are sent again after a load**
- **Play:** only the scripts that changed, with the names of those that stay.
- **Player:** the whole list, when any script changed.
- **To see:** no difference in the game: the runtime keeps a module whose source is the same. The player copies every script to the worker again, so a large game could stutter briefly when it loads a Class. I did not measure it.
- **I recommend:** Play's.

**2. Whether loads share what is already held**
- **Play:** every load prepares its own sources and releases them.
- **Player:** a load for a command, such as a sound, shares a held Scene, preload or voice that already covers it. What is held goes when the last user is done.
- **To see:** the same picture and sound. Play does more work for each such load, so a hitch there may not exist in the exported game.
- **I recommend:** the player's. It needs the most care, since a mistake frees content a game still uses. Its exceptions (Fonts, Models after the Classes changed, assets that failed) must come along.

**3. What a failed preload says**
- **Play:** names the assets, gives the cause in the user's terms, and says where it lies, so the Session Report can open that place.
- **Player:** gives only the error text. The runtime then names the asset by its id.
- **To see:** a message such as `Class 3f2a… could not be spawned: …` in a Preview Build or an exported game, where Play writes the asset's name.
- **I recommend:** Play's form for both. The player can take type and name from its manifest; the place in a graph stays Play's, as an exported game has no graphs.

## Checks

All on `6ee06bb5`.

| Check | Result |
| --- | --- |
| Browser: 32 spec files for Play, Simulation, Preview Build, export, saves, streaming, input, the frame cap and workers | 85 passed, 3 skipped, 0 failed |
| Unit tests: 52 files, all of the player's, those that use the changed files, and the three always-run files | 746 passed, 12 skipped |
| Type checks: runtime, player, the editor's four programs | Pass |
| eslint on changed files, and `pnpm lint:promises` | 0 problems |
| Policy tests (33) and the public hygiene check | Pass |

- **Left out:** the route and performance specs that the Playwright configuration excludes.

## Not confirmed

- **No GPU here:** frame times and rates could not be measured. The frame cost and GPU step specs skip themselves in an ordinary run.
- **A real lost context** was not tried in the table; it raises the renderer's error. The browser specs `play-paused-context-loss` and `startup-context-loss` cover lost graphics in the running app.
- **Browser:** an older Chromium than the pinned Playwright asks for. WebKit, an iPad and the full CI were not run.

Skills used: writing-tests, wait-efficiently. The babylonjs skill was not loaded, since no rendering code changed.
