/**
 * Test-build-only proof of the order see-through Sprites and Tilemaps draw in among opaque ones of their Z-Order
 * (`sprite-cover-order.ts`, `covered-draws.ts`): one picture of small piles, drawn with every visual on one Z-Order, where
 * the draw order alone decides what shows, and with each on a Z-Order of its own, the later in the order the nearer, where
 * the depth test and the distance do. Under an orthographic camera the two must be the same picture. Drawn batched and
 * with each sprite a quad of its own, unlit, lit by 2D lights, lit with shadows, and as Pixel Art.
 *
 * With `layer`, a Scene Layer's see-through sprite lies over an opaque one of the world, whatever their orders say.
 *
 * As `probes`, two rooms of other light, each with a Reflection Probe away from the world's origin, have a see-through sprite
 * under an opaque one each. With `behind` the see-through ones lie behind every Z-Order of the others, so that what covers
 * them draws once: where it does, the picture is the same.
 */
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import type { Light } from "@babylonjs/core/Lights/light";
import type { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultSpriteAnimationSheet, createDefaultTilemapPayload, normalizeTilesetPayload, setTile, type SpriteAnimationPayload, type SpritePayload } from "@haptic/assets";
import { SNAPSHOT_FLAG_VISIBLE } from "@haptic/bridge";
import { normalizePixelArtSettings, normalizeRenderEffectsSettings, normalizeRenderingQuality, normalizeShadowSettings, parseLight2DProperties, parseReflectionProbeProperties } from "@haptic/core";
import { applyAuthoredLightProperties, configureEditorRenderingGroups } from "@haptic/render";
import "@haptic/render/babylon-registrations";
import {
  add2DLight, CameraShakeView, compileMaterialPlan, ejectBatchedSprite, applyAnimStateToScene, applyAssignMesh, applySnapshotToScene, createSnapshotSceneBinding, disposeSnapshotBinding, dropPooledSpriteBatches, encodeRgbaPng, ownedVisualTexturePreparation,
  pendingDriverEffects, readEngineDrawCalls, ResourceCache, sceneAnimHostFromBinding, sceneReflectionProbes, SceneLayerCompositor, setScene2DLighting, setSceneRenderSettings, setSceneWorldSpriteBatching,
} from "@haptic/render/editor-proofs";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";

const WIDTH = 320, HEIGHT = 200;
/** World units a pixel, and how far apart the piles' Z-Orders are where each visual has its own. */
const UNITS = 5, STEP = 1 / 512;

export type SpriteOrderLook = "unlit" | "lights2d" | "shadows" | "pixelArt" | "probes";
/**
 * `roll`: the camera turned about its line of sight, in radians. `shake`: a Camera Shake moves, turns and zooms it as each
 * frame is drawn. `first`: the see-through ones lie before all others until the picture stands, and it is that of the
 * first frame in which they are covered.
 */
export interface SpriteOrderRequest { batching: boolean; planes: boolean; look: SpriteOrderLook; roll?: number; shake?: boolean; first?: boolean; behind?: boolean; layer?: { alpha: number } }

/** A 16 px image: two shades in squares, a hole the cutout drops and a ramp of alpha. */
function image(red: number, green: number, blue: number, width = 16): Uint8Array {
  const pixels = new Uint8Array(width * 16 * 4);
  for (let y = 0; y < 16; y += 1) for (let x = 0; x < width; x += 1) {
    const shade = ((x >> 2) + (y >> 2)) % 2 ? 1 : 0.7;
    pixels.set([red * shade, green * shade, blue * shade, x % 16 > 5 && x % 16 < 9 && y > 5 && y < 9 ? 0 : y > 12 ? (x % 16) * 16 : 255], (y * width + x) * 4);
  }
  return encodeRgbaPng(width, 16, pixels);
}

interface Visual { actor: string; order: number; x: number; y: number; image?: string; alpha?: number; map?: boolean; crossfade?: boolean; /** The colour of an opaque Material of its own. */ solid?: [number, number, number] }

