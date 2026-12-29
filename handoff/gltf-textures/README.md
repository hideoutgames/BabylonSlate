# Handoff: glTF conformance and Textures

This commit is for reading only. **Never merge it.** Take real work by sha.

- Branch: `agent/gltf-conformance-q7m2`. Last real commit: `49d34643b667763f9a4c7e18b512434137601193`.
- `main` when this was written: `dc5cba80f3be5f03bc9b0b51ef35d3dd5ca440f8`, which the branch contains.

## What was asked

1. Compare Haptic's glTF import with the specification and Khronos' sample models. Fix what is wrong, and report what needs a decision.
2. Decisions that followed: repeated objects, Texture sampler settings, specular-glossiness.
3. Make color Textures average light: mipmaps, resizing, and then sRGB texture formats.

## Merged into main

Through the fifth (PR #2295) and sixth (PR #2296) batches: everything on the branch up to `bfcab29a`.

| Commit | What |
| --- | --- |
| `f4461a64` | Outward normals for double-sided meshes under a negative scale |
| `48a16b90` | Triangle strips and fans draw; points and lines draw nothing |
| `f9411322` | Files with several buffers |
| `49d0c6e8`, `4b22d5ff` | Vertex colors; Vertex Color reads white on a mesh without any |
| `dafb968f`, `7cd8d5af` | Clamp and mirror, first in UV nodes; replaced by `0165259b` |
| `9d86d567` | Meshes without indices in Play |
| `f8c53c55`, `707997c0`, `7e05061a`, `07bebc90` | The import says what it left out; hidden objects are not imported |
| `8ffbe34d` | Damaged and glTF 1.0 files are refused with the reason |
| `72d5b4a5` | Color profiles and gamma in images are ignored, as glTF says |
| `f270fb86` | Bones without names |
| `d01a25bc` | Collision hull of tiny models |
| `03d01d49`, `0b6e08b9` | Specular from the index of refraction; specular-glossiness materials |
| `dde93ad8` | `EXT_mesh_gpu_instancing` as real copies |
| `68da493e`, `0165259b`, `f8ab8dbc`, `bdd5f113` | Texture Wrap U, Wrap V and Mipmaps, and their import |
| `fcc1c186` | Foliage winding (`34c57994` in the fifth batch) |
| `6f6fa7be` | Color mipmaps average light; imported maps get the Usages Normal and Mask |
| `bfcab29a` | Resizing a color Texture averages light |

## On the branch, not merged

The design was agreed. The code has not been reviewed for a batch. All three are **held until CHECKLIST.md has been run on an iPad and a desktop GPU**, because block formats in sRGB were never drawn.

| Commit | What |
| --- | --- |
| `fb1d6c88` | Images read as Color upload in an sRGB format. Data and Custom GLSL keep the plain numbers. A Texture read both ways has two uploads |
| `c08f28f4` | The same for encoded Textures, in the sRGB twin of their block format |
| `49d34643` | Takes back two sentences in the docs that said uncompressed Textures look darker at a distance |

`2131774f` between them is the merge of `main`. Nothing is half-built.

How it works: `resolveTextureReads` in `packages/shader-graph/src/lower.ts`, `colorUpload` and `materialTextureSampling` in `packages/render/src/resource-cache.ts`, and "Texture reads" in `.agents/reference/architecture/shader-graph.md`.

## Next step

Run CHECKLIST.md with A = `dc5cba80` and B = `49d34643`. Start with its section 1.

## Measured numbers

All on a software renderer. "Runs" is how often the figure was taken.

| What | Value | Runs |
| --- | --- | --- |
| Encoder mipmaps of a black and white checker | 128 before, 188 now for color; 128 for Normal and Mask | A unit test with the real encoder; on every run |
| Checker far away, encoded strip, before and after `6f6fa7be` | Wall 115 to 184, floor 114 to 178; the gray beside it reads 185 | 1 each |
| Checker of one-texel squares, 4096 stored at 2048 | 114 before `bfcab29a`, 185 after | 1 each |
| Checker on B | Encoded 184 and 184, uncompressed 185 and 185, gray 185 and 185 | 1 |
| Mean light of the checker in `nearest-textures.spec.ts`, wanted 0.5 | Plain images 0.216 before `fb1d6c88`; encoded and magnified 0.249 before `c08f28f4`; within 0.02 now | 1 before; now on every run |
| Resize of 4096 to 2048 in Node | 1178 and 1243 ms averaging light; 635 and 685 ms averaging numbers | 2 each |
| FT_World Play uploads on B's code | 5 Textures change format. Texels in RGBA8 and its sRGB form: 3,024,305 before; 3,049,905 and 3,024,305 after, so no real increase | 2 before, 2 after |
| Second upload of `FT_Colormap` in the main scene, for the lit decal | About 350,000 texels with mipmaps, 0.34 MB in a block format. Calculated from 512 x 512, not measured | 0 |
| Programs of FT_World's viewport | 87 and 87 in one paired run; six without the decode. The same old code gave 75, 77 and 87 | 3 before, 3 after |
| FT_World Play ready | 95 s before, 101 s after, running at the same time | 1 pair |
| 1,000 instanced copies of a 1,058-triangle ball | 1.0 ms of CPU a frame, 63 to 70 ms to load, 26 ms to place, 90 KB stored, about 10 s to import | 2 |
| 125 copies of `SimpleInstancing` against the file | Largest error 5e-7 of a unit | 1 |
| FT_World pixels that differ from main | 9.98% before `fcc1c186`, 0.00% after | 1 each |

Texture uses, counted over the starters with `tools/count-texture-uses.ts.txt` before the format work: Feature Test sampled 22 Textures, all as Color; no starter read one both ways. Feature Test's lit decal does so now, on purpose. In 70 Khronos files, 99 images were color, 54 data and 4 both.

Checks on `49d34643`: render 7519, assets and exporter 2180, a subset of editor and player 977, shader-graph with the Feature Test generators 514, docs 28, Feature Test 56, side effects 29, policy 24; type checks and lint clean; 58 browser specs passed, none skipped.

## What still averages stored numbers after the format work

So detail in these still darkens where it is averaged:

- Skybox cube faces: the GPU makes their mipmaps from a plain upload. Read from the code, not measured.
- The mipmaps that Pixel Art gives a cut-out (`cutoutMipLevels`), and those it gives any nearest Texture without mipmaps, which stays on a plain upload.
- The editor's Texture LOD, which shrinks an image through a canvas. It affects the editor viewport only.
- The Skybox Creator, also through a canvas.
- By design: Normal and Mask Textures, Data samples and Custom GLSL.

Textures encoded before `6f6fa7be` keep their old mipmaps until they are encoded again. Models imported before it keep every Texture on Albedo, also when the model is updated from its file. The Texture page says both.

## Open question for the user: material features

The import leaves out clear coat, transmission, volume, sheen, iridescence, anisotropy, dispersion and colored or strong specular tints, and says so. The user was asked whether Haptic should support any of them and has not decided. The working answer is "no change now". The options given were clear coat first, as it is the most common, or none. Do not build any of it without an answer.

Decided, for reference: KTX2 images in glTF stay left out with a message; `KHR_meshopt_compression` stays refused; cameras and lights stay left out and are named in the Output Log only.

Offered and not decided: an imported image file named `roughness`, `metallic` or `ao` still becomes Albedo, as only the word `normal` is recognized. The docs tell the user to set Mask.

## An observation, not looked into

The scene viewport can report ready before a large model is drawn. `MetalRoughSpheres` was missing 2.5 s after "ready" and there at 20 s, on the software renderer, only for the first model after a fresh start. `main` at `3a84cd5a` does the same (1 run at each wait), so it is not from this branch. In five runs on each of three later versions it was missing in 2, 3 and 1. A picture taken right after "ready" can therefore be empty: give it `wait=20000`.

## Ruled out

- **Red and purple balls in FT_Stress** are not a fault. Their Material pulses every 4.2 s. Pictures from different moments cannot be compared.
- **"The format work compiles more programs"**: a first look showed 87 against 75. Paired runs gave 87 and 87. The count varies between runs of the same code.
- **"Babylon's KTX2 loader ignores the sRGB flag"**: it does not. The flag is set before the loader runs, and Babylon clears it when BC1 or BC3 has no sRGB form, so the shader decodes. Read from the code; no test runs that fallback.
- **Keying the mipmap rule into the encode's chunk id**: rejected. It would change ids on disk, and the reference says padding and such never do. Changing Usage between color and data encodes again instead.
- **A Color Space setting on the Texture**: not chosen. The rule goes by Usage.

## What failed on the way

- After merging `main`, run `pnpm install`. A Babylon patch had changed and one particle test failed until then.
- Editing files while the browser specs build breaks that build.
- A Vite server kept serving old modules after a checkout. Restart it when the commit changes.
- 10,000 instanced copies first took 162 s to import. The import now refuses more, and uses a box for collision above 1,000,000 vertices.
- `f4461a64` darkened Foliage, because its cells drop the mirrored root of a glTF. Fixed by `fcc1c186`.

## Limits of what was tested

- Software renderer only. No real GPU, no iPad, no block format, no frame or compile time.
- The format work was not checked in an exported game or a Preview Build here. Another agent read 184 or 185 in both, once.
- Not measured: the memory of a project with many Textures read both ways.
- AVIF: no sample. FBX, OBJ and STL: only their existing tests and one FBX with every map.

## Tools

Run from the repository root, with this folder copied into the checkout under test. Pictures, bundles and models go to `.cache/handoff`, which git ignores. The Python scripts need Python 3 with Pillow, except `fetch-models.py` and `compare-programs.py`.

They were run on Linux with the software renderer. **To use the GPU, set `HAPTIC_RENDER_NATIVE_GPU=1`**: the browser then starts as the repository's `perf-gpu` project does. That needs Playwright's full Chromium (`npx playwright install chromium`). It is untried. Read the `GPU` line first: a backend the machine lacks falls back to SwiftShader without an error.

```
# A server for the version under test, in its own terminal. Use another port for a second version.
cd apps/editor && npx vite --port 5175 --strictPort

# Import models and picture them in the viewport and in Play. ORIGIN picks the server.
ORIGIN=http://localhost:5175 node handoff/gltf-textures/tools/run.mjs models .cache/handoff/B handoff/gltf-textures/checker::el=18,play=0
python3 handoff/gltf-textures/tools/measure-checker.py .cache/handoff/B/checker/viewport.png

# Khronos models. An argument is <model>[@variant][::option=value,...].
python3 handoff/gltf-textures/tools/fetch-models.py TextureLinearInterpolationTest MetalRoughSpheres
node handoff/gltf-textures/tools/run.mjs models .cache/handoff/B TextureLinearInterpolationTest::play=0 MetalRoughSpheres::play=0,wait=20000

# A Feature Test scene: pictures, uploads by format, shader programs. PREVIEW=1 for a Preview Build, which first needs
# `pnpm --filter player build`. Scene names are those of e2e/feature-test-project.ts.
node handoff/gltf-textures/tools/run.mjs feature-test .cache/handoff/B-world world

# Compare two versions.
python3 handoff/gltf-textures/tools/rows.py .cache/handoff/rows.png 420 A.png,B.png
python3 handoff/gltf-textures/tools/compare-pictures.py A.png B.png difference.png
python3 handoff/gltf-textures/tools/compare-programs.py A-programs.json B-programs.json

# A checker of other sizes: one-texel squares in 4096, to test the resize.
node handoff/gltf-textures/tools/make-checker.mjs <folder> 4096 0

# Texture uses over the starters, printed to .cache/handoff/texture-uses.jsonl. On B, `data` and `both` are no longer empty.
cp handoff/gltf-textures/tools/count-texture-uses.ts.txt apps/editor/src/services/zz-count.test.ts
pnpm test apps/editor/src/services/zz-count.test.ts; rm apps/editor/src/services/zz-count.test.ts

# The checks run on each head. About 25 minutes on four cores.
bash handoff/gltf-textures/tools/checks.sh
```

Options of `models`: `rot`, `el` (degrees), `zoom`, `wait` (ms before the viewport picture), `play=0` (no Play), `anim=1` (Animation preview), `tag` (folder suffix), `pick=x/y` (click there, 0 to 1), `mat=<name ending>` (picture that Material), `tex=<name ending>,to=<option>` (set its Wrap U live).

`checks.sh` gathers the commands I ran one by one into a single script. The script itself has not been run from start to end.
