import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import {
  createDefaultAnimGraph,
  parseAnimGraphDocument,
  resolveAnimGraphClips,
  type AnimClipCatalogEntry,
  type AnimGraphDimension,
  type AnimGraphDocument,
  type AnimStateMachine,
} from "@haptic/anim-graph";
import type { AssetRegistry } from "@haptic/assets";
import { animClipCatalogFromAssets } from "../lib/anim-clip-catalog";
import {
  useDocumentActions,
  useOpenDocument,
  useRegistryState,
} from "./document-context";
import { useDocumentWorkspace } from "./document-workspace-context";

/* eslint-disable react-refresh/only-export-components -- context module */

/** Asset types a state clip, its label or its skeleton check (an Animation's Model) can name. */
const CLIP_CATALOG_TYPES: ReadonlySet<string> = new Set([
  "Animation",
  "BlendSpace",
  "Model",
  "SpriteBlendSpace",
  "SpriteAnimation",
]);

function asAnimGraph(
  payload: Record<string, unknown>,
  catalog: readonly AnimClipCatalogEntry[] = [],
  dimension: AnimGraphDimension = "3d",
): AnimGraphDocument {
  return resolveAnimGraphClips(
    parseAnimGraphDocument(payload, dimension) ?? createDefaultAnimGraph("Locomotion", { dimension }),
    catalog,
  );
}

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
    const entries = animClipCatalogFromAssets(
      (assetRegistry?.list() ?? []).filter((asset) =>
        CLIP_CATALOG_TYPES.has(asset.header.type),
      ),
    );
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

/** Shares one parsed Animation Graph document and clip catalog across all open DockView panels. */
export function AnimGraphDocumentProvider({ children }: { children: ReactNode }) {
  const value = useAnimGraphDocumentState();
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
