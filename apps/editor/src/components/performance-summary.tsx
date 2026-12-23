import { useMemo, useState, type ReactNode } from "react";
import {
  summarizePerformanceColumn,
  summarizePerformanceColumns,
  TICK_TIMING_PHASE_LABELS,
  TICK_TIMING_PHASES,
  type PerformanceProfile,
} from "@haptic/debugger";
import { DisclosureSection, LabelHint, TimelineChart, type TimelineTrack } from "@haptic/editor-kit";
import { cn } from "@haptic/ui/lib/utils";
import { performanceLimit, performanceOverview, type PerformanceLimit, type PerformanceOverview, type TimeBreakdown } from "../lib/performance-overview";
import { formatRecorded as format, frameBudget, recordedFrameIntervalMs, streamColumn, tickBudget } from "../lib/performance-timeline-model";
import { recordFacts } from "../lib/recorded-facts";
import { Facts } from "./diagnostic-facts";

/** The colors of a breakdown's parts: the tick phases keep theirs from the Timeline. */
const PART_CLASS: Readonly<Record<string, string>> = {
  gameInstanceMs: "bg-tick-game-instance",
  sceneSubsystemsMs: "bg-tick-scene-subsystems",
  actorsMs: "bg-tick-actors",
  componentsMs: "bg-tick-components",
  objectsMs: "bg-tick-objects",
  physicsMs: "bg-tick-physics",
  postPhysicsMs: "bg-tick-post-physics",
  sceneSystemsMs: "bg-tick-scene-systems",
  garbageCollectionMs: "bg-tick-garbage-collection",
  preparationMs: "bg-trace-physics",
  submissionMs: "bg-trace-script",
  copyMs: "bg-tick-garbage-collection",
};
const formatFps = (value: number) => value.toFixed(value < 10 ? 1 : 0);
const percent = (part: number, whole: number) => (whole ? `${(part / whole * 100).toFixed(1)}%` : "0.0%");

/** One leading figure: its name over its value, with what it is measured against beside it. */
function Figure({ label, hint, value, unit, detail, tone }: {
  label: string;
  /** What the figure means, in the label's tooltip. */
  hint: string;
  value: string;
  unit?: string;
  detail: ReactNode;
  tone?: "warning" | "destructive";
}) {
  return <div className="flex min-w-0 flex-col px-3 py-1">
    <dt className="truncate text-[11px] leading-4 text-muted-foreground"><LabelHint hint={hint}><span>{label}</span></LabelHint></dt>
    <dd className="flex min-w-0 items-baseline gap-1.5 text-xs leading-5 text-muted-foreground tabular-nums">
      <span className={cn("shrink-0 text-[15px] font-semibold text-foreground", tone === "warning" && "text-(--warning)", tone === "destructive" && "text-destructive")}>
        {value}{unit ? <span className="ml-1 text-xs font-normal text-muted-foreground">{unit}</span> : null}
      </span>
      <span className="truncate">{detail}</span>
    </dd>
  </div>;
}

/** How far this recording's value is from the compared one's; colored when it moved by a hundredth or more. */
function Before({ before, after, less }: { before: number; after: number; /** Smaller is better. */ less?: boolean }) {
  const change = before ? (after - before) / before : 0;
  const worse = less ? change > 0 : change < 0;
  return <span className={cn(Math.abs(change) >= 0.01 && (worse ? "text-destructive" : "text-(--success)"))}>
    {change >= 0 ? "+" : ""}{(change * 100).toFixed(1)}%
  </span>;
}

