import { describe, expect, it } from "vitest";
import { extensionHostModule, type ExtensionCompiledGraph, type ExtensionGraphNodeCall } from "@haptic/core";
import type { ExtensionGraphDocument, ExtensionGraphNode } from "./extension-graph";
import { compileExtensionGraph } from "./extension-graph-compile";
import type { ExtensionGraphNodeContribution, ExtensionGraphTypeContribution } from "./extension-graph-types";

function nodeType(partial: Partial<ExtensionGraphNodeContribution> & Pick<ExtensionGraphNodeContribution, "id" | "displayName">): ExtensionGraphNodeContribution {
  return {
    category: "Dialogue", keywords: [], weight: 0, entry: false, pure: false, latent: false,
    execOutputs: [{ id: "then", name: "" }], inputs: [], outputs: [], fields: [], ...partial,
  };
}

const dialogue: ExtensionGraphTypeContribution = {
  id: "dialogue", displayName: "Dialogue", pinTypes: [],
  nodes: [
    nodeType({ id: "start", displayName: "Start", entry: true }),
    nodeType({ id: "say", displayName: "Say", call: "say", latent: true,
      inputs: [{ id: "line", name: "Line", type: "string", default: "(silence)" }, { id: "count", name: "Count", type: "int" }],
      fields: [{ id: "text", label: "Text", type: "text", default: "" }] }),
    nodeType({ id: "choice", displayName: "Choice", call: "choice", execOutputs: [], dynamicExecOutputs: { field: "choices" },
      outputs: [{ id: "picked", name: "Picked", type: "int" }],
      fields: [{ id: "choices", label: "Choice", type: "list", default: [],
        of: { kind: "struct", fields: [{ id: "text", label: "Text", type: "text", default: "" }], labelField: "text" } }] }),
    nodeType({ id: "branch", displayName: "Branch", call: "branch", execOutputs: [{ id: "yes", name: "Yes" }, { id: "no", name: "No" }] }),
    nodeType({ id: "pick", displayName: "Pick Line", call: "pickLine", pure: true, execOutputs: [],
      inputs: [{ id: "index", name: "Index", type: "int", default: 0 }], outputs: [{ id: "line", name: "Line", type: "string" }] }),
    nodeType({ id: "split", displayName: "Split", call: "split", pure: true, execOutputs: [],
      inputs: [{ id: "value", name: "Value", type: "int" }],
      outputs: [{ id: "half", name: "Half", type: "int" }, { id: "rest", name: "Rest", type: "int" }] }),
    nodeType({ id: "end", displayName: "End", call: "end", execOutputs: [] }),
  ],
};

let nextId = 0;
function node(type: string, fields: ExtensionGraphNode["fields"] = {}, inputs: ExtensionGraphNode["inputs"] = {}, id = `n${++nextId}`): ExtensionGraphNode {
  return { id, type, position: { x: 0, y: 0 }, fields, inputs };
}
const wire = (source: ExtensionGraphNode, sourcePin: string, target: ExtensionGraphNode, targetPin = "execIn") =>
  ({ id: `${source.id}.${sourcePin}->${target.id}.${targetPin}`, sourceNodeId: source.id, sourcePinId: sourcePin, targetNodeId: target.id, targetPinId: targetPin });

