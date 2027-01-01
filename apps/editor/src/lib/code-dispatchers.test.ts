/**
 * Event Dispatchers in Code: a field `died = new EventDispatcher<[killer: Actor, score: number]>()` declares the
 * dispatcher a graph Class declares as a member, and `call`, `bind`, `unbind` and `unbindAll` on it, or on another
 * object's dispatcher (Code, graph or engine-declared), do what the Event Dispatcher nodes do through the same runtime
 * store. Compiled with the real compilers and run headlessly beside graph Classes doing the same with the nodes.
 */
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { classHeaderMeta, createActor, createDefaultScene, createText3DComponent, type GraphClassMemberPin, type SerializedActor, type SerializedGraph } from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import { createInProcessRuntime, type RuntimeDriver } from "@haptic/runtime";
import { loadCodeTools } from "./code-tools";
import { scriptContextMemberNames } from "./code-completions";
import { codeIdeEngineApiNow } from "./code-ide-engine-api";
import { codeIdeTypesInput, hapticDts, ideTsconfig } from "./code-ide-types";
import { compileCodeDocumentsWith } from "../services/code-compiler";
import { savedCodeHeader } from "../testing/saved-code-header";
import { codeParentCatalog } from "./code-header";
import { compileGraphDocument } from "../services/script-compiler";
import { classHierarchyFromParentOf, classMemberSymbolsFromGraphs } from "../services/graph-class-symbols";
import { validateSerializedGraph } from "../services/graph-validation";
import { classGraphFromHeaderPayload } from "./logic-graph-document";
import { docsCodeBlock } from "../testing/code-docs-examples";

type CodeDoc = { name: string; parent: string; source: string };

/** Compiles Code documents as Play does, with the project's graph Classes known by name. */
async function compileCode(docs: readonly CodeDoc[], graphClasses: readonly string[] = []) {
  const tools = await loadCodeTools();
  const parents = new Map(docs.map((doc) => [doc.name, doc.parent]));
  const catalog = codeParentCatalog([
    ...docs.map((doc) => ({ path: `assets/${doc.name}.code.hasset`, header: { type: "Code", name: doc.name, parentClass: doc.parent, payload: { codeClassName: doc.name } } })),
    ...graphClasses.map((classId) => ({ path: `assets/${classId}.class.hasset`, header: { type: "Class", name: classId, parentClass: "Actor" } })),
  ]);
  return compileCodeDocumentsWith(tools, docs.map((doc) => ({ path: `assets/${doc.name}.code.hasset`, parentClassId: doc.parent, content: { source: doc.source } })), {
    parentOf: (id) => parents.get(id) ?? (graphClasses.includes(id) ? "Actor" : null),
    codeClassIds: new Set(parents.keys()),
    parentCatalog: catalog,
  });
}

async function codeBundles(docs: readonly CodeDoc[], graphClasses: readonly string[] = []): Promise<ScriptBundleEntry[]> {
  const { bundles, diagnostics } = await compileCode(docs, graphClasses);
  expect(diagnostics.map((entry) => entry.message)).toEqual([]);
  return bundles;
}

const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
  ({ id: `${source}.${sourceHandle}-${target}.${targetHandle}`, source, sourceHandle, target, targetHandle });

const KILLER: GraphClassMemberPin = { name: "Killer", typeId: "object", typeClassId: "Actor", direction: "in" };
const SCORE: GraphClassMemberPin = { name: "Score", typeId: "float", direction: "in" };
const DIED = [KILLER, SCORE];
const out = (pins: readonly GraphClassMemberPin[]) => pins.map((pin) => ({ ...pin, direction: "out" as const }));
const TARGET_VARIABLE = { id: "v-target", kind: "variable" as const, name: "Target", typeId: "object" };
const getTarget = (id: string) => node(id, "variables.get", { variableName: "Target", typeId: "object", implicitSelf: true });
const log = (id: string, text?: string) => node(id, "debug.log", { category: "Code", ...(text !== undefined ? { "default:message": text } : {}) });

/** The graph Class GraphEnemy: the Event Dispatcher Died (Killer, Score), and the custom event Kill (By) calling Died(By, 10). */
const GRAPH_ENEMY: SerializedGraph = {
  nodes: [
    node("kill", "flow.event.custom", { name: "Kill", pins: [{ name: "By", typeId: "object", typeClassId: "Actor", direction: "out" }] }),
    node("call", "flow.dispatcher.call", { name: "Died", classId: "GraphEnemy", implicitSelf: true, pins: DIED, "default:Score": 10 }),
  ],
  edges: [edge("kill", "execOut", "call", "execIn"), edge("kill", "By", "call", "Killer")],
  members: [{ id: "d-died", kind: "dispatcher", name: "Died", pins: DIED }],
};

/** The Code twin of GraphEnemy. */
const CODE_ENEMY: CodeDoc = { name: "CodeEnemy", parent: "Actor", source: `export default class CodeEnemy extends Actor {
  died = new EventDispatcher<[killer: Actor, score: number]>();

  kill(by: Actor) {
    this.died.call(by, 10);
  }
}
` };

