/**
 * Test-build-only oracle for Bitmap and MSDF 2D Text parity: the same text in Onest drawn by a Scene Layer compositor
 * once with each renderer, over a mid-grey background, with each draw's pixels and laid-out layout returned so a test can
 * compare box, lines, ink, outline and edges.
 *
 * The MSDF atlas is computed here, at run time, from the same Onest face the Bitmap glyphs rasterize: each glyph drawn
 * four times over, its exact Euclidean distance transform taken inside and outside, and the signed distance stored in all
 * three channels (a single-channel field is a valid MSDF: its median is the distance). Its JSON is msdf-bmfont's, with the
 * face's own advances, line box and the field's distance range, as a generated atlas carries them.
 */
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Color4 } from "@babylonjs/core/Maths/math.color";
// The engine-wide registrations a shipped Engine loads before it exists (multiple render targets among them).
import "@haptic/render/babylon-registrations";
import { SceneLayerCompositor } from "@haptic/render/editor-proofs";
import { TEXT2D_REFERENCE_SIZE } from "@haptic/core";
import { createText2DMesh, ResourceCache, text2DMeshLayout } from "@haptic/render";

const BACKGROUND = new Color4(90 / 255, 90 / 255, 90 / 255, 1);
const FONT_GUID = "onest";
const FAMILY = "HapticTextParityOnest";
const ONEST_URL = "/engine-content/fonts/Onest/Onest-Latin-Variable.woff2";
/** Atlas texels per em, the field's range in texels, and the supersampling the distance transform runs at. */
const ATLAS_EM = 48;
const ATLAS_RANGE = 8;
const SUPERSAMPLE = 4;
const CHARACTERS = Array.from({ length: 0x7f - 0x21 }, (_, index) => String.fromCodePoint(0x21 + index)).join("");

export type TextParityCase = {
  text: string;
  size: number;
  rich?: boolean;
  bold?: boolean;
  italic?: boolean;
  outline?: number;
  outlineColor?: [number, number, number];
  appearModes?: string[];
  appearProgress?: number;
  wrapWidth?: number;
  /** Screen pixels per text pixel (the layer camera's zoom). */
  zoom?: number;
};

export type TextParityDraw = {
  renderer: string;
  layout: { width: number; height: number; lines: number[]; glyphs: Array<{ ch: string; line: number; advanceEnd: number }> };
  /** RGBA rows bottom-up, as WebGL reads them, in base64. */
  pixels: string;
};

export type TextParityResult = {
  bitmap: TextParityDraw;
  msdf: TextParityDraw;
  /** How much heavier this platform's canvas draws the case's letters at Bitmap's size than at the atlas's (`canvasWeight`). */
  canvasWeight: number;
};

/** One-dimensional squared Euclidean distance transform (Felzenszwalb and Huttenlocher). */
function edt1d(f: Float64Array, n: number, out: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    while (s <= z[k]!) {
      k--;
      s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++;
    out[q] = (q - v[k]!) * (q - v[k]!) + f[v[k]!]!;
  }
}

/** Distance from each pixel to the nearest pixel where `inside(index)` is true, in pixels. */
function distanceTo(width: number, height: number, inside: (index: number) => boolean): Float64Array {
  const grid = new Float64Array(width * height);
  for (let index = 0; index < grid.length; index++) grid[index] = inside(index) ? 0 : 1e20;
  const n = Math.max(width, height);
  const f = new Float64Array(n), out = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) f[y] = grid[y * width + x]!;
    edt1d(f, height, out, v, z);
    for (let y = 0; y < height; y++) grid[y * width + x] = out[y]!;
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) f[x] = grid[y * width + x]!;
    edt1d(f, width, out, v, z);
    for (let x = 0; x < width; x++) grid[y * width + x] = Math.sqrt(out[x]!);
  }
  return grid;
}

