/**
 * Script Interfaces in Code: `implements <Interface>` with methods named after the interface's functions, compiled with
 * the real Code compiler and run headlessly beside a graph Class implementing the same interface; graphs' Call
 * Interface reaches both alike, and Code calls an interface on any object through `Engine.Interfaces`.
 */
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { createDefaultScene, type GraphClassMemberPin, type SerializedGraph } from "@haptic/core";
import { createInProcessRuntime, type RuntimeDriver } from "@haptic/runtime";
import { assetHeaderDependencyMetadata } from "./asset-header-dependencies";
import { loadCodeTools } from "./code-tools";
import { scriptContextMemberNames } from "./code-completions";
import { codeIdeEngineApiNow } from "./code-ide-engine-api";
import { codeIdeTypesInput, hapticDts, ideTsconfig } from "./code-ide-types";
import { codeGraphCompileClasses, compileCodeDocumentsWith } from "../services/code-compiler";
import { savedCodeHeader } from "../testing/saved-code-header";
import { codeParentCatalog } from "./code-header";
import { codeInterfaceValueSource } from "./code-interfaces";
import { headerCodeMethods } from "./code-parent-members";
import { compileGraphDocument, compileGraphDocuments } from "../services/script-compiler";
import { docsCodeBlock } from "../testing/code-docs-examples";

const GUID = "iface-interactable";
const BY: GraphClassMemberPin = { name: "By", typeId: "string", direction: "in" };
const WEIGHT: GraphClassMemberPin = { name: "Weight", typeId: "float", direction: "out" };
const PREFIX: GraphClassMemberPin = { name: "Prefix", typeId: "string", direction: "in" };
const TEXT: GraphClassMemberPin = { name: "Text", typeId: "string", direction: "out" };
const COUNT: GraphClassMemberPin = { name: "Count", typeId: "int", direction: "out" };

/** The Script Interface Interactable: no output, one output, several outputs, and one a graph implements latently. */
const INTERACTABLE = {
  guid: GUID,
  name: "Interactable",
  methods: [
    { id: "Interact", name: "Interact", pins: [BY] },
    { name: "Get Weight", pins: [WEIGHT] },
    { name: "Describe", pins: [PREFIX, TEXT, COUNT] },
    { name: "Slow Weight", pins: [WEIGHT] },
  ],
};
const INTERFACE_ASSET = { path: "assets/Interactable.scriptinterface.hasset", header: { type: "ScriptInterface", name: "Interactable", guid: GUID, payload: INTERACTABLE } };

type CodeDoc = { name: string; parent: string; source: string };

/** Compiles Code documents as Play does, with the project's graph Classes and Script Interfaces known. */
async function compileCode(docs: readonly CodeDoc[], graphClasses: readonly string[] = [], interfaces = [INTERFACE_ASSET]) {
  const tools = await loadCodeTools();
  const parents = new Map(docs.map((doc) => [doc.name, doc.parent]));
  const catalog = codeParentCatalog([
    ...docs.map((doc) => ({ path: `assets/${doc.name}.code.hasset`, header: { type: "Code", name: doc.name, parentClass: doc.parent, payload: { codeClassName: doc.name } } })),
    ...graphClasses.map((classId) => ({ path: `assets/${classId}.class.hasset`, header: { type: "Class", name: classId, parentClass: "Actor" } })),
    ...interfaces,
  ]);
  return compileCodeDocumentsWith(tools, docs.map((doc) => ({ path: `assets/${doc.name}.code.hasset`, parentClassId: doc.parent, content: { source: doc.source } })), {
    parentOf: (id) => parents.get(id) ?? (graphClasses.includes(id) ? "Actor" : null),
    codeClassIds: new Set(parents.keys()),
    parentCatalog: catalog,
  });
}

const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
  ({ id: `${source}.${sourceHandle}-${target}.${targetHandle}`, source, sourceHandle, target, targetHandle });
const EXEC: GraphClassMemberPin[] = [{ name: "exec", typeId: "exec", direction: "in" }, { name: "then", typeId: "exec", direction: "out" }];
const implementing = (methodId: string) => ({ implementsInterface: { assetGuid: GUID, methodId } });

/**
 * The graph Class GraphCrate implementing Interactable: Interact logs By; Get Weight returns 7; Describe returns Prefix
 * and 2; Slow Weight waits, then returns 5.
 */
