import { assetTypeLabel, formatValue } from "@haptic/core";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from "react";
import { NodeDocumentation } from "./node-documentation";
import { MessageDetails } from "./message-details";
import { DiagnosticResultRow } from "./diagnostic-result-row";
import { blackboardKeyPickerType } from "../lib/blackboard-key-type";
import { diagnosticLocation, diagnosticRowDetails } from "../lib/diagnostic-details";
import { useDrawerResults } from "../lib/document-diagnostics";
import { useRevealResultWindow } from "../lib/use-reveal-result-window";
import { useResultsDrawer } from "../shell/results-drawer";
import { primaryDockPanel } from "../shell/window-catalog";
import type { IDockviewPanelProps } from "dockview-react";
import {
  addDecorator,
  addService,
  behaviourTreeToSerialized,
  BT_CHILDREN_HANDLE,
  BT_COMPOSITE_CATALOG,
  BT_PARENT_HANDLE,
  BT_TASK_CATALOG,
  canReparentNode,
  deleteSubtree,
  duplicateSubtrees,
  hydrateBehaviourTreeForEditor,
  kindForCatalogClassId,
  moveAttachment,
  propertiesForChangedClass,
  propertyFieldsForClassId,
  duplicateAttachment,
  removeAttachment,
  titleForBtClassId,
  wrapInSequence,
  type BehaviourTreeDocument,
  type BtAbortMode,
  type BtNode,
  type BtPropertyField,
} from "@haptic/behaviour-tree";
import {
  AssetPicker,
  CatalogDialog,
  CatalogItemButton,
  PanelFrame,
  PropertyGrid,
  SelectableText,
  TypeColorMark,
  WindowedList,
  useTwoLineRowHeight,
  assetRowIdentity,
  mergePropertyRows,
  pinPickerColorVar,
  pinPickerLabel,
  useCatalogSearchState,
  type NestedMenuItem,
  type PropertyRow,
  type Vector3Value,
} from "@haptic/editor-kit";
import { BT_DEBUG_GRAPH_ID } from "@haptic/bridge";
import {
  GraphEditor,
  GraphKeybindsContext,
  breakpointMenuItems,
  formatTreeLayout,
  treeEdgeOptions,
  treeNodeTypes,
  type GraphFormatLayout,
} from "@haptic/graph-ui";
import { defaultJsValue, typeClassIdFromPinType, typeIdFromPinType } from "@haptic/scripting";
import { Button } from "@haptic/ui/components/button";
import { Empty, EmptyDescription, EmptyTitle } from "@haptic/ui/components/empty";
import { ScrollArea } from "@haptic/ui/components/scroll-area";
import { commitBehaviourTreeGraphChange } from "../lib/behaviour-tree-graph-commit";
import { typedValueRows } from "../lib/typed-value-rows";
import { useValueRowEditors } from "../lib/use-value-row-editors";
import { ValueRowPickers } from "./value-row-pickers";
import { documentBatch } from "../lib/document-batch";
import { useSharedBehaviourTreeDocument } from "../context/behaviour-tree-document-context";
import {
  useBehaviourTreeAttachmentCatalog,
  useBehaviourTreeEditingActions,
  useBehaviourTreeFocus,
  useBehaviourTreeSelection,
} from "../context/behaviour-tree-editing-context";
import { usePlay } from "../context/play-context";
import { useBreakpointStore } from "../context/breakpoints-context";
import { useBreakpointSettingsEditor } from "../lib/use-breakpoint-settings-editor";
import { sessionReportNodeTitle } from "../lib/session-report-locations";
import { useBehaviourTreeRunTrace, useGraphDebugStore } from "../context/graph-debug-context";
import { useGraphSessionViewport } from "../lib/graph-session-viewport";
import { BEHAVIOUR_TREE_DOCUMENTATION } from "../lib/graph-documentation";

const BT_HIDDEN_TOOLBAR_ACTIONS: Array<"copy" | "paste" | "breakLinks"> = [
  "copy",
  "paste",
  "breakLinks",
];

function vectorFromUnknown(value: unknown): [number, number, number] {
  if (Array.isArray(value) && value.length >= 3) {
    return [Number(value[0]) || 0, Number(value[1]) || 0, Number(value[2]) || 0];
  }
  if (value && typeof value === "object") {
    const row = value as Record<string, unknown>;
    return [Number(row.x) || 0, Number(row.y) || 0, Number(row.z) || 0];
  }
  return [0, 0, 0];
}

function propertyValue(field: BtPropertyField, properties: Record<string, unknown>): unknown {
  return properties[field.key];
}

/** One scrub or typed edit on a node or attachment field is one undo step. */
function btFieldMergeKey(
  nodeId: string,
  ownerId: string,
  updates: Record<string, unknown>,
): string {
  return `behaviour-tree:${nodeId}:${ownerId}:${Object.keys(updates).sort().join(",")}`;
}

function useBehaviourTreeDocument() {
  return useSharedBehaviourTreeDocument();
}

