import { describe, expect, it, vi } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultSceneSettings, UNITS_PER_METRE, type SerializedActor } from "@haptic/core";
import type { NavigationBackend } from "@haptic/navigation";
import { createInProcessRuntime } from "./driver";
import type { NavigationGround } from "./navigation-ground";
import type { RuntimeNavigation } from "./runtime-navigation";

/** Worlds measure in centimetres; lengths below are written in metres and scaled. */
const M = UNITS_PER_METRE;
/** A tile's side at the default Cell Size. */
const TILE = 640;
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

async function play(actors: SerializedActor[], physicsWorld: "2d" | "3d" = "3d") {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, onCommand: (command) => { commands.push(command); },
    playScene: { name: "Level", viewportMode: physicsWorld, settings: { ...createDefaultSceneSettings(physicsWorld), physicsWorld }, folders: [], actors },
  });
  runtime.start();
  await runtime.realizePlayWorld();
  const navigation = (runtime as unknown as { navigation: RuntimeNavigation }).navigation;
  const ground = () => (navigation as unknown as { ground: NavigationGround | null }).ground!;
  return {
    runtime, navigation, ground,
    actor: (id: string) => runtime.getWorld().findActor(id)!,
    at: (id: string) => runtime.getWorld().findActor(id)!.transform.position,
    tick: (count: number) => { for (let n = 0; n < count; n++) runtime.tick(); },
    /** Ticks until every tile is built, and how many that took. */
    settle: () => { let ticks = 0; for (; ground().mesh.waiting > 0 && ticks < 5000; ticks++) runtime.tick(); return ticks; },
    messages: () => commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : []),
    warnings: () => commands.flatMap((command) => command.type === "diagnostic" ? [command.code] : []),
  };
}

describe("a Scene whose NavMesh is Dynamic", () => {
  it("starts with the ground around its agents, then builds one tile a tick and nothing once all are there", async () => {
    // Tiles -5 to 4 in both directions, and the agent in tile 3, 3.
    const game = await play([navMesh(), floor("floor", 0, 0, 10 * TILE - 250, 10 * TILE - 250), agent("walker", [3.5 * TILE, 0, 3.5 * TILE])]);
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

  it("starts with the ground around the player too, and goes on with what is nearest to them", async () => {
    const game = await play([navMesh(), floor("floor", 0, 0, 20 * TILE - 250, TILE - 250),
      createActor("hero", "hero", { transform: place([5.5 * TILE, 100, 10]), components: [{ id: "eyes", classId: "CameraComponent", properties: { attemptPossessViewTarget: true } }] })]);
    const { mesh } = game.ground(), known = () => [...Array(20).keys()].map((tile) => mesh.unknownNear((tile - 9.5) * TILE, 0, 0) ? "." : "#").join("");
    // The floor is two tiles deep, one on each side of the world's origin.
    expect([mesh.built, known()]).toEqual([6, "..............###..."]);
    game.tick(4);
    expect(known()).toBe(".............#####..");
    game.actor("hero").transform.position = { x: -9.5 * TILE, y: 100, z: 10 };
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

  it("has a walk wait for ground that is not built yet, builds that first, and sets out", async () => {
    const game = await play([navMesh(), floor("floor", 0, 0, 60 * M, 60 * M), agent("walker", [-2500, 0, -2500])]);
    const { mesh } = game.ground();
    expect(mesh.unbuilt).toBeGreaterThan(70);
    expect(game.navigation.setAgentTarget("walker", { x: 2500, y: 0, z: -2500 })).toBe(true);
    game.tick(1);
    expect(game.at("walker").x).toBeCloseTo(-2500, 0);
    // The nine tiles around the destination, then the six between, before any other.
    game.tick(20);
    expect(mesh.unbuilt).toBeGreaterThan(50);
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
    // The floor there is tiles 13 and 14.
    expect(game.messages().find((message) => message.startsWith("The Dynamic"))).toMatch(/^The Dynamic NavMesh could not be built near X, Z (8640|9280), (-320|320), so agents have no ground there\. no memory$/);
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
    expect(game.ground().mesh.waiting).toBeGreaterThan(500);
    // Each once as it sets out, then every 30 ticks.
    expect(routes.mock.calls.length).toBeLessThanOrEqual(100 + 100 * ticks / 30);
    expect(routes.mock.calls.length).toBeGreaterThan(200);
    // One that is sent to the same place again is no exception.
    routes.mockClear();
    for (let tick = 0; tick < 30; tick++) { send(0); game.tick(1); }
    expect(routes.mock.calls.length).toBeLessThanOrEqual(200);
    game.runtime.stop();
  }, 30_000);

  it("shows no stored bake in Play's Show Navmesh, which is not the mesh in use", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, onCommand: (command) => { commands.push(command); }, playSceneGuid: "level", sceneNavmeshBytes: { level: new Uint8Array(9) },
      playScene: { name: "Level", viewportMode: "3d", settings: createDefaultSceneSettings("3d"), folders: [], actors: [navMesh(), floor("floor", 0, 0, 1000, 1000)] } });
    runtime.start();
    await runtime.realizePlayWorld();
    runtime.executeConsoleCommand("shownav");
    expect(commands.find((command) => command.type === "setShowNav")).toMatchObject({ enabled: true, navmesh: null });
    runtime.stop();
  });

  it("says that no way leads there only once every tile is built", async () => {
    const game = await play([navMesh(), floor("here", 0, 0, 1000, 1000), floor("there", 2000, 0, 1000, 1000), floor("far", 0, 9000, 4000, 4000), agent("walker", [0, 0, 0])]);
    game.navigation.setAgentTarget("walker", { x: 2000, y: 0, z: 0 });
    const { mesh } = game.ground();
    while (mesh.unbuilt > 0) {
      expect(game.warnings()).toEqual([]);
      game.tick(1);
    }
    game.tick(200);
    expect(game.warnings()).toEqual(["nav.unreachable"]);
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
      if (tick % 15 === 0) ground.refresh(game.actor("floor"));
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
