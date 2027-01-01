import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { SNAPSHOT_FLAG_VISIBLE } from "@haptic/bridge";
import { createDefaultTilemapPayload, normalizeTilesetPayload, setTile } from "@haptic/assets";
import { DEFAULT_SORTING_LAYERS, identityTransform, parseSpringArmProperties, parseUIControl2DProperties } from "@haptic/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestEngine } from "./test-support/test-engine";
import {
  applyAssignMesh,
  applyComponentTransformsCommand,
  applyPossessCamera,
  applySnapshotToScene,
  createSnapshotSceneBinding,
  type AssignMeshCommand,
  type AssignMeshPart,
} from "./snapshot-apply";
import { sceneShadowController } from "./shadow-controller";
import { resolveSortingLayer } from "./sorting";
import { SPRING_ARM_DEBUG_PREFIX } from "./spring-arm";
import { createPlayVisual } from "./snapshot-visual-factory";

// Counts the visuals a command builds; every build still runs.
vi.mock("./snapshot-visual-factory", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./snapshot-visual-factory")>();
  return { ...actual, createPlayVisual: vi.fn(actual.createPlayVisual) };
});

const handles: ReturnType<typeof createTestEngine>[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const handle of handles.splice(0)) { handle.scene.dispose(); handle.engine.dispose(); }
});

const placed = { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] };

/** A Play scene whose slot 0 is drawn, counting the visuals built and the shadow syncs run from `measure` on. */
function play() {
  const handle = createTestEngine();
  handles.push(handle);
  const { scene } = handle, binding = createSnapshotSceneBinding();
  const built = vi.mocked(createPlayVisual);
  const syncs = vi.spyOn(sceneShadowController(scene), "sync");
  const frame = (nowMs = 1000) => {
    vi.spyOn(performance, "now").mockReturnValue(nowMs);
    applySnapshotToScene(scene, binding, { frameId: nowMs, tickIndex: nowMs, actorCount: 1,
      actors: [{ slotId: 0, flags: SNAPSHOT_FLAG_VISIBLE, ...identityTransform() }] });
  };
  const assign = (command: Omit<AssignMeshCommand, "type" | "slotId">) => applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 0, ...command });
  /** Lets a staged visual adopt. */
  const settle = async () => { for (let turn = 0; turn < 10; turn++) await Promise.resolve(); };
  const measure = () => { built.mockClear(); syncs.mockClear(); };
  const cost = () => ({ visuals: built.mock.calls.length, shadowSyncs: syncs.mock.calls.length });
  return { scene, binding, frame, assign, settle, measure, cost };
}