function Figures({ now, before }: { now: PerformanceOverview; before: PerformanceOverview | null }) {
  const { slowFrames, tick } = now;
  const share = slowFrames.total ? slowFrames.count / slowFrames.total : 0;
  const gpu = "ms" in now.gpu ? now.gpu.ms : null;
  const gpuBefore = before && "ms" in before.gpu ? before.gpu.ms : null;
  return <dl className="grid grid-cols-2 rounded-[10px] bg-card py-0.5 @2xl/play-panel:grid-cols-5 @2xl/play-panel:divide-x @2xl/play-panel:divide-border/60" data-testid="profile-figures">
    <Figure label="Frame Rate" hint="At the median frame time: half of the frames came at least this fast."
      value={now.frameRate ? formatFps(now.frameRate.fps) : "–"} unit="FPS"
      detail={now.frameRate && before?.frameRate ? <Before before={before.frameRate.fps} after={now.frameRate.fps} /> : now.frameRate ? `${format(now.frameRate.ms, 1)} ms` : null} />
    <Figure label="1% Low" hint="One frame in a hundred took at least this long. It shows the stutter an even frame rate hides."
      value={now.lowFrameRate ? formatFps(now.lowFrameRate.fps) : "–"} unit="FPS"
      detail={now.lowFrameRate && before?.lowFrameRate ? <Before before={before.lowFrameRate.fps} after={now.lowFrameRate.fps} /> : now.lowFrameRate ? `${format(now.lowFrameRate.ms, 1)} ms` : null} />
    <Figure label="Slow Frames" hint={`Frames that took longer than ${format(slowFrames.budgetMs)} ms: the interval the game was paced at and a little more, as frames that keep their pace still vary.`}
      value={String(slowFrames.count)} tone={share >= 0.05 ? "destructive" : share > 0 ? "warning" : undefined}
      detail={before ? `${before.slowFrames.count} before` : `of ${slowFrames.total}`} />
    <Figure label="Script and Physics" hint={`What the game's own work took in the median tick, beside what one frame leaves for it.${tick ? ` ${tick.slow} of ${tick.total} ticks took longer.` : ""}`}
      value={tick ? format(tick.ms) : "–"} unit="ms" tone={tick && tick.ms > tick.budgetMs ? "destructive" : undefined}
      detail={tick && before?.tick ? <Before before={before.tick.ms} after={tick.ms} less /> : tick ? `of ${format(tick.budgetMs, 1)}` : null} />
    <Figure label="GPU" hint={"reason" in now.gpu ? now.gpu.reason : "The median time the GPU took. It is measured for the whole engine, apart from the frames."}
      value={gpu === null ? "–" : format(gpu)} unit={gpu === null ? undefined : "ms"}
      detail={gpu === null ? "not measured" : gpuBefore !== null ? <Before before={gpuBefore} after={gpu} less /> : null} />
  </dl>;
}

/** An average tick or frame as one bar: its parts, and the time left of what it could spend. */
function Breakdown({ title, unit, time }: { title: string; unit: string; time: TimeBreakdown }) {
  const whole = Math.max(time.totalMs, time.budgetMs);
  const over = time.totalMs > time.budgetMs;
  return <div className="flex min-w-0 flex-col gap-1" role="group" aria-label={title}>
    <div className="flex items-baseline justify-between gap-3">
      <span>{title} <span className="text-muted-foreground">{unit}</span></span>
      <span className={cn("tabular-nums", over && "text-destructive")}>{format(time.totalMs)} <span className="text-muted-foreground">of {format(time.budgetMs)} ms</span></span>
    </div>
    <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
      {time.parts.map((part) => <span key={part.id} className={cn("min-w-px", PART_CLASS[part.id] ?? "bg-muted-foreground/60")}
        style={{ width: `${part.ms / whole * 100}%` }} title={`${part.label} ${format(part.ms)} ms`} />)}
    </div>
    <ul className="flex flex-wrap gap-x-3">
      {time.parts.map((part) => <li key={part.id} className="flex items-center gap-1.5 whitespace-nowrap">
        <span className={cn("size-2 rounded-[2px]", PART_CLASS[part.id] ?? "bg-muted-foreground/60")} aria-hidden="true" />
        <span className="text-muted-foreground">{part.label}</span>
        <span className="tabular-nums">{format(part.ms)}</span>
      </li>)}
    </ul>
  </div>;
}

