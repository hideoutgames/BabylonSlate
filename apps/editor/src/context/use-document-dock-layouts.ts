import { useCallback, useRef, useState } from "react";
import type { DockviewApi } from "dockview-react";
import type { createAppSettingsStore } from "@haptic/vfs";
import { captureAdaptiveDockviewLayout, isPhoneDockLayout } from "../shell/phone-dock-layout";
import { dockLayoutFitsGrid, withDockGaps } from "../shell/dock-host-size";
import {
  documentSceneMode,
  hasSceneModes,
  parseSceneDocumentLayout,
  sceneModesForKind,
  type SceneMode,
} from "../shell/scene-document-layout";
import { dockFocusPlace, returnDockFocus } from "../shell/dock-focus-place";
import { applyFocusLayout, focusKeepPanelIds } from "../shell/layout-ops";
import { rebuildDefaultLayout } from "../shell/default-layout";
import {
  capturePanelPlacement,
  isDockWindowOpen as isDockWindowOpenOnApi,
  listDockPanels,
  toggleDockWindow as toggleDockWindowOnApi,
  type DockWindowApi,
} from "../shell/dock-window-ops";
import { isGraphContentPanelId } from "../shell/function-graph-panels";
import { clearMinimisedResults, forgetMinimisedResults, moveMinimisedResults, openDrawer, type DrawerDock, type DrawerGroup } from "../shell/results-drawer";
import type { DockGrid } from "../shell/dock-grid-placement";
import {
  isDockviewDocumentKind,
  listDockWindows,
  resultsDockPanel,
  type DockWindowOptions,
} from "../shell/window-catalog";
import {
  dockviewApiKey,
  dockviewApiKeyPairs,
  dockviewApiKeysForDocument,
  type DockviewSurface,
  type PreFocusSnapshot,
} from "../shell/dockview-surface";
import {
  classDocumentShowsPrefab,
  classParentLookup,
  registryClassParentLookup,
} from "../lib/class-asset-lookup";
import { moveKeyedEntry } from "../lib/move-keyed-entry";
import type { DocumentService } from "../services/document-service";
import type { ProjectService } from "../services/project-service";

function asDockWindowApi(api: DockviewApi): DockWindowApi {
  return api as unknown as DockWindowApi;
}

function dockOptionsForIndexed(
  kind: string,
  indexed:
    | { header: { type: string; parentClass?: string | null } }
    | undefined,
  parentOf: (id: string) => string | null | undefined,
  sceneMode?: SceneMode,
  sourceControlIntegrated?: boolean,
): DockWindowOptions {
  return {
    actorPrefab:
      kind !== "graph" ||
      !indexed ||
      classDocumentShowsPrefab(indexed.header.parentClass, (id) => parentOf(id) ?? null),
    sceneMode: hasSceneModes(kind) ? (sceneMode ?? "design") : undefined,
    sourceControlIntegrated: kind === "source-control" ? sourceControlIntegrated === true : undefined,
  };
}

/**
 * The layout to save for a dock, or null when its windows overflow its grid:
 * clamped to their minimum sizes, they hold no proportions, and the document
 * keeps the layout it has (`dock-host-size.ts`).
 */
function captureLaidOutLayout(api: DockviewApi): Record<string, unknown> | null {
  const layout = captureAdaptiveDockviewLayout(api);
  return dockLayoutFitsGrid(layout) ? layout : null;
}

function findWindowDefinition(
  kind: string,
  panelId: string,
  dockOptions: DockWindowOptions = {},
) {
  if (!isDockviewDocumentKind(kind)) return undefined;
  return listDockWindows(kind, dockOptions).find((entry) => entry.id === panelId);
}

function restorePreFocusSnapshot(
  id: string,
  snapshot: PreFocusSnapshot,
  apis: Map<string, DockviewApi>,
): void {
  const api =
    apis.get(dockviewApiKey(id, snapshot.surface)) ?? apis.get(id);
  // Windows Focus kept stay mounted: a remounted Viewport reloads its Scene and ends a running Simulation.
  api?.fromJSON(withDockGaps(snapshot.layout as never), { reuseExistingPanels: true });
}

export interface DocumentDockLayoutDeps {
  documentService: DocumentService;
  projectService: ProjectService;
  settingsStore: ReturnType<typeof createAppSettingsStore>;
  /** Re-derives the document context value. */
  bump: () => void;
}

