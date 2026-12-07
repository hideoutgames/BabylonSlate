import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, createMeshComponent, createText2DComponent, MAIN_SCENE_FILE,
} from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { createDefaultSpritePayload } from "../packages/assets/src/sprite-payload";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, openMainScene } from "./open-test-project";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });
// Scene Layer tabs draw at device pixels.
test.use({ deviceScaleFactor: 2 });

/** Optional folder for the proof screenshots. */
const SHOTS = process.env.HAPTIC_E2E_SHOTS ?? "";
const save = async (name: string, locator: Locator) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(`${SHOTS}/${name}.png`, await locator.screenshot());
};

const LAYER = "assets/Hud.scenelayer.hasset";
const TEXTURE_GUID = "00000000-0000-4000-8000-000000000182";
const SPRITE_GUID = "00000000-0000-4000-8000-000000000183";

/** A numeric solid-colour 32 x 16 PNG fixture (no pictorial or generated artwork). */
async function solidPng(page: Page): Promise<Uint8Array> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 16;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "rgb(40, 160, 90)";
    context.fillRect(0, 0, 32, 16);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value!)));
    return [...new Uint8Array(await blob.arrayBuffer())];
  });
  return new Uint8Array(bytes);
}

type Box = { left: number; right: number; top: number; bottom: number };
/**
 * The viewport's pixels in selection orange (#ff8000) and in white text ink: how many, the box around each, and how
 * many orange pixels lie more than 3 pixels inside the orange box (an outline that hugs glyphs or a silhouette has them,
 * a rectangle has none).
 */
async function probe(canvas: Locator) {
  return canvas.evaluate((node: HTMLCanvasElement) => {
    const copy = document.createElement("canvas");
    copy.width = node.width;
    copy.height = node.height;
    const context = copy.getContext("2d")!;
    context.drawImage(node, 0, 0);
    const pixels = context.getImageData(0, 0, copy.width, copy.height).data;
    const empty = () => ({ left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity });
    const grow = (box: Box, x: number, y: number) => {
      box.left = Math.min(box.left, x); box.right = Math.max(box.right, x);
      box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y);
    };
    const orange = empty(), ink = empty(), green = empty();
    const points: [number, number][] = [];
    const whites: [number, number][] = [];
    let yellow = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const [r, g, b] = [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!];
      const x = (i / 4) % copy.width, y = Math.floor(i / 4 / copy.width);
      if (r > 235 && g > 100 && g < 150 && b < 60) { grow(orange, x, y); points.push([x, y]); }
      else if (r > 225 && g > 225 && b > 225) whites.push([x, y]);
      // The guide frames' yellow (Scene Layer canvas, Layer Camera).
      else if (r > 200 && g > 150 && g < 205 && b < 110) yellow++;
      else if (r < 70 && g > 130 && g < 190 && b > 60 && b < 120) grow(green, x, y);
    }
    const within = ([x, y]: [number, number], margin: number) =>
      x > orange.left + margin && x < orange.right - margin && y > orange.top + margin && y < orange.bottom - margin;
    // Text ink inside the outline only: other texts elsewhere in the view do not count.
    for (const point of whites) if (within(point, -1)) grow(ink, point[0], point[1]);
    const inside = points.filter((point) => within(point, 3)).length;
    return { orange: points.length, orangeBox: orange, inside, inkBox: ink, greenBox: green, yellow };
  });
}

/** Red, green or blue gizmo handle pixels: the transform gizmo still draws. */
async function gizmoPixels(canvas: Locator) {
  return canvas.evaluate((node: HTMLCanvasElement) => {
    const copy = document.createElement("canvas");
    copy.width = node.width;
    copy.height = node.height;
    const context = copy.getContext("2d")!;
    context.drawImage(node, 0, 0);
    const pixels = context.getImageData(0, 0, copy.width, copy.height).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const [r, g, b] = [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!];
      // The red and green arrows: one channel well above the others, the red one with near-equal green and blue.
      if ((r > 150 && g < 90 && b < 90) || (g > 140 && r < 110 && b < 130)) count++;
    }
    return count;
  });
}

async function setShowOutlines(page: Page, scope: Locator, on: boolean) {
  await scope.getByTestId("viewport-view").click();
  const toggle = page.getByTestId("viewport-show-outlines-toggle");
  await expect(toggle).toHaveAttribute("aria-checked", on ? "false" : "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", on ? "true" : "false");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("viewport-view-menu")).toBeHidden();
}

