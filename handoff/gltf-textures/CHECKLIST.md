# sRGB texture formats: device checks

Every test so far ran on a software renderer, where the engine decodes encoded Textures to plain RGBA. **Block formats in their sRGB form (ASTC on iPad, ASTC or BC7 on a desktop) have never been drawn.** That is what these checks are for.

- **A** (before): `dc5cba80f3be5f03bc9b0b51ef35d3dd5ca440f8`, on `main`.
- **B** (after): `49d34643b667763f9a4c7e18b512434137601193`, on `agent/gltf-conformance-q7m2`.

Check out each with `git checkout --detach <sha>` and run `pnpm install` in each: `main` carries a patched Babylon. Two worktrees side by side are easiest. Make a new project for each version, so its own encoder makes its Textures. Neither sha holds this folder: copy it out of the branch head first.

## 1. The numeric proof on the GPU (B only, a few minutes)

```
git apply handoff/gltf-textures/native-gpu.patch
HAPTIC_RENDER_NATIVE_GPU=1 pnpm run test:e2e e2e/nearest-textures.spec.ts e2e/texture-ktx2-orientation.spec.ts --config playwright.perf.config.ts --project perf-gpu
```

The patch lets two specs use the machine's GPU. It applies cleanly, but it has not been run on a GPU. Do not commit it as it is.

- Expected: both pass. The first measures the mean light of a black and white checker, magnified and minified, read as Color and as Data, plain and encoded: 0.5 within 0.02 for all five.
- **Finding:** any other value. Near 0.21 to 0.25 means texels are blended before they are decoded. The attached `nearest-textures` JSON names the case.

## 2. The checker model (A and B)

Import `checker/checker.gltf`, `checker/check.png` and `checker/gray.png` together, place the Model, and look from far enough that no square can be told apart. Wait until the Texture `checker_Image` shows **Compressed**. The script does the same and measures it (README, Tools).

| Strip | A | B | Measured on the software renderer |
| --- | --- | --- | --- |
| Left, encoded | about 184 on the wall, 178 on the floor | 184, 184 | A and B |
| Middle, uncompressed | about 115 | 185, 185 | A and B |
| Right, plain gray of 188 | 185 | 185, 185 | the reference |

- **Finding, stop and report:** in B, left or middle more than 4 away from the right strip. Darker or lighter matters: say which.
- Close up, the squares are black and white, in place and not upside down.
- Zoom so that squares are a few pixels wide: no colored edges.

## 3. Feature Test, by eye (A and B)

1. `FT_World` and the main scene, in the editor, in Play, in **Preview Build** and in an exported game. Colors match A. Nothing is washed out or too dark.
2. The lit floor decal in the main scene (`FT_MatDecalLit`), which reads one Texture Parameter as Color and as Data. Its bumps are shaded much as in A.
3. In the Material Editor, give a **Texture Parameter** another Texture and change it back. No black flash, right colors at once.
4. Lose and restore the context. Select the viewport's canvas in the Elements panel, then in the console: `x = $0.getContext("webgl2").getExtension("WEBGL_lose_context"); x.loseContext(); setTimeout(() => x.restoreContext(), 2000)`. Colors are as before.
5. On an iPad: put the app in the background for a minute and return.

Expected differences from A, not findings: distant and minified color Textures are a little brighter, encoded ones also near the camera (171 to 177 on a checker floor, measured once by another agent). Thin dark text on a white Texture looks lighter when small. Water and animated objects differ between any two pictures.

## 4. Which format was used

`feature-test` (README, Tools) prints texture uploads by GL format.

| Format | Plain | sRGB |
| --- | --- | --- |
| RGBA8 | `0x8058` | `0x8c43` |
| ASTC 4x4 | `0x93b0` | `0x93d0` |
| BC7 | `0x8e8c` | `0x8e8d` |

- Expected in A: no sRGB format. In B: the Textures that Materials read as Color are in the sRGB form of the format A used, with the same number of texels.
- **Finding:** B still uploads them plain although the device has the sRGB form, or an error line that is not empty.

## 5. Numbers

Desktop: run the Feature Test check **Benchmark** in the app at least three times for each version, alternating A and B. iPad, with the app installed by `pnpm --filter editor ios:device`:

```
pnpm ipad:check --check benchmark --repeat 5 --wait-for-thermal nominal
pnpm ipad:check --check benchmark --repeat 5 --wait-for-thermal nominal --baseline .cache/ipad/<run of A>
```

| Compare | Expected |
| --- | --- |
| GPU time per frame, each scene and profile | The same or slightly lower: six programs of FT_World's viewport no longer decode a color |
| Load time of editor and Play | The same |
| Shader programs | The same number, within the variation between runs |
| Texture memory | The same in FT_World. About 0.34 MB more in the main scene, where the lit decal reads `FT_Colormap` both ways (calculated, not measured) |

**Finding:** a median of B more than 5% worse than A's and outside the range of A's own runs. The 5% is a working threshold, not a product decision.

## 6. Khronos sample models, by eye

From `github.com/KhronosGroup/glTF-Sample-Assets`, folder `Models/`. Fetch them with `tools/fetch-models.py` into the ignored `.cache/handoff/models`. **Never commit them or pictures of them.** Each comes with a reference picture in its `screenshot` folder.

| Model | Look at |
| --- | --- |
| `TextureLinearInterpolationTest` | The purpose-made test: both green discs alike. In A the Texture disc is slightly darker |
| `TextureEncodingTest` | Every column alike |
| `SpecGlossVsMetalRough` | Two like bottles; label text legible |
| `MetalRoughSpheres` | Data maps: unchanged from A |
| `TextureSettingsTest`, `TextureTransformTest` | Wrap at the edges: unchanged from A |
| `TextureTransformMultiTest` | One image as Color and as Data |
| `CompareAlphaCoverage`, `AlphaBlendModeTest` | Edges of cut-outs |

## What to report

Device, system, browser, the `GPU` line, the measured strips for A and B, the upload counts, both Benchmark reports, and the step at which anything differed.

If all passes, the three commits listed in the README can go into a batch together. If block formats fail and plain images pass, `fb1d6c88` can go alone, but then take `49d34643` out: its two sentences become partly true again.
