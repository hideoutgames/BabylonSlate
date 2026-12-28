import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import {
  compileExtensionGraph, normalizeExtensionGraphDocument, pruneExtensionGraphEdges, resolveExtensionFieldValues,
  type ExtensionFieldValue, type ExtensionFieldValues, type ExtensionGraphDocument,
} from "@haptic/assets";
import { EXTENSION_GRAPH_PAYLOAD_KEY } from "@haptic/core";
import { useDocumentActions, useOpenDocument, useRegistryState } from "./document-context";
import { useExtensionAssetTypes } from "../components/use-extension-asset-types";
import { asRecord } from "../lib/as-record";
import { findExtensionAssetType, type ExtensionAssetTypeDescriptor } from "../lib/extension-asset-types";
import type { ExtensionGraphTypeDescriptor } from "../lib/extension-graph-types";
import { useAssetGraphDiagnostics, type ShownGraphRow } from "../lib/document-diagnostics";
import { useNodeFocus } from "../lib/use-node-focus";
import { useNodeSelection } from "../lib/node-selection";

/** The open graph asset with its type; null while its extension (or the type's graph type) is unavailable. */
export interface ExtensionGraphEditingAsset {
  type: ExtensionAssetTypeDescriptor;
  graphType: ExtensionGraphTypeDescriptor;
  /** The graph, normalized against its graph type. */
  document: ExtensionGraphDocument;
  /** The asset's own field values, resolved. */
  values: ExtensionFieldValues;
  /** The validation and compile problems of `document` that a compile has shown. */
  diagnostics: ShownGraphRow[];
  /** Writes the graph (wires to pins that no longer exist pruned) beside the untouched field values. */
  commit: (next: ExtensionGraphDocument, mergeKey?: string) => void;
  /** Writes one asset field beside the untouched graph. */
  setValue: (fieldId: string, value: ExtensionFieldValue) => void;
}

export interface ExtensionGraphEditingValue {
  documentId: string;
  /** The open asset's path, which extension menu entries receive. */
  path: string | null;
  asset: ExtensionGraphEditingAsset | null;
  /** Every selected node; Details shows the first. */
  selectedNodeIds: readonly string[];
  selectedNodeId: string | null;
  setSelectedNodeIds: (nodeIds: readonly string[]) => void;
  focusedNodeId: string | null;
  /** Changes on every `focusNode`, so the canvas frames the node again. */
  focusRequest: number;
  /** Frames a node on the canvas and shows it in Details. */
  focusNode: (nodeId: string) => void;
}

const ExtensionGraphEditingContext = createContext<ExtensionGraphEditingValue | null>(null);

/* eslint-disable react-refresh/only-export-components -- context module */
export function useExtensionGraphEditing(): ExtensionGraphEditingValue {
  const value = useContext(ExtensionGraphEditingContext);
  if (!value) throw new Error("useExtensionGraphEditing must be used inside ExtensionGraphEditingProvider");
  return value;
}
/* eslint-enable react-refresh/only-export-components */

/**
 * The open extension graph document's editing state, shared by its windows: the graph and field values from the
 * payload, their problems (checked on every document change, shown once compiled), selection and Compiler Results focus. Every
 * commit writes the whole payload, so a graph edit keeps the field values and a field edit keeps the graph.
 */
export function ExtensionGraphEditingProvider({ documentId, children }: { documentId: string; children: ReactNode }) {
  const { applyAssetDocumentChange } = useDocumentActions();
  const { assetRegistry } = useRegistryState();
  const open = useOpenDocument(documentId);
  const path = open?.ref.path ?? null;
  const header = path ? assetRegistry?.getByPath(path)?.header : undefined;
  const type = findExtensionAssetType(useExtensionAssetTypes(), header?.type ?? "");
  const graphType = type?.graph;
  const content = open?.content;
  const assetGuid = header?.guid ?? documentId;
  const assetName = header?.name ?? "";

  const document = useMemo(
    () => (graphType ? normalizeExtensionGraphDocument(asRecord(content)[EXTENSION_GRAPH_PAYLOAD_KEY], graphType) : null),
    [content, graphType],
  );
  const values = useMemo(
    () => (type ? resolveExtensionFieldValues(type.fields, asRecord(content)) : null),
    [content, type],
  );
  const found = useMemo(
    () => (document && graphType ? compileExtensionGraph(document, graphType, { guid: assetGuid, name: assetName }).diagnostics : []),
    [assetGuid, assetName, document, graphType],
  );

  const commit = useCallback((next: ExtensionGraphDocument, mergeKey?: string) => {
    if (!graphType) return;
    const payload = { ...asRecord(content), [EXTENSION_GRAPH_PAYLOAD_KEY]: pruneExtensionGraphEdges(next, graphType) };
    void applyAssetDocumentChange(documentId, payload as unknown as Record<string, unknown>, mergeKey);
  }, [applyAssetDocumentChange, content, documentId, graphType]);
  const setValue = useCallback((fieldId: string, value: ExtensionFieldValue) => {
    if (!document) return;
    const raw = asRecord(content);
    const payload = { ...raw, [fieldId]: value, [EXTENSION_GRAPH_PAYLOAD_KEY]: raw[EXTENSION_GRAPH_PAYLOAD_KEY] ?? document };
    void applyAssetDocumentChange(documentId, payload as unknown as Record<string, unknown>, `extension-asset:${fieldId}`);
  }, [applyAssetDocumentChange, content, document, documentId]);

  const { selectedNodeIds, selectedNodeId, setSelectedNodeIds, setSelectedNodeId } = useNodeSelection();
  const { focusedNodeId, focusRequest, requestFocus } = useNodeFocus();
  const focusNode = useCallback((nodeId: string) => {
    requestFocus(nodeId);
    setSelectedNodeId(nodeId);
  }, [requestFocus, setSelectedNodeId]);
  const diagnostics = useAssetGraphDiagnostics({ documentId, kind: "extension-graph", path: path ?? undefined, rows: found, focusNode });

  const asset = useMemo<ExtensionGraphEditingAsset | null>(
    () => (type && graphType && document && values
      ? { type, graphType, document, values, diagnostics, commit, setValue }
      : null),
    [commit, diagnostics, document, graphType, setValue, type, values],
  );

  const value = useMemo<ExtensionGraphEditingValue>(() => ({
    documentId, path, asset, selectedNodeIds, selectedNodeId, setSelectedNodeIds, focusedNodeId, focusRequest, focusNode,
  }), [asset, documentId, focusNode, focusRequest, focusedNodeId, path, selectedNodeId, selectedNodeIds, setSelectedNodeIds]);
  return <ExtensionGraphEditingContext.Provider value={value}>{children}</ExtensionGraphEditingContext.Provider>;
}
