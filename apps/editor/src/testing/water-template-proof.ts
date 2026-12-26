/**
 * Test-build-only proof of built-in water's graph Material (`builtInWaterMaterial`, the water starter) on the real GPU,
 * through the Forward FrameGraph, with graph Materials on the light block. One still lake over a sand
 * floor beside a red pole, in a few scenarios that each exercise one part of the look: the sun from above over
 * shallows, deep water, a grazing view toward the horizon, a view toward the sun (its glints), linear fog, and an
 * environment cube. Then a lake two metres deep over a floor at its own depth at Medium and at Low quality, whose water has no scene
 * copy, over a sand floor and over a black one. Each scenario captures the scene without water and with it, and where each pixel's view ray meets
 * the lake's rest plane: its distance and how far inside the lake's edge it lies (both -1 where it misses the lake).
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { RawCubeTexture } from "@babylonjs/core/Materials/Textures/rawCubeTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import {
  createDefaultWaterDefinition, normalizeRenderingQuality, normalizeShadowSettings, normalizeWaterBody, RENDER_QUALITY_PROFILES,
} from "@haptic/core";
import {
  builtInWaterMaterial, configureEditorRenderingGroups, createWaterMesh, setSceneRenderSettings,
  setSceneWaterTime, updateSceneWater,
} from "@haptic/render";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { StandardFogPlugin } from "./standard-reference";

const SCENARIOS = ["sun", "deep", "grazing", "glint", "fog", "environment"] as const;
type Scenario = (typeof SCENARIOS)[number];
/** The lake's edge, centred on the origin at rest height zero. */
const LAKE = 3000;
const FOG = { start: 400, end: 4000, color: [0.7, 0.75, 0.8] };

/** A sky cube unlike the scene's clear colour, so what the water reflects of it shows: orange above, pale around, dark below. */
function skyCube(scene: Scene): RawCubeTexture {
  const size = 4, face = (r: number, g: number, b: number) => {
    const data = new Uint8Array(size * size * 4);
    for (let i = 0; i < size * size; i++) data.set([r, g, b, 255], i * 4);
    return data;
  };
  const side = face(250, 200, 130);
  // +x, -x, +y, -y, +z, -z.
  return new RawCubeTexture(scene, [side, side, face(240, 110, 40), face(40, 45, 50), side, side], size);
}

