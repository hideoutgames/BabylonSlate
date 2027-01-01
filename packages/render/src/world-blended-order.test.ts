import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ForwardSceneFrameGraph } from "./framegraph-forward-scene";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { applyOverlayUnlitMaterial } from "./overlay-texture-quad";
import { applyOverlayVisualStyle } from "./overlay-visual-style";
import { applyComponentSorting, configureCutoutSorting, RENDERING_GROUP, WATER_ALPHA_INDEX } from "./sorting";

const LAYERS = ["Background", "Default", "Decals", "Foreground", "UI"];
let dispose: (() => void) | undefined;
afterEach(() => { vi.restoreAllMocks(); dispose?.(); dispose = undefined; });

/** A world of see-through quads seen from `eye` towards `target`: the names of those a frame draws, in draw order. */
function world(eye: Vector3, target: Vector3, mode: number) {
  const engine = adaptNullEngineFrameGraph(new NullEngine({ renderWidth: 1280, renderHeight: 720, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 }));
  const scene = new Scene(engine);
  configureCutoutSorting(scene);
  const camera = new UniversalCamera("camera", eye, scene);
  camera.setTarget(target);
  camera.mode = mode;
  camera.orthoLeft = -8; camera.orthoRight = 8; camera.orthoTop = 4.5; camera.orthoBottom = -4.5;
  scene.activeCamera = camera;
  const graph = new ForwardSceneFrameGraph(scene, {});
  dispose = () => { graph.dispose(); scene.dispose(); engine.dispose(); };
  const seeThrough = (name: string, x: number, z: number) => {
    const mesh = MeshBuilder.CreatePlane(name, { size: 1 }, scene);
    applyOverlayUnlitMaterial(mesh);
    applyOverlayVisualStyle(mesh, { tint: [0.2, 0.3, 0.5, 0.8] });
    mesh.renderingGroupId = RENDERING_GROUP.world;
    mesh.position.set(x, 0, z);
    return mesh;
  };
  return {
    seeThrough,
    sprite: (name: string, z: number, layer: string, order: number, x = 0) => applyComponentSorting(seeThrough(name, x, z), LAYERS, layer, order),
    async drawn() {
      await graph.prepare(camera);
      const frame = () => { engine.beginFrame(); try { graph.render(camera); } finally { engine.endFrame(); } };
      frame();
      const names: string[] = [], render = Mesh.prototype.render;
      vi.spyOn(Mesh.prototype, "render").mockImplementation(function (this: Mesh, ...args) { names.push(this.name); return render.apply(this, args); });
      frame();
      return names;
    },
  };
}

describe("the order of see-through sorted visuals", () => {
  it.each([["an orthographic", Camera.ORTHOGRAPHIC_CAMERA], ["a perspective", Camera.PERSPECTIVE_CAMERA]])("is by depth, then Sorting Layer and Order in Layer, in %s view along Z", async (_view, mode) => {
    const { sprite, drawn } = world(new Vector3(0, 0, -10), Vector3.Zero(), mode);
    sprite("near", -1, "Default", 0);
    sprite("decal", 0, "Decals", -5);
    sprite("third", 0, "Default", 1, 3);
    sprite("second", 0, "Default", 0);
    sprite("far", 1, "Decals", 40);
    expect(await drawn()).toEqual(["far", "second", "third", "decal", "near"]);
  });

  it("puts them after water and the grid and before unsorted surfaces, wherever each is", async () => {
    const { sprite, seeThrough, drawn } = world(new Vector3(0, 0, -10), Vector3.Zero(), Camera.ORTHOGRAPHIC_CAMERA);
    seeThrough("glass", 0, 5);
    sprite("far", 900, "Default", -40_000);
    sprite("near", -5, "Default", 0);
    seeThrough("grid", 0, -2).alphaIndex = 0;
    seeThrough("water", 0, -3).alphaIndex = WATER_ALPHA_INDEX;
    expect(await drawn()).toEqual(["water", "grid", "far", "near", "glass"]);
  });

  it("is by Sorting Layer and Order in Layer in a view at an angle, where one plane has many depths", async () => {
    const { sprite, drawn } = world(new Vector3(-10, 0, -10), Vector3.Zero(), Camera.PERSPECTIVE_CAMERA);
    sprite("decal", 0, "Default", 1, 2);
    sprite("wall", 0, "Default", 0);
    expect(await drawn()).toEqual(["wall", "decal"]);
  });
});
