/**
 * Test-build-only proof that a text a game rewrites shows what it says in the very next frame, letter for letter where
 * a text made anew puts it: counting 2D Texts of every kind (wrapped, outlined, MSDF, of a pixel font, rich), a 2D
 * Numeric Input and a Progress Bar change in every frame of a Scene Layer, and texts change their font (one that loads
 * late), size, colour, wrap width and language. It is played twice at each of two output scales, the texts rewritten as
 * Play does and each made anew at every change. Every frame gives its picture's digest and that of each glyph's vertices.
 */
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { drawLayersFullPath, ResourceCache } from "@haptic/render";
// The engine-wide registrations a shipped Engine loads before it exists (multiple render targets among them).
import "@haptic/render/babylon-registrations";
import {
  createText2DMesh, createUIControl2DMesh, pendingDriverEffects, SceneLayerCompositor, setSceneDrawBatching, text2DRedraw, uiControl2DMesh,
} from "@haptic/render/editor-proofs";

const WIDTH = 720;
const HEIGHT = 480;
const FAMILY = "HapticTextChangesOnest", LATE_FAMILY = "HapticTextChangesLate";
const ONEST_URL = "/engine-content/fonts/Onest/Onest-Latin-Variable.woff2";
const ONEST_MSDF_JSON_URL = "/engine-content/fonts/Onest/Onest-msdf.json";
const ONEST_MSDF_PNG_URL = "/engine-content/fonts/Onest/Onest-msdf.png";

/** A frame after a change: its picture's digest and that of every letter's vertices, bit for bit. */
export interface TextFrame { scale: number; frame: number; picture: string; letters: string; /** How wide "Font changes" is laid out. */ fontWidth: number; unsettled: boolean }

type Properties = Record<string, unknown>;
interface Text { name: string; at: [number, number]; rich?: boolean; of: (frame: number) => Properties }

const PHRASES = ["Ready", "Ready now", "The quick brown fox jumps over the lazy dog", "", "Übergröße", "Привет, мир", "日本語の文字", "مرحبا", "👍🏽 ok", "A\nB\nC"];
const counting = (frame: number, words = "Score") => `${words} ${1000 + frame * 37}`;

/** What each text of the layer says and looks like in a frame. */
const TEXTS: Text[] = [
  { name: "counter", at: [-230, 200], of: (frame) => ({ text: counting(frame), size: 30, color: [1, 0.9, 0.3] }) },
  // Nine and ten, ninety-nine and a hundred: another number of letters.
  { name: "grows", at: [0, 200], of: (frame) => ({ text: String(8 + frame * 9), size: 30 }) },
  { name: "wrapped", at: [230, 180], of: (frame) => ({ text: `${counting(frame, "Gold")} and ${frame} gems left in the chest`, size: 18, bold: true, italic: true, outline: 2, outlineColor: [0.2, 0, 0.4], wrapWidth: 200, wrapHeight: 70, alignment: "right", verticalAlignment: "top" }) },
  { name: "ellipsis", at: [-230, 140], of: (frame) => ({ text: `${counting(frame, "Distance")} metres to the gate`, size: 20, wrapWidth: 180, wrapHeight: 30, overflowPolicy: "ellipsis" }) },
  { name: "msdf", at: [0, 140], of: (frame) => ({ text: counting(frame, "Field"), size: 30, renderer: "msdf", fontAssetGuid: "onest", outline: 1, outlineColor: [0, 0.2, 0.5] }) },
  { name: "pixel", at: [-230, 80], of: (frame) => ({ text: counting(frame, "Pix"), fontAssetGuid: "pixel", pixelScale: 2, renderer: "bitmap" }) },
  { name: "rich", at: [0, 80], rich: true, of: (frame) => ({ text: `[b]${counting(frame, "Rich")}[/b] [color=#ff8800]and[/color] more`, size: 20 }) },
  { name: "underlined", at: [230, 100], of: (frame) => ({ text: counting(frame, "Line"), size: 22, underline: true }) },
  // One thing changes at a time, each as a game may set it.
  { name: "text", at: [-180, 20], of: (frame) => ({ text: PHRASES[frame % PHRASES.length]!, size: 20, wrapWidth: 300 }) },
  { name: "font", at: [130, 20], of: (frame) => ({ text: "Font changes", size: 24, fontAssetGuid: frame % 4 < 2 ? "onest" : "late" }) },
  { name: "late", at: [130, -20], of: (frame) => ({ text: counting(frame, "Late"), size: 24, fontAssetGuid: "late" }) },
  { name: "size", at: [-250, -40], of: (frame) => ({ text: "Size", size: 12 + (frame % 6) * 4.5 }) },
  { name: "colour", at: [-120, -40], of: (frame) => ({ text: "Colour", size: 26, color: [frame % 2, 0.4 + (frame % 3) * 0.3, 0.8], opacity: 1 - (frame % 4) * 0.2 }) },
  { name: "wrap", at: [-190, -110], of: (frame) => ({ text: "Where these words break moves with the width", size: 16, wrapWidth: 120 + (frame % 5) * 30 }) },
  { name: "bold", at: [40, -80], of: (frame) => ({ text: "Look", size: 28, bold: frame % 2 === 0, italic: frame % 3 === 0, outline: frame % 4 }) },
  { name: "aligned", at: [200, -90], of: (frame) => ({ text: "left\nand right", size: 18, wrapWidth: 160, wrapHeight: 60, alignment: ["left", "center", "right"][frame % 3], verticalAlignment: ["top", "center", "bottom"][frame % 3] }) },
];

