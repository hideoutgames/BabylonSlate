import { describe, expect, it } from "vitest";
import { ClassRegistry } from "./class-registry";
import { attachSerializedComponents } from "./instantiate-scene";
import { Actor, EngineObject, GameInstance } from "./objects";
import { World } from "./world";
import {
  createDebugInspectSnapshot,
  sanitizeInspectValue,
} from "./inspect-snapshot";

function createInspectWorld() {
  let n = 0;
  const world = new World({
    seed: 1,
    dt: 1 / 60,
    classRegistry: new ClassRegistry(),
    guidFactory: () => `id-${++n}`,
  });
  world.setGameInstance(
    new GameInstance({
      classId: "GameInstance",
      guid: "gi",
      variables: { score: 3 },
    }),
  );
  return world;
}

describe("createDebugInspectSnapshot", () => {
  it("preserves collection types and Tag map keys in inspect snapshots", () => {
    const world = createInspectWorld();
    world.classRegistry.register({
      id: "TaggedActor", parentClassId: "Actor", kind: "actor", implementedInterfaces: [],
      variables: [
        { name: "states", type: "tag", container: "array", defaultValue: [2, 7] },
        { name: "rules", type: "struct:engine:TagContainer", container: "map", keyTypeId: "tag", defaultValue: [{ key: 2, value: { Tags: [7] } }] },
        { name: "spawn", type: "struct", typeClassId: "engine:IntRange", defaultValue: { Min: 2, Max: 5 } },
        { name: "config", type: "struct", typeClassId: "project-config", defaultValue: {} },
      ],
    });
    world.spawnActorNow(world.createActor({ guid: "tagged", classId: "TaggedActor" }));
    const node = createDebugInspectSnapshot(world).nodes.find((entry) => entry.id === "tagged");
    expect(node).toMatchObject({
      variableTypes: { $states: "array:tag", $rules: "map:tag=>struct:engine:TagContainer", $spawn: "struct:engine:IntRange", $config: "struct" },
      variables: { $states: [2, 7], $rules: [{ key: 2, value: { Tags: [7] } }] },
    });
  });

  it("lists Game Instance, parented actors, and components as a parentId tree", () => {
    const world = createInspectWorld();
    const parent = world.createActor({
      guid: "hero",
      classId: "Actor",
      variables: { name: "Hero", parentId: null, health: 10 },
    });
    parent.attachComponent(
      world.createComponent({
        guid: "mesh-1",
        classId: "MeshComponent",
        variables: { meshKind: "box" },
      }),
    );
    const child = world.createActor({
      guid: "sword",
      classId: "Actor",
      variables: { name: "Sword", parentId: "hero" },
    });
    world.spawnActorNow(parent);
    world.spawnActorNow(child);
    world.tick();

    const snapshot = createDebugInspectSnapshot(world);
    expect(snapshot.tickIndex).toBe(1);
    expect(snapshot.nodes.map((node) => node.id)).toEqual([
      "gi",
      "hero",
      "mesh-1",
      "sword",
    ]);
    expect(snapshot.nodes[0]).toMatchObject({
      kind: "gameInstance",
      label: "GameInstance",
      classId: "GameInstance",
      parentId: null,
      ancestry: ["GameInstance", "Object"],
      variables: { score: 3 },
    });
    expect(snapshot.nodes[1]).toMatchObject({
      kind: "actor",
      label: "Hero",
      classId: "Actor",
      parentId: null,
      ancestry: ["Actor", "Object"],
      variables: { health: 10, name: "Hero", parentId: null },
    });
    expect(snapshot.nodes[1]?.transform?.position).toEqual([0, 0, 0]);
    expect(snapshot.nodes[2]).toMatchObject({
      kind: "component",
      label: "MeshComponent",
      classId: "MeshComponent",
      parentId: "hero",
      ancestry: ["MeshComponent", "ActorComponent", "Object"],
      variables: { meshKind: "box" },
    });
    expect(snapshot.nodes[3]).toMatchObject({
      kind: "actor",
      label: "Sword",
      parentId: "hero",
    });
  });

  it("lists a component by the name it was given in the editor, and by its class without one", () => {
    const world = createInspectWorld();
    const actor = world.createActor({ guid: "hero", classId: "Actor" });
    attachSerializedComponents(world, actor, [
      { id: "left", classId: "MeshComponent", name: "Left Hand", properties: {} },
      { id: "right", classId: "MeshComponent", properties: {} },
    ]);
    world.spawnActorNow(actor);
    expect(createDebugInspectSnapshot(world).nodes.filter((node) => node.kind === "component").map((node) => node.label))
      .toEqual(["Left Hand", "MeshComponent"]);
  });

  it.each([
    ["cycle first", ["a", "b", "leaf", "self"]],
    ["descendant first", ["leaf", "a", "b", "self"]],
  ])("lists actors in a parent cycle once each, rooted at its first-spawned member (%s)", (_order, spawnOrder) => {
    const world = createInspectWorld();
    const parents: Record<string, string> = { a: "b", b: "a", leaf: "b", self: "self" };
    for (const guid of spawnOrder) {
      world.spawnActorNow(world.createActor({ guid, classId: "Actor", variables: { parentId: parents[guid] } }));
    }
    const nodes = createDebugInspectSnapshot(world).nodes.filter((node) => node.kind === "actor");
    expect(nodes.map((node) => [node.id, node.parentId])).toEqual([
      ["a", null], ["b", "a"], ["leaf", "b"], ["self", null],
    ]);
    expect(nodes[0]?.variables.parentId).toBe("b");
  });

  it("stamps inherited class metadata from ClassRegistry", () => {
    const world = createInspectWorld();
    expect(
      world.classRegistry.register({
        id: "Hero",
        parentClassId: "Actor",
        kind: "actor",
        variables: [{ name: "health", type: "float" }],
        implementedInterfaces: [],
      }).ok,
    ).toBe(true);
    const actor = world.createActor({
      guid: "hero",
      classId: "Hero",
      variables: { name: "Hero", $health: 10 },
    });
    world.classRegistry.register({
      id: "Health", parentClassId: "ActorComponent", kind: "component",
      variables: [], implementedInterfaces: [],
    });
    world.classRegistry.register({
      id: "RegenHealth", parentClassId: "Health", kind: "component",
      variables: [], implementedInterfaces: [],
    });
    actor.attachComponent(world.createComponent({ guid: "health", classId: "RegenHealth" }));
    world.spawnActorNow(actor);
    const snapshot = createDebugInspectSnapshot(world);
    const node = snapshot.nodes.find((entry) => entry.id === "hero");
    expect(node?.variableTypes?.$health).toBe("float");
    expect(node?.variableTypes?.name).toBeUndefined();
    expect(node?.ancestry).toEqual(["Hero", "Actor", "Object"]);
    expect(snapshot.nodes.find((entry) => entry.id === "health")?.ancestry).toEqual([
      "RegenHealth", "Health", "ActorComponent", "Object",
    ]);
  });

  it("lists GameSubsystems then SceneSubsystems as roots after the Game Instance", () => {
    const world = createInspectWorld();
    world.classRegistry.register({
      id: "Inventory", parentClassId: "GameSubsystem", kind: "object",
      variables: [{ name: "slots", type: "int", defaultValue: 4 }], implementedInterfaces: [],
    });
    world.setGameSubsystems([world.createGameSubsystem({ classId: "Inventory" })]);
    world.setSceneSubsystemClasses(["Weather"]);
    world.createScene({ assetGuid: "scene-1", sceneName: "Main" });
    world.spawnActorNow(world.createActor({ guid: "hero", classId: "Actor" }));

    const nodes = createDebugInspectSnapshot(world).nodes;
    expect(nodes.map((node) => [node.id, node.kind, node.parentId])).toEqual([
      ["gi", "gameInstance", null],
      ["subsystem:Inventory", "subsystem", null],
      ["scene-subsystem:Weather:1", "subsystem", null],
      ["hero", "actor", null],
    ]);
    expect(nodes[1]).toMatchObject({
      label: "Inventory",
      ancestry: ["Inventory", "GameSubsystem", "Subsystem", "Object"],
      variables: { $slots: 4 },
      variableTypes: { $slots: "int" },
    });
  });

  it("falls back to classId when an actor has no name", () => {
    const world = createInspectWorld();
    const actor = world.createActor({
      guid: "anon",
      classId: "Actor",
    });
    world.spawnActorNow(actor);
    const snapshot = createDebugInspectSnapshot(world);
    const node = snapshot.nodes.find((entry) => entry.id === "anon");
    expect(node?.label).toBe("Actor");
  });

  it("sanitizes object references and circular values", () => {
    const world = createInspectWorld();
    const other = new EngineObject({ classId: "Actor", guid: "other" });
    const cycle: Record<string, unknown> = { n: 1 };
    cycle.self = cycle;
    const actor = world.createActor({
      guid: "holder",
      classId: "Actor",
      variables: {
        name: "Holder",
        target: other,
        loop: cycle,
      },
    });
    world.spawnActorNow(actor);
    const snapshot = createDebugInspectSnapshot(world);
    const node = snapshot.nodes.find((entry) => entry.id === "holder");
    expect(node?.variables.target).toEqual({ guid: "other", classId: "Actor" });
    expect(typeof node?.variables.loop).toBe("string");
    expect(JSON.stringify(snapshot.nodes)).toBeTypeOf("string");
  });
});

