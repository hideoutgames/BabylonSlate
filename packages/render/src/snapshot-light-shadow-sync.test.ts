import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Light } from "@babylonjs/core/Lights/light";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { normalizeShadowSettings } from "@haptic/core";
import { afterEach, expect, it, vi } from "vitest";
import { ForwardSceneFrameGraph } from "./framegraph-forward-scene";
import { sceneRenderingSettings, updateSceneRenderingSettings } from "./render-settings";
import { SceneShadowController, sceneShadowController } from "./shadow-controller";
import { ShadowMapRefresh } from "./shadow-map-refresh";
import { applyAssignMesh, applySnapshotToScene, createSnapshotSceneBinding, type AssignMeshCommand } from "./snapshot-apply";

type PlayLightProperties = NonNullable<AssignMeshCommand["light"]>;

const engines: NullEngine[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const engine of engines.splice(0)) engine.dispose();
});

const SHADOWED = 1;
const UNSHADOWED = 2;

/**
 * Play's world with two point lights built from `assignMesh` (slot 1 casting shadows, slot 2 not) over one caster,
 * drawn through the forward FrameGraph on a NullEngine with the shipped Engine's shadow features. `render` draws a
 * frame and returns how many of the atlas's faces it drew; `light` sends a light's whole `assignMesh` again, as a
 * script property write does.
 */
async function fixture() {
  const engine = new NullEngine();
  engines.push(engine);
  Object.assign(engine.getCaps(), { maxTexturesImageUnits: 16, maxTextureSize: 4096 });
  engine._features.supportCSM = true;
  engine._features.supportShadowSamplers = true;
  // The installed NullEngine omits the WebGL MRT hooks; complete only those GPU boundaries.
  vi.spyOn(engine, "buildTextureLayout").mockImplementation((enabled, backbuffer) =>
    backbuffer ? [0x0405] : enabled.map((value, index) => (value ? 0x8ce0 + index : 0)));
  vi.spyOn(engine, "bindAttachments").mockImplementation(() => {});
  vi.spyOn(engine, "restoreSingleAttachment").mockImplementation(() => {});
  vi.spyOn(engine, "restoreSingleAttachmentForRenderTarget").mockImplementation(() => {});
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 2, -7), scene);
  camera.setTarget(Vector3.Zero());
  scene.activeCamera = camera;
  updateSceneRenderingSettings(scene, {
    shadows: normalizeShadowSettings({ cascades: 1, localMapSize: 256, mapSize: 256, maxLocalLights: 2 }),
  });
  const caster = MeshBuilder.CreateBox("caster", {}, scene);
  const material = new StandardMaterial("opaque", scene);
  caster.material = material;
  const binding = createSnapshotSceneBinding();
  const props = new Map<number, PlayLightProperties>();
  const light = (slotId: number, change: Partial<PlayLightProperties> = {}) => {
    const next = { ...props.get(slotId)!, ...change };
    props.set(slotId, next);
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId, meshAssetGuid: null, meshKind: "light:point", light: next });
  };
  props.set(SHADOWED, { color: [1, 1, 1], intensity: 1, enabled: true, range: 20, castShadows: true });
  props.set(UNSHADOWED, { color: [1, 1, 1], intensity: 1, enabled: true, range: 20, castShadows: false });
  light(SHADOWED);
  light(UNSHADOWED);
  let frameId = 0;
  const pose = (positions: Record<number, [number, number, number]>) => applySnapshotToScene(scene, binding, {
    frameId: ++frameId,
    tickIndex: frameId,
    actorCount: 2,
    actors: Object.entries(positions).map(([slotId, [x, y, z]]) => ({
      slotId: Number(slotId), position: { x, y, z }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, flags: 1,
    })),
  });
  pose({ [SHADOWED]: [0, 3, -2], [UNSHADOWED]: [1, 3, -2] });
  const controller = sceneShadowController(scene);
  controller.sync();
  const lightOf = (slotId: number): Light => binding.lights.get(slotId)!;
  const generator = controller.generator(lightOf(SHADOWED))!;
  expect(generator).toBeTruthy();
  await material.forceCompilationAsync(caster);
  await generator.forceCompilationAsync();
  let faces = 0;
  const bind = engine.bindFramebuffer.bind(engine);
  vi.spyOn(engine, "bindFramebuffer").mockImplementation((target, ...args) => {
    if (target === generator.getShadowMap()!.renderTarget) faces++;
    bind(target, ...args);
  });
  const graph = new ForwardSceneFrameGraph(scene);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  const render = () => {
    const previous = faces;
    expect(graph.render(camera, false)).toEqual({ path: "frameGraph", drewOutput: true });
    return faces - previous;
  };
  return { scene, controller, light, lightOf, pose, render, graph };
}

