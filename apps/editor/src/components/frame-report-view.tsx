import { holdsSearchWords, searchWords } from "@haptic/core";
import { useState, type KeyboardEvent } from "react";
import type { RenderFrameReport } from "@haptic/render";
import { humanizePropertyLabel, PropertySectionTitle, SearchInput, SelectableText } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { cn } from "@haptic/ui/lib/utils";
import { formatRecorded as format } from "../lib/performance-timeline-model";
import { recordFacts } from "../lib/recorded-facts";
import { Facts } from "./diagnostic-facts";

const STAGE_KIND_CLASS: Record<string, string> = {
  task: "bg-trace-script", frameGraph: "bg-trace-physics",
  overlay: "bg-muted-foreground/60", composition: "bg-muted-foreground/60", auxiliary: "bg-muted-foreground/60",
};
const BACKEND_LABEL: Readonly<Record<RenderFrameReport["frame"]["backend"], string>> = { webgl2: "WebGL 2", webgl1: "WebGL 1", unknown: "Unknown" };
const kindClass = (kind: string) => STAGE_KIND_CLASS[kind] ?? "bg-muted-foreground/60";
const ROW = "grid w-full grid-cols-[1.5rem_minmax(0,1fr)_minmax(0,1.4fr)_3.5rem] items-center gap-2 px-3";
const resourceText = (resource: RenderFrameReport["resources"][number]) => [
  resource.labels?.join(", ") || `Handle ${resource.handle}`,
  resource.width && resource.height ? `${resource.width} × ${resource.height}` : null,
  resource.samples && resource.samples > 1 ? `${resource.samples}× MSAA` : null,
  resource.unavailable ? `Unavailable: ${resource.unavailable}` : null,
].filter(Boolean).join(", ");

/**
 * One captured frame: its render stages in the order they ran, each at its place in the frame, and beside them the
 * chosen stage's passes, dependencies and render targets, or the frame's own details.
 */
export function FrameReportView({ report }: { report: RenderFrameReport }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const words = searchWords(query);
  const stages = report.stages.filter(stage => holdsSearchWords(`${stage.name} ${stage.kind}`.toLowerCase(), words));
  const stage = report.stages.find(entry => entry.id === selected);
  const origin = Math.min(...report.stages.map(entry => entry.startedAtMs));
  const span = Math.max(0.001, ...report.stages.map(entry => entry.startedAtMs - origin + (entry.submissionMs ?? 0)));
  const depth = (entry: (typeof report.stages)[number]) => {
    let level = 0;
    for (let parent = entry.parentId; parent != null && level < 8; level++) parent = report.stages.find(other => other.id === parent)?.parentId;
    return level;
  };
  const onListKey = (event: KeyboardEvent) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const position = stages.findIndex(entry => entry.id === selected);
    const next = stages[Math.max(0, Math.min(stages.length - 1, position + (event.key === "ArrowDown" ? 1 : -1)))];
    if (next) setSelected(next.id);
  };
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const kinds = [...new Set(report.stages.map(entry => entry.kind))];
  return <div className="grid h-full min-h-60 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,3fr)_minmax(0,2fr)] @3xl/play-panel:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] @3xl/play-panel:grid-rows-1">
    <div className="flex min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-3 px-2 py-1 text-xs text-muted-foreground">
        <div className="flex w-64 max-w-full"><SearchInput value={query} onChange={setQuery} placeholder="Search" aria-label="Search Stages" /></div>
        <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3">{kinds.map(kind => <span key={kind} className="flex items-center gap-1.5 whitespace-nowrap">
          <span className={cn("size-2 rounded-[2px]", kindClass(kind))} aria-hidden="true" />{humanizePropertyLabel(kind)}
        </span>)}</span>
      </div>
      <div className={cn(ROW, "h-6 shrink-0 border-b text-[11px] text-muted-foreground")}>
        <span className="text-right">#</span><span>Stage</span>
        <span className="relative h-full">{ticks.map(tick => <span key={tick} className={cn("absolute top-1/2 -translate-y-1/2 text-[10px] tabular-nums", tick === 1 ? "-translate-x-full" : tick ? "-translate-x-1/2" : "")} style={{ left: `${tick * 100}%` }}>{(span * tick).toFixed(1)}</span>)}</span>
        <span className="text-right">ms</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto" role="list" aria-label="Executed Frame Stages" onKeyDown={onListKey}>
        {stages.map((entry, row) => {
          const start = (entry.startedAtMs - origin) / span * 100;
          const width = (entry.submissionMs ?? 0) / span * 100;
          const active = selected === entry.id;
          return <Button key={entry.id} variant="ghost" size="sm" title={`${entry.name}, ${humanizePropertyLabel(entry.kind)}: ${format(entry.submissionMs)} ms from +${format(entry.startedAtMs - origin)} ms`}
            className={cn(ROW, "h-7 rounded-none text-left text-xs font-normal pointer-coarse:min-h-[var(--touch-control)]", row % 2 === 1 && "bg-list-stripe", active && "bg-accent text-accent-foreground hover:bg-accent")}
            aria-pressed={active} onClick={() => setSelected(active ? null : entry.id)}>
            <span className="text-right text-muted-foreground tabular-nums">{entry.id + 1}</span>
            <span className="truncate" style={{ paddingLeft: `${depth(entry) * 0.75}rem` }}>{entry.name}</span>
            <span className="relative h-2.5">
              {ticks.slice(1, -1).map(tick => <span key={tick} className="absolute inset-y-[-0.5rem] w-px bg-border/50" style={{ left: `${tick * 100}%` }} />)}
              <span className={cn("absolute inset-y-0 min-w-0.5 rounded-[2px]", active ? "bg-trace-selected" : kindClass(entry.kind), !entry.completed && "opacity-50")} style={{ left: `${start}%`, width: `${width}%` }} />
            </span>
            <span className="text-right tabular-nums">{format(entry.submissionMs)}</span>
          </Button>;
        })}
      </div>
    </div>
    <div className="min-h-0 overflow-auto border-t @3xl/play-panel:border-t-0 @3xl/play-panel:border-l">
      {stage ? <StageDetails report={report} stage={stage} startsAt={stage.startedAtMs - origin} onSelect={setSelected} /> : <>
        <Facts title="This Frame" facts={recordFacts({ ...report.frame, backend: BACKEND_LABEL[report.frame.backend] })} />
        <PropertySectionTitle>About the Times</PropertySectionTitle>
        <div className="flex flex-col gap-1 px-2 pb-2 text-xs text-muted-foreground">
          <p>Stages stand in the order they ran. Select one for its passes and render targets.</p>
          {report.limitations.map((limitation, index) => <p key={index}>{limitation}</p>)}
        </div>
      </>}
    </div>
  </div>;
}