async function projectFiles(page: Page) {
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const at = (x: number, y: number, scale: [number, number, number] = [1, 1, 1]) =>
    ({ position: [x, y, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale });
  const text = createText2DComponent("text");
  const layer = createDefaultSceneLayer();
  layer.actors = [
    createActor("label", "Label", { classId: "SceneLayerActor", transform: at(0, 2),
      components: [{ ...text, properties: { ...text.properties, text: "Score 120", size: 48 } }] }),
    // A 300 px wide column: the text inside it is laid out in a slot as wide as the column.
    createActor("column", "Column", { classId: "SceneLayerActor", transform: at(-3, -1),
      components: [{ id: "v", classId: "2DVerticalBoxComponent", properties: { width: 300, height: 200 } }] }),
    createActor("slotted", "Slotted", { classId: "SceneLayerActor", parentId: "column", transform: at(0, 0),
      components: [{ ...text, id: "slot-text", properties: { ...text.properties, text: "Slot", size: 32 } }] }),
  ];
  const texture = { width: 32, height: 16, usage: "pixelArt", downsample: 1 };
  files.set("assets/Flag.hasset", await encodeAssetDocument(
    { guid: TEXTURE_GUID, type: "Texture", name: "Flag Texture", version: versions.currentVersion("Texture"), payload: texture },
    { headerPayload: texture, extraChunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: await solidPng(page) }] },
  ));
  files.set("assets/Flag.sprite.hasset", await encodeAssetDocument(
    { guid: SPRITE_GUID, type: "Sprite", name: "Flag", version: versions.currentVersion("Sprite"),
      payload: { ...createDefaultSpritePayload(), textureGuid: TEXTURE_GUID, pixelsPerUnit: 16 } as unknown as Record<string, unknown> },
    { dependencies: [TEXTURE_GUID] },
  ));
  files.set(LAYER, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000181", type: "SceneLayer", name: "Hud",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }));
  const scene = createDefaultScene();
  scene.settings.grid.showGrid = false;
  scene.actors = [
    ...scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId),
    createActor("box", "Box", { transform: at(-2, 0), components: [createMeshComponent("mesh", "box")] }),
    createActor("sprite", "Sprite", { transform: at(2, 0, [2, 2, 1]), components: [{ id: "sprite", classId: "SpriteComponent", properties: { assetGuid: SPRITE_GUID } }] }),
  ];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }, { dependencies: [SPRITE_GUID] }));
  return files;
}

