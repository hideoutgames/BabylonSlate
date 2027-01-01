import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { createActor, createDefaultScene, type GraphClassMember, type GraphClassMemberPin, type SerializedGraph } from "@haptic/core";
import { createInProcessRuntime } from "@haptic/runtime";
import {
  beginPlay, callFn, callParent, chain, compileDocs, errors, exec, fnGraph, fnMember, link, node, parentLookup, play, runLogs, say,
  sayIn, validateDoc, wire, type ClassDoc, type KitNode,
} from "../testing/class-model-kit";
import { CALL_PARENT_FUNCTION_NODE_ID } from "@haptic/scripting-nodes";
import { loadCodeTools } from "../lib/code-tools";
import { compileCodeDocumentsWith } from "./code-compiler";
import { savedCodeHeader } from "../testing/saved-code-header";
import { GraphScriptCompileCache } from "./script-compiler";
import { codeParentCatalog } from "../lib/code-header";
import { classGraphFromHeaderPayload, withOpenClassGraphs } from "../lib/logic-graph-document";
import { addParentFunctionCall } from "../lib/parent-function-call";
import { seedFunctionGraph } from "../lib/class-members";
import { estimateGraphNodeSize } from "@haptic/graph-ui";
import { collectOverridableFunctionRows } from "../lib/overridable-functions";
import { scriptPaletteNodes } from "./script-palette";
import { defaultNodeRegistry } from "./graph-validation";

const STRING = { kind: "string" } as const;
const PREFIX: GraphClassMemberPin = { id: "pin-prefix", name: "Prefix", typeId: "string", direction: "in" };
const LABEL: GraphClassMemberPin = { id: "pin-label", name: "Label", typeId: "string", direction: "out" };
const DESCRIBE = fnMember("fn-describe", "Describe", [PREFIX, LABEL], { overridable: true });

/** Call <Function> Parent for the declaration `root`, as the palette places it (pins, name; the compile stamps the rest). */
const callParentFn = (id: string, root: GraphClassMember, pins = root.pins) =>
  node(id, CALL_PARENT_FUNCTION_NODE_ID, { memberId: root.id, functionName: root.name, pins, ...(root.pure ? { pure: true } : {}) });

/** An override of `root` in `classId`, with the parent's name and pins. */
const overrideOf = (id: string, root: GraphClassMember, classId: string) =>
  fnMember(id, root.name, (root.pins ?? []).filter((pin) => pin.typeId !== "exec"), { overrides: { classId, memberId: root.id }, ...(root.pure ? { pure: true } : {}) });

/** Grand: Describe logs "Grand" with its Prefix and returns "grand"; Begin Play calls Describe("p") on Self and logs its Label. */
function grand(): ClassDoc {
  const fn = fnGraph(DESCRIBE);
  const log = say("g-log", "Grand", [["v", STRING]]);
  fn.nodes.push(log);
  fn.edges.push(exec(fn.input, log), exec(log, fn.output), link(fn.input, "Prefix", log, sayIn("v")));
  fn.output.data["default:pin-label"] = "grand";
  const begin = beginPlay("g-begin");
  const call = callFn("g-call", DESCRIBE, "Grand", { "default:pin-prefix": "p" });
  const show = say("g-show", "described", [["v", STRING]]);
  return { name: "Grand", parent: "Actor", graph: {
    nodes: [begin, call, show], edges: [...chain(begin, call, show), link(call, "Label", show, sayIn("v"))],
    members: [DESCRIBE], functionGraphs: { [DESCRIBE.id]: { nodes: fn.nodes, edges: fn.edges } },
  } };
}

/**
 * `name` : `parent` overrides Describe: logs `name` with its Prefix, calls Describe's parent with that Prefix, logs
 * `name.got` with the parent's Label and returns its own name in lower case.
 */
function level(name: string, parent: string, root = DESCRIBE): ClassDoc {
  const member = overrideOf(`${name}-describe`, root, parent);
  const fn = fnGraph(member);
  const log = say(`${name}-log`, name, [["v", STRING]]);
  const up = callParentFn(`${name}-up`, root);
  const got = say(`${name}-got`, `${name}.got`, [["v", STRING]]);
  fn.nodes.push(log, up, got);
  fn.edges.push(
    ...chain(fn.input, log, up, got, fn.output),
    link(fn.input, "Prefix", log, sayIn("v")), link(fn.input, "Prefix", up, "Prefix"), link(up, "Label", got, sayIn("v")),
  );
  fn.output.data["default:pin-label"] = name.toLowerCase();
  return { name, parent, graph: { nodes: [], edges: [], members: [member], functionGraphs: { [member.id]: { nodes: fn.nodes, edges: fn.edges } } } };
}

