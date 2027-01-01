import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor } from "@haptic/core";
import type { BehaviourTreeDocument, BlackboardDocument } from "@haptic/behaviour-tree";
import type { GraphNode, LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import type { BehaviourTreeRuntime } from "./behaviour-tree-runtime";
import { followBehaviourTree } from "./behaviour-tree-test-fixtures";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();

type BtNode = BehaviourTreeDocument["nodes"][number];
const btNode = (id: string, kind: BtNode["kind"], classId: string, children: string[] = [], properties: Record<string, unknown> = {}): BtNode =>
  ({ id, kind, classId, children, decorators: [], services: [], properties });

/** Chase while the key (`alert`) is set (aborting lower-priority Idle when it becomes set), else Idle. Both wait for 10 s. */
function alertTree(blackboardGuid: string | null, key = "alert"): BehaviourTreeDocument {
  const high = btNode("high", "sequence", "bt.composite.sequence", ["chase"]);
  high.decorators.push({
    id: "watch", classId: "bt.decorator.blackboardIsSet", abortMode: "lowerPriority",
    properties: { key },
  });
  return {
    name: "Guard Tree", rootId: "root", blackboardGuid,
    nodes: [
      btNode("root", "selector", "bt.composite.selector", ["high", "low"]),
      high,
      btNode("chase", "task", "bt.task.wait", [], { durationMs: 10_000 }),
      btNode("low", "sequence", "bt.composite.sequence", ["idle"]),
      btNode("idle", "task", "bt.task.wait", [], { durationMs: 10_000 }),
    ],
  };
}

const guardBoard: BlackboardDocument = {
  name: "Guard Board",
  keys: [
    { name: "alert", type: { kind: "bool" }, defaultValue: false },
    { name: "speed", type: { kind: "float" }, defaultValue: 2 },
  ],
};

/** The Guard's own Behaviour Tree component (Get Component Ref on Self). */
const treeComponent = (id: string) =>
  graphNode(registry, id, "component.getNamed", { componentClassId: "BehaviourTreeComponent", implicitSelf: true });

const setValue = (id: string, key: string, value: unknown) =>
  graphNode(registry, id, "bt.component.setBlackboardValue", { "default:key": key, "default:value": value });
const getValue = (id: string, key: string) => graphNode(registry, id, "bt.component.getBlackboardValue", { "default:key": key });
const log = (id: string) => graphNode(registry, id, "debug.log", { category: "Probe" });

/** Begin Play runs `steps` in order: each is a Set or a Get Blackboard Value node (a Get logs its Value, then Found). */
function guardGraph(steps: GraphNode[], options: { delaySeconds?: number } = {}): LogicGraph {
  const nodes: GraphNode[] = [graphNode(registry, "begin", "flow.event.beginPlay"), treeComponent("tree")];
  const edges = [];
  let previous: [string, string] = ["begin", "execOut"];
  if (options.delaySeconds !== undefined) {
    nodes.push(graphNode(registry, "delay", "timers.delay", { "default:duration": options.delaySeconds }));
    edges.push(wire(...previous, "delay", "execIn"));
    previous = ["delay", "execOut"];
  }
  for (const step of steps) {
    nodes.push(step);
    edges.push(wire("tree", "out", step.id, "target"));
    if (step.typeId === "bt.component.setBlackboardValue") {
      edges.push(wire(...previous, step.id, "execIn"));
      previous = [step.id, "execOut"];
      continue;
    }
    for (const output of ["value", "found"]) {
      const logId = `${step.id}-${output}`;
      nodes.push(log(logId));
      edges.push(wire(...previous, logId, "execIn"), wire(step.id, output, logId, "message"));
      previous = [logId, "execOut"];
    }
  }
  return { id: "event-graph", kind: "event", nodes, edges };
}

async function startGuard(graph: LogicGraph, treeGuid: string | null, blackboardGuid: string | null = "board-1") {
  const scenario = await startGraphScenario({
    dt: 0.1,
    scripts: [compileClassScript({ registry, classId: "Guard", graph })],
    actors: [createActor("guard", "Guard", {
      classId: "Guard",
      components: [{ id: "bt-1", classId: "BehaviourTreeComponent", properties: treeGuid ? { treeGuid } : {} }],
    })],
    runtime: {
      behaviourTrees: { "tree-1": alertTree(blackboardGuid) },
      blackboards: { "board-1": guardBoard },
    },
  });
  return scenario;
}

const runningNodes = (commands: readonly CommandMessage[]) =>
  commands.flatMap((command) => command.type === "btState" ? [command.btNodeId] : []);

describe("Get and Set Blackboard Value", () => {
  it("a value set in Begin Play is in the Blackboard for the tree's first tick, and Get reads it back", async () => {
    const scenario = await startGuard(guardGraph([
      getValue("before", "alert"),
      setValue("set", "alert", true),
      getValue("after", "alert"),
      getValue("unknown", "nope"),
    ]), "tree-1");
    try {
      followBehaviourTree(scenario.runtime, scenario.commands, "tree-1");
      await scenario.tick();
      expect(scenario.logs("Probe")).toEqual(["false", "true", "true", "true", "null", "false"]);
      // The first tick already takes the Chase branch: Idle never ran.
      expect(runningNodes(scenario.commands).filter((node) => node !== null)).toEqual(["chase"]);
      expect(scenario.diagnostics()).toEqual([]);
    } finally { scenario.stop(); }
  });

  it.each(["constructor", "prototype", "__proto__", "toString"])("a key called %s is not set until something sets it, a graph's node or the tree's own task", async (key) => {
    for (const setter of ["graph", "task"]) {
      const tree = alertTree("board-1", key), scenario = await startGraphScenario({
        dt: 0.1,
        scripts: [compileClassScript({ registry, classId: "Guard", graph: guardGraph([getValue("before", key), ...(setter === "graph" ? [setValue("set", key, true), getValue("after", key)] : [])], { delaySeconds: 0.25 }) })],
        actors: [createActor("guard", "Guard", { classId: "Guard", components: [{ id: "bt-1", classId: "BehaviourTreeComponent", properties: { treeGuid: "tree-1" } }] })],
        runtime: {
          behaviourTrees: { "tree-1": setter === "graph" ? tree : { ...tree, nodes: [
            ...tree.nodes.map((node) => node.id === "low" ? { ...node, children: ["pause", "set", "idle"] } : node),
            btNode("pause", "task", "bt.task.wait", [], { durationMs: 450 }), btNode("set", "task", "bt.task.setBlackboard", [], { key, value: true }),
          ] } },
          blackboards: { "board-1": { name: "Guard Board", keys: [{ name: key, type: { kind: "bool" } }] } },
        },
      });
      try {
        followBehaviourTree(scenario.runtime, scenario.commands, "tree-1");
        await scenario.tick(8);
        const ran = runningNodes(scenario.commands).filter((node, index, all) => node !== null && node !== all[index - 1]);
        expect(ran, setter).toEqual(setter === "graph" ? ["idle", "chase"] : ["pause", "idle", "chase"]);
        expect(scenario.logs("Probe"), setter).toEqual(["null", "true", ...(setter === "graph" ? ["true", "true"] : [])]);
        expect(scenario.diagnostics(), setter).toEqual([]);
      } finally { scenario.stop(); }
    }
  });

  it("a key holding a destroyed actor reads as None after the next periodic collection, without any created object", async () => {
    const scenario = await startGraphScenario({
      dt: 0.1,
      scripts: [],
      actors: [
        createActor("guard", "Guard", { components: [{ id: "bt-1", classId: "BehaviourTreeComponent", properties: { treeGuid: "tree-1" } }] }),
        createActor("prey", "Prey"),
      ],
      runtime: {
        behaviourTrees: { "tree-1": alertTree("board-1") },
        blackboards: { "board-1": { name: "Guard Board", keys: [...guardBoard.keys, { name: "prey", type: { kind: "objectRef", classId: "Actor" } }] } },
      },
    });
    try {
      await scenario.tick();
      const { behaviourTrees } = scenario.runtime as unknown as { behaviourTrees: BehaviourTreeRuntime };
      const world = scenario.runtime.getWorld();
      const component = world.findActor("guard")!.components.find((entry) => entry.classId === "BehaviourTreeComponent")!;
      const prey = world.findActor("prey")!;
      behaviourTrees.setBlackboardValue(component, "prey", prey);
      expect(behaviourTrees.blackboardValue(component, "prey").value).toBe(prey);

      world.destroyActorInstance(prey);
      await scenario.tick(11);
      expect(behaviourTrees.blackboardValue(component, "prey")).toEqual({ found: true, value: null });
    } finally { scenario.stop(); }
  });

  it("a value set while the tree runs aborts the lower-priority branch on the tree's next tick", async () => {
    const scenario = await startGuard(guardGraph([setValue("set", "alert", true)], { delaySeconds: 0.25 }), "tree-1");
    try {
      followBehaviourTree(scenario.runtime, scenario.commands, "tree-1");
      const seen: string[] = [];
      for (let tick = 0; tick < 5; tick++) {
        scenario.commands.length = 0;
        await scenario.tick();
        seen.push(runningNodes(scenario.commands).at(-1) ?? "unchanged");
      }
      // Idle runs until the Delay ends and the graph sets the key; the observer then switches to Chase.
      expect(seen[0]).toBe("idle");
      expect(seen.at(-1)).toBe("unchanged");
      expect(seen.filter((node) => node === "chase")).toEqual(["chase"]);
      expect(seen.indexOf("chase")).toBeGreaterThan(0);
    } finally { scenario.stop(); }
  });

  it.each([
    ["a key the Blackboard does not have", "nope", true,
      'Set Blackboard Value on "Guard": the Blackboard "Guard Board" has no key "nope", so nothing was set.'],
    ["a value of another type", "alert", "yes",
      'Set Blackboard Value on "Guard": the key "alert" holds Bool values, so the String value was not set.'],
  ])("warns once, naming the actor and key, and sets nothing for %s", async (_case, key, value, message) => {
    const scenario = await startGuard(guardGraph([
      setValue("set", key, value),
      setValue("again", key, value),
      getValue("read", "alert"),
    ]), "tree-1");
    try {
      await scenario.tick();
      expect(scenario.logs("Probe")).toEqual(["false", "true"]);
      expect(scenario.diagnostics()).toEqual([
        expect.objectContaining({ code: "bt.blackboard_value", severity: "warning", message, assetGuid: "scenario-scene" }),
      ]);
    } finally { scenario.stop(); }
  });

  it("warns once and reads nothing when the component has no Behaviour Tree", async () => {
    const scenario = await startGuard(guardGraph([
      setValue("set", "alert", true),
      setValue("again", "alert", true),
      getValue("read", "alert"),
    ]), null);
    try {
      await scenario.tick();
      expect(scenario.logs("Probe")).toEqual(["null", "false"]);
      expect(scenario.diagnostics().filter((entry) => entry.code === "bt.blackboard_value")).toEqual([
        expect.objectContaining({
          severity: "warning", assetGuid: "scenario-scene",
          message: 'Set Blackboard Value on "Guard": its Behaviour Tree component has no Behaviour Tree set, so nothing was set.',
        }),
      ]);
    } finally { scenario.stop(); }
  });
});

describe("A custom Task's Event On Abort", () => {
  it("runs once, writes to the Blackboard before the next branch starts, and cannot finish the task", async () => {
    const line = (id: string, message: string) => graphNode(registry, id, "debug.log", { category: "Task", "default:message": message });
    const taskGraph: LogicGraph = {
      id: "task", kind: "event",
      nodes: [
        graphNode(registry, "activate", "bt.event.activate"), line("activated", "activate"),
        graphNode(registry, "abort", "bt.event.abort"), line("aborted", "abort"),
        graphNode(registry, "finish", "bt.finish", { "default:success": true }),
        graphNode(registry, "write", "bt.blackboard.set", { "default:key": "speed", "default:value": 7 }),
      ],
      edges: [
        wire("activate", "execOut", "activated", "execIn"), wire("abort", "execOut", "aborted", "execIn"),
        wire("aborted", "execOut", "finish", "execIn"), wire("finish", "execOut", "write", "execIn"),
      ],
    };
    const readGraph: LogicGraph = {
      id: "read", kind: "event",
      nodes: [graphNode(registry, "activate", "bt.event.activate"), graphNode(registry, "get", "bt.blackboard.get", { "default:key": "speed" }), log("read")],
      edges: [wire("activate", "execOut", "read", "execIn"), wire("get", "out", "read", "message")],
    };
    const guarded = btNode("chase", "task", "Chase");
    guarded.decorators.push({ id: "watch", classId: "bt.decorator.blackboardIsSet", abortMode: "self", properties: { key: "alert" } });
    const scenario = await startGraphScenario({
      dt: 0.1,
      scripts: [
        compileClassScript({ registry, classId: "Chase", parentClassId: "BTTask", graph: taskGraph }),
        compileClassScript({ registry, classId: "Read", parentClassId: "BTTask", graph: readGraph }),
      ],
      actors: [createActor("guard", "Guard", { components: [{ id: "bt-1", classId: "BehaviourTreeComponent", properties: { treeGuid: "tree-1" } }] })],
      runtime: {
        behaviourTrees: { "tree-1": { name: "T", rootId: "root", blackboardGuid: "board-1", nodes: [
          btNode("root", "selector", "bt.composite.selector", ["chase", "next"]), guarded, btNode("next", "task", "Read"),
        ] } },
        blackboards: { "board-1": { ...guardBoard, keys: [{ name: "alert", type: { kind: "bool" }, defaultValue: true }, guardBoard.keys[1]!] } },
      },
    });
    try {
      await scenario.tick(2);
      expect(scenario.logs("Task")).toEqual(["activate"]);
      const { behaviourTrees } = scenario.runtime as unknown as { behaviourTrees: BehaviourTreeRuntime };
      behaviourTrees.setBlackboardValue(scenario.runtime.getWorld().findActor("guard")!.components[0]!, "alert", false);
      await scenario.tick(3);
      expect(scenario.logs("Task")).toEqual(["activate", "abort"]);
      // Had the abort finished Chase as a success, the Selector would never have come to Read.
      expect(scenario.logs("Probe")).toEqual(["7"]);
    } finally { scenario.stop(); }
  });
});
