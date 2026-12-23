import { describe, expect, it } from "vitest";
import type { BehaviourTreeDocument } from "@haptic/behaviour-tree";
import { BREAKPOINT_PAUSE_CODE, BT_DEBUG_GRAPH_ID, type CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultSceneLayer } from "@haptic/core";
import { sceneAssetClassId, sceneLayerAssetClassId } from "@haptic/object-model";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();

const log = (id: string, message: string) =>
  graphNode(registry, id, "debug.log", { category: "Scenario", "default:message": message });

/** A Class that logs "begin" on Begin Play, and "a" then "b" every tick. */
function heroScript(compile: Parameters<typeof compileClassScript>[0]["compile"] = { instrumentExecutionTrace: true }) {
  return compileClassScript({
    registry,
    classId: "Hero",
    compile,
    graph: {
      id: "event-graph",
      kind: "event",
      nodes: [
        graphNode(registry, "begin", "flow.event.beginPlay"),
        log("logBegin", "begin"),
        graphNode(registry, "tick", "flow.event.tick"),
        log("logA", "a"),
        log("logB", "b"),
      ],
      edges: [
        wire("begin", "execOut", "logBegin", "execIn"),
        wire("tick", "execOut", "logA", "execIn"),
        wire("logA", "execOut", "logB", "execIn"),
      ],
    },
  });
}

const heroes = [
  createActor("hero-1", "First", { classId: "Hero" }),
  createActor("hero-2", "Second", { classId: "Hero" }),
];

const at = (nodeId: string) => ({ assetGuid: "Hero.class", graphId: "event-graph", nodeId });

const pauses = (commands: readonly CommandMessage[]) =>
  commands.flatMap((command) => command.type === "sessionPaused" && command.cause ? [command.cause] : []);

