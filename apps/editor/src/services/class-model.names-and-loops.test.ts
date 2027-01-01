import { describe, expect, it } from "vitest";
import type { GraphClassMember, GraphClassMemberPin } from "@haptic/core";
import {
  beginPlay, callEvent, callFn, chain, customEvent, dispatcherNode, errors, exec, FLOAT, fnGraph, fnMember, getVar, link, node, runLogs, say,
  sayIn, validateDoc, wire, type ClassDoc, type KitNode,
} from "../testing/class-model-kit";
import { renameCustomEvent } from "../lib/class-members";

const event = (id: string, name: string, pins: GraphClassMemberPin[] = []) => ({ id, kind: "event", name, pins }) as unknown as GraphClassMember;

describe("function and event names", () => {
  /** Hero calls its function `name`, which logs. */
  const hero = (name: string): ClassDoc => {
    const member = fnMember("fn", name), body = fnGraph(member), ran = say("ran", name), begin = beginPlay(), call = callFn("call", member, "Hero");
    return { name: "Hero", parent: "Actor", graph: {
      nodes: [begin, call], edges: chain(begin, call), members: [member],
      functionGraphs: { fn: { nodes: [...body.nodes, ran], edges: chain(body.input, ran, body.output) } },
    } };
  };

  it.each(["delete", "new", "default", "await", "then", "Object", "Map", "Array", "Math", "Number", "undefined"])("runs a function named %s", async (name) => {
    expect(errors(validateDoc(hero(name), [hero(name)]))).toEqual([]);
    expect(await runLogs([hero(name)], ["Hero"])).toEqual([name]);
  });

  it("runs a function and a custom event of one name, each from its own call", async () => {
    const doc = hero("Attack");
    const attack = customEvent("ev", "Attack"), heard = say("heard", "event"), call = callEvent("raise", "ev", "Attack", "Hero");
    doc.graph.nodes.push(attack, heard, call);
    doc.graph.edges.push(...chain(attack, heard), exec(doc.graph.nodes[1] as KitNode, call));
    doc.graph.members!.push(event("ev", "Attack"));
    expect(await runLogs([doc], ["Hero"])).toEqual(["Attack", "event"]);
  });

  it.each(["on Self", "through its interface"])("runs a parent's function where a child has a custom event of its name, called %s", async (how) => {
    const fights = { guid: "i-fights", name: "Fights", methods: [{ id: "m-attack", name: "Attack", pins: [] }] };
    const base = hero("Attack"), [begin, call] = base.graph.nodes as [KitNode, KitNode];
    if (how !== "on Self") {
      base.graph.members = [{ ...base.graph.members![0]!, implementsInterface: { assetGuid: "i-fights", methodId: "m-attack" } }, { id: "i", kind: "interface", name: "Fights", assetGuid: "i-fights" } as GraphClassMember];
      const self = node("self", "actor.getSelf"), through = node(call.id, "interface.call", { interfaceGuid: "i-fights", methodId: "m-attack", method: "Attack", implicitSelf: false, pins: [] });
      base.graph.nodes = [begin, through, self];
      base.graph.edges = [...chain(begin, through), wire("self", "out", through.id, "target")];
    }
    const attack = customEvent("ev", "Attack"), heard = say("heard", "event");
    const child: ClassDoc = { name: "Child", parent: "Hero", graph: { nodes: [attack, heard], edges: chain(attack, heard), members: [event("ev", "Attack")] } };
    expect(await runLogs([base, child], ["Child"], 0, { scriptInterfaces: [fights] })).toEqual(["Attack"]);
  });

  it("runs a parent's function named run on a child that has no events", async () => {
    const child: ClassDoc = { name: "Child", parent: "Hero", graph: { nodes: [], edges: [], components: [{ id: "light", classId: "LightComponent", properties: {} }] } };
    expect(await runLogs([hero("run"), child], ["Child"])).toEqual(["run"]);
  });

  it.each(["x2UI", "p1HP", "connect p2P", "Take Damage"])("runs an event renamed to %s from its Call", async (typed) => {
    const open = customEvent("ev", "Open"), heard = say("heard", "opened"), begin = beginPlay(), call = callEvent("raise", "ev", "Open", "Hero");
    const graph = renameCustomEvent({ nodes: [begin, call, open, heard], edges: [...chain(begin, call), ...chain(open, heard)], members: [event("ev", "Open")] }, "ev", typed);
    const doc: ClassDoc = { name: "Hero", parent: "Actor", graph };
    expect(errors(validateDoc(doc, [doc]))).toEqual([]);
    expect(await runLogs([doc], ["Hero"])).toEqual(["opened"]);
  });

  it.each([
    ["Actor", "Actor", "visible"], ["Actor", "Actor", "name"], ["Actor", "Actor", "parentId"], ["SceneLayerActor", "Actor", "name"],
    ["SceneLayerActor", "Scene Layer Actor", "enabled"], ["SceneLayerActor", "Scene Layer Actor", "itemIndex"], ["Scene", "Scene", "gravity"],
  ])("refuses a variable of a Class below %s named as a value the engine keeps for every %s: %s", (parent, label, name) => {
    const own = (variable: string, extra: Partial<GraphClassMember> = {}): ClassDoc =>
      ({ name: "Hero", parent, graph: { nodes: [], edges: [], members: [{ id: "v", kind: "variable", name: variable, typeId: "bool", ...extra }] } });
    expect(errors(validateDoc(own(name), [own(name)]))).toEqual([
      `member.name_used_by_engine: ${name} is a name the engine keeps a value of its own under for every ${label}, so each would overwrite the other. Rename it`,
    ]);
    // Written as names are, in a function, and on a Class that is no actor, it is the Class's own.
    const free = `${name[0]!.toUpperCase()}${name.slice(1)}`, object = { ...own("visible"), parent: "Object" };
    expect(errors(validateDoc(own(free), [own(free)]))).toEqual([]);
    expect(errors(validateDoc(own(name, { functionId: "fn" }), [own(name, { functionId: "fn" })]))).toEqual([]);
    expect(errors(validateDoc(object, [object]))).toEqual([]);
  });

  it("refuses two functions whose names give one identifier", () => {
    const doc = hero("Do Thing");
    const twin = fnMember("twin", "Do_Thing");
    doc.graph.members!.push(twin);
    doc.graph.functionGraphs!.twin = fnGraph(twin);
    expect(errors(validateDoc(doc, [doc]))).toEqual([
      'function.name_collision: Functions "Do Thing" and "Do_Thing" compile to the same name "Do_Thing". Rename one of them.',
    ]);
  });
});