test("Show Outlines hides selection outlines in 3D, 2D and Scene Layers, and 2D elements outline their bounds", async ({ page }) => {
  test.setTimeout(240_000);
  await openMinimalTestProject(page, await projectFiles(page));
  await openMainScene(page);
  const scene = page.getByTestId("document-workspace-scene");
  const canvas = scene.getByTestId("viewport-canvas");

  // 3D: the Select tool draws no gizmo, so every orange pixel is the box's silhouette outline.
  await scene.getByTestId("gizmo-tool-select").click();
  await scene.getByTestId("tree-row-actor:box").click();
  await expect.poll(async () => (await probe(canvas)).orange, { message: "the 3D outline draws" }).toBeGreaterThan(100);
  await save("3d-mesh-outline-on", canvas);
  await setShowOutlines(page, scene, false);
  await expect.poll(async () => (await probe(canvas)).orange, { message: "Show Outlines off hides it" }).toBeLessThan(5);
  await save("3d-mesh-outline-off", canvas);
  // Selection and the gizmo still work.
  await expect(scene.getByTestId("tree-row-actor:box")).toHaveAttribute("aria-selected", "true");
  await scene.getByTestId("gizmo-tool-translate").click();
  await expect.poll(() => gizmoPixels(canvas), { message: "the Move gizmo draws" }).toBeGreaterThan(50);
  await scene.getByTestId("gizmo-tool-select").click();
  const area = (await canvas.boundingBox())!;
  await page.mouse.click(area.x + area.width - 30, area.y + area.height - 30);
  await expect(scene.getByTestId("tree-row-actor:box")).toHaveAttribute("aria-selected", "false");
  await scene.getByTestId("tree-row-actor:box").click();
  await expect(scene.getByTestId("tree-row-actor:box")).toHaveAttribute("aria-selected", "true");
  await setShowOutlines(page, scene, true);
  await expect.poll(async () => (await probe(canvas)).orange, { message: "Show Outlines on restores it" }).toBeGreaterThan(100);

  // 2D scene: the Layer Camera frame follows Show Outlines.
  await scene.getByTestId("viewport-mode-2d").click();
  await scene.getByTestId("tree-row-actor:sprite").click();
  const middle = { x: area.x + area.width / 2, y: area.y + area.height / 2 };
  await page.mouse.move(middle.x, middle.y);
  for (let step = 0; step < 4; step++) await page.mouse.wheel(0, 400);
  await expect.poll(async () => (await probe(canvas)).yellow, { message: "the Layer Camera frame draws" }).toBeGreaterThan(100);
  await save("2d-layer-camera-frame-on", canvas);
  await setShowOutlines(page, scene, false);
  await expect.poll(async () => (await probe(canvas)).yellow, { message: "Show Outlines off hides the Layer Camera frame" }).toBe(0);
  await save("2d-layer-camera-frame-off", canvas);
  await setShowOutlines(page, scene, true);
  await expect.poll(async () => (await probe(canvas)).yellow).toBeGreaterThan(100);
  await scene.getByTestId("tree-row-actor:sprite").click();
  for (let step = 0; step < 4; step++) await page.mouse.wheel(0, -400);

  // 2D scene: a sprite is outlined by its quad's rectangle, which hugs the sprite's pixels from outside.
  await expect.poll(async () => (await probe(canvas)).orange).toBeGreaterThan(100);
  const sprite = await probe(canvas);
  expect(sprite.inside, "no orange inside the sprite's rectangle").toBe(0);
  for (const side of ["left", "top"] as const) expect(Math.abs(sprite.orangeBox[side] - sprite.greenBox[side])).toBeLessThanOrEqual(3);
  for (const side of ["right", "bottom"] as const) expect(Math.abs(sprite.orangeBox[side] - sprite.greenBox[side])).toBeLessThanOrEqual(3);
  await save("2d-sprite-outline", canvas);
  await setShowOutlines(page, scene, false);
  await expect.poll(async () => (await probe(canvas)).orange).toBeLessThan(5);
  await setShowOutlines(page, scene, true);

  // Scene Layer: a Text in a column's slot shows only its outline, the slot's rectangle, not its letters.
  await openAssetFromBrowser(page, LAYER);
  const layer = page.getByTestId("document-workspace-scene-layer");
  const layerCanvas = layer.getByTestId("viewport-canvas");
  await expect(layer.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 30_000 });
  await layer.getByTestId("tree-row-actor:slotted").click();
  await expect.poll(async () => (await probe(layerCanvas)).orange).toBeGreaterThan(100);
  const slotted = await probe(layerCanvas);
  expect(slotted.inside, "the outline is a rectangle, not around the letters").toBe(0);
  // The slot is as wide as the 300 px column, far wider than the word "Slot".
  expect(slotted.orangeBox.right - slotted.orangeBox.left).toBeGreaterThan(2 * (slotted.inkBox.right - slotted.inkBox.left));
  expect(slotted.orangeBox.left).toBeLessThanOrEqual(slotted.inkBox.left);
  expect(slotted.orangeBox.top).toBeLessThanOrEqual(slotted.inkBox.top);
  expect(slotted.orangeBox.bottom).toBeGreaterThanOrEqual(slotted.inkBox.bottom);
  await save("layer-text-outline-on", layerCanvas);
  expect(slotted.yellow, "the canvas frame draws").toBeGreaterThan(100);
  await setShowOutlines(page, layer, false);
  await expect.poll(async () => (await probe(layerCanvas)).orange, { message: "a slotted element shows nothing orange" }).toBe(0);
  expect((await probe(layerCanvas)).yellow, "Show Outlines off hides the canvas frame").toBe(0);
  await save("layer-text-outline-off", layerCanvas);
  await expect(layer.getByTestId("tree-row-actor:slotted")).toHaveAttribute("aria-selected", "true");

  // A free Text keeps its box's handles with Show Outlines off; turning it on draws its text-box outline again.
  await layer.getByTestId("tree-row-actor:label").click();
  await expect.poll(async () => (await probe(layerCanvas)).orange, { message: "the box handles still draw" }).toBeGreaterThan(100);
  await save("layer-free-text-outline-off", layerCanvas);
  await setShowOutlines(page, layer, true);
  await layer.getByTestId("tree-row-actor:slotted").click();
  await expect.poll(async () => (await probe(layerCanvas)).orange).toBeGreaterThan(100);
  expect((await probe(layerCanvas)).yellow, "the canvas frame is back").toBeGreaterThan(100);
  await layer.getByTestId("tree-row-actor:label").click();
  await layer.getByTestId("viewport-view").click();
  await save("view-island-show-outlines", page.getByTestId("viewport-view-menu"));
  await save("view-island-with-menu", layer);
  await page.keyboard.press("Escape");
});
