# Report: one unstable browser test and two follow-ups

Branch `agent/followups-s9c1`, cut from `main` at `ca5e6736`. Head of real work: `828bbb0c`. The commit of this report is not to be merged. No pull request, no issue. **Nothing here is merged.**

Skills used: babylonjs, writing-tests, wait-efficiently.

| Item | Commit | Result |
| --- | --- | --- |
| 1. Restore rounds test | `5126919e` | The test compared too much; it now compares Play's programs only |
| 2. Library call in packaging warnings | `8cb75305` | Listed. The ambiguous `extends` was listed already |
| 3. Mirroring Lattice cage | `5491a8a2`, `828bbb0c` | It was wrong; fixed |

Item 3 has a second commit: the final unit run found that the new module was missing from the render package's list of modules that act when they load, and that two tests looked the Normal Map block up by its former name. The first was already pushed, so it was not rewritten. Take both.

## 1. `e2e/play-restore-resources.spec.ts`

**The two programs** are the Surface Material programs `nodeMaterial13` and `nodeMaterial19` (their shader names in this test), linked while the editor draws the Content Browser's thumbnails, before Play opens. Play draws with neither.

**Why they go:** the editor keeps the programs of its thumbnail captures for 15 s after the last one (`CAPTURE_EFFECT_LINGER_MS`), so that the next capture links nothing, and then releases them. The recorded call of each delete comes from that timer. Both went 15 s after the last capture. The spec counted every program of the Engine, so the pair is in the first count when round one ends before the timer, and gone from a later one. A real GPU finishes the round sooner, which fits three failures of three there. No round leaks or misses a program.

**The change:** the rounds now compare the programs that Play linked or drew with since it opened, by name and a hash of their text, so that a failure names the program. Links of a text linked before, textures, framebuffers and the rest are compared as they were. `Program` left the list of object counts, since the named list replaces it.

**How often it showed:** with the rounds as they are, never in 4 instrumented runs here (the pair went during the first round each time; in one of them only one of the two was there). With that timer alone lengthened to 45 s in the page, so that it ends after round one, the old spec failed in its one run, 44 against 42, and the new one passed in its one run. The new spec as committed passed 10 runs of 10, about 80 s each. It was not run on a real GPU.

## 2. Packaging warnings

`exportCompileErrors` also takes `code.library_function`, in the same words as the others: `Code "Zeta" has a compile error: Line 3: MathLib has no function ecko. …`.

**Order:** Play's check decides it: the errors of graphs, then of Animation Graphs, then those of Code assets in the order the game holds them, this warning among them. The test holds a Class error, a library call, an ambiguous `extends` and another library call. It failed first, with the two library lines missing.

**The ambiguous `extends` is listed as it should be.** A game with `Door`, and a `Gate` that extends it, lists `Door is ambiguous` with both paths when a Code asset outside the game declares `Door` too, and nothing without that asset. No fix was needed; a test now holds it, and it passed before the change.

Not listed there, by an existing rule: a Code asset that compiles to nothing, such as one that extends an unknown class, stops the export itself.

`docs/publishing/index.md` and `exporter.md` in the agent reference say so.

| New test | Local time |
| --- | --- |
| The ambiguous `extends` | 363 ms |
| The library call and the order | 33 ms |

## 3. A mirroring cage and a two-sided Material

**It was wrong.** Under a cage that mirrors, the triangles' winding turns over, and `gl_FrontFacing` is false on the mesh's outside. The light block then turned the normal inward: the quad stayed dark from the front and from the back, where the same quad mirrored by its scale is lit. A Normal Map on a mesh without stored tangents was wrong too, since Babylon's frame reads the same value.

**The fix:** the Lattice block hands the sign of its matrix's determinant to the fragment stage, only in programs drawn under a cage. `packages/render/src/surface-facing.ts` gives the facing that takes it into account, and the light block, the Normal Map's per-pixel frame and the unlit geometry normal read that one.

**Tests** in `e2e/normal-map-tangents.spec.ts`: front and back under the mirroring cage, with and without stored tangents, against the same direction the mesh mirrored by its scale is held to; and the frame without tangents under that cage. All five new checks failed before the fix and pass now. The two tests take 3 s and about 10 s.

**Found and not fixed:** a one-sided Material under such a cage shows the inside of the mesh, because culling goes by the winding, which the draw decides without knowing the cage. This comes from reading the code; it was not tested. A fix would have the draw turn its winding round when the whole cage mirrors, as it does for a negative scale. A cage that folds only a part of a mesh could not be served that way.

**Not tested:** the unlit geometry normal under a mirroring cage. It reads the same value as the other two.

## Checks

| Check | On | Result |
| --- | --- | --- |
| Unit tests: 106 files that use what changed, with the three files always run | `5491a8a2` | 3379 passed, 3 failed |
| The two files that failed, with the light block's | `828bbb0c` | 263 passed |
| Browser: `play-restore-resources`, 10 runs | `5491a8a2` | 10 passed |
| Browser: `p14-export`, `p14-preview-build`, `normal-map-tangents`, `lattice-deformer`, `render-targets` | `828bbb0c` | 11 passed, 1 skipped |
| Browser: `geometry-pass-lighting`, `main-pass-exactness`, `material-records`, with the five above | `5491a8a2` | 15 passed, 1 skipped |
| Type checks: the editor's four programs | `5491a8a2` | Pass |
| Type check: render | `828bbb0c` | Pass |
| eslint on changed files, `pnpm lint:promises` | `5491a8a2`, and the one changed test file after it | No errors |
| Policy tests (27), public hygiene | `5491a8a2` | Pass |

The skipped test is the Lattice cost measurement, which runs only on request. `828bbb0c` changes only the render package's manifest and two names in a test, so the earlier results still hold for the rest.

The browser was a slightly older Chromium than the repository's Playwright asks for, on software rendering.
