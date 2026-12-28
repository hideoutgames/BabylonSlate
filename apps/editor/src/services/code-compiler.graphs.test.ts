import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { kindForCatalogClassId, type BehaviourTreeDocument } from "@haptic/behaviour-tree";
import { createActor, createDefaultScene, customEasingCurve } from "@haptic/core";
import { createInProcessRuntime } from "@haptic/runtime";
import { loadCodeTools } from "../lib/code-tools";
import { compileCodeDocumentsWith } from "./code-compiler";
import { createDefaultLogicGraphSerialized, defaultNodeRegistry } from "./graph-validation";
import { compileGraphDocuments } from "./script-compiler";

/** Code classes of the bases the engine calls without a Begin Play: reached from graphs, trees and tweens. */

async function compile(docs: ReadonlyArray<{ name: string; parent: string; source: string }>) {
  const tools = await loadCodeTools();
  const parents = new Map(docs.map((doc) => [doc.name, doc.parent]));
  const result = compileCodeDocumentsWith(tools, docs.map((doc) => ({
    path: `assets/${doc.name}.code.hasset`, parentClassId: doc.parent,
    content: { source: doc.source },
  })), { parentOf: (id) => parents.get(id) ?? null, codeClassIds: new Set(parents.keys()) });
  expect(result.diagnostics).toEqual([]);
  return result.bundles;
}

function codeLogs(commands: readonly CommandMessage[]): string[] {
  return commands.flatMap((command) => command.type === "log" && command.category === "Code" ? [command.message] : []);
}

describe("a Code Function Library", () => {
  it("answers a graph's Call with its function's return value", async () => {
    const code = await compile([{ name: "MathLib", parent: "FunctionLibrary", source: `export default class MathLib extends FunctionLibrary {
  calls = 0;
  double(value: number): number {
    this.calls += 1;
    return value * 2 + this.calls / 10;
  }
}` }]);
    const seeded = createDefaultLogicGraphSerialized(defaultNodeRegistry(), { parentClass: "Actor" });
    const beginPlay = seeded.nodes.find((node) => node.type === "flow.event.beginPlay")!;
    const pins = [
      { name: "Value", typeId: "float", direction: "in" as const },
      { name: "Return Value", typeId: "float", direction: "out" as const },
    ];
    const graph = {
      ...seeded,
      members: [{ id: "result", kind: "variable" as const, name: "Result", typeId: "float", defaultValue: 0 }],
      nodes: [
        ...seeded.nodes,
        { id: "call", type: "functions.call", position: { x: 0, y: 0 },
          data: { functionName: "Double", classId: "MathLib", implicitSelf: true, static: true, pins, "default:Value": 21 } },
        { id: "set", type: "variables.set", position: { x: 0, y: 0 }, data: { variableName: "Result", typeId: "float", implicitSelf: true } },
      ],
      edges: [
        ...seeded.edges.filter((edge) => edge.source !== beginPlay.id),
        { id: "e1", source: beginPlay.id, sourceHandle: "execOut", target: "call", targetHandle: "execIn" },
        { id: "e2", source: "call", sourceHandle: "execOut", target: "set", targetHandle: "execIn" },
        { id: "e3", source: "call", sourceHandle: "Return Value", target: "set", targetHandle: "value" },
      ],
    };
    const graphs = compileGraphDocuments([{ path: "assets/Caller.class.hasset", content: graph, parentClassId: "Actor" }]);
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playSceneGuid: "scene", playScene: createDefaultScene() });
    await runtime.loadScripts([...code, ...graphs]);
    await runtime.realizePlayWorld();
    runtime.start();
    try {
      // The library's one instance keeps its field between calls.
      expect(runtime.spawnScriptedActor({ classId: "Caller" })!.getVariable("Result")).toBe(42.1);
      expect(runtime.spawnScriptedActor({ classId: "Caller" })!.getVariable("Result")).toBe(42.2);
    } finally {
      runtime.stop();
    }
  });
});

