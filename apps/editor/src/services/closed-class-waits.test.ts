/**
 * Whether a graph waits for what it calls is decided from the whole project: Play, which compiles a Class it loads on
 * demand later and knows it by its saved header until then, compiles a caller to the same code as an export, which
 * compiles every Class together.
 */
import { describe, expect, it } from "vitest";
import type { GraphClassMember, GraphClassMemberPin } from "@haptic/core";
import { callFn, exec, fnGraph, fnMember, node, wire, type ClassDoc, type KitNode } from "../testing/class-model-kit";
import { flowGraph } from "../testing/flow-graph-kit";
import { classHeaderContextForSave } from "./class-header-latency";
import { graphCompileInputs, type GraphCompileAsset } from "./graph-compile-inputs";
import { headerMetaForSave } from "./project-document-meta";
import { compileGraphDocuments, type CodeGraphCompileClass } from "./script-compiler";

const PINS: GraphClassMemberPin[] = [];
const TALKS = { assetGuid: "i-talks", methodId: "m-ask" }, LISTED = { id: "talks", kind: "interface", name: "Talks", assetGuid: "i-talks" } as GraphClassMember;
const ASK = fnMember("ask", "Ask", PINS, { implementsInterface: TALKS, overridable: true } as never);
const INTERFACE: GraphCompileAsset = { path: "assets/Talks.scriptinterface.hasset", header: { guid: "i-talks", type: "ScriptInterface", name: "Talks", payload: { methods: [{ id: "m-ask", name: "Ask", pins: PINS }] } } };
const askAny = (id: string, target: string): [KitNode, KitNode] => [node(id, "interface.call", { interfaceGuid: "i-talks", methodId: "m-ask", method: "Ask", implicitSelf: false, pins: PINS }), node(`${id}-of`, "actor.getOfClass", { "default:classId": target })];

/** A Class with each of `functions`: its member and what runs between its Input and Output node. */
function classOf(name: string, parent: string, ...functions: Array<[member: GraphClassMember, ...steps: KitNode[]]>): ClassDoc {
  const functionGraphs = Object.fromEntries(functions.map(([member, ...steps]) => {
    const fn = fnGraph(member), chain = [fn.input, ...steps, fn.output], targets = steps.filter((step) => step.id.startsWith("any"));
    return [member.id, { nodes: [...chain, ...targets.map((step) => askAny(step.id, "Actor")[1])], edges: [...chain.slice(1).map((next, index) => exec(chain[index]!, next)), ...targets.map((step) => wire(`${step.id}-of`, "out", step.id, "target"))] }];
  }));
  return { name, parent, graph: { members: [...(functions.some(([member]) => member.implementsInterface) ? [LISTED] : []), ...functions.map(([member]) => member)], nodes: [], edges: [], functionGraphs } };
}
const wait = () => node("wait", "timers.delay", { "default:duration": 1 }), say = () => node("say", "debug.log");
const any = () => askAny("any", "Actor")[0];

/** Main asks any actor through the interface, or `call`s a function. */
function main(call?: KitNode): ClassDoc {
  const [ask, of] = askAny("ask", "Actor"), target = { ...of, id: "target" };
  const made = flowGraph([`begin ${call?.id ?? "ask"} DONE`], [node("begin", "flow.event.beginPlay"), call ?? ask, target], [wire("target", "out", call?.id ?? "ask", "target")]);
  return { name: "Main", parent: "Actor", graph: { ...made, members: [] } };
}

/** The assets once each of `docs` was saved in turn, each header written from what was saved before it. */
function saved(docs: readonly ClassDoc[]): GraphCompileAsset[] {
  const assets = new Map<string, GraphCompileAsset>([["Talks", INTERFACE]]);
  for (const { name, parent, graph } of docs) {
    assets.set(name, { path: `assets/${name}.class.hasset`, header: { guid: name, type: "Class", name, parentClass: parent,
      payload: headerMetaForSave("Class", graph, classHeaderContextForSave(name, graph, parent, [...assets.values()])) as Record<string, unknown> } });
  }
  return [...assets.values()];
}

