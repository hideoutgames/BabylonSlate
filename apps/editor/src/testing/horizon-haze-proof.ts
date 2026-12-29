/**
 * Test-build-only proof of the horizon on the real GPU: an Atmosphere over fogged ground that ends 1 km out, 3 degrees
 * below the horizon, seen from 52 m through a narrow, tall view.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultScene, normalizeRenderEffectsSettings, normalizeRenderingQuality, normalizeShadowSettings, parseSkyboxProperties, type RenderMode, type SceneSettings } from "@haptic/core";
import { applySceneEnvironment, configureEditorRenderingGroups, createEngineDefaultMaterial, createSkyboxMeshFor, setSceneRenderSettings, skyboxLightingCube } from "@haptic/render";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";

const WIDTH = 64, HEIGHT = 720, FOV = (50 * Math.PI) / 180;
const EYE = 5200, FAR = 100_000;
/** The highest the haze reaches anywhere, in direction height. */
const HAZE_TOP = 0.26;
/** The visible sky's program without the haze, and so the sky every fog setting showed before it. */
const BARE = "horizonProofBareSky";

export interface HorizonView {
  /** Degrees: the sun above the horizon, and the view beside it. */
  sun: number;
  beside: number;
  look?: { mode: RenderMode; pipeline: "displaySpace" | "sceneLinear" };
  settings?: Partial<SceneSettings>;
  /** With the sky's clouds: how much they stand out in the fog against without it (`clouds`). */
  clouds?: boolean;
}

