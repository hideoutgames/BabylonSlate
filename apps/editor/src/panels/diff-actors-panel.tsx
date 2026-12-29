import { holdsSearchWords, searchWords } from "@haptic/core";
import type { DockviewPanelApi, IDockviewPanelProps } from "dockview-react";
import { memo, useCallback, useMemo, useState, type ReactNode } from "react";
import { BoxIcon, FolderIcon, SquareFunctionIcon, WorkflowIcon } from "lucide-react";
import type { AssetDiff, DiffStatus, GraphDiff, GraphMemberGroupId, SceneDiff, SceneDiffComponent } from "@haptic/assets/asset-diff";
import {
  PanelFrame,
  PhosphorTreeStructureIcon,
  resolveActorTypeVisual,
  SearchInput,
  TablerVariableIcon,
  TreeView,
  TypeVisualIcon,
  walkAncestry,
  type TreeViewNode,
} from "@haptic/editor-kit";
import { cn } from "@haptic/ui/lib/utils";
import { useSourceControlDiff, useSourceControlDiffState } from "../components/source-control-actions";
import { StatusMarker } from "../components/source-control-markers";
import { useRegistryState } from "../context/document-context";
import { classParentLookup } from "../lib/class-asset-lookup";
import { DiffCountBadges, useDiffWindowShown } from "./diff-common";
import { ASSET_ITEM, GROUP_PREFIX, hasDiff, nodeSummary, SCRIPT_ITEM, sceneScriptSelection, STATUS_TONE } from "./diff-status";
import { ListedFileIcon, useAssetVisuals, type AssetVisualLookup } from "./source-control-list";

/** One row of the tree before collapse and search: its parent and whether it changed. */
interface ItemRow {
  id: string;
  label: string;
  depth: number;
  parent: string | null;
  status: DiffStatus;
  /** Some row below it changed: shown at full strength though it did not. */
  changedBelow: boolean;
  hasChildren: boolean;
  icon: "asset" | "folder" | "actor" | "graph" | "node" | "variable" | "function" | "group";
  /** An actor's class and components: its icon is the Outliner's. */
  actor?: { classId: string; components: SceneDiffComponent[] };
  /** A one-line summary after the name: `Max Walk Speed: 600 → 750`, `Float · 1.5`. */
  preview?: string;
}

const ICONS = {
  folder: FolderIcon,
  graph: WorkflowIcon,
  node: BoxIcon,
  variable: TablerVariableIcon,
  function: SquareFunctionIcon,
  group: PhosphorTreeStructureIcon,
} as const;

type ParentOf = (classId: string) => string | null;

/** An actor's icon as the Outliner shows it, resolved when its row renders: only the rows on screen walk their class's ancestry. */
const ActorIcon = memo(function ActorIcon({ classId, components, parentOf }: { classId: string; components: SceneDiffComponent[]; parentOf: ParentOf }) {
  return <TypeVisualIcon visual={resolveActorTypeVisual({ classId, components, ancestry: walkAncestry(classId, parentOf) })} />;
});

function rowIcon(row: ItemRow, asset: { path: string; type: string | null }, visualOf: AssetVisualLookup, parentOf: ParentOf): ReactNode {
  if (row.actor) return <ActorIcon {...row.actor} parentOf={parentOf} />;
  if (row.icon === "asset") return <ListedFileIcon {...asset} visualOf={visualOf} />;
  const Icon = row.icon === "actor" ? BoxIcon : ICONS[row.icon];
  return <Icon aria-hidden="true" />;
}

function sceneRows(view: SceneDiff): ItemRow[] {
  const rows: ItemRow[] = view.rows.map(({ classId, components, name, kind, ...row }) => ({
    ...row,
    label: name,
    icon: kind,
    ...(classId ? { actor: { classId, components } } : {}),
  }));
  if (view.script) {
    const members = memberRows(view.script, SCRIPT_ITEM);
    rows.push({ id: SCRIPT_ITEM, label: "Scene Script", depth: 0, parent: null, status: "changed", changedBelow: false, hasChildren: members.length > 0, icon: "graph" }, ...members);
  }
  return rows;
}

