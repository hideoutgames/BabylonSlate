import { describe, expect, it } from "vitest";
import { createActor, createDefaultSceneLayer } from "@haptic/core";
import { compileGraph, ENGINE_SEED_STRUCT_ID, type GraphEdge, type GraphNode, type LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry, localVariablePreamble } from "@haptic/scripting-nodes";
import { ownValue } from "./code-values";
import type { CompiledScript } from "./script-host";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();
const n = (id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode =>
  graphNode(registry, id, typeId, properties);
const graph = (nodes: GraphNode[], edges: GraphEdge[], id = "event-graph", kind: LogicGraph["kind"] = "event"): LogicGraph =>
  ({ id, kind, nodes, edges });

/** A String Array variable of the graph's own Class (or the parent it inherits from). */
const items = (name = "Items", extra: Record<string, unknown> = {}) =>
  ({ variableName: name, typeId: "string", container: "array", implicitSelf: true, ...extra });
const getItems = (id: string, name = "Items", extra: Record<string, unknown> = {}) => n(id, "variables.get", items(name, extra));
const stringArray = (name: string, defaultValue: string[]): NonNullable<CompiledScript["variables"]>[number] =>
  ({ name, type: "string", container: "array", defaultValue });

/** `ids[0].then → ids[1].exec → …` through the usual exec pin ids. */
function chain(...ids: string[]): GraphEdge[] {
  return ids.slice(1).map((id, index) => wire(ids[index]!, "execOut", id, "execIn"));
}

/** A Log node in `category` whose Message is a Join of a fresh read of `variable`, so each log is a second read. */
function logJoined(id: string, category: string, variable = "Items"): { nodes: GraphNode[]; edges: GraphEdge[] } {
  return {
    nodes: [
      n(id, "debug.log", { category }),
      getItems(`${id}_get`, variable),
      n(`${id}_join`, "string.join", { "default:separator": "," }),
    ],
    edges: [wire(`${id}_get`, "value", `${id}_join`, "array"), wire(`${id}_join`, "out", id, "message")],
  };
}

type ClassSpec = { classId: string; parentClassId?: string; graph?: LogicGraph; variables?: CompiledScript["variables"] };

async function play(classes: ClassSpec[], actors: Array<{ id: string; classId: string }>) {
  const scripts = classes.map((entry) => compileClassScript({
    registry, classId: entry.classId, graph: entry.graph ?? graph([], []),
    ...(entry.parentClassId ? { parentClassId: entry.parentClassId } : {}),
    ...(entry.variables ? { variables: entry.variables } : {}),
  }));
  const scenario = await startGraphScenario({
    scripts, actors: actors.map((actor) => createActor(actor.id, actor.id, { classId: actor.classId })),
  });
  const actor = (id: string) => scenario.runtime.getWorld().getActors().find((entry) => entry.guid === id)!;
  scenario.stop();
  return { scenario, actor };
}

describe("Array, Map and Tag nodes change the variable wired to their Target", () => {
  it("each Array node changes the Class's own variable, and the next read sees the change", async () => {
    const steps: Array<[id: string, typeId: string, properties: Record<string, unknown>]> = [
      ["append", "array.append", { "default:item": "d" }],
      ["insert", "array.insert", { "default:index": 1, "default:item": "x" }],
      ["set", "array.set", { "default:index": 0, "default:item": "z" }],
      ["removeAt", "array.removeIndex", { "default:index": 3 }],
      ["removeItem", "array.removeItem", { "default:item": "x" }],
      ["sort", "array.sort", {}],
      ["reverse", "array.reverse", {}],
      ["addUnique", "array.addUnique", { "default:item": "d" }],
      ["swap", "array.swap", { "default:first": 0, "default:second": 2 }],
      ["resize", "array.resize", { "default:size": 4 }],
      ["appendArray", "array.appendArray", {}],
    ];
    const logs = steps.map(([id]) => logJoined(`log_${id}`, id));
    const g = graph([
      n("begin", "flow.event.beginPlay"),
      ...steps.flatMap(([id, typeId, properties]) => [n(id, typeId, properties), getItems(`${id}_target`)]),
      n("other", "array.make", { count: 1, itemType: { kind: "string" }, "default:item0": "q" }),
      n("logIndex", "debug.log", { category: "Index" }),
      n("logRemoved", "debug.log", { category: "Removed" }),
      n("logUnique", "debug.log", { category: "Unique" }),
      ...logs.flatMap((entry) => entry.nodes),
    ], [
      ...chain("begin", ...steps.flatMap(([id]) => [id, `log_${id}`]), "logIndex", "logRemoved", "logUnique"),
      ...steps.map(([id]) => wire(`${id}_target`, "value", id, "target")),
      wire("other", "out", "appendArray", "other"),
      wire("append", "index", "logIndex", "message"),
      wire("removeItem", "success", "logRemoved", "message"),
      wire("addUnique", "index", "logUnique", "message"),
      ...logs.flatMap((entry) => entry.edges),
    ]);
    const { scenario, actor } = await play(
      [{ classId: "Hero", graph: g, variables: [stringArray("Items", ["b", "a", "c"])] }],
      [{ id: "hero", classId: "Hero" }],
    );
    expect(steps.map(([id]) => scenario.logs(id)[0])).toEqual([
      "b,a,c,d", "b,x,a,c,d", "z,x,a,c,d", "z,x,a,d", "z,a,d", "a,d,z", "z,d,a", "z,d,a", "a,d,z", "a,d,z,", "a,d,z,,q",
    ]);
    expect(scenario.logs("Index")).toEqual(["3"]);
    expect(scenario.logs("Removed")).toEqual(["true"]);
    expect(scenario.logs("Unique")).toEqual(["1"]);
    expect(actor("hero").getVariable("$Items")).toEqual(["a", "d", "z", "", "q"]);
    expect(scenario.diagnostics()).toEqual([]);
  });

  it("Set Map Value, Remove Map Key and Clear Map change the wired Map variable", async () => {
    const lookup = { variableName: "Lookup", typeId: "int", container: "map", keyTypeId: "string", implicitSelf: true };
    const target = (id: string) => n(id, "variables.get", lookup);
    const size = (id: string) => [n(id, "debug.log", { category: "Size" }), target(`${id}_get`), n(`${id}_size`, "map.size")];
    const sizeWires = (id: string) => [wire(`${id}_get`, "value", `${id}_size`, "map"), wire(`${id}_size`, "out", id, "message")];
    const g = graph([
      n("begin", "flow.event.beginPlay"),
      n("setA", "map.set", { "default:key": "a", "default:value": 1 }), target("setA_t"),
      n("setB", "map.set", { "default:key": "b", "default:value": 2 }), target("setB_t"),
      n("setA2", "map.set", { "default:key": "a", "default:value": 5 }), target("setA2_t"),
      ...size("size1"),
      n("remove", "map.remove", { "default:key": "b" }), target("remove_t"),
      n("removeMissing", "map.remove", { "default:key": "zz" }), target("removeMissing_t"),
      n("logRemoved", "debug.log", { category: "Removed" }),
      n("logMissing", "debug.log", { category: "Removed" }),
      n("logA", "debug.log", { category: "A" }), target("getA_t"), n("getA", "map.get", { "default:key": "a" }),
      n("clear", "map.clear"), target("clear_t"),
      ...size("size2"),
    ], [
      ...chain("begin", "setA", "setB", "setA2", "size1", "remove", "removeMissing", "logRemoved", "logMissing", "logA", "clear", "size2"),
      ...["setA", "setB", "setA2", "remove", "removeMissing", "clear"].map((id) => wire(`${id}_t`, "value", id, "target")),
      ...sizeWires("size1"), ...sizeWires("size2"),
      wire("remove", "removed", "logRemoved", "message"),
      wire("removeMissing", "removed", "logMissing", "message"),
      wire("getA_t", "value", "getA", "map"), wire("getA", "out", "logA", "message"),
    ]);
    const { scenario, actor } = await play([{ classId: "Hero", graph: g }], [{ id: "hero", classId: "Hero" }]);
    expect(scenario.logs("Size")).toEqual(["2", "0"]);
    expect(scenario.logs("Removed")).toEqual(["true", "false"]);
    expect(scenario.logs("A")).toEqual(["5"]);
    expect(actor("hero").getVariable("$Lookup")).toEqual(new Map());
    expect(scenario.diagnostics()).toEqual([]);
  });

  it("Set Map Value finds the Vector key a Code class put in the Map in place", async () => {
    const lookup = { variableName: "Lookup", typeId: "int", container: "map", keyTypeId: "vec3", implicitSelf: true };
    const g = graph([
      n("tick", "flow.event.tick"),
      n("set", "map.set", { "default:key": { x: 2, y: 0, z: 0 }, "default:value": 9 }), n("target", "variables.get", lookup),
    ], [wire("tick", "execOut", "set", "execIn"), wire("target", "value", "set", "target")]);
    const scenario = await startGraphScenario({
      scripts: [compileClassScript({ registry, classId: "Hero", graph: g })], actors: [createActor("hero", "hero", { classId: "Hero" })],
    });
    const hero = scenario.runtime.getWorld().getActors().find((entry) => entry.guid === "hero")!;
    const own = ownValue(hero, new Map(), (value) => hero.setVariable("$Lookup", value)) as Map<unknown, unknown>;
    await scenario.tick();
    expect([...own]).toEqual([[{ x: 2, y: 0, z: 0 }, 9]]);

    own.clear();
    own.set({ x: 2, y: 0, z: 0 }, 5);
    await scenario.tick();
    expect([...own]).toEqual([[{ x: 2, y: 0, z: 0 }, 9]]);
    scenario.stop();
  });

  it("changes an inherited variable and another object's variable through its Get", async () => {
    const hero = graph([
      n("begin", "flow.event.beginPlay"),
      n("addOwn", "array.append", { "default:item": "inherited" }),
      getItems("inherited", "Items", { classId: "Base" }),
      n("chests", "actor.getAllOfClass", { "default:classId": "Chest" }),
      n("first", "array.first"),
      n("loot", "variables.get", { variableName: "Loot", typeId: "string", container: "array", classId: "Chest" }),
      n("addLoot", "array.append", { "default:item": "gem" }),
    ], [
      ...chain("begin", "addOwn", "addLoot"),
      wire("inherited", "value", "addOwn", "target"),
      wire("chests", "out", "first", "array"), wire("first", "out", "loot", "target"),
      wire("loot", "value", "addLoot", "target"),
    ]);
    const { scenario, actor } = await play([
      { classId: "Base", variables: [stringArray("Items", ["base"])] },
      { classId: "Hero", parentClassId: "Base", graph: hero },
      { classId: "Chest", variables: [stringArray("Loot", ["coin"])] },
    ], [{ id: "hero", classId: "Hero" }, { id: "chest", classId: "Chest" }]);
    expect(actor("hero").getVariable("$Items")).toEqual(["base", "inherited"]);
    expect(actor("chest").getVariable("$Loot")).toEqual(["coin", "gem"]);
    expect(scenario.diagnostics()).toEqual([]);
  });

  it("changes a local variable, and the caller's variable through a Pass-By-Reference input", async () => {
    const rows = [
      { name: "exec", typeId: "exec", direction: "in" }, { name: "then", typeId: "exec", direction: "out" },
      { name: "List", typeId: "string", container: "array", direction: "in", byReference: true },
    ];
    const local = { variableName: "Scratch", typeId: "string", container: "array", scope: "local", functionId: "AddTwice", implicitSelf: true };
    const addTwice = graph([
      n("input", "flow.function.input", { pins: rows }),
      n("addLocal", "array.append", { "default:item": "local" }), n("getLocal", "variables.get", local),
      n("first", "array.first"), n("getLocal2", "variables.get", local),
      n("addList", "array.append"),
      n("addList2", "array.append", { "default:item": "again" }),
      n("output", "flow.function.output", { pins: rows }),
    ], [
      wire("input", "exec", "addLocal", "execIn"), ...chain("addLocal", "addList", "addList2"),
      wire("addList2", "execOut", "output", "then"),
      wire("getLocal", "value", "addLocal", "target"),
      wire("input", "List", "addList", "target"), wire("input", "List", "addList2", "target"),
      wire("getLocal2", "value", "first", "array"), wire("first", "out", "addList", "item"),
    ], "AddTwice", "function");
    const hero = graph([
      n("begin", "flow.event.beginPlay"),
      n("call", "functions.call", { functionName: "AddTwice", classId: "Hero", implicitSelf: true, pins: rows }),
      getItems("items"),
    ], [...chain("begin", "call"), wire("items", "value", "call", "List")]);
    const fn = compileGraph(addTwice, {
      registry, className: "Hero", assetGuid: "Hero.AddTwice", exportName: "AddTwice",
      localPreamble: localVariablePreamble([{ name: "Scratch", typeId: "string", container: "array", defaultValue: [] }]),
    });
    const scenario = await startGraphScenario({
      scripts: [
        compileClassScript({ registry, classId: "Hero", graph: hero, variables: [stringArray("Items", ["start"])] }),
        { assetGuid: "Hero.AddTwice", classId: "Hero", parentClassId: "Actor", source: fn.source, anchors: fn.anchors, entryPoints: fn.entryPoints },
      ],
      actors: [createActor("hero", "hero", { classId: "Hero" })],
    });
    const heroActor = scenario.runtime.getWorld().getActors()[0]!;
    scenario.stop();
    // Get First Array Item read the local variable after Append Array Item changed it.
    expect(heroActor.getVariable("$Items")).toEqual(["start", "local", "again"]);
    expect(scenario.diagnostics()).toEqual([]);
  });
});

describe("Arrays and Maps are copied by value between variables", () => {
  it("a variable set from another keeps its items when either is changed later", async () => {
    const g = graph([
      n("begin", "flow.event.beginPlay"),
      n("setBackup", "variables.set", items("Backup")), getItems("items"),
      n("addItems", "array.append", { "default:item": "new" }), getItems("addItems_t"),
      n("removeBackup", "array.removeIndex", { "default:index": 0 }), getItems("removeBackup_t", "Backup"),
    ], [
      ...chain("begin", "setBackup", "addItems", "removeBackup"),
      wire("items", "value", "setBackup", "value"),
      wire("addItems_t", "value", "addItems", "target"),
      wire("removeBackup_t", "value", "removeBackup", "target"),
    ]);
    const { actor } = await play(
      [{ classId: "Hero", graph: g, variables: [stringArray("Items", ["a", "b"]), stringArray("Backup", [])] }],
      [{ id: "hero", classId: "Hero" }],
    );
    expect(actor("hero").getVariable("$Items")).toEqual(["a", "b", "new"]);
    expect(actor("hero").getVariable("$Backup")).toEqual(["b"]);
  });

  /** Hero's events and functions in Play, over the String Array variables `Items` and `Kept` it starts with empty. */
  async function playHero(event: LogicGraph, functions: Array<{ graph: LogicGraph; locals?: string[] }>) {
    const scenario = await startGraphScenario({
      scripts: [
        compileClassScript({ registry, classId: "Hero", graph: event, variables: [stringArray("Items", []), stringArray("Kept", [])] }),
        ...functions.map(({ graph: body, locals = [] }): CompiledScript => {
          const fn = compileGraph(body, {
            registry, className: "Hero", assetGuid: `Hero.${body.id}`, exportName: body.id,
            localPreamble: localVariablePreamble(locals.map((name) => ({ name, typeId: "string", container: "array", defaultValue: [] }))),
          });
          return { assetGuid: `Hero.${body.id}`, classId: "Hero", parentClassId: "Actor", source: fn.source, anchors: fn.anchors, entryPoints: fn.entryPoints };
        }),
      ],
      actors: [createActor("hero", "hero", { classId: "Hero" })],
    });
    scenario.stop();
    expect(scenario.diagnostics()).toEqual([]);
    return { scenario, hero: scenario.runtime.getWorld().getActors()[0]! };
  }
  const EXEC_ROWS = [{ name: "exec", typeId: "exec", direction: "in" }, { name: "then", typeId: "exec", direction: "out" }];
  const list = (name: string, direction: "in" | "out", extra: Record<string, unknown> = {}) => ({ name, typeId: "string", container: "array", direction, ...extra });
  const makeArray = (id: string, item: string) => n(id, "array.make", { count: 1, itemType: { kind: "string" }, "default:item0": item });
  const callHero = (id: string, functionName: string, pins: Array<{ typeId: string }>) =>
    n(id, "functions.call", { functionName, classId: "Hero", implicitSelf: true, pins: pins.filter((row) => row.typeId !== "exec") });
  /** Three passes that each set Kept from the wire `from`, append to it and log it in `category`. */
  function keepThrice(id: string, category: string, from: [node: string, pin: string]) {
    const shown = logJoined(`${id}_log`, category, "Kept");
    return {
      nodes: [
        n(id, "flow.forLoop", { "default:lastIndex": 2 }), n(`${id}_keep`, "variables.set", items("Kept")),
        n(`${id}_add`, "array.append", { "default:item": "added" }), getItems(`${id}_t`, "Kept"), ...shown.nodes,
      ],
      edges: [
        wire(id, "loopBody", `${id}_keep`, "execIn"), wire(from[0], from[1], `${id}_keep`, "value"),
        ...chain(`${id}_keep`, `${id}_add`, `${id}_log`), wire(`${id}_t`, "value", `${id}_add`, "target"), ...shown.edges,
      ],
    };
  }

  it("what a call passes and returns stays as it was, however often a loop stores and changes it", async () => {
    const pins = [...EXEC_ROWS, list("List", "in"), list("Result", "out")];
    const passed = keepThrice("inside", "Passed", ["input", "List"]);
    const relay = graph([
      n("input", "flow.function.input", { pins }), n("output", "flow.function.output", { pins }), makeArray("made", "returned"), ...passed.nodes,
    ], [
      wire("input", "exec", "inside", "execIn"), wire("inside", "completed", "output", "then"), wire("made", "out", "output", "Result"), ...passed.edges,
    ], "Relay", "function");
    const sent = [list("List", "in")];
    const heard = keepThrice("heard", "Heard", ["listen", "List"]);
    const returned = keepThrice("outside", "Returned", ["call", "Result"]);
    const { scenario } = await playHero(graph([
      n("begin", "flow.event.beginPlay"), callHero("call", "Relay", pins), makeArray("argument", "passed"), ...returned.nodes,
      n("send", "flow.event.call", { name: "Listen", classId: "Hero", implicitSelf: true, pins: sent }), makeArray("message", "sent"),
      n("listen", "flow.event.custom", { name: "Listen", pins: sent }), ...heard.nodes,
    ], [
      ...chain("begin", "call", "outside"), wire("argument", "out", "call", "List"), wire("outside", "completed", "send", "execIn"), ...returned.edges,
      wire("message", "out", "send", "List"), wire("listen", "execOut", "heard", "execIn"), ...heard.edges,
    ]), [{ graph: relay }]);
    expect(scenario.logs("Passed")).toEqual(Array(3).fill("passed,added"));
    expect(scenario.logs("Returned")).toEqual(Array(3).fill("returned,added"));
    expect(scenario.logs("Heard")).toEqual(Array(3).fill("sent,added"));
  });

  it("Set By-Ref Var's output, a local variable read by reference and what Execute Script returns are copies too", async () => {
    const show = logJoined("show", "Kept", "Kept");
    const store = (id: string) => n(id, "variables.set", items("Kept"));
    const add = (id: string) => n(id, "array.append", { "default:item": "added" });

    const byReference = await playHero(graph([
      n("begin", "flow.event.beginPlay"), n("set", "variables.setByRef"), getItems("set_t"), makeArray("made", "a"), store("keep"), add("add"), getItems("add_t"), ...show.nodes,
    ], [
      ...chain("begin", "set", "keep", "add", "show"), wire("set_t", "value", "set", "target"), wire("made", "out", "set", "value"),
      wire("set", "out", "keep", "value"), wire("add_t", "value", "add", "target"), ...show.edges,
    ]), []);
    expect(byReference.scenario.logs("Kept")).toEqual(["a"]);
    expect(byReference.hero.getVariable("$Items")).toEqual(["a", "added"]);

    const script = await playHero(graph([
      n("begin", "flow.event.beginPlay"), add("first"), getItems("first_t"),
      n("read", "debug.executeScript", { inputs: [], outputs: [{ name: "found", type: { kind: "array", element: { kind: "string" } } }], body: 'found = ctx.$getVariable("$Items");' }),
      store("keep"), add("second"), getItems("second_t"), ...show.nodes,
    ], [
      ...chain("begin", "first", "read", "keep", "second", "show"), wire("first_t", "value", "first", "target"),
      wire("read", "out_found", "keep", "value"), wire("second_t", "value", "second", "target"), ...show.edges,
    ]), []);
    expect(script.scenario.logs("Kept")).toEqual(["added"]);

    const keepPins = [...EXEC_ROWS, list("List", "in", { byReference: true })];
    const scratch = { variableName: "Scratch", typeId: "string", container: "array", scope: "local", functionId: "Fill", implicitSelf: true };
    const local = await playHero(graph([n("begin", "flow.event.beginPlay"), callHero("fill", "Fill", EXEC_ROWS), ...show.nodes], [...chain("begin", "fill", "show"), ...show.edges]), [
      { graph: graph([n("input", "flow.function.input", { pins: keepPins }), store("keep"), n("output", "flow.function.output", { pins: keepPins })], [
        wire("input", "exec", "keep", "execIn"), wire("keep", "execOut", "output", "then"), wire("input", "List", "keep", "value"),
      ], "Keep", "function") },
      { locals: ["Scratch"], graph: graph([
        n("input", "flow.function.input", { pins: EXEC_ROWS }), n("output", "flow.function.output", { pins: EXEC_ROWS }),
        n("set", "variables.set", scratch), makeArray("made", "a"), callHero("keep", "Keep", keepPins), n("keep_l", "variables.get", scratch),
        add("add"), n("add_t", "variables.get", scratch),
      ], [
        wire("input", "exec", "set", "execIn"), wire("made", "out", "set", "value"), ...chain("set", "keep", "add"), wire("add", "execOut", "output", "then"),
        wire("keep_l", "value", "keep", "List"), wire("add_t", "value", "add", "target"),
      ], "Fill", "function") },
    ]);
    expect(local.scenario.logs("Kept")).toEqual(["a"]);
  });

  it("each object starts from its own copy of the Class's default array", async () => {
    const g = graph([
      n("begin", "flow.event.beginPlay"), n("add", "array.append", { "default:item": "mine" }), getItems("t"),
    ], [...chain("begin", "add"), wire("t", "value", "add", "target")]);
    const { actor } = await play(
      [{ classId: "Hero", graph: g, variables: [stringArray("Items", ["shared"])] }],
      [{ id: "one", classId: "Hero" }, { id: "two", classId: "Hero" }],
    );
    expect(actor("one").getVariable("$Items")).toEqual(["shared", "mine"]);
    expect(actor("two").getVariable("$Items")).toEqual(["shared", "mine"]);
    expect(actor("one").getVariable("$Items")).not.toBe(actor("two").getVariable("$Items"));
  });
});

describe("For Each over a variable that its body changes", () => {
  it("visits the items the array held when the loop started, and the variable keeps every change", async () => {
    const g = graph([
      n("begin", "flow.event.beginPlay"),
      n("loop", "flow.forEach"), getItems("loop_items"),
      n("log", "debug.log", { category: "Visit" }),
      n("add", "array.append", { "default:item": "added" }), getItems("add_t"),
      n("removeFirst", "array.removeIndex", { "default:index": 0 }), getItems("removeFirst_t"),
    ], [
      ...chain("begin", "loop"),
      wire("loop_items", "value", "loop", "array"),
      wire("loop", "loopBody", "log", "execIn"), wire("loop", "element", "log", "message"),
      wire("log", "execOut", "add", "execIn"), wire("add", "execOut", "removeFirst", "execIn"),
      wire("add_t", "value", "add", "target"), wire("removeFirst_t", "value", "removeFirst", "target"),
    ]);
    const { scenario, actor } = await play(
      [{ classId: "Hero", graph: g, variables: [stringArray("Items", ["a", "b", "c"])] }],
      [{ id: "hero", classId: "Hero" }],
    );
    expect(scenario.logs("Visit")).toEqual(["a", "b", "c"]);
    expect(actor("hero").getVariable("$Items")).toEqual(["added", "added", "added"]);
  });

  it.each([
    ["a text component's Text", "Text3DComponent", "text", "string", "flow.event.textChanged"],
    ["a control's Value", "2DSliderComponent", "value", "float", "flow.event.uiValueChanged"],
  ] as const)("visits each item once when the body sets %s, whose event removes items", async (_what, componentClass, property, typeId, changed) => {
    const list = { variableName: "Items", typeId, container: "array", implicitSelf: true };
    const read = (id: string) => n(id, "variables.get", list);
    const g = graph([
      n("run", "flow.event.custom", { name: "Run" }), n("add", "array.append", { "default:item": typeId === "string" ? "5" : 5 }), read("add_t"),
      n("loop", "flow.forEach"), read("loop_items"), n("log", "debug.log", { category: "Visit" }),
      n("part", "variables.get", { variableName: "Part", componentId: "part", typeId: "object", typeClassId: componentClass, implicitSelf: true, getOnly: true }),
      n("set", "variables.set", { variableName: property, propertyKey: property, typeId, classId: componentClass, implicitSelf: false }),
      n("changed", changed, { componentId: "part" }), n("removeFirst", "array.removeIndex", { "default:index": 0 }), read("removeFirst_t"),
    ], [
      ...chain("run", "add", "loop"), wire("add_t", "value", "add", "target"), wire("loop_items", "value", "loop", "array"),
      wire("loop", "loopBody", "log", "execIn"), wire("loop", "element", "log", "message"), wire("log", "execOut", "set", "execIn"),
      wire("part", "value", "set", "target"), wire("loop", "element", "set", "value"),
      ...chain("changed", "removeFirst"), wire("removeFirst_t", "value", "removeFirst", "target"),
    ]);
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("host", "Host", { classId: "Host", components: [{ id: "part", classId: componentClass, properties: { max: 10 } }] })];
    const scenario = await startGraphScenario({
      scripts: [compileClassScript({
        registry, classId: "Host", parentClassId: "SceneLayerActor", graph: g,
        variables: [{ name: "Items", type: typeId, container: "array", defaultValue: typeId === "string" ? ["1", "2", "3", "4"] : [1, 2, 3, 4] }],
      })],
      runtime: { sceneLayerLibrary: { hud: layer } },
    });
    const host = scenario.runtime.getWorld().findActor(`${scenario.runtime.createSceneLayer("hud")!.guid}:host`)!;
    scenario.runtime.invokeScriptEvent("Host", "Run", host);
    expect(scenario.logs("Visit")).toEqual(["1", "2", "3", "4", "5"]);
    // The event ran for each of them.
    expect(host.getVariable("$Items")).toEqual([]);
    expect(scenario.diagnostics()).toEqual([]);
    scenario.stop();
  });
});

