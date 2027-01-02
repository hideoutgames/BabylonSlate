import { isDeepStrictEqual } from "node:util";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  readSnapshotHeader,
  snapshotDirtyView,
  snapshotFloatCount,
  type ActorSlot,
  type CommandMessage,
} from "@haptic/bridge";
import { readActorSlot } from "@haptic/bridge/read-actor-slot";
import {
  createActor,
  createDefaultScene,
  createDefaultSceneLayer,
  createDefaultSceneSettings,
  createMeshComponent,
  type SerializedActor,
  type SerializedScene,
  type SerializedSceneLayer,
} from "@haptic/core";
import { initNavigation } from "@haptic/navigation";
import { generateNavMesh } from "@haptic/navigation/bake";
import { ClassRegistry, World, type Actor } from "@haptic/object-model";
import { createInProcessRuntime, type RuntimeDriver } from "./driver";
import { RenderSlots } from "./render-slots";
import { RuntimeSubsystems } from "./runtime-subsystems";
import type { CompiledScript } from "./script-host";
import { SnapshotPublisher } from "./snapshot-publisher";
import { countPublishWork } from "./testing/count-publish-work";

type Vec3 = [number, number, number];

function pose(position: Vec3, rotation: [number, number, number, number] = [0, 0, 0, 1], scale: Vec3 = [1, 1, 1]) {
  return { transform: { position, rotation, scale } };
}

/** A 0.5 m agent walking at 3.5 m/s, in centimetres. */
const navAgent = { id: "nav", classId: "NavAgentComponent", properties: { radius: 50, height: 200, maxSpeed: 350 } };

function tickScript(classId: string, body: string, parentClassId = "Actor"): CompiledScript {
  return {
    classId, parentClassId, assetGuid: `${classId}-script`, anchors: [],
    source: `export function onTick(ctx) { ${body} }`,
    entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
  };
}

/** The tick (`ctx.tickIndex`) on which the Nudger moves itself, once. */
const NUDGE_TICK = 15;

const scripts: CompiledScript[] = [
  tickScript("Mover", "ctx.addActorWorldOffset(ctx.self, { x: 1, y: 0, z: 0 });"),
  tickScript("Doomed", "if (ctx.tickIndex === 2) ctx.destroyActor(ctx.self);"),
  tickScript("Pauser", 'if (ctx.tickIndex === 2) ctx.executeConsoleCommand("pause");'),
  tickScript("Blocker", `if (ctx.tickIndex !== 2) return;
    ctx.loadSceneBlocking(ctx.getAllActorsOfClass("SceneStreamingActor")[0]).catch(() => {});`),
  tickScript("Spawner", 'if (ctx.tickIndex === 3) ctx.spawnActor("Mover", { position: { x: 0, y: 1, z: 0 } });'),
  tickScript("LateDoomed", "if (ctx.tickIndex === 6) ctx.destroyActor(ctx.self);"),
  tickScript("Idler", ""),
  tickScript("Nudger", `if (ctx.tickIndex === ${NUDGE_TICK}) ctx.addActorWorldOffset(ctx.self, { x: 1, y: 0, z: 0 });`),
  tickScript("LayerBlocker", `if (ctx.tickIndex !== 2) return;
    ctx.setActorLocation(ctx.self, { x: 5, y: 5, z: 0 });
    ctx.loadSceneBlocking(ctx.getAllActorsOfClass("SceneStreamingActor")[0]).catch(() => {});`, "SceneLayerActor"),
];

function scene(actors: SerializedActor[]): SerializedScene {
  return { name: "Publish", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors };
}

/** A vertical box whose second row moves itself out of the box, then starts a blocking load. */
function overlayList(): SerializedSceneLayer {
  const row = (id: string, classId: string) => createActor(id, id, {
    classId, parentId: "list", components: [{ id: "panel", classId: "2DPanelComponent", properties: {} }],
  });
  return {
    ...createDefaultSceneLayer(),
    actors: [
      createActor("list", "List", {
        classId: "SceneLayerActor",
        components: [{ id: "box", classId: "2DVerticalBoxComponent", properties: { width: 4, heightMode: "content", gap: 1 } }],
      }),
      row("first", "SceneLayerActor"),
      row("second", "LayerBlocker"),
    ],
  };
}