/** A graph listener on Target's Died: Begin Play binds Heard, which logs Score. */
function graphListener(enemyClass: string): SerializedGraph {
  return {
    nodes: [
      node("begin", "flow.event.beginPlay"),
      getTarget("target"),
      node("bind", "flow.dispatcher.bind", { name: "Died", classId: enemyClass, implicitSelf: false, pins: DIED }),
      node("heard", "flow.event.custom", { name: "Heard", pins: out(DIED) }),
      log("log"),
    ],
    edges: [
      edge("begin", "execOut", "bind", "execIn"), edge("target", "value", "bind", "target"), edge("heard", "OutputDelegate", "bind", "event"),
      edge("heard", "execOut", "log", "execIn"), edge("heard", "Score", "log", "message"),
    ],
    members: [TARGET_VARIABLE],
  };
}

/** A graph caller: its custom event Fire calls Target's Died(Target, 5). */
function graphCaller(enemyClass: string): SerializedGraph {
  return {
    nodes: [
      node("fire", "flow.event.custom", { name: "Fire", pins: [] }),
      getTarget("target"), getTarget("killer"),
      node("call", "flow.dispatcher.call", { name: "Died", classId: enemyClass, implicitSelf: false, pins: DIED, "default:Score": 5 }),
    ],
    edges: [edge("fire", "execOut", "call", "execIn"), edge("target", "value", "call", "target"), edge("killer", "value", "call", "Killer")],
    members: [TARGET_VARIABLE],
  };
}

/** A Code listener on Target's Died, which binds the same method twice, and calls, unbinds and clears it on request. */
const CODE_LISTENER: CodeDoc = { name: "CodeListener", parent: "Actor", source: `export default class CodeListener extends Actor {
  target: Actor | null = null;

  override beginPlay() {
    this.target.died.bind(this.heard);
    this.target.died.bind(this.heard);
  }

  heard(killer: Actor, score: number) {
    this.log("code", score, killer === this.target);
  }

  fire() {
    this.target.died.call(this.target, 7);
  }

  fireShort() {
    this.target.died.call(this.target);
  }

  stop() {
    this.target.died.unbind(this.heard);
  }

  clear() {
    this.target.died.unbindAll();
  }
}
` };

const graphScript = (classId: string, graph: SerializedGraph, parentClassId = "Actor") =>
  compileGraphDocument(graph, { path: `assets/${classId}.class.hasset`, parentClassId })!;

interface Session {
  runtime: RuntimeDriver;
  logs: () => string[];
  errors: () => string[];
  tick: (count?: number) => Promise<void>;
  /** Runs `name` on `target`: a graph Class's custom event, or a Code method's export. */
  act: (target: Actor, name: string, args?: Record<string, unknown>) => void;
}

const settle = async () => { for (let turn = 0; turn < 4; turn++) await new Promise((resolve) => setTimeout(resolve, 0)); };

async function session(scripts: readonly ScriptBundleEntry[], actors?: SerializedActor[]): Promise<Session> {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, dt: 0.25, onCommand: (command) => commands.push(command),
    playSceneGuid: "dispatchers", playScene: { ...createDefaultScene(), ...(actors ? { actors } : {}) },
  });
  await runtime.loadScripts(scripts.map((bundle) => bundle.assetGuid.startsWith("assets/") ? { ...bundle, assetGuid: `${bundle.classId}-guid` } : bundle));
  await runtime.realizePlayWorld();
  runtime.start();
  const host = (runtime as unknown as { scriptHost: {
    createContext(self: unknown, dt: number, tick: number): { invokeCustomEvent(target: unknown, name: string, args: Record<string, unknown>): void };
    invokeEngineFunction(self: unknown, name: string, args: Record<string, unknown>): unknown;
    hasClass(classId: string): boolean;
    scriptsFor(classId: string): Array<{ script: ScriptBundleEntry }> | undefined;
  } }).scriptHost;
  return {
    runtime,
    logs: () => commands.flatMap((c) => c.type === "log" && c.severity === "log" && c.category === "Code" ? [c.message] : []),
    errors: () => commands.flatMap((c) => c.type === "diagnostic" ? [c.message] : c.type === "log" && c.severity === "error" ? [c.message] : []),
    tick: async (count = 1) => { for (let index = 0; index < count; index++) { runtime.tick(); await settle(); } },
    act: (target, name, args = {}) => {
      if (host.invokeEngineFunction(target, name, args) === null) host.createContext(target, 0, 0).invokeCustomEvent(target, name, args);
    },
  };
}

