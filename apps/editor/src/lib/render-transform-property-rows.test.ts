import { describe, expect, it } from "vitest";
import { createActor, renderTransformOf, type SerializedActor, type SerializedComponent } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import { componentPropertyRows, type ComponentPropertyContext } from "./component-property-rows";
import { actorRenderTransformPropertyRows, componentRenderTransformPropertyRows } from "./render-transform-property-rows";

const context: ComponentPropertyContext = { sortingLayers: ["Default"], collisionLayers: ["Default"], assetLabel: () => undefined, physicsWorld: "2d", onPickAsset: () => {} };
const row = <K extends PropertyRow["kind"]>(rows: PropertyRow[], id: string, kind: K) => {
  const found = rows.find((entry) => entry.id === id);
  if (found?.kind !== kind) throw new Error(`expected a ${kind} row ${id}`);
  return found as Extract<PropertyRow, { kind: K }>;
};

function selection(...actors: SerializedActor[]) {
  let current = actors;
  const update = (change: (actor: SerializedActor) => SerializedActor) => { current = current.map(change); };
  return { update, get: () => current };
}

describe("Render Transform rows", () => {
  it("lists Translation, Rotation, Scale, Shear and Pivot at their defaults and stores nothing until one changes", () => {
    const doc = selection(createActor("a", "A", { classId: "SceneLayerActor" }));
    const rows = actorRenderTransformPropertyRows(doc.get(), doc.update);
    expect(rows.map((entry) => [entry.label, "value" in entry ? entry.value : null])).toEqual([
      ["Translation", [0, 0, 0]], ["Rotation", 0], ["Scale", [1, 1, 0]], ["Shear", [0, 0, 0]], ["Pivot", [0.5, 0.5, 0]],
    ]);
    row(rows, "actor-render-rotation", "number").onChange(15);
    expect(doc.get()[0]!.renderTransform).toEqual(renderTransformOf({ rotation: 15 }));
    // Reset to the default removes the block again.
    row(actorRenderTransformPropertyRows(doc.get(), doc.update), "actor-render-rotation", "number").onChange(0);
    expect("renderTransform" in doc.get()[0]!).toBe(false);
  });

  it("shows a mixed selection's axes as mixed and edits one axis of each actor from its own value", () => {
    const doc = selection(
      createActor("a", "A", { classId: "SceneLayerActor", renderTransform: renderTransformOf({ translation: [1, 2] }) }),
      createActor("b", "B", { classId: "SceneLayerActor", renderTransform: renderTransformOf({ translation: [3, 2] }) }),
    );
    const translation = row(actorRenderTransformPropertyRows(doc.get(), doc.update), "actor-render-translation", "vector3");
    expect(translation).toMatchObject({ mixed: true, mixedAxes: [true, false] });
    translation.onAxisChange!(1, 5);
    expect(doc.get().map((actor) => actor.renderTransform?.translation)).toEqual([[1, 5], [3, 5]]);
    translation.onItemValuesChange!([[0, 5, 0], [4, 5, 0]]);
    expect(doc.get().map((actor) => actor.renderTransform?.translation)).toEqual([[0, 5], [4, 5]]);
  });

  it("gives a 2D component its own Render Transform rows, kept out of its card's property rows, layout boxes included", () => {
    const writes: Array<[string, unknown]> = [];
    const panel: SerializedComponent = { id: "panel", classId: "2DPanelComponent", properties: { renderTransform: renderTransformOf({ shear: [10, 0] }) } };
    const rows = componentRenderTransformPropertyRows("actor", panel, (property, value) => writes.push([property, value]));
    expect(rows.map((entry) => entry.label)).toEqual(["Translation", "Rotation", "Scale", "Shear", "Pivot"]);
    expect(row(rows, "actor-panel-render-shear", "vector3").value).toEqual([10, 0, 0]);
    row(rows, "actor-panel-render-pivot", "vector3").onChange([0, 0, 0]);
    expect(writes).toEqual([["renderTransform", renderTransformOf({ shear: [10, 0], pivot: [0, 0] })]]);
    // The card's own rows never list the raw property or these rows.
    const own = componentPropertyRows("actor", panel, () => {}, context).map((entry) => entry.id);
    expect(own.filter((id) => /render/i.test(id))).toEqual([]);
    // A layout box turns what it holds: it has the same rows, written to its own property.
    const boxWrites: Array<[string, unknown]> = [];
    const box: SerializedComponent = { id: "box", classId: "2DVerticalBoxComponent", properties: {} };
    const boxRows = componentRenderTransformPropertyRows("actor", box, (property, value) => boxWrites.push([property, value]));
    expect(boxRows.map((entry) => entry.label)).toEqual(["Translation", "Rotation", "Scale", "Shear", "Pivot"]);
    row(boxRows, "actor-box-render-rotation", "number").onChange(30);
    expect(boxWrites).toEqual([["renderTransform", renderTransformOf({ rotation: 30 })]]);
    expect(componentPropertyRows("actor", box, () => {}, context).map((entry) => entry.id).filter((id) => /render/i.test(id))).toEqual([]);
    // Parts that hold nothing and helpers have none.
    for (const classId of ["2DSpacerComponent", "2DMaskComponent", "2DFocusTargetComponent"]) {
      expect(componentRenderTransformPropertyRows("actor", { id: "part", classId, properties: {} }, () => {})).toEqual([]);
    }
  });
});
