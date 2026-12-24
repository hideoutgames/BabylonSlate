import {
  DockviewReact,
  themeAbyss,
  type DockviewApi,
  type DockviewReadyEvent,
  type DockviewTheme,
  type IDockviewPanelProps,
} from "dockview-react";
import type { DockviewDocumentKind } from "./default-layout";
import "dockview-react/dist/styles/dockview.css";
import "./dockview-theme.css";
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type FunctionComponent,
} from "react";
import { cn } from "@haptic/ui/lib/utils";
import { createDefaultLayoutForKind, rebuildDefaultLayout } from "./default-layout";
import { panelComponents } from "./panel-registry";
import { usePlatformLayoutOptions } from "./use-platform-layout";
import type { SceneMode } from "./scene-document-layout";
import {
  enterPhoneDockLayout,
  inlineDetachedDockviewLayout,
} from "./phone-dock-layout";
import { PhoneWindowSwitcher } from "./phone-window-switcher";
import {
  listDockWindows,
  type DockWindowDefinition,
} from "./window-catalog";
import {
  graphContentPanelComponent,
  isGraphContentPanelId,
} from "./function-graph-panels";
import { profileComponents } from "../lib/render-profile";
import { HapticDockTab } from "./dock-tab";
import { ResultsDrawerToggle } from "./results-drawer-toggle";
import { DockAssetTypeContext, dockAssetType, dockDocumentationOwner } from "./dock-documentation";
import { DocumentationOwnerContext } from "@haptic/editor-kit";
import { withoutUnknownPanels } from "./restored-dock-layout";
import { keepDockWindowMinimums } from "./dock-grid-placement";
import {
  dockLayoutFitsGrid,
  useDockHostLaidOut,
  withDockGaps,
} from "./dock-host-size";

type DockviewLayout = ReturnType<DockviewApi["toJSON"]>;

/**
 * Both classes go on Dockview's shell, which also holds what it mounts beside the docked grid: its floating windows and
 * drop overlays, which the editor's class on the grid alone does not reach.
 */
const HAPTIC_THEME: DockviewTheme = { ...themeAbyss, className: `${themeAbyss.className} dockview-theme-haptic` };
const SPACED_THEME: DockviewTheme = { ...HAPTIC_THEME, gap: 5 };
let dockPanelComponents:
  | Record<string, FunctionComponent<IDockviewPanelProps>>
  | undefined;
/**
 * Each dock panel kind is one `panel:<component>` profiling region in test
 * builds. Wrapped on first render, not at import: a bundle chunk cycle can
 * evaluate this module before `render-profile` has initialized, which would
 * silently keep the unwrapped registry. One map serves every shell, so a kind
 * keeps one wrapper type across documents.
 */
function profiledDockPanelComponents() {
  return (dockPanelComponents ??= profileComponents<IDockviewPanelProps>(
    "panel:",
    panelComponents,
  ));
}

/** Catalog windows a document hides: Prefab and Components outside the Actor lineage. */
function closeHiddenWindows(
  api: DockviewApi,
  { actorPrefab }: { actorPrefab: boolean },
): void {
  if (!actorPrefab) {
    api.getPanel("prefab-viewport")?.api.close();
    api.getPanel("actor-prefab")?.api.close();
  }
}

/**
 * A saved layout keeps each tab's title from when it was saved. Catalog
 * windows show their current title instead, so a renamed window reads the
 * same in older projects; other tabs, such as function graphs, keep theirs.
 */
function withCatalogTitles(
  layout: DockviewLayout,
  windows: readonly DockWindowDefinition[],
): DockviewLayout {
  if (!layout?.panels) return layout;
  const panels = { ...layout.panels };
  for (const window of windows) {
    const saved = panels[window.id];
    if (saved && saved.title !== window.title) {
      panels[window.id] = { ...saved, title: window.title };
    }
  }
  return { ...layout, panels };
}

function sameWindows(
  current: readonly DockWindowDefinition[],
  next: readonly DockWindowDefinition[],
): boolean {
  return (
    current.length === next.length &&
    current.every(
      (entry, index) =>
        entry.id === next[index]!.id && entry.title === next[index]!.title,
    )
  );
}

export interface DockviewShellProps {
  documentKind: DockviewDocumentKind;
  /** The dock's API, once laid out and again after each Scene mode change. */
  onReady?: (api: DockviewApi) => void;
  /** Before a Scene mode change relays the dock: the API leaves the old mode. */
  onRelease?: (api: DockviewApi) => void;
  /** Read when the dock is laid out: on mount and on each Scene mode change. */
  initialLayout?: Record<string, unknown> | null;
  actorPrefab?: boolean;
  /** A change relays the mounted dock with that mode's layout and windows. */
  sceneMode?: SceneMode;
  /** The pinned Source Control document in Integrated mode (Changes and Locks). */
  sourceControlIntegrated?: boolean;
}

