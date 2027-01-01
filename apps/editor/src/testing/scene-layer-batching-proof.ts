/**
 * Test-build-only oracle for Scene Layer draw batching: a HUD made like the Feature Test's (`buildSceneLayerHud`, every
 * second tinted background with an authored Material, and a line of text with an authored Text Material) drawn
 * by a Play compositor over a cleared backbuffer, with batching on and off, under the default layer camera, a panned
 * and zoomed one and a turned one. Each image must match the one drawn without batching exactly; the batched draws are
 * fewer. It draws batched twice: as a layer does, with one texture a draw, and with up to four (`layerdebug mixtextures
 * on`), whose draws are fewer again where the images are not on the shared page.
 *
 * With `images` "nearest" the icons are sampled as a layer's images are (nearest, no mips), so the batcher puts them on
 * the Scene's shared page (`layer-image-atlas.ts`): each case also draws batched with the page off, whose draws the
 * page must undercut. Sprites that read past their images join them (`pastTheirImages`): what a cell answers there
 * must be what the image's own sampler answers.
 *
 * Both add piles of visuals of one kind under other clips and with other textures (`cutPiles`), and lines of text on more
 * than one glyph page (`pagedText`) and MSDF glyphs of other outlines (`outlinedGlyphs`), which share draws.
 *
 * `runSceneLayerBatchingRandom` does the same with layers made at random of what a grouping can get wrong: rows whose
 * backgrounds and labels meet at whole pixels, between them and at their centres, boxes that cut, hide or hold what is in
 * them, cutouts, opaque and blended draws of one Material and image, turned draws, and Background Blurs, which read what
 * is drawn before them.
 */
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Engine } from "@babylonjs/core/Engines/engine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { createSeededRng, OVERLAY_SURFACE_SIZE, type LayerCameraState } from "@haptic/core";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
// The engine-wide registrations a shipped Engine loads before it exists (multiple render targets among them).
import "@haptic/render/babylon-registrations";
import { readEngineDrawCalls } from "@haptic/render/editor-proofs";
import { pendingDriverEffects } from "@haptic/render/editor-proofs";
import { compileMaterialPlan } from "@haptic/render/editor-proofs";
import { sceneImagePages, setSceneDrawBatching, setSceneImagePages } from "@haptic/render/editor-proofs";
import { SceneLayerCompositor } from "@haptic/render/editor-proofs";
import { buildSceneLayerHud, SCENE_LAYER_HUD_CANVAS } from "@haptic/render/editor-proofs";
import { createSpriteQuad, createText2DMesh, setSpriteQuadUvs } from "@haptic/render/editor-proofs";
import { setUnlitMaterial } from "@haptic/render/editor-proofs";
import { applyOverlayUnlitMaterial, applyOverlayVisualStyle, createBackgroundBlurMesh, OverlayLayoutRenderer } from "@haptic/render/editor-proofs";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";

const WIDTH = 960;
const HEIGHT = 540;
const BACKGROUND = new Color4(0.05, 0.07, 0.11, 1);

const CAMERAS: Array<{ name: string; camera: LayerCameraState }> = [
  { name: "default", camera: { x: 0, y: 0, rotation: 0, zoom: 1 } },
  { name: "panned and zoomed", camera: { x: 137, y: -61, rotation: 0, zoom: 1.15 } },
  { name: "turned", camera: { x: -40, y: 25, rotation: 4, zoom: 0.9 } },
];

/** A 64 px icon of numeric content: quadrants of opaque colour, an alpha ramp and a transparent corner. */
function iconPixels(seed: number): Uint8Array {
  const pixels = new Uint8Array(64 * 64 * 4);
  for (let y = 0; y < 64; y += 1) {
    for (let x = 0; x < 64; x += 1) {
      const offset = (y * 64 + x) * 4;
      pixels[offset] = (x * 4 + seed * 40) & 255;
      pixels[offset + 1] = (y * 4) & 255;
      pixels[offset + 2] = ((x ^ y) * 8 + seed * 20) & 255;
      pixels[offset + 3] = x < 16 && y < 16 ? 0 : y > 48 ? x * 4 : 255;
    }
  }
  return pixels;
}

/** The images `pastTheirImages` adds to the page. */
const PAST_IMAGES = 3;

/**
 * Sprites whose UVs leave their image or run backwards, at sizes that put pixel centres on the lines between texels:
 * repeated, held at the edge, turned over, and mirrored (the last has no cell: only its sampler mirrors).
 */
