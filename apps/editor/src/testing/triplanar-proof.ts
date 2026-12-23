/**
 * Test-build-only proof that Triplanar reads an image upright and the right way round on every side of a box: a box
 * whose sides are each one repeat of a four-colour image, seen front-on from outside each side through the production
 * scene view. The spec names the colour at the middle of each quadrant.
 */
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { compileMaterialPlan } from "@haptic/render";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import "@haptic/render/babylon-registrations";

const SIZE = 64;
/** Where each side is seen from, and what is up on screen. */
const SIDES: readonly [string, Vector3, Vector3][] = [
  ["front (-Z)", new Vector3(0, 0, -1), Vector3.Up()],
  ["back (+Z)", new Vector3(0, 0, 1), Vector3.Up()],
  ["left (-X)", new Vector3(-1, 0, 0), Vector3.Up()],
  ["right (+X)", new Vector3(1, 0, 0), Vector3.Up()],
  ["top (+Y)", new Vector3(0, 1, 0), new Vector3(0, 0, 1)],
  ["bottom (-Y)", new Vector3(0, -1, 0), new Vector3(0, 0, 1)],
];

export async function runTriplanarProof(): Promise<{ side: string; topLeft: number[]; topRight: number[]; bottomLeft: number[]; bottomRight: number[] }[]> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(SIZE, SIZE);
  const scene = new Scene(engine);
  try {
    // As a Material's texture loads: its first row is the image's top. Green | blue over red | yellow.
    const image = RawTexture.CreateRGBATexture(new Uint8Array([0, 200, 0, 255, 0, 0, 220, 255, 220, 0, 0, 255, 230, 230, 0, 255]), 2, 2, scene, false, false, Texture.NEAREST_SAMPLINGMODE);
    image.wrapU = image.wrapV = Texture.WRAP_ADDRESSMODE;
    const doc = createDefaultMaterialDocument("Triplanar");
    doc.shadingModel = "unlit";
    doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== "output");
    doc.nodes.push(
      { id: "image", type: "param.texture", position: { x: 0, y: 0 }, properties: { name: "Image", textureGuid: "image" } },
      { id: "triplanar", type: "texture.triplanar", position: { x: 0, y: 0 }, properties: {} },
    );
    doc.edges.push(
      { id: "image-triplanar", sourceNodeId: "image", sourcePinId: "out", targetNodeId: "triplanar", targetPinId: "texture" },
      { id: "triplanar-output", sourceNodeId: "triplanar", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" },
    );
    const lowered = lowerMaterialDocument(doc);
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: "triplanar", resolveTexture: () => image });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    await compiled.ready;
    // The default Scale repeats the image every 100 units, from the world's origin.
    const box = MeshBuilder.CreateBox("box", { size: 100 }, scene);
    box.position.set(50, -50, 50);
    box.material = compiled.material;
    const camera = new FreeCamera("camera", Vector3.Zero(), scene);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoLeft = camera.orthoBottom = -50;
    camera.orthoRight = camera.orthoTop = 50;
    scene.activeCamera = camera;
    const view = new SceneRenderCoordinator(scene);
    const sides = [];
    for (const [side, outward, up] of SIDES) {
      camera.position.copyFrom(box.position).addInPlace(outward.scale(200));
      camera.upVector = up;
      camera.setTarget(box.position);
      const deadline = performance.now() + 30_000;
      for (let settled = 0; settled < 2;) {
        engine.beginFrame();
        const result = view.render();
        engine.endFrame();
        settled = result.rendered && result.readyForPresentation ? settled + 1 : 0;
        if (performance.now() > deadline) throw new Error(`The ${side} side did not draw`);
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
      const pixels = await engine.readPixels(0, 0, SIZE, SIZE);
      // Rows are read from the bottom.
      const at = (x: number, y: number) => Array.from(new Uint8Array(pixels.buffer, pixels.byteOffset + ((SIZE - 1 - y) * SIZE + x) * 4, 3));
      const near = SIZE / 4, far = (SIZE * 3) / 4;
      sides.push({ side, topLeft: at(near, near), topRight: at(far, near), bottomLeft: at(near, far), bottomRight: at(far, far) });
    }
    view.dispose();
    compiled.dispose();
    return sides;
  } finally {
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
