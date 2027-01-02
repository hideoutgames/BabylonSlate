import { describe, expect, it, vi } from "vitest";
import { cookComplexCollisionMesh, createDefaultTilemapPayload, encodeGlbJsonBin, normalizeTilesetPayload, setTile, type TilemapPayload } from "@haptic/assets";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultSceneSettings, UNITS_PER_METRE, type CollisionTriangleMesh, type SerializedActor, type SerializedScene } from "@haptic/core";
import { navMeshDebugPrimitives, type NavigationBackend } from "@haptic/navigation";
import { DYNAMIC_NAVMESH, DynamicNavMesh } from "@haptic/navigation/dynamic";
import { createInProcessRuntime } from "./driver";
import type { NavigationGround } from "./navigation-ground";
import type { RuntimeNavigation } from "./runtime-navigation";

/** Worlds measure in centimetres; lengths below are written in metres and scaled. */
const M = UNITS_PER_METRE;
/** A tile's side at the default Cell Size. */
const TILE = 640;
/** Where tile 0 starts at the default Cell Size. */
const START = DYNAMIC_NAVMESH.firstCell * 20;
type Vec = [number, number, number];
/** What waits for a move has run. */
const settled = () => new Promise((resolve) => { setTimeout(resolve); });

const place = (position: Vec, scale: Vec = [1, 1, 1], rotation: [number, number, number, number] = [0, 0, 0, 1]) => ({ position, rotation, scale });
const navMesh = (properties: Record<string, unknown> = {}) =>
  createActor("navmesh", "navmesh", { components: [{ id: "navmesh-c", classId: "NavMeshComponent", properties: { type: "dynamic", ...properties } }] });
const shape = (id: string, meshKind: string, transform: SerializedActor["transform"], properties: Record<string, unknown> = {}, extra: SerializedActor["components"] = []) =>
  createActor(id, id, { transform, components: [{ id: `${id}-mesh`, classId: "MeshComponent", properties: { meshKind, ...properties } }, ...extra] });
/** A Ground shape is 10 m wide at scale 1. */
const floor = (id: string, x: number, z: number, wide: number, deep: number) => shape(id, "ground", place([x, 0, z], [wide / (10 * M), 1, deep / (10 * M)]));
const agent = (id: string, position: Vec) =>
  createActor(id, id, { transform: place(position), components: [{ id: `${id}-nav`, classId: "NavAgentComponent", properties: { radius: 40, height: 200, maxSpeed: 350 } }] });

/** What the page knows of Models: triangles, or null for none it can read. One that is left out is never answered. */
type Models = Record<string, CollisionTriangleMesh | null>;

async function play(actors: SerializedActor[], physicsWorld: "2d" | "3d" = "3d", { models = {}, scenes, content }: { models?: Models; scenes?: Record<string, SerializedScene>; content?: Partial<Parameters<typeof createInProcessRuntime>[0]> } = {}) {
  const commands: CommandMessage[] = [], asked: string[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, ...content, sceneLibrary: scenes, onCommand: (command) => {
      commands.push(command);
      if (command.type !== "requestModelTriangles") return;
      asked.push(command.assetGuid);
      const mesh = models[command.assetGuid];
      if (mesh !== undefined) queueMicrotask(() => { runtime.receiveModelTriangles(command.assetGuid, mesh && { positions: mesh.positions.slice(), indices: mesh.indices.slice() }); });
    },
    playScene: { name: "Level", viewportMode: physicsWorld, settings: { ...createDefaultSceneSettings(physicsWorld), physicsWorld }, folders: [], actors },
  });
  const navigation = (runtime as unknown as { navigation: RuntimeNavigation }).navigation;
  runtime.start();
  await runtime.realizePlayWorld();
  const ground = () => (navigation as unknown as { ground: NavigationGround | null }).ground!;
  return {
    runtime, navigation, ground, asked,
    /** Whether an agent can stand at a place on the floor at `y`, and not on top of something there. */
    open: (x: number, z: number, y = 0) => {
      const point = navigation.closestNavigablePoint({ x, y, z });
      return point !== null && Math.hypot(point.x - x, point.z - z) < 1 && Math.abs(point.y - y) < 50;
    },
    /** Builds what waits after `count` ticks, and says how many tiles that took. */
    built: (count: number) => { const before = ground().mesh.built; for (let n = 0; n < count; n++) runtime.tick(); while (ground().mesh.waiting > 0) runtime.tick(); return ground().mesh.built - before; },
    actor: (id: string) => runtime.getWorld().findActor(id)!,
    at: (id: string) => runtime.getWorld().findActor(id)!.transform.position,
    tick: (count: number) => { for (let n = 0; n < count; n++) runtime.tick(); },
    /** Ticks until every tile is built, and how many that took. */
    settle: () => { let ticks = 0; for (; ground().mesh.waiting > 0 && ticks < 5000; ticks++) runtime.tick(); return ticks; },
    messages: () => commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : []),
    warnings: () => commands.flatMap((command) => command.type === "diagnostic" ? [command.code] : []),
  };
}

/** A Box 3 m wide, or another component, that is spawned in Play. */
const spawn = (game: Awaited<ReturnType<typeof play>>, id: string, position: Vec, classId = "MeshComponent", variables: Record<string, unknown> = { meshKind: "box" }) => {
  const world = game.runtime.getWorld();
  const actor = world.createActor({ classId: "Actor", guid: id, transform: { position: { x: position[0], y: position[1], z: position[2] }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 2, y: 1, z: 2 } } });
  actor.attachComponent(world.createComponent({ classId, guid: `${id}-c`, variables }));
  world.spawnActorNow(actor);
  return actor;
};

