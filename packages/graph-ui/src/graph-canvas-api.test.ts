import { describe, expect, it, vi } from "vitest";
import { createGraphCanvasDropApi } from "./graph-canvas-api";

describe("createGraphCanvasDropApi", () => {
  it("maps client points inside the element and converts to flow space", () => {
    const element = document.createElement("div");
    element.getBoundingClientRect = () =>
      ({
        left: 40,
        top: 80,
        right: 240,
        bottom: 280,
        width: 200,
        height: 200,
        x: 40,
        y: 80,
        toJSON() {
          return {};
        },
      }) as DOMRect;
    const clientToFlow = vi.fn((point: { x: number; y: number }) => ({
      x: point.x - 40,
      y: point.y - 80,
    }));
    const api = createGraphCanvasDropApi(element, clientToFlow);
    expect(api.containsClientPoint(40, 80)).toBe(true);
    expect(api.containsClientPoint(240, 280)).toBe(true);
    expect(api.containsClientPoint(39, 80)).toBe(false);
    expect(api.clientToFlow(90, 140)).toEqual({ x: 50, y: 60 });
  });

  it("refuses points over chrome drawn on the canvas, such as the toolbar", () => {
    const element = document.createElement("div");
    element.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300 }) as DOMRect;
    const toolbar = document.createElement("div");
    toolbar.setAttribute("data-graph-overlay", "");
    toolbar.getBoundingClientRect = () =>
      ({ left: 150, top: 8, right: 250, bottom: 40, width: 100, height: 32 }) as DOMRect;
    element.appendChild(toolbar);
    const api = createGraphCanvasDropApi(element, (point) => point);
    expect(api.containsClientPoint(200, 20)).toBe(false);
    expect(api.containsClientPoint(200, 60)).toBe(true);
  });

  it("returns a no-op api when the element is missing", () => {
    const api = createGraphCanvasDropApi(null, () => ({ x: 0, y: 0 }));
    expect(api.containsClientPoint(10, 10)).toBe(false);
    expect(api.clientToFlow(10, 10)).toEqual({ x: 0, y: 0 });
  });

  describe("freeViewPosition", () => {
    // A 400x300 canvas at client (100, 50), panned to flow (1000, 2000) and zoomed to 2x.
    const canvas = () => {
      const element = document.createElement("div");
      element.getBoundingClientRect = () =>
        ({ left: 100, top: 50, right: 500, bottom: 350, width: 400, height: 300 }) as DOMRect;
      return element;
    };
    const toFlow = (point: { x: number; y: number }) => ({ x: 1000 + (point.x - 100) / 2, y: 2000 + (point.y - 50) / 2 });
    const size = { width: 100, height: 60 };
    const node = (id: string, x: number, y: number) => ({ id, position: { x, y }, measured: { width: 100, height: 60 } });

    it("centres the node on the visible part of a panned, zoomed canvas", () => {
      const api = createGraphCanvasDropApi(canvas(), toFlow);
      // View centre: client (300, 200) is flow (1100, 2075); the node's top-left sits half its size before it.
      expect(api.freeViewPosition(size)).toEqual({ x: 1050, y: 2045 });
    });

    it("steps to the nearest free slot, below first, when the centre is taken", () => {
      const api = createGraphCanvasDropApi(canvas(), toFlow, () => [node("a", 1050, 2045)]);
      // One footprint plus the 24 gap down.
      expect(api.freeViewPosition(size)).toEqual({ x: 1050, y: 2129 });
    });

    it("gives consecutive spawns positions that do not overlap", () => {
      const nodes: Array<ReturnType<typeof node>> = [];
      const api = createGraphCanvasDropApi(canvas(), toFlow, () => nodes);
      const first = api.freeViewPosition(size)!;
      nodes.push(node("first", first.x, first.y));
      const second = api.freeViewPosition(size)!;
      const overlaps = Math.abs(first.x - second.x) < size.width && Math.abs(first.y - second.y) < size.height;
      expect(overlaps).toBe(false);
    });

    it("is null while the canvas has no size", () => {
      const element = document.createElement("div");
      element.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }) as DOMRect;
      expect(createGraphCanvasDropApi(element, toFlow).freeViewPosition(size)).toBeNull();
      expect(createGraphCanvasDropApi(null, toFlow).freeViewPosition(size)).toBeNull();
    });
  });
});
