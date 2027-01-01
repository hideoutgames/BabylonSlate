/**
 * What a script may do with a default: an unconnected Structure, Map, Array or vector input gives graphs one constant
 * that every use shares and no one can change; a script that receives it gets a copy of its own, and no other use sees
 * what it does with it.
 */
import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { classVariableKey, createActor, createDefaultScene, formatValue, type GraphClassMember } from "@haptic/core";
import { createInProcessRuntime } from "@haptic/runtime";
import { loadCodeTools } from "../lib/code-tools";
import { beginPlay, chain, compileDocs, customEvent, exec, getVar, node, setVar, wire, type ClassDoc } from "../testing/class-model-kit";
import { codeGraphCompileClasses, compileCodeDocumentsWith } from "./code-compiler";

const FIELDS = [
  { id: "f-list", name: "List", typeId: "int", container: "array" }, { id: "f-counts", name: "Counts", typeId: "int", container: "map", keyTypeId: "string", defaultValue: [{ key: "a", value: 1 }] },
  { id: "f-spot", name: "Spot", typeId: "vec3" },
];
const structs = { rec: { guid: "rec", name: "Rec", fields: FIELDS } } as never, REC = { typeId: "struct", typeClassId: "rec" };
const member = (name: string, type: object) => ({ id: `v-${name}`, kind: "variable", name, ...type }) as GraphClassMember;
const ITEM = member("Item", REC), BAG = member("Bag", { typeId: "int", container: "map", keyTypeId: "string" }), HOME = member("Home", { typeId: "vec3" }), MADE = member("Made", REC), FULL = member("Full", { ...REC, container: "array" });
const MEMBERS = [ITEM, BAG, HOME, MADE, FULL];
const DEFAULTS = "{Counts: {a: 1}, List: [], Spot: {x: 0, y: 0, z: 0}} {} {x: 0, y: 0, z: 0} {Counts: {a: 1}, List: [], Spot: {x: 0, y: 0, z: 0}} [{Counts: {a: 1}, List: [], Spot: {x: 0, y: 0, z: 0}}]";
const CHANGED = "{Counts: {b: 2}, List: [7], Spot: {x: 5, y: 0, z: 0}} {b: 3} {x: 6, y: 0, z: 0} {Counts: {a: 1}, List: [8], Spot: {x: 0, y: 0, z: 0}} [{Counts: {a: 1}, List: [9], Spot: {x: 0, y: 0, z: 0}}]";

/** Giver: its Fill event sets each variable from an unconnected input; Made and Full hold a default inside a value of their own. */
const giver = (): ClassDoc => {
  const fill = customEvent("fill", "Fill"), more = customEvent("more", "More"), another = getVar("another", FULL, "Giver"), again = node("again", "array.append"), sets = [ITEM, BAG, HOME, MADE].map((entry) => setVar(`set-${entry.name}`, entry, "Giver"));
  const make = node("make", "struct.make", { structGuid: "rec", fields: FIELDS }), full = getVar("full", FULL, "Giver"), clear = node("clear", "array.clear"), append = node("append", "array.append");
  return { name: "Giver", parent: "Actor", graph: {
    members: [...MEMBERS, ...[fill, more].map((event) => ({ id: event.id, kind: "event", name: event.data.name, pins: [] }) as unknown as GraphClassMember)], nodes: [fill, ...sets, make, full, clear, append, more, another, again],
    edges: [...chain(fill, ...sets, clear, append), wire("make", "out", "set-Made", "value"), wire("full", "value", "clear", "target"), wire("full", "value", "append", "target"), exec(more, again), wire("another", "value", "again", "target")],
  } };
};
const WRITE = `
item.List.push(7); item.Counts.clear(); item.Counts.set("b", 2); item.Spot.x = 5;
bag.set("b", 3); home.x = 6; made.List.push(8); full[0].List.push(9);`;
const TYPES = [["item", { kind: "structRef", guid: "rec" }], ["bag", { kind: "map", key: { kind: "string" }, value: { kind: "int" } }], ["home", { kind: "vec3" }], ["made", { kind: "structRef", guid: "rec" }],
  ["full", { kind: "array", element: { kind: "structRef", guid: "rec" } }]] as const;

