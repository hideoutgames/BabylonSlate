import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createActor, createDefaultScene, type SerializedActor, type SerializedComponent } from "@haptic/core";
import { createEditorCamera } from "./editor-camera";
import { EditorSceneSync } from "./editor-scene-sync";
import { overlayBoxLocalBounds } from "./overlay-transform-box";
import { overlayActorsAtCanvas, overlayMarqueeMeetsVisible, overlayTapActor } from "./overlay-pick";
import { meshNamesInCanvasRect, projectToCanvas } from "./two-d";

const WIDTH = 800;
const HEIGHT = 600;
/**
 * The tests place layer content on a 100-pixel grid: a position or tap of 1 is 100 layer units (pixels), and a 2D
 * Material at scale 1 is one step square.
 */
const STEP = 100;

/** A Z rotation quaternion. */
const rollZ = (degrees: number): [number, number, number, number] => {
  const half = (degrees * Math.PI) / 360;
  return [0, 0, Math.sin(half), Math.cos(half)];
};

function layerActor(id: string, position: [number, number, number], components: SerializedComponent[], extra: Partial<SerializedActor> = {}) {
  return createActor(id, id, {
    classId: "SceneLayerActor",
    transform: { position: [position[0] * STEP, position[1] * STEP, position[2]], rotation: extra.transform?.rotation ?? [0, 0, 0, 1], scale: extra.transform?.scale ?? [1, 1, 1] },
    components,
    ...(extra.locked ? { locked: true } : {}),
    ...(extra.visible === false ? { visible: false } : {}),
  });
}

const panel = (opacity = 1): SerializedComponent => ({ id: "m", classId: "2DMaterialComponent", properties: { opacity } });

