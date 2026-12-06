import { describe, expect, it } from "vitest";
import { overlayPaintOrder, type OverlayPaintActor } from "./overlay-paint-order";

const actor = (id: string, parentId: string | null, components: OverlayPaintActor["components"] = []): OverlayPaintActor =>
  ({ id, parentId, components });

const ranks = (actors: OverlayPaintActor[]) => {
  const order = overlayPaintOrder(actors);
  return [...order.entries()].sort((a, b) => a[1].rank - b[1].rank).map(([id]) => id);
};

describe("overlayPaintOrder", () => {
  it("paints parents before their children and siblings in authored order", () => {
    // A child listed before its parent still paints after it; siblings keep document order.
    expect(ranks([
      actor("b-child", "b"),
      actor("a", null),
      actor("b", null),
      actor("a-child-2", "a"),
      actor("a-child-1", "a"),
      actor("a-grandchild", "a-child-2"),
    ])).toEqual(["a", "a-child-2", "a-grandchild", "a-child-1", "b", "b-child"]);
  });

  it("orders components depth-first through their attach tree", () => {
    const order = overlayPaintOrder([actor("a", null, [
      { id: "text", parentId: "box" },
      { id: "panel" },
      { id: "box", parentId: null },
      { id: "icon", parentId: "panel" },
    ])]);
    expect(order.get("a")!.components).toEqual(["panel", "icon", "box", "text"]);
  });

  it("treats a missing parent as a root and still paints the members of a parent cycle", () => {
    expect(ranks([
      actor("orphan", "gone"),
      actor("loop-a", "loop-b"),
      actor("loop-b", "loop-a"),
      actor("root", null),
    ])).toEqual(["orphan", "root", "loop-a", "loop-b"]);
  });
});
