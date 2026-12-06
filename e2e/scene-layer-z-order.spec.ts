import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { createActor, createDefaultScene, createDefaultSceneLayer, MAIN_SCENE_FILE, type SerializedActor, type SerializedComponent } from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, waitForSceneViewportReady } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";

const LAYER_FILE = "assets/Order.scenelayer.hasset";
const LAYER_GUID = "00000000-0000-4000-8000-000000000071";
const versions = createDefaultMigrationRegistry();
type Rgb = [number, number, number];

/** An actor drawing one opaque panel of `tint`, `size` layer units square, at Z-Order `order`. */
const panelActor = (id: string, tint: Rgb, size: number, order: number, x = 0, y = 0): SerializedActor => {
  const panel: SerializedComponent = {
    id: `${id}-panel`, classId: "2DPanelComponent", parentId: null, properties: { tint: [...tint, 1] },
    transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [size, size, 1] },
  };
  return createActor(id, id, {
    classId: "SceneLayerActor", components: [panel],
    transform: { position: [x, y, order === 0 ? 0 : -order], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  });
};

async function project(actors: SerializedActor[]) {
  const files = await minimalProjectFiles();
  const layer = createDefaultSceneLayer();
  layer.actors = actors;
  files.set(LAYER_FILE, await encodeAssetDocument({
    guid: LAYER_GUID, type: "SceneLayer", name: "Order", version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown>,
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

/** The average colour of a 6 × 6 pixel square around each canvas fraction. */
const sample = (canvas: Locator, points: Array<[number, number]>) => canvas.evaluate((node: HTMLCanvasElement, at) => {
  const copy = document.createElement("canvas");
  copy.width = node.width; copy.height = node.height;
  const context = copy.getContext("2d")!;
  context.drawImage(node, 0, 0);
  return at.map(([u, v]) => {
    const pixels = context.getImageData(Math.floor(u * copy.width) - 3, Math.floor(v * copy.height) - 3, 6, 6).data;
    const rgb = [0, 0, 0];
    for (let i = 0; i < pixels.length; i += 4) for (let c = 0; c < 3; c++) rgb[c]! += pixels[i + c]! / 36;
    return rgb.map(Math.round);
  });
}, points);

const near = (actual: number[], expected: Rgb) => actual.every((value, index) => Math.abs(value - expected[index]! * 255) < 40);
const shot = (target: Locator, testInfo: TestInfo, name: string) =>
  target.screenshot({ path: process.env.HAPTIC_Z_ORDER_SHOTS ? `${process.env.HAPTIC_Z_ORDER_SHOTS}/${name}` : testInfo.outputPath(name) });

async function expectFront(page: Page, canvas: Locator, expected: Rgb) {
  await expect.poll(async () => near((await sample(canvas, [[0.5, 0.5]]))[0]!, expected), { timeout: 30_000 }).toBe(true);
}

const RED: Rgb = [1, 0, 0], GREEN: Rgb = [0, 1, 0], BLUE: Rgb = [0, 0, 1];

test("an actor at a large, sparse Z-Order draws in front in the Scene Layer tab and in Play", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  // Z-Order 1, 2 and 99 with nothing between 2 and 99: the largest panel, at 99, must cover the others.
  await openMinimalTestProject(page, await project([
    panelActor("one", RED, 2, 1), panelActor("two", GREEN, 4, 2), panelActor("ninety-nine", BLUE, 6, 99),
  ]));
  await openAssetFromBrowser(page, LAYER_FILE);
  const workspace = page.getByTestId("document-workspace-scene-layer");
  await expect(workspace).toBeVisible();
  await waitForSceneViewportReady(page);
  const viewport = workspace.getByTestId("viewport-canvas");
  await shot(viewport, testInfo, "z-order-1-2-99-editor.png");
  await expectFront(page, viewport, BLUE);

  await clickPlayAndWaitForOverlay(page);
  const play = page.getByTestId("play-canvas");
  await shot(play, testInfo, "z-order-1-2-99-play.png");
  await expectFront(page, play, BLUE);
  await page.getByTestId("play-overlay-close").click();
});
