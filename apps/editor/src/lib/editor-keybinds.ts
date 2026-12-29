import { chordStartsWith, normalizeChord, type KeyChord } from "@haptic/editor-kit";

export type EditorCommandCategory =
  | "General"
  | "Documents"
  | "Play"
  | "Viewport"
  | "Editing"
  | "Timeline"
  | "Content Browser"
  | "Material"
  | "Tilemap Paint"
  | "Code Editor"
  | "Help";

export interface EditorCommandDefinition {
  id: EditorCommandId;
  label: string;
  category: EditorCommandCategory;
  defaultChords: readonly KeyChord[];
  /** Commands with a command modifier may also fire from text fields. */
  allowInTextInput?: boolean;
  /** Held keys repeat the command (history stepping). */
  repeat?: boolean;
  /** The chord's browser action (Save Page As) never runs, even when the command cannot. */
  blocksBrowserDefault?: boolean;
  /**
   * Outside a text field the chord's browser action never runs, even when the command cannot: the browser's own Undo
   * and Redo would change the text of a field that no longer has focus, and its Select All would mark every field of
   * the page.
   */
  blocksBrowserEditing?: boolean;
  /**
   * A click gesture instead of a key press: its chords are modifiers plus `Click` (`Alt+Click`), recorded by clicking,
   * and the surfaces that offer it match them (`chordFromClick`); key presses never run it.
   */
  pointer?: boolean;
}

/** How long a multi-step shortcut, or its recording, waits for the next step. */
export const KEY_SEQUENCE_TIMEOUT_MS = 1500;

