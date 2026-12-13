import { describe, expect, it } from "vitest";
import { overlayCanvasDesignPoses, type OverlayCanvasLivePose } from "./overlay-canvas-edit";
import { OVERLAY_CANVAS_ANCHOR_PRESETS, type OverlayLayoutCanvas } from "./overlay-canvas-slot";
import { resolveOverlayLayout } from "./overlay-layout";
import { OVERLAY_SURFACE_SIZE } from "./overlay-slot";
import { createActor, type SerializedActor, type SerializedTransform } from "./scene";
import { sceneLayerAnchoredCenter, sceneLayerFitToAspect, type SceneLayerAnchor } from "./scene-layer-canvas";

/** A canvas `width` × `height` pixels hanging from the origin at `root`, shown on a screen of `aspect`. */
function previewCanvas(width: number, height: number, root: SceneLayerAnchor, aspect: number): OverlayLayoutCanvas {
  const design = { width, height };
  const view = sceneLayerFitToAspect(design, aspect);
  return {
    design: { ...design, center: sceneLayerAnchoredCenter(root, design.width, design.height) },
    view: { ...view, center: sceneLayerAnchoredCenter(root, view.width, view.height) },
    rootAnchor: root,
  };
}
const CANVASES = [
  ["a 4:3 1024 × 768 canvas from its top left", previewCanvas(1024, 768, "topLeft", 16 / 9), previewCanvas(1024, 768, "topLeft", 9 / 16), previewCanvas(1024, 768, "topLeft", 4 / 3)],
  ["an 800 × 600 canvas from its centre", previewCanvas(800, 600, "center", 16 / 9), previewCanvas(800, 600, "center", 9 / 16), previewCanvas(800, 600, "center", 4 / 3)],
] as const;

/** A 2D Panel element `w` × `h` pixels (its scale times its 100 px square), its Position at `x`, `y`. */
function panel(id: string, x: number, y: number, w: number, h: number, canvasSlot: SerializedActor["canvasSlot"]): SerializedActor {
  return {
    ...createActor(id, id, { classId: "SceneLayerActor", transform: { position: [x, y, 0], rotation: [0, 0, 0, 1], scale: [w / OVERLAY_SURFACE_SIZE, h / OVERLAY_SURFACE_SIZE, 1] },
      components: [{ id: `${id}-panel`, classId: "2DPanelComponent", properties: {} }] }),
    ...(canvasSlot ? { canvasSlot } : {}),
  };
}
/** Where layout draws `actor` on `canvas`: its mesh pose and its drawn size. */
function drawn(actor: SerializedActor, canvas: OverlayLayoutCanvas | undefined) {
  const result = resolveOverlayLayout([actor], { canvas, includeUnmanagedBounds: true });
  return { transform: result.actors[0]!.transform, size: result.sizes.get(actor.id)! };
}
/** `actor` with the design pose the gesture's `live` pose converts to. */
function committed(actor: SerializedActor, live: SerializedTransform, canvas: OverlayLayoutCanvas | undefined): SerializedActor {
  const design = overlayCanvasDesignPoses([actor], new Map([[actor.id, live as OverlayCanvasLivePose]]), { canvas }).get(actor.id);
  return design ? { ...actor, transform: { position: design.position, rotation: design.rotation, scale: design.scale } } : { ...actor, transform: live };
}
const near = (values: readonly number[]) => values.map((value) => expect.closeTo(value, 6));

