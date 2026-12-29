# Handoff: asset pipeline, selection speed, horizon band

Written 2026-12-29 against `main` at `dc5cba80f3be5f03bc9b0b51ef35d3dd5ca440f8`. This folder is a handoff only: never merge the commit that adds it.

## State in short

- **All real work of this role is in `main`.** The branch `agent/selection-lag-q7m2` holds nothing else than this folder on top of `dc5cba80f3`.
- **One thing is open: how far fog and the sky should meet at the horizon.** It was investigated and prototyped, not built. The user has **not chosen** between option A and option B. Build nothing before they do.
- Everything here was measured with a **software renderer** (SwiftShader) in Linux Chromium. No real GPU, no iPad, no Mac. That is the gap a Mac can close first.

**Start here**

1. Read "The horizon band" below, make the pictures on the GPU, and ask the user for A or B.
2. Run `sky45/sky45.cjs` on the GPU once; expect `ok` at all 17 headings.
3. Pass the two sets of iPad steps to the user if they have not been tried yet.

`main` at `dc5cba80f3`: Security, Preview and WebKit Smoke passed. **Verify failed** in one browser shard: `e2e/play-repeated-frames.spec.ts:101` found 1 of 921600 pixels different, in all three tries. It is not this role's work and was not looked into.

## What was asked, and where it went

Every item was accepted by the coordinating agent and is merged.

| Asked for | Commits | Reached `main` in |
| --- | --- | --- |
| The first selection in a viewport is slow | `351811dd`, `c833c962`, `b913cfb4`, `33067c9c`, `a7c15ed8`, `032fae80`, `a9b453e4` | #2289 |
| An early tap, and the preparation's order | `16a652fa`, `15d460af`, `14a6da8a`, `38b6ac50` | #2292 |
| Is the Normal Map's red channel mirrored (review of `019a78d1`, another role's commit) | verdict: yes, and that commit is right | #2293 |
| A Material whose textures arrive one after another can end empty | `68316072` | #2293 |
| A model placed right after its import fails to load; the same for Play | `5532317d`, `a64dcf8b` | #2293 |
| Asset pipeline under overlapping work: 38 faults, each with a test that failed first | the 41 commits `944c45e0..d8b9852a` | #2295 |
| A limit for the selection warm-up in Engine Settings | `f914320f` | #2296 |
| Save Failed names what it left out | `c4d8aa44` | #2296 |
| A new file in browser storage is written beside its place and moved there | `cdaef853` | #2296 |
| A rename or move that is cut short is finished or undone at the next open | `7751fd2b`, `4579e2c0` | #2296 |
| Test-mode Git copy refused a pull | `157972ad` (the same change is there as `5b562edf`) | #2295 |
| The Material preview browser test failed now and then | `0ead49b3` | #2296 |
| The Output Log shows what opening a project found | `d580f834` | #2296 |
| One note for a whole selection that is moved | `76ba7729` | #2296 |

**Not merged:** nothing. **Held:** the horizon band, for the user's choice.

`38b6ac50` takes two finished pieces out again because they were not wanted then: preparing a Camera's lens preview, and keeping the outline targets during Simulate. Reverting that one commit brings both back.

## The horizon band

### What it is

A strip or an edge shows where a sea or a far ground ends against the sky.

### Cause

- It is **not the water**. A plain ground plane shows the same step (28 levels of 255, against 27 to 33 for water in the same light). Water shows it because it reaches the end of the view.
- With Fog Matches Sky on, fog has **one colour plus a glow towards the sun**, read from the sky 1.7 degrees above the horizon (`HAZE_ELEVATION` and `colorFog` in `packages/render/src/atmosphere-sky.ts`, `sceneFogTint` in `packages/render/src/scene-fog-block.ts`). The sky drawn at and below the horizon is darker, and changes with direction more than one colour and a glow can follow.
- Order of drawing: solid objects, the sky, then water. Water takes the same fog as every surface. Its own haze and reflection are not the cause: 1 km out, fog leaves under 1% of the water's colour.
- From a height it becomes a **band**: Play's view ends at 1 km, so from 52 m up the sea ends 3 degrees below the horizon, and a strip of darker sky shows between the two.

