import { describe, expect, it, vi } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultSceneSettings, quaternionToEulerDegrees, type SerializedScene } from "@haptic/core";
import { stepBehaviourTree, type BehaviourTreeDocument, type BlackboardDocument } from "@haptic/behaviour-tree";
import { followBehaviourTree } from "./behaviour-tree-test-fixtures";
import { createInProcessRuntime } from "./driver";
import type { ScriptHost } from "./script-host";

vi.mock("@haptic/behaviour-tree", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@haptic/behaviour-tree")>();
  return { ...actual, stepBehaviourTree: vi.fn(actual.stepBehaviourTree) };
});

type BtNode = BehaviourTreeDocument["nodes"][number];

const task = (id: string, classId: string, properties: Record<string, unknown> = {}): BtNode =>
  ({ id, kind: "task", classId, children: [], decorators: [], services: [], properties });
const sequence = (children: string[]): BtNode =>
  ({ id: "root", kind: "sequence", classId: "bt.composite.sequence", children, decorators: [], services: [], properties: {} });
const board = (name: string, defaultValue: string[]): BlackboardDocument =>
  ({ name, keys: [{ name: "items", type: { kind: "array", element: { kind: "string" } }, defaultValue }] });

function guardScene(): SerializedScene {
  return {
    name: "AI", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [],
    actors: [createActor("guard", "Guard", {
      components: [{ id: "bt-1", classId: "BehaviourTreeComponent", properties: { treeGuid: "tree-1" } }],
    })],
  };
}

const btStates = (commands: readonly CommandMessage[]) =>
  commands.flatMap((command) => command.type === "btState" ? [command] : []);

