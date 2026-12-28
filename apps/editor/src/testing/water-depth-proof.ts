/**
 * Test-build-only proof of what Water Depth Fade's Depth reads on the real GPU: unlit, still water 150 cm deep that
 * shows Depth beside two depths to compare it with, seen from above 2.6 m from its edge, over a floor 100 cm down and
 * over nothing at all.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultWaterDefinition, normalizeRenderingQuality, normalizeShadowSettings, normalizeWaterBody } from "@haptic/core";
import { compileMaterialPlan, configureEditorRenderingGroups, createWaterMesh, setSceneRenderSettings, setSceneWaterTime, updateSceneWater } from "@haptic/render";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey, type MaterialDocument } from "@haptic/shader-graph";

/** Unlit water: Depth in red, `floor` in green and `estimate` in blue, each in units of two metres. */
function probe(floor: number, estimate: number): MaterialDocument {
  const doc = createDefaultMaterialDocument("Depth probe");
  doc.shadingModel = "unlit";
  doc.blendMode = "translucent";
  doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== "output");
  const output = doc.nodes.find((node) => node.id === "output")!.properties;
  output[materialPinDefaultPropertyKey("baseColor")] = [0, 0, 0];
  // Just under 1, so it blends and reads the scene copy (a constant 1 compiles opaque).
  output[materialPinDefaultPropertyKey("opacity")] = [0.99];
  doc.nodes.push(
    { id: "depth", type: "input.waterDepthFade", position: { x: 0, y: 0 }, properties: {} },
    { id: "unit", type: "math.multiply", position: { x: 200, y: 0 }, properties: { [materialPinDefaultPropertyKey("b")]: [1 / 200] } },
    { id: "shown", type: "vector.combine", position: { x: 400, y: 0 }, properties: {
      [materialPinDefaultPropertyKey("y")]: [floor / 200], [materialPinDefaultPropertyKey("z")]: [estimate / 200],
    } },
  );
  doc.edges.push(
    { id: "a", sourceNodeId: "depth", sourcePinId: "depth", targetNodeId: "unit", targetPinId: "a" },
    { id: "b", sourceNodeId: "unit", sourcePinId: "out", targetNodeId: "shown", targetPinId: "x" },
    { id: "c", sourceNodeId: "shown", sourcePinId: "xyz", targetNodeId: "output", targetPinId: "emissive" },
  );
  return doc;
}

export async function runWaterDepthProof() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  const scene = new Scene(engine);
  try {
    // One depth buffer across rendering groups, as the editor's scenes keep it: the water's scene copy needs it.
    configureEditorRenderingGroups(scene);
    scene.clearColor = new Color4(0, 0, 0, 1);
    // Looking down on the water 2.6 m in from its +X edge.
    const camera = new FreeCamera("camera", new Vector3(140, 600, 0), scene);
    camera.rotation.x = Math.PI / 2;
    camera.fov = 0.05;
    camera.minZ = 10;
    camera.maxZ = 5000;
    scene.activeCamera = camera;
    setSceneRenderSettings(scene, { mode: "pbr", quality: normalizeRenderingQuality({}), shadows: normalizeShadowSettings({ cascades: 1, maxLocalLights: 0 }) });
    const graph = new ForwardSceneFrameGraph(scene);
    const lowered = lowerMaterialDocument(probe(100, 68));
    if (!lowered.ok) throw new Error("The probe did not lower");
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: "probe" });
    if (!compiled.ok) throw new Error("The probe did not compile");
    await compiled.ready;
    createWaterMesh(scene, "water", normalizeWaterBody({ width: 800, length: 800, depth: 150, resolution: 32 }), { ...createDefaultWaterDefinition(), waveHeight: 0 }, compiled.material);
    /** The centre pixel once the water reads the scene copy. */
    const read = async () => {
      for (let frame = 0; frame < 6; frame++) {
        scene.incrementRenderId();
        setSceneWaterTime(scene, 0);
        updateSceneWater(scene, false, true);
        await graph.prepare(camera);
        engine.beginFrame();
        try { graph.render(camera, false); } finally { engine.endFrame(); }
      }
      return Array.from(new Uint8Array((await engine.readPixels(32, 32, 1, 1)).buffer)).slice(0, 3);
    };
    const nothing = await read();
    const floor = MeshBuilder.CreateGround("floor", { width: 2000, height: 2000 }, scene);
    floor.position.y = -100;
    floor.material = new StandardMaterial("floor", scene);
    const overFloor = await read();
    graph.dispose();
    return { nothing, overFloor };
  } finally {
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
