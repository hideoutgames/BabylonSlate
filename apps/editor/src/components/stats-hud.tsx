import { Fragment, memo, useEffect, useRef, useState, type MouseEvent } from "react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import {
  STAT_GROUP_LABELS,
  STATS_GRAPH,
  STATS_GRAPH_INTERVAL_MS,
  STATS_GRAPH_WIDTH,
  STATS_HUD_CSS,
  statsGraphPaths,
  statsGraphSample,
  statsHudBlocks,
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
  /** Mean ms per timed phase, for `stat unit`. */
  phaseMs?: readonly number[];
  /** The slowest tick since the last sample, which the graph draws. */
  worstTick?: StatsGraphSample;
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
  /** Its panel, with the graph and the numbers; without it, and without a section, the plain frame rate. */
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  /** Optional sections enabled with `stat <group>`, in display order. */
  groups?: readonly StatGroup[];
  /** Shows or hides every section; without it only `stat <group>` does. */
  onDetailsToggle?: (open: boolean) => void;
  /** False while a parent keeps Stats mounted but hidden; its graph stops sampling. */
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

/** The graph's color for the number, shown before its name. */
const METRIC_KEY: Readonly<Record<string, string>> = { "script-ms": "script", "physics-ms": "physics" };

/** A name with its number at the end of the line. Its props are plain values, so a sample renders only the lines it changed. */
const MetricLine = memo(function MetricLine({ id, label, text, unit, raw, warn, part }: Omit<StatsHudMetric, "parts"> & { part?: boolean }) {
  const rawAttribute = METRIC_RAW_ATTRIBUTES[id];
  return (
    <div
      data-testid={METRIC_TEST_IDS[id] ?? `stats-hud-${id}`}
      className={cn("stats-hud-line", part && "stats-hud-part", label === undefined && "stats-hud-prose")}
      data-warn={warn ? "" : undefined}
      {...(rawAttribute && raw !== undefined ? { [rawAttribute]: String(raw) } : {})}
    >
      {label === undefined ? text : <>
        <span className="stats-hud-label" data-key={METRIC_KEY[id]}>{label}</span>
        <span className="stats-hud-value">{text}{unit ? <span className="stats-hud-unit">{unit}</span> : null}</span>
      </>}
    </div>
  );
});

function MetricLines({ metrics }: { metrics: readonly StatsHudMetric[] }) {
  return metrics.map(({ parts, ...metric }) => (
    <Fragment key={metric.id}>
      <MetricLine {...metric} />
      {parts?.map((part) => <MetricLine key={part.id} {...part} part />)}
    </Fragment>
  ));
}

/** Its buttons: small to see, with a finger's press area around them, and as quiet when they opened something. */
const PRESS = "pointer-events-auto relative rounded-sm [&_svg]:-translate-y-px text-white/60 hover:bg-white/10 hover:text-white aria-expanded:bg-transparent aria-expanded:text-white/60 aria-expanded:hover:bg-white/10 aria-expanded:hover:text-white pointer-coarse:after:absolute";
/** A press on them leaves the keyboard with the game. */
const keepKeyboard = (event: MouseEvent) => event.preventDefault();

/** Every recent tick against the dashed budget line, newest at the right. */
function BudgetGraph({ samples, budgetMs }: { samples: readonly StatsGraphSample[]; budgetMs: number }) {
  const paths = statsGraphPaths(samples, budgetMs);
  return (
    <svg
      viewBox={`0 0 ${STATS_GRAPH_WIDTH} ${STATS_GRAPH.height}`}
      preserveAspectRatio="none"
      className="stats-hud-graph"
      data-testid="stats-hud-graph"
      data-samples={samples.length}
      aria-hidden="true"
    >
      <path d={paths.script} className="stats-hud-script" />
      <path d={paths.physics} className="stats-hud-physics" />
      <path d={paths.over} className="stats-hud-over" data-over={paths.over ? "" : undefined} />
      <line x1={0} x2={STATS_GRAPH_WIDTH} y1={STATS_GRAPH.budgetY} y2={STATS_GRAPH.budgetY} />
    </svg>
  );
}

