/**
 * Test-build-only proof of object reflections on Custom Material water, on the real GPU through the Forward FrameGraph:
 * a red pole standing in a lake, mirrored by a graph Material's Water Reflection node at Planar quality and not at Sky
 * quality, and a red bank along still water, which the march at Screen Space quality shows as whole as the mirror does.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import type { Material } from "@babylonjs/core/Materials/material";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { RenderingManager } from "@babylonjs/core/Rendering/renderingManager";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultWaterDefinition, normalizeRenderingQuality, normalizeShadowSettings, normalizeWaterBody, type WaterReflectionMode } from "@haptic/core";
import { compileMaterialPlan, createWaterMesh, setSceneRenderSettings, updateSceneWater } from "@haptic/render";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey } from "@haptic/shader-graph";
import { retainWaterPlanarReflections } from "@haptic/render/editor-proofs";

/** Unlit water that shows only what Water Reflection mirrors. */
async function reflectionMaterial(scene: Scene): Promise<{ material: Material; dispose: () => void }> {
  const doc = createDefaultMaterialDocument("Mirror");
  doc.shadingModel = "unlit";
  // Among the transparent meshes, as the starter water: only their pass has the scene copy the march reads.
  doc.blendMode = "translucent";
  doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== "output");
  doc.nodes.find((node) => node.id === "output")!.properties[materialPinDefaultPropertyKey("baseColor")] = [0, 0, 0];
  doc.nodes.push({ id: "reflection", type: "input.waterReflection", position: { x: 0, y: 0 }, properties: {} });
  doc.edges.push({ id: "mirror", sourceNodeId: "reflection", sourcePinId: "color", targetNodeId: "output", targetPinId: "emissive" });
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error("The mirror Material did not lower");
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: "mirror" });
  if (!compiled.ok) throw new Error("The mirror Material did not compile");
  await compiled.ready;
  return { material: compiled.material, dispose: compiled.dispose };
}

export async function runWaterReflectionProof() {
  const canvas = document.createElement("canvas");
  canvas.width = 96;
  canvas.height = 64;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  const scene = new Scene(engine);
  const release = retainWaterPlanarReflections(scene);
  try {
    scene.clearColor = new Color4(0.05, 0.05, 0.08, 1);
    // As the engine's scenes: with a depth clear between groups the view makes no scene copy, which the march reads.
    for (let group = 1; group < RenderingManager.MAX_RENDERINGGROUPS; group++) scene.setRenderingAutoClearDepthStencil(group, false);
    const camera = new FreeCamera("camera", new Vector3(0, 300, -1000), scene);
    camera.setTarget(new Vector3(0, 0, 400));
    camera.minZ = 10;
    camera.maxZ = 6000;
    scene.activeCamera = camera;
    const settings = (reflections: WaterReflectionMode) => setSceneRenderSettings(scene, {
      // Medium's march: eight steps through a half-size scene copy.
      mode: "pbr", quality: normalizeRenderingQuality({ water: { reflections, reflectionSteps: 8, refractionScale: 0.5 } }), shadows: normalizeShadowSettings({ cascades: 1, maxLocalLights: 0 }),
    });
    const pole = MeshBuilder.CreateBox("pole", { width: 100, height: 400, depth: 100 }, scene);
    pole.position.set(0, 200, 600);
    const red = new StandardMaterial("red", scene);
    red.disableLighting = true;
    red.emissiveColor = new Color3(1, 0, 0);
    pole.material = red;
    const graph = new ForwardSceneFrameGraph(scene);
    const draw = async () => {
      // The mirror is requested by the water's first draws and drawn from the next renders.
      for (let frame = 0; frame < 8; frame++) {
        scene.incrementRenderId();
        // Contacts settle each frame, as a load's do, so no capture depends on when the contact worker answers.
        updateSceneWater(scene, false, true);
        await graph.prepare(camera);
        engine.beginFrame();
        try { graph.render(camera, false); } finally { engine.endFrame(); }
      }
      const pixels = await engine.readPixels(0, 0, canvas.width, canvas.height);
      return Array.from(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength));
    };
    const water = { ...createDefaultWaterDefinition(), objectReflections: true };
    const body = normalizeWaterBody({ width: 3000, length: 3000, resolution: 16 });
    const mirror = await reflectionMaterial(scene);
    const captures: { reflections: WaterReflectionMode; pixels: number[] }[] = [];
    const lake = createWaterMesh(scene, "graph lake", body, water, mirror.material);
    for (const reflections of ["planar", "sky"] as const) {
      settings(reflections);
      captures.push({ reflections, pixels: await draw() });
    }
    lake.dispose();
    // A slope rising at 45 degrees beside the view and receding from it, seen from low over the water: its depth changes
    // most over a pixel.
    pole.setEnabled(false);
    camera.position.set(0, 150, -1000);
    camera.setTarget(new Vector3(100, 0, 400));
    const slope = MeshBuilder.CreateGround("bank", { width: 1200, height: 6000 }, scene);
    slope.rotation.z = Math.PI / 4;
    slope.position.set(650, 350, 2000);
    slope.material = red;
    const bank: { reflections: WaterReflectionMode; pixels: number[] }[] = [];
    const pond = createWaterMesh(scene, "still pond", body, { ...water, waveHeight: 0, swellHeight: 0, detailWaves: 0 }, mirror.material);
    for (const reflections of ["planar", "sky", "screenSpace"] as const) {
      settings(reflections);
      bank.push({ reflections, pixels: await draw() });
    }
    pond.dispose();
    graph.dispose();
    mirror.dispose();
    return { width: canvas.width, height: canvas.height, captures, bank };
  } finally {
    release();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
