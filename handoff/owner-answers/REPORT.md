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

**State: the four points of the review are built, see "After the review" below. They can be reviewed.** Branch `agent/saves-skip-class-s15x`, head `241329d0f8`.

**What happens now:** the save loads. The actor is left out, and one warning a load names it with its Class.

| Case | The actor | The warning |
| --- | --- | --- |
| A spawned actor whose Class was deleted | Is not made. What named it is empty, and what was attached to it has no parent | The game no longer has the Class of scout (Scout) |
| The same, but the game already spawned an actor of another Class under that id | Stays as it is | scout (Crate) is of another Class than in the save (Scout) |
| A placed actor of another Class now, in the game | Stays as it is. What is attached to it stays so | chest (Crate) is of another Class than in the save (Guard) |
| The same, but the game destroyed it before the load | Stays destroyed | The same |
| The same, and the save holds it as destroyed | Stays as it is | The same |
| The saved Class was deleted, and the Scene places another one | As the placed ones above | The same |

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

## After the review

| Point | Commit | Result |
| --- | --- | --- |
| S1 | `5a117a2e13`, `e3c763c339`, `241329d0f8` | See below |
| S2 | `ca77ea8e26` | A variable of a Class is empty after the load when the live actor it names is not of that Class, in an array too. One of type Actor still names it. **Not covered:** the keys of a Map and the fields of a Structure keep such a reference |
| S3 | `3b5e7eb037` | The rider keeps its present parent and its present place, with a warning. Its saved place counts from the saved parent, so it would be wrong without it. Longer chains over such an actor are found too |
| S4 | `978117d839` | "40 actors of the deleted Class Enemy are left out." A spawned actor whose id an actor of another Class has now is counted the same way. Placed actors keep their name and Class |

**S1, what happens now:**
- **Load Game loads the Classes first.** It asks only for those of spawned actors that the load has to make. Load Game was latent already, so nothing changes for a graph: the game goes on while they load.
- **Each restored actor holds its Class** while it lives, as Spawn Actor does. It did not before.
- **One list for every host.** A Class counts as gone when the game's asset catalog does not have it. In Play that catalog lists what a package would hold, and it did so already for the Asset Registry nodes.
- **What still refuses a save:** a Class that the game has and cannot load or spawn. The message is "The save needs the Class Enemy, which could not load:" and the reason. Save Games has this one exception.

**Tests of S1:** three in the worker, all failed first. The browser test `e2e/save-spawned-classes.spec.ts` plays two versions of one game in Play, a Preview Build and a package at one address. In the second version the Class is still in the project and nothing names it. Play failed first with "Actor definition is unavailable: Enemy". It passed 5 of 5 runs in a row, at about 70 seconds each. It does not cover a package with the debugger.

**Found on the way, for later:** Play lets Code spawn a Class that only a text names, such as `"Enemy"`. A package does not hold that Class, so the same line fails there. That is a difference between Play and a package outside this work.

| Check at `e3c763c339` | Result |
| --- | --- |
| All tests of the runtime | 283 files, 4,215 passed, 31 skipped |
| Eleven more packages, or the parts of them that concern games | 380 files, 6,087 passed, 8 skipped |
| Editor (Play, Simulation, scripts), Feature Test, docs, player | 160 files, 2,537 passed, 13 skipped |
| Tooling | 316 of 316 |
| Browser: saves | 6 of 6 |
| Types of the runtime, the player and the editor, eslint, public hygiene, import cycles | Clean at `241329d0f8`. The commit before it had one type error, in the browser test |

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

# 4. The node Is Loading

**State: done and can be reviewed.** Branch `agent/is-loading-game-s15ag`, head `197247277f`, two commits. **Its base is the head of `agent/saves-skip-class-s15x`, `241329d0f8`**, so take that one first. The old name was never committed.

**Please read first: in an actor's own Event Begin Play, True hardly ever runs yet.** Load Game does not run Begin Play again on the actors of a save. When a new session loads a save, the placed actors have begun play before the load, so they get False. In the case the owner described, the result is right all the same, as the table below shows. But it is Load Game that makes it right, and not the node. Persistent State changes this, since a kept room does run Begin Play again. See the question.

## What it does

