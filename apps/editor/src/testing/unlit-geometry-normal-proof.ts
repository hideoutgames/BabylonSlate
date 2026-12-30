/**
 * Test-build-only proof of the world normal the unlit Material (Sprites, Tilemaps, 3D Text) writes in a geometry pass,
 * beside a lit Material's on the same quad, and of what each reader of it draws: a quad that stands in front of a wall,
 * drawn by the production scene view; and of the Sprites, Tilemaps and 3D Text themselves. `flipped` turns the unlit normal round, so a reader whose picture stays the same
 * does not go by its direction.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultTilemapPayload, normalizeTilesetPayload, setTile } from "@haptic/assets";
import { SNAPSHOT_FLAG_VISIBLE } from "@haptic/bridge";
import { createDefaultRenderTargetCaptureProperties, normalizeRenderEffectsSettings, normalizeRenderingQuality, normalizeShadowSettings, parseLayerComponentProperties } from "@haptic/core";
import { compileMaterialPlan, configureEditorRenderingGroups, createText2DMesh, MaterialLibrary, RenderTargetCaptures, setMeshLatticeDeformer, setSceneRenderSettings } from "@haptic/render";
import "@haptic/render/babylon-registrations";
import {
  applyAssignMesh, applySnapshotToScene, createPainter2DMesh, createSnapshotSceneBinding, disposeSnapshotBinding, encodeRgbaPng, LayerComponentQuad, ResourceCache, setSceneWorldSpriteBatching,
  setUnlitMaterial, UnlitSurfaceBlock, worldSpriteBatchStats,
} from "@haptic/render/editor-proofs";
import { allowSceneScreenShadows } from "@haptic/render/render-settings";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey, type MaterialDocument } from "@haptic/shader-graph";

const WIDTH = 240, HEIGHT = 160;
/**
 * `normal` shows Scene Normal as colour, `edges` draws orange where it changes from one pixel to the next (as the
 * Feature Test's Post-Process Material does), `occlusion` and `reflections` are the project effects.
 */
export type UnlitNormalReader = "normal" | "edges" | "occlusion" | "reflections";

