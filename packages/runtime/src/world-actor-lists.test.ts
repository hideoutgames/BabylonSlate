import { describe, expect, it } from "vitest";
import { ClassRegistry, World, type Actor } from "@haptic/object-model";
import { createSeededRng } from "@haptic/core";
import { physicsParticipantActors } from "./physics-preparation";
import { actorsOfClass, componentsOfClass } from "./script-class-queries";
import { componentOwners, worldComponentIndex } from "./world-component-index";
import { sceneLayerActors } from "./world-layer-index";

const CLASSES = ["MeshComponent", "RigidBodyComponent", "AudioComponent", "Probe"];

function newWorld(): World {
  return new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
}

function spawn(world: World, guid: string, classIds: readonly string[] = [], classId = "Actor", sceneLayerId: string | null = null): Actor {
  const actor = world.createActor({ classId, guid, sceneLayerId });
  for (const component of classIds) actor.attachComponent(world.createComponent({ classId: component }));
  return world.spawnActorNow(actor);
}

/** What `removeComponent` does to the actor's list (`runtime-host-actors.ts`). */
function removeComponent(world: World, actor: Actor, index: number): void {
  const component = actor.components[index]!;
  component.callOnDestroyed();
  component.destroyed = true;
  actor.components.splice(index, 1);
  component.owner = null;
  world.markStructureChanged(actor);
}

