import { expect, test, type Page } from "@playwright/test";
import {
  createActor, createDefaultRenderTargetCaptureProperties, createDefaultScene, createDefaultSceneLayer, createMeshComponent, MAIN_CLASS_FILE, MAIN_SCENE_FILE,
  type SerializedComponent,
} from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { createDefaultTilesetPayload } from "../packages/assets/src/tileset-payload";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, openMainScene, waitForSceneViewportReady } from "./open-test-project";
import { placedInstanceRows } from "./class-instance";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });
test.use({ deviceScaleFactor: 2 });

const versions = createDefaultMigrationRegistry();

type TestHost = typeof globalThis & {
  __hapticTest: { setOpenAssetDocument(path: string, content: Record<string, unknown>): Promise<boolean>; openDocumentContent(path: string): unknown };
};

/** The share of the open viewport's pixels near `rgb`. */
const viewportShare = (page: Page, rgb: [number, number, number]) => page.getByTestId("viewport-canvas").evaluate((node: HTMLCanvasElement, target) => {
  const copy = document.createElement("canvas");
  copy.width = node.width; copy.height = node.height;
  const context = copy.getContext("2d")!;
  context.drawImage(node, 0, 0);
  const data = context.getImageData(0, 0, copy.width, copy.height).data;
  let hits = 0;
  for (let offset = 0; offset < data.length; offset += 4) {
    if (Math.abs(data[offset]! - target[0]) < 40 && Math.abs(data[offset + 1]! - target[1]) < 40 && Math.abs(data[offset + 2]! - target[2]) < 40) hits += 1;
  }
  return hits / (data.length / 4);
}, rgb);

const setOpenAsset = (page: Page, path: string, content: Record<string, unknown>) =>
  page.evaluate(([assetPath, next]) => (globalThis as TestHost).__hapticTest.setOpenAssetDocument(assetPath, next), [path, content] as const);

test("an unsaved root Material edit reaches a Scene Layer through a Material Instance chain on a SceneLayerActor instance", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const files = await minimalProjectFiles();
  const MATERIAL = "00000000-0000-4000-8000-000000000042";
  const SOFT = "00000000-0000-4000-8000-000000000043";
  const TINT = "00000000-0000-4000-8000-000000000044";
  const LAYER = "00000000-0000-4000-8000-000000000041";
  const material = createDefaultMaterialDocument("Panel", "ui");
  material.nodes[0]!.properties.value = [1, 0, 0];
  files.set("assets/Panel.material.hasset", await encodeAssetDocument({
    guid: MATERIAL, type: "Material", name: "Panel", version: versions.currentVersion("Material"), payload: material as unknown as Record<string, unknown>,
  }));
  // Tint → Soft → Panel: two Material Instances that override nothing.
  const instance = (guid: string, name: string, parentGuid: string) => encodeAssetDocument({
    guid, type: "MaterialInstance", name, version: versions.currentVersion("MaterialInstance"),
    payload: { kind: "materialInstance", name, parentGuid, domain: "ui", overrides: {} },
  }, { dependencies: [parentGuid] });
  files.set("assets/Soft.materialinstance.hasset", await instance(SOFT, "Soft", MATERIAL));
  files.set("assets/Tint.materialinstance.hasset", await instance(TINT, "Tint", SOFT));
  const components: SerializedComponent[] = [{ id: "panel", classId: "2DMaterialComponent", properties: { materialGuid: TINT },
    transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [8, 6, 1] } }];
  files.set(MAIN_CLASS_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000002", type: "Class", name: "Main", version: versions.currentVersion("Class"),
    payload: { members: [], components, nodes: [], edges: [] } as unknown as Record<string, unknown>,
  }, { parentClass: "SceneLayerActor", dependencies: [TINT] }));
  const layer = createDefaultSceneLayer();
  layer.actors = [createActor("panel-hud", "Panel HUD", { classId: "main", components: placedInstanceRows(components) })];
  files.set("assets/Hud.scenelayer.hasset", await encodeAssetDocument({
    guid: LAYER, type: "SceneLayer", name: "Hud", version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown>,
  }, { dependencies: [TINT] }));
  await openMinimalTestProject(page, files);
  await openAssetFromBrowser(page, "assets/Hud.scenelayer.hasset");
  await waitForSceneViewportReady(page);
  await expect.poll(() => viewportShare(page, [255, 0, 0]), { timeout: 30_000 }).toBeGreaterThan(0.05);
  await page.screenshot({ path: testInfo.outputPath("material-chain-before.png") });

  // The root Material turns green in its own tab and is not saved.
  await openAssetFromBrowser(page, "assets/Panel.material.hasset");
  const readMaterial = () => page.evaluate((path) => (globalThis as TestHost).__hapticTest.openDocumentContent(path), "assets/Panel.material.hasset");
  await expect.poll(readMaterial, { timeout: 15_000 }).not.toBeNull();
  const working = await readMaterial() as typeof material;
  working.nodes[0]!.properties.value = [0, 1, 0];
  expect(await setOpenAsset(page, "assets/Panel.material.hasset", working as unknown as Record<string, unknown>)).toBe(true);

  await page.locator('[data-testid="document-tab"][data-document-kind="scene-layer"]').getByTestId("document-tab-select").click();
  await waitForSceneViewportReady(page);
  await expect.poll(() => viewportShare(page, [0, 255, 0]), { timeout: 30_000 }).toBeGreaterThan(0.05);
  expect(await viewportShare(page, [255, 0, 0])).toBeLessThan(0.01);
  await page.screenshot({ path: testInfo.outputPath("material-chain-after.png") });
});

