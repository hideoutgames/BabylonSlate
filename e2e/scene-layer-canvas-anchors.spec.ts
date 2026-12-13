import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, MAIN_SCENE_FILE, type SerializedActor,
} from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";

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

const LAYER_FILE = "assets/Hud.scenelayer.hasset";
const LAYER_GUID = "00000000-0000-4000-8000-000000000081";
const versions = createDefaultMigrationRegistry();
type Rgb = [number, number, number];
const RED: Rgb = [1, 0, 0], GREEN: Rgb = [0, 1, 0], BLUE: Rgb = [0, 0, 1], YELLOW: Rgb = [1, 1, 0], CYAN: Rgb = [0, 1, 1];
type Anchors = NonNullable<SerializedActor["canvasSlot"]>;
const at = (min: [number, number], max: [number, number] = min): Anchors => ({ anchorMinX: min[0], anchorMinY: min[1], anchorMaxX: max[0], anchorMaxY: max[1] });

/**
 * A solid rectangle of `color` (a 2D Texture with no Texture draws its Tint, a 100 px square at scale 1), `w` × `h` px at
 * `x`, `y` (layer units are design pixels).
 */
const block = (id: string, color: Rgb, x: number, y: number, w: number, h: number, canvasSlot?: Anchors): SerializedActor => ({
  ...createActor(id, id, {
    classId: "SceneLayerActor", transform: { position: [x, y, 0], rotation: [0, 0, 0, 1], scale: [w / 100, h / 100, 1] },
    components: [{ id: `${id}-texture`, classId: "2DTextureComponent", parentId: null, properties: { tint: [...color, 1] } }],
  }),
  ...(canvasSlot ? { canvasSlot } : {}),
});

/**
 * On a Custom 800 × 600 canvas (800 × 600 layer units, Root Center, Fit To Screen): a button 20 px from the
 * bottom-right corner, a label 20 px from the top-left, a top bar 20 px in from each side, an unanchored centre panel, and a flag at the
 * top right that the test anchors with the preset picker.
 */
const ACTORS: SerializedActor[] = [
  block("corner", RED, 320, -250, 120, 60, at([1, 1])),
  block("label", GREEN, -320, 260, 120, 40, at([0, 0])),
  block("bar", BLUE, 0, 190, 760, 40, at([0, 0], [1, 0])),
  block("centre", YELLOW, 0, 0, 200, 200),
  block("flag", CYAN, 320, 260, 120, 40),
];
const COLORS: Record<string, Rgb> = { corner: RED, label: GREEN, bar: BLUE, centre: YELLOW, flag: CYAN };

async function projectFiles(actors: SerializedActor[] = ACTORS) {
  const files = await minimalProjectFiles();
  const layer = createDefaultSceneLayer();
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 800, height: 600 } };
  layer.actors = actors;
  files.set(LAYER_FILE, await encodeAssetDocument({ guid: LAYER_GUID, type: "SceneLayer", name: "Hud",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }));
  const scene = createDefaultScene();
  scene.actors = scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId);
  scene.settings.environmentColor = [0, 0, 0];
  scene.settings.sceneLayers = [{ assetGuid: LAYER_GUID, zOrder: 0, enabled: true }];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }, { dependencies: [LAYER_GUID] }));
  return files;
}

type Bounds = { minX: number; minY: number; maxX: number; maxY: number };
type ViewportHost = typeof globalThis & { __hapticViewportTest: {
  visualBounds2D(actorIds: readonly string[]): Bounds | null;
  actorCanvasFraction(actorId: string): { x: number; y: number } | null;
} };
const bounds = (page: Page, id: string) => page.evaluate((actorId) => (globalThis as ViewportHost).__hapticViewportTest.visualBounds2D([actorId]), id);
const fraction = (page: Page, id: string) => page.evaluate((actorId) => (globalThis as ViewportHost).__hapticViewportTest.actorCanvasFraction(actorId), id);

