import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import type { GraphPasteElements } from "@haptic/graph-ui";
import { defaultNodeRegistry } from "../services/graph-hydration";
import { scriptPaletteNodes } from "../services/script-palette";
import type { ScriptPaletteOptions } from "../services/script-palette-members";
import { customEventRenameError } from "./class-members";
import { prepareClassGraphPaste } from "./graph-paste";

type CanvasNode = GraphPasteElements["nodes"][number];

const canvasNode = (id: string, typeId: string, data: Record<string, unknown> = {}): CanvasNode => ({
  id,
  type: "pin",
  position: { x: 0, y: 0 },
  data: { __nodeType: typeId, ...data },
});
const customEvent = (id: string, name: string, extra: Record<string, unknown> = {}) =>
  canvasNode(id, "flow.event.custom", { name, title: `Event ${name}`, ...extra });
const wire = (source: string, target: string) => ({
  id: `e:${source}:${target}`,
  source,
  target,
  sourceHandle: "then",
  targetHandle: "exec",
});
const graphOf = (nodes: CanvasNode[]): GraphPasteElements => ({ nodes, edges: [] });

const names = (nodes: readonly CanvasNode[]) => nodes.map((node) => String(node.data.name));
const storedNode = (node: CanvasNode): SerializedGraph["nodes"][number] => ({
  id: node.id,
  type: String(node.data.__nodeType),
  position: node.position,
  data: node.data,
});

describe("prepareClassGraphPaste custom events", () => {
  it("renames a duplicated custom event to the first free Name_1, Name_2", () => {
    const original = customEvent("open", "Open Door");
    const first = prepareClassGraphPaste(graphOf([customEvent("open-1", "Open Door")]), graphOf([original]), null, null);
    expect(first.notice).toBeUndefined();
    expect(first.nodes[0]!.data).toMatchObject({ name: "Open Door_1", title: "Event Open Door_1" });
    const second = prepareClassGraphPaste(
      graphOf([customEvent("open-2", "Open Door")]),
      graphOf([original, ...first.nodes]),
      null,
      null,
    );
    expect(names(second.nodes)).toEqual(["Open Door_2"]);
    // Copying the copy numbers it from its stem instead of growing "Open Door_1_1".
    const third = prepareClassGraphPaste(
      graphOf([customEvent("open-3", "Open Door_1")]),
      graphOf([original, ...first.nodes, ...second.nodes]),
      null,
      null,
    );
    expect(names(third.nodes)).toEqual(["Open Door_3"]);
  });

  it("passes the rename rule and keeps the copy's own pins", () => {
    const pins = [{ name: "who", typeId: "string", direction: "out" }];
    const original = customEvent("open", "Open Door", { pins });
    const [copy] = prepareClassGraphPaste(
      graphOf([customEvent("open-1", "Open Door", { pins })]),
      graphOf([original]),
      null,
      null,
    ).nodes;
    const merged: SerializedGraph = { nodes: [original, copy!].map(storedNode), edges: [] };
    expect(customEventRenameError(merged, "open-1", String(copy!.data.name))).toBeNull();
    expect(copy!.data.pins).toEqual(pins);
  });

  it("avoids names taken in the Class's other graphs and by names that compile to the same identifier", () => {
    const stored: SerializedGraph = {
      nodes: [],
      edges: [],
      functionGraphs: {
        helper: { nodes: [storedNode(customEvent("h", "Open/Door_1"))], edges: [] },
      },
      members: [{ id: "m", kind: "event", name: "Open Door_2" }],
    };
    const result = prepareClassGraphPaste(
      graphOf([customEvent("open-1", "Open Door")]),
      graphOf([customEvent("open", "Open Door")]),
      stored,
      null,
    );
    // "Open/Door_1" compiles to the same event as "Open Door_1".
    expect(names(result.nodes)).toEqual(["Open Door_3"]);
  });

  it("keeps a name nothing else uses, and gives two copies of one name different names", () => {
    const kept = prepareClassGraphPaste(graphOf([customEvent("a", "Ping")]), graphOf([]), null, null);
    expect(names(kept.nodes)).toEqual(["Ping"]);
    const pair = prepareClassGraphPaste(
      graphOf([customEvent("a", "Ping"), customEvent("b", "Ping")]),
      graphOf([customEvent("ping", "Ping")]),
      null,
      null,
    );
    expect(names(pair.nodes)).toEqual(["Ping_1", "Ping_2"]);
  });

  it("leaves the wires and the other values of the copies alone", () => {
    const pasted = {
      nodes: [customEvent("a", "Ping", { custom: { nested: 1 } }), canvasNode("log", "debug.log", { message: "Hi" })],
      edges: [wire("a", "log")],
    };
    const result = prepareClassGraphPaste(pasted, graphOf([customEvent("ping", "Ping")]), null, null);
    expect(result.nodes[0]!.data).toMatchObject({ name: "Ping_1", custom: { nested: 1 } });
    expect(result.nodes[1]).toEqual(pasted.nodes[1]);
  });
});

