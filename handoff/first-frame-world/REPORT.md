# The first frame of a loaded Scene has its world

**Done:** all points of all reviews.
**In the middle of:** nothing.
**Left:** nothing.

Branch `agent/first-frame-world-s8a13`, cut from `7a103c31`. The code's head is `5e2ae441`.

**What to take:** every commit after `7a103c31`, but for those that start "Handoff only". Those sit in between.

**For the owner to know**
- A Scene and its own HUD now come into the picture together, in Play, a Preview Build and an exported game. Before that, a game shows its loading screen, or the plain background if it has none.
- A Scene's own layers can therefore not serve as its loading screen. A layer that the Game Instance creates can, as the page says.
- No start got slower in the runs measured.

**Correction to the first report:** it said that the fault was fixed in every case. For a game without a loading screen only the report of the load had moved. The player still saw the HUD on a plain background, and the test asserted only the report.

## Why it happened

A loaded world draws, but the renderer covers it until the game's first tick after Begin Play has sent its pose, so that nobody sees rest poses or the default camera. Scene Layers showed over the cover, the load was reported as over before that tick, and a loading screen removed in Event On Scene Finish Loading went before it too.

## The last review: five points

| Point | Commit | What |
| --- | --- | --- |
| 1. Past the guard | `e25bbb67` | A Scene Layer that is removed or cleared under the cover starts the three seconds anew, so a loading screen that goes after a slow start stays in the picture until the world shows. Two unit cases failed first. After a lost graphics context it does not, as the picture is gone. The page names the limit. |
| 2. The stall rule | `5e2ae441` | Below |
| 3. Keys and gamepads | `494b10e8` | The runtime's focus navigation leaves out the Scene's own layers until its game has begun, the first tick included. Focus that a script gives one is kept, but nothing presses it before then. About 20 lines in `scene-layer-focus.ts` and four of wiring. Three of four new tests failed first; the fourth, a loading screen's own button, already worked. |
| 4. The line that could not run | `6ce22a39` | Taken out: thirty equal submitted frames come before any repeat, and no test reached it |
| 5. The reference | `b2527325` | "Compiles nothing" holds for the layers the load began with. One made in Begin Play first draws in or after the world's first frame. |

**1, a condition left out:** you asked for the restart only while the game is not blocked. Taking that condition out changed no test, since a blocked view does not hold, and the end of the block starts the time anyway.

**2. The stall rule.** The load's phase is part of what makes a run. An empty picture is forgiven only when the run before it is "Presenting First Frame" and began three seconds earlier. With the hold taken out and the level's load slowed by 3.5 seconds, for this proof only:

| Case | Play | Preview Build | Exported game |
| --- | --- | --- | --- |
| Loading screen | failed 3 of 3 | failed 2 of 3 | failed 3 of 3 |
| With a blocking load | failed 5 of 5 | not run there | failed 3 of 5 |

The first row was measured with the game hearing the page 50 ms late. The spec now uses 100 ms, and the row was not measured again.

**Still so:** a game that hides its loading screen instead of removing it, after a start slower than three seconds, shows the plain background for a moment.

## The five points of the review before

| Point | Commits | What |
| --- | --- | --- |
| 1. The HUD | `c976de6f` | Below |
| 2. The hold | `1f760023` | Below |
| 3. A report that needs a drawn frame | `41b1072f` | The comment is corrected, and the specs are below. One hole closed on the way: when the first frame of the world is found not ready after it drew, and the next one repeats it, the load might never have been reported. No test covers that, as the test engine cannot repeat frames. |
| 4. The browser test | `1a5a39bd`, `910641f3` | Below |
| 5. Input during the hold | `9d82fffc` | Below |
| Tests that deliberate breaks showed missing | `1610fce9` | A page shown again, and a press while the frame that shows the world is on its way |

**1. The HUD comes with its world.** A Scene's own layers draw before the cover's clear, so their programs and Textures are ready and their loads complete. They show in the frame that shows the world.
- They take no pointer, touch, scroll or Tab until that frame has been presented. Focus or an edit that a script gives a hidden control is kept, and opens when it shows.
- The same holds for Layer Components of the Scene, also ones made in Begin Play.
- They also go with their world when the game leaves the Scene, and stay hidden after a load that failed.
- The page says so now: the layers a Scene lists itself appear together with it.

**2. The hold follows the game's signal.** The last picture stays until the world shows, but not while a blocking load holds the game or one of the Scene's own layers still loads. Three seconds on the clock are only a guard, and removing a layer restarts nothing (changed again above).
- **The gap before the signal** was 0 or 1 refused frame in six runs, 2 to 100 ms after the covered frame. I left it.
- **Not possible in the renderer:** a loading screen made in Begin Play cannot appear before a blocking load in that same Begin Play. The game's runtime lets Create Scene Layer return only after the block. When the load is chained behind the Create node, the world shows for a few frames before that loading screen. A change would have to be made in the runtime.

**4. The test judges frames.** Replaced by point 2 above.

**5. Input during the hold.** A stick on a loading screen that was removed or hidden during the hold stayed pushed, and the first tick would have read it. Sticks and controls that the player can no longer see are now let go at once.

## What a player sees, without a loading screen

One run each, before (`5e4f7b6a`) and after:

| Host | Before | After |
| --- | --- | --- |
| Play | HUD on the plain background for 5 frames, then the world | Plain background for 3 frames, then world and HUD together |
| Preview Build | 15 frames | 14 frames of plain background, then together |
| Exported game | 5 frames | 5 frames of plain background, then together |

With a loading screen, the HUD used to show beside it for 3, 11 and 6 frames. Now it shows in none.

## Start times