export function DockviewShell({
  documentKind,
  onReady,
  onRelease,
  initialLayout,
  actorPrefab = true,
  sceneMode,
  sourceControlIntegrated,
}: DockviewShellProps) {
  const apiRef = useRef<DockviewApi | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const [api, setApi] = useState<DockviewApi | null>(null);
  const [activePanelId, setActivePanelId] = useState<string | null>(null);
  const [functionWindows, setFunctionWindows] = useState<
    DockWindowDefinition[]
  >([]);
  const phoneLayoutRef = useRef<ReturnType<typeof enterPhoneDockLayout> | null>(
    null,
  );
  const initialDesktopLayoutRef = useRef<
    ReturnType<DockviewApi["toJSON"]> | undefined
  >(undefined);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const onReleaseRef = useRef(onRelease);
  onReleaseRef.current = onRelease;
  // The Scene mode the dock's windows are laid out for.
  const appliedSceneModeRef = useRef(sceneMode);
  const initialLayoutRef = useRef(initialLayout);
  initialLayoutRef.current = initialLayout;
  const hiddenWindowsRef = useRef({ actorPrefab });
  hiddenWindowsRef.current = { actorPrefab };
  const platformOptions = usePlatformLayoutOptions();
  // Dockview mounts, builds and reports its API only once the host has a real
  // size, never behind another tab (`dock-host-size.ts`).
  const hostLaidOut = useDockHostLaidOut(hostRef);

  /**
   * Lays out `api` from `initialLayout`, else the default for the kind and
   * Scene mode. A Scene mode change (`swap`) relays the live dock, keeping
   * every window both layouts hold mounted, the Viewport among them.
   */
  const restoreLayout = useCallback(
    (api: DockviewApi, swap: boolean) => {
      // Retitled before the phone keeps it as the layout to return to. A
      // window the catalog no longer lists (with its emptied group) is dropped.
      const windows = listDockWindows(documentKind, { actorPrefab, sceneMode, sourceControlIntegrated });
      const catalogIds = new Set([
        ...windows,
        ...listDockWindows(documentKind, { sceneMode, sourceControlIntegrated }),
      ].map((window) => window.id));
      // A layout whose windows overflow its grid holds only their minimum
      // sizes: a dock laid out at a real size builds the default instead.
      const initial = initialLayoutRef.current;
      const sized = (hostRef.current?.clientWidth ?? 0) > 0;
      const saved = initial && (dockLayoutFitsGrid(initial) || !sized)
        ? (initial as unknown as DockviewLayout)
        : null;
      const prepared = (layout: DockviewLayout) => {
        const known = withoutUnknownPanels(layout, (id) => catalogIds.has(id) || isGraphContentPanelId(id));
        return known ? withCatalogTitles(known, windows) : undefined;
      };
      // The phone keeps the layout as saved, without the gaps a restore adds:
      // leaving the phone layout adds them itself, and a capture saves it again.
      const originalLayout = saved ? prepared(saved) : undefined;
      const restoredLayout = saved ? prepared(withDockGaps(saved)) : undefined;
      const hostLayout =
        restoredLayout && platformOptions.disableFloatingGroups
          ? inlineDetachedDockviewLayout(restoredLayout)
          : restoredLayout;
      const options = { actorPrefab, sceneMode, sourceControlIntegrated };
      if (hostLayout) {
        api.fromJSON(hostLayout, swap ? { reuseExistingPanels: true } : undefined);
      } else if (swap) {
        rebuildDefaultLayout(api, documentKind, options);
      } else {
        createDefaultLayoutForKind(api, documentKind, options);
      }
      closeHiddenWindows(api, { actorPrefab });
      // A phone returns to the saved floating and popout groups, not the
      // inlined grid; hidden windows close again after that restore.
      if (platformOptions.singleWindow && hostLayout !== restoredLayout) {
        initialDesktopLayoutRef.current = originalLayout;
      }
      appliedSceneModeRef.current = sceneMode;
    },
    [
      documentKind,
      actorPrefab,
      sceneMode,
      sourceControlIntegrated,
      platformOptions.disableFloatingGroups,
      platformOptions.singleWindow,
    ],
  );

  const handleReady = useCallback(
    (event: DockviewReadyEvent) => {
      apiRef.current = event.api;
      // Before the layout loads, so a saved layout below the minimums is relaid to fit.
      keepDockWindowMinimums(event.api);
      restoreLayout(event.api, false);
      setApi(event.api);
      onReadyRef.current?.(event.api);
    },
    [restoreLayout],
  );

  // A Scene mode change relays this dock in place rather than mounting
  // another: the owner releases the API under the old mode and registers it
  // under the new one, so it never records one mode's windows as the other's.
  useLayoutEffect(() => {
    if (!api || appliedSceneModeRef.current === sceneMode) return;
    onReleaseRef.current?.(api);
    const phone = phoneLayoutRef.current;
    const { width, height } = api;
    if (phone) {
      phone.restore({ allowDetached: !platformOptions.disableFloatingGroups });
      phoneLayoutRef.current = null;
    }
    restoreLayout(api, true);
    if (phone) {
      phoneLayoutRef.current = enterPhoneDockLayout(api, initialDesktopLayoutRef.current);
      initialDesktopLayoutRef.current = undefined;
      // The restore above laid the dock out at its desktop size.
      api.layout(width, height);
    }
    onReadyRef.current?.(api);
  }, [api, sceneMode, restoreLayout, platformOptions.disableFloatingGroups]);

  useLayoutEffect(() => {
    if (!api) return;
    const updateSelection = () => setActivePanelId(api.activePanel?.id ?? null);
    // Open function and state graph tabs join the phone Window picker; a
    // rename only reaches it through the layout change Dockview fires for a
    // new title.
    const updateFunctionWindows = () => {
      const next = api.panels
        .filter((panel) => isGraphContentPanelId(panel.id))
        .map((panel) => ({
          id: panel.id,
          component: graphContentPanelComponent(panel.id),
          title: panel.api.title ?? panel.id,
        }));
      setFunctionWindows((current) =>
        sameWindows(current, next) ? current : next,
      );
    };
    updateSelection();
    updateFunctionWindows();
    const subscriptions = [
      api.onDidActivePanelChange(() => {
        updateSelection();
        updateFunctionWindows();
      }),
      api.onDidAddPanel(updateFunctionWindows),
      api.onDidRemovePanel(updateFunctionWindows),
      api.onDidLayoutChange(updateFunctionWindows),
    ];
    return () => {
      for (const subscription of subscriptions) subscription.dispose();
    };
  }, [api]);

  useLayoutEffect(() => {
    if (api) closeHiddenWindows(api, { actorPrefab });
  }, [api, actorPrefab]);

  useLayoutEffect(() => {
    if (!api) return;
    if (platformOptions.singleWindow && !phoneLayoutRef.current) {
      phoneLayoutRef.current = enterPhoneDockLayout(
        api,
        initialDesktopLayoutRef.current,
      );
      initialDesktopLayoutRef.current = undefined;
    } else if (!platformOptions.singleWindow && phoneLayoutRef.current) {
      phoneLayoutRef.current.restore({
        allowDetached: !platformOptions.disableFloatingGroups,
      });
      phoneLayoutRef.current = null;
      closeHiddenWindows(api, hiddenWindowsRef.current);
    }
  }, [
    api,
    platformOptions.singleWindow,
    platformOptions.disableFloatingGroups,
  ]);

  useLayoutEffect(() => () => phoneLayoutRef.current?.dispose(), []);

  const windows = [
    ...listDockWindows(documentKind, {
      actorPrefab,
      sceneMode,
      sourceControlIntegrated,
    }),
    ...functionWindows,
  ];
  const selectWindow = (id: string) => {
    const dock = apiRef.current;
    if (!dock) return;
    const existing = dock.getPanel(id);
    if (existing) {
      existing.api.setActive();
      return;
    }
    const window = windows.find((entry) => entry.id === id);
    if (window) {
      dock.addPanel({
        id: window.id,
        component: window.component,
        title: window.title,
      });
    }
  };

  return (
    <div
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col"
      data-layout={platformOptions.singleWindow ? "phone" : "docked"}
    >
      <div
        ref={hostRef}
        // Isolated: Dockview ranks its splitters at 99 and floating groups at 999, which would otherwise lie over what
        // covers the editor (Play and Preview Build at 50, notices below that) and take its touches.
        className={cn(
          "isolate min-h-0 min-w-0 flex-1",
          !platformOptions.singleWindow && "dockview-frame",
        )}
      >
        <DockAssetTypeContext.Provider value={dockAssetType(documentKind)}>
          <DocumentationOwnerContext.Provider value={dockDocumentationOwner(documentKind)}>
            {hostLaidOut && <DockviewReact
              className={cn(
                "dockview-theme-haptic h-full w-full",
                platformOptions.singleWindow && "phone-dockview",
              )}
              theme={platformOptions.singleWindow ? HAPTIC_THEME : SPACED_THEME}
              dndStrategy={platformOptions.dndStrategy}
              disableDnd={platformOptions.singleWindow}
              disableFloatingGroups={platformOptions.disableFloatingGroups}
              onReady={handleReady}
              components={profiledDockPanelComponents()}
              defaultTabComponent={HapticDockTab}
              rightHeaderActionsComponent={ResultsDrawerToggle}
            />}
          </DocumentationOwnerContext.Provider>
        </DockAssetTypeContext.Provider>
      </div>
      {platformOptions.singleWindow && (
        <PhoneWindowSwitcher
          windows={windows}
          activeId={activePanelId}
          onSelect={selectWindow}
        />
      )}
    </div>
  );
}
