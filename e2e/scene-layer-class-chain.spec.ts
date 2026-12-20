import { expect, test, type Page } from "@playwright/test";
import {
  classHeaderMeta, createActor, createDefaultScene, createDefaultSceneLayer, MAIN_CLASS_FILE, MAIN_SCENE_FILE,
  type SerializedComponent, type SerializedScene,
} from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, waitForSceneViewportReady } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded } from "./play";
import { placedInstanceRows } from "./class-instance";
import { layerRect, textDrawn } from "./canvas-pixels";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });
test.use({ deviceScaleFactor: 2 });

const LAYER_FILE = "assets/Hud.scenelayer.hasset";
const LAYER_GUID = "00000000-0000-4000-8000-000000000051";
const versions = createDefaultMigrationRegistry();

const label = (id: string, text: string, y: number, size = 96): SerializedComponent => ({
  id, classId: "2DTextComponent", parentId: null,
  properties: { text, size, color: [1, 1, 1] },
  transform: { position: [0, y, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
});

type TestHost = typeof globalThis & {
  __hapticTest: { setMainGraphComponents(components: SerializedComponent[]): Promise<boolean>; openDocumentContent(path: string): unknown };
  __hapticPlayTest?: { text2dLayouts(): Array<{ name: string; width: number }> };
};

/** A Class file whose saved header lists its components, as Save writes it. */
const classFile = (guid: string, name: string, parentClass: string, payload: Record<string, unknown>) => {
  const graph = { members: [], nodes: [], edges: [], ...payload };
  return encodeAssetDocument({
    guid, type: "Class", name, version: versions.currentVersion("Class"), payload: graph,
  }, { parentClass, headerMeta: classHeaderMeta(graph) });
};

/**
 * A project whose Main Scene lists the Hud Scene Layer holding `actors`, with the given extra files. The layer has a
 * Custom 3200 × 1800 px canvas, so positions are its pixels, and the Scene holds only its camera over a black
 * background, so white text is all that shows.
 */
async function project(actors: SerializedScene["actors"], extra: Array<[string, Uint8Array]>) {
  const files = await minimalProjectFiles();
  for (const [path, bytes] of extra) files.set(path, bytes);
  const layer = createDefaultSceneLayer();
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
  layer.actors = actors;
  files.set(LAYER_FILE, await encodeAssetDocument({
    guid: LAYER_GUID, type: "SceneLayer", name: "Hud", version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown>,
  }));
  const scene = createDefaultScene();
  scene.actors = scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId);
  scene.settings.environmentColor = [0, 0, 0];
  scene.settings.sceneLayers = [{ assetGuid: LAYER_GUID, zOrder: 0, enabled: true }];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main", version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown>,
  }, { dependencies: [LAYER_GUID] }));
  return files;
}

const laidOutTexts = (page: Page) => page.evaluate(() =>
  ((globalThis as TestHost).__hapticPlayTest?.text2dLayouts() ?? []).filter((layout) => layout.width > 0).length);
const WHITE = [255, 255, 255] as const;
/** Whether Play's canvas shows white text `text`, of `size` px, centred at (`x`, `y`) on the layer. */
const drawsText = (page: Page, text: string, x: number, y: number, size: number) =>
  textDrawn(page.getByTestId("play-canvas"), layerRect(x, y, text.length * size * 0.6, size * 0.6), WHITE);

