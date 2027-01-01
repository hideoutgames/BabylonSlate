import { describe, expect, it } from "vitest";
import {
  compileGraph,
  drawsAsLatent,
  EXEC,
  classRef,
  objectRef,
  TRANSFORM,
  validateGraphs,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
} from "@haptic/scripting";
import { actorNodes, createDefaultNodeRegistry } from "./index";
import { classVariableKey } from "@haptic/core";

function node(
  registry: NodeRegistry,
  id: string,
  typeId: string,
  properties: Record<string, unknown> = {},
): GraphNode {
  const def = registry.get(typeId);
  if (!def) throw new Error(`missing node ${typeId}`);
  return {
    id,
    typeId,
    position: { x: 0, y: 0 },
    pins: def.pins(properties),
    properties,
  };
}

function loadModule(source: string): Record<string, unknown> {
  const body = source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
  return new Function(`${body}\nreturn { onBeginPlay };`)() as Record<
    string,
    unknown
  >;
}

describe("actor nodes", () => {
  it("Is Valid takes an Object pin and reports non-null instances", () => {
    const def = actorNodes.find((entry) => entry.id === "actor.isValid");
    const pins = def?.pins({}) ?? [];
    expect(pins).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "target",
          name: "Object",
          direction: "in",
          type: objectRef("Object"),
        }),
      ]),
    );
    expect(pins.find((pin) => pin.id === "target")?.name).toBe("Object");
    expect(def?.pure).toBe(true);

    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "self", "actor.getSelf"),
        node(registry, "valid", "actor.isValid"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "log",
          targetPinId: "execIn",
        },
        {
          id: "e2",
          sourceNodeId: "self",
          sourcePinId: "out",
          targetNodeId: "valid",
          targetPinId: "target",
        },
        {
          id: "e3",
          sourceNodeId: "valid",
          sourcePinId: "out",
          targetNodeId: "log",
          targetPinId: "message",
        },
      ],
    };
    const diags = validateGraphs([graph], { assetGuid: "a" }, { registry });
    expect(
      diags.some(
        (d) =>
          d.code === "type.mismatch" &&
          d.nodeId === "valid" &&
          d.pinId === "target",
      ),
    ).toBe(false);
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain("!= null");
    const body = compiled.source.replace(
      /export\s+(async\s+)?function\s+/g,
      "$1function ",
    );
    const onBeginPlay = new Function(`${body}\nreturn { onBeginPlay };`)()
      .onBeginPlay as (ctx: { self: unknown; formatValue: (value: unknown) => string; log: (...args: unknown[]) => void }) => void;
    const messages: unknown[] = [];
    onBeginPlay({
      self: { classId: "Hero" },
      formatValue: String,
      log: (_severity, _category, message) => {
        messages.push(message);
      },
    });
    expect(messages).toEqual(["true"]);
    messages.length = 0;
    onBeginPlay({
      self: null,
      formatValue: String,
      log: (_severity, _category, message) => {
        messages.push(message);
      },
    });
    expect(messages).toEqual(["false"]);
  });

  it("uses a classRef pin for Spawn Actor classId", () => {
    const spawn = actorNodes.find((node) => node.id === "actor.spawn");
    expect(spawn?.pins({}).find((entry) => entry.id === "classId")?.type).toEqual(
      classRef("Actor"),
    );
  });

  it("compiled Spawn Actor waits for cold asset preparation", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "spawn", "actor.spawn", { "default:classId": "Child" }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "spawn",
          targetPinId: "execIn",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
        const mod = loadModule(compiled.source);
    const spawned: string[] = [];
    let ready!: () => void;
    let finished = false;
    const pending = (mod.onBeginPlay as (ctx: unknown) => Promise<void>)({
      spawnActorAsync: (classId: string) => {
        spawned.push(classId);
        return new Promise(resolve => { ready = () => resolve({ classId }); });
      },
    }).then(() => { finished = true; });
    expect(spawned).toEqual(["Child"]);
    await Promise.resolve();
    expect(finished).toBe(false);
    ready();
    await pending;
    expect(finished).toBe(true);
  });

  it("exposes an optional Transform pin on Spawn Actor", () => {
    const spawn = actorNodes.find((node) => node.id === "actor.spawn");
    const transformPin = spawn?.pins({}).find((entry) => entry.id === "transform");
    expect(transformPin).toMatchObject({
      name: "Transform",
      direction: "in",
      type: TRANSFORM,
      optional: true,
    });
  });

  it("keeps exactly Spawn Actor and Spawn Actor Deferred, waiting like latent nodes but drawn as functions", () => {
    const spawns = actorNodes.filter((entry) => /spawn/i.test(entry.id) && entry.id !== "actor.finishDeferredSpawn");
    expect(spawns.map((entry) => [entry.id, entry.title, entry.latent, entry.showAsFunction])).toEqual([
      ["actor.spawn", "Spawn Actor", true, true],
      ["actor.deferredSpawn", "Spawn Actor Deferred", true, true],
    ]);
    for (const entry of spawns) expect(drawsAsLatent(entry)).toBe(false);
    expect(spawns.every((entry) => entry.searchAliases?.includes("spawn"))).toBe(true);
  });

  it("adds one input per Expose on Spawn row, by member id, labelled, typed and defaulted as the variable", () => {
    const spawn = actorNodes.find((entry) => entry.id === "actor.spawn")!;
    const pins = spawn.pins({
      "default:classId": "Hero",
      spawnVariables: [
        { id: "var-label", name: "Label", typeId: "string", defaultValue: "none" },
        { id: "classId", name: "Odd", typeId: "int", container: "array", defaultValue: [1] },
        { name: "No Id", typeId: "bool" },
      ],
    });
    expect(pins.filter((entry) => entry.direction === "in").map((entry) => [entry.id, entry.name, entry.type, entry.defaultValue])).toEqual([
      ["execIn", "exec", EXEC, undefined],
      ["classId", "Class", { kind: "classRef", classId: "Actor" }, undefined],
      ["transform", "Transform", TRANSFORM, undefined],
      ["var-label", "Label", { kind: "string" }, "none"],
      // A member id that is a fixed pin id gets its own.
      ["classId__arg", "Odd", { kind: "array", element: { kind: "int" } }, [1]],
    ]);
  });

  it.each([
    ["actor.spawn", "spawnActorAsync", undefined, {}],
    ["actor.deferredSpawn", "beginDeferredSpawnActorAsync", undefined, {}],
    ["actor.spawn", "$spawnActorAsync", { [classVariableKey("Label")]: "Gold" }, {
      spawnVariables: [{ id: "var-label", name: "Label", typeId: "string", defaultValue: "none" }, { id: "var-rank", name: "Rank", typeId: "int", defaultValue: 1 }],
      "default:var-label": "Gold",
    }],
    ["actor.deferredSpawn", "$beginDeferredSpawnActorAsync", { [classVariableKey("Label")]: "Gold" }, {
      spawnVariables: [{ id: "var-label", name: "Label", typeId: "string", defaultValue: "none" }],
      "default:var-label": "Gold",
    }],
  ] as const)("compiles %s to ctx.%s with the authored transform and the values %o", async (typeId, call, values, properties) => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "spawn", typeId, { "default:classId": "Child", ...properties }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "spawn",
          targetPinId: "execIn",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const mod = loadModule(compiled.source);
    const calls: Array<{ call: string; args: unknown[] }> = [];
    // A prepared Class spawns at once: the call returns the actor, not a Promise.
    const record = (name: string) => (...args: unknown[]) => {
      calls.push({ call: name, args });
      return { classId: args[0] };
    };
    await (mod.onBeginPlay as (ctx: unknown) => Promise<void>)({
      spawnActorAsync: record("spawnActorAsync"),
      beginDeferredSpawnActorAsync: record("beginDeferredSpawnActorAsync"),
      $spawnActorAsync: record("$spawnActorAsync"),
      $beginDeferredSpawnActorAsync: record("$beginDeferredSpawnActorAsync"),
    });
    expect(calls).toEqual([{
      call,
      args: [
        "Child",
        { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } },
        ...(values ? [values] : []),
      ],
    }]);
  });

  it("compiles class queries through ctx.getAllActorsOfClass and ctx.getActorOfClass", () => {
    const registry = createDefaultNodeRegistry();
    for (const [typeId, needle] of [
      ["actor.getAllOfClass", "ctx.getAllActorsOfClass"],
      ["actor.getOfClass", "ctx.getActorOfClass"],
    ] as const) {
      const graph: LogicGraph = {
        id: "g",
        kind: "event",
        nodes: [
          node(registry, "begin", "flow.event.beginPlay"),
          node(registry, "query", typeId, {
            "default:classId": "Hero",
          }),
          node(registry, "log", "debug.log"),
        ],
        edges: [
          {
            id: "e1",
            sourceNodeId: "begin",
            sourcePinId: "execOut",
            targetNodeId: "log",
            targetPinId: "execIn",
          },
          {
            id: "e2",
            sourceNodeId: "query",
            sourcePinId: "out",
            targetNodeId: "log",
            targetPinId: "message",
          },
        ],
      };
      const compiled = compileGraph(graph, { assetGuid: "a", registry });
      expect(compiled.source).toContain(needle);
    }

    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "all", "actor.getAllOfClass", {
          "default:classId": "Hero",
        }),
        node(registry, "one", "actor.getOfClass", {
          "default:classId": "Hero",
        }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "log",
          targetPinId: "execIn",
        },
        {
          id: "e2",
          sourceNodeId: "one",
          sourcePinId: "out",
          targetNodeId: "log",
          targetPinId: "message",
        },
        {
          id: "e3",
          sourceNodeId: "all",
          sourcePinId: "out",
          targetNodeId: "log",
          targetPinId: "message",
        },
      ],
    };
    // Second data wire to message replaces the first — keep getOfClass only for runtime call order.
    graph.edges = graph.edges.filter((edge) => edge.id !== "e3");
    const compiled = compileGraph(graph, {
      assetGuid: "a",
      registry,
    });
    // Force both queries by compiling a Sequence that logs both lengths via Execute JS would be heavy;
    // invoke both helpers through a dedicated module load of getAll alone:
    const allCompiled = compileGraph(
      {
        id: "all",
        kind: "event",
        nodes: [
          node(registry, "begin", "flow.event.beginPlay"),
          node(registry, "all", "actor.getAllOfClass", {
            "default:classId": "Hero",
          }),
          node(registry, "log", "debug.log"),
        ],
        edges: [
          {
            id: "e1",
            sourceNodeId: "begin",
            sourcePinId: "execOut",
            targetNodeId: "log",
            targetPinId: "execIn",
          },
          {
            id: "e2",
            sourceNodeId: "all",
            sourcePinId: "out",
            targetNodeId: "log",
            targetPinId: "message",
          },
        ],
      },
      { assetGuid: "a", registry },
    );
    const queried: string[] = [];
    const allMod = loadModule(allCompiled.source);
    (allMod.onBeginPlay as (ctx: unknown) => void)({
      formatValue: () => "",
      log: () => {},
      getAllActorsOfClass: (classId: string) => {
        queried.push(`all:${classId}`);
        return [{ name: "a" }, { name: "b" }];
      },
      getActorOfClass: (classId: string) => {
        queried.push(`one:${classId}`);
        return { name: "a" };
      },
    });
    const oneMod = loadModule(compiled.source);
    (oneMod.onBeginPlay as (ctx: unknown) => void)({
      formatValue: () => "",
      log: () => {},
      getAllActorsOfClass: (classId: string) => {
        queried.push(`all:${classId}`);
        return [{ name: "a" }, { name: "b" }];
      },
      getActorOfClass: (classId: string) => {
        queried.push(`one:${classId}`);
        return { name: "a" };
      },
    });
    expect(queried).toEqual(["all:Hero", "one:Hero"]);
  });

  it("compiles hierarchy and owner nodes through ctx attach/owner helpers", () => {
    const registry = createDefaultNodeRegistry();
    const cases = [
      ["actor.attach", "ctx.attachActor"],
      ["actor.detach", "ctx.detachActor"],
      ["actor.getParent", "ctx.getParent"],
      ["actor.setOwner", "ctx.setOwner"],
      ["actor.getOwner", "ctx.getOwner"],
    ] as const;
    for (const [typeId, needle] of cases) {
      const graph: LogicGraph = {
        id: "g",
        kind: "event",
        nodes: [
          node(registry, "begin", "flow.event.beginPlay"),
          node(registry, "self", "actor.getSelf"),
          node(registry, "op", typeId),
        ],
        edges: [
          {
            id: "e1",
            sourceNodeId: "begin",
            sourcePinId: "execOut",
            targetNodeId: typeId.startsWith("actor.get") ? "begin" : "op",
            targetPinId: "execIn",
          },
          {
            id: "e2",
            sourceNodeId: "self",
            sourcePinId: "out",
            targetNodeId: "op",
            targetPinId: typeId === "actor.attach" || typeId === "actor.setOwner"
              ? "target"
              : typeId.startsWith("actor.get")
                ? "target"
                : "target",
          },
        ],
      };
      if (typeId.startsWith("actor.get")) {
        graph.edges = [
          {
            id: "e2",
            sourceNodeId: "self",
            sourcePinId: "out",
            targetNodeId: "op",
            targetPinId: "target",
          },
        ];
        graph.nodes.push(node(registry, "log", "debug.log"));
        graph.edges.push({
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "log",
          targetPinId: "execIn",
        });
        graph.edges.push({
          id: "e3",
          sourceNodeId: "op",
          sourcePinId: "out",
          targetNodeId: "log",
          targetPinId: "message",
        });
      }
      const compiled = compileGraph(graph, { assetGuid: "a", registry });
      expect(compiled.source, typeId).toContain(needle);
    }
  });

  it("warns when Attach to Bone has no Bone Name typed or wired", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "object",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "blank", "actor.attachToBone", { "default:boneName": " " }),
        node(registry, "typed", "actor.attachToBone", { "default:boneName": "hand" }),
        node(registry, "wired", "actor.attachToBone"),
        node(registry, "name", "string.concat"),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "blank", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "blank", sourcePinId: "execOut", targetNodeId: "typed", targetPinId: "execIn" },
        { id: "e3", sourceNodeId: "typed", sourcePinId: "execOut", targetNodeId: "wired", targetPinId: "execIn" },
        { id: "e4", sourceNodeId: "name", sourcePinId: "out", targetNodeId: "wired", targetPinId: "boneName" },
      ],
    };
    expect(validateGraphs([graph], { assetGuid: "a" }, { registry })
      .filter((entry) => entry.code === "actor.bone_name")
      .map((entry) => [entry.severity, entry.nodeId, entry.pinId]))
      .toEqual([["warning", "blank", "boneName"]]);
  });
});
