import { describe, expect, it } from "vitest";
import {
  compileGraph, validateGraphs, pin, objectRef,
  type GraphNode, type LogicGraph, type NodeRegistry,
} from "@haptic/scripting";
import { createDefaultNodeRegistry, tweenNodes } from "./index";
import { classVariableNameOf } from "@haptic/core";

function node(registry: NodeRegistry, id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode {
  return { id, typeId, properties, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties) };
}
function edge(source: string, sourcePin: string, target: string, targetPin: string) {
  return { id: `${source}:${sourcePin}:${target}:${targetPin}`, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: targetPin };
}
function load(graph: LogicGraph, registry: NodeRegistry, localPreamble?: string[]) {
  const compiled = compileGraph(graph, { registry, assetGuid: "tween-test", localPreamble });
  const source = compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
  return new Function(`${source}\nreturn run;`)() as (ctx: Record<string, unknown>) => Promise<void>;
}
function floatGraph(registry: NodeRegistry, properties: Record<string, unknown> = {}): LogicGraph {
  return {
    id: "g", kind: "event",
    nodes: [node(registry, "entry", "flow.entry"),
      node(registry, "variable", "variables.get", { variableName: "Amount", typeId: "float", implicitSelf: true, ...properties }),
      node(registry, "tween", "tween.float", { "default:a": 2, "default:b": 8 }),
      node(registry, "done", "debug.log", { "default:message": "completed" })],
    edges: [edge("entry", "execOut", "tween", "execIn"), edge("variable", "value", "tween", "target"), edge("tween", "execOut", "done", "execIn")],
  };
}