describe("prepareClassGraphPaste singleton events", () => {
  it("leaves out an event the graph already has, keeps the rest and says so", () => {
    const pasted = {
      nodes: [
        canvasNode("tick-1", "flow.event.tick", { title: "Event Tick" }),
        canvasNode("log-1", "debug.log", { message: "Hi" }),
      ],
      edges: [wire("tick-1", "log-1")],
    };
    const current = graphOf([canvasNode("tick", "flow.event.tick", { title: "Event Tick" })]);
    const result = prepareClassGraphPaste(pasted, current, null, null);
    expect(result.nodes.map((node) => node.id)).toEqual(["log-1"]);
    expect(result.notice).toBe("Event Tick is already in this graph.");
  });

  it("pastes an event the graph does not have yet, and only one of a kind", () => {
    const pasted = graphOf([
      canvasNode("tick-1", "flow.event.tick", { title: "Event Tick" }),
      canvasNode("tick-2", "flow.event.tick", { title: "Event Tick" }),
    ]);
    const result = prepareClassGraphPaste(pasted, graphOf([canvasNode("begin", "flow.event.beginPlay")]), null, null);
    expect(result.nodes.map((node) => node.id)).toEqual(["tick-1"]);
    expect(result.notice).toBe("Event Tick is already in this graph.");
    const alone = prepareClassGraphPaste(graphOf(pasted.nodes.slice(0, 1)), graphOf([]), null, null);
    expect(alone.nodes).toHaveLength(1);
    expect(alone.notice).toBeUndefined();
  });

  it("pastes a copy of an auto-disabled default event as a running one, and keeps a state the user set", () => {
    const pasted = graphOf([
      canvasNode("tick", "flow.event.tick", { title: "Event Tick", autoDisabled: true }),
      canvasNode("log", "debug.log", { enabledState: "disabled" }),
    ]);
    const result = prepareClassGraphPaste(pasted, graphOf([]), null, null);
    expect(result.nodes.map((node) => node.data)).toEqual([
      { __nodeType: "flow.event.tick", title: "Event Tick" },
      { __nodeType: "debug.log", enabledState: "disabled" },
    ]);
  });

  it("names every event it left out", () => {
    const current = graphOf([
      canvasNode("tick", "flow.event.tick"),
      canvasNode("begin", "flow.event.beginPlay"),
      canvasNode("end", "flow.event.end"),
    ]);
    const pasted = graphOf([
      canvasNode("tick-1", "flow.event.tick", { title: "Event Tick" }),
      canvasNode("begin-1", "flow.event.beginPlay", { title: "Event Begin Play" }),
    ]);
    const result = prepareClassGraphPaste(pasted, current, null, null);
    expect(result.nodes).toEqual([]);
    expect(result.notice).toBe("Event Tick and Event Begin Play are already in this graph.");
    const three = prepareClassGraphPaste(
      graphOf([...pasted.nodes, canvasNode("end-1", "flow.event.end", { title: "Event End" })]),
      current,
      null,
      null,
    );
    expect(three.notice).toBe("Event Tick, Event Begin Play and Event End are already in this graph.");
  });

  it("tells component events apart by component", () => {
    const current = graphOf([canvasNode("hit", "flow.event.hit", { componentId: "col-1" })]);
    const result = prepareClassGraphPaste(
      graphOf([
        canvasNode("hit-1", "flow.event.hit", { componentId: "col-1", title: "Event On Hit (Collider)" }),
        canvasNode("hit-2", "flow.event.hit", { componentId: "col-2", title: "Event On Hit (Other)" }),
      ]),
      current,
      null,
      null,
    );
    expect(result.nodes.map((node) => node.id)).toEqual(["hit-2"]);
    expect(result.notice).toBe("Event On Hit (Collider) is already in this graph.");
  });

  it("tells input events apart by their binding asset, and pastes one whose binding is wired", () => {
    const input = (id: string, asset: string) =>
      canvasNode(id, "input.actionEvent", {
        title: "Event Jump",
        "default:binding": { Input: { Name: asset, Asset: asset } },
      });
    const current = graphOf([input("jump", "input-jump")]);
    const result = prepareClassGraphPaste(
      graphOf([input("jump-1", "input-jump"), input("fire-1", "input-fire")]),
      current,
      null,
      null,
    );
    expect(result.nodes.map((node) => node.id)).toEqual(["fire-1"]);
    const wired = prepareClassGraphPaste(
      { nodes: [input("jump-2", "input-jump"), canvasNode("binding", "input.getBinding")], edges: [{ ...wire("binding", "jump-2"), targetHandle: "binding" }] },
      current,
      null,
      null,
    );
    expect(wired.nodes.map((node) => node.id)).toEqual(["jump-2", "binding"]);
  });

  it("treats a custom event that cannot be renamed as a singleton", () => {
    const override = (id: string) => customEvent(id, "Interact", { eventQualifier: "Inherited" });
    const result = prepareClassGraphPaste(graphOf([override("a")]), graphOf([override("b")]), null, null);
    expect(result.nodes).toEqual([]);
    expect(result.notice).toBe("Event Interact is already in this graph.");
    expect(prepareClassGraphPaste(graphOf([override("a")]), graphOf([]), null, null).nodes).toHaveLength(1);
  });

  it("leaves every event out of a paste into a function graph, with its wires, and says so", () => {
    const pasted: GraphPasteElements = {
      nodes: [
        customEvent("open", "Open Door"),
        canvasNode("begin", "flow.event.beginPlay", { title: "Event Begin Play" }),
        canvasNode("log", "debug.log"),
        canvasNode("call", "flow.event.call", { name: "Open Door" }),
      ],
      edges: [wire("open", "log"), wire("log", "call")],
    };
    const inFunction = prepareClassGraphPaste(pasted, graphOf([]), null, "fn");
    expect(inFunction.nodes.map((node) => node.id)).toEqual(["log", "call"]);
    expect(inFunction.notice).toBe("Event Open Door and Event Begin Play are events, which only the Event Graph holds.");
    const inEventGraph = prepareClassGraphPaste(pasted, graphOf([]), null, null);
    expect(inEventGraph.nodes.map((node) => node.id)).toEqual(["open", "begin", "log", "call"]);
    expect(inEventGraph.notice).toBeUndefined();
  });

  it("does nothing for nodes that are not events", () => {
    const pasted = graphOf([canvasNode("log-1", "debug.log"), canvasNode("call", "flow.event.call", { name: "Ping" })]);
    const result = prepareClassGraphPaste(pasted, graphOf([canvasNode("log", "debug.log")]), null, null);
    expect(result).toEqual({ nodes: pasted.nodes });
  });
});

