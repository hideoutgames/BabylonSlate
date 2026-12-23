/**
 * Test-build-only oracle for Screen-Space Shadows: under a grazing sun with a deliberately coarse map, a floor holding a
 * resting box, a 1 cm plank, a sphere, a pole and a pane, and a 30° ramp facing the sun, drawn with the screen shadows
 * off and at High through the Forward FrameGraph, in PBR, with the pane opaque and as glass, and in CEL, with a ray-cast
 * mask of the floor and ramp pixels whose short view of the sun something blocks (contact shadows the march can find),
 * of those only the pane blocks it from, and of the pixels seen through the pane.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Ray } from "@babylonjs/core/Culling/ray";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Engine } from "@babylonjs/core/Engines/engine";
import type { CascadedShadowGenerator } from "@babylonjs/core/Lights/Shadows/cascadedShadowGenerator";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import {
  normalizeCelShadingSettings,
  normalizeRenderingQuality,
  normalizeShadowSettings,
  type RenderMode,
  type ScreenShadowsQuality,
  UNITS_PER_METRE,
} from "@haptic/core";
import { applyAuthoredLightProperties, compileMaterialPlan, setSceneRenderSettings } from "@haptic/render";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey } from "@haptic/shader-graph";
import { setSceneBindsPreviousEffects } from "@haptic/render/editor-proofs";
import { allowSceneScreenShadows, sceneRenderingSettings } from "@haptic/render/render-settings";
import { SCREEN_SHADOW_LEVELS } from "@haptic/render/editor-proofs";

type Capture = { name: string; pixels: number[]; screenShadows: boolean };
/**
 * Per pixel: the surface hit (floor, ramp, other, pane-covered floor), whether a caster or the pane blocks its sun within
 * reach (`contact`), the pane alone (`paneContact`), or nothing at all (`open`).
 */
type Mask = {
  surface: ("floor" | "ramp" | "pane" | "other")[]; contact: boolean[]; paneContact: boolean[]; open: boolean[]; distance: number[];
};