function pastTheirImages(scene: Scene): void {
  const image = (seed: number, wrap: number) => {
    const texture = RawTexture.CreateRGBATexture(iconPixels(seed), 64, 64, scene, false, false, Texture.NEAREST_SAMPLINGMODE);
    texture.hasAlpha = true;
    texture.wrapU = texture.wrapV = wrap;
    return texture;
  };
  const repeated = image(11, Texture.WRAP_ADDRESSMODE);
  const sprites: Array<[string, RawTexture, { u0: number; v0: number; u1: number; v1: number }, number]> = [
    ["repeated", repeated, { u0: 0, v0: 0, u1: 2.5, v1: 1.5 }, 1.37],
    ["held", image(12, Texture.CLAMP_ADDRESSMODE), { u0: -0.5, v0: -0.25, u1: 1.5, v1: 1.25 }, 1.37],
    ["turned over", image(13, Texture.WRAP_ADDRESSMODE), { u0: 1, v0: 1, u1: 0, v1: 0 }, 0.75],
    ["mirrored", image(14, Texture.MIRROR_ADDRESSMODE), { u0: 0, v0: 0, u1: 2, v1: 2 }, 1.37],
    ["whole", repeated, { u0: 0, v0: 0, u1: 1, v1: 1 }, 0.75],
  ];
  sprites.forEach(([name, texture, uvs, scale], index) => {
    // In a layer a Sprite draws one design pixel per texel.
    const mesh = createSpriteQuad(scene, `past:${name}`, { pivot: { x: 0.5, y: 0.5 }, width: 64, height: 64 }, 1);
    setUnlitMaterial(mesh, { textured: true, backFaceCulling: true, fog: true, role: "world" },
      { texture, color: [1, 1, 1], alpha: 1, cutoff: 0.4, blend: false, textureAlpha: true });
    setSpriteQuadUvs(mesh, uvs);
    mesh.position.set(-500 + index * 250, 150, -0.3);
    mesh.scaling.setAll(scale);
  });
}

/**
 * Panels that color themselves by the object they are, Red and Green by Object Position and Blue by Object Radius: eight
 * that are turned and stretched, and two whose vertices are others, which draw apart from them.
 */
