import { Component, useCallback, useMemo, useRef, useState, useSyncExternalStore, type ErrorInfo, type ReactNode } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import type { ExtensionGraphDiagnostic, ExtensionGraphDocument, ExtensionGraphNode } from "@haptic/assets";
import type { ExtensionJsonValue } from "@haptic/core";
import {
  LabelHint, PanelFrame, PropertySectionTitle, WindowedList, WINDOWED_LIST_TOUCH_ROW_HEIGHT, useEditorReadOnly,
  type NestedMenuItem,
} from "@haptic/editor-kit";
import { GraphEditor, type GraphDiagnostic, type GraphDocument, type GraphChangeMeta } from "@haptic/graph-ui";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@haptic/ui/components/empty";
import { ScrollArea } from "@haptic/ui/components/scroll-area";
import { useRegistryState } from "../context/document-context";
import {
  useExtensionGraphEditing, type ExtensionGraphEditingAsset,
} from "../context/extension-graph-editing-context";
import { DiagnosticResultRow } from "../components/diagnostic-result-row";
import { ExtensionAssetSections } from "../components/extension-asset-editor";
import { ExtensionFieldList } from "../components/extension-fields";
import { MessageDetails } from "../components/message-details";
import { useExtensionMenuItems } from "../components/use-extension-menu-items";
import type { ExtensionNodeBodyProps } from "../lib/editor-extension-host";
import {
  EXTENSION_GRAPH_FIELDS_KEY, EXTENSION_GRAPH_REROUTE_PALETTE_NODE, extensionGraphNodeTitle, extensionGraphPaletteNodes,
  extensionGraphToSerialized, extensionPinsAreCompatible, serializedToExtensionGraph,
} from "../lib/extension-graph-editor-model";
import type { ExtensionGraphTypeDescriptor } from "../lib/extension-graph-types";
import { useGraphSessionViewport } from "../lib/graph-session-viewport";
import { resolvePluginIcon } from "../lib/plugin-icons";
import { useRevealResultWindow } from "../lib/use-reveal-result-window";
import { primaryDockPanel } from "../shell/window-catalog";

/** One undo entry per gesture on a Details field of one node. */
function nodeFieldMergeKey(nodeId: string, fieldId: string): string {
  return `extension-graph-node:${nodeId}:${fieldId}`;
}

/** The plain extension asset editor's state while the type's extension is off: the asset stays untouched. */
function ExtensionGraphUnavailable() {
  return <Empty data-testid="extension-graph-unavailable">
    <EmptyHeader>
      <EmptyTitle>Extension Unavailable</EmptyTitle>
      <EmptyDescription>Enable the extension that adds this asset type to edit it.</EmptyDescription>
    </EmptyHeader>
  </Empty>;
}

const isFieldRecord = (value: unknown): value is Record<string, ExtensionJsonValue> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

class NodeBodyBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("An extension node body failed to render.", error, info.componentStack);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/**
 * The node body an extension registered for `bodyId`, isolated so a throwing body shows a short error in its node
 * instead of breaking the canvas. Re-reads the registry whenever the extensions' UI registrations change.
 */
// Integration: replace with useExtensionNodeBody + ExtensionComponentBoundary
function ExtensionNodeBodySlot({ extensionGuid, bodyId, ...props }: ExtensionNodeBodyProps & { extensionGuid: string; bodyId: string }) {
  const { extensionService } = useRegistryState();
  const uiRevision = useSyncExternalStore(extensionService.subscribe, () => extensionService.getSnapshot().uiRevision);
  const Body = useMemo(() => {
    void uiRevision; // The registry changes without replacing the service.
    return extensionService.nodeBody(extensionGuid, bodyId);
  }, [bodyId, extensionGuid, extensionService, uiRevision]);
  if (!Body) return null;
  const fallback = <p role="alert" className="text-xs text-destructive">{`Node body ${bodyId} is not available.`}</p>;
  return <NodeBodyBoundary key={uiRevision} fallback={fallback}><Body {...props} /></NodeBodyBoundary>;
}

