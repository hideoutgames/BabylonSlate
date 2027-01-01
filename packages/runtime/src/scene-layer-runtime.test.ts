import type { SceneLayerCanvasDesign } from "@haptic/core";
import { describe, expect, it, vi } from "vitest";
import {
  readSnapshotHeader,
  snapshotFloatCount,
  SNAPSHOT_FLAG_OVERLAY,
  SNAPSHOT_FLAG_VISIBLE,
  type CommandMessage,
} from "@haptic/bridge";
import { readActorSlot } from "@haptic/bridge/read-actor-slot";
import {
  createActor,
  createDefaultScene,
  createDefaultSceneLayer,
  createText2DComponent,
  normalizeSceneLayer,
  resolveOverlayLayout,
  sceneLayerLayoutCanvas,
  sceneLayerOutputDesignSize,
  sceneLayerPlayCanvas,
  type SerializedActor,
  type SerializedScene,
  type SerializedSceneLayer,
} from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import { createPlayBootCoordinator } from "./play-boot";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

// Counts the passes over Scene Layer documents; the real normalization still runs.
vi.mock("@haptic/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@haptic/core")>();
  return { ...actual, normalizeSceneLayer: vi.fn(actual.normalizeSceneLayer) };
});

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** A Custom canvas of `width` × `height` design pixels, Root Center, fitted to the screen. */
function customCanvas(width: number, height: number): SceneLayerCanvasDesign {
  return { sizeMode: "custom", customSizePx: { width, height }, rootAnchor: "center", scaling: "fitToScreen" };
}


/** Scene Layer actor guids are scoped to their layer instance. */
const inLayer = (layer: { guid: string } | null | undefined, id: string) => `${layer?.guid}:${id}`;

function overlayLayer(): SerializedSceneLayer {
  return {
    ...createDefaultSceneLayer(),
    name: "HUD",
    actors: [
      createActor("banner", "Banner", { classId: "SceneLayerActor" }),
    ],
  };
}

function worldScene(
  name: string,
  sceneLayers: SerializedScene["settings"]["sceneLayers"] = [],
): SerializedScene {
  const scene = createDefaultScene();
  return {
    ...scene,
    name,
    actors: [createActor(`${name}-hero`, "Hero")],
    settings: {
      ...scene.settings,
      sceneLayers,
    },
  };
}

/** A falling box `half` units across each way (0.5 for world metres; layer worlds are in pixels). */
function fallingChip(id: string, y = 0, half = 0.5) {
  return createActor(id, "Chip", {
    classId: "SceneLayerActor",
    transform: { position: [0, y, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [
      { id: "rb", classId: "RigidBodyComponent", properties: { motionType: "dynamic", mass: 1, gravityScale: 1 } },
      { id: "col", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: half, y: half, z: half } } } },
    ],
  });
}

function physicsLayer(
  name: string,
  gravity: [number, number, number],
  actors: SerializedSceneLayer["actors"],
  physicsEnabled = true,
): SerializedSceneLayer {
  return {
    ...createDefaultSceneLayer(),
    name,
    settings: { ...createDefaultSceneLayer().settings, gravity, physicsEnabled },
    actors,
  };
}

function softwareLayerRuntime(sceneLayerLibrary: Record<string, SerializedSceneLayer>, onCommand?: (command: CommandMessage) => void) {
  const runtime = createInProcessRuntime({
    seed: 1,
    preferSoftwarePhysics: true,
    playScene: worldScene("A"),
    sceneLayerLibrary,
    onCommand,
  });
  runtime.realizePlayWorld();
  return runtime;
}

describe("Scene Layer library documents", () => {
  it("creates every instance from the shared normalized document without normalizing or changing it", () => {
    const authored = normalizeSceneLayer(physicsLayer("Falling", [0, -9.81, 0], [fallingChip("chip", 2)]));
    const pristine = structuredClone(authored);
    // A write to the shared document throws: every instance only reads it.
    const hud = deepFreeze(authored);
    vi.mocked(normalizeSceneLayer).mockClear();
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: worldScene("A", [{ assetGuid: "hud", zOrder: 0, enabled: true }]), sceneLayerLibrary: { hud } });
    runtime.realizePlayWorld();
    const scripted = runtime.createSceneLayer("hud", 1);
    const world = runtime.getWorld();
    expect(world.getSceneLayers().map((layer) => layer.ownerSceneGuid === null)).toEqual([false, true]);
    runtime.start();
    for (let i = 0; i < 30; i++) runtime.tick();
    expect(world.findActor(inLayer(scripted, "chip"))!.transform.position.y).toBeLessThan(1.5);
    runtime.removeSceneLayer(scripted!.guid);
    const again = runtime.createSceneLayer("hud", 2);
    expect(world.findActor(inLayer(again, "chip"))!.transform.position.y).toBeCloseTo(2);
    expect(normalizeSceneLayer).not.toHaveBeenCalled();
    expect(hud).toEqual(pristine);
    runtime.stop();
  });
});

describe("Scene Layer physics worlds", () => {
  it("simulates two layers with different gravity independently", () => {
    const runtime = softwareLayerRuntime({
      up: physicsLayer("Up", [0, 4, 0], [fallingChip("chip")]),
      down: physicsLayer("Down", [0, -9.81, 0], [fallingChip("chip")]),
    });
    const up = runtime.createSceneLayer("up", 0);
    const down = runtime.createSceneLayer("down", 1);
    runtime.start();
    for (let i = 0; i < 30; i++) runtime.tick();
    const world = runtime.getWorld();
    expect(world.findActor(inLayer(up, "chip"))?.transform.position.y).toBeGreaterThan(0.5);
    expect(world.findActor(inLayer(down, "chip"))?.transform.position.y).toBeLessThan(-0.5);
    runtime.stop();
  });

  it("never lets bodies in different layers collide", () => {
    const floor = createActor("floor", "Floor", {
      classId: "SceneLayerActor",
      components: [
        { id: "rb", classId: "RigidBodyComponent", properties: { motionType: "static", mass: 0, gravityScale: 0 } },
        { id: "col", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 5, y: 0.5, z: 0.5 } } } },
      ],
    });
    const runtime = softwareLayerRuntime({
      ground: physicsLayer("Ground", [0, -9.81, 0], [floor, fallingChip("resting", 2)]),
      faller: physicsLayer("Faller", [0, -9.81, 0], [fallingChip("chip", 2)]),
    });
    const ground = runtime.createSceneLayer("ground", 0);
    const faller = runtime.createSceneLayer("faller", 1);
    runtime.start();
    for (let i = 0; i < 90; i++) runtime.tick();
    const world = runtime.getWorld();
    // The same layer's floor stops its chip; the other layer's chip falls through.
    expect(world.findActor(inLayer(ground, "resting"))?.transform.position.y).toBeGreaterThan(0.5);
    expect(world.findActor(inLayer(faller, "chip"))?.transform.position.y).toBeLessThan(-2);
    runtime.stop();
  });

  it("gives a layer without Enable Physics no world, keeps its bodies still and reports its physics components once", () => {
    const commands: CommandMessage[] = [];
    const runtime = softwareLayerRuntime({ hud: physicsLayer("HUD", [0, -9.81, 0], [fallingChip("chip", 1)], false) }, (command) => commands.push(command));
    const first = runtime.createSceneLayer("hud", 0);
    const second = runtime.createSceneLayer("hud", 1);
    runtime.start();
    for (let i = 0; i < 30; i++) runtime.tick();
    expect(runtime.getSceneLayerPhysicsSync(first!.guid)).toBeNull();
    expect(runtime.getWorld().findActor(inLayer(first, "chip"))?.transform.position.y).toBe(1);
    expect(runtime.getWorld().findActor(inLayer(second, "chip"))?.transform.position.y).toBe(1);
    expect(commands.filter((command) => command.type === "diagnostic" && command.code === "physics.scene_layer_physics_disabled")).toEqual([
      expect.objectContaining({ assetGuid: "hud", severity: "warning" }),
    ]);
    runtime.stop();
  });

  it("does not step a physics layer world that holds no bodies", () => {
    const runtime = softwareLayerRuntime({ hud: physicsLayer("HUD", [0, -9.81, 0], [createActor("label", "Label", { classId: "SceneLayerActor" })]) });
    const layer = runtime.createSceneLayer("hud", 0);
    runtime.start();
    runtime.tick();
    const backend = runtime.getSceneLayerPhysicsSync(layer!.guid)!.getBackend();
    const step = vi.spyOn(backend, "step");
    for (let i = 0; i < 10; i++) runtime.tick();
    expect(step).not.toHaveBeenCalled();
    runtime.stop();
  });

  it("disposes a layer's world when the layer is removed", () => {
    const runtime = softwareLayerRuntime({ hud: physicsLayer("HUD", [0, -9.81, 0], [fallingChip("chip")]) });
    const layer = runtime.createSceneLayer("hud", 0);
    runtime.start();
    runtime.tick();
    const backend = runtime.getSceneLayerPhysicsSync(layer!.guid)!.getBackend();
    expect(backend.listDebugColliders()).toHaveLength(1);
    const dispose = vi.spyOn(backend, "dispose");
    runtime.removeSceneLayer(layer!.guid);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(runtime.getSceneLayerPhysicsSync(layer!.guid)).toBeNull();
    runtime.stop();
  });

  it("holds each instance's own actors, including a later instance's, and walks no main-world actor", () => {
    const runtime = softwareLayerRuntime({ hud: physicsLayer("HUD", [0, -9.81, 0], [fallingChip("chip", 5)]) });
    const first = runtime.createSceneLayer("hud", 0);
    runtime.start();
    runtime.tick();
    const second = runtime.createSceneLayer("hud", 1);
    runtime.tick();
    const world = runtime.getWorld();
    const backend = (layer: { guid: string } | null) => runtime.getSceneLayerPhysicsSync(layer!.guid)!.getBackend();
    const chipBody = (layer: { guid: string } | null) => `body:${inLayer(layer, "chip")}`;
    expect(backend(first).getBodyTransform(chipBody(first))).not.toBeNull();
    expect(backend(first).getBodyTransform(chipBody(second))).toBeNull();
    expect(backend(second).getBodyTransform(chipBody(second))).not.toBeNull();
    expect(backend(second).getBodyTransform(chipBody(first))).toBeNull();
    expect(world.findActor(inLayer(second, "chip"))?.transform.position.y).toBeLessThan(5);

    // A layer's passes read the layer of its own actors only; the main world's are never visited.
    let layerReads = 0;
    for (let index = 0; index < 24; index++) {
      const decoy = world.spawnActorNow(world.createActor({ classId: "Actor", guid: `decoy-${index}` }));
      Object.defineProperty(decoy, "sceneLayerId", { get: () => (layerReads++, null) });
    }
    const sync = runtime.getSceneLayerPhysicsSync(first!.guid)!;
    sync.syncFromWorld(world); // The spawns changed the World's structure: its layer membership is read afresh here.
    layerReads = 0;
    sync.syncFromWorld(world);
    sync.step(1 / 60, world);
    expect(layerReads).toBe(0);
    runtime.stop();
  });
});

/** A static wall: the same collider in whichever world its actor joins. */
function wall(id: string, x: number, classId = "Actor", half = 0.5) {
  return createActor(id, "Wall", {
    classId,
    transform: { position: [x, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [
      { id: "rb", classId: "RigidBodyComponent", properties: { motionType: "static", mass: 0, gravityScale: 0 } },
      { id: "col", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: half, y: half, z: half } } } },
    ],
  });
}

/** Records each Scene query's answer on the calling actor. */
const PROBE_SOURCE = `
export function Probe(ctx) {
  ctx.setVariable("trace", ctx.lineTrace({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, undefined, { drawDebug: false }).actor);
  ctx.setVariable("sweep", ctx.shapeSweep({ kind: "sphere", radius: 0.1 }, { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
    { position: { x: 10, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } }).actor);
  ctx.setVariable("overlap", ctx.sphereOverlap({ x: 2, y: 0, z: 0 }, 0.2).actors);
  ctx.setVariable("cursor", ctx.projectCursorToScene(undefined, { drawDebug: false }));
}
export function TurnLayerCamera(ctx) {
  const camera = ctx.getVariableFrom(ctx.self, "layerCamera");
  ctx.setVariableOn(camera, "location", { x: 200, y: 0 });
  ctx.setVariableOn(camera, "rotation", 180);
  ctx.setVariableOn(camera, "zoom", 2);
}`;

/**
 * A main Scene with a wall at x = 2 and a probe, plus Scene Layer `layer`,
 * started and stepped once so every world holds its bodies.
 */
async function queryRuntime(layer: SerializedSceneLayer) {
  const scene = worldScene("A");
  scene.actors = [wall("main-wall", 2), createActor("main-probe", "Probe", { classId: "MainProbe" })];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, playScene: scene, sceneLayerLibrary: { layer },
  });
  await runtime.loadScripts([
    { assetGuid: "main-probe", classId: "MainProbe", parentClassId: "Actor", source: PROBE_SOURCE, anchors: [],
      entryPoints: [{ name: "Probe", event: "Probe", isAsync: false }, { name: "TurnLayerCamera", isAsync: false }] },
    { assetGuid: "layer-probe", classId: "LayerProbe", parentClassId: "SceneLayerActor", source: PROBE_SOURCE, anchors: [],
      entryPoints: [{ name: "Probe", event: "Probe", isAsync: false }, { name: "TurnLayerCamera", event: "TurnLayerCamera", isAsync: false }] },
  ]);
  runtime.realizePlayWorld();
  const instance = runtime.createSceneLayer("layer", 0);
  runtime.start();
  runtime.tick();
  const probe = (actor: Actor | undefined) => {
    runtime.invokeScriptEvent(actor!.classId, "Probe", actor);
    return {
      trace: actor!.getVariable("trace"),
      sweep: actor!.getVariable("sweep"),
      overlap: actor!.getVariable("overlap"),
      cursor: actor!.getVariable("cursor"),
    };
  };
  return { runtime, instance, probe };
}

