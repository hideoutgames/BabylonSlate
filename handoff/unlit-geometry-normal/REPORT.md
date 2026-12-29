# Report: the normal unlit Materials write in the geometry pass

Branch `agent/unlit-geometry-normal-s9c4`, cut from `6a34e554`, the real commit of the mirroring cage branch, without its report. Real work: `a7e9c09d`, a proof and its spec. **Rendering did not change.** The commit of this report is not to be merged. No pull request, no issue. Nothing here is merged.

Skills used: babylonjs, writing-tests, wait-efficiently. The proof was written in this session, without a sub-agent.

## In short

The normal is wrong in one place a user can see: **a Post-Process Material that reads Scene Normal**. Ambient Occlusion, Real-Time Reflections and World Normal captures come out right. **The owner has to decide whether to turn it round.** The recommendation is option A below.

## What the geometry pass holds

The same quad, parallel to the screen plane, read back through Scene Normal. Its z, where -1 points to the camera:

| Quad | Lit | Unlit |
| --- | --- | --- |
| Front | -1 | **+1** |
| Back | +1 | **-1** |

A lit Material writes the outside of the surface on both sides, an unlit one the inside. The unlit shader works its normal out from screen derivatives, in the order Babylon's Standard Material uses for a mesh without normals.

## Who reads it

The readers were found by searching the render package for the buffer. Each was drawn twice, with the unlit normal as it is and turned round, so a picture that stays the same does not go by its direction.

| Reader | Result | Visible? |
| --- | --- | --- |
| Scene Normal in a Post-Process Material | The opposite direction on the whole quad | **Yes** |
| Ambient Occlusion | 31 of 38,400 pixels differ, by at most 2 of 255 | No. Its shader turns every normal toward the camera first |
| Real-Time Reflections | No pixel differs | No. An unlit surface reflects nothing, and the trace does not read the normal of what it hits |
| World Normal Render Target | Unlit and lit quads give the same values, front and back | No. It draws with the mesh's own normals, not this buffer |
| Depth Pass Render Target, outlines | They do not read a normal (by reading) | No |

Ambient Occlusion alone reads the scene's depth and no normal at all. The proof has Screen-Space Shadows on, with which it does read them.

## What a user sees

A sprite, tilemap or 3D Text in front of a wall that faces the same way, under a Material that draws edges where Scene Normal changes:

| Unlit quad, now | Lit quad | Unlit quad, normal turned round |
| --- | --- | --- |
| ![Orange lines on both sides of the quad](edges-unlit.png) | ![No lines](edges-lit.png) | ![No lines](edges-unlit-turned.png) |

The unlit quad has 164 orange pixels at its sides, the other two none. The Feature Test project's own Post-Process Material finds edges in this way. Any Material that shades by Scene Normal, such as a rim or a tint by direction, also treats an unlit surface as facing away.

Scene Normal itself, shown as colour. The lit quad has the colour of the wall behind it, as both face the same way:

| Unlit | Lit |
| --- | --- |
| ![The quad is blue against an olive wall](normal-unlit.png) | ![The quad cannot be told from the wall](normal-lit.png) |

Not affected, each as it is and turned round:

| | As it is | Turned round |
| --- | --- | --- |
| Ambient Occlusion | ![A soft shadow on the wall around the quad](occlusion-unlit.png) | ![The same](occlusion-unlit-turned.png) |
| Real-Time Reflections | ![The quad mirrored in the floor](reflections-unlit.png) | ![The same](reflections-unlit-turned.png) |

All pictures are captures of the engine's own scene view.

## Options

**A. Turn the normal round in the unlit shader (recommended).** One sign in `unlit-material-blocks.ts`. No cost while drawing. The proof already draws this variant: Scene Normal then agrees with the lit quad to 1 of 255, the false edges go, and Ambient Occlusion and Reflections stay as they are. Work: the sign, the comment that says it follows Standard, and the first test of the new spec, which now states the wrong direction. A project whose Post-Process Material makes up for the fault by hand would change.

**B. Have the unlit Material write the mesh's own normal.** It would then be exactly a lit one's, also on curved meshes. It costs one more value between the shader stages in every unlit program, and each mesh drawn unlit has to have normals, which was not checked for all of them. Flat sprites gain nothing over A.

**C. Turn Scene Normal toward the camera when it is read.** This hides the fault for flat surfaces, but it also changes what lit surfaces give, such as the back of a two-sided one, and every read costs a little more. Not recommended.

**D. Leave it, and say so on the Scene Normal page.** No work in the engine. A user who wants outlines around sprites and walls has no good way around it.

## Tests, in `e2e/unlit-geometry-normal.spec.ts`

| Test | Time |
| --- | --- |
| The two normals and the edge | about 11 s |
| Ambient Occlusion | about 4.5 s |
| Real-Time Reflections | about 4.6 s |
| World Normal capture | about 1 s |

The first one states what happens now, and says so in a comment. Whoever changes the direction changes it too.

## Checks, on `a7e9c09d`

| Check | Result |
| --- | --- |
| Browser: the new spec and `post-process-buffers` | 6 passed |
| Unit tests: the unlit Material's and the three always run | 73 passed |
| Type checks: the editor's four programs, render; eslint on the changed files; `pnpm lint:promises` | Pass |
| Policy tests (27), public hygiene | Pass |

The type checks ran just before one line of the spec changed (how it finds the largest difference); eslint and the browser run came after it.

**Not tested:** a real Sprite or Tilemap asset. The quads use the unlit Material that both draw with. Also not tested: a real GPU, an orthographic camera, and a project in the editor or in Play.
