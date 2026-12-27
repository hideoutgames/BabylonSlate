import { expect, test, type Locator } from "@playwright/test";
import { createActor, createDefaultScene, createDefaultSceneLayer, MAIN_SCENE_FILE } from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { canLoseReleases } from "./lost-releases";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";

async function colorAt(canvas: Locator, x: number) {
  return canvas.evaluate((node: HTMLCanvasElement, localX) => {
    const copy = document.createElement("canvas");
    copy.width = node.width; copy.height = node.height;
    const context = copy.getContext("2d")!;
    context.drawImage(node, 0, 0);
    const [r, g, b] = context.getImageData(Math.round((0.5 + localX / 3200) * copy.width), Math.round(copy.height / 2), 1, 1).data;
    return r! > 220 && g! < 30 && b! < 30 ? "red" : b! > 220 && r! < 30 && g! < 30 ? "blue" : "other";
  }, x);
}

// Preview Build SceneLayer input is not part of this CI journey.
for (const mode of ["Play"] as const) {
  test(`@ipad SceneLayer joystick touch moves its custom material and resets on cancellation in ${mode}`, async ({ page }, testInfo) => {
    test.setTimeout(120000);
    const loseReleases = await canLoseReleases(page);
    const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
    const layerGuid = "00000000-0000-4000-8000-000000000051";
    const backgroundGuid = "00000000-0000-4000-8000-000000000052";
    const joystickGuid = "00000000-0000-4000-8000-000000000053";
    for (const [guid, name, color] of [[backgroundGuid, "Background", [1, 0, 0]], [joystickGuid, "Joystick", [0, 0, 1]]] as const) {
      const material = createDefaultMaterialDocument(name, "ui");
      material.nodes[0]!.properties.value = [...color];
      files.set(`assets/${name}.material.hasset`, await encodeAssetDocument({ guid, type: "Material", name,
        version: versions.currentVersion("Material"), payload: material as unknown as Record<string, unknown> }));
    }
    const layer = createDefaultSceneLayer();
    // A Custom 3200 x 1800 px canvas: positions and sizes below are its pixels.
    layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
    layer.actors = [createActor("stick", "Stick", { classId: "SceneLayerActor", components: [{ id: "joystick", classId: "2DJoystickComponent",
      properties: { radius: 300, joystickRadius: 100, backgroundMaterialGuid: backgroundGuid, joystickMaterialGuid: joystickGuid } }] })];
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
    await expect.poll(() => colorAt(canvas, 0), { timeout: 30000 }).toBe("blue");
    await expect.poll(() => colorAt(canvas, 250)).toBe("red");
    // Rendering can finish before Play dismisses its loading overlay. CDP touch
    // injection has no actionability checks, so wait until the canvas owns hits.
    await canvas.click({ trial: true });
    const box = (await canvas.boundingBox())!;
    const center = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
    const session = await page.context().newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [center] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...center, x: center.x + box.width / 8 }] });
    await expect.poll(() => colorAt(canvas, 0)).toBe("red");
    await expect.poll(() => colorAt(canvas, 200)).toBe("blue");
    await expect.poll(async () => Number(await page.getByTestId("play-move-x").getAttribute("data-move-x"))).toBeGreaterThan(0.9);
    await canvas.screenshot({ path: testInfo.outputPath("joystick-drag.png") });
    await session.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await expect.poll(() => colorAt(canvas, 0)).toBe("blue");
    await expect.poll(() => colorAt(canvas, 250)).toBe("red");
    await expect.poll(async () => Number(await page.getByTestId("play-move-x").getAttribute("data-move-x"))).toBe(0);
    // A release the page never hears of: the next touch ends the held one, wherever it lands.
    for (const next of [{ x: box.x + box.width * 0.9, y: box.y + box.height * 0.1, id: 2 }, { ...center, id: 2 }]) {
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [center] });
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...center, x: center.x + box.width / 8 }] });
      await expect.poll(async () => Number(await page.getByTestId("play-move-x").getAttribute("data-move-x"))).toBeGreaterThan(0.9);
      await loseReleases(true);
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await loseReleases(false);
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [next] });
      await expect.poll(() => colorAt(canvas, 0)).toBe("blue");
      await expect.poll(async () => Number(await page.getByTestId("play-move-x").getAttribute("data-move-x"))).toBe(0);
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    await session.detach();
    await page.getByTestId("play-overlay-close").click();
  });
}
