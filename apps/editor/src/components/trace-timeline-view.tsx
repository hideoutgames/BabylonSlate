import { useEffect, useMemo, useRef, useState, type ComponentProps, type RefObject } from "react";
import type { TracePayload } from "@haptic/debugger";
import { gameFrameBudgetMs } from "@haptic/debugger";
import { LabelHint, NumberField, TimelineChart, type TimelineMarker, type TimelineTrack } from "@haptic/editor-kit";
import { Slider } from "@haptic/ui/components/slider";
import { cn } from "@haptic/ui/lib/utils";
import { ChevronLeftIcon, ChevronRightIcon, ChevronsLeftIcon, ChevronsRightIcon, InfoIcon, Maximize2Icon, ZoomInIcon, ZoomOutIcon } from "lucide-react";
import { frameTickMs, traceLoss, traceRetentionSummary } from "../lib/trace-view";
import { IconActionButton } from "./icon-action-button";
import { TraceEmptyState } from "./trace-inspection-controls";

/** The chart's markers row and time axis, under its track. */
const CHART_ROWS_PX = 18 + 20;
const MIN_TRACK_PX = 56;
const MAX_TRACK_PX = 640;

/** The height of an element's box; 0 before it is laid out. */
function useElementHeight(ref: RefObject<HTMLElement | null>): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    setHeight(element.clientHeight);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setHeight(element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return height;
}

function Step(props: Omit<ComponentProps<typeof IconActionButton>, "variant" | "size">) {
  return <IconActionButton {...props} variant="ghost" size="icon-sm" className="pointer-coarse:size-[var(--touch-control)]" />;
}

/** What a tick took, its color the chart's. */
function Cost({ label, ms, swatch }: { label: string; ms: number; swatch: string }) {
  return <span className="flex items-center gap-1.5">
    <span className={cn("size-2 rounded-[2px]", swatch)} aria-hidden="true" />
    <span className="text-muted-foreground">{label}</span>{ms.toFixed(2)}
  </span>;
}

/**
 * The Trace document's Timeline: the chosen tick's time against its budget in one line, every recorded tick on a chart
 * that fills the window, and a line to step and scrub through them.
 */
