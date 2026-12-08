import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, createMeshComponent, createText2DComponent, MAIN_SCENE_FILE,
  type SerializedActor, type SerializedScene,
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

/** Optional folder for the proof screenshots. */
const SHOTS = process.env.HAPTIC_E2E_SHOTS ?? "";
const save = async (name: string, locator: Locator) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(`${SHOTS}/${name}.png`, await locator.screenshot());
};

const LAYER = "assets/Hud.scenelayer.hasset";
const TEXTURE_GUID = "00000000-0000-4000-8000-000000000082";
const SPRITE_GUID = "00000000-0000-4000-8000-000000000083";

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
type Host = { __hapticTest: { openDocumentContent(path: string): unknown } };
type ViewportHost = { __hapticViewportTest: { visualBounds2D(ids: readonly string[]): { minX: number; minY: number; maxX: number; maxY: number } | null } };
const layerActors = (page: Page) => page.evaluate((path) =>
  ((globalThis as unknown as Host).__hapticTest.openDocumentContent(path) as SerializedScene | null)?.actors ?? [], LAYER);
const actorById = async (page: Page, id: string) => (await layerActors(page)).find((actor) => actor.id === id);
/** What an actor draws, layer pixels wide and high. */
const drawn = (page: Page, id: string) => page.evaluate((actorId) => {
  const bounds = (globalThis as unknown as ViewportHost).__hapticViewportTest.visualBounds2D([actorId]);
  return bounds ? [bounds.maxX - bounds.minX, bounds.maxY - bounds.minY] : null;
}, id);
const pixels = async (field: Locator) => Number.parseFloat(await field.inputValue());

/** Scrubs a NumericDragField by its handle, `distance` pixels right in several moves: one gesture. */
async function scrub(page: Page, handle: Locator, distance: number): Promise<void> {
  const box = (await handle.boundingBox())!;
  const y = box.y + box.height / 2, x = box.x + box.width / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 12; step++) await page.mouse.move(x + (distance * step) / 12, y);
  await page.mouse.up();
}

