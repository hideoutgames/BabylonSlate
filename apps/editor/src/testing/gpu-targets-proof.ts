/**
 * Test-build-only proof that what the engine leaves unstored and unshaded changes no pixel: multisampled scene samples
 * discarded after their last resolve (`sample-discard.ts`), a Mirror's and a Fast capture's depth (`render-target-depth.ts`)
 * and a Mirror's target outside the surface's footprint (`PlanarMirrorTarget.drawnArea`). One world per
 * `GpuTargetsWorld`, drawn through the production scene view with two Mirrors (one partly off screen, both reflecting a
 * large floor), a Fast and a High Quality capture on screens, particles, an outline and a Scene Layer over it.
 *
 * Each camera pose is drawn twice in one page: as the engine draws it, and with every sample and depth kept and no
 * scissor (`reference`). In the first, whatever the engine discards is overwritten at once (`poisonDiscards`: colour with
 * a loud value, depth with the near plane), so a pass that still reads it shows it on every driver, also one that
 * ignores `invalidateFramebuffer`. Then the graphics context is lost and restored, and the poses compared again.
 *
 * The reference is what the console gives: `gpudebug mirrorscissor off`, `gpudebug targetdepth off` and `discardsamples
 * off`. `switches` instead takes each part of `gpudebug` off and on again in one view with every effect.
 *
 * `pixelArt` draws the world as Pixel Art, which reads its samples' color, depth and outline masks after its world's
 * passes and keeps a picture between frames: the same comparison holds for it.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { Material } from "@babylonjs/core/Materials/material";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { Scene } from "@babylonjs/core/scene";
import {
  createDefaultRenderTargetCaptureProperties, createDefaultWaterDefinition, decalBindings, GPU_DEBUG_PARTS, type GpuDebugPart, normalizeRenderEffectsSettings, normalizeRenderingQuality,
  normalizePixelArtSettings, normalizeShadowSettings, normalizeWaterBody, parseMirrorProperties, type RenderTargetCaptureQuality,
} from "@haptic/core";
import {
  applyAuthoredLightProperties, bindParticleMaterial, builtInWaterMaterial, compileMaterialPlan, configureEditorRenderingGroups, createBabylonParticleSystem,
  createWaterMesh, redrawMirrorReflections, RenderTargetCaptures, setSceneWaterTime, SharedOutlineOwner, updateSceneWater,
} from "@haptic/render";
import { saveGlCalls, setGlCallSaving } from "@haptic/render/gl-call-savings";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { setOutlineContribution } from "@haptic/render/shared-outline-contributions";
import { allowSceneScreenShadows, setSceneGpuDebug } from "@haptic/render/render-settings";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey } from "@haptic/shader-graph";
// The engine-wide registrations a shipped Engine loads before it exists (multiple render targets among them).
import "@haptic/render/babylon-registrations";
import {
  antiAliasingSettingsFor, buildSceneLayerHud, createMirrorSurfaceMesh, GlSignatureRecorder, installGlSignature, mirrorDiagnostics, pendingDriverEffects,
  SCENE_LAYER_HUD_CANVAS, SceneLayerCompositor, sceneDecalStats, setDecalMaterialSource, setDiscardSamples, setSceneRenderSettings, setUnlitMaterial, upsertDecals,
} from "@haptic/render/editor-proofs";
import { loseAndRestoreContext } from "./context-restore-proof";

const WIDTH = 640;
const HEIGHT = 400;
const SETTLED_FRAMES = 4;

/**
 * `split`: water and Decals in view, whose passes draw into the scene's samples after the objects pass. `whole`: the
 * same graph with both out of view, so the objects pass is the last. `display`: Display Space colour without a chain or
 * water, whose samples present by one blit. `effects`: bloom, ambient occlusion and reflections over the split.
 */
export const GPU_TARGETS_WORLDS = ["split", "whole", "display", "effects"] as const;
export type GpuTargetsWorld = (typeof GPU_TARGETS_WORLDS)[number];