describe("Tween compilation", () => {
  it.each([["tween.actorPosition", "started", "execOut"], ["navigation.moveTo", "execOut", "onFinished"]])("warns of %s led back to itself through the output that runs at once, and not through the one that waits", (typeId, atOnce, waits) => {
    const registry = createDefaultNodeRegistry();
    const cycles = (output: string) => validateGraphs([{ id: "g", kind: "event", nodes: [node(registry, "begin", "flow.event.beginPlay"), node(registry, "move", typeId), node(registry, "log", "debug.log")],
      edges: [edge("begin", "execOut", "move", "execIn"), edge("move", output, "log", "execIn"), edge("log", "execOut", "move", "execIn")] }], { assetGuid: "a" }, { registry }).filter((row) => row.code === "exec.cycle").length;
    expect([cycles(atOnce), cycles(waits)]).toEqual([1, 0]);
  });

  it("warns of a loop that waits only at a node that is skipped: a disabled one, and a Development Only one an export leaves out", () => {
    const registry = createDefaultNodeRegistry();
    const warned = (typeId: string, output: string, enabledState: string, more: { nodes?: GraphNode[]; edges?: LogicGraph["edges"] } = {}) => validateGraphs([{ id: "g", kind: "event",
      nodes: [node(registry, "begin", "flow.event.beginPlay"), node(registry, "wait", typeId, { enabledState }), node(registry, "log", "debug.log"), ...more.nodes ?? []],
      edges: more.edges ?? [edge("begin", "execOut", "wait", "execIn"), edge("wait", output, "log", "execIn"), edge("log", "execOut", "wait", "execIn")] }], { assetGuid: "a" }, { registry })
      .filter((row) => row.code === "exec.cycle").map((row) => row.message.includes("Development Only") ? "in an export" : "everywhere");
    for (const [typeId, output] of [["tween.actorPosition", "execOut"], ["navigation.moveTo", "onFinished"], ["timers.delay", "execOut"]] as const) {
      expect([typeId, warned(typeId, output, "enabled"), warned(typeId, output, "disabled"), warned(typeId, output, "developmentOnly")]).toEqual([typeId, [], ["everywhere"], ["in an export"]]);
    }
    // A wait that stays, and a Branch, are enough.
    for (const [typeId, out] of [["timers.delay", "execOut"], ["flow.branch", "true"]] as const) expect(warned("tween.actorPosition", "execOut", "developmentOnly", { nodes: [node(registry, "stays", typeId)], edges: [
      edge("begin", "execOut", "wait", "execIn"), edge("wait", "execOut", "stays", "execIn"), edge("stays", out, "wait", "execIn")] })).toEqual([]);
  });

  it("gives every Tween an Out that runs at once and then Completed", () => {
    const registry = createDefaultNodeRegistry();
    expect(tweenNodes).toHaveLength(33);
    for (const def of tweenNodes) {
      const outs = def.pins({}).filter((entry) => entry.kind === "exec" && entry.direction === "out");
      expect([def.id, outs.map((entry) => entry.name)]).toEqual([def.id, ["then", "Completed"]]);
      expect(registry.get(def.id)?.latentOutput).toBe(outs[1]!.id);
    }
  });

  it("captures the referenced object once, passes defaults and waits before Completed", async () => {
    const registry = createDefaultNodeRegistry();
    registry.register({ id: "test.target", title: "Target", category: "test", pure: true,
      pins: () => [pin("out", "Out", "out", objectRef("Object"))],
      codegen: () => ({ out: "ctx.nextTarget()" }) });
    const graph = floatGraph(registry, { implicitSelf: false });
    graph.nodes.push(node(registry, "owner", "test.target"));
    graph.edges.push(edge("owner", "out", "variable", "target"));
    const first = { Amount: 0 }, second = { Amount: 100 };
    let selected = first, reads = 0;
    let finish: () => void = () => { throw new Error("Tween did not start"); };
    const logs: string[] = [];
    const calls: unknown[][] = [];
    const running = load(graph, registry)({
      nextTarget: () => { reads += 1; return selected; },
      $variableReference: (target: typeof first, key: string) => ({ set: (value: number) => { target[classVariableNameOf(key) as "Amount"] = value; } }),
      tweenValue: (reference: { set(value: number): void }, ...args: unknown[]) => {
        calls.push(args); reference.set(args[1] as number);
        return new Promise<boolean>((resolve) => { finish = () => { reference.set(args[2] as number); resolve(true); }; });
      },
      formatValue: String,
      log: (_severity: string, _category: string, message: string) => logs.push(message),
    });
    expect(first.Amount).toBe(2);
    expect(logs).toEqual([]);
    selected = second;
    finish();
    await running;
    expect(calls).toEqual([["float", 2, 8, 2, "linear"]]);
    expect([first.Amount, second.Amount, reads]).toEqual([8, 100, 1]);
    expect(logs).toEqual(["completed"]);
  });

  it("keeps each local's reference stable across tweens and isolated between invocations", async () => {
    const registry = createDefaultNodeRegistry();
    const graph = floatGraph(registry, { scope: "local" });
    graph.nodes.push(node(registry, "again", "tween.float", { "default:a": 8, "default:b": 12 }));
    graph.nodes.find((entry) => entry.id === "done")!.properties = {};
    graph.edges = graph.edges.filter((entry) => entry.sourceNodeId !== "tween");
    graph.edges.push(edge("tween", "execOut", "again", "execIn"), edge("variable", "value", "again", "target"),
      edge("again", "execOut", "done", "execIn"), edge("variable", "value", "done", "message"));
    const run = load(graph, registry, ["  let __lv_Amount = 0;"]);
    const references: Array<{ identity: object; set(value: number): void }> = [];
    const logs: string[] = [];
    const ctx = {
      tweenValue: async (reference: typeof references[number], _type: string, _a: number, b: number) => {
        references.push(reference); reference.set(b); return true;
      }, formatValue: String,
      log: (_severity: string, _category: string, message: string) => logs.push(message),
    };
    await run(ctx);
    await run(ctx);
    expect(logs).toEqual(["12", "12"]);
    expect(references[0]).toBe(references[1]);
    expect(references[2]).toBe(references[3]);
    expect(references[0]!.identity).not.toBe(references[2]!.identity);
  });

  it("skips canceled Completed paths while preserving sibling Sequence outputs", async () => {
    const registry = createDefaultNodeRegistry();
    const graph = floatGraph(registry);
    graph.nodes.push(node(registry, "sequence", "flow.sequence"), node(registry, "sibling", "debug.log", { "default:message": "sibling" }));
    graph.edges = graph.edges.filter((entry) => entry.sourceNodeId !== "entry");
    graph.edges.push(edge("entry", "execOut", "sequence", "execIn"), edge("sequence", "then0", "tween", "execIn"), edge("sequence", "then1", "sibling", "execIn"));
    const logs: string[] = [];
    await load(graph, registry)({ $variableReference: () => ({}), tweenValue: async () => false,
      formatValue: String, log: (_severity: string, _category: string, message: string) => logs.push(message) });
    expect(logs).toEqual(["sibling"]);
  });

  it("repeats completed execution cycles and exits when the next tween is canceled", async () => {
    const registry = createDefaultNodeRegistry();
    const graph = floatGraph(registry);
    graph.edges.push(edge("done", "execOut", "tween", "execIn"));
    const logs: string[] = [];
    let calls = 0;
    await load(graph, registry)({ $variableReference: () => ({}), tweenValue: async () => ++calls < 3,
      formatValue: String, log: (_severity: string, _category: string, message: string) => logs.push(message) });
    expect(calls).toBe(3);
    expect(logs).toEqual(["completed", "completed"]);
  });

  it.each([
    ["tween.actorRotation", "actor.rotation", "rotator", "local"],
    ["tween.componentTransform", "component.transform", "transform", "world"],
    ["tween.opacity", "overlay.opacity", "float", undefined],
    ["tween.scrollOffset", "scroll.offset", "vec2", undefined],
    ["tween.textColor", "text.color", "color", undefined],
  ])("routes %s to its property with captured endpoints and space", async (typeId, property, valueType, space) => {
    const registry = createDefaultNodeRegistry();
    const a = valueType === "float" ? 0 : valueType === "vec2" ? { x: 1, y: 2 }
      : valueType === "rotator" ? { pitch: 0, yaw: 0, roll: 0 }
      : valueType === "transform" ? { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } }
      : { x: 0, y: 0, z: 0, w: 1 };
    const b = valueType === "float" ? 1 : a;
    const graph: LogicGraph = { id: "g", kind: "event", nodes: [node(registry, "entry", "flow.entry"), node(registry, "owner", "actor.getSelf"),
      node(registry, "tween", typeId!, { "default:a": a, "default:b": b, ...(space === "world" ? { "default:space": space } : {}) })],
      edges: [edge("entry", "execOut", "tween", "execIn"), edge("owner", "out", "tween", "target")] };
    const calls: unknown[][] = [];
    await load(graph, registry)({ self: "owner", tweenProperty: async (...args: unknown[]) => { calls.push(args); return true; } });
    expect(calls).toEqual([["owner", property, valueType, a, b, 2, "linear", ...(space ? [space] : [])]]);
  });
});

