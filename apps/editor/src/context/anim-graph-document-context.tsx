import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from "react";
import {
  type AnimClipCatalogEntry,
  type AnimGraphDimension,
  type AnimGraphDocument,
  type AnimStateMachine,
} from "@haptic/anim-graph";
import type { AssetRegistry } from "@haptic/assets";
import { parseDocumentId } from "@haptic/core";
import { animGraphClipCatalog } from "../lib/anim-clip-catalog";
import { animGraphDocumentDiagnostics, asAnimGraph } from "../lib/anim-graph-checks";
import { collectDataGraphAssets } from "../lib/data-graph";
import { useDataCatalog } from "../lib/use-data-catalog";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import {
  useActiveDocumentId,
  useDocumentActions,
  useOpenDocument,
  useRegistryState,
} from "./document-context";
import { useOptionalValidation } from "./validation-context";
import { useDocumentWorkspace } from "./document-workspace-context";

/* eslint-disable react-refresh/only-export-components -- context module */

const DATA_TREE_KINDS = ["data-tree"] as const;

export interface AnimGraphDocumentContextValue {
  doc: AnimGraphDocument;
  latestDoc: () => AnimGraphDocument;
  commit: (next: AnimGraphDocument, mergeKey?: string) => void;
  assetRegistry: AssetRegistry | null;
  documentId: string;
  catalog: readonly AnimClipCatalogEntry[];
  catalogByGuid: ReadonlyMap<string, AnimClipCatalogEntry>;
  graphGuid: string | undefined;
  assetName: string;
  dimension: AnimGraphDimension;
  machine: AnimStateMachine;
}

const AnimGraphDocumentContext = createContext<AnimGraphDocumentContextValue | null>(null);

function useAnimGraphDocumentState(): AnimGraphDocumentContextValue {
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange, getOpenDocuments } = useDocumentActions();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const entry = useOpenDocument(documentId);
  const { catalog, catalogByGuid } = useMemo(() => {
    void registryEpoch; // Registry contents change without replacing its instance.
    const entries = animGraphClipCatalog(assetRegistry?.list() ?? []);
    const byGuid = new Map<string, AnimClipCatalogEntry>();
    for (const item of entries) byGuid.set(item.guid, item);
    return { catalog: entries, catalogByGuid: byGuid };
  }, [assetRegistry, registryEpoch]);
  // A 3D graph plays Animations on its Skeleton; a 2D graph plays Sprite Animations.
  const dimension: AnimGraphDimension = entry?.ref.kind === "anim-graph-2d" ? "2d" : "3d";
  const doc = useMemo(
    () =>
      asAnimGraph((entry?.content ?? {}) as Record<string, unknown>, catalog, dimension),
    [entry?.content, catalog, dimension],
  );
  /**
   * The stored document now. GraphEditor reports edits while it renders, so
   * the graph commits a microtask later; it builds on this, not on `doc`.
   */
  const latestDoc = useCallback(() => {
    const content = getOpenDocuments().find((open) => open.id === documentId)?.content;
    return content ? asAnimGraph(content as Record<string, unknown>, catalog, dimension) : doc;
  }, [catalog, dimension, doc, documentId, getOpenDocuments]);
  /** `mergeKey` groups one scrub's edits into one undo entry. */
  const commit = useCallback(
    (next: AnimGraphDocument, mergeKey?: string) => {
      void applyAssetDocumentChange(
        documentId,
        next as unknown as Record<string, unknown>,
        mergeKey,
      );
    },
    [applyAssetDocumentChange, documentId],
  );
  // The graph's guid names it to the running game; a Simulation's live State Machine is reported under it.
  const documentPath = entry?.ref.path;
  const graphHeader = useMemo(() => {
    void registryEpoch;
    return documentPath ? assetRegistry?.getByPath(documentPath)?.header : undefined;
  }, [assetRegistry, registryEpoch, documentPath]);
  const graphGuid = graphHeader?.guid;
  const assetName = graphHeader?.name ?? doc.name;
  const machine = doc.stateMachine;
  return useMemo<AnimGraphDocumentContextValue>(
    () => ({
      doc,
      latestDoc,
      commit,
      assetRegistry,
      documentId,
      catalog,
      catalogByGuid,
      graphGuid,
      assetName,
      dimension,
      machine,
    }),
    [assetName, assetRegistry, catalog, catalogByGuid, commit, dimension, doc, documentId, graphGuid, latestDoc, machine],
  );
}

/** Longer than the gap between two keystrokes, so typing in a node checks the graph once. */
const LIVE_CHECK_DEBOUNCE_MS = 250;

/**
 * The live check of the State Machine, every rule and every state graph, open in a tab or not, while the document is
 * the active one: what an edit fixed leaves Compiler Results, and what it broke waits for the next compile. The
 * Animation Object's graph panel publishes its script's rows, under the document's own graph id.
 */
function useAnimGraphLiveCheck({ doc, documentId, catalog, dimension }: AnimGraphDocumentContextValue): void {
  const setDiagnostics = useOptionalValidation()?.setDiagnostics;
  const active = useActiveDocumentId() === documentId;
  const { assets, schemas } = useDataCatalog();
  const sheetDocuments = useOpenDocumentsOfKinds(DATA_TREE_KINDS);
  const dataAssets = useMemo(() => collectDataGraphAssets(assets, sheetDocuments), [assets, sheetDocuments]);
  useEffect(() => {
    if (!active || !setDiagnostics) return;
    const timer = window.setTimeout(() => {
      setDiagnostics(animGraphDocumentDiagnostics(doc, { documentId, path: parseDocumentId(documentId)?.path ?? documentId, dimension, catalog, schemas, dataAssets }), {
        replaces: (row) => row.graphId.startsWith(`${documentId}:`),
        settles: true,
        live: true,
      });
    }, LIVE_CHECK_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [active, catalog, dataAssets, dimension, doc, documentId, schemas, setDiagnostics]);
}

/** Shares one parsed Animation Graph document and clip catalog across all open DockView panels. */
export function AnimGraphDocumentProvider({ children }: { children: ReactNode }) {
  const value = useAnimGraphDocumentState();
  useAnimGraphLiveCheck(value);
  return (
    <AnimGraphDocumentContext.Provider value={value}>
      {children}
    </AnimGraphDocumentContext.Provider>
  );
}

/**
 * The open Animation Graph: reads the shared workspace provider when mounted inside
 * `AnimGraphDocumentProvider`, or falls back to local computation when rendered standalone.
 */
export function useSharedAnimGraphDocument(): AnimGraphDocumentContextValue {
  const shared = useContext(AnimGraphDocumentContext);
  if (shared) return shared;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- fallback only when rendered outside provider (standalone tests)
  return useAnimGraphDocumentState();
}
/* eslint-enable react-refresh/only-export-components */
