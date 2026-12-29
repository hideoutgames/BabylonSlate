import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { DebugInspectNode, DebugInspectSnapshot } from "@haptic/object-model";
import {
  DocumentationOwnerContext,
  PropertyGrid,
  SearchInput,
  SelectableText,
  TreeView,
  TypeVisualIcon,
  resolveActorTypeVisual,
  resolveTypeVisual,
  type TreeViewNode,
} from "@haptic/editor-kit";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@haptic/ui/components/empty";
import { ScrollArea } from "@haptic/ui/components/scroll-area";
import { cn } from "@haptic/ui/lib/utils";
import { Button } from "@haptic/ui/components/button";
import { Trash2Icon, VideoIcon } from "lucide-react";
import type { CommandResult } from "@haptic/debugger";
import {
  flattenInspectTree,
  inspectNodeName,
  nextInspectSelection,
} from "../lib/play-inspect-tree";
import type { InspectWorldStore } from "../lib/inspect-world-store";
import { useRetainedValue } from "../lib/use-retained-value";
import { GUIDE_OWNERS } from "../lib/documentation-targets";
import {
  playInspectIdentityRows,
  playInspectTransformRows,
  playInspectVariableRows,
} from "../lib/play-inspect-rows";
import { PlayToolPanel } from "./play-tool-panel";

export type DebugInspectDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  snapshot: DebugInspectSnapshot;
  onSelectedIdChange?: (id: string | null) => void;
  onExecute?: (line: string) => Promise<CommandResult>;
  /** The session's assets, which a variable that refers to one is shown by the name of. */
  assets?: readonly { guid: string; name: string; type: string }[];
};

const NO_NODES: DebugInspectNode[] = [];
const NO_TREE_NODES: TreeViewNode[] = [];
const NO_DETAILS: InspectDetails = { selected: null, hasCamera: false };

type InspectDetails = { selected: DebugInspectNode | null; hasCamera: boolean };

function inspectTypeVisual(
  node: DebugInspectNode,
  components: DebugInspectNode[],
) {
  if (node.kind === "actor") {
    return resolveActorTypeVisual({
      classId: node.classId,
      ancestry: node.ancestry,
      components,
    });
  }
  return resolveTypeVisual({
    classId: node.classId,
    ancestry: node.ancestry,
    family: "class",
  });
}

/**
 * Type glyph of a tree row. It resolves when the row renders, so a snapshot
 * with thousands of nodes resolves only the rows the tree mounts.
 */
function InspectNodeIcon({
  node,
  components,
}: {
  node: DebugInspectNode;
  components: DebugInspectNode[];
}) {
  return <TypeVisualIcon visual={inspectTypeVisual(node, components)} />;
}

/** The tree rows of a snapshot: expanded by default, all expanded while searching. */
function inspectTreeNodes(
  nodes: DebugInspectNode[],
  collapsedIds: ReadonlySet<string>,
  search: string,
): TreeViewNode[] {
  const parentIds = new Set<string>();
  const componentsByActor = new Map<string, DebugInspectNode[]>();
  for (const node of nodes) {
    if (node.parentId) {
      parentIds.add(node.parentId);
    }
    // An actor row reads its components here instead of scanning every node.
    if (node.kind === "component" && node.parentId !== null) {
      const components = componentsByActor.get(node.parentId);
      if (components) components.push(node);
      else componentsByActor.set(node.parentId, [node]);
    }
  }
  const expandedIds = new Set<string>();
  for (const id of parentIds) {
    if (!collapsedIds.has(id)) {
      expandedIds.add(id);
    }
  }
  const searching = search.trim().length > 0;
  return flattenInspectTree(nodes, expandedIds, search).map((row) => ({
    id: row.id,
    label: inspectNodeName(row),
    depth: row.depth,
    hasChildren: row.hasChildren,
    expanded: searching ? true : expandedIds.has(row.id),
    icon: <InspectNodeIcon node={row} components={componentsByActor.get(row.id) ?? NO_NODES} />,
  }));
}