describe("node breakpoints", () => {
  it("stop at the end of the tick the node ran in, naming the node, its event and the first object to reach it", async () => {
    const scenario = await startGraphScenario({
      scripts: [heroScript()],
      actors: heroes,
      runtime: { breakpoints: [at("logA")] },
    });
    try {
      await scenario.tick();
      // Both heroes finish the tick; only the first hit is reported.
      expect(scenario.logs("Scenario")).toEqual(["begin", "begin", "a", "b", "a", "b"]);
      expect(pauses(scenario.commands)).toEqual([{
        code: BREAKPOINT_PAUSE_CODE, message: "Breakpoint", assetGuid: "Hero.class", graphId: "event-graph",
        nodeId: "logA", entryNodeId: "tick", instanceId: "hero-1", instanceLabel: "First",
      }]);
      await scenario.tick();
      expect(scenario.logs("Scenario")).toHaveLength(6);

      scenario.runtime.resume();
      await scenario.tick();
      expect(scenario.logs("Scenario")).toHaveLength(10);
      expect(pauses(scenario.commands)).toHaveLength(2);
    } finally { scenario.stop(); }
  });

  it("stop on an event node before the first tick", async () => {
    const scenario = await startGraphScenario({
      scripts: [heroScript()],
      actors: heroes.slice(0, 1),
      runtime: { breakpoints: [at("begin")] },
    });
    try {
      expect(pauses(scenario.commands)).toEqual([expect.objectContaining({ nodeId: "begin", entryNodeId: "begin" })]);
      await scenario.tick();
      expect(scenario.logs("Scenario")).toEqual(["begin"]);
    } finally { scenario.stop(); }
  });

  it("change while the session runs", async () => {
    const scenario = await startGraphScenario({ scripts: [heroScript()], actors: heroes.slice(0, 1) });
    try {
      await scenario.tick();
      expect(pauses(scenario.commands)).toEqual([]);
      scenario.runtime.applyBreakpoints([at("logB")]);
      await scenario.tick();
      expect(pauses(scenario.commands)).toEqual([expect.objectContaining({ nodeId: "logB" })]);

      scenario.runtime.applyBreakpoints([]);
      scenario.runtime.resume();
      await scenario.tick(2);
      expect(pauses(scenario.commands)).toHaveLength(1);
      expect(scenario.logs("Scenario")).toEqual(["begin", "a", "b", "a", "b", "a", "b", "a", "b"]);
    } finally { scenario.stop(); }
  });

  it("keep the frame an unfollowed object stopped in, and send it once the editor follows that object", async () => {
    const scenario = await startGraphScenario({
      scripts: [heroScript()],
      actors: heroes,
      runtime: { breakpoints: [at("logB")] },
    });
    const traces = () => scenario.commands.filter((command) => command.type === "executionTrace");
    const target = { kind: "class" as const, classId: "Hero" };
    try {
      await scenario.tick();
      expect(pauses(scenario.commands)).toEqual([expect.objectContaining({ nodeId: "logB", instanceId: "hero-1" })]);
      // Nothing was followed while the tick ran, yet following the stopped object shows that tick's path and steps.
      scenario.runtime.applyDebugObserve(target, "hero-1");
      expect(traces()).toEqual([expect.objectContaining({
        target, instanceId: "hero-1",
        graphs: [expect.objectContaining({
          assetGuid: "Hero.class", graphId: "event-graph", nodes: ["tick", "logA", "logB"],
          edges: ["tick.execOut->logA.execIn", "logA.execOut->logB.execIn"],
        })],
        steps: [
          [0, "tick", null, []],
          [0, "logA", "tick.execOut->logA.execIn", []],
          [0, "logB", "logA.execOut->logB.execIn", []],
        ],
      })]);
      // It is sent once; another object's run that tick was not kept.
      scenario.runtime.applyDebugObserve(target, "hero-2");
      scenario.runtime.applyDebugObserve(target, "hero-1");
      expect(traces()).toHaveLength(1);
    } finally { scenario.stop(); }
  });

  it("drop a kept stop frame once the next tick ends", async () => {
    const scenario = await startGraphScenario({
      scripts: [heroScript()],
      actors: heroes.slice(0, 1),
      runtime: { breakpoints: [at("logA")] },
    });
    const traces = () => scenario.commands.filter((command) => command.type === "executionTrace");
    try {
      await scenario.tick();
      expect(pauses(scenario.commands)).toHaveLength(1);
      scenario.runtime.applyBreakpoints([]);
      scenario.runtime.resume();
      await scenario.tick();
      scenario.runtime.applyDebugObserve({ kind: "class", classId: "Hero" }, "hero-1");
      expect(traces()).toEqual([]);
    } finally { scenario.stop(); }
  });

  it("never stop a release export", async () => {
    const scenario = await startGraphScenario({
      scripts: [heroScript({ instrumentExecutionTrace: true, stripDevelopmentOnly: true })],
      actors: heroes.slice(0, 1),
      runtime: { breakpoints: [at("logA")] },
    });
    try {
      await scenario.tick(2);
      expect(pauses(scenario.commands)).toEqual([]);
      expect(scenario.logs("Scenario")).toEqual(["begin", "a", "b", "a", "b"]);
    } finally { scenario.stop(); }
  });
});

/**
 * A Class whose Tick runs Do N (a count of earlier runs on its Counter output), logs that count, and
 * runs a For Loop from 0 to it that reads Last Index once per pass.
 */
function counterScript() {
  return compileClassScript({
    registry,
    classId: "Hero",
    compile: { instrumentExecutionTrace: true },
    graph: {
      id: "event-graph",
      kind: "event",
      nodes: [
        graphNode(registry, "tick", "flow.event.tick"),
        graphNode(registry, "count", "flow.doN", { "default:n": 100 }),
        log("logCount", ""),
        graphNode(registry, "loop", "flow.forLoop", { "default:firstIndex": 0 }),
      ],
      edges: [
        wire("tick", "execOut", "count", "execIn"),
        wire("count", "then", "logCount", "execIn"),
        wire("count", "counter", "logCount", "message"),
        wire("logCount", "execOut", "loop", "execIn"),
        wire("count", "counter", "loop", "lastIndex"),
      ],
    },
  });
}