const GRAPH_CRATE: SerializedGraph = {
  nodes: [],
  edges: [],
  members: [
    { id: "i-interactable", kind: "interface", name: "Interactable", assetGuid: GUID },
    { id: "fn-interact", kind: "function", name: "Interact", pins: [...EXEC, BY], ...implementing("Interact") },
    { id: "fn-weight", kind: "function", name: "Get Weight", pins: [...EXEC, WEIGHT], ...implementing("Get Weight") },
    { id: "fn-describe", kind: "function", name: "Describe", pins: [...EXEC, PREFIX, TEXT, COUNT], ...implementing("Describe") },
    { id: "fn-slow", kind: "function", name: "Slow Weight", pins: [...EXEC, WEIGHT], ...implementing("Slow Weight") },
  ],
  functionGraphs: {
    "fn-interact": {
      nodes: [
        node("in", "flow.function.input", { __protected: true, pins: [...EXEC, BY] }),
        node("log", "debug.log", { category: "Code" }),
        node("out", "flow.function.output", { __protected: true, pins: [...EXEC, BY] }),
      ],
      edges: [edge("in", "exec", "log", "execIn"), edge("in", "By", "log", "message"), edge("log", "execOut", "out", "then")],
    },
    "fn-weight": {
      nodes: [
        node("in", "flow.function.input", { __protected: true, pins: [...EXEC, WEIGHT] }),
        node("out", "flow.function.output", { __protected: true, pins: [...EXEC, WEIGHT], "default:Weight": 7 }),
      ],
      edges: [edge("in", "exec", "out", "then")],
    },
    "fn-describe": {
      nodes: [
        node("in", "flow.function.input", { __protected: true, pins: [...EXEC, PREFIX, TEXT, COUNT] }),
        node("out", "flow.function.output", { __protected: true, pins: [...EXEC, PREFIX, TEXT, COUNT], "default:Count": 2 }),
      ],
      edges: [edge("in", "exec", "out", "then"), edge("in", "Prefix", "out", "Text")],
    },
    "fn-slow": {
      nodes: [
        node("in", "flow.function.input", { __protected: true, pins: [...EXEC, WEIGHT] }),
        node("delay", "timers.delay", { duration: 0.01 }),
        node("out", "flow.function.output", { __protected: true, pins: [...EXEC, WEIGHT], "default:Weight": 5 }),
      ],
      edges: [edge("in", "exec", "delay", "execIn"), edge("delay", "execOut", "out", "then")],
    },
  },
};

/** The Code twin of GraphCrate. */
const CODE_CRATE: CodeDoc = { name: "CodeCrate", parent: "Actor", source: `export default class CodeCrate extends Actor implements Interactable {
  interact(by: string): void {
    this.log(by);
  }
  getWeight(): number {
    return 7;
  }
  describe(prefix: string) {
    return { text: prefix, count: 2 };
  }
  async slowWeight(): Promise<number> {
    await Engine.Timers.delay(0.01);
    return 5;
  }
}
` };

/**
 * A graph Class whose Begin Play calls each Interactable function on its Target through Call Interface and logs the
 * outputs: Interact("hello"), Get Weight, Describe("p") (Text, then Count), Slow Weight.
 */
function graphCaller(): SerializedGraph {
  const call = (id: string, method: string, pins: GraphClassMemberPin[], defaults: Record<string, unknown> = {}) =>
    node(id, "interface.call", { title: `Call Interface ${method}`, interfaceGuid: GUID, method, implicitSelf: false, pins, ...defaults });
  const target = (id: string) => node(id, "variables.get", { variableName: "Target", typeId: "object", implicitSelf: true });
  const log = (id: string) => node(id, "debug.log", { category: "Code" });
  return {
    nodes: [
      node("begin", "flow.event.beginPlay"),
      target("t1"), target("t2"), target("t3"), target("t4"),
      call("interact", "Interact", [BY], { "default:By": "hello" }),
      call("weight", "Get Weight", [WEIGHT]), log("log-weight"),
      call("describe", "Describe", [PREFIX, TEXT, COUNT], { "default:Prefix": "p" }), log("log-text"), log("log-count"),
      call("slow", "Slow Weight", [WEIGHT]), log("log-slow"),
    ],
    edges: [
      edge("begin", "execOut", "interact", "execIn"), edge("t1", "value", "interact", "target"),
      edge("interact", "execOut", "weight", "execIn"), edge("t2", "value", "weight", "target"),
      edge("weight", "execOut", "log-weight", "execIn"), edge("weight", "Weight", "log-weight", "message"),
      edge("log-weight", "execOut", "describe", "execIn"), edge("t3", "value", "describe", "target"),
      edge("describe", "execOut", "log-text", "execIn"), edge("describe", "Text", "log-text", "message"),
      edge("log-text", "execOut", "log-count", "execIn"), edge("describe", "Count", "log-count", "message"),
      edge("log-count", "execOut", "slow", "execIn"), edge("t4", "value", "slow", "target"),
      edge("slow", "execOut", "log-slow", "execIn"), edge("slow", "Weight", "log-slow", "message"),
    ],
    members: [{ id: "v-target", kind: "variable", name: "Target", typeId: "object" }],
  };
}

