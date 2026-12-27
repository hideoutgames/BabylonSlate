import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import "@babylonjs/core/Culling/ray";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Scene } from "@babylonjs/core/scene";
import { describe, expect, it } from "vitest";
import { mapCanvasPointer } from "./pick-coords";

describe("mapCanvasPointer", () => {
  it("picks what a preview drew under the pointer when the Engine's canvas has another size and aspect", () => {
    // As in the editor: the shared Engine canvas is 8 x 8 while the preview draws a 2:1 target onto its own canvas.
    const engine = new NullEngine({ renderWidth: 8, renderHeight: 8, textureSize: 16, deterministicLockstep: false, lockstepMaxSteps: 1 });
    const scene = new Scene(engine);
    const camera = new ArcRotateCamera("camera", -Math.PI / 2, Math.PI / 2, 10, Vector3.Zero(), scene);
    camera.fov = Math.PI / 2;
    camera.outputRenderTarget = new RenderTargetTexture("preview", { width: 400, height: 200 }, scene);
    // The vertical half extent at the origin is 10, so the 2:1 view spans x -20 … 20: x 15 is at 7/8 of the width.
    const box = CreateBox("box", { size: 1 }, scene);
    box.position.x = 15;
    box.computeWorldMatrix(true);

    const point = mapCanvasPointer(scene, 700, 200, { width: 800, height: 400 });
    expect(scene.pick(point.x, point.y)?.pickedMesh).toBe(box);
    const centre = mapCanvasPointer(scene, 400, 200, { width: 800, height: 400 });
    expect(scene.pick(centre.x, centre.y)?.hit).toBe(false);
    engine.dispose();
  });
});
