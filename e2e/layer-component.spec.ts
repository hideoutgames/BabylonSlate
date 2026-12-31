import { expect, test, type Locator, type Page } from "@playwright/test";
import { createActor, createDefaultScene, createDefaultSceneLayer, MAIN_SCENE_FILE } from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";

/** The Play canvas's colour at a fraction of its size: red, blue or neither. */
async function colorAt(canvas: Locator, fx: number, fy: number) {
  return canvas.evaluate((node: HTMLCanvasElement, point) => {
    const copy = document.createElement("canvas");
    copy.width = node.width; copy.height = node.height;
    const context = copy.getContext("2d")!;
    context.drawImage(node, 0, 0);
    const [r, g, b] = context.getImageData(Math.round(point.fx * copy.width), Math.round(point.fy * copy.height), 1, 1).data;
    return r! > 200 && g! < 40 && b! < 40 ? "red" : b! > 200 && r! < 40 && g! < 40 ? "blue" : "other";
  }, { fx, fy });
}

/**
 * Plays a scene with one Layer Component in front of the camera, whose Scene Layer asset is one Checkbox (red, blue when
 * checked) over its whole canvas; `properties` adds to the component's and `checkbox` to the Checkbox's.
 */
async function playSign(page: Page, properties: Record<string, unknown>, checkbox: Record<string, unknown> = {}) {
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const layerGuid = "00000000-0000-4000-8000-000000000071";
  const redGuid = "00000000-0000-4000-8000-000000000072";
  const blueGuid = "00000000-0000-4000-8000-000000000073";
  for (const [guid, name, color] of [[redGuid, "Layer Red", [1, 0, 0]], [blueGuid, "Layer Blue", [0, 0, 1]]] as const) {
    const material = createDefaultMaterialDocument(name, "ui");
    material.nodes[0]!.properties.value = [...color];
    files.set(`assets/${name}.material.hasset`, await encodeAssetDocument({ guid, type: "Material", name,
      version: versions.currentVersion("Material"), payload: material as unknown as Record<string, unknown> }));
  }
  const layer = createDefaultSceneLayer();
  layer.actors = [createActor("checkbox", "Checkbox", { classId: "SceneLayerActor", components: [{
    id: "checkbox-control", classId: "2DCheckboxComponent", properties: { width: 400, height: 400, checked: false,
      backgroundMaterialGuid: redGuid, indicatorMaterialGuid: blueGuid, ...checkbox },
  }] })];
  files.set("assets/Panel.scenelayer.hasset", await encodeAssetDocument({ guid: layerGuid, type: "SceneLayer", name: "Panel",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }));
  const scene = createDefaultScene();
  const cameraId = scene.settings.defaultCameraActorId;
  scene.actors = scene.actors.filter((actor) => actor.id === cameraId).map((actor) => ({
    ...actor, transform: { position: [0, 0, -500], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  }));
  scene.settings.environmentColor = [0, 0, 0];
  // Draw Size 400 × 400 px: the 400 × 400 px Checkbox fills the canvas (at 1 Pixel per Unit the World panel is 400 units, 4 m, across).
  scene.actors.push(createActor("sign", "Sign", { components: [{
    id: "sign-layer", classId: "LayerComponent", properties: { layerAssetGuid: layerGuid, drawSize: [400, 400], pixelsPerUnit: 1, ...properties },
  }] }));
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }));
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await clickPlayAndWaitForOverlay(page);
  return page.getByTestId("play-canvas");
}

// A click on the Checkbox toggles it through the component, in the world and on screen.
for (const space of ["world", "screen"] as const) {
  test(`Layer Component shows a Scene Layer ${space === "world" ? "on a World panel" : "on screen"} and passes clicks to its controls`, async ({ page }) => {
    test.setTimeout(120000);
    const canvas = await playSign(page, { space });
    await expect.poll(() => colorAt(canvas, 0.5, 0.5), { timeout: 30000 }).toBe("red");
    // Nothing but the cleared world beside it.
    await expect.poll(() => colorAt(canvas, 0.05, 0.5)).toBe("other");
    const box = (await canvas.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => colorAt(canvas, 0.5, 0.5)).toBe("blue");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => colorAt(canvas, 0.5, 0.5)).toBe("red");
  });
}

test("a Masked World panel keeps the colour of see-through elements it shows as solid", async ({ page }) => {
  test.setTimeout(120000);
  const canvas = await playSign(page, { space: "world", blendMode: "masked" }, { opacity: 0.6 });
  await expect.poll(() => colorAt(canvas, 0.5, 0.5), { timeout: 30000 }).toBe("red");
});
