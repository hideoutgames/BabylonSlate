/**
 * Test-build-only proof of what Water Depth Fade's Depth reads on the real GPU: unlit, still water 150 cm deep that
 * shows Depth beside two depths to compare it with, seen from above 2.6 m from its edge, over a floor 100 cm down, over
 * nothing at all and over a sloping side; over terrain it knows, seen at a slant; at a quality without the scene copy; and
 * through the world view Play draws.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultWaterDefinition, normalizeRenderingQuality, normalizeShadowSettings, normalizeWaterBody, qualityPresetPatch, type QualityLevel } from "@haptic/core";
import { compileMaterialPlan, configureEditorRenderingGroups, createWaterMesh, setSceneRenderSettings, setSceneWaterTime, updateSceneWater } from "@haptic/render";
import { createLandscapeMesh, settleSceneWater } from "@haptic/render/editor-proofs";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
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

/** What the water stands over, and where it is seen from. */
type Bed = "nothing" | "floor" | "sloping side" | "falling terrain" | "a rock over terrain";

/** How deep the falling terrain lies under the middle of the water, and how much deeper a unit farther along +X. */
const TERRAIN_DEPTH = 90, TERRAIN_FALL = 1 / 8;

function lay(scene: Scene, bed: Bed): void {
  const ground = (y: number) => {
    const mesh = MeshBuilder.CreateGround(bed, { width: 2000, height: 2000 }, scene);
    mesh.position.y = y;
    mesh.material = new StandardMaterial(bed, scene);
    return mesh;
  };
  if (bed === "floor") ground(-100);
  // Up to the waterline at the +X edge, a third of a unit a unit: 87 cm down 2.6 m from it.
  if (bed === "sloping side") {
    const side = ground(0);
    side.position.x = 400;
    side.rotation.z = Math.atan(1 / 3);
  }
  if (bed === "falling terrain" || bed === "a rock over terrain") {
    const cells = 8, size = 2400;
    const heights = Float32Array.from({ length: (cells + 1) ** 2 }, (_, index) => -TERRAIN_DEPTH - ((index % (cells + 1)) / cells - 0.5) * size * TERRAIN_FALL);
    createLandscapeMesh(scene, "terrain", { width: size, depth: size, subdivisions: cells, heights });
  }
  if (bed === "a rock over terrain") {
    const rock = MeshBuilder.CreateBox("rock", { size: 60 }, scene);
    rock.position.y = -80;
    rock.material = new StandardMaterial("rock", scene);
  }
}

/** The colour of the water's middle pixel, and the depth in centimetres it stands for. */
async function read(bed: Bed, quality: QualityLevel, through: "graph" | "world view") {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  const scene = new Scene(engine);
  try {
    // One depth buffer across rendering groups, as the editor's scenes keep it: the water's scene copy needs it.
    configureEditorRenderingGroups(scene);
    scene.clearColor = new Color4(0, 0, 0, 1);
    // Looking down on the water 2.6 m in from its +X edge; over terrain at its middle, and there 30 degrees below the
    // horizontal along the fall, so the view meets the terrain farther out, where it lies deeper.
    const terrain = bed === "falling terrain";
    const camera = new FreeCamera("camera", terrain ? new Vector3(-600 * Math.cos(Math.PI / 6), 300, 0) : new Vector3(bed === "a rock over terrain" ? 0 : 140, 600, 0), scene);
    if (terrain) camera.rotation.set(Math.PI / 6, Math.PI / 2, 0);
    else camera.rotation.x = Math.PI / 2;
    camera.fov = 0.05;
    camera.minZ = 10;
    camera.maxZ = 5000;
    scene.activeCamera = camera;
    setSceneRenderSettings(scene, { mode: "pbr", quality: normalizeRenderingQuality(quality === "high" ? {} : qualityPresetPatch(quality)), shadows: normalizeShadowSettings({ cascades: 1, maxLocalLights: 0 }) });
    lay(scene, bed);
    const lowered = lowerMaterialDocument(probe(100, 68));
    if (!lowered.ok) throw new Error("The probe did not lower");
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: "probe" });
    if (!compiled.ok) throw new Error("The probe did not compile");
    await compiled.ready;
    createWaterMesh(scene, "water", normalizeWaterBody({ width: 800, length: 800, depth: 150, resolution: 32 }), { ...createDefaultWaterDefinition(), waveHeight: 0 }, compiled.material);
    setSceneWaterTime(scene, 0);
    if (through === "graph") {
      const graph = new ForwardSceneFrameGraph(scene);
      for (let frame = 0; frame < 6; frame++) {
        scene.incrementRenderId();
        setSceneWaterTime(scene, 0);
        updateSceneWater(scene, false, true);
        await graph.prepare(camera);
        engine.beginFrame();
        try { graph.render(camera, false); } finally { engine.endFrame(); }
      }
    } else {
      // The world view Play draws, after the water update a frame of Play makes first.
      const view = new SceneRenderCoordinator(scene, { compileHolds: true }), deadline = performance.now() + 30_000;
      settleSceneWater(scene, true);
      for (let settled = 0; settled < 4;) {
        engine.beginFrame();
        try {
          settleSceneWater(scene);
          const result = view.render();
          settled = result.rendered && result.readyForPresentation ? settled + 1 : 0;
        } finally { engine.endFrame(); }
        if (performance.now() > deadline) throw new Error(`Water over ${bed} did not draw`);
        await new Promise<void>((resolve) => setTimeout(resolve, 5));
      }
    }
    const color = Array.from(new Uint8Array((await engine.readPixels(32, 32, 1, 1)).buffer)).slice(0, 3);
    // Green is 100 cm, and Babylon encodes this Engine's picture by a power of 2.2.
    return { color, depth: 100 * (color[0]! / color[1]!) ** 2.2 };
  } finally {
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}

export async function runWaterDepthProof() {
  return {
    nothing: (await read("nothing", "high", "graph")).color,
    overFloor: (await read("floor", "high", "graph")).color,
    slopingSide: (await read("sloping side", "high", "graph")).depth,
    fallingTerrain: (await read("falling terrain", "high", "graph")).depth,
    rockOverTerrain: (await read("a rock over terrain", "high", "graph")).depth,
    /** Low draws no scene copy, so nothing behind the water is known. */
    floorAtLow: (await read("floor", "low", "graph")).depth,
    playFloor: (await read("floor", "high", "world view")).depth,
    playNothing: (await read("nothing", "high", "world view")).depth,
  };
}