describe("a property write on a Play actor whose components move", () => {
  /** A third-person actor: a body, and a Camera on a Spring Arm. */
  const thirdPerson = (arm: Partial<AssignMeshPart>, fov: number): Omit<AssignMeshCommand, "type" | "slotId"> => ({
    meshAssetGuid: null, meshKind: "box", actorGuid: "hero", camera: { projectionMode: "perspective", fieldOfView: fov },
    parts: [
      { componentId: "body", meshKind: "box", meshAssetGuid: null, parentId: null, ...placed, parentTransforms: [] },
      { componentId: "arm", meshKind: "springarm", meshAssetGuid: null, parentId: null, ...placed, position: [0, 1, 0],
        springArm: parseSpringArmProperties({ armLength: 4 }), parentTransforms: [], ...arm },
      { componentId: "cam", meshKind: "camera", meshAssetGuid: null, parentId: "arm", ...placed, camera: { projectionMode: "perspective", fieldOfView: fov }, parentTransforms: [] },
    ],
  });
  /** The arm's rotation after `step` turns of 30 degrees about Y, ending a quarter turn round. */
  const yaw = (step: number): [number, number, number, number] => [0, Math.sin(step * Math.PI / 12), 0, Math.cos(step * Math.PI / 12)];

  it.each([
    ["after its component transforms were sent", true],
    ["that brings the new pose itself, as a write during a tick does", false],
  ])("keeps the actor's visual for a Field of View write %s", async (_name, posesSentFirst) => {
    const { scene, binding, frame, assign, settle, measure, cost } = play();
    assign(thirdPerson({}, 60));
    applyPossessCamera(scene, binding, 0);
    frame();
    const root = binding.meshes.get(0)!, body = scene.getMeshByName("actor-0|body") as Mesh;
    const camera = binding.cameras.get(0) as UniversalCamera;
    expect(camera.position.asArray()).toEqual([0, 1, -4].map((value) => expect.closeTo(value, 5)));
    measure();
    for (const [index, fov] of [70, 80, 90].entries()) {
      // The Spring Arm turns, then the Camera's Field of View is written.
      const rotation = yaw(index + 1);
      if (posesSentFirst) applyComponentTransformsCommand(binding, { type: "setComponentTransforms", slotId: 0, parts: [{ componentId: "arm", parentId: null, parentTransforms: [],
        transform: { ...identityTransform(), position: { x: 0, y: 1, z: 0 }, rotation: { x: rotation[0], y: rotation[1], z: rotation[2], w: rotation[3] } } }] });
      assign(thirdPerson({ rotation }, fov));
      await settle();
      frame(1016 + index * 16);
    }
    expect(cost()).toEqual({ visuals: 0, shadowSyncs: 0 });
    expect(binding.meshes.get(0)).toBe(root);
    expect(body.isDisposed()).toBe(false);
    expect(binding.cameras.get(0)).toBe(camera);
    // The camera draws from the turned arm's socket with the last Field of View.
    expect(camera.position.asArray()).toEqual([-4, 1, 0].map((value) => expect.closeTo(value, 5)));
    expect(camera.fov).toBeCloseTo(90 * Math.PI / 180, 5);
  });

  it("keeps a moving lamp's visual and light when its Intensity is written", async () => {
    const { scene, binding, frame, assign, settle, measure, cost } = play();
    const lamp = (x: number, intensity: number): Omit<AssignMeshCommand, "type" | "slotId"> => ({
      meshAssetGuid: null, meshKind: "light:point", actorGuid: "lamp",
      light: { color: [1, 1, 1], intensity, enabled: true, range: 10, innerAngle: 30, outerAngle: 45, castShadows: false, shadowPriority: 0 },
      parts: [
        { componentId: "shade", meshKind: "box", meshAssetGuid: null, parentId: null, ...placed, parentTransforms: [] },
        { componentId: "bulb", meshKind: "light:point", meshAssetGuid: null, parentId: null, ...placed, position: [x, 2, 0], parentTransforms: [],
          light: { color: [1, 1, 1], intensity, enabled: true, range: 10, innerAngle: 30, outerAngle: 45, castShadows: false, shadowPriority: 0 } },
      ],
    });
    assign(lamp(0, 1));
    frame();
    const root = binding.meshes.get(0)!, lights = [...scene.lights];
    expect(lights).toHaveLength(1);
    measure();
    for (const [step, x] of [1, 2, 3].entries()) {
      assign(lamp(x, 1 + x));
      await settle();
      frame(1016 + step * 16);
    }
    expect(cost()).toEqual({ visuals: 0, shadowSyncs: 0 });
    expect(binding.meshes.get(0)).toBe(root);
    expect(scene.lights).toEqual(lights);
    expect(lights[0]!.intensity).toBe(4);
    expect(lights[0]!.getAbsolutePosition().asArray()).toEqual([3, 2, 0].map((value) => expect.closeTo(value, 5)));
  });

  it("builds the visual again when a component is parented to another", async () => {
    const { binding, frame, assign, settle } = play();
    assign(thirdPerson({}, 60));
    frame();
    const root = binding.meshes.get(0)!;
    const reparented = thirdPerson({}, 60);
    reparented.parts![0]!.parentId = "arm";
    assign(reparented);
    await settle();
    expect(binding.meshes.get(0)).not.toBe(root);
  });
});