/** A Scene Layer of a panel and a label that nothing changes. */
function hud(): SerializedSceneLayer {
  return {
    ...createDefaultSceneLayer(),
    actors: [createActor("hud", "Hud", { classId: "SceneLayerActor", components: [
      { id: "panel", classId: "2DPanelComponent", properties: {} },
      { id: "label", classId: "2DTextComponent", parentId: "panel", properties: { text: "Score" } },
    ] })],
  };
}

const streamTarget = () => createActor("stream", "Stream", {
  classId: "SceneStreamingActor",
  components: [{ id: "stream", classId: "SceneStreamingComponent", properties: { sceneGuid: "child", sceneName: "Child" } }],
});

async function launch(playScene: SerializedScene, navMesh?: Uint8Array) {
  const commands: CommandMessage[] = [];
  const slots = new Map<string, number>();
  const despawnTicks: number[] = [];
  const runtime: RuntimeDriver = createInProcessRuntime({
    seed: 7, maxActors: 32, preferSoftwarePhysics: true,
    playScene, sceneLibrary: { child: scene([createActor("streamed", "Streamed", { classId: "Mover" })]) },
    sceneLayerLibrary: { list: overlayList(), hud: hud() },
    onCommand: (command) => {
      commands.push(command);
      if (command.type === "spawn") slots.set(command.actorGuid, command.slotId);
      if (command.type === "despawn") despawnTicks.push(runtime.getWorld().clock.tickIndex);
    },
  });
  await runtime.loadScripts(scripts);
  if (navMesh) await runtime.loadNavMesh(navMesh);
  runtime.start();
  await runtime.realizePlayWorld();
  return { runtime, commands, slots, despawnTicks };
}

function published(runtime: RuntimeDriver) {
  const buf = new Float32Array(snapshotFloatCount(runtime.snapshotCapacity));
  expect(runtime.copySnapshot(buf)).toBe(true);
  const header = readSnapshotHeader(buf);
  const poses = Array.from({ length: header.actorCount }, (_, index) => readActorSlot(buf, index));
  return { header, poses };
}

/** Everything a host consumes except wall-clock timings, the host's pose time and the seq-lock counter. */
function comparable(runtime: RuntimeDriver) {
  const { header, poses } = published(runtime);
  return { header: { ...header, scriptMs: 0, physicsMs: 0, poseTimeMs: 0, seq: 0 }, poses };
}

function slotPose(frame: { poses: ActorSlot[] }, slotId: number | undefined): ActorSlot | undefined {
  return frame.poses.find((entry) => entry.slotId === slotId);
}

/** A root actor with no components is read only by passes that compose every actor. */
function countWholeWorldReads(actor: Actor): () => number {
  let transform = actor.transform;
  let reads = 0;
  Object.defineProperty(actor, "transform", {
    configurable: true,
    get: () => {
      reads += 1;
      return transform;
    },
    set: (value: Actor["transform"]) => {
      transform = value;
    },
  });
  return () => reads;
}

/** Four host frames of one fixed step each: every one runs one frame of game logic and publishes once, as a Step does. */
function fourFrames(runtime: RuntimeDriver): void {
  for (let frame = 0; frame < 4; frame += 1) runtime.frame(1 / 60);
}

