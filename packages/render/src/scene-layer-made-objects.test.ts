import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { countMade } from "@haptic/test-kit/made-objects";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sceneDrawBatcher } from "./draw-batching";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { LayerDrawList } from "./layer-draw-list";
import { layerCanvas } from "./scene-layer-canvas-fixtures";
import { SceneLayerCompositor } from "./scene-layer-compositor";
import { buildSceneLayerHud, SCENE_LAYER_HUD_CANVAS } from "./scene-layer-hud-fixture";
import { ForwardSceneFrameGraph } from "./framegraph-forward-scene";
import { applyOverlayVisualStyle } from "./overlay-visual-style";
import { SceneRenderCoordinator } from "./scene-render-coordinator";
import { uiControl2DMesh } from "./ui-controls2d-mesh";

/** How often a layer compares what it kept with a full read: never, unless a test wants that too. */
const checks = vi.hoisted(() => ({ interval: Infinity, usual: 0 }));
vi.mock("./layer-drawable-meshes", async (load) => {
  const module = await load<typeof import("./layer-drawable-meshes")>();
  checks.usual = module.LAYER_FULL_CHECK_INTERVAL;
  return { ...module, get LAYER_FULL_CHECK_INTERVAL() { return checks.interval; } };
});

const FRAMES = 32;
const FADED = { opacity: 0.4, tint: [1, 1, 1, 1] }, TINTED = { opacity: 0.9, tint: [0.2, 0.6, 1, 0.8] };

