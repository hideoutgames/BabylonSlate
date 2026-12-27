import { useEffect, useLayoutEffect, useRef } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { DOCK_WINDOW_MINIMUM_HEIGHT } from "./dock-grid-placement";
import { usePhoneLayout } from "./use-platform-layout";

/** The height a drawer opens to before it has one of its own: a results window's `initialHeight` in the catalog. */
const DRAWER_HEIGHT = 160;
/** How long results must stand before they open the drawer, or be gone before it collapses, so an error that comes and goes in one edit moves nothing. */
export const DRAWER_OPEN_DELAY_MS = 300;

/** The pointers (mouse, touch, pen) that are down: each one's kind by its ID. */
const pointersDown = new Map<number, string>();
const pointerWaiters = new Set<() => void>();
const releasePointer = (id?: number) => {
  if (id === undefined) pointersDown.clear();
  else pointersDown.delete(id);
  if (pointersDown.size > 0) return;
  for (const waiter of [...pointerWaiters]) waiter();
};
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", (event) => {
    // A release can be lost (a native menu, a system gesture). The first pointer of a kind is the only one of it.
    if (event.isPrimary) {
      for (const [id, kind] of pointersDown) if (kind === event.pointerType) pointersDown.delete(id);
    }
    pointersDown.set(event.pointerId, event.pointerType);
  }, true);
  window.addEventListener("pointerup", (event) => releasePointer(event.pointerId), true);
  window.addEventListener("pointercancel", (event) => releasePointer(event.pointerId), true);
  // A pointer that moves with nothing pressed is up, whatever became of its release.
  window.addEventListener("pointermove", (event) => {
    if (event.buttons === 0 && pointersDown.has(event.pointerId)) releasePointer(event.pointerId);
  }, true);
  // A release outside the window or the page never arrives here.
  window.addEventListener("blur", () => releasePointer());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) releasePointer();
  });
}

/**
 * Calls `run` once no pointer is down, after the event that released the last one: a drawer that moved during a drag
 * would shift the graph under the finger. Returns its cancel.
 */
function whenPointersUp(run: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const released = () => {
    pointerWaiters.delete(released);
    timer = setTimeout(attempt);
  };
  const attempt = () => {
    if (pointersDown.size === 0) run();
    else pointerWaiters.add(released);
  };
  attempt();
  return () => {
    pointerWaiters.delete(released);
    clearTimeout(timer);
  };
}

/** The parts of a DockView group a drawer uses. */
export interface DrawerGroup {
  element: HTMLElement;
  /** The group's windows, front one or not. */
  panels: readonly { id: string }[];
  model: { openPanel: (panel: never, options: { skipSetGroupActive: boolean }) => void };
  api: {
    height: number;
    location: { type: string };
    setConstraints: (value: { minimumHeight: number; maximumHeight: number }) => void;
    setSize: (size: { height: number }) => void;
  };
}

/** The parts of the dock a drawer uses. */
export interface DrawerDock {
  groups: readonly unknown[];
  hasMaximizedGroup: () => boolean;
  adjacentGroupInDirection: (group: never, direction: "up" | "down") => unknown;
}

interface Drawer {
  collapsed: boolean;
  openHeight: number;
  /** Collapsed by hand, with or without results: it stays closed until it is opened by hand. */
  minimised: boolean;
  /** The document whose results it lists, for `minimisedDocuments`. */
  documentId: string | undefined;
  /** Opened by a result and not touched since: it collapses again when its results clear. */
  untouched: boolean;
}

/**
 * The documents whose results window was collapsed by hand. A document's windows unmount while its tab is behind others
 * for long, and each Scene mode has a dock of its own; the window comes back collapsed in all of them.
 */
const minimisedDocuments = new Set<string>();

function setMinimised(drawer: Drawer, minimised: boolean): void {
  drawer.minimised = minimised;
  if (drawer.documentId === undefined) return;
  if (minimised) minimisedDocuments.add(drawer.documentId);
  else minimisedDocuments.delete(drawer.documentId);
}

/** The document's results window was asked for by hand (reopened from the Windows menu): it is no longer minimised. */
export function forgetMinimisedResults(documentId: string): void {
  minimisedDocuments.delete(documentId);
}

/** A document's asset was renamed or moved. */
export function moveMinimisedResults(oldId: string, newId: string): void {
  if (minimisedDocuments.delete(oldId)) minimisedDocuments.add(newId);
}

/** The project closed. */
export function clearMinimisedResults(): void {
  minimisedDocuments.clear();
}

