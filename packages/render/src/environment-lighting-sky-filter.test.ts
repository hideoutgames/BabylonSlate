import { afterEach, expect, it, vi } from "vitest";
import { CubeTexture } from "@babylonjs/core/Materials/Textures/cubeTexture";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Scene } from "@babylonjs/core/scene";
import { SphericalPolynomial } from "@babylonjs/core/Maths/sphericalPolynomial";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { createDefaultScene } from "@haptic/core";
import { buildFloatDdsCubeFixture } from "@haptic/test-kit/environment-fixtures";
import { createEngine } from "./editor-engine";
import { readEnvironmentBaseRadiance } from "./environment-base-radiance";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { managedRenderReservations } from "./managed-render-resources";
import { mockCubeTextureIO } from "./texture-test-fixtures";
import { probeVariantSwaps } from "./variant-swaps";
import { ResourceCache, type ResourceLease } from "./resource-cache";
import { applySceneEnvironment } from "./scene-illumination";
import { createSkyboxMesh, isSkyboxMesh } from "./skybox";
import { atmosphereSkyOf } from "./atmosphere-sky";
import { isEnvironmentLightingReady } from "./environment-lighting";
import { PARKED_FILTERED_ENVIRONMENT_MS, retainFilteredEnvironment, type FilteredEnvironment } from "./environment-prefilter";

// The GGX pass needs a GPU; the controller's use of its result is what this covers.
vi.mock("./environment-prefilter", async (importOriginal) => ({
  ...await importOriginal<typeof import("./environment-prefilter")>(),
  retainFilteredEnvironment: vi.fn(),
}));
// Nor can a headless engine read pixels back: each test answers the irradiance reads.
vi.mock("./environment-base-radiance", () => ({ readEnvironmentBaseRadiance: vi.fn() }));

const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length) disposers.pop()!();
  vi.restoreAllMocks();
});

function fixture() {
  const engine = new NullEngine();
  const cache = new ResourceCache();
  vi.spyOn(engine, "createPrefilteredCubeTexture").mockImplementation((url) => {
    const internal = engine.createTexture(url, false, false, null);
    internal.isCube = true;
    internal._sphericalPolynomial = new SphericalPolynomial();
    return internal;
  });
  const scene = new Scene(engine);
  const assets = { resourceCache: cache, textureBytes: new Map<string, Uint8Array>() };
  const sky = createSkyboxMesh(scene, "Sky", cache.acquireTexture("sky", engine, buildFloatDdsCubeFixture(), { isCube: true }) as ResourceLease<CubeTexture>);
  const skyCube = (sky.material as PBRMaterial).reflectionTexture as CubeTexture;
  disposers.push(() => { scene.dispose(); cache.dispose(); engine.dispose(); });
  return { engine, cache, scene, assets, sky, skyCube };
}

/** A filter whose completion the test controls, counting held handles. */
function controlledFilter(engine: NullEngine) {
  const internal = engine.createTexture("filtered", false, false, null);
  internal.isCube = true;
  internal._sphericalPolynomial = new SphericalPolynomial();
  const cube = new CubeTexture("", engine);
  cube._texture = internal;
  cube.gammaSpace = false;
  let finish!: () => void, fail!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => { finish = resolve; fail = reject; });
  let held = 0;
  vi.mocked(retainFilteredEnvironment).mockImplementation(() => {
    held++;
    let released = false;
    return { cube, ready, release: () => { if (!released) { released = true; held--; } } } satisfies FilteredEnvironment;
  });
  return { cube, finish, fail, held: () => held };
}

it("holds readiness while the sky filters, then lights from the filtered cube and releases it with the sky", async () => {
  const { engine, scene, assets, sky } = fixture();
  const filter = controlledFilter(engine);
  applySceneEnvironment(scene, createDefaultScene(), { assets });
  expect(scene.environmentTexture).toBeNull();
  expect(isEnvironmentLightingReady(scene)).toBe(false);

  filter.finish();
  await vi.waitFor(() => expect(scene.environmentTexture).not.toBeNull());
  const view = scene.environmentTexture as CubeTexture;
  expect(view.getInternalTexture()).toBe(filter.cube.getInternalTexture());
  expect(view.gammaSpace).toBe(false);
  expect(isEnvironmentLightingReady(scene)).toBe(true);

  sky.dispose();
  expect(isEnvironmentLightingReady(scene)).toBe(true);
  expect(scene.environmentTexture).toBeNull();
  expect(filter.held()).toBe(0);
});

