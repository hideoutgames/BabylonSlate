import { afterEach, expect, it, vi } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { compileMaterialPlan } from "./material-compiler";
import { bindSceneFog, SceneFogBlock } from "./scene-fog-block";
import { createWorldLayerCamera } from "./world-layer-camera";

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

/** The fog a surface drawn through the Scene's active camera is told: mode, start, end, density. */
function fogOf(scene: Scene): number[] {
  const setFloat4 = vi.fn();
  bindSceneFog({ setFloat4 } as unknown as Effect, scene);
  expect(setFloat4).toHaveBeenCalledTimes(1);
  return setFloat4.mock.calls[0]!.slice(1) as number[];
}

it("fogs by a camera's distance, and never in the Layer Camera's view, which stands far back from everything", () => {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  scene.fogEnabled = true;
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogDensity = 0.0002;
  const placed = new FreeCamera("placed", new Vector3(0, 0, -500), scene);
  scene.activeCamera = placed;
  const fogged = [Scene.FOGMODE_EXP2, scene.fogStart, scene.fogEnd, 0.0002];
  expect(fogOf(scene)).toEqual(fogged);
  // An orthographic camera an author places is still a camera at a distance.
  placed.mode = Camera.ORTHOGRAPHIC_CAMERA;
  expect(fogOf(scene)).toEqual(fogged);
  scene.activeCamera = createWorldLayerCamera(scene).camera;
  expect(fogOf(scene)).toEqual([Scene.FOGMODE_NONE, 0, 0, 0]);
});

it.each(["pbr", "unlit"] as const)("takes a %s surface toward what its Blend Mode leaves the scene as it is with, and toward the fog's color where that is none", (shadingModel) => {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  const toward = (["opaque", "masked", "translucent", "additive", "multiply"] as const).map((blendMode) => {
    const document = { ...createDefaultMaterialDocument(blendMode), blendMode, shadingModel };
    const lowered = lowerMaterialDocument(document);
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: blendMode });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    return compiled.material.attachedBlocks.find((block): block is SceneFogBlock => block instanceof SceneFogBlock)?.toward;
  });
  expect(toward).toEqual(["fog", "fog", "fog", "black", "white"]);
});
