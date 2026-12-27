/**
 * Test-build-only proof, on the real GPU, that a world view draws whole water in every frame of a Water Style switch: a
 * Global Water Volume fills the picture over a magenta seabed, and a frame that shows any of it bare lost water. The new
 * style's programs are held back as a driver that compiles in parallel holds them (SwiftShader links inside the call), so
 * the frames between the choice and the change are seen too. The view is a `SceneRenderCoordinator` with `compileHolds`
 * on a world Scene, drawing steady frames after the water update a frame of Play makes first.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import {
  createDefaultWaterDefinition, normalizeRenderingQuality, normalizeShadowSettings, normalizeWaterBody, normalizeWaterProjectSettings, qualityPresetPatch,
  UNITS_PER_METRE, waterStyleDefinition, type QualityLevel, type WaterStyle,
} from "@haptic/core";
import { builtInWaterMaterial, createWaterMesh, setSceneRenderSettings, setSceneWaterTime } from "@haptic/render";
import { glErrorTraceEntries, installGlErrorTrace } from "@haptic/render/gl-error-trace";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey } from "@haptic/shader-graph";
import { compileMaterialPlan, sceneWaterStylePending, setSceneBindsPreviousEffects, settleSceneWater } from "@haptic/render/editor-proofs";

const M = UNITS_PER_METRE;
/** The frames a switch is held at. */
const HELD_FRAMES = 6;

export interface WaterStyleSwitch {
  style: WaterStyle;
  /** Frames of the switch, held ones included, that drew, and that did not. */
  drawn: number;
  undrawn: number;
  /** What the frames that did not draw waited for. */
  blockers: string[];
  /** Bare seabed pixels of the worst frame. */
  bare: number;
  /** While its programs were held: the switch waited, and the largest change of a channel from the frame before it. */
  waited: boolean;
  heldDifference: number;
  /** Frames from the programs' release to the change; -1 never. */
  changedAfter: number;
  /** Mean colour once the new style draws. */
  color: number[];
}

/** An unlit Material that is magenta in every light. */
async function magenta(scene: Scene) {
  const doc = createDefaultMaterialDocument("seabed");
  doc.shadingModel = "unlit";
  doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== "output");
  const output = doc.nodes.find((node) => node.id === "output")!.properties;
  output[materialPinDefaultPropertyKey("baseColor")] = [0, 0, 0];
  output[materialPinDefaultPropertyKey("emissive")] = [1, 0, 1];
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error("The seabed did not lower.");
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: "seabed" });
  if (!compiled.ok) throw new Error("The seabed did not compile.");
  await compiled.ready;
  return compiled.material;
}

