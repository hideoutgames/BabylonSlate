import { describe, expect, it } from "vitest";
import { ClassRegistry } from "./class-registry";
import {
  GameInstance,
  Scene,
  SceneStreamingActor,
  type Actor,
  type GameSubsystem,
  type SceneSubsystemHooks,
  type Subsystem,
  type TickContext,
} from "./objects";
import { TICK_PHASES } from "./tick";
import { DuplicateActorGuidError, World } from "./world";
import { createWorldSnapshot, stringifyWorldSnapshot } from "./snapshot";

function createTestWorld(seed = 1) {
  let n = 0;
  const registry = new ClassRegistry();
  const world = new World({
    seed,
    dt: 1 / 60,
    classRegistry: registry,
    guidFactory: () => `id-${++n}`,
  });
  world.setGameInstance(
    new GameInstance({
      classId: "GameInstance",
      guid: "gi",
      variables: { score: 0 },
      hooks: {
        onTick: (self) => {
          self.setVariable("score", Number(self.getVariable("score")) + 1);
        },
      },
    }),
  );
  return world;
}

describe("World tick", () => {
  it("runs phases in deterministic order including empty physics", () => {
    const phases: string[] = [];
    let n = 0;
    const world = new World({
      seed: 7,
      dt: 0.016,
      classRegistry: new ClassRegistry(),
      guidFactory: () => `g-${++n}`,
      onPhase: (phase) => {
        phases.push(phase);
      },
    });
    world.setGameInstance(
      new GameInstance({ classId: "GameInstance", guid: "gi" }),
    );
    world.tick();
    expect(phases).toEqual([...TICK_PHASES]);
  });

  it("ticks GameInstance, then actors in spawn order, then components", () => {
    const order: string[] = [];
    const world = createTestWorld();
    const a1 = world.createActor({
      classId: "Actor",
      hooks: { onTick: () => order.push("a1") },
    });
    const a2 = world.createActor({
      classId: "Actor",
      hooks: { onTick: () => order.push("a2") },
    });
    const c1 = world.createComponent({
      classId: "MeshComponent",
      hooks: { onTick: () => order.push("c1") },
    });
    a1.attachComponent(c1);
    world.spawnActorNow(a1);
    world.spawnActorNow(a2);
    world.gameInstance = new GameInstance({
      classId: "GameInstance",
      guid: "gi",
      hooks: { onTick: () => order.push("gi") },
    });
    world.tick();
    expect(order).toEqual(["gi", "a1", "a2", "c1"]);
  });

  it("ticks Tickable Object objects after components and before physics, in creation order, until destroyed", () => {
    const order: string[] = [];
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry(), onPhysics: () => { order.push("physics"); } });
    const actor = world.createActor({ classId: "Actor", hooks: { onTick: () => { order.push("actor"); } } });
    actor.attachComponent(world.createComponent({ classId: "ActorComponent", hooks: { onTick: () => { order.push("component"); } } }));
    world.spawnActorNow(actor);
    const late = world.createObject({ classId: "Object", hooks: { onTick: () => { order.push("late"); } } });
    const first = world.createObject({ classId: "Object", hooks: { onTick: () => {
      order.push("first");
      // Added during the phase: it ticks from the next tick.
      world.addTickingObject(late);
    } } });
    const second = world.createObject({ classId: "Object", hooks: { onTick: () => { order.push("second"); } } });
    world.addTickingObject(first);
    world.addTickingObject(second);
    world.addTickingObject(first);
    world.tick();
    expect(order).toEqual(["actor", "component", "first", "second", "physics"]);

    order.length = 0;
    second.destroyed = true;
    world.tick();
    expect(order).toEqual(["actor", "component", "first", "late", "physics"]);
  });

  it("ticks only what ticks on pause while the game is paused: no subsystems, Tickable Objects or physics", () => {
    const order: string[] = [];
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry(), onPhysics: () => { order.push("physics"); } });
    world.setGameInstance(new GameInstance({ classId: "GameInstance", guid: "gi", hooks: { onTick: () => { order.push("gi"); } } }));
    const actor = (name: string, options: { sceneLayerId?: string; tickOnPause?: boolean } = {}) => {
      const created = world.createActor({ classId: "Actor", sceneLayerId: options.sceneLayerId ?? null, hooks: { onTick: () => { order.push(name); } } });
      created.tickOnPause = options.tickOnPause === true;
      created.attachComponent(world.createComponent({ classId: "ActorComponent", hooks: { onTick: () => { order.push(`${name} component`); } } }));
      world.spawnActorNow(created);
      return created;
    };
    const pausingLayer = world.createSceneLayer({ assetGuid: "menu-layer", zOrder: 0, tickOnPause: true });
    const plainLayer = world.createSceneLayer({ assetGuid: "hud-layer", zOrder: 1 });
    actor("player");
    actor("menu", { tickOnPause: true });
    actor("menu row", { sceneLayerId: pausingLayer.guid });
    actor("health bar", { sceneLayerId: plainLayer.guid });
    world.addTickingObject(world.createObject({ classId: "Object", hooks: { onTick: () => { order.push("object"); } } }));

    world.gamePaused = true;
    world.tick();
    expect(order).toEqual(["menu", "menu row", "menu component", "menu row component"]);

    order.length = 0;
    world.gameInstance!.tickOnPause = true;
    world.tick();
    expect(order).toEqual(["gi", "menu", "menu row", "menu component", "menu row component"]);

    order.length = 0;
    world.gamePaused = false;
    world.tick();
    expect(order).toEqual([
      "gi", "player", "menu", "menu row", "health bar",
      "player component", "menu component", "menu row component", "health bar component", "object", "physics",
    ]);
  });

  it("hands every phase of a tick one context and builds a new one for the next tick", () => {
    const seen: Array<{ phase: string; ctx: TickContext }> = [];
    const world = new World({
      seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry(),
      onPhysics: (ctx) => { seen.push({ phase: "physics", ctx }); },
    });
    world.setInputProvider({ isActionHeld: (action) => action === "Jump" });
    world.setGameInstance(new GameInstance({ classId: "GameInstance", hooks: { onTick: (_self, ctx) => { seen.push({ phase: "gi", ctx }); } } }));
    const actor = world.createActor({ classId: "Actor", hooks: { onTick: (_self, ctx) => { seen.push({ phase: "actor", ctx }); } } });
    actor.attachComponent(world.createComponent({ classId: "ActorComponent", hooks: { onTick: (_self, ctx) => { seen.push({ phase: "component", ctx }); } } }));
    world.spawnActorNow(actor);
    world.addTickingObject(world.createObject({ classId: "Object", hooks: { onTick: (_self, ctx) => { seen.push({ phase: "object", ctx }); } } }));

    world.tick();
    const first = seen.splice(0);
    expect(first.map((entry) => entry.phase)).toEqual(["gi", "actor", "component", "object", "physics"]);
    expect(new Set(first.map((entry) => entry.ctx)).size).toBe(1);
    expect(first[0]!.ctx).toMatchObject({ dt: 1 / 60, tickIndex: 0, world });
    expect(first[0]!.ctx.isActionHeld?.("Jump")).toBe(true);

    world.tick();
    const second = seen.splice(0);
    expect(second).toHaveLength(5);
    expect(new Set(second.map((entry) => entry.ctx)).size).toBe(1);
    // A latent script keeps its tick's context, so a later tick never rewrites it.
    expect(second[0]!.ctx).not.toBe(first[0]!.ctx);
    expect(first[0]!.ctx.tickIndex).toBe(0);
    expect(second[0]!.ctx.tickIndex).toBe(1);
  });

  it("keeps Game Instance ticking while scene phases are suspended and resumes those phases later", () => {
    const order: string[] = [];
    let ready = false;
    const world = new World({
      seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry(),
      canTickScene: () => ready,
      onPhysics: () => { order.push("physics"); },
    });
    world.setGameInstance(new GameInstance({ classId: "GameInstance", hooks: { onTick: () => { order.push("gi"); } } }));
    const actor = world.createActor({ classId: "Actor", hooks: { onTick: () => { order.push("actor"); } } });
    actor.attachComponent(world.createComponent({ classId: "ActorComponent", hooks: { onTick: () => { order.push("component"); } } }));
    world.spawnActorNow(actor);
    world.tick();
    expect(order).toEqual(["gi"]);
    ready = true;
    world.tick();
    expect(order).toEqual(["gi", "gi", "actor", "component", "physics"]);
    expect(world.clock.tickIndex).toBe(2);
  });

  it.each(["gi", "actor"] as const)("stops remaining scene work when %s starts loading during the tick", (initiator) => {
    const order: string[] = [];
    let ready = true;
    const world = new World({
      seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry(),
      canTickScene: () => ready,
      onPhysics: () => { order.push("physics"); },
    });
    world.setGameInstance(new GameInstance({ classId: "GameInstance", hooks: { onTick: () => {
      order.push("gi");
      if (initiator === "gi") ready = false;
    } } }));
    const first = world.createActor({ classId: "Actor", hooks: { onTick: () => {
      order.push("actor");
      ready = false;
    } } });
    first.attachComponent(world.createComponent({ classId: "ActorComponent", hooks: { onTick: () => { order.push("component"); } } }));
    world.spawnActorNow(first);
    world.spawnActorNow(world.createActor({ classId: "Actor", hooks: { onTick: () => { order.push("sibling"); } } }));
    world.tick();
    expect(order).toEqual(initiator === "gi" ? ["gi"] : ["gi", "actor"]);
  });

  it("stops the rest of the tick when the session ends during it, without committing queued spawns", () => {
    const order: string[] = [];
    const world = new World({
      seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry(),
      onPhysics: () => { order.push("physics"); },
    });
    world.setGameInstance(new GameInstance({ classId: "GameInstance", hooks: {
      onTick: () => { order.push("gi"); },
      onGameEnd: () => { order.push("gi:end"); },
    } }));
    const first = world.createActor({ classId: "Actor", hooks: { onTick: () => {
      order.push("actor");
      world.spawnActorNow(world.createActor({ classId: "Actor", hooks: { onCreation: () => { order.push("late:init"); } } }));
      world.end();
    } } });
    first.attachComponent(world.createComponent({ classId: "ActorComponent", hooks: { onTick: () => { order.push("component"); } } }));
    world.spawnActorNow(first);
    world.spawnActorNow(world.createActor({ classId: "Actor", hooks: { onTick: () => { order.push("sibling"); } } }));
    world.tick();
    expect(order).toEqual(["gi", "actor", "gi:end"]);
    expect(world.getActors()).toHaveLength(2);
  });

  it("refuses a nested tick, which would advance the clock twice and commit spawns mid-phase", () => {
    const world = createTestWorld();
    let nested: unknown;
    world.spawnActorNow(world.createActor({ classId: "Actor", hooks: { onTick: () => {
      try {
        world.tick();
      } catch (error) {
        nested = error;
      }
    } } }));
    world.tick();
    expect(String(nested)).toMatch(/not re-entrant/);
    expect(world.clock.tickIndex).toBe(1);
    expect(world.gameInstance?.getVariable("score")).toBe(1);
    // The refused call left the World able to tick normally.
    world.tick();
    expect(world.clock.tickIndex).toBe(2);
  });

  it("refuses to attach a component to an actor being destroyed, which would never end it", () => {
    const world = createTestWorld();
    const began: string[] = [];
    let refused: unknown;
    const actor = world.createActor({ classId: "Actor", hooks: { onDestroyed: (self) => {
      try {
        self.attachComponent(world.createComponent({ classId: "ActorComponent", hooks: { onCreation: () => { began.push("late"); } } }));
      } catch (error) {
        refused = error;
      }
    } } });
    world.spawnActorNow(actor);
    world.destroyActorInstance(actor);
    world.flushPending();
    expect(String(refused)).toMatch(/destroyed actor/);
    expect(began).toEqual([]);
    expect(actor.components).toEqual([]);
  });

  it("cancels spawns still queued for a destroyed SceneLayer and keeps SceneLayer guids unique", () => {
    const world = createTestWorld();
    const began: string[] = [];
    world.createSceneLayer({ guid: "hud", assetGuid: "overlay", zOrder: 0 });
    expect(() => world.createSceneLayer({ guid: "hud", assetGuid: "overlay", zOrder: 1 })).toThrow(/already uses this guid/);
    expect(world.getSceneLayers()).toHaveLength(1);
    const queued = world.spawnActor(world.createActor({ classId: "Actor", guid: "queued", sceneLayerId: "hud", hooks: {
      onCreation: () => { began.push("queued"); },
    } }));
    world.destroySceneLayer("hud");
    world.flushPending();
    expect(began).toEqual([]);
    expect(queued.destroyed).toBe(true);
    expect(world.getActors()).toEqual([]);
    // The layer's guid and its cancelled actor's guid are free again.
    world.createSceneLayer({ guid: "hud", assetGuid: "overlay", zOrder: 0 });
    world.spawnActorNow(world.createActor({ classId: "Actor", guid: "queued", sceneLayerId: "hud" }));
    expect(world.findActor("queued")?.destroyed).toBe(false);
  });

  it("cleans up only the owned actor when a later actor reuses its guid", () => {
    const world = createTestWorld();
    const old = world.createActor({ classId: "Actor", guid: "same" });
    world.spawnActorNow(old);
    world.destroyActorInstance(old);
    world.flushPending();
    const replacement = world.createActor({ classId: "Actor", guid: "same" });
    world.spawnActor(replacement);
    world.flushPending();
    // A stale cleanup of the predecessor never reaches its successor.
    world.destroyActorInstance(old);
    world.flushPending();
    expect(old.destroyed).toBe(true);
    expect(world.getActors()).toEqual([replacement]);
    expect(replacement.destroyed).toBe(false);
    expect(world.findActor("same")).toBe(replacement);
  });

  it("makes committed actors discoverable before creation hooks and removes them before destruction hooks", () => {
    const world = createTestWorld();
    const visibility: Array<[string, boolean]> = [];
    const actor = world.createActor({
      classId: "Actor",
      guid: "actor",
      hooks: {
        onCreation: (self) => {
          visibility.push(["actor-created", world.findActor(self.guid) === self]);
        },
        onDestroyed: (self) => {
          visibility.push(["actor-destroyed", world.findActor(self.guid) !== undefined]);
        },
      },
    });
    actor.attachComponent(world.createComponent({
      classId: "ActorComponent",
      hooks: {
        onCreation: () => {
          visibility.push(["component-created", world.findActor("actor") === actor]);
        },
        onDestroyed: () => {
          visibility.push(["component-destroyed", world.findActor("actor") !== undefined]);
        },
      },
    }));
    world.spawnActor(actor);
    expect(world.findActor("actor")).toBeUndefined();
    world.flushPending();
    expect(world.findActor("actor")).toBe(actor);
    world.destroyActor("actor");
    expect(world.findActor("actor")).toBe(actor);
    world.flushPending();
    expect(world.findActor("actor")).toBeUndefined();
    expect(visibility).toEqual([
      ["actor-created", true],
      ["component-created", true],
      ["component-destroyed", false],
      ["actor-destroyed", false],
    ]);
  });

  it("refuses to spawn an actor whose guid a live actor holds, until its destruction commits", () => {
    const world = createTestWorld();
    const events: string[] = [];
    const first = world.createActor({ classId: "Actor", guid: "shared" });
    world.spawnActorNow(first);
    const second = world.createActor({ classId: "Enemy", guid: "shared", hooks: { onCreation: () => { events.push("created"); } } });
    expect(() => world.spawnActorNow(second)).toThrow(DuplicateActorGuidError);
    expect(() => world.spawnActor(second)).toThrow('Cannot spawn Enemy actor "shared": a live Actor actor already uses this guid.');
    // A queued destruction keeps the predecessor live until it commits.
    world.destroyActor("shared");
    expect(() => world.spawnActorNow(second)).toThrow(DuplicateActorGuidError);
    world.flushPending();
    expect(events).toEqual([]);
    world.spawnActorNow(second);
    expect(events).toEqual(["created"]);
    expect(world.getActors()).toEqual([second]);
    expect(world.findActor("shared")).toBe(second);
  });

  it("reserves a queued spawn's guid until the spawn commits or is cancelled", () => {
    const world = createTestWorld();
    const queued = world.createActor({ classId: "Actor", guid: "queued" });
    world.spawnActor(queued);
    const rival = world.createActor({ classId: "Actor", guid: "queued" });
    expect(() => world.spawnActorNow(rival)).toThrow(DuplicateActorGuidError);
    expect(() => world.spawnActor(rival)).toThrow(DuplicateActorGuidError);
    world.destroyActorInstance(queued);
    world.spawnActor(rival);
    world.flushPending();
    expect(world.getActors()).toEqual([rival]);
    expect(queued.destroyed).toBe(true);
  });

  it("keeps a ready SceneLayer ticking when Game Instance starts loading the world scene", () => {
    const events: string[] = [];
    let worldReady = true;
    const world = new World({
      seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry(),
      canTickActor: (actor) => actor.sceneLayerId === "global" || worldReady,
    });
    world.setGameInstance(new GameInstance({ classId: "GameInstance", hooks: { onTick: () => {
      events.push("gi");
      worldReady = false;
    } } }));
    for (const [name, layer] of [["world", null], ["overlay", "global"]] as const) {
      const actor = world.createActor({ classId: "Actor", sceneLayerId: layer,
        hooks: { onTick: () => { events.push(name); } } });
      actor.attachComponent(world.createComponent({ classId: "ActorComponent",
        hooks: { onTick: () => { events.push(`${name}-component`); } } }));
      world.spawnActorNow(actor);
    }
    world.tick();
    world.tick();
    expect(events).toEqual(["gi", "overlay", "overlay-component", "gi", "overlay", "overlay-component"]);
  });

  it("rechecks an owner's readiness between component callbacks without blocking a ready sibling layer", () => {
    const events: string[] = [];
    const ready = new Set(["first", "second"]);
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry(),
      canTickActor: (actor) => ready.has(actor.sceneLayerId!) });
    for (const layer of ["first", "second"]) {
      const actor = world.createActor({ classId: "Actor", sceneLayerId: layer });
      for (const index of [1, 2]) actor.attachComponent(world.createComponent({ classId: "ActorComponent",
        hooks: { onTick: () => {
          events.push(`${layer}-${index}`);
          if (layer === "first") ready.delete(layer);
        } } }));
      world.spawnActorNow(actor);
    }
    world.tick();
    expect(events).toEqual(["first-1", "second-1", "second-2"]);
  });

  it("ticks the hooks after components without one, rechecking admission before each", () => {
    const events: string[] = [];
    const blocked = new Set<string>();
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry(),
      canTickActor: (actor) => !blocked.has(actor.guid) });
    const plain = () => world.createComponent({ classId: "ActorComponent" });
    const ticking = (name: string, block?: string) => world.createComponent({ classId: "ActorComponent",
      hooks: { onTick: () => {
        events.push(name);
        if (block) blocked.add(block);
      } } });
    const first = world.createActor({ classId: "Actor", guid: "first" });
    for (const component of [plain(), ticking("first-1", "first"), plain(), ticking("first-2")]) first.attachComponent(component);
    world.spawnActorNow(first);
    world.spawnActorNow(world.createActor({ classId: "Actor", guid: "idle" }));
    const second = world.createActor({ classId: "Actor", guid: "second", hooks: { onTick: () => { events.push("second"); } } });
    for (const component of [plain(), plain(), ticking("second-1"), plain(), ticking("second-2")]) second.attachComponent(component);
    world.spawnActorNow(second);
    world.tick();
    // first-1 blocks its own actor, so first-2 never runs; the actors and components without hooks run nothing.
    expect(events).toEqual(["second", "first-1", "second-1", "second-2"]);
  });

  it("discards cancelled actor preparation without running queued lifecycle hooks", () => {
    const world = createTestWorld();
    const events: string[] = [];
    const actor = world.createActor({ classId: "Actor", hooks: {
      onCreation: () => { events.push("created"); },
      onDestroyed: () => { events.push("destroyed"); },
    } });
    const component = world.createComponent({ classId: "ActorComponent", hooks: {
      onCreation: () => { events.push("component-created"); },
      onDestroyed: () => { events.push("component-destroyed"); },
    } });
    actor.attachComponent(component);
    world.spawnActor(actor);
    world.destroyActorInstance(actor);
    world.flushPending();
    expect(events).toEqual([]);
    expect(world.getActors()).toHaveLength(0);
    expect(actor.destroyed).toBe(true);
    expect(component.owner).toBeNull();
    expect(world.findActor(actor.guid)).toBeUndefined();
  });

  it("defers mid-tick destroy so siblings still tick", () => {
    const order: string[] = [];
    const world = createTestWorld();
    const a1 = world.createActor({
      classId: "Actor",
      hooks: {
        onTick: (self) => {
          order.push("a1");
          world.destroyActor(self.guid);
        },
      },
    });
    const a2 = world.createActor({
      classId: "Actor",
      hooks: { onTick: () => order.push("a2") },
    });
    world.spawnActorNow(a1);
    world.spawnActorNow(a2);
    world.tick();
    expect(order).toEqual(["a1", "a2"]);
    expect(world.getActors().map((a) => a.guid)).toEqual([a2.guid]);
  });

  it("defers mid-tick spawnActorNow until after the phase", () => {
    const order: string[] = [];
    const world = createTestWorld();
    const a1 = world.createActor({
      classId: "Actor",
      hooks: {
        onTick: () => {
          order.push("a1");
          const child = world.createActor({
            classId: "Actor",
            hooks: { onTick: () => order.push("child") },
          });
          world.spawnActorNow(child);
        },
      },
    });
    world.spawnActorNow(a1);
    world.tick();
    // Child must not tick in the same actors phase it was spawned.
    expect(order).toEqual(["a1"]);
    expect(world.getActors()).toHaveLength(2);
    world.tick();
    expect(order).toEqual(["a1", "a1", "child"]);
  });

  it("applies inherited variable defaults and interfaces from the class registry", () => {
    const world = createTestWorld();
    world.classRegistry.register({
      id: "Enemy",
      parentClassId: "Actor",
      kind: "actor",
      variables: [
        { name: "health", type: "float", defaultValue: 100 },
        { name: "speed", type: "float", defaultValue: 1 },
      ],
      implementedInterfaces: ["iface-damageable"],
    });
    const actor = world.createActor({ classId: "Enemy" });
    expect(actor.getVariable("$health")).toBe(100);
    expect(actor.getVariable("$speed")).toBe(1);
    expect(actor.implementedInterfaces).toEqual(["iface-damageable"]);
  });

  it("lets caller variables and interfaces override class defaults", () => {
    const world = createTestWorld();
    world.classRegistry.register({
      id: "Enemy",
      parentClassId: "Actor",
      kind: "actor",
      variables: [{ name: "health", type: "float", defaultValue: 100 }],
      implementedInterfaces: ["iface-damageable"],
    });
    const actor = world.createActor({
      classId: "Enemy",
      variables: { $health: 50, tag: "elite" },
      implementedInterfaces: ["iface-stunned"],
    });
    expect(actor.getVariable("$health")).toBe(50);
    expect(actor.getVariable("tag")).toBe("elite");
    expect(actor.implementedInterfaces).toEqual(["iface-stunned"]);
  });

  it("applies inherited component variable defaults", () => {
    const world = createTestWorld();
    world.classRegistry.register({
      id: "HealthComponent",
      parentClassId: "ActorComponent",
      kind: "component",
      variables: [{ name: "max", type: "float", defaultValue: 10 }],
      implementedInterfaces: [],
    });
    const component = world.createComponent({ classId: "HealthComponent" });
    expect(component.getVariable("$max")).toBe(10);
  });

  it("runs GameInstance init, scene load/exit, and application end hooks", () => {
    const events: string[] = [];
    const world = createTestWorld();
    world.setGameInstance(
      new GameInstance({
        classId: "GameInstance",
        guid: "gi",
        hooks: {
          onCreation: () => events.push("create"),
          onTick: () => events.push("tick"),
          onGameEnd: () => events.push("end"),
          onSceneStartLoading: (_self, sceneName) =>
            events.push(`start:${sceneName}`),
          onSceneFinishLoading: (_self, sceneName) =>
            events.push(`finish:${sceneName}`),
          onFirstSceneLoaded: (_self, sceneName) =>
            events.push(`first:${sceneName}`),
          onSceneExit: (_self, sceneName) => events.push(`exit:${sceneName}`),
        },
      }),
    );
    world.start();
    world.loadScene("Level1");
    world.loadScene("Level2");
    world.tick();
    world.end();
    expect(events).toEqual([
      "create",
      "start:Level1",
      "finish:Level1",
      "first:Level1",
      "exit:Level1",
      "start:Level2",
      "finish:Level2",
      "tick",
      "exit:Level2",
      "end",
    ]);
    expect(events.filter((event) => event === "end")).toHaveLength(1);
    expect(events.filter((event) => event.startsWith("first:"))).toHaveLength(1);
  });

  it("ends a replaced Game Instance and starts its successor only while the session runs", () => {
    const events: string[] = [];
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    const instance = (label: string) => new GameInstance({ classId: "GameInstance", guid: label, hooks: {
      onCreation: () => events.push(`${label}:init`),
      onGameEnd: () => events.push(`${label}:end`),
    } });
    world.setGameInstance(instance("unstarted"));
    world.setGameInstance(instance("first"));
    world.start();
    world.setGameInstance(instance("second"));
    world.end();
    world.setGameInstance(instance("late"));
    expect(events).toEqual(["first:init", "first:end", "second:init", "second:end"]);

    // A GameSubsystem's On Init runs before start() reaches the Game Instance.
    const startWith = (onInit: (session: World) => void) => {
      events.length = 0;
      const session = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
      session.setGameInstance(instance("installed"));
      session.setGameSubsystems([
        session.createGameSubsystem({ classId: "Boot", hooks: { onCreation: () => onInit(session) } }),
      ]);
      session.start();
      return session;
    };
    // Its replacement is the instance start() inits, once.
    startWith((session) => session.setGameInstance(instance("chosen"))).end();
    expect(events).toEqual(["chosen:init", "chosen:end"]);
    // Ending the session there leaves the Game Instance ended, never initialized after its On End.
    startWith((session) => session.end());
    expect(events).toEqual(["installed:end"]);
  });

  it("fires OnSceneExit for a scene that started loading but never finished", () => {
    const events: string[] = [];
    const world = new World({
      seed: 1,
      dt: 1 / 60,
      classRegistry: new ClassRegistry(),
    });
    world.setGameInstance(
      new GameInstance({
        classId: "GameInstance",
        guid: "gi",
        hooks: {
          onCreation: () => events.push("create"),
          onGameEnd: () => events.push("end"),
          onSceneStartLoading: (_self, sceneName) =>
            events.push(`start:${sceneName}`),
          onSceneFinishLoading: (_self, sceneName) =>
            events.push(`finish:${sceneName}`),
          onSceneExit: (_self, sceneName) => events.push(`exit:${sceneName}`),
        },
      }),
    );
    world.start();
    world.beginSceneLoad("Level1");
    world.createScene({ assetGuid: "scene-1", sceneName: "Level1" });
    world.end();
    expect(events).toEqual([
      "create",
      "start:Level1",
      "exit:Level1",
      "end",
    ]);
  });

  it("flushes spawn then destroy in the same tick so the actor does not remain", () => {
    const world = createTestWorld();
    const events: string[] = [];
    const actor = world.createActor({
      classId: "Actor",
      hooks: {
        onCreation: () => events.push("create"),
        onDestroyed: () => events.push("destroy"),
      },
    });
    world.spawnActor(actor);
    world.destroyActor(actor.guid);
    world.tick();
    expect(world.getActors()).toHaveLength(0);
    expect(events).toEqual(["create", "destroy"]);
  });

  it("allows destruction hooks to replace an actor with the same guid without deleting the replacement", () => {
    const world = createTestWorld();
    let replacement: ReturnType<typeof world.createActor> | undefined;
    const original = world.createActor({ classId: "Actor", guid: "shared", hooks: {
      onDestroyed: () => {
        replacement = world.createActor({ classId: "Actor", guid: "shared" });
        world.spawnActorNow(replacement);
        world.destroyActorInstance(original);
        world.flushPending();
      },
    } });
    world.spawnActorNow(original);
    world.destroyActorInstance(original);
    world.flushPending();
    expect(world.getActors()).toEqual([replacement]);
    expect(replacement?.destroyed).toBe(false);
    expect(replacement?.spawnIndex).toBe(0);
    expect(world.findActor("shared")).toBe(replacement);
  });

  it("keeps a SceneLayer and Actor recreated by departing destruction hooks", () => {
    const world = createTestWorld();
    const layer = world.createSceneLayer({ guid: "layer", assetGuid: "overlay", zOrder: 0 });
    let replacementLayer: ReturnType<typeof world.createSceneLayer> | undefined;
    let replacementActor: ReturnType<typeof world.createActor> | undefined;
    const actor = world.createActor({ classId: "Actor", guid: "actor", sceneLayerId: layer.guid, hooks: {
      onDestroyed: () => {
        replacementLayer = world.createSceneLayer({ guid: "layer", assetGuid: "overlay", zOrder: 0 });
        replacementActor = world.createActor({ classId: "Actor", guid: "actor", sceneLayerId: "layer" });
        world.spawnActorNow(replacementActor);
      },
    } });
    world.spawnActorNow(actor);
    world.destroySceneLayer(layer.guid);
    expect(layer.destroyed).toBe(true);
    expect(actor.destroyed).toBe(true);
    expect(world.getSceneLayers()).toEqual([replacementLayer]);
    expect(world.getActors()).toEqual([replacementActor]);
    expect(replacementActor?.destroyed).toBe(false);
    expect(world.findActor("actor")).toBe(replacementActor);
  });

  it("removes interleaved layer actors one at a time with dense spawn indices, including re-entrant removals", () => {
    const world = createTestWorld();
    const events: string[] = [];
    const order = () => world.getActors().map((actor) => actor.guid).join(",");
    const indexed = () => world.getActors().map((actor) => `${actor.guid}@${actor.spawnIndex}`).join(",");
    const spawn = (guid: string, sceneLayerId: string | null) => {
      const actor = world.createActor({ classId: "Actor", guid, sceneLayerId, hooks: {
        onDestroyed: () => { events.push(guid === "a1" ? `${guid}:${indexed()}` : `${guid}:${order()}`); },
      } });
      world.spawnActorNow(actor);
      return actor;
    };
    world.createSceneLayer({ guid: "L", assetGuid: "overlay", zOrder: 0 });
    world.createSceneLayer({ guid: "M", assetGuid: "overlay", zOrder: 1 });
    spawn("a0", null);
    const a1 = spawn("a1", "L");
    spawn("a2", null);
    spawn("a3", "L");
    spawn("a4", "M");
    spawn("a5", "L");
    spawn("a6", null);
    // Removes a later actor while a1's own removal is still settling.
    a1.attachComponent(world.createComponent({ classId: "ActorComponent", hooks: {
      onDestroyed: () => {
        events.push("a1-component");
        world.destroySceneLayer("M");
      },
    } }));
    world.destroySceneLayer("L");
    expect(events).toEqual([
      "a1-component",
      "a4:a0,a2,a3,a5,a6",
      "a1:a0@0,a2@1,a3@2,a5@3,a6@4",
      "a3:a0,a2,a5,a6",
      "a5:a0,a2,a6",
    ]);
    expect(indexed()).toBe("a0@0,a2@1,a6@2");
  });

  it("tears down thousands of actors in spawn-order hooks while reassigning each survivor's spawn index once", () => {
    const world = createTestWorld();
    const events: string[] = [];
    let spawnIndexWrites = 0;
    const survivors: string[] = [];
    for (let i = 0; i < 2000; i++) {
      const guid = `a${i}`;
      const actor = world.createActor({ classId: "Actor", guid, hooks: { onDestroyed: () => { events.push(guid); } } });
      actor.attachComponent(world.createComponent({ classId: "ActorComponent", hooks: { onDestroyed: () => { events.push(`${guid}.c`); } } }));
      world.spawnActorNow(actor);
      let index = actor.spawnIndex;
      Object.defineProperty(actor, "spawnIndex", {
        get: () => index,
        set: (value: number) => { spawnIndexWrites++; index = value; },
      });
      if (i % 3 === 0) survivors.push(guid);
      else world.destroyActor(guid);
    }
    world.flushPending();
    const expected: string[] = [];
    for (let i = 0; i < 2000; i++) if (i % 3 !== 0) expected.push(`a${i}.c`, `a${i}`);
    expect(events).toEqual(expected);
    expect(world.getActors().map((actor) => `${actor.guid}@${actor.spawnIndex}`))
      .toEqual(survivors.map((guid, index) => `${guid}@${index}`));
    // Removing one at a time and re-indexing every later actor would write ~888,000 times.
    expect(spawnIndexWrites).toBeLessThanOrEqual(survivors.length);
  });

  it("runs the components' then the actor's destruction hook with both still valid, and flags them destroyed only after", () => {
    const world = createTestWorld();
    const seen: unknown[][] = [];
    const state = (label: string) => seen.push([label, actor.destroyed, older.destroyed, newer.destroyed,
      older.owner === actor, actor.components.length, world.findActor("doomed") === undefined]);
    const actor = world.createActor({ classId: "Actor", guid: "doomed", hooks: { onDestroyed: () => {
      state("actor");
      // Destroying it again from its own hook neither queues a second hook nor resurrects it.
      world.destroyActorInstance(actor);
      world.destroyActor("doomed");
    } } });
    const older = world.createComponent({ classId: "ActorComponent", hooks: { onDestroyed: () => state("older") } });
    const newer = world.createComponent({ classId: "ActorComponent", hooks: { onDestroyed: () => state("newer") } });
    actor.attachComponent(older);
    actor.attachComponent(newer);
    world.addChangeObserver({ onActorDestroyed: () => state("observer") });
    world.spawnActorNow(actor);
    world.destroyActorInstance(actor);
    world.flushPending();
    // [hook, actor destroyed, older destroyed, newer destroyed, older's owner, components, left the guid index]
    expect(seen).toEqual([
      ["newer", false, false, false, true, 2, true],
      ["older", false, false, false, true, 2, true],
      ["actor", false, false, false, true, 2, true],
      ["observer", true, true, true, false, 0, true],
    ]);
    world.flushPending();
    expect(seen).toHaveLength(4);
    expect([actor.destroyed, actor.destroying, actor.world]).toEqual([true, false, null]);
  });

  it("releases a destroyed actor's and its components' state once every destruction hook ran", () => {
    const world = createTestWorld();
    const seen: unknown[] = [];
    const actor = world.createActor({ classId: "Actor", guid: "doomed", variables: { name: "Doomed", hp: 3 },
      hooks: { onDestroyed: (self) => { seen.push(self.getVariable("hp"), component.getVariable("power")); } } });
    const component = world.createComponent({ classId: "ActorComponent", variables: { power: 2 },
      hooks: { onDestroyed: (self) => { seen.push(self.getVariable("power"), actor.getVariable("hp")); } } });
    actor.attachComponent(component);
    actor.interfaceHandlers = new Map([["iface:Hit", () => ({})]]);
    world.addChangeObserver({ onActorDestroyed: (destroyed) => { seen.push(destroyed.getVariable("hp")); } });
    world.spawnActorNow(actor);
    world.destroyActorInstance(actor);
    world.flushPending();
    // The component's and actor's hooks and the observers all read the state.
    expect(seen).toEqual([2, 3, 3, 2, 3]);
    expect([actor.stateReleased, component.stateReleased]).toEqual([true, true]);
    // Only the name, which labels and messages show, stays.
    expect([...actor.variables]).toEqual([["name", "Doomed"]]);
    expect([...component.variables]).toEqual([]);
    expect(actor.interfaceHandlers).toBeNull();
  });

  it("ticks exactly the actors and components present when each phase reached them", () => {
    const world = createTestWorld();
    const ticks: string[] = [];
    let firstTick = true;
    world.createSceneLayer({ guid: "layer", assetGuid: "overlay", zOrder: 0 });
    const actor = (guid: string, sceneLayerId: string | null = null, onTick?: () => void) => world.createActor({
      classId: "Actor", guid, sceneLayerId, hooks: { onTick: () => { ticks.push(guid); if (firstTick) onTick?.(); } },
    });
    const component = (guid: string, onTick?: () => void) => world.createComponent({
      classId: "ActorComponent", guid, hooks: { onTick: () => { ticks.push(guid); if (firstTick) onTick?.(); } },
    });
    // Mid-phase: a synchronous removal of a later actor and a committed spawn.
    const first = actor("first", null, () => {
      world.destroySceneLayer("layer");
      world.spawnActor(actor("late"));
      world.flushPending();
    });
    const second = actor("second");
    // Mid-phase: attaches to the ticking actor and to one the phase has not reached.
    first.attachComponent(component("first-c", () => {
      first.attachComponent(component("first-added"));
      second.attachComponent(component("second-added"));
    }));
    world.spawnActorNow(first);
    world.spawnActorNow(actor("overlay", "layer"));
    world.spawnActorNow(second);
    world.spawnActorNow(actor("third"));
    world.tick();
    firstTick = false;
    expect(ticks).toEqual(["first", "second", "third", "first-c", "second-added"]);
    expect(world.getActors().map((entry) => `${entry.guid}@${entry.spawnIndex}`))
      .toEqual(["first@0", "second@1", "third@2", "late@3"]);
    ticks.length = 0;
    world.tick();
    expect(ticks).toEqual(["first", "second", "third", "late", "first-c", "first-added", "second-added"]);
  });

  it("marks the structural revision for direct actor parent map writes and the name revision for renames", () => {
    const world = createTestWorld();
    const actor = world.createActor({ classId: "Actor", variables: { name: "Hero", parentId: "root" } });
    world.spawnActorNow(actor);
    const revision = () => world.structuralRevision;
    const names = () => world.actorNameRevision;
    let before = revision();
    let namesBefore = names();
    actor.variables.set("parentId", "other");
    expect(revision()).toBeGreaterThan(before);
    expect(names()).toBe(namesBefore);
    before = revision();
    actor.variables.set("parentId", "other");
    actor.variables.set("$health", 3);
    expect(revision()).toBe(before);
    expect(names()).toBe(namesBefore);
    // Renaming changes no structure, so caches of what the World holds stay valid.
    actor.variables.set("name", "Renamed");
    actor.variables.delete("name");
    expect(revision()).toBe(before);
    expect(names()).toBe(namesBefore + 2);
    expect(world.identityRevision).toBe(revision() + names());
    namesBefore = names();
    actor.variables.clear();
    expect(revision()).toBeGreaterThan(before);
    expect(names()).toBeGreaterThan(namesBefore);
  });

  it("advances variablesRevision on every change a reader could see, for actors and components", () => {
    const world = createTestWorld();
    const actor = world.createActor({ classId: "Actor", variables: { health: 3 } });
    const component = world.createComponent({ classId: "Probe", variables: { label: "a" } });
    actor.attachComponent(component);
    world.spawnActorNow(actor);
    for (const object of [actor, component]) {
      let seen = object.variablesRevision;
      const advanced = () => {
        const moved = object.variablesRevision !== seen;
        seen = object.variablesRevision;
        return moved;
      };
      object.setVariable("n", 1);
      expect(advanced()).toBe(true);
      object.setVariable("n", 1);
      expect(advanced()).toBe(false);
      object.variables.set("n", 2);
      expect(advanced()).toBe(true);
      const list = [1];
      object.setVariable("list", list);
      expect(advanced()).toBe(true);
      list.push(2);
      object.setVariable("list", list);
      expect(advanced()).toBe(true);
      object.setVariable("gone", undefined);
      expect(advanced()).toBe(true);
      object.setVariable("gone", undefined);
      expect(advanced()).toBe(false);
      expect(object.variables.delete("n")).toBe(true);
      expect(advanced()).toBe(true);
      expect(object.variables.delete("n")).toBe(false);
      expect(advanced()).toBe(false);
      object.variables.clear();
      expect(advanced()).toBe(true);
      object.variables.clear();
      expect(advanced()).toBe(false);
    }
  });

  it("still copies and freezes a collider shape written after construction", () => {
    const world = createTestWorld();
    const shape = { kind: "box", size: [1, 2, 3] };
    const collider = world.createComponent({ classId: "ColliderComponent", variables: { shape } });
    const constructed = collider.getVariable("shape") as typeof shape;
    expect(constructed).toEqual(shape);
    expect(constructed).not.toBe(shape);
    expect(Object.isFrozen(constructed)).toBe(true);
    const before = collider.variablesRevision;
    const replacement = { kind: "box", size: [4, 5, 6] };
    collider.setVariable("shape", replacement);
    const stored = collider.getVariable("shape") as typeof replacement;
    expect(stored).toEqual(replacement);
    expect(stored).not.toBe(replacement);
    expect(Object.isFrozen(stored.size)).toBe(true);
    expect(collider.variablesRevision).not.toBe(before);
  });

  it("produces identical snapshots for the same seed", () => {
    const run = (seed: number) => {
      const world = createTestWorld(seed);
      const actor = world.createActor({
        classId: "Actor",
        variables: { n: 0 },
        hooks: {
          onTick: (self, ctx) => {
            const bump = ctx.world.rngNextFloat();
            self.setVariable("n", Number(self.getVariable("n")) + bump);
            self.transform.position.x += bump;
          },
        },
      });
      world.spawnActorNow(actor);
      for (let i = 0; i < 10; i++) world.tick();
      return stringifyWorldSnapshot(createWorldSnapshot(world));
    };
    expect(run(42)).toBe(run(42));
    expect(run(42)).not.toBe(run(43));
  });
});

