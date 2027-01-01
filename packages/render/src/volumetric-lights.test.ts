import type { Camera } from "@babylonjs/core/Cameras/camera";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { Scene } from "@babylonjs/core/scene";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { DEFAULT_RENDER_EFFECTS, fogVolumeBindings, identitySerializedTransform, type VolumetricLightingSettings } from "@haptic/core";
import { expect, it, vi } from "vitest";
import { selectFogVolumes, upsertFogVolumes } from "./fog-volumes";
import { hapticLightBuffer } from "./haptic-lights";
import { syncSceneLighting } from "./scene-lighting";
import { createAtlasCascadedShadowGenerator, createAtlasShadowGenerator, shadowAtlasTexture } from "./shadow-atlas";
import {
  bindVolumetricLights,
  createVolumetricSlots,
  fillVolumetricSlots,
  type VolumeLight,
  type VolumeShadow,
} from "./volumetric-lights";

const NONE: VolumeShadow = { kind: "none", cascades: 0, first: 0 };

/** The lights taking part, in slot order. */
function selectVolumetricLights(scene: Scene, camera: Camera, settings: VolumetricLightingSettings): VolumeLight[] {
  const slots = createVolumetricSlots();
  fillVolumetricSlots(slots, scene, camera, settings);
  return slots.lights.slice(0, slots.count) as VolumeLight[];
}

