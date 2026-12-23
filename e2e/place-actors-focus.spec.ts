import { expect, test, type Page } from "@playwright/test";
import { createActor, createDefaultSceneLayer } from "../packages/core/src/index.ts";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, waitForSceneViewportReady } from "./open-test-project";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const LAYER = "assets/Hud.scenelayer.hasset";

async function openLayer(page: Page) {
  const files = await minimalProjectFiles(), layer = createDefaultSceneLayer();
  layer.actors = [createActor("box", "Box", { classId: "SceneLayerActor", components: [{ id: "box-c", classId: "2DOverlayBoxComponent", properties: { width: 300, height: 100 } }] })];
  files.set(LAYER, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000091", type: "SceneLayer", name: "Hud",
    version: createDefaultMigrationRegistry().currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }));
  await openMinimalTestProject(page, files);
  await openAssetFromBrowser(page, LAYER);
  await waitForSceneViewportReady(page);
}

test("placing an actor never takes the focus back to Add Actor, where the next Enter would open Place Actors again", async ({ page }) => {
  test.setTimeout(120_000);
  await openLayer(page);
  const workspace = page.getByTestId("document-workspace-scene-layer"), dialog = page.getByTestId("place-actors-catalog");
  await workspace.getByTestId("tree-row-actor:box").click();
  await expect(workspace.getByTestId("property-box-box-c-width")).toBeVisible();
  await page.getByTestId("outliner-add-actor").click();
  await page.getByTestId("place-actors-catalog-search").fill("2D Overlay Box");
  await expect(page.getByTestId("place-actors-item-2d-overlay-box")).toBeVisible();
  // The Outliner has the focus once the actor is placed, and keeps it when the closing dialog leaves the page.
  await page.getByTestId("place-actors-item-2d-overlay-box").click();
  await expect(dialog).toHaveCount(0);
  await expect(workspace.getByTestId("outliner-tree")).toBeFocused();

  // The same with a field focused in between: the pick and the focus in one task, before the dialog can be gone.
  await workspace.getByTestId("tree-row-actor:box").click();
  await page.getByTestId("outliner-add-actor").click();
  const between = await page.evaluate(async () => {
    const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    const search = [...document.querySelectorAll<HTMLInputElement>('[data-testid="outliner-search"]')].at(-1)!;
    find("place-actors-item-2d-overlay-box")!.click();
    search.focus();
    const mounted = find("place-actors-catalog") !== null;
    while (find("place-actors-catalog")) await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    return { mounted, focused: document.activeElement === search };
  });
  expect(between).toEqual({ mounted: true, focused: true });
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
});

test("Place Actors opened with the mouse takes typing at once, each time from an empty search", async ({ page }) => {
  test.setTimeout(120_000);
  await openLayer(page);
  const search = page.getByTestId("place-actors-catalog-search");
  for (const [text, item] of [["Button", "2d-button"], ["2D Text", "2d-text"]] as const) {
    await page.getByTestId("outliner-add-actor").click();
    await expect(search).toBeFocused();
    await page.keyboard.type(text);
    await expect(search).toHaveValue(text);
    await expect(page.getByTestId(`place-actors-item-${item}`)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("place-actors-catalog")).toHaveCount(0);
  }
});
