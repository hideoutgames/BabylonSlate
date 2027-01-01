import { describe, expect, it } from "vitest";
import type { GraphClassMember, GraphClassMemberPin } from "@haptic/core";
import { replaceClassAssetReferences } from "@haptic/assets";
import { patchClassMember, removeClassMember } from "../lib/class-members";
import { defaultNodeRegistry, hydrateSerializedGraphForEditor } from "./graph-validation";
import { refreshScriptGraphNodes } from "./refresh-graph-nodes";
import { countMemberReferences } from "../lib/member-references";
import { collectOverridableFunctionRows } from "../lib/overridable-functions";
import { compileGraphDocuments, GraphScriptCompileCache } from "./script-compiler";
import {
  beginPlay, callEvent, callFn, callParent, chain, customEvent, dispatcherNode, errors, exec, fnGraph, fnMember, FLOAT,
  getVar, inheritedEvent, link, node, parentLookup, runLogs, say, sayIn, setVar, validateDoc, wire, type ClassDoc,
} from "../testing/class-model-kit";

const HEALTH: GraphClassMember = { id: "var-health", kind: "variable", name: "Health", typeId: "float", defaultValue: 100 };
const HEAL = fnMember("fn-heal", "Heal", [{ name: "Amount", typeId: "float", direction: "in" }]);
const DAMAGED: GraphClassMember = { id: "disp-damaged", kind: "dispatcher", name: "On Damaged", pins: [{ name: "Damage", typeId: "float", direction: "in" }] };
const HIT_ID = "ev-hit";

/** Base declares Health, Heal(Amount), a Hit custom event and On Damaged, which its Tick fires once with 4. */
function baseDoc(): ClassDoc {
  const heal = fnGraph(HEAL);
  const healSay = say("heal-say", "heal", [["v", FLOAT]]);
  heal.nodes.push(healSay);
  heal.edges.push(exec(heal.input, healSay), exec(healSay, heal.output), link(heal.input, "Amount", healSay, sayIn("v")));
  const hit = customEvent(HIT_ID, "Hit"), hitSay = say("hit-say", "Base.hit");
  const tick = node("tick", "flow.event.tick"), once = node("once", "flow.doOnce", {});
  const fire = dispatcherNode("fire", DAMAGED, "call", "Base", { "default:Damage": 4 });
  return { name: "Base", parent: "Actor", graph: {
    nodes: [hit, hitSay, tick, once, fire], edges: [...chain(hit, hitSay), ...chain(tick, once, fire)],
    members: [HEALTH, HEAL, { id: HIT_ID, kind: "event", name: "Hit", pins: [] }, DAMAGED],
    functionGraphs: { [HEAL.id]: { nodes: heal.nodes, edges: heal.edges } },
  } };
}

/** Child : Base reads Health, calls Heal(5), binds On Damaged, calls Hit, and overrides Hit with a Call Parent. */
function childDoc(): ClassDoc {
  const begin = beginPlay("c-begin");
  const getHealth = getVar("c-get-health", HEALTH, "Base");
  const sayHealth = say("c-say-health", "health", [["v", FLOAT]]);
  const heal = callFn("c-heal", HEAL, "Base", { "default:Amount": 5 });
  const handler = customEvent("c-on-damaged", "Handle Damage", [{ name: "Damage", typeId: "float", direction: "out" }]);
  const sayDamage = say("c-say-damage", "damaged", [["v", FLOAT]]);
  const bind = dispatcherNode("c-bind", DAMAGED, "bind", "Base");
  const hit = callEvent("c-call-hit", HIT_ID, "Hit", "Base");
  const overrideHit = inheritedEvent("c-hit", "Hit", HIT_ID);
  const overrideSay = say("c-hit-say", "Child.hit");
  const hitParent = callParent("c-hit-parent", "flow.event.custom", { eventId: HIT_ID, eventName: "Hit" });
  return { name: "Child", parent: "Base", graph: {
    nodes: [begin, getHealth, sayHealth, heal, handler, sayDamage, bind, hit, overrideHit, overrideSay, hitParent],
    edges: [
      ...chain(begin, sayHealth, heal, bind, hit), link(getHealth, "Health", sayHealth, sayIn("v")),
      link(handler, "Output Delegate", bind, "Event"), ...chain(handler, sayDamage), link(handler, "Damage", sayDamage, sayIn("v")),
      ...chain(overrideHit, overrideSay, hitParent),
    ],
    members: [{ id: "c-on-damaged", kind: "event", name: "Handle Damage", pins: [{ name: "Damage", typeId: "float", direction: "out" }] }],
  } };
}