/** What holds the frame rate back, in a sentence. */
const LIMIT_TEXT: Readonly<Record<PerformanceLimit, string>> = {
  game: "Scripts and physics take longer than a frame leaves for them. The Scripts view lists what they ran.",
  rendering: "Preparing and submitting frames takes longer than a frame. Fewer draw calls shorten it.",
  gpu: "Frames are late although both finish in time, which usually means the GPU sets the pace.",
};

function Card({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return <section className="flex min-w-0 flex-col gap-1 rounded-[10px] bg-card px-3 py-1.5 text-xs" aria-label={title}>
    <div className="flex items-baseline justify-between gap-3">
      <h3 className="font-semibold">{title}</h3>
      {aside ? <span className="truncate text-muted-foreground">{aside}</span> : null}
    </div>
    {children}
  </section>;
}

type Statistics = ReturnType<typeof summarizePerformanceColumn>;
type Measurement = { label: string; values: Statistics; budget?: number; part?: boolean };
type MeasurementGroup = { title: string; unit: string; rows: Measurement[] };

/** Every measured population, grouped by where it was measured. */
function measurementGroups(profile: PerformanceProfile): MeasurementGroup[] {
  const frameMs = frameBudget(profile);
  const tickMs = tickBudget(profile);
  const frame = (label: string, column: string, budget?: number): Measurement => ({ label, values: summarizePerformanceColumn(profile.frames, column, budget), budget });
  const tick = (label: string, column: string, part = false): Measurement => ({ label, values: summarizePerformanceColumn(profile.ticks, column), part });
  return [
    { title: "Rendering", unit: "per frame", rows: [
      frame("Frame Time", "intervalMs", frameMs), frame("Preparation", "preparationMs"), frame("Submission", "submissionMs"), frame("Copy", "copyMs"),
    ] },
    { title: "Game", unit: "per tick", rows: [
      { label: "Script and Physics", values: summarizePerformanceColumns(profile.ticks, ["scriptMs", "physicsMs"], tickMs), budget: tickMs },
      tick("Script", "scriptMs"),
      ...TICK_TIMING_PHASES.filter((phase) => phase !== "physics").map((phase) => tick(TICK_TIMING_PHASE_LABELS[phase], `${phase}Ms`, true)),
      tick("Physics", "physicsMs"), tick("Snapshot", "publishMs"), tick("Other", "otherMs"),
    ] },
    ...(profile.identity.gpuTiming === "unpaired" ? [{ title: "GPU", unit: "whole engine, apart from the frames", rows: [
      { label: "GPU Time", values: summarizePerformanceColumn(profile.gpu, "durationMs") },
    ] }] : []),
  ];
}

const TH = "h-7 border-b px-2 font-medium whitespace-nowrap text-muted-foreground";
const TD = "px-2 text-right tabular-nums";
const PERCENTILES = ["median", "p95", "p99", "maximum"] as const;
const COLUMNS: ReadonlyArray<readonly [label: string, help: string]> = [
  ["Samples", "How many were measured"],
  ["Median", "Half of the samples took this long or less"],
  ["p95", "95% of the samples took this long or less"],
  ["p99", "99% of the samples took this long or less"],
  ["Slowest", "The slowest sample"],
  ["Over Budget", "Samples slower than their budget"],
];

/** Median and p95 as one bar with a whisker to the slowest sample, on the group's scale. */
function DistributionBar({ values, scale, budget }: { values: Statistics; scale: number; budget?: number }) {
  if (values.median == null || values.p95 == null || values.maximum == null) return null;
  const x = (value: number) => `${Math.min(100, value / scale * 100)}%`;
  return <div className="relative h-3 w-full" aria-hidden="true">
    <span className="absolute top-1/2 h-px bg-muted-foreground/50" style={{ left: x(values.p95), width: `calc(${x(values.maximum)} - ${x(values.p95)})` }} />
    <span className="absolute top-1/2 h-2 w-px -translate-y-1/2 bg-muted-foreground/70" style={{ left: x(values.maximum) }} />
    <span className="absolute top-0.5 bottom-0.5 left-0 rounded-r-[2px] bg-trace-script/35" style={{ width: x(values.p95) }} />
    <span className={cn("absolute top-0.5 bottom-0.5 left-0 rounded-r-[2px]", budget !== undefined && values.p95 > budget ? "bg-destructive/80" : "bg-trace-script")} style={{ width: x(values.median) }} />
    {budget !== undefined ? <span className="absolute -top-0.5 -bottom-0.5 w-px bg-destructive" style={{ left: x(budget) }} /> : null}
  </div>;
}

/** A value then and now, and its change; slower is marked, faster is not. */
function Change({ before, after }: { before: number | null; after: number | null }) {
  const delta = before != null && after != null ? after - before : null;
  const relative = delta != null && before ? ` (${delta >= 0 ? "+" : ""}${(delta / before * 100).toFixed(1)}%)` : "";
  return <>
    <span className="whitespace-nowrap">{format(before)} → {format(after)}</span>
    {delta == null ? null : <span className={cn("block text-[11px]", delta > 0 ? "text-destructive" : "text-muted-foreground")}>
      {delta >= 0 ? "+" : ""}{format(delta)}{relative}
    </span>}
  </>;
}

function Measurements({ groups, before }: { groups: readonly MeasurementGroup[]; before: ReadonlyMap<string, Statistics> | null }) {
  return <div className="overflow-x-auto"><table className="w-full border-collapse text-left text-xs">
    <caption className="caption-bottom pt-1.5 text-left text-xs text-muted-foreground">Times in milliseconds. Frames and ticks are measured apart.</caption>
    <thead><tr>
      <th className={cn(TH, "pl-0")}>Measurement</th>
      {COLUMNS.map(([label, help]) => <th key={label} title={help} className={cn(TH, "text-right")}>{label}</th>)}
      {before ? null : <th className={cn(TH, "w-[22%]")} title="Bar: median and p95. Whisker: the slowest sample. Red line: the budget.">Distribution</th>}
    </tr></thead>
    {groups.map((group) => {
      const scale = Math.max(...group.rows.map(({ values, budget }) => Math.max(values.maximum ?? 0, budget ?? 0))) * 1.05 || 1;
      return <tbody key={group.title}>
        <tr className="h-8 align-bottom"><th colSpan={before ? 7 : 8} className="pb-1 font-semibold">{group.title} <span className="font-normal text-muted-foreground">{group.unit}</span></th></tr>
        {group.rows.map(({ label, values, budget, part }) => {
          const was = before?.get(label) ?? null;
          return <tr key={label} className="h-7 border-t border-border/50 hover:bg-accent/50" data-testid={before ? "profile-compare-row" : "profile-row"}>
            <th className={cn("font-normal whitespace-nowrap", part && "pl-4 text-muted-foreground")}>{label}</th>
            <td className={cn(TD, "text-muted-foreground")}>{before ? `${was?.count ?? "–"} → ${values.count}` : values.count}</td>
            {PERCENTILES.map((key) => <td key={key} className={cn(TD, !before && budget !== undefined && values[key] != null && values[key]! > budget && "text-destructive")}>
              {before ? <Change before={was?.[key] ?? null} after={values[key]} /> : format(values[key])}
            </td>)}
            <td className={cn(TD, (before ? (values.overBudgetCount ?? 0) > (was?.overBudgetCount ?? 0) : values.overBudgetCount) ? "text-destructive" : "text-muted-foreground")}>
              {values.overBudgetCount == null ? "–" : before ? `${was?.overBudgetCount ?? "–"} → ${values.overBudgetCount}`
                : `${values.overBudgetCount} (${percent(values.overBudgetCount, values.count)})`}
            </td>
            {before ? null : <td className="px-2"><DistributionBar values={values} scale={scale} budget={budget} /></td>}
          </tr>;
        })}
      </tbody>;
    })}
  </table></div>;
}

/**
 * A recording at a glance: its leading figures, every frame against its budget, and what an average tick and frame
 * spent their time on. All measurements and the recording's own details fold out below. With a `baseline` each figure
 * and measurement shows the value then and now.
 */
export function PerformanceSummary({ profile, baseline, onOpenFrame, roomy = false }: {
  profile: PerformanceProfile;
  baseline?: { label: string; profile: PerformanceProfile } | null;
  /** Shows a frame in the Timeline. */
  onOpenFrame?: (index: number) => void;
  /** It has a tall window: a taller chart, and all measurements open. */
  roomy?: boolean;
}) {
  const [measurementsOpen, setMeasurementsOpen] = useState<boolean | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const now = useMemo(() => performanceOverview(profile), [profile]);
  const before = useMemo(() => (baseline ? performanceOverview(baseline.profile) : null), [baseline]);
  const groups = useMemo(() => measurementGroups(profile), [profile]);
  const beforeValues = useMemo(() => baseline
    ? new Map(measurementGroups(baseline.profile).flatMap((group) => group.rows.map((row) => [row.label, row.values] as const)))
    : null, [baseline]);
  const limit = performanceLimit(now);
  const budget = frameBudget(profile);
  const track = useMemo((): TimelineTrack => ({
    id: "frames", label: "Frames", unit: "ms", threshold: budget, times: streamColumn(profile.frames, "completedAtMs"),
    segments: [{ label: "Frame Time", color: "--trace-script", values: streamColumn(profile.frames, "intervalMs") }],
  }), [budget, profile]);
  return <div className="flex flex-col gap-1.5 p-2" data-testid="profile-summary">
    <Figures now={now} before={before} />
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5 @4xl/play-panel:grid-cols-2">
      <Card title="Frame Time" aside={before ? `Compared with ${baseline!.label}` : undefined}>
        <TimelineChart plain tracks={[track]} domain={[0, Math.max(profile.durationMs, 1)]} trackHeight={roomy ? 128 : 88} onSelect={({ index }) => onOpenFrame?.(index)}
          className="-mb-1 border-b-0 bg-transparent"
          aria-label={`Frame time: ${profile.frames.count} frames`} />
      </Card>
      <Card title="Where the Time Goes" aside="On average">
        <div className="flex flex-col gap-2">
          {now.ticks ? <Breakdown title="Game" unit="per tick" time={now.ticks} /> : null}
          {now.frames ? <Breakdown title="Rendering" unit="per frame" time={now.frames} /> : null}
          {limit ? <p className="text-muted-foreground" data-testid="profile-limit">{LIMIT_TEXT[limit]}</p> : null}
        </div>
      </Card>
    </div>
    <DisclosureSection title="All Measurements" open={measurementsOpen ?? (roomy || beforeValues !== null)} onOpenChange={setMeasurementsOpen} data-testid="profile-measurements">
      <Measurements groups={groups} before={beforeValues} />
    </DisclosureSection>
    <DisclosureSection title="About This Recording" open={detailsOpen} onOpenChange={setDetailsOpen} data-testid="profile-details">
      <div className="flex flex-col gap-1 px-2 pt-1 text-xs text-muted-foreground">
        <p>The game was paced at a frame every {format(recordedFrameIntervalMs(profile))} ms. A frame counts as slow past {format(budget)} ms, as frames that keep their pace still vary. A tick's budget is that interval less 1 ms, for script and physics together. The game and the rendering run side by side, so their times are not added up.</p>
        <p>Submission includes waiting for the graphics driver, and copying a frame can overlap it. Timings come without a picture of the world, and without heap or video memory.</p>
        <p>{(profile.retainedBytes / 1048576).toFixed(2)} of {(profile.byteBudget / 1048576).toFixed(0)} MiB recorded; {profile.droppedRecords} records dropped.</p>
      </div>
      <Facts title="Session" facts={recordFacts(profile.identity)} columns={3} />
    </DisclosureSection>
  </div>;
}
