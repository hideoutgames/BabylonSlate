import { afterAll, afterEach, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { parseLayerComponentProperties, type RenderTransform2D } from "@haptic/core";
import { neverOptimize, tracedAllocations } from "@haptic/test-kit/traced-allocations";
import { LayerComponentQuad } from "./layer-component-hosts";
import { setNodeRenderTransform, syncSceneRenderTransforms } from "./render-transform";

// Counted, not measured in bytes: some versions of V8 make an object of a fraction that others keep in a register.
const optimizeAgain = neverOptimize();
afterAll(optimizeAgain);
const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

function sceneOf(): Scene {
  const engine = new NullEngine();
  engines.push(engine);
  return new Scene(engine);
}

/** The objects one call of `run` makes, by the function that makes them. */
function madeBy(run: () => void): Record<string, number> {
  for (let call = 0; call < 8; call += 1) run();
  return Object.fromEntries(tracedAllocations(run, 16).objects);
}

/** What `Math.hypot` of three numbers makes by itself: some versions of V8 put them in a list, at each call. */
function madeByHypot(): number {
  let length = 0;
  const made = Object.values(madeBy(() => { length += Math.hypot(length, 2, 3); }));
  return made.reduce((sum, count) => sum + count, 0);
}

it("finds a texture's matrix again and leaves a Scene's cameras unset without making anything, as every frame asks", () => {
  const scene = sceneOf(), texture = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene);
  texture.uScale = 2;
  texture.getTextureMatrix();
  expect(madeBy(() => { texture.getTextureMatrix(); })).toEqual({});
  expect(madeBy(() => { scene.activeCameras = null; })).toEqual({});
});

it("turns and scales a node by its render transform in every frame without an object for it", () => {
  const scene = sceneOf(), node = MeshBuilder.CreatePlane("turned", { size: 2 }, scene), part = MeshBuilder.CreatePlane("part", {}, scene), gone = MeshBuilder.CreatePlane("gone", {}, scene);
  part.parent = node;
  gone.dispose();
  const sources = [part, gone], transform = { translation: [3, 4], rotation: 30, scale: [2, 1], shear: [5, 0], pivot: [0.25, 0.5] } satisfies RenderTransform2D;
  setNodeRenderTransform(node, { actor: transform, component: { ...transform, rotation: -10 }, actorRectSources: () => sources });
  // Each of its two transforms reads the lengths of two axes.
  const lists = 4 * madeByHypot();
  expect(madeBy(() => { syncSceneRenderTransforms(scene); })).toEqual(lists ? { "unitPivotToRef (render-transform.ts)": lists } : {});
});

it("keeps a Layer Component's quad under its node in every frame with one object, its size", () => {
  const scene = sceneOf(), node = MeshBuilder.CreateBox("node", {}, scene), quad = new LayerComponentQuad(scene, "quad");
  const host = parseLayerComponentProperties({ sceneLayerGuid: "hud", space: "world", drawSize: [400, 200] }), texture = new RenderTargetTexture("canvas", 4, scene);
  const sync = () => { quad.sync(node, host as never, texture, true, null); };
  sync();
  const material = quad.mesh.material;
  expect(madeBy(sync)).toEqual({ "layerComponentQuad (layer-component.ts)": 1 });
  expect(quad.mesh.material).toBe(material);
  quad.sync(node, { ...host, blendMode: "opaque" } as never, texture, true, null);
  expect(quad.mesh.material).not.toBe(material);
});