### Where it shows

| Sun above the horizon | Largest step, in levels of 255 (52 m up, 1 km view) |
| --- | --- |
| 60 degrees | 7 |
| 35 degrees | 25 |
| 20 degrees | 33 |
| 8 degrees | 56 |

One picture per direction (15, 60, 100 and 170 degrees from the sun); the renderer gives the same picture each time. It is weak towards the sun and away from it, strongest 60 to 100 degrees to its side. From 2 m up it is the same step on a thinner line.

- Feature Test's `FT_World` is the only starter Scene with water: 14 to 20 levels once the view is raised to the horizon. Its default camera looks down and never sees the horizon.
- No water and no land: no step. Fog off: a smaller one (14), from the water's reflection. A picture sky, or Fog Matches Sky off: about 65, because fog then uses the authored Fog Color.

### The two options

| | A: the fog follows the sky (recommended) | B: haze over the sky |
| --- | --- | --- |
| What it does | Five fog colours around the horizon instead of one; the sky holds its horizon colour a little further down | The sky blends into the fog's present colour from 7 degrees up down to the horizon |
| Step left | 1 to 3 levels | 1 to 2 levels |
| What else changes | Far sea and land get darker and greyer beside a low sun, as the sky there is; everything fogged changes with them | The low sky turns paler and flatter; at sunset a wide bright area appears beside the sun that the sky itself does not have |
| Cost in the code | No new texture or pass. 12 more small shader values and some arithmetic per pixel in every fogged Material, so all of them compile again once | Only sky pixels do more work; no Material changes |
| Does not cover | A picture sky, an authored Fog Color | The same today; it could be extended to both (not tried) |

A is recommended because it keeps the sky as designed and is right at every sun height. B spreads the fog's wrong colour into the sky instead of correcting it.

**Measured frame time says nothing yet.** Software rendering, median frame interval in ms, three rounds of 4.5 s each, in the order now / A / B:

- Looking at the sea: 118 / 140 / 125 (single rounds 102 to 148)
- Looking at the sky: 79 / 85 / 82 (single rounds 74 to 96)

The spread between rounds of one variant is as large as the differences. An earlier run gave about 180 ms for all three. **Run it on the GPU before building.**

Five colours are enough: at the horizon, interpolating between directions 0, 60, 90, 120 and 180 degrees from the sun stays within 2 levels of the real sky at every direction, sun height and haze tried (`horizon/fog-knots.ts`); three colours are off by up to 7.2.

### Look at it

```sh
git apply handoff/asset-pipeline/horizon/prototype.patch
HAPTIC_RENDER_NATIVE_GPU=1 npx playwright test -c handoff/asset-pipeline/playwright.config.ts horizon/horizon.spec   # 9 pictures: now, A, B in three lights
HAPTIC_RENDER_NATIVE_GPU=1 npx playwright test -c handoff/asset-pipeline/playwright.config.ts horizon-world          # the same in Feature Test's FT_World
HAPTIC_RENDER_NATIVE_GPU=1 npx playwright test -c handoff/asset-pipeline/playwright.config.ts horizon-cost           # frame intervals
python3 handoff/asset-pipeline/horizon/measure.py test-results/handoff/horizon/sun*.png                              # the steps; needs Pillow and numpy
git apply -R handoff/asset-pipeline/horizon/prototype.patch
```

`HORIZON=all` before the first command adds the wider sweep. Pictures land in `test-results/handoff/horizon/`, which git ignores.

By hand, with the patch applied and the editor on its development server (`cd apps/editor`, then `VITE_TEST_MODE=true npx vite`), switch in the browser's console, then move the camera so the view draws again:

