import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collision2DLightOutlines, spriteCollision2DFrame } from "@haptic/assets";
import { createEditorCamera } from "./editor-camera";
import { createSpriteQuad } from "./sprite-quad";
import { projectToCanvas } from "./two-d";

describe("sprite quad", () => {
  let engine: NullEngine;
  let scene: Scene;

  beforeEach(() => {
    engine = new NullEngine({
      renderWidth: 800,
      renderHeight: 600,
      textureSize: 4,
      deterministicLockstep: false,
      lockstepMaxSteps: 1,
    });
    scene = new Scene(engine);
    const camera = createEditorCamera(scene, { mode: "2d", orthoHalfHeight: 5 });
    camera.updateOrthoBounds(800 / 600);
    scene.updateTransformMatrix();
  });

  afterEach(() => {
    scene.dispose();
    engine.dispose();
  });

  it("places a sprite at world +X to the right of the origin", () => {
    const origin = createSpriteQuad(scene, "origin", { pivot: { x: 0.5, y: 0.5 }, width: 100, height: 100 });
    const right = origin.clone("right")!;
    right.position = new Vector3(1, 0, 0);
    scene.updateTransformMatrix();
    expect(right.getAbsolutePosition().x).toBeGreaterThan(origin.getAbsolutePosition().x);
    const originPx = projectToCanvas(scene, origin.position, 800, 600);
    const rightPx = projectToCanvas(scene, right.position, 800, 600);
    expect(originPx && rightPx).toBeTruthy();
    expect(rightPx!.x).toBeGreaterThan(originPx!.x);
  });

  it("places the frame pivot on the mesh origin, matching the sprite's collision frame", () => {
    const frame = {
      // Bottom-center: texture v grows downward, so the quad sits above the origin.
      pivot: { x: 0.5, y: 1 }, width: 100, height: 200,
    };
    // The default Pixels Per Unit, 1: a texel is a unit.
    const quad = createSpriteQuad(scene, "feet", frame);
    quad.refreshBoundingInfo();
    const box = quad.getBoundingInfo().boundingBox;
    expect([box.minimum.x, box.minimum.y, box.maximum.x, box.maximum.y]).toEqual([-50, 0, 50, 200]);
    // A full-image collision box covers the quad exactly.
    const [outline] = collision2DLightOutlines(
      [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "light" }],
      spriteCollision2DFrame({ pivot: frame.pivot, pixelWidth: 100, pixelHeight: 200, pixelsPerUnit: 1 }),
    );
    const xs = outline!.points.filter((_, index) => index % 2 === 0), ys = outline!.points.filter((_, index) => index % 2 === 1);
    expect([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]).toEqual([-50, 0, 50, 200]);
  });
});