/** Watcher : Actor finds the Child, casts it to Base, sets Health to 25 through the Cast, reads it back and binds On Damaged. */
function watcherDoc(): ClassDoc {
  const begin = beginPlay("w-begin");
  const find = node("w-find", "actor.getOfClass", { "default:classId": "Child" });
  const cast = node("w-cast", "casting.cast", { "default:class": "Base" });
  const set = setVar("w-set", HEALTH, "Base", { implicitSelf: false, "default:value": 25 });
  const get = getVar("w-get", HEALTH, "Base", { implicitSelf: false });
  const sayRead = say("w-say", "watched", [["v", FLOAT]]);
  const bind = dispatcherNode("w-bind", DAMAGED, "bind", "Base", { implicitSelf: false });
  const handler = customEvent("w-on-damaged", "Heard Damage", [{ name: "Damage", typeId: "float", direction: "out" }]);
  const heard = say("w-heard", "heard", [["v", FLOAT]]);
  return { name: "Watcher", parent: "Actor", graph: {
    members: [{ id: "w-on-damaged", kind: "event", name: "Heard Damage", pins: [{ name: "Damage", typeId: "float", direction: "out" }] }],
    nodes: [begin, find, cast, set, get, sayRead, bind, handler, heard],
    edges: [
      exec(begin, cast), link(find, "Out", cast, "object"),
      exec(cast, set, "success"), link(cast, "result", set, "target"),
      exec(set, sayRead), link(cast, "result", get, "target"), link(get, "Health", sayRead, sayIn("v")),
      exec(sayRead, bind), link(cast, "result", bind, "target"), link(handler, "Output Delegate", bind, "Event"),
      exec(handler, heard), link(handler, "Damage", heard, sayIn("v")),
    ],
  } };
}

const BEGIN_LOGS = ["health=[100]", "heal=[5]", "Child.hit", "Base.hit", "watched=[25]"];

async function playAll(docs: ClassDoc[]): Promise<string[]> {
  const logs = await runLogs(docs, ["Child", "Watcher"], 2);
  // The two handlers of On Damaged run in bind order; only that both ran matters here.
  return [...logs.slice(0, BEGIN_LOGS.length), ...logs.slice(BEGIN_LOGS.length).sort()];
}

function renamed(memberId: string, name: string): ClassDoc[] {
  const base = baseDoc();
  return [{ ...base, graph: patchClassMember(base.graph, memberId, { name }, "Base") }, childDoc(), watcherDoc()];
}

/** The titles the canvas shows for `ids` in `doc`, hydrated against every Class. */
function titles(doc: ClassDoc, docs: ClassDoc[], ids: string[]): string[] {
  const hydrated = hydrateSerializedGraphForEditor(doc.graph, defaultNodeRegistry(), {
    classId: doc.name,
    otherClassGraphs: Object.fromEntries(docs.map((entry) => [entry.name, entry.graph])),
    parentOf: parentLookup(docs),
  });
  return ids.map((id) => String(hydrated.nodes.find((entry) => entry.id === id)?.data.title));
}

