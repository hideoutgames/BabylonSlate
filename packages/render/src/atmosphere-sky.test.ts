import { afterEach, expect, it, vi } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { CubeTexture } from "@babylonjs/core/Materials/Textures/cubeTexture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { computeSkyTable, parseSkyboxProperties, RENDER_QUALITY_PROFILES, SKY_TABLE_HEIGHT, type SkyTable } from "@haptic/core";
import { atmosphereSkyOf } from "./atmosphere-sky";
import { setAuthoredLightOrder, syncDirectionalLightPolicy } from "./light-policy";
import { ReflectedContent } from "./reflected-content";
import { setSceneRenderSettings } from "./scene-render-mode";
import { createSkyboxMeshFor, isSkyboxMesh, skyboxLightingCube } from "./skybox";
import { setSceneFogColor, skyFogGlow, skyHaze, skyHazeAmount, withoutSkyHaze } from "./sky-fog";
import { sunTint } from "./sun-tint";
import { createTestEngine } from "./test-support/test-engine";
import { probeVariantSwaps } from "./variant-swaps";
import { createWorldLayerCamera } from "./world-layer-camera";

/** Rows of sky tables the skies computed. */
let rows = 0;
vi.mock("@haptic/core", async (importOriginal) => {
  const core = await importOriginal<typeof import("@haptic/core")>();
  return {
    ...core,
    computeSkyTable: (...args: Parameters<typeof core.computeSkyTable>) => {
      rows += core.SKY_TABLE_HEIGHT;
      return core.computeSkyTable(...args);
    },
    beginSkyTable: (...args: Parameters<typeof core.beginSkyTable>) => {
      const advance = core.beginSkyTable(...args);
      return (count: number) => {
        rows += count;
        return advance(count);
      };
    },
  };
});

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

it("is drawn the same whether its quality level is applied before it is made or after: its table is no picture, and takes no anisotropy", () => {
  const { engine, scene } = skyScene();
  Object.assign(engine.getCaps(), { maxAnisotropy: 16 });
  const picture = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene);
  const table = () => scene.textures.find(({ name }) => name === "Atmosphere sky table")!.anisotropicFilteringLevel;
  for (const level of ["low", "ultra", "medium"] as const) {
    setSceneRenderSettings(scene, { mode: "pbr", quality: RENDER_QUALITY_PROFILES[level] });
    expect([picture.anisotropicFilteringLevel, table()], level).toEqual([RENDER_QUALITY_PROFILES[level].textures.anisotropy, 1]);
  }
  // Another sky of the same Scene, made once the level stands.
  const later = createSkyboxMeshFor(scene, "later", parseSkyboxProperties({ clouds: 0 })) as Mesh;
  expect(atmosphereSkyOf(later)).toBeTruthy();
  expect(scene.textures.filter(({ name }) => name === "Atmosphere sky table").map(({ anisotropicFilteringLevel }) => anisotropicFilteringLevel)).toEqual([1, 1]);
});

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

it("tints the sun and the fog from the Atmosphere that shows, not from a hidden one, with one or two of them", () => {
  const { scene, sun, mesh, sky } = skyScene();
  const authored = new Color3(0.2, 0.9, 0.1);
  setSceneFogColor(scene, authored, true);
  lift(sun, -10);
  sky.follow();
  expect(sunTint(sun)).toEqual([0, 0, 0]);
  // As a hidden actor and Set Visibility hide it: a night's sky left nothing of the sun that rose after it.
  mesh.isVisible = false;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  lift(sun, 45);
  expect(sunTint(sun)).toEqual([1, 1, 1]);
  expect(scene.fogColor.equals(authored)).toBe(true);
  expect(skyFogGlow(scene)).toBeNull();
  // A second one, made after it, is the one that counts.
  const second = createSkyboxMeshFor(scene, "second", parseSkyboxProperties({ clouds: 0, haze: 8 })) as Mesh;
  lift(sun, 3);
  atmosphereSkyOf(second)!.follow();
  scene.onBeforeRenderObservable.notifyObservers(scene);
  const low = [...sunTint(sun)];
  expect(low[0]).toBeGreaterThan(low[2]!);
  expect(low[0]).toBeLessThan(0.9);
  expect(scene.fogColor.equals(authored)).toBe(false);
  // Hidden by an ancestor, it leaves the fog to the first, which shows again.
  second.setEnabled(false);
  mesh.isVisible = true;
  sky.follow();
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(sunTint(sun)[2]).toBeGreaterThan(low[2]!);
  expect(skyFogGlow(scene)).not.toBeNull();
});

