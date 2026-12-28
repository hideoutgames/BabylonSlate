import { afterEach, describe, expect, it, vi } from "vitest";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { PointerDragBehavior } from "@babylonjs/core/Behaviors/Meshes/pointerDragBehavior";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Ray } from "@babylonjs/core/Culling/ray";
import { Scene } from "@babylonjs/core/scene";
import { UtilityLayerRenderer } from "@babylonjs/core/Rendering/utilityLayerRenderer";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { createTestEngine } from "./test-support/test-engine";
import { createGizmoHost } from "./gizmo-host";
import { renderTransformOf } from "@haptic/core";
import { createUIControl2DMesh } from "./ui-controls2d-mesh";
import { setNodeRenderTransform, syncSceneRenderTransforms } from "./render-transform";
import {
  applyOverlayBoxDrag,
  createOverlayTransformBox,
  overlayBoxLocalBounds,
  overlayTextWrapFromResize,
  writeOverlayBoxTransform,
  OVERLAY_BOX_MIN_SCALE,
  type OverlayBoxDragStart,
  type OverlayBoxLocalBounds,
  type OverlayBoxTransform,
} from "./overlay-transform-box";

const UNIT: OverlayBoxLocalBounds = {
  minX: -0.5,
  maxX: 0.5,
  minY: -0.5,
  maxY: 0.5,
};

function start(
  gesture: OverlayBoxDragStart["gesture"],
  pointer: { x: number; y: number },
  transform: Partial<OverlayBoxTransform> = {},
  bounds: OverlayBoxLocalBounds = UNIT,
): OverlayBoxDragStart {
  return {
    gesture,
    bounds,
    pointer,
    transform: {
      position: [0, 0, 5],
      rotationZ: 0,
      scale: [1, 1, 1],
      ...transform,
    },
  };
}

describe("applyOverlayBoxDrag move", () => {
  it("adds the pointer delta to XY and leaves Z-order unchanged", () => {
    const next = applyOverlayBoxDrag(start("move", { x: 1, y: 2 }), {
      x: 3,
      y: 5,
    });
    expect(next.position[0]).toBeCloseTo(2);
    expect(next.position[1]).toBeCloseTo(3);
    expect(next.position[2]).toBe(5);
    expect(next.rotationZ).toBe(0);
    expect(next.scale).toEqual([1, 1, 1]);
  });

  it("snaps translated XY when snap is enabled", () => {
    const next = applyOverlayBoxDrag(
      start("move", { x: 0, y: 0 }),
      { x: 0.4, y: -0.7 },
      { enabled: true, translate: 0.5, rotateDeg: 15, scale: 0.25 },
    );
    expect(next.position[0]).toBeCloseTo(0.5);
    expect(next.position[1]).toBeCloseTo(-0.5);
    expect(next.position[2]).toBe(5);
  });
});

