# The owner's answers, built

Each has a clean branch of its own from `main` at `1381a5cead`, with nothing under `handoff/`.

# 1. Change Scene ends a pause

**State: reviewed and taken.** Branch `agent/change-scene-pause-s15v`, head `8bc714f330`, two commits.

**What happens now:** the pause of **Set Game Paused** ends once the last Scene is gone and before the next one's Begin Play. The time dilation stays.

| Case | Result |
| --- | --- |
| The new Scene | What ticks on pause and what was held both run. **Is Game Paused** is false on Begin Play already |
| The Game Instance paused the game | The pause ends too, and the Game Instance ticks again |
| The new Scene pauses the game on its own Begin Play | It stays paused |
| While the files of the new Scene load | The last Scene stays paused |
| The files do not come | The last Scene stays paused |
| A level streams in or out | The pause stays |
| A key held since before the pause | Does nothing until it is pressed anew, as at any resume |
| Play, a Preview Build, both packages | The same |

One detail: a sound that the new Scene plays as it begins is held until the next tick, about a sixtieth of a second.

**Tests:** six in `packages/runtime/src/change-scene-pause.test.ts`. Four failed first. The two that did not, the streamed level and the Scene that pauses itself, guard what must stay. The test that held the old rule (sounds of a Scene loaded again) holds the new one. The browser test `e2e/hosts-change-scene-pause.spec.ts` failed first, and passed 5 of 5 runs in a row after.

**Pages:** Change Scene, Set Game Paused, and the scripting reference.

`e2e/four-hosts.ts` comes from the audit branch, which has the same file.

| Check at `8bc714f330` | Result |
| --- | --- |
| All tests of the runtime | 284 files, 4,208 passed, 31 skipped |
| Eleven more packages, or the parts of them that concern games | 380 files, 6,087 passed, 8 skipped |
| Editor (Play, Simulation, scripts), Feature Test, docs, player | 160 files, 2,537 passed, 13 skipped |
| Tooling | 316 of 316 |
| Browser: this one, loading, streaming, saves across Scenes | 5 of 5 |
| Types of the runtime, the player and the editor, eslint, public hygiene, import cycles | Clean |

# 2. Saves skip a Class that changed

**State: done and can be reviewed.** Branch `agent/saves-skip-class-s15x`, head `5627854da9`, one commit.

**What happens now:** the save loads. The actor is left out, and one warning a load names it with its Class.

| Case | The actor | The warning |
| --- | --- | --- |
| A spawned actor whose Class was deleted | Is not made. What named it is empty, and what was attached to it has no parent | The game no longer has the Class of scout (Scout) |
| The same, but the game already spawned an actor of another Class under that id | Stays as it is | scout (Crate) is of another Class than in the save (Scout) |
| A placed actor of another Class now, in the game | Stays as it is. What is attached to it stays so | chest (Crate) is of another Class than in the save (Guard) |
| The same, but the game destroyed it before the load | Stays destroyed | The same |
| The same, and the save holds it as destroyed | Stays as it is | The same |
| The saved Class was deleted, and the Scene places another one | As the placed ones above | The same |

**Still refused:** a spawned actor whose Class the game has but cannot spawn, for example because its script did not load. The data is not lost for good there, so I kept the error `incompatible` rather than drop it.

**A case you did not name:** a spawned actor of another Class under the same id (the second row). It refused the whole save too. I treat it like the placed one.

**Tests:** seven new ones in `packages/runtime/src/save-game-runtime.test.ts`, all failed first. One old test held that a save is refused when another asset takes the old Class's name. It holds the new rule.

**Pages:** Save Games lost its two exceptions, and the reference says the same.

| Check at `5627854da9` | Result |
| --- | --- |
| All tests of the runtime | 283 files, 4,209 passed, 31 skipped |
| Eleven more packages, or the parts of them that concern games | 380 files, 6,087 passed, 8 skipped |
| Editor (Play, Simulation, scripts), Feature Test, docs, player | 160 files, 2,537 passed, 13 skipped |
| Tooling | 316 of 316 |
| Browser: saves in Play, a Preview Build and an export | 5 of 5 |
| Types of the runtime, the player and the editor, eslint, public hygiene, import cycles | Clean |

# 3. Components begin before their actor

**State: done and can be reviewed.** Branch `agent/begin-play-order-s15y`, head `ee68c376af`, two commits.

**What happens now:** an actor's components begin play in their order, then the actor, then the next actor. This holds at the start, after Change Scene, for a level that streams in, in a Scene Layer, and for a spawned actor, also one whose deferred spawn is finished.

**What Unreal does** (from what I know of its source, which I could not open here):

| Moment | Unreal | Here |
| --- | --- | --- |
| Begin Play | An actor begins its components first, then runs its own event | The same now |
| An attached actor | An actor of its own, which begins in its place in the level | The same. There is no Child Actor Component here, which Unreal begins with the components |
| End Play | The mirror: the actor's event first, then its components | Actors have no End Play event here |
| Destroyed | The actor's Event Destroyed comes after its components' End Play | **Unchanged:** the components' Event Destroyed, then the actor's |

So there was nothing to turn around at the end. A test holds that order now.

**Left as it was:** Event Tick and Event Physics Tick run the actor before its components, as their pages say. Global Events still reach an actor before its components, and each of them before the first Begin Play of its load.

**Shipped graphs that changed: none.** I read every starter and the Feature Test. Three component Classes there begin play: `FT_ScriptPulseComponent`, `FT_CodeSpin` and `FT_CodeInput`. None uses what its actor sets up. The Feature Test's own test and its browser smoke test pass.

**Tests:** seven in `packages/runtime/src/begin-play-order.test.ts`. Six failed first, and the seventh holds the order at the end. Of all tests of the runtime and the object model, three held the old order and hold the new one: a Scene's order, an interface called on a component, and the World's hooks. The browser test `e2e/hosts-begin-play-order.spec.ts` covers the five cases in all four hosts. It failed first, and passed 5 of 5 runs in a row after.

**Pages:** Event Begin Play, Event On Scene Actor Spawned, and the object model reference.

| Check at `ee68c376af` | Result |
| --- | --- |
| All tests of the runtime | 284 files, 4,209 passed, 31 skipped |
| Eleven more packages, or the parts of them that concern games | 380 files, 6,087 passed, 8 skipped |
| Editor (Play, Simulation, scripts), Feature Test, docs, player | 160 files, 2,537 passed, 13 skipped |
| Tooling | 316 of 316 |
| Browser: this one, the Feature Test, Simulation, streaming, saves, Scene Layers, Mouse look | 21 passed, none failed, 1 did not run: the 20 Simulations in a row |
| Types of both packages, the player and the editor, eslint, public hygiene, import cycles | Clean |

Skills used: writing-tests, wait-efficiently.
