/**
 * Test-build-only proof of a two-sided lit Material's facing: a white quad under a sun behind the camera, seen from its
 * front and its back: as it is, mirrored by a scale of -1, and as a thin instance whose own matrix mirrors, on a mesh
 * that says its instances wind the other way, as Foliage's cells do. The sun lights whichever side the camera sees.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Material } from "@babylonjs/core/Materials/material";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { Scene } from "@babylonjs/core/scene";
import { compileMaterialPlan } from "@haptic/render";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import "@haptic/render/babylon-registrations";

const SIZE = 32;

export async function runTwoSidedProof() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(SIZE, SIZE);
  const scene = new Scene(engine);
  const view = new SceneRenderCoordinator(scene);
  try {
    scene.activeCamera = new FreeCamera("camera", new Vector3(0, 0, -300), scene);
    new DirectionalLight("sun", new Vector3(0, 0, 1), scene).intensity = 2;
    const doc = createDefaultMaterialDocument("Two-sided");
    doc.twoSided = true;
    const lowered = lowerMaterialDocument(doc);
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: "two-sided" });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    await compiled.ready;
    const results: { side: string; brightness: number }[] = [];
    for (const [side, scale, turn] of [["front", 1, 0], ["back", 1, Math.PI], ["mirrored front", -1, 0], ["mirrored back", -1, Math.PI],
      ["thin instance, mirrored front", "instance", 0], ["thin instance, mirrored back", "instance", Math.PI]] as const) {
      const mesh = MeshBuilder.CreatePlane("quad", { size: 400 }, scene);
      if (scale === "instance") {
        mesh.sideOrientation = Material.ClockWiseSideOrientation;
        mesh.thinInstanceAdd(Matrix.Scaling(-1, 1, 1));
      } else mesh.scaling.x = scale;
      mesh.rotation.y = turn;
      mesh.material = compiled.material;
      const deadline = performance.now() + 30_000;
      for (let settled = 0; settled < 3;) {
        engine.beginFrame();
        const result = view.render();
        engine.endFrame();
        settled = result.rendered && result.readyForPresentation ? settled + 1 : 0;
        if (performance.now() > deadline) throw new Error(`The ${side} did not draw`);
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
      results.push({ side, brightness: new Uint8Array((await engine.readPixels(SIZE / 2, SIZE / 2, 1, 1)).buffer)[0]! });
      mesh.dispose();
    }
    compiled.dispose();
    return results;
  } finally {
    view.dispose();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