describe("Class member references by id", () => {
  it("baseline: a child and another Class use every member and validate clean", async () => {
    const docs = [baseDoc(), childDoc(), watcherDoc()];
    for (const doc of docs) expect(errors(validateDoc(doc, docs)), doc.name).toEqual([]);
    expect(await playAll(docs)).toEqual([...BEGIN_LOGS, "damaged=[4]", "heard=[4]"]);
  });

  it("rename a parent variable: the child's Get and another Class's Set follow, their documents unchanged", async () => {
    const docs = renamed(HEALTH.id, "HP");
    expect(docs[1]!.graph).toEqual(childDoc().graph);
    expect(docs[2]!.graph).toEqual(watcherDoc().graph);
    for (const doc of docs) expect(errors(validateDoc(doc, docs)), doc.name).toEqual([]);
    expect(titles(docs[1]!, docs, ["c-get-health"])).toEqual(["Get HP"]);
    expect(titles(docs[2]!, docs, ["w-set", "w-get"])).toEqual(["Set HP", "Get HP"]);
    expect(await playAll(docs)).toEqual([...BEGIN_LOGS, "damaged=[4]", "heard=[4]"]);
  });

  it("rename a parent function: the child's Call follows", async () => {
    const docs = renamed(HEAL.id, "Restore");
    expect(docs[1]!.graph).toEqual(childDoc().graph);
    expect(errors(validateDoc(docs[1]!, docs))).toEqual([]);
    expect(titles(docs[1]!, docs, ["c-heal"])).toEqual(["Restore"]);
    expect(await playAll(docs)).toEqual([...BEGIN_LOGS, "damaged=[4]", "heard=[4]"]);
  });

  it("rename a parent custom event: Call Custom Event, the override and Call Parent Event follow", async () => {
    const docs = renamed(HIT_ID, "Strike");
    expect(docs[1]!.graph).toEqual(childDoc().graph);
    expect(errors(validateDoc(docs[1]!, docs))).toEqual([]);
    expect(titles(docs[1]!, docs, ["c-call-hit", "c-hit", "c-hit-parent"]))
      .toEqual(["Call Strike", "Event Strike (Inherited)", "Call Strike Parent"]);
    expect(await playAll(docs)).toEqual([...BEGIN_LOGS, "damaged=[4]", "heard=[4]"]);
  });

  it("rename a parent dispatcher: Bind in the child and in another Class follow", async () => {
    const docs = renamed(DAMAGED.id, "On Hurt");
    expect(docs[2]!.graph).toEqual(watcherDoc().graph);
    for (const doc of docs) expect(errors(validateDoc(doc, docs)), doc.name).toEqual([]);
    expect(titles(docs[1]!, docs, ["c-bind"])).toEqual(["Bind Event to On Hurt"]);
    expect(titles(docs[2]!, docs, ["w-bind"])).toEqual(["Bind Event to On Hurt"]);
    expect(await playAll(docs)).toEqual([...BEGIN_LOGS, "damaged=[4]", "heard=[4]"]);
  });

  it("delete a parent's members: every referrer in the child and another Class is reported by name", () => {
    let base = baseDoc().graph;
    for (const id of [HEALTH.id, HEAL.id, HIT_ID, DAMAGED.id]) base = removeClassMember(base, id, { classId: "Base" });
    const docs = [{ ...baseDoc(), graph: base }, childDoc(), watcherDoc()];
    expect(errors(validateDoc(docs[1]!, docs)).sort()).toEqual([
      "event.missing_inherited: No parent Class has the custom event Hit any more. Delete this override, or add a custom event of your own",
      "member.missing_dispatcher: Base no longer has the Event Dispatcher On Damaged. Choose another Event Dispatcher or delete the node",
      "member.missing_event: Base no longer has the custom event Hit. Choose another custom event or delete the node",
      "member.missing_event: No parent Class has the custom event Hit any more. Delete the node",
      "member.missing_function: Base no longer has the function Heal. Choose another function or delete the node",
      "member.missing_variable: Base no longer has the variable Health. Choose another variable or delete the node",
    ]);
    expect(errors(validateDoc(docs[2]!, docs)).sort()).toEqual([
      "member.missing_dispatcher: Base no longer has the Event Dispatcher On Damaged. Choose another Event Dispatcher or delete the node",
      "member.missing_variable: Base no longer has the variable Health. Choose another variable or delete the node",
      "member.missing_variable: Base no longer has the variable Health. Choose another variable or delete the node",
    ]);
  });

  it("a Validated Get of a deleted variable is reported", () => {
    const watcher = watcherDoc();
    watcher.graph.nodes = watcher.graph.nodes.map((entry) => entry.id === "w-get"
      ? { ...entry, type: "variables.getValidated", data: { ...entry.data, title: "Validated Get Health" } }
      : entry);
    // Set runs on into the Validated Get, whose Is Valid runs the read.
    const validated = watcher.graph.nodes.find((entry) => entry.id === "w-get")!;
    const sayRead = watcher.graph.nodes.find((entry) => entry.id === "w-say")!;
    watcher.graph.edges = [
      ...watcher.graph.edges.filter((edge) => !(edge.source === "w-set" && edge.target === "w-say")),
      exec(watcher.graph.nodes.find((entry) => entry.id === "w-set")!, validated), exec(validated, sayRead, "isValid"),
    ];
    const base = { ...baseDoc(), graph: removeClassMember(baseDoc().graph, HEALTH.id, { classId: "Base" }) };
    const missing = validateDoc(watcher, [base, childDoc(), watcher]).filter((entry) => entry.code === "member.missing_variable");
    expect(missing.map((entry) => [entry.nodeId, entry.message])).toContainEqual(
      ["w-get", "Base no longer has the variable Health. Choose another variable or delete the node"]);
  });

  it("rename Base to Hero: Call Parent Event and the inherited event override still run the parent", async () => {
    const bBegin = beginPlay("b-begin"), bSay = say("b-say", "Base.begin");
    const bHit = customEvent(HIT_ID, "Hit"), bHitSay = say("b-hit-say", "Base.hit");
    const hero: ClassDoc = { name: "Hero", parent: "Actor", graph: {
      nodes: [bBegin, bSay, bHit, bHitSay], edges: [...chain(bBegin, bSay), ...chain(bHit, bHitSay)],
      members: [{ id: HIT_ID, kind: "event", name: "Hit", pins: [] }],
    } };
    const cBegin = beginPlay("c-begin"), cParent = callParent("c-parent", "flow.event.beginPlay");
    const cCall = callEvent("c-call", HIT_ID, "Hit", "Base");
    const cHit = inheritedEvent("c-hit", "Hit", HIT_ID), cHitSay = say("c-hit-say", "Child.hit");
    const cHitParent = callParent("c-hit-parent", "flow.event.custom", { eventId: HIT_ID, eventName: "Hit" });
    const childGraph = { nodes: [cBegin, cParent, cCall, cHit, cHitSay, cHitParent], edges: [...chain(cBegin, cParent, cCall), ...chain(cHit, cHitSay, cHitParent)] };
    const replacements = [{ guid: "g-base", classId: "Base", replacement: { guid: "g-base", classId: "Hero" } }];
    const child: ClassDoc = { name: "Child", parent: "Hero", graph: replaceClassAssetReferences(childGraph, replacements).value as never };
    const docs = [hero, child];
    expect(errors(validateDoc(child, docs))).toEqual([]);
    expect(await runLogs(docs, ["Child"])).toEqual(["Base.begin", "Child.hit", "Base.hit"]);
  });

  it("a child member named like a parent's is reported; an override is not", () => {
    const docs = [baseDoc(), childDoc()];
    docs[1]!.graph.members = [
      ...docs[1]!.graph.members!,
      { id: "c-health", kind: "variable", name: "Health", typeId: "float" },
      fnMember("c-heal-fn", "Heal"),
      fnMember("c-describe", "Heal Override", [], { overrides: { classId: "Base", memberId: HEAL.id } }),
    ];
    expect(errors(validateDoc(docs[1]!, docs)).filter((line) => line.startsWith("member.name_shadows_parent")).sort()).toEqual([
      "member.name_shadows_parent: Heal has the same name as a function of Base. Rename it, or override Base's Heal from Add Function",
      "member.name_shadows_parent: Health has the same name as a variable of Base. Rename it",
    ]);
  });

  it.each(["flow.event.tick", "flow.event.physicsTick"])("Call Parent Event replaces the Delta Seconds of %s with a connected one, and passes the running event's on without", async (type) => {
    const event = node("p-event", type), heard = say("p-say", "parent", [["seconds", FLOAT]]), parent: ClassDoc = { name: "Base", parent: "Actor", graph: {
      nodes: [event, heard], edges: [...chain(event, heard), link(event, "deltaSeconds", heard, "seconds")],
    } };
    const child = (name: string, above: string, seconds?: number): ClassDoc => {
      const own = node("event", type), up = callParent("up", type), value = node("value", "literal.makeFloat", { "default:in": seconds });
      return { name, parent: above, graph: { nodes: [own, up, value], edges: [...chain(own, up), ...(seconds === undefined ? [] : [link(value, "Out", up, "deltaSeconds")])] } };
    };
    const docs = [parent, child("Plain", "Base"), child("Slow", "Base", 0.25), child("Below", "Slow")];
    expect(new Set(await runLogs(docs, ["Plain"], 2))).toEqual(new Set([`parent=[${1 / 60}]`]));
    expect(new Set(await runLogs(docs, ["Slow"], 2))).toEqual(new Set(["parent=[0.25]"]));
    expect(new Set(await runLogs(docs, ["Below"], 2))).toEqual(new Set(["parent=[0.25]"]));
  });

  it.each(["flow.event.tick", "flow.event.physicsTick"])("Call Parent Event's own Delta Seconds output is the run's on %s, or the connected one", async (type) => {
    const base: ClassDoc = { name: "Base", parent: "Actor", graph: { nodes: [node("p-event", type)], edges: [] } };
    const child = (seconds?: number): ClassDoc => {
      const own = node("event", type), up = callParent("up", type), after = say("after", "after", [["seconds", FLOAT]]), value = node("value", "literal.makeFloat", { "default:in": seconds });
      return { name: "Child", parent: "Base", graph: { nodes: [own, up, after, value], edges: [
        ...chain(own, up, after), wire("up", "deltaSeconds__out", "after", sayIn("seconds")), ...(seconds === undefined ? [] : [link(value, "Out", up, "deltaSeconds")]),
      ] } };
    };
    expect(new Set(await runLogs([base, child()], ["Child"], 2))).toEqual(new Set([`after=[${1 / 60}]`]));
    expect(new Set(await runLogs([base, child(0.25)], ["Child"], 2))).toEqual(new Set(["after=[0.25]"]));
  });

  it("Call Parent Event of a custom event with an input named deltaSeconds leaves the frame's time alone", async () => {
    const pins: GraphClassMemberPin[] = [{ name: "deltaSeconds", typeId: "float", direction: "out" }];
    const push = customEvent("push", "Push", pins);
    const heard = node("heard", "debug.executeScript", { inputs: [{ name: "given", type: FLOAT }], outputs: [], body: 'ctx.log("log", "Kit", given + " in " + ctx.deltaSeconds);' });
    const base: ClassDoc = { name: "Base", parent: "Actor", graph: {
      nodes: [push, heard], edges: [...chain(push, heard), link(push, "deltaSeconds", heard, "given")], members: [{ id: "push", kind: "event", name: "Push", pins }],
    } };
    const own = inheritedEvent("own", "Push", "push"), up = callParent("up", "flow.event.custom", { eventId: "push", eventName: "Push" });
    const tick = node("tick", "flow.event.tick"), call = callEvent("call", "push", "Push", "Base"), five = node("five", "literal.makeFloat", { "default:in": 5 });
    for (const entry of [own, up, call]) entry.data = { ...entry.data, pins };
    const child: ClassDoc = { name: "Child", parent: "Base", graph: { nodes: [own, up, tick, call, five], edges: [
      ...chain(tick, call), ...chain(own, up), link(five, "Out", up, "deltaSeconds"),
    ] } };
    expect(new Set(await runLogs([base, child], ["Child"], 2))).toEqual(new Set([`5 in ${1 / 60}`]));
  });

  it("a Class whose parent Class is missing is reported", () => {
    const orphan: ClassDoc = { name: "Orphan", parent: "Ghost", graph: { nodes: [beginPlay()], edges: [] } };
    expect(errors(validateDoc(orphan, [orphan]))).toEqual([
      "class.missing_parent: This Class's parent Class Ghost is no longer in the project. Choose another parent Class.",
    ]);
    const brain: ClassDoc = { name: "Brain", parent: "BTComposite", graph: { nodes: [], edges: [] } };
    expect(errors(validateDoc(brain, [brain]))).toEqual([
      "class.missing_parent: Behaviour Tree composites cannot be custom. Choose another parent Class.",
    ]);
  });

  it("retyping a variable resets its default", () => {
    const retyped = patchClassMember(baseDoc().graph, HEALTH.id, { typeId: "string" }, "Base");
    expect(retyped.members!.find((member) => member.id === HEALTH.id)).toEqual({ id: HEALTH.id, kind: "variable", name: "Health", typeId: "string" });
  });

  it("renaming a parent variable compiles its referrers again (the compile cache key reads the current name)", () => {
    const cache = new GraphScriptCompileCache();
    const compile = (docs: ClassDoc[]) => compileGraphDocuments(
      docs.map((doc) => ({ path: `assets/${doc.name}.class.hasset`, content: doc.graph, parentClassId: doc.parent })),
      { cache, throwOnError: true },
    );
    const before = compile([baseDoc(), childDoc(), watcherDoc()]);
    expect(before.find((entry) => entry.classId === "Watcher")!.source).toContain('"Health"');
    const compiles = cache.compiles;
    const after = compile(renamed(HEALTH.id, "HP"));
    expect(cache.compiles - compiles).toBe(3);
    const watcher = after.find((entry) => entry.classId === "Watcher")!.source;
    expect(watcher).toContain('"HP"');
    expect(watcher).not.toContain('"Health"');
  });
});

