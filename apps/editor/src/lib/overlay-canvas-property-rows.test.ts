import { describe, expect, it } from "vitest";
import { createActor, identitySerializedTransform, type SerializedActor, type SerializedComponent } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import { overlayLaidOut } from "./overlay-laid-out";
import { CANVAS_POINT_STATUS, overlayCanvasPropertyRows } from "./overlay-canvas-property-rows";

const component = (id: string, classId: string): SerializedComponent => ({ id, classId, properties: {}, parentId: null, transform: identitySerializedTransform() });
/** A 2D Panel `scale` × 100 px across at `position`, on a 400 × 300 px canvas. */
const panel = (id: string, position: [number, number], scale: [number, number], extra: Partial<SerializedActor> = {}): SerializedActor => ({
  ...createActor(id, id, { classId: "SceneLayerActor", components: [component(`${id}-panel`, "2DPanelComponent")] }),
  transform: { position: [...position, 0], rotation: [0, 0, 0, 1], scale: [...scale, 1] }, ...extra,
});
const design = { width: 400, height: 300, center: [0, 0] as const };

/** The Canvas rows of `selected` in a document of `actors`, and the document each edit writes. */
function harness(actors: SerializedActor[], selected: string[]) {
  let doc = actors;
  const byId = (id: string) => doc.find((actor) => actor.id === id);
  const rows = () => overlayCanvasPropertyRows(selected.map((id) => byId(id)!), byId,
    { design, rootAnchor: "center", laidOut: overlayLaidOut(doc, {}) }, (update) => { doc = doc.map(update); });
  const row = <K extends PropertyRow["kind"]>(id: string, kind: K) => {
    const found = rows().find((entry) => entry.id === id);
    if (found?.kind !== kind) throw new Error(`expected ${kind} row ${id}`);
    return found as Extract<PropertyRow, { kind: K }>;
  };
  return { rows, row, actor: (id: string) => byId(id)!, ids: () => rows().map((entry) => entry.id) };
}