function StageDetails({ report, stage, startsAt, onSelect }: {
  report: RenderFrameReport;
  stage: RenderFrameReport["stages"][number];
  startsAt: number;
  onSelect: (id: number) => void;
}) {
  const task = stage.taskId == null ? undefined : report.tasks.find(entry => entry.id === stage.taskId && entry.graphId === stage.graphId);
  const handles = new Set(task?.passes.flatMap(pass => [...(pass.colorTargets ?? []), ...(pass.depthTarget == null ? [] : [pass.depthTarget])]) ?? []);
  const resources = report.resources.filter(resource => resource.graphId === stage.graphId && handles.has(resource.handle));
  const item = "flex min-h-6 items-baseline gap-2 px-2 py-0.5";
  return <>
    <Facts title={stage.name} aside={humanizePropertyLabel(stage.kind)} facts={recordFacts(Object.fromEntries(Object.entries({
      startsAt: `+${format(startsAt)} ms`, submission: stage.submissionMs == null ? null : `${format(stage.submissionMs)} ms`,
      drawCalls: stage.drawCalls, completed: stage.completed, detail: stage.detail, selectedPasses: stage.selectedPasses?.join(", "),
      fallbackPasses: stage.fallbackPasses, sceneId: stage.sceneId, actorGuid: stage.actorGuid,
      sceneUniqueId: stage.sceneUniqueId, graphId: stage.graphId, taskId: stage.taskId, parentStage: stage.parentId == null ? undefined : stage.parentId + 1,
    }).filter(([, value]) => value !== undefined)))} />
    {task ? <>
      <PropertySectionTitle aside={<span className="font-normal text-muted-foreground">{task.type}</span>}>Task Passes</PropertySectionTitle>
      <ul className="text-xs">{[...task.passes.map(pass => ({ pass, disabled: false })), ...task.disabledPasses.map(pass => ({ pass, disabled: true }))].map(({ pass, disabled }, index) =>
        <li key={`${pass.name}-${index}`} className={cn(item, disabled && "text-muted-foreground line-through")}>
          <span className="min-w-0 flex-1 truncate">{pass.name}</span>
          <span className="text-muted-foreground">{[pass.colorTargets?.length ? `Color ${pass.colorTargets.join(", ")}` : null, pass.depthTarget == null ? null : `Depth ${pass.depthTarget}`].filter(Boolean).join(", ") || "No Targets"}</span>
        </li>)}
        {!task.passes.length && !task.disabledPasses.length ? <li className={cn(item, "text-muted-foreground")}>No Passes Declared</li> : null}
      </ul>
      <PropertySectionTitle>Depends On</PropertySectionTitle>
      <div className="flex flex-wrap gap-1 px-2 pb-1">{task.dependencies.length ? task.dependencies.map(id => {
        const target = report.stages.find(entry => entry.taskId === id && entry.graphId === task.graphId);
        const name = report.tasks.find(entry => entry.id === id && entry.graphId === task.graphId)?.name ?? `Task ${id}`;
        return <Button key={id} variant="outline" size="xs" disabled={!target} onClick={() => { if (target) onSelect(target.id); }}>{name}</Button>;
      }) : <span className="text-xs text-muted-foreground">No Dependencies</span>}</div>
      <PropertySectionTitle>Render Targets</PropertySectionTitle>
      <ul className="pb-2 text-xs">{resources.length ? resources.map((resource) => <li key={resource.handle} className={item}>
        <span className="w-6 shrink-0 text-right text-muted-foreground tabular-nums">{resource.handle}</span><SelectableText>{resourceText(resource)}</SelectableText></li>)
        : <li className={cn(item, "text-muted-foreground")}>No Recorded Targets</li>}</ul>
    </> : null}
  </>;
}