describe("snapshot publishing", () => {
  let navMesh: Uint8Array;

  beforeAll(async () => {
    await initNavigation();
    navMesh = await generateNavMesh({
      // A 20 m floor, in centimetres.
      positions: [-1000, 0, -1000, 1000, 0, -1000, 1000, 0, 1000, -1000, 0, 1000],
      indices: [0, 3, 2, 0, 2, 1],
    });
  });

  it("composes only dirty actors and writes once per frame and once per bare tick", async () => {
    countPublishWork();
    const { runtime, slots } = await launch(scene([
      createActor("still", "Still"),
      createActor("mover", "Mover", { classId: "Mover" }),
    ]));
    try {
      const stillReads = countWholeWorldReads(runtime.getWorld().findActor("still")!);
      const writesBefore = runtime.snapshotSerial;
      fourFrames(runtime);
      expect(runtime.getWorld().clock.tickIndex).toBe(4);
      // Untouched actors are never recomposed on incremental publishes; each frame writes once.
      expect(stillReads()).toBe(0);
      expect(runtime.snapshotSerial - writesBefore).toBe(4);
      expect(slotPose(published(runtime), slots.get("mover"))?.position.x).toBe(4);

      runtime.tick();
      runtime.tick();
      expect(stillReads()).toBe(0);
      expect(runtime.snapshotSerial - writesBefore).toBe(6);
      expect(slotPose(published(runtime), slots.get("mover"))?.position.x).toBe(6);
    } finally {
      runtime.stop();
    }
  });

  it("stops observing the World when the session ends", async () => {
    const dispose = vi.spyOn(SnapshotPublisher.prototype, "dispose");
    const { runtime } = await launch(scene([createActor("still", "Still")]));
    try {
      expect(dispose).not.toHaveBeenCalled();
      runtime.stop();
      expect(dispose).toHaveBeenCalledOnce();
    } finally {
      runtime.stop();
      dispose.mockRestore();
    }
  });

  it("steers the crowd from NavAgent actors and their ancestors only", async () => {
    countPublishWork();
    // The agent starts at world (-4, 0, -4) m under a parent that a script moves
    // every tick; the crowd owns its world pose, so it must follow the path of
    // a root agent placed there.
    const parented = await launch(scene([
      createActor("still", "Still"),
      createActor("base", "Base", { classId: "Mover", ...pose([100, 0, 100]) }),
      createActor("agent", "Agent", { parentId: "base", ...pose([-500, 0, -500]), components: [navAgent] }),
      createActor("rider", "Rider", { parentId: "agent", ...pose([0, 200, 0]) }),
    ]), navMesh);
    const root = await launch(scene([
      createActor("agent", "Agent", { ...pose([-400, 0, -400]), components: [navAgent] }),
    ]), navMesh);
    try {
      for (const { runtime } of [parented, root]) {
        expect(runtime.setNavAgentTarget("agent", { x: 400, y: 0, z: -200 })).toBe(true);
      }
      const reads = countWholeWorldReads(parented.runtime.getWorld().findActor("still")!);
      for (let tick = 0; tick < 30; tick += 1) {
        parented.runtime.tick();
        root.runtime.tick();
      }
      // Neither the crowd nor incremental snapshot publishing recomposes an untouched root actor.
      expect(reads()).toBe(0);

      const expected = slotPose(published(root.runtime), root.slots.get("agent"))!;
      const frame = published(parented.runtime);
      const agent = slotPose(frame, parented.slots.get("agent"))!;
      const rider = slotPose(frame, parented.slots.get("rider"))!;
      expect(expected.position.x).toBeGreaterThan(-350);
      for (const axis of ["x", "y", "z"] as const) {
        expect(agent.position[axis]).toBeCloseTo(expected.position[axis], 2);
      }
      for (const axis of ["x", "y", "z", "w"] as const) {
        expect(agent.rotation[axis]).toBeCloseTo(expected.rotation[axis], 4);
      }
      // Yaw-only agent rotation leaves the rider's vertical offset unrotated.
      expect(rider.position.x).toBeCloseTo(agent.position.x, 2);
      expect(rider.position.y).toBeCloseTo(agent.position.y + 200, 2);
      expect(rider.position.z).toBeCloseTo(agent.position.z, 2);
      expect(rider.rotation).toEqual(agent.rotation);
    } finally {
      parented.runtime.stop();
      root.runtime.stop();
    }
  });

  it("publishes the editor's hierarchy matrices and warns once per sheared actor", async () => {
    // Parent scale (2, 1, 1): a quarter turn about Z permutes it; a 45 degree
    // turn shears, while the grandchild at local (1, 0, 0) keeps its exact place.
    const { runtime, commands, slots } = await launch(scene([
      createActor("parent", "Parent", pose([0, 0, 0], [0, 0, 0, 1], [2, 1, 1])),
      createActor("quarter", "Quarter", { parentId: "parent", ...pose([0, 0, 0], [0, 0, Math.SQRT1_2, Math.SQRT1_2]) }),
      createActor("oblique", "Oblique", { parentId: "parent", ...pose([0, 0, 0], [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)]) }),
      createActor("tip", "Tip", { parentId: "oblique", ...pose([1, 0, 0]) }),
    ]));
    try {
      runtime.tick();
      runtime.tick();
      const frame = published(runtime);
      const quarter = slotPose(frame, slots.get("quarter"))!;
      expect(quarter.scale.x).toBeCloseTo(1, 6);
      expect(quarter.scale.y).toBeCloseTo(2, 6);
      expect(quarter.scale.z).toBeCloseTo(1, 6);
      const tip = slotPose(frame, slots.get("tip"))!;
      expect(tip.position.x).toBeCloseTo(1.414214, 5);
      expect(tip.position.y).toBeCloseTo(0.707107, 5);
      expect(tip.position.z).toBeCloseTo(0, 6);
      const warnings = commands.flatMap((command) =>
        command.type === "log" && command.severity === "warning" ? [command.message] : []);
      expect(warnings).toHaveLength(2);
      expect(warnings[0]).toMatch(/^Oblique \(oblique\) has a sheared world transform/);
      expect(warnings[1]).toMatch(/^Tip \(tip\) has a sheared world transform/);
    } finally {
      runtime.stop();
    }
  });

  it("publishes the last frame after despawning actors removed in earlier frames", async () => {
    const { runtime, commands, slots, despawnTicks } = await launch(scene([
      createActor("doomed", "Doomed", { classId: "Doomed" }),
      createActor("mover", "Mover", { classId: "Mover" }),
    ]));
    try {
      const doomedSlot = slots.get("doomed");
      fourFrames(runtime);
      expect(commands.filter((command) => command.type === "despawn")).toEqual([
        expect.objectContaining({ type: "despawn", slotId: doomedSlot, actorGuid: "doomed" }),
      ]);
      // Doomed destroys itself in the third frame (ctx.tickIndex 2), before the last.
      expect(despawnTicks).toEqual([3]);
      const frame = published(runtime);
      expect(frame.header.tickIndex).toBe(4);
      expect(frame.poses.map((entry) => entry.slotId)).toEqual([slots.get("mover")]);
      expect(slotPose(frame, slots.get("mover"))?.position.x).toBe(4);
    } finally {
      runtime.stop();
    }
  });

  it.each([
    ["pauses the session", "Pauser"],
    ["starts a blocking stream load", "Blocker"],
  ])("publishes as per-tick stepping does when a frame %s", async (_label, classId) => {
    // The interrupting actor ticks first in the third tick (ctx.tickIndex 2). A pause lets
    // that tick finish and publish; a blocking load stops the Mover and skips the publish.
    const actors = () => [
      createActor("interrupt", "Interrupt", { classId }),
      createActor("mover", "Mover", { classId: "Mover" }),
      streamTarget(),
    ];
    const framed = await launch(scene(actors()));
    const perTick = await launch(scene(actors()));
    try {
      fourFrames(framed.runtime);
      for (let tick = 0; tick < 4; tick += 1) perTick.runtime.tick();
      const lastTick = classId === "Pauser" ? 3 : 2;
      expect(framed.runtime.getWorld().clock.tickIndex).toBe(3);
      const frame = published(framed.runtime);
      expect(frame.header.tickIndex).toBe(lastTick);
      expect(slotPose(frame, framed.slots.get("mover"))?.position.x).toBe(lastTick);
      expect(comparable(framed.runtime)).toEqual(comparable(perTick.runtime));
    } finally {
      framed.runtime.stop();
      perTick.runtime.stop();
    }
  });

  it("leaves removals from a tick stopped by a blocking load to the next publish", async () => {
    // Doomed destroys itself in the third tick (ctx.tickIndex 2), then the Blocker's
    // load stops that tick before its publish point.
    const actors = () => [
      createActor("doomed", "Doomed", { classId: "Doomed" }),
      createActor("blocker", "Blocker", { classId: "Blocker" }),
      createActor("mover", "Mover", { classId: "Mover" }),
      streamTarget(),
    ];
    const framed = await launch(scene(actors()));
    const perTick = await launch(scene(actors()));
    const lifecycle = (commands: CommandMessage[]) =>
      commands.filter((command) => command.type === "spawn" || command.type === "despawn");
    try {
      fourFrames(framed.runtime);
      for (let tick = 0; tick < 4; tick += 1) perTick.runtime.tick();
      for (const { runtime, commands } of [framed, perTick]) {
        expect(runtime.getWorld().findActor("doomed")).toBeUndefined();
        expect(commands.some((command) => command.type === "despawn")).toBe(false);
      }
      // Doomed keeps its slot until the streamed scene's readiness publish, so the
      // streamed actor cannot take it over.
      for (const { commands } of [framed, perTick]) {
        await vi.waitFor(() => expect(commands.some((command) => command.type === "sceneStreamRealized")).toBe(true));
      }
      expect(lifecycle(framed.commands)).toEqual(lifecycle(perTick.commands));
      expect(framed.commands.filter((command) => command.type === "despawn")).toEqual([
        expect.objectContaining({ type: "despawn", slotId: framed.slots.get("doomed"), actorGuid: "doomed" }),
      ]);
      expect(comparable(framed.runtime)).toEqual(comparable(perTick.runtime));
    } finally {
      framed.runtime.stop();
      perTick.runtime.stop();
    }
  });

  it("lays out overlay actors moved by a frame stopped by a blocking load as per-tick stepping does", async () => {
    const playScene = () => ({
      ...scene([streamTarget()]),
      settings: { ...createDefaultSceneSettings(), sceneLayers: [{ assetGuid: "list", zOrder: 0, enabled: true }] },
    });
    const framed = await launch(playScene());
    const perTick = await launch(playScene());
    // Scene Layer actor guids are scoped to their layer instance.
    const second = framed.runtime.getWorld().getSceneLayers()[0]!.guid + ":second";
    try {
      const before = slotPose(published(framed.runtime), framed.slots.get(second));
      expect(before).toBeDefined();
      fourFrames(framed.runtime);
      for (let tick = 0; tick < 4; tick += 1) perTick.runtime.tick();
      // The row moved itself in the third tick (ctx.tickIndex 2); the box puts it back.
      const frame = published(framed.runtime);
      expect(frame.header.tickIndex).toBe(2);
      expect(slotPose(frame, framed.slots.get(second))).toEqual(before);
      expect(comparable(framed.runtime)).toEqual(comparable(perTick.runtime));
    } finally {
      framed.runtime.stop();
      perTick.runtime.stop();
    }
  });

  it("sends only the throttled stats and changes no published slot on idle ticks, then publishes only a moved actor's slot", async () => {
    // The pipeline throttles `stats` by wall clock: ticks 20 ms apart make it every tenth tick.
    vi.useFakeTimers({ toFake: ["performance"] });
    const level = createDefaultScene();
    level.settings.sceneLayers = [{ assetGuid: "hud", zOrder: 0, enabled: true }];
    level.actors.push(
      createActor("crate", "Crate", { ...pose([2, 0.5, 0]), components: [createMeshComponent("mesh", "box", "simple")] }),
      createActor("pillar", "Pillar", { ...pose([-2, 1, 0]), components: [createMeshComponent("mesh", "cylinder", "simple")] }),
      createActor("idler", "Idler", { classId: "Idler" }),
      createActor("nudger", "Nudger", { classId: "Nudger", ...pose([0, 0, 4]) }),
    );
    const { runtime, commands, slots } = await launch(level);
    /** One tick: the commands it sent, how many snapshots it wrote, and the slots whose published row changed. */
    const tick = () => {
      const sent = commands.length;
      const writes = runtime.snapshotSerial;
      const before = comparable(runtime);
      vi.advanceTimersByTime(20);
      runtime.tick();
      const after = comparable(runtime);
      const rows = new Map(before.poses.map((row) => [row.slotId, row]));
      return {
        commands: commands.slice(sent).map((command) => command.type),
        writes: runtime.snapshotSerial - writes,
        changed: after.poses.filter((row) => !isDeepStrictEqual(row, rows.get(row.slotId))).map((row) => row.slotId),
        header: { ...after.header, frameId: before.header.frameId, tickIndex: before.header.tickIndex },
        before,
      };
    };
    try {
      // The colliders, the scripted actors and the layer's panel are live and published.
      expect([...slots.keys()]).toEqual(expect.arrayContaining(["crate", "pillar", "idler", "nudger"]));
      expect([...slots.keys()].some((guid) => guid.endsWith(":hud"))).toBe(true);
      for (let warm = 0; warm < 5; warm++) tick();
      // Ten idle ticks (5 to 14). Each writes the snapshot once, advancing only its tick and frame, and changes no slot.
      const idle = Array.from({ length: NUDGE_TICK - 5 }, tick);
      for (const [index, { before, writes, changed, header }] of idle.entries())
        expect({ writes, changed, header }, `tick ${index + 5}`).toEqual({ writes: 1, changed: [], header: before.header });
      // None sends a command but `stats`, when its 200 ms since the first tick's are due.
      expect(idle.map((result) => result.commands)).toEqual([[], [], [], [], [], ["stats"], [], [], [], []]);
      // The Nudger's one move publishes its slot and no other, and the tick after it is idle again.
      const nudged = tick();
      const settled = tick();
      expect([nudged, settled].map(({ before, ...result }) => ({ ...result, header: isDeepStrictEqual(result.header, before.header) })))
        .toEqual([
          { commands: [], writes: 1, changed: [slots.get("nudger")], header: true },
          { commands: [], writes: 1, changed: [], header: true },
        ]);
    } finally {
      runtime.stop();
      vi.useRealTimers();
    }
  });

  it("frames publish the snapshots per-tick stepping would", async () => {
    const yaw30: [number, number, number, number] = [0, Math.sin(Math.PI / 12), 0, Math.cos(Math.PI / 12)];
    const actors = () => [
      createActor("pivot", "Pivot", { classId: "Mover", ...pose([2, 0, -1], yaw30, [2, 2, 2]) }),
      createActor("arm", "Arm", { parentId: "pivot", ...pose([1, 0.5, 0], yaw30) }),
      createActor("hand", "Hand", { parentId: "arm", ...pose([0, 0, 1]) }),
      createActor("base", "Base", pose([100, 0, 100])),
      createActor("agent", "Agent", { parentId: "base", ...pose([-500, 0, -500]), components: [navAgent] }),
      createActor("rider", "Rider", { parentId: "agent", ...pose([0, 200, 0]) }),
      createActor("walker", "Walker", { ...pose([300, 0, -300]), components: [navAgent] }),
      createActor("late", "Late", { classId: "LateDoomed", ...pose([0, 1, 0]) }),
      createActor("orphan", "Orphan", { parentId: "late", ...pose([0, 1, 0]) }),
      createActor("spawner", "Spawner", { classId: "Spawner" }),
    ];
    const framed = await launch(scene(actors()), navMesh);
    const perTick = await launch(scene(actors()), navMesh);
    const lifecycle = (commands: CommandMessage[]) =>
      commands.filter((command) => command.type === "spawn" || command.type === "despawn");
    try {
      for (const { runtime } of [framed, perTick]) {
        expect(runtime.setNavAgentTarget("agent", { x: 400, y: 0, z: 400 })).toBe(true);
        expect(runtime.setNavAgentTarget("walker", { x: -400, y: 0, z: 400 })).toBe(true);
      }
      for (let round = 0; round < 5; round += 1) {
        fourFrames(framed.runtime);
        for (let tick = 0; tick < 4; tick += 1) perTick.runtime.tick();
        expect(comparable(framed.runtime)).toEqual(comparable(perTick.runtime));
      }
      expect(framed.runtime.getWorld().clock.tickIndex).toBe(20);
      expect(lifecycle(framed.commands)).toEqual(lifecycle(perTick.commands));
      // Late destroys itself in the second round's third frame (ctx.tickIndex 6).
      expect(framed.despawnTicks).toEqual([7]);
    } finally {
      framed.runtime.stop();
      perTick.runtime.stop();
    }
  });
});

