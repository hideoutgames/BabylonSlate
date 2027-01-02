# Handoff: saves, streamed Scenes, the four hosts, animation and AI

For a fresh session with no context. The engine is Haptic; the repository is `hideoutgames/BabylonSlate`. Read `AGENTS.md` and its required rules first. This file says what exists, what is merged, what is open, and what to do next.

**Reports with the reasoning and the figures:**

- `handoff/owner-answers/REPORT.md` on `agent/feature-audit-start-parity-s15o`, the branch of this file. Persistent State is section 13, saves that hold streamed Scenes section 14, the points of the reviews sections 15 and 16.
- `handoff/animation-ai/REPORT.md` on `agent/animation-ai-report-s15av`.

**Words used here:** the four hosts are editor Play, a Preview Build, a package with the debugger and a release package. A room is a streamed Scene. A kept room has Persistent State on. P1, P2 and P3 are the three steps of Persistent State.

# 1. Where everything is

`main` was at `5acb28f712` when this was written. Pull request 2328 was open, head `5eaef224ee`.

| Branch | Head | Holds | Where |
| --- | --- | --- | --- |
| `agent/play-class-by-text-s15ak` | `6c8c741f4c` | A Class that only text names fails in Play as in a package. A Scene that only text names brings its Classes | In `main` |
| `agent/persistent-state-p1-s15ah` | `adbf62c9b6` | P1: the shared code that turns actors into data and back | In `main` |
| `agent/is-loading-game-s15ag` | `e543bccba2` | Is Loading and Begin Play on Load, which are in `main`; and D1, which is not yet | D1 in pull request 2328 |
| `agent/hosts-parity-clean-s15aj` | `00d54e927e` | Tests of the four hosts: input, layers, settings, loading, saves and clocks, sound | In pull request 2328. There the input test is `e2e/hosts-input-keys-and-touch.spec.ts` |
| `agent/persistent-state-p2-s15al` | `005cd626b9` | P2: kept rooms, with every review point and the owner's rule for Begin Play on Load | **Not merged** |
| `agent/persistent-state-p3-s15at` | `b8040f96af` | P3: saves hold kept rooms. Contains P2 | **Not merged** |
| `agent/hosts-animation-ai-s15as` | `fb7af59a9e` | Three tests of the four hosts (animation, AI, Timelines), and the Behaviour Tree's Move to fix | **Not merged** |

**Why the three are not merged:**

- **P2** was reviewed and taken but for one point, S1. That is fixed in `005cd626b9` and needs a look.
- **P3** was reviewed and taken but for four points, S1 to S4. They are fixed in `b8040f96af` and need a look.
- **The audit branch** was never reviewed, and **it must be changed before it merges**: see section 2, step 3.

# 2. What to do next, in this order

**Step 1: P2.** Look at `005cd626b9`, then merge `main` in:

```bash
git fetch origin && git checkout agent/persistent-state-p2-s15al && git merge origin/main
```

One conflict: `.agents/reference/architecture/object-model.md`. Take the line **Auto Load** from `main` and keep the whole block **Persistent State** from the branch.

**Step 2: P3**, which contains P2. Look at `b8040f96af`, then:

```bash
git checkout agent/persistent-state-p3-s15at && git merge agent/persistent-state-p2-s15al
```

If you resolved P2's conflict, this has the same one at most. In it, **Kept** must go on saying "in memory and in saves". Merging P3 alone brings P2 too.

**Step 3: the audit branch.** Git reports one conflict, in `.agents/reference/architecture/navigation.md`. **The code then does not compile, although git shows no conflict there:** `main` now counts standing in seconds, and `MOVE_STILL_TICKS` is gone.

- The place is `taskStranded` in `packages/runtime/src/runtime-navigation.ts` (line 1533 on the branch). It asks for a route each time `walk.still` is a multiple of 30 ticks.
- In `main`, `walkOutcome` adds `this.crowdSeconds` to `walk.still` and works out `asks`: whether another whole `MOVE_STILL_SECONDS` has just passed (`wholeTimes`). Store that on the walk, and let `taskStranded` read it. Do not test a remainder of a sum of seconds.
- Keep the other change in `walkOutcome`: a walk with a `task` does not count as arrived by the graph's fixed 75 units.
- In the page, write `MOVE_STILL_SECONDS` instead of `MOVE_STILL_TICKS`, and keep that a task fails as well.
- Run `bt-move-blackboard.test.ts` and `e2e/hosts-ai.spec.ts`. The browser test names exact ticks. If `main` moved one of them by a tick in all four hosts alike, correct the number; if only one host differs, that is a fault.

**Step 4: what is decided and not built**, section 3.

