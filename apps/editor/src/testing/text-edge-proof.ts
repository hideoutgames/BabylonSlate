/**
 * Test-build-only oracle for 2D Text edges: the Feature Test's Scene Layer Actor card label (Onest, bold, 15.6 px,
 * centred) drawn white by a Play compositor over a near-black background, magnified by the layer camera's
 * zoom so a text pixel covers many screen pixels. Returns the image, where each glyph quad lands on it, and the
 * Scene's bitmap glyph page, so a test can check the glyph edges themselves. With `renderer: "msdf"` the label draws
 * from Onest's committed MSDF atlas (made by Haptic's generator), and the result also holds the atlas's advances
 * beside the ones the Bitmap path measures from the same face. `canvasInkRows` is how tall this platform's own canvas
 * draws the label at the page's device pixel ratio, for a test to compare the glyph page with.
 */
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
// The engine-wide registrations a shipped Engine loads before it exists (multiple render targets among them).
import "@haptic/render/babylon-registrations";
import { engineGlyphAtlasTextures, SceneLayerCompositor } from "@haptic/render/editor-proofs";
import { createText2DMesh, measureRawPixelLine, rasterizeBitmapGlyph, rasterizePixelGlyph, ResourceCache } from "@haptic/render";

const WIDTH = 480;
const HEIGHT = 360;
const BACKGROUND = new Color4(0.02, 0.03, 0.05, 1);
const FONT_GUID = "onest";
/** Alpha (of 255) above which a texel holds ink. */
const INK_ALPHA = 8;
const FAMILY = "HapticTextEdgeProofOnest";
const ONEST_URL = "/engine-content/fonts/Onest/Onest-Latin-Variable.woff2";
const ONEST_MSDF_JSON_URL = "/engine-content/fonts/Onest/Onest-msdf.json";
const ONEST_MSDF_PNG_URL = "/engine-content/fonts/Onest/Onest-msdf.png";

export type TextEdgeProofOptions = {
  text?: string;
  size?: number;
  bold?: boolean;
  /** The layer camera's zoom: screen pixels per text pixel. */
  zoom?: number;
  /** Which glyph (in drawing order) the camera centres on. */
  glyph?: number;
  renderer?: "bitmap" | "msdf";
  /** The text's Opacity. */
  opacity?: number;
};

/**
 * Each character's advance at 100 px: from the MSDF atlas (`xadvance` scaled from its `info.size`) and as the Bitmap
 * path measures it (the canvas's unhinted width of the character in the same face at weight 400, `measureRawBitmapGlyph`).
 */
function advances(text: string, atlas: { info: { size: number }; chars: Array<{ id: number; xadvance: number }> }) {
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.font = `100px "${FAMILY}"`;
  ctx.textRendering = "geometricPrecision";
  return [...new Set(text)].map((ch) => ({
    ch,
    msdf: (atlas.chars.find((entry) => entry.id === ch.codePointAt(0))?.xadvance ?? NaN) * 100 / atlas.info.size,
    bitmap: ctx.measureText(ch).width,
  }));
}

/**
 * Rows of ink this platform's canvas gives `text` drawn on one line at the page's device pixel ratio (whole here), the
 * rows a glyph page of that density holds: how far a rasteriser spreads ink past an outline is its own, and it is not
 * twice as far at twice the size.
 */
function canvasInkRows(text: string, size: number, bold: boolean): number {
  const ratio = devicePixelRatio;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(text.length * size * 2 * ratio);
  canvas.height = Math.ceil(size * 3 * ratio);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.scale(ratio, ratio);
  ctx.font = `${bold ? 700 : 400} ${Math.round(size)}px "${FAMILY}"`;
  // The outline alone, as the engine draws a glyph.
  ctx.textRendering = "geometricPrecision";
  ctx.fillStyle = "#fff";
  ctx.fillText(text, size, Math.round(size * 2));
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let rows = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3]! <= INK_ALPHA) continue;
      rows += 1;
      break;
    }
  }
  return rows;
}