describe("snapshot removal pass", () => {
  function publisher(now: () => number = () => 0) {
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    const slots = new RenderSlots(new RuntimeSubsystems(), {
      ensureCapacity: () => {},
      findActor: (guid) => world.findActor(guid),
    });
    const despawns: string[] = [];
    const snapshots = new SnapshotPublisher(4, world, slots, {
      stopped: () => false,
      frameId: () => 0,
      lastScriptMs: () => 0,
      lastPhysicsMs: () => 0,
      canPublish: () => true,
      applyOverlayLayouts: () => {},
      retireDetachedStreams: () => {},
      soundPlaceLeft: () => undefined, removedActors: () => {},
      recorder: () => null,
      profilePublish: () => {},
      reportLog: () => {},
      reportError: (error) => { throw error; },
      emit: (command) => { if (command.type === "despawn") despawns.push(command.actorGuid); },
    }, now);
    const actor = (guid: string) => {
      const created = world.createActor({ classId: "Actor", guid });
      slots.allocate(created);
      return created;
    };
    return { world, slots, snapshots, despawns, actor };
  }

  it("numbers a copied pose with the serial a despawn after it carries, also once the buffers grew", () => {
    const { world, snapshots, actor } = publisher();
    world.spawnActorNow(actor("still"));
    for (let write = 0; write < 3; write++) snapshots.publish();
    // The larger buffers count their publishes from 1 again, and the view compares a despawn's serial with the copy's.
    snapshots.ensureCapacity(8);
    snapshots.publish();
    const posted = new Float32Array(snapshotFloatCount(8));
    expect(snapshots.copy(posted)).toBe(true);
    expect(snapshots.serial).toBe(1);
    expect(snapshotDirtyView(posted, 8)![0]).toBe(snapshots.serial);
  });

  it("checks no slot while neither the World structure nor the slot table changed", () => {
    countPublishWork();
    const { world, snapshots, despawns, actor } = publisher();
    world.spawnActorNow(actor("still"));
    world.spawnActorNow(actor("doomed"));
    snapshots.publish();
    const lookups = vi.spyOn(world, "findActor");
    snapshots.publish();
    snapshots.publish();
    expect(lookups).not.toHaveBeenCalled();

    world.destroyActor("doomed");
    world.flushPending();
    snapshots.publish();
    expect(despawns).toEqual(["doomed"]);
    // Its own release names no other slot to check.
    lookups.mockClear();
    snapshots.publish();
    expect(lookups).not.toHaveBeenCalled();
  });

  it("walks a moved actor's subtree once per publish, not once per coordinate write", () => {
    const { world, slots, snapshots, actor } = publisher();
    const root = world.spawnActorNow(actor("root"));
    const middle = actor("middle");
    middle.setVariable("parentId", root.guid);
    world.spawnActorNow(middle);
    const leaf = actor("leaf");
    leaf.setVariable("parentId", middle.guid);
    world.spawnActorNow(leaf);
    snapshots.publish();

    const children = vi.spyOn(world, "getChildren");
    root.transform.position.x = 1;
    const firstWalk = children.mock.calls.length;
    expect(firstWalk).toBeGreaterThan(0);
    root.transform.position.y = 2;
    root.transform.position.z = 3;
    middle.transform.position.x = 1;
    expect(children).toHaveBeenCalledTimes(firstWalk);

    snapshots.publish();
    const buf = new Float32Array(snapshotFloatCount(snapshots.capacity));
    expect(snapshots.copy(buf)).toBe(true);
    const poses = Array.from({ length: readSnapshotHeader(buf).actorCount }, (_, index) => readActorSlot(buf, index));
    expect(poses.find((entry) => entry.slotId === slots.recordedSlot(leaf))?.position).toEqual({ x: 2, y: 2, z: 3 });
    // The next publish cycle walks again.
    root.transform.position.x = 5;
    expect(children.mock.calls.length).toBeGreaterThan(firstWalk);
  });

  it("reports the mean publish time since it was last read, and the last publish's when none happened since", () => {
    // Each publish reads the clock as it starts and ends: 1 ms, 0 ms, then 2 ms.
    const readings = [0, 1, 10, 10, 20, 22];
    const { snapshots } = publisher(() => readings.shift() ?? 22);
    snapshots.publish();
    snapshots.publish();
    snapshots.publish();
    expect(snapshots.lastPublishMs).toBe(2);
    expect(snapshots.takeMeanPublishMs()).toBe(1);
    expect(snapshots.takeMeanPublishMs()).toBe(2);
  });

  it("keeps checking a spawn-queued actor's slot, so a cancelled spawn despawns without a structural change", () => {
    const { world, snapshots, despawns, actor } = publisher();
    world.spawnActorNow(actor("still"));
    const queued = world.spawnActor(actor("queued"));
    snapshots.publish();
    expect(despawns).toEqual([]);

    const structure = world.structuralRevision;
    world.destroyActorInstance(queued);
    expect(world.structuralRevision).toBe(structure);
    snapshots.publish();
    expect(despawns).toEqual(["queued"]);
  });

  it("propagates incremental transform, descendant and visibility updates across both seq-lock buffers, and keeps still rows bit-identical while the camera travels", () => {
    countPublishWork();
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    const slots = new RenderSlots({ releaseSlot: () => {} } as unknown as RuntimeSubsystems, {
      ensureCapacity: (required) => snapshots.ensureCapacity(required),
      findActor: (guid) => world.findActor(guid),
    });
    let frameCounter = 0;
    const snapshots: SnapshotPublisher = new SnapshotPublisher(8, world, slots, {
      stopped: () => false,
      frameId: () => ++frameCounter,
      lastScriptMs: () => 0,
      lastPhysicsMs: () => 0,
      canPublish: () => true,
      applyOverlayLayouts: () => {},
      retireDetachedStreams: () => {},
      soundPlaceLeft: () => undefined, removedActors: () => {},
      recorder: () => null,
      profilePublish: () => {},
      reportLog: () => {},
      reportError: (error) => { throw error; },
      emit: () => {},
    }, () => 0);

    const spawn = (guid: string, x: number, parentId?: string) => {
      const a = world.createActor({
        classId: "Actor",
        guid,
        variables: parentId ? { parentId } : {},
        transform: { position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } },
      });
      const slotId = slots.allocate(a);
      world.spawnActorNow(a);
      return { actor: a, slotId };
    };

    const readAll = () => {
      const buf = new Float32Array(snapshotFloatCount(snapshots.capacity));
      expect(snapshots.copy(buf)).toBe(true);
      const header = readSnapshotHeader(buf);
      const poses = Array.from({ length: header.actorCount }, (_, i) => readActorSlot(buf, i));
      return { header, poses };
    };

    const s1 = spawn("static", 5);
    const s2 = spawn("still", 0.01);
    const parent = spawn("parent", 1);
    const child = spawn("child", 2, "parent");

    // Seed both double buffers.
    snapshots.publish();
    snapshots.publish();

    // Steady frame: untouched static actor transform is never read again.
    const staticReads = countWholeWorldReads(s1.actor);
    parent.actor.transform.position.x = 10;
    child.actor.setVariable("visible", false);

    // Frame A updates buffer 0; Frame B updates buffer 1 with the same pose and visibility.
    for (let frame = 0; frame < 3; frame++) {
      snapshots.publish();
      const snap = readAll();
      expect(slotPose(snap, s1.slotId)?.position.x).toBe(5);
      expect(slotPose(snap, parent.slotId)?.position.x).toBe(10);
      expect(slotPose(snap, child.slotId)?.position.x).toBe(12);
      expect(slotPose(snap, child.slotId)?.flags).toBe(0);
    }
    expect(staticReads()).toBe(0);

    // The camera's actor travels, here and back: the actors that stay put read back the very same positions, to the
    // last bit, in both buffers. A renderer compares a row with what it holds bit for bit, so a position rounded anew
    // (against an origin that followed the camera) would pose every static actor again and redraw its shadow maps.
    const still = () => { const snap = readAll(); return [s2, parent, child].map((entry) => slotPose(snap, entry.slotId)!.position.x); };
    const before = still();
    expect(before[0]).toBeCloseTo(0.01, 12);
    for (const x of [2050, 12_345.67, -5, 5, -1_000_000.25]) {
      s1.actor.transform.position.x = x;
      for (let frame = 0; frame < 2; frame++) {
        snapshots.publish();
        expect(slotPose(readAll(), s1.slotId)?.position.x).toBeCloseTo(x, 6);
        expect(still()).toEqual(before);
      }
    }
    snapshots.dispose();
  });
});