| | |
| --- | --- |
| Shape | One execution input. **False** above **True**. No data pins |
| Where | The Save Games group. Found by "loading", "save" and "load game", while Save Game and Load Game stay first for their own names |
| In code | `Engine.SaveGame.isLoading()` |
| True | While Load Game applies the save, in Event On Game Loaded, and in the Begin Play of what the load makes new: items of a virtualized list, and the content of a Layer Component |
| False | At the start, after Change Scene, in a level that streams in, after New Game and Save Game, past a Delay or any wait, and on **Completed** of Load Game |
| An actor that a script spawns in On Game Loaded | False. The save does not hold it. This does not depend on whether its Class had loaded |

**The flag** is one small class, `GameLoading`, with two calls: one for what a restore does itself, one for each event. A streamed Scene can raise it in the same way. The page says that this second case comes with Persistent State.

**No load starts another Scene today.** Load Game loads the fields alone in another Scene, and the game changes the Scene and loads again. That Change Scene gives False.

## What Load Game does with helpers that a Begin Play spawned

Unchanged, and measured:

| | Helper with a Save Game component | Without one |
| --- | --- | --- |
| At the start | 1 | 1 |
| After Load Game in the same session | 1 | 1 |
| After Load Game in a new session | 1: the one that Begin Play spawned is removed, and the saved one is made | 1: the one that Begin Play spawned stays |
| After New Game | **0**: New Game removes spawned actors, and no Begin Play runs | 1 |

The order asks for one helper after New Game. With a Save Game component it is none today. I kept it as it is, and the Save Games page says so.

## A fault, fixed in its own commit

`197247277f`: when a load showed another Scene Layer Actor in a Layer Component, that actor was made without its Event Begin Play, so what it sets up there was missing. It runs now, with True. Its test failed first. The actor that it replaces still goes without Event On Actor Destroyed. I left that.

## Tests

Seven in the runtime, one for the pins, three for the search, one in code. The browser test `e2e/hosts-is-loading.spec.ts` covers all four hosts, and in both packages a new session too. It passed 5 of 5 runs in a row.

**Feature Test:** not changed. Its rule leaves out a node that joins a family it already shows.

| Check at `197247277f` | Result |
| --- | --- |
| Tests of every changed file and its packages | 99 files, 3,467 passed |
| All tests of the runtime | 284 files, 4,222 passed, 31 skipped |
| Eleven more packages, or the parts of them that concern games | 380 files, 6,088 passed, 8 skipped |
| Editor (Play, Simulation, scripts), Feature Test, docs, player | 160 files, 2,538 passed, 13 skipped |
| Tooling | 316 of 316 |
| Browser: this one, saves, Layer Components | 9 of 9 |
| The documentation site builds. Types, eslint, public hygiene, import cycles | Clean |

## Question for the owner

1. **Should the spawned actors that Load Game makes run Event Begin Play, with Is Loading on True?** Today they don't, as the Save Games page says. So an enemy that equips itself in Begin Play comes back from a save without its weapon, if the weapon has no Save Game component.
   - *Recommended:* yes, and the saved values are put back after it, just as for a kept room. Then both ways of restoring follow one rule, and the node does in Begin Play what its name promises. It changes what existing graphs do on a load.
   - No, leave it. On Game Loaded and an Event Dispatcher do the same by hand.

# 5. Persistent State for streamed Scenes

**P1, sharing Save Game's code: done and can be reviewed. P2 waits for your word on Auto Load's step A2.**

Branch `agent/persistent-state-p1-s15ah`, head `51fcd43ffe`, one commit. **Its base is the head of `agent/is-loading-game-s15ag`, `197247277f`**, and not `main`: P1 moves code that the saves branch changed, so from `main` the two would conflict. The order to take them is saves, Is Loading, P1.

- **New module:** `packages/runtime/src/actor-state.ts`, class `ActorState`. It has the values by member id, references by id, Enum and Structure ids, places and parents, tolerant staging with its warnings, writing into an actor, and putting back what the actor held.
- **What stays in `SaveGameWorld`:** which actors a save follows, the choices in the Save Game component, spawned actors and their Classes, the rollback of a failed load, and New Game.
- **Behaviour:** the same. I moved the code by script and compared the lines: only the seams differ. All save tests pass, and none of them changed.
- **One new test** uses the module without a Save Game, as a kept room will.

