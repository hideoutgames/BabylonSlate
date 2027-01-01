import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  BT_COMPOSITE_CATALOG,
  BT_DECORATOR_CATALOG,
  BT_NODE_TYPE,
  BT_SERVICE_CATALOG,
  BT_TASK_CATALOG,
  defaultPropertiesForClassId,
  kindForCatalogClassId,
  parseBlackboardDocument,
  pinsForBtKind,
  titleForBtClassId,
  validateBehaviourTree,
  type BehaviourTreeDocument,
  type BlackboardDocument,
  type BlackboardKey,
  type BtCatalogEntry,
} from "@haptic/behaviour-tree";
import type { IndexedAsset } from "@haptic/assets";
import { CODE_ASSET_TYPE, documentId, isClassAssetType } from "@haptic/core";
import { classListLabels, walkAncestry } from "@haptic/editor-kit";
import type { PaletteNode } from "@haptic/graph-ui";
import type { Diagnostic } from "@haptic/scripting";
import { asTree } from "../lib/behaviour-tree-graph-commit";
import { behaviourTreeClasses } from "../lib/behaviour-tree-classes";
import { classIdFromClassAsset, classParentLookup } from "../lib/class-asset-lookup";
import { folderPathLabel } from "../lib/content-browser-tree";
import {
  useDocumentActions,
  useOpenDocument,
  useRegistryState,
} from "./document-context";
import { useAssetGraphDiagnostics, useShownGraphRows } from "../lib/document-diagnostics";
import { useBehaviourTreeEditingActions } from "./behaviour-tree-editing-context";
import { useDocumentWorkspace } from "./document-workspace-context";

/* eslint-disable react-refresh/only-export-components -- context module */

export interface BehaviourTreeAssetSummary {
  guid: string;
  name: string;
  type: string;
  path: string;
  parentClass: string | null | undefined;
  clipName: string;
}

function catalogPalette(entries: readonly BtCatalogEntry[]): PaletteNode[] {
  return entries.map((entry) => ({
    id: entry.classId,
    title: entry.title,
    category: entry.category,
    nodeType: BT_NODE_TYPE,
    pins: pinsForBtKind(kindForCatalogClassId(entry.classId)),
    defaultData: {
      title: entry.title,
      classId: entry.classId,
      kind: kindForCatalogClassId(entry.classId),
      properties: defaultPropertiesForClassId(entry.classId),
    },
  }));
}

export interface BehaviourTreeDocumentContextValue {
  doc: BehaviourTreeDocument;
  commit: (next: BehaviourTreeDocument, mergeKey?: string) => void;
  treeGuid: string | undefined;
  treeName: string;
  paletteNodes: PaletteNode[];
  decoratorCatalog: BtCatalogEntry[];
  serviceCatalog: BtCatalogEntry[];
  /** What the tree shows a node, decorator or service by: its Class's name. */
  classTitle: (classId: string) => string;
  assets: BehaviourTreeAssetSummary[];
  assetsByGuid: ReadonlyMap<string, BehaviourTreeAssetSummary>;
  parentOf: (id: string) => string | null;
  blackboardAsset: IndexedAsset | undefined;
  blackboardDocument: BlackboardDocument | null;
  /** The linked Blackboard is still being read, so `found` checks no keys yet. */
  blackboardLoading: boolean;
  blackboardKeys: string[];
  blackboardKeyEntries: BlackboardKey[];
  /** The tree's problems a compile has shown. */
  diagnostics: Diagnostic[];
  /** Everything the tree's checks find now, shown or not. */
  found: readonly Diagnostic[];
  openClass: (classId: string) => void;
  openDocument: ReturnType<typeof useDocumentActions>["openDocument"];
  applyAssetDocumentChange: ReturnType<typeof useDocumentActions>["applyAssetDocumentChange"];
  documentId: string;
}

const BehaviourTreeDocumentContext = createContext<BehaviourTreeDocumentContextValue | null>(null);