/** The Code twin of the graph caller, through `Engine.Interfaces.call`, then whether the target implements it. */
const CODE_CALLER: CodeDoc = { name: "CodeCaller", parent: "Actor", source: `export default class CodeCaller extends Actor {
  target: any = null;
  override async beginPlay() {
    Engine.Interfaces.call(this.target, Interactable, "interact", "hello");
    this.log(Engine.Interfaces.call(this.target, Interactable, "getWeight"));
    const described = Engine.Interfaces.call(this.target, Interactable, "describe", "p");
    this.log(described.text);
    this.log(described.count);
    this.log(await Engine.Interfaces.call(this.target, Interactable, "slowWeight"));
    this.log("implements", Engine.Interfaces.implements(this.target, Interactable));
  }
}
` };

interface Session {
  runtime: RuntimeDriver;
  logs: () => string[];
  errors: () => string[];
}

async function session(scripts: ScriptBundleEntry[]): Promise<Session> {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (c) => commands.push(c), playSceneGuid: "interfaces", playScene: createDefaultScene() });
  await runtime.loadScripts(scripts.map((bundle) => bundle.assetGuid.startsWith("assets/") ? { ...bundle, assetGuid: `${bundle.classId}-guid` } : bundle));
  await runtime.realizePlayWorld();
  runtime.start();
  return {
    runtime,
    logs: () => commands.flatMap((c) => c.type === "log" && c.category === "Code" ? [c.message] : []),
    errors: () => commands.flatMap((c) => c.type === "diagnostic" ? [c.message] : []),
  };
}

const settle = async () => { for (let turn = 0; turn < 4; turn++) await new Promise((resolve) => setTimeout(resolve, 0)); };
async function ticks(runtime: RuntimeDriver, count: number) {
  for (let index = 0; index < count; index++) { runtime.tick(); await settle(); }
}

const graphCrate = () => compileGraphDocument(GRAPH_CRATE, { path: "assets/GraphCrate.class.hasset", parentClassId: "Actor" })!;
/** A graph Class with an empty Begin Play (a graph with no event compiles to nothing). */
const emptyGraph = (): SerializedGraph => ({ nodes: [node("begin", "flow.event.beginPlay")], edges: [], members: [] });
/** A graph Class that implements nothing. */
const plain = () => compileGraphDocument(emptyGraph(), { path: "assets/Plain.class.hasset", parentClassId: "Actor" })!;
/** The graph caller compiled with the Classes it can meet, as a project's is: which methods wait depends on them. */
const graphCallerScript = (code: readonly ScriptBundleEntry[]) => compileGraphDocuments([
  { path: "assets/GraphCrate.class.hasset", content: GRAPH_CRATE, parentClassId: "Actor" }, { path: "assets/GraphCaller.class.hasset", content: graphCaller(), parentClassId: "Actor" },
], { codeClasses: codeGraphCompileClasses(code) }).find((script) => script.classId === "GraphCaller")!;

/** Spawns `target` (a class id, or none) and `caller` with it as Target; the logs of the frames that follow. */
async function observe(sessionOf: Session, caller: string, target: string | null): Promise<string[]> {
  const before = sessionOf.logs().length;
  const object = target ? sessionOf.runtime.spawnScriptedActor({ classId: target }) : null;
  sessionOf.runtime.spawnScriptedActor({ classId: caller, variables: { $Target: object } });
  await ticks(sessionOf.runtime, 4);
  return sessionOf.logs().slice(before);
}

