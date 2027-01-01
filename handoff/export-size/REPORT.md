# The five small removals

**New head of `agent/export-size-small-s15s`: `85385fd838`.** The review's two points are done: `e1c7c33cc9` (F1: after the lights' table has failed once, a later request holds no frame; the same exported game drew 0 of 30 frames before and more than 20 of 30 now, and the light appears once a later request succeeds; the message names the file and is logged once) and `85385fd838` (F2: the light's page and the web hosting page). Checks there: 484 unit tests in 17 files, 316 tooling tests, 3 browser tests of `e2e/area-light-table.spec.ts`, types of render, player and editor, the docs build and public hygiene, all passed.

Branch `agent/export-size-small-s15s`, cut from `main` (`6f16bc89bb`). Head: `2bab19457e`. **The player's JavaScript is 109,114 bytes smaller: 3,133,472 before, 3,024,358 now**, counted as Verify counts it.

| Commit | Point | Saves about | What changes |
| --- | --- | --- | --- |
| `3caf5f3088` | 1 | 14 KB | The orbit camera is out. A Scene starts with a plain camera that looks the same; Water knows the editor's camera by name |
| `c6238adea4` | 2 | 14 KB | The capture of a Simulation is out. The editor's page and its own game worker provide it |
| `c01404ced5` | 3 | 4 KB | The free camera's inputs do nothing in a game |
| `1e0008d41d` | 4 | 18 KB | The camera model is out, and with it the editor's icons, volumes and guides |
| `87de5ea077`, `1de1ced51e` | 5 | 59 KB | The table of rectangular lights is a file |
| `c00adf9a71` | Budgets | | Both files |
| `a4ef601734` | Plan | | Sizes, Portals, order, the fallback |
| `61afe65dad`, `2bab19457e` | Tests | | Keep Simulation Changes, and the free camera in an exported game |

**The test you asked for is in the build itself:** the player's build fails when its own module list holds one of the removed modules, for the page and for the workers. I saw it fail for points 1 to 4 before each removal. For point 5 the file is gone from the source.

## Each point

- **1. Orbit camera.** A test compares the view of the new camera with the old one's. An exported game's picture is also the same, pixel for pixel, as on `main`.
- **2. Simulation capture.** No browser test covered Keep Simulation Changes, so I added one. It fails when the editor starts a game's worker.
- **3. Free camera.** I checked every use. No code attaches a control to a camera. The console's `freecam` clears its inputs and flies by Haptic's own code, and the Feature Test has no other use. Babylon's glTF loader makes such a camera for a file's own, so the class stays and only its four inputs are replaced.
- **4. Camera model.** It came in through the code that builds meshes from a Scene document. A game never runs that, so all of it went to the editor: 18 KB instead of 2.
- **5. Rectangular lights.** My first report said only such a light reads the table. In fact every lit Scene had it in place, so that such a light compiles nothing when it arrives. That holds still: the textures are there from the start and the file fills them.
  - **Readiness:** a Scene that holds such a light is not ready until the table is there, by the same check that waits for Babylon's other table. A browser test holds the file back: the exported game shows nothing of the Scene meanwhile, and then exactly the picture it shows without the delay.
  - **A Scene without one never asks.** One exception, please look at it: a load whose Classes carry such a light, or add one by name, asks ahead. Otherwise the first spawn would hold the picture while the file loads.
  - **If the file does not come,** the Scene waits 8 seconds and draws without those lights, with an error in the log. They join when it comes; it is asked for three times.
  - The editor, Play, a Preview Build and an export each load it, and the export ships it with its licence.

## Budgets

Player: 3,169,000 to **3,095,000** in both files. The largest editor chunk follows the rule too: 604,000 to 585,000, and 1,455,000 to 669,000 for the Pages build, where that limit was long out of date. The editor's total would have gone **up** by the rule, so I left it.

**The room was smaller than we both said.** Verify counts with Node 22.23.4, which gives about 10 KB more for the same files than Python's zlib, and it seems than the Node on your machine. `main` was at 3,133,472, so 35 KB were left and not 47. Count with Node 22 before you compare with a limit.

## The fallback, without a device

| Where | `new Worker` | What happens today |
| --- | --- | --- |
| A web page on a server | Works | The game runs in its worker |
| A page opened from a file | Throws | No game starts: the browser refuses `player.js` itself |
| A frame sandboxed without `allow-same-origin` | Throws | The browser refuses `player.js`, unless the server allows every origin. Then **the game does run, by the fallback** |
| A page whose policy forbids workers | No throw, an error event | The error screen, already today |
| Desktop game (`app://game`) | Should work | Page and worker have one origin, and the policy allows its own workers |
| Android game (`https://appassets.androidplatform.net`) | Should work | The same |
| iOS game (`app://game`, its own scheme handler) | Should work | The same |

The first four I tried in Chromium, the sandboxed frame with a whole exported game. The last three I read in the shells' settings and ran nowhere.

**The unit tests:** my first report was wrong here. Most of the player's tests use a stand-in worker already. Four in `boot.test.ts` make it fail to reach the fallback, and the shared frame tests run once in each place. Those test the fallback itself and go with it, or turn into tests of the error screen.

The fallback is **514 KB** in the player as it is now, 469 KB of it at start.

## Checks at `2bab19457e`

- Unit tests: 74 files of the changed code, 2,206 passed and 12 skipped, with one failure that `1de1ced51e` fixes; then 52 files of the player, exporter and build, 644 passed, 1 skipped.
- Tooling 316 passed. Types of the editor and its tests, render, runtime and player clean at their last change; ESLint and hygiene clean.
- Browser specs: 60 passed, 1 skipped, in 19 files: light proofs, export, Preview Build, Play, Simulation, console, water, mirrors, ragdoll, Scene changes. Both new ones pass.
- Both builds are within both budget files, and their chunks have no import cycles.
- Not run: WebKit, an iPad, a packaged native game.

**Seen on the way, not changed:** in an exported game at mixed quality levels, `freecam on` keeps the view but lays a bluish veil over the objects. `main` shows exactly the same.

---

# The first report

Corrected on two points since. **The table of the ten largest modules was wrong**: my tool also dropped code that a module does not export when it sized it. The right one is below. **The room** was 35 KB, not 47 KB. The savings came from real builds and stand.

Measured on `main` at `0434b61e37`; nothing is built. All sizes are gzip bytes of the test build, as the budget counts them. My total is the budget's: **3,121,815 of 3,169,000** by Python's zlib; see the correction above.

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

On `main` at `6f16bc89bb`. They are 12% of the total. A module's size is its part of its file's gzip size, so it is an estimate.

| Module | Size | Share | In |
| --- | --- | --- | --- |
| Recast's loader code | 82,382 | 2.67% | Page and worker, a file each |
| Rapier's loader code | 71,119 | 2.30% | Page and worker, a file each |
| `area-lights-ltc.ts` (now a file) | 46,452 | 1.50% | Page |
| meshoptimizer's simplifier (automatic LOD) | 34,646 | 1.12% | Page and its own worker |
| `create-engine.ts` | 26,773 | 0.87% | Page |
| `physics-sync.ts` | 21,159 | 0.69% | Page and worker |
| `overlay-layout.ts` | 20,789 | 0.67% | Page and worker |
| Babylon's `brdfTextureTools.js`, a picture as text | 19,409 | 0.63% | Page |
| Havok's loader code | 19,371 | 0.63% | Page and worker, a file each |
| Babylon's `mesh.pure.js` | 17,509 | 0.57% | Page |

By package: `render` 817 KB, Babylon 768, `runtime` 553, `core` 248, `physics` 102.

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