describe("declaring an Event Dispatcher in Code", () => {
  it("lists it in the header and the bundle exactly as its graph twin's dispatcher, and not as a variable", async () => {
    const saved = await savedCodeHeader({ source: CODE_ENEMY.source }, "Actor", [], "CodeEnemy");
    const graphHeader = classHeaderMeta(GRAPH_ENEMY);
    expect(saved.meta.dispatchers).toEqual([{
      id: "code:died", name: "Died",
      // The ids come from the labels in the source, so a graph's wires never hang on the names shown.
      pins: [
        { id: "code:died:killer", name: "Killer", typeId: "object", typeClassId: "Actor", direction: "in" },
        { id: "code:died:score", name: "Score", typeId: "float", direction: "in" },
      ],
    }]);
    const withoutId = (list: ReadonlyArray<{ name: string; pins: ReadonlyArray<{ id?: string }> }> | undefined) =>
      (list ?? []).map(({ name, pins }) => ({ name, pins: pins.map((pin) => ({ ...pin, id: undefined })) }));
    expect(withoutId(saved.meta.dispatchers)).toEqual(withoutId(graphHeader.dispatchers));
    expect(saved.meta.variables).toEqual([]);
    expect(saved.meta.functions.map((fn) => fn.name)).toEqual(["Kill"]);

    const [code] = await codeBundles([CODE_ENEMY]);
    const graph = graphScript("GraphEnemy", GRAPH_ENEMY);
    expect(code!.dispatchers).toEqual([{ name: "Died", pins: [{ name: "Killer", typeId: "object", typeClassId: "Actor" }, { name: "Score", typeId: "float" }] }]);
    expect(code!.dispatchers).toEqual(graph.dispatchers);
    expect(code!.variables).toBeUndefined();
    expect(code!.code?.fields).toEqual([]);
    expect(code!.code?.dispatchers).toEqual([{ field: "died", name: "Died" }]);
  });

  it("names a dispatcher without values and the unlabelled values of a tuple as graphs name new inputs", async () => {
    const saved = await savedCodeHeader({ source: `export default class Bell extends Actor {
  rang = new EventDispatcher();
  tolled = new EventDispatcher<[number, string, boolean[]]>();
  onFire = new EventDispatcher<[target: Bell, damage: number]>();
}
` }, "Actor", [{ path: "assets/Bell.code.hasset", header: { type: "Code", name: "Bell", parentClass: "Actor", payload: { codeClassName: "Bell" } } }], "Bell");
    expect(saved.meta.dispatchers!.map((entry) => [entry.id, entry.name, entry.pins])).toEqual([
      ["code:rang", "Rang", []],
      ["code:tolled", "Tolled", [
        { id: "code:tolled:0", name: "NewInput", typeId: "float", direction: "in" },
        { id: "code:tolled:1", name: "NewInput_1", typeId: "string", direction: "in" },
        { id: "code:tolled:2", name: "NewInput_2", typeId: "bool", direction: "in", container: "array" },
      ]],
      ["code:onFire", "On Fire", [
        { id: "code:onFire:target", name: "Target", typeId: "object", typeClassId: "Bell", direction: "in" },
        { id: "code:onFire:damage", name: "Damage", typeId: "float", direction: "in" },
      ]],
    ]);
  });

  it("numbers the values without a label among themselves, so a labelled one put in front moves no wire", async () => {
    const ids = async (values: string) => (await savedCodeHeader({ source: `export default class Bell extends Actor {
  rang = new EventDispatcher<[${values}]>();
}
` }, "Actor", [], "Bell")).meta.dispatchers![0]!.pins!.map((pin) => pin.id);
    expect(await ids("hp: number, number, string")).toEqual(["code:rang:hp", "code:rang:0", "code:rang:1"]);
    expect(await ids("who: Actor, hp: number, number, string")).toEqual(["code:rang:who", "code:rang:hp", "code:rang:0", "code:rang:1"]);
  });

  it("reports the forms that declare no dispatcher, and the names it may not take", async () => {
    const problems = async (source: string, parent = "Actor", extra: CodeDoc[] = []) =>
      (await compileCode([...extra, { name: "Box", parent, source }])).diagnostics.filter((entry) => entry.assetGuid === "assets/Box.code.hasset").map((entry) => [entry.code, entry.message]);
    const body = (members: string) => `export default class Box extends Actor {\n${members}\n}\n`;
    expect(await problems(body("  static rang = new EventDispatcher();"))).toEqual([
      ["code.dispatcher_field", "Line 2: rang is static: an Event Dispatcher is a public field of each object, name = new EventDispatcher<[…]>()."],
    ]);
    expect(await problems(body("  _rang = new EventDispatcher();"))).toEqual([
      ["code.dispatcher_field", "Line 2: _rang is private: an Event Dispatcher is a public field of each object, name = new EventDispatcher<[…]>()."],
    ]);
    expect(await problems(body("  rang: EventDispatcher<[]> = this.make();\n  make(): any { return null; }"))).toEqual([
      ["code.dispatcher_field", "Line 2: rang is an EventDispatcher: declare it with its starting value, rang = new EventDispatcher<[…]>()."],
    ]);
    expect(await problems(body("  rang = new EventDispatcher(1);"))).toEqual([
      ["code.dispatcher_args", "Line 2: new EventDispatcher takes no arguments: write its values as the type, new EventDispatcher<[name: Type, …]>()."],
    ]);
    expect(await problems(`type Pair = [a: number, b: number];\n${body("  rang = new EventDispatcher<Pair>();")}`)).toEqual([
      ["code.dispatcher_type", "Line 3: Write rang's values as a tuple in the code, new EventDispatcher<[name: Type, …]>(); Haptic cannot read Pair."],
    ]);
    expect(await problems(body("  rang = new EventDispatcher<[times?: number]>();"))).toEqual([
      ["code.dispatcher_type", "Line 2: rang's value times is optional; every value of an Event Dispatcher is passed."],
    ]);
    expect(await problems(body("  rang = new EventDispatcher<[...times: number[]]>();"))).toEqual([
      ["code.dispatcher_type", "Line 2: rang's value times is a rest element; an Event Dispatcher has a fixed list of values."],
    ]);
    expect(await problems(body("  rang = new EventDispatcher<[first: number, First: string]>();"))).toEqual([
      ["code.dispatcher_pin", "Line 2: rang's values first and First are both shown as First; rename one of them."],
    ]);
    expect(await problems(body("  override beginPlay() {\n    const local = new EventDispatcher();\n  }"))).toEqual([
      ["code.dispatcher_new", "Line 3: An Event Dispatcher is declared as a field of the class, name = new EventDispatcher<[…]>(); it cannot be made here."],
    ]);
    expect(await problems(body("  rang = new EventDispatcher();\n  Rang = 1;"))).toEqual([
      ["code.variable_name", "Line 3: Rang and rang are both shown as Rang; rename one of them."],
    ]);
    // Named like a member of the Parent: a field cannot hide it, as for any field.
    expect(await problems(body("  tick = new EventDispatcher();"))).toEqual([
      ["code.member_hidden", "Line 2: tick hides Actor's tick; a field cannot replace it, so rename it."],
    ]);
    expect(await problems(body("  override rang = new EventDispatcher();"))).toEqual([
      ["code.dispatcher_override", "Line 2: rang is an Event Dispatcher; it never overrides, so remove override."],
    ]);
    const parent: CodeDoc = { name: "Bell", parent: "Actor", source: "export default class Bell extends Actor {\n  rang = new EventDispatcher<[times: number]>();\n}\n" };
    expect(await problems("export default class Box extends Bell {\n  rang = new EventDispatcher<[times: number]>();\n}\n", "Bell", [parent])).toEqual([
      ["code.dispatcher_redeclared", "Line 2: Bell already has the Event Dispatcher Rang; a child class cannot declare it again."],
    ]);
    expect(await problems("export default class Box extends Bell {\n  rang = 3;\n}\n", "Bell", [parent])).toEqual([
      ["code.dispatcher_redeclared", "Line 2: Bell already has the Event Dispatcher Rang; a child class cannot declare it again."],
    ]);
    for (const [base, name] of [["FunctionLibrary", "A Function Library"], ["DebugCommand", "A Debug Command"], ["EditorUtilityObject", "An Editor Utility Object"], ["BTTask", "A BT Task"]]) {
      expect(await problems(`export default class Box extends ${base} {\n  rang = new EventDispatcher();\n}\n`, base), base).toEqual([
        ["code.dispatcher_no_object", `Line 2: ${name} is no object other code holds, so it cannot have Event Dispatchers.`],
      ]);
    }
  });
});