describe("a Code Behaviour Tree task and decorator", () => {
  it("finish and gate the tree by what their methods return", async () => {
    const code = await compile([
      { name: "Patrol", parent: "BTTask", source: `export default class Patrol extends BTTask {
  ticks = 0;
  override activate(): "success" | "failure" | "running" {
    this.ticks = 0;
    this.log("activate", this.self.classId);
    return super.activate();
  }
  override tick(deltaSeconds: number): "success" | "failure" | "running" {
    this.ticks += 1;
    this.log("tick", this.ticks);
    return this.ticks >= 2 ? "success" : "running";
  }
}` },
      { name: "Closed", parent: "BTDecorator", source: `export default class Closed extends BTDecorator {
  override evaluate(): boolean {
    this.log("evaluate");
    return false;
  }
}` },
      { name: "Report", parent: "BTTask", source: `export default class Report extends BTTask {
  override activate() {
    this.log("report");
    return "success";
  }
}` },
    ]);
    const node = (id: string, classId: string, decorators: BehaviourTreeDocument["nodes"][number]["decorators"] = []) =>
      ({ id, kind: "task" as const, classId, children: [], decorators, services: [], properties: {} });
    const tree: BehaviourTreeDocument = { name: "Guard", rootId: "root", blackboardGuid: null, nodes: [
      { id: "root", kind: "sequence", classId: "bt.composite.sequence", children: ["patrol", "report"], decorators: [], services: [], properties: {} },
      node("patrol", "Patrol"),
      node("report", "Report", [{ id: "closed", classId: "Closed", abortMode: "none", properties: {} }]),
    ] };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
      playSceneGuid: "scene",
      playScene: { ...createDefaultScene(), actors: [createActor("guard", "Guard", {
        components: [{ id: "bt", classId: "BehaviourTreeComponent", properties: { treeGuid: "tree" } }],
      })] },
      behaviourTrees: { tree },
    });
    await runtime.loadScripts(code as ScriptBundleEntry[]);
    await runtime.realizePlayWorld();
    runtime.start();
    try {
      for (let index = 0; index < 3; index++) runtime.tick();
    } finally {
      runtime.stop();
    }
    // Patrol runs until its tick returns success; the closed decorator then fails the sequence before Report,
    // and the tree starts again at Patrol.
    expect(codeLogs(commands)).toEqual(["activate Actor", "tick 1", "tick 2", "evaluate", "activate Actor", "tick 1"]);
  });
});