describe("overlay viewport picking", () => {
  let engine: NullEngine;
  let scene: Scene;
  let sync: EditorSceneSync;

  beforeEach(() => {
    engine = new NullEngine({ renderWidth: WIDTH, renderHeight: HEIGHT, textureSize: 4, deterministicLockstep: false, lockstepMaxSteps: 1 });
    scene = new Scene(engine);
    const camera = createEditorCamera(scene, { mode: "2d", orthoHalfHeight: 6 * STEP });
    camera.updateOrthoBounds(WIDTH / HEIGHT);
    sync = new EditorSceneSync(scene);
  });

  afterEach(() => {
    scene.dispose();
    engine.dispose();
  });

  function show(actors: SerializedActor[]) {
    sync.apply({ ...createDefaultScene("2d"), actors });
    for (const mesh of scene.meshes) mesh.computeWorldMatrix(true);
    scene.updateTransformMatrix();
  }

  /** The canvas pick point of a world XY. */
  const at = (x: number, y: number) => projectToCanvas(scene, new Vector3(x * STEP, y * STEP, 0), WIDTH, HEIGHT)!;
  const tap = (x: number, y: number, picked: string | null) => {
    const point = at(x, y);
    return overlayTapActor(scene, sync, point.x, point.y, picked);
  };

  it("selects a 2D Joystick, whose faint fallback background writes no GPU id, anywhere in its rectangle", () => {
    show([layerActor("stick", [-4, 0, 0], [{ id: "j", classId: "2DJoystickComponent", properties: { radius: 2 * STEP } }])]);
    expect(tap(-4, 0, null)).toBe("stick");
    expect(tap(-5.8, 1.8, null)).toBe("stick");
    expect(tap(-6.3, 0, null)).toBeNull();
  });

  it("prefers a faint visual in front over the opaque one the GPU pass found behind it", () => {
    show([
      // Z-Order 1 is world Z -1: nearer the camera, drawn in front.
      layerActor("front", [3, 0, -1], [panel(0.2)], { transform: { position: [3, 0, -1], rotation: [0, 0, 0, 1], scale: [4, 4, 1] } }),
      layerActor("back", [3, 0, 0], [panel()], { transform: { position: [3, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 1] } }),
    ]);
    expect(tap(3, 0, "back")).toBe("front");
    expect(tap(3, 0, null)).toBe("front");
    // Outside the faint panel the GPU's answer stands.
    expect(tap(-3, 0, null)).toBeNull();
  });

  it("orders equal Z-Order by the document, later in front, and keeps a GPU hit that is in front", () => {
    show([
      layerActor("first", [0, 0, 0], [panel()], { transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [3, 3, 1] } }),
      layerActor("second", [0, 0, 0], [panel()], { transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [3, 3, 1] } }),
      layerActor("top", [0, 0, -2], [panel()]),
    ]);
    const point = at(1, 1);
    expect(overlayActorsAtCanvas(scene, sync, point.x, point.y)).toEqual(["second", "first"]);
    expect(tap(1, 1, "first")).toBe("second");
    expect(tap(0, 0, "top")).toBe("top");
  });

  it("puts a child over its parent at one Z-Order, wherever the document lists it", () => {
    const parent = layerActor("parent", [0, 0, 0], [panel()], { transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [3, 3, 1] } });
    const child = { ...layerActor("child", [0, 0, 0], [panel()]), parentId: "parent" };
    show([child, parent]);
    const point = at(0, 0);
    expect(overlayActorsAtCanvas(scene, sync, point.x, point.y)).toEqual(["child", "parent"]);
  });

  it("selects an empty 2D Panel, which draws nothing, anywhere in its rectangle", () => {
    show([layerActor("frame", [2, 0, 0], [{ id: "p", classId: "2DPanelComponent", properties: { source: "material" } }],
      { transform: { position: [2, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 1] } })]);
    expect(sync.visualMeshesForActor("frame").map((mesh) => mesh.visibility)).toEqual([0]);
    expect(tap(2, 0, null)).toBe("frame");
    expect(tap(2.9, 0.9, null)).toBe("frame");
    expect(tap(3.2, 0, null)).toBeNull();
  });

  it("selects an empty placed panel, 0 × 0 in its slot, on a 24 px target centred where it sits", () => {
    const box = layerActor("box", [0, 0, 0], [{ id: "overlay", classId: "2DOverlayBoxComponent", properties: { width: 400, height: 400 } }]);
    const empty = { ...layerActor("empty", [0, 0, -1], [{ id: "quad", classId: "2DPanelComponent", properties: {} }]), parentId: "box",
      layoutSlot: { horizontalAlignment: "center" as const, verticalAlignment: "center" as const } };
    show([box, empty]);
    const camera = scene.activeCamera!;
    // One CSS pixel in tap steps (`tap` multiplies by `STEP`).
    const pixel = Math.abs((camera.orthoTop ?? 0) - (camera.orthoBottom ?? 0)) / HEIGHT / STEP;
    // Laid out 0 × 0 at the box's centre: its target is 24 px across there, and the box answers outside it.
    expect(tap(0, 0, null)).toBe("empty");
    expect(tap(10 * pixel, -10 * pixel, null)).toBe("empty");
    expect(tap(14 * pixel, 0, null)).toBe("box");
  });

  it("frames and taps a layout box by its own size, whatever the components nested in it draw", () => {
    const nested = (width: number, height: number, classId: string) => show([layerActor("menu", [0, 0, 0], [
      { id: "box", classId: "2DVerticalBoxComponent", properties: { width: 400, height: 400, widthMode: "fixed", heightMode: "fixed" } },
      { id: "item", classId, parentId: "box", properties: { width, height, widthMode: "fixed", heightMode: "fixed" } },
    ])]);
    for (const [width, height, classId] of [[100, 40, "2DSliderComponent"], [900, 40, "2DSliderComponent"], [100, 900, "2DHorizontalBoxComponent"]] as const) {
      nested(width, height, classId);
      expect(overlayBoxLocalBounds(sync.meshForActor("menu")!, sync.selectionMeshesForActor("menu"))).toEqual({ minX: -200, maxX: 200, minY: -200, maxY: 200 });
      expect(tap(-1.8, -1.8, null)).toBe("menu");
      expect(tap(2.5, 0, null)).toBeNull();
    }
    // What the Desired canvas and a thumbnail measure stays what is drawn.
    expect(sync.visualMeshesForActor("menu").some((mesh) => mesh.name.endsWith("box"))).toBe(false);
  });

  it("follows a rotated visual's rectangle, not its axis-aligned bounds", () => {
    show([layerActor("bar", [0, 0, 0], [panel()], { transform: { position: [0, 0, 0], rotation: rollZ(90), scale: [6, 0.5, 1] } })]);
    expect(tap(0, 2.8, null)).toBe("bar");
    expect(tap(2.8, 0, null)).toBeNull();
  });

  it("skips locked and hidden actors", () => {
    show([
      layerActor("locked", [0, 0, 0], [panel()], { locked: true }),
      layerActor("hidden", [0, 0, 0], [panel()], { visible: false }),
    ]);
    expect(tap(0, 0, null)).toBeNull();
  });

  it("draws and picks nothing Hidden or Collapsed, nor what it holds, and still selects a Not Hit-Testable element", () => {
    const at0 = (id: string, extra: Partial<SerializedActor> = {}) => ({ ...layerActor(id, [0, 0, 0], [{ ...panel(), id: `${id}-m` }]), ...extra });
    for (const visibility of ["hidden", "collapsed"] as const) {
      show([at0("parent", { visibility }), at0("child", { parentId: "parent" })]);
      expect(tap(0, 0, null)).toBeNull();
      expect(sync.meshForActor("child")!.isVisible).toBe(false);
    }
    // Editor selection is not game input: a Not Hit-Testable element is still tapped and selected.
    show([at0("ghost", { visibility: "hitTestInvisible" })]);
    expect(tap(0, 0, null)).toBe("ghost");
    expect(sync.meshForActor("ghost")!.isVisible).toBe(true);
  });

  it("marquee-selects an overlay layout plane only when invisible meshes count", () => {
    show([layerActor("column", [0, 0, 0], [{ id: "v", classId: "2DVerticalBoxComponent", properties: {} }])]);
    const point = at(0, 0);
    const rect = { x: point.x - 20, y: point.y - 20, width: 40, height: 40 };
    const actors = (names: string[]) => [...new Set(names.map((name) => sync.actorForMesh(name)))];
    expect(actors(meshNamesInCanvasRect(scene, rect, WIDTH, HEIGHT))).toEqual([]);
    expect(actors(meshNamesInCanvasRect(scene, rect, WIDTH, HEIGHT, { includeInvisible: true }))).toEqual(["column"]);
  });

  describe("under clips", () => {
    const sized = (id: string, position: [number, number, number], scale: [number, number], extra: Partial<SerializedActor> = {}): SerializedActor => ({
      ...layerActor(id, position, [panel()], { transform: { position, rotation: [0, 0, 0, 1], scale: [scale[0], scale[1], 1] } }), ...extra,
    });
    /** A 2 × 2 Clip panel at the origin holding a bar kept 6 wide by its Min Width (a child is otherwise at most its cell), with a backdrop behind its right side. */
    const clipped = (bar: Partial<SerializedActor> = {}) => [
      sized("backdrop", [3, 0, 1], [2, 2]),
      sized("panel", [0, 0, 0], [2, 2], { layoutContainer: { clipping: "clip" } }),
      sized("bar", [0, 0, 0], [6, 0.5], { parentId: "panel", layoutSize: { minWidth: 600 }, ...bar }),
    ];

    it("falls through where a Clip container cuts its content off, and selects the visible part", () => {
      show(clipped());
      // The bar's rectangle runs to x = 3, but the panel shows it only to x = 1.
      expect(tap(0.5, 0, null)).toBe("bar");
      expect(tap(2.5, 0, null)).toBe("backdrop");
      // A GPU pick of the cut-off part is dropped too.
      expect(tap(2.5, 0, "bar")).toBe("backdrop");
      expect(tap(-2.5, 0, "bar")).toBeNull();
    });

    it("applies every clipper's clip: nested Clip containers, a Scroll Box and a Mask Panel", () => {
      // An Inherit panel inside a Clip one clips too, inside the outer clip: the bar shows only from -1 to 1.
      show([
        sized("outer", [0, 0, 0], [2, 4], { layoutContainer: { clipping: "clip" } }),
        sized("inner", [0, 0, 0], [4, 1], { parentId: "outer" }),
        sized("bar", [0, 0, 0], [6, 0.5], { parentId: "inner" }),
      ]);
      expect(tap(0.5, 0, null)).toBe("bar");
      expect(tap(1.5, 0, null)).toBeNull();
      for (const classId of ["2DScrollBoxComponent", "2DMaskPanelComponent"]) {
        show([
          layerActor("box", [0, 0, 0], [{ id: "b", classId, properties: { width: 2 * STEP, height: 2 * STEP } }]),
          sized("bar", [0, 0, 0], [6, 0.5], { parentId: "box", layoutSlot: { horizontalAlignment: "center", verticalAlignment: "center" } }),
        ]);
        // A Scroll Box stacks the bar at its top.
        const y = sync.meshForActor("bar")!.getAbsolutePosition().y / STEP;
        expect(tap(0.5, y, null)).toBe("bar");
        expect(tap(2.5, y, null)).toBeNull();
      }
    });

    it("marquee-selects a clipped element only where its visible part meets the marquee", () => {
      // Left-aligned, the bar spans -1 to 5 with its origin at 2: outside the panel's clip.
      show(clipped({ layoutSlot: { horizontalAlignment: "left" } }));
      const select = (from: [number, number], to: [number, number]) => {
        const a = at(...from), b = at(...to);
        const rect = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
        const names = meshNamesInCanvasRect(scene, rect, WIDTH, HEIGHT, { includeInvisible: true, accept: (mesh) => overlayMarqueeMeetsVisible(scene, mesh, rect, WIDTH, HEIGHT) });
        return [...new Set(names.map((name) => sync.actorForMesh(name)))];
      };
      // Around its origin only: what is there is cut off.
      expect(select([1.8, -0.2], [2.2, 0.2])).not.toContain("bar");
      // From inside the panel to its origin: the visible part is in it.
      expect(select([0.5, -0.2], [2.2, 0.2])).toContain("bar");
    });
  });
});