it("walks no caster for a light's in-place property commands and keeps one walk per frame", async () => {
  // The break: each in-place light command (a script's property write re-sends the whole assignMesh) ran a full shadow
  // sync, so every command walked every caster again, whatever it changed.
  const { light, render, pose, graph } = await fixture();
  render();
  expect(render()).toBe(0);
  const walk = vi.spyOn(ShadowMapRefresh.prototype, "syncCasters");
  const sync = vi.spyOn(SceneShadowController.prototype, "sync");
  for (let index = 0; index < 10; index++) {
    light(SHADOWED, { color: [1, index / 10, 0], intensity: 1 + index });
    light(UNSHADOWED, { color: [0, index / 10, 1], intensity: 2 + index });
  }
  await Promise.resolve();
  expect(walk).not.toHaveBeenCalled();
  expect(sync).not.toHaveBeenCalled();
  // Colour and intensity are not what a map draws: it keeps its depth.
  expect(render()).toBe(0);
  expect(walk).toHaveBeenCalledTimes(1);
  // A moved shadow light still redraws its six faces, through the frame's own walk.
  pose({ [SHADOWED]: [0.5, 3, -2], [UNSHADOWED]: [1, 3, -2] });
  expect(render()).toBe(6);
  expect(walk).toHaveBeenCalledTimes(2);
  // So does a changed range, which only the map's light state reads.
  light(SHADOWED, { range: 12 });
  await Promise.resolve();
  expect(walk).toHaveBeenCalledTimes(2);
  expect(render()).toBe(6);
  expect(walk).toHaveBeenCalledTimes(3);
  graph.dispose();
});

it("admits a light's shadow change once before the frame, however many commands carried it", async () => {
  const { light, lightOf, controller, render, scene, graph } = await fixture();
  render();
  const sync = vi.spyOn(SceneShadowController.prototype, "sync");
  // The unshadowed light starts casting and the shadowed one stops, each over several commands in one batch.
  for (let index = 0; index < 5; index++) {
    light(UNSHADOWED, { castShadows: true, intensity: 1 + index });
    light(SHADOWED, { castShadows: false, intensity: 1 + index });
  }
  expect(sync).not.toHaveBeenCalled();
  await Promise.resolve();
  expect(sync).toHaveBeenCalledTimes(1);
  const started = controller.generator(lightOf(UNSHADOWED));
  expect(started).toBeTruthy();
  expect(controller.generator(lightOf(SHADOWED))).toBeNull();
  // The frame's own admissions (its readiness probe's and its render's) walk no caster; the new map draws in it.
  const map = started!.getShadowMap()!;
  const drawn = vi.fn();
  map.onAfterRenderObservable.add(drawn);
  const walk = vi.spyOn(ShadowMapRefresh.prototype, "syncCasters");
  render();
  expect(walk).toHaveBeenCalledTimes(1);
  expect(drawn).toHaveBeenCalled();
  // A shadow setting changes through the Scene's settings, which the frame's admission applies to the map it draws.
  updateSceneRenderingSettings(scene, {
    shadows: normalizeShadowSettings({ ...sceneRenderingSettings(scene).shadows, depthBias: 0.004 }),
  });
  const redrawn = vi.fn();
  map.onAfterRenderObservable.add(redrawn);
  render();
  expect(started!.bias).toBe(0.004);
  expect(redrawn).toHaveBeenCalled();
  // A disabled light gives up its map through one sync before the frame.
  const syncs = sync.mock.calls.length;
  light(UNSHADOWED, { enabled: false });
  light(UNSHADOWED, { enabled: false, intensity: 3 });
  await Promise.resolve();
  expect(sync).toHaveBeenCalledTimes(syncs + 1);
  expect(controller.generator(lightOf(UNSHADOWED))).toBeNull();
  graph.dispose();
});
