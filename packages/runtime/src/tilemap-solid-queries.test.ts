import { createDefaultTilemapPayload, normalizeTilesetPayload, setTiles } from "@haptic/assets";
import type { BridgeHostMessage, BridgeWorkerMessage, CommandMessage, ControlMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer, createDefaultSceneSettings, type SerializedActor, type Vec3 } from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createInProcessRuntime, type RuntimeDriver } from "./driver";
import { bootRuntimeInProcess } from "./in-process-boot";
import { createRuntimeFromLoad, runtimeOptionsFromLoadControl, type PlayLoadControl } from "./play-load";
import type { ScriptContext } from "./script-context-types";
import { springArmSocketOffset } from "./spring-arm-socket";
import { body } from "./testing/physics-lab";

vi.mock("./play-load", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./play-load")>()),
  createRuntimeFromLoad: vi.fn(),
}));

// Neighbouring whole solid tiles are one hollow outline for bodies. Every trace and overlap finds their inside too.

/** What the scripts of the Scene share with the test: they run in this process in the page and behind the worker's messages alike. */
interface Hooks { run(ctx: ScriptContext): void; event(text: string): void }
const hooks = globalThis as unknown as { __solidTiles: Hooks };

const box = (blocks = "physicsAndLight") => [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks }];
/** Tiles of 16 units: tile 1 is a whole solid tile, tile 2 a whole Light Only one, tile 3 the lower half of one. */
const tileset = normalizeTilesetPayload({
  atlasWidth: 48, atlasHeight: 16, tileWidth: 16, tileHeight: 16,
  tiles: [{ id: 1, collision: box() }, { id: 2, collision: box("light") }, { id: 3, collision: [{ kind: "box", x: 0, y: 0.5, width: 1, height: 0.5, blocks: "physicsAndLight" }] }],
});
/** A block of 6 × 6 tiles over the corner of four chunks, from (0, 0) to (96, 96), with a hole of one tile from (64, 64) to (80, 80). */
function blockMap() {
  const empty = { ...createDefaultTilemapPayload(), chunkSize: 4, tileWidth: 16, tileHeight: 16, tilesets: [{ guid: "tiles", firstGid: 1, tileCount: 3 }] };
  return setTiles(empty, "layer-1", Array.from({ length: 36 }, (_, cell) => ({ x: cell % 6, y: Math.floor(cell / 6), id: cell === 28 ? 0 : 1 })));
}

interface Placement { position: [number, number, number]; degrees: number; scale: [number, number, number] }
const STRAIGHT: Placement = { position: [0, 0, 0], degrees: 0, scale: [1, 1, 1] };
const TURNED: Placement = { position: [3010.3, -2070.7, 0], degrees: 30, scale: [2, -1.5, 1] };

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.unstubAllGlobals();
});

const startRuntime = (load: PlayLoadControl, onCommand: (command: CommandMessage) => void) => createInProcessRuntime({
  ...runtimeOptionsFromLoadControl(load),
  // No view here acknowledges a Scene load.
  deferSceneModelsReady: false, deferSceneLoadingPaint: false,
  onCommand,
});

/** As an exported game or Play runs without a worker. */
async function inPage(load: PlayLoadControl, controls: ControlMessage[]) {
  const runtime = startRuntime(load, () => {});
  cleanups.push(() => runtime.stop());
  bootRuntimeInProcess(runtime, controls, () => false);
  return { runtime, frame: () => runtime.frame(1 / 60) };
}

