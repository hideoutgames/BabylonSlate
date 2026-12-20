import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import {
  classHeaderMeta, createActor, createDefaultScene, createDefaultSceneLayer, MAIN_CLASS_FILE, MAIN_SCENE_FILE,
  type SerializedComponent,
} from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, waitForSceneViewportReady } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded } from "./play";
import { placedInstanceRows } from "./class-instance";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });
test.use({ deviceScaleFactor: 2 });

const LAYER_FILE = "assets/Hud.scenelayer.hasset";
const LAYER_GUID = "00000000-0000-4000-8000-000000000061";
const versions = createDefaultMigrationRegistry();

const transform = (x: number, y: number, sx = 1, sy = 1) => ({ position: [x, y, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [sx, sy, 1] as [number, number, number] });
const text = (id: string, value: string, size: number, parentId: string | null = null, color: [number, number, number] = [1, 1, 1]): SerializedComponent => ({
  id, classId: "2DTextComponent", parentId, properties: { text: value, size, color }, transform: transform(0, 0),
});
const panel = (id: string, tint: [number, number, number, number], scale: [number, number], parentId: string | null = null): SerializedComponent => ({
  id, classId: "2DPanelComponent", parentId, properties: { tint }, transform: transform(0, 0, scale[0], scale[1]),
});
/** A card: a title over a coloured body in a Vertical Box sized to them. */
const card = (title: string, tint: [number, number, number, number], body: [number, number]): SerializedComponent[] => [
  { id: "column", classId: "2DVerticalBoxComponent", parentId: null, properties: { widthMode: "content", heightMode: "content", gap: 20 }, transform: transform(0, 0) },
  text("title", title, 56, "column"),
  panel("body", tint, body, "column"),
];
const menuComponents = (): SerializedComponent[] => [panel("frame", [0.16, 0.17, 0.22, 1], [6, 5.5])];
/** An item: a 2D Panel with no Texture (it draws nothing) beside a yellow label, both at the Class's root. */
const itemComponents = (): SerializedComponent[] => [panel("background", [0.18, 0.42, 0.5, 1], [5, 0.9]), text("label", "Item", 40, null, [1, 1, 0])];

type TestHost = typeof globalThis & {
  __hapticTest: {
    setMainGraphComponents(components: SerializedComponent[]): Promise<boolean>;
    readAssetChunk(path: string, chunk: string): Promise<Uint8Array | null>;
    dirtyDocuments(): { kind: string; id: string }[];
  };
  __hapticViewportTest?: {
    nestedPreviewActors(): Array<{ id: string; classId: string; parentId: string | null; texts: string[]; drawn: boolean }>;
    actorCanvasFraction(actorId: string): { x: number; y: number } | null;
  };
  __hapticPlayTest?: { text2dLayouts(): Array<{ name: string; width: number }> };
};

const classFile = (guid: string, name: string, parentClass: string, payload: Record<string, unknown>) => {
  const graph = { members: [], nodes: [], edges: [], ...payload };
  return encodeAssetDocument({ guid, type: "Class", name, version: versions.currentVersion("Class"), payload: graph },
    { parentClass, headerMeta: classHeaderMeta(graph) });
};

/**
 * The Main Scene shows the Hud layer: a Menu Switcher (entries Card A, which is the Main Class, and Card B) in a frame
 * sized to its entry, beside a Vertical list of Items. Every Class is closed, so the layer previews them from headers.
 */
async function project() {
  const files = await minimalProjectFiles();
  files.set(MAIN_CLASS_FILE, await classFile("00000000-0000-4000-8000-000000000002", "Main", "SceneLayerActor", { components: card("Card A", [0.25, 0.45, 0.9, 1], [4, 2]) }));
  files.set("assets/Card B.class.hasset", await classFile("00000000-0000-4000-8000-000000000062", "Card B", "SceneLayerActor", { components: card("Card B", [0.95, 0.55, 0.2, 1], [3, 3]) }));
  files.set("assets/Item.class.hasset", await classFile("00000000-0000-4000-8000-000000000063", "Item", "SceneLayerActor", { components: itemComponents() }));
  files.set("assets/Menu.class.hasset", await classFile("00000000-0000-4000-8000-000000000064", "Menu", "SceneLayerActorSwitcher", {
    components: menuComponents(), actorDefaults: { properties: { sceneLayerActors: ["main", { classId: "Card_B", defaults: {} }], initialIndex: 0 } },
  }));
  const layer = createDefaultSceneLayer();
  layer.actors = [
    createActor("switcher", "Menu", { classId: "Menu", transform: transform(-450, 0), components: placedInstanceRows(menuComponents()),
      layoutContainer: { sizeToContent: true, paddingLeft: 40, paddingTop: 40, paddingRight: 40, paddingBottom: 40 } }),
    createActor("list", "Item List", { classId: "SceneLayerActor", transform: transform(450, 0), components: [
      panel("list-background", [0.1, 0.11, 0.14, 1], [5.6, 7]),
      { id: "items", classId: "2DVirtualizedListComponent", parentId: null, transform: transform(0, 0),
        properties: { width: 560, height: 700, itemClassId: "Item", itemCount: 12, itemWidth: 500, itemHeight: 100, gap: 25, overscan: 0 } },
    ] }),
  ];
  files.set(LAYER_FILE, await encodeAssetDocument({
    guid: LAYER_GUID, type: "SceneLayer", name: "Hud", version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown>,
  }, { dependencies: ["00000000-0000-4000-8000-000000000064", "00000000-0000-4000-8000-000000000063"] }));
  const scene = createDefaultScene();
  scene.settings.sceneLayers = [{ assetGuid: LAYER_GUID, zOrder: 0, enabled: true }];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main", version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown>,
  }, { dependencies: [LAYER_GUID] }));
  return files;
}

