import { useEffect, useState } from "react";
import type { TraceDocumentEntry } from "@haptic/assets";
import { Button } from "@haptic/ui/components/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@haptic/ui/components/empty";
import { ChevronRightIcon } from "lucide-react";
import { formatStatBytes } from "@haptic/debugger";
import { traceFacts } from "../lib/trace-facts";
import { useRecordingElapsed } from "../lib/use-recording-elapsed";
import type { TraceLibrary } from "../services/diagnostic-results-store";
import { RecordingClock } from "./recording-clock";

function Recording({ startedAt }: { startedAt: number }) {
  return <p className="flex h-8 items-center gap-4 border-b border-border/50 px-3 text-xs font-medium text-destructive pointer-coarse:min-h-[var(--touch-control)]" role="status">
    <span className="w-40">Recording</span>
    <span className="w-16 text-right"><RecordingClock elapsed={useRecordingElapsed({ startedAt, durationMs: null })} durationMs={null} /></span>
  </p>;
}

/**
 * The Profiler's Traces view: every trace the project keeps on this device, newest first, with when it was recorded,
 * how long it runs and its size. Choosing one opens it in the editor.
 */
export function TraceList({ library, saved, tracing, onOpened }: {
  library: TraceLibrary | null;
  /** Changes when a trace was saved, so the list reads again. */
  saved: number;
  tracing: { startedAt: number } | null;
  onOpened: () => void;
}) {
  const [traces, setTraces] = useState<readonly TraceDocumentEntry[] | null>(null);
  useEffect(() => {
    let current = true;
    void (library?.list() ?? Promise.resolve([])).then((entries) => { if (current) setTraces(entries); }, () => { if (current) setTraces([]); });
    return () => { current = false; };
  }, [library, saved]);
  const running = tracing ? <Recording startedAt={tracing.startedAt} /> : null;
  if (!traces) return running;
  if (!traces.length) return running ?? <Empty className="h-full">
    <EmptyHeader>
      <EmptyTitle>No Traces</EmptyTitle>
      <EmptyDescription>A trace keeps the whole game state of every tick, with its logs, to step through after you stop.</EmptyDescription>
    </EmptyHeader>
  </Empty>;
  return <div className="flex flex-col" data-testid="trace-list">
    {running}
    {traces.map((trace) => {
      const { when, length, ticks } = traceFacts(trace);
      return <Button key={trace.path} variant="ghost" size="sm" data-testid="trace-list-row" title="Open This Trace"
        className="h-8 w-full justify-start gap-4 rounded-none border-b border-border/50 px-3 text-xs font-normal pointer-coarse:min-h-[var(--touch-control)]"
        onClick={() => void library?.open(trace.path).then(onOpened)}>
        <span className="w-40 shrink-0 truncate text-left font-medium">{when}</span>
        <span className="w-16 shrink-0 text-right tabular-nums">{length}</span>
        <span className="w-20 shrink-0 text-right text-muted-foreground tabular-nums">{ticks}</span>
        <span className="w-20 shrink-0 text-right text-muted-foreground tabular-nums @max-md/play-panel:hidden">{trace.size === null ? "" : formatStatBytes(trace.size)}</span>
        <ChevronRightIcon className="ml-auto text-muted-foreground" />
      </Button>;
    })}
  </div>;
}
