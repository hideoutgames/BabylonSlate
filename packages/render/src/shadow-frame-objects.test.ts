import { afterAll, afterEach, describe, expect, it } from "vitest";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { normalizeShadowSettings } from "@haptic/core";
import { neverOptimize, tracedAllocations } from "@haptic/test-kit/traced-allocations";
import { unsupportedManagedShadows } from "./framegraph-managed-shadows";
import { updateSceneRenderingSettings } from "./render-settings";
import { sceneShadowController } from "./shadow-controller";

const optimizeAgain = neverOptimize();
afterAll(optimizeAgain);

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

/** A Scene whose sun, two spot lights and a point light hold maps, over 20 casters. */
function lit() {
  const engine = new NullEngine();
  engines.push(engine);
  Object.assign(engine.getCaps(), { maxTexturesImageUnits: 16, maxTextureSize: 4096, maxCubemapTextureSize: 4096, textureHalfFloatRender: true, textureHalfFloatLinearFiltering: true });
  engine._features.supportCSM = true;
  engine._features.supportShadowSamplers = true;
  const scene = new Scene(engine), camera = new UniversalCamera("camera", new Vector3(0, 2, -10), scene);
  scene.activeCamera = camera;
  updateSceneRenderingSettings(scene, { shadows: normalizeShadowSettings({ cascades: 2, maxLocalLights: 3 }) });
  const controller = sceneShadowController(scene);
  const meshes = Array.from({ length: 20 }, (_, index) => {
    const mesh = MeshBuilder.CreateBox(`caster-${index}`, {}, scene);
    mesh.position.set((index % 5) * 2 - 4, 0.5, Math.floor(index / 5) * 2);
    return mesh;
  });
  const lights = [
    new DirectionalLight("sun", new Vector3(0, -1, 0.5), scene),
    ...[-4, 4].map((x) => new SpotLight(`spot ${x}`, new Vector3(x, 4, 0), new Vector3(0, -1, 0), 1, 2, scene)),
    new PointLight("point", new Vector3(0, 3, 4), scene),
  ];
  for (const light of lights) { if (!(light instanceof DirectionalLight)) light.range = 12; controller.register(light, { castShadows: true, priority: 0 } as never); }
  controller.sync();
  return { scene, camera, controller, meshes, lights };
}

describe("what a frame's shadows make", () => {
  it.each([["nothing moves", false, 31], ["the camera and a caster move", true, 31]] as const)("is few objects while %s", (_, moving, limit) => {
    const { scene, camera, controller, meshes, lights } = lit();
    let at = 0;
    const frame = () => {
      at += 1;
      scene.getEngine().beginFrame();
      scene.getEngine().endFrame();
      if (moving) { camera.position.x = Math.sin(at / 9); meshes[3]!.position.y = 1 + Math.cos(at / 7); }
      scene.incrementRenderId();
      camera.getViewMatrix(true);
      for (let index = 0; index < meshes.length; index += 1) meshes[index]!.computeWorldMatrix();
      controller.sync("admission");
      controller.refreshShadowMaps();
      if (unsupportedManagedShadows(scene)) throw new Error("unmanaged");
    };
    for (let call = 0; call < 12; call += 1) frame();
    expect(lights.filter((light) => controller.boundGenerator(light))).toHaveLength(4);
    const made = [...tracedAllocations(frame, 16).objects].sort((a, b) => b[1] - a[1]);
    expect(made.reduce((sum, [, count]) => sum + count, 0), made.map(([who, count]) => `${count} ${who}`).join("\n")).toBeLessThanOrEqual(limit);
  });
});