/** How two images of one pose differ, over their colour channels. */
export type ImageDifference = { pixels: number; largest: number; mean: number };
/** The box of the pixels that differ, from the bottom left; null when none does. */
export type DifferenceBox = [x0: number, y0: number, x1: number, y1: number] | null;
export type GpuTargetsPose = { name: string; difference: ImageDifference; repeat: ImageDifference; image: string; reference: string; colours: number };
export type DiscardCounts = {
  /** Discards per frame, and the bytes of the renderbuffers they name (samples included). */
  calls: number;
  /** Samples per pixel the driver gave, which may be more than asked for. */
  driverSamples: number;
  multisampledBytes: number;
  depthBytes: number;
  /** Per Mirror pass, the scissor's share of its target. */
  mirrorAreas: number[];
};
/** A view before a switch went off, while it was off and once it was on again. */
export type GpuSwitchResult = {
  part: GpuDebugPart; off: ImageDifference; back: ImageDifference; backBox: DifferenceBox;
  tasks: { before: string[]; off: string[]; back: string[] };
  /** The texture types of the bloom blurs' and the Display Color pass's own targets. */
  types: { before: number[]; off: number[]; back: number[] };
  image: string;
};
export type GpuTargetsProof = {
  renderer: string; samples: number; tasks: string[]; poses: GpuTargetsPose[]; frame: DiscardCounts;
  /** The same counts in a reference frame, with every switch off. */
  referenceFrame: DiscardCounts;
  switches: GpuSwitchResult[]; passes: string[]; glErrors: number[];
};

const native = (engine: AbstractEngine) => (engine as unknown as { _gl: WebGL2RenderingContext })._gl;

/** Bytes per sample and pixel of the renderbuffer formats the engine's targets use. */
function formatBytes(gl: WebGL2RenderingContext, format: number): number {
  switch (format) {
    case gl.RGBA16F: return 8;
    case gl.DEPTH32F_STENCIL8: return 8;
    case gl.DEPTH_COMPONENT16: return 2;
    default: return 4;
  }
}

/**
 * Overwrites what `gl` is told to discard, after telling it, and counts it into `counts`. Returns the restore. A later
 * pass that loads a discarded attachment then draws over the overwritten values, whatever the driver does with a discard.
 */
function poisonDiscards(gl: WebGL2RenderingContext, counts: DiscardCounts): () => void {
  const invalidate = gl.invalidateFramebuffer;
  gl.invalidateFramebuffer = function (target: number, attachments: number[]) {
    invalidate.call(gl, target, attachments);
    counts.calls += 1;
    const drawn = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const framebuffer = target === gl.READ_FRAMEBUFFER ? gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null : drawn;
    const colorMask = gl.getParameter(gl.COLOR_WRITEMASK) as boolean[], depthMask = gl.getParameter(gl.DEPTH_WRITEMASK) as boolean;
    const scissor = gl.isEnabled(gl.SCISSOR_TEST), renderbuffer = gl.getParameter(gl.RENDERBUFFER_BINDING) as WebGLRenderbuffer | null;
    if (framebuffer !== drawn) gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.disable(gl.SCISSOR_TEST);
    const buffers = Array.from({ length: gl.getParameter(gl.MAX_DRAW_BUFFERS) as number }, (_, index) => gl.getParameter(gl.DRAW_BUFFER0 + index) as number);
    for (const attachment of attachments) {
      if (framebuffer) {
        const at = (name: number) => gl.getFramebufferAttachmentParameter(gl.DRAW_FRAMEBUFFER, attachment, name) as unknown;
        if (at(gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE) === gl.RENDERBUFFER) {
          gl.bindRenderbuffer(gl.RENDERBUFFER, at(gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME) as WebGLRenderbuffer);
          const size = (name: number) => gl.getRenderbufferParameter(gl.RENDERBUFFER, name) as number;
          const samples = size(gl.RENDERBUFFER_SAMPLES);
          const bytes = size(gl.RENDERBUFFER_WIDTH) * size(gl.RENDERBUFFER_HEIGHT) * Math.max(1, samples) * formatBytes(gl, size(gl.RENDERBUFFER_INTERNAL_FORMAT));
          counts.driverSamples = Math.max(counts.driverSamples, samples);
          if (samples > 1) counts.multisampledBytes += bytes; else counts.depthBytes += bytes;
        }
      }
      if (attachment === gl.DEPTH_ATTACHMENT || attachment === gl.DEPTH) gl.clearBufferfv(gl.DEPTH, 0, [0]);
      else if (attachment === gl.STENCIL_ATTACHMENT || attachment === gl.STENCIL) gl.clearBufferiv(gl.STENCIL, 0, [0xaa]);
      else if (framebuffer) {
        const index = attachment - gl.COLOR_ATTACHMENT0;
        gl.drawBuffers(Array.from({ length: index + 1 }, (_, slot) => slot === index ? attachment : gl.NONE));
        gl.clearBufferfv(gl.COLOR, index, [8, 0, 8, 1]);
        gl.drawBuffers(buffers);
      }
    }
    gl.bindRenderbuffer(gl.RENDERBUFFER, renderbuffer);
    if (scissor) gl.enable(gl.SCISSOR_TEST);
    gl.depthMask(depthMask);
    gl.colorMask(colorMask[0]!, colorMask[1]!, colorMask[2]!, colorMask[3]!);
    if (framebuffer !== drawn) gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, drawn);
  };
  return () => { gl.invalidateFramebuffer = invalidate; };
}