describe("calling and binding Event Dispatchers from Code beside graphs", () => {
  /**
   * With `enemyClass` the Code or the graph Enemy: a graph and a Code listener bind its Died (the Code one twice), then
   * its Kill, a graph's Call, a Code call, a Code call with a value left out, a Code unbind and a Code unbindAll.
   */
  async function play(enemyClass: "CodeEnemy" | "GraphEnemy") {
    const scripts = [
      graphScript("GraphEnemy", GRAPH_ENEMY),
      graphScript("GraphListener", graphListener(enemyClass)),
      graphScript("GraphCaller", graphCaller(enemyClass)),
      ...await codeBundles([CODE_ENEMY, CODE_LISTENER], ["GraphEnemy", "GraphListener", "GraphCaller"]),
    ];
    const run = await session(scripts);
    try {
      const enemy = run.runtime.spawnScriptedActor({ classId: enemyClass })!;
      run.runtime.spawnScriptedActor({ classId: "GraphListener", variables: { $Target: enemy } });
      const listener = run.runtime.spawnScriptedActor({ classId: "CodeListener", variables: { $Target: enemy } })!;
      const caller = run.runtime.spawnScriptedActor({ classId: "GraphCaller", variables: { $Target: enemy } })!;
      await run.tick();
      const steps: Array<[Actor, string, Record<string, unknown>?]> = [
        [enemy, "Kill", { By: enemy }], [caller, "Fire"], [listener, "Fire"], [listener, "Fire_Short"],
        [listener, "Stop"], [enemy, "Kill", { By: enemy }], [listener, "Clear"], [enemy, "Kill", { By: enemy }],
      ];
      for (const [target, name, args] of steps) {
        run.act(target, name, args);
        await run.tick();
      }
      expect(run.errors()).toEqual([]);
      return run.logs();
    } finally {
      run.runtime.stop();
    }
  }

  it("runs graph and Code listeners in bind order with the values, whoever declares, calls or binds the dispatcher", async () => {
    const expected = [
      "10", "code 10 true",
      "5", "code 5 true",
      "7", "code 7 true",
      // A value left out is its type's default, as a Call pin with nothing connected.
      "0", "code 0 true",
      // Unbound: the graph listener alone; then Unbind All from Code clears the graph's binding too.
      "10",
    ];
    expect(await play("CodeEnemy")).toEqual(expected);
    expect(await play("GraphEnemy")).toEqual(expected);
  });

  it("lets a graph child of a Code parent call and bind the dispatcher it inherits", async () => {
    const child: SerializedGraph = {
      nodes: [
        node("begin", "flow.event.beginPlay"),
        node("bind", "flow.dispatcher.bind", { name: "Died", classId: "GraphChildEnemy", implicitSelf: true, pins: DIED }),
        node("own", "flow.event.custom", { name: "Own Death", pins: out(DIED) }),
        log("ownLog"),
        node("shout", "flow.event.custom", { name: "Shout", pins: [] }),
        node("call", "flow.dispatcher.call", { name: "Died", classId: "GraphChildEnemy", implicitSelf: true, pins: DIED, "default:Score": 3 }),
      ],
      edges: [
        edge("begin", "execOut", "bind", "execIn"), edge("own", "OutputDelegate", "bind", "event"),
        edge("own", "execOut", "ownLog", "execIn"), edge("own", "Score", "ownLog", "message"),
        edge("shout", "execOut", "call", "execIn"),
      ],
      members: [],
    };
    const run = await session([graphScript("GraphChildEnemy", child, "CodeEnemy"), ...await codeBundles([CODE_ENEMY, CODE_LISTENER])]);
    try {
      const enemy = run.runtime.spawnScriptedActor({ classId: "GraphChildEnemy" })!;
      run.runtime.spawnScriptedActor({ classId: "CodeListener", variables: { $Target: enemy } });
      await run.tick();
      run.act(enemy, "Kill", { By: enemy });
      run.act(enemy, "Shout");
      await run.tick();
      expect(run.errors()).toEqual([]);
      expect(run.logs()).toEqual(["10", "code 10 true", "3", "code 3 false"]);
    } finally {
      run.runtime.stop();
    }
  });

  it("hands each listener an array of its own, which neither the caller nor another listener changes", async () => {
    const items: GraphClassMemberPin[] = [{ name: "Items", typeId: "string", container: "array", direction: "in" }];
    const array = { typeId: "string", container: "array" as const };
    const child: SerializedGraph = {
      nodes: [
        node("begin", "flow.event.beginPlay"),
        node("bind", "flow.dispatcher.bind", { name: "Sold", classId: "GraphShop", implicitSelf: true, pins: items }),
        node("keep", "flow.event.custom", { name: "Keep", pins: out(items) }),
        node("set", "variables.set", { variableName: "Kept", implicitSelf: true, ...array }),
      ],
      edges: [
        edge("begin", "execOut", "bind", "execIn"), edge("keep", "OutputDelegate", "bind", "event"),
        edge("keep", "execOut", "set", "execIn"), edge("keep", "Items", "set", "value"),
      ],
      members: [{ id: "v-kept", kind: "variable", name: "Kept", ...array, defaultValue: [] }],
    };
    const run = await session([graphScript("GraphShop", child, "Shop"), ...await codeBundles([{ name: "Shop", parent: "Actor", source: `export default class Shop extends Actor {
  stock: string[] = ["apple"];
  sold = new EventDispatcher<[items: string[]]>();

  open() {
    this.sold.bind(this.heard);
  }

  heard(items: string[]) {
    items.push("heard");
  }

  sell() {
    this.sold.call(this.stock);
    this.stock.push("pear");
  }
}
` }])]);
    try {
      const shop = run.runtime.spawnScriptedActor({ classId: "GraphShop" })!;
      await run.tick();
      run.act(shop, "Open");
      run.act(shop, "Sell");
      expect(run.errors()).toEqual([]);
      expect([shop.getVariable("$Kept"), shop.getVariable("$Stock")]).toEqual([["apple"], ["apple", "pear"]]);
    } finally {
      run.runtime.stop();
    }
  });

  it("reports a graph child that declares the dispatcher its Code parent has, as for a graph parent's", async () => {
    const parent = classGraphFromHeaderPayload((await savedCodeHeader({ source: CODE_ENEMY.source }, "Actor", [], "CodeEnemy")).meta as unknown as Record<string, unknown>);
    const child: SerializedGraph = { nodes: [node("begin", "flow.event.beginPlay")], edges: [], members: [
      { id: "d-again", kind: "dispatcher", name: "Died", pins: DIED },
      { id: "d-own", kind: "dispatcher", name: "Fled", pins: [] },
    ] };
    const parentOf = (id: string) => ({ GraphChildEnemy: "CodeEnemy", CodeEnemy: "Actor" } as Record<string, string>)[id] ?? null;
    const graphs = { CodeEnemy: parent, GraphChildEnemy: child };
    const diagnostics = validateSerializedGraph(child, {
      assetGuid: "child", graphId: "child", classId: "GraphChildEnemy", parentOf, otherClassGraphs: graphs,
      hierarchy: classHierarchyFromParentOf(parentOf), members: classMemberSymbolsFromGraphs(graphs, { parentOf }),
    });
    expect(diagnostics.filter((entry) => entry.code === "dispatcher.name_collision").map((entry) => [entry.severity, entry.message])).toEqual([
      ["error", expect.stringContaining("Died")],
    ]);
  });

  it("drops Code bindings when the scripts reload, while a graph's binding keeps running", async () => {
    const scripts = [graphScript("GraphListener", graphListener("CodeEnemy")), ...await codeBundles([CODE_ENEMY, CODE_LISTENER], ["GraphListener"])];
    const run = await session(scripts);
    try {
      const enemy = run.runtime.spawnScriptedActor({ classId: "CodeEnemy" })!;
      run.runtime.spawnScriptedActor({ classId: "GraphListener", variables: { $Target: enemy } });
      run.runtime.spawnScriptedActor({ classId: "CodeListener", variables: { $Target: enemy } });
      await run.tick();
      // A reload is a load that changes a module; loading unchanged scripts again leaves running Code alone.
      await run.runtime.loadScripts(scripts.map((bundle) => ({ ...bundle, assetGuid: `${bundle.classId}-guid`, source: `${bundle.source}\n// edited` })));
      run.act(enemy, "Kill", { By: enemy });
      await run.tick();
      expect(run.errors()).toEqual([]);
      expect(run.logs()).toEqual(["10"]);
    } finally {
      run.runtime.stop();
    }
  });
});

