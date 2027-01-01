import { expect, test } from "@playwright/test";
import { createActor, createDefaultScene, createDefaultSceneLayer, MAIN_CLASS_FILE, MAIN_SCENE_FILE, type SerializedComponent, type SerializedGraph } from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { placedInstanceRows } from "./class-instance";

test("SceneLayer compiled Tweens fade, tint and move rendered components after one trigger", async ({ page }, testInfo) => {
  test.setTimeout(120000);
  const files = await minimalProjectFiles();
  const versions = createDefaultMigrationRegistry();
  const layerGuid = "00000000-0000-4000-8000-000000000031";
  const materialGuid = "00000000-0000-4000-8000-000000000032";
  const classGuid = "00000000-0000-4000-8000-000000000002";
  const material = createDefaultMaterialDocument("Tween White", "ui");
  material.nodes[0]!.properties.value = [1, 1, 1];
  files.set("assets/TweenWhite.material.hasset", await encodeAssetDocument({
    guid: materialGuid, type: "Material", name: "Tween White", version: versions.currentVersion("Material"), payload: material as unknown as Record<string, unknown>,
  }));
  const components: SerializedComponent[] = [
    { id: "fade-texture", classId: "2DTextureComponent", properties: {},
      transform: { position: [-800, 300, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 1] } },
    { id: "move-material", classId: "2DMaterialComponent", properties: { materialGuid },
      transform: { position: [-800, -300, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 1] } },
  ];
  const actions: Array<[string, string, string, Record<string, unknown>]> = [
    // The fade after it takes its value over at once: it is over long before its Duration.
    ["replaced", "tween.opacity", "2DTextureComponent", { "default:a": 0, "default:b": 1, "default:duration": 1000 }],
    ["fade", "tween.opacity", "2DTextureComponent", { "default:a": 1, "default:b": 0.25 }],
    ["tint", "tween.tint", "2DMaterialComponent", { "default:a": { x: 1, y: 1, z: 1, w: 1 }, "default:b": { x: 1, y: 0, z: 0, w: 1 } }],
    ["move", "tween.componentPosition", "2DMaterialComponent", { "default:a": { x: -800, y: -300, z: 0 }, "default:b": { x: 800, y: -300, z: 0 } }],
  ];
  // One key edge starts every Tween through a Sequence, all at once; an event can be on a graph once.
  // No Tick loop or renderer mutation performs any part of the interpolation.
  const graph: SerializedGraph = {
    members: [], components,
    nodes: [
      { id: "trigger", type: "input.onAnyKeyPressed", data: {}, position: { x: -400, y: 0 } },
      { id: "sequence", type: "flow.sequence", data: { count: actions.length }, position: { x: -200, y: 0 } },
      ...actions.flatMap(([id, type, componentClassId, data], row) => [
        { id: `${id}-target`, type: "component.getNamed", data: { componentClassId, implicitSelf: true }, position: { x: 200, y: row * 220 } },
        { id, type, data: { "default:duration": 1, ...data }, position: { x: 450, y: row * 220 } },
        { id: `${id}-started`, type: "debug.print", data: { "default:value": `Tween ${id} started`, "default:key": `tween-${id}-started`, "default:duration": 30 }, position: { x: 750, y: row * 220 - 110 } },
        { id: `${id}-done`, type: "debug.print", data: { "default:value": `Tween ${id} completed`, "default:key": `tween-${id}`, "default:duration": 30 }, position: { x: 750, y: row * 220 } },
      ]),
    ],
    edges: [
      { id: "trigger-sequence", source: "trigger", sourceHandle: "execOut", target: "sequence", targetHandle: "execIn" },
      ...actions.flatMap(([id], row) => [
        { id: `${id}-start`, source: "sequence", sourceHandle: `then${row}`, target: id, targetHandle: "execIn" },
        { id: `${id}-reference`, source: `${id}-target`, sourceHandle: "out", target: id, targetHandle: "target" },
        { id: `${id}-out`, source: id, sourceHandle: "started", target: `${id}-started`, targetHandle: "execIn" },
        { id: `${id}-completed`, source: id, sourceHandle: "execOut", target: `${id}-done`, targetHandle: "execIn" },
      ]),
    ],
  };
  files.set(MAIN_CLASS_FILE, await encodeAssetDocument({
    guid: classGuid, type: "Class", name: "Main", version: versions.currentVersion("Class"), payload: graph as unknown as Record<string, unknown>,
  }, { parentClass: "SceneLayerActor", dependencies: [materialGuid] }));
  const layer = createDefaultSceneLayer();
  // A Custom 3200 x 1800 px canvas: positions and sizes below are its pixels.
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
  layer.actors = [createActor("tween-hud", "Tween HUD", { classId: "main", components: placedInstanceRows(components) })];
  files.set("assets/TweenHud.scenelayer.hasset", await encodeAssetDocument({
    guid: layerGuid, type: "SceneLayer", name: "Tween HUD", version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown>,
  }, { dependencies: [classGuid, materialGuid] }));
  const scene = createDefaultScene();
  scene.actors = scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId);
  scene.settings.environmentColor = [0, 0, 0];
  scene.settings.sceneLayers = [{ assetGuid: layerGuid, zOrder: 0, enabled: true }];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main", version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown>,
  }, { dependencies: [layerGuid] }));
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await clickPlayAndWaitForOverlay(page);
  const canvas = page.getByTestId("play-canvas");
  const readPixels = () => canvas.evaluate((node: HTMLCanvasElement) => {
    const copy = document.createElement("canvas");
    copy.width = node.width; copy.height = node.height;
    const context = copy.getContext("2d")!;
    context.drawImage(node, 0, 0);
    const sample = (u: number, v: number) => {
      const pixels = context.getImageData(Math.floor(u * copy.width) - 3, Math.floor(v * copy.height) - 3, 6, 6).data;
      const rgb = [0, 0, 0];
      for (let i = 0; i < pixels.length; i += 4) for (let c = 0; c < 3; c++) rgb[c]! += pixels[i + c]! / 36;
      return rgb;
    };
    const fade = sample(.25, 1 / 3), start = sample(.25, 2 / 3), end = sample(.75, 2 / 3);
    return {
      initial: fade.every((c) => c > 240) && start.every((c) => c > 240) && end.every((c) => c < 20),
      // The fade must leave a visibly dim gray texture rather than full white or vanished black.
      finished: fade.every((c) => c > 30 && c < 180) && Math.max(...fade) - Math.min(...fade) < 5 &&
        start.every((c) => c < 20) && end[0]! > 220 && end[1]! < 20 && end[2]! < 20,
    };
  });
  await expect.poll(async () => (await readPixels()).initial, { timeout: 30000 }).toBe(true);
  // Focus without a mouse-button edge: Any Key Pressed includes mouse buttons.
  await canvas.focus();
  await expect(canvas).toBeFocused();
  await page.keyboard.press("KeyT");
  for (const [id] of actions) for (const what of ["started", "completed"]) await expect(page.getByTestId("print-overlay")).toContainText(`Tween ${id} ${what}`, { timeout: 30000 });
  await expect.poll(async () => (await readPixels()).finished, { timeout: 30000 }).toBe(true);
  const tick = () => page.evaluate(() => (globalThis as unknown as { __hapticPlayTest: { tickIndex(): number } }).__hapticPlayTest.tickIndex());
  const completedAt = await tick();
  await expect.poll(tick, { timeout: 30000 }).toBeGreaterThan(completedAt + 90);
  await expect.poll(async () => (await readPixels()).finished, { timeout: 10000 }).toBe(true);
  await canvas.screenshot({ path: testInfo.outputPath("tween-rendered-endpoints.png") });
  await page.getByTestId("play-overlay-close").click();
});
