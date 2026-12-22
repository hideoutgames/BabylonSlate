import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, createText2DComponent, MAIN_SCENE_FILE, type SerializedActor, type SerializedComponent, type SerializedScene,
} from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, waitForSceneViewportReady } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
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
const CARD_CLASS = "assets/Card.class.hasset";
type PlayHost = { __hapticPlayTest?: { inspectWorld(): Promise<{ nodes: Array<{ id: string; kind: string; label: string; classId: string; parentId: string | null;
  transform?: { position: number[] } }> }> } };
type Host = { __hapticTest: { openDocumentContent(path: string): unknown } };
type ViewportHost = { __hapticViewportTest: { visualBounds2D(ids: readonly string[]): Bounds | null } };
type Bounds = { minX: number; minY: number; maxX: number; maxY: number };
const layerActors = (page: Page) => page.evaluate((path) =>
  ((globalThis as unknown as Host).__hapticTest.openDocumentContent(path) as SerializedScene | null)?.actors ?? [], LAYER);
/** What an actor draws, in layer units (design pixels). */
const bounds = (page: Page, id: string) => page.evaluate((actorId) =>
  (globalThis as unknown as ViewportHost).__hapticViewportTest.visualBounds2D([actorId]), id);
/** Whether two ranges share more than a rounding error (elements laid out edge to edge touch). */
const overlaps = (a: readonly [number, number], b: readonly [number, number]) => a[0] < b[1] - 0.1 && b[0] < a[1] - 0.1;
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
  await openLayer(page, [label("score", "Score", -100, 50), label("lives", "Lives", 100, -50)]);
  const workspace = page.getByTestId("document-workspace-scene-layer");
  const viewport = workspace.getByTestId("viewport-panel");
  const outliner = workspace.getByTestId("scene-outliner-panel");
  const original = await layerActors(page);

  await outliner.getByTestId("tree-row-actor:score").click();
  await outliner.getByTestId("tree-row-actor:lives").click({ modifiers: ["ControlOrMeta"] });
  await outliner.getByTestId("tree-row-actor:lives").hover();
  await outliner.getByTestId("outliner-menu-lives").click();
  await page.getByTestId("outliner-lives-wrap-with").click();
  const submenu = page.getByTestId("outliner-lives-wrap-with-menu");
  await expect(submenu).toBeVisible();
  await save("wrap-with-menu-outliner", outliner);
  await save("wrap-with-menu", page.locator("body"));
  await page.getByTestId("outliner-lives-wrap-2DVerticalBoxComponent").click();

  /** The container Wrap With made. */
  const containerId = async () => (await layerActors(page)).find((actor) => actor.id !== "score" && actor.id !== "lives")?.id ?? "";
  await expect.poll(containerId).not.toBe("");
  const boxId = await containerId();
  expect((await layerActors(page)).map((actor) => [actor.id, actor.parentId])).toEqual([
    [boxId, null], ["score", boxId], ["lives", boxId],
  ]);
  const wrapped = (await layerActors(page))[0]!;
  expect(wrapped.transform.position.slice(0, 2)).toEqual([-100, 50]);
  await expect.poll(() => arrangement(page, "score", "lives")).toBe("stacked");
  await expect(outliner.getByTestId(`tree-row-actor:${boxId}`)).toHaveAttribute("aria-selected", "true");
  await save("after-wrap-viewport", viewport);
  await save("after-wrap-outliner", outliner);

  // One Undo restores the layer as it was.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => layerActors(page)).toEqual(original);
  await expect.poll(() => arrangement(page, "score", "lives")).toBe("other");

  await outliner.getByTestId("tree-row-actor:score").click();
  await outliner.getByTestId("tree-row-actor:lives").click({ modifiers: ["ControlOrMeta"] });
  await outliner.getByTestId("tree-row-actor:score").hover();
  await outliner.getByTestId("outliner-menu-score").click();
  await page.getByTestId("outliner-score-wrap-with").click();
  await page.getByTestId("outliner-score-wrap-2DVerticalBoxComponent").click();
  await expect.poll(containerId).not.toBe("");
  const secondId = await containerId();
  expect((await layerActors(page)).filter((actor) => actor.parentId === secondId)).toHaveLength(2);

  await outliner.getByTestId(`tree-row-actor:${secondId}`).hover();
  await outliner.getByTestId(`outliner-menu-${secondId}`).click();
  await page.getByTestId(`outliner-${secondId}-replace-with`).click();
  await page.getByTestId(`outliner-${secondId}-replace-2DHorizontalBoxComponent`).click();
  await expect.poll(async () => (await layerActors(page))[0]!.components[0]!.classId).toBe("2DHorizontalBoxComponent");
  await expect.poll(() => arrangement(page, "score", "lives")).toBe("row");
  await save("after-replace-viewport", viewport);
  await save("after-replace-outliner", outliner);
});