describe("a Code handler of an Event Dispatcher", () => {
  const WATCHER: CodeDoc = { name: "Watcher", parent: "Actor", source: `export default class Watcher extends Actor {
  target: Actor | null = null;
  _enemy: any = null;

  override beginPlay() {
    this._enemy = this.target;
    this._enemy.died.bind(async (killer: Actor, score: number) => {
      this.log("heard", score, this.ctx.self === this.self, Engine.Transform.getActorLocation().x);
      await Engine.Timers.delayOneTick();
      this.log("after await", Engine.Transform.getActorLocation().x);
    });
  }

  fire() {
    this._enemy.died.call(this._enemy, 4);
    this.log("fired");
  }
}
` };
  const at = (x: number) => ({ position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });

  it("runs as a call on the object that bound it: this.ctx, a Self default and await work", async () => {
    const run = await session(await codeBundles([CODE_ENEMY, WATCHER]));
    try {
      const enemy = run.runtime.spawnScriptedActor({ classId: "CodeEnemy", transform: at(9) })!;
      run.runtime.spawnScriptedActor({ classId: "Watcher", variables: { $Target: enemy }, transform: at(3) });
      await run.tick();
      run.act(enemy, "Kill", { By: enemy });
      await run.tick(2);
      expect(run.errors()).toEqual([]);
      expect(run.logs()).toEqual(["heard 10 true 3", "after await 3"]);
    } finally {
      run.runtime.stop();
    }
  });

  it("is not called once the object that bound it is destroyed, and a destroyed owner's call runs nothing and reports nothing", async () => {
    const run = await session(await codeBundles([CODE_ENEMY, WATCHER]));
    try {
      const enemy = run.runtime.spawnScriptedActor({ classId: "CodeEnemy" })!;
      const watcher = run.runtime.spawnScriptedActor({ classId: "Watcher", variables: { $Target: enemy } })!;
      const other = run.runtime.spawnScriptedActor({ classId: "Watcher", variables: { $Target: enemy } })!;
      await run.tick();
      run.runtime.getWorld().destroyActor(watcher.guid);
      await run.tick();
      run.act(enemy, "Kill", { By: enemy });
      await run.tick(2);
      expect(run.logs()).toEqual(["heard 10 true 0", "after await 0"]);
      run.runtime.getWorld().destroyActor(enemy.guid);
      await run.tick();
      run.act(other, "Fire");
      await run.tick(2);
      expect(run.logs()).toEqual(["heard 10 true 0", "after await 0", "fired"]);
      expect(run.errors()).toEqual([]);
    } finally {
      run.runtime.stop();
    }
  });

  it("stops a dispatcher re-called inside its own listeners at the depth graphs stop at, with the graph's error", async () => {
    const graphLoop: SerializedGraph = {
      nodes: [
        node("begin", "flow.event.beginPlay"), getTarget("target"), getTarget("again-target"),
        node("bind", "flow.dispatcher.bind", { name: "Died", classId: "CodeEnemy", implicitSelf: false, pins: DIED }),
        node("heard", "flow.event.custom", { name: "Heard", pins: out(DIED) }),
        log("log", "again"),
        node("call", "flow.dispatcher.call", { name: "Died", classId: "CodeEnemy", implicitSelf: false, pins: DIED }),
      ],
      edges: [
        edge("begin", "execOut", "bind", "execIn"), edge("target", "value", "bind", "target"), edge("heard", "OutputDelegate", "bind", "event"),
        edge("heard", "execOut", "log", "execIn"), edge("log", "execOut", "call", "execIn"), edge("again-target", "value", "call", "target"),
        edge("heard", "Killer", "call", "Killer"), edge("heard", "Score", "call", "Score"),
      ],
      members: [TARGET_VARIABLE],
    };
    const codeLoop: CodeDoc = { name: "CodeLoop", parent: "Actor", source: `export default class CodeLoop extends Actor {
  target: Actor | null = null;
  override beginPlay() {
    this.target.died.bind((killer: Actor, score: number) => {
      this.log("again");
      this.target.died.call(killer, score);
    });
  }
}
` };
    const observe = async (classId: string) => {
      const run = await session([graphScript("GraphLoop", graphLoop), ...await codeBundles([CODE_ENEMY, codeLoop], ["GraphLoop"])]);
      try {
        const enemy = run.runtime.spawnScriptedActor({ classId: "CodeEnemy" })!;
        run.runtime.spawnScriptedActor({ classId, variables: { $Target: enemy } });
        await run.tick();
        run.act(enemy, "Kill", { By: enemy });
        await run.tick();
        return { logs: run.logs(), errors: run.errors() };
      } finally {
        run.runtime.stop();
      }
    };
    const graph = await observe("GraphLoop");
    const code = await observe("CodeLoop");
    expect(graph.logs).toEqual(Array.from({ length: 64 }, () => "again"));
    expect(new Set(graph.errors)).toEqual(new Set(['Event Dispatcher "Died" was called inside its own listeners more than 64 times; the deeper Calls were skipped.']));
    expect(code).toEqual(graph);
  });

  it("reports an error in a handler as a graph listener's is, and the later listeners still run", async () => {
    const graphThrower: SerializedGraph = {
      nodes: [
        node("begin", "flow.event.beginPlay"), getTarget("target"),
        node("bind", "flow.dispatcher.bind", { name: "Died", classId: "CodeEnemy", implicitSelf: false, pins: DIED }),
        node("heard", "flow.event.custom", { name: "Heard", pins: out(DIED) }),
        node("throw", "debug.executeScript", { inputs: [], outputs: [], body: 'throw new Error("boom");' }),
      ],
      edges: [
        edge("begin", "execOut", "bind", "execIn"), edge("target", "value", "bind", "target"), edge("heard", "OutputDelegate", "bind", "event"),
        edge("heard", "execOut", "throw", "execIn"),
      ],
      members: [TARGET_VARIABLE],
    };
    const codeThrower: CodeDoc = { name: "CodeThrower", parent: "Actor", source: `export default class CodeThrower extends Actor {
  target: Actor | null = null;
  override beginPlay() {
    this.target.died.bind(() => {
      throw new Error("boom");
    });
  }
}
` };
    const observe = async (classId: string) => {
      const run = await session([graphScript("GraphThrower", graphThrower), ...await codeBundles([CODE_ENEMY, CODE_LISTENER, codeThrower], ["GraphThrower"])]);
      try {
        const enemy = run.runtime.spawnScriptedActor({ classId: "CodeEnemy" })!;
        run.runtime.spawnScriptedActor({ classId, variables: { $Target: enemy } });
        run.runtime.spawnScriptedActor({ classId: "CodeListener", variables: { $Target: enemy } });
        await run.tick();
        run.act(enemy, "Kill", { By: enemy });
        await run.tick();
        return { logs: run.logs(), errors: run.errors() };
      } finally {
        run.runtime.stop();
      }
    };
    for (const classId of ["GraphThrower", "CodeThrower"]) {
      const { logs, errors } = await observe(classId);
      expect(logs, classId).toEqual(["code 10 true"]);
      expect(errors.length, classId).toBe(1);
      expect(errors[0], classId).toContain("boom");
    }
  });

  it("cannot be bound by a class with no object, naming the class", async () => {
    const { bundles, diagnostics } = await compileCode([CODE_ENEMY, { name: "Cheat", parent: "DebugCommand", source: `export default class Cheat extends DebugCommand {
  override run() {
    const enemy: any = Engine.Actor.getActorOfClass(CodeEnemy);
    enemy.died.bind(() => this.log("never"));
  }
}
` }]);
    expect(diagnostics.filter((entry) => entry.severity !== "warning")).toEqual([]);
    const run = await session(bundles);
    try {
      run.runtime.spawnScriptedActor({ classId: "CodeEnemy" });
      (run.runtime as unknown as { scriptHost: { invokeCommand(classId: string, args: Record<string, unknown>): unknown } }).scriptHost.invokeCommand("Cheat", {});
      await run.tick();
      expect(run.errors()).toEqual(["Died.bind: only a class with an object can pass a function as an Event, and Cheat has none."]);
    } finally {
      run.runtime.stop();
    }
  });
});

