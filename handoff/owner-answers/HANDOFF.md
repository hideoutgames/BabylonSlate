# Handoff: saves, streamed Scenes, the four hosts, animation and AI

For an agent or person with no history of this work. Nothing below is in `main` unless it says so. `main` was at `6602e03f88`. Pull request 2327, then in CI, holds Class by text, Is Loading at `978f06f652` and the shared state code.

**The reports** are `handoff/owner-answers/REPORT.md` on this branch (P3 is section 14, the review points sections 15 and 16) and `handoff/animation-ai/REPORT.md` on `agent/animation-ai-report-s15av`.

## Branches, in the order to merge them

| Branch | Head | Holds | State |
| --- | --- | --- | --- |
| `agent/play-class-by-text-s15ak` | `6c8c741f4c` | A Class that only text names fails in Play as in a package; a Scene that only text names brings its Classes | In pull request 2327 |
| `agent/is-loading-game-s15ag` | `e543bccba2` | Is Loading, Begin Play on Load, C1, D1 | Taken for the next batch |
| `agent/persistent-state-p1-s15ah` | `adbf62c9b6` | Shared state code | In pull request 2327 |
| `agent/persistent-state-p2-s15al` | `005cd626b9` | Persistent State with all review points and the owner's answer 2. Contains the two above it, D1 and main | Reviewed; its last point is fixed and waits for a look |
| `agent/persistent-state-p3-s15at` | `b8040f96af` | Saves hold streamed Scenes. Contains P2 | Reviewed; its four points are fixed and wait for a look |
| `agent/hosts-parity-clean-s15aj` | `00d54e927e` | Tests of the four hosts, main merged in | Taken for the next batch |
| `agent/hosts-animation-ai-s15as` | `fb7af59a9e` | Three tests of the four hosts, and the Behaviour Tree's Move to | The Move to fix waits for a first review |

Merging P3 brings Is Loading, P1, P2 and D1 with it.

## The owner's answers

**Built:**

- **Begin Play on Load off in a kept room** (answer 2): on P2. The first load begins every actor. As the room comes back, one with the setting off runs no Begin Play, nor do its components, and Event On State Restored still runs. `owner-admission.ts:284`. The test failed first and covers a placed and a spawned actor, a component, two visits, and a fresh load after Clear Persistent State.
- **Move to in a Behaviour Tree** fails when no way leads on: on the audit branch, `runtime-navigation.ts:1533` (`taskStranded`). It was finished before the word came to leave it.
- **D1**, the second writing of two loads: on Is Loading, `session-boundaries.ts` (`waitingSettle`). Also finished before.

**Decided and not built.** Lines are those of the P3 branch, in `packages/runtime/src/`:

| What | Where | What a test must hold |
| --- | --- | --- |
| 1. New Game: the actors it makes again run Event Begin Play, with Is Loading on False | Branch above Is Loading, or above P3 once that is in. `save-game-world.ts:721` (`reset`) drops them; `owner-admission.ts:284` lets none begin inside the boundary | A placed actor that the game destroyed comes back and begins play once with Is Loading False, after the fields are at their defaults and before the node goes on. One that was still there does not begin again. What its Begin Play sets stays: no second writing. Begin Play on Load off makes no difference here. In a paused game it waits |
| 3. C2: the second writing leaves a reference alone that the save stored as empty only because it could not name its target; the Save Games page says so | Same. `save-game-world.ts:335` and `:342` know it while saving, but the save does not. `actor-state.ts:159` writes null. The mark has to be in the save, and `actor-state.ts:432` (`writeAgain`) has to skip it | Begin Play makes a helper without a Save Game component and keeps it in a saved variable. After a load it names the new helper, not None. A variable that was really empty at the save is empty after the load, also when Begin Play fills it. The same inside an Array, a Map and a Structure: decide whether the whole variable or only the entry is left alone. `docs/scripting/save-games.md` has advice to replace |
| 4. A save holds every Portal link that a script made, by itself | Above P3 and above main once the Portal link step is in. The node is `linkPortal`, `script-component-functions.ts:183`. Needs a new kind of reference: a Portal inside a streamed Scene, by its Scene Streaming actor and its id in the document | A link between two Portals of the main Scene, one into a streamed room that is loaded, and one into a room that is away: each leads to the same Portal after a load in a new session, in Play, a Preview Build and both packages. A Portal that is gone gives one warning |

