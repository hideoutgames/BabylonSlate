import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { createDefaultScene, createDefaultSceneLayer, MAIN_SCENE_FILE, type SerializedActor, type SerializedScene } from "../packages/core/src/index.ts";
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
type ViewportHost = { __hapticViewportTest: { visualBounds2D(ids: readonly string[]): { minX: number; minY: number; maxX: number; maxY: number } | null } };
type Bounds = { minX: number; minY: number; maxX: number; maxY: number };
const layerActors = (page: Page) => page.evaluate((path) =>
  ((globalThis as unknown as Host).__hapticTest.openDocumentContent(path) as SerializedScene | null)?.actors ?? [], LAYER);
/** What an actor draws, in layer units. */
const bounds = (page: Page, id: string) => page.evaluate((actorId) =>
  (globalThis as unknown as ViewportHost).__hapticViewportTest.visualBounds2D([actorId]), id);
const size = (box: Bounds | null) => box ? [box.maxX - box.minX, box.maxY - box.minY] : null;

/** Places `item` from Place Actors (into the selected container, if any) and returns the new actor. */
async function place(page: Page, item: string, search: string): Promise<SerializedActor> {
  const before = new Set((await layerActors(page)).map((actor) => actor.id));
  await page.getByTestId("outliner-add-actor").click();
  await page.getByTestId("place-actors-catalog-search").fill(search);
  await page.getByTestId(`place-actors-item-${item}`).click();
  await expect.poll(async () => (await layerActors(page)).filter((actor) => !before.has(actor.id)).length).toBe(1);
  return (await layerActors(page)).find((actor) => !before.has(actor.id))!;
}

