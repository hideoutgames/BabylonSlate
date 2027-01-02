import { describe, expect, it } from "vitest";
import {
  compileGraph,
  compileTransitionRuleGraph,
  objectRef,
  validateGraphs,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";
import { animationNodes } from "./animation";
import { classVariableKey } from "@haptic/core";

function node(
  registry: NodeRegistry,
  id: string,
  typeId: string,
  properties: Record<string, unknown> = {},
): GraphNode {
  const def = registry.get(typeId);
  if (!def) throw new Error(`missing node ${typeId}`);
  return {
    id,
    typeId,
    position: { x: 0, y: 0 },
    pins: def.pins(properties),
    properties,
  };
}

function loadEvaluate(source: string): (ctx: Record<string, unknown>) => {
  enter: boolean;
  exit: boolean;
} {
  const body = source.replace(/export\s+function\s+/g, "function ");
  const fn = new Function(`${body}\nreturn { evaluate };`);
  return (fn() as { evaluate: (ctx: Record<string, unknown>) => {
    enter: boolean;
    exit: boolean;
  } }).evaluate;
}

describe("animation nodes", () => {
  it("keeps Enter State and Exit State as optional bool sinks", () => {
    const registry = createDefaultNodeRegistry();
    const enter = registry.get("anim.rule.enterState")!.pins({});
    const exit = registry.get("anim.rule.exitState")!.pins({});
    expect(enter).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "value",
          direction: "in",
          type: { kind: "bool" },
          optional: true,
        }),
      ]),
    );
    expect(exit).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "value",
          direction: "in",
          type: { kind: "bool" },
          optional: true,
        }),
      ]),
    );
  });

  it("compiles disconnected Enter State and Exit State as true", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "rule",
      kind: "event",
      nodes: [
        node(registry, "enter-state", "anim.rule.enterState"),
        node(registry, "exit-state", "anim.rule.exitState"),
      ],
      edges: [],
    };
    const compiled = compileTransitionRuleGraph(graph, {
      assetGuid: "anim-1",
      registry,
    });
    const evaluate = loadEvaluate(compiled.source);
    expect(evaluate({})).toEqual({ enter: true, exit: true });
  });

  it("compiles an Enter State and Exit State value as authored", () => {
    const registry = createDefaultNodeRegistry();
    const compiled = compileTransitionRuleGraph({
      id: "rule",
      kind: "event",
      nodes: [
        node(registry, "enter-state", "anim.rule.enterState", { "default:value": false }),
        node(registry, "exit-state", "anim.rule.exitState", { "default:value": true }),
      ],
      edges: [],
    }, { assetGuid: "anim-1", registry });
    expect(loadEvaluate(compiled.source)({})).toEqual({ enter: false, exit: true });
  });

  it("compiles a disabled Exit State as true even when wired", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "rule",
      kind: "event",
      nodes: [
        node(registry, "enter-state", "anim.rule.enterState"),
        node(registry, "exit-state", "anim.rule.exitState", {
          __disabled: true,
        }),
        node(registry, "get-moving", "variables.get", {
          variableName: "moving",
          typeId: "bool",
          implicitSelf: true,
        }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "get-moving",
          sourcePinId: "value",
          targetNodeId: "exit-state",
          targetPinId: "value",
        },
      ],
    };
    const compiled = compileTransitionRuleGraph(graph, {
      assetGuid: "anim-1",
      registry,
    });
    const evaluate = loadEvaluate(compiled.source);
    expect(
      evaluate({
        $getVariable: () => false,
      }),
    ).toEqual({ enter: true, exit: true });
  });

  it("compiles a Get Variable wired to Exit State", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "rule",
      kind: "event",
      nodes: [
        node(registry, "enter-state", "anim.rule.enterState"),
        node(registry, "exit-state", "anim.rule.exitState"),
        node(registry, "get-moving", "variables.get", {
          variableName: "moving",
          typeId: "bool",
          implicitSelf: true,
        }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "get-moving",
          sourcePinId: "value",
          targetNodeId: "exit-state",
          targetPinId: "value",
        },
      ],
    };
    const compiled = compileTransitionRuleGraph(graph, {
      assetGuid: "anim-1",
      registry,
    });
    const evaluate = loadEvaluate(compiled.source);
    expect(
      evaluate({
        $getVariable: (key: string) => key === classVariableKey("moving"),
      }),
    ).toEqual({ enter: true, exit: true });
    expect(
      evaluate({
        $getVariable: () => false,
      }),
    ).toEqual({ enter: true, exit: false });
  });

  it("reads animation state facts from ctx.animFacts", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "rule",
      kind: "event",
      nodes: [
        node(registry, "enter-state", "anim.rule.enterState"),
        node(registry, "exit-state", "anim.rule.exitState"),
        node(registry, "time", "anim.state.normalisedTime"),
        node(registry, "cmp", "math.greaterEqual", { "default:b": 0.8 }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "time",
          sourcePinId: "value",
          targetNodeId: "cmp",
          targetPinId: "a",
        },
        {
          id: "e2",
          sourceNodeId: "cmp",
          sourcePinId: "out",
          targetNodeId: "exit-state",
          targetPinId: "value",
        },
      ],
    };
    const compiled = compileTransitionRuleGraph(graph, {
      assetGuid: "anim-1",
      registry,
    });
    const evaluate = loadEvaluate(compiled.source);
    expect(
      evaluate({ animFacts: { normalisedTime: 0.4 } }),
    ).toEqual({ enter: true, exit: false });
    expect(
      evaluate({ animFacts: { normalisedTime: 0.9 } }),
    ).toEqual({ enter: true, exit: true });
  });

  it("binds Animation Object lifecycle events", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "object",
      kind: "event",
      nodes: [
        node(registry, "init", "anim.event.initialize"),
        node(registry, "update", "anim.event.update"),
      ],
      edges: [],
    };
    const compiled = compileGraph(graph, {
      assetGuid: "anim-1",
      registry,
    });
    expect(compiled.entryPoints.map((entry) => entry.event)).toEqual([
      "onInitializeAnimation",
      "onUpdateAnimation",
    ]);
  });

  it("runs each Animation Event node only for its own name: a single event through Then, a window through Begin and End", () => {
    const registry = createDefaultNodeRegistry();
    const print = (id: string, text: string) => node(registry, id, "debug.printString", { "default:inString": text });
    const graph: LogicGraph = {
      id: "object",
      kind: "event",
      nodes: [
        node(registry, "step", "anim.event.notify", { eventName: "Footstep" }),
        node(registry, "hit", "anim.event.notify", { eventName: "Hit", window: true }),
        print("step-print", "step"),
        print("hit-begin", "hit begin"),
        print("hit-end", "hit end"),
      ],
      edges: [
        { id: "e1", sourceNodeId: "step", sourcePinId: "execOut", targetNodeId: "step-print", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "hit", sourcePinId: "begin", targetNodeId: "hit-begin", targetPinId: "execIn" },
        { id: "e3", sourceNodeId: "hit", sourcePinId: "end", targetNodeId: "hit-end", targetPinId: "execIn" },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "anim-1", registry });
    expect(compiled.entryPoints.map((entry) => entry.event)).toEqual(["onAnimNotify", "onAnimNotify"]);
    const body = compiled.source.replace(/export\s+function\s+/g, "function ");
    const names = compiled.entryPoints.map((entry) => entry.name);
    const entries = new Function(`${body}\nreturn [${names.join(", ")}];`)() as Array<(ctx: unknown) => void>;
    const heard = (name: string, phase: string) => {
      const printed: string[] = [];
      const ctx = { args: { name, phase, animation: "" }, print: (text: string) => printed.push(text) };
      for (const entry of entries) entry(ctx);
      return printed;
    };
    expect(heard("Footstep", "event")).toEqual(["step"]);
    expect(heard("Hit", "begin")).toEqual(["hit begin"]);
    expect(heard("Hit", "end")).toEqual(["hit end"]);
    expect(heard("Landing", "event")).toEqual([]);
  });

  it("warns when Get or Set Anim Graph Variable has no Name typed or wired", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "object",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "set", "anim.actor.setVariable", { "default:name": "" }),
        node(registry, "named", "anim.actor.setVariable", { "default:name": "speed" }),
        node(registry, "read", "anim.actor.getVariable"),
        node(registry, "print", "debug.printString"),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "set", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "set", sourcePinId: "execOut", targetNodeId: "named", targetPinId: "execIn" },
        { id: "e3", sourceNodeId: "named", sourcePinId: "execOut", targetNodeId: "print", targetPinId: "execIn" },
        { id: "e4", sourceNodeId: "read", sourcePinId: "value", targetNodeId: "print", targetPinId: "inString" },
      ],
    };
    expect(validateGraphs([graph], { assetGuid: "a" }, { registry })
      .filter((entry) => entry.code === "anim.variable_name")
      .map((entry) => [entry.severity, entry.nodeId, entry.pinId, entry.message]))
      .toEqual([
        ["warning", "set", "name", "Set Anim Graph Variable has no Name, so it sets nothing. Type the name of a variable of the Animation Graph."],
        ["warning", "read", "name", "Get Anim Graph Variable has no Name, so it reads nothing. Type the name of a variable of the Animation Graph."],
      ]);
  });

  it("takes an AnimationGraphComponent target on Get and Set Anim Graph Variable", () => {
    const getPins = animationNodes.find(
      (entry) => entry.id === "anim.actor.getVariable",
    )!.pins({});
    const setPins = animationNodes.find(
      (entry) => entry.id === "anim.actor.setVariable",
    )!.pins({});
    const target = {
      id: "target",
      direction: "in" as const,
      type: objectRef("AnimationGraphComponent"),
    };
    expect(getPins).toEqual(expect.arrayContaining([expect.objectContaining(target)]));
    expect(setPins.map((pin) => pin.id)).toEqual([
      "execIn",
      "execOut",
      "target",
      "name",
      "value",
    ]);
    expect(setPins.find((pin) => pin.id === "target")).toEqual(
      expect.objectContaining(target),
    );
  });

  it("takes an AnimationGraphComponent target on Get Current State and Jump to State", () => {
    const getPins = animationNodes.find(
      (entry) => entry.id === "anim.actor.getCurrentState",
    )!.pins({});
    const jumpPins = animationNodes.find(
      (entry) => entry.id === "anim.actor.jumpToState",
    )!.pins({});
    const target = {
      id: "target",
      direction: "in" as const,
      type: objectRef("AnimationGraphComponent"),
    };
    expect(getPins.map((pin) => pin.id)).toEqual(["target", "name", "id"]);
    expect(getPins[0]).toEqual(expect.objectContaining(target));
    expect(jumpPins.map((pin) => pin.id)).toEqual([
      "execIn",
      "execOut",
      "target",
      "state",
    ]);
    expect(jumpPins.find((pin) => pin.id === "target")).toEqual(
      expect.objectContaining(target),
    );
  });

  it("compiles Actor Anim Graph control nodes against ctx helpers", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "hero",
      kind: "event",
      nodes: [
        node(registry, "tick", "flow.event.tick"),
        node(registry, "jump", "anim.actor.jumpToState", { "default:state": "Run" }),
        node(registry, "get", "anim.actor.getCurrentState"),
        node(registry, "graph", "component.getNamed", {
          componentClassId: "AnimationGraphComponent",
          implicitSelf: true,
        }),
        node(registry, "read", "anim.actor.getVariable", { "default:name": "moving" }),
        node(registry, "set", "anim.actor.setVariable", {
          "default:name": "moving",
          "default:value": true,
        }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "tick",
          sourcePinId: "execOut",
          targetNodeId: "set",
          targetPinId: "execIn",
        },
        {
          id: "e2",
          sourceNodeId: "set",
          sourcePinId: "execOut",
          targetNodeId: "jump",
          targetPinId: "execIn",
        },
        {
          id: "e3",
          sourceNodeId: "read",
          sourcePinId: "value",
          targetNodeId: "set",
          targetPinId: "value",
        },
        {
          id: "e4",
          sourceNodeId: "get",
          sourcePinId: "name",
          targetNodeId: "jump",
          targetPinId: "state",
        },
        {
          id: "e5",
          sourceNodeId: "graph",
          sourcePinId: "out",
          targetNodeId: "set",
          targetPinId: "target",
        },
        {
          id: "e6",
          sourceNodeId: "graph",
          sourcePinId: "out",
          targetNodeId: "read",
          targetPinId: "target",
        },
        {
          id: "e7",
          sourceNodeId: "graph",
          sourcePinId: "out",
          targetNodeId: "jump",
          targetPinId: "target",
        },
        {
          id: "e8",
          sourceNodeId: "graph",
          sourcePinId: "out",
          targetNodeId: "get",
          targetPinId: "target",
        },
      ],
    };
    const compiled = compileGraph(graph, {
      assetGuid: "hero-1",
      registry,
    });
    expect(compiled.source).toMatch(
      /ctx\.setAnimGraphVariable\([^,]+,\s*[^,]+,\s*[^)]+\)/,
    );
    expect(compiled.source).toMatch(/ctx\.getAnimGraphVariable\([^,]+,\s*[^)]+\)/);
    expect(compiled.source).toMatch(
      /ctx\.jumpAnimGraphState\([^,]+,\s*[^)]+\)/,
    );
    expect(compiled.source).toMatch(/ctx\.getAnimGraphCurrentState\([^)]+\)/);
  });
});

