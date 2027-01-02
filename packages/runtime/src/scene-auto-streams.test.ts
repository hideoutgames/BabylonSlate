import { describe, expect, it, vi } from "vitest";
import { createActor, createDefaultScene, identitySerializedTransform, parsePortalProperties, type SerializedActor, type SerializedScene } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import type { Actor } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";
import type { RuntimeComposition } from "./runtime-composition";
import type { CompiledScript } from "./script-host";

/** Auto Load of Scene Streaming actors: what the player's place loads and unloads, in ticks of a tenth of a second. */
type Triple = [number, number, number];
const at = (position: Triple, scale: Triple = [1, 1, 1]) => ({ ...identitySerializedTransform(), position, scale });
/** A room 100 wide around `x`, loaded from 200 away, kept to 300, and for one second more. */
const stream = (id: string, x: number, properties: Record<string, unknown> = {}, transform = at([x, 0, 0])): SerializedActor =>
  createActor(id, id, { classId: "SceneStreamingActor", transform, components: [{ id: `${id}-stream`, classId: "SceneStreamingComponent", properties: {
    sceneGuid: "room", sceneName: "Room", autoLoad: true, boundsSize: [100, 100, 100], loadDistance: 200, unloadDistance: 300, unloadDelay: 1, ...properties,
  } }] });
const player = (x: number, parentId?: string): SerializedActor => createActor("player", "Player", {
  transform: at([x, 0, 0]), ...(parentId ? { parentId } : {}),
  components: [{ id: "camera", classId: "CameraComponent", properties: { attemptPossessViewTarget: true } }],
});
const sceneOf = (actors: SerializedActor[], twoD = false): SerializedScene => {
  const scene = createDefaultScene(twoD ? "2d" : "3d");
  return { ...scene, actors, settings: { ...scene.settings, defaultCameraActorId: null, ...(twoD ? { physicsWorld: "2d" as const } : {}) } };
};
const MARKER: CompiledScript = { classId: "Marker", parentClassId: "Actor", assetGuid: "marker-script", anchors: [],
  source: "export function begin(ctx) { globalThis.__began.push(ctx.self.getVariable('name')); }", entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }] };
const marker = (name: string): SerializedActor => createActor(name, name, { classId: "Marker" });

async function play(actors: SerializedActor[], check: (session: Awaited<ReturnType<typeof start>>) => Promise<void>, scenes: Record<string, SerializedScene> = {}, options: { twoD?: boolean } = {}) {
  const session = await start(actors, scenes, options);
  try { await check(session); } finally { session.runtime.stop(); }
}

async function start(actors: SerializedActor[], scenes: Record<string, SerializedScene>, { twoD = false }: { twoD?: boolean }) {
  const began: string[] = [];
  (globalThis as { __began?: string[] }).__began = began;
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, dt: 0.1, physicsWorld: twoD ? "2d" : "3d", playSceneGuid: "main",
    playScene: sceneOf(actors, twoD), sceneLibrary: { room: sceneOf([marker("in-room")], twoD), ...scenes }, onCommand: (command) => commands.push(command) });
  await runtime.loadScripts([MARKER]);
  await runtime.realizePlayWorld();
  runtime.start();
  const world = runtime.getWorld(), actor = (id: string): Actor => world.findActor(id)!;
  const rt = runtime as unknown as RuntimeComposition;
  await vi.waitFor(() => { if (rt.sceneRealizer.blocked) throw new Error("the Scene has not begun"); });
  const state = (id: string) => runtime.getSceneState(actor(id));
  const settled = () => vi.waitFor(() => {
    for (const entry of world.getActors()) if (entry.classId === "SceneStreamingActor" && ["Loading", "Unloading"].includes(runtime.getSceneState(entry))) throw new Error("still loading");
  });
  return {
    runtime, rt, world, actor, state, began, commands,
    /** The streaming actors whose Scene began to load, in order. */
    loads: () => commands.flatMap((command) => command.type === "sceneStreamLoading" ? [command.actorGuid] : []),
    unloads: () => commands.flatMap((command) => command.type === "sceneStreamRemoved" ? [command.actorGuid] : []),
    holds: () => commands.flatMap((command) => command.type === "sceneBeginHeld" ? [command.held] : []),
    errors: () => commands.filter((command) => command.type === "diagnostic" && command.severity === "error").length,
    settled,
    /** Ticks of 0.1 s, each with every load and unload it began finished. */
    run: async (ticks: number) => { for (let tick = 0; tick < ticks; tick++) { runtime.tick(); await settled(); } },
    move: (x: number, id = "player") => { actor(id).transform.position.x = x; },
  };
}