describe("an engine-declared dispatcher from Code", () => {
  it("binds a 3D Text Actor's On Text Changed, which runs when its component's text changes; the engine alone calls it", async () => {
    const reader: CodeDoc = { name: "Reader", parent: "Actor", source: `export default class Reader extends Actor {
  target: Actor | null = null;
  override beginPlay() {
    this.target.onTextChanged.bind((text: string) => this.log("text", text));
    const enemy = Engine.Actor.getActorOfClass(CodeEnemy);
    this.log("same handle type", Object.getPrototypeOf(this.target.onTextChanged) === Object.getPrototypeOf(enemy.died));
  }
  write() {
    this.ctx.callComponentFunction(this.ctx.getComponent(this.target, "Text3DComponent"), "setText", { text: "hello" });
    try {
      this.target.onTextChanged.call("forged");
    } catch (error) {
      this.log(error.message);
    }
  }
}
` };
    const actors = [createActor("label", "Label", { classId: "Text3DActor", components: [createText3DComponent("label-text")] })];
    const run = await session(await codeBundles([CODE_ENEMY, reader]), actors);
    try {
      run.runtime.spawnScriptedActor({ classId: "CodeEnemy" });
      const label = run.runtime.getWorld().findActor("label")!;
      const watcher = run.runtime.spawnScriptedActor({ classId: "Reader", variables: { $Target: label } })!;
      await run.tick();
      run.act(watcher, "Write");
      await run.tick();
      expect(run.errors()).toEqual([]);
      expect(run.logs()).toEqual(["same handle type true", "text hello", "On Text Changed is fired by the engine: bind it, but never call it."]);
    } finally {
      run.runtime.stop();
    }
  });
});

