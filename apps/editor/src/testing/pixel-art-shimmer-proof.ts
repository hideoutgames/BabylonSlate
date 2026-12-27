/**
 * Test-build-only measurements of Pixel Art through the production frame graph: how steady its picture is while a
 * perspective camera moves by less than a game pixel a frame, whether every color it draws comes from the samples of
 * its block, whether an unchanged view repeats its picture exactly, where the picture lies on an output its pixel does
 * not divide, and what it draws and holds beside the same view without it.
 *
 * The scene is numbers only: a tiled ground to the horizon, a wall of offset rows, a fence of posts about a game pixel
 * wide, cards with cut-outs, and a lit sphere.
 */
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Engine } from "@babylonjs/core/Engines/engine";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { packRawRgbaTexture } from "@haptic/assets";
import {
  createDefaultRenderTargetCaptureProperties, normalizePixelArtSettings, normalizeRenderingQuality, normalizeShadowSettings, parseMirrorProperties, pixelArtGrid,
  type PixelArtSettings, type RenderMode,
} from "@haptic/core";
import {
  acquireMaterialTexture, applyAlbedoTexture, applyAuthoredLightProperties, MaterialLibrary, materialTextureSampling, redrawMirrorReflections, RenderTargetCaptures,
  resourceCacheForEngine, setSceneRenderSettings, SharedOutlineOwner, type PixelArtResolveMode,
} from "@haptic/render";
import {
  createMirrorSurfaceMesh, describeShortfalls, generateModelLods, LEVEL_TEXELS_A_FRAME, mirrorDiagnostics, ownedVisualTexturePreparation, peekAutoLodLevel, pixelArtTextureLevelStats,
  provideTemplateLods, sceneRenderTargetShortfalls, setPixelArtLevelFilter, setPixelArtResolveTuning, setPixelArtTextures, setPixelArtTextureFilter,
  setUnlitMaterial, type PixelArtLevelFilter, type PixelArtResolveTuning,
} from "@haptic/render/editor-proofs";
import { limitManagedRenderBytes, managedRenderReservations } from "@haptic/render/managed-render-resources";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { allowSceneScreenShadows, setScenePixelArtResolveMode } from "@haptic/render/render-settings";
import { createDefaultMaterialDocument, materialPinDefaultPropertyKey } from "@haptic/shader-graph";

/** An RGBA image from numbers, as PNG bytes. */
async function png(width: number, height: number, pixel: (x: number, y: number) => readonly [number, number, number, number]): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  const image = context.createImageData(width, height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) image.data.set(pixel(x, y), (y * width + x) * 4);
  context.putImageData(image, 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error("no PNG")), "image/png"));
  return new Uint8Array(await blob.arrayBuffer());
}

/** The scene's textures: cells of a few flat colors, as pixel art has. */
async function textures(): Promise<Map<string, Uint8Array>> {
  return new Map([
    // Ground: 8 x 8 cells of four greens in a fixed order.
    ["ground", await png(64, 64, (x, y) => {
      const cell = ((x >> 3) * 3 + (y >> 3) * 5) % 4;
      return [[62, 120, 58, 255], [78, 142, 66, 255], [52, 100, 52, 255], [94, 156, 78, 255]][cell] as unknown as [number, number, number, number];
    })],
    // A strip sampled without filtering whatever the scene's other textures are: 8 x 8 cells of two blues.
    ["patch", await png(64, 64, (x, y) => ((x >> 3) + (y >> 3)) % 2 ? [70, 96, 170, 255] : [120, 150, 210, 255])],
    // Wall: rows of 16 x 8 blocks, every other row shifted by half a block, with one-texel joints.
    ["wall", await png(64, 32, (x, y) => {
      const row = y >> 3, shifted = (x + (row % 2) * 8) % 16;
      if (y % 8 === 0 || shifted === 0) return [196, 190, 176, 255];
      return (((x + (row % 2) * 8) >> 4) + row) % 3 === 0 ? [150, 74, 60, 255] : [172, 88, 68, 255];
    })],
    // Cards: discs of two greens on nothing, cut by the Material's Alpha Cutoff.
    ["cards", await png(32, 32, (x, y) => {
      const dx = (x % 16) - 7.5, dy = (y % 16) - 7.5, inside = dx * dx + dy * dy < 36;
      return inside ? ((x >> 4) + (y >> 4)) % 2 ? [40, 110, 60, 255] : [70, 150, 70, 255] : [0, 0, 0, 0];
    })],
  ]);
}

export type PixelArtProofMotion = "pan" | "dolly" | "orbit";
export type PixelArtProofLook = PixelArtResolveMode | "off";

export interface Stage {
  engine: AbstractEngine;
  scene: Scene;
  camera: FreeCamera;
  graph: ForwardSceneFrameGraph;
  canvas: HTMLCanvasElement;
  outlined: Mesh[];
  /** Draws one frame of the current view. */
  draw(): Promise<void>;
  /** Draws one frame of the current view and returns the backbuffer, bottom row first. */
  frame(): Promise<Uint8Array>;
  /** Applies a look: Pixel Art off, or on with a way of choosing, at a height and sample count. */
  look(look: PixelArtProofLook, options?: { samples?: number; height?: number; mode?: RenderMode; pixelArt?: Partial<PixelArtSettings>; mips?: boolean }): void;
  /** From now on the view is through an orthographic lens 8.4 m tall, as a side-on or top-down game draws. */
  orthographic(): void;
  dispose(): Promise<void>;
}

export const NEAR = { position: new Vector3(0, 170, -600), target: new Vector3(0, 100, 600) };
/** High over the ground, looking to the horizon: the fence and the wall are a few game pixels tall. */
const FAR = { position: new Vector3(120, 420, -3200), target: new Vector3(0, 60, 900) };