describe("Auto Load", () => {
  it("loads a Scene within Load Distance of its bounds, and unloads it after Unload Delay beyond Unload Distance", async () => {
    await play([player(-1000), stream("a", 0)], async ({ run, move, state, loads }) => {
      await run(3);
      expect(loads()).toEqual([]);
      // 201 from the box's near side, then 199.
      move(-251); await run(2);
      expect(loads()).toEqual([]);
      move(-249); await run(1);
      expect(state("a")).toBe("Loaded");
      // Between the two distances it stays.
      move(-349); await run(20);
      expect(state("a")).toBe("Loaded");
      move(-351); await run(9);
      expect(state("a")).toBe("Loaded");
      // Coming back starts the delay anew.
      move(-349); await run(1);
      move(-351); await run(9);
      expect(state("a")).toBe("Loaded");
      await run(2);
      expect(state("a")).toBe("Unloaded");
      move(-100); await run(1);
      expect(loads()).toEqual(["a", "a"]);
    });
  });

  it("keeps a Scene at least as far as it loads, however small Unload Distance is", async () => {
    await play([player(-200), stream("a", 0, { unloadDistance: 0, unloadDelay: 0 })], async ({ run, move, state, loads }) => {
      await run(10);
      expect([state("a"), loads().length]).toEqual(["Loaded", 1]);
      move(-251); await run(1);
      expect(state("a")).toBe("Unloaded");
    });
  });

  it("leaves every Scene without Auto Load to scripts", async () => {
    await play([player(0), stream("a", 0, { autoLoad: false })], async ({ run, loads, runtime, actor, state, move }) => {
      await run(20);
      expect(loads()).toEqual([]);
      await runtime.loadSceneStream(actor("a"));
      move(5000); await run(30);
      expect(state("a")).toBe("Loaded");
    });
  });

  it("measures from the box where the component puts it: moved, turned and scaled", async () => {
    const turned = { position: [1000, 0, 0] as Triple, rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2] as [number, number, number, number], scale: [2, 2, 2] as Triple };
    // Its local +Z is the world's +X: the box reaches from x = 1000 to 1400.
    await play([player(1601), stream("a", 0, { boundsCenter: [0, 0, 100], boundsSize: [10, 10, 200] }, turned)], async ({ run, move, loads }) => {
      await run(2);
      expect(loads()).toEqual([]);
      move(1599); await run(1);
      expect(loads()).toEqual(["a"]);
    });
  });

  it("loads one Scene at a time, the nearest first, with no limit on how many", async () => {
    const rooms = Array.from({ length: 12 }, (_, index) => stream(`r${index}`, 0, { boundsCenter: [1000 - index * 10, 0, 0], loadDistance: 5000, unloadDistance: 5000 }));
    await play([player(-5000), ...rooms], async ({ runtime, world, move, loads, settled, run, state }) => {
      await run(1);
      move(0);
      const loading = () => world.getActors().filter((entry) => runtime.getSceneState(entry) === "Loading").length;
      let most = 0;
      for (let tick = 0; tick < 12; tick++) { runtime.tick(); most = Math.max(most, loading()); runtime.tick(); most = Math.max(most, loading()); await settled(); }
      expect(most).toBe(1);
      expect(loads()).toEqual(rooms.map(({ id }) => id).reverse());
      expect(rooms.every(({ id }) => state(id) === "Loaded")).toBe(true);
    });
  });

  it("counts the nearer of the camera's actor and what carries it", async () => {
    const carrier = createActor("carrier", "Carrier", { transform: at([-1000, 0, 0]) });
    await play([carrier, player(2000, "carrier"), stream("behind", -1000), stream("ahead", 1000), stream("between", 0)], async ({ run, loads }) => {
      await run(3);
      expect([...loads()].sort()).toEqual(["ahead", "behind"]);
    });
  });

  it("uses the Layer Camera of a 2D Scene, and no depth", async () => {
    await play([stream("a", 1000, {}, at([1000, 0, 5000]))], async ({ run, loads, world }) => {
      await run(2);
      expect(loads()).toEqual([]);
      world.currentScene!.camera.state = { ...world.currentScene!.camera.state, x: 800 };
      await run(1);
      expect(loads()).toEqual(["a"]);
    }, {}, { twoD: true });
  });
});