function difference(a: Uint8Array, b: Uint8Array): ImageDifference {
  let pixels = 0, largest = 0, sum = 0;
  for (let at = 0; at < a.length; at += 4) {
    let differs = false;
    for (let channel = 0; channel < 3; channel += 1) {
      const by = Math.abs(a[at + channel]! - b[at + channel]!);
      sum += by;
      if (by > largest) largest = by;
      if (by) differs = true;
    }
    if (differs) pixels += 1;
  }
  return { pixels, largest, mean: sum / (a.length / 4 * 3) };
}

function differenceBox(a: Uint8Array, b: Uint8Array): DifferenceBox {
  let box: DifferenceBox = null;
  for (let at = 0; at < a.length; at += 4) {
    if (a[at] === b[at] && a[at + 1] === b[at + 1] && a[at + 2] === b[at + 2]) continue;
    const x = (at / 4) % WIDTH, y = Math.floor(at / 4 / WIDTH);
    box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] : [x, y, x, y];
  }
  return box;
}

/** `pixels` (bottom row first) as a PNG data URL. */
function png(pixels: Uint8Array, width: number, height: number): string {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const image = new ImageData(width, height);
  for (let y = 0; y < height; y += 1) image.data.set(pixels.subarray(y * width * 4, (y + 1) * width * 4), (height - 1 - y) * width * 4);
  for (let at = 3; at < image.data.length; at += 4) image.data[at] = 255;
  canvas.getContext("2d")!.putImageData(image, 0, 0);
  return canvas.toDataURL("image/png");
}

async function material(scene: Scene, name: string, color: number[], metallic: number, roughness: number, domain?: "decal", emissive?: number[]): Promise<Material> {
  const doc = createDefaultMaterialDocument(name, domain);
  doc.nodes.find((node) => node.id === "baseColor")!.properties.value = color;
  const output = doc.nodes.find((node) => node.id === "output")!.properties;
  if (!domain) {
    output[materialPinDefaultPropertyKey("metallic")] = [metallic];
    output[materialPinDefaultPropertyKey("roughness")] = [roughness];
    if (emissive) output[materialPinDefaultPropertyKey("emissive")] = emissive;
  }
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error(`${name} did not lower`);
  const compiled = compileMaterialPlan(lowered.plan, { scene, name });
  if (!compiled.ok) throw new Error(`${name} did not compile`);
  await compiled.ready;
  return compiled.material;
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 16));

async function readBackbuffer(engine: AbstractEngine, width: number, height: number): Promise<Uint8Array> {
  const pixels = await engine.readPixels(0, 0, width, height);
  return new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength).slice();
}

const CAPTURES: readonly RenderTargetCaptureQuality[] = ["fast", "highQuality"];

/** Camera poses: the Mirrors small, one partly off screen, close to one, and its footprint past the view's edges. */
const POSES: ReadonlyArray<{ name: string; position: [number, number, number]; target: [number, number, number] }> = [
  { name: "start", position: [0, 260, -700], target: [0, 60, 100] },
  { name: "moved", position: [60, 230, -640], target: [40, 80, 100] },
  { name: "partly off screen", position: [120, 200, -500], target: [260, 90, 300] },
  { name: "close", position: [-40, 160, 60], target: [-40, 140, 380] },
];