/** A member group's icon: functions and events as functions, anything holding a value as a variable. */
const MEMBER_ICON: Record<GraphMemberGroupId, ItemRow["icon"]> = {
  variables: "variable",
  parameters: "variable",
  inputs: "variable",
  outputs: "variable",
  functions: "function",
  others: "function",
};

/** The members a graph document declares that changed, by group; under the row `parent`, whose id leads theirs, for a Scene's script. */
function memberRows(view: GraphDiff, parent: string | null = null): ItemRow[] {
  const prefix = parent === null ? "" : `${parent}/`;
  const depth = parent === null ? 0 : 1;
  return view.memberGroups.flatMap((group) => [
    { id: `${prefix}group:${group.id}`, label: group.title, depth, parent, status: "unchanged", changedBelow: true, hasChildren: true, icon: "group" } as ItemRow,
    ...group.members.map((member): ItemRow => ({
      id: `${prefix}member:${member.id}`, label: member.name, depth: depth + 1, parent: `${prefix}group:${group.id}`, status: member.status,
      changedBelow: false, hasChildren: false, icon: MEMBER_ICON[group.id], preview: member.summary,
    })),
  ]);
}

/** Each graph that changed with its nodes, then the members the document declares (Variables, Parameters, Functions…). */
function graphRows(view: GraphDiff): ItemRow[] {
  const rows: ItemRow[] = [];
  for (const section of view.sections) {
    if (section.status === "unchanged") continue;
    rows.push({ id: section.id, label: section.title, depth: 0, parent: null, status: section.status, changedBelow: false, hasChildren: section.nodes.length > 0, icon: "graph" });
    for (const node of section.nodes) {
      rows.push({ id: `${section.id}/${node.id}`, label: node.title, depth: 1, parent: section.id, status: node.status, changedBelow: false, hasChildren: false, icon: "node", preview: nodeSummary(node) });
    }
  }
  rows.push(...memberRows(view));
  return rows;
}

/** The groups of an asset's other fields. */
function groupRows(diff: AssetDiff): ItemRow[] {
  if (diff.view.kind !== "properties") return [];
  return diff.view.groups.map((group) => ({ id: `${GROUP_PREFIX}${group.id}`, label: group.title, depth: 0, parent: null, status: group.status, changedBelow: false, hasChildren: false, icon: "group" }));
}

/**
 * The asset itself first (its header, chunks and document-level fields), then
 * the items of its view. Project Settings have no header or chunks, so only
 * their groups (the dialog's categories) are listed.
 */
function itemRows(diff: AssetDiff): ItemRow[] {
  if (diff.header.length === 0 && diff.chunks.length === 0) return groupRows(diff);
  const asset: ItemRow = { id: ASSET_ITEM, label: diff.name, depth: 0, parent: null, status: diff.status, changedBelow: false, hasChildren: false, icon: "asset" };
  if (diff.view.kind === "scene") return [asset, ...sceneRows(diff.view)];
  if (diff.view.kind === "graph") return [asset, ...graphRows(diff.view)];
  return [asset, ...groupRows(diff)];
}

/** Rows to show: matches of `query` with their ancestors, or everything not under a collapsed row. */
function visibleRows(rows: readonly ItemRow[], query: string, collapsed: ReadonlySet<string>): ItemRow[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const words = searchWords(query);
  if (words.length > 0) {
    const keep = new Set<string>();
    for (const row of rows) {
      if (!holdsSearchWords(row.label.toLowerCase(), words)) continue;
      for (let at: ItemRow | undefined = row; at && !keep.has(at.id); at = at.parent ? byId.get(at.parent) : undefined) keep.add(at.id);
    }
    return rows.filter((row) => keep.has(row.id));
  }
  const hidden = (row: ItemRow): boolean => {
    for (let parent = row.parent; parent; parent = byId.get(parent)?.parent ?? null) if (collapsed.has(parent)) return true;
    return false;
  };
  return rows.filter((row) => !hidden(row));
}

