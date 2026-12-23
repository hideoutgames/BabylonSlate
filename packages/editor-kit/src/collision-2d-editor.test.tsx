import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { COLLISION_2D_SHAPE_LIMIT, type Collision2D } from "@haptic/assets";
import { Collision2DOverlay, Collision2DShapeList } from "./collision-2d-editor";
import { useCollision2DSelection } from "./collision-2d-selection";
import { dispatchPointerEvent, stubPointerCapture } from "./test-support/pointer-events";

beforeAll(() => stubPointerCapture());
afterEach(cleanup);

const isDisabled = (element: Element) =>
  element.hasAttribute("disabled") || element.getAttribute("aria-disabled") === "true" || element.hasAttribute("data-disabled");

/** The overlay and list over one shared list, as a host's Preview and Inspector are; edits land in `changes`. */
function Harness({ initial, pixels, changes, readOnly }: {
  initial: Collision2D;
  pixels?: { width: number; height: number };
  changes: Array<{ next: Collision2D; mergeKey?: string }>;
  readOnly?: boolean;
}) {
  const [shapes, setShapes] = useState(initial);
  const [selected, select] = useCollision2DSelection(`test:${JSON.stringify(initial)}`);
  const onChange = readOnly ? undefined : (next: Collision2D, mergeKey?: string) => { changes.push({ next, mergeKey }); setShapes(next); };
  return (
    <>
      <div style={{ position: "relative" }}>
        <Collision2DOverlay shapes={shapes} selected={selected} onSelect={select} onChange={onChange} pixels={pixels} data-testid="overlay" />
      </div>
      <Collision2DShapeList shapes={shapes} selected={selected} onSelect={select} onChange={onChange} pixels={pixels} data-testid="list" />
    </>
  );
}

/** The overlay host as a 100 × 100 px box at the origin, so client pixels are hundredths of the host. */
function sizeHost() {
  vi.spyOn(screen.getByTestId("overlay"), "getBoundingClientRect").mockReturnValue({
    left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100, x: 0, y: 0, toJSON: () => ({}),
  });
}

function drag(target: Element, from: [number, number], to: [number, number]) {
  act(() => dispatchPointerEvent(target, "pointerdown", { pointerType: "mouse", clientX: from[0], clientY: from[1] }));
  act(() => dispatchPointerEvent(target, "pointermove", { pointerType: "mouse", clientX: to[0], clientY: to[1] }));
  act(() => dispatchPointerEvent(target, "pointerup", { pointerType: "mouse", clientX: to[0], clientY: to[1] }));
}