export async function runTextEdgeProof(options: TextEdgeProofOptions = {}) {
  const { text = "Card A", size = 15.6, bold = true, zoom = 24, glyph = 0, renderer = "bitmap", opacity = 1 } = options;
  const bytes = await (await fetch(ONEST_URL)).arrayBuffer();
  const msdf = renderer === "msdf"
    ? { json: new Uint8Array(await (await fetch(ONEST_MSDF_JSON_URL)).arrayBuffer()), png: new Uint8Array(await (await fetch(ONEST_MSDF_PNG_URL)).arrayBuffer()) }
    : null;
  const resourceCache = msdf ? new ResourceCache() : null;
  const face = new FontFace(FAMILY, bytes, { weight: "100 900" });
  await face.load();
  document.fonts.add(face);
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  document.getElementById("root")!.append(canvas);
  // Not multisampled, as the project's Engine makes its canvas: a multisampled one shades a pixel on a glyph quad's
  // diagonal twice, off its centre, and nicks the letter's edge there, which no player sees.
  const engine: AbstractEngine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true, useLargeWorldRendering: true });
  engine.setSize(WIDTH, HEIGHT);
  const compositor = new SceneLayerCompositor({ engine });
  const PRESENTING: ReadonlySet<string> = new Set(["hud"]);
  try {
    // One text pixel (one layer unit) per screen pixel at zoom 1.
    const layer = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null,
      canvas: {
        design: { sizeMode: "custom", customSizePx: { width: WIDTH, height: HEIGHT }, rootAnchor: "center", scaling: "fitToScreen" },
        rect: { width: WIDTH, height: HEIGHT, center: [0, 0] },
      } });
    const root = createText2DMesh(layer.scene, "label", {
      text, size, bold, alignment: "center", wrapWidth: 162, wrapHeight: 19.2, fontAssetGuid: FONT_GUID, color: [1, 1, 1], renderer, opacity,
    }, {
      fontCssStackByGuid: new Map([[FONT_GUID, `"${FAMILY}"`]]),
      ...(msdf && resourceCache ? { resourceCache, fontMsdfJson: new Map([[FONT_GUID, msdf.json]]), fontMsdfPng: new Map([[FONT_GUID, msdf.png]]) } : {}),
    });
    root.computeWorldMatrix(true);
    const glyphs = root.getChildMeshes(false).filter((mesh) => mesh.isVisible && mesh.visibility > 0) as Mesh[];
    /** World-space rectangles of every glyph quad, from their vertices. */
    const quads = glyphs.flatMap((mesh) => {
      mesh.computeWorldMatrix(true);
      const positions = mesh.getVerticesData("position") ?? [];
      const world = mesh.getWorldMatrix();
      const rects: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
      for (let start = 0; start + 12 <= positions.length; start += 12) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let corner = 0; corner < 4; corner += 1) {
          const point = Vector3.TransformCoordinates(new Vector3(positions[start + corner * 3]!, positions[start + corner * 3 + 1]!, 0), world);
          x0 = Math.min(x0, point.x); x1 = Math.max(x1, point.x); y0 = Math.min(y0, point.y); y1 = Math.max(y1, point.y);
        }
        rects.push({ x0, y0, x1, y1 });
      }
      return rects;
    }).sort((a, b) => a.x0 - b.x0);
    const target = quads[Math.min(glyph, quads.length - 1)];
    const centre = target ? { x: (target.x0 + target.x1) / 2, y: (target.y0 + target.y1) / 2 } : { x: 0, y: 0 };
    compositor.setCamera("hud", { x: centre.x, y: centre.y, rotation: 0, zoom });
    let presented = false;
    const deadline = performance.now() + 30_000;
    for (let ready = 0; ready < 4;) {
      await compositor.prepare("hud", () => {});
      engine.beginFrame();
      engine.clear(BACKGROUND, true, true, true);
      presented = false;
      try {
        compositor.render(PRESENTING, (_id, render) => { presented = render(); });
      } finally {
        engine.endFrame();
      }
      if (presented) ready += 1;
      if (performance.now() > deadline) throw new Error("The layer did not present");
      await new Promise<void>((resolve) => setTimeout(resolve, 16));
    }
    const pixels = await engine.readPixels(0, 0, WIDTH, HEIGHT);
    // Each quad on screen, top-left origin, from the camera that drew it.
    const camera = layer.scene.activeCamera!;
    const transform = camera.getViewMatrix().multiply(camera.getProjectionMatrix());
    const viewport = camera.viewport.toGlobal(WIDTH, HEIGHT);
    const project = (x: number, y: number) => Vector3.Project(new Vector3(x, y, 0), Matrix.Identity(), transform, viewport);
    const screenQuads = quads.map((rect) => {
      const a = project(rect.x0, rect.y1), b = project(rect.x1, rect.y0);
      return { x0: a.x, y0: a.y, x1: b.x, y1: b.y };
    });
    // Glyph pages are the Engine's, shared by every Scene on it.
    const page = engineGlyphAtlasTextures(layer.scene.getEngine()).find((texture) => texture.name.startsWith("text2d-glyph-atlas:bilinear:"));
    const size2 = page?.getSize();
    const pagePixels = page ? await page.readPixels() : null;
    return {
      renderer,
      advances: msdf ? advances(text, JSON.parse(new TextDecoder().decode(msdf.json)) as Parameters<typeof advances>[1]) : [],
      width: WIDTH,
      height: HEIGHT,
      background: [BACKGROUND.r, BACKGROUND.g, BACKGROUND.b].map((value) => Math.round(value * 255)),
      pixels: Array.from(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength)),
      quads: screenQuads,
      canvasInkRows: canvasInkRows(text, size, bold),
      page: page && size2 && pagePixels ? {
        width: size2.width, height: size2.height,
        pixels: Array.from(new Uint8Array(pagePixels.buffer, pagePixels.byteOffset, pagePixels.byteLength)),
      } : null,
    };
  } finally {
    await compositor.dispose();
    resourceCache?.dispose();
    engine.dispose();
    canvas.remove();
    document.fonts.delete(face);
  }
}

