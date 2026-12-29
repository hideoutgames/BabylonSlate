# Accessibility and keyboard: handoff

Never merge this folder or its commit. Take real work by its sha.

## What was asked

1. An accessibility and keyboard pass over the editor: names, labels, focus, keyboard paths, announcements, contrast. Fix what is clearly wrong, list what needs a decision.
2. A follow-up: remove three costs of the first pass on hot paths, and build the decisions that were taken (B1, B3, B5, B6, B7 and two smaller items).
3. Merge main and rerun the checks of every area touched.
4. Find out why `e2e/input-mode.spec.ts` ("a finger put down while the Scene has no input ...") failed once in CI on the sixth batch and passed on its retry, and make the spec say more when it fails.

## Merged

All of 1, 2 and 3 are on main at `dc5cba80f3be5f03bc9b0b51ef35d3dd5ca440f8`, accepted by the coordinator:

| Commit | What |
| --- | --- |
| `f437adcf` | A property row whose id has a space names its control |
| `9deec844` | A selected Content Browser tile says so |
| `5619631e` | Tree rows open their menu with the Menu key and Shift+F10 |
| `9ddcc38d` | Label hints show, and describe the control, when Tab reaches it |
| `3c1acbbf` | Focus goes to the next control when a key press removes the focused one (`apps/editor/src/lib/keep-keyboard-focus.ts`) |
| `64973421` | Names: asset, class, type and binding buttons, trees, graph nodes and links, document tabs |
| `5a26c44b`, `abe35008` | `e2e/keyboard-main-paths.spec.ts` |
| `58c03066`, `6b5b6d25`, `0f0f74c5` | The three costs: graph names, label hints, the focus listener |
| `1bf9f620`, `7962b9f6`, `9c41e5bf`, `cfc8d0ef` | Focus outline and menu key on graph nodes; Enter and Escape keep the focus in fields; one Tab stop per tile grid; particle preview names |
| `6f477c28` | The last commit of the follow-up |
| `a564d4cf` | `e2e/graph-wire-auto-pan.spec.ts` expects the wire's readable name |

## On the branch, not merged

Branch `agent/bugsweep-shell-q7m2`, on top of `dc5cba80`. Both change only `e2e/input-mode.spec.ts`, and the second needs the first.

| Commit | What | Accepted |
| --- | --- | --- |
| `4fc9e63838701092284e6aea3a2ecd98af1e8bea` | When the game does not answer a mode key, the error names the focus at the press and now, open dialogs, the canvas's state, the ticks before and after, and the last five game lines | Asked for, not yet reviewed |
| `d29becaa5a568d533ea7455d99ea2d2e16d1592b` | The same message says whether the Scene was still loading at the press | Not asked for, not yet reviewed |

The message covers `startLayersOnly` (key L) and also the key O press of the spec's third test, which waits the same way. It adds no wait and no retry. Checked with forced failures: focus moved to a toolbar button, and a key the game does not know. The first commit passed 45 of 45 (15 runs of the three tests, on 2 CPU cores). The second passed one run of the three tests, and one forced failure printed the load state.

## Open: the one CI failure of input-mode.spec.ts

