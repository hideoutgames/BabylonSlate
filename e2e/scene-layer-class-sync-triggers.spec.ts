import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  classHeaderMeta, createActor, createDefaultScene, createDefaultSceneLayer, MAIN_CLASS_FILE, MAIN_SCENE_FILE,
  type SerializedComponent, type SerializedScene,
} from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, waitForSceneViewportReady } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPreviewBuildBoot } from "./play";
import { placedInstanceRows } from "./class-instance";
import { saveAllIfEnabled } from "./save-all";
import { SOFTWARE_GL_ARGS } from "./software-gl";
import { layerRect, textDrawn } from "./canvas-pixels";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });
test.use({ deviceScaleFactor: 2 });

const LAYER_FILE = "assets/Hud.scenelayer.hasset";
const FRAME_FILE = "assets/Frame.class.hasset";
const CLASS_GUID = "00000000-0000-4000-8000-000000000002";
const FRAME_GUID = "00000000-0000-4000-8000-000000000003";
const LAYER_GUID = "00000000-0000-4000-8000-000000000051";

const label = (id: string, text: string, y: number): SerializedComponent => ({
  id, classId: "2DTextComponent", parentId: null,
  properties: { text, size: 96, color: [1, 1, 1] },
  transform: { position: [0, y, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
});

type TestHost = typeof globalThis & {
  __hapticTest: {
    setMainGraphComponents(components: SerializedComponent[]): Promise<boolean>;
    openDocumentContent(path: string): unknown;
    touchAssetOnDisk(path: string, bytes?: number[]): Promise<void>;
    runForegroundRescan(): Promise<void>;
  };
  __hapticPlayTest?: { text2dLayouts(): Array<{ name: string; width: number }> };
  __hapticPrefabViewportTest?: { actorCanvasFraction(id: string): { x: number; y: number } | null };
};

const versions = createDefaultMigrationRegistry();

/** A SceneLayerActor Class file whose saved header lists its components, as Save writes it. */
const classFile = (guid: string, name: string, components: SerializedComponent[]) => {
  const payload = { members: [], components, nodes: [], edges: [] };
  return encodeAssetDocument({
    guid, type: "Class", name, version: versions.currentVersion("Class"), payload: payload as unknown as Record<string, unknown>,
  }, { parentClass: "SceneLayerActor", headerMeta: classHeaderMeta(payload) });
};

/**
 * Main (a SceneLayerActor Class) with `classRows`, a Frame Class to reparent it onto, and a Hud Scene Layer, listed by
 * the Main Scene, whose Health Bar instance was placed from Main's `title` row alone. The layer has a Custom 3200 × 1800 px
 * canvas, so positions are its pixels, and the Scene holds only its camera over black, so white text is all that shows.
 */
async function project(classRows: SerializedComponent[]) {
  const files = await minimalProjectFiles();
  files.set(MAIN_CLASS_FILE, await classFile(CLASS_GUID, "Main", classRows));
  files.set(FRAME_FILE, await classFile(FRAME_GUID, "Frame", [label("frame", "Frame", 0)]));
  const layer = createDefaultSceneLayer();
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
  layer.actors = [createActor("hud-bar", "Health Bar", {
    classId: "main",
    components: placedInstanceRows([label("title", "Before", 200)]),
  })];
  files.set(LAYER_FILE, await encodeAssetDocument({
    guid: LAYER_GUID, type: "SceneLayer", name: "Hud", version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown>,
  }, { dependencies: [CLASS_GUID] }));
  const scene = createDefaultScene();
  scene.actors = scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId);
  scene.settings.environmentColor = [0, 0, 0];
  scene.settings.sceneLayers = [{ assetGuid: LAYER_GUID, zOrder: 0, enabled: true }];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main", version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown>,
  }, { dependencies: [LAYER_GUID] }));
  return files;
}

