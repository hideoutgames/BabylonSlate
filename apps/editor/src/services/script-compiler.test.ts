import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { mergeEngineTypeSchemas } from "@haptic/scripting";
import {
  type GraphClassMemberPin,
  type SerializedGraph,
  type TagRegistry,
} from "@haptic/core";
import {
  classDisplayNameForGraphPath,
  classIdForGraphPath,
  compileGraphDocument,
  compileGraphDocuments,
  GraphScriptCompileCache,
  graphCompileSignature,
  graphsNeedCompile,
} from "./script-compiler";
import { createDefaultLogicGraphSerialized, defaultNodeRegistry } from "./graph-validation";
import { commitLogicGraph } from "../lib/logic-graph-document";

const tickToLog: SerializedGraph = {
  nodes: [
    {
      id: "tick",
      type: "flow.event.tick",
      position: { x: 0, y: 0 },
      data: {},
    },
    {
      id: "log",
      type: "debug.log",
      position: { x: 200, y: 0 },
      data: { message: "hello" },
    },
  ],
  edges: [
    {
      id: "e1",
      source: "tick",
      target: "log",
      sourceHandle: "execOut",
      targetHandle: "execIn",
    },
  ],
};

const stateTags: TagRegistry = {
  tags: [
    { id: 1, path: "State", parentId: 0 },
    { id: 2, path: "State.Ready", parentId: 1 },
    { id: 3, path: "Movement", parentId: 0 },
  ],
  nextId: 4,
};

const movedStateTags: TagRegistry = {
  ...stateTags,
  tags: stateTags.tags.map((tag) => tag.id === 2
    ? { id: 2, path: "Movement.Ready", parentId: 3 }
    : tag),
};

function tagMatchGraph(entryType = "flow.event.tick"): SerializedGraph {
  return {
    nodes: [
      { id: "entry", type: entryType, position: { x: 0, y: 0 }, data: {} },
      { id: "match", type: "tags.matches", position: { x: 0, y: 100 }, data: { "default:value": 2, "default:query": 1 } },
      { id: "branch", type: "flow.branch", position: { x: 200, y: 0 }, data: {} },
      { id: "yes", type: "debug.log", position: { x: 400, y: 0 }, data: { "default:message": "matched" } },
      { id: "no", type: "debug.log", position: { x: 400, y: 100 }, data: { "default:message": "unrelated" } },
    ],
    edges: [
      { id: "start", source: "entry", sourceHandle: entryType === "flow.function.input" ? "exec" : "execOut", target: "branch", targetHandle: "execIn" },
      { id: "condition", source: "match", sourceHandle: "out", target: "branch", targetHandle: "condition" },
      { id: "yes", source: "branch", sourceHandle: "true", target: "yes", targetHandle: "execIn" },
      { id: "no", source: "branch", sourceHandle: "false", target: "no", targetHandle: "execIn" },
    ],
  };
}

function runTagScript(source: string, entryName: string): string[] {
  const logs: string[] = [];
  const body = source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
  const entry = new Function(`${body}\nreturn ${entryName};`)() as (ctx: unknown) => void;
  entry({
    checkInfiniteLoop: () => {},
    formatValue: String,
    log: (_severity: string, _category: string, message: string) => logs.push(message),
  });
  return logs;
}