describe("component property tween Targets", () => {
  const targetErrors = (typeId: string, classId: string) => {
    const registry = createDefaultNodeRegistry();
    registry.register({ id: "test.box", title: "Box", category: "test", pure: true,
      pins: () => [pin("out", "Out", "out", objectRef(classId))], codegen: () => ({ out: "null" }) });
    const graph: LogicGraph = { id: "g", kind: "event",
      nodes: [node(registry, "entry", "flow.entry"), node(registry, "box", "test.box"), node(registry, "tween", typeId)],
      edges: [edge("entry", "execOut", "tween", "execIn"), edge("box", "out", "tween", "target")] };
    return validateGraphs([graph], { assetGuid: "a" }, { registry }).filter((entry) => entry.severity === "error");
  };

  it.each([
    ["tween.scrollOffset", ["2DScrollBoxComponent", "2DVirtualizedListComponent", "2DVirtualizedGridComponent", "2DVirtualizedListActor"]],
    ["tween.opacity", ["2DTextActor", "2DPanelActor", "2DVerticalBoxActor", "2DButtonActor", "2DSliderActor", "2DPostProcessingPanelActor"]],
    ["tween.tint", ["2DTextActor", "2DTextureActor", "2DSliderActor"]],
    ["tween.layoutSize", ["2DScrollBoxActor", "2DVerticalBoxActor"]],
    ["tween.textFontSize", ["2DTextActor", "2DRichTextActor"]],
    ["tween.textColor", ["2DTextActor", "2DRichTextActor"]],
    ["tween.textOutline", ["2DTextActor"]],
    ["tween.textOutlineColor", ["2DTextActor"]],
    ["tween.textWrapSize", ["2DTextActor"]],
  ])("%s takes %s", (typeId, classIds) => {
    expect(classIds.filter((classId) => targetErrors(typeId, classId).length > 0)).toEqual([]);
  });

  it.each([
    ["tween.opacity", "2DSpacerActor"], ["tween.opacity", "MeshActor"], ["tween.tint", "2DVerticalBoxActor"], ["tween.textColor", "2DPanelActor"],
    ["tween.layoutSize", "2DTextActor"], ["tween.componentPosition", "2DTextActor"],
  ])("%s refuses a %s, whose component it cannot change", (typeId, classId) => {
    expect(targetErrors(typeId, classId)).not.toEqual([]);
  });
});