describe("a Scene whose NavMesh is Dynamic", () => {
  it("starts with the ground around its agents, then builds one tile a tick and nothing once all are there", async () => {
    // Tiles -5 to 4 in both directions, and the agent in tile 3, 3.
    const game = await play([navMesh(), floor("floor", START, START, 10 * TILE - 250, 10 * TILE - 250), agent("walker", [START + 3.5 * TILE, 0, START + 3.5 * TILE])]);
    const { mesh } = game.ground();
    expect([mesh.built, mesh.waiting]).toEqual([9, 91]);
    game.tick(1);
    expect([mesh.built, mesh.waiting]).toEqual([10, 90]);
    expect(game.settle()).toBe(90);
    const gathered = vi.spyOn(mesh.demand, "clear"), built = vi.spyOn(mesh, "build");
    game.tick(20);
    expect([mesh.built, gathered.mock.calls.length, built.mock.calls.length]).toEqual([100, 0, 0]);
    game.runtime.stop();
  });

  it("has first use over before the Scene is shown, and never again", async () => {
    const warmed = vi.spyOn(DynamicNavMesh.prototype, "warmUp");
    const game = await play([navMesh(), floor("floor", 0, 0, 20 * M, 20 * M)]);
    expect(warmed).toHaveBeenCalledTimes(1);
    expect(warmed.mock.results[0]!.value.next().done).toBe(true);
    game.settle();
    expect(warmed).toHaveBeenCalledTimes(1);
    warmed.mockRestore();
    game.runtime.stop();
  });

  it("starts with the ground around the player too, and goes on with what is nearest to them", async () => {
    const game = await play([navMesh(), floor("floor", START, START, 20 * TILE - 250, TILE - 250),
      createActor("hero", "hero", { transform: place([START + 5.5 * TILE, 100, START + 10]), components: [{ id: "eyes", classId: "CameraComponent", properties: { attemptPossessViewTarget: true } }] })]);
    const { mesh } = game.ground(), known = () => [...Array(20).keys()].map((tile) => mesh.unknownNear(START + (tile - 9.5) * TILE, START, 0) ? "." : "#").join("");
    // The floor is two tiles deep, one on each side of a seam.
    expect([mesh.built, known()]).toEqual([6, "..............###..."]);
    game.tick(4);
    expect(known()).toBe(".............#####..");
    game.actor("hero").transform.position = { x: START - 9.5 * TILE, y: 100, z: START + 10 };
    game.tick(2);
    expect(known()).toBe("#............#####..");
    game.runtime.stop();
  });

  it("takes what the editor's bake takes: shapes and Colliders that count, and no moving actor", async () => {
    const collider = (affectsNavigation: string) => ({ id: "box", classId: "ColliderComponent", properties: { affectsNavigation, shape: { kind: "box", halfExtents: { x: 100, y: 100, z: 100 } } } });
    const game = await play([
      navMesh(), floor("floor", 0, 0, 40 * M, 40 * M),
      // A Box is 1.5 m wide.
      shape("crate", "box", place([500, 75, 0], [2, 1, 2])),
      shape("rug", "box", place([-500, 75, 0], [2, 1, 2]), { affectsNavigation: "never" }),
      shape("cart", "box", place([0, 75, 500], [2, 1, 2]), {}, [{ id: "body", classId: "RigidBodyComponent", properties: { motionType: "kinematic" } }]),
      createActor("gate", "gate", { transform: place([0, 100, -500]), components: [collider("always")] }),
      createActor("plain", "plain", { transform: place([1000, 100, 1000]), components: [collider("auto")] }),
    ]);
    game.settle();
    const open = (x: number, z: number) => {
      const point = game.navigation.closestNavigablePoint({ x, y: 0, z })!;
      // Not on top of it either.
      return Math.hypot(point.x - x, point.z - z) < 1 && point.y < 50;
    };
    expect({ crate: open(500, 0), rug: open(-500, 0), cart: open(0, 500), gate: open(0, -500), plain: open(1000, 1000) })
      .toEqual({ crate: false, rug: true, cart: true, gate: false, plain: true });
    game.runtime.stop();
  });

  it.each([
    ["a Box's top", "box", place([0, 0, 0], [8, 1, 8]), 75],
    ["a mirrored Box's top", "box", place([0, 0, 0], [-8, 1, 8]), 75],
    ["a Cylinder's top", "cylinder", place([0, 0, 0], [12, 1, 12]), 75],
    ["a wide Sphere's crown", "sphere", place([0, 0, 0], [20, 1, 20]), 75],
    // A Plane faces -Z; a quarter turn about X lays it on its back.
    ["a Plane that faces up", "plane", place([0, 0, 0], [8, 8, 1], [Math.SQRT1_2, 0, 0, Math.SQRT1_2]), 0],
    ["a Plane that faces down", "plane", place([0, 0, 0], [8, 8, 1], [-Math.SQRT1_2, 0, 0, Math.SQRT1_2]), null],
  ] as const)("has %s for ground", async (_name, kind, transform, height) => {
    const game = await play([navMesh(), shape("shape", kind, transform as SerializedActor["transform"])]);
    game.settle();
    const ground = game.navigation.closestNavigablePoint({ x: 0, y: 100, z: 0 });
    if (height === null) expect(ground).toBeNull();
    else expect(Math.abs(ground!.y - height)).toBeLessThan(25);
    game.runtime.stop();
  });

  it("lets agents walk over a Landscape, whether physics collides with it or not", async () => {
    for (const collisionsEnabled of [true, false]) {
      const game = await play([
        navMesh(), agent("walker", [-2000, 0, 0]),
        createActor("land", "land", { transform: place([0, 50, 0]), components: [{ id: "terrain", classId: "LandscapeComponent", properties: { width: 6400, depth: 6400, subdivisions: 64, data: null, materialGuid: null, collisionsEnabled } }] }),
      ]);
      expect(game.navigation.setAgentTarget("walker", { x: -500, y: 50, z: 0 })).toBe(true);
      game.tick(400);
      expect(game.at("walker").x).toBeGreaterThan(-580);
      expect(Math.abs(game.at("walker").y - 50)).toBeLessThan(25);
      expect(game.warnings()).toEqual([]);
      game.runtime.stop();
    }
  });

  it("walks an agent along round coordinates, past every place where four tiles meet", async () => {
    const game = await play([navMesh(), floor("floor", 3000, 0, 80 * M, 20 * M), floor("more", 3000, 500, 60 * M, 20 * M), agent("walker", [0, 0, 0])]);
    game.settle();
    for (const x of [6000, 0]) {
      game.navigation.setAgentTarget("walker", { x, y: 0, z: 0 });
      game.tick(1150);
      expect(Math.abs(game.at("walker").x - x)).toBeLessThan(80);
    }
    game.runtime.stop();
  });

  it("pays a tile of many triangles off before it builds the next one, so that no second costs more than another", async () => {
    const game = await play([navMesh(), floor("floor", 0, 0, 200 * M, 200 * M), agent("walker", [0, 0, 0])]);
    const { mesh } = game.ground(), { builder } = mesh as unknown as { builder: { build(input: { triangleCount: number }, ...rest: unknown[]): unknown } }, build = builder.build.bind(builder);
    const { costPerStep, tileCost } = DYNAMIC_NAVMESH, second = () => { const { built, cost } = mesh; game.tick(60); return { tiles: mesh.built - built, cost: mesh.cost - cost }; };
    expect(second().tiles).toBe(60);
    // Every tile now takes in as many as one in a room of dense Models does.
    builder.build = (input, ...rest) => { mesh.cost += 46_000 - input.triangleCount; return build(input, ...rest); };
    for (let n = 0; n < 3; n++) expect(second().cost).toBeLessThanOrEqual(60 * costPerStep + tileCost + 46_000);
    expect(second().tiles).toBe(6);
    game.runtime.stop();
  });

  it("is ready, and has its agents where they are, at the same game time at 30, 60, 90 and 120 frames a second", async () => {
    /** Notes every 20 steps of game time what there is, from a spawned floor and a walk over it on. */
    const run = async (frames: number) => {
      const game = await play([navMesh(), floor("floor", 0, 0, 40 * M, 40 * M), agent("walker", [-1500, 0, 0])]);
      const { mesh } = game.ground(), notes: { built: number; x: number }[] = [], started = mesh.built;
      let ready = 0, moved = 0, before = Infinity;
      const second = (from: number, to: number) => { for (let frame = from * frames; frame < to * frames; frame++) { game.runtime.frame(1 / frames); note((frame + 1) / frames * 60); } };
      const note = (step: number) => {
        if (!ready && !mesh.building) ready = step;
        if (moved < 0 && mesh.built > before) moved = step;
        if (Math.abs(step / 20 - Math.round(step / 20)) < 1e-6) notes.push({ built: mesh.built - started, x: game.at("walker").x });
      };
      game.navigation.setAgentTarget("walker", { x: 1700, y: 0, z: 0 });
      second(0, 3);
      before = mesh.built;
      moved = -1;
      // A crate comes and another is pushed: what rests counts after the same time.
      spawn(game, "crate", [0, 75, 900], "MeshComponent", { meshKind: "box" });
      second(3, 4);
      game.actor("crate").transform.position = { x: 0, y: 75, z: 1300 };
      second(4, 12);
      game.runtime.stop();
      return { ready, moved, notes, end: mesh.built - started };
    };
    const sixty = await run(60);
    expect(sixty.ready).toBeGreaterThan(30);
    for (const frames of [30, 90, 120]) {
      const other = await run(frames), step = Math.max(1, 60 / frames), apart = (pick: (note: { built: number; x: number }) => number) => Math.max(...sixty.notes.map((note, index) => Math.abs(pick(note) - pick(other.notes[index]!))));
      expect([Math.abs(other.ready - sixty.ready) <= step, Math.abs(other.moved - sixty.moved) <= step + 1, other.end === sixty.end], `${frames}: ${other.ready} ${sixty.ready} ${other.moved} ${sixty.moved} ${other.end} ${sixty.end}`).toEqual([true, true, true]);
      // A longer frame speeds the agent up in longer steps, which leaves it ahead by less than a frame's walk at 30 until it arrives.
      expect([apart(({ built }) => built) <= 2, apart(({ x }) => x) < 350 / 30], `${frames}: ${apart(({ built }) => built)} tiles, ${apart(({ x }) => x)} units`).toEqual([true, true]);
    }
  }, 60_000);

  it("gives a walk the same time to find ground at 30 frames a second as at 120", async () => {
    const ended = async (frames: number) => {
      const game = await play([navMesh(), floor("floor", 0, 0, 1000, 1000), agent("walker", [0, 0, 0])]);
      // Nobody ever answers for its Model.
      spawn(game, "late", [0, 0, 0], "MeshComponent", { assetGuid: "silent" });
      game.runtime.frame(1 / frames);
      game.navigation.setAgentTarget("walker", { x: 9000, y: 0, z: 0 });
      let frame = 0;
      while (game.warnings().length === 0 && frame < 40 * frames) { game.runtime.frame(1 / frames); frame++; }
      game.runtime.stop();
      return frame / frames;
    };
    for (const frames of [30, 60, 120]) expect(Math.abs(await ended(frames) - DYNAMIC_NAVMESH.patienceSteps / 60)).toBeLessThan(0.3);
  }, 60_000);

  it("sets out soon for a far place in a level larger than the mesh, where nothing else is built", async () => {
    const game = await play([navMesh({ cellSize: 40 }), floor("plain", 0, 0, 200_000, 200_000), agent("walker", [0, 0, 0])]);
    const { mesh } = game.ground();
    while (mesh.building) mesh.build(200);
    game.tick(5);
    game.navigation.setAgentTarget("walker", { x: 90_000, y: 0, z: 0 });
    game.tick(40);
    expect(game.at("walker").x).toBeGreaterThan(10);
    game.runtime.stop();
  }, 60_000);

  it("has a walk wait for ground that is not built yet, builds that first, and sets out", async () => {
    const game = await play([navMesh(), floor("floor", 0, 0, 60 * M, 60 * M), agent("walker", [-2500, 0, -2500])]);
    const { mesh } = game.ground();
    expect(mesh.waiting).toBeGreaterThan(70);
    expect(game.navigation.setAgentTarget("walker", { x: 2500, y: 0, z: -2500 })).toBe(true);
    game.tick(1);
    expect(game.at("walker").x).toBeCloseTo(-2500, 0);
    // The nine tiles around the destination, then the six between, before any other.
    game.tick(20);
    expect(mesh.waiting).toBeGreaterThan(50);
    const from = game.at("walker").x;
    game.tick(60);
    expect(game.at("walker").x).toBeGreaterThan(from + 100);
    game.tick(1000);
    expect(game.at("walker").x).toBeGreaterThan(2400);
    expect(game.warnings()).toEqual([]);
    game.runtime.stop();
  });

  it("fails a tracked move at once where there is no ground, and after its wait where none turns out to be", async () => {
    // A Plane that faces down is nothing to walk on, which only its tiles tell.
    const game = await play([navMesh(), floor("floor", 0, 0, 1000, 1000), shape("ceiling", "plane", place([6000, 0, 0], [5, 5, 1], [-Math.SQRT1_2, 0, 0, Math.SQRT1_2])), agent("walker", [0, 0, 0])]);
    const ends: string[] = [];
    const send = (x: number) => {
      const handle = game.navigation.beginMove("walker", { x, y: 0, z: 0 }, true);
      void Promise.resolve(game.navigation.waitMove(handle)).then((result) => { ends.push(result); });
    };
    send(20_000);
    game.tick(3);
    await settled();
    expect([ends, game.warnings()]).toEqual([["Failed"], ["nav.destination_off_navmesh"]]);
    send(6000);
    game.settle();
    game.tick(3);
    await settled();
    expect(ends).toEqual(["Failed", "Failed"]);
    game.runtime.stop();
  });

  it("ends a move that waits for a tile that fails, with a message, and goes on ticking", async () => {
    const game = await play([navMesh(), floor("floor", 0, 0, 1000, 1000), floor("far", 9000, 0, 300, 300), agent("walker", [0, 0, 0])]);
    const { mesh } = game.ground(), ends: string[] = [];
    void Promise.resolve(game.navigation.waitMove(game.navigation.beginMove("walker", { x: 9000, y: 0, z: 0 }, true))).then((result) => { ends.push(result); });
    const builder = (mesh as unknown as { builder: { build(): unknown } }).builder;
    const build = vi.spyOn(builder, "build").mockImplementation(() => { throw new Error("no memory"); });
    game.settle();
    game.tick(3);
    build.mockRestore();
    await settled();
    expect(mesh.waiting).toBe(0);
    expect(ends).toEqual(["Failed"]);
    expect(game.warnings().sort()).toEqual(["nav.destination_off_navmesh", "nav.tile_failed"]);
    // The floor there is in tiles 13 and 14 along X.
    expect(game.messages().find((message) => message.startsWith("The Dynamic"))).toMatch(/^The Dynamic NavMesh could not be built near X, Z (8866|9506), (-94|546), so agents have no ground there\. no memory$/);
    // The next move on the ground that is there works.
    expect(game.navigation.setAgentTarget("walker", { x: 300, y: 0, z: 0 })).toBe(true);
    game.tick(200);
    expect(game.at("walker").x).toBeGreaterThan(220);
    game.runtime.stop();
  });

  it("looks for the routes of a hundred agents that are sent anew each tick in turns, while it builds as well", async () => {
    const agents = Array.from({ length: 100 }, (_, n) => agent(`a${n}`, [-2800 + (n % 10) * 100, 0, -2800 + Math.floor(n / 10) * 100]));
    const game = await play([navMesh(), floor("floor", 0, 0, 200 * M, 200 * M), ...agents]);
    const nav = (game.navigation as unknown as { nav: NavigationBackend }).nav, routes = vi.spyOn(nav, "findPath");
    const send = (tick: number) => { for (const { id } of agents) game.navigation.setAgentTarget(id, { x: -2000 + tick, y: 0, z: -2000 }); };
    const ticks = 90;
    for (let tick = 0; tick < ticks; tick++) { send(tick); game.tick(1); }
    expect(game.ground().mesh.building).toBe(true);
    // Each once as it sets out, then every 30 ticks.
    expect(routes.mock.calls.length).toBeLessThanOrEqual(100 + 100 * ticks / 30);
    expect(routes.mock.calls.length).toBeGreaterThan(200);
    // One that is sent to the same place again is no exception.
    routes.mockClear();
    for (let tick = 0; tick < 30; tick++) { send(0); game.tick(1); }
    expect(routes.mock.calls.length).toBeLessThanOrEqual(200);
    game.runtime.stop();
  }, 30_000);

  it("sends Play's Show Navmesh the same ground at the same game time at 30, 60 and 120 frames a second", async () => {
    const shown = async (frames: number) => {
      const sent: number[] = [];
      let time = 0;
      const runtime = createInProcessRuntime({ seed: 1, onCommand: (command) => { if (command.type === "setShowNav" && command.navmesh) sent.push(Math.round(time * 10) / 10); }, playSceneGuid: "level",
        playScene: { name: "Level", viewportMode: "3d", settings: createDefaultSceneSettings("3d"), folders: [], actors: [navMesh(), floor("floor", 0, 0, 200 * M, 200 * M)] } });
      runtime.start();
      await runtime.realizePlayWorld();
      runtime.executeConsoleCommand("shownav");
      for (let frame = 1; frame <= 3.5 * frames; frame++) { time = frame / frames; runtime.frame(1 / frames); }
      runtime.stop();
      return sent;
    };
    for (const frames of [30, 60, 120]) expect(await shown(frames), `${frames}`).toEqual([0, 1, 2, 3]);
  }, 30_000);

  it("draws the ground there is in Play's Show Navmesh, not a stored bake, and again when more was built", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, onCommand: (command) => { commands.push(command); }, playSceneGuid: "level", sceneNavmeshBytes: { level: new Uint8Array(9) },
      playScene: { name: "Level", viewportMode: "3d", settings: createDefaultSceneSettings("3d"), folders: [], actors: [navMesh(), floor("floor", 0, 0, 1000, 1000)] } });
    runtime.start();
    await runtime.realizePlayWorld();
    runtime.executeConsoleCommand("shownav");
    for (let tick = 0; tick < 200; tick++) runtime.tick();
    const shown = commands.flatMap((command) => command.type === "setShowNav" && command.navmesh ? [command.navmesh] : []);
    const triangles = shown.map((bytes) => navMeshDebugPrimitives(bytes).reduce((count, { type, vertices }) => count + (type === "tris" ? vertices.length / 3 : 0), 0));
    // Once as it was asked for and once as more was there; nothing changed after that.
    expect(shown).toHaveLength(2);
    expect(triangles[1]).toBeGreaterThan(triangles[0]!);
    runtime.stop();
  });

  it("says soon that no way leads off an island, however large the level is", async () => {
    const game = await play([navMesh(), floor("here", 0, 0, 1000, 1000), floor("there", 2000, 0, 1000, 1000), floor("far", 0, 30_000, 40_000, 40_000), agent("walker", [0, 0, 0])]);
    game.navigation.setAgentTarget("walker", { x: 2000, y: 0, z: 0 });
    game.tick(300);
    expect(game.warnings()).toEqual(["nav.unreachable"]);
    expect(game.ground().mesh.settled).toBe(false);
    game.runtime.stop();
  });

  it("walks over a bridge 80 m beside the straight way in a level that is still being built, and never says there is none", async () => {
    const game = await play([navMesh(), floor("near", 0, -500, 20_000, 1000), floor("over", 0, 1500, 20_000, 1000), floor("bridge", 8000, 500, 300, 1200),
      ...[0, 1, 2].map((n) => floor(`far${n}`, (n - 1) * 19_000, 60_000, 18_500, 18_500)), agent("walker", [0, 0, -500]),
      // The player is elsewhere: the 2,500 tiles around them are nearer than the bridge's.
      createActor("hero", "hero", { transform: place([0, 100, 60_000]), components: [{ id: "eyes", classId: "CameraComponent", properties: { attemptPossessViewTarget: true } }] })]);
    const ends: string[] = [];
    void Promise.resolve(game.navigation.waitMove(game.navigation.beginMove("walker", { x: 0, y: 0, z: 1500 }, true))).then((result) => { ends.push(result); });
    for (let tick = 0; tick < 4200 && ends.length === 0; tick += 100) { game.tick(100); await settled(); }
    expect([ends, game.warnings()]).toEqual([["Success"], []]);
    game.runtime.stop();
  }, 30_000);

  it("keeps the way of an agent far from the player in a level larger than the mesh, and comes to rest", async () => {
    const game = await play([navMesh({ cellSize: 40 }), floor("plain", 0, 0, 200_000, 200_000), agent("walker", [90_000, 0, 0]),
      // A wall 90 m long across its way, which then leads round it.
      shape("wall", "box", place([91_200, 75, 0], [1, 1, 60])),
      createActor("hero", "hero", { transform: place([0, 100, 0]), components: [{ id: "eyes", classId: "CameraComponent", properties: { attemptPossessViewTarget: true } }] })]);
    const { mesh } = game.ground();
    while (mesh.building) mesh.build(200);
    expect(game.warnings()).toEqual(["nav.too_many_tiles"]);
    game.navigation.setAgentTarget("walker", { x: 92_500, y: 0, z: 0 });
    game.tick(3200);
    expect(game.at("walker").x).toBeGreaterThan(92_400);
    const before = mesh.built;
    game.tick(200);
    expect(mesh.built - before).toBeLessThan(5);
    expect(game.warnings()).toEqual(["nav.too_many_tiles"]);
    game.runtime.stop();
  }, 60_000);

  it("ends a walk whose ground never comes after its patience, with the message", async () => {
    // Nobody ever answers for this Model, so the level is never known in full.
    const game = await play([navMesh(), floor("floor", 0, 0, 1000, 1000), agent("walker", [0, 0, 0])]);
    const world = game.runtime.getWorld(), actor = world.createActor({ classId: "Actor", guid: "late" }), ends: string[] = [];
    actor.attachComponent(world.createComponent({ classId: "MeshComponent", guid: "late-mesh", variables: { assetGuid: "silent" } }));
    world.spawnActorNow(actor);
    game.tick(1);
    void Promise.resolve(game.navigation.waitMove(game.navigation.beginMove("walker", { x: 9000, y: 0, z: 0 }, true))).then((result) => { ends.push(result); });
    game.tick(DYNAMIC_NAVMESH.patienceSteps - 10);
    await settled();
    expect(ends).toEqual([]);
    game.tick(20);
    await settled();
    expect([ends, game.warnings()]).toEqual([["Failed"], ["nav.destination_off_navmesh"]]);
    game.runtime.stop();
  });

  it("takes in an agent that is spawned where nothing is built yet, with its first move", async () => {
    const game = await play([navMesh(), floor("floor", 0, 0, 60 * M, 60 * M), agent("walker", [-2500, 0, -2500])]);
    const world = game.runtime.getWorld();
    const late = world.createActor({ classId: "Actor", guid: "late", transform: { position: { x: 2000, y: 0, z: 2000 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } } });
    late.attachComponent(world.createComponent({ classId: "NavAgentComponent", guid: "late-nav", variables: {} }));
    world.spawnActorNow(late);
    expect(game.navigation.setAgentTarget("late", { x: 2000, y: 0, z: 1000 })).toBe(true);
    game.tick(400);
    expect(game.at("late").z).toBeLessThan(1080);
    expect(game.warnings()).toEqual([]);
    game.runtime.stop();
  });

  it("keeps a Behaviour Tree's Move to running while it waits, until it arrives", async () => {
    const game = await play([navMesh(), floor("floor", 0, 0, 60 * M, 60 * M), agent("walker", [-2500, 0, -2500])]);
    const memory: Record<string, unknown> = {}, results = new Set<string>();
    let ticks = 0;
    for (let result = "running"; result === "running" && ticks < 1500; ticks++) {
      result = game.navigation.tickMoveTo(game.actor("walker"), {}, memory, { x: 0, y: 0, z: 2500 });
      results.add(result);
      game.tick(1);
    }
    expect([...results]).toEqual(["running", "success"]);
    expect(Math.hypot(game.at("walker").x, game.at("walker").z - 2500)).toBeLessThan(100);
    game.runtime.stop();
  });

  it("walks an agent on while the tile under it is built again, and around what came", async () => {
    const game = await play([navMesh(), floor("floor", 0, 0, 40 * M, 1000), shape("crate", "box", place([300, 5000, 0], [2, 2, 2])), agent("walker", [-1500, 0, 0])]);
    game.settle();
    const ground = game.ground(), before = ground.mesh.built;
    game.navigation.setAgentTarget("walker", { x: 1500, y: 0, z: 0 });
    game.tick(60);
    const x = game.at("walker").x;
    game.actor("crate").transform.position = { x: 300, y: 100, z: 0 };
    ground.refresh(game.actor("crate"));
    const touched = ground.mesh.waiting;
    expect(touched).toBeLessThanOrEqual(6);
    let near = Infinity;
    for (let tick = 0; tick < 900; tick++) {
      // The floor under it again and again, as a level that keeps changing would.
      if (tick % 15 === 0) {
        game.actor("floor").transform.position = { x: 0, y: tick % 30 === 0 ? 1 : 0, z: 0 };
        ground.refresh(game.actor("floor"));
      }
      game.tick(1);
      const { x: ax, z: az } = game.at("walker");
      near = Math.min(near, Math.max(Math.abs(ax - 300), Math.abs(az)));
      if (tick === 60) expect(ax).toBeGreaterThan(x + 200);
    }
    expect(ground.mesh.built).toBeGreaterThan(before + touched);
    expect(game.at("walker").x).toBeGreaterThan(1400);
    // The crate reaches 1.5 m to each side.
    expect(near).toBeGreaterThan(150);
    expect(game.warnings()).toEqual([]);
    game.runtime.stop();
  });

  it("is a floor with walls on the 2D plane", async () => {
    const wall = createActor("wall", "wall", { transform: place([0, 0, 0]), components: [{ id: "c", classId: "ColliderComponent", properties: { shape: { kind: "box2d", halfExtents: { x: 50, y: 400 } } } }] });
    const game = await play([navMesh({ plane: "xy" }), wall, agent("walker", [-400, 0, 5])], "2d");
    game.navigation.setAgentTarget("walker", { x: 400, y: 0, z: 0 });
    game.settle();
    const path = game.navigation.findPath({ x: -400, y: 0, z: 0 }, { x: 400, y: 0, z: 0 });
    expect(Math.max(...path.map((point) => Math.abs(point.y)))).toBeGreaterThan(400);
    game.tick(900);
    expect([Math.round(game.at("walker").x / 100), game.at("walker").z]).toEqual([4, 5]);
    game.runtime.stop();
  });

  it("is closed by a Change Scene, and opened anew by the way back", async () => {
    const level = (name: string, actors: SerializedActor[]) => ({ name, viewportMode: "3d" as const, settings: createDefaultSceneSettings("3d"), folders: [], actors });
    const actors = [navMesh(), floor("floor", 0, 0, 1000, 1000), agent("walker", [0, 0, 0])];
    const one = level("One", actors), two = level("Two", [agent("walker", [0, 0, 0])]), commands: CommandMessage[] = [];
    // A bake from before the Type changed is of no use, not even to complain about.
    const runtime = createInProcessRuntime({ seed: 1, onCommand: (command) => { commands.push(command); }, playSceneGuid: "one", playScene: one,
      sceneLibrary: { one, two }, sceneNavmeshBytes: { one: new Uint8Array(4) } });
    await runtime.loadNavMesh();
    runtime.start();
    await runtime.realizePlayWorld();
    const { navigation } = runtime as unknown as { navigation: RuntimeNavigation };
    expect(navigation.closestNavigablePoint({ x: 0, y: 0, z: 0 })).not.toBeNull();
    runtime.executeConsoleCommand("changescene two");
    await runtime.realizePlayWorld();
    expect([navigation.active, navigation.setAgentTarget("walker", { x: 100, y: 0, z: 0 })]).toEqual([false, false]);
    runtime.executeConsoleCommand("changescene one");
    await runtime.realizePlayWorld();
    expect(navigation.setAgentTarget("walker", { x: 300, y: 0, z: 0 })).toBe(true);
    expect(commands.flatMap((command) => command.type === "diagnostic" ? [command.code] : [])).toEqual(["nav.no_navmesh"]);
    runtime.stop();
  });
});