describe("Auto Load at the start of a Scene", () => {
  it("changes nothing for a game without it: no hold, no load, and Begin Play has run as realization returns", async () => {
    const began: string[] = (globalThis as { __began?: string[] }).__began = [], commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playSceneGuid: "main", sceneLibrary: { room: sceneOf([]) },
      playScene: sceneOf([marker("main"), player(0), stream("a", 0, { autoLoad: false })]), onCommand: (command) => commands.push(command) });
    try {
      await runtime.loadScripts([MARKER]);
      // In the same call: nothing is awaited.
      expect(runtime.realizePlayWorld()).toBeUndefined();
      expect(began).toEqual(["main"]);
      runtime.start();
      for (let tick = 0; tick < 5; tick++) runtime.tick();
      expect(commands.filter(({ type }) => type === "sceneBeginHeld" || type === "sceneStreamLoading")).toEqual([]);
    } finally { runtime.stop(); }
  });


  it("has what is near loaded before the game begins, whose actors begin first", async () => {
    await play([marker("main"), player(0), stream("far", 5000), stream("near", 100), stream("nearest", 0)], async ({ state, loads, began, run, holds }) => {
      expect([state("nearest"), state("near"), state("far")]).toEqual(["Loaded", "Loaded", "Unloaded"]);
      expect(loads()).toEqual(["nearest", "near"]);
      // The view draws its loading screen meanwhile, and waits for the world from then on.
      expect(holds()).toEqual([true, false]);
      expect(began).toEqual(["main", "in-room", "in-room"]);
      await run(1);
      expect(loads()).toHaveLength(2);
    });
  });

  it("begins the game all the same when one fails, which is reported once and tried again on the next visit", async () => {
    await play([marker("main"), player(0), stream("a", 0, { sceneGuid: "flat" })], async ({ state, began, run, errors, loads, move }) => {
      expect(began).toEqual(["main"]);
      await run(20);
      expect(state("a")).toBe("Unloaded");
      expect(errors()).toBe(1);
      move(1000); await run(1);
      move(0); await run(20);
      expect(errors()).toBe(2);
      expect(loads()).toEqual([]);
    }, { flat: sceneOf([], true) });
  });
});

describe("Auto Load while no player is known", () => {
  it("leaves every Scene as it is, until there is a player again", async () => {
    const next = createActor("next", "Next", { transform: at([1000, 0, 0]), components: [{ id: "next-camera", classId: "CameraComponent", properties: {} }] });
    await play([player(0), next, stream("here", 0), stream("there", 1000), stream("closed", 0)], async ({ run, rt, world, actor, runtime, state }) => {
      await runtime.unloadSceneStream(actor("closed"));
      const states = () => ["here", "there", "closed"].map(state);
      expect(states()).toEqual(["Loaded", "Unloaded", "Unloaded"]);
      for (const gone of [() => rt.camera.possess(null), () => { world.destroyActor("player"); }]) {
        gone();
        await run(30);
        expect(states()).toEqual(["Loaded", "Unloaded", "Unloaded"]);
        if (actor("player")) rt.camera.possess(actor("player"));
        await run(3);
        expect(states()).toEqual(["Loaded", "Unloaded", "Unloaded"]);
      }
      // As after a respawn: another actor.
      rt.camera.possess(actor("next"));
      await run(1);
      expect(states()).toEqual(["Loaded", "Loaded", "Unloaded"]);
      await run(12);
      expect(states()).toEqual(["Unloaded", "Loaded", "Unloaded"]);
    });
  });

  it("does not take a 2D Scene's Layer Camera for a player that is gone", async () => {
    await play([player(1000), stream("a", 1000)], async ({ run, rt, state }) => {
      await run(1);
      expect(state("a")).toBe("Loaded");
      rt.camera.possess(null);
      await run(30);
      expect(state("a")).toBe("Loaded");
    }, {}, { twoD: true });
  });
});