/** The view an 800 × 600 Fit To Screen canvas shows at `aspect`: the canvas widened or heightened, centred. */
const viewAt = (aspect: number) => aspect >= 800 / 600 ? { width: 600 * aspect, height: 600 } : { width: 800, height: 800 / aspect };
/** An element's edges as fractions of a view (u from the left, v from the top). */
const fractions = (b: Bounds, view: { width: number; height: number }) => ({
  left: b.minX / view.width + 0.5, right: b.maxX / view.width + 0.5, top: 0.5 - b.maxY / view.height, bottom: 0.5 - b.minY / view.height,
});

/** Each colour's bounding box on a canvas, as fractions of its width and height (null where it draws nothing). */
const colourBoxes = (canvas: Locator, colors: Record<string, Rgb>) => canvas.evaluate((node: HTMLCanvasElement, wanted) => {
  const copy = document.createElement("canvas");
  copy.width = node.width; copy.height = node.height;
  const context = copy.getContext("2d")!;
  context.drawImage(node, 0, 0);
  const data = context.getImageData(0, 0, copy.width, copy.height).data;
  const boxes: Record<string, { left: number; right: number; top: number; bottom: number } | null> = {};
  for (const [id, rgb] of Object.entries(wanted)) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let y = 0; y < copy.height; y++) {
      for (let x = 0; x < copy.width; x++) {
        const i = (y * copy.width + x) * 4;
        if ([0, 1, 2].every((c) => rgb[c]! > 0.5 ? data[i + c]! > 180 : data[i + c]! < 70)) {
          minX = Math.min(minX, x); maxX = Math.max(maxX, x + 1); minY = Math.min(minY, y); maxY = Math.max(maxY, y + 1);
        }
      }
    }
    boxes[id] = Number.isFinite(minX) ? { left: minX / copy.width, right: maxX / copy.width, top: minY / copy.height, bottom: maxY / copy.height } : null;
  }
  return boxes;
}, colors);

async function pickPreview(page: Page, preset: "canvas" | "16x9" | "9x16") {
  await page.getByTestId("scene-layer-preview-size").click();
  await page.getByTestId(`scene-layer-preview-size-${preset}`).click();
  // A radio choice keeps the menu open, as the Prefab Frame menu does.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("scene-layer-preview-size-menu")).toBeHidden();
}