| Check at `51fcd43ffe` | Result |
| --- | --- |
| Tests of every changed file and its packages | 100 files, 3,468 passed |
| All tests of the runtime | 285 files, 4,223 passed, 31 skipped |
| Eleven more packages, or the parts of them that concern games | 380 files, 6,088 passed, 8 skipped |
| Editor (Play, Simulation, scripts), Feature Test, docs, player | 160 files, 2,538 passed, 13 skipped |
| Tooling | 316 of 316 |
| Browser: saves, Is Loading | 7 of 7 |
| Types, eslint, public hygiene, import cycles | Clean |

# 6. The Change Scene cases that had no test

**State: done and can be reviewed.** Branch `agent/change-scene-pause-tests-s15ai`, head `c97e40078c`, cut from `main` at `f74ba1c960`. One commit, tests only.

- A Scene Layer that stays over the change ticks again and does not begin again. Its sound, and one of the Game Instance, were held by the pause and play on. Neither is stopped.
- With a time dilation of 0 the pause ends, Event Tick runs again with no time in it, and the game stays frozen until the speed is set.

No fault found. Both fail when Change Scene no longer ends the pause.

# 7. The Begin Play order: the points of the review

**State: done, ready for the batch.** Branch `agent/begin-play-order-s15y`, head `7877b83600`: two commits above `ee68c376af`, and a merge of `main` at `f74ba1c960`, which had no conflict.

1. **B1 and B2.** What an actor has waiting now runs first, then its components, then its own Begin Play. That is Event On Scene Actor Spawned and the sounds and effects that play on start, and only those: any other event that waits for the actor keeps its place after Begin Play. My first version moved such an event too, and the test of the Actor Switcher found that.
   - Tested at the start, after Change Scene, in a level that streams in and for a spawned actor.
   - **A spawned actor changes more than you asked.** Its sounds that play on start began after its Begin Play before this branch already. They now begin before it there too, so that the order is one everywhere.
2. **A component that destroys its actor** ends it: the other components and the actor do not begin play. As the actor never began, it does not run Event On Actor Destroyed.
3. **The page** now says that a component reads its actor's variables at their defaults, or at what the scene or the spawn gives them, and that the actor does not wait for a Delay in its component's Begin Play.

Each of the three new tests failed first.

| Check at `7877b83600` | Result |
| --- | --- |
| Tests of every changed file | 7 files, 124 passed |
| All tests of the runtime | 286 files, 4,332 passed, 32 skipped |
| Other packages, or the parts of them that concern games | 383 files, 6,104 passed, 8 skipped |
| Editor (Play, Simulation, scripts), Feature Test, docs, player | 161 files, 2,578 passed, 13 skipped |
| Tooling | 316 of 316 |
| Browser: the order in all four hosts, sound, Layer Components | 5 of 5. The order test passed 5 of 5 runs in a row |
| Types, eslint, public hygiene, import cycles | Clean |

Not run: the documentation site build for the changed page, and the browser tests outside these three files.

# 8. Part 2 of the start audit, as a clean branch

**State: done and can be reviewed.** Branch `agent/hosts-parity-clean-s15aj`, head `f1c8c97258`, from `main` at `f74ba1c960`. Six browser test files and the three corrected pages, nothing else. `e2e/four-hosts.ts` is the one in `main`, unchanged.

The nine tests passed in 5 of 5 runs in a row. Docs and the required tests: 12 files, 83 passed. Tooling 316 of 316. Editor types, eslint and public hygiene are clean. Not run: the unit tests of the packages, as no source file changed.

# 9. Saves: references to an actor of another Class

**State: done and can be reviewed.** Branch `agent/saves-skip-class-s15x`, head `a763cdd4a9`, two commits above `241329d0f8`.

- **Map values and Structure fields, at any depth,** are emptied on a load as a plain variable is, and nothing beside them. A test failed first.
- **The keys of a Map** cannot hold an actor in a save: saving one fails with "Saved Map keys must be strings or finite numbers", as before. So there is nothing to empty there.
- **The Class is decided by its id.** It no longer matters whether the variable's Class is still loaded. A test failed first.

# 10. Is Loading, and Begin Play on Load

**State: done and can be reviewed.** Branch `agent/is-loading-game-s15ag`, head `ccbef3d1d9`. It contains the saves branch at `a763cdd4a9` **and now the Begin Play order at `7877b83600`**, because "components first" needs that one. So take the Begin Play order and the saves first.