describe("script compiler service", () => {
  it("refreshes cached event and function tag matching after the project hierarchy changes", () => {
    const content: SerializedGraph = {
      ...tagMatchGraph(),
      members: [{ id: "match-function", name: "CheckTags", kind: "function" }],
      functionGraphs: { "match-function": tagMatchGraph("flow.function.input") },
    };
    const documents = [{ path: "assets/Tags.class.hasset", content }];
    const cache = new GraphScriptCompileCache();
    const first = compileGraphDocuments(documents, { cache, tagRegistry: stateTags });
    expect(first).toHaveLength(1);
    expect(runTagScript(first[0]!.source, "onTick")).toEqual(["matched"]);
    expect(runTagScript(first[0]!.source, "CheckTags")).toEqual(["matched"]);

    const updated = compileGraphDocuments(documents, { cache, tagRegistry: movedStateTags });
    expect(updated).toHaveLength(1);
    expect(runTagScript(updated[0]!.source, "onTick")).toEqual(["unrelated"]);
    expect(runTagScript(updated[0]!.source, "CheckTags")).toEqual(["unrelated"]);
  });

  it("preserves Tag and TagContainer types and values for runtime inspection", () => {
    const script = compileGraphDocument({
      ...tickToLog,
      members: [
        { id: "state", kind: "variable", name: "State", typeId: "tag", defaultValue: 2 },
        { id: "states", kind: "variable", name: "States", typeId: "struct", typeClassId: "engine:TagContainer", defaultValue: { Tags: [1, 2] } },
      ],
    }, { path: "assets/Tags.class.hasset", tagRegistry: stateTags });
    expect(script?.variables).toEqual([
      { id: "state", name: "State", type: "tag", defaultValue: 2 },
      { id: "states", name: "States", type: "struct:engine:TagContainer", typeClassId: "engine:TagContainer", defaultValue: { Tags: [1, 2] } },
    ]);
  });

  it("starts an Enum variable that nothing set as its enum's first member", () => {
    const enums = { "enum-team": { name: "Team", members: [{ name: "Red", value: 0 }, { name: "Blue", value: 1 }] } };
    const team = { typeId: "enum", typeClassId: "enum-team" } as const;
    const script = compileGraphDocument({
      ...tickToLog,
      members: [
        { id: "unset", kind: "variable", name: "Unset", ...team },
        { id: "empty", kind: "variable", name: "Empty", ...team, defaultValue: "" },
        { id: "blue", kind: "variable", name: "Chosen", ...team, defaultValue: "Blue" },
        { id: "list", kind: "variable", name: "Teams", ...team, container: "array", defaultValue: [] },
        { id: "fn", kind: "function", name: "Pick" },
        { id: "local", kind: "variable", name: "Side", ...team, functionId: "fn" },
      ],
      functionGraphs: {
        fn: { nodes: [{ id: "in", type: "flow.function.input", position: { x: 0, y: 0 }, data: {} }], edges: [] },
      },
    }, { path: "assets/Teams.class.hasset", enums });
    expect(script?.variables).toEqual([
      { id: "unset", name: "Unset", type: "enum", typeClassId: "enum-team", defaultValue: "Red" },
      { id: "empty", name: "Empty", type: "enum", typeClassId: "enum-team", defaultValue: "Red" },
      { id: "blue", name: "Chosen", type: "enum", typeClassId: "enum-team", defaultValue: "Blue" },
      { id: "list", name: "Teams", type: "enum", typeClassId: "enum-team", container: "array", defaultValue: [] },
    ]);
    expect(script?.source).toMatch(/let \w*Side\w* = "Red";/);
  });

  it("rename an Enum member: a variable default, a pin default, Make Enum and a Switch case still mean the same member", () => {
    // Documents store member ids; the compiled game compares names, so a rename edits only the Enum.
    const team = (blue: string) => ({ "enum-team": { name: "Team", members: [{ id: "m-red", name: "Red", value: 0 }, { id: "m-blue", name: blue, value: 1 }] } });
    const content: SerializedGraph = {
      nodes: [
        { id: "tick", type: "flow.event.tick", position: { x: 0, y: 0 }, data: {} },
        { id: "switch", type: "enum.switch", position: { x: 200, y: 0 }, data: { enumGuid: "enum-team", "default:value": "m-blue" } },
        { id: "blue-log", type: "debug.log", position: { x: 400, y: 0 }, data: { "default:message": "blue case" } },
        { id: "make", type: "enum.make", position: { x: 200, y: 200 }, data: { enumGuid: "enum-team", "default:value": "m-blue" } },
        { id: "to-string", type: "enum.toString", position: { x: 400, y: 200 }, data: { enumGuid: "enum-team" } },
        { id: "made-log", type: "debug.log", position: { x: 600, y: 200 }, data: {} },
      ],
      edges: [
        { id: "e1", source: "tick", target: "switch", sourceHandle: "execOut", targetHandle: "execIn" },
        { id: "e2", source: "switch", target: "blue-log", sourceHandle: "case:m-blue", targetHandle: "execIn" },
        { id: "e3", source: "blue-log", target: "made-log", sourceHandle: "execOut", targetHandle: "execIn" },
        { id: "e4", source: "make", target: "to-string", sourceHandle: "out", targetHandle: "in" },
        { id: "e5", source: "to-string", target: "made-log", sourceHandle: "out", targetHandle: "message" },
      ],
      members: [{ id: "side", kind: "variable", name: "Side", typeId: "enum", typeClassId: "enum-team", defaultValue: "m-blue" }],
    };
    const before = compileGraphDocument(content, { path: "assets/Teams.class.hasset", enums: team("Blue") });
    const after = compileGraphDocument(content, { path: "assets/Teams.class.hasset", enums: team("Navy") });
    expect(before?.variables?.[0]?.defaultValue).toBe("Blue");
    expect(runTagScript(before!.source, "onTick")).toEqual(["blue case", "Blue"]);
    expect(after?.variables?.[0]?.defaultValue).toBe("Navy");
    expect(runTagScript(after!.source, "onTick")).toEqual(["blue case", "Navy"]);
    expect(after!.source).not.toContain("m-blue");
  });

  it("rename a Structure field: Make, Set Members and Break wires, their typed values and a variable default still mean the same field, and the game sees names", () => {
    // Documents key Structure values and Make / Break pins by field id; the compiled game (Code and Log included) reads field names.
    const team = { "enum-team": { name: "Team", members: [{ id: "m-red", name: "Red", value: 0 }, { id: "m-blue", name: "Navy", value: 1 }] } };
    const card = (title: string) => ({ "struct-card": { name: "Card", fields: [
      { id: "f-title", name: title, typeId: "string" },
      { id: "f-team", name: "Team", typeId: "enum", typeClassId: "enum-team" },
    ] } });
    const stored = card("Title")["struct-card"].fields;
    const content: SerializedGraph = {
      nodes: [
        { id: "tick", type: "flow.event.tick", position: { x: 0, y: 0 }, data: {} },
        { id: "make", type: "struct.make", position: { x: 0, y: 200 }, data: { structGuid: "struct-card", fields: stored, "default:f-title": "hero", "default:f-team": "m-blue" } },
        { id: "set", type: "struct.setMembers", position: { x: 200, y: 200 }, data: { structGuid: "struct-card", fields: stored, "default:f-title": "boss", "default:f-team": "m-blue" } },
        { id: "break", type: "struct.break", position: { x: 400, y: 200 }, data: { structGuid: "struct-card", fields: stored } },
        { id: "team", type: "enum.toString", position: { x: 600, y: 200 }, data: { enumGuid: "enum-team" } },
        { id: "title-log", type: "debug.log", position: { x: 600, y: 0 }, data: {} },
        { id: "team-log", type: "debug.log", position: { x: 800, y: 0 }, data: {} },
      ],
      edges: [
        { id: "e1", source: "make", target: "set", sourceHandle: "out", targetHandle: "in" },
        { id: "e2", source: "set", target: "break", sourceHandle: "out", targetHandle: "in" },
        { id: "e3", source: "break", target: "title-log", sourceHandle: "f-title", targetHandle: "message" },
        { id: "e4", source: "break", target: "team", sourceHandle: "f-team", targetHandle: "in" },
        { id: "e5", source: "team", target: "team-log", sourceHandle: "out", targetHandle: "message" },
        { id: "e6", source: "tick", target: "title-log", sourceHandle: "execOut", targetHandle: "execIn" },
        { id: "e7", source: "title-log", target: "team-log", sourceHandle: "execOut", targetHandle: "execIn" },
      ],
      members: [{ id: "card", kind: "variable", name: "Card", typeId: "struct", typeClassId: "struct-card", defaultValue: { "f-title": "x", "f-team": "m-red" } }],
    };
    const after = compileGraphDocument(content, { path: "assets/Cards.class.hasset", enums: team, structs: card("Heading") });
    expect(after?.variables?.[0]?.defaultValue).toEqual({ Heading: "x", Team: "Red" });
    expect(runTagScript(after!.source, "onTick")).toEqual(["boss", "Navy"]);
    expect(after!.source).not.toContain("f-title");
  });

  it("reads a Data Tree Entry by its entry's current path in variable defaults, Class Defaults, component values and pin literals", () => {
    const REF = { typeId: "struct", typeClassId: "engine:DataTreeEntry" };
    const typed = mergeEngineTypeSchemas();
    const fields = typed.structs[REF.typeClassId]!.fields;
    const dataAssets = [{ guid: "items", name: "Items", type: "DataTree" as const, entries: [{ id: "e", path: "Weapons/Blade", parentPath: "Weapons", effectiveDefinitionGuid: null }] }];
    const stored = { Tree: "items", Entry: "Weapons/Sword", EntryId: "e" };
    const now = { Tree: "items", Entry: "Weapons/Blade" };
    const base: SerializedGraph = { nodes: [], edges: [], members: [{ id: "weapon", kind: "variable", name: "Weapon", ...REF }] };
    const content: SerializedGraph = {
      nodes: [
        { id: "tick", type: "flow.event.tick", position: { x: 0, y: 0 }, data: {} },
        { id: "break", type: "struct.break", position: { x: 0, y: 200 }, data: { structGuid: REF.typeClassId, fields, "default:in": stored } },
        { id: "log", type: "debug.log", position: { x: 200, y: 0 }, data: {} },
      ],
      edges: [
        { id: "e1", source: "tick", target: "log", sourceHandle: "execOut", targetHandle: "execIn" },
        { id: "e2", source: "break", target: "log", sourceHandle: "Entry", targetHandle: "message" },
      ],
      members: [{ id: "list", kind: "variable", name: "List", ...REF, container: "array", defaultValue: [stored] }],
      classDefaults: { weapon: stored },
      components: [{ id: "c", classId: "Holder", name: "Holder", properties: {}, variables: { weapon: stored } }],
    };
    const compiled = compileGraphDocument(content, {
      path: "assets/Hero.class.hasset", parentClassId: "Base", parentOf: (id) => id === "Hero" ? "Base" : id === "Base" ? "Actor" : id === "Holder" ? "ActorComponent" : null,
      otherClassGraphs: { Base: base, Holder: base }, ...typed, dataAssets,
    })!;
    expect(compiled.variables?.find((variable) => variable.name === "List")?.defaultValue).toEqual([now]);
    expect(Object.values(compiled.classDefaults ?? {})).toEqual([now]);
    expect(runTagScript(compiled.source, "onTick")).toEqual(["Weapons/Blade"]);
    const shipped = JSON.stringify(compiled);
    expect(shipped).not.toContain("EntryId");
    expect(shipped).not.toContain("Weapons/Sword");
  });

  it("compiles a stored value whose Enum member is gone as the Enum's first member", () => {
    const enums = { "enum-team": { name: "Team", members: [{ id: "m-red", name: "Red", value: 0 }] } };
    const script = compileGraphDocument({
      ...tickToLog,
      members: [{ id: "side", kind: "variable", name: "Side", typeId: "enum", typeClassId: "enum-team", defaultValue: "m-gone" }],
    }, { path: "assets/Teams.class.hasset", enums });
    expect(script?.variables?.[0]?.defaultValue).toBe("Red");
  });

  it("ships component-only classes and their empty child classes for runtime spawning", async () => {
    const { createInProcessRuntime } = await import("@haptic/runtime");
    const scripts = compileGraphDocuments([
      {
        path: "assets/Parent.class.hasset",
        classId: "Parent",
        content: {
          nodes: [],
          edges: [],
          components: [
            {
              id: "mesh",
              classId: "MeshComponent",
              properties: { meshKind: "box" },
            },
            { id: "pivot", classId: "ActorComponent", properties: {} },
            { id: "emitter", classId: "AreaRectLightComponent", parentId: "pivot", properties: { width: 2, textureGuid: "pattern" } },
            { id: "ink", classId: "OutlineComponent", properties: { color: [0.2, 0.4, 0.6], width: 3, throughMeshes: true } },
          ],
        },
      },
      {
        path: "assets/Child.class.hasset",
        classId: "Child",
        parentClassId: "Parent",
        content: { nodes: [], edges: [], components: [] },
      },
    ]);
    expect(scripts.map((script) => script.classId)).toEqual([
      "Parent",
      "Child",
    ]);
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command) });
    try {
      await runtime.loadScripts(scripts);
      runtime.start();
      const actor = runtime.spawnScriptedActor({ classId: "Child" })!;
      const sibling = runtime.spawnScriptedActor({ classId: "Child" })!;
      expect(actor.components.map((component) => component.classId)).toEqual([
        "MeshComponent", "ActorComponent", "AreaRectLightComponent", "OutlineComponent",
      ]);
      const latest = new Map(commands.filter((command) => command.type === "setAreaLights").map((command) => [command.slotId, command.lights]));
      expect(latest.size).toBe(2);
      const groups = [...latest.values()];
      for (const lights of groups) {
        expect(lights).toHaveLength(1);
        expect(lights[0]!.properties).toMatchObject({ enabled: true, width: 2, textureGuid: "pattern" });
        expect(lights[0]!.transforms).toHaveLength(2);
        expect(lights[0]!.error).toBeUndefined();
      }
      expect(groups[0]![0]!.id).not.toBe(groups[1]![0]!.id);
      const outlines = new Map(commands.filter((command) => command.type === "setActorOutlines").map((command) => [command.actorId, command.outlines]));
      expect([...outlines.keys()].sort()).toEqual([actor.guid, sibling.guid].sort());
      for (const values of outlines.values()) expect(values).toMatchObject([{ enabled: true, color: [0.2, 0.4, 0.6], width: 3, throughMeshes: true }]);
      expect(outlines.get(actor.guid)![0]!.id).not.toBe(outlines.get(sibling.guid)![0]!.id);
      runtime.getWorld().destroyActor(actor.guid);
      runtime.tick();
      expect(commands.filter((command) => command.type === "despawn").map((command) => command.actorGuid)).toContain(actor.guid);
      expect(commands.filter((command) => command.type === "despawn").map((command) => command.actorGuid)).not.toContain(sibling.guid);
      expect(runtime.getWorld().findActor(sibling.guid)).toBe(sibling);
      expect(sibling.components.find((component) => component.sourceId === "emitter")?.getVariable("width")).toBe(2);
      expect(sibling.components.find((component) => component.sourceId === "ink")?.getVariable("width")).toBe(3);
    } finally {
      runtime.stop();
    }
  });

  it("spawns a Class's copy with the Root Scale its parent sets baked into its top-level components, not the actor's Scale", async () => {
    const { createInProcessRuntime } = await import("@haptic/runtime");
    const scripts = compileGraphDocuments([
      {
        path: "assets/Crate.class.hasset",
        classId: "Crate",
        content: {
          nodes: [],
          edges: [],
          components: [
            { id: "mesh", classId: "MeshComponent", properties: { meshKind: "box" }, parentId: null, transform: { position: [0, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } },
            { id: "lid", classId: "MeshComponent", properties: { meshKind: "box" }, parentId: "mesh", transform: { position: [0, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } },
          ],
          actorDefaults: { rootScale: [2, 3, 2] },
        },
      },
      { path: "assets/Big Crate.class.hasset", classId: "BigCrate", parentClassId: "Crate", content: { nodes: [], edges: [] } },
    ]);
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true });
    try {
      await runtime.loadScripts(scripts);
      runtime.start();
      const actor = runtime.spawnScriptedActor({ classId: "BigCrate" })!;
      const [mesh, lid] = actor.components;
      expect({ ...mesh!.transform.position }).toEqual({ x: 0, y: 3, z: 0 });
      expect({ ...mesh!.transform.scale }).toEqual({ x: 2, y: 3, z: 2 });
      // The child row inherits the scale through its parent; the actor keeps its own Scale.
      expect({ ...lid!.transform.position }).toEqual({ x: 0, y: 1, z: 0 });
      expect({ ...actor.transform.scale }).toEqual({ x: 1, y: 1, z: 1 });
    } finally {
      runtime.stop();
    }
  });

  it("ships empty subsystem classes and their empty user bases so the runtime registers them", async () => {
    const { createInProcessRuntime } = await import("@haptic/runtime");
    const { instantiableSubsystemClassIds } = await import("@haptic/object-model");
    const empty: SerializedGraph = { nodes: [], edges: [] };
    const scripts = compileGraphDocuments([
      { path: "assets/Weather.class.hasset", parentClassId: "SceneSubsystem", content: empty },
      {
        path: "assets/RainWeather.class.hasset",
        parentClassId: "Weather",
        content: {
          ...empty,
          members: [{ id: "v", kind: "variable", name: "Intensity", typeId: "float", defaultValue: 0.5 }],
        },
      },
      { path: "assets/Save.class.hasset", parentClassId: "GameSubsystem", content: empty },
      { path: "assets/Notes.class.hasset", parentClassId: "Object", content: empty },
    ]);
    expect(scripts.map((script) => [script.classId, script.parentClassId])).toEqual([
      ["Weather", "SceneSubsystem"],
      ["RainWeather", "Weather"],
      ["Save", "GameSubsystem"],
    ]);
    expect(scripts[1]!.variables).toEqual([{ id: "v", name: "Intensity", type: "float", defaultValue: 0.5 }]);
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true });
    try {
      await runtime.loadScripts(scripts);
      const registry = runtime.getWorld().classRegistry;
      expect(instantiableSubsystemClassIds(registry, registry.classIds(), "SceneSubsystem")).toEqual([
        "RainWeather",
      ]);
      expect(instantiableSubsystemClassIds(registry, registry.classIds(), "GameSubsystem")).toEqual(["Save"]);
    } finally {
      runtime.stop();
    }
  });

  it("ships variables-only Game Instance classes and their empty bases so the Game Instance gets its defaults", async () => {
    const { createInProcessRuntime } = await import("@haptic/runtime");
    const scripts = compileGraphDocuments([
      { path: "assets/MatchGI.class.hasset", parentClassId: "GameBase", content: { nodes: [], edges: [] } },
      {
        path: "assets/GameBase.class.hasset",
        parentClassId: "GameInstance",
        content: {
          nodes: [],
          edges: [],
          members: [{ id: "v", kind: "variable", name: "Score", typeId: "int", defaultValue: 10 }],
        },
      },
    ]);
    expect(scripts.map((script) => [script.classId, script.parentClassId])).toEqual([
      ["MatchGI", "GameBase"],
      ["GameBase", "GameInstance"],
    ]);
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      gameInstanceClass: "MatchGI",
    });
    try {
      await runtime.loadScripts(scripts);
      const world = runtime.getWorld();
      expect(world.classRegistry.isA("MatchGI", "GameInstance")).toBe(true);
      expect(world.gameInstance?.getVariable("Score")).toBe(10);
    } finally {
      runtime.stop();
    }
  });

  it("recompiles a cached empty class once an ancestor joins a subsystem lineage", () => {
    const cache = new GraphScriptCompileCache();
    const empty: SerializedGraph = { nodes: [], edges: [] };
    const leaf = { path: "assets/Leaf.class.hasset", parentClassId: "Base", content: empty };
    const base = (parentClassId: string) => ({
      path: "assets/Base.class.hasset",
      parentClassId,
      content: empty,
    });
    expect(compileGraphDocuments([base("Object"), leaf], { cache })).toEqual([]);
    expect(
      compileGraphDocuments([base("GameSubsystem"), leaf], { cache }).map((script) => script.classId),
    ).toEqual(["Base", "Leaf"]);
  });

  it("compiles a Switcher Class with no graph or components, so Play registers it with its own entries", async () => {
    const entries = [{ classId: "Card", defaults: {} }];
    const scripts = compileGraphDocuments([{
      path: "assets/Card Switcher.class.hasset", parentClassId: "SceneLayerActorSwitcher",
      content: { nodes: [], edges: [], actorDefaults: { properties: { sceneLayerActors: entries } } },
    }]);
    expect(scripts.map((script) => script.classId)).toEqual(["Card_Switcher"]);
    const { createInProcessRuntime } = await import("@haptic/runtime");
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true });
    try {
      await runtime.loadScripts(scripts);
      const registry = runtime.getWorld().classRegistry;
      expect(registry.isA("Card_Switcher", "SceneLayerActorSwitcher")).toBe(true);
      expect(registry.inheritedVariables("Card_Switcher").find((variable) => variable.name === "sceneLayerActors")?.defaultValue).toEqual(entries);
    } finally {
      runtime.stop();
    }
  });

  it("ships authored prefab components with the compiled class", () => {
    const components = [
      { id: "mesh", classId: "MeshComponent", properties: { meshKind: "box" } },
    ];
    const script = compileGraphDocument(
      { ...tickToLog, components },
      { path: "assets/Hero.class.hasset" },
    );
    expect(script).toHaveProperty("components", components);
  });

  it("ships inherited prefab components alongside the child class's local components", () => {
    const scripts = compileGraphDocuments([
      {
        path: "assets/Parent.class.hasset",
        classId: "Parent",
        content: {
          ...tickToLog,
          components: [
            {
              id: "mesh",
              classId: "MeshComponent",
              properties: { meshKind: "box" },
            },
          ],
        },
      },
      {
        path: "assets/Child.class.hasset",
        classId: "Child",
        parentClassId: "Parent",
        content: {
          ...tickToLog,
          components: [
            {
              id: "collider",
              classId: "ColliderComponent",
              parentId: "mesh",
              properties: {},
            },
          ],
        },
      },
    ]);
    expect(
      scripts
        .find((script) => script.classId === "Child")
        ?.components?.map((component) => component.id),
    ).toEqual(["mesh", "collider"]);
  });

  it("refreshes cached spawn templates after a component property edit", () => {
    const cache = new GraphScriptCompileCache();
    const document = {
      path: "assets/Hero.class.hasset",
      content: {
        ...tickToLog,
        components: [
          {
            id: "mesh",
            classId: "MeshComponent",
            properties: { meshKind: "box" },
          },
        ],
      },
    };
    const first = compileGraphDocuments([document], { cache });
    const changed = {
      ...document,
      content: {
        ...document.content,
        components: [
          {
            id: "mesh",
            classId: "MeshComponent",
            properties: { meshKind: "sphere" },
          },
        ],
      },
    };
    const second = compileGraphDocuments([changed], { cache });
    expect(first[0]?.components?.[0]?.properties.meshKind).toBe("box");
    expect(second[0]?.components?.[0]?.properties.meshKind).toBe("sphere");
    expect(graphCompileSignature([changed])).not.toBe(
      graphCompileSignature([document]),
    );
  });

  it("refreshes a cached child's inherited spawn template after the parent changes", () => {
    const cache = new GraphScriptCompileCache();
    const parent = {
      path: "assets/Parent.class.hasset",
      classId: "Parent",
      content: {
        ...tickToLog,
        components: [
          {
            id: "mesh",
            classId: "MeshComponent",
            properties: { meshKind: "box" },
          },
        ],
      },
    };
    const child = {
      path: "assets/Child.class.hasset",
      classId: "Child",
      parentClassId: "Parent",
      content: { ...tickToLog, components: [] },
    };
    compileGraphDocuments([parent, child], { cache });
    const changed = {
      ...parent,
      content: {
        ...parent.content,
        components: [
          {
            id: "mesh",
            classId: "MeshComponent",
            properties: { meshKind: "sphere" },
          },
        ],
      },
    };
    const scripts = compileGraphDocuments([changed, child], { cache });
    expect(
      scripts.find((script) => script.classId === "Child")?.components?.[0]
        ?.properties.meshKind,
    ).toBe("sphere");
  });
  it("derives a stable class id from the graph path", () => {
    expect(classIdForGraphPath("assets/main.class.hasset")).toBe("main");
    expect(classIdForGraphPath("assets/hero.class.hasset")).toBe("hero");
    expect(classIdForGraphPath("")).toBe("Asset");
    expect(classIdForGraphPath("assets/HUD.class.hasset")).toBe("HUD");
  });

  it("compiles a typed Input Axis event using its binding asset identity", () => {
    const script = compileGraphDocument(
      {
        nodes: [
          {
            id: "axis",
            type: "input.axisEvent",
            position: { x: 0, y: 80 },
            data: { "default:binding": { Input: { Name: "Move", Asset: "move" } }, valueType: "2d" },
          },
          {
            id: "print",
            type: "debug.print",
            position: { x: 200, y: 0 },
            data: { key: "axis" },
          },
        ],
        edges: [
          {
            id: "e1",
            source: "axis",
            target: "print",
            sourceHandle: "held",
            targetHandle: "execIn",
          },
          {
            id: "e2",
            source: "axis",
            target: "print",
            sourceHandle: "value",
            targetHandle: "value",
          },
        ],
      },
      { path: "assets/main.class.hasset" },
    );
    expect(script?.source).toContain("ctx.getInputState");
    expect(script?.source).toContain('"Asset":"move"');
  });

  it("compiles a serialized graph into a runtime script bundle", () => {
    const script = compileGraphDocument(tickToLog, {
      path: "assets/main.class.hasset",
    });
    expect(script).not.toBeNull();
    expect(script!.classId).toBe("main");
    expect(script!.source).toContain("export function onTick(ctx)");
    expect(script!.source).toContain("ctx.log");
    expect(script!.entryPoints).toEqual([
      { name: "onTick", event: "onTick", nodeId: "tick", graphId: "event-graph", title: "Event Tick", isAsync: false },
    ]);
    expect(script!.anchors.some((a) => a.nodeId === "log")).toBe(true);
  });

  it("compiles a fresh Actor Class's auto-disabled default events to no entry points, and a wired one to its entry point", () => {
    const fresh = createDefaultLogicGraphSerialized(defaultNodeRegistry(), { parentClass: "Actor" });
    const path = "assets/Walker.class.hasset";
    const events = (graph: SerializedGraph) => compileGraphDocument(graph, { path })?.entryPoints.map((entry) => entry.event) ?? [];
    expect(events(fresh)).toEqual([]);
    // Wired through the editor's commit, Tick loses its auto-disabled mark and ticks.
    const wired = commitLogicGraph("graph", fresh, {
      ...fresh,
      nodes: [...fresh.nodes, { id: "log", type: "debug.log", position: { x: 500, y: 200 }, data: { message: "tick" } }],
      edges: [{ id: "w", source: "event-tick", sourceHandle: "execOut", target: "log", targetHandle: "execIn" }],
    });
    if (wired.kind !== "graph") throw new Error("A Class commits a graph.");
    expect(events(wired.graph)).toEqual(["onTick"]);
  });

  it("names the Class and each entry point as the graph shows them, for the Profiler's Scripts view", () => {
    const script = compileGraphDocument({
      ...tickToLog,
      members: [{ id: "fn-open", kind: "function", name: "Open Door", pins: [] }],
      functionGraphs: { "fn-open": { nodes: [{ id: "in", type: "flow.function.input", position: { x: 0, y: 0 }, data: {} }], edges: [] } },
    } as SerializedGraph, { path: "assets/Front Door.class.hasset" });
    expect(script?.className).toBe(classDisplayNameForGraphPath("assets/Front Door.class.hasset"));
    expect(script?.entryPoints.map(({ name, graphId, nodeId, title }) => ({ name, graphId, nodeId, title }))).toEqual([
      { name: "onTick", graphId: "event-graph", nodeId: "tick", title: "Event Tick" },
      { name: "Open_Door", graphId: "Open_Door", nodeId: "in", title: "Open Door" },
    ]);
  });

  it("copies Class member interfaces, variables, and parentClass onto the bundle", () => {
    const script = compileGraphDocument(
      {
        ...tickToLog,
        members: [
          {
            id: "var-health",
            kind: "variable",
            name: "health",
            typeId: "float",
            defaultValue: 80,
          },
          {
            id: "iface-1",
            kind: "interface",
            name: "Damageable",
            assetGuid: "iface-damageable",
          },
        ],
      },
      { path: "assets/Hero.class.hasset", parentClassId: "Actor" },
    );
    expect(script?.parentClassId).toBe("Actor");
    expect(script?.implementedInterfaces).toEqual(["iface-damageable"]);
    expect(script?.variables).toEqual([
      { id: "var-health", name: "health", type: "float", defaultValue: 80 },
    ]);
  });

  it("copies asset variable guid defaultValue onto the bundle", () => {
    const script = compileGraphDocument(
      {
        ...tickToLog,
        members: [
          {
            id: "var-cue",
            kind: "variable",
            name: "cue",
            typeId: "asset",
            typeClassId: "Audio",
            defaultValue: "audio-1",
          },
        ],
      },
      { path: "assets/Hero.class.hasset", parentClassId: "Actor" },
    );
    expect(script?.variables).toEqual([
      { id: "var-cue", name: "cue", type: "asset", typeClassId: "Audio", defaultValue: "audio-1" },
    ]);
  });

  it("copies Class variable Array/Map containers onto the bundle", () => {
    const script = compileGraphDocument(
      {
        ...tickToLog,
        members: [
          {
            id: "var-hits",
            kind: "variable",
            name: "hits",
            typeId: "rotator",
            container: "array",
            defaultValue: [],
          },
          {
            id: "var-by-name",
            kind: "variable",
            name: "byName",
            typeId: "float",
            container: "map",
            keyTypeId: "string",
          },
        ],
      },
      { path: "assets/Hero.class.hasset", parentClassId: "Actor" },
    );
    expect(script?.variables).toEqual([
      { id: "var-hits", name: "hits", type: "rotator", container: "array", defaultValue: [] },
      { id: "var-by-name", name: "byName", type: "float", container: "map", keyTypeId: "string" },
    ]);
  });

  it("excludes function-local variables from the bundle and emits lets in the function export", () => {
    const script = compileGraphDocument(
      {
        nodes: [
          {
            id: "begin",
            type: "flow.event.beginPlay",
            position: { x: 0, y: 0 },
            data: {},
          },
        ],
        edges: [],
        members: [
          { id: "fn-1", kind: "function", name: "Jump" },
          {
            id: "var-1",
            kind: "variable",
            name: "Health",
            typeId: "float",
            defaultValue: 80,
          },
          {
            id: "loc-1",
            kind: "variable",
            name: "Temp",
            typeId: "float",
            defaultValue: 3,
            functionId: "fn-1",
          },
        ],
        functionGraphs: {
          "fn-1": {
            nodes: [
              {
                id: "in",
                type: "flow.function.input",
                position: { x: 0, y: 0 },
                data: {
                  __protected: true,
                  pins: [
                    { name: "exec", typeId: "exec", direction: "in" },
                    { name: "then", typeId: "exec", direction: "out" },
                  ],
                },
              },
              {
                id: "out",
                type: "flow.function.output",
                position: { x: 200, y: 0 },
                data: {
                  __protected: true,
                  pins: [
                    { name: "exec", typeId: "exec", direction: "in" },
                    { name: "then", typeId: "exec", direction: "out" },
                  ],
                },
              },
            ],
            edges: [
              {
                id: "e1",
                source: "in",
                target: "out",
                sourceHandle: "exec",
                targetHandle: "then",
              },
            ],
          },
        },
      },
      { path: "assets/Hero.class.hasset" },
    );
    expect(script?.variables).toEqual([
      { id: "var-1", name: "Health", type: "float", defaultValue: 80 },
    ]);
    expect(script?.source).toContain("export function Jump(ctx) {");
    expect(script?.source).toContain("let __lv_Temp = 3;");
    const jumpIndex = script?.source.indexOf("export function Jump") ?? -1;
    const beginIndex = script?.source.indexOf("export function onBeginPlay") ?? -1;
    expect(jumpIndex).toBeGreaterThan(-1);
    expect(beginIndex).toBeGreaterThan(-1);
    expect(
      script?.source.slice(jumpIndex).includes("let __lv_Temp = 3;"),
    ).toBe(true);
    expect(
      script?.source.slice(beginIndex, jumpIndex).includes("let __lv_Temp"),
    ).toBe(false);
  });

  const waitPins: GraphClassMemberPin[] = [
    { name: "exec", typeId: "exec", direction: "in" },
    { name: "then", typeId: "exec", direction: "out" },
    { name: "result", typeId: "float", direction: "out" },
  ];

  function delayFunctionSlice(): NonNullable<SerializedGraph["functionGraphs"]>[string] {
    return {
      nodes: [
        {
          id: "in",
          type: "flow.function.input",
          position: { x: 0, y: 0 },
          data: { __protected: true, pins: waitPins },
        },
        {
          id: "delay",
          type: "timers.delay",
          position: { x: 160, y: 0 },
          data: { duration: 0.25 },
        },
        {
          id: "out",
          type: "flow.function.output",
          position: { x: 320, y: 0 },
          data: { __protected: true, pins: waitPins, "default:result": 7 },
        },
      ],
      edges: [
        {
          id: "e1",
          source: "in",
          target: "delay",
          sourceHandle: "exec",
          targetHandle: "execIn",
        },
        {
          id: "e2",
          source: "delay",
          target: "out",
          sourceHandle: "execOut",
          targetHandle: "then",
        },
      ],
    };
  }

  function heroCallsWaitGraph(options?: {
    nestedCaller?: boolean;
  }): SerializedGraph {
    const members: SerializedGraph["members"] = [
      { id: "fn-wait", kind: "function", name: "Wait", pins: waitPins },
    ];
    const functionGraphs: NonNullable<SerializedGraph["functionGraphs"]> = {
      "fn-wait": delayFunctionSlice(),
    };
    if (options?.nestedCaller) {
      members.push({
        id: "fn-wrap",
        kind: "function",
        name: "WaitThenJump",
        pins: waitPins,
      });
      functionGraphs["fn-wrap"] = {
        nodes: [
          {
            id: "in",
            type: "flow.function.input",
            position: { x: 0, y: 0 },
            data: { __protected: true, pins: waitPins },
          },
          {
            id: "call",
            type: "functions.call",
            position: { x: 160, y: 0 },
            data: {
              functionName: "Wait",
              classId: "Hero",
              implicitSelf: true,
              pins: waitPins,
            },
          },
          {
            id: "out",
            type: "flow.function.output",
            position: { x: 320, y: 0 },
            data: { __protected: true, pins: waitPins },
          },
        ],
        edges: [
          {
            id: "e1",
            source: "in",
            target: "call",
            sourceHandle: "exec",
            targetHandle: "exec",
          },
          {
            id: "e2",
            source: "call",
            target: "out",
            sourceHandle: "then",
            targetHandle: "then",
          },
          {
            id: "e3",
            source: "call",
            target: "out",
            sourceHandle: "result",
            targetHandle: "result",
          },
        ],
      };
    }
    const callName = options?.nestedCaller ? "WaitThenJump" : "Wait";
    return {
      nodes: [
        {
          id: "begin",
          type: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          data: {},
        },
        {
          id: "call",
          type: "functions.call",
          position: { x: 200, y: 0 },
          data: {
            functionName: callName,
            classId: "Hero",
            implicitSelf: true,
            pins: waitPins,
          },
        },
        {
          id: "log",
          type: "debug.log",
          position: { x: 400, y: 0 },
          data: {},
        },
      ],
      edges: [
        {
          id: "e1",
          source: "begin",
          target: "call",
          sourceHandle: "execOut",
          targetHandle: "exec",
        },
        {
          id: "e2",
          source: "call",
          target: "log",
          sourceHandle: "then",
          targetHandle: "execIn",
        },
        {
          id: "e3",
          source: "call",
          target: "log",
          sourceHandle: "result",
          targetHandle: "message",
        },
      ],
      members,
      functionGraphs,
    };
  }

  it("awaits Call Function when the local Function contains Delay", () => {
    const script = compileGraphDocument(heroCallsWaitGraph(), {
      path: "assets/Hero.class.hasset",
      classId: "Hero",
    });
    expect(script?.source).toMatch(/\(yield ctx\.invokeFunction\([^,]+,\s*"Wait"/);
    expect(script?.source).toContain("export function onBeginPlay(ctx) {\n  return __latent(");
    expect(script?.source).toContain("export function Wait(ctx) {\n  return __latent(");
    expect(
      script?.entryPoints.find((entry) => entry.event === "onBeginPlay")?.isAsync,
    ).toBe(true);
  });

  it("awaits a nested Call when the callee Function contains Delay", () => {
    const script = compileGraphDocument(heroCallsWaitGraph({ nestedCaller: true }), {
      path: "assets/Hero.class.hasset",
      classId: "Hero",
    });
    expect(script?.source).toMatch(
      /\(yield ctx\.invokeFunction\([^,]+,\s*"WaitThenJump"/,
    );
    expect(script?.source).toMatch(/\(yield ctx\.invokeFunction\([^,]+,\s*"Wait"/);
    expect(script?.source).toContain("export function WaitThenJump(ctx) {\n  return __latent(");
  });

  it("does not await Call Function when the Function is synchronous", () => {
    const script = compileGraphDocument(
      {
        nodes: [
          {
            id: "begin",
            type: "flow.event.beginPlay",
            position: { x: 0, y: 0 },
            data: {},
          },
          {
            id: "call",
            type: "functions.call",
            position: { x: 200, y: 0 },
            data: {
              functionName: "Jump",
              classId: "Hero",
              implicitSelf: true,
              pins: waitPins,
            },
          },
        ],
        edges: [
          {
            id: "e1",
            source: "begin",
            target: "call",
            sourceHandle: "execOut",
            targetHandle: "exec",
          },
        ],
        members: [{ id: "fn-1", kind: "function", name: "Jump", pins: waitPins }],
        functionGraphs: {
          "fn-1": {
            nodes: [
              {
                id: "in",
                type: "flow.function.input",
                position: { x: 0, y: 0 },
                data: { __protected: true, pins: waitPins },
              },
              {
                id: "out",
                type: "flow.function.output",
                position: { x: 200, y: 0 },
                data: { __protected: true, pins: waitPins },
              },
            ],
            edges: [
              {
                id: "e1",
                source: "in",
                target: "out",
                sourceHandle: "exec",
                targetHandle: "then",
              },
            ],
          },
        },
      },
      { path: "assets/Hero.class.hasset", classId: "Hero" },
    );
    expect(script?.source).not.toMatch(/\(yield ctx\.invokeFunction/);
    expect(script?.source).toContain("export function onBeginPlay");
    expect(script?.source).toContain("export function Jump");
  });

  it("returns null for an empty graph", () => {
    expect(
      compileGraphDocument({ nodes: [], edges: [] }, { path: "a.class.hasset" }),
    ).toBeNull();
  });

  it("keeps compiling after one graph fails codegen", () => {
    const broken = {
      nodes: [{ id: "x", type: "flow.entry", position: { x: 0, y: 0 } }],
      edges: [],
    } as unknown as SerializedGraph;
    const scripts = compileGraphDocuments([
      { path: "broken.class.hasset", content: broken },
      { path: "main.class.hasset", content: tickToLog },
    ]);
    expect(scripts.map((s) => s.classId)).toContain("main");
  });

  it("strips Print from export compiles and keeps it for Play", () => {
    const tickToPrint: SerializedGraph = {
      nodes: [
        {
          id: "tick",
          type: "flow.event.tick",
          position: { x: 0, y: 0 },
          data: {},
        },
        {
          id: "print",
          type: "debug.print",
          position: { x: 200, y: 0 },
          data: { value: "debug" },
        },
        {
          id: "log",
          type: "debug.log",
          position: { x: 400, y: 0 },
          data: { message: "kept" },
        },
      ],
      edges: [
        {
          id: "e1",
          source: "tick",
          target: "print",
          sourceHandle: "execOut",
          targetHandle: "execIn",
        },
        {
          id: "e2",
          source: "print",
          target: "log",
          sourceHandle: "execOut",
          targetHandle: "execIn",
        },
      ],
    };
    const play = compileGraphDocument(tickToPrint, {
      path: "assets/main.class.hasset",
    });
    expect(play?.source).toContain("ctx.print");
    expect(play?.source).toContain("ctx.log");
    expect(play?.source).toContain("ctx.checkInfiniteLoop(");
    const preview = compileGraphDocuments([
      { path: "assets/main.class.hasset", content: tickToPrint },
    ]);
    expect(preview[0]?.source).toContain("ctx.print");
    expect(preview[0]?.source).toContain("ctx.checkInfiniteLoop(");
    const exported = compileGraphDocuments(
      [{ path: "assets/main.class.hasset", content: tickToPrint }],
      { stripDevelopmentOnly: true },
    );
    expect(exported[0]?.source).not.toContain("ctx.print");
    expect(exported[0]?.source).toContain("ctx.log");
    expect(exported[0]?.source).not.toContain("checkInfiniteLoop");
  });

  it("instruments event and function graphs for the graph debugger only when a Simulation asks", () => {
    const withFunction: SerializedGraph = {
      ...tickToLog,
      members: [{ id: "fn-open", kind: "function", name: "Open Door", pins: [] }],
      functionGraphs: { "fn-open": { nodes: tickToLog.nodes, edges: tickToLog.edges } },
    } as SerializedGraph;
    const path = "assets/main.class.hasset";
    const plain = compileGraphDocument(withFunction, { path });
    expect(plain?.source).not.toContain("__dbg");

    const traced = compileGraphDocument(withFunction, { path, instrumentExecutionTrace: true });
    expect(traced?.source).toContain('ctx.debugTrace.graph("assets/main.class.hasset", "event-graph")');
    // A function graph reports under its export name, which the editor maps from the member name.
    expect(traced?.source).toContain('ctx.debugTrace.graph("assets/main.class.hasset", "Open_Door")');

    const released = compileGraphDocument(withFunction, { path, instrumentExecutionTrace: true, stripDevelopmentOnly: true });
    expect(released?.source).not.toContain("__dbg");
  });

  it("compiles OnCommandRun into a core console command", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "run",
          type: "flow.event.commandRun",
          position: { x: 0, y: 0 },
          data: {
            commandName: "heal",
            description: "Heal the player",
            category: "game",
            parameters: [{ name: "amount", type: "float" }],
          },
        },
        {
          id: "report",
          type: "debug.reportCommand",
          position: { x: 200, y: 0 },
          data: { success: true, output: "ok" },
        },
      ],
      edges: [
        {
          id: "e1",
          source: "run",
          target: "report",
          sourceHandle: "execOut",
          targetHandle: "execIn",
        },
      ],
    };
    const script = compileGraphDocument(graph, {
      path: "assets/HealCommand.class.hasset",
    });
    expect(script?.command).toEqual({
      name: "heal",
      description: "Heal the player",
      category: "game",
      parameters: [{ name: "amount", type: "float" }],
    });
    expect(script?.entryPoints.some((entry) => entry.event === "onCommandRun")).toBe(
      true,
    );
  });

  it("binds leftover On Hit to the sole prefab collider at Play compile", () => {
    const script = compileGraphDocument(
      {
        nodes: [
          {
            id: "hit",
            type: "flow.event.hit",
            position: { x: 0, y: 0 },
            data: {},
          },
          {
            id: "log",
            type: "debug.log",
            position: { x: 200, y: 0 },
            data: { message: "hit" },
          },
        ],
        edges: [
          {
            id: "e1",
            source: "hit",
            target: "log",
            sourceHandle: "execOut",
            targetHandle: "execIn",
          },
        ],
        components: [
          { id: "col-a", classId: "ColliderComponent", properties: {} },
        ],
      },
      {
        path: "assets/Hero.class.hasset",
        classId: "Hero",
        parentClassId: "Actor",
      },
    );
    expect(script?.entryPoints).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ event: "onHit", componentId: "col-a" }),
      ]),
    );
  });

  it("does not guess among duplicate colliders when compiling leftover On Hit", () => {
    const script = compileGraphDocument(
      {
        nodes: [
          {
            id: "hit",
            type: "flow.event.hit",
            position: { x: 0, y: 0 },
            data: {},
          },
        ],
        edges: [],
        components: [
          { id: "col-a", classId: "ColliderComponent", properties: {} },
          { id: "col-b", classId: "ColliderComponent", properties: {} },
        ],
      },
      {
        path: "assets/Hero.class.hasset",
        classId: "Hero",
        parentClassId: "Actor",
      },
    );
    expect(script?.entryPoints.some((entry) => entry.componentId)).toBe(false);
  });

  it("copies actorDefaults from the serialized graph onto the bundle", () => {
    const script = compileGraphDocument(
      {
        ...tickToLog,
        actorDefaults: { generateHitEvents: false, generateOverlapEvents: true },
      },
      { path: "assets/Hero.class.hasset" },
    );
    expect(script?.actorDefaults).toEqual({
      generateHitEvents: false,
      generateOverlapEvents: true,
    });
  });

  it("copies gameInstanceDefaults from the serialized graph onto the bundle", () => {
    const script = compileGraphDocument(
      { ...tickToLog, gameInstanceDefaults: { tickOnPause: true } },
      { path: "assets/Session.class.hasset" },
    );
    expect(script?.gameInstanceDefaults).toEqual({ tickOnPause: true });
  });
});

