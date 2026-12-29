# Handoff: four branches of the editor bug sweep

Snapshot: 2026-12-29 14:46 UTC. Repository: `hideoutgames/BabylonSlate`. Base: `main` at `aa60f46dfe`.

This file travels in git, in a public repository, so the owner's words are given only as they were relayed to the session that wrote it, and nothing about the sessions themselves is here.

## Mission

An orchestrating session splits a bug sweep of the Haptic editor into packages, one branch each, and reviews them from git alone. This session did four. The successor takes over review fixes on the last two, makes one measurement, and does whatever package comes next.

The packages, in order:

1. Haptic White: bring the focus ring, selection marks and status text to their minimum contrast, for the owner to look at.
2. Water Depth Fade and Normal Map tangents: apply two released changes to today's main, add the missing cases, fix what they show.
3. Small faults: confirm and fix eleven, one commit each, with a test that failed first; describe design choices instead of building them.
4. Render and core duplicates: "one commit per item", "keep each caller's present result exactly", "nothing a user or a game can see may change".

Rules that held for all of them, and hold for fixes:

- "You open no pull request, file no GitHub issue and merge nothing." Report through git only: a `handoff/<package>/REPORT.md` in a commit that adds nothing else and is never merged.
- One commit per item; messages in whole sentences, without a session link or a line that credits an agent or a requester, even where the host adds one by default.
- Targeted checks only: never the unfiltered unit suite, all browser specs, `pnpm verify` or the workspace type check. Always run `apps/player/package-side-effects.test.ts` and `apps/editor/src/services/edit-gesture-boundaries.test.ts`.
- Give each new test's local time; unit test cases under about 1.5 s. No frame times: there is no GPU.
- Public repository hygiene in every commit, report, picture and script.

## Decisions already made

The owner's, as relayed (binding, do not ask again):

- Haptic White contrast: "Do not merge". Haptic White keeps its colours.
- Water and tangents: accepted.
- Every finding of the architecture review is to be fixed, split into packages.
- The Node measurement of the transform maths is left to the next session.

Of this session (revisable for a good reason): under each branch below.

## Current state

**Nothing here is merged into `main`.** No pull request exists for any of the four branches, and no CI has run on them.

| Branch | Head with report | Last real commit | State |
| --- | --- | --- | --- |
| `agent/white-theme-contrast-s7b3` | `b387e768c2` | `2b7235781e` | Never to be merged |
| `agent/water-depth-tangents-s7b5` | `69d2a5b903` | `bb5cb8640f` | Accepted, on `agent/bugsweep-batch7-m4k2` |
| `agent/small-faults-s7b8` | `0ba6f87e62` | `38cd859717` | Awaits the orchestrator's review |
| `agent/arch-render-core-duplicates-s8a4` | the commit with this file | `e2d50f17a9` | New: awaits review, one measurement and one decision |

At the snapshot the batch branch `agent/bugsweep-batch7-m4k2` also carried commits with the same subjects as all twelve real commits of the small faults branch (`a631b2f500` to `906859ebb6`). If it is still so, ask the reviewer whether a review fix belongs on the small faults branch or on top of the batch, before writing it.

### 1. `agent/white-theme-contrast-s7b3`

- Real commit: `2b7235781e`. Report: `handoff/theme-contrast/REPORT.md`, with pictures and scripts.
- Verified on `2b7235781e`: 6 unit test files (71 tests), 5 browser tests, the editor's type check, lint, policy tests and hygiene.
- Cut from an older main, `dc5cba80f3`. Nothing to do. Its guard test holds Haptic White to colours the owner has refused, so do not carry it over either.

### 2. `agent/water-depth-tangents-s7b5`

- Real commits: `71e5f1962e`, `0a1e8f4f85`, `1052015c93`, `e39dbe2cd0`, `bb5cb8640f`. Report: `handoff/water-tangents/REPORT.md`.
- Verified on `bb5cb8640f`: 77 unit test files (1600 tests), 39 browser tests with 1 skipped (a cost measurement run only on request), type check, lint, policy tests, hygiene. All unit tests of `packages/render`, `packages/shader-graph` and the docs site (499 files, 7947 tests) passed on `0a1e8f4f85`, before the Lattice fix.
- The batch branch holds them as `dfb71353bf` to `93d67382ff`.