describe("Add Tag, Remove Tag and Clear TagContainer", () => {
  it("change the wired TagContainer variable", async () => {
    const tags = { variableName: "Tags", typeId: "struct", typeClassId: "engine:TagContainer", implicitSelf: true };
    const target = (id: string) => n(id, "variables.get", tags);
    const count = (id: string) => [n(id, "debug.log", { category: "Count" }), target(`${id}_t`), n(`${id}_count`, "tags.count")];
    const countWires = (id: string) => [wire(`${id}_t`, "value", `${id}_count`, "container"), wire(`${id}_count`, "out", id, "message")];
    const g = graph([
      n("begin", "flow.event.beginPlay"),
      n("add1", "tags.add", { "default:tag": 1 }), target("add1_t"),
      n("add2", "tags.add", { "default:tag": 2 }), target("add2_t"),
      n("add2again", "tags.add", { "default:tag": 2 }), target("add2again_t"),
      ...count("count1"),
      n("remove1", "tags.remove", { "default:tag": 1 }), target("remove1_t"),
      ...count("count2"),
      n("clear", "tags.clear"), target("clear_t"),
      ...count("count3"),
    ], [
      ...chain("begin", "add1", "add2", "add2again", "count1", "remove1", "count2", "clear", "count3"),
      ...["add1", "add2", "add2again", "remove1", "clear"].map((id) => wire(`${id}_t`, "value", id, "target")),
      ...["count1", "count2", "count3"].flatMap(countWires),
    ]);
    const { scenario, actor } = await play([{ classId: "Hero", graph: g }], [{ id: "hero", classId: "Hero" }]);
    expect(scenario.logs("Count")).toEqual(["2", "1", "0"]);
    expect(actor("hero").getVariable("$Tags")).toEqual({ Tags: [] });
  });
});

