import { render, fireEvent, cleanup, act } from "@testing-library/react";
import { createPortal } from "react-dom";
import { describe, expect, it, vi, afterEach } from "vitest";
import { CONTEXT_MENU_LONG_PRESS_MS, setGestureTiming } from "./gesture-timing";
import {
  CONTEXT_MENU_MOVE_TOLERANCE_PX,
  useContextMenu,
  useContextMenuGesture,
  type ContextMenuItem,
} from "./use-context-menu";
import { ContextMenuOverlay } from "./context-menu-overlay";
import { useSuppressNativeContextMenu } from "./use-suppress-native-context-menu";
import { dispatchPointerEvent } from "./test-support/pointer-events";

function TestHost({
  items,
  enabled = true,
  holdScale,
}: {
  items: ContextMenuItem[];
  enabled?: boolean;
  holdScale?: number;
}) {
  const { menu, closeMenu, bind, openMenuAt } = useContextMenu({
    items,
    enabled,
    holdScale,
  });
  return (
    <div data-testid="target" {...bind}>
      <span data-testid="state">{menu?.open ? "open" : "closed"}</span>
      <button
        type="button"
        data-testid="open-override"
        onClick={() =>
          openMenuAt(12, 24, [
            { id: "override", label: "Override", onSelect: vi.fn() },
          ])
        }
      >
        Override
      </button>
      <ContextMenuOverlay menu={menu} onClose={closeMenu} />
    </div>
  );
}

const ORIGIN = { clientX: 5, clientY: 5 };

function renderHost(
  items: ContextMenuItem[] = [{ id: "a", label: "Action", onSelect: vi.fn() }],
  enabled = true,
) {
  const utils = render(<TestHost items={items} enabled={enabled} />);
  return {
    ...utils,
    target: utils.getByTestId("target"),
    state: () => utils.getByTestId("state").textContent,
  };
}

async function advancePastLongPress(by = CONTEXT_MENU_LONG_PRESS_MS) {
  await act(async () => {
    vi.advanceTimersByTime(by);
  });
}

