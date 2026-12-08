/**
 * Test-build-only oracle for 2D Text edges: the Feature Test's Scene Layer Actor card label (Onest, bold, 15.6 px,
 * centred) drawn white by a Play compositor over a near-black background, magnified by the layer camera's
 * zoom so a text pixel covers many screen pixels. Returns the image, where each glyph quad lands on it, and the
 * Scene's bitmap glyph page, so a test can check the glyph edges themselves. With `renderer: "msdf"` the label draws
 * from Onest's committed MSDF atlas (made by Haptic's generator), and the result also holds the atlas's advances
 * beside the ones the Bitmap path measures from the same face.
 */
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
// The engine-wide registrations a shipped Engine loads before it exists (multiple render targets among them).
import "@haptic/render/babylon-registrations";
import { engineGlyphAtlasTextures, SceneLayerCompositor } from "@haptic/render/editor-proofs";
import { createText2DMesh, ResourceCache } from "@haptic/render";

const WIDTH = 480;
const HEIGHT = 360;
const BACKGROUND = new Color4(0.02, 0.03, 0.05, 1);
const FONT_GUID = "onest";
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
  antialias?: boolean;
  renderer?: "bitmap" | "msdf";
};

/**
 * Each character's advance at 100 px: from the MSDF atlas (`xadvance` scaled from its `info.size`) and as the Bitmap
 * path measures it (the canvas's width of the character in the same face at weight 400, `measureRawBitmapGlyph`).
 */
function advances(text: string, atlas: { info: { size: number }; chars: Array<{ id: number; xadvance: number }> }) {
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.font = `100px "${FAMILY}"`;
  return [...new Set(text)].map((ch) => ({
    ch,
    msdf: (atlas.chars.find((entry) => entry.id === ch.codePointAt(0))?.xadvance ?? NaN) * 100 / atlas.info.size,
    bitmap: ctx.measureText(ch).width,
  }));
}

export async function runTextEdgeProof(options: TextEdgeProofOptions = {}) {
  const { text = "Card A", size = 15.6, bold = true, zoom = 24, glyph = 0, antialias = true, renderer = "bitmap" } = options;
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
  const engine: AbstractEngine = new Engine(canvas, antialias, { preserveDrawingBuffer: true, stencil: true, useLargeWorldRendering: true });
  engine.setSize(WIDTH, HEIGHT);
  const compositor = new SceneLayerCompositor({ engine });
  const PRESENTING: ReadonlySet<string> = new Set(["hud"]);
  try {
    // One text pixel (1 / 100 unit) per screen pixel at zoom 1.
    const layer = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null,
      canvas: {
        design: { sizeMode: "custom", customSizePx: { width: WIDTH, height: HEIGHT }, rootAnchor: "center", scaling: "fitToScreen" },
        rect: { width: WIDTH / 100, height: HEIGHT / 100, center: [0, 0] },
      } });
    const root = createText2DMesh(layer.scene, "label", {
      text, size, bold, alignment: "center", wrapWidth: 162, wrapHeight: 19.2, fontAssetGuid: FONT_GUID, color: [1, 1, 1], renderer,
    }, {
      pixelsPerUnit: 100,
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