/** The worker's own entry, driven by the messages of its page. */
async function inWorker(load: PlayLoadControl, controls: ControlMessage[]) {
  vi.resetModules();
  let now = 0, serial = 0, runtime!: RuntimeDriver;
  const host = {
    onmessage: undefined as ((event: { data: BridgeHostMessage }) => void) | undefined,
    performance: { now: () => now }, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, addEventListener() {},
  };
  vi.stubGlobal("self", host);
  const deliver = (data: BridgeHostMessage) => host.onmessage!({ data });
  vi.stubGlobal("postMessage", (message: BridgeWorkerMessage) => {
    if (message.channel === "snapshot") queueMicrotask(() => deliver({ channel: "recycleSnapshot", payload: message.payload }));
    for (const command of message.channel === "commands" ? message.payload : message.channel === "command" ? [message.payload] : [])
      if (command.type === "snapshotLayout") queueMicrotask(() => deliver({ channel: "snapshotLayoutAck", generation: command.generation }));
  });
  vi.mocked(createRuntimeFromLoad).mockImplementation((control, onCommand) => (runtime = startRuntime(control, onCommand)));
  await import("./worker-entry");
  for (const payload of [{ ...load, frameSource: "host" as const }, ...controls]) deliver({ channel: "control", payload });
  cleanups.push(async () => {
    deliver({ channel: "control", payload: { type: "stop" } });
    // The stopped worker reports it a task later, which must find the stubs still there.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { runtime, frame: () => { now += 1000 / 60; deliver({ channel: "frame", serial: ++serial, frameTimeMs: now, deltaSeconds: 1 / 60, input: null }); } };
}

async function play(host: typeof inPage, { position, degrees, scale }: Placement, actors: SerializedActor[] = []) {
  const calls: ((ctx: ScriptContext) => void)[] = [];
  let events: string[] = [], ran = false;
  hooks.__solidTiles = { run: (ctx) => { ran = true; for (const call of calls.splice(0)) call(ctx); }, event: (text) => events.push(text) };
  const half = (degrees * Math.PI) / 360;
  const map = createActor("map", "map", { classId: "Map", transform: { position, rotation: [0, 0, Math.sin(half), Math.cos(half)], scale },
    components: [{ id: "tiles", classId: "TilemapComponent", properties: { assetGuid: "block" } }] });
  const handlers = ["onBeginOverlap", "onEndOverlap", "onHit"];
  const report = { anchors: [], parentClassId: "Actor",
    source: handlers.map((event) => `export function ${event}(ctx) { globalThis.__solidTiles.event("${event} " + ctx.self.guid + " " + (ctx.args.otherActor ?? ctx.args.instigator).guid); }`).join("\n") };
  const entryPoints = (componentId?: string) => handlers.map((event) => ({ name: event, event, isAsync: false, ...(componentId ? { componentId } : {}) }));
  const { runtime, frame } = await host({
    type: "load", sceneAssetGuid: "scene", physicsWorld: "2d", pixelsPerUnit: 1,
    scene: { name: "Scene", viewportMode: "2d", folders: [], actors: [map, ...actors, createActor("lab", "lab", { classId: "Lab" })],
      settings: { ...createDefaultSceneSettings("2d"), physicsWorld: "2d" } },
  }, [
    { type: "loadTilemaps", tilemaps: [{ guid: "block", document: blockMap() }], tilesets: [{ guid: "tiles", document: tileset }], pixelsPerUnit: 1 },
    { type: "loadScripts", scripts: [
      // As a Code class: it hears each of its actor's components.
      { assetGuid: "map-class", classId: "Map", entryPoints: entryPoints().map((point) => ({ ...point, anyComponent: true })), ...report },
      { assetGuid: "body-class", classId: "Body", entryPoints: entryPoints("collider0"), ...report },
      { assetGuid: "lab-class", classId: "Lab", parentClassId: "Actor", anchors: [], entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }], source: "export function onTick(ctx) { globalThis.__solidTiles.run(ctx); }" },
    ] },
    { type: "play" },
  ]);
  await vi.waitFor(() => { frame(); expect(ran).toBe(true); }, { timeout: 10_000 });
  const script = <T>(call: (ctx: ScriptContext) => T): T => {
    let result: T, done = false;
    calls.push((ctx) => { result = call(ctx); done = true; });
    frame();
    expect(done).toBe(true);
    return result!;
  };
  /** A place on the map, in units of its own frame, as a place in the world. */
  const at = (x: number, y: number): Vec3 => {
    const c = Math.cos(half * 2), s = Math.sin(half * 2), sx = x * scale[0], sy = y * scale[1];
    return { x: position[0] + c * sx - s * sy, y: position[1] + s * sx + c * sy, z: 0 };
  };
  return {
    runtime, script, at,
    pose: (x: number, y: number) => ({ position: at(x, y), rotation: { x: 0, y: 0, z: Math.sin(half), w: Math.cos(half) } }),
    actor: (id: string): Actor => runtime.getWorld().findActor(id)!,
    frames: (count: number) => { for (let i = 0; i < count; i++) frame(); },
    /** What the bodies heard since the last call, and apart from it what the Tilemap's actor did. */
    events: () => { const heard = events.filter((event) => !event.includes(" map ")); events = events.filter((event) => event.includes(" map ")); return heard; },
    mapEvents: () => { const heard = events.filter((event) => event.includes(" map ")); events = events.filter((event) => !event.includes(" map ")); return heard; },
  };
}