export async function stage(width: number, height: number, filter: "nearest" | "linear", options: {
  thin?: boolean;
  /** The sun casts shadows, one cascade of 1024 over 80 m. */
  shadows?: boolean;
  /**
   * Three more things for a Scene's other views to show: a strip of ground whose texture is sampled without filtering
   * (`patch`), one whose filtered texture is a Babylon material's own (`native`, the texture quality plugin's path, where
   * the scene's other textures go through a Node Material block), and a sphere with generated levels of detail (`dense`).
   */
  otherViews?: boolean;
} = {}): Promise<Stage> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  document.getElementById("root")!.append(canvas);
  const engine: AbstractEngine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true, useLargeWorldRendering: true });
  engine.setSize(width, height);
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0.55, 0.74, 0.93, 1);
  allowSceneScreenShadows(scene, () => false);
  const camera = new FreeCamera("camera", NEAR.position.clone(), scene);
  camera.setTarget(NEAR.target);
  camera.fov = 0.8;
  camera.minZ = 10;
  camera.maxZ = 100_000;
  scene.activeCamera = camera;
  let samples = 4, rows = 90;
  const apply = (pixelArt: PixelArtSettings, mode: RenderMode = "pbr") => setSceneRenderSettings(scene, {
    mode, pixelArt, shadows: normalizeShadowSettings(options.shadows ? { cascades: 1, mapSize: 1024, distance: 8000 } : { enabled: false }),
    quality: normalizeRenderingQuality({ resolution: { scale: 1, pixelArtSamples: samples }, postprocessing: { antiAliasingQuality: "high" } }),
    antiAliasing: { method: "off" },
  });
  apply(normalizePixelArtSettings({ enabled: true, height: rows }));

  const images = await textures();
  const cache = resourceCacheForEngine(engine);
  const library = new MaterialLibrary({
    acquireTexture: (guid, _scene, sampling) => acquireMaterialTexture(cache, guid, engine, images.get(guid)!, materialTextureSampling(sampling)),
  });
  const textured = async (guid: string, masked = false, nearest = filter === "nearest") => {
    const doc = createDefaultMaterialDocument(guid);
    doc.nodes.push({ id: "sample", type: "texture.sample", properties: { textureGuid: guid, colorSpace: "srgb", ...(nearest ? { filter: "nearest" } : {}) }, position: { x: 0, y: 0 } });
    doc.edges = doc.edges.filter((edge) => !(edge.targetNodeId === "output" && edge.targetPinId === "baseColor"));
    doc.edges.push({ id: "base", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" });
    if (masked) {
      doc.blendMode = "masked";
      doc.twoSided = true;
      doc.alphaCutoff = 0.5;
      doc.edges.push({ id: "cut", sourceNodeId: "sample", sourcePinId: "a", targetNodeId: "output", targetPinId: "alphaClip" });
    }
    const output = doc.nodes.find((node) => node.id === "output")!.properties;
    output[materialPinDefaultPropertyKey("metallic")] = [0];
    output[materialPinDefaultPropertyKey("roughness")] = [0.9];
    output[materialPinDefaultPropertyKey("environmentInfluence")] = [0];
    const acquired = library.acquire(scene, guid, doc);
    if (acquired.ok === false) throw new Error(`the ${guid} Material did not compile: ${JSON.stringify(acquired.diagnostics)}`);
    await acquired.ready;
    return acquired.material;
  };
  const plain = async (name: string, color: [number, number, number]) => {
    const doc = createDefaultMaterialDocument(name);
    doc.nodes.find((node) => node.id === "baseColor")!.properties.value = color;
    const output = doc.nodes.find((node) => node.id === "output")!.properties;
    output[materialPinDefaultPropertyKey("metallic")] = [0];
    output[materialPinDefaultPropertyKey("roughness")] = [0.7];
    output[materialPinDefaultPropertyKey("environmentInfluence")] = [0];
    const acquired = library.acquire(scene, name, doc);
    if (acquired.ok === false) throw new Error(`the ${name} Material did not compile`);
    await acquired.ready;
    return acquired.material;
  };
  /** Repeats a mesh's texture: the ground's cells are 25 cm, far finer than a game pixel at the horizon. */
  const tile = (mesh: Mesh, u: number, v: number) => {
    const uvs = mesh.getVerticesData(VertexBuffer.UVKind)!;
    mesh.setVerticesData(VertexBuffer.UVKind, uvs.map((value, index) => value * (index % 2 ? v : u)));
  };
  const outlined: Mesh[] = [];
  const ground = MeshBuilder.CreateGround("ground", { width: 8_000, height: 40_000 }, scene);
  ground.position.z = 18_000;
  tile(ground, 40, 200);
  ground.material = await textured("ground");
  const wall = MeshBuilder.CreatePlane("wall", { width: 900, height: 300 }, scene);
  wall.position.set(-520, 150, 900);
  wall.rotation.y = -0.5;
  tile(wall, 6, 4);
  wall.material = await textured("wall");
  outlined.push(wall);
  const wood = await plain("wood", [0.52, 0.36, 0.2]);
  // Posts 5 cm thick every 45 cm, and two rails: at this distance a post is about one game pixel wide.
  for (let index = 0; index < 22; index++) {
    const post = MeshBuilder.CreateBox(`post ${index}`, { width: 5, height: 130, depth: 5 }, scene);
    post.position.set(-200 + index * 45, 65, 420 + index * 22);
    post.material = wood;
    outlined.push(post);
  }
  for (const [name, y] of [["upper", 110], ["lower", 50]] as const) {
    const rail = MeshBuilder.CreateBox(`rail ${name}`, { width: 1000, height: 6, depth: 4 }, scene);
    rail.position.set(272, y, 651);
    rail.rotation.y = -Math.atan2(22, 45);
    rail.material = wood;
    outlined.push(rail);
  }
  const cards = await textured("cards", true);
  for (let index = 0; index < 7; index++) {
    const card = MeshBuilder.CreatePlane(`card ${index}`, { width: 160, height: 160 }, scene);
    card.position.set(380 + (index % 3) * 70, 150 + Math.floor(index / 3) * 90, 500 + index * 60);
    card.rotation.y = 0.3 + index * 0.45;
    card.rotation.x = index * 0.2;
    tile(card, 3, 3);
    card.material = cards;
    outlined.push(card);
  }
  if (options.thin) {
    // Rods and wires 2 cm thick: about half a game pixel where a picture 240 rows tall shows them.
    const iron = await plain("iron", [0.1, 0.09, 0.1]);
    for (let index = 0; index < 12; index++) {
      const rod = MeshBuilder.CreateBox(`rod ${index}`, { width: 2, height: 170, depth: 2 }, scene);
      rod.position.set(-150 + index * 50, 85, 560);
      rod.material = iron;
      outlined.push(rod);
    }
    for (const [name, y] of [["upper", 160], ["lower", 95]] as const) {
      const wire = MeshBuilder.CreateBox(`wire ${name}`, { width: 552, height: 2, depth: 2 }, scene);
      wire.position.set(125, y, 560);
      wire.material = iron;
      outlined.push(wire);
    }
  }
  if (options.otherViews) {
    const patch = MeshBuilder.CreateGround("patch", { width: 500, height: 22_000 }, scene);
    patch.position.set(800, 3, 9000);
    tile(patch, 5, 220);
    patch.material = await textured("patch", false, true);
    const native = MeshBuilder.CreateGround("native", { width: 500, height: 22_000 }, scene);
    native.position.set(-900, 3, 9000);
    tile(native, 5, 220);
    const cells = new Uint8Array(64 * 64 * 4);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) cells.set(((x >> 3) + (y >> 3)) % 2 ? [200, 170, 90, 255] : [120, 90, 50, 255], (y * 64 + x) * 4);
    const own = new StandardMaterial("native", scene);
    const image = RawTexture.CreateRGBATexture(cells, 64, 64, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
    image.wrapU = image.wrapV = Texture.WRAP_ADDRESSMODE;
    own.diffuseTexture = image;
    own.specularColor.set(0, 0, 0);
    native.material = own;
    const dense = MeshBuilder.CreateSphere("dense", { diameter: 260, segments: 48 }, scene);
    dense.position.set(300, 130, 2600);
    dense.material = await plain("dense", [0.75, 0.3, 0.35]);
    if (!provideTemplateLods(dense, await generateModelLods({ meshes: [dense] }), [dense])) throw new Error("The dense sphere took no levels of detail");
  }
  const ball = MeshBuilder.CreateSphere("ball", { diameter: 150, segments: 24 }, scene);
  ball.position.set(-40, 75, 180);
  ball.material = await plain("ball", [0.85, 0.55, 0.2]);
  outlined.push(ball);
  const sun = new DirectionalLight("sun", new Vector3(-0.45, -0.8, 0.4), scene);
  applyAuthoredLightProperties(sun, { color: [1, 0.96, 0.9], intensity: 3, castShadows: options.shadows === true, range: 4000, outerAngle: 70, innerAngle: 40 });

  const graph = new ForwardSceneFrameGraph(scene, {});
  const draw = async () => {
    for (let attempt = 0; ; attempt++) {
      if (attempt > 600) throw new Error("The view did not present");
      await graph.prepare(camera);
      engine.beginFrame();
      let rendered: boolean;
      try { rendered = graph.render(camera, false).rendered !== false; } finally { engine.endFrame(); }
      if (rendered) break;
      await new Promise<void>((resolve) => setTimeout(resolve, 8));
    }
  };
  const frame = async () => {
    await draw();
    const read = await engine.readPixels(0, 0, engine.getRenderWidth(), engine.getRenderHeight());
    return new Uint8Array(read.buffer, read.byteOffset, read.byteLength);
  };
  const view = SharedOutlineOwner.forScene(scene).createView("proof");
  const detachOutlines = graph.attachSharedOutline(view, () => {});
  return {
    engine, scene, camera, graph, canvas, outlined, draw, frame,
    look(look, options = {}) {
      samples = options.samples ?? samples;
      rows = options.height ?? rows;
      const pixelArt = normalizePixelArtSettings({ enabled: look !== "off", height: rows, ...options.pixelArt });
      setScenePixelArtResolveMode(scene, look === "off" ? "final" : look);
      apply(pixelArt, options.mode);
      // As a view's host does while it draws Pixel Art; `mips: false` leaves the textures as they loaded, to measure
      // what their mip levels are worth.
      setPixelArtTextures(engine, scene, look !== "off" && options.mips !== false);
      // The world's outlines, as its host publishes them: every mesh one object.
      const global = pixelArt.enabled && pixelArt.outlinesEnabled;
      view.replaceContributions(global ? new Map([["global", {
        kind: "global" as const, color: pixelArt.outlineColor, width: pixelArt.outlineWidth, surfaceTint: pixelArt.outlineSurfaceTint, throughMeshes: false,
        distanceFade: pixelArt.outlineDistanceFadeEnabled ? { start: pixelArt.outlineFadeStart, end: pixelArt.outlineFadeEnd } : undefined,
        targets: outlined.map((mesh) => ({ key: mesh.name, meshes: [mesh] })),
      }]]) : new Map(), global ? scene.meshes : []);
    },
    orthographic() {
      const half = 420, aspect = width / height;
      camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
      camera.orthoTop = half; camera.orthoBottom = -half;
      camera.orthoLeft = -half * aspect; camera.orthoRight = half * aspect;
    },
    async dispose() {
      setPixelArtTextures(engine, scene, false);
      detachOutlines();
      view.dispose();
      graph.dispose();
      await graph.whenReleased();
      scene.dispose();
      engine.dispose();
      canvas.remove();
    },
  };
}

/** The picture's game pixels from a backbuffer: the output pixel at each one's centre, top row first. */
function gamePixels(backbuffer: Uint8Array, width: number, height: number, pixel: number): Uint8Array {
  const across = Math.ceil(width / pixel), down = Math.ceil(height / pixel);
  const out = new Uint8Array(across * down * 3);
  for (let row = 0; row < down; row++) for (let column = 0; column < across; column++) {
    const x = Math.min(width - 1, column * pixel + (pixel >> 1)), fromTop = Math.min(height - 1, row * pixel + (pixel >> 1));
    const source = ((height - 1 - fromTop) * width + x) * 4, target = (row * across + column) * 3;
    out[target] = backbuffer[source]!; out[target + 1] = backbuffer[source + 1]!; out[target + 2] = backbuffer[source + 2]!;
  }
  return out;
}

/** Whether a backbuffer pixel is the magenta a measurement cleared to, which nothing it draws is. */
const isBackdrop = (backbuffer: Uint8Array, at: number) => backbuffer[at]! > 215 && backbuffer[at + 1]! < 40 && backbuffer[at + 2]! > 215;

const differs = (a: Uint8Array, b: Uint8Array, at: number, by: number) =>
  Math.abs(a[at]! - b[at]!) > by || Math.abs(a[at + 1]! - b[at + 1]!) > by || Math.abs(a[at + 2]! - b[at + 2]!) > by;

function move(camera: FreeCamera, motion: PixelArtProofMotion, step: number): void {
  if (motion === "pan") camera.position.x = NEAR.position.x + step * 1.2;
  else if (motion === "dolly") camera.position.z = NEAR.position.z + step * 2;
  else {
    // Around the fence, a twentieth of a degree a frame.
    const pivot = new Vector3(0, 100, 500), angle = step * (Math.PI / 180) * 0.05, offset = NEAR.position.subtract(pivot);
    camera.position.set(pivot.x + offset.x * Math.cos(angle) - offset.z * Math.sin(angle), NEAR.position.y, pivot.z + offset.x * Math.sin(angle) + offset.z * Math.cos(angle));
  }
  camera.setTarget(NEAR.target);
}

export interface PixelArtShimmerRequest {
  look: PixelArtResolveMode;
  motion: PixelArtProofMotion;
  samples: number;
  filter: "nearest" | "linear";
  frames: number;
  /** Other constants for the resolve than the shipped ones, to compare. */
  tuning?: Partial<PixelArtResolveTuning>;
  /** One way to read mip levels for every texture instead of each texture's own, to compare. */
  levels?: PixelArtLevelFilter;
  /** False leaves nearest-sampled textures without the mip levels the mode gives them. */
  mips?: boolean;
  /** Through an orthographic lens instead of the perspective one. */
  orthographic?: boolean;
}

/**
 * A camera moving by less than a game pixel a frame. A game pixel flickers when it changes visibly (by more than 12 of
 * 255 in a channel) and is back at its earlier color within three frames; both counts are per thousand pixel frames.
 */
export async function runPixelArtShimmer(request: PixelArtShimmerRequest) {
  const width = 640, height = 360, rows = 90;
  const held = await stage(width, height, request.filter);
  try {
    setPixelArtResolveTuning(request.tuning ?? null);
    setPixelArtLevelFilter(request.levels ?? null);
    if (request.orthographic) held.orthographic();
    held.look(request.look, { samples: request.samples, height: rows, mips: request.mips });
    const pixel = pixelArtGrid({ width, height }, rows, request.samples).pixel;
    move(held.camera, request.motion, 0);
    for (let warm = 0; warm < 4; warm++) await held.frame();
    const frames: Uint8Array[] = [];
    for (let step = 0; step < request.frames; step++) {
      move(held.camera, request.motion, step);
      frames.push(gamePixels(await held.frame(), width, height, pixel));
    }
    const pixels = frames[0]!.length / 3;
    let changes = 0, flickers = 0;
    for (let index = 1; index < frames.length; index++) for (let at = 0; at < pixels * 3; at += 3) {
      if (!differs(frames[index]!, frames[index - 1]!, at, 12)) continue;
      changes++;
      for (let later = index + 1; later <= index + 3 && later < frames.length; later++) {
        if (!differs(frames[later]!, frames[index - 1]!, at, 6)) { flickers++; break; }
      }
    }
    const pixelFrames = pixels * (frames.length - 1);
    return { ...request, pixels, changesPerThousand: changes / pixelFrames * 1000, flickersPerThousand: flickers / pixelFrames * 1000 };
  } finally {
    setPixelArtResolveTuning(null);
    setPixelArtLevelFilter(null);
    await held.dispose();
  }
}

/**
 * Where the picture's colors come from. Every sample of every block is read through the same pipeline (one resolve per
 * sample that copies it), so a drawn game pixel can be held against the samples it was chosen from:
 * - `outside`: game pixels with a channel outside its block's range by more than 2 of 255. A mean of samples lies
 *   within it; a remembered color that is no longer there does not.
 * - `ofASample`: the share of game pixels within 2 of 255 of one of their samples, which is what a hard pixel is.
 * Both right after a cut from another view, when the memory holds that view's picture, and once the view has settled.
 * `settledAfter` is the frame from which an unchanged view repeats its picture exactly, `repeats` whether every later
 * frame is that picture. `pictureMean` and `plainMean` are the mean color of the settled picture and of the same view
 * without Pixel Art (0 to 255 a channel): the picture is that view's colors, on the whole.
 */
export async function runPixelArtColors(request: { samples: number; filter: "nearest" | "linear"; orthographic?: boolean; levels?: PixelArtLevelFilter }) {
  const width = 640, height = 360, rows = 90;
  const held = await stage(width, height, request.filter);
  try {
    setPixelArtLevelFilter(request.levels ?? null);
    if (request.orthographic) held.orthographic();
    const { pixel } = pixelArtGrid({ width, height }, rows, request.samples);
    const picture = async () => gamePixels(await held.frame(), width, height, pixel);
    const pose = (view: typeof NEAR) => { held.camera.position.copyFrom(view.position); held.camera.setTarget(view.target); };
    // The block's samples, at the view the cut goes to.
    pose(NEAR);
    const count = request.samples * request.samples;
    const samples: Uint8Array[] = [];
    for (let index = 0; index < count; index++) {
      held.look(`sample${index}` as PixelArtResolveMode, { samples: request.samples, height: rows });
      await held.frame();
      samples.push(await picture());
    }
    const judge = (drawn: Uint8Array) => {
      let outside = 0, ofASample = 0;
      const pixels = drawn.length / 3;
      for (let at = 0; at < drawn.length; at += 3) {
        let within = true, same = false;
        for (let channel = 0; channel < 3; channel++) {
          let low = 255, high = 0;
          for (const sample of samples) { low = Math.min(low, sample[at + channel]!); high = Math.max(high, sample[at + channel]!); }
          if (drawn[at + channel]! < low - 2 || drawn[at + channel]! > high + 2) within = false;
        }
        for (const sample of samples) if (!differs(drawn, sample, at, 2)) { same = true; break; }
        if (!within) outside++;
        if (same) ofASample++;
      }
      return { outside, ofASample: ofASample / pixels };
    };
    // Another view fills the memory; then the cut.
    held.look("final", { samples: request.samples, height: rows });
    pose(FAR);
    for (let frame = 0; frame < 4; frame++) await held.frame();
    pose(NEAR);
    const afterCut = await picture();
    const later: Uint8Array[] = [];
    for (let frame = 0; frame < 12; frame++) later.push(await picture());
    const last = later.at(-1)!;
    const same = (a: Uint8Array, b: Uint8Array) => a.every((value, index) => value === b[index]);
    const settledAfter = later.findIndex((frame) => same(frame, last)) + 1;
    held.look("average", { samples: request.samples, height: rows });
    await held.frame();
    const average = await picture();
    const mean = (colors: Uint8Array, stride: number) => {
      const sum = [0, 0, 0];
      for (let at = 0; at < colors.length; at += stride) for (let channel = 0; channel < 3; channel++) sum[channel]! += colors[at + channel]!;
      return sum.map((value) => value / (colors.length / stride));
    };
    held.look("off");
    await held.frame();
    const plainMean = mean(await held.frame(), 4);
    return {
      ...request, pixels: last.length / 3, pictureMean: mean(last, 3), plainMean,
      afterCut: judge(afterCut), settled: judge(last), average: judge(average),
      settledAfter, repeats: later.slice(settledAfter - 1).every((frame) => same(frame, last)),
      changedByMemory: afterCut.reduce((sum, _value, index) => index % 3 === 0 && differs(afterCut, last, index, 2) ? sum + 1 : sum, 0),
    };
  } finally {
    setPixelArtLevelFilter(null);
    await held.dispose();
  }
}

/**
 * An output its game pixel does not divide: 641 x 361 at 8 output pixels a game pixel is 81 x 46 game pixels, 648 x 368
 * output pixels of picture. Five white spheres stand where the game's own projection, as it reads it between frames,
 * puts them, through a perspective lens or an orthographic one: the centre and near each corner. Returns, for each, how far the middle of the sphere the picture shows
 * lies from the middle of the sphere the same view shows without Pixel Art, in output pixels (`errors`), and how far
 * that one lies from where the projection aimed it (`plainErrors`); whether the picture's first game pixel fills
 * the output's top left corner whole; and how much of the output's last column and last row a shape that lies wholly
 * in the picture's cut-off column and row covers, without Pixel Art and with it (`lastColumn`, `lastRow`).
 */
export async function runPixelArtPlacement(request: { orthographic?: boolean } = {}) {
  const width = 641, height = 361, rows = 48;
  const held = await stage(width, height, "nearest");
  try {
    if (request.orthographic) held.orthographic();
    held.look("final", { samples: 4, height: rows });
    const grid = pixelArtGrid({ width, height }, rows, 4);
    for (const mesh of held.scene.meshes) mesh.setEnabled(false);
    // A color no part of a sphere has, its unlit side included: what is not it is the sphere.
    held.scene.clearColor = new Color4(1, 0, 1, 1);
    const camera = held.camera;
    const projection = () => camera.getViewMatrix().multiply(camera.getProjectionMatrix(true));
    const inverse = Matrix.Invert(projection());
    // Where each sphere should show, in output pixels from the top left. The last reaches the output's bottom edge,
    // 7 output pixels short of where the picture ends.
    const wanted = [[320.5, 180.5], [60, 50], [590, 50], [60, 320], [596, 326]] as const;
    /** The middle of the sphere the frame shows, in output pixels from the top left. */
    const middle = async () => {
      for (let frame = 0; frame < 3; frame++) await held.frame();
      const backbuffer = await held.frame();
      let sumX = 0, sumY = 0, count = 0;
      for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
        if (isBackdrop(backbuffer, (row * width + column) * 4)) continue;
        sumX += column + 0.5; sumY += height - row - 0.5; count++;
      }
      return count ? [sumX / count, sumY / count] as const : [Number.NaN, Number.NaN] as const;
    };
    /** The point 12 m in front of the camera that its own projection puts at an output pixel, through either lens. */
    const forward = camera.getTarget().subtract(camera.position).normalize();
    const aimed = (x: number, y: number) => {
      const at = (depth: number) => Vector3.TransformCoordinates(new Vector3(x / width * 2 - 1, 1 - y / height * 2, depth), inverse);
      const along = (point: Vector3) => Vector3.Dot(point.subtract(camera.position), forward);
      const near = at(0.25), far = at(0.75);
      return Vector3.Lerp(near, far, (1200 - along(near)) / (along(far) - along(near)));
    };
    const errors: number[] = [], plainErrors: number[] = [];
    for (const [x, y] of wanted) {
      const ball = MeshBuilder.CreateSphere("marker", { diameter: 200, segments: 24 }, held.scene);
      ball.position = aimed(x, y);
      ball.material = held.outlined.at(-1)!.material;
      // The same view without Pixel Art is where the game's projection puts the sphere, cut by the same output edge.
      held.look("off");
      const plain = await middle();
      held.look("final", { samples: 4, height: rows });
      const art = await middle();
      plainErrors.push(Math.hypot(plain[0] - x, plain[1] - y));
      errors.push(Math.hypot(art[0] - plain[0], art[1] - plain[1]));
      ball.dispose();
    }
    // Shapes that lie wholly in the picture's last column and last row, which the output cuts off after one of their
    // eight output pixels, and reach past the output's edge: the one pixel shows them, as it does without Pixel Art,
    // and the game pixel before stays the backdrop's.
    const sliver = async (corners: ReadonlyArray<readonly [number, number]>) => {
      const quad = new Mesh("sliver", held.scene);
      const points = corners.map(([x, y]) => aimed(x, y));
      const data = new VertexData();
      // Both faces, each with its own vertices and normal.
      data.positions = [...points, ...points].flatMap((point) => [point.x, point.y, point.z]);
      data.indices = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6];
      data.normals = [];
      VertexData.ComputeNormals(data.positions, data.indices, data.normals);
      data.applyToMesh(quad);
      quad.material = held.outlined.at(-1)!.material;
      const shown = async (look: PixelArtProofLook) => {
        held.look(look, { samples: 4, height: rows });
        for (let frame = 0; frame < 3; frame++) await held.frame();
        return held.frame();
      };
      const plain = await shown("off"), art = await shown("final");
      quad.dispose();
      return { plain, art };
    };
    /** The share of output pixels from (x0, y0) to (x1, y1), counted from the top left, that are not the backdrop. */
    const covered = (backbuffer: Uint8Array, x0: number, y0: number, x1: number, y1: number) => {
      let count = 0, drawn = 0;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        count++;
        if (!isBackdrop(backbuffer, ((height - 1 - y) * width + x) * 4)) drawn++;
      }
      return drawn / count;
    };
    const atRight = await sliver([[640.2, 260], [660, 260], [660, 100], [640.2, 100]]);
    const atBottom = await sliver([[200, 380], [400, 380], [400, 360.2], [200, 360.2]]);
    const lastColumn = {
      plain: covered(atRight.plain, 640, 108, 640, 252), picture: covered(atRight.art, 640, 108, 640, 252),
      before: covered(atRight.art, 632, 108, 639, 252),
    };
    const lastRow = {
      plain: covered(atBottom.plain, 208, 360, 392, 360), picture: covered(atBottom.art, 208, 360, 392, 360),
      before: covered(atBottom.art, 208, 352, 392, 359),
    };
    held.look("final", { samples: 4, height: rows });
    // A sphere over the top left corner: its first game pixel is one flat block of the grid's size.
    const corner = MeshBuilder.CreateSphere("corner", { diameter: 400, segments: 16 }, held.scene);
    corner.position = aimed(0, 0);
    corner.material = held.outlined.at(-1)!.material;
    for (let frame = 0; frame < 3; frame++) await held.frame();
    const backbuffer = await held.frame();
    const at = (column: number, fromTop: number) => { const index = ((height - 1 - fromTop) * width + column) * 4; return [backbuffer[index]!, backbuffer[index + 1]!, backbuffer[index + 2]!].join(","); };
    // The corner sphere is there: the block is its color, not the backdrop's.
    const cornerShown = !isBackdrop(backbuffer, (height - 1) * width * 4);
    let firstBlockFlat = true;
    for (let y = 0; y < grid.pixel; y++) for (let x = 0; x < grid.pixel; x++) if (at(x, y) !== at(0, 0)) firstBlockFlat = false;
    // Every block of the picture is one color, the last column and row included, which show in part.
    let blocksFlat = true;
    for (let row = 0; row < height; row++) for (let column = 0; column < width; column++)
      if (at(column, row) !== at(Math.floor(column / grid.pixel) * grid.pixel, Math.floor(row / grid.pixel) * grid.pixel)) blocksFlat = false;
    return { ...request, grid, output: { width, height }, errors, plainErrors, cornerShown, firstBlockFlat, blocksFlat, lastColumn, lastRow };
  } finally {
    await held.dispose();
  }
}

