import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, createText2DComponent, MAIN_SCENE_FILE,
  type SerializedComponent,
} from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });
// Scene Layer tabs draw at device pixels.
test.use({ deviceScaleFactor: 2 });

/** Optional folder for the proof screenshots. */
const SHOTS = process.env.HAPTIC_E2E_SHOTS ?? "";

type ViewportTest = { __hapticViewportTest: { actorCanvasFraction: (id: string) => { x: number; y: number } | null } };

const layerWorkspace = (page: Page) => page.getByTestId("document-workspace-scene-layer");
const layerCanvas = (page: Page) => layerWorkspace(page).getByTestId("viewport-canvas");

/** The Scene Layer viewport is the last one mounted, so the test host reads it. */
const fraction = (page: Page, id: string) =>
  page.evaluate((actorId) => (globalThis as unknown as ViewportTest).__hapticViewportTest.actorCanvasFraction(actorId), id);

async function selectTab(page: Page, kind: "scene" | "scene-layer") {
  const select = page.locator(`[data-testid="document-tab"][data-document-kind="${kind}"]`).getByTestId("document-tab-select");
  if (await select.count() > 0) await select.click();
  const workspace = page.getByTestId(`document-workspace-${kind}`);
  await expect(workspace).toBeVisible();
  await expect(workspace.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 30_000 });
  // The Loading Scene dialog is drawn a moment longer while it fades; the first screenshot is the reference.
  await expect(page.getByTestId("scene-loading-dialog")).toHaveCount(0);
}

async function shot(page: Page, name: string) {
  const buffer = await page.screenshot({ clip: (await layerCanvas(page).boundingBox())! });
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    writeFileSync(`${SHOTS}/${name}.png`, buffer);
  }
  return buffer.toString("base64");
}

/** The share of pixels whose colour differs by more than 24 in any channel. */
const changedShare = (page: Page, a: string, b: string) => page.evaluate(async ([left, right]) => {
  const pixels = async (data: string) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height).data;
  };
  const [x, y] = await Promise.all([pixels(left!), pixels(right!)]);
  if (x.length !== y.length) return 1;
  let changed = 0;
  for (let i = 0; i < x.length; i += 4)
    if ([0, 1, 2].some((c) => Math.abs(x[i + c]! - y[i + c]!) > 24)) changed += 1;
  return changed / (x.length / 4);
}, [a, b] as const);

test("a Scene Layer tab keeps its framing when Play stops behind it, and a click selects each of its elements", async ({ page }) => {
  test.setTimeout(240_000);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const layerGuid = "00000000-0000-4000-8000-000000000061";
  const redGuid = "00000000-0000-4000-8000-000000000062";
  const material = createDefaultMaterialDocument("Red", "ui");
  material.nodes[0]!.properties.value = [1, 0, 0];
  files.set("assets/Red.material.hasset", await encodeAssetDocument({ guid: redGuid, type: "Material", name: "Red",
    version: versions.currentVersion("Material"), payload: material as unknown as Record<string, unknown> }));
  const actor = (id: string, x: number, y: number, components: SerializedComponent[], scale: [number, number, number] = [1, 1, 1]) =>
    createActor(id, id, { classId: "SceneLayerActor", transform: { position: [x, y, 0], rotation: [0, 0, 0, 1], scale }, components });
  const layer = createDefaultSceneLayer();
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
  layer.actors = [
    actor("panel", -600, 300, [{ id: "m", classId: "2DMaterialComponent", properties: { materialGuid: redGuid } }], [3, 3, 1]),
    actor("text", 0, 300, [createText2DComponent("t")]),
    // A UI control part, a 2D Panel and the 2D Material above draw a User Interface Material, which the selection
    // outline cannot follow: it outlines their rectangle instead of failing the frame.
    actor("slider", 600, 300, [{ id: "s", classId: "2DSliderComponent", properties: { trackMaterialGuid: redGuid } }]),
    actor("uipanel", -800, 0, [{ id: "p", classId: "2DPanelComponent", properties: { source: "material", materialGuid: redGuid } }], [2, 1, 1]),
    actor("column", 0, 0, [{ id: "v", classId: "2DVerticalBoxComponent", properties: { width: 200, height: 200 } }]),
    // Without Materials its background is faint (alpha 0.35) and its thumb unpickable: the GPU id pass sees nothing.
    actor("stick", -400, -300, [{ id: "j", classId: "2DJoystickComponent", properties: { radius: 150 } }]),
    actor("painter", 0, -300, [{ id: "p", classId: "2DPainterComponent", properties: { width: 300, height: 200 } }]),
    actor("faded", 600, -300, [{ id: "m", classId: "2DMaterialComponent", properties: { materialGuid: redGuid, opacity: 0.2 } }], [2, 2, 1]),
  ];
  files.set("assets/Hud.scenelayer.hasset", await encodeAssetDocument({ guid: layerGuid, type: "SceneLayer", name: "Hud",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }, { dependencies: [redGuid] }));
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: createDefaultScene() as unknown as Record<string, unknown> }));
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await openAssetFromBrowser(page, "assets/Hud.scenelayer.hasset");
  await selectTab(page, "scene-layer");
  await expect.poll(() => fraction(page, "faded"), { timeout: 30_000 }).not.toBeNull();
  const framed = { stick: await fraction(page, "stick"), faded: await fraction(page, "faded") };
  const before = await shot(page, "viewport-refocus-after-fix-before");

  // Stopping Play resizes every mounted viewport, the hidden Scene Layer tab's included.
  await selectTab(page, "scene");
  await clickPlayAndWaitForOverlay(page);
  await page.getByTestId("play-overlay-close").click();
  await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 30_000 });
  await selectTab(page, "scene-layer");
  for (const id of ["stick", "faded"] as const) {
    const now = (await fraction(page, id))!;
    expect(now.x, `${id} x`).toBeCloseTo(framed[id]!.x, 3);
    expect(now.y, `${id} y`).toBeCloseTo(framed[id]!.y, 3);
  }
  await expect.poll(async () => changedShare(page, before, await shot(page, "viewport-refocus-after-fix-after-play-stop")), { timeout: 10_000 })
    .toBeLessThan(0.01);

  const canvas = (await layerCanvas(page).boundingBox())!;
  const outliner = layerWorkspace(page);
  /** Click the actor and see it selected, and the viewport draw its selection: a dead render loop shows no change. */
  const select = async (id: string) => {
    const before = await shot(page, "select-before");
    const at = (await fraction(page, id))!;
    await page.mouse.click(canvas.x + at.x * canvas.width, canvas.y + at.y * canvas.height);
    await expect(outliner.getByTestId(`tree-row-actor:${id}`), `${id} is selected by a click`).toHaveAttribute("aria-selected", "true");
    await expect.poll(async () => changedShare(page, before, await shot(page, "select-after")), { message: `the viewport draws ${id}'s selection` })
      .toBeGreaterThan(0.0005);
  };
  for (const id of ["stick", "painter", "faded", "text", "column", "slider", "panel", "uipanel"]) {
    await select(id);
    if (id === "stick") await shot(page, "joystick-selected");
  }
  // With a User Interface Material visual selected, a tab round trip leaves a viewport that still draws.
  await selectTab(page, "scene");
  await selectTab(page, "scene-layer");
  await select("stick");
  await select("uipanel");
});