describe("graphCompileSignature", () => {
  it("writes out where a Data Tree's entries are once, and still changes with them", () => {
    let written = 0;
    const paths = (sword: string) => Object.defineProperty({ e: sword }, "toJSON", { value() { written += 1; return { e: sword }; } }) as { e: string };
    const signature = (dataEntryPaths: object) => graphCompileSignature([{ path: "a.class.hasset", content: tickToLog }], undefined, undefined, undefined, { enums: {}, structs: {}, dataEntryPaths } as never);
    const sword = { name: "Items", paths: paths("Sword") };
    const first = signature({ items: sword });
    // A new index around the same tree, as every keystroke builds one.
    expect(signature({ items: sword })).toBe(first);
    expect(written).toBe(1);
    expect(signature({ items: { name: "Items", paths: paths("Blade") } })).not.toBe(first);
    expect(signature({ items: { ...sword, name: "Things" } })).not.toBe(first);
  });

  it("requires recompilation after tag changes but ignores registry order and allocation state", () => {
    const documents = [{ path: "assets/Tags.class.hasset", content: tagMatchGraph() }];
    const compiled = graphCompileSignature(documents, undefined, stateTags);
    expect(graphsNeedCompile(
      graphCompileSignature(documents, undefined, movedStateTags), compiled,
    )).toBe(true);
    expect(graphsNeedCompile(
      graphCompileSignature(documents, undefined, {
        tags: [...stateTags.tags].reverse(), nextId: 100,
      }), compiled,
    )).toBe(false);
  });

  it("ignores node positions so layout does not count as a compile change", () => {
    const moved: SerializedGraph = {
      ...tickToLog,
      nodes: tickToLog.nodes.map((node) => ({
        ...node,
        position: { x: node.position.x + 40, y: node.position.y + 10 },
      })),
    };
    expect(
      graphCompileSignature([{ path: "assets/main.class.hasset", content: tickToLog }]),
    ).toBe(
      graphCompileSignature([{ path: "assets/main.class.hasset", content: moved }]),
    );
  });

  it("changes when node data or edges change", () => {
    const edited: SerializedGraph = {
      ...tickToLog,
      nodes: tickToLog.nodes.map((node) =>
        node.id === "log"
          ? { ...node, data: { message: "goodbye" } }
          : node,
      ),
    };
    const disconnected: SerializedGraph = { ...tickToLog, edges: [] };
    // Actor Defaults are copied onto the compiled bundle, so they recompile too.
    const actorDefaults: SerializedGraph = { ...tickToLog, actorDefaults: { generateHitEvents: false } };
    const base = graphCompileSignature([
      { path: "assets/main.class.hasset", content: tickToLog },
    ]);
    expect(
      graphCompileSignature([{ path: "assets/main.class.hasset", content: edited }]),
    ).not.toBe(base);
    expect(
      graphCompileSignature([
        { path: "assets/main.class.hasset", content: disconnected },
      ]),
    ).not.toBe(base);
    expect(
      graphCompileSignature([{ path: "assets/main.class.hasset", content: actorDefaults }]),
    ).not.toBe(base);
    const gameInstanceDefaults: SerializedGraph = { ...tickToLog, gameInstanceDefaults: { tickOnPause: true } };
    expect(
      graphCompileSignature([{ path: "assets/main.class.hasset", content: gameInstanceDefaults }]),
    ).not.toBe(base);
  });

  it("changes when a Class's saved parent changes", () => {
    const document = { path: "assets/main.class.hasset", content: tickToLog };
    expect(
      graphCompileSignature([{ ...document, parentClassId: "Pawn" }]),
    ).not.toBe(graphCompileSignature([{ ...document, parentClassId: "Actor" }]));
  });

  it("is order-independent across documents", () => {
    const other: SerializedGraph = { nodes: [], edges: [] };
    const a = { path: "assets/a.class.hasset", content: tickToLog };
    const b = { path: "assets/b.class.hasset", content: other };
    expect(graphCompileSignature([a, b])).toBe(graphCompileSignature([b, a]));
  });

  it("changes when a function graph changes", () => {
    const withFn: SerializedGraph = {
      ...tickToLog,
      functionGraphs: {
        "fn-1": {
          nodes: [
            {
              id: "in",
              type: "flow.function.input",
              position: { x: 0, y: 0 },
              data: { __protected: true },
            },
          ],
          edges: [],
        },
      },
    };
    const base = graphCompileSignature([
      { path: "assets/hero.class.hasset", content: tickToLog },
    ]);
    expect(
      graphCompileSignature([
        { path: "assets/hero.class.hasset", content: withFn },
      ]),
    ).not.toBe(base);
  });

  it("ignores function-graph node positions the same way as the event graph", () => {
    const functionGraph: SerializedGraph = {
      ...tickToLog,
      functionGraphs: {
        "fn-1": {
          nodes: [
            {
              id: "in",
              type: "flow.function.input",
              position: { x: 0, y: 0 },
              data: { __protected: true },
            },
          ],
          edges: [],
        },
      },
    };
    const nudged: SerializedGraph = {
      ...functionGraph,
      functionGraphs: {
        "fn-1": {
          nodes: [
            {
              id: "in",
              type: "flow.function.input",
              position: { x: 80, y: 40 },
              data: { __protected: true },
            },
          ],
          edges: [],
        },
      },
    };
    const edited: SerializedGraph = {
      ...functionGraph,
      functionGraphs: {
        "fn-1": {
          nodes: [
            {
              id: "in",
              type: "flow.function.input",
              position: { x: 0, y: 0 },
              data: { __protected: true, note: "changed" },
            },
          ],
          edges: [],
        },
      },
    };
    const path = "assets/hero.class.hasset";
    expect(graphCompileSignature([{ path, content: functionGraph }])).toBe(
      graphCompileSignature([{ path, content: nudged }]),
    );
    expect(graphCompileSignature([{ path, content: functionGraph }])).not.toBe(
      graphCompileSignature([{ path, content: edited }]),
    );
  });

  it("changes when Class member defaults change", () => {
    const withHealth: SerializedGraph = {
      ...tickToLog,
      members: [
        {
          id: "health",
          kind: "variable",
          name: "Health",
          typeId: "float",
          defaultValue: 100,
        },
      ],
    };
    const lowered: SerializedGraph = {
      ...withHealth,
      members: [{ ...withHealth.members![0]!, defaultValue: 50 }],
    };
    const path = "assets/hero.class.hasset";
    const base = graphCompileSignature([{ path, content: withHealth }]);
    expect(graphCompileSignature([{ path, content: tickToLog }])).not.toBe(base);
    expect(graphCompileSignature([{ path, content: lowered }])).not.toBe(base);
  });
});