describe("a Visibility write on a Scene Layer element in Play", () => {
  it("hides, shows and lets pointers pass a component, and the whole actor, in the visual the actor shows", () => {
    const { scene, frame, assign, measure, cost } = play();
    const part = (componentId: string, rest: Partial<AssignMeshPart>): AssignMeshPart => ({ componentId, meshAssetGuid: null, parentId: null, ...placed, parentTransforms: [], ...rest });
    /** An image that blocks taps beside a 2D Text Input, as `RenderCommandEmitter` sends them. */
    const form = (icon: Partial<AssignMeshPart> = {}, field: Partial<AssignMeshPart> = {}, whole: Partial<AssignMeshCommand> = {}): Omit<AssignMeshCommand, "type" | "slotId"> => ({
      meshAssetGuid: null, meshKind: "2dtexture", actorGuid: "form", hitTest: "block", hasButton: false, ...whole,
      parts: [part("icon", { meshKind: "2dtexture", ...icon }), part("field", { meshKind: "2dcontrol", uiControl: { classId: "2DTextInputComponent", properties: parseUIControl2DProperties("2DTextInputComponent", {}) }, ...field })],
    });
    const passed = { hitTest: "ignore", hasButton: false, notHitTestable: true } as const;
    const taken = () => ["icon", "field"].map((id) => {
      const mesh = scene.getMeshByName(`actor-0|${id}`)!;
      return mesh.isVisible && mesh.isPickable && mesh.metadata.overlayHitTest === "block";
    });
    assign(form());
    frame();
    expect(taken()).toEqual([true, true]);
    measure();
    assign(form({ hidden: true, pick: passed }));
    expect(taken()).toEqual([false, true]);
    assign(form({}, { pick: passed }));
    expect(taken()).toEqual([true, false]);
    assign(form({ hidden: true }, { hidden: true }, passed));
    expect(taken()).toEqual([false, false]);
    assign(form());
    expect(taken()).toEqual([true, true]);
    expect(cost().visuals).toBe(0);
  });
});

describe("a Sorting Layer or Order in Layer write in Play", () => {
  const sorted = (mesh: Mesh | undefined) => ({ renderingGroupId: mesh?.renderingGroupId, sortKey: mesh?.alphaIndex });
  const expected = (layer: string, order: number) => {
    const { renderingGroupId, sortKey } = resolveSortingLayer([...DEFAULT_SORTING_LAYERS], layer, order);
    return { renderingGroupId, sortKey };
  };

  it("sorts an actor's only Sprite in the visual it shows", async () => {
    const { binding, frame, assign, settle, measure, cost } = play();
    const sprite = (sortingLayer: string, orderInLayer: number) =>
      assign({ meshAssetGuid: null, meshKind: "sprite", actorGuid: "coin", primaryComponentId: "sprite", sortingLayer, orderInLayer });
    sprite("Default", 0);
    frame();
    const root = binding.meshes.get(0)!;
    measure();
    for (const order of [1, 2, 3]) {
      sprite("Default", order);
      await settle();
      expect(sorted(binding.meshes.get(0))).toEqual(expected("Default", order));
    }
    sprite("UI", 3);
    await settle();
    expect(sorted(binding.meshes.get(0))).toEqual(expected("UI", 3));
    expect(cost()).toEqual({ visuals: 0, shadowSyncs: 0 });
    expect(binding.meshes.get(0)).toBe(root);
    expect(root.isDisposed()).toBe(false);
  });

  it("sorts one Sprite of several without building the others again", async () => {
    const { scene, binding, frame, assign, settle, measure, cost } = play();
    const sprites = (orderInLayer: number) => assign({ meshAssetGuid: null, meshKind: "sprite", actorGuid: "pair", sortingLayer: "Default", orderInLayer: 0, parts: [
      { componentId: "back", meshKind: "sprite", meshAssetGuid: null, parentId: null, ...placed, sortingLayer: "Default", orderInLayer: 0, parentTransforms: [] },
      { componentId: "front", meshKind: "sprite", meshAssetGuid: null, parentId: null, ...placed, position: [1, 0, 0], sortingLayer: "Default", orderInLayer, parentTransforms: [] },
    ] });
    sprites(1);
    frame();
    const root = binding.meshes.get(0)!, back = scene.getMeshByName("actor-0|back") as Mesh, front = scene.getMeshByName("actor-0|front") as Mesh;
    measure();
    for (const order of [5, 6, 7]) {
      sprites(order);
      await settle();
    }
    expect(cost()).toEqual({ visuals: 0, shadowSyncs: 0 });
    expect(binding.meshes.get(0)).toBe(root);
    expect([back.isDisposed(), front.isDisposed()]).toEqual([false, false]);
    expect([sorted(back), sorted(front)]).toEqual([expected("Default", 0), expected("Default", 7)]);
  });

  it("sorts a Tilemap's chunks without building them again", async () => {
    const { binding, frame, assign, settle, measure, cost } = play();
    binding.tilemaps = new Map([["map", { ...setTile(createDefaultTilemapPayload(), "layer-1", 0, 0, 1), tilesets: [{ guid: "atlas", firstGid: 1, tileCount: 2 }] }]]);
    binding.tilesets = new Map([["atlas", normalizeTilesetPayload({ atlasWidth: 32 })]]);
    const tilemap = (orderInLayer: number) =>
      assign({ meshAssetGuid: "map", meshKind: "tilemap", actorGuid: "ground", primaryComponentId: "tiles", sortingLayer: "Default", orderInLayer });
    tilemap(0);
    frame();
    const root = binding.meshes.get(0)!, chunks = root.getChildMeshes().filter((mesh) => mesh.getTotalVertices() > 0);
    expect(chunks.length).toBeGreaterThan(0);
    measure();
    for (const order of [1, 2, 3]) {
      tilemap(order);
      await settle();
    }
    expect(cost()).toEqual({ visuals: 0, shadowSyncs: 0 });
    expect(binding.meshes.get(0)).toBe(root);
    expect(chunks.map((chunk) => chunk.isDisposed())).toEqual(chunks.map(() => false));
    expect(chunks.map((chunk) => chunk.renderingGroupId)).toEqual(chunks.map(() => expected("Default", 3).renderingGroupId));
    expect(chunks.map((chunk) => chunk.alphaIndex)).toEqual(chunks.map(() => expected("Default", 3).sortKey));
  });
});

