import { mkdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Browser } from "@playwright/test";
import {
  createActor,
  createDefaultScene,
  createDefaultSceneLayer,
  createText2DComponent,
  MAIN_SCENE_FILE,
  PROJECT_FILE,
} from "../packages/core/src/index.ts";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createFontPayload } from "../packages/assets/src/font-payload";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, waitForSceneViewportReady } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import type { runTextParityProof, TextParityCase, TextParityDraw } from "../apps/editor/src/testing/text-renderer-parity-proof";
import { encodeRgbaPng } from "../packages/render/src/png-encode";
import { SOFTWARE_GL_ARGS } from "./software-gl";
import { layerRect, textDrawn } from "./canvas-pixels";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Proof = typeof runTextParityProof;
const WIDTH = 1400;
const HEIGHT = 240;
const BACKGROUND = 90;

/** The cases drawn by both renderers, on a page with two device pixels to a CSS pixel (two screen pixels to a text pixel). */
const CASES: Record<string, TextParityCase> = {
  plain: { text: "Haptic text parity: 0123 Wave!", size: 32, zoom: 2 },
  small: { text: "Haptic text parity: 0123 Wave!", size: 11, zoom: 2 },
  outlined: { text: "Haptic text parity: 0123 Wave!", size: 32, outline: 2, zoom: 2 },
  bold: { text: "Haptic text parity: 0123 Wave!", size: 32, bold: true, zoom: 2 },
  italic: { text: "Haptic text parity: 0123 Wave!", size: 32, italic: true, zoom: 2 },
  reveal: { text: "[b]Hello[/b] there, [color=#66ccff]traveller[/color], welcome.", size: 28, rich: true, appearModes: ["fade"], appearProgress: 0.5, zoom: 2 },
  wrapped: { text: "Wrapped text breaks into the same lines whichever renderer draws it.", size: 20, wrapWidth: 260, zoom: 2 },
};

async function drawn(browser: Browser, baseURL: string | undefined, cases: TextParityCase[]) {
  const context = await browser.newContext({ baseURL, deviceScaleFactor: 2 });
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/?test=1&textParityProof=1");
    await page.waitForFunction(() => typeof (window as unknown as { __textParityProof?: unknown }).__textParityProof === "function");
    const results = await page.evaluate(([cases, width, height]) =>
      (window as unknown as { __textParityProof: Proof }).__textParityProof(cases, { width, height }), [cases, WIDTH, HEIGHT] as const);
    expect(errors).toEqual([]);
    return results;
  } finally {
    await context.close();
  }
}

const pixelsOf = (draw: TextParityDraw) => new Uint8Array(Buffer.from(draw.pixels, "base64"));

/** What a draw's pixels show: its ink's box, the fill's coverage, outline-coloured pixels and edge pixels darker or more coloured than they may be. */
function measure(draw: TextParityDraw) {
  const pixels = pixelsOf(draw);
  let left = WIDTH, right = -1, top = HEIGHT, bottom = -1, coverage = 0, outline = 0, dark = 0, tinted = 0;
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const at = (y * WIDTH + x) * 4, r = pixels[at]!, g = pixels[at + 1]!, b = pixels[at + 2]!;
      const ink = Math.max(Math.abs(r - BACKGROUND), Math.abs(g - BACKGROUND), Math.abs(b - BACKGROUND)) > 30;
      if (ink) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
      if (r - Math.max(g, b) > 60) outline += 1;
      else coverage += Math.min(1, Math.max(0, (Math.min(r, g, b) - BACKGROUND) / (255 - BACKGROUND)));
      if (Math.min(r, g, b) < BACKGROUND - 12) dark += 1;
      if (Math.max(r, g, b) - Math.min(r, g, b) > 16) tinted += 1;
    }
  }
  return { box: { left, right, top, bottom, width: right - left + 1, height: bottom - top + 1 }, coverage: Math.round(coverage), outline, dark, tinted };
}

/** The two draws one above the other, top row first (WebGL reads rows bottom-up), as a PNG. */
function sideBySide(bitmap: TextParityDraw, msdf: TextParityDraw): Buffer {
  const out = new Uint8Array(WIDTH * HEIGHT * 2 * 4);
  [bitmap, msdf].forEach((draw, slot) => {
    const pixels = pixelsOf(draw);
    for (let y = 0; y < HEIGHT; y++) out.set(pixels.subarray((HEIGHT - 1 - y) * WIDTH * 4, (HEIGHT - y) * WIDTH * 4), ((slot * HEIGHT) + y) * WIDTH * 4);
  });
  return Buffer.from(encodeRgbaPng(WIDTH, HEIGHT * 2, out));
}

