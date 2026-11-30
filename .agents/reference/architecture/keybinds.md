# Keybinds

Desktop keyboard shortcuts for Haptic editor commands: chord format, catalog, dispatch rules, display and storage.

## Product decisions

- Buttons and menus stay the primary (touch) affordance. Keybinds only add a desktop path; every command keeps a visible control.
- Shortcuts are shown as keycaps wherever the command appears and hidden in the touch layout (Compact Mode off).
- W/A/S/D fly the viewport camera, so viewport tools default to Q (Select) and 1 / 2 / 3, Space cycles Move → Rotate → Scale (`viewport.cycleTool`) and B (box) toggles Drag Select; settings warn when a tool is bound to W/A/S/D.
- Tilemap Paint tools take single letters (Move M, Select S, Brush B, Eraser E, Rect R, Bucket G, Stamp T, Picker I) because they act only with focus in a Tilemap's Paint window, which never shows a viewport: Bucket shares G with Toggle Snap Grid, Brush shares B with Toggle Drag Select, and S never meets the fly keys.

## Ownership

| Piece | Source |
| --- | --- |
| Chord parse / normalize / format / match, `aria-keyshortcuts` text | [`packages/editor-kit/src/keybinds.ts`](../../../packages/editor-kit/src/keybinds.ts) |
| `ShortcutKeys` keycap group (`Kbd` + Lucide modifier glyphs) | [`packages/editor-kit/src/shortcut-keys.tsx`](../../../packages/editor-kit/src/shortcut-keys.tsx) |
| Command catalog `EDITOR_COMMANDS` (ids, labels, categories, default chords, flags) and override helpers | [`apps/editor/src/lib/editor-keybinds.ts`](../../../apps/editor/src/lib/editor-keybinds.ts) |
| Dispatcher: `KeybindProvider`, `useKeybindCommand`, `useKeybindChord`, `useKeybindings` | [`apps/editor/src/context/keybind-context.tsx`](../../../apps/editor/src/context/keybind-context.tsx) |
| Chord → CodeMirror key name (`codeMirrorKey`), free of CodeMirror | [`apps/editor/src/lib/code-editor-keys.ts`](../../../apps/editor/src/lib/code-editor-keys.ts) |

The default chord table is the catalog itself; read `EDITOR_COMMANDS` rather than duplicating it.

## Chord format

- Canonical strings such as `Mod+Shift+Z`, `Alt+P`, `F2`, `Delete`. Modifier order: `Mod`, `Ctrl`, `Alt`, `Shift`.
- `Mod` is Command on Apple platforms and Control elsewhere; `Ctrl` is distinct only on Apple, and is Control on every platform (Show Completions defaults to `Ctrl+Space` because Command+Space is Spotlight). Recording on Windows or Linux stores Control as `Mod`, which acts the same there.
- Letters, digits and punctuation match the physical key (`event.code`), so Option/Shift do not change the bound key.
- A multi-step shortcut separates steps with one space (`Alt+Shift+P Alt+Shift+B`); `chordSteps` splits, `chordStartsWith` tests a prefix. No default uses one today; users can record one in Keybinds. Destructive defaults use a three-modifier chord instead (Project Browser, `Mod+Alt+Shift+B`, closes the project). `aria-keyshortcuts` cannot express a sequence, so `ariaKeyShortcuts` returns `undefined` for one; `chordHasCommandModifier` requires every step to have one.

## Adding a command

1. Add an entry to `EDITOR_COMMANDS` with Title Case label, category and `defaultChords`.
2. Set `allowInTextInput` only for commands that must fire inside text fields (today: Save All, Search Project, Engine Settings, Search Panel), `repeat` only for Undo/Redo, `blocksBrowserDefault` only where the browser action must always be suppressed (Save All).
3. Register the handler with `useKeybindCommand` next to the control that performs the same action, reusing its state and persistence path. Hidden or disabled controls must not register executable shortcuts.
4. Pass the command to the control (`IconActionButton` `shortcut`, `ActionFeedbackButton` `command`, `NestedMenu` item `shortcut`) so tooltips and menus show keycaps and set `aria-keyshortcuts`.
5. A category whose commands act only in one kind of document may share chords with categories that never act there: list the pair in `SEPARATE_CATEGORIES` so settings do not warn.