1. **Pages:** the sentences about the kept state of a streamed Scene are gone. They come back with P2.
2. **A replaced Layer Component actor** runs Event On Actor Destroyed, with Is Loading on True. A test failed first. The content now changes only once the load can no longer fail.
3. **The owner's answer A:** every actor that Load Game makes runs Event Begin Play, with Is Loading on True.

## How it behaves

- **The setting** is Begin Play on Load in the Class Defaults of every actor Class, on by default. A child Class takes it from its parent. It is not shown for Scene Layer Actors, which no save holds. In Code it is `this.beginPlayOnLoad`, set in the constructor.
- **The order:** the saved values go in, components begin, actors begin, the saved values go in again, then Event On Game Loaded.
- **"Again" covers the whole save:** also the actors that were still there, and the Save Game fields. So a counter that each enemy adds itself to stays right. What is not saved keeps what Begin Play made of it.
- **Helpers:** an actor with a Save Game component that such a Begin Play spawns is removed again, without Event On Actor Destroyed, since the save holds the one it stands for. So there is always one, with Is Loading or without. A helper without the component is not in the save: the actor spawns it again, and it stays.
- **A load while the host holds the game:** Begin Play, the values and On Game Loaded all wait, in that order.
- **New Game** still runs no Begin Play. I left that, as the answer speaks of loads. The page says so.

## Tests

Nine in the runtime, one in the panel, one in Code, and the browser test `e2e/hosts-begin-play-on-load.spec.ts` in all four hosts, with a new session in both packages. **Feature Test:** the Save Probe has two new actors, one with the setting on and one with it off, and the gate requires the line of the first.

| Check at `ccbef3d1d9` | Result |
| --- | --- |
| Tests of every changed file | 18 files, 542 passed |
| All tests of the runtime | 288 files, 4,363 passed, 32 skipped |
| Other packages, or the parts of them that concern games | 383 files, 6,105 passed, 8 skipped |
| Editor (Play, Simulation, scripts), Feature Test, docs, player | 161 files, 2,580 passed, 13 skipped |
| Tooling | 316 of 316 |
| Browser: both host tests, the Begin Play order, saves, Layer Components | 10 of 10. The two host tests passed 5 of 5 runs in a row |
| Types, eslint, public hygiene, import cycles, documentation site | Clean |

Not run: a full check of the saves branch by itself. Its tests ran there, and everything ran on the branch that contains it.

## Question for the owner

1. **Should New Game run Event Begin Play on the actors that it makes again?** It puts back the placed actors that the game had destroyed, and they come without it. Other actors keep running.
   - *Recommended:* yes, in the same way, with Is Loading on False. An enemy that equips itself in Begin Play is then armed after New Game too.
   - No. A game that wants a clean start uses Change Scene.

# 11. The chain with the batch in CI merged in

The batch at `4c92432b9e` is merged from the bottom up. **These heads replace the ones in sections 9 and 10.** Take them in this order, after the Begin Play order (`7877b83600`):

| Order | Work | Branch | Head |
| --- | --- | --- | --- |
| 1 | Saves | `agent/saves-skip-class-s15x` | `d6315fb2ee` |
| 2 | Is Loading and Begin Play on Load | `agent/is-loading-game-s15ag` | `e59aebbfa4` |
| 3 | Shared state code (P1) | `agent/persistent-state-p1-s15ah` | `e1b5c8adcb` |
| 4 | Persistent State (P2) | `agent/persistent-state-p2-s15al` | `8bde10919c` |

One conflict, `e2e/four-hosts.ts`, for which I took the batch's file. In P1, the code from sections 9 and 10 moved into the shared module. P1 also has one addition there: writing the values a second time after Begin Play, which Load Game and P2 both use.

Checked at `e1b5c8adcb`, which contains the first three: changed tests 108 files, 3,829 passed; runtime 292 files, 4,420 passed, 32 skipped; other packages 383 files, 6,132 passed, 8 skipped; editor and player 162 files, 2,600 passed, 13 skipped; tooling 316 of 316; browser 6 of 6; types, eslint, hygiene and import cycles clean. Not run: the first two by themselves after the merge.

# 12. A Class named only by text fails in Play too

**State: done and can be reviewed.** Branch `agent/play-class-by-text-s15ak`, head `12ba33e7b8`, from `main` at `1e8a23896c` with the batch merged in. One commit of its own.

