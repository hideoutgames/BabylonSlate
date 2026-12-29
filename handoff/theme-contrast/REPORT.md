# Haptic White contrast: focus ring, selection and status text

Branch `agent/white-theme-contrast-s7b3`, cut from `origin/main` at `dc5cba80f3be5f03bc9b0b51ef35d3dd5ca440f8`. Nothing here is merged, and no pull request is open: the change waits for the owner's approval of the look.

## Result

- Every in-scope pair that a Haptic White colour value decides now meets its minimum: 90 pairs, 85 below the minimum before, 0 after.
- Five values of Haptic White changed. Haptic Dark, the other themes, `tokens.css`, every component, size, weight and spacing are untouched.
- Haptic Dark's 9 pictures before and after are equal pixel for pixel.
- Three kinds of in-scope pair are not decided by a value I could change within the task, and are left unbuilt with options below: the neutral fill of a selected row and a selected tab, focus rings that a component draws only at reduced opacity, and two hover fills.

## Values changed

All in `HAPTIC_WHITE_COLORS` in `apps/editor/src/lib/editor-themes.ts`.

| Token | Name in Style | Old | New | Moved toward black by |
| --- | --- | --- | --- | ---: |
| `ring` | Focus Ring | `#ff8000` | `#ad5700` | 32% |
| `selection` | Selection | `#ff8000` | `#ad5700` | 32% |
| `graph-state-selected` | Selected State | `#ff8000` | `#ad5700` | 32% |
| `destructive` | Destructive | `#d93036` | `#a7252a` | 23% |
| `warning` | Warning | `#b7791f` | `#845716` | 28% |

Each new value is the old one mixed toward black in whole percent steps until its pairs pass, the method this file already uses for code and pin colours. That keeps the hue (orange 30 degrees, red 358 degrees, amber 35 degrees in HSL, each within half a degree of before) and full saturation, and changes lightness only.

- `ring` needs 32% because a focused document tab draws its line inside the active tab's fill (`--chrome-tab-active`, `#c8c8c8` in Haptic White). Without that pair it would need 23% (`#c46300`).
- `selection` and `graph-state-selected` need 23% on their own pairs. They take the ring's value so that the theme keeps one orange for focus and selection, as it has today and as the theming reference describes it. Splitting them is a choice for the owner (below).
- `destructive` is decided by a badge's 20% tint on a card (4.54 after). `warning` is decided by a badge's or banner's 15% tint on a card (4.51 after).

## How the ratios are computed

WCAG contrast ratio of the two colours a pixel pair ends up with. A colour drawn at reduced opacity, or as a `color-mix` with `transparent`, is first laid over the opaque surface under it, channel by channel in sRGB as the browser does. Minimums: 3 for a line, mark or icon, 4.5 for text. A focused control's line is held against both the control's own fill and the surface around the control.

The tables below come from the theme's values (`scripts/table.mjs`). The pictures were then measured from their own pixels (`scripts/capture.mjs`). Every measured ratio equals the computed one, except the Output Log's tinted rows, which differ in the second decimal because the browser rounds a tint slightly differently: the warning row 3.18 measured against 3.21 computed before and 5.36 against 5.37 after, the error row 6.19 against 6.20 after.

## Pairs, before and after

### Focus line, `ring` #ff8000 to #ad5700

