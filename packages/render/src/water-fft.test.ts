import { afterEach, expect, it, vi } from "vitest";
import { Constants } from "@babylonjs/core/Engines/constants";
import { EffectRenderer } from "@babylonjs/core/Materials/effectRenderer";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import {
  createDefaultWaterDefinition, normalizeRenderingQuality, normalizeWaterBody, normalizeWaterDefinition, waterSpectrum, type WaterDefinition,
  UNITS_PER_METRE,
} from "@haptic/core";
import { limitManagedRenderBytes, managedRenderReservations } from "./managed-render-resources";
import { sceneWaterQualityDeviceClamp, updateSceneRenderingSettings } from "./render-settings";
import {
  WATER_FFT_IDLE_RUNS,
  WATER_FFT_MAX_SIMULATIONS,
  buildWaterFftTwiddleData,
  waterFftDiagnostics,
  waterFftForSurface,
} from "./water-fft";
import { WATER_FFT_BUILD_TEXELS, waterSpectrumLayout } from "./water-fft-spectrum";
import { createWaterMesh, setSceneWaterTime, updateSceneWater } from "./water-mesh";
import { meshWaterNodeSurface } from "./water-node-blocks";
import { builtInWaterMaterial } from "./water-template";

const engines: NullEngine[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const engine of engines.splice(0)) engine.dispose();
});

type FftQuality = { fftSize?: number; fftCascades?: number };

/** A device that renders float and half-float targets, a camera over the origin, and a Water quality. */
function host(fft: FftQuality = {}, caps = { textureFloatRender: true, textureHalfFloatRender: true }) {
  const engine = new NullEngine();
  engines.push(engine);
  Object.assign(engine.getCaps(), caps);
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 8 * UNITS_PER_METRE, -12 * UNITS_PER_METRE), scene);
  camera.setTarget(Vector3.Zero());
  scene.activeCamera = camera;
  quality(scene, { fftSize: 64, fftCascades: 1, ...fft });
  return { engine, scene };
}

function quality(scene: Scene, water: FftQuality) {
  updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ water }) });
}

const definition = (patch: Partial<WaterDefinition> = {}) =>
  normalizeWaterDefinition({ ...createDefaultWaterDefinition(), waveHeight: 0.35, waveLength: 12, waveSpeed: 1.3, ...patch });

/** Built-in water and the definition its water nodes hold (what a water material passes to waterFftForSurface). */
function lake(scene: Scene, asset: WaterDefinition = definition(), name = "lake") {
  const mesh = createWaterMesh(scene, name, normalizeWaterBody({ width: 6 * UNITS_PER_METRE, length: 6 * UNITS_PER_METRE, resolution: 8 }), asset, builtInWaterMaterial(scene));
  return { mesh, water: meshWaterNodeSurface(mesh)!.water };
}

/**
 * One engine frame: the water before-render observer (Scene.render's first step), `renders` times for captures, then
 * the materials of `sampled` asking for their band as a consumer's bind would.
 */
function frame(engine: NullEngine, scene: Scene, sampled: WaterDefinition[] = [], renders = 1) {
  engine.beginFrame();
  for (let i = 0; i < renders; i++) updateSceneWater(scene);
  for (const water of sampled) waterFftForSurface(scene, water);
  engine.endFrame();
}

/** Frames until `water`'s band is ready (effects may compile asynchronously); returns the frames it took. */
async function untilReady(engine: NullEngine, scene: Scene, sampled: WaterDefinition[], water = sampled[0]!) {
  let frames = 0;
  await vi.waitFor(() => {
    frame(engine, scene, sampled);
    frames++;
    expect(waterFftForSurface(scene, water)?.ready).toBe(true);
  }, { timeout: 5000 });
  return frames;
}

/** Bytes of the two work atlases (2C·N × N RGBA32F) a Scene's simulations of one size share. */
const work = (size: number, cascades: number) => 2 * (2 * cascades * size * size * 16);
/**
 * Bytes one simulation leases beside the shared work atlases: h0 (C·N × N RGBA32F), the C-layer RGBA16F displacement and
 * two C-layer RGBA16F surfaces, those three with their mips (a third more).
 */