describe("Collision2DOverlay", () => {
  it("selects a shape from the overlay or the list and resizes a box from a handle, snapped to whole pixels", () => {
    const changes: Array<{ next: Collision2D; mergeKey?: string }> = [];
    render(<Harness initial={[{ kind: "box", x: 0.25, y: 0.25, width: 0.5, height: 0.5, blocks: "physicsAndLight" }]} pixels={{ width: 20, height: 20 }} changes={changes} />);
    sizeHost();
    expect(screen.queryByTestId("overlay-handle-e")).toBeNull();
    act(() => dispatchPointerEvent(screen.getByTestId("overlay-shape-0"), "pointerdown", { pointerType: "mouse", clientX: 50, clientY: 50 }));
    act(() => dispatchPointerEvent(screen.getByTestId("overlay-shape-0"), "pointerup", { pointerType: "mouse", clientX: 50, clientY: 50 }));
    expect(screen.getByTestId("list-row-0").getAttribute("aria-selected")).toBe("true");
    // Selecting without moving edits nothing.
    expect(changes).toEqual([]);
    // East edge from 75 to 93 px: 0.93 of the host snaps to 19 of 20 pixels.
    drag(screen.getByTestId("overlay-handle-e"), [75, 50], [93, 50]);
    // One write, so one undo step.
    expect(changes).toEqual([{ next: [{ kind: "box", x: 0.25, y: 0.25, width: 0.7, height: 0.5, blocks: "physicsAndLight" }] }]);
  });

  it("moves, adds and removes polygon points, and drags a circle's radius", () => {
    const changes: Array<{ next: Collision2D; mergeKey?: string }> = [];
    render(<Harness changes={changes} initial={[
      { kind: "polygon", points: [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.2 }, { x: 0.5, y: 0.8 }], blocks: "light" },
      { kind: "circle", x: 0.5, y: 0.5, radius: 0.1, blocks: "physics" },
    ]} />);
    sizeHost();
    fireEvent.click(screen.getByTestId("list-row-0"));
    drag(screen.getByTestId("overlay-point-2"), [50, 80], [50, 90]);
    expect(changes.at(-1)!.next[0]).toMatchObject({ points: [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.2 }, { x: 0.5, y: 0.9 }] });
    // The handle on the first edge inserts a point at its middle and drags it.
    drag(screen.getByTestId("overlay-add-point-0"), [50, 20], [50, 5]);
    expect(changes.at(-1)!.next[0]).toMatchObject({ points: [{ x: 0.2, y: 0.2 }, { x: 0.5, y: 0.05 }, { x: 0.8, y: 0.2 }, { x: 0.5, y: 0.9 }] });
    fireEvent.doubleClick(screen.getByTestId("overlay-point-1"));
    expect(changes.at(-1)!.next[0]).toMatchObject({ points: [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.2 }, { x: 0.5, y: 0.9 }] });
    // A triangle keeps its three points.
    const count = changes.length;
    fireEvent.keyDown(screen.getByTestId("overlay-point-0"), { key: "Delete" });
    expect(changes).toHaveLength(count);

    fireEvent.click(screen.getByTestId("list-row-1"));
    drag(screen.getByTestId("overlay-handle-radius"), [60, 50], [80, 50]);
    expect(changes.at(-1)!.next[1]).toMatchObject({ kind: "circle", x: 0.5, y: 0.5 });
    expect((changes.at(-1)!.next[1] as { radius: number }).radius).toBeCloseTo(0.3);
  });

  it("follows only the finger that pressed, from where it pressed, and keeps a click's jitter a click", () => {
    const changes: Array<{ next: Collision2D; mergeKey?: string }> = [];
    render(<Harness changes={changes} initial={[{ kind: "polygon", points: [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.2 }, { x: 0.5, y: 0.8 }], blocks: "light" }]} />);
    sizeHost();
    fireEvent.click(screen.getByTestId("list-row-0"));
    const point = screen.getByTestId("overlay-point-2");
    const send = (type: "pointerdown" | "pointermove" | "pointerup", pointerId: number, x: number, y: number, init = {}) =>
      act(() => dispatchPointerEvent(point, type, { pointerId, isPrimary: pointerId === 1, clientX: x, clientY: y, ...init }));
    // A finger's roll, and a right-click dragged away, edit nothing.
    send("pointerdown", 1, 50, 80);
    send("pointermove", 1, 53, 82);
    send("pointerup", 1, 53, 82);
    send("pointerdown", 1, 50, 80, { pointerType: "mouse", button: 2 });
    send("pointermove", 1, 90, 90, { pointerType: "mouse" });
    send("pointerup", 1, 90, 90, { pointerType: "mouse", button: 2 });
    expect(changes).toEqual([]);
    // Pressed 4 px beside the point: it moves as far as the finger, without jumping under it. A second finger moves and ends nothing.
    send("pointerdown", 1, 54, 80);
    send("pointerdown", 2, 10, 10);
    send("pointermove", 2, 12, 40);
    send("pointerup", 2, 12, 40);
    expect(changes).toEqual([]);
    send("pointermove", 1, 54, 90);
    send("pointerup", 1, 54, 90);
    const moved = (changes.at(-1)!.next[0] as { points: Array<{ x: number; y: number }> }).points[2]!;
    expect([moved.x, moved.y].map((value) => Number(value.toFixed(4)))).toEqual([0.5, 0.9]);
  });

  it("draws a drag as it moves, writes it once as the press ends, and writes nothing when the platform cancels it", () => {
    const changes: Array<{ next: Collision2D; mergeKey?: string }> = [];
    const initial: Collision2D = [{ kind: "box", x: 0.25, y: 0.25, width: 0.5, height: 0.5, blocks: "physicsAndLight" },
      { kind: "chain", points: [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }], loop: false, blocks: "physics" }];
    render(<Harness changes={changes} initial={initial} />);
    sizeHost();
    fireEvent.click(screen.getByTestId("list-row-0"));
    const box = screen.getByTestId("overlay-shape-0");
    act(() => dispatchPointerEvent(box, "pointerdown", { clientX: 50, clientY: 50 }));
    act(() => dispatchPointerEvent(box, "pointermove", { clientX: 60, clientY: 50 }));
    expect(Number(box.getAttribute("x"))).toBeCloseTo(0.35);
    act(() => dispatchPointerEvent(box, "pointercancel", { clientX: 0, clientY: 0 }));
    expect(box.getAttribute("x")).toBe("0.25");

    fireEvent.click(screen.getByTestId("list-row-1"));
    const add = () => screen.getByTestId("overlay-add-point-0");
    act(() => dispatchPointerEvent(add(), "pointerdown", { clientX: 50, clientY: 50 }));
    expect(screen.getByTestId("overlay-point-2")).toBeTruthy();
    act(() => dispatchPointerEvent(screen.getByTestId("overlay"), "pointercancel", {}));
    expect(screen.queryByTestId("overlay-point-2")).toBeNull();
    expect(changes).toEqual([]);

    // A press on Add Point that never moves still adds it.
    act(() => dispatchPointerEvent(add(), "pointerdown", { clientX: 50, clientY: 50 }));
    act(() => dispatchPointerEvent(screen.getByTestId("overlay"), "pointerup", { clientX: 50, clientY: 50 }));
    expect(changes).toHaveLength(1);
    expect(changes[0]!.next[1]).toMatchObject({ points: [{ x: 0.1 }, { x: 0.5 }, { x: 0.9 }] });
  });

  it("writes nothing over shapes that an undo changed during the drag", () => {
    const changes: Array<{ next: Collision2D; mergeKey?: string }> = [];
    const [removed, dragged]: Collision2D = [{ kind: "circle", x: 0.1, y: 0.1, radius: 0.05, blocks: "light" }, { kind: "box", x: 0.25, y: 0.25, width: 0.5, height: 0.5, blocks: "physics" }];
    const overlay = (shapes: Collision2D) => <Collision2DOverlay shapes={shapes} selected={0} onSelect={() => {}} onChange={(next) => changes.push({ next })} data-testid="overlay" />;
    const { rerender } = render(overlay([dragged!]));
    sizeHost();
    act(() => dispatchPointerEvent(screen.getByTestId("overlay-shape-0"), "pointerdown", { clientX: 50, clientY: 50 }));
    act(() => dispatchPointerEvent(screen.getByTestId("overlay"), "pointermove", { clientX: 60, clientY: 50 }));
    rerender(overlay([removed!, dragged!]));
    act(() => dispatchPointerEvent(screen.getByTestId("overlay"), "pointerup", { clientX: 60, clientY: 50 }));
    expect(changes).toEqual([]);
  });

  it("keeps a pen's drag when a finger lands, and starts over for a new finger after one whose end was never heard", () => {
    const changes: Array<{ next: Collision2D; mergeKey?: string }> = [];
    render(<Harness changes={changes} initial={[{ kind: "box", x: 0.25, y: 0.25, width: 0.5, height: 0.5, blocks: "physics" }]} />);
    sizeHost();
    const box = screen.getByTestId("overlay-shape-0");
    const send = (type: "pointerdown" | "pointermove" | "pointerup", pointerType: "pen" | "touch", pointerId: number, x: number) =>
      act(() => dispatchPointerEvent(box, type, { pointerType, pointerId, isPrimary: true, clientX: x, clientY: 50 }));
    send("pointerdown", "pen", 1, 50);
    send("pointermove", "pen", 1, 60);
    // Each pointer type has a primary of its own.
    send("pointerdown", "touch", 2, 40);
    send("pointermove", "touch", 2, 10);
    send("pointerup", "touch", 2, 10);
    expect(changes).toEqual([]);
    send("pointerup", "pen", 1, 65);
    expect((changes.at(-1)!.next[0] as { x: number }).x).toBeCloseTo(0.4);

    send("pointerdown", "touch", 3, 50);
    send("pointerdown", "touch", 4, 50);
    send("pointermove", "touch", 4, 40);
    send("pointerup", "touch", 4, 40);
    expect((changes.at(-1)!.next[0] as { x: number }).x).toBeCloseTo(0.3);
  });

  it("draws shapes by Blocks and takes no edits read-only", () => {
    const changes: Array<{ next: Collision2D; mergeKey?: string }> = [];
    render(<Harness readOnly changes={changes} initial={[
      { kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "light" },
      { kind: "chain", points: [{ x: 0, y: 1 }, { x: 1, y: 0 }], loop: false, blocks: "physics" },
    ]} />);
    expect(screen.getByTestId("overlay-shape-0").getAttribute("stroke-dasharray")).toBe("4 3");
    expect(screen.getByTestId("overlay-shape-1").getAttribute("fill")).toBe("none");
    expect(screen.getByTestId("overlay").getAttribute("data-read-only")).toBe("true");
    fireEvent.click(screen.getByTestId("list-row-0"));
    expect(screen.queryByTestId("overlay-handle-e")).toBeNull();
    expect(screen.queryByTestId("list-add")).toBeNull();
    expect(screen.queryByTestId("list-row-0-delete")).toBeNull();
    expect(screen.queryByTestId("list-row-0-duplicate")).toBeNull();
    expect(screen.getByTestId("property-list-0-blocks")).toBeTruthy();
  });
});