const SPHERE = { kind: "sphere", radius: 2 } as const;
const BOX = { kind: "box", halfExtents: { x: 2, y: 3, z: 2 } } as const;
const CAPSULE = { kind: "capsule", radius: 2, halfHeight: 2 } as const;
const SHAPES = [["sphere", SPHERE], ["box", BOX], ["capsule", CAPSULE]] as const;
const trigger = (id: string, at: [number, number], motionType = "kinematic") => body(id, at, { kind: "circle", radius: 2 }, { motionType, gravityScale: 0 }, { isTrigger: true });

describe.each([
  ["in the page", inPage, STRAIGHT],
  ["in the worker", inWorker, STRAIGHT],
  ["on a turned, mirrored and scaled map", inPage, TURNED],
] as const)("the inside of solid tiles, %s", (_name, host, placement) => {
  it("stops a Line Trace that starts there at once, wherever it ends, and a trace from outside where it did", async () => {
    const { script, at } = await play(host, placement);
    const trace = (from: [number, number], to: [number, number], ...rest: [string?, object?]) =>
      script((ctx) => { const { actor, ...hit } = ctx.lineTrace(at(...from), at(...to), ...rest); return { ...hit, actor: actor?.guid ?? null }; });
    for (const end of [[50, 20], [200, 20]] as [number, number][]) {
      const hit = trace([20, 20], end);
      const from = at(20, 20), to = at(...end), length = Math.hypot(to.x - from.x, to.y - from.y);
      expect(hit).toMatchObject({ hit: true, actor: "map", distance: 0 });
      expect(hit.location).toEqual(from);
      expect(hit.normal!.x).toBeCloseTo((from.x - to.x) / length, 5);
      expect(hit.normal!.y).toBeCloseTo((from.y - to.y) / length, 5);
    }
    // In from the left, and through the block: the left edge, 50 units of the map away, facing left.
    const left = at(-1, 0), origin = at(0, 0);
    for (const end of [[40, 20], [200, 20]] as [number, number][]) {
      const hit = trace([-50, 20], end);
      expect(hit).toMatchObject({ hit: true, actor: "map" });
      expect(hit.distance).toBeCloseTo(50 * placement.scale[0], 2);
      expect(hit.normal!.x).toBeCloseTo((left.x - origin.x) / placement.scale[0], 4);
      expect(hit.normal!.y).toBeCloseTo((left.y - origin.y) / placement.scale[0], 4);
    }
    // The hole is no solid tile: a trace in it reaches its edge, 8 units of the map on.
    expect(trace([72, 72], [200, 72]).distance).toBeCloseTo(8 * placement.scale[0], 2);
    // Without a way to go it still hits nothing.
    expect(trace([20, 20], [20, 20]).hit).toBe(false);
  });

  it("answers by Channel and Actors to Ignore as its outline does", async () => {
    const { script, at, actor } = await play(host, placement);
    const found = (channel: string, actorsToIgnore: Actor[] = []) => script((ctx) => [
      ctx.lineTrace(at(20, 20), at(50, 20), channel, { actorsToIgnore }).hit,
      ctx.shapeSweep(SPHERE, { position: at(20, 20), rotation: { x: 0, y: 0, z: 0, w: 1 } }, { position: at(50, 20), rotation: { x: 0, y: 0, z: 0, w: 1 } }, channel, actorsToIgnore).hit,
      ctx.lineTrace(at(-20, 20), at(50, 20), channel, { actorsToIgnore }).hit,
    ]);
    expect(Object.fromEntries(["All", "Static", "Solid", "Dynamic", "Character", "Triggers"].map((channel) => [channel, found(channel)]))).toEqual({
      All: [true, true, true], Static: [true, true, true], Solid: [true, true, true],
      Dynamic: [false, false, false], Character: [false, false, false], Triggers: [false, false, false],
    });
    expect(found("All", [actor("map")])).toEqual([false, false, false]);
    script((ctx) => ctx.setActorCollisionEnabled(actor("map"), false));
    expect(found("All")).toEqual([false, false, false]);
  });

  it.each(SHAPES)("stops a %s that starts there at once, and one from outside where it did", async (_shape, shape) => {
    const { script, at, pose } = await play(host, placement);
    const sweep = (from: [number, number], to: [number, number]) =>
      script((ctx) => { const { actor, ...hit } = ctx.shapeSweep(shape, pose(...from), pose(...to)); return { ...hit, actor: actor?.guid ?? null }; });
    for (const end of [[50, 20], [200, 20], [8, 24]] as [number, number][]) {
      const hit = sweep([8, 24], end);
      expect(hit).toMatchObject({ hit: true, actor: "map", distance: 0 });
      // As inside any solid shape: the nearest way out, here through the left edge.
      const out = at(0, 24), from = at(8, 24), length = Math.hypot(out.x - from.x, out.y - from.y);
      expect(hit.location!.x).toBeCloseTo(out.x, 2);
      expect(hit.location!.y).toBeCloseTo(out.y, 2);
      expect(hit.normal!.x).toBeCloseTo((out.x - from.x) / length, 3);
      expect(hit.normal!.y).toBeCloseTo((out.y - from.y) / length, 3);
    }
    for (const end of [[40, 20], [200, 20]] as [number, number][]) {
      const hit = sweep([-50, 20], end);
      expect(hit).toMatchObject({ hit: true, actor: "map" });
      expect(hit.distance).toBeCloseTo(50 * placement.scale[0] - 2, 1);
    }
  });

  it("is listed once by the Multi traces and by every overlap, beside what else is there", async () => {
    const other = { x: 40, y: 20 };
    const first = await play(host, placement);
    const { x, y } = first.at(other.x, other.y);
    const { script, at, pose } = await play(host, placement, [trigger("zone", [x, y])]);
    const guids = (hits: readonly { Actor: Actor | null }[]) => hits.map((hit) => hit.Actor?.guid);
    expect(script((ctx) => guids(ctx.multiTrace(null, pose(20, 20), pose(200, 20))))).toEqual(["map", "zone"]);
    expect(script((ctx) => guids(ctx.multiTrace(SPHERE, pose(20, 20), pose(200, 20))))).toEqual(["map", "zone"]);
    // From outside the edge comes first, and the inside adds nothing.
    expect(script((ctx) => guids(ctx.multiTrace(null, pose(-20, 20), pose(200, 20))))).toEqual(["map", "zone"]);
    const overlaps = (channel?: string) => script((ctx) => [
      ctx.sphereOverlap(at(40, 20), 2, channel).actors, ...[BOX, CAPSULE].map((shape) => ctx.shapeOverlap(shape, pose(40, 20), channel)),
    ].map((actors) => actors.map((actor) => actor.guid).sort()));
    expect(overlaps()).toEqual([["map", "zone"], ["map", "zone"], ["map", "zone"]]);
    expect(overlaps("Triggers")).toEqual([["zone"], ["zone"], ["zone"]]);
    expect(overlaps("Solid")).toEqual([["map"], ["map"], ["map"]]);
  });

  it("is under the cursor and a finger, behind anything else there, and its hole is not", async () => {
    const reference = await play(host, placement);
    const { x, y } = reference.at(40, 20);
    const { runtime, script, at } = await play(host, placement, [trigger("zone", [x, y])]);
    runtime.applySceneLayerResize(1600, 900, 1600, 900);
    /** The Layer Camera shows the Scene's middle in the middle of the view, one unit to a pixel. */
    const pointAt = ([px, py]: [number, number]) => {
      const to = at(px, py), screen = { x: 800 + to.x, y: 450 - to.y };
      runtime.pushInput([
        { kind: "pointer", tick: 0, pointerId: 1, phase: "move", ...screen, button: -1 },
        { kind: "pointer", tick: 0, pointerId: 7, phase: "down", ...screen, button: 0, pointerType: "touch" },
      ]);
      const hits = script((ctx) => {
        const finger = ctx.getTouches!()[0]!.Finger;
        return [ctx.projectCursorToScene(), ctx.projectTouchToScene(finger)].map(({ hit, location, actor }) => ({ hit, location, actor: actor?.guid ?? null }));
      });
      runtime.pushInput([{ kind: "pointer", tick: 0, pointerId: 7, phase: "up", ...screen, button: 0, pointerType: "touch" }]);
      script(() => {});
      for (const { hit, location } of hits) if (hit) {
        expect(location!.x).toBeCloseTo(to.x, 3);
        expect(location!.y).toBeCloseTo(to.y, 3);
      }
      return hits.map(({ actor }) => actor);
    };
    expect(pointAt([24, 24])).toEqual(["map", "map"]);
    expect(pointAt([40, 20])).toEqual(["zone", "zone"]);
    expect(pointAt([72, 72])).toEqual([null, null]);
  });

  it("has no gaps between its tiles and chunks, and ends at its edge and its hole", async () => {
    const { script, at } = await play(host, placement);
    const wrong = script((ctx) => {
      const out: string[] = [];
      for (let x = -4; x <= 100; x += 2) for (let y = -4; y <= 100; y += 2) {
        const inHole = x > 64 && x < 80 && y > 64 && y < 80, inside = x > 0 && x < 96 && y > 0 && y < 96 && !(x >= 64 && x <= 80 && y >= 64 && y <= 80);
        if (!inside && !inHole && x >= 0 && x <= 96 && y >= 0 && y <= 96) continue;
        const found = [ctx.lineTrace(at(x, y), at(x + 0.5, y)).distance === 0 && ctx.lineTrace(at(x, y), at(x + 0.5, y)).hit, ctx.sphereOverlap(at(x, y), 0.01).actors.length > 0];
        if (found.some((hit) => hit !== inside)) out.push(`${x} ${y} ${found.join(" ")}`);
      }
      return out;
    });
    expect(wrong).toEqual([]);
  });

  it("begins an overlap of a trigger that is spawned there once, keeps it across tiles and chunks, and ends it outside", async () => {
    const reference = await play(host, placement);
    const { x, y } = reference.at(20, 20);
    const { frames, events, script, at, actor } = await play(host, placement, [trigger("zone", [x, y]), trigger("drop", [x, y], "dynamic")]);
    frames(3);
    expect(events().filter((event) => event.endsWith(" map")).sort()).toEqual(["onBeginOverlap drop map", "onBeginOverlap zone map"]);
    for (let step = 20; step <= 88; step += 2) script((ctx) => ctx.setActorLocation(actor("zone"), at(step, 20)));
    frames(3);
    // Over the edge, where both the outline and the inside touch it.
    for (let step = 90; step <= 98; step += 1) script((ctx) => ctx.setActorLocation(actor("zone"), at(step, 20)));
    expect(events().filter((event) => event.endsWith(" map"))).toEqual([]);
    for (let step = 99; step <= 120; step += 3) script((ctx) => ctx.setActorLocation(actor("zone"), at(step, 20)));
    frames(3);
    expect(events().filter((event) => event.endsWith(" map"))).toEqual(["onEndOverlap zone map"]);
  });

  it("is one Tilemap to the actor that has it: one Begin at the first tile touched, and one End past the last", async () => {
    const reference = await play(host, placement);
    const { x, y } = reference.at(-20, 20);
    const { frames, events, mapEvents, script, at, actor } = await play(host, placement, [trigger("zone", [x, y])]);
    // A half tile, a shape of its own, goes on where the block ends.
    script((ctx) => ctx.setTile(actor("map"), "", 6, 1, "tiles", 3));
    frames(2);
    expect([events(), mapEvents()]).toEqual([[], []]);
    const walk = (from: number, to: number) => { for (let step = from; step <= to; step += 2) script((ctx) => ctx.setActorLocation(actor("zone"), at(step, 20))); frames(2); };
    // Onto the outline, and off it into the inside.
    walk(-20, 0);
    expect([events(), mapEvents()]).toEqual([["onBeginOverlap zone map"], ["onBeginOverlap map zone"]]);
    walk(2, 50);
    expect([events(), mapEvents()]).toEqual([[], []]);
    // Over the border of two chunks, the outline again and the half tile.
    walk(52, 108);
    expect([events(), mapEvents()]).toEqual([[], []]);
    walk(110, 130);
    expect([events(), mapEvents()]).toEqual([["onEndOverlap zone map"], ["onEndOverlap map zone"]]);
  });

  it("comes with a tile that Set Tile places and goes with one that Clear Tile takes, when the outline does", async () => {
    const reference = await play(host, placement);
    const { x, y } = reference.at(200, 200);
    const { script, at, actor, events, frames } = await play(host, placement, [trigger("zone", [x, y])]);
    const found = () => script((ctx) => [ctx.lineTrace(at(200, 200), at(201, 200), "Solid").hit, ctx.sphereOverlap(at(200, 200), 1, "Solid").actors.length, ctx.lineTrace(at(180, 200), at(200, 200), "Solid").hit]);
    const write = (tile: number) => script((ctx) => ctx.setTile(actor("map"), "", 12, 12, tile ? "tiles" : null, tile));
    expect(found()).toEqual([false, 0, false]);
    expect(write(1)).toBe(true);
    expect(found()).toEqual([true, 1, true]);
    frames(2);
    expect(events()).toEqual(["onBeginOverlap zone map"]);
    // A tile beside it changes the outline around both, and the trigger stays inside.
    expect(script((ctx) => ctx.setTile(actor("map"), "", 13, 12, "tiles", 1))).toBe(true);
    frames(2);
    expect(events()).toEqual([]);
    expect(write(0)).toBe(true);
    expect(found()).toEqual([false, 0, false]);
    frames(2);
    expect(events()).toEqual(["onEndOverlap zone map"]);
    // A Light Only tile is not solid.
    expect(write(2)).toBe(true);
    expect(found()).toEqual([false, 0, false]);
  });

  it.skipIf(placement.degrees !== 0)("rests a body on top of the tiles, which hits them once in every step", async () => {
    const { runtime, events, frames } = await play(host, placement, [body("crate", [48, 110], { kind: "box2d", halfExtents: { x: 2, y: 2 } })]);
    frames(60);
    events();
    frames(60);
    expect(events()).toEqual(Array.from({ length: 60 }, () => "onHit crate map"));
    expect(runtime.getPhysicsSync()!.getBackend().getBodyTransform("body:crate")!.position.y).toBeCloseTo(98, 1);
  });

  it("still holds no body: one inside falls as in the open, touches nothing and hears nothing", async () => {
    const reference = await play(host, placement);
    const inside = reference.at(30, 50), open = { x: inside.x + 5000, y: inside.y };
    const ball = { kind: "circle", radius: 2 };
    const { frames, events, runtime } = await play(host, placement, [body("in", [inside.x, inside.y], ball), body("out", [open.x, open.y], ball)]);
    frames(10);
    const fallen = ["in", "out"].map((id, index) => runtime.getPhysicsSync()!.getBackend().getBodyTransform(`body:${id}`)!.position.y - [inside, open][index]!.y);
    expect(fallen[1]).toBeLessThan(-5);
    expect(fallen[0]).toBeCloseTo(fallen[1]!, 2);
    expect(events()).toEqual([]);
  });

  it("gives Movement no ground inside, and draws no Spring Arm in", async () => {
    const reference = await play(host, placement);
    const { x, y } = reference.at(30, 50);
    const hero = body("hero", [x, y], { kind: "circle", radius: 2 }, { lockRotation: true });
    hero.components.push(
      { id: "movement", classId: "MovementComponent", properties: {} },
      { id: "arm", classId: "SpringArmComponent", properties: { armLength: 400, cameraProbe: true } },
    );
    const { frames, actor } = await play(host, placement, [hero]);
    frames(3);
    const component = (id: string) => actor("hero").components.find((entry) => entry.guid === id || entry.classId === id)!;
    expect(component("MovementComponent").getVariable("isGrounded")).toBe(false);
    expect(springArmSocketOffset(component("SpringArmComponent"))).toEqual([0, 0, -400]);
  });
});