/** A solid `width` × 16 sheet of 16 × 16 tiles in `colours`, drawn numerically. */
async function sheetPng(page: Page, colours: string[]): Promise<Uint8Array> {
  return new Uint8Array(await page.evaluate(async (fills) => {
    const canvas = document.createElement("canvas");
    canvas.width = 16 * fills.length;
    canvas.height = 16;
    const context = canvas.getContext("2d")!;
    fills.forEach((fill, index) => { context.fillStyle = fill; context.fillRect(index * 16, 0, 16, 16); });
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value!)));
    return [...new Uint8Array(await blob.arrayBuffer())];
  }, colours));
}

test("an unsaved Tileset edit reaches a Tilemap shown in an open Scene", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await page.goto("about:blank");
  const files = await minimalProjectFiles();
  const RED = "00000000-0000-4000-8000-000000000030";
  const GREEN = "00000000-0000-4000-8000-000000000034";
  const TILESET = "00000000-0000-4000-8000-000000000031";
  const TILEMAP = "00000000-0000-4000-8000-000000000032";
  const texture = { width: 16, height: 16, usage: "pixelArt", downsample: 1 };
  for (const [guid, name, colour] of [[RED, "Red", "rgb(255, 0, 0)"], [GREEN, "Green", "rgb(0, 255, 0)"]] as const) {
    files.set(`assets/${name}.hasset`, await encodeAssetDocument({ guid, type: "Texture", name, version: 1, payload: texture },
      { headerPayload: texture, extraChunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: await sheetPng(page, [colour]) }] }));
  }
  const tileset = { ...createDefaultTilesetPayload(), textureGuid: RED, atlasWidth: 16, atlasHeight: 16, tileWidth: 16, tileHeight: 16 };
  files.set("assets/Ground.tileset.hasset", await encodeAssetDocument({ guid: TILESET, type: "Tileset", name: "Ground", version: 1, payload: tileset },
    { dependencies: [RED] }));
  const tiles = new Array(16).fill(1);
  files.set("assets/Level.tilemap.hasset", await encodeAssetDocument({ guid: TILEMAP, type: "Tilemap", name: "Level", version: 1, payload: {
    tilesets: [{ guid: TILESET, firstGid: 1, tileCount: 1 }],
    tileWidth: 16, tileHeight: 16, chunkSize: 4, width: 4, height: 4,
    layers: [{ id: "ground", name: "Ground", visible: true, collision: false, sortingLayer: "Default", orderInLayer: 0, parallax: { x: 1, y: 1 }, chunks: [{ cx: 0, cy: 0, tiles }] }],
  } }, { dependencies: [TILESET] }));
  const scene = createDefaultScene("2d");
  scene.actors = [...scene.actors, createActor("level", "Level", { components: [{ id: "tilemap", classId: "TilemapComponent", properties: { assetGuid: TILEMAP },
    transform: { position: [-200, -200, 0], rotation: [0, 0, 0, 1], scale: [10, 10, 1] } }] })];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main", version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown>,
  }, { dependencies: [TILEMAP] }));
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await waitForSceneViewportReady(page);
  await expect.poll(() => viewportShare(page, [255, 0, 0]), { timeout: 30_000 }).toBeGreaterThan(0.005);
  await page.screenshot({ path: testInfo.outputPath("tileset-chain-before.png") });

  // The Tileset takes the green sheet in its own tab and is not saved.
  await openAssetFromBrowser(page, "assets/Ground.tileset.hasset");
  await expect.poll(() => page.evaluate((path) => (globalThis as TestHost).__hapticTest.openDocumentContent(path) !== null, "assets/Ground.tileset.hasset"),
    { timeout: 15_000 }).toBe(true);
  expect(await setOpenAsset(page, "assets/Ground.tileset.hasset", { ...tileset, textureGuid: GREEN })).toBe(true);
  await page.locator('[data-testid="document-tab"][data-document-kind="scene"]').getByTestId("document-tab-select").click();
  await waitForSceneViewportReady(page);
  await expect.poll(() => viewportShare(page, [0, 255, 0]), { timeout: 30_000 }).toBeGreaterThan(0.005);
  expect(await viewportShare(page, [255, 0, 0])).toBeLessThan(0.001);
  await page.screenshot({ path: testInfo.outputPath("tileset-chain-after.png") });
});