const own = (size: number, cascades: number) => cascades * size * size * 16 + 3 * Math.ceil(cascades * size * size * 8 * 4 / 3);
/** Bytes `count` simulations of one size hold: each its own targets, and one work pair between them. */
const footprint = (size: number, cascades: number, count = 1) => work(size, cascades) + count * own(size, cascades);

it("does no work while the water is out of view, no material samples it, or the device cannot render floats", async () => {
  const draws = vi.spyOn(EffectRenderer.prototype, "draw");
  const on = host();
  const hidden = lake(on.scene, definition(), "hidden");
  hidden.mesh.setEnabled(false);
  const behind = lake(on.scene, definition({ waveSeed: 5 }), "behind");
  behind.mesh.position.z = -40 * UNITS_PER_METRE;
  // Visible water whose material never asks for the spectrum: no simulation and no spectrum work either.
  lake(on.scene, definition({ waveSeed: 6 }), "unsampled");
  const sampled = [hidden.water, behind.water];
  for (let i = 0; i < 3; i++) frame(on.engine, on.scene, sampled);
  for (const water of sampled) expect(waterFftForSurface(on.scene, water)).toBeNull();
  expect(waterFftDiagnostics(on.scene)).toMatchObject({ simulations: [], built: 0, building: null });
  // The same scene does run the spectrum for sampled water in view.
  const seen = lake(on.scene, definition(), "seen").water;
  await untilReady(on.engine, on.scene, [...sampled, seen], seen);
  expect(waterFftDiagnostics(on.scene)).toMatchObject({ created: 1, built: 1 });
  draws.mockClear();
  on.scene.dispose();

  // Without float render targets the device clamp leaves water flat and reports why.
  const weak = host({}, { textureFloatRender: false, textureHalfFloatRender: true });
  const weakWater = lake(weak.scene).water;
  for (let i = 0; i < 3; i++) frame(weak.engine, weak.scene, [weakWater]);
  expect(waterFftForSurface(weak.scene, weakWater)).toBeNull();
  expect(sceneWaterQualityDeviceClamp(weak.scene).limits).toEqual([expect.stringContaining("FFT ocean")]);
  expect(waterFftDiagnostics(weak.scene)).toMatchObject({ simulations: [], created: 0, built: 0 });
  expect(managedRenderReservations(weak.engine).categoryBytes.water).toBe(0);
  // Disposing the scene released the one simulation that ran.
  expect(managedRenderReservations(on.engine).categoryBytes.water).toBe(0);
  expect(draws).not.toHaveBeenCalled();
});