/** One metre in world units (centimetres): the scene is laid out in metres. */
const M = UNITS_PER_METRE;
export async function runHapticScreenShadowsProof() {
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 100;
  document.getElementById("root")!.append(canvas);
  const engine: AbstractEngine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true, useLargeWorldRendering: true });
  engine.setSize(canvas.width, canvas.height);
  const read = async () => {
    const pixels = await engine.readPixels(0, 0, canvas.width, canvas.height);
    return Array.from(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength));
  };
  const scene = new Scene(engine);
  try {
    scene.clearColor = new Color4(0.02, 0.03, 0.05, 1);
    const camera = new FreeCamera("camera", new Vector3(0, 2.4 * M, -5 * M), scene);
    camera.setTarget(new Vector3(0, 0.2 * M, 1.5 * M));
    camera.minZ = 0.1 * M;
    camera.maxZ = 200 * M;
    scene.activeCamera = camera;
    setSceneBindsPreviousEffects(scene);
    allowSceneScreenShadows(scene, () => true);
    const settings = (mode: RenderMode, screenShadows: ScreenShadowsQuality) => setSceneRenderSettings(scene, {
      mode, quality: normalizeRenderingQuality({}),
      // One coarse cascade: about 4 texels per metre, which misses the plank's and the contacts' shadows.
      shadows: normalizeShadowSettings({ cascades: 1, mapSize: 256, distance: 60 * M, filterQuality: "medium", depthBias: 0.001, screenShadows }),
      cel: normalizeCelShadingSettings({ outlinesEnabled: false }),
    });
    settings("pbr", "off");

    const doc = createDefaultMaterialDocument("rough dielectric");
    doc.nodes.find((node) => node.id === "baseColor")!.properties.value = [0.8, 0.8, 0.8];
    const output = doc.nodes.find((node) => node.id === "output")!.properties;
    output[materialPinDefaultPropertyKey("metallic")] = [0];
    output[materialPinDefaultPropertyKey("roughness")] = [0.7];
    output[materialPinDefaultPropertyKey("environmentInfluence")] = [0];
    const lowered = lowerMaterialDocument(doc);
    if (!lowered.ok) throw new Error("The surface did not lower");
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: "rough dielectric" });
    if (!compiled.ok) throw new Error("The surface did not compile");
    await compiled.ready;

    const floor = MeshBuilder.CreateGround("floor", { width: 12 * M, height: 80 * M }, scene);
    floor.position.z = 36 * M;
    const box = MeshBuilder.CreateBox("box", { size: 0.6 * M }, scene);
    box.position.set(-1.4 * M, 0.3 * M, 0.8 * M);
    box.rotation.y = 0.4;
    const plank = MeshBuilder.CreateBox("plank", { width: 1.2 * M, height: 0.01 * M, depth: 0.25 * M }, scene);
    plank.position.set(0.1 * M, 0.005 * M, 0.2 * M);
    const sphere = MeshBuilder.CreateSphere("sphere", { diameter: 0.5 * M, segments: 24 }, scene);
    sphere.position.set(1.3 * M, 0.25 * M, 0.6 * M);
    const pole = MeshBuilder.CreateCylinder("pole", { diameter: 0.06 * M, height: 1.4 * M, tessellation: 12 }, scene);
    pole.position.set(0.4 * M, 0.7 * M, 1.6 * M);
    const ramp = MeshBuilder.CreateBox("ramp", { width: 1.4 * M, height: 0.02 * M, depth: 1.2 * M }, scene);
    ramp.position.set(2.6 * M, 0.3 * M, 2.4 * M);
    ramp.rotation.x = -Math.PI / 6;
    const casters: AbstractMesh[] = [box, plank, sphere, pole, ramp];
    for (const mesh of [floor, ...casters]) mesh.material = compiled.material;
    // A pane in front of floor the box's contact shadow lies on: opaque, it casts as any caster; glass, it blends over it.
    const pane = MeshBuilder.CreatePlane("pane", { width: 0.9 * M, height: 0.6 * M }, scene);
    pane.position.set(-1.4 * M, 0.3 * M, -0.2 * M);
    const glassDoc = createDefaultMaterialDocument("glass");
    glassDoc.blendMode = "translucent";
    glassDoc.nodes.find((node) => node.id === "baseColor")!.properties.value = [0.6, 0.8, 1];
    glassDoc.nodes.find((node) => node.id === "output")!.properties[materialPinDefaultPropertyKey("opacity")] = [0.3];
    const loweredGlass = lowerMaterialDocument(glassDoc);
    if (!loweredGlass.ok) throw new Error("The glass did not lower");
    const glassCompiled = compileMaterialPlan(loweredGlass.plan, { scene, name: "glass" });
    if (!glassCompiled.ok) throw new Error("The glass did not compile");
    await glassCompiled.ready;
    const glassMaterial = glassCompiled.material;
    pane.material = compiled.material;

    // A grazing sun from behind the casters, toward the camera's left.
    const sun = new DirectionalLight("sun", new Vector3(0.45, -0.32, -0.83).normalize(), scene);
    applyAuthoredLightProperties(sun, { color: [1, 0.95, 0.85], intensity: 3, castShadows: true, range: 40 * M, outerAngle: 70, innerAngle: 40 });

    const graph = new ForwardSceneFrameGraph(scene);
    const draw = async () => {
      const deadline = performance.now() + 15_000;
      for (;;) {
        await graph.prepare(camera);
        engine.beginFrame();
        let rendered: boolean;
        try { rendered = graph.render(camera, false).rendered !== false; } finally { engine.endFrame(); }
        if (rendered) return read();
        if (performance.now() > deadline) throw new Error("The view did not present");
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
    };
    const reads = () => /^#define HAPTIC_SCREEN_SHADOWS$/m.test(compiled.material.getEffect()?.defines ?? "");
    // A settings change swaps in the new variant once it has compiled; until then the previous one draws.
    const settle = async (expected = reads()) => {
      for (let frame = 0; frame < 8 || (reads() !== expected && frame < 240); frame++) await draw();
      const generator = sun.getShadowGenerator() as CascadedShadowGenerator | null;
      for (let frame = 0; frame < 60 && generator?.getDarkness() !== 0; frame++) await draw();
    };
    const captures: Capture[] = [];
    const planned: Array<[string, string | null, string[]]> = [];
    const capture = async (name: string) => {
      captures.push({ name, pixels: await draw(), screenShadows: reads() });
      planned.push([name, sceneRenderingSettings(scene).effectsPlan?.screenShadows ?? null, graph.taskNames()]);
    };
    await settle();
    await capture("off");
    settings("pbr", "high");
    await settle(true);
    await capture("high");
    // Lights change without compiling: the sun moves, stops and starts casting.
    const effects = () => Object.keys((engine as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects).length;
    const before = effects();
    sun.direction = new Vector3(0.47, -0.3, -0.83).normalize();
    await draw();
    applyAuthoredLightProperties(sun, { color: [1, 0.95, 0.85], intensity: 3, castShadows: false, range: 40 * M, outerAngle: 70, innerAngle: 40 });
    await draw();
    await capture("high, sun unshadowed");
    applyAuthoredLightProperties(sun, { color: [1, 0.95, 0.85], intensity: 3, castShadows: true, range: 40 * M, outerAngle: 70, innerAngle: 40 });
    sun.direction = new Vector3(0.45, -0.32, -0.83).normalize();
    await settle();
    const lightCompiles = Object.keys((engine as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects).slice(before)
      .map((key) => key.replace(/\s+/g, " ").slice(0, 160));
    await capture("high again");
    // The same pane as glass: it blends into no shadow map, so it must cast no contact shadow either.
    pane.material = glassMaterial;
    await settle(true);
    await capture("glass high");
    settings("pbr", "off");
    await settle();
    await capture("glass off");
    settings("cel", "off");
    await settle(false);
    await capture("cel off");
    settings("cel", "high");
    await settle();
    await capture("cel high");

    const reach = SCREEN_SHADOW_LEVELS.high.length;
    const mask = surfaceMask(scene, camera, canvas, floor, ramp, pane, casters, sun.direction.normalizeToNew().scaleInPlace(-1), reach);
    graph.dispose();
    return {
      width: canvas.width, height: canvas.height, captures, mask, lightCompiles, planned,
      fade: { start: SCREEN_SHADOW_LEVELS.high.fadeStart, end: SCREEN_SHADOW_LEVELS.high.fadeEnd },
    };
  } finally {
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}

/**
 * Per pixel, in readPixels' rows (bottom-up): the surface the view hits first (the pane's pixels report the floor behind
 * it as "pane"), whether a caster or the pane blocks the sun within `reach` of that point (`contact`), whether the pane
 * alone does (`paneContact`) or neither at any distance (`open`), and its eye distance.
 */
function surfaceMask(
  scene: Scene, camera: FreeCamera, canvas: HTMLCanvasElement, floor: AbstractMesh, ramp: AbstractMesh,
  pane: AbstractMesh, casters: AbstractMesh[], toSun: Vector3, reach: number,
): Mask {
  const mask: Mask = { surface: [], contact: [], paneContact: [], open: [], distance: [] };
  const solid = (mesh: AbstractMesh) => mesh === floor || casters.includes(mesh);
  for (let row = 0; row < canvas.height; row++) {
    const y = canvas.height - row - 0.5;
    for (let column = 0; column < canvas.width; column++) {
      const ray = scene.createPickingRay(column + 0.5, y, Matrix.Identity(), camera);
      const throughPane = scene.pickWithRay(ray, (mesh) => mesh === pane || solid(mesh));
      const hit = scene.pickWithRay(ray, solid);
      const point = hit?.pickedPoint;
      const surface = hit?.pickedMesh === floor ? "floor" : hit?.pickedMesh === ramp ? "ramp" : "other";
      mask.surface.push(throughPane?.pickedMesh === pane && surface === "floor" ? "pane" : surface);
      mask.distance.push(point ? Vector3.Distance(point, camera.globalPosition) : Infinity);
      if (!point || surface === "other") {
        mask.contact.push(false);
        mask.paneContact.push(false);
        mask.open.push(false);
        continue;
      }
      const start = point.add(toSun.scale(0.002 * M));
      const blocked = (length: number, by: (mesh: AbstractMesh) => boolean) => scene.pickWithRay(new Ray(start, toSun, length),
        (mesh) => by(mesh) && mesh !== hit!.pickedMesh)?.hit === true;
      const byCaster = (mesh: AbstractMesh) => casters.includes(mesh), byAny = (mesh: AbstractMesh) => byCaster(mesh) || mesh === pane;
      mask.contact.push(blocked(reach, byAny));
      mask.paneContact.push(blocked(reach, byAny) && !blocked(reach, byCaster));
      mask.open.push(!blocked(100 * M, byAny));
    }
  }
  return mask;
}