Two things noticed and left there:

- **A Lattice cage that mirrors a mesh does not tell the draw that the winding turned over.** `e39dbe2cd0` turns over the stored tangent's handedness in such a cage. The face's winding is a separate matter: a two-sided lit Material under such a cage may be lit from the wrong side. It was so before the branch. Nobody has tested it; it is a reading of the code. A first step would be the two-sided lit case in `e2e/normal-map-tangents.spec.ts` with the mirroring cage of the same file.
- **Is leaving Babylon's per-pixel frame out of the Normal Map shader worth it?** A mesh with stored tangents still computes that frame (22 operations, 4 of them derivatives) because a vertex whose tangent has no length falls back to it. It cannot move into a branch, since derivatives are undefined there. If a real GPU shows that the cost matters, drop empty tangents when the model loads, so such a mesh takes the per-pixel path, and leave the frame out under the `TANGENT` define. Leaving it out alone would take the normal map from a model exported with empty tangents.

### 3. `agent/small-faults-s7b8`

Report: `handoff/small-faults/REPORT.md`. Verified on `82ab94662f`: 79 unit test files (1641 tests) and 87 browser tests, of which one failed and is corrected by `38cd859717`. On `38cd859717`: what that commit touches (304 unit tests, 44 browser tests), and the tooling. The rest was not repeated.

| Item | Commit | What the fix rests on | What pins it |
| --- | --- | --- | --- |
| 1. Tilemap layer names | `49ffecc4b7` | `ROW_ITEM` in `named-list-editor.tsx`: a name keeps 8rem in the touch layout, or its buttons wrap | `touch-target-size.spec.ts`, "shows a layer's whole name..." |
| 2. Open Dropdown | `2de60cf718`, `dd3f70a24b` | One plane per selected row in `ui-controls2d-mesh.ts`, between the row's background and its text by `alphaIndex` (31 under text at 32) | `ui-controls2d.test.ts`; Play pixels in `scene-layer-controls.spec.ts` |
| 3. Outliner search | `12beafa1d5`, `38cd859717` | An empty search field has no padding for the clear button it hides (`search-input.tsx`, every search field), and the header wraps under 7rem in the touch layout | `touch-target-size.spec.ts`: "keeps a narrow Outliner's search..." and the older "scales every control and row at 2x" |
| 6. Multiply thumbnails | `787bc1a554` | `asset-thumbnail.ts` clears to white with alpha 0, `flip-read-pixels.ts` works the alpha back out | `asset-thumbnail.test.ts`, `asset-thumbnails.spec.ts` |
| 7. Problem listed twice | `0e5e65527e` | `validate.ts` counts the open function's own guid as visited; the callers pass that guid | `validate.test.ts` |
| 8. Skybox Size | `5c0f5b4e9d` | `property-grid.tsx`: the field is as wide as the largest whole number it takes, never under 4rem | `editor-density.spec.ts` |
| 9. Timeline Clips | `9656e63458` | `registry-copy.ts` unbinds clips of a copied Scene unless their Timeline is copied with it | `registry.test.ts` |
| 10. Imported normal map UV | `5ba7cbb284`, `82ab94662f` | `gltf-material.ts` wires the UV pin only for another UV set, a rotation or a mirroring scale | `gltf-material.test.ts` |
| 11. Frame cost spec | `eb0a23a281` | Uses `canvasShot` | Nothing: opt-in, needs a GPU, never run |

Not done, and why:

- Item 4 (a slider with Step 0): the page on main already explains it. Whether **Increment** at Step 0 should jump by 1 is a design question.
- Item 5 (a Mirror black in a Render Target Capture): what to show before the main camera has seen the Mirror is a design choice. Four options are in the report; the recommendation is to show the environment.
- Item 10: tiling and offset stay unwired on purpose. With the tangents branch, a wired UV pin makes Normal Map ignore stored tangents, so wiring them would cost every tiled import its tangents. Do not "complete" it.

Least sure of:

- **Item 3's threshold.** 8rem was wrong: the default 256 px panel wrapped at 2x and the list lost its first row in a 720 px high window. 7rem keeps one row there, and the last letter of "Search actors" may then be cut. The two tests named above pull in opposite directions, so always run both.
- Item 8 widens every slider row with a limit over 9999, a light's Intensity among them, and shortens its slider. Nobody has looked at that on a tablet.
- Items 6 and 9 were not tried in the Feature Test project itself, where they were noticed.
- Item 6: a Prefab whose mesh has a Multiply Material still draws over nothing.