export async function runWaterTemplateProof() {
  const canvas = document.createElement("canvas");
  canvas.width = 96;
  canvas.height = 64;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  const scene = new Scene(engine);
  try {
    // One depth buffer across rendering groups, as the editor's scenes keep it: water's scene copy needs it.
    configureEditorRenderingGroups(scene);
    scene.clearColor = new Color4(0.55, 0.7, 0.9, 1);
    scene.fogColor = new Color3(FOG.color[0], FOG.color[1], FOG.color[2]);
    const camera = new FreeCamera("camera", Vector3.Zero(), scene);
    camera.minZ = 10;
    camera.maxZ = 20_000;
    scene.activeCamera = camera;
    setSceneRenderSettings(scene, { mode: "pbr", quality: normalizeRenderingQuality({}), shadows: normalizeShadowSettings({ cascades: 1, maxLocalLights: 0 }) });
    const sun = new DirectionalLight("sun", new Vector3(-0.3, -0.6, 0.75), scene);
    sun.intensity = 2;
    const floor = MeshBuilder.CreateGround("floor", { width: 6000, height: 6000 }, scene);
    floor.position.y = -80;
    const sand = new StandardMaterial("sand", scene);
    sand.diffuseColor = new Color3(0.76, 0.68, 0.5);
    // The floor and pole fog by the rule every engine surface fogs by, which the water's own fog is measured against.
    new StandardFogPlugin(sand);
    floor.material = sand;
    const pole = MeshBuilder.CreateBox("pole", { width: 60, height: 400, depth: 60 }, scene);
    pole.position.set(150, 120, 600);
    const red = new StandardMaterial("red", scene);
    red.diffuseColor = new Color3(0.8, 0.1, 0.08);
    new StandardFogPlugin(red);
    pole.material = red;
    const sky = skyCube(scene);
    const graph = new ForwardSceneFrameGraph(scene);
    const draw = async () => {
      // The water's scene copy and planar mirror are planned once the water asks for them: a few frames.
      for (let frame = 0; frame < 8; frame++) {
        scene.incrementRenderId();
        // A still surface, so every scenario shades the same water.
        setSceneWaterTime(scene, 0);
        // Contacts settle each frame, as a load's do, so no capture depends on when the contact worker answers.
        updateSceneWater(scene, false, true);
        await graph.prepare(camera);
        engine.beginFrame();
        try { graph.render(camera, false); } finally { engine.endFrame(); }
      }
      const pixels = await engine.readPixels(0, 0, canvas.width, canvas.height);
      return Array.from(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength));
    };
    /**
     * Per pixel, in readPixels' rows (bottom-up): the distance along the view ray to the lake's rest plane where it
     * meets the lake in front of the pole, and how far inside the lake's edge, else -1.
     */
    const lakeHits = () => {
      const distances: number[] = [];
      const insets: number[] = [];
      for (let row = 0; row < canvas.height; row++) {
        const y = canvas.height - row - 0.5;
        for (let column = 0; column < canvas.width; column++) {
          const ray = scene.createPickingRay(column + 0.5, y, Matrix.Identity(), camera);
          const distance = ray.direction.y < 0 ? -ray.origin.y / ray.direction.y : -1;
          const hit = ray.origin.add(ray.direction.scale(distance));
          const onLake = distance > 0 && Math.abs(hit.x) < LAKE / 2 && Math.abs(hit.z) < LAKE / 2;
          const pole = scene.pickWithRay(ray, (mesh) => mesh.name === "pole");
          const visible = onLake && !(pole?.hit && pole.distance < distance);
          distances.push(visible ? distance : -1);
          insets.push(visible ? LAKE / 2 - Math.max(Math.abs(hit.x), Math.abs(hit.z)) : -1);
        }
      }
      return { distances, insets };
    };
    const body = normalizeWaterBody({ width: LAKE, length: LAKE, resolution: 32 });
    const view = (scenario: Scenario) => {
      if (scenario === "grazing") {
        camera.position.set(0, 120, -1600);
        camera.setTarget(new Vector3(0, 60, 2000));
      } else if (scenario === "glint") {
        // The sun stands beyond the far shore: its highlight lies on the water between.
        camera.position.set(0, 300, 1400);
        camera.setTarget(new Vector3(0, 0, -600));
      } else {
        camera.position.set(0, 600, -1400);
        camera.setTarget(new Vector3(0, 0, 400));
      }
      scene.fogMode = scenario === "fog" ? Scene.FOGMODE_LINEAR : Scene.FOGMODE_NONE;
      scene.fogStart = FOG.start;
      scene.fogEnd = FOG.end;
      scene.environmentTexture = scenario === "environment" ? sky : null;
      floor.position.y = scenario === "deep" ? -1200 : -80;
    };
    const captures: { scenario: Scenario; water: "none" | "graph"; material: string; pixels: number[] }[] = [];
    const distances: Partial<Record<Scenario, number[]>> = {};
    const insets: Partial<Record<Scenario, number[]>> = {};
    for (const scenario of SCENARIOS) {
      view(scenario);
      captures.push({ scenario, water: "none", material: "", pixels: await draw() });
      ({ distances: distances[scenario], insets: insets[scenario] } = lakeHits());
      const lake = createWaterMesh(scene, "lake", body, createDefaultWaterDefinition(), builtInWaterMaterial(scene));
      captures.push({ scenario, water: "graph", material: lake.material?.getClassName() ?? "", pixels: await draw() });
      lake.dispose();
    }
    // Low quality draws without the scene copy: over ground as deep as the lake, light and black.
    const shallow = normalizeWaterBody({ width: LAKE, length: LAKE, depth: 200, resolution: 32 });
    view("sun");
    floor.position.y = -shallow.depth;
    const tiers: { quality: "medium" | "low"; floor: "sand" | "black"; water: boolean; pixels: number[] }[] = [];
    for (const quality of ["medium", "low"] as const) {
      setSceneRenderSettings(scene, {
        mode: "pbr", quality: normalizeRenderingQuality({ water: { ...RENDER_QUALITY_PROFILES[quality].water, profile: quality } }),
        shadows: normalizeShadowSettings({ cascades: 1, maxLocalLights: 0 }),
      });
      for (const shade of ["sand", "black"] as const) {
        sand.diffuseColor = shade === "sand" ? new Color3(0.76, 0.68, 0.5) : Color3.Black();
        tiers.push({ quality, floor: shade, water: false, pixels: await draw() });
        const lake = createWaterMesh(scene, "lake", shallow, createDefaultWaterDefinition(), builtInWaterMaterial(scene));
        tiers.push({ quality, floor: shade, water: true, pixels: await draw() });
        lake.dispose();
      }
    }
    graph.dispose();
    return {
      width: canvas.width, height: canvas.height, tiers, captures, distances: distances as Record<Scenario, number[]>,
      insets: insets as Record<Scenario, number[]>, fog: FOG,
      exactSrgb: engine.useExactSrgbConversions,
    };
  } finally {
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
