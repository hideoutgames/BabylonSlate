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

Skills used: writing-tests, wait-efficiently.