const previews = (page: Page) => page.evaluate(() => (globalThis as TestHost).__hapticViewportTest?.nestedPreviewActors() ?? []);
const entryOf = async (page: Page) => (await previews(page)).filter((actor) => actor.parentId === "switcher").map((actor) => [actor.classId, actor.texts, actor.drawn]);
const itemCount = async (page: Page) => (await previews(page)).filter((actor) => actor.parentId === "list" && actor.classId === "Item" && actor.drawn).length;
const layerBytes = (page: Page) => page.evaluate(async (path) => [...(await (globalThis as TestHost).__hapticTest.readAssetChunk(path, "document")) ?? []], LAYER_FILE);
const layerDirty = (page: Page) => page.evaluate(() => (globalThis as TestHost).__hapticTest.dirtyDocuments().some((doc) => doc.kind === "scene-layer"));
const shot = (page: Page, testInfo: TestInfo, name: string) =>
  page.screenshot({ path: process.env.HAPTIC_NESTED_PREVIEW_SHOTS ? `${process.env.HAPTIC_NESTED_PREVIEW_SHOTS}/${name}` : testInfo.outputPath(name) });
/**
 * The item labels a canvas shows: bands of rows holding yellow pixels in its right half, where the list is (nothing
 * else there is yellow). Read from the pixels, so a label that is laid out but draws nothing counts for nothing.
 */
const yellowLabelBands = (canvas: Locator) => canvas.evaluate((node: HTMLCanvasElement) => {
  const copy = document.createElement("canvas");
  copy.width = node.width; copy.height = node.height;
  const context = copy.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(node, 0, 0);
  const half = Math.floor(copy.width / 2);
  const { data } = context.getImageData(half, 0, copy.width - half, copy.height);
  let bands = 0, inBand = false;
  for (let y = 0; y < copy.height; y++) {
    let yellow = 0;
    for (let x = 0; x < copy.width - half; x++) {
      const at = (y * (copy.width - half) + x) * 4;
      if (data[at]! > 190 && data[at + 1]! > 190 && data[at + 2]! < 90) yellow++;
    }
    const row = yellow >= 2;
    if (row && !inBand) bands++;
    inBand = row;
  }
  return bands;
});
const layerTab = (page: Page) => page.locator('[data-testid="document-tab"][data-document-kind="scene-layer"]').getByTestId("document-tab-select");