describe("a Code class implementing a Script Interface", () => {
  it("answers a graph's Call Interface exactly as a graph Class implementing the same interface does", async () => {
    const { bundles, diagnostics } = await compileCode([CODE_CRATE]);
    expect(diagnostics.filter((d) => d.severity === "error").map((d) => d.message)).toEqual([]);
    const s = await session([graphCrate(), graphCallerScript(bundles), plain(), ...bundles]);
    try {
      // The caller waits for the implementation that waits.
      const expected = ["hello", "7", "p", "2", "5"];
      expect(await observe(s, "GraphCaller", "GraphCrate")).toEqual(expected);
      expect(await observe(s, "GraphCaller", "CodeCrate")).toEqual(expected);
      // A target that does not implement it runs nothing and reads the outputs' defaults.
      expect(await observe(s, "GraphCaller", "Plain")).toEqual(["0", "", "0", "0"]);
      expect(s.errors()).toEqual([]);
    } finally {
      s.runtime.stop();
    }
  });

  it("is an object the engine knows implements it, as a graph Class's", async () => {
    const { bundles } = await compileCode([CODE_CRATE]);
    const s = await session([graphCrate(), plain(), ...bundles]);
    try {
      const of = (classId: string) => s.runtime.spawnScriptedActor({ classId })!.implementedInterfaces.includes(GUID);
      expect([of("GraphCrate"), of("CodeCrate"), of("Plain")]).toEqual([true, true, false]);
    } finally {
      s.runtime.stop();
    }
  });

  it("passes its implementation to a graph child, and a Code child's override runs instead", async () => {
    const { bundles, diagnostics } = await compileCode([CODE_CRATE, { name: "HeavyCrate", parent: "CodeCrate", source: `export default class HeavyCrate extends CodeCrate {
  override getWeight(): number {
    return 9;
  }
}
` }]);
    expect(diagnostics.filter((d) => d.severity === "error").map((d) => d.message)).toEqual([]);
    const graphChild = compileGraphDocument(emptyGraph(), { path: "assets/GraphChildCrate.class.hasset", parentClassId: "CodeCrate" })!;
    const s = await session([graphChild, graphCallerScript(bundles), ...bundles]);
    try {
      expect(await observe(s, "GraphCaller", "GraphChildCrate")).toEqual(["hello", "7", "p", "2", "5"]);
      expect(await observe(s, "GraphCaller", "HeavyCrate")).toEqual(["hello", "9", "p", "2", "5"]);
      expect(s.errors()).toEqual([]);
    } finally {
      s.runtime.stop();
    }
  });

  it("carries the same implementedInterfaces and interfaceImplementations as its graph twin", async () => {
    const { bundles } = await compileCode([CODE_CRATE]);
    const graph = graphCrate();
    expect(bundles[0]!.implementedInterfaces).toEqual([GUID]);
    expect(bundles[0]!.implementedInterfaces).toEqual(graph.implementedInterfaces);
    expect(bundles[0]!.interfaceImplementations).toEqual([
      { interfaceGuid: GUID, method: "Interact", exportName: "Interact" },
      { interfaceGuid: GUID, method: "Get Weight", exportName: "Get_Weight" },
      { interfaceGuid: GUID, method: "Describe", exportName: "Describe" },
      { interfaceGuid: GUID, method: "Slow Weight", exportName: "Slow_Weight" },
    ]);
    expect(bundles[0]!.interfaceImplementations).toEqual(graph.interfaceImplementations);
  });

  it("lists the interface in its saved header and its implementing functions with the interface's pins, and depends on it", async () => {
    const assets = [INTERFACE_ASSET];
    const saved = await savedCodeHeader({ source: CODE_CRATE.source }, "Actor", assets, "CodeCrate");
    expect(saved.meta.interfaces.map(({ name, assetGuid }) => ({ name, assetGuid }))).toEqual([{ name: "Interactable", assetGuid: GUID }]);
    expect(saved.meta.functions.map((fn) => [fn.name, fn.implementsInterface?.methodId, fn.pins.map((pin) => pin.name)])).toEqual([
      ["Interact", "Interact", ["By"]],
      ["Get Weight", "Get Weight", ["Weight"]],
      ["Describe", "Describe", ["Prefix", "Text", "Count"]],
      ["Slow Weight", "Slow Weight", ["Weight"]],
    ]);
    const dependencies = assetHeaderDependencyMetadata("Code", { source: CODE_CRATE.source }, assets, "Actor").dependencies;
    expect(dependencies).toContain(GUID);
  });

  it("knows an async implementation from the saved header by its method, whatever the interface calls its function", async () => {
    const named = { ...INTERFACE_ASSET, header: { ...INTERFACE_ASSET.header, payload: { ...INTERACTABLE, methods: [{ id: "open", name: "Open the door", pins: [] }] } } };
    const { meta } = await savedCodeHeader({ source: `export default class Gate extends Actor implements Interactable {
  async openTheDoor(): Promise<void> {}
  shut() {}
}
` }, "Actor", [named], "Gate");
    expect(meta.functions.map((fn) => [fn.id, fn.name])).toEqual([["code:openTheDoor", "Open the door"], ["code:shut", "Shut"]]);
    const asset = { path: "assets/Gate.code.hasset", header: { type: "Code", name: "Gate", parentClass: "Actor", payload: meta as unknown as Record<string, unknown> } };
    expect(headerCodeMethods(asset).map((method) => [method.name, method.isAsync === true])).toEqual([["openTheDoor", true], ["shut", false]]);
  });

  it("reports an unknown or ambiguous interface, a missing function and extra required parameters", async () => {
    const errorsOf = async (source: string, interfaces = [INTERFACE_ASSET]) =>
      (await compileCode([{ name: "Box", parent: "Actor", source }], [], interfaces)).diagnostics.map((d) => [d.code, d.severity, d.message]);
    expect(await errorsOf("export default class Box extends Actor implements Pushable {\n}\n")).toEqual([
      ["code.interface", "error", "Line 1: Unknown interface Pushable."],
    ]);
    const twin = { path: "assets/Other/Interactable.scriptinterface.hasset", header: { ...INTERFACE_ASSET.header, guid: "iface-twin" } };
    expect(await errorsOf(CODE_CRATE.source.replace("CodeCrate", "Box"), [INTERFACE_ASSET, twin])).toEqual([
      ["code.interface", "error", "Line 1: Interactable is ambiguous: assets/Interactable.scriptinterface.hasset and assets/Other/Interactable.scriptinterface.hasset are both named so. Rename one of them."],
    ]);
    expect(await errorsOf(CODE_CRATE.source.replace("CodeCrate", "Box").replace("getWeight(): number", "weight(): number"))).toEqual([
      ["code.interface_method", "error", "Line 1: Box implements Interactable but has no getWeight method for its Get Weight function."],
    ]);
    expect(await errorsOf(CODE_CRATE.source.replace("CodeCrate", "Box").replace("interact(by: string)", "interact(by: string, times: number)"))).toEqual([
      ["code.interface_params", "warning", "Line 2: interact takes 2 required parameters, but Interactable's Interact passes 1: the others are undefined."],
    ]);
    // One of its own, each function implemented and a parameter more that is optional.
    expect(await errorsOf(CODE_CRATE.source.replace("CodeCrate", "Box"))).toEqual([]);
    expect(await errorsOf(CODE_CRATE.source.replace("CodeCrate", "Box").replace("interact(by: string)", "interact(by: string, times = 1)"))).toEqual([]);
  });
});

