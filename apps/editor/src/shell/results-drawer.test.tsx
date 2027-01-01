import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IDockviewPanelProps } from "dockview-react";
import { DOCK_WINDOW_MINIMUM_HEIGHT } from "./dock-grid-placement";
import {
  clearMinimisedResults,
  DRAWER_OPEN_DELAY_MS,
  drawerCollapsed,
  drawerCollapsible,
  openDrawer,
  toggleDrawer,
  useResultsDrawer,
  type DrawerDock,
  type DrawerGroup,
} from "./results-drawer";

const phone = vi.hoisted(() => ({ value: false }));
vi.mock("./use-platform-layout", () => ({ usePhoneLayout: () => phone.value }));

function emitter<T>() {
  const listeners = new Set<(event: T) => void>();
  return {
    on: (listener: (event: T) => void) => {
      listeners.add(listener);
      return { dispose: () => void listeners.delete(listener) };
    },
    fire: (event: T) => {
      for (const listener of [...listeners]) listener(event);
    },
    size: () => listeners.size,
  };
}

const TABS_HEIGHT = 28;
const RESULTS = "compiler-results";

/** A docked group whose tabs are 28px high, in a dock that takes `gap` out of its height. */
function createGroup(height = 160, gap = 0) {
  const activePanelChange = emitter<{ panel?: { id: string } }>();
  const dockElement = document.body.appendChild(document.createElement("div"));
  dockElement.className = "dv-dockview";
  const sash = dockElement.appendChild(document.createElement("div"));
  sash.className = "dv-sash";
  // The dock's nesting: a split of views, the group in one and another window in the next.
  const split = dockElement.appendChild(document.createElement("div"));
  split.className = "dv-split-view-container dv-vertical";
  const views = split.appendChild(document.createElement("div"));
  const [view, neighbor] = [views, views].map((parent) => {
    const entry = parent.appendChild(document.createElement("div"));
    entry.className = "dv-view visible";
    return entry;
  }) as unknown as [HTMLElement, HTMLElement];
  const element = view.appendChild(document.createElement("div"));
  element.querySelector = (() => ({ clientHeight: TABS_HEIGHT })) as unknown as HTMLElement["querySelector"];
  Object.defineProperty(element, "clientHeight", { get: () => group.height - gap });
  const group = {
    height,
    element,
    /** A divider of the group's dock. */
    sash,
    /** Puts the other window above or below the group, at its side, or nowhere. */
    place: (where: "column" | "row" | "alone") => {
      split.className = `dv-split-view-container ${where === "row" ? "dv-horizontal" : "dv-vertical"}`;
      neighbor.classList.toggle("visible", where !== "alone");
    },
    limits: { minimumHeight: 100, maximumHeight: Number.MAX_SAFE_INTEGER },
    api: {
      get height() {
        return group.height;
      },
      location: { type: "grid" },
      setConstraints: (value: { minimumHeight: number; maximumHeight: number }) => {
        group.limits = value;
      },
      setSize: (size: { height: number }) => {
        group.height = Math.min(group.limits.maximumHeight, Math.max(group.limits.minimumHeight, size.height));
      },
      onDidActivePanelChange: activePanelChange.on,
    },
    activePanelChange,
    /** The group's windows: the results one and another beside it. */
    panels: [{ id: RESULTS }, { id: "output-log" }],
    activePanel: undefined as { id: string } | undefined,
    model: {
      openPanel: (panel: { id: string }) => group.show(panel.id),
    },
    show: (id: string) => {
      group.activePanel = { id };
      activePanelChange.fire({ panel: { id } });
    },
  };
  return group;
}
type FakeGroup = ReturnType<typeof createGroup>;

