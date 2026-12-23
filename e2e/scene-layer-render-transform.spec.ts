import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, createText2DComponent, MAIN_CLASS_FILE, MAIN_SCENE_FILE, renderTransformOf,
  type SerializedActor, type SerializedComponent,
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
  // A Custom 3200 x 1800 px canvas: layer positions are its pixels.
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
  layer.actors = [
    { ...createActor("button", "Button", { classId: "main", components: placedInstanceRows(components),
      transform: { position: [-600, 0, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 1] } }),
      // Shear 11.31° slants by tan = 0.2.
      renderTransform: renderTransformOf({ rotation: 15, scale: [1.2, 1.2], shear: [11.31, 0], translation: [300, 150] }) },
    createActor("label", "Label", { classId: "SceneLayerActor", parentId: "button", transform: { position: [0, 0, -0.1], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [{ ...createText2DComponent("text"), properties: { ...createText2DComponent("text").properties, text: "Press", size: 48, color: [0.1, 0.1, 0.1] } }] }),
    createActor("panel", "Panel", { classId: "SceneLayerActor", transform: { position: [700, -300, 0], rotation: [0, 0, 0, 1], scale: [5, 3, 1] },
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
  // Layer pixels to CSS pixels on the 3200 x 1800 canvas.
  const css = (x: number, y: number) => ({ x: box.x + (0.5 + x / 3200) * box.width, y: box.y + (0.5 - y / 1800) * box.height });
  const laidOut = css(-600, 0), drawn = css(-300, 150);
  await page.mouse.click(drawn.x, drawn.y);
  await page.waitForTimeout(500);
  expect(await host.clicks()).toBe(0);
  await page.mouse.click(laidOut.x, laidOut.y);
  await expect.poll(() => host.clicks(), { timeout: 10_000 }).toBe(1);
  await page.getByTestId("play-overlay-close").click();
});

/**
 * The direction, in degrees counter-clockwise on screen, of the long axis of a canvas's bright pixels (every channel
 * above 200): the principal axis of their positions.
 */
const brightAxisDegrees = (page: Page, testId: string) => page.getByTestId(testId).evaluate((canvas: HTMLCanvasElement) => {
  const copy = document.createElement("canvas");
  copy.width = canvas.width; copy.height = canvas.height;
  const context = copy.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(canvas, 0, 0);
  const { data, width, height } = context.getImageData(0, 0, copy.width, copy.height);
  let count = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
    const offset = (row * width + column) * 4;
    if (data[offset]! <= 200 || data[offset + 1]! <= 200 || data[offset + 2]! <= 200) continue;
    const x = column, y = height - row;
    count++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
  }
  if (count < 100) return null;
  const mx = sx / count, my = sy / count;
  const cxx = sxx / count - mx * mx, cyy = syy / count - my * my, cxy = sxy / count - mx * my;
  return { count, degrees: 0.5 * Math.atan2(2 * cxy, cxx - cyy) * 180 / Math.PI };
});

test("a layout box component's render transform turns and scales what it holds in the editor and Play, about the box", async ({ page }) => {
  test.setTimeout(240_000);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const layerGuid = "00000000-0000-4000-8000-000000000091";
  const panelGuid = "00000000-0000-4000-8000-000000000092";
  const material = createDefaultMaterialDocument("Card Blue", "ui");
  material.nodes[0]!.properties.value = [0.1, 0.2, 0.55];
  files.set("assets/Card Blue.material.hasset", await encodeAssetDocument({ guid: panelGuid, type: "Material", name: "Card Blue",
    version: versions.currentVersion("Material"), payload: material as unknown as Record<string, unknown> }));
  const text = (id: string, value: string): SerializedComponent => {
    const base = createText2DComponent(id);
    return { ...base, parentId: "box", properties: { ...base.properties, text: value, size: 30, color: [1, 1, 1], alignment: "center", wrapWidth: 0, wrapHeight: 0 } };
  };
  const layer = createDefaultSceneLayer();
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
  layer.actors = [
    // A 1200 × 700 px panel (scale 12 × 7) holding a Vertical Box of three texts; the box, not the panel, is turned 20° and scaled 1.3.
    createActor("card", "Card", { classId: "SceneLayerActor", transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [12, 7, 1] }, components: [
      { id: "panel", classId: "2DPanelComponent", properties: { source: "material", materialGuid: panelGuid } },
      // In front of the panel, as its contents.
      { id: "box", classId: "2DVerticalBoxComponent", parentId: "panel", transform: { position: [0, 0, -0.05], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, properties: { widthMode: "content", heightMode: "content", gap: 15,
        renderTransform: renderTransformOf({ rotation: 20, scale: [1.3, 1.3] }) } },
      text("first", "Render Transform on a box"), text("second", "turns everything it holds"), text("third", "about the box's own centre"),
    ] }),
  ];
  files.set("assets/Hud.scenelayer.hasset", await encodeAssetDocument({ guid: layerGuid, type: "SceneLayer", name: "Hud",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }, { dependencies: [panelGuid] }));
  const scene = createDefaultScene();
  scene.actors = scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId);
  scene.settings.environmentColor = [0, 0, 0];
  scene.settings.sceneLayers = [{ assetGuid: layerGuid, zOrder: 0, enabled: true }];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }, { dependencies: [layerGuid] }));
  await openMinimalTestProject(page, files);
  await openMainScene(page);

  // Editor: the card selected frames its laid-out panel, and the box's card has its own Render Transform group.
  await openAssetFromBrowser(page, "assets/Hud.scenelayer.hasset");
  const workspace = page.getByTestId("document-workspace-scene-layer");
  await expect(workspace.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 30_000 });
  await workspace.getByTestId("tree-row-actor:card").click();
  const group = page.getByTestId("render-transform-grid-box");
  await expect(group).toBeVisible();
  await page.waitForTimeout(1500);
  save("box-render-transform-editor", await page.screenshot());

  // Play: the texts' long axis turns with the box, 20° counter-clockwise.
  await page.locator('[data-testid="document-tab"][data-document-kind="scene"]').getByTestId("document-tab-select").click();
  await clickPlayAndWaitForOverlay(page);
  await expect.poll(async () => (await brightAxisDegrees(page, "play-canvas"))?.degrees ?? 0, { timeout: 30_000 }).toBeGreaterThan(15);
  expect((await brightAxisDegrees(page, "play-canvas"))!.degrees).toBeLessThan(25);
  save("box-render-transform-play", await page.screenshot({ clip: (await page.getByTestId("play-canvas").boundingBox())! }));
  await page.getByTestId("play-overlay-close").click();
});