describe("the arrays Engine.Interfaces.call passes and gives back", () => {
  it("are copies, as when Code calls the graph's function itself", async () => {
    const LIST = { typeId: "string", container: "array" as const };
    const given: GraphClassMemberPin = { name: "List", ...LIST, direction: "in" }, shown: GraphClassMemberPin = { name: "All", ...LIST, direction: "out" };
    const store = { guid: "iface-store", name: "Store", methods: [{ id: "Keep", name: "Keep", pins: [given] }, { id: "Show", name: "Show", pins: [shown] }] };
    const kept = (id: string, type: string) => node(id, type, { variableName: "Kept", ...LIST, implicitSelf: true });
    const body = (pins: GraphClassMemberPin[]) => [node("in", "flow.function.input", { __protected: true, pins: [...EXEC, ...pins] }), node("out", "flow.function.output", { __protected: true, pins: [...EXEC, ...pins] })];
    const implementing = (methodId: string) => ({ implementsInterface: { assetGuid: store.guid, methodId } });
    const { bundles, diagnostics } = await compileCode([{ name: "Looter", parent: "Actor", source: `export default class Looter extends Actor {
  chest: any = null;
  items: string[] = ["mine"];
  override beginPlay() {
    Engine.Interfaces.call(this.chest, Store, "keep", this.items);
    this.log(this.items.join(), this.chest.kept.join());
    Engine.Interfaces.call(this.chest, Store, "show").push("taken");
    this.log(this.chest.kept.join());
  }
}
` }], ["Chest"], [{ path: "assets/Store.scriptinterface.hasset", header: { type: "ScriptInterface", name: "Store", guid: store.guid, payload: store } } as unknown as typeof INTERFACE_ASSET]);
    expect(diagnostics.filter((d) => d.severity === "error").map((d) => d.message)).toEqual([]);
    // Keep sets Kept to List and appends to Kept; Show returns Kept.
    const chest = compileGraphDocuments([{ path: "assets/Chest.class.hasset", parentClassId: "Actor", content: {
      nodes: [], edges: [],
      members: [
        { id: "i", kind: "interface", name: "Store", assetGuid: store.guid }, { id: "v", kind: "variable", name: "Kept", ...LIST, defaultValue: [] },
        { id: "fn-keep", kind: "function", name: "Keep", pins: [...EXEC, given], ...implementing("Keep") }, { id: "fn-show", kind: "function", name: "Show", pins: [...EXEC, shown], ...implementing("Show") },
      ],
      functionGraphs: {
        "fn-keep": {
          nodes: [...body([given]), kept("set", "variables.set"), kept("get", "variables.get"), node("add", "array.append", { "default:item": "chest" })],
          edges: [edge("in", "exec", "set", "execIn"), edge("in", "List", "set", "value"), edge("set", "execOut", "add", "execIn"), edge("get", "value", "add", "target"), edge("add", "execOut", "out", "then")],
        },
        "fn-show": { nodes: [...body([shown]), kept("get", "variables.get")], edges: [edge("in", "exec", "out", "then"), edge("get", "value", "out", "All")] },
      },
    } }], { codeClasses: codeGraphCompileClasses(bundles), scriptInterfaces: [store] });
    const s = await session([...chest, ...bundles]);
    try {
      s.runtime.spawnScriptedActor({ classId: "Looter", variables: { $Chest: s.runtime.spawnScriptedActor({ classId: "Chest" })! } });
      expect(s.errors()).toEqual([]);
      expect(s.logs()).toEqual(["mine mine,chest", "mine,chest"]);
    } finally {
      s.runtime.stop();
    }
  });
});