describe("BehaviourTreeRuntime", () => {
  it.each([
    ["the actor's slot is released", (runtime: ReturnType<typeof createInProcessRuntime>) => {
      runtime.getWorld().destroyActor("guard");
    }],
    // A dropped tree has no nodes left to abort, but the voices it started still stop.
    ["the source catalog drops the running tree", (runtime: ReturnType<typeof createInProcessRuntime>) => {
      runtime.registerSceneContent({ assetGuids: [] });
    }],
  ] as const)("stops every Play Sound voice the tree started when %s", (_how, remove) => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, maxActors: 4, playScene: guardScene(),
      behaviourTrees: { "tree-1": { name: "Host", rootId: "root", blackboardGuid: null, nodes: [
        sequence(["first", "second", "wait"]),
        task("first", "bt.task.playSound", { audioAssetGuid: "audio-1" }),
        task("second", "bt.task.playSound", { audioAssetGuid: "audio-1" }),
        task("wait", "bt.task.wait", { durationMs: 2000 }),
      ] } },
      audioAssetGuids: ["audio-1"],
      onCommand: (command) => commands.push(command),
    });
    try {
      runtime.start();
      runtime.realizePlayWorld();
      runtime.tick();
      expect(commands.flatMap((command) => command.type === "playSound" ? [command.voiceId] : []))
        .toEqual(["bt:guard:first", "bt:guard:second"]);

      commands.length = 0;
      remove(runtime);
      runtime.tick();
      expect(commands.filter((command) => command.type === "stopSound")).toEqual([
        { type: "stopSound", voiceId: "bt:guard:first" },
        { type: "stopSound", voiceId: "bt:guard:second" },
      ]);
    } finally { runtime.stop(); }
  });

  it("aborts the old tree and starts a replacement tree at its root with its own Blackboard defaults", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, maxActors: 4, dt: 0.1, playScene: guardScene(),
      behaviourTrees: {
        "tree-1": { name: "Old", rootId: "root", blackboardGuid: "board-1", nodes: [
          sequence(["push", "sound", "wait"]),
          task("push", "BTTask_Push"),
          task("sound", "bt.task.playSound", { audioAssetGuid: "audio-1" }),
          task("wait", "bt.task.wait", { durationMs: 2000 }),
        ] },
        "tree-2": { name: "New", rootId: "idle", blackboardGuid: "board-2", nodes: [task("idle", "bt.task.wait", { durationMs: 2000 })] },
      },
      blackboards: { "board-1": board("One", []), "board-2": board("Two", ["fresh"]) },
      audioAssetGuids: ["audio-1"],
      onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([{ assetGuid: "push", classId: "BTTask_Push", anchors: [],
        source: 'export function activate(ctx) { ctx.getBlackboard("items").push("pushed"); ctx.btFinish("success"); }',
        entryPoints: [{ name: "activate", event: "onActivate", isAsync: false }] }]);
      runtime.start();
      runtime.realizePlayWorld();
      followBehaviourTree(runtime, commands, "tree-1");
      runtime.tick();
      expect(btStates(commands).at(-1)).toMatchObject({ btNodeId: "wait", blackboard: { items: ["pushed"] } });

      const tree = runtime.getWorld().findActor("guard")!.components
        .find((component) => component.classId === "BehaviourTreeComponent")!;
      commands.length = 0;
      tree.setVariable("treeGuid", "tree-2");
      runtime.tick();
      expect(commands.filter((command) => command.type === "stopSound")).toEqual([
        { type: "stopSound", voiceId: "bt:guard:sound" },
      ]);
      expect(btStates(commands).at(-1)).toMatchObject({ btNodeId: "idle", blackboard: { items: ["fresh"] } });

      // Running the first tree again starts from its authored default, which the earlier push left untouched.
      commands.length = 0;
      tree.setVariable("treeGuid", "tree-1");
      runtime.tick();
      expect(btStates(commands).at(-1)).toMatchObject({ btNodeId: "wait", blackboard: { items: ["pushed"] } });

      // Pointing the component at a tree that is not loaded aborts the running tree too.
      commands.length = 0;
      tree.setVariable("treeGuid", "missing");
      runtime.tick();
      expect(commands.filter((command) => command.type === "stopSound")).toEqual([
        { type: "stopSound", voiceId: "bt:guard:sound" },
      ]);
    } finally { runtime.stop(); }
  });

  it("publishes a Blackboard when a task replaces or edits a value in place, and nothing while it is unchanged", { timeout: 10_000 }, async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, maxActors: 4, dt: 0.1, playScene: guardScene(),
      behaviourTrees: { "tree-1": { name: "Edit", rootId: "edit", blackboardGuid: "board-1", nodes: [task("edit", "BTTask_Edit")] } },
      blackboards: { "board-1": { name: "Edits", keys: [
        { name: "list", type: { kind: "array", element: { kind: "string" } }, defaultValue: ["a"] },
        { name: "nested", type: { kind: "objectRef", classId: "Object" }, defaultValue: { hits: 0, tags: ["a"] } },
        { name: "lookup", type: { kind: "map", key: { kind: "string" }, value: { kind: "string" } }, defaultValue: new Map([["a", 1]]) },
      ] } },
      onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([{ assetGuid: "edit", classId: "BTTask_Edit", anchors: [],
        source: `export function onBtTick(ctx) {
          const step = ctx.self.getVariable("step");
          if (step === "push") ctx.getBlackboard("list").push("b");
          if (step === "deep") ctx.getBlackboard("nested").tags[0] = "changed";
          if (step === "reference") ctx.setBlackboard("target", ctx.self);
          if (step === "loop") { const loop = {}; loop.self = loop; ctx.setBlackboard("loop", loop); }
          if (step === "fanout") { const node = {}; node.self = node; node.other = node; ctx.setBlackboard("fanout", node); }
          if (step === "parents") {
            const root = { children: [] };
            for (const name of ["x", "y"]) root.children.push({ name, parent: root, siblings: root.children });
            ctx.setBlackboard("tree", root);
          }
          if (step === "map-edit") ctx.getBlackboard("lookup").set("a", 2);
        }`,
        entryPoints: [{ name: "onBtTick", event: "onBtTick", isAsync: false }] }]);
      runtime.start();
      runtime.realizePlayWorld();
      followBehaviourTree(runtime, commands, "tree-1");
      const guard = runtime.getWorld().findActor("guard")!;
      const published = () => btStates(commands).length;
      /** Runs one tick doing `step` and returns the Blackboard published by it, if any. */
      const tickWith = (step: string) => {
        const before = published();
        guard.setVariable("step", step);
        runtime.tick();
        return published() > before ? btStates(commands).at(-1)!.blackboard : undefined;
      };
      expect(tickWith("none")).toEqual({ list: ["a"], nested: { hits: 0, tags: ["a"] }, lookup: { a: 1 } });
      expect(tickWith("none")).toBeUndefined();
      expect(tickWith("push")).toMatchObject({ list: ["a", "b"] });
      expect(tickWith("none")).toBeUndefined();
      expect(tickWith("deep")).toMatchObject({ nested: { tags: ["changed"] } });
      expect(tickWith("none")).toBeUndefined();
      expect(tickWith("reference")).toMatchObject({ target: { guid: "guard" } });
      expect(tickWith("none")).toBeUndefined();
      expect(tickWith("loop")).toMatchObject({ loop: expect.stringContaining("self") });
      expect(tickWith("none")).toBeUndefined();
      // Several back-references per node would take exponentially many steps to copy.
      expect(tickWith("fanout")).toMatchObject({ fanout: expect.any(String) });
      expect(tickWith("none")).toBeUndefined();
      expect(tickWith("parents")).toMatchObject({ tree: expect.any(String) });
      expect(tickWith("none")).toBeUndefined();
      expect(tickWith("map-edit")).toMatchObject({ lookup: { a: 2 } });
      expect(tickWith("none")).toBeUndefined();
    } finally { runtime.stop(); }
  });

  it("reuses a slot's evaluator hosts across ticks, and an abort reports the step of the tick that aborts", async () => {
    const commands: CommandMessage[] = [];
    const hold = { ...task("hold", "BTTask_Hold"), decorators: [{
      id: "limit", classId: "bt.decorator.timeLimit", abortMode: "none" as const, properties: { durationMs: 150 },
    }] };
    const runtime = createInProcessRuntime({
      seed: 1, maxActors: 4, dt: 0.1, playScene: guardScene(),
      behaviourTrees: { "tree-1": { name: "Hold", rootId: "hold", blackboardGuid: null, nodes: [hold] } },
      onCommand: (command) => commands.push(command),
    });
    const evaluate = vi.mocked(stepBehaviourTree);
    try {
      await runtime.loadScripts([{ assetGuid: "hold", classId: "BTTask_Hold", anchors: [],
        source: `export function onBtTick(ctx) {}
export function onAbort(ctx) { ctx.log("log", "Probe", "abort " + ctx.deltaSeconds); }`,
        entryPoints: [{ name: "onBtTick", event: "onBtTick", isAsync: false }, { name: "onAbort", event: "onAbort", isAsync: false }] }]);
      runtime.start();
      runtime.realizePlayWorld();
      evaluate.mockClear();
      runtime.tick();
      // Tick 2 runs at twice the step; its Time Limit abort reports that step, not the step the hosts were made in.
      expect(runtime.executeConsoleCommand("slomo 2").success).toBe(true);
      runtime.tick();
      expect(commands.flatMap((command) => command.type === "log" && command.category === "Probe" ? [command.message] : []))
        .toEqual(["abort 0.2"]);
      const [first, second] = evaluate.mock.calls.map((call) => call[3]!);
      expect(evaluate).toHaveBeenCalledTimes(2);
      expect(second!.host).toBe(first!.host);
      expect(second!.decoratorHost).toBe(first!.decoratorHost);
      expect(second!.serviceHost).toBe(first!.serviceHost);
    } finally { runtime.stop(); }
  });

  it("runs a custom Task's On Tick only until the task finishes, whether On Activate or a later step finished it", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, maxActors: 4, dt: 0.1, playScene: guardScene(),
      behaviourTrees: { "tree-1": { name: "Finish", rootId: "root", blackboardGuid: null, nodes: [
        sequence(["now", "later", "wait"]), task("now", "BTTask_Now"), task("later", "BTTask_Later"), task("wait", "bt.task.wait", { durationMs: 60_000 }),
      ] } },
      onCommand: (command) => commands.push(command),
    });
    const entryPoints = [{ name: "onActivate", event: "onActivate", isAsync: false }, { name: "onBtTick", event: "onBtTick", isAsync: false }];
    try {
      await runtime.loadScripts([
        // On Tick would turn the finished task into a failure, which ends the Sequence.
        { assetGuid: "now", classId: "BTTask_Now", anchors: [], entryPoints, source: `export function onActivate(ctx) { ctx.btFinish("success"); }
export function onBtTick(ctx) { ctx.log("log", "Probe", "now ticks"); ctx.btFinish("failure"); }` },
        { assetGuid: "later", classId: "BTTask_Later", anchors: [], entryPoints: [{ ...entryPoints[0]!, isAsync: true }, entryPoints[1]!],
          source: `export async function onActivate(ctx) { await ctx.delay(0.15); ctx.log("log", "Probe", "later finishes"); ctx.btFinish("success"); }
export function onBtTick(ctx) { ctx.log("log", "Probe", "later ticks"); }` },
      ]);
      runtime.start();
      runtime.realizePlayWorld();
      followBehaviourTree(runtime, commands, "tree-1");
      for (let i = 0; i < 6; i += 1) {
        runtime.tick();
        await Promise.resolve();
      }
      const probes = commands.flatMap((command) => command.type === "log" && command.category === "Probe" ? [command.message] : []);
      expect(probes).toContain("later ticks");
      expect(probes).not.toContain("now ticks");
      expect(probes.at(-1)).toBe("later finishes");
      expect(btStates(commands).at(-1)).toMatchObject({ btNodeId: "wait" });
    } finally { runtime.stop(); }
  });

  it("keeps a Task's first Finish Execute when its graph reaches a second", async () => {
    const runtime = createInProcessRuntime({
      seed: 1, maxActors: 4, dt: 0.1, playScene: guardScene(),
      behaviourTrees: { "tree-1": { name: "Twice", rootId: "twice", blackboardGuid: null, nodes: [task("twice", "BTTask_Twice")] } },
      onCommand: () => {},
    });
    try {
      await runtime.loadScripts([{ assetGuid: "twice", classId: "BTTask_Twice", anchors: [],
        source: `export function onActivate(ctx) { ctx.btFinish("success"); ctx.btFinish("failure"); }`,
        entryPoints: [{ name: "onActivate", event: "onActivate", isAsync: false }] }]);
      runtime.start();
      runtime.realizePlayWorld();
      const evaluate = vi.mocked(stepBehaviourTree);
      evaluate.mockClear();
      runtime.tick();
      expect(evaluate.mock.results[0]!.value).toMatchObject({ status: "success" });
    } finally { runtime.stop(); }
  });

  it("runs no On Abort for a looped Task between two runs when the component changes its tree", async () => {
    const commands: CommandMessage[] = [];
    const looped = { ...task("looped", "BTTask_Quick"), decorators: [{
      id: "loop", classId: "bt.decorator.loop", abortMode: "none" as const, properties: { numLoops: 0 },
    }] };
    const parallel: BtNode = { ...sequence(["looped", "busy"]), kind: "parallel", classId: "bt.composite.parallel" };
    const runtime = createInProcessRuntime({
      seed: 1, maxActors: 4, dt: 0.1, playScene: guardScene(),
      behaviourTrees: { "tree-1": { name: "Both", rootId: "root", blackboardGuid: null, nodes: [parallel, looped, task("busy", "BTTask_Busy")] } },
      onCommand: (command) => commands.push(command),
    });
    const entryPoints = [{ name: "onActivate", event: "onActivate", isAsync: false }, { name: "onAbort", event: "onAbort", isAsync: false }];
    try {
      await runtime.loadScripts([
        { assetGuid: "quick", classId: "BTTask_Quick", anchors: [], entryPoints, source: `export function onActivate(ctx) { ctx.btFinish("success"); }
export function onAbort(ctx) { ctx.log("log", "Probe", "quick aborted"); }` },
        { assetGuid: "busy", classId: "BTTask_Busy", anchors: [], entryPoints, source: `export function onActivate(ctx) {}
export function onAbort(ctx) { ctx.log("log", "Probe", "busy aborted"); }` },
      ]);
      runtime.start();
      runtime.realizePlayWorld();
      runtime.tick();
      runtime.tick();
      runtime.getWorld().findActor("guard")!.components.find((entry) => entry.classId === "BehaviourTreeComponent")!.setVariable("treeGuid", "");
      runtime.tick();
      expect(commands.flatMap((command) => command.type === "log" && command.category === "Probe" ? [command.message] : [])).toEqual(["busy aborted"]);
    } finally { runtime.stop(); }
  });

  it("ends a custom Task's Global Event registration, which holds its actor, when the actor is destroyed", async () => {
    const runtime = createInProcessRuntime({
      seed: 1, maxActors: 4, playScene: guardScene(),
      behaviourTrees: { "tree-1": { name: "Hold", rootId: "hold", blackboardGuid: null, nodes: [task("hold", "BTTask_Hold")] } },
    });
    const receivers = () => (runtime as unknown as { scriptHost: ScriptHost }).scriptHost.globalEventReceivers()
      .filter((receiver) => receiver.classId === "BTTask_Hold").map((receiver) => receiver.self?.guid);
    try {
      await runtime.loadScripts([{ assetGuid: "hold", classId: "BTTask_Hold", anchors: [], source: "export function onBtTick(ctx) {}",
        entryPoints: [{ name: "onBtTick", event: "onBtTick", isAsync: false }] }]);
      runtime.start();
      runtime.realizePlayWorld();
      runtime.tick();
      expect(receivers()).toEqual(["guard"]);
      runtime.getWorld().destroyActor("guard");
      runtime.tick();
      runtime.tick();
      expect(receivers()).toEqual([]);
    } finally { runtime.stop(); }
  });

  it("Blackboard Is Set reads a destroyed actor as unset, so a branch that needs its target aborts", () => {
    const commands: CommandMessage[] = [];
    const scene = guardScene();
    scene.actors.push(createActor("target", "Target"));
    const attack = task("attack", "bt.task.wait", { durationMs: 60_000 });
    attack.decorators.push({ id: "has-target", classId: "bt.decorator.blackboardIsSet", abortMode: "self", properties: { key: "target" } });
    const runtime = createInProcessRuntime({
      seed: 1, maxActors: 4, dt: 0.1, playScene: scene,
      behaviourTrees: { "tree-1": { name: "Attack", rootId: "root", blackboardGuid: "board-1", nodes: [sequence(["attack"]), attack] } },
      blackboards: { "board-1": { name: "Targets", keys: [{ name: "target", type: { kind: "objectRef", classId: "Actor" } }] } },
      onCommand: (command) => commands.push(command),
    });
    try {
      runtime.start();
      runtime.realizePlayWorld();
      followBehaviourTree(runtime, commands, "tree-1");
      const world = runtime.getWorld();
      const component = world.findActor("guard")!.components.find((entry) => entry.classId === "BehaviourTreeComponent")!;
      (runtime as unknown as { behaviourTrees: { setBlackboardValue(component: unknown, key: string, value: unknown): void } })
        .behaviourTrees.setBlackboardValue(component, "target", world.findActor("target")!);
      runtime.tick();
      expect(btStates(commands).at(-1)).toMatchObject({ btNodeId: "attack" });

      world.destroyActor("target");
      runtime.tick();
      runtime.tick();
      expect(btStates(commands).at(-1)).toMatchObject({ btNodeId: null, status: "failure" });
    } finally { runtime.stop(); }
  });

  it("Rotate to Face turns a dynamic physics body so the next step keeps the new heading", async () => {
    const scene = guardScene();
    scene.actors[0]!.components.push(
      { id: "body", classId: "RigidBodyComponent", properties: { motionType: "dynamic", mass: 1, gravityScale: 0 } },
      { id: "col", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } } } },
    );
    const runtime = createInProcessRuntime({
      seed: 1, maxActors: 4, preferSoftwarePhysics: true, playScene: scene,
      behaviourTrees: { "tree-1": { name: "Face", rootId: "root", blackboardGuid: null, nodes: [
        sequence(["face", "wait"]),
        task("face", "bt.task.rotateToFace", { target: { x: 1, y: 0, z: 0 } }),
        task("wait", "bt.task.wait", { durationMs: 2000 }),
      ] } },
    });
    try {
      await runtime.realizePlayWorld();
      runtime.start();
      runtime.tick();
      runtime.tick();
      const { rotation } = runtime.getWorld().findActor("guard")!.transform;
      expect(quaternionToEulerDegrees([rotation.x, rotation.y, rotation.z, rotation.w])[1]).toBeCloseTo(90, 3);
    } finally { runtime.stop(); }
  });

  it("isolates cached task, service, and decorator blackboard bindings across latent aborts and tree resets", async () => {
    const commands: CommandMessage[] = [];
    const latentNode: BtNode = {
      ...task("latent", "BTTask_Latent"),
      decorators: [{ id: "gate", classId: "BTDecorator_Allow", abortMode: "none", properties: {} }],
      services: [{ id: "svc", classId: "BTService_Count", intervalMs: 50, randomDeviationMs: 0, properties: {} }],
    };
    const waitNode: BtNode = {
      ...task("wait", "bt.task.wait", { durationMs: 2000 }),
      services: [{ id: "svc2", classId: "BTService_Count", intervalMs: 50, randomDeviationMs: 0, properties: {} }],
    };
    const runtime = createInProcessRuntime({
      seed: 1, maxActors: 4, dt: 0.1, playScene: guardScene(),
      behaviourTrees: {
        "tree-1": { name: "Latent", rootId: "latent", blackboardGuid: "board-1", nodes: [latentNode] },
        "tree-2": { name: "Fresh", rootId: "wait", blackboardGuid: "board-2", nodes: [waitNode] },
      },
      blackboards: {
        "board-1": {
          name: "One",
          keys: [
            { name: "tag", type: { kind: "string" }, defaultValue: "init-1" },
            { name: "ticks", type: { kind: "int" }, defaultValue: 0 },
          ],
        },
        "board-2": {
          name: "Two",
          keys: [
            { name: "tag", type: { kind: "string" }, defaultValue: "init-2" },
            { name: "ticks", type: { kind: "int" }, defaultValue: 0 },
          ],
        },
      },
      onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([
        {
          assetGuid: "latent-task", classId: "BTTask_Latent", anchors: [],
          source: `export async function onActivate(ctx) {
            ctx.setBlackboard("tag", "started");
            await ctx.delay(0.15);
            ctx.setBlackboard("tag", "completed");
            ctx.btFinish("success");
          }`,
          entryPoints: [{ name: "onActivate", event: "onActivate", isAsync: true }],
        },
        {
          assetGuid: "count-service", classId: "BTService_Count", anchors: [],
          source: `export function onBtTick(ctx) {
            ctx.setBlackboard("ticks", Number(ctx.getBlackboard("ticks") ?? 0) + 1);
          }`,
          entryPoints: [{ name: "onBtTick", event: "onBtTick", isAsync: false }],
        },
        {
          assetGuid: "allow-decorator", classId: "BTDecorator_Allow", anchors: [],
          source: `export function onEvaluate(ctx) {
            ctx.btEvaluate(typeof ctx.getBlackboard("tag") === "string");
          }`,
          entryPoints: [{ name: "onEvaluate", event: "onEvaluate", isAsync: false }],
        },
      ]);
      runtime.start();
      runtime.realizePlayWorld();
      followBehaviourTree(runtime, commands, "tree-1");

      // Tick 1: tree-1 activates latent task and service ticks on board-1.
      runtime.tick();
      expect(btStates(commands).at(-1)).toMatchObject({
        status: "running",
        blackboard: { tag: "started", ticks: 1 },
      });

      // Switch to tree-2 before the 0.15s delay completes; cached service extras must rebind to board-2,
      // and the cancelled tree-1 continuation must not pollute board-2.
      const comp = runtime.getWorld().findActor("guard")!.components
        .find((component) => component.classId === "BehaviourTreeComponent")!;
      comp.setVariable("treeGuid", "tree-2");
      followBehaviourTree(runtime, commands, "tree-2");
      runtime.tick();
      runtime.tick();
      await Promise.resolve();
      runtime.tick();
      expect(btStates(commands).at(-1)).toMatchObject({
        status: "running",
        blackboard: { tag: "init-2", ticks: 3 },
      });

      // Switch back to tree-1 and let the latent task run uninterrupted to completion.
      comp.setVariable("treeGuid", "tree-1");
      followBehaviourTree(runtime, commands, "tree-1");
      for (let i = 0; i < 4; i += 1) {
        runtime.tick();
        await Promise.resolve();
      }
      expect(btStates(commands)).toContainEqual(expect.objectContaining({
        status: "success",
        blackboard: expect.objectContaining({ tag: "completed" }),
      }));
    } finally { runtime.stop(); }
  });
});
