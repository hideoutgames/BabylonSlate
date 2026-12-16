import { afterEach, describe, expect, it } from "vitest";
import { measureConnectGeometry } from "./graph-connect-geometry";

afterEach(() => {
  document.body.replaceChildren();
});

function place(element: HTMLElement, box: { left: number; top: number; width: number; height: number }) {
  Object.defineProperty(element, "getBoundingClientRect", {
    configurable: true,
    value: () => ({ x: box.left, y: box.top, left: box.left, top: box.top, right: box.left + box.width, bottom: box.top + box.height, width: box.width, height: box.height, toJSON: () => ({}) }),
  });
  document.body.append(element);
}

function handle(nodeId: string, pinId: string, x: number, y: number) {
  const element = document.createElement("div");
  element.className = "react-flow__handle";
  element.dataset.nodeid = nodeId;
  element.dataset.handleid = pinId;
  place(element, { left: x - 10, top: y - 10, width: 20, height: 20 });
}

function node(id: string, box: { left: number; top: number; width: number; height: number }) {
  const element = document.createElement("div");
  element.className = "react-flow__node";
  element.dataset.id = id;
  place(element, box);
}

describe("measureConnectGeometry", () => {
  it("finds the measured pins within the radius, across grid cells, and no others", () => {
    handle("a", "in", 100, 100);
    handle("b", "in", 250, 100); // another cell
    handle("c", "in", 100, 400);
    handle("d", "in", 120, 100); // not among the refs
    const geometry = measureConnectGeometry(document, [
      { nodeId: "a", pinId: "in" },
      { nodeId: "b", pinId: "in" },
      { nodeId: "c", pinId: "in" },
    ]);
    const ids = (pins: Array<{ nodeId: string }>) => pins.map((pin) => pin.nodeId).sort();
    expect(ids(geometry.pinsNear({ x: 175, y: 100 }, 80))).toEqual(["a", "b"]);
    expect(ids(geometry.pinsNear({ x: 175, y: 100 }, 70))).toEqual([]);
    expect(geometry.pinsNear({ x: 100, y: 330 }, 70)).toEqual([{ nodeId: "c", pinId: "in", x: 100, y: 400 }]);
  });

  it("keeps the first handle of a pin, as the release's lookup does", () => {
    handle("a", "in", 100, 100);
    handle("a", "in", 900, 900);
    const geometry = measureConnectGeometry(document, [{ nodeId: "a", pinId: "in" }]);
    expect(geometry.pinsNear({ x: 900, y: 900 }, 50)).toEqual([]);
    expect(geometry.pinsNear({ x: 100, y: 100 }, 1)).toHaveLength(1);
  });

  it("names the topmost node under a point, edges included, and none off every node", () => {
    node("under", { left: 0, top: 0, width: 400, height: 300 });
    node("over", { left: 200, top: 100, width: 400, height: 300 });
    const geometry = measureConnectGeometry(document, []);
    expect(geometry.nodeIdAt({ x: 100, y: 50 })).toBe("under");
    expect(geometry.nodeIdAt({ x: 300, y: 200 })).toBe("over");
    expect(geometry.nodeIdAt({ x: 600, y: 400 })).toBe("over");
    expect(geometry.nodeIdAt({ x: 700, y: 50 })).toBeNull();
  });

  it("finds a node larger than the grid holds per box", () => {
    node("huge", { left: -5000, top: -5000, width: 10000, height: 10000 });
    const geometry = measureConnectGeometry(document, []);
    expect(geometry.nodeIdAt({ x: 4000, y: -4000 })).toBe("huge");
  });

  it("moves everything it measured by the shift", () => {
    handle("a", "in", 100, 100);
    node("n", { left: 0, top: 0, width: 50, height: 50 });
    const geometry = measureConnectGeometry(document, [{ nodeId: "a", pinId: "in" }]);
    const shift = { x: 300, y: -20 };
    expect(geometry.pinsNear({ x: 400, y: 80 }, 1, shift)).toEqual([{ nodeId: "a", pinId: "in", x: 400, y: 80 }]);
    expect(geometry.pinsNear({ x: 100, y: 100 }, 1, shift)).toEqual([]);
    expect(geometry.nodeIdAt({ x: 310, y: 0 }, shift)).toBe("n");
    expect(geometry.nodeIdAt({ x: 10, y: 10 }, shift)).toBeNull();
  });
});
