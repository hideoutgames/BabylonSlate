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
type ViewportHost = { __hapticViewportTest: {
  visualBounds2D(ids: readonly string[]): { minX: number; minY: number; maxX: number; maxY: number } | null;
  text2DLayoutWidth(actorId: string): number | null;
  actorCanvasFraction(actorId: string): { x: number; y: number } | null;
} };
type Bounds = { minX: number; minY: number; maxX: number; maxY: number };
const layerActors = (page: Page) => page.evaluate((path) =>
  ((globalThis as unknown as Host).__hapticTest.openDocumentContent(path) as SerializedScene | null)?.actors ?? [], LAYER);
/** What an actor draws, in layer units (pixels). */
const bounds = (page: Page, id: string) => page.evaluate((actorId) =>
  (globalThis as unknown as ViewportHost).__hapticViewportTest.visualBounds2D([actorId]), id);
const size = (box: Bounds | null) => box ? [box.maxX - box.minX, box.maxY - box.minY] : null;
/** A text actor's widest drawn line, pixels: what its line breaks made. */
const linesWidth = (page: Page, id: string) => page.evaluate((actorId) =>
  (globalThis as unknown as ViewportHost).__hapticViewportTest.text2DLayoutWidth(actorId), id);
const TEXTURE_GUID = "00000000-0000-4000-8000-000000000092";

/** A numeric solid-colour 8 x 8 PNG fixture (no pictorial or generated artwork) for the framed button's panel. */
async function solidPng(page: Page): Promise<Uint8Array> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 8;
    canvas.height = 8;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "rgb(40, 110, 200)";
    context.fillRect(0, 0, 8, 8);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value!)));
    return [...new Uint8Array(await blob.arrayBuffer())];
  });
  return new Uint8Array(bytes);
}

/** Places `item` from Place Actors (into the selected container, if any) and returns the new actor. */
async function place(page: Page, item: string, search: string): Promise<SerializedActor> {
  const before = new Set((await layerActors(page)).map((actor) => actor.id));
  await page.getByTestId("outliner-add-actor").click();
  await page.getByTestId("place-actors-catalog-search").fill(search);
  await page.getByTestId(`place-actors-item-${item}`).click();
  await expect.poll(async () => (await layerActors(page)).filter((actor) => !before.has(actor.id)).length).toBe(1);
  return (await layerActors(page)).find((actor) => !before.has(actor.id))!;
}