function subsystemRegistry(
  classes: ReadonlyArray<[id: string, parent: string]>,
): ClassRegistry {
  const registry = new ClassRegistry();
  for (const [id, parentClassId] of classes) {
    const result = registry.register({
      id,
      parentClassId,
      kind: "object",
      variables: [],
      implementedInterfaces: [],
    });
    if (!result.ok) throw new Error(result.error);
  }
  return registry;
}

function recordingGameInstance(events: string[]): GameInstance {
  return new GameInstance({
    classId: "GameInstance",
    guid: "gi",
    hooks: {
      onCreation: () => events.push("gi:init"),
      onTick: () => events.push("gi:tick"),
      onGameEnd: () => events.push("gi:end"),
      onSceneStartLoading: (_self, name) => events.push(`gi:start:${name}`),
      onSceneFinishLoading: (_self, name) => events.push(`gi:finish:${name}`),
      onFirstSceneLoaded: (_self, name) => events.push(`gi:first:${name}`),
      onSceneExit: (_self, name) => events.push(`gi:exit:${name}`),
    },
  });
}

function recordingGameSubsystem(
  world: World,
  classId: string,
  events: string[],
): GameSubsystem {
  return world.createGameSubsystem({
    classId,
    hooks: {
      onCreation: () => events.push(`${classId}:init`),
      onTick: () => events.push(`${classId}:tick`),
      onGameEnd: () => events.push(`${classId}:end`),
      onSceneStartLoading: (_self, name) => events.push(`${classId}:start:${name}`),
      onSceneFinishLoading: (_self, name) => events.push(`${classId}:finish:${name}`),
      onFirstSceneLoaded: (_self, name) => events.push(`${classId}:first:${name}`),
      onSceneExit: (_self, name) => events.push(`${classId}:exit:${name}`),
    },
  });
}