describe("Scene Layer physics queries", () => {
  it("answers a script's queries from its own actor's world", async () => {
    const { runtime, instance, probe } = await queryRuntime(
      physicsLayer("Layer", [0, 0, 0], [wall("wall", 2, "SceneLayerActor"), createActor("probe", "Probe", { classId: "LayerProbe" })]),
    );
    try {
      const world = runtime.getWorld();
      const mainWall = world.findActor("main-wall");
      const layerWall = world.findActor(inLayer(instance, "wall"));
      expect(mainWall).toBeDefined();
      expect(layerWall).toBeDefined();
      // Both walls sit at the same coordinates, each in its own world.
      expect(probe(world.findActor(inLayer(instance, "probe")))).toMatchObject({
        trace: layerWall, sweep: layerWall, overlap: [layerWall],
      });
      expect(probe(world.findActor("main-probe"))).toMatchObject({
        trace: mainWall, sweep: mainWall, overlap: [mainWall],
      });
    } finally { runtime.stop(); }
  });

  it("gives a layer without Enable Physics no hits instead of the main world's", async () => {
    const { runtime, instance, probe } = await queryRuntime(
      physicsLayer("Layer", [0, 0, 0], [createActor("probe", "Probe", { classId: "LayerProbe" })], false),
    );
    try {
      runtime.applySceneLayerResize(3200, 1800, 800, 600);
      // The cursor over layer point (2, 0), where the main wall is: 3200 layer units over 800 px, 4 a pixel.
      runtime.pushInput([{ kind: "pointer", tick: 0, pointerId: 1, phase: "move", x: 400.5, y: 300, button: 0 }]);
      runtime.tick();
      expect(probe(runtime.getWorld().findActor(inLayer(instance, "probe")))).toMatchObject({
        trace: null, sweep: null, overlap: [], cursor: { hit: false, actor: null },
      });
    } finally { runtime.stop(); }
  });

  it("projects a layer script's cursor through the layer camera onto its own world", async () => {
    const { runtime, instance, probe } = await queryRuntime(physicsLayer("Layer", [0, 0, 0], [
      wall("target", 400, "SceneLayerActor", 50),
      createActor("probe", "Probe", { classId: "LayerProbe" }),
    ]));
    try {
      const world = runtime.getWorld();
      const layerProbe = world.findActor(inLayer(instance, "probe"));
      runtime.applySceneLayerResize(3200, 1800, 800, 600);
      // A Fullscreen layer frames 3200 × 1800 design pixels (layer units) stretched over 800 × 600 px: x 500 px is layer x 400.
      runtime.pushInput([{ kind: "pointer", tick: 0, pointerId: 1, phase: "move", x: 500, y: 300, button: 0 }]);
      runtime.tick();
      expect(probe(layerProbe).cursor).toMatchObject({
        hit: true, actor: world.findActor(inLayer(instance, "target")), location: { x: 400, y: 0, z: 0 },
      });
      runtime.pushInput([{ kind: "pointer", tick: 0, pointerId: 1, phase: "move", x: 300, y: 300, button: 0 }]);
      runtime.tick();
      expect(probe(layerProbe).cursor).toMatchObject({ hit: false, actor: null });
      // x 300 px is view x -400: zoom 2 halves it, the half turn mirrors it and the centre at x 200 lands it on the target.
      runtime.invokeScriptEvent(layerProbe!.classId, "TurnLayerCamera", layerProbe);
      expect(probe(layerProbe).cursor).toMatchObject({
        hit: true, actor: world.findActor(inLayer(instance, "target")),
      });
      expect((probe(layerProbe).cursor as { location: { x: number } }).location.x).toBeCloseTo(400);
    } finally { runtime.stop(); }
  });

  it("emits each physics layer's colliders for showcollision tagged with its layer", () => {
    const commands: CommandMessage[] = [];
    const runtime = softwareLayerRuntime({
      hud: physicsLayer("HUD", [0, 0, 0], [wall("wall", 2, "SceneLayerActor")]),
    }, (command) => commands.push(command));
    const layer = runtime.createSceneLayer("hud", 0);
    runtime.start();
    runtime.tick();
    try {
      expect(runtime.executeConsoleCommand("showcollision on").success).toBe(true);
      runtime.tick();
      const emitted = commands.filter((command) => command.type === "debugColliders");
      expect(emitted).toContainEqual({ type: "debugColliders", colliders: [] });
      expect(emitted).toContainEqual({
        type: "debugColliders",
        layerId: layer!.guid,
        colliders: [expect.objectContaining({ shape: "box", position: { x: 2, y: 0, z: 0 } })],
      });
    } finally { runtime.stop(); }
  });
});