/**
 * Cut-out textures at two distances: the share of the view the cut-out cards cover, without Pixel Art (`plain`), as
 * Pixel Art draws them (`picture`), and as it would with the mip levels a plain mean gives (`fromOneSample`: none, one
 * sample a game pixel, which is what a texture without levels shows). A cut-out whose levels were plain means is
 * clipped whole from a distance, and its share falls to nothing. `distances` measures as many more, the camera that far
 * from the first card (centimetres), without `fromOneSample`.
 */
export async function runPixelArtCutouts(request: { levels?: PixelArtLevelFilter; distances?: readonly number[] } = {}) {
  const width = 640, height = 360, rows = 90;
  const held = await stage(width, height, "nearest");
  try {
    setPixelArtLevelFilter(request.levels ?? null);
    for (const mesh of held.scene.meshes) mesh.setEnabled(mesh.name.startsWith("card "));
    held.scene.clearColor = new Color4(1, 0, 1, 1);
    const share = async () => {
      for (let frame = 0; frame < 3; frame++) await held.frame();
      const backbuffer = await held.frame();
      let covered = 0;
      for (let at = 0; at < backbuffer.length; at += 4) if (!isBackdrop(backbuffer, at)) covered++;
      return covered / (width * height);
    };
    const measure = async (position: Vector3) => {
      held.camera.position.copyFrom(position);
      held.camera.setTarget(NEAR.target);
      held.look("off");
      const plain = await share();
      held.look("oneSample", { samples: 4, height: rows, mips: false });
      const fromOneSample = await share();
      held.look("final", { samples: 4, height: rows });
      return { plain, fromOneSample, picture: await share() };
    };
    const near = await measure(NEAR.position), far = await measure(new Vector3(0, 170, -2600));
    const sweep = [];
    for (const distance of request.distances ?? []) {
      const { plain, picture } = await measure(new Vector3(0, 170, 500 - distance));
      sweep.push({ distance, plain, picture });
    }
    return { near, far, sweep };
  } finally {
    setPixelArtLevelFilter(null);
    await held.dispose();
  }
}

