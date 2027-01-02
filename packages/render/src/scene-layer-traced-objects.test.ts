import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { FrameList } from "@haptic/core";
import { neverOptimize, tracedAllocations } from "@haptic/test-kit/traced-allocations";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { layerCanvas } from "./scene-layer-canvas-fixtures";
import { applyOverlayVisualStyle } from "./overlay-visual-style";
import { SceneLayerCompositor } from "./scene-layer-compositor";
import { buildSceneLayerHud, SCENE_LAYER_HUD_CANVAS } from "./scene-layer-hud-fixture";
import { uiControl2DMesh } from "./ui-controls2d-mesh";

// Every object the code names is made, on any version of Node and under coverage alike.
afterAll(neverOptimize());

/**
 * In how many frames a layer compares all it keeps with a full read, a part in each: off but where a test reads whole
 * rounds of it, since what a few frames of one make depends on where in it they fall.
 */
const comparison = vi.hoisted(() => ({ interval: Infinity, usual: 0 }));
vi.mock("./layer-drawable-meshes", async (load) => {
  const module = await load<typeof import("./layer-drawable-meshes")>();
  comparison.usual = module.LAYER_FULL_CHECK_INTERVAL;
  return { ...module, get LAYER_FULL_CHECK_INTERVAL() { return comparison.interval; } };
});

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
  const objects = (change: () => void, frames = 4) => {
    const run = () => { step += 1; change(); frame(); };
    for (let index = 0; index < frames * 2 + 8; index += 1) run();
    // Reading the clock is Node's own.
    const made = [...tracedAllocations(run, frames).objects].filter(([maker]) => maker !== "now (performance)");
    return { count: made.reduce((sum, [, count]) => sum + count, 0), makers: made.sort((a, b) => b[1] - a[1]).map(([maker, count]) => `${count} ${maker}`).join("\n") };
  };

  // Each limit is the count: one more object in a frame is over it.
  it.each<[string, () => void, number]>([
    // In Babylon's objects pass 3 and in its frame graph 2.
    ["nothing changes", () => {}, 5],
    ["a bar fills", fill, 37],
    ["every second widget moves", move, 13],
    ["26 panels fade", restyle, 137],
    ["widgets show and go", joinAndLeave, 2140],
  ])("makes few objects in a frame in which %s", (_when, change, most) => {
    const { count, makers } = objects(change);
    expect(count, makers).toBeLessThanOrEqual(most);
  }, 120_000);

  it("makes few more for the comparison of all a layer keeps with a full read", () => {
    comparison.interval = comparison.usual;
    try {
      // 12.2: what V8 notes of its own in a reading this long, some twelve objects, is less than one a frame.
      const { count, makers } = objects(() => {}, comparison.usual);
      expect(count, makers).toBeLessThanOrEqual(13);
    } finally { comparison.interval = Infinity; }
  }, 120_000);

  it("would show one small object made in each frame and dropped", () => {
    let seen = 0;
    const observer = scene.onBeforeRenderObservable.add(function dropped() { const size = { width: step, height: 2 }; seen += size.height; });
    expect(objects(() => {}).makers.split("\n")).toContain("1 dropped (scene-layer-traced-objects.test.ts)");
    expect(seen).toBeGreaterThan(0);
    scene.onBeforeRenderObservable.remove(observer);
    expect(objects(() => {}).makers).not.toContain("dropped");
  }, 60_000);
});

it("empties a kept list and fills it again in the room it has", () => {
  const list = new FrameList<object>(), items = Array.from({ length: 10 }, () => ({}));
  const turn = () => { list.clear(); for (let index = 0; index < items.length; index += 1) list.push(items[index]!); list.array(); };
  turn();
  expect([...tracedAllocations(turn).objects]).toEqual([]);
});