export function TraceTimelineView({
  payload,
  index,
  onIndexChange,
  windowSize,
  onWindowSizeChange,
}: {
  payload: TracePayload;
  index: number;
  onIndexChange: (index: number) => void;
  windowSize: number | null;
  onWindowSizeChange: (size: number | null) => void;
}) {
  const chart = useRef<HTMLDivElement>(null);
  const chartHeight = useElementHeight(chart);
  const length = payload.frames.length;
  const max = Math.max(0, length - 1);
  const frame = payload.frames[index];
  const tickMs = frame ? frameTickMs(frame) : 0;
  // The trace is judged by the frame interval it was recorded at.
  const budget = gameFrameBudgetMs(payload.frameIntervalMs);
  const count = Math.min(length, windowSize ?? length);
  const start = Math.max(0, Math.min(length - count, index - Math.floor(count / 2)));
  const end = start + count - 1;
  const { tracks, markers } = useMemo(() => traceTimeline(payload), [payload]);
  /** The trace's time at the end of each tick, in seconds. */
  const times = useMemo(() => {
    let total = 0;
    return payload.frames.map((entry) => (total += entry.deltaSeconds));
  }, [payload]);
  const slow = useMemo(() => payload.frames.flatMap((entry, i) => (frameTickMs(entry) > budget ? [i] : [])), [budget, payload]);
  const previousSlow = slow.findLast((i) => i < index);
  const nextSlow = slow.find((i) => i > index);
  const loss = traceLoss(payload);
  const domain = useMemo((): [number, number] => [start - 0.5, end + 0.5], [end, start]);
  const seconds = (at: number) => `${(times[Math.min(end, Math.max(start, Math.round(at)))] ?? 0).toFixed(2)} s`;
  const tickLabel = (at: number) => `Tick ${payload.frames[Math.min(end, Math.max(start, Math.round(at)))]?.tickIndex ?? "?"}, ${seconds(at)}`;

  if (!frame) return <div className="h-full" data-testid="trace-playback"><TraceEmptyState title="No Recorded Ticks" /></div>;
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="trace-playback">
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 px-2 text-xs tabular-nums">
        <div className="flex min-h-8 flex-wrap items-center gap-x-4" data-testid="trace-frame-summary">
          <Cost label="Script" ms={frame.scriptMs} swatch="bg-trace-script" />
          <Cost label="Physics" ms={frame.physicsMs} swatch="bg-trace-physics" />
          <span className={cn(tickMs > budget && "text-destructive")}>
            {tickMs.toFixed(2)} <span className="text-muted-foreground">of {budget.toFixed(2)} ms</span>
          </span>
        </div>
        <div className="ml-auto flex items-center">
          {loss ? <span className="mr-2 text-(--warning)" data-testid="trace-loss">{loss}</span> : null}
          <span className={cn("mr-1", slow.length ? "text-destructive" : "text-muted-foreground")}>{slow.length} Slow</span>
          <Step label="Previous Slow Tick" disabled={previousSlow === undefined} onClick={() => { if (previousSlow !== undefined) onIndexChange(previousSlow); }}><ChevronsLeftIcon /></Step>
          <Step label="Next Slow Tick" disabled={nextSlow === undefined} onClick={() => { if (nextSlow !== undefined) onIndexChange(nextSlow); }}><ChevronsRightIcon /></Step>
          <Step label="Zoom In" disabled={count <= 1} onClick={() => onWindowSizeChange(Math.max(1, Math.ceil(count / 2)))}><ZoomInIcon /></Step>
          <Step label="Zoom Out" disabled={count >= length} onClick={() => onWindowSizeChange(count * 2 >= length ? null : count * 2)}><ZoomOutIcon /></Step>
          <Step label="Show All Ticks" disabled={windowSize === null} onClick={() => onWindowSizeChange(null)}><Maximize2Icon /></Step>
          <LabelHint underline={false} hint={`${length} ticks in ${(times[max] ?? 0).toFixed(2)} s. ${traceRetentionSummary(payload)}`}>
            <span className="flex size-7 items-center justify-center text-muted-foreground" data-testid="trace-about"><InfoIcon className="size-3.5" /><span className="sr-only">About This Trace</span></span>
          </LabelHint>
        </div>
      </div>
      <div ref={chart} className="min-h-24 flex-1 overflow-hidden border-y" data-testid="trace-playback-graph" data-range={`${start}-${end}`}>
        <TimelineChart
          plain
          tracks={tracks}
          markers={markers}
          domain={domain}
          selected={{ track: "ticks", index }}
          onSelect={(selection) => onIndexChange(selection.index)}
          formatTime={tickLabel}
          trackHeight={Math.min(MAX_TRACK_PX, Math.max(MIN_TRACK_PX, chartHeight - CHART_ROWS_PX))}
          aria-label="Script and Physics Tick Times"
          className="border-b-0 bg-transparent"
        />
      </div>
      <div className="flex shrink-0 items-center gap-1 px-2 py-1 text-xs text-muted-foreground tabular-nums">
        <Step label="Previous Tick" disabled={index === 0} onClick={() => onIndexChange(index - 1)}><ChevronLeftIcon /></Step>
        <span aria-hidden="true">Tick</span>
        <div className="w-16 shrink-0">
          <NumberField value={frame.tickIndex} min={payload.frames[0]!.tickIndex} max={payload.frames[max]!.tickIndex} inputMode="numeric" aria-label="Tick Number"
            data-testid="trace-playback-frame" onChange={(tick) => onIndexChange(indexOfTick(payload, tick))} />
        </div>
        <Step label="Next Tick" disabled={index === max} onClick={() => onIndexChange(index + 1)}><ChevronRightIcon /></Step>
        <Slider
          className="mx-2"
          min={0}
          max={Math.max(1, max)}
          step={1}
          value={index}
          disabled={max === 0}
          aria-label="Tick"
          data-testid="trace-playback-scrubber"
          onValueChange={(value) => {
            const next = Array.isArray(value) ? value[0] : value;
            if (typeof next === "number") onIndexChange(next);
          }}
        />
        <span className="shrink-0" data-testid="trace-playback-time">{(times[index] ?? 0).toFixed(2)} / {(times[max] ?? 0).toFixed(2)} s</span>
      </div>
    </div>
  );
}

/** The recorded tick with a number, or the first after it. */
function indexOfTick(payload: TracePayload, tick: number): number {
  const index = payload.frames.findIndex((frame) => frame.tickIndex >= tick);
  return index < 0 ? payload.frames.length - 1 : index;
}

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** One Ticks track (script and physics, stacked, against the tick budget) on a frame-index axis, and a marker for each frame that recorded logs, prints or input. */
function traceTimeline(payload: TracePayload): { tracks: TimelineTrack[]; markers: TimelineMarker[] } {
  const frames = payload.frames;
  const times = frames.map((_, index) => index);
  const tracks: TimelineTrack[] = [{
    id: "ticks",
    label: "Ticks",
    unit: "ms",
    times,
    threshold: gameFrameBudgetMs(payload.frameIntervalMs),
    segments: [
      { label: "Script", color: "--trace-script", values: frames.map((frame) => Math.max(0, frame.scriptMs)) },
      { label: "Physics", color: "--trace-physics", values: frames.map((frame) => Math.max(0, frame.physicsMs)) },
    ],
  }];
  const markers: TimelineMarker[] = [];
  frames.forEach((frame, index) => {
    const parts = [
      frame.logs.length ? plural(frame.logs.length, "Log") : "",
      frame.prints.length ? plural(frame.prints.length, "Print") : "",
      frame.inputEvents?.length ? plural(frame.inputEvents.length, "Input") : "",
    ].filter(Boolean);
    if (parts.length) markers.push({ atMs: index, label: parts.join(", "), color: "--foreground" });
  });
  return { tracks, markers };
}