/**
 * Which mip levels the picture shows: how many game pixels of it differ from the same picture with every texture's
 * levels snapped (`snap`) and blended (`blend`), of the scene without its cut-out cards (`opaque`), of the cards alone
 * (`cutouts`), and of the ground beside a Sprite of the same image (`shared`) and once that Sprite is gone (`alone`). Drawn without the resolve's memory, so no picture depends on the one before it.
 */
export async function runPixelArtLevelRule() {
  const width = 640, height = 360, rows = 90;
  const held = await stage(width, height, "nearest");
  try {
    held.look("voteOnly", { samples: 4, height: rows });
    const { pixel } = pixelArtGrid({ width, height }, rows, 4);
    const picture = async (levels: PixelArtLevelFilter | null) => {
      setPixelArtLevelFilter(levels);
      for (let frame = 0; frame < 3; frame++) await held.draw();
      return gamePixels(await held.frame(), width, height, pixel);
    };
    const measure = async (shown: (mesh: AbstractMesh) => boolean) => {
      for (const mesh of held.scene.meshes) mesh.setEnabled(shown(mesh));
      const own = await picture(null), snapped = await picture("snap"), blended = await picture("blend");
      const count = (other: Uint8Array) => {
        let different = 0;
        for (let at = 0; at < own.length; at += 3) if (differs(own, other, at, 0)) different++;
        return different;
      };
      return { pixels: own.length / 3, snap: count(snapped), blend: count(blended) };
    };
    const card = (mesh: AbstractMesh) => mesh.name.startsWith("card ");
    const opaque = await measure((mesh) => !card(mesh)), cutouts = await measure(card);
    const sprite = MeshBuilder.CreatePlane("sprite", { size: 200 }, held.scene);
    sprite.position.set(-100, 100, 300);
    applyAlbedoTexture(sprite, held.scene, "ground", { resourceCache: resourceCacheForEngine(held.engine), textureBytes: await textures() });
    await ownedVisualTexturePreparation(sprite);
    const shared = await measure((mesh) => mesh === sprite || mesh.name === "ground");
    sprite.dispose();
    const alone = await measure((mesh) => mesh.name === "ground");
    return { opaque, cutouts, shared, alone };
  } finally {
    setPixelArtLevelFilter(null);
    await held.dispose();
  }
}

