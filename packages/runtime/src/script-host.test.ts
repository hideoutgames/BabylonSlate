import { describe, expect, it, vi } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { GameInstance } from "@haptic/object-model";
import { interfaceHandlerKey } from "@haptic/object-model";
import { createActor, createDefaultSceneSettings, createMeshComponent } from "@haptic/core";
import {
  compileGraph,
  FLOAT,
  VEC2,
  VEC3,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import { createRuntimeFromLoad } from "./play-load";
import type { CompiledScript } from "./script-host";

function node(
  registry: NodeRegistry,
  id: string,
  typeId: string,
  properties: Record<string, unknown> = {},
): GraphNode {
  const def = registry.get(typeId);
  if (!def) throw new Error(`missing node definition ${typeId}`);
  return {
    id,
    typeId,
    position: { x: 0, y: 0 },
    pins: def.pins(properties),
    properties,
  };
}

function edge(
  id: string,
  sourceNodeId: string,
  sourcePinId: string,
  targetNodeId: string,
  targetPinId: string,
) {
  return { id, sourceNodeId, sourcePinId, targetNodeId, targetPinId };
}

/**
 * Event Tick → ExecuteScript (advance x by dt) → Set Actor Location → Log.
 * Mirrors the smallest actor a user can script in the editor.
 */
function movingActorGraph(registry: NodeRegistry): LogicGraph {
  const jsProps = {
    inputs: [{ name: "dt", type: FLOAT }],
    outputs: [{ name: "location", type: VEC3 }],
    body: "location = { x: dt * 10, y: 1, z: 0 };",
  };
  return {
    id: "event-graph",
    kind: "event",
    nodes: [
      node(registry, "tick", "flow.event.tick"),
      node(registry, "js", "debug.executeScript", jsProps),
      node(registry, "move", "transform.setLocation"),
      node(registry, "self", "actor.getSelf"),
      node(registry, "log", "debug.log", { category: "Script" }),
    ],
    edges: [
      edge("e1", "tick", "execOut", "js", "execIn"),
      edge("e2", "tick", "deltaSeconds", "js", "in_dt"),
      edge("e3", "js", "execOut", "move", "execIn"),
      edge("e4", "js", "out_location", "move", "location"),
      edge("e5", "self", "out", "move", "target"),
      edge("e6", "move", "execOut", "log", "execIn"),
      edge("e7", "js", "out_location", "log", "message"),
    ],
  };
}

function toScript(
  graph: LogicGraph,
  registry: NodeRegistry,
  classId: string,
  assetGuid: string,
  extra: {
    isLatentFunction?: (classId: string, functionName: string) => boolean;
  } = {},
): CompiledScript {
  const compiled = compileGraph(graph, { assetGuid, registry, ...extra });
  return {
    assetGuid,
    classId,
    source: compiled.source,
    anchors: compiled.anchors,
    entryPoints: compiled.entryPoints,
  };
}

function withFunctionExport(
  script: CompiledScript,
  fnGraph: LogicGraph,
  registry: NodeRegistry,
  exportName: string,
): CompiledScript {
  const compiled = compileGraph(fnGraph, {
    assetGuid: script.assetGuid,
    registry,
    exportName,
  });
  const extraBody = compiled.source
    .split("\n")
    .filter((line) => !line.startsWith("//# sourceURL"))
    .join("\n");
  return {
    ...script,
    source: `${script.source.replace(/\n$/, "")}\n${extraBody}`,
    anchors: [...script.anchors, ...compiled.anchors],
    entryPoints: [...script.entryPoints, ...compiled.entryPoints],
  };
}

// Delay continuations check the session boundary before resuming the script.
const flushMicrotasks = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

describe("script host runs compiled graphs", () => {
  it("uses the session seed for script random streams", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "random", kind: "event",
      nodes: [node(registry, "tick", "flow.event.tick"), node(registry, "random", "math.random"), node(registry, "log", "debug.log")],
      edges: [edge("exec", "tick", "execOut", "log", "execIn"), edge("value", "random", "out", "log", "message")],
    };
    const run = async (seed: number) => {
      const messages: string[] = [];
      const runtime = createInProcessRuntime({ seed, preferSoftwarePhysics: true,
        onCommand: (command) => { if (command.type === "log") messages.push(command.message); } });
      try {
        await runtime.loadScripts([toScript(graph, registry, "RandomActor", "random")]);
        runtime.spawnScriptedActor({ classId: "RandomActor" });
        runtime.start();
        runtime.tick();
        runtime.tick();
        return messages;
      } finally { runtime.stop(); }
    };
    const first = await run(42);
    expect(first).toHaveLength(2);
    expect(await run(42)).toEqual(first);
    expect(await run(43)).not.toEqual(first);
  });

  it.each([
    ["project.getName", "name", "Orbit Workshop"],
    ["project.getVersion", "version", "2.4.0-beta.3"],
    ["project.getBuildNumber", "buildNumber", "42"],
  ])("executes %s from session metadata", async (typeId, pinId, expected) => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "identity", kind: "event",
      nodes: [node(registry, "tick", "flow.event.tick"), node(registry, "value", typeId), node(registry, "log", "debug.log")],
      edges: [edge("exec", "tick", "execOut", "log", "execIn"), edge("value", "value", pinId, "log", "message")],
    };
    const commands: CommandMessage[] = [];
    const runtime = createRuntimeFromLoad({ type: "load", sceneAssetGuid: "preview", project: { name: "Orbit Workshop", version: "2.4.0-beta.3", buildNumber: 42 } }, command => commands.push(command));
    try {
      await runtime.loadScripts([toScript(graph, registry, "Identity", "identity")]);
      runtime.spawnScriptedActor({ classId: "Identity" });
      runtime.start();
      runtime.tick();
      expect(commands).toContainEqual(expect.objectContaining({ type: "log", message: expected }));
    } finally { runtime.stop(); }
  });
  it.each([
    ["reads the game's notices", "https://game.test/legal/THIRD-PARTY-NOTICES.txt", ["Third-party notices"]],
    ["fails without a notices file", undefined, ["Third-party notices are not available here."]],
  ])("Get Third-Party Notices %s", async (_label, thirdPartyNoticesUrl, expected) => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "notices", kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "notices", "project.getThirdPartyNotices"),
        node(registry, "ok", "debug.log"),
        node(registry, "failed", "debug.log"),
      ],
      edges: [
        edge("e-begin", "begin", "execOut", "notices", "execIn"),
        edge("e-ok", "notices", "completed", "ok", "execIn"),
        edge("e-failed", "notices", "failed", "failed", "execIn"),
        edge("v-text", "notices", "notices", "ok", "message"),
        edge("v-error", "notices", "error", "failed", "message"),
      ],
    };
    const fetchMock = vi.fn(async () => new Response("Third-party notices\n"));
    vi.stubGlobal("fetch", fetchMock);
    const commands: CommandMessage[] = [];
    const runtime = createRuntimeFromLoad({ type: "load", sceneAssetGuid: "preview", ...(thirdPartyNoticesUrl ? { thirdPartyNoticesUrl } : {}) }, command => commands.push(command));
    try {
      await runtime.loadScripts([toScript(graph, registry, "Notices", "notices")]);
      runtime.spawnScriptedActor({ classId: "Notices" });
      runtime.start();
      runtime.tick();
      const logs = () => commands.flatMap(command => command.type === "log" ? [command.message.trim()] : []);
      await vi.waitFor(() => expect(logs()).toEqual(expected));
      expect(fetchMock).toHaveBeenCalledTimes(thirdPartyNoticesUrl ? 1 : 0);
    } finally {
      runtime.stop();
      vi.unstubAllGlobals();
    }
  });
  it("ticks an actor scripted from the node catalog", async () => {
    const registry = createDefaultNodeRegistry();
    const graph = movingActorGraph(registry);
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      dt: 0.1,
      onCommand: (command) => commands.push(command),
    });

    await runtime.loadScripts([
      toScript(graph, registry, "Mover", "mover-asset"),
    ]);
    const actor = runtime.spawnScriptedActor({ classId: "Mover" });
    expect(actor).not.toBeNull();

    runtime.start();
    runtime.tick();

    expect(actor!.transform.position.x).toBeCloseTo(1, 5);
    expect(actor!.transform.position.y).toBeCloseTo(1, 5);
    const logs = commands.filter((c) => c.type === "log");
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ category: "Script" });
    expect(String((logs[0] as { message: string }).message)).toContain("x: 1");
  });

  it("ticks moveCharacter on a kinematic body through the compiled graph", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "tick", "flow.event.tick"),
        node(registry, "self", "actor.getSelf"),
        node(registry, "move", "physics.moveCharacter", {
          "default:translation": { x: 1, y: 0, z: 0 },
        }),
      ],
      edges: [
        edge("e1", "tick", "execOut", "move", "execIn"),
        edge("e2", "self", "out", "move", "target"),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 2,
      dt: 1 / 60,
      preferSoftwarePhysics: true,
      physicsWorld: "2d",
    });
    await runtime.loadScripts([
      toScript(graph, registry, "Walker", "walker-asset"),
    ]);
    const actor = runtime.spawnScriptedActor({ classId: "Walker" });
    expect(actor).not.toBeNull();
    actor!.attachComponent(
      runtime.getWorld().createComponent({
        classId: "RigidBodyComponent",
        variables: { motionType: "kinematic", mass: 1, gravityScale: 0 },
      }),
    );
    actor!.attachComponent(
      runtime.getWorld().createComponent({
        classId: "ColliderComponent",
        variables: {
          shape: { kind: "box2d", halfExtents: { x: 0.4, y: 0.4 } },
        },
      }),
    );

    runtime.start();
    runtime.tick();

    expect(actor!.transform.position.x).toBeCloseTo(1, 5);
    runtime.stop();
  });

  it("emits Begin Play prints once and maps runtime errors to graph nodes", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "print", "debug.print", {
          "default:value": "ready",
          "default:key": "status",
          "default:duration": 2,
        }),
      ],
      edges: [edge("e1", "begin", "execOut", "print", "execIn")],
    };

    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(graph, registry, "Greeter", "greeter-asset"),
    ]);
    runtime.spawnScriptedActor({ classId: "Greeter" });
    runtime.start();
    runtime.tick();

    const prints = commands.filter((c) => c.type === "print");
    expect(prints).toHaveLength(1);
    expect(prints[0]).toMatchObject({ key: "status", duration: 2 });

    // Anchors registered from the compiled module map a thrown stack back to
    // the graph node that produced the line.
    const anchorLine = compileGraph(graph, {
      assetGuid: "greeter-asset",
      registry,
    }).anchors[0]!;
    const err = new Error("boom");
    err.stack = `Error: boom\n    at onBeginPlay (haptic:///greeter-asset.js:${anchorLine.line}:1)`;
    const diagnostic = runtime.reportError(err);
    expect(diagnostic?.nodeId).toBe("print");
    expect(diagnostic?.graphId).toBe("event-graph");
  });

  it("emits Draw Debug Line as a debugDraw command", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "draw", "debug.drawLine"),
      ],
      edges: [edge("e1", "begin", "execOut", "draw", "execIn")],
    };

    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(graph, registry, "Painter", "painter-asset"),
    ]);
    runtime.spawnScriptedActor({ classId: "Painter" });
    runtime.start();
    runtime.tick();

    const draws = commands.filter((command) => command.type === "debugDraw");
    expect(draws).toHaveLength(1);
    expect(draws[0]).toMatchObject({
      type: "debugDraw",
      kind: "line",
      duration: 0,
      thickness: 1,
    });
    runtime.stop();
  });

  it("sends no debugDraw command until a script draws, then every one from that tick on", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command) });
    await runtime.loadScripts([{
      assetGuid: "late-painter", classId: "LatePainter", parentClassId: "Actor",
      source: `let tick = 0;
        export function onTick(ctx) {
          tick += 1;
          ctx.lineTrace({ x: 0, y: 5, z: 0 }, { x: 0, y: -5, z: 0 }, undefined, { drawDebug: tick >= 4 });
          if (tick >= 4) ctx.drawDebug({ kind: "point", position: { x: tick, y: 0, z: 0 }, color: { x: 1, y: 1, z: 1, w: 1 }, duration: 0 });
        }`,
      anchors: [],
      entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
    }]);
    runtime.spawnScriptedActor({ classId: "LatePainter" });
    runtime.start();
    const drawnBy = () => {
      runtime.tick();
      return commands.splice(0).filter((command) => command.type === "debugDraw").map((command) => (command as { kind: string }).kind);
    };
    expect([drawnBy(), drawnBy(), drawnBy()]).toEqual([[], [], []]);
    expect([drawnBy(), drawnBy()]).toEqual([["line", "point"], ["line", "point"]]);
    runtime.stop();
  });

  it("Call Parent Event invokes the parent class Begin Play handler", async () => {
    const registry = createDefaultNodeRegistry();
    const parentGraph: LogicGraph = {
      id: "parent-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "print", "debug.print", {
          "default:value": "from-parent",
          "default:key": "parent",
          "default:duration": 1,
        }),
      ],
      edges: [edge("e1", "begin", "execOut", "print", "execIn")],
    };
    const childGraph: LogicGraph = {
      id: "child-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "cp", "flow.event.callParent", {
          eventType: "flow.event.beginPlay",
          eventName: "Begin Play",
          parentClassId: "ParentHero",
        }),
      ],
      edges: [edge("e1", "begin", "execOut", "cp", "execIn")],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      {
        ...toScript(parentGraph, registry, "ParentHero", "parent-asset"),
        parentClassId: "Actor",
      },
      {
        ...toScript(childGraph, registry, "ChildHero", "child-asset"),
        parentClassId: "ParentHero",
      },
    ]);
    runtime.spawnScriptedActor({ classId: "ChildHero" });
    runtime.start();
    runtime.tick();
    const prints = commands.filter((c) => c.type === "print");
    expect(prints.some((c) => c.key === "parent")).toBe(true);
  });

  it("skips the parent Begin Play when Call Parent is absent", async () => {
    const registry = createDefaultNodeRegistry();
    const parentGraph: LogicGraph = {
      id: "parent-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "print", "debug.print", {
          "default:value": "from-parent",
          "default:key": "parent",
          "default:duration": 1,
        }),
      ],
      edges: [edge("e1", "begin", "execOut", "print", "execIn")],
    };
    const childGraph: LogicGraph = {
      id: "child-graph",
      kind: "event",
      nodes: [node(registry, "begin", "flow.event.beginPlay")],
      edges: [],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      {
        ...toScript(parentGraph, registry, "ParentHero", "parent-asset"),
        parentClassId: "Actor",
      },
      {
        ...toScript(childGraph, registry, "ChildHero", "child-asset"),
        parentClassId: "ParentHero",
      },
    ]);
    runtime.spawnScriptedActor({ classId: "ChildHero" });
    runtime.start();
    runtime.tick();
    expect(commands.filter((c) => c.type === "print")).toEqual([]);
  });

  it("records Log error severity into the session report", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "log", "debug.log", {
          severity: "error",
          "default:message": "script failed",
        }),
      ],
      edges: [edge("e1", "begin", "execOut", "log", "execIn")],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(graph, registry, "Logger", "logger-asset"),
    ]);
    runtime.spawnScriptedActor({ classId: "Logger" });
    runtime.start();
    runtime.tick();

    const entries = runtime.getDiagnostics().entries();
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "runtime.log",
          message: "script failed",
          severity: "error",
          nodeId: "log",
          assetGuid: "logger-asset",
        }),
      ]),
    );
    expect(commands.filter((c) => c.type === "diagnostic")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "diagnostic",
          code: "runtime.log",
          nodeId: "log",
        }),
      ]),
    );
    runtime.stop();
  });

  it("maps a throw inside ExecuteScript to bodyLine", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "js", "debug.executeScript", {
          inputs: [],
          outputs: [],
          body: "const a = 1;\nthrow new Error('from body');",
        }),
      ],
      edges: [edge("e1", "begin", "execOut", "js", "execIn")],
    };
    const compiled = compileGraph(graph, {
      assetGuid: "js-asset",
      registry,
    });
    const throwAnchor = compiled.anchors.find((a) => a.bodyLine === 2);
    expect(throwAnchor).toBeDefined();
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(graph, registry, "Thrower", "js-asset"),
    ]);
    const err = new Error("from body");
    err.stack = `Error: from body\n    at execScript_js (haptic:///js-asset.js:${throwAnchor!.line}:1)`;
    const diagnostic = runtime.reportError(err);
    expect(diagnostic?.nodeId).toBe("js");
    expect(diagnostic?.bodyLine).toBe(2);
    expect(commands.filter((c) => c.type === "diagnostic")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "diagnostic",
          nodeId: "js",
          bodyLine: 2,
        }),
      ]),
    );
    runtime.stop();
  });

  it("continues a latent cycle through its Delay", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "delay", "timers.delay", { "default:duration": 0.25 }),
        node(registry, "log", "debug.log", { "default:message": "after delay" }),
      ],
      edges: [
        edge("e1", "begin", "execOut", "delay", "execIn"),
        edge("e2", "delay", "execOut", "log", "execIn"),
        edge("cycle", "log", "execOut", "delay", "execIn"),
      ],
    };

    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      dt: 0.1,
      onCommand: (command) => commands.push(command),
    });
    const script = toScript(graph, registry, "Waiter", "waiter-asset");
    expect(script.entryPoints[0]).toMatchObject({
      event: "onBeginPlay",
      isAsync: true,
    });

    await runtime.loadScripts([script]);
    runtime.spawnScriptedActor({ classId: "Waiter" });
    runtime.start();
    // 0.25 s of 0.1 s ticks: the cycle logs every third tick.
    for (let tick = 0; tick < 10; tick++) {
      runtime.tick();
      await flushMicrotasks();
    }
    expect(commands.filter((c) => c.type === "log")).toHaveLength(3);
    runtime.stop();
    await flushMicrotasks();
  });

  it("runs OnCommandRun from the console and ExecuteConsoleCommand", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "run", "flow.event.commandRun", {
          parameters: [{ name: "amount", type: "float" }],
        }),
        node(registry, "report", "debug.reportCommand", {
          "default:success": true,
          "default:output": "ok",
        }),
      ],
      edges: [edge("e1", "run", "execOut", "report", "execIn")],
    };
    const runtime = createInProcessRuntime({
      seed: 4,
      preferSoftwarePhysics: true,
      includeDebugCommands: false,
    });
    await runtime.loadScripts([
      {
        ...toScript(graph, registry, "HealCommand", "heal-asset"),
        command: {
          name: "heal",
          description: "Heal",
          category: "game",
          parameters: [{ name: "amount", type: "float" }],
        },
      },
    ]);
    expect(runtime.executeConsoleCommand("heal 3")).toEqual({
      success: true,
      output: "ok",
    });
    runtime.stop();
  });

  it("Change Scene graph node calls World.loadScene like the console host", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "change", "scene.change", { "default:scene": "Level2" }),
      ],
      edges: [edge("e1", "begin", "execOut", "change", "execIn")],
    };
    let loaded: string | undefined;
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: {
        name: "Level1",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [],
      },
      playSceneGuid: "scene-1",
      sceneLibrary: {
        Level2: {
          name: "Level2",
          viewportMode: "3d",
          settings: createDefaultSceneSettings(),
          folders: [],
          actors: [createActor("other", "Other")],
        },
      },
      sceneGuidByKey: { Level2: "scene-2" },
    });
    runtime.getWorld().setGameInstance(
      new GameInstance({
        classId: "GameInstance",
        guid: "gi",
        hooks: {
          onSceneFinishLoading: (_self, sceneName) => {
            loaded = sceneName;
          },
        },
      }),
    );
    await runtime.loadScripts([
      toScript(graph, registry, "Loader", "loader-asset"),
    ]);
    runtime.spawnScriptedActor({ classId: "Loader" });
    runtime.start();
    runtime.tick();
    expect(loaded).toBe("Level2");
    runtime.stop();
  });

  it("dispatches flow.event.custom through ScriptHost.invokeEvent", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "hit", "flow.event.custom", { name: "On Hit" }),
        node(registry, "log", "debug.log", { "default:message": "hit" }),
      ],
      edges: [edge("e1", "hit", "execOut", "log", "execIn")],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 5,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(graph, registry, "Hero", "hero-asset"),
    ]);
    runtime.invokeScriptEvent("Hero", "On_Hit");
    const logs = commands.filter((c) => c.type === "log");
    expect(logs).toHaveLength(1);
    expect(String((logs[0] as { message: string }).message)).toContain("hit");
    runtime.stop();
  });

  it("runs Event On Actor Destroyed when the actor is destroyed", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "destroyed", "flow.event.destroyed"),
        node(registry, "log", "debug.log", { "default:message": "gone" }),
      ],
      edges: [edge("e1", "destroyed", "execOut", "log", "execIn")],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 5,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(graph, registry, "Hero", "hero-asset"),
    ]);
    const actor = runtime.spawnScriptedActor({ classId: "Hero" });
    expect(actor).not.toBeNull();
    runtime.getWorld().destroyActor(actor!.guid);
    runtime.getWorld().flushPending();
    const logs = commands.filter((c) => c.type === "log");
    expect(logs).toHaveLength(1);
    expect(String((logs[0] as { message: string }).message)).toContain("gone");
    runtime.stop();
  });

  it("passes invokeEvent args through custom event output pins", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "hit", "flow.event.custom", {
          name: "On Hit",
          pins: [{ name: "amount", typeId: "float", direction: "out" }],
        }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "hit", "execOut", "log", "execIn"),
        edge("e2", "hit", "amount", "log", "message"),
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 5,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(graph, registry, "Hero", "hero-asset"),
    ]);
    runtime.invokeScriptEvent("Hero", "On_Hit", undefined, { amount: 9 });
    const logs = commands.filter((c) => c.type === "log");
    expect(logs).toHaveLength(1);
    expect(String((logs[0] as { message: string }).message)).toContain("9");
    runtime.stop();
  });

  it("Call Custom Event on Begin Play fires the class event with pin defaults", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "call", "flow.event.call", {
          name: "On Hit",
          classId: "Hero",
          implicitSelf: true,
          pins: [{ name: "amount", typeId: "float", direction: "out" }],
          "default:amount": 4,
        }),
        node(registry, "hit", "flow.event.custom", {
          name: "On Hit",
          pins: [{ name: "amount", typeId: "float", direction: "out" }],
        }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "begin", "execOut", "call", "execIn"),
        edge("e2", "hit", "execOut", "log", "execIn"),
        edge("e3", "hit", "amount", "log", "message"),
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 6,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(graph, registry, "Hero", "hero-asset"),
    ]);
    runtime.spawnScriptedActor({ classId: "Hero" });
    const logs = commands.filter((c) => c.type === "log");
    expect(logs).toHaveLength(1);
    expect(String((logs[0] as { message: string }).message)).toContain("4");
    runtime.stop();
  });

  it("Call Custom Event on a spawned Target instance passes args to that class", async () => {
    const registry = createDefaultNodeRegistry();
    const guardGraph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "alert", "flow.event.custom", {
          name: "On Alert",
          pins: [{ name: "amount", typeId: "float", direction: "out" }],
        }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "alert", "execOut", "log", "execIn"),
        edge("e2", "alert", "amount", "log", "message"),
      ],
    };
    const callerGraph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "spawn", "actor.spawn", { "default:classId": "Guard" }),
        node(registry, "call", "flow.event.call", {
          name: "On Alert",
          classId: "Guard",
          implicitSelf: false,
          pins: [{ name: "amount", typeId: "float", direction: "out" }],
          "default:amount": 5,
        }),
      ],
      edges: [
        edge("e1", "begin", "execOut", "spawn", "execIn"),
        edge("e2", "spawn", "execOut", "call", "execIn"),
        edge("e3", "spawn", "out", "call", "target"),
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 7,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(guardGraph, registry, "Guard", "guard-asset"),
      toScript(callerGraph, registry, "Caller", "caller-asset"),
    ]);
    runtime.spawnScriptedActor({ classId: "Caller" });
    await vi.waitFor(() => expect(commands.filter((command) => command.type === "log")).toHaveLength(1));
    const logs = commands.filter((c) => c.type === "log");
    expect(logs).toHaveLength(1);
    expect(String((logs[0] as { message: string }).message)).toContain("5");
    runtime.stop();
  });

  it("Call Function on self has no Target pin and returns Output data", async () => {
    const registry = createDefaultNodeRegistry();
    const pins = [
      { name: "exec", typeId: "exec", direction: "in" },
      { name: "height", typeId: "float", direction: "in" },
      { name: "then", typeId: "exec", direction: "out" },
      { name: "result", typeId: "float", direction: "out" },
    ];
    const jumpGraph: LogicGraph = {
      id: "Jump",
      kind: "function",
      nodes: [
        node(registry, "in", "flow.function.input", { pins }),
        node(registry, "out", "flow.function.output", { pins }),
      ],
      edges: [
        edge("e1", "in", "exec", "out", "then"),
        edge("e2", "in", "height", "out", "result"),
      ],
    };
    const eventGraph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "call", "functions.call", {
          functionName: "Jump",
          classId: "Hero",
          implicitSelf: true,
          pins,
          "default:height": 9,
        }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "begin", "execOut", "call", "exec"),
        edge("e2", "call", "then", "log", "execIn"),
        edge("e3", "call", "result", "log", "message"),
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 8,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      withFunctionExport(
        toScript(eventGraph, registry, "Hero", "hero-asset"),
        jumpGraph,
        registry,
        "Jump",
      ),
    ]);
    runtime.spawnScriptedActor({ classId: "Hero" });
    const logs = commands.filter((c) => c.type === "log");
    expect(logs).toHaveLength(1);
    expect(String((logs[0] as { message: string }).message)).toContain("9");
    runtime.stop();
  });

  it("Call Function on a spawned Target instance runs that class export", async () => {
    const registry = createDefaultNodeRegistry();
    const alertPins = [
      { name: "exec", typeId: "exec", direction: "in" },
      { name: "then", typeId: "exec", direction: "out" },
    ];
    const alertGraph: LogicGraph = {
      id: "Alert",
      kind: "function",
      nodes: [
        node(registry, "in", "flow.function.input", { pins: alertPins }),
        node(registry, "log", "debug.log", { "default:message": "alert" }),
        node(registry, "out", "flow.function.output", { pins: alertPins }),
      ],
      edges: [
        edge("e1", "in", "exec", "log", "execIn"),
        edge("e2", "log", "execOut", "out", "then"),
      ],
    };
    const callerGraph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "spawn", "actor.spawn", { "default:classId": "Guard" }),
        node(registry, "call", "functions.call", {
          functionName: "Alert",
          classId: "Guard",
          implicitSelf: false,
          pins: alertPins,
        }),
      ],
      edges: [
        edge("e1", "begin", "execOut", "spawn", "execIn"),
        edge("e2", "spawn", "execOut", "call", "exec"),
        edge("e3", "spawn", "out", "call", "target"),
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 9,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      withFunctionExport(
        {
          assetGuid: "guard-asset",
          classId: "Guard",
          source: "//# sourceURL=haptic:///guard-asset.js\n",
          anchors: [],
          entryPoints: [],
        },
        alertGraph,
        registry,
        "Alert",
      ),
      toScript(callerGraph, registry, "Caller", "caller-asset"),
    ]);
    runtime.spawnScriptedActor({ classId: "Caller" });
    await vi.waitFor(() => expect(commands.filter((command) => command.type === "log")).toHaveLength(1));
    const logs = commands.filter((c) => c.type === "log");
    expect(logs).toHaveLength(1);
    expect(String((logs[0] as { message: string }).message)).toContain("alert");
    runtime.stop();
  });

  it("invokes a FunctionLibrary export by class id with no library actor spawned", async () => {
    const registry = createDefaultNodeRegistry();
    const addPins = [
      { name: "exec", typeId: "exec", direction: "in" },
      { name: "a", typeId: "float", direction: "in" },
      { name: "b", typeId: "float", direction: "in" },
      { name: "then", typeId: "exec", direction: "out" },
      { name: "result", typeId: "float", direction: "out" },
    ];
    const addGraph: LogicGraph = {
      id: "Add",
      kind: "function",
      nodes: [
        node(registry, "in", "flow.function.input", { pins: addPins }),
        node(registry, "out", "flow.function.output", { pins: addPins }),
      ],
      edges: [
        edge("e1", "in", "exec", "out", "then"),
        edge("e2", "in", "a", "out", "result"),
      ],
    };
    const callerGraph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "call", "functions.call", {
          functionName: "Add",
          classId: "MathLib",
          implicitSelf: true,
          static: true,
          pins: addPins,
          "default:a": 1,
          "default:b": 2,
        }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "begin", "execOut", "call", "exec"),
        edge("e2", "call", "then", "log", "execIn"),
        edge("e3", "call", "result", "log", "message"),
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 10,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      withFunctionExport(
        {
          assetGuid: "math-asset",
          classId: "MathLib",
          source: "//# sourceURL=haptic:///math-asset.js\n",
          anchors: [],
          entryPoints: [],
        },
        addGraph,
        registry,
        "Add",
      ),
      toScript(callerGraph, registry, "Caller", "caller-asset"),
    ]);
    runtime.spawnScriptedActor({ classId: "Caller" });
    const logs = commands.filter((c) => c.type === "log");
    expect(logs).toHaveLength(1);
    expect(String((logs[0] as { message: string }).message)).toContain("1");
    runtime.stop();
  });

  it("Input Axis Move from the resolver moves the actor while held", async () => {
    const registry = createDefaultNodeRegistry();
    const jsProps = {
      inputs: [{ name: "stick", type: VEC2 }],
      outputs: [{ name: "location", type: VEC3 }],
      body: "location = { x: stick.x, y: 0, z: 0 };",
    };
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "axis", "input.axisEvent", {
          valueType: "2d",
          "default:binding": { Input: { Name: "Move", Asset: "move" } },
        }),
        node(registry, "js", "debug.executeScript", jsProps),
        node(registry, "move", "transform.setLocation"),
        node(registry, "self", "actor.getSelf"),
      ],
      edges: [
        edge("e1", "axis", "held", "js", "execIn"),
        edge("e2", "axis", "value", "js", "in_stick"),
        edge("e3", "js", "execOut", "move", "execIn"),
        edge("e4", "js", "out_location", "move", "location"),
        edge("e5", "self", "out", "move", "target"),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
      dt: 0.1,
      inputAssets: [
        {
          guid: "move",
          name: "Move",
          type: "InputAxis",
          valueType: "2d",
          bindings: [
            {
              id: "right",
              device: "key",
              code: "KeyD",
              component: "x",
              digitalValue: 1,
            },
          ],
        },
      ],
    });
    await runtime.loadScripts([
      toScript(graph, registry, "Player", "player-asset"),
    ]);
    const actor = runtime.spawnScriptedActor({ classId: "Player" });
    expect(actor).not.toBeNull();
    runtime.start();
    runtime.pushInput([{ kind: "key", tick: 0, code: "KeyD", phase: "down" }]);
    runtime.tick();
    expect(actor!.transform.position.x).toBeGreaterThan(0.5);
    runtime.stop();
  });

  it("Input Action Jump exposes its value while Space is down", async () => {
    const registry = createDefaultNodeRegistry();
    const jsProps = {
      inputs: [{ name: "held", type: FLOAT }],
      outputs: [{ name: "location", type: VEC3 }],
      body: "location = { x: 0, y: held, z: 0 };",
    };
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "held", "input.actionEvent", {
          "default:binding": { Input: { Name: "Jump", Asset: "jump" } },
        }),
        node(registry, "js", "debug.executeScript", {
          ...jsProps,
          inputs: [{ name: "held", type: { kind: "bool" } }],
        }),
        node(registry, "move", "transform.setLocation"),
        node(registry, "self", "actor.getSelf"),
      ],
      edges: [
        edge("e1", "held", "held", "js", "execIn"),
        edge("e2", "held", "value", "js", "in_held"),
        edge("e3", "js", "execOut", "move", "execIn"),
        edge("e4", "js", "out_location", "move", "location"),
        edge("e5", "self", "out", "move", "target"),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
      inputAssets: [
        {
          guid: "jump",
          name: "Jump",
          type: "InputAction",
          valueType: "button",
          bindings: [{ id: "space", device: "key", code: "Space" }],
        },
      ],
    });
    await runtime.loadScripts([
      toScript(graph, registry, "JumperHeld", "jumper-held-asset"),
    ]);
    const actor = runtime.spawnScriptedActor({ classId: "JumperHeld" });
    runtime.start();
    runtime.pushInput([{ kind: "key", tick: 0, code: "Space", phase: "down" }]);
    runtime.tick();
    expect(actor!.transform.position.y).toBe(1);
    runtime.stop();
  });

  it("Input Action Jump from the resolver runs Started once per press", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "onJump", "input.actionEvent", {
          "default:binding": { Input: { Name: "Jump", Asset: "jump" } },
        }),
        node(registry, "print", "debug.print", {
          "default:value": "jumped",
          "default:key": "jump",
          "default:duration": 1,
        }),
      ],
      edges: [edge("e1", "onJump", "started", "print", "execIn")],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      onCommand: (command) => commands.push(command),
      inputAssets: [
        {
          guid: "jump",
          name: "Jump",
          type: "InputAction",
          valueType: "button",
          bindings: [{ id: "space", device: "key", code: "Space" }],
        },
      ],
    });
    const script = toScript(graph, registry, "Jumper", "jumper-asset");
    expect(script.entryPoints[0]?.event).toBe("onInput");
    await runtime.loadScripts([script]);
    runtime.spawnScriptedActor({ classId: "Jumper" });
    runtime.start();
    runtime.pushInput([{ kind: "key", tick: 0, code: "Space", phase: "down" }]);
    runtime.tick();
    runtime.tick();
    const prints = commands.filter((c) => c.type === "print");
    expect(prints).toHaveLength(1);
    expect(prints[0]).toMatchObject({ message: "jumped" });
    runtime.stop();
  });

  it("Delay completes after tick time, not wall-clock, and does not advance while paused", async ({
    onTestFinished,
  }) => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "delay", "timers.delay", { "default:duration": 0.25 }),
        node(registry, "log", "debug.log", { "default:message": "after delay" }),
      ],
      edges: [
        edge("e1", "begin", "execOut", "delay", "execIn"),
        edge("e2", "delay", "execOut", "log", "execIn"),
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      dt: 0.1,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(graph, registry, "Waiter", "waiter-tick-asset"),
    ]);
    runtime.spawnScriptedActor({ classId: "Waiter" });
    runtime.start();
    runtime.tick();
    runtime.tick();
    await flushMicrotasks();
    expect(commands.filter((c) => c.type === "log")).toHaveLength(0);

    runtime.pause();
    await vi.advanceTimersByTimeAsync(1000);
    await flushMicrotasks();
    expect(commands.filter((c) => c.type === "log")).toHaveLength(0);
    runtime.resume();

    runtime.tick();
    await flushMicrotasks();
    expect(commands.filter((c) => c.type === "log")).toHaveLength(1);
    runtime.stop();
  });

  it("Call Function to a delayed Function waits like Delay and returns Output after the wait", async () => {
    const registry = createDefaultNodeRegistry();
    const pins = [
      { name: "exec", typeId: "exec", direction: "in" },
      { name: "then", typeId: "exec", direction: "out" },
      { name: "result", typeId: "float", direction: "out" },
    ];
    const waitGraph: LogicGraph = {
      id: "Wait",
      kind: "function",
      nodes: [
        node(registry, "in", "flow.function.input", { pins }),
        node(registry, "delay", "timers.delay", { "default:duration": 0.25 }),
        node(registry, "out", "flow.function.output", {
          pins,
          "default:result": 7,
        }),
      ],
      edges: [
        edge("e1", "in", "exec", "delay", "execIn"),
        edge("e2", "delay", "execOut", "out", "then"),
      ],
    };
    const eventGraph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "call", "functions.call", {
          functionName: "Wait",
          classId: "Hero",
          implicitSelf: true,
          pins,
        }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "begin", "execOut", "call", "exec"),
        edge("e2", "call", "then", "log", "execIn"),
        edge("e3", "call", "result", "log", "message"),
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      dt: 0.1,
      onCommand: (command) => commands.push(command),
    });
    const script = withFunctionExport(
      toScript(eventGraph, registry, "Hero", "hero-wait-asset", {
        isLatentFunction: (_classId, functionName) => functionName === "Wait",
      }),
      waitGraph,
      registry,
      "Wait",
    );
    expect(
      script.entryPoints.some(
        (entry) => entry.event === "onBeginPlay" && entry.isAsync,
      ),
    ).toBe(true);
    await runtime.loadScripts([script]);
    runtime.spawnScriptedActor({ classId: "Hero" });
    runtime.start();
    runtime.tick();
    runtime.tick();
    await flushMicrotasks();
    expect(commands.filter((c) => c.type === "log")).toHaveLength(0);

    runtime.tick();
    await flushMicrotasks();
    const logs = commands.filter((c) => c.type === "log");
    expect(logs).toHaveLength(1);
    expect(String((logs[0] as { message: string }).message)).toContain("7");
    runtime.stop();
  });

  it("does not re-enter Tick while a Call to a delayed Function is pending", async () => {
    const registry = createDefaultNodeRegistry();
    const pins = [
      { name: "exec", typeId: "exec", direction: "in" },
      { name: "then", typeId: "exec", direction: "out" },
    ];
    const waitGraph: LogicGraph = {
      id: "Wait",
      kind: "function",
      nodes: [
        node(registry, "in", "flow.function.input", { pins }),
        node(registry, "delay", "timers.delay", { "default:duration": 5 }),
        node(registry, "out", "flow.function.output", { pins }),
      ],
      edges: [
        edge("e1", "in", "exec", "delay", "execIn"),
        edge("e2", "delay", "execOut", "out", "then"),
      ],
    };
    const eventGraph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "tick", "flow.event.tick"),
        node(registry, "call", "functions.call", {
          functionName: "Wait",
          classId: "Waiter",
          implicitSelf: true,
          pins,
        }),
        node(registry, "log", "debug.log", { "default:message": "after delay" }),
      ],
      edges: [
        edge("e1", "tick", "execOut", "call", "exec"),
        edge("e2", "call", "then", "log", "execIn"),
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      onCommand: (command) => commands.push(command),
    });
    const script = withFunctionExport(
      toScript(eventGraph, registry, "Waiter", "waiter-fn-asset", {
        isLatentFunction: (_classId, functionName) => functionName === "Wait",
      }),
      waitGraph,
      registry,
      "Wait",
    );
    expect(script.entryPoints[0]).toMatchObject({
      event: "onTick",
      isAsync: true,
    });
    await runtime.loadScripts([script]);
    runtime.spawnScriptedActor({ classId: "Waiter" });
    runtime.start();
    runtime.tick();
    runtime.tick();
    runtime.tick();
    await Promise.resolve();
    expect(commands.filter((c) => c.type === "log")).toHaveLength(0);
    runtime.stop();
  });

  it("Add Component attaches a live component on the target actor", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "self", "actor.getSelf"),
        node(registry, "add", "component.add", { "default:classId": "MeshComponent" }),
      ],
      edges: [
        edge("e1", "begin", "execOut", "add", "execIn"),
        edge("e2", "self", "out", "add", "actor"),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
    });
    await runtime.loadScripts([
      toScript(graph, registry, "Holder", "holder-asset"),
    ]);
    const actor = runtime.spawnScriptedActor({ classId: "Holder" });
    runtime.start();
    runtime.tick();
    expect(actor!.components.some((c) => c.classId === "MeshComponent")).toBe(
      true,
    );
    runtime.stop();
  });

  it("Add Component applies the Transform pin before attach", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "self", "actor.getSelf"),
        node(registry, "make", "struct.makeTransform", {
          "default:location": { x: 4, y: 5, z: 6 },
          "default:scale": { x: 1, y: 1, z: 1 },
        }),
        node(registry, "add", "component.add", { "default:classId": "MeshComponent" }),
      ],
      edges: [
        edge("e1", "begin", "execOut", "add", "execIn"),
        edge("e2", "self", "out", "add", "actor"),
        edge("e3", "make", "out", "add", "transform"),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
    });
    await runtime.loadScripts([
      toScript(graph, registry, "Holder", "holder-pose-asset"),
    ]);
    const actor = runtime.spawnScriptedActor({ classId: "Holder" });
    runtime.start();
    runtime.tick();
    const mesh = actor!.components.find((c) => c.classId === "MeshComponent");
    expect(mesh?.transform.position).toEqual({ x: 4, y: 5, z: 6 });
    runtime.stop();
  });

  it("Spawn Actor from a compiled graph creates the class with its Begin Play", async () => {
    const registry = createDefaultNodeRegistry();
    const childGraph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "print", "debug.print", {
          "default:value": "spawned",
          "default:key": "child",
          "default:duration": 1,
        }),
      ],
      edges: [edge("e1", "begin", "execOut", "print", "execIn")],
    };
    const spawnerGraph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "spawn", "actor.spawn", { "default:classId": "Child" }),
      ],
      edges: [edge("e1", "begin", "execOut", "spawn", "execIn")],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(childGraph, registry, "Child", "child-asset"),
      toScript(spawnerGraph, registry, "Spawner", "spawner-asset"),
    ]);
    runtime.spawnScriptedActor({ classId: "Spawner" });
    runtime.start();
    runtime.tick();
    expect(
      runtime
        .getWorld()
        .getActors()
        .some((actor) => actor.classId === "Child"),
    ).toBe(true);
    expect(commands.filter((c) => c.type === "print")).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: "child" })]),
    );
    runtime.stop();
  });

  it("Spawn Actor applies the Transform pin before Begin Play", async () => {
    const registry = createDefaultNodeRegistry();
    const childGraph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [node(registry, "begin", "flow.event.beginPlay")],
      edges: [],
    };
    const spawnerGraph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "make", "struct.makeTransform", {
          "default:location": { x: 10, y: 20, z: 30 },
          "default:scale": { x: 1, y: 1, z: 1 },
        }),
        node(registry, "spawn", "actor.spawn", { "default:classId": "Child" }),
      ],
      edges: [
        edge("e1", "begin", "execOut", "spawn", "execIn"),
        edge("e2", "make", "out", "spawn", "transform"),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
    });
    await runtime.loadScripts([
      toScript(childGraph, registry, "Child", "child-pose-asset"),
      toScript(spawnerGraph, registry, "Spawner", "spawner-pose-asset"),
    ]);
    runtime.spawnScriptedActor({ classId: "Spawner" });
    runtime.start();
    runtime.tick();
    const child = runtime
      .getWorld()
      .getActors()
      .find((actor) => actor.classId === "Child");
    expect(child?.transform.position).toEqual({ x: 10, y: 20, z: 30 });
    runtime.stop();
  });

  it("Deferred Spawn Actor lets the spawner set variables that the actor's Begin Play reads", async () => {
    const registry = createDefaultNodeRegistry();
    const childGraph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "health", "variables.get", { variableName: "Health", typeId: "int", implicitSelf: true }),
        node(registry, "seen", "variables.set", { variableName: "SeenHealth", typeId: "int", implicitSelf: true }),
      ],
      edges: [
        edge("e1", "begin", "execOut", "seen", "execIn"),
        edge("e2", "health", "value", "seen", "value"),
      ],
    };
    const spawnerGraph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "defer", "actor.deferredSpawn", { "default:classId": "Child" }),
        node(registry, "health", "variables.set", {
          variableName: "Health", typeId: "int", classId: "Child", "default:value": 42,
        }),
        node(registry, "finish", "actor.finishDeferredSpawn"),
      ],
      edges: [
        edge("e1", "begin", "execOut", "defer", "execIn"),
        edge("e2", "defer", "execOut", "health", "execIn"),
        edge("e3", "defer", "out", "health", "target"),
        edge("e4", "health", "execOut", "finish", "execIn"),
        edge("e5", "defer", "out", "finish", "actor"),
      ],
    };
    const runtime = createInProcessRuntime({ seed: 1 });
    await runtime.loadScripts([
      toScript(childGraph, registry, "Child", "child-deferred-asset"),
      toScript(spawnerGraph, registry, "Spawner", "spawner-deferred-asset"),
    ]);
    runtime.spawnScriptedActor({ classId: "Spawner" });
    runtime.start();
    await flushMicrotasks();
    const child = runtime.getWorld().getActors().find((actor) => actor.classId === "Child");
    expect(child?.getVariable("$SeenHealth")).toBe(42);
    runtime.stop();
  });

  it.each(["actor.spawn", "actor.deferredSpawn"])("%s sets its Expose on Spawn inputs before the actor's Begin Play reads them", async (typeId) => {
    const registry = createDefaultNodeRegistry();
    const childGraph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "health", "variables.get", { variableName: "Health", typeId: "int", implicitSelf: true }),
        node(registry, "seen", "variables.set", { variableName: "SeenHealth", typeId: "int", implicitSelf: true }),
      ],
      edges: [
        edge("e1", "begin", "execOut", "seen", "execIn"),
        edge("e2", "health", "value", "seen", "value"),
      ],
    };
    const spawnVariables = [
      { id: "var-health", name: "Health", typeId: "int", defaultValue: 1 },
      { id: "var-name", name: "Name", typeId: "string", defaultValue: "Child" },
    ];
    const deferred = typeId === "actor.deferredSpawn";
    const spawnerGraph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "spawn", typeId, { "default:classId": "Child", spawnVariables, "default:var-health": 42 }),
        ...(deferred ? [node(registry, "finish", "actor.finishDeferredSpawn")] : []),
      ],
      edges: [
        edge("e1", "begin", "execOut", "spawn", "execIn"),
        ...(deferred ? [edge("e2", "spawn", "execOut", "finish", "execIn"), edge("e3", "spawn", "out", "finish", "actor")] : []),
      ],
    };
    const runtime = createInProcessRuntime({ seed: 1 });
    await runtime.loadScripts([
      { ...toScript(childGraph, registry, "Child", "child-exposed-asset"),
        variables: [{ name: "Health", type: "int", defaultValue: 1 }, { name: "Name", type: "string", defaultValue: "Child" }] },
      toScript(spawnerGraph, registry, "Spawner", "spawner-exposed-asset"),
    ]);
    runtime.spawnScriptedActor({ classId: "Spawner" });
    runtime.start();
    await flushMicrotasks();
    const child = runtime.getWorld().getActors().find((actor) => actor.classId === "Child");
    expect(child?.getVariable("$SeenHealth")).toBe(42);
    // An input left unset keeps the Class default.
    expect(child?.getVariable("$Name")).toBe("Child");
    runtime.stop();
  });

  it("keeps a Deferred Spawn Actor result out of play until it finishes, and Destroy Actor cancels it", async () => {
    const runtime = createInProcessRuntime({ seed: 1 });
    await runtime.loadScripts([
      { classId: "Child", parentClassId: "Actor", assetGuid: "child-asset", anchors: [],
        source: "export function begin(ctx) { ctx.self.setVariable(\"began\", true); }",
        entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: false }] },
      { classId: "Spawner", parentClassId: "Actor", assetGuid: "spawner-asset", anchors: [],
        source: `export async function begin(ctx) {
          const kept = await ctx.beginDeferredSpawnActorAsync("Child");
          const cancelled = await ctx.beginDeferredSpawnActorAsync("Child");
          ctx.$setVariable("liveBeforeFinish", ctx.getAllActorsOfClass("Child").length);
          ctx.$setVariable("beganBeforeFinish", kept.getVariable("began") === true);
          ctx.destroyActor(cancelled);
          ctx.$setVariable("cancelledResult", ctx.finishDeferredSpawnActor(cancelled));
          ctx.$setVariable("kept", ctx.finishDeferredSpawnActor(kept));
          try { ctx.finishDeferredSpawnActor(kept); } catch (error) { ctx.$setVariable("finishedTwice", error.message); }
        }`,
        entryPoints: [{ name: "begin", event: "onBeginPlay", isAsync: true }] },
    ]);
    const spawner = runtime.spawnScriptedActor({ classId: "Spawner" })!;
    runtime.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(spawner.getVariable("liveBeforeFinish")).toBe(0);
    expect(spawner.getVariable("beganBeforeFinish")).toBe(false);
    expect(spawner.getVariable("cancelledResult")).toBeNull();
    const children = runtime.getWorld().getActors().filter((actor) => actor.classId === "Child");
    expect(children).toEqual([spawner.getVariable("kept")]);
    expect(children[0]!.getVariable("began")).toBe(true);
    expect(spawner.getVariable("finishedTwice")).toMatch(/not waiting to finish spawning/);
    runtime.stop();
  });

  it("spawns independent prefab components before Begin Play on successive completed Tick invocations", async () => {
    const registry = createDefaultNodeRegistry();
    const childGraph: LogicGraph = {
      id: "child",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "has", "component.has", {
          "default:classId": "MeshComponent",
        }),
        node(registry, "saw", "variables.set", {
          variableName: "sawMesh",
          typeId: "bool",
          implicitSelf: true,
        }),
      ],
      edges: [
        edge("begin-saw", "begin", "execOut", "saw", "execIn"),
        edge("has-saw", "has", "out", "saw", "value"),
      ],
    };
    const spawnerGraph: LogicGraph = {
      id: "spawner",
      kind: "event",
      nodes: [
        node(registry, "tick", "flow.event.tick"),
        node(registry, "spawn", "actor.spawn", { "default:classId": "Child" }),
        node(registry, "completed", "debug.log", { "default:message": "spawn completed" }),
        node(registry, "pose", "struct.makeTransform", {
          "default:location": { x: 10, y: 20, z: 30 },
          "default:scale": { x: 1, y: 1, z: 1 },
        }),
      ],
      edges: [
        edge("tick-spawn", "tick", "execOut", "spawn", "execIn"),
        edge("spawn-completed", "spawn", "execOut", "completed", "execIn"),
        edge("pose-spawn", "pose", "out", "spawn", "transform"),
      ],
    };
    const mesh = createMeshComponent("mesh", "box");
    mesh.properties.settings = { value: 1 };
    const childScript = {
      ...toScript(childGraph, registry, "Child", "child"),
      components: [
        mesh,
        {
          id: "collider",
          classId: "ColliderComponent",
          parentId: "mesh",
          properties: {},
        },
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1,
      onCommand: command => commands.push(command),
    });
    try {
      await runtime.loadScripts([
        childScript,
        toScript(spawnerGraph, registry, "Spawner", "spawner"),
      ]);
      runtime.spawnScriptedActor({ classId: "Spawner" });
      runtime.start();
      for (let i = 0; i < 3; i++) {
        runtime.tick();
        // The visual spawn is latent even with warm sources. Wait for its
        // continuation before admitting another invocation of the Tick graph.
        await vi.waitFor(() => expect(commands.filter(command =>
          command.type === "log" && command.message === "spawn completed",
        )).toHaveLength(i + 1));
      }
      const children = runtime
        .getWorld()
        .getActors()
        .filter((actor) => actor.classId === "Child");
      expect(children).toHaveLength(3);
      for (const child of children) {
        expect(child.components.map((component) => component.classId)).toEqual([
          "MeshComponent",
          "ColliderComponent",
        ]);
        expect(child.getVariable("$sawMesh")).toBe(true);
        expect(child.transform.position).toEqual({ x: 10, y: 20, z: 30 });
        expect(child.components[1]!.parentId).toBe(child.components[0]!.guid);
        expect(child.components[0]!.sourceId).toBe("mesh");
      }
      expect(
        new Set(
          children.flatMap((child) =>
            child.components.map((component) => component.guid),
          ),
        ).size,
      ).toBe(6);
      (
        children[0]!.components[0]!.getVariable("settings") as { value: number }
      ).value = 7;
      expect(children[1]!.components[0]!.getVariable("settings")).toEqual({
        value: 1,
      });
      expect(mesh.properties.settings).toEqual({ value: 1 });
    } finally {
      runtime.stop();
    }
  });

  it("Attach Actor and Set Owner write parentId and ownerId before queries", async () => {
    const registry = createDefaultNodeRegistry();
    const parentGraph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [node(registry, "begin", "flow.event.beginPlay")],
      edges: [],
    };
    const childGraph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "self", "actor.getSelf"),
        node(registry, "parent", "actor.getOfClass", {
          "default:classId": "Anchor",
        }),
        node(registry, "attach", "actor.attach"),
        node(registry, "owner", "actor.setOwner"),
      ],
      edges: [
        edge("e1", "begin", "execOut", "attach", "execIn"),
        edge("e2", "self", "out", "attach", "target"),
        edge("e3", "parent", "out", "attach", "parent"),
        edge("e4", "attach", "execOut", "owner", "execIn"),
        edge("e5", "self", "out", "owner", "target"),
        edge("e6", "parent", "out", "owner", "owner"),
      ],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
    });
    await runtime.loadScripts([
      toScript(parentGraph, registry, "Anchor", "anchor-asset"),
      toScript(childGraph, registry, "Child", "child-attach-asset"),
    ]);
    const parent = runtime.spawnScriptedActor({ classId: "Anchor" });
    const child = runtime.spawnScriptedActor({ classId: "Child" });
    runtime.start();
    runtime.tick();
    expect(child?.getVariable("parentId")).toBe(parent?.guid);
    expect(child?.getVariable("ownerId")).toBe(parent?.guid);
    runtime.stop();
  });

  it("Call Interface uses compiled function implementations", async () => {
    const registry = createDefaultNodeRegistry();
    const pins = [
      { name: "exec", typeId: "exec", direction: "in" },
      { name: "then", typeId: "exec", direction: "out" },
    ];
    const implFn: LogicGraph = {
      id: "ApplyDamage",
      kind: "function",
      nodes: [
        node(registry, "in", "flow.function.input", { pins }),
        node(registry, "log", "debug.log", { "default:message": "damaged" }),
        node(registry, "out", "flow.function.output", { pins }),
      ],
      edges: [
        edge("e1", "in", "exec", "log", "execIn"),
        edge("e2", "log", "execOut", "out", "then"),
      ],
    };
    const dummy: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [node(registry, "begin", "flow.event.beginPlay")],
      edges: [],
    };
    const callerGraph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "self", "actor.getSelf"),
        node(registry, "call", "interface.call", {
          interfaceGuid: "iface-damageable",
          method: "ApplyDamage",
        }),
      ],
      edges: [
        edge("e1", "begin", "execOut", "call", "execIn"),
        edge("e2", "self", "out", "call", "target"),
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 8,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      {
        ...withFunctionExport(
          toScript(dummy, registry, "Enemy", "enemy-asset"),
          implFn,
          registry,
          "ApplyDamage",
        ),
        implementedInterfaces: ["iface-damageable"],
        interfaceImplementations: [
          {
            interfaceGuid: "iface-damageable",
            method: "ApplyDamage",
            exportName: "ApplyDamage",
          },
        ],
      },
      toScript(callerGraph, registry, "Enemy", "enemy-caller"),
    ]);
    const actor = runtime.spawnScriptedActor({
      classId: "Enemy",
      implementedInterfaces: ["iface-damageable"],
    });
    expect(actor).not.toBeNull();
    runtime.start();
    runtime.tick();
    expect(
      actor!.interfaceHandlers?.has(
        interfaceHandlerKey("iface-damageable", "ApplyDamage"),
      ),
    ).toBe(true);
    expect(commands.filter((c) => c.type === "log")).toHaveLength(1);
    runtime.stop();
  });

  it("binds ScriptInterface handlers from function implementations without a hand-passed array", async () => {
    const registry = createDefaultNodeRegistry();
    const pins = [
      { name: "exec", typeId: "exec", direction: "in" },
      { name: "then", typeId: "exec", direction: "out" },
    ];
    const implFn: LogicGraph = {
      id: "ApplyDamage",
      kind: "function",
      nodes: [
        node(registry, "in", "flow.function.input", { pins }),
        node(registry, "log", "debug.log", { "default:message": "damaged" }),
        node(registry, "out", "flow.function.output", { pins }),
      ],
      edges: [
        edge("e1", "in", "exec", "log", "execIn"),
        edge("e2", "log", "execOut", "out", "then"),
      ],
    };
    const dummy: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [node(registry, "begin", "flow.event.beginPlay")],
      edges: [],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 8,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      {
        ...withFunctionExport(
          toScript(dummy, registry, "Bruiser", "bruiser-asset"),
          implFn,
          registry,
          "ApplyDamage",
        ),
        implementedInterfaces: ["iface-damageable"],
        interfaceImplementations: [
          {
            interfaceGuid: "iface-damageable",
            method: "ApplyDamage",
            exportName: "ApplyDamage",
          },
        ],
      },
    ]);
    const actor = runtime.spawnScriptedActor({ classId: "Bruiser" });
    expect(actor).not.toBeNull();
    expect(actor!.implementedInterfaces).toEqual(["iface-damageable"]);
    expect(
      actor!.interfaceHandlers?.has(
        interfaceHandlerKey("iface-damageable", "ApplyDamage"),
      ),
    ).toBe(true);
    runtime.stop();
  });

  it("Call Interface returns pin defaults when the target does not implement the interface", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "self", "actor.getSelf"),
        node(registry, "call", "interface.call", {
          interfaceGuid: "iface-damageable",
          method: "ApplyDamage",
          pins: [
            { name: "applied", typeId: "bool", direction: "out" },
            { name: "remaining", typeId: "float", direction: "out" },
          ],
        }),
        node(registry, "print", "debug.print", {
          "default:key": "iface",
          "default:duration": 1,
        }),
      ],
      edges: [
        edge("e1", "begin", "execOut", "call", "execIn"),
        edge("e2", "self", "out", "call", "target"),
        edge("e3", "call", "execOut", "print", "execIn"),
        edge("e4", "call", "remaining", "print", "value"),
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 3,
      onCommand: (command) => commands.push(command),
    });
    runtime.getWorld().interfaceRegistry.register({
      guid: "iface-damageable",
      name: "Damageable",
      methods: [
        {
          name: "ApplyDamage",
          outputs: { applied: false, remaining: 0 },
        },
      ],
    });
    await runtime.loadScripts([
      toScript(graph, registry, "Dummy", "dummy-asset"),
    ]);
    runtime.spawnScriptedActor({ classId: "Dummy" });
    runtime.start();
    runtime.tick();
    expect(commands.filter((c) => c.type === "print")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: "iface",
          message: "0",
        }),
      ]),
    );
    runtime.stop();
  });

  it("LineTrace from a compiled graph ignores its own collider and draws the hit on the same tick", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "tick", "flow.event.tick"),
        node(registry, "trace", "physics.lineTrace", {
          "default:start": { x: 0, y: 10, z: 0 },
          "default:end": { x: 0, y: -1, z: 0 },
          "default:drawDebug": true,
        }),
        node(registry, "self", "actor.getSelf"),
        node(registry, "ignored", "array.make", { count: 1 }),
        node(registry, "print", "debug.print", {
          "default:key": "hit",
          "default:duration": 1,
        }),
      ],
      edges: [
        edge("e1", "tick", "execOut", "trace", "execIn"),
        edge("e2", "trace", "execOut", "print", "execIn"),
        edge("e3", "trace", "distance", "print", "value"),
        edge("e4", "self", "out", "ignored", "item0"),
        edge("e5", "ignored", "out", "trace", "actorsToIgnore"),
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 11,
      maxActors: 8,
      preferSoftwarePhysics: true,
      physicsWorld: "3d",
      onCommand: (command) => commands.push(command),
    });
    const world = runtime.getWorld();
    const ground = world.createActor({
      classId: "Actor",
      transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      },
    });
    ground.attachComponent(
      world.createComponent({
        classId: "RigidBodyComponent",
        variables: { motionType: "static", mass: 0, gravityScale: 0 },
      }),
    );
    ground.attachComponent(
      world.createComponent({
        classId: "ColliderComponent",
        variables: {
          shape: { kind: "box", halfExtents: { x: 5, y: 0.5, z: 5 } },
        },
      }),
    );
    world.spawnActorNow(ground);
    await runtime.loadScripts([
      toScript(graph, registry, "Tracer", "tracer-asset"),
    ]);
    const tracer = runtime.spawnScriptedActor({
      classId: "Tracer",
      transform: {
        position: { x: 0, y: 5, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      },
    })!;
    tracer.attachComponent(world.createComponent({
      classId: "RigidBodyComponent",
      variables: { motionType: "static", mass: 0, gravityScale: 0 },
    }));
    tracer.attachComponent(world.createComponent({
      classId: "ColliderComponent",
      variables: {
        shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
      },
    }));
    runtime.start();
    runtime.tick();
    runtime.tick();
    const prints = commands.filter((c) => c.type === "print");
    expect(
      prints.some((c) => String((c as { message: string }).message) === "9.5"),
    ).toBe(true);
    expect(runtime.getPhysicsSync()!.lineTrace(
      { x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: 0 },
    ).actorId).toBe(tracer.guid);
    expect(commands).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: "debugDraw", kind: "line",
        end: { x: 0, y: 0.5, z: 0 }, color: { x: 0, y: 1, z: 0, w: 1 },
      }),
      expect.objectContaining({
        type: "debugDraw", kind: "circle",
        center: { x: 0, y: 0.5, z: 0 }, color: { x: 1, y: 0, z: 0, w: 1 },
      }),
    ]));
    runtime.stop();
  });

  it("Project Cursor to Scene hits a box through the Play camera and draws debug", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "tick", "flow.event.tick"),
        node(registry, "project", "input.projectCursorToScene", {
          "default:drawDebug": true,
          "default:duration": 0,
        }),
        node(registry, "print", "debug.print", {
          "default:key": "hit",
          "default:duration": 1,
        }),
      ],
      edges: [
        edge("e1", "tick", "execOut", "project", "execIn"),
        edge("e2", "project", "execOut", "print", "execIn"),
        edge("e3", "project", "hit", "print", "value"),
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 11,
      maxActors: 8,
      preferSoftwarePhysics: true,
      physicsWorld: "3d",
      onCommand: (command) => commands.push(command),
    });
    const world = runtime.getWorld();
    const camera = world.createActor({
      classId: "Actor",
      transform: {
        position: { x: 0, y: 0, z: -10 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      },
    });
    camera.attachComponent(
      world.createComponent({
        classId: "CameraComponent",
        variables: {
          projectionMode: "perspective",
          fieldOfView: 60,
          orthographicSize: 5,
          nearClip: 0.1,
          farClip: 1000,
        },
      }),
    );
    world.spawnActorNow(camera);
    const ground = world.createActor({
      classId: "Actor",
      transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: { x: 1, y: 1, z: 1 },
      },
    });
    ground.attachComponent(
      world.createComponent({
        classId: "RigidBodyComponent",
        variables: { motionType: "static", mass: 0, gravityScale: 0 },
      }),
    );
    ground.attachComponent(
      world.createComponent({
        classId: "ColliderComponent",
        variables: {
          shape: { kind: "box", halfExtents: { x: 2, y: 2, z: 2 } },
        },
      }),
    );
    world.spawnActorNow(ground);
    await runtime.loadScripts([toScript(graph, registry, "Aim", "aim-asset")]);
    runtime.spawnScriptedActor({ classId: "Aim" });
    runtime.applySceneLayerResize(16, 9, 800, 600);
    runtime.start();
    runtime.pushInput([
      {
        kind: "pointer",
        tick: 0,
        pointerId: 1,
        phase: "move",
        x: 400,
        y: 300,
        button: 0,
      },
    ]);
    runtime.tick();
    runtime.tick();
    const prints = commands.filter((c) => c.type === "print");
    expect(
      prints.some((c) => String((c as { message: string }).message) === "true"),
    ).toBe(true);
    expect(
      commands.some(
        (c) =>
          c.type === "debugDraw" && (c as { kind?: string }).kind === "line",
      ),
    ).toBe(true);
    runtime.stop();
  });

  it("runs touch events once per finger record and projects a finger, including on the tick it lifts", async () => {
    const registry = createDefaultNodeRegistry();
    const print = (id: string, key: string) => node(registry, id, "debug.print", { "default:key": key, "default:duration": 1 });
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "began", "input.onTouchBegan"), print("print-began", "began"),
        node(registry, "moved", "input.onTouchMoved"), print("print-moved", "moved"),
        node(registry, "ended", "input.onTouchEnded"), print("print-ended", "ended"),
        node(registry, "tick", "flow.event.tick"),
        node(registry, "project", "input.projectTouchToScene", { "default:finger": 1, "default:drawDebug": false }),
        print("print-hit", "hit"),
        node(registry, "count", "input.getTouchCount"), print("print-count", "count"),
        node(registry, "second", "input.getTouch", { "default:index": 1 }), print("print-second", "second"),
        node(registry, "find", "input.findTouch", { "default:finger": 0 }), print("print-found", "found"),
      ],
      edges: [
        edge("e1", "began", "execOut", "print-began", "execIn"),
        edge("e2", "began", "finger", "print-began", "value"),
        edge("e3", "moved", "execOut", "print-moved", "execIn"),
        edge("e4", "moved", "finger", "print-moved", "value"),
        edge("e5", "ended", "execOut", "print-ended", "execIn"),
        edge("e6", "ended", "cancelled", "print-ended", "value"),
        edge("e7", "tick", "execOut", "project", "execIn"),
        edge("e8", "project", "execOut", "print-hit", "execIn"),
        edge("e9", "project", "hit", "print-hit", "value"),
        edge("e10", "print-hit", "execOut", "print-count", "execIn"),
        edge("e11", "count", "count", "print-count", "value"),
        edge("e12", "print-count", "execOut", "print-second", "execIn"),
        edge("e13", "second", "finger", "print-second", "value"),
        edge("e14", "print-second", "execOut", "print-found", "execIn"),
        edge("e15", "find", "found", "print-found", "value"),
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 11, maxActors: 8, preferSoftwarePhysics: true, physicsWorld: "3d",
      onCommand: (command) => commands.push(command),
    });
    const world = runtime.getWorld();
    const camera = world.createActor({ classId: "Actor", transform: {
      position: { x: 0, y: 0, z: -10 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } } });
    camera.attachComponent(world.createComponent({ classId: "CameraComponent", variables: { projectionMode: "perspective", fieldOfView: 60 } }));
    world.spawnActorNow(camera);
    const box = world.createActor({ classId: "Actor" });
    box.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType: "static", mass: 0, gravityScale: 0 } }));
    box.attachComponent(world.createComponent({ classId: "ColliderComponent", variables: { shape: { kind: "box", halfExtents: { x: 20, y: 20, z: 20 } } } }));
    world.spawnActorNow(box);
    await runtime.loadScripts([toScript(graph, registry, "Toucher", "toucher-asset")]);
    runtime.spawnScriptedActor({ classId: "Toucher" });
    runtime.applySceneLayerResize(16, 9, 800, 600);
    runtime.start();
    // Queries see bodies as of the last physics step.
    runtime.tick();
    const finger = (pointerId: number, phase: "down" | "move" | "up" | "cancel", x: number, y: number) =>
      ({ kind: "pointer", tick: 0, pointerId, phase, x, y, button: phase === "move" ? -1 : 0, pointerType: "touch" }) as const;
    const tick = (events: Parameters<typeof runtime.pushInput>[0]) => {
      const start = commands.length;
      runtime.pushInput(events);
      runtime.tick();
      return commands.slice(start).flatMap((c) => c.type === "print" ? [`${c.key}=${c.message}`] : []);
    };
    try {
      // Finger 1 is over the box at the view's centre; finger 0 is in a corner.
      expect(tick([finger(7, "down", 10, 10), finger(8, "down", 400, 300)]))
        .toEqual(["began=0", "began=1", "hit=true", "count=2", "second=1", "found=true"]);
      expect(tick([finger(8, "move", 402, 300)])).toEqual(["moved=1", "hit=true", "count=2", "second=1", "found=true"]);
      // Lifted fingers stay listed, and projectable, for the tick they lift on.
      expect(tick([finger(7, "cancel", 10, 10), finger(8, "up", 402, 300)]))
        .toEqual(["ended=true", "ended=false", "hit=true", "count=2", "second=1", "found=true"]);
      // No touch matches: Get Touch reports Finger -1 and Find Touch nothing found.
      expect(tick([])).toEqual(["hit=false", "count=0", "second=-1", "found=false"]);
    } finally {
      runtime.stop();
    }
  });

  it("reads tilt through Get Device Motion, calibrates on a tap, and asks the host for motion once", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "tick", "flow.event.tick"),
        node(registry, "motion", "input.getDeviceMotion"),
        node(registry, "tilt", "vector.break2"),
        node(registry, "print", "debug.print", { "default:key": "tilt", "default:duration": 1 }),
        node(registry, "began", "input.onTouchBegan"),
        node(registry, "calibrate", "input.calibrateTilt"),
      ],
      edges: [
        edge("e1", "tick", "execOut", "print", "execIn"),
        edge("e2", "motion", "tilt", "tilt", "in"),
        edge("e3", "tilt", "x", "print", "value"),
        edge("e4", "began", "execOut", "calibrate", "execIn"),
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 3, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command) });
    await runtime.loadScripts([toScript(graph, registry, "Tilter", "tilter-asset")]);
    runtime.spawnScriptedActor({ classId: "Tilter" });
    runtime.start();
    // The right side 15° down: half of a full tilt.
    const pose = { kind: "motion", tick: 0, beta: 0, gamma: 15, screenAngle: 0, accelerationX: 0, accelerationY: 0, accelerationZ: 0,
      peakAcceleration: 0, rotationX: 0, rotationY: 0, rotationZ: 0 } as const;
    const tick = (events: Parameters<typeof runtime.pushInput>[0]) => {
      const start = commands.length;
      runtime.pushInput(events);
      runtime.tick();
      return commands.slice(start).flatMap((c) => c.type === "print" ? [c.message] : []);
    };
    try {
      expect(tick([pose])).toEqual(["0.5"]);
      tick([{ kind: "pointer", tick: 0, pointerId: 1, phase: "down", x: 5, y: 5, button: 0, pointerType: "touch" }]);
      expect(tick([pose])).toEqual(["0"]);
      expect(commands.filter((c) => c.type === "requestDeviceMotion")).toHaveLength(1);
    } finally {
      runtime.stop();
    }
  });

  it("asks the host for motion on the first tick when a binding reads tilt or shake, and not otherwise", async () => {
    const motionCommands = async (code: string) => {
      const commands: CommandMessage[] = [];
      const runtime = createInProcessRuntime({
        seed: 3, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
        inputAssets: [{ guid: "lean", name: "Lean", type: "InputAxis", valueType: "1d", bindings: [{ id: "b", device: "touch", code }] }],
      });
      runtime.start();
      runtime.tick();
      runtime.tick();
      runtime.stop();
      return commands.filter((c) => c.type === "requestDeviceMotion").length;
    };
    expect(await motionCommands("tilt-x")).toBe(1);
    expect(await motionCommands("shake")).toBe(1);
    expect(await motionCommands("pinch")).toBe(0);
  });

  it.each([
    { name: "a release player draws no unset trace", traceDebugDraw: false, options: "undefined", drawn: false },
    { name: "a release player draws no explicit trace", traceDebugDraw: false, options: "{ drawDebug: true }", drawn: false },
    { name: "Play draws no unset trace", traceDebugDraw: undefined, options: "undefined", drawn: false },
    { name: "Play draws no trace whose options leave it out", traceDebugDraw: undefined, options: "{ duration: 1 }", drawn: false },
    { name: "Play draws an explicit trace", traceDebugDraw: true, options: "{ drawDebug: true }", drawn: true },
    { name: "Play honors drawDebug false", traceDebugDraw: true, options: "{ drawDebug: false }", drawn: false },
  ])("$name", async ({ traceDebugDraw, options, drawn }) => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 11, preferSoftwarePhysics: true, traceDebugDraw,
      onCommand: (command) => commands.push(command),
    });
    try {
      const world = runtime.getWorld();
      const camera = world.createActor({ classId: "Actor" });
      camera.attachComponent(world.createComponent({ classId: "CameraComponent", variables: { projectionMode: "perspective" } }));
      world.spawnActorNow(camera);
      await runtime.loadScripts([{
        assetGuid: "aim-script",
        classId: "Aim",
        parentClassId: "Actor",
        source: `export function onTick(ctx) {
          ctx.lineTrace({ x: 0, y: 5, z: 0 }, { x: 0, y: -5, z: 0 }, undefined, ${options});
          ctx.projectCursorToScene(undefined, ${options});
          ctx.drawDebug({ kind: "point", position: { x: 0, y: 0, z: 0 }, color: { x: 1, y: 1, z: 1, w: 1 }, duration: 0 });
        }`,
        anchors: [],
        entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
      }]);
      runtime.spawnScriptedActor({ classId: "Aim" });
      runtime.start();
      runtime.tick();
      expect(commands.filter((command) => command.type === "debugDraw").map((command) => (command as { kind: string }).kind))
        // ctx.drawDebug (the Draw Debug nodes) is never gated by the switch.
        .toEqual(drawn ? ["line", "line", "point"] : ["point"]);
    } finally {
      runtime.stop();
    }
  });

  it("Project Cursor to Scene casts from a parented Play camera's world pose", async () => {
    const settings = createDefaultSceneSettings();
    settings.defaultCameraActorId = "camera";
    const runtime = createInProcessRuntime({
      seed: 11,
      maxActors: 8,
      preferSoftwarePhysics: true,
      physicsWorld: "3d",
      playScene: {
        name: "Aim",
        viewportMode: "3d",
        settings,
        folders: [],
        actors: [
          // A quarter turn about +Y maps the camera's local forward (+Z) to world +X.
          createActor("rig", "Rig", {
            transform: { position: [5, 0, 0], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], scale: [1, 1, 1] },
          }),
          createActor("camera", "Camera", {
            parentId: "rig",
            transform: { position: [0, 0, -10], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
            components: [{ id: "lens", classId: "CameraComponent",
              properties: { projectionMode: "perspective", fieldOfView: 60, nearClip: 0.1, farClip: 1000 } }],
          }),
          createActor("ground", "Ground", {
            components: [
              { id: "body", classId: "RigidBodyComponent", properties: { motionType: "static", mass: 0, gravityScale: 0 } },
              { id: "box", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 2, y: 2, z: 2 } } } },
            ],
          }),
        ],
      },
    });
    runtime.realizePlayWorld();
    await runtime.loadScripts([{
      assetGuid: "aim-world-asset",
      classId: "AimWorld",
      parentClassId: "Actor",
      anchors: [],
      source: [
        "export function aim(ctx) {",
        "  const ray = ctx.projectCursorToScene(undefined, { drawDebug: false });",
        "  ctx.$setVariable('origin', ray.worldOrigin);",
        "  ctx.$setVariable('direction', ray.worldDirection);",
        "  ctx.$setVariable('location', ray.location);",
        "}",
      ].join("\n"),
      entryPoints: [{ name: "aim", event: "Aim", isAsync: false }],
    }]);
    const aimer = runtime.spawnScriptedActor({ classId: "AimWorld" })!;
    runtime.applySceneLayerResize(16, 9, 800, 600);
    runtime.start();
    runtime.pushInput([
      { kind: "pointer", tick: 0, pointerId: 1, phase: "move", x: 400, y: 300, button: 0 },
    ]);
    runtime.tick();
    runtime.invokeScriptEvent("AimWorld", "Aim", aimer);
    // World camera position: (5, 0, 0) + quarter turn of (0, 0, -10) = (-5, 0, 0).
    // The centre ray starts one near-clip distance along +X and meets the box face at x = -2.
    const near = (x: number, y: number, z: number) =>
      ({ x: expect.closeTo(x, 6), y: expect.closeTo(y, 6), z: expect.closeTo(z, 6) });
    expect(aimer.getVariable("origin")).toEqual(near(-4.9, 0, 0));
    expect(aimer.getVariable("direction")).toEqual(near(1, 0, 0));
    expect(aimer.getVariable("location")).toEqual(near(-2, 0, 0));
    runtime.stop();
  });

  it("Show Cursor and Hide Cursor emit setCursorVisible commands", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "show", "input.showCursor"),
        node(registry, "hide", "input.hideCursor"),
      ],
      edges: [
        edge("e1", "begin", "execOut", "show", "execIn"),
        edge("e2", "show", "execOut", "hide", "execIn"),
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(graph, registry, "CursorHud", "cursor-asset"),
    ]);
    runtime.spawnScriptedActor({ classId: "CursorHud" });
    const vis = commands.filter((c) => c.type === "setCursorVisible");
    expect(vis).toEqual([
      expect.objectContaining({ type: "setCursorVisible", visible: true }),
      expect.objectContaining({ type: "setCursorVisible", visible: false }),
    ]);
    runtime.stop();
  });

  it("runs GameInstance subclass Begin Play when gameInstanceClass is set", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "print", "debug.print", {
          "default:value": "gi-ready",
          "default:key": "gi",
          "default:duration": 1,
        }),
      ],
      edges: [edge("e1", "begin", "execOut", "print", "execIn")],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      gameInstanceClass: "MyGame",
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(graph, registry, "MyGame", "gi-asset"),
    ]);
    runtime.start();
    runtime.tick();
    expect(commands.filter((c) => c.type === "print")).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: "gi" })]),
    );
    expect(runtime.getWorld().gameInstance?.classId).toBe("MyGame");
    runtime.stop();
  });

  it("emits a playSound command when Begin Play runs Play Sound Attached", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "play", "audio.playAttached", {
          "default:asset": "jump.wav",
          "default:volume": 0.5,
        }),
      ],
      edges: [edge("e1", "begin", "execOut", "play", "execIn")],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(graph, registry, "Speaker", "audio-asset"),
    ]);
    runtime.spawnScriptedActor({ classId: "Speaker" });
    runtime.start();
    runtime.tick();
    expect(commands.filter((command) => command.type === "playSound")).toEqual([
      expect.objectContaining({
        type: "playSound",
        assetGuid: "jump.wav",
        volume: 0.5,
        emitterActorGuid: expect.any(String),
      }),
    ]);
    runtime.stop();
  });

  it("emits setChannelVolume and setGlobalVolume from audio mixer nodes", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "channel", "audio.setChannelVolume", {
          "default:channel": "ch-1",
          "default:volume": 0.25,
        }),
        node(registry, "global", "audio.setGlobalVolume", {
          "default:volume": 0.8,
        }),
      ],
      edges: [
        edge("e1", "begin", "execOut", "channel", "execIn"),
        edge("e2", "channel", "execOut", "global", "execIn"),
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(graph, registry, "Mixer", "mixer-asset"),
    ]);
    runtime.spawnScriptedActor({ classId: "Mixer" });
    runtime.start();
    runtime.tick();
    expect(
      commands.filter((command) => command.type === "setChannelVolume"),
    ).toEqual([
      { type: "setChannelVolume", channelGuid: "ch-1", volume: 0.25 },
    ]);
    expect(
      commands.filter((command) => command.type === "setGlobalVolume"),
    ).toEqual([{ type: "setGlobalVolume", volume: 0.8 }]);
    runtime.stop();
  });

  it("requests session output settings when Begin Play runs Set Render Resolution", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "res", "scalability.setResolution", {
          "default:width": 800,
          "default:height": 600,
        }),
      ],
      edges: [edge("e1", "begin", "execOut", "res", "execIn")],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      toScript(graph, registry, "CameraRig", "render-asset"),
    ]);
    runtime.spawnScriptedActor({ classId: "CameraRig" });
    runtime.start();
    runtime.tick();
    expect(
      commands.filter((command) => command.type === "setScalability"),
    ).toEqual([
      expect.objectContaining({
        type: "setScalability",
        transaction: expect.objectContaining({ overrides: { width: 800, height: 600, customResolution: true, blackBars: true } }),
      }),
    ]);
    runtime.stop();
  });

  it("emits possessCamera when Begin Play runs camera.possess", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "self", "actor.getSelf"),
        node(registry, "possess", "camera.possess"),
      ],
      edges: [
        edge("e1", "begin", "execOut", "possess", "execIn"),
        edge("e2", "self", "out", "possess", "target"),
      ],
    };
    const commands: CommandMessage[] = [];
    const settings = createDefaultSceneSettings();
    const runtime = createInProcessRuntime({
      seed: 1,
      onCommand: (command) => commands.push(command),
      playScene: {
        name: "Cam",
        viewportMode: "3d",
        settings,
        folders: [],
        actors: [
          createActor("rig", "Rig", {
            classId: "CameraRig",
            components: [
              {
                id: "cam",
                classId: "CameraComponent",
                properties: { projectionMode: "perspective", fieldOfView: 60 },
              },
            ],
          }),
        ],
      },
    });
    await runtime.loadScripts([
      toScript(graph, registry, "CameraRig", "possess-asset"),
    ]);
    runtime.realizePlayWorld();
    runtime.start();
    runtime.tick();
    expect(
      commands.filter((command) => command.type === "possessCamera"),
    ).toEqual([expect.objectContaining({ type: "possessCamera", slotId: 0 })]);
    runtime.stop();
  });

  it("Get/Set Variable on self reads and writes instance variables", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "set", "variables.set", {
          variableName: "Health",
          typeId: "float",
          implicitSelf: true,
          "default:value": 7,
        }),
        node(registry, "get", "variables.get", {
          variableName: "Health",
          typeId: "float",
          implicitSelf: true,
        }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "begin", "execOut", "set", "execIn"),
        edge("e2", "set", "execOut", "log", "execIn"),
        edge("e3", "get", "value", "log", "message"),
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      {
        ...toScript(graph, registry, "Hero", "hero-vars"),
        variables: [{ name: "Health", type: "float", defaultValue: 0 }],
      },
    ]);
    const actor = runtime.spawnScriptedActor({ classId: "Hero" });
    expect(actor?.getVariable("$Health")).toBe(7);
    const logs = commands.filter((c) => c.type === "log");
    expect(String((logs[0] as { message: string }).message)).toContain("7");
    runtime.stop();
  });

  it("Get/Set Variable on a Target instance uses getVariableFrom / setVariableOn", async () => {
    const registry = createDefaultNodeRegistry();
    const caller: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "spawn", "actor.spawn", { "default:classId": "Guard" }),
        node(registry, "set", "variables.set", {
          variableName: "Health",
          typeId: "float",
          classId: "Guard",
          implicitSelf: false,
          "default:value": 11,
        }),
        node(registry, "get", "variables.get", {
          variableName: "Health",
          typeId: "float",
          classId: "Guard",
          implicitSelf: false,
        }),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "begin", "execOut", "spawn", "execIn"),
        edge("e2", "spawn", "execOut", "set", "execIn"),
        edge("e3", "set", "execOut", "log", "execIn"),
        edge("e4", "spawn", "out", "set", "target"),
        edge("e5", "spawn", "out", "get", "target"),
        edge("e6", "get", "value", "log", "message"),
      ],
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      onCommand: (command) => commands.push(command),
    });
    await runtime.loadScripts([
      {
        assetGuid: "guard-asset",
        classId: "Guard",
        source:
          "//# sourceURL=haptic:///guard-asset.js\nexport function onBeginPlay(ctx) {}\n",
        anchors: [],
        entryPoints: [
          { name: "onBeginPlay", event: "onBeginPlay", isAsync: false },
        ],
        variables: [{ name: "Health", type: "float", defaultValue: 0 }],
      },
      toScript(caller, registry, "Caller", "caller-asset"),
    ]);
    runtime.spawnScriptedActor({ classId: "Caller" });
    await vi.waitFor(() => expect(commands.filter((command) => command.type === "log")).toHaveLength(1));
    const logs = commands.filter((c) => c.type === "log");
    expect(String((logs[0] as { message: string }).message)).toContain("11");
    runtime.stop();
  });
});
