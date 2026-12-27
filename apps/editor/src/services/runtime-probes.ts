import type { PresentedImageSample, RenderDiagnostics, WebGlCallTotals } from "@haptic/render";
import type { PlaySessionResult } from "./play-session";
import type { PlayGameThread } from "./play-session-types";

/** Read-only view of the running Play session for in-app diagnostics. */
export interface PlayProbe {
  /** Loading phase while the scene loads; null once the first frame is presented. */
  loadingPhase(): { phase: string; progress: number } | null;
  tickIndex(): number;
  /** Whether Play is paused (Pause, Pause on Play, a breakpoint or a hidden page); a paused session does not tick. */
  paused(): boolean;
  /** Runtime-reported frames per second; null before the first stats sample. */
  runtimeFps(): number | null;
  /** The game thread's cost and pace, and what it holds; null without a session. Reads what is already kept. */
  gameThread?(): PlayGameThread | null;
  snapshot(): {
    drawCalls: number;
    meshes: number;
    textures: number;
    accountedBytes: number;
    rendering: RenderDiagnostics | null;
  };
  /**
   * While Play waits for its frames on a timer (a frame cap), tells `onFrame` each frame it draws, with its animation
   * frame's time, until the result is called; null while it takes every animation frame. A sampler that asked for
   * animation frames itself would bring back the ones between.
   */
  observeTimedFrames?(onFrame: (time: number) => void): (() => void) | null;
  /** The next presented frame as the player sees it, downsampled; null when it cannot be read or Play stopped. */
  samplePresentedImage(): Promise<PresentedImageSample | null>;
  /** The same frame as a JPEG, for a report a person looks at. */
  presentedPicture?(): Promise<Blob | null>;
  /**
   * Turns the game view's draws, clears and uniform uploads into no-ops (`true`) or back, so a frame's CPU time without
   * them can be measured; whether it did (false once Play stopped).
   */
  stubWebGlDraws(on: boolean): boolean;
  /**
   * Times every call on the game view's context by what it does (`true`) or stops and puts the context back (`false`),
   * so a frame's CPU time inside WebGL can be measured; whether it did (false while the draws are stubbed, or once Play
   * stopped).
   */
  timeWebGlCalls(on: boolean): boolean;
  /** The timed calls' totals since the timing started; null while not timed. */
  webGlCallTotals(): WebGlCallTotals | null;
  /** Error and warning lines the session logged, oldest first. */
  problemLogs(): Array<{ severity: string; message: string }>;
  executeConsoleCommand(line: string): Promise<{ success: boolean; output: string }>;
  stop(): void;
}

/** Load state of one Scene viewport, keyed by its document id. */
export interface ViewportProbe {
  ready(): boolean;
  failed(): boolean;
  phase(): string | null;
  /** The load failure, when one was caught. */
  error(): unknown;
  /** Graphics API and adapter of this viewport's Engine; null without one. */
  gpu(): { vendor: string | null; renderer: string | null; version: string | null } | null;
}

/** Latest registration wins; unregistering an older one leaves the newer intact. */
class ProbeRegistry<T> {
  private readonly entries = new Map<string, T>();

  register(key: string, probe: T): () => void {
    this.entries.set(key, probe);
    return () => {
      if (this.entries.get(key) === probe) this.entries.delete(key);
    };
  }

  get(key: string): T | null {
    return this.entries.get(key) ?? null;
  }
}

export const playProbes = new ProbeRegistry<PlayProbe>();
export const viewportProbes = new ProbeRegistry<ViewportProbe>();
export const PLAY_PROBE_KEY = "play";

const closeListeners = new Set<(result: PlaySessionResult) => void>();
let automatedSessions = 0;

/** Notify in-app diagnostics that a Play session closed with `result`. */
export function publishPlaySessionClosed(result: PlaySessionResult): void {
  for (const listener of [...closeListeners]) listener(result);
}

export function onPlaySessionClosed(listener: (result: PlaySessionResult) => void): () => void {
  closeListeners.add(listener);
  return () => { closeListeners.delete(listener); };
}

/** While held, a closing session's diagnostics go to the automated run instead of the report dialog. */
export function holdAutomatedSessionReporting(): () => void {
  automatedSessions += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    automatedSessions -= 1;
  };
}

export function automatedSessionReportingHeld(): boolean {
  return automatedSessions > 0;
}