/** The piles, in rows of five. Each goes down and to the right, so that each visual shows beside what covers it. */
function piles(): Visual[] {
  const result: Visual[] = [];
  const pile = (column: number, row: number, name: string, visuals: Array<Omit<Visual, "actor" | "x" | "y"> & { actor?: string; x?: number; y?: number }>) => visuals.forEach((visual, index) =>
    result.push({ ...visual, actor: `${name}-${visual.actor ?? index}`, x: -680 + column * 320 + (visual.x ?? index * 45), y: 170 - row * 330 + (visual.y ?? -index * 35) }));
  // A see-through one between opaque ones, one over them too, and two with an opaque one between them.
  pile(0, 0, "between", [{ order: 0, image: "red" }, { order: 1, image: "green", alpha: 0.5 }, { order: 2, image: "blue" }]);
  pile(1, 0, "two", [{ order: 0, image: "red", alpha: 0.5 }, { order: 1, image: "green" }, { order: 2, image: "blue", alpha: 0.5 }]);
  // The same order: the actors decide, and the cover has another opaque one over it that does not reach what it covers.
  pile(2, 0, "ties", [{ order: 0, actor: "a", image: "green", alpha: 0.5 }, { order: 0, actor: "b", image: "red" }, { order: 0, actor: "c", image: "blue", x: 130 }, { order: 0, actor: "d", image: "red", x: 190, y: -20 }]);
  // A see-through Tilemap between opaque Sprites.
  pile(3, 0, "map", [{ order: 0, image: "red" }, { order: 1, map: true, alpha: 0.5, x: -40, y: 20 }, { order: 2, image: "blue" }]);
  // The two halves of a transition between two others.
  pile(4, 0, "halves", [{ order: 0, image: "red" }, { order: 1, crossfade: true }, { order: 2, image: "blue" }]);
  // Half out of the view.
  pile(0, 1, "edge", [{ order: 1, image: "green", alpha: 0.5, x: -130 }, { order: 2, image: "blue", x: -110, y: -40 }, { order: 0, image: "red", x: -90, y: 40 }]);
  // Covers of several images and orders, which batches hold in turns.
  pile(1, 1, "images", [{ order: 0, image: "green", alpha: 0.6, x: 60, y: -40 }, ...["red", "blue", "red", "blue", "red"].map((image, index) => ({ order: index < 2 ? 1 : 2, image, x: index * 40, y: -index * 18 }))]);
  // Ordinary Sprites and two whose Materials are opaque, among them and over each other, in and beside what shows through.
  pile(2, 1, "solid", [{ order: 0, image: "green", alpha: 0.5, x: 10, y: -50 }, { order: 1, image: "red", x: 0, y: 0 }, { order: 2, solid: [0.9, 0.7, 0.1], x: 50, y: -20 }, { order: 3, image: "blue", x: 90, y: -80 }, { order: 4, solid: [0.1, 0.7, 0.8], x: 130, y: -30 }]);
  // See-through ones that lie on each other, one of them covered, and one nothing covers.
  pile(3, 1, "chain", [{ order: 0, image: "red", alpha: 0.5 }, { order: 1, image: "blue", alpha: 0.5 }, { order: 2, image: "green", alpha: 0.5 }, { order: 3, image: "red", x: 150, y: -110 }, { order: 1, image: "green", alpha: 0.5, x: 260, y: 40 }]);
  return result;
}

/** One see-through sprite in each room, whole under an opaque one; another of its image beside keeps that one a part of its batch. */
function lit(): Visual[] {
  return ([["left", -400, "red"], ["right", 400, "blue"]] as const).flatMap(([room, x, image]): Visual[] => [
    { actor: `${room}-glass`, order: 0, x: x - 100, y: 0, image: "green", alpha: 0.5 },
    { actor: `${room}-cover`, order: 1, x: x - 100, y: 0, image }, { actor: `${room}-beside`, order: 1, x: x + 120, y: 0, image },
  ]);
}