test("the Render Target Texture an unsaved Material names reaches a mesh shown in an open Scene", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const files = await minimalProjectFiles();
  const TARGET = "00000000-0000-4000-8000-000000000050";
  const MONITOR = "00000000-0000-4000-8000-000000000051";
  const SCREEN = "00000000-0000-4000-8000-000000000052";
  const FILMED = "00000000-0000-4000-8000-000000000053";
  files.set("assets/Target.hasset", await encodeAssetDocument({
    guid: TARGET, type: "RenderTarget", name: "Target", version: versions.currentVersion("RenderTarget"), payload: { mode: "SceneColor", width: 64, height: 64 },
  }));
  files.set("assets/Monitor.hasset", await encodeAssetDocument({
    guid: MONITOR, type: "RenderTargetTexture", name: "Monitor", version: versions.currentVersion("RenderTargetTexture"), payload: { renderTargetGuid: TARGET },
  }, { dependencies: [TARGET] }));
  const unlit = (name: string, colour: [number, number, number]) => {
    const material = createDefaultMaterialDocument(name);
    material.shadingModel = "unlit";
    material.twoSided = true;
    material.nodes.find((node) => node.id === "baseColor")!.properties.value = colour;
    return material;
  };
  const screen = unlit("Screen", [0, 1, 0]);
  for (const [guid, name, payload] of [[SCREEN, "Screen", screen], [FILMED, "Filmed", unlit("Filmed", [1, 0, 0])]] as const) {
    files.set(`assets/${name}.material.hasset`, await encodeAssetDocument({
      guid, type: "Material", name, version: versions.currentVersion("Material"), payload: payload as unknown as Record<string, unknown>,
    }));
  }
  const mesh = (id: string, kind: string, materialGuid: string, position: [number, number, number], scale: [number, number, number]) => {
    const component = createMeshComponent(`${id}-mesh`, kind);
    component.properties.materialGuid = materialGuid;
    return createActor(id, id, { transform: { position, rotation: [0, 0, 0, 1], scale }, components: [component] });
  };
  // The Screen stands in view and starts green. The red box the capture films stands 200 m away, out of view.
  const scene = createDefaultScene("2d");
  scene.actors = [...scene.actors, mesh("screen", "plane", SCREEN, [0, 0, 0], [4, 4, 1]), mesh("filmed", "box", FILMED, [20_000, 0, 0], [20, 20, 1]),
    createActor("capture", "Capture", { transform: { position: [20_000, 0, -500], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [{ id: "lens", classId: "RenderTargetCaptureComponent", properties: { ...createDefaultRenderTargetCaptureProperties(), renderTargetGuid: TARGET } }] })];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main", version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown>,
  }, { dependencies: [SCREEN, FILMED, TARGET] }));
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await waitForSceneViewportReady(page);
  await expect.poll(() => viewportShare(page, [0, 255, 0]), { timeout: 30_000 }).toBeGreaterThan(0.005);
  expect(await viewportShare(page, [255, 0, 0])).toBeLessThan(0.001);
  await page.screenshot({ path: testInfo.outputPath("render-target-texture-before.png") });

  // The Screen's Material samples the Render Target Texture in its own tab and is not saved.
  await openAssetFromBrowser(page, "assets/Screen.material.hasset");
  await expect.poll(() => page.evaluate((path) => (globalThis as TestHost).__hapticTest.openDocumentContent(path) !== null, "assets/Screen.material.hasset"),
    { timeout: 15_000 }).toBe(true);
  const output = screen.nodes.find((node) => node.type === "output.surface")!;
  expect(await setOpenAsset(page, "assets/Screen.material.hasset", { ...screen,
    nodes: [output,
      { id: "image", type: "param.texture", position: { x: -700, y: 0 }, properties: { textureGuid: MONITOR, name: "Image" } },
      { id: "sample", type: "texture.sample", position: { x: -350, y: 0 }, properties: {} }],
    edges: [
      { id: "e1", sourceNodeId: "image", sourcePinId: "out", targetNodeId: "sample", targetPinId: "texture" },
      { id: "e2", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: output.id, targetPinId: "baseColor" },
    ] } as unknown as Record<string, unknown>)).toBe(true);
  await page.locator('[data-testid="document-tab"][data-document-kind="scene"]').getByTestId("document-tab-select").click();
  await waitForSceneViewportReady(page);
  await expect.poll(() => viewportShare(page, [255, 0, 0]), { timeout: 30_000 }).toBeGreaterThan(0.005);
  expect(await viewportShare(page, [0, 255, 0])).toBeLessThan(0.001);
  await expect(page.locator('[data-testid="document-tab"][data-document-kind="material"]').getByLabel("Unsaved Changes", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("render-target-texture-after.png") });
});