const COMMAND_LIST = [
  { id: "editor.saveAll", label: "Save All", category: "General", defaultChords: ["Mod+S"], allowInTextInput: true, blocksBrowserDefault: true },
  { id: "editor.undo", label: "Undo", category: "General", defaultChords: ["Mod+Z"], repeat: true, blocksBrowserEditing: true },
  { id: "editor.redo", label: "Redo", category: "General", defaultChords: ["Mod+Shift+Z", "Mod+Y"], repeat: true, blocksBrowserEditing: true },
  { id: "editor.search", label: "Search Project", category: "General", defaultChords: ["Mod+K"], allowInTextInput: true },
  { id: "editor.focusLayout", label: "Toggle Focus", category: "General", defaultChords: ["Mod+Shift+F"] },
  { id: "editor.resetLayout", label: "Reset Layout", category: "General", defaultChords: [] },
  { id: "editor.projectSettings", label: "Project Settings", category: "General", defaultChords: ["Mod+Shift+,"] },
  { id: "editor.engineSettings", label: "Engine Settings", category: "General", defaultChords: ["Mod+,"], allowInTextInput: true },
  { id: "editor.packaging", label: "Packaging", category: "General", defaultChords: ["Mod+Shift+B"] },
  // Three modifiers, so closing the project never happens from a stray chord.
  { id: "editor.projectBrowser", label: "Project Browser", category: "General", defaultChords: ["Mod+Alt+Shift+B"] },
  { id: "editor.contentBrowser", label: "Content Browser", category: "General", defaultChords: ["Alt+B"] },
  { id: "document.close", label: "Close Document", category: "Documents", defaultChords: ["Alt+W"] },
  { id: "document.closeAll", label: "Close All Tabs", category: "Documents", defaultChords: ["Alt+Shift+W"] },
  { id: "document.next", label: "Next Document", category: "Documents", defaultChords: ["Alt+PageDown"] },
  { id: "document.previous", label: "Previous Document", category: "Documents", defaultChords: ["Alt+PageUp"] },
  { id: "play.start", label: "Play", category: "Play", defaultChords: ["Alt+P"] },
  { id: "graph.compile", label: "Compile", category: "Play", defaultChords: ["F7"] },
  { id: "graph.toggleBreakpoint", label: "Toggle Breakpoint", category: "Play", defaultChords: ["F9"] },
  { id: "graph.toggleBreakpointEnabled", label: "Enable or Disable Breakpoint", category: "Play", defaultChords: ["Mod+F9"] },
  { id: "graph.editBreakpoint", label: "Edit Breakpoint", category: "Play", defaultChords: ["Shift+F9"] },
  { id: "viewport.select", label: "Select Tool", category: "Viewport", defaultChords: ["Q"] },
  { id: "viewport.translate", label: "Move Tool", category: "Viewport", defaultChords: ["1"] },
  { id: "viewport.rotate", label: "Rotate Tool", category: "Viewport", defaultChords: ["2"] },
  { id: "viewport.scale", label: "Scale Tool", category: "Viewport", defaultChords: ["3"] },
  { id: "viewport.cycleTool", label: "Cycle Transform Tool", category: "Viewport", defaultChords: ["Space"] },
  { id: "viewport.frameSelection", label: "Frame Selection", category: "Viewport", defaultChords: ["F"] },
  { id: "viewport.toggleSnap", label: "Toggle Snap Grid", category: "Viewport", defaultChords: ["G"] },
  { id: "viewport.toggleGrid", label: "Toggle Grid", category: "Viewport", defaultChords: ["Shift+G"] },
  { id: "viewport.toggleCollisions", label: "Toggle Collisions", category: "Viewport", defaultChords: ["Alt+C"] },
  { id: "viewport.toggleOutlines", label: "Toggle Outlines", category: "Viewport", defaultChords: ["Alt+O"] },
  { id: "viewport.toggleNavmesh", label: "Toggle Navmesh", category: "Viewport", defaultChords: ["Shift+N"] },
  { id: "viewport.toggleGameCamera", label: "Toggle Game Camera", category: "Viewport", defaultChords: ["Shift+C"] },
  { id: "viewport.toggleDragSelect", label: "Toggle Drag Select", category: "Viewport", defaultChords: ["B"] },
  { id: "viewport.toggleMode", label: "Switch 2D / 3D", category: "Viewport", defaultChords: ["Alt+V"] },
  { id: "viewport.drop", label: "Drop Selection", category: "Viewport", defaultChords: ["End"] },
  // Unassigned: no free key has this meaning by convention (Home frames everything in other tools).
  { id: "viewport.resetCamera", label: "Reset Editor Camera", category: "Viewport", defaultChords: [] },
  { id: "scene.modeDesign", label: "Design Mode", category: "Viewport", defaultChords: ["Shift+1"] },
  { id: "scene.modeLandscape", label: "Landscape Mode", category: "Viewport", defaultChords: ["Shift+2"] },
  { id: "scene.modeFoliage", label: "Foliage Mode", category: "Viewport", defaultChords: ["Shift+3"] },
  { id: "scene.modeScript", label: "Script Mode", category: "Viewport", defaultChords: ["Shift+4"] },
  { id: "scene.modeTimeline", label: "Timeline Mode", category: "Viewport", defaultChords: ["Shift+5"] },
  { id: "edit.cut", label: "Cut", category: "Editing", defaultChords: ["Mod+X"] },
  { id: "edit.copy", label: "Copy", category: "Editing", defaultChords: ["Mod+C"] },
  { id: "edit.paste", label: "Paste", category: "Editing", defaultChords: ["Mod+V"] },
  { id: "edit.selectAll", label: "Select All", category: "Editing", defaultChords: ["Mod+A"], blocksBrowserEditing: true },
  { id: "edit.duplicate", label: "Duplicate", category: "Editing", defaultChords: ["Mod+D"] },
  { id: "edit.rename", label: "Rename", category: "Editing", defaultChords: ["F2"] },
  { id: "edit.delete", label: "Delete", category: "Editing", defaultChords: ["Delete", "Backspace"] },
  { id: "graph.breakLinks", label: "Break Links", category: "Editing", defaultChords: ["Alt+L"] },
  // For the node that has the keyboard's focus, else the one selected node: the list of pins a keyboard wires with.
  { id: "graph.connectTo", label: "Connect to", category: "Editing", defaultChords: ["Alt+K"] },
  { id: "graph.refreshNode", label: "Refresh Node", category: "Editing", defaultChords: ["Alt+Shift+R"] },
  { id: "graph.cutLinks", label: "Cut Links", category: "Editing", defaultChords: ["Alt+X"] },
  // Matched by physical key, so Option+S on macOS adds the node instead of typing "ß".
  { id: "graph.addSuperNode", label: "Add Super Node", category: "Editing", defaultChords: ["Alt+S"] },
  // Matched by physical key, so Option+D and Option+Shift+D on macOS toggle instead of typing "∂" or "Î".
  { id: "graph.toggleNodeDisabled", label: "Disable or Enable Node", category: "Editing", defaultChords: ["Alt+D"] },
  { id: "graph.toggleDevelopmentOnly", label: "Toggle Development Only", category: "Editing", defaultChords: ["Alt+Shift+D"] },
  // Matched by physical key, so Option+Shift+F on macOS formats instead of typing a character.
  { id: "graph.format", label: "Format Graph", category: "Editing", defaultChords: ["Alt+Shift+F"] },
  // Mod+0 is the browser's and the desktop app's Actual Size, which a page cannot reliably take.
  { id: "graph.resetZoom", label: "Reset Graph Zoom", category: "Editing", defaultChords: ["Shift+0"] },
  { id: "edit.find", label: "Search Panel", category: "Editing", defaultChords: ["Mod+F"], allowInTextInput: true },
  { id: "edit.newFolder", label: "New Folder", category: "Editing", defaultChords: ["Alt+Shift+N"] },
  { id: "scene.placeActor", label: "Place Actors", category: "Editing", defaultChords: ["Alt+A"] },
  { id: "timeline.setKey", label: "Set Key", category: "Timeline", defaultChords: ["K"] },
  { id: "timeline.previousKey", label: "Previous Key", category: "Timeline", defaultChords: ["["] },
  { id: "timeline.nextKey", label: "Next Key", category: "Timeline", defaultChords: ["]"] },
  { id: "timeline.addSelectedActors", label: "Add Selected Actors", category: "Timeline", defaultChords: ["Shift+A"] },
  { id: "browser.newAsset", label: "New Asset", category: "Content Browser", defaultChords: ["Alt+N"] },
  { id: "browser.import", label: "Import Assets", category: "Content Browser", defaultChords: ["Alt+I"] },
  { id: "browser.references", label: "Show References", category: "Content Browser", defaultChords: ["Alt+R"] },
  { id: "material.previewNode", label: "Preview Node", category: "Material", defaultChords: ["P"] },
  { id: "tilemapPaint.move", label: "Move Tool", category: "Tilemap Paint", defaultChords: ["M"] },
  { id: "tilemapPaint.select", label: "Select Tool", category: "Tilemap Paint", defaultChords: ["S"] },
  { id: "tilemapPaint.brush", label: "Brush Tool", category: "Tilemap Paint", defaultChords: ["B"] },
  { id: "tilemapPaint.eraser", label: "Eraser Tool", category: "Tilemap Paint", defaultChords: ["E"] },
  { id: "tilemapPaint.rect", label: "Rect Tool", category: "Tilemap Paint", defaultChords: ["R"] },
  { id: "tilemapPaint.bucket", label: "Bucket Tool", category: "Tilemap Paint", defaultChords: ["G"] },
  { id: "tilemapPaint.stamp", label: "Stamp Tool", category: "Tilemap Paint", defaultChords: ["T"] },
  { id: "tilemapPaint.picker", label: "Picker Tool", category: "Tilemap Paint", defaultChords: ["I"] },
  // Control on every platform: Command+Space is Spotlight on macOS.
  { id: "code.complete", label: "Show Completions", category: "Code Editor", defaultChords: ["Ctrl+Space"] },
  { id: "code.acceptCompletion", label: "Accept Completion", category: "Code Editor", defaultChords: ["Enter"] },
  { id: "code.dismissCompletion", label: "Dismiss Completion", category: "Code Editor", defaultChords: ["Escape"] },
  // Shift with it opens another Documentation tab.
  { id: "help.openDocumentation", label: "Open Documentation", category: "Help", defaultChords: ["Alt+Click"], pointer: true },
  // A graph's first selected node, or the highlighted Add Node row; Shift with it opens another Documentation tab.
  { id: "help.openDocumentationForSelection", label: "Open Documentation for Selection", category: "Help", defaultChords: ["F1"] },
] as const;