describe("Collision2DShapeList", () => {
  it("adds a shape of each kind, selects it, edits its Blocks and deletes it", async () => {
    const changes: Array<{ next: Collision2D; mergeKey?: string }> = [];
    render(<Harness initial={[]} changes={changes} pixels={{ width: 20, height: 10 }} />);
    expect(screen.getByTestId("list-empty").textContent).toBe("No Collision");
    fireEvent.click(screen.getByTestId("list-add"));
    fireEvent.click(await screen.findByTestId("list-add-chain"));
    expect(changes.at(-1)!.next).toEqual([{ kind: "chain", points: [{ x: 0.25, y: 0.5 }, { x: 0.75, y: 0.5 }], loop: false, blocks: "physicsAndLight" }]);
    expect(screen.getByTestId("list-row-0").getAttribute("aria-selected")).toBe("true");
    // Two points cannot loop.
    expect(isDisabled(screen.getByTestId("property-list-0-loop"))).toBe(true);

    fireEvent.click(screen.getByTestId("list-add"));
    fireEvent.click(await screen.findByTestId("list-add-box"));
    expect(screen.getByTestId("list-row-1").textContent).toContain("Box 1");
    // Position and Size read pixels of the 20 × 10 host.
    expect((screen.getByTestId("property-list-1-size-w") as HTMLInputElement).value).toContain("10");
    fireEvent.change(screen.getByTestId("property-list-1-size-w"), { target: { value: "4" } });
    expect(changes.at(-1)).toEqual({
      next: [changes.at(-1)!.next[0], { kind: "box", x: 0.25, y: 0.25, width: 0.2, height: 0.5, blocks: "physicsAndLight" }],
      mergeKey: "collision2d:1:size",
    });
    fireEvent.click(screen.getByTestId("list-row-0-delete"));
    expect(changes.at(-1)!.next).toHaveLength(1);
    expect(changes.at(-1)!.next[0]!.kind).toBe("box");
    expect(screen.getByTestId("list-row-0").getAttribute("aria-selected")).toBe("true");
  });

  it("duplicates a shape after itself in the same place, selects the copy and stops at the shape limit", () => {
    const changes: Array<{ next: Collision2D; mergeKey?: string }> = [];
    const circle = { kind: "circle", x: 0.5, y: 0.5, radius: 0.2, blocks: "light" } as const;
    const box = { kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physics" } as const;
    render(<Harness initial={[box, circle]} changes={changes} />);
    fireEvent.click(screen.getByTestId("list-row-0-duplicate"));
    expect(changes.at(-1)!.next).toEqual([box, box, circle]);
    expect(screen.getByTestId("list-row-1").getAttribute("aria-selected")).toBe("true");
    cleanup();

    render(<Harness initial={Array.from({ length: COLLISION_2D_SHAPE_LIMIT }, () => circle)} changes={changes} />);
    expect(isDisabled(screen.getByTestId("list-row-0-duplicate"))).toBe(true);
  });
});