async function seeingTheirObjects(scene: Scene): Promise<void> {
  const doc = createDefaultMaterialDocument("Object");
  doc.shadingModel = "unlit";
  doc.nodes = doc.nodes.filter((node) => node.id === "output");
  const add = (id: string, type: string, properties: Record<string, unknown> = {}) => doc.nodes.push({ id, type, position: { x: 0, y: 0 }, properties });
  const wire = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) => doc.edges.push({ id: `${sourceNodeId}-${targetNodeId}-${targetPinId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
  doc.edges = [];
  add("place", "input.objectPosition");
  add("across", "math.multiply", { "default:b": [0.0004] });
  add("size", "input.objectRadius");
  add("large", "math.multiply", { "default:b": [0.004] });
  add("middle", "math.add", { "default:b": [0.5] });
  add("parts", "vector.split");
  add("color", "vector.combine");
  wire("place", "position", "across", "a");
  wire("across", "out", "middle", "a");
  wire("middle", "out", "parts", "value");
  wire("size", "radius", "large", "a");
  wire("parts", "x", "color", "x");
  wire("parts", "y", "color", "y");
  wire("large", "out", "color", "z");
  wire("color", "xyz", "output", "baseColor");
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error(`The proof's object Material did not lower: ${JSON.stringify(lowered.diagnostics)}`);
  const material = compileMaterialPlan(lowered.plan, { scene, name: "object", overlay: true });
  if (!material.ok) throw new Error("The proof's object Material did not compile");
  await material.ready;
  for (let index = 0; index < 10; index += 1) {
    const panel = MeshBuilder.CreatePlane(`object:${index}`, { size: 160 }, scene);
    if (index > 7) panel.bakeTransformIntoVertices(Matrix.Translation(40, 0, 0));
    panel.position.set(-990 + index * 220, 120 - (index % 2) * 240, -0.4);
    panel.rotation.z = 0.1 * index;
    panel.scaling.y = 1 + (index % 3) * 0.3;
    panel.material = material.material;
  }
}

/**
 * Quads and images piled up in three boxes that cut them, two of which cover each other, with edges anywhere in a pixel
 * and some turned: draws of a kind under other clips, over each other and over one that no clip cuts. The images are of
 * more textures than a batch samples, filtered with and without mips (and taps along the longer side, as they are
 * stretched) and mirrored, none of them on the shared page.
 */
function cutPiles(scene: Scene): void {
  const images = [
    [Texture.BILINEAR_SAMPLINGMODE, false], [Texture.BILINEAR_SAMPLINGMODE, false], [Texture.TRILINEAR_SAMPLINGMODE, true],
    [Texture.NEAREST_SAMPLINGMODE, false], [Texture.BILINEAR_SAMPLINGMODE, false], [Texture.TRILINEAR_SAMPLINGMODE, true],
  ] as const;
  const textures = images.map(([sampling, mips], index) => {
    const texture = RawTexture.CreateRGBATexture(iconPixels(21 + index), 64, 64, scene, mips, false, sampling);
    texture.hasAlpha = index !== 4;
    // As a compressed texture is loaded, whose rows are stored from the top.
    if (index % 2 === 1) { texture.vScale = -1; texture.vOffset = 1; }
    if (sampling === Texture.NEAREST_SAMPLINGMODE) texture.wrapU = texture.wrapV = Texture.MIRROR_ADDRESSMODE;
    return texture;
  });
  const boxes = [{ x: -420.3, y: -140, width: 231.7, height: 97.1 }, { x: 60.4, y: -140, width: 180.9, height: 120.3 }, { x: 131.8, y: -171.2, width: 210.5, height: 71.9 }];
  const entries: Parameters<OverlayLayoutRenderer["apply"]>[0]["entries"] = [];
  for (let index = 0; index < 36; index += 1) {
    // Slots far past the HUD's own.
    const slotId = 9000 + index, box = boxes[index % 3]!, root = new Mesh(`actor-${slotId}`, scene), pictured = index % 2 === 1;
    root.position.set(box.x + ((index * 7) % 5 - 2) * box.width / 4.3, box.y + ((index * 5) % 3 - 1) * box.height / 2.2, -0.31 - index * 0.001);
    if (index % 5 === 3) root.rotation.z = 0.21 * index;
    const mesh = pictured ? createSpriteQuad(scene, `cut:${index}`, { pivot: { x: 0.5, y: 0.5 }, width: 64, height: 64 }, 1) : MeshBuilder.CreatePlane(`cut:${index}`, { size: 70 }, scene);
    if (pictured) setUnlitMaterial(mesh, { textured: true, backFaceCulling: true, fog: true, role: "world" }, { texture: textures[(index >> 1) % textures.length]!, color: [1, 1, 1], alpha: 1, cutoff: 0, blend: true, textureAlpha: true });
    if (pictured) mesh.scaling.set(index % 3 ? 0.37 : 1.4, index % 4 === 1 ? 1.3 : 0.55, 1);
    else {
      applyOverlayUnlitMaterial(mesh);
      applyOverlayVisualStyle(mesh, { tint: [(index % 3) / 2, (index % 7) / 6, 1 - (index % 5) / 4, 0.7] });
    }
    mesh.parent = root;
    const clip = index % 8 === 7 ? null : { ...box };
    entries.push({ slotId, actorId: `actor-${slotId}`, rect: box, clip, scrollAncestors: [] });
  }
  new OverlayLayoutRenderer(() => scene).apply({ type: "sceneLayerLayout", layerId: "piles", entries });
}

/** Large lines of text over each other, whose letters fill more than one page of the glyph atlas. */
function pagedText(scene: Scene): void {
  ["ABCDEFGHIJ", "KLMNOPQRST", "abcdefghij", "uvwxyzUVWX"].forEach((text, index) => {
    const mesh = createText2DMesh(scene, `paged:${index}`, { text, size: 150, outline: index % 2 ? 3 : 0, color: [1, 1 - index * 0.2, index * 0.3] });
    mesh.position.set(-60 + index * 37.3, 300 - index * 41.7, -0.36 - index * 0.001);
    mesh.scaling.setAll(index === 2 ? 0.61 : 1);
  });
}

/** Glyphs of one distance field over each other, as an MSDF 2D Text draws them, each with an outline and a weight of its own. */
function outlinedGlyphs(scene: Scene): void {
  // A ring's field: the distance to its edge over eight texels, the same in all three channels.
  const field = new Uint8Array(64 * 64 * 4).fill(255);
  for (let pixel = 0; pixel < 64 * 64; pixel += 1) {
    const distance = 7 - Math.abs(Math.hypot(pixel % 64 - 31.5, Math.floor(pixel / 64) - 31.5) - 18);
    field.fill(Math.max(0, Math.min(255, Math.round((0.5 + distance / 8) * 255))), pixel * 4, pixel * 4 + 3);
  }
  const atlas = RawTexture.CreateRGBATexture(field, 64, 64, scene, false, false, Texture.BILINEAR_SAMPLINGMODE);
  for (let index = 0; index < 8; index += 1) {
    const mesh = createSpriteQuad(scene, `glyph:${index}`, { pivot: { x: 0.5, y: 0.5 }, width: 64, height: 64 }, 1);
    setUnlitMaterial(mesh, { textured: true, msdf: true, backFaceCulling: false, fog: false, role: "world", imageProcessing: "atlas" }, {
      texture: atlas, color: [1, 1 - index * 0.1, 0.4], alpha: index % 3 ? 1 : 0.6, cutoff: 0.01, blend: true, textureAlpha: false,
      msdf: { strokeColor: [index % 2, 0.2, 0.7], strokeWidth: (index % 3) * 0.13, distanceRange: 8, weight: (index % 4) * 0.04 },
    });
    mesh.position.set(420.3 + index * 38.7, 250 + (index % 3) * 21.3, -0.37 - index * 0.001);
    mesh.scaling.setAll(0.8 + index * 0.23);
  }
}

export async function runSceneLayerBatchingProof(images: "filtered" | "nearest" = "filtered") {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  document.getElementById("root")!.append(canvas);
  const engine: AbstractEngine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true, useLargeWorldRendering: true });
  engine.setSize(WIDTH, HEIGHT);
  const compositor = new SceneLayerCompositor({ engine });
  const PRESENTING: ReadonlySet<string> = new Set(["hud"]);
  try {
    // The fixture's 3200 × 1800 pixel Custom canvas fitted to the output, as the proof's layout expects.
    const layer = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null,
      canvas: {
        design: { sizeMode: "custom", customSizePx: { ...SCENE_LAYER_HUD_CANVAS }, rootAnchor: "center", scaling: "fitToScreen" },
        rect: { ...SCENE_LAYER_HUD_CANVAS, center: [0, 0] },
      } });
    const textures = new Map<string, RawTexture>();
    // An authored User Interface Material, the only domain 2D components draw, for every second tinted background:
    // its draws batch too.
    const lowered = lowerMaterialDocument(createDefaultMaterialDocument("Panel", "ui"));
    if (!lowered.ok) throw new Error("The proof's authored Material did not lower");
    const authored = compileMaterialPlan(lowered.plan, { scene: layer.scene, name: "authoredPanel", overlay: true });
    if (!authored.ok) throw new Error("The proof's authored Material did not compile");
    await authored.ready;
    // And an authored Text Material for a line of text, whose glyphs are a mesh each.
    const textPlan = lowerMaterialDocument(createDefaultMaterialDocument("Text", "text"));
    if (!textPlan.ok) throw new Error("The proof's Text Material did not lower");
    const text = compileMaterialPlan(textPlan.plan, { scene: layer.scene, name: "authoredText", overlay: true });
    if (!text.ok) throw new Error("The proof's Text Material did not compile");
    await text.ready;
    buildSceneLayerHud(layer.scene, {
      authoredPanelMaterial: authored.material,
      textMaterial: text.material,
      texture: (guid) => {
        let texture = textures.get(guid);
        if (!texture) {
          if (images === "nearest") {
            texture = RawTexture.CreateRGBATexture(iconPixels(textures.size), 64, 64, layer.scene, false, false, Texture.NEAREST_SAMPLINGMODE);
            // As the resource cache loads a layer's image.
            texture.hasAlpha = true;
          } else texture = RawTexture.CreateRGBATexture(iconPixels(textures.size), 64, 64, layer.scene);
          textures.set(guid, texture);
        }
        return texture;
      },
    });
    if (images === "nearest") pastTheirImages(layer.scene);
    await seeingTheirObjects(layer.scene);
    cutPiles(layer.scene);
    pagedText(layer.scene);
    outlinedGlyphs(layer.scene);
    const drawCalls = () => readEngineDrawCalls(engine as unknown as Parameters<typeof readEngineDrawCalls>[0]);
    const compiling = () => pendingDriverEffects(engine).length > 0;
    /**
     * Draws the layer over the background until a few frames in a row draw it settled; the last one's image and draws. A
     * frame is settled when the layer presented and no program was linking before or after it: a batch whose own program
     * still links draws its members one by one, for as many frames as a driver that links in parallel takes.
     */
    const draw = async () => {
      const deadline = performance.now() + 30_000;
      let ready = 0;
      for (;;) {
        await compositor.prepare("hud", () => {});
        engine.beginFrame();
        engine.clear(BACKGROUND, true, true, true);
        const before = drawCalls();
        const linked = !compiling();
        // The layer presents in every frame here, so each frame validates its presentation and reports whether it is ready.
        let presented = false;
        try {
          compositor.render(PRESENTING, (_id, render) => { presented = render(); });
        } finally {
          engine.endFrame();
        }
        const draws = drawCalls() - before;
        ready = presented && linked && !compiling() ? ready + 1 : 0;
        if (ready >= 4) {
          const pixels = await engine.readPixels(0, 0, WIDTH, HEIGHT);
          return { pixels: Array.from(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength)), draws };
        }
        if (performance.now() > deadline) throw new Error("The layer did not present");
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
    };
    const cases = [];
    for (const { name, camera } of CAMERAS) {
      compositor.setCamera("hud", camera);
      setSceneDrawBatching(layer.scene, true);
      const batched = await draw();
      const pages = sceneImagePages(layer.scene);
      // The same batches from their members' own textures: what the page saves.
      setSceneImagePages(layer.scene, false);
      const ownTextures = (await draw()).draws;
      setSceneImagePages(layer.scene, true);
      compositor.mixTextures = true;
      const mixed = await draw();
      compositor.mixTextures = false;
      setSceneDrawBatching(layer.scene, false);
      const unbatched = await draw();
      cases.push({ name, batched, mixed, unbatched, pages, ownTextures });
    }
    return { width: WIDTH, height: HEIGHT, cases, pageImages: images === "nearest" ? textures.size + PAST_IMAGES : 0 };
  } finally {
    await compositor.dispose();
    engine.dispose();
    canvas.remove();
  }
}