export async function runWaterStyleProof(styles: readonly WaterStyle[], quality: QualityLevel) {
  const untrace = installGlErrorTrace();
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 72;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 6 * M, -10 * M), scene);
  camera.setTarget(new Vector3(0, 0, 0));
  camera.minZ = 10;
  camera.maxZ = 2000 * M;
  scene.activeCamera = camera;
  scene.clearColor = new Color4(0.6, 0.75, 0.9, 1);
  setSceneBindsPreviousEffects(scene);
  const choose = (style: WaterStyle) => setSceneRenderSettings(scene, {
    mode: "pbr", quality: normalizeRenderingQuality(qualityPresetPatch(quality)), shadows: normalizeShadowSettings({ cascades: 1, maxLocalLights: 0 }),
    water: normalizeWaterProjectSettings({ style }),
  });
  choose(styles[0]!);
  new DirectionalLight("sun", new Vector3(0.3, -1, 0.4), scene).intensity = 3;
  const seabed = MeshBuilder.CreateGround("seabed", { width: 4000 * M, height: 4000 * M }, scene);
  seabed.position.y = -30 * M;
  seabed.material = await magenta(scene);
  createWaterMesh(scene, "sea", normalizeWaterBody({ depth: 30 * M }, "global"), createDefaultWaterDefinition(), builtInWaterMaterial(scene));
  let time = 4;
  setSceneWaterTime(scene, time);
  const coordinator = new SceneRenderCoordinator(scene, { compileHolds: true });

  // The driver: every Effect made while it holds, and none made before, reports not ready until released.
  let holding = false;
  const held = new Set<Effect>(), created = new Set<Effect>(), known = new WeakSet<Effect>();
  const createEffect = engine.createEffect.bind(engine) as (...args: unknown[]) => Effect;
  engine.createEffect = ((...args: unknown[]) => {
    const effect = createEffect(...args);
    if (!holding) known.add(effect);
    else if (!known.has(effect) && !created.has(effect)) {
      created.add(effect);
      held.add(effect);
      const isReady = effect.isReady.bind(effect);
      effect.isReady = function heldIsReady() { return !held.has(effect) && isReady(); };
    }
    return effect;
  }) as typeof engine.createEffect;

  const frame = (steady: boolean) => {
    engine.beginFrame();
    try {
      settleSceneWater(scene);
      return coordinator.render(!steady).rendered;
    } finally {
      engine.endFrame();
    }
  };
  const read = async () => {
    const pixels = await engine.readPixels(0, 0, canvas.width, canvas.height);
    return new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength).slice();
  };
  const bare = (pixels: Uint8Array) => {
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i]! > 200 && pixels[i + 1]! < 60 && pixels[i + 2]! > 200) count++;
    return count;
  };
  const pause = () => new Promise((resolve) => setTimeout(resolve, 5));
  try {
    settleSceneWater(scene, true);
    for (let attempt = 0; !(coordinator.isReady() && frame(false) && frame(false)); attempt++) {
      if (attempt > 400) throw new Error("The world view did not settle.");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    for (let i = 0; i < 4; i++) { frame(true); await pause(); }
    const first = await read(), switches: WaterStyleSwitch[] = [];
    for (const style of styles.slice(1)) {
      const entry: WaterStyleSwitch = { style, drawn: 0, undrawn: 0, blockers: [], bare: 0, waited: true, heldDifference: 0, changedAfter: -1, color: [] };
      const before = await read();
      const draw = async () => {
        if (frame(true)) entry.drawn++;
        else {
          entry.undrawn++;
          entry.blockers = [...new Set([...entry.blockers, ...coordinator.diagnostics().readinessBlockers])];
        }
        const pixels = await read();
        entry.bare = Math.max(entry.bare, bare(pixels));
        await pause();
        return pixels;
      };
      holding = true;
      created.clear();
      choose(style);
      // Water stands still while the programs are held: any change of the picture is the switch's own.
      for (let i = 0; i < HELD_FRAMES; i++) {
        const pending = sceneWaterStylePending(scene), asked = held.size;
        const pixels = await draw();
        // A style whose programs are all there changes at once; one that asked for a program waits for it.
        if (pending && asked > 0 && !sceneWaterStylePending(scene)) entry.waited = false;
        if (sceneWaterStylePending(scene)) for (let at = 0; at < pixels.length; at++) entry.heldDifference = Math.max(entry.heldDifference, Math.abs(pixels[at]! - before[at]!));
      }
      holding = false;
      held.clear();
      for (let i = 0; i < 240 && entry.changedAfter < 0; i++) {
        setSceneWaterTime(scene, time += 1 / 60);
        await draw();
        if (!sceneWaterStylePending(scene)) entry.changedAfter = i;
      }
      // Through the waves' own change and past it.
      for (let i = 0; i < 40; i++) {
        setSceneWaterTime(scene, time += 1 / 12);
        await draw();
      }
      const pixels = await read();
      entry.color = [0, 1, 2].map((channel) => {
        let sum = 0;
        for (let at = channel; at < pixels.length; at += 4) sum += pixels[at]!;
        return Math.round(sum / (pixels.length / 4));
      });
      switches.push(entry);
    }
    // The view prepares itself anew while a style's programs are held, as a quality change makes it: the style still comes.
    const last = styles.at(-1)!, other = styles.find((style) => waterStyleDefinition(style).shading !== waterStyleDefinition(last).shading);
    let interruptedAfter = other === undefined ? 0 : -1;
    if (other !== undefined) {
      created.clear();
      holding = true;
      choose(other);
      // Before any pass has asked for the new Material: the strict frames that follow ask for none.
      coordinator.invalidate();
      for (let i = 0; i < HELD_FRAMES; i++) {
        frame(true);
        await pause();
      }
      holding = false;
      held.clear();
      for (let i = 0; i < 400 && interruptedAfter < 0; i++) {
        frame(true);
        await pause();
        if (!sceneWaterStylePending(scene)) interruptedAfter = i;
      }
    }
    return { bare: bare(first), interruptedAfter, switches, glErrors: [...new Set(glErrorTraceEntries().map((entry) => `${entry.call}: ${entry.code}`))] };
  } finally {
    untrace();
    coordinator.dispose();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