```js
__protoHorizon = "A";   // the fog follows the sky
__protoHorizon = "B";   // haze over the sky
__protoHorizon = "";    // as it is now
```

### Exact next step once the user has chosen

The patch is a **prototype**, with its values passed through globals. Write the real thing anew, with a test that fails first.

- **For A:** compute the five colours where `colorFog` computes the one, in two parts (air and haze) so that the haze's phase is applied per pixel; hand them over through `sky-fog.ts` instead of a global; bind and mix them in `scene-fog-block.ts`; in `sky-shader.ts` hold the sky at 0.004 radians from the horizon up and start the lower haze 0.1 further down. **Not prototyped: CEL and Display Space**, whose fog passes through the Neutral curve (`skyNeutral`), so the five colours have to as well.
- **For B:** in `sky-shader.ts` mix the finished sky colour towards the fog's colour below 0.12 in direction height, only while fog is on and only for the drawn sky, not the cube that lights the Scene.
- Both: the Distance fog and Atmosphere paragraphs of `.agents/reference/architecture/render.md`, and the user documentation where it describes Fog Matches Sky. Run the water, sky and fog browser specs, not only new ones.

Also not covered: Play itself (the pictures use Play's 1 km view distance in the editor's viewport).

## The sky missing at exactly 45 degrees

Seen while photographing the horizon: with the camera at exactly 45 degrees one side of the sky was missing. **It is a fault of the software renderer, not of this repository's code**; nothing was changed.

- The sky is a box around the camera. Near 45 degrees one of its upright edges lies almost on the plane through the camera, and SwiftShader then works out a wrong direction for every pixel of that face.
- `sky45/sky45.cjs` draws the box in a plain WebGL page without the engine. SwiftShader is right at 44.5 and 45.5 degrees, wrong by 1 degree at 44.9 and 45.1, 9 at 45.02 and up to 89 at 45.001. An ordinary box is wrong by the same amounts. Mesa's software renderer is right at all 17 headings.
- **So it should not appear on the Mac's GPU, but that was never tried.** Check:

  ```sh
  HAPTIC_RENDER_NATIVE_GPU=1 node handoff/asset-pipeline/sky45/sky45.cjs
  ```

  The first line names the renderer: it must not say SwiftShader. Every heading should then say `ok`. In the editor: open a Scene with the default sky, turn the camera to a yaw of exactly 45 degrees and look for a missing or smeared side. If a real GPU does show it, the finding above is wrong and the sky needs a fix (one full-screen triangle would avoid it).
- For browser tests on the software renderer: keep half a degree away from 45, 135, 225 and 315 degrees.

## iPad steps for the user

### An interrupted move (web editor in Safari)

1. Open a project with a large folder, for example the Feature Test project's `FeatureTest` folder, or import about 200 pictures into one folder.
2. In the Content Browser rename that folder and confirm. Within about a second close the tab.
3. Open the editor again on the same iPad and open the project. Exactly one of the two folder names must be there, with everything in it.
4. Open a Scene, then **Output Log** at the bottom. It should say one of these, with the names of the project:
   - `Moving "FeatureTest" to assets/Test had been cut short; it is still at assets/FeatureTest.`
   - `Finished moving "FeatureTest" to assets/Test, which had been cut short.`

No line at all means the tab closed before the move began or after it was done: try again. A line saying that a file "is hidden: it has the same asset id as" another is a fault.

The same with several assets: select about 100 in one folder, use **Move…**, and close the tab within a second. Every asset must be there exactly once, some in the new folder and some in the old. The line reads `Moving 120 items to assets/Shelf had been cut short: 67 are there, and 53 are still where they were.`

### A new file written during a reload