describe("Auto Load and scripts", () => {
  it.each([false, true])("gives a script the Scene it loads while Auto Load unloads it (blocking: %s)", async (blocking) => {
    await play([player(0), stream("a", 0, { unloadDelay: 0 })], async ({ runtime, rt, actor, state, move, run, settled, began, errors }) => {
      await run(1);
      move(1000);
      runtime.tick();
      expect(state("a")).toBe("Unloading");
      const loading = runtime.loadSceneStream(actor("a"), blocking);
      expect(rt.blocks.active).toBe(blocking);
      // Another call joins it.
      await Promise.all([loading, runtime.loadSceneStream(actor("a"))]);
      await settled();
      expect([state("a"), rt.blocks.active, errors()]).toEqual(["Loaded", false, 0]);
      await run(30);
      expect(state("a")).toBe("Loaded");
      expect(began).toEqual(["in-room", "in-room"]);
    });
  });

  it("lets a script's Unload Scene end a load that waits for Auto Load's unload", async () => {
    await play([player(0), stream("a", 0, { unloadDelay: 0 })], async ({ runtime, actor, state, move, run, settled, loads }) => {
      await run(1);
      move(1000);
      runtime.tick();
      const loading = runtime.loadSceneStream(actor("a"));
      const unloading = runtime.unloadSceneStream(actor("a"));
      await expect(loading).rejects.toMatchObject({ name: "AbortError" });
      await unloading;
      await settled();
      expect([state("a"), loads().length]).toEqual(["Unloaded", 1]);
    });
  });


  it("never unloads what a script loaded, until the script unloads it", async () => {
    await play([player(1000), stream("a", 0)], async ({ run, move, runtime, actor, state, loads }) => {
      await runtime.loadSceneStream(actor("a"));
      await run(30);
      expect(state("a")).toBe("Loaded");
      await runtime.unloadSceneStream(actor("a"));
      // Out of reach already: the next visit loads it again, and leaving unloads it.
      await run(1);
      move(0); await run(1);
      expect(state("a")).toBe("Loaded");
      move(1000); await run(12);
      expect(state("a")).toBe("Unloaded");
      expect(loads()).toHaveLength(2);
    });
  });

  it("holds a Scene that Auto Load loaded once a script loads it too", async () => {
    await play([player(0), stream("a", 0)], async ({ run, move, runtime, actor, state }) => {
      await runtime.loadSceneStream(actor("a"));
      move(1000); await run(30);
      expect(state("a")).toBe("Loaded");
    });
  });

  it("does not load again what a script unloaded before the player was out of reach", async () => {
    await play([player(0), stream("a", 0)], async ({ run, move, runtime, actor, state }) => {
      await runtime.unloadSceneStream(actor("a"));
      await run(20);
      expect(state("a")).toBe("Unloaded");
      move(1000); await run(1);
      move(0); await run(1);
      expect(state("a")).toBe("Loaded");
    });
  });

  it("follows its settings as scripts change them", async () => {
    await play([player(0), stream("a", 0, { autoLoad: false })], async ({ run, actor, state, move }) => {
      const component = actor("a").components[0]!;
      component.setVariable("autoLoad", true);
      await run(1);
      expect(state("a")).toBe("Loaded");
      component.setVariable("autoLoad", false);
      move(1000); await run(30);
      expect(state("a")).toBe("Loaded");
      component.setVariable("autoLoad", true);
      component.setVariable("unloadDelay", 0);
      await run(1);
      expect(state("a")).toBe("Unloaded");
    });
  });
});

describe("what keeps a Scene loaded however far the player is from its bounds", () => {
  const withCamera = (actors: SerializedActor[]) => ({ room: sceneOf(actors) });

  it("is the player belonging to it, on its own or on what carries it; other actors go with their Scene", async () => {
    for (const carried of [false, true]) {
      const hero = createActor("hero", "Hero", { ...(carried ? { parentId: "horse" } : {}), components: [{ id: "camera", classId: "CameraComponent", properties: {} }] });
      await play([player(0), stream("a", 0)], async ({ run, rt, world, state, move }) => {
        const inRoom = (name: string) => world.getActors().find((entry) => entry.getVariable("name") === name)!;
        const view = inRoom("Hero"), root = inRoom(carried ? "horse" : "Hero"), other = inRoom("in-room");
        rt.camera.possess(view);
        // Out of the room, as through a Portal or by a door.
        root.transform.position.x = 5000;
        other.transform.position.x = 5000;
        await run(30);
        expect(state("a")).toBe("Loaded");
        expect(view.destroyed).toBe(false);
        // Once the player is another actor, far away too, it goes with all its actors, wherever they are.
        move(5000);
        rt.camera.possess(world.findActor("player"));
        await run(12);
        expect(state("a")).toBe("Unloaded");
        expect([view.destroyed, other.destroyed]).toEqual([true, true]);
      }, withCamera([marker("in-room"), ...(carried ? [createActor("horse", "horse")] : []), hero]));
    }
  });

  it("is a Scene in it that a script holds, with Auto Load off, until the script unloads that", async () => {
    const closet = stream("closet", 5000, { sceneGuid: "shelf", autoLoad: false });
    await play([player(0), stream("a", 0)], async ({ run, world, state, move, runtime }) => {
      const inner = world.getActors().find((entry) => entry.getVariable("name") === "closet")!;
      await runtime.loadSceneStream(inner);
      move(5000); await run(30);
      expect([state("a"), runtime.getSceneState(inner)]).toEqual(["Loaded", "Loaded"]);
      await runtime.unloadSceneStream(inner);
      await run(12);
      expect(state("a")).toBe("Unloaded");
    }, { room: sceneOf([closet]), shelf: sceneOf([]) });
  });

  it("is a Scene it streams itself that is still wanted", async () => {
    const closet = stream("closet", 1000, { sceneGuid: "shelf" });
    await play([player(0), stream("a", 0)], async ({ run, world, state, move, runtime }) => {
      const inner = world.getActors().find((entry) => entry.getVariable("name") === "closet")!;
      move(1000); await run(30);
      expect([state("a"), runtime.getSceneState(inner)]).toEqual(["Loaded", "Loaded"]);
      move(5000); await run(12);
      expect(state("a")).toBe("Unloaded");
      expect(inner.destroyed).toBe(true);
    }, { room: sceneOf([closet]), shelf: sceneOf([]) });
  });
});