test("a Scene Layer actor's Size shows its drawn pixels and sets its Scale, linked or not, one Undo step per edit", async ({ page }) => {
  test.setTimeout(180_000);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const layerGuid = "00000000-0000-4000-8000-000000000081";
  const layer = createDefaultSceneLayer();
  const at = (x: number, y: number, scale: [number, number, number] = [1, 1, 1]) => ({ position: [x, y, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale });
  const text = createText2DComponent("text");
  layer.actors = [
    createActor("label", "Label", { classId: "SceneLayerActor", transform: at(0, 300),
      components: [{ ...text, properties: { ...text.properties, text: "Score 120", size: 32 } }] }),
    { ...createActor("fit", "Fit", { classId: "SceneLayerActor", transform: at(-500, -300), components: [{ id: "frame", classId: "2DPanelComponent", properties: {} }] }),
      layoutContainer: { sizeToContent: true, paddingLeft: 25, paddingRight: 25, paddingTop: 25, paddingBottom: 25 } } satisfies SerializedActor,
    // A 2D Material keeps its own 2 x 1 size in its slot (a placed panel would be its content).
    createActor("fit-child", "Fit Child", { classId: "SceneLayerActor", parentId: "fit", transform: at(0, 0, [2, 1, 1]),
      components: [{ id: "inner", classId: "2DMaterialComponent", properties: {} }] }),
    createActor("model", "Model", { classId: "SceneLayerActor", transform: at(500, -300), components: [createMeshComponent("mesh", "box")] }),
    // On a layer the Sprite's 32 x 16 px Texture draws at its own pixels (its 16 Pixels Per Unit is for the world): 48 x 16 at this scale.
    createActor("flag", "Flag", { classId: "SceneLayerActor", transform: at(500, 300, [1.5, 1, 1]),
      components: [{ id: "sprite", classId: "SpriteComponent", properties: { assetGuid: SPRITE_GUID } }] }),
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
  files.set(LAYER, await encodeAssetDocument({ guid: layerGuid, type: "SceneLayer", name: "Hud",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }));
  const scene = createDefaultScene();
  scene.actors = scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId);
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }));
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await openAssetFromBrowser(page, LAYER);
  const workspace = page.getByTestId("document-workspace-scene-layer");
  await expect(workspace.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 30_000 });
  const inspector = workspace.getByTestId("scene-details-panel");
  const width = inspector.getByTestId("property-actor-size-w"), height = inspector.getByTestId("property-actor-size-h");
  const undo = page.getByTestId("undo-document");

  // Place a 2D Panel: Size shows the pixels its scale draws it at (a 100 x 100 px panel at scale 1).
  const before = new Set((await layerActors(page)).map((actor) => actor.id));
  await workspace.getByTestId("outliner-add-actor").click();
  await page.getByTestId("place-actors-catalog-search").fill("2D Panel");
  await page.getByTestId("place-actors-item-2d-panel").click();
  await expect.poll(async () => (await layerActors(page)).filter((actor) => !before.has(actor.id)).length).toBe(1);
  const placed = (await layerActors(page)).find((actor) => !before.has(actor.id))!;
  await workspace.getByTestId(`tree-row-actor:${placed.id}`).click();
  await expect(width).toBeVisible();
  await expect(inspector.getByTestId("property-actor-scale-x")).toHaveCount(0);
  const [sx, sy] = placed.transform.scale;
  await expect.poll(() => pixels(width)).toBeCloseTo(Math.abs(sx) * 100, 1);
  expect(await pixels(height)).toBeCloseTo(Math.abs(sy) * 100, 1);
  await expect.poll(() => drawn(page, placed.id)).toEqual([expect.closeTo(Math.abs(sx) * 100, 1), expect.closeTo(Math.abs(sy) * 100, 1)]);
  await save("size-panel-unlocked", inspector);

  // Unlocked: Width sets X scale only, and the panel draws 300 px (scale 3) wide.
  await width.fill("300");
  await width.press("Enter");
  await expect.poll(async () => (await actorById(page, placed.id))?.transform.scale).toEqual([3, sy, placed.transform.scale[2]]);
  await expect.poll(() => drawn(page, placed.id)).toEqual([expect.closeTo(300, 1), expect.closeTo(Math.abs(sy) * 100, 1)]);

  // Locked (the Scale link): one scrub of Height keeps the aspect, and is one Undo step.
  const link = inspector.getByTestId("property-actor-size-link");
  await link.click();
  await expect(link).toHaveAttribute("aria-pressed", "true");
  await save("size-panel-locked", inspector);
  await scrub(page, inspector.getByTestId("property-actor-size-h-scrub"), 80);
  await expect.poll(async () => (await actorById(page, placed.id))!.transform.scale[1]).toBeGreaterThan(sy);
  const scrubbed = (await actorById(page, placed.id))!.transform.scale;
  expect(scrubbed[0] / scrubbed[1]).toBeCloseTo(3 / sy, 6);
  await expect.poll(() => drawn(page, placed.id)).toEqual([expect.closeTo(scrubbed[0] * 100, 1), expect.closeTo(scrubbed[1] * 100, 1)]);
  await expect.poll(() => pixels(width)).toBeCloseTo(scrubbed[0] * 100, 1);
  await undo.click();
  await expect.poll(async () => (await actorById(page, placed.id))?.transform.scale).toEqual([3, sy, placed.transform.scale[2]]);
  await expect.poll(() => pixels(width)).toBeCloseTo(300, 1);

  // A lone 2D Text: Size is its drawn text box, and Width sets its Wrap Width as the box does.
  await workspace.getByTestId("tree-row-actor:label").click();
  await expect(width).toBeVisible();
  await expect.poll(() => pixels(width)).toBeGreaterThan(10);
  await save("size-text", inspector);
  await width.fill("400");
  await width.press("Enter");
  await expect.poll(async () => (await actorById(page, "label"))?.components[0]?.properties.wrapWidth).toBe(400);
  expect((await actorById(page, "label"))!.transform.scale).toEqual([1, 1, 1]);

  // A free Size To Content panel: Size shows what its content sets, disabled, saying why.
  await workspace.getByTestId("tree-row-actor:fit").click();
  await expect(width).toBeDisabled();
  await expect(inspector.getByText("Size To Content sets the size")).toBeVisible();
  // Its 200 x 100 px child (scale 2 x 1) plus 25 px Padding each side: 250 x 150 px.
  await expect.poll(() => pixels(width)).toBeCloseTo(250, 1);
  expect(await pixels(height)).toBeCloseTo(150, 1);
  await save("size-size-to-content", inspector);

  // A Sprite: Size is its Texture's pixels times its scale, as the box draws it.
  await workspace.getByTestId("tree-row-actor:flag").click();
  await expect(inspector.getByTestId("property-actor-scale-x")).toHaveCount(0);
  await expect.poll(() => pixels(width)).toBeCloseTo(48, 1);
  expect(await pixels(height)).toBeCloseTo(16, 1);
  await expect.poll(() => drawn(page, "flag")).toEqual([expect.closeTo(48, 1), expect.closeTo(16, 1)]);
  await save("size-sprite", inspector);
  await width.fill("64");
  await width.press("Enter");
  await expect.poll(async () => (await actorById(page, "flag"))?.transform.scale).toEqual([2, 1, 1]);
  await expect.poll(() => drawn(page, "flag")).toEqual([expect.closeTo(64, 1), expect.closeTo(16, 1)]);

  // 3D geometry keeps its 3D Scale row.
  await workspace.getByTestId("tree-row-actor:model").click();
  await expect(inspector.getByTestId("property-actor-scale-z")).toBeVisible();
  await expect(width).toHaveCount(0);
  await save("size-layer3d-scale", inspector);
});
