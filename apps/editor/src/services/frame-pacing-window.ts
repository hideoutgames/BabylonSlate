import type { RenderDiagnostics } from "@haptic/render";

/** How Play waited for its frames over a sampled window, from the Engine loop's own counters. */
export interface FramePacingWindow {
  /** What ran as the window ended: a timer before each frame of a cap, or every animation frame. */
  pacing: "timer" | "everyFrame";
  /** The refresh interval the scheduler paces a cap on, ms; 0 unmeasured. */
  refreshMs: number;
  /** How often it was replaced by another in the window. */
  replaced: number;
  /** Animation frames Play asked for per second. */
  askedPerSecond: number | null;
  /** How late its timers came on average, ms, and the share of them more than 8 ms late; null without timers. */
  timerLateMs: number | null;
  lateTimerShare: number | null;
}

/** The window between two readings of `RenderDiagnostics.engineLoop`; null where the pacing is unread. */
export function framePacingWindow(before: RenderDiagnostics["engineLoop"], after: RenderDiagnostics["engineLoop"]): FramePacingWindow | null {
  if (!before || !after?.framePacing) return null;
  const from = before.frameRequests, to = after.frameRequests, ms = after.now - before.now;
  const timers = from && to ? to.timers - from.timers : 0;
  return {
    pacing: after.framePacing, refreshMs: after.refreshIntervalMs, replaced: after.refreshReplacements - before.refreshReplacements,
    askedPerSecond: from && to && ms > 0 ? ((to.asked - from.asked) * 1000) / ms : null,
    timerLateMs: timers > 0 ? (to!.timerLateMs - from!.timerLateMs) / timers : null,
    lateTimerShare: timers > 0 ? (to!.lateTimers - from!.lateTimers) / timers : null,
  };
}
