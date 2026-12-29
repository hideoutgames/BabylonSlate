import { expect, it, vi } from "vitest";
import { Actor, ClassRegistry, EngineObject, World } from "@haptic/object-model";
import { OwnerAdmission } from "./owner-admission";

/** What holds owners back, for a test to switch. */
interface Gates { active: boolean; blocked?: boolean; loading?: boolean; readyLayers?: Set<string> }

function admission(saveBoundary: Gates) {
  const order: string[] = [];
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  const owners = new OwnerAdmission({
    world: () => world,
    stopped: () => false,
    paused: () => false,
    saveBoundaryActive: () => saveBoundary.active,
    sceneLoading: () => saveBoundary.loading === true,
    streams: () => ({ actorReady: () => true, sceneReady: () => true, loading: false, actorLoading: () => false, actorInstance: () => undefined }),
    blocks: () => ({ active: saveBoundary.blocked === true }),
    layers: () => ({ get: (guid) => ({ ready: saveBoundary.readyLayers?.has(guid) === true }) as never, running: (guid) => saveBoundary.readyLayers?.has(guid) === true, anyReady: () => false }),
    releaseAssets: (guid) => order.push(`assets:${guid}`),
    releaseScriptState: (owner: EngineObject) => order.push(`script state:${owner.guid}`),
    activateScriptState: (owner: EngineObject) => order.push(`active:${owner.guid}`),
    reportError: (error) => { throw error; },
  });
  return { owners, order, world };
}

it("releases a destroyed owner's script state whether or not its On Destroyed ran, after it ran", () => {
  const boundary = { active: false };
  const { owners, order, world } = admission(boundary);
  const [created, early, restored] = ["created", "early", "restored"].map((guid) => new Actor({ classId: "Hero", guid }));
  world.spawnActorNow(created!);
  owners.runCreation(created!, () => {});
  owners.runDestroyed(created!, () => order.push("on destroyed:created"));
  // Destroyed before its Begin Play: no On Destroyed, but bindings others made to it still go.
  owners.runDestroyed(early!, () => order.push("on destroyed:early"));
  boundary.active = true;
  owners.runDestroyed(restored!, () => order.push("on destroyed:restored"));
  expect(order).toEqual([
    "active:created",
    "assets:created", "on destroyed:created", "assets:created", "script state:created",
    "assets:early", "script state:early",
    "assets:restored", "script state:restored",
  ]);
});

it("activates an owner's scripts as it enters the world, before its creation waits, and releases them if it is destroyed before it began", () => {
  const { owners, order, world } = admission({ active: false });
  const waiting = new Actor({ classId: "Hero", guid: "waiting" });
  // Not in the World yet: its Begin Play waits, but its scripts are active.
  owners.runCreation(waiting, () => order.push("begin:waiting"));
  expect(order).toEqual(["active:waiting"]);
  owners.runDestroyed(waiting, () => order.push("on destroyed:waiting"));
  world.spawnActorNow(waiting);
  owners.flush();
  expect(order).toEqual(["active:waiting", "assets:waiting", "script state:waiting"]);
});

/** Actors of the World and of a Scene Layer and plain objects, all queued while nothing may run. */
function queued(gates: Gates, names: string[], act: (name: string) => void = () => {}) {
  const { owners, world } = admission(gates);
  const ran: string[] = [];
  for (const guid of names) {
    const owner = guid.startsWith("object") ? new EngineObject({ classId: "Object", guid })
      : new Actor({ classId: "Hero", guid, sceneLayerId: guid.startsWith("layer") ? "hud" : null });
    if (owner instanceof Actor) world.spawnActorNow(owner);
    owners.run(owner, () => { ran.push(guid); act(guid); });
  }
  return { owners, world, ran };
}

it("runs waiting owners in the order they were queued, whatever each of them waited for", () => {
  const gates: Gates = { active: false, blocked: true };
  const names = ["scene-1", "layer-1", "object-1", "scene-2", "layer-2", "object-2"];
  const { owners, ran } = queued(gates, names);
  owners.flush();
  expect(ran).toEqual([]);
  gates.blocked = false;
  gates.readyLayers = new Set(["hud"]);
  owners.flush();
  expect(ran).toEqual(names);
});

it("runs only what waits behind the owner that opened a gate while the queue drains; the rest runs at the next flush", () => {
  const gates: Gates = { active: false, blocked: true, loading: true };
  const { owners, ran } = queued(gates, ["scene-1", "object-1", "layer-1", "scene-2", "object-2"], (name) => {
    if (name === "object-1") gates.loading = false;
  });
  gates.blocked = false;
  owners.flush();
  expect(ran).toEqual(["object-1", "scene-2", "object-2"]);
  owners.flush();
  expect(ran).toEqual(["object-1", "scene-2", "object-2", "scene-1"]);
  gates.readyLayers = new Set(["hud"]);
  owners.flush();
  expect(ran.at(-1)).toBe("layer-1");
});

it("runs what joins the queue while it drains", () => {
  const gates: Gates = { active: false, blocked: true };
  const { owners, world, ran } = queued(gates, ["scene-1", "scene-2"], (name) => {
    if (name !== "scene-2") return;
    // Its own Begin Play blocks the simulation for a moment, as a blocking load does.
    gates.blocked = true;
    owners.run(world.findActor("scene-1")!, () => ran.push("scene-1 again"));
    gates.blocked = false;
  });
  gates.blocked = false;
  owners.flush();
  expect(ran).toEqual(["scene-1", "scene-2", "scene-1 again"]);
});

it("does not visit the actors a loading Scene holds back, however many of them each spawn's flush finds", () => {
  const gates: Gates = { active: false, loading: true };
  const names = Array.from({ length: 50 }, (_, index) => `scene-${index}`);
  const { owners, ran } = queued(gates, names);
  const visits = vi.spyOn(owners, "canRun");
  owners.flush();
  expect(visits).not.toHaveBeenCalled();
  gates.loading = false;
  owners.flush();
  expect(ran).toEqual(names);
});

it("does not visit the actors a tick phase spawned until they enter the World", () => {
  const { owners, order, world } = admission({ active: false });
  const spawned = Array.from({ length: 50 }, (_, index) => new Actor({ classId: "Hero", guid: `spawned-${index}` }));
  const visits = vi.spyOn(owners, "canRun");
  for (const actor of spawned) owners.run(actor, () => order.push(actor.guid));
  visits.mockClear();
  owners.flush();
  expect(visits).not.toHaveBeenCalled();
  world.spawnActorNow(spawned[1]!);
  owners.flush();
  expect(order).toEqual(["spawned-1"]);
  for (const actor of spawned) if (actor !== spawned[1]) world.spawnActorNow(actor);
  owners.flush();
  expect(order).toEqual(["spawned-1", ...spawned.filter((actor) => actor !== spawned[1]).map(({ guid }) => guid)]);
});