/** The open Hud layer's instance rows: the Class row each comes from and its text. */
const layerRows = (page: Page) => page.evaluate((path) => {
  const layer = (globalThis as TestHost).__hapticTest.openDocumentContent(path) as SerializedScene | null;
  return layer?.actors.find((actor) => actor.id === "hud-bar")?.components.map((row) => [row.sourceId, row.properties.text]) ?? null;
}, LAYER_FILE);

const classTab = (page: Page) => page.locator('[data-testid="document-tab"][data-document-kind="graph"]');

async function openMainClass(page: Page) {
  await openAssetFromBrowser(page, MAIN_CLASS_FILE);
  await expect(page.getByTestId("actor-prefab-panel")).toBeVisible({ timeout: 15_000 });
}

async function pickParentClass(page: Page, classId: string, name: string) {
  await page.getByTestId("prefab-tree").getByTestId("tree-row-prefab-root").click();
  await page.getByTestId("inspector-parent-class").click();
  await page.getByTestId("inspector-parent-class-picker").getByTestId(`search-item-${classId}`).click();
  await expect(page.getByTestId("inspector-parent-class")).toHaveText(name);
}

/** Writes Main's Class file as a change outside the editor, then runs the rescan the editor runs on focus. */
async function writeMainClassOnDisk(page: Page, rows: SerializedComponent[]) {
  const bytes = [...await classFile(CLASS_GUID, "Main", rows)];
  await page.evaluate(async ([path, data]) => {
    const host = (globalThis as TestHost).__hapticTest;
    await host.touchAssetOnDisk(path, data);
    await host.runForegroundRescan();
  }, [MAIN_CLASS_FILE, bytes] as const);
}

test("an open Scene Layer's instance follows a Class reparent, a discarded Class edit and the Class file changing on disk", async ({ page }) => {
  test.setTimeout(240_000);
  await openMinimalTestProject(page, await project([label("title", "Before", 200)]));
  await openAssetFromBrowser(page, LAYER_FILE);
  await expect(page.getByTestId("document-workspace-scene-layer")).toBeVisible();
  await waitForSceneViewportReady(page);
  expect(await layerRows(page)).toEqual([["title", "Before"]]);

  // Reparenting through the Inspector's Parent Class brings the new parent's row, and back again takes it away.
  await openMainClass(page);
  await pickParentClass(page, "Frame", "Frame");
  await expect.poll(() => layerRows(page)).toEqual([["frame", "Frame"], ["title", "Before"]]);
  await pickParentClass(page, "SceneLayerActor", "Scene Layer Actor");
  await expect.poll(() => layerRows(page)).toEqual([["title", "Before"]]);

  // An unsaved Class edit reaches the layer; closing the Class tab with Discard returns it to the saved Class.
  expect(await page.evaluate((rows) => (globalThis as TestHost).__hapticTest.setMainGraphComponents(rows),
    [label("title", "Edited", 200), label("subtitle", "Added", -200)])).toBe(true);
  await expect.poll(() => layerRows(page)).toEqual([["title", "Edited"], ["subtitle", "Added"]]);
  await classTab(page).getByTestId("document-tab-close").click();
  await page.getByTestId("dirty-discard").click();
  await expect(classTab(page)).toHaveCount(0);
  await expect.poll(() => layerRows(page)).toEqual([["title", "Before"]]);

  // The closed Class's file changes outside the editor: the rescan finds it and the layer follows with no prompt.
  await writeMainClassOnDisk(page, [label("title", "On Disk", 200), label("subtitle", "Also On Disk", -200)]);
  await expect.poll(() => layerRows(page)).toEqual([["title", "On Disk"], ["subtitle", "Also On Disk"]]);
  await expect(page.getByTestId("external-change-reload-clean")).toHaveCount(0);

  // An open, unchanged Class tab asks first; reloading it brings the layer along.
  await openMainClass(page);
  await writeMainClassOnDisk(page, [label("title", "Reloaded", 200)]);
  await page.getByTestId("external-change-reload-clean-confirm").click();
  await expect.poll(() => layerRows(page)).toEqual([["title", "Reloaded"]]);
});

