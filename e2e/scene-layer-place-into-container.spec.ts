import { expect, test } from "@playwright/test";
import { createActor, createDefaultScene, createDefaultSceneLayer, MAIN_SCENE_FILE, type SerializedScene } from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, waitForSceneViewportReady } from "./open-test-project";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const LAYER_FILE = "assets/Hud.scenelayer.hasset";
const LAYER_GUID = "00000000-0000-4000-8000-000000000071";

type TestHost = typeof globalThis & { __hapticTest: { openDocumentContent(path: string): unknown } };

test("Place Actors puts a 2D Text into the selected 2D Vertical Box and lists it under Recently Used", async ({ page }) => {
  test.setTimeout(120_000);
  const versions = createDefaultMigrationRegistry();
  const files = await minimalProjectFiles();
  const layer = createDefaultSceneLayer();
  layer.actors = [
    createActor("menu", "Menu", {
      classId: "SceneLayerActor",
      components: [{ id: "menu-box", classId: "2DVerticalBoxComponent", parentId: null, properties: { width: 400, height: 600 } }],
    }),
  ];
  files.set(LAYER_FILE, await encodeAssetDocument({
    guid: LAYER_GUID, type: "SceneLayer", name: "Hud", version: versions.currentVersion("SceneLayer"),
    payload: layer as unknown as Record<string, unknown>,
  }));
  const scene = createDefaultScene();
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main", version: versions.currentVersion("Scene"),
    payload: scene as unknown as Record<string, unknown>,
  }));
  await openMinimalTestProject(page, files);
  await openAssetFromBrowser(page, LAYER_FILE);
  await expect(page.getByTestId("document-workspace-scene-layer")).toBeVisible();
  await waitForSceneViewportReady(page);

  await page.getByTestId("tree-row-actor:menu").click();
  await page.getByTestId("outliner-add-actor").click();
  const dialog = page.getByRole("dialog", { name: "Place in Menu" });
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("place-actors-section-recent")).toHaveCount(0);
  await page.getByTestId("place-actors-section-common").getByTestId("place-actors-item-2d-text").click();
  await expect(page.getByTestId("place-actors-catalog")).toHaveCount(0);

  const actors = () => page.evaluate((path) =>
    ((globalThis as TestHost).__hapticTest.openDocumentContent(path) as SerializedScene | null)
      ?.actors.map((actor) => [actor.name, actor.parentId ?? null]) ?? null, LAYER_FILE);
  await expect.poll(actors).toEqual([["Menu", null], ["2D Text", "menu"]]);
  // The new child is selected and shown under its parent.
  await expect(page.getByRole("treeitem", { name: /2D Text/ })).toHaveAttribute("aria-selected", "true");

  await page.getByTestId("outliner-add-actor").click();
  await expect(page.getByRole("dialog", { name: "Place Actors" })).toBeVisible();
  await expect(page.getByTestId("place-actors-section-recent").getByTestId("place-actors-recent-2d-text")).toBeVisible();
});
