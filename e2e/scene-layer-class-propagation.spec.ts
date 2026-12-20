import { expect, test, type Page } from "@playwright/test";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, MAIN_CLASS_FILE, MAIN_SCENE_FILE,
  type SerializedComponent,
} from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, waitForSceneViewportReady } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";
import { layerRect, textDrawn } from "./canvas-pixels";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });
test.use({ deviceScaleFactor: 2 });

const LAYER_FILE = "assets/Hud.scenelayer.hasset";

const label = (id: string, text: string, y: number): SerializedComponent => ({
  id, classId: "2DTextComponent", parentId: null,
  properties: { text, size: 96, color: [1, 1, 1] },
  transform: { position: [0, y, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
});

type TestHost = typeof globalThis & {
  __hapticTest: { setMainGraphComponents(components: SerializedComponent[]): Promise<boolean>; dirtyDocuments(): { kind: string; id: string }[] };
  __hapticPlayTest?: { text2dLayouts(): Array<{ name: string; width: number }> };
};

/** The Scene Layer tab's viewport canvas as a data URL, to compare before and after. */
const layerPixels = (page: Page) => page.getByTestId("viewport-canvas").evaluate((node: HTMLCanvasElement) => node.toDataURL());

test("a SceneLayerActor Class edit reaches its instance in an open Scene Layer and in Play", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const files = await minimalProjectFiles();
  const versions = createDefaultMigrationRegistry();
  const classGuid = "00000000-0000-4000-8000-000000000002";
  const layerGuid = "00000000-0000-4000-8000-000000000051";
  // The Class's prefab: one 2D Text. Its instance in the layer is baked from it, as Place Actors bakes one.
  files.set(MAIN_CLASS_FILE, await encodeAssetDocument({
    guid: classGuid, type: "Class", name: "Main", version: versions.currentVersion("Class"),
    payload: { members: [], components: [label("title", "Before", 200)], nodes: [], edges: [] } as unknown as Record<string, unknown>,
  }, { parentClass: "SceneLayerActor" }));
  const layer = createDefaultSceneLayer();
  // A Custom 3200 x 1800 px canvas: positions are its pixels.
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
  layer.actors = [createActor("hud-bar", "Health Bar", {
    classId: "main",
    components: [{ ...label("hud-bar-2DTextComponent-1", "Before", 200), sourceId: "title" }],
  })];
  files.set(LAYER_FILE, await encodeAssetDocument({
    guid: layerGuid, type: "SceneLayer", name: "Hud", version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown>,
  }, { dependencies: [classGuid] }));
  const scene = createDefaultScene();
  // Only the camera, over black: the white texts are all that shows.
  scene.actors = scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId);
  scene.settings.environmentColor = [0, 0, 0];
  scene.settings.sceneLayers = [{ assetGuid: layerGuid, zOrder: 0, enabled: true }];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main", version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown>,
  }, { dependencies: [layerGuid] }));
  await openMinimalTestProject(page, files);

  await openAssetFromBrowser(page, LAYER_FILE);
  await expect(page.getByTestId("document-workspace-scene-layer")).toBeVisible();
  await waitForSceneViewportReady(page);
  const before = await layerPixels(page);
  await page.screenshot({ path: testInfo.outputPath("propagation-before.png") });
  // Opening the layer found nothing to sync: it is not dirty.
  expect(await page.evaluate(() => (globalThis as TestHost).__hapticTest.dirtyDocuments().map((doc) => doc.kind))).toEqual([]);

  await openAssetFromBrowser(page, MAIN_CLASS_FILE);
  await expect(page.locator('[data-testid="document-tab"][data-document-kind="graph"]')).toBeVisible();
  // The Class's Components edit: the title's text changes and a second 2D Text joins it.
  expect(await page.evaluate((components) => (globalThis as TestHost).__hapticTest.setMainGraphComponents(components),
    [label("title", "After", 200), label("subtitle", "Added", -200)])).toBe(true);

  await page.locator('[data-testid="document-tab"][data-document-kind="scene-layer"]').getByTestId("document-tab-select").click();
  await waitForSceneViewportReady(page);
  await expect.poll(() => layerPixels(page), { timeout: 15_000 }).not.toBe(before);
  // The instance follows the Class: its Inspector lists the new row and the changed text.
  await page.getByTestId("tree-row-actor:hud-bar").click();
  await expect(page.getByTestId("component-card-hud-bar-2DTextComponent-1")).toBeVisible();
  await expect(page.getByTestId("component-card-hud-bar-2DTextComponent-2")).toBeVisible();
  await expect(page.getByTestId("component-card-hud-bar-2DTextComponent-1").getByRole("textbox", { name: "Text", exact: true })).toHaveValue("After");
  await expect(page.getByTestId("component-card-hud-bar-2DTextComponent-2").getByRole("textbox", { name: "Text", exact: true })).toHaveValue("Added");
  // Following the Class is not an edit of the layer: only the Class is unsaved.
  expect(await page.evaluate(() => (globalThis as TestHost).__hapticTest.dirtyDocuments().map((doc) => doc.kind).sort()))
    .toEqual(["graph"]);
  await page.screenshot({ path: testInfo.outputPath("propagation-after.png") });

  await clickPlayAndWaitForOverlay(page);
  // Play draws both 2D Texts of the synced instance, read from its pixels where each sits; the saved bake had one.
  const canvas = page.getByTestId("play-canvas");
  for (const [text, y] of [["After", 200], ["Added", -200]] as const) {
    await expect.poll(() => textDrawn(canvas, layerRect(0, y, text.length * 96 * 0.6, 96 * 0.6), [255, 255, 255]), { timeout: 30_000, message: text })
      .toBe(true);
  }
  expect(await page.evaluate(() => ((globalThis as TestHost).__hapticPlayTest?.text2dLayouts() ?? [])
    .filter((layout) => layout.width > 0).length)).toBe(2);
  await page.screenshot({ path: testInfo.outputPath("propagation-play.png") });
});
