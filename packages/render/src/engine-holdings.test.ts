import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import { isEngineRenderLoop, isRenderingContextLost, sceneHoldings, shaderHoldings, textureHoldings } from "./engine-holdings";

it("sums what the live Engines hold, and nothing once they are gone", () => {
  expect(sceneHoldings()).toEqual({ sceneObjects: null, changeJournal: null });
  const engines = [new NullEngine(), new NullEngine()];
  for (const engine of engines) MeshBuilder.CreateBox("box", {}, new Scene(engine));

  expect(sceneHoldings().sceneObjects?.meshes).toBe(2);
  expect(isRenderingContextLost()).toBe(false);
  expect(isEngineRenderLoop(() => {})).toBe(false);
  const loop = (engines[1] as unknown as { _boundRenderFunction: unknown })._boundRenderFunction;
  expect(isEngineRenderLoop(loop)).toBe(true);

  for (const engine of engines) engine.dispose();
  expect(sceneHoldings()).toEqual({ sceneObjects: null, changeJournal: null });
  expect(shaderHoldings()).toEqual({ effects: 0, compiling: 0 });
  expect(textureHoldings()).toEqual({ textures: 0, bytes: 0 });
});