describe("an interface function named like an engine member", () => {
  it("is an error, as the method would only be the engine's entry point and Call Interface would run nothing", async () => {
    const touchable = { path: "assets/Touchable.scriptinterface.hasset", header: { type: "ScriptInterface", name: "Touchable", guid: "iface-touchable", payload: {
      guid: "iface-touchable", name: "Touchable", methods: [{ id: "Begin Overlap", name: "Begin Overlap", pins: [] }, { name: "Begin Play", pins: [] }, { name: "Touch", pins: [] }],
    } } };
    const { bundles, diagnostics } = await compileCode([{ name: "Pad", parent: "Actor", source: `export default class Pad extends Actor implements Touchable {
  override beginOverlap(instigator: Actor, component: ActorComponent) {}
  override beginPlay() {}
  touch() {}
}
` }], [], [touchable]);
    expect(diagnostics.map((d) => [d.code, d.severity, d.message])).toEqual([
      ["code.interface_engine_member", "error", "Line 1: Pad implements Touchable, but its Begin Overlap function would be beginOverlap, which is Actor's On Begin Overlap; rename the function in Touchable."],
      ["code.interface_engine_member", "error", "Line 1: Pad implements Touchable, but its Begin Play function would be beginPlay, which is Actor's Begin Play; rename the function in Touchable."],
    ]);
    expect(bundles).toEqual([]);
  });

  it("runs beside the engine event whose compiled name it has", async () => {
    const clock = { guid: "iface-clock", name: "Clock", methods: [{ id: "onBeginPlay", name: "onBeginPlay", pins: [] }, { id: "onTick", name: "onTick", pins: [] }] };
    const { bundles, diagnostics } = await compileCode([{ name: "Timer", parent: "Actor", source: `export default class Timer extends Actor implements Clock {
  override beginPlay() {
    this.log("began");
    Engine.Interfaces.call(this.self, Clock, "onBeginPlay");
    Engine.Interfaces.call(this.self, Clock, "onTick");
  }
  override tick() { this.log("ticked"); }
  onBeginPlay() { this.log("clock began"); }
  onTick() { this.log("clock ticked"); }
}
` }], [], [{ path: "assets/Clock.scriptinterface.hasset", header: { type: "ScriptInterface", name: "Clock", guid: clock.guid, payload: clock } }]);
    expect(diagnostics.filter((d) => d.severity === "error").map((d) => d.message)).toEqual([]);
    const s = await session(bundles);
    try {
      s.runtime.spawnScriptedActor({ classId: "Timer" });
      s.runtime.tick();
      expect(s.errors()).toEqual([]);
      expect(s.logs()).toEqual(["began", "clock began", "clock ticked", "ticked"]);
    } finally {
      s.runtime.stop();
    }
  });
});