/** Main's code when `docs` compile together against the headers of `assets`. */
async function mainCode(docs: readonly ClassDoc[], assets: readonly GraphCompileAsset[], codeClasses: readonly CodeGraphCompileClass[] = []): Promise<string> {
  const { classes } = await graphCompileInputs({ assets, documents: [], settings: null, loadDocument: async () => undefined, codeClasses, scripts: [] });
  const scripts = compileGraphDocuments(docs.map((doc) => ({ path: `assets/${doc.name}.class.hasset`, content: doc.graph, parentClassId: doc.parent })), { throwOnError: true, ...classes });
  return scripts.find((script) => script.classId === "Main")!.source;
}

const WORK = fnMember("work", "Work", [], { overridable: true } as never), HELP = fnMember("help", "Help");
const overriding = (member: GraphClassMember, classId: string, memberId = member.id): GraphClassMember => ({ id: `${member.id}-over`, kind: "function", name: member.name, pins: member.pins, overrides: { classId, memberId } });
const DOOR: CodeGraphCompileClass = { classId: "Door", parentClassId: "Actor", asyncFunctions: [], interfaceMethods: [{ interfaceGuid: "i-talks", methodId: "m-ask", method: "Ask" }] };
const callWork = (classId = "Worker", more = {}) => callFn("call", WORK, classId, { implicitSelf: false, ...more });

type Case = { /** Saves in order; a Class saved again replaces its header. */ saves: ClassDoc[]; main?: ClassDoc; /** What Play compiles with Main. */ closure?: string[]; code?: CodeGraphCompileClass[]; waits: boolean };
const CASES: ReadonlyArray<readonly [title: string, entry: Case]> = [
  ["a graph Class that overrides a Code class's interface method with one that waits", { saves: [classOf("SlowDoor", "Door", [overriding(ASK, "Door", "code:ask"), wait()])], code: [DOOR], waits: true }],
  ["a graph Class that overrides a called Code method with one that waits", { saves: [classOf("SlowDoor", "Door", [overriding(WORK, "Door", "code:work"), wait()])], main: main(callFn("call", { ...WORK, id: "code:work" }, "Door", { implicitSelf: false })), code: [DOOR], waits: true }],
  ["a child that overrides a called function with one that waits", { saves: [classOf("Worker", "Actor", [WORK, say()]), classOf("SlowWorker", "Worker", [overriding(WORK, "Worker"), wait()])], main: main(callWork()), closure: ["Worker"], waits: true }],
  ["an implementation that calls the interface, saved before another Class's implementation waited", {
    saves: [classOf("Relay", "Actor", [ASK, any()]), classOf("Talker", "Actor", [ASK, wait()])], waits: true }],
  ["an implementation that calls a function through a helper, saved before that function waited and was renamed", {
    saves: [classOf("Worker", "Actor", [WORK, say()]), classOf("Relay", "Actor", [ASK, callFn("help-call", HELP, "Relay")], [HELP, callWork()]), classOf("Worker", "Actor", [{ ...WORK, name: "Toil" }, wait()])], waits: true }],
  ["an implementation whose called function has stopped waiting since it was saved", {
    saves: [classOf("Worker", "Actor", [WORK, wait()]), classOf("Relay", "Actor", [ASK, callWork()]), classOf("Worker", "Actor", [WORK, say()])], waits: false }],
  ["two implementations that only call the interface on each other", { saves: [classOf("One", "Actor", [ASK, any()]), classOf("Two", "Actor", [ASK, any()])], waits: false }],
  ["an implementation that no longer waits itself", { saves: [classOf("Talker", "Actor", [ASK, wait()]), classOf("Talker", "Actor", [ASK, say()])], waits: false }],
];

describe("a caller Play compiles without the Classes it loads on demand", () => {
  it.each(CASES)("is the same code as in an export: %s", async (_title, { saves, main: caller = main(), closure = [], code, waits }) => {
    const assets = saved(saves), now = [...new Map(saves.map((doc) => [doc.name, doc])).values()];
    const play = await mainCode([caller, ...now.filter((doc) => closure.includes(doc.name))], assets, code);
    expect(play).toBe(await mainCode([caller, ...now], assets, code));
    expect(play.includes("__latent")).toBe(waits);
  });
});
