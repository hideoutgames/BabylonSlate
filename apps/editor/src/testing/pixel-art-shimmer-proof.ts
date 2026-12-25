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
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { normalizePixelArtSettings, normalizeRenderingQuality, normalizeShadowSettings, pixelArtGrid, type PixelArtSettings, type RenderMode } from "@haptic/core";
import {
  acquireMaterialTexture, applyAuthoredLightProperties, MaterialLibrary, materialTextureSampling, resourceCacheForEngine, setSceneRenderSettings,
  SharedOutlineOwner, type PixelArtResolveMode,
} from "@haptic/render";
import { setPixelArtResolveTuning, setPixelArtTextures, type PixelArtResolveTuning } from "@haptic/render/editor-proofs";
import { managedRenderReservations } from "@haptic/render/managed-render-resources";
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

interface Stage {
  engine: AbstractEngine;
  scene: Scene;
  camera: FreeCamera;
  graph: ForwardSceneFrameGraph;
  canvas: HTMLCanvasElement;
  outlined: Mesh[];
  /** Draws one frame of the current view and returns the backbuffer, bottom row first. */
  frame(): Promise<Uint8Array>;
  /** Applies a look: Pixel Art off, or on with a way of choosing, at a height and sample count. */
  look(look: PixelArtProofLook, options?: { samples?: number; height?: number; mode?: RenderMode; pixelArt?: Partial<PixelArtSettings>; mips?: boolean }): void;
  /** From now on the view is through an orthographic lens 8.4 m tall, as a side-on or top-down game draws. */
  orthographic(): void;
  dispose(): Promise<void>;
}

const NEAR = { position: new Vector3(0, 170, -600), target: new Vector3(0, 100, 600) };
/** High over the ground, looking to the horizon: the fence and the wall are a few game pixels tall. */
const FAR = { position: new Vector3(120, 420, -3200), target: new Vector3(0, 60, 900) };

async function stage(width: number, height: number, filter: "nearest" | "linear"): Promise<Stage> {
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
    mode, pixelArt, shadows: normalizeShadowSettings({ enabled: false }),
    quality: normalizeRenderingQuality({ resolution: { scale: 1, pixelArtSamples: samples }, postprocessing: { antiAliasingQuality: "high" } }),
    antiAliasing: { method: "off" },
  });
  apply(normalizePixelArtSettings({ enabled: true, height: rows }));

  const images = await textures();
  const cache = resourceCacheForEngine(engine);
  const library = new MaterialLibrary({
    acquireTexture: (guid, _scene, sampling) => acquireMaterialTexture(cache, guid, engine, images.get(guid)!, materialTextureSampling(sampling)),
  });
  const textured = async (guid: string, masked = false) => {
    const doc = createDefaultMaterialDocument(guid);
    doc.nodes.push({ id: "sample", type: "texture.sample", properties: { textureGuid: guid, colorSpace: "srgb", ...(filter === "nearest" ? { filter } : {}) }, position: { x: 0, y: 0 } });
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
  const ball = MeshBuilder.CreateSphere("ball", { diameter: 150, segments: 24 }, scene);
  ball.position.set(-40, 75, 180);
  ball.material = await plain("ball", [0.85, 0.55, 0.2]);
  outlined.push(ball);
  const sun = new DirectionalLight("sun", new Vector3(-0.45, -0.8, 0.4), scene);
  applyAuthoredLightProperties(sun, { color: [1, 0.96, 0.9], intensity: 3, castShadows: false, range: 4000, outerAngle: 70, innerAngle: 40 });

  const graph = new ForwardSceneFrameGraph(scene, {});
  const frame = async () => {
    for (let attempt = 0; ; attempt++) {
      if (attempt > 600) throw new Error("The view did not present");
      await graph.prepare(camera);
      engine.beginFrame();
      let rendered: boolean;
      try { rendered = graph.render(camera, false).rendered !== false; } finally { engine.endFrame(); }
      if (rendered) break;
      await new Promise<void>((resolve) => setTimeout(resolve, 8));
    }
    const read = await engine.readPixels(0, 0, engine.getRenderWidth(), engine.getRenderHeight());
    return new Uint8Array(read.buffer, read.byteOffset, read.byteLength);
  };
  const view = SharedOutlineOwner.forScene(scene).createView("proof");
  const detachOutlines = graph.attachSharedOutline(view, () => {});
  return {
    engine, scene, camera, graph, canvas, outlined, frame,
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
export async function runPixelArtColors(request: { samples: number; filter: "nearest" | "linear"; orthographic?: boolean }) {
  const width = 640, height = 360, rows = 90;
  const held = await stage(width, height, request.filter);
  try {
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
    await held.dispose();
  }
}

/**
 * An output its game pixel does not divide: 641 x 361 at 8 output pixels a game pixel is 81 x 46 game pixels, 648 x 368
 * output pixels of picture. Five white spheres stand where the game's own projection, as it reads it between frames,
 * puts them, through a perspective lens or an orthographic one: the centre and near each corner. Returns, for each, how far the middle of the sphere the picture shows
 * lies from the middle of the sphere the same view shows without Pixel Art, in output pixels (`errors`), and how far
 * that one lies from where the projection aimed it (`plainErrors`); and whether the picture's first game pixel fills
 * the output's top left corner whole.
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
    return { ...request, grid, output: { width, height }, errors, plainErrors, cornerShown, firstBlockFlat, blocksFlat };
  } finally {
    await held.dispose();
  }
}

/**
 * Cut-out textures at two distances: the share of the view the cut-out cards cover, without Pixel Art (`plain`), as
 * Pixel Art draws them (`picture`), and as it would with the mip levels a plain mean gives (`fromOneSample`: none, one
 * sample a game pixel, which is what a texture without levels shows). A cut-out whose levels were plain means is
 * clipped whole from a distance, and its share falls to nothing.
 */
export async function runPixelArtCutouts() {
  const width = 640, height = 360, rows = 90;
  const held = await stage(width, height, "nearest");
  try {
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
    return { near: await measure(NEAR.position), far: await measure(new Vector3(0, 170, -2600)) };
  } finally {
    await held.dispose();
  }
}

/**
 * What the mode adds to a frame: the graph's tasks, the bytes of render targets it reserves, and the milliseconds a
 * frame takes with the GPU's work finished inside it (`gl.finish`), on and off and with outlines, at one output size.
 * Milliseconds mean the device they were measured on, which software rendering is not.
 */
export async function runPixelArtCost(request: { width: number; height: number; rows: number; samples: number; frames: number }) {
  const held = await stage(request.width, request.height, "nearest");
  try {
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
    await held.dispose();
  }
}

/** One view as a PNG data URL: near or far, without the mode, with one sample a game pixel, final, or final with outlines. */
export async function runPixelArtPicture(request: {
  view: "near" | "far"; look: "off" | "oneSample" | "final" | "outlined"; width: number; height: number; rows: number;
  samples?: number; mode?: RenderMode; filter?: "nearest" | "linear"; mips?: boolean; orthographic?: boolean;
}): Promise<string> {
  const held = await stage(request.width, request.height, request.filter ?? "nearest");
  try {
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
    await held.dispose();
  }
}