/** The groups that hold a results window, by group; a collapsed one is only as tall as its tabs. */
const drawers = new WeakMap<object, Drawer>();
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};

/** Calls `listener` when any group's drawer opens, collapses, comes or goes. */
export function subscribeDrawers(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether the group's drawer is collapsed; undefined for a group without a results window. */
export function drawerCollapsed(group: object): boolean | undefined {
  return drawers.get(group)?.collapsed;
}

/** Whether a results window is open, in front of its group and not collapsed, so its rows are on screen. */
export function resultsShowing(panel: { api: { isVisible: boolean }; group: object } | undefined): boolean {
  return panel !== undefined && panel.api.isVisible && !drawerCollapsed(panel.group);
}

/** Its tabs' height where the group can shrink to it: docked, with another window above or below to take the room. */
function tabsHeight(dock: DrawerDock, group: DrawerGroup): number {
  if (group.api.location.type !== "grid" || dock.hasMaximizedGroup()) return 0;
  const beside = (["up", "down"] as const).some((side) => dock.adjacentGroupInDirection(group as never, side));
  return beside ? (group.element.querySelector(".dv-tabs-and-actions-container")?.clientHeight ?? 0) : 0;
}

/** Shrinks a group with a results window to its tabs, or gives it its height back. */
function setDrawerCollapsed(dock: DrawerDock, group: DrawerGroup, collapsed: boolean): void {
  const drawer = drawers.get(group);
  if (!drawer || drawer.collapsed === collapsed || !dock.groups.includes(group)) return;
  if (collapsed) {
    const height = tabsHeight(dock, group);
    if (height === 0) return;
    // A layout saved with the drawer collapsed comes back at the window minimum, which is no height anyone chose.
    if (group.api.height > DOCK_WINDOW_MINIMUM_HEIGHT) drawer.openHeight = group.api.height;
    const shrink = (to: number) => {
      group.api.setConstraints({ minimumHeight: to, maximumHeight: to });
      group.api.setSize({ height: to });
    };
    shrink(height);
    // The dock takes its share of the gap between groups out of this one; the tabs need it back.
    const missing = height - group.element.clientHeight;
    if (missing > 0) shrink(height + missing);
  } else {
    group.api.setConstraints({ minimumHeight: DOCK_WINDOW_MINIMUM_HEIGHT, maximumHeight: Number.MAX_SAFE_INTEGER });
    group.api.setSize({ height: drawer.openHeight });
  }
  drawer.collapsed = collapsed;
  notify();
}

/**
 * Opens the group's drawer when it is closed, because the user asked for a window of the group: its tabs call it, as a
 * press on the front one changes no window, and so does every action that shows one (`activateDockPanel`). Does
 * nothing for a group without a results window.
 */
export function openDrawer(dock: DrawerDock, group: DrawerGroup): void {
  const drawer = drawers.get(group);
  if (!drawer) return;
  setMinimised(drawer, false);
  drawer.untouched = false;
  setDrawerCollapsed(dock, group, false);
}

/** The button's press: opens the drawer, or collapses it until it is opened by hand. */
export function toggleDrawer(dock: DrawerDock, group: DrawerGroup): void {
  const drawer = drawers.get(group);
  if (!drawer) return;
  if (drawer.collapsed) {
    openDrawer(dock, group);
    return;
  }
  setMinimised(drawer, true);
  drawer.untouched = false;
  setDrawerCollapsed(dock, group, true);
}

/** What a results window lists, besides whether it lists anything. */
export interface DrawerResults {
  documentId?: string;
  /** Counts the times new problems arrived in the list, or a Compile found some (`problemArrivalsOf`). */
  arrivals?: number;
}

/**
 * Keeps a results window (Compiler Results) down to its tabs while it opens with nothing to report. New problems open
 * it once no pointer is down, and bring it to the front of its group; it collapses again when its results clear, unless
 * it was touched in between: a press, a scroll or a key inside its group, or a drag of one of its dock's dividers.
 * Nothing else opens it by itself. Collapsed by hand (the button beside the tabs, `ResultsDrawerToggle`), it stays so
 * whatever arrives, until it is opened by hand: one of its group's tabs, the button, or an action that asks for a
 * window of the group (`openDrawer`). Opened or touched by hand, or mounted open with results, it stays as it is left.
 * On a phone, which shows one window at a time, it does nothing.
 */
export function useResultsDrawer(
  props: Partial<Pick<IDockviewPanelProps, "api" | "containerApi">> | undefined,
  empty: boolean,
  { documentId, arrivals = 0 }: DrawerResults = {},
): void {
  const api = props?.api, containerApi = props?.containerApi;
  const phone = usePhoneLayout();
  const emptyRef = useRef(empty);
  emptyRef.current = empty;

  useLayoutEffect(() => {
    // Outside a dock (a gallery, a test) there is nothing to shrink.
    if (phone || !api?.group?.api || !containerApi) return;
    const dock = containerApi as unknown as DrawerDock;
    let group = api.group as unknown as DrawerGroup;
    let subscription: { dispose: () => void } | undefined;
    /** A relaid dock (a window opened, Focus) moves the panel to a new group, where the drawer is as it was. */
    const join = (carried?: Drawer) => {
      group = api.group as unknown as DrawerGroup;
      const minimised = carried?.minimised ?? (documentId !== undefined && minimisedDocuments.has(documentId));
      drawers.set(group, {
        collapsed: false,
        openHeight: carried?.openHeight ?? DRAWER_HEIGHT,
        minimised,
        documentId,
        // A window that comes up open may have been opened by hand before it was last unmounted: only an opening seen here counts.
        untouched: carried?.untouched ?? false,
      });
      if (carried ? carried.collapsed : minimised || (emptyRef.current && api.isVisible)) setDrawerCollapsed(dock, group, true);
      // Another window brought to the front of the group needs the height. One that only comes up because the front
      // one closed or left, and this window itself, do not: only the user opens it (its tab calls `openDrawer`).
      let front = api.group.activePanel?.id;
      subscription = api.group.api.onDidActivePanelChange(({ panel }) => {
        const covered = group.panels.some((entry) => entry.id === front);
        front = panel?.id;
        if (front !== undefined && front !== api.id && covered) openDrawer(dock, group);
      });
      notify();
    };
    const leave = () => {
      subscription?.dispose();
      const drawer = drawers.get(group);
      const carried = drawer && { ...drawer };
      setDrawerCollapsed(dock, group, false);
      drawers.delete(group);
      notify();
      return carried;
    };
    join();
    const touch = (event: Event) => {
      const drawer = drawers.get(group), target = event.target;
      if (!drawer?.untouched || !(target instanceof Element)) return;
      const sash = event.type === "pointerdown" ? target.closest(".dv-sash") : null;
      if (group.element.contains(target) || (sash && group.element.closest(".dv-dockview")?.contains(sash))) {
        drawer.untouched = false;
      }
    };
    const touches = ["pointerdown", "wheel", "keydown"] as const;
    for (const type of touches) document.addEventListener(type, touch, true);
    const subscriptions = [
      api.onDidGroupChange(() => join(leave())),
      // Moved to a place of its own, such as a column, it needs its height back.
      containerApi.onDidLayoutChange(() => {
        if (drawers.get(group)?.collapsed && tabsHeight(dock, group) === 0) setDrawerCollapsed(dock, group, false);
      }),
    ];
    return () => {
      for (const type of touches) document.removeEventListener(type, touch, true);
      for (const entry of subscriptions) entry.dispose();
      leave();
    };
  }, [api, containerApi, documentId, phone]);

  /** The arrivals this window has shown, or had when it mounted. */
  const shownArrivals = useRef(arrivals);
  useEffect(() => {
    if (!api || !containerApi) return;
    const dock = containerApi as unknown as DrawerDock;
    const group = () => api.group as unknown as DrawerGroup;
    let cancel: (() => void) | undefined;
    const timer = setTimeout(() => {
      cancel = whenPointersUp(() => {
        const current = drawers.get(group());
        if (!current) return;
        if (empty) {
          if (!current.untouched || !api.isVisible) return;
          setDrawerCollapsed(dock, group(), true);
          // Where it cannot shrink now (its document behind another tab, a maximized dock) it is still untouched.
          if (current.collapsed) current.untouched = false;
          return;
        }
        const arrived = shownArrivals.current !== arrivals;
        shownArrivals.current = arrivals;
        if (current.minimised) return;
        // In front of the window that covers it, without taking the focus from the graph.
        if (arrived && !api.isVisible) {
          const panel = containerApi.getPanel(api.id);
          if (panel) group().model.openPanel(panel as never, { skipSetGroupActive: true });
        }
        if (current.collapsed) {
          setDrawerCollapsed(dock, group(), false);
          current.untouched = !current.collapsed;
        }
      });
    }, DRAWER_OPEN_DELAY_MS);
    return () => {
      clearTimeout(timer);
      cancel?.();
    };
  }, [api, arrivals, containerApi, empty]);
}