describe("Code calling an interface on another object", () => {
  it("reaches a graph object, a Code object and one that does not implement it as Call Interface does", async () => {
    const { bundles, diagnostics } = await compileCode([CODE_CRATE, CODE_CALLER]);
    expect(diagnostics.filter((d) => d.severity === "error").map((d) => d.message)).toEqual([]);
    const s = await session([graphCrate(), plain(), ...bundles]);
    try {
      expect(await observe(s, "CodeCaller", "GraphCrate")).toEqual(["hello", "7", "p", "2", "5", "implements true"]);
      expect(await observe(s, "CodeCaller", "CodeCrate")).toEqual(["hello", "7", "p", "2", "5", "implements true"]);
      expect(await observe(s, "CodeCaller", "Plain")).toEqual(["0", "", "0", "0", "implements false"]);
      expect(s.errors()).toEqual([]);
    } finally {
      s.runtime.stop();
    }
  });

  it("reads an Enum output as its first member and a Structure output as a new value when nothing answers", () => {
    const pins: GraphClassMemberPin[] = [
      { name: "Team", typeId: "enum", typeClassId: "team", direction: "out" },
      { name: "Stats", typeId: "struct", typeClassId: "stats", direction: "out" },
    ];
    const source = codeInterfaceValueSource({ guid: GUID, name: "Teamed", path: "assets/Teamed.scriptinterface.hasset", methods: [{ id: "Read", name: "Read", pins }] }, {
      enums: { team: { name: "Team", members: [{ id: "m-red", name: "Red", value: 0 }] } },
      structs: { stats: { name: "Stats", fields: [{ id: "f-health", name: "Health", typeId: "int", defaultValue: 100 }] } },
    });
    const value = new Function(`return ${source};`)() as { methods: { read: { outputs: Array<{ field: string; fallback(): unknown }> } } };
    expect(value.methods.read.outputs.map((output) => [output.field, output.fallback()])).toEqual([["team", "Red"], ["stats", { Health: 100 }]]);
  });

  it("reaches a graph Class's implementation as a function on the object, by the camelCase of its name", async () => {
    const { bundles } = await compileCode([{ name: "Direct", parent: "Actor", source: `export default class Direct extends Actor {
  target: any = null;
  override beginPlay() {
    this.log(this.target.getWeight(), JSON.stringify(this.target.describe("d")));
  }
}
` }]);
    const s = await session([graphCrate(), ...bundles]);
    try {
      expect(await observe(s, "Direct", "GraphCrate")).toEqual(['7 {"text":"d","count":2}']);
    } finally {
      s.runtime.stop();
    }
  });
});