describe("overlayCanvasDesignPoses", () => {
  for (const [label, ...views] of CANVASES) {
    for (const canvas of views) {
      const shape = `${Math.round(canvas.view.width)} × ${Math.round(canvas.view.height)}`;
      describe(`${label}, previewed at ${shape}`, () => {
        for (const preset of OVERLAY_CANVAS_ANCHOR_PRESETS) {
          for (const alignment of [undefined, { alignmentX: 0, alignmentY: 1 }]) {
            const slot = { anchorMinX: preset.min[0], anchorMinY: preset.min[1], anchorMaxX: preset.max[0], anchorMaxY: preset.max[1], ...alignment };
            // Somewhere inside the design canvas, a quarter in from its left and a third down.
            const x = canvas.design.center[0] - canvas.design.width / 4, y = canvas.design.center[1] + canvas.design.height / 6;
            const element = panel("e", x, y, 120, 60, slot);
            const name = `${preset.id}${alignment ? ", Alignment 0, 1" : ""}`;

            it(`${name}: an untouched pose converts back to its design pose`, () => {
              const start = drawn(element, canvas);
              const back = committed(element, start.transform, canvas);
              expect(back.transform.position).toEqual(near(element.transform.position));
              expect(back.transform.scale).toEqual(near(element.transform.scale));
            });

            // Grown, not shrunk: a stretched axis can only lose as much as its design size (a negative design size clamps).
            it(`${name}: a move and a resize are drawn exactly where they were dropped`, () => {
              const start = drawn(element, canvas);
              const live: SerializedTransform = {
                ...start.transform,
                position: [start.transform.position[0] + 37, start.transform.position[1] - 21, 0],
                scale: [start.transform.scale[0] * 1.25, start.transform.scale[1] * 1.1, 1],
              };
              const after = drawn(committed(element, live, canvas), canvas);
              expect(after.transform.position.slice(0, 2)).toEqual(near(live.position.slice(0, 2)));
              expect([...after.size]).toEqual(near([start.size[0] * 1.25, start.size[1] * 1.1]));
            });
          }
        }
      });
    }
  }

  it("keeps a stretched element's far inset when its near edge is dragged, and maps a point anchor's move 1:1", () => {
    const canvas = previewCanvas(800, 600, "center", 16 / 9);
    // Stretched across the top: 20 px in from each side of the 800 px canvas; drawn 20 px in from the 1067 px view's.
    const bar = panel("bar", 0, 260, 760, 40, { anchorMinX: 0, anchorMinY: 0, anchorMaxX: 1, anchorMaxY: 0 });
    const start = drawn(bar, canvas);
    expect(start.size[0]).toBeCloseTo(600 * 16 / 9 - 40);
    // The left edge dragged 50 px right: width less 50, centre 25 right.
    const live = { ...start.transform, position: [start.transform.position[0] + 25, start.transform.position[1], 0] as [number, number, number],
      scale: [start.transform.scale[0] * (start.size[0] - 50) / start.size[0], start.transform.scale[1], 1] as [number, number, number] };
    const design = committed(bar, live, canvas);
    // On the canvas: Left inset 70, Right still 20.
    const halfWidth = design.transform.scale[0] * OVERLAY_SURFACE_SIZE / 2;
    expect(design.transform.position[0] - halfWidth).toBeCloseTo(-400 + 70);
    expect(design.transform.position[0] + halfWidth).toBeCloseTo(400 - 20);
    // A bottom-right badge moved 30 px left on the 16:9 preview sits 30 px further from the corner on the canvas.
    const badge = panel("badge", 320, -250, 120, 60, { anchorMinX: 1, anchorMinY: 1, anchorMaxX: 1, anchorMaxY: 1 });
    const placed = drawn(badge, canvas).transform;
    const moved = committed(badge, { ...placed, position: [placed.position[0] - 30, placed.position[1], 0] }, canvas);
    expect(moved.transform.position).toEqual(near([290, -250, 0]));
  });

  it("converts only top-level actors, and nothing at the canvas's own view with centre Alignment", () => {
    const canvas = previewCanvas(800, 600, "center", 16 / 9);
    const parent = panel("p", 300, 0, 100, 100, { anchorMinX: 1, anchorMinY: 0.5, anchorMaxX: 1, anchorMaxY: 0.5 });
    const child = { ...panel("c", 20, 0, 100, 100, undefined), parentId: "p" };
    const pose = (actor: SerializedActor) => actor.transform as OverlayCanvasLivePose;
    const live = new Map([["p", pose(parent)], ["c", pose(child)]]);
    expect([...overlayCanvasDesignPoses([parent, child], live, { canvas }).keys()]).toEqual(["p"]);
    expect(overlayCanvasDesignPoses([parent, child], live, {}).size).toBe(0);
    const same = { ...canvas, view: canvas.design };
    expect(overlayCanvasDesignPoses([parent, child], live, { canvas: same }).size).toBe(0);
  });
});