export async function runSpriteOrderProof({ batching, planes, look, roll = 0, shake = false, first = false, behind = false, layer }: SpriteOrderRequest): Promise<{ width: number; height: number; pixels: number[]; draws: number; renderer: string }> {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH; canvas.height = HEIGHT;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(WIDTH, HEIGHT);
  const scene = new Scene(engine), resourceCache = new ResourceCache(), binding = createSnapshotSceneBinding(), layerBinding = createSnapshotSceneBinding();
  const compositor = layer ? new SceneLayerCompositor({ engine }) : null;
  try {
    scene.clearColor = new Color4(0.1, 0.1, 0.12, 1);
    configureEditorRenderingGroups(scene);
    setSceneRenderSettings(scene, {
      mode: "pbr", effects: normalizeRenderEffectsSettings({}), quality: normalizeRenderingQuality({ postprocessing: { profile: "high", preset: "high" } }),
      shadows: normalizeShadowSettings({ cascades: 1, mapSize: 1024, distance: 4000 }),
      ...(look === "pixelArt" ? { pixelArt: normalizePixelArtSettings({ enabled: true, height: HEIGHT / 2 }) } : {}),
    });
    const camera = new FreeCamera("Main Camera", new Vector3(0, 0, -1000), scene);
    camera.setTarget(Vector3.Zero());
    camera.rotation.z = roll;
    camera.minZ = 10; camera.maxZ = 2000;
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoLeft = -WIDTH * UNITS / 2; camera.orthoRight = WIDTH * UNITS / 2; camera.orthoTop = HEIGHT * UNITS / 2; camera.orthoBottom = -HEIGHT * UNITS / 2;
    scene.activeCamera = camera;
    setSceneWorldSpriteBatching(scene, batching);
    const lights: Light[] = [];
    if (look === "shadows") {
      const fill = new HemisphericLight("fill", Vector3.Up(), scene);
      applyAuthoredLightProperties(fill, { color: [0.6, 0.65, 0.8], intensity: 0.4, castShadows: false, range: 1200, outerAngle: 70, innerAngle: 40, groundColor: [0.2, 0.2, 0.2] });
      const sun = new DirectionalLight("sun", new Vector3(0.5, -0.4, 1).normalize(), scene);
      applyAuthoredLightProperties(sun, { color: [1, 0.95, 0.85], intensity: 2.5, castShadows: true, range: 1200, outerAngle: 70, innerAngle: 40, groundColor: [0.2, 0.2, 0.2] });
      lights.push(fill, sun);
    }
    if (look === "lights2d") {
      setScene2DLighting(scene, true);
      for (const [x, y] of [[-500, 200], [300, -100]] as const) add2DLight(scene, { properties: parseLight2DProperties({ radius: 700 }), x, y, directionX: 0, directionY: 1 });
      add2DLight(scene, { properties: parseLight2DProperties({ lightKind: "global", intensity: 0.2 }), x: 0, y: 0, directionX: 0, directionY: 1 });
    }

    const probes = look === "probes" ? sceneReflectionProbes(scene) : null;
    if (probes) {
      const panels = new Set<AbstractMesh>();
      for (const [room, x, color] of [["left", -400, new Color3(1, 0.15, 0.1)], ["right", 400, new Color3(0.1, 0.2, 1)]] as const) {
        // It glows at the sprites, and turns its back to the camera, which does not draw that.
        const panel = MeshBuilder.CreatePlane(`${room} panel`, { width: 780, height: 980 }, scene), glow = new StandardMaterial(`${room} glow`, scene);
        panel.position.set(x, 0, -180);
        panel.rotation.y = Math.PI;
        glow.disableLighting = true;
        glow.emissiveColor = color;
        panel.material = glow;
        panels.add(panel);
        const root = new Mesh(`${room} probe`, scene);
        root.position.set(x, 0, 0);
        root.computeWorldMatrix(true);
        probes.upsert(room, root, [{ id: "probe", properties: { ...parseReflectionProbeProperties({ size: [780, 1000, 400], enabled: true }) }, transforms: [] }]);
      }
      probes.setStaticPredicate((mesh) => panels.has(mesh));
    }

    const sprite = (textureGuid: string): SpritePayload => ({ textureGuid, pixelsPerUnit: 0.1, pivot: { x: 0.5, y: 0.5 }, collision: [{ kind: "box" as const, x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" as const }], width: 16, height: 16 });
    const images = new Map([["red", image(230, 60, 50)], ["green", image(60, 220, 80)], ["blue", image(60, 90, 240)], ["sheet", image(230, 200, 60, 32)]]);
    for (const target of [binding, layerBinding]) {
      target.resourceCache = resourceCache;
      target.pixelsPerUnit = 0.1;
      target.textureBytes = images;
      target.spritePayloads = new Map([...images.keys()].map((name) => [name, sprite(name)]));
    }
    const cell = (index: number) => ({
      textureGuid: "sheet", cell: index, durationMs: 100, pivot: { x: 0.5, y: 0.5 }, collision: [{ kind: "box" as const, x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" as const }],
      width: 16, height: 16, uv: { u0: index * 0.5, v0: 0, u1: index * 0.5 + 0.5, v1: 1 },
    });
    const walk: SpriteAnimationPayload = { frameDurationMs: 100, source: "sheet", sheet: { ...createDefaultSpriteAnimationSheet(), textureGuid: "sheet", cellWidth: 16, cellHeight: 16 }, frames: [cell(0), cell(1)] };
    binding.spriteAnimations = new Map([["walk", walk]]);
    binding.tilemaps = new Map([["map", { ...setTile(createDefaultTilemapPayload(), "layer-1", 0, 0, 1), tilesets: [{ guid: "tiles", firstGid: 1, tileCount: 2 }] }]]);
    binding.tilesets = new Map([["tiles", normalizeTilesetPayload({ textureGuid: "sheet", atlasWidth: 32, atlasHeight: 16, tileWidth: 16, tileHeight: 16 })]]);

    const visuals = layer ? [{ actor: "cover", order: 5, x: 0, y: 0, image: "blue" }] : look === "probes" ? lit() : piles();
    // The place of each in the one order: by Order in Layer, then by actor.
    const ranks = [...visuals].sort((a, b) => a.order - b.order || (a.actor < b.actor ? -1 : 1));
    const shadingMode = look === "shadows" || look === "probes" ? "3d" : look === "lights2d" ? "2d" : "unlit";
    visuals.forEach((visual: Visual, slotId) => {
      applyAssignMesh(scene, binding, {
        type: "assignMesh", slotId, meshKind: visual.map ? "tilemap" : "sprite", meshAssetGuid: visual.map ? "map" : visual.crossfade ? "sheet" : visual.image ?? "red", actorGuid: visual.actor,
        sortingLayer: "Default", orderInLayer: visual.order, castShadows: false, receiveShadows: true, shadingMode,
        ...(visual.alpha !== undefined && !visual.map ? { primaryComponentId: "sprite", spriteLook: { tint: [1, 1, 1, visual.alpha], flipX: false, flipY: false } } : {}),
      } as Parameters<typeof applyAssignMesh>[2]);
    });
    if (look === "shadows") applyAssignMesh(scene, binding, { type: "assignMesh", slotId: visuals.length, meshKind: "sprite", meshAssetGuid: "red", actorGuid: "caster", sortingLayer: "Default", orderInLayer: 0, castShadows: true, receiveShadows: true, shadingMode: "3d" } as Parameters<typeof applyAssignMesh>[2]);
    const pose = (slotId: number, x: number, y: number, z: number, scale = 1) => ({ slotId, flags: SNAPSHOT_FLAG_VISIBLE, position: new Vector3(x, y, z), rotation: Quaternion.Identity(), scale: new Vector3(scale, scale, 1) });
    const actors = visuals.map((visual: Visual, slotId) => pose(slotId, visual.x, visual.y, planes ? -ranks.indexOf(visual as never) * STEP : 0));
    if (look === "shadows") actors.push(pose(visuals.length, -380, 260, -300, 3));
    const before = actors.map((actor) => { const visual = visuals[actor.slotId] as Visual | undefined; return (first || behind) && (visual?.alpha !== undefined || visual?.crossfade) ? { ...actor, position: actor.position.add(new Vector3(0, 0, behind ? 2 : -2)) } : actor; });
    applySnapshotToScene(scene, binding, { frameId: 1, tickIndex: 1, actorCount: actors.length, actors: before });
    visuals.forEach((visual: Visual, slotId) => {
      if (visual.map) for (const mesh of scene.meshes) if (new RegExp(`^actor-${slotId}\\b`).test(mesh.name)) mesh.visibility = visual.alpha!;
      if (visual.crossfade) applyAnimStateToScene(sceneAnimHostFromBinding(binding, { spritePayloads: binding.spritePayloads, spriteAnimations: binding.spriteAnimations }), {
        type: "animState", slotId, stateId: "walk", normalisedTime: 0.1, blendWeights: { walk: 0.6, idle: 0.4 },
        layers: [
          { stateId: "walk", clipAssetGuid: "walk", clipName: "Walk", clipKind: "sprite", normalisedTime: 0.1, weight: 0.6 },
          { stateId: "idle", clipAssetGuid: "walk", clipName: "Idle", clipKind: "sprite", normalisedTime: 0.9, weight: 0.4 },
        ],
      });
    });

    // Made from the last in the order to the first: a Material's own place in the Scene says nothing of it.
    for (let slotId = visuals.length - 1; slotId >= 0; slotId -= 1) {
      const { solid, actor } = visuals[slotId] as Visual;
      if (!solid) continue;
      const doc = createDefaultMaterialDocument(actor);
      doc.shadingModel = "unlit";
      doc.nodes.find((node) => node.id === "baseColor")!.properties.value = solid;
      const lowered = lowerMaterialDocument(doc);
      if (!lowered.ok) throw new Error(`${actor} did not lower`);
      const compiled = compileMaterialPlan(lowered.plan, { scene, name: actor });
      if (!compiled.ok) throw new Error(`${actor} did not compile`);
      const root = binding.meshes.get(slotId)!;
      (ejectBatchedSprite(root) ?? root).material = compiled.material;
    }

    if (compositor) {
      const design = { width: WIDTH * UNITS, height: HEIGHT * UNITS };
      const hud = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null,
        canvas: { design: { sizeMode: "custom", customSizePx: design, rootAnchor: "center", scaling: "fitToScreen" }, rect: { ...design, center: [0, 0] } } });
      applyAssignMesh(hud.scene, layerBinding, { type: "assignMesh", slotId: 0, sceneLayerId: "hud", meshKind: "sprite", meshAssetGuid: "red", actorGuid: "ghost", sortingLayer: "Default", orderInLayer: -5,
        castShadows: false, receiveShadows: false, shadingMode: "unlit", primaryComponentId: "sprite", spriteLook: { tint: [1, 1, 1, layer!.alpha], flipX: false, flipY: false } } as Parameters<typeof applyAssignMesh>[2]);
      applySnapshotToScene(hud.scene, layerBinding, { frameId: 1, tickIndex: 1, actorCount: 1, actors: [pose(0, 40, 0, 0)] });
    }
    await Promise.all([...binding.meshes.values(), ...layerBinding.meshes.values()].map((root) => ownedVisualTexturePreparation(root)));

    const view = new SceneRenderCoordinator(scene, { leanPreparation: true });
    // As in Play: made after the Sprites' batcher, and so heard after it.
    const shaken = shake ? new CameraShakeView(scene, () => camera) : null;
    shaken?.set({ x: 43, y: -28, z: 0, pitch: 0, yaw: 0, roll: 4, fov: 5 });
    const presenting: ReadonlySet<string> = new Set(["hud"]);
    let layerPresented = !compositor;
    const frame = () => {
      engine.beginFrame();
      try {
        const result = view.render();
        compositor?.render(presenting, (_id, render) => { layerPresented = render(); });
        return result;
      } finally { engine.endFrame(); }
    };
    const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 16));
    const drawCalls = () => readEngineDrawCalls(engine as unknown as Parameters<typeof readEngineDrawCalls>[0]);
    const deadline = performance.now() + 90_000;
    let draws = 0;
    for (let settled = 0; settled < 5;) {
      await compositor?.prepare("hud", () => {});
      const before = drawCalls(), result = frame();
      draws = drawCalls() - before;
      const shadowsDrawn = lights.every((light) => !light.shadowEnabled || (light.getShadowGenerator() as ShadowGenerator | null)?.getDarkness() !== 1) && (probes?.diagnostics().every(({ published }) => published) ?? true);
      settled = result.rendered && result.readyForPresentation && shadowsDrawn && layerPresented && !pendingDriverEffects(engine).length ? settled + 1 : 0;
      if (performance.now() > deadline) throw new Error("The piles did not settle");
      await tick();
    }
    if (first) {
      dropPooledSpriteBatches(scene);
      applySnapshotToScene(scene, binding, { frameId: 2, tickIndex: 2, actorCount: actors.length, actors });
      const before = drawCalls();
      if (!frame().rendered) throw new Error("The first frame was not drawn");
      draws = drawCalls() - before;
    }
    const pixels = await engine.readPixels(0, 0, WIDTH, HEIGHT);
    shaken?.dispose();
    view.dispose();
    return { width: WIDTH, height: HEIGHT, pixels: Array.from(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength)), draws, renderer: engine.getGlInfo().renderer };
  } finally {
    await compositor?.dispose();
    disposeSnapshotBinding(layerBinding);
    disposeSnapshotBinding(binding);
    resourceCache.dispose();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