export function BehaviourTreeGraphPanel(_props: IDockviewPanelProps) {
  void _props;
  const {
    doc,
    commit,
    treeGuid,
    treeName,
    paletteNodes,
    diagnostics,
    openClass,
    documentId,
  } = useBehaviourTreeDocument();
  const play = usePlay();
  const initialGraph = useMemo(
    () => hydrateBehaviourTreeForEditor(behaviourTreeToSerialized(doc)),
    [doc],
  );
  const { sessionViewport, onSessionViewportChange } =
    useGraphSessionViewport(documentId);
  // While a Simulation debugs this tree, the canvas shows what the followed instance ran and each node's status.
  const runTrace = useBehaviourTreeRunTrace(treeGuid);
  const { selectedId, attachmentId } = useBehaviourTreeSelection();
  const { focusedNodeId, focusRequest } = useBehaviourTreeFocus();
  const {
    setSelectedId,
    setSelectedIds,
    setAttachmentId,
    setAttachmentCatalog,
  } = useBehaviourTreeEditingActions();
  const knownNodeIds = useRef<Set<string> | null>(null);
  /** The node added last, which the canvas selects too, so the Delete key acts on what the Inspector shows. */
  const [addedId, setAddedId] = useState<string>();
  /** The node the canvas last reported as selected, if any. */
  const canvasSelectedId = useRef<string | null>(null);
  /** Every node the canvas last reported as selected. */
  const canvasSelection = useRef<string[]>([]);
  const nodeIdKey = doc.nodes.map((node) => node.id).join("\0");
  useEffect(() => {
    const current = new Set(doc.nodes.map((node) => node.id));
    if (knownNodeIds.current === null) {
      knownNodeIds.current = current;
      return;
    }
    const added = [...current].filter((id) => !knownNodeIds.current!.has(id));
    knownNodeIds.current = current;
    if (added.length === 0) return;
    // The last one that is not inside another: a copied group's own node, not its last child.
    const inside = new Set(doc.nodes.flatMap((node) => (current.has(node.id) && added.includes(node.id) ? node.children : [])));
    const chosen = added.findLast((id) => !inside.has(id)) ?? added[added.length - 1]!;
    setAddedId(chosen);
    setSelectedId(chosen);
    setAttachmentId(null);
  }, [doc.nodes, nodeIdKey, setAttachmentId, setSelectedId]);

  // GraphEditor puts these callbacks in the context every node reads, so they keep one
  // identity and read the latest tree and selection when they are called.
  const latest = useRef({ doc, selectedId, attachmentId, commit, openClass });
  useLayoutEffect(() => {
    latest.current = { doc, selectedId, attachmentId, commit, openClass };
  });
  const rootId = doc.rootId;

  // Breakpoints use the session's terms: the tree's guid and its graph id. Every node, the root
  // included, runs, so any can have one.
  const breakpointStore = useBreakpointStore();
  const graphKeybinds = useContext(GraphKeybindsContext);
  const breakpointLabel = useCallback((nodeId: string) => ({
    className: treeName,
    graphName: "Behaviour Tree",
    nodeTitle: sessionReportNodeTitle("BehaviourTree", latest.current.doc, nodeId) ?? nodeId,
  }), [treeName]);
  const { edit: editBreakpoint, dialog: breakpointSettingsDialog } = useBreakpointSettingsEditor(breakpointStore);
  const breakpoints = useMemo(
    () => breakpointStore && treeGuid
      ? breakpointStore.graphView(treeGuid, BT_DEBUG_GRAPH_ID, breakpointLabel, {
        canBreak: () => true,
        edit: (nodeId) => editBreakpoint({
          location: { assetGuid: treeGuid, graphId: BT_DEBUG_GRAPH_ID, nodeId },
          nodeTitle: breakpointLabel(nodeId).nodeTitle,
          pins: null,
        }),
      })
      : undefined,
    [breakpointLabel, breakpointStore, editBreakpoint, treeGuid],
  );

  const nodeMenu = useCallback(
    (nodeId: string): NestedMenuItem[] => [
      {
        id: "add-decorator",
        label: "Add Decorator",
        testId: "bt-menu-add-decorator",
        onSelect: () => {
          setSelectedId(nodeId);
          setAttachmentCatalog("decorator");
        },
      },
      {
        id: "wrap",
        label: "Wrap in Sequence",
        testId: "bt-menu-wrap",
        onSelect: () => {
          const { doc, commit } = latest.current;
          commit(wrapInSequence(doc, nodeId));
        },
      },
      {
        id: "duplicate",
        label: "Duplicate",
        shortcut: graphKeybinds.duplicate[0],
        testId: "bt-menu-duplicate",
        disabled: nodeId === rootId,
        onSelect: () => {
          const { doc, commit } = latest.current;
          // On a node of the canvas selection it copies the whole group.
          const selection = canvasSelection.current;
          commit(duplicateSubtrees(doc, selection.includes(nodeId) ? selection : [nodeId]));
        },
      },
      {
        id: "delete",
        label: "Delete",
        testId: "bt-menu-delete",
        variant: "destructive",
        disabled: nodeId === rootId,
        onSelect: () => {
          const { doc, selectedId, commit } = latest.current;
          commit(deleteSubtree(doc, nodeId));
          if (selectedId === nodeId) setSelectedId(doc.rootId);
        },
      },
      // On a node of the canvas selection, the breakpoint items act on the whole group.
      ...(breakpoints
        ? (() => {
            const selection = canvasSelection.current;
            const items = breakpointMenuItems(breakpoints, selection.includes(nodeId) ? selection : [nodeId], nodeId, graphKeybinds);
            return items.length > 0 ? [{ type: "separator" as const, id: "breakpoint-separator" }, ...items] : [];
          })()
        : []),
    ],
    // The root is the only document fact baked into the items; the tree node menu builds them when it opens.
    [breakpoints, graphKeybinds, rootId, setAttachmentCatalog, setSelectedId],
  );

  const duplicateRow = useCallback((nodeId: string, id: string) => {
    const { doc, commit } = latest.current;
    const duplicated = duplicateAttachment(doc, nodeId, id);
    if (!duplicated) return;
    commit(duplicated.doc);
    setSelectedId(nodeId);
    setAttachmentId(duplicated.id);
  }, [setAttachmentId, setSelectedId]);
  const removeRow = useCallback((nodeId: string, id: string) => {
    const { doc, commit } = latest.current;
    commit(removeAttachment(doc, nodeId, id));
    setAttachmentId(null);
  }, [setAttachmentId]);

  // The Duplicate and Delete keys act on the selected decorator or service, else on the nodes: Duplicate copies them
  // with their children, as the menu does, and Delete is the graph's own, as the toolbar's (the root stays).
  const onSelectionCommand = useCallback((command: "duplicate" | "delete", nodeIds: string[]): boolean => {
    const { doc, attachmentId, commit } = latest.current;
    const owner = attachmentId
      ? doc.nodes.find((node) => [...node.decorators, ...node.services].some((row) => row.id === attachmentId))
      : undefined;
    if (attachmentId && owner) {
      if (command === "duplicate") duplicateRow(owner.id, attachmentId);
      else removeRow(owner.id, attachmentId);
      return true;
    }
    if (command === "delete") return false;
    const next = duplicateSubtrees(doc, nodeIds);
    if (next !== doc) commit(next);
    return true;
  }, [duplicateRow, removeRow]);

  const attachmentMenu = useCallback(
    (nodeId: string, id: string): NestedMenuItem[] => [
      {
        id: "open-class",
        label: "Open Class",
        onSelect: () => {
          const { doc, openClass } = latest.current;
          const node = doc.nodes.find((item) => item.id === nodeId);
          const row =
            node?.decorators.find((item) => item.id === id) ??
            node?.services.find((item) => item.id === id);
          if (row) openClass(row.classId);
        },
      },
      {
        id: "duplicate",
        label: "Duplicate",
        shortcut: graphKeybinds.duplicate[0],
        testId: "bt-menu-duplicate-attachment",
        onSelect: () => duplicateRow(nodeId, id),
      },
      {
        id: "remove",
        label: "Remove",
        variant: "destructive",
        shortcut: graphKeybinds.delete[0],
        testId: "bt-menu-remove-attachment",
        onSelect: () => removeRow(nodeId, id),
      },
    ],
    [duplicateRow, graphKeybinds, removeRow],
  );

  const canConnect = useCallback(
    (connection: {
      source: string;
      target: string;
      sourceHandle: string;
      targetHandle: string;
    }) => {
      if (connection.sourceHandle !== BT_CHILDREN_HANDLE) return false;
      if (connection.targetHandle !== BT_PARENT_HANDLE) return false;
      return canReparentNode(latest.current.doc, connection.target, connection.source);
    },
    [],
  );

  const onAttachmentSelect = useCallback(
    (id: string | null) => {
      setAttachmentId(id);
      if (!id) return;
      const owner = latest.current.doc.nodes.find(
        (node) =>
          node.decorators.some((row) => row.id === id) ||
          node.services.some((row) => row.id === id),
      );
      if (owner) setSelectedId(owner.id);
    },
    [setAttachmentId, setSelectedId],
  );

  const onAttachmentDoubleClick = useCallback((nodeId: string, id: string) => {
    const { doc, openClass } = latest.current;
    const node = doc.nodes.find((item) => item.id === nodeId);
    const row =
      node?.decorators.find((item) => item.id === id) ??
      node?.services.find((item) => item.id === id);
    if (row) openClass(row.classId);
  }, []);

  const onNodeDoubleClick = useCallback((nodeId: string) => {
    const { doc, openClass } = latest.current;
    const node = doc.nodes.find((item) => item.id === nodeId);
    if (node) openClass(node.classId);
  }, []);

  const onNavigateRequest = useCallback(
    (request: { nodeId?: string }) => {
      if (request.nodeId) onNodeDoubleClick(request.nodeId);
    },
    [onNodeDoubleClick],
  );

  const onSelectionChange = useCallback(
    (nodeIds: string[]) => {
      const { doc } = latest.current;
      canvasSelection.current = nodeIds;
      const nextId = nodeIds[0];
      if (!nextId) {
        // Deselecting a node on the canvas clears Details. The empty
        // selection reported on mount keeps the default Root selection,
        // and a deleted node leaves the selection its delete chose.
        const previous = canvasSelectedId.current;
        canvasSelectedId.current = null;
        if (previous && doc.nodes.some((node) => node.id === previous)) {
          setSelectedId(null);
          setAttachmentId(null);
        }
        return;
      }
      canvasSelectedId.current = nextId;
      setSelectedIds(nodeIds);
      setAttachmentId((current) => {
        // Several nodes show the properties they share, never one node's attachment.
        if (!current || nodeIds.length > 1) return null;
        const owner = doc.nodes.find((node) => node.id === nextId);
        if (!owner) return null;
        const onNode =
          owner.decorators.some((row) => row.id === current) ||
          owner.services.some((row) => row.id === current);
        return onNode ? current : null;
      });
    },
    [setAttachmentId, setSelectedId, setSelectedIds],
  );

  // A wire chosen after a decorator or service is what Delete removes.
  const onEdgeSelectionChange = useCallback((edgeIds: string[]) => {
    if (edgeIds.length > 0) setAttachmentId(null);
  }, [setAttachmentId]);

  // A decorator or service can be selected while no node of the canvas is, when an empty click changes no selection.
  const onEmptyCanvasClick = useCallback(() => setAttachmentId(null), [setAttachmentId]);

  // Format lays the tree out top-down in its stored child order, so the order it runs in never changes.
  const formatLayout = useCallback<GraphFormatLayout>((input) => {
    const { doc } = latest.current;
    const childIndex = new Map<string, number>();
    for (const node of doc.nodes) node.children.forEach((childId, index) => childIndex.set(childId, index));
    return formatTreeLayout(input, {
      rootId: doc.rootId,
      compareSiblings: (a, b) => (childIndex.get(a.id) ?? 0) - (childIndex.get(b.id) ?? 0),
    });
  }, []);

  const onChange = useCallback<NonNullable<ComponentProps<typeof GraphEditor>["onChange"]>>(
    (graph, meta) => {
      const { doc, selectedId, commit } = latest.current;
      const selected = doc.nodes.find((node) => node.id === selectedId) ?? null;
      const parentId =
        selected && selected.kind !== "task" ? selected.id : doc.rootId;
      const { next } = commitBehaviourTreeGraphChange(doc, graph, meta, parentId);
      commit(next);
    },
    [],
  );

  return (
    <PanelFrame className="flex-1">
      <div
        className="bt-graph-canvas flex h-full min-h-0 flex-col"
        data-testid="behaviour-tree-editor"
      >
        <GraphEditor
          initialGraph={initialGraph}
          documentation={BEHAVIOUR_TREE_DOCUMENTATION}
          nodeTypes={treeNodeTypes}
          defaultEdgeOptions={treeEdgeOptions}
          nodesDraggable={!play.playing}
          nodeDragHandle=".bt-node-drag-handle"
          connectEndMode="add-node"
          replaceIncomingOnConnect
          onSelectionCommand={onSelectionCommand}
          nodesFocusable={false}
          sessionViewport={sessionViewport}
          onSessionViewportChange={onSessionViewportChange}
          canConnect={canConnect}
          commitPositionsOnDragEnd
          readOnly={play.playing}
          runTrace={runTrace}
          breakpoints={breakpoints}
          paletteNodes={paletteNodes}
          diagnostics={diagnostics}
          focusedNodeId={play.focusedNodeId ?? focusedNodeId ?? undefined}
          focusRequest={play.focusedNodeId ? undefined : focusRequest}
          selectedAttachmentId={attachmentId}
          onAttachmentSelect={onAttachmentSelect}
          onAttachmentDoubleClick={onAttachmentDoubleClick}
          onNodeDoubleClick={onNodeDoubleClick}
          onNavigateRequest={onNavigateRequest}
          contextMenuItemsForNode={nodeMenu}
          contextMenuItemsForAttachment={attachmentMenu}
          hiddenToolbarActions={BT_HIDDEN_TOOLBAR_ACTIONS}
          selectedNodeId={addedId}
          onSelectionChange={onSelectionChange}
          onEdgeSelectionChange={onEdgeSelectionChange}
          onEmptyCanvasClick={onEmptyCanvasClick}
          formatLayout={formatLayout}
          onChange={onChange}
        />
      </div>
      {breakpointSettingsDialog}
    </PanelFrame>
  );
}

