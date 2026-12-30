# The first frame of a loaded Scene has its world

Branch `agent/first-frame-world-s8a13`, cut from `7a103c31`. The code's head is `5e4f7b6a`. This report is a commit of its own on top, not for merging.

**For the owner to know**
- It was real, in Play, a Preview Build and an exported game alike. For one to four frames the game was reported as shown with only its HUD on a plain background.
- The last picture, such as a loading screen, now stays until the world takes its place. No start got slower in the runs measured.
- A loading screen that a script creates in Begin Play for a blocking load can appear up to a second late.

## Was it real

Yes. A test read the game's canvas after every animation frame, with a large green box in the world. Rendering was in software, so a frame takes about 50 to 200 ms.

| Host | Without a loading screen | With one the game removes in Event On Scene Finish Loading |
| --- | --- | --- |
| Play | Reported as shown 1 to 2 frames early, 100 to 200 ms | Reported 1 frame early, then in most runs 1 frame with neither the loading screen nor the world |
| Preview Build | 2 to 4 frames early, 90 to 200 ms | 2 frames early. In one run of the first probe, 2 frames (110 ms) with neither |
| Exported game | 1 to 2 frames early, 50 to 100 ms | 2 frames early, no empty frame seen |

The "sky" in the tablet's picture was most likely the Scene's background colour, which the renderer clears to. I could not check that without the project.

## Why

- A loaded world draws, but the renderer covers it until the game's first tick after Begin Play has sent its pose, so that nobody sees rest poses or the default camera. Scene Layers show over the cover.
- The load was reported as over with the first covered frame, before that tick.
- Event On Scene Finish Loading also runs before that tick, so a loading screen it removes left the picture first.

So the world did not wait for Materials, Textures or a draw list. It waited for the first tick.

## The fix

| Commit | What |
| --- | --- |
| `d0e229c2` | After the covered first frame the view draws nothing until the frame that shows the world |
| `394be638` | The load is reported as over with that frame. The game is told as early as before, since its first tick is what the world waits for. |
| `5e4f7b6a` | The browser test |

- **At most a second.** A blocking load in Begin Play keeps the game from ticking, and its loading screen has to draw. After a second the view draws covered frames as before.
- **Not while one of the Scene's own layers loads.** The game waits for its HUD before it begins, so the HUD must be able to draw.
- **A Scene Layer that is removed starts the second again,** as it may be the loading screen of such a blocking load.
- **A newer load, a failed load, a lost graphics context or Stop** ends the hold.
- **Also closed:** a covered world whose frame turned out not ready after it had drawn could reach the canvas. It is cleared now.
- The game's runtime and the messages between the page and the game did not change.

## Start times

In milliseconds from the game's canvas, four starts each: the mean, with the shortest and the longest.

| Start | World in the picture, before | After | Reported as shown, before | After |
| --- | --- | --- | --- | --- |
| Play, without a loading screen | 823 (732 to 1,012) | 617 (561 to 653) | 639 (551 to 803) | 617 (561 to 653) |
| Play, with a loading screen | 2,459 (2,334 to 2,586) | 2,032 (1,916 to 2,248) | 2,280 (2,148 to 2,467) | 2,032 (1,916 to 2,248) |
| A Preview Build, without a loading screen | 1,478 (1,392 to 1,566) | 1,311 (1,287 to 1,348) | 1,319 (1,187 to 1,455) | 1,311 (1,287 to 1,348) |
| A Preview Build, with a loading screen | 2,342 (2,250 to 2,579) | 2,129 (2,001 to 2,288) | 2,221 (2,123 to 2,454) | 2,129 (2,001 to 2,288) |
| An exported game, without a loading screen | 727 (626 to 767) | 643 (585 to 690) | 666 (579 to 718) | 643 (585 to 690) |
| An exported game, with a loading screen | 1,137 (1,073 to 1,205) | 1,031 (960 to 1,092) | 1,078 (1,032 to 1,140) | 1,031 (960 to 1,092) |

The two versions ran one after the other, not in turns, so a difference of a tenth of a second can be the machine. What the numbers show is that nothing got slower: the first tick does not wait for the picture. The report now comes with the world, not before it.

Play has the same gap and the same fix. It costs Play no start time, so there was no reason to leave it out.

## Tests

| Test | Time | Failed first |
| --- | --- | --- |
| `e2e/first-frame-world.spec.ts`: three hosts, with and without a loading screen | Play 10 to 11 s, Preview Build 13 to 15 s, exported game 2 to 3 s each | Yes, all 6 on the code before |
| `create-engine.play.test.ts`: 7 new cases, 1 extended | | On deliberate breaks |
| `scene-load-readiness.test.ts`: 3 new cases | | On deliberate breaks |

- 15 deliberate breaks were tried, and each failed at least one test. Among them: no hold, no limit, the Scene's own layers held, the report given early.
- One older case ("routes current-owner entry writes") now also lets the game begin before it draws.
- With a loading screen, the browser test starts in an empty Scene and changes to the level. Create Scene Layer returns only once its layer is ready, and in a tiny Scene that is after the load has finished, so there would be nothing to remove.

## Checks

All on `5e4f7b6a`.

| Check | Result |
| --- | --- |
| Unit tests, 137 files | 2,378 passed, 13 skipped |
| Browser: the new test, the 21 spec files of the last branch, all simulation specs, and feature-test-smoke, play-paused-context-loss, layer-component, render-settings-export, worker-single-start | 107 passed, 1 skipped |
| `pnpm test:tooling` | 283 passed |
| Type checks: render, runtime, player, the editor's four programs | Pass |
| eslint on changed files, and the public hygiene check | Pass |

## A failed Scene load, for the report only

From reading the code; nothing was changed.

| What a script reads | Play | The player |
| --- | --- | --- |
| Get Asset Load State of the Scene, while it loads | Loading | Unloaded as a rule: nothing is sent then |
| The same after the files or their preparation failed | Failed, until the Scene is asked for again or gets ready | Unloaded as a rule. For about a second it can read Failed, if something else has the player send its states. |
| Get Scene State of a streamed Scene, and the error in the log | The same in both, since the shared runtime gives them | |

**What it would take:** in `acquireScene` of `apps/player/src/boot.ts`, note the Scene as loading when it is asked for, and as failed when its load ends with an error that is no abort, and send its state both times. The player already has the set of failed assets and clears it after a load that succeeds. One case in the shared table would hold both hosts to it. It is a small change in one file.

## Known limits

- **`data-scene-loading` stays "true"** while a blocking load in Begin Play runs, and while the view is hidden or its lost graphics context is not back. Play's background captures in the editor wait for that too.
- **A game that never ticks** would be reported as loading for good. Its world never showed before either.
- **A shader that compiles for the first uncovered frame** keeps the old picture up until it is ready, as any frame that is not ready does.
- **Several blocking loads in a row in Begin Play,** each with a loading screen of its own, can each hold the picture for up to a second.

## Not confirmed

- The tablet and its project. The gap was found and closed in a desktop browser with software rendering.
- A blocking load in Begin Play in a browser. The limit is covered by unit tests only.
- WebKit and the full CI. The browser was an older Chromium than the pinned Playwright asks for.

Skills used: babylonjs, writing-tests, wait-efficiently.