1. Open a project in the web editor in Safari and open the Content Browser.
2. Import one large file, for example a WAV sound of 45 MB or more. As soon as the import begins, reload the page.
3. Open the project again. Either the sound is not there at all, or it is there and plays to the end.
4. Open a Scene, then **Output Log**. There must be no line about a file that cannot be read or is empty.
5. Repeat it four times, reloading a little earlier or later each time.

Before the change, Chromium left an empty file in 4 of 4 tries; after it, in 0 of 4.

### The first selection

1. Open Basic 3D, wait about five seconds without touching the viewport, tap the Mannequin, then the Floor. Both should respond equally fast.
2. The same in Feature Test, waiting about ten seconds.
3. Reload, open the Mannequin's Prefab before any Scene, and tap its head: it should be selected at once.
4. Play, Stop, wait five seconds, tap again.
5. While waiting, watch moving water or particles for a brief hitch: that is the warm-up, and worth reporting if it is noticeable.

## WebKit

- The write beside a file's place and the move into it (`cdaef853`) **was never run on WebKit until the WebKit Smoke lane passed on `dc5cba80f3`** (2026-12-29, first attempt). Development used Chromium only.
- That lane creates, opens, plays and exports projects, so new files do go through that path there. It does **not** cut a write or a move short: `e2e/storage-reload.spec.ts` is not in the lane. The iPad steps above are still the only check of that.
- Older Safari already moved finished files into place; new for WebKit is the direct write to the file beside it.
- Playwright's Linux WebKit has no browser storage, so this cannot be tried on Linux. On a Mac, `pnpm test:e2e:webkit` can (`.agents/reference/testing.md`, "WebKit smoke lane").

## Numbers

All in Chromium with SwiftShader on Linux. Counts carry over to other devices; milliseconds do not.

**Moving 200 small assets, browser storage** (`moves/move-times.cjs`, median of 7 runs each)

| | 2026-12-28 | 2026-12-29, a faster moment |
| --- | --- | --- |
| No notes | 1940 ms | 1478 ms |
| A note per asset (before `76ba7729`) | 3364 ms | 2286 ms |
| One note for the selection (now) | 2149 ms | 1508 ms |

- Writing and removing that one note: 12 to 15 ms (one run each day).
- Moving one asset of 50 MB kept inside its `.hasset`: 203 ms without and 213 ms with a note (9 runs each). Such large parts normally live in `assets/.blobs`, and the `.hasset` itself is under 500 bytes.
- Renaming one small asset: 12.6 ms without, 18.1 ms with a note. Renaming an asset with 50 MB in `.blobs`: 226 and 230 ms (medians).

**Importing, before and after `cdaef853`** (median of 3): one file of 60 MB 505 and 548 ms; 200 files of 20 KB 2754 and 3499 ms.

**First selection in Basic 3D, before and after the selection work** (production build, one run per case): 2123 ms, 9 programs, 14 textures; then 384 ms, 0 and 0. Feature Test: 2302 ms, 16, 23; then 358 ms, 0, 0. Kept for it: 8 bytes per drawn pixel per 3D viewport, 5.1 MB at 872 by 727. A tap within the first seconds after opening is still partly cold (Feature Test after 1.5 s: 12 programs).

## Known limits, left as they are

Interrupted moves and writes:

- The notes are on the device that made the move. A project folder opened on another device shows a hidden second copy, as before. So does one that the system gives a new id when it is picked again.
- A page that goes during a write can leave a hidden `.haptic-*.tmp` file. Clean Unused Project Storage removes those in `assets/.blobs`; one beside an asset stays, unseen and harmless.
- When one asset's two files both changed after the interruption, both are kept on purpose and the Output Log names them at each open.

Overlapping work, seen and not changed:

- Three writes of one asset in a row, or three different Textures committing one after another while Play prepares, can use up a reader's three attempts. The message says to retry.
- With two Content Browsers, a rename and a move of one asset at once can leave its tab on the old path (read in the code, never reproduced).
- An import into a folder deleted meanwhile makes the folder again. Thumbnails of deleted assets stay in the derived data.

