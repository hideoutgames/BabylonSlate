# One behaviour for the frames of every host

Branch `agent/arch-frame-unify-s8a9`, cut from the batch branch at `e29ccdd1`. The code's head is `cf40343c`. The assertion and all four cases are done, one commit each.

## Items

| Item | Commit | What a user could see | Failed first |
| --- | --- | --- | --- |
| The table's assertion after a pause | `5f8d7c16` | Nothing: a test | Does not apply: it holds what each host did |
| Case 5: the first frame after a pause | `bf50c8c8` | An exported game starts again one frame's time earlier than before | Yes, for the exported game |
| Case 3: loads that waited for a pose, with the game run in the page | `28076543` | The earlier load shows one frame sooner, and in order | Yes, for the exported game and the Preview Build |
| Case 1: the log line | `ede5b64e` | Play's line now ends "it went on with the next frame." | Yes, for Play |
| Case 2: a frame run in the page that stops the game | `cf40343c` | Nothing: the overlay is closing | Yes, for Play |

- **The assertion** now holds that the third frame was sent, and its delta: one frame's time in an exported game, none in the others. With case 5 it became none for all three.
- **Case 5 in the player:** `boot.ts` starts a new timeline when the game's console ends its pause and the page is not hidden. A hidden page and a hold for shaders already did.
- **Arguments removed:** `heldMarkers`, `stallSubject` and `samplesStoppingFrame`. No argument of the shared parts now holds a host's own behaviour.
- **Cases 4, 6 and 7** are as they were.
- **Pages:** neither `docs/` nor the reference described any of the four, so none changed. `bridge.md` already says that a resume starts a new timeline.

Each case ran in both hosts' test files and against the shared part alone. No new test was added; the changed ones take under 0.05 s each.

## Checks

All on `cf40343c`.

| Check | Result |
| --- | --- |
| The table: 17 cases for three hosts, and against the shared part | 102 passed |
| Unit tests: 52 files, all of the player's, those that use the changed files, and the three always-run files | 746 passed, 12 skipped |
| Browser: p4-play, play-debug-console, play-frame-cap, play-worker-failure, play-paused-context-loss, p14-export, p14-preview-build, save-game-parity, simulation-stepping | 26 passed |
| Type checks: runtime, player, the editor's four programs | Pass |
| eslint on changed files, and `pnpm lint:promises` | 0 problems |
| Policy tests (33) and the public hygiene check | Pass |

## Not confirmed

- No browser spec measures the first frame after a pause, or runs a game in the page with two loads waiting. The table holds both.
- The browser was an older Chromium than the pinned Playwright asks for. WebKit, an iPad and the full CI were not run.

Skills used: writing-tests, wait-efficiently.