test("anchors keep each element's distance from its screen edges in the editor's Preview Size and in Play", async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await openMinimalTestProject(page, await projectFiles());
  await openMainScene(page);
  await openAssetFromBrowser(page, LAYER_FILE);
  const workspace = page.getByTestId("document-workspace-scene-layer");
  await expect(workspace.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 30_000 });
  const viewport = workspace.getByTestId("viewport-canvas");
  const viewportShot = async (name: string) => save(name, await page.screenshot({ clip: (await viewport.boundingBox())! }));

  // The flag takes Top Right from the preset picker; it stays where it is on the canvas.
  await workspace.getByTestId("tree-row-actor:flag").click();
  const canvasGrid = page.getByTestId("actor-canvas-grid");
  await expect(canvasGrid).toBeVisible();
  await canvasGrid.scrollIntoViewIfNeeded();
  await page.getByTestId("property-actor-canvas-anchors-topRight").click();
  await expect(page.getByTestId("property-actor-canvas-anchors-topRight")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await bounds(page, "flag"))?.maxX ?? 0).toBeCloseTo(380, 0);
  save("p5-inspector-canvas-rows", await canvasGrid.screenshot());
  save("p5-preset-picker", await page.getByTestId("property-actor-canvas-anchors").screenshot());

  // Canvas: everything where it was designed, with the selected element's anchor tick at its corner.
  await workspace.getByTestId("tree-row-actor:corner").click();
  await page.waitForTimeout(500);
  await viewportShot("p5-viewport-canvas");
  const designed = await bounds(page, "corner");
  expect(designed!.maxX).toBeCloseTo(380, 0);

  // 16:9 widens the 800 × 600 canvas to 1067 × 600: corner pieces keep their 20 px from the view's edges, the bar spans it.
  await pickPreview(page, "16x9");
  const halfWide = 600 * 16 / 9 / 2;
  await expect.poll(async () => (await bounds(page, "corner"))?.maxX ?? 0, { timeout: 10_000 }).toBeCloseTo(halfWide - 20, 0);
  const wide = {
    corner: (await bounds(page, "corner"))!, label: (await bounds(page, "label"))!, bar: (await bounds(page, "bar"))!,
    centre: (await bounds(page, "centre"))!, flag: (await bounds(page, "flag"))!,
  };
  expect(wide.corner.minY).toBeCloseTo(-280, 0);
  expect(wide.label.minX).toBeCloseTo(-halfWide + 20, 0);
  expect(wide.label.maxY).toBeCloseTo(280, 0);
  expect([wide.bar.minX, wide.bar.maxX]).toEqual([expect.closeTo(-halfWide + 20, 0), expect.closeTo(halfWide - 20, 0)]);
  expect([wide.centre.minX, wide.centre.maxX]).toEqual([expect.closeTo(-100, 0), expect.closeTo(100, 0)]);
  expect(wide.flag.maxX).toBeCloseTo(halfWide - 20, 0);
  await viewportShot("p5-viewport-16x9");

  // 9:16 heightens it to 800 × 1422: the bottom-right button drops to the view's bottom, the top pieces rise to its top.
  await pickPreview(page, "9x16");
  const halfTall = 800 / (800 / 1422) / 2;
  await expect.poll(async () => (await bounds(page, "corner"))?.minY ?? 0, { timeout: 10_000 }).toBeCloseTo(-halfTall + 20, -1);
  const tall = {
    corner: (await bounds(page, "corner"))!, label: (await bounds(page, "label"))!, bar: (await bounds(page, "bar"))!,
    centre: (await bounds(page, "centre"))!, flag: (await bounds(page, "flag"))!,
  };
  expect(tall.corner.maxX).toBeCloseTo(380, 0);
  expect(tall.label.maxY).toBeCloseTo(halfTall - 20, -1);
  expect([tall.bar.minX, tall.bar.maxX]).toEqual([expect.closeTo(-380, 0), expect.closeTo(380, 0)]);
  expect(tall.flag.maxY).toBeCloseTo(halfTall - 20, -1);
  await viewportShot("p5-viewport-9x16");
  await pickPreview(page, "canvas");

  // Play at two window shapes: each element sits where the editor's preview of that shape put it.
  await page.locator('[data-testid="document-tab"][data-document-kind="scene"]').getByTestId("document-tab-select").click();
  await clickPlayAndWaitForOverlay(page);
  const play = page.getByTestId("play-canvas");
  for (const [label, size, editor] of [
    ["16x9", { width: 1600, height: 900 }, wide],
    ["9x16", { width: 720, height: 1280 }, tall],
  ] as const) {
    await page.setViewportSize(size);
    const aspect = async () => play.evaluate((node: HTMLCanvasElement) => node.width / node.height);
    await expect.poll(aspect, { timeout: 15_000 }).toBeCloseTo(size.width / size.height, 1);
    const view = viewAt(await aspect());
    let measured: Awaited<ReturnType<typeof colourBoxes>> = {};
    const matches = () => Object.entries(editor).every(([id, b]) => {
      const box = measured[id], expected = fractions(b, view);
      return !!box && (["left", "right", "top", "bottom"] as const).every((side) => Math.abs(box[side] - expected[side]) < 0.015);
    });
    await expect.poll(async () => { measured = await colourBoxes(play, COLORS); return matches(); }, { timeout: 20_000 }).toBe(true)
      .catch(() => {});
    save(`p5-play-${label}`, await page.screenshot({ clip: (await play.boundingBox())! }));
    for (const [id, b] of Object.entries(editor)) {
      const expected = fractions(b, view);
      for (const side of ["left", "right", "top", "bottom"] as const) {
        expect.soft(measured[id]?.[side] ?? -1, `${id} ${side} at ${label}`).toBeCloseTo(expected[side], 1);
      }
    }
    expect(matches(), JSON.stringify(measured)).toBe(true);
  }
  await page.getByTestId("play-overlay-close").click();
});