export async function runGpuTargetsProof(options: { world: GpuTargetsWorld; samples: 2 | 4; switches?: boolean; pixelArt?: boolean }): Promise<GpuTargetsProof> {
  const { world } = options;
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  saveGlCalls(engine);
  engine.setSize(WIDTH, HEIGHT);
  const scene = new Scene(engine);
  const disposers: (() => unknown)[] = [];
  const glErrors: number[] = [];
  try {
    scene.clearColor = new Color4(0.05, 0.06, 0.09, 1);
    configureEditorRenderingGroups(scene);
    allowSceneScreenShadows(scene, () => false);
    const { method, quality } = antiAliasingSettingsFor(options.samples === 4 ? "msaa4" : "msaa2");
    setSceneRenderSettings(scene, {
      mode: "pbr",
      effects: normalizeRenderEffectsSettings({
        colorPipeline: { mode: world === "display" ? "displaySpace" : "sceneLinear" },
        ...(world === "effects" ? {
          ambientOcclusion: { enabled: true }, bloom: { enabled: true, threshold: 0.6 }, reflections: { enabled: true }, volumetricLighting: { enabled: true, density: 0.0004 },
        } : {}),
        // The Display Color pass then writes a target of its own.
        ...(options.switches ? { upscaling: { enabled: true, renderScale: 0.75 } } : {}),
      }),
      antiAliasing: { method },
      quality: normalizeRenderingQuality({ postprocessing: { profile: "high", preset: "high", antiAliasingQuality: quality } }),
      shadows: normalizeShadowSettings({ cascades: 1, mapSize: 512, distance: 3000 }),
      // The world as Pixel Art, 100 game pixels down the view: it draws single-sampled, and its Mirrors, captures and
      // Scene Layer draw as without it.
      pixelArt: normalizePixelArtSettings({ enabled: options.pixelArt === true, height: 100 }),
    });
    const camera = new FreeCamera("Main Camera", new Vector3(...POSES[0]!.position), scene);
    camera.minZ = 10;
    camera.maxZ = 8000;
    scene.activeCamera = camera;

    const rough = await material(scene, "rough", [0.8, 0.78, 0.75], 0, 0.75);
    const glossy = await material(scene, "glossy", [0.9, 0.55, 0.2], world === "effects" ? 1 : 0, 0.3);
    const floor = MeshBuilder.CreateGround("floor", { width: 2400, height: 2400 }, scene);
    floor.position.z = 300;
    floor.material = rough;
    const box = MeshBuilder.CreateBox("box", { size: 100 }, scene);
    box.position.set(-160, 50, 100);
    box.rotation.y = 0.5;
    box.material = glossy;
    const ball = MeshBuilder.CreateSphere("ball", { diameter: 140, segments: 20 }, scene);
    ball.position.set(150, 70, 150);
    ball.material = glossy;
    applyAuthoredLightProperties(new HemisphericLight("fill", Vector3.Up(), scene),
      { color: [0.5, 0.6, 0.8], intensity: 0.35, castShadows: false, range: 1200, outerAngle: 70, innerAngle: 40, groundColor: [0.2, 0.18, 0.15] });
    applyAuthoredLightProperties(new DirectionalLight("sun", new Vector3(0.4, -0.8, 0.5).normalize(), scene),
      { color: [1, 0.95, 0.85], intensity: 2, castShadows: true, range: 1200, outerAngle: 70, innerAngle: 40, groundColor: [0, 0, 0] });

    const front = createMirrorSurfaceMesh(scene, "front mirror", parseMirrorProperties({ width: 260, height: 180 }));
    front.position.set(-40, 140, 380);
    const side = createMirrorSurfaceMesh(scene, "side mirror", parseMirrorProperties({ width: 240, height: 240, resolutionScale: 0.75 }));
    side.position.set(420, 130, 260);
    side.rotation.y = 0.7;

    // Water and Decals, or both far behind the camera: the graph is the same and its split idle.
    const behind = world === "whole" ? -6000 : 0;
    let decalsReady = () => true;
    if (world !== "display") {
      const water = { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0, detailWaves: 0, refraction: 0.35 };
      const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 400, length: 300, resolution: 8 }), water, builtInWaterMaterial(scene));
      lake.position.set(-80, 25, 40 + behind);
      setSceneWaterTime(scene, 0);
      disposers.push(() => lake.dispose());
      const scorch = await material(scene, "scorch", [0.9, 0.1, 0.1], 0, 0.5, "decal") as NodeMaterial;
      setDecalMaterialSource(scene, { resolve: () => scorch });
      const root = new Mesh("decal root", scene);
      root.position.set(120, 0, 40 + behind);
      upsertDecals(scene, "decal", root, decalBindings([
        { id: "a", classId: "DecalComponent", properties: { materialGuid: "scorch", size: [220, 80, 220], fadeAngle: 180 } },
      ] as unknown as Parameters<typeof decalBindings>[0]));
      if (!behind) decalsReady = () => sceneDecalStats(scene).draws > 0 && sceneDecalStats(scene).pending === 0;
    }

    // Particles that stand still: one long-lived cluster, blended.
    const emitter = new Mesh("emitter", scene);
    emitter.alwaysSelectAsActiveMesh = true;
    emitter.position.set(40, 120, 20);
    const particles = createBabylonParticleSystem("sparks", scene, 6, false);
    particles.emitter = emitter;
    particles.createPointEmitter(Vector3.Zero(), Vector3.Zero());
    particles.minEmitPower = particles.maxEmitPower = 0;
    particles.minSize = particles.maxSize = 60;
    particles.minLifeTime = particles.maxLifeTime = 1e6;
    particles.emitRate = 1000;
    particles.gravity.setAll(0);
    particles.color1 = particles.color2 = particles.colorDead = new Color4(0.4, 0.9, 0.5, 0.3);
    particles.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    particles.preWarmCycles = 1;
    const spark = lowerMaterialDocument(createDefaultMaterialDocument("Spark", "particle"));
    if (!spark.ok) throw new Error("The particles' Material did not lower");
    const sparkMaterial = compileMaterialPlan(spark.plan, { scene, name: "Spark" });
    if (!sparkMaterial.ok) throw new Error("The particles' Material did not compile");
    await sparkMaterial.ready;
    await bindParticleMaterial(particles, sparkMaterial.material);
    particles.start();

    const captures = new RenderTargetCaptures(scene);
    disposers.push(() => captures.dispose());
    captures.setAssets(
      new Map(CAPTURES.map((quality) => [quality, { mode: "SceneColor" as const, width: 128, height: 128 }])),
      new Map(CAPTURES.map((quality) => [`${quality}Texture`, { renderTargetGuid: quality }])),
    );
    const lens = new Mesh("Lens", scene);
    lens.position.set(-300, 250, -300);
    lens.rotationQuaternion = Quaternion.FromEulerAngles(0.35, 0.6, 0);
    for (const [index, quality] of CAPTURES.entries()) {
      captures.configure(quality, {
        ...createDefaultRenderTargetCaptureProperties(), renderTargetGuid: quality, quality, enabled: true, fieldOfView: 60, nearClip: 10, farClip: 6000,
      }, () => lens);
      const screen = MeshBuilder.CreatePlane(`${quality} screen`, { size: 150 }, scene);
      screen.position.set(index ? 200 : -280, 300, 420);
      // Each capture films Mirrors that show these screens: a loop through 8-bit images, which comes to rest at a picture
      // that depends on the ones before it. The switched view must come back to its own, so it leaves the screens out.
      if (options.switches) screen.setEnabled(false);
      setUnlitMaterial(screen, { textured: true, backFaceCulling: true, fog: false, role: "world" },
        { texture: captures.acquireTexture(`${quality}Texture`)!.resource, color: [1, 1, 1], alpha: 1, cutoff: 0, blend: false, textureAlpha: false, twoSided: false });
    }

    const compositor = new SceneLayerCompositor({ engine });
    disposers.push(() => compositor.dispose());
    const layer = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null,
      canvas: {
        design: { sizeMode: "custom", customSizePx: { ...SCENE_LAYER_HUD_CANVAS }, rootAnchor: "center", scaling: "fitToScreen" },
        rect: { ...SCENE_LAYER_HUD_CANVAS, center: [0, 0] },
      } });
    const images = new Map<string, RawTexture>();
    buildSceneLayerHud(layer.scene, {
      texture: (guid) => {
        let texture = images.get(guid);
        if (!texture) {
          texture = RawTexture.CreateRGBATexture(new Uint8Array(16 * 16 * 4).map((_, index) => (index % 4 === 3 ? 255 : (index * 7) & 255)), 16, 16, layer.scene);
          images.set(guid, texture);
        }
        return texture;
      },
    });
    await compositor.prepare("hud", () => {});
    engine.onContextRestoredObservable.add(() => compositor.invalidate());
    const presenting = new Set(["hud"]);
    let presented = false;

    const outlines = SharedOutlineOwner.forScene(scene).createView("gpu-targets-proof");
    const view = new SceneRenderCoordinator(scene, { leanPreparation: true, seedsFromSceneDepth: true });
    disposers.push(() => view.dispose());
    const detach = view.attachSharedOutline(outlines);
    disposers.push(detach);
    // The switched view has no outline: one has the depth resolved after the water for itself, whatever `blendeddepth` says.
    if (!options.switches) setOutlineContribution(outlines, "selected", { kind: "component", targets: [{ key: "ball", meshes: [ball] }], color: [1, 0.9, 0], width: 3, throughMeshes: false });

    const gl = native(engine);
    const frame = () => {
      updateSceneWater(scene, false, true);
      engine.beginFrame();
      try {
        const result = view.render();
        compositor.render(presenting, (_id, draw) => { presented = draw(); });
        return result;
      } finally { engine.endFrame(); }
    };
    const settle = async () => {
      const deadline = performance.now() + 120_000;
      let settled = 0;
      while (settled < SETTLED_FRAMES) {
        while (pendingDriverEffects(engine).length) await tick();
        redrawMirrorReflections();
        const result = frame();
        for (let error = gl.getError(); error !== gl.NO_ERROR && error !== gl.CONTEXT_LOST_WEBGL; error = gl.getError()) glErrors.push(error);
        settled = result.rendered && result.readyForPresentation && presented && decalsReady() && captures.diagnostics().every((entry) => entry.published) &&
          (mirrorDiagnostics(scene)?.draws ?? 0) > 1 ? settled + 1 : 0;
        if (performance.now() > deadline)
          throw new Error(`The ${world} world did not settle: ${JSON.stringify({ rendered: result, presented, mirrors: mirrorDiagnostics(scene), captures: captures.diagnostics() })}`);
        await tick();
      }
      return readBackbuffer(engine, WIDTH, HEIGHT);
    };
    const own = engine as unknown as { enableScissor(x: number, y: number, width: number, height: number): void };
    /** The Mirror's target being drawn, if one is. */
    const mirrorTarget = () => {
      const target = engine._currentRenderTarget;
      return target && (target.label ?? target.texture?.label ?? "").startsWith("mirror:") ? target : null;
    };
    /**
     * The picture once it stands still: a graph prepared again takes a few frames more for what is a frame behind another
     * view (a capture on a screen, a Mirror that shows it) than `settle` waits for.
     */
    const steady = async () => {
      let last = await settle(), same = 0;
      for (let tries = 0; same < 2; tries++) {
        const next = await settle();
        same = difference(last, next).pixels === 0 ? same + 1 : 0;
        last = next;
        if (tries > 20) throw new Error("The picture never stood still.");
      }
      return last;
    };
    const counts = (): DiscardCounts => ({ calls: 0, driverSamples: 1, multisampledBytes: 0, depthBytes: 0, mirrorAreas: [] });
    /** The frame as the engine draws it, its discards overwritten. */
    const current = async () => {
      const restore = poisonDiscards(gl, counts());
      try { return await settle(); } finally { restore(); }
    };
    const switchReference = (on: boolean) => {
      setDiscardSamples(engine, on);
      setSceneGpuDebug(scene, "mirrorscissor", on);
      setSceneGpuDebug(scene, "targetdepth", on);
    };
    /** The frame with every sample and depth kept, and Mirrors shading their whole targets. */
    const reference = async () => {
      switchReference(false);
      try { return await settle(); } finally { switchReference(true); }
    };
    const poses: GpuTargetsPose[] = [];
    const compare = async (prefix: string) => {
      for (const pose of POSES) {
        camera.position.set(...pose.position);
        camera.setTarget(new Vector3(...pose.target));
        const kept = await reference(), drawn = await current(), again = await reference();
        const colours = new Set<number>();
        for (let at = 0; at < drawn.length; at += 4) colours.add(drawn[at]! << 16 | drawn[at + 1]! << 8 | drawn[at + 2]!);
        poses.push({ name: `${prefix}${pose.name}`, difference: difference(kept, drawn), repeat: difference(kept, again), image: png(drawn, WIDTH, HEIGHT), reference: png(kept, WIDTH, HEIGHT), colours: colours.size });
      }
    };
    const switches: GpuSwitchResult[] = [];
    if (options.switches) {
      camera.position.set(...POSES[0]!.position);
      camera.setTarget(new Vector3(...POSES[0]!.target));
      const targets = () => {
        const { tasks, textureManager } = (view as unknown as { graph: { graph: FrameGraph } }).graph.graph;
        return tasks.flatMap((task) => {
          const output = ["Scene Effects Bloom", "Scene Effects Display Color"].includes(task.name) ? (task as unknown as { outputTexture: number }).outputTexture : undefined;
          return output === undefined || textureManager.isBackbuffer(output) ? [] : [textureManager.getTextureFromHandle(output)!.type];
        });
      };
      for (const part of GPU_DEBUG_PARTS) {
        const before = await steady(), beforeTasks = view.taskNames(), beforeTypes = targets();
        setSceneGpuDebug(scene, part, false);
        setGlCallSaving(engine, part, false);
        const off = await steady(), offTasks = view.taskNames(), offTypes = targets();
        setSceneGpuDebug(scene, part, true);
        setGlCallSaving(engine, part, true);
        const back = await steady();
        switches.push({
          part, off: difference(before, off), back: difference(before, back), backBox: differenceBox(before, back), tasks: { before: beforeTasks, off: offTasks, back: view.taskNames() },
          types: { before: beforeTypes, off: offTypes, back: targets() }, image: png(off, WIDTH, HEIGHT),
        });
      }
      return {
        renderer: engine.getGlInfo().renderer, samples: options.samples, tasks: view.taskNames(), poses: [], frame: counts(), referenceFrame: counts(),
        passes: [], glErrors, switches,
      };
    }
    await compare("");
    camera.position.set(...POSES[0]!.position);
    camera.setTarget(new Vector3(...POSES[0]!.target));
    await settle();
    /** One frame's discards, the Mirrors' areas and the passes they fall in. */
    const measure = () => {
      const measured = counts();
      const recorder = new GlSignatureRecorder();
      const enableScissor = own.enableScissor;
      own.enableScissor = function (x, y, width, height) {
        const target = mirrorTarget();
        if (target) measured.mirrorAreas.push(width * height / (target.width * target.height));
        enableScissor.call(this, x, y, width, height);
      };
      const uninstall = installGlSignature(gl, recorder);
      const restore = poisonDiscards(gl, measured);
      recorder.start();
      recorder.beginFrame();
      redrawMirrorReflections();
      frame();
      recorder.endFrame();
      restore();
      uninstall();
      own.enableScissor = enableScissor;
      return { measured, passes: recorder.stats()?.structures[0]?.passes ?? [] };
    };
    const { measured, passes } = measure();
    switchReference(false);
    await settle();
    const referenceFrame = measure().measured;
    switchReference(true);
    await settle();
    const tasks = view.taskNames();
    await loseAndRestoreContext(engine);
    // What draws once and keeps (the environment, the layer's images) comes back over the first frames.
    await settle();
    await new Promise<void>((resolve) => setTimeout(resolve, 1_000));
    await settle();
    await compare("restored, ");
    const samples = Math.max(...engine.getLoadedTexturesCache().map((texture) => texture.samples));
    return { renderer: engine.getGlInfo().renderer, samples, tasks, poses, frame: measured, referenceFrame, passes, glErrors, switches };
  } finally {
    for (const dispose of disposers.reverse()) await dispose();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}