it("shares one leased simulation per spectrum, becomes ready without blocking, and dispatches once per frame only when the water clock moves", async () => {
  const draws = vi.spyOn(EffectRenderer.prototype, "draw");
  const { engine, scene } = host();
  const a = lake(scene, definition(), "a").water;
  const second = lake(scene, definition(), "b");
  second.mesh.position.x = 3 * UNITS_PER_METRE;
  const sampled = [a, second.water];
  setSceneWaterTime(scene, 2);
  // Frames keep rendering (flat water) while the spectrum is drawn and the effects compile.
  await untilReady(engine, scene, sampled);
  const view = waterFftForSurface(scene, a)!;
  // Equal waves share one simulation, displacement and surface.
  expect(waterFftForSurface(scene, second.water)).toMatchObject({ texture: view.texture, surface: view.surface });
  expect(view).toMatchObject({ cascades: 1, patchSizes: waterSpectrumLayout(waterSpectrum(a), 64, 1).patchSizes });
  expect(waterFftDiagnostics(scene)).toMatchObject({ created: 1, built: 1, simulations: [{ size: 64, cascades: 1 }] });
  expect(managedRenderReservations(engine).categoryBytes.water).toBe(footprint(64, 1));

  // 1 evolution, then the six horizontal and the first four of the six vertical stages two to a pass, and the last two in
  // the displacement's and the surface's pass.
  const perDispatch = 1 + 3 + 2 + 2;
  draws.mockClear();
  setSceneWaterTime(scene, 2.5);
  frame(engine, scene, sampled);
  expect(draws).toHaveBeenCalledTimes(perDispatch);
  // A capture rendering the scene again in the same frame, even at a newer time, never dispatches twice.
  draws.mockClear();
  engine.beginFrame();
  setSceneWaterTime(scene, 3);
  updateSceneWater(scene);
  setSceneWaterTime(scene, 3.25);
  updateSceneWater(scene);
  for (const water of sampled) waterFftForSurface(scene, water);
  engine.endFrame();
  expect(draws).toHaveBeenCalledTimes(perDispatch);
  expect(waterFftDiagnostics(scene).simulations[0]!.time).toBe(3);
  // The next frame catches up with the clock; paused water then keeps its band until the clock steps again.
  draws.mockClear();
  frame(engine, scene, sampled);
  expect(draws).toHaveBeenCalledTimes(perDispatch);
  expect(waterFftDiagnostics(scene).simulations[0]!.time).toBe(3.25);
  draws.mockClear();
  frame(engine, scene, sampled);
  frame(engine, scene, sampled, 2);
  expect(draws).not.toHaveBeenCalled();
  // Once no material has asked for the band for two frames, it stops dispatching though the water stays in view.
  for (const time of [3.5, 3.6]) {
    setSceneWaterTime(scene, time);
    frame(engine, scene);
  }
  draws.mockClear();
  setSceneWaterTime(scene, 3.75);
  frame(engine, scene);
  expect(draws).not.toHaveBeenCalled();

  // The passes run inside the before-render observer and restore the caller's target, viewport and render state.
  const previous = engine.createRenderTargetTexture(16, { generateDepthBuffer: false });
  frame(engine, scene, sampled);
  engine.bindFramebuffer(previous);
  engine.setViewport(new Viewport(0.1, 0.2, 0.5, 0.6));
  engine.setAlphaMode(Constants.ALPHA_ADD);
  engine.setDepthWrite(true);
  setSceneWaterTime(scene, 4);
  draws.mockClear();
  engine.beginFrame();
  updateSceneWater(scene);
  expect(draws).toHaveBeenCalledTimes(perDispatch);
  expect(engine._currentRenderTarget).toBe(previous);
  expect(engine.currentViewport).toMatchObject({ x: 0.1, y: 0.2, width: 0.5, height: 0.6 });
  expect(engine.getAlphaMode()).toBe(Constants.ALPHA_ADD);
  expect(engine.getDepthWrite()).toBe(true);
  engine.endFrame();
  engine.unBindFramebuffer(previous);
  previous.dispose();
  // After a cache reset (Scene disposal on a shared engine, a context restore) Babylon reports alpha mode -1 with
  // blending off; the dispatch must leave blending off rather than restore the sentinel.
  frame(engine, scene, sampled);
  engine.wipeCaches(true);
  engine._resetAlphaMode();
  expect(engine.getAlphaMode()).toBe(-1);
  expect(engine.alphaState.alphaBlend).toBe(false);
  setSceneWaterTime(scene, 4.5);
  draws.mockClear();
  frame(engine, scene, sampled);
  expect(draws).toHaveBeenCalledTimes(perDispatch);
  expect(engine.alphaState.alphaBlend).toBe(false);
});

it("draws a new spectrum in budgeted steps without holding storage, so no single frame pays for a whole build", async () => {
  const { engine, scene } = host({ fftSize: 256, fftCascades: 3 });
  const { water } = lake(scene);
  // The first frame registers the material's demand; the build starts on the next observer run.
  frame(engine, scene, [water]);
  const steps = Math.ceil(3 * 256 * 256 / WATER_FFT_BUILD_TEXELS);
  for (let i = 0; i < steps - 1; i++) {
    frame(engine, scene, [water]);
    expect(waterFftDiagnostics(scene)).toMatchObject({ built: 0, building: expect.any(String), simulations: [] });
    expect(managedRenderReservations(engine).categoryBytes.water).toBe(0);
    expect(waterFftForSurface(scene, water)).toBeNull();
  }
  frame(engine, scene, [water]);
  expect(waterFftDiagnostics(scene)).toMatchObject({ built: 1, building: null });
  await untilReady(engine, scene, [water]);
  expect(waterFftDiagnostics(scene)).toMatchObject({ built: 1, created: 1, simulations: [{ size: 256, cascades: 3 }] });
  expect(managedRenderReservations(engine).categoryBytes.water).toBe(footprint(256, 3));
});

