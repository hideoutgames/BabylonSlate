import { describe, expect, it } from "vitest";
import { compileGraph } from "./compile";
import type { CompileOptions } from "./compile-types";
import type { GraphEdge, GraphNode, LogicGraph } from "./ir";
import {
  canSetNodeEnabledState,
  isAutoDisabledNode,
  isDevelopmentOnlyNode,
  isSkippedNode,
  nodeEnabledState,
  toggledNodeEnabledStates,
  withNodeEnabledState,
} from "./node-enabled-state";
import { NodeRegistry, pin } from "./node-registry";
import { BOOL, EXEC, FLOAT, STRING } from "./types";
import { validateGraphs } from "./validate";

function testRegistry(): NodeRegistry {
  const registry = new NodeRegistry();
  const execPins = () => [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)];
  registry.registerAll([
    { id: "flow.event.beginPlay", title: "Begin Play", category: "flow", pins: () => [pin("execOut", "then", "out", EXEC)], codegen: () => {} },
    { id: "flow.event.tick", title: "Event Tick", category: "flow", pins: () => [pin("execOut", "then", "out", EXEC)], codegen: () => {} },
    {
      id: "debug.print", title: "Print", category: "debug",
      pins: () => [...execPins(), pin("value", "value", "in", STRING)],
      codegen: (ctx) => ctx.emit(`ctx.print(${ctx.input("value")});`),
    },
    {
      id: "test.log", title: "Log", category: "test",
      pins: () => [...execPins(), pin("message", "message", "in", STRING)],
      codegen: (ctx) => ctx.emit(`ctx.log(${ctx.input("message")});`),
    },
    {
      id: "test.use", title: "Use", category: "test",
      pins: () => [...execPins(), pin("value", "value", "in", FLOAT)],
      codegen: (ctx) => ctx.emit(`ctx.use(${ctx.input("value")});`),
    },
    {
      id: "test.usePair", title: "Use Pair", category: "test",
      pins: () => [...execPins(), pin("a", "a", "in", FLOAT), pin("b", "b", "in", FLOAT)],
      codegen: (ctx) => ctx.emit(`ctx.use(${ctx.input("a")}, ${ctx.input("b")});`),
    },
    {
      id: "test.random", title: "Random", category: "test",
      pins: () => [...execPins(), pin("seed", "seed", "in", FLOAT), pin("value", "value", "out", FLOAT)],
      codegen: (ctx) => ctx.emit(`${ctx.output("value")} = ctx.random(${ctx.input("seed")});`),
    },
    {
      id: "test.script", title: "Execute Script", category: "test", trustGate: "executeScript",
      pins: () => [...execPins(), pin("value", "value", "in", FLOAT), pin("result", "result", "out", FLOAT)],
      codegen: (ctx) => {
        ctx.hoist("function script_body(value) { return value * 2; }");
        ctx.emit(`${ctx.output("result")} = script_body(${ctx.input("value")});`);
      },
    },
    {
      id: "flow.sequence", title: "Sequence", category: "flow",
      pins: () => [pin("execIn", "exec", "in", EXEC), pin("then0", "then_0", "out", EXEC), pin("then1", "then_1", "out", EXEC)],
      codegen: () => {},
    },
    {
      id: "flow.branch", title: "Branch", category: "flow",
      pins: () => [
        pin("execIn", "exec", "in", EXEC), pin("condition", "condition", "in", BOOL),
        pin("true", "true", "out", EXEC), pin("false", "false", "out", EXEC),
      ],
      codegen: () => {},
    },
    // Pure nodes covering each passthrough case.
    { id: "test.read", title: "Read", category: "test", pure: true, pins: () => [pin("value", "value", "out", FLOAT)], codegen: () => ({ value: "ctx.read()" }) },
    {
      id: "test.isReady", title: "Is Ready", category: "test", pure: true,
      pins: () => [pin("value", "value", "out", BOOL)], codegen: () => ({ value: "ctx.ready()" }),
    },
    {
      // Same-named input: Value passes through, not Factor.
      id: "test.scale", title: "Scale", category: "test", pure: true,
      pins: () => [pin("factor", "factor", "in", FLOAT), pin("valueIn", "value", "in", FLOAT), pin("valueOut", "value", "out", FLOAT)],
      codegen: (ctx) => ({ value: `(${ctx.input("valueIn")} * ${ctx.input("factor")})` }),
    },
    {
      // The only Float input passes through to Result.
      id: "test.pick", title: "Pick", category: "test", pure: true,
      pins: () => [pin("label", "label", "in", STRING), pin("amount", "amount", "in", FLOAT), pin("result", "result", "out", FLOAT)],
      codegen: (ctx) => ({ result: `(${ctx.input("amount")} + 1)` }),
    },
    {
      // Two Float inputs and no name match: Sum is the type default.
      id: "test.add", title: "Add", category: "test", pure: true,
      pins: () => [pin("a", "a", "in", FLOAT), pin("b", "b", "in", FLOAT), pin("sum", "sum", "out", FLOAT)],
      codegen: (ctx) => ({ sum: `(${ctx.input("a")} + ${ctx.input("b")})` }),
    },
    {
      // No input of the output's type: Length is the type default.
      id: "test.length", title: "Length", category: "test", pure: true,
      pins: () => [pin("text", "text", "in", STRING), pin("length", "length", "out", FLOAT)],
      codegen: (ctx) => ({ length: `${ctx.input("text")}.length` }),
    },
    {
      // A Bool passthrough, for a Branch condition.
      id: "test.not", title: "Not", category: "test", pure: true,
      pins: () => [pin("value", "value", "in", BOOL), pin("result", "result", "out", BOOL)],
      codegen: (ctx) => ({ result: `!${ctx.input("value")}` }),
    },
  ]);
  return registry;
}