describe("graphsNeedCompile", () => {
  it("is true before any compile and false when the signature matches", () => {
    const signature = graphCompileSignature([
      { path: "assets/main.class.hasset", content: tickToLog },
    ]);
    expect(graphsNeedCompile(signature, null)).toBe(true);
    expect(graphsNeedCompile(signature, signature)).toBe(false);
    expect(graphsNeedCompile(`${signature}-edited`, signature)).toBe(true);
  });
});

describe("GraphScriptCompileCache", () => {
  it("compiles a library Call with the function's current inputs, again when only the library changes", () => {
    const EXEC = [
      { name: "exec", typeId: "exec", direction: "in" as const },
      { name: "then", typeId: "exec", direction: "out" as const },
    ];
    const library = (input: string): SerializedGraph => ({
      nodes: [],
      edges: [],
      members: [{ id: "clamp", kind: "function", name: "Clamp Score", pins: [...EXEC, { name: input, typeId: "int", direction: "in" }] }],
    });
    // Placed while the input was Score; the library has since renamed it.
    const hero: SerializedGraph = {
      nodes: [
        { id: "tick", type: "flow.event.tick", position: { x: 0, y: 0 }, data: {} },
        {
          id: "call",
          type: "functions.call",
          position: { x: 200, y: 0 },
          data: {
            memberId: "clamp",
            functionName: "Clamp Score",
            classId: "ScoreLib",
            implicitSelf: true,
            static: true,
            pins: [...EXEC, { name: "Score", typeId: "int", direction: "in" }],
          },
        },
      ],
      edges: [{ id: "e1", source: "tick", sourceHandle: "execOut", target: "call", targetHandle: "exec" }],
    };
    const cache = new GraphScriptCompileCache();
    const compileHero = (input: string) => compileGraphDocuments([
      { path: "assets/ScoreLib.class.hasset", classId: "ScoreLib", parentClassId: "FunctionLibrary", content: library(input) },
      { path: "assets/Hero.class.hasset", classId: "Hero", parentClassId: "Actor", content: hero },
    ], { cache }).find((script) => script.classId === "Hero")!;
    const points = compileHero("Points");
    expect(points.source).toContain("Points:");
    expect(points.source).not.toContain("Score:");
    // Hero's document is the same object; its Call still compiles with the library's new signature.
    const bonus = compileHero("Bonus");
    expect(bonus.source).toContain("Bonus:");
    expect(bonus.source).not.toContain("Points:");
  });

  it("evicts the least recently used editor compile without invalidating borrowed bundles", () => {
    const cache = new GraphScriptCompileCache({ maxEntries: 2 });
    const document = (name: string) => ({ path: `assets/${name}.class.hasset`, content: tickToLog });
    const first = compileGraphDocuments([document("First")], { cache })[0]!;
    const oldSecond = compileGraphDocuments([document("Second")], { cache })[0]!;
    expect(compileGraphDocuments([document("First")], { cache })[0]).toBe(first);
    compileGraphDocuments([document("Third")], { cache });
    expect(cache.graphs.size).toBe(2);
    expect(cache.compiles).toBe(3);
    expect(compileGraphDocuments([document("First")], { cache })[0]).toBe(first);
    const second = compileGraphDocuments([document("Second")], { cache })[0]!;
    expect(second).not.toBe(oldSecond);
    expect(second.source).toBe(oldSecond.source);
    expect(cache.compiles).toBe(4);
    cache.clear();
    expect(cache.retainedBytes).toBe(0);
    expect(first.source).toContain("export function");
  });

  it("keeps instrumented and plain compiles apart, and never splits a release compile on the flag", () => {
    const cache = new GraphScriptCompileCache();
    const documents = [{ path: "assets/Door.class.hasset", content: tickToLog }];
    const plain = compileGraphDocuments(documents, { cache })[0]!;
    const traced = compileGraphDocuments(documents, { cache, instrumentExecutionTrace: true })[0]!;
    expect(cache.compiles).toBe(2);
    expect(plain.source).not.toContain("__dbg");
    expect(traced.source).toContain("__dbg");
    // Each is served from the cache now.
    expect(compileGraphDocuments(documents, { cache })[0]).toBe(plain);
    expect(compileGraphDocuments(documents, { cache, instrumentExecutionTrace: true })[0]).toBe(traced);
    expect(cache.compiles).toBe(2);

    // The compiler drops the trace for a release compile, so asking for it there is the plain release compile.
    const release = compileGraphDocuments(documents, { cache, stripDevelopmentOnly: true })[0]!;
    expect(compileGraphDocuments(documents, { cache, stripDevelopmentOnly: true, instrumentExecutionTrace: true })[0]).toBe(release);
    expect(release.source).not.toContain("__dbg");
  });

  it("probes an Animation Object graph only for a Simulation compile, under the id the canvas reads", async () => {
    const { createDefaultAnimGraph } = await import("@haptic/anim-graph");
    const { compileAnimGraphScripts } = await import("./script-compiler");
    const cache = new GraphScriptCompileCache();
    const documents = [{ guid: "loco", path: "assets/Loco.anim3d.hasset", document: createDefaultAnimGraph() }];
    const objectGraph = (options: Parameters<typeof compileAnimGraphScripts>[1]) =>
      compileAnimGraphScripts(documents, { cache, ...options }).find((script) => script.classId === "AnimGraph:loco")!;
    const plain = objectGraph({});
    const traced = objectGraph({ instrumentExecutionTrace: true });
    expect(plain.source).not.toContain("__dbg");
    expect(traced.source).toContain('ctx.debugTrace.graph("assets/Loco.anim3d.hasset", "animation-object")');
    // Each is cached under its own key, and a release compile never carries the probes.
    expect(objectGraph({})).toBe(plain);
    expect(objectGraph({ instrumentExecutionTrace: true })).toBe(traced);
    expect(objectGraph({ stripDevelopmentOnly: true, instrumentExecutionTrace: true }).source).not.toContain("__dbg");
  });

  it("bounds combined graph and animation retention by bytes and skips oversized results", async () => {
    const { createDefaultAnimGraph } = await import("@haptic/anim-graph");
    const { compileAnimGraphScripts } = await import("./script-compiler");
    const graph = [{ path: "assets/First.class.hasset", content: tickToLog }];
    const animation = [{ guid: "animation", path: "assets/Animation.anim3d.hasset", document: createDefaultAnimGraph() }];
    const measure = new GraphScriptCompileCache();
    compileGraphDocuments(graph, { cache: measure });
    const graphBytes = measure.retainedBytes;
    measure.clear();
    compileAnimGraphScripts(animation, { cache: measure });
    const maxBytes = Math.max(graphBytes, measure.retainedBytes);
    const cache = new GraphScriptCompileCache({ maxBytes });
    const borrowed = compileGraphDocuments(graph, { cache })[0]!;
    compileAnimGraphScripts(animation, { cache });
    expect(cache.retainedBytes).toBeLessThanOrEqual(maxBytes);
    expect(cache.graphs.size).toBe(0);
    expect(cache.animGraphs.size).toBe(1);
    expect(borrowed.source).toContain("export function");
    compileGraphDocuments(graph, { cache });
    expect(cache.compiles).toBe(3);
    expect(cache.animGraphs.size).toBe(0);
    const disabled = new GraphScriptCompileCache({ maxBytes: 1 });
    expect(compileGraphDocuments(graph, { cache: disabled })).toHaveLength(1);
    expect(compileGraphDocuments(graph, { cache: disabled })).toHaveLength(1);
    expect(disabled.compiles).toBe(2);
    expect(disabled.retainedBytes).toBe(0);
    expect(disabled.graphs.size).toBe(0);
  });

  it("recompiles an inferred Data Entry read when its inherited Data Definition changes", async () => {
    const { loadCompiledModule } = await import("@haptic/runtime");
    const cache = new GraphScriptCompileCache();
    const graph: SerializedGraph = {
      nodes: [
        { id: "entry", type: "flow.entry", position: { x: 0, y: 0 }, data: {} },
        { id: "read", type: "data.readEntry", position: { x: 0, y: 0 }, data: { "default:tree": "config", "default:entryPath": "primary" } },
        { id: "log", type: "debug.log", position: { x: 0, y: 0 }, data: {} },
      ],
      edges: [
        { id: "exec", source: "entry", sourceHandle: "execOut", target: "log", targetHandle: "execIn" },
        { id: "value", source: "read", sourceHandle: "value", target: "log", targetHandle: "message" },
      ],
    };
    const documents = [{ path: "assets/Reader.class.hasset", content: graph }];
    const structs = { first: { name: "First", fields: [] }, second: { name: "Second", fields: [] } };
    const readTypes: string[] = [];
    for (const definitionGuid of ["first", "second"]) {
      const bundles = compileGraphDocuments(documents, {
        cache, structs, dataDefinitions: structs, dataAssets: [{ guid: "config", name: "Config", type: "DataTree", entries: [{ id: "primary-id", path: "primary", parentPath: "", effectiveDefinitionGuid: definitionGuid }] }],
      });
      const module = await loadCompiledModule(bundles[0]!, "data-compile-cache");
      await module.run!({
        data: { readEntry: (_reference: string, _entryPath: string, requestedType: string) => { readTypes.push(requestedType); return {}; } },
        formatValue: JSON.stringify, log: () => {}, checkInfiniteLoop: () => {},
      });
    }
    expect(readTypes).toEqual(["first", "second"]);
  });

  it("Play-prepares many graphs without recompiling an unchanged graph", () => {
    const cache = new GraphScriptCompileCache();
    const documents = Array.from({ length: 24 }, (_, index) => ({
      path: `assets/g${index}.class.hasset`,
      content: tickToLog,
    }));
    const first = compileGraphDocuments(documents, { cache });
    expect(first).toHaveLength(24);
    expect(cache.compiles).toBe(24);
    const second = compileGraphDocuments(documents, { cache });
    expect(second.map((script) => script.source)).toEqual(
      first.map((script) => script.source),
    );
    expect(cache.compiles).toBe(24);
    const moved: SerializedGraph = {
      ...tickToLog,
      nodes: tickToLog.nodes.map((node) => ({
        ...node,
        position: { x: 99, y: 40 },
      })),
    };
    compileGraphDocuments(
      documents.map((doc, index) =>
        index === 0 ? { ...doc, content: moved } : doc,
      ),
      { cache },
    );
    expect(cache.compiles).toBe(24);
    const edited: SerializedGraph = {
      ...tickToLog,
      nodes: tickToLog.nodes.map((node) =>
        node.id === "log"
          ? { ...node, data: { message: "changed" } }
          : node,
      ),
    };
    compileGraphDocuments(
      documents.map((doc, index) =>
        index === 0 ? { ...doc, content: edited } : doc,
      ),
      { cache },
    );
    expect(cache.compiles).toBe(25);
  });

  it("does not reuse a Play bundle for a Development Only export compile", () => {
    const cache = new GraphScriptCompileCache();
    compileGraphDocuments(
      [{ path: "assets/main.class.hasset", content: tickToLog }],
      { cache },
    );
    compileGraphDocuments(
      [{ path: "assets/main.class.hasset", content: tickToLog }],
      { cache, stripDevelopmentOnly: true },
    );
    expect(cache.compiles).toBe(2);
  });

  it("awaits a Call Function whose target on another class contains Delay", () => {
    const guard: SerializedGraph = {
      nodes: [],
      edges: [],
      members: [
        {
          id: "fn-wait",
          kind: "function",
          name: "Wait",
          pins: [
            { name: "exec", typeId: "exec", direction: "in" },
            { name: "then", typeId: "exec", direction: "out" },
          ],
        },
      ],
      functionGraphs: {
        "fn-wait": {
          nodes: [
            {
              id: "in",
              type: "flow.function.input",
              position: { x: 0, y: 0 },
              data: {
                __protected: true,
                pins: [
                  { name: "exec", typeId: "exec", direction: "in" },
                  { name: "then", typeId: "exec", direction: "out" },
                ],
              },
            },
            {
              id: "delay",
              type: "timers.delay",
              position: { x: 160, y: 0 },
              data: { duration: 0.25 },
            },
            {
              id: "out",
              type: "flow.function.output",
              position: { x: 320, y: 0 },
              data: {
                __protected: true,
                pins: [
                  { name: "exec", typeId: "exec", direction: "in" },
                  { name: "then", typeId: "exec", direction: "out" },
                ],
              },
            },
          ],
          edges: [
            {
              id: "e1",
              source: "in",
              target: "delay",
              sourceHandle: "exec",
              targetHandle: "execIn",
            },
            {
              id: "e2",
              source: "delay",
              target: "out",
              sourceHandle: "execOut",
              targetHandle: "then",
            },
          ],
        },
      },
    };
    const caller: SerializedGraph = {
      nodes: [
        {
          id: "begin",
          type: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          data: {},
        },
        {
          id: "call",
          type: "functions.call",
          position: { x: 200, y: 0 },
          data: {
            functionName: "Wait",
            classId: "Guard",
            implicitSelf: false,
            pins: [
              { name: "exec", typeId: "exec", direction: "in" },
              { name: "then", typeId: "exec", direction: "out" },
            ],
          },
        },
      ],
      edges: [
        {
          id: "e1",
          source: "begin",
          target: "call",
          sourceHandle: "execOut",
          targetHandle: "exec",
        },
      ],
    };
    const scripts = compileGraphDocuments([
      {
        path: "assets/Guard.class.hasset",
        content: guard,
        classId: "Guard",
      },
      {
        path: "assets/Caller.class.hasset",
        content: caller,
        classId: "Caller",
      },
    ]);
    const callerScript = scripts.find((script) => script.classId === "Caller");
    expect(callerScript?.source).toMatch(
      /\(yield ctx\.invokeFunction\([^,]+,\s*"Wait"/,
    );
    expect(callerScript?.source).toContain("export function onBeginPlay(ctx) {\n  return __latent(");
  });

  it("recompiles a caller when Delay is added to another class Function", () => {
    const cache = new GraphScriptCompileCache();
    const syncGuard: SerializedGraph = {
      nodes: [],
      edges: [],
      members: [
        {
          id: "fn-wait",
          kind: "function",
          name: "Wait",
          pins: [
            { name: "exec", typeId: "exec", direction: "in" },
            { name: "then", typeId: "exec", direction: "out" },
          ],
        },
      ],
      functionGraphs: {
        "fn-wait": {
          nodes: [
            {
              id: "in",
              type: "flow.function.input",
              position: { x: 0, y: 0 },
              data: {
                __protected: true,
                pins: [
                  { name: "exec", typeId: "exec", direction: "in" },
                  { name: "then", typeId: "exec", direction: "out" },
                ],
              },
            },
            {
              id: "out",
              type: "flow.function.output",
              position: { x: 200, y: 0 },
              data: {
                __protected: true,
                pins: [
                  { name: "exec", typeId: "exec", direction: "in" },
                  { name: "then", typeId: "exec", direction: "out" },
                ],
              },
            },
          ],
          edges: [
            {
              id: "e1",
              source: "in",
              target: "out",
              sourceHandle: "exec",
              targetHandle: "then",
            },
          ],
        },
      },
    };
    const delayedGuard: SerializedGraph = {
      ...syncGuard,
      functionGraphs: {
        "fn-wait": {
          nodes: [
            ...syncGuard.functionGraphs!["fn-wait"]!.nodes.slice(0, 1),
            {
              id: "delay",
              type: "timers.delay",
              position: { x: 160, y: 0 },
              data: { duration: 0.25 },
            },
            ...syncGuard.functionGraphs!["fn-wait"]!.nodes.slice(1),
          ],
          edges: [
            {
              id: "e1",
              source: "in",
              target: "delay",
              sourceHandle: "exec",
              targetHandle: "execIn",
            },
            {
              id: "e2",
              source: "delay",
              target: "out",
              sourceHandle: "execOut",
              targetHandle: "then",
            },
          ],
        },
      },
    };
    const caller: SerializedGraph = {
      nodes: [
        {
          id: "begin",
          type: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          data: {},
        },
        {
          id: "call",
          type: "functions.call",
          position: { x: 200, y: 0 },
          data: {
            functionName: "Wait",
            classId: "Guard",
            implicitSelf: false,
            pins: [
              { name: "exec", typeId: "exec", direction: "in" },
              { name: "then", typeId: "exec", direction: "out" },
            ],
          },
        },
      ],
      edges: [
        {
          id: "e1",
          source: "begin",
          target: "call",
          sourceHandle: "execOut",
          targetHandle: "exec",
        },
      ],
    };
    const first = compileGraphDocuments(
      [
        {
          path: "assets/Guard.class.hasset",
          content: syncGuard,
          classId: "Guard",
        },
        {
          path: "assets/Caller.class.hasset",
          content: caller,
          classId: "Caller",
        },
      ],
      { cache },
    );
    expect(
      first.find((script) => script.classId === "Caller")?.source,
    ).not.toMatch(/\(yield ctx\.invokeFunction/);
    expect(cache.compiles).toBe(2);
    const second = compileGraphDocuments(
      [
        {
          path: "assets/Guard.class.hasset",
          content: delayedGuard,
          classId: "Guard",
        },
        {
          path: "assets/Caller.class.hasset",
          content: caller,
          classId: "Caller",
        },
      ],
      { cache },
    );
    expect(
      second.find((script) => script.classId === "Caller")?.source,
    ).toMatch(/\(yield ctx\.invokeFunction/);
    expect(cache.compiles).toBeGreaterThan(2);
  });

  it("reuses a graph across compiled sets that leave its calls' latency alone, and recompiles it when a reparent makes a call latent", () => {
    const pins = [
      { name: "exec", typeId: "exec", direction: "in" as const },
      { name: "then", typeId: "exec", direction: "out" as const },
    ];
    const withFunction = (name: string, latent: boolean): SerializedGraph => ({
      nodes: [],
      edges: [],
      members: [{ id: `fn-${name}`, kind: "function", name, pins }],
      functionGraphs: {
        [`fn-${name}`]: {
          nodes: [
            { id: "in", type: "flow.function.input", position: { x: 0, y: 0 }, data: { __protected: true, pins } },
            ...(latent ? [{ id: "delay", type: "timers.delay", position: { x: 100, y: 0 }, data: { duration: 0.25 } }] : []),
            { id: "out", type: "flow.function.output", position: { x: 200, y: 0 }, data: { __protected: true, pins } },
          ],
          edges: latent
            ? [
                { id: "e1", source: "in", target: "delay", sourceHandle: "exec", targetHandle: "execIn" },
                { id: "e2", source: "delay", target: "out", sourceHandle: "execOut", targetHandle: "then" },
              ]
            : [{ id: "e1", source: "in", target: "out", sourceHandle: "exec", targetHandle: "then" }],
        },
      },
    });
    const caller: SerializedGraph = {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "call", type: "functions.call", position: { x: 200, y: 0 },
          data: { functionName: "Wait", classId: "Guard", implicitSelf: false, pins } },
      ],
      edges: [{ id: "e1", source: "begin", target: "call", sourceHandle: "execOut", targetHandle: "exec" }],
    };
    const callerDocument = { path: "assets/Caller.class.hasset", content: caller, classId: "Caller" };
    const guard = { path: "assets/Guard.class.hasset", content: withFunction("Wait", false), classId: "Guard" };
    const cache = new GraphScriptCompileCache();
    compileGraphDocuments([callerDocument, guard], { cache });
    expect(cache.compiles).toBe(2);
    // An unrelated latent Function joins the set (Play's closure versus the project): only it compiles.
    compileGraphDocuments([callerDocument, guard, { path: "assets/Napper.class.hasset", content: withFunction("Nap", true), classId: "Napper" }], { cache });
    expect(cache.compiles).toBe(3);
    const waiter = { path: "assets/Waiter.class.hasset", content: withFunction("Wait", true), classId: "Waiter" };
    const unrelated = compileGraphDocuments([callerDocument, guard, waiter], { cache });
    expect(unrelated.find((script) => script.classId === "Caller")?.source).not.toMatch(/\(yield ctx\.invokeFunction/);
    // Reparented under Waiter, Guard inherits its latent Wait with the same latent set: the unchanged Caller
    // must now await it, so it cannot come from the cache.
    const reparented = compileGraphDocuments([callerDocument, { ...guard, parentClassId: "Waiter" }, waiter], { cache });
    expect(reparented.find((script) => script.classId === "Caller")?.source).toMatch(/\(yield ctx\.invokeFunction\([^,]+,\s*"Wait"/);
  });

  it("fingerprints type schemas instead of embedding them in every cache key", () => {
    const cache = new GraphScriptCompileCache();
    const enums = {
      "enum-1": {
        name: "Huge",
        members: Array.from({ length: 80 }, (_, index) => ({
          name: `Member${index}`,
          value: index,
        })),
      },
    };
    compileGraphDocuments(
      [{ path: "assets/main.class.hasset", content: tickToLog }],
      { cache, enums },
    );
    const key = [...cache.graphs.keys()][0] ?? "";
    expect(key).not.toContain("Member79");
    expect(key.length).toBeLessThan(800);
    compileGraphDocuments(
      [{ path: "assets/main.class.hasset", content: tickToLog }],
      { cache, enums: structuredClone(enums) },
    );
    expect(cache.compiles).toBe(1);
    compileGraphDocuments(
      [{ path: "assets/main.class.hasset", content: tickToLog }],
      {
        cache,
        enums: {
          "enum-1": {
            name: "Huge",
            members: [{ name: "Changed", value: 0 }],
          },
        },
      },
    );
    expect(cache.compiles).toBe(2);
  });

  it("fingerprints the Global Event catalog in a cache key, and recompiles when it changes", () => {
    const cache = new GraphScriptCompileCache();
    const globalEvents = (lastField: string) => [{
      guid: "11111111-1111-4111-8111-111111111111",
      name: "Scored",
      fields: Array.from({ length: 80 }, (_, index) => ({ id: `f${index}`, name: index === 79 ? lastField : `Field${index}`, type: "int" })),
    }] as unknown as NonNullable<Parameters<typeof compileGraphDocuments>[1]>["globalEvents"];
    const documents = [{ path: "assets/main.class.hasset", content: tickToLog }];
    compileGraphDocuments(documents, { cache, globalEvents: globalEvents("Field79") });
    const key = [...cache.graphs.keys()][0] ?? "";
    expect(key).not.toContain("Field79");
    compileGraphDocuments(documents, { cache, globalEvents: globalEvents("Field79") });
    expect(cache.compiles).toBe(1);
    compileGraphDocuments(documents, { cache, globalEvents: globalEvents("Renamed") });
    expect(cache.compiles).toBe(2);
    // The key's size does not grow with the catalog.
    expect(new Set([...cache.graphs.keys()].map((entry) => entry.length))).toEqual(new Set([key.length]));
    expect(key.length).toBeLessThan(900);
  });

  it("retries a graph that threw during codegen instead of caching the failure", () => {
    const cache = new GraphScriptCompileCache();
    const broken = {
      nodes: [{ id: "x", type: "flow.entry", position: { x: 0, y: 0 } }],
      edges: [],
    } as unknown as SerializedGraph;
    compileGraphDocuments(
      [{ path: "broken.class.hasset", content: broken }],
      { cache },
    );
    expect(cache.compiles).toBe(1);
    expect(cache.graphs.size).toBe(0);
    compileGraphDocuments(
      [{ path: "broken.class.hasset", content: broken }],
      { cache },
    );
    expect(cache.compiles).toBe(2);
  });

  it("forgets compiled bundles when the project cache is cleared", () => {
    const cache = new GraphScriptCompileCache();
    compileGraphDocuments(
      [{ path: "assets/main.class.hasset", content: tickToLog }],
      { cache },
    );
    cache.clear();
    compileGraphDocuments(
      [{ path: "assets/main.class.hasset", content: tickToLog }],
      { cache },
    );
    expect(cache.compiles).toBe(1);
  });

  it("treats classId and parentClassId as part of the cache key", () => {
    const cache = new GraphScriptCompileCache();
    const doc = { path: "assets/main.class.hasset", content: tickToLog };
    compileGraphDocuments([{ ...doc, classId: "Hero" }], { cache });
    compileGraphDocuments([{ ...doc, classId: "Hero" }], { cache });
    expect(cache.compiles).toBe(1);
    compileGraphDocuments([{ ...doc, classId: "Villain" }], { cache });
    expect(cache.compiles).toBe(2);
    compileGraphDocuments(
      [{ ...doc, classId: "Hero", parentClassId: "Pawn" }],
      { cache },
    );
    expect(cache.compiles).toBe(3);
  });

  it("does not recompile after a function-graph canvas nudge", () => {
    const cache = new GraphScriptCompileCache();
    const withFn: SerializedGraph = {
      ...tickToLog,
      functionGraphs: {
        "fn-1": {
          nodes: [
            {
              id: "in",
              type: "flow.function.input",
              position: { x: 0, y: 0 },
              data: { __protected: true },
            },
          ],
          edges: [],
        },
      },
    };
    const nudged: SerializedGraph = {
      ...withFn,
      functionGraphs: {
        "fn-1": {
          nodes: [
            {
              id: "in",
              type: "flow.function.input",
              position: { x: 120, y: 16 },
              data: { __protected: true },
            },
          ],
          edges: [],
        },
      },
    };
    const doc = { path: "assets/hero.class.hasset", content: withFn };
    compileGraphDocuments([doc], { cache });
    compileGraphDocuments([{ ...doc, content: nudged }], { cache });
    expect(cache.compiles).toBe(1);
  });

  it("recompiles when a Class variable default changes", () => {
    const cache = new GraphScriptCompileCache();
    const withHealth: SerializedGraph = {
      ...tickToLog,
      members: [
        {
          id: "health",
          kind: "variable",
          name: "Health",
          typeId: "float",
          defaultValue: 100,
        },
      ],
    };
    const lowered: SerializedGraph = {
      ...withHealth,
      members: [{ ...withHealth.members![0]!, defaultValue: 1 }],
    };
    const path = "assets/hero.class.hasset";
    compileGraphDocuments([{ path, content: withHealth }], { cache });
    compileGraphDocuments([{ path, content: lowered }], { cache });
    expect(cache.compiles).toBe(2);
  });

  it("caches an empty graph null bundle instead of retrying codegen", () => {
    const cache = new GraphScriptCompileCache();
    const empty: SerializedGraph = { nodes: [], edges: [] };
    expect(
      compileGraphDocuments(
        [{ path: "assets/empty.class.hasset", content: empty }],
        { cache },
      ),
    ).toEqual([]);
    expect(cache.compiles).toBe(1);
    expect([...cache.graphs.values()]).toEqual([null]);
    compileGraphDocuments(
      [{ path: "assets/empty.class.hasset", content: empty }],
      { cache },
    );
    expect(cache.compiles).toBe(1);
  });
});

describe("compileAnimGraphScripts", () => {
  it("refreshes cached animation objects and transition rules after tag hierarchy changes", async () => {
    const { createDefaultAnimGraph } = await import("@haptic/anim-graph");
    const { compileAnimGraphScripts } = await import("./script-compiler");
    const doc = createDefaultAnimGraph();
    doc.animationObject = tagMatchGraph("anim.event.update");
    doc.stateMachine.transitions.push({
      id: "tag-rule", fromStateId: "idle", toStateId: "idle", blendSeconds: 0, priority: 0,
      ruleGraph: {
        nodes: [
          { id: "enter", type: "anim.rule.enterState", position: { x: 200, y: 0 }, data: { __protected: true } },
          { id: "match", type: "tags.matches", position: { x: 0, y: 0 }, data: { "default:value": 2, "default:query": 1 } },
        ],
        edges: [{ id: "condition", source: "match", sourceHandle: "out", target: "enter", targetHandle: "value" }],
      },
    });
    const documents = [{ guid: "tags", path: "assets/Tags.anim3d.hasset", document: doc }];
    const cache = new GraphScriptCompileCache();
    for (const [tagRegistry, expected, message] of [
      [stateTags, true, "matched"],
      [movedStateTags, false, "unrelated"],
    ] as const) {
      const scripts = compileAnimGraphScripts(documents, { cache, tagRegistry });
      const object = scripts.find((script) => script.classId === "AnimGraph:tags");
      const rule = scripts.find((script) => script.classId === "AnimRule:tags:tag-rule");
      expect(object).toBeDefined();
      expect(rule).toBeDefined();
      expect(runTagScript(object!.source, "onUpdateAnimation")).toEqual([message]);
      const evaluate = new Function(
        `${rule!.source.replace(/export function /g, "function ")}\nreturn evaluate;`,
      )() as (ctx: unknown) => { enter: boolean };
      expect(evaluate({}).enter).toBe(expected);
    }
  });

  it("rename an Enum member: an Animation Graph transition rule comparing a stored member still means the same member", async () => {
    // Animation Graph variables take no Enum type; its graphs hold Enum values as node pin defaults, by member id.
    const { createDefaultAnimGraph } = await import("@haptic/anim-graph");
    const { compileAnimGraphScripts } = await import("./script-compiler");
    const doc = createDefaultAnimGraph();
    doc.stateMachine.transitions.push({
      id: "same-team", fromStateId: "idle", toStateId: "idle", blendSeconds: 0, priority: 0,
      ruleGraph: {
        nodes: [
          { id: "enter", type: "anim.rule.enterState", position: { x: 200, y: 0 }, data: { __protected: true } },
          { id: "equal", type: "enum.equals", position: { x: 0, y: 0 }, data: { enumGuid: "enum-team", "default:a": "m-blue", "default:b": "m-blue" } },
        ],
        edges: [{ id: "condition", source: "equal", sourceHandle: "out", target: "enter", targetHandle: "value" }],
      },
    });
    const enums = { "enum-team": { name: "Team", members: [{ id: "m-red", name: "Red", value: 0 }, { id: "m-blue", name: "Navy", value: 1 }] } };
    const rule = compileAnimGraphScripts([{ guid: "teams", path: "assets/Teams.anim3d.hasset", document: doc }], { enums })
      .find((script) => script.classId === "AnimRule:teams:same-team");
    expect(rule?.source).toContain('"Navy"');
    expect(rule?.source).not.toContain("m-blue");
  });

  it("compiles Animation Object lifecycle and each transition rule", async () => {
    const { createDefaultAnimGraph } = await import("@haptic/anim-graph");
    const { compileAnimGraphScripts } = await import("./script-compiler");
    const doc = createDefaultAnimGraph();
    doc.stateMachine.transitions.push({
      id: "idle-to-idle",
      fromStateId: "idle",
      toStateId: "idle",
      blendSeconds: 0,
      priority: 0,
      ruleGraph: {
        nodes: [
          {
            id: "enter-state",
            type: "anim.rule.enterState",
            position: { x: 0, y: 0 },
            data: { __protected: true },
          },
          {
            id: "exit-state",
            type: "anim.rule.exitState",
            position: { x: 0, y: 80 },
            data: { __protected: true },
          },
        ],
        edges: [],
      },
    });
    const scripts = compileAnimGraphScripts([
      { guid: "graph-1", path: "assets/Loco.anim3d.hasset", document: doc },
    ]);
    expect(scripts.map((entry) => entry.classId)).toEqual([
      "AnimGraph:graph-1",
      "AnimRule:graph-1:idle-to-idle",
    ]);
    expect(scripts[0]?.entryPoints.map((entry) => entry.event)).toEqual(
      expect.arrayContaining(["onInitializeAnimation", "onUpdateAnimation"]),
    );
    expect(scripts[1]?.source).toContain("export function evaluate(ctx)");
    expect(scripts[1]?.source).toContain("enter: (true)");
  });

  it("compiles a pose graph's wired data inputs into its own module, and nothing for a graph without any", async () => {
    const { createDefaultAnimGraph } = await import("@haptic/anim-graph");
    const { compileAnimGraphScripts } = await import("./script-compiler");
    const doc = createDefaultAnimGraph();
    doc.variables = [{ id: "var-speed", name: "Speed", typeId: "float", defaultValue: 1 }];
    const idle = doc.stateMachine.states[0]!;
    idle.stateGraph = {
      nodes: [
        ...idle.stateGraph.nodes,
        {
          id: "get-speed",
          type: "variables.get",
          position: { x: 0, y: 200 },
          data: { variableId: "var-speed", variableName: "Speed", typeId: "float", implicitSelf: true },
        },
      ],
      edges: [
        ...idle.stateGraph.edges,
        { id: "rate", source: "get-speed", sourceHandle: "value", target: "player", targetHandle: "playRate" },
      ],
    };
    const scripts = compileAnimGraphScripts([
      { guid: "graph-1", path: "assets/Loco.anim3d.hasset", document: doc },
    ]);
    expect(scripts.map((entry) => entry.classId)).toEqual([
      "AnimGraph:graph-1",
      "AnimPose:graph-1:idle",
    ]);
    expect(scripts[1]?.source).toContain("export function evaluate(ctx)");
    expect(scripts[1]?.source).toMatch(/"player": \{ "playRate": /);
  });

  it("reuses Animation Graph compiles when the document is unchanged", async () => {
    const { createDefaultAnimGraph } = await import("@haptic/anim-graph");
    const { compileAnimGraphScripts, GraphScriptCompileCache } = await import(
      "./script-compiler"
    );
    const cache = new GraphScriptCompileCache();
    const doc = createDefaultAnimGraph();
    const entry = {
      guid: "graph-1",
      path: "assets/Loco.anim3d.hasset",
      document: doc,
    };
    const first = compileAnimGraphScripts([entry], { cache });
    expect(first.length).toBeGreaterThan(0);
    expect(cache.compiles).toBe(1);
    const second = compileAnimGraphScripts([entry], { cache });
    expect(second).toEqual(first);
    expect(cache.compiles).toBe(1);
  });

  it("does not recompile an Animation Graph after a position-only canvas nudge", async () => {
    const { createDefaultAnimGraph } = await import("@haptic/anim-graph");
    const { compileAnimGraphScripts, GraphScriptCompileCache } = await import(
      "./script-compiler"
    );
    const cache = new GraphScriptCompileCache();
    const doc = createDefaultAnimGraph();
    const entry = {
      guid: "graph-1",
      path: "assets/Loco.anim3d.hasset",
      document: doc,
    };
    compileAnimGraphScripts([entry], { cache });
    expect(cache.compiles).toBe(1);
    const nudged = createDefaultAnimGraph();
    nudged.animationObject = {
      ...nudged.animationObject,
      nodes: nudged.animationObject.nodes.map((node) => ({
        ...node,
        position: { x: 99, y: 40 },
      })),
    };
    nudged.stateMachine = {
      ...nudged.stateMachine,
      states: nudged.stateMachine.states.map((state) => ({
        ...state,
        position: { x: 50, y: 80 },
        stateGraph: {
          ...state.stateGraph,
          nodes: state.stateGraph.nodes.map((node) => ({ ...node, position: { x: 7, y: 7 } })),
        },
      })),
    };
    compileAnimGraphScripts(
      [{ guid: "graph-1", path: "assets/Loco.anim3d.hasset", document: nudged }],
      { cache },
    );
    expect(cache.compiles).toBe(1);
  });

  it("recompiles an Animation Graph when animation object data changes", async () => {
    const { createDefaultAnimGraph } = await import("@haptic/anim-graph");
    const { compileAnimGraphScripts, GraphScriptCompileCache } = await import(
      "./script-compiler"
    );
    const cache = new GraphScriptCompileCache();
    const doc = createDefaultAnimGraph();
    compileAnimGraphScripts(
      [{ guid: "graph-1", path: "assets/Loco.anim3d.hasset", document: doc }],
      { cache },
    );
    expect(cache.compiles).toBe(1);
    const edited = createDefaultAnimGraph();
    edited.animationObject = {
      ...edited.animationObject,
      nodes: edited.animationObject.nodes.map((node) =>
        node.id === "event-update"
          ? { ...node, data: { ...node.data, title: "changed" } }
          : node,
      ),
    };
    compileAnimGraphScripts(
      [{ guid: "graph-1", path: "assets/Loco.anim3d.hasset", document: edited }],
      { cache },
    );
    expect(cache.compiles).toBe(2);
  });

  it("does not reuse a Play Animation Graph compile for a Development Only export", async () => {
    const { createDefaultAnimGraph } = await import("@haptic/anim-graph");
    const { compileAnimGraphScripts, GraphScriptCompileCache } = await import(
      "./script-compiler"
    );
    const cache = new GraphScriptCompileCache();
    const entry = {
      guid: "graph-1",
      path: "assets/Loco.anim3d.hasset",
      document: createDefaultAnimGraph(),
    };
    compileAnimGraphScripts([entry], { cache });
    compileAnimGraphScripts([entry], { cache, stripDevelopmentOnly: true });
    expect(cache.compiles).toBe(2);
  });

  it("compiles a one-way Exit State as true even when a variable is wired to it", async () => {
    const { createDefaultAnimGraph } = await import("@haptic/anim-graph");
    const { compileAnimGraphScripts } = await import("./script-compiler");
    const doc = createDefaultAnimGraph();
    doc.stateMachine.states.push({
      id: "run",
      name: "Run",
      position: { x: 300, y: 80 },
      stateGraph: doc.stateMachine.states[0]!.stateGraph,
    });
    doc.stateMachine.transitions.push({
      id: "idle-to-run",
      fromStateId: "idle",
      toStateId: "run",
      blendSeconds: 0,
      priority: 0,
      ruleGraph: {
        nodes: [
          {
            id: "enter-state",
            type: "anim.rule.enterState",
            position: { x: 0, y: 0 },
            data: { __protected: true },
          },
          {
            id: "exit-state",
            type: "anim.rule.exitState",
            position: { x: 0, y: 80 },
            data: { __protected: true },
          },
          {
            id: "get-moving",
            type: "variables.get",
            position: { x: 0, y: 160 },
            data: {
              variableName: "moving",
              typeId: "bool",
              implicitSelf: true,
            },
          },
        ],
        edges: [
          {
            id: "e-exit",
            source: "get-moving",
            target: "exit-state",
            sourceHandle: "value",
            targetHandle: "value",
          },
        ],
      },
    });
    const scripts = compileAnimGraphScripts([
      { guid: "graph-1", path: "assets/Loco.anim3d.hasset", document: doc },
    ]);
    const rule = scripts.find((entry) => entry.classId === "AnimRule:graph-1:idle-to-run");
    expect(rule?.source).toContain("exit: (true)");
    expect(rule?.source).not.toContain("exit-state");
  });
});

describe("class name in null-access errors", () => {
  /** Begin Play into Destroy Actor, whose Target reads an actor of a class that does not exist: always empty. */
  const destroysEmptyReference: SerializedGraph = {
    nodes: [
      { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
      { id: "find", type: "actor.getOfClass", position: { x: 0, y: 120 }, data: { "default:classId": "Ghost" } },
      { id: "destroy", type: "actor.destroy", position: { x: 240, y: 0 }, data: { title: "Destroy Actor" } },
    ],
    edges: [
      { id: "e1", source: "begin", target: "destroy", sourceHandle: "execOut", targetHandle: "execIn" },
      { id: "e2", source: "find", target: "destroy", sourceHandle: "out", targetHandle: "target" },
    ],
  };

  it.each([
    ["assets/Gear/My Hero.class.hasset", "My Hero"],
    ["assets/Hero.class.hasset", "Hero"],
    ["Rig.hasset", "Rig"],
  ])("shows %s as %s, the name the Content Browser lists", (path, name) => {
    expect(classDisplayNameForGraphPath(path)).toBe(name);
  });

  it("names a class with a space as the Content Browser shows it, not by its class id", () => {
    const script = compileGraphDocument(destroysEmptyReference, { path: "assets/My Hero.class.hasset" });
    expect(script?.classId).toBe("My_Hero");
    expect(script?.source).toContain('"My Hero: \\"Target\\" on Destroy Actor is empty, so the node did nothing.');
    expect(script?.source).not.toContain("My_Hero:");
  });

  it("keeps the name when a packed export keys the document by guid", () => {
    const [script] = compileGraphDocuments([{
      path: "guid-1234", classId: "My_Hero", className: classDisplayNameForGraphPath("assets/My Hero.class.hasset"),
      content: destroysEmptyReference,
    }]);
    expect(script?.source).toContain('"My Hero: \\"Target\\" on Destroy Actor is empty, so the node did nothing.');
  });
});
