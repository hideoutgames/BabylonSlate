/**
 * A name JavaScript gives a meaning of its own, such as `constructor` or `__proto__`, is a name like any other for a
 * variable, a Structure's field, a Map's key, an event and its input: nothing of it is lost on any way a value takes.
 */
import { describe, expect, it } from "vitest";
import {
  classVariableKey, createActor, createDefaultScene, formatValue, type GraphClassMember, type GraphClassMemberPin, type SaveGameDefinition, type SaveGameStorage, type SerializedScene,
} from "@haptic/core";
import { createInProcessRuntime } from "@haptic/runtime";
import { loadCodeTools } from "../lib/code-tools";
import { classGraphFromHeaderPayload } from "../lib/logic-graph-document";
import { documentValuesForRuntime, runtimeValueContextFromAssets } from "../lib/runtime-document-values";
import { runtimeSaveGameDefinition } from "../lib/save-game-catalog";
import { beginPlay, callEvent, chain, compileDocs, customEvent, getVar, node, setVar, wire, type ClassDoc, type KitEdge, type KitNode } from "../testing/class-model-kit";
import { compileCodeDocumentsWith } from "./code-compiler";

const NAMES = ["constructor", "prototype", "__proto__", "toString", "hasOwnProperty", "valueOf"];
const RECORD = { typeId: "struct", typeClassId: "record" };
const variable = (id: string, name: string, type: Partial<GraphClassMember>) => ({ id, kind: "variable", name, ...type }) as GraphClassMember;

/** A Class that logs, on Begin Play, every value it holds under `name`: in variables, in a Structure, in an Array, in a Map. */
function holder(name: string) {
  const fields = [{ id: "f", name, typeId: "int", defaultValue: 1 }, { id: "g", name: "Other", typeId: "int", defaultValue: 2 }];
  const members = [
    variable("v-int", name, { typeId: "int", defaultValue: 3 }), variable("v-record", "Record", { ...RECORD, defaultValue: { f: 4, g: 2 } }),
    variable("v-list", "List", { ...RECORD, container: "array", defaultValue: [{ f: 5 }] }), variable("v-map", "Counts", { typeId: "int", container: "map", keyTypeId: "string", defaultValue: [{ key: name, value: 6 }] }),
  ];
  const pins: GraphClassMemberPin[] = [{ id: "r", name, typeId: "int", direction: "out" }, { id: "s", name: "Whole", ...RECORD, direction: "out" }];
  const nodes: KitNode[] = [], edges: KitEdge[] = [], data = { structGuid: "record", fields };
  const add = (id: string, type: string, more: Record<string, unknown> = {}) => { const made = node(id, type, more); nodes.push(made); return made; };
  const read = (id: string, member: GraphClassMember) => { const made = getVar(id, member, "Holder"); nodes.push(made); return made; };
  const broken = (id: string, from: KitNode, pin: string) => { const made = add(id, "struct.break", data); edges.push(wire(from.id, pin, id, "in")); return [made, "f"] as const; };
  const log = (id: string, ...values: (readonly [KitNode, string])[]) => {
    const text = add(`${id}-text`, "string.format", { "default:format": `${id} ${values.map((_, index) => `{v${index}}`).join(" ")}` }), made = add(id, "debug.log", { category: "Kit" });
    values.forEach(([from, pin], index) => edges.push(wire(from.id, pin, text.id, `arg:v${index}`)));
    edges.push(wire(text.id, "out", id, "message"));
    return made;
  };
  const show = (id: string) => {
    const item = add(`${id}-item`, "array.get", { "default:index": 0 }), found = add(`${id}-found`, "map.get", { "default:key": name });
    edges.push(wire(read(`${id}-list`, members[2]!).id, "value", item.id, "array"), wire(read(`${id}-map`, members[3]!).id, "value", found.id, "map"));
    return log(id, [read(`${id}-int`, members[0]!), "value"], broken(`${id}-break`, read(`${id}-record`, members[1]!), "value"), broken(`${id}-first`, item, "out"), [found, "out"], [read(`${id}-whole`, members[1]!), "value"]);
  };
  const heard = customEvent("ev", name, pins), call = callEvent("call", "ev", name, "Holder");
  call.data = { ...call.data, pins, "default:r": 9 };
  add("made", "struct.make", { ...data, "default:f": 8 });
  edges.push(wire("made", "out", "call", "s"));
  const set = setVar("set", members[0]!, "Holder", { "default:value": 7 }), begin = beginPlay();
  nodes.push(begin, heard, call, set);
  const doc: ClassDoc = { name: "Holder", parent: "Actor", graph: { members: [...members, { id: "ev", kind: "event", name, pins } as GraphClassMember], nodes, edges } };
  edges.push(...chain(begin, show("start"), call), ...chain(heard, log("heard", [heard, "r"], broken("heard-break", heard, "s")), set, log("after", [read("after-int", members[0]!), "value"])));
  return { doc, fields, structs: { record: { guid: "record", name: "Record", fields } } };
}
const whole = (name: string, value: number) => `{${[`Other: 2`, `${name}: ${value}`].sort().join(", ")}}`;