/**
 * Play Stats: the plain frame rate and frame time in one line, set as the viewport's Show FPS is. Its arrow opens the
 * panel, with the last ticks against their budget and the six numbers that say where the time goes; Details, or
 * `stat <group>` in the Console, adds a section for each group under it. The panel fills the height it has, then a next
 * column where there is room for a whole one (`STATS_HUD_CSS`, shared with exported games). It takes no press but its
 * buttons', so the game plays on underneath. Memoized: the Play overlay keeps this mounted while hidden and sets its
 * values only while it shows, so overlay renders that change none skip it.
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
  const { fps, ticks, geometryBytes, draws } = input;
  const latest = useRef({ ticks, sample: statsGraphSample(input) });
  latest.current = { ticks, sample: statsGraphSample(input) };
  const sampledTicks = useRef(ticks);
  const [samples, setSamples] = useState<readonly StatsGraphSample[]>([latest.current.sample]);

  useEffect(() => {
    if (!visible) return;
    const id = window.setInterval(() => {
      const { ticks: now, sample } = latest.current;
      // A paused game brings no new tick.
      if (now !== undefined && now === sampledTicks.current) return;
      sampledTicks.current = now;
      setSamples((previous) => withGraphSample(previous, sample));
    }, STATS_GRAPH_INTERVAL_MS);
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

  return <>
    <style href="haptic-stats-hud" precedence="default">{STATS_HUD_CSS}</style>
    <div
      className="stats-hud pointer-events-none h-full"
      data-testid="stats-hud"
      data-open={open ? "" : undefined}
      data-groups={groups.join(" ")}
      data-budget-ms={model.budgetMs.toFixed(2)}
    >
      <div className="stats-hud-block stats-hud-main">
        <div className="stats-hud-header">
          <span className="stats-hud-fps" data-testid="play-fps" data-fps={String(fps)} data-pace={model.pace ?? undefined}>{fps} FPS</span>
          {frameTime ? <span className="stats-hud-time" data-testid={METRIC_TEST_IDS[frameTime.id]}>{frameTime.text}{frameTime.unit}</span> : null}
          {onExpandedChange ? (
            <IconActionButton
              variant="ghost"
              size="icon-xs"
              className={cn(PRESS, "-mr-1 ml-1 size-[13px] pointer-coarse:after:-inset-y-4 pointer-coarse:after:-right-2 pointer-coarse:after:-left-6", !open && "text-white/90 drop-shadow-[0_1px_1px_rgb(0_0_0/0.75)]")}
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
          <div data-testid="stats-hud-numbers"><MetricLines metrics={numbers} /></div>
          {onDetailsToggle ? (
            <Button
              variant="ghost"
              size="xs"
              className={cn(PRESS, "-mx-[5px] mt-0.5 h-[13px] gap-1 px-1 [font:inherit] pointer-coarse:after:-inset-x-1 pointer-coarse:after:-top-3 pointer-coarse:after:-bottom-4")}
              aria-expanded={detailed}
              data-testid="stats-hud-details"
              onMouseDown={keepKeyboard}
              onClick={() => {
                // A section the console added may have opened the panel; it stays when the sections go.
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
        <section key={group} className="stats-hud-section" aria-label={STAT_GROUP_LABELS[group]} data-testid={`stats-hud-group-${group}`}>
          {statsHudBlocks(metrics).map((block, index) => (
            <div key={index === 0 ? "lines" : block[0]!.id} className="stats-hud-block">
              {index === 0 ? <h3 className="stats-hud-title">{STAT_GROUP_LABELS[group]}</h3> : null}
              {metrics.length ? <MetricLines metrics={block} /> : <p className="stats-hud-none">Unavailable</p>}
            </div>
          ))}
        </section>
      ))}
    </div>
  </>;
});