/** Signature rows have ids: their pins on every Call take them, so a rename keeps wires and typed values. */
describe("Class signature pins by id", () => {
  const AMOUNT = { id: "pin-amount", name: "Amount", typeId: "float", direction: "in" as const };
  const VALUE = { id: "pin-value", name: "Value", typeId: "float", direction: "out" as const };
  const ADD = fnMember("fn-add", "Add", [AMOUNT]);
  const COMPUTE = fnMember("fn-compute", "Compute", [VALUE]);
  const SCORED: GraphClassMember = { id: "disp-scored", kind: "dispatcher", name: "On Scored", pins: [{ id: "pin-points", name: "Points", typeId: "float", direction: "in" }] };

  /** Base: Add(Amount) logs it; Compute() returns Value 7; its first Tick binds its own On Scored and fires it with 3. */
  function base(): ClassDoc {
    const add = fnGraph(ADD);
    const addSay = say("add-say", "add", [["v", FLOAT]]);
    add.nodes.push(addSay);
    add.edges.push(exec(add.input, addSay), exec(addSay, add.output), link(add.input, "Amount", addSay, sayIn("v")));
    const compute = fnGraph(COMPUTE, [], [], true);
    compute.output.data["default:pin-value"] = 7;
    const begin = node("b-tick", "flow.event.tick"), once = node("b-once", "flow.doOnce", {});
    const handler = customEvent("b-scored", "Scored", [{ ...SCORED.pins![0]!, direction: "out" }]);
    const heard = say("b-heard", "scored", [["v", FLOAT]]);
    const bind = dispatcherNode("b-bind", SCORED, "bind", "Base");
    const fire = dispatcherNode("b-fire", SCORED, "call", "Base", { "default:pin-points": 3 });
    return { name: "Base", parent: "Actor", graph: {
      nodes: [begin, once, bind, fire, handler, heard],
      edges: [...chain(begin, once, bind, fire), link(handler, "Output Delegate", bind, "Event"), ...chain(handler, heard), link(handler, "Points", heard, sayIn("v"))],
      members: [ADD, COMPUTE, SCORED, { id: "b-scored", kind: "event", name: "Scored", pins: [{ ...SCORED.pins![0]!, direction: "out" }] }],
      functionGraphs: { [ADD.id]: { nodes: add.nodes, edges: add.edges }, [COMPUTE.id]: { nodes: compute.nodes, edges: compute.edges } },
    } };
  }

  /** Child : Base calls Add with 5 typed in, then Compute, wired to a log, then logs "done". */
  function child(): ClassDoc {
    const begin = beginPlay("c-begin");
    const add = callFn("c-add", ADD, "Base", { "default:pin-amount": 5 });
    const compute = callFn("c-compute", COMPUTE, "Base");
    const show = say("c-show", "computed", [["v", FLOAT]]);
    const done = say("c-done", "done");
    return { name: "Child", parent: "Base", graph: {
      nodes: [begin, add, compute, show, done],
      edges: [...chain(begin, add, compute, show, done), link(compute, "Value", show, sayIn("v"))],
    } };
  }

  const patched = (patch: (graph: ClassDoc["graph"]) => ClassDoc["graph"]): ClassDoc[] => {
    const b = base();
    return [{ ...b, graph: patch(b.graph) }, child()];
  };
  const renamePin = (memberId: string, pinId: string, name: string) => (graph: ClassDoc["graph"]) => {
    const member = graph.members!.find((entry) => entry.id === memberId)!;
    return patchClassMember(graph, memberId, { pins: member.pins!.map((row) => row.id === pinId ? { ...row, name } : row) }, "Base");
  };

  it("baseline", async () => {
    expect(await runLogs([base(), child()], ["Child"], 2)).toEqual(["add=[5]", "computed=[7]", "done", "scored=[3]"]);
  });

  it("rename a parent function's input and output: the child's typed value and wire stay", async () => {
    const docs = patched((graph) => renamePin(COMPUTE.id, VALUE.id, "Result")(renamePin(ADD.id, AMOUNT.id, "Points")(graph)));
    expect(errors(validateDoc(docs[1]!, docs))).toEqual([]);
    expect(await runLogs(docs, ["Child"], 2)).toEqual(["add=[5]", "computed=[7]", "done", "scored=[3]"]);
  });

  it("Refresh Node on a Call whose input was renamed keeps the typed value", () => {
    const docs = patched(renamePin(ADD.id, AMOUNT.id, "Points"));
    const options = { classId: "Child", otherClassGraphs: Object.fromEntries(docs.map((doc) => [doc.name, doc.graph])), parentOf: parentLookup(docs) };
    const shown = hydrateSerializedGraphForEditor(docs[1]!.graph, defaultNodeRegistry(), options);
    const refreshed = refreshScriptGraphNodes(shown, ["c-add"], defaultNodeRegistry(), options) ?? shown;
    const call = refreshed.nodes.find((entry) => entry.id === "c-add")!;
    expect(call.data["default:pin-amount"]).toBe(5);
    expect((call.data.__pins as Array<{ id: string; name: string }>).filter((pin) => pin.id === "pin-amount").map((pin) => pin.name)).toEqual(["Points"]);
  });

  it("turn Pure on for a parent function: the child's exec chain is rewired, not cut", async () => {
    const docs = patched((graph) => patchClassMember(graph, COMPUTE.id, { pure: true }, "Base"));
    expect(errors(validateDoc(docs[1]!, docs))).toEqual([]);
    expect(await runLogs(docs, ["Child"], 2)).toEqual(["add=[5]", "computed=[7]", "done", "scored=[3]"]);
  });

  it("rename a dispatcher input: a bound custom event keeps its wire", async () => {
    const docs = patched(renamePin(SCORED.id, "pin-points", "Score"));
    const handler = docs[0]!.graph.nodes.find((entry) => entry.id === "b-scored")!;
    expect(handler.data.pins).toEqual([{ id: "pin-points", name: "Score", typeId: "float", direction: "out" }]);
    expect(docs[0]!.graph.edges.some((edge) => edge.source === "b-scored" && edge.sourceHandle === "pin-points")).toBe(true);
    expect(await runLogs(docs, ["Child"], 2)).toEqual(["add=[5]", "computed=[7]", "done", "scored=[3]"]);
  });
});