describe("Call Parent Function", () => {
  it("three levels: each override's parent call runs the next implementation up, with its inputs, and returns its outputs", async () => {
    const docs = [grand(), level("Base", "Grand"), level("Child", "Base")];
    for (const doc of docs) expect(errors(validateDoc(doc, docs)), doc.name).toEqual([]);
    expect(await runLogs(docs, ["Child"])).toEqual([
      'Child=["p"]', 'Base=["p"]', 'Grand=["p"]', 'Base.got=["grand"]', 'Child.got=["base"]', 'described=["child"]',
    ]);
    // A Base instance's call starts one level lower: the parent is the graph's owner's, never the object's.
    expect(await runLogs(docs, ["Base"])).toEqual(['Base=["p"]', 'Grand=["p"]', 'Base.got=["grand"]', 'described=["base"]']);
  });

  it("a Class in between that does not override is skipped to the next implementation above", async () => {
    // Middle has a function of its own (so it compiles to a script of its own) and no Describe.
    const other = fnMember("m-other", "Other");
    const otherGraph = fnGraph(other, [], [], true);
    const middle: ClassDoc = { name: "Middle", parent: "Grand", graph: { nodes: [], edges: [], members: [other], functionGraphs: { [other.id]: { nodes: otherGraph.nodes, edges: otherGraph.edges } } } };
    const docs = [grand(), middle, level("Child", "Middle")];
    expect(errors(validateDoc(docs[2]!, docs))).toEqual([]);
    expect(await runLogs(docs, ["Child"])).toEqual(['Child=["p"]', 'Grand=["p"]', 'Child.got=["grand"]', 'described=["child"]']);
  });

  it("with no implementation above (a root whose body never reaches Output) returns each output's default", async () => {
    const g = grand();
    // The root's body ends at its log: Describe returns no Label.
    g.graph.functionGraphs![DESCRIBE.id]!.edges = g.graph.functionGraphs![DESCRIBE.id]!.edges.filter((edge) => edge.target !== `${DESCRIBE.id}-out`);
    const docs = [g, level("Child", "Grand")];
    expect(await runLogs(docs, ["Child"])).toEqual(['Child=["p"]', 'Grand=["p"]', 'Child.got=[""]', 'described=["child"]']);
  });

  it("is Pure when the function is: no exec pins, run where its outputs are read", async () => {
    const pure = fnMember("fn-name", "Name", [LABEL], { overridable: true, pure: true });
    const root = fnGraph(pure, [], [], true);
    root.output.data["default:pin-label"] = "grand";
    const begin = beginPlay("g-begin");
    const call = callFn("g-call", pure, "Grand", { pure: true });
    const show = say("g-show", "named", [["v", STRING]]);
    const g: ClassDoc = { name: "Grand", parent: "Actor", graph: {
      nodes: [begin, call, show], edges: [...chain(begin, show), link(call, "Label", show, sayIn("v"))],
      members: [pure], functionGraphs: { [pure.id]: { nodes: root.nodes, edges: root.edges } },
    } };
    const member = overrideOf("c-name", pure, "Grand");
    const fn = fnGraph(member, [], [], true);
    const up = callParentFn("c-up", pure);
    const join = node("c-join", "string.concat", { "default:b": "+child" });
    fn.nodes.push(up, join);
    fn.edges.push(link(up, "Label", join, "a"), wire(join.id, "out", fn.output.id, "pin-label"));
    const child: ClassDoc = { name: "Child", parent: "Grand", graph: { nodes: [], edges: [], members: [member], functionGraphs: { [member.id]: { nodes: fn.nodes, edges: fn.edges } } } };
    const docs = [g, child];
    expect(errors(validateDoc(child, docs))).toEqual([]);
    expect(defaultNodeRegistry().get(CALL_PARENT_FUNCTION_NODE_ID)!.pins(up.data).filter((pin) => pin.kind === "exec")).toEqual([]);
    expect(await runLogs(docs, ["Child"])).toEqual(['named=["grand+child"]']);
  });

  it("is latent when the parent's implementation is: Then runs when the parent's body finishes", async () => {
    const g = grand();
    const slice = g.graph.functionGraphs![DESCRIBE.id]!;
    const delay = node("g-delay", "timers.delay", { "default:duration": 0.05 });
    // Grand's Describe waits before it logs.
    slice.edges = slice.edges.filter((edge) => !(edge.source === `${DESCRIBE.id}-in` && edge.target === "g-log" && edge.sourceHandle === "exec"));
    slice.nodes.push(delay);
    slice.edges.push(exec(slice.nodes.find((entry) => entry.id === `${DESCRIBE.id}-in`) as KitNode, delay), exec(delay, slice.nodes.find((entry) => entry.id === "g-log") as KitNode));
    const docs = [g, level("Child", "Grand")];
    const scripts = compileDocs(docs);
    expect(scripts.find((entry) => entry.classId === "Child")!.source).toContain('yield ctx.invokeParentFunction("Grand", "Describe"');
    const session = await play(scripts, [createActor("a0", "a0", { classId: "Child" })]);
    try {
      expect(session.logs()).toEqual(['Child=["p"]']);
      await session.tick(10);
      expect(session.logs()).toEqual(['Child=["p"]', 'Grand=["p"]', 'Child.got=["grand"]', 'described=["child"]']);
    } finally {
      session.stop();
    }
  });

  it("waits for the parent's Delay in Play after Compile on Save compiled the child without its parent", () => {
    const base = grand();
    const slice = base.graph.functionGraphs![DESCRIBE.id]!;
    slice.nodes.push(node("g-delay", "timers.delay", { "default:duration": 0.05 }));
    slice.edges.push(exec(slice.nodes.find((entry) => entry.id === "g-log")!, slice.nodes.find((entry) => entry.id === "g-delay")!));
    const child = level("Child", "Grand");
    const cache = new GraphScriptCompileCache();
    const spawnClassGraphs = { Grand: base.graph, Child: child.graph };
    compileDocs([child], { cache, spawnClassGraphs });
    const played = compileDocs([base, child], { cache, spawnClassGraphs });
    expect(played.find((entry) => entry.classId === "Child")!.source).toContain('(yield ctx.invokeParentFunction("Grand", "Describe"');
  });

  it("passes by-reference inputs through: the parent writes the caller's variable", async () => {
    const count: GraphClassMemberPin = { id: "pin-count", name: "Count", typeId: "int", direction: "in", byReference: true };
    const bump = fnMember("fn-bump", "Bump", [count], { overridable: true });
    const total: GraphClassMember = { id: "var-total", kind: "variable", name: "Total", typeId: "int", defaultValue: 0 };
    const root = fnGraph(bump);
    const seven = node("g-seven", "literal.makeInt", { "default:in": 7 });
    const set = node("g-set", "variables.setByRef");
    root.nodes.push(seven, set);
    root.edges.push(...chain(root.input, set, root.output), wire(root.input.id, "pin-count", set.id, "target"), wire(seven.id, "out", set.id, "value"));
    const g: ClassDoc = { name: "Grand", parent: "Actor", graph: { nodes: [], edges: [], members: [total, bump], functionGraphs: { [bump.id]: { nodes: root.nodes, edges: root.edges } } } };
    const member = overrideOf("c-bump", bump, "Grand");
    const fn = fnGraph(member);
    const up = callParentFn("c-up", bump);
    fn.nodes.push(up);
    fn.edges.push(...chain(fn.input, up, fn.output), link(fn.input, "Count", up, "Count"));
    const begin = beginPlay("c-begin");
    const getTotal = node("c-get", "variables.get", { variableName: "Total", variableId: total.id, typeId: "int", scope: "member", implicitSelf: true, classId: "Grand" });
    const call = callFn("c-call", bump, "Grand");
    const getAgain = node("c-get2", "variables.get", { variableName: "Total", variableId: total.id, typeId: "int", scope: "member", implicitSelf: true, classId: "Grand" });
    const show = say("c-show", "total", [["v", { kind: "int" }]]);
    const child: ClassDoc = { name: "Child", parent: "Grand", graph: {
      nodes: [begin, getTotal, call, getAgain, show],
      edges: [...chain(begin, call, show), link(getTotal, "Total", call, "Count"), link(getAgain, "Total", show, sayIn("v"))],
      members: [member], functionGraphs: { [member.id]: { nodes: fn.nodes, edges: fn.edges } },
    } };
    const docs = [g, child];
    expect(errors(validateDoc(child, docs))).toEqual([]);
    expect(await runLogs(docs, ["Child"])).toEqual(["total=[7]"]);
  });

  it("from an engine base's overridable function, which has no implementation above, returns the outputs' defaults", async () => {
    const evaluate = { id: "engine:CustomEasingCurve:function:Evaluate", kind: "function", name: "Evaluate", overridable: true, pins: [
      { name: "exec", typeId: "exec", direction: "in" }, { name: "then", typeId: "exec", direction: "out" },
      { name: "Alpha", typeId: "float", direction: "in" }, { name: "Value", typeId: "float", direction: "out" },
    ] } as GraphClassMember;
    /** `name` overrides Evaluate: Value is the parent's Value plus `add`. */
    const curve = (name: string, parent: string, add: number): ClassDoc => {
      const member = overrideOf(`${name}-evaluate`, evaluate, parent);
      const fn = fnGraph(member);
      const up = callParentFn(`${name}-up`, evaluate);
      const sum = node(`${name}-sum`, "math.add", { aType: "float", bType: "float", "default:b": add });
      fn.nodes.push(up, sum);
      fn.edges.push(...chain(fn.input, up, fn.output), link(fn.input, "Alpha", up, "Alpha"), link(up, "Value", sum, "a"), wire(sum.id, "out", fn.output.id, "Value"));
      return { name, parent, graph: { nodes: [], edges: [], members: [member], functionGraphs: { [member.id]: { nodes: fn.nodes, edges: fn.edges } } } };
    };
    const docs = [curve("Lifted", "CustomEasingCurve", 0.25), curve("Higher", "Lifted", 0.5)];
    for (const doc of docs) expect(errors(validateDoc(doc, docs)), doc.name).toEqual([]);
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, dt: 0.1, preferSoftwarePhysics: true, playScene: createDefaultScene(), onCommand: (command) => commands.push(command) });
    try {
      await runtime.loadScripts(compileDocs(docs));
      const baked = commands.flatMap((command) => command.type === "setCustomEasingCurves" ? [command.curves] : [])[0]!;
      // The engine's Linear fallback is not a parent implementation: Lifted's parent call returns Value 0.
      expect([baked.Lifted![0], baked.Lifted![64], baked.Lifted![128]]).toEqual([0.25, 0.25, 0.25]);
      expect([baked.Higher![0], baked.Higher![64], baked.Higher![128]]).toEqual([0.75, 0.75, 0.75]);
    } finally {
      runtime.stop();
    }
  });

  it("is an error outside an override of its function, and when the overridden declaration is gone", () => {
    const g = grand();
    // Placed in Grand's own (not overriding) Describe.
    const stray = callParentFn("g-up", DESCRIBE);
    const slice = g.graph.functionGraphs![DESCRIBE.id]!;
    const output = slice.nodes.find((entry) => entry.id === `${DESCRIBE.id}-out`)!;
    slice.edges = [...slice.edges.filter((edge) => edge.target !== output.id), ...chain(slice.nodes.find((entry) => entry.id === "g-log")!, stray, output)];
    slice.nodes.push(stray);
    const docs = [g, level("Child", "Grand")];
    expect(errors(validateDoc(g, docs))).toEqual([
      "function.call_parent_invalid: Call Describe Parent is outside an override of Describe, so it has no parent version to run. Delete it",
    ]);
    const gone = { ...grand(), graph: { ...grand().graph, members: [], functionGraphs: {} } };
    gone.graph.nodes = gone.graph.nodes.filter((entry) => entry.id === "g-begin");
    gone.graph.edges = [];
    const orphaned = [gone, level("Child", "Grand")];
    expect(errors(validateDoc(orphaned[1]!, orphaned)).filter((line) => !line.startsWith("member.override_missing"))).toEqual([
      "member.missing_function: Grand no longer has the function Describe. Choose another function or delete the node",
    ]);
  });

  it("is offered in Add Node only inside an override, for its function, and new overrides start with it wired", () => {
    const docs = [grand(), level("Child", "Grand")];
    const graphs = Object.fromEntries(docs.map((doc) => [doc.name, doc.graph]));
    const parentOf = parentLookup(docs);
    const offered = (doc: ClassDoc, functionId: string | null) => scriptPaletteNodes(defaultNodeRegistry(), {
      classId: doc.name, graph: doc.graph, activeFunctionId: functionId, otherClassGraphs: graphs, parentOf,
    }).filter((entry) => entry.nodeType === CALL_PARENT_FUNCTION_NODE_ID).map((entry) => entry.title);
    expect(offered(docs[1]!, "Child-describe")).toEqual(["Call Describe Parent"]);
    expect(offered(docs[0]!, DESCRIBE.id)).toEqual([]);
    expect(offered(docs[1]!, null)).toEqual([]);

    // A fresh override: its Input runs straight to its Output until the parent call goes between them.
    const member = overrideOf("n-describe", DESCRIBE, "Grand");
    const fresh = fnGraph(member, [], [], true);
    const added = addParentFunctionCall(
      { nodes: [], edges: [], members: [member], functionGraphs: { [member.id]: { nodes: fresh.nodes, edges: fresh.edges } } },
      member.id, { idFactory: () => "n-up", throughOutput: true },
    )!;
    const slice = added.graph.functionGraphs![member.id]!;
    expect(slice.edges.map((edge) => `${edge.source}.${edge.sourceHandle}>${edge.target}.${edge.targetHandle}`).sort()).toEqual([
      "n-describe-in.exec>n-up.exec",
      "n-describe-in.pin-prefix>n-up.pin-prefix",
      "n-up.pin-label>n-describe-out.pin-label",
      "n-up.then>n-describe-out.then",
    ]);
    expect(addParentFunctionCall(added.graph, member.id)).toBeNull();

    // A new override as Functions + makes it: its Output moves past the call, so no node is drawn over another.
    const seeded = overrideOf("s-describe", DESCRIBE, "Grand");
    const placed = addParentFunctionCall(
      { nodes: [], edges: [], members: [seeded], functionGraphs: { [seeded.id]: seedFunctionGraph(seeded) } },
      seeded.id, { idFactory: () => "s-up", throughOutput: true },
    )!.graph.functionGraphs![seeded.id]!.nodes;
    const boxes = placed.map((entry) => {
      const size = estimateGraphNodeSize(entry.type === CALL_PARENT_FUNCTION_NODE_ID ? DESCRIBE.pins : seeded.pins);
      return { id: entry.id, left: entry.position.x, right: entry.position.x + size.width, top: entry.position.y, bottom: entry.position.y + size.height };
    });
    const overlapping = boxes.flatMap((a, index) => boxes.slice(index + 1)
      .filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).map((b) => `${a.id}/${b.id}`));
    expect(overlapping).toEqual([]);
    expect(boxes.map((box) => box.id)).toEqual(["s-describe-input", "s-describe-output", "s-up"]);
    expect(boxes[2]!.left).toBeGreaterThan(boxes[0]!.right);
    expect(boxes[1]!.left).toBeGreaterThan(boxes[2]!.right);
  });
});