test("a child actor set to a Class's 2D Named Slot in the Inspector is drawn inside the slot, in the editor and in Play", async ({ page }) => {
  test.setTimeout(240_000);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const classGuid = "00000000-0000-4000-8000-000000000093", layerGuid = "00000000-0000-4000-8000-000000000091";
  const headerText = createText2DComponent("header");
  // The Card Class: a fixed 400 × 200 px Vertical Box holding a header, then a Named Slot "Content" 60 px in from the left.
  const cardComponents: SerializedComponent[] = [
    { id: "frame", classId: "2DVerticalBoxComponent", parentId: null, properties: { width: 400, height: 200, widthMode: "fixed", heightMode: "fixed" } },
    { ...headerText, parentId: "frame", properties: { ...headerText.properties, text: "Header", size: 24, layoutSlot: { horizontalAlignment: "left" } } },
    { id: "content", classId: "2DNamedSlotComponent", parentId: "frame", properties: { slotName: "Content", layoutSlot: { horizontalAlignment: "left", paddingLeft: 60 } } },
  ];
  files.set(CARD_CLASS, await encodeAssetDocument({ guid: classGuid, type: "Class", name: "Card", version: versions.currentVersion("Class"),
    payload: { members: [], components: cardComponents, nodes: [], edges: [] } as unknown as Record<string, unknown> }, { parentClass: "SceneLayerActor" }));
  const layer = createDefaultSceneLayer();
  layer.settings.canvas = { sizeMode: "custom", customSizePx: { width: 600, height: 340 }, rootAnchor: "center", scaling: "fitToScreen" };
  layer.actors = [
    createActor("card", "Card", { classId: "Card", components: cardComponents.map((component) => ({ ...structuredClone(component), id: `card-${component.id}`,
      parentId: component.parentId ? `card-${component.parentId}` : null, sourceId: component.id })) }),
    // The same text as the header, so in the slot its glyphs sit exactly the slot's 60 px padding right of the header's.
    { ...label("routed", "Header", 0, 0), parentId: "card" },
  ];
  files.set(LAYER, await encodeAssetDocument({ guid: layerGuid, type: "SceneLayer", name: "Hud", version: versions.currentVersion("SceneLayer"),
    payload: layer as unknown as Record<string, unknown> }, { dependencies: [classGuid] }));
  const scene = createDefaultScene();
  scene.settings.sceneLayers = [{ assetGuid: layerGuid, zOrder: 0, enabled: true }];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }, { dependencies: [layerGuid] }));
  await openMinimalTestProject(page, files);
  await openAssetFromBrowser(page, LAYER);
  await waitForSceneViewportReady(page);
  const workspace = page.getByTestId("document-workspace-scene-layer");
  const viewport = workspace.getByTestId("viewport-panel"), inspector = workspace.getByTestId("scene-details-panel");

  // Default: the child goes into the Class's Vertical Box, after the header and the empty slot, at the box's left edge.
  await expect.poll(() => bounds(page, "routed")).not.toBeNull();
  const header = (await bounds(page, "card"))!;
  const before = (await bounds(page, "routed"))!;
  expect(before.minX).toBeCloseTo(header.minX, 0);

  await workspace.getByTestId("scene-outliner-panel").getByTestId("tree-row-actor:routed").click();
  const slotRow = inspector.getByTestId("property-actor-slot-name");
  await expect(slotRow).toBeVisible();
  await slotRow.click();
  await expect(page.getByRole("option", { name: "Content", exact: true })).toBeVisible();
  await save("slot-dropdown-inspector", inspector);
  await page.getByRole("option", { name: "Content", exact: true }).click();
  await expect.poll(async () => (await layerActors(page)).find((actor) => actor.id === "routed")?.layoutSlot).toEqual({ slotName: "Content" });

  // In the slot: 60 px in from the box's left edge, below the header.
  await expect.poll(async () => (await bounds(page, "routed"))!.minX - before.minX).toBeCloseTo(60, 0);
  const routed = (await bounds(page, "routed"))!;
  expect(routed.maxY).toBeLessThan(header.maxY);
  await save("routed-child-viewport", viewport);
  await save("routed-child-inspector", inspector);

  // Play routes it the same: in the card's frame, the routed text sits the slot's 60 px right of the header text.
  await clickPlayAndWaitForOverlay(page);
  await expect.poll(async () => page.evaluate(async () => {
    const snapshot = await (globalThis as unknown as PlayHost).__hapticPlayTest!.inspectWorld();
    const card = snapshot.nodes.find((node) => node.kind === "actor" && node.label === "Card");
    const child = snapshot.nodes.find((node) => node.kind === "actor" && node.label === "routed");
    const head = snapshot.nodes.find((node) => node.classId === "2DTextComponent" && node.parentId === card?.id);
    if (!child?.transform || !head?.transform) return null;
    return Math.round(child.transform.position[0]! - head.transform.position[0]!);
  }), { timeout: 30_000 }).toBe(60);
});