describe("a Dynamic NavMesh as the level changes", () => {
  const REST = DYNAMIC_NAVMESH.restSteps;
  /** 3 m wide and 1.5 m high: a taller one would have room for an agent in its hollow. */
  const box = (id: string, position: Vec, properties: Record<string, unknown> = {}) => shape(id, "box", place(position, [2, 1, 2]), properties);
  const level = () => [navMesh(), floor("floor", 0, 0, 60 * M, 60 * M)];

  it("closes the ground where an actor spawns and opens it where one is destroyed, over the tiles it touches", async () => {
    const game = await play([...level(), box("crate", [1000, 75, 1000])]);
    game.settle();
    expect([game.open(1000, 1000), game.open(-1000, -1000)]).toEqual([false, true]);
    spawn(game, "late", [-1000, 75, -1000]);
    const came = game.built(DYNAMIC_NAVMESH.arriveSteps + 2);
    expect(game.open(-1000, -1000)).toBe(false);
    game.runtime.getWorld().destroyActor("crate");
    const went = game.built(1);
    expect(game.open(1000, 1000)).toBe(true);
    for (const tiles of [came, went]) { expect(tiles).toBeGreaterThan(0); expect(tiles).toBeLessThanOrEqual(4); }
    game.runtime.stop();
  });

  it("takes an actor out of the ground once when it keeps moving, and counts it where it rests", async () => {
    const game = await play([...level(), box("door", [0, 75, 0])]);
    game.settle();
    const { mesh } = game.ground(), before = mesh.built;
    for (let step = 1; step <= 200; step++) {
      game.actor("door").transform.position = { x: step * 10, y: 75, z: 0 };
      game.tick(1);
    }
    // Where it was is open again, which took its tiles one build, and nothing since.
    expect([mesh.built - before <= 4, game.open(0, 0), game.open(2000, 0)]).toEqual([true, true, true]);
    const gone = mesh.built;
    game.tick(REST - 2);
    expect(mesh.built).toBe(gone);
    expect(game.built(6)).toBeLessThanOrEqual(8);
    expect([game.open(0, 0), game.open(2000, 0)]).toEqual([true, false]);
    // It comes to rest where it was: the same triangles, so nothing to build.
    game.actor("door").transform.position = { x: 1000, y: 75, z: 0 };
    game.tick(1);
    game.actor("door").transform.position = { x: 2000, y: 75, z: 0 };
    expect(game.built(REST + 5)).toBe(0);
    game.runtime.stop();
  });

  it("has no ground in the air for a platform that moves from the start, nor for what flies by", async () => {
    const game = await play([...level(), shape("lift", "box", place([0, 1000, 0], [4, 1, 4]))]);
    game.settle();
    for (let tick = 0; tick < 80; tick++) { game.actor("lift").transform.position = { x: tick * 10, y: 1000, z: 0 }; game.tick(1); }
    expect([game.open(0, 0, 1075), game.open(790, 0, 1075)]).toEqual([false, false]);
    game.built(REST + 5);
    expect(game.open(790, 0, 1075)).toBe(true);
    const { mesh } = game.ground(), before = mesh.built;
    for (let shot = 0; shot < 5; shot++) {
      const bullet = spawn(game, `bullet${shot}`, [1000, 75, 1000]);
      for (let tick = 0; tick < 20; tick++) { bullet.transform.position = { x: 1000 + (tick + 1) * 50, y: 75, z: 1000 }; game.tick(1); }
      game.runtime.getWorld().destroyActor(`bullet${shot}`);
    }
    expect(mesh.built).toBe(before);
    game.runtime.stop();
  });

  it("builds nothing for what turns or sways in place, and takes out what creeps away", async () => {
    const game = await play([...level(), shape("fan", "box", place([0, 75, 0], [2, 1, 2])), shape("buoy", "box", place([1000, 75, 0], [2, 1, 2])), shape("snail", "box", place([-1000, 75, 0], [2, 1, 2]))]);
    game.settle();
    const { mesh } = game.ground(), before = mesh.built;
    const turn = (ticks: number, creep: number) => { for (let tick = 0; tick < ticks; tick++) {
      game.actor("fan").transform.rotation = { x: 0, y: Math.sin(tick / 20), z: 0, w: Math.cos(tick / 20) };
      game.actor("buoy").transform.position = { x: 1000 + 8 * Math.sin(tick / 10), y: 75, z: 0 };
      if (creep) game.actor("snail").transform.position = { x: -1000 - tick * creep, y: 75, z: 0 };
      game.tick(1);
    } };
    turn(300, 0);
    expect([mesh.built - before, game.open(0, 0), game.open(1000, 0)]).toEqual([0, false, false]);
    // A tenth of a cell in the time it would have to rest: it has left its place all the same.
    turn(600, 0.07);
    expect([mesh.built - before <= 6, game.open(-1000, 0)]).toEqual([true, true]);
    game.runtime.stop();
  });

  it("looks at 16 actors a tick when a group rests, a Model of many comes late or a group is moved", async () => {
    const children = Array.from({ length: 100 }, (_, n) => ({ ...shape(`c${n}`, "box", place([(n % 10) * 200, 75, Math.floor(n / 10) * 200])), parentId: "group" }));
    const game = await play([...level(), createActor("group", "group", { transform: place([-2500, 0, -2500]) }), ...children], "3d");
    game.settle();
    const ground = game.ground(), looked = vi.spyOn(ground, "refresh");
    const most = (ticks: number) => { let count = 0, all = 0; for (let n = 0; n < ticks; n++) { looked.mockClear(); game.tick(1); count = Math.max(count, looked.mock.calls.length); all += looked.mock.calls.length; } return { most: count, all }; };
    game.actor("group").transform.position = { x: 0, y: 0, z: 0 };
    expect(most(REST + 12)).toEqual({ most: 16, all: 101 });
    for (let n = 0; n < 100; n++) spawn(game, `tree${n}`, [-2800 + (n % 10) * 100, 0, 2000 + Math.floor(n / 10) * 60], "MeshComponent", { assetGuid: "tree" });
    expect(most(20)).toEqual({ most: 16, all: 100 });
    expect(ground.gathering).toBe(true);
    game.runtime.receiveModelTriangles("tree", { positions: new Float32Array([-20, 0, -20, 20, 0, -20, 0, 90, 20]), indices: new Uint32Array([0, 1, 2]) });
    expect(looked.mock.calls.length).toBeLessThanOrEqual(16);
    expect(most(12)).toEqual({ most: 16, all: 100 });
    game.settle();
    expect(ground.gathering).toBe(false);
    game.runtime.stop();
  });

  it("counts what a loaded save moved at once", async () => {
    const game = await play([...level(), box("crate", [0, 75, 0]), box("door", [1000, 75, 1000])]);
    game.settle();
    for (const id of ["crate", "door"]) game.actor(id).transform.position = { x: -2000, y: 75, z: id === "door" ? 1000 : 0 };
    game.navigation.gameLoaded();
    game.built(3);
    expect([game.open(0, 0), game.open(-2000, 0), game.open(-2000, 1000)]).toEqual([true, false, false]);
    game.runtime.stop();
  });

  it("indexes a Collider of many triangles once, and gives its tiles the ones they need", async () => {
    // A sheet of 20,000 triangles, 20 m wide, as an imported collision mesh has them.
    const n = 100, vertices: Array<{ x: number; y: number; z: number }> = [], indices: number[] = [];
    for (let z = 0; z <= n; z++) for (let x = 0; x <= n; x++) vertices.push({ x: x * 20 - 1000, y: 0, z: z * 20 - 1000 });
    for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) { const a = z * (n + 1) + x; indices.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1); }
    const game = await play([navMesh(), createActor("land", "land", { transform: place([0, 100, 0]), components: [{ id: "land-c", classId: "ColliderComponent", properties: { affectsNavigation: "always", shape: { kind: "mesh", vertices, indices } } }] })]);
    const { builder } = game.ground().mesh as unknown as { builder: { build(input: { triangleCount: number }, ...rest: unknown[]): unknown } }, build = builder.build.bind(builder);
    let most = 0;
    builder.build = (input, ...rest) => { most = Math.max(most, input.triangleCount); return build(input, ...rest); };
    game.settle();
    expect([game.open(0, 0, 100), game.open(700, -700, 100)]).toEqual([true, true]);
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThan(4500);
    game.runtime.stop();
  });

  it("says that it is finished after a change that one tile holds as well", async () => {
    const game = await play([...level(), createActor("listener", "listener", { classId: "Listener" })]);
    await game.runtime.loadScripts([{ classId: "Listener", parentClassId: "Actor", assetGuid: "listener-script", anchors: [],
      source: `export function finished(ctx) { ctx.self.setVariable("heard", Number(ctx.self.getVariable("heard") ?? 0) + 1); }`,
      entryPoints: [{ name: "finished", event: "onNavigationGenerationFinished", isAsync: false }] }]);
    const heard = () => game.actor("listener").getVariable("heard") ?? 0;
    game.settle();
    game.tick(3);
    expect(heard()).toBe(1);
    const middle = START + TILE / 2, { mesh } = game.ground();
    for (const change of [() => { spawn(game, "late", [middle, 75, middle], "MeshComponent", { meshKind: "box" }).transform.scale = { x: 0.3, y: 1, z: 0.3 }; }, () => { game.runtime.getWorld().destroyActor("late"); }]) {
      const { built } = mesh, before = Number(heard());
      change();
      game.tick(REST + 5);
      expect([mesh.built - built, Number(heard()) - before]).toEqual([1, 1]);
    }
    game.runtime.stop();
  });

  it("says that it is finished once, whatever turns or travels, and not again before something was built", async () => {
    const wagon = { ...shape("wagon", "box", place([0, 1000, 0], [2, 1, 2])), parentId: "train" };
    const game = await play([...level(), shape("fan", "box", place([1000, 75, 0], [2, 1, 2])), createActor("train", "train"), wagon, createActor("listener", "listener", { classId: "Listener" })]);
    await game.runtime.loadScripts([{ classId: "Listener", parentClassId: "Actor", assetGuid: "listener-script", anchors: [],
      source: `export function finished(ctx) { ctx.self.setVariable("heard", Number(ctx.self.getVariable("heard") ?? 0) + 1); }`,
      entryPoints: [{ name: "finished", event: "onNavigationGenerationFinished", isAsync: false }] }]);
    const heard = () => game.actor("listener").getVariable("heard") ?? 0;
    let building = 0;
    const run = (ticks: number, travel: boolean) => { building = 0; for (let tick = 0; tick < ticks; tick++) {
      game.actor("fan").transform.rotation = { x: 0, y: Math.sin(tick / 20), z: 0, w: Math.cos(tick / 20) };
      if (travel) game.actor("train").transform.position = { x: tick * 8, y: 0, z: 0 };
      game.tick(1);
      if (game.navigation.building) building++;
    } };
    while (game.navigation.building) run(1, false);
    run(2, false);
    expect(heard()).toBe(1);
    run(300, false);
    expect([heard(), building]).toEqual([1, 0]);
    // The wagon is taken out once, which is news, and then travels on.
    run(300, true);
    expect(heard()).toBe(2);
    expect(building).toBeLessThan(15);
    // What rests where it was is none.
    game.actor("listener").transform.position = { x: 5, y: 0, z: 0 };
    game.actor("fan").components[0]!.setVariable("castShadows", false);
    game.tick(60);
    expect(heard()).toBe(3);
    game.runtime.stop();
  });

  it("carries children along with an actor that has nothing itself", async () => {
    const child = { ...box("panel", [300, 75, 0]), parentId: "pivot" };
    const game = await play([...level(), createActor("pivot", "pivot", { transform: place([0, 0, 0]) }), child]);
    game.settle();
    expect(game.open(300, 0)).toBe(false);
    game.actor("pivot").transform.position = { x: 0, y: 0, z: 2000 };
    game.built(REST + 5);
    expect([game.open(300, 0), game.open(300, 2000)]).toEqual([true, false]);
    game.runtime.stop();
  });

  it("looks again at an actor whose Affects Navigation or shape a script writes", async () => {
    const game = await play([...level(), box("crate", [0, 75, 0])]);
    game.settle();
    const mesh = game.actor("crate").components[0]!;
    mesh.setVariable("affectsNavigation", "never");
    game.built(REST + 5);
    expect(game.open(0, 0)).toBe(true);
    mesh.setVariable("affectsNavigation", "always");
    game.built(REST + 5);
    expect(game.open(0, 0)).toBe(false);
    // What no ground depends on builds nothing.
    mesh.setVariable("castShadows", false);
    expect(game.built(REST + 5)).toBe(0);
    game.runtime.stop();
  });

  it("costs nothing in a tick in which only other actors move: no actor is looked at and no tile asked for", async () => {
    const crowd = Array.from({ length: 50 }, (_, n) => createActor(`extra${n}`, `extra${n}`, { transform: place([n * 50, 0, 0]) }));
    const game = await play([...level(), ...crowd, box("crate", [0, 75, 0])]);
    game.settle();
    game.tick(REST + 5);
    const ground = game.ground(), refreshed = vi.spyOn(ground, "refresh"), updated = vi.spyOn(ground, "update"), built = vi.spyOn(ground.mesh, "build");
    for (let tick = 0; tick < 60; tick++) {
      for (const { id } of crowd) game.actor(id).transform.position = { x: tick, y: 0, z: 0 };
      game.tick(1);
    }
    expect([refreshed.mock.calls.length, updated.mock.calls.length, built.mock.calls.length]).toEqual([0, 0, 0]);
    game.runtime.stop();
  });

  it("closes the ground in a NavMesh Blocker, follows it once it rests, and prices a Cost one", async () => {
    const blocker = (id: string, position: Vec, properties: Record<string, unknown>) =>
      createActor(id, id, { transform: place(position, [4, 4, 4]), components: [{ id: `${id}-b`, classId: "NavMeshBlockerComponent", properties }] });
    const game = await play([...level(), blocker("wall", [0, 0, 0], { area: "unwalkable" }), blocker("mud", [0, 0, 2000], { area: "cost", cost: 10 })]);
    game.settle();
    expect([game.open(0, 0), game.open(0, 2000)]).toEqual([false, true]);
    const aside = game.navigation.findPath({ x: -1500, y: 0, z: 2000 }, { x: 1500, y: 0, z: 2000 });
    expect(Math.max(...aside.map((point) => Math.abs(point.z - 2000)))).toBeGreaterThan(100);
    const { mesh } = game.ground(), before = mesh.built;
    for (let tick = 0; tick < 120; tick++) {
      game.actor("wall").transform.position = { x: 1000 + tick, y: 0, z: -1000 };
      game.tick(1);
    }
    // A Blocker that moves in every tick closes nothing, and leaves no hole behind.
    expect([mesh.built - before <= 6, game.open(0, 0)]).toEqual([true, true]);
    game.built(REST + 5);
    expect([game.open(0, 0), game.open(1119, -1000)]).toEqual([true, false]);
    game.runtime.stop();
  });

  it("tells scripts whether it is being built, and everyone once when it comes to rest and again after each change", async () => {
    const game = await play([...level(), createActor("listener", "listener", { classId: "Listener" })], "3d");
    await game.runtime.loadScripts([{ classId: "Listener", parentClassId: "Actor", assetGuid: "listener-script", anchors: [],
      source: `export function finished(ctx) { ctx.self.setVariable("heard", Number(ctx.self.getVariable("heard") ?? 0) + 1); ctx.self.setVariable("building", ctx.isNavigationBeingBuilt()); }`,
      entryPoints: [{ name: "finished", event: "onNavigationGenerationFinished", isAsync: false }] }]);
    const heard = () => game.actor("listener").getVariable("heard") ?? 0;
    expect([game.navigation.building, heard()]).toEqual([true, 0]);
    game.settle();
    game.tick(40);
    expect([game.navigation.building, heard(), game.actor("listener").getVariable("building")]).toEqual([false, 1, false]);
    spawn(game, "late", [-1000, 75, -1000]);
    game.tick(DYNAMIC_NAVMESH.arriveSteps + 1);
    expect(game.navigation.building).toBe(true);
    game.tick(40);
    expect([game.navigation.building, heard()]).toEqual([false, 2]);
    game.runtime.stop();
  });

  it("takes and removes obstacles that a script adds", async () => {
    const game = await play(level());
    game.settle();
    const id = game.navigation.addObstacle("box", { x: 500, y: 0, z: 0 }, { x: 300, y: 200, z: 300 });
    expect(id).not.toBe("");
    expect(game.built(1)).toBeLessThanOrEqual(4);
    expect(game.open(500, 0)).toBe(false);
    game.navigation.removeObstacle(id);
    game.built(1);
    expect(game.open(500, 0)).toBe(true);
    expect([game.navigation.addObstacle("box", { x: 500, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }), game.warnings()]).toEqual(["", ["nav.obstacle_size"]]);
    game.runtime.stop();
  });
});