it("is under the cursor and a finger in a Scene Layer with physics", async () => {
  const calls: ((ctx: ScriptContext) => void)[] = [];
  hooks.__solidTiles = { run: (ctx) => { for (const call of calls.splice(0)) call(ctx); }, event: () => {} };
  const layer = createDefaultSceneLayer();
  const { runtime, frame } = await inPage({
    type: "load", sceneAssetGuid: "scene", physicsWorld: "2d", scene: { ...createDefaultScene(), actors: [] },
    sceneLayers: [{ guid: "hud", layer: { ...layer, settings: { ...layer.settings, physicsEnabled: true },
      actors: [createActor("map", "map", { classId: "Lab", components: [{ id: "tiles", classId: "TilemapComponent", properties: { assetGuid: "block" } }] })] } }],
  }, [
    { type: "loadTilemaps", tilemaps: [{ guid: "block", document: blockMap() }], tilesets: [{ guid: "tiles", document: tileset }], pixelsPerUnit: 1 },
    { type: "loadScripts", scripts: [{ assetGuid: "lab-class", classId: "Lab", parentClassId: "SceneLayerActor", anchors: [], entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
      source: "export function onTick(ctx) { globalThis.__solidTiles.run(ctx); }" }] },
    { type: "play" },
  ]);
  await vi.waitFor(() => { frame(); expect(runtime.getWorld().currentScene).toBeTruthy(); });
  await runtime.loadPhysics();
  const hud = runtime.createSceneLayer("hud", 0)!;
  runtime.applySceneLayerResize(1600, 900, 1600, 900);
  const map = await vi.waitFor(() => { frame(); const found = runtime.getWorld().findActor(`${hud.guid}:map`); expect(found).toBeTruthy(); return found!; });
  frame();
  const { x, y } = map.transform.position;
  const pointAt = (px: number, py: number) => {
    const screen = { x: 800 + x + px, y: 450 - y - py };
    runtime.pushInput([
      { kind: "pointer", tick: 0, pointerId: 1, phase: "move", ...screen, button: -1 },
      { kind: "pointer", tick: 0, pointerId: 7, phase: "down", ...screen, button: 0, pointerType: "touch" },
    ]);
    let found: (string | null)[] = [];
    calls.push((ctx) => { found = [ctx.projectCursorToScene(), ctx.projectTouchToScene(ctx.getTouches!()[0]!.Finger)].map(({ actor }) => actor?.guid.split(":").at(-1) ?? null); });
    frame();
    runtime.pushInput([{ kind: "pointer", tick: 0, pointerId: 7, phase: "up", ...screen, button: 0, pointerType: "touch" }]);
    frame();
    return found;
  };
  expect(pointAt(24, 24)).toEqual(["map", "map"]);
  expect(pointAt(72, 72)).toEqual([null, null]);
});