- Play already worked out what a package would hold, for the Asset Registry nodes. A Class named by text now has to be in that set. So the error and its moment are the same in all hosts: "Class Crate is missing from the asset catalog".
- The Scene that Play starts from counts as part of the game, also when the package's startup Scene does not lead to it. Changes that are not saved yet count too.
- The Publishing page and the Code reference say how to make the Class part of the game.
- **Please watch this when you merge.** The clean hosts branch (section 8) adds its own paragraph on the same subject to the Publishing page, and it says that Play finds the Class. Git merges the two **without a conflict**, so both would stay. Delete that one, which begins "The same goes for a Class that a script names only by text".

The runtime test failed first. The browser test `e2e/hosts-class-by-text.spec.ts` passed in all four hosts, 5 of 5 runs in a row before the batch was merged in, and once after. At the head: changed tests 94 files, 3,421 passed; runtime 288 files, 4,379 passed, 32 skipped; other packages 383 files, 6,131 passed, 8 skipped; editor and player 162 files, 2,598 passed, 13 skipped; tooling 316 of 316; types, eslint, hygiene, import cycles and the documentation site clean.

# 13. Persistent State, step P2

**State: done and can be reviewed. I stop here, as ordered.** Branch `agent/persistent-state-p2-s15al`, head `8bde10919c`. It holds Auto Load at exactly `7af8bbcc05`, without the commit above it. No file of the Auto Load code is changed, and I need nothing changed there.

## What it does

**Persistent State** is a setting of the Scene Streaming component, off by default. It works for Load Scene and Unload Scene, async and blocking, and for Auto Load. Off is as before, ids included.

**Order when a kept Scene loads again:** the kept state goes in, Event Begin Play runs with Is Loading on True, the state goes in again, **Event On State Restored** runs on each actor and the Scene Script, then Event On Streamed Scene Loaded. While the host holds the game, all of it waits.

| Comes back | Does not |
| --- | --- |
| Places, parents, variables, and the component settings that a script can set | Speed, Delays, timers, tweens, Timeline Clips |
| Destroyed actors stay gone, removed components stay off | Animation Graphs, Behaviour Trees, particles and sounds start again |
| Actors that scripts spawned, with the same id | Components added and objects made in play: one warning a Scene |
| References within the Scene, and from it to the rest of the game | References from the rest of the game to it |

**Forgotten by:** Change Scene, Stop, New Game, the setting turned off, the end of the Scene Streaming actor, and the new node **Clear Persistent State**. Stats shows the size as **Kept Scenes** under Memory.

## Where I went beyond the brief, or chose

1. **The state also goes in before Begin Play.** The brief has it only after. I followed the later review point for Load Game, so both work alike.
2. **Begin Play on Load does not count here:** in a streamed Scene every actor begins play each time. See the question.
3. **Two Target Scenes on one actor keep two states.** Going back to the first finds its state again.
4. **A spawned actor whose Class cannot load again** is left out with a warning.

## Cost

Measured once on this machine, without drawing: for a room of 1,000 actors with a mesh each, writing it down takes about 18 ms, in one piece as the unload begins. It keeps about 0.6 MB. For 3,000 actors it is 39 ms and 1.8 MB. On a phone this can be a visible hitch in a very large room. It can be spread over frames later if that matters.

## Tests

Thirteen in the runtime, for each point of the brief that belongs to P2: off, one and two reloads, the order of events, async and blocking, Auto Load, two doors, a room in a room, an actor outside its room, a falling body, a held game, each way to forget, what is left out, a Class that fails to load, and a late message. The browser test `e2e/hosts-persistent-state.spec.ts` covers all four hosts: 5 of 5 runs in a row. **Feature Test:** the Streamed Room is unloaded once and comes back, and the gate requires its line.

| Check at `d6cca37213`, one commit below the head, which adds only a test | Result |
| --- | --- |
| Tests of every changed file, Auto Load and the batch included | 122 files, 4,282 passed |
| All tests of the runtime | 294 files, 4,454 passed, 32 skipped |
| Other packages, or the parts of them that concern games | 383 files, 6,134 passed, 8 skipped |
| Editor (Play, Simulation, scripts), Feature Test, docs, player | 162 files, 2,600 passed, 13 skipped |
| Tooling | 316 of 316 |
| Browser: this one and scene streaming | 3 of 3 |
| Browser, one commit earlier: also the first frame, Is Loading, Begin Play on Load, saves | 20 of 20 |
| Types, eslint, public hygiene, import cycles, documentation site | Clean |

