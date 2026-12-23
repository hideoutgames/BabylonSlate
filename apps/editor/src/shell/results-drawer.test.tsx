import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IDockviewPanelProps } from "dockview-react";
import { DOCK_WINDOW_MINIMUM_HEIGHT } from "./dock-grid-placement";
import {
  DRAWER_OPEN_DELAY_MS,
  drawerCollapsed,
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

/** A docked group whose tabs are 28px high, in a dock that takes `gap` out of its height. */
function createGroup(height = 160, gap = 0) {
  const activePanel = emitter<unknown>();
  const group = {
    height,
    element: {
      querySelector: () => ({ clientHeight: TABS_HEIGHT }),
      get clientHeight() {
        return group.height - gap;
      },
    } as unknown as HTMLElement,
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
      onDidActivePanelChange: activePanel.on,
    },
    activePanel,
  };
  return group;
}
type FakeGroup = ReturnType<typeof createGroup>;

function setup({ empty, group = createGroup(), front = true, beside = true }: {
  empty: boolean;
  group?: FakeGroup;
  /** The results window is its group's front tab. */
  front?: boolean;
  /** Another window sits above or below the group. */
  beside?: boolean;
}) {
  const moved = emitter<void>(), active = emitter<{ isActive: boolean }>(), layout = emitter<void>();
  const state = { group, beside };
  const dock = {
    groups: [group] as FakeGroup[],
    hasMaximizedGroup: () => false,
    adjacentGroupInDirection: () => (state.beside ? {} : undefined),
    onDidLayoutChange: layout.on,
  };
  const api = {
    get group() {
      return state.group;
    },
    isVisible: front,
    onDidGroupChange: moved.on,
    onDidActiveChange: active.on,
  };
  const props = { api, containerApi: dock } as unknown as IDockviewPanelProps;
  const hook = renderHook((value: { empty: boolean }) => useResultsDrawer(props, value.empty), { initialProps: { empty } });
  return {
    dock: dock as unknown as DrawerDock,
    group: () => state.group as unknown as DrawerGroup & FakeGroup,
    setEmpty: (next: boolean) => hook.rerender({ empty: next }),
    unmount: hook.unmount,
    choose: () => act(() => active.fire({ isActive: true })),
    chooseSibling: () => act(() => state.group.activePanel.fire({})),
    /** Relays the dock: the panel lands in a new group at the default height. */
    relay: () => act(() => {
      state.group = createGroup();
      dock.groups = [state.group];
      moved.fire();
    }),
    moveAlone: () => act(() => {
      state.beside = false;
      layout.fire();
    }),
  };
}

const settle = () => act(() => vi.advanceTimersByTime(DRAWER_OPEN_DELAY_MS));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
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

  it("opens to the height it had once a result stands, and stays open when it clears", () => {
    const drawer = setup({ empty: true, group: createGroup(220) });
    drawer.setEmpty(false);
    expect(drawerCollapsed(drawer.group())).toBe(true);
    settle();
    expect(drawer.group().height).toBe(220);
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

  it.each(["choose", "chooseSibling"] as const)("opens when a tab of its group comes to the front (%s)", (action) => {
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

  it("opens for the first result after it was closed by hand with nothing in it", () => {
    const drawer = setup({ empty: true });
    act(() => toggleDrawer(drawer.dock, drawer.group()));
    act(() => toggleDrawer(drawer.dock, drawer.group()));
    drawer.setEmpty(false);
    settle();
    expect(drawerCollapsed(drawer.group())).toBe(false);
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

  it("gets its height back when it is moved to a place of its own, and when its window closes", () => {
    const alone = setup({ empty: true });
    alone.moveAlone();
    expect(alone.group().height).toBe(160);
    const closed = setup({ empty: true });
    closed.unmount();
    expect(closed.group().height).toBe(160);
    expect(drawerCollapsed(closed.group())).toBeUndefined();
  });
});
