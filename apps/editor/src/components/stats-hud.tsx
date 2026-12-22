import { memo, useEffect, useRef, useState, type MouseEvent } from "react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import {
  STAT_GROUP_LABELS,
  STATS_GRAPH,
  STATS_GRAPH_INTERVAL_MS,
  STATS_GRAPH_WIDTH,
  statsGraphPaths,
  statsHudModel,
  withGraphSample,
  type StatGroup,
  type StatsGraphSample,
  type StatsHudMetric,
} from "@haptic/debugger";
import type { HostMemoryStats } from "@haptic/vfs";
import { drawCallCeilingWarning, geometryByteCeilingWarning, type RenderDiagnostics } from "@haptic/render";
import { Button } from "@haptic/ui/components/button";
import { cn } from "@haptic/ui/lib/utils";
import { IconActionButton } from "./icon-action-button";

export type StatsHudProps = {
  fps: number;
  /** Mean script time per game frame. */
  scriptMs: number;
  /** Mean physics time per game frame, all of its steps. */
  physicsMs: number;
  /** The interval game frames are paced at (0 or absent until measured): the budget is this less 1 ms. */
  frameIntervalMs?: number;
  framesPerSecond?: number;
  physicsStepsPerSecond?: number;
  physicsStepMs?: number;
  /** Snapshot publish ms; shown apart from the script/physics tick budget. */
  publishMs?: number;
  /** The last tick's ms per timed phase, for `stat unit`. */
  phaseMs?: readonly number[];
  memoryBytes?: number;
  hostMemory?: HostMemoryStats | null;
  geometryBytes?: number;
  meshCount?: number;
  textureCount?: number;
  draws?: number;
  rendering?: RenderDiagnostics;
  bridgeMessagesPerSec?: number;
  liveActors?: number;
  snapshotCapacity?: number;
  ticks?: number;
  collectableObjects?: number;
  garbageCollectionMs?: number;
  /** Its card, with the graph and the numbers; without it, and without a section, the plain frame rate. */
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  /** Optional sections enabled with `stat <group>`, in display order. */
  groups?: readonly StatGroup[];
  /** Shows or hides every section; without it only `stat <group>` does. */
  onDetailsToggle?: (open: boolean) => void;
  /** False while a parent keeps the card mounted but hidden; its graph stops sampling. */
  visible?: boolean;
};

/** Test ids the e2e suites read; every other metric is `stats-hud-<id>`. */
const METRIC_TEST_IDS: Readonly<Record<string, string>> = {
  "frame-ms": "play-frame-ms",
  "script-ms": "play-script-ms",
  "physics-ms": "play-physics-ms",
  "publish-ms": "play-publish-ms",
};

/** Raw values the e2e suites read from data attributes. */
const METRIC_RAW_ATTRIBUTES: Readonly<Record<string, `data-${string}`>> = {
  "script-ms": "data-ms",
  "physics-ms": "data-ms",
  "publish-ms": "data-ms",
  draws: "data-draws",
};

/** What each of the graph's colors stands for. */
const METRIC_SWATCH: Readonly<Record<string, string>> = { "script-ms": "bg-trace-script", "physics-ms": "bg-tick-physics" };

/** A name with its number at the end of its half of the line, or of the whole line. */
function Metric({ metric }: { metric: StatsHudMetric }) {
  const rawAttribute = METRIC_RAW_ATTRIBUTES[metric.id];
  const swatch = METRIC_SWATCH[metric.id];
  return (
    <div
      data-testid={METRIC_TEST_IDS[metric.id] ?? `stats-hud-${metric.id}`}
      className={cn("flex min-w-0 gap-x-1.5", metric.span && "col-span-2", metric.span === "text" ? "flex-col" : "items-baseline justify-between")}
      {...(rawAttribute && metric.raw !== undefined ? { [rawAttribute]: String(metric.raw) } : {})}
    >
      {metric.label ? (
        <span className={cn("truncate", metric.warn ? "text-destructive" : "text-muted-foreground")}>
          {swatch ? <span className={cn("mr-1 inline-block size-1.5 rounded-[1px] align-middle", swatch)} aria-hidden="true" /> : null}
          {metric.label}
        </span>
      ) : null}
      <span className={cn("shrink-0", metric.span === "text" && "shrink whitespace-normal", metric.warn && "text-destructive")}>{metric.text}</span>
    </div>
  );
}

const CARD = "max-w-full shrink-0 rounded-lg border border-foreground/10 bg-sidebar/85 px-2.5 py-1.5 text-[11px] leading-4 whitespace-nowrap text-foreground tabular-nums shadow-md backdrop-blur-lg";
const WIDE = "w-60";
const GRID = "grid grid-cols-2 gap-x-3";
/** Its buttons: small to see, with a finger's press area around them, and as quiet when they opened something. */
const PRESS = "pointer-events-auto relative text-muted-foreground hover:bg-foreground/10 aria-expanded:bg-transparent aria-expanded:text-muted-foreground aria-expanded:hover:bg-foreground/10 aria-expanded:hover:text-foreground pointer-coarse:after:absolute";
/** A press on them leaves the keyboard with the game. */
const keepKeyboard = (event: MouseEvent) => event.preventDefault();

