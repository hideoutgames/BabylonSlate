import { afterEach, describe, expect, it } from "vitest";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { createActor, type SerializedActor } from "@haptic/core";
import { createTestEngine } from "./test-support/test-engine";
import { OverlaySlotDrag, overlaySlotGestures } from "./overlay-slot-edit";

const cleanup: Array<() => void> = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

function layer(): SerializedActor[] {
  const button = createActor("button", "Button", { components: [{ id: "panel", classId: "2DPanelComponent", properties: {} }] });
  button.transform.scale = [4, 2, 1];
  const label = createActor("label", "Label", { parentId: "button", components: [{ id: "image", classId: "2DMaterialComponent", properties: {} }],
    layoutSlot: { verticalAlignment: "fill", marginLeft: 0, marginRight: 0, marginTop: 0, marginBottom: 0 } });
  label.transform.position = [3, 1, -2];
  label.transform.scale = [0.5, 0.5, 1];
  return [button, label, createActor("free", "Free")];
}

describe("slotted 2D box drags", () => {
  it("offers a slotted actor no move and no handles on its Fill axis, and a free actor everything", () => {
    const actors = layer(), lookup = (id: string) => actors.find((actor) => actor.id === id);
    expect(overlaySlotGestures(lookup("label"), lookup)).toEqual({ move: false, resizeX: true, resizeY: false });
    expect(overlaySlotGestures(lookup("free"), lookup)).toBeNull();
  });

  it("commits a slotted actor's own scale times the drag's factor and never a position", () => {
    const { engine, scene } = createTestEngine();
    cleanup.push(() => { scene.dispose(); engine.dispose(); });
    const actors = layer(), lookup = (id: string) => actors.find((actor) => actor.id === id);
    // The laid-out mesh carries a local scale that cancels the parent's 4 × 2.
    const mesh = MeshBuilder.CreatePlane("label", { size: 1 }, scene);
    mesh.scaling.set(0.125, 0.25, 1);
    const free = MeshBuilder.CreatePlane("free", { size: 1 }, scene);
    const meshes = new Map([["label", mesh], ["free", free]]);
    const drag = new OverlaySlotDrag(lookup, ["label", "free"], (id) => meshes.get(id) ?? null);
    expect(drag.slotted("label")).toBe(true);
    expect(drag.slotted("free")).toBe(false);
    const live = { position: [9, 9, -2] as [number, number, number], rotation: [0, 0, 0.5, 0.8660254] as [number, number, number, number], scale: [0.25, 0.25, 1] as [number, number, number] };
    expect(drag.authoredTransform("label", live)).toEqual({ position: [3, 1, -2], rotation: live.rotation, scale: [1, 0.5, 1] });
    expect(drag.authoredTransform("free", live)).toBe(live);
  });
});
