# What the player's JavaScript holds

Measured on `main` at `0434b61e37`; nothing is built. All sizes are gzip bytes of the test build, as the budget counts them. My total is the budget's: **3,121,815 of 3,169,000, so 47,185 are left.**

## In short

- **The player carries the game's runtime twice.** The page has a second copy for the case that the browser refuses to create a worker. It is **495 KB, 16% of the budget**, and 450 KB of it loads at every start. No other removal comes near.
- **Six small removals save 113 KB together** and take no feature away.
- **The debugger and console are 100 KB** that a game exported without them never uses.
- At the pace since the budget was raised, about 6 KB a merge, the room lasts for about eight merges.

## My recommendation

1. **Do the small ones first** (113 KB, no decision needed). That is more than twice the room left today.
2. **Decide on the fallback** (495 KB): remove it. See [Your decision](#your-decision).
3. **Then the debugger**, as the first stage of the stripping plan has it.
4. Lower the budget by its own rule after each step, so the room does not fill up unseen. Do not raise it now.

## The ten largest modules

They are 12% of the total; the rest is spread over 2,156 modules. 503 modules are in more than one file.

| Module | Size | Share | In |
| --- | --- | --- | --- |
| Recast's loader code | 82,382 | 2.64% | Page and worker, a file each |
| Rapier's loader code | 71,119 | 2.28% | Page and worker, a file each |
| `area-lights-ltc.ts`, the table of rectangular lights | 57,542 | 1.84% | Page |
| meshoptimizer's simplifier (automatic LOD) | 36,940 | 1.18% | Page and its own worker |
| `physics-sync.ts` | 33,178 | 1.06% | Page and worker |
| Babylon's `brdfTextureTools.js`, a picture as text | 24,314 | 0.78% | Page |
| `script-host-members.ts` | 22,524 | 0.72% | Page and worker |
| Babylon's `mesh.pure.js` | 21,237 | 0.68% | Page |
| `runtime-navigation.ts` | 20,457 | 0.66% | Page and worker |
| `havok-backend.ts` | 19,802 | 0.63% | Page and worker |

A module's size is its part of its file's gzip size, so it is an estimate. Every saving below is from a real build.

By package: Babylon 867 KB, `runtime` 667, `render` 634, `core` 225, `physics` 137.

The budget counts every file. A web game leaves some out: a 3D game ships 3,026,757 bytes of JavaScript, a 2D game 3,066,148. The start (`player.js` and the game worker) is 2,830,140.

## What came in since the budget was raised

23,253 bytes since `aade304555`, all of it in game features. I found no editor code and no new library among it.

| Merge | Bytes | Mostly |
| --- | --- | --- |
| `f78f036949` | 0 | The raise itself |
| `e88f89f5f4` | 7,915 | Material nodes, mesh axes, script debugging |
| `5ab9b56261` | 10,570 | Save Game, 2D controls, Scene Layers |
| `01265dab23` | 3,660 | Scene Layers turned off, physics worlds |
| `0434b61e37` | 1,108 | Releasing children of a removed parent |

Much of the growth is in code that is in both the page and the worker, so **the fallback makes each runtime change count twice**.

## What a plain game cannot need

One build each. Single savings overlap, so they do not add up.

| What | Saves | At start | Why it can go | Risk |
| --- | --- | --- | --- | --- |
| **The in-process fallback** | **495,392** | 450,163 | Runs only when creating the worker throws | See below |
| Debugger, console, stats, debug lines | 99,917 | 99,880 | Off without **Bundle Debugger** | Plan's stage 1 |
| The same with Babylon's `StandardMaterial` | 118,200 | 118,163 | Nothing in the player creates one. Only debug lines and type checks hold it | Eight files check for the type |
| The table of rectangular lights | 59,015 | 59,015 | Only such a light reads it. As a data file (52 KB) a game loads it when it needs it | The light waits for a file |
| The page's copy of the simplifier | 19,005 | 19,005 | Runs only after the LOD worker failed. Without it, such a Model has no automatic LOD | Small |
| Babylon's orbit camera and its inputs | 14,817 | 14,817 | The editor's camera. The player starts with one, then uses the game's | Water asks for its type |
| Simulation capture | 14,532 | 14,532 | Only the editor's Simulate asks for it | Small |
| Inputs of Babylon's free camera | 5,185 | 5,185 | I found no game code that uses them | Check Free Camera |
| The editor's camera model | 2,127 | 2,127 | A shape only the editor draws | Small |
| A second meshopt decoder | 6,733 | 6,733 | The same library is also shipped as a file for Babylon | One of them has to serve both |
| Test hooks | 264 | 264 | Only in the test build | Not worth it |

The six small ones are the table, the simplifier, the orbit camera, the capture, the free camera's inputs and the camera model: **112,976 together**, 104,122 of it in `player.js`.

| Together | Saves | Left of the budget's 3,121,815 |
| --- | --- | --- |
| The six small ones | 112,976 | 3,008,839 |
| And the fallback | 602,448 | 2,519,367 |
| And the debugger with `StandardMaterial` | 740,180 | 2,381,635 |

**Looked removable and is not:**

- The software physics (11,665). Its comment says it is for tests, but a game starts on it until Havok or Rapier has loaded.
- Babylon's light table (27,896). Every lit game needs it, so a file would only move it.
- The node catalogs of materials and particles. The player compiles those graphs itself.

## Your decision

**What becomes of the fallback?** It helps in one case: the browser throws at `new Worker`. When the worker's file fails to load, or the worker dies or never answers, the game already stops with the error screen today.

| Choice | Budget | Start | What changes |
| --- | --- | --- | --- |
| **Remove it (my recommendation)** | 495 KB less | 450 KB less | Where a worker cannot be created, the game shows the error screen instead of running on the page. Many of the player's unit tests boot this way and need a stand-in for the worker |
| Load it only when needed (the plan's S0) | About the same | 450 KB less | Nothing for the player. Each runtime change still counts twice |
| Leave it | | | |

I did not test which browsers throw there. Before it goes, that should be tried on the iPad and in the Android app.

## The stripping plan

**Confirmed**

- Its method: I rebuilt it from the description and it works.
- The order: the fallback is the largest saving and needs no detection of features.
- The table of rectangular lights and the simulation capture, at about the plan's sizes.

**To change**

- **S0 could remove the fallback instead of loading it late.** The plan does not weigh that, and only removal helps the budget.
- **Ordinary removals come before S1.** The simulation capture and editor visuals are in no game, so they need no feature file.
- **The rectangular lights' table** can be a data file now, without S1.
- **Portals are missing** from the inventory: 19,008.
- **The sizes have grown.** The plan's commit gives 2,782,225 by my count, so the player grew by 340 KB since:

| Feature | Plan | Now |
| --- | --- | --- |
| In-process fallback | 376 KB | 495 KB |
| Navigation | 118 KB | 133 KB |
| Water | 103 KB | 120 KB |
| Particles | 95 KB | 115 KB |
| Debugger and console | 56 KB | 100 KB |

I chose the modules of each feature by name, so part of a difference can come from a different choice than the plan's, most of all for the debugger.

## Not done

- No stubbed build was run as a game: these are sizes, not proof that a removal works.
- No load time was measured on any device.
- The plan's file is not edited. I can bring it up to date with the first step.

## The tool

`node measure.mjs <repository> <result.json>` builds the player as Verify does, in about 8 seconds, and lists every module. `node candidates.mjs <repository> <folder> [name…]` measures each removal. Both replace `apps/player/dist`, so build the player again after them.