type ViewportHost = { __hapticViewportTest: { actorCanvasFraction: (id: string) => { x: number; y: number } | null } };

test("the editor's box moves and resizes a render-transformed actor in its laid-out frame, a slotted child follows without drift, and a slider takes a resize in its Width", async ({ page }) => {
  test.setTimeout(240_000);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const layerGuid = "00000000-0000-4000-8000-000000000081";
  const quad = (id: string): SerializedComponent => ({ id, classId: "2DMaterialComponent", properties: {} });
  const at = (x: number, y: number, sx = 1, sy = 1) => ({ position: [x, y, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [sx, sy, 1] as [number, number, number] });
  const layer = createDefaultSceneLayer();
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
  layer.actors = [
    createActor("ref-a", "Ref A", { classId: "SceneLayerActor", transform: at(0, 0, 0.2, 0.2), components: [quad("q")] }),
    createActor("ref-b", "Ref B", { classId: "SceneLayerActor", transform: at(400, 300, 0.2, 0.2), components: [quad("q")] }),
    { ...createActor("free", "Free", { classId: "SceneLayerActor", transform: at(-400, -200, 6, 3), components: [quad("q")] }),
      renderTransform: renderTransformOf({ rotation: 30, translation: [200, 50] }) },
    { ...createActor("card", "Card", { classId: "SceneLayerActor", transform: at(300, -300, 4, 2), components: [quad("q")] }),
      renderTransform: renderTransformOf({ rotation: 20, translation: [100, 0] }) },
    { ...createActor("badge", "Badge", { classId: "SceneLayerActor", parentId: "card", transform: at(0, 0, 1, 0.5),
      components: [{ id: "q", classId: "2DMaterialComponent", properties: { tint: [0.9, 0.2, 0.2, 1] } }] }),
      layoutSlot: { horizontalAlignment: "right", verticalAlignment: "bottom", paddingLeft: 0, paddingRight: 0, paddingTop: 0, paddingBottom: 0 } },
    // 400 x 200 pixels at its own scale of 2; at its Min the thumb stands out past the track's left end.
    createActor("slider", "Slider", { classId: "SceneLayerActor", transform: at(0, 600, 2, 2), components: [{ id: "control", classId: "2DSliderComponent", properties: { width: 200, height: 100, value: 0 } }] }),
  ];
  files.set("assets/Hud.scenelayer.hasset", await encodeAssetDocument({ guid: layerGuid, type: "SceneLayer", name: "Hud",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }));
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: createDefaultScene() as unknown as Record<string, unknown> }));
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await openAssetFromBrowser(page, "assets/Hud.scenelayer.hasset");
  const workspace = page.getByTestId("document-workspace-scene-layer");
  await expect(workspace.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 30_000 });
  const fraction = (id: string) => page.evaluate((actorId) => (globalThis as unknown as ViewportHost).__hapticViewportTest.actorCanvasFraction(actorId), id);
  await expect.poll(() => fraction("ref-b"), { timeout: 30_000 }).not.toBeNull();
  const canvas = (await workspace.getByTestId("viewport-canvas").boundingBox())!;
  const a = (await fraction("ref-a"))!, b = (await fraction("ref-b"))!;
  // Layer pixels to CSS pixels, from the two untransformed reference quads.
  const css = (x: number, y: number) => ({
    x: canvas.x + (a.x + (b.x - a.x) * x / 400) * canvas.width,
    y: canvas.y + (a.y + (b.y - a.y) * y / 300) * canvas.height,
  });
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }, hold?: () => Promise<void>) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await hold?.();
    await page.mouse.up();
  };
  const field = (id: string) => page.getByTestId(id).inputValue().then(parseFloat);

  // Move: grab the free actor's laid-out rectangle (its drawing is turned and moved away) and drag it 200 right, 100 up.
  await workspace.getByTestId("tree-row-actor:free").click();
  await page.waitForTimeout(500);
  save("rt-drag-free-before", await page.screenshot({ clip: canvas }));
  await drag(css(-400, -200), css(-200, -100));
  await page.waitForTimeout(800);
  // A drag lands within a pixel or two of the target, the move snapping to whole layer pixels.
  await expect.poll(() => field("property-actor-position-x")).toBeCloseTo(-200, -1);
  expect(await field("property-actor-position-y")).toBeCloseTo(-100, -1);
  // The Inspector shows Size in pixels for a 2D actor: scale 6 of the 100-pixel quad.
  expect(await field("property-actor-size-w")).toBeCloseTo(600, 1);
  save("rt-drag-free-after", await page.screenshot({ clip: canvas }));

  // Resize: the card's east handle on its laid-out right edge, dragged 200 right; the west edge stays.
  await workspace.getByTestId("tree-row-actor:card").click();
  await page.waitForTimeout(500);
  let held: { x: number; y: number } | null = null;
  await drag(css(500, -300), css(700, -300), async () => {
    await page.waitForTimeout(300);
    held = await fraction("badge");
    save("rt-resize-held", await page.screenshot({ clip: canvas }));
  });
  await expect.poll(() => field("property-actor-size-w")).toBeCloseTo(600, -1);
  expect(await field("property-actor-position-x")).toBeCloseTo(400, -1);
  // The slotted badge keeps its slot (bottom right of the laid-out card) and draws with the card's transform: the
  // committed document draws it where the drag left it.
  await page.waitForTimeout(1000);
  const settled = (await fraction("badge"))!;
  expect(settled.x).toBeCloseTo(held!.x, 3);
  expect(settled.y).toBeCloseTo(held!.y, 3);
  save("rt-resize-after", await page.screenshot({ clip: canvas }));

  // A 2D Slider has its own Width: the same drag writes it, as its Size row does, and it draws there at the scale it had.
  await workspace.getByTestId("tree-row-actor:slider").click();
  await page.waitForTimeout(500);
  await drag(css(200, 600), css(400, 600));
  await expect.poll(() => field("property-actor-size-w")).toBeCloseTo(600, -1);
  const shown = await field("property-actor-size-w");
  const slider = await page.evaluate(() => ((globalThis as unknown as { __hapticTest: { openDocumentContent(path: string): { actors: SerializedActor[] } } })
    .__hapticTest.openDocumentContent("assets/Hud.scenelayer.hasset")).actors.find((actor) => actor.id === "slider")!);
  expect(slider.transform.scale).toEqual([2, 2, 1]);
  // Its left end, at -200, stays where it was.
  expect(slider.transform.position[0] - shown / 2).toBeCloseTo(-200, 0);
  expect(slider.components[0]!.properties.width).toBeCloseTo(shown / 2, 1);
  expect(slider.components[0]!.properties.height).toBe(100);
  await expect.poll(() => page.evaluate(() => {
    const bounds = (globalThis as unknown as { __hapticViewportTest: { visualBounds2D(ids: readonly string[]): { minX: number; minY: number; maxX: number; maxY: number } } }).__hapticViewportTest.visualBounds2D(["slider"]);
    return [bounds.maxX, bounds.maxY - bounds.minY];
  })).toEqual([expect.closeTo(shown - 200, 0), expect.closeTo(200, 0)]);
});