function recordingSceneSubsystemHooks(
  events: string[],
): (classId: string) => SceneSubsystemHooks {
  return (classId) => ({
    onCreation: () => events.push(`${classId}:init`),
    onTick: () => events.push(`${classId}:tick`),
    onEnd: () => events.push(`${classId}:end`),
    onSceneLoaded: (_self, name) => events.push(`${classId}:loaded:${name}`),
    onStreamedSceneLoaded: (_self, actor, scene) =>
      events.push(`${classId}:streamLoaded:${actor.guid}:${scene.guid}`),
    onStreamedSceneUnloaded: (_self, actor, scene) =>
      events.push(`${classId}:streamUnloaded:${actor.guid}:${scene.guid}`),
    onSceneLayerAdded: (_self, layer) => events.push(`${classId}:layerAdded:${layer.guid}`),
    onSceneLayerRemoved: (_self, layer) => events.push(`${classId}:layerRemoved:${layer.guid}`),
    onSceneActorSpawned: (_self, actor) => events.push(`${classId}:spawned:${actor.guid}`),
    onSceneActorDestroyed: (_self, actor) => events.push(`${classId}:destroyed:${actor.guid}`),
  });
}

const guids = (subsystems: readonly Subsystem[]) =>
  subsystems.map((subsystem) => subsystem.guid);