it("reuses storage and spectra across asset edits, bodies viewed in turn, and idle release", async () => {
  const { engine, scene } = host();
  const first = lake(scene);
  await untilReady(engine, scene, [first.water]);
  const storage = waterFftForSurface(scene, first.water)!.texture;

  // A Wave Speed edit rebuilds the water with a new definition: the idle simulation takes the new clock in the same
  // frame, with no spectrum work and no upload.
  first.mesh.dispose();
  const taller = lake(scene, definition({ waveSpeed: 0.7 }), "taller");
  frame(engine, scene, [taller.water]);
  frame(engine, scene, [taller.water]);
  expect(waterFftForSurface(scene, taller.water)).toMatchObject({ texture: storage, ready: true });
  expect(waterFftForSurface(scene, first.water)).toBeNull();
  expect(waterFftDiagnostics(scene)).toMatchObject({ created: 1, retargeted: 1, respectrummed: 0, built: 1 });

  // A body with another spectrum (Wave Direction) gets its own simulation while the first one was in use recently...
  taller.mesh.setEnabled(false);
  const turned = lake(scene, definition({ waveDirection: 70 }), "turned");
  await untilReady(engine, scene, [taller.water, turned.water], turned.water);
  expect(waterFftDiagnostics(scene)).toMatchObject({ created: 2, respectrummed: 0, built: 2 });
  // ...so viewing them in turn trades nothing: each keeps its simulation, and no spectrum is drawn again.
  for (let i = 0; i < 3; i++) {
    turned.mesh.setEnabled(i % 2 === 1); taller.mesh.setEnabled(i % 2 === 0);
    await untilReady(engine, scene, [taller.water, turned.water], i % 2 === 0 ? taller.water : turned.water);
  }
  expect(waterFftDiagnostics(scene)).toMatchObject({ created: 2, retargeted: 1, respectrummed: 0, built: 2 });
  expect(managedRenderReservations(engine).categoryBytes.water).toBe(footprint(64, 1, 2));

  // Out of view: kept through brief absences, released after WATER_FFT_IDLE_RUNS runs...
  turned.mesh.setEnabled(true);
  frame(engine, scene, [taller.water, turned.water]);
  taller.mesh.setEnabled(false); turned.mesh.setEnabled(false);
  for (let i = 0; i < WATER_FFT_IDLE_RUNS; i++) frame(engine, scene, [taller.water, turned.water]);
  expect(waterFftDiagnostics(scene).simulations).toHaveLength(2);
  frame(engine, scene, [taller.water, turned.water]);
  expect(waterFftDiagnostics(scene)).toMatchObject({ simulations: [], retired: 2 });
  expect(managedRenderReservations(engine).categoryBytes.water).toBe(0);
  // ...and coming back allocates again but uploads the kept spectrum instead of drawing it.
  turned.mesh.setEnabled(true);
  await untilReady(engine, scene, [turned.water]);
  expect(waterFftDiagnostics(scene)).toMatchObject({ created: 3, built: 2 });
});

it("never holds more than WATER_FFT_MAX_SIMULATIONS simulations through repeated spectrum edits", async () => {
  const { engine, scene } = host();
  let body = lake(scene);
  await untilReady(engine, scene, [body.water]);
  for (let edit = 1; edit <= 5; edit++) {
    body.mesh.dispose();
    body = lake(scene, definition({ waveDirection: 10 * edit }), `edit-${edit}`);
    await untilReady(engine, scene, [body.water]);
    expect(waterFftDiagnostics(scene).simulations.length).toBeLessThanOrEqual(WATER_FFT_MAX_SIMULATIONS);
  }
  // Past the cap the longest-idle simulation takes the new spectrum (one upload) instead of a new lease.
  expect(waterFftDiagnostics(scene)).toMatchObject({ created: WATER_FFT_MAX_SIMULATIONS, respectrummed: 6 - WATER_FFT_MAX_SIMULATIONS, built: 6 });
  expect(managedRenderReservations(engine).categoryBytes.water).toBe(footprint(64, 1, WATER_FFT_MAX_SIMULATIONS));
});

