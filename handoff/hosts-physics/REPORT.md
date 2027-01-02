# Physics in the four hosts, by numbers

| Branch | Code head | Cut from |
| --- | --- | --- |
| `agent/hosts-physics-s15at` | `2d84260781` | `93c5fb3b24`, with `main` at `6602e03f88` merged in |

**No host plays physics differently from another.** Editor Play, a Preview Build and both packages gave the same numbers to the last bit, in 3D and in 2D. What differs is between one run and the next, in any host, and comes from how long the loading took. One part of that was a plain fault and is fixed. The other is a question for the owner.

| Commit | What |
| --- | --- |
| `3058d70209` | The first step comes one step of game time after Begin Play |
| `ad3f1f13c0` | The audit as a browser test, `e2e/physics-hosts.spec.ts` |
| `6f3f225b09` | The review's H1 and H2 |
| `8581fd145c` | The browser test plays each host twice, as this report always said |

## The review's points

- **H1:** the store of time stays while a ready Scene Layer has physics. A test lets a body fall in a layer through a Change Scene, 27 frames of 0.7 steps, and compares each with a run that changes no Scene. Before the fix it was drawn at -16.57 in the last loading frame and at -15.99 in the next one; a run without a change has -18.76 there. Now all frames are the same.
- What that leaves: with such a layer, the new Scene's own first step may come up to a step early, as on `main`. A start of its own would need a second store for the Scene alone. I did not build that.
- **H2:** the reference says what settles the display history and what does not.

## How it was measured

One Scene a dimension, with a script in Event Physics Tick that notes every body before each of 420 steps. So all of it is counted in steps, and nothing by the clock or from a picture. Each host played it twice: eight runs in 3D and eight in 2D. A hash of every pose of every step is part of it, so runs that part for one step never agree again.

| Asked | Measured | Found |
| --- | --- | --- |
| 1. 3D bodies | A leaning stack of five, a ball down a ramp, a hinged door, a ball on a distance joint. The steps in which each comes to rest and moves again. A crate that sleeps from step 24 and wakes in step 202, as the shelf under it is destroyed in step 201 | The same |
| 2. 2D | The same bodies, with a ball and socket in place of the distance joint. The crate sleeps from step 21 and wakes in step 202 | The same |
| 3. Events | Five balls through a trigger, two of them in one step: in at 18, 21, 21, 25 and 31, out at 36, 38, 38, 40 and 44, the twins always in the same order. Over 370 hits of a tumbling crate, with places and normals | The same |
| 4. Queries | Line, multi line and multi sphere traces, a box sweep, sphere and box overlaps, before the first step, after it and after 200 | The same hits, numbers and order |
| 5. Movement | A walk into a wall, a jump, a slope at 50 degrees (climbed), one at 53 (not), a step of 10 cm | The same |
| 6. First step | See below | Differs by run |

A moving platform is not in it, as you said. Movement with the based movement branch has its own four hosts test.

## The first step

Game time counts while the loading screen shows. So Begin Play came at 0.03 to 0.20 seconds of game time, spread over all hosts alike: Play had 0.10 to 0.13, the plain package 0.07 to 0.20.

**The fault, before the fix.** Loading frames also filled the store of time that physics steps are paid from, and what was left of it went to the first frame after Begin Play. Steps made, against those the game time since Begin Play allows:

| | Ahead by, at most |
| --- | --- |
| 3D | 1.00 step in one run of Play and one of the package with the debugger, at most 0.08 in the other six |
| 2D | 0.94 and 1.00 in the same two hosts, 0.58 to 0.75 in three runs, 0.00 in three |

After it no run is ahead at all. The physics reference already said that only frames that run the Scene count, so I took it for a plain fault. Every run can still be one step behind for a frame or more, because browsers round frame times (0.1 ms). That is not seen: what is drawn lies between the last two steps by the time that has passed.

## The floating crate: real, and not the number of steps

I put a crate on a lake with the default waves into the same Scene and noted it after the same number of steps:

| Run | Begin Play at | Height after 60 steps | after 180 | after 420 |
| --- | --- | --- | --- | --- |
| Play, both runs | 0.1000 s | 1.65 | 19.05 | 0.30 |
| Preview Build | 0.0333 s | 2.80 | 17.19 | 1.54 |
| Preview Build again | 0.1000 s | 1.65 | 19.05 | 0.30 |
| Package with the debugger | 0.2000 s | -0.08 | 20.96 | -0.98 |
| Package with the debugger again | 0.1000 s | 1.65 | 19.05 | 0.30 |
| Package | 0.1667 s | 0.51 | 20.45 | -0.63 |
| Package again | 0.1833 s | 0.21 | 20.73 | -0.81 |

In centimetres. All runs that began at the same game time agree to the last digit, whatever the host. The waves move by a clock that starts with the session and runs while the game loads, so the crate meets another wave each time. Here loading took a fifth of a second and the crate was up to 4 cm off. A big Scene loads for seconds, and then it is anywhere on the wave. So the other session saw something real, but the cause is the time of Begin Play and not the steps.

The same crate moved a sleeping crate 50 metres away by 0.0004 cm: Havok solves the world as a whole. That is why the crate is not in the committed test.

## For the owner

**When should game time begin?** It feeds Get Game Time in Seconds, the waves, and whatever a game computes from either.

1. **At the first Begin Play (recommended).** Get Game Time reads about 0 there, a floating crate goes the same way every time, and a game that uses the time as a start value plays alike in each run. Unreal counts a world's time from about there too, as far as I know. Scripts that run while loading (the Game Instance) would read 0 until then.
2. **At the Begin Play of each Scene.** The same for Change Scene as well, and closer to Unreal, but a game that counts its whole session in game time would have to add the Scenes up.
3. **As now.** Nothing changes. Waves and everything made from game time differ from run to run by the loading time.

## The audio case on iPad

`e2e/p16-audio.spec.ts:317` is not flaky. In that run its shard reached the time limit 6.2 seconds into the test ("Timed out waiting 2827.711s for the test suite to run") and the test was cut off. It passed on desktop in the same run. Eight shards settle it.

## Checks

At `2d84260781`, after the merge of `main`: physics, Scene, Change Scene, water and tick suites, 909 passed, 31 skipped; the browser test, 2 passed. Before it at `ad3f1f13c0`, and for the review's points at `8581fd145c`: Scene, Change Scene, water, physics, tick and save suites, 971 passed, 31 skipped.

- All of `packages/runtime` with the Playwright configuration and the player's side effects: 4,520 passed, 32 skipped. `physics-first-step.test.ts` failed in three of four cases before the fix.
- The new browser test, each host twice: 2 passed. It takes about 3.5 minutes and is not in the timings file yet.
- Tooling: 316 passed. Type checks of the runtime, the player and the browser tests, lint and public hygiene are clean.
