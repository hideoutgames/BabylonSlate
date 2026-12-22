import { useMemo } from "react";
import type { TracePayload } from "@haptic/debugger";
import { SearchInput, SelectableText, WindowedList, useListRowHeight } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { ScrollArea } from "@haptic/ui/components/scroll-area";
import { ToggleGroup, ToggleGroupItem } from "@haptic/ui/components/toggle-group";
import { cn } from "@haptic/ui/lib/utils";
import { CircleXIcon, TriangleAlertIcon } from "lucide-react";
import {
  collectTraceLogWindow,
  filterTraceLogs,
  matchesTraceLogFilter,
  TRACE_LOG_WINDOW_FRAMES,
  type TraceLogFilter,
  type TraceLogLine,
} from "../lib/trace-view";
import { TraceCopyButton } from "./trace-inspection-controls";

const isError = (line: TraceLogLine) => matchesTraceLogFilter(line, "errors");
const isWarning = (line: TraceLogLine) => matchesTraceLogFilter(line, "warnings");

export type TraceLogState = {
  query: string;
  filter: TraceLogFilter;
  selected: TraceLogLine | null;
};

/** The Trace document's Log: the lines of the chosen tick and the ticks just before it, as the Console shows them. */
export function TraceLogView({
  payload,
  index,
  onIndexChange,
  state,
  onStateChange,
}: {
  payload: TracePayload;
  index: number;
  onIndexChange: (index: number) => void;
  state: TraceLogState;
  onStateChange: (state: TraceLogState) => void;
}) {
  const all = useMemo(() => collectTraceLogWindow(payload, index), [payload, index]);
  const lines = useMemo(() => filterTraceLogs(all, state.query, state.filter), [all, state.query, state.filter]);
  const errors = all.filter(isError).length;
  const warnings = all.filter(isWarning).length;
  const rowHeight = useListRowHeight();
  const { selected } = state;
  const patch = (next: Partial<TraceLogState>) => onStateChange({ ...state, ...next });
  const item = "pointer-coarse:min-h-[var(--touch-control)]";
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-2 py-1">
        <SearchInput aria-label="Search Log" placeholder="Search" value={state.query} onChange={(query) => patch({ query })} />
        <ToggleGroup variant="outline" size="sm" spacing={0} aria-label="Show Lines" value={[state.filter]}
          onValueChange={([filter]) => patch({ filter: (filter as TraceLogFilter | undefined) ?? "all" })}>
          <ToggleGroupItem value="all" className={item}>All<span className="text-muted-foreground tabular-nums">{all.length}</span></ToggleGroupItem>
          <ToggleGroupItem value="errors" className={item} aria-label={`Errors ${errors}`}>
            <CircleXIcon data-icon="inline-start" className={cn(errors > 0 && "text-destructive")} /><span className="tabular-nums">{errors}</span>
          </ToggleGroupItem>
          <ToggleGroupItem value="warnings" className={item} aria-label={`Warnings ${warnings}`}>
            <TriangleAlertIcon data-icon="inline-start" className={cn(warnings > 0 && "text-(--warning)")} /><span className="tabular-nums">{warnings}</span>
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <ScrollArea className="min-h-0 flex-1 border-t">
        {lines.length === 0 ? (
          <p className="px-3 py-1.5 text-xs text-muted-foreground" data-testid="trace-log-empty">
            {all.length ? "Nothing matches." : `No logs in this tick or the ${TRACE_LOG_WINDOW_FRAMES - 1} before it.`}
          </p>
        ) : (
          <div data-testid="trace-playback-log">
            <WindowedList itemCount={lines.length} rowHeight={rowHeight}>
              {(row) => {
                const line = lines[row]!;
                const error = isError(line);
                const warning = isWarning(line);
                const Mark = error ? CircleXIcon : warning ? TriangleAlertIcon : null;
                return (
                  <Button
                    variant="ghost"
                    className={cn(
                      "h-full w-full justify-start gap-2 rounded-none px-2 text-left font-mono text-xs font-normal",
                      error && "bg-destructive/10 text-destructive",
                      warning && "bg-(--warning)/10 text-(--warning)",
                      selected?.id === line.id && "bg-accent",
                    )}
                    data-testid="trace-playback-log-line"
                    data-severity={line.severity}
                    data-current-tick={line.frameIndex === index ? "true" : "false"}
                    aria-pressed={selected?.id === line.id}
                    onClick={() => {
                      patch({ selected: line });
                      onIndexChange(line.frameIndex);
                    }}
                  >
                    <span className={cn("w-10 shrink-0 text-right text-muted-foreground tabular-nums", line.frameIndex === index && "font-semibold text-foreground")}>{line.tickIndex}</span>
                    <span className="flex w-3.5 shrink-0" aria-hidden="true">{Mark ? <Mark className="size-3.5" /> : null}</span>
                    <span className="max-w-24 shrink-0 truncate font-sans text-muted-foreground">{line.category}{line.key ? ` [${line.key}]` : ""}</span>
                    <span className="min-w-0 truncate">{line.text}</span>
                  </Button>
                );
              }}
            </WindowedList>
          </div>
        )}
      </ScrollArea>
      {selected ? (
        <div className="flex max-h-32 shrink-0 items-start gap-2 overflow-auto border-t px-2 py-1 text-xs" data-testid="trace-log-detail">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-1">
            <SelectableText className="text-[11px] text-muted-foreground">
              Tick {selected.tickIndex}, {selected.category}{selected.key ? ` [${selected.key}]` : ""}
            </SelectableText>
            <SelectableText className={cn("font-mono break-all whitespace-pre-wrap", isError(selected) && "text-destructive")}>{selected.text}</SelectableText>
          </div>
          <TraceCopyButton label="Copy Message" text={selected.text} />
        </div>
      ) : null}
    </div>
  );
}