Milliseconds to the first frame with the world: the mean of four starts, `5e4f7b6a` and the new code in turns. Play counts from the game's canvas, the others from the page's start. The rows with a loading screen contain the 100 ms delay of the test.

| Start | Before | After |
| --- | --- | --- |
| Play, without a loading screen | 552 | 498 |
| Play, with one | 2,512 | 2,390 |
| Preview Build, without | 1,431 | 1,441 |
| Preview Build, with one | 3,522 | 3,428 |
| Exported game, without | 906 | 938 |
| Exported game, with one | 2,020 | 1,958 |

Single starts of the same version lie up to 280 ms apart, so none of these differences means anything.

The first round, measured one version after the other, gave 823 before and 617 after for Play without a loading screen, against `main`. It showed no added time either.

## Tests

| Test | Time | Failed first |
| --- | --- | --- |
| `e2e/first-frame-world.spec.ts`: 8 cases, the blocking load in Play and an exported game only | Play 9 to 13 s, Preview Build 13 to 18 s, exported game 2 to 4 s each | The HUD and the loading screen: yes, 6 of 6. The blocking load: no, it passed before and guards what works. |
| Unit: the Scene's own layers | | Yes |
| Unit: a first tick after 2 seconds, a blocking load, an own layer that loads for long | | Yes, on the commit before |
| Unit: a stick on a loading screen that goes, or is hidden, during the hold | | Yes, both |
| Unit: a checkbox pressed and let go during the hold | | No, it worked |

**Ten times in a row,** the finished spec: 80 of 80 passed.

| Case | Play | Preview Build | Exported game |
| --- | --- | --- | --- |
| Without a loading screen | 8.0 to 8.9 s | 10.6 to 13.7 s | 1.5 to 1.8 s |
| With one | 14.4 to 15.6 s | 17.9 to 18.9 s | 4.9 to 6.1 s |
| With a blocking load | 13.0 to 13.6 s | not run | 2.9 to 3.1 s |

A Preview Build runs the exported game's player, so the blocking load is left out there. 18 breaks in the renderer's code were tried. 16 failed a test at once, and the other two led to the tests in `1610fce9`.

## Checks

**On `5e2ae441`:**

| Check | Result |
| --- | --- |
| Unit tests of the renderer's load, layers and controls, the runtime's focus and first tick, the player, Play and the always-run files, 13 files | 735 passed |
| The runtime's layer and focus files | 1,166 passed, 31 skipped |
| Browser, 12 spec files: the first frame, input-mode, scene-layer-controls, scene-layer-button-states, scene-layer-joystick, scene-layer-spawn, scene-layer-load-errors, layer-component, p4-play, runtime-scene-loading, scene-streaming, scene-change-keeps-shared-assets | 35 passed |
| `pnpm test:tooling` | 283 passed |
| Type checks: render, runtime, player, the editor's four programs | Pass |
| eslint on changed files, and the public hygiene check | Pass |

**Earlier, before the last five points:**

| Check | On | Result |
| --- | --- | --- |
| The renderer's load, layer and control tests and the always-run files, 8 files | `910641f3` | 524 passed |
| `e2e/first-frame-world.spec.ts` | `910641f3` | 8 passed |
| `pnpm test:tooling` | `910641f3` | 283 passed |
| Type checks: render, player, the editor's four programs | `910641f3` | Pass |
| Unit tests, 38 files | `1610fce9` | 1,325 passed, 13 skipped |
| Browser: all scene-layer specs, layer-component, runtime-scene-loading, scene-change-keeps-shared-assets, p4-play, input-mode, viewport-joystick, render-settings-export, worker-single-start, scene-scripts, and the specs of point 3 | During this round | 102 passed |
| eslint on changed files, and the public hygiene check | `910641f3` | Pass |

`910641f3` only removes a print from the browser test.

**Specs of point 3**
- **A lost graphics context:** play-paused-context-loss, startup-context-loss, touch-shell.
- **A blocking load in Begin Play:** only the new spec has one. scene-streaming blocks later in the game.
- **Hidden pages and tabs:** extension-dialogue, preview-build-preparation and p11-ai switch tabs. No spec was found that hides the page during a load.
- **Not run:** the performance routes that have to be switched on.

## A failed Scene load, for the report only

From reading the code; nothing was changed.

| What a script reads | Play | The player |
| --- | --- | --- |
| Get Asset Load State of the Scene, while it loads | Loading | Unloaded as a rule: nothing is sent then |
| The same after the files or their preparation failed | Failed, until the Scene is asked for again or gets ready | Unloaded as a rule. For about a second it can read Failed, if something else has the player send its states. |
| Get Scene State of a streamed Scene, and the error in the log | The same in both, since the shared runtime gives them | |

**What it would take:** in `acquireScene` of `apps/player/src/boot.ts`, note the Scene as loading when it is asked for, and as failed when its load ends with an error that is no abort, and send its state both times. The player already has the set of failed assets and clears it after a load that succeeds. One case in the shared table would hold both hosts to it. It is a small change in one file.

## Known limits

- **A load is reported as open** while a blocking load in Begin Play runs, while the view is hidden, and until a lost graphics context is back. A game that never ticks is reported as loading for good; its world never showed before either.
- **A shader that compiles for the first frame of the world** keeps the old picture until it is ready, and the HUD waits with it.
- **A loading screen that is ready only after the covered frame** stays out until the world shows, or for three seconds at most.

## Not confirmed

- The tablet and its project. Everything ran in a desktop browser with software rendering.
- WebKit and the full CI. The browser was an older Chromium than the pinned Playwright asks for.

Skills used: babylonjs, writing-tests, wait-efficiently.