describe("useContextMenu", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("opens on contextmenu event and prevents the native menu", () => {
    const { target, state } = renderHost();
    const notPrevented = fireEvent.contextMenu(target, {
      clientX: 10,
      clientY: 20,
    });
    expect(state()).toBe("open");
    expect(notPrevented).toBe(false);
  });

  it("keeps the menu closed after a right-button drag (viewport orbit)", () => {
    const { target, state } = renderHost();
    const mouse = { pointerType: "mouse" as const, button: 2 };
    dispatchPointerEvent(target, "pointerdown", { ...ORIGIN, ...mouse, buttons: 2 });
    dispatchPointerEvent(target, "pointermove", {
      ...mouse,
      clientX: ORIGIN.clientX + CONTEXT_MENU_MOVE_TOLERANCE_PX + 20,
      clientY: ORIGIN.clientY,
      buttons: 2,
    });
    dispatchPointerEvent(target, "pointerup", { ...mouse, clientX: 40, clientY: 5 });
    const notPrevented = fireEvent.contextMenu(target, { clientX: 40, clientY: 5 });
    expect(notPrevented).toBe(false);
    expect(state()).toBe("closed");
  });

  it("defers a press-time contextmenu to a stationary right-button release", () => {
    const { target, state } = renderHost();
    const mouse = { pointerType: "mouse" as const, button: 2 };
    dispatchPointerEvent(target, "pointerdown", { ...ORIGIN, ...mouse, buttons: 2 });
    fireEvent.contextMenu(target, { ...ORIGIN, buttons: 2 });
    expect(state()).toBe("closed");
    act(() => {
      dispatchPointerEvent(target, "pointerup", { ...ORIGIN, ...mouse });
    });
    expect(state()).toBe("open");
  });

  it("shows a kept-open checkbox pick at once, in submenus too, when the items are built on open", () => {
    const watched = new Set<string>();
    const toggle = (id: string): ContextMenuItem => ({
      type: "checkbox",
      id,
      label: id,
      checked: watched.has(id),
      onCheckedChange: (next) => { if (next) watched.add(id); else watched.delete(id); },
    });
    function LiveHost() {
      const { menu, closeMenu, bind } = useContextMenu({
        items: () => [toggle("top"), { type: "submenu", id: "more", label: "More", items: [toggle("nested")] }],
      });
      return (
        <div data-testid="target" {...bind}>
          <ContextMenuOverlay menu={menu} onClose={closeMenu} />
        </div>
      );
    }
    const utils = render(<LiveHost />);
    fireEvent.contextMenu(utils.getByTestId("target"), { clientX: 10, clientY: 20 });
    const checked = (id: string) => utils.getByTestId(`context-menu-item-${id}`).getAttribute("aria-checked");
    fireEvent.click(utils.getByTestId("context-menu-item-top"));
    expect(checked("top")).toBe("true");
    // The next click reads the new state, so it turns the pick off again.
    fireEvent.click(utils.getByTestId("context-menu-item-top"));
    expect(watched.has("top")).toBe(false);
    expect(checked("top")).toBe("false");
    fireEvent.click(utils.getByTestId("context-menu-item-more"));
    fireEvent.click(utils.getByTestId("context-menu-item-nested"));
    expect(checked("nested")).toBe("true");
    expect(utils.getByTestId("context-menu-panel")).toBeTruthy();
  });

  it("dismisses on a fresh outside press without waiting for a synthesized click", () => {
    const { target, state } = renderHost();
    fireEvent.contextMenu(target, { clientX: 10, clientY: 20 });
    expect(state()).toBe("open");

    act(() => dispatchPointerEvent(document.body, "pointerdown", { pointerType: "touch" }));

    expect(state()).toBe("closed");
  });

  it("does not open from a press or context menu on a portaled descendant", async () => {
    vi.useFakeTimers();
    function PortalHost() {
      const { menu, closeMenu, bind } = useContextMenu({
        items: [{ id: "a", label: "Action", onSelect: vi.fn() }],
      });
      return (
        <div data-testid="target" {...bind}>
          <span data-testid="state">{menu?.open ? "open" : "closed"}</span>
          {createPortal(<div data-testid="portaled-child">Outside</div>, document.body)}
          <ContextMenuOverlay menu={menu} onClose={closeMenu} />
        </div>
      );
    }
    const view = render(<PortalHost />);
    const outside = view.getByTestId("portaled-child");
    fireEvent.contextMenu(outside, { clientX: 10, clientY: 20 });
    dispatchPointerEvent(outside, "pointerdown", ORIGIN);
    await advancePastLongPress();
    expect(view.getByTestId("state").textContent).toBe("closed");
  });

  it("opens after a stationary long press from a touch pointer", async () => {
    vi.useFakeTimers();
    const { target, state } = renderHost();
    dispatchPointerEvent(target, "pointerdown", ORIGIN);
    await advancePastLongPress();
    expect(state()).toBe("open");
  });

  it("waits for the Hold Time setting before opening", async () => {
    vi.useFakeTimers();
    setGestureTiming({ holdMs: 900, doubleTapMs: 350 });
    try {
      const { target, state } = renderHost();
      dispatchPointerEvent(target, "pointerdown", ORIGIN);
      await advancePastLongPress(899);
      expect(state()).toBe("closed");
      await advancePastLongPress(1);
      expect(state()).toBe("open");
    } finally {
      setGestureTiming({ holdMs: CONTEXT_MENU_LONG_PRESS_MS, doubleTapMs: 350 });
    }
  });

  it("scales the Hold Time by holdScale for a stationary touch hold", async () => {
    vi.useFakeTimers();
    setGestureTiming({ holdMs: 600, doubleTapMs: 350 });
    try {
      const utils = render(<TestHost items={[{ id: "a", label: "Action", onSelect: vi.fn() }]} holdScale={2} />);
      const state = () => utils.getByTestId("state").textContent;
      dispatchPointerEvent(utils.getByTestId("target"), "pointerdown", ORIGIN);
      await advancePastLongPress(600);
      expect(state()).toBe("closed");
      await advancePastLongPress(599);
      expect(state()).toBe("closed");
      await advancePastLongPress(1);
      expect(state()).toBe("open");
    } finally {
      setGestureTiming({ holdMs: CONTEXT_MENU_LONG_PRESS_MS, doubleTapMs: 350 });
    }
  });

  it("still cancels a scaled hold when the finger moves past tolerance, as a hold-then-drag marquee does", async () => {
    vi.useFakeTimers();
    const utils = render(<TestHost items={[{ id: "a", label: "Action", onSelect: vi.fn() }]} holdScale={2} />);
    const target = utils.getByTestId("target");
    dispatchPointerEvent(target, "pointerdown", ORIGIN);
    // The marquee arms during the hold, then the drag starts.
    await advancePastLongPress(CONTEXT_MENU_LONG_PRESS_MS + 100);
    dispatchPointerEvent(target, "pointermove", { clientX: ORIGIN.clientX + CONTEXT_MENU_MOVE_TOLERANCE_PX + 1, clientY: ORIGIN.clientY });
    await advancePastLongPress(CONTEXT_MENU_LONG_PRESS_MS * 2);
    expect(utils.getByTestId("state").textContent).toBe("closed");
  });

  it("keeps a held menu open through its retargeted release click and closes on the next backdrop tap", async () => {
    vi.useFakeTimers();
    const { target, state, getByTestId } = renderHost();
    dispatchPointerEvent(target, "pointerdown", ORIGIN);
    await advancePastLongPress();
    const backdrop = getByTestId("context-menu-backdrop");
    dispatchPointerEvent(target, "pointerup", ORIGIN);
    // The browser's mouse press for the lifted finger takes no focus from the menu, whose keys (Escape, arrows) need it.
    expect(fireEvent.mouseDown(backdrop, { detail: 1 })).toBe(false);
    fireEvent.click(backdrop, { detail: 1 });
    expect(state()).toBe("open");

    dispatchPointerEvent(backdrop, "pointerdown", ORIGIN);
    dispatchPointerEvent(backdrop, "pointerup", ORIGIN);
    fireEvent.click(backdrop, { detail: 1 });
    expect(state()).toBe("closed");
  });

  it("does not select an item under the holding finger until a fresh tap starts", async () => {
    vi.useFakeTimers();
    const onSelect = vi.fn();
    const { target, state, getByTestId } = renderHost([
      { id: "a", label: "Action", onSelect },
    ]);
    dispatchPointerEvent(target, "pointerdown", ORIGIN);
    await advancePastLongPress();
    const action = getByTestId("context-menu-item-a");
    dispatchPointerEvent(target, "pointerup", ORIGIN);
    fireEvent.click(action, { detail: 1 });
    expect(onSelect).not.toHaveBeenCalled();
    expect(state()).toBe("open");

    dispatchPointerEvent(action, "pointerdown", ORIGIN);
    dispatchPointerEvent(action, "pointerup", ORIGIN);
    fireEvent.click(action, { detail: 1 });
    expect(onSelect).toHaveBeenCalledOnce();
    expect(state()).toBe("closed");
  });

  it("does not open before the long-press delay elapses", async () => {
    vi.useFakeTimers();
    const { target, state } = renderHost();
    dispatchPointerEvent(target, "pointerdown", ORIGIN);
    await advancePastLongPress(CONTEXT_MENU_LONG_PRESS_MS - 50);
    expect(state()).toBe("closed");
  });

  it("ignores mouse pointers so the contextmenu path owns them", async () => {
    vi.useFakeTimers();
    const { target, state } = renderHost();
    dispatchPointerEvent(target, "pointerdown", {
      ...ORIGIN,
      pointerType: "mouse",
    });
    await advancePastLongPress();
    expect(state()).toBe("closed");
  });

  it("cancels a pending long press when a second finger touches the target", async () => {
    vi.useFakeTimers();
    const { target, state } = renderHost();
    dispatchPointerEvent(target, "pointerdown", ORIGIN);
    await advancePastLongPress(200);
    dispatchPointerEvent(target, "pointerdown", {
      ...ORIGIN,
      pointerId: 2,
      isPrimary: false,
    });
    await advancePastLongPress();
    expect(state()).toBe("closed");
  });

  it("cancels a pending hold when another finger touches outside the target", async () => {
    vi.useFakeTimers();
    const { target, state } = renderHost();
    dispatchPointerEvent(target, "pointerdown", ORIGIN);
    await advancePastLongPress(200);
    dispatchPointerEvent(document.body, "pointerdown", {
      clientX: 100,
      clientY: 100,
      pointerId: 2,
      isPrimary: false,
    });
    await advancePastLongPress();
    expect(state()).toBe("closed");
  });

  it("cancels a pending hold when the window loses focus", async () => {
    vi.useFakeTimers();
    const { target, state } = renderHost();
    dispatchPointerEvent(target, "pointerdown", ORIGIN);
    fireEvent(window, new Event("blur"));
    await advancePastLongPress();
    expect(state()).toBe("closed");
  });

  it("cancels a pending hold when pointer capture is lost", async () => {
    vi.useFakeTimers();
    const { target, state } = renderHost();
    dispatchPointerEvent(target, "pointerdown", ORIGIN);
    const event = new Event("lostpointercapture", { bubbles: true });
    Object.defineProperty(event, "pointerId", { value: 1 });
    fireEvent(target, event);
    await advancePastLongPress();
    expect(state()).toBe("closed");
  });

  it("cancels a held pointer released outside the original target", async () => {
    vi.useFakeTimers();
    const { target, state } = renderHost();
    dispatchPointerEvent(target, "pointerdown", ORIGIN);
    dispatchPointerEvent(document.body, "pointerup", ORIGIN);
    await advancePastLongPress();
    expect(state()).toBe("closed");
  });

  it("cancels a pending hold when project actions become disabled", async () => {
    vi.useFakeTimers();
    const { target, state, rerender } = renderHost();
    dispatchPointerEvent(target, "pointerdown", ORIGIN);
    rerender(
      <TestHost
        items={[{ id: "a", label: "Action", onSelect: vi.fn() }]}
        enabled={false}
      />,
    );
    await advancePastLongPress();
    expect(state()).toBe("closed");
  });

  it("cancels the press when the pointer moves past tolerance", async () => {
    vi.useFakeTimers();
    const { target, state } = renderHost();
    dispatchPointerEvent(target, "pointerdown", ORIGIN);
    dispatchPointerEvent(target, "pointermove", {
      clientX: ORIGIN.clientX + CONTEXT_MENU_MOVE_TOLERANCE_PX + 1,
      clientY: ORIGIN.clientY,
    });
    await advancePastLongPress();
    expect(state()).toBe("closed");
  });

  it("keeps the press armed for movement within tolerance", async () => {
    vi.useFakeTimers();
    const { target, state } = renderHost();
    dispatchPointerEvent(target, "pointerdown", ORIGIN);
    dispatchPointerEvent(target, "pointermove", {
      clientX: ORIGIN.clientX + CONTEXT_MENU_MOVE_TOLERANCE_PX - 1,
      clientY: ORIGIN.clientY,
    });
    await advancePastLongPress();
    expect(state()).toBe("open");
  });

  it("ignores movement from an unrelated pointer id", async () => {
    vi.useFakeTimers();
    const { target, state } = renderHost();
    dispatchPointerEvent(target, "pointerdown", { ...ORIGIN, pointerId: 1 });
    dispatchPointerEvent(target, "pointermove", {
      pointerId: 2,
      clientX: 500,
      clientY: 500,
    });
    await advancePastLongPress();
    expect(state()).toBe("open");
  });

  it("cancels the press on pointerup and pointercancel", async () => {
    vi.useFakeTimers();
    const { target, state } = renderHost();

    dispatchPointerEvent(target, "pointerdown", ORIGIN);
    dispatchPointerEvent(target, "pointerup", ORIGIN);
    await advancePastLongPress();
    expect(state()).toBe("closed");

    dispatchPointerEvent(target, "pointerdown", ORIGIN);
    dispatchPointerEvent(target, "pointercancel", ORIGIN);
    await advancePastLongPress();
    expect(state()).toBe("closed");
  });

  it("cancels a pending press and closes an open menu on scroll", async () => {
    const { target, queryByTestId } = renderHost();
    fireEvent.contextMenu(target, { clientX: 1, clientY: 1 });
    expect(queryByTestId("context-menu-panel")).not.toBeNull();

    await act(async () => {
      document.dispatchEvent(new Event("scroll"));
    });
    expect(queryByTestId("context-menu-panel")).toBeNull();
  });

  it("stays open while another panel scrolls, as a folder tree does to the folder the press selected", () => {
    const { target, state } = renderHost();
    const other = document.body.appendChild(document.createElement("div"));
    // jsdom lays nothing out, so it has no `elementFromPoint`.
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => target });
    try {
      fireEvent.contextMenu(target, { clientX: 1, clientY: 1 });
      fireEvent.scroll(other);
      expect(state()).toBe("open");
      fireEvent.scroll(target.parentElement!);
      expect(state()).toBe("closed");
    } finally {
      Reflect.deleteProperty(document, "elementFromPoint");
      other.remove();
    }
  });

  it("keeps an overflowing menu open while its own items scroll", () => {
    const onSelect = vi.fn();
    const { target, getByTestId, state } = renderHost([
      { id: "a", label: "Action", onSelect },
    ]);
    fireEvent.contextMenu(target);
    const panel = getByTestId("context-menu-panel");
    fireEvent.scroll(panel, { target: { scrollTop: 80 } });
    expect(state()).toBe("open");
    fireEvent.click(getByTestId("context-menu-item-a"));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(state()).toBe("closed");
  });

  it("does nothing when there are no items", () => {
    const { target, state } = renderHost([]);
    fireEvent.contextMenu(target);
    expect(state()).toBe("closed");
  });

  it("does nothing when disabled", async () => {
    vi.useFakeTimers();
    const { target, state } = renderHost(
      [{ id: "a", label: "Action", onSelect: vi.fn() }],
      false,
    );
    fireEvent.contextMenu(target);
    dispatchPointerEvent(target, "pointerdown", ORIGIN);
    await advancePastLongPress();
    expect(state()).toBe("closed");
  });

  it("runs an item action and closes the menu on select", () => {
    const onSelect = vi.fn();
    const { target, getByTestId, queryByTestId } = renderHost([
      { id: "a", label: "Action", onSelect },
    ]);
    fireEvent.contextMenu(target, { clientX: 3, clientY: 4 });
    fireEvent.click(getByTestId("context-menu-item-a"));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(queryByTestId("context-menu-panel")).toBeNull();
  });

  it("closes the menu when the backdrop is tapped", () => {
    const { target, getByTestId, queryByTestId } = renderHost();
    fireEvent.contextMenu(target);
    fireEvent.click(getByTestId("context-menu-backdrop"));
    expect(queryByTestId("context-menu-panel")).toBeNull();
  });

  it("positions the menu at the gesture coordinates", () => {
    const { target, getByTestId } = renderHost();
    fireEvent.contextMenu(target, { clientX: 123, clientY: 45 });
    const panel = getByTestId("context-menu-panel");
    expect(panel.style.left).toBe("123px");
    expect(panel.style.top).toBe("45px");
  });

  it("keeps viewport menus outside transformed and clipped host surfaces", () => {
    const { getByTestId, unmount } = render(
      <section
        data-testid="clipping-surface"
        style={{
          transform: "translateY(24px)",
          overflow: "hidden",
          height: 40,
        }}
      >
        <TestHost items={[{ id: "a", label: "Action", onSelect: vi.fn() }]} />
      </section>,
    );
    fireEvent.contextMenu(getByTestId("target"), { clientX: 123, clientY: 45 });

    const surface = getByTestId("clipping-surface");
    const panel = getByTestId("context-menu-panel");
    const backdrop = getByTestId("context-menu-backdrop");
    expect(surface.contains(panel)).toBe(false);
    expect(surface.contains(backdrop)).toBe(false);
    expect(document.body.contains(panel)).toBe(true);
    expect(document.body.contains(backdrop)).toBe(true);

    unmount();
    expect(document.body.contains(panel)).toBe(false);
    expect(document.body.contains(backdrop)).toBe(false);
  });

  it("opens with an items override instead of the hook default list", () => {
    const { getByTestId } = renderHost([
      { id: "a", label: "Action", onSelect: vi.fn() },
    ]);
    fireEvent.click(getByTestId("open-override"));
    expect(getByTestId("state").textContent).toBe("open");
    expect(getByTestId("context-menu-item-override")).toBeTruthy();
    expect(
      getByTestId("target").ownerDocument.querySelector(
        '[data-testid="context-menu-item-a"]',
      ),
    ).toBeNull();
  });

  it("builds items given as a function each time the menu opens", async () => {
    vi.useFakeTimers();
    let opened = 0;
    function LazyHost() {
      const { menu, closeMenu, bind } = useContextMenu({
        items: () => [
          { id: `open-${++opened}`, label: "Action", onSelect: vi.fn() },
        ],
      });
      return (
        <div data-testid="target" {...bind}>
          <ContextMenuOverlay menu={menu} onClose={closeMenu} />
        </div>
      );
    }
    const { getByTestId, queryByTestId } = render(<LazyHost />);
    expect(opened).toBe(0);
    fireEvent.contextMenu(getByTestId("target"));
    expect(getByTestId("context-menu-item-open-1")).toBeTruthy();
    fireEvent.click(getByTestId("context-menu-backdrop"));
    dispatchPointerEvent(getByTestId("target"), "pointerdown", ORIGIN);
    await advancePastLongPress();
    expect(queryByTestId("context-menu-item-open-1")).toBeNull();
    expect(getByTestId("context-menu-item-open-2")).toBeTruthy();
  });

  it("forwards a custom overlay content test id", () => {
    function CustomHost() {
      const { menu, closeMenu, bind } = useContextMenu({
        items: [{ id: "a", label: "Action", onSelect: vi.fn() }],
      });
      return (
        <div data-testid="target" {...bind}>
          <ContextMenuOverlay
            menu={menu}
            onClose={closeMenu}
            contentTestId="homepage-project-menu"
          />
        </div>
      );
    }
    const { getByTestId } = render(<CustomHost />);
    fireEvent.contextMenu(getByTestId("target"));
    expect(getByTestId("homepage-project-menu")).toBeTruthy();
  });
});