describe("breakpoint conditions and hit counts", () => {
  it("stop when a value a node reads meets the condition", async () => {
    const scenario = await startGraphScenario({
      scripts: [counterScript()],
      actors: heroes,
      runtime: { breakpoints: [{ ...at("loop"), condition: { pinId: "lastIndex", direction: "in", op: ">=", value: 2 } }] },
    });
    try {
      await scenario.tick(2);
      expect(pauses(scenario.commands)).toEqual([]);
      await scenario.tick();
      expect(scenario.logs("Scenario")).toEqual(["0", "0", "1", "1", "2", "2"]);
      expect(pauses(scenario.commands)).toEqual([expect.objectContaining({ nodeId: "loop", entryNodeId: "tick", instanceId: "hero-1" })]);
    } finally { scenario.stop(); }
  });

  it("compare a number a text input reads with its text", async () => {
    const scenario = await startGraphScenario({
      scripts: [counterScript()],
      actors: heroes.slice(0, 1),
      runtime: { breakpoints: [{ ...at("logCount"), condition: { pinId: "message", direction: "in", op: "==", value: "1" } }] },
    });
    try {
      await scenario.tick();
      expect(pauses(scenario.commands)).toEqual([]);
      await scenario.tick();
      expect(pauses(scenario.commands)).toEqual([expect.objectContaining({ nodeId: "logCount" })]);
    } finally { scenario.stop(); }
  });

  it("stop when a value a node produces meets the condition", async () => {
    const scenario = await startGraphScenario({
      scripts: [counterScript()],
      actors: heroes.slice(0, 1),
      runtime: { breakpoints: [{ ...at("count"), condition: { pinId: "counter", direction: "out", op: "==", value: 1 } }] },
    });
    try {
      await scenario.tick();
      expect(pauses(scenario.commands)).toEqual([]);
      await scenario.tick();
      expect(pauses(scenario.commands)).toEqual([expect.objectContaining({ nodeId: "count" })]);
    } finally { scenario.stop(); }
  });

  it("stop only on the Nth time the node runs, counting every object", async () => {
    const scenario = await startGraphScenario({
      scripts: [heroScript()],
      actors: heroes,
      runtime: { breakpoints: [{ ...at("logA"), hitCount: 3 }] },
    });
    try {
      await scenario.tick();
      expect(pauses(scenario.commands)).toEqual([]);
      await scenario.tick();
      expect(pauses(scenario.commands)).toEqual([expect.objectContaining({ nodeId: "logA", instanceId: "hero-1" })]);
      scenario.runtime.resume();
      await scenario.tick(3);
      expect(pauses(scenario.commands)).toHaveLength(1);
    } finally { scenario.stop(); }
  });

  it("count a run once however often the node reads the value", async () => {
    // The For Loop reads Last Index on every pass: two passes on the second tick are one hit.
    const scenario = await startGraphScenario({
      scripts: [counterScript()],
      actors: heroes.slice(0, 1),
      runtime: { breakpoints: [{ ...at("loop"), condition: { pinId: "lastIndex", direction: "in", op: ">=", value: 1 }, hitCount: 2 }] },
    });
    try {
      await scenario.tick(2);
      expect(pauses(scenario.commands)).toEqual([]);
      await scenario.tick();
      expect(pauses(scenario.commands)).toEqual([expect.objectContaining({ nodeId: "loop" })]);
    } finally { scenario.stop(); }
  });

  it("keep counting when the breakpoints are sent again, and start over when one changes", async () => {
    const third = { ...at("logA"), hitCount: 3 };
    const scenario = await startGraphScenario({ scripts: [heroScript()], actors: heroes, runtime: { breakpoints: [third] } });
    try {
      await scenario.tick();
      scenario.runtime.applyBreakpoints([third]);
      await scenario.tick();
      expect(pauses(scenario.commands)).toHaveLength(1);

      scenario.runtime.resume();
      scenario.runtime.applyBreakpoints([{ ...third, hitCount: 4 }]);
      await scenario.tick();
      expect(pauses(scenario.commands)).toHaveLength(1);
      await scenario.tick();
      expect(pauses(scenario.commands)).toHaveLength(2);
    } finally { scenario.stop(); }
  });

  it("count a Behaviour Tree node's hits", async () => {
    type BtNode = BehaviourTreeDocument["nodes"][number];
    const btNode = (id: string, kind: BtNode["kind"], classId: string, children: string[] = []): BtNode =>
      ({ id, kind, classId, children, decorators: [], services: [], properties: {} });
    const guard = createActor("guard", "Guard", {
      components: [{ id: "bt-1", classId: "BehaviourTreeComponent", properties: { treeGuid: "tree-1" } }],
    });
    const scenario = await startGraphScenario({
      scripts: [],
      actors: [guard],
      runtime: {
        behaviourTrees: { "tree-1": {
          name: "Patrol", rootId: "root", blackboardGuid: null,
          nodes: [btNode("root", "sequence", "bt.composite.sequence", ["done"]), btNode("done", "task", "bt.task.succeed")],
        } },
        breakpoints: [{ assetGuid: "tree-1", graphId: BT_DEBUG_GRAPH_ID, nodeId: "done", hitCount: 2 }],
      },
    });
    try {
      await scenario.tick();
      expect(pauses(scenario.commands)).toEqual([]);
      await scenario.tick();
      expect(pauses(scenario.commands)).toEqual([expect.objectContaining({ nodeId: "done", breakpointEvent: "started" })]);
    } finally { scenario.stop(); }
  });
});