const registry = testRegistry();

function node(id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode {
  return { id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)?.pins(properties) ?? [], properties };
}

function wire(from: string, to: string): GraphEdge {
  const [sourceNodeId, sourcePinId] = from.split(".") as [string, string];
  const [targetNodeId, targetPinId] = to.split(".") as [string, string];
  return { id: `${from}->${to}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId };
}

function graph(nodes: GraphNode[], edges: GraphEdge[]): LogicGraph {
  return { id: "g", kind: "event", nodes, edges };
}

function compile(logic: LogicGraph, options: Partial<CompileOptions> = {}) {
  return compileGraph(logic, { assetGuid: "a", registry, className: "Hero", ...options });
}

/** Runs the compiled Begin Play (or `event`) and returns the calls it made on its context, in order. */
function run(logic: LogicGraph, options: Partial<CompileOptions> = {}, event = "onBeginPlay"): unknown[][] {
  const { source } = compile(logic, options);
  const entries = new Function(
    `${source.replace(/export\s+function /g, "function ")}\nreturn { ${event}: typeof ${event} === "function" ? ${event} : undefined };`,
  )() as Record<string, ((ctx: unknown) => unknown) | undefined>;
  const calls: unknown[][] = [];
  const record = (name: string, result?: unknown) => (...args: unknown[]) => {
    calls.push([name, ...args]);
    return result;
  };
  const fn = entries[event];
  if (!fn) throw new Error(`no ${event} export`);
  fn({
    print: record("print"), log: record("log"), use: record("use"),
    random: record("random", 42), read: () => { calls.push(["read"]); return 5; }, ready: () => true,
  });
  return calls;
}

describe("node enabled state", () => {
  it.each([
    ["Print without a state", node("p", "debug.print"), "developmentOnly"],
    ["Log without a state", node("l", "test.log"), "enabled"],
    ["Print stored enabled", node("p", "debug.print", { enabledState: "enabled" }), "enabled"],
    ["Log stored disabled", node("l", "test.log", { enabledState: "disabled" }), "disabled"],
    ["Log stored Development Only", node("l", "test.log", { enabledState: "developmentOnly" }), "developmentOnly"],
    ["Print with an invalid stored value", node("p", "debug.print", { enabledState: "off" }), "developmentOnly"],
    ["Log with an invalid stored value", node("l", "test.log", { enabledState: true }), "enabled"],
    ["a Reroute stored disabled", node("r", "flow.reroute", { enabledState: "disabled" }), "enabled"],
    ["a function Output stored disabled", node("o", "flow.function.output", { enabledState: "disabled" }), "enabled"],
    ["a pose node stored disabled", node("b", "anim.pose.blend", { enabledState: "disabled" }), "enabled"],
  ])("%s is %s", (_, subject, state) => {
    expect(nodeEnabledState(subject)).toBe(state);
  });

  it("offers no state on Reroutes, function signatures and Animation Graph structure", () => {
    expect(
      ["flow.reroute", "flow.function.input", "flow.function.output", "anim.state", "anim.rule.exitState", "anim.pose.output", "anim.frame.flip", "anim.control.lookAt"]
        .filter(canSetNodeEnabledState),
    ).toEqual([]);
    expect(["test.log", "debug.print", "flow.event.tick", "anim.state.exitTimeReached"].every(canSetNodeEnabledState)).toBe(true);
  });

  it("stores a state only when it differs from the type default, and drops the auto-disabled mark", () => {
    expect(withNodeEnabledState("debug.print", { enabledState: "disabled", "default:value": "hi" }, "developmentOnly"))
      .toEqual({ "default:value": "hi" });
    expect(withNodeEnabledState("debug.print", {}, "enabled")).toEqual({ enabledState: "enabled" });
    expect(withNodeEnabledState("test.log", { enabledState: "disabled" }, "enabled")).toEqual({});
    expect(withNodeEnabledState("flow.event.tick", { autoDisabled: true }, "disabled")).toEqual({ enabledState: "disabled" });
    expect(withNodeEnabledState("flow.event.tick", { autoDisabled: true }, "enabled")).toEqual({});
    expect(withNodeEnabledState("flow.reroute", { enabledState: "disabled" }, "disabled")).toEqual({});
  });

  it("toggles a mixed selection to the target and a uniform one back to each type's default", () => {
    const print = node("p", "debug.print");
    const log = node("l", "test.log");
    expect(toggledNodeEnabledStates([print, log], "disabled")).toEqual(["disabled", "disabled"]);
    expect(toggledNodeEnabledStates([print, log], "developmentOnly")).toEqual(["developmentOnly", "developmentOnly"]);
    const disabled = [node("p", "debug.print", { enabledState: "disabled" }), node("l", "test.log", { enabledState: "disabled" })];
    // Turning Disable off returns Print to its Development Only default and Log to enabled.
    expect(toggledNodeEnabledStates(disabled, "disabled")).toEqual(["developmentOnly", "enabled"]);
    const devOnly = [node("p", "debug.print"), node("l", "test.log", { enabledState: "developmentOnly" })];
    // Turning Development Only off cannot return Print to its default, which is the target: it becomes enabled.
    expect(toggledNodeEnabledStates(devOnly, "developmentOnly")).toEqual(["enabled", "enabled"]);
  });

  it("auto-disables only an unwired node that carries the mark", () => {
    expect(isAutoDisabledNode(node("t", "flow.event.tick", { autoDisabled: true }), false)).toBe(true);
    expect(isAutoDisabledNode(node("t", "flow.event.tick", { autoDisabled: true }), true)).toBe(false);
    expect(isAutoDisabledNode(node("t", "flow.event.tick"), false)).toBe(false);
  });

  it("skips Development Only nodes only for a release export", () => {
    const print = node("p", "debug.print");
    expect(isDevelopmentOnlyNode(print)).toBe(true);
    expect(isSkippedNode(print, true, false)).toBe(false);
    expect(isSkippedNode(print, true, true)).toBe(true);
    expect(isSkippedNode(node("l", "test.log", { enabledState: "disabled" }), true, false)).toBe(true);
    expect(isSkippedNode(node("l", "test.log"), true, true)).toBe(false);
  });
});

describe("compiling disabled nodes", () => {
  it("leaves a disabled node out of its exec chain and runs the rest", () => {
    const logic = graph(
      [
        node("begin", "flow.event.beginPlay"),
        node("first", "test.log", { "default:message": "first", enabledState: "disabled" }),
        node("second", "test.log", { "default:message": "second" }),
      ],
      [wire("begin.execOut", "first.execIn"), wire("first.execOut", "second.execIn")],
    );
    expect(run(logic)).toEqual([["log", "second"]]);
  });

  it("traces the wires through a disabled node but never the node, nor a breakpoint on it", () => {
    const logic = graph(
      [
        node("begin", "flow.event.beginPlay"),
        node("first", "test.log", { enabledState: "disabled" }),
        node("second", "test.log"),
      ],
      [wire("begin.execOut", "first.execIn"), wire("first.execOut", "second.execIn")],
    );
    const { source } = compile(logic, { instrumentExecutionTrace: true });
    expect(source).toContain('__dbg.edge("begin.execOut->first.execIn")');
    expect(source).toContain('__dbg.edge("first.execOut->second.execIn")');
    expect(source).toContain('__dbg.exec("second")');
    expect(source).toContain('__bp.has("second")');
    expect(source).not.toContain('__dbg.exec("first")');
    expect(source).not.toContain('__bp.has("first")');
  });

  it("ends the chain at a disabled Branch, which cannot choose an arm", () => {
    const logic = graph(
      [
        node("begin", "flow.event.beginPlay"),
        node("branch", "flow.branch", { "default:condition": true, enabledState: "disabled" }),
        node("yes", "test.log", { "default:message": "true" }),
        node("no", "test.log", { "default:message": "false" }),
      ],
      [wire("begin.execOut", "branch.execIn"), wire("branch.true", "yes.execIn"), wire("branch.false", "no.execIn")],
    );
    expect(run(logic)).toEqual([]);
  });

  it("runs every output of a disabled Sequence in order", () => {
    const logic = graph(
      [
        node("begin", "flow.event.beginPlay"),
        node("seq", "flow.sequence", { enabledState: "disabled" }),
        node("a", "test.log", { "default:message": "a" }),
        node("b", "test.log", { "default:message": "b" }),
      ],
      [wire("begin.execOut", "seq.execIn"), wire("seq.then0", "a.execIn"), wire("seq.then1", "b.execIn")],
    );
    expect(run(logic)).toEqual([["log", "a"], ["log", "b"]]);
  });

  it("exports no entry for a disabled event", () => {
    const logic = graph(
      [
        node("begin", "flow.event.beginPlay"),
        node("tick", "flow.event.tick", { enabledState: "disabled" }),
        node("a", "test.log", { "default:message": "begin" }),
        node("b", "test.log", { "default:message": "tick" }),
      ],
      [wire("begin.execOut", "a.execIn"), wire("tick.execOut", "b.execIn")],
    );
    const result = compile(logic);
    expect(result.entryPoints.map((entry) => entry.event)).toEqual(["onBeginPlay"]);
    expect(result.source).not.toContain('"tick"');
  });

  it("exports no entry at all when the only event is disabled", () => {
    const logic = graph(
      [node("tick", "flow.event.tick", { enabledState: "disabled" }), node("b", "test.log")],
      [wire("tick.execOut", "b.execIn")],
    );
    const result = compile(logic);
    expect(result.entryPoints).toEqual([]);
    expect(result.source).not.toContain("export function");
  });

  it("keeps a Development Only node in an editor compile and skips it in a release export", () => {
    const logic = graph(
      [
        node("begin", "flow.event.beginPlay"),
        node("print", "debug.print", { "default:value": "debug" }),
        node("log", "test.log", { "default:message": "kept", enabledState: "developmentOnly" }),
        node("last", "test.log", { "default:message": "last" }),
      ],
      [wire("begin.execOut", "print.execIn"), wire("print.execOut", "log.execIn"), wire("log.execOut", "last.execIn")],
    );
    expect(run(logic)).toEqual([["print", "debug"], ["log", "kept"], ["log", "last"]]);
    expect(run(logic, { stripDevelopmentOnly: true })).toEqual([["log", "last"]]);
    // An enabled Print ships.
    const shipped = graph(
      [node("begin", "flow.event.beginPlay"), node("print", "debug.print", { "default:value": "ship", enabledState: "enabled" })],
      [wire("begin.execOut", "print.execIn")],
    );
    expect(run(shipped, { stripDevelopmentOnly: true })).toEqual([["print", "ship"]]);
  });

  it("neither hoists nor lists a disabled trust-gated node", () => {
    const logic = graph(
      [
        node("begin", "flow.event.beginPlay"),
        node("script", "test.script", { "default:value": 4 }),
        node("use", "test.use"),
      ],
      [wire("begin.execOut", "script.execIn"), wire("script.execOut", "use.execIn"), wire("script.result", "use.value")],
    );
    const enabled = compile(logic);
    expect(enabled.trustGatedNodes.map((entry) => entry.nodeId)).toEqual(["script"]);
    expect(enabled.source).toContain("script_body");
    const off = { ...logic, nodes: logic.nodes.map((entry) => entry.id === "script" ? node("script", "test.script", { "default:value": 4, enabledState: "disabled" }) : entry) };
    const result = compile(off);
    expect(result.trustGatedNodes).toEqual([]);
    expect(result.source).not.toContain("script_body");
    expect(run(off)).toEqual([["use", 4]]);
  });

  it("drops a disabled node's diagnostics and those of a duplicate disabled event", () => {
    const logic = graph(
      [
        node("tick", "flow.event.tick"),
        node("tick2", "flow.event.tick", { enabledState: "disabled" }),
        node("a", "test.log"),
        node("b", "test.log"),
      ],
      [wire("tick.execOut", "a.execIn"), wire("tick2.execOut", "b.execIn")],
    );
    const codes = validateGraphs([logic], { assetGuid: "a" }, { registry }).map((d) => d.code);
    expect(codes).not.toContain("event.duplicate");
    const enabled = { ...logic, nodes: logic.nodes.map((entry) => entry.id === "tick2" ? node("tick2", "flow.event.tick") : entry) };
    expect(validateGraphs([enabled], { assetGuid: "a" }, { registry }).map((d) => d.code)).toContain("event.duplicate");
  });
});

/** Begin Play → Use, whose Value reads `source.pin`. */
function useGraph(nodes: GraphNode[], edges: GraphEdge[], from: string): LogicGraph {
  return graph(
    [node("begin", "flow.event.beginPlay"), node("use", "test.use"), ...nodes],
    [wire("begin.execOut", "use.execIn"), wire(from, "use.value"), ...edges],
  );
}

describe("data out of a skipped node", () => {
  const disabled = { enabledState: "disabled" };

  it("passes the same-named input's wired value through", () => {
    const logic = useGraph(
      [node("read", "test.read"), node("scale", "test.scale", { ...disabled, "default:factor": 10 })],
      [wire("read.value", "scale.valueIn")],
      "scale.valueOut",
    );
    expect(run(logic)).toEqual([["read"], ["use", 5]]);
    // Enabled, the node runs: 5 * 10.
    const enabled = useGraph(
      [node("read", "test.read"), node("scale", "test.scale", { "default:factor": 10 })],
      [wire("read.value", "scale.valueIn")],
      "scale.valueOut",
    );
    expect(run(enabled)).toEqual([["read"], ["use", 50]]);
  });

  it("passes the same-named input's own literal through when it is unwired", () => {
    const logic = useGraph(
      [node("scale", "test.scale", { ...disabled, "default:valueIn": 3, "default:factor": 10 })],
      [],
      "scale.valueOut",
    );
    // The skipped node's literal, not the reader's own default (7).
    const withReaderDefault = { ...logic, nodes: logic.nodes.map((entry) => entry.id === "use" ? node("use", "test.use", { "default:value": 7 }) : entry) };
    expect(run(withReaderDefault)).toEqual([["use", 3]]);
  });

  it("passes the only input of the output's type through", () => {
    const logic = useGraph(
      [node("read", "test.read"), node("pick", "test.pick", disabled)],
      [wire("read.value", "pick.amount")],
      "pick.result",
    );
    expect(run(logic)).toEqual([["read"], ["use", 5]]);
  });

  it("gives the type default when two inputs fit and neither shares the name", () => {
    const logic = useGraph(
      [node("read", "test.read"), node("add", "test.add", { ...disabled, "default:b": 2 })],
      [wire("read.value", "add.a")],
      "add.sum",
    );
    const reader = { ...logic, nodes: logic.nodes.map((entry) => entry.id === "use" ? node("use", "test.use", { "default:value": 7 }) : entry) };
    expect(run(reader)).toEqual([["use", 0]]);
  });

  it("gives the type default when no input has the output's type", () => {
    const logic = useGraph(
      [node("length", "test.length", { ...disabled, "default:text": "abc" })],
      [],
      "length.length",
    );
    expect(run(logic)).toEqual([["use", 0]]);
  });

  it("gives that output's default, not the input's, where the types differ", () => {
    const logic = graph([node("begin", "flow.event.beginPlay"), node("length", "test.length", disabled), node("log", "test.log", { "default:message": "typed" })],
      [wire("begin.execOut", "log.execIn"), wire("length.length", "log.message")]);
    expect(run(logic)).toEqual([["log", 0]]);
  });

  it("passes through a chain of two skipped nodes", () => {
    const logic = useGraph(
      [
        node("read", "test.read"),
        node("pick", "test.pick", disabled),
        node("scale", "test.scale", { enabledState: "developmentOnly", "default:factor": 10 }),
      ],
      [wire("read.value", "pick.amount"), wire("pick.result", "scale.valueIn")],
      "scale.valueOut",
    );
    // Play runs Scale: (5 passed through Pick) * 10. A release export skips both.
    expect(run(logic)).toEqual([["read"], ["use", 50]]);
    expect(run(logic, { stripDevelopmentOnly: true })).toEqual([["read"], ["use", 5]]);
  });

  it("evaluates a pure source once for every reader it reaches through a skipped node", () => {
    const logic = graph(
      [
        node("begin", "flow.event.beginPlay"),
        node("read", "test.read"),
        node("scale", "test.scale", disabled),
        node("pair", "test.usePair"),
      ],
      [
        wire("begin.execOut", "pair.execIn"), wire("read.value", "scale.valueIn"),
        wire("scale.valueOut", "pair.a"), wire("scale.valueOut", "pair.b"),
      ],
    );
    // Two wires read Read's value: one evaluation per statement, as if they were wired to it directly.
    expect(run(logic)).toEqual([["read"], ["use", 5, 5]]);
  });

  it("passes an impure node's output slot through", () => {
    const logic = graph(
      [
        node("begin", "flow.event.beginPlay"),
        node("random", "test.random", { "default:seed": 1 }),
        node("scale", "test.scale", { ...disabled, "default:factor": 10 }),
        node("use", "test.use"),
      ],
      [
        wire("begin.execOut", "random.execIn"), wire("random.execOut", "use.execIn"),
        wire("random.value", "scale.valueIn"), wire("scale.valueOut", "use.value"),
      ],
    );
    expect(run(logic)).toEqual([["random", 1], ["use", 42]]);
  });

  it("passes a disabled impure node's input through to its readers and never runs it", () => {
    const logic = graph(
      [
        node("begin", "flow.event.beginPlay"),
        node("random", "test.random", { enabledState: "developmentOnly", "default:seed": 1 }),
        node("use", "test.use"),
      ],
      [wire("begin.execOut", "random.execIn"), wire("random.execOut", "use.execIn"), wire("random.value", "use.value")],
    );
    expect(run(logic)).toEqual([["random", 1], ["use", 42]]);
    // Value passes Seed through: the only Float input.
    expect(run(logic, { stripDevelopmentOnly: true })).toEqual([["use", 1]]);
  });

  it("branches on the value a skipped condition source passes through", () => {
    const logic = graph(
      [
        node("begin", "flow.event.beginPlay"),
        node("ready", "test.isReady"),
        node("not", "test.not", disabled),
        node("branch", "flow.branch"),
        node("yes", "test.log", { "default:message": "true" }),
        node("no", "test.log", { "default:message": "false" }),
      ],
      [
        wire("begin.execOut", "branch.execIn"), wire("ready.value", "not.value"), wire("not.result", "branch.condition"),
        wire("branch.true", "yes.execIn"), wire("branch.false", "no.execIn"),
      ],
    );
    expect(run(logic)).toEqual([["log", "true"]]);
    expect(run(logic, { stripDevelopmentOnly: true })).toEqual([["log", "true"]]);
  });
});

describe("auto-disabled events", () => {
  const tick = (properties: Record<string, unknown>) => node("tick", "flow.event.tick", properties);

  it("exports no entry for a marked event without wires", () => {
    const logic = graph([node("begin", "flow.event.beginPlay"), tick({ autoDisabled: true })], []);
    expect(compile(logic).entryPoints.map((entry) => entry.event)).toEqual(["onBeginPlay"]);
  });

  it("compiles a marked event that has an exec wire", () => {
    const logic = graph(
      [tick({ autoDisabled: true }), node("log", "test.log", { "default:message": "ticked" })],
      [wire("tick.execOut", "log.execIn")],
    );
    expect(compile(logic).entryPoints.map((entry) => entry.event)).toEqual(["onTick"]);
    expect(run(logic, {}, "onTick")).toEqual([["log", "ticked"]]);
  });

  it("compiles a marked event whose only wire is a data wire", () => {
    const withData: LogicGraph = {
      ...graph([
        { ...tick({ autoDisabled: true }), pins: [pin("execOut", "then", "out", EXEC), pin("delta", "delta", "out", FLOAT)] },
        node("scale", "test.scale"),
      ], [wire("tick.delta", "scale.valueIn")]),
    };
    expect(compile(withData).entryPoints.map((entry) => entry.event)).toEqual(["onTick"]);
  });

  it("counts a wire to a Reroute knot, even one that leads nowhere", () => {
    const logic = graph(
      [tick({ autoDisabled: true }), { id: "knot", typeId: "flow.reroute", position: { x: 0, y: 0 }, properties: {}, pins: [
        pin("in", "in", "in", EXEC), pin("out", "out", "out", EXEC),
      ] }],
      [wire("tick.execOut", "knot.in")],
    );
    expect(compile(logic).entryPoints.map((entry) => entry.event)).toEqual(["onTick"]);
  });
});