/**
 * Where a canvas draws each showcase colour (every channel 0..255): the bounding box of the green Clip panel, the blue
 * Allow Overflow panel and the white button, the yellow title pixels on each side of the gap between the two panels
 * (within the panels' rows) and the red label pixels, in canvas pixels.
 */
const clippingPixels = (canvas: Locator) => canvas.evaluate((canvas: HTMLCanvasElement) => {
  const copy = document.createElement("canvas");
  copy.width = canvas.width; copy.height = canvas.height;
  const context = copy.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(canvas, 0, 0);
  const { data, width, height } = context.getImageData(0, 0, copy.width, copy.height);
  type Box = { minX: number; maxX: number; minY: number; maxY: number; count: number };
  const box = (): Box => ({ minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, count: 0 });
  const grow = (b: Box, x: number, y: number) => { b.minX = Math.min(b.minX, x); b.maxX = Math.max(b.maxX, x); b.minY = Math.min(b.minY, y); b.maxY = Math.max(b.maxY, y); b.count++; };
  const green = box(), blue = box(), white = box();
  const yellow: Array<[number, number]> = [], red: Array<[number, number]> = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4, r = data[o]!, g = data[o + 1]!, b = data[o + 2]!;
    if (g > 150 && r < 100 && b < 110) grow(green, x, y);
    else if (b > 180 && r < 90 && g < 130) grow(blue, x, y);
    else if (r > 215 && g > 215 && b > 215) grow(white, x, y);
    // The title's green is about 217; the canvas frame's line, in view too, is a close yellow (230, 178, 51) that must not count.
    else if (r > 200 && g > 190 && b < 90) yellow.push([x, y]);
    else if (r > 170 && g < 70 && b < 70) red.push([x, y]);
  }
  const split = (blue.maxX + green.minX) / 2;
  const right = box(), left = box(), label = box();
  for (const [x, y] of yellow) if (y >= green.minY && y <= green.maxY) grow(x > split ? right : left, x, y);
  for (const [x, y] of red) grow(label, x, y);
  return { green, blue, white, right, left, label };
});