it("passes an inherited event's inputs after the parent renames one", async () => {
  const rows = (name: string): GraphClassMemberPin[] => [{ id: "dmg", name, typeId: "float", direction: "out" }] as GraphClassMemberPin[];
  const base = (name: string): ClassDoc => {
    const begin = beginPlay("b-begin"), hit = customEvent("ev-hit", "Hit", rows(name)), show = say("b-show", "base", [["v", FLOAT]]);
    const call = node("b-call", "flow.event.call", { memberId: "ev-hit", name: "Hit", classId: "Base", implicitSelf: true, pins: rows(name), "default:dmg": 5 });
    return { name: "Base", parent: "Actor", graph: {
      nodes: [begin, call, hit, show], edges: [...chain(begin, call), ...chain(hit, show), wire("ev-hit", "dmg", "b-show", sayIn("v"))], members: [event("ev-hit", "Hit", rows(name))],
    } };
  };
  // As Add Event wrote it, with the inputs the parent had then.
  const over = node("c-hit", "flow.event.custom", { name: "Hit", pins: rows("Damage"), eventQualifier: "Inherited", eventId: "ev-hit" });
  const up = node("c-up", "flow.event.callParent", { eventType: "flow.event.custom", eventId: "ev-hit", eventName: "Hit", pins: rows("Damage") });
  const show = say("c-show", "child", [["v", FLOAT]]);
  const child: ClassDoc = { name: "Child", parent: "Base", graph: {
    nodes: [over, show, up], edges: [...chain(over, show, up), wire("c-hit", "dmg", "c-show", sayIn("v")), wire("c-hit", "dmg", "c-up", "dmg")],
  } };
  for (const name of ["Damage", "Amount"]) expect(await runLogs([base(name), child], ["Child"])).toEqual(["child=[5]", "base=[5]"]);
});