describe("SceneLayer runtime compositor", () => {
  it("spawns scene-owned overlays on realize and tears them down on changeScene", () => {
    const commands: CommandMessage[] = [];
    const hud = overlayLayer();
    const levelA = worldScene("A", [
      { assetGuid: "hud", zOrder: 2, enabled: true },
    ]);
    const levelB = worldScene("B");
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: levelA,
      playSceneGuid: "a",
      sceneLibrary: { a: levelA, b: levelB },
      sceneLayerLibrary: { hud },
      onCommand: (command) => commands.push(command),
    });
    runtime.realizePlayWorld();
    const world = runtime.getWorld();
    expect(world.getSceneLayers()).toHaveLength(1);
    expect(world.getSceneLayers()[0]?.ownerSceneGuid).toBe("a");
    expect(world.getSceneLayers()[0]?.zOrder).toBe(2);
    const banner = inLayer(world.getSceneLayers()[0], "banner");
    expect(
      world.getActors().some((actor) => actor.guid === banner),
    ).toBe(true);
    expect(
      commands.some(
        (command) =>
          command.type === "sceneLayerCreate" && command.assetGuid === "hud",
      ),
    ).toBe(true);

    runtime.executeConsoleCommand("changescene b");
    expect(world.getSceneLayers()).toHaveLength(0);
    expect(world.getActors().some((actor) => actor.guid === banner)).toBe(
      false,
    );
    expect(world.getActors().some((actor) => actor.guid === "B-hero")).toBe(
      true,
    );
  });

  it("tags scene-owned overlay sprite spawn with sceneLayerId and overlay snapshot flags", () => {
    const commands: CommandMessage[] = [];
    const hud: SerializedSceneLayer = {
      ...createDefaultSceneLayer(),
      name: "HUD",
      actors: [
        createActor("banner", "Banner", {
          classId: "SceneLayerActor",
          components: [
            {
              id: "sprite",
              classId: "SpriteComponent",
              properties: {},
            },
          ],
        }),
      ],
    };
    const levelA = worldScene("A", [
      { assetGuid: "hud", zOrder: 2, enabled: true },
    ]);
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      maxActors: 16,
      playScene: levelA,
      playSceneGuid: "a",
      sceneLibrary: { a: levelA },
      sceneLayerLibrary: { hud },
      onCommand: (command) => commands.push(command),
    });
    runtime.realizePlayWorld();
    const layer = runtime.getWorld().getSceneLayers()[0];
    expect(layer?.ownerSceneGuid).toBe("a");
    expect(
      runtime.getWorld().getActors().some((actor) => actor.guid === inLayer(layer, "banner")),
    ).toBe(true);
    expect(
      commands.some(
        (command) =>
          command.type === "spawn" &&
          command.actorGuid === inLayer(layer, "banner") &&
          command.sceneLayerId === layer?.guid,
      ),
    ).toBe(true);
    expect(
      commands.some(
        (command) =>
          command.type === "assignMesh" &&
          command.actorGuid === inLayer(layer, "banner") &&
          command.meshKind === "sprite" &&
          command.sceneLayerId === layer?.guid,
      ),
    ).toBe(true);
    runtime.start();
    runtime.tick();
    const buf = new Float32Array(snapshotFloatCount(16));
    expect(runtime.copySnapshot(buf)).toBe(true);
    const overlaySlots = [...Array(8).keys()]
      .map((index) => readActorSlot(buf, index))
      .filter(
        (slot) => (slot.flags & SNAPSHOT_FLAG_OVERLAY) === SNAPSHOT_FLAG_OVERLAY,
      );
    expect(overlaySlots.length).toBeGreaterThan(0);
    expect(
      overlaySlots.every(
        (slot) => (slot.flags & SNAPSHOT_FLAG_VISIBLE) === SNAPSHOT_FLAG_VISIBLE,
      ),
    ).toBe(true);
  });

  it("emits the Fullscreen canvas on create and carries Canvas anchors to the screen edges in design pixels", () => {
    const commands: CommandMessage[] = [];
    const hud: SerializedSceneLayer = {
      ...createDefaultSceneLayer(),
      name: "HUD",
      actors: [
        createActor("badge", "Badge", {
          classId: "SceneLayerActor",
          transform: {
            position: [-960, 540, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          },
          components: [{ id: "texture", classId: "2DTextureComponent", properties: {} }],
          canvasSlot: { anchorMinX: 0, anchorMinY: 0, anchorMaxX: 0, anchorMaxY: 0 },
        }),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: worldScene("A"),
      sceneLayerLibrary: { hud },
      onCommand: (command) => commands.push(command),
    });
    runtime.realizePlayWorld();
    const layer = runtime.createSceneLayer("hud", 0);
    const created = commands.find((command) => command.type === "sceneLayerCreate");
    expect(created).toMatchObject({
      type: "sceneLayerCreate",
      assetGuid: "hud",
      canvas: {
        design: { sizeMode: "fullscreen", rootAnchor: "center", scaling: "fitToScreen" },
        rect: { width: 1920, height: 1080, center: [0, 0] },
      },
    });
    const badge = () => runtime.getWorld().findActor(inLayer(layer, "badge"));
    expect(badge()?.transform.position.x).toBe(-960);
    expect(badge()?.transform.position.y).toBe(540);
    runtime.applySceneLayerResize(1920, 1080);
    expect(badge()?.transform.position.x).toBeCloseTo(-960);
    expect(badge()?.transform.position.y).toBeCloseTo(540);
    // Ultra-wide: 2520 × 1080 design pixels are 2520 × 1080 layer units, so the top-left badge follows the screen edge unscaled.
    runtime.applySceneLayerResize(2520, 1080);
    expect(badge()?.transform.position.x).toBeCloseTo(-1260);
    expect(badge()?.transform.position.y).toBeCloseTo(540);
  });

  it.each([
    ["a True Pixel Size Custom canvas", { sizeMode: "custom", scaling: "truePixelSize" }, [-1260, 540]],
    ["a Desired canvas", { sizeMode: "desired", scaling: "fitToScreen" }, [-200, 150]],
  ] as const)("lays anchored content out for the screen on %s", (_name, mode, expected) => {
    const hud: SerializedSceneLayer = {
      ...createDefaultSceneLayer(),
      name: "Panel",
      settings: { ...createDefaultSceneLayer().settings, canvas: { ...customCanvas(400, 300), ...mode } },
      actors: [createActor("badge", "Badge", {
        classId: "SceneLayerActor",
        transform: { position: [-200, 150, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        components: [{ id: "texture", classId: "2DTextureComponent", properties: {} }],
        canvasSlot: { anchorMinX: 0, anchorMinY: 0, anchorMaxX: 0, anchorMaxY: 0 },
      })],
    };
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: worldScene("A"), sceneLayerLibrary: { hud } });
    runtime.realizePlayWorld();
    const layer = runtime.createSceneLayer("hud", 0);
    // At True Pixel Size the view is the 2520 × 1080 pixel screen: the canvas's top-left corner moves to its corner. A
    // Desired canvas is measured from its content, so nothing moves.
    runtime.applySceneLayerResize(2520, 1080);
    const badge = runtime.getWorld().findActor(inLayer(layer, "badge"));
    expect(badge?.transform.position.x).toBeCloseTo(expected[0]);
    expect(badge?.transform.position.y).toBeCloseTo(expected[1]);
  });

  it("lays Canvas slots out in Play as the core resolver does for the same view, and again when the window changes", () => {
    const panel = (id: string, position: [number, number], scale: [number, number], canvasSlot?: SerializedActor["canvasSlot"]) => createActor(id, id, {
      classId: "SceneLayerActor", transform: { position: [...position, 0], rotation: [0, 0, 0, 1], scale: [...scale, 1] },
      components: [{ id: `${id}-panel`, classId: "2DPanelComponent", properties: {} }], ...(canvasSlot ? { canvasSlot } : {}),
    });
    const point = (x: number, y: number) => ({ anchorMinX: x, anchorMinY: y, anchorMaxX: x, anchorMaxY: y });
    const hud: SerializedSceneLayer = {
      ...createDefaultSceneLayer(),
      name: "HUD",
      settings: { ...createDefaultSceneLayer().settings, canvas: customCanvas(800, 600) },
      actors: [
        panel("button", [300, -250], [1.6, 0.6], point(1, 1)),
        panel("label", [-320, 260], [1.2, 0.4], point(0, 0)),
        panel("bar", [0, 260], [7.6, 0.4], { anchorMinX: 0, anchorMinY: 0, anchorMaxX: 1, anchorMaxY: 0 }),
        panel("centre", [0, 0], [2, 2]),
        createActor("caption", "Caption", { classId: "SceneLayerActor", transform: { position: [0, -150, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
          components: [{ id: "caption-text", classId: "2DTextComponent", properties: { text: "Score", size: 32, wrapWidth: 400, wrapHeight: 0 } }],
          canvasSlot: { anchorMinX: 0.25, anchorMinY: 0.5, anchorMaxX: 0.75, anchorMaxY: 0.5 } }),
      ],
    };
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: worldScene("A"), sceneLayerLibrary: { hud } });
    try {
      runtime.realizePlayWorld();
      const layer = runtime.createSceneLayer("hud", 0)!;
      const design = sceneLayerPlayCanvas(hud.settings.canvas, { resolution: { width: 1920, height: 1080 } }, null);
      for (const [width, height] of [[1920, 1080], [1080, 1920], [800, 600]] as const) {
        runtime.applySceneLayerResize(width, height);
        const output = sceneLayerOutputDesignSize({ width: 1920, height: 1080 }, { width, height }, false);
        const canvas = sceneLayerLayoutCanvas(design, hud.settings.canvas, output);
        const expected = resolveOverlayLayout(hud.actors, { canvas, includeUnmanagedBounds: true });
        for (const id of ["button", "label", "bar", "centre"]) {
          const live = runtime.getWorld().findActor(inLayer(layer, id))!.transform;
          const want = expected.actors.find((actor) => actor.id === id)!.transform;
          expect([live.position.x, live.position.y, live.scale.x, live.scale.y].map((value) => Math.round(value * 1e6) / 1e6), `${id} at ${width} × ${height}`)
            .toEqual([want.position[0], want.position[1], want.scale[0], want.scale[1]].map((value) => Math.round(value * 1e6) / 1e6));
        }
        // A stretched text takes the width its anchors give it as its Wrap Width, in pixels.
        const caption = runtime.getWorld().findActor(inLayer(layer, "caption"))!.components[0]!;
        const wantWrap = expected.actors.find((actor) => actor.id === "caption")!.components[0]!.properties.wrapWidth as number;
        expect(caption.getVariable("wrapWidth")).toBeCloseTo(wantWrap);
      }
      // 16:9 widens the 800 × 600 canvas to 1066.67 × 600: the bar spans the view; the button keeps its distance from the corner.
      runtime.applySceneLayerResize(1920, 1080);
      const bar = runtime.getWorld().findActor(inLayer(layer, "bar"))!.transform;
      expect(bar.scale.x).toBeCloseTo(7.6 + 32 / 3 - 8);
      expect(runtime.getWorld().findActor(inLayer(layer, "button"))!.transform.position.x).toBeCloseTo(300 + 400 / 3);
      expect(runtime.getWorld().findActor(inLayer(layer, "caption"))!.components[0]!.getVariable("wrapWidth")).toBeCloseTo(400 + 100 * (32 / 3 - 8) / 2);
      // Back at the canvas's own shape, the authored sizes return.
      runtime.applySceneLayerResize(800, 600);
      expect(runtime.getWorld().findActor(inLayer(layer, "caption"))!.components[0]!.getVariable("wrapWidth")).toBe(400);
      expect(runtime.getWorld().findActor(inLayer(layer, "bar"))!.transform.scale.x).toBeCloseTo(7.6);
    } finally { runtime.stop(); }
  });

  describe("script reads of anchored top-level actors", () => {
    const registry = createDefaultNodeRegistry();
    const own = (name: string, typeId: string) => ({ variableName: name, typeId, implicitSelf: true });
    /**
     * Read stores Get Actor Location, Get Actor Scale, Get Canvas Position and its texture's Get Component World Location;
     * Nudge sets Get Actor Location + (50, 25, 0); Turn sets a rotation; Slide tweens from Get Actor Location to 100 pixels right.
     */
    const probe = compileClassScript({
      registry, classId: "AnchorProbe", parentClassId: "SceneLayerActor",
      variables: [
        { name: "Location", type: "vec3", defaultValue: { x: 0, y: 0, z: 0 } }, { name: "Scale", type: "vec3", defaultValue: { x: 0, y: 0, z: 0 } },
        { name: "CanvasPosition", type: "vec2", defaultValue: { x: 0, y: 0 } }, { name: "CanvasSize", type: "vec2", defaultValue: { x: 0, y: 0 } },
        { name: "WorldLocation", type: "vec3", defaultValue: { x: 0, y: 0, z: 0 } },
      ],
      graph: {
        id: "event-graph", kind: "event",
        nodes: [
          graphNode(registry, "read", "flow.event.custom", { name: "Read" }),
          graphNode(registry, "location", "transform.getLocation"),
          graphNode(registry, "scale", "transform.getScale"),
          graphNode(registry, "canvas", "scene-layer.getCanvasPosition"),
          graphNode(registry, "texture", "component.get", { "default:classId": "2DTextureComponent" }),
          graphNode(registry, "world", "transform.getComponentWorldLocation"),
          graphNode(registry, "setLocation", "variables.set", own("Location", "vec3")),
          graphNode(registry, "setScale", "variables.set", own("Scale", "vec3")),
          graphNode(registry, "setPosition", "variables.set", own("CanvasPosition", "vec2")),
          graphNode(registry, "setSize", "variables.set", own("CanvasSize", "vec2")),
          graphNode(registry, "setWorld", "variables.set", own("WorldLocation", "vec3")),
          graphNode(registry, "nudge", "flow.event.custom", { name: "Nudge" }),
          graphNode(registry, "nudgeFrom", "transform.getLocation"),
          graphNode(registry, "plus", "math.add", { aType: "vec3", bType: "vec3", "default:b": { x: 50, y: 25, z: 0 } }),
          graphNode(registry, "move", "transform.setLocation"),
          graphNode(registry, "turn", "flow.event.custom", { name: "Turn" }),
          graphNode(registry, "rotate", "transform.setRotation", { "default:rotation": { pitch: 0, yaw: 0, roll: 30 } }),
          graphNode(registry, "slide", "flow.event.custom", { name: "Slide" }),
          graphNode(registry, "slideFrom", "transform.getLocation"),
          graphNode(registry, "slideTo", "math.add", { aType: "vec3", bType: "vec3", "default:b": { x: 100, y: 0, z: 0 } }),
          graphNode(registry, "tween", "tween.actorPosition", { "default:duration": 0.1 }),
        ],
        edges: [
          wire("read", "execOut", "setLocation", "execIn"), wire("setLocation", "execOut", "setScale", "execIn"),
          wire("setScale", "execOut", "setPosition", "execIn"), wire("setPosition", "execOut", "setSize", "execIn"),
          wire("setSize", "execOut", "setWorld", "execIn"),
          wire("location", "out", "setLocation", "value"), wire("scale", "out", "setScale", "value"),
          wire("canvas", "position", "setPosition", "value"), wire("canvas", "size", "setSize", "value"),
          wire("texture", "out", "world", "target"), wire("world", "out", "setWorld", "value"),
          wire("nudge", "execOut", "move", "execIn"), wire("nudgeFrom", "out", "plus", "a"), wire("plus", "out", "move", "location"),
          wire("turn", "execOut", "rotate", "execIn"),
          wire("slide", "execOut", "tween", "execIn"), wire("slideFrom", "out", "tween", "a"), wire("slideFrom", "out", "slideTo", "a"),
          wire("slideTo", "out", "tween", "b"),
        ],
      },
    });
    const panel = (id: string, position: [number, number], scale: [number, number], canvasSlot: SerializedActor["canvasSlot"]) => createActor(id, id, {
      classId: "AnchorProbe", transform: { position: [...position, 0], rotation: [0, 0, 0, 1], scale: [...scale, 1] },
      components: [{ id: `${id}-panel`, classId: "2DPanelComponent", properties: {} }], canvasSlot,
    });
    const point = (x: number, y: number) => ({ anchorMinX: x, anchorMinY: y, anchorMaxX: x, anchorMaxY: y });

    /** An 800 × 600 canvas shown on a 16:9 screen, 1066.67 × 600 pixels: the right edge is 400/3 pixels further right. */
    async function anchoredLayer() {
      const hud: SerializedSceneLayer = {
        ...createDefaultSceneLayer(),
        name: "HUD",
        settings: { ...createDefaultSceneLayer().settings, canvas: customCanvas(800, 600) },
        actors: [
          panel("badge", [300, -250], [1.6, 0.6], point(1, 1)),
          panel("bar", [0, 260], [7.6, 0.4], { anchorMinX: 0, anchorMinY: 0, anchorMaxX: 1, anchorMaxY: 0 }),
          createActor("group", "Group", { classId: "AnchorProbe", transform: { position: [200, 100, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, canvasSlot: point(1, 0.5) }),
          createActor("dot", "Dot", { classId: "AnchorProbe", parentId: "group", transform: { position: [50, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
            components: [{ id: "dot-texture", classId: "2DTextureComponent", properties: {} }] }),
        ],
      };
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: worldScene("A"), sceneLayerLibrary: { hud } });
      await runtime.loadScripts([probe]);
      runtime.realizePlayWorld();
      const layer = runtime.createSceneLayer("hud", 0)!;
      runtime.start();
      runtime.applySceneLayerResize(1920, 1080);
      runtime.tick();
      const actor = (id: string) => runtime.getWorld().findActor(inLayer(layer, id))!;
      const read = (id: string) => {
        runtime.invokeScriptEvent("AnchorProbe", "Read", actor(id));
        const vector = (name: string) => Object.values(actor(id).getVariable(name) as Record<string, number>);
        return { location: vector("Location"), scale: vector("Scale"), canvasPosition: vector("CanvasPosition"), canvasSize: vector("CanvasSize"), world: vector("WorldLocation") };
      };
      const run = (id: string, event: string) => { runtime.invokeScriptEvent("AnchorProbe", event, actor(id)); runtime.tick(); };
      return { runtime, actor, read, run };
    }
    const close = (actual: number[], expected: number[]) => expect(actual.map((value) => Math.round(value * 1e6) / 1e6)).toEqual(expected.map((value) => Math.round(value * 1e6) / 1e6));

    it("reads the design position and size where anchors move or stretch the actor, and its laid-out rectangle from Get Canvas Position", async () => {
      const { runtime, actor, read } = await anchoredLayer();
      try {
        // Drawn: the badge follows the right edge, the bar stretches across the view.
        expect(actor("badge").transform.position.x).toBeCloseTo(300 + 400 / 3);
        expect(actor("bar").transform.scale.x).toBeCloseTo(7.6 + 8 / 3);
        const badge = read("badge");
        close(badge.location, [300, -250, 0]);
        close(badge.canvasPosition, [300 + 400 / 3, -250]);
        close(badge.canvasSize, [160, 60]);
        const bar = read("bar");
        close(bar.scale, [7.6, 0.4, 1]);
        close(bar.canvasSize, [760 + 800 / 3, 40]);
      } finally { runtime.stop(); }
    });

    it("moves an anchored actor by exactly the delta a script adds to Get Actor Location, at any view shape", async () => {
      const { runtime, actor, read, run } = await anchoredLayer();
      try {
        for (const [width, height] of [[1920, 1080], [1080, 1920], [800, 600]] as const) {
          runtime.applySceneLayerResize(width, height);
          runtime.tick();
          const before = read("badge").location, drawn = actor("badge").transform.position;
          const drawnBefore = [drawn.x, drawn.y];
          run("badge", "Nudge");
          close(read("badge").location, [before[0]! + 50, before[1]! + 25, 0]);
          close([drawn.x, drawn.y], [drawnBefore[0]! + 50, drawnBefore[1]! + 25]);
        }
        close(read("badge").location, [450, -175, 0]);
      } finally { runtime.stop(); }
    });

    it("keeps an anchored actor's design position when a script sets only its rotation", async () => {
      const { runtime, actor, read, run } = await anchoredLayer();
      try {
        run("badge", "Turn");
        run("badge", "Turn");
        close(read("badge").location, [300, -250, 0]);
        expect(actor("badge").transform.position.x).toBeCloseTo(300 + 400 / 3);
      } finally { runtime.stop(); }
    });

    it("tweens an anchored actor from its design position", async () => {
      const { runtime, actor, read, run } = await anchoredLayer();
      try {
        run("badge", "Slide");
        // One 1/60 s step of the 0.1 s tween: a sixth of the way from the design position.
        expect(read("badge").location[0]).toBeCloseTo(300 + 100 / 6);
        for (let tick = 0; tick < 10; tick++) runtime.tick();
        close(read("badge").location, [400, -250, 0]);
        expect(actor("badge").transform.position.x).toBeCloseTo(400 + 400 / 3);
      } finally { runtime.stop(); }
    });

    it("reads a child's own location unchanged and its world location where it is drawn, with its anchored parent's move", async () => {
      const { runtime, read } = await anchoredLayer();
      try {
        close(read("group").location, [200, 100, 0]);
        const dot = read("dot");
        close(dot.location, [50, 0, 0]);
        close(dot.world, [200 + 400 / 3 + 50, 100, 0]);
        close(dot.canvasPosition, [200 + 400 / 3 + 50, 100]);
      } finally { runtime.stop(); }
    });
  });

  it("keeps graph-created overlays across scene travel until remove or clear", () => {
    const hud = overlayLayer();
    const levelA = worldScene("A");
    const levelB = worldScene("B");
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: levelA,
      playSceneGuid: "a",
      sceneLibrary: { a: levelA, b: levelB },
      sceneLayerLibrary: { hud },
    });
    runtime.realizePlayWorld();
    const created = runtime.createSceneLayer("hud", 5);
    expect(created?.ownerSceneGuid).toBeNull();
    expect(created?.zOrder).toBe(5);
    runtime.executeConsoleCommand("changescene b");
    expect(runtime.getWorld().getSceneLayers()).toHaveLength(1);
    expect(
      runtime.getWorld().getActors().some((actor) => actor.guid === inLayer(created, "banner")),
    ).toBe(true);

    runtime.removeSceneLayer(created!.guid);
    expect(runtime.getWorld().getSceneLayers()).toHaveLength(0);

    runtime.createSceneLayer("hud", 0);
    runtime.createSceneLayer("hud", 1);
    runtime.clearSceneLayers();
    expect(runtime.getWorld().getSceneLayers()).toHaveLength(0);
  });

  async function tickLayerRuntime(onTick: string, maxActors?: number) {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      ...(maxActors ? { maxActors } : {}),
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: worldScene("A"),
      sceneLayerLibrary: { hud: overlayLayer() },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([{
      assetGuid: "layer-script",
      classId: "LayerScript",
      source: `let done = false;\nexport function onTick(ctx) { if (done) return; done = true; ${onTick} }`,
      anchors: [],
      entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
    }]);
    runtime.realizePlayWorld();
    const actor = runtime.spawnScriptedActor({ classId: "LayerScript" });
    runtime.start();
    commands.length = 0;
    runtime.tick();
    runtime.tick();
    const layerCommands = commands.flatMap((command) =>
      (command.type === "spawn" && command.sceneLayerId) || command.type === "despawn" || command.type === "sceneLayerRemove"
        ? [command.type === "sceneLayerRemove" ? command.type : `${command.type}:${command.slotId}`] : []);
    return { runtime, layerCommands, commands, actor };
  }

  it("keeps the render slots of a layer created during a tick, before its actors commit", async () => {
    const { runtime, layerCommands } = await tickLayerRuntime("ctx.createSceneLayer('hud', 0);");
    const [layer] = runtime.getWorld().getSceneLayers();
    expect(runtime.getWorld().findActor(inLayer(layer, "banner"))).toBeTruthy();
    expect(layerCommands).toEqual([expect.stringMatching(/^spawn:/)]);
    runtime.stop();
  });

  it("sets and gets a layer's and an actor's Z-Order from a script, sending each layer change once", async () => {
    // The first tick creates the layers; the second, once their actors are in the world, reorders.
    const { runtime, commands, actor } = await tickLayerRuntime(`
      if (!ctx.getVariable("layers")) {
        ctx.setVariable("layers", [ctx.createSceneLayer('hud', 0), ctx.createSceneLayer('hud', 5)]);
        done = false;
        return;
      }
      const [low, high] = ctx.getVariable("layers");
      ctx.setSceneLayerZOrder(low, 10.7);
      ctx.setSceneLayerZOrder(low, 10);
      ctx.setSceneLayerZOrder(ctx.self, 3);
      ctx.setSceneLayerZOrder(low, NaN);
      ctx.setSceneLayerZOrder(high, Infinity);
      const [banner] = ctx.getAllActorsOfClass('SceneLayerActor').filter((entry) => ctx.getOwningSceneLayer(entry) === low);
      ctx.setActorZOrder(banner, 99);
      ctx.setActorZOrder(ctx.self, -4);
      ctx.setVariable("orders", [ctx.getSceneLayerZOrder(low), ctx.getSceneLayerZOrder(high), ctx.getSceneLayerZOrder(ctx.self),
        ctx.getActorZOrder(banner), ctx.getActorZOrder(ctx.self)]);`);
    try {
      const [low, high] = actor!.getVariable("layers") as Array<{ guid: string; zOrder: number }>;
      expect(commands.flatMap((command) => command.type === "sceneLayerZOrder" ? [command] : []))
        .toEqual([{ type: "sceneLayerZOrder", layerId: low!.guid, zOrder: 10 }]);
      expect([low!.zOrder, high!.zOrder]).toEqual([10, 5]);
      // A world actor's Z-Order is stored as a layer actor's is: its negated local Z.
      expect(actor!.getVariable("orders")).toEqual([10, 5, 0, 99, -4]);
      expect(runtime.getWorld().findActor(inLayer(low, "banner"))!.transform.position.z).toBe(-99);
      expect(actor!.transform.position.z).toBe(4);
    } finally { runtime.stop(); }
  });

  it("draws a layer actor at the Z-Order a script sets: its slot's depth moves, its hierarchy paint order stays", async () => {
    // Paint order breaks Z-Order ties only: the renderer sorts by depth first, so Set Actor Z-Order needs no new rank.
    const { runtime, commands } = await tickLayerRuntime(`
      if (!ctx.getVariable("layer")) { ctx.setVariable("layer", ctx.createSceneLayer('hud', 0)); done = false; return; }
      const layer = ctx.getVariable("layer");
      const [banner] = ctx.getAllActorsOfClass('SceneLayerActor').filter((entry) => ctx.getOwningSceneLayer(entry) === layer);
      ctx.setActorZOrder(banner, 7);`, 16);
    try {
      const [layer] = runtime.getWorld().getSceneLayers();
      const spawn = commands.find((command) => command.type === "spawn" && command.actorGuid === inLayer(layer, "banner"));
      if (spawn?.type !== "spawn") throw new Error("Missing the banner's spawn");
      const snapshot = new Float32Array(snapshotFloatCount(16));
      expect(runtime.copySnapshot(snapshot)).toBe(true);
      const slots = Array.from({ length: readSnapshotHeader(snapshot).actorCount }, (_, index) => readActorSlot(snapshot, index));
      expect(slots.find((slot) => slot.slotId === spawn.slotId)?.position.z).toBe(-7);
      expect(commands.filter((command) => command.type === "setOverlayPaintOrder" && command.slotId === spawn.slotId))
        .toEqual([{ type: "setOverlayPaintOrder", slotId: spawn.slotId, rank: expect.any(Number), components: [] }]);
    } finally { runtime.stop(); }
  });

  it("moves, turns and zooms a layer's Layer Camera from a script, sending each change once", async () => {
    const { runtime, commands, actor } = await tickLayerRuntime(`
      const layer = ctx.createSceneLayer('hud', 0);
      const camera = ctx.getVariableFrom(layer, "layerCamera");
      ctx.setVariableOn(camera, "location", { x: 3, y: -1 });
      ctx.callComponentFunction(camera, "addLayerCameraOffset", { delta: { x: 1, y: 1 } });
      ctx.setVariableOn(camera, "rotation", 30);
      ctx.setVariableOn(camera, "zoom", 2);
      ctx.setVariableOn(camera, "zoom", 2);
      ctx.setVariableOn(camera, "location", { x: Number.NaN, y: 5 });
      ctx.setVariable("camera", [ctx.getVariableFrom(camera, "location"), ctx.getVariableFrom(camera, "rotation"), ctx.getVariableFrom(camera, "zoom")]);
      ctx.setVariable("owning", ctx.getOwningSceneLayer(ctx.self));
      ctx.setVariable("worldActorCamera", ctx.getVariableFrom(ctx.self, "layerCamera"));
      ctx.removeSceneLayer(layer);
      ctx.setVariableOn(camera, "zoom", 3);
      ctx.setVariable("removedCameraDestroyed", camera.destroyed);`);
    try {
      expect(commands.flatMap((command) => command.type === "sceneLayerCamera" ? [command.camera] : [])).toEqual([
        { x: 3, y: -1, rotation: 0, zoom: 1 },
        { x: 4, y: 0, rotation: 0, zoom: 1 },
        { x: 4, y: 0, rotation: 30, zoom: 1 },
        { x: 4, y: 0, rotation: 30, zoom: 2 },
        { x: 4, y: 5, rotation: 30, zoom: 2 },
      ]);
      expect(actor!.getVariable("camera")).toEqual([{ x: 4, y: 5 }, 30, 2]);
      // A world actor belongs to no layer, so it has no Layer Camera; a removed layer's camera is destroyed.
      expect(actor!.getVariable("owning")).toBeNull();
      expect(actor!.getVariable("worldActorCamera")).toBeNull();
      expect(actor!.getVariable("removedCameraDestroyed")).toBe(true);
    } finally { runtime.stop(); }
  });

  it("starts each layer instance's camera on the asset's Camera Location", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, playScene: worldScene("A"),
      sceneLayerLibrary: { hud: { ...overlayLayer(), settings: { ...overlayLayer().settings, cameraLocation: [6, -2] } } },
      onCommand: (command) => commands.push(command),
    });
    try {
      runtime.realizePlayWorld();
      const layer = runtime.createSceneLayer("hud", 0);
      expect(layer?.camera.state).toEqual({ x: 6, y: -2, rotation: 0, zoom: 1 });
      expect(commands.find((command) => command.type === "sceneLayerCreate")).toMatchObject({ camera: { x: 6, y: -2, rotation: 0, zoom: 1 } });
    } finally { runtime.stop(); }
  });

  it("despawns the queued actors of a layer removed in the tick that created it", async () => {
    const { runtime, layerCommands } = await tickLayerRuntime("ctx.removeSceneLayer(ctx.createSceneLayer('hud', 0));");
    const slot = layerCommands[0]!.slice("spawn:".length);
    expect(layerCommands).toEqual([`spawn:${slot}`, `despawn:${slot}`, "sceneLayerRemove"]);
    expect(runtime.getWorld().getSceneLayers()).toHaveLength(0);
    runtime.stop();
  });

  it("sends no commands after Stop cancels a latent create still waiting for readiness", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: { ...worldScene("A"), actors: [createActor("caller", "Caller", { classId: "LayerCaller" })] },
      playSceneGuid: "world",
      sceneLayerLibrary: { hud: overlayLayer() },
      deferSceneModelsReady: true,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([{
      assetGuid: "layer-caller",
      classId: "LayerCaller",
      parentClassId: "Actor",
      source: "export async function begin(ctx) { await ctx.createSceneLayerAsync('hud', 0); ctx.self.setVariable('created', true); }",
      anchors: [],
      entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: true }],
    }]);
    runtime.realizePlayWorld();
    runtime.start();
    runtime.notifySceneModelsReady("world", 1);
    await vi.waitFor(() => expect(commands.some((command) => command.type === "sceneLayerRealized")).toBe(true));
    expect(runtime.getWorld().findActor("caller")!.getVariable("created")).toBeUndefined();
    commands.length = 0;
    runtime.stop();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(commands).toEqual([]);
  });

  it("never shares a guid between a global layer's actor and a later Scene actor with the same authored id", () => {
    const hud: SerializedSceneLayer = {
      ...overlayLayer(),
      actors: [createActor("B-hero", "Badge", { classId: "SceneLayerActor" })],
    };
    const levelA = worldScene("A");
    const levelB = worldScene("B");
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: levelA,
      playSceneGuid: "a",
      sceneLibrary: { a: levelA, b: levelB },
      sceneLayerLibrary: { hud },
    });
    try {
      runtime.realizePlayWorld();
      const layer = runtime.createSceneLayer("hud", 0)!;
      runtime.executeConsoleCommand("changescene b");
      const world = runtime.getWorld();
      const hero = world.findActor("B-hero");
      expect(hero?.sceneLayerId).toBeNull();
      expect(world.findActor(inLayer(layer, "B-hero"))?.sceneLayerId).toBe(layer.guid);
      expect(world.getActors().filter((actor) => actor.guid === "B-hero")).toEqual([hero]);
    } finally { runtime.stop(); }
  });

  it("resolves actor references to the same layer instance's actors", () => {
    const hud: SerializedSceneLayer = {
      ...overlayLayer(),
      actors: [
        createActor("target", "Target", { classId: "SceneLayerActor" }),
        createActor("pointer", "Pointer", {
          classId: "SceneLayerActor",
          properties: { target: { $sceneValue: "reference", actorId: "target" } },
        }),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: worldScene("A"),
      sceneLayerLibrary: { hud },
    });
    try {
      runtime.realizePlayWorld();
      const world = runtime.getWorld();
      for (const layer of [runtime.createSceneLayer("hud", 0)!, runtime.createSceneLayer("hud", 1)!]) {
        expect(world.findActor(inLayer(layer, "pointer"))?.getVariable("target"))
          .toBe(world.findActor(inLayer(layer, "target")));
      }
    } finally { runtime.stop(); }
  });

  it("logs an error when unregistering a missing Scene Layer post-process without throwing", () => {
    const commands: CommandMessage[] = [];
    const hud = overlayLayer();
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: worldScene("A"),
      sceneLayerLibrary: { hud },
      onCommand: (command) => commands.push(command),
    });
    runtime.realizePlayWorld();
    runtime.createSceneLayer("hud", 0);
    expect(() =>
      runtime.unregisterSceneLayerPostProcess("missing-pp"),
    ).not.toThrow();
    expect(
      commands.some(
        (command) =>
          command.type === "log" &&
          command.severity === "error" &&
          command.message.includes("post-process"),
      ),
    ).toBe(true);
  });

  it("starts the shared Scene Layer post-processing from the Project Setting, sends it before the first layer, and keeps it past every layer", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: worldScene("A"),
      sceneLayerLibrary: { hud: overlayLayer() },
      sceneLayerPostProcessStack: [{ id: "bloom-pass", materialGuid: "bloom", enabled: true }],
      onCommand: (command) => commands.push(command),
    });
    try {
      runtime.realizePlayWorld();
      const stacks = () => commands.flatMap((command) => command.type === "sceneLayerPostProcess" ? [command.postProcessStack] : []);
      // Nothing to draw it over yet.
      expect(stacks()).toEqual([]);
      const layer = runtime.createSceneLayer("hud", 4)!;
      const sent = commands.findIndex((command) => command.type === "sceneLayerPostProcess");
      expect(sent).toBeGreaterThanOrEqual(0);
      expect(sent).toBeLessThan(commands.findIndex((command) => command.type === "sceneLayerLoading"));
      expect(stacks()).toEqual([[{ id: "bloom-pass", materialGuid: "bloom", enabled: true }]]);
      expect(commands.find((command) => command.type === "sceneLayerCreate")).not.toHaveProperty("postProcessStack");
      // Every layer shares it: a second layer sends nothing more.
      runtime.createSceneLayer("hud", 5);
      expect(stacks()).toHaveLength(1);
      const stack = runtime.getWorld().sceneLayerPostProcessing;
      runtime.registerSceneLayerPostProcess("vignette");
      expect(stack.postProcessStack.map((entry) => entry.materialGuid)).toEqual(["bloom", "vignette"]);
      expect(stacks().at(-1)!.map((entry) => entry.materialGuid)).toEqual(["bloom", "vignette"]);
      runtime.removeSceneLayer(layer.guid);
      runtime.clearSceneLayers();
      expect(stack.postProcessStack.map((entry) => entry.materialGuid)).toEqual(["bloom", "vignette"]);
      // A Project Setting pass is removed like a registered one.
      runtime.unregisterSceneLayerPostProcess("bloom");
      expect(stack.postProcessStack).toEqual([{ id: expect.any(String), materialGuid: "vignette", enabled: true }]);
      expect(stacks().at(-1)).toEqual(stack.postProcessStack);
      const removedId = stack.postProcessStack[0]!.id;
      runtime.unregisterSceneLayerPostProcess("vignette");
      runtime.registerSceneLayerPostProcess("vignette");
      expect(stack.postProcessStack[0]!.id).not.toBe(removedId);
    } finally { runtime.stop(); }
  });

  it("tags overlay spawn commands with their layer", () => {
    const commands: CommandMessage[] = [];
    const hud = {
      ...overlayLayer(),
      actors: [
        createActor("banner", "Banner", {
          classId: "SceneLayerActor",
          components: [
            {
              id: "tex",
              classId: "2DTextureComponent",
              properties: { textureGuid: "albedo-1" },
            },
          ],
        }),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      maxActors: 16,
      playScene: worldScene("A"),
      sceneLayerLibrary: { hud },
      onCommand: (command) => commands.push(command),
    });
    runtime.realizePlayWorld();
    const layer = runtime.createSceneLayer("hud", 4)!;
    expect(
      commands.some(
        (command) =>
          command.type === "spawn" &&
          command.actorGuid === inLayer(layer, "banner") &&
          command.sceneLayerId === layer.guid,
      ),
    ).toBe(true);
    expect(
      commands.some(
        (command) =>
          command.type === "assignMesh" &&
          command.actorGuid === inLayer(layer, "banner") &&
          command.sceneLayerId === layer.guid,
      ),
    ).toBe(true);
    runtime.start();
    runtime.tick();
    const buf = new Float32Array(snapshotFloatCount(16));
    expect(runtime.copySnapshot(buf)).toBe(true);
    const overlaySlots = [...Array(8).keys()]
      .map((index) => readActorSlot(buf, index))
      .filter((slot) => (slot.flags & SNAPSHOT_FLAG_OVERLAY) === SNAPSHOT_FLAG_OVERLAY);
    expect(overlaySlots.length).toBeGreaterThan(0);
    expect(
      overlaySlots.every(
        (slot) => (slot.flags & SNAPSHOT_FLAG_VISIBLE) === SNAPSHOT_FLAG_VISIBLE,
      ),
    ).toBe(true);
  });

  it("skips disabled scene-owned layers and remints actor guids for a second instance", () => {
    const hud = overlayLayer();
    const level = worldScene("A", [
      { assetGuid: "hud", zOrder: 0, enabled: false },
    ]);
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: level,
      playSceneGuid: "a",
      sceneLayerLibrary: { hud },
    });
    runtime.realizePlayWorld();
    expect(runtime.getWorld().getSceneLayers()).toHaveLength(0);
    const first = runtime.createSceneLayer("hud", 0)!;
    const second = runtime.createSceneLayer("hud", 1)!;
    expect(first.guid).not.toBe(second.guid);
    expect(runtime.getWorld().findActor(inLayer(first, "banner"))?.sceneLayerId).toBe(first.guid);
    expect(runtime.getWorld().findActor(inLayer(second, "banner"))?.sceneLayerId).toBe(second.guid);
    expect(
      runtime
        .getWorld()
        .getActors()
        .filter((actor) => actor.sceneLayerId === second.guid),
    ).toHaveLength(1);
  });

  it("simulates overlay rigid bodies in a dedicated 2D world that ignores world colliders", () => {
    const hud: SerializedSceneLayer = {
      ...createDefaultSceneLayer(),
      name: "HUD",
      settings: {
        ...createDefaultSceneLayer().settings,
        canvas: customCanvas(1600, 900),
        physicsEnabled: true,
      },
      actors: [
        createActor("chip", "Chip", {
          classId: "SceneLayerActor",
          transform: {
            position: [0, 5, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          },
          components: [
            {
              id: "rb",
              classId: "RigidBodyComponent",
              properties: { motionType: "dynamic", mass: 1, gravityScale: 1 },
            },
            {
              id: "col",
              classId: "ColliderComponent",
              properties: {
                shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
              },
            },
          ],
        }),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      physicsWorld: "3d",
      playScene: worldScene("A"),
      sceneLayerLibrary: { hud },
    });
    runtime.realizePlayWorld();
    const world = runtime.getWorld();
    const shelf = world.createActor({
      classId: "Actor",
      transform: {
        position: { x: 0, y: 4, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      },
    });
    shelf.attachComponent(
      world.createComponent({
        classId: "RigidBodyComponent",
        variables: { motionType: "static", mass: 0, gravityScale: 0 },
      }),
    );
    shelf.attachComponent(
      world.createComponent({
        classId: "ColliderComponent",
        variables: {
          shape: { kind: "box", halfExtents: { x: 5, y: 0.5, z: 5 } },
        },
      }),
    );
    world.spawnActorNow(shelf);
    const layer = runtime.createSceneLayer("hud", 0);
    runtime.start();
    for (let i = 0; i < 90; i++) runtime.tick();
    expect(world.findActor(inLayer(layer, "chip"))?.transform.position.y).toBeLessThan(3);
    runtime.stop();
  });

  it("keeps each layer's authored gravity when native layer worlds load", async () => {
    // Native layer worlds simulate in pixels: 100-pixel chips under 400 and 981 pixels per second squared.
    const up = physicsLayer("Up", [0, 400, 0], [fallingChip("chip", 0, 50)]);
    const down = physicsLayer("Down", [0, -981, 0], [fallingChip("chip", 0, 50)]);
    const level = worldScene("A", [
      { assetGuid: "up", zOrder: 0, enabled: true },
      { assetGuid: "down", zOrder: 1, enabled: true },
    ]);
    const runtime = createInProcessRuntime({
      seed: 1,
      playScene: level,
      playSceneGuid: "a",
      sceneLibrary: { a: level },
      sceneLayerLibrary: { up, down },
    });
    try {
      await createPlayBootCoordinator().play(runtime);
      for (let i = 0; i < 30; i++) runtime.tick();
      const world = runtime.getWorld();
      const [upLayer, downLayer] = world.getSceneLayers();
      expect(runtime.getSceneLayerPhysicsSync(upLayer!.guid)?.getBackend().constructor.name).toBe("Rapier2DPhysicsBackend");
      // Each native world keeps its own layer's gravity, not the first layer's.
      expect(world.findActor(inLayer(upLayer, "chip"))?.transform.position.y).toBeGreaterThan(50);
      expect(world.findActor(inLayer(downLayer, "chip"))?.transform.position.y).toBeLessThan(-50);
    } finally {
      runtime.stop();
    }
  });

  it("invokes overlay button events on the actor class and ignores missing buttons", async () => {
    const commands: CommandMessage[] = [];
    const hud = overlayLayer();
    hud.actors[0] = createActor("banner", "Banner", {
      classId: "SceneLayerActor",
      components: [{ id: "btn", classId: "2DButtonComponent", properties: {} }],
    });
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: worldScene("A"),
      sceneLayerLibrary: { hud },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      {
        assetGuid: "hud-script",
        classId: "SceneLayerActor",
        parentClassId: "Actor",
        source:
          'export function onClick(ctx) { ctx.log("log", "Click", String(ctx.self?.guid ?? "")); }',
        anchors: [],
        entryPoints: [
          {
            name: "onClick",
            event: "onClick",
            isAsync: false,
            componentId: "btn",
          },
        ],
      },
    ]);
    runtime.realizePlayWorld();
    const layer = runtime.createSceneLayer("hud", 0);
    runtime.applySceneLayerPointer({
      type: "sceneLayerPointer",
      layerId: "any",
      actorGuid: inLayer(layer, "banner"),
      event: "onClick",
    });
    expect(
      commands.some(
        (command) =>
          command.type === "log" &&
          command.category === "Click" &&
          command.message === inLayer(layer, "banner"),
      ),
    ).toBe(true);
    const before = commands.length;
    runtime.applySceneLayerPointer({
      type: "sceneLayerPointer",
      layerId: "gone",
      actorGuid: "missing",
      event: "onClick",
    });
    expect(commands).toHaveLength(before);
  });

  it("invokes overlay click only on the entry bound to that 2D Button", async () => {
    const commands: CommandMessage[] = [];
    const hud = overlayLayer();
    hud.actors[0] = createActor("banner", "Banner", {
      classId: "SceneLayerActor",
      components: [
        { id: "btn-1", classId: "2DButtonComponent", properties: {} },
        { id: "btn-2", classId: "2DButtonComponent", properties: {} },
      ],
    });
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: worldScene("A"),
      sceneLayerLibrary: { hud },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      {
        assetGuid: "hud-script",
        classId: "SceneLayerActor",
        parentClassId: "Actor",
        source: [
          'export function onClick(ctx) { ctx.log("log", "One", "a"); }',
          'export function onClick_2(ctx) { ctx.log("log", "Two", "b"); }',
        ].join("\n"),
        anchors: [],
        entryPoints: [
          {
            name: "onClick",
            event: "onClick",
            isAsync: false,
            componentId: "btn-1",
          },
          {
            name: "onClick_2",
            event: "onClick",
            isAsync: false,
            componentId: "btn-2",
          },
        ],
      },
    ]);
    runtime.realizePlayWorld();
    const layer = runtime.createSceneLayer("hud", 0);
    runtime.applySceneLayerPointer({
      type: "sceneLayerPointer",
      layerId: "any",
      actorGuid: inLayer(layer, "banner"),
      event: "onClick",
      componentId: "btn-1",
    });
    expect(
      commands.filter(
        (command) => command.type === "log" && command.category === "One",
      ),
    ).toHaveLength(1);
    expect(
      commands.filter(
        (command) => command.type === "log" && command.category === "Two",
      ),
    ).toHaveLength(0);
  });

  describe("script reads of a size layout gave a component", () => {
    /**
     * A 400 px Vertical Box holding a Slider authored 100 px wide, which the stack's Fill cross alignment widens to 400,
     * and a Fill text authored with no Wrap Width. Read logs the Slider's Width and the text's Wrap Width; Bump adds 50
     * to the Width it reads; Laid sets the Width to the laid-out 400, Same to the authored 100.
     */
    async function sizedSession() {
      const commands: CommandMessage[] = [];
      const hud = overlayLayer();
      hud.actors[0] = createActor("menu", "Menu", { classId: "SizeProbe", components: [
        { id: "column", classId: "2DVerticalBoxComponent", properties: { width: 400, height: 400 } },
        { id: "slider", classId: "2DSliderComponent", parentId: "column", properties: { width: 100, height: 60 } },
        { id: "label", classId: "2DTextComponent", parentId: "column", properties: { text: "Hi", layoutSlot: { size: "fill" } } },
      ] });
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: worldScene("A"), sceneLayerLibrary: { hud }, onCommand: (command) => commands.push(command) });
      const slider = 'ctx.getComponentById(ctx.self, "slider")', label = 'ctx.getComponentById(ctx.self, "label")';
      await runtime.loadScripts([{
        assetGuid: "size-probe", classId: "SizeProbe", parentClassId: "SceneLayerActor", anchors: [],
        source: [
          `export function read(ctx) { ctx.log("log", "Size", String(ctx.getVariableFrom(${slider}, "width")) + " " + String(ctx.getVariableFrom(${label}, "wrapWidth") ?? 0)); }`,
          `export function bump(ctx) { ctx.setVariableOn(${slider}, "width", ctx.getVariableFrom(${slider}, "width") + 50); }`,
          `export function laid(ctx) { ctx.setVariableOn(${slider}, "width", 400); }`,
          `export function same(ctx) { ctx.setVariableOn(${slider}, "width", 100); }`,
          // Tween Text Wrap Size with no duration: writes B (the actor's Wrap variable) at once.
          `export function wrap(ctx) { const b = { x: ctx.getVariable("Wrap"), y: 0 }; ctx.tweenProperty(${label}, "text.wrapSize", "vec2", b, b, 0, null); }`,
        ].join("\n"),
        entryPoints: [{ name: "read", event: "Read", isAsync: false }, { name: "bump", event: "Bump", isAsync: false }, { name: "laid", event: "Laid", isAsync: false }, { name: "same", event: "Same", isAsync: false },
          { name: "wrap", event: "Wrap", isAsync: false }],
      }]);
      runtime.realizePlayWorld();
      const layer = runtime.createSceneLayer("hud", 0)!;
      runtime.start(); runtime.tick();
      const menu = runtime.getWorld().findActor(inLayer(layer, "menu"))!;
      const component = (id: string) => menu.components.find((entry) => entry.guid === id)!;
      const read = () => {
        runtime.invokeScriptEvent("SizeProbe", "Read", menu);
        return commands.flatMap((command) => command.type === "log" && command.category === "Size" ? [command.message] : []).at(-1);
      };
      const run = (event: string) => { runtime.invokeScriptEvent("SizeProbe", event, menu); runtime.tick(); };
      return { runtime, component, read, run };
    }

    it("reads the authored size where a Fill slot sets the drawn one, so Get then Set round-trips", async () => {
      const { runtime, component, read, run } = await sizedSession();
      try {
        // Drawn at the stack's width; read as authored (no Wrap Width on the text).
        expect(component("slider").getVariable("width")).toBe(400);
        expect(component("label").getVariable("wrapWidth")).toBeGreaterThan(0);
        expect(read()).toBe("100 0");
        run("Bump");
        expect(read()).toBe("150 0");
        expect(component("slider").getVariable("width")).toBe(400);
        // Writing the laid-out value itself makes it the authored one.
        run("Laid");
        expect(read()).toBe("400 0");
        run("Bump");
        expect(read()).toBe("450 0");
      } finally { runtime.stop(); }
    });

    it("draws a control at its slot's size after a script writes the size it already has", async () => {
      const { runtime, component, read, run } = await sizedSession();
      try {
        run("Same");
        expect(component("slider").getVariable("width")).toBe(400);
        expect(read()).toBe("100 0");
      } finally { runtime.stop(); }
    });

    it("lets a tween that writes the laid-out size make it the authored one", async () => {
      const { runtime, component, read, run } = await sizedSession();
      try {
        // Tween Text Wrap Size writing exactly the wrap the Fill gave the text: the text keeps it as its own.
        const laidOut = component("label").getVariable("wrapWidth") as number;
        component("label").owner!.setVariable("Wrap", laidOut);
        run("Wrap");
        expect(read()).toBe(`100 ${laidOut}`);
      } finally { runtime.stop(); }
    });
  });

  describe("2D Button states", () => {
    const STATE_MATERIALS = { normalMaterialGuid: "mat-normal", hoveredMaterialGuid: "mat-hovered", pressedMaterialGuid: "mat-pressed", disabledMaterialGuid: "mat-disabled", focusedMaterialGuid: "mat-focused" };
    /** A layer holding one button actor (`properties` on its button) whose Class logs every pointer event, and a way to send them. */
    async function buttonSession(properties: Record<string, unknown>, neighbour = false) {
      const commands: CommandMessage[] = [];
      const hud = overlayLayer();
      hud.actors[0] = createActor("banner", "Banner", { classId: "SceneLayerActor", components: [{ id: "btn", classId: "2DButtonComponent", properties }] });
      // A second focusable button to the right, for focus to move to.
      if (neighbour) hud.actors.push(createActor("next", "Next", { classId: "SceneLayerActor", transform: { position: [300, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        components: [{ id: "next-btn", classId: "2DButtonComponent", properties: {} }] }));
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: worldScene("A"), sceneLayerLibrary: { hud }, onCommand: (command) => commands.push(command) });
      const events = ["onMouseEnter", "onMouseLeave", "onPressStart", "onPressEnd", "onClick"] as const;
      await runtime.loadScripts([{
        assetGuid: "hud-script", classId: "SceneLayerActor", parentClassId: "Actor",
        source: events.map((event) => `export function ${event}(ctx) { ctx.log("log", "Button", "${event}"); }`).join("\n"),
        anchors: [], entryPoints: events.map((event) => ({ name: event, event, isAsync: false, componentId: "btn" })),
      }]);
      runtime.realizePlayWorld();
      const layer = runtime.createSceneLayer("hud", 0);
      runtime.start(); runtime.tick();
      const button = runtime.getWorld().findActor(inLayer(layer, "banner"))!.components[0]!;
      const send = (event: (typeof events)[number]) => runtime.applySceneLayerPointer({ type: "sceneLayerPointer", layerId: layer!.guid, actorGuid: inLayer(layer, "banner"), event, componentId: "btn" });
      const heard = () => commands.flatMap((command) => command.type === "log" && command.category === "Button" ? [command.message] : []);
      /** The Material the button was last sent: its assignment's, or a later Material assignment's. */
      const material = () => {
        const last = commands.filter((command) => command.type === "assignMaterial" || command.type === "assignMesh" && command.actorGuid === inLayer(layer, "banner")).at(-1)!;
        return last.type === "assignMaterial" ? last.materialAssetGuid : (last as Extract<CommandMessage, { type: "assignMesh" }>).meshAssetGuid;
      };
      /** One tick with these keys going down or up (the Activate key is Enter; arrows navigate). */
      const keys = (...presses: Array<[code: string, phase: "down" | "up"]>) => {
        runtime.pushInput(presses.map(([code, phase]) => ({ kind: "key" as const, tick: 0, code, phase })));
        runtime.tick();
      };
      return { runtime, button, send, heard, material, commands, keys };
    }

    it("tracks Hovered and Pressed from the pointer, runs each event once, and draws each state's Material by priority", async () => {
      const { runtime, button, send, heard, material } = await buttonSession(STATE_MATERIALS);
      try {
        expect(material()).toBe("mat-normal");
        send("onMouseEnter");
        expect(button.getVariable("hovered")).toBe(true);
        expect(material()).toBe("mat-hovered");
        send("onPressStart");
        // Pressed wins over Hovered, and over the Focused the press gave it.
        expect(button.getVariable("pressed")).toBe(true);
        expect(button.getVariable("focused")).toBe(true);
        expect(material()).toBe("mat-pressed");
        send("onPressEnd"); send("onClick");
        expect(button.getVariable("pressed")).toBe(false);
        expect(material()).toBe("mat-hovered");
        send("onMouseLeave");
        expect(button.getVariable("hovered")).toBe(false);
        expect(material()).toBe("mat-focused");
        expect(heard()).toEqual(["onMouseEnter", "onPressStart", "onPressEnd", "onClick", "onMouseLeave"]);
        // A release outside it (no Click from the host) ends the press with no Click.
        send("onPressStart"); send("onPressEnd");
        expect(heard().filter((event) => event === "onClick")).toHaveLength(1);
      } finally { runtime.stop(); }
    });

    it("shows Pressed while the focus Activate key is held, from down to up, then clicks", async () => {
      const { runtime, button, heard, material, keys } = await buttonSession(STATE_MATERIALS);
      try {
        // Nothing has the focus yet: the key does nothing until an arrow key gives it.
        keys(["Enter", "down"], ["Enter", "up"]);
        expect([button.getVariable("focused") ?? false, heard()]).toEqual([false, []]);
        keys(["ArrowDown", "down"], ["ArrowDown", "up"]);
        keys(["Enter", "down"]);
        // Pressed wins over Focused.
        expect(button.getVariable("focused")).toBe(true);
        expect(button.getVariable("pressed")).toBe(true);
        expect(material()).toBe("mat-pressed");
        expect(heard()).toEqual(["onPressStart"]);
        // Still held on later ticks.
        runtime.tick();
        expect(button.getVariable("pressed")).toBe(true);
        keys(["Enter", "up"]);
        expect(button.getVariable("pressed")).toBe(false);
        expect(material()).toBe("mat-focused");
        expect(heard()).toEqual(["onPressStart", "onPressEnd", "onClick"]);
        // A tap within one tick runs the same events and ends Pressed in that tick.
        keys(["Enter", "down"], ["Enter", "up"]);
        expect(button.getVariable("pressed")).toBe(false);
        expect(heard()).toEqual(["onPressStart", "onPressEnd", "onClick", "onPressStart", "onPressEnd", "onClick"]);
      } finally { runtime.stop(); }
    });

    it("ends a held activation without a Click when the button is disabled or the focus moves away", async () => {
      const disabled = await buttonSession(STATE_MATERIALS);
      try {
        disabled.keys(["ArrowDown", "down"], ["ArrowDown", "up"]);
        disabled.keys(["Enter", "down"]);
        disabled.button.setVariable("enabled", false);
        disabled.runtime.tick();
        expect(disabled.button.getVariable("pressed")).toBe(false);
        expect(disabled.material()).toBe("mat-disabled");
        disabled.keys(["Enter", "up"]);
        expect(disabled.heard()).toEqual(["onPressStart", "onPressEnd"]);
        // Enabled again, it does not come back Pressed.
        disabled.button.setVariable("enabled", true);
        disabled.runtime.tick();
        expect(disabled.button.getVariable("pressed")).toBe(false);
      } finally { disabled.runtime.stop(); }
      const moved = await buttonSession(STATE_MATERIALS, true);
      try {
        moved.keys(["ArrowDown", "down"], ["ArrowDown", "up"]);
        moved.keys(["Enter", "down"]);
        expect(moved.button.getVariable("pressed")).toBe(true);
        moved.keys(["ArrowRight", "down"], ["ArrowRight", "up"]);
        expect(moved.button.getVariable("focused")).toBe(false);
        expect(moved.button.getVariable("pressed")).toBe(false);
        expect(moved.material()).toBe("mat-normal");
        moved.keys(["Enter", "up"]);
        expect(moved.heard()).toEqual(["onPressStart", "onPressEnd"]);
      } finally { moved.runtime.stop(); }
    });

    it("falls back to the Normal Material for a state without one, and draws nothing with none", async () => {
      const partial = await buttonSession({ normalMaterialGuid: "mat-normal", pressedMaterialGuid: "mat-pressed" });
      try {
        partial.send("onMouseEnter");
        expect(partial.material()).toBe("mat-normal");
        partial.send("onPressStart");
        expect(partial.material()).toBe("mat-pressed");
      } finally { partial.runtime.stop(); }
      const plain = await buttonSession({});
      try {
        plain.send("onMouseEnter"); plain.send("onPressStart");
        expect(plain.commands.some((command) => command.type === "assignMaterial")).toBe(false);
        expect(plain.button.getVariable("pressed")).toBe(true);
      } finally { plain.runtime.stop(); }
    });

    it("with Is Enabled off runs no pointer event and takes no focus, and draws Disabled", async () => {
      const { runtime, button, send, heard, material } = await buttonSession({ ...STATE_MATERIALS, enabled: false });
      try {
        expect(material()).toBe("mat-disabled");
        send("onMouseEnter"); send("onPressStart"); send("onPressEnd"); send("onClick");
        expect(heard()).toEqual([]);
        expect(button.getVariable("hovered")).toBe(false);
        expect(button.getVariable("pressed")).toBe(false);
        expect(button.getVariable("focused")).not.toBe(true);
        // Enabled again while the pointer stays over it: Hovered at the next tick, with no event of its own.
        button.setVariable("enabled", true);
        runtime.tick();
        expect(button.getVariable("hovered")).toBe(true);
        expect(material()).toBe("mat-hovered");
      } finally { runtime.stop(); }
    });

    it("runs On Mouse Leave only to end an On Mouse Enter it ran", async () => {
      const { runtime, button, send, heard } = await buttonSession({ enabled: false });
      try {
        // The pointer came over it while it was off.
        send("onMouseEnter");
        button.setVariable("enabled", true);
        runtime.tick();
        send("onMouseLeave");
        expect(heard()).toEqual([]);
        send("onMouseEnter"); send("onMouseLeave");
        expect(heard()).toEqual(["onMouseEnter", "onMouseLeave"]);
      } finally { runtime.stop(); }
    });

    it("ends a press with On Press End and no On Click when a script turns Is Enabled off mid-press", async () => {
      const { runtime, button, send, heard, material } = await buttonSession(STATE_MATERIALS);
      try {
        send("onMouseEnter"); send("onPressStart");
        button.setVariable("enabled", false);
        runtime.tick();
        expect(button.getVariable("pressed")).toBe(false);
        expect(button.getVariable("hovered")).toBe(false);
        expect(material()).toBe("mat-disabled");
        // The host's release that follows runs nothing more, even once it is enabled again.
        button.setVariable("enabled", true);
        send("onPressEnd"); send("onClick");
        expect(heard()).toEqual(["onMouseEnter", "onPressStart", "onPressEnd"]);
      } finally { runtime.stop(); }
    });

    it("ends a press when the button is collapsed", async () => {
      const { runtime, button, send, heard } = await buttonSession(STATE_MATERIALS);
      try {
        send("onPressStart");
        button.owner!.setVariable("visibility", "collapsed");
        runtime.tick();
        expect(button.getVariable("pressed")).toBe(false);
        expect(heard()).toEqual(["onPressStart", "onPressEnd"]);
      } finally { runtime.stop(); }
    });

    it("draws its own rectangle beside another visual only while it names a state Material", async () => {
      const assigned = async (properties: Record<string, unknown>) => {
        const commands: CommandMessage[] = [];
        const hud = overlayLayer();
        hud.actors[0] = createActor("banner", "Banner", { classId: "SceneLayerActor", components: [
          { id: "tex", classId: "2DTextureComponent", properties: {} }, { id: "btn", classId: "2DButtonComponent", properties }] });
        const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: worldScene("A"), sceneLayerLibrary: { hud }, onCommand: (command) => commands.push(command) });
        runtime.realizePlayWorld();
        const layer = runtime.createSceneLayer("hud", 0);
        runtime.stop();
        return commands.find((command): command is Extract<CommandMessage, { type: "assignMesh" }> => command.type === "assignMesh" && command.actorGuid === inLayer(layer, "banner"))!;
      };
      expect((await assigned({})).parts).toBeUndefined();
      expect((await assigned({ normalMaterialGuid: "mat-normal" })).parts?.map((part) => part.meshKind)).toEqual(["2dtexture", "2dbutton"]);
    });

    it("draws the state Materials of a button with its own label under a panel, never those of one that makes the panel clickable", () => {
      const commands: CommandMessage[] = [];
      const panel = { id: "bg", classId: "2DPanelComponent", properties: {} };
      const button = { id: "btn", classId: "2DButtonComponent", properties: STATE_MATERIALS };
      const hud = overlayLayer();
      hud.actors = [
        createActor("dialog", "Dialog", { classId: "SceneLayerActor", components: [panel] }),
        createActor("ok", "OK", { classId: "SceneLayerActor", parentId: "dialog", components: [button, createText2DComponent("label")] }),
        createActor("card", "Card", { classId: "SceneLayerActor", components: [panel] }),
        createActor("card-hit", "Card Hit", { classId: "SceneLayerActor", parentId: "card", components: [button] }),
      ];
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: worldScene("A"), sceneLayerLibrary: { hud }, onCommand: (command) => commands.push(command) });
      try {
        runtime.realizePlayWorld();
        const layer = runtime.createSceneLayer("hud", 0)!;
        runtime.start(); runtime.tick();
        const drawn = (id: string) => commands.flatMap((command) => command.type === "assignMesh" && command.actorGuid === inLayer(layer, id) ? [command.parts?.map((part) => part.meshKind) ?? command.meshKind] : []).at(-1);
        expect(drawn("ok")).toEqual(["2dbutton", "2dtext"]);
        expect(drawn("card-hit")).toBeUndefined();
        const hover = (id: string) => {
          commands.length = 0;
          runtime.applySceneLayerPointer({ type: "sceneLayerPointer", layerId: layer.guid, actorGuid: inLayer(layer, id), componentId: "btn", event: "onMouseEnter" });
          return commands.flatMap((command) => command.type === "assignMaterial" ? [command.materialAssetGuid] : []);
        };
        expect(hover("ok")).toEqual(["mat-hovered"]);
        expect(hover("card")).toEqual([]);
      } finally { runtime.stop(); }
    });
  });

  /** A Scene Layer Actor Class with a Label variable and a Sprite, recording the Label its Begin Play saw. */
  const BADGE = {
    assetGuid: "badge-script",
    classId: "HudBadge",
    parentClassId: "SceneLayerActor",
    source: 'export function begin(ctx) { ctx.self.setVariable("seenLabel", ctx.self.getVariable("Label")); }',
    anchors: [],
    entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }],
    variables: [{ name: "Label", type: "string", defaultValue: "none" }],
    components: [{ id: "sprite", classId: "SpriteComponent", properties: {} }],
  };
  const SPAWN_BADGE = 'export function begin(ctx) { ctx.self.setVariable("badge", ctx.spawnActorAsync("HudBadge", { position: { x: 2, y: 1, z: 0 } }, { Label: "Gold" })); }';

  it.each([
    ["the layer's SceneLayerScript", { assetGuid: "hud-script", classId: "SceneLayer:hud", parentClassId: "SceneLayer" }, (layer: { guid: string }) => layer.guid],
    ["an actor in the layer", { assetGuid: "spawner-script", classId: "HudSpawner", parentClassId: "SceneLayerActor" }, (layer: { guid: string }) => inLayer(layer, "banner")],
  ] as const)("spawns a Scene Layer Actor Class from %s into that layer instance, drawn, laid out and removed with it", async (_caller, spawner, spawnerGuid) => {
    const commands: CommandMessage[] = [];
    const hud = overlayLayer();
    hud.actors[0] = createActor("banner", "Banner", { classId: spawner.classId === "HudSpawner" ? "HudSpawner" : "SceneLayerActor" });
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, maxActors: 16, playScene: worldScene("A"),
      sceneLayerLibrary: { hud }, onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([
        { ...spawner, source: SPAWN_BADGE, anchors: [], entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }] },
        BADGE,
      ]);
      runtime.realizePlayWorld();
      runtime.start();
      const layer = runtime.createSceneLayer("hud", 0)!;
      const owner = layer.guid === spawnerGuid(layer) ? layer : runtime.getWorld().findActor(spawnerGuid(layer))!;
      // A Class that needs no preparation spawns in the caller's stack, its Expose on Spawn value set before Begin Play.
      const badge = owner.getVariable("badge") as Actor;
      expect(badge?.classId).toBe("HudBadge");
      expect(badge.sceneLayerId).toBe(layer.guid);
      expect(runtime.getWorld().findActor(badge.guid)).toBe(badge);
      expect(badge.getVariable("seenLabel")).toBe("Gold");
      expect(badge.transform.position).toMatchObject({ x: 2, y: 1 });
      const spawn = commands.find((command) => command.type === "spawn" && command.actorGuid === badge.guid);
      expect(spawn).toMatchObject({ sceneLayerId: layer.guid });
      const slotId = (spawn as { slotId: number }).slotId;
      expect(commands.some((command) => command.type === "assignMesh" && command.actorGuid === badge.guid &&
        command.meshKind === "sprite" && command.sceneLayerId === layer.guid)).toBe(true);
      runtime.tick();
      const layout = commands.filter((command) => command.type === "sceneLayerLayout" && command.layerId === layer.guid).at(-1);
      expect(layout && "entries" in layout && layout.entries.some((entry) => entry.slotId === slotId)).toBe(true);
      const buf = new Float32Array(snapshotFloatCount(16));
      expect(runtime.copySnapshot(buf)).toBe(true);
      const slot = readActorSlot(buf, slotId);
      expect(slot.flags & (SNAPSHOT_FLAG_OVERLAY | SNAPSHOT_FLAG_VISIBLE)).toBe(SNAPSHOT_FLAG_OVERLAY | SNAPSHOT_FLAG_VISIBLE);
      runtime.removeSceneLayer(layer.guid);
      expect(badge.destroyed).toBe(true);
      expect(commands.some((command) => command.type === "despawn" && command.slotId === slotId)).toBe(true);
    } finally { runtime.stop(); }
  });

  it("refuses a Scene Layer Actor Class spawned outside a Scene Layer with a warning, spawning nothing into the world", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true,
      playScene: { ...worldScene("A"), actors: [createActor("caller", "Caller", { classId: "WorldCaller" })] },
      onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([
        { assetGuid: "caller-script", classId: "WorldCaller", parentClassId: "Actor", source: SPAWN_BADGE, anchors: [],
          entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }] },
        BADGE,
      ]);
      runtime.realizePlayWorld();
      runtime.start();
      expect(runtime.getWorld().findActor("caller")!.getVariable("badge")).toBeNull();
      expect(runtime.spawnScriptedActor({ classId: "HudBadge" })).toBeNull();
      expect(runtime.getWorld().getActors().some((actor) => runtime.getWorld().classRegistry.isA(actor.classId, "SceneLayerActor"))).toBe(false);
      expect(commands.filter((command) => command.type === "log" && command.severity === "warning" &&
        command.message.includes("HudBadge is a Scene Layer Actor"))).toHaveLength(2);
    } finally { runtime.stop(); }
  });

  it("emits a default 2DButton quad only when the overlay actor has no sibling visual", () => {
    const commands: CommandMessage[] = [];
    const hud: SerializedSceneLayer = {
      ...createDefaultSceneLayer(),
      name: "HUD",
      settings: {
        ...createDefaultSceneLayer().settings,
        canvas: customCanvas(1600, 900),
      },
      actors: [
        createActor("solo", "Solo", {
          classId: "SceneLayerActor",
          components: [
            { id: "btn", classId: "2DButtonComponent", properties: {} },
          ],
        }),
        createActor("pair", "Pair", {
          classId: "SceneLayerActor",
          components: [
            {
              id: "tex",
              classId: "2DTextureComponent",
              properties: { textureGuid: "albedo-1" },
            },
            {
              id: "btn",
              classId: "2DButtonComponent",
              properties: { hitTest: "block" },
            },
          ],
        }),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: worldScene("A"),
      sceneLayerLibrary: { hud },
      onCommand: (command) => commands.push(command),
    });
    runtime.realizePlayWorld();
    const layer = runtime.createSceneLayer("hud", 0);
    const assignSolo = commands.find(
      (command) => command.type === "assignMesh" && command.actorGuid === inLayer(layer, "solo"),
    );
    const assignPair = commands.find(
      (command) => command.type === "assignMesh" && command.actorGuid === inLayer(layer, "pair"),
    );
    expect(assignSolo).toMatchObject({
      type: "assignMesh",
      meshKind: "2dbutton",
      hasButton: true,
      buttonComponentId: "btn",
    });
    expect(assignPair).toMatchObject({
      type: "assignMesh",
      meshKind: "2dtexture",
      hasButton: true,
      buttonComponentId: "btn",
    });
    expect(
      assignPair?.type === "assignMesh"
        ? (assignPair.parts?.some((part) => part.meshKind === "2dbutton") ?? false)
        : false,
    ).toBe(false);
  });

  it("sends a resized button and the label it holds as parts of their own, so the label's layout pose keeps its letters' shape", () => {
    const commands: CommandMessage[] = [];
    const hud: SerializedSceneLayer = { ...createDefaultSceneLayer(), actors: [createActor("play", "Play", {
      classId: "SceneLayerActor", transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [4, 0.5, 1] },
      components: [{ id: "btn", classId: "2DButtonComponent", properties: {} }, { ...createText2DComponent("label"), parentId: "btn" }],
    })] };
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: worldScene("A"), sceneLayerLibrary: { hud }, onCommand: (command) => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      const layer = runtime.createSceneLayer("hud", 0)!;
      runtime.start(); runtime.tick();
      const mesh = commands.filter((command): command is Extract<CommandMessage, { type: "assignMesh" }> => command.type === "assignMesh" && command.actorGuid === inLayer(layer, "play")).at(-1)!;
      const layout = commands.filter((command): command is Extract<CommandMessage, { type: "sceneLayerLayout" }> => command.type === "sceneLayerLayout").at(-1)!;
      expect(mesh.parts?.map((part) => part.componentId)).toEqual(["btn", "label"]);
      expect(layout.entries.find((entry) => entry.componentId === "label")!.transform!.scale).toEqual([0.25, 2, 1]);
    } finally { runtime.stop(); }
  });

  it("draws, clicks and hovers each labelled button of a menu built in one Class as its own, a disabled one never", () => {
    const commands: CommandMessage[] = [];
    const hud: SerializedSceneLayer = { ...createDefaultSceneLayer(), actors: [createActor("menu", "Menu", { classId: "SceneLayerActor", components: [
      { id: "back", classId: "2DPanelComponent", properties: { hitTest: "block" } },
      { id: "column", classId: "2DVerticalBoxComponent", properties: {}, parentId: "back" },
      ...["play", "options", "quit"].flatMap((id) => [
        { id, classId: "2DButtonComponent", properties: { enabled: id !== "options" }, parentId: "column" },
        { ...createText2DComponent(`${id}-label`), parentId: id },
      ]),
    ] })] };
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: worldScene("A"), sceneLayerLibrary: { hud }, onCommand: (command) => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      const layer = runtime.createSceneLayer("hud", 0)!;
      runtime.start(); runtime.tick();
      const mesh = commands.filter((command): command is Extract<CommandMessage, { type: "assignMesh" }> => command.type === "assignMesh" && command.actorGuid === inLayer(layer, "menu")).at(-1)!;
      // The panel blocks for itself; a label lets the pointer through to the button it lies on.
      expect(mesh).toMatchObject({ hitTest: "block", hasButton: false });
      expect(mesh.buttonComponentId).toBeUndefined();
      expect(mesh.parts?.map((part) => [part.componentId, part.meshKind, part.pick?.hitTest, part.pick?.buttonComponentId])).toEqual([
        ["back", "2dpanel", undefined, undefined], ["column", "2dlayout", undefined, undefined],
        ["play", "2dbutton", "block", "play"], ["play-label", "2dtext", "ignore", "play"],
        ["options", "2dbutton", "block", "options"], ["options-label", "2dtext", "ignore", "options"],
        ["quit", "2dbutton", "block", "quit"], ["quit-label", "2dtext", "ignore", "quit"],
      ]);
      const on = (name: string) => runtime.getWorld().findActor(inLayer(layer, "menu"))!.components.filter((component) => component.getVariable(name) === true).map((component) => component.guid);
      const states = ["play", "options", "quit"].map((componentId) => {
        const send = (...events: Array<"onMouseEnter" | "onMouseLeave" | "onPressStart" | "onPressEnd">) => {
          for (const event of events) runtime.applySceneLayerPointer({ type: "sceneLayerPointer", layerId: layer.guid, actorGuid: inLayer(layer, "menu"), componentId, event });
        };
        send("onMouseEnter", "onPressStart");
        const state = [on("hovered"), on("pressed"), on("focused")];
        send("onPressEnd", "onMouseLeave");
        return state;
      });
      expect(states).toEqual([[["play"], ["play"], ["play"]], [[], [], ["play"]], [["quit"], ["quit"], ["quit"]]]);
    } finally { runtime.stop(); }
  });

  it("plays each copy of a Scene Layer's Audio component as a voice of its own", () => {
    const commands: CommandMessage[] = [];
    const hud: SerializedSceneLayer = { ...createDefaultSceneLayer(), actors: [createActor("jukebox", "Jukebox", {
      classId: "SceneLayerActor", components: [{ id: "music", classId: "AudioComponent", properties: { audioAssetGuid: "song", playOnStart: true } }],
    })] };
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, playScene: worldScene("A"), sceneLayerLibrary: { hud }, onCommand: (command) => commands.push(command),
    });
    runtime.realizePlayWorld();
    runtime.start();
    const layers = [runtime.createSceneLayer("hud", 0)!, runtime.createSceneLayer("hud", 1)!];
    runtime.tick();
    const plays = commands.flatMap((command) => command.type === "playSound" ? [command] : []);
    const voiceOf = (layer: (typeof layers)[number]) => plays.find((command) => command.emitterActorGuid === inLayer(layer, "jukebox"))?.voiceId;
    expect(voiceOf(layers[0]!)).toBeTruthy();
    expect(voiceOf(layers[1]!)).toBeTruthy();
    expect(voiceOf(layers[0]!)).not.toBe(voiceOf(layers[1]!));
    runtime.removeSceneLayer(layers[0]!.guid);
    runtime.tick();
    expect(commands.flatMap((command) => command.type === "stopSound" ? [command.voiceId] : [])).toEqual([voiceOf(layers[0]!)]);
  });

  it("clicks a child button that draws nothing through its parent's visual, never one with a visual of its own", () => {
    const commands: CommandMessage[] = [];
    const panel = { id: "bg", classId: "2DPanelComponent", properties: {} };
    const button = { id: "btn", classId: "2DButtonComponent", properties: {} };
    const hud: SerializedSceneLayer = {
      ...createDefaultSceneLayer(),
      actors: [
        createActor("dialog", "Dialog", { classId: "SceneLayerActor", components: [panel] }),
        createActor("ok", "OK", { classId: "SceneLayerActor", parentId: "dialog", components: [panel, button] }),
        createActor("card", "Card", { classId: "SceneLayerActor", components: [panel] }),
        createActor("card-hit", "Card Hit", { classId: "SceneLayerActor", parentId: "card", components: [button] }),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, playScene: worldScene("A"), sceneLayerLibrary: { hud },
      onCommand: (command) => commands.push(command),
    });
    runtime.realizePlayWorld();
    const layer = runtime.createSceneLayer("hud", 0);
    const assigned = (id: string) => commands.find((command) => command.type === "assignMesh" && command.actorGuid === inLayer(layer, id));
    expect(assigned("dialog")).toMatchObject({ hasButton: false });
    expect(assigned("ok")).toMatchObject({ hasButton: true, buttonComponentId: "btn" });
    expect(assigned("card")).toMatchObject({ hasButton: true, buttonComponentId: "btn" });

    const pressed = (id: string) => {
      const actor = runtime.getWorld().findActor(inLayer(layer, id))!;
      return actor.components.find((entry) => entry.classId === "2DButtonComponent")!.getVariable("pressed") === true;
    };
    const press = (id: string) => runtime.applySceneLayerPointer({
      type: "sceneLayerPointer", layerId: layer!.guid, actorGuid: inLayer(layer, id), event: "onPressStart",
    } as Parameters<typeof runtime.applySceneLayerPointer>[0]);
    press("dialog");
    expect(pressed("ok")).toBe(false);
    press("card");
    expect(pressed("card-hit")).toBe(true);
  });

  it("sends a picture again as the child whose button makes it clickable is attached, ignored, detached or destroyed", async () => {
    const commands: CommandMessage[] = [];
    const hud: SerializedSceneLayer = {
      ...createDefaultSceneLayer(),
      actors: [
        createActor("card", "Card", { classId: "SceneLayerActor", components: [{ id: "picture", classId: "2DTextureComponent", properties: {} }] }),
        createActor("hit", "Hit", { classId: "CardHit", components: [{ id: "btn", classId: "2DButtonComponent", properties: {} }] }),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, playScene: worldScene("A"), sceneLayerLibrary: { hud },
      onCommand: (command) => commands.push(command),
    });
    try {
      const bodies = {
        Attach: 'ctx.attachActor(ctx.self, ctx.getFirstComponentOfType("2DTextureComponent").owner);',
        Ignore: 'ctx.setVariableOn(ctx.getComponentById(ctx.self, "btn"), "hitTest", "ignore");',
        Detach: "ctx.detachActor(ctx.self);",
        Destroy: "ctx.destroyActor(ctx.self);",
      };
      await runtime.loadScripts([{
        assetGuid: "card-hit", classId: "CardHit", parentClassId: "SceneLayerActor", anchors: [],
        source: Object.entries(bodies).map(([event, body]) => `export function ${event}(ctx) { ${body} }`).join("\n"),
        entryPoints: Object.keys(bodies).map((event) => ({ name: event, event, isAsync: false })),
      }]);
      runtime.realizePlayWorld();
      const layer = runtime.createSceneLayer("hud", 0);
      runtime.start(); runtime.tick();
      /** What the last assignments say: whether the picture is clickable and how it takes a hit, and what the child draws. */
      const sent = () => {
        const last = (id: string) => commands.filter((command): command is Extract<CommandMessage, { type: "assignMesh" }> =>
          command.type === "assignMesh" && command.actorGuid === inLayer(layer, id)).at(-1);
        return [last("card")?.hasButton, last("card")?.hitTest, last("hit")?.meshKind];
      };
      const run = (event: keyof typeof bodies) => {
        runtime.invokeScriptEvent("CardHit", event, runtime.getWorld().findActor(inLayer(layer, "hit"))!);
        runtime.tick();
        return sent();
      };
      expect(sent()).toEqual([false, "ignore", "2dbutton"]);
      expect(run("Attach")).toEqual([true, "block", null]);
      expect(run("Ignore")).toEqual([true, "ignore", null]);
      expect(run("Detach")).toEqual([false, "ignore", "2dbutton"]);
      expect(run("Attach")).toEqual([true, "ignore", null]);
      expect(run("Destroy")).toEqual([false, "ignore", null]);
    } finally { runtime.stop(); }
  });

  it("ends a hover and a press on the button they began on when it moves to another card meanwhile", () => {
    const hud: SerializedSceneLayer = {
      ...createDefaultSceneLayer(),
      actors: ["left", "right"].flatMap((id) => [
        createActor(id, id, { classId: "SceneLayerActor", components: [{ id: "bg", classId: "2DPanelComponent", properties: {} }] }),
        // Two copies of one Class: their buttons share a component id.
        createActor(`${id}-hit`, `${id} hit`, { classId: "SceneLayerActor", parentId: id, components: [{ id: "btn", classId: "2DButtonComponent", properties: {} }] }),
      ]),
    };
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: worldScene("A"), sceneLayerLibrary: { hud }, onCommand: () => {} });
    try {
      runtime.realizePlayWorld();
      const layer = runtime.createSceneLayer("hud", 0)!;
      runtime.start(); runtime.tick();
      const actor = (id: string) => runtime.getWorld().findActor(inLayer(layer, id))!;
      const state = (id: string) => ["hovered", "pressed"].map((name) => actor(id).components[0]!.getVariable(name));
      const send = (card: string, ...events: Array<"onMouseEnter" | "onMouseLeave" | "onPressStart" | "onPressEnd">) => {
        for (const event of events) runtime.applySceneLayerPointer({ type: "sceneLayerPointer", layerId: layer.guid, actorGuid: inLayer(layer, card), componentId: "btn", event });
      };
      // A finger on each card.
      send("right", "onMouseEnter", "onPressStart");
      send("left", "onMouseEnter", "onPressStart");
      actor("left-hit").setVariable("parentId", inLayer(layer, "right"));
      runtime.tick();
      send("left", "onPressEnd", "onMouseLeave");
      runtime.tick();
      expect(state("left-hit")).toEqual([false, false]);
      expect(state("right-hit")).toEqual([true, true]);
    } finally { runtime.stop(); }
  });

  it("uses 2D Text as the 2DButton sibling visual and stamps overlay HitTest", () => {
    const commands: CommandMessage[] = [];
    const hud: SerializedSceneLayer = {
      ...createDefaultSceneLayer(),
      name: "HUD",
      settings: {
        ...createDefaultSceneLayer().settings,
        canvas: customCanvas(1600, 900),
      },
      actors: [
        createActor("caption", "Caption", {
          classId: "SceneLayerActor",
          components: [
            {
              ...createText2DComponent("label"),
              properties: {
                ...createText2DComponent("label").properties,
                text: "Play",
                hitTest: "ignore",
              },
            },
            {
              id: "btn",
              classId: "2DButtonComponent",
              properties: { hitTest: "block" },
            },
          ],
        }),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: worldScene("A"),
      sceneLayerLibrary: { hud },
      onCommand: (command) => commands.push(command),
    });
    runtime.realizePlayWorld();
    const layer = runtime.createSceneLayer("hud", 0);
    const assign = commands.find(
      (command) => command.type === "assignMesh" && command.actorGuid === inLayer(layer, "caption"),
    );
    expect(assign).toMatchObject({
      type: "assignMesh",
      meshKind: "2dtext",
      hasButton: true,
      hitTest: "block",
      buttonComponentId: "btn",
      text2d: { text: "Play" },
    });
    expect(
      assign?.type === "assignMesh"
        ? (assign.parts?.some((part) => part.meshKind === "2dbutton") ?? false)
        : false,
    ).toBe(false);
  });

  it("skips a child 2DButton quad, stamps the parent visual, and fires events on the button owner", async () => {
    const commands: CommandMessage[] = [];
    const hud: SerializedSceneLayer = {
      ...createDefaultSceneLayer(),
      name: "HUD",
      settings: {
        ...createDefaultSceneLayer().settings,
        canvas: customCanvas(1600, 900),
      },
      actors: [
        createActor("banner", "Banner", {
          classId: "SceneLayerActor",
          components: [
            {
              id: "tex",
              classId: "2DTextureComponent",
              properties: { textureGuid: "albedo-1" },
            },
          ],
        }),
        createActor("pin", "Pin", {
          classId: "SceneLayerActor",
          parentId: "banner",
          components: [
            { id: "btn", classId: "2DButtonComponent", properties: {} },
          ],
        }),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: worldScene("A"),
      sceneLayerLibrary: { hud },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      {
        assetGuid: "hud-script",
        classId: "SceneLayerActor",
        parentClassId: "Actor",
        source:
          'export function onClick(ctx) { ctx.log("log", "Click", String(ctx.self?.guid ?? "")); }',
        anchors: [],
        entryPoints: [
          {
            name: "onClick",
            event: "onClick",
            isAsync: false,
            componentId: "btn",
          },
        ],
      },
    ]);
    runtime.realizePlayWorld();
    const layer = runtime.createSceneLayer("hud", 0);
    const assignBanner = commands.find(
      (command) => command.type === "assignMesh" && command.actorGuid === inLayer(layer, "banner"),
    );
    const assignPin = commands.find(
      (command) => command.type === "assignMesh" && command.actorGuid === inLayer(layer, "pin"),
    );
    expect(assignBanner).toMatchObject({
      type: "assignMesh",
      meshKind: "2dtexture",
      hasButton: true,
      hitTest: "block",
      buttonComponentId: "btn",
    });
    expect(assignPin).toBeUndefined();
    runtime.applySceneLayerPointer({
      type: "sceneLayerPointer",
      layerId: "any",
      actorGuid: inLayer(layer, "banner"),
      event: "onClick",
    });
    expect(
      commands.some(
        (command) =>
          command.type === "log" &&
          command.category === "Click" &&
          command.message === inLayer(layer, "pin"),
      ),
    ).toBe(true);
  });

  it("refreshes overlay button precedence and ambiguity as live components change", async () => {
    const commands: CommandMessage[] = [];
    const hud: SerializedSceneLayer = {
      ...createDefaultSceneLayer(),
      actors: [
        createActor("banner", "Banner", {
          classId: "SceneLayerActor",
          components: [
            { id: "tex", classId: "2DTextureComponent", properties: { hitTest: "passThrough" } },
            { id: "own-a", classId: "2DButtonComponent", properties: {} },
            { id: "own-b", classId: "2DButtonComponent", properties: { hitTest: "ignore" } },
          ],
        }),
        createActor("child-a", "First Child", {
          classId: "SceneLayerActor",
          parentId: "banner",
          components: [
            { id: "child-button-a", classId: "2DButtonComponent", properties: { hitTest: "passThrough" } },
          ],
        }),
        createActor("child-b", "Second Child", {
          classId: "SceneLayerActor",
          parentId: "banner",
          components: [
            { id: "child-button-b", classId: "2DButtonComponent", properties: {} },
          ],
        }),
        createActor("grandchild", "Grandchild", {
          classId: "SceneLayerActor",
          parentId: "child-a",
          components: [
            { id: "nested-button", classId: "2DButtonComponent", properties: {} },
          ],
        }),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: worldScene("A"),
      sceneLayerLibrary: { hud },
      onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([{
        assetGuid: "refresh-overlay",
        classId: "SceneLayerActor",
        parentClassId: "Actor",
        // The test marks components destroyed directly, so each Refresh writes a new value to re-send the actor: an unchanged write sends nothing.
        source: 'export function Refresh(ctx) { const tex = ctx.getComponentById(ctx.self, "tex"); ctx.setVariableOn(tex, "refreshes", (ctx.getVariableFrom(tex, "refreshes") ?? 0) + 1); }',
        anchors: [],
        entryPoints: [{ name: "Refresh", event: "Refresh", isAsync: false }],
      }]);
      runtime.realizePlayWorld();
      const layer = runtime.createSceneLayer("hud", 0);
      const world = runtime.getWorld();
      const banner = world.findActor(inLayer(layer, "banner"))!;
      const assignment = () => commands.filter(
        (command) => command.type === "assignMesh" && command.actorGuid === banner.guid,
      ).at(-1);
      expect(assignment()).toMatchObject({ hasButton: true, hitTest: "block" });
      expect(assignment()).not.toHaveProperty("buttonComponentId");

      for (const [actorId, componentId, hasButton, hitTest, buttonComponentId] of [
        ["banner", "own-a", true, "ignore", "own-b"],
        ["banner", "own-b", true, "passThrough", undefined],
        ["child-a", "child-button-a", true, "block", "child-button-b"],
        ["child-b", "child-button-b", false, "passThrough", undefined],
      ] as const) {
        world.findActor(inLayer(layer, actorId))!.components.find((component) => component.guid === componentId)!.destroyed = true;
        commands.length = 0;
        runtime.invokeScriptEvent("SceneLayerActor", "Refresh", banner);
        const next = assignment();
        expect(next).toMatchObject({ hasButton, hitTest });
        if (buttonComponentId) expect(next).toHaveProperty("buttonComponentId", buttonComponentId);
        else expect(next).not.toHaveProperty("buttonComponentId");
      }
    } finally {
      runtime.stop();
    }
  });

  it("emits a 2DPanel mesh with 9-slice margins", () => {
    const commands: CommandMessage[] = [];
    const hud: SerializedSceneLayer = {
      ...createDefaultSceneLayer(),
      name: "HUD",
      settings: {
        ...createDefaultSceneLayer().settings,
        canvas: customCanvas(1600, 900),
      },
      actors: [
        createActor("frame", "Frame", {
          classId: "SceneLayerActor",
          components: [
            {
              id: "panel",
              classId: "2DPanelComponent",
              properties: {
                source: "texture",
                textureGuid: "tex-panel",
                marginLeft: 0.08,
                marginRight: 0.08,
                marginTop: 0.04,
                marginBottom: 0.04,
              },
            },
          ],
        }),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: worldScene("A"),
      sceneLayerLibrary: { hud },
      onCommand: (command) => commands.push(command),
    });
    runtime.realizePlayWorld();
    const layer = runtime.createSceneLayer("hud", 0);
    expect(
      commands.find(
        (command) => command.type === "assignMesh" && command.actorGuid === inLayer(layer, "frame"),
      ),
    ).toMatchObject({
      type: "assignMesh",
      meshKind: "2dpanel",
      meshAssetGuid: "tex-panel",
      overlayPanel: {
        source: "texture",
        textureGuid: "tex-panel",
        marginLeft: 0.08,
        marginRight: 0.08,
        marginTop: 0.04,
        marginBottom: 0.04,
      },
    });
  });
});