## Open points

- **After Load Game, a room that a script held is not held any more.** With Auto Load also on, it unloads once the player is far away. `scene-auto-streams.ts:39` (`heldLoad`) holds the number of the old load; `scene-streams.ts:309` (`loadSaved`) loads anew. It needs a way to ask Auto Load for the hold and to give it back. I left that file alone.
- **A saved room cannot tell an actor that is new since the save** from one that did not change. With Begin Play on Load off, such a new actor does not run its first Begin Play. Not tested.
- **The 8 ms of real time** in `scene-realization-work.ts:4` decide the tick in which a streamed Scene is ready, the tick in which one is gone, and which of two Scenes that load at once begins first. Older than this work; named, not changed.
- **A main Scene's variable that names an actor in a saved room** is empty after a load. The page says so.
- **Class by text:** a Class that a Scene finds only through an Asset Registry search of a folder is not brought.
- **Question for the owner:** when a room is loaded now but was away at the save, Load Game loads it again as it was saved. Recommended: keep it so. The other way is that it goes away.
- **Still to do after the merge:** a browser test of a kept room with Auto Load by sight, in Play and a Preview Build. Away and back twice, an opened door open in the first frame, a destroyed actor gone, one spawned actor there once, State Restored once for each return, and a Portal link into the room.

- **When main is merged into P2 or P3 again,** `.agents/reference/architecture/object-model.md` conflicts: keep both sides.
- **A room inside a saved one, with its own Persistent State off,** is not loaded in a new session: a player who stood in it would fall. By the rule that such rooms are in no save.

## What was measured

- The cost of Persistent State, by `HAPTIC_STREAM_BENCH=1 pnpm test packages/runtime/src/scene-stream-state.bench.test.ts`. Figures in section 15.
- Animation, Behaviour Trees, Move To and Timelines tick by tick in the four hosts: no difference.

**Not measured:** anything on a phone or tablet; a save with very large rooms; sprite animation, custom tasks and decorators, tweens and Scene Layer clips across the hosts.

## Checks

P2 at its head: 299 files of the runtime with 4,579 tests, 6,166 of the other packages, 2,613 of the editor, docs and player, and tooling 316 of 316 passed; its browser tests are running. P3: 262 near tests and its browser test passed; the full checks and five browser runs are running.

One round earlier:

| Check | P2, `e512708877` | P3, `7d224da6e2` |
| --- | --- | --- |
| Tests of every changed file | 23 files, 844 passed | 24 files, 862 passed |
| All tests of the runtime | 299 files, 4,576 passed, 33 skipped | 300 files, 4,594 passed, 33 skipped |
| Other packages that concern games | 6,166 passed, 8 skipped | 6,166 passed, 8 skipped |
| Editor, Feature Test, docs, player | 2,613 passed, 13 skipped | 2,613 passed, 13 skipped |
| Tooling | 316 of 316 | 316 of 316 |
| Browser | 9 of 9 | 10 of 10 |
| Types, eslint, public hygiene, import cycles | Clean | Clean |

- **P3, five browser runs in a row:** 5 of 5, each with saved rooms and Persistent State in the four hosts.
- **Is Loading with D1, `e543bccba2`:** 173 near tests and tooling 316 of 316. Its code is also part of both full runs above.
- **The hosts' tests, `00d54e927e`:** 5 of 5 runs with all 9 tests.
- **The audit branch, `fb7af59a9e`:** 296 near tests after the fix, and 5 of 5 browser runs with all three tests.

## How the browser checks were run

Each new or changed browser test ran five times in a row. Runs of two worktrees queue behind each other, so a time limit around a run must leave room for the wait: two of mine were stopped before a test began. Do not edit a worktree while its browser run goes.

Skills used: writing-tests, wait-efficiently.
