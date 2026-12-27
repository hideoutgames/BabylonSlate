import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { SearchEntry, SearchOpenTarget } from "@haptic/assets";
import {
  CONTENT_BROWSER_ID,
  documentId,
  labelFromPath,
} from "@haptic/core";
import { openCodeMethods } from "../lib/code-header";
import { currentSearchScript } from "../lib/search-catalog";
import { useDocumentActions, useRegistryState } from "./document-context";
import { useValidation } from "./validation-context";
import {
  documentOpenForTarget,
  graphFocusNodeId,
  opensScriptMode,
  revealAssetFromTarget,
  sceneFocusActorId,
} from "../lib/search-navigation";

export type ProjectSearchStatus = "idle" | "pending" | "ready";

interface ProjectSearchContextValue {
  query: (needle: string) => SearchEntry[];
  searchStatus: ProjectSearchStatus;
  beginSearchRebuild: () => void;
  cancelSearchRebuild: () => void;
  pendingTarget: SearchOpenTarget | null;
  clearPendingTarget: () => void;
  /** Forgets a result whose Scene the user did not open after all (Cancel at the unsaved Scene's prompt, Dismiss while it loads). */
  dropSearchResult: () => void;
  openSearchResult: (entry: SearchEntry) => Promise<void>;
  /** Shows the Content Browser with the asset selected in its folder, even one that opens as a document. */
  revealAsset: (guid: string, path: string) => void;
}

const ProjectSearchContext = createContext<ProjectSearchContextValue | null>(
  null,
);