describe("Behaviour Tree breakpoints", () => {
  type BtNode = BehaviourTreeDocument["nodes"][number];
  const btNode = (id: string, kind: BtNode["kind"], classId: string, children: string[] = []): BtNode =>
    ({ id, kind, classId, children, decorators: [], services: [], properties: {} });

  it("stop when a tree node fails, naming the tree's component and its actor", async () => {
    const blocked = btNode("blocked", "task", "bt.task.succeed");
    blocked.decorators.push({
      id: "need", classId: "bt.decorator.blackboardIsSet", abortMode: "none", observedKeys: ["target"], properties: { key: "target" },
    });
    const wait = { ...btNode("wait", "task", "bt.task.wait"), properties: { durationMs: 10_000 } };
    const guard = createActor("guard", "Guard", {
      components: [{ id: "bt-1", classId: "BehaviourTreeComponent", properties: { treeGuid: "tree-1" } }],
    });
    const scenario = await startGraphScenario({
      scripts: [],
      actors: [guard],
      runtime: {
        behaviourTrees: { "tree-1": {
          name: "Patrol", rootId: "root", blackboardGuid: null,
          nodes: [btNode("root", "selector", "bt.composite.selector", ["blocked", "wait"]), blocked, wait],
        } },
        breakpoints: [{ assetGuid: "tree-1", graphId: BT_DEBUG_GRAPH_ID, nodeId: "blocked" }],
      },
    });
    try {
      await scenario.tick();
      const component = scenario.runtime.getWorld().getActors().find((actor) => actor.guid === "guard")!.components[0]!;
      expect(pauses(scenario.commands)).toEqual([{
        code: BREAKPOINT_PAUSE_CODE, message: "Breakpoint", assetGuid: "tree-1", graphId: BT_DEBUG_GRAPH_ID,
        nodeId: "blocked", instanceId: component.guid, instanceLabel: "Guard", breakpointEvent: "failed",
      }]);
    } finally { scenario.stop(); }
  });
});

/** A Scene Script or Scene Layer Script that logs "begin" on Begin Play and "tick" every tick. */
function embeddedScript(classId: string, parentClassId: "Scene" | "SceneLayer") {
  return compileClassScript({
    registry,
    classId,
    parentClassId,
    compile: { instrumentExecutionTrace: true },
    graph: {
      id: "event-graph",
      kind: "event",
      nodes: [
        graphNode(registry, "begin", "flow.event.beginPlay"),
        log("logBegin", "begin"),
        graphNode(registry, "tick", "flow.event.tick"),
        log("logTick", "tick"),
      ],
      edges: [wire("begin", "execOut", "logBegin", "execIn"), wire("tick", "execOut", "logTick", "execIn")],
    },
  });
}