test("a new 2D Button holding a new 2D Text sizes to the text and its padding, and wraps the text inside a fixed size", async ({ page }) => {
  test.setTimeout(180_000);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const layer = createDefaultSceneLayer();
  // A small canvas, so the viewport shows the elements large.
  layer.settings.canvas = { sizeMode: "custom", customSizePx: { width: 400, height: 225 }, rootAnchor: "center", scaling: "fitToScreen" };
  files.set(LAYER, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000091", type: "SceneLayer", name: "Hud",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }));
  const scene = createDefaultScene();
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }));
  await openMinimalTestProject(page, files);
  await openAssetFromBrowser(page, LAYER);
  const workspace = page.getByTestId("document-workspace-scene-layer");
  await waitForSceneViewportReady(page);
  const viewport = workspace.getByTestId("viewport-panel");
  const inspector = workspace.getByTestId("scene-details-panel");
  /** The viewport, and the Inspector scrolled to `row`. */
  const shots = async (name: string, row: Locator) => {
    await row.evaluate((element) => element.scrollIntoView({ block: "start" }));
    await save(`${name}-viewport`, viewport);
    await save(`${name}-inspector`, inspector);
  };

  // An Overlay Box, a 2D Button placed into it, and a 2D Text (a button is not a Place Actors container) dragged onto
  // the button in the Outliner, as the user built it.
  const box = await place(page, "2d-overlay-box", "2D Overlay Box");
  // Inside the small canvas: 3.6 x 2 units.
  for (const [key, value] of [["width", "3.6"], ["height", "2"]] as const) {
    const field = inspector.getByTestId(`property-${box.id}-${box.components[0]!.id}-${key}`);
    await field.fill(value);
    await field.press("Enter");
  }
  await expect.poll(async () => (await layerActors(page)).find((actor) => actor.id === box.id)?.components[0]?.properties.height).toBe(2);
  // Zoom the view in on the canvas for the screenshots.
  const canvas = (await viewport.boundingBox())!;
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  for (let step = 0; step < 4; step++) await page.mouse.wheel(0, -240);
  const button = await place(page, "2d-button", "2D Button");
  expect(button.parentId).toBe(box.id);
  expect(button.components[0]!.properties.layoutContainer).toEqual({ sizeToContent: true });
  const label = await place(page, "2d-text", "2D Text");
  expect(label.parentId).toBeNull();
  const from = (await workspace.getByTestId(`tree-row-actor:${label.id}`).boundingBox())!;
  const onto = (await workspace.getByTestId(`tree-row-actor:${button.id}`).boundingBox())!;
  await page.mouse.move(from.x + 24, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(onto.x + 40, onto.y + onto.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await layerActors(page)).find((actor) => actor.id === label.id)?.parentId).toBe(button.id);

  // Type a label.
  await workspace.getByTestId(`tree-row-actor:${label.id}`).click();
  const textField = page.getByTestId(`text2d-text-${label.components[0]!.id}-editor`);
  await textField.fill("Start");
  await textField.blur();
  await expect.poll(async () => (await layerActors(page)).find((actor) => actor.id === label.id)?.components[0]?.properties.text).toBe("Start");

  // Give the button 0.1 units of Padding: it is the text's size plus that, the text at its centre.
  await workspace.getByTestId(`tree-row-actor:${button.id}`).click();
  const padding = inspector.getByTestId("property-actor-padding");
  await padding.fill("0.1");
  await padding.press("Enter");
  const fitted = async () => {
    const [outer, inner] = [await bounds(page, button.id), await bounds(page, label.id)];
    const [w, h] = size(outer) ?? [0, 0], [tw, th] = size(inner) ?? [0, 0];
    return [w - tw, h - th, tw];
  };
  await expect.poll(fitted).toEqual([expect.closeTo(0.2, 3), expect.closeTo(0.2, 3), expect.any(Number)]);
  const short = (await fitted())[2]!;
  expect(short).toBeGreaterThan(0.2);
  await expect(inspector.getByText("Size To Content sets the size")).toBeVisible();
  await shots("1-sized-to-text", inspector.getByTestId("property-row-actor-slot-horizontalAlignment"));

  // A longer label grows the button with it.
  await workspace.getByTestId(`tree-row-actor:${label.id}`).click();
  await textField.fill("Start A New Game");
  await textField.blur();
  await expect.poll(async () => (await fitted())[2]).toBeGreaterThan(short * 2);
  await expect.poll(fitted).toEqual([expect.closeTo(0.2, 3), expect.closeTo(0.2, 3), expect.any(Number)]);
  const oneLine = size(await bounds(page, label.id))!;
  await shots("2-grows-with-text", inspector.getByTestId(`property-row-${label.id}-${label.components[0]!.id}-wrapWidth`));

  // Size To Content off and a fixed width narrower than the label: the label wraps inside the button.
  await workspace.getByTestId(`tree-row-actor:${button.id}`).click();
  await inspector.getByTestId("property-actor-size-to-content").click();
  await expect.poll(async () => (await layerActors(page)).find((actor) => actor.id === button.id)?.components[0]?.properties.layoutContainer).toBeUndefined();
  const width = inspector.getByTestId("property-actor-size-w");
  await expect(width).toBeEnabled();
  const narrow = Math.round(oneLine[0]! * 100 * 0.6);
  await width.fill(String(narrow));
  await width.press("Enter");
  await expect.poll(async () => size(await bounds(page, button.id))?.[0]).toBeCloseTo(narrow / 100, 3);
  await expect.poll(async () => size(await bounds(page, label.id))?.[1]).toBeGreaterThan(oneLine[1]! * 1.5);
  const outer = (await bounds(page, button.id))!, inner = (await bounds(page, label.id))!;
  // Inside the button less its padding.
  expect(inner.minX).toBeGreaterThanOrEqual(outer.minX + 0.1 - 1e-3);
  expect(inner.maxX).toBeLessThanOrEqual(outer.maxX - 0.1 + 1e-3);
  await shots("3-fixed-size-wraps", inspector.getByTestId("property-row-actor-slot-horizontalAlignment"));
  await workspace.getByTestId(`tree-row-actor:${label.id}`).click();
  await expect(inspector.getByText("Lines set the height")).toBeVisible();
  await shots("4-text-rows", inspector.getByTestId(`property-row-${label.id}-${label.components[0]!.id}-wrapWidth`));
});