function setup({ empty, group = createGroup(), front = true, beside = true, documentId }: {
  empty: boolean;
  documentId?: string;
  group?: FakeGroup;
  /** The results window is its group's front tab. */
  front?: boolean;
  /** Another window sits above or below the group. */
  beside?: boolean;
}) {
  const moved = emitter<void>(), layout = emitter<void>();
  group.activePanel = { id: front ? RESULTS : "output-log" };
  group.place(beside ? "column" : "row");
  const state = { group, maximized: false };
  const dock = {
    groups: [group] as FakeGroup[],
    hasMaximizedGroup: () => state.maximized,
    onDidLayoutChange: layout.on,
    onDidLayoutFromJSON: layout.on,
    getPanel: (id: string) => ({ id }),
  };
  const api = {
    get group() {
      return state.group;
    },
    id: RESULTS,
    get isVisible() {
      return state.group.activePanel?.id === RESULTS;
    },
    onDidGroupChange: moved.on,
  };
  const props = { api, containerApi: dock } as unknown as IDockviewPanelProps;
  const hook = renderHook((value: { empty: boolean; arrivals: number }) =>
    useResultsDrawer(props, value.empty, { documentId, arrivals: value.arrivals }), { initialProps: { empty, arrivals: 0 } });
  let arrivals = 0;
  return {
    dock: dock as unknown as DrawerDock,
    group: () => state.group as unknown as DrawerGroup & FakeGroup,
    setEmpty: (next: boolean) => hook.rerender({ empty: next, arrivals }),
    /** A compile brings problems. */
    arrive: () => {
      arrivals += 1;
      hook.rerender({ empty: false, arrivals });
    },
    front: () => state.group.activePanel?.id,
    unmount: hook.unmount,
    /** A press on the results window's tab, which calls `openDrawer`. */
    choose: () => act(() => openDrawer(dock as unknown as DrawerDock, state.group as unknown as DrawerGroup)),
    /** Another window of the group comes to the front, as from the Windows menu. */
    chooseSibling: () => act(() => state.group.show("output-log")),
    /** The other window closes, which leaves the results window in front. */
    closeSibling: () => act(() => {
      state.group.panels = [{ id: RESULTS }];
      state.group.show(RESULTS);
    }),
    /** Something shows the results window without the user asking for it. */
    activate: () => act(() => state.group.show(RESULTS)),
    /** Relays the dock: the panel lands in a new group at the default height. */
    relay: (where: "column" | "row" = "column") => act(() => {
      state.group = createGroup();
      state.group.place(where);
      state.group.activePanel = { id: RESULTS };
      dock.groups = [state.group];
      moved.fire();
      layout.fire();
    }),
    /** The dock changes around the group, which stays where it is. */
    place: (where: "column" | "row" | "alone") => act(() => {
      state.group.place(where);
      layout.fire();
    }),
    float: () => act(() => {
      state.group.api.location.type = "floating";
      layout.fire();
    }),
    maximize: () => act(() => {
      state.maximized = true;
      layout.fire();
    }),
  };
}

type Drawer = ReturnType<typeof setup>;

let pointerId = 0;
const fire = (target: Element, type: string) =>
  act(() => void target.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { pointerId })));
/** A press and its release, as one pointer of its own. */
const press = (target: Element) => {
  pointerId += 1;
  fire(target, "pointerdown");
  fire(target, "pointerup");
};

/** A pointer event of one mouse, as the window sees it. */
const windowPointer = (type: string, id: number, init: { buttons?: number; isPrimary?: boolean } = {}) =>
  act(() => void window.dispatchEvent(Object.assign(new Event(type), { pointerId: id, pointerType: "mouse", ...init })));

const settle = () => act(() => vi.advanceTimersByTime(DRAWER_OPEN_DELAY_MS));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  clearMinimisedResults();
  document.body.replaceChildren();
  vi.useRealTimers();
  phone.value = false;
});