test("Bitmap and MSDF draw the same text in the same box, with similar ink, outline and clean edges", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const names = Object.keys(CASES);
  const results = await drawn(browser, baseURL, names.map((name) => CASES[name]!));
  const shots = process.env.TEXT_PARITY_SHOTS;
  if (shots) mkdirSync(shots, { recursive: true });
  const measured = results.map(({ bitmap, msdf, canvasWeight }, index) => {
    const name = names[index]!;
    const png = sideBySide(bitmap, msdf);
    void testInfo.attach(`text-parity-${name}.png`, { body: png, contentType: "image/png" });
    if (shots) writeFileSync(path.join(shots, `parity-${name}.png`), png);
    return { name, bitmap, msdf, canvasWeight, ink: { bitmap: measure(bitmap), msdf: measure(msdf) } };
  });
  if (shots) console.log(JSON.stringify(measured.map(({ name, bitmap, msdf, canvasWeight, ink }) => ({ name, canvasWeight, layout: [bitmap.layout, msdf.layout].map((layout) => [layout.width, layout.height]), ink }))));
  for (const { name, bitmap, msdf, canvasWeight, ink } of measured) {
    expect([bitmap.renderer, msdf.renderer], name).toEqual(["bitmap", "msdf"]);
    // One layout: the same lines, glyph by glyph, and the same box. The box height may differ by a pixel: the atlas's
    // line box was measured at its own size, in whole pixels, and Bitmap rounds each line up.
    expect(msdf.layout.glyphs.map((glyph) => [glyph.ch, glyph.line]), name).toEqual(bitmap.layout.glyphs.map((glyph) => [glyph.ch, glyph.line]));
    msdf.layout.glyphs.forEach((glyph, at) => expect(Math.abs(glyph.advanceEnd - bitmap.layout.glyphs[at]!.advanceEnd), `${name} ${glyph.ch}`).toBeLessThan(0.75));
    expect(Math.abs(msdf.layout.width - bitmap.layout.width), name).toBeLessThan(1);
    expect(Math.abs(msdf.layout.height - bitmap.layout.height), name).toBeLessThanOrEqual(1);
    // The ink lands in the same place: every edge of its box within two screen pixels (one text pixel).
    for (const edge of ["left", "right", "top", "bottom"] as const) expect(Math.abs(ink.msdf.box[edge] - ink.bitmap.box[edge]), `${name} ${edge}`).toBeLessThanOrEqual(2);
    // Similar visual weight: the fill covers about as much, and an outline about as many pixels.
    // MSDF draws the glyph's own weight and Bitmap what the platform's canvas draws, which macOS thickens: there MSDF is
    // lighter by what the canvas adds, measured from that canvas, and by no more.
    const thickened = Math.max(1, canvasWeight);
    const coverage = ink.msdf.coverage / ink.bitmap.coverage;
    expect(coverage * thickened, `${name} coverage`).toBeGreaterThan(name === "small" ? 0.78 : 0.88);
    expect(coverage, `${name} coverage`).toBeLessThan(1.12);
    if (ink.bitmap.outline > 0) {
      // What the canvas adds to the fill covers as much of the outline drawn beneath it.
      const covered = ink.bitmap.coverage * (1 - 1 / thickened);
      const outline = ink.msdf.outline / (ink.bitmap.outline + covered);
      expect(outline, `${name} outline`).toBeGreaterThan(0.85);
      expect(outline, `${name} outline`).toBeLessThan(1.2);
    } else {
      // A white fill over grey: no edge pixel darker than the background, and colour only where a tag sets it.
      expect(ink.msdf.dark, `${name} dark fringe`).toBe(0);
      expect(ink.msdf.tinted, `${name} colour fringe`).toBeLessThanOrEqual(Math.max(ink.bitmap.tinted * 1.1, 0));
    }
  }
});

const DEFAULT_FONT_GUID = "00000000-0000-4000-8000-0000000000e1";
const DEFAULT_FONT_FAMILY = "Default Atlas Onest";

/** A project whose Default Font has its source and an MSDF atlas pair, with a Scene Layer of MSDF text that names no Font. */
async function defaultFontMsdfProject() {
  const fontBytes = new Uint8Array(await readFile(path.join(process.cwd(), "engine-content/fonts/Onest/Onest-Latin-Variable.woff2")));
  const files = await minimalProjectFiles();
  const versions = createDefaultMigrationRegistry();
  const font = createFontPayload(DEFAULT_FONT_FAMILY, { representations: { source: true, msdfJson: true, msdfPng: true, msdf: true } }) as unknown as Record<string, unknown>;
  // A small atlas: digits on one row of a white 64 x 64 page. Which renderer draws is what this checks.
  const atlas = new TextEncoder().encode(JSON.stringify({
    info: { size: 32 }, common: { scaleW: 64, scaleH: 64, lineHeight: 40, base: 30 }, distanceField: { fieldType: "msdf", distanceRange: 4 },
    chars: Array.from({ length: 10 }, (_, digit) => ({ id: 48 + digit, x: digit * 6, y: 0, width: 6, height: 20, xoffset: 0, yoffset: 10, xadvance: 18 })),
  }));
  const png = encodeRgbaPng(64, 64, new Uint8Array(64 * 64 * 4).fill(255));
  files.set("assets/DefaultAtlasOnest.hasset", await encodeAssetDocument(
    { guid: DEFAULT_FONT_GUID, type: "Font", name: DEFAULT_FONT_FAMILY, version: versions.currentVersion("Font") || 1, payload: font },
    { headerPayload: font, extraChunks: [
      { id: "source", kind: "font", mime: "font/woff2", data: fontBytes },
      { id: "msdf-atlas", kind: "font-msdf", mime: "application/json", data: atlas },
      { id: "msdf-atlas-png", kind: "font-msdf-png", mime: "image/png", data: png },
    ] },
  ));
  const layerGuid = "00000000-0000-4000-8000-0000000000e2";
  const layer = createDefaultSceneLayer();
  // A Custom 3200 x 1800 px canvas: the text sits at its centre.
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
  const text = createText2DComponent("default-msdf");
  text.properties = { ...text.properties, text: "0123456789", size: 48, color: [1, 1, 1], renderer: "msdf", fontAssetGuid: null };
  layer.actors = [createActor("default-msdf-text", "Default MSDF Text", { classId: "SceneLayerActor", components: [text] })];
  files.set("assets/DefaultMsdf.scenelayer.hasset", await encodeAssetDocument({ guid: layerGuid, type: "SceneLayer", name: "DefaultMsdf",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }));
  const scene = createDefaultScene();
  scene.actors = scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId);
  // Over black, the white digits are all that shows.
  scene.settings.environmentColor = [0, 0, 0];
  scene.settings.sceneLayers = [{ assetGuid: layerGuid, zOrder: 0, enabled: true }];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }));
  const project = JSON.parse(new TextDecoder().decode(files.get(PROJECT_FILE)!));
  project.settings.fonts.defaultFontGuid = DEFAULT_FONT_GUID;
  files.set(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(project)));
  return files;
}