export async function runHorizonHazeProof(views: HorizonView[]) {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true, useExactSrgbConversions: true });
  const scene = new Scene(engine);
  try {
    configureEditorRenderingGroups(scene);
    const camera = new FreeCamera("camera", new Vector3(0, EYE, 0), scene);
    camera.fov = FOV;
    camera.minZ = 10;
    camera.maxZ = FAR;
    scene.activeCamera = camera;
    const sun = new DirectionalLight("sun", Vector3.Down(), scene);
    sun.intensity = 4;
    // Without clouds, whose edges are the pictures'; and the same sky with them, shown for `clouds` alone.
    const sky = createSkyboxMeshFor(scene, "sky", parseSkyboxProperties({ clouds: 0 }));
    const cloudy = views.some(({ clouds }) => clouds) ? createSkyboxMeshFor(scene, "cloudy", parseSkyboxProperties({})) : null;
    cloudy?.setEnabled(false);
    const ground = MeshBuilder.CreateGround("ground", { width: 4 * FAR, height: 4 * FAR }, scene);
    ground.material = createEngineDefaultMaterial(scene);
    const graph = new ForwardSceneFrameGraph(scene);

    const draw = async () => {
      const deadline = performance.now() + 30_000;
      for (let drawn = 0; drawn < 3;) {
        if (performance.now() > deadline) throw new Error("The horizon never drew");
        scene.incrementRenderId();
        await graph.prepare(camera);
        engine.beginFrame();
        let rendered: boolean;
        try { rendered = graph.readiness(camera).ready && graph.render(camera, false).rendered !== false; } finally { engine.endFrame(); }
        if (rendered) drawn++;
        else await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const read = await engine.readPixels(0, 0, WIDTH, HEIGHT);
      return new Uint8Array(read.buffer, read.byteOffset, read.byteLength).slice();
    };
    const apply = (view: HorizonView, settings: Partial<SceneSettings> = {}) => {
      const document = createDefaultScene(), sine = Math.sin((view.sun * Math.PI) / 180), beside = (view.beside * Math.PI) / 180;
      // Lit by the sun alone: the sky's light arrives some frames after the sun moved.
      Object.assign(document.settings, { fogEnabled: true, environmentSource: "none", ...view.settings, ...settings });
      setSceneRenderSettings(scene, {
        mode: view.look?.mode ?? "pbr", quality: normalizeRenderingQuality({}), shadows: normalizeShadowSettings({ cascades: 1, maxLocalLights: 0 }),
        effects: normalizeRenderEffectsSettings({ colorPipeline: { mode: view.look?.pipeline ?? "sceneLinear" } }),
      });
      applySceneEnvironment(scene, document);
      sun.direction.set(0, -sine, -Math.sqrt(1 - sine * sine));
      camera.setTarget(new Vector3(Math.sin(beside), EYE, Math.cos(beside)));
    };
    /** Rows of the picture from the bottom, as `readPixels` returns them, for a direction so far up. */
    const row = (sine: number) => Math.round(HEIGHT / 2 + (Math.tan(Math.asin(sine)) / Math.tan(FOV / 2)) * (HEIGHT / 2));
    const mean = (pixels: Uint8Array, y: number, channel: number) => {
      let sum = 0;
      for (let x = 0; x < WIDTH; x++) sum += pixels[(y * WIDTH + x) * 4 + channel]!;
      return sum / WIDTH;
    };
    /** The largest change between neighbouring rows from `from` to `to`, in levels of the mean over the view's width. */
    const steepest = (pixels: Uint8Array, from: number, to: number) => {
      let most = 0;
      for (let y = from; y < to; y++) for (let channel = 0; channel < 3; channel++) most = Math.max(most, Math.abs(mean(pixels, y + 1, channel) - mean(pixels, y, channel)));
      return most;
    };
    /** The most the view's mean colour differs between two pictures in a row from `from` to `to`, in levels. */
    const apart = (a: Uint8Array, b: Uint8Array, from: number, to: number) => {
      let most = 0;
      for (let y = from; y <= to; y++) for (let channel = 0; channel < 3; channel++) most = Math.max(most, Math.abs(mean(a, y, channel) - mean(b, y, channel)));
      return most;
    };
    const differing = (a: Uint8Array, b: Uint8Array, from: number) => {
      let count = 0;
      for (let at = from * WIDTH * 4; at < a.length; at++) if (a[at] !== b[at]) count++;
      return count;
    };
    const cube = async () => {
      let lit = skyboxLightingCube(sky);
      for (const deadline = performance.now() + 30_000; !lit.cube; lit = skyboxLightingCube(sky)) {
        if (performance.now() > deadline) throw new Error("The sky's lighting cube never drew");
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const faces: number[] = [];
      for (let face = 0; face < 6; face++) {
        const pixels = await lit.cube.readPixels(face);
        faces.push(...(pixels as Float32Array));
      }
      return faces;
    };

    /** How much the clouds change the picture where the haze reaches, in levels, summed over its pixels. */
    const cloudContrast = async () => {
      const clear = await draw();
      for (const deadline = performance.now() + 30_000; !engine.getLoadedTexturesCache().every(({ isReady }) => isReady);) {
        if (performance.now() > deadline) throw new Error("The sky's clouds never loaded");
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      sky.setEnabled(false);
      cloudy!.setEnabled(true);
      const clouded = await draw();
      sky.setEnabled(true);
      cloudy!.setEnabled(false);
      let sum = 0;
      for (let at = row(0) * WIDTH * 4; at < row(HAZE_TOP) * WIDTH * 4; at++) sum += Math.abs(clouded[at]! - clear[at]!);
      return sum;
    };

    const line = row(-EYE / FAR);
    const measured = [];
    for (const view of views) {
      apply(view);
      const hazed = await draw();
      const fogged = view.clouds ? await cloudContrast() : 0;
      apply(view, { fogEnabled: false });
      const clear = await draw();
      const unhazed = view.clouds ? await cloudContrast() : 0;
      measured.push({ line: steepest(hazed, line - 3, line + 3), blend: steepest(hazed, line + 3, row(HAZE_TOP)), above: differing(hazed, clear, row(HAZE_TOP) + 1),
        bare: steepest(clear, line - 3, line + 3), hazed: apart(hazed, clear, line + 3, row(HAZE_TOP)), clouds: view.clouds ? { fogged, unhazed } : undefined });
    }

    // The sky without fog against the program without the haze, and the light under both.
    const view: HorizonView = { sun: 8, beside: 60 }, material = sky.material as ShaderMaterial;
    const source = ShaderStore.ShadersStore.hapticSkyFragmentShader!, bare = source.replace("skyHazed(d, color, front)", "color");
    if (bare === source) throw new Error("The sky's program has no haze to take out");
    ShaderStore.ShadersStore[`${BARE}FragmentShader`] = ShaderStore.ShadersStore[`${BARE}PixelShader`] = bare;
    const unfogged = [];
    for (const settings of [{ fogEnabled: false }, { fogMode: "exponential", fogDensity: 0 }] as Partial<SceneSettings>[]) {
      apply(view, settings);
      const now = await draw();
      material.shaderPath = { vertex: "hapticSky", fragment: BARE };
      const before = await draw();
      material.shaderPath = { vertex: "hapticSky", fragment: "hapticSky" };
      unfogged.push(differing(now, before, 0));
    }
    apply(view, { fogEnabled: false });
    await draw();
    const lightWithout = await cube();
    apply(view);
    await draw();
    const lightWith = await cube();
    graph.dispose();
    return { measured, unfogged, light: { texels: lightWith.length, differing: lightWith.filter((value, index) => value !== lightWithout[index]).length } };
  } finally {
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