### 4. `agent/arch-render-core-duplicates-s8a4`

Report: `REPORT.md` beside this file. It has the checks and their commits.

| Item | Commit | What pins it | Take care |
| --- | --- | --- | --- |
| 7. `sphereFrustumSide` | `f876a2598e` | `sphere-frustum-side.test.ts` | |
| 1. Transparent split | `64bf644285` | `transparent-split-list.test.ts`; the last two tests of `water-scene-copy.test.ts` | The open decision below |
| 3. Outline fade range | `51bf8e5179` | `outline-fade-range.test.ts` | |
| 4. Rig bones | `a16349c1c3` | `rig-preview-nodes.test.ts` | |
| 5. Base64 | `70b5dd68fb`, `e2d50f17a9` | `bytes-to-base64.test.ts`, `scene-brush-input.test.ts` | A test that watches `btoa` sees nothing under Node |
| 6. Triangle and box | `6c57f85de4` | `triangle-box.test.ts` | The cube form is not redundant: it rounds otherwise |
| 2. Transform maths | `898f98f4da` | `raw-quaternion.test.ts`, `script-host-helpers.test.ts` | Half of it waits, below |

**Open: the measurement.** The brief: "Do not change a function that runs once per actor or per particle each tick without a Node measurement before and after (plain Node, not through Vitest, several runs, lowest and median); if the shared version is slower beyond the spread, keep the local one and say so." No timing was made, so those functions are untouched and the change to them is `measure/per-tick.patch`.

**Open: the decision on item 1.** The decal split prepares a faded mesh of an opaque Material for a pass that draws nothing of it; the water copy does not. The brief wants the orchestrator's word before the decal split changes. If the word is yes: remove `listsFadedOpaques` from `transparent-split-list.ts` and `decal-pass.ts`, and expect no preparation for either split in the two tests.

Least sure of:

- Whether that extra preparation ever compiles a second program. One stock Material shared its program. Not every Material was searched.
- `transformPointInto(..., positionFirst)` in the patch has two forms of one sum. It looks redundant and is not: they round differently, and callers must keep their numbers.
- The patch replaces `rotateQuatVec` and `multiplyQuat` in `physics` by wrappers that pass a new object to a `core` function. That should be inlined, but only the measurement tells.

## In flight

None. No server, watcher, subscription or scheduled check was left behind, and this session does nothing more on any branch.

## Next steps

1. Fetch, and compare the heads in the table above with the remote. Done when they match or you know what changed.
2. Make the measurement, on `agent/arch-render-core-duplicates-s8a4` with a clean tree. From the repository root, with an `OUT` folder outside it:

   ```bash
   M=handoff/arch-render-core-duplicates/measure
   node $M/build.mjs $OUT/old.mjs old
   git apply $M/per-tick.patch
   node $M/build.mjs $OUT/new.mjs new
   for i in $(seq 14); do for k in old new; do node $M/run.mjs $OUT/$k.mjs >> $OUT/$k.jsonl; done; done
   ```

   Each run prints one line of nanoseconds per call for eight paths, and takes about 3 s. Compare the lowest and the median over the 14 lines of each file, and call the range between them and the highest the spread. Alternate old and new as here, and run nothing else beside it. Done when each path has both numbers.
3. For each path that is not slower beyond the spread, keep its part of the patch; take the others back to their local code. Run the unit tests listed under "How to verify", then the browser specs for physics, ragdoll and water. Commit the change without the `handoff` folder, and add the numbers to the report in a second, handoff-only commit. If the measurement is refused or cannot be made, leave the branch as it is and say so in the report.
4. Answer the review of the small faults and the duplicates.

## How to verify

