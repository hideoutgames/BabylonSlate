import { holdsSearchWords, searchWords } from "@haptic/core";
import { useMemo, type ReactNode } from "react";
import type { TracePayload } from "@haptic/debugger";
import {
  SearchInput,
  SelectableText,
  TreeView,
  WindowedList,
  type TreeViewNode,
  useListRowHeight,
} from "@haptic/editor-kit";
import { ToggleGroup, ToggleGroupItem } from "@haptic/ui/components/toggle-group";
import { Button } from "@haptic/ui/components/button";
import { cn } from "@haptic/ui/lib/utils";
import { ScrollArea } from "@haptic/ui/components/scroll-area";
import { ArrowRightIcon, MinusIcon, PlusIcon } from "lucide-react";
import {
  compareTraceFrames,
  exactTraceValue,
  findTraceNode,
  flattenTraceSnapshot,
  parseTraceFrame,
  traceSnapshotRoots,
  traceTrails,
  traceValuePreview,
} from "../lib/trace-snapshot";
import { TraceCopyButton, TraceEmptyState } from "./trace-inspection-controls";

export type TraceSnapshotState = {
  mode: "tree" | "changes" | "raw";
  query: string;
  selectedId: string | null;
  changeId: string | null;
  expanded: Set<string>;
};

const MODES = [["tree", "Tree"], ["changes", "Changes"], ["raw", "Raw"]] as const;
/** What became of a value, as an icon in its color. */
const CHANGE = {
  Added: { icon: PlusIcon, tone: "text-(--success)" },
  Removed: { icon: MinusIcon, tone: "text-destructive" },
  Changed: { icon: ArrowRightIcon, tone: "text-(--warning)" },
} as const;

/** The chosen value in full under the list, with its copy buttons. */
function Detail({ title, children, actions, ...props }: { title: string; children: string; actions: ReactNode; "data-testid": string }) {
  return (
    <div className="flex max-h-40 shrink-0 items-start gap-2 overflow-auto border-t px-2 py-1 text-xs" {...props}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-1">
        <SelectableText className="break-all text-[11px] text-muted-foreground">{title}</SelectableText>
        <SelectableText className="font-mono break-all whitespace-pre-wrap">{children}</SelectableText>
      </div>
      {actions}
    </div>
  );
}

/**
 * The Trace document's Snapshot: the whole game state of the chosen tick as a tree, what changed since the tick before,
 * or the recorded text as it is.
 */