it("lights from the unfiltered sky when filtering fails", async () => {
  const { engine, scene, assets, skyCube } = fixture();
  const filter = controlledFilter(engine);
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  applySceneEnvironment(scene, createDefaultScene(), { assets });
  filter.fail(new Error("controlled filter failure"));
  await vi.waitFor(() => expect(scene.environmentTexture).not.toBeNull());
  expect(scene.environmentTexture!.getInternalTexture()).toBe(skyCube.getInternalTexture());
  expect(isEnvironmentLightingReady(scene)).toBe(true);
  expect(error).toHaveBeenCalledOnce();
  expect(filter.held()).toBe(0);
});

class FakeCanvas {
  width = 640;
  height = 480;
  clientWidth = 640;
  clientHeight = 480;
  addEventListener() {}
  removeEventListener() {}
}

interface IrradianceRead { answer(): void; fail(): void }

/** The editor's view of the default scene under a clear Atmosphere, with the irradiance reads the test answers. */
async function atmosphereView() {
  const { retainFilteredEnvironment: retainReal } = await vi.importActual<typeof import("./environment-prefilter")>("./environment-prefilter");
  vi.mocked(retainFilteredEnvironment).mockImplementation(retainReal);
  const reads: IrradianceRead[] = [];
  vi.mocked(readEnvironmentBaseRadiance).mockReset().mockImplementation(() => new Promise((resolve, reject) => {
    reads.push({
      answer: () => resolve({ size: 4, linear: true, faces: Array.from({ length: 6 }, () => new Float32Array(64).fill(0.5)) }),
      fail: () => reject(new Error("controlled readback failure")),
    });
  }));
  const engine = adaptNullEngineFrameGraph(new NullEngine());
  mockCubeTextureIO(engine);
  engine.customAnimationFrameRequester = { requestAnimationFrame: () => 0 };
  engine._features.allowTexturePrefiltering = true;
  engine.updateTextureWrappingMode = () => {};
  engine.generateMipMapsForCubemap = () => {};
  // The installed NullEngine builds a cube target's texture but never attaches it.
  const createCube = engine.createRenderTargetCubeTexture.bind(engine);
  engine.createRenderTargetCubeTexture = (...args) => {
    const target = createCube(...args);
    target.setTexture(engine.getLoadedTexturesCache().at(-1)!);
    target.texture!.isReady = true;
    return target;
  };
  Object.assign(engine.getCaps(), {
    maxTextureSize: 4096, maxDrawBuffers: 4, drawBuffersExtension: true, depthTextureExtension: true,
    textureFloatRender: true, textureHalfFloatRender: true, textureLOD: true,
  });
  const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
  disposers.push(() => { handle.dispose(); engine.dispose(); });
  const document = createDefaultScene();
  for (const actor of document.actors) for (const component of actor.components ?? [])
    if (component.classId === "SkyboxComponent") component.properties = { ...component.properties, clouds: 0 };
  handle.loadScene(document);
  // From the real clock: the load above stamped the sky's first cube with it, and a clock behind that would hold the next.
  let now = performance.now(), drawn = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  handle.scene.onAfterRenderObservable.add(() => { drawn++; });
  /** One display frame; whether it drew. */
  const frame = async () => {
    now += 1000 / 60;
    for (let turn = 0; turn < 4; turn++) await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const before = drawn;
    handle.scheduler.invalidate("manual");
    engine.beginFrame();
    engine._renderFrame();
    engine.endFrame();
    return drawn > before;
  };
  const answerAll = () => { for (const read of reads.splice(0)) read.answer(); };
  const sun = handle.scene.lights.find((light): light is DirectionalLight => light instanceof DirectionalLight)!;
  let elevation = 45;
  const turnSun = (degrees: number) => {
    elevation += degrees;
    const angle = elevation * Math.PI / 180;
    sun.direction.set(0, -Math.sin(angle), Math.cos(angle));
  };
  /** Frames until the view draws steadily, answering every read. */
  const settle = async () => {
    for (let count = 0, streak = 0; streak < 30; count++) {
      if (count === 600) throw new Error("The view never drew steadily.");
      answerAll();
      streak = await frame() ? streak + 1 : 0;
    }
  };
  const environmentBytes = () => managedRenderReservations(engine).categoryBytes.environment;
  return { engine, scene: handle.scene, reads, frame, answerAll, turnSun, settle, environmentBytes };
}

it("lights the first frame only once its irradiance is there", async () => {
  const { reads, frame, answerAll } = await atmosphereView();
  let drew = false;
  for (let count = 0; count < 60; count++) drew = await frame() || drew;
  expect(reads).toHaveLength(1);
  expect(drew).toBe(false);
  answerAll();
  for (let count = 0; count < 60 && !drew; count++) drew = await frame();
  expect(drew).toBe(true);
});