/** What a frame of a HUD like the Feature Test's makes that the language makes for it: see `countMade`. */
describe("what a Scene Layer's frame makes anew", () => {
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
  /** What each of `files` (all without) makes in a frame after `change`, once a run of such frames has settled. */
  const made = (files: readonly string[] | null, change: () => void = () => {}) => {
    const run = () => { for (let index = 0; index < FRAMES; index += 1) { step += 1; change(); frame(); } };
    run();
    // An upload of a part of an array hands over a view of it, which the engine asks for.
    return [...countMade(run).sites].filter(([site]) => !site.startsWith("subarray") && (!files || files.some((file) => site.endsWith(`(${file})`)))).map(([site, count]) => `${site}: ${count / FRAMES}`);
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

  /** Widgets fade and are tinted anew, each in every frame. */
  const restyle = () => {
    for (let index = 0; index < meshes.length; index += 1) {
      const mesh = meshes[index]!;
      if (mesh.name.endsWith("|background")) applyOverlayVisualStyle(mesh, step % 2 ? FADED : TINTED);
    }
  };
  /** A widget shows, and another goes: the drawable meshes are others in every frame. */
  const joinAndLeave = () => {
    const even = step % 2 === 0;
    for (let index = 0; index < widgets.length; index += 1) widgets[index]!.setEnabled((index % 2 === 0) === even);
  };
  const WHEN: Array<[string, () => void]> = [["at rest", () => {}], ["while a bar fills", fill], ["while widgets move", move], ["while widgets fade and change their tint", restyle]];

  it.each(WHEN)("walks the batches without an iterator %s", (_when, change) => {
    expect(made(["overlay-draw-batcher.ts"], change)).toEqual([]);
  });

  // The batches are grouped anew then, which makes their own.
  it.each<[string, () => void]>([...WHEN, ["while widgets show and go", joinAndLeave]])("hears what changed and keeps its draw lists without an iterator %s", (_when, change) => {
    expect(made(["render-change-journal.ts", "layer-draw-list.ts", "layer-drawable-meshes.ts", "ortho-depth-fit.ts", "framegraph-forward-scene.ts"], change)).toEqual([]);
  });

  it.each(WHEN)("goes through its layers without an iterator or a function made for the frame %s", (_when, change) => {
    expect(made(["scene-layer-compositor.ts", "text2d-glyph-atlas.ts", "layer-frame-stats.ts"], change)).toEqual([]);
    const handed = new Set<unknown>();
    const draws = () => {
      engine.beginFrame();
      try { compositor.render(undefined, (_layerId, render, fallback) => { handed.add(render).add(fallback); render(); }); } finally { engine.endFrame(); }
    };
    draws();
    const first = handed.size;
    for (let index = 0; index < 4; index += 1) { step += 1; change(); draws(); }
    expect({ first, after: handed.size }).toEqual({ first: 2, after: 2 });
  });

  it.each(WHEN)("runs the steps of a Scene with no light, particle or lattice without an object for them %s", (_when, change) => {
    expect(made(["framegraph-managed-shadows.ts", "particle-system-factory.ts", "lattice-deformer.ts", "scene-render-coordinator.ts", "scene-stream-admission.ts"], change)).toEqual([]);
    const answers = vi.spyOn(SceneRenderCoordinator.prototype, "render"), admissions = vi.spyOn(ForwardSceneFrameGraph.prototype, "readiness"), draws = vi.spyOn(ForwardSceneFrameGraph.prototype, "render");
    try {
      for (let index = 0; index < 4; index += 1) { step += 1; change(); frame(); }
      for (const { mock: { results } } of [answers, admissions, draws]) {
        expect(results).toHaveLength(4);
        expect(new Set(results.map(({ value }) => value)).size).toBe(1);
      }
      expect(answers.mock.results[0]!.value).toEqual({ path: "frameGraph", drewOutput: true, rendered: true, readyForPresentation: false });
    } finally { for (const spy of [answers, admissions, draws]) spy.mockRestore(); }
  });

  it.each(WHEN)("makes none in a whole frame, in Babylon's own loops (the patched ones) as in Haptic's %s", (_when, change) => {
    expect(made(null, change)).toEqual([]);
  });

  it.each(WHEN)("fills its lists again in the room they have %s", (_when, change) => {
    const relist = vi.spyOn(LayerDrawList.prototype as unknown as { relist(...args: unknown[]): void }, "relist");
    frame();
    const list = relist.mock.contexts[0] as object;
    relist.mockRestore();
    checks.interval = checks.usual;
    const emptied = new Map<string, number>(), undo = [watchLists(sceneDrawBatcher(scene)!, emptied), watchLists(list, emptied)];
    try {
      for (let index = 0; index < FRAMES * 2; index += 1) { step += 1; change(); frame(); }
    } finally {
      checks.interval = Infinity;
      for (const restore of undo.reverse()) restore();
    }
    // A visual read again once refills its own short lists.
    expect([...emptied].filter(([, count]) => count > 1).map(([path, count]) => `${path}: ${count / FRAMES / 2}`)).toEqual([]);
  });
});

/**
 * Notes in `emptied` each list below `root` that holds something when its `length` is set to 0, which gives up its room
 * (`FrameList`): by its path. Walks Haptic's own objects alone. Returns what puts the lists back.
 */
function watchLists(root: object, emptied: Map<string, number>): () => void {
  const undo: Array<() => void> = [], watched = new Map<unknown, unknown>(), seen = new Set<unknown>();
  const own = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !ArrayBuffer.isView(value) &&
    !("getClassName" in value) && !("getScene" in value) && !("_scene" in value) && !("onDisposeObservable" in value) && !(value instanceof Map) && !(value instanceof Set) && !(value instanceof WeakMap);
  const walk = (owner: Record<string, unknown>, path: string) => {
    if (seen.has(owner)) return;
    seen.add(owner);
    for (const key of Object.keys(owner)) {
      const value = owner[key], at = Array.isArray(owner) ? `${path}[]` : `${path}.${key}`;
      if (!own(value)) continue;
      walk(value, at);
      if (!Array.isArray(value)) continue;
      const proxy = watched.get(value) ?? new Proxy(value, {
        set(target, name, next) {
          if (name === "length" && next === 0 && target.length > 0) emptied.set(at, (emptied.get(at) ?? 0) + 1);
          return Reflect.set(target, name, next);
        },
      });
      watched.set(value, proxy);
      owner[key] = proxy;
      undo.push(() => { if (owner[key] === proxy) owner[key] = value; });
    }
  };
  walk(root as Record<string, unknown>, root.constructor.name);
  return () => { for (const restore of undo) restore(); };
}