/**
 * How much ink the engine's Bitmap glyphs of a few letters hold against their outlines' own area, for the Onest face
 * registered as Play registers a project Font (regular) and with its weight range. The bold a canvas makes itself of the
 * regular face is held against that canvas's default drawing at the cell's size instead (`notDefault`: against its other).
 */
export async function runInkWeightProof() {
  const bytes = await (await fetch(ONEST_URL)).arrayBuffer();
  const faces = [new FontFace("HapticInkRegular", bytes.slice(0)), new FontFace("HapticInkVariable", bytes.slice(0), { weight: "100 900" })];
  for (const face of faces) document.fonts.add(await face.load());
  try {
    const CELL_SCALE = 2, letters = "Hapticx03", canvas = document.createElement("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const engine = (family: string, bold: boolean, italic: boolean, size: number) => {
      let ink = 0;
      for (const ch of letters) {
        const { pixels } = rasterizeBitmapGlyph(ch, { bold, italic, underline: false, color: [1, 1, 1], size, outline: 0, outlineColor: [0, 0, 0] },
          `"${family}"`, undefined, undefined, undefined, CELL_SCALE);
        for (let at = 3; at < pixels.length; at += 4) ink += pixels[at]!;
      }
      return ink / CELL_SCALE / CELL_SCALE;
    };
    /**
     * The canvas's own drawing at `scale`, by default unless `rendering` says otherwise, in the glyphs' white: macOS
     * thickens light text more. Past 256 px it fills the outline itself.
     */
    const drawn = (family: string, bold: boolean, italic: boolean, size: number, scale: number, rendering: CanvasTextRendering = "auto") => {
      let ink = 0;
      for (const ch of letters) {
        canvas.width = canvas.height = size * 2 * scale;
        ctx.scale(scale, scale);
        ctx.font = `${italic ? "italic" : "normal"} ${bold ? 700 : 400} ${size}px "${family}"`;
        ctx.textRendering = rendering;
        ctx.fillStyle = "#fff";
        ctx.fillText(ch, size * 0.5, Math.round(size * 1.4));
        const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        for (let at = 3; at < data.length; at += 4) ink += data[at]!;
      }
      return ink / scale / scale;
    };
    const outline = Math.ceil(400 / 16);
    return [16, 32].flatMap((size): Array<{ name: string; ratio: number; notDefault?: number }> => [
      { name: `regular ${size}`, ratio: engine("HapticInkRegular", false, false, size) / drawn("HapticInkRegular", false, false, size, outline) },
      { name: `italic ${size}`, ratio: engine("HapticInkRegular", false, true, size) / drawn("HapticInkRegular", false, true, size, outline) },
      { name: `the Font's bold ${size}`, ratio: engine("HapticInkVariable", true, false, size) / drawn("HapticInkVariable", true, false, size, outline) },
      {
        name: `the canvas's bold ${size}`,
        ratio: engine("HapticInkRegular", true, false, size) / drawn("HapticInkRegular", true, false, size, CELL_SCALE),
        notDefault: engine("HapticInkRegular", true, false, size) / drawn("HapticInkRegular", true, false, size, CELL_SCALE, "geometricPrecision"),
      },
    ]);
  } finally {
    for (const face of faces) document.fonts.delete(face);
  }
}