const BOSS_ASSET = { path: "assets/Boss.class.hasset", header: { type: "Class", name: "Boss", parentClass: "Actor", payload: {
  functions: [], variables: [], events: [], interfaces: [], components: [],
  dispatchers: [{ id: "d-died", name: "Died", pins: DIED }],
} } };

/** Type-checks Code sources against the `haptic.d.ts` of a project with the graph Class Boss and the sources' Code assets. */
function typeCheck(sources: Record<string, string>): string[] {
  const dir = mkdtempSync(path.join(tmpdir(), "haptic-dispatchers-"));
  mkdirSync(path.join(dir, "assets"));
  const code = Object.keys(sources).map((name) => ({ path: `assets/${name}.code.hasset`, header: { type: "Code", name, parentClass: "Actor" } }));
  writeFileSync(path.join(dir, "haptic.d.ts"), hapticDts(codeIdeTypesInput([...code, BOSS_ASSET], scriptContextMemberNames(), undefined, codeIdeEngineApiNow())));
  for (const [name, text] of Object.entries(sources)) writeFileSync(path.join(dir, "assets", `${name}.ts`), text);
  const { options } = ts.convertCompilerOptionsFromJson((JSON.parse(ideTsconfig()) as { compilerOptions: unknown }).compilerOptions, dir);
  const program = ts.createProgram([path.join(dir, "haptic.d.ts"), ...Object.keys(sources).map((name) => path.join(dir, "assets", `${name}.ts`))], options);
  return ts.getPreEmitDiagnostics(program).map((entry) => ts.flattenDiagnosticMessageText(entry.messageText, "\n"));
}