export type BloomFormatCapture = { packed: boolean; renderer: string; pixels: string; image: string; width: number; height: number; formats: number[] };

/**
 * One bright still scene with bloom, its targets in the packed float format or (`packed` false) half-float: emissive
 * bars of saturated and near-white colours over a dark floor. `strong`: from just above the threshold to 40 times white
 * under a heavy bloom, the worst case for a format of few bits; `usual`: up to 6 times white under bloom's defaults.
 */
export async function runBloomFormatProof(packed: boolean, light: "strong" | "usual", by: "device" | "switch" = "device"): Promise<BloomFormatCapture> {
  const width = 960, height = 540;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(width, height);
  if (!packed && by === "device") engine.getCaps().rg11b10ufColorRenderable = false;
  const scene = new Scene(engine);
  let view: SceneRenderCoordinator | undefined;
  try {
    scene.clearColor = new Color4(0.01, 0.012, 0.02, 1);
    configureEditorRenderingGroups(scene);
    allowSceneScreenShadows(scene, () => false);
    setSceneRenderSettings(scene, {
      mode: "pbr",
      effects: normalizeRenderEffectsSettings({ colorPipeline: { mode: "sceneLinear" }, bloom: light === "strong" ? { enabled: true, threshold: 0.8, weight: 0.6, kernel: 96, scale: 0.5 } : { enabled: true } }),
      quality: normalizeRenderingQuality({ postprocessing: { profile: "high", preset: "high" } }),
      shadows: normalizeShadowSettings({}),
    });
    if (!packed && by === "switch") setSceneGpuDebug(scene, "packedbloom", false);
    const camera = new FreeCamera("Main Camera", new Vector3(0, 150, -900), scene);
    camera.setTarget(new Vector3(0, 120, 0));
    camera.minZ = 10;
    camera.maxZ = 8000;
    scene.activeCamera = camera;
    applyAuthoredLightProperties(new DirectionalLight("sun", new Vector3(0.3, -0.8, 0.5).normalize(), scene),
      { color: [1, 0.95, 0.85], intensity: 1, castShadows: false, range: 1200, outerAngle: 70, innerAngle: 40, groundColor: [0, 0, 0] });
    const floor = MeshBuilder.CreateGround("floor", { width: 2400, height: 2400 }, scene);
    floor.material = await material(scene, "floor", [0.08, 0.08, 0.09], 0, 0.8);
    const colours: number[][] = [[1, 0.1, 0.05], [1, 0.6, 0.1], [0.2, 1, 0.3], [0.1, 0.4, 1], [0.8, 0.2, 1], [1, 1, 1]];
    for (const [column, colour] of colours.entries()) for (const [row, strength] of (light === "strong" ? [1.2, 4, 40] : [1.2, 2.5, 6]).entries()) {
      const bar = MeshBuilder.CreateBox(`bar ${column} ${row}`, { width: 70, height: 40, depth: 20 }, scene);
      bar.position.set(-400 + column * 160, 40 + row * 110, 0);
      bar.material = await material(scene, `bar ${column} ${row}`, [0, 0, 0], 0, 1, undefined, colour.map((value) => value * strength));
    }
    view = new SceneRenderCoordinator(scene, { leanPreparation: true });
    const deadline = performance.now() + 60_000;
    for (let settled = 0; settled < SETTLED_FRAMES;) {
      while (pendingDriverEffects(engine).length) await tick();
      engine.beginFrame();
      const result = view.render();
      engine.endFrame();
      settled = result.rendered && result.readyForPresentation ? settled + 1 : 0;
      if (performance.now() > deadline) throw new Error("The bloom scene did not settle");
      await tick();
    }
    const pixels = await readBackbuffer(engine, width, height);
    let bytes = "";
    for (let at = 0; at < pixels.length; at += 0x8000) bytes += String.fromCharCode(...pixels.subarray(at, at + 0x8000));
    // Bloom's targets are the only ones smaller than the view and of its shape.
    const formats = engine.getLoadedTexturesCache()
      .filter((texture) => texture.width < width && texture.width > 64 && Math.abs(texture.width / texture.height - width / height) < 0.02).map((texture) => texture.type);
    return { packed, renderer: engine.getGlInfo().renderer, pixels: btoa(bytes), image: png(pixels, width, height), width, height, formats };
  } finally {
    view?.dispose();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