describe("Scene Script and Scene Layer Script breakpoints", () => {
  const rosters = (commands: readonly CommandMessage[]) =>
    commands.flatMap((command) => command.type === "debugRoster" ? [command.added] : []);
  const traces = (commands: readonly CommandMessage[]) => commands.filter((command) => command.type === "executionTrace");

  it("stop in a Scene Script on the Scene, which the debugger lists and follows", async () => {
    const classId = sceneAssetClassId("scenario-scene");
    const script = embeddedScript(classId, "Scene");
    const scenario = await startGraphScenario({
      scripts: [script],
      runtime: { breakpoints: [{ assetGuid: script.assetGuid, graphId: "event-graph", nodeId: "logTick" }] },
    });
    try {
      await scenario.tick();
      const scene = scenario.runtime.getWorld().currentScene!;
      expect(pauses(scenario.commands)).toEqual([{
        code: BREAKPOINT_PAUSE_CODE, message: "Breakpoint", assetGuid: script.assetGuid, graphId: "event-graph",
        nodeId: "logTick", entryNodeId: "tick", instanceId: scene.guid, instanceLabel: scene.getVariable("sceneName"),
      }]);
      const target = { kind: "class" as const, classId };
      scenario.runtime.applyDebugObserve(target, null);
      expect(rosters(scenario.commands)).toEqual([[{ id: scene.guid, kind: "scene", label: scene.getVariable("sceneName") }]]);
      // Following the stopped Scene shows the frame it stopped in.
      scenario.runtime.applyDebugObserve(target, scene.guid);
      expect(traces(scenario.commands)).toEqual([expect.objectContaining({
        target, instanceId: scene.guid,
        graphs: [expect.objectContaining({ assetGuid: script.assetGuid, graphId: "event-graph", nodes: ["tick", "logTick"] })],
      })]);
    } finally { scenario.stop(); }
  });

  it("stop in a Scene Layer Script on the first layer to reach the node, and list every instance of the layer", async () => {
    const classId = sceneLayerAssetClassId("overlay");
    const script = embeddedScript(classId, "SceneLayer");
    const scenario = await startGraphScenario({
      scripts: [script],
      sceneLayers: ["overlay", "overlay"],
      runtime: {
        sceneLayerLibrary: { overlay: createDefaultSceneLayer() },
        breakpoints: [{ assetGuid: script.assetGuid, graphId: "event-graph", nodeId: "logTick" }],
      },
    });
    try {
      await scenario.tick();
      const layers = scenario.runtime.getWorld().getSceneLayers();
      expect(layers).toHaveLength(2);
      // Both layers finish the tick; only the first hit is reported.
      expect(scenario.logs("Scenario")).toEqual(["begin", "begin", "tick", "tick"]);
      expect(pauses(scenario.commands)).toEqual([expect.objectContaining({
        assetGuid: script.assetGuid, nodeId: "logTick", instanceId: layers[0]!.guid, instanceLabel: "Scene Layer",
      })]);
      const target = { kind: "class" as const, classId };
      scenario.runtime.applyDebugObserve(target, layers[1]!.guid);
      expect(rosters(scenario.commands)).toEqual([
        layers.map((layer) => ({ id: layer.guid, kind: "sceneLayer", label: "Scene Layer" })),
      ]);
      // A layer created while the debugger watches joins the list.
      scenario.runtime.resume();
      scenario.runtime.applyBreakpoints([]);
      const added = scenario.runtime.getWorld().createSceneLayer({ classId, assetGuid: "overlay", zOrder: 5 });
      await scenario.tick();
      expect(rosters(scenario.commands).at(-1)).toEqual([{ id: added.guid, kind: "sceneLayer", label: "Scene Layer" }]);
      // The followed layer's runs are traced like a Class instance's.
      expect(traces(scenario.commands).at(-1)).toEqual(expect.objectContaining({ target, instanceId: layers[1]!.guid }));
    } finally { scenario.stop(); }
  });
});