describe("Shuffle Array and Seeded Shuffle Array", () => {
  it("reorder the wired variable's items, and Seeded Shuffle moves the wired Seed on one Step per item after the first", async () => {
    const seed = { variableName: "Seed", typeId: "struct", typeClassId: ENGINE_SEED_STRUCT_ID, implicitSelf: true };
    const g = graph([
      n("begin", "flow.event.beginPlay"),
      n("shuffle", "random.shuffleArray"), getItems("shuffle_t"),
      n("seeded", "random.seededShuffleArray"), getItems("seeded_t", "Seeded"), n("seed", "variables.get", seed),
    ], [
      ...chain("begin", "shuffle", "seeded"),
      wire("shuffle_t", "value", "shuffle", "target"),
      wire("seeded_t", "value", "seeded", "target"), wire("seed", "value", "seeded", "seed"),
    ]);
    const run = () => play([{
      classId: "Hero", graph: g, variables: [
        stringArray("Items", ["a", "b", "c", "d"]), stringArray("Seeded", ["a", "b", "c", "d"]),
        { name: "Seed", type: "struct", typeClassId: ENGINE_SEED_STRUCT_ID, defaultValue: { Seed: "loot", Step: 0 } },
      ],
    }], [{ id: "hero", classId: "Hero" }]);
    const first = (await run()).actor("hero");
    const second = (await run()).actor("hero");
    expect([...(first.getVariable("$Items") as string[])].sort()).toEqual(["a", "b", "c", "d"]);
    expect([...(first.getVariable("$Seeded") as string[])].sort()).toEqual(["a", "b", "c", "d"]);
    expect(first.getVariable("$Seed")).toEqual({ Seed: "loot", Step: 3 });
    // The same Seed gives the same order.
    expect(second.getVariable("$Seeded")).toEqual(first.getVariable("$Seeded"));
  });
});