**Commands for the checks** (one at a time, from the repository root; never the whole suite):

```bash
pnpm test packages/runtime/src/scene-stream-state.test.ts packages/runtime/src/streamed-scene-save.test.ts packages/runtime/src/save-game-runtime.test.ts packages/runtime/src/begin-play-on-load.test.ts
```

```bash
pnpm test packages/runtime/src/bt-move-blackboard.test.ts packages/runtime/src/move-to-result.test.ts packages/runtime/src/runtime-navigation.test.ts
```

```bash
pnpm test apps/player/package-side-effects.test.ts apps/editor/src/services/edit-gesture-boundaries.test.ts playwright.config.test.ts
```

```bash
pnpm exec tsc --noEmit -p packages/runtime
```

```bash
node apps/editor/scripts/typecheck.mjs
```

```bash
pnpm test:tooling
```

```bash
node scripts/check-public-hygiene.mjs --commits origin/main..HEAD
```

```bash
pnpm agent:wait local --script test:e2e -- e2e/hosts-saved-rooms.spec.ts e2e/hosts-persistent-state.spec.ts --trace off
```

- Run each new or changed browser test five times in a row.
- Runs queue behind those of other worktrees. A time limit around a run must leave room for the wait.
- Do not edit a worktree while its browser run goes.

# 3. The owner's decisions

Words in quotation marks are the owner's.

| Decision | State |
| --- | --- |
| New Game runs Event Begin Play on the actors it makes again: "Yes, run it (Recommended)", with Is Loading on False | **Decided and not built** |
| The variable that names a helper which the save cannot name (C2): "Keep what Begin Play set (Recommended)" | **Decided and not built** |
| A Class with Begin Play on Load off, in a kept room: "Yes skip there too but the very first load on stream needs to call it (when they get created) then when it’s load in & out it does not" | **Built**, in P2. Not merged |
| Portal links that a script made: "Saves hold them all (Recommended)" | **Decided and not built** |
| Saves hold kept rooms, decided with the design | **Built**, P3. Not merged |
| The Behaviour Tree's Move to task fails when no way leads on. Decided by the orchestrating session from Unreal Engine's behaviour, not by the owner | **Built**, on the audit branch. Not merged, not reviewed |

Lines below are those of `agent/persistent-state-p3-s15at`, in `packages/runtime/src/`. Build these above `main` once P3 is in it.

## New Game and Event Begin Play

- **Now:** `save-game-world.ts:724` (`reset`) makes the placed actors again and then drops them from what begins play. `owner-admission.ts:284` lets none begin inside the save's boundary unless they are of a load. `session-boundaries.ts:356` is New Game's step.
- **The tests must hold:**
  1. A placed actor that the game had destroyed comes back and begins play once, with Is Loading on False.
  2. That happens after the fields are at their defaults, and before the node goes on.
  3. An actor that was still there does not begin again.
  4. What its Begin Play sets stays: there is no second writing.
  5. Begin Play on Load turned off makes no difference.
  6. In a paused game it waits, and a load that waited is dropped, as now.
- **Pages that say the opposite today:** `docs/scripting/save-games.md:116` and `:134`, and the page of New Game.

## The helper variable

- **Now:** `save-game-world.ts:338` (`leavesOut`) and `:345` (`noteOmission`) know while saving that an actor cannot be named. `actor-state.ts:149` (`encode`) writes null, and the save does not say why. After Begin Play, `actor-state.ts:432` (`writeAgain`) writes that null over the new helper.
- **To build:** a mark in the save for such a reference, which `writeAgain` passes over.
- **The tests must hold:**
  1. Begin Play makes a helper without a Save Game component and keeps it in a saved variable. After a load the variable names the new helper.
  2. A variable that was really empty at the save is empty after the load, also when Begin Play fills it.
  3. The same for a reference inside an Array, a Map and a Structure. Decide first whether the entry or the whole variable is left alone.
- **The page that says the opposite today:** `docs/scripting/save-games.md:131`.

## Portal links in saves

- **Now:** the node is `linkPortal`, `script-component-functions.ts:183`. `streamed-portals.ts:57` (`linked`) remembers links for the session only. P3 already keeps the links of Portals inside kept rooms, as part of the room, and `streamed-portals.ts:76` (`forget`) drops newer ones at a load.
- **To build:** the links of the main Scene's Portals and of Portals in rooms that are not kept, and a reference that names a Portal in a room by its Scene Streaming actor and its id in the Scene.
- **The tests must hold:**
  1. Each of these leads to the same Portal after a load in a new session: between two Portals of the main Scene, into a room that is loaded, and into a room that is away.
  2. The same in Play, a Preview Build and both packages.
  3. A Portal that is gone gives one warning, and the rest loads.

