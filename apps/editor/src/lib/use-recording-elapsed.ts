import { useEffect, useState } from "react";

/** How long a recording has run, in milliseconds, up to how long it runs (null: until it is stopped). */
export function useRecordingElapsed({ startedAt, durationMs }: { startedAt: number; durationMs: number | null }): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(performance.now()), 250);
    return () => window.clearInterval(id);
  }, []);
  return Math.min(durationMs ?? Infinity, Math.max(0, now - startedAt));
}