/**
 * Texels inside an outlined glyph's silhouette that neither its fill nor its outline covers wholly, for characters with
 * a dot and no opening of their own: whatever the ground around the glyph does not reach through uncovered texels.
 */
export async function runOutlineGapProof() {
  const face = new FontFace(FAMILY, await (await fetch(ONEST_URL)).arrayBuffer(), { weight: "100 900" });
  await face.load();
  document.fonts.add(face);
  try {
    const found: Array<{ ch: string; size: number; outline: number; gap: number }> = [];
    for (const ch of "i!.:") for (const size of [16, 32]) for (const outline of [1, 3, 8]) {
      const { width, height, pixels } = rasterizeBitmapGlyph(ch, {
        bold: false, italic: false, underline: false, color: [1, 1, 1], size, outline, outlineColor: [1, 0, 0],
      }, `"${FAMILY}"`, undefined, undefined, undefined, 2);
      const covered = (at: number) => pixels[at * 4 + 3]! >= 250;
      const ground = new Uint8Array(width * height), next = [0];
      ground[0] = 1;
      while (next.length) {
        const at = next.pop()!, x = at % width;
        for (const to of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width]) {
          if (to < 0 || to >= ground.length || ground[to] || covered(to)) continue;
          ground[to] = 1;
          next.push(to);
        }
      }
      let gap = 0;
      for (let at = 0; at < ground.length; at += 1) if (!ground[at] && !covered(at)) gap += 1;
      found.push({ ch, size, outline, gap });
    }
    return found;
  } finally {
    document.fonts.delete(face);
  }
}

/**
 * How much wider the ink of an italic letter is than the ink its cell holds, in whole pixels, for the Onest face as Play
 * registers it (no italic of its own, so the canvas leans it): what the cell cuts off at the sides.
 */