function inspectDetails(nodes: DebugInspectNode[], selectedId: string | null): InspectDetails {
  const selected = nodes.find((node) => node.id === selectedId) ?? null;
  return {
    selected,
    hasCamera:
      selected?.kind === "actor" &&
      nodes.some(
        (node) =>
          node.parentId === selected.id &&
          node.kind === "component" &&
          node.classId === "CameraComponent",
      ),
  };
}

/** Live values are text to read: a line each beside their label at any width, without the box a field has. */
const PLAIN_VALUES = [
  "[--label-column:6.5rem] @3xl/play-panel:[--label-column:8rem]",
  "[&_[data-slot=field][data-orientation=horizontal]]:grid-cols-[var(--label-column)_minmax(0,1fr)]! [&_[data-slot=field]]:py-0",
  "[&_:is(input,textarea,[role=combobox])]:h-6! [&_:is(input,textarea,[role=combobox])]:min-h-0! [&_:is(input,textarea,[role=combobox])]:text-sm!",
  "[&_:is(input,textarea,[role=combobox])]:border-transparent! [&_:is(input,textarea,[role=combobox])]:bg-transparent!",
  // Text starts where a checkbox and an axis letter do.
  "[&_:is(input,textarea,[role=combobox])]:px-0! [&_[data-numeric-scrub]]:w-3! [&_[data-numeric-scrub]]:min-h-0! [&_.numeric-drag-field]:min-h-6!",
].join(" ");