describe("Create Scene Layer", () => {
  it("finishes with an invalid layer, and no error, when the layer's actor removes it in its own Begin Play", async () => {
    const registry = createDefaultNodeRegistry();
    // Splash, the layer's one actor: Begin Play > Remove Scene Layer (Get Owning Scene Layer).
    const splash = compileClassScript({ registry, classId: "Splash", parentClassId: "SceneLayerActor", graph: { id: "event-graph", kind: "event",
      nodes: [graphNode(registry, "begin", "flow.event.beginPlay"), graphNode(registry, "owning", "scene-layer.getOwningSceneLayer"),
        graphNode(registry, "remove", "scene-layer.remove")],
      edges: [wire("begin", "execOut", "remove", "execIn"), wire("owning", "out", "remove", "layer")] } });
    // Menu: Begin Play > Create Scene Layer > Print (Is Valid of the new layer).
    const menu = compileClassScript({ registry, classId: "Menu", graph: { id: "event-graph", kind: "event",
      nodes: [graphNode(registry, "begin", "flow.event.beginPlay"),
        graphNode(registry, "create", "scene-layer.create", { "default:asset": "splash", "default:zOrder": 0 }),
        graphNode(registry, "valid", "actor.isValid"), graphNode(registry, "print", "debug.print")],
      edges: [wire("begin", "execOut", "create", "execIn"), wire("create", "execOut", "print", "execIn"),
        wire("create", "out", "valid", "target"), wire("valid", "out", "print", "value")] } });
    const scenario = await startGraphScenario({
      scripts: [menu, splash],
      actors: [createActor("menu", "Menu", { classId: "Menu" })],
      runtime: { sceneLayerLibrary: { splash: { ...createDefaultSceneLayer(), name: "Splash", actors: [createActor("splash", "Splash", { classId: "Splash" })] } } },
    });
    await scenario.tick(3);
    try {
      expect(scenario.commands.flatMap((command) => command.type === "print" ? [command.message] : [])).toEqual(["false"]);
      expect(scenario.diagnostics()).toEqual([]);
      expect(scenario.runtime.getWorld().getSceneLayers()).toEqual([]);
      expect(scenario.runtime.getWorld().getActors().filter((actor) => actor.sceneLayerId)).toEqual([]);
    } finally { scenario.stop(); }
  });
});