test("a placed 2D Button holding a new 2D Text sizes to the text and its padding, and wraps the text inside Size Limits", async ({ page }) => {
  test.setTimeout(180_000);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const layer = createDefaultSceneLayer();
  // A small canvas, so the viewport shows the elements large.
  layer.settings.canvas = { sizeMode: "custom", customSizePx: { width: 400, height: 225 }, rootAnchor: "center", scaling: "fitToScreen" };
  // Beside it, a button that draws: a 2D Panel with a Texture and a 2D Button on one actor, sized to its label (as a new
  // panel and button are), with 10 px of Padding. A Place Actors 2D Button draws nothing of its own.
  const text = createText2DComponent("framed-text");
  const pad = { paddingLeft: 10, paddingTop: 10, paddingRight: 10, paddingBottom: 10 };
  layer.actors = [
    { ...createActor("framed", "Framed Button", { classId: "SceneLayerActor", transform: { position: [10, -55, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [
        { id: "framed-panel", classId: "2DPanelComponent", properties: { source: "texture", textureGuid: TEXTURE_GUID, layoutContainer: { sizeToContent: true, ...pad } } },
        { id: "framed-hit", classId: "2DButtonComponent", properties: { layoutContainer: { sizeToContent: true } } },
      ] }) },
    createActor("framed-label", "Framed Label", { classId: "SceneLayerActor", parentId: "framed",
      components: [{ ...text, properties: { ...text.properties, text: "Start A New Game" } }] }),
  ];
  const texture = { width: 8, height: 8, usage: "pixelArt", downsample: 1 };
  files.set("assets/Fill.hasset", await encodeAssetDocument(
    { guid: TEXTURE_GUID, type: "Texture", name: "Fill", version: versions.currentVersion("Texture"), payload: texture },
    { headerPayload: texture, extraChunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: await solidPng(page) }] },
  ));
  files.set(LAYER, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000091", type: "SceneLayer", name: "Hud",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }, { dependencies: [TEXTURE_GUID] }));
  const scene = createDefaultScene();
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }));
  await openMinimalTestProject(page, files);
  await openAssetFromBrowser(page, LAYER);
  const workspace = page.getByTestId("document-workspace-scene-layer");
  await waitForSceneViewportReady(page);
  const viewport = workspace.getByTestId("viewport-panel");
  const inspector = workspace.getByTestId("scene-details-panel");
  /** The viewport, and the Inspector scrolled to `row` (to its top, or its middle: the sticky filter covers the top). */
  const shots = async (name: string, row: Locator, block: "start" | "center" = "start") => {
    await row.evaluate((element, at) => element.scrollIntoView({ block: at }), block);
    await save(`${name}-viewport`, viewport);
    await save(`${name}-inspector`, inspector);
  };

  // An Overlay Box, a 2D Button placed into it, and a 2D Text (a button is not a Place Actors container) dragged onto
  // the button in the Outliner, as the user built it.
  const box = await place(page, "2d-overlay-box", "2D Overlay Box");
  // Inside the small canvas: 360 x 200 px.
  for (const [key, value] of [["width", "360"], ["height", "200"]] as const) {
    const field = inspector.getByTestId(`property-${box.id}-${box.components[0]!.id}-${key}`);
    await field.fill(value);
    await field.press("Enter");
  }
  await expect.poll(async () => (await layerActors(page)).find((actor) => actor.id === box.id)?.components[0]?.properties.height).toBe(200);
  // The panel-backed button hugs its label and padding.
  const hugged = async () => {
    const [outer, inner] = [size(await bounds(page, "framed")), size(await bounds(page, "framed-label"))];
    return outer && inner ? [outer[0]! - inner[0]!, outer[1]! - inner[1]!] : null;
  };
  await expect.poll(hugged).toEqual([expect.closeTo(20, 3), expect.closeTo(20, 3)]);
  const button = await place(page, "2d-button", "2D Button");
  expect(button.parentId).toBe(box.id);
  expect(button.components[0]!.properties.layoutContainer).toEqual({ sizeToContent: true });
  const label = await place(page, "2d-text", "2D Text");
  // The button just placed is selected, so Place Actors puts the text inside it as its label.
  expect(label.parentId).toBe(button.id);

  // Type a label.
  await workspace.getByTestId(`tree-row-actor:${label.id}`).click();
  const textField = page.getByTestId(`text2d-text-${label.components[0]!.id}-editor`);
  await textField.fill("Start");
  await textField.blur();
  await expect.poll(async () => (await layerActors(page)).find((actor) => actor.id === label.id)?.components[0]?.properties.text).toBe("Start");

  // Give the button 10 px of Padding: it is the text's size plus that, the text at its centre.
  await workspace.getByTestId(`tree-row-actor:${button.id}`).click();
  const padding = inspector.getByTestId("property-actor-padding");
  await padding.fill("10");
  await padding.press("Enter");
  const fitted = async () => {
    const [outer, inner] = [await bounds(page, button.id), await bounds(page, label.id)];
    const [w, h] = size(outer) ?? [0, 0], [tw, th] = size(inner) ?? [0, 0];
    return [w - tw, h - th, tw];
  };
  await expect.poll(fitted).toEqual([expect.closeTo(20, 3), expect.closeTo(20, 3), expect.any(Number)]);
  // The actor and its button are one element with one Content Padding: it is stored on the button, whose card row shows it too.
  const stored = (await layerActors(page)).find((actor) => actor.id === button.id)!;
  expect(stored.layoutContainer).toBeUndefined();
  expect(stored.components[0]!.properties.layoutContainer).toEqual({ sizeToContent: true, paddingLeft: 10, paddingTop: 10, paddingRight: 10, paddingBottom: 10 });
  await expect(inspector.getByTestId(`property-${button.id}-${button.components[0]!.id}-padding`)).toHaveValue(await padding.inputValue());
  const short = (await fitted())[2]!;
  expect(short).toBeGreaterThan(20);
  // Zoom the view in about the buttons for the screenshots.
  const canvas = (await workspace.getByTestId("viewport-canvas").boundingBox())!;
  const at = (await page.evaluate((id) => (globalThis as unknown as ViewportHost).__hapticViewportTest.actorCanvasFraction(id), button.id))!;
  await page.mouse.move(canvas.x + canvas.width * (at.x + 0.5) / 2, canvas.y + canvas.height * (at.y + 0.5) / 2);
  for (let step = 0; step < 10; step++) await page.mouse.wheel(0, -120);
  await page.mouse.move(canvas.x + 4, canvas.y + canvas.height - 4);
  // A placed button has no size of its own, so no Size to Content row: its content sets its Size.
  await expect(inspector.getByText("Content sets the size", { exact: true })).toBeVisible();
  await expect(inspector.getByTestId("property-actor-size-to-content")).toHaveCount(0);
  await shots("1-sized-to-text", inspector.getByTestId("property-row-actor-slot-horizontalAlignment"));

  // Each half's one-line width, for the wrap below.
  const typed = async (value: string) => {
    await textField.fill(value);
    await textField.blur();
    await expect.poll(async () => (await layerActors(page)).find((actor) => actor.id === label.id)?.components[0]?.properties.text).toBe(value);
  };
  await workspace.getByTestId(`tree-row-actor:${label.id}`).click();
  const measure = async (value: string) => {
    await typed(value);
    await expect.poll(async () => (await fitted())[0]).toBeCloseTo(20, 3);
    return (await linesWidth(page, label.id))!;
  };
  const halves = [await measure("Start A"), await measure("New Game")];
  // A longer label grows the button with it.
  await typed("Start A New Game");
  await expect.poll(async () => (await fitted())[2]).toBeGreaterThan(short * 2);
  await expect.poll(fitted).toEqual([expect.closeTo(20, 3), expect.closeTo(20, 3), expect.any(Number)]);
  const oneLine = size(await bounds(page, label.id))!;
  const whole = (await linesWidth(page, label.id))!;
  await shots("2-grows-with-text", inspector.getByTestId(`property-row-${label.id}-${label.components[0]!.id}-wrapWidth`));

  // Min Width and Max Width fix it narrower than the label: the label wraps inside the button.
  await workspace.getByTestId(`tree-row-actor:${button.id}`).click();
  await expect(inspector.getByTestId("property-actor-size-w")).toBeDisabled();
  // Room for the wider half and a little: never for the whole line.
  const room = Math.max(...halves) + 4;
  expect(room).toBeLessThan(whole);
  const narrow = Math.ceil(room + 20);
  const limit = async (key: "minWidth" | "maxWidth", value: string) => {
    const field = inspector.getByTestId(`property-actor-size-${key}`);
    await field.fill(value);
    await field.press("Enter");
  };
  await limit("minWidth", String(narrow));
  await limit("maxWidth", String(narrow));
  await expect.poll(async () => (await layerActors(page)).find((actor) => actor.id === button.id)?.layoutSize).toEqual({ minWidth: narrow, maxWidth: narrow });
  await expect.poll(async () => size(await bounds(page, button.id))?.[0]).toBeCloseTo(narrow, 3);
  await expect.poll(async () => size(await bounds(page, label.id))?.[1]).toBeGreaterThan(oneLine[1]! * 1.5);
  // It breaks between the words, "Start A" over "New Game": its widest line is the wider half, not the room it has.
  expect(size(await bounds(page, label.id))![1]).toBeLessThan(oneLine[1]! * 2.5);
  expect(await linesWidth(page, label.id)).toBeCloseTo(Math.max(...halves), 0);
  const outer = (await bounds(page, button.id))!, inner = (await bounds(page, label.id))!;
  // Inside the button less its padding.
  expect(inner.minX).toBeGreaterThanOrEqual(outer.minX + 10 - 1e-3);
  expect(inner.maxX).toBeLessThanOrEqual(outer.maxX - 10 + 1e-3);
  await shots("3-fixed-size-wraps", inspector.getByTestId("property-row-actor-slot-horizontalAlignment"));
  await workspace.getByTestId(`tree-row-actor:${label.id}`).click();
  await expect(inspector.getByText("Lines set the height")).toBeVisible();
  await shots("4-text-rows", inspector.getByTestId(`property-row-${label.id}-${label.components[0]!.id}-wrapWidth`));

  // Ellipsis with Auto Wrap Text off: one line again, cut to the button's inner width and ended with "…", inside it.
  const textRow = (key: string) => `${label.id}-${label.components[0]!.id}-${key}`;
  const textProperty = async (key: string) => (await layerActors(page)).find((actor) => actor.id === label.id)?.components[0]?.properties[key];
  await inspector.getByTestId(`property-${textRow("autoWrap")}`).click();
  await expect.poll(() => textProperty("autoWrap")).toBe(false);
  await inspector.getByTestId(`property-${textRow("overflowPolicy")}`).click();
  await page.getByRole("option", { name: "Ellipsis", exact: true }).click();
  await expect.poll(() => textProperty("overflowPolicy")).toBe("ellipsis");
  // Its drawn line fits the 20 px less than the button's width it is given, well short of the whole label.
  await expect.poll(async () => (await linesWidth(page, label.id))!).toBeLessThanOrEqual(narrow - 20 + 0.5);
  expect((await linesWidth(page, label.id))!).toBeGreaterThan(Math.min(...halves) / 2);
  await expect.poll(async () => size(await bounds(page, label.id))?.[1]).toBeCloseTo(oneLine[1]!, 0);
  const cut = (await bounds(page, label.id))!, holder = (await bounds(page, button.id))!;
  expect(cut.minX).toBeGreaterThanOrEqual(holder.minX + 10 - 0.01);
  expect(cut.maxX).toBeLessThanOrEqual(holder.maxX - 10 + 0.01);
  await shots("p3-ellipsis-label", inspector.getByTestId(`property-row-${textRow("overflowPolicy")}`), "center");
  // Back to Overflow and Auto Wrap Text for the steps below.
  await inspector.getByTestId(`property-${textRow("overflowPolicy")}`).click();
  await page.getByRole("option", { name: "Overflow", exact: true }).click();
  await inspector.getByTestId(`property-${textRow("autoWrap")}`).click();
  await expect.poll(() => textProperty("autoWrap")).toBe(true);
  await expect.poll(() => textProperty("overflowPolicy")).toBe("overflow");

  // Padding in pixels. Sized to a short text again (well inside its cell), the button grows by twice its container
  // Padding: 30 px a side is 60 px more than the text each way.
  await typed("Start");
  await workspace.getByTestId(`tree-row-actor:${button.id}`).click();
  await limit("minWidth", "");
  await limit("maxWidth", "");
  await expect.poll(async () => (await layerActors(page)).find((actor) => actor.id === button.id)?.layoutSize).toBeUndefined();
  await padding.fill("30");
  await padding.press("Enter");
  await expect(padding).toHaveValue("30, 30, 30, 30");
  await expect.poll(fitted).toEqual([expect.closeTo(60, 3), expect.closeTo(60, 3), expect.any(Number)]);
  // Its slot Padding in the Overlay Box (Left / Top): 20 px left and 10 px top move it 20 px right and 10 px down, its size kept.
  const placed = (await bounds(page, button.id))!;
  const slotPadding = inspector.getByTestId("property-actor-slot-padding");
  await slotPadding.fill("20, 10, 0, 0");
  await slotPadding.press("Enter");
  await expect.poll(async () => (await layerActors(page)).find((actor) => actor.id === button.id)?.layoutSlot)
    .toEqual({ paddingLeft: 20, paddingTop: 10 });
  await expect(slotPadding).toHaveValue("20, 10, 0, 0");
  await expect.poll(async () => (await bounds(page, button.id))?.minX).toBeCloseTo(placed.minX + 20, 3);
  const moved = (await bounds(page, button.id))!;
  expect(moved.maxY).toBeCloseTo(placed.maxY - 10, 3);
  expect(size(moved)).toEqual([expect.closeTo(size(placed)![0]!, 3), expect.closeTo(size(placed)![1]!, 3)]);
  await shots("5-slot-padding", inspector.getByTestId("property-row-actor-slot-padding"), "center");
  await shots("6-container-padding", inspector.getByTestId("property-row-actor-padding"), "center");
});