describe("Auto Load through Portals", () => {
  /** A Portal 200 wide facing -Z at `x`, on an actor named `id`. */
  const portal = (id: string, x: number, link: string | null, parentId?: string): SerializedActor => createActor(id, id, {
    transform: at([x, 0, 0]), ...(parentId ? { parentId } : {}),
    components: [{ id: `${id}-surface`, classId: "PortalComponent", properties: {
      ...parsePortalProperties({ width: 200, height: 300 }), linkTo: link && { $sceneValue: "reference", actorId: link, componentId: `${link}-surface` },
    } }],
  });
  const sees = (session: Awaited<ReturnType<typeof start>>, ...doors: [id: string, size: number][]) =>
    session.runtime.applyPortalsInView(doors.map(([id, size]) => [`${id}/${id}-surface`, size]));
  const streamed = (command: CommandMessage) => command.type === "portalLinks" ? [command.streamed ?? null] : [];

  it("loads a Scene while the player is near a Portal that leads into it, and unloads it after", async () => {
    await play([player(-5000), portal("door", -1000, "exit"), portal("exit", 9000, null), stream("a", 9000)], async ({ run, move, state, loads }) => {
      // 201 from the opening's edge, then 199.
      move(-1301); await run(2);
      expect(loads()).toEqual([]);
      move(-1299); await run(1);
      expect(state("a")).toBe("Loaded");
      move(-1399); await run(20);
      expect(state("a")).toBe("Loaded");
      move(-1401); await run(12);
      expect(state("a")).toBe("Unloaded");
    });
  });

  it("loads a Scene while a Portal that leads into it is in view, however far, and keeps it that long", async () => {
    await play([player(-5000), portal("door", 0, "exit"), portal("exit", 9000, null), stream("a", 9000)], async (session) => {
      const { run, state, loads } = session;
      await run(3);
      expect(loads()).toEqual([]);
      sees(session, ["door", 64]); await run(1);
      expect(state("a")).toBe("Loaded");
      await run(20);
      expect(state("a")).toBe("Loaded");
      sees(session); await run(9);
      expect(state("a")).toBe("Loaded");
      await run(2);
      expect(state("a")).toBe("Unloaded");
    });
  });

  it("loads the near ones first, then those in view, the largest first", async () => {
    const doors = ["small", "large", "near"].flatMap((id, index) => [portal(`${id}-door`, 2000 * index, `${id}-exit`), portal(`${id}-exit`, 20_000 + 2000 * index, null), stream(id, 20_000 + 2000 * index)]);
    await play([player(-9000), ...doors], async (session) => {
      session.move(3850);
      sees(session, ["small-door", 64], ["large-door", 4096]);
      await session.run(4);
      expect(session.loads()).toEqual(["near", "large", "small"]);
    });
  });

  it("does not load what a script unloaded while its Portal stays in view, and does when it comes into view again", async () => {
    await play([player(-5000), portal("door", 0, "exit"), portal("exit", 9000, null), stream("a", 9000)], async (session) => {
      const { run, state, runtime, actor } = session;
      sees(session, ["door", 64]); await run(1);
      await runtime.unloadSceneStream(actor("a"));
      await run(5);
      expect(state("a")).toBe("Unloaded");
      sees(session); await run(1);
      sees(session, ["door", 64]); await run(1);
      expect(state("a")).toBe("Loaded");
    });
  });

  it("loads nothing for a Portal in view while no player is known", async () => {
    await play([player(-5000), portal("door", 0, "exit"), portal("exit", 9000, null), stream("a", 9000)], async (session) => {
      await session.run(1);
      session.world.destroyActor("player");
      sees(session, ["door", 64]); await session.run(5);
      expect(session.loads()).toEqual([]);
    });
  });

  it("keeps the way closed until the Scene is there, and opens it with the Scene's first frame", async () => {
    const walkers = ["early", "late"].map((id) => createActor(id, id, { transform: at([0, 0, -10]) }));
    await play([player(-5000), ...walkers, portal("door", 0, "exit"), portal("exit", 9000, null), stream("a", 9000)], async (session) => {
      const { run, actor, commands } = session;
      const walk = async (id: string) => { await run(1); actor(id).transform.position.z = 10; await run(1); return actor(id).transform.position.x; };
      expect(await walk("early")).toBeCloseTo(0);
      sees(session, ["door", 64]); await run(3);
      expect(await walk("late")).toBeCloseTo(9000);
      sees(session); await run(15);
      const told = commands.filter(({ type }) => ["portalLinks", "sceneStreamBegan", "sceneStreamRemoved"].includes(type));
      expect(told.map((command) => streamed(command)[0] ?? command.type)).toEqual([
        [["door/door-surface", false]], [["door/door-surface", true]], "sceneStreamBegan", [["door/door-surface", false]], "sceneStreamRemoved",
      ]);
    });
  });

  it("follows a script's Link Portal, into the Scene's box and into its own copy", async () => {
    await play([player(-5000), portal("door", 0, "home"), portal("home", 3000, null), portal("exit", 9000, null), stream("a", 9000)], async (session) => {
      const { run, state, world, actor } = session;
      sees(session, ["door", 64]); await run(3);
      expect(state("a")).toBe("Unloaded");
      actor("door").components[0]!.setVariable("linkTo", actor("exit").components[0]!);
      await run(1);
      expect(state("a")).toBe("Loaded");
      // The copy's own Portal stands outside the box.
      const inner = world.getActors().find((entry) => entry.getVariable("name") === "inner")!;
      actor("door").components[0]!.setVariable("linkTo", inner.components[0]!);
      await run(20);
      expect(state("a")).toBe("Loaded");
    }, { room: sceneOf([portal("inner", 4000, null)]) });
  });

  it("says nothing of streamed Scenes to the view of a game without Auto Load", async () => {
    await play([player(0), portal("door", 0, "exit"), portal("exit", 9000, null), stream("a", 9000, { autoLoad: false })], async ({ run, commands }) => {
      await run(5);
      expect(commands.flatMap(streamed)).toEqual([null]);
    });
  });

  it("has the room behind a Portal near the start camera loaded before the game begins", async () => {
    await play([player(-250), portal("door", 0, "exit"), portal("exit", 9000, null), stream("a", 9000)], async ({ state, loads }) => {
      expect([state("a"), loads()]).toEqual(["Loaded", ["a"]]);
    });
  });
});

