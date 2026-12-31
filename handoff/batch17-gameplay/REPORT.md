# Batch 17, gameplay systems: the mergeable part of the feature audit

Branch `agent/batch17-gameplay-h9t4`, cut from `main` at `700e0a72b3`. The last real commit is `d7855ddf71`. This file is in a handoff-only commit on top of it and is not for merging.

**A second round follows at the end of this report** ("Second round"). It repairs two faults of the Move to repair below and replaces its rule for falling. The text up to there is the first round's, unchanged.

**What to take:** the 36 commits from `7f40c2ba97` to `d7855ddf71`, in order. They are the 33 commits taken from `agent/feature-audit-gameplay-s10a` and three new ones: the repair of Move to (`4ff356f6d1`), one corrected sentence on the Movement page (`e83ce3d17f`) and one comment put back (`d7855ddf71`).

**Unmerged work remains.** Nothing here is merged into `main`, and no pull request exists for this branch: the orchestrator consolidates it.

**Held for the owner:** `ceaca7adb7`. It is not on the branch. Its paragraph is under "For the owner".

Skills used: writing-tests, babylonjs, wait-efficiently.

## Commits

Every commit was picked alone, in the source branch's order, with its message unchanged. No pick stopped on a conflict. Where `main` had changed the same file since the cut, git merged the two changes by itself, and the row says so. The seven handoff-only commits of the source branch are left out.

| Source | New | State |
| --- | --- | --- |
| `ceaca7adb7` | none | Held for the owner: it changes which axis each Rotation Rate value is on. |
| `58112fef5c` | `7f40c2ba97` | Taken. |
| `9e16bc42b1` | `a01b796b59` | Taken. |
| `31f1c13d30` | `55c2b480d2` | Taken. |
| `5c1c3a7a36` | `f90b0b2dbd` | Taken. It touches lines next to the held ones and applied without a conflict. The rotation lines are as on `main`. |
| `a169ed75a3` | `d1c97a7f09` | Taken. It applied without a conflict, and the rotation lines and their test are as on `main`. It also carried one comment that belongs to the held commit, in `packages/input/src/ring-buffer.ts`: `d7855ddf71` puts that line back to what `main` says. |
| `def04c9270` | `936ebcb8b6` | Taken. |
| `8d2be36dd2` | `94b9d03edd` | Taken. |
| `f1862c8924` | `f6b42b0867` | Taken. One sentence it adds is corrected by `e83ce3d17f` (see "Page claims"). |
| `e6d2198055` | `9304879be3` | Taken. |
| `ad83153df2` | `53c71acad4` | Taken. |
| `3ddf6c75bd` | `2e9dde731b` | Taken, and repaired by `4ff356f6d1`. |
| `45ee503248` | `1f3f3490cf` | Taken. |
| `2878e408c9` | `99772b847e` | Taken. |
| `0a5b76b440` | `744475bca2` | Taken. |
| `504392e258` | `c354163c8a` | Taken. |
| `40c9a3a243` | `1cba198fc3` | Taken. |
| `5f75d542ba` | `fa03279256` | Taken. |
| `b43f0622be` | `ebd51e343a` | Taken. |
| `cdc9bec04f` | `d17c226a93` | Taken. Git merged `.agents/reference/architecture/audio.md` with the line `main` changed there. |
| `493f1e6d9d` | `1395af8a30` | Taken. |
| `bb38fa6172` | `4f92c36201` | Taken. |
| `9e0d35b97b` | `40b7d5a1dd` | Taken. |
| `5916ae06fe` | `ae25cbfa92` | Taken. Git merged `.agents/reference/architecture/save-games.md` with the line `main` changed there. |
| `0a89f73d46` | `ea75bccd69` | Taken. Git merged `packages/runtime/src/scene-realizer.ts` with the two lines `main` added there (a getter that says whether the Scene is hidden). |
| `48ea4eda3d` | `29444c759d` | Taken. |
| `d01b508914` | `143ae0ed73` | Taken. |
| `dbe911314a` | `adcd4def2b` | Taken. |
| `6fb2b848a0` | `2c3ca55c06` | Taken. Git merged `packages/runtime/src/runtime-composition-scene.ts` with the one line `main` added there. |
| `ab1cbd860f` | `3ded2950b0` | Taken. Its paragraph for the owner is under "For the owner". |
| `19fec0027b` | `1f758db39f` | Taken. |
| `7977db6900` | `72f81e87ec` | Taken. |
| `5cb784b890` | `d0ada5e577` | Taken. |
| `a29e3d085e` | `025eaf541b` | Taken. |
| new | `4ff356f6d1` | The repair of `3ddf6c75bd`. |
| new | `e83ce3d17f` | The Movement page's sentence on drops, as measured. |
| new | `d7855ddf71` | The comment `a169ed75a3` carried from the held commit, put back. |