function useBehaviourTreeDocumentState(): BehaviourTreeDocumentContextValue {
  const { documentId: workspaceDocumentId } = useDocumentWorkspace();
  const { openDocument, applyAssetDocumentChange, loadAssetDocument } = useDocumentActions();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const entry = useOpenDocument(workspaceDocumentId);
  const doc = useMemo(
    () => asTree((entry?.content ?? {}) as Record<string, unknown>),
    [entry?.content],
  );
  /** `mergeKey` groups one scrub's edits into one undo entry. */
  const commit = useCallback(
    (next: BehaviourTreeDocument, mergeKey?: string) => {
      void applyAssetDocumentChange(
        workspaceDocumentId,
        next as unknown as Record<string, unknown>,
        mergeKey,
      );
    },
    [applyAssetDocumentChange, workspaceDocumentId],
  );
  // The tree's guid names it to the running game; a Simulation's live node status and Blackboard are its.
  const documentPath = entry?.ref.path;
  const treeAsset = useMemo(() => {
    void registryEpoch;
    return documentPath ? assetRegistry?.getByPath(documentPath)?.header : undefined;
  }, [assetRegistry, registryEpoch, documentPath]);
  const treeGuid = treeAsset?.guid;
  const treeName = treeAsset?.name ?? doc.name;
  // Registry headers mutate without replacing the registry; the epoch tracks them.
  const { assets, assetsByGuid, parentOf, paletteNodes, decoratorCatalog, serviceCatalog, classTitles } = useMemo(() => {
    void registryEpoch;
    const list = assetRegistry?.list() ?? [];
    const assetsByGuid = new Map<string, BehaviourTreeAssetSummary>();
    const assets: BehaviourTreeAssetSummary[] = list.map((asset) => {
      const payload =
        asset.header.payload && typeof asset.header.payload === "object"
          ? (asset.header.payload as Record<string, unknown>)
          : {};
      const summary: BehaviourTreeAssetSummary = {
        guid: asset.header.guid,
        name: asset.header.name,
        type: asset.header.type,
        path: asset.path,
        parentClass: asset.header.parentClass,
        clipName: typeof payload.clipName === "string" ? payload.clipName : "",
      };
      assetsByGuid.set(summary.guid, summary);
      return summary;
    });
    const parentOf = classParentLookup(list);
    const titles = new Map<string, string>();
    /** The project's Classes based on `kind`, by class id, each titled by its name, with its folder where two share it. */
    const customEntries = (kind: "BTTask" | "BTDecorator" | "BTService") => {
      const classes = list.filter((asset) => isClassAssetType(asset.header.type) && walkAncestry(classIdFromClassAsset(asset), parentOf).includes(kind));
      const names = classes.map((asset) => titleForBtClassId(asset.header.name));
      const labels = classListLabels(classes.map((asset, index) => ({ name: names[index]!, path: folderPathLabel(asset.path) })));
      return classes.map((asset, index) => {
        const classId = classIdFromClassAsset(asset);
        titles.set(classId, names[index]!);
        return { classId, title: labels[index]! };
      });
    };
    const paletteNodes: PaletteNode[] = [
      ...catalogPalette(BT_COMPOSITE_CATALOG),
      ...catalogPalette(BT_TASK_CATALOG),
      ...customEntries("BTTask").map(({ classId, title }) => ({
        id: classId,
        title,
        category: "Tasks",
        nodeType: BT_NODE_TYPE,
        pins: pinsForBtKind("task"),
        defaultData: { title: titles.get(classId)!, classId, kind: "task" as const },
      })),
    ];
    const decoratorCatalog: BtCatalogEntry[] = [
      ...BT_DECORATOR_CATALOG,
      ...customEntries("BTDecorator").map((entry) => ({ ...entry, category: "Decorators" as const, kind: "decorator" as const })),
    ];
    const serviceCatalog: BtCatalogEntry[] = [
      ...BT_SERVICE_CATALOG,
      ...customEntries("BTService").map((entry) => ({ ...entry, category: "Services" as const, kind: "service" as const })),
    ];
    return { assets, assetsByGuid, parentOf, paletteNodes, decoratorCatalog, serviceCatalog, classTitles: JSON.stringify([...titles]) };
  }, [assetRegistry, registryEpoch]);
  // Made anew only as a Class is added, renamed or removed: the canvas reads the tree again with it, and the registry changes with every save.
  const classTitle = useMemo(() => {
    const titles = new Map(JSON.parse(classTitles) as Array<[classId: string, title: string]>);
    return (classId: string) => titles.get(classId) ?? titleForBtClassId(classId);
  }, [classTitles]);
  const blackboardAsset = useMemo(() => {
    void registryEpoch;
    return doc.blackboardGuid ? assetRegistry?.getByGuid(doc.blackboardGuid) : undefined;
  }, [assetRegistry, doc.blackboardGuid, registryEpoch]);
  const blackboardPath = blackboardAsset?.path;
  const linkedBlackboardContent = useOpenDocument(
    blackboardPath ? documentId({ kind: "blackboard", path: blackboardPath }) : null,
  )?.content;
  // A closed Blackboard loads from storage. Keep the path it was read from so
  // a relink, or a load that finds nothing, never shows the previous keys.
  const [loadedBlackboard, setLoadedBlackboard] = useState<{
    path: string;
    document: BlackboardDocument | null;
  } | null>(null);
  useEffect(() => {
    if (!blackboardPath) return;
    if (linkedBlackboardContent && typeof linkedBlackboardContent === "object") {
      return;
    }
    let cancelled = false;
    void loadAssetDocument("blackboard", blackboardPath).catch(() => null).then((payload) => {
      if (cancelled) return;
      setLoadedBlackboard({
        path: blackboardPath,
        document: payload && typeof payload === "object"
          ? parseBlackboardDocument(payload as Record<string, unknown>)
          : null,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [blackboardPath, linkedBlackboardContent, loadAssetDocument]);
  const blackboardDocument = useMemo(() => {
    if (linkedBlackboardContent && typeof linkedBlackboardContent === "object") {
      return parseBlackboardDocument(
        linkedBlackboardContent as Record<string, unknown>,
      );
    }
    return loadedBlackboard && loadedBlackboard.path === blackboardPath
      ? loadedBlackboard.document
      : null;
  }, [blackboardPath, linkedBlackboardContent, loadedBlackboard]);
  const blackboardLoading = blackboardPath !== undefined && !blackboardDocument && loadedBlackboard?.path !== blackboardPath;
  const blackboardKeyEntries = useMemo(
    () => blackboardDocument?.keys ?? [],
    [blackboardDocument],
  );
  const blackboardKeys = useMemo(
    () => blackboardKeyEntries.map((key) => key.name),
    [blackboardKeyEntries],
  );
  // A new object per render would re-render every node through the graph context.
  const diagnostics = useShownGraphRows(workspaceDocumentId, documentPath);
  const classes = useMemo(() => {
    void registryEpoch;
    return assetRegistry ? behaviourTreeClasses(assetRegistry.list()) : undefined;
  }, [assetRegistry, registryEpoch]);
  const found = useMemo(
    () =>
      validateBehaviourTree(doc, {
        // The tree's own asset, as Play and Compile report it, so its rows group under it and open it.
        assetGuid: documentPath ?? "tree",
        graphId: workspaceDocumentId,
        blackboardKeys: blackboardKeys.length > 0 ? blackboardKeys : undefined,
        blackboardKeyEntries: blackboardDocument?.keys,
        classes,
      }),
    [blackboardDocument, blackboardKeys, classes, doc, documentPath, workspaceDocumentId],
  );
  const openClass = useCallback(
    (classId: string) => {
      const asset = (assetRegistry?.list() ?? []).find(
        (item) =>
          isClassAssetType(item.header.type) &&
          (classIdFromClassAsset(item) === classId || item.header.guid === classId),
      );
      if (!asset) return;
      void openDocument({
        kind: asset.header.type === CODE_ASSET_TYPE ? "code" : "graph",
        path: asset.path,
        label: asset.header.name,
      });
    },
    [assetRegistry, openDocument],
  );
  return useMemo<BehaviourTreeDocumentContextValue>(
    () => ({
      doc,
      commit,
      treeGuid,
      treeName,
      paletteNodes,
      decoratorCatalog,
      serviceCatalog,
      classTitle,
      assets,
      assetsByGuid,
      parentOf,
      blackboardAsset,
      blackboardDocument,
      blackboardLoading,
      blackboardKeys,
      blackboardKeyEntries,
      diagnostics,
      found,
      openClass,
      openDocument,
      applyAssetDocumentChange,
      documentId: workspaceDocumentId,
    }),
    [
      applyAssetDocumentChange,
      assets,
      assetsByGuid,
      blackboardAsset,
      blackboardDocument,
      blackboardLoading,
      blackboardKeyEntries,
      blackboardKeys,
      classTitle,
      commit,
      decoratorCatalog,
      diagnostics,
      doc,
      found,
      openClass,
      openDocument,
      paletteNodes,
      parentOf,
      serviceCatalog,
      treeGuid,
      treeName,
      workspaceDocumentId,
    ],
  );
}

/** Shares one parsed Behaviour Tree document, asset catalogs, Blackboard load, and diagnostics across panels. */
export function BehaviourTreeDocumentProvider({ children }: { children: ReactNode }) {
  const value = useBehaviourTreeDocumentState();
  const { focusNode } = useBehaviourTreeEditingActions();
  const path = useOpenDocument(value.documentId)?.ref.path;
  useAssetGraphDiagnostics({ documentId: value.documentId, kind: "behaviour-tree", path, rows: value.blackboardLoading ? null : value.found, focusNode });
  return (
    <BehaviourTreeDocumentContext.Provider value={value}>
      {children}
    </BehaviourTreeDocumentContext.Provider>
  );
}

/**
 * The open Behaviour Tree: reads the shared workspace provider when mounted inside
 * `BehaviourTreeDocumentProvider`, or falls back to local computation when rendered standalone.
 */
export function useSharedBehaviourTreeDocument(): BehaviourTreeDocumentContextValue {
  const shared = useContext(BehaviourTreeDocumentContext);
  if (shared) return shared;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- fallback only when rendered outside provider (standalone tests)
  return useBehaviourTreeDocumentState();
}
/* eslint-enable react-refresh/only-export-components */