describe("Canvas rows", () => {
  it("shows Canvas rows only for actors that sit directly on the layer", () => {
    const { ids } = harness([panel("parent", [0, 0], [2, 2]), panel("child", [0, 0], [1, 1], { parentId: "parent" })], ["child"]);
    expect(ids()).toEqual([]);
    expect(harness([panel("parent", [0, 0], [2, 2])], ["parent"]).ids()).toEqual([
      "actor-canvas-anchors", "actor-canvas-anchor-min", "actor-canvas-anchor-max", "actor-canvas-offset-x", "actor-canvas-offset-y", "actor-canvas-alignment",
    ]);
  });

  it("picks a preset as anchors and keeps the element where it is on the canvas", () => {
    const { row, actor } = harness([panel("badge", [130, -105], [1, 0.5])], ["badge"]);
    // Unanchored: the Root Anchor (Center).
    expect(row("actor-canvas-anchors", "anchor-grid").value).toBe("center");
    expect(row("actor-canvas-anchors", "anchor-grid")).toMatchObject({ inherits: true, overridden: false });
    row("actor-canvas-anchors", "anchor-grid").onChange("bottomRight");
    expect(actor("badge").canvasSlot).toEqual({ anchorMinX: 1, anchorMinY: 1, anchorMaxX: 1, anchorMaxY: 1 });
    expect(actor("badge").transform.position).toEqual([130, -105, 0]);
    expect(row("actor-canvas-anchors", "anchor-grid").value).toBe("bottomRight");
    // Its centre (its Alignment point) is 70 px left of and 45 px above the corner.
    expect(row("actor-canvas-offset-x", "number").value).toBeCloseTo(-70);
    expect(row("actor-canvas-offset-y", "number").value).toBeCloseTo(-45);
    // Reset: it follows the Root Anchor again, where it is.
    expect(row("actor-canvas-anchors", "anchor-grid").overridden).toBe(true);
    row("actor-canvas-anchors", "anchor-grid").onReset!();
    expect(actor("badge").canvasSlot).toBeUndefined();
    expect(actor("badge").transform.position).toEqual([130, -105, 0]);
  });

  it("writes the design Position from an Offset, and the size from a stretch's inset", () => {
    const { row, actor, ids } = harness([panel("bar", [0, 110], [3.6, 0.4], { canvasSlot: { anchorMinX: 0, anchorMinY: 0, anchorMaxX: 1, anchorMaxY: 0 } })], ["bar"]);
    expect(ids()).toContain("actor-canvas-offset-left");
    expect(row("actor-canvas-offset-left", "number").value).toBeCloseTo(20);
    expect(row("actor-canvas-offset-right", "number").value).toBeCloseTo(20);
    // Pull the left edge to 50 px from the canvas's left: the right edge stays, so it is 30 px narrower.
    row("actor-canvas-offset-left", "number").onChange(50);
    expect(actor("bar").transform.scale[0]).toBeCloseTo(3.3);
    expect(actor("bar").transform.position[0]).toBeCloseTo(15);
    // Its top is 20 px below the canvas's top edge; move it to 10 px at its own height.
    expect(row("actor-canvas-offset-y", "number").value).toBeCloseTo(40);
    row("actor-canvas-offset-y", "number").onChange(30);
    expect(actor("bar").transform.position[1]).toBeCloseTo(120);
    expect(actor("bar").transform.scale[1]).toBeCloseTo(0.4);
  });

  it("moves an element that takes its content's size by its Offsets without touching its scale", () => {
    const text: SerializedComponent = { ...component("label", "2DTextComponent"), parentId: "box", properties: { text: "Jump" } };
    const box: SerializedComponent = { ...component("box", "2DVerticalBoxComponent"), properties: { widthMode: "content", heightMode: "content" } };
    const hud: SerializedActor = { ...createActor("hud", "hud", { classId: "SceneLayerActor", components: [box, text] }),
      canvasSlot: { anchorMinX: 1, anchorMinY: 1, anchorMaxX: 1, anchorMaxY: 1 } };
    const { row, actor } = harness([hud], ["hud"]);
    row("actor-canvas-offset-x", "number").onChange(-60);
    row("actor-canvas-offset-y", "number").onChange(-40);
    expect(actor("hud").transform.position).toEqual([140, -110, 0]);
    expect(actor("hud").transform.scale).toEqual([1, 1, 1]);
  });

  it("keeps an element in place when its Alignment changes, its Position moving to the new point", () => {
    const { row, actor } = harness([panel("card", [50, 50], [2, 1])], ["card"]);
    row("actor-canvas-alignment", "vector3").onChange([0, 0, 0]);
    expect(actor("card").canvasSlot).toEqual({ alignmentX: 0, alignmentY: 0 });
    // Its top-left corner.
    expect(actor("card").transform.position.slice(0, 2).map((value) => Math.round(value * 1e6) / 1e6)).toEqual([-50, 100]);
  });

  it("edits every selected element by its own values, and resets anchors to the Root Anchor", () => {
    const { row, actor } = harness([panel("a", [100, 100], [1, 1]), panel("b", [-150, -100], [1, 1], { canvasSlot: { anchorMinX: 0, anchorMinY: 1, anchorMaxX: 0, anchorMaxY: 1 } })], ["a", "b"]);
    expect(row("actor-canvas-anchors", "anchor-grid").mixed).toBe(true);
    // Their offsets differ by kind of anchor: both are point anchors, so Offset X shows Mixed Values.
    expect(row("actor-canvas-offset-x", "number").mixed).toBe(true);
    row("actor-canvas-anchor-min", "vector3").onAxisChange!(0, 0.25);
    expect(actor("a").canvasSlot).toEqual({ anchorMinX: 0.25, anchorMinY: 0.5, anchorMaxX: 0.5, anchorMaxY: 0.5 });
    expect(actor("b").canvasSlot).toEqual({ anchorMinX: 0.25, anchorMinY: 1, anchorMaxX: 0.25, anchorMaxY: 1 });
    const max = row("actor-canvas-anchor-max", "vector3");
    max.onChange(max.defaultValue!);
    row("actor-canvas-anchor-min", "vector3").onChange([0.5, 0.5, 0]);
    expect(actor("a").canvasSlot).toBeUndefined();
  });

  it("says a stretch cannot size a Sprite, which shows no Offsets or Alignment", () => {
    const sprite: SerializedActor = { ...createActor("logo", "Logo", { classId: "SceneLayerActor", components: [component("logo-sprite", "SpriteComponent")] }),
      canvasSlot: { anchorMinX: 0, anchorMinY: 0, anchorMaxX: 1, anchorMaxY: 0 } };
    const { row, ids } = harness([sprite], ["logo"]);
    expect(row("actor-canvas-anchors", "anchor-grid").status).toBe(CANVAS_POINT_STATUS);
    expect(ids()).toEqual(["actor-canvas-anchors", "actor-canvas-anchor-min", "actor-canvas-anchor-max"]);
  });
});