test("a root Class edit reaches an instance of its grandchild Class, nested under another instance, keeping the middle Class's override", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  // Main (the root) → Card Mid (its own title text) → Card Leaf (authors nothing).
  const midTitle = { ...label("title", "Mid Title", 200), overrideKeys: ["text"] };
  const files = await project([
    createActor("frame", "Frame", { classId: "main", components: placedInstanceRows([label("title", "Root", 200)]) }),
    { ...createActor("card", "Card", {
      classId: "Card_Leaf",
      components: placedInstanceRows([label("title", "Mid Title", 200)]),
      transform: { position: [0, -500, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    }), parentId: "frame" },
  ], [
    [MAIN_CLASS_FILE, await classFile("00000000-0000-4000-8000-000000000002", "Main", "SceneLayerActor", { components: [label("title", "Root", 200)] })],
    ["assets/Card Mid.class.hasset", await classFile("00000000-0000-4000-8000-000000000003", "Card Mid", "main", { components: [midTitle] })],
    ["assets/Card Leaf.class.hasset", await classFile("00000000-0000-4000-8000-000000000004", "Card Leaf", "Card_Mid", {})],
  ]);
  await openMinimalTestProject(page, files);
  await openAssetFromBrowser(page, LAYER_FILE);
  await expect(page.getByTestId("document-workspace-scene-layer")).toBeVisible();
  await waitForSceneViewportReady(page);
  const rows = () => page.evaluate((path) => ((globalThis as TestHost).__hapticTest.openDocumentContent(path) as SerializedScene | null)
    ?.actors.map((actor) => [actor.id, actor.components.map((row) => [row.sourceId, row.properties.text, row.properties.size])]) ?? null, LAYER_FILE);
  expect(await rows()).toEqual([["frame", [["title", "Root", 96]]], ["card", [["title", "Mid Title", 96]]]]);
  await page.screenshot({ path: testInfo.outputPath("chain-before.png") });

  await openAssetFromBrowser(page, MAIN_CLASS_FILE);
  await expect(page.locator('[data-testid="document-tab"][data-document-kind="graph"]')).toBeVisible();
  // The root's title grows and a subtitle joins it.
  expect(await page.evaluate((components) => (globalThis as TestHost).__hapticTest.setMainGraphComponents(components),
    [label("title", "Root After", 200, 140), label("subtitle", "Added", -200)])).toBe(true);

  await page.locator('[data-testid="document-tab"][data-document-kind="scene-layer"]').getByTestId("document-tab-select").click();
  await waitForSceneViewportReady(page);
  // Two Classes down, the card takes the root's new size and row and keeps the middle Class's text.
  await expect.poll(rows).toEqual([
    ["frame", [["title", "Root After", 140], ["subtitle", "Added", 96]]],
    ["card", [["title", "Mid Title", 140], ["subtitle", "Added", 96]]],
  ]);
  await page.getByTestId("tree-row-actor:card").click();
  await expect(page.getByTestId("component-card-card-2DTextComponent-1")).toBeVisible();
  await expect(page.getByTestId("component-card-title").getByRole("textbox", { name: "Text", exact: true })).toHaveValue("Mid Title");
  await page.screenshot({ path: testInfo.outputPath("chain-after.png") });

  await clickPlayAndWaitForOverlay(page);
  // Play draws all four: each text's own pixels show where the layer puts it (the card 500 px below the frame).
  for (const [text, y, size] of [["Root After", 200, 140], ["Added", -200, 96], ["Mid Title", -300, 140], ["Added", -700, 96]] as const) {
    await expect.poll(() => drawsText(page, text, 0, y, size), { timeout: 30_000, message: `${text} at ${y}` }).toBe(true);
  }
  expect(await laidOutTexts(page)).toBe(4);
  await page.screenshot({ path: testInfo.outputPath("chain-play.png") });
});

test("Play creates a Switcher Class's entry that nothing else names, with its parent Class's components", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  // The layer holds a Card Switcher instance; its Class's own entry is Card, a subclass of Card Base. Nothing else names either.
  const files = await project([
    createActor("switcher", "Card Switcher", { classId: "Card_Switcher", components: [] }),
  ], [
    ["assets/Card Switcher.class.hasset", await classFile("00000000-0000-4000-8000-000000000005", "Card Switcher", "SceneLayerActorSwitcher", {
      actorDefaults: { properties: { sceneLayerActors: [{ classId: "Card", defaults: {} }], initialIndex: 0 } },
    })],
    ["assets/Card Base.class.hasset", await classFile("00000000-0000-4000-8000-000000000006", "Card Base", "SceneLayerActor", { components: [label("face", "Card Face", 0)] })],
    ["assets/Card.class.hasset", await classFile("00000000-0000-4000-8000-000000000007", "Card", "Card_Base", {})],
  ]);
  await openMinimalTestProject(page, files);
  await clickPlayAndWaitForOverlay(page);
  await waitForPlayLoaded(page, 30_000);
  // The entry's face draws: its text's own pixels, at the Switcher's place.
  await expect.poll(() => drawsText(page, "Card Face", 0, 0, 96), { timeout: 30_000 }).toBe(true);
  expect(await laidOutTexts(page)).toBe(1);
  await page.screenshot({ path: testInfo.outputPath("switcher-entry-play.png") });
});
