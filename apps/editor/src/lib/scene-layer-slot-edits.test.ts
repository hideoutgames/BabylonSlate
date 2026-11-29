import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, overlaySlotSchema, resolveOverlaySlot, type SerializedActor } from "@haptic/core";
import { applyOutlinerDropMoves } from "./outliner-drop";
import { duplicateSceneActors } from "./place-actors";
import { copySceneActors, pasteSceneActors } from "./scene-actor-clipboard";

/** A layer holding a column and a panel; the column's button stores a Fill Size, a right margin and its blocks. */
function layer() {
  // The outliner edits a Scene Layer's actors as it edits a Scene's.
  const scene = createDefaultScene();
  scene.actors = [
    createActor("column", "Column", { classId: "SceneLayerActor", components: [{ id: "box", classId: "2DVerticalBoxComponent", properties: {} }] }),
    createActor("panel", "Panel", { classId: "SceneLayerActor", components: [{ id: "surface", classId: "2DPanelComponent", properties: {} }] }),
    createActor("button", "Button", {
      classId: "SceneLayerActor", parentId: "column",
      layoutSlot: { size: "fill", marginRight: 0.25 },
      layoutContainer: { paddingLeft: 0.1, sizeToContent: true },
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
    // A panel's one cell centres what it holds; Size only applies in a stack, so the stored Fill waits unused.
    const slot = resolveOverlaySlot(button.layoutSlot, overlaySlotSchema(moved.actors.find((actor) => actor.id === "panel")!));
    expect(slot).toMatchObject({ horizontalAlignment: "center", verticalAlignment: "center", marginRight: 0.25, size: "auto" });
    const back = resolveOverlaySlot(button.layoutSlot, overlaySlotSchema(scene.actors[0]!));
    expect(back).toMatchObject({ horizontalAlignment: "fill", verticalAlignment: "fill", marginRight: 0.25, size: "fill" });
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