describe("useResultsDrawer", () => {
  it("opens as tall as its tabs with nothing to report, and at full height with results", () => {
    const quiet = setup({ empty: true });
    expect(drawerCollapsed(quiet.group())).toBe(true);
    expect(quiet.group().height).toBe(TABS_HEIGHT);
    const busy = setup({ empty: false });
    expect(drawerCollapsed(busy.group())).toBe(false);
    expect(busy.group().height).toBe(160);
  });

  it("gives the tabs back what the dock's gap takes from the group", () => {
    const { group } = setup({ empty: true, group: createGroup(160, 3) });
    expect(group().element.clientHeight).toBe(TABS_HEIGHT);
  });

  it("opens to the height it had once a result stands, and collapses again once it has cleared", () => {
    const drawer = setup({ empty: true, group: createGroup(220) });
    drawer.setEmpty(false);
    expect(drawerCollapsed(drawer.group())).toBe(true);
    settle();
    expect(drawer.group().height).toBe(220);
    drawer.setEmpty(true);
    expect(drawerCollapsed(drawer.group())).toBe(false);
    settle();
    expect(drawer.group().height).toBe(TABS_HEIGHT);
    // The next result opens it again.
    drawer.setEmpty(false);
    settle();
    expect(drawer.group().height).toBe(220);
  });

  it("stays open when the results clear in a window that came up open with them, as nothing says who opened it", () => {
    const drawer = setup({ empty: false });
    drawer.setEmpty(true);
    settle();
    expect(drawer.group().height).toBe(160);
  });

  it("stays open, and still untouched, when its results clear where it cannot shrink, such as behind another document", () => {
    const drawer = setup({ empty: true });
    drawer.setEmpty(false);
    settle();
    // A hidden dock's tabs have no height, and the window's list is empty while its document is not the active one.
    const tabs = drawer.group().element.querySelector;
    drawer.group().element.querySelector = (() => ({ clientHeight: 0 })) as unknown as HTMLElement["querySelector"];
    drawer.setEmpty(true);
    settle();
    expect(drawerCollapsed(drawer.group())).toBe(false);
    drawer.group().element.querySelector = tabs;
    drawer.setEmpty(false);
    settle();
    drawer.setEmpty(true);
    settle();
    expect(drawerCollapsed(drawer.group())).toBe(true);
  });

  it("stays open over a clear that results follow before it stands, and while a pointer is down", () => {
    const drawer = setup({ empty: true });
    drawer.setEmpty(false);
    settle();
    drawer.setEmpty(true);
    act(() => vi.advanceTimersByTime(DRAWER_OPEN_DELAY_MS - 1));
    drawer.setEmpty(false);
    settle();
    expect(drawerCollapsed(drawer.group())).toBe(false);
    // A drag elsewhere, such as a wire in the graph, holds it; it is no touch of the window.
    fire(document.body, "pointerdown");
    drawer.setEmpty(true);
    settle();
    expect(drawerCollapsed(drawer.group())).toBe(false);
    fire(document.body, "pointerup");
    act(() => vi.advanceTimersByTime(0));
    expect(drawerCollapsed(drawer.group())).toBe(true);
  });

  it.each([
    ["a press inside it", (drawer: Drawer) => press(drawer.group().element)],
    ["a scroll inside it", (drawer: Drawer) => fire(drawer.group().element, "wheel")],
    ["a key inside it", (drawer: Drawer) => fire(drawer.group().element, "keydown")],
    ["a drag of a divider of its dock", (drawer: Drawer) => press(drawer.group().sash)],
    ["choosing its tab", (drawer: Drawer) => drawer.choose()],
    ["choosing another tab of its group", (drawer: Drawer) => drawer.chooseSibling()],
    ["collapsing and opening it by hand", (drawer: Drawer) => {
      act(() => toggleDrawer(drawer.dock, drawer.group()));
      act(() => toggleDrawer(drawer.dock, drawer.group()));
    }],
  ])("stays open when its results clear after %s", (_name, touch) => {
    const drawer = setup({ empty: true });
    drawer.setEmpty(false);
    settle();
    touch(drawer);
    drawer.setEmpty(true);
    settle();
    expect(drawerCollapsed(drawer.group())).toBe(false);
  });

  it("stays open when results come and go in a window that was opened by hand", () => {
    const drawer = setup({ empty: true });
    act(() => toggleDrawer(drawer.dock, drawer.group()));
    drawer.setEmpty(false);
    settle();
    drawer.setEmpty(true);
    settle();
    expect(drawerCollapsed(drawer.group())).toBe(false);
  });

  it("opens to the default height when a layout saved while it was collapsed is restored", () => {
    // The dock lays such a group out at the window minimum.
    const drawer = setup({ empty: true, group: createGroup(DOCK_WINDOW_MINIMUM_HEIGHT) });
    act(() => toggleDrawer(drawer.dock, drawer.group()));
    expect(drawer.group().height).toBe(160);
  });

  it("stays closed for a result that is gone again before it stands", () => {
    const drawer = setup({ empty: true });
    drawer.setEmpty(false);
    act(() => vi.advanceTimersByTime(DRAWER_OPEN_DELAY_MS - 1));
    drawer.setEmpty(true);
    settle();
    expect(drawerCollapsed(drawer.group())).toBe(true);
  });

  it("waits for every pointer to be released before a result opens it, and stays closed if the result is gone by then", () => {
    const pointer = (type: string, pointerId: number) =>
      act(() => void window.dispatchEvent(Object.assign(new Event(type), { pointerId })));
    const drawer = setup({ empty: true });
    pointer("pointerdown", 1);
    pointer("pointerdown", 2);
    drawer.setEmpty(false);
    settle();
    pointer("pointerup", 1);
    settle();
    expect(drawerCollapsed(drawer.group())).toBe(true);
    pointer("pointercancel", 2);
    // It opens after the event that released the pointer, not inside it.
    expect(drawerCollapsed(drawer.group())).toBe(true);
    act(() => vi.advanceTimersByTime(0));
    expect(drawerCollapsed(drawer.group())).toBe(false);

    const gone = setup({ empty: true });
    pointer("pointerdown", 1);
    gone.setEmpty(false);
    settle();
    gone.setEmpty(true);
    pointer("pointerup", 1);
    settle();
    expect(drawerCollapsed(gone.group())).toBe(true);
  });

  it.each([
    ["a move with no button down", () => windowPointer("pointermove", 1, { buttons: 0 })],
    ["a new first pointer of its kind, once that one is released", () => {
      windowPointer("pointerdown", 7, { isPrimary: true });
      windowPointer("pointerup", 7);
    }],
    ["the window losing focus", () => act(() => void window.dispatchEvent(new Event("blur")))],
    ["the page being hidden", () => {
      const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
      act(() => void document.dispatchEvent(new Event("visibilitychange")));
      hidden.mockRestore();
    }],
  ])("opens for a result although a pointer's release was lost, after %s", (_name, recover) => {
    const drawer = setup({ empty: true });
    windowPointer("pointerdown", 1, { isPrimary: true });
    drawer.setEmpty(false);
    settle();
    // A drag still under way moves with its button down.
    windowPointer("pointermove", 1, { buttons: 1 });
    settle();
    expect(drawerCollapsed(drawer.group())).toBe(true);
    recover();
    act(() => vi.advanceTimersByTime(0));
    expect(drawerCollapsed(drawer.group())).toBe(false);
  });

  it.each(["choose", "chooseSibling"] as const)("opens when a tab of its group is chosen (%s)", (action) => {
    const drawer = setup({ empty: true });
    drawer[action]();
    expect(drawer.group().height).toBe(160);
  });

  it("keeps a drawer closed by hand over its results closed, until it is opened again", () => {
    const drawer = setup({ empty: false });
    settle();
    act(() => toggleDrawer(drawer.dock, drawer.group()));
    expect(drawerCollapsed(drawer.group())).toBe(true);
    drawer.setEmpty(true);
    drawer.setEmpty(false);
    settle();
    expect(drawerCollapsed(drawer.group())).toBe(true);
    act(() => openDrawer(drawer.dock, drawer.group()));
    expect(drawerCollapsed(drawer.group())).toBe(false);
  });

  it("stays closed for new results after it was closed by hand with nothing in it", () => {
    const drawer = setup({ empty: true });
    act(() => toggleDrawer(drawer.dock, drawer.group()));
    act(() => toggleDrawer(drawer.dock, drawer.group()));
    drawer.arrive();
    settle();
    expect(drawerCollapsed(drawer.group())).toBe(true);
    drawer.choose();
    expect(drawerCollapsed(drawer.group())).toBe(false);
  });

  it("stays minimised while a window beside it closes or its panel is activated", () => {
    const drawer = setup({ empty: false });
    act(() => toggleDrawer(drawer.dock, drawer.group()));
    drawer.activate();
    expect(drawerCollapsed(drawer.group())).toBe(true);
    drawer.closeSibling();
    expect(drawerCollapsed(drawer.group())).toBe(true);
  });

  it("comes back minimised when its document's windows mount again, until it is opened by hand", () => {
    const first = setup({ empty: false, documentId: "graph:Hero" });
    act(() => toggleDrawer(first.dock, first.group()));
    first.unmount();
    const again = setup({ empty: false, documentId: "graph:Hero" });
    again.arrive();
    settle();
    expect(drawerCollapsed(again.group())).toBe(true);
    expect(drawerCollapsed(setup({ empty: false, documentId: "graph:Villain" }).group())).toBe(false);
    again.choose();
    again.unmount();
    expect(drawerCollapsed(setup({ empty: false, documentId: "graph:Hero" }).group())).toBe(false);
  });

  it("comes in front of the window that covers it when problems arrive, unless it is minimised", () => {
    const drawer = setup({ empty: false });
    drawer.chooseSibling();
    // A row that only changes, or goes, moves nothing.
    drawer.setEmpty(false);
    settle();
    expect(drawer.front()).toBe("output-log");
    drawer.arrive();
    settle();
    expect(drawer.front()).toBe(RESULTS);
    drawer.chooseSibling();
    act(() => toggleDrawer(drawer.dock, drawer.group()));
    drawer.arrive();
    settle();
    expect(drawer.front()).toBe("output-log");
    expect(drawerCollapsed(drawer.group())).toBe(true);
  });

  it("is as it was after the dock is laid out again", () => {
    const drawer = setup({ empty: true });
    const before = drawer.group();
    drawer.relay();
    expect(drawer.group()).not.toBe(before);
    expect(drawerCollapsed(before)).toBeUndefined();
    expect(drawer.group().height).toBe(TABS_HEIGHT);
  });

  it("leaves a window alone where shrinking it would free no room, behind another tab and on a phone", () => {
    expect(setup({ empty: true, beside: false }).group().height).toBe(160);
    expect(setup({ empty: true, front: false }).group().height).toBe(160);
    phone.value = true;
    const onPhone = setup({ empty: true });
    expect(onPhone.group().height).toBe(160);
    expect(drawerCollapsed(onPhone.group())).toBeUndefined();
  });

  it.each([
    ["at the side of the graph", (drawer: Drawer) => drawer.place("row")],
    ["as the dock's only window", (drawer: Drawer) => drawer.place("alone")],
    ["floating", (drawer: Drawer) => drawer.float()],
    ["maximized", (drawer: Drawer) => drawer.maximize()],
  ])("offers no button, collapses for none and is not minimised %s", (_name, move) => {
    const drawer = setup({ empty: false });
    expect(drawerCollapsible(drawer.group())).toBe(true);
    act(() => toggleDrawer(drawer.dock, drawer.group()));
    move(drawer);
    expect(drawerCollapsible(drawer.group())).toBe(false);
    expect(drawer.group().height).toBe(160);
    act(() => toggleDrawer(drawer.dock, drawer.group()));
    expect(drawerCollapsed(drawer.group())).toBe(false);
    // Not minimised: problems bring it in front of the window that covers it.
    drawer.chooseSibling();
    drawer.arrive();
    settle();
    expect(drawer.front()).toBe(RESULTS);
  });

  it("stays open when it is moved back to where it was minimised, there and when its windows mount again", () => {
    const drawer = setup({ empty: false, documentId: "graph:Hero" });
    act(() => toggleDrawer(drawer.dock, drawer.group()));
    drawer.relay("row");
    expect(drawerCollapsed(drawer.group())).toBe(false);
    drawer.relay("column");
    expect(drawerCollapsible(drawer.group())).toBe(true);
    expect(drawer.group().height).toBe(160);
    drawer.unmount();
    expect(drawerCollapsed(setup({ empty: false, documentId: "graph:Hero" }).group())).toBe(false);
  });

  it("leaves a document minimised in one dock when another of its docks shows the window at full height", () => {
    const design = setup({ empty: false, documentId: "scene:Main" });
    act(() => toggleDrawer(design.dock, design.group()));
    design.unmount();
    const script = setup({ empty: false, documentId: "scene:Main", beside: false });
    script.place("row");
    script.unmount();
    expect(drawerCollapsed(setup({ empty: false, documentId: "scene:Main" }).group())).toBe(true);
  });

  it("stays minimised while its dock changes behind another document", () => {
    const drawer = setup({ empty: false });
    act(() => toggleDrawer(drawer.dock, drawer.group()));
    // A hidden dock measures nothing.
    drawer.group().element.querySelector = (() => ({ clientHeight: 0 })) as unknown as HTMLElement["querySelector"];
    drawer.place("column");
    expect(drawerCollapsed(drawer.group())).toBe(true);
  });

  it("gets its height back when it is moved to a place of its own, and when its window closes", () => {
    const alone = setup({ empty: true });
    alone.place("row");
    expect(alone.group().height).toBe(160);
    const closed = setup({ empty: true });
    closed.unmount();
    expect(closed.group().height).toBe(160);
    expect(drawerCollapsed(closed.group())).toBeUndefined();
  });
});
