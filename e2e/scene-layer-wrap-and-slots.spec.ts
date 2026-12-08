import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { createActor, createDefaultScene, createDefaultSceneLayer, createText2DComponent, MAIN_SCENE_FILE, type SerializedActor, type SerializedScene } from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, waitForSceneViewportReady } from "./open-test-project";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

/** Optional folder for the proof screenshots, taken at twice the device pixel density. */
const SHOTS = process.env.HAPTIC_E2E_SHOTS ?? "";
if (SHOTS) test.use({ deviceScaleFactor: 2 });
const save = async (name: string, locator: Locator) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(`${SHOTS}/${name}.png`, await locator.screenshot());
};

const LAYER = "assets/Hud.scenelayer.hasset";
type Host = { __hapticTest: { openDocumentContent(path: string): unknown } };
type ViewportHost = { __hapticViewportTest: { visualBounds2D(ids: readonly string[]): Bounds | null } };
type Bounds = { minX: number; minY: number; maxX: number; maxY: number };
const layerActors = (page: Page) => page.evaluate((path) =>
  ((globalThis as unknown as Host).__hapticTest.openDocumentContent(path) as SerializedScene | null)?.actors ?? [], LAYER);
/** What an actor draws, in layer units. */
const bounds = (page: Page, id: string) => page.evaluate((actorId) =>
  (globalThis as unknown as ViewportHost).__hapticViewportTest.visualBounds2D([actorId]), id);
/** Whether two ranges share more than a rounding error (elements laid out edge to edge touch). */
const overlaps = (a: readonly [number, number], b: readonly [number, number]) => a[0] < b[1] - 1e-3 && b[0] < a[1] - 1e-3;
/** How two drawn elements sit: one above the other (`stacked`), side by side (`row`), or neither. */
async function arrangement(page: Page, a: string, b: string): Promise<"stacked" | "row" | "other"> {
  const first = await bounds(page, a), second = await bounds(page, b);
  if (!first || !second) return "other";
  const xs = overlaps([first.minX, first.maxX], [second.minX, second.maxX]), ys = overlaps([first.minY, first.maxY], [second.minY, second.maxY]);
  return xs && !ys ? "stacked" : ys && !xs ? "row" : "other";
}

async function openLayer(page: Page, actors: SerializedActor[]): Promise<void> {
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const layer = createDefaultSceneLayer();
  layer.settings.canvas = { sizeMode: "custom", customSizePx: { width: 400, height: 225 }, rootAnchor: "center", scaling: "fitToScreen" };
  layer.actors = actors;
  files.set(LAYER, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000091", type: "SceneLayer", name: "Hud",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }));
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: createDefaultScene() as unknown as Record<string, unknown> }));
  await openMinimalTestProject(page, files);
  await openAssetFromBrowser(page, LAYER);
  await waitForSceneViewportReady(page);
}

const label = (id: string, text: string, x: number, y: number): SerializedActor => {
  const component = createText2DComponent(`${id}-text`);
  return createActor(id, id, { classId: "SceneLayerActor", transform: { position: [x, y, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [{ ...component, properties: { ...component.properties, text, size: 24 } }] });
};

test("Wrap With puts two Outliner siblings in a Vertical Box in one Undo step, and Replace With makes it a Horizontal Box", async ({ page }) => {
  test.setTimeout(180_000);
  await openLayer(page, [label("score", "Score", -1, 0.5), label("lives", "Lives", 1, -0.5)]);
  const workspace = page.getByTestId("document-workspace-scene-layer");
  const viewport = workspace.getByTestId("viewport-panel");
  const outliner = workspace.getByTestId("scene-outliner-panel");
  const original = await layerActors(page);

  await outliner.getByTestId("tree-row-actor:score").click();
  await outliner.getByTestId("tree-row-actor:lives").click({ modifiers: ["ControlOrMeta"] });
  await outliner.getByTestId("outliner-menu-lives").click();
  await page.getByTestId("outliner-lives-wrap-with").click();
  const submenu = page.getByTestId("outliner-lives-wrap-with-menu");
  await expect(submenu).toBeVisible();
  await save("wrap-with-menu-outliner", outliner);
  await save("wrap-with-menu", page.locator("body"));
  await page.getByTestId("outliner-lives-wrap-2DVerticalBoxComponent").click();

  await expect.poll(async () => (await layerActors(page)).map((actor) => [actor.id, actor.parentId])).toEqual([
    ["actor-1", null], ["score", "actor-1"], ["lives", "actor-1"],
  ]);
  const wrapped = (await layerActors(page))[0]!;
  expect(wrapped.transform.position.slice(0, 2)).toEqual([-1, 0.5]);
  await expect.poll(() => arrangement(page, "score", "lives")).toBe("stacked");
  await expect(outliner.getByTestId("tree-row-actor:actor-1")).toHaveAttribute("aria-selected", "true");
  await save("after-wrap-viewport", viewport);
  await save("after-wrap-outliner", outliner);

  // One Undo restores the layer as it was.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => layerActors(page)).toEqual(original);
  await expect.poll(() => arrangement(page, "score", "lives")).toBe("other");

  await outliner.getByTestId("tree-row-actor:score").click();
  await outliner.getByTestId("tree-row-actor:lives").click({ modifiers: ["ControlOrMeta"] });
  await outliner.getByTestId("outliner-menu-score").click();
  await page.getByTestId("outliner-score-wrap-with").click();
  await page.getByTestId("outliner-score-wrap-2DVerticalBoxComponent").click();
  await expect.poll(async () => (await layerActors(page)).filter((actor) => actor.parentId === "actor-1").length).toBe(2);

  await outliner.getByTestId("outliner-menu-actor-1").click();
  await page.getByTestId("outliner-actor-1-replace-with").click();
  await page.getByTestId("outliner-actor-1-replace-2DHorizontalBoxComponent").click();
  await expect.poll(async () => (await layerActors(page))[0]!.components[0]!.classId).toBe("2DHorizontalBoxComponent");
  await expect.poll(() => arrangement(page, "score", "lives")).toBe("row");
  await save("after-replace-viewport", viewport);
  await save("after-replace-outliner", outliner);
});