Selection:

- The first selection of a Camera starts its lens preview: 1 program, 2 textures, 1 script. In Simulate each selection rebuilds the frame graph (12 to 18 textures). `38b6ac50` holds the finished change for both.
- A viewport in a hidden document tab keeps all its targets, with or without this work.

Normal maps:

- The Normal Map node ignores tangents that a mesh supplies and follows its UVs. Khronos's own test models agree with their UVs, so usual exports are right; only a mesh whose tangents differ from its UVs is not. It needs a decision of its own.

## Ruled out, and what went wrong

- **Hashing every moved file** to recognise the two copies: it costs 60 to 72 ms per 50 MB and is not needed, since a move leaves the bytes as they are. Only a rename, which writes another header, keeps hashes.
- **Trusting the note alone** when recovering: the files on disk decide, the note only says where to look.
- **Listing a selection's destinations without looking at the disk:** a folder or copy of the same name, made outside the editor, would have been merged at the next open. Items whose place is taken are left out of the note, with a test.
- **Ignoring empty files in the scan** instead of writing beside the place: rejected, the empty file would stay.
- A change to how pull and switch write was made without running the source control browser specs, and CI found the fault. After changing how an operation writes, run **every** browser spec of that area.
- The recovery's messages never reached the Output Log at first, because it starts after the project is open. Unit tests read the service's list and passed; trying the user's steps in a browser found it.

## The scripts here

Run everything from the repository root after `pnpm install`. Results land in `test-results/handoff/`. The Playwright configuration starts its own development server on port 5199.

**`HAPTIC_RENDER_NATIVE_GPU=1` draws on the machine's GPU** (Metal on a Mac) in every script here; without it they use SwiftShader. Only the horizon, sky, normal map and first-selection scripts depend on the renderer; the storage scripts do not. The GPU switch itself could not be tried on the machine that wrote this. These are working scripts: they do not pass the repository's lint, and nothing here is part of a build or a test run.

Several browser runs one after another: keep a server running in another terminal, because the next run starts before the last server has gone and Vite then refuses ("Found another Vite dev process"):

```sh
cd apps/editor && VITE_TEST_MODE=true npx vite --port 5199 --strictPort --host 127.0.0.1
```

| Script | What it does | Command |
| --- | --- | --- |
| `horizon/*.spec.ts`, `measure.py` | Pictures, FT_World, frame time, steps | above |
| `horizon/fog-knots.ts`, `fog-against-sky.ts` | How close five or three colours come; fog against sky by direction | `node --import ./handoff/asset-pipeline/run-ts.mjs handoff/asset-pipeline/horizon/fog-knots.ts` |
| `sky45/sky45.cjs` | The sky's box at 17 headings | above |
| `moves/interrupted-move.spec.ts` | Reloads during a folder's rename (copying, removing) and a selection's move, opens again, counts, prints the Output Log | `npx playwright test -c handoff/asset-pipeline/playwright.config.ts interrupted-move` |
| `moves/move-times.cjs` | The table above; needs the server running | `node handoff/asset-pipeline/moves/move-times.cjs` |
| `normal-map/normal-map.spec.ts` | Brightness of tilted colours on 16 kinds of surface, viewport and Play | `npx playwright test -c handoff/asset-pipeline/playwright.config.ts normal-map` |
| `stress/random-operations.test.ts`, `storage-faults.test.ts` | Overlapping operations with random delays; every write refused once and from there on | below |
| `stress/stress.spec.ts` | The same idea in a browser with real encodes and reloads; needs `editor-hook.patch` | below |
| `first-selection/*.cjs` | Time, programs and textures of a selection; needs the server running | below |

**Normal maps, how to read it:** a `T` row must be bright (about 180 or more) with the light from the side U grows to: right, but left for `mirroredUv`, and left for `scale -1`. A `B` row must be bright with the light from up, but from down for `back`. The viewport's two Decal rows read about 145 where Play reads 1: that is the editor's white actor icon on top of them.

