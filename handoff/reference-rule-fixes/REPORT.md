# Fixes to the reference pages and the UI and renderer rule

Branch `agent/reference-rule-fixes-s9e1`, cut from `35c44bfaf9`. Checked at `b936b85085`; only this file came after it.

## Found, not fixed: the Water preview opens at 8 m, not 28 m

`stageWaterPreview` sets the camera's radius to 28 m and its target last. In Babylon, setting an orbit camera's target works its radius out again from the position it stood at, so 28 m is lost and the lower limit of 8 m holds. A new test measured 800 world units where the code asks for 2800. The panel had the same statements in the same order before they moved, so this is not new.

Options: set the target first, so the preview opens at 28 m as written (a visible change), or keep the view as it is and delete the radius line. The first is probably what was meant. The new test checks the target, the zoom limits and the sun, and leaves the radius out so that it does not hold the defect in place.

## Done

1. **Names only tests hold.** `vfs.md` now says `NativeHttp` and `createNativeHttp()` (null where the host has none). `render.md` gives the glyph's screen range as a formula without `screenPxRange`. The test's rule is unchanged.
2. **`architecture.md`.** The drawing rule now says what the lint holds: outside the render package the editor constructs nothing of Babylon's and calls none of its statics, but still sets and calls the objects it is handed. The comment in `eslint.config.js` says the same. `searchNodeTitle` is out of the list of registries built on first use.
3. **Dynamic imports.** `import("@babylonjs/...")` is an error in the same scope, as a string or a template, through `no-restricted-syntax`. A path built any other way is not seen. No editor source had one. `scripts/eslint-config.test.mjs` pins both forms, the exceptions for tests and `src/testing`, and that an inline `import { type X }` is allowed.
4. **Comments** in `water-preview.ts` and `viewport-probe.ts`.
5. **Tests in the render package:**

| Function | Test file | Time |
| --- | --- | --- |
| `stageWaterPreview` | `water-preview.test.ts` | 60 ms |
| `prewarmModelMaterial` | `model-material-prewarm.test.ts` | 65 ms |
| `placeColliderVisual` | `collider-visual.test.ts` | 12 ms |

## Checks

- All tooling tests: 283 passed.
- ESLint over `apps/editor/src`: 0 errors, 101 warnings.
- Type check of `packages/render`: passes.
- Unit tests: 77 passed in 8 files, the three always-run files and the editor's `water-preview.test.tsx` among them.
- No browser test ran: the only changes outside tests are comments, pages and lint rules.