/** Controls whose value moves in every frame. */
const CONTROLS: Array<{ name: string; classId: string; at: [number, number]; of: (frame: number) => Properties }> = [
  { name: "number", classId: "2DNumericInputComponent", at: [-220, -190], of: (frame) => ({ width: 180, height: 40, fontSize: 22, value: 95 + frame }) },
  { name: "large", classId: "2DNumericInputComponent", at: [0, -190], of: (frame) => ({ width: 120, height: 40, fontSize: 30, value: 123456 * (frame + 1) }) },
  { name: "bar", classId: "2DProgressBarComponent", at: [220, -190], of: (frame) => ({ width: 180, height: 30, value: (frame % 10) / 10 }) },
];

const FRAMES = 24;
/** The frame before which the late font arrives. */
const FONT_ARRIVES = 9;

const hex = async (bytes: Uint8Array<ArrayBuffer>) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

async function play(engine: AbstractEngine, scale: number, anew: boolean, font: { onest: ArrayBuffer; json: Uint8Array; png: Uint8Array }): Promise<TextFrame[]> {
  drawLayersFullPath(anew);
  engine.setHardwareScalingLevel(1 / scale);
  engine.setSize(WIDTH * scale, HEIGHT * scale);
  const compositor = new SceneLayerCompositor({ engine, layerGlyphRasterScale: () => scale }), resourceCache = new ResourceCache();
  const late = new FontFace(LATE_FAMILY, font.onest.slice(0));
  const { scene } = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null,
    canvas: { design: { sizeMode: "custom", customSizePx: { width: WIDTH, height: HEIGHT }, rootAnchor: "center", scaling: "fitToScreen" }, rect: { width: WIDTH, height: HEIGHT, center: [0, 0] } } });
  const assets = {
    resourceCache, fontCssStackByGuid: new Map([["onest", `"${FAMILY}"`], ["late", `"${LATE_FAMILY}", monospace`], ["pixel", `"${FAMILY}"`]]), fontPixelSizeByGuid: new Map([["pixel", 12]]),
    fontMsdfJson: new Map([["onest", font.json]]), fontMsdfPng: new Map([["onest", font.png]]),
  } as unknown as Parameters<typeof createText2DMesh>[3];
  if (anew) setSceneDrawBatching(scene, false);
  const texts = new Map<string, Mesh>(), controls = new Map<string, Mesh>();
  const build = (text: Text, properties: Properties) => {
    texts.get(text.name)?.dispose();
    const mesh = createText2DMesh(scene, text.name, { renderer: "bitmap", ...properties }, assets, { rich: text.rich === true });
    mesh.position.set(text.at[0], text.at[1], 0);
    texts.set(text.name, mesh);
  };
  const show = (frame: number) => {
    for (const text of TEXTS) {
      const properties = text.of(frame), held = texts.get(text.name);
      const redraw = held && !anew && !text.rich ? text2DRedraw(held, { renderer: "bitmap", ...properties }, assets) : null;
      // A rewritten text keeps the overlay style it has: one that fades is made anew, as Play makes it.
      if (redraw && properties.opacity === undefined) redraw.apply();
      else { redraw?.discard(); build(text, properties); }
    }
    for (const { name, classId, at, of } of CONTROLS) {
      const held = controls.get(name);
      if (held && !anew) { uiControl2DMesh(held)!.update({ classId, properties: of(frame) }); continue; }
      held?.dispose();
      const mesh = createUIControl2DMesh(scene, name, { classId, properties: of(frame) }, assets);
      mesh.position.set(at[0], at[1], 0);
      controls.set(name, mesh);
    }
  };
  /** Every letter's vertices and its world matrix, by text. */
  const letters = () => {
    const numbers: number[] = [];
    const walk = (mesh: AbstractMesh) => {
      if (mesh.isEnabled()) {
        const positions = mesh.getVerticesData("position"), world = mesh.computeWorldMatrix(true).asArray();
        if (positions && mesh.metadata?.text2dGlyph) numbers.push(...world, ...positions);
      }
      // By name: a part made again comes after those that stayed.
      for (const child of mesh.getChildMeshes(true).sort((a, b) => a.name.localeCompare(b.name))) walk(child);
    };
    for (const { name } of TEXTS) walk(texts.get(name)!);
    for (const { name } of CONTROLS) walk(controls.get(name)!);
    const bytes = new Float64Array(numbers);
    return new Uint8Array(bytes.buffer as ArrayBuffer);
  };
  const draw = () => {
    engine.beginFrame();
    try {
      engine.clear(new Color4(0.05, 0.07, 0.11, 1), true, true, true);
      compositor.render();
    } finally { engine.endFrame(); }
  };
  const settle = async () => {
    const deadline = performance.now() + 30_000;
    for (let settled = 0; settled < 4;) {
      await compositor.prepare("hud", () => {});
      const before = pendingDriverEffects(engine).length > 0;
      draw();
      settled = before || pendingDriverEffects(engine).length > 0 || !compositor.isReady("hud") ? 0 : settled + 1;
      if (performance.now() > deadline) throw new Error("The layer did not settle");
      if (!settled) await new Promise<void>((resolve) => setTimeout(resolve, 8));
    }
  };
  try {
    show(0);
    await settle();
    const frames: TextFrame[] = [];
    for (let frame = 1; frame <= FRAMES; frame += 1) {
      if (frame === FONT_ARRIVES) {
        await late.load();
        document.fonts.add(late);
        await document.fonts.ready;
        // The document tells of a face that loaded in a task of its own.
        await new Promise<void>((resolve) => setTimeout(resolve, 50));
      }
      show(frame);
      draw();
      // A text made anew may ask for a program of its own first: that frame is drawn again once it has it.
      const waits = pendingDriverEffects(engine).length > 0 || !compositor.isReady("hud");
      if (waits) await settle();
      const pixels = await engine.readPixels(0, 0, engine.getRenderWidth(), engine.getRenderHeight());
      frames.push({ scale, frame, picture: await hex(new Uint8Array(pixels.buffer as ArrayBuffer, pixels.byteOffset, pixels.byteLength)), letters: await hex(letters()),
        fontWidth: (texts.get("font")!.metadata as { text2dLayoutWidth: number }).text2dLayoutWidth, unsettled: waits });
    }
    return frames;
  } finally {
    drawLayersFullPath(false);
    await compositor.dispose();
    resourceCache.dispose();
    document.fonts.delete(late);
  }
}

export async function runTextChangesProof(): Promise<{ rewritten: TextFrame[]; anew: TextFrame[] }> {
  const bytes = async (url: string) => (await fetch(url)).arrayBuffer();
  const onest = await bytes(ONEST_URL), font = { onest, json: new Uint8Array(await bytes(ONEST_MSDF_JSON_URL)), png: new Uint8Array(await bytes(ONEST_MSDF_PNG_URL)) };
  const face = new FontFace(FAMILY, onest.slice(0), { weight: "100 900" });
  document.fonts.add(await face.load());
  const canvas = document.createElement("canvas");
  document.getElementById("root")!.append(canvas);
  const engine: AbstractEngine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true, useLargeWorldRendering: true });
  try {
    // The first plays link every program.
    await play(engine, 1, false, font);
    await play(engine, 1, true, font);
    const rewritten: TextFrame[] = [], anew: TextFrame[] = [];
    for (const scale of [1, 2]) {
      rewritten.push(...await play(engine, scale, false, font));
      anew.push(...await play(engine, scale, true, font));
    }
    return { rewritten, anew };
  } finally {
    engine.dispose();
    canvas.remove();
    document.fonts.delete(face);
  }
}
