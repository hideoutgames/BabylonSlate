/**
 * Test-build-only proof of the screen-space effects' composition and Screen-Space Shadows: one fixed frame at the
 * iPad's 944 x 630 through the Forward FrameGraph, PBR, over a rough box, a mirror floor, an alpha-clipped leaf, a
 * translucent pane and an unlit pillar lit in 3D, under a shadowed sun and a point light, with one combination of
 * ambient occlusion, Real-Time Reflections, volumetric lighting and Screen-Space Shadows (`EffectsComposeVariant`).
 * It returns the presented frame, the spatial chain's output as the compose wrote it, the geometry pass's reflectivity,
 * the Screen-Space Shadows target, and the GL passes and texels covered of the frame (`GlSignatureRecorder`), so a
 * spec can compare two builds' frames and structure.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import "@babylonjs/core/Engines/Extensions/engine.readTexture";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import {
  normalizeCelShadingSettings,
  normalizeRenderEffectsSettings,
  normalizeRenderingQuality,
  normalizeShadowSettings,
} from "@haptic/core";
import { applyAuthoredLightProperties, compileMaterialPlan, drawWholeSpatialGeometry, setSceneRenderSettings, largeWorldEngineOptions } from "@haptic/render";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey, type MaterialBlendMode } from "@haptic/shader-graph";
import { GlSignatureRecorder, installGlSignature } from "@haptic/render/editor-proofs";
import { allowSceneScreenShadows } from "@haptic/render/render-settings";
import type { SpatialEffectsGraph } from "@haptic/render/editor-proofs";
import { setUnlitMaterial } from "@haptic/render/editor-proofs";

/** How the proof's view draws its spatial geometry pass, and what its scene holds that may reflect. */
export type EffectsComposeView = {
  /** A game's world view: the pass starts from the scene's depth. */
  game?: boolean;
  /** Reflections planned and never idled, over the whole geometry pass (`drawWholeSpatialGeometry`): the comparison. */
  whole?: boolean;
  multisampled?: boolean;
  /**
   * `mirrors`: the metal floor, with a metal and a high-Specular block among the others; `behind`: such surfaces only
   * behind the camera; `none`: no Material that may reflect.
   */
  reflective?: "mirrors" | "behind" | "none";
  /** Leaves out the translucent pane. */
  opaque?: boolean;
};

export type EffectsComposeVariant = "ao" | "fog" | "reflections" | "ao-fog" | "all" | "screen-shadows";

/** A readback as base64 of its typed array: `u8` bytes, `f32` floats or `u16` half floats. */
export type EffectsReadback = { width: number; height: number; type: "u8" | "f32" | "u16"; data: string };

export type EffectsComposeCapture = {
  variant: EffectsComposeVariant;
  renderer: string;
  /** The presented frame, RGBA8 bottom row first, and as a PNG data URL (top row first). */
  frame: EffectsReadback;
  png: string;
  /** The spatial chain's output (the colour the effects composed), the geometry pass's reflectivity, the screen shadows. */
  composed: EffectsReadback | null;
  reflectivity: EffectsReadback | null;
  screenShadows: EffectsReadback | null;
  /** The frame's GL passes and texels covered, and its graph tasks. */
  passes: number;
  texelsCovered: number;
  passList: string[];
  tasks: string[];
};

const WIDTH = 944;
const HEIGHT = 630;

function base64(bytes: Uint8Array): string {
  let text = "";
  for (let index = 0; index < bytes.length; index += 0x8000)
    text += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(text);
}

function readback(values: ArrayBufferView, width: number, height: number): EffectsReadback {
  const type = values instanceof Float32Array ? "f32" : values instanceof Uint16Array ? "u16" : "u8";
  return { width, height, type, data: base64(new Uint8Array(values.buffer, values.byteOffset, values.byteLength)) };
}

function png(pixels: Uint8Array): string {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext("2d")!;
  const image = context.createImageData(WIDTH, HEIGHT);
  for (let row = 0; row < HEIGHT; row++)
    image.data.set(pixels.subarray((HEIGHT - 1 - row) * WIDTH * 4, (HEIGHT - row) * WIDTH * 4), row * WIDTH * 4);
  context.putImageData(image, 0, 0);
  return canvas.toDataURL("image/png");
}

