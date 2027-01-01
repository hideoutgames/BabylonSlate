import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Effect } from "@babylonjs/core/Materials/effect";
import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import { Scene } from "@babylonjs/core/scene";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { createDefaultMaterialDocument, lowerMaterialDocument, type MaterialDocument } from "@haptic/shader-graph";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDrawArea } from "./draw-area";
import { sceneDrawBatcher } from "./draw-batching";
import { beginEngineDrawCallFrame } from "./draw-calls";
import { beginDrawPassFrame, DrawPassFrame, endDrawPassFrame, publishDrawPassFrame, withDrawPass } from "./draw-passes";
import { createSeededRng, OVERLAY_SURFACE_SIZE, TEXT2D_MSDF_DEFAULT_DISTANCE_RANGE } from "@haptic/core";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import {
  copyOverlayBatchStats, countOverlayBatches, emptyOverlayBatchStats, sceneDrawBatchWork, sceneImagePages, setSceneDrawBatching, setSceneImagePages, setSceneTextureMixing,
  verifyRetainedOverlayBatches,
} from "./overlay-draw-batcher";
import { setMeshShadowFlags } from "./instance-pool";
import { meshFileAxes, noteModelFile } from "./mesh-file-axes";
import { managedRenderReservations } from "./managed-render-resources";
import { createBackgroundBlurMesh, setBackgroundBlurSettings } from "./overlay-background-blur";
import { overlayClipPixels, OverlayLayoutRenderer } from "./overlay-layout-render";
import { applyOverlayUnlitMaterial } from "./overlay-texture-quad";
import { applyOverlayVisualStyle } from "./overlay-visual-style";
import { SceneLayerCompositor } from "./scene-layer-compositor";
import { buildSceneLayerHud, SCENE_LAYER_HUD_CANVAS } from "./scene-layer-hud-fixture";
import { createSpriteQuad, setSpriteQuadSize, setSpriteQuadUvs } from "./sprite-quad";
import { setSpriteTint } from "./sprite-tint";
import { compileMaterialPlan } from "./material-compiler";
import { setOverlayHardCutouts } from "./overlay-paint-order";
import { RENDERING_GROUP } from "./sorting";
import { drawBatchDefined, drawBatchTextures, drawnProgram, isDrawBatchMesh } from "./draw-batch-world-block";
import { bindTextMaterialGlyph, textMaterialGlyphBinding, type TextMaterialBinding } from "./text-material-block";
import { noteRenderChange } from "./render-change-journal";
import { markSceneReadinessDirty } from "./scene-readiness-signal";
import { ownedUnlitMaterial, setUnlitMaterial, type UnlitBinding } from "./unlit-material";
import { unlitBinding, updateUnlitBinding } from "./unlit-material-blocks";
import { layerCanvas } from "./scene-layer-canvas-fixtures";

const engines: NullEngine[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const engine of engines.splice(0)) engine.dispose();
});

/**
 * A Play compositor with one Scene Layer, on a NullEngine whose draws count as WebGL2's do (one per draw call). With
 * `webgl2` it also reads texels by index as WebGL2 does, which the layer's shared page of small images needs. With
 * `mixing` a draw may sample several textures (`layerdebug mixtextures on`), which it may not unless asked.
 */
function host(options: { webgl2?: boolean; mixing?: boolean; canvas?: { width: number; height: number } } = {}) {
  const engine = adaptNullEngineFrameGraph(new NullEngine({
    renderWidth: 1280, renderHeight: 720, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1,
  }));
  engines.push(engine);
  if (options.webgl2) Object.defineProperty(engine, "webGLVersion", { get: () => 2 });
  engine.drawElementsType = function (this: NullEngine) { this._reportDrawCall(); };
  engine.drawArraysType = function (this: NullEngine) { this._reportDrawCall(); };
  const compositor = new SceneLayerCompositor({ engine });
  if (options.mixing) compositor.mixTextures = true;
  const layer = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(options.canvas?.width ?? 32, options.canvas?.height ?? 18) });
  return { engine, compositor, layer, scene: layer.scene };
}

/** One Engine frame of `draw`, as Play's loop runs it. */
function engineFrame(engine: NullEngine, draw: () => void): void {
  engine.beginFrame();
  try {
    draw();
  } finally {
    engine.endFrame();
  }
}

/** The draws of the last of `frames` frames the compositor drew, counted as Play counts them (`layers`). */
function layerDraws(engine: NullEngine, compositor: SceneLayerCompositor, frames = 3): number {
  const frame = new DrawPassFrame(engine);
  for (let index = 0; index < frames; index += 1) {
    engineFrame(engine, () => {
      beginEngineDrawCallFrame(engine);
      beginDrawPassFrame(frame);
      withDrawPass(engine, "layers", () => compositor.render());
      endDrawPassFrame(frame);
      publishDrawPassFrame(frame);
    });
  }
  return frame.last.layers;
}

/** The meshes `Mesh.render` draws while `draw` runs. */
function drawnMeshes(draw: () => void): Mesh[] {
  const drawn: Mesh[] = [];
  const render = Mesh.prototype.render;
  const spy = vi.spyOn(Mesh.prototype, "render").mockImplementation(function (this: Mesh, ...args) {
    drawn.push(this);
    return render.apply(this, args);
  });
  try {
    draw();
  } finally {
    spy.mockRestore();
  }
  return drawn;
}

/** A flat unlit quad drawn as an overlay 2D Material is without an authored Material. */
function quad(scene: Scene, name: string, x: number, y: number, options: { z?: number; size?: number; tint?: [number, number, number, number] } = {}): Mesh {
  const mesh = MeshBuilder.CreatePlane(name, { size: 1 }, scene);
  applyOverlayUnlitMaterial(mesh);
  mesh.position.set(x, y, options.z ?? 0);
  mesh.scaling.setAll(options.size ?? 1);
  applyOverlayVisualStyle(mesh, { tint: options.tint ?? [0.2, 0.3, 0.5, 0.8] });
  return mesh;
}

/** A sprite as a Sprite component draws one: a quad its owner rewrites in place, cut out from its texture. */
function sprite(scene: Scene, name: string, x: number, texture: RawTexture): Mesh {
  const mesh = createSpriteQuad(scene, name, { pivot: { x: 0.5, y: 0.5 }, width: 64, height: 64 }, 100);
  setUnlitMaterial(mesh, { textured: true, backFaceCulling: true, fog: true, role: "world" },
    { texture, color: [1, 1, 1], alpha: 1, cutoff: 0.4, blend: false, textureAlpha: true });
  mesh.position.x = x;
  return mesh;
}

/** A square image as the resource cache loads a layer's: nearest, without mips, with alpha, repeating. */
function layerImage(scene: Scene, edge: number): RawTexture {
  const texture = RawTexture.CreateRGBATexture(new Uint8Array(edge * edge * 4).fill(255), edge, edge, scene, false, false, Texture.NEAREST_SAMPLINGMODE);
  texture.hasAlpha = true;
  // A raw texture clamps where a loaded one repeats.
  texture.wrapU = texture.wrapV = Texture.WRAP_ADDRESSMODE;
  return texture;
}

/** What a batch carries of `kind` for each member, by where the member stands (the translation its world rows end in). */
function carried(mesh: Mesh, kind: string): Record<string, number[]> {
  const at = (name: string, vertex: number) => Array.from(mesh.getVerticesData(name)!.slice(vertex * 4, vertex * 4 + 4));
  const values = new Map<number, number[]>();
  for (let vertex = 0; vertex < mesh.subMeshes[0]!.verticesCount; vertex += 1) {
    const x = at("batchWorld0", vertex)[3]!, value = at(kind, vertex);
    // Every vertex of a member carries the member's value.
    expect(values.get(x) ?? value).toEqual(value);
    values.set(x, value);
  }
  return Object.fromEntries(values);
}

/** Each member's texel grid as a batch carries it. */
const batchGrids = (mesh: Mesh) => carried(mesh, "batchTexel");

/** The name of the texture a batch samples for each member, by where the member stands: the one its vertices' number says. */
function sampledBy(mesh: Mesh): Record<string, string> {
  const textures = drawBatchTextures(mesh)!;
  return Object.fromEntries(Object.entries(carried(mesh, "batchAlpha")).map(([x, rule]) => [x, (textures[rule[3]!] ?? unlitBinding(mesh).texture)!.name]));
}

/** What a member no clip cuts carries for its clip. */
const UNCUT = [0, 0, 2 ** 20, 2 ** 20];

/**
 * An authored unlit, translucent Material compiled for a Scene Layer, as a Feature Test panel's is; `edit` changes its
 * document first.
 */
async function authoredOverlay(scene: Scene, edit: (document: MaterialDocument) => void = () => {}): Promise<NodeMaterial> {
  const document = createDefaultMaterialDocument();
  document.shadingModel = "unlit";
  document.blendMode = "translucent";
  edit(document);
  const lowered = lowerMaterialDocument(document);
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const result = compileMaterialPlan(lowered.plan, { scene, name: "authored", overlay: true });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  expect(await result.ready).toEqual([]);
  return result.material;
}

/** Batches the layer's draws again after a comparison with them one by one, by the compositor's own rule for textures. */
function batchAgain({ compositor, scene }: ReturnType<typeof host>): void {
  setSceneDrawBatching(scene, true);
  setSceneTextureMixing(scene, compositor.mixTextures);
}

/** The layer's draws batched, then one by one. */
async function drawsBothWays(context: ReturnType<typeof host>): Promise<{ batched: number; unbatched: number }> {
  const { engine, compositor, scene } = context;
  await compositor.prepare("hud", () => {});
  batchAgain(context);
  const batched = layerDraws(engine, compositor);
  setSceneDrawBatching(scene, false);
  const unbatched = layerDraws(engine, compositor);
  return { batched, unbatched };
}

