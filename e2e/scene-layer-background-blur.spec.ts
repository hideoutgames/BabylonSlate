import { expect, test, type Page } from "@playwright/test";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, MAIN_SCENE_FILE,
  type SerializedActor, type SerializedComponent,
} from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });
// Two device pixels per CSS pixel: the blur spreads by design pixels, whatever the device's pixel ratio.
test.use({ deviceScaleFactor: 2 });

const STRIPES_LAYER_GUID = "00000000-0000-4000-8000-000000000071";
const BLUR_LAYER_GUID = "00000000-0000-4000-8000-000000000072";
const WHITE_GUID = "00000000-0000-4000-8000-000000000073";
const BLACK_GUID = "00000000-0000-4000-8000-000000000074";
const GREEN_GUID = "00000000-0000-4000-8000-000000000075";
const RED_GUID = "00000000-0000-4000-8000-000000000076";

type FrameHost = { __blurFrames: Record<string, ImageData> };

/** Copies the Play canvas into `name` and returns a hash of its bytes. */
const capture = (page: Page, name: string) => page.getByTestId("play-canvas").evaluate((canvas: HTMLCanvasElement, key) => {
  const copy = document.createElement("canvas");
  copy.width = canvas.width; copy.height = canvas.height;
  const context = copy.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(canvas, 0, 0);
  const image = context.getImageData(0, 0, copy.width, copy.height);
  const host = globalThis as unknown as FrameHost;
  (host.__blurFrames ??= {})[key] = image;
  let hash = 2166136261;
  for (let index = 0; index < image.data.length; index += 1) hash = Math.imul(hash ^ image.data[index]!, 16777619);
  return `${image.width}x${image.height}:${hash >>> 0}`;
}, name);

/** Captures `name` until two reads in a row hold the same bytes and differ from `unlike` (when given). */
async function settledFrame(page: Page, name: string, unlike?: string): Promise<string> {
  let previous = "";
  let current = "";
  await expect.poll(async () => {
    current = await capture(page, name);
    const settled = current === previous && current !== unlike;
    previous = current;
    return settled;
  }, { timeout: 60_000, intervals: [250] }).toBe(true);
  return current;
}

/**
 * The luminance range (max − min) along a horizontal run of a captured frame, between two fractions of its width at
 * a fraction of its height: the stripes' full contrast where they draw sharp, little where they are blurred.
 */
const contrast = (page: Page, name: string, from: number, to: number, v: number) => page.evaluate(([key, a, b, y]) => {
  const image = (globalThis as unknown as FrameHost).__blurFrames[key as string]!;
  const row = Math.floor((y as number) * image.height);
  let min = 255, max = 0;
  for (let x = Math.floor((a as number) * image.width); x < Math.floor((b as number) * image.width); x += 1) {
    const offset = (row * image.width + x) * 4;
    const luminance = 0.299 * image.data[offset]! + 0.587 * image.data[offset + 1]! + 0.114 * image.data[offset + 2]!;
    min = Math.min(min, luminance); max = Math.max(max, luminance);
  }
  return max - min;
}, [name, from, to, v] as const);

/** The RGB of one pixel of a captured frame, at fractions of its width and height. */
const pixel = (page: Page, name: string, u: number, v: number) => page.evaluate(([key, x, y]) => {
  const image = (globalThis as unknown as FrameHost).__blurFrames[key as string]!;
  const offset = (Math.floor((y as number) * image.height) * image.width + Math.floor((x as number) * image.width)) * 4;
  return [image.data[offset]!, image.data[offset + 1]!, image.data[offset + 2]!];
}, [name, u, v] as const);

// Layer pixels: a Custom 3200 × 1800 canvas fitted to the screen, so x -1600..1600 spans its width (fraction (x + 1600) / 3200)
// and y 900..-900 its height (fraction (900 - y) / 1800). Panels draw 100 px squares at scale 1. The lower layer draws
// white stripes 50 px wide every 100 px over black. The upper layer blurs x -1400..-200, y -400..400 (fractions
// 0.0625..0.4375, 0.28..0.72) with a green 200 × 200 px child at its centre (x -800); then draws its own red stripes in
// the black gaps over x 200..1400, and after them a second blur over x 400..1200 (fractions 0.625..0.875), y -400..400.
// Blur Strength 60 spreads 60 px, enough to flatten a 100 px stripe period.
const MIDDLE = 0.5, ABOVE = 0.15;

