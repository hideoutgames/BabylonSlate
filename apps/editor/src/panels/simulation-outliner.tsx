import { holdsSearchWords, searchWords } from "@haptic/core";
import { useMemo, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { PanelFrame, SearchInput, TreeView, TypeVisualIcon, resolveTypeVisual, type TreeViewNode } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { runtimeIdentityKey } from "@haptic/bridge";
import { useSimulationInspection } from "../context/simulation-inspection-context";
import { inspectNodeName } from "../lib/play-inspect-tree";
import type { SimulationInspectionStore } from "../services/simulation-inspection-store";

export function SimulationOutliner({ store, panel }: { store: SimulationInspectionStore; panel: IDockviewPanelProps }) {
  const state = useSimulationInspection(store, panel, "identities");
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState(() => new Set<string>());
  const byId = useMemo(() => new Map(state.rows.map(row => [runtimeIdentityKey(row.identity), row])), [state.rows]);
  const nodes = useMemo(() => {
    const children = new Map<string | null, string[]>();
    for (const [key, row] of byId) {
      const parentKey = row.parent ? runtimeIdentityKey(row.parent) : null;
      const parent = parentKey && byId.has(parentKey) ? parentKey : null;
      const list = children.get(parent) ?? []; list.push(key); children.set(parent, list);
    }
    const result: TreeViewNode[] = [];
    const seen = new Set<string>();
    const words = searchWords(search);
    const searching = words.length > 0;
    const visit = (key: string, depth: number) => {
      if (seen.has(key)) return;
      seen.add(key);
      const row = byId.get(key)!;
      const descendants = children.get(key) ?? [];
      const label = inspectNodeName({ label: row.name || row.classId, classId: row.classId });
      if (holdsSearchWords(`${label} ${row.classId}`.toLowerCase(), words)) result.push({
        id: key, label, depth: searching ? 0 : depth,
        hasChildren: !searching && descendants.length > 0, expanded: !collapsed.has(key),
        icon: <TypeVisualIcon visual={resolveTypeVisual({ classId: row.classId, parentClass: row.kind === "actor" ? "Actor" : "ActorComponent" })} />,
      });
      if (searching || !collapsed.has(key)) for (const child of descendants) visit(child, depth + 1);
    };
    for (const root of children.get(null) ?? []) visit(root, 0);
    // Paging may temporarily omit a parent. Never lose an explicitly delivered identity.
    for (const key of byId.keys()) if (!seen.has(key) && searching) visit(key, 0);
    return result;
  }, [byId, collapsed, search]);
  // One scroller: the tree scrolls its own rows, so the frame's body only lays them out.
  return <PanelFrame data-testid="simulation-outliner">
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 p-2"><SearchInput value={search} onChange={setSearch} placeholder="Search Runtime Objects" /></div>
      {state.identityError ? <p role="status" className="shrink-0 px-2 text-xs text-destructive">{state.identityError}</p> : null}
      <div className="min-h-0 flex-1">
        <TreeView aria-label="Runtime Objects" nodes={nodes} selectedId={state.selected ? runtimeIdentityKey(state.selected) : null}
          onSelect={key => { const row = byId.get(key); if (row) store.select(row.identity); }}
          onToggleExpanded={key => setCollapsed(previous => { const next = new Set(previous); if (!next.delete(key)) next.add(key); return next; })}
          emptyLabel={state.connected ? "No Runtime Objects" : "Preparing Simulation…"} />
      </div>
      {state.moreIdentities && !state.identitiesLimited ? <Button size="sm" variant="outline" className="m-2 shrink-0" onClick={store.loadMoreIdentities}>Load More Objects</Button> : null}
      {state.identitiesLimited ? <p className="shrink-0 p-2 text-xs text-muted-foreground">Runtime tree reached its 4,096 object or 512 KiB display limit.</p> : null}
    </div>
  </PanelFrame>;
}