describe("sanitizeInspectValue", () => {
  it.each([
    { name: "numeric", entries: [[2, 7], [3, { Tags: [9] }]], expected: [{ key: 2, value: 7 }, { key: 3, value: { Tags: [9] } }] },
    { name: "mixed numeric and text", entries: [[2, 7], ["2", { Tags: [9] }]], expected: [{ key: 2, value: 7 }, { key: "2", value: { Tags: [9] } }] },
  ])("retains $name map keys as typed entries", ({ entries, expected }) => {
    expect(sanitizeInspectValue(new Map(entries as Array<[unknown, unknown]>))).toEqual(expected);
  });

  it("preserves string-key map objects and sanitizes their nested references", () => {
    const actor = new Actor({ classId: "Actor", guid: "a1" });
    expect(sanitizeInspectValue(new Map([["Collection", new Map([["Target", actor]])]]))).toEqual({
      Collection: { Target: { guid: "a1", classId: "Actor" } },
    });
    expect(sanitizeInspectValue(new Map())).toEqual({});
  });

  it("keeps primitives and converts Object refs", () => {
    expect(sanitizeInspectValue(7)).toBe(7);
    expect(sanitizeInspectValue("ok")).toBe("ok");
    expect(sanitizeInspectValue(true)).toBe(true);
    expect(sanitizeInspectValue(null)).toBe(null);
    expect(sanitizeInspectValue(undefined)).toBe(null);
    // Numbers JSON cannot hold read as JSON gives them: null, and -0 as 0.
    expect(sanitizeInspectValue(Number.NaN)).toBe(null);
    expect(sanitizeInspectValue(Number.POSITIVE_INFINITY)).toBe(null);
    expect(sanitizeInspectValue(-0)).toBe(0);
    expect(Object.is(sanitizeInspectValue(-0), 0)).toBe(true);
    expect(
      sanitizeInspectValue(new Actor({ classId: "Actor", guid: "a1" })),
    ).toEqual({ guid: "a1", classId: "Actor" });
  });
});
