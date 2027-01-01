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

describe("a resized element with its own Width and Height", () => {
  const sized = (classId: string, properties: Record<string, unknown>, scale: [number, number, number] = [1, 1, 1]) =>
    createActor("hud", "Control", { components: [{ id: "control", classId, properties, parentId: null, transform: identitySerializedTransform() }], transform: { ...identitySerializedTransform(), scale } });
  const drag = (actor: ReturnType<typeof sized>, scale: [number, number, number]) => {
    const next = applyLiveGizmoToActor(actor, { actorId: "hud", position: [0, 0, 0], rotation: [0, 0, 0, 1], scale });
    const { width, height } = next.components[0]!.properties;
    return { width, height, scale: next.transform.scale };
  };

  it("takes the drag in its Width and Height, as its Size row does, and keeps its scale", () => {
    // A slider's default Width is 400 and Height 60.
    expect(drag(sized("2DSliderComponent", {}), [1.5, 1, 1])).toEqual({ width: 600, height: undefined, scale: [1, 1, 1] });
    expect(drag(sized("2DToggleComponent", { width: 200, height: 50 }, [2, 2, 1]), [3, 1, 1])).toEqual({ width: 300, height: 25, scale: [2, 2, 1] });
    expect(drag(sized("2DPainterComponent", { width: 200, height: 100 }), [2, 2, 1])).toEqual({ width: 400, height: 200, scale: [1, 1, 1] });
  });

  it("resizes a list on both axes, which its items never size, and moves without writing a size", () => {
    expect(drag(sized("2DVirtualizedListComponent", { widthMode: "fixed", width: 300, heightMode: "content" }), [2, 2, 1])).toEqual({ width: 600, height: 800, scale: [1, 1, 1] });
    expect(drag(sized("2DSliderComponent", {}, [2, 2, 1]), [2, 2, 1])).toEqual({ width: undefined, height: undefined, scale: [2, 2, 1] });
  });
});

describe("withGizmoDesignPoses", () => {
  const panel = (id: string, alignment?: [number, number], parentId: string | null = null, position: [number, number, number] = [100, 200, 0]) => ({
    ...createActor(id, id, { classId: "SceneLayerActor", parentId, components: [{ id: `${id}-panel`, classId: "2DPanelComponent", properties: {}, parentId: null, transform: identitySerializedTransform() }] }),
    transform: { position, rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [2, 1, 1] as [number, number, number] },
    ...(alignment ? { canvasSlot: { alignmentX: alignment[0], alignmentY: alignment[1] } } : {}),
  });
  const live = (actorId: string, position: [number, number, number]) => ({ actorId, position, rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [2, 1, 1] as [number, number, number] });

  it("stores the Alignment point of a top-level element the drag left centred at its mesh", () => {
    // Top-left aligned at 0, 250: its 200 × 100 rectangle is drawn centred at 100, 200; the drag moved it 100 right.
    const actors = [panel("a", [0, 0], null, [0, 250, 0]), panel("b"), panel("c", [0, 0], "b")];
    const [aligned, centred, child] = withGizmoDesignPoses(actors, [live("a", [200, 200, 0]), live("b", [150, 200, 0]), live("c", [50, 0, 0])], {});
    expect(aligned!.transform.position).toEqual([100, 250, 0]);
    // A centred one, and a child (its parent places it), keep what the drag wrote.
    expect(centred!.transform.position).toEqual([150, 200, 0]);
    expect(child!.transform.position).toEqual([50, 0, 0]);
  });

  it("leaves actors the drag did not move alone", () => {
    expect(withGizmoDesignPoses([panel("a", [1, 1])], [], {})[0]!.transform.position).toEqual([100, 200, 0]);
  });

  it("stores a drag on a Preview Size as the design pose layout draws where it was dropped", () => {
    // An 800 × 600 canvas previewed 1000 wide: a bottom-right anchored element is drawn 100 px right of its design pose.
    const canvas = { design: { width: 800, height: 600, center: [0, 0] as [number, number] }, view: { width: 1000, height: 600, center: [0, 0] as [number, number] }, rootAnchor: "center" as const };
    const badge = { ...panel("badge", undefined, null, [300, -250, 0]), canvasSlot: { anchorMinX: 1, anchorMinY: 1, anchorMaxX: 1, anchorMaxY: 1 } };
    // Dropped 50 px left of where it was drawn (400, -250).
    const [design] = withGizmoDesignPoses([badge], [live("badge", [350, -250, 0])], { canvas });
    expect(design!.transform.position).toEqual([250, -250, 0]);
    expect(design!.transform.scale).toEqual([2, 1, 1]);
  });
});
