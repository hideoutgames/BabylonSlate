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
import { applyOverlayVisualStyle } from "./overlay-visual-style";
import { SceneLayerCompositor } from "./scene-layer-compositor";
import { buildSceneLayerHud, SCENE_LAYER_HUD_CANVAS } from "./scene-layer-hud-fixture";
import { uiControl2DMesh } from "./ui-controls2d-mesh";

// Every object the code names is made, on any version of Node and under coverage alike.
afterAll(neverOptimize());

const FADED = { opacity: 0.4, tint: [1, 1, 1, 1] }, TINTED = { opacity: 0.9, tint: [0.2, 0.6, 1, 0.8] };

/** Every object a frame of a HUD like the Feature Test's makes, however briefly it lives. */
describe("what a Scene Layer's frame makes", () => {
  let engine: NullEngine, compositor: SceneLayerCompositor, scene: Scene, meshes: readonly AbstractMesh[], widgets: AbstractMesh[], step = 0;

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
    widgets = meshes.filter((mesh) => /^actor-\d+$/.test(mesh.name)).slice(4, 12);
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

  /** Widgets fade and are tinted anew. */
  const restyle = () => {
    for (let index = 0; index < meshes.length; index += 1) {
      const mesh = meshes[index]!;
      if (mesh.name.endsWith("|background")) applyOverlayVisualStyle(mesh, step % 2 ? FADED : TINTED);
    }
  };
  /** Four widgets show and four others go, which groups the layer's batches anew. */
  const joinAndLeave = () => {
    const even = step % 2 === 0;
    for (let index = 0; index < widgets.length; index += 1) widgets[index]!.setEnabled((index % 2 === 0) === even);
  };

  /** Objects but boxed numbers a frame, over `frames` of them, and who made them. */
  const objects = (change: () => void, frames = LAYER_FULL_CHECK_INTERVAL) => {
    const run = () => { step += 1; change(); frame(); };
    for (let index = 0; index < LAYER_FULL_CHECK_INTERVAL * 2; index += 1) run();
    // Reading the clock is Node's own.
    const made = [...tracedAllocations(run, frames).objects].filter(([maker]) => maker !== "now (performance)");
    return { count: made.reduce((sum, [, count]) => sum + count, 0), makers: made.sort((a, b) => b[1] - a[1]).map(([maker, count]) => `${count} ${maker}`).join("\n") };
  };

  // Each limit is the count rounded up, so that one more object in each frame is over it. At rest 12.4: 3 in Babylon's
  // objects pass, 2 in its frame graph, and 7.4 for what only one frame in 32 makes, in which the layer compares what it
  // keeps with a full read. Where much moves, whole rounds of 32 take long to list, so those are read between two.
  it.each<[string, () => void, number, number]>([
    ["in which nothing changes, over a whole round", () => {}, LAYER_FULL_CHECK_INTERVAL, 12.5],
    ["in which a bar fills, over a whole round", fill, LAYER_FULL_CHECK_INTERVAL, 46],
    ["in which every second widget moves, between two comparisons", move, 4, 15],
    ["in which 26 panels fade, between two comparisons", restyle, 4, 137],
    ["in which widgets show and go, between two comparisons", joinAndLeave, 4, 2150],
  ])("makes few objects in a frame %s", (_when, change, frames, most) => {
    const { count, makers } = objects(change, frames);
    expect(count, makers).toBeLessThanOrEqual(most);
  }, 120_000);

  it("would show one small object made in each frame and dropped", () => {
    let seen = 0;
    const observer = scene.onBeforeRenderObservable.add(function dropped() { const size = { width: step, height: 2 }; seen += size.height; });
    // By its maker: how much of a round of the layer's comparison four frames hold differs from one reading to the next.
    expect(objects(() => {}, 4).makers.split("\n")).toContain("1 dropped (scene-layer-traced-objects.test.ts)");
    expect(seen).toBeGreaterThan(0);
    scene.onBeforeRenderObservable.remove(observer);
    expect(objects(() => {}, 4).makers).not.toContain("dropped");
  }, 60_000);
});

it("empties a kept list and fills it again in the room it has", () => {
  const list = new FrameList<object>(), items = Array.from({ length: 10 }, () => ({}));
  const turn = () => { list.clear(); for (let index = 0; index < items.length; index += 1) list.push(items[index]!); list.array(); };
  turn();
  expect([...tracedAllocations(turn).objects]).toEqual([]);
});