export type EditorCommandId = (typeof COMMAND_LIST)[number]["id"];

export const EDITOR_COMMANDS: readonly EditorCommandDefinition[] = COMMAND_LIST;

export const EDITOR_COMMAND_CATEGORIES: readonly EditorCommandCategory[] = [
  "General",
  "Documents",
  "Play",
  "Viewport",
  "Editing",
  "Timeline",
  "Content Browser",
  "Material",
  "Tilemap Paint",
  "Code Editor",
  "Help",
];

/**
 * Categories whose commands never act together, so they may share a chord
 * (Bucket Tool and Toggle Snap Grid both default to G, Brush Tool and Toggle
 * Drag Select to B): Tilemap Paint acts only while a Tilemap's Paint window
 * has focus, and a Tilemap document has no viewport, Timeline or Content
 * Browser (one document shows at a time).
 * Code Editor acts only with focus in a code editor, a text field where only
 * `allowInTextInput` commands (General and Editing) still run, and where Help's
 * Open Documentation gestures, which graph canvases and the Add Node menu take, never do.
 */
const SEPARATE_CATEGORIES: ReadonlyMap<EditorCommandCategory, ReadonlySet<EditorCommandCategory>> = new Map([
  ["Tilemap Paint", new Set<EditorCommandCategory>(["Viewport", "Timeline", "Content Browser"])],
  ["Code Editor", new Set<EditorCommandCategory>(["Documents", "Play", "Viewport", "Timeline", "Content Browser", "Material", "Tilemap Paint", "Help"])],
]);