describe("prepareClassGraphPaste nodes copied in another graph", () => {
  const variable = (id: string, name: string, typeId = "float", functionId?: string) =>
    ({ id, kind: "variable" as const, name, typeId, ...(functionId ? { functionId } : {}) });
  const getOf = (id: string, variableId: string, variableName: string, extra: Record<string, unknown> = {}) =>
    canvasNode(id, "variables.get", { variableId, variableName, typeId: "float", implicitSelf: true, classId: "Lamp", title: `Get ${variableName}`, ...extra });
  const door: SerializedGraph = { nodes: [], edges: [], members: [
    variable("door-power", "Power"), variable("door-label", "Label", "string"), variable("open-step", "Step", "float", "fn-open"),
  ] };
  /** Copies `nodes`, made in another graph unless `originals` are on this canvas, into a graph of Door. */
  const pasteInto = (host: Partial<ScriptPaletteOptions>, nodes: CanvasNode[], originals: CanvasNode[] = []) =>
    prepareClassGraphPaste(graphOf(nodes), graphOf(originals), door, host.activeFunctionId ?? null, {
      idMap: new Map(nodes.map((node) => [node.id.replace(/-copy$/, ""), node.id])),
      palette: { classId: "Door", graph: door, ...host },
    });
  const ids = (result: { nodes: readonly CanvasNode[] }) => result.nodes.map((node) => node.id);

  it("leaves out the nodes Add Node does not offer there, and names them", () => {
    const nodes = [
      canvasNode("hit-copy", "flow.event.hit", { title: "Event On Hit" }),
      canvasNode("state-copy", "anim.state.exitTimeReached", { title: "Exit Time Reached" }),
      canvasNode("log-copy", "debug.log"),
      canvasNode("knot-copy", "flow.reroute"),
    ];
    const result = pasteInto({ parentClass: "GameInstance" }, nodes);
    expect(ids(result)).toEqual(["log-copy", "knot-copy"]);
    expect(result.notice).toBe("Event On Hit and Exit Time Reached aren't available in this graph.");
    // Copies of this canvas's own nodes are not asked again.
    expect(pasteInto({ parentClass: "GameInstance" }, nodes, [canvasNode("hit", "debug.log"), canvasNode("state", "debug.log")]).notice).toBeUndefined();
  });

  it("points a variable at this Class's one of the same name and type, else leaves it for Compiler Results", () => {
    const result = pasteInto({ parentClass: "Actor" }, [
      getOf("a-copy", "lamp-power", "Power"), getOf("b-copy", "lamp-label", "Label"), getOf("c-copy", "door-power", "Power"),
    ]);
    expect(result.notice).toBeUndefined();
    expect(result.nodes.map(({ data }) => [data.variableId, data.classId])).toEqual([["door-power", "Door"], ["lamp-label", "Lamp"], ["door-power", "Door"]]);
  });

  it("keeps a Function Library call on its library where this Class has a function of the same name and type", () => {
    const pins = [{ name: "exec", typeId: "exec", direction: "in" as const }, { name: "then", typeId: "exec", direction: "out" as const }];
    const heal = (id: string) => ({ id, kind: "function" as const, name: "Heal", pins });
    const combat: SerializedGraph = { nodes: [], edges: [], members: [heal("combat-heal")] };
    const graph: SerializedGraph = { ...door, members: [...door.members!, heal("door-heal")] };
    const parents: Record<string, string> = { Combat: "FunctionLibrary", FunctionLibrary: "Object", Door: "Actor", Actor: "Object" };
    const palette: ScriptPaletteOptions = {
      classId: "Door", parentClass: "Actor", parentOf: (id) => parents[id] ?? null, graph, otherClassGraphs: { Combat: combat },
    };
    const row = scriptPaletteNodes(defaultNodeRegistry(), palette).find(({ id }) => id === "functions.call:Combat:Heal")!;
    const library = canvasNode("library-copy", "functions.call", { ...row.defaultData, title: row.title });
    const own = canvasNode("own-copy", "functions.call", { memberId: "lamp-heal", functionName: "Heal", title: "Heal", classId: "Lamp", implicitSelf: true, pins });
    const paste = (originals: CanvasNode[]) =>
      prepareClassGraphPaste(graphOf([library, own]), graphOf(originals), graph, null, {
        idMap: new Map([["library", "library-copy"], ["own", "own-copy"]]), palette,
      }).nodes.map(({ data }) => [data.classId, data.memberId]);
    expect(paste([])).toEqual([["Combat", "combat-heal"], ["Door", "door-heal"]]);
    // Duplicate, beside the original.
    expect(paste([canvasNode("library", "functions.call", library.data)])[0]).toEqual(["Combat", "combat-heal"]);
  });

  it("points a Call at the custom event pasted with it, by its free name", () => {
    const call = canvasNode("call-copy", "flow.event.call", { memberId: "lamp-open", name: "Open", title: "Call Open", classId: "Lamp", implicitSelf: true });
    const result = pasteInto({ parentClass: "Actor" }, [customEvent("open-copy", "Open"), call], [customEvent("door-open", "Open")]);
    expect(result.nodes.map(({ data }) => [data.name, data.memberId, data.classId])).toEqual([["Open_1", undefined, undefined], ["Open_1", "open-copy", "Door"]]);
  });

  it("points a Create Event at the custom event pasted with it, by its free name", () => {
    const createEvent = canvasNode("create-copy", "flow.delegate.create", { memberId: "lamp-open", memberKind: "event", memberName: "Open", classId: "Lamp", implicitSelf: true, pins: [] });
    const result = pasteInto({ parentClass: "Actor" }, [customEvent("open-copy", "Open"), createEvent], [customEvent("door-open", "Open")]);
    expect(result.nodes[1]!.data).toMatchObject({ memberName: "Open_1", memberId: "open-copy", classId: "Door" });
  });

  it("keeps the values and wires of Calls on the pins of this Class's members, whose inputs and outputs have ids of their own", () => {
    const row = (id: string, name: string, direction: "in" | "out") => ({ id, name, typeId: "float", direction });
    const graph: SerializedGraph = {
      nodes: [storedNode(customEvent("door-hit", "Hit", { pins: [row("door-damage", "Damage", "out")] }))], edges: [],
      members: [
        { id: "door-dim", kind: "function", name: "Dim", pins: [row("door-by", "By", "in"), row("door-left", "Left", "out")] },
        { id: "door-rang", kind: "dispatcher", name: "Rang", pins: [row("door-times", "Times", "in")] },
      ],
    };
    const call = (id: string, type: string, data: Record<string, unknown>, pinIds: string[]) =>
      canvasNode(id, type, { classId: "Lamp", implicitSelf: true, ...data, __pins: pinIds.map((pin) => ({ id: pin })) });
    const nodes = [
      call("dim-copy", "functions.call", { memberId: "lamp-dim", functionName: "Dim", pins: [row("lamp-by", "By", "in"), row("lamp-left", "Left", "out")], "default:lamp-by": 5 }, ["execIn", "lamp-by", "lamp-left"]),
      call("hit-copy", "flow.event.call", { memberId: "lamp-hit", name: "Hit", pins: [row("lamp-damage", "Damage", "out")], "default:lamp-damage": 2 }, ["execIn", "lamp-damage"]),
      call("rang-copy", "flow.dispatcher.call", { memberId: "lamp-rang", name: "Rang", pins: [row("lamp-times", "Times", "in")] }, ["execIn", "lamp-times"]),
      call("shine-copy", "interface.call", { interfaceGuid: "i-shines", methodId: "shine", method: "Shine", implicitSelf: false, pins: [row("watts", "Watts", "in")], "default:watts": 60 }, ["target", "watts"]),
    ];
    const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) => ({ id: `e:${source}:${sourceHandle}:${target}:${targetHandle}`, source, sourceHandle, target, targetHandle });
    const result = prepareClassGraphPaste(
      { nodes, edges: [edge("dim-copy", "lamp-left", "hit-copy", "lamp-damage"), edge("dim-copy", "lamp-left", "rang-copy", "lamp-times"), edge("dim-copy", "lamp-left", "shine-copy", "watts")] },
      graphOf([]), graph, null,
      { idMap: new Map(nodes.map((node) => [node.id.replace("-copy", ""), node.id])), palette: { classId: "Door", graph, parentClass: "Actor" } },
    );
    const values = ({ data }: CanvasNode) => Object.fromEntries(Object.entries(data).filter(([key]) => key.startsWith("default:")));
    expect(result.nodes.map((node) => [node.data.memberId, values(node), (node.data.__pins as Array<{ id: string }>).map((pin) => pin.id)])).toEqual([
      ["door-dim", { "default:door-by": 5 }, ["execIn", "door-by", "door-left"]],
      ["door-hit", { "default:door-damage": 2 }, ["execIn", "door-damage"]],
      ["door-rang", {}, ["execIn", "door-times"]],
      // An interface's function has the same ids in every Class.
      [undefined, { "default:watts": 60 }, ["target", "watts"]],
    ]);
    expect(result.edges).toEqual([
      edge("dim-copy", "door-left", "hit-copy", "door-damage"), edge("dim-copy", "door-left", "rang-copy", "door-times"), edge("dim-copy", "door-left", "shine-copy", "watts"),
    ]);
  });

  it("gives a local variable's node the function's own of the same name and type, with the pins it was drawn with", () => {
    const step = getOf("step-copy", "lamp-step", "Step", { scope: "local", functionId: "fn-glow", __pins: [{ id: "value" }] });
    const [node] = pasteInto({ parentClass: "Actor", activeFunctionId: "fn-open" }, [step]).nodes;
    expect(node!.data).toMatchObject({ variableId: "open-step", functionId: "fn-open", scope: "local", __pins: [{ id: "value" }] });
    // Another function has no such local: the node stays, for Compiler Results to report.
    expect(pasteInto({ parentClass: "Actor", activeFunctionId: "fn-close" }, [step]).nodes[0]!.data).toEqual(step.data);
  });

  it("keeps nodes Add Node lists one by one where their graph can have them", () => {
    // Pasted back after a cut, so their originals are gone.
    const hit = canvasNode("hit-copy", "flow.event.hit", { title: "Event On Hit (Box)", componentId: "box" });
    expect(ids(pasteInto({ parentClass: "Actor" }, [hit]))).toEqual(["hit-copy"]);
    const step = canvasNode("step-copy", "anim.event.notify", { title: "Event Footstep", eventName: "Footstep" });
    expect(ids(pasteInto({ parentClass: "Object", animationGraphHost: "object" }, [step]))).toEqual(["step-copy"]);
    const lean = canvasNode("lean-copy", "anim.pose.useCachedPose", { title: "Use Cached Pose Lean", name: "Lean" });
    expect(ids(pasteInto({ parentClass: "Object", animationGraphHost: "pose" }, [lean]))).toEqual(["lean-copy"]);
    const hero = canvasNode("hero-copy", "scene.getOwnedActor", { title: "Get Hero" });
    expect(ids(pasteInto({ parentClass: "SceneScript", ownedActors: [] }, [hero]))).toEqual(["hero-copy"]);
    expect(pasteInto({ parentClass: "Actor" }, [step, hero]).notice).toBe("Event Footstep and Get Hero aren't available in this graph.");
  });

  it("leaves members of editor Classes out of the game's graphs", () => {
    const call = canvasNode("call-copy", "functions.call", { title: "Rename Assets", classId: "Batch", functionName: "Rename Assets", implicitSelf: true });
    const parents: Record<string, string> = { Batch: "EditorFunctionLibrary", Tool: "EditorUtilityObject" };
    const parentOf = (id: string) => parents[id] ?? null;
    expect(pasteInto({ parentClass: "Actor", parentOf }, [call]).notice).toBe("Rename Assets isn't available in this graph.");
    expect(ids(pasteInto({ classId: "Tool", parentClass: "EditorUtilityObject", parentOf }, [call]))).toEqual(["call-copy"]);
  });

  it("keeps the function rule for events", () => {
    const result = pasteInto({ parentClass: "Actor", activeFunctionId: "fn-open" }, [
      canvasNode("begin-copy", "flow.event.beginPlay", { title: "Event Begin Play" }), canvasNode("log-copy", "debug.log"),
    ]);
    expect(ids(result)).toEqual(["log-copy"]);
    expect(result.notice).toBe("Event Begin Play is an event, which only the Event Graph holds.");
  });
});