describe("a Spring Arm property write in Play", () => {
  const armed = (properties: Record<string, unknown>): Omit<AssignMeshCommand, "type" | "slotId"> => ({
    meshAssetGuid: null, meshKind: "springarm", actorGuid: "hero", camera: { projectionMode: "perspective" },
    parts: [
      { componentId: "arm", meshKind: "springarm", meshAssetGuid: null, parentId: null, ...placed, position: [0, 1, 0], springArm: parseSpringArmProperties(properties) },
      { componentId: "body", meshKind: "box", meshAssetGuid: null, parentId: null, ...placed },
      { componentId: "cam", meshKind: "camera", meshAssetGuid: null, parentId: "arm", ...placed },
    ],
  });

  it("moves the camera to the new Arm Length on the rig the actor has", async () => {
    const { scene, binding, frame, assign, settle, measure, cost } = play();
    assign(armed({ armLength: 4 }));
    applyPossessCamera(scene, binding, 0);
    frame();
    const root = binding.meshes.get(0)!, body = scene.getMeshByName("actor-0|body") as Mesh, camera = binding.cameras.get(0) as UniversalCamera;
    measure();
    for (const [step, armLength] of [5, 6, 7].entries()) {
      assign(armed({ armLength }));
      await settle();
      frame(1016 + step * 16);
      expect(camera.position.asArray()).toEqual([0, 1, -armLength].map((value) => expect.closeTo(value, 5)));
    }
    expect(cost()).toEqual({ visuals: 0, shadowSyncs: 0 });
    expect(binding.meshes.get(0)).toBe(root);
    expect(body.isDisposed()).toBe(false);
    expect(binding.cameras.get(0)).toBe(camera);
  });

  it("starts and stops lagging and drawing the lag as the arm's properties say", async () => {
    const { scene, binding, assign, settle, measure, cost } = play();
    const moved = (nowMs: number, x: number) => {
      vi.spyOn(performance, "now").mockReturnValue(nowMs);
      applySnapshotToScene(scene, binding, { frameId: nowMs, tickIndex: nowMs, actorCount: 1,
        actors: [{ slotId: 0, flags: SNAPSHOT_FLAG_VISIBLE, ...identityTransform(), position: { x, y: 0, z: 0 } }] });
    };
    assign(armed({ armLength: 4 }));
    applyPossessCamera(scene, binding, 0);
    moved(1000, 0);
    const root = binding.meshes.get(0)!, camera = binding.cameras.get(0) as UniversalCamera;
    const debug = () => scene.getMeshByName(`${SPRING_ARM_DEBUG_PREFIX}0|arm`);
    measure();
    assign(armed({ armLength: 4, enableLocationLag: true, locationLagSpeed: 10, drawDebugLag: true }));
    await settle();
    moved(1050, 10);
    // 200 units a second for 50 ms, behind a speed of 10.
    expect(camera.position.x).toBeCloseTo(10 - 20 * (1 - Math.exp(-0.5)), 5);
    expect(debug()).not.toBeNull();
    const lines = debug()!;
    assign(armed({ armLength: 4 }));
    await settle();
    moved(1100, 10);
    expect(camera.position.x).toBeCloseTo(10, 5);
    expect(lines.isDisposed()).toBe(true);
    expect(debug()).toBeNull();
    expect(cost()).toEqual({ visuals: 0, shadowSyncs: 0 });
    expect(binding.meshes.get(0)).toBe(root);
  });
});