describe("applyOverlayBoxDrag resize", () => {
  it("keeps the west edge fixed when dragging east", () => {
    const next = applyOverlayBoxDrag(start("e", { x: 0.5, y: 0 }), {
      x: 1.5,
      y: 0.2,
    });
    expect(next.scale[0]).toBeCloseTo(2);
    expect(next.scale[1]).toBeCloseTo(1);
    expect(next.position[0]).toBeCloseTo(0.5);
    expect(next.position[1]).toBeCloseTo(0);
    expect(next.position[2]).toBe(5);
  });

  it("keeps the east edge fixed when dragging west", () => {
    const next = applyOverlayBoxDrag(start("w", { x: -0.5, y: 0 }), {
      x: -1.5,
      y: 0,
    });
    expect(next.scale[0]).toBeCloseTo(2);
    expect(next.position[0]).toBeCloseTo(-0.5);
    expect(next.position[1]).toBeCloseTo(0);
  });

  it("keeps the south edge fixed when dragging north", () => {
    const next = applyOverlayBoxDrag(start("n", { x: 0, y: 0.5 }), {
      x: 0,
      y: 1.5,
    });
    expect(next.scale[1]).toBeCloseTo(2);
    expect(next.position[1]).toBeCloseTo(0.5);
    expect(next.position[0]).toBeCloseTo(0);
  });

  it("keeps the north edge fixed when dragging south", () => {
    const next = applyOverlayBoxDrag(start("s", { x: 0, y: -0.5 }), {
      x: 0,
      y: -1.5,
    });
    expect(next.scale[1]).toBeCloseTo(2);
    expect(next.position[1]).toBeCloseTo(-0.5);
  });

  it("resizes both axes from a corner and keeps the opposite corner fixed", () => {
    const next = applyOverlayBoxDrag(start("se", { x: 0.5, y: -0.5 }), {
      x: 1.5,
      y: -1.5,
    });
    expect(next.scale[0]).toBeCloseTo(2);
    expect(next.scale[1]).toBeCloseTo(2);
    expect(next.position[0]).toBeCloseTo(0.5);
    expect(next.position[1]).toBeCloseTo(-0.5);
  });

  it("resizes a mirrored element from the dragged edge and keeps it mirrored", () => {
    const east = applyOverlayBoxDrag(start("e", { x: 0.5, y: 0 }, { scale: [-1, 1, 1] }), { x: 0.9, y: 0 });
    expect(east.scale[0]).toBeCloseTo(-1.4);
    expect(east.scale[1]).toBeCloseTo(1);
    // The west edge, at -0.5, stays.
    expect(east.position[0] - 0.7).toBeCloseTo(-0.5);
    const north = applyOverlayBoxDrag(start("n", { x: 0, y: 0.5 }, { scale: [-1, 1, 1] }), { x: 0, y: 0.7 });
    expect(north.scale[0]).toBeCloseTo(-1);
    expect(north.scale[1]).toBeCloseTo(1.2);
    const corner = applyOverlayBoxDrag(start("sw", { x: -0.5, y: -0.5 }, { scale: [-1, -2, 1] }), { x: -0.7, y: -1.5 });
    expect(corner.scale[0]).toBeCloseTo(-1.2);
    expect(corner.scale[1]).toBeCloseTo(-2.5);
  });

  it("puts a mirrored element's handles on the sides they drag", () => {
    const { scene, engine } = createTestEngine();
    scene.activeCamera = new FreeCamera("cam", new Vector3(0, 0, -10), scene);
    const layer = new UtilityLayerRenderer(scene);
    const mesh = MeshBuilder.CreatePlane("actor", { size: 1 }, scene);
    const box = createOverlayTransformBox(layer, scene);
    for (const [x, y] of [[-1, 1], [1, -1], [-1, -1]] as const) {
      mesh.scaling.set(x, y, 1);
      mesh.computeWorldMatrix(true);
      box.attachTo(mesh);
      const at = (id: string) => { const handle = layer.utilityLayerScene.getMeshByName(`overlay-box-handle-${id}`)!; handle.computeWorldMatrix(true); return handle.getAbsolutePosition(); };
      expect(at("e").x).toBeCloseTo(0.5);
      expect(at("n").y).toBeCloseTo(0.5);
    }
    box.dispose();
    scene.dispose();
    engine.dispose();
  });

  it.each([[-1, 1, 0, 0], [1, -1, 0, 0], [-1, -1, 0, 0], [-1, 1, 0.5, 0.3]] as const)("resizes an element from the side each handle is drawn on under a parent mirrored by %s, %s and turned by %s, itself by %s", (x, y, parentTurn, turn) => {
    const { scene, engine } = createTestEngine();
    scene.activeCamera = new FreeCamera("cam", new Vector3(0, 0, -10), scene);
    const layer = new UtilityLayerRenderer(scene);
    const parent = MeshBuilder.CreatePlane("parent", { size: 1 }, scene);
    parent.scaling.set(x, y, 1);
    parent.rotation.z = parentTurn;
    const box = createOverlayTransformBox(layer, scene);
    const sides = (["n", "e", "s", "w"] as const).map((id) => {
      const mesh = MeshBuilder.CreatePlane("actor", { size: 1 }, scene);
      mesh.parent = parent;
      mesh.rotation.z = turn;
      mesh.computeWorldMatrix(true);
      box.attachTo(mesh);
      const handle = layer.utilityLayerScene.getMeshByName(`overlay-box-handle-${id}`)!;
      handle.computeWorldMatrix(true);
      const at = handle.getAbsolutePosition();
      // Pulled out from its side, 0.5 off the centre, to 0.9.
      const outwards = new Vector3(at.x, at.y, 0).normalize();
      dragOf(handle).onDragStartObservable.notifyObservers(dragAt(outwards.x * 0.5, outwards.y * 0.5));
      dragOf(handle).onDragObservable.notifyObservers(dragAt(outwards.x * 0.9, outwards.y * 0.9));
      dragOf(handle).onDragEndObservable.notifyObservers(dragAt(outwards.x * 0.9, outwards.y * 0.9));
      mesh.computeWorldMatrix(true);
      const reach = mesh.getBoundingInfo().boundingBox.vectorsWorld.map((corner) => Vector3.Dot(corner, outwards));
      return [Math.min(...reach), Math.max(...reach)].map((edge) => Math.round(edge * 1000) / 1000);
    });
    // The side under the handle follows it, and the one across stays.
    expect(sides).toEqual([[-0.5, 0.9], [-0.5, 0.9], [-0.5, 0.9], [-0.5, 0.9]]);
    box.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("clamps scale to a positive minimum instead of flipping through zero", () => {
    const next = applyOverlayBoxDrag(start("e", { x: 0.5, y: 0 }), {
      x: -4,
      y: 0,
    });
    expect(next.scale[0]).toBeCloseTo(OVERLAY_BOX_MIN_SCALE);
    expect(next.scale[0]).toBeGreaterThan(0);
    expect(next.scale[1]).toBeCloseTo(1);
  });

  it("snaps resulting scale when snap is enabled", () => {
    const next = applyOverlayBoxDrag(
      start("e", { x: 0.5, y: 0 }),
      { x: 0.9, y: 0 },
      { enabled: true, translate: 1, rotateDeg: 15, scale: 0.5 },
    );
    expect(next.scale[0]).toBeCloseTo(1.5);
  });

  it.each([
    { edge: "e", from: { x: 0.5, y: 0.3 }, to: { x: 0.9, y: 0.35 }, before: { position: [0, 0.3, 5], scale: [1, 1.1, 1] }, position: [0.25, 0.3], scale: [1.5, 1.1] },
    { edge: "s", from: { x: 0.2, y: -0.5 }, to: { x: 0.25, y: -0.9 }, before: { position: [0.2, 0, 5], scale: [1.1, 1, 1] }, position: [0.2, -0.25], scale: [1.1, 1.5] },
  ] as const)("snaps only the axis the $edge edge moves, leaving the other's size and place", ({ edge, from, to, before, position, scale }) => {
    const next = applyOverlayBoxDrag(
      start(edge, from, { position: [...before.position], scale: [...before.scale] }),
      to,
      { enabled: true, translate: 1, rotateDeg: 15, scale: 0.5 },
    );
    for (const axis of [0, 1] as const) {
      expect(next.scale[axis]).toBeCloseTo(scale[axis]);
      expect(next.position[axis]).toBeCloseTo(position[axis]);
    }
  });

  it("keeps the opposite local edge fixed when the box is already rotated", () => {
    const next = applyOverlayBoxDrag(
      start("e", { x: 0, y: 0.5 }, { rotationZ: Math.PI / 2 }),
      { x: 0, y: 1.5 },
    );
    expect(next.rotationZ).toBeCloseTo(Math.PI / 2);
    expect(next.scale[0]).toBeCloseTo(2);
    expect(next.scale[1]).toBeCloseTo(1);
    expect(next.position[0]).toBeCloseTo(0);
    expect(next.position[1]).toBeCloseTo(0.5);
    expect(next.position[2]).toBe(5);
  });
});

describe("applyOverlayBoxDrag linked resize", () => {
  const linked = (
    gesture: OverlayBoxDragStart["gesture"],
    pointer: { x: number; y: number },
    scale: [number, number, number],
  ): OverlayBoxDragStart => ({ ...start(gesture, pointer, { scale }), linked: true });

  it("scales Y with an east drag about the box's vertical centre and keeps Z", () => {
    const next = applyOverlayBoxDrag(linked("e", { x: 0.5, y: 0 }, [1, 2, 3]), { x: 1.5, y: 0.4 });
    expect(next.scale[0]).toBeCloseTo(2);
    expect(next.scale[1]).toBeCloseTo(4);
    expect(next.scale[2]).toBe(3);
    expect(next.position[0]).toBeCloseTo(0.5);
    expect(next.position[1]).toBeCloseTo(0);
  });

  it("scales X with a north drag about the box's horizontal centre", () => {
    const next = applyOverlayBoxDrag(linked("n", { x: 0, y: 0.5 }, [2, 1, 1]), { x: 0, y: 1.5 });
    expect(next.scale[0]).toBeCloseTo(4);
    expect(next.scale[1]).toBeCloseTo(2);
    expect(next.position[0]).toBeCloseTo(0);
    expect(next.position[1]).toBeCloseTo(0.5);
  });

  it("keeps the aspect ratio from a corner and the opposite corner fixed", () => {
    // Box x [-0.5, 0.5], y [-1, 1]; the pointer is off the diagonal.
    const next = applyOverlayBoxDrag(linked("se", { x: 0.5, y: -1 }, [1, 2, 1]), { x: 1.5, y: -1.2 });
    expect(next.scale[0]).toBeCloseTo(1.28);
    expect(next.scale[1]).toBeCloseTo(2.56);
    const northWest = [
      next.position[0] + next.scale[0] * UNIT.minX,
      next.position[1] + next.scale[1] * UNIT.maxY,
    ];
    expect(northWest[0]).toBeCloseTo(-0.5);
    expect(northWest[1]).toBeCloseTo(1);
  });

  it("snaps the dragged axis and scales the other from it", () => {
    const next = applyOverlayBoxDrag(
      linked("e", { x: 0.5, y: 0 }, [1, 2, 1]),
      { x: 0.9, y: 0 },
      { enabled: true, translate: 1, rotateDeg: 15, scale: 0.5 },
    );
    expect(next.scale[0]).toBeCloseTo(1.5);
    expect(next.scale[1]).toBeCloseTo(3);
  });
});

describe("applyOverlayBoxDrag rotate", () => {
  it("applies Z rotation about the visual center from the pointer atan2 delta", () => {
    const next = applyOverlayBoxDrag(start("rotate", { x: 1, y: 0 }), {
      x: 0,
      y: 1,
    });
    expect(next.rotationZ).toBeCloseTo(Math.PI / 2);
    expect(next.position[0]).toBeCloseTo(0);
    expect(next.position[1]).toBeCloseTo(0);
    expect(next.position[2]).toBe(5);
    expect(next.scale).toEqual([1, 1, 1]);
  });

  it("orbits XY when the mesh origin is not the visual center", () => {
    const bounds: OverlayBoxLocalBounds = {
      minX: 0,
      maxX: 2,
      minY: -0.5,
      maxY: 0.5,
    };
    const next = applyOverlayBoxDrag(
      start("rotate", { x: 3, y: 0 }, {}, bounds),
      { x: 1, y: 2 },
    );
    expect(next.rotationZ).toBeCloseTo(Math.PI / 2);
    expect(next.position[0]).toBeCloseTo(1);
    expect(next.position[1]).toBeCloseTo(-1);
    expect(next.position[2]).toBe(5);
  });

  it("snaps rotation to rotateDeg steps", () => {
    const next = applyOverlayBoxDrag(
      start("rotate", { x: 1, y: 0 }),
      { x: Math.cos(0.2), y: Math.sin(0.2) },
      { enabled: true, translate: 1, rotateDeg: 15, scale: 0.25 },
    );
    expect(next.rotationZ).toBeCloseTo((15 * Math.PI) / 180);
  });
});

const handles: Array<{
  engine: { dispose: () => void };
  scene: { dispose: () => void };
}> = [];

function createHandle() {
  const handle = createTestEngine();
  handles.push(handle);
  return handle;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (handles.length > 0) {
    const handle = handles.pop();
    handle?.scene.dispose();
    handle?.engine.dispose();
  }
});

function dragOf(mesh: AbstractMesh | null): PointerDragBehavior {
  const behavior = mesh?.behaviors.find((entry) => entry.name === "PointerDrag");
  if (!behavior || !("onDragStartObservable" in behavior)) {
    throw new Error(`expected PointerDrag on ${mesh?.name ?? "missing mesh"}`);
  }
  return behavior as PointerDragBehavior;
}

function dragAt(x: number, y: number) {
  return {
    dragPlanePoint: new Vector3(x, y, 0),
    pointerId: 1,
    pointerInfo: null,
    delta: Vector3.Zero(),
    dragPlaneNormal: Vector3.Forward(),
    dragDistance: 0,
  };
}

describe("createOverlayTransformBox", () => {
  it("builds an interior, eight resize handles, and a rotation knob above the box", () => {
    const { scene } = createHandle();
    const layer = new UtilityLayerRenderer(scene);
    const mesh = MeshBuilder.CreatePlane("actor", { size: 1 }, scene);
    const box = createOverlayTransformBox(layer, scene);
    box.attachTo(mesh);
    const util = layer.utilityLayerScene;
    expect(util.getMeshByName("overlay-box-interior")).not.toBeNull();
    expect(util.getMeshByName("overlay-box-handle-e")).not.toBeNull();
    expect(util.getMeshByName("overlay-box-handle-se")).not.toBeNull();
    expect(util.getMeshByName("overlay-box-rotate")).not.toBeNull();
    const rotate = util.getMeshByName("overlay-box-rotate")!;
    const interior = util.getMeshByName("overlay-box-interior")!;
    rotate.computeWorldMatrix(true);
    interior.computeWorldMatrix(true);
    expect(rotate.getAbsolutePosition().y).toBeGreaterThan(
      interior.getAbsolutePosition().y + interior.getBoundingInfo().boundingBox.extendSizeWorld.y,
    );
    expect(interior.visibility).toBe(0);
    expect(interior.isVisible).toBe(true);
    expect(interior.isPickable).toBe(true);
    const north = util.getMeshByName("overlay-box-handle-n")!;
    north.computeWorldMatrix(true);
    expect(rotate.getAbsolutePosition().z).toBeLessThan(
      north.getAbsolutePosition().z,
    );
    box.dispose();
    layer.dispose();
  });

  it("sizes pick handles from canvas CSS height so they stay 44px with 1/4 visuals", () => {
    const { scene, engine } = createHandle();
    const camera = new FreeCamera("cam", new Vector3(0, 0, -10), scene);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoTop = 4.5;
    camera.orthoBottom = -4.5;
    scene.activeCamera = camera;
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(400);
    vi.spyOn(engine, "getRenderingCanvas").mockReturnValue({
      clientHeight: 100,
    } as HTMLCanvasElement);
    const layer = new UtilityLayerRenderer(scene);
    const mesh = MeshBuilder.CreatePlane("actor", { size: 1 }, scene);
    const box = createOverlayTransformBox(layer, scene);
    box.attachTo(mesh);
    const pick = (44 / 100) * 9;
    const handle = layer.utilityLayerScene.getMeshByName("overlay-box-handle-e")!;
    expect(handle.scaling.x).toBeCloseTo(pick);
    expect(handle.scaling.x).not.toBeCloseTo((44 / 400) * 9);
    expect(handle.isPickable).toBe(true);
    expect(handle.visibility).toBe(0);
    const visual = handle.getChildMeshes(false).find((child) =>
      child.name.endsWith("-visual"),
    );
    expect(visual).toBeDefined();
    expect(visual!.isPickable).toBe(false);
    expect(visual!.scaling.x).toBeCloseTo(0.25);
    const knob = layer.utilityLayerScene.getMeshByName("overlay-box-rotate")!;
    expect(knob.visibility).toBe(0);
    expect(knob.scaling.x).toBeCloseTo(pick);
    const knobVisual = knob.getChildMeshes(false).find((child) =>
      child.name.endsWith("-visual"),
    );
    expect(knobVisual?.scaling.x).toBeCloseTo(0.25);
    const stem = layer.utilityLayerScene.getMeshByName("overlay-box-rotate-stem")!;
    const expectStemFromBoxTopToKnob = () => {
      const knobY = knob.computeWorldMatrix(true).getTranslation().y;
      stem.computeWorldMatrix(true);
      const span = stem.getBoundingInfo().boundingBox;
      expect(span.minimumWorld.y).toBeCloseTo(0.5);
      expect(span.maximumWorld.y).toBeCloseTo(knobY);
      return knobY;
    };
    const before = expectStemFromBoxTopToKnob();
    vi.spyOn(engine, "getRenderingCanvas").mockReturnValue({
      clientHeight: 200,
    } as HTMLCanvasElement);
    box.attachTo(mesh);
    expect(expectStemFromBoxTopToKnob()).toBeLessThan(before);
    box.dispose();
    layer.dispose();
  });

  describe("per-frame layout", () => {
    const boxOf = (layer: UtilityLayerRenderer) => {
      const util = layer.utilityLayerScene;
      // A rendered frame starts a new render id before the overlay lays out.
      const frame = () => {
        layer.originalScene.incrementRenderId();
        util.onBeforeRenderObservable.notifyObservers(util);
      };
      const boxScale = util.getTransformNodeByName("overlay-box-scale")!;
      return { frame, boxScale, util };
    };

    it("follows a visual's scale and geometry that change while the attached mesh stays put", () => {
      const { scene } = createHandle();
      const layer = new UtilityLayerRenderer(scene);
      const origin = MeshBuilder.CreatePlane("origin", { size: 1 }, scene);
      origin.metadata = { editorPickProxy: true };
      const visual = MeshBuilder.CreatePlane("visual", { size: 1 }, scene);
      visual.parent = origin;
      const box = createOverlayTransformBox(layer, scene);
      box.attachTo(origin, [visual]);
      const { frame, boxScale } = boxOf(layer);
      frame();
      expect(boxScale.scaling.asArray()).toEqual([1, 1, 1]);

      visual.scaling.x = 3;
      frame();
      expect(boxScale.scaling.x).toBeCloseTo(3);

      visual.markVerticesDataAsUpdatable(VertexBuffer.PositionKind, true);
      visual.updateVerticesData(
        VertexBuffer.PositionKind,
        [-1, -0.25, 0, 1, -0.25, 0, 1, 0.25, 0, -1, 0.25, 0],
        true,
        false,
      );
      visual.refreshBoundingInfo();
      frame();
      expect(boxScale.scaling.x).toBeCloseTo(6);
      expect(boxScale.scaling.y).toBeCloseTo(0.5);
      box.dispose();
      layer.dispose();
    });

    it("leaves an idle selection's world matrices alone and still follows a move of the origin or an ancestor", () => {
      const { scene } = createHandle();
      const layer = new UtilityLayerRenderer(scene);
      const ancestor = MeshBuilder.CreatePlane("ancestor", { size: 1 }, scene);
      const origin = MeshBuilder.CreatePlane("origin", { size: 1 }, scene);
      origin.metadata = { editorPickProxy: true };
      origin.parent = ancestor;
      const visual = MeshBuilder.CreatePlane("visual", { size: 1 }, scene);
      visual.parent = origin;
      const box = createOverlayTransformBox(layer, scene);
      box.attachTo(origin, [visual]);
      const { frame, util } = boxOf(layer);
      const root = util.getTransformNodeByName("overlay-box-root")!;
      frame();
      const flags = () => [ancestor, origin, visual].map((mesh) => mesh.getWorldMatrix().updateFlag);
      const idle = flags();
      frame();
      frame();
      expect(flags()).toEqual(idle);

      origin.position.x = 4;
      frame();
      expect(root.position.x).toBeCloseTo(4);
      ancestor.position.y = 2;
      frame();
      expect(root.position.x).toBeCloseTo(4);
      expect(root.position.y).toBeCloseTo(2);
      box.dispose();
      layer.dispose();
    });

    it("re-lays out a 2D text wrap plane that is rebuilt without moving", () => {
      const { scene } = createHandle();
      const layer = new UtilityLayerRenderer(scene);
      const text = MeshBuilder.CreatePlane("text", { width: 2, height: 0.64 }, scene);
      text.metadata = { text2d: true, text2dWrapWidth: 200, text2dWrapHeight: 64 };
      const box = createOverlayTransformBox(layer, scene);
      box.attachTo(text, [text]);
      const { frame, boxScale } = boxOf(layer);
      frame();
      expect(boxScale.scaling.x).toBeCloseTo(2);
      text.setVerticesData(
        VertexBuffer.PositionKind,
        [-2, -0.32, 0, 2, -0.32, 0, 2, 0.32, 0, -2, 0.32, 0],
        true,
      );
      frame();
      expect(boxScale.scaling.x).toBeCloseTo(4);
      box.dispose();
      layer.dispose();
    });

    it("resizes the handles to a zoom change on a later frame", () => {
      const { scene, engine } = createHandle();
      const camera = new FreeCamera("cam", new Vector3(0, 0, -10), scene);
      camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
      camera.orthoTop = 4.5;
      camera.orthoBottom = -4.5;
      scene.activeCamera = camera;
      vi.spyOn(engine, "getRenderingCanvas").mockReturnValue({
        clientHeight: 100,
      } as HTMLCanvasElement);
      const layer = new UtilityLayerRenderer(scene);
      const mesh = MeshBuilder.CreatePlane("actor", { size: 1 }, scene);
      const box = createOverlayTransformBox(layer, scene);
      box.attachTo(mesh);
      const { frame, util } = boxOf(layer);
      const handle = util.getMeshByName("overlay-box-handle-e")!;
      const before = handle.scaling.x;
      camera.orthoTop = 9;
      camera.orthoBottom = -9;
      frame();
      expect(handle.scaling.x).toBeCloseTo(before * 2);
      box.dispose();
      layer.dispose();
    });
  });

  // A press right after a new selection, before the next frame draws, must hit the box where it now is: picks read
  // world matrices, which Babylon keeps for the rest of the render they were computed in.
  it("is picked where it was attached last, before the next frame draws", () => {
    const { scene } = createHandle();
    const layer = new UtilityLayerRenderer(scene);
    const util = layer.utilityLayerScene;
    const first = MeshBuilder.CreatePlane("first", { size: 1 }, scene);
    first.position.x = -5;
    const second = MeshBuilder.CreatePlane("second", { size: 1 }, scene);
    second.position.x = 5;
    const box = createOverlayTransformBox(layer, scene);
    box.attachTo(first);
    // The frame that draws the first box computes its world matrices.
    util.incrementRenderId();
    for (const mesh of util.meshes) mesh.computeWorldMatrix();
    box.attachTo(second);
    const pickedAt = (x: number) => util.pickWithRay(new Ray(new Vector3(x, 0, -10), Vector3.Forward(), 100))?.pickedMesh?.name ?? null;
    expect(pickedAt(-5)).toBeNull();
    expect(pickedAt(5)).toBe("overlay-box-interior");
    box.dispose();
    layer.dispose();
  });

  it("moves the attached mesh when the interior is dragged", () => {
    const { scene } = createHandle();
    const layer = new UtilityLayerRenderer(scene);
    const mesh = MeshBuilder.CreatePlane("actor", { size: 1 }, scene);
    const box = createOverlayTransformBox(layer, scene);
    box.attachTo(mesh);
    const interior = layer.utilityLayerScene.getMeshByName("overlay-box-interior");
    const drag = dragOf(interior);
    drag.onDragStartObservable.notifyObservers(dragAt(0, 0));
    drag.onDragObservable.notifyObservers(dragAt(2, 3));
    drag.onDragEndObservable.notifyObservers(dragAt(2, 3));
    expect(mesh.position.x).toBeCloseTo(2);
    expect(mesh.position.y).toBeCloseTo(3);
    expect(mesh.position.z).toBeCloseTo(0);
    expect(box.isDragging()).toBe(false);
    box.dispose();
    layer.dispose();
  });

  it("draws and takes nothing as an outline (its bounds outline shows it), until it is attached to edit again", () => {
    const { scene } = createHandle();
    const layer = new UtilityLayerRenderer(scene);
    const mesh = MeshBuilder.CreatePlane("actor", { size: 1 }, scene);
    const onDragStart = vi.fn(), onDragEnd = vi.fn();
    const box = createOverlayTransformBox(layer, scene, { onDragStart, onDragEnd });
    box.attachTo(mesh, [], "outline");
    const util = layer.utilityLayerScene;
    const parts = ["interior", "rotate", "rotate-stem", ...["n", "s", "e", "w", "ne", "nw", "se", "sw"].map((id) => `handle-${id}`)];
    // Babylon picks only enabled meshes, so the viewport's hit test misses the outline and its own tap, pan and marquee run.
    const enabled = () => parts.map((part) => util.getMeshByName(`overlay-box-${part}`)!.isEnabled());
    expect(util.getMeshByName("overlay-box-frame")!.isEnabled()).toBe(false);
    expect(enabled()).toEqual(parts.map(() => false));
    for (const part of ["interior", "rotate", "handle-ne"]) {
      const drag = dragOf(util.getMeshByName(`overlay-box-${part}`));
      drag.onDragStartObservable.notifyObservers(dragAt(0.5, 0.5));
      drag.onDragObservable.notifyObservers(dragAt(2, 3));
      drag.onDragEndObservable.notifyObservers(dragAt(2, 3));
    }
    expect([mesh.position.x, mesh.position.y, mesh.scaling.x, mesh.scaling.y]).toEqual([0, 0, 1, 1]);
    expect(mesh.rotationQuaternion).toBeNull();
    expect(box.isDragging()).toBe(false);
    expect(onDragStart).not.toHaveBeenCalled();
    expect(onDragEnd).not.toHaveBeenCalled();
    box.attachTo(mesh);
    expect(enabled()).toEqual(parts.map(() => true));
    expect(util.getMeshByName("overlay-box-frame")!.isEnabled()).toBe(true);
    box.dispose();
    layer.dispose();
  });

  it("hides only its frame while Show Outlines is off: the handles still show and drag", () => {
    const { scene } = createHandle();
    const layer = new UtilityLayerRenderer(scene);
    const mesh = MeshBuilder.CreatePlane("actor", { size: 1 }, scene);
    const box = createOverlayTransformBox(layer, scene);
    box.attachTo(mesh);
    const util = layer.utilityLayerScene;
    const frame = util.getMeshByName("overlay-box-frame")!;
    box.setFrameVisible(false);
    expect(frame.isEnabled()).toBe(false);
    // A later attach keeps it hidden.
    box.attachTo(mesh, [], "move");
    box.attachTo(mesh);
    expect(frame.isEnabled()).toBe(false);
    expect(util.getMeshByName("overlay-box-handle-e")!.isEnabled()).toBe(true);
    const drag = dragOf(util.getMeshByName("overlay-box-interior"));
    drag.onDragStartObservable.notifyObservers(dragAt(0, 0));
    drag.onDragObservable.notifyObservers(dragAt(2, 1));
    drag.onDragEndObservable.notifyObservers(dragAt(2, 1));
    expect([mesh.position.x, mesh.position.y]).toEqual([2, 1]);
    box.setFrameVisible(true);
    expect(frame.isEnabled()).toBe(true);
    box.dispose();
    layer.dispose();
  });

  it("frames a placed element smaller than 24 px, a 0 × 0 one included, with a 24 px outline centred on it", () => {
    const { scene, engine } = createHandle();
    const camera = new FreeCamera("cam", new Vector3(0, 0, -10), scene);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoTop = 450;
    camera.orthoBottom = -450;
    scene.activeCamera = camera;
    vi.spyOn(engine, "getRenderingCanvas").mockReturnValue({ clientHeight: 900 } as HTMLCanvasElement);
    const layer = new UtilityLayerRenderer(scene);
    const box = createOverlayTransformBox(layer, scene);
    const frame = layer.utilityLayerScene.getMeshByName("overlay-box-frame")!;
    const frameRect = () => {
      frame.computeWorldMatrix(true);
      frame.refreshBoundingInfo(false, false);
      const { minimumWorld: min, maximumWorld: max } = frame.getBoundingInfo().boundingBox;
      return [(min.x + max.x) / 2, (min.y + max.y) / 2, max.x - min.x, max.y - min.y].map((value) => Math.round(value * 1000) / 1000);
    };
    // 900 CSS px show 900 layer pixels: 24 px is 24 of them.
    const empty = MeshBuilder.CreatePlane("empty", { size: 1 }, scene);
    empty.position.set(100, 200, 0);
    empty.scaling.set(0, 0, 1);
    box.attachTo(empty, [], "outline");
    expect(frameRect()).toEqual([100, 200, 24, 24]);
    // A zero-height line keeps its width.
    empty.scaling.set(300, 0, 1);
    box.attachTo(empty, [], "outline");
    expect(frameRect()).toEqual([100, 200, 300, 24]);
    // Free, the frame is the element's own rectangle.
    const small = MeshBuilder.CreatePlane("small", { size: 1 }, scene);
    small.scaling.set(10, 10, 1);
    box.attachTo(small);
    expect(frameRect()).toEqual([0, 0, 10, 10]);
    box.dispose();
    layer.dispose();
  });

  it("moves, resizes and rotates a render-transformed actor, and one under a render-transformed parent, as without one", () => {
    const turned = renderTransformOf({ rotation: 30, translation: [2, 1], scale: [1.5, 0.8], shear: [10, 0] });
    /** Every gesture on a free actor and on a child of a turned, scaled parent; the poses they write. */
    const run = (transformed: boolean) => {
      const { scene } = createHandle();
      const layer = new UtilityLayerRenderer(scene);
      const free = MeshBuilder.CreatePlane("free", { size: 1 }, scene);
      free.position.set(-2, 1, 0);
      free.scaling.set(2, 1, 1);
      free.rotationQuaternion = Quaternion.RotationAxis(Vector3.Forward(), 0.3);
      const parent = MeshBuilder.CreatePlane("parent", { size: 1 }, scene);
      parent.position.set(3, 0, 0);
      parent.scaling.set(2, 2, 1);
      parent.rotationQuaternion = Quaternion.RotationAxis(Vector3.Forward(), 0.4);
      const child = MeshBuilder.CreatePlane("child", { size: 1 }, scene);
      child.parent = parent;
      child.position.set(0.25, 0.1, 0);
      child.scaling.set(0.5, 0.5, 1);
      if (transformed) {
        setNodeRenderTransform(free, { actor: turned });
        setNodeRenderTransform(parent, { actor: turned });
        setNodeRenderTransform(child, { actor: turned });
      }
      const box = createOverlayTransformBox(layer, scene);
      const util = layer.utilityLayerScene;
      const gesture = (part: string, from: [number, number], to: [number, number]) => {
        const drag = dragOf(util.getMeshByName(`overlay-box-${part}`));
        drag.onDragStartObservable.notifyObservers(dragAt(...from));
        drag.onDragObservable.notifyObservers(dragAt(...to));
        drag.onDragEndObservable.notifyObservers(dragAt(...to));
        // A frame passes: the render transform follows the new pose.
        syncSceneRenderTransforms(scene);
      };
      const poses: number[][] = [];
      for (const [mesh, at] of [[free, [-2, 1]], [child, [3.4, 0.6]]] as const) {
        box.attachTo(mesh);
        gesture("interior", [at[0], at[1]], [at[0] + 0.7, at[1] - 0.4]);
        const east = util.getMeshByName("overlay-box-handle-e")!.computeWorldMatrix(true).getTranslation();
        gesture("handle-e", [east.x, east.y], [east.x + 0.6, east.y + 0.2]);
        const knob = util.getMeshByName("overlay-box-rotate")!.computeWorldMatrix(true).getTranslation();
        gesture("rotate", [knob.x, knob.y], [knob.x - 1, knob.y - 0.5]);
        const q = mesh.rotationQuaternion!;
        poses.push([mesh.position.x, mesh.position.y, q.z, q.w, mesh.scaling.x, mesh.scaling.y]);
      }
      box.dispose();
      layer.dispose();
      return poses;
    };
    const plain = run(false), transformed = run(true);
    plain.flat().forEach((value, index) => expect(transformed.flat()[index]).toBeCloseTo(value, 6));
    // The gestures did change the poses.
    expect(plain[0]![0]).not.toBeCloseTo(-2, 2);
  });

  it("resizes with the east handle without moving Z", () => {
    const { scene } = createHandle();
    const layer = new UtilityLayerRenderer(scene);
    const mesh = MeshBuilder.CreatePlane("actor", { size: 1 }, scene);
    mesh.position.z = 4;
    const box = createOverlayTransformBox(layer, scene);
    box.attachTo(mesh);
    const handle = layer.utilityLayerScene.getMeshByName("overlay-box-handle-e");
    const drag = dragOf(handle);
    drag.onDragStartObservable.notifyObservers(dragAt(0.5, 0));
    drag.onDragObservable.notifyObservers(dragAt(1.5, 0));
    expect(mesh.scaling.x).toBeCloseTo(2);
    expect(mesh.position.x).toBeCloseTo(0.5);
    expect(mesh.position.z).toBeCloseTo(4);
    box.dispose();
    layer.dispose();
  });

  it("rotates around Z from the rotation knob", () => {
    const { scene } = createHandle();
    const layer = new UtilityLayerRenderer(scene);
    const mesh = MeshBuilder.CreatePlane("actor", { size: 1 }, scene);
    const box = createOverlayTransformBox(layer, scene);
    box.attachTo(mesh);
    const knob = layer.utilityLayerScene.getMeshByName("overlay-box-rotate");
    const drag = dragOf(knob);
    drag.onDragStartObservable.notifyObservers(dragAt(1, 0));
    drag.onDragObservable.notifyObservers(dragAt(0, 1));
    const euler = mesh.rotationQuaternion!.toEulerAngles();
    expect(euler.z).toBeCloseTo(Math.PI / 2);
    expect(mesh.position.x).toBeCloseTo(0);
    expect(mesh.position.y).toBeCloseTo(0);
    box.dispose();
    layer.dispose();
  });

  it("keeps a 3D actor's X/Y tilt when the box moves and rotates it", () => {
    const { scene } = createHandle();
    const layer = new UtilityLayerRenderer(scene);
    const mesh = MeshBuilder.CreateBox("actor", { size: 1 }, scene);
    mesh.rotationQuaternion = Quaternion.FromEulerAngles(0.4, -0.7, 0.2);
    const box = createOverlayTransformBox(layer, scene);
    box.attachTo(mesh);
    const interior = dragOf(layer.utilityLayerScene.getMeshByName("overlay-box-interior"));
    interior.onDragStartObservable.notifyObservers(dragAt(0, 0));
    interior.onDragObservable.notifyObservers(dragAt(2, 0));
    interior.onDragEndObservable.notifyObservers(dragAt(2, 0));
    let euler = mesh.rotationQuaternion!.toEulerAngles();
    expect([euler.x, euler.y, euler.z].map((v) => Number(v.toFixed(5)))).toEqual([0.4, -0.7, 0.2]);

    writeOverlayBoxTransform(mesh, {
      position: [mesh.position.x, mesh.position.y, mesh.position.z],
      rotationZ: 1.1,
      scale: [1, 1, 1],
    });
    euler = mesh.rotationQuaternion!.toEulerAngles();
    expect(euler.x).toBeCloseTo(0.4);
    expect(euler.y).toBeCloseTo(-0.7);
    expect(euler.z).toBeCloseTo(1.1);
    box.dispose();
    layer.dispose();
  });
});

describe("gizmo host overlay-box manipulator", () => {
  it("does not attach TRS gizmos and keeps the default host on axis gizmos", () => {
    const { scene } = createHandle();
    const mesh = MeshBuilder.CreatePlane("actor", { size: 1 }, scene);
    const overlay = createGizmoHost(scene, { manipulator: "overlay-box" });
    overlay.attachTo(mesh);
    expect(overlay.attachedMesh()).toBe(mesh);
    expect(overlay.positionGizmo.attachedMesh).toBeNull();
    expect(overlay.rotationGizmo.attachedMesh).toBeNull();
    expect(overlay.scaleGizmo.attachedMesh).toBeNull();
    overlay.dispose();

    const trs = createGizmoHost(scene, { tool: "translate" });
    trs.attachTo(mesh);
    expect(trs.positionGizmo.attachedMesh).toBe(mesh);
    trs.dispose();
  });

  it("hitTests true when the utility-layer pick hits the box", () => {
    const { scene } = createHandle();
    const mesh = MeshBuilder.CreatePlane("actor", { size: 1 }, scene);
    const overlay = createGizmoHost(scene, { manipulator: "overlay-box" });
    overlay.attachTo(mesh);
    vi.spyOn(Scene.prototype, "pick").mockReturnValue({ hit: true } as never);
    expect(overlay.hitTest(10, 10)).toBe(true);
    overlay.dispose();
  });

  it("moves, resizes, and Z-rotates through the host utility layer", () => {
    const { scene } = createHandle();
    const mesh = MeshBuilder.CreatePlane("actor", { size: 1 }, scene);
    const overlay = createGizmoHost(scene, { manipulator: "overlay-box" });
    overlay.attachTo(mesh);
    const util = overlay.positionGizmo.gizmoLayer.utilityLayerScene;

    const interior = util.getMeshByName("overlay-box-interior");
    const move = dragOf(interior);
    move.onDragStartObservable.notifyObservers(dragAt(0, 0));
    move.onDragObservable.notifyObservers(dragAt(2, 0));
    move.onDragEndObservable.notifyObservers(dragAt(2, 0));
    expect(mesh.position.x).toBeCloseTo(2);
    expect(mesh.scaling.x).toBeCloseTo(1);

    const handle = util.getMeshByName("overlay-box-handle-e");
    const resize = dragOf(handle);
    resize.onDragStartObservable.notifyObservers(dragAt(2.5, 0));
    resize.onDragObservable.notifyObservers(dragAt(3.5, 0));
    expect(mesh.scaling.x).toBeCloseTo(2);
    expect(mesh.position.x).toBeCloseTo(2.5);
    expect(mesh.position.z).toBeCloseTo(0);

    const knob = util.getMeshByName("overlay-box-rotate");
    const rotate = dragOf(knob);
    rotate.onDragStartObservable.notifyObservers(dragAt(3.5, 0));
    rotate.onDragObservable.notifyObservers(dragAt(2.5, 1));
    expect(mesh.rotationQuaternion!.toEulerAngles().z).not.toBe(0);
    overlay.dispose();
  });

  it("keeps the box's proportions while the host's Scale is linked", () => {
    const { scene } = createHandle();
    const mesh = MeshBuilder.CreatePlane("actor", { size: 1 }, scene);
    mesh.scaling.set(1, 2, 1);
    const overlay = createGizmoHost(scene, { manipulator: "overlay-box" });
    overlay.setLinkedScale(true);
    overlay.attachTo(mesh);
    const util = overlay.positionGizmo.gizmoLayer.utilityLayerScene;
    const resize = dragOf(util.getMeshByName("overlay-box-handle-e"));
    resize.onDragStartObservable.notifyObservers(dragAt(0.5, 0));
    resize.onDragObservable.notifyObservers(dragAt(1.5, 0));
    resize.onDragEndObservable.notifyObservers(dragAt(1.5, 0));
    expect(mesh.scaling.x).toBeCloseTo(2);
    expect(mesh.scaling.y).toBeCloseTo(4);
    expect(mesh.scaling.z).toBeCloseTo(1);
    overlay.dispose();
  });
});

describe("overlayBoxLocalBounds", () => {
  it("uses visual AABB and skips pick-proxy meshes", () => {
    const { scene } = createHandle();
    const origin = MeshBuilder.CreateBox("origin", { size: 10 }, scene);
    origin.metadata = { editorPickProxy: true };
    const visual = MeshBuilder.CreatePlane("visual", { size: 1 }, scene);
    visual.parent = origin;
    const bounds = overlayBoxLocalBounds(origin, [origin, visual]);
    expect(bounds.minX).toBeCloseTo(-0.5);
    expect(bounds.maxX).toBeCloseTo(0.5);
    expect(bounds.minY).toBeCloseTo(-0.5);
    expect(bounds.maxY).toBeCloseTo(0.5);
  });

  it("keeps local visual AABB when the origin is rotated", () => {
    const { scene } = createHandle();
    const origin = MeshBuilder.CreateBox("origin", { size: 10 }, scene);
    origin.metadata = { editorPickProxy: true };
    origin.rotation.z = Math.PI / 4;
    const visual = MeshBuilder.CreatePlane("visual", { size: 1 }, scene);
    visual.parent = origin;
    origin.computeWorldMatrix(true);
    visual.computeWorldMatrix(true);
    const bounds = overlayBoxLocalBounds(origin, [origin, visual]);
    expect(bounds.minX).toBeCloseTo(-0.5);
    expect(bounds.maxX).toBeCloseTo(0.5);
    expect(bounds.minY).toBeCloseTo(-0.5);
    expect(bounds.maxY).toBeCloseTo(0.5);
  });

  it("falls back to a 100 px box when every candidate is a pick proxy", () => {
    const { scene } = createHandle();
    const origin = MeshBuilder.CreateBox("origin", { size: 10 }, scene);
    origin.metadata = { editorPickProxy: true };
    const bounds = overlayBoxLocalBounds(origin, [origin]);
    expect(bounds).toEqual({ minX: -50, maxX: 50, minY: -50, maxY: 50 });
  });

  it.each(["2DSliderComponent", "2DRangeSliderComponent"])("frames a %s by its Width and Height, not by a part past its ends", (classId) => {
    const { scene } = createHandle();
    const origin = createUIControl2DMesh(scene, "slider", { classId, properties: { width: 400, height: 60, value: 0, lowerValue: 0, upperValue: 1 } });
    const parts = origin.getChildMeshes().filter((mesh) => mesh.isEnabled());
    parts.at(-1)!.position.x = -200;
    for (const mesh of [origin, ...parts]) mesh.computeWorldMatrix(true);
    expect(Math.min(...parts.map((mesh) => mesh.getBoundingInfo().boundingBox.minimumWorld.x))).toBeLessThan(-200);
    expect(overlayBoxLocalBounds(origin, [origin, ...parts])).toEqual({ minX: -200, maxX: 200, minY: -30, maxY: 30 });
  });

  it("uses only the wrap plane for 2D text, ignoring overflowing glyphs", () => {
    const { scene } = createHandle();
    const origin = MeshBuilder.CreatePlane("text", { width: 2, height: 0.64 }, scene);
    origin.metadata = { text2d: true, text2dWrapWidth: 200, text2dWrapHeight: 64 };
    const glyph = MeshBuilder.CreatePlane("glyph", { size: 4 }, scene);
    glyph.parent = origin;
    origin.computeWorldMatrix(true);
    glyph.computeWorldMatrix(true);
    const bounds = overlayBoxLocalBounds(origin, [origin, glyph]);
    expect(bounds.minX).toBeCloseTo(-1);
    expect(bounds.maxX).toBeCloseTo(1);
    expect(bounds.minY).toBeCloseTo(-0.32);
    expect(bounds.maxY).toBeCloseTo(0.32);
  });
});

describe("overlayBoxLocalBounds for a multi-selection", () => {
  it("frames the visuals of every selected actor in the attached actor's space", () => {
    const { scene } = createHandle();
    const first = MeshBuilder.CreatePlane("first", { size: 1 }, scene);
    const second = MeshBuilder.CreatePlane("second", { size: 1 }, scene);
    second.position.set(4, 2, 0);
    first.computeWorldMatrix(true);
    second.computeWorldMatrix(true);
    const bounds = overlayBoxLocalBounds(first, [first, second]);
    expect(bounds).toMatchObject({ minX: -0.5, maxX: 4.5, minY: -0.5, maxY: 2.5 });
  });

  it("keeps the other actors' visuals when the attached actor is 2D text", () => {
    const { scene } = createHandle();
    const text = MeshBuilder.CreatePlane("text", { width: 2, height: 0.64 }, scene);
    text.metadata = { text2d: true, text2dWrapWidth: 200, text2dWrapHeight: 64 };
    const glyph = MeshBuilder.CreatePlane("glyph", { size: 4 }, scene);
    glyph.parent = text;
    const panel = MeshBuilder.CreatePlane("panel", { size: 1 }, scene);
    panel.position.set(-3, 0, 0);
    for (const mesh of [text, glyph, panel]) mesh.computeWorldMatrix(true);
    const bounds = overlayBoxLocalBounds(text, [text, glyph, panel]);
    expect(bounds.minX).toBeCloseTo(-3.5);
    expect(bounds.maxX).toBeCloseTo(1);
    // The overflowing glyph still does not stretch the frame.
    expect(bounds.maxY).toBeCloseTo(0.5);
  });
});

describe("overlayTextWrapFromResize", () => {
  const close = (wrap: { wrapWidth: number; wrapHeight: number }) => ({ wrapWidth: expect.closeTo(wrap.wrapWidth, 6), wrapHeight: expect.closeTo(wrap.wrapHeight, 6) });
  it("maps E/W scale to wrapWidth and N/S scale to wrapHeight", () => {
    expect(overlayTextWrapFromResize([1, 1, 1], [2, 1, 1], 200, 64)).toEqual(close({ wrapWidth: 400, wrapHeight: 64 }));
    expect(overlayTextWrapFromResize([1, 1, 1], [1, 0.5, 1], 200, 64)).toEqual(close({ wrapWidth: 200, wrapHeight: 32 }));
  });

  it("writes the wrap the resized box draws, keeping the start scale", () => {
    // A 100 px wrap at scale 2 resized to scale 3 draws 300 px: a 150 px wrap at scale 2.
    expect(overlayTextWrapFromResize([2, 1, 1], [3, 1, 1], 100, 40)).toEqual(close({ wrapWidth: 150, wrapHeight: 40 }));
    // A mirrored text keeps its wrap positive.
    expect(overlayTextWrapFromResize([-1, 1, 1], [-2, 1, 1], 100, 40)).toEqual(close({ wrapWidth: 200, wrapHeight: 40 }));
  });
});

describe("writeOverlayBoxTransform text wrap", () => {
  it("stores pending wrap px and inverse-scales only its glyph children", () => {
    const { scene } = createHandle();
    const mesh = MeshBuilder.CreatePlane("text", { width: 2, height: 0.64 }, scene);
    mesh.metadata = { text2d: true, text2dWrapWidth: 200, text2dWrapHeight: 64 };
    const glyph = MeshBuilder.CreatePlane("glyph", { size: 0.32 }, scene);
    glyph.parent = mesh;
    glyph.metadata = { text2dGlyph: true };
    const bold = MeshBuilder.CreatePlane("bold", { size: 0.32 }, scene);
    bold.parent = mesh;
    bold.metadata = { text2dGlyph: true };
    bold.scaling.set(1.08, 1.08, 1);
    // A child actor parented under the text root keeps its authored scale.
    const childActor = MeshBuilder.CreateBox("child-actor", { size: 0.2 }, scene);
    childActor.parent = mesh;
    childActor.scaling.set(3, 3, 3);
    const start: OverlayBoxTransform = { position: [0, 0, 0], rotationZ: 0, scale: [1, 1, 1] };
    writeOverlayBoxTransform(mesh, { position: [0.25, 0, 0], rotationZ: 0, scale: [1.5, 1, 1] }, start);
    writeOverlayBoxTransform(mesh, { position: [0.5, 0, 0], rotationZ: 0, scale: [2, 1, 1] }, start);
    const meta = mesh.metadata as {
      text2dPendingWrap?: { wrapWidth: number; wrapHeight: number };
      text2dDragStartScale?: [number, number, number];
    };
    expect(meta.text2dPendingWrap).toEqual({ wrapWidth: expect.closeTo(400, 6), wrapHeight: expect.closeTo(64, 6) });
    expect(meta.text2dDragStartScale).toEqual([1, 1, 1]);
    expect(mesh.scaling.x).toBeCloseTo(2);
    expect(glyph.scaling.x).toBeCloseTo(0.5);
    expect(glyph.scaling.y).toBeCloseTo(1);
    expect(bold.scaling.x).toBeCloseTo(0.54);
    expect(bold.scaling.y).toBeCloseTo(1.08);
    expect(childActor.scaling.asArray()).toEqual([3, 3, 3]);
  });

  it("reads a text's wrap plane in layer units, which are pixels", () => {
    const { scene } = createHandle();
    // Built without wrap sizes on it: the 100 x 32 unit plane is a 100 x 32 px wrap.
    const mesh = MeshBuilder.CreatePlane("text", { width: 100, height: 32 }, scene);
    mesh.metadata = { text2d: true };
    const start: OverlayBoxTransform = { position: [0, 0, 0], rotationZ: 0, scale: [1, 1, 1] };
    writeOverlayBoxTransform(mesh, { position: [0, 0, 0], rotationZ: 0, scale: [2, 1, 1] }, start);
    const meta = mesh.metadata as { text2dPendingWrap?: { wrapWidth: number; wrapHeight: number } };
    expect(meta.text2dPendingWrap).toEqual({ wrapWidth: expect.closeTo(200, 6), wrapHeight: expect.closeTo(32, 6) });
  });
});

describe("gizmo host overlay-box 2D text resize", () => {
  it("commits wrap metadata on E/W drag and leaves start scale on the metadata", () => {
    const { scene } = createHandle();
    const mesh = MeshBuilder.CreatePlane("text", { width: 2, height: 0.64 }, scene);
    mesh.metadata = { text2d: true, text2dWrapWidth: 200, text2dWrapHeight: 64 };
    const overlay = createGizmoHost(scene, { manipulator: "overlay-box" });
    overlay.attachTo(mesh);
    const util = overlay.positionGizmo.gizmoLayer.utilityLayerScene;
    const handle = util.getMeshByName("overlay-box-handle-e");
    const resize = dragOf(handle);
    resize.onDragStartObservable.notifyObservers(dragAt(1, 0));
    resize.onDragObservable.notifyObservers(dragAt(3, 0));
    const meta = mesh.metadata as {
      text2dPendingWrap?: { wrapWidth: number; wrapHeight: number };
      text2dDragStartScale?: [number, number, number];
    };
    expect(meta.text2dPendingWrap?.wrapWidth).toBeCloseTo(400);
    expect(meta.text2dPendingWrap?.wrapHeight).toBeCloseTo(64);
    expect(meta.text2dDragStartScale).toEqual([1, 1, 1]);
    overlay.dispose();
  });
});