test("the global Joystick setting follows Engine Settings and the toolbar, and Disable Joystick in 2D Views hides it in a Scene Layer tab", async ({ page }) => {
  test.setTimeout(120_000);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  files.set("assets/Hud.scenelayer.hasset", await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000071", type: "SceneLayer",
    name: "Hud", version: versions.currentVersion("SceneLayer"), payload: createDefaultSceneLayer() as unknown as Record<string, unknown> }));
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: createDefaultScene() as unknown as Record<string, unknown> }));
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await openAssetFromBrowser(page, "assets/Hud.scenelayer.hasset");
  const stick = (kind: "scene" | "scene-layer") => page.getByTestId(`document-workspace-${kind}`).getByTestId("viewport-joystick");
  const save = async (name: string, target: Locator) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    writeFileSync(`${SHOTS}/${name}.png`, await page.screenshot({ clip: (await target.boundingBox())! }));
  };

  await selectTab(page, "scene-layer");
  await expect(stick("scene-layer")).toHaveCount(0);
  await save("joystick-2d-hidden", page.getByTestId("document-workspace-scene-layer").getByTestId("viewport-panel"));
  await selectTab(page, "scene");
  await expect(stick("scene")).toBeVisible();
  await save("joystick-3d-shown", page.getByTestId("document-workspace-scene").getByTestId("viewport-panel"));

  const openViewportSettings = async () => {
    await page.getByTestId("settings-menu").click();
    await page.getByTestId("engine-settings").click();
    await page.getByTestId("engine-settings-modal-category-viewport").click();
  };
  const closeSettings = async () => {
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("engine-settings-modal")).toHaveCount(0);
  };
  const joystick = page.getByRole("switch", { name: "Joystick", exact: true });
  const in2D = page.getByRole("switch", { name: "Disable Joystick in 2D Views", exact: true });

  // Joystick off in Engine Settings: no stick in the 3D Scene either.
  await openViewportSettings();
  await expect(joystick).toHaveAttribute("aria-checked", "true");
  await expect(in2D).toHaveAttribute("aria-checked", "true");
  await in2D.scrollIntoViewIfNeeded();
  await save("joystick-setting-row", page.getByTestId("engine-settings-modal"));
  await joystick.click();
  await expect(joystick).toHaveAttribute("aria-checked", "false");
  await closeSettings();
  await expect(stick("scene")).toHaveCount(0);

  // On again from the Scene toolbar's Viewport Settings menu: the stick and the Engine Settings row follow.
  const scene = page.getByTestId("document-workspace-scene");
  await scene.getByTestId("viewport-settings").click();
  const toggle = page.getByTestId("gizmo-joystick-toggle");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await save("joystick-toolbar-menu", scene.getByTestId("viewport-panel"));
  await page.keyboard.press("Escape");
  await expect(stick("scene")).toBeVisible();
  await openViewportSettings();
  await expect(joystick).toHaveAttribute("aria-checked", "true");

  // Disable Joystick in 2D Views off: the Scene Layer tab shows the stick.
  await in2D.click();
  await expect(in2D).toHaveAttribute("aria-checked", "false");
  await closeSettings();
  await selectTab(page, "scene-layer");
  await expect(stick("scene-layer")).toBeVisible();
});