/**
 * Each open document's DockView layouts: the live APIs per surface, Focus
 * snapshots, remembered panel placements and the Windows menu.
 * Every callback keeps its identity for the provider's lifetime.
 */
export function useDocumentDockLayouts({
  documentService,
  projectService,
  settingsStore,
  bump,
}: DocumentDockLayoutDeps) {
  const dockviewApisRef = useRef(new Map<string, DockviewApi>());
  const dockSubscriptionsRef = useRef(new Map<string, Array<{ dispose: () => void }>>());
  const preFocusLayoutsRef = useRef(new Map<string, PreFocusSnapshot>());
  const focusedLayoutsRef = useRef(new Map<string, Record<string, unknown>>());
  const [focusedLayoutIds, setFocusedLayoutIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [dockWindowTick, setDockWindowTick] = useState(0);

  const bumpDockWindows = useCallback(() => {
    setDockWindowTick((v) => v + 1);
  }, []);

  const disposeDockSubscriptions = useCallback((id?: string) => {
    const keys = id
      ? [id, ...dockviewApiKeysForDocument(id)].filter(
          (key, index, all) => all.indexOf(key) === index,
        )
      : [...dockSubscriptionsRef.current.keys()];
    for (const key of keys) {
      for (const sub of dockSubscriptionsRef.current.get(key) ?? []) {
        sub.dispose();
      }
      dockSubscriptionsRef.current.delete(key);
    }
    if (!id) dockSubscriptionsRef.current.clear();
  }, []);

  const captureLayoutForId = useCallback(
    (id: string) => {
      const doc = documentService.getDocument(id);
      if (hasSceneModes(doc?.ref.kind)) {
        const layout = parseSceneDocumentLayout(doc.layout, doc.ref.kind);
        for (const mode of sceneModesForKind(doc.ref.kind)) {
          const key = dockviewApiKey(id, mode);
          const api = dockviewApisRef.current.get(key);
          const beforeFocus = preFocusLayoutsRef.current.get(key);
          const live = api ? captureLaidOutLayout(api) : null;
          if (api && live) {
            layout[mode] = beforeFocus?.layout ?? live;
            if (beforeFocus) focusedLayoutsRef.current.set(key, api.toJSON() as unknown as Record<string, unknown>);
          } else if (beforeFocus) layout[mode] = beforeFocus.layout;
        }
        documentService.setLayout(id, layout);
        return;
      }
      const api = dockviewApisRef.current.get(id);
      const live = api ? captureLaidOutLayout(api) : null;
      const preFocus = preFocusLayoutsRef.current.get(id);
      if (preFocus) {
        documentService.setLayout(id, preFocus.layout);
        if (api && live) focusedLayoutsRef.current.set(id, api.toJSON() as unknown as Record<string, unknown>);
        return;
      }
      if (live) documentService.setLayout(id, live);
    },
    [documentService],
  );

  const captureAllLayouts = useCallback(() => {
    const { tabOrder } = documentService.getState();
    for (const id of tabOrder) {
      captureLayoutForId(id);
    }
  }, [captureLayoutForId, documentService]);

  /** Opening or closing a project forgets every document's dock state. */
  const resetDockLayouts = useCallback(() => {
    dockviewApisRef.current.clear();
    disposeDockSubscriptions();
    preFocusLayoutsRef.current.clear();
    focusedLayoutsRef.current.clear();
    setFocusedLayoutIds(new Set());
    clearMinimisedResults();
  }, [disposeDockSubscriptions]);

  /** A repathed document's Focus state follows it to `newId`. */
  const moveDockLayouts = useCallback((oldId: string, newId: string) => {
    // Live dock handles belong to the workspace unmounting under the old
    // id. Release them as closeDocument does, so its teardown cannot write
    // placements back under the old id; the remount registers new ones.
    for (const key of dockviewApiKeysForDocument(oldId)) {
      dockviewApisRef.current.delete(key);
    }
    disposeDockSubscriptions(oldId);
    moveMinimisedResults(oldId, newId);
    const pairs = dockviewApiKeyPairs(oldId, newId);
    for (const [from, to] of pairs) {
      moveKeyedEntry(preFocusLayoutsRef.current, from, to);
      moveKeyedEntry(focusedLayoutsRef.current, from, to);
    }
    setFocusedLayoutIds((current) => {
      if (!pairs.some(([from, to]) => current.has(from) || current.has(to))) {
        return current;
      }
      const next = new Set(current);
      for (const [from, to] of pairs) {
        next.delete(to);
        if (current.has(from)) {
          next.delete(from);
          next.add(to);
        }
      }
      return next;
    });
  }, [disposeDockSubscriptions]);

  /** A closed document leaves no dock state behind. */
  const forgetDockLayouts = useCallback((id: string) => {
    for (const key of dockviewApiKeysForDocument(id)) {
      dockviewApisRef.current.delete(key);
      preFocusLayoutsRef.current.delete(key);
      focusedLayoutsRef.current.delete(key);
    }
    disposeDockSubscriptions(id);
    preFocusLayoutsRef.current.delete(id);
    setFocusedLayoutIds((current) => {
      const next = new Set(current);
      for (const key of dockviewApiKeysForDocument(id)) next.delete(key);
      return next;
    });
  }, [disposeDockSubscriptions]);

  const registerDockviewApi = useCallback((
    id: string,
    api: DockviewApi,
    surface: DockviewSurface = "default",
  ) => {
    const key = dockviewApiKey(id, surface);
    dockviewApisRef.current.set(key, api);
    const focusedLayout = focusedLayoutsRef.current.get(key);
    // A tab mounted again (the working set unmounts idle ones) and a Scene mode
    // return to their Focus layout. The dock is relaid in place on a mode change,
    // so windows Focus kept, the Viewport among them, stay mounted.
    if (preFocusLayoutsRef.current.has(key) && focusedLayout) {
      api.fromJSON(withDockGaps(focusedLayout as never), { reuseExistingPanels: true });
    }
    for (const sub of dockSubscriptionsRef.current.get(key) ?? []) {
      sub.dispose();
    }
    dockSubscriptionsRef.current.delete(key);
    // Drags and resizes fire layout changes continuously: the Class parent
    // lookup is rebuilt only when the registry changes.
    let parentLookup: { generation: number; parentOf: ReturnType<typeof classParentLookup> } | null = null;
    const rememberPlacements = () => {
      if (preFocusLayoutsRef.current.has(key) || preFocusLayoutsRef.current.has(id) || isPhoneDockLayout(api)) return;
      const dock = asDockWindowApi(api);
      const doc = documentService.getDocument(id);
      const kind = doc?.ref.kind;
      const indexed = doc ? projectService.registry?.getByPath(doc.ref.path) : undefined;
      const generation = projectService.registryGeneration;
      if (parentLookup?.generation !== generation) {
        parentLookup = { generation, parentOf: classParentLookup(projectService.registry?.list() ?? []) };
      }
      const parentOf = parentLookup.parentOf;
      const dockOptions = dockOptionsForIndexed(
        kind ?? "",
        indexed,
        parentOf,
        surface === "design" || surface === "landscape" || surface === "foliage" || surface === "script" || surface === "timeline"
          ? surface : undefined,
        documentService.sourceControlTabIntegrated,
      );
      const grid = api.toJSON().grid as unknown as DockGrid;
      for (const panel of listDockPanels(dock)) {
        // Function and state graph tabs persist in the DockView snapshot, not
        // as remembered catalog placements.
        if (isGraphContentPanelId(panel.id)) continue;
        const def = isDockviewDocumentKind(kind)
          ? findWindowDefinition(kind, panel.id, dockOptions)
          : undefined;
        const placement = capturePanelPlacement(dock, panel.id, def, grid);
        if (placement) {
          documentService.setPanelPlacement(id, hasSceneModes(kind) ? `${surface}:${panel.id}` : panel.id, placement);
        }
      }
    };
    dockSubscriptionsRef.current.set(key, [
      api.onDidAddPanel(() => bumpDockWindows()),
      api.onDidRemovePanel(() => bumpDockWindows()),
      api.onDidLayoutChange(() => {
        rememberPlacements();
        documentService.noteLayoutActivity("changed");
      }),
    ]);
    rememberPlacements();
    bumpDockWindows();
  }, [bumpDockWindows, documentService, projectService]);

  const unregisterDockviewApi = useCallback(
    (id: string, surface: DockviewSurface = "default") => {
      const key = dockviewApiKey(id, surface);
      dockviewApisRef.current.delete(key);
      for (const sub of dockSubscriptionsRef.current.get(key) ?? []) {
        sub.dispose();
      }
      dockSubscriptionsRef.current.delete(key);
    },
    [],
  );

  const activeDockApi = useCallback((): DockviewApi | undefined => {
    const { activeDocumentId } = documentService.getState();
    if (!activeDocumentId) return undefined;
    const doc = documentService.getDocument(activeDocumentId);
    if (!doc) return undefined;
    const sceneMode = documentSceneMode(doc.ref.kind, doc.layout);
    if (sceneMode) {
      return dockviewApisRef.current.get(dockviewApiKey(activeDocumentId, sceneMode));
    }
    return dockviewApisRef.current.get(activeDocumentId);
  }, [documentService]);

  const setSceneMode = useCallback((id: string, mode: SceneMode) => {
    const kind = documentService.getDocument(id)?.ref.kind;
    if (!hasSceneModes(kind) || !sceneModesForKind(kind).includes(mode)) return;
    captureLayoutForId(id);
    const layout = parseSceneDocumentLayout(documentService.getDocument(id)?.layout, kind);
    documentService.setLayout(id, { ...layout, sceneMode: mode });
    bump();
    bumpDockWindows();
  }, [bump, bumpDockWindows, captureLayoutForId, documentService]);

  const toggleDockWindow = useCallback((panelId: string) => {
    const { activeDocumentId } = documentService.getState();
    if (!activeDocumentId) return;
    const doc = documentService.getDocument(activeDocumentId);
    if (!doc || !isDockviewDocumentKind(doc.ref.kind)) {
      return;
    }
    const api = activeDockApi();
    if (!api) return;
    const indexed = projectService.registry?.getByPath(doc.ref.path);
    const parentOf = registryClassParentLookup(projectService.registry);
    const dockOptions = dockOptionsForIndexed(
      doc.ref.kind,
      indexed,
      parentOf,
      documentSceneMode(doc.ref.kind, doc.layout),
      documentService.sourceControlTabIntegrated,
    );
    const def = findWindowDefinition(doc.ref.kind, panelId, dockOptions);
    if (!def) return;
    const placementKey = hasSceneModes(doc.ref.kind) ? `${dockOptions.sceneMode}:${panelId}` : panelId;
    const placements = documentService.getPanelPlacements(activeDocumentId);
    const remembered = placements[placementKey] ?? (dockOptions.sceneMode === "design" ? placements[panelId] : null) ?? null;
    const result = toggleDockWindowOnApi(
      asDockWindowApi(api),
      def,
      remembered,
    );
    if (result.placement && !isPhoneDockLayout(api)) {
      documentService.setPanelPlacement(
        activeDocumentId,
        placementKey,
        result.placement,
      );
    }
    if (result.open) {
      if (resultsDockPanel(doc.ref.kind) === panelId) forgetMinimisedResults(activeDocumentId);
      const group = api.getPanel(panelId)?.group;
      if (group) openDrawer(api as unknown as DrawerDock, group as unknown as DrawerGroup);
    }
    bumpDockWindows();
  }, [activeDockApi, bumpDockWindows, documentService, projectService]);

  /** Brings a window of the active document to the front, opening it when it is closed. */
  const activateDockPanel = useCallback((panelId: string) => {
    const api = activeDockApi();
    if (!api) return;
    const panel = api.getPanel(panelId);
    if (!panel) {
      toggleDockWindow(panelId);
      return;
    }
    panel.api.setActive();
    // Every caller shows a window the user asked for: a minimised Compiler Results in its group opens too.
    openDrawer(api as unknown as DrawerDock, panel.group as unknown as DrawerGroup);
  }, [activeDockApi, toggleDockWindow]);

  const resetDockLayout = useCallback(() => {
    const { activeDocumentId } = documentService.getState();
    if (!activeDocumentId) return;
    const doc = documentService.getDocument(activeDocumentId);
    if (!doc || !isDockviewDocumentKind(doc.ref.kind)) return;
    const api = activeDockApi();
    if (!api || isPhoneDockLayout(api)) return;
    const sceneMode = documentSceneMode(doc.ref.kind, doc.layout);
    const focusKey = sceneMode ? dockviewApiKey(activeDocumentId, sceneMode) : activeDocumentId;
    // Reset ends Focus: the default layout replaces the one Focus would restore.
    preFocusLayoutsRef.current.delete(focusKey);
    focusedLayoutsRef.current.delete(focusKey);
    setFocusedLayoutIds((current) => {
      if (!current.has(focusKey)) return current;
      const next = new Set(current);
      next.delete(focusKey);
      return next;
    });
    const dockOptions = dockOptionsForIndexed(
      doc.ref.kind,
      projectService.registry?.getByPath(doc.ref.path),
      registryClassParentLookup(projectService.registry),
      sceneMode,
      documentService.sourceControlTabIntegrated,
    );
    // Hidden windows then show where the default puts them, not where they were.
    documentService.clearPanelPlacements(activeDocumentId, hasSceneModes(doc.ref.kind) ? `${dockOptions.sceneMode}:` : "");
    rebuildDefaultLayout(api, doc.ref.kind, dockOptions);
    bumpDockWindows();
  }, [activeDockApi, bumpDockWindows, documentService, projectService]);

  const isDockWindowOpen = useCallback((panelId: string) => {
    const api = activeDockApi();
    return api ? isDockWindowOpenOnApi(asDockWindowApi(api), panelId) : false;
  }, [activeDockApi]);

  const getOpenDockWindowCount = useCallback(() => {
    const api = activeDockApi();
    return api ? listDockPanels(asDockWindowApi(api)).length : 0;
  }, [activeDockApi]);

  const toggleLayoutFocus = useCallback(async () => {
    const { activeDocumentId } = documentService.getState();
    if (!activeDocumentId) return;
    const doc = documentService
      .getOpenDocumentsOrdered()
      .find((entry) => entry.id === activeDocumentId);
    if (!doc || !isDockviewDocumentKind(doc.ref.kind)) {
      return;
    }
    const api = activeDockApi();
    if (!api) return;

    const sceneMode = documentSceneMode(doc.ref.kind, doc.layout);
    const focusKey = sceneMode ? dockviewApiKey(activeDocumentId, sceneMode) : activeDocumentId;
    // Laying the windows out again drops the keyboard focus.
    const place = dockFocusPlace(api);
    if (preFocusLayoutsRef.current.has(focusKey)) {
      const snapshot = preFocusLayoutsRef.current.get(focusKey);
      preFocusLayoutsRef.current.delete(focusKey);
      focusedLayoutsRef.current.delete(focusKey);
      if (snapshot) {
        restorePreFocusSnapshot(
          activeDocumentId,
          snapshot,
          dockviewApisRef.current,
        );
        // Back to the window Focus closed, unless the focus went elsewhere since.
        const back = snapshot.standIn && (!place || place.element === snapshot.standIn) ? snapshot.place : place;
        if (back) returnDockFocus(api, back);
      }
      setFocusedLayoutIds((current) => {
        const next = new Set(current);
        next.delete(focusKey);
        return next;
      });
      return;
    }

    const settings = await settingsStore.load();
    if (preFocusLayoutsRef.current.has(focusKey) || activeDockApi() !== api) {
      return;
    }
    const dock = api;
    const indexed = projectService.registry?.getByPath(doc.ref.path);
    const parentOf = registryClassParentLookup(projectService.registry);
    const dockOptions = dockOptionsForIndexed(
      doc.ref.kind,
      indexed,
      parentOf,
      sceneMode,
      documentService.sourceControlTabIntegrated,
    );

    preFocusLayoutsRef.current.set(focusKey, {
      layout: dock.toJSON() as unknown as Record<string, unknown>,
      surface: sceneMode ?? "default",
      place,
    });
    applyFocusLayout(
      doc.ref.kind,
      dock,
      focusKeepPanelIds(settings, doc.ref.kind, dockOptions),
      dockOptions,
    );
    if (place) {
      returnDockFocus(api, place, (element) => {
        const snapshot = preFocusLayoutsRef.current.get(focusKey);
        if (snapshot && element !== place.element) snapshot.standIn = element;
      });
    }
    setFocusedLayoutIds((current) => {
      const next = new Set(current);
      next.add(focusKey);
      return next;
    });
  }, [activeDockApi, documentService, projectService, settingsStore]);

  return {
    focusedLayoutIds,
    dockWindowTick,
    disposeDockSubscriptions,
    captureLayoutForId,
    captureAllLayouts,
    resetDockLayouts,
    moveDockLayouts,
    forgetDockLayouts,
    registerDockviewApi,
    unregisterDockviewApi,
    setSceneMode,
    activateDockPanel,
    toggleDockWindow,
    resetDockLayout,
    isDockWindowOpen,
    getOpenDockWindowCount,
    toggleLayoutFocus,
  };
}