function compile(document: ExtensionGraphDocument, graphType = dialogue): ExtensionCompiledGraph {
  const { graph, diagnostics } = compileExtensionGraph(document, graphType, { guid: "intro-guid", name: "Intro" });
  expect(diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
  return graph!;
}

/** The real `haptic:extension` driver over one graph asset, with `exports` as the library's exports. */
function library(graph: ExtensionCompiledGraph, exports: Record<string, unknown>) {
  const asset = { guid: "intro-guid", name: "Intro", type: "dialogue", values: {}, graph };
  return extensionHostModule({ settings: {}, assets: [asset], libraryName: "dialogue" }, () => exports).graphs;
}

/** Library functions that record each call as `<type>:<text or line>`, returning `returns[type]`'s next value. */
function recorder(returns: Record<string, unknown[]> = {}) {
  const calls: string[] = [];
  const fn = (type: string) => (call: ExtensionGraphNodeCall) => {
    calls.push(`${type}:${String(call.fields.text ?? call.inputs.line ?? "")}`);
    return returns[type]?.shift();
  };
  return { calls, exports: { say: fn("say"), choice: fn("choice"), branch: fn("branch"), end: fn("end") } };
}

describe("compileExtensionGraph", () => {
  it("runs a linear flow, passing each node its fields, inputs, context, identity and exec outputs", async () => {
    const start = node("start");
    const first = node("say", { text: "Hello" }, { count: 2 });
    const second = node("say", { text: "Bye" });
    const end = node("end");
    const graph = compile({ nodes: [end, second, first, start], edges: [wire(start, "then", first), wire(first, "then", second), wire(second, "then", end)] });
    const received: ExtensionGraphNodeCall[] = [];
    const context = { player: "Ada" };
    const result = await library(graph, {
      say: (call: ExtensionGraphNodeCall) => { received.push(call); return Promise.resolve(); },
      end: () => "finished",
    }).run("intro-guid", { context });

    expect(result).toBe("finished");
    expect(graph.entries).toEqual({ start: 0 });
    expect(received.map((call) => [call.fields.text, call.inputs])).toEqual([["Hello", { line: "(silence)", count: 2 }], ["Bye", { line: "(silence)", count: undefined }]]);
    expect(received[0]).toMatchObject({ context, node: { id: first.id, type: "say" }, asset: { guid: "intro-guid", name: "Intro" }, execOutputs: ["then"] });
    expect(received[0]!.context).toBe(context);
  });

  it("follows the exec output a node returns, by its id", async () => {
    const start = node("start");
    const choice = node("choice", { choices: [{ id: "item-1", text: "Yes" }, { id: "item-2", text: "No" }] });
    const yes = node("say", { text: "Agreed" });
    const no = node("say", { text: "Refused" });
    const graph = compile({ nodes: [start, choice, yes, no], edges: [wire(start, "then", choice), wire(choice, "choices.item-1", yes), wire(choice, "choices.item-2", no)] });

    const second = recorder({ choice: ["choices.item-2"] });
    await library(graph, second.exports).run("intro-guid");
    expect(second.calls).toEqual(["choice:", "say:Refused"]);
    // Nothing returned takes the first exec output; an object names it with exec.
    const first = recorder();
    await library(graph, first.exports).run("intro-guid");
    expect(first.calls).toEqual(["choice:", "say:Agreed"]);
    const byObject = recorder({ choice: [{ exec: "choices.item-2" }] });
    await library(graph, byObject.exports).run("intro-guid");
    expect(byObject.calls).toEqual(["choice:", "say:Refused"]);
  });

  it("runs a cycle until a node leaves it, and ends with undefined at an unwired output", async () => {
    const start = node("start");
    const say = node("say", { text: "Again" });
    const branch = node("branch");
    const graph = compile({ nodes: [start, say, branch], edges: [wire(start, "then", say), wire(say, "then", branch), wire(branch, "yes", say)] });
    const { calls, exports } = recorder({ branch: ["yes", "yes", "no"] });

    await expect(library(graph, exports).run("intro-guid")).resolves.toBeUndefined();
    expect(calls).toEqual(["say:Again", "branch:", "say:Again", "branch:", "say:Again", "branch:"]);
  });

  it("emits a node that branches rejoin once", async () => {
    const start = node("start");
    const choice = node("choice", { choices: [{ id: "a", text: "A" }, { id: "b", text: "B" }] });
    const left = node("say", { text: "Left" });
    const right = node("say", { text: "Right" });
    const join = node("say", { text: "Joined" });
    const end = node("end");
    const graph = compile({ nodes: [start, choice, left, right, join, end], edges: [
      wire(start, "then", choice), wire(choice, "choices.a", left), wire(choice, "choices.b", right),
      wire(left, "then", join), wire(right, "then", join), wire(join, "then", end),
    ] });

    expect(graph.source.match(/\bcase \d+:/g)).toHaveLength(6);
    const { calls, exports } = recorder({ choice: ["choices.b"] });
    await library(graph, exports).run("intro-guid");
    expect(calls).toEqual(["choice:", "say:Right", "say:Joined", "end:"]);
  });

  it("evaluates a pure node once in each step that reads it", async () => {
    const start = node("start");
    const pick = node("pick", {}, { index: 4 });
    const first = node("say");
    const second = node("say");
    const graph = compile({ nodes: [start, pick, first, second], edges: [
      wire(start, "then", first), wire(first, "then", second),
      wire(pick, "line", first, "line"), wire(pick, "line", second, "line"),
    ] });
    const picks: unknown[] = [];
    const lines: unknown[] = [];
    await library(graph, {
      pickLine: ({ inputs }: ExtensionGraphNodeCall) => { picks.push(inputs.index); return `line ${picks.length}`; },
      say: ({ inputs }: ExtensionGraphNodeCall) => { lines.push(inputs.line); },
    }).run("intro-guid");

    expect(picks).toEqual([4, 4]);
    expect(lines).toEqual(["line 1", "line 2"]);
  });

  it("passes an exec node's data outputs to later steps and a pure node's outputs by id", async () => {
    const start = node("start");
    const choice = node("choice", { choices: [{ id: "a", text: "A" }] });
    const split = node("split");
    const first = node("say");
    const second = node("say");
    const graph = compile({ nodes: [start, choice, split, first, second], edges: [
      wire(start, "then", choice), wire(choice, "choices.a", first), wire(first, "then", second),
      wire(choice, "picked", first, "count"), wire(choice, "picked", split, "value"), wire(split, "rest", second, "count"),
    ] });
    const said: unknown[] = [];
    await library(graph, {
      choice: () => ({ exec: "choices.a", outputs: { picked: 7 } }),
      split: ({ inputs }: ExtensionGraphNodeCall) => ({ half: Math.floor(Number(inputs.value) / 2), rest: Number(inputs.value) % 2 }),
      say: ({ inputs }: ExtensionGraphNodeCall) => { said.push(inputs.count); },
    }).run("intro-guid");

    // 7 straight from Choice in the next step, then 7 % 2 through Split's second output.
    expect(said).toEqual([7, 1]);
  });

  it("rejects naming the node and its outputs when a node returns an exec output it does not have", async () => {
    const start = node("start");
    const branch = node("branch");
    const graph = compile({ nodes: [start, branch], edges: [wire(start, "then", branch)] });

    await expect(library(graph, { branch: () => "maybe" }).run("intro-guid")).rejects.toThrow(
      'Extension library dialogue: node Branch in Intro chose the exec output "maybe", which it does not have; its exec outputs are yes, no.');
    await expect(library(graph, { branch: () => 3 }).run("intro-guid")).rejects.toThrow(
      "Extension library dialogue: node Branch in Intro returned 3; a graph node returns nothing, an exec output id, or an object with exec and outputs.");
  });

  it("collapses reroutes on exec and data wires", async () => {
    const start = node("start");
    const pick = node("pick");
    const say = node("say");
    const execKnot = node("reroute");
    const dataKnot = node("reroute");
    const graph = compile({ nodes: [start, pick, say, execKnot, dataKnot], edges: [
      wire(start, "then", execKnot, "in"), wire(execKnot, "out", say),
      wire(pick, "line", dataKnot, "in"), wire(dataKnot, "out", say, "line"),
    ] });
    const lines: unknown[] = [];
    await library(graph, { pickLine: () => "rerouted", say: ({ inputs }: ExtensionGraphNodeCall) => { lines.push(inputs.line); } }).run("intro-guid");

    expect(lines).toEqual(["rerouted"]);
    expect(graph.source).not.toContain("reroute");
  });

  it("keeps project and manifest text inert: it only ever appears as JSON", async () => {
    const hostile = '"]; globalThis.__graphInjected = 1; //\n*/ ${globalThis.__graphInjected = 2} </script>';
    const graphType: ExtensionGraphTypeContribution = { ...dialogue, nodes: [...dialogue.nodes,
      nodeType({ id: "probe", displayName: hostile, call: "probe",
        inputs: [{ id: hostile, name: "Hostile", type: "string", default: hostile }],
        outputs: [{ id: hostile, name: "Out", type: "string" }] })] };
    const start = node("start", {}, {}, hostile);
    // An own `__proto__` key, as JSON.parse makes from a stored payload.
    const probe = node("probe", JSON.parse('{"__proto__": {"polluted": true}}') as ExtensionGraphNode["fields"], {}, `${hostile}2`);
    const say = node("say", { text: hostile });
    const { graph } = compileExtensionGraph({ nodes: [start, probe, say], edges: [
      wire(start, "then", probe), wire(probe, "then", say), wire(probe, hostile, say, "line"),
    ] }, graphType, { guid: hostile, name: hostile });
    const seen: ExtensionGraphNodeCall[] = [];

    await library(graph!, {
      probe: (call: ExtensionGraphNodeCall) => { seen.push(call); return { outputs: { [hostile]: "echo" } }; },
      say: (call: ExtensionGraphNodeCall) => { seen.push(call); },
    }).run("intro-guid");

    expect((globalThis as Record<string, unknown>).__graphInjected).toBeUndefined();
    expect(seen.map((call) => call.node.id)).toEqual([`${hostile}2`, say.id]);
    expect(seen[0]!.inputs).toEqual({ [hostile]: hostile });
    expect(Object.getPrototypeOf(seen[0]!.fields)).toBe(Object.prototype);
    expect(Object.keys(seen[0]!.fields)).toEqual(["__proto__"]);
    expect(seen[1]!.inputs.line).toBe("echo");
    expect(seen[1]!.fields.text).toBe(hostile);
  });

  it("yields to a macrotask every 10,000 steps so a busy cycle cannot freeze the page", async () => {
    const start = node("start");
    const branch = node("branch");
    const graph = compile({ nodes: [start, branch], edges: [wire(start, "then", branch), wire(branch, "yes", branch)] });
    let timerFired = false;
    setTimeout(() => { timerFired = true; }, 0);
    const firedAt: Record<number, boolean> = {};
    let steps = 0;
    await library(graph, {
      branch: () => {
        steps += 1;
        if (steps === 9_999 || steps === 10_001) firedAt[steps] = timerFired;
        return steps < 10_005 ? "yes" : "no";
      },
    }).run("intro-guid");

    expect(firedAt).toEqual({ 9999: false, 10001: true });
  });

  it("compiles nothing while the graph has an error", () => {
    const result = compileExtensionGraph({ nodes: [node("say")], edges: [] }, dialogue, { guid: "g", name: "Intro" });
    expect(result.graph).toBeNull();
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["graph.no_entry", "graph.unreachable"]);
    // Warnings alone still compile.
    expect(compileExtensionGraph({ nodes: [node("start"), node("say")], edges: [] }, dialogue, { guid: "g", name: "Intro" }).graph).not.toBeNull();
  });
});