describe("the Models of a Dynamic NavMesh", () => {
  /** A table 4 m wide, 50 cm thick and with its top at 1 m, which is ground and too low to walk under. */
  const table = (): CollisionTriangleMesh => {
    const positions: number[] = [];
    for (const y of [50, 100]) positions.push(-200, y, -200, 200, y, -200, 200, y, 200, -200, y, 200);
    return { positions: new Float32Array(positions), indices: new Uint32Array([4, 7, 6, 4, 6, 5, 0, 1, 2, 0, 2, 3, 0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2, 2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0]) };
  };
  const model = (id: string, position: Vec, assetGuid = "table") => shape(id, "box", place(position), { assetGuid });

  it("asks the page for each once, has them before the Scene shows, and walks on them", async () => {
    const game = await play([navMesh(), floor("floor", 0, 0, 40 * M, 40 * M), model("a", [0, 0, 0]), model("b", [1000, 0, 0]), agent("walker", [0, 100, 0])], "3d", { models: { table: table() } });
    expect(game.asked).toEqual(["table"]);
    // Within the tiles that are built before the first tick.
    expect([game.open(0, 0), game.open(0, 0, 100)]).toEqual([false, true]);
    game.settle();
    expect(game.open(1000, 0, 100)).toBe(true);
    game.runtime.stop();
  });

  it("counts a Model as the page cooks it: what faces up in its file is ground, and what faces down is none", async () => {
    // A quad 10 m wide, counter-clockwise as glTF has it when seen from above.
    const glb = (indices: number[]) => encodeGlbJsonBin({
      asset: { version: "2.0" }, buffers: [{ byteLength: 60 }], bufferViews: [{ buffer: 0, byteLength: 48 }, { buffer: 0, byteOffset: 48, byteLength: 12 }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [-5, 0, -5], max: [5, 0, 5] }, { bufferView: 1, componentType: 5123, count: 6, type: "SCALAR" }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0,
    }, (() => { const bin = new Uint8Array(60); bin.set(new Uint8Array(new Float32Array([-5, 0, -5, -5, 0, 5, 5, 0, 5, 5, 0, -5]).buffer)); bin.set(new Uint8Array(new Uint16Array(indices).buffer), 48); return bin; })());
    const up = cookComplexCollisionMesh(glb([0, 1, 2, 0, 2, 3]))!, down = cookComplexCollisionMesh(glb([0, 2, 1, 0, 3, 2]))!;
    const size = Math.max(...up.positions), scale: Vec = [500 / size, 1, 500 / size];
    const at = (id: string, x: number, wide: Vec) => shape(id, "box", place([x, 0, 0], wide), { assetGuid: id.slice(0, -1) });
    const game = await play([navMesh(), at("up1", 0, scale), at("up2", 2000, [-scale[0], 1, scale[2]]), at("down1", 4000, scale)], "3d", { models: { up, down } });
    game.settle();
    expect([game.open(0, 0), game.open(2000, 0), game.open(4000, 0)]).toEqual([true, true, false]);
    game.runtime.stop();
  });

  it("counts an actor that sways when its Model comes late, whatever else it is looked at for", async () => {
    const game = await play([navMesh(), floor("floor", 0, 0, 40 * M, 40 * M)]), world = game.runtime.getWorld();
    for (let n = 0; n < 60; n++) {
      const tree = world.createActor({ classId: "Actor", guid: `tree${n}`, transform: { position: { x: (n % 8) * 450 - 1700, y: 0, z: Math.floor(n / 8) * 450 - 1700 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } } });
      tree.attachComponent(world.createComponent({ classId: "MeshComponent", guid: `tree${n}-mesh`, variables: { assetGuid: "table" } }));
      world.spawnActorNow(tree);
    }
    game.tick(10);
    const sway = (ticks: number) => { for (let tick = 0; tick < ticks; tick++) { for (let n = 0; n < 60; n++) game.actor(`tree${n}`).transform.rotation = { x: 0, y: Math.sin(tick / 50) * 0.02, z: 0, w: 1 }; game.tick(1); } };
    sway(29);
    game.runtime.receiveModelTriangles("table", table());
    sway(20);
    const { watched } = game.ground() as unknown as { watched: ReadonlyMap<unknown, { sources: readonly unknown[]; models: readonly unknown[] }> };
    expect([...watched.values()].filter(({ models, sources }) => models.length === 1 && sources.length === 1)).toHaveLength(60);
    game.runtime.stop();
  });

  it("lets go of a Model that comes when its last actor has gone", async () => {
    const game = await play([navMesh(), floor("floor", 0, 0, 1000, 1000)]), world = game.runtime.getWorld();
    const late = world.createActor({ classId: "Actor", guid: "late" });
    late.attachComponent(world.createComponent({ classId: "MeshComponent", guid: "late-mesh", variables: { assetGuid: "table" } }));
    world.spawnActorNow(late);
    game.tick(5);
    world.destroyActor("late");
    game.tick(1);
    game.runtime.receiveModelTriangles("table", table());
    const { groundModels } = game.navigation as unknown as { groundModels: { bytes: number; waiting: boolean } };
    expect([game.asked, groundModels.bytes, groundModels.waiting]).toEqual([["table"], 0, false]);
    game.runtime.stop();
  });

  it("keeps a copy as coarse as the cells of a dense Model, one for all actors of a scale, made a few steps a tick", async () => {
    // 80,000 triangles, 4 m wide, top at 1 m.
    const n = 200, positions = new Float32Array((n + 1) ** 2 * 3), indices: number[] = [];
    for (let z = 0; z <= n; z++) for (let x = 0; x <= n; x++) positions.set([x * 2 - 200, 100, z * 2 - 200], (z * (n + 1) + x) * 3);
    for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) { const a = z * (n + 1) + x; indices.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2); }
    const sheet = { positions, indices: new Uint32Array(indices) };
    const game = await play([navMesh(), floor("floor", 0, 0, 40 * M, 40 * M), model("a", [0, 0, 0], "sheet"), model("b", [1000, 0, 0], "sheet")], "3d", { models: { sheet } });
    const { groundModels } = game.navigation as unknown as { groundModels: { bytes: number; step(count: number): void; working: boolean } };
    expect(groundModels.bytes).toBeLessThan((positions.byteLength + sheet.indices.byteLength) / 15);
    const kept = groundModels.bytes;
    game.settle();
    expect([game.open(0, 0, 100), game.open(1000, 0, 100)]).toEqual([true, true]);
    // A much larger one needs a finer copy, for which the page is asked again.
    const world = game.runtime.getWorld(), large = world.createActor({ classId: "Actor", guid: "large", transform: { position: { x: -1000, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 3, y: 1, z: 3 } } });
    large.attachComponent(world.createComponent({ classId: "MeshComponent", guid: "large-mesh", variables: { assetGuid: "sheet" } }));
    world.spawnActorNow(large);
    game.tick(5);
    await settled();
    const steps = vi.spyOn(groundModels, "step");
    let working = 0;
    while (groundModels.working) { game.tick(1); working++; }
    // 80,000 triangles, each looked at some ten times.
    expect(working).toBeGreaterThan(8);
    expect(steps.mock.calls.every(([items]) => items === DYNAMIC_NAVMESH.modelItemsPerStep)).toBe(true);
    game.built(3);
    expect([game.asked, game.open(-1500, 0, 100)]).toEqual([["sheet", "sheet"], true]);
    world.destroyActor("large");
    game.tick(1);
    expect(groundModels.bytes).toBe(kept);
    game.runtime.stop();
  });

  it("gives no tile of a room with 200 dense Models more triangles than it can build in a tick", async () => {
    // 20,000 triangles, 1.6 m wide: four million in all.
    const n = 100, positions = new Float32Array((n + 1) ** 2 * 3), indices: number[] = [];
    for (let z = 0; z <= n; z++) for (let x = 0; x <= n; x++) positions.set([x * 1.6 - 80, 30 * Math.cos((x - 50) / 32) * Math.cos((z - 50) / 32), z * 1.6 - 80], (z * (n + 1) + x) * 3);
    for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) { const a = z * (n + 1) + x; indices.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2); }
    const game = await play([navMesh(), floor("floor", 0, 0, 40 * M, 40 * M), ...Array.from({ length: 200 }, (_, i) => model(`rock${i}`, [(i * 370) % 3600 - 1800, 0, (i * 230) % 3600 - 1800], "rock"))], "3d",
      { models: { rock: { positions, indices: new Uint32Array(indices) } } });
    const { builder } = game.ground().mesh as unknown as { builder: { build(input: { triangleCount: number }, ...rest: unknown[]): unknown } };
    const counts: number[] = [], built = builder.build.bind(builder);
    builder.build = (input, ...rest) => { counts.push(input.triangleCount); return built(input, ...rest); };
    game.settle();
    expect(counts.length).toBeGreaterThan(30);
    expect(Math.max(...counts)).toBeLessThan(15_000);
    game.runtime.stop();
  });

  it("copies 40 different dense Models in two seconds, the ones near an agent first, and small ones several a tick", async () => {
    const sheet = (n: number): CollisionTriangleMesh => {
      const positions = new Float32Array((n + 1) ** 2 * 3), indices: number[] = [];
      for (let z = 0; z <= n; z++) for (let x = 0; x <= n; x++) positions.set([(x / n) * 160 - 80, 30, (z / n) * 160 - 80], (z * (n + 1) + x) * 3);
      for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) { const a = z * (n + 1) + x; indices.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2); }
      return { positions, indices: new Uint32Array(indices) };
    };
    for (const [n, most] of [[100, 120], [16, 10]] as const) {
      const game = await play([navMesh(), floor("floor", 0, 0, 60 * M, 60 * M), agent("walker", [2600, 0, 0]),
        createActor("hero", "hero", { transform: place([2600, 100, 0]), components: [{ id: "eyes", classId: "CameraComponent", properties: { attemptPossessViewTarget: true } }] })]), world = game.runtime.getWorld(), mesh = sheet(n);
      game.settle();
      for (let k = 0; k < 40; k++) {
        const actor = world.createActor({ classId: "Actor", guid: `m${k}`, transform: { position: { x: k * 130 - 2500, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } } });
        actor.attachComponent(world.createComponent({ classId: "MeshComponent", guid: `m${k}-c`, variables: { assetGuid: `kind${k}` } }));
        world.spawnActorNow(actor);
      }
      game.tick(8);
      for (let k = 0; k < 40; k++) game.runtime.receiveModelTriangles(`kind${k}`, { positions: mesh.positions.slice(), indices: mesh.indices.slice() });
      const { watched } = game.ground() as unknown as { watched: ReadonlyMap<{ guid: string }, { sources: readonly unknown[] }> };
      const ready = () => [...watched].filter(([{ guid }, { sources }]) => guid.startsWith("m") && sources.length > 0).map(([{ guid }]) => guid);
      let ticks = 0, first: string[] = [];
      for (; ready().length < 40 && ticks < 600; ticks++) { game.tick(1); if (first.length === 0) first = ready(); }
      expect(ticks).toBeLessThanOrEqual(most);
      if (n === 100) expect(first[0]).toBe("m39");
      game.runtime.stop();
    }
  }, 30_000);

  it("puts many Models that come together in order once, and not anew for each", async () => {
    const game = await play([navMesh(), floor("floor", 0, 0, 60 * M, 60 * M), agent("walker", [0, 0, 0])]), world = game.runtime.getWorld(), { groundModels } = game.navigation as unknown as { groundModels: { step(items: number, distance?: (users: unknown) => number): void; working: boolean } };
    game.settle();
    for (let k = 0; k < 200; k++) {
      const actor = world.createActor({ classId: "Actor", guid: `s${k}`, transform: { position: { x: (k % 20) * 250 - 2400, y: 0, z: Math.floor(k / 20) * 400 - 1800 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 0.2, y: 1, z: 0.2 } } });
      actor.attachComponent(world.createComponent({ classId: "MeshComponent", guid: `s${k}-c`, variables: { assetGuid: `small${k}` } }));
      world.spawnActorNow(actor);
    }
    game.tick(20);
    for (let k = 0; k < 200; k++) game.runtime.receiveModelTriangles(`small${k}`, table());
    let asked = 0;
    const step = groundModels.step.bind(groundModels);
    groundModels.step = (items, distance) => step(items, distance && ((users) => { asked++; return distance(users); }));
    game.tick(1);
    expect([groundModels.working, asked]).toEqual([false, 200]);
    game.runtime.stop();
  });

  it("says once that a Model has no triangles, and starts all the same", async () => {
    const game = await play([navMesh(), floor("floor", 0, 0, 1000, 1000), model("a", [0, 0, 0]), model("b", [100, 0, 0])], "3d", { models: { table: null } });
    game.settle();
    expect([game.open(0, 0), game.warnings()]).toEqual([true, ["nav.model_unavailable"]]);
    game.runtime.stop();
  });

  it("gives a Model's triangles back with the last actor that shows it, and asks again for a later one", async () => {
    const game = await play([navMesh(), floor("floor", 0, 0, 40 * M, 40 * M), model("a", [0, 0, 0]), model("b", [1000, 0, 0])], "3d", { models: { table: table() } });
    game.settle();
    const world = game.runtime.getWorld(), { groundModels } = game.navigation as unknown as { groundModels: { bytes: number } };
    const kept = groundModels.bytes;
    world.destroyActor("a");
    game.tick(1);
    expect(kept).toBeGreaterThan(0);
    expect(groundModels.bytes).toBe(kept);
    world.destroyActor("b");
    game.built(1);
    expect([groundModels.bytes, game.open(1000, 0)]).toEqual([0, true]);
    const late = world.createActor({ classId: "Actor", guid: "late" });
    late.attachComponent(world.createComponent({ classId: "MeshComponent", guid: "late-mesh", variables: { assetGuid: "table" } }));
    world.spawnActorNow(late);
    game.tick(DYNAMIC_NAVMESH.arriveSteps + 2);
    await settled();
    game.built(4);
    expect([game.asked, game.open(0, 0, 100)]).toEqual([["table", "table"], true]);
    game.runtime.stop();
  });
});

