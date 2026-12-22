import { afterEach, expect, it, vi } from "vitest";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { CubeTexture } from "@babylonjs/core/Materials/Textures/cubeTexture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { parseSkyboxProperties } from "@haptic/core";
import { atmosphereSkyOf } from "./atmosphere-sky";
import { setAuthoredLightOrder, syncDirectionalLightPolicy } from "./light-policy";
import { ReflectedContent } from "./reflected-content";
import { createSkyboxMeshFor, isSkyboxMesh, skyboxLightingCube } from "./skybox";
import { setSceneFogColor, skyFogGlow } from "./sky-fog";
import { sunTint } from "./sun-tint";
import { createTestEngine } from "./test-support/test-engine";

const cleanups: (() => void)[] = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

/** A clear sky, whose clouds' pictures a headless engine cannot load. */
function skyScene(properties: Record<string, unknown> = { clouds: 0 }) {
  const { engine, scene } = createTestEngine();
  cleanups.push(() => { scene.dispose(); engine.dispose(); });
  const sun = new DirectionalLight("sun", new Vector3(0, -1, 1).normalize(), scene);
  sun.intensity = 4;
  const mesh = createSkyboxMeshFor(scene, "sky", parseSkyboxProperties(properties)) as Mesh;
  return { engine, scene, sun, mesh, sky: atmosphereSkyOf(mesh)! };
}

const lift = (sun: DirectionalLight, degrees: number) =>
  sun.direction.set(0, -Math.sin(degrees * Math.PI / 180), Math.cos(degrees * Math.PI / 180));

it("follows the sun light: a low sun is redder and dimmer on every surface, and its sky is gone with its mesh", () => {
  const { sun, mesh, sky } = skyScene();
  sunTint(sun).forEach((value) => expect(value).toBeCloseTo(1, 2));
  lift(sun, 3);
  sky.follow();
  const [r, g, b] = sunTint(sun);
  expect(r).toBeLessThan(0.9);
  expect(r).toBeGreaterThan(g);
  expect(g).toBeGreaterThan(b);
  mesh.dispose();
  expect(sunTint(sun)).toEqual([1, 1, 1]);
});

it("follows the one sun that lights the Scene, not the Directional Light created first", () => {
  const { scene, sun, sky } = skyScene();
  setAuthoredLightOrder(sun, 1);
  const first = new DirectionalLight("first in the document", sun.direction.clone(), scene);
  first.intensity = 4;
  lift(first, 3);
  setAuthoredLightOrder(first, 0);
  syncDirectionalLightPolicy(scene);
  sky.follow();
  const [r, , b] = sunTint(first);
  expect(b).toBeLessThan(r * 0.9);
});

it("colours the fog that matches it like its horizon, brighter towards the sun, and gives the authored colour back", () => {
  const { scene, sun, mesh, sky } = skyScene();
  const authored = new Color3(0.2, 0.9, 0.1);
  setSceneFogColor(scene, authored, false);
  expect(scene.fogColor.equals(authored)).toBe(true);
  expect(skyFogGlow(scene)).toBeNull();
  setSceneFogColor(scene, authored, true);
  const noon = scene.fogColor.clone();
  expect(noon.b).toBeGreaterThan(noon.r);
  expect(noon.r).toBeGreaterThan(authored.r);
  expect(skyFogGlow(scene)!.glow.r).toBeGreaterThan(0);
  expect(skyFogGlow(scene)!.toSun.y).toBeCloseTo(Math.SQRT1_2, 5);
  // A weaker sun lights a darker haze.
  sun.intensity = 1;
  sky.follow();
  expect(scene.fogColor.b).toBeLessThan(noon.b);
  mesh.dispose();
  expect(scene.fogColor.equals(authored)).toBe(true);
});

it("draws around the eye wherever its actor stands, behind the scene and never fogged, shadowed or picked", () => {
  const { mesh } = skyScene();
  expect(isSkyboxMesh(mesh)).toBe(true);
  expect(mesh).toMatchObject({ alwaysSelectAsActiveMesh: true, applyFog: false, receiveShadows: false, isPickable: false });
  expect(mesh.material!.disableDepthWrite).toBe(true);
});

it("holds the light it gives until its clouds' pictures are there, and goes on without them if they fail", async () => {
  const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
  let ready = false;
  const wait = vi.spyOn(CubeTexture.prototype, "isReady").mockImplementation(() => ready);
  cleanups.push(() => { warned.mockRestore(); wait.mockRestore(); });
  const { mesh, sky } = skyScene({});
  expect(skyboxLightingCube(mesh)).toEqual({ cube: null, pending: true });
  expect(sky.look).toBe(false);
  ready = true;
  expect(sky.look).toBe(true);
  // A headless engine cannot decode the pictures: the sky is clear from then on.
  await vi.waitFor(() => expect(warned).toHaveBeenCalled());
  expect(sky.look).toBe(false);
});

it("lets a mirror keep its image of a still sky, and draw it again for a sun that moved", () => {
  const { scene, sun, mesh } = skyScene();
  const content = new ReflectedContent();
  cleanups.push(() => content.dispose());
  const changed = () => content.changed(scene, [mesh]);
  changed();
  expect(changed()).toBe(false);
  lift(sun, 20);
  expect(changed()).toBe(true);
  expect(changed()).toBe(false);
});