/** Every recent tick against the dashed budget line, newest at the right. */
function BudgetGraph({ samples, budgetMs }: { samples: readonly StatsGraphSample[]; budgetMs: number }) {
  const paths = statsGraphPaths(samples, budgetMs);
  return (
    <svg
      viewBox={`0 0 ${STATS_GRAPH_WIDTH} ${STATS_GRAPH.height}`}
      preserveAspectRatio="none"
      className="my-1 block h-6 w-full"
      data-testid="stats-hud-graph"
      data-samples={samples.length}
      aria-hidden="true"
    >
      <path d={paths.script} className="fill-trace-script" />
      <path d={paths.physics} className="fill-tick-physics" />
      <path d={paths.over} className="fill-destructive" data-over={paths.over ? "" : undefined} />
      <line x1={0} x2={STATS_GRAPH_WIDTH} y1={STATS_GRAPH.budgetY} y2={STATS_GRAPH.budgetY} strokeDasharray="3 3" className="stroke-foreground/35" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

const PACE_TONE = { "on-time": "text-foreground", slow: "text-(--warning)", late: "text-destructive" } as const;

/**
 * Play Stats: the plain frame rate and frame time in one line. Its arrow opens the card, with the last ticks against
 * their budget and the six numbers that say where the time goes; Details, or `stat <group>` in the Console, adds a card
 * for each section under it. The cards fill the height they have, then a next column where there is room. They take no
 * press but their buttons', so the game plays on underneath. Memoized: the Play overlay keeps this mounted while hidden
 * and sets its values only while it shows, so overlay renders that change none skip it.
 */
export const StatsHud = memo(function StatsHud({
  expanded = false,
  onExpandedChange,
  groups = [],
  onDetailsToggle,
  visible = true,
  hostMemory,
  ...input
}: StatsHudProps) {
  const { fps, scriptMs, physicsMs, geometryBytes, draws } = input;
  const latest = useRef<StatsGraphSample>({ scriptMs, physicsMs });
  latest.current = { scriptMs, physicsMs };
  const [samples, setSamples] = useState<readonly StatsGraphSample[]>([{ scriptMs, physicsMs }]);

  useEffect(() => {
    if (!visible) return;
    const id = window.setInterval(() => setSamples((previous) => withGraphSample(previous, latest.current)), STATS_GRAPH_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [visible]);

  const model = statsHudModel({
    ...input,
    jsHeapBytes: hostMemory?.jsHeapBytes,
    appFootprintBytes: hostMemory?.appFootprintBytes,
    appAvailableBytes: hostMemory?.appAvailableBytes,
    systemAvailableBytes: hostMemory?.systemAvailableBytes,
    rendererProcessBytes: hostMemory?.rendererProcessBytes,
    gpuProcessBytes: hostMemory?.gpuProcessBytes,
    geometryHigh: geometryBytes != null && geometryByteCeilingWarning(geometryBytes) !== null,
    drawsHigh: draws != null && drawCallCeilingWarning(draws) !== null,
  }, groups);
  const [frameTime, ...numbers] = model.frame;
  const detailed = groups.length > 0;
  const open = expanded || detailed;

  return (
    <div
      className="pointer-events-none flex h-full flex-col flex-wrap content-start gap-1.5 @max-2xl/play-bar:flex-nowrap @max-2xl/play-bar:overflow-hidden"
      data-testid="stats-hud"
      data-groups={groups.join(" ")}
      data-budget-ms={model.budgetMs.toFixed(2)}
    >
      <div className={cn(CARD, open ? WIDE : "w-fit")}>
        <div className="flex items-baseline gap-2">
          <span data-testid="play-fps" data-fps={String(fps)}>
            <span className={cn("mr-1 text-base leading-5 font-semibold", PACE_TONE[model.pace])}>{fps}</span>
            <span className="text-muted-foreground">FPS</span>
          </span>
          <span className="ml-auto text-muted-foreground">{frameTime ? <Metric metric={frameTime} /> : null}</span>
          {onExpandedChange ? (
            <IconActionButton
              variant="ghost"
              size="icon-xs"
              className={cn(PRESS, "-mr-1.5 size-5 self-center pointer-coarse:after:-inset-3")}
              label={open ? "Show FPS Only" : "Show Timings"}
              aria-expanded={open}
              data-testid="stats-hud-expand"
              onMouseDown={keepKeyboard}
              onClick={() => {
                if (detailed) onDetailsToggle?.(false);
                onExpandedChange(!open);
              }}
            >
              {open ? <ChevronUpIcon /> : <ChevronDownIcon />}
            </IconActionButton>
          ) : null}
        </div>
        {open ? <>
          <BudgetGraph samples={samples} budgetMs={model.budgetMs} />
          <div className={GRID} data-testid="stats-hud-numbers">{numbers.map((metric) => <Metric key={metric.id} metric={metric} />)}</div>
          {onDetailsToggle ? (
            <Button
              variant="ghost"
              size="xs"
              className={cn(PRESS, "-mx-[7px] mt-0.5 h-5 gap-1 px-1.5 text-[11px] font-normal pointer-coarse:after:-inset-x-1 pointer-coarse:after:-top-1 pointer-coarse:after:-bottom-3")}
              aria-expanded={detailed}
              data-testid="stats-hud-details"
              onMouseDown={keepKeyboard}
              onClick={() => {
                // A section the console added may have opened the card; it stays when the sections go.
                if (!expanded) onExpandedChange?.(true);
                onDetailsToggle(!detailed);
              }}
            >
              Details{detailed ? <ChevronUpIcon data-icon="inline-end" /> : <ChevronDownIcon data-icon="inline-end" />}
            </Button>
          ) : null}
        </> : null}
      </div>
      {model.rows.map(({ group, metrics }) => (
        <section key={group} className={cn(CARD, WIDE)} aria-label={STAT_GROUP_LABELS[group]} data-testid={`stats-hud-group-${group}`}>
          <h3 className="font-semibold">{STAT_GROUP_LABELS[group]}</h3>
          {metrics.length
            ? <div className={GRID}>{metrics.map((metric) => <Metric key={metric.id} metric={metric} />)}</div>
            : <p className="text-muted-foreground">Unavailable</p>}
        </section>
      ))}
    </div>
  );
});
