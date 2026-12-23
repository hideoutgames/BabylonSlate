import { useSyncExternalStore } from "react";

/** The debug tools over a running game: one panel, one tool at a time. */
export type PlayTool = "console" | "inspector" | "profiler";

/** How the panel stands: over the whole screen, or over the lower part of the game at `height`, a share of the window's. */
export type PlayPanelLayout = { fullScreen: boolean; height: number };
/** How the debug tools were left: the panel, and Stats as its plain frame rate or opened to its card. */
export type PlayToolsLayout = PlayPanelLayout & { statsExpanded: boolean };

export type PlayToolsSnapshot = PlayToolsLayout & {
  /** What the running session offers, in tab order. */
  tools: readonly PlayTool[];
  /** Whether the session is paused; null where the panel cannot pause it. */
  paused: boolean | null;
};

export const PLAY_TOOL_ORDER: readonly PlayTool[] = ["console", "inspector", "profiler"];
export const PLAY_PANEL_HEIGHT = { half: 0.5, min: 0.2, max: 0.88, step: 0.04 } as const;

/** The panel's height as CSS: the whole screen, or at least a few rows and at most up to the Play toolbar. */
export function playPanelHeight({ height, fullScreen }: PlayPanelLayout): string {
  return fullScreen ? "100dvh" : `min(calc(100dvh - var(--safe-top) - 3.75rem), max(13rem, ${(height * 100).toFixed(2)}dvh))`;
}

const INITIAL: PlayToolsSnapshot = { tools: [], paused: null, fullScreen: true, height: PLAY_PANEL_HEIGHT.half, statsExpanded: false };

/** A running session as the panel needs it. */
type PlayToolsSession = {
  /** How each of its tools opens. */
  openers: Partial<Record<PlayTool, () => void>>;
  /** The tool that shows. */
  shown: () => PlayTool | null;
  /** What it plays in. */
  gameView: () => HTMLElement | null;
  /** Absent where nothing pauses it, as in a packaged build. */
  pause?: { toggle(): void; step(): void };
};

let state: PlayToolsSnapshot = INITIAL;
let session: PlayToolsSession | null = null;
/** The tool the toolbar's button opens: the last one shown. */
let last: PlayTool = "console";
const listeners = new Set<() => void>();
const arranged = new Set<(layout: PlayToolsLayout) => void>();
/** A height is being dragged: what was kept earlier must not take its place. */
let dragging = false;

function update(patch: Partial<PlayToolsSnapshot>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

/**
 * The panel's state, shared by Play, Simulate and Preview Build, whose overlays register how each of their tools
 * opens, and by the Profiler, which the editor mounts apart from them. The editor's settings keep how the panel and
 * Stats stand (`restore`, `onArranged`), so they open as they were left.
 */
export const playTools = {
  getSnapshot: (): PlayToolsSnapshot => state,
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** The running session's tools, until the returned function is called. */
  register(own: PlayToolsSession): () => void {
    session = own;
    update({ tools: PLAY_TOOL_ORDER.filter((tool) => own.openers[tool]), paused: own.pause ? false : null });
    return () => {
      if (session !== own) return;
      session = null;
      update({ tools: [], paused: null });
    };
  },
  setPaused(paused: boolean): void {
    if (session?.pause && state.paused !== paused) update({ paused });
  },
  togglePause(): void {
    session?.pause?.toggle();
  },
  step(): void {
    session?.pause?.step();
  },
  /** Opens a tool of the running session in the place of the one shown. */
  show(tool: PlayTool): void {
    session?.openers[tool]?.();
  },
  /** Opens the last tool shown, or the session's first where it does not have that one. */
  showLast(): void {
    playTools.show(state.tools.includes(last) ? last : state.tools[0] ?? "console");
  },
  noteShown(tool: PlayTool): void {
    last = tool;
  },
  /**
   * What gets the keyboard when `closed` closes: the game it covered. False leaves it, as another tool took the
   * place; null without a session, for the default.
   */
  focusAfterClose(closed: PlayTool): HTMLElement | false | null {
    if (!session) return null;
    const shown = session.shown();
    return shown && shown !== closed ? false : session.gameView();
  },
  /** A dragged height, or the whole screen past the largest. Dragging ends with `arrange`. */
  setHeight(share: number): void {
    dragging = true;
    if (share > PLAY_PANEL_HEIGHT.max) update({ fullScreen: true });
    else update({ fullScreen: false, height: Math.max(PLAY_PANEL_HEIGHT.min, share) });
  },
  toggleFullScreen(): void {
    update({ fullScreen: !state.fullScreen });
    playTools.arrange();
  },
  setStatsExpanded(statsExpanded: boolean): void {
    update({ statsExpanded });
    playTools.arrange();
  },
  /** Hands the way the tools stand now to whoever keeps it. */
  arrange(): void {
    dragging = false;
    const { fullScreen, height, statsExpanded } = state;
    for (const listener of arranged) listener({ fullScreen, height, statsExpanded });
  },
  onArranged(listener: (layout: PlayToolsLayout) => void): () => void {
    arranged.add(listener);
    return () => {
      arranged.delete(listener);
    };
  },
  /** The way the tools stood when they were last arranged. */
  restore(layout: Partial<PlayToolsLayout>): void {
    if (dragging) return;
    const { fullScreen, height, statsExpanded } = { ...state, ...layout };
    if (fullScreen !== state.fullScreen || height !== state.height || statsExpanded !== state.statsExpanded) update({ fullScreen, height, statsExpanded });
  },
  /** For tests: the state a fresh editor has. */
  reset(): void {
    session = null;
    last = "console";
    dragging = false;
    update(INITIAL);
  },
};

export function usePlayTools(): PlayToolsSnapshot {
  return useSyncExternalStore(playTools.subscribe, playTools.getSnapshot, playTools.getSnapshot);
}