it("fades the drawn sky into the fog surfaces take, only while there is such a fog in the view", () => {
  const { scene, sun, sky } = skyScene();
  const fogs = (mode: number, density: number) => { scene.fogEnabled = true; scene.fogMode = mode; scene.fogDensity = density; };
  setSceneFogColor(scene, new Color3(0.2, 0.9, 0.1), true);
  expect(skyHaze(scene)).toBeNull();
  fogs(Scene.FOGMODE_EXP2, 0.000015);
  const surface = scene.fogColor.toLinearSpace(scene.getEngine().useExactSrgbConversions), haze = skyHaze(scene)!;
  for (const channel of ["r", "g", "b"] as const) expect(haze.color[channel]).toBeCloseTo(surface[channel], 5);
  expect(haze.glow.equals(skyFogGlow(scene)!.glow)).toBe(true);
  // It follows the sun with the fog.
  sun.intensity = 1;
  sky.follow();
  expect(skyHaze(scene)!.color.b).toBeLessThan(surface.b);
  // Linear fog has no density; the others show nothing at 0.
  fogs(Scene.FOGMODE_LINEAR, 0);
  expect(skyHaze(scene)).not.toBeNull();
  fogs(Scene.FOGMODE_EXP, 0);
  expect(skyHaze(scene)).toBeNull();
  fogs(Scene.FOGMODE_EXP, 0.000015);
  // What a Reflection Probe captures lights surfaces: the sky without its haze, also after a capture that failed.
  expect(withoutSkyHaze(scene, () => withoutSkyHaze(scene, () => skyHaze(scene)) ?? skyHaze(scene))).toBeNull();
  expect(() => withoutSkyHaze(scene, () => { throw new Error("capture"); })).toThrow("capture");
  expect(skyHaze(scene)).not.toBeNull();
  // The Layer Camera's view has no fog.
  scene.activeCamera = createWorldLayerCamera(scene).camera;
  expect(skyHaze(scene)).toBeNull();
});

it("fades the drawn sky into the authored Fog Color where the fog keeps it", () => {
  const { scene } = skyScene();
  scene.fogEnabled = true;
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogDensity = 0.000015;
  setSceneFogColor(scene, new Color3(1, 0.5, 0), false);
  const { color, glow } = skyHaze(scene)!;
  expect(color.r).toBeCloseTo(1, 5);
  // Linear, as surfaces take it: half in display colour is about a fifth of the light.
  expect(color.g).toBeCloseTo(scene.getEngine().useExactSrgbConversions ? 0.2140 : 0.2176, 3);
  expect(color.b).toBe(0);
  expect([glow.r, glow.g, glow.b]).toEqual([0, 0, 0]);
  setSceneFogColor(scene, new Color3(1, 0.5, 0), true);
  expect(skyHaze(scene)!.glow.r).toBeGreaterThan(0);
});

