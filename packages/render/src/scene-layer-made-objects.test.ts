import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { countMade } from "@haptic/test-kit/made-objects";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { layerCanvas } from "./scene-layer-canvas-fixtures";
import { SceneLayerCompositor } from "./scene-layer-compositor";
import { buildSceneLayerHud, SCENE_LAYER_HUD_CANVAS } from "./scene-layer-hud-fixture";
import { uiControl2DMesh } from "./ui-controls2d-mesh";

// The comparison with a full read, every so many frames, makes what it likes.
vi.mock("./layer-drawable-meshes", async (load) => ({ ...await load<typeof import("./layer-drawable-meshes")>(), LAYER_FULL_CHECK_INTERVAL: Infinity }));

const FRAMES = 32;

/** What a frame of a HUD like the Feature Test's makes that the language makes for it: see `countMade`. */
describe("what a Scene Layer's frame makes anew", () => {
  let engine: NullEngine, compositor: SceneLayerCompositor, meshes: readonly AbstractMesh[], step = 0;

  beforeAll(async () => {
    engine = adaptNullEngineFrameGraph(new NullEngine({ renderWidth: 1280, renderHeight: 720, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 }));
    compositor = new SceneLayerCompositor({ engine });
    const { scene } = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(SCENE_LAYER_HUD_CANVAS.width, SCENE_LAYER_HUD_CANVAS.height) });
    const textures = new Map<string, RawTexture>();
    buildSceneLayerHud(scene, {
      panelMaterial: new StandardMaterial("overlay", scene),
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
  /** What each of `files` makes in a frame after `change`, once a run of such frames has settled. */
  const made = (files: readonly string[], change: () => void = () => {}) => {
    const run = () => { for (let index = 0; index < FRAMES; index += 1) { step += 1; change(); frame(); } };
    run();
    // An upload of a part of an array hands over a view of it, which the engine asks for.
    return [...countMade(run).sites].filter(([site]) => !site.startsWith("subarray") && files.some((file) => site.endsWith(`(${file})`))).map(([site, count]) => `${site}: ${count / FRAMES}`);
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

  const WHEN: Array<[string, () => void]> = [["at rest", () => {}], ["while a bar fills", fill], ["while widgets move", move]];

  it.each(WHEN)("walks the batches without an iterator %s", (_when, change) => {
    expect(made(["overlay-draw-batcher.ts"], change)).toEqual([]);
  });

  it.each(WHEN)("hears what changed and keeps its draw lists without an iterator %s", (_when, change) => {
    expect(made(["render-change-journal.ts", "layer-draw-list.ts", "layer-drawable-meshes.ts", "ortho-depth-fit.ts", "framegraph-forward-scene.ts"], change)).toEqual([]);
  });
});
