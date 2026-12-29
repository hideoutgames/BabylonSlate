# Water Depth Fade and Normal Map tangents, ready for the seventh batch

Branch `agent/water-depth-tangents-s7b5`, cut from `origin/main` at `aa60f46dfe`. Nothing is merged and no pull request is open.

## Result

- Both released changes apply to today's main without a conflict, and nothing on main had broken them.
- The tangents change now has cases for every kind of mesh asked about. One case failed and is fixed: a Lattice cage that mirrors the mesh left the tangent's handedness as it was, and the bend was 35 degrees off.
- The water change passed every new case as built. Its constants and the built-in water are untouched.
- Merged meshes need no change: Haptic never merges meshes that carry tangents (below).
- One decision is open: leaving Babylon's per-pixel frame out of the shader (step 4, not built).

## Commits

| Commit | What it does |
| --- | --- |
| `71e5f1962e` | Water Depth Fade measured from the scene behind the water (the first released change, as it was) |
| `0a1e8f4f85` | Normal Map along a mesh's stored tangents (the second released change, as it was) |
| `1052015c93` | The new tangent cases, and the two-sided lit proof |
| `e39dbe2cd0` | The fix for a mirroring Lattice cage, with the case that showed it, and the shader graph reference |
| `bb5cb8640f` | The new water cases, one sentence on the Water Depth Fade page, and an export for the proof page |
| The commit after them | This report only, not for merging |

## Step 3: the tangents change

All cases are in `e2e/normal-map-tangents.spec.ts`. The limit is 1.5 degrees; "off by" is the measured angle between the shown and the expected normal. The first test ("Normal Map bends along a mesh's stored tangents...") now has 28 results and runs its proof in about 2.2 s. The second ("a two-sided Material is lit by the bent normal...") has 8 and runs in about 4 s.

| Case | Result | Off by |
| --- | --- | ---: |
| 1. A quad held by two bones, 0.4 and 0.6, the second bent 70 degrees from its bind pose | Passed as built | 0.06 |
| 1. The same with the other handedness on a mesh at scale -1 | Passed as built | 0.24 |
| 2. An instance with a scale of -1 of its own | Passed as built | 0.15 |
| 2. An instance that does not mirror, of a mesh that does | Passed as built | 0.12 |
| 2. A thin instance whose matrix mirrors, on a mesh that states the winding as Foliage's cells do | Passed as built | 0.19 |
| 2. The same without tangents, along the per-pixel frame | Passed as built | 0.20 |
| 2. Two thin instances in one draw, one of them mirrored | Passed as built | 0.41 and 0.33 |
| 2. The same on a mesh at scale -1 | Passed as built | 0.41 and 0.21 |
| 3. Merged meshes | No such mesh, see below | |
| 4. A morph target at 0.6 that bends the surface by 70 degrees | Passed as built: the tangent follows | 0.38 |
| 4. A Lattice cage that stretches and shears | Passed as built: the tangent follows | 0.40 |
| 4. A Lattice cage that mirrors | **Failed by 34.85, fixed** | 0.37 |
| 5. Two-sided lit Material: front and back, scale 1 and -1, with and without tangents (8) | Passed as built | under 0.01 |
| 6. UV wired to a scaled UV: the per-pixel frame stays | Passed as built (the case came with the change) | 0.40 |
| 6. UV wired to an unchanged UV node: the stored tangent is used | Passed as built | 0.36 |

- **Two bones.** The blend of the two bones is not a pure rotation, so the case also covers an uneven scale: the expected normal goes by the inverse transpose, the tangent by the matrix itself.
- **Two-sided.** The proof lights the quad with three suns and works the normal back out of the three brightnesses. On the back the whole bent normal turns round, so a bump seen from behind is a dent, with stored tangents and without them alike. The angles are that small because the suns stand evenly around the expected normal, so a right result gives three equal readings.
- **Can the tests fail?** With the handedness no longer turned over by a mirroring matrix, exactly the nine results that involve a mirror fail, by about 36 degrees, two of the lit ones among them.
- **The proof's reading was corrected.** It decoded the picture by the exact sRGB curve, while this Engine encodes by a power of 2.2. That put about a degree of error into every case, the original ones too. The limit was not changed.
- **Noticed, not tested or changed.** A cage that mirrors a mesh does not tell the draw that the winding turned over, so a two-sided lit Material may be lit from the wrong side under such a cage. That is separate from the tangents and was so before.

### Merged meshes

Haptic does not merge meshes that can carry tangents, so there is no place where a mirror could be baked in and lost.

- `MergeMeshes` is called in one production file, `packages/render/src/camera-shake-preview.ts`: the Camera Shake preview's own ground, pillars and crates. Babylon's builders give these no tangents and none is mirrored. The only other call is in the Pixel Art proof page.
- Repeated static meshes are drawn as instances (`instance-pool.ts`), and Foliage as thin instances (`foliage-mesh.ts`). Their own matrices reach the shader, which the cases under 2 cover.
- Importers write no tangents of their own: nothing under `packages/assets/src/importers` reads or writes a tangent attribute, and the cached rebuild of a model (`glb-geometry-handover.ts`) copies tangents unchanged and keeps the node transforms.

If a merge of static meshes is ever added, it has to turn the handedness over for a part whose baked transform mirrors.

### Control: a mesh without tangents