describe("a container node whose variable belongs to a Target that is None", () => {
  /** Event Tick runs `typeId` on the Chest variable `variable` of Get Actor of Class Chest, which finds none, for three frames. */
  async function onNone(typeId: string, variable: Record<string, unknown>, properties: Record<string, unknown> = {}) {
    const g = graph([
      n("tick", "flow.event.tick"),
      n("chest", "actor.getOfClass", { "default:classId": "Chest" }),
      n("loot", "variables.get", { classId: "Chest", ...variable }),
      n("change", typeId, properties),
      n("after", "debug.log", { category: "After", "default:message": "ran" }),
    ], [
      ...chain("tick", "change", "after"),
      wire("chest", "out", "loot", "target"), wire("loot", "value", "change", "target"),
    ]);
    const scenario = await startGraphScenario({
      scripts: [compileClassScript({ registry, classId: "Hero", graph: g }), compileClassScript({ registry, classId: "Chest", graph: graph([], []) })],
      actors: [createActor("hero", "hero", { classId: "Hero" })],
    });
    try {
      await scenario.tick(3);
    } finally {
      scenario.stop();
    }
    const errors = scenario.commands.flatMap((command) => command.type === "log" && command.severity === "error" ? [command.message] : []);
    return { errors, diagnostics: scenario.diagnostics(), after: scenario.logs("After") };
  }

  const lootArray = { variableName: "Loot", typeId: "string", container: "array" };
  const lootMap = { variableName: "Prices", typeId: "int", container: "map", keyTypeId: "string" };
  const lootTags = { variableName: "Marks", typeId: "struct", typeClassId: "engine:TagContainer" };
  const report = (title: string, pin: string, variable: string) =>
    `Hero: "${pin}" on ${title} is the variable "${variable}" of a Target that is None, so the node did nothing. ` +
    `Connect an object that exists to the Target of "${variable}", or check it with Is Valid first.`;

  it.each([
    ["array.append", "Append Array Item", "Target Array", lootArray, { "default:item": "gem" }],
    ["array.removeIndex", "Remove Array Item at", "Target Array", lootArray, { "default:index": 0 }],
    ["array.clear", "Clear Array", "Target Array", lootArray, {}],
    ["random.shuffleArray", "Shuffle Array", "Target Array", lootArray, {}],
    ["map.set", "Set Map Value", "Target Map", lootMap, { "default:key": "gem", "default:value": 3 }],
    ["map.clear", "Clear Map", "Target Map", lootMap, {}],
    ["tags.add", "Add Tag", "Target Tags", lootTags, { "default:tag": 1 }],
  ] as const)("%s does nothing, reports it once in the Output Log and counts each run, and Play goes on", async (typeId, title, pin, variable, properties) => {
    const result = await onNone(typeId, variable, properties);
    const message = report(title, pin, String(variable.variableName));
    expect(result.errors).toEqual([message]);
    // Every frame's run reaches the Session Report, which counts them in one entry.
    expect(result.diagnostics.map((entry) => [entry.code, entry.nodeId, entry.message])).toEqual(
      Array.from({ length: 3 }, () => ["runtime.nullAccess", "change", message]));
    expect(result.after).toEqual(["ran", "ran", "ran"]);
  });

  it.each([
    ["array.length", "array", "out", lootArray, "0"],
    ["array.get", "array", "out", lootArray, ""],
    ["array.contains", "array", "out", lootArray, "false"],
    ["map.size", "map", "out", lootMap, "0"],
  ] as const)("%s reading it reports the Get's empty Target, named after its variable, as every read of another object's variable does", async (typeId, input, output, variable, empty) => {
    const g = graph([
      n("tick", "flow.event.tick"),
      n("chest", "actor.getOfClass", { "default:classId": "Chest" }),
      n("loot", "variables.get", { classId: "Chest", ...variable }),
      n("read", typeId),
      n("log", "debug.log", { category: "Read" }),
    ], [
      ...chain("tick", "log"),
      wire("chest", "out", "loot", "target"), wire("loot", "value", "read", input), wire("read", output, "log", "message"),
    ]);
    const scenario = await startGraphScenario({
      scripts: [compileClassScript({ registry, classId: "Hero", graph: g }), compileClassScript({ registry, classId: "Chest", graph: graph([], []) })],
      actors: [createActor("hero", "hero", { classId: "Hero" })],
    });
    try {
      await scenario.tick(3);
    } finally {
      scenario.stop();
    }
    const errors = scenario.commands.flatMap((command) => command.type === "log" && command.severity === "error" ? [command.message] : []);
    // The read itself is no change: the Get reports its empty Target, at the Get, and the read sees an empty container.
    expect(errors).toEqual([
      `Hero: "Target" on Get ${String(variable.variableName)} is empty, so the node did nothing. Connect an object that exists, or check it with Is Valid first.`,
    ]);
    expect(scenario.diagnostics().map((entry) => [entry.code, entry.nodeId])).toEqual(Array.from({ length: 3 }, () => ["runtime.nullAccess", "loot"]));
    expect(scenario.logs("Read")).toEqual(Array.from({ length: 3 }, () => empty));
  });
});