/** The random layer's canvas: a pixel is two thirds of a unit less a little, so edges fall anywhere in a pixel. */
const RANDOM_CANVAS = { width: 1437, height: 811 };

/** The turned camera of the random layers, in degrees: some of their turned lists turn with it, and it shows those upright. */
const RANDOM_TURN = 7;

/** Fills `scene` with a layer made from `seed`, and returns how many of its visuals a turned container cuts. */
function buildRandomLayer(scene: Scene, seed: number): number {
  const rng = createSeededRng(seed), between = (from: number, to: number) => from + rng.nextFloat() * (to - from), whole = (limit: number) => Math.floor(rng.nextFloat() * limit);
  const { width, height } = RANDOM_CANVAS;
  // Two the shared page takes, and more filtered ones than a batch samples.
  const images = [1, 2, 3, 4, 5, 6, 7].map((index) => {
    const mips = index === 5, sampling = index < 3 ? Texture.NEAREST_SAMPLINGMODE : mips ? Texture.TRILINEAR_SAMPLINGMODE : Texture.BILINEAR_SAMPLINGMODE;
    const texture = RawTexture.CreateRGBATexture(iconPixels(seed + index), 64, 64, scene, mips, false, sampling);
    texture.hasAlpha = true;
    if (index % 3 === 1) { texture.vScale = -1; texture.vOffset = 1; }
    return texture;
  });
  const entries: Parameters<OverlayLayoutRenderer["apply"]>[0]["entries"] = [];
  let count = 0;
  let cutTurned = 0;
  type Box = { x: number; y: number; width: number; height: number };
  /** The list being added stands turned by `angle` (radians) about its box's middle, its clip with it. */
  let turn: { angle: number; box: Box } | null = null;
  /** The clip of a container: its box, or, turned, the upright rectangle around it with the box itself. */
  const clipOf = (box: Box) => {
    if (!turn) return { ...box };
    const cos = Math.abs(Math.cos(turn.angle)), sin = Math.abs(Math.sin(turn.angle));
    cutTurned += 1;
    return { x: box.x, y: box.y, width: box.width * cos + box.height * sin, height: box.width * sin + box.height * cos, turned: { ...box, angle: turn.angle } };
  };
  /** Puts `mesh` over everything before it, inside `clip`. */
  const add = (mesh: Mesh, x: number, y: number, clip: Box | null) => {
    const slotId = (count += 1);
    const root = new Mesh(`actor-${slotId}`, scene);
    mesh.parent = root;
    const z = 0.95 - slotId * 0.001;
    if (turn) {
      const { angle, box } = turn, cos = Math.cos(angle), sin = Math.sin(angle), dx = x - box.x, dy = y - box.y;
      root.position.set(box.x + dx * cos - dy * sin, box.y + dx * sin + dy * cos, z);
      root.rotation.z = angle;
    } else {
      root.position.set(x, y, z);
      if (rng.nextFloat() < 0.04) root.rotation.z = between(-0.6, 0.6);
    }
    entries.push({ slotId, actorId: `actor-${slotId}`, rect: clip ?? { x, y, width: 1, height: 1 }, clip: clip && clipOf(clip), scrollAncestors: [] });
  };
  const plain = (box: Box, clip: Box | null) => {
    const mesh = MeshBuilder.CreatePlane(`plain:${count}`, { size: 1 }, scene);
    applyOverlayUnlitMaterial(mesh);
    mesh.scaling.set(box.width, box.height, 1);
    applyOverlayVisualStyle(mesh, { tint: [rng.nextFloat(), rng.nextFloat(), rng.nextFloat(), rng.nextFloat() < 0.4 ? 1 : between(0.2, 0.9)] });
    if (rng.nextFloat() < 0.1) mesh.visibility = 0.5;
    add(mesh, box.x, box.y, clip);
  };
  const image = (box: Box, clip: Box | null) => {
    const mesh = createSpriteQuad(scene, `image:${count}`, { pivot: { x: 0.5, y: 0.5 }, width: 64, height: 64 }, 1);
    const rule = whole(3);
    setUnlitMaterial(mesh, { textured: true, backFaceCulling: false, fog: false, role: "world" },
      { texture: images[whole(images.length)]!, color: [1, 1, 1], alpha: 1, cutoff: rule === 0 ? 0 : 0.4, blend: rule === 0, textureAlpha: rule !== 2 });
    mesh.scaling.set(box.width / 64, box.height / 64, 1);
    if (rng.nextFloat() < 0.3) applyOverlayVisualStyle(mesh, { opacity: between(0.2, 0.9) });
    add(mesh, box.x, box.y, clip);
  };
  const anywhere = (largest: number): Box => ({ x: between(-width / 2, width / 2), y: between(-height / 2, height / 2), width: between(8, largest), height: between(8, largest / 2) });
  for (let part = 0; part < 9; part += 1) {
    const roll = whole(6);
    if (roll < 2) {
      // A list in a box that cuts it, holds it or lets it hang out: rows of a background, an image and a label's block.
      const row = [20, 21.5, 17.7, 24.3][whole(4)]!, rows = 3 + whole(6), box = { ...anywhere(300), width: between(120, 320), height: row * between(1, rows + 1) };
      const clip = rng.nextFloat() < 0.75 ? box : null, scrolled = whole(3) * row * rng.nextFloat();
      if (rng.nextFloat() < 0.5) turn = { angle: rng.nextFloat() < 0.5 ? RANDOM_TURN * Math.PI / 180 : between(-1.2, 1.2), box };
      for (let index = 0; index < rows; index += 1) {
        const y = box.y + box.height / 2 + scrolled - (index + 0.5) * row;
        plain({ x: box.x, y, width: box.width, height: row }, clip);
        image({ x: box.x - box.width / 2 + row / 2, y, width: row, height: row }, clip);
        if (index % 2) plain({ x: box.x + 20, y, width: box.width / 2, height: row }, clip);
      }
      turn = null;
    } else if (roll === 2) for (let index = 0; index < 6; index += 1) plain(anywhere(260), null);
    else if (roll === 3) for (let index = 0; index < 6; index += 1) image(anywhere(180), null);
    else if (roll === 4) {
      // A grid of cells that meet on all sides.
      const cell = between(18, 40), at = anywhere(200);
      for (let index = 0; index < 12; index += 1) {
        const box = { x: at.x + (index % 4) * cell, y: at.y - Math.floor(index / 4) * cell, width: cell, height: cell };
        if (index % 3 === seed % 3) image(box, null); else plain(box, null);
      }
    } else {
      const box = anywhere(320), blur = createBackgroundBlurMesh(scene, `blur:${count}`, { sigma: [0, 1.5, 6, 18][whole(4)]!, cornerRadius: whole(2) * 8 });
      blur.scaling.set(box.width / OVERLAY_SURFACE_SIZE, box.height / OVERLAY_SURFACE_SIZE, 1);
      add(blur, box.x, box.y, rng.nextFloat() < 0.3 ? { ...box, width: box.width * 0.7 } : null);
      image({ ...box, width: 40, height: 40 }, null);
    }
  }
  new OverlayLayoutRenderer(() => scene).apply({ type: "sceneLayerLayout", layerId: "random", entries });
  return cutTurned;
}