**Not tested:** Auto Load and Persistent State together in a browser. Nothing was tried on a phone or tablet. Saves do not hold kept Scenes yet; that is P3, and the page says so.

## Question for the owner

1. **Should Begin Play on Load, turned off, also keep an actor of a kept room from beginning play?**
   - *Recommended:* no. The name speaks of loading a save, and in a room every actor is new each time.
   - Yes: one setting for both ways of coming back.

# 14. The fix rounds, and saves that hold streamed Scenes (P3)

**Newer heads are in section 15**, with the points of the reviews and the newer figures. Every branch below holds main at `93c5fb3b24`. Take them in this order; each one contains the one before it, apart from the last two.

| Branch | Head | What is new |
| --- | --- | --- |
| `agent/is-loading-game-s15ag` | `978f06f652` | C1 fixed, C2 on the page |
| `agent/persistent-state-p1-s15ah` | `adbf62c9b6` | The merges only |
| `agent/persistent-state-p2-s15al` | `86131d7e29` | S1 to S4 |
| `agent/persistent-state-p3-s15at` | `4251f923d7` | P3, new branch |
| `agent/play-class-by-text-s15ak` | `6c8c741f4c` | A Scene that only text names has its Classes |
| `agent/hosts-parity-clean-s15aj` | `3f6eefd1bf` | The tests of the last review |

When the last two meet, the paragraph in `docs/publishing/index.md` that begins "The same goes for a Class that a script names only by text" has to go. I have not done that, as neither branch holds the other.

## C1: fixed

When the load was held, On Game Loaded ran twice over values that a Begin Play had changed. It now runs once, after the saved values are back. Two tests failed first, with "Game finds 2 and 2": a pause of the host, and a Begin Play that waits for a Class.

## C2: my choice, and a proposal that needs your yes

**I built the page only.** It says to leave a variable that names a helper without a Save Game component out of the save. The other way changes what a load does, so I have not started it. It is question 1 below.

**One sentence for the owner:** I recommend that a load leaves such a variable alone, because the helper that Begin Play has just made is there and working, and emptying the only reference to it breaks a game that did nothing wrong.

## Class by text

A Scene that nothing but text names now brings its Classes with it, and those of its parents. **Limit:** a Class that such a Scene finds only through an Asset Registry search of a folder is still not brought.

## The hosts' tests

- **Clocks:** ticks too long for the game to catch up with are left out of the measure. The time in the background is compared with the clocks before and after it. I proved that the test can fail by turning off the three places in the engine that each drop that time: with one or two of them off it rightly still passes, with all three it fails.
- **Pictures:** the picture must show the red bars, or for the settings test more than a flat color, and differ between window sizes. In the settings test the game has a fixed resolution, so the second window is now larger and not merely taller.

## Persistent State: S1 to S4

A room of 1,000 actors, without drawing, on this machine. The figures after the change are the middle of three runs.

| Milliseconds | Before | After |
| --- | --- | --- |
| Writing the room down, nothing happened in it | 37 in one piece | 14, longest step 2 |
| Writing it down, every actor moved | 35 in one piece | 18, longest step 2 |
| Putting the state in as it loads, nothing happened | 26 | 0.2 |
| Putting it in, every actor moved | 22 in one piece | 11, longest step 1 |
| Putting back what a Begin Play changed | 19 to 20 | 2 to 3 |
| Memory, nothing happened | 924 KB | 41 bytes |
| Memory, one in ten moved | 926 KB | 30 KB |
| Memory, every actor moved | 946 KB | 298 KB |

- **S1:** only what differs is encoded, one actor a step. The Scene is Unloading and stands still, but other scripts may still write to its actors, so the last step writes those again that changed since their turn.
- **S2:** the kept state is text, and only the differences.
- **S3 and S4:** the pages and the comment are as you asked.
- **A small fault of my own, fixed:** a room inside a room that was unloaded by itself was not forgotten together with the outer one.

## P3: what a save does now

A save holds every streamed Scene with Persistent State on, loaded or not, and which were loaded. Load Game works in this order:

