import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, createMeshComponent, identitySerializedTransform, MAIN_SCENE_FILE, normalizeRenderingQuality,
  normalizeRenderProjectSettings, normalizeShadowScalabilitySettings,
  PROJECT_FILE, type ProjectDocument,
} from "../packages/core/src/index.ts";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI) test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });
// HAPTIC_BLACK_BARS_OUT (an absolute folder) keeps the game as each run shows it.
const OUT = process.env.HAPTIC_BLACK_BARS_OUT;
const LAYER_GUID = "00000000-0000-4000-8000-000000000091";
const versions = createDefaultMigrationRegistry();

/** A 1920 x 1080 game with Black Bars: lit shapes and, with `layer`, a Scene Layer whose square marks design pixels. */
async function projectFiles(upscaling: "smooth" | "pixelated", layer: boolean) {
  const files = await minimalProjectFiles();
  const project = JSON.parse(new TextDecoder().decode(files.get(PROJECT_FILE)!)) as ProjectDocument;
  project.settings.render = normalizeRenderProjectSettings({
    ...project.settings.render, customResolution: true, width: 1920, height: 1080, blackBars: true, upscaling,
  });
  files.set(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(project)));
  const scene = createDefaultScene();
  scene.actors = scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId ||
    actor.components.some((component) => component.classId === "LightComponent"));
  scene.settings.environmentColor = [0, 0, 0];
  scene.settings.environmentSource = "none";
  scene.settings.grid.showGrid = false;
  const shape = (id: string, kind: "sphere" | "box", x: number, scale: number) => createActor(id, id, {
    transform: { position: [x, 0, 0], rotation: [0, 0, 0, 1], scale: [scale, scale, scale] },
    components: [createMeshComponent(`${id}-mesh`, kind)],
  });
  scene.actors.push(shape("ball", "sphere", -300, 2.5), shape("crate", "box", 250, 1.5));
  const dependencies: string[] = [];
  if (layer) {
    const hud = createDefaultSceneLayer();
    // 200 x 200 design pixels, up and right of the centre.
    hud.actors = [createActor("mark", "Mark", {
      classId: "SceneLayerActor", transform: { ...identitySerializedTransform(), position: [600, 300, 0], scale: [2, 2, 1] },
      components: [{ id: "mark-texture", classId: "2DTextureComponent", parentId: null, properties: { tint: [1, 0, 1, 1] } }],
    })];
    files.set("assets/Hud.scenelayer.hasset", await encodeAssetDocument({ guid: LAYER_GUID, type: "SceneLayer", name: "Hud",
      version: versions.currentVersion("SceneLayer"), payload: hud as unknown as Record<string, unknown> }));
    scene.settings.sceneLayers = [{ assetGuid: LAYER_GUID, zOrder: 0, enabled: true }];
    dependencies.push(LAYER_GUID);
  }
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }, { dependencies }));
  return files;
}

type Shown = {
  /** The Play canvas's bitmap and CSS size, and the world's render size. */
  bitmap: [number, number]; css: [number, number]; world: [number, number];
  /** Bounds of the lit shapes left and right of the centre, and of the layer's magenta mark, as fractions of the view. */
  ball: number[]; crate: number[]; mark: number[] | null;
};

async function play(page: Page, name: string, upscaling: "smooth" | "pixelated", layer: boolean): Promise<Shown> {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openMinimalTestProject(page, await projectFiles(upscaling, layer), {
    // The Medium level's Resolution Scale, 85%.
    scalability: { quality: normalizeRenderingQuality(undefined), shadows: normalizeShadowScalabilitySettings(undefined) },
  });
  await openMainScene(page);
  await page.setViewportSize({ width: 844, height: 390 });
  await clickPlayAndWaitForOverlay(page);
  const canvas = page.getByTestId("play-canvas");
  const read = () => canvas.evaluate((node: HTMLCanvasElement): Omit<Shown, "world"> => {
    const copy = document.createElement("canvas");
    copy.width = node.width; copy.height = node.height;
    const context = copy.getContext("2d")!;
    context.drawImage(node, 0, 0);
    const { width, height } = copy, data = context.getImageData(0, 0, width, height).data;
    const bounds = (from: number, to: number, holds: (r: number, g: number, b: number) => boolean) => {
      let x0 = width, x1 = -1, y0 = height, y1 = -1;
      for (let y = 0; y < height; y++) for (let x = Math.floor(from * width); x < Math.floor(to * width); x++) {
        const at = (y * width + x) * 4;
        if (!holds(data[at]!, data[at + 1]!, data[at + 2]!)) continue;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      return x1 < 0 ? null : [x0 / width, y0 / height, (x1 + 1) / width, (y1 + 1) / height];
    };
    const magenta = (r: number, g: number, b: number) => r > 200 && b > 200 && g < 60;
    const lit = (r: number, g: number, b: number) => r + g + b > 60 && !magenta(r, g, b);
    const box = node.getBoundingClientRect();
    return { bitmap: [width, height], css: [box.width, box.height], ball: bounds(0, 0.5, lit) ?? [], crate: bounds(0.5, 1, lit) ?? [], mark: bounds(0, 1, magenta) };
  });
  await expect.poll(async () => { const shown = await read(); return shown.ball.length > 0 && shown.crate.length > 0 && (!layer || shown.mark !== null); }, { timeout: 30_000 }).toBe(true);
  if (OUT) {
    mkdirSync(OUT, { recursive: true });
    await page.screenshot({ path: join(OUT, `${name}.png`) });
  }
  const world = await page.evaluate(() => {
    const { width, height } = (window as unknown as { __hapticPlayTest: { rendering(): { width: number; height: number } } }).__hapticPlayTest.rendering();
    return [width, height] as [number, number];
  });
  const shown = { ...await read(), world };
  await page.getByTestId("play-overlay-close").click();
  return shown;
}

for (const layer of [false, true]) {
  test(`Black Bars on a phone draw the world at the size they show it, framed the same${layer ? ", under a Scene Layer at the design size" : ""}`, async ({ page }) => {
    test.setTimeout(240_000);
    // Pixelated keeps every design pixel: on a screen smaller than the design size it is fitted as Smooth is.
    const exact = await play(page, `black-bars-phone-design-size${layer ? "-layer" : ""}`, "pixelated", layer);
    const shown = await play(page, `black-bars-phone-shown-size${layer ? "-layer" : ""}`, "smooth", layer);
    console.log(`black bars at 844 x 390: ${JSON.stringify({ exact, shown })}`);
    expect(exact.world).toEqual([1920, 1080]);
    // 1920 x 1080 shows at 693 x 390 CSS pixels, and Medium draws 85% of those: 16 x 9 times 36.
    expect(shown.world).toEqual([576, 324]);
    // The canvas covers the same rectangle; without layers its bitmap is the world, with them the design size.
    expect(shown.css).toEqual(exact.css);
    expect(shown.bitmap).toEqual(layer ? [1920, 1080] : shown.world);
    // Everything stands where it did, to within two of the smaller world's pixels.
    for (const part of ["ball", "crate"] as const)
      for (const [index, value] of shown[part].entries()) expect(Math.abs(value - exact[part][index]!), `${part} ${index}`).toBeLessThan(2 / shown.world[1]);
    if (layer) expect(shown.mark).toEqual(exact.mark);
  });
}