/**
 * What the mode adds to a frame: the graph's tasks, the bytes of render targets it reserves, and the milliseconds a
 * frame takes with the GPU's work finished inside it (`gl.finish`), on and off and with outlines, at one output size.
 * Milliseconds mean the device they were measured on, which software rendering is not.
 */
export async function runPixelArtCost(request: { width: number; height: number; rows: number; samples: number; frames: number; levels?: PixelArtLevelFilter }) {
  const held = await stage(request.width, request.height, "nearest");
  try {
    setPixelArtLevelFilter(request.levels ?? null);
    const gl = (held.engine as unknown as { _gl: WebGL2RenderingContext })._gl;
    const measure = async (look: PixelArtProofLook, outlines: boolean) => {
      held.look(look, { samples: request.samples, height: request.rows, pixelArt: { outlinesEnabled: outlines } });
      for (let warm = 0; warm < 6; warm++) await held.frame();
      const times: number[] = [];
      for (let index = 0; index < request.frames; index++) {
        gl.finish();
        const start = performance.now();
        await held.graph.prepare(held.camera);
        held.engine.beginFrame();
        try { held.graph.render(held.camera, false); } finally { held.engine.endFrame(); }
        gl.finish();
        times.push(performance.now() - start);
      }
      times.sort((a, b) => a - b);
      const reserved = managedRenderReservations(held.engine);
      return {
        tasks: held.graph.taskNames(),
        // Every render target the view reserves, and of those its post-process ones: Pixel Art's own game-sized
        // targets, and with outlines their masks.
        targetBytes: reserved.resourceBytes, pixelArtBytes: reserved.categoryBytes.postprocess,
        shaders: Object.keys(ShaderStore.ShadersStore).filter((name) => name.startsWith("hapticPixelArt")),
        medianMs: times[times.length >> 1]!,
      };
    };
    const off = await measure("off", false);
    const on = await measure("final", false);
    const outlined = await measure("final", true);
    const grid = pixelArtGrid({ width: request.width, height: request.height }, request.rows, request.samples, { width: request.width, height: request.height });
    return { ...request, grid, renderer: gl.getParameter(gl.RENDERER) as string, off, on, outlined };
  } finally {
    setPixelArtLevelFilter(null);
    await held.dispose();
  }
}

/** One view as a PNG data URL: near or far, without the mode, with one sample a game pixel, final, or final with outlines. */
export async function runPixelArtPicture(request: {
  view: "near" | "far"; look: "off" | "oneSample" | "final" | "outlined"; width: number; height: number; rows: number;
  samples?: number; mode?: RenderMode; filter?: "nearest" | "linear"; mips?: boolean; orthographic?: boolean; levels?: PixelArtLevelFilter;
}): Promise<string> {
  const held = await stage(request.width, request.height, request.filter ?? "nearest");
  try {
    setPixelArtLevelFilter(request.levels ?? null);
    if (request.orthographic) held.orthographic();
    const view = request.view === "near" ? NEAR : FAR;
    held.camera.position.copyFrom(view.position);
    held.camera.setTarget(view.target);
    held.look(request.look === "outlined" ? "final" : request.look, {
      samples: request.samples ?? 4, height: request.rows, mode: request.mode, mips: request.mips,
      pixelArt: { outlinesEnabled: request.look === "outlined", outlineColor: [0.08, 0.06, 0.1], outlineWidth: 1 },
    });
    for (let frame = 0; frame < 8; frame++) await held.frame();
    return held.canvas.toDataURL("image/png");
  } finally {
    setPixelArtLevelFilter(null);
    await held.dispose();
  }
}

/**
 * A wall standing on the ground, outlined one game pixel wide in a color nothing else has. For each of its straight
 * edges, the share of the game pixel columns the edge crosses that carry the line within a game pixel of it, and how
 * often the line starts or stops along it (`breaks`): the foot, where the wall meets the ground it stands on at one
 * depth, and the top, which stands against what lies far behind. Then the top edge with a distance fade that ends
 * before the wall (`fadedOut`), begins beyond it (`fadeBeyond`) and cuts it in two (`fadeAcross`), which reads each
 * line's distance from the camera out of the depth buffer: through either lens, with the depth buffer reversed or not.
 */
export async function runPixelArtOutlineEdges(request: { orthographic?: boolean; reverseDepth?: boolean; style?: PixelArtSettings["style"] } = {}) {
  const width = 640, height = 360, rows = 90;
  const held = await stage(width, height, "nearest");
  try {
    const gl = (held.engine as unknown as { _gl: WebGL2RenderingContext })._gl;
    if (request.reverseDepth) held.engine.useReverseDepthBuffer = true;
    if (request.orthographic) held.orthographic();
    const wall = held.scene.getMeshByName("wall")!;
    for (const mesh of held.scene.meshes) mesh.setEnabled(mesh === wall || mesh.name === "ground");
    const { pixel } = pixelArtGrid({ width, height }, rows, 4);
    const projection = held.camera.getViewMatrix(true).multiply(held.camera.getProjectionMatrix(true));
    const world = wall.computeWorldMatrix(true);
    /** A point of the wall, in its own centimetres from its middle, as output pixels from the top left. */
    const onScreen = (x: number, y: number) => {
      const point = Vector3.TransformCoordinates(Vector3.TransformCoordinates(new Vector3(x, y, 0), world), projection);
      return [(point.x + 1) / 2 * width, (1 - point.y) / 2 * height] as const;
    };
    const along = (backbuffer: Uint8Array, y: number) => {
      const [x0, y0] = onScreen(-450, y), [x1, y1] = onScreen(450, y);
      const marks: boolean[] = [];
      // Two game pixels in from each end, where the wall's upright edges carry the line.
      for (let column = Math.ceil(Math.min(x0, x1) / pixel) + 2; column <= Math.floor(Math.max(x0, x1) / pixel) - 3; column++) {
        const x = (column + 0.5) * pixel;
        if (x < 0 || x >= width) continue;
        const edge = Math.floor((y0 + (x - x0) / (x1 - x0) * (y1 - y0)) / pixel);
        let found = false;
        for (let row = edge - 1; row <= edge + 1 && !found; row++) {
          const fromTop = row * pixel + (pixel >> 1);
          if (fromTop >= 0 && fromTop < height) found = isBackdrop(backbuffer, ((height - 1 - fromTop) * width + Math.floor(x)) * 4);
        }
        marks.push(found);
      }
      return {
        columns: marks.length, share: marks.filter(Boolean).length / Math.max(1, marks.length),
        breaks: marks.reduce((count, mark, index) => count + (index > 0 && mark !== marks[index - 1] ? 1 : 0), 0),
      };
    };
    const picture = async (fade?: { start: number; end: number }) => {
      held.look("final", { samples: 4, height: rows, pixelArt: {
        style: request.style ?? "screen", outlinesEnabled: true, outlineColor: [1, 0, 1], outlineWidth: 1, outlineSurfaceTint: 0,
        ...(fade ? { outlineDistanceFadeEnabled: true, outlineFadeStart: fade.start, outlineFadeEnd: fade.end } : {}),
      } });
      for (let frame = 0; frame < 4; frame++) await held.frame();
      return held.frame();
    };
    const whole = await picture();
    const result = {
      ...request, foot: along(whole, -150), top: along(whole, 150),
      fadeBeyond: along(await picture({ start: 5000, end: 10000 }), 150),
      fadedOut: along(await picture({ start: 200, end: 400 }), 150),
      // The wall's ends lie nearer and farther than this.
      fadeAcross: along(await picture({ start: 1650, end: 1651 }), 150),
      picture: held.canvas.toDataURL("image/png"),
      glError: gl.getError(),
    };
    return result;
  } finally {
    await held.dispose();
  }
}