1. It gets the files of the rooms it will load. If one does not come, the load fails and the game stays as it was.
2. It restores the fields and the main Scene's actors.
3. It replaces all kept state and removes the loaded rooms with Persistent State, without Destroyed.
4. It loads them again, and those that were loaded at the save. The game stands still meanwhile, so no one falls.
5. Their Begin Play and State Restored run, then On Game Loaded, then Completed.

Rooms with the setting off are neither saved nor touched. A save from another main Scene restores no rooms. After the game was changed, what is gone is skipped with one warning for each room.

**A fault that the tests found before it could ship:** spawned actors are numbered anew in each session, so a saved room could clash with, or point at, another actor. A save now gives them lasting names.

**To know:**

- A variable of the main Scene that names an actor in such a room is empty after a load. The page says to find the actor again in On Game Loaded.
- An actor inside a room that runs Load Game itself never gets to Completed, as the load replaces it. The page says so.
- **For Auto Load:** a room that a script had loaded by hand, with Auto Load also on, is not held by that script any more after Load Game. Auto Load unloads it once the player is far away. Keeping the hold needs a way to ask Auto Load for it and to give it back; I left its code alone.

## Checks

| Check | Is Loading and P1, `adbf62c9b6` | P2, `86131d7e29` | P3, `4251f923d7` | Class by text, `6c8c741f4c` |
| --- | --- | --- | --- | --- |
| Tests of every changed file | 15 files, 480 passed | 23 files, 831 passed | 24 files, 849 passed | 4 files, 77 passed |
| All tests of the runtime | 294 files, 4,506 passed, 32 skipped | 295 files, 4,522 passed, 32 skipped | 296 files, 4,540 passed, 32 skipped | 291 files, 4,489 passed, 32 skipped |
| Other packages that concern games | 6,138 passed, 8 skipped | 6,138 passed, 8 skipped | 6,138 passed, 8 skipped | 6,137 passed, 8 skipped |
| Editor, Feature Test, docs, player | 2,611 passed, 13 skipped | 2,611 passed, 13 skipped | 2,611 passed, 13 skipped | 2,609 passed, 13 skipped |
| Tooling | 316 of 316 | 316 of 316 | 316 of 316 | 316 of 316 |
| Browser | 5 of 5 | 9 of 9 | see section 15 | 2 of 2 |
| Types, eslint, public hygiene, import cycles | Clean | Clean | Clean | Clean |

**Five runs in a row:** Persistent State 5 of 5; Class by text 5 of 5 before main was merged in; saved rooms see section 15; the six files of the hosts' tests 5 of 5 before main was merged in, each with all 9 tests, and 9 of 9 once after it.

Not tried on a phone or tablet, nor with a room near the size limit of a save.

## Questions for the owner

1. **Should a load leave a variable alone that the save had to store as empty (C2)?**
   - *Recommended:* yes. The save marks such a reference, and the second writing after Begin Play skips it, so the helper that Begin Play made stays known. It costs a mark in the save, and the variable keeps what Begin Play set instead of None.
   - No: as now, with the advice on the page.
2. **When a room is loaded now but was away at the save, should Load Game load it again?**
   - *Recommended:* yes, as built and as the brief says. It comes back as it was saved.
   - No: it goes away, exactly as at the save.

# 15. The points of the reviews: D1, F1 to F4, the hosts' tests, and Move To in a tree

| Branch | Head | State |
| --- | --- | --- |
| `agent/is-loading-game-s15ag` | `e543bccba2` | D1, one commit above `978f06f652` |
| `agent/persistent-state-p2-s15al` | `e512708877` | F1 to F4, the owner's answer on Begin Play on Load, with main at `6602e03f88` and D1 |
| `agent/persistent-state-p3-s15at` | `7d224da6e2` | P3 on top of that |
| `agent/hosts-parity-clean-s15aj` | `00d54e927e` | Main at `6602e03f88`, the shared sound helper, the paragraph gone |
| `agent/hosts-animation-ai-s15as` | `fb7af59a9e` | The Behaviour Tree's Move to fails when no way leads on |

## D1: two loads, or a load and a New Game, in a held game

Fixed. The waiting second writing belongs to its own load, and a newer load or a New Game takes its place. Each load keeps its On Game Loaded, in a game that is as the last one left it. Three tests failed first.

