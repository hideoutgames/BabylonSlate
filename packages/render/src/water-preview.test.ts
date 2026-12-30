import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { expect, it } from "vitest";
import { createParticlePreviewScene } from "./particle-preview";
import { createTestEngine } from "./test-support/test-engine";
import { stageWaterPreview } from "./water-preview";

it("adds a sun shining down on the lake, and orbits about the lake's centre between its zoom limits", () => {
  const { engine } = createTestEngine();
  const host = createParticlePreviewScene(engine);
  const before = new Set(host.scene.lights);
  stageWaterPreview(host);

  const added = host.scene.lights.filter((light) => !before.has(light));
  expect(added).toHaveLength(1);
  const [sun] = added as [DirectionalLight];
  expect(sun).toBeInstanceOf(DirectionalLight);
  expect(sun.isEnabled() && sun.intensity > 0).toBe(true);
  expect(sun.direction.y).toBeLessThan(0);
  // The particle preview's own target is a metre up, which would orbit off the water. World units are centimetres.
  const { camera } = host;
  expect(camera.target.asArray()).toEqual([0, 0, 0]);
  expect([camera.lowerRadiusLimit, camera.upperRadiusLimit]).toEqual([800, 8000]);
  engine.dispose();
});

it.each([7, 40])("opens 8 m from the lake's centre, wherever the camera stood before (%i m from the preview's own target)", (metres) => {
  const { engine } = createTestEngine();
  const host = createParticlePreviewScene(engine), { camera } = host;
  camera.radius = metres * 100;
  // The camera's position, from which setting its target works its radius out again.
  camera.getViewMatrix(true);
  stageWaterPreview(host);

  expect(camera.radius).toBe(800);
  engine.dispose();
});