/** The face's msdf-bmfont atlas, computed from its canvas glyphs: JSON and PNG bytes. */
async function onestAtlas(): Promise<{ json: Uint8Array; png: Uint8Array }> {
  const measure = document.createElement("canvas").getContext("2d")!;
  measure.font = `${ATLAS_EM}px "${FAMILY}"`;
  // Measure line box and advances at Bitmap's reference size and scale to the atlas em: Linux canvas rounds
  // measureText to whole pixels at the queried size, which at 48 px quantizes xadvance enough to shift cell widths.
  const reference = document.createElement("canvas").getContext("2d")!;
  reference.font = `normal 400 ${TEXT2D_REFERENCE_SIZE}px "${FAMILY}"`;
  const toAtlas = ATLAS_EM / TEXT2D_REFERENCE_SIZE;
  const line = reference.measureText("Hg");
  const base = line.fontBoundingBoxAscent * toAtlas;
  const lineHeight = (line.fontBoundingBoxAscent + line.fontBoundingBoxDescent) * toAtlas;
  const page = 512, pixels = new Uint8ClampedArray(page * page * 4);
  const chars: Array<Record<string, number>> = [];
  let penX = 1, penY = 1, row = 0;
  const half = ATLAS_RANGE / 2;
  for (const ch of CHARACTERS) {
    const metrics = measure.measureText(ch);
    const left = Math.ceil(metrics.actualBoundingBoxLeft), right = Math.ceil(metrics.actualBoundingBoxRight);
    const ascent = Math.ceil(metrics.actualBoundingBoxAscent), descent = Math.ceil(metrics.actualBoundingBoxDescent);
    const width = left + right + ATLAS_RANGE, height = ascent + descent + ATLAS_RANGE;
    if (penX + width + 1 > page) { penX = 1; penY += row + 1; row = 0; }
    // The glyph drawn four times over, its coverage cut at half into inside and outside.
    const hiW = width * SUPERSAMPLE, hiH = height * SUPERSAMPLE;
    const canvas = document.createElement("canvas");
    canvas.width = hiW;
    canvas.height = hiH;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    context.font = `${ATLAS_EM * SUPERSAMPLE}px "${FAMILY}"`;
    context.fillStyle = "#fff";
    context.fillText(ch, (half + left) * SUPERSAMPLE, (half + ascent) * SUPERSAMPLE);
    const coverage = context.getImageData(0, 0, hiW, hiH).data;
    const ink = (index: number) => coverage[index * 4 + 3]! >= 128;
    const toInk = distanceTo(hiW, hiH, ink), toSpace = distanceTo(hiW, hiH, (index) => !ink(index));
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        // A texel's signed distance in texels: the mean over its supersampled pixels, positive inside.
        let sum = 0;
        for (let sy = 0; sy < SUPERSAMPLE; sy++) for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const index = (y * SUPERSAMPLE + sy) * hiW + x * SUPERSAMPLE + sx;
          sum += ink(index) ? toSpace[index]! - 0.5 : -(toInk[index]! - 0.5);
        }
        const field = Math.round(Math.min(1, Math.max(0, 0.5 + sum / (SUPERSAMPLE * SUPERSAMPLE) / SUPERSAMPLE / ATLAS_RANGE)) * 255);
        const at = ((penY + y) * page + penX + x) * 4;
        pixels[at] = pixels[at + 1] = pixels[at + 2] = field;
        pixels[at + 3] = 255;
      }
    }
    chars.push({
      id: ch.codePointAt(0)!, x: penX, y: penY, width, height,
      xoffset: -(half + left), yoffset: base - (half + ascent), xadvance: reference.measureText(ch).width * toAtlas,
    });
    penX += width + 1;
    row = Math.max(row, height);
  }
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = page;
  canvas.getContext("2d")!.putImageData(new ImageData(pixels, page, page), 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error("PNG encode failed")), "image/png"));
  const json = new TextEncoder().encode(JSON.stringify({
    info: { face: FAMILY, size: ATLAS_EM },
    common: { lineHeight, base, scaleW: page, scaleH: page, pages: 1 },
    distanceField: { fieldType: "msdf", distanceRange: ATLAS_RANGE },
    chars,
  }));
  return { json, png: new Uint8Array(await blob.arrayBuffer()) };
}

/**
 * How much heavier this platform's canvas draws `characters` at the size Bitmap rasterizes them than at the size the
 * atlas above is made from, as a ratio of the ink's areas. A canvas that fills the outline gives about 1; macOS thickens
 * letters, by about the same part of a pixel at any size, so the smaller ones come out heavier.
 */
