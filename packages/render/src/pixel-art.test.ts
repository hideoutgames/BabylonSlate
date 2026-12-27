import { afterEach, describe, expect, it } from "vitest";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { normalizeRenderEffectsSettings, normalizeRenderingQuality, pixelArtGrid, qualityPresetPatch } from "@haptic/core";
import { applyProjectionOverscan, beginProjectionOverscan, endProjectionOverscan, projectionOverscan } from "./pixel-art-overscan";
import {
  allowSceneScreenShadows, sceneLodDistanceScale, sceneMultisampleCount, scenePixelArt, sceneRenderingSettings, sceneTextureLodBias,
  setScenePixelArtDrawing, setScenePixelArtGrid, setScenePixelArtShown, updateSceneRenderingSettings,
} from "./render-settings";
import { planSceneEffects, planWithoutScreenEffects, sceneEffectsKey, type SceneEffectsPixelArtPlan } from "./scene-effects";
import { sceneViewRenderSize, setSceneWorldRenderSize } from "./scene-output-scale";
import { createSnapshotSceneBinding } from "./snapshot-binding";
import { snapPlayCameraToPixelGrid } from "./snapshot-illumination";

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });
function fixture(width = 1920, height = 1080) {
  const engine = new NullEngine({ renderWidth: width, renderHeight: height, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 });
  engines.push(engine);
  return new Scene(engine);
}
/** A world view's Scene, as the editor viewport's and Play's are marked. */
function worldView(width?: number, height?: number) {
  const scene = fixture(width, height);
  allowSceneScreenShadows(scene, () => false);
  return scene;
}

describe("Pixel Art in the effects plan", () => {
  const effects = normalizeRenderEffectsSettings({ upscaling: { enabled: true, renderScale: 0.5 } });
  const pixelArt: SceneEffectsPixelArtPlan = { height: 240, samples: 3, resolve: "final", style: "screen" };

  it("makes a plan by itself, and leaves FSR out of it: the picture's size is its own", () => {
    expect(planSceneEffects(normalizeRenderEffectsSettings(undefined), "pbr", true)).toBeNull();
    expect(planSceneEffects(normalizeRenderEffectsSettings(undefined), "pbr", true, { pixelArt })).toMatchObject({ pixelArt, upscale: null, fxaa: false });
    expect(planSceneEffects(effects, "pbr", true)?.upscale).toMatchObject({ renderScale: 0.5 });
    expect(planSceneEffects(effects, "pbr", true, { pixelArt })?.upscale).toBeNull();
  });

  it("stays when the session turns post-processing off, with nothing else", () => {
    const bloom = normalizeRenderEffectsSettings({ bloom: { enabled: true }, colorPipeline: { mode: "sceneLinear" } });
    expect(planSceneEffects(bloom, "pbr", false)).toBeNull();
    expect(planSceneEffects(bloom, "pbr", false, { pixelArt })).toEqual({
      sceneLinear: false, bloom: null, imageProcessing: null, fxaa: false, ambientOcclusion: null, reflections: null,
      volumetricLighting: null, upscale: null, screenShadows: null, pixelArt,
    });
  });

  it("is not part of a view another view shows", () => {
    const plan = planSceneEffects(normalizeRenderEffectsSettings({ colorPipeline: { mode: "sceneLinear" } }), "pbr", true, { pixelArt });
    expect(plan?.pixelArt).toEqual(pixelArt);
    expect(planWithoutScreenEffects(plan)).toMatchObject({ sceneLinear: true });
    expect(planWithoutScreenEffects(plan)?.pixelArt).toBeUndefined();
    // Nothing else left: no plan.
    expect(planWithoutScreenEffects(planSceneEffects(normalizeRenderEffectsSettings(undefined), "pbr", true, { pixelArt }))).toBeNull();
  });

  it("rebuilds the chain for another height, sample count, style or way of choosing, and for nothing else", () => {
    const key = (art?: SceneEffectsPixelArtPlan) => sceneEffectsKey(effects, "pbr", true, { pixelArt: art });
    const keys = [key(), key(pixelArt), key({ ...pixelArt, height: 180 }), key({ ...pixelArt, samples: 4 }), key({ ...pixelArt, resolve: "average" }), key({ ...pixelArt, style: "world" })];
    expect(new Set(keys).size).toBe(6);
    expect(key({ ...pixelArt })).toBe(key(pixelArt));
    expect(sceneEffectsKey(effects, "pbr", false, { pixelArt })).not.toBe(sceneEffectsKey(effects, "pbr", false));
  });
});

