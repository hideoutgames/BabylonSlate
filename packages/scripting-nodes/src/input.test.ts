import { describe, expect, it } from "vitest";
import {
  compileGraph,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";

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

function edge(
  id: string,
  sourceNodeId: string,
  sourcePinId: string,
  targetNodeId: string,
  targetPinId: string,
) {
  return { id, sourceNodeId, sourcePinId, targetNodeId, targetPinId };
}

/** Input event entries export `onInput`; Event Tick exports `onTick`. */
function loadModule(source: string, entry = "onInput"): Record<string, unknown> {
  const body = source.replace(
    /export\s+(async\s+)?function\s+/g,
    "$1function ",
  );
  return new Function(`${body}\nreturn { ${entry} };`)() as Record<
    string,
    unknown
  >;
}

describe("input nodes", () => {
  it("compiled Get Cursor Position reads ctx.getCursorPosition on Tick", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "tick", "flow.event.tick"),
        node(registry, "cursor", "input.getCursorPosition"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("e1", "tick", "execOut", "log", "execIn"),
        edge("e2", "cursor", "out", "log", "message"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain("ctx.getCursorPosition");
    const mod = loadModule(compiled.source, "onTick");
    const logs: string[] = [];
    (mod.onTick as (ctx: unknown) => void)({
      formatValue: (v: unknown) => String((v as { x: number }).x),
      log: (_s: string, _c: string, message: string) => logs.push(message),
      getCursorPosition: () => ({ x: 42, y: 9, pressed: true }),
    });
    expect(logs).toEqual(["42"]);
  });
});

describe("asset input event compilation", () => {
  it.each(["Action", "Axis"])(
    "passes Any Key directly into %s add, set, and remove binding nodes",
    (kind) => {
      const registry = createDefaultNodeRegistry();
      const input = { Name: "Move", Asset: "move" };
      const binding = { Input: input, Id: "forward" };
      const options = { Component: "Y", DigitalValue: -1, Scale: 0.5 };
      const graph: LogicGraph = {
        id: "rebind",
        kind: "event",
        nodes: [
          node(registry, "key", "input.onAnyKeyPressed"),
          node(registry, "add", `input.add${kind}Binding`, {
            "default:input": input,
            "default:binding": options,
          }),
          node(registry, "set", `input.set${kind}Binding`, {
            "default:binding": binding,
          }),
          node(registry, "remove", `input.remove${kind}Binding`, {
            "default:input": input,
          }),
          node(registry, "log", "debug.log"),
        ],
        edges: [
          edge("begin", "key", "execOut", "add", "execIn"),
          edge("added", "add", "execOut", "set", "execIn"),
          edge("set", "set", "execOut", "remove", "execIn"),
          edge("removed", "remove", "execOut", "log", "execIn"),
          edge("success", "remove", "success", "log", "message"),
          ...["add", "set", "remove"].map((id) =>
            edge(`key-${id}`, "key", "key", id, "key"),
          ),
        ],
      };
      const compiled = compileGraph(graph, { assetGuid: "a", registry });
      const mod = loadModule(compiled.source);
      const calls: unknown[] = [];
      const logged: string[] = [];
      const controls = Object.fromEntries(
        ["add", "set", "remove"].map((operation) => [
          `${operation}Input${kind}Binding`,
          (...args: unknown[]) => {
            calls.push([operation, ...args]);
            return operation !== "remove";
          },
        ]),
      );
      (mod.onInput as (ctx: unknown) => void)({
        getPressedKeys: () => ["KeyI"],
        inputBindings: controls,
        formatValue: String,
        log: (_severity: string, _category: string, value: string) =>
          logged.push(value),
      });
      expect(calls).toEqual([
        ["add", input, "KeyI", options],
        ["set", binding, "KeyI"],
        ["remove", input, "KeyI"],
      ]);
      expect(logged).toEqual(["false"]);
    },
  );

  it.each([
    ["input.actionEvent", "button", true],
    ["input.axisEvent", "1d", -0.75],
    ["input.axisEvent", "2d", { x: -1, y: 0.5 }],
  ])(
    "%s resolves the whole asset from a connected binding (%s)",
    (typeId, valueType, value) => {
      const registry = createDefaultNodeRegistry();
      const graph: LogicGraph = {
        id: "binding-event",
        kind: "event",
        nodes: [
          node(registry, "make", "struct.make", {
            structGuid: "engine:InputBinding",
            fields: [
              {
                name: "Input",
                typeId: "struct",
                typeClassId: "engine:InputType",
              },
              { name: "Id", typeId: "string" },
            ],
            "default:Input": { Name: "Move", Asset: "move" },
            "default:Id": "a-different-slot",
          }),
          node(registry, "event", typeId as string, { valueType }),
          node(registry, "log", "debug.log"),
        ],
        edges: [
          edge("binding", "make", "out", "event", "binding"),
          edge("exec", "event", "started", "log", "execIn"),
          edge("value", "event", "value", "log", "message"),
        ],
      };
      const compiled = compileGraph(graph, { assetGuid: "a", registry });
      const mod = loadModule(compiled.source);
      const values: unknown[] = [];
      (mod.onInput as (ctx: unknown) => void)({
        getInputState: (input: unknown) => {
          expect(input).toEqual({ Name: "Move", Asset: "move" });
          return {
            valueType,
            started: true,
            held: true,
            released: false,
            value,
          };
        },
        formatValue: (entry: unknown) => entry,
        log: (_severity: string, _category: string, entry: unknown) =>
          values.push(entry),
      });
      expect(values).toEqual([value]);
      (mod.onInput as (ctx: unknown) => void)({
        getInputState: () => ({
          valueType: valueType === "button" ? "2d" : "button",
          started: true,
          held: true,
          released: true,
          value: "wrong-type",
        }),
        formatValue: (entry: unknown) => entry,
        log: (_severity: string, _category: string, entry: unknown) =>
          values.push(entry),
      });
      expect(values).toEqual([value]);
    },
  );

  it("executes Any Key once for each ordered press and passes the typed key through the chain", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "any-key",
      kind: "event",
      nodes: [
        node(registry, "key", "input.onAnyKeyPressed"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("exec", "key", "execOut", "log", "execIn"),
        edge("key", "key", "key", "log", "message"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const mod = loadModule(compiled.source);
    const logged: string[] = [];
    const onInput = mod.onInput as (ctx: unknown) => void;
    const ctx = {
      formatValue: String,
      log: (_severity: string, _category: string, key: string) =>
        logged.push(key),
    };
    onInput({
      ...ctx,
      getPressedKeys: () => ["KeyW", "MouseLeft", "Gamepad2Button0"],
    });
    onInput({ ...ctx, getPressedKeys: () => [] });
    onInput(ctx);
    expect(logged).toEqual(["KeyW", "MouseLeft", "Gamepad2Button0"]);
  });

  it("feeds an axis value through pure nodes into its held chain", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "axis-pure",
      kind: "event",
      nodes: [
        node(registry, "move", "input.axisEvent", {
          "default:binding": { Input: { Name: "Move", Asset: "move" } },
          valueType: "2d",
        }),
        node(registry, "axes", "vector.break2"),
        node(registry, "log", "debug.log"),
      ],
      edges: [
        edge("exec", "move", "held", "log", "execIn"),
        edge("value", "move", "value", "axes", "in"),
        edge("x", "axes", "x", "log", "message"),
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const mod = loadModule(compiled.source);
    const values: unknown[] = [];
    (mod.onInput as (ctx: unknown) => void)({
      getInputState: () => ({ valueType: "2d", started: false, held: true, released: false, value: { x: 0.25, y: -1 } }),
      formatValue: (entry: unknown) => entry,
      log: (_severity: string, _category: string, entry: unknown) => values.push(entry),
    });
    expect(values).toEqual([0.25]);
  });

  it("dispatches independent phase chains and typed values without polling strings", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "input-events",
      kind: "event",
      nodes: [
        node(registry, "input", "input.actionEvent", {
          "default:binding": { Input: { Name: "Jump", Asset: "jump" } },
          valueType: "button",
        }),
        ...["started", "held", "released"].map((phase) =>
          node(registry, phase, "debug.log", { "default:message": phase }),
        ),
      ],
      edges: ["started", "held", "released"].map((phase) =>
        edge(phase, "input", phase, phase, "execIn"),
      ),
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const mod = loadModule(compiled.source);
    const logs: string[] = [];
    let snapshot = {
      valueType: "button",
      started: true,
      held: true,
      released: false,
      value: true,
      heldSeconds: 0,
      lastHeldSeconds: 0,
    };
    const ctx = {
      getInputState: (input: { Asset: string }) => {
        expect(input.Asset).toBe("jump");
        return snapshot;
      },
      formatValue: String,
      log: (_s: string, _c: string, message: string) => logs.push(message),
    };
    (mod.onInput as (ctx: unknown) => void)(ctx);
    expect(logs).toEqual(["started", "held"]);
    logs.length = 0;
    snapshot = { ...snapshot, held: false, released: true, value: false };
    (mod.onInput as (ctx: unknown) => void)(ctx);
    expect(logs).toEqual(["started", "released"]);
    logs.length = 0;
    snapshot = { ...snapshot, held: true, value: true };
    (mod.onInput as (ctx: unknown) => void)(ctx);
    expect(logs).toEqual(["released", "started", "held"]);
    // The phase orders are module constants: the entry, which runs every tick, builds no array.
    const entry = compiled.source.slice(compiled.source.indexOf("export function onInput"));
    expect(entry).not.toContain('["');
    expect(compiled.source).toContain('const __inputHeldPhases = ["released", "started", "held"]');
  });
});

describe("input events that wait", () => {
  const registry = createDefaultNodeRegistry();
  /** Runs one tick of `graph` with `input`; `waits` settle its Delays, `failures` are what its result reports. */
  function tick(nodes: GraphNode[], edges: LogicGraph["edges"], input: Record<string, unknown>) {
    const compiled = compileGraph({ id: "g", kind: "event", nodes, edges }, { assetGuid: "a", registry });
    const logs: unknown[] = [];
    const waits: Array<{ done: () => void; fail: (error: unknown) => void }> = [];
    const failures: unknown[] = [];
    const result = (loadModule(compiled.source).onInput as (ctx: unknown) => PromiseLike<unknown> | undefined)({
      ...input,
      formatValue: (value: unknown) => value,
      log: (_severity: string, _category: string, value: unknown) => logs.push(value),
      delay: () => ({ then: (done: () => void, fail: (error: unknown) => void) => { waits.push({ done, fail }); } }),
    });
    void result?.then(undefined, (error) => { failures.push(error); });
    return { result, logs, waits, failures };
  }

  const PRESS = [
    node(registry, "press", "input.actionEvent", { "default:binding": { Input: { Name: "Jump", Asset: "jump" } } }),
    node(registry, "wait", "timers.delay"), node(registry, "after", "debug.log", { "default:message": "after the wait" }),
    node(registry, "held", "debug.log", { "default:message": "held" }), node(registry, "released", "debug.log", { "default:message": "released" }),
  ];
  const PRESS_WIRES = [
    edge("1", "press", "started", "wait", "execIn"), edge("2", "wait", "execOut", "after", "execIn"),
    edge("3", "press", "held", "held", "execIn"), edge("4", "press", "released", "released", "execIn"),
  ];
  const pressed = (phases: { started: boolean; held: boolean; released: boolean }) =>
    ({ getInputState: () => ({ valueType: "button", value: true, heldSeconds: 0, lastHeldSeconds: 0, ...phases }) });

  it("runs Held and Released in their own tick while Started waits", () => {
    const hold = tick(PRESS, PRESS_WIRES, pressed({ started: true, held: true, released: false }));
    expect(hold.logs).toEqual(["held"]);
    hold.waits[0]!.done();
    expect(hold.logs).toEqual(["held", "after the wait"]);
    expect(tick(PRESS, PRESS_WIRES, pressed({ started: true, held: false, released: true })).logs).toEqual(["released"]);
  });

  it("starts nothing in a tick without input", () => {
    expect(tick(PRESS, PRESS_WIRES, pressed({ started: false, held: false, released: false })).result).toBeUndefined();
  });

  it("runs every key of a tick with its own Key, and reports each run that fails", () => {
    const nodes = [node(registry, "key", "input.onAnyKeyPressed"), node(registry, "wait", "timers.delay"), node(registry, "log", "debug.log")];
    const edges = [edge("1", "key", "execOut", "wait", "execIn"), edge("2", "wait", "execOut", "log", "execIn"), edge("3", "key", "key", "log", "message")];
    const keys = { getPressedKeys: () => ["KeyA", "KeyB"] };
    const run = tick(nodes, edges, keys);
    expect(run.waits).toHaveLength(2);
    run.waits[1]!.done();
    run.waits[0]!.done();
    expect(run.logs).toEqual(["KeyB", "KeyA"]);

    const failing = tick(nodes, edges, keys);
    failing.waits.forEach(({ fail }, index) => fail(`lost ${index}`));
    expect(failing.failures).toEqual(["lost 0", "lost 1"]);
  });
});