test("drags a bottom-right anchored button under a 16:9 Preview Size where it is drawn, and stores where that puts it on the canvas", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  // The corner block is a button, 20 px from the canvas's bottom-right corner: a 2D Button beside its texture (drawing nothing
  // of its own) makes the texture its tap area. Large enough that its centre is clear of the box's edge handles' touch areas.
  const corner = block("corner", RED, 260, -220, 240, 120, at([1, 1]));
  const button = ACTORS.map((actor) => actor.id !== "corner" ? actor : {
    ...corner, components: [...corner.components, { id: "corner-button", classId: "2DButtonComponent", parentId: null, properties: {} }],
  } as SerializedActor);
  await openMinimalTestProject(page, await projectFiles(button));
  await openMainScene(page);
  await openAssetFromBrowser(page, LAYER_FILE);
  const workspace = page.getByTestId("document-workspace-scene-layer");
  await expect(workspace.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 30_000 });
  const viewport = workspace.getByTestId("viewport-canvas");
  await workspace.getByTestId("tree-row-actor:corner").click();
  await pickPreview(page, "16x9");
  const halfWide = 600 * 16 / 9 / 2;
  await expect.poll(async () => (await bounds(page, "corner"))?.maxX ?? 0, { timeout: 10_000 }).toBeCloseTo(halfWide - 20, 0);
  await page.waitForTimeout(500);

  // Design pixels to CSS pixels, from where the corner and the label are drawn (their centres) on the 16:9 view.
  const canvas = (await viewport.boundingBox())!;
  const centre = (b: Bounds) => ({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 });
  const [cornerAt, labelAt] = [centre((await bounds(page, "corner"))!), centre((await bounds(page, "label"))!)];
  const [cornerPx, labelPx] = [(await fraction(page, "corner"))!, (await fraction(page, "label"))!];
  const css = (x: number, y: number) => ({
    x: canvas.x + (cornerPx.x + (labelPx.x - cornerPx.x) * (x - cornerAt.x) / (labelAt.x - cornerAt.x)) * canvas.width,
    y: canvas.y + (cornerPx.y + (labelPx.y - cornerPx.y) * (y - cornerAt.y) / (labelAt.y - cornerAt.y)) * canvas.height,
  });
  const before = (await bounds(page, "corner"))!;
  // Grab it at its centre and drag it 60 px left and 40 px up, in steps; halfway its drawn bounds are halfway there.
  const from = css(cornerAt.x, cornerAt.y), to = css(cornerAt.x - 60, cornerAt.y + 40), half = css(cornerAt.x - 30, cornerAt.y + 20);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(half.x, half.y, { steps: 6 });
  await page.waitForTimeout(300);
  const midway = (await bounds(page, "corner"))!;
  expect(midway.maxX).toBeCloseTo(before.maxX - 30, 0);
  expect(midway.minY).toBeCloseTo(before.minY + 20, 0);
  save("p3-drag-16x9-midway", await page.screenshot({ clip: canvas }));
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(800);
  // Dropped: drawn exactly where the pointer left it, 80 px from the view's right edge and 60 px above its bottom.
  const dropped = (await bounds(page, "corner"))!;
  expect(dropped.maxX).toBeCloseTo(halfWide - 80, 0);
  expect(dropped.minY).toBeCloseTo(-300 + 60, 0);
  save("p3-drag-16x9-dropped", await page.screenshot({ clip: canvas }));

  // On the canvas it keeps that offset from the canvas's bottom-right corner.
  await pickPreview(page, "canvas");
  await expect.poll(async () => (await bounds(page, "corner"))?.maxX ?? 0, { timeout: 10_000 }).toBeCloseTo(400 - 80, 0);
  expect((await bounds(page, "corner"))!.minY).toBeCloseTo(-300 + 60, 0);
  // One gesture is one Undo step: it returns to 20 px from the corner.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await bounds(page, "corner"))?.maxX ?? 0, { timeout: 10_000 }).toBeCloseTo(400 - 20, 0);
});