## Dispatch rules

- One window `keydown` listener; the newest enabled registration for the matched command runs and the event is `preventDefault`ed.
- A press that begins a runnable command's multi-step shortcut is swallowed and waits `KEY_SEQUENCE_TIMEOUT_MS` (1.5 s) for the next step; lone modifiers and key repeats keep it waiting, window blur drops it. A next step that continues nothing is dispatched as a fresh press. A command that cannot run (disabled, behind a modal) does not capture its first step.
- Skipped while Play runs, during IME composition, with three or more pointers down, and while a modal popup is open: `DialogContent` and modal `SheetContent` set `aria-modal` (Base UI does not), alert dialogs carry `role="alertdialog"`, and a popup in its exit animation (`data-closed`) no longer counts. A registration with `allowInModal` still runs (Search Project closes its own dialog); nonmodal popups (the Play console) never block. Save All's chord still suppresses the browser Save Page.
- Text fields and `SelectableText` keep native editing. Menus, listboxes, comboboxes and selects keep their own key navigation. A plain Space or Enter on a control those keys activate (buttons, links, inputs, checkboxes, switches, radios, tabs, menu items, options, sliders, tree items) stays the control's, so a shortcut bound to them never steals a focused control's activation.
- `scopeRef` limits a handler to a visible surface (the active viewport). `focusWithinRef` also requires focus inside it; Outliner and Content Browser use it so Delete, Duplicate and Rename act on the focused panel.
- Viewport fly keys ignore presses with Command, Control or Option so `Mod+S` never starts flying.
- Graph canvases (`GraphEditor`) own their node-menu keys instead of registering with the dispatcher, because `graph-ui` cannot import the app. `KeybindProvider` supplies `edit.copy`, `edit.paste`, `edit.duplicate`, `edit.delete`, `graph.breakLinks` (Alt+L), `graph.refreshNode` (Alt+Shift+R, **Refresh Node** on the selection; Mod+R and F5 reload the page), `graph.cutLinks` (Alt+X, switches to the Cut Links tool mode and, pressed again, back to the mode before it), `graph.format` (Alt+Shift+F, Format Graph), `graph.resetZoom` (Shift+0, Reset Graph Zoom: 100% about the view centre; Mod+0 stays the browser's and Electron's Actual Size), `graph.toggleBreakpoint` (F9), `graph.toggleBreakpointEnabled` (Mod+F9) and `graph.editBreakpoint` (Shift+F9) through `GraphKeybindsContext`, so Keybinds settings rebind graph keys and the node menu shows them; a graph outside the editor uses the defaults. Every node-menu item with a key acts on the whole selection, as its key does. A graph reacts only after its last pointer press or focus landed inside it (the arming survives host re-renders), never when hidden, read-only (the breakpoint keys and Reset Graph Zoom aside, `READ_ONLY_GRAPH_COMMANDS`: breakpoints and the view are not graph data, so they work during a Simulation, while the dispatcher is suspended) or targeted at a text field, menu, listbox or foreign dialog. A host's own menu items register their keys with the dispatcher, scoped to the canvas with `focusWithinRef`: the Class graph's **Rename Event** uses `edit.rename` (F2) on the one selected custom event, opening its inline rename in the node's header, and the Material graph's **Preview Node** uses `material.previewNode` (P) on the one selected node ([shader-graph](shader-graph.md#preview)). Protected nodes stay; a host that hides the toolbar's Copy and Paste has no keys for them, and `deleteKeyCode={null}` turns key deletion off. Format Graph lays out the whole graph whatever is selected (empty `selectedIds` to `formatGraphNodes` or the host's `formatLayout`; the toolbar button passes the selection), keeps the selection, commits one change, and does nothing where the button is hidden or disabled (`formatUnavailable`). Each key calls `preventDefault` only when the graph handled it; Duplicate always claims its chord while engaged so the browser's bookmark shortcut never opens.
- The code editor (`CodeBodyEditor`, CodeMirror) owns the **Code Editor** commands `code.complete` (Ctrl+Space), `code.acceptCompletion` (Enter) and `code.dismissCompletion` (Escape) the way graph canvases own theirs, since they act only with focus in it and the dispatcher skips text fields. It reads `useKeybindings()` (catalog defaults outside a `KeybindProvider`), turns every chord of each command into a CodeMirror key with `codeMirrorKey`, and holds that keymap in a `Compartment` reconfigured when the bindings change; an unassigned command binds no key. `autocompletion({ defaultKeymap: false })` keeps CodeMirror's own completion keys from also firing; the editor adds the list navigation keys (arrows, Page Up/Down, not rebindable). Accept and Dismiss decline when no list is open, so Enter inserts a line and Escape keeps its editing meaning; a Dismiss that closed a list stops propagation so an enclosing dialog stays open. Other editing keys, Undo and Redo included, are CodeMirror's own. Gaps: CodeMirror matches letters, digits and punctuation by the typed character and falls back to the physical key only with Control or Command held (or Option outside macOS), so Option-only letters on macOS and Shift-only digits or punctuation do not match; multi-step chords bind nothing there, because CodeMirror throws on every key press once a sequence's first step is also a single-key binding in any of the editor's keymaps.
- Tilemap Paint registers its tool commands (`tilemapPaint.<tool>`, through the same `changeTool` as its toolbar, so leaving Select places a waiting paste), `edit.cut`, `edit.copy`, `edit.paste`, `edit.delete` and `edit.selectAll` with `focusWithinRef` on its panel, and its focused canvas handles the Select tool's arrow keys (nudges, repeating while held), Escape and Enter itself and `preventDefault`s them, so the dispatcher never sees them and no command needs `repeat` ([tilemaps](tilemaps.md#selections)).
- Document navigation wraps through open documents including the pinned Content Browser, which cannot be closed. Close commands use the normal unsaved-change prompts.

## Display

- Tooltips show the label plus `ShortcutKeys`; visual keycaps are decorative, `aria-keyshortcuts` carries the semantics. Tilemap Paint's tool tooltips hide the keycaps in the touch layout (`pointer-coarse:hidden`) and keep `aria-keyshortcuts`.
- Dropdown and document menus hide keycaps in the touch layout; pointer-anchored menus hide them on touch-only devices (`hover: none`).

## Settings and storage

- Engine Settings → Editor → **Keybinds** lists commands by category; recording ignores lone modifiers and key repeats, Escape cancels, Tab leaves. So Escape, with or without modifiers, and plain Tab cannot be recorded: Dismiss Completion gets Escape back only through Reset to Default. Enter and Space record normally. The first chord is saved at once; another chord within `KEY_SEQUENCE_TIMEOUT_MS` replaces it with a two-step shortcut. Rows can be unassigned or reset; **Reset All** clears every override. Shared chords, and a chord that begins another command's multi-step shortcut, show a warning (`keybindConflicts`), except between categories that never act together (`SEPARATE_CATEGORIES`: Tilemap Paint against Viewport, Timeline and Content Browser, since one document shows at a time and a Tilemap has none of them; Code Editor against every category except General and Editing, whose `allowInTextInput` commands still run in a code editor). No default chord conflicts (`editor-keybinds.test.ts`).
- Engine Settings `keybinds` is `Record<commandId, chord[]>` holding only commands that differ from defaults, so later default changes still reach users who never customized them. An empty list unassigns. Unparseable chords are ignored; a malformed map falls back to `{}` without dropping other settings.