function ExtensionGraphCanvas({ asset }: { asset: ExtensionGraphEditingAsset }) {
  const editing = useExtensionGraphEditing();
  const { documentId, setSelectedNodeIds, path } = editing;
  const { document, graphType, commit } = asset;
  const readOnly = useEditorReadOnly();
  const { sessionViewport, onSessionViewportChange } = useGraphSessionViewport(documentId);
  const initialGraph = useMemo(() => extensionGraphToSerialized(document, graphType), [document, graphType]);
  const types = useMemo(() => new Map(graphType.nodes.map((node) => [node.id, node])), [graphType]);
  // Entry rows hide once the graph holds their node, so the palette follows which entry types are present.
  const entryKey = document.nodes.filter((node) => types.get(node.type)?.entry).map((node) => node.type).sort().join("|");
  const paletteNodes = useMemo(
    () => extensionGraphPaletteNodes(graphType, document),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the entry types present, not every edit
    [graphType, entryKey],
  );
  const describeNode = useCallback((nodeType: string) => types.get(nodeType)?.description, [types]);
  const nodeIcon = useCallback((nodeType: string) => {
    const Icon = resolvePluginIcon(types.get(nodeType)?.iconKey);
    return Icon ? <Icon aria-hidden="true" /> : undefined;
  }, [types]);
  const renderNodeBody = useCallback((nodeId: string, data: Record<string, unknown>) => {
    const type = types.get(String(data.__nodeType ?? ""));
    if (!type?.body) return null;
    const fields = isFieldRecord(data[EXTENSION_GRAPH_FIELDS_KEY]) ? data[EXTENSION_GRAPH_FIELDS_KEY] : {};
    return <div className="max-w-88 border-t px-3 py-2 text-xs" data-testid={`extension-graph-node-body-${nodeId}`}>
      <ExtensionNodeBodySlot extensionGuid={graphType.extensionGuid} bodyId={type.body} nodeId={nodeId} type={type.id} fields={fields} readOnly={readOnly} />
    </div>;
  }, [graphType.extensionGuid, readOnly, types]);
  const diagnostics = useMemo<GraphDiagnostic[]>(() => asset.diagnostics.map((row) => ({
    nodeId: row.nodeId, pinId: row.pinId, severity: row.severity, message: row.message,
  })), [asset.diagnostics]);
  // Extension menu entries read the node the menu was opened on when they run.
  const documentRef = useRef(document);
  documentRef.current = document;
  const menuNodeRef = useRef<{ id: string; type: string | null } | null>(null);
  const extensionItems = useExtensionMenuItems("graph.node", useCallback(() => ({
    asset: path, graphId: null, node: menuNodeRef.current,
  }), [path]));
  const contextMenuItemsForNode = useCallback((nodeId: string): NestedMenuItem[] => {
    menuNodeRef.current = { id: nodeId, type: documentRef.current.nodes.find((node) => node.id === nodeId)?.type ?? null };
    return extensionItems;
  }, [extensionItems]);
  const onChange = useCallback((next: GraphDocument, meta?: GraphChangeMeta) => {
    commit(
      serializedToExtensionGraph(next, graphType),
      meta?.kind === "position" && meta.transactionId ? `extension-graph-node-move:${meta.transactionId}` : undefined,
    );
  }, [commit, graphType]);
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="extension-graph-editor">
      <GraphEditor
        initialGraph={initialGraph}
        diagnostics={diagnostics}
        paletteNodes={paletteNodes}
        reroute={{ paletteNode: EXTENSION_GRAPH_REROUTE_PALETTE_NODE }}
        describeNode={describeNode}
        nodeIcon={nodeIcon}
        renderNodeBody={renderNodeBody}
        pinCompatibility={extensionPinsAreCompatible}
        singleExecOutputOnConnect
        addNodeHistoryScope="extension"
        sessionViewport={sessionViewport}
        onSessionViewportChange={onSessionViewportChange}
        onSelectionChange={setSelectedNodeIds}
        focusedNodeId={editing.focusedNodeId ?? undefined}
        focusRequest={editing.focusRequest}
        commitPositionsOnDragEnd
        contextMenuItemsForNode={contextMenuItemsForNode}
        onChange={onChange}
      />
    </div>
  );
}

export function ExtensionGraphCanvasPanel(_props: IDockviewPanelProps) {
  void _props;
  const { asset } = useExtensionGraphEditing();
  return (
    <PanelFrame className="flex-1" data-testid="extension-graph-canvas-panel">
      {asset ? <ExtensionGraphCanvas asset={asset} /> : <ExtensionGraphUnavailable />}
    </PanelFrame>
  );
}

function withNode(document: ExtensionGraphDocument, node: ExtensionGraphNode): ExtensionGraphDocument {
  return { ...document, nodes: document.nodes.map((entry) => (entry.id === node.id ? node : entry)) };
}

/** The selected node's fields; edits that remove dynamic exec outputs drop their wires in the same undo step. */
function ExtensionGraphNodeDetails({ asset, node }: { asset: ExtensionGraphEditingAsset; node: ExtensionGraphNode }) {
  const type = asset.graphType.nodes.find((entry) => entry.id === node.type)!;
  const title = extensionGraphNodeTitle(type, node.fields);
  const heading = <span>{title}</span>;
  return (
    <section className="flex min-w-0 flex-col" aria-label={title} data-testid="extension-graph-node-details">
      <PropertySectionTitle>
        {type.description ? <LabelHint hint={type.description} underline={false}>{heading}</LabelHint> : heading}
      </PropertySectionTitle>
      {type.fields.length > 0 ? (
        <div className="flex min-w-0 flex-col gap-2 p-2">
          <ExtensionFieldList
            extensionGuid={asset.graphType.extensionGuid}
            fields={type.fields}
            values={node.fields}
            idPrefix={`extension-graph-node-${node.id}`}
            onChange={(fieldId, value) => asset.commit(
              withNode(asset.document, { ...node, fields: { ...node.fields, [fieldId]: value } }),
              nodeFieldMergeKey(node.id, fieldId),
            )}
          />
        </div>
      ) : (
        <Empty>
          <EmptyTitle>No Properties</EmptyTitle>
        </Empty>
      )}
    </section>
  );
}