async function play(docs: ClassDoc[], more: Parameters<ReturnType<typeof createInProcessRuntime>["loadScripts"]>[0] = [], compile: object = {}) {
  const problems: string[] = [], commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, playSceneGuid: "defaults", playScene: { ...createDefaultScene(), actors: ["Giver", "Writer"].map((classId) => createActor(classId, classId, { classId })) },
    onCommand: (command) => { commands.push(command); if (command.type === "diagnostic") problems.push(command.message); },
  });
  await runtime.loadScripts([...compileDocs(docs, { structs, ...compile }), ...more]);
  await runtime.realizePlayWorld();
  runtime.start();
  const actor = (id: string) => runtime.getWorld().findActor(id)!;
  return {
    problems, run: (classId: string, event: string) => runtime.invokeScriptEvent(classId, event, actor(classId)), stop: () => runtime.stop(),
    value: (name: string) => actor("Giver").getVariable(classVariableKey(name)),
    held: () => MEMBERS.map((entry) => formatValue(actor("Giver").getVariable(`$${entry.name}`))).join(" "),
  };
}

describe("a default a script receives", () => {
  it.each([["Play", {}], ["a release export", { stripDevelopmentOnly: true }], ["the debugger's trace", { instrumentExecutionTrace: true }]])(
    "is its own to change in Execute Script, by a pin and by name: %s", async (_mode, compile) => {
      const byPin = customEvent("pin", "By Pin"), byName = customEvent("named", "By Name"), own = customEvent("own", "Own"), find = node("find", "actor.getOfClass", { "default:classId": "Giver" });
      const script = node("script", "debug.executeScript", { inputs: TYPES.map(([name, type]) => ({ name, type })), outputs: [], body: WRITE });
      const named = node("script2", "debug.executeScript", { inputs: [], outputs: [], body: `const giver = ctx.getActorOfClass("Giver"), [item, bag, home, made, full] = ["Item", "Bag", "Home", "Made", "Full"].map((name) => ctx.getVariableFrom(giver, name));${WRITE}` });
      const alone = node("script3", "debug.executeScript", { inputs: [...TYPES.slice(0, 3).map(([name, type]) => ({ name, type }))], outputs: [], body: 'item.List.push(1); bag.set("z", 1); home.x += 1; if (item.List.length !== 1 || bag.size !== 1 || home.x !== 1) throw new Error("a default was changed before");' });
      const last = customEvent("last", "Last"), end = node("script4", "debug.executeScript", { inputs: [], outputs: [], body: 'ctx.getVariableFrom(ctx.getActorOfClass("Giver"), "Full").at(-1).List.push(4);' });
      const reads = MEMBERS.map((entry) => getVar(`get-${entry.name}`, entry, "Giver", { implicitSelf: false }));
      const writer: ClassDoc = { name: "Writer", parent: "Actor", graph: {
        members: [byPin, byName, own, last].map((event) => ({ id: event.id, kind: "event", name: event.data.name, pins: [] }) as unknown as GraphClassMember), nodes: [byPin, byName, own, last, find, script, named, alone, end, ...reads],
        edges: [exec(byPin, script), exec(byName, named), exec(own, alone), exec(last, end), ...reads.flatMap((read, index) => [wire("find", "out", read.id, "target"), wire(read.id, "value", "script", `in_${TYPES[index]![0]}`)])],
      } };
      const game = await play([giver(), writer], [], compile);
      try {
        for (const event of ["By_Name", "By_Pin"]) {
          game.run("Giver", "Fill");
          expect(game.held(), event).toBe(DEFAULTS);
          game.run("Writer", event);
          expect(game.problems, event).toEqual([]);
          // What the script changes is the variable's, whichever way it got it and however deep the default was.
          expect(game.held(), event).toBe(CHANGED);
          game.run("Giver", "Fill");
          expect(game.held(), `${event}, set again`).toBe(DEFAULTS);
        }
        for (let time = 0; time < 2; time++) game.run("Writer", "Own");
        // What a graph adds to an array the script has already received is the script's to change too.
        for (const count of [2, 3]) {
          game.run("Writer", "By_Name");
          game.run("Giver", "More");
          game.run("Writer", "Last");
          expect(game.held()).toContain(`${", {Counts: {a: 1}, List: [4], Spot: {x: 0, y: 0, z: 0}}".repeat(count - 1)}]`);
        }
        expect(game.problems).toEqual([]);
      } finally { game.stop(); }
    });

  it("leaves a variable alone that a script set to another variable's array, when a graph adds to that one", async () => {
    const list = (name: string) => member(name, { typeId: "int", container: "array" }), A = list("A"), B = list("B");
    const go = customEvent("go", "Go"), get = getVar("get", A, "Giver"), first = node("first", "array.append", { "default:item": 1 }), second = node("second", "array.append", { "default:item": 2 });
    const script = node("script", "debug.executeScript", { inputs: [], outputs: [], body: 'ctx.setVariable("B", ctx.getVariable("A"));' });
    const doc: ClassDoc = { name: "Giver", parent: "Actor", graph: {
      members: [...MEMBERS, A, B, { id: "go", kind: "event", name: "Go", pins: [] } as GraphClassMember], nodes: [go, get, first, script, second],
      edges: [...chain(go, first, script, second), wire("get", "value", "first", "target"), wire("get", "value", "second", "target")],
    } };
    const game = await play([doc, { name: "Writer", parent: "Actor", graph: { members: [], nodes: [], edges: [] } }]);
    game.run("Giver", "Go");
    const values = [game.value("A"), game.value("B")];
    game.stop();
    expect(values).toEqual([[1, 2], [1]]);
  });

  it("is its own to change in Code, which a graph calls with unconnected inputs", async () => {
    const code = await compileCodeDocumentsWith(await loadCodeTools(), [{ path: "assets/Base.code.hasset", parentClassId: "Actor", content: { source: `export default class Base extends Actor {
  take(bag: Map<string, number>, home: Vector3): void { bag.set("b", 3); home.x = 6; this.log(bag.size, home.x); }
}
` } }], { parentOf: () => "Actor", codeClassIds: new Set(["Base"]), parentCatalog: { codeClasses: new Map([["Base", [{ classId: "Base", path: "assets/Base.code.hasset" }]]]), graphClasses: new Set() } });
    expect(code.diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);
    const begin = beginPlay(), pins = [{ name: "Bag", typeId: "int", container: "map", keyTypeId: "string", direction: "in" }, { name: "Home", typeId: "vec3", direction: "in" }];
    const calls = ["one", "two"].map((id) => node(id, "functions.call", { functionName: "Take", classId: "Base", implicitSelf: true, pins }));
    const writer: ClassDoc = { name: "Writer", parent: "Base", graph: { members: [], nodes: [begin, ...calls], edges: chain(begin, ...calls) } };
    const logs: string[] = [], runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, playSceneGuid: "defaults", playScene: { ...createDefaultScene(), actors: [createActor("writer", "Writer", { classId: "Writer" })] },
      onCommand: (command) => { if (command.type === "log" && command.category === "Code") logs.push(command.message); if (command.type === "diagnostic") logs.push(command.message); },
    });
    await runtime.loadScripts([...code.bundles, ...compileDocs([writer], { structs, codeClasses: codeGraphCompileClasses(code.bundles) })]);
    await runtime.realizePlayWorld();
    runtime.start();
    runtime.stop();
    expect(logs).toEqual(["1 6", "1 6"]);
  });
});