async function session(name: string, options: { variables?: Record<string, unknown>; storage?: SaveGameStorage } = {}) {
  const { doc, structs } = holder(name), logs: string[] = [], problems: string[] = [];
  const definition: SaveGameDefinition = { id: "progress", schemaVersion: 1, fields: [
    { id: "s-int", name, type: "int", defaultValue: 11 }, { id: "s-record", name: "Best", type: "struct", structId: "record", defaultValue: { f: 12, g: 2 } },
  ] };
  const save = { id: "save", classId: "SaveGameComponent", properties: { saveTransform: false, persistDestruction: true, componentVariables: {}, actorVariables: ["v-int", "v-record", "v-list", "v-map"] } };
  const scene: SerializedScene = { ...createDefaultScene(), actors: [createActor("a", "Holder", { classId: "Holder", components: [save], ...(options.variables ? { variables: options.variables } : {}) })] };
  const context = runtimeValueContextFromAssets([
    { guid: "holder", type: "Class", path: "assets/Holder.class.hasset", parentClass: "Actor", payload: doc.graph as unknown as Record<string, unknown> },
    { guid: "record", type: "Structure", name: "Record", payload: { kind: "structure", ...structs.record } },
  ], classGraphFromHeaderPayload);
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, playSceneGuid: "names", playScene: documentValuesForRuntime("Scene", scene, context) as SerializedScene,
    dataAssets: [{ guid: "record", name: "Record", type: "Structure", payload: { kind: "structure", ...structs.record } }],
    onCommand: (command) => {
      if (command.type === "log" && command.category === "Kit") logs.push(command.message);
      if (command.type === "diagnostic") problems.push(command.message);
    },
  });
  const saves = options.storage && runtime.configureSaveGame({ projectId: "names", definition: runtimeSaveGameDefinition(definition, { enums: {}, structs } as never), storage: options.storage });
  await runtime.loadScripts(compileDocs([doc], { structs }));
  return { runtime, saves, logs, problems, async start() { await runtime.realizePlayWorld(); runtime.start(); for (let turn = 0; turn < 12; turn++) await Promise.resolve(); } };
}

describe.each(NAMES)("the name %s", (name) => {
  it("keeps the defaults of a variable, a Structure's field and a Map's entry, and the inputs of an event", async () => {
    const play = await session(name);
    await play.start();
    play.runtime.stop();
    expect(play.problems).toEqual([]);
    expect(play.logs).toEqual([`start 3 4 5 6 ${whole(name, 4)}`, "heard 9 8", "after 7"]);
  });

  it("keeps the values placed in the Inspector", async () => {
    const play = await session(name, { variables: { "v-int": 30, "v-record": { f: 40, g: 2 }, "v-list": [{ f: 50 }], "v-map": [{ key: name, value: 60 }] } });
    await play.start();
    play.runtime.stop();
    expect(play.logs[0]).toBe(`start 30 40 50 60 ${whole(name, 40)}`);
  });

  it("keeps them in a saved game", async () => {
    const files = new Map<string, string>();
    const storage: SaveGameStorage = {
      read: async (key) => files.get(key) ?? null, write: async (key, value) => { files.set(key, value); }, remove: async (key) => { files.delete(key); },
      list: async () => [...files.keys()], withLock: (_key, operation) => operation(),
    };
    const record = (value: number) => Object.fromEntries([["Other", 2], [name, value]]);
    const first = await session(name, { storage });
    await first.start();
    const held = (play: typeof first) => { const actor = play.runtime.getWorld().findActor("a")!; return [name, "Record", "List", "Counts"].map((variable) => actor.getVariable(classVariableKey(variable))); };
    const actor = first.runtime.getWorld().findActor("a")!, saved = [70, record(71), [record(72)], new Map([[name, 73]])];
    [name, "Record", "List", "Counts"].forEach((variable, index) => actor.setVariable(classVariableKey(variable), saved[index]));
    first.saves!.setField("s-int", 75);
    first.saves!.setField("s-record", record(74));
    const result = await first.saves!.saveGame();
    first.runtime.stop();
    expect(result).toMatchObject({ ok: true });
    const next = await session(name, { storage });
    await next.start();
    const loaded = await next.saves!.loadGame();
    const now = held(next), best = [next.saves!.getField("s-int"), next.saves!.getField("s-record")];
    next.runtime.stop();
    expect(loaded).toMatchObject({ ok: true });
    expect(formatValue(now.slice(0, 3))).toBe(formatValue(saved.slice(0, 3)));
    expect([...(now[3] as Map<string, number>)]).toEqual([[name, 73]]);
    expect(formatValue(best)).toBe(formatValue([75, record(74)]));
  });

  it("keeps them in what a graph hands to Code and Code gives back", async () => {
    const { bundles, diagnostics } = await compileCodeDocumentsWith(await loadCodeTools(), [{ path: "assets/Echo.code.hasset", parentClassId: "Actor", content: { source: `export default class Echo extends Actor {
  give(record: any, counts: Map<string, number>): any {
    this.log(Object.keys(record).sort().join(" "), [...counts.keys()].join(" "));
    return record;
  }
}
` } }], { parentOf: () => "Actor", codeClassIds: new Set(["Echo"]), parentCatalog: { codeClasses: new Map([["Echo", [{ classId: "Echo", path: "assets/Echo.code.hasset" }]]]), graphClasses: new Set() } });
    expect(diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);
    const logs: string[] = [], runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, onCommand: (command) => { if (command.type === "log" && command.category === "Code") logs.push(command.message); },
    });
    await runtime.loadScripts(bundles);
    const echo = runtime.spawnScriptedActor({ classId: "Echo" })!, host = (runtime as unknown as { scriptHost: { invokeEngineFunction(self: unknown, name: string, args: object): { ["Return Value"]: object } } }).scriptHost;
    const given = host.invokeEngineFunction(echo, "Give", { Record: Object.fromEntries([["Other", 2], [name, 5]]), Counts: new Map([[name, 1]]) });
    runtime.stop();
    expect(logs).toEqual([`${["Other", name].sort().join(" ")} ${name}`]);
    expect(JSON.stringify(given["Return Value"])).toBe(JSON.stringify(Object.fromEntries([["Other", 2], [name, 5]])));
  });
});