/**
 * What giving textures their mip levels costs when a game turns Pixel Art on in the middle of Play: `count` textures
 * of `size` texels a side that loaded without levels, every other one a cut-out, on a view that draws. `switchMs` is
 * the call that turns the mode on (the first frame's ration), `frames` how many frames the rest took and
 * `longestFrameMs` the longest of them, drawing included. Then every texture is checked: each level can be attached
 * and read, the second holds the texture's color, and the context raised no error.
 */
export async function runPixelArtTextureLevels(request: { size: number; count: number; levels?: PixelArtLevelFilter }) {
  const held = await stage(320, 180, "nearest");
  try {
    setPixelArtLevelFilter(request.levels ?? null);
    const gl = (held.engine as unknown as { _gl: WebGL2RenderingContext })._gl;
    // The scene's own textures take their levels first, and keep them: what is counted below is the new textures'.
    held.look("final");
    for (let frame = 0; frame < 3; frame++) await held.draw();
    held.look("off");
    for (let frame = 0; frame < 3; frame++) await held.draw();
    const cache = resourceCacheForEngine(held.engine);
    const { size, count } = request;
    const leases = [];
    for (let index = 0; index < count; index++) {
      const texels = new Uint8Array(size * size * 4);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        // Cells of two colors; a cut-out's every fourth cell is empty.
        const cell = (x >> 3) + (y >> 3), at = (y * size + x) * 4;
        texels[at] = cell % 2 ? 200 : 120; texels[at + 1] = 90; texels[at + 2] = 60;
        texels[at + 3] = index % 2 === 0 && cell % 4 === 0 ? 0 : 255;
      }
      const lease = acquireMaterialTexture(cache, `levels ${index}`, held.engine, packRawRgbaTexture(size, size, texels),
        { noMipmap: true, samplingMode: Texture.NEAREST_SAMPLINGMODE })!;
      await lease.ready;
      leases.push(lease);
    }
    await held.draw();
    while (gl.getError() !== gl.NO_ERROR) { /* errors of before are not this measurement's */ }
    const before = pixelArtTextureLevelStats(held.engine);
    let start = performance.now();
    setPixelArtTextures(held.engine, held.scene, true);
    gl.finish();
    const switchMs = performance.now() - start;
    const frames: number[] = [];
    while (pixelArtTextureLevelStats(held.engine).waiting > 0 && frames.length < 2000) {
      start = performance.now();
      await held.draw();
      gl.finish();
      frames.push(performance.now() - start);
    }
    // A frame of the same view with nothing to give, to hold the others against.
    start = performance.now();
    await held.draw();
    gl.finish();
    const plainFrameMs = performance.now() - start;
    const after = pixelArtTextureLevelStats(held.engine);
    const glError = gl.getError();
    const levels = Math.floor(Math.log2(size)) + 1;
    const checks = leases.map((lease) => {
      const internal = lease.resource.getInternalTexture()!;
      const native = internal._hardwareTexture!.underlyingResource as WebGLTexture;
      const framebuffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
      let complete = 0;
      const texel = new Uint8Array(4);
      let second: number[] = [];
      for (let level = 1; level < levels; level++) {
        gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, native, level);
        if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) continue;
        complete++;
        if (level === 1) {
          // A texel of a cell that is not empty in any texture.
          gl.readPixels(Math.min((size >> 1) - 1, 4), 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, texel);
          second = [...texel];
        }
      }
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, (held.engine as unknown as { _currentFramebuffer: WebGLFramebuffer | null })._currentFramebuffer ?? null);
      gl.deleteFramebuffer(framebuffer);
      // The view that drew meanwhile draws no picture (the mode is on for the textures alone here), so each texture
      // has its levels and still holds the plain filter.
      return { complete, second, levels: internal.useMipMaps, plain: lease.resource.samplingMode === Texture.NEAREST_SAMPLINGMODE };
    });
    // And with the picture's filter set, what each texture's own sampler state says (its GL minification filter).
    setPixelArtTextureFilter(held.engine, true);
    const minFilters = [...new Set(leases.map((lease) => {
      const bound = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
      gl.bindTexture(gl.TEXTURE_2D, lease.resource.getInternalTexture()!._hardwareTexture!.underlyingResource as WebGLTexture);
      const filter = gl.getTexParameter(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER) as number;
      gl.bindTexture(gl.TEXTURE_2D, bound);
      return filter === gl.NEAREST_MIPMAP_NEAREST ? "snap" : filter === gl.NEAREST_MIPMAP_LINEAR ? "blend" : `other ${filter}`;
    }))];
    setPixelArtTextureFilter(held.engine, false);
    setPixelArtTextures(held.engine, held.scene, false);
    for (const lease of leases) lease.release();
    return {
      ...request, renderer: gl.getParameter(gl.RENDERER) as string, ration: LEVEL_TEXELS_A_FRAME, levels: levels - 1,
      switchMs, frames: frames.length, longestFrameMs: Math.max(0, ...frames), plainFrameMs,
      given: after.textures - before.textures, givingMs: after.ms - before.ms, glError: glError || gl.getError(), minFilters, checks,
    };
  } finally {
    setPixelArtLevelFilter(null);
    await held.dispose();
  }
}

/**
 * A view whose render memory has no room for the picture: the ceiling is lowered to what the view reserves without
 * the mode plus less than the mode's own targets need at 90 rows with outlines. What the view then draws (`refused`),
 * frame after frame, and what it draws once it asks for a picture that fits, 45 rows without outlines (`fits`). For
 * each: the graph's Pixel Art tasks, what the Scene reports as left out, how many blocks of the grid hold more than one
 * color (`mixed`: none in a picture, many in a plain view), and whether four frames in a row are the same picture.
 */
export async function runPixelArtRefused() {
  const width = 640, height = 360;
  const held = await stage(width, height, "nearest");
  try {
    const seen = async (rows: number) => {
      // Past the frames a picture's memory takes to settle.
      for (let frame = 0; frame < 6; frame++) await held.frame();
      const frames = [await held.frame(), await held.frame(), await held.frame(), await held.frame()];
      const { pixel } = pixelArtGrid({ width, height }, rows, 2);
      const backbuffer = frames[3]!;
      let blocks = 0, mixed = 0;
      for (let top = 0; top + pixel <= height; top += pixel) for (let left = 0; left + pixel <= width; left += pixel) {
        blocks++;
        const first = (top * width + left) * 4;
        search: for (let y = 0; y < pixel; y++) for (let x = 0; x < pixel; x++) {
          const at = ((top + y) * width + left + x) * 4;
          if (backbuffer[at] !== backbuffer[first] || backbuffer[at + 1] !== backbuffer[first + 1] || backbuffer[at + 2] !== backbuffer[first + 2]) { mixed++; break search; }
        }
      }
      const leftOut = sceneRenderTargetShortfalls(held.scene);
      return {
        tasks: held.graph.taskNames().filter((name) => /pixel art/i.test(name)), leftOut: leftOut.flatMap(({ features }) => features),
        message: leftOut.length ? describeShortfalls(leftOut) : "", blocks, mixed,
        steady: frames.every((frame) => frame.every((value, index) => value === backbuffer[index])),
        picture: held.canvas.toDataURL("image/png"),
      };
    };
    const outlined = { outlinesEnabled: true, outlineWidth: 1 };
    held.look("final", { samples: 2, height: 90, pixelArt: outlined });
    const drawn = await seen(90);
    held.look("off");
    const plain = await seen(90);
    // The picture, its memory and its outlined copy are 160 x 90 RGBA8 each: 172,800 bytes. 100,000 hold a picture of
    // 80 x 45 and its memory, and not those.
    const before = managedRenderReservations(held.engine);
    limitManagedRenderBytes(held.engine, before.reservedBytes + 100_000);
    held.look("final", { samples: 2, height: 90, pixelArt: outlined });
    const refused = await seen(90);
    held.look("final", { samples: 2, height: 45, pixelArt: { outlinesEnabled: false } });
    const fits = await seen(45);
    return { drawn, plain, refused, fits, reservedWithout: before.reservedBytes, glError: (held.engine as unknown as { _gl: WebGL2RenderingContext })._gl.getError() };
  } finally {
    await held.dispose();
  }
}

/** A turn of the page's timers: what prepares between frames (a capture's view, a shadow map's admission) goes on. */
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 16));

/** How two read-backs of one target differ: the values that do, and the largest step between them. */
function readbackDifference(a: ArrayLike<number>, b: ArrayLike<number>) {
  let values = 0, largest = 0;
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const by = Math.abs((a[index] ?? Number.NaN) - (b[index] ?? Number.NaN));
    if (by !== 0) { values++; largest = Number.isNaN(by) ? Number.POSITIVE_INFINITY : Math.max(largest, by); }
  }
  return { values, largest };
}

/**
 * What a Scene's other views show while its world draws as Pixel Art, held against the same Scene without the mode:
 * a Fast and a High Quality Render Target Capture that look along the ground at a grazing angle, and a Mirror's own
 * target. In their view: textures through a Node Material's texture block (the ground), through a Babylon material's
 * own texture (the `native` strip), a texture sampled without filtering (the `patch` strip, which reads mip levels in
 * the picture) and a sphere with levels of detail. The picture is 90 rows of 4 samples on a 640 x 360 output, so its
 * samples are the plain view's size and a Mirror, which is sized and chooses levels of detail for the view that shows
 * it, has the same target either way; with 2 samples a side the Mirror's target is the smaller one a plain view of
 * that size has (`mirrorAtTwoSamples`). Each difference counts the values that differ between the two read-backs
 * (`values`) of those read (`read`).
 */
