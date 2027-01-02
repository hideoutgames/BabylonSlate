import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { FrameList } from "@haptic/core";
import { neverOptimize, tracedAllocations } from "@haptic/test-kit/traced-allocations";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { LAYER_FULL_CHECK_INTERVAL } from "./layer-drawable-meshes";
import { layerCanvas } from "./scene-layer-canvas-fixtures";
import { SceneLayerCompositor } from "./scene-layer-compositor";
import { buildSceneLayerHud, SCENE_LAYER_HUD_CANVAS } from "./scene-layer-hud-fixture";
import { uiControl2DMesh } from "./ui-controls2d-mesh";

// Every object the code names is made, on any version of Node and under coverage alike.
afterAll(neverOptimize());

/** Every object a frame of a HUD like the Feature Test's makes, however briefly it lives. */
describe("what a Scene Layer's frame makes", () => {
  let engine: NullEngine, compositor: SceneLayerCompositor, scene: Scene, meshes: readonly AbstractMesh[], step = 0;

  beforeAll(async () => {
    engine = adaptNullEngineFrameGraph(new NullEngine({ renderWidth: 1280, renderHeight: 720, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 }));
    compositor = new SceneLayerCompositor({ engine });
    ({ scene } = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(SCENE_LAYER_HUD_CANVAS.width, SCENE_LAYER_HUD_CANVAS.height) }));
    const textures = new Map<string, RawTexture>();
    buildSceneLayerHud(scene, {
      texture: (guid) => {
        const texture = textures.get(guid) ?? RawTexture.CreateRGBATexture(new Uint8Array(64 * 64 * 4).fill(255), 64, 64, scene);
        textures.set(guid, texture);
        return texture;
      },
    });
    meshes = scene.meshes;
    await compositor.prepare("hud", () => {});
  });
  afterAll(() => { compositor.dispose(); engine.dispose(); });

  const frame = () => {
    engine.beginFrame();
    try { compositor.beforeWorld(); compositor.render(); } finally { engine.endFrame(); }
  };
  /** Every second Actor moves, as the widgets of a running HUD do. */
  const move = () => {
    for (let index = 0; index < meshes.length; index += 1) {
      const mesh = meshes[index]!;
      if (!mesh.parent && mesh.uniqueId % 2) mesh.position.x += step % 2 ? 1 : -1;
    }
  };
  const fill = () => {
    for (let index = 0; index < meshes.length; index += 1) {
      const control = uiControl2DMesh(meshes[index] as Mesh);
      if (control?.classId === "2DProgressBarComponent") control.update({ classId: control.classId, properties: { ...control.properties, value: step % 2 ? 0.4 : 0.65 } });
    }
  };

  /** Objects but numbers a frame, over whole rounds of the layer's comparison with a full read, and who made them. */
  const objects = (change: () => void, frames = LAYER_FULL_CHECK_INTERVAL) => {
    const run = () => { step += 1; change(); frame(); };
    for (let index = 0; index < LAYER_FULL_CHECK_INTERVAL * 2; index += 1) run();
    // Reading the clock is Node's own.
    const made = [...tracedAllocations(run, frames).objects].filter(([maker]) => maker !== "now (performance)");
    return { count: made.reduce((sum, [, count]) => sum + count, 0), makers: made.sort((a, b) => b[1] - a[1]).map(([maker, count]) => `${count} ${maker}`).join("\n") };
  };

  it.each<[string, () => void, number, number | undefined]>([
    ["in which nothing changes", () => {}, 13, undefined],
    ["in which a bar fills", fill, 46, undefined],
    ["in which every second widget moves", move, 15, 4],
  ])("makes few objects in a frame %s", (_when, change, most, frames) => {
    const { count, makers } = objects(change, frames);
    expect(count, makers).toBeLessThanOrEqual(most);
  }, 60_000);

  it("would show one small object made in each frame and dropped", () => {
    const before = objects(() => {}).count;
    let seen = 0;
    const observer = scene.onBeforeRenderObservable.add(function dropped() { const size = { width: step, height: 2 }; seen += size.height; });
    expect(objects(() => {}).count - before).toBeCloseTo(1, 5);
    expect(seen).toBeGreaterThan(0);
    scene.onBeforeRenderObservable.remove(observer);
  }, 60_000);
});

it("empties a kept list and fills it again in the room it has", () => {
  const list = new FrameList<object>(), items = Array.from({ length: 10 }, () => ({}));
  const turn = () => { list.clear(); for (let index = 0; index < items.length; index += 1) list.push(items[index]!); list.array(); };
  turn();
  expect([...tracedAllocations(turn).objects]).toEqual([]);
});