describe("streamed Scenes on a Dynamic NavMesh", () => {
  const room = (actors: SerializedActor[]): SerializedScene => ({ name: "Room", viewportMode: "3d", settings: createDefaultSceneSettings("3d"), folders: [], actors });
  const turned: [number, number, number, number] = [0, Math.sin(0.3), 0, Math.cos(0.3)];
  const stream = (position: Vec, scale: Vec) => createActor("stream", "stream", { classId: "SceneStreamingActor", transform: place(position, scale, turned),
    components: [{ id: "s", classId: "SceneStreamingComponent", properties: { sceneGuid: "room", sceneName: "Room" } }] });

  it("joins a room at an angle and a scale to the level when it loads, over several ticks, and takes it out again", async () => {
    const pillars = Array.from({ length: 60 }, (_, n) => shape(`pillar${n}`, "box", place([-900 + (n % 10) * 200, 75, 700 + Math.floor(n / 10) * 5], [0.2, 1, 0.2])));
    const game = await play([navMesh(), floor("floor", 0, 0, 20 * M, 20 * M), stream([2500, 0, 0], [1.5, 1, 1.5]), agent("walker", [0, 0, 0])], "3d",
      { scenes: { room: room([floor("roomfloor", 0, 0, 20 * M, 20 * M), ...pillars]) } });
    game.settle();
    expect(game.navigation.closestNavigablePoint({ x: 2500, y: 0, z: 0 })?.x ?? 0).toBeLessThan(1100);
    const counted = vi.spyOn(game.ground(), "refresh");
    await game.runtime.loadSceneStream(game.actor("stream"));
    let most = 0;
    for (let tick = 0; tick < 10; tick++) { counted.mockClear(); game.tick(1); most = Math.max(most, counted.mock.calls.length); }
    expect(most).toBe(DYNAMIC_NAVMESH.actorsPerStep);
    game.settle();
    // 15 m to each side of its middle, turned by 34 degrees.
    expect([game.open(2500, 0), game.open(3600, 300)]).toEqual([true, true]);
    expect(game.navigation.setAgentTarget("walker", { x: 2500, y: 0, z: 0 })).toBe(true);
    game.tick(700);
    expect(game.at("walker").x).toBeGreaterThan(2400);
    await game.runtime.unloadSceneStream(game.actor("stream"));
    game.built(1);
    expect(game.open(3600, 300)).toBe(false);
    expect(game.warnings()).toEqual([]);
    game.runtime.stop();
  });
});