function passMaterial(reader: "normal" | "edges"): MaterialDocument {
  const doc = createDefaultMaterialDocument("Reader", "postProcess");
  const output = doc.nodes.find((node) => node.type === "output.postProcess")!;
  const node = (id: string, type: string, defaults: Record<string, readonly number[]> = {}) =>
    ({ id, type, position: { x: 0, y: 0 }, properties: Object.fromEntries(Object.entries(defaults).map(([pin, value]) => [materialPinDefaultPropertyKey(pin), [...value]])) });
  const wire = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
    ({ id: `${sourceNodeId}-${targetNodeId}-${targetPinId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
  if (reader === "normal") {
    doc.nodes = [output, node("here", "input.sceneNormal"), node("half", "math.multiply", { b: [0.5] }), node("shown", "math.add", { b: [0.5] })];
    doc.edges = [wire("here", "normal", "half", "a"), wire("half", "out", "shown", "a"), wire("shown", "out", output.id, "color")];
    return doc;
  }
  doc.nodes = [
    output, node("color", "input.sceneColor"), node("uv", "input.screenUv"),
    { ...node("offset", "math.add"), properties: { [materialPinDefaultPropertyKey("b")]: [2 / WIDTH, 0], "pinType:b": "vec2" } },
    node("here", "input.sceneNormal"), node("beside", "input.sceneNormal"), node("step", "vector.distance"),
    node("edge", "math.smoothstep", { edgeA: [0.3], edgeB: [0.8] }), { ...node("orange", "const.vec3"), properties: { value: [1, 0.55, 0.12] } }, node("edged", "math.mix"),
  ];
  doc.edges = [
    wire("uv", "uv", "offset", "a"), wire("offset", "out", "beside", "uv"), wire("here", "normal", "step", "a"), wire("beside", "normal", "step", "b"),
    wire("step", "out", "edge", "value"), wire("color", "rgb", "edged", "a"), wire("orange", "out", "edged", "b"), wire("edge", "out", "edged", "alpha"),
    wire("edged", "out", output.id, "color"),
  ];
  return doc;
}

async function litMaterial(scene: Scene, name: string, color: readonly number[], mirror = false) {
  const doc = createDefaultMaterialDocument(name);
  doc.twoSided = true;
  doc.nodes.find((node) => node.id === "baseColor")!.properties.value = [...color];
  const output = doc.nodes.find((node) => node.id === "output")!.properties;
  output[materialPinDefaultPropertyKey("metallic")] = [mirror ? 1 : 0];
  output[materialPinDefaultPropertyKey("roughness")] = [mirror ? 0.05 : 0.9];
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const compiled = compileMaterialPlan(lowered.plan, { scene, name });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  await compiled.ready;
  return compiled.material;
}
const unlit = (mesh: Mesh) => setUnlitMaterial(mesh, { textured: false, backFaceCulling: false, fog: false, role: "world" },
  { texture: null, color: [0.8, 0.8, 0.8], alpha: 1, cutoff: 0, blend: false, textureAlpha: false });

/** Runs `body` on an Engine of its own, whose unlit programs write their normal turned round where `flipped`. */
async function withEngine<T>(width: number, height: number, flipped: boolean, body: (engine: Engine, scene: Scene, canvas: HTMLCanvasElement) => Promise<T>): Promise<T> {
  const block = UnlitSurfaceBlock.prototype as unknown as { _buildBlock(state: NodeMaterialBuildState): unknown };
  const build = block._buildBlock;
  if (flipped) block._buildBlock = function (state) {
    const result = build.call(this, state), before = state.compilationString;
    state.compilationString = before.replace("= normalize(cross(dFdy(", "= -normalize(cross(dFdy(");
    if (state.compilationString === before) throw new Error("The unlit surface no longer writes a derivative normal.");
    return result;
  };
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(width, height);
  const scene = new Scene(engine);
  try {
    return await body(engine, scene, canvas);
  } finally {
    block._buildBlock = build;
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}

/** The picture `reader` makes of an unlit or a lit quad, parallel to the wall behind it, over a floor. Bottom row first. */
export function runUnlitNormalReaderProof(reader: UnlitNormalReader, quadIs: "unlit" | "lit", flipped = false, behind = false) {
  return withEngine(WIDTH, HEIGHT, flipped, async (engine, scene, canvas) => {
    scene.clearColor = new Color4(0.3, 0.4, 0.5, 1);
    const view = new SceneRenderCoordinator(scene);
    try {
      const camera = new FreeCamera("camera", new Vector3(60, 90, -260), scene);
      camera.setTarget(new Vector3(0, 40, 0));
      camera.minZ = 5;
      camera.maxZ = 2000;
      scene.activeCamera = camera;
      allowSceneScreenShadows(scene, () => true);
      setSceneRenderSettings(scene, {
        effects: normalizeRenderEffectsSettings(reader === "occlusion" ? { ambientOcclusion: { enabled: true, radius: 40, strength: 2 } }
          : reader === "reflections" ? { reflections: { enabled: true, maxSteps: 64, thickness: 30 } } : {}),
        quality: normalizeRenderingQuality({ postprocessing: { profile: "high", preset: "high" } }),
        // With Screen-Space Shadows, occlusion reads the geometry pass's normals instead of the scene's own depth alone.
        shadows: normalizeShadowSettings({ cascades: 1, mapSize: 512, distance: 1000, screenShadows: reader === "occlusion" ? "high" : "off" }),
      });
      const sun = new DirectionalLight("sun", new Vector3(-0.3, -0.6, 1).normalize(), scene);
      sun.intensity = 2;
      const wall = MeshBuilder.CreatePlane("wall", { width: 400, height: 260 }, scene);
      wall.position.set(0, 60, 30);
      wall.material = await litMaterial(scene, "wall", [0.6, 0.6, 0.6]);
      const floor = MeshBuilder.CreateGround("floor", { width: 400, height: 400 }, scene);
      floor.material = await litMaterial(scene, "floor", [0.7, 0.7, 0.7], reader === "reflections");
      const quad = MeshBuilder.CreatePlane("quad", { size: 70 }, scene);
      quad.position.set(0, 36, 15);
      if (behind) quad.rotation.y = Math.PI;
      if (quadIs === "unlit") unlit(quad);
      else quad.material = await litMaterial(scene, "quad", [0.8, 0.8, 0.8]);
      const problems: string[] = [];
      const pass = reader === "normal" || reader === "edges" ? passMaterial(reader) : null;
      if (pass) view.attachPostProcess({
        scene, camera, library: new MaterialLibrary({ resolveTexture: () => null }),
        stack: [{ id: "reader", materialGuid: "reader", enabled: true, order: 0, parameters: {} }],
        documentFor: () => pass,
        onDiagnostic: (diagnostic) => { problems.push(JSON.stringify(diagnostic)); },
      });
      const deadline = performance.now() + 60_000;
      for (let presented = 0; presented < 6;) {
        engine.beginFrame();
        try {
          const drawn = view.render();
          presented = drawn.rendered && drawn.readyForPresentation && (!pass || view.postProcessPassCount() > 0) ? presented + 1 : 0;
        } finally { engine.endFrame(); }
        if (performance.now() > deadline) throw new Error(`${reader} never presented. ${problems.join(" ")}`);
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
      const read = await engine.readPixels(0, 0, WIDTH, HEIGHT);
      const at = (point: Vector3) => {
        const projected = Vector3.Project(point, wall.getWorldMatrix().clone().setTranslationFromFloats(0, 0, 0), scene.getTransformMatrix(), camera.viewport.toGlobal(WIDTH, HEIGHT));
        return (HEIGHT - 1 - Math.floor(projected.y)) * WIDTH + Math.floor(projected.x);
      };
      return {
        problems, width: WIDTH, height: HEIGHT, picture: canvas.toDataURL("image/png"),
        pixels: Array.from(new Uint8Array(read.buffer, read.byteOffset, read.byteLength)),
        /** Pixels in the middle of the quad and on the wall beside it. */
        onQuad: at(quad.position), onWall: at(new Vector3(-120, 60, 30)),
      };
    } finally { view.dispose(); }
  });
}

/** The middle pixel of a World Normal capture of a quad, by its Material and side: the normal, from -1 to 1. */
export function runUnlitNormalCaptureProof() {
  return withEngine(32, 32, false, async (engine, scene) => {
    const captures = new RenderTargetCaptures(scene);
    const main = new FreeCamera("main", new Vector3(5, 0, -5), scene);
    main.setTarget(Vector3.Zero());
    scene.activeCamera = main;
    const root = MeshBuilder.CreateBox("root", { size: 0.01 }, scene);
    root.isVisible = false;
    root.position.z = -4;
    const quad = MeshBuilder.CreatePlane("quad", { size: 4 }, scene);
    captures.registerActor("quad", () => quad);
    const lit = await litMaterial(scene, "quad", [0.8, 0.8, 0.8]);
    const results: { name: string; normal: number[] }[] = [];
    for (const kind of ["unlit", "lit"] as const) for (const behind of [false, true]) {
      quad.rotation.y = behind ? Math.PI + 0.3 : 0.3;
      if (kind === "unlit") unlit(quad);
      else quad.material = lit;
      const guid = `${kind}-${behind}`;
      captures.setAssets(new Map([[guid, { mode: "WorldNormal", width: 32, height: 32 }]]), new Map([["texture", { renderTargetGuid: guid }]]));
      captures.configure("capture", { ...createDefaultRenderTargetCaptureProperties(), renderTargetGuid: guid, captureEveryFrame: false, nearClip: 1, farClip: 11 }, () => root);
      const texture = captures.acquireTexture("texture")!.resource;
      const deadline = performance.now() + 20_000;
      const drawn = () => captures.diagnostics().find((entry) => entry.renderTargetGuid === guid)?.draws ?? 0;
      while (drawn() < 2) {
        if (performance.now() > deadline) throw new Error(`${guid}: the capture did not draw`);
        captures.request("capture");
        engine.beginFrame();
        captures.render();
        engine.endFrame();
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
      const pixel = await texture.readPixels(0, 0, null, true, false, 16, 16, 1, 1) as Uint8Array | Float32Array;
      const scale = pixel instanceof Uint8Array ? 1 / 255 : 1;
      results.push({ name: `${kind}, ${behind ? "back" : "front"}`, normal: [0, 1, 2].map((channel) => pixel[channel]! * scale * 2 - 1) });
    }
    captures.dispose();
    return results;
  });
}

/** How the pass sees a surface, from its front and from behind: how many pixels it covers and the range of its normal's z. */
export interface SurfaceNormals { name: string; side: "front" | "back"; pixels: number; least: number; most: number }

/**
 * Scene Normal over the engine's own unlit surfaces: a Sprite (in a batch and as a quad of its own), a Tilemap and 3D
 * Text, spawned as Play spawns them, each as it is and mirrored by its scale; a 2D Text, a Painter 2D surface and a Layer
 * Component's quad placed in the world; and a one-sided unlit quad that a Lattice cage mirrors, beside a lit quad. All
 * face the camera in one row and turn their backs to it in the other.
 */
export function runUnlitSurfaceNormalsProof(orthographic: boolean) {
  const width = 960, height = 160, step = 60;
  return withEngine(width, height, false, async (engine, scene) => {
    configureEditorRenderingGroups(scene);
    const view = new SceneRenderCoordinator(scene);
    const binding = createSnapshotSceneBinding();
    const resourceCache = new ResourceCache();
    try {
      const camera = new FreeCamera("camera", new Vector3(0, 0, -2000), scene);
      camera.setTarget(Vector3.Zero());
      camera.minZ = 10;
      camera.maxZ = 4000;
      if (orthographic) {
        camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
        camera.orthoLeft = -width / 2;
        camera.orthoRight = width / 2;
        camera.orthoBottom = -height / 2;
        camera.orthoTop = height / 2;
      } else camera.fov = 2 * Math.atan(height / 2 / 2000);
      scene.activeCamera = camera;
      setSceneWorldSpriteBatching(scene, true);
      binding.resourceCache = resourceCache;
      binding.pixelsPerUnit = 0.4;
      const opaque = encodeRgbaPng(16, 16, new Uint8Array(16 * 16 * 4).fill(255));
      binding.textureBytes = new Map([["image", opaque]]);
      binding.spritePayloads = new Map([["sprite", {
        textureGuid: "image", pixelsPerUnit: 0.4, pivot: { x: 0.5, y: 0.5 }, width: 16, height: 16,
        collision: [{ kind: "box" as const, x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" as const }],
      }]]);
      const map = { ...createDefaultTilemapPayload(), unbounded: true as const, pivot: { x: 0.5, y: 0.5 }, tilesets: [{ guid: "tiles", firstGid: 1, tileCount: 1 }] };
      binding.tilemaps = new Map([["map", setTile(map, "layer-1", 0, 0, 1)]]);
      binding.tilesets = new Map([["tiles", normalizeTilesetPayload({ textureGuid: "image", atlasWidth: 16, atlasHeight: 16, tileWidth: 16, tileHeight: 16 })]]);

      const kinds: { name: string; meshKind?: "sprite" | "tilemap" | "text3d"; make?: (name: string) => Mesh; scale: number; casts?: boolean }[] = [
        { name: "Sprite", meshKind: "sprite", scale: 1 }, { name: "Sprite, scale -1", meshKind: "sprite", scale: -1 },
        { name: "Sprite of its own", meshKind: "sprite", scale: 1, casts: true }, { name: "Sprite of its own, scale -1", meshKind: "sprite", scale: -1, casts: true },
        { name: "Tilemap", meshKind: "tilemap", scale: 1 }, { name: "Tilemap, scale -1", meshKind: "tilemap", scale: -1 },
        { name: "3D Text", meshKind: "text3d", scale: 1 }, { name: "3D Text, scale -1", meshKind: "text3d", scale: -1 },
        ...[1, -1].flatMap((scale) => ([
          ["2D Text", (name) => createText2DMesh(scene, name, { text: "M", size: 40, color: [1, 1, 1], renderer: "bitmap" }, binding)],
          ["Painter 2D", (name) => createPainter2DMesh(scene, name, { width: 40, height: 40, pixelsPerUnit: 1, commands: [{
            kind: "draw", fill: true, stroke: false, fillRule: "nonzero", style: { fillColor: [1, 1, 1, 1] },
            path: [[-20, -20], [20, -20], [20, 20], [-20, 20]].map(([x, y], index) => ({ kind: index ? "line" : "move", point: { x, y } })),
          }] })],
          ["Layer Component", (name) => layerComponent(name)],
        ] as [string, (name: string) => Mesh][]).map(([name, make]) => ({ name: scale < 0 ? `${name}, scale -1` : name, make, scale }))),
        { name: "one-sided, Lattice that mirrors", make: (name) => {
          const quad = MeshBuilder.CreatePlane(name, { size: 40 }, scene);
          setUnlitMaterial(quad, { textured: false, backFaceCulling: true, fog: false, role: "world" }, { texture: null, color: [0.8, 0.8, 0.8], alpha: 1, cutoff: 0, blend: false, textureAlpha: false });
          // The ends of the cage change places along X.
          setMeshLatticeDeformer(quad, { enabled: true, resolution: [2, 2, 2], strength: 1, offsets: [0, 1, 2, 3].flatMap(() => [60, 0, 0, -60, 0, 0]), fitToMesh: false, boundsMin: [-30, -30, -30], boundsMax: [30, 30, 30] });
          return quad;
        }, scale: 1 },
        { name: "lit", make: (name) => {
          const quad = MeshBuilder.CreatePlane(name, { size: 40 }, scene);
          quad.material = lit;
          return quad;
        }, scale: 1 },
      ];
      const lit = await litMaterial(scene, "lit", [0.8, 0.8, 0.8]);
      /** A World Layer Component's quad, following a node, over a canvas of one colour. */
      const layerComponent = (name: string) => {
        const node = new Mesh(name, scene), quad = new LayerComponentQuad(scene, `${name} quad`);
        const canvas = new RenderTargetTexture(`${name} canvas`, 16, scene, false);
        canvas.clearColor = new Color4(1, 1, 1, 1);
        canvas.render();
        scene.onBeforeRenderObservable.add(() => quad.sync(node, { ...parseLayerComponentProperties({ space: "world", drawSize: [40, 40], pixelsPerUnit: 1, blendMode: "masked", twoSided: true }), componentId: name, ownerActorGuid: name, ownerSlotId: null, visible: true }, canvas, true, null));
        return node;
      };
      const place = (column: number, behind: boolean) => new Vector3((column - (kinds.length - 1) / 2) * step, behind ? -40 : 40, 0);
      const actors: { slotId: number; position: Vector3; behind: boolean; scale: number }[] = [];
      for (const behind of [false, true]) for (const [column, { name, meshKind, make, scale, casts }] of kinds.entries()) {
        const position = place(column, behind), slotId = 1 + column + (behind ? kinds.length : 0);
        if (!meshKind) {
          const mesh = make!(name);
          mesh.position.copyFrom(position);
          mesh.scaling.x = scale;
          if (behind) mesh.rotation.y = Math.PI;
          continue;
        }
        applyAssignMesh(scene, binding, {
          type: "assignMesh", slotId, meshKind, meshAssetGuid: meshKind === "sprite" ? "sprite" : meshKind === "tilemap" ? "map" : null, actorGuid: `actor-${slotId}`,
          sortingLayer: "Default", orderInLayer: 0, castShadows: casts === true, receiveShadows: false, shadingMode: "unlit",
          ...(meshKind === "text3d" ? { text3d: { text: "H", size: 40, color: [1, 1, 1], fontAssetGuid: null, alignment: "center" } } : {}),
        } as Parameters<typeof applyAssignMesh>[2]);
        actors.push({ slotId, position, behind, scale });
      }
      applySnapshotToScene(scene, binding, {
        frameId: 1, tickIndex: 1, actorCount: actors.length,
        actors: actors.map(({ slotId, position, behind, scale }) => ({
          slotId, flags: SNAPSHOT_FLAG_VISIBLE, position, scale: new Vector3(scale, 1, 1),
          rotation: behind ? Quaternion.RotationAxis(Vector3.Up(), Math.PI) : Quaternion.Identity(),
        })),
      });
      const problems: string[] = [], pass = passMaterial("normal");
      view.attachPostProcess({
        scene, camera, library: new MaterialLibrary({ resolveTexture: () => null }),
        stack: [{ id: "reader", materialGuid: "reader", enabled: true, order: 0, parameters: {} }],
        documentFor: () => pass, onDiagnostic: (diagnostic) => { problems.push(JSON.stringify(diagnostic)); },
      });
      const deadline = performance.now() + 60_000;
      for (let presented = 0; presented < 10;) {
        engine.beginFrame();
        try {
          const drawn = view.render();
          presented = drawn.rendered && drawn.readyForPresentation && view.postProcessPassCount() > 0 ? presented + 1 : 0;
        } finally { engine.endFrame(); }
        if (performance.now() > deadline) throw new Error(`The surfaces never presented. ${problems.join(" ")}`);
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
      const read = await engine.readPixels(0, 0, width, height), bytes = new Uint8Array(read.buffer, read.byteOffset, read.byteLength);
      const surfaces: SurfaceNormals[] = [];
      for (const behind of [false, true]) for (const [column, { name }] of kinds.entries()) {
        const { x, y } = place(column, behind), found: number[] = [];
        for (let row = y + height / 2 - 30; row < y + height / 2 + 30; row++) for (let at = x + width / 2 - step / 2; at < x + width / 2 + step / 2; at++) {
          const offset = (row * width + at) * 4, normal = [0, 1, 2].map((channel) => bytes[offset + channel]! / 127.5 - 1);
          // Scene Normal is zero where nothing is.
          if (Math.hypot(...normal) > 0.5) found.push(normal[2]!);
        }
        surfaces.push({ name, side: behind ? "back" : "front", pixels: found.length, least: Math.min(...found), most: Math.max(...found) });
      }
      return { surfaces, problems, batched: worldSpriteBatchStats(scene)?.sprites ?? 0 };
    } finally {
      view.dispose();
      disposeSnapshotBinding(binding);
      resourceCache.dispose();
    }
  });
}
