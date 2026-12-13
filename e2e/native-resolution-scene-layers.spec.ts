import { expect, test } from "@playwright/test";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, createMeshComponent, MAIN_SCENE_FILE, normalizeRenderProjectSettings, PROJECT_FILE,
  type ProjectDocument, type SerializedActor,
} from "../packages/core/src/index.ts";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const LAYER_GUID = "00000000-0000-4000-8000-000000000091";
const DESIGN = { width: 80, height: 45 };
const versions = createDefaultMigrationRegistry();

/** A white square tilted 30 degrees, 16 design pixels wide, right of the layer's centre (layer units are design pixels). */
function tiltedSquare(): SerializedActor {
  const half = Math.PI / 12;
  return createActor("tilted", "Tilted", {
    classId: "SceneLayerActor",
    transform: { position: [22, 0, 0], rotation: [0, 0, Math.sin(half), Math.cos(half)], scale: [0.16, 0.16, 1] },
    components: [{ id: "tilted-texture", classId: "2DTextureComponent", parentId: null, properties: { tint: [1, 1, 1, 1] } }],
  });
}

async function projectFiles() {
  const files = await minimalProjectFiles();
  const project = JSON.parse(new TextDecoder().decode(files.get(PROJECT_FILE)!)) as ProjectDocument;
  project.settings.render = normalizeRenderProjectSettings({
    ...project.settings.render, customResolution: true, ...DESIGN, blackBars: true, upscaling: "pixelated", nativeResolutionSceneLayers: true,
  });
  files.set(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(project)));
  const layer = createDefaultSceneLayer();
  layer.actors = [tiltedSquare()];
  files.set("assets/Hud.scenelayer.hasset", await encodeAssetDocument({ guid: LAYER_GUID, type: "SceneLayer", name: "Hud",
    version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }));
  const scene = createDefaultScene();
  scene.actors = scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId ||
    actor.components.some((component) => component.classId === "LightComponent"));
  scene.settings.environmentColor = [0, 0, 0];
  scene.settings.environmentSource = "none";
  scene.settings.grid.showGrid = false;
  // A sphere left of the view's centre: its curved edge steps across world pixels.
  scene.actors.push(createActor("ball", "Ball", {
    transform: { position: [-500, 0, 0], rotation: [0, 0, 0, 1], scale: [2.5, 2.5, 2.5] },
    components: [createMeshComponent("ball-mesh", "sphere")],
  }));
  scene.settings.sceneLayers = [{ assetGuid: LAYER_GUID, zOrder: 0, enabled: true }];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({ guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown> }, { dependencies: [LAYER_GUID] }));
  return files;
}

type Evidence = {
  width: number; height: number; cssWidth: number; cssHeight: number; ratio: number;
  /** Device pixels per design pixel. */
  multiple: number;
  /** In the world's region (left 40 %): multiple-sized blocks that are not one colour, and the colours seen. */
  worldMixedBlocks: number; worldColours: number;
  /** In the layer's region (right 40 %): blocks that are not one colour, and lit pixels. */
  layerMixedBlocks: number; layerLit: number;
};

test("Native Resolution Scene Layers: a device-pixel backbuffer, the world in whole-multiple blocks and layers drawn finer", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await openMinimalTestProject(page, await projectFiles());
  await openMainScene(page);
  await clickPlayAndWaitForOverlay(page);
  const canvas = page.getByTestId("play-canvas");
  const read = () => canvas.evaluate((node: HTMLCanvasElement, design: { width: number; height: number }): Evidence => {
    const copy = document.createElement("canvas");
    copy.width = node.width; copy.height = node.height;
    const context = copy.getContext("2d")!;
    context.drawImage(node, 0, 0);
    const data = context.getImageData(0, 0, copy.width, copy.height).data;
    const multiple = Math.round(node.width / design.width);
    const at = (x: number, y: number) => {
      const i = (y * copy.width + x) * 4;
      return (data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!;
    };
    /** Blocks of `multiple` x `multiple` pixels on the backbuffer's grid between `from` and `to` (fractions of its width). */
    const blocks = (from: number, to: number) => {
      let mixed = 0, lit = 0;
      const colours = new Set<number>();
      const columns = Math.floor(design.width * from), end = Math.floor(design.width * to);
      for (let by = 0; by < design.height; by++) {
        for (let bx = columns; bx < end; bx++) {
          const first = at(bx * multiple, by * multiple);
          let uniform = true;
          for (let y = 0; y < multiple; y++) {
            for (let x = 0; x < multiple; x++) {
              const value = at(bx * multiple + x, by * multiple + y);
              colours.add(value);
              if (value !== 0) lit++;
              if (value !== first) uniform = false;
            }
          }
          if (!uniform) mixed++;
        }
      }
      return { mixed, lit, colours: colours.size };
    };
    const world = blocks(0, 0.4);
    const layer = blocks(0.6, 1);
    return {
      width: node.width, height: node.height, cssWidth: node.getBoundingClientRect().width, cssHeight: node.getBoundingClientRect().height,
      ratio: window.devicePixelRatio, multiple,
      worldMixedBlocks: world.mixed, worldColours: world.colours, layerMixedBlocks: layer.mixed, layerLit: layer.lit,
    };
  }, DESIGN);
  // Wait until both the world's sphere and the layer's square have drawn.
  await expect.poll(async () => { const e = await read(); return e.worldColours > 1 && e.layerLit > 0; }, { timeout: 30_000 }).toBe(true);
  const evidence = await read();
  await canvas.screenshot({ path: testInfo.outputPath("native-resolution-scene-layers.png") });
  // The backbuffer is the design size at a whole multiple, in device pixels: the canvas's CSS size covers it one to one.
  expect(evidence.multiple).toBeGreaterThan(1);
  expect([evidence.width, evidence.height]).toEqual([DESIGN.width * evidence.multiple, DESIGN.height * evidence.multiple]);
  expect(evidence.cssWidth * evidence.ratio).toBeCloseTo(evidence.width, 0);
  expect(evidence.cssHeight * evidence.ratio).toBeCloseTo(evidence.height, 0);
  // The world is enlarged nearest-neighbour: every multiple x multiple block is one colour, as CSS pixelated showed it.
  expect(evidence.worldMixedBlocks).toBe(0);
  // The layer draws at device pixels: its tilted edge cuts through blocks.
  expect(evidence.layerMixedBlocks).toBeGreaterThan(0);
  await page.getByTestId("play-overlay-close").click();
});