Two things differ from what the review expected:

- Two code files that `main` changed since the cut are also changed here, on other lines: `scene-realizer.ts` and `runtime-composition-scene.ts`. Git merged both. The unit tests of both pass (`scene-realization.test.ts`, `save-game-runtime.test.ts` and the rest of the list under "Checks").
- The whole difference between this branch and `main`, set against the source branch's own difference, lacks exactly the lines of `ceaca7adb7` and nothing else. I compared the two before the repair.

**The page commits and the held axes.** `58112fef5c`, `8d2be36dd2` and `9e16bc42b1` are taken unchanged: none of the sentences they add says which axis a rotation rate is on. The Get Device Motion page as it is on `main` already says that Rotation Rate is "how fast the device turns around each axis", with X to the right, Y up and Z out of the screen. Without the held commit the engine does not do that (see "For the owner"). I left those two sentences as `main` has them, because rewriting the page to describe the swapped axes would settle the owner's question the other way.

## The repair of `3ddf6c75bd`

Commit `4ff356f6d1`. It is placed after all the picks, not right after `2e9dde731b`, so that the later picks that touch the same pages applied unchanged.

**The fault, confirmed.** With the commit as picked, a graph's Move to succeeded only when a dynamic body's origin was within max(Nav Agent Height, 75 units) of the ground. For a body that stays further off, nothing else ended the move: the route is reachable, so `walkOutcome` answered nothing in every tick. A drone with a Dynamic Rigid Body and a Gravity Scale of 0 that hovers 3 m over the mesh flew to its first point and stayed there, with no On Finished and no warning.

**The Behaviour Tree's Move to task shares the fault, and has had it on `main`.** The task held the same check before the commit: a drone stays "running" for good. It is repaired the same way, through the same function.

**What "really falling" means now** (`fallingToGround` in `packages/runtime/src/runtime-navigation.ts`). An actor at its destination is still falling, and has not arrived, only while all of this holds:

