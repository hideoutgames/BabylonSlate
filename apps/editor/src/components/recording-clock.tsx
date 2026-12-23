const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

/** `0:03`, or with how long it runs `0:03 / 0:10`. */
export function RecordingClock({ elapsed, durationMs }: { elapsed: number; durationMs: number | null }) {
  return <span className="whitespace-nowrap tabular-nums">{clock(elapsed)}{durationMs === null ? null : ` / ${clock(durationMs)}`}</span>;
}
