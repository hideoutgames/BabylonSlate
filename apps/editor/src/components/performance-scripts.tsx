import { holdsSearchWords, searchWords } from "@haptic/core";
import { useMemo, useState } from "react";
import type { PerformanceScriptEntry } from "@haptic/bridge";
import type { PerformanceProfile } from "@haptic/debugger";
import { LabelHint, SearchInput } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@haptic/ui/components/empty";
import { cn } from "@haptic/ui/lib/utils";
import { formatRecorded } from "../lib/performance-timeline-model";
import { scriptCosts, type ScriptCost } from "../lib/script-cost-model";

const TH = "sticky top-0 z-10 h-7 border-b bg-sidebar px-3 font-medium whitespace-nowrap text-muted-foreground";
const TD = "px-3 text-right tabular-nums";
/** Three decimals: one call of a script often takes a few microseconds. */
const format = (value: number | null) => formatRecorded(value, 3);
const COLUMNS: ReadonlyArray<readonly [label: string, unit: string, help: string]> = [
  ["Calls", "", "How many times it ran while recording"],
  ["Total", "ms", "Its time over the whole recording, not counting the functions and events it called"],
  ["Per Tick", "ms", "Total divided by the recorded ticks: its average part of a tick"],
  ["Worst Tick", "ms", "The most time it took in a single tick"],
  ["Share", "", "Its part of all the time scripts ran while recording"],
];

function CostCells({ cost, share }: { cost: ScriptCost; share: number }) {
  return <>
    <td className={cn(TD, "text-muted-foreground")}>{cost.calls}</td>
    <td className={TD}>{format(cost.totalMs)}</td>
    <td className={TD}>{format(cost.perTickMs)}</td>
    <td className={TD}>{format(cost.worstTickMs)}</td>
    <td className="px-3">
      <div className="flex items-center gap-2">
        <div className="relative h-1.5 min-w-12 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <span className="absolute inset-y-0 left-0 rounded-full bg-trace-script" style={{ width: `${Math.min(100, share * 100)}%` }} />
        </div>
        <span className="w-11 text-right tabular-nums">{(share * 100).toFixed(1)}%</span>
      </div>
    </td>
  </>;
}

/**
 * The Profiler's Scripts view: each Class's events and functions with how often they ran and for how
 * long, slowest first. Choosing an entry opens its graph at the entry node.
 */
export function PerformanceScripts({ profile, onOpen }: {
  profile: PerformanceProfile;
  onOpen: (entry: PerformanceScriptEntry & { graphId: string; nodeId: string }) => void;
}) {
  const [query, setQuery] = useState("");
  const classes = useMemo(() => scriptCosts(profile), [profile]);
  const allMs = classes.reduce((sum, row) => sum + row.totalMs, 0);
  const shown = useMemo(() => {
    const words = searchWords(query);
    if (words.length === 0) return classes;
    return classes.flatMap((row) => {
      if (holdsSearchWords(row.label.toLowerCase(), words)) return [row];
      const entries = row.entries.filter((entry) => holdsSearchWords(entry.label.toLowerCase(), words));
      return entries.length ? [{ ...row, entries }] : [];
    });
  }, [classes, query]);
  if (!classes.length) return <Empty>
    <EmptyHeader>
      <EmptyTitle>No Scripts Ran</EmptyTitle>
      <EmptyDescription>No event, function or transition rule ran while recording.</EmptyDescription>
    </EmptyHeader>
  </Empty>;
  return <div className="flex flex-col" data-testid="profile-scripts">
    <div className="flex items-center gap-3 px-2 py-1 text-xs">
      <div className="flex w-64 max-w-full"><SearchInput value={query} onChange={setQuery} placeholder="Search" aria-label="Search Classes, Events and Functions" /></div>
      <span className="ml-auto truncate text-muted-foreground tabular-nums"><LabelHint hint="Each row counts its own time; what it calls has its own row. A latent event is timed until its first wait, and what runs between ticks counts toward the next one. Totals over many calls are reliable, but one short call is near the limit of the browser's clock."><span>
        {format(allMs)} ms over {profile.ticks.count} ticks
      </span></LabelHint></span>
    </div>
    <div className="overflow-x-auto"><table className="w-full border-collapse text-left text-xs">
      <thead><tr>
        <th className={TH}>Class and Entry</th>
        {COLUMNS.map(([label, unit, help]) => <th key={label} title={help} className={cn(TH, label === "Share" ? "w-[18%]" : "text-right")}>
          {label}{unit ? <>{" "}<span className="font-normal opacity-70">{unit}</span></> : null}
        </th>)}
      </tr></thead>
      {shown.map((row) => <tbody key={row.key}>
        <tr className="h-8 border-t border-border/50 font-semibold" data-testid="profile-script-class">
          <th className="px-3 font-semibold whitespace-nowrap">{row.label}</th>
          <CostCells cost={row} share={allMs ? row.totalMs / allMs : 0} />
        </tr>
        {row.entries.map((cost) => {
          const { entry } = cost;
          const location = entry.graphId && entry.nodeId ? { ...entry, graphId: entry.graphId, nodeId: entry.nodeId } : null;
          return <tr key={cost.key} className="h-7 hover:bg-accent/50" data-testid="profile-script-entry">
            <th className="pl-4 font-normal whitespace-nowrap">
              {location
                ? <Button variant="ghost" size="xs" className="h-6 max-w-72 justify-start truncate px-2 font-normal pointer-coarse:min-h-[var(--touch-control)]"
                  title={`Open ${cost.label} in ${row.label}`} onClick={() => onOpen(location)}>{cost.label}</Button>
                : <span className="block max-w-72 truncate px-2">{cost.label}</span>}
            </th>
            <CostCells cost={cost} share={allMs ? cost.totalMs / allMs : 0} />
          </tr>;
        })}
      </tbody>)}
    </table></div>
    {shown.length === 0 ? <p className="px-3 py-1.5 text-xs text-muted-foreground">Nothing matches the search.</p> : null}
  </div>;
}