describe("useContextMenuGesture", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  function NestedHost({ onTile }: { onTile: (clientX: number, clientY: number) => void }) {
    const grid = useContextMenu({ items: [{ id: "a", label: "Action", onSelect: vi.fn() }] });
    const tile = useContextMenuGesture({ exclusive: true, onMenu: onTile });
    return (
      <div data-testid="grid" {...grid.bind}>
        <span data-testid="grid-state">{grid.menu?.open ? "open" : "closed"}</span>
        <button type="button" data-testid="tile" {...tile}>
          Tile
        </button>
      </div>
    );
  }

  it("keeps an exclusive surface's contextmenu and hold from opening its ancestor's menu", async () => {
    vi.useFakeTimers();
    const onTile = vi.fn();
    const { getByTestId } = render(<NestedHost onTile={onTile} />);
    const notPrevented = fireEvent.contextMenu(getByTestId("tile"), { clientX: 3, clientY: 4 });
    expect(notPrevented).toBe(false);
    expect(onTile).toHaveBeenCalledExactlyOnceWith(3, 4);
    dispatchPointerEvent(getByTestId("tile"), "pointerdown", ORIGIN);
    await advancePastLongPress();
    expect(onTile).toHaveBeenLastCalledWith(ORIGIN.clientX, ORIGIN.clientY);
    expect(onTile).toHaveBeenCalledTimes(2);
    expect(getByTestId("grid-state").textContent).toBe("closed");
  });

  function PortalHost({ onTile }: { onTile: () => void }) {
    useSuppressNativeContextMenu();
    const tile = useContextMenuGesture({ exclusive: true, onMenu: onTile });
    return (
      <div data-testid="tile" {...tile}>
        {createPortal(
          <div>
            <span data-testid="portaled-text">Dialog</span>
            <input data-testid="portaled-field" />
          </div>,
          document.body,
        )}
      </div>
    );
  }

  it("keeps the app-wide native menu rule for a portaled descendant of an exclusive surface", () => {
    const onTile = vi.fn();
    const { getByTestId } = render(<PortalHost onTile={onTile} />);
    expect(fireEvent.contextMenu(getByTestId("portaled-text"))).toBe(false);
    expect(fireEvent.contextMenu(getByTestId("portaled-field"))).toBe(true);
    expect(onTile).not.toHaveBeenCalled();
  });

  function SnapHost({ onMenu, onClick }: { onMenu: () => void; onClick: () => void }) {
    const gesture = useContextMenuGesture({ suppressClickAfterHold: true, onMenu });
    return (
      <button type="button" data-testid="snap" onClick={onClick} {...gesture}>
        Snap
      </button>
    );
  }

  it("consumes only the release click of the hold that asked for a menu", async () => {
    vi.useFakeTimers();
    const onMenu = vi.fn();
    const onClick = vi.fn();
    const { getByTestId } = render(<SnapHost onMenu={onMenu} onClick={onClick} />);
    const snap = getByTestId("snap");
    dispatchPointerEvent(snap, "pointerdown", ORIGIN);
    await advancePastLongPress();
    expect(onMenu).toHaveBeenCalledOnce();
    dispatchPointerEvent(snap, "pointerup", ORIGIN);
    fireEvent.click(snap, { detail: 1 });
    expect(onClick).not.toHaveBeenCalled();
    dispatchPointerEvent(snap, "pointerdown", ORIGIN);
    dispatchPointerEvent(snap, "pointerup", ORIGIN);
    fireEvent.click(snap, { detail: 1 });
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("lets keyboard activation through after a menu request", () => {
    const onClick = vi.fn();
    const { getByTestId } = render(<SnapHost onMenu={vi.fn()} onClick={onClick} />);
    fireEvent.contextMenu(getByTestId("snap"));
    fireEvent.click(getByTestId("snap"), { detail: 0 });
    expect(onClick).toHaveBeenCalledOnce();
  });
});
