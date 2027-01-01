import { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { CascadedShadowGenerator } from "@babylonjs/core/Lights/Shadows/cascadedShadowGenerator";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { normalizeShadowSettings, UNITS_PER_METRE, type ShadowProfile } from "@haptic/core";
import { afterEach, describe, expect, it } from "vitest";
import { CASCADE_LOG_ANCHOR, cascadeSplit, type CascadeSplitInput } from "./cascade-split";
import { lightsDebugText, type RenderDiagnostics } from "./render-diagnostics";
import { updateSceneRenderingSettings } from "./render-settings";
import type { AtlasCascadedShadowGenerator } from "./shadow-atlas";
import { sceneShadowController, shadowLightDiagnostics } from "./shadow-controller";
import { captureShadowDiagnostics } from "./shadow-diagnostics";
import { screenShadowThicknessCaps } from "./screen-shadows";
import { shadowDebugFingerprint } from "./shadow-debug";
import { casterNormalBias, markSmoothNormalShadowCaster } from "./shadow-bias";
import { shadowCascadeReach, shadowViewFetches } from "./shadow-filter";

// A 0.8 rad, 16:9 view with Haptic's 10 cm near plane and 1 km far plane; lengths in centimetres.
const VIEW = { fov: 0.8, aspect: 16 / 9, near: 10, far: 100_000 } as const;

describe("cascadeSplit", () => {
  // Hand-derived: end i = 4 · (D / 4)^((i + 1) / N), the first 1.445 times that; texels / (2 · stabilized radius) of each slice.
  it.each([
    ["Medium", { distance: 25_000, cascades: 3, tile: 2048 }, [2293.8, 6299.6, 25_000], [46.69, 17.69, 4.36]],
    ["High", { distance: 35_000, cascades: 4, tile: 2048 }, [1767.8, 3741.7, 11_443.7, 35_000], [61.29, 30.35, 9.67, 3.16]],
    ["Ultra", { distance: 60_000, cascades: 4, tile: 4096 }, [2022.8, 4899, 17_144.6, 60_000], [106.45, 45.89, 12.8, 3.66]],
  ])("anchors a log split at 4 m at %s", (_, level, ends, density) => {
    const split = cascadeSplit({ ...VIEW, ...level, anchor: 400 });
    expect(split.lambda).toBe(1);
    expect(split.minDistance).toBeCloseTo((400 - 10) / (100_000 - 10), 12);
    split.ends.forEach((end, index) => expect(end).toBeCloseTo(ends[index]!, 0));
    split.texelsPerMetre.forEach((texels, index) => expect(texels).toBeCloseTo(density[index]!, 1));
  });

  it("concentrates the near cascade's texels and keeps the far end and the far cascade's density", () => {
    const level = { ...VIEW, distance: 25_000, cascades: 3, tile: 2048 };
    const uniform = cascadeSplit({ ...level, anchor: null });
    const log = cascadeSplit({ ...level, anchor: CASCADE_LOG_ANCHOR });
    // Babylon's mix from the near plane at λ 0.7: the first cascade reaches 26 m.
    expect(uniform.ends[0]).toBeCloseTo(2597, 0);
    expect(uniform.texelsPerMetre[0]).toBeCloseTo(39.57, 1);
    expect(log.texelsPerMetre[0]! / uniform.texelsPerMetre[0]!).toBeGreaterThan(1.7);
    expect(log.ends.at(-1)).toBe(25_000);
    expect(log.texelsPerMetre.at(-1)).toBeCloseTo(uniform.texelsPerMetre.at(-1)!, 1);
  });

  it.each<[ShadowProfile, number[]]>([
    ["medium", [8.5, 17.32, 50.97, 150]],
    ["high", [9.66, 22.36, 74.77, 250]],
    ["ultra", [10.87, 28.28, 106.37, 400]],
  ])("ends the first cascade later than the log split and no other at %s", (profile, metres) => {
    const { distance, cascades, mapSize } = normalizeShadowSettings({ profile });
    const { ends } = cascadeSplit({ ...VIEW, distance, cascades, tile: mapSize, anchor: CASCADE_LOG_ANCHOR });
    ends.forEach((end, index) => expect(end / 100).toBeCloseTo(metres[index]!, 1));
    ends.slice(1).forEach((end, index) => expect(end).toBeCloseTo(CASCADE_LOG_ANCHOR * (distance / CASCADE_LOG_ANCHOR) ** ((index + 2) / cascades), 6));
    // The stabilised sphere round the first slice still holds the eye.
    const half = (ends[0]! - CASCADE_LOG_ANCHOR) / 2, wide = Math.hypot(Math.tan(VIEW.fov / 2), Math.tan(VIEW.fov / 2) * VIEW.aspect) * ends[0]!;
    expect(Math.hypot(half, wide)).toBeGreaterThan(CASCADE_LOG_ANCHOR + half);
  });

  it("keeps Babylon's mix at Low, where the first cascade would end later and draw the nearest shadows coarser", () => {
    const { distance, cascades, mapSize } = normalizeShadowSettings({ profile: "low" });
    const low = cascadeSplit({ ...VIEW, distance, cascades, tile: mapSize, anchor: CASCADE_LOG_ANCHOR });
    expect(low).toMatchObject({ minDistance: 0, lambda: 0.7, firstEnd: null });
    low.ends.forEach((end, index) => expect(end / 100).toBeCloseTo([8.67, 22.04, 80][index]!, 1));
  });

  it.each<[string, number, number, number[]]>([
    // Stretched, the first cascade would end at 7.27 m, the mix's at 6.39.
    ["keeps the mix over a Custom Shadow Distance of 80 m", 80, 0.7, [6.39, 13.99, 28.54, 80]],
    // Here it ends at 7.68 m, the mix's at 7.92.
    ["keeps the log split over one of 100 m", 100, 1, [7.68, 14.14, 37.61, 100]],
  ])("%s with Medium's four cascades: whichever ends the first one nearer", (_, metres, lambda, ends) => {
    const { distance, cascades, mapSize } = normalizeShadowSettings({ profile: "medium", distance: metres * UNITS_PER_METRE });
    const split = cascadeSplit({ ...VIEW, distance, cascades, tile: mapSize, anchor: CASCADE_LOG_ANCHOR });
    expect(split.lambda).toBe(lambda);
    expect(split.ends).toHaveLength(4);
    split.ends.forEach((end, index) => expect(end / UNITS_PER_METRE).toBeCloseTo(ends[index]!, 1));
  });

  it("ends the first cascade no farther than half way, in the logarithm, to the second's end where a far near plane keeps the log split over a short range", () => {
    // Hand-derived: the log split's ends are 2 · 16.5^((i + 1) / 4) m; half way between its first two, 2 · 16.5^(3 / 8).
    // 1.445 times the first, 5.82 m, would lie past the mix's 5.73, and the split would fall back to it.
    const { firstEnd, ends } = cascadeSplit({ ...VIEW, near: 1.99 * UNITS_PER_METRE, distance: 33 * UNITS_PER_METRE, cascades: 4, tile: 2048, anchor: CASCADE_LOG_ANCHOR });
    expect(firstEnd! / UNITS_PER_METRE).toBeCloseTo(5.722, 2);
    expect(ends[1]! / UNITS_PER_METRE).toBeCloseTo(8.124, 2);
  });

  it("leaves a single cascade's end", () => {
    expect(cascadeSplit({ ...VIEW, distance: 5000, cascades: 1, tile: 1024, anchor: 200 })).toMatchObject({ firstEnd: null, ends: [5000] });
  });

  it.each<[string, Partial<CascadeSplitInput>]>([
    ["an orthographic camera", { fov: null }],
    // k² · q = 0.093 · 3.97 < 1.2: cascade 0's sphere would not reach back to the eye.
    ["a narrow view", { fov: 0.3, aspect: 1 }],
    ["an anchor at or before the near plane", { near: 400 }],
    ["an anchor beyond the shadow distance", { distance: 300 }],
    // Over 40 m the anchored first cascade would end at 12.6 m, the mix's at 7.4 m.
    ["a short range, where the log split's first cascade ends later", { far: 4000, cascades: 2 }],
  ])("keeps Babylon's mix from the near plane for %s", (_, change) => {
    const split = cascadeSplit({ ...VIEW, distance: 25_000, cascades: 3, tile: 2048, anchor: 400, ...change });
    expect(split).toMatchObject({ minDistance: 0, lambda: 0.7 });
  });

  it("splits up to the camera's far plane when the shadow distance lies beyond it, and up to the distance when the far plane is infinite", () => {
    const base = { ...VIEW, cascades: 2, tile: 1024, anchor: 400 };
    expect(cascadeSplit({ ...base, far: 10_000, distance: 25_000 }).ends.at(-1)).toBeCloseTo(10_000, 7);
    const infinite = cascadeSplit({ ...base, cascades: 3, far: 0, distance: 25_000 });
    infinite.ends.forEach((end, index) => expect(end).toBeCloseTo([2293.8, 6299.6, 25_000][index]!, 0));
    expect(infinite.minDistance).toBeCloseTo((400 - 10) / (25_000 - 10), 12);
  });
});

const engines: NullEngine[] = [];
afterEach(() => {
  for (const engine of engines.splice(0)) engine.dispose();
});

/** A scene whose sun the controller draws as a three-cascade atlas map over 250 m at `profile`, or as `profile` itself does. */
function sunScene(profile: ShadowProfile, mode = Camera.PERSPECTIVE_CAMERA, firstCascadeScale: 1 | 2 = 1, asAuthored = false) {
  const engine = new NullEngine({ renderWidth: 512, renderHeight: 256, textureSize: 256, deterministicLockstep: false, lockstepMaxSteps: 1 });
  engines.push(engine);
  Object.assign(engine.getCaps(), { maxTexturesImageUnits: 16, maxTextureSize: asAuthored ? 8192 : 4096, textureHalfFloatRender: true });
  engine._features.supportCSM = true;
  engine._features.supportShadowSamplers = true;
  const scene = new Scene(engine);
  const camera = new UniversalCamera("camera", new Vector3(0, 200, -1000), scene);
  camera.fov = 0.8;
  camera.minZ = 10;
  camera.maxZ = 100_000;
  camera.mode = mode;
  scene.activeCamera = camera;
  updateSceneRenderingSettings(scene, {
    shadows: normalizeShadowSettings(asAuthored ? { profile } : { profile, mapSize: 1024, cascades: 3, distance: 25_000, autoBias: false, firstCascadeScale }),
  });
  const light = new DirectionalLight("sun", new Vector3(0.3, -1, 0.4), scene);
  const controller = sceneShadowController(scene);
  controller.register(light, true);
  controller.sync();
  scene.render();
  const generator = controller.generator(light) as AtlasCascadedShadowGenerator;
  return { scene, camera, generator, engine: engine as AbstractEngine };
}

describe("the sun's drawn cascades", () => {
  it("are Babylon's split with the log anchor, ending where cascadeSplit says", () => {
    const { generator } = sunScene("medium");
    expect(generator).toBeInstanceOf(CascadedShadowGenerator);
    expect(generator.lambda).toBe(1);
    // Babylon's own `_viewSpaceFrustumsZ`, as the map last bound.
    generator.cascadeEnds.forEach((end, index) => expect(end).toBeCloseTo([1445, 5000, 25_000][index]!, 0));
    generator.cascadeLengths.forEach((length, index) => expect(length).toBeCloseTo([1245, 3555, 20_000][index]!, 0));
    // Its stabilized cascade boxes give the texel densities the helper predicts for this 2:1 view, each over its own
    // tile: Medium's last cascade has half the edge.
    const predicted = cascadeSplit({ fov: 0.8, aspect: 2, near: 10, far: 100_000, distance: 25_000, cascades: 3, tile: 1024, anchor: 200 });
    // Within 0.1%: Babylon rounds a stabilized radius up to 1/16 unit, a centimetre's sixteenth, which no longer hides
    // the float32 noise of the frustum corners it unprojects (at metre scale a sixteenth of a metre did).
    generator.cascadeDensity.forEach((cascade, index) =>
      expect(Math.abs(cascade.texelsPerMetre / (predicted.texelsPerMetre[index]! * [1, 1, 0.5][index]!) - 1)).toBeLessThan(1e-3));
  });

  // Close-up shadows are drawn in the first cascade, where a texel is largest on screen.
  it("draw a High sun's first cascade at twice the map size over the same slice as Medium's with twice the texels per metre", () => {
    const medium = sunScene("medium").generator;
    const high = sunScene("high", Camera.PERSPECTIVE_CAMERA, 2).generator;
    expect(high.cascadeEnds).toEqual(medium.cascadeEnds);
    expect(high.tiles.map((tile) => tile.size)).toEqual([2048, 1024, 512]);
    const ratios = high.cascadeDensity.map((cascade, index) => cascade.texelsPerMetre / medium.cascadeDensity[index]!.texelsPerMetre);
    ratios.forEach((ratio, index) => expect(ratio).toBeCloseTo([2, 1, 1][index]!, 6));
  });

  it("keep Babylon's near-uniform mix for an orthographic camera", () => {
    const { generator } = sunScene("medium", Camera.ORTHOGRAPHIC_CAMERA);
    expect(generator.lambda).toBe(0.7);
    expect(generator.minDistance).toBe(0);
  });

  it("split at Low as at Medium, so its first cascade is as sharp up close for the same map size", () => {
    const low = sunScene("low").generator, medium = sunScene("medium").generator;
    expect(low.cascadeEnds).toEqual(medium.cascadeEnds);
    // Low's last cascade keeps the full tile: at half of it a cable's shadow breaks into dots.
    low.cascadeDensity.forEach(({ texelsPerMetre }, index) =>
      expect(texelsPerMetre / medium.cascadeDensity[index]!.texelsPerMetre).toBeCloseTo([1, 1, 2][index]!, 6));
  });

  it("keep their splits and cascade sizes while the camera moves, so stabilized cascades do not shimmer", () => {
    const { scene, camera, generator } = sunScene("high");
    const ends = [...generator.cascadeEnds];
    const widths = generator.cascadeDensity.map((cascade) => cascade.texelsPerMetre);
    for (let frame = 0; frame < 30; frame++) {
      camera.position.x += 1;
      camera.rotation.y += 0.002;
      scene.render();
      expect(generator.cascadeEnds).toEqual(ends);
      // Babylon rounds a stabilized radius up to 1/16 unit, which float noise in the far corners can flip by one step.
      generator.cascadeDensity.forEach((cascade, index) =>
        expect(Math.abs(cascade.texelsPerMetre / widths[index]! - 1)).toBeLessThan(1e-3));
    }
  });

  it("are read as far out as each one's filter widens, by the caster inset and the screen shadows' thickness alike", () => {
    const { scene, camera, generator } = sunScene("medium");
    const reaches = [0, 1, 2].map((index) => shadowCascadeReach(generator, index));
    // The second widens as far as a filter does, for the third at half size; the last keeps the kernel's own reach.
    expect(reaches[1]).toBeCloseTo(6.25, 6);
    expect(reaches[2]).toBe(4);
    const { caps } = screenShadowThicknessCaps(scene.lights[0] as DirectionalLight, camera)!;
    generator.cascadeDensity.forEach(({ texelsPerMetre }, index) => expect(caps[index]).toBeCloseTo(reaches[index]! / texelsPerMetre * 100, 4));
    const smooth = {};
    markSmoothNormalShadowCaster(smooth);
    expect(casterNormalBias(smooth, 0, 2, reaches[1])).toBeCloseTo(12.5, 6);
  });

  // Per cascade, from which view depth a lit pixel takes how many reads at a shadow's edge, and how many off it: a kernel of
  // 3, 5 or 7 texels 4/4, 9/5 or 21/5; from 85% of the end 9/5, or 16/8 once the filter is wider than 7 texels; and over the last
  // tenth of the length the next cascade's four besides, at an edge alone, or for every pixel where the filter would have to widen to more than
  // 10.5 texels to be as soft as the next one.
  it.each<[ShadowProfile, string[][]]>([
    ["low", [
      ["0.0 m: 9/5", "7.4 m: 9/5", "7.8 m: 13/5", "8.7 m: 20/8"],
      ["8.7 m: 4/4", "18.7 m: 9/5", "20.5 m: 16/8", "20.7 m: 20/12"],
      ["22.0 m: 4/4"],
    ]],
    ["medium", [
      ["0.0 m: 9/5", "7.2 m: 9/5", "7.9 m: 13/5"],
      ["8.5 m: 4/4", "14.7 m: 9/5", "16.1 m: 16/8", "16.4 m: 20/12"],
      ["17.3 m: 4/4", "43.3 m: 9/5", "47.6 m: 13/5", "48.7 m: 20/8"],
      ["51.0 m: 4/4"],
    ]],
    ["high", [
      ["0.0 m: 21/5", "8.2 m: 9/5", "8.9 m: 13/5"],
      ["9.7 m: 4/4", "19.0 m: 9/5", "20.9 m: 16/8", "21.1 m: 20/8"],
      ["22.4 m: 4/4", "63.6 m: 9/5", "69.5 m: 13/9", "69.6 m: 20/12"],
      ["74.8 m: 4/4"],
    ]],
    ["ultra", [
      ["0.0 m: 21/5", "9.2 m: 9/5", "10.0 m: 13/5", "10.6 m: 20/8"],
      ["10.9 m: 4/4", "24.0 m: 9/5", "26.3 m: 16/8", "26.5 m: 20/12"],
      ["28.3 m: 4/4", "90.4 m: 9/5", "98.6 m: 13/9", "99.0 m: 20/12"],
      ["106.4 m: 4/4"],
    ]],
  ])("report a pixel's reads in each band of view depth at %s", (profile, expected) => {
    const { generator } = sunScene(profile, Camera.PERSPECTIVE_CAMERA, 1, true);
    expect(shadowViewFetches(generator).map(({ bands }) => bands.map(({ from, edge, clear }) => `${(from / UNITS_PER_METRE).toFixed(1)} m: ${edge}/${clear}`))).toEqual(expected);
  });

  it("are read for every pixel of a strip whose filter cannot widen as far as the next one is soft, but only at an edge with `shadowdebug cappedskip` on", () => {
    const { scene } = sunScene("medium", Camera.PERSPECTIVE_CAMERA, 1, true);
    const controller = sceneShadowController(scene);
    const strips = () => lightsDebugText({ shadowLights: shadowLightDiagnostics(scene, controller) } as RenderDiagnostics)!.match(/\d+\/\d+ from [\d.]+ m(?=\))/g);
    // The third cascade, at half size, is six times as coarse as the second, whose filter would have to widen to 18 texels.
    const started = ["13/5 from 7.9 m", "20/12 from 16.4 m", "20/8 from 48.7 m"];
    expect(strips()).toEqual(started);
    expect(shadowDebugFingerprint(scene)).toBe("none");
    expect(controller.setDebug("cappedskip", false)).toBe(false);
    expect(controller.setDebug("cappedskip", true)).toBe(true);
    expect(strips()).toEqual(["13/5 from 7.9 m", "20/8 from 16.4 m", "20/8 from 48.7 m"]);
    expect(shadowDebugFingerprint(scene)).toBe("cappedskip");
    expect(controller.setDebug("cappedskip", false)).toBe(true);
    expect(strips()).toEqual(started);
    expect(shadowDebugFingerprint(scene)).toBe("none");
  });

  it("are read four times a lookup in CEL, whatever the filter, and twice that where two mix", () => {
    const { scene, generator } = sunScene("medium", Camera.PERSPECTIVE_CAMERA, 1, true);
    updateSceneRenderingSettings(scene, { mode: "cel" });
    const text = () => lightsDebugText({ shadowLights: shadowLightDiagnostics(scene, sceneShadowController(scene)) } as RenderDiagnostics)!.replaceAll(/@ \d+\/m/g, "@");
    const expected = "cascades 8.5 m @, reads 4/4 (8/8 from 7.9 m), 17.3 m @, reads 4/4 (8/8 from 16.4 m), 51.0 m @, reads 4/4 (8/8 from 47.6 m), 150.0 m @, reads 4/4";
    expect(text()).toContain(expected);
    const capture = captureShadowDiagnostics(scene).lights[0]!.generator!;
    expect(capture.textureFetches).toEqual([4, 4, 4, 4]);
    expect(capture.projections.map(({ widensAt }) => widensAt)).toEqual([null, null, null, null]);
    generator.useContactHardeningShadow = true;
    expect(text()).toContain(expected);
  });

  it("are reported per cascade in the Lights debug text and the shadow capture", () => {
    const { scene, generator } = sunScene("medium");
    const [first] = generator.cascadeDensity;
    const { projections: capture, textureFetches } = captureShadowDiagnostics(scene).lights[0]!.generator!;
    // From 85% of the first two's ends (1445 and 5000 cm) on; the last never widens.
    expect(textureFetches).toEqual([9, 4, 4]);
    [1228.3, 4250].forEach((depth, index) => expect(capture[index]!.widensAt).toBeCloseTo(depth, 0));
    expect(capture[2]!.widensAt).toBeNull();
    expect(capture.map(({ reads }) => reads!.map(({ edge, clear }) => [edge, clear]))).toEqual([
      [[9, 5], [9, 5], [13, 5], [20, 8]], [[4, 4], [9, 5], [13, 9], [20, 12]], [[4, 4]],
    ]);
    expect(capture.map((projection) => projection.cascadeEnd)).toEqual([...generator.cascadeEnds]);
    expect(capture[0]!.texelsPerMetre).toBeCloseTo(first!.texelsPerMetre, 4);
    const shadowLights = shadowLightDiagnostics(scene, sceneShadowController(scene));
    const text = lightsDebugText({ shadowLights } as RenderDiagnostics);
    expect(text).toContain(`cascades 14.4 m @ ${Math.round(first!.texelsPerMetre)}/m, reads 9/5 (9/5 from 12.3 m, 13/5 from 13.2 m, 20/8 from 13.4 m), 50.0 m @ `);
    // Contact Hardening's search and compare taps, which do not widen.
    generator.useContactHardeningShadow = true;
    expect(generator.usePercentageCloserFiltering).toBe(false);
    expect(shadowLightDiagnostics(scene, sceneShadowController(scene))[0]!.cascades.map(({ bands, widensAt }) => [bands.map(({ edge, clear }) => [edge, clear]), widensAt]))
      .toEqual([[[[48, 16], [96, 32]], null], [[[48, 16], [96, 32]], null], [[[48, 16]], null]]);
    const contact = captureShadowDiagnostics(scene).lights[0]!.generator!;
    expect(contact.textureFetches).toEqual([48, 48, 48]);
    expect(contact.projections.map(({ widensAt }) => widensAt)).toEqual([null, null, null]);
  });
});