export async function runEffectsComposeProof(variant: EffectsComposeVariant, largeWorld = false, view: EffectsComposeView = {}): Promise<EffectsComposeCapture> {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true, ...largeWorldEngineOptions(largeWorld) });
  engine.setHardwareScalingLevel(1);
  engine.setSize(WIDTH, HEIGHT);
  const scene = new Scene(engine);
  try {
    scene.clearColor = new Color4(0.02, 0.03, 0.05, 1);
    const camera = new FreeCamera("camera", new Vector3(0, 240, -500), scene);
    camera.setTarget(new Vector3(0, 40, 150));
    camera.minZ = 10;
    camera.maxZ = 6000;
    scene.activeCamera = camera;
    allowSceneScreenShadows(scene, () => true);
    const ao = variant === "ao" || variant === "ao-fog" || variant === "all";
    const reflections = variant === "reflections" || variant === "all";
    const fog = variant === "fog" || variant === "ao-fog" || variant === "all";
    const effects = normalizeRenderEffectsSettings({
      ambientOcclusion: { enabled: ao, resolutionScale: 0.5, radius: 60, strength: 2 },
      reflections: { enabled: reflections, maxSteps: 64, thickness: 30 },
      volumetricLighting: { enabled: fog, resolutionScale: 0.5, steps: 16, density: 0.0004, maxDistance: 2000, intensity: 1 },
    });
    setSceneRenderSettings(scene, {
      mode: "pbr",
      effects,
      cel: normalizeCelShadingSettings({ outlinesEnabled: false }),
      antiAliasing: { method: view.multisampled ? "msaa" : "off" },
      quality: normalizeRenderingQuality({
        resolution: { scale: 1, dynamic: false },
        // Each effect's full work, so the frames compare the compose alone.
        postprocessing: {
          resolutionScale: 1, ambientOcclusion: true, reflections: true, volumetricLighting: true,
          ambientOcclusionDetail: "full", volumetricDetail: "full", antiAliasingQuality: "high",
        },
      }),
      // Screen-Space Shadows over a coarse sun map, which leaves the contacts to them.
      shadows: variant === "screen-shadows"
        ? normalizeShadowSettings({ cascades: 1, mapSize: 256, distance: 6000, screenShadows: "high" })
        : normalizeShadowSettings({ cascades: 2, mapSize: 512, distance: 3000, screenShadows: "off" }),
    });

    const material = async (name: string, color: number[], metallic: number, roughness: number, blendMode: MaterialBlendMode = "opaque", opacity = 1, specular = 0.5) => {
      const doc = createDefaultMaterialDocument(name);
      doc.blendMode = blendMode;
      doc.nodes.find((node) => node.id === "baseColor")!.properties.value = color;
      const output = doc.nodes.find((node) => node.id === "output")!.properties;
      output[materialPinDefaultPropertyKey("metallic")] = [metallic];
      output[materialPinDefaultPropertyKey("roughness")] = [roughness];
      if (specular !== 0.5) output[materialPinDefaultPropertyKey("specular")] = [specular];
      if (blendMode !== "opaque") output[materialPinDefaultPropertyKey("opacity")] = [opacity];
      const lowered = lowerMaterialDocument(doc);
      if (!lowered.ok) throw new Error(`${name} did not lower`);
      const compiled = compileMaterialPlan(lowered.plan, { scene, name });
      if (!compiled.ok) throw new Error(`${name} did not compile`);
      await compiled.ready;
      return compiled.material;
    };
    const rough = await material("rough", [0.8, 0.8, 0.8], 0, 0.7);
    const mirror = await material("mirror", [0.9, 0.9, 0.9], view.reflective === "none" || view.reflective === "behind" ? 0 : 1, 0.05);
    const clipped = await material("clipped", [0.3, 0.7, 0.3], 0, 0.4, "masked", 0.8);
    const glass = await material("glass", [0.6, 0.8, 1], 0, 0.1, "translucent", 0.3);

    const floor = MeshBuilder.CreateGround("floor", { width: 1200, height: 3000 }, scene);
    floor.position.z = 1000;
    floor.material = mirror;
    const box = MeshBuilder.CreateBox("box", { size: 80 }, scene);
    box.position.set(-140, 40, 80);
    box.rotation.y = 0.4;
    box.material = rough;
    const block = MeshBuilder.CreateBox("block", { width: 120, height: 50, depth: 60 }, scene);
    block.position.set(90, 25, -60);
    block.rotation.y = -0.3;
    block.material = rough;
    const leaf = MeshBuilder.CreateBox("leaf", { width: 100, height: 120, depth: 10 }, scene);
    leaf.position.set(140, 60, 120);
    leaf.material = clipped;
    const pane = MeshBuilder.CreatePlane("pane", { width: 100, height: 70 }, scene);
    pane.position.set(-20, 50, -40);
    pane.material = glass;
    if (view.opaque) pane.dispose();
    const pillar = MeshBuilder.CreateCylinder("pillar", { diameter: 50, height: 160, tessellation: 16 }, scene);
    pillar.position.set(20, 80, 240);
    setUnlitMaterial(pillar, { textured: false, backFaceCulling: true, fog: true, role: "world", lighting: "3d" }, {
      texture: null, color: [0.9, 0.4, 0.2], alpha: 1, cutoff: 0, blend: false, textureAlpha: false, twoSided: false,
    });

    if (view.reflective === "mirrors" || view.reflective === "behind") {
      const steel = await material("steel", [0.7, 0.7, 0.75], 1, 0.2);
      const lacquer = await material("lacquer", [0.5, 0.1, 0.1], 0, 0.1, "opaque", 1, 1);
      for (const [name, x, surface] of [["steel", -60, steel], ["lacquer", 200, lacquer]] as const) {
        const shape = MeshBuilder.CreateSphere(name, { diameter: 70 }, scene);
        shape.position.set(x, 60, view.reflective === "behind" ? -2000 : 20);
        shape.material = surface;
      }
    }
    if (view.whole) drawWholeSpatialGeometry(scene, true);

    const sun = new DirectionalLight("sun", new Vector3(0.45, -0.5, 0.6).normalize(), scene);
    applyAuthoredLightProperties(sun, { color: [1, 0.95, 0.85], intensity: 3, castShadows: true, range: 4000, outerAngle: 70, innerAngle: 40 });
    const lamp = new PointLight("lamp", new Vector3(100, 200, 0), scene);
    applyAuthoredLightProperties(lamp, { color: [0.6, 0.7, 1], intensity: 8, castShadows: false, range: 1000, outerAngle: 70, innerAngle: 40 });

    const graph = new ForwardSceneFrameGraph(scene, { seedsFromSceneDepth: view.game === true });
    const internals = graph as unknown as { graph?: FrameGraph; effectsGraph?: { spatial?: SpatialEffectsGraph } };
    const deadline = performance.now() + 60_000;
    await graph.prepare(camera);
    while (!graph.readiness(camera).ready) {
      if (performance.now() > deadline) throw new Error(`${variant}: readiness timed out`);
      await new Promise<void>((resolve) => setTimeout(resolve, 16));
      await graph.prepare(camera);
    }
    const spatial = internals.effectsGraph?.spatial;
    const frameGraph = internals.graph;
    if (!frameGraph || (!spatial && view.reflective !== "none")) throw new Error(`${variant}: the view has no spatial effects`);
    const read = (handle: number): EffectsReadback => {
      const texture = frameGraph.textureManager.getTextureFromHandle(handle)!;
      return readback(engine._readTexturePixelsSync(texture, texture.width, texture.height) as ArrayBufferView, texture.width, texture.height);
    };
    let composed: EffectsReadback | null = null, reflectivity: EffectsReadback | null = null, screenShadows: EffectsReadback | null = null;
    // Read as each pass leaves its target: later passes may reuse it within the frame.
    const observers: (() => void)[] = [];
    const last = spatial?.tasks[spatial.tasks.length - 1];
    if (last) {
      const observer = last.onAfterTaskExecute.add(() => { composed = read(spatial!.output); });
      observers.push(() => last.onAfterTaskExecute.remove(observer));
    }
    const geometry = spatial?.geometry;
    if (reflections && !geometry && !view.reflective) throw new Error(`${variant}: the view has no spatial geometry pass`);
    if (spatial?.reflections && geometry) {
      const observer = geometry.onAfterTaskExecute.add(() => { reflectivity = read(geometry.geometryReflectivityTexture); });
      observers.push(() => geometry.onAfterTaskExecute.remove(observer));
    }
    const shadows = spatial?.screenShadows;
    if (shadows) {
      const observer = shadows.task.onAfterTaskExecute.add(() => { screenShadows = read(shadows.output); });
      observers.push(() => shadows.task.onAfterTaskExecute.remove(observer));
    }
    const recorder = new GlSignatureRecorder();
    let record: ReturnType<GlSignatureRecorder["endFrame"]> = null;
    try {
      // Shadow maps and the screen shadows settle over the first frames; the last one is the capture, and its GL calls
      // are the frame's structure.
      for (let presented = 0; presented < 6;) {
        const capture = presented === 5;
        const uninstall = capture ? installGlSignature(engine._gl as WebGL2RenderingContext, recorder) : null;
        if (capture) { recorder.start(); recorder.beginFrame(); }
        engine.beginFrame();
        let rendered: boolean;
        try { rendered = graph.render(camera, false).rendered !== false; } finally {
          engine.endFrame();
          if (capture) record = recorder.endFrame();
          uninstall?.();
        }
        if (rendered) presented++;
        else {
          if (performance.now() > deadline) throw new Error(`${variant}: presentation timed out`);
          await new Promise<void>((resolve) => setTimeout(resolve, 16));
          await graph.prepare(camera);
        }
      }
    } finally { for (const remove of observers) remove(); }
    const pixels = await engine.readPixels(0, 0, WIDTH, HEIGHT);
    const bytes = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
    const frameRecord = record as ReturnType<GlSignatureRecorder["endFrame"]>;
    const result: EffectsComposeCapture = {
      variant,
      renderer: engine.getGlInfo().renderer,
      frame: readback(bytes, WIDTH, HEIGHT),
      png: png(bytes),
      composed,
      reflectivity,
      screenShadows,
      passes: frameRecord?.passes ?? 0,
      texelsCovered: frameRecord?.texelsCovered ?? 0,
      passList: recorder.stats()?.structures[0]?.passes ?? [],
      tasks: graph.taskNames(),
    };
    graph.dispose();
    await graph.whenReleased();
    return result;
  } finally {
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