test("a 2D Panel placed in an Overlay Box hugs its text with no Size to Content, and a Min Width gives it a fixed width", async ({ page }) => {
  test.setTimeout(120_000);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const layer = createDefaultSceneLayer();
  layer.settings.canvas = { sizeMode: "custom", customSizePx: { width: 400, height: 225 }, rootAnchor: "center", scaling: "fitToScreen" };
  const text = createText2DComponent("caption-text");
  layer.actors = [
    createActor("box", "Box", { classId: "SceneLayerActor", components: [{ id: "overlay", classId: "2DOverlayBoxComponent", properties: { width: 360, height: 200 } }] }),
    // Placed in the box, with a stored 3 x 2 scale and no Size to Content: neither is read.
    { ...createActor("card", "Card", { classId: "SceneLayerActor", parentId: "box", transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [3, 2, 1] },
      components: [{ id: "card-panel", classId: "2DPanelComponent", properties: { source: "texture", textureGuid: TEXTURE_GUID,
        layoutContainer: { paddingLeft: 10, paddingTop: 10, paddingRight: 10, paddingBottom: 10 } } }] }) },
    createActor("caption", "Caption", { classId: "SceneLayerActor", parentId: "card", components: [{ ...text, properties: { ...text.properties, text: "Hello" } }] }),
  ];
  const texture = { width: 8, height: 8, usage: "pixelArt", downsample: 1 };
  files.set("assets/Fill.hasset", await encodeAssetDocument(
    { guid: TEXTURE_GUID, type: "Texture", name: "Fill", version: versions.currentVersion("Texture"), payload: texture },
    { headerPayload: texture, extraChunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: await solidPng(page) }] },
  ));
  files.set(LAYER, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000093", type: "SceneLayer", name: "Hud",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }, { dependencies: [TEXTURE_GUID] }));
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: createDefaultScene() as unknown as Record<string, unknown> }));
  await openMinimalTestProject(page, files);
  await openAssetFromBrowser(page, LAYER);
  const workspace = page.getByTestId("document-workspace-scene-layer");
  await waitForSceneViewportReady(page);
  const viewport = workspace.getByTestId("viewport-panel");
  const inspector = workspace.getByTestId("scene-details-panel");

  // It is its text plus 10 px of Padding a side, at the box's top-left.
  const hug = async () => {
    const [outer, inner] = [size(await bounds(page, "card")), size(await bounds(page, "caption"))];
    return outer && inner ? [outer[0]! - inner[0]!, outer[1]! - inner[1]!] : null;
  };
  await expect.poll(hug).toEqual([expect.closeTo(20, 3), expect.closeTo(20, 3)]);
  await workspace.getByTestId("tree-row-actor:card").click();
  await expect(inspector.getByText("Content sets the size", { exact: true })).toBeVisible();
  await expect(inspector.getByTestId("property-actor-size-to-content")).toHaveCount(0);
  await expect(inspector.getByTestId("property-actor-size-w")).toBeDisabled();
  await save("p2-panel-hugs-viewport", viewport);
  await save("p2-panel-hugs-inspector", inspector);

  // A Min Width of 300 px makes it 300 px wide; its height stays its text's and Padding.
  const minWidth = inspector.getByTestId("property-actor-size-minWidth");
  await minWidth.fill("300");
  await minWidth.press("Enter");
  await expect.poll(async () => size(await bounds(page, "card"))?.[0]).toBeCloseTo(300, 3);
  expect((await hug())![1]).toBeCloseTo(20, 3);
  await expect.poll(() => inspector.getByTestId("property-actor-size-w").inputValue()).toBe("300 px");
  await save("p2-panel-min-width-viewport", viewport);
  await save("p2-panel-min-width-inspector", inspector);
});