1. It has a Dynamic Rigid Body in a 3D Physics World on a Ground NavMesh (as before; every other actor follows the crowd's pose).
2. Its origin is further from the ground under it than its Nav Agent's Height, or than the accept radius if that is larger (as in the commit).
3. Gravity pulls it toward that ground: the Scene's gravity along Y times the body's Gravity Scale has the sign of the way from the body to the ground. A body with a Gravity Scale of 0, a Scene without gravity, or a pull away from the ground is never falling, so it arrives at once, exactly as before the commit.
4. It keeps coming closer: within the last 30 ticks it came at least 1 cm closer to the ground than it had been. A body that gravity pulls but that stopped coming down (it rests on something higher, a script or a constraint holds it up, it floats) has arrived 30 ticks after it stopped.

Why this and not the body's vertical speed: the speed reads zero in the first frame of a drop and at the top of an arc, and in a frame without a physics step, so a rule on speed alone lets a body arrive in mid-air there. It also reads as falling for a body whose speed gravity raises every step while a script puts it back in place, and such a move would wait for ever. Measuring from poses asks the question itself: is the body getting nearer to the ground. The window is the 30 ticks the same code already uses to decide that an agent stands still (`MOVE_STILL_TICKS`), and the step of 1 cm (`MOVE_FALL_STEP`) keeps the jitter of a body at rest from counting as a fall.

**Why no move can hang on it.** Point 4 needs a new lowest place, at least 1 cm lower, in every 30 ticks. The body is at most the navigation query's reach of 4 m over the ground while it has an agent, so that can happen a bounded number of times: either the body comes within the distance of point 2 and has arrived, or it stops coming closer and has arrived 30 ticks later. Outside this wait, the move ends as before the commit.

**Not part of the repair, and unchanged since before the commit:** a dynamic body with no ground within 4 m of it has no agent in the crowd, and its move waits until physics brings it back within reach. A body that leaves the mesh for good, for example by falling out of the level, therefore never runs On Finished. That wait is older than `3ddf6c75bd` and is the same on `main`. I did not change it: ending such a move is a new rule (after how long, and with which result) and not a repair of this commit. My recommendation, if the owner wants it closed: Failed once the body has been out of reach for a set time.

**What the repair keeps.** The floor-above part is untouched: arrival is measured in 3D, and a route counts only when the mesh under the destination is within the accept radius of it. The commit's two tests still pass.

**One difference from the commit for the Behaviour Tree's task:** the task now asks whether the body is within Accept Radius first and whether it is falling second, so both kinds of Move to start watching a fall at the same moment. The answers are the same in either order. A task whose walk something else has ended (it fails unless the actor is within Accept Radius) has no walk left to watch a fall on: there a body off the ground that gravity pulls counts as falling, as on `main`, and one that gravity leaves alone does not.

**Pages.** `docs/scripting/class/move-to.md` and `docs/scripting/behaviour-tree/move-to.md` each have a new note that says the above in the user's terms: a falling actor has not arrived until it is within its Nav Agent's Height of the ground, a hovering actor such as a drone with a Gravity Scale of 0 arrives as soon as it is over the destination, and one that stopped coming down arrives half a second (30 ticks) after it stopped. `.agents/reference/architecture/navigation.md` describes the rule for contributors.

**Tests, and what each did before the repair.** Six new cases. "Before the repair" is the commit as picked; "`main`" is the code before `3ddf6c75bd`.

| Test | On `main` | Before the repair | With the repair |
| --- | --- | --- | --- |
| Graph Move to, `move-to-result.test.ts`: "lets a drone that hovers 3 m over the navmesh without gravity arrive, and patrol on from On Finished" | passes | fails: no On Finished runs, in 400 ticks | passes |
| Graph Move to: "finishes a body that falls onto its destination when it lands, and not before" | fails: Success in the first tick, 3.5 m up | passes | passes |
| Graph Move to: "finishes a body that comes to rest on a shelf 3 m over its destination, which it will never land on" | fails: Success in the first tick, while it still falls to the shelf | fails: no On Finished runs, in 200 ticks | passes |
| Behaviour Tree task, `runtime-navigation.test.ts`: "succeeds for a drone that hovers 3 m over the navmesh without gravity" | fails: still running after 300 ticks | fails the same way | passes |
| Behaviour Tree task: "succeeds once a body rests on a shelf 3 m over its destination, which it will never land on" | fails: still running after 300 ticks | fails the same way | passes |
| Behaviour Tree task: "keeps running while a body falls onto its destination, and succeeds as it lands" | passes | passes | passes |

The drone test also holds the moment: the first leg ends in the very tick that brings the drone's agent within 75 units of the destination, so a rule that made a drone wait would fail it. The shelf tests hold that the move does not end while the body still falls to the shelf.

One of the three tests asked for could not fail before the repair: a body that falls onto its destination already finished on landing with the commit as picked, since that is the part of the commit that was sound. The test fails on `main`, where the move succeeded in mid-air, so it holds the repair to the part it keeps.

## Points settled on the way

### `cdc9bec04f`: does a paused sound resume at the exact place

I read Babylon's sound code as installed (`@babylonjs/core` 9.40.0, `AudioV2`). The engine sets `currentTime` on the paused sound and then calls `resume()`.

- **Decoded sound.** The setter on a paused instance stores the value as the instance's start offset and clears the time it had counted as played. `resume()` then starts a new buffer source with `start(when, offset)` at exactly that offset: for a looping sound the offset itself, for any other the offset modulo the duration. The engine passes a looping sound's place modulo its duration and holds any other just short of the end, so neither wraps. So a real decoded sound does resume at the place it is given, to the sample. The new source takes the sound's playback rate at once.
- **How exact the place is that the engine gives.** The engine counts it itself, as seconds times rate for each stretch between rate changes, and treats a change as instant. Babylon ramps a rate change over 10 ms (its default, which the engine does not change), so the count is off by at most 5 ms for each whole unit the rate changed by. That is not audible as a jump.
- **Streamed sound.** The setter on a paused instance stores the value and marks that it was set while paused; `resume()` then assigns it to the media element's `currentTime` when it is above 0 and plays. The value the engine passes is the element's own `currentTime`, so the element is told to seek to where it already stands. How exact that is depends on the browser's seek for the file's format, which reading cannot settle. At exactly 0 nothing is assigned and the element plays on from where it is.
- **Before the commit**, Babylon resumed both kinds after the seconds it had counted as played, whatever the pitch and without wrapping a streamed loop: the fault the commit describes follows from the code.
- **One side effect, harmless here:** the setter also stores the value as the sound's own start offset for later plays. The engine makes a new sound for each voice and plays it once, so nothing reads it.

Not done here: a measurement in a browser with a real sound file. The author's report says they measured it in a browser; that stands as their measurement.

### `ab1cbd860f`: more than its message

Confirmed, and kept. See the paragraph under "For the owner".

### Page claims

- **"recent Chrome"** (`8d2be36dd2`). The engine does not name a browser: it asks for permission wherever `DeviceOrientationEvent.requestPermission` or `DeviceMotionEvent.requestPermission` exists, at the next press. In the Chromium that Playwright has installed here (version 159) both exist, the permission reads "prompt" until it is asked for, and a request in a click is answered. So the sentence holds for that version. From which version of Chrome on is not established. Text unchanged.
- **"about 25 cm"** (`f1862c8924`). Measured here by walking a default Movement character off drops of 10 to 40 cm, in a 3D and in a 2D Physics World: up to 26 cm it stays on the ground in both, at 28 cm it falls in 2D, at 30 cm it falls in both. The sum the page gives, Ground Snap Distance (10) plus the step it walks up (about 14), is right as the drop that keeps it on the ground, but the sentence said that more than about 25 cm makes it fall, which 26 cm does not. `e83ce3d17f` turns it round: up to about 25 cm keeps it on the ground, and a drop of 30 cm makes it fall.
- **The 2D figure 2,700** (`7977db6900`). Measured here on the 2D backend: a body asked to spin faster reads back 2,700 degrees per second at a Physics Rate of 60, 1,350 at 30 and 5,400 at 120, which is 45 degrees per physics step. The page's sentence, "2,700 degrees per second at the default Physics Rate", is right. No such limit is written in the engine's own code: it comes from the 2D physics library. The 3D figures on the same line are the engine's own constants (200 m per second and 100 radians per second). Text unchanged.

## For the owner

### `ceaca7adb7`, held: which axis each Rotation Rate value is on

Get Device Motion's **Rotation Rate** is a Vector3, and its page says that X points right, Y up and Z out of the screen, with each value the turn about its own axis. The engine fills X, Y and Z from the browser's `rotationRate` `beta`, `gamma` and `alpha`, in that order. In Chromium those three are the turn about the device's y, z and x axes: I gave the installed Chromium a stand-in gyroscope reading of 0.1, 0.2 and 0.3 radians per second about x, y and z, and the page received alpha 5.7, beta 11.5 and gamma 17.2 degrees per second, so alpha is x, beta is y and gamma is z. Today, then, a game holding a phone upright reads the roll to the left or right (about y) on X, the twist of the device like a steering wheel (about z) on Y, and the tip of its top edge toward or away from the player (about x) on Z. The held commit moves each to the axis the page names. It also makes landscape right: the engine turns X and Y with the screen and leaves Z alone, which today turns the wrong pair. Tilt, Shake and Acceleration are not touched.

What changes for a game that works today: every value it reads from Rotation Rate arrives on another pin. A concrete case: a racing game that steers with `Rotation Rate` Y, because its author found by trying that the steering-wheel twist arrives there. After the commit the twist arrives on Z, and Y carries the roll, so the car no longer steers. A game written from the page, reading Z for the twist, is wrong today and becomes right.

Not confirmed: iPhone and iPad. No device was at hand, and the stand-in sensors exist only in Chromium.

Recommendation: take it now. Haptic is not released, the page already promises the new axes, and every week it waits more games are tuned to the wrong ones. `ceaca7adb7` applies on top of `d7855ddf71` without a conflict: I tried it and discarded the trial. If it is taken, revert `d7855ddf71` with it, because the comment that commit puts back describes today's order. If the owner prefers to keep today's values, the page must say which turn is on which pin instead, and the commit is dropped for good.

### `ab1cbd860f`, taken: a velocity set on a locked axis of a 2D body

The commit's message says that a 2D body stops along an axis when Lock Position or Lock Rotation takes hold of it while it moves. It does one thing more: in a 2D Physics World, Set Physics Linear Velocity along a locked axis, and Set Physics Angular Velocity on a body whose rotation is locked, now move nothing. Before, they moved the body in spite of the lock. I confirmed it by taking those two calls out of the commit and running its test: only the 2D physics library's case fails, with the body 2.5 m along its locked X after half a second at 5 m per second. The 3D world and both built-in fallback worlds pass either way, so they have always ignored such a velocity. The Rigid Body page says that a body "never moves along a locked world axis, whatever pushes it".

What changes for a game that works today: a 2D body that a script drives by velocity along an axis it has locked stops moving. A concrete case: a 2D lift with Lock Position X and Y, so that nothing can push it, which a script moves with Set Physics Linear Velocity. Today it rides up and down; after the commit it stands still. Its author unlocks the axis it travels on, or moves it with Set Actor Location, which still moves a locked body as the page says.

Recommendation: keep it, as taken. It makes the 2D world agree with the 3D world and with its own fallback, and makes the page true. A game that depends on the old behaviour depends on a lock that did not hold. If the owner wants it out, the two calls in `setBodyLinearVelocity` and `setBodyAngularVelocity` of `packages/physics/src/rapier-backend.ts` are the whole of it, and the end of the commit's test, from its second `setBodyLinearVelocity` on, goes with them.

## The author's fifteen questions

Repeated unchanged from the author's report. None is built.

| | What happens | Options | Recommendation |
| --- | --- | --- | --- |
| 1 | **A Kinematic body moved with Set Actor Location goes through Dynamic bodies.** At 120 units a second a 3D lift leaves its crate behind, and a door passes through one. The Physics page recommends Kinematic for exactly that. Attaching the platform to an empty parent and moving the parent works at every speed. | Treat a short move of a Kinematic body as motion, and leave Teleport as a jump; or document the parent | The first |
| 2 | **Save Game fails from then on** when an Actor Reference save field names an actor that was destroyed or left behind by a Change Scene. The message does not say which field. Saved variables like this are saved as empty. | Save it as empty always; only if the actor once existed; or document the refusal | The second |
| 3 | **An input let go during Set Game Paused never runs Released,** so a character that stops on Released walks on after a pause menu. | Run it on resume; run it as the pause begins, as Layers Only does; or keep it, documented | As the pause begins. A game that expects a held key to carry on would change. |
| 4 | **Jump cancels an upward launch** without a Dynamic Rigid Body: a launch to 1,225 units reaches 270 with a Jump in the same frame. | Never let a jump lower the upward speed; add the two; or document it | The first |
| 5 | **Change Scene stops every sound,** also music of the Game Instance. The pages say so now. | Leave it; or keep sounds whose owner stays | The second, later |
| 6 | **Teleport's Reset Velocity does nothing** for a character without a Dynamic Rigid Body: after a fall it goes on falling as fast. | Reset it there too; or keep it, documented | Reset it |
| 7 | **Move Character in 3D moves a fixed capsule** of radius 40 and height 180, whatever the Collider. A box 2 m wide ends 59 units inside a wall. The page says so now. | Use the Collider's shape; fit a capsule to it; or keep it | Fit a capsule |
| 8 | **Movement Started and Stopped flicker** while a character without a Rigid Body jumps against a 2D wall. | Count less than 1 unit a second as standing still (tried, it helps); or leave it | The first. Something slower than 1 cm a second then counts as standing still. |
| 9 | **More than 32 sounds that wait for the first click** lose the oldest, often the music. | Document it; raise the limit; or drop by the voice limit's order | The last |
| 10 | **Turning Movement off lets a Dynamic Rigid Body slide on** while Speed reads 0. The page says it slides. | Brake it; let Speed read the real speed; or keep it | At least the real speed |
| 11 | **Find Path to keeps the height of its two ends,** though its page says that they snap onto the mesh. | Snap them; or change the page | Snap them |
| 12 | **Spawned actors are saved without Register Save Actor,** though two pages say they need it. | Correct the pages; or require it | Correct the pages, since requiring it would drop actors from games that work |
| 13 | **One locked rotation axis in 3D does not hold** while the body turns about the others. Two or three hold. | Clear the turning about it at each step; or document it | Clear it. A trial brought about 80 degrees in 300 steps down to under 1 in free space, but hard contacts still leaked up to 37. |
| 14 | **Set Actor Enable Collision does not reach a limp ragdoll's bones.** | Follow the page; or document it | Document it, since games that let a dead character go limp rely on it |
| 15 | **Very slow 3D bodies stop by themselves,** below about 10 to 15 units a second. It looks built into the physics engine, and the pages say so now. | Keep it; or work around it | Keep it |

The author's list "Still open" in `handoff/feature-audit-gameplay/REPORT.md` on `agent/feature-audit-gameplay-s10a` also stands unchanged.

## Checks

All on `d7855ddf71`, the last real commit, unless the row says otherwise. Each ran through the repository's own runner, one at a time.

| Check | Scope | Result |
| --- | --- | --- |
| Unit tests | 207 files by explicit path, on `e83ce3d17f`: the 21 test files the branch changes; every test of the input package (7) and the physics package (35); the audio tests of the render package; 118 runtime tests chosen by area (movement, physics, input, saves, scenes and streaming, timers, sound, navigation, Behaviour Trees, pause, focus, Play); every test of the player (30); the editor's tests that use the input capture or the audio backend; the documentation page tests; and the three fixed files, `apps/player/package-side-effects.test.ts`, `apps/editor/src/services/edit-gesture-boundaries.test.ts` and `playwright.config.test.ts` | 3,276 passed, 13 skipped, none failed. The commit after it, `d7855ddf71`, changes one comment, so the result still holds |
| Unit tests again | The 21 changed test files, on `d7855ddf71` | 564 passed |
| Type checks | The changed packages (core, input, physics, render, runtime), the player, and the editor's four programs with `node apps/editor/scripts/typecheck.mjs` | Pass |
| eslint | The 42 code files the branch changes | Pass |
| Promise lint | `pnpm lint:promises`: the sources of the runtime, the storage package and the editor's services | Pass |
| `pnpm test:tooling` | All tooling contracts | 283 passed |
| `node scripts/check-public-hygiene.mjs` | Tracked files, and with `--range` and `--commits` the added lines and the messages of every commit from `main` to `d7855ddf71` | No violations |
| `node scripts/chunk-cycles.mjs` | The editor build with its player that the browser run made. One import changed: the input resolver now takes a function from the ring buffer module | No chunk import cycles |
| Browser specs the branch adds | `e2e/movement-navigation.spec.ts` (`40c9a3a243`) and `e2e/physics-inspector.spec.ts` (`a29e3d085e`) | 2 passed |
| Browser specs of the changed features | 14 more files: `p11-ai`, `p16-audio`, `input-mode`, `scene-layer-button-states`, `scene-layer-joystick`, `touch-shell`, `play-touch-trace`, `save-game-parity`, `save-game-workflow`, `scene-change-keeps-shared-assets`, `scene-streaming`, `ragdoll`, `qa-animation-overlap`, `mouse-look` | 43 passed, none failed or flaky |
| Documentation site | Built as part of the browser run's build, with the changed pages | Built |

About the browser runs: the Chromium installed here is version 159, and the repository's Playwright asks for a newer revision. Following the earlier session's note, I pointed Playwright at a folder of links that give the installed browser the wanted revision's name. Nothing was downloaded. So the browser results come from a slightly older Chromium than CI uses. `mouse-look.spec.ts`, which the author saw fail on their machine with and without their work, passed here.

Not run: the unfiltered unit suite, coverage, the other browser specs, `pnpm verify`, a workspace-wide type check, and anything on a device.

## New tests and their local times

The six cases of the repair, each run alone:

| Test | Time |
| --- | --- |
| Graph Move to: the hovering drone patrols on | 119 ms |
| Graph Move to: a falling body finishes when it lands | 42 ms |
| Graph Move to: a body on a shelf still ends | 48 ms |
| Behaviour Tree task: the hovering drone succeeds | 70 ms |
| Behaviour Tree task: a body on a shelf still ends | 31 ms |
| Behaviour Tree task: a falling body runs until it lands | 27 ms |

None needs an explicit limit. In the 21 test files the branch changes, the slowest single case takes 274 ms here (in `scene-streaming.test.ts`), so none of the cases the taken commits add comes near 1.5 s either. The author's report gives their own times.

## Notes

- Two short scripts opened the installed Chromium outside the shared test queue, one at a time: one read whether the motion permission request exists, one read the rotation rates of a stand-in gyroscope. The second ran while the unit run was going. Neither is on the branch.
- Four temporary unit tests ran through the queue and were removed afterwards: a tick by tick trace of a falling body while I wrote the repair, the height at which a Movement character leaves the ground, the top spin of a 2D body, and the commit's 2D lock test with its two calls taken out. None is on the branch.
- Nothing is left running, and no change is uncommitted.

# Second round

Two faults in `4ff356f6d1` were reported and are repaired here, in three new commits on top of the first round's report. The rule below replaces the definition of falling under "The repair of `3ddf6c75bd`". The last real commit is now `f2986fd49e`.

| Commit | What it does |
| --- | --- |
| `e375d9ba01` | The fall of a dynamic body is judged in game time, from the walk's first tick, and across new targets (fault 2, and rules 1 to 5). |
| `b6ce4efef9` | A move of a dynamic body the crowd cannot take in ends as Failed once the body does not fall into reach (fault 1). |
| `f2986fd49e` | One more test of the first commit's rule (point 5 below), and half a sentence on both pages. |

**Unmerged work remains.** All three, and `2e9dde731b` and `4ff356f6d1` before them, are only on this branch and wait for the next batch.

Skills used: writing-tests, babylonjs, wait-efficiently.

## The rule as built

**At the destination.** The body is a Dynamic Rigid Body in a 3D Physics World on a Ground NavMesh, and its origin is further from the ground than max(Nav Agent Height, accept radius). It arrives at once when nothing pulls it toward that ground. Otherwise it arrives when it comes within that distance (it lands), or once either of these holds, in simulated seconds:

- **At rest:** its height changed by less than 5 units a second in every tick over a quarter of a second.
- **Out of time:** it reached no new lowest point, by 1 cm, for longer than `2 * sqrt(2 * h / pull)` and at least half a second. `h` is the query's reach of 4 m, or how high the body rose over its lowest point if that is more. At normal gravity that is 1.81 s.

**Out of reach.** While the body has no crowd agent, the move waits as long as the same record says that it falls and the navmesh still lies ahead of the fall. Otherwise it ends: Failed on the graph node's On Finished, failure for the task, with one `nav.agent_off_navmesh` warning for each actor and session. The existing code and its message ("does not move because it is not standing on the NavMesh") say it, so I added none.

**The record** (`packages/runtime/src/body-fall.ts`) starts in the walk's first tick, moves on once a tick whoever asks first, and passes to the actor's next walk. A tick that advances no simulated time changes nothing in it.

**Where this goes beyond the ruling, and why.** Each has a test that fails without it.

1. **The limit for rest is lower under weak gravity:** the smaller of 5 units a second and a sixteenth of what gravity adds in a second (at normal gravity 5 is the smaller one, down to about a twelfth of it). With a flat 5, a body that starts to fall with a Gravity Scale of 0.01 passes for resting for its first half second and arrives 3.3 m up.
2. **`h` grows with the arc.** Taken literally, the time of an arc that stays within 4 m ends the move of a body that a launch pad throws 10 m up: it is 2.85 s in the air, so after 1.81 s it would fail in mid-air with a warning, where `main` waits for the landing and goes on. Within the reach the formula is the ruling's.
3. **A body that falls past the navmesh ends.** It makes new lowest points for ever, so the test alone would let it wait for ever. The navmesh now tells its height range (`heightRange`, from its tiles), and the move fails once the body is more than 4 m below the lowest of it, or above the highest where gravity pulls up.
4. **A body the full crowd has no place for ends the same way,** without a warning, as the Move to page says of every actor past 128. A dynamic one waited for ever.
5. **Standing on the ground, or resting, starts the arc's time anew.** Otherwise a walk uphill of more than 1.81 s would use it up, and a jump at the top would arrive in the air.
6. **A quarter second at rest counts from the end of the first slow tick.** A single tick can be longer than that (Time Dilation 8 at 30 frames a second) and span the top of a jump.

An untracked Move to (no On Finished wired) warns but is not given up: as with a destination no route leads to, the actor goes on should it come into reach later.

## What differs from `main` for a game that works today

For the owner. On `main` a graph's Move to succeeds as soon as the actor is over the destination, at any height, even in mid-air. After these commits an actor with a Dynamic Rigid Body that is still coming down succeeds when it lands instead. A concrete case: a character that jumps onto its patrol point and plays an idle animation from On Finished starts that animation on the ground, up to the length of the jump later, no longer in the air. Actors without a Rigid Body, with a Kinematic one, in 2D and in Scene Layers are not touched. Actors that hover without gravity, walk on a high ledge or are held level by a script succeed in the same tick as on `main`. What can take longer is a body gravity pulls that keeps changing its height over the destination: the table shows how much. The one to know about is a hover made by setting the vertical speed to 0 each tick, or the height alone, with gravity left on. Such a body really sinks, about 16 units a second, so it succeeds only once it has sunk to its Nav Agent Height; a Gravity Scale of 0 makes it hover and succeed at once. Two moves that never ended on `main` now end as Failed with a warning: one of a body hovering or resting more than 4 m over the navmesh, and one of a body that fell out of the level. A game whose graph waits on such a move for ever will now run what follows On Finished. A Behaviour Tree's Move to only gains: it never succeeds later than on `main`, and it now ends in cases where it ran for ever. My recommendation is to take it as built: a body that arrives later had not come to a stop there, and a level one does not wait.

Measured with a flight of 4 m at 3.5 m a second, 3 m over the ground (the climbing one starts 2.3 m up), on `main` and with these commits:

| How the body is held | `main` | Now |
| --- | --- | --- |
| Gravity Scale 0 | tick 69 | tick 69 |
| Walks on a ledge | tick 69 | tick 69 |
| Its vertical speed undoes gravity each tick | tick 69 | tick 69 |
| Its height set and its vertical speed set to 0 each tick | tick 69 | tick 69 |
| Only its vertical speed set to 0 each tick (it sinks) | tick 69 | tick 294 |
| Only its height set each tick (its speed grows and it sinks) | tick 69 | tick 294 |
| Bobs up and down by 1 cm | tick 69 | tick 123 |
| Bobs up and down by 13 cm | tick 69 | tick 132 |
| Climbs at 1 m a second | tick 69 | tick 111 |

A body that has only just come to rest, or whose Move to starts while it is already over the destination, arrives up to a quarter of a second and a tick later than on `main`.

One gap is left, and I did not close it: a body that climbs for more than 1.81 s over ground that has no navmesh, further up than its Nav Agent Height, has used up its arc's time, so if it jumps right then it can arrive in the air. It needs all of that at once.

## Tests

"Before" is the first round's repair, `ba5d47d5de`; "`main`" is `700e0a72b3`. I ran the new test files against both in separate checkouts. Times are of one case here.

| Test | Before | On `main` | Time |
| --- | --- | --- | --- |
| Graph: a launch carries a body over its destination; On Finished runs as it lands | fails: 50 ticks after the launch, in the air | fails: 20 ticks after it, in the air | 46 ms |
| Task: the same | fails: 51 ticks after the launch, in the air | passes | 22 ms |
| Graph: Time Dilation 0 for 120 ticks of a fall; On Finished runs as the body lands, once time runs again | fails: tick 49, 2.7 m up | fails: first tick | 38 ms |
| Graph: the same with Time Dilation 0.005 | fails: tick 49 | fails: first tick | 42 ms |
| Task: the same with Time Dilation 0 | fails: ends while time stands still | passes | 33 ms |
| Graph: a body its script holds level with Gravity Scale 1 finishes in the tick of the same flight with Gravity Scale 0 | fails: tick 98 against 68 | passes | 63 ms |
| Graph: a bobbing body finishes once the longest arc is over, 104 to 110 ticks after its lowest point | fails: after 75 | fails: after 43 | 35 ms |
| Task: a body at rest on a shelf 3 m up, over a target that moves every tick, succeeds within 20 ticks | fails: running after 300 | fails: running after 300 | 17 ms |
| Graph: a drone 5 m up, sent twice, finishes Failed twice, each in the tick after the move began, with one warning | fails: never | fails: never | 19 ms |
| Graph: a body at rest on a ledge 5 m up finishes Failed after 15 to 20 ticks, with one warning | fails: never | fails: never | 20 ms |
| Task: the drone fails at once and the ledge after 15 to 20 ticks, with one warning each; a body dropped from 6 m succeeds | fails: running after 300 | fails: running after 300 | 54 ms |
| Graph: a body dropped from 6 m lands, walks off and arrives, without a warning | passes | passes | 35 ms |
| Graph: a body launched 10 m up comes back and arrives, without a warning | passes | passes | 38 ms |
| Graph: a body that falls past the navmesh finishes Failed 4 m below it, with one warning | fails: never | fails: never | 18 ms |
| Graph: a body that lands when 128 others fill the crowd finishes Failed, without a warning | fails: never | fails: never | 79 ms |
| Graph: a body that starts to fall under a hundredth of gravity finishes as it lands | passes | fails: first tick, 3.3 m up | 69 ms |
| `body-fall.test.ts`: every free arc counts as falling to its end, for five strengths of gravity, six lengths of tick and four heights | new code | new code | 8 ms |
| `body-fall.test.ts`: a jump has its whole time after a longer walk uphill, and after a rest | new code | new code | under 1 ms each |
| `body-fall.test.ts`: gravity that pulls up; a body that only rises ends after 1.8 to 1.9 s | new code | new code | under 1 ms each |
| `recast-backend.test.ts`: the navmesh knows its height range, with and without a tile cache | new code | new code | 6 and 12 ms |

Where a test could not fail on the old code, I made the new code wrong in the way it guards against, and it failed:

- The drop from 6 m fails when a body out of reach ends at once instead of waiting for its fall.
- The launch 10 m up fails with the arc's time taken literally: Failed with a warning, in the air.
- The hundredth of gravity fails with a flat 5 units a second: Success at 3.3 m up. So does the test of the free arcs.
- The free arcs also fail when the first slow tick counts, and the two jumps when standing or resting does not start the arc anew.

The six cases of the first round still pass, unchanged. None of the new cases needs an explicit limit.

## Checks of the second round

On `b6ce4efef9` unless the row says otherwise. `f2986fd49e` after it adds one test and half a sentence to two pages.

| Check | Scope | Result |
| --- | --- | --- |
| Unit tests | 150 files by explicit path: every test of the navigation package, the runtime tests that use navigation, Behaviour Trees, Rigid Bodies or Time Dilation, the editor's, player's and other packages' tests that use navigation, the documentation page tests, and the three fixed files | 3,649 passed, 31 skipped, none failed |
| Unit tests again | On `f2986fd49e`: `body-fall.test.ts`, the node page and heading tests, and the three fixed files | Pass |
| Unit tests again | On the same content before that commit's page wording: the four changed test files | 153 passed |
| Type checks | The navigation and runtime packages, the player, the editor's four programs; the runtime package again with the last test | Pass |
| eslint | The 10 code files this round changes | Pass |
| `pnpm test:tooling` | All tooling contracts | 283 passed |
| `node scripts/check-public-hygiene.mjs` | Tracked files, and the added lines and messages of every commit from `main` on, this report's included | No violations |
| `node scripts/chunk-cycles.mjs` | The build the browser run made | No chunk import cycles |
| Browser specs | `p11-ai` and `movement-navigation`, with the installed Chromium as in the first round | 6 passed, none flaky |

Not run: the unfiltered unit suite, coverage, the other browser specs and anything on a device. The skipped unit tests are skipped by the files themselves; one file of the 150, the tick cost benchmark, runs only on request.

The measurements above came from a temporary unit test in the two separate checkouts, which are removed. Nothing is left running, and no change is uncommitted.