describe("Play Slot Animation's exec outputs", () => {
  const registry = createDefaultNodeRegistry();
  const edge = (source: string, sourcePin: string, target: string, targetPin: string) =>
    ({ id: `${source}.${sourcePin}>${target}`, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: targetPin });
  /** Begin Play → Play Slot Animation; On Blend Out → Delay → log, On Completed → log, On Interrupted → log. */
  function play(graph: () => { destroyed?: boolean } | null, enabledState?: string) {
    const compiled = compileGraph({
      id: "g", kind: "event",
      nodes: [
        node(registry, "entry", "flow.event.beginPlay"), node(registry, "graph", "component.get", { "default:classId": "AnimationGraphComponent" }),
        node(registry, "slot", "anim.actor.playSlotAnimation", enabledState ? { enabledState } : {}), node(registry, "delay", "timers.delay"),
        node(registry, "out", "debug.log", { category: "Blended" }), node(registry, "done", "debug.log", { category: "Completed" }), node(registry, "cut", "debug.log", { category: "Interrupted" }),
      ],
      edges: [
        edge("entry", "execOut", "slot", "execIn"), edge("graph", "out", "slot", "target"), edge("slot", "onBlendOut", "delay", "execIn"),
        edge("delay", "execOut", "out", "execIn"), edge("slot", "onCompleted", "done", "execIn"), edge("slot", "onInterrupted", "cut", "execIn"),
      ],
    }, { assetGuid: "a", registry });
    const onBeginPlay = new Function(`${compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ")}\nreturn onBeginPlay;`)() as (ctx: unknown) => unknown;
    const logs: string[] = [];
    const waits = new Map<string, (result: boolean) => void>();
    const delays: Array<() => void> = [];
    let plays = 0;
    let ended = false;
    const entry = onBeginPlay({
      self: {}, getComponent: graph,
      nullAccess: () => logs.push("null"), destroyedAccess: () => logs.push("destroyed"),
      playSlotAnimation: (target: { destroyed?: boolean } | null) => target && !target.destroyed ? (plays += 1) : 0,
      waitSlotAnimation: (handle: number, phase: string) =>
        handle > 0 || phase === "completed" ? { then: (resolve: (value: boolean) => void) => { waits.set(`${handle}:${phase}`, resolve); } } : false,
      delay: () => ({ then: (resolve: () => void) => { delays.push(resolve); } }),
      formatValue: (value: unknown) => value,
      log: (_severity: string, category: string) => logs.push(category),
    });
    (entry as PromiseLike<unknown>).then(() => { ended = true; });
    return { logs, waits, delays, plays: () => plays, ended: () => ended };
  }

  it("runs On Completed when the play ends, whatever On Blend Out still waits for", () => {
    const { logs, waits, delays, plays, ended } = play(() => ({}));
    expect(plays()).toBe(1);
    waits.get("1:blendOut")!(true);
    expect(logs).toEqual([]);
    waits.get("1:completed")!(true);
    expect([logs, ended()]).toEqual([["Completed"], false]);
    delays[0]!();
    expect([logs, ended()]).toEqual([["Completed", "Blended"], true]);
  });

  it("runs On Interrupted for a play that was stopped, whatever On Blend Out still waits for, and alone without a Target", () => {
    const stopped = play(() => ({}));
    stopped.waits.get("1:blendOut")!(true);
    stopped.waits.get("1:completed")!(false);
    expect([stopped.logs, stopped.ended()]).toEqual([["Interrupted"], false]);
    stopped.delays[0]!();
    expect([stopped.logs, stopped.ended()]).toEqual([["Interrupted", "Blended"], true]);
    for (const [target, report] of [[null, "null"], [{ destroyed: true }, "destroyed"]] as const) {
      const none = play(() => target);
      expect([none.logs, none.plays(), none.ended()]).toEqual([[report], 0, false]);
      none.waits.get("0:completed")!(false);
      expect([none.logs, none.ended()]).toEqual([[report, "Interrupted"], true]);
    }
  });

  it("goes on through On Blend Out and then On Completed when it is skipped, as if it had played through", () => {
    const { logs, delays, plays } = play(() => ({}), "disabled");
    expect([logs, plays()]).toEqual([["Completed"], 0]);
    delays[0]!();
    expect(logs).toEqual(["Completed", "Blended"]);
  });

  it("writes what On Completed and On Interrupted both lead to once, however many plays follow each other", () => {
    const size = (count: number) => {
      const ids = Array.from({ length: count }, (_, index) => `slot${index}`);
      return compileGraph({
        id: "g", kind: "event",
        nodes: [node(registry, "entry", "flow.event.beginPlay"), node(registry, "graph", "component.get", { "default:classId": "AnimationGraphComponent" }),
          ...ids.map((id) => node(registry, id, "anim.actor.playSlotAnimation")), node(registry, "done", "debug.log", { category: "Done" })],
        edges: [edge("entry", "execOut", "slot0", "execIn"), ...ids.flatMap((id, index) => [edge("graph", "out", id, "target"),
          ...["onCompleted", "onInterrupted"].map((output) => edge(id, output, ids[index + 1] ?? "done", "execIn"))])],
      }, { assetGuid: "a", registry }).source;
    };
    expect(size(12).split('"Done"').length).toBe(2);
    expect(size(12).split("ctx.playSlotAnimation(").length).toBe(13);
  });
});