describe("a Scene's Pixel Art", () => {
  const project = { pixelArt: { enabled: true, style: "world" as const, height: 180, outlinesEnabled: true, outlineColor: [1, 0, 0] as [number, number, number],
    outlineWidth: 2, outlineSurfaceTint: 0, outlineDistanceFadeEnabled: false, outlineFadeStart: 5000, outlineFadeEnd: 10000 } };

  it("draws in a world view only: a preview's or a thumbnail's Scene with the same settings draws as without", () => {
    const preview = fixture();
    updateSceneRenderingSettings(preview, project);
    expect(scenePixelArt(preview)).toBeNull();
    expect(sceneRenderingSettings(preview).effectsPlan).toBeNull();
    const world = worldView();
    updateSceneRenderingSettings(world, project);
    expect(scenePixelArt(world)).toMatchObject({ enabled: true, height: 180 });
    expect(sceneRenderingSettings(world).effectsPlan?.pixelArt).toEqual({ height: 180, samples: 3, resolve: "final", style: "world" });
  });

  it("takes a Scene's fields over the project's, and the device's sample count", () => {
    const world = worldView();
    updateSceneRenderingSettings(world, { ...project, quality: normalizeRenderingQuality(qualityPresetPatch("low")) }, undefined, undefined, undefined, undefined, { height: 120 });
    expect(scenePixelArt(world)).toMatchObject({ height: 120, outlineWidth: 2 });
    expect(sceneRenderingSettings(world).effectsPlan?.pixelArt).toEqual({ height: 120, samples: 2, resolve: "final", style: "world" });
    updateSceneRenderingSettings(world, undefined, undefined, undefined, undefined, undefined, { enabled: false });
    expect(scenePixelArt(world)).toBeNull();
    // Low draws MSAA's FXAA again, and no Pixel Art.
    expect(sceneRenderingSettings(world).effectsPlan).toMatchObject({ fxaa: true });
    expect(sceneRenderingSettings(world).effectsPlan?.pixelArt).toBeUndefined();
  });

  it("turns MSAA and FXAA off, and leaves every other view of the Scene the plan it has without it", () => {
    const world = worldView();
    world.getEngine().getCaps().maxMSAASamples = 4;
    const quality = normalizeRenderingQuality(qualityPresetPatch("high"));
    updateSceneRenderingSettings(world, { quality, antiAliasing: { method: "msaa" } });
    expect(sceneMultisampleCount(world)).toBe(4);
    updateSceneRenderingSettings(world, { ...project, quality, antiAliasing: { method: "msaa" } });
    expect(sceneMultisampleCount(world)).toBe(1);
    updateSceneRenderingSettings(world, { ...project, quality, antiAliasing: { method: "fxaa" } });
    const state = sceneRenderingSettings(world);
    expect(state.effectsPlan).toMatchObject({ fxaa: false, pixelArt: { height: 180 } });
    // A capture or a mirror of the same Scene: FXAA as the tier draws it, and no Pixel Art.
    expect(state.plainEffectsPlan).toMatchObject({ fxaa: true });
    expect(state.plainEffectsPlan?.pixelArt).toBeUndefined();
  });

  it("is hidden by an editor view's switch without changing what is authored", () => {
    const world = worldView();
    updateSceneRenderingSettings(world, project);
    const drawn = sceneRenderingSettings(world).effectsKey;
    setScenePixelArtShown(world, false);
    expect(scenePixelArt(world)).toBeNull();
    expect(sceneRenderingSettings(world).pixelArt.enabled).toBe(true);
    expect(sceneRenderingSettings(world).effectsKey).not.toBe(drawn);
    setScenePixelArtShown(world, true);
    expect(sceneRenderingSettings(world).effectsKey).toBe(drawn);
  });

  it("biases textures and chooses coarser levels of detail for its own view alone: the Scene's shadow maps, captures and Mirrors draw as without it", () => {
    const world = worldView();
    updateSceneRenderingSettings(world, { ...project, quality: normalizeRenderingQuality({ textures: { lodBias: 1 }, geometry: { lodDistanceScale: 2 } }) });
    const state = sceneRenderingSettings(world);
    const camera = new FreeCamera("game", new Vector3(0, 0, -10), world), capture = new FreeCamera("capture", new Vector3(0, 0, -10), world);
    expect([sceneTextureLodBias(world), sceneLodDistanceScale(world, camera)]).toEqual([1, 2]);
    // 180 rows of 4 samples where the view draws 1080 without the mode: two thirds of the rows.
    setScenePixelArtGrid(world, pixelArtGrid({ width: 1920, height: 1080 }, 180, 4), 1080, camera);
    // The tier's own values stand for every reader that is not the picture's view.
    expect([state.textureLodBias, state.lodDistanceScale]).toEqual([1, 2]);
    expect(sceneLodDistanceScale(world, camera)).toBeCloseTo(2 * 720 / 1080, 9);
    expect(sceneLodDistanceScale(world, capture)).toBe(2);
    expect(sceneLodDistanceScale(world, null)).toBe(2);
    // Textures take the picture's levels only while its own passes draw: two more for 4 samples a side.
    expect(sceneTextureLodBias(world)).toBe(1);
    setScenePixelArtDrawing(world, true);
    expect(sceneTextureLodBias(world)).toBe(3);
    setScenePixelArtDrawing(world, false);
    expect(sceneTextureLodBias(world)).toBe(1);
    // A quality change keeps the grid's share.
    updateSceneRenderingSettings(world, { ...project, quality: normalizeRenderingQuality({ textures: { lodBias: 0 }, geometry: { lodDistanceScale: 1 } }) });
    expect(sceneLodDistanceScale(world, camera)).toBeCloseTo(720 / 1080, 9);
    setScenePixelArtDrawing(world, true);
    expect(sceneTextureLodBias(world)).toBe(2);
    // Never finer than without the mode, and nothing left once the view draws no grid, also in the middle of a frame.
    setScenePixelArtGrid(world, pixelArtGrid({ width: 320, height: 180 }, 180, 2), 180, camera);
    expect(sceneLodDistanceScale(world, camera)).toBe(1);
    setScenePixelArtGrid(world, null);
    expect([sceneTextureLodBias(world), sceneLodDistanceScale(world, camera)]).toEqual([0, 1]);
    setScenePixelArtDrawing(world, true);
    expect(sceneTextureLodBias(world)).toBe(0);
  });

  it("reports the picture's samples as the size the world renders at", () => {
    const world = worldView(1920, 1080);
    expect(sceneViewRenderSize(world, null)).toEqual({ width: 1920, height: 1080 });
    setSceneWorldRenderSize(world, { width: 1536, height: 864 });
    expect(sceneViewRenderSize(world, null)).toEqual({ width: 1536, height: 864 });
    setSceneWorldRenderSize(world, null);
    expect(sceneViewRenderSize(world, null)).toEqual({ width: 1920, height: 1080 });
  });
});