/** The Play Inspector: the live world as a tree, the chosen object's values, and session-only actor actions. */
export function DebugInspectDialog({
  open,
  onOpenChange,
  snapshot,
  onSelectedIdChange,
  onExecute,
  assets,
}: DebugInspectDialogProps) {
  const assetsByGuid = useMemo(() => new Map((assets ?? []).map((asset) => [asset.guid, asset])), [assets]);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState("");
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [actionPending, setActionPending] = useState(false);
  const [actionResult, setActionResult] = useState<string | null>(null);

  // The console polls snapshots while this dialog is closed. Closed, a
  // snapshot costs the selection check below and nothing else; the tree and
  // details are built for an open dialog and kept while it fades out.
  const treeNodes = useRetainedValue(
    useMemo(
      () => (open ? inspectTreeNodes(snapshot.nodes, collapsedIds, search) : null),
      [collapsedIds, open, search, snapshot.nodes],
    ),
    NO_TREE_NODES,
  );

  const effectiveId = nextInspectSelection(selectedId, snapshot.nodes);
  const { selected, hasCamera: selectedHasCamera } = useRetainedValue(
    useMemo(
      () => (open ? inspectDetails(snapshot.nodes, effectiveId) : null),
      [effectiveId, open, snapshot.nodes],
    ),
    NO_DETAILS,
  );
  const executeAction = async (command: "possess" | "destroyactor") => {
    if (!onExecute || selected?.kind !== "actor" || actionPending) return;
    setActionPending(true);
    try {
      const result = await onExecute(`${command} "${selected.id}"`);
      setActionResult(result.output);
    } catch (error) {
      setActionResult(error instanceof Error ? error.message : "Action Failed");
    } finally {
      setActionPending(false);
    }
  };

  useEffect(() => {
    onSelectedIdChange?.(effectiveId);
  }, [effectiveId, onSelectedIdChange]);

  const action = "pointer-coarse:min-h-[var(--touch-control)]";
  return (
    <PlayToolPanel
      tool="inspector"
      open={open}
      onOpenChange={onOpenChange}
      data-testid="debug-inspect"
      initialFocus={bodyRef}
      status={(
        <span data-testid="debug-inspect-tick" data-tick={String(snapshot.tickIndex)} className="tabular-nums">Tick {snapshot.tickIndex}</span>
      )}
    >
      <div ref={bodyRef} tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col border-t border-border outline-none sm:flex-row">
        <div className="flex h-[45%] min-h-0 min-w-0 shrink-0 flex-col border-b border-border sm:h-auto sm:w-[min(36%,20rem)] sm:border-r sm:border-b-0">
          <div className="shrink-0 px-2 py-1">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search"
              autoFocus={false}
              className="min-h-[var(--chrome-row,28px)]"
              data-testid="debug-inspect-search"
            />
          </div>
          <div className="min-h-0 flex-1">
            <TreeView
              aria-label="Actors"
              nodes={treeNodes}
              selectedId={effectiveId}
              onSelect={setSelectedId}
              onToggleExpanded={(id) => {
                setCollapsedIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(id)) {
                    next.delete(id);
                  } else {
                    next.add(id);
                  }
                  return next;
                });
              }}
              emptyLabel="No Actors"
              data-testid="debug-inspect-tree"
            />
          </div>
        </div>
        {selected ? (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="flex min-h-[calc(var(--touch-control,28px)+8px)] shrink-0 items-center gap-2 px-2 py-1">
              <h2 className="truncate text-sm font-semibold">{inspectNodeName(selected)}</h2>
              {onExecute && selected.kind === "actor" ? (
                <div className="ml-auto flex shrink-0 gap-1">
                  {selectedHasCamera ? (
                    <Button size="sm" variant="outline" className={action} disabled={actionPending}
                      onClick={() => void executeAction("possess")}>
                      <VideoIcon data-icon="inline-start" />
                      Use Camera
                    </Button>
                  ) : null}
                  <Button size="sm" variant="outline" className={action} disabled={actionPending}
                    onClick={() => void executeAction("destroyactor")}>
                    <Trash2Icon data-icon="inline-start" />
                    Destroy Actor
                  </Button>
                </div>
              ) : null}
            </div>
            <ScrollArea className="min-h-0 flex-1">
              {/* Live values to read, not to edit: their fields drop the box an editable one has. */}
              <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-x-6 px-2 pb-2 @5xl/play-panel:grid-cols-2", PLAIN_VALUES)} data-testid="debug-inspect-details">
                <DocumentationOwnerContext.Provider value={GUIDE_OWNERS.playInspector}>
                  <div className="flex min-w-0 flex-col">
                    {selected.transform ? (
                      <PropertyGrid title="Transform" readOnly orientation="horizontal" rows={playInspectTransformRows(selected.transform)} />
                    ) : null}
                    <PropertyGrid title="Identity" readOnly orientation="horizontal" rows={playInspectIdentityRows(selected)} />
                  </div>
                  {/* A component's variables are its settings, documented as in the Inspector; others are the Play Inspector's. */}
                  <DocumentationOwnerContext.Provider value={selected.kind === "component" ? { kind: "component", classId: selected.classId } : GUIDE_OWNERS.playInspector}>
                    <PropertyGrid
                      title="Variables"
                      readOnly
                      orientation="horizontal"
                      rows={playInspectVariableRows(selected.variables, selected.variableTypes, (guid) => assetsByGuid.get(guid))}
                    />
                  </DocumentationOwnerContext.Provider>
                </DocumentationOwnerContext.Provider>
              </div>
            </ScrollArea>
          </div>
        ) : (
          <Empty className="min-h-0 flex-1" data-testid="debug-inspect-empty">
            <EmptyHeader>
              <EmptyTitle>No Selection</EmptyTitle>
              <EmptyDescription>
                Select an actor or component to see its live values.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </div>
      {actionResult ? (
        <p role="status" className="shrink-0 border-t border-border px-3 py-1.5 text-xs text-muted-foreground">
          <SelectableText>{actionResult}</SelectableText>
        </p>
      ) : null}
    </PlayToolPanel>
  );
}

/**
 * The Play inspector over a polled snapshot store. It subscribes itself, so
 * the owner that polls does not re-render per snapshot.
 */
export function ConnectedDebugInspectDialog({
  store,
  ...props
}: Omit<DebugInspectDialogProps, "snapshot"> & { store: InspectWorldStore }) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return <DebugInspectDialog {...props} snapshot={snapshot} />;
}
