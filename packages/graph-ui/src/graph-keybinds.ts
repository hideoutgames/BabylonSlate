import { createContext } from "react";
import {
  chordFromEvent,
  chordStartsWith,
  type KeybindEvent,
  type KeyChord,
} from "@haptic/editor-kit";

export type GraphCommand =
  | "copy"
  | "paste"
  | "duplicate"
  | "delete"
  | "selectAll"
  | "breakLinks"
  | "connectTo"
  | "refreshNodes"
  | "toggleCutLinks"
  | "toggleBreakpoint"
  | "toggleBreakpointEnabled"
  | "editBreakpoint"
  | "format"
  | "resetZoom";

/** Chords per graph command, in the canonical form `chordFromEvent` produces. */
export type GraphKeybinds = Readonly<Record<GraphCommand, readonly KeyChord[]>>;

export const DEFAULT_GRAPH_KEYBINDS: GraphKeybinds = {
  copy: ["Mod+C"],
  paste: ["Mod+V"],
  duplicate: ["Mod+D"],
  delete: ["Delete", "Backspace"],
  selectAll: ["Mod+A"],
  breakLinks: ["Alt+L"],
  connectTo: ["Alt+K"],
  refreshNodes: ["Alt+Shift+R"],
  toggleCutLinks: ["Alt+X"],
  toggleBreakpoint: ["F9"],
  toggleBreakpointEnabled: ["Mod+F9"],
  editBreakpoint: ["Shift+F9"],
  format: ["Alt+Shift+F"],
  // Mod+0 stays the browser's and the desktop app's own Actual Size.
  resetZoom: ["Shift+0"],
};

/**
 * The editor supplies the user's chords for every graph command (the node menu's actions) from its
 * keybind settings. A graph outside the editor keeps the defaults.
 */
export const GraphKeybindsContext = createContext<GraphKeybinds>(DEFAULT_GRAPH_KEYBINDS);

const GRAPH_COMMANDS = Object.keys(DEFAULT_GRAPH_KEYBINDS) as GraphCommand[];

/**
 * Commands that change breakpoints, the selection or the view, not the graph, so a read-only canvas (a running
 * Simulation) still takes them.
 */
export const READ_ONLY_GRAPH_COMMANDS: ReadonlySet<GraphCommand> = new Set([
  "selectAll",
  "toggleBreakpoint",
  "toggleBreakpointEnabled",
  "editBreakpoint",
  "resetZoom",
]);

/**
 * Commands that act on a whole canvas and that no other panel has, so they still reach the canvas last pressed or
 * focused once a panel beside it, such as the Class window, has the focus.
 */
export const LAST_USED_GRAPH_COMMANDS: ReadonlySet<GraphCommand> = new Set(["format", "resetZoom"]);

/** The canvas last pressed or focused, whatever was used since: `LAST_USED_GRAPH_COMMANDS` act on it. */
export const lastUsedGraph: { canvas: HTMLElement | null } = { canvas: null };

/** Until a canvas is used again none is the last used: for a game that takes the keys while a graph stays mounted under it. */
export function forgetLastUsedGraph(): void {
  lastUsedGraph.canvas = null;
}

/**
 * What a key press is to a graph that takes `takes`: a bound command, or, in `pending`, the steps so far of a shortcut
 * with more to come. `pending` hands those steps back with the next press; one that does not go on from them counts as
 * a fresh press. Null for a modifier on its own, which is no step.
 */
export function graphKeyPress(
  event: KeybindEvent,
  keybinds: GraphKeybinds,
  pending: KeyChord | null,
  takes: (command: GraphCommand) => boolean,
): { command: GraphCommand | null; pending: KeyChord | null } | null {
  const pressed = chordFromEvent(event);
  if (!pressed) return null;
  for (const chord of pending ? [`${pending} ${pressed}`, pressed] : [pressed]) {
    const own = GRAPH_COMMANDS.filter(takes);
    if (own.some((command) => keybinds[command].some((bound) => chordStartsWith(bound, chord)))) return { command: null, pending: chord };
    const command = own.find((candidate) => keybinds[candidate].includes(chord));
    if (command) return { command, pending: null };
  }
  return { command: null, pending: null };
}
