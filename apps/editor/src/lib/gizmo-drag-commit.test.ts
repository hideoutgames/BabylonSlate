import { describe, expect, it } from "vitest";
import {
  createActor,
  createText2DComponent,
  identitySerializedTransform,
} from "@haptic/core";
import { applyLiveGizmoToActor, takeGizmoDragScene, withGizmoDesignPoses } from "./gizmo-drag-commit";

describe("takeGizmoDragScene", () => {
  it("returns the drag-start scene once and clears the ref", () => {
    const scene = { name: "Main" };
    const ref = { current: scene };
    expect(takeGizmoDragScene(ref)).toBe(scene);
    expect(ref.current).toBeNull();
  });

  it("returns null when no drag is in progress", () => {
    expect(takeGizmoDragScene({ current: null })).toBeNull();
  });
});

describe("applyLiveGizmoToActor", () => {
  const live = {
    actorId: "hud",
    position: [1, 2, 3] as [number, number, number],
    rotation: [0, 0, 0, 1] as [number, number, number, number],
    scale: [1, 1, 1] as [number, number, number],
  };

  it("writes wrap px on 2D Text and keeps the live actor scale", () => {
    const actor = createActor("hud", "Label", {
      components: [createText2DComponent("label")],
      transform: identitySerializedTransform(),
    });
    const next = applyLiveGizmoToActor(actor, {
      ...live,
      scale: [1, 1, 1],
      text2dWrap: { wrapWidth: 400, wrapHeight: 80 },
    });
    expect(next.transform.scale).toEqual([1, 1, 1]);
    expect(next.components[0]?.properties.wrapWidth).toBe(400);
    expect(next.components[0]?.properties.wrapHeight).toBe(80);
    expect(next.transform.position).toEqual([1, 2, 3]);
  });

  it("writes actor scale for overlay panels with no wrap payload", () => {
    const actor = createActor("hud", "Panel", {
      components: [
        {
          id: "panel",
          classId: "2DPanelComponent",
          properties: {},
          parentId: null,
        },
      ],
      transform: identitySerializedTransform(),
    });
    const next = applyLiveGizmoToActor(actor, {
      ...live,
      scale: [2, 0.5, 1],
    });
    expect(next.transform.scale).toEqual([2, 0.5, 1]);
    expect(next.components[0]?.properties.wrapWidth).toBeUndefined();
  });
});

describe("withGizmoDesignPoses", () => {
  const panel = (id: string, alignment?: [number, number], parentId: string | null = null, position: [number, number, number] = [1, 2, 0]) => ({
    ...createActor(id, id, { classId: "SceneLayerActor", parentId, components: [{ id: `${id}-panel`, classId: "2DPanelComponent", properties: {}, parentId: null, transform: identitySerializedTransform() }] }),
    transform: { position, rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [2, 1, 1] as [number, number, number] },
    ...(alignment ? { canvasSlot: { alignmentX: alignment[0], alignmentY: alignment[1] } } : {}),
  });
  const live = (actorId: string, position: [number, number, number]) => ({ actorId, position, rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [2, 1, 1] as [number, number, number] });

  it("stores the Alignment point of a top-level element the drag left centred at its mesh", () => {
    // Top-left aligned at 0, 2.5: its 2 × 1 rectangle is drawn centred at 1, 2; the drag moved it 1 right.
    const actors = [panel("a", [0, 0], null, [0, 2.5, 0]), panel("b"), panel("c", [0, 0], "b")];
    const [aligned, centred, child] = withGizmoDesignPoses(actors, [live("a", [2, 2, 0]), live("b", [1.5, 2, 0]), live("c", [0.5, 0, 0])], { pixelsPerUnit: 100 });
    expect(aligned!.transform.position).toEqual([1, 2.5, 0]);
    // A centred one, and a child (its parent places it), keep what the drag wrote.
    expect(centred!.transform.position).toEqual([1.5, 2, 0]);
    expect(child!.transform.position).toEqual([0.5, 0, 0]);
  });

  it("leaves actors the drag did not move alone", () => {
    expect(withGizmoDesignPoses([panel("a", [1, 1])], [], { pixelsPerUnit: 100 })[0]!.transform.position).toEqual([1, 2, 0]);
  });

  it("stores a drag on a Preview Size as the design pose layout draws where it was dropped", () => {
    // An 8 × 6 canvas previewed 10 wide: a bottom-right anchored element is drawn 1 unit right of its design pose.
    const canvas = { design: { width: 8, height: 6, center: [0, 0] as [number, number] }, view: { width: 10, height: 6, center: [0, 0] as [number, number] }, rootAnchor: "center" as const };
    const badge = { ...panel("badge", undefined, null, [3, -2.5, 0]), canvasSlot: { anchorMinX: 1, anchorMinY: 1, anchorMaxX: 1, anchorMaxY: 1 } };
    // Dropped 0.5 left of where it was drawn (4, -2.5).
    const [design] = withGizmoDesignPoses([badge], [live("badge", [3.5, -2.5, 0])], { pixelsPerUnit: 100, canvas });
    expect(design!.transform.position).toEqual([2.5, -2.5, 0]);
    expect(design!.transform.scale).toEqual([2, 1, 1]);
  });
});