it("bounds contributors and follows parent transforms", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const camera = new FreeCamera("camera", Vector3.Zero(), scene);
    camera.getViewMatrix();
    const sun = new DirectionalLight("sun", Vector3.Down(), scene);
    const near = new PointLight("near", new Vector3(1, 0, 0), scene);
    const child = new SpotLight(
      "parented",
      new Vector3(2, 0, 0),
      Vector3.Down(),
      1,
      1,
      scene,
    );
    const far = new PointLight("far", new Vector3(100, 0, 0), scene);
    far.range = 2;
    // A Fog Volume bound out to 99 m keeps the far light lighting it.
    const reached = createVolumetricSlots();
    fillVolumetricSlots(reached, scene, camera, { ...DEFAULT_RENDER_EFFECTS.volumetricLighting, enabled: true, maxLights: 4, maxDistance: 10 }, 99);
    expect(reached.lights.slice(0, reached.count)).toContain(far);
    const parent = new TransformNode("moving parent", scene);
    child.parent = parent;
    const settings = {
      ...DEFAULT_RENDER_EFFECTS.volumetricLighting,
      enabled: true,
      maxLights: 3,
      maxDistance: 10,
    };
    expect(selectVolumetricLights(scene, camera, settings)).toEqual([
      sun,
      near,
      child,
    ]);
    expect(
      selectVolumetricLights(scene, camera, { ...settings, maxLights: 2 }),
    ).toEqual([sun, near]);
    parent.setEnabled(false);
    expect(selectVolumetricLights(scene, camera, settings)).toEqual([
      sun,
      near,
    ]);
    parent.setEnabled(true);
    parent.position.x = 100;
    child.range = 2;
    expect(selectVolumetricLights(scene, camera, settings)).toEqual([
      sun,
      near,
    ]);
    near.setEnabled(false);
    expect(selectVolumetricLights(scene, camera, settings)).toEqual([sun]);
    scene.lightsEnabled = false;
    expect(selectVolumetricLights(scene, camera, settings)).toEqual([]);
    child.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("gives no slot to a lamp that reaches no Fog Volume, unless there is scene-wide fog", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const camera = new FreeCamera("camera", Vector3.Zero(), scene);
    camera.maxZ = 10_000;
    const lamp = <T extends PointLight | SpotLight>(light: T, range: number): T => { light.range = range; return light; };
    // Nearer the camera than the volume, a box of 400 at 3000: beside and before it, and a spot light turned away from it.
    for (let index = 0; index < 4; index++) lamp(new PointLight(`near ${index}`, new Vector3(index * 100, 0, 500), scene), 200);
    lamp(new SpotLight("turned away", new Vector3(0, 0, 2700), new Vector3(0, 0, -1), Math.PI / 3, 1, scene), 2000);
    lamp(new PointLight("past its corner", new Vector3(350, 350, 3000), scene), 200);
    lamp(new PointLight("inside", new Vector3(0, 0, 3000), scene), 1000);
    lamp(new SpotLight("aimed at it", new Vector3(0, 0, 2000), new Vector3(0, 0, 1), Math.PI / 6, 1, scene), 1000);
    new DirectionalLight("sun", Vector3.Down(), scene);
    const node = new TransformNode("fog", scene);
    node.position.z = 3000;
    upsertFogVolumes(scene, "fog", node, fogVolumeBindings([{ id: "volume", classId: "FogVolumeComponent",
      properties: { size: [400, 400, 400], density: 0.002 }, parentId: null, transform: identitySerializedTransform() }]));
    const taking = (density: number) => {
      const slots = createVolumetricSlots();
      expect(selectFogVolumes(scene, camera)).toHaveLength(1);
      fillVolumetricSlots(slots, scene, camera, { ...DEFAULT_RENDER_EFFECTS.volumetricLighting, density, maxLights: 4 }, 4000);
      return slots.lights.slice(0, slots.count).map((light) => light!.name);
    };
    expect(taking(0)).toEqual(["sun", "inside", "aimed at it"]);
    expect(taking(0.00003)).toEqual(["sun", "near 0", "near 1", "near 2"]);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("keeps the slot order while selected lights cross in distance", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const camera = new FreeCamera("camera", Vector3.Zero(), scene);
    camera.getViewMatrix();
    const a = new PointLight("a", new Vector3(1, 0, 0), scene);
    const b = new PointLight("b", new Vector3(2, 0, 0), scene);
    const settings = { ...DEFAULT_RENDER_EFFECTS.volumetricLighting, enabled: true, maxLights: 2, maxDistance: 10 };
    expect(selectVolumetricLights(scene, camera, settings)).toEqual([a, b]);
    a.position.x = 3;
    expect(selectVolumetricLights(scene, camera, settings)).toEqual([a, b]);
    // Distance still chooses which lights take part.
    expect(selectVolumetricLights(scene, camera, { ...settings, maxLights: 1 })).toEqual([b]);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it.each([true, false])("gives the sun the first slot whatever the creation order (sun first: %s)", (sunFirst) => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", Vector3.Zero(), scene);
  camera.getViewMatrix();
  try {
    const sun = () => new DirectionalLight("sun", new Vector3(0, -1, 0.2), scene);
    if (sunFirst) sun();
    new PointLight("point", new Vector3(1, 0, 0), scene);
    new PointLight("other", new Vector3(2, 0, 0), scene);
    if (!sunFirst) sun();
    const settings = { ...DEFAULT_RENDER_EFFECTS.volumetricLighting, enabled: true, maxLights: 3, maxDistance: 10 };
    expect(selectVolumetricLights(scene, camera, settings).map((light) => light.name)).toEqual(["sun", "point", "other"]);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("lets go of the lights a smaller fill leaves out", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const camera = new FreeCamera("camera", Vector3.Zero(), scene);
    camera.getViewMatrix();
    const a = new PointLight("a", new Vector3(1, 0, 0), scene);
    const b = new PointLight("b", new Vector3(2, 0, 0), scene);
    const settings = { ...DEFAULT_RENDER_EFFECTS.volumetricLighting, enabled: true, maxLights: 2, maxDistance: 10 };
    const slots = createVolumetricSlots();
    fillVolumetricSlots(slots, scene, camera, settings);
    expect([slots.count, slots.lights[0], slots.lights[1]]).toEqual([2, a, b]);
    a.setEnabled(false);
    fillVolumetricSlots(slots, scene, camera, settings);
    expect([slots.count, slots.lights[0], slots.lights[1]]).toEqual([1, b, undefined]);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("binds each slot's views of the light block's atlas, and no map of its own", () => {
  const engine = new NullEngine();
  engine._features.supportCSM = true;
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", Vector3.Zero(), scene);
  try {
    const sun = new DirectionalLight("sun", new Vector3(0, -1, 0.2), scene);
    const spot = new SpotLight("spot", new Vector3(1, 3, 0), Vector3.Down(), Math.PI / 2, 2, scene);
    const point = new PointLight("point", new Vector3(-1, 2, 0), scene);
    new PointLight("unshadowed", new Vector3(0, 2, 1), scene);
    createAtlasCascadedShadowGenerator(sun, 512, 2, 2048);
    createAtlasShadowGenerator(spot, 512, 2048);
    createAtlasShadowGenerator(point, 256, 2048);
    syncSceneLighting(scene);
    const effect = {
      setFloat4: vi.fn(), setFloat2: vi.fn(), setFloat: vi.fn(), setTexture: vi.fn(), setDepthStencilTexture: vi.fn(),
      bindUniformBuffer: vi.fn(),
    };
    const slots = createVolumetricSlots();
    fillVolumetricSlots(slots, scene, camera, { ...DEFAULT_RENDER_EFFECTS.volumetricLighting, enabled: true, maxLights: 4, maxDistance: 10 });
    bindVolumetricLights(effect as unknown as Effect, scene, camera, slots, 4, { ...NONE });
    // [kind, views, first view]: the sun's two cascades from view 0, the spot light's view after them, the point
    // light's six faces after that; the unshadowed light none.
    expect(effect.setFloat4.mock.calls.filter(([name]) => String(name).startsWith("volumeShadow"))).toEqual([
      ["volumeShadow0", 3, 2, 0, 0], ["volumeShadow1", 1, 1, 4, 0], ["volumeShadow2", 2, 6, 5, 0], ["volumeShadow3", 0, 0, 0, 0],
    ]);
    expect(effect.bindUniformBuffer).toHaveBeenCalledExactlyOnceWith(hapticLightBuffer(scene).getBuffer(), "HapticLights");
    expect(effect.setDepthStencilTexture).toHaveBeenCalledExactlyOnceWith("hapticShadowAtlas", shadowAtlasTexture(scene));
    expect(effect.setTexture).not.toHaveBeenCalled();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