describe("Scene Layer draw batching", () => {
  it("keeps each draw after every draw it overlaps", async () => {
    // Blended, back to front: a (farthest), b, c. a and c bind the same; b draws at another visibility.
    const context = host();
    const a = quad(context.scene, "a", 0, 0, { z: 0.9 });
    const b = quad(context.scene, "b", 0.6, 0, { z: 0.5 });
    b.visibility = 0.5;
    const c = quad(context.scene, "c", 1.2, 0, { z: 0.1 });
    // b overlaps both: c must draw after b, so it cannot join a.
    expect(await drawsBothWays(context)).toEqual({ batched: 3, unbatched: 3 });
    // b over a only: c overlaps nothing drawn after a, and joins a.
    c.position.x = -1.2;
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 3 });
    // Edges that meet between two pixels cover none in common (a unit is 40 pixels)...
    b.position.x = 1;
    c.position.x = 2;
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 3 });
    // ...but at a pixel's centre each draw may round to its own side of it.
    for (const mesh of [a, b, c]) mesh.position.x += 1 / 80;
    expect(await drawsBothWays(context)).toEqual({ batched: 3, unbatched: 3 });
  });

  it("batches a turned member and one whose scale rounds in 32 bits, and draws a mirrored one on its own", async () => {
    const context = host();
    const quads = [-6, -3, 0, 3, 6].map((x, index) => quad(context.scene, `q${index}`, x, 0));
    expect(await drawsBothWays(context)).toEqual({ batched: 1, unbatched: 5 });
    // A turned member's vertices are transformed by its own world matrix, which the batch carries with them.
    quads[1]!.rotation.z = 0.2;
    expect(await drawsBothWays(context)).toEqual({ batched: 1, unbatched: 5 });
    // 0.15 × 0.7 has more bits than a 32-bit float holds: the vertex stage rounds it, in a batch as in the quad's own draw.
    const small = MeshBuilder.CreatePlane("small", { size: 0.3 }, context.scene);
    applyOverlayUnlitMaterial(small);
    applyOverlayVisualStyle(small, { tint: [0.2, 0.3, 0.5, 0.8] });
    small.position.set(-6, 3, 0);
    small.scaling.setAll(0.7);
    expect(await drawsBothWays(context)).toEqual({ batched: 1, unbatched: 6 });
    // A mirrored member draws with its faces the other way round, which one draw of them all cannot.
    quads[3]!.scaling.x = -1;
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 6 });
  });

  it("shares a draw between draws that differ only in colour, alpha and tint, which go with their vertices", async () => {
    const context = host();
    const { engine, compositor, scene } = context;
    const key = { textured: false, backFaceCulling: false, fog: true, role: "world" } as const;
    const quads = [-6, -3, 0, 3, 6].map((x, index) => quad(scene, `q${index}`, x, 0));
    applyOverlayVisualStyle(quads[1]!, { tint: [0.2, 0.3, 0.5, 0.6], opacity: 0.5 });
    setUnlitMaterial(quads[3]!, key, { texture: null, color: [1, 0.5, 0.25], alpha: 0.75, cutoff: 0, blend: false, textureAlpha: false });
    expect(await drawsBothWays(context)).toEqual({ batched: 1, unbatched: 5 });
    // Each vertex carries what its member's own draw binds: its colour with its alpha, and its tint, whose alpha is
    // multiplied by the opacity. Read by where the member stands (the translation its world rows end in).
    setSceneDrawBatching(scene, true);
    const batch = drawnMeshes(() => layerDraws(engine, compositor, 1))[0]!;
    const at = (kind: string, vertex: number) => Array.from(batch.getVerticesData(kind)!.slice(vertex * 4, vertex * 4 + 4));
    const styles = new Map<number, { color: number[]; tint: number[] }>();
    for (let vertex = 0; vertex < 20; vertex += 1) styles.set(at("batchWorld0", vertex)[3]!, { color: at("batchColor", vertex), tint: at("batchTint", vertex) });
    const rounded = (values: number[]) => values.map(Math.fround);
    const plain = { color: [1, 1, 1, 1], tint: rounded([0.2, 0.3, 0.5, 0.8]) };
    expect(Object.fromEntries(styles)).toEqual({
      "-6": plain, "0": plain, "6": plain,
      // 0.6 × 0.5 opacity.
      "-3": { color: [1, 1, 1, 1], tint: rounded([0.2, 0.3, 0.5, 0.3]) },
      "3": { color: [1, 0.5, 0.25, 0.75], tint: plain.tint },
    });
    // What a draw binds once for all its vertices still tells draws apart: visibility. Another cutoff goes with them.
    quads[2]!.visibility = 0.5;
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 5 });
    setUnlitMaterial(quads[4]!, key, { texture: null, color: [1, 1, 1], alpha: 1, cutoff: 0.5, blend: false, textureAlpha: false });
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 5 });
  });

  it("uploads only the buffers whose contents changed: a move the world matrices, a tint the styles", async () => {
    const { engine, compositor, scene } = host();
    const moving = quad(scene, "moving", -2, 0);
    const tinted = quad(scene, "tinted", 2, 0);
    await compositor.prepare("hud", () => {});
    const batch = drawnMeshes(() => layerDraws(engine, compositor, 1))[0]!;
    const buffers = new Map<unknown, string>([["position", "position"], ["batchWorld0", "world"], ["batchColor", "style"]]
      .map(([kind, name]) => [batch.getVertexBuffer(kind!)!.getBuffer(), name!] as const));
    const vertexWrites = vi.spyOn(engine, "updateDynamicVertexBuffer");
    const indexWrites = vi.spyOn(engine, "updateDynamicIndexBuffer");
    const written = () => {
      layerDraws(engine, compositor, 1);
      const names = [...vertexWrites.mock.calls.map(([buffer]) => buffers.get(buffer) ?? "other"), ...indexWrites.mock.calls.map(() => "indices")];
      vertexWrites.mockClear();
      indexWrites.mockClear();
      return names;
    };
    // Nothing changed: nothing uploads.
    expect(written()).toEqual([]);
    moving.position.x = -3;
    expect(written()).toEqual(["world"]);
    applyOverlayVisualStyle(tinted, { tint: [1, 0, 0, 0.8] });
    expect(written()).toEqual(["style"]);
    // Every vertex and index of the batch is still the same member's: the tint's and the move's buffers alone.
    moving.position.y = 1;
    applyOverlayVisualStyle(moving, { tint: [0, 1, 0, 0.8] });
    expect(written().sort()).toEqual(["style", "world"]);
  });

  it("carries a Sprite's Tint over its overlay tint, and a later Tint write, to its vertices", async () => {
    const { engine, compositor, scene } = host({ webgl2: true });
    const texture = layerImage(scene, 64);
    const sprites = [-2, 0, 2].map((x, index) => sprite(scene, `sprite${index}`, x, texture));
    applyOverlayVisualStyle(sprites[1]!, { tint: [1, 0.5, 1, 1] });
    setSpriteTint(sprites[1]!, [0.5, 0.5, 0.25, 1]);
    await compositor.prepare("hud", () => {});
    const drawn = drawnMeshes(() => layerDraws(engine, compositor, 1));
    expect(drawn).toHaveLength(1);
    const batch = drawn[0]!;
    const tints = () => {
      const at = (kind: string, vertex: number) => Array.from(batch.getVerticesData(kind)!.slice(vertex * 4, vertex * 4 + 4));
      const byPlace = new Map<number, number[]>();
      for (let vertex = 0; vertex < 12; vertex += 1) byPlace.set(at("batchWorld0", vertex)[3]!, at("batchTint", vertex));
      return Object.fromEntries(byPlace);
    };
    // The overlay tint times the Sprite Tint, as the sprite's own draw binds it.
    expect(tints()).toEqual({ "-2": [1, 1, 1, 1], "0": [0.5, 0.25, 0.25, 1], "2": [1, 1, 1, 1] });
    // A script or Timeline writes the Tint with nothing else changing: the batch still draws the three, restyled.
    setSpriteTint(sprites[2]!, [0.25, 1, 1, 1]);
    setSpriteTint(sprites[1]!, [1, 1, 1, 1]);
    expect(drawnMeshes(() => layerDraws(engine, compositor, 1))).toEqual([batch]);
    expect(tints()).toEqual({ "-2": [1, 1, 1, 1], "0": [1, 0.5, 1, 1], "2": [0.25, 1, 1, 1] });
    // A Tint that fades the sprite blends it by its alpha, where the others write 1: its rule goes with its vertices too.
    setSpriteTint(sprites[2]!, [1, 1, 1, 0.5]);
    expect(drawnMeshes(() => layerDraws(engine, compositor, 1))).toEqual([batch]);
    expect(tints()).toMatchObject({ "2": [1, 1, 1, 0.5] });
    const rules = batch.getVerticesData("batchAlpha")!;
    // The cutoff, the use of the alpha (-1 writes 1, 1 keeps it), and the texture's alpha counting.
    expect([0, 4, 8].map((vertex) => [Math.fround(0.4) === rules[vertex * 4], ...rules.slice(vertex * 4 + 1, vertex * 4 + 4)])).toEqual([[true, -1, 1, 0], [true, -1, 1, 0], [true, 1, 1, 0]]);
  });

  /** Quads of half a unit at `places` along a row, each its own actor under the clip given with it. */
  function clippedRow(scene: Scene, places: ReadonlyArray<readonly [x: number, clip: { x: number; y: number; width: number; height: number }]>) {
    const layout = new OverlayLayoutRenderer(() => scene);
    const quads = places.map(([x], index) => {
      const root = new Mesh(`actor-${index + 1}`, scene);
      const mesh = quad(scene, `actor-${index + 1}|quad`, x, 0, { size: 0.5 });
      mesh.parent = root;
      return mesh;
    });
    const clip = (clips: ReadonlyArray<{ x: number; y: number; width: number; height: number }>) => layout.apply({ type: "sceneLayerLayout", layerId: "hud",
      entries: clips.map((rect, index) => ({ slotId: index + 1, actorId: `actor-${index + 1}`, rect, clip: { ...rect }, scrollAncestors: [] })) });
    clip(places.map(([, rect]) => rect));
    return { quads, clip };
  }

  it("batches draws of any clip, and of none, each cut to the pixels its own draw scissors to", async () => {
    const context = host();
    const { scene, engine, compositor } = context;
    const left = { x: -4, y: 0, width: 4, height: 2 }, right = { x: 4, y: 0, width: 4, height: 2 };
    // Two of each three stand across an end of their clip.
    clippedRow(scene, [[-6, left], [-4, left], [-2, left], [2, right], [4, right], [6, right]]);
    quad(scene, "free", 0, 3);
    const scissor = vi.spyOn(engine, "enableScissor");
    await compositor.prepare("hud", () => {});
    layerDraws(engine, compositor);
    scissor.mockClear();
    const drawn = drawnMeshes(() => layerDraws(engine, compositor, 1));
    expect(drawn).toHaveLength(1);
    expect(scissor).not.toHaveBeenCalled();
    const clips = carried(drawn[0]!, "batchClip");
    setSceneDrawBatching(scene, false);
    layerDraws(engine, compositor);
    scissor.mockClear();
    const own = drawnMeshes(() => layerDraws(engine, compositor, 1));
    expect(own).toHaveLength(7);
    // A unit is 40 pixels: the left clip takes the 160 pixels from 400 on, 80 of them high about the middle.
    expect(new Set(scissor.mock.calls.map((call) => call.join()))).toEqual(new Set(["400,320,160,80", "720,320,160,80"]));
    // From the first pixel up to the one past the last; a clip that cuts nothing of its draw is none.
    expect(clips).toEqual({ "-6": [400, 320, 560, 400], "-4": UNCUT, "-2": [400, 320, 560, 400], "0": UNCUT, "2": [720, 320, 880, 400], "4": UNCUT, "6": [720, 320, 880, 400] });
  });

  it("keeps a clip inside the area that all draws keep to, and gives that back", async () => {
    const context = host();
    const { scene, engine } = context;
    const box = { x: 0, y: 0, width: 4, height: 2 };
    clippedRow(scene, [[-2, box], [0, box], [2, box]]);
    await context.compositor.prepare("hud", () => {});
    const scissor = vi.spyOn(engine, "enableScissor"), unscissored = vi.spyOn(engine, "disableScissor");
    const scissors = (batched: boolean) => {
      setSceneDrawBatching(scene, batched);
      layerDraws(engine, context.compositor);
      scissor.mockClear();
      unscissored.mockClear();
      expect(layerDraws(engine, context.compositor, 1)).toBe(batched ? 1 : 3);
      return scissor.mock.calls.map((call) => [...call]);
    };
    // In a part of the target a shared draw has its clip's scissor, as a draw of its own has anywhere.
    scene.activeCamera!.viewport = new Viewport(0, 0, 0.5, 1);
    const [x, y, width, height] = scissors(true)[0]!;
    const half = { x: x!, y: y!, width: width! / 2, height: height! * 2 };
    setDrawArea(engine, half);
    for (const batched of [true, false]) {
      const calls = scissors(batched);
      expect([calls[0], calls[1]]).toEqual([[x, y, width! / 2, height], Object.values(half)]);
      expect(calls.at(-1)).toEqual(Object.values(half));
      expect(unscissored).not.toHaveBeenCalled();
    }
    // In all of it each visual of a shared draw carries its clip: the draw leaves the area as it stands.
    scene.activeCamera!.viewport = new Viewport(0, 0, 1, 1);
    expect(scissors(true)).toEqual([]);
    expect(unscissored).not.toHaveBeenCalled();
    setDrawArea(engine, null);
  });

  it("batches draws of one clip under its scissor where the pass is not measured in its target's pixels", async () => {
    const context = host();
    const { scene, engine, compositor } = context;
    const left = { x: -4, y: 0, width: 4, height: 2 }, right = { x: 4, y: 0, width: 4, height: 2 };
    clippedRow(scene, [[-6, left], [-4, left], [-2, left], [2, right], [4, right], [6, right]]);
    await compositor.prepare("hud", () => {});
    layerDraws(engine, compositor);
    scene.activeCamera!.viewport = new Viewport(0, 0, 0.5, 1);
    const scissor = vi.spyOn(engine, "enableScissor");
    const drawn = drawnMeshes(() => layerDraws(engine, compositor, 1));
    expect(drawn).toHaveLength(2);
    expect(new Set(scissor.mock.calls.map((call) => call.join())).size).toBe(2);
    for (const mesh of drawn) expect(Object.values(carried(mesh, "batchClip"))).toEqual([UNCUT, UNCUT, UNCUT]);
  });

  it("draws overlapping visuals of other clips in one batch in their paint order, and parts them around another draw between them", async () => {
    const context = host();
    const { scene, engine, compositor } = context;
    const box = { x: 0, y: 0, width: 4, height: 0.25 }, wide = { x: 0, y: 0, width: 4, height: 0.375 };
    // Three pile up, each a tenth of a unit to the right of the one it covers.
    const { quads } = clippedRow(scene, [[0, box], [0.1, wide], [0.2, box]]);
    quads.forEach((mesh, index) => { mesh.position.z = 0.5 - index * 0.1; });
    await compositor.prepare("hud", () => {});
    layerDraws(engine, compositor);
    const drawn = drawnMeshes(() => layerDraws(engine, compositor, 1));
    expect(drawn).toHaveLength(1);
    const places = drawn[0]!.getVerticesData("batchWorld0")!;
    // A draw's triangles draw in the order of its indices: the member behind first.
    expect(Array.from(drawn[0]!.getIndices()!.slice(0, 18), (vertex) => places[vertex * 4 + 3]!).filter((_x, index) => index % 6 === 0)).toEqual([0, 0.1, 0.2].map(Math.fround));
    // Another kind of draw over the first and under the last.
    quads[1]!.visibility = 0.5;
    expect(drawnMeshes(() => layerDraws(engine, compositor, 1))).toEqual(quads);
  });

  it("cuts to each turned clip's own pixels where two stand in the same upright rectangle, in a view that is turned with them", async () => {
    const context = host();
    const { scene, engine, layer } = context;
    layer.cameraState = { ...layer.cameraState, rotation: 45 };
    const angle = Math.PI / 4, side = 10 * Math.SQRT1_2;
    /** A box of `width` by `height` turned by 45°: the upright square around it depends on their sum alone. */
    const turned = (width: number, height: number) => ({ x: 0, y: 0, width: side, height: side, turned: { x: 0, y: 0, width, height, angle } });
    // All four stand across a side of their box, each where no other does.
    const { quads } = clippedRow(scene, [[-1.4, turned(8, 2)], [1.4, turned(8, 2)], [-1.45, turned(2, 8)], [1.45, turned(2, 8)]]);
    await context.compositor.prepare("hud", () => {});
    setSceneDrawBatching(scene, false);
    const own: Record<string, number[]> = {}, scissor = vi.spyOn(engine, "enableScissor"), render = Mesh.prototype.render;
    const renders = vi.spyOn(Mesh.prototype, "render").mockImplementation(function (this: Mesh, ...args) {
      scissor.mockClear();
      const drawn = render.apply(this, args), [x, y, width, height] = scissor.mock.calls[0]!;
      own[Math.fround(this.position.x)] = [x, y, x + width, y + height];
      return drawn;
    });
    layerDraws(engine, context.compositor, 1);
    renders.mockRestore();
    expect(Object.keys(own)).toHaveLength(quads.length);
    expect(new Set(Object.values(own).map(String)).size).toBe(2);
    scissor.mockClear();
    setSceneDrawBatching(scene, true);
    layerDraws(engine, context.compositor, 1);
    // A batch drops the pixels outside the rectangle a member's vertices carry, and scissors to none.
    const batches = drawnMeshes(() => layerDraws(engine, context.compositor, 1)).filter((mesh) => isDrawBatchMesh(mesh));
    expect(Object.assign({}, ...batches.map((mesh) => carried(mesh, "batchClip")))).toEqual(own);
    expect(scissor).not.toHaveBeenCalled();
  });

  /** A prepared layer of `count` quads at rest. */
  async function resting(count: number) {
    const context = host();
    for (let index = 0; index < count; index += 1) quad(context.scene, `quad${index}`, index % 30 - 15, Math.floor(index / 30) * 2 - 8);
    await context.compositor.prepare("hud", () => {});
    layerDraws(context.engine, context.compositor, 40);
    return context;
  }

  it("gives its Scene no camera list in a frame, every method of which Babylon would wrap and unwrap", async () => {
    const { engine, compositor, scene } = await resting(4);
    const lists = vi.spyOn(scene, "activeCameras", "set");
    layerDraws(engine, compositor, 3);
    expect(lists.mock.calls.filter(([list]) => list)).toEqual([]);
  });

  it("checks the visuals it keeps without naming one, or calling a function for each of its values", async () => {
    const { engine, compositor, scene } = await resting(20);
    let named = 0, called = 0;
    for (const mesh of scene.meshes) {
      const { name } = mesh;
      Object.defineProperty(mesh, "name", { configurable: true, get: () => { named += 1; return name; } });
    }
    const restores = [Array.prototype, Float32Array.prototype].map((prototype: { some: unknown }) => {
      const some = prototype.some as (...args: unknown[]) => boolean;
      prototype.some = function (this: unknown, ...args: unknown[]) { called += 1; return some.apply(this, args); };
      return () => { prototype.some = some; };
    });
    const before = sceneDrawBatchWork(scene)!.checkedPasses;
    // Every visual in each frame, in place of some.
    verifyRetainedOverlayBatches(true);
    try { layerDraws(engine, compositor, 8); } finally { verifyRetainedOverlayBatches(false); for (const restore of restores) restore(); }
    expect(sceneDrawBatchWork(scene)).toMatchObject({ checkedPasses: before + 8, mismatches: 0 });
    expect({ named, called: called < 20 * 8 }).toEqual({ named: 0, called: true });
  });

  it("walks a layer's visuals without an iterator, which makes an object for each", async () => {
    const steps = async (count: number) => {
      const { engine, compositor, scene } = await resting(count);
      let made = 0;
      // By hand: a spy of the test runner's walks by iterator itself.
      const restores = [[][Symbol.iterator](), new Map().values(), new Set().values()].map((iterator) => {
        const prototype = Object.getPrototypeOf(iterator) as { next(): unknown }, next = prototype.next;
        prototype.next = function (this: unknown) { made += 1; return next.call(this); };
        return () => { prototype.next = next; };
      });
      try {
        for (let frame = 0; frame < 64; frame += 1) { scene.meshes[0]!.position.x = frame % 2; engineFrame(engine, () => compositor.render()); }
      } finally {
        for (let at = 0; at < restores.length; at += 1) restores[at]!();
      }
      return made / 64;
    };
    // One visual in both moves. The check of all in turn and of the list as a whole, every 32nd frame, walks as it likes.
    expect((await steps(110) - await steps(10)) / 100).toBeLessThan(1);
  });

  it("reads the pose alone of a visual that only moves, and draws it on its own in the frame its pose mirrors it", async () => {
    const { engine, compositor, scene } = await resting(6);
    const moving = scene.getMeshByName("quad3") as Mesh, buffers = vi.spyOn(moving, "getVertexBuffer");
    const drawnAt = () => drawnMeshes(() => layerDraws(engine, compositor, 1));
    for (let frame = 1; frame <= 8; frame += 1) {
      moving.position.x = frame * 0.5;
      const drawn = drawnAt();
      expect(drawn).toHaveLength(1);
      expect(Object.keys(carried(drawn[0]!, "batchClip"))).toContain(String(frame * 0.5));
    }
    // Its vertices, as what else was read of it, are read again by the check of some members in each frame alone.
    expect(buffers.mock.calls.length).toBeLessThan(4);
    moving.scaling.x = -1;
    expect(drawnAt()).toContain(moving);
    moving.scaling.x = 1;
    expect(drawnAt()).not.toContain(moving);
  });

  it("leaves out draws that cover no pixel, and draws them once something of them shows", async () => {
    // A list's rows scrolled out of its box, and one off the target.
    const context = host();
    const { scene, engine, compositor } = context;
    const box = { x: 0, y: 0, width: 4, height: 2 };
    const { quads, clip } = clippedRow(scene, [[-1, box], [1, box], [3, box], [5, box]]);
    const away = quad(scene, "away", 40, 0);
    await compositor.prepare("hud", () => {});
    layerDraws(engine, compositor);
    const counted = () => {
      const stats = emptyOverlayBatchStats();
      countOverlayBatches(stats, () => layerDraws(engine, compositor, 1));
      return { visuals: stats.visuals, draws: stats.draws, batched: stats.batched, uncovered: stats.uncovered };
    };
    // Babylon's own culling already left out the one that is off the target.
    expect(counted()).toEqual({ visuals: 4, draws: 1, batched: 2, uncovered: 2 });
    // Half of the third shows.
    quads[2]!.position.x = 2;
    expect(counted()).toEqual({ visuals: 4, draws: 1, batched: 3, uncovered: 1 });
    clip([box, box, box, { ...box, width: 16 }]);
    expect(counted()).toEqual({ visuals: 4, draws: 1, batched: 4, uncovered: 0 });
    away.position.x = -5;
    expect(counted()).toEqual({ visuals: 5, draws: 1, batched: 5, uncovered: 0 });
  });

  it("draws a list of rows, whose backgrounds and labels meet, in a draw for the backgrounds and one for the labels", async () => {
    // The break: each row's label waits for its background, and the next row's background for the label above it.
    const context = host();
    const texture = layerImage(context.scene, 64);
    for (let row = 0; row < 8; row += 1) {
      quad(context.scene, `row${row}`, 0, 3 - row, { z: 0.5 - row * 0.02 }).scaling.x = 6;
      const label = sprite(context.scene, `label${row}`, 0, texture);
      label.position.set(-2, 3 - row, 0.49 - row * 0.02);
      label.scaling.setAll(1 / 0.64);
    }
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 16 });
  });

  it("keeps draws that would change what a Background Blur reads on their side of it, and batches the others past it", async () => {
    const context = host();
    const { scene } = context;
    quad(scene, "under", -4, 0, { z: 0.9 });
    // Reads about three times its deviation past its edges.
    const blur = createBackgroundBlurMesh(scene, "blur", { sigma: 0.5, cornerRadius: 0 });
    blur.position.set(4, 0, 0.5);
    blur.scaling.setAll(2 / OVERLAY_SURFACE_SIZE);
    const over = quad(scene, "over", -2, 0, { z: 0.1 });
    // Neither is near it: they share a draw.
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 3 });
    // Not on it, but in what it reads: drawn before it, this one would show in the blur.
    over.position.x = 2;
    expect((await drawsBothWays(context)).batched).toBe(2);
    scene.getMeshByName("under")!.position.x = 6;
    expect(await drawsBothWays(context)).toEqual({ batched: 3, unbatched: 3 });
    // A blur that reads nothing past its edges.
    setBackgroundBlurSettings(blur, { sigma: 0, cornerRadius: 0 });
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 3 });
  });

  it("writes each member's own vertices with its world matrix as its draw uploads it, less the floating origin's eye", async () => {
    const engine = adaptNullEngineFrameGraph(new NullEngine());
    engines.push(engine);
    vi.spyOn(engine, "getCreationOptions").mockReturnValue({ useLargeWorldRendering: true });
    const compositor = new SceneLayerCompositor({ engine });
    const layer = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    expect(layer.scene.floatingOriginMode).toBe(true);
    const first = quad(layer.scene, "first", 2.25, -1.5);
    const second = quad(layer.scene, "second", 5.5, 1.25, { size: 2 });
    const turned = quad(layer.scene, "turned", -4, 3, { z: 5 });
    turned.rotation.z = Math.PI / 2;
    // Panned, the layer camera sits at (1.5, -0.75, -10).
    compositor.setCamera("hud", { x: 1.5, y: -0.75, rotation: 0, zoom: 1 });
    await compositor.prepare("hud", () => {});
    const drawn = drawnMeshes(() => engineFrame(engine, () => compositor.render()));
    expect(drawn).toHaveLength(1);
    const batch = drawn[0]!;
    expect([first, second, turned]).not.toContain(batch);
    // Each member's vertices as its own buffer holds them: a unit plane's corners, whatever its pose.
    const corners = [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0];
    expect(Array.from(batch.getVerticesData("position")!.slice(0, 36))).toEqual([...corners, ...corners, ...corners]);
    // With each vertex, its member's world matrix in rows, each ending in the translation. The camera's position is the
    // eye, which the floating origin subtracts from every translation. Orthographic signed view-Z back to front:
    // the turned quad (z = 5), then first and second (both z = 0, keeping dispatch order).
    const rows = (kind: string, member: number) => Array.from(batch.getVerticesData(kind)!.slice(member * 16, member * 16 + 16));
    const perVertex = (row: number[]) => [...row, ...row, ...row, ...row];
    const worldOf = (member: number) => ["batchWorld0", "batchWorld1", "batchWorld2"].map((kind) => rows(kind, member));
    expect(worldOf(1)).toEqual([[1, 0, 0, 0.75], [0, 1, 0, -0.75], [0, 0, 1, 10]].map(perVertex));
    expect(worldOf(2)).toEqual([[2, 0, 0, 4], [0, 2, 0, 2], [0, 0, 2, 10]].map(perVertex));
    // A quarter turn about z takes x to y and y to -x, as rounded to 32 bits as the member's own upload is.
    const uploaded = Array.from(new Float32Array(turned.getWorldMatrix().asArray()));
    const turnedWorld = worldOf(0);
    expect(turnedWorld).toEqual([
      [uploaded[0]!, uploaded[4]!, uploaded[8]!, -5.5], [uploaded[1]!, uploaded[5]!, uploaded[9]!, 3.75], [uploaded[2]!, uploaded[6]!, uploaded[10]!, 15],
    ].map(perVertex));
    expect(turnedWorld[1]![0]).toBeCloseTo(1, 6);
    expect(turnedWorld[0]![1]).toBeCloseTo(-1, 6);
    expect(Math.abs(turnedWorld[0]![0]!)).toBeLessThan(1e-6);
    await compositor.dispose();
  });

  it("draws what an owner rewrote in place: a sprite's animation frame and size", async () => {
    const { engine, compositor, scene } = host();
    const texture = RawTexture.CreateRGBATexture(new Uint8Array(64 * 64 * 4).fill(255), 64, 64, scene);
    const walker = sprite(scene, "walker", -2, texture);
    sprite(scene, "idle", 2, texture);
    await compositor.prepare("hud", () => {});
    const batchOf = () => {
      const drawn = drawnMeshes(() => layerDraws(engine, compositor, 1));
      expect(drawn).toHaveLength(1);
      return drawn[0]!;
    };
    const uvs = (mesh: Mesh) => Array.from(mesh.getVerticesData("uv")!.slice(0, 16));
    const xs = (mesh: Mesh) => Array.from(mesh.getVerticesData("position")!.slice(0, 24)).filter((_value, index) => index % 3 === 0).map((x) => x + 0);
    // At one Z-Order, the two keep their order: walker, then idle.
    // A whole texture: V = 0 at the image's top, so the bottom corners (first) read V = 1.
    expect(uvs(batchOf())).toEqual([0, 1, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0]);
    // The sprite's next frame rewrites its UV array in place.
    setSpriteQuadUvs(walker, { u0: 0.5, v0: 0, u1: 0.75, v1: 0.25 });
    expect(uvs(batchOf())).toEqual([0.5, 0, 0.75, 0, 0.75, 0.25, 0.5, 0.25, 0, 1, 1, 1, 1, 0, 0, 0]);
    // A resize rewrites its position array in place: idle's own corners are ∓0.32 (in 32 bits), walker's now 0 and 1.
    setSpriteQuadSize(walker, 1, 0.5, { x: 0, y: 0 });
    const half = Math.fround(0.32);
    expect(xs(batchOf())).toEqual([0, 1, 1, 0, -half, half, half, -half]);
    // Where each stands is its world matrix's, with its vertices: walker at x = -2, idle at 2.
    const translations = Array.from(batchOf().getVerticesData("batchWorld0")!.slice(0, 32)).filter((_value, index) => index % 4 === 3);
    expect(translations).toEqual([-2, -2, -2, -2, 2, 2, 2, 2]);
  });

  it("uses each batch mesh once per Engine frame", async () => {
    const { engine, compositor, scene } = host();
    const moving = quad(scene, "moving", -2, 0);
    quad(scene, "still", 2, 0);
    await compositor.prepare("hud", () => {});
    layerDraws(engine, compositor, 1);
    const writes = vi.spyOn(engine, "updateDynamicVertexBuffer");
    let batches: Mesh[] = [];
    engineFrame(engine, () => {
      batches = drawnMeshes(() => {
        compositor.render();
        // A second draw of the layer in the same Engine frame, after a change.
        moving.position.x = -3;
        compositor.render();
      });
    });
    expect(batches).toHaveLength(2);
    expect(batches[0]).not.toBe(batches[1]);
    const written = writes.mock.calls.map(([buffer]) => buffer);
    expect(new Set(written).size).toBe(written.length);
  });

  it("draws a batch's members one by one while one of them is not ready, as Babylon draws them", async () => {
    const { engine, compositor, scene } = host();
    const texture = RawTexture.CreateRGBATexture(new Uint8Array(64 * 64 * 4).fill(255), 64, 64, scene);
    const sprites = [-4, -2, 0, 2].map((x, index) => sprite(scene, `sprite${index}`, x, texture));
    await compositor.prepare("hud", () => {});
    expect(layerDraws(engine, compositor)).toBe(1);
    // A pass drawn while the Material is not ready for one sprite (a variant still compiling, which the layer's
    // renderer admits only in a tolerant round): Babylon skips that sprite's draw and draws the others.
    const material = sprites[0]!.material!;
    const isReady = material.isReadyForSubMesh.bind(material);
    const notReady = vi.spyOn(material, "isReadyForSubMesh")
      .mockImplementation((mesh, subMesh, useInstances) => mesh !== sprites[2] && isReady(mesh, subMesh, useInstances));
    // What stales a variant marks the Scene's readiness: the batcher asks its members again.
    markSceneReadinessDirty(scene, "materialParameters", [sprites[2]!]);
    const subMeshes = sprites.map((mesh) => mesh.subMeshes[0]!);
    const pass = () => {
      const draws = vi.spyOn(engine, "drawElementsType");
      const drawn = drawnMeshes(() => engineFrame(engine, () =>
        sceneDrawBatcher(scene)!.draw(subMeshes, subMeshes.length, false, (subMesh) => { subMesh.render(false); })));
      const count = draws.mock.calls.length;
      draws.mockRestore();
      return { draws: count, drawn: drawn.map((mesh) => mesh.name) };
    };
    expect(pass()).toEqual({ draws: 3, drawn: ["sprite0", "sprite1", "sprite2", "sprite3"] });
    // Ready again, the four share a draw.
    notReady.mockRestore();
    expect(pass()).toEqual({ draws: 1, drawn: ["drawBatch:0"] });
  });

  it("counts a frame's visuals by how each drew: in a batch, or on its own and why", async () => {
    const { engine, compositor, scene } = host();
    // Blended, apart from each other. Three bind the same and share a draw.
    [-6, -3, 0].forEach((x, index) => quad(scene, `same${index}`, x, 0));
    // One at another visibility: batchable, but nothing draws the same.
    quad(scene, "faint", 3, 0).visibility = 0.5;
    quad(scene, "mirrored", 6, 0).scaling.x = -1;
    const authored = MeshBuilder.CreatePlane("authored", { size: 1 }, scene);
    authored.material = new StandardMaterial("authored", scene);
    authored.material.alpha = 0.5;
    authored.position.set(-6, 3, 0);
    quad(scene, "coloured", -3, 3).setVerticesData(VertexBuffer.ColorKind, new Array<number>(16).fill(1));
    quad(scene, "hooked", 0, 3).onBeforeRenderObservable.add(() => {});
    // Cut out, it sorts with the others (a layer's 2D visuals share one pass), but binds its own texture.
    sprite(scene, "sprite", 3, RawTexture.CreateRGBATexture(new Uint8Array(64 * 64 * 4).fill(255), 64, 64, scene)).position.y = 3;
    await compositor.prepare("hud", () => {});
    layerDraws(engine, compositor);
    const stats = emptyOverlayBatchStats();
    const draws = countOverlayBatches(stats, () => layerDraws(engine, compositor, 1));
    // Nine visuals: three in one draw, six in a draw each.
    expect(stats).toEqual({
      visuals: 9, draws: 7, batches: 1, batched: 3, uncovered: 0,
      alone: { single: 0, material: 1, transform: 1, vertexColor: 1, other: 1, unmatched: 2 },
    });
    expect(draws).toBe(7);
    // Every layer drawn meanwhile counts: a second one with two visuals that share a draw.
    const second = compositor.create({ type: "sceneLayerCreate", layerId: "second", assetGuid: "second", zOrder: 1, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    quad(second.scene, "a", -2, 0);
    quad(second.scene, "b", 2, 0);
    await compositor.prepare("second", () => {});
    layerDraws(engine, compositor);
    const both = emptyOverlayBatchStats();
    countOverlayBatches(both, () => layerDraws(engine, compositor, 1));
    expect(both).toMatchObject({ visuals: 11, draws: 8, batches: 2, batched: 5 });
  });

  it("counts only the passes drawn while asked to, adding to the counts it is given", async () => {
    const { engine, compositor, scene } = host();
    const quads = [-3, 0, 3].map((x, index) => quad(scene, `q${index}`, x, 0));
    await compositor.prepare("hud", () => {});
    const none = { single: 0, material: 0, transform: 0, vertexColor: 0, other: 0, unmatched: 0 };
    const stats = emptyOverlayBatchStats();
    // Frames drawn before and after the counted one leave the counts.
    layerDraws(engine, compositor);
    expect(countOverlayBatches(stats, () => layerDraws(engine, compositor, 1))).toBe(1);
    layerDraws(engine, compositor);
    expect(stats).toEqual({ visuals: 3, draws: 1, batches: 1, batched: 3, uncovered: 0, alone: none });
    // A second counted frame adds to them: three visuals again, one of them mirrored.
    quads[0]!.scaling.x = -1;
    countOverlayBatches(stats, () => layerDraws(engine, compositor, 1));
    expect(stats).toEqual({ visuals: 6, draws: 3, batches: 2, batched: 5, uncovered: 0, alone: { ...none, transform: 1 } });
    // Counting within a counted draw takes its own passes and hands back after it.
    const outer = emptyOverlayBatchStats(), inner = emptyOverlayBatchStats();
    countOverlayBatches(outer, () => {
      countOverlayBatches(inner, () => layerDraws(engine, compositor, 1));
      layerDraws(engine, compositor, 1);
      layerDraws(engine, compositor, 1);
    });
    expect({ inner: inner.visuals, outer: outer.visuals }).toEqual({ inner: 3, outer: 6 });
    // A pass with one batchable visual has nothing to batch it with.
    quads[1]!.scaling.x = -1;
    const lone = emptyOverlayBatchStats();
    countOverlayBatches(lone, () => layerDraws(engine, compositor, 1));
    expect(lone).toEqual({ visuals: 3, draws: 3, batches: 0, batched: 0, uncovered: 0, alone: { ...none, transform: 2, unmatched: 1 } });
    // A copy holds the counts as they were.
    const copy = copyOverlayBatchStats(lone);
    countOverlayBatches(lone, () => layerDraws(engine, compositor, 1));
    expect(copy).toEqual({ visuals: 3, draws: 3, batches: 0, batched: 0, uncovered: 0, alone: { ...none, transform: 2, unmatched: 1 } });
    expect(copyOverlayBatchStats(stats, copy)).toBe(copy);
    expect(copy).toEqual(stats);
  });

  it("counts a batch that cannot draw as one in a frame as its members' own draws", async () => {
    const { engine, compositor, scene } = host();
    const texture = RawTexture.CreateRGBATexture(new Uint8Array(64 * 64 * 4).fill(255), 64, 64, scene);
    const sprites = [-4, -2, 0, 2].map((x, index) => sprite(scene, `sprite${index}`, x, texture));
    await compositor.prepare("hud", () => {});
    const material = sprites[0]!.material!;
    const isReady = material.isReadyForSubMesh.bind(material);
    vi.spyOn(material, "isReadyForSubMesh").mockImplementation((mesh, subMesh, useInstances) => mesh !== sprites[2] && isReady(mesh, subMesh, useInstances));
    const subMeshes = sprites.map((mesh) => mesh.subMeshes[0]!);
    const stats = emptyOverlayBatchStats();
    countOverlayBatches(stats, () => engineFrame(engine, () =>
      sceneDrawBatcher(scene)!.draw(subMeshes, subMeshes.length, false, (subMesh) => { subMesh.render(false); })));
    expect(stats).toEqual({
      visuals: 4, draws: 4, batches: 0, batched: 0, uncovered: 0,
      alone: { single: 0, material: 0, transform: 0, vertexColor: 0, other: 0, unmatched: 4 },
    });
  });

  it("draws members one by one unless one program, but for the batch's define, draws them all", async () => {
    const { engine, compositor, scene } = host();
    scene.fogMode = Scene.FOGMODE_LINEAR;
    const texture = RawTexture.CreateRGBATexture(new Uint8Array(64 * 64 * 4).fill(255), 64, 64, scene);
    const sprites = [-4, -2, 0, 2].map((x, index) => sprite(scene, `sprite${index}`, x, texture));
    const draws = async () => {
      await compositor.prepare("hud", () => {});
      return layerDraws(engine, compositor);
    };
    // `applyFog` has no write point the render change journal hears: its writer notes the mesh.
    const fog = (mesh: Mesh, on: boolean) => {
      mesh.applyFog = on;
      noteRenderChange(mesh);
    };
    expect(await draws()).toBe(1);
    // One member draws without fog, with a program of its own: no one program draws the four.
    fog(sprites[1]!, false);
    expect(await draws()).toBe(4);
    // All without fog share a program, but the batch's mesh, which fogs, compiles another than theirs with its define.
    for (const mesh of sprites) fog(mesh, false);
    expect(await draws()).toBe(4);
    for (const mesh of sprites) fog(mesh, true);
    expect(await draws()).toBe(1);
  });

  it("batches an authored Scene Layer Material's draws, each with its own pose, tint and vertex data", async () => {
    const context = host();
    const { engine, compositor, scene } = context;
    const material = await authoredOverlay(scene);
    const panel = (name: string, x: number, tint: [number, number, number, number]) => {
      const mesh = MeshBuilder.CreatePlane(name, { size: 1 }, scene);
      mesh.material = material;
      mesh.position.x = x;
      applyOverlayVisualStyle(mesh, { tint });
      return mesh;
    };
    const panels = [panel("red", -6, [1, 0, 0, 0.5]), panel("green", -3, [0, 1, 0, 0.5]), panel("blue", 0, [0, 0, 1, 0.5]), panel("grey", 3, [0.5, 0.5, 0.5, 0.25])];
    panels[1]!.rotation.z = 0.3;
    // Stretched, as a panel sized to its content is: its normals then transform by the inverse transpose, in a program
    // of its own, which the batch's mesh must compile too.
    for (const mesh of panels) mesh.scaling.set(2, 0.5, 1);
    expect(await drawsBothWays(context)).toEqual({ batched: 1, unbatched: 4 });
    setSceneDrawBatching(scene, true);
    const stats = emptyOverlayBatchStats();
    const batch = countOverlayBatches(stats, () => drawnMeshes(() => layerDraws(engine, compositor, 1)))[0]!;
    expect(stats).toMatchObject({ visuals: 4, draws: 1, batches: 1, batched: 4 });
    expect(batch.material).toBe(material);
    // A graph may read what the unlit Material does not: the batch carries each member's normals and UVs with its
    // positions, as its own buffers hold them. A plane's normals face -z.
    const count = 16;
    expect(Array.from(batch.getVerticesData("normal")!.slice(0, count * 3))).toEqual(Array.from({ length: count }, () => [0, 0, -1]).flat());
    expect(Array.from(batch.getVerticesData("uv")!.slice(0, 8))).toEqual(Array.from(panels[0]!.getVerticesData("uv")!));
    // Each vertex's tint is its member's, by where the member stands.
    const at = (kind: string, vertex: number) => Array.from(batch.getVerticesData(kind)!.slice(vertex * 4, vertex * 4 + 4));
    const tints = new Map<number, number[]>();
    for (let vertex = 0; vertex < count; vertex += 1) tints.set(at("batchWorld0", vertex)[3]!, at("batchTint", vertex));
    expect(Object.fromEntries(tints)).toEqual({ "-6": [1, 0, 0, 0.5], "-3": [0, 1, 0, 0.5], "0": [0, 0, 1, 0.5], "3": [0.5, 0.5, 0.5, 0.25] });
    // Receive Shadows is bound once for a draw: members that differ in it draw apart, and a batch binds its members'.
    // Set as the shadow controller sets it (`setMeshShadowFlags`).
    setMeshShadowFlags(panels[3]!, true, true);
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 4 });
    for (const mesh of panels) setMeshShadowFlags(mesh, true, true);
    setSceneDrawBatching(scene, true);
    await compositor.prepare("hud", () => {});
    const receiving = drawnMeshes(() => layerDraws(engine, compositor, 1));
    expect(receiving.map((mesh) => mesh.receiveShadows)).toEqual([true]);
    for (const mesh of panels) setMeshShadowFlags(mesh, false, true);
    // One program draws a Material's meshes however they are scaled: one scaled evenly shares the stretched rest's draw.
    panels[3]!.scaling.setAll(2);
    expect(await drawsBothWays(context)).toEqual({ batched: 1, unbatched: 4 });
    panels[3]!.scaling.set(2, 0.5, 1);
    // A Material that is not a Scene Layer's authored one draws each mesh on its own, as before.
    const standard = new StandardMaterial("standard", scene);
    standard.alpha = 0.5;
    panels[0]!.material = standard;
    panels[2]!.material = standard;
    setSceneDrawBatching(scene, true);
    await compositor.prepare("hud", () => {});
    const mixed = emptyOverlayBatchStats();
    countOverlayBatches(mixed, () => layerDraws(engine, compositor, 1));
    expect(mixed).toMatchObject({ visuals: 4, draws: 3, batches: 1, batched: 2, alone: { material: 2 } });
  });

  it("batches a Material that reads the object it draws while its members agree on what it reads, and binds that for them", async () => {
    const context = host();
    const { engine, compositor, scene } = context;
    /** Base Color from `type`'s `pin`. */
    const reading = (type: string, pin: string) => authoredOverlay(scene, (document) => {
      document.nodes.push({ id: "object", type, position: { x: 0, y: 0 }, properties: {} });
      document.edges = [{ id: "object-output", sourceNodeId: "object", sourcePinId: pin, targetNodeId: "output", targetPinId: "baseColor" }];
    });
    const material = await reading("input.objectPosition", "position");
    const panels = Array.from({ length: 10 }, (_, index) => {
      const mesh = MeshBuilder.CreatePlane(`panel ${index}`, { size: 1, updatable: true }, scene);
      mesh.material = material;
      mesh.position.set((index % 5) * 2.5 - 5, index < 5 ? 2 : -2, 0);
      return mesh;
    });
    expect(await drawsBothWays(context)).toEqual({ batched: 1, unbatched: 10 });
    // Another scale is in the world matrix that each vertex carries.
    panels[3]!.scaling.setAll(1.5);
    expect(await drawsBothWays(context)).toEqual({ batched: 1, unbatched: 10 });
    // Another middle is not: that one draws on its own, and with the others again once it is as they are.
    const own = Array.from(panels[3]!.getVerticesData("position")!);
    panels[3]!.updateVerticesData("position", own.map((value, index) => index % 3 === 0 ? value + 0.5 : value), true);
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 10 });
    panels[3]!.updateVerticesData("position", own, true);
    expect(await drawsBothWays(context)).toEqual({ batched: 1, unbatched: 10 });
    // Object Pivot reads no size.
    panels[3]!.updateVerticesData("position", own.map((value) => value * 1.2), true);
    const pivot = await reading("input.objectPivot", "position"), bounds = await reading("input.objectBounds", "extent");
    for (const mesh of panels) mesh.material = pivot;
    expect(await drawsBothWays(context)).toEqual({ batched: 1, unbatched: 10 });
    for (const mesh of panels) mesh.material = bounds;
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 10 });
    for (const mesh of panels) mesh.dispose();

    // Two copies of a Model share its vertices, and the batch binds what its file does, which its own vertices do not tell.
    const copies = [0, 1].map((index) => {
      const importScale = new TransformNode("__importScale", scene), part = new Mesh(`part ${index}`, scene);
      importScale.scaling.setAll(2);
      importScale.position.x = index * 4 - 2;
      part.parent = importScale;
      part.position.y = 0.5;
      part.material = material;
      return { importScale, part };
    });
    MeshBuilder.CreatePlane("file", { size: 1 }, scene).geometry!.applyToMesh(copies[0]!.part);
    copies[0]!.part.geometry!.applyToMesh(copies[1]!.part);
    scene.getMeshByName("file")!.dispose();
    for (const { importScale } of copies) noteModelFile(importScale);
    expect(await drawsBothWays(context)).toEqual({ batched: 1, unbatched: 2 });
    setSceneDrawBatching(scene, true);
    const bound: number[][] = [], setMatrix = vi.spyOn(Effect.prototype, "setMatrix").mockImplementation(function (this: Effect, name, matrix) {
      if (name.startsWith("hapticFileAxes")) bound.push(Array.from(matrix.asArray()));
      return this;
    });
    layerDraws(engine, compositor, 1);
    setMatrix.mockRestore();
    expect(bound.length).toBeGreaterThan(0);
    for (const matrix of bound) expect(matrix).toEqual(Array.from(meshFileAxes(copies[0]!.part).asArray()));
  });

  it("orders batches around an authored draw it cannot batch by where that draw is", async () => {
    // Blended, back to front: a (farthest), a mirror's panel, c. a and c draw the same; the panel's Material binds its
    // mesh's own reflection, so it joins no batch, but its stock vertex stage keeps it inside its bounds.
    const context = host();
    const { scene } = context;
    quad(scene, "a", 0, 0, { z: 0.9 });
    const mirror = MeshBuilder.CreatePlane("mirror", { size: 1 }, scene);
    mirror.material = await authoredOverlay(scene, (document) => {
      document.nodes.push({ id: "reflection", type: "input.mirrorReflection", position: { x: 0, y: 0 }, properties: {} });
      document.edges = [{ id: "reflection-output", sourceNodeId: "reflection", sourcePinId: "color", targetNodeId: "output", targetPinId: "baseColor" }];
    });
    // Off to the side, at z = 0.5: between a (z = 0.9) and c (z = 0.1) in orthographic view-Z order.
    mirror.position.set(4, 0, 0.5);
    quad(scene, "c", 1.2, 0, { z: 0.1 });
    // The panel overlaps neither: c joins a across it.
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 3 });
    // Over c alone (at z = 0.5), it draws before both: a waits for nothing it covers.
    mirror.position.set(1.5, 0, 0.5);
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 3 });
    // Over a and under c, it draws between them.
    mirror.position.set(0.6, 0, 0.5);
    expect(await drawsBothWays(context)).toEqual({ batched: 3, unbatched: 3 });
    // A Material that moves vertices in its vertex stage may draw anywhere: every draw after it stays after it.
    mirror.position.set(4, 0, 0.5);
    mirror.material = await authoredOverlay(scene, (document) => {
      document.nodes.find((node) => node.type === "output.surface")!.properties = { "default:worldPositionOffset": [0, 1, 0] };
    });
    expect(await drawsBothWays(context)).toEqual({ batched: 3, unbatched: 3 });
  });

  it("batches the glyphs of a text that draws an authored Text Material, each with its own rectangles, colour and visibility", async () => {
    const context = host();
    const { engine, compositor, scene } = context;
    const document = createDefaultMaterialDocument("text", "text");
    const lowered = lowerMaterialDocument(document);
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: "authoredText", overlay: true });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    expect(await compiled.ready).toEqual([]);
    const atlas = RawTexture.CreateRGBATexture(new Uint8Array(64 * 64 * 4).fill(255), 64, 64, scene);
    const glyph = (name: string, x: number, atlasRect: [number, number, number, number], color: [number, number, number], changes: Partial<TextMaterialBinding> = {}) => {
      const mesh = MeshBuilder.CreatePlane(name, { size: 1 }, scene);
      mesh.material = compiled.material;
      mesh.position.x = x;
      bindTextMaterialGlyph(mesh, { atlas, mode: "bitmap", color, outlineColor: [0, 0, 0], stroke: 0, weight: 0, distanceRange: 0, atlasRect, materialRect: [x, 0, 1, 2], ...changes });
      return mesh;
    };
    const glyphs = [glyph("g0", -3, [0, 0, 0.25, 0.5], [1, 0, 0]), glyph("g1", 0, [0.25, 0, 0.25, 0.5], [0, 1, 0]), glyph("g2", 3, [0.5, 0.5, 0.125, 0.25], [0, 0, 1])];
    // A glyph half revealed: its visibility goes with its vertices too.
    glyphs[1]!.visibility = 0.5;
    expect(await drawsBothWays(context)).toEqual({ batched: 1, unbatched: 3 });
    setSceneDrawBatching(scene, true);
    const batch = drawnMeshes(() => layerDraws(engine, compositor, 1))[0]!;
    // The batch binds what its glyphs share (their atlas, mode and outline) as its first glyph does.
    expect(textMaterialGlyphBinding(batch)?.atlas).toBe(atlas);
    const at = (kind: string, vertex: number) => Array.from(batch.getVerticesData(kind)!.slice(vertex * 4, vertex * 4 + 4));
    const values = new Map<number, number[][]>();
    for (let vertex = 0; vertex < 12; vertex += 1)
      values.set(at("batchWorld0", vertex)[3]!, [at("batchTextAtlasRect", vertex), at("batchTextMaterialRect", vertex), at("batchTextTint", vertex)]);
    expect(Object.fromEntries(values)).toEqual({
      "-3": [[0, 0, 0.25, 0.5], [-3, 0, 1, 2], [1, 0, 0, 1]],
      "0": [[0.25, 0, 0.25, 0.5], [0, 0, 1, 2], [0, 1, 0, 0.5]],
      "3": [[0.5, 0.5, 0.125, 0.25], [3, 0, 1, 2], [0, 0, 1, 1]],
    });
    // What a text binds once for a draw tells glyphs apart: another outline, bold weight, distance range or mode.
    bindTextMaterialGlyph(glyphs[2]!, { ...textMaterialGlyphBinding(glyphs[2]!)!, stroke: 0.25 });
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 3 });
    bindTextMaterialGlyph(glyphs[2]!, { ...textMaterialGlyphBinding(glyphs[2]!)!, stroke: 0, weight: 0.1 });
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 3 });
    bindTextMaterialGlyph(glyphs[2]!, { ...textMaterialGlyphBinding(glyphs[2]!)!, weight: 0, distanceRange: 8 });
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 3 });
    bindTextMaterialGlyph(glyphs[2]!, { ...textMaterialGlyphBinding(glyphs[2]!)!, distanceRange: 0, mode: "msdf" });
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 3 });
    bindTextMaterialGlyph(glyphs[2]!, { ...textMaterialGlyphBinding(glyphs[2]!)!, mode: "bitmap", outlineColor: [1, 1, 1] });
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 3 });
    const other = RawTexture.CreateRGBATexture(new Uint8Array(64 * 64 * 4).fill(255), 64, 64, scene);
    // So does another atlas page, unless a draw may sample several: each glyph's vertices then say which is its own.
    bindTextMaterialGlyph(glyphs[2]!, { ...textMaterialGlyphBinding(glyphs[2]!)!, outlineColor: [0, 0, 0], atlas: other });
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 3 });
    compositor.mixTextures = true;
    expect(await drawsBothWays(context)).toEqual({ batched: 1, unbatched: 3 });
    batchAgain(context);
    const paged = drawnMeshes(() => layerDraws(engine, compositor, 1))[0]!;
    expect(drawBatchTextures(paged)).toEqual([atlas, other]);
    expect(Object.fromEntries(Object.entries(carried(paged, "batchAlpha")).map(([x, rule]) => [x, rule[3]]))).toEqual({ "-3": 0, "0": 0, "3": 1 });
    // An MSDF glyph's coverage reads the size of its one atlas: such glyphs of two atlases draw apart.
    for (const mesh of glyphs) bindTextMaterialGlyph(mesh, { ...textMaterialGlyphBinding(mesh)!, mode: "msdf", distanceRange: 8 });
    expect(await drawsBothWays(context)).toEqual({ batched: 2, unbatched: 3 });
    for (const mesh of glyphs) bindTextMaterialGlyph(mesh, { ...textMaterialGlyphBinding(mesh)!, mode: "bitmap", distanceRange: 0 });
    // A mesh that draws the text's Material without a glyph's binding has nothing a batch could carry for it.
    const bare = MeshBuilder.CreatePlane("bare", { size: 1 }, scene);
    bare.material = compiled.material;
    bare.position.set(0, 3, 0);
    batchAgain(context);
    await compositor.prepare("hud", () => {});
    const stats = emptyOverlayBatchStats();
    countOverlayBatches(stats, () => layerDraws(engine, compositor, 1));
    expect(stats).toMatchObject({ visuals: 4, batched: 3, alone: { other: 1, unmatched: 0 } });
    // The batch mesh that drew glyphs then draws other visuals without the glyphs' vertex data.
    const glyphBatch = drawnMeshes(() => layerDraws(engine, compositor, 1)).find((mesh) => mesh.name.startsWith("drawBatch"))!;
    expect(glyphBatch.isVerticesDataPresent("batchTextTint")).toBe(true);
    for (const mesh of [...glyphs, bare]) mesh.setEnabled(false);
    quad(scene, "a", -2, 0);
    quad(scene, "b", 2, 0);
    await compositor.prepare("hud", () => {});
    layerDraws(engine, compositor);
    expect(drawnMeshes(() => layerDraws(engine, compositor, 1))).toEqual([glyphBatch]);
    expect(["batchTextAtlasRect", "batchTextMaterialRect", "batchTextTint"].map((kind) => glyphBatch.isVerticesDataPresent(kind))).toEqual([false, false, false]);
  });

  it.each([
    { mixing: false, batched: 43 },
    { mixing: true, batched: 35 },
  ])("draws the Feature Test HUD in far fewer draws (several textures a draw: $mixing)", async ({ mixing, batched: expected }) => {
    const { engine, compositor, scene } = host({ mixing, canvas: SCENE_LAYER_HUD_CANVAS });
    const textures = new Map<string, RawTexture>();
    const texture = (guid: string) => {
      let found = textures.get(guid);
      if (!found) textures.set(guid, (found = RawTexture.CreateRGBATexture(new Uint8Array(64 * 64 * 4).fill(255), 64, 64, scene)));
      return found;
    };
    // Tinted backgrounds draw an authored Material, as the Feature Test's do: those never batch.
    buildSceneLayerHud(scene, { texture, panelMaterial: new StandardMaterial("overlay", scene) });
    await compositor.prepare("hud", () => {});
    const meshes = scene.meshes.length;
    // Batching is on for every Scene Layer.
    const batched = layerDraws(engine, compositor);
    setSceneDrawBatching(scene, false);
    const unbatched = layerDraws(engine, compositor);
    // The unevenly scaled cards' and the turned widgets' unlit visuals batch with the rest, as do texts of different
    // colours: each visual carries its own pose, colour and tint.
    expect({ batched, unbatched }).toEqual({ batched: expected, unbatched: 195 });
    // Batch meshes join no Scene list: nothing culls, picks, probes or counts them.
    expect(scene.meshes).toHaveLength(meshes);
    await compositor.dispose();
  });

  it("draws visuals of different small images in one draw, from the layer's shared page", async () => {
    const { engine, compositor, scene } = host({ webgl2: true });
    const edges = [16, 32, 8];
    const sprites = edges.map((edge, index) => sprite(scene, `sprite${index}`, -2 + index * 2, layerImage(scene, edge)));
    // One shows a frame of its image, as an animated sprite does.
    setSpriteQuadUvs(sprites[1]!, { u0: 0.5, v0: 0.25, u1: 0.75, v1: 0.5 });
    await compositor.prepare("hud", () => {});
    // The frame that first draws them asks for their cells, in its draw order: each still samples its own texture.
    expect(new Set(drawnMeshes(() => layerDraws(engine, compositor, 1)))).toEqual(new Set(sprites));
    expect(sceneImagePages(scene)).toEqual({ images: 3, drawn: 0 });
    // From the next frame on, one draw samples the page.
    const drawn = drawnMeshes(() => layerDraws(engine, compositor, 1));
    expect(drawn).toHaveLength(1);
    const batch = drawn[0]!;
    expect(sprites).not.toContain(batch);
    expect(sampledBy(batch)).toEqual({ "-2": "layer-image-atlas:alpha", "0": "layer-image-atlas:alpha", "2": "layer-image-atlas:alpha" });
    expect(sceneImagePages(scene)).toEqual({ images: 3, drawn: 3 });
    // Each member carries its image's size (negative: its texture repeats, as a loaded image's does) and where its
    // cell starts: cells sit side by side on the first shelf in the order asked for.
    const order = [0, 1, 2];
    const starts = order.map((_sprite, index) => order.slice(0, index).reduce((sum, before) => sum + edges[before]!, 0));
    expect(batchGrids(batch)).toEqual(Object.fromEntries(order.map((index, place) => [String(-2 + index * 2), [-edges[index]!, -edges[index]!, starts[place]!, 0]])));
    // Its UVs are its own, a frame of its image included: the texel they fall in is found from them, as in its own draw.
    const uvs = new Map<number, number[]>();
    const all = batch.getVerticesData("uv")!, rows = batch.getVerticesData("batchWorld0")!;
    for (let vertex = 0; vertex < 12; vertex += 1) uvs.set(rows[vertex * 4 + 3]!, [...(uvs.get(rows[vertex * 4 + 3]!) ?? []), all[vertex * 2]!, all[vertex * 2 + 1]!]);
    expect(Object.fromEntries(uvs)).toEqual({ "-2": [0, 1, 1, 1, 1, 0, 0, 0], "0": [0.5, 0.25, 0.75, 0.25, 0.75, 0.5, 0.5, 0.5], "2": [0, 1, 1, 1, 1, 0, 0, 0] });
    // The members keep their own bindings: a draw of one alone is as it was.
    for (const mesh of sprites) expect(unlitBinding(mesh).texture!.name).not.toContain("layer-image-atlas");
    expect(layerDraws(engine, compositor)).toBe(1);
    await compositor.dispose();
  });

  it("carries each member's own texel grid in a batch of one texture, with no cell", async () => {
    const { engine, compositor, scene } = host();
    // No page here (the engine reads no texels by index): two sprites of one nearest image still share a draw.
    const texture = layerImage(scene, 32);
    texture.wrapU = Texture.CLAMP_ADDRESSMODE;
    sprite(scene, "left", -2, texture);
    sprite(scene, "right", 2, texture);
    await compositor.prepare("hud", () => {});
    layerDraws(engine, compositor, 1);
    const drawn = drawnMeshes(() => layerDraws(engine, compositor, 1));
    expect(drawn).toHaveLength(1);
    expect(unlitBinding(drawn[0]!).texture).toBe(texture);
    // As each member's own draw binds it: 1 where the texture clamps and -1 where it repeats, over the whole of the
    // texture (a negative origin), whose size the sampler gives.
    expect(batchGrids(drawn[0]!)).toEqual({ "-2": [1, -1, -1, -1], "2": [1, -1, -1, -1] });
    // A filtered texture has no grid: the sampler takes its lookups as they are.
    texture.updateSamplingMode(Texture.BILINEAR_SAMPLINGMODE);
    expect(batchGrids(drawnMeshes(() => layerDraws(engine, compositor, 1))[0]!)).toEqual({ "-2": [0, 0, -1, -1], "2": [0, 0, -1, -1] });
    await compositor.dispose();
  });

  it("keeps a visual on its own texture when a lookup on the page would not read what its own texture gives", async () => {
    const { engine, compositor, scene } = host({ webgl2: true, mixing: true });
    const names = ["plain", "tiled", "moved", "filtered", "mirrored", "other"];
    const sprites = names.map((name, index) => sprite(scene, name, -5 + index * 2, layerImage(scene, 16)));
    const [, tiled, moved, filtered, mirrored] = sprites as [Mesh, Mesh, Mesh, Mesh, Mesh, Mesh];
    // Repeats its image twice across: the texel is found within the image, as its own texture's sampler wraps it.
    setSpriteQuadUvs(tiled, { u0: 0, v0: 0, u1: 2, v1: 1 });
    // A texture offset moves every lookup, which the page's own matrix would not.
    (unlitBinding(moved).texture as Texture).uOffset = 0.25;
    // Filtered lookups blend neighbouring texels, a cell's neighbours on the page.
    (unlitBinding(filtered).texture as Texture).updateSamplingMode(Texture.BILINEAR_SAMPLINGMODE);
    // A mirrored repeat is the sampler's alone.
    unlitBinding(mirrored).texture!.wrapU = Texture.MIRROR_ADDRESSMODE;
    await compositor.prepare("hud", () => {});
    layerDraws(engine, compositor, 1);
    const drawn = drawnMeshes(() => layerDraws(engine, compositor, 1));
    // Three share the page, the tiled one among them; the filtered and the mirrored one draw with them, from their own
    // textures. The moved one draws itself: a batch has no texture matrix a member.
    expect(drawn).toHaveLength(2);
    expect(drawn.filter((mesh) => sprites.includes(mesh))).toEqual([moved]);
    const batch = drawn.find((mesh) => !sprites.includes(mesh))!;
    unlitBinding(filtered).texture!.name = "filtered";
    unlitBinding(mirrored).texture!.name = "mirrored";
    expect(sampledBy(batch)).toEqual({ "-5": "layer-image-atlas:alpha", "-3": "layer-image-atlas:alpha", "1": "filtered", "3": "mirrored", "5": "layer-image-atlas:alpha" });
    expect(batchGrids(batch)).toMatchObject({ "1": [0, 0, -1, -1], "3": [0, 0, -1, -1] });
    // The page holds the images that are drawn from it, and no other.
    expect(sceneImagePages(scene)).toEqual({ images: 3, drawn: 3 });
    await compositor.dispose();
  });

  it("shares a draw between images whose textures differ in alpha, which goes with the vertices", async () => {
    const { engine, compositor, scene } = host({ webgl2: true, mixing: true });
    const sprites = [0, 1, 2, 3].map((index) => sprite(scene, `sprite${index}`, -3 + index * 2, layerImage(scene, 16)));
    for (const index of [1, 3]) unlitBinding(sprites[index]).texture!.hasAlpha = false;
    await compositor.prepare("hud", () => {});
    layerDraws(engine, compositor, 1);
    const drawn = drawnMeshes(() => layerDraws(engine, compositor, 1));
    expect(drawn).toHaveLength(1);
    // The shared page is one texture, however its images' own count their alpha (the third of the alpha rule).
    expect(drawBatchTextures(drawn[0]!)!.map((texture) => texture?.name ?? null)).toEqual(["layer-image-atlas:alpha"]);
    expect(Object.fromEntries(Object.entries(carried(drawn[0]!, "batchAlpha")).map(([x, rule]) => [x, rule[2]]))).toEqual({ "-3": 1, "-1": 0, "1": 1, "3": 0 });
    // Without mixing, the page with alpha and the page without are two textures to it, and the picture is the same.
    compositor.mixTextures = false;
    for (let frame = 0; frame < 4; frame += 1) layerDraws(engine, compositor, 1);
    const apart = drawnMeshes(() => layerDraws(engine, compositor, 1));
    expect(apart).toHaveLength(2);
    expect(apart.map((mesh) => Object.fromEntries(Object.entries(carried(mesh, "batchAlpha")).map(([x, rule]) => [x, rule[2]])))).toEqual([{ "-3": 1, "1": 1 }, { "-1": 0, "3": 0 }]);
    await compositor.dispose();
  });

  /** A filtered texture of its own name, as a glyph page or a large image is. */
  function filtered(scene: Scene, name: string): RawTexture {
    const texture = RawTexture.CreateRGBATexture(new Uint8Array(8 * 8 * 4).fill(255), 8, 8, scene, false, false, Texture.BILINEAR_SAMPLINGMODE);
    texture.name = name;
    return texture;
  }

  /** The members a frame's draws drew, in the order they drew, by where they stand: a batch's by its indices. */
  function paintOrder(drawn: readonly Mesh[]): number[] {
    return drawn.flatMap((mesh) => {
      if (!isDrawBatchMesh(mesh)) return [Math.fround(mesh.position.x)];
      const places = mesh.getVerticesData("batchWorld0")!, order: number[] = [];
      for (const vertex of Array.from(mesh.getIndices()!).slice(0, mesh.subMeshes[0]!.indexCount)) {
        const x = places[vertex * 4 + 3]!;
        if (order.at(-1) !== x) order.push(x);
      }
      return order;
    });
  }

  it("samples up to four textures in a draw, and splits more over draws that keep the paint order", async () => {
    const { engine, compositor, scene } = host({ mixing: true });
    const textures = ["a", "b", "c", "d", "e"].map((name) => filtered(scene, name));
    // Side by side, five textures take two draws.
    const row = textures.map((texture, index) => sprite(scene, `row${index}`, -4 + index * 2, texture));
    await compositor.prepare("hud", () => {});
    const apart = drawnMeshes(() => layerDraws(engine, compositor, 1));
    expect(apart).toHaveLength(2);
    expect(sampledBy(apart[0]!)).toEqual({ "-4": "a", "-2": "b", "0": "c", "2": "d" });
    expect(apart[1]).toBe(row[4]);
    // Piled up, each over the one before, the last of the first's texture again: it draws after the fifth.
    const places = [0, 0.125, 0.25, 0.375, 0.5, 0.625];
    const pile = [...row, sprite(scene, "again", 0, textures[0]!)];
    pile.forEach((mesh, index) => mesh.position.set(places[index]!, 0, 0.5 - index * 0.05));
    await compositor.prepare("hud", () => {});
    layerDraws(engine, compositor);
    const piled = drawnMeshes(() => layerDraws(engine, compositor, 1));
    expect(piled).toHaveLength(3);
    expect(paintOrder(piled)).toEqual(places);
    // Without the fifth between them all share one draw, still in their order.
    row[4]!.setEnabled(false);
    const whole = drawnMeshes(() => layerDraws(engine, compositor, 1));
    expect(whole).toHaveLength(1);
    expect(paintOrder(whole)).toEqual([0, 0.125, 0.25, 0.375, 0.625]);
    expect(sampledBy(whole[0]!)).toEqual({ "0": "a", "0.125": "b", "0.25": "c", "0.375": "d", "0.625": "a" });
  });

  it("draws visuals whose texture still loads, or that one draw cannot sample beside the others, apart", async () => {
    const { engine, compositor, scene } = host({ mixing: true });
    const [a, b, loading] = ["a", "b", "loading"].map((name) => filtered(scene, name)) as [RawTexture, RawTexture, RawTexture];
    // One GPU texture, repeated by one of its objects and clamped by the other: a draw samples it one way.
    const clamped = new BaseTexture(engine, a.getInternalTexture());
    clamped.name = "clamped";
    a.wrapU = Texture.WRAP_ADDRESSMODE;
    clamped.wrapU = Texture.CLAMP_ADDRESSMODE;
    clamped.wrapV = a.wrapV;
    [a, b, clamped, loading].forEach((texture, index) => { sprite(scene, texture.name, -3 + index * 2, texture as RawTexture); });
    const frame = () => drawnMeshes(() => layerDraws(engine, compositor, 1)).map((mesh) => isDrawBatchMesh(mesh) ? sampledBy(mesh) : mesh.name);
    await compositor.prepare("hud", () => {});
    layerDraws(engine, compositor);
    expect(frame()).toEqual([{ "-3": "a", "-1": "b", "3": "loading" }, "clamped"]);
    // Loaded again, it holds up its own draw alone.
    loading.getInternalTexture()!.isReady = false;
    expect(frame()).toEqual([{ "-3": "a", "-1": "b" }, "clamped", "loading"]);
    loading.getInternalTexture()!.isReady = true;
    expect(frame()).toEqual([{ "-3": "a", "-1": "b", "3": "loading" }, "clamped"]);
  });

  it("draws each batch from its members' own textures while the shared page is off", async () => {
    const { engine, compositor, scene } = host({ webgl2: true, mixing: true });
    const sprites = [0, 1, 2].map((index) => sprite(scene, `sprite${index}`, -2 + index * 2, layerImage(scene, 16)));
    await compositor.prepare("hud", () => {});
    expect(layerDraws(engine, compositor)).toBe(1);
    setSceneImagePages(scene, false);
    expect(sceneImagePages(scene)).toEqual({ images: 0, drawn: 0 });
    const batches = () => drawnMeshes(() => layerDraws(engine, compositor, 1)).map(drawBatchTextures);
    expect(batches()).toEqual([[...sprites.map((mesh) => unlitBinding(mesh).texture)]]);
    setSceneImagePages(scene, true);
    layerDraws(engine, compositor);
    expect(batches().map((textures) => textures!.map((texture) => texture?.name ?? null))).toEqual([["layer-image-atlas:alpha"]]);
    await compositor.dispose();
  });

  it("shares a draw between images and compressed textures, whose rows are stored from the top, with their UVs turned over", async () => {
    const { engine, compositor, scene } = host({ webgl2: true, mixing: true });
    const flip = (texture: RawTexture) => { texture.vScale = -1; texture.vOffset = 1; return texture; };
    const sprites = [layerImage(scene, 512), flip(layerImage(scene, 512)), flip(layerImage(scene, 16))].map((image, index) => sprite(scene, `sprite${index}`, -2 + index * 2, image));
    await compositor.prepare("hud", () => {});
    layerDraws(engine, compositor);
    const matrices = vi.spyOn(Effect.prototype, "setMatrix");
    const [batch, ...others] = drawnMeshes(() => layerDraws(engine, compositor, 1));
    expect(others).toEqual([]);
    // The shared page takes no compressed texture.
    expect(drawBatchTextures(batch!)).toEqual(sprites.map((mesh) => unlitBinding(mesh).texture));
    const uvs = Array.from(batch!.getVerticesData(VertexBuffer.UVKind)!);
    const own = sprites.flatMap((mesh, index) => Array.from(mesh.getVerticesData(VertexBuffer.UVKind)!, (value, at) => index > 0 && at % 2 === 1 ? 1 - value : value));
    expect(uvs.slice(0, own.length)).toEqual(own);
    expect(matrices.mock.calls.filter(([name]) => name === "unlitTextureMatrix").map(([, matrix]) => Array.from(matrix.asArray()).join()).filter((matrix) => matrix !== "1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1")).toEqual([]);
    // One whose matrix does more than that keeps to its own draw.
    flip(unlitBinding(sprites[1]!).texture as RawTexture).uOffset = 0.25;
    expect(layerDraws(engine, compositor, 2)).toBe(2);
    expect(sceneDrawBatchWork(scene)).toMatchObject({ mismatches: 0 });
    await compositor.dispose();
  });

  it("draws an inventory of twelve compressed icons in three", async () => {
    const { engine, compositor, scene } = host({ webgl2: true, mixing: true });
    for (let index = 0; index < 12; index += 1) {
      const icon = layerImage(scene, 16);
      icon.vScale = -1; icon.vOffset = 1;
      sprite(scene, `icon${index}`, -5.5 + index, icon).scaling.setAll(0.5);
    }
    await compositor.prepare("hud", () => {});
    expect(layerDraws(engine, compositor)).toBe(3);
    await compositor.dispose();
  });

  it("draws with the program of as many textures as a batch samples, asked for before the layer first shows", async () => {
    const key = { textured: true, backFaceCulling: true, fog: true, role: "world" } as const;
    const { engine, compositor, scene } = host({ webgl2: true, mixing: true });
    engine.getCaps().parallelShaderCompile = { COMPLETION_STATUS_KHR: 0x91b1 };
    const images = [0, 1, 2].map(() => layerImage(scene, 16));
    setSceneImagePages(scene, false);
    const sprites = [0, 1, 2].map((index) => sprite(scene, `sprite${index}`, -2 + index * 2, images[index]!));
    await compositor.prepare("hud", () => {});
    const programs = () => Object.keys((engine as unknown as { _compiledEffects: object })._compiledEffects).sort(), warmed = programs();
    const batch = (drawn = drawnMeshes(() => layerDraws(engine, compositor, 1))[0]!) =>
      ({ textures: drawBatchTextures(drawn)!.length, samplers: drawBatchDefined(drawnProgram(drawn.subMeshes[0]!)!.effect.defines) });
    layerDraws(engine, compositor);
    expect(batch()).toEqual({ textures: 3, samplers: 3 });
    // One image for all, and then two: each reads as many as there are.
    const show = (...of: number[]) => sprites.forEach((mesh, index) => { setUnlitMaterial(mesh, key, { ...unlitBinding(mesh), texture: images[of[index]!]! }); });
    show(1, 1, 1);
    layerDraws(engine, compositor, 1);
    expect(batch()).toEqual({ textures: 1, samplers: 1 });
    show(0, 1, 1);
    layerDraws(engine, compositor, 1);
    expect(batch()).toEqual({ textures: 2, samplers: 2 });
    // `layerdebug mixtextures off`: one texture a draw, and back.
    compositor.mixTextures = false;
    expect(layerDraws(engine, compositor, 1)).toBe(2);
    compositor.mixTextures = true;
    expect([layerDraws(engine, compositor, 1), batch().textures]).toEqual([1, 2]);
    // Nothing compiled for it since the layer was prepared.
    expect(programs()).toEqual(warmed);
    expect(sceneDrawBatchWork(scene)).toMatchObject({ mismatches: 0 });
    await compositor.dispose();
  });

  it("reads one texture a draw unless told otherwise, and asks for no program of more, whatever the layer comes to show", async () => {
    const { engine, compositor, scene } = host();
    engine.getCaps().parallelShaderCompile = { COMPLETION_STATUS_KHR: 0x91b1 };
    const create = vi.spyOn(engine, "createEffect");
    /** How many textures each batch program asked for since the last call samples. */
    const asked = () => create.mock.calls.splice(0).map(([, options]) => drawBatchDefined((options as { defines: string }).defines)).filter((count) => count > 0);
    const textures = ["a", "b", "c", "d"].map((name) => filtered(scene, name));
    const row = Array.from({ length: 8 }, (_, index) => sprite(scene, `row${index}`, -7 + index * 2, textures[index % 4]!));
    row.slice(4).forEach((mesh) => mesh.setEnabled(false));
    await compositor.prepare("hud", () => {});
    expect(compositor.mixTextures).toBe(false);
    // Four images, a draw each.
    expect(layerDraws(engine, compositor)).toBe(4);
    // More visuals of each, an authored Material's and a text's on two pages: two to a draw, whatever their number.
    row.slice(4).forEach((mesh) => mesh.setEnabled(true));
    expect(layerDraws(engine, compositor)).toBe(4);
    const panels = await authoredOverlay(scene);
    for (const x of [-4, 4]) {
      const panel = MeshBuilder.CreatePlane(`panel${x}`, { size: 1 }, scene);
      panel.material = panels;
      panel.position.set(x, 4, 0);
    }
    const lowered = lowerMaterialDocument(createDefaultMaterialDocument("text", "text"));
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const text = compileMaterialPlan(lowered.plan, { scene, name: "authoredText", overlay: true });
    if (!text.ok) throw new Error(JSON.stringify(text.diagnostics));
    expect(await text.ready).toEqual([]);
    for (let index = 0; index < 4; index += 1) {
      const glyph = MeshBuilder.CreatePlane(`glyph${index}`, { size: 1 }, scene);
      glyph.material = text.material;
      glyph.position.set(-6 + index * 4, -4, 0);
      bindTextMaterialGlyph(glyph, { atlas: textures[index % 2]!, mode: "bitmap", color: [1, 1, 1], outlineColor: [0, 0, 0], stroke: 0, weight: 0, distanceRange: 0, atlasRect: [0, 0, 1, 1], materialRect: [0, 0, 1, 1] });
    }
    await compositor.prepare("hud", () => {});
    expect(layerDraws(engine, compositor)).toBe(4 + 1 + 2);
    row.forEach((mesh, index) => { setUnlitMaterial(mesh, { textured: true, backFaceCulling: true, fog: true, role: "world" }, { ...unlitBinding(mesh), texture: textures[index % 3]! }); });
    expect(layerDraws(engine, compositor)).toBe(3 + 1 + 2);
    const alone = asked();
    expect(alone.length).toBeGreaterThan(2);
    expect(new Set(alone)).toEqual(new Set([1]));
    // `layerdebug mixtextures on`: now they do.
    compositor.mixTextures = true;
    expect(layerDraws(engine, compositor)).toBe(3);
    expect(new Set(asked())).toEqual(new Set([2, 3]));
    await compositor.dispose();
  });

  it("asks ahead for the very program Babylon's gate asks for at the first shared draw, a lit Material's uniform buffers with it", async () => {
    const { engine, compositor, scene } = host();
    engine.getCaps().parallelShaderCompile = { COMPLETION_STATUS_KHR: 0x91b1 };
    const material = await authoredOverlay(scene, (document) => { document.shadingModel = "pbr"; });
    for (const x of [-2, 2]) {
      const panel = MeshBuilder.CreatePlane(`panel${x}`, { size: 1 }, scene);
      panel.material = material;
      panel.position.x = x;
    }
    type Names = { attributes: string[]; uniformsNames: string[]; uniformBuffersNames: string[]; samplers: string[]; defines: string };
    const create = vi.spyOn(engine, "createEffect");
    /** What each batch program was asked for with since the last call: the first to ask makes it, for every later one. */
    const asked = () => create.mock.calls.splice(0).map(([, options]) => options as Names).filter(({ defines }) => drawBatchDefined(defines) > 0)
      .map(({ attributes, uniformsNames, uniformBuffersNames, samplers, defines }) => ({ defines, attributes: [...attributes].sort(), uniforms: [...uniformsNames].sort(), buffers: [...uniformBuffersNames].sort(), samplers: [...samplers].sort() }));
    await compositor.prepare("hud", () => {});
    const ahead = asked();
    expect(layerDraws(engine, compositor)).toBe(1);
    expect(ahead).toHaveLength(1);
    // A buffer left out is a WebGL error at the draw, which this Engine cannot raise.
    expect(ahead[0]!.buffers).toContain("HapticLights");
    expect(asked()[0]).toEqual(ahead[0]);
    await compositor.dispose();
  });

  it.each([true, false])("asks for its batches' programs behind what the Engine compiles already, as it has room (a driver that compiles in parallel: %s)", async (parallel) => {
    const { engine, compositor, scene } = host({ webgl2: true, mixing: true });
    if (parallel) engine.getCaps().parallelShaderCompile = { COMPLETION_STATUS_KHR: 0x91b1 };
    const ready = Effect.prototype.isReady;
    let linking = /LEVEL_PROGRAM|HAPTIC_BATCH/;
    vi.spyOn(Effect.prototype, "isReady").mockImplementation(function (this: Effect) { return !(parallel && linking.test(this.defines)) && ready.call(this); });
    // Three of the world's programs, which the load waits for.
    for (let index = 0; index < 3; index += 1) engine.createEffect({ vertex: "world", fragment: "world", vertexSource: "void main() {}", fragmentSource: "void main() {}" },
      { attributes: [], uniformsNames: [], uniformBuffersNames: [], samplers: [], defines: `#define LEVEL_PROGRAM${index}`, fallbacks: null, onCompiled: null, onError: null } as never, engine);
    setSceneImagePages(scene, false);
    for (let index = 0; index < 4; index += 1) sprite(scene, `sprite${index}`, -3 + index * 2, layerImage(scene, 16));
    /** How many textures each batch program asked for so far samples. */
    const asked = () => Object.values((engine as unknown as { _compiledEffects: Record<string, Effect> })._compiledEffects).map((effect) => drawBatchDefined(effect.defines)).filter((count) => count > 0).sort();
    await compositor.prepare("hud", () => {});
    // Four may be pending at once.
    expect(asked()).toEqual(parallel ? [1] : []);
    // The draw itself asks for the one it needs; meanwhile each sprite draws on its own.
    expect(layerDraws(engine, compositor)).toBe(parallel ? 4 : 1);
    expect(asked()).toEqual(parallel ? [1, 4] : [4]);
    // The world's are done: the others follow in the next frames.
    linking = /HAPTIC_BATCH/;
    layerDraws(engine, compositor);
    expect(asked()).toEqual(parallel ? [1, 2, 3, 4] : [4]);
    linking = /(?!)/;
    expect(layerDraws(engine, compositor)).toBe(1);
    await compositor.dispose();
  });

  it("binds a page batch's values as its first member binds them now, and gives the page back with the batcher", async () => {
    const { engine, compositor, scene } = host({ webgl2: true });
    const key = { textured: true, backFaceCulling: true, fog: true, role: "world" } as const;
    const before = managedRenderReservations(engine).reservedBytes;
    const sprites = [0, 1].map((index) => sprite(scene, `sprite${index}`, -2 + index * 4, layerImage(scene, 16)));
    await compositor.prepare("hud", () => {});
    layerDraws(engine, compositor, 1);
    const values = (mesh: Mesh) => ({ ...unlitBinding(mesh), texture: unlitBinding(mesh).texture!.name });
    const cutout = drawnMeshes(() => layerDraws(engine, compositor, 1));
    expect(cutout.map(values)).toEqual([
      { texture: "layer-image-atlas:alpha", color: [1, 1, 1], alpha: 1, cutoff: 0.4, blend: false, textureAlpha: true },
    ]);
    // The sprites now blend and read no alpha from their textures: the same batch mesh draws them so.
    for (const mesh of sprites)
      setUnlitMaterial(mesh, key, { texture: unlitBinding(mesh).texture, color: [1, 0.5, 0.25], alpha: 0.5, cutoff: 0, blend: true, textureAlpha: false });
    const blended = drawnMeshes(() => layerDraws(engine, compositor, 1));
    expect(blended).toEqual(cutout);
    expect(blended.map(values)).toEqual([
      { texture: "layer-image-atlas:alpha", color: [1, 0.5, 0.25], alpha: 0.5, cutoff: 0, blend: true, textureAlpha: false },
    ]);
    // The page is the batcher's: 512 × 512 texels of four bytes on the ledger while it batches.
    expect(managedRenderReservations(engine).reservedBytes - before).toBe(512 * 512 * 4);
    setSceneDrawBatching(scene, false);
    await Promise.resolve();
    expect(managedRenderReservations(engine).reservedBytes).toBe(before);
    await compositor.dispose();
  });

  it("parts a batch around a still draw it cannot take in, in the frame that draw's bounds alone are replaced", async () => {
    const { engine, compositor, scene } = host();
    quad(scene, "a", 0, 0, { z: 0.9 });
    const panel = MeshBuilder.CreatePlane("panel", { size: 1 }, scene);
    panel.material = new StandardMaterial("panel", scene);
    panel.material.alpha = 0.5;
    panel.position.set(4, 0, 0.5);
    quad(scene, "c", 1.2, 0, { z: 0.1 });
    await compositor.prepare("hud", () => {});
    const drawn = () => drawnMeshes(() => layerDraws(engine, compositor, 1)).map((mesh) => mesh.name);
    layerDraws(engine, compositor);
    // The panel, between them in the paint order, covers neither: they share a draw.
    expect(drawn().sort()).toEqual(["drawBatch:0", "panel"]);
    // Reaching over both, it draws between them.
    panel.setBoundingInfo(new BoundingInfo(new Vector3(-5, -1, 0), new Vector3(1, 1, 0), panel.getWorldMatrix()));
    expect(drawn()).toEqual(["a", "panel", "c"]);
    expect(sceneDrawBatchWork(scene)).toMatchObject({ heals: 0 });
  });

  describe("keeping its work between frames", () => {
    beforeEach(() => verifyRetainedOverlayBatches(true));
    afterEach(() => verifyRetainedOverlayBatches(false));

    /**
     * A layer of two passes: four blended quads under one layout clip, which share a draw, and two cut-out sprites of
     * small images on the shared page, which share one once the page holds both.
     */
    async function retainedLayer() {
      const context = host({ webgl2: true });
      const { engine, compositor, scene } = context;
      const clip = { x: 0, y: 0, width: 16, height: 4 };
      const quads = [-6, -3, 0, 3].map((x, index) => {
        const root = new Mesh(`actor-${index + 1}`, scene);
        const mesh = quad(scene, `actor-${index + 1}|quad`, x, 0);
        mesh.parent = root;
        return mesh;
      });
      const layout = new OverlayLayoutRenderer(() => scene);
      const applyClip = (rect: typeof clip | null) => layout.apply({
        type: "sceneLayerLayout", layerId: "hud",
        entries: quads.map((_mesh, index) => ({ slotId: index + 1, actorId: `actor-${index + 1}`, rect: rect ?? clip, clip: rect && { ...rect }, scrollAncestors: [] })),
      });
      applyClip(clip);
      const sprites = [0, 1].map((index) => sprite(scene, `sprite${index}`, -2 + index * 4, layerImage(scene, 16)));
      // On the default sorting layer, as a layer's sprites draw: the world group's cut-out pass, after the 2D group's.
      for (const mesh of sprites) { mesh.position.y = 3; mesh.renderingGroupId = RENDERING_GROUP.world; }
      await compositor.prepare("hud", () => {});
      /**
       * What the batcher did while `run` ran: members skipped outright, members read again, members on the full path,
       * passes grouped again. Every pass past the first frame is checked against the full path, with no mismatch.
       */
      const work = async (run: () => unknown) => {
        const before = sceneDrawBatchWork(scene)!;
        await run();
        const after = sceneDrawBatchWork(scene)!;
        expect(after.mismatchDetails).toEqual([]);
        const retainedPasses = after.retainedPasses + after.regroupedPasses - before.retainedPasses - before.regroupedPasses;
        expect(after.checkedPasses - before.checkedPasses).toBe(retainedPasses);
        expect(retainedPasses + after.fullPasses - before.fullPasses).toBe(2);
        return {
          skipped: after.skippedMembers - before.skippedMembers, reread: after.rereadMembers - before.rereadMembers,
          full: after.fullMembers - before.fullMembers, regrouped: after.regroupedPasses - before.regroupedPasses,
        };
      };
      const frame = () => layerDraws(engine, compositor, 1);
      return { ...context, quads, sprites, applyClip, work, frame };
    }

    /** Six members in two passes, none of them read again, neither pass grouped again. */
    const unchanged = { skipped: 6, reread: 0, full: 0, regrouped: 0 };
    const counts = (skipped: number, reread: number, full: number, regrouped: number) => ({ skipped, reread, full, regrouped });

    it("skips every member while nothing changes, and reads every member again when the shared page first holds images", async () => {
      const { work, frame, scene } = await retainedLayer();
      // The first frame takes the full path, asks the page for the two images and draws them from their own textures.
      expect(await work(frame)).toEqual(counts(0, 0, 6, 0));
      // The page holds them now: every member is read again; the sprites' pass (drawn after the quads') groups again
      // (they sample one texture) and shares a draw on a new batch mesh.
      expect(await work(() => expect(drawnMeshes(frame).map((mesh) => mesh.name)).toEqual(["drawBatch:0", "drawBatch:1"])))
        .toEqual(counts(0, 6, 0, 1));
      expect(sceneImagePages(scene)).toEqual({ images: 2, drawn: 2 });
      for (let index = 0; index < 3; index += 1) expect(await work(() => expect(frame()).toBe(2))).toEqual(unchanged);
    });

    it("reads a member again in the frame its style, colour or vertices change, and groups again only for its bounds", async () => {
      const { work, frame, quads, sprites } = await retainedLayer();
      frame();
      frame();
      // A style tween (`applyOverlayVisualStyle`): the quad is read again and its batch refills.
      applyOverlayVisualStyle(quads[1]!, { tint: [0.9, 0.1, 0.1, 0.5], opacity: 0.25 });
      expect(await work(frame)).toEqual(counts(5, 1, 0, 0));
      expect(await work(frame)).toEqual(unchanged);
      // A colour written into the sprite's binding in place (`updateUnlitBinding`).
      updateUnlitBinding(unlitBinding(sprites[0]), { color: [0.5, 1, 1] });
      expect(await work(frame)).toEqual(counts(5, 1, 0, 0));
      expect(await work(frame)).toEqual(unchanged);
      // An animation frame rewrites the sprite's UV array (a notified geometry update).
      setSpriteQuadUvs(sprites[1]!, { u0: 0.5, v0: 0, u1: 0.75, v1: 0.25 });
      expect(await work(frame)).toEqual(counts(5, 1, 0, 0));
      expect(await work(frame)).toEqual(unchanged);
      // A resize rewrites its positions: when the resized member overlaps no other batch, its batch refills without regrouping.
      setSpriteQuadSize(sprites[1]!, 1, 0.5, { x: 0, y: 0 });
      expect(await work(frame)).toEqual(counts(5, 1, 0, 0));
      expect(await work(frame)).toEqual(unchanged);
    });

    it("skips regrouping on isolated member moves, and groups again on cross-batch overlap, clip, camera or render size changes", async () => {
      const { work, frame, engine, compositor, scene, quads, applyClip } = await retainedLayer();
      // In front of the others: it draws last.
      quads[2]!.position.z = -0.01;
      frame();
      frame();
      // Moving within an isolated region skips regrouping (verified identical against full path).
      quads[2]!.position.x += 0.5;
      expect(await work(frame)).toEqual(counts(5, 1, 0, 0));
      expect(await work(frame)).toEqual(unchanged);
      // Adding a quad of another visibility creates a second batch; moving the quad in front onto it triggers regrouping.
      const separate = quad(scene, "separate", 8, 0);
      separate.visibility = 0.5;
      expect(await work(frame)).toEqual(counts(6, 1, 0, 1));
      quads[2]!.position.x = 8;
      expect(await work(frame)).toEqual(counts(6, 1, 0, 1));
      separate.dispose();
      expect(await work(frame)).toEqual(counts(6, 0, 0, 1));
      // The clip's refresh names each quad drawing through it; its pixels go with the vertices, so the batches stay.
      applyClip({ x: 0, y: 0, width: 15, height: 4 });
      expect(await work(frame)).toEqual(counts(2, 4, 0, 0));
      expect(await work(frame)).toEqual(unchanged);
      // Moved, zoomed and rolled, the layer's camera projects every member elsewhere: both passes group again, and no
      // member is read again.
      for (const camera of [{ x: 1.5, y: -0.75, rotation: 0, zoom: 1 }, { x: 1.5, y: -0.75, rotation: 0, zoom: 1.5 }, { x: 1.5, y: -0.75, rotation: 0.3, zoom: 1.5 }]) {
        compositor.setCamera("hud", camera);
        expect(await work(frame)).toEqual(counts(6, 0, 0, 2));
        expect(await work(frame)).toEqual(unchanged);
      }
      // Two pixels are another distance in NDC at another render size.
      vi.spyOn(engine, "getRenderWidth").mockReturnValue(1000);
      await compositor.prepare("hud", () => {});
      expect(await work(frame)).toEqual(counts(6, 0, 0, 2));
      expect(await work(frame)).toEqual(unchanged);
    });

    it("cuts each member to what its clip leaves in the frame the clip, the member, the camera or the output's size changes", async () => {
      const { work, frame, engine, compositor, quads, applyClip } = await retainedLayer();
      frame();
      frame();
      let batch: Mesh | undefined;
      const clips = async () => {
        let drawn: Mesh[] = [];
        await work(() => { drawn = drawnMeshes(frame); });
        // The quads' batch, which keeps its mesh throughout: the sprites' has no quad.
        const quadBatch = drawn.find((mesh) => mesh.name.startsWith("drawBatch") && mesh.material === quads[0]!.material)!;
        expect((batch ?? quadBatch).name).toBe(quadBatch.name);
        batch = quadBatch;
        return carried(quadBatch, "batchClip");
      };
      const uncut = { "-6": UNCUT, "-3": UNCUT, "0": UNCUT, "3": UNCUT };
      // A unit is 40 pixels, the middle at (640, 360): the clip holds every quad, half a unit to each side of its middle.
      expect(await clips()).toEqual(uncut);
      // Its left end moves over the first quad, at -6.
      applyClip({ x: 2, y: 0, width: 16, height: 4 });
      expect(await clips()).toEqual({ ...uncut, "-6": [400, 280, 1040, 440] });
      // The clip stays where it is and a quad scrolls out of its top, and back in.
      quads[1]!.position.y = 2;
      expect(await clips()).toEqual({ ...uncut, "-6": [400, 280, 1040, 440], "-3": [400, 280, 1040, 440] });
      quads[1]!.position.y = 0;
      expect(await clips()).toEqual({ ...uncut, "-6": [400, 280, 1040, 440] });
      // The camera moves a unit to the right with no quad read again: the same quad, other pixels.
      compositor.setCamera("hud", { x: 1, y: 0, rotation: 0, zoom: 1 });
      expect(await clips()).toEqual({ ...uncut, "-6": [360, 280, 1000, 440] });
      expect(await clips()).toEqual({ ...uncut, "-6": [360, 280, 1000, 440] });
      // An output 1000 pixels wide: a unit is 31.25 of them.
      vi.spyOn(engine, "getRenderWidth").mockReturnValue(1000);
      await compositor.prepare("hud", () => {});
      expect(await clips()).toEqual({ ...uncut, "-6": [281, 297, 782, 423] });
      // The clip goes away.
      applyClip(null);
      expect(await clips()).toEqual(uncut);
    });

    it("keeps each texture's place among a batch's while draws sample it, and samples a replaced or resized one in the frame it happens", async () => {
      const { engine, compositor, scene } = host({ mixing: true });
      const names = ["a", "b", "c", "d"], textures = names.map((name) => filtered(scene, name));
      const sprites = textures.map((texture, index) => sprite(scene, `sprite${index}`, -6 + index * 2, texture));
      const key = { textured: true, backFaceCulling: true, fog: true, role: "world" } as const;
      const give = (mesh: Mesh, texture: RawTexture) => setUnlitMaterial(mesh, key, { ...unlitBinding(mesh), texture });
      await compositor.prepare("hud", () => {});
      layerDraws(engine, compositor, 2);
      /** What the next frame's draws sample for each member, and the members its batches wrote anew. */
      const frame = () => {
        const drawn = drawnMeshes(() => layerDraws(engine, compositor, 1));
        expect(sceneDrawBatchWork(scene)!.mismatchDetails).toEqual([]);
        return drawn.map((mesh) => isDrawBatchMesh(mesh) ? sampledBy(mesh) : mesh.name);
      };
      const four = { "-6": "a", "-4": "b", "-2": "c", "0": "d" };
      expect(frame()).toEqual([four]);
      const batch = drawnMeshes(() => layerDraws(engine, compositor, 1))[0]!;
      const buffers = new Set<unknown>(batch.getVerticesDataKinds().map((kind) => batch.getVertexBuffer(kind)!.getBuffer()));
      const writes = vi.spyOn(engine, "updateDynamicVertexBuffer");
      // A fifth texture takes a batch of its own and leaves the other's vertices as they are.
      const added = [2, 4].map((x) => sprite(scene, `added${x}`, x, filtered(scene, "e")));
      give(added[1]!, unlitBinding(added[0]).texture as RawTexture);
      expect(frame()).toEqual([four, { "2": "e", "4": "e" }]);
      expect(writes.mock.calls.filter(([buffer]) => buffers.has(buffer))).toEqual([]);
      // A page made anew under its texture object (a canvas resized), then another object: each is what the batch samples.
      const before = textures[1]!.getInternalTexture()!, resized = filtered(scene, "resized");
      textures[1]!._texture = resized.getInternalTexture();
      expect(frame()).toEqual([four, { "2": "e", "4": "e" }]);
      expect(drawBatchTextures(drawnMeshes(() => layerDraws(engine, compositor, 1))[0]!)!.map((texture) => texture?.getInternalTexture()))
        .toEqual([textures[0], resized, textures[2], textures[3]].map((texture) => texture!.getInternalTexture()));
      textures[1]!._texture = before;
      give(sprites[1]!, filtered(scene, "replaced"));
      expect(frame()).toEqual([{ ...four, "-4": "replaced" }, { "2": "e", "4": "e" }]);
      // The one they let go of may go too.
      textures[1]!.dispose();
      expect(frame()).toEqual([{ ...four, "-4": "replaced" }, { "2": "e", "4": "e" }]);
      // With a place free again the fifth joins the others.
      sprites[2]!.dispose();
      expect(frame()).toEqual([{ "-6": "a", "-4": "replaced", "0": "d", "2": "e", "4": "e" }]);
      expect(frame()).toEqual([{ "-6": "a", "-4": "replaced", "0": "d", "2": "e", "4": "e" }]);
      // Drawn apart for another reason, a batch of the same members is written anew where its texture's number changes.
      sprite(scene, "third", -2, textures[2]!);
      for (const mesh of added) { give(mesh, textures[0]!); mesh.visibility = 0.5; }
      const faint = [6, 7].map((x) => sprite(scene, `faint${x}`, x, filtered(scene, "f")));
      for (const mesh of faint) { give(mesh, unlitBinding(faint[0]).texture as RawTexture); mesh.visibility = 0.25; }
      const rest = [{ "-6": "a", "-4": "replaced", "-2": "c", "0": "d" }, { "2": "a", "4": "a" }];
      expect(frame()).toEqual([...rest, { "6": "f", "7": "f" }]);
      const numbers = () => Object.values(carried(drawnMeshes(() => layerDraws(engine, compositor, 1)).at(-1)!, "batchAlpha")).map((rule) => rule[3]);
      expect(numbers()).toEqual([0, 0]);
      sprites[3]!.dispose();
      expect(frame()).toEqual([{ "-6": "a", "-4": "replaced", "-2": "c" }, rest[1], { "6": "f", "7": "f" }]);
      expect(numbers()).not.toContain(0);
    });

    it("draws MSDF glyphs of any outline, weight and distance range in one draw, and follows a glyph's new outline", async () => {
      const { engine, compositor, scene } = host();
      const atlas = filtered(scene, "atlas"), key = { textured: true, msdf: true, backFaceCulling: false, fog: false, role: "world", imageProcessing: "atlas" } as const;
      const fields = [undefined, { strokeColor: [0.5, 0.25, 1], strokeWidth: 0.25, distanceRange: 8, weight: 0 }, { strokeColor: [0, 0, 0], strokeWidth: 0, distanceRange: 4, weight: 0.125 }] as const;
      const bindingOf = (msdf: UnlitBinding["msdf"]): UnlitBinding => ({ texture: atlas, color: [1, 1, 1], alpha: 1, cutoff: 0.01, blend: true, textureAlpha: false, ...(msdf ? { msdf } : {}) });
      const glyphs = fields.map((field, index) => {
        const mesh = MeshBuilder.CreatePlane(`glyph${index}`, { size: 1 }, scene);
        setUnlitMaterial(mesh, key, bindingOf(field));
        mesh.position.x = index * 3 - 3;
        return mesh;
      });
      await compositor.prepare("hud", () => {});
      layerDraws(engine, compositor, 2);
      const drawn = () => {
        const [batch, ...more] = drawnMeshes(() => layerDraws(engine, compositor, 1));
        expect(more).toEqual([]);
        expect(sceneDrawBatchWork(scene)!.mismatchDetails).toEqual([]);
        return { outlines: carried(batch!, "batchMsdf"), fields: carried(batch!, "batchMsdfField") };
      };
      // The outline's colour and width, then the atlas's distance range and the bold weight; one without a field has none
      // of either, and the range Text2D's fonts are made with.
      const range = TEXT2D_MSDF_DEFAULT_DISTANCE_RANGE;
      expect(drawn()).toEqual({
        outlines: { "-3": [0, 0, 0, 0], "0": [0.5, 0.25, 1, 0.25], "3": [0, 0, 0, 0] },
        fields: { "-3": [range, 0, 0, 0], "0": [8, 0, 0, 0], "3": [4, 0.125, 0, 0] },
      });
      setUnlitMaterial(glyphs[2]!, key, bindingOf({ strokeColor: [1, 0, 0], strokeWidth: 0.5, distanceRange: 4, weight: 0 }));
      const { outlines, fields: after } = drawn();
      expect([outlines["3"], after["3"]]).toEqual([[1, 0, 0, 0.5], [4, 0, 0, 0]]);
      // Two atlases draw apart: a glyph's coverage reads the size of its own.
      setUnlitMaterial(glyphs[2]!, key, { ...unlitBinding(glyphs[2]), texture: filtered(scene, "other") });
      expect(layerDraws(engine, compositor)).toBe(2);
      // The batch mesh then draws other visuals without the glyphs' vertex data.
      for (const mesh of glyphs) mesh.setEnabled(false);
      for (const x of [-2, 2]) quad(scene, `after${x}`, x, 0);
      await compositor.prepare("hud", () => {});
      const [after2] = drawnMeshes(() => layerDraws(engine, compositor, 1));
      expect(isDrawBatchMesh(after2!) && !after2!.isVerticesDataPresent("batchMsdf")).toBe(true);
    });

    it("draws each visual once, with its own texture and clip and over what it covers, through random moves, clips, textures, cameras and sizes", async () => {
      const { engine, compositor, scene } = host();
      const rng = createSeededRng(7), whole = (limit: number) => Math.floor(rng.nextFloat() * limit), pick = <T>(from: readonly T[]) => from[whole(from.length)]!;
      const textures = ["a", "b", "c", "d", "e", "f"].map((name) => filtered(scene, name));
      const key = { textured: true, backFaceCulling: true, fog: true, role: "world" } as const;
      const boxes = [null, { x: -3, y: 0, width: 5, height: 3 }, { x: 2.3, y: 0.7, width: 4.1, height: 2.7 }, { x: 0, y: -1, width: 9, height: 1.9 }];
      const visuals = Array.from({ length: 24 }, (_, index) => {
        const root = new Mesh(`actor-${index + 1}`, scene), mesh = sprite(scene, `actor-${index + 1}|image`, 0, pick(textures));
        mesh.parent = root;
        // Half as large again as a unit; drawn in order of its number.
        mesh.scaling.setAll(1.5 / 0.64);
        root.position.z = 0.5 - index * 0.01;
        return { root, mesh, box: pick(boxes) };
      });
      const layout = new OverlayLayoutRenderer(() => scene);
      // A place no other visual has names each visual in a batch.
      const move = ({ root }: (typeof visuals)[number]) => { root.position.x = Math.fround(rng.nextFloat() * 12 - 6); root.position.y = rng.nextFloat() * 5 - 2.5; };
      const clip = () => layout.apply({ type: "sceneLayerLayout", layerId: "hud",
        entries: visuals.map(({ box }, index) => ({ slotId: index + 1, actorId: `actor-${index + 1}`, rect: box ?? boxes[1]!, clip: box && { ...box }, scrollAncestors: [] })) });
      visuals.forEach(move);
      clip();
      /** What `visual` shows: its left, right, bottom and top end, its clip's where that is nearer. */
      const shown = ({ root: { position: { x, y } }, box }: (typeof visuals)[number]) => {
        const { x: middle, y: height, width, height: tall } = box ?? { x: 0, y: 0, width: 99, height: 99 };
        return [Math.max(x - 0.75, middle - width / 2), Math.min(x + 0.75, middle + width / 2), Math.max(y - 0.75, height - tall / 2), Math.min(y + 0.75, height + tall / 2)] as const;
      };
      const cover = (one: (typeof visuals)[number], other: (typeof visuals)[number]) => {
        const a = shown(one), b = shown(other);
        return Math.min(a[1], b[1]) > Math.max(a[0], b[0]) && Math.min(a[3], b[3]) > Math.max(a[2], b[2]);
      };
      await compositor.prepare("hud", () => {});
      let width = 1280, most = 0;
      vi.spyOn(engine, "getRenderWidth").mockImplementation(() => width);
      for (let step = 0; step < 80; step += 1) {
        const change = whole(8), visual = pick(visuals);
        if (change < 2) move(visual);
        else if (change === 2) { visual.box = pick(boxes); clip(); }
        else if (change === 3) setUnlitMaterial(visual.mesh, key, { ...unlitBinding(visual.mesh), texture: pick(textures) });
        else if (change === 4) visual.mesh.setEnabled(!visual.mesh.isEnabled(false));
        else if (change === 5) visual.mesh.visibility = pick([1, 1, 0.5]);
        else if (change === 6) compositor.setCamera("hud", { x: rng.nextFloat() - 0.5, y: rng.nextFloat() - 0.5, rotation: 0, zoom: 1 });
        else { width = pick([1280, 1000]); await compositor.prepare("hud", () => {}); }
        const drawn = drawnMeshes(() => layerDraws(engine, compositor, 1));
        expect(sceneDrawBatchWork(scene)!.mismatchDetails).toEqual([]);
        most = Math.max(most, drawn.length);
        const seen: number[] = [];
        for (const mesh of drawn) {
          if (!isDrawBatchMesh(mesh)) { seen.push(visuals.findIndex((visual) => visual.mesh === mesh)); continue; }
          const sampled = sampledBy(mesh), clips = carried(mesh, "batchClip");
          const members = paintOrder([mesh]).map((x) => visuals.findIndex(({ root }) => root.position.x === x));
          for (const member of members) {
            const { mesh: own, root, box } = visuals[member]!, x = String(root.position.x);
            expect(sampled[x], own.name).toBe(unlitBinding(own).texture!.name);
            const pixels = { x: 0, y: 0, width: 0, height: 0 };
            // What its own draw would scissor to; none only where that cuts nothing.
            if (box) overlayClipPixels(scene, box, pixels);
            if (box && clips[x]![2] !== UNCUT[2]) expect(clips[x]).toEqual([pixels.x, pixels.y, pixels.x + pixels.width, pixels.y + pixels.height]);
            else if (box) {
              const { minimumWorld: min, maximumWorld: max } = own.getBoundingInfo().boundingBox;
              expect([min.x >= box.x - box.width / 2 - 0.05, max.x <= box.x + box.width / 2 + 0.05, min.y >= box.y - box.height / 2 - 0.05, max.y <= box.y + box.height / 2 + 0.05]).toEqual([true, true, true, true]);
            } else expect(clips[x]).toEqual(UNCUT);
          }
          seen.push(...members);
        }
        expect(new Set(seen).size).toBe(seen.length);
        // Those that are not drawn are off, or cut away whole.
        visuals.forEach((visual, index) => { if (visual.mesh.isEnabled(false) && !visual.box) expect(seen).toContain(index); });
        // Of two that cover each other, as far as their clips show them, the one behind drew first.
        const behind = seen.flatMap((later, at) => seen.slice(0, at).filter((earlier) => later < earlier && cover(visuals[earlier]!, visuals[later]!)));
        expect(behind, `step ${step}`).toEqual([]);
      }
      expect(most).toBeLessThan(16);
    });

    it("groups a pass again when a member is added, removed or reordered, or changes Material or texture", async () => {
      const { work, frame, scene, compositor, quads, sprites } = await retainedLayer();
      frame();
      frame();
      // Another list: the members it held keep their readings, the new one is read.
      const added = quad(scene, "added", 6, 0);
      expect(await work(frame)).toEqual(counts(6, 1, 0, 1));
      expect(await work(frame)).toEqual({ ...unchanged, skipped: 7 });
      added.dispose();
      expect(await work(frame)).toEqual(counts(6, 0, 0, 1));
      expect(await work(frame)).toEqual(unchanged);
      // Nearer the camera (7.8 from it, the others 10 and more), the first quad draws last.
      quads[0]!.position.z = -5;
      expect(await work(frame)).toEqual(counts(5, 1, 0, 1));
      expect(await work(frame)).toEqual(unchanged);
      // Another texture (`setUnlitBinding`): the sprites draw on their own while the page does not hold it yet, then
      // every member is read again as the page draws it, and the sprites share a draw again.
      setUnlitMaterial(sprites[1]!, { textured: true, backFaceCulling: true, fog: true, role: "world" },
        { texture: layerImage(scene, 8), color: [1, 1, 1], alpha: 1, cutoff: 0.4, blend: false, textureAlpha: true });
      expect(await work(() => expect(frame()).toBe(3))).toEqual(counts(5, 1, 0, 1));
      expect(await work(frame)).toEqual(counts(0, 6, 0, 1));
      expect(await work(() => expect(frame()).toBe(2))).toEqual(unchanged);
      // Another binding and Material, ready after the layer prepares again: the quad draws on its own, the other three
      // share a new batch.
      setUnlitMaterial(quads[3]!, { textured: false, backFaceCulling: true, fog: true, role: "world" },
        { texture: null, color: [1, 1, 1], alpha: 0.5, cutoff: 0, blend: true, textureAlpha: false });
      await compositor.prepare("hud", () => {});
      expect(await work(() => expect(frame()).toBe(3))).toEqual(counts(5, 1, 0, 1));
      expect(await work(frame)).toEqual(unchanged);
    });

    it("asks a member's readiness again when the Scene's readiness revision moves, drawing its batch one by one meanwhile", async () => {
      const { engine, scene, sprites, frame } = await retainedLayer();
      const subMeshes = sprites.map((mesh) => mesh.subMeshes[0]!);
      // A pass of the two sprites, as a tolerant round draws one: its draws and draw calls.
      const pass = () => {
        const before = sceneDrawBatchWork(scene)!;
        const draws = vi.spyOn(engine, "drawElementsType");
        const drawn = drawnMeshes(() => engineFrame(engine, () =>
          sceneDrawBatcher(scene)!.draw(subMeshes, subMeshes.length, false, (subMesh) => { subMesh.render(false); })));
        const calls = draws.mock.calls.length;
        draws.mockRestore();
        const after = sceneDrawBatchWork(scene)!;
        expect(after.mismatchDetails).toEqual([]);
        return { draws: calls, drawn: drawn.length, skipped: after.skippedMembers - before.skippedMembers, reread: after.rereadMembers - before.rereadMembers };
      };
      // The layer's frames put both images on the shared page, so the two share a draw.
      frame();
      frame();
      pass();
      expect(pass()).toEqual({ draws: 1, drawn: 1, skipped: 2, reread: 0 });
      const material = sprites[0]!.material!;
      const isReady = material.isReadyForSubMesh.bind(material);
      const notReady = vi.spyOn(material, "isReadyForSubMesh").mockImplementation((mesh, subMesh, useInstances) => mesh !== sprites[1] && isReady(mesh, subMesh, useInstances));
      // A variant compiles after a mark that stales readiness: each sprite draws through its own gate, and the one not
      // ready draws nothing. Nothing is read again.
      markSceneReadinessDirty(scene, "materialParameters", [sprites[1]!]);
      expect(pass()).toEqual({ draws: 1, drawn: 2, skipped: 2, reread: 0 });
      notReady.mockRestore();
      // A member found not ready is asked every pass: ready again, the two share a draw from the batch's kept fill.
      expect(pass()).toEqual({ draws: 1, drawn: 1, skipped: 2, reread: 0 });
    });

    it("keeps a member's readiness answer when only its pose, bounds or style changed, and asks again for any other change", async () => {
      const { frame, scene, quads } = await retainedLayer();
      const quad = quads[1]!;
      frame();
      frame();
      // From the opaque white it starts with to a translucent style: how it blends changes, so the Scene's readiness
      // moves and every member is asked again.
      applyOverlayVisualStyle(quad, { tint: [0.9, 0.1, 0.1, 0.5], opacity: 0.5 });
      frame();
      // A checked pass asks every member: count the asks of the pass alone.
      verifyRetainedOverlayBatches(false);
      const asked = vi.spyOn(quad.material!, "isReadyForSubMesh");
      const asks = (change: () => void) => {
        asked.mockClear();
        change();
        frame();
        return asked.mock.calls.filter(([mesh]) => mesh === quad).length;
      };
      expect(asks(() => {})).toBe(0);
      // A move, other bounds, and a tint that stays translucent: the gate answers as before.
      expect(asks(() => { quad.position.y += 0.25; })).toBe(0);
      expect(asks(() => { quad.setBoundingInfo(new BoundingInfo(new Vector3(-1, -1, 0), new Vector3(1, 1, 0), quad.getWorldMatrix())); })).toBe(0);
      expect(asks(() => applyOverlayVisualStyle(quad, { tint: [0.2, 0.6, 0.1, 0.5], opacity: 0.75 }))).toBe(0);
      // Any other change asks again: a Haptic-owned write, a visibility.
      expect(asks(() => noteRenderChange(quad))).toBeGreaterThan(0);
      expect(asks(() => { quad.visibility = 0.5; })).toBeGreaterThan(0);
      // A move together with another change asks again too.
      expect(asks(() => { quad.position.y -= 0.25; noteRenderChange(quad); })).toBeGreaterThan(0);
      asked.mockRestore();
      verifyRetainedOverlayBatches(true);
      frame();
      expect(sceneDrawBatchWork(scene)!.mismatchDetails).toEqual([]);
    });

    it("reads every member again when the layer's cut-outs turn hard, and batches them as before", async () => {
      const { engine, compositor, scene } = host();
      const texture = RawTexture.CreateRGBATexture(new Uint8Array(64 * 64 * 4).fill(255), 64, 64, scene);
      for (const [index, x] of [-4, -2, 0, 2].entries()) sprite(scene, `glyph${index}`, x, texture).renderingGroupId = RENDERING_GROUP.background;
      await compositor.prepare("hud", () => {});
      layerDraws(engine, compositor);
      const draws = layerDraws(engine, compositor, 1);
      expect(setOverlayHardCutouts(scene, true)).toBe(true);
      expect(setOverlayHardCutouts(scene, true)).toBe(false);
      expect(layerDraws(engine, compositor, 1)).toBe(draws);
      expect(draws).toBe(1);
      expect(sceneDrawBatchWork(scene)!.mismatchDetails).toEqual([]);
    });

    it("reads a member again when a texture or Material it draws with changes state that has no write point", async () => {
      const { work, frame, quads, sprites } = await retainedLayer();
      frame();
      frame();
      // Polled once a frame: a sampling mode changes the sprite's texel grid, which goes with its vertices.
      const texture = unlitBinding(sprites[0]).texture as Texture;
      texture.updateSamplingMode(Texture.BILINEAR_SAMPLINGMODE);
      expect(await work(frame)).toEqual(counts(5, 1, 0, 1));
      expect(await work(frame)).toEqual(unchanged);
      // A Material that comes to want a depth pre-pass: its four quads draw on their own.
      quads[0]!.material!.needDepthPrePass = true;
      expect(await work(frame)).toEqual(counts(2, 4, 0, 1));
      quads[0]!.material!.needDepthPrePass = false;
      expect(await work(frame)).toEqual(counts(2, 4, 0, 1));
      expect(await work(frame)).toEqual(unchanged);
    });

    it("reads every member drawing a binding changed in place, whether it holds it, falls back to it or draws its Material", async () => {
      const { engine, compositor, scene } = host();
      const shared = applyOverlayUnlitMaterial(quad(scene, "background", -4, 0));
      // A control's option row draws its background's binding.
      const row = quad(scene, "row", -2, 0);
      shared.apply(row);
      // Two quads drawing a Material that holds its own binding.
      const binding: UnlitBinding = { texture: null, color: [1, 1, 1], alpha: 1, cutoff: 0, blend: false, textureAlpha: false };
      const owned = ownedUnlitMaterial(scene, { textured: false, backFaceCulling: false, fog: true, role: "world" }, binding);
      for (const x of [2, 4]) quad(scene, `owned${x}`, x, 0).material = owned;
      await compositor.prepare("hud", () => {});
      layerDraws(engine, compositor, 2);
      const counted = async (run: () => void) => {
        const before = sceneDrawBatchWork(scene)!;
        run();
        layerDraws(engine, compositor, 1);
        const after = sceneDrawBatchWork(scene)!;
        expect(after.mismatchDetails).toEqual([]);
        return after.rereadMembers - before.rereadMembers;
      };
      expect(await counted(() => updateUnlitBinding(shared.binding, { color: [0.2, 0.4, 0.6] }))).toBe(2);
      expect(await counted(() => updateUnlitBinding(binding, { color: [0.5, 0.5, 0.5] }))).toBe(2);
      expect(await counted(() => {})).toBe(0);
    });

    it("draws the Feature Test HUD as the full path would while a text fades and widgets turn", async () => {
      const { engine, compositor, scene } = host({ webgl2: true, canvas: SCENE_LAYER_HUD_CANVAS });
      const textures = new Map<string, RawTexture>();
      buildSceneLayerHud(scene, {
        texture: (guid) => {
          let found = textures.get(guid);
          if (!found) textures.set(guid, (found = layerImage(scene, 64)));
          return found;
        },
      });
      await compositor.prepare("hud", () => {});
      layerDraws(engine, compositor);
      // Drawn parts of the texts, and the roots of the turned widgets.
      const glyphs = scene.meshes.filter((mesh) => mesh.name.includes("|label") && mesh.getTotalVertices() > 0);
      const turned = scene.meshes.filter((mesh) => mesh.name.endsWith("|background") && mesh.parent instanceof Mesh && mesh.parent.rotation.z !== 0);
      expect(glyphs.length).toBeGreaterThan(4);
      expect(turned.length).toBeGreaterThan(0);
      const before = sceneDrawBatchWork(scene)!;
      for (let step = 1; step <= 6; step += 1) {
        // One letter fades, as a reveal does, and a widget turns on even steps.
        glyphs[step % glyphs.length]!.visibility = 1 - step / 10;
        if (step % 2 === 0) (turned[0]!.parent as Mesh).rotation.z += 0.05;
        layerDraws(engine, compositor, 1);
      }
      const changing = sceneDrawBatchWork(scene)!;
      layerDraws(engine, compositor, 2);
      const after = sceneDrawBatchWork(scene)!;
      expect(after.mismatchDetails).toEqual([]);
      expect(changing.checkedPasses - before.checkedPasses).toBeGreaterThan(0);
      // The last two frames changed nothing: every member of every pass was skipped outright.
      expect(after.rereadMembers - changing.rereadMembers).toBe(0);
      expect(after.skippedMembers - changing.skippedMembers).toBeGreaterThan(2 * 150);
    });

    /** Members skipped and read again while `run` runs, with every retained pass checked and no mismatch. */
    async function counted(scene: Scene, run: () => unknown) {
      const before = sceneDrawBatchWork(scene)!;
      await run();
      const after = sceneDrawBatchWork(scene)!;
      expect(after.mismatchDetails).toEqual([]);
      expect(after.checkedPasses - before.checkedPasses).toBeGreaterThan(0);
      return { skipped: after.skippedMembers - before.skippedMembers, reread: after.rereadMembers - before.rereadMembers };
    }

    it("refills a batch of glyphs when one fades or is bound to another colour", async () => {
      const { engine, compositor, scene } = host();
      const lowered = lowerMaterialDocument(createDefaultMaterialDocument("text", "text"));
      if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
      const compiled = compileMaterialPlan(lowered.plan, { scene, name: "authoredText", overlay: true });
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
      expect(await compiled.ready).toEqual([]);
      const atlas = RawTexture.CreateRGBATexture(new Uint8Array(64 * 64 * 4).fill(255), 64, 64, scene);
      const glyphs = [-3, 0, 3].map((x, index) => {
        const mesh = MeshBuilder.CreatePlane(`g${index}`, { size: 1 }, scene);
        mesh.material = compiled.material;
        mesh.position.x = x;
        bindTextMaterialGlyph(mesh, { atlas, mode: "bitmap", color: [1, 1, 1], outlineColor: [0, 0, 0], stroke: 0, weight: 0, distanceRange: 0, atlasRect: [0, 0, 0.25, 0.5], materialRect: [x, 0, 1, 2] });
        return mesh;
      });
      await compositor.prepare("hud", () => {});
      layerDraws(engine, compositor, 2);
      const frame = () => expect(layerDraws(engine, compositor, 1)).toBe(1);
      expect(await counted(scene, frame)).toEqual({ skipped: 3, reread: 0 });
      // A glyph's visibility goes with its vertices: it is read again, its batch refills and stays one draw.
      glyphs[1]!.visibility = 0.4;
      expect(await counted(scene, frame)).toEqual({ skipped: 2, reread: 1 });
      expect(await counted(scene, frame)).toEqual({ skipped: 3, reread: 0 });
      // `bindTextMaterialGlyph`.
      bindTextMaterialGlyph(glyphs[2]!, { ...textMaterialGlyphBinding(glyphs[2]!)!, color: [1, 0.25, 1] });
      expect(await counted(scene, frame)).toEqual({ skipped: 2, reread: 1 });
      expect(await counted(scene, frame)).toEqual({ skipped: 3, reread: 0 });
    });

    it("writes world rows anew when the floating origin's eye moves with the layer camera", async () => {
      const engine = adaptNullEngineFrameGraph(new NullEngine());
      engines.push(engine);
      vi.spyOn(engine, "getCreationOptions").mockReturnValue({ useLargeWorldRendering: true });
      const compositor = new SceneLayerCompositor({ engine });
      const { scene } = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
      [-3, 0, 3].forEach((x, index) => quad(scene, `q${index}`, x, 0));
      await compositor.prepare("hud", () => {});
      const frame = () => engineFrame(engine, () => compositor.render());
      frame();
      frame();
      expect(await counted(scene, frame)).toEqual({ skipped: 3, reread: 0 });
      // The eye is the camera's position, subtracted from every member's translation: every member is read again.
      compositor.setCamera("hud", { x: 2.5, y: 1, rotation: 0, zoom: 1 });
      expect(await counted(scene, frame)).toEqual({ skipped: 0, reread: 3 });
      expect(await counted(scene, frame)).toEqual({ skipped: 3, reread: 0 });
      await compositor.dispose();
    });

    it("checks batches of the unlit Material and of authored ones side by side, and finds what each holds", async () => {
      const { engine, compositor, scene } = host();
      const material = await authoredOverlay(scene, () => {});
      for (const x of [-6, -4, -2]) quad(scene, `unlit${x}`, x, 0);
      for (const x of [2, 4, 6]) {
        const panel = MeshBuilder.CreatePlane(`panel${x}`, { size: 1 }, scene);
        panel.material = material;
        panel.position.x = x;
      }
      await compositor.prepare("hud", () => {});
      expect(layerDraws(engine, compositor)).toBe(2);
      expect(await counted(scene, () => layerDraws(engine, compositor, 3))).toEqual({ skipped: 18, reread: 0 });
    });

    it("counts a mismatch, with the kind of input missed, when a batch mesh no longer holds what the full path would write", async () => {
      const { frame, scene } = await retainedLayer();
      frame();
      frame();
      const batches = drawnMeshes(frame).filter((mesh) => mesh.name.startsWith("drawBatch"));
      expect(batches).toHaveLength(2);
      // The sprites' batch (the cut-out pass draws first) holds each vertex's world rows in the slot's own array.
      const worlds = batches[0]!.getVertexBuffer("batchWorld0")!.getData() as Float32Array;
      worlds[3] = worlds[3]! + 1;
      frame();
      const found = sceneDrawBatchWork(scene)!;
      expect({ mismatches: found.mismatches, kinds: found.missedKinds, details: found.mismatchDetails })
        .toEqual({ mismatches: 1, kinds: ["world"], details: ["batch 0: world"] });
      // Healed in that frame: the next finds nothing.
      frame();
      expect(sceneDrawBatchWork(scene)!.mismatches).toBe(1);
    });
  });

  it("heals a change no writer reported at the next periodic full check, and counts it", async () => {
    const { engine, compositor, scene } = host();
    const quads = [-3, 0, 3].map((x, index) => quad(scene, `q${index}`, x, 0));
    await compositor.prepare("hud", () => {});
    layerDraws(engine, compositor, 2);
    // Written behind the binding's back: no write point tells the journal.
    (unlitBinding(quads[1]).color as unknown as number[])[0] = 0.25;
    const batch = drawnMeshes(() => layerDraws(engine, compositor, 1))[0]!;
    // Each vertex's red: the first of its twenty style floats, for the batch's twelve vertices.
    const held = () => Array.from(batch.getVertexBuffer("batchColor")!.getData() as Float32Array).filter((_value, index) => index % 20 === 0).slice(0, 12);
    expect(held()).not.toContain(0.25);
    layerDraws(engine, compositor, 32);
    const work = sceneDrawBatchWork(scene)!;
    expect({ heals: work.heals, mismatches: work.mismatches, kinds: work.missedKinds }).toEqual({ heals: 1, mismatches: 0, kinds: ["style"] });
    expect(held()).toContain(0.25);
  });

  it("draws in fewer batches within 32 frames of a move that lets it", async () => {
    const { engine, compositor, scene } = host();
    quad(scene, "back", 0, 0);
    const between = sprite(scene, "between", 0, layerImage(scene, 64));
    quad(scene, "front", 0, 0, { size: 0.5 });
    await compositor.prepare("hud", () => {});
    // The sprite covers one quad and is covered by the other, so the two cannot share a draw.
    expect(layerDraws(engine, compositor)).toBe(3);
    between.position.x = 6;
    expect(layerDraws(engine, compositor, 1)).toBe(3);
    expect(layerDraws(engine, compositor, 32)).toBe(2);
    expect(sceneDrawBatchWork(scene)).toMatchObject({ tightenedPasses: 1, heals: 0 });
  });

  /** The Feature Test HUD on a layer, prepared, with every icon loaded. */
  async function featureTestHud() {
    const context = host({ webgl2: true, canvas: SCENE_LAYER_HUD_CANVAS });
    const textures = new Map<string, RawTexture>();
    buildSceneLayerHud(context.scene, {
      texture: (guid) => {
        let found = textures.get(guid);
        if (!found) textures.set(guid, (found = layerImage(context.scene, 64)));
        return found;
      },
    });
    await context.compositor.prepare("hud", () => {});
    layerDraws(context.engine, context.compositor);
    return context;
  }

  /** How often Babylon's readiness gate works a Material's defines out anew for a draw while `run` runs, by mesh. */
  function gateWork(run: () => void): Map<string, number> {
    const worked = new Map<string, number>();
    type Internals = { _processDefines(defines: unknown, mesh?: AbstractMesh, useInstances?: boolean, subMesh?: unknown): unknown };
    const prototype = NodeMaterial.prototype as unknown as Internals;
    const process = prototype._processDefines;
    const spy = vi.spyOn(prototype, "_processDefines").mockImplementation(function (this: Internals, defines, mesh, useInstances, subMesh) {
      if (mesh) worked.set(mesh.name, (worked.get(mesh.name) ?? 0) + 1);
      return process.call(this, defines, mesh, useInstances, subMesh);
    });
    try {
      run();
    } finally {
      spy.mockRestore();
    }
    return worked;
  }

  it("asks Babylon's readiness gate again only for draws something changed, batched or not", async () => {
    const { engine, compositor, scene } = await featureTestHud();
    // No other draw is as faint: it draws on its own.
    quad(scene, "faint", 0, 0, { size: 100 }).visibility = 0.37;
    await compositor.prepare("hud", () => {});
    const frame = () => layerDraws(engine, compositor, 1);
    const draws = frame();
    const batches = drawnMeshes(frame);
    expect(batches.filter((mesh) => mesh.name.startsWith("drawBatch")).length).toBeGreaterThan(3);
    expect(batches.filter((mesh) => !mesh.name.startsWith("drawBatch")).length).toBeGreaterThan(0);
    // While nothing changes a draw is asked once a round of the check, of 32 frames: here one or two times.
    const still = gateWork(() => expect(layerDraws(engine, compositor, 32)).toBe(draws));
    expect(Math.max(...still.values())).toBeLessThanOrEqual(2);
    // A change of the whole Scene's readiness asks for every draw that frame.
    markSceneReadinessDirty(scene, "other");
    const asked = gateWork(() => expect(frame()).toBe(draws));
    expect([...asked.keys()].filter((name) => name.startsWith("drawBatch")).length).toBeGreaterThan(3);
    expect(asked.size).toBeGreaterThan(150);
    expect(sceneDrawBatchWork(scene)!.heals).toBe(0);
  });

  it("checks a few draws of a retained pass at a time, and all of them in 32 passes", async () => {
    const { engine, compositor, scene } = await featureTestHud();
    // From the pass that groups anew on: the frame after it asks for every draw, as the Scene's image page now holds
    // the icons.
    setSceneDrawBatching(scene, false);
    setSceneDrawBatching(scene, true);
    layerDraws(engine, compositor, 2);
    const perFrame = Array.from({ length: 31 }, () => {
      let members = 0;
      for (const [name, count] of gateWork(() => layerDraws(engine, compositor, 1))) if (!name.startsWith("drawBatch")) members += count;
      return members;
    });
    const all = perFrame.reduce((sum, members) => sum + members, 0);
    expect(all).toBeGreaterThan(150);
    // The largest batch is checked whole, in one of them.
    expect(Math.max(...perFrame)).toBeLessThan(all / 4);
    const work = sceneDrawBatchWork(scene)!;
    expect({ heals: work.heals, mismatches: work.mismatches }).toEqual({ heals: 0, mismatches: 0 });
    // Each pass of the frame went through its draws once.
    expect(work.checkedPasses).toBe(work.fullPasses);
    // And finds what no writer reported wherever it is: a batch mesh whose readiness answer no longer stands.
    const batch = drawnMeshes(() => layerDraws(engine, compositor, 1)).find((mesh) => mesh.name.startsWith("drawBatch"))!;
    const material = batch.material!, gate = material.isReadyForSubMesh;
    vi.spyOn(material, "isReadyForSubMesh").mockImplementation(function (this: typeof material, mesh, subMesh, instances) {
      return mesh !== batch && gate.call(this, mesh, subMesh, instances);
    });
    // `Mesh.render` asks the Material too, and draws nothing for a no.
    layerDraws(engine, compositor, 33);
    expect(sceneDrawBatchWork(scene)!.missedKinds).toEqual(["batchReadiness"]);
  });

  it.each([
    { mixing: false, draws: { shared: 5, own: 10 } },
    // A page is one texture either way; of the images' own a draw then samples four.
    { mixing: true, draws: { shared: 5, own: 6 } },
  ])("draws the Feature Test HUD in fewer draws when its icons share a page (several textures a draw: $mixing)", async ({ mixing, draws }) => {
    const { engine, compositor, scene } = host({ webgl2: true, mixing, canvas: SCENE_LAYER_HUD_CANVAS });
    const textures = new Map<string, RawTexture>();
    buildSceneLayerHud(scene, {
      texture: (guid) => {
        let found = textures.get(guid);
        if (!found) textures.set(guid, (found = layerImage(scene, 64)));
        return found;
      },
    });
    await compositor.prepare("hud", () => {});
    const shared = layerDraws(engine, compositor);
    expect(sceneImagePages(scene)).toEqual({ images: 7, drawn: 7 });
    setSceneImagePages(scene, false);
    const own = layerDraws(engine, compositor);
    expect({ shared, own }).toEqual(draws);
    await compositor.dispose();
  });
});