- Unit tests: `pnpm test <files or folders>`. For the patch: `packages/core/src/raw-quaternion.test.ts packages/physics/src packages/assets/src/animation-root-motion.test.ts apps/editor/src/lib/prefab-preview`, and the `packages/runtime` tests that mention `actor-world-transform`, `script-host-helpers`, `cable-sync`, `dynamic-mesh-collision` or `physics-collider-sets`. That was 50 files and 641 tests, all passing with the patch applied.
- Which tests use a file: `git grep -l` for its name over `*.test.ts` and `*.test.tsx`. The brush test that broke in item 5 was found only by going one step further, to the users of the encoded chunks.
- Types: `npx tsc --noEmit -p .` in each touched package, and `node scripts/typecheck.mjs app`, `test`, `node` and `e2e` in `apps/editor`.
- Lint: `npx eslint <changed files>`.
- Policy tests: `node --test` on `dot-separators`, `css-has-policy`, `conflict-markers`, `check-public-hygiene`, `workflow-runner-policy` and `dependency-versions` in `scripts/`, then `node scripts/check-public-hygiene.mjs`.

## Gotchas and lessons

**Browser specs**

- Run them with `pnpm test:e2e <specs> --trace off`. The run builds the editor and the player first, which takes a few minutes, then uses one worker.
- The container's Chromium was one revision older than the project's Playwright asks for, so Playwright found no browser. A folder outside the repository with links named as Playwright expects (`chromium-<wanted>`, `chromium_headless_shell-<wanted>` and `ffmpeg-<wanted>`, each to the installed one) and `PLAYWRIGHT_BROWSERS_PATH` set to it solves that. Do not install a browser.
- Times: 87 tests in 24.5 minutes, 107 tests in 38.7 minutes. A spec that opens a project takes 5 to 20 s a test, a Play session 20 to 45 s. Start them in the background and do other work.
- The repository admits one test run at a time. A second `pnpm test` waits for a browser run to end, so run the unit tests first.
- A failing browser test leaves `error-context.md` in `test-results/`, which names the failing check faster than the log does.
- For quick rounds on one spec, serve the editor with Vite and `VITE_TEST_MODE=true` (without it the proof pages have no hooks) and use a temporary Playwright config with `globalSetup` undefined and that address. Delete the config before committing.
- Changing files under a running dev server served old modules twice and gave two false failures. Restart it before believing a failure, and do the final run with `pnpm test:e2e`.

**Pictures and tests**

- There is no GPU: WebGL is drawn by software. Pixels can be compared; times cannot.
- The Engine encodes colours by a power of 2.2, not the exact sRGB curve. A proof that decodes with sRGB is about a degree off in a normal.
- Text of a 2D control lies under its own anchor, and a copied Scene's file is found by its path, not by its display name: both cost a wrong test first.
- Dividing work into commits: `decal-pass.ts` is in two items of the duplicates. Its first commit was made from main's file plus that item alone.

**Failures that came from the machine and not from the code**

- The missing browser revision, above.
- The three Fog Volume tests in `e2e/spatial-effects.spec.ts` run into their limits of 90 and 180 s with software drawing, where they need 3.4, 7.4 and 8.2 minutes. The first was timed on main as well, at 3.5 minutes. To check a change to fog, raise the two `test.setTimeout` values for the run and do not commit that. They pass then.

Every other red test was a real fault or a mistake in a new test.

## Key files and references

- `handoff/architecture-review/REPORT.md` on `agent/architecture-review-s7b7`: findings 10 and 19 and the one-line list. Read it with `git show`.
- `packages/render/src/transparent-split-list.ts`, `packages/core/src/raw-quaternion.ts`, `packages/runtime/src/actor-world-transform.ts`: the code the open points are about.
- `measure/per-tick.patch`, `measure/build.mjs`, `measure/run.mjs` beside this file.
- `AGENTS.md`, `.agents/rules/agent-workflow.md`, `.agents/reference/testing.md`: the repository's own rules.

## Open questions and risks

- The word on the decal split's preparation (item 1 of the duplicates).
- The measurement (item 2 of the duplicates).
- The owner's choices on items 4 and 5 of the small faults.
- Not tested on any branch: a real GPU, an iPad, Safari, an exported game. CI has run on none of them.
- Other sessions hold the game host (`apps/player` and the editor's `play-session*.ts`), the compile inputs, the viewport panels, and the editor's lists and search. In `prefab-preview.ts` only the transform helper belonged to this package; `listedParent` there belongs to another.

## Start here

- Read this file and `REPORT.md`; the other reports only when a review question needs them.
- Check the heads in the table against the remote.
- Do not touch the white theme branch or the water branch.
- Make the measurement of step 2.
- Then take the review questions, one commit each.