describe("a 2D Dynamic NavMesh", () => {
  it("walks around a Tilemap's solid tiles, and builds only the tiles at a cell that Set Tile writes", async () => {
    // Tiles 1 m wide: a wall from x = 0 m to 1 m that is 40 m high.
    let map: TilemapPayload = { ...createDefaultTilemapPayload(), tilesets: [{ guid: "tiles", firstGid: 1, tileCount: 1 }], tileWidth: 100, tileHeight: 100, unbounded: true, pivot: { x: 0, y: 0 } };
    for (let y = -20; y < 20; y++) map = setTile(map, "layer-1", 0, y, 1);
    const tileset = normalizeTilesetPayload({ tileWidth: 100, tileHeight: 100, tiles: [{ id: 1, collision: [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" }] }] });
    const game = await play([navMesh({ plane: "xy", agentRadius: 20 }), createActor("map", "map", { components: [{ id: "tilemap", classId: "TilemapComponent", properties: { assetGuid: "map" } }] }),
      createActor("edge", "edge", { transform: place([-1500, 0, 0]) })], "2d", { content: { pixelsPerUnit: 1, tilemaps: { map }, tilesets: { tiles: tileset } } });
    game.settle();
    const aside = () => Math.max(...game.navigation.findPath({ x: -600, y: 50, z: 0 }, { x: 700, y: 50, z: 0 }).map((point) => Math.abs(point.y)));
    expect(aside()).toBeGreaterThan(1900);
    const ctx = (game.runtime as unknown as { scriptHost: { createContext(actor: unknown): { setTile(...args: unknown[]): boolean } } }).scriptHost.createContext(game.actor("edge"));
    for (const y of [-1, 0, 1]) expect(ctx.setTile(game.actor("map"), "", 0, y, null, 0)).toBe(true);
    const tiles = game.built(DYNAMIC_NAVMESH.restSteps + 5);
    expect(tiles).toBeGreaterThan(0);
    expect(tiles).toBeLessThanOrEqual(6);
    expect(aside()).toBeLessThan(200);
    // What no edit touched is not outlined, placed or cut again, however large the map is.
    const physics = (game.runtime as unknown as { physics: { main: { solidShapes2D(actor: unknown, component: unknown): object[] } } }).physics.main, tilemap = game.actor("map").components[0];
    for (let n = 0; n < 12; n++) ctx.setTile(game.actor("map"), "", 30 + n * 4, 3, "tiles", 1);
    game.built(DYNAMIC_NAVMESH.restSteps + 5);
    const shapes = new Set(physics.solidShapes2D(game.actor("map"), tilemap));
    ctx.setTile(game.actor("map"), "", 30, 3, null, 0);
    const now = physics.solidShapes2D(game.actor("map"), tilemap);
    expect(shapes.size).toBeGreaterThanOrEqual(13);
    expect([now.length, now.filter((shape) => !shapes.has(shape))]).toEqual([shapes.size - 1, []]);
    const { watched } = game.ground() as unknown as { watched: ReadonlyMap<{ guid: string }, { sources: readonly unknown[] }> };
    const sources = () => [...watched].find(([{ guid }]) => guid === "map")![1].sources, before = sources();
    ctx.setTile(game.actor("map"), "", 0, 15, null, 0);
    game.built(DYNAMIC_NAVMESH.restSteps + 5);
    expect(before.length).toBeGreaterThan(5);
    expect(sources().filter((source) => !before.includes(source)).length).toBeLessThanOrEqual(2);
    game.runtime.stop();
  });
});
