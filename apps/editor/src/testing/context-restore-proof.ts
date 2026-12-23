/**
 * Test-build-only proof that what Haptic draws once and keeps comes back after a graphics context is lost and restored
 * (`WEBGL_lose_context`), as an iPad app switch does to Play and to an exported game, which keep their session. One
 * still world per `RestoreSubject`, drawn through the production scene view: nothing moves over the restore, so the
 * spec expects the restored frame to match the frame before it.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import type { Light } from "@babylonjs/core/Lights/light";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import type { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { Material } from "@babylonjs/core/Materials/material";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import {
  createDefaultRenderTargetCaptureProperties, createDefaultWaterDefinition, decalBindings, normalizeRenderEffectsSettings, normalizeRenderingQuality, normalizeShadowSettings,
  normalizeWaterBody, parseLayerComponentProperties, parseMirrorProperties, parseReflectionProbeProperties, type RenderTargetCaptureQuality,
} from "@haptic/core";
import { applyAuthoredLightProperties, compileMaterialPlan, configureEditorRenderingGroups, createWaterMesh, RenderTargetCaptures, updateSceneWater } from "@haptic/render";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey } from "@haptic/shader-graph";
// The engine-wide registrations a shipped Engine loads before it exists (multiple render targets among them).
import "@haptic/render/babylon-registrations";
import {
  applyEnvironmentLighting, buildSceneLayerHud, createMirrorSurfaceMesh, createSkyboxMesh, isEnvironmentLightingReady, mirrorDiagnostics, pendingDriverEffects,
  resolveSkyboxCubeTexture, retainWaterPlanarReflections, SCENE_LAYER_HUD_CANVAS, SceneLayerCompositor, sceneDecalStats, sceneReflectionProbes, setDecalMaterialSource,
  setSceneRenderSettings, setUnlitMaterial, upsertDecals,
} from "@haptic/render/editor-proofs";

const WIDTH = 320;
const HEIGHT = 200;
/** Consecutive settled frames before an image is read. */
const SETTLED_FRAMES = 6;
/** A Reflection Probe captures once its Scene has settled this long, so its world waits past it before each image. */
const PROBE_SETTLE_MS = 1_500;

/** What a world is about: each keeps something a restored context does not bring back by itself. */
export const RESTORE_SUBJECTS = ["effects", "decals", "sky", "probe", "localShadows", "mirror", "water", "captures", "hud", "worldLayer"] as const;
export type RestoreSubject = (typeof RESTORE_SUBJECTS)[number];

export type ContextRestoreProof = {
  width: number;
  height: number;
  before: number[];
  after: number[];
  /** The restored world without its subject, to prove the other two show it. */
  without: number[];
  renderer: string;
};

const CAPTURES: readonly RenderTargetCaptureQuality[] = ["fast", "highQuality"];

export async function loseAndRestoreContext(engine: AbstractEngine): Promise<void> {
  const extension = (engine as Engine)._gl.getExtension("WEBGL_lose_context");
  if (!extension) throw new Error("This browser cannot lose a context on request");
  const lost = new Promise<void>((resolve) => engine.onContextLostObservable.addOnce(() => resolve()));
  const back = new Promise<void>((resolve) => engine.onContextRestoredObservable.addOnce(() => resolve()));
  extension.loseContext();
  await lost;
  // The browser allows a restore only once the loss has been dispatched.
  await new Promise<void>((resolve) => setTimeout(resolve, 16));
  extension.restoreContext();
  await back;
}