export async function runPixelArtOtherViews() {
  const width = 640, height = 360, rows = 90;
  const held = await stage(width, height, "linear", { otherViews: true });
  const captures = new RenderTargetCaptures(held.scene);
  try {
    const gl = (held.engine as unknown as { _gl: WebGL2RenderingContext })._gl;
    const qualities = ["fast", "highQuality"] as const;
    captures.setAssets(
      new Map(qualities.map((quality) => [quality, { mode: "SceneColor" as const, width: 256, height: 256 }])),
      new Map(qualities.map((quality) => [`${quality}Texture`, { renderTargetGuid: quality }])),
    );
    // Low over the ground, looking along it and down a little: the strips and the sphere run to its horizon. It
    // stands past the Mirror, which it must not film: a Mirror follows the view's size, and so would its picture.
    const lens = new Mesh("Lens", held.scene);
    lens.position.set(150, 140, 400);
    lens.rotationQuaternion = Quaternion.FromEulerAngles(0.3, 0, 0);
    for (const [index, quality] of qualities.entries()) {
      captures.configure(quality, {
        ...createDefaultRenderTargetCaptureProperties(), renderTargetGuid: quality, quality, enabled: true, fieldOfView: 60, nearClip: 10, farClip: 60_000,
      }, () => lens);
      // A screen in the main view shows each capture, so it is drawn every frame; the lens looks under them.
      const screen = MeshBuilder.CreatePlane(`${quality} screen`, { size: 200 }, held.scene);
      screen.position.set(index ? -450 : -700, 900, 1500);
      setUnlitMaterial(screen, { textured: true, backFaceCulling: true, fog: false, role: "world" },
        { texture: captures.acquireTexture(`${quality}Texture`)!.resource, color: [1, 1, 1], alpha: 1, cutoff: 0, blend: false, textureAlpha: false, twoSided: false });
    }
    // Behind the lens, facing the camera: it reflects the ground and the strips behind and beside the camera.
    const glass = createMirrorSurfaceMesh(held.scene, "glass", parseMirrorProperties({ width: 500, height: 300 }));
    glass.position.set(-250, 170, 250);
    const dense = held.scene.getMeshByName("dense")!;
    const read = async (look: PixelArtProofLook, samples: number, style: PixelArtSettings["style"] = "screen") => {
      held.look(look, { samples, height: rows, pixelArt: { style } });
      const deadline = performance.now() + 60_000;
      for (let settled = 0; settled < 8;) {
        redrawMirrorReflections();
        await held.draw();
        // A capture's own view prepares between frames, on the page's timers.
        await pause();
        settled = captures.diagnostics().every((entry) => entry.published) && (mirrorDiagnostics(held.scene)?.draws ?? 0) > 1 ? settled + 1 : 0;
        if (performance.now() > deadline) throw new Error(`The other views did not settle: ${JSON.stringify({ captures: captures.diagnostics(), mirrors: mirrorDiagnostics(held.scene) })}`);
      }
      // The Mirror's own target is no texture of the Scene (it would probe every Material again): the Engine holds it
      // under the Mirror's name.
      const reader = held.engine as unknown as {
        getLoadedTexturesCache(): Array<{ label?: string; width: number; height: number }>;
        _readTexturePixels(texture: object, width: number, height: number): Promise<ArrayBufferView>;
      };
      const mirror = reader.getLoadedTexturesCache().find((texture) => texture.label === "mirror:glass");
      if (!mirror) throw new Error(`The Mirror has no target among ${JSON.stringify(reader.getLoadedTexturesCache().map((texture) => texture.label).filter(Boolean))}`);
      const pixels = async (texture: { readPixels(): Promise<ArrayBufferView> | null }) => Array.from((await texture.readPixels()) as unknown as ArrayLike<number>);
      const world = await held.frame();
      return {
        captures: await Promise.all(qualities.map((quality) => pixels(captures.acquireTexture(`${quality}Texture`)!.resource))),
        mirror: Array.from((await reader._readTexturePixels(mirror, mirror.width, mirror.height)) as unknown as ArrayLike<number>),
        mirrorSize: { width: mirror.width, height: mirror.height }, world,
        tasks: held.graph.taskNames().filter((name) => /pixel art/i.test(name)), level: peekAutoLodLevel(dense, held.camera),
      };
    };
    const off = await read("off", 4);
    const on = await read("final", 4);
    const two = await read("final", 2);
    const fixed = await read("final", 4, "world");
    // What a capture shows of the strip that reads mip levels in the picture, and of the far ground: not one color.
    const distinct = new Set<number>();
    for (let at = 0; at < off.captures[1]!.length; at += 4) distinct.add(off.captures[1]![at]! * 65536 + off.captures[1]![at + 1]! * 256 + off.captures[1]![at + 2]!);
    return {
      tasks: { off: off.tasks, on: on.tasks },
      captures: qualities.map((quality, index) => ({ quality, read: off.captures[index]!.length, colors: index ? distinct.size : undefined, ...readbackDifference(off.captures[index]!, on.captures[index]!) })),
      capturesAtTwoSamples: qualities.map((quality, index) => ({ quality, ...readbackDifference(off.captures[index]!, two.captures[index]!) })),
      mirror: { size: off.mirrorSize, sizeOn: on.mirrorSize, read: off.mirror.length, ...readbackDifference(off.mirror, on.mirror) },
      mirrorAtTwoSamples: { size: two.mirrorSize },
      fixedToWorld: {
        tasks: fixed.tasks, captures: qualities.map((quality, index) => ({ quality, ...readbackDifference(off.captures[index]!, fixed.captures[index]!) })),
        mirror: readbackDifference(off.mirror, fixed.mirror),
      },
      world: readbackDifference(off.world, on.world),
      levels: { off: off.level, on: on.level, two: two.level },
      glError: gl.getError(),
    };
  } finally {
    captures.dispose();
    await held.dispose();
  }
}

/**
 * Shadows in the picture's cut-off column and row. On an output its game pixel does not divide (641 x 361 at 8), a
 * slab over the whole view shades the ground, which is one flat color. A game pixel of the last column or row is
 * chosen from samples that lie past the output's edge, where a shadow map fitted to the output's own projection may
 * not reach. Returns the mean brightness (0 to 255) of the output's last column and last row over the ground, of the
 * game pixels just inside them, and of the same places without the slab, with the mode and without it.
 */
export async function runPixelArtEdgeShadow(request: { orthographic?: boolean } = {}) {
  const width = 641, height = 361, rows = 48;
  const held = await stage(width, height, "nearest", { shadows: true });
  try {
    if (request.orthographic) {
      // From above and steeply down, so every row of the lens shows ground under the slab.
      held.orthographic();
      held.camera.position.set(0, 700, -600);
      held.camera.setTarget(new Vector3(0, 0, 600));
    }
    const ground = held.scene.getMeshByName("ground")!;
    for (const mesh of held.scene.meshes) mesh.setEnabled(mesh === ground);
    ground.material = held.outlined.at(-1)!.material;
    const slab = MeshBuilder.CreateBox("slab", { width: 12_000, height: 20, depth: 12_000 }, held.scene);
    slab.position.set(0, 900, 1000);
    slab.material = held.outlined.at(-1)!.material;
    const brightness = (backbuffer: Uint8Array, x0: number, y0: number, x1: number, y1: number) => {
      let sum = 0, count = 0;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const at = ((height - 1 - y) * width + x) * 4;
        sum += (backbuffer[at]! + backbuffer[at + 1]! + backbuffer[at + 2]!) / 3;
        count++;
      }
      return sum / count;
    };
    const seen = async (look: PixelArtProofLook, shaded: boolean) => {
      slab.setEnabled(shaded);
      held.look(look, { samples: 4, height: rows });
      // Until the picture stands still: a shadow map is admitted and drawn over a few frames.
      let backbuffer = await held.frame();
      for (let frame = 0, still = 0; frame < 240 && still < 12; frame++) {
        await pause();
        const next = await held.frame();
        still = next.every((value, index) => value === backbuffer[index]) ? still + 1 : 0;
        backbuffer = next;
      }
      return {
        // The output's last column and last row, where they show the ground (its lower half), and the two game pixels
        // before each.
        lastColumn: brightness(backbuffer, 640, 240, 640, 340), beforeColumn: brightness(backbuffer, 624, 240, 639, 340),
        lastRow: brightness(backbuffer, 100, 360, 540, 360), beforeRow: brightness(backbuffer, 100, 344, 540, 359),
      };
    };
    return {
      ...request,
      picture: { shaded: await seen("final", true), lit: await seen("final", false) },
      plain: { shaded: await seen("off", true), lit: await seen("off", false) },
      glError: (held.engine as unknown as { _gl: WebGL2RenderingContext })._gl.getError(),
    };
  } finally {
    await held.dispose();
  }
}