function actTogether(a: EditorCommandCategory | undefined, b: EditorCommandCategory | undefined): boolean {
  return !a || !b || !(SEPARATE_CATEGORIES.get(a)?.has(b) || SEPARATE_CATEGORIES.get(b)?.has(a));
}

const COMMANDS_BY_ID = new Map<string, EditorCommandDefinition>(
  EDITOR_COMMANDS.map((command) => [command.id, command]),
);

export function editorCommand(id: string): EditorCommandDefinition | undefined {
  return COMMANDS_BY_ID.get(id);
}

export type KeybindOverrides = Readonly<Record<string, readonly string[]>>;
export type ResolvedKeybinds = ReadonlyMap<EditorCommandId, readonly KeyChord[]>;

function uniqueChords(chords: readonly string[]): KeyChord[] {
  const normalized = chords
    .map((chord) => normalizeChord(chord))
    .filter((chord): chord is KeyChord => chord !== null);
  return [...new Set(normalized)];
}

/** Effective chords per command: saved overrides replace defaults. */
export function resolveKeybinds(overrides: KeybindOverrides = {}): ResolvedKeybinds {
  return new Map(
    EDITOR_COMMANDS.map((command) => [
      command.id,
      uniqueChords(overrides[command.id] ?? command.defaultChords),
    ]),
  );
}

/**
 * Other commands already using `chord` where this one acts, so the settings
 * UI can warn. A chord that begins another command's multi-step shortcut also
 * conflicts: the multi-step shortcut waits for its next step and the shorter
 * one never runs. Commands that never act together never conflict.
 */
export function keybindConflicts(
  bindings: ResolvedKeybinds,
  commandId: EditorCommandId,
  chord: KeyChord,
): EditorCommandId[] {
  const target = normalizeChord(chord);
  if (!target) return [];
  const category = editorCommand(commandId)?.category;
  const overlaps = (other: KeyChord) =>
    other === target || chordStartsWith(other, target) || chordStartsWith(target, other);
  return [...bindings]
    .filter(([id, chords]) =>
      id !== commandId && actTogether(category, editorCommand(id)?.category) && chords.some(overlaps))
    .map(([id]) => id);
}

/**
 * Store only commands that differ from their defaults so later default
 * changes still reach users who never customized that command.
 */
export function withKeybindOverride(
  overrides: KeybindOverrides,
  commandId: EditorCommandId,
  chords: readonly KeyChord[] | null,
): Record<string, string[]> {
  const next: Record<string, string[]> = Object.fromEntries(
    Object.entries(overrides).map(([id, value]) => [id, [...value]]),
  );
  const defaults = editorCommand(commandId)?.defaultChords ?? [];
  const normalized = chords === null ? null : uniqueChords(chords);
  if (
    normalized === null ||
    (normalized.length === defaults.length &&
      normalized.every((chord, index) => chord === defaults[index]))
  ) {
    delete next[commandId];
  } else {
    next[commandId] = normalized;
  }
  return next;
}