describe("For Each whose body runs script code that changes its array", () => {
  const items = { id: "v-items", kind: "variable", name: "Items", typeId: "int", container: "array", defaultValue: [1, 2, 3, 4, 5] } as unknown as GraphClassMember;
  const step = fnMember("fn-step", "Step", [], { overridable: true });
  const died = { id: "d-died", kind: "dispatcher", name: "Died", pins: [] } as unknown as GraphClassMember;

  /** Hero visits every item; `body` runs, directly or not, On Died, which removes the first one. */
  const hero = (body: KitNode, before: KitNode[] = [], parent = "Actor", extra: Partial<ClassDoc["graph"]> = {}): ClassDoc => {
    const begin = beginPlay(), each = node("each", "flow.forEach"), show = say("show", "item", [["v", FLOAT]]), done = say("done", "done");
    const read = getVar("read", items, "Hero"), target = getVar("target", items, "Hero");
    const handler = customEvent("on-died", "On Died"), remove = node("remove", "array.removeIndex", { "default:index": 0 });
    return { name: "Hero", parent, graph: {
      nodes: [begin, ...before, each, show, done, read, target, handler, remove, body],
      edges: [
        ...chain(begin, ...before, each), link(read, "Items", each, "array"), link(each, "element", show, sayIn("v")),
        exec(each, show, "loopBody"), exec(show, body), exec(each, done, "completed"),
        ...chain(handler, remove), link(target, "Items", remove, "target"),
        ...before.filter((entry) => entry.type === "flow.dispatcher.bind").map((bind) => wire("on-died", "OutputDelegate", bind.id, "event")),
      ],
      members: [items, event("on-died", "On Died"), died], ...extra,
    } };
  };
  const all = ["item=[1]", "item=[2]", "item=[3]", "item=[4]", "item=[5]", "done"];

  it("visits each item once when an Event Dispatcher's listener removes some", async () => {
    expect(await runLogs([hero(dispatcherNode("call", died, "call", "Hero"), [dispatcherNode("bind", died, "bind", "Hero")])], ["Hero"])).toEqual(all);
  });

  it("visits each item once when a custom event removes some", async () => {
    expect(await runLogs([hero(callEvent("call", "on-died", "On Died", "Hero"))], ["Hero"])).toEqual(all);
  });

  it("visits each item once when Call Parent Function reaches a Class that removes some", async () => {
    const body = fnGraph(step), raise = callEvent("raise", "ev-die", "On Died", "Base");
    const base: ClassDoc = { name: "Base", parent: "Actor", graph: {
      nodes: [], edges: [], members: [step, event("ev-die", "On Died")],
      functionGraphs: { [step.id]: { nodes: [...body.nodes, raise], edges: chain(body.input, raise, body.output) } },
    } };
    const over = fnMember("fn-over", "Step", [], { overrides: { classId: "Base", memberId: step.id } });
    const own = fnGraph(over), each = node("each", "flow.forEach"), show = say("show", "item", [["v", FLOAT]]);
    const up = node("up", "functions.callParent", { memberId: step.id, functionName: "Step", pins: step.pins });
    const read = getVar("read", items, "Child"), target = getVar("target", items, "Child"), begin = beginPlay(), call = callFn("call", over, "Child");
    const handler = customEvent("c-die", "On Died"), remove = node("remove", "array.removeIndex", { "default:index": 0 });
    const child: ClassDoc = { name: "Child", parent: "Base", graph: {
      nodes: [begin, call, { ...handler, data: { ...handler.data, eventQualifier: "Inherited", eventId: "ev-die" } }, remove, target],
      edges: [...chain(begin, call), ...chain(handler, remove), link(target, "Items", remove, "target")], members: [items, over],
      functionGraphs: { [over.id]: {
        nodes: [...own.nodes, each, show, up, read],
        edges: [exec(own.input, each), link(read, "Items", each, "array"), link(each, "element", show, sayIn("v")), exec(each, show, "loopBody"), exec(show, up), exec(each, own.output, "completed")],
      } },
    } };
    expect(await runLogs([base, child], ["Child"])).toEqual(all.slice(0, -1));
  });
});

it("returns a function's outputs from after a Move to's On Finished", async () => {
  const rows = [{ id: "arrived", name: "Arrived", typeId: "bool", direction: "out" }] as GraphClassMemberPin[];
  const walk = fnMember("fn-walk", "Walk", rows), body = fnGraph(walk), move = node("move", "navigation.moveTo");
  body.output.data["default:arrived"] = true;
  const begin = beginPlay(), call = callFn("call", walk, "Hero"), show = say("show", "arrived", [["v", { kind: "bool" }]]);
  const doc: ClassDoc = { name: "Hero", parent: "Actor", graph: {
    nodes: [begin, call, show], edges: [...chain(begin, call, show), wire("call", "arrived", "show", sayIn("v"))], members: [walk],
    functionGraphs: { [walk.id]: { nodes: [...body.nodes, move], edges: [exec(body.input, move), exec(move, body.output, "onFinished")] } },
  } };
  expect(errors(validateDoc(doc, [doc]))).toEqual([]);
  expect(await runLogs([doc], ["Hero"], 5)).toEqual(["arrived=[true]"]);
});