describe("a custom Behaviour Tree service, decorator and composite", () => {
  const PARENTS: Record<string, string> = { Toggle: "BTService", IsOpen: "BTDecorator", Watch: "BTComposite" };
  const graphClass = (name: string, nodes: Array<[id: string, type: string, data?: Record<string, unknown>]>, wires: Array<[from: string, out: string, to: string, into: string]>) => ({
    path: `assets/${name}.class.hasset`, parentClassId: PARENTS[name]!,
    content: {
      nodes: nodes.map(([id, type, data = {}]) => ({ id, type, position: { x: 0, y: 0 }, data })),
      edges: wires.map(([source, sourceHandle, target, targetHandle], index) => ({ id: `e${index}`, source, sourceHandle, target, targetHandle })),
    },
  });
  const key = { "default:key": "open" };

  it.each([
    ["graphs", async () => compileGraphDocuments([
      graphClass("Toggle", [["tick", "bt.event.tick"], ["get", "bt.blackboard.get", key], ["bool", "wildcard.to_bool"], ["not", "boolean.not"], ["set", "bt.blackboard.set", key]],
        [["tick", "execOut", "bool", "execIn"], ["bool", "execOut", "set", "execIn"], ["get", "out", "bool", "in"], ["bool", "value", "not", "in"], ["not", "out", "set", "value"]]),
      graphClass("IsOpen", [["ask", "bt.event.evaluate"], ["get", "bt.blackboard.get", key], ["bool", "wildcard.to_bool"], ["answer", "bt.returnCondition"]],
        [["ask", "execOut", "bool", "execIn"], ["bool", "execOut", "answer", "execIn"], ["get", "out", "bool", "in"], ["bool", "value", "answer", "condition"]]),
      graphClass("Watch", [], []),
    ])],
    ["Code", () => compile([
      { name: "Toggle", parent: "BTService", source: `export default class Toggle extends BTService {
  override tick() { this.ctx.setBlackboard("open", !this.ctx.getBlackboard("open")); }
}` },
      { name: "IsOpen", parent: "BTDecorator", source: `export default class IsOpen extends BTDecorator {
  override evaluate(): boolean { return this.ctx.getBlackboard("open") === true; }
}` },
      { name: "Watch", parent: "BTComposite", source: "export default class Watch extends BTComposite {}" },
    ])],
  ] as const)("written as %s run in a tree: the service on its interval, the decorator's answer aborting both ways", async (_how, build) => {
    const wait = { kind: "task" as const, classId: "bt.task.wait", children: [], decorators: [], services: [], properties: { durationMs: 60_000 } };
    const tree: BehaviourTreeDocument = { name: "Door", rootId: "root", blackboardGuid: null, nodes: [
      { id: "root", kind: "selector", classId: "bt.composite.selector", children: ["watch", "shut"], decorators: [], properties: {},
        services: [{ id: "toggle", classId: "Toggle", intervalMs: 300, randomDeviationMs: 0, properties: {} }] },
      { id: "watch", kind: kindForCatalogClassId("Watch", (id) => PARENTS[id]), classId: "Watch", children: ["first", "open"], properties: {}, services: [],
        decorators: [{ id: "is-open", classId: "IsOpen", abortMode: "both", properties: {} }] },
      { ...wait, id: "first", properties: { durationMs: 200 } },
      { ...wait, id: "open" },
      { ...wait, id: "shut" },
    ] };
    const runtime = createInProcessRuntime({
      seed: 1, dt: 0.1, preferSoftwarePhysics: true, playSceneGuid: "scene",
      playScene: { ...createDefaultScene(), actors: [createActor("guard", "Guard", {
        components: [{ id: "bt", classId: "BehaviourTreeComponent", properties: { treeGuid: "tree" } }],
      })] },
      behaviourTrees: { tree },
    });
    await runtime.loadScripts(await build());
    await runtime.realizePlayWorld();
    runtime.start();
    try {
      const trees = (runtime as unknown as { behaviourTrees: { traceStates(): Array<{ btNodeId: string | null }> } }).behaviourTrees;
      const running: Array<string | null> = [];
      for (let index = 0; index < 9; index++) {
        runtime.tick();
        running.push(trees.traceStates()[0]!.btNodeId);
      }
      // Toggle runs as the tree starts and every third tick; the tick after it, IsOpen's new answer aborts.
      expect(running).toEqual(["first", "open", "open", "open", "shut", "shut", "shut", "first", "open"]);
    } finally {
      runtime.stop();
    }
  });
});

describe("a Code Custom Easing Curve", () => {
  it("shapes a tween as its evaluate returns", async () => {
    const code = await compile([
      { name: "Squared", parent: "CustomEasingCurve", source: `export default class Squared extends CustomEasingCurve {
  override evaluate(alpha: number): number {
    return alpha * alpha;
  }
}` },
      { name: "Mover", parent: "Actor", source: `export default class Mover extends Actor {
  progress = 0;
  override beginPlay() {
    void this.ctx.tweenValue(this.ctx.variableReference(this.self, "Progress", true), "float", 0, 1, 1, ${JSON.stringify(customEasingCurve("Squared"))});
  }
}` },
    ]);
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playSceneGuid: "scene", playScene: createDefaultScene() });
    await runtime.loadScripts(code);
    await runtime.realizePlayWorld();
    runtime.start();
    try {
      const mover = runtime.spawnScriptedActor({ classId: "Mover" })!;
      for (let index = 0; index < 30; index++) runtime.tick();
      // Half way through the second, the squared curve is at a quarter, not the linear half.
      expect(mover.getVariable("Progress") as number).toBeCloseTo(0.25, 2);
    } finally {
      runtime.stop();
    }
  });
});
