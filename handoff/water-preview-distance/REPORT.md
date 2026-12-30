# The Water preview's distance

Branch `agent/water-preview-distance-s9e4`, cut from `cd8d16c967`. The change is `5e6758db51`; only this file came after it.

**The preview opens exactly as before, and the code now says so.** `stageWaterPreview` sets the target first and then a radius of 8 m; the 28 m is gone. The camera was read before and after the change: radius 800 units (8.00 m), both angles, both limits, position and view matrix are identical to the last digit. The zoom limits stay at 8 m and 80 m.

## Test

`water-preview.test.ts` asserts the radius of 8 m from two starting places, about 20 ms each. Seen to fail with:

| Code | Radius read |
| --- | --- |
| Old order, 8 m | 4012 |
| Old order, 28 m | 4012 |
| New order, 12 m | 1200 |

The second starting place, 40 m away, is what catches the old order. From where the preview really starts, the lower limit of 8 m turns every radius of the old order into 800, so asserting it there alone would prove nothing about the order.

## Pages

No page under `docs/` or `.agents/reference/` gives the preview's distance, so none changed.

## Checks

- Unit tests: 73 passed, among them both preview tests of the render package, the editor's `water-preview.test.tsx` and `water-panels.test.tsx`, and the three always-run files.
- Browser: `water-style-editor`, 1 passed, in Chromium 159, older than the version the repository pins. It covers the project's and the Scene's Water Style, not the preview's distance.
- Type check of `packages/render` and ESLint on the changed files pass. Tooling tests: 283 passed. Hygiene: no violations.