describe("Call Parent Function and Code super", () => {
  const RETURN = "Return Value";
  /** The id of `root`'s output row, as its Output node's pin. */
  const outputPin = (root: GraphClassMember) => {
    const row = root.pins!.find((pin) => pin.direction === "out" && pin.typeId !== "exec")!;
    return row.id ?? row.name;
  };
  const CODE = (name: string, parent: string, body: string) => ({ name, parent, source: `export default class ${name} extends ${parent} {
  ${parent === "Actor" ? "" : "override "}describe(prefix: string): string {
    ${body}
  }
}
` });

  /** Plays a `classId` instance beside the Starter: the Kit lines it logs, then any error the game reported. */
  async function describeOn(scripts: ScriptBundleEntry[], classId: string) {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, dt: 1 / 60, playSceneGuid: "scene",
      playScene: { ...createDefaultScene(), actors: [createActor("a0", "a0", { classId }), createActor("a1", "a1", { classId: "Starter" })] },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts(scripts);
    await runtime.realizePlayWorld();
    runtime.start();
    try {
      runtime.tick();
      for (let turn = 0; turn < 12; turn++) await Promise.resolve();
      return commands.flatMap((command) =>
        command.type === "log" && (command.category === "Kit" || command.severity === "error") ? [command.message]
          : command.type === "diagnostic" ? [command.message] : []);
    } finally {
      runtime.stop();
    }
  }

  it("graph child of a Code parent and Code child of a Code parent agree with the graph-only chain", async () => {
    // Graph only: Grand returns "G", Base and Child append "B" and "C" to their parent's Label.
    const graphLevel = (name: string, parent: string, root: GraphClassMember, rootClass: string): ClassDoc => {
      const member = fnMember(`${name}-describe`, root.name, (root.pins ?? []).filter((pin) => pin.typeId !== "exec"), { overrides: { classId: rootClass, memberId: root.id } });
      const fn = fnGraph(member);
      // Placed as Add Node places it: with the override's rows, which have exec rows although a Code header's have none.
      const up = callParentFn(`${name}-up`, root, member.pins);
      const join = node(`${name}-join`, "string.concat", { "default:b": name[0] });
      fn.nodes.push(up, join);
      fn.edges.push(...chain(fn.input, up, fn.output), link(fn.input, "Prefix", up, "Prefix"), link(up, RETURN, join, "a"),
        wire(join.id, "out", fn.output.id, outputPin(root)));
      return { name, parent, graph: { nodes: [], edges: [], members: [member], functionGraphs: { [member.id]: { nodes: fn.nodes, edges: fn.edges } } } };
    };
    /** Starter finds the `classId` instance it spawns and logs what Describe returns on it. */
    const starter = (classId: string, root: GraphClassMember, rootClass: string): ClassDoc => {
      const begin = beginPlay("s-begin");
      const find = node("s-find", "actor.getOfClass", { "default:classId": classId });
      const call = callFn("s-call", root, rootClass, { implicitSelf: false });
      const show = say("s-show", "described", [["v", STRING]]);
      return { name: "Starter", parent: "Actor", graph: {
        nodes: [begin, find, call, show],
        edges: [...chain(begin, call, show), link(find, "Out", call, "target"), link(call, RETURN, show, sayIn("v"))],
      } };
    };

    // The signature a Code method `describe(prefix: string): string` has.
    const describe = fnMember("fn-describe", "Describe", [PREFIX, { id: "pin-return", name: RETURN, typeId: "string", direction: "out" }], { overridable: true });
    const root = fnGraph(describe, [], [], true);
    root.output.data["default:pin-return"] = "G";
    const g: ClassDoc = { name: "Grand", parent: "Actor", graph: { nodes: [], edges: [], members: [describe], functionGraphs: { [describe.id]: { nodes: root.nodes, edges: root.edges } } } };
    const graphOnly = [g, graphLevel("Base", "Grand", describe, "Grand"), graphLevel("Child", "Base", describe, "Grand"), starter("Child", describe, "Grand")];
    const viaGraph = await describeOn(compileDocs(graphOnly), "Child");

    const tools = await loadCodeTools();
    const codeDocs = [
      CODE("CodeGrand", "Actor", `return "G";`),
      CODE("CodeBase", "CodeGrand", `return super.describe(prefix) + "B";`),
      CODE("CodeChild", "CodeBase", `return super.describe(prefix) + "C";`),
    ];
    const parents = new Map(codeDocs.map((doc) => [doc.name, doc.parent]));
    const compiled = compileCodeDocumentsWith(tools, codeDocs.map((doc) => ({
      path: `assets/${doc.name}.code.hasset`, parentClassId: doc.parent, content: { source: doc.source },
    })), { parentOf: (id) => parents.get(id) ?? null, codeClassIds: new Set(parents.keys()), parentCatalog: codeParentCatalog([]) });
    expect(compiled.diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);
    const header = classGraphFromHeaderPayload((await savedCodeHeader({ source: codeDocs[0]!.source }, "Actor", [], "CodeGrand")).meta as unknown as Record<string, unknown>);
    const codeDescribe = header.members!.find((member) => member.name === "Describe")!;
    expect(codeDescribe.id).toBe("code:describe");

    // Graph Base and Child over the Code Grand.
    const overCode = [graphLevel("Base", "CodeGrand", codeDescribe, "CodeGrand"), graphLevel("Child", "Base", codeDescribe, "CodeGrand"), starter("Child", codeDescribe, "CodeGrand")];
    const viaGraphOverCode = await describeOn([
      ...compiled.bundles.filter((entry) => entry.classId === "CodeGrand"),
      ...compileDocs(overCode, { spawnClassGraphs: { CodeGrand: header } }),
    ], "Child");

    // All Code: super.describe().
    const viaCode = await describeOn([
      ...compiled.bundles,
      ...compileDocs([starter("CodeChild", codeDescribe, "CodeGrand")], { spawnClassGraphs: { CodeGrand: header } }),
    ], "CodeChild");

    expect(viaGraph).toEqual(['described=["GBC"]']);
    expect(viaGraphOverCode).toEqual(viaGraph);
    expect(viaCode).toEqual(viaGraph);
  });
});