export async function runContextRestoreProof(subject: RestoreSubject): Promise<ContextRestoreProof> {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(WIDTH, HEIGHT);
  const scene = new Scene(engine);
  const disposers: (() => unknown)[] = [];
  try {
    scene.clearColor = new Color4(0.05, 0.06, 0.09, 1);
    configureEditorRenderingGroups(scene);
    const render = (effects: unknown) => setSceneRenderSettings(scene, {
      mode: "pbr",
      effects: normalizeRenderEffectsSettings(effects),
      quality: normalizeRenderingQuality({ postprocessing: { profile: "high", preset: "high" }, water: { reflections: "planar" } }),
      shadows: normalizeShadowSettings({ cascades: 1, mapSize: 512, distance: 3000 }),
    });
    render(subject === "effects" ? { ambientOcclusion: { enabled: true }, bloom: { enabled: true }, reflections: { enabled: true } } : {});
    const camera = new FreeCamera("Main Camera", new Vector3(0, 260, -700), scene);
    camera.setTarget(new Vector3(0, 60, 100));
    camera.minZ = 10;
    camera.maxZ = 8000;
    scene.activeCamera = camera;

    const material = async (name: string, color: number[], metallic: number, roughness: number, domain?: "decal"): Promise<Material> => {
      const doc = createDefaultMaterialDocument(name, domain);
      doc.nodes.find((node) => node.id === "baseColor")!.properties.value = color;
      const output = doc.nodes.find((node) => node.id === "output")!.properties;
      if (!domain) {
        output[materialPinDefaultPropertyKey("metallic")] = [metallic];
        output[materialPinDefaultPropertyKey("roughness")] = [roughness];
      }
      const lowered = lowerMaterialDocument(doc);
      if (!lowered.ok) throw new Error(`${name} did not lower`);
      const compiled = compileMaterialPlan(lowered.plan, { scene, name });
      if (!compiled.ok) throw new Error(`${name} did not compile`);
      disposers.push(() => compiled.dispose());
      await compiled.ready;
      return compiled.material;
    };
    const rough = await material("rough", [0.8, 0.78, 0.75], 0, 0.75);
    const glossy = await material("glossy", [0.9, 0.85, 0.7], 1, 0.3);
    const floor = MeshBuilder.CreateGround("floor", { width: 1600, height: 1600 }, scene);
    floor.position.z = 300;
    floor.material = rough;
    const box = MeshBuilder.CreateBox("box", { size: 100 }, scene);
    box.position.set(-160, 50, 100);
    box.rotation.y = 0.5;
    box.material = glossy;
    const ball = MeshBuilder.CreateSphere("ball", { diameter: 140, segments: 20 }, scene);
    ball.position.set(150, 70, 150);
    ball.material = glossy;

    const lights: Light[] = [];
    const authored = (light: Light, color: number[], intensity: number, castShadows: boolean, outerAngle = 70, innerAngle = 40) => {
      const apply = (shadows: boolean) =>
        applyAuthoredLightProperties(light, { color, intensity, castShadows: shadows, range: 1200, outerAngle, innerAngle, groundColor: [0.2, 0.18, 0.15] });
      apply(castShadows);
      lights.push(light);
      return { withoutShadow: () => apply(false) };
    };
    if (subject !== "sky" && subject !== "probe") {
      authored(new HemisphericLight("fill", Vector3.Up(), scene), [0.5, 0.6, 0.8], 0.25, false);
      authored(new DirectionalLight("sun", new Vector3(0.4, -0.8, 0.5).normalize(), scene), [1, 0.95, 0.85], subject === "localShadows" ? 0.3 : 2, true);
    }

    /** Whether the subject is whole, and what takes it out of the world again. */
    let ready = () => true;
    let hide = () => render({});
    let beforeWorld = () => {};
    let afterWorld = () => {};

    if (subject === "decals") {
      const scorch = await material("scorch", [0.9, 0.1, 0.1], 0, 0.5, "decal") as NodeMaterial;
      setDecalMaterialSource(scene, { resolve: () => scorch });
      const root = new Mesh("decal root", scene);
      root.position.set(0, 0, 60);
      upsertDecals(scene, "decal", root, decalBindings([
        { id: "a", classId: "DecalComponent", properties: { materialGuid: "scorch", size: [180, 60, 180], fadeAngle: 180 } },
        { id: "b", classId: "DecalComponent", properties: { materialGuid: "scorch", size: [90, 200, 90], tint: [0.2, 1, 0.2], fadeAngle: 180 },
          transform: { position: [-160, 40, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } },
      ] as unknown as Parameters<typeof decalBindings>[0]));
      ready = () => sceneDecalStats(scene).draws > 0 && sceneDecalStats(scene).pending === 0;
      hide = () => upsertDecals(scene, "decal", root, []);
    }
    if (subject === "sky" || subject === "probe") {
      const cube = resolveSkyboxCubeTexture(scene);
      await cube.ready;
      createSkyboxMesh(scene, "sky", cube);
      applyEnvironmentLighting(scene, null, undefined, { skybox: true });
      ready = () => isEnvironmentLightingReady(scene);
      hide = () => applyEnvironmentLighting(scene, null);
    }
    if (subject === "probe") {
      // A closed box of its own around the ball, so what the ball reflects is the capture's.
      const red = await material("red", [0.9, 0.05, 0.05], 0, 0.9);
      const wall = MeshBuilder.CreateBox("wall", { width: 700, height: 300, depth: 20 }, scene);
      wall.position.set(0, 150, 420);
      wall.material = red;
      const root = new Mesh("probe root", scene);
      root.position.set(100, 150, 100);
      const probes = sceneReflectionProbes(scene);
      const statics = new Set<AbstractMesh>([floor, wall, ...scene.meshes.filter((mesh) => mesh.name === "sky")]);
      probes.setStaticPredicate((mesh) => statics.has(mesh));
      probes.upsert("probe", root, [{ id: "probe", properties: { ...parseReflectionProbeProperties({ size: [800, 400, 800], enabled: true }) }, transforms: [] }]);
      const sky = ready;
      ready = () => sky() && probes.diagnostics().every((entry) => entry.published);
      hide = () => probes.upsert("probe", root, []);
    }
    if (subject === "localShadows") {
      const spot = authored(new SpotLight("spot", new Vector3(-250, 400, -50), new Vector3(0.3, -1, 0.4).normalize(), 1, 2, scene), [1, 0.4, 0.2], 40, true, 70, 50);
      const bulb = authored(new PointLight("bulb", new Vector3(0, 220, 180), scene), [0.6, 0.85, 1], 25, true);
      hide = () => { spot.withoutShadow(); bulb.withoutShadow(); };
    }
    if (subject === "mirror") {
      const mirror = createMirrorSurfaceMesh(scene, "mirror", parseMirrorProperties({ width: 500, height: 260 }));
      mirror.position.set(0, 140, 380);
      ready = () => (mirrorDiagnostics(scene)?.draws ?? 0) > 0;
      hide = () => mirror.setEnabled(false);
    }
    if (subject === "water") {
      disposers.push(retainWaterPlanarReflections(scene));
      const doc = createDefaultMaterialDocument("Reflecting");
      doc.shadingModel = "unlit";
      doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== "output");
      doc.nodes.find((node) => node.id === "output")!.properties[materialPinDefaultPropertyKey("baseColor")] = [0, 0, 0];
      doc.nodes.push({ id: "reflection", type: "input.waterReflection", position: { x: 0, y: 0 }, properties: {} });
      doc.edges.push({ id: "mirror", sourceNodeId: "reflection", sourcePinId: "color", targetNodeId: "output", targetPinId: "emissive" });
      const lowered = lowerMaterialDocument(doc);
      if (!lowered.ok) throw new Error("The water's Material did not lower");
      const compiled = compileMaterialPlan(lowered.plan, { scene, name: "reflecting" });
      if (!compiled.ok) throw new Error("The water's Material did not compile");
      await compiled.ready;
      const water = { ...createDefaultWaterDefinition(), objectReflections: true, waveHeight: 0, swellHeight: 0, detailWaves: 0 };
      const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 1600, length: 1600, resolution: 8 }), water, compiled.material);
      lake.position.set(0, 10, 300);
      disposers.push(() => lake.dispose());
      hide = () => lake.setEnabled(false);
      beforeWorld = () => updateSceneWater(scene, false, true);
    }
    if (subject === "captures") {
      const captures = new RenderTargetCaptures(scene);
      disposers.push(() => captures.dispose());
      captures.setAssets(
        new Map(CAPTURES.map((quality) => [quality, { mode: "SceneColor" as const, width: 128, height: 128 }])),
        new Map(CAPTURES.map((quality) => [`${quality}Texture`, { renderTargetGuid: quality }])),
      );
      const lens = new Mesh("Lens", scene);
      lens.position.set(-300, 250, -300);
      lens.rotationQuaternion = Quaternion.FromEulerAngles(0.35, 0.6, 0);
      const screens: Mesh[] = [];
      for (const [index, quality] of CAPTURES.entries()) {
        captures.configure(quality, {
          ...createDefaultRenderTargetCaptureProperties(), renderTargetGuid: quality, quality, enabled: true, captureEveryFrame: false, fieldOfView: 60, nearClip: 10, farClip: 6000,
        }, () => lens);
        // Shown on a screen of its own.
        const screen = MeshBuilder.CreatePlane(`${quality} screen`, { size: 220 }, scene);
        screen.position.set(index ? 180 : -180, 260, 420);
        screens.push(screen);
        setUnlitMaterial(screen, { textured: true, backFaceCulling: true, fog: false, role: "world" },
          { texture: captures.acquireTexture(`${quality}Texture`)!.resource, color: [1, 1, 1], alpha: 1, cutoff: 0, blend: false, textureAlpha: false, twoSided: false });
        captures.request(quality);
      }
      ready = () => captures.diagnostics().every((entry) => entry.published);
      hide = () => { for (const screen of screens) screen.setEnabled(false); };
    }
    if (subject === "hud" || subject === "worldLayer") {
      const node = new Mesh("sign", scene);
      node.position.set(0, 180, 200);
      const world = subject === "worldLayer";
      let shown = true;
      const compositor = new SceneLayerCompositor({ engine, worldScene: scene, worldCamera: () => camera, hostNode: () => shown ? node : null });
      disposers.push(() => compositor.dispose());
      const { layerActorClassId: _class, layerAssetGuid: _asset, ...display } = parseLayerComponentProperties({ drawSize: [480, 270], space: "world", manualRedraw: true });
      void _class; void _asset;
      const layer = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null,
        canvas: {
          design: { sizeMode: "custom", customSizePx: { ...SCENE_LAYER_HUD_CANVAS }, rootAnchor: "center", scaling: "fitToScreen" },
          rect: { ...SCENE_LAYER_HUD_CANVAS, center: [0, 0] },
        },
        ...(world ? { host: { ...display, componentId: "layer", ownerActorGuid: "sign", ownerSlotId: 3, visible: true } } : {}),
      });
      const textures = new Map<string, RawTexture>();
      buildSceneLayerHud(layer.scene, {
        texture: (guid) => {
          let texture = textures.get(guid);
          if (!texture) {
            const pixels = new Uint8Array(16 * 16 * 4).map((_, index) => (index % 4 === 3 ? 255 : (index * 7 + textures.size * 60) & 255));
            texture = RawTexture.CreateRGBATexture(pixels, 16, 16, layer.scene);
            textures.set(guid, texture);
          }
          return texture;
        },
      });
      await compositor.prepare("hud", () => {});
      let presented = false;
      const presenting = new Set(["hud"]);
      beforeWorld = () => { if (world) compositor.beforeWorld(presented ? undefined : presenting); };
      afterWorld = () => {
        if (world) presented ||= compositor.worldHostDrawCount > 0;
        else if (shown) compositor.render(presenting, (_id, draw) => { presented = draw(); });
      };
      hide = () => { shown = false; };
      engine.onContextRestoredObservable.add(() => compositor.invalidate());
      ready = () => presented;
    }

    const view = new SceneRenderCoordinator(scene, { leanPreparation: true });
    disposers.push(() => view.dispose());
    const frame = () => {
      engine.beginFrame();
      try {
        beforeWorld();
        const result = view.render();
        afterWorld();
        return result;
      } finally { engine.endFrame(); }
    };
    const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 16));
    /** The frame after everything the world shows has settled; an answer that never settles is drawn as it stands. */
    const settle = async (what: string, strict: boolean) => {
      const deadline = performance.now() + (strict ? 90_000 : 20_000);
      let settled = 0;
      const start = performance.now();
      while (settled < SETTLED_FRAMES || (subject === "probe" && performance.now() - start < PROBE_SETTLE_MS)) {
        while (pendingDriverEffects(engine).length) await tick();
        const result = frame();
        const shadowsDrawn = lights.every((light) => !light.shadowEnabled || (light.getShadowGenerator() as ShadowGenerator | null)?.getDarkness() !== 1);
        settled = result.rendered && result.readyForPresentation && shadowsDrawn && ready() ? settled + 1 : 0;
        if (performance.now() > deadline) {
          if (strict) throw new Error(`The ${subject} world did not settle ${what}`);
          break;
        }
        await tick();
      }
      const pixels = await engine.readPixels(0, 0, WIDTH, HEIGHT);
      return Array.from(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength));
    };
    const before = await settle("before the loss", true);
    await loseAndRestoreContext(engine);
    const after = await settle("after the restore", false);
    ready = () => true;
    hide();
    const without = await settle("without its subject", false);
    return { width: WIDTH, height: HEIGHT, before, after, without, renderer: engine.getGlInfo().renderer };
  } finally {
    for (const dispose of disposers.reverse()) await dispose();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