test("Play and Preview Build show a never-opened Scene Layer's instance as the saved Class is now", async ({ page }) => {
  test.setTimeout(240_000);
  await openMinimalTestProject(page, await project([label("title", "Before", 200)]));
  await openMainClass(page);
  // The Class gains a second 2D Text and is saved; the layer file still holds the one-row instance.
  expect(await page.evaluate((rows) => (globalThis as TestHost).__hapticTest.setMainGraphComponents(rows),
    [label("title", "After", 200), label("subtitle", "Added", -200)])).toBe(true);
  await saveAllIfEnabled(page);
  expect(await page.evaluate((path) => (globalThis as TestHost).__hapticTest.openDocumentContent(path), LAYER_FILE)).toBeNull();

  const laidOutTexts = (layouts: Array<{ width: number }>) => layouts.filter((layout) => layout.width > 0).length;
  /** Both of the Class's texts draw on `canvas`: each one's own white pixels where the layer puts it. */
  const expectBothTextsDrawn = async (canvas: Locator) => {
    for (const [text, y] of [["After", 200], ["Added", -200]] as const) {
      await expect.poll(() => textDrawn(canvas, layerRect(0, y, text.length * 96 * 0.6, 96 * 0.6), [255, 255, 255]), { timeout: 30_000, message: text })
        .toBe(true);
    }
  };
  await clickPlayAndWaitForOverlay(page);
  await expectBothTextsDrawn(page.getByTestId("play-canvas"));
  expect(laidOutTexts(await page.evaluate(() => (globalThis as TestHost).__hapticPlayTest?.text2dLayouts() ?? []))).toBe(2);
  await page.getByTestId("play-overlay-close").click();
  await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 30_000 });

  // Preview Build packs the project through the exporter, which syncs the saved layer against the saved Class.
  await page.getByTestId("debug-menu").click();
  await page.getByTestId("preview-build-toggle").click();
  await page.getByTestId("play-preview").click();
  const root = await waitForPreviewBuildBoot(page);
  await expectBothTextsDrawn(page.frameLocator('[data-testid="preview-build-iframe"]').getByTestId("player-canvas"));
  expect(laidOutTexts(await root.evaluate(() =>
    (globalThis as unknown as { __hapticPlayerTest?: { text2dLayouts(): Array<{ width: number }> } }).__hapticPlayerTest?.text2dLayouts() ?? []))).toBe(2);
  await page.getByTestId("preview-build-close").click();
});

test("a click in a SceneLayerActor Prefab viewport selects a 2D Joystick and a faint 2D Panel", async ({ page }) => {
  test.setTimeout(180_000);
  const at = (x: number): SerializedComponent["transform"] => ({ position: [x, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 1] });
  // Without Materials the Joystick's background is faint and the Panel is drawn at 0.2 opacity: the GPU id pass sees
  // neither, so the overlay pick on their rectangles must.
  await openMinimalTestProject(page, await project([
    { id: "stick", classId: "2DJoystickComponent", parentId: null, properties: { radius: 150 }, transform: at(-500) },
    { id: "faded", classId: "2DPanelComponent", parentId: null, properties: { opacity: 0.2 }, transform: at(500) },
  ]));
  await openMainClass(page);
  await page.locator(".dv-tab").filter({ hasText: /^Prefab$/ }).click();
  const canvas = page.getByTestId("prefab-preview-canvas");
  await expect(canvas).toBeVisible();
  const fraction = (id: string) => page.evaluate((componentId) =>
    (globalThis as TestHost).__hapticPrefabViewportTest?.actorCanvasFraction(componentId) ?? null, id);
  await expect.poll(() => fraction("faded"), { timeout: 30_000 }).not.toBeNull();
  const box = (await canvas.boundingBox())!;
  for (const id of ["stick", "faded"]) {
    const point = (await fraction(id))!;
    await page.mouse.click(box.x + point.x * box.width, box.y + point.y * box.height);
    await expect(page.getByTestId("prefab-tree").getByTestId(`tree-row-${id}`), `${id} is selected by a click`)
      .toHaveAttribute("aria-selected", "true");
  }
});