test("a Hidden element keeps its place in a Vertical Box, a Collapsed one closes the gap, neither draws, and a hidden text draws no glyphs", async ({ page }) => {
  test.setTimeout(120_000);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const layer = createDefaultSceneLayer();
  layer.settings.canvas = { sizeMode: "custom", customSizePx: { width: 400, height: 225 }, rootAnchor: "center", scaling: "fitToScreen" };
  const note = createText2DComponent("note-text");
  /** A 100 px high Texture swatch in the column, drawn in its Tint. */
  const swatch = (id: string, tint: number[]) => createActor(id, id, { classId: "SceneLayerActor", parentId: "column",
    components: [{ id: `${id}-quad`, classId: "2DTextureComponent", properties: { tint } }] });
  layer.actors = [
    createActor("column", "Column", { classId: "SceneLayerActor", components: [{ id: "box", classId: "2DVerticalBoxComponent", properties: { width: 200, heightMode: "content", gap: 10 } }] }),
    swatch("first", [0.9, 0.3, 0.3, 1]), swatch("middle", [0.3, 0.9, 0.3, 1]), swatch("last", [0.3, 0.3, 0.9, 1]),
    // A free 2D Text: its glyphs are meshes of their own below its (undrawn) pick plane.
    createActor("note", "Note", { classId: "SceneLayerActor", components: [{ ...note, properties: { ...note.properties, text: "Note" } }] }),
  ];
  files.set(LAYER, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000094", type: "SceneLayer", name: "Hud",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }));
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: createDefaultScene() as unknown as Record<string, unknown> }));
  await openMinimalTestProject(page, files);
  await openAssetFromBrowser(page, LAYER);
  const workspace = page.getByTestId("document-workspace-scene-layer");
  await waitForSceneViewportReady(page);
  const viewport = workspace.getByTestId("viewport-panel");
  const inspector = workspace.getByTestId("scene-details-panel");
  /** The space between the first swatch's bottom and the last one's top (the column re-centres as it shrinks). */
  const between = async () => {
    const [first, last] = [await bounds(page, "first"), await bounds(page, "last")];
    return first && last ? first.minY - last.maxY : null;
  };
  // The 100 px middle swatch and two 10 px gaps.
  await expect.poll(between).toBeCloseTo(120, 3);

  const visibility = async (label: string, state: string) => {
    await workspace.getByTestId("tree-row-actor:middle").click();
    await inspector.getByTestId("property-actor-visibility").click();
    await page.getByRole("option", { name: label, exact: true }).click();
    await expect.poll(async () => (await layerActors(page)).find((actor) => actor.id === "middle")?.visibility).toBe(state);
  };
  // Hidden: the middle swatch is not drawn, and the last keeps its place below the gap.
  await visibility("Hidden", "hidden");
  await expect.poll(() => bounds(page, "middle")).toBeNull();
  expect(await between()).toBeCloseTo(120, 3);
  await expect(workspace.getByTestId("outliner-visibility-middle")).toHaveAttribute("aria-pressed", "false");
  await save("p2-visibility-hidden-viewport", viewport);
  await save("p2-visibility-hidden-inspector", inspector);
  // Collapsed: the gap closes to the column's one 10 px gap.
  await visibility("Collapsed", "collapsed");
  await expect.poll(between).toBeCloseTo(10, 3);
  await save("p2-visibility-collapsed-viewport", viewport);
  await save("p2-visibility-collapsed-inspector", inspector);
  // The Outliner's eye shows it again: Visible, back in its place.
  await workspace.getByTestId("tree-row-actor:middle").hover();
  await workspace.getByTestId("outliner-visibility-middle").click();
  await expect.poll(async () => (await layerActors(page)).find((actor) => actor.id === "middle")?.visibility).toBeUndefined();
  await expect.poll(between).toBeCloseTo(120, 3);

  // The eye on a 2D Text hides and shows its glyphs, which the bounds measure while they draw.
  const noteVisibility = async () => (await layerActors(page)).find((actor) => actor.id === "note")?.visibility;
  await expect.poll(() => bounds(page, "note")).not.toBeNull();
  await workspace.getByTestId("tree-row-actor:note").hover();
  await workspace.getByTestId("outliner-visibility-note").click();
  await expect.poll(noteVisibility).toBe("collapsed");
  await expect.poll(() => bounds(page, "note")).toBeNull();
  await save("p2-visibility-text-hidden-viewport", viewport);
  await workspace.getByTestId("tree-row-actor:note").hover();
  await workspace.getByTestId("outliner-visibility-note").click();
  await expect.poll(noteVisibility).toBeUndefined();
  await expect.poll(() => bounds(page, "note")).not.toBeNull();
});