/** Draws the random layers of `seeds`, each under three cameras, batched (with one texture a draw and with several) and one by one: what differed, and the draws of each. */
export async function runSceneLayerBatchingRandom(seeds: readonly number[]) {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  document.getElementById("root")!.append(canvas);
  const engine: AbstractEngine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(WIDTH, HEIGHT);
  const compositor = new SceneLayerCompositor({ engine });
  const drawCalls = () => readEngineDrawCalls(engine as unknown as Parameters<typeof readEngineDrawCalls>[0]);
  try {
    const cases: Array<{ seed: number; camera: string; mixing: boolean; batched: number; unbatched: number; cutTurned: number; differing: number; first: string | null }> = [];
    for (const seed of seeds) {
      const layerId = `random-${seed}`, presenting: ReadonlySet<string> = new Set([layerId]);
      const layer = compositor.create({ type: "sceneLayerCreate", layerId, assetGuid: "random", zOrder: 0, ownerSceneGuid: null,
        canvas: { design: { sizeMode: "custom", customSizePx: { ...RANDOM_CANVAS }, rootAnchor: "center", scaling: "fitToScreen" }, rect: { ...RANDOM_CANVAS, center: [0, 0] } } });
      const cutTurned = buildRandomLayer(layer.scene, seed);
      const draw = async () => {
        const deadline = performance.now() + 30_000;
        for (let ready = 0; ;) {
          await compositor.prepare(layerId, () => {});
          engine.beginFrame();
          engine.clear(BACKGROUND, true, true, true);
          const before = drawCalls(), linked = pendingDriverEffects(engine).length === 0;
          let presented = false;
          try {
            compositor.render(presenting, (_id, render) => { presented = render(); });
          } finally {
            engine.endFrame();
          }
          const draws = drawCalls() - before;
          ready = presented && linked && pendingDriverEffects(engine).length === 0 ? ready + 1 : 0;
          if (ready >= 3) {
            const pixels = await engine.readPixels(0, 0, WIDTH, HEIGHT);
            return { pixels: new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.byteLength / 4), draws };
          }
          if (performance.now() > deadline) throw new Error("The layer did not present");
          await new Promise<void>((resolve) => setTimeout(resolve, 4));
        }
      };
      for (const [name, camera] of [["as authored", { x: 0, y: 0, rotation: 0, zoom: 1 }], ["whole pixels", { x: 0, y: 0, rotation: 0, zoom: RANDOM_CANVAS.width / WIDTH }], ["turned", { x: 31.4, y: -12.7, rotation: RANDOM_TURN, zoom: 1.13 }]] as const) {
        compositor.setCamera(layerId, camera);
        setSceneDrawBatching(layer.scene, true);
        const single = await draw();
        compositor.mixTextures = true;
        const several = await draw();
        compositor.mixTextures = false;
        setSceneDrawBatching(layer.scene, false);
        const unbatched = await draw();
        for (const [mixing, batched] of [[false, single], [true, several]] as const) {
          let differing = 0, first: string | null = null;
          for (let pixel = 0; pixel < batched.pixels.length; pixel += 1) {
            if (batched.pixels[pixel] === unbatched.pixels[pixel]) continue;
            differing += 1;
            first ??= `(${pixel % WIDTH}, ${Math.floor(pixel / WIDTH)}): ${batched.pixels[pixel]!.toString(16)} for ${unbatched.pixels[pixel]!.toString(16)}`;
          }
          cases.push({ seed, camera: name, mixing, batched: batched.draws, unbatched: unbatched.draws, cutTurned, differing, first });
        }
      }
      compositor.remove(layerId);
    }
    return cases;
  } finally {
    await compositor.dispose();
    engine.dispose();
    canvas.remove();
  }
}