test("a Clip panel cuts its overflowing title in the editor and Play beside an Allow Overflow twin, and an Inherit button clips its label", async ({ page }) => {
  test.setTimeout(240_000);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const layerGuid = "00000000-0000-4000-8000-0000000000a1";
  const colours = { blue: [0.1, 0.25, 0.95], green: [0.05, 0.75, 0.15], purple: [0.45, 0.15, 0.55], white: [0.97, 0.97, 0.97] } as const;
  const guids: Record<keyof typeof colours, string> = {
    blue: "00000000-0000-4000-8000-0000000000a2", green: "00000000-0000-4000-8000-0000000000a3",
    purple: "00000000-0000-4000-8000-0000000000a4", white: "00000000-0000-4000-8000-0000000000a5",
  };
  for (const [key, color] of Object.entries(colours) as Array<[keyof typeof colours, readonly number[]]>) {
    const material = createDefaultMaterialDocument(`Clip ${key}`, "ui");
    material.nodes[0]!.properties.value = [...color];
    files.set(`assets/Clip ${key}.material.hasset`, await encodeAssetDocument({ guid: guids[key], type: "Material", name: `Clip ${key}`,
      version: versions.currentVersion("Material"), payload: material as unknown as Record<string, unknown> }));
  }
  const panel = (id: string, colour: keyof typeof colours, [x, y]: [number, number], [sx, sy]: [number, number], parentId: string | null = null) =>
    createActor(id, id, { classId: "SceneLayerActor", parentId, transform: { position: [x, y, 0], rotation: [0, 0, 0, 1], scale: [sx, sy, 1] },
      components: [{ id: "p", classId: "2DPanelComponent", properties: { source: "material", materialGuid: guids[colour] } }] });
  const label = (id: string, parentId: string, value: string, size: number, color: number[]) => createActor(id, id, { classId: "SceneLayerActor", parentId,
    transform: { position: [0, 0, -0.1], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [{ ...createText2DComponent("text"), properties: { ...createText2DComponent("text").properties, text: value, size, color, wrapWidth: 0, wrapHeight: 0, autoWrap: false } }] });
  const layer = createDefaultSceneLayer();
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
  layer.actors = [
    // The same default-aligned (Left) title, about 500 px wide, centred by its slot in two 300 × 100 px panels: Inherit at the top (Allow Overflow) and Clip.
    panel("overflow", "blue", [-400, 200], [3, 1]), label("overflow-title", "overflow", "Overflowing Title Text", 48, [1, 0.85, 0]),
    { ...panel("clip", "green", [400, 200], [3, 1]), layoutContainer: { clipping: "clip" } }, label("clip-title", "clip", "Overflowing Title Text", 48, [1, 0.85, 0]),
    // A Clip holder around an Inherit button whose label is wider than the button but not the holder.
    { ...panel("holder", "purple", [0, -250], [10, 2]), layoutContainer: { clipping: "clip" } },
    // The button keeps its own size, centred: a panel's children fill it by default.
    { ...panel("button", "white", [0, 0], [2.5, 0.8], "holder"), layoutSlot: { horizontalAlignment: "center", verticalAlignment: "center" } }, label("button-label", "button", "Inherit clips to the button", 40, [0.9, 0.05, 0.05]),
  ];
  files.set("assets/Hud.scenelayer.hasset", await encodeAssetDocument({ guid: layerGuid, type: "SceneLayer", name: "Hud",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }, { dependencies: Object.values(guids) }));
  const scene = createDefaultScene();
  scene.actors = scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId);
  scene.settings.environmentColor = [0, 0, 0];
  scene.settings.sceneLayers = [{ assetGuid: layerGuid, zOrder: 0, enabled: true }];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }, { dependencies: [layerGuid] }));
  await openMinimalTestProject(page, files);
  await openMainScene(page);

  /** The Allow Overflow title runs past both its panel's edges; the Clip title and the button label are cut at their containers' edges. */
  const expectClipped = async (canvas: Locator) => {
    await expect.poll(async () => (await clippingPixels(canvas)).right.count, { timeout: 30_000 }).toBeGreaterThan(50);
    const pixels = await clippingPixels(canvas);
    expect(pixels.left.minX).toBeLessThan(pixels.blue.minX - 10);
    expect(pixels.left.maxX).toBeGreaterThan(pixels.blue.maxX + 10);
    // Unwrapped, the default Left alignment fills the text's own box, which the slot centres on the panel.
    expect(Math.abs((pixels.left.minX + pixels.left.maxX) / 2 - (pixels.blue.minX + pixels.blue.maxX) / 2)).toBeLessThan(6);
    expect(pixels.right.minX).toBeGreaterThanOrEqual(pixels.green.minX - 2);
    expect(pixels.right.maxX).toBeLessThanOrEqual(pixels.green.maxX + 2);
    expect(pixels.label.count).toBeGreaterThan(30);
    expect(pixels.label.minX).toBeGreaterThanOrEqual(pixels.white.minX - 2);
    expect(pixels.label.maxX).toBeLessThanOrEqual(pixels.white.maxX + 2);
    // The cut runs through the letters: the clipped title and label reach their containers' edges.
    expect(pixels.right.maxX - pixels.right.minX).toBeGreaterThan((pixels.green.maxX - pixels.green.minX) * 0.9);
    expect(pixels.label.maxX - pixels.label.minX).toBeGreaterThan((pixels.white.maxX - pixels.white.minX) * 0.9);
  };

  // Editor: the Scene Layer tab draws what Play does; the Clip panel selected shows its Clipping row.
  await openAssetFromBrowser(page, "assets/Hud.scenelayer.hasset");
  const workspace = page.getByTestId("document-workspace-scene-layer");
  await expect(workspace.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 30_000 });
  const viewport = workspace.getByTestId("viewport-canvas");
  await expectClipped(viewport);
  // A tap where the Clip panel cuts its title off does not select the title; on its visible part it does.
  const pixels = await clippingPixels(viewport);
  const view = (await viewport.boundingBox())!, size = await viewport.evaluate((canvas: HTMLCanvasElement) => [canvas.width, canvas.height]);
  const css = (x: number, y: number) => ({ x: view.x + x * view.width / size[0]!, y: view.y + y * view.height / size[1]! });
  const row = (pixels.right.minY + pixels.right.maxY) / 2, width = pixels.green.maxX - pixels.green.minX;
  const title = workspace.getByTestId("tree-row-actor:clip-title");
  const visible = css((pixels.right.minX + pixels.right.maxX) / 2, row), cut = css(pixels.green.maxX + width * 0.15, row);
  await page.mouse.click(visible.x, visible.y);
  await expect(title).toHaveAttribute("aria-selected", "true");
  await page.mouse.click(cut.x, cut.y);
  await expect(title).not.toHaveAttribute("aria-selected", "true");
  await workspace.getByTestId("tree-row-actor:clip").click();
  const clipping = page.getByTestId("property-row-actor-clipping");
  await expect(clipping).toBeVisible();
  await clipping.scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(1000);
  save("clipping-editor", await page.screenshot());
  // The Inherit button inside the Clip holder says what it inherits.
  await workspace.getByTestId("tree-row-actor:button").click();
  await expect(page.getByTestId("property-row-actor-clipping")).toContainText("Inherits Clip");
  await page.getByTestId("property-row-actor-clipping").scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(1000);
  save("clipping-inherit-nested", await page.screenshot());

  // Play: the same picture.
  await page.locator('[data-testid="document-tab"][data-document-kind="scene"]').getByTestId("document-tab-select").click();
  await clickPlayAndWaitForOverlay(page);
  await expectClipped(page.getByTestId("play-canvas"));
  save("clipping-play", await page.screenshot({ clip: (await page.getByTestId("play-canvas").boundingBox())! }));
  await page.getByTestId("play-overlay-close").click();
});