describe("Event Dispatchers in Code's IDE types", () => {
  it("types a Code dispatcher, a graph Class's and an engine dispatcher, with the handlers' parameters inferred", () => {
    const listener = `export default class Listener extends Actor {
  override beginPlay() {
    const enemy = Engine.Actor.getActorOfClass(CodeEnemy);
    enemy.died.bind((killer, score) => {
      const points: number = score;
      const by: Actor = killer;
      this.log(points, by);
    });
    enemy.died.unbind(this.onDied);
    enemy.died.unbindAll();
    const boss = Engine.Actor.getActorOfClass(Boss);
    boss.died.bind((killer, score) => this.log(score.toFixed(1), killer));
    const label = Engine.Actor.getActorOfClass(Text3DActor);
    label.onTextChanged.bind((text) => this.log(text.toUpperCase()));
  }
  onDied(killer: Actor, score: number) {
    this.log(killer, score);
  }
}
`;
    expect(typeCheck({ CodeEnemy: CODE_ENEMY.source, Listener: listener })).toEqual([]);
    const wrong = CODE_ENEMY.source.replace("this.died.call(by, 10);", "this.died.call(by, \"ten\");");
    expect(typeCheck({ CodeEnemy: wrong }).join("\n")).toContain("Argument of type 'string' is not assignable to parameter of type 'number'.");
    const badHandler = listener.replace("const points: number = score;", "const points: string = score;");
    expect(typeCheck({ CodeEnemy: CODE_ENEMY.source, Listener: badHandler }).join("\n")).toContain("Type 'number' is not assignable to type 'string'.");
  }, 60_000);
});

describe("the Event Dispatchers examples in Classes in Code", () => {
  it("compile and run as the page says", async () => {
    const [enemy, scoreboard, caption] = [
      docsCodeBlock("scripting/code.md › Event Dispatchers › 1"),
      docsCodeBlock("scripting/code.md › Event Dispatchers › 2"),
      docsCodeBlock("scripting/code.md › Another object's dispatcher › 1"),
    ];
    // Changes the label's text, as Set Text does, so its On Text Changed fires.
    const writer: CodeDoc = { name: "Writer", parent: "Actor", source: `export default class Writer extends Actor {
  write(label: Actor) {
    this.ctx.callComponentFunction(this.ctx.getComponent(label, "Text3DComponent"), "setText", { text: "hello" });
  }
}
` };
    const bundles = await codeBundles([
      { name: "Enemy", parent: "Actor", source: enemy },
      { name: "Scoreboard", parent: "Actor", source: scoreboard },
      { name: "Caption", parent: "Actor", source: caption },
      writer,
    ]);
    const actors = [createActor("label", "Label", { classId: "Text3DActor", components: [createText3DComponent("label-text")] })];
    const run = await session(bundles, actors);
    try {
      const label = run.runtime.getWorld().findActor("label")!;
      const foe = run.runtime.spawnScriptedActor({ classId: "Enemy" })!;
      run.runtime.spawnScriptedActor({ classId: "Scoreboard", variables: { $Enemy: foe } });
      run.runtime.spawnScriptedActor({ classId: "Caption", variables: { $Label: label } });
      const pen = run.runtime.spawnScriptedActor({ classId: "Writer" })!;
      await run.tick();
      run.act(foe, "Take_Damage", { Amount: 5, From: foe });
      run.act(pen, "Write", { Label: label });
      await run.tick();
      expect(run.errors()).toEqual([]);
      expect(run.logs()).toEqual(["scored 10", "caption hello"]);
    } finally {
      run.runtime.stop();
    }
  });
});
