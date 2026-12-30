import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { keepShadowDefines } from "./shadow-defines";
import { allocatedBytesPerCall } from "@haptic/test-kit/allocated-bytes";

it("asks a caster's depth program for Babylon's own defines, each the same string every time", () => {
  const engine = new NullEngine(), scene = new Scene(engine), mesh = MeshBuilder.CreateBox("box", {}, scene);
  const babylon = (ShadowGenerator.prototype as unknown as { _prepareShadowDefines: (...args: unknown[]) => string[] })._prepareShadowDefines;
  const lights = [new DirectionalLight("sun", Vector3.Down(), scene), new SpotLight("spot", Vector3.Zero(), Vector3.Down(), 1, 1, scene), new PointLight("point", Vector3.Zero(), scene)];
  for (const light of lights) {
    const generator = new ShadowGenerator(64, light);
    const kept = () => (generator as unknown as { _prepareShadowDefines: (...args: unknown[]) => string[] })._prepareShadowDefines(mesh.subMeshes[0], false, [], true);
    for (const change of [() => {}, () => { generator.normalBias = 0.1; }, () => { generator.useExponentialShadowMap = true; }, () => { generator.usePercentageCloserFiltering = true; }, () => { generator.enableSoftTransparentShadow = true; }]) {
      change();
      delete (generator as unknown as Record<string, unknown>)._prepareShadowDefines;
      const expected = babylon.call(generator, mesh.subMeshes[0], false, [], true);
      keepShadowDefines(generator);
      expect(kept()).toEqual(expected);
    }
    const list: string[] = [];
    const ask = () => { list.length = 0; (generator as unknown as { _prepareShadowDefines: (...args: unknown[]) => string[] })._prepareShadowDefines(mesh.subMeshes[0], false, list, true); };
    // Emptying the list drops its storage: one list a call, and no string.
    expect(allocatedBytesPerCall(ask)).toBeLessThan(200);
  }
  engine.dispose();
});
