import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, createText2DComponent, MAIN_CLASS_FILE, MAIN_SCENE_FILE, renderTransformOf,
  type SerializedComponent,
} from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";
import { placedInstanceRows } from "./class-instance";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });
test.use({ deviceScaleFactor: 2 });

/** Optional folder for the proof screenshots. */
const SHOTS = process.env.HAPTIC_E2E_SHOTS ?? "";
const save = (name: string, buffer: Buffer) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(`${SHOTS}/${name}.png`, buffer);
};

type PlayHost = { __hapticPlayTest: {
  sceneLayerHitTargets(): Array<{ layerId: string; mesh: string; x: number; y: number }>;
  problemLogs(): Array<{ severity: string; message: string }>;
} };
const playHost = (page: Page) => ({
  targets: () => page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest.sceneLayerHitTargets()),
  clicks: () => page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest.problemLogs()
    .filter((line) => line.message.includes("Render transform button clicked")).length),
});

test("a render-transformed button draws moved in the editor and Play while its hit area stays laid out", async ({ page }) => {
  test.setTimeout(240_000);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const layerGuid = "00000000-0000-4000-8000-000000000071";
  const whiteGuid = "00000000-0000-4000-8000-000000000072";
  const blueGuid = "00000000-0000-4000-8000-000000000073";
  for (const [guid, name, color] of [[whiteGuid, "Button White", [0.95, 0.75, 0.2]], [blueGuid, "Panel Blue", [0.2, 0.4, 0.95]]] as const) {
    const material = createDefaultMaterialDocument(name, "ui");
    material.nodes[0]!.properties.value = [...color];
    files.set(`assets/${name}.material.hasset`, await encodeAssetDocument({ guid, type: "Material", name,
      version: versions.currentVersion("Material"), payload: material as unknown as Record<string, unknown> }));
  }
  // The button Class: a surface, a 2D Button, and On Click logging a warning the test counts.
  const components: SerializedComponent[] = [
    { id: "surface", classId: "2DMaterialComponent", properties: { materialGuid: whiteGuid } },
    { id: "button", classId: "2DButtonComponent", properties: {} },
  ];
  const nodes = [
    { id: "click", type: "flow.event.onClick", position: { x: 0, y: 0 }, data: { __nodeType: "flow.event.onClick", componentId: "button", eventQualifier: "Button" } },
    { id: "log", type: "debug.log", position: { x: 300, y: 0 }, data: { __nodeType: "debug.log", severity: "warning", "default:message": "Render transform button clicked" } },
  ];
  const edges = [{ id: "e:click:log", source: "click", sourceHandle: "execOut", target: "log", targetHandle: "execIn" }];
  files.set(MAIN_CLASS_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000002", type: "Class", name: "Main", version: versions.currentVersion("Class"),
    payload: { members: [], components, nodes, edges } as unknown as Record<string, unknown>,
  }, { parentClass: "SceneLayerActor", dependencies: [whiteGuid] }));
  const layer = createDefaultSceneLayer();
  // A Custom 3200 x 1800 px canvas: 32 x 18 layer units.
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
  layer.actors = [
    { ...createActor("button", "Button", { classId: "main", components: placedInstanceRows(components),
      transform: { position: [-6, 0, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 1] } }),
      // Shear 11.31° slants by tan = 0.2.
      renderTransform: renderTransformOf({ rotation: 15, scale: [1.2, 1.2], shear: [11.31, 0], translation: [3, 1.5] }) },
    createActor("label", "Label", { classId: "SceneLayerActor", parentId: "button", transform: { position: [0, 0, -0.1], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [{ ...createText2DComponent("text"), properties: { ...createText2DComponent("text").properties, text: "Press", size: 48, color: [0.1, 0.1, 0.1] } }] }),
    createActor("panel", "Panel", { classId: "SceneLayerActor", transform: { position: [7, -3, 0], rotation: [0, 0, 0, 1], scale: [5, 3, 1] },
      components: [{ id: "p", classId: "2DPanelComponent", properties: { source: "material", materialGuid: blueGuid } }] }),
  ];
  files.set("assets/Hud.scenelayer.hasset", await encodeAssetDocument({ guid: layerGuid, type: "SceneLayer", name: "Hud",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> },
  { dependencies: ["00000000-0000-4000-8000-000000000002", whiteGuid, blueGuid] }));
  const scene = createDefaultScene();
  scene.actors = scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId);
  scene.settings.environmentColor = [0, 0, 0];
  scene.settings.sceneLayers = [{ assetGuid: layerGuid, zOrder: 0, enabled: true }];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }, { dependencies: [layerGuid] }));
  await openMinimalTestProject(page, files);
  await openMainScene(page);

  // Editor: the button draws moved; selected, its box frames its laid-out rectangle and the Inspector shows the group.
  await openAssetFromBrowser(page, "assets/Hud.scenelayer.hasset");
  const workspace = page.getByTestId("document-workspace-scene-layer");
  await expect(workspace.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 30_000 });
  await workspace.getByTestId("tree-row-actor:button").click();
  const group = page.getByTestId("actor-render-transform-grid");
  await expect(group).toBeVisible();
  await group.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1500);
  save("rt-editor", await page.screenshot());
  save("rt-editor-viewport", await page.screenshot({ clip: (await workspace.getByTestId("viewport-canvas").boundingBox())! }));

  // Play: the same picture; a click hits the laid-out rectangle, not the moved drawing.
  await page.locator('[data-testid="document-tab"][data-document-kind="scene"]').getByTestId("document-tab-select").click();
  await clickPlayAndWaitForOverlay(page);
  const host = playHost(page);
  await expect.poll(async () => (await host.targets()).length, { timeout: 30_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  const canvas = page.getByTestId("play-canvas");
  const box = (await canvas.boundingBox())!;
  save("rt-play", await page.screenshot({ clip: box }));
  // Layer units to CSS pixels on the 32 x 18 canvas.
  const css = (x: number, y: number) => ({ x: box.x + (0.5 + x / 32) * box.width, y: box.y + (0.5 - y / 18) * box.height });
  const laidOut = css(-6, 0), drawn = css(-3, 1.5);
  await page.mouse.click(drawn.x, drawn.y);
  await page.waitForTimeout(500);
  expect(await host.clicks()).toBe(0);
  await page.mouse.click(laidOut.x, laidOut.y);
  await expect.poll(() => host.clicks(), { timeout: 10_000 }).toBe(1);
  await page.getByTestId("play-overlay-close").click();
});