describe("the projection while a Pixel Art picture draws", () => {
  // 2360 x 1640 output, 7 output pixels a game pixel: 338 x 235 game pixels, 2366 x 1645 output pixels of picture.
  const output = { width: 2360, height: 1640 };
  const grid = pixelArtGrid(output, 240, 3);

  it("needs none where the game pixel divides the output", () => {
    expect(projectionOverscan({ width: 1920, height: 1080 }, pixelArtGrid({ width: 1920, height: 1080 }, 216, 4))).toBeNull();
    expect(projectionOverscan(output, grid)).toEqual({ shareX: 2360 / 2366, shareY: 1640 / 1645, aspect: 2360 / 1640 });
  });

  /** Where a point lands in the picture, in output pixels from its top left corner. */
  const drawn = (projection: Matrix, point: Vector3) => {
    const clip = Vector3.TransformCoordinates(point, projection);
    return { x: (clip.x * 0.5 + 0.5) * grid.width * grid.pixel, y: (0.5 - clip.y * 0.5) * grid.height * grid.pixel };
  };
  /** Where the game's own projection puts it on the output. */
  const expected = (projection: Matrix, point: Vector3) => {
    const clip = Vector3.TransformCoordinates(point, projection);
    return { x: (clip.x * 0.5 + 0.5) * output.width, y: (0.5 - clip.y * 0.5) * output.height };
  };
  // Compared to a hundredth of an output pixel: Babylon's matrices hold 32-bit floats.
  const points = [new Vector3(0, 0, 50), new Vector3(-30, 20, 50), new Vector3(30, -20, 50), new Vector3(7, 3, 400)];

  it("puts every point on the output pixel the game's projection gives it, for a lens with the output's aspect", () => {
    const own = Matrix.PerspectiveFovLH(0.8, output.width / output.height, 1, 1000);
    const wide = own.clone();
    const m = [...wide.m];
    // An authored lens keeps the output's aspect whatever target is bound: the picture's aspect is not its own.
    applyProjectionOverscan(m, projectionOverscan(output, grid)!, true, true, grid.width / grid.height);
    Matrix.FromArrayToRef(m, 0, wide);
    for (const point of points) {
      expect(drawn(wide, point).x).toBeCloseTo(expected(own, point).x, 2);
      expect(drawn(wide, point).y).toBeCloseTo(expected(own, point).y, 2);
    }
  });

  it("does so for a lens that follows its target's aspect, as an editor camera's does", () => {
    const own = Matrix.PerspectiveFovLH(0.8, output.width / output.height, 1, 1000);
    const pictureAspect = grid.width / grid.height;
    const wide = Matrix.PerspectiveFovLH(0.8, pictureAspect, 1, 1000);
    const m = [...wide.m];
    applyProjectionOverscan(m, projectionOverscan(output, grid)!, true, true, pictureAspect);
    Matrix.FromArrayToRef(m, 0, wide);
    for (const point of points) {
      expect(drawn(wide, point).x).toBeCloseTo(expected(own, point).x, 2);
      expect(drawn(wide, point).y).toBeCloseTo(expected(own, point).y, 2);
    }
  });

  it("does so for an orthographic view, whose bounds are the output's", () => {
    const own = Matrix.OrthoOffCenterLH(-80, 80, -45, 45, 1, 1000);
    const wide = own.clone();
    const m = [...wide.m];
    applyProjectionOverscan(m, projectionOverscan(output, grid)!, false, true, grid.width / grid.height);
    Matrix.FromArrayToRef(m, 0, wide);
    for (const point of points) {
      expect(drawn(wide, point).x).toBeCloseTo(expected(own, point).x, 2);
      expect(drawn(wide, point).y).toBeCloseTo(expected(own, point).y, 2);
    }
  });

  it("holds on a camera only between its begin and its end", () => {
    const scene = fixture(output.width, output.height);
    const camera = new FreeCamera("camera", new Vector3(0, 0, -10), scene);
    const own = camera.getProjectionMatrix(true).clone();
    beginProjectionOverscan(camera, projectionOverscan(output, grid)!);
    const wide = camera.getProjectionMatrix().clone();
    expect(wide.equals(own)).toBe(false);
    for (const point of points) expect(drawn(wide, point).x).toBeCloseTo(expected(own, point).x, 2);
    // A recomputation in between (another target, another range) is widened as well.
    expect(camera.getProjectionMatrix(true).equals(wide)).toBe(true);
    endProjectionOverscan(camera);
    expect(camera.getProjectionMatrix().equals(own)).toBe(true);
    // A still camera's frames draw with one projection, bracket after bracket: equal frames, which a view holds.
    for (let frame = 0; frame < 3; frame++) {
      beginProjectionOverscan(camera, projectionOverscan(output, grid)!);
      expect([...camera.getProjectionMatrix().m]).toEqual([...wide.m]);
      endProjectionOverscan(camera);
      expect([...camera.getProjectionMatrix().m]).toEqual([...own.m]);
    }
  });
});

describe("Pixel-Perfect Mode's camera snap", () => {
  it("rounds an orthographic camera's place to the pixel grid and leaves a perspective camera where the game put it", () => {
    const scene = fixture();
    const binding = { ...createSnapshotSceneBinding(), pixelPerfect: true, pixelsPerUnit: 100 };
    const camera = new FreeCamera("camera", new Vector3(1.2345, -0.4567, -10), scene);
    scene.activeCamera = camera;
    snapPlayCameraToPixelGrid(scene, binding);
    expect(camera.position.asArray()).toEqual([1.2345, -0.4567, -10]);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    snapPlayCameraToPixelGrid(scene, binding);
    expect(camera.position.x).toBeCloseTo(1.23, 9);
    expect(camera.position.y).toBeCloseTo(-0.46, 9);
  });
});
