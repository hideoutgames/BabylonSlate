import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import type { DiagnosticResultsStore } from "../services/diagnostic-results-store";
import { playTools, type PlayTool } from "./play-tools";

const unsubscribed = () => () => {};
const closed = () => false;

/**
 * Which debug tool the panel shows while a session runs, one at a time. The Profiler's window belongs to the editor
 * and opens by itself when a recording ends, so its own store says whether it shows, and it then takes the place of
 * another tool.
 */
export function usePlayToolPanel({ inspector, profiler, diagnostics, gameView, paused = false, pause }: {
  /** The session has a Play Inspector. */
  inspector: boolean;
  /** The session can be recorded. */
  profiler: boolean;
  diagnostics: DiagnosticResultsStore | null;
  /** The game's canvas or frame, which gets the keyboard back when the panel closes. */
  gameView: RefObject<HTMLElement | null>;
  paused?: boolean;
  /** Pauses and steps the session from the panel, where that covers the toolbar that does; a stable object. */
  pause?: { toggle(): void; step(): void };
}) {
  const [own, setOwn] = useState<Exclude<PlayTool, "profiler"> | null>(null);
  const profilerOpen = useSyncExternalStore(
    diagnostics?.subscribe ?? unsubscribed,
    diagnostics ? () => diagnostics.getSnapshot().open : closed,
    closed,
  );
  const wasOpen = useRef(profilerOpen);
  useEffect(() => {
    if (profilerOpen && !wasOpen.current) setOwn(null);
    wasOpen.current = profilerOpen;
  }, [profilerOpen]);

  /** Read outside renders: where the keyboard goes as a panel closes. */
  const shown = useRef<PlayTool | null>(null);
  const show = useCallback((next: PlayTool | null) => {
    shown.current = next;
    setOwn(next === "profiler" ? null : next);
    if (next === "profiler") diagnostics?.open(diagnostics.getSnapshot().view);
    else if (diagnostics?.getSnapshot().open) diagnostics.close();
  }, [diagnostics]);
  const tool: PlayTool | null = own ?? (profilerOpen ? "profiler" : null);
  useLayoutEffect(() => {
    shown.current = tool;
    if (tool) playTools.noteShown(tool);
  }, [tool]);
  useEffect(() => playTools.register({
    openers: {
      console: () => show("console"),
      ...(inspector ? { inspector: () => show("inspector") } : {}),
      ...(profiler ? { profiler: () => show("profiler") } : {}),
    },
    shown: () => shown.current,
    gameView: () => gameView.current,
    pause,
  }), [gameView, inspector, pause, profiler, show]);
  useEffect(() => playTools.setPaused(paused), [paused, pause]);

  /** Closes the panel, or opens it at the tool it last showed. */
  const toggle = useCallback(() => {
    if (tool) show(null);
    else playTools.showLast();
  }, [show, tool]);
  const hide = useCallback(() => show(null), [show]);
  /** Closes the panel only if it shows `which`. */
  const close = useCallback((which: Exclude<PlayTool, "profiler">) => setOwn((shown) => (shown === which ? null : shown)), []);
  return { tool, toggle, hide, close };
}