**A second half of the same case:** the newer load finds the actors of the first one there, still waiting for their Begin Play. It made none itself, so it expected no second writing, and their Begin Play changed its fields. They now count for it.

## F1 to F4

Each has a test that failed first on the old code.

- **F1:** a row lists what could not be kept, and putting back passes over it. The same holds for engine settings that cannot be kept and for names that no Class variable has. The Keeper has a live `bag` after both reloads.
- **F2:** Clear Persistent State and New Game mark what is being written, rooms inside included, so nothing is stored. The setting turned off meanwhile counts as well.
- **F3:** I chose the state at the call. All values are noted at once as Unload Scene runs, which is cheap. Only comparing and encoding is spread over steps. So what is kept is the same on every device, and what other scripts do to the room afterwards is lost with it. The page says so.
- **F4:** falls away with that, as the rooms inside are noted in the same moment.

**What else the 8 ms of real time decide, in one line:** the tick in which a streamed Scene is ready and its Begin Play runs, the tick in which an unloaded one is gone, and, with two Scenes loading at once, which of them begins play first; inside one Scene the order is fixed.

## Begin Play on Load in a kept room: the owner's answer

Built on P2. As a Scene loads for the first time, every actor begins play, whatever the setting. When a kept Scene comes back, an actor whose Class has Begin Play on Load off does not, nor do its components. Event On State Restored still runs on it. The same holds for actors that were spawned there. The test failed first. This settles the question of section 13.

## The figures, now from a test in the repository

`HAPTIC_STREAM_BENCH=1 pnpm test packages/runtime/src/scene-stream-state.bench.test.ts`, 1,000 actors with a mesh and a body each, the middle of five runs on this machine:

| Milliseconds | Nothing changed | One in ten | All changed |
| --- | --- | --- | --- |
| Noting the room, at once | 5.2 | 5.5 | 5.3 |
| Writing it down, in steps | 6.7 | 6.7 | 10.6 |
| The longest of those steps | 2.0 | 2.6 | 1.9 |
| Putting it in as it loads | 0.2 | 1.2 | 8.9 |
| The longest of those steps | 0.2 | 0.3 | 1.2 |
| Putting back what Begin Play changed | 2.2 | 2.2 | 2.3 |
| Kept, in bytes | 53 | 30,731 | 306,833 |

So the longest single piece is now the 5 ms of noting. That is the price of F3.

## The hosts' tests

- **"Different looks"** is gone. The test now asks that the bars keep 40, 23, 40 and 0 units from the four edges at each window shape.
- **A flaky check of my own, fixed:** the slider test failed twice. It took any value from 0.70 to 0.79, so it could log one from the middle of the drag. It now waits for the end, 0.78.

## Checks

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

# 16. The second round of reviews: P2's S1, P3's S1 to S4

| Branch | Head |
| --- | --- |
| `agent/persistent-state-p2-s15al` | `005cd626b9` |
| `agent/persistent-state-p3-s15at` | `b8040f96af`, with P2 above |

Each point has a test that failed first.

- **P2, S1:** an unload of the outer Scene takes over what an inner one, already unloading, has not stored yet. Tested with the outer one done first, and with the inner one zero, one and two steps ahead.
- **P3, S1:** the save holds that a script had turned Persistent State on, or had chosen the Target Scene, and a load sets that first. It counts for a room that is away as well, and in the same session after the script turned it off again.
- **P3, S2:** one rule (`inSaves`) now decides what a save holds, what a load takes away and which files it gets first. Inner on and outer off: both stay as they are. Inner off and outer on: the inner one goes with the outer one and is loaded again, fresh. Both are on the page.
  - The same rule covers a room whose Scene Streaming actor was spawned without a Save Game component: a load now leaves it alone, as no save holds it.
  - **Limit:** in a new session the inner room with the setting off is not loaded, as saves hold nothing of it.
- **P3, S3:** an actor of another Class gets nothing of the save, Event Tick included.
- **P3, S4:** done now, since the remembered Portal links are already in main. A load forgets what scripts linked a saved room's Portals to since. Tested with the room loaded and away; both cases fail without it.
- **The browser test** makes a new session in Play and a Preview Build as well. The four points of P3 are one commit, as they share the same functions.

## Checks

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

Skills used: writing-tests, wait-efficiently.