describe("Tween writable targets", () => {
  it.each(["literal", "computed", "readOnly", "integer", "missing"])("rejects %s targets", (kind) => {
    const registry = createDefaultNodeRegistry();
    const graph = floatGraph(registry);
    const variable = graph.nodes.find((entry) => entry.id === "variable")!;
    if (kind === "literal" || kind === "computed") {
      variable.typeId = kind === "literal" ? "literal.makeFloat" : "math.add";
      variable.pins = registry.get(variable.typeId)!.pins({});
      graph.edges.find((entry) => entry.sourceNodeId === "variable")!.sourcePinId = "out";
    } else if (kind === "readOnly") variable.properties.getOnly = true;
    else if (kind === "integer") variable.pins[0]!.type = { kind: "int" };
    else graph.edges = graph.edges.filter((entry) => entry.sourceNodeId !== "variable");
    const diagnostics = validateGraphs([graph], { assetGuid: "a" }, { registry });
    expect(diagnostics.some((entry) => entry.nodeId === "tween" && entry.pinId === "target" && entry.severity === "error")).toBe(true);
  });

  it("accepts mutable reflected variables but respects their authoritative get-only symbol", () => {
    const registry = createDefaultNodeRegistry();
    const graph = floatGraph(registry, { variableId: "opacity", classId: "2DPanelComponent", propertyKey: "opacity" });
    const member = { id: "opacity", name: "Amount", classId: "2DPanelComponent", kind: "variable" as const, typeId: "float" };
    const validate = (getOnly: boolean) => validateGraphs([graph], { assetGuid: "a", members: [{ ...member, getOnly }] }, { registry });
    expect(validate(false).filter((entry) => entry.code === "pin.invalid_reference")).toEqual([]);
    expect(validate(true).some((entry) => entry.code === "pin.invalid_reference")).toBe(true);
  });

  it.each(["tween.actorScale", "tween.componentScale"])("%s starts at the original size", (typeId) => {
    const pins = tweenNodes.find((entry) => entry.id === typeId)!.pins({});
    expect(pins.filter((entry) => entry.id === "a" || entry.id === "b").map((entry) => entry.defaultValue))
      .toEqual([{ x: 1, y: 1, z: 1 }, { x: 1, y: 1, z: 1 }]);
  });
});