/** A checkbox per Blackboard key; an observed key the Blackboard lacks stays listed, marked, until it is unticked. */
function observedKeyRows(observed: readonly string[], keys: readonly string[], onChange: (observed: string[]) => void): PropertyRow[] {
  const known = new Set(keys);
  return [...keys, ...new Set(observed.filter((key) => !known.has(key)))].map((key) => ({
    id: `observed-${key}`,
    kind: "boolean" as const,
    // Nodes look keys up by name, so a key reads as it is spelled.
    label: known.has(key) ? key : `${key} (Not in Blackboard)`,
    verbatimLabel: true,
    value: observed.includes(key),
    ...(known.has(key) ? {} : { error: "The Blackboard has no key of this name." }),
    onChange: (on: boolean) => onChange(on ? [...observed, key] : observed.filter((name) => name !== key)),
  }));
}

/** The Blackboard values of the Simulation's followed instance of the tree, or null before it reports. */
function useBlackboardWatch(treeGuid: string | undefined): Readonly<Record<string, unknown>> | null {
  const store = useGraphDebugStore();
  const subscribe = useCallback(
    (listener: () => void) => store?.subscribeBlackboard(listener) ?? (() => {}),
    [store],
  );
  return useSyncExternalStore(subscribe, () => (store && treeGuid ? store.blackboard(treeGuid) : null));
}