export function TraceSnapshotView({
  payload,
  index,
  state,
  onStateChange,
}: {
  payload: TracePayload;
  index: number;
  state: TraceSnapshotState;
  onStateChange: (state: TraceSnapshotState) => void;
}) {
  const frame = payload.frames[index];
  const previousFrame = payload.frames[index - 1];
  const parsed = useMemo(() => parseTraceFrame(payload, frame), [payload, frame]);
  const comparing = state.mode === "changes";
  const previous = useMemo(
    () => (comparing ? parseTraceFrame(payload, previousFrame) : null),
    [payload, previousFrame, comparing],
  );
  const roots = useMemo(() => (frame ? traceSnapshotRoots(frame, parsed) : []), [frame, parsed]);
  const rows = useMemo(() => flattenTraceSnapshot(roots, state.expanded, state.query), [roots, state.expanded, state.query]);
  const selected = useMemo(() => findTraceNode(roots, state.selectedId), [roots, state.selectedId]);
  const changes = useMemo(() => {
    if (!frame || !previousFrame || previous?.status !== "ready" || parsed.status !== "ready") return [];
    const previousRoots = traceSnapshotRoots(previousFrame, previous);
    const trailNow = traceTrails(roots), trailBefore = traceTrails(previousRoots);
    return compareTraceFrames({ frame: previousFrame, snapshot: previous.value }, { frame, snapshot: parsed.value })
      .map((change) => {
        const names = trailNow(change.id) ?? trailBefore(change.id) ?? [change.path];
        const trail = names.join(" › ");
        // An object itself, added or removed, belongs to its list.
        const owner = names.slice(0, -1).join(" › ") || [...roots, ...previousRoots].find((root) => change.id.startsWith(`${root.id}/`))?.label || "World";
        // The text a query matches is built once per comparison, not per keystroke.
        return { ...change, name: names.at(-1)!, owner, trail, text: `${change.path} ${trail} ${change.kind} ${exactTraceValue(change.before)} ${exactTraceValue(change.after)}`.toLowerCase() };
      });
  }, [frame, previousFrame, previous, parsed, roots]);
  /** The changes a search finds, each under the object it belongs to. */
  const changeRows = useMemo(() => {
    const words = searchWords(state.query);
    const groups = new Map<string, typeof changes>();
    for (const change of changes) {
      if (!holdsSearchWords(change.text, words)) continue;
      const entries = groups.get(change.owner);
      if (entries) entries.push(change);
      else groups.set(change.owner, [change]);
    }
    return [...groups].flatMap(([owner, entries]) => [owner, ...entries]);
  }, [changes, state.query]);
  const change = changes.find((entry) => entry.id === state.changeId);
  const rowHeight = useListRowHeight();
  const treeNodes: TreeViewNode[] = useMemo(
    () => rows.map((row) => ({
      id: row.id,
      label: row.label,
      depth: row.depth,
      expanded: row.expanded,
      hasChildren: row.hasChildren,
      preview: <span className="block max-w-40 truncate text-xs text-muted-foreground tabular-nums">{traceValuePreview(row.value)}</span>,
    })),
    [rows],
  );
  const patch = (next: Partial<TraceSnapshotState>) => onStateChange({ ...state, ...next });

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="trace-playback-snapshot" data-tick={frame?.tickIndex}>
      <div className="flex shrink-0 items-center gap-2 px-2 py-1">
        <ToggleGroup
          aria-label="Snapshot View"
          value={[state.mode]}
          size="sm"
          variant="outline"
          spacing={0}
          onValueChange={([mode]) => { if (mode) patch({ mode: mode as TraceSnapshotState["mode"] }); }}
        >
          {MODES.map(([mode, label]) => <ToggleGroupItem key={mode} value={mode} className="pointer-coarse:min-h-[var(--touch-control)]">{label}</ToggleGroupItem>)}
        </ToggleGroup>
        {frame ? <span className="ml-auto text-xs text-muted-foreground tabular-nums">Tick {frame.tickIndex}</span> : null}
        {state.mode === "raw" ? <TraceCopyButton label="Copy JSON" text={frame?.snapshotText ?? ""} /> : null}
      </div>
      {state.mode !== "raw" ? (
        <div className="flex shrink-0 px-2 pb-1">
          <SearchInput aria-label="Search Snapshot" placeholder="Search" value={state.query} onChange={(query) => patch({ query })} />
        </div>
      ) : null}
      {!frame ? <TraceEmptyState title="No Recorded Ticks" />
        : state.mode === "raw" ? (
          <ScrollArea className="min-h-0 flex-1 border-t">
            <pre className="p-2 font-mono text-xs break-all whitespace-pre-wrap" data-testid="trace-snapshot-raw">
              <SelectableText>{frame.snapshotText ?? "No Snapshot Recorded"}</SelectableText>
            </pre>
          </ScrollArea>
        ) : comparing ? <>
          {index === 0 ? <TraceEmptyState title="First Recorded Tick" description="There is no tick before it to compare with." />
            : previous?.status !== "ready" || parsed.status !== "ready"
              ? <TraceEmptyState title="Comparison Unavailable" description="Both ticks need a readable snapshot." />
              : changeRows.length === 0 ? <TraceEmptyState title={changes.length ? "No Matching Changes" : "Nothing Changed in This Tick"} />
                : (
                  <ScrollArea className="min-h-0 flex-1 border-t" data-testid="trace-snapshot-changes">
                    <WindowedList itemCount={changeRows.length} rowHeight={rowHeight}>
                      {(row) => {
                        const entry = changeRows[row]!;
                        if (typeof entry === "string") {
                          return <p className="flex h-full items-end px-2 pb-1 text-xs font-medium" title={entry}><span className="truncate">{entry}</span></p>;
                        }
                        const { icon: Icon, tone } = CHANGE[entry.kind];
                        const active = entry.id === state.changeId;
                        return (
                          <Button
                            variant="ghost"
                            className={cn("h-full w-full justify-start gap-2 rounded-none px-2 text-left text-xs font-normal", active && "bg-accent")}
                            aria-pressed={active}
                            title={`${entry.kind}: ${entry.trail}`}
                            onClick={() => patch({ changeId: active ? null : entry.id })}
                          >
                            <Icon className={cn("size-3.5", tone)} aria-hidden="true" />
                            <span className="sr-only">{entry.kind}</span>
                            <span className="min-w-0 flex-1 truncate text-muted-foreground">{entry.name}</span>
                            <span className="max-w-[55%] shrink-0 truncate tabular-nums">
                              {entry.kind === "Changed" ? `${traceValuePreview(entry.before)} → ${traceValuePreview(entry.after)}`
                                : traceValuePreview(entry.kind === "Added" ? entry.after : entry.before)}
                            </span>
                          </Button>
                        );
                      }}
                    </WindowedList>
                  </ScrollArea>
                )}
          {change ? (
            <Detail title={change.trail} data-testid="trace-change-detail"
              actions={<TraceCopyButton label="Copy Change" text={`${change.path}\nBefore: ${exactTraceValue(change.before)}\nAfter: ${exactTraceValue(change.after)}`} />}>
              {`Before: ${exactTraceValue(change.before)}\nAfter: ${exactTraceValue(change.after)}`}
            </Detail>
          ) : null}
        </> : <>
          {parsed.status === "ready" ? null : (
            <p className={cn("shrink-0 px-2 pb-1 text-xs", parsed.status === "invalid" ? "text-(--warning)" : "text-muted-foreground")}>
              {parsed.status === "invalid" ? "This tick's snapshot could not be read. Raw shows its text." : "No Snapshot Recorded"}
            </p>
          )}
          <div className="min-h-0 flex-1 overflow-hidden border-t">
            <TreeView
              aria-label="Snapshot"
              nodes={treeNodes}
              rowHeight={rowHeight}
              selectedId={selected?.id ?? null}
              onSelect={(selectedId) => patch({ selectedId })}
              onToggleExpanded={(id) => {
                const expanded = new Set(state.expanded);
                if (expanded.has(id)) expanded.delete(id);
                else expanded.add(id);
                patch({ expanded });
              }}
              emptyLabel="No Matching Values"
            />
          </div>
          {selected ? (
            <Detail title={selected.path} data-testid="trace-value-detail" actions={<>
              <TraceCopyButton label="Copy Value" text={exactTraceValue(selected.value)} />
              <TraceCopyButton label="Copy Path" text={selected.path} />
            </>}>
              {exactTraceValue(selected.value)}
            </Detail>
          ) : null}
        </>}
    </div>
  );
}
