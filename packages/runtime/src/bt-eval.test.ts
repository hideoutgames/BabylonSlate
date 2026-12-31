import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createDefaultBehaviourTree, type BtNode } from "@haptic/behaviour-tree";
import {
  createActor,
  createDefaultSceneLayer,
  createDefaultSceneSettings,
  type SerializedScene,
} from "@haptic/core";
import { followBehaviourTree } from "./behaviour-tree-test-fixtures";
import { createInProcessRuntime } from "./driver";

function aiScene(properties: Record<string, unknown>): SerializedScene {
  return {
    name: "AI",
    viewportMode: "3d",
    settings: createDefaultSceneSettings(),
    folders: [],
    actors: [
      createActor("guard", "Guard", {
        components: [
          {
            id: "bt-1",
            classId: "BehaviourTreeComponent",
            properties,
          },
        ],
      }),
    ],
  };
}

describe("runtime behaviour tree evaluation", () => {
  it("inspects the tree's declared Tag blackboard before its first tick without losing map keys", () => {
    const commands: CommandMessage[] = [];
    const tree = createDefaultBehaviourTree("Tags");
    tree.blackboardGuid = "board";
    const runtime = createInProcessRuntime({
      seed: 1,
      playScene: aiScene({ treeGuid: "tree" }),
      behaviourTrees: { tree },
      blackboards: {
        board: {
          name: "State",
          keys: [
            { name: "Current", type: { kind: "tag" }, defaultValue: 2 },
            { name: "Allowed", type: { kind: "structRef", guid: "engine:TagContainer" }, defaultValue: { Tags: [2, 3] } },
            { name: "History", type: { kind: "array", element: { kind: "tag" } }, defaultValue: [2, 3] },
            { name: "Lookup", type: { kind: "map", key: { kind: "tag" }, value: { kind: "structRef", guid: "engine:TagContainer" } }, defaultValue: new Map([[2, { Tags: [3] }]]) },
          ],
        },
      },
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    runtime.realizePlayWorld();
    runtime.pause();
    runtime.executeConsoleCommand("behaviourtreedebug on");
    expect(commands.filter((command) => command.type === "behaviourTreeSnapshot").at(-1)).toMatchObject({
      trees: [{
        status: "idle",
        blackboard: {
          Current: 2, Allowed: { Tags: [2, 3] }, History: [2, 3],
          Lookup: [{ key: 2, value: { Tags: [3] } }],
        },
        blackboardTypes: {
          Current: "tag", Allowed: "struct:engine:TagContainer", History: "array:tag",
          Lookup: "map:tag=>struct:engine:TagContainer",
        },
      }],
    });
    runtime.stop();
  });

  it("safely inspects cyclic and bigint custom blackboard values without changing runtime values", async () => {
    const commands: CommandMessage[] = [];
    const tree = createDefaultBehaviourTree("Custom Logic");
    tree.nodes.find((node) => node.kind === "task")!.classId = "CustomTask";
    const runtime = createInProcessRuntime({
      seed: 1,
      playScene: aiScene({ treeGuid: "tree-1" }),
      behaviourTrees: { "tree-1": tree },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([{
      assetGuid: "custom-task", classId: "CustomTask", parentClassId: "BTTask",
      source: `export function onBtTick(ctx) {
        const prior = ctx.getBlackboard("cycle");
        if (prior) ctx.setBlackboard("preserved", prior.self === prior && typeof ctx.getBlackboard("large") === "bigint");
        else { const cycle = {}; cycle.self = cycle; ctx.setBlackboard("cycle", cycle); ctx.setBlackboard("large", 5n); }
      }`,
      anchors: [], entryPoints: [{ name: "onBtTick", event: "onBtTick", isAsync: false }],
    }]);
    runtime.start();
    runtime.realizePlayWorld();
    followBehaviourTree(runtime, commands, "tree-1");
    runtime.executeConsoleCommand("behaviourtreedebug on");
    expect(() => runtime.tick()).not.toThrow();
    runtime.tick();
    runtime.executeConsoleCommand("behaviourtreedebug on");
    const snapshot = commands.filter((command) => command.type === "behaviourTreeSnapshot").at(-1);
    expect(snapshot).toMatchObject({ trees: [{ blackboard: { cycle: expect.stringContaining("self"), large: "5n", preserved: true } }] });
    expect(() => JSON.stringify(snapshot)).not.toThrow();
    const graphState = commands.filter((command) => command.type === "btState").at(-1);
    expect(graphState).toMatchObject({ type: "btState", blackboard: { preserved: true } });
    expect(() => JSON.stringify(graphState)).not.toThrow();
    runtime.stop();
  });

  /** Plays a Selector of a task of `classId` and one that logs "next", for a few updates, with what `scripts` log. */
  async function playTask(classId: string, scripts: Array<[classId: string, parentClassId: string, source: string]>, node: Partial<BtNode> = {}): Promise<string[]> {
    const log: string[] = [], tree = createDefaultBehaviourTree("Custom");
    (globalThis as { __bt?: string[] }).__bt = log;
    const task = { ...tree.nodes.find((entry) => entry.kind === "task")!, classId };
    tree.nodes = [{ ...tree.nodes.find((entry) => entry.id === tree.rootId)!, children: ["task", "next"] }, { ...task, id: "task", ...node }, { ...task, id: "next", classId: "Next" }];
    const runtime = createInProcessRuntime({ seed: 1, dt: 0.1, playScene: aiScene({ treeGuid: "tree" }), behaviourTrees: { tree } });
    await runtime.loadScripts([...scripts, ["Next", "BTTask", 'export function onActivate(ctx) { globalThis.__bt.push("next"); }']].map(([id, parentClassId, source]) => ({
      assetGuid: id!, classId: id!, parentClassId: parentClassId!, source: source!, anchors: [],
      entryPoints: [...source!.matchAll(/export function (\w+)/g)].map(([, event]) => ({ name: event!, event: event!, isAsync: false })),
    })));
    runtime.start();
    runtime.realizePlayWorld();
    for (let i = 0; i < 3; i++) runtime.tick();
    runtime.stop();
    return log;
  }
  const logs = (event: string, text = event) => `export function ${event}(ctx) { globalThis.__bt.push("${text}"); }`;

  it.each([
    ["no event", ""], ["On Abort alone", logs("onAbort")], ["a function alone", "export function reload(ctx) { globalThis.__bt.push('reload'); }"],
  ])("fails a custom task that has neither On Activate nor On Tick at once, as Unreal does: %s", async (_what, source) => {
    expect(await playTask("Idle", [["Idle", "BTTask", source]])).toEqual(["next"]);
  });

  it("runs a custom task that has only On Tick until it finishes", async () => {
    expect(await playTask("Ticks", [["Ticks", "BTTask", logs("onBtTick")]])).toEqual(["onBtTick", "onBtTick", "onBtTick"]);
  });

  it("runs the events a custom task, decorator or service inherits from the one it is based on", async () => {
    const base: [string, string, string] = ["Base", "BTTask", `${logs("onActivate", "base")}\n${logs("onBtTick", "base tick")}`];
    expect(await playTask("Child", [base, ["Child", "Base", ""]])).toEqual(["base", "base tick", "base tick", "base tick"]);
    // Its own event stands in for its parent's.
    expect(await playTask("Child", [base, ["Child", "Base", logs("onActivate", "child")]])).toEqual(["child", "base tick", "base tick", "base tick"]);
    const no: [string, string, string] = ["No", "BTDecorator", 'export function onEvaluate(ctx) { ctx.returnCondition?.(false); globalThis.__bt.push("no"); }'];
    expect(await playTask("Base", [base, no, ["StillNo", "No", ""]], { decorators: [{ id: "gate", classId: "StillNo", abort: "none", properties: {} }] as never })).toContain("no");
    const service: [string, string, string] = ["Looks", "BTService", logs("onBtTick", "looks")];
    expect(await playTask("Base", [base, service, ["StillLooks", "Looks", ""]], { services: [{ id: "service", classId: "StillLooks", interval: 100, properties: {} }] as never })).toContain("looks");
  });

  it("does not give a newly spawned tree the completed state of a despawned actor", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      playScene: aiScene({ treeGuid: "tree-1" }),
      behaviourTrees: { "tree-1": createDefaultBehaviourTree("Guard Logic") },
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([{
      assetGuid: "replacement-script", classId: "Replacement", parentClassId: "Actor",
      source: "export function onTick() {}", anchors: [],
      entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
    }]);
    runtime.start();
    runtime.realizePlayWorld();
    runtime.tick();
    runtime.getWorld().destroyActor("guard");
    runtime.tick();
    const replacement = runtime.spawnScriptedActor({ classId: "Replacement", variables: { name: "Replacement" } });
    expect(replacement).not.toBeNull();
    replacement!.attachComponent(runtime.getWorld().createComponent({
      classId: "BehaviourTreeComponent", variables: { treeGuid: "tree-1" },
    }));
    runtime.pause();
    runtime.executeConsoleCommand("behaviourtreedebug on");
    expect(commands.filter((command) => command.type === "behaviourTreeSnapshot").at(-1)).toMatchObject({
      trees: [{ actorName: "Replacement", status: "idle", lastResults: {}, stack: [] }],
    });
    runtime.stop();
  });

  it("opens with the current paused tree, names its actor and nodes, and clears removals", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      playScene: aiScene({ treeGuid: "tree-1" }),
      behaviourTrees: { "tree-1": createDefaultBehaviourTree("Guard Logic") },
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    runtime.realizePlayWorld();
    runtime.tick();
    runtime.pause();
    expect(runtime.executeConsoleCommand("behaviourtreedebug on").success).toBe(true);
    expect(commands).toContainEqual({ type: "setBehaviourTreeDebug", enabled: true });
    const snapshot = commands.find((command) => command.type === "behaviourTreeSnapshot");
    expect(snapshot).toMatchObject({ trees: [{ actorGuid: "guard", actorName: "Guard", treeGuid: "tree-1", treeName: "Guard Logic", status: "success" }] });
    expect(snapshot?.type === "behaviourTreeSnapshot" && snapshot.trees[0]?.nodes.length).toBeGreaterThan(0);
    runtime.getWorld().destroyActor("guard");
    runtime.getWorld().flushPending();
    runtime.executeConsoleCommand("behaviourtreedebug on");
    expect(commands.filter((command) => command.type === "behaviourTreeSnapshot").at(-1)).toEqual({ type: "behaviourTreeSnapshot", trees: [] });
    runtime.executeConsoleCommand("behaviourtreedebug off");
    const count = commands.filter((command) => command.type === "behaviourTreeSnapshot").length;
    runtime.resume();
    runtime.tick();
    expect(commands.filter((command) => command.type === "behaviourTreeSnapshot")).toHaveLength(count);
    runtime.stop();
  });

  it("emits btState from the followed BehaviourTreeComponent and skips identical repeats", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      playScene: aiScene({ treeGuid: "tree-1" }),
      behaviourTrees: { "tree-1": createDefaultBehaviourTree("Guard") },
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    runtime.realizePlayWorld();
    const instanceId = followBehaviourTree(runtime, commands, "tree-1");
    runtime.tick();
    const states = commands.filter((command) => command.type === "btState");
    expect(states).toHaveLength(1);
    expect(states[0]).toMatchObject({
      type: "btState",
      instanceId,
      status: "success",
      btNodeId: null,
    });
    runtime.tick();
    runtime.tick();
    expect(commands.filter((command) => command.type === "btState")).toHaveLength(
      1,
    );
    runtime.stop();
  });

  it("publishes btState for the followed tree only, starting with its current state", () => {
    const commands: CommandMessage[] = [];
    const playScene = aiScene({ treeGuid: "tree-1" });
    playScene.actors.push(createActor("scout", "Scout", {
      components: [{ id: "bt-2", classId: "BehaviourTreeComponent", properties: { treeGuid: "tree-1" } }],
    }));
    const runtime = createInProcessRuntime({
      seed: 1, maxActors: 4, playScene,
      behaviourTrees: { "tree-1": createDefaultBehaviourTree("Guard") },
      onCommand: (command) => commands.push(command),
    });
    const states = () => commands.filter((command) => command.type === "btState");
    runtime.start();
    runtime.realizePlayWorld();
    runtime.tick();
    runtime.tick();
    expect(states()).toEqual([]);

    // A paused session has no next tick to publish on.
    runtime.pause();
    const guard = followBehaviourTree(runtime, commands, "tree-1", 0);
    expect(states()).toEqual([expect.objectContaining({ instanceId: guard, status: "success", btNodeId: null })]);
    runtime.applyDebugObserve({ kind: "behaviourTree", assetGuid: "tree-1" }, guard);
    expect(states()).toHaveLength(1);

    // Following the other tree starts it with its own state, and stops sending the first.
    const scout = followBehaviourTree(runtime, commands, "tree-1", 1);
    expect(scout).not.toBe(guard);
    expect(states().map((state) => state.type === "btState" ? state.instanceId : null)).toEqual([guard, scout]);
    expect(new Set(states().map((state) => state.type === "btState" ? state.slotId : null)).size).toBe(2);
    runtime.stop();
  });

  it("stops publishing btState when the follow ends and sends the current state when it resumes", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, maxActors: 4, dt: 0.1,
      playScene: aiScene({ treeGuid: "tree-1" }),
      behaviourTrees: { "tree-1": { name: "Wait", rootId: "wait", blackboardGuid: null, nodes: [{
        id: "wait", kind: "task", classId: "bt.task.wait", children: [], decorators: [], services: [],
        properties: { durationMs: 500 },
      }] } },
      onCommand: (command) => commands.push(command),
    });
    const states = () => commands.filter((command) => command.type === "btState");
    runtime.start();
    runtime.realizePlayWorld();
    followBehaviourTree(runtime, commands, "tree-1");
    runtime.tick();
    expect(states()).toEqual([expect.objectContaining({ status: "running", btNodeId: "wait" })]);

    // The 500 ms wait finishes on the fifth tick, before the tree restarts.
    runtime.applyDebugObserve(null, null);
    for (let i = 0; i < 4; i += 1) runtime.tick();
    expect(states()).toHaveLength(1);

    followBehaviourTree(runtime, commands, "tree-1");
    expect(states()).toHaveLength(2);
    expect(states().at(-1)).toMatchObject({ status: "success", btNodeId: null });
    runtime.stop();
  });

  it("ticks a tree attached to a running actor after earlier ticks", () => {
    const commands: CommandMessage[] = [];
    const playScene = aiScene({ treeGuid: "tree-1" });
    playScene.actors.push(createActor("late", "Late"));
    const runtime = createInProcessRuntime({
      seed: 1, playScene,
      behaviourTrees: { "tree-1": createDefaultBehaviourTree("Guard") },
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    runtime.realizePlayWorld();
    followBehaviourTree(runtime, commands, "tree-1");
    runtime.tick();
    runtime.tick();
    expect(commands.filter((command) => command.type === "btState")).toHaveLength(1);
    const world = runtime.getWorld();
    world.findActor("late")!.attachComponent(world.createComponent({
      classId: "BehaviourTreeComponent", variables: { treeGuid: "tree-1" },
    }));
    runtime.tick();
    // The late tree joins the roster, and evaluates once followed.
    followBehaviourTree(runtime, commands, "tree-1", 1);
    runtime.tick();
    const states = commands.filter((command) => command.type === "btState");
    expect(states).toHaveLength(2);
    expect(states[1]!.slotId).not.toBe(states[0]!.slotId);
    expect(states[1]).toMatchObject({ status: "success" });
    runtime.stop();
  });

  it("reports a missing tree once per reason, naming the actor and grouped under its Scene", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      playSceneGuid: "scene-x",
      playScene: aiScene({}),
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    runtime.realizePlayWorld();
    runtime.tick();
    runtime.tick();
    runtime.getWorld().findActor("guard")!.components
      .find((component) => component.classId === "BehaviourTreeComponent")!
      .setVariable("treeGuid", "absent");
    runtime.tick();
    runtime.tick();
    const emitted = commands.flatMap((command) =>
      command.type === "diagnostic" && command.code === "bt.missing_tree" ? [command] : []);
    // The Session Report groups and opens an entry by `assetGuid`: the Scene that holds the actor.
    expect(emitted.map((diagnostic) => [diagnostic.assetGuid, diagnostic.severity])).toEqual([
      ["scene-x", "error"], ["scene-x", "error"],
    ]);
    const [unset, unloaded] = emitted.map((diagnostic) => diagnostic.message);
    // By the actor's name and the component's, never the tree's guid.
    expect(unset).toBe('Behaviour Tree component on "Guard" has no Behaviour Tree set, so the actor has no AI. Choose one on the component.');
    expect(unloaded).toBe('Behaviour Tree component on "Guard" uses a Behaviour Tree that is no longer in the project, so the actor has no AI. Choose another Behaviour Tree on the component.');
    // The report keeps one entry per reason (code, asset and, with no node, message), each with the same source.
    expect(runtime.getDiagnostics().entries().filter((entry) => entry.code === "bt.missing_tree")
      .map((entry) => [entry.assetGuid, entry.message])).toEqual([["scene-x", unset], ["scene-x", unloaded]]);
    runtime.stop();
  });

  it("does not report a tree missing while the actor's own Class load may still bring it, and reports it once that has settled without it", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, maxActors: 4, playSceneGuid: "scene-x", playScene: { ...aiScene({}), actors: [] },
      classAssetGuids: { Guard: "guard-class", Spawner: "spawner-class" }, onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([{ classId: "Guard", parentClassId: "Actor", assetGuid: "guard-class", anchors: [], source: "", entryPoints: [],
      components: [{ id: "ai", classId: "BehaviourTreeComponent", properties: { treeGuid: "late" } }] },
    { classId: "Spawner", parentClassId: "Actor", assetGuid: "spawner-class", anchors: [], source: 'export function begin(ctx) { ctx.spawnActorAsync("Guard"); }',
      entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }] }]);
    // Another load holds the Class, so the Guard spawns at once and asks for a hold of its own.
    runtime.setAssetLoadStates([{ guid: "guard-class", state: "ready" }]);
    await runtime.realizePlayWorld();
    runtime.start();
    const missing = () => commands.filter((command) => command.type === "diagnostic" && command.code === "bt.missing_tree").length;
    runtime.spawnScriptedActor({ classId: "Spawner" });
    runtime.tick();
    runtime.tick();
    const guard = runtime.getWorld().getActors().find((actor) => actor.classId === "Guard")!;
    expect(guard.components.some((component) => component.classId === "BehaviourTreeComponent")).toBe(true);
    expect(missing()).toBe(0);
    const [request] = commands.flatMap((command) => command.type === "assetPreload" && command.ownerId === guard.guid ? [command] : []);
    expect(request!.assetGuids).toEqual(["guard-class"]);
    runtime.notifyAssetPreloadResult({ preloadId: request!.preloadId, success: true });
    runtime.tick();
    expect(missing()).toBe(1);
    runtime.stop();
  });

  it("groups a Scene Layer actor's missing tree under the Scene Layer asset", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      playSceneGuid: "scene-x",
      playScene: { ...aiScene({}), actors: [] },
      sceneLayerLibrary: {
        hud: {
          ...createDefaultSceneLayer(),
          name: "HUD",
          actors: [createActor("watcher", "Watcher", {
            components: [{ id: "bt-1", classId: "BehaviourTreeComponent", properties: {} }],
          })],
        },
      },
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    await runtime.realizePlayWorld();
    runtime.createSceneLayer("hud");
    runtime.tick();
    runtime.tick();
    const emitted = commands.flatMap((command) =>
      command.type === "diagnostic" && command.code === "bt.missing_tree" ? [command] : []);
    expect(emitted.map((diagnostic) => diagnostic.assetGuid)).toEqual(["hud"]);
    expect(emitted[0]!.message).toContain('"Watcher"');
    runtime.stop();
  });

  it("records the BT stack and node memory in trace frames", () => {
    const waitTree = {
      name: "Wait",
      rootId: "wait",
      blackboardGuid: null,
      nodes: [
        {
          id: "wait",
          kind: "task" as const,
          classId: "bt.task.wait",
          children: [],
          decorators: [],
          services: [],
          properties: { durationMs: 1000 },
        },
      ],
    };
    const options = {
      seed: 1,
      maxActors: 4,
      playScene: aiScene({ treeGuid: "tree-1" }),
      behaviourTrees: { "tree-1": waitTree },
      dt: 0.1,
    };
    const recorded = createInProcessRuntime(options);
    recorded.start();
    recorded.realizePlayWorld();
    recorded.executeConsoleCommand("snapshot start");
    recorded.tick();
    recorded.tick();
    recorded.executeConsoleCommand("snapshot stop");
    const payload = recorded.stopTrace();
    const last = payload?.frames.at(-1)?.bt?.[0];
    expect(last?.btNodeId).toBe("wait");
    expect(last?.stack.some((frame) => frame.nodeId === "wait")).toBe(true);
    const elapsed = Number(last?.nodeMemory?.wait?.elapsedMs ?? 0);
    expect(elapsed).toBeGreaterThan(100);
    recorded.stop();
  });

  it("Play Sound fails when the Audio guid is missing from the Play library", () => {
    const tree = {
      name: "Sound",
      rootId: "sound",
      blackboardGuid: null,
      nodes: [
        {
          id: "sound",
          kind: "task" as const,
          classId: "bt.task.playSound",
          children: [],
          decorators: [],
          services: [],
          properties: { audioAssetGuid: "missing" },
        },
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 4,
      playScene: aiScene({ treeGuid: "tree-1" }),
      behaviourTrees: { "tree-1": tree },
      audioAssetGuids: ["audio-1"],
      onCommand: (command) => commands.push(command),
    });
    runtime.start();
    runtime.realizePlayWorld();
    followBehaviourTree(runtime, commands, "tree-1");
    runtime.tick();
    expect(commands.filter((command) => command.type === "playSound")).toEqual([]);
    expect(commands.filter((command) => command.type === "btState").at(-1)).toMatchObject({
      status: "failure",
    });
    runtime.stop();
  });
});