**Not reproduced and not explained.** In CI, on `f40b70d4` (the sixth batch's head), the first key press after Play started got no answer in 30 s: no game line at all. The retry passed.

Local runs of that test, all passed:

| Tree | Plain | With 6 busy processes on 4 cores |
| --- | --- | --- |
| `dc5cba80` | 15 of 15 | 20 of 20 |
| `3a84cd5a` (main before the batch) | 15 of 15 | 20 of 20 |

Two more passed on `f40b70d4`. The coordinator separately reported 18 of 18 on the batch for the whole spec. These counts cannot exclude a failure rate of a few percent, on either tree.

What the review found, reading the batch's whole diff against `3a84cd5a`:

- **Nothing in it was seen to take the focus from the Play canvas or swallow a letter key.** The new page-wide listeners (`trackKeyboardFocus`, `keepKeyboardFocus`) are passive: they never stop or prevent an event. A watch starts only when the focus came by keyboard; on a canvas only Escape starts one, and a pointer press ends it. `useGridTabStop` stops arrow keys, Home and End only on its own tiles. The Play Blocked dialog moves the focus only when it closes. No `tabindex` or `inert` was added to Play's surface or its ancestors.
- `packages/input` and `runtime-tick-phases.ts` are unchanged. The runtime changes that touch who may run (`owner-admission.ts`, `scene-layers.ts`) differ only while a Scene is being left.
- **Focus probe**, 24 runs (12 per tree, half at 6 times CPU slowdown): the canvas takes the focus at tick 0, nothing moves it afterwards, and the key arrives there. All 24 were answered.
- **Load probe**, 6 runs on the merged tree (two each at 1, 4 and 10 times slowdown): all were answered.

**Leading idea, unproven.** By the code, while a Scene loads `OwnerAdmission.canTickScene()` is false and its actors do not run, so a key pressed then should be lost, not kept; that loss was not tried. The spec's `play()` waits for tick 30, not for the load. In five load probes the overlay's load ended by about tick 9 at the latest. In one, at 10 times slowdown, ticks 7 and 8 passed while it still said loading, so ticks can run ahead. Reaching tick 30 that way was never seen. The overlay's state can also lag behind the runtime's.

**Next step.** Merge the two commits. On the next failure read `Key down:` in the job log:

- `Scene loading: true`: the idea holds. Call `waitForPlayLoaded(page)` (`e2e/play.ts`) in the spec's `play()` before the tick wait.
- Focus on something else than `play-canvas`: a focus fault. The path printed names the element.
- Focus on the canvas and `Scene loading: false`: look between `packages/input/src/dom-input-capture.ts` and `resolveTickInput`.

The failed attempt's `error-context.md` was in that CI run's `browser-results-6` artifact, which is kept for 3 days. Neither session could download it. Its page snapshot marks the focused element with `[active]`.

## Waiting for the user: do not build before they answer

### B2: connecting two nodes by keyboard

Today there is no way to do it. Every other main path tried by keyboard worked. Options: (a) a Connect To command, recommended; (b) make each pin focusable, Enter to start and finish, which adds a Tab stop for every pin.

How (a) can be built, in `packages/graph-ui/src/graph-editor.tsx` (a design, not tried):

- Add a "Connect To" submenu to `graphItems`, which builds the node menu the Menu key and Shift+F10 already open. Leave it out when `readOnly`, and offer it for one selected node.
- First level: the node's own pins, by `pinLabel`. Second level: compatible pins on other nodes, by `canvasNodeTitle` and `pinLabel`, as the wires' names do (`graph-names.ts`). Use a searchable picker if the list is long.
- A pair is allowed when `isValidConnection` accepts it: it already covers direct links, converter nodes and host-resolved links. Make the link with `addEdge(source, sourceHandle, target, targetHandle)`, which handles those three cases, replaces a link where a pin takes one, and is what tapping two pins uses.
- Build the pairs when the submenu opens, not on every render. Graphs have hundreds of nodes.
- Canvases with `connectDraggedToNode` (the host builds the wire from node to node) go through `hostConnection` instead, and need one level only.
- After connecting, the focus should return to the node.
- Test: in `graph-editor-commands.test.tsx`, connect by keyboard, a refused pair is not listed, and a converted pair inserts its converter. Extend `e2e/keyboard-main-paths.spec.ts` with one connection.

### B4: links in the Tab order

Tab passes every link before the first node: 66 in `FT_ScriptSpinner`. Options: (a) links out of the Tab order, recommended together with B2; (b) nodes before links; (c) leave.

The two belong together: a focused link is the only way to delete one link by keyboard. "Break Links" in the node menu removes all links of the selection. So (a) needs a "Disconnect" submenu beside Connect To, listing the node's links by the names `nameCanvasEdges` gives them.

Building (a): the canvas passes `edgesFocusable={nodesFocusable}`; pass `false`. The `:focus-visible` rule for `.react-flow__edge` in `graph-editor.css` then has no use. For (b), React Flow draws links before nodes, so the order needs its own Tab handling; that was not looked into.

### Contrast of the two Haptic themes

Theme colours are the user's. Minimum: 4.5 for text, 3 for icons, lines and focus rings. 179 of 602 computed pairs are under it: 39 of 301 in Haptic Dark, 140 of 301 in Haptic White. Every pair is in `harness/contrast-measured.json` as theme, kind, token, surface, ratio, minimum. Every token was paired with every surface, so some pairs may not occur on screen. One computed run, repeated once with the same total.

Haptic White, `packages/ui/src/styles/tokens.css`, lowest to highest over the surfaces:

| Token | Ratio | Surfaces under |
| --- | --- | --- |
| Focus ring and selection | 1.87 to 2.52 | all 9 |
| Warning text | 2.71 to 3.64 | all 9 |
| Success text | 3.41 to 4.39 | 8, not popover |
| Error text | 3.53 to 4.28 | 6 |
| Muted text | 4.02 to 4.33 | background, secondary, accent |
| Muted text at 80% | 2.89 to 3.55 | all 9 |
| Muted text at 60% | 2.12 to 2.43 | all 9 |
| Text at 60% | 4.04 to 4.49 | all 9 |
| Badges: error, warning, success | 3.19 to 4.08, 2.44 to 3.08, 2.99 to 3.78 | all 4 tried |
| Input border, border | 1.06 to 1.43, 1.00 to 1.25 | all 9 |
| Pins on a node: particle, vector, float, int, color | 1.85, 2.26, 2.56, 2.72, 2.74 | node |
| Wires on the canvas: particle, vector, float, int, color, transform, quat | 1.63, 2.00, 2.26, 2.40, 2.42, 2.86, 2.98 | canvas |
| Asset icons on a card: visual effects, scene, component, material instance, model, font | 1.97, 2.04, 2.50, 2.67, 2.95, 2.99 | card |
| Brand red, brand amber | 2.61 to 2.82, 1.37 to 1.84 | 3, all 9 |
| Code comment, selected trace | 3.57, 2.68 | background, card |

Haptic Dark: muted text passes everywhere. At 80% it is 3.77 to 4.49 on 5 surfaces, at 60% 2.79 to 3.26 on all 9. Success text is 4.03 and 4.20 on secondary and accent. Success badge 4.09 to 4.47, error badge 4.38 and 4.43. Input border 1.01 to 1.46, border 1.05 to 1.28.

Options. No list of options for this was found in the earlier reports, so these three were written for this handoff and the user has not seen them in this form:

1. White's focus ring and selection, and its warning, error and success text only. Recommended: they carry meaning and are the worst text and focus cases.
2. Option 1, plus muted text, faded text (60% and 80%), badges, pins, wires and asset icons in both themes. Pin and icon colours are also how types are told apart, so they need the user's eye.
3. Leave the colours as they are.

Borders are left out of 1 and 2: raising them to 3 would change the look of every panel. To build 1, darken `--ring`, `--warning`, `--destructive` and `--success` in the light block, check what `--selection` follows, and rerun the contrast script.

## Measured numbers

| What | Before | After | Runs |
| --- | --- | --- | --- |
| Unnamed controls (audit of 105 views before, 103 after) | 119 | 3, since given a name and role | 1 each |
| References to nothing; labels where none is allowed | 6; 183 | 0; 0 | 1 each |
| Node titles computed over 10 drag frames, 500 nodes and 800 links | 21,000 | 10 | unit test |
| Listeners added, 100 hinted rows drawn again 10 times | 1,100 | 100 | unit test |
| Keydown handler, Class graph in front, median and max | 1.93, 2.58 ms | 0.07 to 0.08, 0.22 ms | 10 presses each |
| Keydown handler, scene in front, median and max | 1.88, 2.40 ms | 0.24, 0.36 ms | 10 presses each |
| One focus poll, Class graph, median and max | 0.07, 0.14 ms | 0.03, 0.04 ms | same presses |
| Focus polling after a key press | up to 30 s | 1 s | |

Last full checks, on `e4947982` (merged with `3a84cd5a`): 13,139 unit tests passed, 14 skipped; 284 browser tests in 106 spec files passed and 1 failed, fixed by `a564d4cf` (3 of 3 after). They were not repeated on `dc5cba80`.

## What failed on the way

- The first focus listener watched for up to 30 s over the whole document. It now reads the control's own dock panel and stops after 1 s.
- `graph-wire-auto-pan` was broken by the readable wire names and stayed unnoticed until all specs of the touched areas ran. After a change of names, search `e2e/` for `aria-label`.
- The test runner refuses `--retries` and `--workers` locally. Leave them out; retries are already 0.

## Limits

- No real screen reader, no Safari, no iPad keyboard. Chromium on Linux with the software renderer only.
- By keyboard only number, checkbox, select, asset and tag rows were edited: not text, colour, curve, gradient, flags or range rows.
- Not opened: Source Control and its diff, Landscape and Foliage modes, Packaging. The six ported themes have no contrast figures.
- A focused link that is off screen is not scrolled into view. The tile grid has no type-ahead.
- Seen and left: headings inside the Assets and Place Actors list boxes, a search field inside two menus, buttons inside option rows, Close buttons inside dock tabs, menus without a name of their own, truncated names shown in full only by `title`.

## Harness

From the repository root of a fresh checkout, after `pnpm install`. Check out the handoff branch, or copy `handoff/accessibility/harness/` over. If Playwright has no browser yet, install it as `.agents/reference/testing.md` says.

Contrast, with `pnpm dev` running in another terminal:

```sh
node handoff/accessibility/harness/run.mjs contrast
```

Audit (names, references, hover-only text, axe-core). It needs `tools.js`, which is not committed because it is third-party code. Build it outside the repository:

```sh
H="$PWD/handoff/accessibility/harness"; D="$(mktemp -d)"
cp "$H/tools-entry.js" "$D" && cd "$D" && npm init -y && npm i axe-core dom-accessibility-api esbuild
npx esbuild tools-entry.js --bundle --format=iife --outfile="$H/tools.js"; cd -
node handoff/accessibility/harness/run.mjs audit   # the Homepage
node handoff/accessibility/harness/run.mjs open    # a window: open any page, then run `await __aud()` in its console
```

Focus and load probes around the start of Play, which write an extra spec that must not be committed:

```sh
node handoff/accessibility/harness/make-play-probes.mjs
pnpm test:e2e e2e/input-mode-probes.spec.ts --project desktop-chrome --trace off
rm e2e/input-mode-probes.spec.ts
```

Repeats of the failing test:

```sh
pnpm test:e2e e2e/input-mode.spec.ts --project desktop-chrome -g "finger put down" --repeat-each 15 --trace off
```

Ran here: `contrast`, `audit` and the probes. `open` was not run, as the container has no display.

The audit and contrast scripts do not depend on the renderer. The input-mode spec and the probes made from it force the software renderer through `SOFTWARE_GL_ARGS` (`e2e/software-gl.ts`), and this spec does not read `HAPTIC_RENDER_NATIVE_GPU`. To use the Mac's GPU, wrap its `test.use({ launchOptions: ... })` line in the condition other specs use, for example `e2e/scene-layer-spawn.spec.ts`, and set `HAPTIC_RENDER_NATIVE_GPU=1`. CI uses the software renderer, so keep that for reproducing the CI failure.
