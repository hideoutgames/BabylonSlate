import { afterEach, expect, it, vi } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Material } from "@babylonjs/core/Materials/material";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { parseSkyboxProperties } from "@haptic/core";
import { createSkyboxMeshFor } from "./skybox";
import { configureCutoutSorting, RENDERING_GROUP } from "./sorting";
import { createTestEngine } from "./test-support/test-engine";

const cleanups: (() => void)[] = [];
afterEach(() => { vi.restoreAllMocks(); while (cleanups.length) cleanups.pop()!(); });

/** A clear sky over a solid, a cut-out and a glass box, made in the order that would draw the sky first. */
function world() {
  const { engine, scene } = createTestEngine();
  cleanups.push(() => { scene.dispose(); engine.dispose(); });
  const camera = scene.activeCamera = new FreeCamera("camera", new Vector3(0, 0, -10), scene);
  new DirectionalLight("sun", new Vector3(0, -1, 1).normalize(), scene);
  createSkyboxMeshFor(scene, "sky", parseSkyboxProperties({ clouds: 0 }));
  const box = (name: string, set: (material: StandardMaterial) => void = () => {}) => {
    const mesh = MeshBuilder.CreateBox(name, {}, scene);
    mesh.renderingGroupId = RENDERING_GROUP.world;
    const material = mesh.material = new StandardMaterial(name, scene);
    set(material);
    return mesh;
  };
  box("glass", (material) => { material.alpha = 0.5; });
  box("leaves", (material) => { material.transparencyMode = Material.MATERIAL_ALPHATEST; });
  box("solid");
  const target = new RenderTargetTexture("pass", 16, scene);
  target.activeCamera = camera;
  configureCutoutSorting(target);
  const drawn: string[] = [];
  const render = SubMesh.prototype.render;
  vi.spyOn(SubMesh.prototype, "render").mockImplementation(function (this: SubMesh, ...args) {
    drawn.push(this.getMesh().name);
    return render.apply(this, args);
  });
  const order = () => { drawn.length = 0; target.renderList = [...scene.meshes]; target.render(); return [...drawn]; };
  return { scene, box, order };
}

it("draws the sky after what is opaque or cut out and before what blends, in every pass", () => {
  const { order } = world();
  expect(order()).toEqual(["solid", "leaves", "sky", "glass"]);
  // The next pass fills its lists anew.
  expect(order()).toEqual(["solid", "leaves", "sky", "glass"]);
});

it("keeps the sky behind what a Background sorting layer draws, and draws it alone where nothing opaque hides it", () => {
  const { scene, box, order } = world();
  // A blended picture on the Background layer writes no depth: a sky drawn after it would cover it.
  const backdrop = box("backdrop", (material) => { material.alpha = 0.5; });
  backdrop.renderingGroupId = RENDERING_GROUP.background;
  expect(order()).toEqual(["sky", "backdrop", "solid", "leaves", "glass"]);
  backdrop.dispose();
  expect(order()).toEqual(["solid", "leaves", "sky", "glass"]);
  for (const name of ["solid", "leaves"]) scene.getMeshByName(name)!.dispose();
  expect(order()).toEqual(["sky", "glass"]);
});