describe("World subsystems", () => {
  it("wraps the Game Instance with GameSubsystems and runs SceneSubsystems inside the main scene", () => {
    const events: string[] = [];
    const world = new World({
      seed: 1,
      dt: 1 / 60,
      classRegistry: new ClassRegistry(),
      sceneSubsystemHooksFor: recordingSceneSubsystemHooks(events),
    });
    world.setGameInstance(recordingGameInstance(events));
    world.setGameSubsystems([
      recordingGameSubsystem(world, "Zeta", events),
      recordingGameSubsystem(world, "Alpha", events),
    ]);
    world.setSceneSubsystemClasses(["Weather", "Music"]);
    world.start();
    world.beginSceneLoad("L1");
    world.createScene({
      assetGuid: "scene-1",
      sceneName: "L1",
      hooks: { onDestroyed: () => events.push("scene:destroyed") },
    });
    world.spawnActorNow(world.createActor({
      classId: "Actor",
      guid: "hero",
      hooks: {
        onCreation: () => events.push("hero:beginPlay"),
        onTick: () => events.push("hero:tick"),
      },
    }));
    world.finishSceneLoad("L1");
    world.tick();
    world.end();
    expect(events).toEqual([
      "Alpha:init", "Zeta:init", "gi:init",
      "gi:start:L1", "Alpha:start:L1", "Zeta:start:L1",
      "Music:init", "Weather:init",
      "Music:spawned:hero", "Weather:spawned:hero", "hero:beginPlay",
      "gi:finish:L1", "Alpha:finish:L1", "Zeta:finish:L1",
      "gi:first:L1", "Alpha:first:L1", "Zeta:first:L1",
      "Music:loaded:L1", "Weather:loaded:L1",
      "gi:tick", "Alpha:tick", "Zeta:tick", "Music:tick", "Weather:tick", "hero:tick",
      "Weather:end", "Music:end", "scene:destroyed",
      "gi:exit:L1", "Alpha:exit:L1", "Zeta:exit:L1",
      "gi:end", "Zeta:end", "Alpha:end",
    ]);
    // An ended World never ticks or ends again: no Game Instance or subsystem hook runs.
    const before = events.length;
    world.end();
    expect(world.tick()).toBe(-1);
    expect(events.slice(before)).toEqual([]);

    // Ended before start() (Stop during loading): GameSubsystems hear On End like the Game Instance.
    const unstarted: string[] = [];
    const early = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    early.setGameInstance(recordingGameInstance(unstarted));
    early.setGameSubsystems([
      recordingGameSubsystem(early, "Zeta", unstarted),
      recordingGameSubsystem(early, "Alpha", unstarted),
    ]);
    early.end();
    early.start();
    expect(unstarted).toEqual(["gi:end", "Zeta:end", "Alpha:end"]);
  });

  it("ends SceneSubsystems on every main-scene exit and creates fresh instances per Scene", () => {
    const events: string[] = [];
    const world = new World({
      seed: 1,
      dt: 1 / 60,
      classRegistry: subsystemRegistry([["Weather", "SceneSubsystem"]]),
      sceneSubsystemHooksFor: () => ({
        onCreation: (self) => events.push(`init:${self.guid}`),
        onEnd: (self) => events.push(`end:${self.guid}`),
      }),
    });
    world.setSceneSubsystemClasses(["Weather"]);
    const sceneHooks = (label: string) => ({
      onDestroyed: () => events.push(`destroyed:${label}`),
    });

    world.beginSceneLoad("L1");
    world.createScene({ assetGuid: "scene-1", sceneName: "L1", hooks: sceneHooks("first") });
    world.finishSceneLoad("L1");
    const [first] = world.findSubsystems("Weather");
    world.exitActiveScene();
    expect(world.findSubsystems("Weather")).toEqual([]);
    expect(world.getSceneSubsystems()).toEqual([]);

    // Same-scene reload, then a direct replacement without exitActiveScene.
    world.beginSceneLoad("L1");
    world.createScene({ assetGuid: "scene-1", sceneName: "L1", hooks: sceneHooks("second") });
    const third = world.createScene({ assetGuid: "scene-2", sceneName: "L2", hooks: sceneHooks("third") });
    const live = world.getSceneSubsystems();
    world.end();

    expect(events).toEqual([
      "init:scene-subsystem:Weather:1",
      "end:scene-subsystem:Weather:1", "destroyed:first",
      "init:scene-subsystem:Weather:2",
      "end:scene-subsystem:Weather:2", "destroyed:second",
      "init:scene-subsystem:Weather:3",
      "end:scene-subsystem:Weather:3", "destroyed:third",
    ]);
    expect(first?.destroyed).toBe(true);
    expect(live.map((subsystem) => subsystem.scene)).toEqual([third]);
    expect(world.getSceneSubsystems()).toEqual([]);
  });

  it("keeps a scene a SceneSubsystem's On End opens on exit, but not over createScene's own replacement", () => {
    const events: string[] = [];
    const opened: Scene[] = [];
    const world: World = new World({
      seed: 1,
      dt: 1 / 60,
      classRegistry: subsystemRegistry([["Weather", "SceneSubsystem"]]),
      sceneSubsystemHooksFor: () => ({
        onCreation: (self) => events.push(`init:${self.guid}`),
        onEnd: (self) => {
          events.push(`end:${self.guid}`);
          // Every On End opens a scene; each teardown below must still terminate.
          opened.push(world.createScene({ assetGuid: "scene-b", sceneName: "B" }));
        },
      }),
    });
    world.setSceneSubsystemClasses(["Weather"]);
    world.createScene({ assetGuid: "scene-a", sceneName: "A" });

    world.exitActiveScene();
    expect(world.currentScene).toBe(opened[0]);
    expect(opened[0]?.destroyed).toBe(false);
    expect(guids(world.findSubsystems("Weather"))).toEqual(["scene-subsystem:Weather:2"]);

    // While createScene retires the current scene, a scene its hooks request never becomes current.
    const requested = world.createScene({ assetGuid: "scene-c", sceneName: "C" });
    expect(world.currentScene).toBe(requested);
    expect(opened[1]?.destroyed).toBe(true);
    expect(guids(world.getSceneSubsystems())).toEqual(["scene-subsystem:Weather:3"]);

    // Nor does one requested while the session ends.
    world.end();
    expect(world.currentScene).toBeNull();
    expect(opened[2]?.destroyed).toBe(true);
    expect(events).toEqual([
      "init:scene-subsystem:Weather:1",
      "end:scene-subsystem:Weather:1", "init:scene-subsystem:Weather:2",
      "end:scene-subsystem:Weather:2", "init:scene-subsystem:Weather:3",
      "end:scene-subsystem:Weather:3",
    ]);
  });

  it("rejects installing GameSubsystems after start, which would reorder On Init", () => {
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    world.start();
    expect(() => world.setGameSubsystems([])).toThrow(/before World\.start/);
  });

  it("announces world actors and SceneLayers to live SceneSubsystems and pairs removals with arrivals", () => {
    const events: string[] = [];
    const world = new World({
      seed: 1,
      dt: 1 / 60,
      classRegistry: new ClassRegistry(),
      sceneSubsystemHooksFor: recordingSceneSubsystemHooks(events),
    });
    world.setSceneSubsystemClasses(["Weather"]);
    // Present before the Scene: never announced, so never reported as removed.
    world.spawnActorNow(world.createActor({ classId: "Actor", guid: "early" }));
    world.createSceneLayer({ guid: "hud", assetGuid: "hud-asset", zOrder: 1 });
    world.createScene({ assetGuid: "scene-1", sceneName: "L1" });
    events.length = 0;

    world.spawnActorNow(world.createActor({
      classId: "Actor",
      guid: "hero",
      hooks: { onCreation: () => events.push("hero:beginPlay") },
    }));
    world.createSceneLayer({ guid: "menu", assetGuid: "menu-asset", zOrder: 2 });
    world.spawnActorNow(world.createActor({ classId: "SceneLayerActor", guid: "button", sceneLayerId: "menu" }));
    const streamer = world.createActor({ classId: "SceneStreamingActor", guid: "streamer" });
    if (!(streamer instanceof SceneStreamingActor)) throw new Error("expected a SceneStreamingActor");
    world.spawnActorNow(streamer);
    const streamed = new Scene({ guid: "stream:streamer:1", assetGuid: "sub", sceneName: "Sub" });
    world.notifyStreamedSceneLoaded(streamer, streamed);
    world.notifyStreamedSceneUnloaded(streamer, streamed);
    world.destroyActor("hero");
    world.destroyActor("early");
    world.flushPending();
    world.destroySceneLayer("menu");
    world.destroySceneLayer("hud");
    world.exitActiveScene();
    // After On End: no per-actor or stream notifications during teardown.
    world.destroyActor("streamer");
    world.flushPending();
    world.notifyStreamedSceneUnloaded(streamer, streamed);

    expect(events).toEqual([
      "Weather:spawned:hero", "hero:beginPlay",
      "Weather:layerAdded:menu",
      "Weather:spawned:streamer",
      "Weather:streamLoaded:streamer:stream:streamer:1",
      "Weather:streamUnloaded:streamer:stream:streamer:1",
      "Weather:destroyed:hero",
      "Weather:layerRemoved:menu",
      "Weather:end",
    ]);
  });

  it("announces a world actor its host held back once, when it enters play", () => {
    const events: string[] = [];
    const world = new World({
      seed: 1,
      dt: 1 / 60,
      classRegistry: new ClassRegistry(),
      sceneSubsystemHooksFor: recordingSceneSubsystemHooks(events),
    });
    world.setSceneSubsystemClasses(["Weather"]);
    world.spawnActorNow(world.createActor({ classId: "Actor", guid: "held" }));
    world.createScene({ assetGuid: "scene-1", sceneName: "L1" });
    world.createSceneLayer({ guid: "menu", assetGuid: "menu-asset", zOrder: 1 });
    world.spawnActorNow(world.createActor({ classId: "SceneLayerActor", guid: "button", sceneLayerId: "menu" }));
    events.length = 0;

    world.notifyActorEnteringPlay(world.findActor("held")!);
    world.notifyActorEnteringPlay(world.findActor("held")!);
    world.notifyActorEnteringPlay(world.findActor("button")!);
    world.destroyActor("held");
    world.flushPending();

    expect(events).toEqual(["Weather:spawned:held", "Weather:destroyed:held"]);
  });

  it("pairs Destroyed with the subsystems that heard Spawned when an earlier one ends the actor or its Scene", () => {
    const events: string[] = [];
    let onAlphaSpawned: ((actor: Actor) => void) | undefined;
    const world: World = new World({
      seed: 1,
      dt: 1 / 60,
      classRegistry: new ClassRegistry(),
      sceneSubsystemHooksFor: (classId) => ({
        ...recordingSceneSubsystemHooks(events)(classId),
        onSceneActorSpawned: (_self, actor) => {
          events.push(`${classId}:spawned:${actor.guid}`);
          if (classId === "Alpha") onAlphaSpawned?.(actor);
        },
      }),
    });
    world.setSceneSubsystemClasses(["Alpha", "Beta"]);
    world.createScene({ assetGuid: "scene-1", sceneName: "L1" });
    const hooks = (guid: string) => ({
      onCreation: () => { events.push(`${guid}:beginPlay`); },
      onDestroyed: () => { events.push(`${guid}:destroyed`); },
    });
    events.length = 0;

    // Alpha destroys the actor while hearing it spawn: Beta never hears it, and it never begins play.
    onAlphaSpawned = (actor) => {
      world.destroyActorInstance(actor);
      world.flushPending();
    };
    world.spawnActorNow(world.createActor({ classId: "Actor", guid: "doomed", hooks: hooks("doomed") }));
    // Alpha opens another main Scene: its fresh subsystems hear the actor before its Begin Play.
    onAlphaSpawned = () => {
      onAlphaSpawned = undefined;
      world.createScene({ assetGuid: "scene-2", sceneName: "L2" });
    };
    world.spawnActorNow(world.createActor({ classId: "Actor", guid: "traveller", hooks: hooks("traveller") }));
    world.destroyActor("traveller");
    world.flushPending();
    // A hook that always opens another Scene: the actor is re-announced once, so spawning terminates.
    onAlphaSpawned = () => {
      world.createScene({ assetGuid: "scene-3", sceneName: "L3" });
    };
    world.spawnActorNow(world.createActor({ classId: "Actor", guid: "restless", hooks: hooks("restless") }));
    onAlphaSpawned = undefined;
    world.destroyActor("restless");
    world.flushPending();

    expect(events).toEqual([
      "Alpha:spawned:doomed", "Alpha:destroyed:doomed", "doomed:destroyed",
      "Alpha:spawned:traveller", "Beta:end", "Alpha:end", "Alpha:init", "Beta:init",
      "Alpha:spawned:traveller", "Beta:spawned:traveller", "traveller:beginPlay",
      "Alpha:destroyed:traveller", "Beta:destroyed:traveller", "traveller:destroyed",
      "Alpha:spawned:restless", "Beta:end", "Alpha:end", "Alpha:init", "Beta:init",
      "Alpha:spawned:restless", "Beta:end", "Alpha:end", "Alpha:init", "Beta:init",
      // The last Scene never heard it spawn, so it hears no Destroyed either.
      "restless:beginPlay", "restless:destroyed",
    ]);
  });

  it("never ends a SceneSubsystem whose Scene was replaced before its On Init", () => {
    const events: string[] = [];
    const world: World = new World({
      seed: 1,
      dt: 1 / 60,
      classRegistry: new ClassRegistry(),
      sceneSubsystemHooksFor: (classId) => ({
        ...recordingSceneSubsystemHooks(events)(classId),
        onCreation: (self) => {
          events.push(`${classId}:init:${self.scene.assetGuid}`);
          if (classId === "Alpha" && self.scene.assetGuid === "scene-1") {
            world.createScene({ assetGuid: "scene-2", sceneName: "L2" });
          }
        },
      }),
    });
    world.setSceneSubsystemClasses(["Alpha", "Beta"]);
    world.createScene({ assetGuid: "scene-1", sceneName: "L1" });
    expect(events).toEqual(["Alpha:init:scene-1", "Alpha:end", "Alpha:init:scene-2", "Beta:init:scene-2"]);
    expect(world.getSceneSubsystems().map((subsystem) => subsystem.scene.assetGuid)).toEqual(["scene-2", "scene-2"]);
  });

  it("stops a scene's Finish Loading announcement once a handler loads another scene", () => {
    const events: string[] = [];
    const world: World = new World({
      seed: 1,
      dt: 1 / 60,
      classRegistry: new ClassRegistry(),
      sceneSubsystemHooksFor: recordingSceneSubsystemHooks(events),
    });
    world.setGameInstance(new GameInstance({
      classId: "GameInstance",
      hooks: {
        onSceneFinishLoading: (_self, name) => {
          events.push(`gi:finish:${name}`);
          if (name !== "Intro") return;
          world.exitActiveScene();
          world.beginSceneLoad("Menu");
          world.createScene({ assetGuid: "menu", sceneName: "Menu" });
          world.finishSceneLoad("Menu");
        },
        onFirstSceneLoaded: (_self, name) => events.push(`gi:first:${name}`),
      },
    }));
    world.setGameSubsystems([recordingGameSubsystem(world, "Svc", events)]);
    world.setSceneSubsystemClasses(["Rules"]);
    world.start();
    world.beginSceneLoad("Intro");
    world.createScene({ assetGuid: "intro", sceneName: "Intro" });
    events.length = 0;

    world.finishSceneLoad("Intro");

    // Nothing stale about Intro reaches Svc or the replacement Rules afterwards.
    expect(events).toEqual([
      "gi:finish:Intro",
      "Rules:end", "Svc:exit:Intro", "Svc:start:Menu", "Rules:init",
      "gi:finish:Menu", "Svc:finish:Menu", "gi:first:Menu", "Svc:first:Menu",
      "Rules:loaded:Menu",
    ]);
  });

  it("gates SceneSubsystem ticks like actors while GameSubsystems tick during preparation", () => {
    const events: string[] = [];
    let sceneReady = false;
    const blocked = new Set(["Music"]);
    const world = new World({
      seed: 1,
      dt: 1 / 60,
      classRegistry: new ClassRegistry(),
      canTickScene: () => sceneReady,
      canTickSceneSubsystem: (subsystem) => !blocked.has(subsystem.classId),
      sceneSubsystemHooksFor: (classId) => ({
        onTick: () => {
          events.push(classId);
          if (classId === "Music") sceneReady = false;
        },
      }),
    });
    world.setGameSubsystems([
      world.createGameSubsystem({ classId: "Save", hooks: { onTick: () => { events.push("Save"); } } }),
    ]);
    world.setSceneSubsystemClasses(["Music", "Weather"]);
    world.createScene({ assetGuid: "scene-1", sceneName: "L1" });
    world.tick();
    expect(events).toEqual(["Save"]);
    sceneReady = true;
    world.tick();
    expect(events).toEqual(["Save", "Save", "Weather"]);
    // Music drops readiness mid-phase, so Weather waits like a later actor.
    blocked.clear();
    world.tick();
    expect(events).toEqual(["Save", "Save", "Weather", "Save", "Music"]);
  });

  it("applies class defaults and fixed guids without consuming the World guid factory", () => {
    const registry = new ClassRegistry();
    registry.register({
      id: "Inventory",
      parentClassId: "GameSubsystem",
      kind: "object",
      variables: [
        { name: "slots", type: "int", defaultValue: 8 },
        { name: "items", type: "string", container: "array", defaultValue: ["key"] },
      ],
      implementedInterfaces: ["iface-save"],
    });
    registry.register({
      id: "Weather",
      parentClassId: "SceneSubsystem",
      kind: "object",
      variables: [{ name: "rain", type: "float", defaultValue: 0.5 }],
      implementedInterfaces: ["iface-weather"],
    });
    let n = 0;
    const world = new World({
      seed: 1,
      dt: 1 / 60,
      classRegistry: registry,
      guidFactory: () => `id-${++n}`,
    });
    const inventory = world.createGameSubsystem({ classId: "Inventory", variables: { $slots: 12 } });
    world.setSceneSubsystemClasses(["Weather"]);
    const scene = world.createScene({ assetGuid: "scene-1", sceneName: "L1" });
    const actor = world.createActor({ classId: "Actor" });
    const [weather] = world.getSceneSubsystems();

    expect(inventory.guid).toBe("subsystem:Inventory");
    expect(inventory.getVariable("$slots")).toBe(12);
    expect(inventory.getVariable("$items")).toEqual(["key"]);
    expect(inventory.implementedInterfaces).toEqual(["iface-save"]);
    expect(weather?.guid).toBe("scene-subsystem:Weather:1");
    expect(weather?.getVariable("$rain")).toBe(0.5);
    expect(weather?.implementedInterfaces).toEqual(["iface-weather"]);
    expect([scene.guid, actor.guid]).toEqual(["id-1", "id-2"]);
  });

  it("resolves Get by ancestry in class-id order and skips ended subsystems during teardown", () => {
    const registry = subsystemRegistry([
      ["Audio", "GameSubsystem"],
      ["SfxAudio", "Audio"],
      ["MusicAudio", "Audio"],
      ["Weather", "SceneSubsystem"],
    ]);
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: registry });
    const duringEnd: Record<string, string[]> = {};
    world.setGameInstance(new GameInstance({
      classId: "GameInstance",
      hooks: { onGameEnd: () => { duringEnd.gi = guids(world.findSubsystems("Audio")); } },
    }));
    world.setGameSubsystems(["SfxAudio", "MusicAudio"].map((classId) =>
      world.createGameSubsystem({
        classId,
        hooks: { onGameEnd: () => { duringEnd[classId] = guids(world.findSubsystems("Audio")); } },
      })));
    world.setSceneSubsystemClasses(["Weather"]);
    world.start();
    expect(world.findSubsystems("Weather")).toEqual([]);
    world.createScene({ assetGuid: "scene-1", sceneName: "L1" });

    expect(guids(world.findSubsystems("Audio"))).toEqual(["subsystem:MusicAudio", "subsystem:SfxAudio"]);
    expect(guids(world.findSubsystems("SfxAudio"))).toEqual(["subsystem:SfxAudio"]);
    expect(guids(world.findSubsystems("Weather"))).toEqual(["scene-subsystem:Weather:1"]);
    expect(world.findSubsystems("GameInstance")).toEqual([]);
    world.end();
    expect(duringEnd).toEqual({
      gi: ["subsystem:MusicAudio", "subsystem:SfxAudio"],
      SfxAudio: ["subsystem:MusicAudio"],
      MusicAudio: [],
    });
    expect(world.findSubsystems("Audio")).toEqual([]);
    expect(world.findSubsystems("Weather")).toEqual([]);
  });

  it("adds the subsystems snapshot key only when subsystems exist", () => {
    const plain = createTestWorld();
    expect(Object.keys(createWorldSnapshot(plain))).toEqual([
      "tickIndex", "dt", "gameInstance", "actors",
    ]);
    const world = createTestWorld();
    world.setGameSubsystems([
      world.createGameSubsystem({ classId: "Save", variables: { slot: 2, autosave: true } }),
    ]);
    world.setSceneSubsystemClasses(["Weather"]);
    world.createScene({ assetGuid: "scene-1", sceneName: "L1" });
    const snapshot = createWorldSnapshot(world);
    expect(Object.keys(snapshot)).toEqual([
      "tickIndex", "dt", "gameInstance", "subsystems", "actors",
    ]);
    expect(snapshot.subsystems).toEqual([
      { guid: "subsystem:Save", classId: "Save", variables: { autosave: true, slot: 2 } },
      { guid: "scene-subsystem:Weather:1", classId: "Weather", variables: {} },
    ]);
  });
});