describe("graph overrides of a Code class's methods", () => {
  const RETURN = "Return Value";
  /** Base's describe returns "B" + prefix; its Begin Play logs what this.describe("p") returns, then what Peek, another object's Code, gets. */
  const BASE = `export default class Base extends Actor {
  override beginPlay() {
    super.beginPlay();
    this.log("self " + this.describe("p"));
  }
  describe(prefix: string): string {
    return "B" + prefix;
  }
  /** Never replaced.
   * @sealed
   */
  label(): string {
    return "base";
  }
}
`;
  /** Peek's Begin Play calls describe on every Base it finds, as Code on another object. */
  const PEEK = `export default class Peek extends Actor {
  override beginPlay() {
    super.beginPlay();
    for (const other of Engine.Actor.getAllActorsOfClass(Base)) this.log("other " + other.describe("q"));
  }
}
`;

  async function codeClasses(sources: Record<string, string>) {
    const tools = await loadCodeTools();
    const names = Object.keys(sources);
    const compiled = compileCodeDocumentsWith(tools, names.map((name) => ({
      path: `assets/${name}.code.hasset`, parentClassId: "Actor", content: { source: sources[name]! },
    })), { parentOf: () => "Actor", codeClassIds: new Set(names), parentCatalog: codeParentCatalog([]) });
    expect(compiled.diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);
    const header = classGraphFromHeaderPayload((await savedCodeHeader({ source: sources.Base! }, "Actor", [], "Base")).meta as unknown as Record<string, unknown>);
    return { bundles: compiled.bundles, header };
  }

  /** `name` : `parent` overrides `root`: its Call Parent's Return Value with `name`'s first letter appended. */
  function overrideLevel(name: string, parent: string, root: GraphClassMember): ClassDoc {
    const member = fnMember(`${name}-describe`, root.name, (root.pins ?? []).filter((pin) => pin.typeId !== "exec"), { overrides: { classId: "Base", memberId: root.id } });
    const fn = fnGraph(member);
    const up = callParentFn(`${name}-up`, root, member.pins);
    const join = node(`${name}-join`, "string.concat", { "default:b": name[0] });
    const out = root.pins!.find((pin) => pin.direction === "out")!;
    fn.nodes.push(up, join);
    fn.edges.push(...chain(fn.input, up, fn.output), link(fn.input, "Prefix", up, "Prefix"), link(up, RETURN, join, "a"),
      wire(join.id, "out", fn.output.id, out.id ?? out.name));
    return { name, parent, graph: { nodes: [], edges: [], members: [member], functionGraphs: { [member.id]: { nodes: fn.nodes, edges: fn.edges } } } };
  }

  /** Plays one actor of each class in `placed`: the Code log lines, then any error the game reported. */
  async function codeLogs(scripts: ScriptBundleEntry[], placed: string[]) {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, dt: 1 / 60, playSceneGuid: "scene",
      playScene: { ...createDefaultScene(), actors: placed.map((classId, index) => createActor(`a${index}`, `a${index}`, { classId })) },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts(scripts);
    await runtime.realizePlayWorld();
    runtime.start();
    try {
      runtime.tick();
      for (let turn = 0; turn < 12; turn++) await Promise.resolve();
      return commands.flatMap((command) =>
        command.type === "log" && (command.category === "Code" || command.severity === "error") ? [command.message]
          : command.type === "diagnostic" ? [command.message] : []);
    } finally {
      runtime.stop();
    }
  }

  it("Call Parent Event hands a Code class's tick the Delta Seconds connected to it, in place of the frame's", async () => {
    const { bundles, header } = await codeClasses({ Base: `export default class Base extends Actor {
  override tick(deltaSeconds: number) {
    super.tick(deltaSeconds);
    this.log("ticked " + deltaSeconds);
  }
}
` });
    const tick = node("tick", "flow.event.tick"), up = callParent("up", "flow.event.tick"), half = node("half", "math.mul", { "default:b": 30 });
    const child: ClassDoc = { name: "Child", parent: "Base", graph: {
      nodes: [tick, up, half], edges: [...chain(tick, up), link(tick, "deltaSeconds", half, "a"), link(half, "Out", up, "deltaSeconds")],
    } };
    expect(await codeLogs([...bundles, ...compileDocs([child], { spawnClassGraphs: { Base: header } })], ["Child"])).toEqual(["ticked 0.5"]);
  });

  it("Code's this.method() and another object's Code run the graph override, whose Call Parent chain ends in the Code method", async () => {
    const { bundles, header } = await codeClasses({ Base: BASE, Peek: PEEK });
    const describeMember = header.members!.find((member) => member.name === "Describe")!;
    const graphs = compileDocs([overrideLevel("Child", "Base", describeMember), overrideLevel("Grand", "Child", describeMember)], { spawnClassGraphs: { Base: header } });
    const scripts = [...bundles, ...graphs];
    // Base alone runs its own; Child's override appends C; Grand's appends G after Child's, each calling up.
    expect(await codeLogs(scripts, ["Base"])).toEqual(["self Bp"]);
    expect(await codeLogs(scripts, ["Child"])).toEqual(["self BpC"]);
    expect(await codeLogs(scripts, ["Grand"])).toEqual(["self BpCG"]);
    expect(await codeLogs(scripts, ["Grand", "Peek"])).toEqual(["self BpCG", "other BqCG"]);
  });

  it("lists every public method in the override menu but a sealed or private one, and reports an override of a sealed one", async () => {
    const source = `export default class Base extends Actor {
  describe(prefix: string): string { return prefix; }
  protected shown(): void {}
  /** @sealed */
  label(): string { return "base"; }
  private hidden(): void {}
  _secret(): void {}
  static make(): void {}
  get size(): number { return 1; }
  async load(): Promise<number> { return 1; }
}
`;
    const header = classGraphFromHeaderPayload((await savedCodeHeader({ source }, "Actor", [], "Base")).meta as unknown as Record<string, unknown>);
    const rows = collectOverridableFunctionRows({ classId: "Child", parentOf: (id) => id === "Child" ? "Base" : id === "Base" ? "Actor" : null, parentGraphs: { Base: header } });
    expect(rows.map((row) => row.name)).toEqual(["Describe", "Shown", "Load"]);

    /** Child's override of Base's `name`, which only returns its defaults. */
    const overrideProblems = (name: string) => {
      const root = header.members!.find((member) => member.name === name)!;
      const member = fnMember(`child-${name}`, root.name, (root.pins ?? []).filter((pin) => pin.typeId !== "exec"), { overrides: { classId: "Base", memberId: root.id } });
      const fn = fnGraph(member, [], [], true);
      const child: ClassDoc = { name: "Child", parent: "Base", graph: { nodes: [], edges: [], members: [member], functionGraphs: { [member.id]: { nodes: fn.nodes, edges: fn.edges } } } };
      return errors(validateDoc(child, [{ name: "Base", parent: "Actor", graph: header }, child])).filter((line) => line.startsWith("member.override"));
    };
    expect(overrideProblems("Describe")).toEqual([]);
    expect(overrideProblems("Label")).toEqual([
      "member.override_sealed: Base's Label is sealed (@sealed in its code), so it cannot be overridden. Make Label a plain function or delete it, or remove @sealed from Label",
    ]);
    expect(overrideProblems("Hidden")).toEqual([
      "member.override_missing: Base no longer has an overridable function Hidden. Make Hidden a plain function or delete it",
    ]);
  });

  it("reports an override as sealed from an open Code tab's unsaved text, over the saved header", async () => {
    await loadCodeTools();
    const saved = `export default class Base extends Actor {
  describe(prefix: string): string { return prefix; }
}
`;
    const header = classGraphFromHeaderPayload((await savedCodeHeader({ source: saved }, "Actor", [], "Base")).meta as unknown as Record<string, unknown>);
    const root = header.members!.find((member) => member.name === "Describe")!;
    const member = fnMember("child-describe", root.name, (root.pins ?? []).filter((pin) => pin.typeId !== "exec"), { overrides: { classId: "Base", memberId: root.id } });
    const fn = fnGraph(member, [], [], true);
    const child: ClassDoc = { name: "Child", parent: "Base", graph: { nodes: [], edges: [], members: [member], functionGraphs: { [member.id]: { nodes: fn.nodes, edges: fn.edges } } } };
    const base = { path: "assets/Base.code.hasset", header: { type: "Code", name: "Base", parentClass: "Actor", guid: "base", payload: { codeClassName: "Base" } } };
    // The tab's text seals describe; nothing is saved, so the header still lists it as overridable.
    const open = withOpenClassGraphs({ Base: header }, [{ ref: { kind: "code", path: base.path }, content: { source: saved.replace("  describe(", "  /** @sealed */\n  describe(") } }],
      (path) => path.split("/").pop()!.split(".")[0]!, [base]);
    const problems = (graphs: Record<string, SerializedGraph>) => errors(validateDoc(child, [{ name: "Base", parent: "Actor", graph: graphs.Base! }, child],
      { otherClassGraphs: { ...graphs, Child: child.graph } })).filter((line) => line.startsWith("member.override"));
    expect(problems({ Base: header })).toEqual([]);
    expect(problems(open)).toEqual([
      "member.override_sealed: Base's Describe is sealed (@sealed in its code), so it cannot be overridden. Make Describe a plain function or delete it, or remove @sealed from Describe",
    ]);
  });

  it("warns at each waiting node of an override of a Code method that is not async, and not for an async one", async () => {
    const source = `export default class Base extends Actor {
  describe(prefix: string): string { return prefix; }
  async load(): Promise<number> { return 1; }
}
`;
    const header = classGraphFromHeaderPayload((await savedCodeHeader({ source }, "Actor", [], "Base")).meta as unknown as Record<string, unknown>);
    /** Child's override of `name` with a Delay between its Input and Output: the warnings it gets. */
    const warnings = (name: string) => {
      const root = header.members!.find((member) => member.name === name)!;
      const member = fnMember(`child-${name}`, root.name, (root.pins ?? []).filter((pin) => pin.typeId !== "exec"), { overrides: { classId: "Base", memberId: root.id } });
      const fn = fnGraph(member);
      const wait = node("child-wait", "timers.delay", { "default:duration": 0.5 });
      fn.nodes.push(wait);
      fn.edges.push(...chain(fn.input, wait, fn.output));
      const child: ClassDoc = { name: "Child", parent: "Base", graph: { nodes: [], edges: [], members: [member], functionGraphs: { [member.id]: { nodes: fn.nodes, edges: fn.edges } } } };
      return validateDoc(child, [{ name: "Base", parent: "Actor", graph: header }, child])
        .filter((entry) => entry.code === "member.override_latent")
        .map((entry) => [entry.severity, entry.nodeId, entry.message]);
    };
    expect(warnings("Describe")).toEqual([[
      "warning", "child-wait",
      "Describe overrides Base's describe, which is not async, but this node waits, so Code calling describe gets a Promise instead of its result. Make describe async in Base's code, or remove the wait",
    ]]);
    expect(warnings("Load")).toEqual([]);
  });
});
