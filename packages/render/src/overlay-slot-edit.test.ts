import { describe, expect, it } from "vitest";
import { createActor, type SerializedActor } from "@haptic/core";
import { OverlaySlotDrag, overlaySlotGestures } from "./overlay-slot-edit";

function layer(): SerializedActor[] {
  const button = createActor("button", "Button", { components: [{ id: "panel", classId: "2DPanelComponent", properties: {} }] });
  button.transform.scale = [4, 2, 1];
  const label = createActor("label", "Label", { parentId: "button", components: [{ id: "image", classId: "2DMaterialComponent", properties: {} }],
    layoutSlot: { verticalAlignment: "fill", paddingLeft: 0, paddingRight: 0, paddingTop: 0, paddingBottom: 0 } });
  label.transform.position = [3, 1, -2];
  label.transform.scale = [0.5, 0.5, 1];
  return [button, label, createActor("free", "Free")];
}

describe("slotted 2D box drags", () => {
  it("outlines a slotted actor only, whatever its alignment, and lets a free actor edit", () => {
    const actors = layer(), lookup = (id: string) => actors.find((actor) => actor.id === id);
    const none = () => false;
    expect(overlaySlotGestures(lookup("label"), lookup, none)).toBe("outline");
    const centred = { ...lookup("label")!, layoutSlot: undefined };
    expect(overlaySlotGestures(centred, lookup, none)).toBe("outline");
    expect(overlaySlotGestures(lookup("free"), lookup, none)).toBe("edit");
    expect(overlaySlotGestures(undefined, lookup, none)).toBe("edit");
  });

  it("moves without resizing only a free actor its content sizes, keeping every gesture for an empty Size To Content one", () => {
    const actors = layer(), lookup = (id: string) => actors.find((actor) => actor.id === id);
    // Size To Content on the button's panel, as a new 2D Panel is placed.
    const sized = { ...lookup("button")!, components: [{ id: "panel", classId: "2DPanelComponent", properties: { layoutContainer: { sizeToContent: true } } }] };
    expect(overlaySlotGestures(sized, lookup, (id) => id === "button")).toBe("move");
    expect(overlaySlotGestures(sized, lookup, () => false)).toBe("edit");
    expect(overlaySlotGestures(lookup("button"), lookup, () => true)).toBe("edit");
  });

  it("commits a slotted root's authored transform, never its laid-out mesh pose, and a free root's live pose", () => {
    const actors = layer(), lookup = (id: string) => actors.find((actor) => actor.id === id);
    const drag = new OverlaySlotDrag(lookup, ["label", "free"]);
    expect(drag.slotted("label")).toBe(true);
    expect(drag.slotted("free")).toBe(false);
    // The laid-out mesh carries its slot's position and a local scale that cancels the parent's 4 × 2.
    const live = { position: [9, 9, -2] as [number, number, number], rotation: [0, 0, 0.5, 0.8660254] as [number, number, number, number], scale: [0.125, 0.25, 1] as [number, number, number] };
    expect(drag.authoredTransform("label", live)).toEqual({ position: [3, 1, -2], rotation: [0, 0, 0, 1], scale: [0.5, 0.5, 1] });
    expect(drag.authoredTransform("free", live)).toBe(live);
  });
});