describe("a Portal that a script links into a streamed copy", () => {
  const portal = (id: string, x: number, link: string | null = null, properties = {}): SerializedActor => createActor(id, id, {
    transform: at([x, 0, 0]), components: [{ id: `${id}-surface`, classId: "PortalComponent", properties: {
      ...parsePortalProperties({ width: 200, height: 300, ...properties }), linkTo: link && { $sceneValue: "reference", actorId: link, componentId: `${link}-surface` },
    } }],
  });
  type Session = Awaited<ReturnType<typeof start>>;
  const surface = (actor: Actor) => actor.components[0]!;
  const ids = (actor: Actor) => actor.guid.startsWith("scene-stream:") ? (JSON.parse(actor.guid.slice("scene-stream:".length)) as string[])[1] : actor.guid;
  /** The actor `id` of the copy that `holder` streams, undefined while it is away. */
  const inCopy = ({ world, rt }: Session, holder: Actor, id: string) => world.getActors().find((entry) => ids(entry) === id && rt.streams.actorInstance(entry)?.actor === holder)!;
  const link = ({ rt }: Session, from: Actor, to: Actor | null) =>
    rt.scriptHost.createContext(from, 0.1, 0).callComponentFunction(surface(from), "linkPortal", { linkTo: to && surface(to) });
  const sees = (session: Session, ...doors: string[]) => session.runtime.applyPortalsInView(doors.map((id) => [`${id}/${id}-surface`, 1]));
  /** What the view was told last: where each door of the parent Scene leads, and whether its Scene is there. */
  const told = ({ commands }: Session, door: string) => {
    const last = commands.filter((command) => command.type === "portalLinks").at(-1)!, key = `${door}/${door}-surface`;
    return [new Map(last.links).get(key) ?? null, new Map(last.streamed).get(key)];
  };
  const keyOf = (actor: Actor) => `${actor.guid}/${surface(actor).guid}`;
  const room = () => sceneOf([portal("inner", 0)]);
  /** Loads the Scene of `holder` by script once, links `door` into it, and lets Auto Load have it. */
  const linked = async (session: Session, door = "door", holder = "a") => {
    const actor = session.actor(holder);
    sees(session, door);
    await session.runtime.loadSceneStream(actor);
    await session.run(1);
    link(session, session.actor(door), inCopy(session, actor, "inner"));
    await session.run(1);
    await session.runtime.unloadSceneStream(actor);
    sees(session);
    await session.run(2);
    expect(session.state(holder)).toBe("Unloaded");
  };

  it("brings the Scene back in view, and leads to the new copy's Portal, every time", async () => {
    await play([player(-5000), portal("door", 0), stream("a", 90_000)], async (session) => {
      await linked(session);
      for (let visit = 0; visit < 2; visit++) {
        expect(told(session, "door")).toEqual([null, false]);
        sees(session, "door"); await session.run(2);
        expect(session.state("a")).toBe("Loaded");
        const inner = inCopy(session, session.actor("a"), "inner");
        expect(surface(session.actor("door")).getVariable("linkTo")).toBe(surface(inner));
        expect(told(session, "door")).toEqual([keyOf(inner), true]);
        sees(session); await session.run(13);
        expect(session.state("a")).toBe("Unloaded");
      }
    }, { room: room() });
  });

  it("brings the Scene back as the player comes near, and an actor goes through only once it is there", async () => {
    const walker = createActor("walker", "walker", { transform: at([0, 0, -10]) });
    await play([player(-5000), walker, portal("door", 0), stream("a", 90_000)], async (session) => {
      await linked(session);
      const { actor, run, move, state } = session, step = async (z: number) => { actor("walker").transform.position.z = z; await run(1); };
      await step(10);
      expect(actor("walker").transform.position.x).toBeCloseTo(0);
      await step(-10);
      move(-301); await run(2);
      expect(state("a")).toBe("Unloaded");
      move(-299); await run(2);
      expect(state("a")).toBe("Loaded");
      await step(10);
      expect(actor("walker").transform.position.x).toBeCloseTo(90_000);
    }, { room: room() });
  });

  it("remembers the way back that a script gave the copy's own Portal, unless Begin Play links it itself", async () => {
    await play([player(-5000), portal("door", 0), portal("other", 500), stream("a", 90_000)], async (session) => {
      const { actor, run, runtime } = session, holder = actor("a");
      sees(session, "door");
      await runtime.loadSceneStream(holder); await run(1);
      link(session, actor("door"), inCopy(session, holder, "inner"));
      link(session, inCopy(session, holder, "inner"), actor("door"));
      for (let visit = 0; visit < 2; visit++) {
        await run(1);
        await runtime.unloadSceneStream(holder);
        sees(session); await run(1);
        sees(session, "door"); await run(2);
        expect(surface(inCopy(session, holder, "inner")).getVariable("linkTo")).toBe(surface(actor("door")));
      }
      link(session, inCopy(session, holder, "inner"), null);
      await runtime.unloadSceneStream(holder);
      sees(session); await run(1);
      sees(session, "door"); await run(2);
      expect(surface(inCopy(session, holder, "inner")).getVariable("linkTo")).toBeNull();
    }, { room: room() });
  });

  it("keeps two copies of one Scene apart", async () => {
    await play([player(-5000), portal("door", 0), portal("gate", 1000), stream("a", 90_000), stream("b", 95_000)], async (session) => {
      await linked(session, "door", "a");
      await linked(session, "gate", "b");
      sees(session, "gate"); await session.run(2);
      expect([session.state("a"), session.state("b")]).toEqual(["Unloaded", "Loaded"]);
      expect(told(session, "gate")).toEqual([keyOf(inCopy(session, session.actor("b"), "inner")), true]);
      expect(told(session, "door")).toEqual([null, false]);
    }, { room: room() });
  });

  it("finds its way through a Scene inside a Scene, one after the other", async () => {
    await play([player(-5000), portal("door", 0), stream("a", 90_000, { sceneGuid: "hall" })], async (session) => {
      const { actor, run, runtime, state } = session, outer = actor("a");
      sees(session, "door");
      await runtime.loadSceneStream(outer); await run(1);
      const nested = () => inCopy(session, outer, "nested");
      await runtime.loadSceneStream(nested()); await run(1);
      link(session, actor("door"), inCopy(session, nested(), "inner")); await run(1);
      await runtime.unloadSceneStream(outer);
      sees(session); await run(2);
      sees(session, "door"); await run(4);
      expect(state("a")).toBe("Loaded");
      expect(told(session, "door")).toEqual([keyOf(inCopy(session, nested(), "inner")), true]);
    }, { room: room(), hall: sceneOf([stream("nested", 0)]) });
  });

  it.each([
    ["a script unlinks it", (session: Session) => link(session, session.actor("door"), null)],
    ["the Scene Streaming actor is gone", ({ world }: Session) => world.destroyActor("a")],
    ["that streams another Scene", ({ actor }: Session) => actor("a").components[0]!.setVariable("sceneGuid", "elsewhere")],
  ])("leads nowhere once %s", async (_when, change) => {
    await play([player(-5000), portal("door", 0), stream("a", 90_000)], async (session) => {
      await linked(session);
      change(session);
      sees(session, "door"); await session.run(3);
      expect(told(session, "door")).toEqual([null, undefined]);
      expect(session.loads()).toHaveLength(1);
    }, { room: room(), elsewhere: room() });
  });

  it("stays closed, and says so once, when its Scene no longer has the Portal", async () => {
    const changing = room();
    await play([player(-5000), portal("door", 0), stream("a", 90_000)], async (session) => {
      await linked(session);
      changing.actors = [];
      sees(session, "door"); await session.run(5);
      expect(told(session, "door")).toEqual([null, undefined]);
      expect(session.commands.filter((command) => command.type === "log" && command.category === "Portal")).toHaveLength(1);
    }, { room: changing });
  });

  it("waits for its own Scene only, also where it stands in a neighbour's box", async () => {
    // The rooms stand wall to wall, and the door in the wall between them.
    await play([player(-5000), portal("door", 0), stream("a", 90_000), stream("b", 90_100)], async (session) => {
      await linked(session);
      sees(session, "door"); await session.run(3);
      expect(told(session, "door")).toEqual([keyOf(inCopy(session, session.actor("a"), "inner")), true]);
      expect([session.state("a"), session.state("b")]).toEqual(["Loaded", "Unloaded"]);
    }, { room: sceneOf([portal("inner", 50)]) });
  });

  describe("that is chosen in the Inspector", () => {
    const into = (actorId: string, streamingActorId = "a") => ({ $sceneValue: "streamedReference", streamingActorId, streamedActor: actorId, streamedComponent: `${actorId}-surface` });
    const linkedPortal = (id: string, x: number, linkTo: unknown, properties = {}): SerializedActor => {
      const made = portal(id, x);
      Object.assign(made.components[0]!.properties, { linkTo, ...properties });
      return made;
    };
    const back = (session: Session, id = "inner") => surface(inCopy(session, session.actor("a"), id)).getVariable("linkTo");

    it("brings a Scene that was never there, leads into it, and back out of it", async () => {
      await play([player(-5000), linkedPortal("door", 0, into("inner")), stream("a", 90_000)], async (session) => {
        const { actor, run, state } = session;
        expect(told(session, "door")).toEqual([null, false]);
        expect(surface(actor("door")).getVariable("linkTo")).toBeNull();
        for (let visit = 0; visit < 2; visit++) {
          sees(session, "door"); await run(2);
          expect(told(session, "door")).toEqual([keyOf(inCopy(session, actor("a"), "inner")), true]);
          expect(back(session)).toBe(surface(actor("door")));
          sees(session); await run(13);
          expect(state("a")).toBe("Unloaded");
        }
      }, { room: room() });
    });

    it("leads back only with Link Back on, and not from a Portal that leads elsewhere by itself", async () => {
      await play([player(-5000), linkedPortal("door", 0, into("inner"), { linkBack: false }), linkedPortal("gate", 1000, into("busy")), stream("a", 90_000)], async (session) => {
        sees(session, "door"); await session.run(2);
        expect(back(session)).toBeNull();
        expect(back(session, "busy")).toBe(surface(inCopy(session, session.actor("a"), "inner")));
      }, { room: sceneOf([portal("inner", 0), portal("busy", 500, "inner")]) });
    });

    it.each([["before the first visit", 0], ["after one", 1]])("rests while the Scene Streaming actor has another Target Scene, set %s", async (_when, visits) => {
      await play([player(-5000), linkedPortal("door", 0, into("inner")), stream("a", 90_000)], async (session) => {
        const { actor, run, state } = session, target = (guid: string) => actor("a").components[0]!.setVariable("sceneGuid", guid);
        const visit = async () => { sees(session, "door"); await run(3); const seen = state("a"); sees(session); await run(13); return seen; };
        for (let index = 0; index < visits; index++) expect(await visit()).toBe("Loaded");
        target("elsewhere");
        expect(await visit()).toBe("Unloaded");
        expect(told(session, "door")).toEqual([null, undefined]);
        target("room");
        expect(await visit()).toBe("Loaded");
        expect(session.commands.filter((command) => command.type === "log" && command.category === "Portal")).toEqual([]);
      }, { room: room(), elsewhere: room() });
    });

    it("gives way to a script's Link Portal for good", async () => {
      await play([player(-5000), linkedPortal("door", 0, into("inner")), portal("home", 3000), stream("a", 90_000)], async (session) => {
        link(session, session.actor("door"), session.actor("home"));
        link(session, session.actor("door"), null);
        sees(session, "door"); await session.run(3);
        expect(session.loads()).toEqual([]);
        expect(told(session, "door")).toEqual([null, undefined]);
      }, { room: room() });
    });

    it("works from inside a streamed Scene into one that this streams", async () => {
      await play([player(-5000), linkedPortal("door", 0, into("way")), stream("a", 90_000, { sceneGuid: "hall" })], async (session) => {
        sees(session, "door"); await session.run(2);
        const way = inCopy(session, session.actor("a"), "deep"), nested = inCopy(session, session.actor("a"), "nested");
        session.runtime.applyPortalsInView([["door/door-surface", 1], [keyOf(way), 1]]); await session.run(3);
        expect(surface(way).getVariable("linkTo")).toBe(surface(inCopy(session, nested, "inner")));
      }, { room: room(), hall: sceneOf([portal("way", 0), linkedPortal("deep", 500, into("inner", "nested")), stream("nested", 40_000)]) });
    });

    it("stays closed and warns once for a Portal that its Scene does not have", async () => {
      await play([player(-5000), linkedPortal("door", 0, into("gone")), stream("a", 90_000)], async (session) => {
        sees(session, "door"); await session.run(4);
        expect(told(session, "door")).toEqual([null, undefined]);
        expect(session.commands.filter((command) => command.type === "log" && command.category === "Portal")).toHaveLength(1);
      }, { room: room() });
    });
  });
});