export async function runItalicInkProof() {
  const face = new FontFace("HapticItalicInk", await (await fetch(ONEST_URL)).arrayBuffer());
  await face.load();
  document.fonts.add(face);
  try {
    const stack = `"HapticItalicInk"`;
    const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const inkWidth = (pixels: Uint8ClampedArray, width: number, height: number) => {
      let left = width, right = -1;
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
        if (pixels[(y * width + x) * 4 + 3]! <= INK_ALPHA) continue;
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
      return Math.max(0, right - left + 1);
    };
    const found: Array<{ ch: string; size: number; bold: boolean; outline: number; ink: number; lost: number }> = [];
    for (const size of [16, 64]) for (const bold of [false, true]) for (const outline of [0, 2]) for (const ch of "dlHT4fjpy\u00c9") {
      const cell = rasterizeBitmapGlyph(ch, { bold, italic: true, underline: false, color: [1, 1, 1], size, outline, outlineColor: [1, 1, 1] }, stack);
      canvas.width = canvas.height = size * 4;
      ctx.font = `italic ${bold ? 700 : 400} ${size}px ${stack}`;
      if (!bold) ctx.textRendering = "geometricPrecision";
      ctx.fillStyle = ctx.strokeStyle = "#fff";
      ctx.lineJoin = "round";
      ctx.lineWidth = outline * 2;
      if (outline > 0) ctx.strokeText(ch, size, size * 2);
      ctx.fillText(ch, size, size * 2);
      const ink = inkWidth(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
      found.push({ ch, size, bold, outline, ink, lost: ink - inkWidth(cell.pixels, cell.width, cell.height) });
    }
    return found;
  } finally {
    document.fonts.delete(face);
  }
}

const PIXEL_FONT_URL = "/engine-content/fonts/ArkPixel/ark-pixel-12px-proportional-latin.woff2";
const PIXEL_FONT_FAMILY = "HapticTextEdgeProofArkPixel";
const PIXEL_FONT_SIZE = 12;
/** Times over a glyph is drawn for its outline's coverage: past 256 px, canvases fill the outline itself. */
const OUTLINE_SCALE = 32;

/**
 * The built-in 12 px pixel font's printable characters as the engine rasterizes them, regular and italic, against their
 * outlines: texels filled although the outline covers less than half of them, and texels left empty although it covers
 * more, a tenth either side of half left out. A pixel font has no bold outline: the canvas widens the regular one.
 */
export async function runPixelGlyphProof() {
  const face = new FontFace(PIXEL_FONT_FAMILY, await (await fetch(PIXEL_FONT_URL)).arrayBuffer());
  await face.load();
  document.fonts.add(face);
  try {
    const stack = `"${PIXEL_FONT_FAMILY}"`;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    return (["regular", "italic"] as const).map((name) => {
      const italic = name === "italic";
      const style = { bold: false, italic, underline: false, color: [1, 1, 1] as [number, number, number], size: PIXEL_FONT_SIZE, outline: 0, outlineColor: [0, 0, 0] as [number, number, number] };
      // A cell without an outline keeps one empty texel around the line box.
      const baseline = 1 + measureRawPixelLine(stack, PIXEL_FONT_SIZE, false, italic)!.ascent;
      let filled = 0, beyond = 0, missing = 0;
      for (let code = 0x21; code < 0x7f; code += 1) {
        const ch = String.fromCharCode(code);
        const cell = rasterizePixelGlyph(ch, style, stack, PIXEL_FONT_SIZE)!;
        canvas.width = cell.width * OUTLINE_SCALE;
        canvas.height = cell.height * OUTLINE_SCALE;
        ctx.scale(OUTLINE_SCALE, OUTLINE_SCALE);
        ctx.font = `${italic ? "italic" : "normal"} 400 ${PIXEL_FONT_SIZE}px ${stack}`;
        ctx.fillText(ch, cell.originX, baseline);
        const outline = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        for (let y = 0; y < cell.height; y += 1) {
          for (let x = 0; x < cell.width; x += 1) {
            let sum = 0;
            for (let sy = 0; sy < OUTLINE_SCALE; sy += 1)
              for (let sx = 0; sx < OUTLINE_SCALE; sx += 1) sum += outline[((y * OUTLINE_SCALE + sy) * canvas.width + x * OUTLINE_SCALE + sx) * 4 + 3]!;
            const coverage = sum / 255 / OUTLINE_SCALE ** 2, drawn = cell.pixels[(y * cell.width + x) * 4 + 3]! > 0;
            if (drawn) filled += 1;
            if (drawn && coverage < 0.4) beyond += 1;
            if (!drawn && coverage > 0.6) missing += 1;
          }
        }
      }
      return { style: name, filled, beyond, missing };
    });
  } finally {
    document.fonts.delete(face);
  }
}
