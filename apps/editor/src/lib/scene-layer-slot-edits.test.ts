import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, overlaySlotSchema, resolveOverlaySlot, type SerializedActor } from "@haptic/core";
import { applyOutlinerDropMoves } from "./outliner-drop";
import { duplicateSceneActors } from "./place-actors";
import { copySceneActors, pasteSceneActors } from "./scene-actor-clipboard";

/** A layer holding a column and a panel; the column's button stores a Fill Size, a right slot Padding and its blocks. */
function layer() {
  // The outliner edits a Scene Layer's actors as it edits a Scene's.
  const scene = createDefaultScene();
  scene.actors = [
    createActor("column", "Column", { classId: "SceneLayerActor", components: [{ id: "box", classId: "2DVerticalBoxComponent", properties: {} }] }),
    createActor("panel", "Panel", { classId: "SceneLayerActor", components: [{ id: "surface", classId: "2DPanelComponent", properties: {} }] }),
    createActor("button", "Button", {
      classId: "SceneLayerActor", parentId: "column",
      layoutSlot: { size: "fill", paddingRight: 25 },
      layoutContainer: { paddingLeft: 10, sizeToContent: true },
      layoutSize: { minWidth: 1, maxHeight: 2 },
      components: [{ id: "surface", classId: "2DPanelComponent", properties: {} }],
    }),
    createActor("label", "Label", { classId: "SceneLayerActor", parentId: "button", components: [{ id: "text", classId: "2DTextComponent", properties: {} }] }),
  ];
  return scene;
}
const blocks = (actor: SerializedActor) => ({ layoutSlot: actor.layoutSlot, layoutContainer: actor.layoutContainer, layoutSize: actor.layoutSize });

describe("Scene Layer slot blocks through edits", () => {
  it("keep only the fields an element stored when it moves to another parent, which supplies the rest", () => {
    const scene = layer();
    const moved = applyOutlinerDropMoves(scene, [{ kind: "actor", id: "button", parentId: "panel", folderId: null }]);
    const button = moved.actors.find((actor) => actor.id === "button")!;
    expect(blocks(button)).toEqual(blocks(scene.actors[2]!));
    // A panel's one cell is filled by what it holds; Size only applies in a stack, so the stored Fill waits unused.
    const slot = resolveOverlaySlot(button.layoutSlot, overlaySlotSchema(moved.actors.find((actor) => actor.id === "panel")!));
    expect(slot).toMatchObject({ horizontalAlignment: "fill", verticalAlignment: "fill", paddingRight: 25, size: "auto" });
    const back = resolveOverlaySlot(button.layoutSlot, overlaySlotSchema(scene.actors[0]!));
    expect(back).toMatchObject({ horizontalAlignment: "fill", verticalAlignment: "fill", paddingRight: 25, size: "fill" });
  });

  it("put actors dropped into a grid in its next free cells, in drop order, and keep a stack child's slot", () => {
    const scene = layer();
    scene.actors.push(
      createActor("grid", "Grid", { classId: "SceneLayerActor", components: [{ id: "box", classId: "2DUniformGridComponent", properties: {} }] }),
      createActor("first", "First", { classId: "SceneLayerActor", parentId: "grid", components: [] }),
      createActor("loose", "Loose", { classId: "SceneLayerActor", layoutSlot: { paddingTop: 50, row: 4 }, components: [] }),
    );
    const moved = applyOutlinerDropMoves(scene, [
      { kind: "actor", id: "loose", parentId: "grid", folderId: null },
      { kind: "actor", id: "button", parentId: "grid", folderId: null },
    ]);
    const slot = (id: string) => moved.actors.find((actor) => actor.id === id)!.layoutSlot;
    // "first" holds 0, 0: the grid grows to a square, so the next cells are 0, 1 then 1, 0.
    expect(slot("loose")).toEqual({ paddingTop: 50, column: 1 });
    expect(slot("button")).toEqual({ ...scene.actors[2]!.layoutSlot, row: 1 });
    expect(slot("first")).toBeUndefined();
    const restacked = applyOutlinerDropMoves(moved, [{ kind: "actor", id: "loose", parentId: "column", folderId: null }]);
    expect(restacked.actors.find((actor) => actor.id === "loose")!.layoutSlot).toEqual({ paddingTop: 50, column: 1 });
  });

  it("are kept by Duplicate and by Copy and Paste", () => {
    const scene = layer();
    const [duplicate] = duplicateSceneActors(scene, ["button"]);
    expect(blocks(duplicate!)).toEqual(blocks(scene.actors[2]!));
    expect(duplicate!.parentId).toBe("column");
    const pasted = pasteSceneActors(scene, copySceneActors(scene, ["column"]));
    const button = pasted.find((actor) => actor.name.startsWith("Button"))!;
    expect(blocks(button)).toEqual(blocks(scene.actors[2]!));
    // Its copied parent is the copied column, so it is slotted there as before.
    expect(button.parentId).toBe(pasted.find((actor) => actor.name.startsWith("Column"))!.id);
  });
});