/** Overrides name the parent declaration, and implementations the interface function, by id. */
describe("Class overrides and interface implementations by id", () => {
  const LABEL = { id: "pin-label", name: "Label", typeId: "string", direction: "out" as const };
  const DESCRIBE = fnMember("fn-describe", "Describe", [LABEL], { overridable: true });

  /** Base: an overridable Describe returning "base"; Begin Play calls it on Self and logs its Label. */
  function base(): ClassDoc {
    const fn = fnGraph(DESCRIBE, [], [], true);
    fn.output.data["default:pin-label"] = "base";
    const begin = beginPlay("b-begin");
    const call = callFn("b-call", DESCRIBE, "Base");
    const show = say("b-show", "described", [["v", { kind: "string" }]]);
    return { name: "Base", parent: "Actor", graph: {
      nodes: [begin, call, show], edges: [...chain(begin, call, show), link(call, "Label", show, sayIn("v"))],
      members: [DESCRIBE], functionGraphs: { [DESCRIBE.id]: { nodes: fn.nodes, edges: fn.edges } },
    } };
  }

  /** Child : Base overrides Describe to return "child"; its name and pins are a snapshot of Base's. */
  function child(): ClassDoc {
    const override = fnMember("c-describe", "Describe", [LABEL], { overrides: { classId: "Base", memberId: DESCRIBE.id } });
    const fn = fnGraph(override, [], [], true);
    fn.output.data["default:pin-label"] = "child";
    return { name: "Child", parent: "Base", graph: { nodes: [], edges: [], members: [override], functionGraphs: { [override.id]: { nodes: fn.nodes, edges: fn.edges } } } };
  }

  it("parent renames an overridable function: the override still overrides", async () => {
    const b = base();
    const docs = [{ ...b, graph: patchClassMember(b.graph, DESCRIBE.id, { name: "Explain" }, "Base") }, child()];
    expect(errors(validateDoc(docs[1]!, docs))).toEqual([]);
    expect(await runLogs(docs, ["Child"])).toEqual(['described=["child"]']);
  });

  it("parent deletes an overridden function: the override is reported, and the Delete dialog counts it", () => {
    const b = base();
    const result = countMemberReferences(
      [{ kind: "function", classId: "Base", functionId: DESCRIBE.id, name: "Describe" }],
      [b, child()].map((doc) => ({ assetGuid: doc.name, assetName: doc.name, isThisAsset: doc.name === "Base", selfClassId: doc.name, content: doc.graph })),
      { parentOf: (id) => (id === "Child" ? "Base" : null) },
    );
    expect(result.byAsset.map((entry) => [entry.assetName, entry.count])).toEqual([["Base", 1], ["Child", 1]]);
    const docs = [{ ...b, graph: removeClassMember(b.graph, DESCRIBE.id, { classId: "Base" }) }, child()];
    expect(errors(validateDoc(docs[1]!, docs))).toEqual([
      "member.override_missing: Base no longer has an overridable function Describe. Make Describe a plain function or delete it",
    ]);
  });

  const IFACE = "iface-describable";
  const catalog = (name = "Describe", pinName = "Label", extra: Array<{ id: string; name: string; pins: typeof LABEL[]; requireImplementation?: false }> = []) => [{
    guid: IFACE, name: "Describable", methods: [{ id: "m-describe", name, pins: [{ ...LABEL, name: pinName }] }, ...extra],
  }];

  /** Hero implements Describable's Describe, returning "hero"; Watcher finds the Hero and logs what Describe returns. */
  function hero(): ClassDoc {
    const impl = fnMember("h-describe", "Describe", [LABEL], { implementsInterface: { assetGuid: IFACE, methodId: "m-describe" } });
    const fn = fnGraph(impl, [], [], true);
    fn.output.data["default:pin-label"] = "hero";
    return { name: "Hero", parent: "Actor", graph: {
      nodes: [], edges: [],
      members: [{ id: "h-iface", kind: "interface", name: "Describable", assetGuid: IFACE }, impl],
      functionGraphs: { [impl.id]: { nodes: fn.nodes, edges: fn.edges } },
    } };
  }
  function watcher(): ClassDoc {
    const begin = beginPlay("w-begin");
    const find = node("w-find", "actor.getOfClass", { "default:classId": "Hero" });
    const call = node("w-call", "interface.call", { interfaceGuid: IFACE, methodId: "m-describe", method: "Describe", implicitSelf: false, pins: [LABEL] });
    const show = say("w-show", "described", [["v", { kind: "string" }]]);
    return { name: "Watcher", parent: "Actor", graph: {
      nodes: [begin, find, call, show],
      edges: [...chain(begin, call, show), link(find, "Out", call, "target"), link(call, "Label", show, sayIn("v"))],
    } };
  }

  it("interface function and pin renamed: the implementation and Call Interface follow", async () => {
    const docs = [hero(), watcher()];
    const renamed = { scriptInterfaces: catalog("Explain", "Text") };
    for (const doc of docs) expect(errors(validateDoc(doc, docs, renamed)), doc.name).toEqual([]);
    expect(await runLogs(docs, ["Hero", "Watcher"], 0, renamed)).toEqual(['described=["hero"]']);
  });

  // Validated as Play validates (no override or interface context passed in): the same checks as the graph panel's.
  it("interface function added: implementing Classes list it as not implemented, an error unless Require Implementation is off", () => {
    const docs = [hero(), watcher()];
    const added = (requireImplementation?: false) => catalog("Describe", "Label",
      [{ id: "m-brief", name: "Describe Briefly", pins: [LABEL], ...(requireImplementation === false ? { requireImplementation } : {}) }]);
    expect(validateDoc(docs[0]!, docs, { scriptInterfaces: added() }).filter((d) => d.code === "interface.unimplemented").map((d) => d.severity)).toEqual(["error"]);
    expect(validateDoc(docs[0]!, docs, { scriptInterfaces: added(false) }).filter((d) => d.code === "interface.unimplemented").map((d) => d.severity)).toEqual(["warning"]);
    const rows = collectOverridableFunctionRows({ graph: docs[0]!.graph, classId: "Hero", scriptInterfaces: added() });
    expect(rows.map((row) => [row.name, row.overwritten])).toEqual([["Describe", true], ["Describe Briefly", false]]);
  });
});
