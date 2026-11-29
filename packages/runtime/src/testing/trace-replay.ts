import type { TraceInputEvent, TracePayload } from "@haptic/debugger";
import type { RawInputEvent } from "@haptic/input";

function rawInputFromTraceEvents(
  events: readonly TraceInputEvent[] | undefined,
): RawInputEvent[] {
  if (!events) return [];
  const out: RawInputEvent[] = [];
  for (const event of events) {
    if (event.type === "key" && event.code) {
      out.push({
        kind: "key",
        tick: event.tick,
        code: event.code,
        phase: event.down ? "down" : "up",
      });
    }
  }
  return out;
}

/**
 * Feed each frame's input and time dilation, then run it with its recorded real delta and physics step count, so a
 * recording made at any frame rate replays every frame's Delta Seconds and physics steps exactly.
 */
export function replayTracePayload(
  runtime: {
    pushInput: (events: readonly RawInputEvent[]) => void;
    setTimeDilation: (rate: number) => void;
    frame: (realDeltaSeconds: number, options: { physicsSteps: number }) => void;
  },
  payload: TracePayload,
): void {
  for (const frame of payload.frames) {
    runtime.pushInput(rawInputFromTraceEvents(frame.inputEvents));
    runtime.setTimeDilation(frame.timeDilation);
    runtime.frame(frame.deltaSeconds, { physicsSteps: frame.physicsSteps });
  }
}