test("A 2D Background Blur blurs the lower layer and its layer's earlier visuals inside its rectangle, and draws its child sharp", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && /webgl|shader|glsl|gl_invalid|program|compile/i.test(message.text())) errors.push(message.text());
  });
  const files = await minimalProjectFiles();
  const versions = createDefaultMigrationRegistry();
  const material = async (guid: string, name: string, color: [number, number, number]) => {
    const document = createDefaultMaterialDocument(name, "ui");
    document.nodes[0]!.properties.value = color;
    files.set(`assets/${name}.material.hasset`, await encodeAssetDocument({
      guid, type: "Material", name, version: versions.currentVersion("Material"), payload: document as unknown as Record<string, unknown>,
    }));
  };
  await material(WHITE_GUID, "White", [1, 1, 1]);
  await material(BLACK_GUID, "Black", [0, 0, 0]);
  await material(GREEN_GUID, "Green", [0, 1, 0]);
  await material(RED_GUID, "Red", [1, 0, 0]);
  const placed = (position: [number, number], scale: [number, number], degrees = 0) => ({
    position: [position[0], position[1], 0] as [number, number, number],
    rotation: [0, 0, Math.sin(degrees * Math.PI / 360), Math.cos(degrees * Math.PI / 360)] as [number, number, number, number],
    scale: [scale[0], scale[1], 1] as [number, number, number],
  });
  const quad = (id: string, materialGuid: string): SerializedComponent => ({ id, classId: "2DMaterialComponent", properties: { materialGuid } });
  const blur = (id: string, properties: Record<string, unknown> = {}): SerializedComponent =>
    ({ id, classId: "2DBackgroundBlurComponent", properties: { blurStrength: 60, cornerRadius: 0, hitTest: "ignore", ...properties } });
  const stripes = (prefix: string, from: number, to: number, offset: number, materialGuid: string): SerializedActor[] => {
    const actors: SerializedActor[] = [];
    for (let x = from; x < to; x += 1)
      actors.push(createActor(`${prefix}-${x}`, `Stripe ${x}`, { classId: "SceneLayerActor", transform: placed([(x + offset) * 100, 0], [0.5, 18]), components: [quad(`${prefix}-q${x}`, materialGuid)] }));
    return actors;
  };
  const layer = async (guid: string, name: string, actors: SerializedActor[]) => {
    const document = createDefaultSceneLayer();
    document.settings.canvas = { ...document.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
    document.actors = actors;
    files.set(`assets/${name}.scenelayer.hasset`, await encodeAssetDocument({
      guid, type: "SceneLayer", name, version: versions.currentVersion("SceneLayer"), payload: document as unknown as Record<string, unknown>,
    }, { dependencies: [WHITE_GUID, BLACK_GUID, GREEN_GUID, RED_GUID] }));
  };
  await layer(STRIPES_LAYER_GUID, "Stripes", [
    createActor("backdrop", "Backdrop", { classId: "SceneLayerActor", transform: placed([0, 0], [32, 18]), components: [quad("black", BLACK_GUID)] }),
    ...stripes("lower", -16, 16, 0.25, WHITE_GUID),
  ]);
  await layer(BLUR_LAYER_GUID, "Blur", [
    createActor("glass", "Glass", { classId: "SceneLayerActor", transform: placed([-800, 0], [12, 8]), components: [blur("glass-blur")] }),
    createActor("badge", "Badge", { classId: "SceneLayerActor", parentId: "glass", transform: placed([0, 0], [2, 2]),
      layoutSlot: { horizontalAlignment: "center", verticalAlignment: "center" }, components: [quad("badge-green", GREEN_GUID)] }),
    ...stripes("upper", 2, 14, 0.75, RED_GUID),
    createActor("frost", "Frost", { classId: "SceneLayerActor", transform: placed([800, 0], [8, 8]), components: [blur("frost-blur")] }),
    // Turned 20°, rounded, tinted blue and partly transparent, below the first; and one over the second's top edge.
    createActor("tilt", "Tilt", { classId: "SceneLayerActor", transform: placed([-800, -650], [8, 2.4], 20),
      components: [blur("tilt-blur", { cornerRadius: 60, tint: [0.5, 0.7, 1, 1], opacity: 0.85 })] }),
    createActor("overlap", "Overlap", { classId: "SceneLayerActor", transform: placed([800, 500], [6, 3]), components: [blur("overlap-blur", { blurStrength: 30 })] }),
  ]);
  const document = createDefaultScene();
  document.actors = document.actors.filter((actor) => actor.id === document.settings.defaultCameraActorId);
  document.settings.sceneLayers = [{ assetGuid: STRIPES_LAYER_GUID, zOrder: 1, enabled: true }, { assetGuid: BLUR_LAYER_GUID, zOrder: 2, enabled: true }];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main", version: versions.currentVersion("Scene"),
    payload: document as unknown as Record<string, unknown>,
  }, { dependencies: [STRIPES_LAYER_GUID, BLUR_LAYER_GUID] }));

  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await clickPlayAndWaitForOverlay(page);
  const isGreen = (rgb: number[]) => rgb[1]! > 200 && rgb[0]! < 40 && rgb[2]! < 40;
  await expect.poll(async () => {
    await capture(page, "blurred");
    return isGreen(await pixel(page, "blurred", 0.25, MIDDLE)) && await contrast(page, "blurred", 0.45, 0.55, ABOVE) > 200;
  }, { timeout: 60_000 }).toBe(true);
  const blurred = await settledFrame(page, "blurred");
  await page.getByTestId("play-canvas").screenshot({ path: testInfo.outputPath("scene-layer-background-blur.png") });

  // Outside both blurs (above them, and between them) the stripes are sharp: full contrast.
  expect(await contrast(page, "blurred", 0.1, 0.4, ABOVE)).toBeGreaterThan(200);
  expect(await contrast(page, "blurred", 0.44, 0.56, MIDDLE)).toBeGreaterThan(200);
  // Inside the first blur, left and right of its child: the lower layer's stripes are smoothed.
  expect(await contrast(page, "blurred", 0.1, 0.2, MIDDLE)).toBeLessThan(60);
  expect(await contrast(page, "blurred", 0.3, 0.4, MIDDLE)).toBeLessThan(60);
  // Inside the second: the lower layer's white stripes and its own layer's earlier red ones, both smoothed into one
  // even pink.
  expect(await contrast(page, "blurred", 0.67, 0.83, MIDDLE)).toBeLessThan(60);
  const pink = await pixel(page, "blurred", 0.75, MIDDLE);
  expect(pink[0]).toBeGreaterThan(200);
  expect(pink[1]).toBeGreaterThan(90);
  expect(pink[1]).toBeLessThan(170);
  // The turned one blurs at its centre (x -8, y -6.5: fractions 0.25, 0.861), tinted blue, with 15 % of the sharp
  // stripes left by its Opacity 0.85; the overlapping one blurs above the second (y 5.5: fraction 0.194).
  expect(await contrast(page, "blurred", 0.2, 0.3, 0.861)).toBeLessThan(60);
  const blue = await pixel(page, "blurred", 0.25, 0.861);
  expect(blue[2]).toBeGreaterThan(blue[0]! + 30);
  expect(await contrast(page, "blurred", 0.67, 0.83, 0.194)).toBeLessThan(80);
  // Its child draws after it, sharp: pure green right up to its edges (x -9..-7, fractions 0.21875..0.28125).
  expect(isGreen(await pixel(page, "blurred", 0.222, MIDDLE))).toBe(true);
  expect(isGreen(await pixel(page, "blurred", 0.278, MIDDLE))).toBe(true);
  expect(isGreen(await pixel(page, "blurred", 0.2125, MIDDLE))).toBe(false);

  // Blurring is deterministic frame to frame: a later frame holds the same bytes.
  expect(await settledFrame(page, "again")).toBe(blurred);

  await page.getByTestId("play-overlay-close").click();

  // The Scene Layer viewport draws it through the same path: over the editor's own picture of the layer.
  await openAssetFromBrowser(page, "assets/Blur.scenelayer.hasset");
  const workspace = page.getByTestId("document-workspace-scene-layer");
  await expect(workspace.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 30_000 });
  await workspace.getByTestId("tree-row-actor:glass").click();
  await page.waitForTimeout(1_500);
  await page.screenshot({ path: testInfo.outputPath("scene-layer-background-blur-editor.png") });
  const strength = page.getByText("Blur Strength", { exact: true });
  await strength.scrollIntoViewIfNeeded();
  await expect(strength).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("scene-layer-background-blur-inspector.png") });
  expect(errors).toEqual([]);
});