**Stress in Node** (300 seeds and the faults take about 20 s):

```sh
cp handoff/asset-pipeline/stress/*.test.ts apps/editor/src/services/
RS_SEEDS=300 RS_FROM=1 node node_modules/vitest/vitest.mjs run --config vitest.workspace.ts --project node apps/editor/src/services/random-operations.test.ts apps/editor/src/services/storage-faults.test.ts
rm apps/editor/src/services/random-operations.test.ts apps/editor/src/services/storage-faults.test.ts
```

Both tests always pass; **read their files** in `test-results/handoff/stress/`. `random-1.txt` should hold only its first line. `faults.txt` lists every case that did not simply leave all as it was, 78 lines in all, and that is the expected number: rename, move, copy and new folder in mode `readonly` (permission lost for good) leave a copy there, because this test opens the project without the derived storage that holds the recovery notes.

**Stress in a browser:**

```sh
git apply handoff/asset-pipeline/stress/editor-hook.patch
ST_SEEDS=1,2 ST_STEPS=40 ST_KILLS=4 npx playwright test -c handoff/asset-pipeline/playwright.config.ts stress/stress.spec
git apply -R handoff/asset-pipeline/stress/editor-hook.patch
```

`ST_KILLS=4` reloads the page in every fourth step; `ST_PLAY=1` adds Play and Export Project. In `stress.log`, `BROKEN` in a normal step is a fault. In a `RELOAD` line, `ASSET LOST` beside a running delete and `LOST EDIT` beside a running save only say that the operation had got through before the page went; `TWICE`, `UNREADABLE` or `NO PIXELS` there would be faults.

**First selection:**

```sh
node handoff/asset-pipeline/first-selection/create.cjs base-3d empty Basic3D
node handoff/asset-pipeline/first-selection/first.cjs b3d now          # also: flows, prefab
node handoff/asset-pipeline/first-selection/early.cjs b3d 1500 now     # a tap 1.5 s after the Scene is ready
node handoff/asset-pipeline/first-selection/create.cjs base-ft feature-test FeatureTest   # then first.cjs ft
```

The clicks are at fixed fractions of a 1600 by 1000 window; if the start camera changes, they miss, and every column says `never`. `BASE` points it at another server, such as a production build, which is what the numbers above used.

## What was tested, and its limits

On `dc5cba80f3`, for this handoff, one run each: the interrupted-move script (3 of 3 passed), the horizon scripts, the normal map script (all 32 rows right in the viewport and Play), the random operations (300 seeds, 4776 operations, no fault), the storage faults (123 cases, the same 78 lines as before the recovery work), one browser stress seed of 12 steps with 3 reloads (no fault), Basic 3D's first selection, early tap and Prefab (0, 2 and 0 programs), and the sky page. Not run again: Feature Test's first selection (`ft`), `flows`, and the longer stress runs.

Earlier, on the merged heads: 158 browser tests in 51 specs around this work, 157 passed; the one that failed now and then is fixed by `0ead49b3` (48 runs without a failure). For `76ba7729`: 2271 tests of `packages/assets` and the project service, 218 of the Content Browser, 35 browser tests in 14 specs, all passed.

Longest stress runs, all before the recovery work: 6000 seeds with 95921 operations in Node, and 22 seeds with 609 steps in a browser, without a fault on their final heads.

Never tested: a real GPU, a real iPad or Safari, the desktop shell's file system, several windows on one project, and disks that ignore letter case (a stand-in only). The `Save Failed` window with a moved asset is covered by unit tests, not in a browser.

## How the work was done

One commit per fault, with a test that fails first. Targeted tests and scoped type checks only; the full suites were left to CI. Before each push: `pnpm test apps/player/package-side-effects.test.ts playwright.config.test.ts`. Documentation changes in the same commit. No compatibility code, as the product is not released.