/**
 * The Source Control tab's Items window: the chosen asset's items, each
 * marked and tinted by what changed, unchanged ones muted, with search and
 * the Added, Removed and Changed counts. Scenes list their folders and
 * actors, then the Scene Script with its changed members; graphs their changed graphs and nodes, then their members by
 * group (Variables, Parameters, Inputs, Outputs, Functions);
 * other assets their groups of fields. Choosing one shows it in Diff.
 */
export function DiffActorsContents({ api }: { api?: DockviewPanelApi } = {}) {
  useDiffWindowShown(api);
  const diffService = useSourceControlDiff();
  const state = useSourceControlDiffState();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const parentOf = useMemo(() => {
    void registryEpoch; // Registry headers mutate without replacing the registry.
    return classParentLookup(assetRegistry?.list() ?? []);
  }, [assetRegistry, registryEpoch]);
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const rows = useMemo(() => (state.diff ? itemRows(state.diff) : []), [state.diff]);
  const shown = useMemo(() => visibleRows(rows, query, collapsed), [collapsed, query, rows]);
  const visualOf = useAssetVisuals();
  const path = state.diff?.path ?? "";
  const type = state.diff?.type ?? null;
  const nodes = useMemo((): TreeViewNode[] => shown.map((row) => {
    const changed = row.status !== "unchanged";
    const muted = !changed && !row.changedBelow;
    return {
      id: row.id,
      label: row.label,
      depth: row.depth,
      hasChildren: row.hasChildren,
      expanded: !collapsed.has(row.id) || query.trim() !== "",
      // An unchanged row's icon steps back with its name.
      icon: <span className={cn("contents", muted && "[&_svg]:opacity-50")}>{rowIcon(row, { path, type }, visualOf, parentOf)}</span>,
      trailing: changed ? <StatusMarker status={row.status as Exclude<DiffStatus, "unchanged">} /> : undefined,
      ...(row.preview ? { preview: <span className="truncate text-xs text-muted-foreground">{row.preview}</span> } : {}),
      muted,
      ...(changed ? { tone: STATUS_TONE[row.status as Exclude<DiffStatus, "unchanged">] } : {}),
      draggable: false,
    };
  }), [collapsed, parentOf, path, query, shown, type, visualOf]);
  const toggle = useCallback((id: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const select = useCallback((id: string) => diffService.select(id), [diffService]);

  // Diff says what there is to compare, or why there is nothing.
  if (!hasDiff(state)) return <PanelFrame data-testid="diff-actors-panel">{null}</PanelFrame>;
  const view = state.diff!.view;
  const counts = view.kind === "scene" || view.kind === "graph" ? view.counts : null;
  const searchLabel = view.kind === "scene" ? "Search Actors" : "Search";

  return (
    <PanelFrame data-testid="diff-actors-panel">
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 flex-col gap-1.5 p-2">
          {counts ? <DiffCountBadges counts={counts} /> : null}
          <SearchInput value={query} onChange={setQuery} placeholder={searchLabel} aria-label={searchLabel} data-testid="diff-actors-search" />
        </div>
        <div className="flex min-h-0 flex-1 flex-col">
          <TreeView
            nodes={nodes}
            // A graph chosen on the canvas of a Scene Script has no row of its own: the script's is selected.
            selectedId={view.kind === "scene" && sceneScriptSelection(state.selection) !== undefined && !rows.some((row) => row.id === state.selection) ? SCRIPT_ITEM : state.selection}
            onSelect={select}
            onToggleExpanded={toggle}
            emptyLabel={query.trim() ? "No Matches." : "Nothing Changed."}
            aria-label="Changed Items"
            data-testid="diff-actors-tree"
          />
        </div>
      </div>
    </PanelFrame>
  );
}

export function DiffActorsPanel({ api }: IDockviewPanelProps) {
  return <DiffActorsContents api={api} />;
}