/**
 * What switching the filter of nearest-sampled textures costs the main thread: `count` Material textures sampled
 * without filtering, each with its mip levels, in a view that draws Pixel Art and no capture, Mirror or other view.
 * `stillSwitches` counts the filter changes of 30 frames of that view after its first ones: none, since nothing else
 * draws. `twoSwitchesMs` is the time to put the plain filter back on all of them and set the picture's again, which
 * is what a frame pays where a capture or a Mirror draws, as the mean of `pairs` such pairs (the calls are issued,
 * not waited for).
 */
export async function runPixelArtFilterSwitch(request: { count: number; pairs: number }) {
  const held = await stage(320, 180, "nearest");
  try {
    const gl = (held.engine as unknown as { _gl: WebGL2RenderingContext })._gl;
    const cache = resourceCacheForEngine(held.engine);
    const leases = [];
    for (let index = 0; index < request.count; index++) {
      const texels = new Uint8Array(16 * 16 * 4).fill(255);
      texels[0] = index & 255; texels[1] = index >> 8;
      const lease = acquireMaterialTexture(cache, `filter ${index}`, held.engine, packRawRgbaTexture(16, 16, texels),
        { noMipmap: true, samplingMode: Texture.NEAREST_SAMPLINGMODE })!;
      await lease.ready;
      leases.push(lease);
    }
    held.look("final", { samples: 2, height: 90 });
    for (let frame = 0; frame < 12; frame++) { await held.draw(); await pause(); }
    const levelled = leases.filter((lease) => lease.resource.getInternalTexture()?.useMipMaps).length;
    const before = pixelArtTextureLevelStats(held.engine).filterSwitches;
    for (let frame = 0; frame < 30; frame++) { await held.draw(); await pause(); }
    const stillSwitches = pixelArtTextureLevelStats(held.engine).filterSwitches - before;
    const picture = leases.every((lease) => lease.resource.samplingMode === Texture.NEAREST_NEAREST_MIPLINEAR);
    const time = () => {
      const start = performance.now();
      for (let pair = 0; pair < request.pairs; pair++) {
        setPixelArtTextureFilter(held.engine, false);
        setPixelArtTextureFilter(held.engine, true);
      }
      return (performance.now() - start) / request.pairs;
    };
    time();
    gl.finish();
    const rounds = [time(), time(), time(), time(), time()].sort((a, b) => a - b);
    gl.finish();
    for (const lease of leases) lease.release();
    return {
      ...request, levelled, stillSwitches, pictureBetweenFrames: picture, twoSwitchesMs: rounds[2]!, fastestMs: rounds[0]!, slowestMs: rounds[4]!,
      // The scene's own nearest-sampled textures switch with them.
      others: 3, renderer: gl.getParameter(gl.RENDERER) as string, glError: gl.getError(),
    };
  } finally {
    await held.dispose();
  }
}

/** A stage that draws by itself, frame after frame, for a measurement that reads the Engine's own frames (the frame replay). */
let loop: { stop(): Promise<void> } | null = null;

/**
 * Starts a view that draws every animation frame at `width` by `height`, Pixel Art `rows` tall with `samples` a side
 * (`rows` 0: without the mode) and outlines or not, and names its Scene as the one a measurement reads
 * (`__hapticPlayTest.measuredScene`). `stopPixelArtLoop` ends it.
 */
export async function startPixelArtLoop(request: { width: number; height: number; rows: number; samples: number; outlines: boolean; levels?: PixelArtLevelFilter }) {
  await stopPixelArtLoop();
  setPixelArtLevelFilter(request.levels ?? null);
  const held = await stage(request.width, request.height, "nearest");
  // On the screen at the page's size, whatever its backbuffer's.
  held.canvas.style.width = "640px";
  held.canvas.style.height = "360px";
  if (request.rows > 0) held.look("final", { samples: request.samples, height: request.rows, pixelArt: { outlinesEnabled: request.outlines, outlineWidth: 1 } });
  else held.look("off");
  for (let warm = 0; warm < 6; warm++) await held.draw();
  const host = globalThis as unknown as { __hapticPlayTest?: unknown };
  const before = host.__hapticPlayTest;
  host.__hapticPlayTest = { measuredScene: () => held.scene };
  let running = true;
  const done = (async () => {
    while (running) {
      await held.draw();
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
  })();
  loop = {
    async stop() {
      running = false;
      await done;
      host.__hapticPlayTest = before;
      await held.dispose();
    },
  };
  const reserved = managedRenderReservations(held.engine);
  return {
    ...request, tasks: held.graph.taskNames(), targetBytes: reserved.resourceBytes,
    grid: request.rows > 0 ? pixelArtGrid({ width: request.width, height: request.height }, request.rows, request.samples, { width: request.width, height: request.height }) : null,
    renderer: (held.engine as unknown as { _gl: WebGL2RenderingContext })._gl.getParameter(WebGL2RenderingContext.RENDERER) as string,
  };
}

export async function stopPixelArtLoop(): Promise<void> {
  const running = loop;
  loop = null;
  await running?.stop();
  setPixelArtLevelFilter(null);
}

/** One side of a film: its label, the resolve's constants it changes, and the one way every texture reads its mip levels where not its own. */
export interface PixelArtFilmVersion { label: string; tuning: Partial<PixelArtResolveTuning>; levels?: PixelArtLevelFilter }

/** The same view drawn side by side in different versions, one labelled picture a frame. */
let film: { views: Array<{ held: Stage } & PixelArtFilmVersion>; sheet: HTMLCanvasElement; motion: string } | null = null;
const FILM_LABEL = 40;

/**
 * Starts a film: one view of `width` by `height` for each of `versions`, Pixel Art `rows` tall, with thin rods
 * and wires about half a game pixel wide among the scene.
 */
export async function startPixelArtFilm(request: {
  width: number; height: number; rows: number; samples: number; versions: PixelArtFilmVersion[];
}) {
  await stopPixelArtFilm();
  const views = [];
  for (const version of request.versions) {
    const held = await stage(request.width, request.height, "nearest", { thin: true });
    held.look("final", { samples: request.samples, height: request.rows });
    held.canvas.style.display = "none";
    views.push({ held, ...version });
  }
  const sheet = document.createElement("canvas");
  sheet.width = request.width * views.length;
  sheet.height = request.height + FILM_LABEL;
  film = { views, sheet, motion: "" };
  return {
    width: sheet.width, height: sheet.height, grid: pixelArtGrid({ width: request.width, height: request.height }, request.rows, request.samples),
    renderer: (views[0]!.held.engine as unknown as { _gl: WebGL2RenderingContext })._gl.getParameter(WebGL2RenderingContext.RENDERER) as string,
  };
}

/**
 * Frame `step` of `total` of a camera move that sways once there and back: a pan across the scene, a dolly towards it
 * and an orbit around the fence, each fastest in the middle at about a game pixel a frame and still at its ends.
 * Returns the picture as a PNG data URL.
 */
export async function pixelArtFilmFrame(motion: PixelArtProofMotion, step: number, total: number): Promise<string> {
  if (!film) throw new Error("No film: call startPixelArtFilm first.");
  const sway = Math.sin(step / total * Math.PI * 2);
  const pose = (camera: FreeCamera) => {
    if (motion === "pan") camera.position.set(NEAR.position.x + 320 * sway, NEAR.position.y, NEAR.position.z);
    else if (motion === "dolly") camera.position.set(NEAR.position.x, NEAR.position.y, NEAR.position.z + 380 * sway);
    else {
      const pivot = new Vector3(0, 100, 500), angle = sway * Math.PI / 180 * 14, offset = NEAR.position.subtract(pivot);
      camera.position.set(pivot.x + offset.x * Math.cos(angle) - offset.z * Math.sin(angle), NEAR.position.y, pivot.z + offset.x * Math.sin(angle) + offset.z * Math.cos(angle));
    }
    camera.setTarget(NEAR.target);
  };
  // A cut to another move: each view's memory settles on the first frame's picture before the film goes on.
  const settle = film.motion !== motion ? 12 : 1;
  film.motion = motion;
  const context = film.sheet.getContext("2d")!;
  try {
    for (const [index, view] of film.views.entries()) {
      pose(view.held.camera);
      setPixelArtResolveTuning(view.tuning);
      setPixelArtLevelFilter(view.levels ?? null);
      for (let frame = 0; frame < settle; frame++) await view.held.draw();
      const width = view.held.canvas.width;
      context.fillStyle = "#101014";
      context.fillRect(index * width, 0, width, FILM_LABEL);
      context.fillStyle = "#f2f2f2";
      context.font = "600 20px system-ui, sans-serif";
      context.textBaseline = "middle";
      context.fillText(`${view.label} (${motion})`, index * width + 16, FILM_LABEL / 2);
      context.drawImage(view.held.canvas, index * width, FILM_LABEL);
    }
  } finally {
    setPixelArtResolveTuning(null);
    setPixelArtLevelFilter(null);
  }
  return film.sheet.toDataURL("image/png");
}

export async function stopPixelArtFilm(): Promise<void> {
  const running = film;
  film = null;
  for (const view of running?.views ?? []) await view.held.dispose();
}

export * from "./pixel-art-world-proof";