describe("actor lists kept from structure changes", () => {
  it("holds what a walk of the world finds, whatever spawns, ends, gains or loses a component in between", () => {
    // The breaks: an actor listed after it ended or after losing the component, a gained one missed or out of world order,
    // and a list gone unread through many changes answering with its old actors.
    for (let seed = 1; seed <= 6; seed++) {
      const world = newWorld(), rng = createSeededRng(seed);
      const pick = (count: number) => Math.floor(rng.nextFloat() * count);
      const some = () => CLASSES.filter(() => rng.nextFloat() < 0.4);
      let next = 0;
      for (let step = 0; step < 800; step++) {
        const actors = world.getActors();
        const actor = actors[pick(actors.length)];
        switch (pick(actors.length < 40 ? 4 : 6)) {
          case 0: case 1: spawn(world, `actor-${next++}`, some(), `Class${pick(3)}`, rng.nextFloat() < 0.4 ? `layer-${pick(2)}` : null); break;
          case 2: actor?.attachComponent(world.createComponent({ classId: CLASSES[pick(CLASSES.length)]! })); break;
          case 3: if (actor && actor.components.length > 0) removeComponent(world, actor, pick(actor.components.length)); break;
          default: if (actor) { world.destroyActorInstance(actor); world.flushPending(); }
        }
        // Every list is read often, except one read rarely, whose changes gather.
        const live = world.getActors();
        for (const classId of CLASSES) {
          if (classId === "Probe" && step % 397 !== 0) continue;
          expect(componentOwners(world, classId)).toEqual(live.filter((entry) => entry.components.some((component) => component.classId === classId)));
        }
        if (step % 5 !== 0) continue;
        expect([...worldComponentIndex(world).classIds()].sort()).toEqual([...new Set(live.flatMap((entry) => entry.components.map((component) => component.classId)))].sort());
        expect(physicsParticipantActors(world)).toEqual(live.filter((entry) => entry.components.some((component) => component.classId === "MeshComponent" || component.classId === "RigidBodyComponent")));
        expect(sceneLayerActors(world, "layer-0")).toEqual(live.filter((entry) => entry.sceneLayerId === "layer-0"));
        expect(worldComponentIndex(world).ownersOfAny("test", ["AudioComponent", "RigidBodyComponent"]))
          .toEqual(live.filter((entry) => entry.components.some((component) => component.classId === "AudioComponent" || component.classId === "RigidBodyComponent")));
        expect(actorsOfClass(world, undefined, "Class1")).toEqual(live.filter((entry) => entry.classId === "Class1"));
      }
    }
  });

  it("answers with the same array until one of its own actors joins or leaves", () => {
    // The break: a bullet's spawn or end that makes every reader of every list walk the whole world again.
    const world = newWorld();
    const lamp = spawn(world, "lamp", ["AudioComponent"]);
    spawn(world, "button", ["Probe"], "SceneLayerActor", "layer");
    const audio = componentOwners(world, "AudioComponent"), hud = sceneLayerActors(world, "layer"), layers = world.layerStructureRevision;
    for (let index = 0; index < 200; index++) {
      const bullet = spawn(world, `bullet-${index}`, ["MeshComponent"]);
      expect(componentOwners(world, "MeshComponent")).toEqual([bullet]);
      world.destroyActorInstance(bullet);
      world.flushPending();
    }
    expect(componentOwners(world, "MeshComponent")).toEqual([]);
    expect(componentOwners(world, "AudioComponent")).toBe(audio);
    expect(sceneLayerActors(world, "layer")).toBe(hud);
    expect(world.layerStructureRevision).toBe(layers);
    lamp.attachComponent(world.createComponent({ classId: "MeshComponent" }));
    expect(componentOwners(world, "AudioComponent")).toBe(audio);
    expect(componentOwners(world, "MeshComponent")).toEqual([lamp]);
    // A list in hand keeps its actors.
    world.destroyActorInstance(lamp);
    world.flushPending();
    expect(audio).toEqual([lamp]);
    expect(componentOwners(world, "AudioComponent")).toEqual([]);
  });

  it("reads every actor again after a change that names none", () => {
    const world = newWorld();
    const actor = spawn(world, "actor", ["Probe"]);
    expect(componentOwners(world, "Probe")).toEqual([actor]);
    actor.components.length = 0;
    world.markStructureChanged();
    expect(componentOwners(world, "Probe")).toEqual([]);
  });

  it("resolves a queried Class's subclasses again only when a class in use appears or goes", () => {
    const registry = new ClassRegistry();
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: registry });
    let asked = 0;
    const isA = registry.isA.bind(registry);
    registry.isA = (classId, ancestor) => (asked++, isA(classId, ancestor));
    const first = spawn(world, "first", ["MeshComponent"], "Actor");
    expect(actorsOfClass(world, registry, "Vehicle")).toEqual([]);
    expect(componentsOfClass(world, registry, "Wheel", null)).toBeNull();
    // Spawning asks about the actor's own class; the queries that follow ask nothing.
    const second = spawn(world, "second", ["MeshComponent"], "Actor");
    asked = 0;
    expect(actorsOfClass(world, registry, "Vehicle")).toEqual([]);
    expect(componentsOfClass(world, registry, "Wheel", null)).toBeNull();
    expect(asked).toBe(0);
    expect(actorsOfClass(world, registry, "Actor")).toEqual([first, second]);
    // A new class in use is looked at once.
    const third = spawn(world, "third", ["Wheel"], "Vehicle");
    expect(actorsOfClass(world, registry, "Vehicle")).toEqual([third]);
    expect(componentsOfClass(world, registry, "Wheel", null)).toBe(third.components[0]);
  });

  it("advances the layers' revision with a layer's own actors and with a parent's, which one may be under", () => {
    const world = newWorld();
    const revisions: number[] = [];
    const advanced = (change: () => void) => { const before = world.layerStructureRevision; change(); revisions.push(world.layerStructureRevision - before); return revisions.at(-1)! > 0; };
    const carrier = spawn(world, "carrier");
    expect(advanced(() => spawn(world, "crate", ["MeshComponent"]))).toBe(false);
    let element!: Actor;
    expect(advanced(() => { element = spawn(world, "element", [], "SceneLayerActor", "layer"); })).toBe(true);
    expect(advanced(() => element.attachComponent(world.createComponent({ classId: "Probe" })))).toBe(true);
    expect(advanced(() => element.setVariable("parentId", carrier.guid))).toBe(true);
    expect(advanced(() => { world.destroyActorInstance(carrier); world.flushPending(); })).toBe(true);
    expect(advanced(() => { element.sceneLayerId = null; })).toBe(true);
    expect(sceneLayerActors(world, "layer")).toEqual([]);
  });

  it("keeps one answer to a query, whichever classes come into use and go", () => {
    // The break: an answer kept for every set of classes that were ever in use together, with all the actors in it.
    const registry = new ClassRegistry(), rng = createSeededRng(3), KINDS = 6;
    registry.register({ id: "Enemy", parentClassId: "Actor", kind: "actor", variables: [], implementedInterfaces: [] });
    for (let kind = 0; kind < KINDS; kind++) registry.register({ id: `Enemy${kind}`, parentClassId: "Enemy", kind: "actor", variables: [], implementedInterfaces: [] });
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: registry });
    for (let step = 0; step < 600; step++) {
      const actors = world.getActors();
      if (actors.length < 5 || rng.nextFloat() < 0.5) spawn(world, `enemy-${step}`, [], `Enemy${Math.floor(rng.nextFloat() * KINDS)}`);
      else { world.destroyActorInstance(actors[Math.floor(rng.nextFloat() * actors.length)]!); world.flushPending(); }
      expect(actorsOfClass(world, registry, "Enemy")).toEqual(world.getActors());
    }
    const { merged } = worldComponentIndex(world) as unknown as { merged: Record<"owned" | "classed", Map<string, { actors: readonly Actor[] }>> };
    expect([...merged.classed.keys()]).toEqual(["Enemy"]);
    expect(merged.owned.size).toBe(0);
  });
});