export function ProjectSearchProvider({ children }: { children: ReactNode }) {
  const { openDocument, setActiveDocument, getOpenDocuments, onSceneLoadDismissed } = useDocumentActions();
  const { searchIndex, assetRegistry } = useRegistryState();
  const { setFocusDiagnostic } = useValidation();
  const [pendingTarget, setPendingTarget] = useState<SearchOpenTarget | null>(
    null,
  );
  const [searchStatus, setSearchStatus] = useState<ProjectSearchStatus>("idle");
  const abortRef = useRef<AbortController | null>(null);
  const generationRef = useRef(0);
  // Rebuilds start from events; read the index and registry as of the last
  // commit and the open documents live, so edits need not re-render this.
  const latest = { searchIndex, assetRegistry, getOpenDocuments, pendingTarget };
  const latestRef = useRef(latest);
  useLayoutEffect(() => {
    latestRef.current = latest;
  });

  const cancelSearchRebuild = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    generationRef.current += 1;
    setSearchStatus("idle");
  }, []);

  const beginSearchRebuild = useCallback(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const generation = ++generationRef.current;
    const { searchIndex: index, assetRegistry: registry } = latestRef.current;
    if (!index || !registry) {
      setSearchStatus("idle");
      return;
    }
    setSearchStatus("pending");
    const openDocuments = latestRef.current.getOpenDocuments();
    const overlays = openDocuments
      .filter((doc) => doc.content && doc.ref.path)
      .map((doc) => ({
        path: doc.ref.path,
        payload: {
          ...doc.content as Record<string, unknown>,
          // A saved Code asset's header lists its methods; its open tab's may be edited since.
          ...(doc.ref.kind === "code" ? openCodeMethods(doc.content, registry.list(), doc.ref.path) : {}),
        },
      }));
    void index
      .rebuild(registry, {
        signal: controller.signal,
        openDocuments: overlays,
        currentScript: currentSearchScript(registry.list(), openDocuments),
      })
      .then(() => {
        if (generation !== generationRef.current) return;
        setSearchStatus("ready");
      })
      .catch(() => {
        if (generation !== generationRef.current) return;
        if (controller.signal.aborted) return;
        setSearchStatus("idle");
      });
  }, []);

  const query = useCallback(
    (needle: string) => {
      if (searchStatus !== "ready") return [];
      return searchIndex?.query(needle) ?? [];
    },
    [searchIndex, searchStatus],
  );

  const clearPendingTarget = useCallback(() => {
    setPendingTarget(null);
  }, []);

  const dropSearchResult = useCallback(() => {
    if (!latestRef.current.pendingTarget) return;
    setPendingTarget(null);
    // The node it would have opened at, stored for the Scene that stays closed.
    setFocusDiagnostic(null);
  }, [setFocusDiagnostic]);

  // Dismissing a Scene that failed to load, or still loads, leaves it closed too; Retry keeps the result.
  useEffect(() => onSceneLoadDismissed(dropSearchResult), [dropSearchResult, onSceneLoadDismissed]);

  /** The latest `openSearchResult` call: an earlier one that fails late leaves the later one's focus alone. */
  const openRequestRef = useRef(0);
  const openSearchResult = useCallback(
    async (entry: SearchEntry) => {
      const request = ++openRequestRef.current;
      const dest = documentOpenForTarget(entry.target);
      const actorId = sceneFocusActorId(entry.target);
      const reveal = revealAssetFromTarget(entry.target);
      const nodeId = graphFocusNodeId(entry.target);
      const componentId = entry.target.kind === "class-component" ? entry.target.componentId : null;
      // Shown once the document's tab is there (`PendingSceneSearchFocus`, `PendingScriptSearchFocus`, the Code tab for a method); an earlier
      // result still waiting for its tab gives way.
      const waits = actorId || reveal || entry.target.kind === "script-member" || entry.target.kind === "code-method" ||
        opensScriptMode(entry.target);
      setPendingTarget(waits ? entry.target : null);

      if (dest.kind !== "content-browser") {
        const id = documentId({ kind: dest.kind, path: dest.path });
        const alreadyOpen = getOpenDocuments().some((doc) => doc.id === id);
        // Without a node, an earlier result's focus ends: a Scene's script would open at that node, not at this result.
        setFocusDiagnostic(nodeId || componentId ? {
          severity: "info",
          code: "search",
          message: "Search result",
          assetGuid: dest.path,
          graphId: id,
          ...(nodeId ? { nodeId } : {}),
          ...(componentId ? { componentId } : {}),
        } : null, id);
        if (alreadyOpen) {
          setActiveDocument(id);
        } else {
          try {
            await openDocument({
              kind: dest.kind,
              path: dest.path,
              label: latestRef.current.assetRegistry?.getByPath(dest.path)?.header.name ?? labelFromPath(dest.path),
            });
          } catch (error) {
            // Nothing opened for it, so it must not take over the document when that opens later.
            if (latestRef.current.pendingTarget === entry.target) setPendingTarget(null);
            if ((nodeId || componentId) && openRequestRef.current === request) setFocusDiagnostic(null);
            throw error;
          }
        }
        return;
      }

      setActiveDocument(CONTENT_BROWSER_ID);
    },
    [getOpenDocuments, openDocument, setActiveDocument, setFocusDiagnostic],
  );

  const revealAsset = useCallback((guid: string, path: string) => {
    // A Class target with a path is revealed, never opened, by the Content Browser.
    setPendingTarget({ kind: "class", classId: "", guid, path });
    setActiveDocument(CONTENT_BROWSER_ID);
  }, [setActiveDocument]);

  const value = useMemo<ProjectSearchContextValue>(
    () => ({
      query,
      searchStatus,
      beginSearchRebuild,
      cancelSearchRebuild,
      pendingTarget,
      clearPendingTarget,
      dropSearchResult,
      openSearchResult,
      revealAsset,
    }),
    [
      beginSearchRebuild,
      cancelSearchRebuild,
      clearPendingTarget,
      dropSearchResult,
      openSearchResult,
      revealAsset,
      pendingTarget,
      query,
      searchStatus,
    ],
  );

  return (
    <ProjectSearchContext.Provider value={value}>
      {children}
    </ProjectSearchContext.Provider>
  );
}

/* eslint-disable react-refresh/only-export-components -- context module */
/** The project search, or null outside `ProjectSearchProvider` (a window rendered on its own). */
export function useOptionalProjectSearch(): ProjectSearchContextValue | null {
  return useContext(ProjectSearchContext);
}

export function useProjectSearch(): ProjectSearchContextValue {
  const context = useContext(ProjectSearchContext);
  if (!context) {
    throw new Error("useProjectSearch requires ProjectSearchProvider");
  }
  return context;
}
/* eslint-enable react-refresh/only-export-components */
