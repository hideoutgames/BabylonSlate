import { expect, test, type Locator } from "@playwright/test";
import { createActor, createDefaultScene, createDefaultSceneLayer, createRichText2DComponent, MAIN_SCENE_FILE } from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";

async function colorAt(canvas: Locator, x: number, y: number) {
  return canvas.evaluate((node: HTMLCanvasElement, point) => {
    const copy = document.createElement("canvas");
    copy.width = node.width; copy.height = node.height;
    const context = copy.getContext("2d")!;
    context.drawImage(node, 0, 0);
    const [r, g, b] = context.getImageData(Math.round((0.5 + point.x / 3200) * copy.width), Math.round((0.5 - point.y / 1800) * copy.height), 1, 1).data;
    return r! > 220 && g! < 30 && b! < 30 ? "red" : b! > 220 && r! < 30 && g! < 30 ? "blue" : "other";
  }, { x, y });
}

// Preview Build SceneLayer input is not part of this CI journey.
for (const mode of ["Play"] as const) {
  test(`SceneLayer controls retain authored materials and edited values in ${mode}`, async ({ page }) => {
    test.setTimeout(120000);
    const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
    const layerGuid = "00000000-0000-4000-8000-000000000061";
    const redGuid = "00000000-0000-4000-8000-000000000062";
    const blueGuid = "00000000-0000-4000-8000-000000000063";
    for (const [guid, name, color] of [[redGuid, "Control Red", [1, 0, 0]], [blueGuid, "Control Blue", [0, 0, 1]]] as const) {
      const material = createDefaultMaterialDocument(name, "ui");
      material.nodes[0]!.properties.value = [...color];
      files.set(`assets/${name}.material.hasset`, await encodeAssetDocument({ guid, type: "Material", name,
        version: versions.currentVersion("Material"), payload: material as unknown as Record<string, unknown> }));
    }
    const layer = createDefaultSceneLayer();
    // A Custom 3200 x 1800 px canvas: positions and sizes below are its pixels.
    layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
    layer.actors = [
      createActor("slider", "Slider", { classId: "SceneLayerActor", transform: { position: [0, 300, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [{
        id: "slider-control", classId: "2DSliderComponent", properties: { width: 800, height: 100, value: 0.5,
          backgroundMaterialGuid: redGuid, trackMaterialGuid: redGuid, fillMaterialGuid: redGuid, thumbMaterialGuid: blueGuid },
      }] }),
      createActor("checkbox", "Checkbox", { classId: "SceneLayerActor", components: [{
        id: "checkbox-control", classId: "2DCheckboxComponent", properties: { width: 100, height: 100, checked: false,
          backgroundMaterialGuid: redGuid, indicatorMaterialGuid: blueGuid },
      }] }),
      createActor("text-input", "Text Input", { classId: "SceneLayerActor", transform: { position: [0, -300, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [{
        id: "text-control", classId: "2DTextInputComponent", properties: { width: 800, height: 100, text: "Initial", maxLength: 12 },
      }] }),
    ];
    files.set("assets/Controls.scenelayer.hasset", await encodeAssetDocument({ guid: layerGuid, type: "SceneLayer", name: "Controls",
      version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }));
    const scene = createDefaultScene();
    scene.actors = scene.actors.filter(actor => actor.id === scene.settings.defaultCameraActorId);
    scene.settings.environmentColor = [0, 0, 0];
    scene.settings.sceneLayers = [{ assetGuid: layerGuid, zOrder: 0, enabled: true }];
    files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
      version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }));
    await openMinimalTestProject(page, files);
    await openMainScene(page);
    await clickPlayAndWaitForOverlay(page);
    const canvas = page.getByTestId("play-canvas");
    await expect.poll(() => colorAt(canvas, 0, 300), { timeout: 30000 }).toBe("blue");
    await expect.poll(() => colorAt(canvas, 200, 300)).toBe("red");
    // With controls to focus, Tab steps through them in order and opens the text field's editor.
    const nativeInput = page.getByTestId("scene-layer-native-input");
    await canvas.focus();
    for (let step = 0; step < 3; step++) await page.keyboard.press("Tab");
    await expect(nativeInput).toHaveValue("Initial");
    await nativeInput.press("Escape");
    await expect(nativeInput).toHaveCount(0);
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.5625, box.y + box.height / 3);
    await page.mouse.up();
    await expect.poll(() => colorAt(canvas, 200, 300)).toBe("blue");
    await expect.poll(() => colorAt(canvas, 0, 300)).toBe("red");
    await expect.poll(() => colorAt(canvas, 0, 0)).toBe("red");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => colorAt(canvas, 0, 0)).toBe("blue");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => colorAt(canvas, 0, 0)).toBe("red");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 2 / 3);
    await expect(nativeInput).toHaveValue("Initial");
    await nativeInput.fill("Edited Text", { force: true });
    // A press inside the field being edited moves the caret in the same native editor.
    await nativeInput.evaluate((node: HTMLInputElement) => { node.dataset.kept = "true"; });
    await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 2 / 3);
    await expect(nativeInput).toHaveAttribute("data-kept", "true");
    await expect(nativeInput).toBeFocused();
    expect(await nativeInput.evaluate((node: HTMLInputElement) => node.selectionStart)).toBe(0);
    await nativeInput.press("Enter");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 2 / 3);
    await expect(nativeInput).toHaveValue("Edited Text");
    await page.getByTestId("play-overlay-close").click();
  });
}

test("a 2D Rich Text's Text opens in a Text Editor tab that completes tags at the cursor and commits to the component", async ({ page }) => {
  test.setTimeout(120000);
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const rich = createRichText2DComponent("rich");
  const layer = createDefaultSceneLayer();
  layer.actors = [createActor("label", "Label", { classId: "SceneLayerActor", components: [{ ...rich, properties: { ...rich.properties, text: "Hello " } }] })];
  files.set("assets/Labels.scenelayer.hasset", await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000071", type: "SceneLayer", name: "Labels",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }));
  await openMinimalTestProject(page, files);
  await openAssetFromBrowser(page, "assets/Labels.scenelayer.hasset");
  const workspace = page.getByTestId("document-workspace-scene-layer");
  await expect(workspace.getByTestId("viewport-panel")).toHaveAttribute("data-scene-ready", "true", { timeout: 30_000 });
  await workspace.getByTestId("tree-row-actor:label").click();
  const field = page.getByTestId("text2d-text-rich-editor");
  await expect(field).toHaveValue("Hello ");

  await page.getByTestId("text2d-text-rich-open-tab").click();
  const source = page.getByTestId("document-workspace-text-editor").getByTestId("text-editor-workspace-editor").locator(".cm-content");
  await expect(source).toBeFocused();
  await page.keyboard.press("ControlOrMeta+End");
  // Running text opens no list; an open tag does, narrowed by its name.
  await page.keyboard.type("[co");
  const list = page.locator(".cm-tooltip-autocomplete");
  await expect(list).toContainText("Color");
  // Accept ignores keys within its interaction delay (75 ms) of the list opening.
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");
  await expect(source).toHaveText("Hello [color=][/color]");
  // The caret is at the value, where the colours are offered.
  await page.keyboard.type("re");
  await expect(list).toContainText("red");
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Hi");
  await expect(source).toHaveText("Hello [color=red]Hi[/color]");

  // Leaving the tab commits the text to the component.
  await page.locator('[data-testid="document-tab"][data-document-kind="scene-layer"]').getByTestId("document-tab-select").click();
  await expect(field).toHaveValue("Hello [color=red]Hi[/color]");
});