it("releases its lease at once when the Water quality size changes", async () => {
  const { engine, scene } = host();
  const { water } = lake(scene);
  await untilReady(engine, scene, [water]);
  quality(scene, { fftSize: 128, fftCascades: 2 });
  expect(waterFftForSurface(scene, water)).toBeNull();
  await untilReady(engine, scene, [water]);
  expect(waterFftDiagnostics(scene)).toMatchObject({ retired: 1, simulations: [{ size: 128, cascades: 2 }] });
  expect(waterFftForSurface(scene, water)).toMatchObject({ cascades: 2 });
  expect(managedRenderReservations(engine).categoryBytes.water).toBe(footprint(128, 2));
});

it("keeps water flat when the managed ledger cannot admit the spectrum, retries later, and falls back to idle storage", async () => {
  const ultra = host({ fftSize: 256, fftCascades: 3 });
  const deep = lake(ultra.scene).water;
  limitManagedRenderBytes(ultra.engine, footprint(256, 3) - 1);
  // Long enough for the spectrum's budgeted build, then the refused lease.
  for (let i = 0; i < Math.ceil(3 * 256 * 256 / WATER_FFT_BUILD_TEXELS) + 10; i++) frame(ultra.engine, ultra.scene, [deep]);
  expect(waterFftForSurface(ultra.scene, deep)).toBeNull();
  expect(waterFftDiagnostics(ultra.scene)).toMatchObject({ denied: 1, created: 0, built: 1, simulations: [] });
  expect(managedRenderReservations(ultra.engine).categoryBytes.water).toBe(0);
  // Refusals are not retried every frame.
  for (let i = 0; i < 10; i++) frame(ultra.engine, ultra.scene, [deep]);
  expect(waterFftDiagnostics(ultra.scene).denied).toBe(1);

  // Room for one simulation: a refused second spectrum serves its visible water from the idle one.
  const { engine, scene } = host();
  const a = lake(scene, definition(), "a");
  // The water Material's lighting holds its own resources; the room left is one simulation's.
  limitManagedRenderBytes(engine, managedRenderReservations(engine).reservedBytes + footprint(64, 1));
  await untilReady(engine, scene, [a.water]);
  a.mesh.setEnabled(false);
  const b = lake(scene, definition({ waveDirection: 70 }), "b");
  await untilReady(engine, scene, [a.water, b.water], b.water);
  expect(waterFftDiagnostics(scene)).toMatchObject({ created: 1, denied: 1, respectrummed: 1, simulations: [{}] });
  expect(managedRenderReservations(engine).categoryBytes.water).toBe(footprint(64, 1));
});

it("filters the surface pixels read by Water Shading Detail, and the vertices' displacement not at all", async () => {
  const { engine, scene } = host();
  engine.getCaps().maxAnisotropy = 16;
  const { water } = lake(scene);
  await untilReady(engine, scene, [water]);
  for (const [shadingDetail, level] of [["low", 1], ["medium", 2], ["high", 4], ["ultra", 8]] as const) {
    updateSceneRenderingSettings(scene, { quality: normalizeRenderingQuality({ water: { fftSize: 64, fftCascades: 1, shadingDetail } }) });
    frame(engine, scene, [water]);
    const view = waterFftForSurface(scene, water)!;
    expect(view.surface.anisotropicFilteringLevel, shadingDetail).toBe(level);
    expect(view.texture.anisotropicFilteringLevel, shadingDetail).toBe(1);
  }
});

it("precomputes exact Stockham butterfly twiddle factors and partner indices for every supported FFT size", () => {
  for (const size of [64, 128, 256]) {
    const stages = Math.round(Math.log2(size));
    const data = buildWaterFftTwiddleData(size);
    expect(data.length).toBe(size * stages * 4);
    for (let stage = 0; stage < stages; stage++) {
      const span = 1 << stage;
      for (let i = 0; i < size; i++) {
        const block = Math.floor(i / (2 * span));
        const pos = i - block * 2 * span;
        const k = pos >= span ? pos - span : pos;
        const j = block * span + k;
        const angle = (Math.PI * k) / span;
        const dir = pos >= span ? -1 : 1;
        const at = (stage * size + i) * 4;
        expect(data[at]).toBeCloseTo(dir * Math.cos(angle), 5);
        expect(data[at + 1]).toBeCloseTo(dir * Math.sin(angle), 5);
        expect(data[at + 2]).toBe(j);
      }
    }
  }
});