test("a Scene Layer draws its Switcher's entry and its list's items as Play starts them, read-only and owned by their Switcher or list", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await openMinimalTestProject(page, await project());
  await openAssetFromBrowser(page, LAYER_FILE);
  const workspace = page.getByTestId("document-workspace-scene-layer");
  await expect(workspace).toBeVisible();
  await waitForSceneViewportReady(page);
  const savedLayer = await layerBytes(page);

  // Play starts on the first entry, Card A; the list shows the six items its 700 px hold at 100 + 25 px each.
  await expect.poll(() => entryOf(page), { timeout: 30_000 }).toEqual([["main", ["Card A"], true]]);
  await expect.poll(() => itemCount(page)).toBe(6);
  // Each of the six items draws its label: six yellow bands, read from the viewport's pixels.
  await expect.poll(() => yellowLabelBands(workspace.getByTestId("viewport-canvas")), { timeout: 30_000 }).toBe(6);
  // The Outliner lists only the document's actors.
  await expect(workspace.locator('[data-testid^="tree-row-actor:"]')).toHaveCount(2);

  await workspace.getByTestId("tree-row-actor:switcher").click();
  const previewEntry = page.getByTestId("property-switcher-preview-entry");
  await expect(previewEntry).toBeVisible();
  await expect(previewEntry).toContainText("Actor 1: Main");
  await previewEntry.scrollIntoViewIfNeeded();
  await shot(page, testInfo, "nested-layer-editor.png");

  // Previewing Card B changes the picture only: the layer stays clean and Play would still start on Card A.
  await previewEntry.click();
  await page.getByRole("option", { name: "Actor 2: Card B", exact: true }).click();
  await expect.poll(() => entryOf(page)).toEqual([["Card_B", ["Card B"], true]]);
  expect(await layerDirty(page)).toBe(false);
  await shot(page, testInfo, "nested-layer-entry2.png");

  // A tap on an item selects its list; one on the entry selects the Switcher.
  const canvas = (await workspace.getByTestId("viewport-canvas").boundingBox())!;
  const tap = async (actorId: string) => {
    const at = (await page.evaluate((id) => (globalThis as TestHost).__hapticViewportTest?.actorCanvasFraction(id) ?? null, actorId))!;
    await page.mouse.click(canvas.x + at.x * canvas.width, canvas.y + at.y * canvas.height);
  };
  const item = (await previews(page)).find((actor) => actor.parentId === "list" && actor.classId === "Item")!;
  await tap(item.id);
  await expect(workspace.getByTestId("tree-row-actor:list")).toHaveAttribute("aria-selected", "true");
  const entry = (await previews(page)).find((actor) => actor.parentId === "switcher")!;
  await tap(entry.id);
  await expect(workspace.getByTestId("tree-row-actor:switcher")).toHaveAttribute("aria-selected", "true");
  // A double-click on an item opens the item's Class.
  const graphTabs = page.locator('[data-testid="document-tab"][data-document-kind="graph"]');
  await expect(graphTabs).toHaveCount(0);
  const itemAt = (await page.evaluate((id) => (globalThis as TestHost).__hapticViewportTest?.actorCanvasFraction(id) ?? null, item.id))!;
  await page.mouse.dblclick(canvas.x + itemAt.x * canvas.width, canvas.y + itemAt.y * canvas.height);
  await expect(graphTabs.filter({ hasText: "Item" })).toHaveCount(1);
  // Closed again, so the Class edit below lands on the Main Class (the test host edits the first open Class).
  await graphTabs.filter({ hasText: "Item" }).getByRole("button", { name: /^Close/ }).click();
  await expect(graphTabs).toHaveCount(0);
  await layerTab(page).click();
  await waitForSceneViewportReady(page);
  // The double-click's taps selected the list.
  await expect(workspace.getByTestId("tree-row-actor:list")).toHaveAttribute("aria-selected", "true");
  // At a person's pace, with the selected list's 2D box drawn under the pointer, two clicks still open the Class: a
  // click released in place inside the box selects what is under it. The clicks carry their input times, 150 ms apart,
  // as a person's do however busy the page is; each pick reads back later, and the double-click is timed by the clicks.
  const input = await page.context().newCDPSession(page);
  const itemX = canvas.x + itemAt.x * canvas.width, itemY = canvas.y + itemAt.y * canvas.height;
  const clickedAt = Date.now() / 1000;
  for (const at of [clickedAt, clickedAt + 0.15]) {
    for (const type of ["mousePressed", "mouseReleased"] as const) {
      await input.send("Input.dispatchMouseEvent", {
        type, x: itemX, y: itemY, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1, timestamp: at + (type === "mousePressed" ? 0 : 0.03),
      });
    }
  }
  await expect(graphTabs.filter({ hasText: "Item" })).toHaveCount(1);
  await graphTabs.filter({ hasText: "Item" }).getByRole("button", { name: /^Close/ }).click();
  await expect(graphTabs).toHaveCount(0);
  await layerTab(page).click();
  await waitForSceneViewportReady(page);
  await workspace.getByTestId("tree-row-actor:switcher").click();

  // Back on the Play-start entry, an unsaved edit of its Class in its own tab reaches the layer.
  await previewEntry.click();
  await page.getByRole("option", { name: "Actor 1: Main", exact: true }).click();
  await expect.poll(() => entryOf(page)).toEqual([["main", ["Card A"], true]]);
  await openAssetFromBrowser(page, MAIN_CLASS_FILE);
  await expect(graphTabs.filter({ hasText: "Main" })).toBeVisible();
  expect(await page.evaluate((components) => (globalThis as TestHost).__hapticTest.setMainGraphComponents(components),
    card("Card A Edited", [0.25, 0.45, 0.9, 1], [4, 2]))).toBe(true);
  await layerTab(page).click();
  await waitForSceneViewportReady(page);
  await expect.poll(() => entryOf(page)).toEqual([["main", ["Card A Edited"], true]]);
  await workspace.getByTestId("tree-row-actor:list").click();
  await shot(page, testInfo, "nested-layer-edited.png");

  // Nothing of the preview reached the layer document: it is clean and its file is byte for byte what it was.
  expect(await layerDirty(page)).toBe(false);
  expect(await layerBytes(page)).toEqual(savedLayer);
  expect(new TextDecoder().decode(new Uint8Array(savedLayer))).not.toContain(":preview:");

  // Play starts with the same picture: the edited entry's title and the six items' labels.
  await clickPlayAndWaitForOverlay(page);
  await expect.poll(() => page.evaluate(() => ((globalThis as TestHost).__hapticPlayTest?.text2dLayouts() ?? []).filter((layout) => layout.width > 0).length),
    { timeout: 30_000 }).toBe(1 + 6);
  await waitForPlayLoaded(page, 30_000);
  // Play draws the six labels too.
  await expect.poll(() => yellowLabelBands(page.getByTestId("play-canvas")), { timeout: 30_000 }).toBe(6);
  await shot(page, testInfo, "nested-play.png");
});

test("a Switcher Class's Prefab draws the entry it starts with inside its frame", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await openMinimalTestProject(page, await project());
  await openAssetFromBrowser(page, "assets/Menu.class.hasset");
  await expect(page.getByTestId("document-workspace-graph")).toBeVisible();
  await page.locator(".dv-tab").filter({ hasText: "Prefab" }).click();
  await expect(page.getByTestId("prefab-preview-canvas")).toBeVisible();
  const entry = () => page.evaluate(() => {
    const host = globalThis as typeof globalThis & { __hapticPrefabViewportTest?: { actorCanvasFraction(id: string): { x: number; y: number } | null } };
    return host.__hapticPrefabViewportTest?.actorCanvasFraction("prefab-root:preview:entry@0") ?? null;
  });
  await expect.poll(entry, { timeout: 30_000 }).not.toBeNull();
  await page.getByTestId("tree-row-prefab-root").click().catch(() => undefined);
  await shot(page, testInfo, "nested-prefab-editor.png");
});