export function ExtensionGraphDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { asset, selectedNodeIds } = useExtensionGraphEditing();
  if (!asset) {
    return <PanelFrame className="flex-1" data-testid="extension-graph-details-panel"><ExtensionGraphUnavailable /></PanelFrame>;
  }
  // One selected node of a known type shows its fields; anything else shows the asset's own.
  const node = selectedNodeIds.length === 1 ? asset.document.nodes.find((entry) => entry.id === selectedNodeIds[0]) : undefined;
  const known = node && asset.graphType.nodes.some((entry) => entry.id === node.type) ? node : undefined;
  return (
    <PanelFrame className="flex-1" data-testid="extension-graph-details-panel">
      <ScrollArea className="min-h-0 flex-1">
        {known ? (
          <ExtensionGraphNodeDetails key={known.id} asset={asset} node={known} />
        ) : (
          <ExtensionAssetSections type={asset.type} values={asset.values} onChange={asset.setValue} />
        )}
      </ScrollArea>
    </PanelFrame>
  );
}

function diagnosticDetails(row: ExtensionGraphDiagnostic, document: ExtensionGraphDocument, graphType: ExtensionGraphTypeDescriptor): string {
  const node = row.nodeId ? document.nodes.find((entry) => entry.id === row.nodeId) : undefined;
  const type = node ? graphType.nodes.find((entry) => entry.id === node.type) : undefined;
  const lines = [`${row.severity}: ${row.code}`, row.message];
  if (node) lines.push(`Node: ${type ? extensionGraphNodeTitle(type, node.fields) : node.type} (${node.id})`);
  if (row.pinId) {
    const pin = [...(type?.inputs ?? []), ...(type?.outputs ?? []), ...(type?.execOutputs ?? [])].find((entry) => entry.id === row.pinId);
    lines.push(`Pin: ${pin?.name || row.pinId}`);
  }
  return lines.join("\n");
}

const sameDiagnostic = (a: ExtensionGraphDiagnostic, b: ExtensionGraphDiagnostic) =>
  a.code === b.code && a.message === b.message && a.nodeId === b.nodeId && a.pinId === b.pinId;

/** Validation and compile diagnostics. Tapping a row focuses its node; a double-tap or **Open** also brings the Graph forward. */
function ExtensionGraphCompilerResults({ asset, onFocusNode, onReveal }: {
  asset: ExtensionGraphEditingAsset;
  onFocusNode: (nodeId: string) => void;
  onReveal: (open: boolean) => void;
}) {
  const rows = asset.diagnostics;
  const [selectedRow, setSelectedRow] = useState<ExtensionGraphDiagnostic | null>(null);
  const selected = selectedRow && rows.some((row) => sameDiagnostic(row, selectedRow)) ? selectedRow : null;
  const choose = (row: ExtensionGraphDiagnostic, open: boolean) => {
    setSelectedRow(row);
    if (row.nodeId) onFocusNode(row.nodeId);
    onReveal(open);
  };
  const details = (row: ExtensionGraphDiagnostic) => diagnosticDetails(row, asset.document, asset.graphType);
  return (
    <>
      {rows.length === 0 ? (
        <Empty>
          <EmptyTitle>No Issues</EmptyTitle>
          <EmptyDescription>{`This ${asset.type.title} compiles cleanly.`}</EmptyDescription>
        </Empty>
      ) : (
        <ScrollArea className="min-h-0 flex-1 py-1">
          <WindowedList itemCount={rows.length} rowHeight={WINDOWED_LIST_TOUCH_ROW_HEIGHT}>
            {(index) => {
              const row = rows[index]!;
              return (
                <DiagnosticResultRow
                  severity={row.severity}
                  message={row.message}
                  code={row.code}
                  selected={selected !== null && sameDiagnostic(row, selected)}
                  onSelect={() => choose(row, false)}
                  onOpen={() => choose(row, true)}
                  details={details(row)}
                  testId={`extension-graph-diagnostic-${row.code}`}
                />
              );
            }}
          </WindowedList>
        </ScrollArea>
      )}
      {selected ? (
        <MessageDetails title="Diagnostic Details" message={details(selected)} onClose={() => setSelectedRow(null)} />
      ) : null}
    </>
  );
}

export function ExtensionGraphCompilerResultsPanel(props: IDockviewPanelProps) {
  const { asset, focusNode } = useExtensionGraphEditing();
  const revealGraph = useRevealResultWindow(props, primaryDockPanel("extension-graph"));
  return (
    <PanelFrame className="flex-1" data-testid="extension-graph-compiler-results-panel">
      {asset ? <ExtensionGraphCompilerResults asset={asset} onFocusNode={focusNode} onReveal={revealGraph} /> : <ExtensionGraphUnavailable />}
    </PanelFrame>
  );
}