The same Material was compiled on main and on the branch, and the shader text the driver gets for a mesh without tangents was preprocessed with that mesh's own defines and compared, with Babylon's numbered temporary names put in one order. Four Materials: lit and unlit, each with the mesh's UV and with a scaled one. The fragment shaders are the same except for one line, the declaration of a varying (`v_tangentOut`) that nothing reads. The vertex shader writes zero into it.

So the text is not strictly equal apart from the `TANGENT` branch, as the brief asks: that varying is outside it, because the node material declares varyings for every variant. A linker can drop a varying the fragment shader does not read. The defines are the same.

## Step 4: shader cost

Counted in the preprocessed fragment shader of a Material with only a Normal Map: characters after collapsing blanks, and operations as arithmetic operators plus built-in calls in the text. The numbers compare the two revisions; they are not what a GPU runs, as functions that are never called count too. No time was measured.

| Material | Mesh | Main: characters, operations | Branch: characters, operations |
| --- | --- | ---: | ---: |
| Lit | without tangents | 30015, 827 | 30054, 827 |
| Lit | with tangents | 30015, 827 | 30479, 842 |
| Unlit | without tangents | 5932, 119 | 5969, 119 |
| Unlit | with tangents | 5932, 119 | 6393, 134 |

The stored tangent adds 15 operations and one varying. The per-pixel frame it makes redundant is 22 operations, four of them derivatives.

**Not built: leaving the per-pixel frame out.** It could be done without copying Babylon's block, by wrapping what the block emits in the opposite of the `TANGENT` define. But the frame is still used: a vertex whose stored tangent has no length falls back to it, which the change states on purpose. The fallback cannot move into its branch either, since derivatives are undefined in a branch that neighbouring pixels do not share. The choices:

1. Leave it (as now): 22 operations for each Normal Map on a mesh with tangents, and a mesh with empty tangents looks as it did.
2. Leave the frame out and let a pixel without a usable tangent show the unbent normal. Cheaper, but a model exported with empty tangents loses its normal map.
3. Leave it out and drop empty tangents when the model loads, so such a mesh takes the per-pixel path. This keeps the look and saves the cost, but touches model loading. This is the one I would choose, if the cost matters on a real GPU.

## Step 5: the water change

All cases are in `e2e/water-depth.spec.ts`, in its one test ("Water Depth Fade measures the floor it sees near a steep edge..."). The whole proof runs in about 3 s. One step of a colour is about 1.2 cm, and the limit is 4 cm.

| Case | Result | Expected | Read |
| --- | --- | ---: | ---: |
| A side sloping up to the edge, where the bank estimates 68 cm | Passed as built | 87 | 88 |
| Terrain that falls away under a slanted view, which meets it 115 cm down | Passed as built: the terrain caps | 90 | 92 |
| A rock standing on terrain | Passed as built | 50 | 52 |
| Low, which has no scene copy, over a floor 100 cm down | Passed as built: the estimate | 68 | 69 |
| Play's world view, over the floor | Passed as built | 100 | 102 |
| Play's world view, over nothing | Passed as built: the estimate | 68 | 69 |

- With main's version of the block the sloping side and both floors read 69 cm. Without the terrain cap the slanted view reads 118 cm. So the cases fail where they should.
- **Play.** The proof builds its own scene, and a real Play session runs only a project, so the page cannot run in Play itself. It runs through the world view that Play draws with (`SceneRenderCoordinator` with `compileHolds`, after the water update a frame of Play makes), as the Water Style proof does.

## Docs

- Water Depth Fade page: true as it was, but silent on the terrain cap. One sentence added.
- Normal Map page: true as it is.
- Shader graph reference: now says that a mirroring cage turns the handedness over too.
- Render reference: its water sentence is true as it is.

## Checks

| Check | Ran on | Result |
| --- | --- | --- |
| Unit tests of `packages/render`, `packages/shader-graph` and the docs site, before anything was added | `0a1e8f4f85` | 499 files, 7947 tests, all passed |
| Every water, Material, tangent, two-sided, Lattice, Depth Fade and surface lighting browser spec, before anything was added | `0a1e8f4f85` | 38 passed, 1 skipped (the Lattice cost measurement, which runs only when asked for) |
| The same browser specs | `bb5cb8640f` | 39 passed, the same 1 skipped. Whole tests, page load included: the two tangent tests 2.8s and 4.6s, the water depth test 3.4s |
| Unit tests: the `packages/render` files on Materials, water, Lattice, Decals, Foliage, Landscape and lighting, all of `packages/shader-graph` and the docs site, and the two files that are always run | `bb5cb8640f` | 77 files, 1600 tests, all passed |
| Type check of the editor (four programs) and of `packages/render` | `bb5cb8640f` | Passed |
| ESLint on every changed source file | `bb5cb8640f` | No problems |
| Node tooling tests (six files) and the public hygiene check | `bb5cb8640f` | 22 passed, no violations |

The rest of `packages/render`'s unit tests were not repeated on the head: after the first run only the Lattice block changed there, plus one export for proof pages. The browser specs ran in the Chromium already present, one revision older than the project's Playwright asks for.

## Not tested

- A real GPU: every picture here comes from a software renderer. Frame cost was not measured.
- Safari and WebKit, iPad and iPhone.
- A real Play session or an exported game with this water or a model with stored tangents.
- An imported model file: the cases use quads with tangents set by hand.
- Two UV sets: a map on a second UV set takes the same path as a scaled UV, which is the case tested.

## Skills used

babylonjs and writing-tests. The editor UI skills do not apply: no editor interface changed.