| Pair | Minimum | Before | After |
| --- | ---: | ---: | ---: |
| on `popover` (menus, dialogs, floating tools) | 3 | 2.52 | 5.07 |
| on `sidebar` (panels: tree and list rows, Output Log, Compiler Results) | 3 | 2.41 | 4.86 |
| on `panel-header` (dock tab strips) | 3 | 2.41 | 4.86 |
| on `graph-node` (graph nodes, the fill under a node's badge) | 3 | 2.41 | 4.86 |
| on `muted` (muted fills) | 3 | 2.27 | 4.57 |
| on `card` (cards, alerts, toasts) | 3 | 2.23 | 4.49 |
| on `control` (inputs and outline buttons) | 3 | 2.21 | 4.45 |
| on `graph-canvas` (the graph canvas) | 3 | 2.13 | 4.29 |
| on `accent` (a hovered or selected row, a hovered button) | 3 | 2.02 | 4.06 |
| on `background` (the frame: toolbar, document tabs, status bar) | 3 | 1.94 | 3.92 |
| on `secondary` (secondary buttons, a pressed tool's chip) | 3 | 1.87 | 3.77 |
| on the active document tab's fill (`--chrome-tab-active`) | 3 | 1.51 | 3.03 |

Range before 1.51 to 2.52, after 3.03 to 5.07; 12 of 12 below the minimum before, 0 after.

### Selection mark, `selection` #ff8000 to #ad5700

| Pair | Minimum | Before | After |
| --- | ---: | ---: | ---: |
| on `popover` (menus, dialogs, floating tools) | 3 | 2.52 | 5.07 |
| on `sidebar` (panels: tree and list rows, Output Log, Compiler Results) | 3 | 2.41 | 4.86 |
| on `panel-header` (dock tab strips) | 3 | 2.41 | 4.86 |
| on `graph-node` (graph nodes, the fill under a node's badge) | 3 | 2.41 | 4.86 |
| on `muted` (muted fills) | 3 | 2.27 | 4.57 |
| on `card` (cards, alerts, toasts) | 3 | 2.23 | 4.49 |
| on `control` (inputs and outline buttons) | 3 | 2.21 | 4.45 |
| on `graph-canvas` (the graph canvas) | 3 | 2.13 | 4.29 |
| on `accent` (a hovered or selected row, a hovered button) | 3 | 2.02 | 4.06 |
| on `background` (the frame: toolbar, document tabs, status bar) | 3 | 1.94 | 3.92 |
| on `secondary` (secondary buttons, a pressed tool's chip) | 3 | 1.87 | 3.77 |
| a selected tile's line on the tile's own fill (9% tint) on `popover` | 3 | 2.32 | 4.50 |
| a selected tile's line on the tile's own fill (9% tint) on `sidebar` | 3 | 2.22 | 4.30 |
| a selected tile's line on the tile's own fill (9% tint) on `card` | 3 | 2.07 | 4.00 |
| a pressed toolbar button's icon on its 20% tint on `sidebar` | 3 | 2.02 | 3.69 |

Range before 1.87 to 2.52, after 3.69 to 5.07; 15 of 15 below the minimum before, 0 after.

### Selection mark in graphs and tile tools, `graph-state-selected` #ff8000 to #ad5700

| Pair | Minimum | Before | After |
| --- | ---: | ---: | ---: |
| on `popover` (menus, dialogs, floating tools) | 3 | 2.52 | 5.07 |
| on `sidebar` (panels: tree and list rows, Output Log, Compiler Results) | 3 | 2.41 | 4.86 |
| on `panel-header` (dock tab strips) | 3 | 2.41 | 4.86 |
| on `graph-node` (graph nodes, the fill under a node's badge) | 3 | 2.41 | 4.86 |
| on `muted` (muted fills) | 3 | 2.27 | 4.57 |
| on `card` (cards, alerts, toasts) | 3 | 2.23 | 4.49 |
| on `control` (inputs and outline buttons) | 3 | 2.21 | 4.45 |
| on `graph-canvas` (the graph canvas) | 3 | 2.13 | 4.29 |
| on `accent` (a hovered or selected row, a hovered button) | 3 | 2.02 | 4.06 |
| on `background` (the frame: toolbar, document tabs, status bar) | 3 | 1.94 | 3.92 |
| on `secondary` (secondary buttons, a pressed tool's chip) | 3 | 1.87 | 3.77 |
| a picked autotile's line on its 20% tint on `sidebar` | 3 | 2.02 | 3.69 |

Range before 1.87 to 2.52, after 3.69 to 5.07; 12 of 12 below the minimum before, 0 after.

### Error text, `destructive` #d93036 to #a7252a

| Pair | Minimum | Before | After |
| --- | ---: | ---: | ---: |
| on `popover` (menus, dialogs, floating tools) | 4.5 | 4.74 | 7.14 |
| on `sidebar` (panels: tree and list rows, Output Log, Compiler Results) | 4.5 | 4.55 | 6.84 |
| on `panel-header` (dock tab strips) | 4.5 | 4.55 | 6.84 |
| on `graph-node` (graph nodes, the fill under a node's badge) | 4.5 | 4.55 | 6.84 |
| on `muted` (muted fills) | 4.5 | 4.28 | 6.43 |
| on `card` (cards, alerts, toasts) | 4.5 | 4.20 | 6.32 |
| on `control` (inputs and outline buttons) | 4.5 | 4.16 | 6.27 |
| on `graph-canvas` (the graph canvas) | 4.5 | 4.02 | 6.04 |
| on `accent` (a hovered or selected row, a hovered button) | 4.5 | 3.80 | 5.72 |
| on `background` (the frame: toolbar, document tabs, status bar) | 4.5 | 3.66 | 5.51 |
| on `secondary` (secondary buttons, a pressed tool's chip) | 4.5 | 3.53 | 5.31 |
| on its 6% tint on `popover` (Output Log row) | 4.5 | 4.36 | 6.48 |
| on its 6% tint on `sidebar` (Output Log row) | 4.5 | 4.17 | 6.20 |
| on its 6% tint on `card` (Output Log row) | 4.5 | 3.85 | 5.76 |
| on its 10% tint on `popover` (Output Log row hovered, console and trace log rows, diff cell) | 4.5 | 4.08 | 6.04 |
| on its 10% tint on `sidebar` (Output Log row hovered, console and trace log rows, diff cell) | 4.5 | 3.93 | 5.82 |
| on its 10% tint on `card` (Output Log row hovered, console and trace log rows, diff cell) | 4.5 | 3.65 | 5.40 |
| on its 12% tint on `popover` (context menu item hovered) | 4.5 | 3.96 | 5.84 |
| on its 12% tint on `sidebar` (context menu item hovered) | 4.5 | 3.82 | 5.59 |
| on its 12% tint on `card` (context menu item hovered) | 4.5 | 3.54 | 5.22 |
| on its 14% tint on `popover` (sign-in notice) | 4.5 | 3.85 | 5.63 |
| on its 14% tint on `sidebar` (sign-in notice) | 4.5 | 3.70 | 5.41 |
| on its 14% tint on `card` (sign-in notice) | 4.5 | 3.44 | 5.02 |
| on its 20% tint on `popover` (badge, menu item focused) | 4.5 | 3.51 | 5.06 |
| on its 20% tint on `sidebar` (badge, menu item focused) | 4.5 | 3.38 | 4.86 |
| on its 20% tint on `card` (badge, menu item focused) | 4.5 | 3.14 | 4.54 |
| an alert's description (the colour at 90%) on `card` | 4.5 | 3.79 | 5.38 |

Range before 3.14 to 4.74, after 4.54 to 7.14; 23 of 27 below the minimum before, 0 after.

### Warning text, `warning` #b7791f to #845716

| Pair | Minimum | Before | After |
| --- | ---: | ---: | ---: |
| on `popover` (menus, dialogs, floating tools) | 4.5 | 3.64 | 6.26 |
| on `sidebar` (panels: tree and list rows, Output Log, Compiler Results) | 4.5 | 3.49 | 6.00 |
| on `panel-header` (dock tab strips) | 4.5 | 3.49 | 6.00 |
| on `graph-node` (graph nodes, the fill under a node's badge) | 4.5 | 3.49 | 6.00 |
| on `muted` (muted fills) | 4.5 | 3.28 | 5.64 |
| on `card` (cards, alerts, toasts) | 4.5 | 3.22 | 5.54 |
| on `control` (inputs and outline buttons) | 4.5 | 3.19 | 5.49 |
| on `graph-canvas` (the graph canvas) | 4.5 | 3.08 | 5.30 |
| on `accent` (a hovered or selected row, a hovered button) | 4.5 | 2.92 | 5.01 |
| on `background` (the frame: toolbar, document tabs, status bar) | 4.5 | 2.81 | 4.83 |
| on `secondary` (secondary buttons, a pressed tool's chip) | 4.5 | 2.71 | 4.65 |
| on its 8% tint on `popover` (Output Log row) | 4.5 | 3.33 | 5.60 |
| on its 8% tint on `sidebar` (Output Log row) | 4.5 | 3.21 | 5.37 |
| on its 8% tint on `card` (Output Log row) | 4.5 | 2.96 | 4.98 |
| on its 10% tint on `popover` (console and trace log rows) | 4.5 | 3.27 | 5.42 |
| on its 10% tint on `sidebar` (console and trace log rows) | 4.5 | 3.13 | 5.22 |
| on its 10% tint on `card` (console and trace log rows) | 4.5 | 2.91 | 4.85 |
| on its 12% tint on `popover` (Output Log row hovered) | 4.5 | 3.19 | 5.27 |
| on its 12% tint on `sidebar` (Output Log row hovered) | 4.5 | 3.07 | 5.05 |
| on its 12% tint on `card` (Output Log row hovered) | 4.5 | 2.86 | 4.72 |
| on its 15% tint on `popover` (badge, Material preview banner) | 4.5 | 3.08 | 5.05 |
| on its 15% tint on `sidebar` (badge, Material preview banner) | 4.5 | 2.97 | 4.86 |
| on its 15% tint on `card` (badge, Material preview banner) | 4.5 | 2.76 | 4.51 |

Range before 2.71 to 3.64, after 4.51 to 6.26; 23 of 23 below the minimum before, 0 after.

### Text on a selected row

| Pair | Minimum | Before | After |
| --- | ---: | ---: | ---: |
| text on a selected row (`foreground` on `accent`) | 4.5 | 13.65 | 13.65 |

Range before 13.65 to 13.65, after 13.65 to 13.65; 0 of 1 below the minimum before, 0 after.

All pairs: 90; below the minimum before 85, after 0.

## Measured from the pictures

Read from the pixels of each 1280 by 720 picture taken at a device scale of 2. The mark is a pixel of the line or fill, or the text colour the page reports; the surface is a pixel beside it.

| View | Pair | Minimum | Before | After |
| --- | --- | ---: | ---: | ---: |
| Focused button (Import, on the frame) | Focus line on the frame | 3 | 1.94 | 3.92 |
| | Focus line on the button's fill | 3 | 2.21 | 4.45 |
| Focused text field (search, on the frame) | Focus line on the frame | 3 | 1.94 | 3.92 |
| | Focus line on the field's fill | 3 | 2.21 | 4.45 |
| Tree row with keyboard focus | Focus line on the panel | 3 | 2.41 | 4.86 |
| | Focus line on the selected row's fill | 3 | 2.02 | 4.06 |
| Selected tile | Selection line on the panel | 3 | 2.41 | 4.86 |
| | Selection line on the tile's own fill | 3 | 2.22 | 4.30 |
| Selected text in a field | Text selection on the field's fill | 3 | 4.80 | 4.80 |
| | Selected text on the selection | 4.5 | 5.47 | 5.47 |
| Field with a validation error | Error text on the dialog | 4.5 | 4.74 | 7.14 |
| | The invalid field's own text on its fill | 4.5 | 4.16 | 6.27 |
| | The invalid field's line on the dialog | 3 | 4.74 | 7.14 |
| Selected row in the Outliner | Selected row's fill on the panel | 3 | 1.20 | 1.20 |
| | Row text on the selected row | 4.5 | 13.65 | 13.65 |
| | Chosen viewport tool's icon on its chip | 3 | 1.87 | 3.77 |
| Output Log | Error text on its row | 4.5 | 4.17 | 6.19 |
| | Warning text on its row | 4.5 | 3.18 | 5.36 |
| Compiler Results | Error count on the panel | 4.5 | 4.55 | 6.84 |
| | Warning count on the panel | 4.5 | 3.49 | 6.00 |
| | Error count in the status bar, on the frame | 4.5 | 3.66 | 5.51 |
| | Node error count on its badge | 4.5 | 3.38 | 4.86 |

Two rows are unchanged on purpose. The selected row's fill is `accent`, which is out of reach of this task (see Left out). The text selection is the browser's own colour, not a theme colour, and it passes in Chromium.

## Where the numbers differ from the accessibility pass

- Focus ring and selection: the pass gave 1.9 to 2.5. On the theme's surfaces I get 1.87 to 2.52, the same. The pass did not list the active document tab's fill, where the focus line was at 1.51.
- Warning text: the pass gave 2.7 to 3.6. I get 2.71 to 3.64 on the surfaces, the same.
- Error text: the pass gave 3.5 to 4.3. I get 3.53 to 4.74 on the surfaces: it already passed on `popover` (4.74) and on `sidebar`, `panel-header` and `graph-node` (4.55). On its own tints it was lower than the pass's range, down to 3.14 (a badge's 20% tint on a card).
- The Compilation Error badge in the toolbar is not red: the toolbar's own rule gives it the toolbar's text colour and a clear fill. So no status text lies on a tint on the frame, and none is counted there.
- Pins, wires and Haptic Dark were not measured, as they are out of scope.

## What else moves, because the tokens are shared

Stated so that nothing surprises in review. Nothing here was restyled; these places read the same five tokens in Haptic White.

- `ring`: every focus indicator, its 25% and 50% halos, the drop target outline and insertion lines of a tree, the Color Picker's chosen swatch, and the Homepage's update progress bar.
- `selection`: selected tiles and graph nodes, pressed viewport and graph tools, the Timeline playhead and keyed diamonds, the Curve Editor's marquee, the selected project and template cards of the Homepage, and the run flash on a wire while debugging. A wire keeps its own pin colour; only the flash and the selected highlight are darker. Pin tokens are unchanged.
- `graph-state-selected`: selected states, transitions and wires in graphs, selected curve keys, Blend Space samples, Sprite Animation frames, and the Tileset and Autotile marks. Its label text (frame colour on the mark) goes from 1.94 to 3.92.
- `destructive`: the X axis colour (`--axis-x`), solid destructive buttons (white text on them 4.74 to 7.14), invalid field lines, error outlines in graphs, record and stop marks, destructive menu items.
- `warning`: the status bar's unsaved dot, the previewed node's ring and banner, warning badges, the History working marker, the code editor's warning underline.

A custom theme that someone forked from Haptic White before this change keeps the old values where it stored them (it stores what differs from Haptic Dark, so its red and amber stay, and its orange follows Haptic Dark's). No migration was added, as Haptic is not released.

## Places that write these colours without the tokens

Found by searching the tracked files for the old values in hex and rgb form.

| Place | Value | What it is | Changed |
| --- | --- | --- | --- |
| `apps/editor/src/lib/tilemap-paint-renderer.ts`, `SELECTION_STROKE` | `#ff8000` | The Tilemap editor's selection outline, drawn on its paint canvas in every theme | No. Not one of the in-scope pairs; it is drawn over tile art, and changing it changes Haptic Dark too. On the bare canvas of Haptic White it is 1.94. |
| `packages/render/src/selection-style.ts`, `SELECTION_COLOR` | `#ff8000` | The viewport's selection outline, in the 3D scene, the same in every theme | No. Not a theme surface. |
| `apps/editor/src/lib/tilemap-paint-renderer.ts`, `CUT_OFF_FILL` | Haptic Dark's red as `oklch` | Tint over cells a placement would cut off | No. Not a Haptic White value. |
| `packages/ui/src/styles/tokens.css`, `:root` and `.dark` | `#ff8000` and its `oklch` form | The token defaults; Haptic Dark reads `.dark` | No. Haptic Dark must not change. |
| `.agents/reference/architecture/theming.md` | `#ff8000` in prose | The pressed tool's colour | Yes, in the same commit. |

`#d93036` and `#b7791f` were written nowhere but in the theme table. Other hits for `#ff8000` are palette sample data in tests and docs, unrelated to the theme.

## Left out, and why

| Pair | Before | After |
| --- | ---: | ---: |
| Selected row's fill (`accent`) on `sidebar` | 1.20 | 1.20 |
| Highlighted menu item's fill (`accent`) on `popover` | 1.25 | 1.25 |
| Selected dock tab's fill (`accent`) on `panel-header` | 1.20 | 1.20 |
| Active document tab's fill (`--chrome-tab-active`) on `background` | 1.29 | 1.29 |
| Focus halo, `ring` at 25%, on `background` | 1.20 | 1.37 |
| Focus halo, `ring` at 25%, on `sidebar` | 1.25 | 1.41 |
| Focus ring drawn only at 40% (slider thumb) on `sidebar` | 1.44 | 1.77 |
| Focus ring drawn only at 50% (curve keys, gradient stops, scroll areas) on `sidebar` | 1.58 | 2.06 |
| Focus ring drawn only at 60% (inline rename) on `sidebar` | 1.73 | 2.44 |
| Node error badge hovered: error text on its 30% tint on `graph-node` | 2.88 | 4.06 |
| Material preview banner's button hovered: warning text on 20% over 15% tint on `sidebar` | 2.45 | 3.73 |
| `trace-selected` on `sidebar` | 2.90 | 2.90 |
| White text on a solid destructive button | 4.74 | 7.14 |
| Autotile marquee label (`background` text on `graph-state-selected`) | 1.94 | 3.92 |

The last two rows are side effects of the shared tokens, shown for reference only.

1. **A selected row's fill and a selected tab's fill.** A selected row (Outliner, trees, lists, menus) and the selected dock tab are filled with `accent`, the hover colour; the active document tab with `--chrome-tab-active`, a mix made in `tokens.css`. Against their panels these are 1.20 to 1.29. Reaching 3 with `accent` alone needs about `#919191`, which would turn every hover in the theme mid grey and drop muted text on it to 1.72. `--chrome-tab-active` is not a theme colour at all. Both need a decision, so nothing was built. Text on a selected row is fine: 13.65.
2. **Focus rings drawn only at reduced opacity.** Curve keys, gradient stops, scroll areas (50%), the slider thumb (40%) and inline rename (60%) draw the ring without a full-colour line. No orange reaches 3 that way: at 50% the colour would have to be `#422100`, and at 40% even black gives 2.83. The fix is the opacity in those components, which also changes Haptic Dark. The 25% halo around buttons and fields is decoration beside a full-colour line, which passes.
3. **Two hover fills.** A hovered node error badge (30% tint) has its text at 4.06 after, from 2.88. The hovered **Stop Previewing** button in the Material preview banner (a 20% tint over the banner's 15%) is at 3.73 after, from 2.45. Reaching 4.5 there needs `destructive` 30% toward black (`#982226`) and `warning` 40% (`#6e4913`, a brown), which I judged past "just enough". Every other hover fill passes.
4. **The browser's text selection.** Not a theme colour. In Chromium it passes in Haptic White (4.80, white text on it 5.47). Safari and other systems use their own colours. In Haptic Dark the same default is 1.67 on the field, which is out of scope and noted only because the picture shows it.
5. **`trace-selected`** (`#e8740c`, 2.90 on a panel): a chart colour in the Status group, not one of the listed marks.
6. **Out of scope by the decision:** Haptic Dark, pins, wires, muted text, control borders. Not changed, and no test was added for them.

## For the owner to choose

1. **The look.** Approve the five values from the sheets, or ask for another balance. If the red or amber reads too dark, the alternative is not a lighter value (it would fail on badges) but lighter tints in the Badge and banner for light themes, which is a component change.
2. **One orange or two.** Built: one orange, `#ad5700`, for focus and selection. Alternative: keep the focus ring at `#ad5700` and give `selection` and `graph-state-selected` their own minimum, `#c46300` (3.04 on the darkest surface it meets). Lighter, but two oranges side by side where a selected tile is also focused.
3. **Selected rows and tabs** (item 1 above). Options: leave them as they are; give selected rows and tabs their own colour, separate from hover (a new theme colour and a component change in both themes, which can keep Haptic Dark's look by giving it today's value); or mark selection with the selection orange. I recommend the second.
4. **Reduced-opacity focus rings** (item 2). Options: leave them; or draw those rings at full colour in the components, which changes Haptic Dark's look there too.
5. **The two hover fills** (item 3). Options: leave them at 4.06 and 3.73; darken the red and amber further as stated; or change those two hover fills in the components.
6. **The Tilemap selection outline** (`#ff8000` in script). Option: read `--selection`, so it follows the theme.

## Haptic Dark

The same 9 views were captured in Haptic Dark on `origin/main` and on the branch. `scripts/compare.mjs` compares each pair of pictures pixel by pixel: all 9 are equal, with no differing pixel. Two runs of one revision are also equal, so the comparison is meaningful.

## Pictures and sheets

- `pictures/before/haptic-white/`, `pictures/after/haptic-white/`: 9 pictures each, 2560 by 1440 pixels (1280 by 720 at a device scale of 2), with `measures.json`.
- `pictures/before/haptic-dark/`, `pictures/after/haptic-dark/`: the same 9 views.
- `sheets/`: one sheet per view for Haptic White. Each shows the same part of the before and after picture side by side, pixel for pixel, with plain text labels and the measured ratios under each. A sheet only arranges the captures; a script builds it (`scripts/sheets.mjs`).
- `scripts/`: `capture.mjs` (drives the running editor and measures), `sheets.mjs`, `compare.mjs`, `table.mjs` (the tables above), `png.mjs` (reads pixels).

Views: `focused-button`, `focused-field`, `tree-row-focus`, `outliner-selected-row`, `selected-tile`, `selected-text`, `output-log`, `compiler-results`, `field-validation-error`.

Before is `origin/main` (`dc5cba80`), after is the branch (`2b723578`); each ran its own dev server, and the script made a new project in a fresh browser profile for each run. Notes on state:

- The focused button is **Import**, reached with Tab. Keyboard focus opens its tooltip, whose shadow falls on the button, so the script closes the tooltip with Escape; the focus stays.
- An arrow key in a tree moves the selection with the focus, so the focused tree row is also the selected one.
- The Output Log lines are real lines of the editor: the script adds two empty asset files and asks for a rescan, and the editor reports each as unreadable. The Output Log reads a line's severity from its wording, so the file named `Low Memory Warning` gives the warning line.
- Compiler Results shows a Float wired into a Bool pin (one error) and an Assert Equal with nothing wired (two warnings).
- The validation error is **New Asset**, **Class**, with a name the folder already has.

To take the pictures again, with the editor's dev server running:

```bash
node handoff/theme-contrast/scripts/capture.mjs http://localhost:5173 out/after/haptic-white haptic-white
```

```bash
node handoff/theme-contrast/scripts/capture.mjs http://localhost:5173 out/after/haptic-dark default
```

## Commits

| Commit | What |
| --- | --- |
| `2b7235781e08a519bf6d359a9d19e8f058f425e2` | The five Haptic White values, the guard test in `apps/editor/src/lib/editor-themes.test.ts`, and the theming reference. |
| The handoff-only commit after it | This folder. Not for merging. |

`docs/editor/settings.md` states no colour and no contrast rule, so it did not change. `.agents/reference/architecture/theming.md` did: it said no automated contrast test exists and named `#ff8000` as the pressed tool's colour; it now states the rule the test holds and what it does not hold.

## Tests

One new test case, in the theme's existing test file: "gives Haptic White's focus ring, selection marks and status text their minimum contrast on what they are drawn on". It builds the 90 pairs listed above from the theme's values and the active tab's mix read from `tokens.css`, and expects each ratio to reach its minimum.

- It failed first: on today's values it stopped at the first pair, the ring on `popover` at 2.52 against 3. In all, 85 of its 90 pairs were below their minimum.
- Local time: 2 ms passing (6 ms on the failing run). The whole file, 12 tests, runs in under a second.
- The contrast helpers of the file's existing readability test moved to the top of the file so both tests share them; that test is otherwise unchanged and passes.
- No test was added for anything out of scope.

## Checks

All on `2b723578`, with a clean working tree.

| Check | Result |
| --- | --- |
| Unit tests: `editor-themes.test.ts`, the three test files that use the themes (`brand-wordmark.test.tsx`, `theme-context.accessibility.test.tsx`, `homepage-theme-settings.test.tsx`), `apps/player/package-side-effects.test.ts`, `apps/editor/src/services/edit-gesture-boundaries.test.ts` | 6 files, 71 tests, all passed |
| Tests and specs that mention an old colour value | None reads a Haptic White value; the hits are palette samples, the viewport outline and the Tilemap stroke, all unchanged |
| Editor type check (`apps/editor`, its four programs: app, test, node, e2e) | All four passed |
| ESLint on the two changed source files | No problems |
| Node tooling tests (dot separators, CSS `:has` policy, conflict markers, public hygiene, workflow runners, dependency versions) | 22 tests, 22 passed |
| `scripts/check-public-hygiene.mjs` | No violations |
| Browser specs `e2e/application-theme.spec.ts` and `e2e/documentation.spec.ts` (the two that concern themes) | 5 tests, 5 passed |
| The theming reference (prose) | Diff read; no link changed |

The browser specs ran through the project's Playwright with the Chromium already on the machine, one revision older than the one that Playwright version asks for; nothing was downloaded. `e2e/p8-trace.spec.ts` mentions the selection orange but reads `trace-selected`, which did not change, so it was not run. No unfiltered suite, no `pnpm verify` and no workspace-wide type check was run. CI has not run on this branch.

## Not tested

- Real displays, and how the darker orange, red and amber look on them. The pictures come from headless Chromium on Linux with software rendering.
- Safari and WebKit, iPad and iPhone, Firefox, the desktop app, and each system's own text selection colour.
- The touch layout and the phone layout.
- Hover and pressed states in pictures; they are computed in the tables only.
- The Homepage, dialogs other than New Asset, the Timeline, Curve Editor and Tileset tools in Haptic White: their pairs are computed from the same tokens, not pictured.
- Colour vision deficiency.
- Custom themes forked from Haptic White.

## Rules and skills used

Read in full: `AGENTS.md`, the workflow, public repository, documentation, text separator, no AI artwork and asking the user rules, the component catalog's rules, the theming reference and the testing reference. Skills used: **writing-tests** (the guard test), **editor-ui-components** and **shadcn** (to read how the primitives draw focus, invalid and status colours; no component changed). The babylonjs skill was not needed.