describe("an object in an array of its parent Class", () => {
  const list = (id: string, name: string, typeClassId: string) =>
    ({ id, kind: "variable", name, typeId: "object", typeClassId, container: "array", defaultValue: [] }) as unknown as GraphClassMember;
  const enemies = list("v-enemies", "Enemies", "Actor"), goblins = list("v-goblins", "Goblins", "Goblin");
  const goblin: ClassDoc = { name: "Goblin", parent: "Actor", graph: { nodes: [beginPlay()], edges: [], members: [] } };
  /** Hero spawns a `spawned` and appends it to `into`, then logs how many it holds. `itemFirst`: the Item wire was drawn first. */
  const hero = (into: GraphClassMember, spawned: string, itemFirst = false): ClassDoc => {
    const begin = beginPlay(), spawn = node("spawn", "actor.spawn", { "default:classId": spawned }), append = node("append", "array.append");
    const array = { typeClassId: into.typeClassId, container: "array" };
    const target = getVar("target", into, "Hero", array), read = getVar("read", into, "Hero", array), length = node("length", "array.length");
    const show = say("show", "count", [["v", FLOAT]]);
    const data = [link(target, into.name, append, "target"), wire("spawn", "out", "append", "item")];
    return { name: "Hero", parent: "Actor", graph: {
      nodes: [begin, spawn, append, target, read, length, show],
      edges: [
        ...chain(begin, spawn, append, show), ...(itemFirst ? data.reverse() : data),
        link(read, into.name, length, "array"), link(length, "out", show, sayIn("v")),
      ],
      members: [enemies, goblins],
    } };
  };

  it.each([false, true])("is appended as one of the parent's (Item wired first: %s)", async (itemFirst) => {
    const docs = [hero(enemies, "Goblin", itemFirst), goblin];
    expect(errors(validateDoc(docs[0]!, docs))).toEqual([]);
    expect(await runLogs(docs, ["Hero"])).toEqual(["count=[1]"]);
  });

  it("is an error the other way round", () => {
    const docs = [hero(goblins, "Actor"), goblin];
    expect(errors(validateDoc(docs[0]!, docs))).toEqual([expect.stringMatching(/^pin\.invalid_reference: "Target Array" on Append Array Item/)]);
  });
});

describe("an Object variable nothing was set on", () => {
  const target: GraphClassMember = { id: "v-target", kind: "variable", name: "Target", typeId: "object", typeClassId: "Actor" };
  const actors: GraphClassMember = { id: "v-actors", kind: "variable", name: "Actors", typeId: "object", typeClassId: "Actor", container: "array", defaultValue: [] };
  const scores: GraphClassMember = { id: "v-scores", kind: "variable", name: "Scores", typeId: "int", container: "map", keyTypeId: "object", keyTypeClassId: "Actor", defaultValue: [] };

  it("is the same no object that a node without one returns, in an array, as a map key and as text", async () => {
    const begin = beginPlay(), unset = getVar("unset", target), owner = node("owner", "actor.getOwner"), list = getVar("list", actors), map = getVar("map", scores);
    const append = node("append", "array.append"), add = node("add", "map.set", { "default:value": 5 }), find = node("find", "array.find"), has = node("has", "array.contains"), key = node("key", "map.has"), text = node("text", "string.format");
    const show = say("show", "found", [["index", { kind: "int" }], ["has", { kind: "bool" }], ["key", { kind: "bool" }], ["text", { kind: "string" }]]);
    const doc: ClassDoc = { name: "Hero", parent: "Actor", graph: {
      nodes: [begin, unset, owner, list, map, append, add, find, has, key, text, show],
      edges: [
        ...chain(begin, append, add, show),
        wire("list", "value", "append", "target"), wire("owner", "out", "append", "item"), wire("map", "value", "add", "target"), wire("owner", "out", "add", "key"),
        wire("list", "value", "find", "array"), wire("unset", "value", "find", "item"), wire("list", "value", "has", "array"), wire("unset", "value", "has", "item"),
        wire("map", "value", "key", "map"), wire("unset", "value", "key", "key"), wire("unset", "value", "text", "arg:input"),
        wire("find", "out", "show", sayIn("index")), wire("has", "out", "show", sayIn("has")), wire("key", "out", "show", sayIn("key")), wire("text", "out", "show", sayIn("text")),
      ],
      members: [target, actors, scores],
    } };
    expect(errors(validateDoc(doc, [doc]))).toEqual([]);
    expect(await runLogs([doc], ["Hero"])).toEqual(['found=[0,true,true,"null"]']);
  });
});