# 4. Open points

| Point | Where | What a test needs |
| --- | --- | --- |
| After Load Game, a room that a script had loaded by hand is not held any more. With Auto Load also on, it unloads once the player is far away | `scene-auto-streams.ts:39` (`heldLoad` holds the number of the old load); `scene-streams.ts:342` (`loadSaved`) | A room with both, loaded by a script, the player far away: still loaded after a load and Unload Delay |
| A saved room cannot tell an actor that was added to the Scene since the save. With Begin Play on Load off, such an actor does not run its first Begin Play | `scene-stream-state.ts` (`SceneWriter` writes no row for what did not change); `owner-admission.ts:284` | A save, then a Scene with one more actor of such a Class: it begins play once |
| A room with the setting off, inside a kept one, is not loaded in a new session. A player who stood in it falls. By the rule that such rooms are in no save | `scene-streams.ts:246` (`inSaves`) | Only if the owner wants it otherwise |
| A variable of the main Scene that names an actor in a kept room is empty after a load. The page says so | `save-game-world.ts` (`stage` takes no actor of such a room as a target) | Only if it is to change |
| A Class that a Scene finds only through an Asset Registry search of a folder is not brought along | `game-classes.ts` | Only if it is to change |
| Kept rooms with Auto Load by sight have no browser test | `e2e/hosts-persistent-state.spec.ts` is the nearest | In Play and a Preview Build, away and back twice: an opened door is open in the first frame, a destroyed actor is gone, one spawned actor is there once, State Restored runs once for each return, and a Portal link into the room still leads there |

**Question for the owner, not answered yet:** a room is loaded now but was away when the game was saved. Load Game loads it again as it was saved. Recommended: keep it so, as nothing vanishes around the player. The other way: it goes away, exactly as at the save.

## What the 8 milliseconds of real time decide

`scene-realization-work.ts:4` and `:107`: work on a room stops after 256 steps or 8 ms and goes on later. So the speed of the device decides three things that a game can observe:

1. the tick in which a streamed Scene is ready, and with it its Begin Play and Streamed Scene Loaded;
2. the tick in which an unloaded one is gone;
3. with two Scenes loading at once, which of them begins play first.

It does not decide the order inside one Scene, nor what a kept room holds: that is the moment Unload Scene ran. This is older than the work here and was not changed.

# 5. What was measured, and what was not

**Measured on one Linux machine:**

- **The cost of Persistent State** for 1,000 actors, without drawing: 5 ms at once as the unload begins, then steps of at most 2.6 ms; about 2 ms to put back what Begin Play changed. An unchanged room keeps 53 bytes, one in which every actor changed 307 KB. The command:

```bash
HAPTIC_STREAM_BENCH=1 pnpm test packages/runtime/src/scene-stream-state.bench.test.ts
```

- **Animation Graphs, Behaviour Trees, Move To and Timelines,** tick by tick in the four hosts: no difference.

**Not measured and not tried:**

- Nothing ran on a phone or a tablet.
- A save with very large rooms, or near the size limit of a save.
- Across the hosts: sprite animation, Play Animation and Play Sound in a tree, custom tasks and decorators, tweens, and Timeline Clips on Scene Layers.
- The engine has no senses (sight, hearing), so there was nothing to compare.

# 6. Checks at the heads above

| Check | P2, `005cd626b9` | P3, `b8040f96af` |
| --- | --- | --- |
| Tests of every changed file | 23 files, 847 passed | 24 files, 871 passed |
| All tests of the runtime | 299 files, 4,579 passed, 33 skipped | 300 files, 4,603 passed, 33 skipped |
| Other packages that concern games | 6,166 passed, 8 skipped | 6,166 passed, 8 skipped |
| Editor, Feature Test, docs, player | 2,613 passed, 13 skipped | 2,613 passed, 13 skipped |
| Tooling | 316 of 316 | 316 of 316 |
| Browser | 7 of 7 | 10 of 10 |
| Types, eslint, public hygiene, import cycles | Clean | Clean |

**P3's changed browser test, five runs in a row:** 5 of 5, each with a new session in all four hosts.

- **Is Loading with D1, `e543bccba2`:** 173 near tests and tooling 316 of 316. Its code is also part of both full runs above.
- **The hosts' tests, `00d54e927e`:** 5 of 5 runs with all 9 tests.
- **The audit branch, `fb7af59a9e`:** 296 near tests after the fix, and 5 of 5 browser runs with all three tests.

**None of these ran with `main` at `5acb28f712` merged in.** P2 and P3 hold `main` at `6602e03f88`. After step 1 to 3 above, run them again.

Skills used: writing-tests, wait-efficiently.