/** Type-checks Code sources against the `haptic.d.ts` of a project with Interactable and the sources' Code assets. */
function typeCheck(sources: Record<string, string>, waiting: Record<string, readonly string[]> = {}): string[] {
  const dir = mkdtempSync(path.join(tmpdir(), "haptic-interfaces-"));
  mkdirSync(path.join(dir, "assets"));
  const code = Object.keys(sources).map((name) => ({ path: `assets/${name}.code.hasset`, header: { type: "Code", name, parentClass: "Actor", payload: {
    functions: (waiting[name] ?? []).map((method) => ({ id: method, name: method, async: true, implementsInterface: { assetGuid: GUID, methodId: method } })),
  } } }));
  writeFileSync(path.join(dir, "haptic.d.ts"), hapticDts(codeIdeTypesInput([...code, INTERFACE_ASSET], scriptContextMemberNames(), undefined, codeIdeEngineApiNow())));
  for (const [name, text] of Object.entries(sources)) writeFileSync(path.join(dir, "assets", `${name}.ts`), text);
  const { options } = ts.convertCompilerOptionsFromJson((JSON.parse(ideTsconfig()) as { compilerOptions: unknown }).compilerOptions, dir);
  const program = ts.createProgram([path.join(dir, "haptic.d.ts"), ...Object.keys(sources).map((name) => path.join(dir, "assets", `${name}.ts`))], options);
  return ts.getPreEmitDiagnostics(program).map((entry) => ts.flattenDiagnosticMessageText(entry.messageText, "\n"));
}

describe("Script Interfaces in Code's IDE types", () => {
  it("declares each interface with its functions in camelCase, and Engine.Interfaces typed by it", () => {
    // While no saved implementation of a function waits, it returns its value, not a Promise of it.
    const crate = CODE_CRATE.source.replace("async slowWeight(): Promise<number> {\n    await Engine.Timers.delay(0.01);", "slowWeight(): number {");
    expect(typeCheck({ CodeCrate: crate, CodeCaller: CODE_CALLER.source.replace("target: any", "target: Actor") })).toEqual([]);
    expect(typeCheck({ CodeCrate: CODE_CRATE.source }).join("\n")).toContain("Property 'slowWeight' in type 'CodeCrate' is not assignable to the same property in base type 'Interactable'.");
    // Once one does, an `async` method may implement it, and a call gives its value or a Promise of it.
    expect(typeCheck({ CodeCrate: CODE_CRATE.source, CodeCaller: CODE_CALLER.source.replace("target: any", "target: Actor") }, { CodeCrate: ["Slow Weight"] })).toEqual([]);
    expect(typeCheck({ CodeCrate: CODE_CRATE.source, CodeCaller: CODE_CALLER.source.replace("this.log(await ", "const late: number = (") }, { CodeCrate: ["Slow Weight"] }).join("\n"))
      .toContain("Type 'number | Promise<number>' is not assignable to type 'number'.");
    // A wrong signature is the editor's error; so is a function the interface does not have.
    const wrong = crate.replace("getWeight(): number {\n    return 7;", "getWeight(): string {\n    return \"7\";");
    expect(typeCheck({ CodeCrate: wrong }).join("\n")).toContain("Property 'getWeight' in type 'CodeCrate' is not assignable to the same property in base type 'Interactable'.");
    expect(typeCheck({ CodeCaller: CODE_CALLER.source.replace('"getWeight"', '"getMass"') }).join("\n"))
      .toContain("Argument of type '\"getMass\"' is not assignable to parameter of type");
  }, 60_000);
});

describe("the Interfaces examples in Classes in Code", () => {
  it("compile and run as the page says", async () => {
    const [door, caller] = [docsCodeBlock("scripting/code.md › Interfaces › 1"), docsCodeBlock("scripting/code.md › Interfaces › 2")];
    const usable = { path: "assets/Interactable.scriptinterface.hasset", header: { type: "ScriptInterface", name: "Interactable", guid: "iface-doc", payload: {
      guid: "iface-doc", name: "Interactable", methods: [{ id: "Interact", name: "Interact", pins: [BY] }, { name: "Get Weight", pins: [WEIGHT] }],
    } } };
    const { bundles, diagnostics } = await compileCode([
      { name: "Door", parent: "Actor", source: door },
      { name: "Guard", parent: "Actor", source: `export default class Guard extends Actor {\n${caller}}\n` },
    ], [], [usable]);
    expect(diagnostics.map((d) => d.message)).toEqual([]);
    const s = await session(bundles);
    try {
      s.runtime.spawnScriptedActor({ classId: "Door" });
      s.runtime.spawnScriptedActor({ classId: "Guard" });
      await ticks(s.runtime, 2);
      expect(s.logs()).toEqual(["opened by a guard", "40"]);
      expect(s.errors()).toEqual([]);
    } finally {
      s.runtime.stop();
    }
  });
});