it("draws every frame under a moving sun, with a cube and its irradiance swapped together", async () => {
  const { scene, frame, answerAll, turnSun, settle } = await atmosphereView();
  await settle();
  // The first change that makes the view ask its Materials again holds one frame for an editor helper's, whatever it is.
  turnSun(5);
  await settle();
  vi.mocked(readEnvironmentBaseRadiance).mockClear();
  const lit = new Set<unknown>();
  let held = 0, unlit = 0;
  scene.onAfterRenderObservable.add(() => {
    lit.add(scene.environmentTexture?.getInternalTexture());
    if (!scene.environmentTexture?.sphericalPolynomial) unlit++;
  });
  for (let count = 0; count < 180; count++) {
    turnSun(5 / 60);
    answerAll();
    if (!await frame()) held++;
  }
  expect(held).toBe(0);
  expect(unlit).toBe(0);
  // Three seconds at one renewal per 200 ms.
  expect(vi.mocked(readEnvironmentBaseRadiance).mock.calls.length).toBeGreaterThan(10);
  expect(lit.size).toBeGreaterThan(10);
  // Every frame of a moving sun is drawn: three seconds under coverage on a quiet machine, so the default five is too tight.
}, 30_000);

it("asks a strict probe to wait for the sky's new light while steady frames go on", async () => {
  const { scene, reads, frame, answerAll, turnSun, settle } = await atmosphereView();
  await settle();
  const before = scene.environmentTexture;
  turnSun(20);
  for (let count = 0; count < 20 && !reads.length; count++) expect(await frame()).toBe(true);
  expect(reads).toHaveLength(1);
  expect(scene.environmentTexture).toBe(before);
  expect(isEnvironmentLightingReady(scene)).toBe(false);
  expect(probeVariantSwaps(true, () => isEnvironmentLightingReady(scene))).toBe(true);
  answerAll();
  await vi.waitFor(() => expect(scene.environmentTexture).not.toBe(before));
  expect(isEnvironmentLightingReady(scene)).toBe(true);
});

it("draws the light again with the sky's own table when that arrives after its sun stopped", async () => {
  const { engine, scene, frame, answerAll, turnSun, settle } = await atmosphereView();
  await settle();
  const sky = atmosphereSkyOf(scene.meshes.find(isSkyboxMesh))!;
  // The sun height of the table each lighting cube is drawn with.
  const drawnWith: number[] = [];
  engine.generateMipMapsForCubemap = () => { drawnWith.push(sky.shownSine); };
  const before = sky.shownSine;
  turnSun(1.5);
  for (let count = 0; count < 60; count++) { answerAll(); await frame(); }
  expect(drawnWith[0]).toBe(before);
  expect(drawnWith.at(-1)).toBeCloseTo(Math.sin(46.5 * Math.PI / 180), 5);
});

it("renews the light again after a read that failed or never answers, and keeps no cube of either", async () => {
  const { scene, reads, frame, turnSun, settle, environmentBytes } = await atmosphereView();
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  await settle();
  const bytes = environmentBytes();
  const nextRead = async () => {
    for (let count = 0; count < 600 && !reads.length; count++) expect(await frame()).toBe(true);
    expect(reads).toHaveLength(1);
    return reads.shift()!;
  };
  const before = scene.environmentTexture;
  turnSun(5);
  (await nextRead()).fail();
  expect(await frame()).toBe(true);
  expect(scene.environmentTexture).toBe(before);
  expect(logged).toHaveBeenCalledOnce();

  turnSun(5);
  await nextRead();
  // Never answered: the sun stands still from here, yet its light arrives through another cube.
  await nextRead().then((read) => read.answer());
  await vi.waitFor(() => expect(scene.environmentTexture).not.toBe(before));
  await settle();
  expect(environmentBytes()).toBe(bytes);
  // Three renewals drawn frame by frame: three and a half seconds under coverage on a quiet machine, so the default five is too tight.
}, 30_000);

it("keeps nothing of a renewal whose Scene is disposed before its read answers", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const { scene, reads, frame, turnSun, settle, environmentBytes } = await atmosphereView();
  await settle();
  const lit = environmentBytes();
  turnSun(20);
  for (let count = 0; count < 20 && !reads.length; count++) await frame();
  expect(reads).toHaveLength(1);
  expect(environmentBytes()).toBeGreaterThan(lit);
  // A filtered sky is kept a while for a Scene that loads it again, then dropped unless something still holds it.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  disposers.push(() => vi.useRealTimers());
  scene.dispose();
  reads.shift()!.answer();
  await vi.advanceTimersByTimeAsync(PARKED_FILTERED_ENVIRONMENT_MS + 1);
  expect(scene.environmentTexture).toBeNull();
  expect(environmentBytes()).toBe(0);
  expect(logged).not.toHaveBeenCalled();
});