type TextRow = { name: string; renderer: string; fontStack: string };

test.describe("Default Font", () => {
test.use({ deviceScaleFactor: 2 });

test("an MSDF text without a Font draws the Default Font's atlas in the editor and in Play", async ({ page }) => {
  test.setTimeout(180_000);
  await openMinimalTestProject(page, await defaultFontMsdfProject());
  // The Scene Layer's own editor viewport draws its texts.
  await openAssetFromBrowser(page, "assets/DefaultMsdf.scenelayer.hasset");
  await waitForSceneViewportReady(page);
  const viewportTexts = () => page.evaluate(() =>
    (globalThis as unknown as { __hapticViewportTest?: { text2dRenderers: () => TextRow[] } }).__hapticViewportTest?.text2dRenderers() ?? []);
  await expect.poll(async () => (await viewportTexts()).map((row) => row.renderer), { timeout: 60_000 }).toEqual(["msdf"]);
  expect((await viewportTexts())[0]!.fontStack).toContain(DEFAULT_FONT_FAMILY);
  // And its pixels show it: white glyphs around where the viewport draws the text's actor.
  const viewportCanvas = page.getByTestId("viewport-canvas");
  await expect.poll(async () => {
    const at = await page.evaluate(() => (globalThis as unknown as { __hapticViewportTest?: { actorCanvasFraction(id: string): { x: number; y: number } | null } })
      .__hapticViewportTest?.actorCanvasFraction("default-msdf-text") ?? null);
    // The viewport fits the whole 3200 x 1800 px canvas, so the 48 px digits are small: a box of their run's size.
    return at !== null && textDrawn(viewportCanvas, { left: at.x - 0.06, right: at.x + 0.06, top: at.y - 0.03, bottom: at.y + 0.03 }, [255, 255, 255]);
  }, { timeout: 30_000 }).toBe(true);
  // The Inspector offers MSDF for the text and says it draws the Default Font's atlas.
  await page.getByTestId("scene-outliner-panel").getByRole("treeitem", { name: "Default MSDF Text (2D Text)", exact: true }).click();
  const renderer = page.locator('[data-property-row-id$="-default-msdf-renderer"]');
  await expect(renderer).toContainText("MSDF");
  const shots = process.env.TEXT_PARITY_SHOTS;
  if (shots) {
    mkdirSync(shots, { recursive: true });
    await renderer.locator("xpath=..").screenshot({ path: path.join(shots, "inspector-default-font-renderer.png"), timeout: 20_000 });
  }
  // Play runs the project's startup Scene, whichever document is open.
  await clickPlayAndWaitForOverlay(page);
  const playTexts = () => page.evaluate(() =>
    (globalThis as unknown as { __hapticPlayTest?: { text2dLayouts: () => TextRow[] } }).__hapticPlayTest?.text2dLayouts() ?? []);
  await expect.poll(async () => (await playTexts()).map((row) => row.renderer), { timeout: 60_000 }).toEqual(["msdf"]);
  // Play draws it: white glyphs at the layer's centre.
  await expect.poll(() => textDrawn(page.getByTestId("play-canvas"), layerRect(0, 0, 10 * 48 * 0.6, 48), [255, 255, 255]), { timeout: 30_000 }).toBe(true);
  // Play loaded the Default Font's own face beside its atlas: a glyph the atlas lacks keeps the Font's face.
  expect(await page.evaluate((family) => [...document.fonts].some((face) => face.family.replace(/"/g, "") === family && face.status === "loaded"), DEFAULT_FONT_FAMILY)).toBe(true);
  await page.getByTestId("play-overlay-close").click();
});
});