function canvasWeight(characters: readonly string[], { size, bold, italic }: TextParityCase): number {
  const area = (px: number) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = px * 2;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    context.font = `${italic ? "italic" : "normal"} ${bold ? 700 : 400} ${px}px "${FAMILY}"`;
    context.fillStyle = "#fff";
    let ink = 0;
    for (const ch of characters) {
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.fillText(ch, px * 0.5, Math.round(px * 1.4));
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      for (let at = 3; at < data.length; at += 4) ink += data[at]!;
    }
    return ink / (px * px);
  };
  return area(size * devicePixelRatio) / area(ATLAS_EM * SUPERSAMPLE);
}

function base64(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

let atlas: Promise<{ json: Uint8Array; png: Uint8Array }> | null = null;
let face: FontFace | null = null;

/** Draw `cases`, each with Bitmap and then MSDF, on a `width` x `height` canvas. */
export async function runTextParityProof(cases: TextParityCase[], options: { width?: number; height?: number } = {}): Promise<TextParityResult[]> {
  const width = options.width ?? 640, height = options.height ?? 160;
  if (!face) {
    const bytes = await (await fetch(ONEST_URL)).arrayBuffer();
    // Registered as the engine registers a Font (one regular face): bold and italic are the canvas's own.
    face = new FontFace(FAMILY, bytes);
    await face.load();
    document.fonts.add(face);
  }
  atlas ??= onestAtlas();
  const { json, png } = await atlas;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  document.getElementById("root")!.append(canvas);
  // Not multisampled, as the project's Engine makes its canvas.
  const engine: AbstractEngine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true, useLargeWorldRendering: true });
  engine.setSize(width, height);
  const resourceCache = new ResourceCache();
  const results: TextParityResult[] = [];
  try {
    for (const entry of cases) {
      const draw = async (renderer: "bitmap" | "msdf"): Promise<TextParityDraw> => {
        const compositor = new SceneLayerCompositor({ engine });
        try {
          const layer = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null,
            canvas: {
              design: { sizeMode: "custom", customSizePx: { width, height }, rootAnchor: "center", scaling: "fitToScreen" },
              rect: { width, height, center: [0, 0] },
            } });
          const { zoom = 1, rich = false, ...properties } = entry;
          const root = createText2DMesh(layer.scene, "label", {
            ...properties, renderer, alignment: "center", wrapWidth: entry.wrapWidth ?? 0, wrapHeight: 0, fontAssetGuid: FONT_GUID, color: [1, 1, 1],
            outlineColor: entry.outlineColor ?? [0.9, 0.1, 0.1],
          }, {
            resourceCache, fontCssStackByGuid: new Map([[FONT_GUID, `"${FAMILY}"`]]),
            fontMsdfJson: new Map([[FONT_GUID, json]]), fontMsdfPng: new Map([[FONT_GUID, png]]),
          }, { rich });
          compositor.setCamera("hud", { x: 0, y: 0, rotation: 0, zoom });
          let presented = false;
          const deadline = performance.now() + 30_000;
          for (let ready = 0; ready < 4;) {
            await compositor.prepare("hud", () => {});
            engine.beginFrame();
            engine.clear(BACKGROUND, true, true, true);
            presented = false;
            try {
              compositor.render(new Set(["hud"]), (_id, render) => { presented = render(); });
            } finally {
              engine.endFrame();
            }
            if (presented) ready += 1;
            if (performance.now() > deadline) throw new Error("The layer did not present");
            await new Promise<void>((resolve) => setTimeout(resolve, 16));
          }
          const read = await engine.readPixels(0, 0, width, height);
          const layout = text2DMeshLayout(root)!;
          return {
            renderer: (root.metadata as { text2dRenderer: string }).text2dRenderer,
            layout: {
              width: layout.width, height: layout.height, lines: layout.lines.map((line) => line.width),
              glyphs: layout.items.filter((item) => item.kind === "glyph").map((item) => ({ ch: item.ch ?? "", line: item.line, advanceEnd: item.advanceEnd })),
            },
            pixels: base64(new Uint8Array(read.buffer, read.byteOffset, read.byteLength)),
          };
        } finally {
          await compositor.dispose();
        }
      };
      const bitmap = await draw("bitmap"), msdf = await draw("msdf");
      const characters = [...new Set(bitmap.layout.glyphs.map((glyph) => glyph.ch).filter((ch) => ch.trim()))];
      results.push({ bitmap, msdf, canvasWeight: canvasWeight(characters, entry) });
    }
    return results;
  } finally {
    resourceCache.dispose();
    engine.dispose();
    canvas.remove();
  }
}