it("hazes the sky as much as fog hides a surface at the camera's far plane", () => {
  const { scene } = skyScene();
  const camera = new FreeCamera("camera", Vector3.Zero(), scene);
  scene.activeCamera = camera;
  scene.fogStart = 0;
  scene.fogEnd = 200_000;
  const amount = (mode: number, density: number, far: number) => {
    scene.fogMode = mode;
    scene.fogDensity = density;
    camera.maxZ = far;
    return skyHazeAmount(scene);
  };
  // The fog keeps 1/e, in display colour: about 0.11 of the light.
  expect(amount(Scene.FOGMODE_EXP2, 0.00001, 100_000)).toBeCloseTo(0.89, 2);
  expect(amount(Scene.FOGMODE_EXP, 0.00001, 100_000)).toBeCloseTo(0.89, 2);
  // Half way: half in display colour, 0.21 of the light.
  expect(amount(Scene.FOGMODE_LINEAR, 0, 100_000)).toBeCloseTo(0.784, 2);
  expect(amount(Scene.FOGMODE_LINEAR, 0, 200_000)).toBe(1);
  expect(amount(Scene.FOGMODE_LINEAR, 0, 300_000)).toBe(1);
  // The same fog ten times as far, and in a view without a far plane.
  expect(amount(Scene.FOGMODE_EXP2, 0.00001, 1_000_000)).toBe(1);
  expect(amount(Scene.FOGMODE_EXP2, 0.00001, 0)).toBe(1);
  // Next to no density, next to no haze.
  expect(amount(Scene.FOGMODE_EXP2, 1e-9, 100_000)).toBeLessThan(1e-6);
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

/** A clear sky in a world view's steady frames, each of which looks at the sun more than once. */
function steadySky() {
  const scene = skyScene();
  const { engine, sun, sky } = scene;
  let now = 1000;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  cleanups.push(() => clock.mockRestore());
  const look = () => {
    sky.follow();
    return (sky as unknown as { table: SkyTable }).table;
  };
  const strict = () => probeVariantSwaps(false, look);
  strict();
  /** One frame under a sun `degrees` high: the table it shows and the rows it computed. */
  const frame = (degrees: number, tolerate = true) => {
    now += 1000 / 60;
    engine.beginFrame();
    lift(sun, degrees);
    rows = 0;
    const tables = [0, 1, 2].map(() => probeVariantSwaps(tolerate, look));
    engine.endFrame();
    // One frame's draws share one sky.
    expect(new Set(tables).size).toBe(1);
    return { table: tables[0]!, rows };
  };
  const settings = parseSkyboxProperties({ clouds: 0 }).atmosphere;
  const right = (degrees: number) => computeSkyTable(settings, Math.sin(degrees * Math.PI / 180));
  return { ...scene, frame, right, settings, wait: (ms: number) => { now += ms; } };
}

it("spreads a moving sun's table over frames, shows only whole ones and ends at the sun's own", () => {
  const { frame, right, settings, sky } = steadySky();
  let elevation = 45;
  frame(elevation);
  const shown = new Set<SkyTable>();
  // Ten degrees a second: the sun passes several steps of the table before one is complete.
  for (let count = 0; count < 120; count++) {
    const { table, rows: computed } = frame(elevation += 1 / 6);
    expect(computed).toBeLessThanOrEqual(SKY_TABLE_HEIGHT / 8);
    if (!shown.has(table)) expect(table).toEqual(computeSkyTable(settings, sky.shownSine));
    shown.add(table);
  }
  expect(shown.size).toBeGreaterThan(12);
  for (let count = 0; count < 20; count++) frame(elevation);
  const { table, rows: computed } = frame(elevation);
  expect(computed).toBe(0);
  expect(table.data).toEqual(right(elevation).data);
}, 30_000);

it("shows the right sky at once to a sun that jumped, a view that was away and whatever draws once", () => {
  const { frame, right, wait } = steadySky();
  frame(45);
  expect(frame(10).table.data).toEqual(right(10).data);
  frame(10.5);
  wait(1000);
  expect(frame(11).table.data).toEqual(right(11).data);
  // A strict probe in the middle of a table does not take the one before.
  frame(11.5);
  expect(frame(11.7, false).table.data).toEqual(right(11.7).data);
});

it("keeps the sunlight on every surface with the sun while its table is on its way", () => {
  const { frame, sun } = steadySky();
  frame(4);
  const before = sunTint(sun);
  const { table } = frame(3.5);
  expect(table.sun[0]).toBeCloseTo(before[0], 10);
  expect(sunTint(sun)[0]).toBeLessThan(before[0]);
});

it("lets a mirror draw its image again for a table that arrives after its sun stopped", () => {
  const { frame, scene, mesh, sky } = steadySky();
  const content = new ReflectedContent();
  cleanups.push(() => content.dispose());
  frame(45);
  frame(47);
  content.changed(scene, [mesh]);
  expect(content.changed(scene, [mesh])).toBe(false);
  const sine = sky.shownSine;
  for (let count = 0; count < 20 && sky.shownSine === sine; count++) frame(47);
  expect(sky.shownSine).not.toBe(sine);
  expect(content.changed(scene, [mesh])).toBe(true);
});