export function BehaviourTreeBlackboardPanel(_props: IDockviewPanelProps) {
  void _props;
  const {
    doc,
    commit,
    treeGuid,
    assets,
    blackboardAsset,
    blackboardDocument,
  } = useBehaviourTreeDocument();
  const [blackboardPick, setBlackboardPick] = useState(false);
  const blackboardWatch = useBlackboardWatch(treeGuid);
  const keys = blackboardDocument?.keys ?? [];

  return (
    <PanelFrame className="flex-1" data-testid="behaviour-tree-blackboard">
      <div className="flex min-h-0 flex-1 flex-col gap-2 p-2">
        <PropertyGrid
          rows={[
            {
              id: "blackboard",
              kind: "asset",
              label: "Blackboard",
              value: doc.blackboardGuid,
              placeholder: "None",
              onPick: () => setBlackboardPick(true),
              onChange: (value) => commit({ ...doc, blackboardGuid: value }),
              ...assetRowIdentity(
                blackboardAsset
                  ? {
                      name: blackboardAsset.header.name,
                      type: blackboardAsset.header.type,
                    }
                  : undefined,
              ),
            },
          ]}
        />
        {doc.blackboardGuid ? (
          keys.length > 0 ? (
            <ScrollArea className="min-h-0 flex-1" data-testid="bt-blackboard-keys">
              <ul className="flex flex-col gap-1">
                {keys.map((key) => (
                  <li
                    key={key.name}
                    className="flex min-h-7 items-center justify-between gap-2 rounded-md px-2 text-sm pointer-coarse:min-h-[var(--touch-control)]"
                    data-testid={`bt-blackboard-key-${key.name}`}
                  >
                    <SelectableText>{key.name}</SelectableText>
                    <TypeColorMark
                      colorVar={pinPickerColorVar(blackboardKeyPickerType(key))}
                      label={pinPickerLabel(blackboardKeyPickerType(key))}
                    />
                  </li>
                ))}
              </ul>
            </ScrollArea>
          ) : (
            <Empty>
              <EmptyTitle>No Keys</EmptyTitle>
              <EmptyDescription>
                Open the Blackboard document to add keys.
              </EmptyDescription>
            </Empty>
          )
        ) : (
          <Empty>
            <EmptyTitle>No Blackboard</EmptyTitle>
            <EmptyDescription>
              Link a Blackboard asset to inspect keys.
            </EmptyDescription>
          </Empty>
        )}
        {blackboardWatch ? (
          <div data-testid="bt-blackboard-watch" className="text-xs">
            {Object.entries(blackboardWatch).map(([key, value]) => (
              <div key={key}>
                <SelectableText>
                  {key}: {formatValue(value)}
                </SelectableText>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <AssetPicker
        open={blackboardPick}
        onOpenChange={setBlackboardPick}
        assets={assets}
        allowedTypes={["Blackboard"]}
        title="Pick Blackboard"
        allowNone
        onPick={(guid) => {
          commit({ ...doc, blackboardGuid: guid });
          setBlackboardPick(false);
        }}
        data-testid="bt-blackboard-picker"
      />
    </PanelFrame>
  );
}

/** Tapping a row focuses its node; a double-tap or **Open** also brings the graph window forward. */
export function BehaviourTreeCompilerResultsPanel(props: IDockviewPanelProps) {
  const twoLineRowHeight = useTwoLineRowHeight();
  const { diagnostics, doc, treeName, documentId } = useBehaviourTreeDocument();
  const { focusNode } = useBehaviourTreeEditingActions();
  // The tree, then the node as the canvas titles it; a node the tree no longer has leaves the tree alone.
  const locationOf = (row: (typeof diagnostics)[number]) =>
    diagnosticLocation(treeName, row.nodeId ? sessionReportNodeTitle("BehaviourTree", doc, row.nodeId) : undefined);
  const detailsOf = (row: (typeof diagnostics)[number]) =>
    diagnosticRowDetails({ severity: row.severity, code: row.code, message: row.message, location: locationOf(row) });
  const revealGraph = useRevealResultWindow(props, primaryDockPanel("behaviour-tree"));
  useResultsDrawer(props, diagnostics.length === 0, useDrawerResults(documentId));
  const [selectedDiagnostic, setSelectedDiagnostic] = useState<(typeof diagnostics)[number] | null>(null);
  const selected = selectedDiagnostic && diagnostics.some((row) => row.code === selectedDiagnostic.code && row.message === selectedDiagnostic.message && row.nodeId === selectedDiagnostic.nodeId) ? selectedDiagnostic : null;
  const choose = (row: (typeof diagnostics)[number], open: boolean) => {
    setSelectedDiagnostic(row);
    if (row.nodeId) focusNode(row.nodeId);
    revealGraph(open);
  };

  return (
    <PanelFrame className="flex-1" data-testid="behaviour-tree-compiler-results">
      {diagnostics.length === 0 ? (
        <Empty>
          <EmptyTitle>No Issues</EmptyTitle>
          <EmptyDescription>
            This behaviour tree compiles cleanly.
          </EmptyDescription>
        </Empty>
      ) : (
        <ScrollArea className="min-h-0 flex-1 py-1">
          <WindowedList
            itemCount={diagnostics.length}
            rowHeight={twoLineRowHeight}
          >
            {(index) => {
              const row = diagnostics[index]!;
              return (
                <DiagnosticResultRow
                  severity={row.severity}
                  message={row.message}
                  code={row.code}
                  selected={selected !== null && row.code === selected.code && row.message === selected.message && row.nodeId === selected.nodeId}
                  onSelect={() => choose(row, false)}
                  onOpen={() => choose(row, true)}
                  location={locationOf(row)}
                  details={detailsOf(row)}
                  testId={`behaviour-tree-diagnostic-${row.code}`}
                />
              );
            }}
          </WindowedList>
        </ScrollArea>
      )}
      {selected ? <MessageDetails title="Diagnostic Details" message={detailsOf(selected)} onClose={() => setSelectedDiagnostic(null)} /> : null}
    </PanelFrame>
  );
}

function AttachmentCatalogDialog({
  selectedNodeId,
}: {
  selectedNodeId: string | null;
}) {
  const { doc, commit, decoratorCatalog, serviceCatalog } = useBehaviourTreeDocument();
  const { setAttachmentId } = useBehaviourTreeEditingActions();
  const { attachmentCatalog, setAttachmentCatalog } = useBehaviourTreeAttachmentCatalog();
  const catalogSearch = useCatalogSearchState();
  const catalogEntries =
    attachmentCatalog === "service" ? serviceCatalog : decoratorCatalog;
  const filteredCatalog = useMemo(() => {
    const needle = catalogSearch.search.trim().toLowerCase();
    if (!needle) return catalogEntries;
    return catalogEntries.filter((entry) =>
      `${entry.title} ${entry.classId}`.toLowerCase().includes(needle),
    );
  }, [catalogEntries, catalogSearch.search]);

  return (
    <CatalogDialog
      open={attachmentCatalog !== null}
      onOpenChange={(open) => {
        if (!open) setAttachmentCatalog(null);
      }}
      title={attachmentCatalog === "service" ? "Add Service" : "Add Decorator"}
      categories={[{ id: "all", label: "All", count: catalogEntries.length }]}
      activeCategoryId="all"
      onCategoryChange={() => undefined}
      search={catalogSearch.search}
      onSearchChange={catalogSearch.setSearch}
      focusSearch
      data-testid="bt-attachment-catalog"
    >
      <div className="flex flex-col gap-2">
        {filteredCatalog.map((entry) => (
          <CatalogItemButton
            key={entry.classId}
            data-testid={`bt-attachment-item-${entry.classId}`}
            onClick={() => {
              if (!selectedNodeId) return;
              const next =
                attachmentCatalog === "service"
                  ? addService(doc, selectedNodeId, entry.classId)
                  : addDecorator(doc, selectedNodeId, entry.classId);
              const node = next.nodes.find((row) => row.id === selectedNodeId);
              const added =
                attachmentCatalog === "service"
                  ? node?.services.at(-1)?.id
                  : node?.decorators.at(-1)?.id;
              commit(next);
              if (added) setAttachmentId(added);
              setAttachmentCatalog(null);
            }}
          >
            {entry.title}
          </CatalogItemButton>
        ))}
      </div>
    </CatalogDialog>
  );
}

export function BehaviourTreeDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const {
    doc,
    commit,
    decoratorCatalog,
    serviceCatalog,
    parentOf,
    blackboardKeys,
    blackboardKeyEntries,
    assets,
    assetsByGuid,
  } = useBehaviourTreeDocument();
  const { selectedIds, attachmentId } = useBehaviourTreeSelection();
  const { setAttachmentId, setAttachmentCatalog } = useBehaviourTreeEditingActions();
  const [assetPick, setAssetPick] = useState<BtAssetPick | null>(null);
  const { editors: valueRowEditors, picks: valuePicks } = useValueRowEditors();
  /** A Set / Compare Blackboard Value's Asset and Class rows by their key's type: nodes share one only when it matches. */
  const valueRowKeys = new Map<PropertyRow, string>();
  const selectedNodes = selectedIds.flatMap((id) => doc.nodes.find((node) => node.id === id) ?? []);
  // Several nodes show the rows they share; attachments stay per node.
  const multi = selectedNodes.length > 1;
  const selected = multi ? null : (selectedNodes[0] ?? null);
  const edit = documentBatch(doc, commit);
  /** Gathers every selected node's asset pick when a shared asset row opens the picker. */
  const pickCollector: { requests: BtAssetPick[] | null } = { requests: null };
  const pickAsset = (request: BtAssetPick) => {
    if (pickCollector.requests) pickCollector.requests.push(request);
    else setAssetPick(request);
  };
  const attachment =
    selected?.decorators.find((row) => row.id === attachmentId) ??
    selected?.services.find((row) => row.id === attachmentId) ??
    null;
  const isDecorator = Boolean(
    selected?.decorators.some((row) => row.id === attachmentId),
  );
  const keyOptions = [
    { value: "", label: "None" },
    ...blackboardKeys.map((key) => ({ value: key, label: key })),
  ];

  const toRows = (
    fields: readonly BtPropertyField[],
    properties: Record<string, unknown>,
    write: (updates: Record<string, unknown>) => void,
  ): PropertyRow[] => {
    const typedValue =
      fields.some((field) => field.kind === "blackboardKey") &&
      fields.some((field) => field.key === "value");
    const selectedKey = typeof properties.key === "string" ? properties.key : "";
    const selectedEntry = blackboardKeyEntries.find(
      (entry) => entry.name === selectedKey,
    );
    const selectedType = selectedEntry?.type;
    return fields.flatMap<PropertyRow>((field) => {
      if (typedValue && field.key === "value") {
        if (!selectedKey || !selectedType) return [];
        const rows = typedValueRows(
          typeIdFromPinType(selectedType),
          propertyValue(field, properties),
          (value) => write({ [field.key]: value }),
          valueRowEditors,
          {
            label: field.label,
            pinId: field.id,
            typeClassId: typeClassIdFromPinType(selectedType),
            container: selectedType.kind === "array" || selectedType.kind === "map" ? selectedType.kind : "single",
            unit: selectedEntry?.unit,
          },
        );
        for (const row of rows) if (row.kind === "asset") valueRowKeys.set(row, `${row.id}:${JSON.stringify(selectedType)}`);
        return rows;
      }
      const raw = propertyValue(field, properties);
      if (field.kind === "number") {
        return [
          {
            id: field.id,
            kind: "number" as const,
            label: field.label,
            value: Number(raw ?? 0),
            min: field.min,
            max: field.max,
            onChange: (value: number) => write({ [field.key]: value }),
          },
        ];
      }
      if (field.kind === "boolean") {
        return [
          {
            id: field.id,
            kind: "boolean" as const,
            label: field.label,
            value: Boolean(raw),
            onChange: (value: boolean) => write({ [field.key]: value }),
          },
        ];
      }
      if (field.kind === "vector3") {
        return [
          {
            id: field.id,
            kind: "vector3" as const,
            label: field.label,
            value: vectorFromUnknown(raw),
            onChange: (value: Vector3Value) =>
              write({ [field.key]: { x: value[0], y: value[1], z: value[2] } }),
          },
        ];
      }
      const fieldKeyOptions = field.blackboardKeyKinds
        ? [
            { value: "", label: "None" },
            ...blackboardKeyEntries
              .filter((key) => field.blackboardKeyKinds!.includes(key.type.kind))
              .map((key) => ({ value: key.name, label: key.name })),
          ]
        : keyOptions;
      if (field.kind === "enum" || (field.kind === "blackboardKey" && (field.blackboardKeyKinds || fieldKeyOptions.length > 1))) {
        return [
          {
            id: field.id,
            kind: "enum" as const,
            label: field.label,
            value: String(raw ?? ""),
            options: field.options ?? fieldKeyOptions,
            // Nodes look keys up by name, so a key reads as it is spelled.
            ...(field.kind === "blackboardKey" ? { verbatim: true } : {}),
            onChange: (value: string) => {
              if (field.key === "clipKind") {
                write({ clipKind: value, clipAssetGuid: "", clipName: "" });
                return;
              }
              if (field.kind === "blackboardKey" && typedValue) {
                const type = blackboardKeyEntries.find(
                  (entry) => entry.name === value,
                )?.type;
                write(
                  type
                    ? { [field.key]: value, value: defaultJsValue(type) }
                    : { [field.key]: value },
                );
                return;
              }
              write({ [field.key]: value });
            },
          },
        ];
      }
      if (field.kind === "asset") {
        const guid = typeof raw === "string" ? raw : "";
        const picked = guid ? assetsByGuid.get(guid) : undefined;
        return [
          {
            id: field.id,
            kind: "asset" as const,
            label: field.label,
            value: guid || null,
            placeholder: "None",
            // Several nodes share an asset row only when it takes the same asset type.
            ...(multi ? { assetTypes: [field.assetType ?? "Audio"] } : {}),
            onPick: () =>
              pickAsset({
                key: field.key,
                assetType: field.assetType ?? "Audio",
                write: (value) => {
                  if (field.key === "clipAssetGuid") {
                    const picked = value ? assetsByGuid.get(value) : undefined;
                    write({
                      clipAssetGuid: value ?? "",
                      clipName:
                        field.assetType === "Animation"
                          ? (picked?.clipName ?? "")
                          : "",
                    });
                    return;
                  }
                  write({ [field.key]: value ?? "" });
                },
              }),
            onChange: (value: string | null) => {
              if (field.key === "clipAssetGuid") {
                write({ clipAssetGuid: value ?? "", clipName: "" });
                return;
              }
              write({ [field.key]: value ?? "" });
            },
            ...assetRowIdentity(
              picked ? { name: picked.name, type: picked.type } : undefined,
            ),
          },
        ];
      }
      return [
        {
          id: field.id,
          kind: "text" as const,
          label: field.label,
          value: raw === undefined ? "" : String(raw),
          onChange: (value: string) => write({ [field.key]: value }),
        },
      ];
    });
  };

  const changedClass = (from: { classId: string; properties: Record<string, unknown> }, classId: string) =>
    propertiesForChangedClass(from, classId, (key) => blackboardKeyEntries.find((entry) => entry.name === key)?.type.kind);

  /** A node's Class and property rows; they read and write through `edit`, so a batch changes every selected node at once. */
  const nodeRows = (node: BtNode): PropertyRow[] => {
    const classOptions = (
      node.kind === "task" ? BT_TASK_CATALOG : BT_COMPOSITE_CATALOG
    ).map((entry) => ({ value: entry.classId, label: entry.title }));
    return [
      {
        id: "classId",
        kind: "enum",
        label: "Class",
        value: node.classId,
        options: classOptions.some((row) => row.value === node.classId)
          ? classOptions
          : [{ value: node.classId, label: titleForBtClassId(node.classId) }, ...classOptions],
        onChange: (classId) =>
          edit.write(
            patchNode(edit.read(), node.id, {
              classId,
              kind: kindForCatalogClassId(classId, parentOf),
              properties: changedClass(node, classId),
            }),
          ),
      },
      ...toRows(
        propertyFieldsForClassId(node.classId, node.properties),
        node.properties,
        (updates) => {
          const current = edit.read();
          const latest = current.nodes.find((row) => row.id === node.id) ?? node;
          edit.write(
            patchNode(current, node.id, {
              properties: { ...latest.properties, ...updates },
            }),
            btFieldMergeKey(node.id, "node", updates),
          );
        },
      ),
    ];
  };

  const rows: PropertyRow[] = [];
  if (multi) {
    const items = selectedNodes.map(nodeRows);
    rows.push(...mergePropertyRows(items, { batch: edit.batch, key: (row) => valueRowKeys.get(row) ?? row.id }).map((row): PropertyRow => row.kind !== "asset" ? row : {
      ...row,
      // One pick goes to every selected node, each through its own write.
      onPick: () => {
        const requests: BtAssetPick[] = [];
        pickCollector.requests = requests;
        const ask = () => {
          for (const itemRows of items) {
            const entry = itemRows.find((candidate) => candidate.id === row.id);
            if (entry?.kind === "asset") entry.onPick();
          }
        };
        try {
          // A Value row's picks go to the value pickers; the nodes' own asset fields fill `requests`.
          valuePicks.pickEach([ask], edit.batch);
        } finally {
          pickCollector.requests = null;
        }
        if (requests.length === 0) return;
        setAssetPick({
          ...requests[0]!,
          write: (value) => edit.batch(() => requests.forEach((request) => request.write(value))),
        });
      },
    }));
  }
  if (selected && !attachment) rows.push(...nodeRows(selected));
  if (selected && attachment && isDecorator) {
    const classOptions = decoratorCatalog.map((entry) => ({
      value: entry.classId,
      label: entry.title,
    }));
    rows.push({
      id: "attachmentClass",
      kind: "enum",
      label: "Decorator",
      value: attachment.classId,
      options: classOptions.some((row) => row.value === attachment.classId)
        ? classOptions
        : [
            {
              value: attachment.classId,
              label: titleForBtClassId(attachment.classId),
            },
            ...classOptions,
          ],
      onChange: (classId) =>
        commit(
          patchNode(doc, selected.id, {
            decorators: selected.decorators.map((row) =>
              row.id === attachment.id ? { ...row, classId, properties: changedClass(row, classId) } : row,
            ),
          }),
        ),
    });
    rows.push({
      id: "abortMode",
      kind: "enum",
      label: "Abort Mode",
      value: "abortMode" in attachment ? attachment.abortMode : "none",
      options: [
        { value: "none", label: "None" },
        { value: "self", label: "Self" },
        { value: "lowerPriority", label: "Lower Priority" },
        { value: "both", label: "Both" },
      ],
      onChange: (value) =>
        commit(
          patchNode(doc, selected.id, {
            decorators: selected.decorators.map((row) =>
              row.id === attachment.id
                ? { ...row, abortMode: value as BtAbortMode }
                : row,
            ),
          }),
        ),
    });
    rows.push(
      ...toRows(propertyFieldsForClassId(attachment.classId, attachment.properties), attachment.properties, (updates) =>
        commit(
          patchNode(doc, selected.id, {
            decorators: selected.decorators.map((row) =>
              row.id === attachment.id
                ? { ...row, properties: { ...row.properties, ...updates } }
                : row,
            ),
          }),
          btFieldMergeKey(selected.id, attachment.id, updates),
        ),
      ),
    );
  }
  if (selected && attachment && !isDecorator) {
    const classOptions = serviceCatalog.map((entry) => ({
      value: entry.classId,
      label: entry.title,
    }));
    rows.push({
      id: "attachmentClass",
      kind: "enum",
      label: "Service",
      value: attachment.classId,
      options: classOptions.some((row) => row.value === attachment.classId)
        ? classOptions
        : [
            {
              value: attachment.classId,
              label: titleForBtClassId(attachment.classId),
            },
            ...classOptions,
          ],
      onChange: (classId) =>
        commit(
          patchNode(doc, selected.id, {
            services: selected.services.map((row) =>
              row.id === attachment.id ? { ...row, classId, properties: changedClass(row, classId) } : row,
            ),
          }),
        ),
    });
    if ("intervalMs" in attachment) {
      rows.push({
        id: "intervalMs",
        kind: "number",
        label: "Interval",
        unit: "ms",
        value: attachment.intervalMs,
        min: 0,
        onChange: (intervalMs) =>
          commit(
            patchNode(doc, selected.id, {
              services: selected.services.map((row) =>
                row.id === attachment.id ? { ...row, intervalMs } : row,
              ),
            }),
            btFieldMergeKey(selected.id, attachment.id, { intervalMs }),
          ),
      });
      rows.push({
        id: "randomDeviationMs",
        kind: "number",
        label: "Random Deviation",
        unit: "ms",
        value: attachment.randomDeviationMs,
        min: 0,
        onChange: (randomDeviationMs) =>
          commit(
            patchNode(doc, selected.id, {
              services: selected.services.map((row) =>
                row.id === attachment.id ? { ...row, randomDeviationMs } : row,
              ),
            }),
            btFieldMergeKey(selected.id, attachment.id, { randomDeviationMs }),
          ),
      });
    }
    rows.push(
      ...toRows(propertyFieldsForClassId(attachment.classId, attachment.properties), attachment.properties, (updates) =>
        commit(
          patchNode(doc, selected.id, {
            services: selected.services.map((row) =>
              row.id === attachment.id
                ? { ...row, properties: { ...row.properties, ...updates } }
                : row,
            ),
          }),
          btFieldMergeKey(selected.id, attachment.id, updates),
        ),
      ),
    );
  }

  return (
    <PanelFrame>
      <div data-testid="bt-details" className="flex flex-col gap-2 p-2">
        {/* A selected decorator or service documents its own page, a node (or several of one class) its class's. */}
        <NodeDocumentation graph="behaviour-tree" nodeIds={attachment ? [attachment.classId] : selectedNodes.map((node) => node.classId)}>
          <PropertyGrid title={multi ? `${selectedNodes.length} Nodes` : undefined} rows={rows} />
        </NodeDocumentation>
        {selected && attachment && "observedKeys" in attachment ? (
          <div data-testid="bt-observed-keys">
            <PropertyGrid
              title="Observed Keys"
              rows={observedKeyRows(attachment.observedKeys, blackboardKeys, (observedKeys) =>
                commit(
                  patchNode(doc, selected.id, {
                    decorators: selected.decorators.map((row) =>
                      row.id === attachment.id ? { ...row, observedKeys } : row,
                    ),
                  }),
                ))}
            />
            {blackboardKeys.length === 0 ? (
              <p className="px-2 text-xs text-muted-foreground">
                {doc.blackboardGuid ? "The Blackboard has no keys to observe." : "Link a Blackboard to choose its keys."}
              </p>
            ) : null}
          </div>
        ) : null}
        {selected ? (
          <div className="flex flex-col gap-1">
            <Button
              type="button"
              variant="outline"
              className="pointer-coarse:min-h-[var(--touch-control)]"
              data-testid="bt-add-decorator"
              onClick={() => setAttachmentCatalog("decorator")}
            >
              Add Decorator
            </Button>
            <Button
              type="button"
              variant="outline"
              className="pointer-coarse:min-h-[var(--touch-control)]"
              data-testid="bt-add-service"
              onClick={() => setAttachmentCatalog("service")}
            >
              Add Service
            </Button>
            {attachment ? (
              <div className="flex flex-wrap gap-1">
                <Button
                  type="button"
                  variant="outline"
                  className="pointer-coarse:min-h-[var(--touch-control)]"
                  data-testid="bt-attachment-up"
                  onClick={() => commit(moveAttachment(doc, selected.id, attachment.id, -1))}
                >
                  Move Up
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="pointer-coarse:min-h-[var(--touch-control)]"
                  data-testid="bt-attachment-down"
                  onClick={() => commit(moveAttachment(doc, selected.id, attachment.id, 1))}
                >
                  Move Down
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="pointer-coarse:min-h-[var(--touch-control)]"
                  data-testid="bt-duplicate-attachment"
                  onClick={() => {
                    const duplicated = duplicateAttachment(doc, selected.id, attachment.id);
                    if (!duplicated) return;
                    commit(duplicated.doc);
                    setAttachmentId(duplicated.id);
                  }}
                >
                  Duplicate
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="pointer-coarse:min-h-[var(--touch-control)]"
                  data-testid="bt-remove-attachment"
                  onClick={() => {
                    commit(removeAttachment(doc, selected.id, attachment.id));
                    setAttachmentId(null);
                  }}
                >
                  Remove
                </Button>
              </div>
            ) : null}
          </div>
        ) : multi ? null : (
          <p className="text-sm text-muted-foreground">Select a node</p>
        )}
      </div>
      <AssetPicker
        open={assetPick !== null}
        onOpenChange={(open) => {
          if (!open) setAssetPick(null);
        }}
        assets={assets}
        allowedTypes={assetPick ? [assetPick.assetType] : ["Audio"]}
        title={
          assetPick
            ? `Pick ${assetTypeLabel(assetPick.assetType)}`
            : "Pick Asset"
        }
        allowNone
        onPick={(guid) => {
          assetPick?.write(guid);
          setAssetPick(null);
        }}
        data-testid="bt-asset-picker"
      />
      <ValueRowPickers editors={valueRowEditors} picks={valuePicks} />
      <AttachmentCatalogDialog selectedNodeId={selected?.id ?? null} />
    </PanelFrame>
  );
}

/** The asset picker's request: which property, which asset type, and how a pick is written. */
interface BtAssetPick {
  key: string;
  assetType: string;
  write: (value: string | null) => void;
}

function patchNode(
  doc: BehaviourTreeDocument,
  nodeId: string,
  patch: Partial<BtNode>,
): BehaviourTreeDocument {
  return {
    ...doc,
    nodes: doc.nodes.map((node) =>
      node.id === nodeId ? { ...node, ...patch } : node,
    ),
  };
}
