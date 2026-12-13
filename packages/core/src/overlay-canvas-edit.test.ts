import { describe, expect, it } from "vitest";
import { overlayCanvasDesignPoses, type OverlayCanvasLivePose } from "./overlay-canvas-edit";
import { OVERLAY_CANVAS_ANCHOR_PRESETS, type OverlayLayoutCanvas } from "./overlay-canvas-slot";
import { resolveOverlayLayout } from "./overlay-layout";
import { createActor, type SerializedActor, type SerializedTransform } from "./scene";
import { sceneLayerAnchoredCenter, sceneLayerFitToAspect, type SceneLayerAnchor } from "./scene-layer-canvas";

const PPU = 100;
/** A canvas `width` × `height` pixels hanging from the origin at `root`, shown on a screen of `aspect`. */
function previewCanvas(width: number, height: number, root: SceneLayerAnchor, aspect: number): OverlayLayoutCanvas {
  const design = { width: width / PPU, height: height / PPU };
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

/** A 2D Panel element (its scale is its size), `w` × `h` units, its Position at `x`, `y`. */
function panel(id: string, x: number, y: number, w: number, h: number, canvasSlot: SerializedActor["canvasSlot"]): SerializedActor {
  return {
    ...createActor(id, id, { classId: "SceneLayerActor", transform: { position: [x, y, 0], rotation: [0, 0, 0, 1], scale: [w, h, 1] },
      components: [{ id: `${id}-panel`, classId: "2DPanelComponent", properties: {} }] }),
    ...(canvasSlot ? { canvasSlot } : {}),
  };
}
/** Where layout draws `actor` on `canvas`: its mesh pose and its drawn size. */
function drawn(actor: SerializedActor, canvas: OverlayLayoutCanvas | undefined) {
  const result = resolveOverlayLayout([actor], { pixelsPerUnit: PPU, canvas, includeUnmanagedBounds: true });
  return { transform: result.actors[0]!.transform, size: result.sizes.get(actor.id)! };
}
/** `actor` with the design pose the gesture's `live` pose converts to. */
function committed(actor: SerializedActor, live: SerializedTransform, canvas: OverlayLayoutCanvas | undefined): SerializedActor {
  const design = overlayCanvasDesignPoses([actor], new Map([[actor.id, live as OverlayCanvasLivePose]]), { pixelsPerUnit: PPU, canvas }).get(actor.id);
  return design ? { ...actor, transform: { position: design.position, rotation: design.rotation, scale: design.scale } } : { ...actor, transform: live };
}
const near = (values: readonly number[]) => values.map((value) => expect.closeTo(value, 6));

describe("overlayCanvasDesignPoses", () => {
  for (const [label, ...views] of CANVASES) {
    for (const canvas of views) {
      const shape = `${Math.round(canvas.view.width * 100) / 100} × ${Math.round(canvas.view.height * 100) / 100}`;
      describe(`${label}, previewed at ${shape}`, () => {
        for (const preset of OVERLAY_CANVAS_ANCHOR_PRESETS) {
          for (const alignment of [undefined, { alignmentX: 0, alignmentY: 1 }]) {
            const slot = { anchorMinX: preset.min[0], anchorMinY: preset.min[1], anchorMaxX: preset.max[0], anchorMaxY: preset.max[1], ...alignment };
            // Somewhere inside the design canvas, a quarter in from its left and a third down.
            const x = canvas.design.center[0] - canvas.design.width / 4, y = canvas.design.center[1] + canvas.design.height / 6;
            const element = panel("e", x, y, 1.2, 0.6, slot);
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
                position: [start.transform.position[0] + 0.37, start.transform.position[1] - 0.21, 0],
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
    // Stretched across the top: 0.2 in from each side of the 8-unit canvas; drawn 0.2 in from the 10.67-unit view's.
    const bar = panel("bar", 0, 2.6, 7.6, 0.4, { anchorMinX: 0, anchorMinY: 0, anchorMaxX: 1, anchorMaxY: 0 });
    const start = drawn(bar, canvas);
    expect(start.size[0]).toBeCloseTo(6 * 16 / 9 - 0.4);
    // The left edge dragged 0.5 right: width less 0.5, centre 0.25 right.
    const live = { ...start.transform, position: [start.transform.position[0] + 0.25, start.transform.position[1], 0] as [number, number, number],
      scale: [start.transform.scale[0] * (start.size[0] - 0.5) / start.size[0], start.transform.scale[1], 1] as [number, number, number] };
    const design = committed(bar, live, canvas);
    // On the canvas: Left inset 0.7, Right still 0.2.
    expect(design.transform.position[0] - design.transform.scale[0] / 2).toBeCloseTo(-4 + 0.7);
    expect(design.transform.position[0] + design.transform.scale[0] / 2).toBeCloseTo(4 - 0.2);
    // A bottom-right badge moved 0.3 left on the 16:9 preview sits 0.3 further from the corner on the canvas.
    const badge = panel("badge", 3.2, -2.5, 1.2, 0.6, { anchorMinX: 1, anchorMinY: 1, anchorMaxX: 1, anchorMaxY: 1 });
    const placed = drawn(badge, canvas).transform;
    const moved = committed(badge, { ...placed, position: [placed.position[0] - 0.3, placed.position[1], 0] }, canvas);
    expect(moved.transform.position).toEqual(near([2.9, -2.5, 0]));
  });

  it("converts only top-level actors, and nothing at the canvas's own view with centre Alignment", () => {
    const canvas = previewCanvas(800, 600, "center", 16 / 9);
    const parent = panel("p", 3, 0, 1, 1, { anchorMinX: 1, anchorMinY: 0.5, anchorMaxX: 1, anchorMaxY: 0.5 });
    const child = { ...panel("c", 0.2, 0, 1, 1, undefined), parentId: "p" };
    const pose = (actor: SerializedActor) => actor.transform as OverlayCanvasLivePose;
    const live = new Map([["p", pose(parent)], ["c", pose(child)]]);
    expect([...overlayCanvasDesignPoses([parent, child], live, { pixelsPerUnit: PPU, canvas }).keys()]).toEqual(["p"]);
    expect(overlayCanvasDesignPoses([parent, child], live, { pixelsPerUnit: PPU }).size).toBe(0);
    const same = { ...canvas, view: canvas.design };
    expect(overlayCanvasDesignPoses([parent, child], live, { pixelsPerUnit: PPU, canvas: same }).size).toBe(0);
  });
});
