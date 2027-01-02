import { scriptGraphTakesNode } from "./script-palette";
import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import { createText3DComponent } from "@haptic/core";
import { arrayOf, compileGraph, objectRef } from "@haptic/scripting";
import { createDefaultNodeRegistry, formatArgPinId, selectOptionPinId } from "@haptic/scripting-nodes";
import { engineParentOf } from "@haptic/editor-kit";
import { filterPaletteForPin, paletteClassMemberCategory, paletteConnectPin, searchPaletteNodes, type SerializedPin } from "@haptic/graph-ui";
import { ownedTimelineClipDispatcherSymbols } from "../lib/owned-actor-gets";
import { loadTypeScriptStripper } from "../lib/typescript-strip";
import { withEngineClassGraphs } from "../lib/logic-graph-document";
import { collectParentFunctionSignatures } from "../lib/overridable-functions";
import { timelineScriptClassIds, timelineScriptSymbols, type TimelineScriptAsset } from "../lib/timeline-script-catalog";
import {
  classHierarchyFromParentOf,
  classMemberSymbolsFromGraphs,
  createDefaultLogicGraphSerialized,
  requireClassGraphPayload,
  hydrateSerializedGraphForEditor,
  knownClassIdSet,
  materializeLogicGraph,
  newCustomEventPaletteNode,
  ScriptPaletteCache,
  scriptPaletteNodes,
  scriptClassesRelated,
  scriptPinCompatibility,
  validateSerializedGraph,
} from "./graph-validation";
import type { ScriptPaletteOptions } from "./script-palette-members";

const registry = createDefaultNodeRegistry();

describe("validateSerializedGraph with nodes whose pins come from their data", () => {
  // A wire to a pin the node derives from its own data (an item, case, argument, script input or output) is real:
  // only a pin the node does not have after its pins are derived is reported as missing.
  it.each([
    ["Make Array", "array.make", { count: 3 }],
    ["Make Map", "map.make", { count: 2 }],
    ["Format String", "string.format", { "default:format": "{name} has {points}" }],
    ["Switch on Int", "flow.switchInt", { cases: [1, 2, 5] }],
    ["Switch on String", "flow.switchString", { cases: ["red", "blue"] }],
    ["Sequence", "flow.sequence", { count: 4 }],
    ["Select Float", "select.float", {}],
    ["Math Expression", "math.expression", { formula: "Out = A * B + C" }],
    ["Execute Script", "debug.executeScript", { inputs: [{ name: "speed", type: { kind: "float" } }], outputs: [{ name: "doubled", type: { kind: "float" } }], body: "doubled = speed * 2;" }],
    ["Do N", "flow.doN", {}],
    ["Gate", "flow.gate", {}],
  ] as const)("reports no missing pin for %s's derived pins", (_label, type, data) => {
    const pins = registry.get(type)!.pins({ ...data });
    const node = (id: string, nodeType: string, nodeData: Record<string, unknown> = {}) => ({ id, type: nodeType, position: { x: 0, y: 0 }, data: nodeData });
    const edges = pins.map((pin, index) => {
      const id = `w${index}`;
      if (pin.kind === "exec") return pin.direction === "in"
        ? { id, source: "begin", sourceHandle: "execOut", target: "node", targetHandle: pin.id }
        : { id, source: "node", sourceHandle: pin.id, target: `log${index}`, targetHandle: "execIn" };
      return pin.direction === "in"
        ? { id, source: "value", sourceHandle: "out", target: "node", targetHandle: pin.id }
        : { id, source: "node", sourceHandle: pin.id, target: `log${index}`, targetHandle: "message" };
    });
    expect(edges.length).toBeGreaterThan(1);
    const graph: SerializedGraph = {
      nodes: [node("begin", "flow.event.beginPlay"), node("value", "math.add"), node("node", type, { ...data }),
        ...pins.map((_pin, index) => node(`log${index}`, "debug.log"))],
      edges,
    };
    expect(validateSerializedGraph(graph, { assetGuid: "hero", graphId: "main", classId: "Hero" })
      .filter((diagnostic) => diagnostic.code === "ref.missing_pin" || diagnostic.code === "node.unknown_type")
      .map((diagnostic) => diagnostic.message)).toEqual([]);
  });
});

describe("validateSerializedGraph with an Execute Script body", () => {
  const graph: SerializedGraph = {
    nodes: [
      { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
      { id: "ts", type: "debug.executeScript", position: { x: 0, y: 0 }, data: { inputs: [], outputs: [], body: "const n: number = 1;\nctx.log(n);" } },
    ],
    edges: [{ id: "e", source: "begin", sourceHandle: "execOut", target: "ts", targetHandle: "execIn" }],
  };
  const parseErrors = (transformScriptBody?: Parameters<typeof validateSerializedGraph>[1]["transformScriptBody"]) =>
    validateSerializedGraph(graph, { assetGuid: "hero", graphId: "main", classId: "Hero", ...(transformScriptBody ? { transformScriptBody } : {}) })
      .filter((entry) => entry.code === "ts.parse").length;

  it("checks the body with its types stripped, and reports nothing while the stripper loads", async () => {
    expect(parseErrors()).toBe(1);
    expect(parseErrors("loading")).toBe(0);
    expect(parseErrors(await loadTypeScriptStripper())).toBe(0);
  });
});

it("exposes runtime geometry functions only on typed component targets and retains numeric array pins", () => {
  const nodes = scriptPaletteNodes(registry, { parentClass: "Actor", classId: "Rig" });
  const create = nodes.find((node) => node.id === "functions.call:DynamicRuntimeMeshComponent:Set Geometry")!;
  expect(create.defaultData).toMatchObject({ implicitSelf: false, runtime: "setDynamicMeshGeometry" });
  expect(create.pins?.find((pin) => pin.id === "target")?.type).toEqual(objectRef("DynamicRuntimeMeshComponent"));
  expect(create.pins?.find((pin) => pin.id === "positions")?.type).toMatchObject({ kind: "array", element: { kind: "float" } });
  expect(create.pins?.find((pin) => pin.id === "indices")?.type).toMatchObject({ kind: "array", element: { kind: "int" } });
  const symbols = classMemberSymbolsFromGraphs({});
  expect(symbols.find((symbol) => symbol.classId === "DynamicRuntimeMeshComponent" && symbol.name === "Set Geometry")?.pins)
    .toContainEqual({ name: "positions", typeId: "float", direction: "in", container: "array" });
});

describe("Add Node catalog", () => {
  it("leaves out internal nodes, which no host runs", () => {
    expect(registry.get("flow.entry")?.internal).toBe(true);
    expect(scriptPaletteNodes(registry, { parentClass: "Actor", classId: "Rig" }).map((node) => node.id)).not.toContain("flow.entry");
  });
});

describe("custom event declaration validation", () => {
  it.each([
    { declaration: true, name: "Ping", missing: false },
    { declaration: false, name: "Ping", missing: false },
    { declaration: false, name: "Gone", missing: true },
  ])("validates a $name call with stored declaration=$declaration", ({ declaration, name, missing }) => {
    const graph: SerializedGraph = {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "ping", type: "flow.event.custom", position: { x: 0, y: 180 }, data: { name: "Ping", pins: [] } },
        { id: "call", type: "flow.event.call", position: { x: 300, y: 0 }, data: { memberId: name.toLowerCase(), name, implicitSelf: true } },
      ],
      edges: [{ id: "exec", source: "begin", sourceHandle: "execOut", target: "call", targetHandle: "execIn" }],
      ...(declaration ? { members: [{ id: "ping", kind: "event" as const, name: "Ping" }] } : {}),
    };
    const members = classMemberSymbolsFromGraphs({ Hero: graph });
    const diagnostics = validateSerializedGraph(graph, { assetGuid: "hero", graphId: "main", classId: "Hero", members });
    expect(diagnostics.some((entry) => entry.code === "member.missing_event")).toBe(missing);
    if (!missing) {
      expect(members.filter((member) => member.classId === "Hero" && member.kind === "event" && member.name === "Ping")).toHaveLength(1);
      expect(diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);
    }
  });
});

describe("Timeline Clip dispatchers", () => {
  const clips = [{
    id: "intro", name: "Intro", classId: "TimelineClip:level:intro",
    dispatchers: [{ name: "On Line", pins: [{ name: "Text", typeId: "string", direction: "in" as const }] }],
  }];
  const parentOf = (id: string) => (id.startsWith("TimelineClip:") ? "TimelineClip" : id === "TimelineClip" ? "Object" : id.startsWith("Scene:") ? "Scene" : null);

  it("offers Bind, Unbind and Assign but no Call for a clip's track and the built-in events", () => {
    const nodes = scriptPaletteNodes(registry, { parentClass: "Scene", classId: "Scene:level", parentOf, ownedActors: [], ownedTimelineClips: clips });
    const titles = (classId: string) => nodes.filter((node) => node.defaultData?.classId === classId && node.category === "eventDispatchers").map((node) => node.title);
    expect(titles("TimelineClip:level:intro")).toEqual(expect.arrayContaining(["Bind Event to On Line", "Unbind Event From On Line", "Unbind All Events From On Line", "Assign On Line"]));
    expect(titles("TimelineClip")).toEqual(expect.arrayContaining(["Bind Event to On Finished", "Bind Event to On Looped"]));
    expect(nodes.some((node) => node.title === "Call On Line" || node.title === "Call On Finished")).toBe(false);
    const getter = nodes.find((node) => node.nodeType === "scene.getOwnedTimelineClip")!;
    expect(getter.pins?.[0]?.type).toEqual(objectRef("TimelineClip:level:intro"));
  });

  it("checks Bind nodes against the clip's Custom Event Tracks", () => {
    const graph = (name: string): SerializedGraph => ({
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "clip", type: "scene.getOwnedTimelineClip", position: { x: 0, y: 200 }, data: { sceneTimelineClipId: "intro", sceneTimelineClipName: "Intro", sceneTimelineClipClassId: "TimelineClip:level:intro" } },
        { id: "bind", type: "flow.dispatcher.bind", position: { x: 300, y: 0 }, data: { name, classId: "TimelineClip:level:intro", implicitSelf: false, pins: [{ name: "Text", typeId: "string", direction: "in" }] } },
        { id: "done", type: "flow.dispatcher.bind", position: { x: 600, y: 0 }, data: { name: "On Finished", classId: "TimelineClip", implicitSelf: false, pins: [] } },
      ],
      edges: [
        { id: "x1", source: "begin", sourceHandle: "execOut", target: "bind", targetHandle: "execIn" },
        { id: "x2", source: "bind", sourceHandle: "execOut", target: "done", targetHandle: "execIn" },
        { id: "d1", source: "clip", sourceHandle: "clip", target: "bind", targetHandle: "target" },
        { id: "d2", source: "clip", sourceHandle: "clip", target: "done", targetHandle: "target" },
      ],
    });
    const members = [...classMemberSymbolsFromGraphs({}), ...ownedTimelineClipDispatcherSymbols(clips)];
    const options = {
      assetGuid: "level", graphId: "scene:level", classId: "Scene:level", members,
      hierarchy: classHierarchyFromParentOf(parentOf),
      knownClassIds: knownClassIdSet(parentOf, ["Scene:level", "TimelineClip:level:intro"]),
    };
    // The clip's class reaches its Target and the Bind nodes name declared dispatchers; only Event is left unwired,
    // which binds nothing (a warning).
    expect(validateSerializedGraph(graph("On Line"), options).map((entry) => [entry.severity, entry.code]))
      .toEqual([["warning", "pin.missing_input"], ["warning", "pin.missing_input"]]);
    expect(validateSerializedGraph(graph("On Gone"), options).map((entry) => entry.code)).toContain("member.missing_dispatcher");
  });
});

describe("Timeline Asset scripting", () => {
  const story: TimelineScriptAsset = {
    guid: "story", name: "Story", classId: "Timeline:story",
    clips: [{
      id: "intro", name: "Intro", classId: "TimelineClip:level:intro", documentGuid: "level", documentName: "Main",
      dispatchers: [{ name: "On Line", pins: [{ name: "Text", typeId: "string", direction: "in" }] }],
    }],
    clipAssets: [{
      id: "clip", name: "Door Swing", classId: "TimelineClip:swing:clip", documentGuid: "swing", documentName: "Door Swing",
      dispatchers: [], proxies: [{ id: "door", name: "Door", represents: "actor", classId: "Door" }],
    }],
  };
  const parentOf = (id: string) => (id.startsWith("TimelineClip:") ? "TimelineClip" : id.startsWith("Timeline:") ? "Timeline"
    : id === "TimelineClip" || id === "Timeline" || id === "Actor" ? "Object" : id === "Door" ? "Actor" : null);

  it("offers each clip's getter on its Timeline, Bind rows for the re-fired events and Cast to the asset", () => {
    const nodes = scriptPaletteNodes(registry, { parentClass: "Actor", classId: "Door", parentOf, timelineAssets: [story] });
    const getter = nodes.find((node) => node.nodeType === "timeline.getClip")!;
    expect(getter.title).toBe("Get Intro Timeline Clip");
    expect(getter.pins?.map((pin) => pin.type)).toEqual([objectRef("Timeline:story"), objectRef("TimelineClip:level:intro")]);
    // The plain row is never offered: it names no clip.
    expect(nodes.some((node) => node.id === "timeline.getClip")).toBe(false);
    const titles = (classId: string) => nodes.filter((node) => node.defaultData?.classId === classId && node.category === "eventDispatchers").map((node) => node.title);
    expect(titles("Timeline:story")).toEqual(expect.arrayContaining([
      "Bind Event to On Line (Intro)", "Bind Event to On Finished (Intro)", "Unbind Event From On Looped (Intro)", "Assign On Line (Intro)",
    ]));
    expect(nodes.find((node) => node.title === "Bind Event to On Line (Intro)")?.defaultData?.pins).toEqual([
      { name: "Text", typeId: "string", direction: "in" },
      { name: "Timeline Clip", typeId: "object", typeClassId: "TimelineClip:level:intro", direction: "in" },
    ]);
    // The clip reached through the Timeline has its own and the built-in Bind rows, and none has Call.
    expect(titles("TimelineClip:level:intro")).toContain("Bind Event to On Line");
    expect(titles("TimelineClip")).toContain("Bind Event to On Finished");
    expect(nodes.some((node) => node.title.startsWith("Call On"))).toBe(false);
    expect(nodes.find((node) => node.id === "casting.cast:Timeline:story")?.title).toBe("Cast to Story");
    // A clip asset has a Create row on its Timeline, with an input per proxy typed to its Class.
    const create = nodes.find((node) => node.id === "timeline.createClip:story:swing")!;
    expect(create.title).toBe("Create Door Swing Timeline Clip");
    expect(create.pins?.map((pin) => [pin.name, pin.type])).toEqual([
      ["exec", { kind: "exec" }], ["then", { kind: "exec" }], ["Target", objectRef("Timeline:story")], ["Door", objectRef("Door")], ["Timeline Clip", objectRef("TimelineClip:swing:clip")],
    ]);
    expect(nodes.some((node) => node.id === "timeline.createClip")).toBe(false);
    // Each proxy has Bind (of its kind), Unbind and Get rows; Unbind All is the plain row.
    expect(nodes.filter((node) => node.id.startsWith("timelineProxy.") && node.id.endsWith(":swing:door")).map((node) => node.title))
      .toEqual(["Bind Door Proxy", "Unbind Door Proxy", "Get Door Proxy"]);
    expect(nodes.find((node) => node.id === "timelineProxy.get:swing:door")?.pins?.map((pin) => pin.type)).toEqual([objectRef("TimelineClip:swing:clip"), arrayOf(objectRef("Door"))]);
    expect(nodes.some((node) => node.id === "timelineProxy.bindActor")).toBe(false);
    expect(nodes.some((node) => node.id === "timelineProxy.unbindAll")).toBe(true);
    // Without Timeline Assets a Class reaches no Timeline Clip.
    expect(scriptPaletteNodes(registry, { parentClass: "Actor", classId: "Door", parentOf })
      .some((node) => node.title === "Bind Event to On Finished")).toBe(false);
  });

  it("types the Timeline from the default of the variable wired into it, and checks Binds on it", () => {
    const graph = (name: string): SerializedGraph => ({
      members: [{ id: "v", kind: "variable", name: "Story Timeline", typeId: "asset", typeClassId: "Timeline", defaultValue: "story" }],
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "asset", type: "variables.get", position: { x: 0, y: 200 }, data: { variableId: "v", variableName: "Story Timeline", typeId: "asset", typeClassId: "Timeline", implicitSelf: true } },
        { id: "timeline", type: "timeline.fromAsset", position: { x: 200, y: 200 }, data: {} },
        { id: "bind", type: "flow.dispatcher.bind", position: { x: 400, y: 0 }, data: {
          name, classId: "Timeline:story", implicitSelf: false,
          pins: [{ name: "Text", typeId: "string", direction: "in" }, { name: "Timeline Clip", typeId: "object", typeClassId: "TimelineClip:level:intro", direction: "in" }],
        } },
      ],
      edges: [
        { id: "x1", source: "begin", sourceHandle: "execOut", target: "bind", targetHandle: "execIn" },
        { id: "d1", source: "asset", sourceHandle: "value", target: "timeline", targetHandle: "timelineAsset" },
        { id: "d2", source: "timeline", sourceHandle: "timeline", target: "bind", targetHandle: "target" },
      ],
    });
    const hydrated = hydrateSerializedGraphForEditor(graph("On Line (Intro)"), registry, { parentOf, classId: "Door" });
    const pins = hydrated.nodes.find((node) => node.id === "timeline")!.data.__pins as SerializedPin[];
    expect(pins.find((pin) => pin.id === "timeline")?.type).toEqual(objectRef("Timeline:story"));

    const options = {
      assetGuid: "door", graphId: "graph:door", classId: "Door", parentOf,
      members: [...classMemberSymbolsFromGraphs({ Door: graph("On Line (Intro)") }, { parentOf }), ...timelineScriptSymbols([story])],
      hierarchy: classHierarchyFromParentOf(parentOf),
      knownClassIds: knownClassIdSet(parentOf, ["Door", ...timelineScriptClassIds([story])]),
    };
    // The Timeline's class reaches the Target and the Bind names a re-fired event; only Event is left unwired,
    // which binds nothing (a warning).
    expect(validateSerializedGraph(graph("On Line (Intro)"), options).map((entry) => [entry.severity, entry.code]))
      .toEqual([["warning", "pin.missing_input"]]);
    expect(validateSerializedGraph(graph("On Gone (Intro)"), options).map((entry) => entry.code)).toContain("member.missing_dispatcher");
  });
});

describe("requireClassGraphPayload", () => {
  it("refuses a Class payload without node and edge lists instead of replacing it", () => {
    expect(() => requireClassGraphPayload({})).toThrow(/not a graph/);
    expect(() => requireClassGraphPayload({ nodes: [], members: [] })).toThrow(/not a graph/);
  });

  it("keeps an existing SerializedGraph payload", () => {
    const existing: SerializedGraph = { nodes: [], edges: [] };
    expect(requireClassGraphPayload(existing)).toBe(existing);
  });
});

describe("hydrateSerializedGraphForEditor", () => {
  it("gives Event On Command Run an output for each parameter, whatever pins it was saved with", () => {
    const graph = (parameters: unknown[]): SerializedGraph => ({
      nodes: [{ id: "run", type: "flow.event.commandRun", position: { x: 0, y: 0 }, data: { commandName: "give", parameters } }], edges: [], members: [],
    });
    const pinsOf = (hydrated: SerializedGraph) => (hydrated.nodes[0]!.data.__pins as SerializedPin[]).map((entry) => [entry.name, entry.type?.kind]);
    const saved = hydrateSerializedGraphForEditor(graph([]), registry);
    expect(pinsOf(saved)).toEqual([["then", "exec"]]);
    saved.nodes[0]!.data = { ...saved.nodes[0]!.data, parameters: [{ name: "Amount", type: "int" }, { name: "Who", type: "string" }, { name: "Loud", type: "bool" }] };
    expect(pinsOf(hydrateSerializedGraphForEditor(saved, registry))).toEqual([["then", "exec"], ["Amount", "int"], ["Who", "string"], ["Loud", "bool"]]);
  });

  it("refreshes interface endpoint markers from the active function member", () => {
    const graph: SerializedGraph = {
      nodes: ["input", "output"].map((endpoint) => ({
        id: endpoint, type: `flow.function.${endpoint}`, position: { x: 0, y: 0 }, data: {},
      })),
      edges: [],
      members: [{ id: "apply", kind: "function", name: "Apply", implementsInterface: { assetGuid: "iface", methodId: "Apply" } }],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry, { functionId: "apply" });
    expect(hydrated.nodes.map((node) => node.data.__interface)).toEqual([true, true]);
    const ordinary = hydrateSerializedGraphForEditor({ ...hydrated, members: [{ id: "apply", kind: "function", name: "Apply" }] }, registry, { functionId: "apply" });
    expect(ordinary.nodes.map((node) => node.data.__interface)).toEqual([false, false]);
  });

  it("shows a saved node's pins by the catalog's names for their ids, and the title it was stamped with, rewriting nothing", () => {
    const saved = (typeId: string, title: string, rename: Record<string, string>) => ({
      title,
      __pins: registry.get(typeId)!.pins({}).map((pin) => ({ ...pin, name: rename[pin.id] ?? pin.name })),
    });
    const graph: SerializedGraph = {
      nodes: [
        { id: "spawn", type: "particles.spawnAtLocation", position: { x: 0, y: 0 }, data: saved("particles.spawnAtLocation", "Spawn Particles At Location", {}) },
        { id: "trace", type: "physics.lineTrace", position: { x: 0, y: 0 }, data: saved("physics.lineTrace", "Line Trace", { actorsToIgnore: "Actors To Ignore" }) },
      ],
      edges: [],
    };
    const before = JSON.stringify(graph);
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    const data = (id: string) => hydrated.nodes.find((node) => node.id === id)!.data;
    // The stored title stands.
    expect(data("spawn").title).toBe("Spawn Particles At Location");
    expect((data("trace").__pins as SerializedPin[]).find((pin) => pin.id === "actorsToIgnore")?.name).toBe("Actors to Ignore");
    expect(JSON.stringify(graph)).toBe(before);
    const logic = materializeLogicGraph(graph, "g");
    expect(logic.nodes.find((node) => node.id === "trace")!.pins.find((pin) => pin.id === "actorsToIgnore")?.name).toBe("Actors to Ignore");
  });

  it("replaces the pins saved on nodes whose Target or Actor now reads Self, keeping their wires", () => {
    // Pins as saved before these inputs read Self: required, with no Self flag, and no Target on an own-class call.
    const stale = (typeId: string, properties: Record<string, unknown> = {}) =>
      registry.get(typeId)!.pins(properties).filter((pin) => pin.id !== "target" && pin.id !== "actor");
    const graph: SerializedGraph = {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "destroy", type: "actor.destroy", position: { x: 0, y: 0 }, data: { __pins: [
          ...stale("actor.destroy"), { id: "target", name: "target", kind: "data", direction: "in", type: { kind: "objectRef", classId: "Actor" } },
        ] } },
        { id: "possess", type: "camera.possess", position: { x: 0, y: 0 }, data: { __pins: [
          ...stale("camera.possess"), { id: "target", name: "target", kind: "data", direction: "in", type: { kind: "objectRef", classId: "Actor" } },
        ] } },
        { id: "call", type: "functions.call", position: { x: 0, y: 0 }, data: {
          functionName: "Jump", classId: "Hero", implicitSelf: true, pins: [],
          __pins: stale("functions.call", { functionName: "Jump", classId: "Hero", implicitSelf: true, pins: [] }),
        } },
      ],
      edges: [{ id: "exec", source: "begin", sourceHandle: "execOut", target: "destroy", targetHandle: "execIn" }],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    const pinsOf = (id: string) => hydrated.nodes.find((node) => node.id === id)!.data.__pins as SerializedPin[];
    expect(pinsOf("destroy").find((pin) => pin.id === "target")).toMatchObject({ optional: true, selfWhenUnwired: true });
    expect(pinsOf("possess").find((pin) => pin.id === "target")).toMatchObject({ optional: true, selfWhenUnwired: true });
    expect(pinsOf("call").find((pin) => pin.id === "target")).toMatchObject({ optional: true, selfWhenUnwired: true });
    expect(hydrated.edges).toHaveLength(1);
  });

  it("refreshes edited Execute Script pins and removes links to deleted pins", () => {
    const graph: SerializedGraph = {
      nodes: [{ id: "js", type: "debug.executeScript", position: { x: 0, y: 0 }, data: {
        inputs: [{ name: "items", type: { kind: "array", element: { kind: "float" } } }],
        outputs: [{ name: "result", type: { kind: "map", key: { kind: "string" }, value: { kind: "float" } } }],
        __pins: registry.get("debug.executeScript")!.pins({ outputs: [{ name: "old", type: { kind: "float" } }] }),
      } }, { id: "log", type: "debug.log", position: { x: 0, y: 0 }, data: {} }],
      edges: [{ id: "stale", source: "js", sourceHandle: "out_old", target: "log", targetHandle: "message" }],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    expect(hydrated.nodes[0]!.data.__pins).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "in_items", type: { kind: "array", element: { kind: "float" } } }),
      expect.objectContaining({ id: "out_result", type: { kind: "map", key: { kind: "string" }, value: { kind: "float" } } }),
    ]));
    expect(hydrated.edges).toEqual([]);
  });
  it("injects __pins from the registry when missing", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "tick-1",
          type: "flow.event.tick",
          position: { x: 0, y: 0 },
          data: {},
        },
      ],
      edges: [],
    };

    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    const pins = hydrated.nodes[0]?.data.__pins as unknown[];
    expect(Array.isArray(pins)).toBe(true);
    expect(pins.length).toBeGreaterThan(0);
    expect(pins).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "execOut", direction: "out" }),
        expect.objectContaining({ id: "deltaSeconds", direction: "out" }),
      ]),
    );
  });

  it("rehydrates Print catalog defaultValue onto stored pins that lack it", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "print-1",
          type: "debug.print",
          position: { x: 0, y: 0 },
          data: {
            __nodeType: "debug.print",
            "default:key": "hp",
            __pins: [
              {
                id: "duration",
                name: "Duration",
                kind: "data",
                direction: "in",
                type: { kind: "float" },
              },
              {
                id: "color",
                name: "Color",
                kind: "data",
                direction: "in",
                type: { kind: "color" },
              },
            ],
          },
        },
      ],
      edges: [],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    const pins = hydrated.nodes[0]?.data.__pins as Array<{
      id: string;
      defaultValue?: unknown;
    }>;
    expect(hydrated.nodes[0]?.data["default:key"]).toBe("hp");
    expect(pins.find((pin) => pin.id === "duration")?.defaultValue).toBe(2);
    expect(pins.find((pin) => pin.id === "color")?.defaultValue).toEqual({
      x: 1,
      y: 1,
      z: 1,
      w: 1,
    });
  });

  it("titles Call Parent from eventType and eventName", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "cp-begin",
          type: "flow.event.callParent",
          position: { x: 0, y: 0 },
          data: {
            eventType: "flow.event.beginPlay",
            parentClassId: "Actor",
          },
        },
        {
          id: "cp-custom",
          type: "flow.event.callParent",
          position: { x: 0, y: 80 },
          data: {
            eventType: "flow.event.custom",
            eventName: "on hit",
            parentClassId: "Actor",
          },
        },
      ],
      edges: [],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    expect(hydrated.nodes[0]?.data.title).toBe("Call Begin Play Parent");
    expect(hydrated.nodes[1]?.data).toMatchObject({
      title: "Call On Hit Parent",
      // What it runs is the name as stored.
      eventName: "on hit",
    });
  });

  it("retitles Call Interface nodes from the method name", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "call-1",
          type: "interface.call",
          position: { x: 0, y: 0 },
          data: {
            interfaceGuid: "iface-damageable",
            method: "Apply Damage",
            implicitSelf: true,
            pins: [
              { name: "amount", typeId: "float", direction: "in" },
              { name: "remaining", typeId: "float", direction: "out" },
            ],
            title: "Call I Apply Damage",
          },
        },
      ],
      edges: [],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    expect(hydrated.nodes[0]?.data.title).toBe("Call Interface Apply Damage");
    const pins = hydrated.nodes[0]?.data.__pins as Array<{
      id: string;
      name: string;
    }>;
    expect(pins.some((pin) => pin.id === "target" && pin.name === "Target")).toBe(
      true,
    );
    expect(pins.map((pin) => pin.id)).not.toEqual(
      expect.arrayContaining(["interfaceGuid", "method", "result"]),
    );
  });

  it("titles a Call Function node with its function's name, whatever title it was saved with", () => {
    const call = (id: string, data: Record<string, unknown>) => ({
      id, type: "functions.call", position: { x: 0, y: 0 }, data: { classId: "Hero", implicitSelf: true, pins: [], ...data },
    });
    const graph: SerializedGraph = {
      nodes: [
        call("stale", { functionName: "Jump", title: "Call Jump" }),
        call("renamed", { functionName: "Leap", title: "Jump" }),
        call("unnamed", { title: "Call Jump" }),
      ],
      edges: [],
    };
    const titles = hydrateSerializedGraphForEditor(graph, registry).nodes.map((node) => node.data.title);
    expect(titles).toEqual(["Jump", "Leap", "Call Jump"]);
    expect(materializeLogicGraph(graph, "g").nodes.map((node) => node.properties.title)).toEqual(["Jump", "Leap", "Call Jump"]);
  });

  it("hydrates Call Interface pins from the live ScriptInterface method", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "call-1",
          type: "interface.call",
          position: { x: 0, y: 0 },
          data: {
            interfaceGuid: "iface-damageable",
            methodId: "Apply Damage",
            method: "Apply Damage",
            implicitSelf: true,
            // Signature saved before the method was edited.
            pins: [
              { name: "damage", typeId: "int", direction: "in" },
              { name: "dealt", typeId: "float", direction: "out" },
            ],
          },
        },
        {
          id: "print-1",
          type: "debug.print",
          position: { x: 200, y: 0 },
          data: {},
        },
      ],
      edges: [
        {
          id: "stale-result",
          source: "call-1",
          target: "print-1",
          sourceHandle: "dealt",
          targetHandle: "value",
        },
      ],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry, {
      scriptInterfaces: [
        {
          guid: "iface-damageable",
          name: "Damageable",
          methods: [
            {
              id: "Apply Damage",
              name: "Apply Damage",
              pins: [
                { name: "amount", typeId: "float", direction: "in" },
                { name: "remaining", typeId: "float", direction: "out" },
              ],
            },
          ],
        },
      ],
    });
    const pins = hydrated.nodes[0]?.data.__pins as Array<{ id: string }>;
    expect(pins.map((pin) => pin.id)).toEqual(
      expect.arrayContaining(["target", "amount", "remaining"]),
    );
    expect(pins.map((pin) => pin.id)).not.toContain("damage");
    expect(pins.map((pin) => pin.id)).not.toContain("dealt");
    expect(hydrated.nodes[0]?.data.pins).toEqual([
      { name: "amount", typeId: "float", direction: "in" },
      { name: "remaining", typeId: "float", direction: "out" },
    ]);
    expect(hydrated.edges.map((edge) => edge.id)).not.toContain("stale-result");
  });

  it("titles an unconnected Cast node from the default class", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "cast-1",
          type: "casting.cast",
          position: { x: 0, y: 0 },
          data: {
            "default:class": "Hero",
            title: "Cast to Object",
            __pins: [
              {
                id: "result",
                name: "result",
                kind: "data",
                direction: "out",
                type: { kind: "objectRef", classId: "Object" },
              },
            ],
          },
        },
      ],
      edges: [],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry, {
      parentOf: (id) => (id === "Hero" ? "Actor" : undefined),
    });
    expect(hydrated.nodes[0]?.data.title).toBe("Cast to Hero");
    const pins = hydrated.nodes[0]?.data.__pins as Array<{
      id: string;
      type: { kind: string; classId?: string };
    }>;
    expect(pins.find((pin) => pin.id === "result")?.type).toEqual({
      kind: "objectRef",
      classId: "Hero",
    });
  });

  it("titles a wired Cast node Cast to Class and types Result from the connected constraint", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "class-lit",
          type: "variables.get",
          position: { x: 0, y: 0 },
          data: {
            variableName: "Kind",
            typeId: "class",
            typeClassId: "Actor",
            implicitSelf: true,
          },
        },
        {
          id: "cast-1",
          type: "casting.cast",
          position: { x: 200, y: 0 },
          data: {
            "default:class": "Hero",
          },
        },
      ],
      edges: [
        {
          id: "e1",
          source: "class-lit",
          target: "cast-1",
          sourceHandle: "value",
          targetHandle: "class",
        },
      ],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry, {
      parentOf: (id) => (id === "Hero" ? "Actor" : undefined),
    });
    expect(hydrated.nodes[1]?.data.title).toBe("Cast to Class");
    const pins = hydrated.nodes[1]?.data.__pins as Array<{
      id: string;
      type: { kind: string; classId?: string };
    }>;
    expect(pins.find((pin) => pin.id === "result")?.type).toEqual({
      kind: "objectRef",
      classId: "Actor",
    });
    // Validation and compile type the Result the same way.
    const logic = materializeLogicGraph(graph, "cast-graph", "event", {
      parentOf: (id) => (id === "Hero" ? "Actor" : undefined),
    });
    expect(logic.nodes.find((node) => node.id === "cast-1")?.pins.find((pin) => pin.id === "result")?.type).toEqual({
      kind: "objectRef",
      classId: "Actor",
    });
  });

  it("compiles an enum input that nothing set as its first member, and keeps set and catalog values", () => {
    const enums = { "enum-team": { name: "Team", members: [{ name: "Red", value: 0 }, { name: "Blue", value: 1 }] } };
    const graph: SerializedGraph = {
      nodes: [
        { id: "unset", type: "enum.equals", position: { x: 0, y: 0 }, data: { enumGuid: "enum-team", "default:b": "Blue" } },
        { id: "empty", type: "enum.equals", position: { x: 0, y: 80 }, data: { enumGuid: "enum-team", "default:a": "" } },
        { id: "load", type: "assets.requestLoad", position: { x: 0, y: 160 }, data: {} },
      ],
      edges: [],
    };
    const logic = materializeLogicGraph(graph, "enum-graph", "event", { enums });
    const properties = (id: string) => logic.nodes.find((node) => node.id === id)!.properties;
    expect(properties("unset")["default:a"]).toBe("Red");
    expect(properties("unset")["default:b"]).toBe("Blue");
    expect(properties("empty")["default:a"]).toBe("Red");
    // Request Load (Async)'s Priority keeps its own default (Normal).
    expect(properties("load")["default:priority"]).toBeUndefined();
  });

  describe("Get Assets by Class", () => {
    const classes = (hydrated: SerializedGraph, nodeId: string) =>
      (hydrated.nodes.find((node) => node.id === nodeId)?.data.__pins as Array<{ id: string; type: unknown }>)
        .find((pin) => pin.id === "classes")?.type;
    const byClass = (data: Record<string, unknown>) => ({
      id: "assets",
      type: "assetRegistry.getAssetsByClass",
      position: { x: 200, y: 0 },
      data,
    });

    it("retypes Classes when the picked Class changes, even from stale saved pins", () => {
      const stale = [{ id: "classes", name: "Classes", kind: "data", direction: "out", type: { kind: "array", element: { kind: "classRef", classId: "Object" } } }];
      const graph: SerializedGraph = { nodes: [byClass({ "default:class": "Weapon", __pins: stale })], edges: [] };
      expect(classes(hydrateSerializedGraphForEditor(graph, registry), "assets")).toEqual({
        kind: "array",
        element: { kind: "classRef", classId: "Weapon" },
      });
    });

    it("types Classes from the Class wired into it, as Cast does", () => {
      const graph: SerializedGraph = {
        nodes: [
          { id: "kind", type: "variables.get", position: { x: 0, y: 0 }, data: { variableName: "Kind", typeId: "class", typeClassId: "Actor", implicitSelf: true } },
          byClass({ "default:class": "Weapon" }),
        ],
        edges: [{ id: "e1", source: "kind", target: "assets", sourceHandle: "value", targetHandle: "class" }],
      };
      expect(classes(hydrateSerializedGraphForEditor(graph, registry), "assets")).toEqual({
        kind: "array",
        element: { kind: "classRef", classId: "Actor" },
      });
    });
  });

  it("types Create Object's Object from the picked Class, or from the Class wired into it", () => {
    const objectPin = (hydrated: SerializedGraph) =>
      (hydrated.nodes.find((node) => node.id === "make")?.data.__pins as Array<{ id: string; type: unknown }>)
        .find((pin) => pin.id === "object")?.type;
    const make = { id: "make", type: "object.create", position: { x: 200, y: 0 }, data: { "default:class": "Counter" } };
    expect(objectPin(hydrateSerializedGraphForEditor({ nodes: [make], edges: [] }, registry))).toEqual({ kind: "objectRef", classId: "Counter" });
    const wired: SerializedGraph = {
      nodes: [
        { id: "kind", type: "variables.get", position: { x: 0, y: 0 }, data: { variableName: "Kind", typeId: "class", typeClassId: "Quest", implicitSelf: true } },
        make,
      ],
      edges: [{ id: "e1", source: "kind", target: "make", sourceHandle: "value", targetHandle: "class" }],
    };
    expect(objectPin(hydrateSerializedGraphForEditor(wired, registry))).toEqual({ kind: "objectRef", classId: "Quest" });
  });

  it("preserves existing __pins", () => {
    const customPins = [
      {
        id: "execOut",
        name: "then",
        kind: "exec" as const,
        direction: "out" as const,
        type: { kind: "exec" },
      },
    ];
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "n1",
          type: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          data: { __pins: customPins },
        },
      ],
      edges: [],
    };

    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    expect(hydrated.nodes[0]?.data.__pins).toEqual(customPins);
  });

  it("regenerates Call Custom Event pins so same-class Calls read Self on Target", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "call",
          type: "flow.event.call",
          position: { x: 0, y: 0 },
          data: {
            name: "On Hit",
            classId: "Hero",
            implicitSelf: true,
            __pins: [
              {
                id: "target",
                name: "target",
                kind: "data",
                direction: "in",
                type: { kind: "objectRef", classId: "Hero" },
              },
            ],
          },
        },
      ],
      edges: [],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    const pins = hydrated.nodes[0]?.data.__pins as Array<{ id: string }>;
    expect(pins?.find((pin) => pin.id === "target")).toMatchObject({ optional: true, selfWhenUnwired: true });
  });

  it("regenerates Change Scene string pins into a Scene assetRef", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "change",
          type: "scene.change",
          position: { x: 0, y: 0 },
          data: {
            scene: "Level 2",
            __pins: [
              {
                id: "execIn",
                name: "exec",
                kind: "exec" as const,
                direction: "in" as const,
                type: { kind: "exec" },
              },
              {
                id: "execOut",
                name: "then",
                kind: "exec" as const,
                direction: "out" as const,
                type: { kind: "exec" },
              },
              {
                id: "scene",
                name: "scene",
                kind: "data" as const,
                direction: "in" as const,
                type: { kind: "string" },
              },
            ],
          },
        },
      ],
      edges: [],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    const pins = hydrated.nodes[0]?.data.__pins as Array<{
      id: string;
      type: { kind: string; assetType?: string };
    }>;
    expect(pins?.find((pin) => pin.id === "scene")?.type).toEqual({
      kind: "assetRef",
      assetType: "Scene",
    });
    expect(hydrated.nodes[0]?.data.scene).toBe("Level 2");
  });

  it("injects node visual metadata from the registry", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "begin",
          type: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          data: {},
        },
      ],
      edges: [],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    expect(hydrated.nodes[0]?.data.__category).toBe("flow");
    expect(hydrated.nodes[0]?.data.__pure).toBe(true);
    expect(hydrated.nodes[0]?.data.__latent).toBe(false);
    expect(hydrated.nodes[0]?.data.__nodeType).toBe("flow.event.beginPlay");
  });

  it("keeps an authored custom event title instead of the registry default", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "hit",
          type: "flow.event.custom",
          position: { x: 0, y: 0 },
          data: { title: "Event On Hit", name: "On Hit" },
        },
      ],
      edges: [],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    expect(hydrated.nodes[0]?.data.title).toBe("Event On Hit");
  });

  it("stamps __editorOnly from the registry on saved editor lifecycle nodes", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "startup",
          type: "flow.event.editorStartup",
          position: { x: 0, y: 0 },
          data: {},
        },
        {
          id: "begin",
          type: "flow.event.beginPlay",
          position: { x: 0, y: 80 },
          data: {},
        },
      ],
      edges: [],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    expect(hydrated.nodes[0]?.data.__editorOnly).toBe(true);
    expect(hydrated.nodes[1]?.data.__editorOnly).toBeUndefined();
  });

  it("drops Get Variable wires whose types no longer assign after a container change", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "get",
          type: "variables.get",
          position: { x: 0, y: 0 },
          data: {
            variableName: "Health",
            typeId: "float",
            container: "array",
            implicitSelf: true,
          },
        },
        {
          id: "add",
          type: "math.add",
          position: { x: 200, y: 0 },
          data: {},
        },
      ],
      edges: [
        {
          id: "e1",
          source: "get",
          target: "add",
          sourceHandle: "value",
          targetHandle: "a",
        },
      ],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    const pins = hydrated.nodes[0]?.data.__pins as Array<{
      id: string;
      type: { kind: string };
    }>;
    expect(pins.find((pin) => pin.id === "value")?.type.kind).toBe("array");
    expect(hydrated.edges).toEqual([]);
  });
});

describe("createDefaultLogicGraphSerialized", () => {
  it("seeds Begin Play and Tick with pins", () => {
    const graph = createDefaultLogicGraphSerialized(registry);
    const types = graph.nodes.map((n) => n.type);
    expect(types).toContain("flow.event.beginPlay");
    expect(types).toContain("flow.event.tick");
    expect(types).not.toContain("flow.event.destroyed");
    expect(types).not.toContain("flow.event.hit");
    expect(types).not.toContain("flow.event.beginOverlap");
    expect(types).not.toContain("flow.event.endOverlap");
    expect(graph.nodes.map((node) => node.id)).toEqual([
      "event-begin-play",
      "event-tick",
    ]);
    for (const node of graph.nodes) {
      expect(Array.isArray(node.data.__pins)).toBe(true);
      expect((node.data.__pins as unknown[]).length).toBeGreaterThan(0);
    }
  });

  it("seeds a fresh Actor Class's events auto-disabled, with no Call Parent and no wires", () => {
    const graph = createDefaultLogicGraphSerialized(registry, { parentClass: "Actor" });
    expect(graph.nodes.map((node) => [node.type, node.data.autoDisabled])).toEqual([
      ["flow.event.beginPlay", true],
      ["flow.event.tick", true],
    ]);
    expect(graph.edges).toEqual([]);
    // A new project's main Class has no parent set.
    expect(createDefaultLogicGraphSerialized(registry).nodes.map((node) => node.data.autoDisabled)).toEqual([true, true]);
  });

  it("seeds Call Parent wires when the parent is a project Class", () => {
    const graph = createDefaultLogicGraphSerialized(registry, {
      parentClass: "HeroBase",
      parentOf: (id) => (id === "HeroBase" ? "Actor" : engineParentOf(id) ?? null),
    });
    expect(graph.nodes.map((node) => node.type)).toEqual([
      "flow.event.beginPlay",
      "flow.event.callParent",
      "flow.event.tick",
      "flow.event.callParent",
    ]);
    expect(graph.nodes.map((node) => node.id)).toEqual([
      "event-begin-play",
      "call-parent-flow-event-beginPlay",
      "event-tick",
      "call-parent-flow-event-tick",
    ]);
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: "event-begin-play",
          target: "call-parent-flow-event-beginPlay",
          sourceHandle: "execOut",
          targetHandle: "execIn",
        }),
        expect.objectContaining({
          source: "event-tick",
          target: "call-parent-flow-event-tick",
          sourceHandle: "execOut",
          targetHandle: "execIn",
        }),
        expect.objectContaining({
          source: "event-tick",
          target: "call-parent-flow-event-tick",
          sourceHandle: "deltaSeconds",
          targetHandle: "deltaSeconds",
        }),
      ]),
    );
    expect(
      graph.nodes.find((node) => node.id === "call-parent-flow-event-beginPlay")
        ?.data,
    ).toMatchObject({
      title: "Call Begin Play Parent",
      eventType: "flow.event.beginPlay",
    });
    // A wired event runs: only an event left without a wire is auto-disabled.
    expect(graph.nodes.some((node) => "autoDisabled" in node.data)).toBe(false);
  });

  it("lays each event row out clear of its Call Parent and of the next row", () => {
    const graph = createDefaultLogicGraphSerialized(registry, {
      parentClass: "HeroBase",
      parentOf: (id) => (id === "HeroBase" ? "Actor" : engineParentOf(id) ?? null),
    });
    const at = (id: string) => graph.nodes.find((node) => node.id === id)?.position;
    // Event nodes are at least 320 wide, so Call Parent sits 320 + an 80 gap to the right.
    // Begin Play is one pin row (96 tall); Tick starts 40 below it.
    expect(at("event-begin-play")).toEqual({ x: 80, y: 80 });
    expect(at("call-parent-flow-event-beginPlay")).toEqual({ x: 480, y: 80 });
    expect(at("event-tick")).toEqual({ x: 80, y: 216 });
    expect(at("call-parent-flow-event-tick")).toEqual({ x: 480, y: 216 });
  });

  it("seeds inherited custom events with Call Parent", () => {
    const graph = createDefaultLogicGraphSerialized(registry, {
      parentClass: "HeroBase",
      parentOf: (id) => (id === "HeroBase" ? "Actor" : null),
      parentGraphs: {
        HeroBase: {
          nodes: [],
          edges: [],
          members: [
            {
              id: "evt-1",
              kind: "event",
              name: "On Hit",
              pins: [{ name: "amount", typeId: "float", direction: "out" }],
            },
          ],
        },
      },
    });
    expect(graph.nodes.some((node) => node.type === "flow.event.custom")).toBe(
      true,
    );
    expect(
      graph.nodes.some(
        (node) =>
          node.type === "flow.event.callParent" &&
          node.data.eventName === "On Hit",
      ),
    ).toBe(true);
  });

  it("seeds each inherited custom event whose name shares a node id slug", () => {
    const graph = createDefaultLogicGraphSerialized(registry, {
      parentClass: "HeroBase",
      parentOf: (id) => (id === "HeroBase" ? "Actor" : null),
      parentGraphs: {
        HeroBase: {
          nodes: [],
          edges: [],
          members: [
            { id: "evt-1", kind: "event", name: "Ping", pins: [] },
            { id: "evt-2", kind: "event", name: "PiNG", pins: [] },
          ],
        },
      },
    });
    const custom = graph.nodes.filter((node) => node.type === "flow.event.custom");
    expect(custom.map((node) => node.data.name)).toEqual(["Ping", "PiNG"]);
    expect(new Set(custom.map((node) => node.id)).size).toBe(2);
  });

  it("seeds On Evaluate for a BTDecorator class", () => {
    const graph = createDefaultLogicGraphSerialized(registry, {
      parentClass: "BTDecorator",
    });
    expect(graph.nodes.map((node) => node.type)).toEqual(["bt.event.evaluate"]);
    expect(graph.nodes.some((node) => node.type === "flow.event.beginPlay")).toBe(
      false,
    );
  });

  it("seeds Activate, Tick, and Abort for a BTTask class", () => {
    const graph = createDefaultLogicGraphSerialized(registry, {
      parentClass: "BTTask",
    });
    expect(graph.nodes.filter((node) => node.type.startsWith("bt.event.")).map((node) => node.type)).toEqual([
      "bt.event.activate",
      "bt.event.tick",
      "bt.event.abort",
    ]);
    // An engine base has no script for Call Parent to run.
    expect(
      graph.nodes.filter((node) => node.type === "flow.event.callParent"),
    ).toHaveLength(0);
  });

  it("seeds editor lifecycle events for an EditorUtilityObject class", () => {
    const graph = createDefaultLogicGraphSerialized(registry, {
      parentClass: "EditorUtilityObject",
    });
    expect(
      graph.nodes
        .filter((node) => node.type.startsWith("flow.event.") && node.type !== "flow.event.callParent")
        .map((node) => node.type),
    ).toEqual([
      "flow.event.editorBeginPlay",
      "flow.event.editorStartup",
      "flow.event.sceneOpen",
      "flow.event.sceneSaved",
      "flow.event.editorShutdown",
    ]);
    expect(graph.nodes.some((node) => node.type === "flow.event.beginPlay")).toBe(
      false,
    );
  });

  it("seeds no event nodes for a FunctionLibrary class", () => {
    const graph = createDefaultLogicGraphSerialized(registry, {
      parentClass: "FunctionLibrary",
    });
    expect(graph.nodes).toEqual([]);
  });

  it("seeds no event nodes for an Object class", () => {
    const graph = createDefaultLogicGraphSerialized(registry, {
      parentClass: "Object",
    });
    expect(graph.nodes).toEqual([]);
  });

  it("seeds On Init and Tick for a GameInstance class", () => {
    const graph = createDefaultLogicGraphSerialized(registry, {
      parentClass: "GameInstance",
    });
    expect(
      graph.nodes
        .filter((node) => node.type !== "flow.event.callParent")
        .map((node) => node.type),
    ).toEqual(["flow.event.init", "flow.event.tick"]);
    expect(graph.nodes.some((node) => node.type === "flow.event.beginPlay")).toBe(
      false,
    );
    expect(graph.nodes.some((node) => node.type === "flow.event.sceneExit")).toBe(
      false,
    );
  });

  it("does not seed leftover EditorUtilityInterface as a logic host", () => {
    const graph = createDefaultLogicGraphSerialized(registry, {
      parentClass: "Object",
      assetType: "EditorUtilityInterface",
    });
    expect(graph.nodes).toEqual([]);
  });
});

describe("validateSerializedGraph", () => {
  it("warns when ExecuteConsoleCommand literals name a debug-tier command", () => {
    const diags = validateSerializedGraph(
      {
        id: "event-graph",
        kind: "event",
        nodes: [
          {
            id: "cmd",
            typeId: "debug.executeConsoleCommand",
            position: { x: 0, y: 0 },
            pins: [],
            properties: { "default:command": "showfps" },
          },
        ],
        edges: [],
      },
      { assetGuid: "g1", graphId: "event-graph" },
    );
    expect(diags.some((d) => d.code === "console.debug_tier")).toBe(true);
  });

  it("errors when On Command Run uses a reserved engine name", () => {
    const diags = validateSerializedGraph(
      {
        id: "event-graph",
        kind: "event",
        nodes: [
          {
            id: "run",
            typeId: "flow.event.commandRun",
            position: { x: 0, y: 0 },
            pins: [],
            properties: { commandName: "pause" },
          },
        ],
        edges: [],
      },
      { assetGuid: "g1", graphId: "event-graph" },
    );
    expect(
      diags.some(
        (d) =>
          d.code === "console.reserved_name" &&
          d.severity === "error" &&
          d.nodeId === "run",
      ),
    ).toBe(true);
  });

  it("reports an Array node saved in its old pure form, with no Target Array, by name until Refresh Node rebuilds it", () => {
    const items = { variableName: "Items", typeId: "int", container: "array", implicitSelf: true };
    const old = [
      { id: "array", name: "Array", kind: "data", direction: "in", type: arrayOf({ kind: "int" }) },
      { id: "item", name: "Item", kind: "data", direction: "in", type: { kind: "int" } },
      { id: "out", name: "Out", kind: "data", direction: "out", type: arrayOf({ kind: "int" }) },
    ];
    const diags = validateSerializedGraph(
      {
        nodes: [
          { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: { __pins: registry.get("flow.event.beginPlay")!.pins({}) } },
          { id: "get", type: "variables.get", position: { x: 0, y: 80 }, data: { ...items, __pins: registry.get("variables.get")!.pins(items) } },
          { id: "append", type: "array.append", position: { x: 200, y: 80 }, data: { "default:item": 3, __pins: old } },
          { id: "set", type: "variables.set", position: { x: 400, y: 0 }, data: { ...items, __pins: registry.get("variables.set")!.pins(items) } },
        ],
        edges: [
          { id: "exec", source: "begin", target: "set", sourceHandle: "execOut", targetHandle: "execIn" },
          { id: "read", source: "get", target: "append", sourceHandle: "value", targetHandle: "array" },
          { id: "write", source: "append", target: "set", sourceHandle: "out", targetHandle: "value" },
        ],
      } as unknown as SerializedGraph,
      { assetGuid: "g1", graphId: "event-graph" },
    );
    expect(diags.filter((d) => d.code === "node.outdated_pins").map((d) => [d.severity, d.nodeId, d.message])).toEqual([[
      "error", "append",
      "Append Array Item has changed since this graph was saved and has no \"Target Array\" input. Right-click it, choose Refresh Node, then connect \"Target Array\" to the variable to change.",
    ]]);
  });

  it("reports a local variable's node in the Event Graph or another function, not in its own", () => {
    const local = { id: "temp", kind: "variable" as const, name: "Temp", typeId: "float", functionId: "fn-a" };
    /** An entry node running a Set of the local variable: only nodes that run are checked. */
    const setAfter = (entry: string, execOut: string, id: string) => {
      const data = { variableId: "temp", variableName: "Temp", typeId: "float", scope: "local", functionId: "fn-a", classId: "Hero", implicitSelf: true };
      return {
        nodes: [
          { id: `${id}-entry`, type: entry, position: { x: 0, y: 0 }, data: { __pins: registry.get(entry)!.pins({}) } },
          { id, type: "variables.set", position: { x: 200, y: 0 }, data: { ...data, __pins: registry.get("variables.set")!.pins(data) } },
        ],
        edges: [{ id: `${id}-exec`, source: `${id}-entry`, target: id, sourceHandle: execOut, targetHandle: "execIn" }],
      };
    };
    const diags = validateSerializedGraph(
      {
        ...setAfter("flow.event.beginPlay", "execOut", "in-events"),
        functionGraphs: { "fn-a": setAfter("flow.function.input", "exec", "in-own"), "fn-b": setAfter("flow.function.input", "exec", "in-other") },
        members: [{ id: "fn-a", kind: "function", name: "Aim" }, { id: "fn-b", kind: "function", name: "Fire" }, local],
      } as unknown as SerializedGraph,
      { assetGuid: "hero", graphId: "hero", classId: "Hero", members: [{ ...local, classId: "Hero" }] },
    );
    expect(diags.filter((d) => d.code === "member.missing_variable").map((d) => [d.graphId, d.nodeId, d.message])).toEqual([
      ["hero", "in-events", 'Local variable "Temp" belongs to another function. Choose a variable of this function, or delete the node.'],
      ["fn-b", "in-other", 'Local variable "Temp" belongs to another function. Choose a variable of this function, or delete the node.'],
    ]);
  });

  it("names a Scene's Class by the Scene's name, not its class id, in a missing member message", () => {
    const speed = { variableId: "gone", variableName: "Speed", classId: "Scene:level", typeId: "float" };
    const diags = validateSerializedGraph(
      {
        nodes: [
          { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: { __pins: registry.get("flow.event.beginPlay")!.pins({}) } },
          { id: "set", type: "variables.set", position: { x: 200, y: 0 }, data: { ...speed, __pins: registry.get("variables.set")!.pins(speed) } },
        ],
        edges: [{ id: "exec", source: "begin", target: "set", sourceHandle: "execOut", targetHandle: "execIn" }],
      } as unknown as SerializedGraph,
      {
        assetGuid: "level", graphId: "level", classId: "Scene:level",
        members: [{ id: "health", name: "Health", kind: "variable", classId: "Scene:level", typeId: "float" }],
        classNames: { "Scene:level": "Level 1" },
      },
    );
    expect(diags.filter((d) => d.code === "member.missing_variable").map((d) => d.message)).toEqual([
      "Level 1 no longer has the variable Speed. Choose another variable or delete the node",
    ]);
  });

  it.each(["physics.lineTrace", "input.projectCursorToScene", "input.projectTouchToScene"])("keeps Draw Debug on for a %s node saved with it on by default, and off for a new one", (type) => {
    const pins = registry.get(type)!.pins({});
    const savedOn = pins.map((pin) => pin.id === "drawDebug" ? { ...pin, defaultValue: true } : pin);
    const graph = (__pins: typeof pins) => ({
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "trace", type, position: { x: 200, y: 0 }, data: { __pins } },
      ],
      edges: [{ id: "exec", source: "begin", target: "trace", sourceHandle: "execOut", targetHandle: "execIn" }],
    } as unknown as SerializedGraph);
    const compiled = (__pins: typeof pins) => compileGraph(materializeLogicGraph(graph(__pins), "g"), { assetGuid: "a", registry }).source;
    const shown = (__pins: typeof pins) => (hydrateSerializedGraphForEditor(graph(__pins)).nodes[1]!.data.__pins as typeof pins).find((pin) => pin.id === "drawDebug")!.defaultValue;
    expect(compiled(savedOn)).toContain("drawDebug: true");
    expect(compiled(pins)).toContain("drawDebug: false");
    expect([shown(savedOn), shown(pins)]).toEqual([true, false]);
  });

  it("does not report a pure cycle when Line Trace location feeds back through Add", () => {
    const beginPins = registry.get("flow.event.beginPlay")!.pins({});
    const tracePins = registry.get("physics.lineTrace")!.pins({});
    const addTypes = { aType: "vec3", bType: "vec3" };
    const addPins = registry.get("math.add")!.pins(addTypes);
    const diags = validateSerializedGraph(
      {
        nodes: [
          {
            id: "begin",
            type: "flow.event.beginPlay",
            position: { x: 0, y: 0 },
            data: { __pins: beginPins },
          },
          {
            id: "trace",
            type: "physics.lineTrace",
            position: { x: 200, y: 0 },
            data: { __pins: tracePins },
          },
          {
            id: "add",
            type: "math.add",
            position: { x: 200, y: 80 },
            data: { ...addTypes, __pins: addPins },
          },
        ],
        edges: [
          {
            id: "exec",
            source: "begin",
            target: "trace",
            sourceHandle: "execOut",
            targetHandle: "execIn",
          },
          {
            id: "hitToAdd",
            source: "trace",
            target: "add",
            sourceHandle: "location",
            targetHandle: "a",
          },
          {
            id: "addToEnd",
            source: "add",
            target: "trace",
            sourceHandle: "out",
            targetHandle: "end",
          },
        ],
      },
      { assetGuid: "g1", graphId: "event-graph" },
    );
    expect(diags.some((d) => d.code === "pure.cycle")).toBe(false);
  });

  it("accepts the getter a Convert to Vector3 connection inserts between an Actor and a Vector3 input", () => {
    const node = (id: string, type: string, x: number) => ({
      id,
      type,
      position: { x, y: 0 },
      data: { __pins: registry.get(type)!.pins({}) },
    });
    const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) => ({
      id: `${source}:${sourceHandle}:${target}:${targetHandle}`,
      source,
      sourceHandle,
      target,
      targetHandle,
    });
    const diags = validateSerializedGraph(
      {
        nodes: [
          node("begin", "flow.event.beginPlay", 0),
          node("self", "actor.getSelf", 0),
          node("location", "transform.getLocation", 200),
          node("move", "transform.setLocation", 400),
        ],
        edges: [
          wire("begin", "execOut", "move", "execIn"),
          wire("self", "out", "location", "target"),
          wire("location", "out", "move", "location"),
        ],
      },
      { assetGuid: "g1", graphId: "event-graph", classId: "Hero", parentOf: (id) => (id === "Hero" ? "Actor" : engineParentOf(id)) },
    );
    expect(diags).toEqual([]);
  });

  it("flags a stale Call Function when the class symbol table is supplied", () => {
    const diags = validateSerializedGraph(
      {
        nodes: [
          {
            id: "begin",
            type: "flow.event.beginPlay",
            position: { x: 0, y: 0 },
            data: {},
          },
          {
            id: "call",
            type: "functions.call",
            position: { x: 200, y: 0 },
            data: { functionName: "Jump", classId: "Hero", implicitSelf: true },
          },
        ],
        edges: [
          {
            id: "e1",
            source: "begin",
            target: "call",
            sourceHandle: "execOut",
            targetHandle: "execIn",
          },
        ],
      },
      {
        assetGuid: "g1",
        graphId: "event-graph",
        classId: "Hero",
        members: [
          { id: "fn-1", name: "Dash", kind: "function", classId: "Hero" },
        ],
      },
    );
    expect(diags.some((d) => d.code === "member.missing_function")).toBe(true);
  });
});

describe("classHierarchyFromParentOf", () => {
  it("treats Hero as a subclass of Actor and Object", () => {
    const hierarchy = classHierarchyFromParentOf((id) =>
      id === "Hero" ? "Actor" : id === "Actor" ? "Object" : null,
    );
    expect(hierarchy.isSubclassOf("Hero", "Object")).toBe(true);
    expect(hierarchy.isSubclassOf("Object", "Hero")).toBe(false);
  });
});

describe("scriptPinCompatibility", () => {
  it("accepts only matching writable variables for Tween reference targets", () => {
    const rule = scriptPinCompatibility();
    const target = { id: "target", name: "Target", kind: "data" as const, direction: "in" as const,
      type: { kind: "float" }, reference: "required" as const };
    const output = { ...target, id: "value", direction: "out" as const, reference: "writable" as const };
    expect(rule(output, target)).toBe(true);
    expect(rule({ ...output, reference: undefined }, target)).toBe(false);
    expect(rule({ ...output, type: { kind: "int" } }, target)).toBe(false);
    expect(rule({ ...output, reference: undefined }, { ...target, reference: undefined })).toBe(true);
    // Set By-Ref Var's wildcard Target takes a writable variable of any type, still never a value.
    const wildcard = { ...target, type: { kind: "resolvingWildcard" } };
    expect(rule({ ...output, type: { kind: "int" } }, wildcard)).toBe(true);
    expect(rule({ ...output, type: { kind: "int" }, reference: undefined }, wildcard)).toBe(false);
    // An Array node's Target Array (an Array of a wildcard) takes a writable Array variable of any items, never another shape.
    const targetArray = { ...target, type: { kind: "array", element: { kind: "resolvingWildcard" } } };
    const structs = { kind: "array", element: { kind: "structRef", guid: "stats" } };
    expect(rule({ ...output, type: structs }, targetArray)).toBe(true);
    expect(rule({ ...output, type: structs, reference: undefined }, targetArray)).toBe(false);
    expect(rule({ ...output, type: { kind: "int" } }, targetArray)).toBe(false);
    const targetMap = { ...target, type: { kind: "map", key: { kind: "resolvingWildcard", group: "K" }, value: { kind: "resolvingWildcard", group: "V" } } };
    expect(rule({ ...output, type: { kind: "map", key: { kind: "string" }, value: structs.element } }, targetMap)).toBe(true);
    expect(rule({ ...output, type: structs }, targetMap)).toBe(false);
  });
  it("restores read-only native access when loading a getter saved before reference metadata", () => {
    const graph: SerializedGraph = { nodes: [{ id: "progress", type: "variables.get", position: { x: 0, y: 0 },
      data: { variableName: "Appear Progress", propertyKey: "appearProgress", classId: "2DRichTextComponent", typeId: "float" } }], edges: [] };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    const output = (hydrated.nodes[0]!.data.__pins as SerializedPin[]).find((entry) => entry.id === "value")!;
    const target = registry.get("tween.float")!.pins({}).find((entry) => entry.id === "target")!;
    expect(scriptPinCompatibility()(output, target)).toBe(false);
  });
  it.each([
    { sourceClass: "Hero", targetClass: "Actor", retained: true },
    { sourceClass: "MaterialObject", targetClass: "Actor", retained: false },
    { sourceClass: "Actor", targetClass: "Hero", retained: false },
  ])("retains only assignable Class variable connections from $sourceClass to $targetClass during hydration", ({ sourceClass, targetClass, retained }) => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "class-variable",
          type: "variables.get",
          position: { x: 0, y: 0 },
          data: { variableName: "SpawnClass", typeId: "class", typeClassId: sourceClass, implicitSelf: true },
        },
        {
          id: "target",
          type: targetClass === "Actor" ? "actor.spawn" : "variables.set",
          position: { x: 300, y: 0 },
          data: targetClass === "Actor" ? {} : { variableName: "HeroClass", typeId: "class", typeClassId: targetClass, implicitSelf: true },
        },
      ],
      edges: [{
        id: "class-wire",
        source: "class-variable",
        sourceHandle: "value",
        target: "target",
        targetHandle: targetClass === "Actor" ? "classId" : "value",
      }],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry, {
      parentOf: (id) => id === "Hero" ? "BaseHero" : id === "BaseHero" ? "Actor" : null,
    });
    expect(hydrated.edges.map((edge) => edge.id)).toEqual(retained ? ["class-wire"] : []);
  });

  it("allows Actor or component refs into Is Valid Object without a class hierarchy", () => {
    const rule = scriptPinCompatibility();
    const isValidTarget = {
      id: "target",
      name: "Object",
      kind: "data" as const,
      direction: "in" as const,
      type: objectRef("Object"),
    };
    const pin = (
      kind: "objectRef",
      classId: string,
    ): {
      id: string;
      name: string;
      kind: "data";
      direction: "out";
      type: { kind: typeof kind; classId: string };
    } => ({
      id: "p",
      name: "p",
      kind: "data",
      direction: "out",
      type: { kind, classId },
    });
    expect(rule(pin("objectRef", "Actor"), isValidTarget)).toBe(true);
    expect(rule(pin("objectRef", "MeshComponent"), isValidTarget)).toBe(true);
  });

  it("follows the class hierarchy between object references", () => {
    const rule = scriptPinCompatibility(
      classHierarchyFromParentOf((id) =>
        id === "Hero" ? "Actor" : id === "Actor" ? "Object" : null,
      ),
    );
    const pin = (
      kind: string,
      classId: string,
    ): { id: string; name: string; kind: "data"; direction: "out"; type: { kind: string; classId: string } } => ({
      id: "p",
      name: "p",
      kind: "data",
      direction: "out",
      type: { kind, classId },
    });
    expect(rule(pin("objectRef", "Hero"), pin("objectRef", "Object"))).toBe(true);
    expect(rule(pin("objectRef", "Hero"), pin("objectRef", "Actor"))).toBe(true);
    expect(rule(pin("objectRef", "Object"), pin("objectRef", "Actor"))).toBe(false);
  });
});

describe("engine overridable functions", () => {
  const parentOf = (id: string) => id === "Wave" ? "RichText2DLetterEffect" : id === "ItemTag" ? "RichText2DDecorator" : engineParentOf(id) ?? null;
  const otherClassGraphs = withEngineClassGraphs({});

  it("offers Get Keys and Get Tag Value only to Letter Effect Classes", () => {
    const ids = (parentClass: string, classId: string) =>
      scriptPaletteNodes(registry, { parentClass, classId, parentOf, otherClassGraphs }).map((node) => node.id);
    expect(ids("RichText2DLetterEffect", "Wave")).toEqual(expect.arrayContaining([
      "functions.call:RichText2DLetterEffect:Get Keys", "richText.getTagValue",
    ]));
    for (const [parentClass, classId] of [["Actor", "Hero"], ["RichText2DAppearMode", "Rise"], ["Object", "Thing"]] as const) {
      const offered = ids(parentClass, classId);
      expect(offered, parentClass).not.toContain("functions.call:RichText2DLetterEffect:Get Keys");
      expect(offered, parentClass).not.toContain("richText.getTagValue");
    }
  });

  it("offers Get Tag, Decorate and Get Tag Value to Rich Text Decorator Classes, and not their functions elsewhere", () => {
    const ids = (parentClass: string, classId: string) =>
      scriptPaletteNodes(registry, { parentClass, classId, parentOf, otherClassGraphs }).map((node) => node.id);
    const decorator = ids("RichText2DDecorator", "ItemTag");
    expect(decorator).toEqual(expect.arrayContaining([
      "functions.call:RichText2DDecorator:Get Tag", "functions.call:RichText2DDecorator:Decorate", "richText.getTagValue",
    ]));
    expect(decorator).not.toContain("functions.call:RichText2DLetterEffect:Get Keys");
    for (const [parentClass, classId] of [["Actor", "Hero"], ["RichText2DLetterEffect", "Wave"], ["Object", "Thing"]] as const) {
      const offered = ids(parentClass, classId);
      expect(offered, parentClass).not.toContain("functions.call:RichText2DDecorator:Get Tag");
      expect(offered, parentClass).not.toContain("functions.call:RichText2DDecorator:Decorate");
    }
  });

  it("gives a Get Keys override the engine's signature, whatever pins it was saved with", () => {
    const override = (pins: NonNullable<SerializedGraph["members"]>[number]["pins"]): Pick<SerializedGraph, "members"> => ({ members: [{
      id: "get-keys", kind: "function", name: "Get Keys", pins,
      overrides: { classId: "RichText2DLetterEffect", memberId: "engine:RichText2DLetterEffect:function:Get Keys" },
    }] });
    const diagnostics = (graph: Pick<SerializedGraph, "members">) => validateSerializedGraph({ nodes: [], edges: [], ...graph }, {
      assetGuid: "wave", graphId: "wave", classId: "Wave", parentOf,
      members: classMemberSymbolsFromGraphs({ Wave: { nodes: [], edges: [], ...graph } }, { parentOf }),
      parentFunctionSignatures: collectParentFunctionSignatures({ classId: "Wave", parentOf, parentGraphs: otherClassGraphs }),
    }).filter((diagnostic) => diagnostic.code === "member.override_signature");
    const exec = [{ name: "exec", typeId: "exec", direction: "in" as const }, { name: "then", typeId: "exec", direction: "out" as const }];
    expect(diagnostics(override([...exec, { name: "Keys", typeId: "string", direction: "out", container: "array" }]))).toEqual([]);
    // A stale snapshot (Keys saved as a single String) is replaced by the engine's Array of String.
    expect(diagnostics(override([...exec, { name: "Keys", typeId: "string", direction: "out" }]))).toEqual([]);
  });
});

describe("scriptPaletteNodes", () => {
  it("keeps operator and formula aliases on typed arithmetic palette choices", () => {
    const nodes = scriptPaletteNodes(registry);
    for (const [id, alias] of [
      ["math.add", "+"], ["math.add", "add vector3"], ["math.sub", "subtract int"],
      ["math.mul", "×"], ["math.mul", "scale vector3"], ["math.div", "÷"], ["math.mod", "%"],
      ["math.negate", "negate vector3"], ["math.lessEqual", "≤"],
      ["math.notEquals", "!="], ["boolean.and", "&&"],
      ["math.power", "**"], ["math.sqrt", "sqrt(x)"],
      ["vector.dot3", "dot(a,b)"], ["color.multiply", "*"], ["quat.multiply", "*"],
      ["vector.dot2", "·"], ["vector.dot3", "·"], ["vector.dot4", "·"], ["vector.cross3", "×"],
      ["select.bool", "?:"], ["select.float", "?:"], ["select.vec3", "condition ? a : b"],
    ]) {
      expect(nodes.find((node) => node.id === id)?.searchAliases, id).toContain(alias);
    }
  });

  it("embeds registry pins so Add Node is not an empty box", () => {
    const nodes = scriptPaletteNodes(registry);
    const begin = nodes.find((node) => node.id === "flow.event.beginPlay");
    expect(begin?.title).toBeTruthy();
    expect(begin?.pins?.some((pin) => pin.id === "execOut")).toBe(true);
    expect(nodes.some((node) => node.id === "flow.function.input")).toBe(false);
    expect(nodes.some((node) => node.id === "flow.function.output")).toBe(false);
    expect(nodes.some((node) => node.id === "flow.event.call")).toBe(false);
    expect(nodes.some((node) => node.id === "functions.call")).toBe(false);
    expect(nodes.some((node) => node.id === "interface.call")).toBe(false);
    expect(nodes.some((node) => node.title === "Call Interface")).toBe(false);
    expect(nodes.some((node) => node.id === "variables.get")).toBe(false);
    expect(nodes.some((node) => node.id === "variables.set")).toBe(false);
    expect(nodes.some((node) => node.id === "variables.getValidated")).toBe(
      false,
    );
    expect(nodes.some((node) => node.id === "navigation.moveTo")).toBe(true);
    // Print and Draw Debug nodes are Development Only by their type's default, so a new one stores no state.
    const print = nodes.find((node) => node.id === "debug.print");
    expect(print?.defaultData ?? {}).not.toHaveProperty("enabledState");
    const printString = nodes.find((node) => node.id === "debug.printString");
    expect(printString?.title).toBe("Print String");
    expect(printString?.defaultData ?? {}).not.toHaveProperty("enabledState");
    const drawLine = nodes.find((node) => node.id === "debug.drawLine");
    expect(drawLine?.title).toBe("Draw Debug Line");
    expect(drawLine?.defaultData ?? {}).not.toHaveProperty("enabledState");
  });

  it("keeps Is Valid on Object and Actor palettes", () => {
    for (const parentClass of ["Object", "Actor"] as const) {
      expect(
        scriptPaletteNodes(registry, { parentClass }).some(
          (node) => node.id === "actor.isValid",
        ),
      ).toBe(true);
    }
  });

  it("lists Play Sound Attached and mixer volume nodes on Actor and Class with volume 1", () => {
    const actor = scriptPaletteNodes(registry, { parentClass: "Actor" });
    const klass = scriptPaletteNodes(registry, { parentClass: "Object" });
    for (const nodes of [actor, klass]) {
      expect(nodes.some((node) => node.id === "audio.playAttached")).toBe(true);
      expect(nodes.some((node) => node.id === "audio.setChannelVolume")).toBe(
        true,
      );
      expect(nodes.some((node) => node.id === "audio.setGlobalVolume")).toBe(
        true,
      );
      for (const id of ["audio.playAttached", "audio.setChannelVolume", "audio.setGlobalVolume"]) {
        const volume = nodes
          .find((node) => node.id === id)
          ?.pins?.find((pin) => pin.id === "volume");
        expect(volume?.defaultValue).toBe(1);
      }
    }
  });

  it("injects Call Interface rows per ScriptInterface method", () => {
    const nodes = scriptPaletteNodes(registry, {
      scriptInterfaces: [
        {
          guid: "iface-damageable",
          name: "Damageable",
          methods: [
            {
              id: "Apply Damage",
              name: "Apply Damage",
              pins: [
                { name: "amount", typeId: "float", direction: "in" },
                { name: "remaining", typeId: "float", direction: "out" },
              ],
            },
          ],
        },
      ],
    });
    const call = nodes.find(
      (node) => node.id === "interface.call:iface-damageable:Apply Damage",
    );
    expect(call?.title).toBe("Call Interface Apply Damage");
    expect(call?.nodeType).toBe("interface.call");
    expect(call?.pins?.some((pin) => pin.id === "amount")).toBe(true);
    expect(call?.pins?.some((pin) => pin.id === "remaining")).toBe(true);
    expect(
      call?.pins?.some((pin) => pin.id === "target" && pin.name === "Target"),
    ).toBe(true);
    expect(call?.pins?.map((pin) => pin.id)).not.toEqual(
      expect.arrayContaining(["interfaceGuid", "method", "result"]),
    );
    expect(call?.defaultData).toMatchObject({
      interfaceGuid: "iface-damageable",
      method: "Apply Damage",
      implicitSelf: true,
    });
  });

  it("lists Create New Custom Event… first, adding an event under a free NewEvent name", () => {
    const graph: SerializedGraph = {
      nodes: [{ id: "taken", type: "flow.event.custom", position: { x: 0, y: 0 }, data: { name: "NewEvent", title: "Event NewEvent" } }],
      edges: [],
    };
    const nodes = scriptPaletteNodes(registry, { parentClass: "Actor", classId: "Hero", graph });
    const row = nodes.find((node) => node.id === "flow.event.custom")!;
    expect(row).toMatchObject({
      title: "Create New Custom Event…",
      nodeTitle: "Event NewEvent_1",
      defaultData: { name: "NewEvent_1" },
    });
    // Catalog order breaks every tie in Add Node: categories, search tiers and pin suggestions.
    expect(nodes[0]?.id).toBe("flow.event.custom");
    expect(newCustomEventPaletteNode(row, { nodes: [], edges: [] }).defaultData).toMatchObject({ name: "NewEvent" });
  });

  it("offers events, custom ones included, only in the Event Graph, and still offers calling a custom event from a function", () => {
    const graph = {
      nodes: [{ id: "open", type: "flow.event.custom", position: { x: 0, y: 0 }, data: { name: "Open Door", title: "Event Open Door" } }],
      edges: [],
      members: [{ id: "fn", kind: "function" as const, name: "Fn", pins: [] }],
    };
    const ids = (activeFunctionId: string | null) =>
      scriptPaletteNodes(registry, { parentClass: "Actor", classId: "Hero", graph, activeFunctionId }).map((node) => node.nodeType ?? node.id);
    const eventGraph = ids(null);
    for (const event of ["flow.event.custom", "flow.event.beginPlay", "flow.event.tick", "flow.event.hit"]) {
      expect(eventGraph, event).toContain(event);
    }
    const functionGraph = ids("fn");
    expect(functionGraph.filter((id) => id.startsWith("flow.event.") && id !== "flow.event.call")).toEqual([]);
    expect(functionGraph).toContain("flow.event.call");
  });

  it("hides behaviour-tree events on Actor class graphs", () => {
    const nodes = scriptPaletteNodes(registry, { parentClass: "Actor" });
    expect(nodes.some((node) => node.id === "bt.event.evaluate")).toBe(false);
    expect(nodes.some((node) => node.id === "bt.finish")).toBe(false);
    expect(nodes.some((node) => node.id === "bt.returnCondition")).toBe(false);
    expect(nodes.some((node) => node.id === "bt.blackboard.get")).toBe(false);
    expect(nodes.some((node) => node.id === "flow.event.beginPlay")).toBe(true);
    expect(nodes.some((node) => node.id === "anim.event.initialize")).toBe(false);
    expect(nodes.some((node) => node.id === "anim.state.justFinished")).toBe(
      false,
    );
    expect(nodes.some((node) => node.id === "anim.actor.jumpToState")).toBe(true);
    expect(nodes.some((node) => node.id === "anim.actor.getVariable")).toBe(true);
  });

  it("offers the Animation Graph component nodes to Scene scripts, which reach placed actors' graphs", () => {
    const nodes = scriptPaletteNodes(registry, { parentClass: "Scene" });
    expect(nodes.some((node) => node.id === "anim.actor.playSlotAnimation")).toBe(true);
    expect(nodes.some((node) => node.id === "anim.actor.isSlotActive")).toBe(true);
    expect(nodes.some((node) => node.id === "anim.event.initialize")).toBe(false);
  });

  it("shows Animation Object events and hides rule queries", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Object",
      animationGraphHost: "object",
    });
    expect(nodes.some((node) => node.id === "anim.event.initialize")).toBe(true);
    expect(nodes.some((node) => node.id === "anim.event.update")).toBe(true);
    expect(nodes.some((node) => node.id === "anim.actor.jumpToState")).toBe(false);
    expect(nodes.some((node) => node.id === "anim.rule.enterState")).toBe(false);
    expect(nodes.some((node) => node.id === "anim.state.justFinished")).toBe(
      false,
    );
    expect(nodes.some((node) => node.id === "flow.event.beginPlay")).toBe(false);
    expect(nodes.some((node) => node.id === "bt.finish")).toBe(false);
    expect(nodes.some((node) => node.id === "math.add")).toBe(true);
  });

  it("shows transition-rule state queries and hides lifecycle events", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Object",
      animationGraphHost: "rule",
      graph: {
        nodes: [],
        edges: [],
        members: [
          { id: "var-moving", kind: "variable", name: "moving", typeId: "bool" },
        ],
      },
    });
    expect(nodes.some((node) => node.id === "anim.state.justFinished")).toBe(
      true,
    );
    expect(nodes.some((node) => node.id === "math.greaterEqual")).toBe(true);
    expect(nodes.some((node) => node.id === "anim.event.initialize")).toBe(false);
    expect(nodes.some((node) => node.id === "anim.rule.exitState")).toBe(false);
    expect(nodes.some((node) => node.id === "debug.log")).toBe(false);
    expect(nodes.some((node) => node.title === "Get moving")).toBe(true);
    expect(nodes.some((node) => node.title === "Set moving")).toBe(false);
  });

  it("hides Begin Play and Tick on Object class graphs", () => {
    const nodes = scriptPaletteNodes(registry, { parentClass: "Object" });
    expect(nodes.some((node) => node.id === "flow.event.beginPlay")).toBe(false);
    expect(nodes.some((node) => node.id === "flow.event.tick")).toBe(false);
    expect(nodes.some((node) => node.id === "flow.event.destroyed")).toBe(false);
  });

  it("shows Game Instance events and scene getters on GameInstance graphs", () => {
    const nodes = scriptPaletteNodes(registry, { parentClass: "GameInstance" });
    expect(nodes.some((node) => node.id === "flow.event.init")).toBe(true);
    expect(nodes.some((node) => node.id === "flow.event.tick")).toBe(true);
    expect(nodes.some((node) => node.id === "flow.event.end")).toBe(true);
    expect(nodes.some((node) => node.id === "flow.event.sceneExit")).toBe(true);
    expect(nodes.some((node) => node.id === "gameInstance.getSceneReference")).toBe(
      true,
    );
    expect(
      nodes.some((node) => node.id === "gameInstance.getSceneLoadingProgress"),
    ).toBe(true);
    expect(nodes.some((node) => node.id === "flow.event.beginPlay")).toBe(false);
    expect(nodes.some((node) => node.id === "flow.event.destroyed")).toBe(false);
    const actor = scriptPaletteNodes(registry, { parentClass: "Actor" });
    expect(actor.some((node) => node.id === "flow.event.init")).toBe(false);
    expect(actor.some((node) => node.id === "gameInstance.getSceneReference")).toBe(
      false,
    );
  });

  it("offers actor nodes only from a dragged actor in the graphs whose class is none, never in an editor tool's, and as they are everywhere else", () => {
    const parentOf = (id: string) => ({ Quest: "Object", Match: "GameInstance", Patrol: "BTTask", "SceneLayer:hud": "SceneLayer", "Scene:main": "Scene" })[id] ?? engineParentOf(id) ?? null;
    const hidden = (options: ScriptPaletteOptions) => new Set(scriptPaletteNodes(registry, { parentOf, ...options })
      .filter((node) => node.outOfContext === true).map((node) => node.id));
    const actorNodes = ["transform.setLocation", "actor.destroy", "actor.getOwner", "component.get", "actor.attachToBone", "camera.possess", "camera.possessWithBlend"];
    for (const parentClass of [
      "Object", "Quest", "GameInstance", "Match", "FunctionLibrary",
      "BTTask", "Patrol", "BTDecorator", "BTService",
    ]) {
      const rows = hidden({ parentClass });
      expect([parentClass, actorNodes.filter((id) => !rows.has(id))]).toEqual([parentClass, []]);
      expect([parentClass, ["debug.print", "actor.spawn"].filter((id) => rows.has(id))]).toEqual([parentClass, []]);
    }
    // An editor tool has no actor to drag from.
    for (const parentClass of ["EditorFunctionLibrary", "EditorUtilityObject"]) {
      const listed = new Set(scriptPaletteNodes(registry, { parentOf, parentClass }).map((node) => node.id));
      expect([parentClass, actorNodes.filter((id) => listed.has(id))]).toEqual([parentClass, []]);
    }
    // From an exec wire none is listed there either, from an actor each is, and one placed keeps the error for an empty Target.
    const nodes = scriptPaletteNodes(registry, { parentOf, parentClass: "GameInstance" });
    const drag = (type: SerializedPin["type"], kind: "exec" | "data") => new Set(
      filterPaletteForPin(nodes, { id: "out", name: "Out", kind, direction: "out", type }, scriptPinCompatibility(classHierarchyFromParentOf(parentOf))).map((node) => node.id));
    expect(actorNodes.filter((id) => drag({ kind: "exec" }, "exec").has(id))).toEqual([]);
    expect(actorNodes.filter((id) => !drag({ kind: "objectRef", classId: "Actor" }, "data").has(id))).toEqual([]);
    for (const id of ["actor.destroy", "camera.possess", "camera.possessWithBlend"]) {
      const placed = { id: "placed", type: id, position: { x: 0, y: 0 }, data: { __pins: nodes.find((node) => node.id === id)!.pins } };
      const codes = validateSerializedGraph({
        nodes: [{ id: "begin", type: "flow.event.custom", position: { x: 0, y: 0 }, data: { name: "Go" } }, placed],
        edges: [{ id: "run", source: "begin", sourceHandle: "execOut", target: "placed", targetHandle: "execIn" }],
      }, { assetGuid: "match", graphId: "match", classId: "Match", parentOf }).map((entry) => entry.code);
      expect([id, codes.includes("pin.self_not_target")]).toEqual([id, true]);
    }
    // A Scene Layer's script and a subsystem are no actors either, but offer them; an Animation Graph's rule and pose
    // graphs name Object as their parent and run for an actor.
    for (const options of [
      { parentClass: "Actor" }, { parentClass: "SceneLayer" }, { parentClass: "SceneLayer:hud" }, { parentClass: "Scene" }, { parentClass: "Scene:main" }, { parentClass: "GameSubsystem" },
      { parentClass: "SceneSubsystem" }, { parentClass: "ActorComponent" }, { parentClass: "DebugCommand" },
      { parentClass: "Object", animationGraphHost: "rule" as const }, { parentClass: "Object", animationGraphHost: "pose" as const },
      { parentClass: "Object", animationGraphHost: "object" as const },
    ]) {
      const rows = hidden(options);
      expect([options, actorNodes.filter((id) => rows.has(id))]).toEqual([options, []]);
    }
  });

  it("injects Cast to scene display names and Get-only placed components", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "GameInstance",
      classId: "MyGame",
      sceneDocuments: [
        {
          guid: "scene-1",
          name: "Main Hall",
          actors: [
            {
              name: "Hero",
              components: [{ id: "mesh-hero", classId: "MeshComponent" }],
            },
            {
              name: "Cam",
              components: [{ id: "cam-1", classId: "CameraComponent" }],
            },
          ],
        },
      ],
    });
    const sceneCast = nodes.find(
      (node) => node.id === "casting.cast:Scene:scene-1",
    );
    expect(sceneCast?.title).toBe("Cast to Main Hall");
    expect(sceneCast?.defaultData).toEqual({ "default:class": "Scene:scene-1" });
    expect(nodes.some((node) => node.title === "Get Scene Name")).toBe(true);
    expect(nodes.some((node) => node.title === "Set Scene Name")).toBe(false);
    expect(
      nodes.some(
        (node) =>
          node.nodeType === "variables.get" &&
          node.title === "Get Asset Guid" &&
          node.defaultData?.classId === "Scene",
      ),
    ).toBe(true);
    expect(
      nodes.some(
        (node) =>
          node.nodeType === "variables.set" &&
          node.title === "Set Asset Guid" &&
          node.defaultData?.classId === "Scene",
      ),
    ).toBe(false);
    expect(
      nodes.some(
        (node) =>
          node.nodeType === "variables.get" &&
          node.title === "Get Gravity" &&
          node.defaultData?.classId === "Scene",
      ),
    ).toBe(true);
    expect(
      nodes.some(
        (node) =>
          node.nodeType === "variables.set" &&
          node.title === "Set Gravity" &&
          node.defaultData?.classId === "Scene",
      ),
    ).toBe(true);
    const meshGet = nodes.find(
      (node) =>
        node.nodeType === "variables.get" &&
        node.defaultData?.componentId === "mesh-hero",
    );
    expect(meshGet?.title).toBe("Get Mesh");
    expect(meshGet?.defaultData).toMatchObject({
      classId: "Scene:scene-1",
      typeClassId: "MeshComponent",
      implicitSelf: false,
    });
    expect(meshGet?.outOfContext).toBe(true);
    expect(
      nodes.some(
        (node) =>
          node.nodeType === "variables.set" &&
          node.defaultData?.componentId === "mesh-hero",
      ),
    ).toBe(false);
  });

  it("shows On Evaluate and hides Begin Play on BTDecorator class graphs", () => {
    const nodes = scriptPaletteNodes(registry, { parentClass: "BTDecorator" });
    expect(nodes.some((node) => node.id === "bt.event.evaluate")).toBe(true);
    expect(nodes.some((node) => node.id === "bt.returnCondition")).toBe(true);
    expect(nodes.some((node) => node.id === "bt.blackboard.get")).toBe(true);
    expect(nodes.some((node) => node.id === "bt.blackboard.set")).toBe(true);
    expect(nodes.some((node) => node.id === "flow.event.beginPlay")).toBe(false);
    expect(nodes.some((node) => node.id === "bt.finish")).toBe(false);
    expect(nodes.some((node) => node.id === "bt.event.activate")).toBe(false);
  });

  it("shows Finish Execute on BTTask class graphs", () => {
    const nodes = scriptPaletteNodes(registry, { parentClass: "BTTask" });
    expect(nodes.some((node) => node.id === "bt.finish")).toBe(true);
    expect(nodes.some((node) => node.id === "bt.blackboard.get")).toBe(true);
    expect(nodes.some((node) => node.id === "bt.event.activate")).toBe(true);
    expect(nodes.some((node) => node.id === "bt.returnCondition")).toBe(false);
    expect(nodes.some((node) => node.id === "flow.event.beginPlay")).toBe(false);
  });

  it("lists no node in an editor tool's graph that acts on a running game's input, view, Scenes or loaded assets", () => {
    const game = [
      "input.setInputMode", "input.isActionHeld", "input.exportBindings", "sprite.setTint", "tilemap.getTile", "scene-layer.create", "scene.change",
      "sceneStreaming.loadSceneAsync", "assets.asyncLoad", "assets.isLoaded", "render-target.getMode", "render.recaptureReflectionProbes",
      "camera.getSceneCameraManager", "light.setIntensity", "material.setMaterialInstance", "globalParameters.setFloatParameter",
      "variables.set:2DSliderComponent:Value", "functions.call:2DPainterComponent:Arc", "flow.dispatcher.bind:2DSliderActor:On Value Changed",
    ];
    // What the editor has: the project's assets by their registry, and a texture as a Sprite value.
    const editor = ["assetRegistry.getAssetsByType", "render.convertToSprite", "debug.print", "editorData.listTrees"];
    const listed = (parentClass: string) => {
      const rows = scriptPaletteNodes(registry, { parentClass });
      return (id: string) => rows.some((node) => node.id === id);
    };
    const actor = listed("Actor");
    expect(game.filter((id) => !actor(id))).toEqual([]);
    for (const parentClass of ["EditorUtilityObject", "EditorFunctionLibrary"]) {
      const tool = listed(parentClass);
      expect([parentClass, game.filter(tool)]).toEqual([parentClass, []]);
      expect([parentClass, editor.filter((id) => !tool(id))]).toEqual([parentClass, []]);
    }
    const paste = (id: string, data = {}) => scriptGraphTakesNode(id, data, { parentClass: "EditorUtilityObject" });
    expect([paste("scene-layer.create"), paste("functions.call", { classId: "2DPainterComponent" }), paste("assetRegistry.getAssetsByType")]).toEqual([false, false, true]);
  });

  it("shows editor lifecycle events and hides Begin Play on EditorUtilityObject graphs", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "EditorUtilityObject",
    });
    expect(nodes.some((node) => node.id === "flow.event.editorBeginPlay")).toBe(
      true,
    );
    expect(nodes.some((node) => node.id === "flow.event.editorStartup")).toBe(
      true,
    );
    expect(nodes.some((node) => node.id === "flow.event.sceneOpen")).toBe(true);
    expect(nodes.some((node) => node.id === "flow.event.beginPlay")).toBe(false);
    expect(nodes.some((node) => node.id === "flow.event.tick")).toBe(false);
    expect(nodes.some((node) => node.id === "bt.event.activate")).toBe(false);
    expect(nodes.some((node) => node.id === "bt.finish")).toBe(false);
  });

  it("hides editor lifecycle events on Actor class graphs", () => {
    const nodes = scriptPaletteNodes(registry, { parentClass: "Actor" });
    expect(nodes.some((node) => node.id === "flow.event.editorStartup")).toBe(
      false,
    );
    expect(nodes.some((node) => node.id === "flow.event.editorShutdown")).toBe(
      false,
    );
    expect(nodes.some((node) => node.id === "flow.event.editorBeginPlay")).toBe(
      false,
    );
    expect(nodes.some((node) => node.id === "flow.event.mouseEnter")).toBe(false);
    expect(nodes.some((node) => node.id === "flow.event.widgetClick")).toBe(
      false,
    );
  });

  it("does not inject editor-only class functions into a runtime Actor palette", () => {
    const parentOf = (id: string) => {
      if (id === "LevelTools") return "EditorUtilityObject";
      if (id === "EditorUtilityObject") return "Object";
      if (id === "Actor") return "Object";
      return null;
    };
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      parentOf,
      otherClassGraphs: {
        LevelTools: {
          nodes: [],
          edges: [],
          members: [{ id: "f1", kind: "function", name: "RebuildNav" }],
        },
      },
    });
    expect(
      nodes.some((node) => node.id === "functions.call:LevelTools:RebuildNav"),
    ).toBe(false);
  });

  it("injects an editor tool's functions into its children's and the editor libraries' palettes, never another tool's", () => {
    const parentOf = (id: string) => {
      if (id === "LevelTools") return "EditorUtilityObject";
      if (id === "EditorUtilityObject") return "Object";
      return null;
    };
    const offered = (parentClass: string) => scriptPaletteNodes(registry, {
      parentClass,
      parentOf,
      otherClassGraphs: {
        LevelTools: {
          nodes: [],
          edges: [],
          members: [{ id: "f1", kind: "function", name: "RebuildNav" }],
        },
      },
    }).some((node) => node.id === "functions.call:LevelTools:RebuildNav");
    // A library's caller can pass it any tool; a tool cannot reach another one.
    expect([offered("LevelTools"), offered("EditorFunctionLibrary"), offered("EditorUtilityObject")]).toEqual([true, true, false]);
  });

  it("stamps editorOnly on palette rows for editor-only catalog defs", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "EditorUtilityObject",
    });
    const editorBegin = nodes.find(
      (node) => node.id === "flow.event.editorBeginPlay",
    );
    expect(editorBegin?.editorOnly).toBe(true);
    expect(editorBegin?.defaultData?.__editorOnly).toBe(true);
  });

  it("injects Call nodes for the class custom events and other open classes", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      classId: "Hero",
      graph: {
        nodes: [
          {
            id: "evt-1",
            type: "flow.event.custom",
            position: { x: 0, y: 0 },
            data: {
              name: "On Hit",
              pins: [{ name: "amount", typeId: "float", direction: "out" }],
            },
          },
        ],
        edges: [],
        members: [
          {
            id: "evt-1",
            kind: "event",
            name: "On Hit",
            pins: [{ name: "amount", typeId: "float", direction: "out" }],
          },
        ],
      },
      otherClassGraphs: {
        Guard: {
          nodes: [],
          edges: [],
          members: [{ id: "g-1", kind: "event", name: "On Alert" }],
        },
      },
    });
    const local = nodes.find((node) => node.id === "flow.event.call:Hero:On Hit");
    expect(local?.title).toBe("Call On Hit");
    expect(local?.nodeType).toBe("flow.event.call");
    expect(local?.defaultData).toMatchObject({
      name: "On Hit",
      classId: "Hero",
      implicitSelf: true,
    });
    expect(local?.pins?.some((pin) => pin.id === "amount" && pin.direction === "in")).toBe(
      true,
    );
    expect(local?.pins?.find((pin) => pin.id === "target")).toMatchObject({ optional: true, selfWhenUnwired: true });
    expect(local?.outOfContext).toBeUndefined();
    const other = nodes.find(
      (node) => node.id === "flow.event.call:Guard:On Alert",
    );
    expect(other?.title).toBe("Call On Alert");
    expect(other?.defaultData).toMatchObject({
      name: "On Alert",
      classId: "Guard",
      implicitSelf: false,
    });
    expect(other?.pins?.some((pin) => pin.id === "target")).toBe(true);
    expect(other?.outOfContext).toBe(true);
  });

  it("keeps the API of a component the host owns in context-sensitive search", () => {
    const movementCall = (components: Array<{ id: string; classId: string; properties: Record<string, unknown> }>) =>
      scriptPaletteNodes(registry, {
        parentClass: "Actor",
        classId: "Hero",
        graph: { nodes: [], edges: [], components },
      }).find((node) => node.id === "functions.call:MovementComponent:Convert Input");
    expect(movementCall([])?.outOfContext).toBe(true);
    const owned = movementCall([{ id: "move", classId: "MovementComponent", properties: {} }]);
    expect(owned).toBeDefined();
    expect(owned?.outOfContext).toBeUndefined();
    // Yaw starts at 0 rather than reporting a missing input (2D ignores it).
    expect(owned?.defaultData?.["default:yaw"]).toBe(0);
  });

  it("marks inherited parent-class custom events as implicit-self Calls", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      parentOf: (id) => (id === "Hero" ? "Actor" : null),
      classId: "Hero",
      graph: { nodes: [], edges: [], members: [] },
      otherClassGraphs: {
        Actor: {
          nodes: [],
          edges: [],
          members: [{ id: "a-1", kind: "event", name: "On Damage" }],
        },
      },
    });
    const inherited = nodes.find(
      (node) => node.id === "flow.event.call:Actor:On Damage",
    );
    expect(inherited?.defaultData).toMatchObject({
      name: "On Damage",
      classId: "Actor",
      implicitSelf: true,
    });
    expect(inherited?.pins?.find((pin) => pin.id === "target")).toMatchObject({ optional: true, selfWhenUnwired: true });
  });

  it("injects Call nodes for class functions and other open classes", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      classId: "Hero",
      graph: {
        nodes: [],
        edges: [],
        members: [
          {
            id: "fn-1",
            kind: "function",
            name: "Jump",
            pins: [
              { name: "exec", typeId: "exec", direction: "in" },
              { name: "height", typeId: "float", direction: "in" },
              { name: "then", typeId: "exec", direction: "out" },
            ],
          },
        ],
      },
      otherClassGraphs: {
        Guard: {
          nodes: [],
          edges: [],
          members: [{ id: "g-1", kind: "function", name: "Alert" }],
        },
      },
    });
    const local = nodes.find((node) => node.id === "functions.call:Hero:Jump");
    expect(local?.title).toBe("Jump");
    expect(local?.nodeType).toBe("functions.call");
    expect(local?.defaultData).toMatchObject({
      functionName: "Jump",
      classId: "Hero",
      implicitSelf: true,
    });
    expect(
      local?.pins?.some((pin) => pin.id === "height" && pin.direction === "in"),
    ).toBe(true);
    expect(local?.pins?.find((pin) => pin.id === "target")).toMatchObject({ optional: true, selfWhenUnwired: true });
    const other = nodes.find(
      (node) => node.id === "functions.call:Guard:Alert",
    );
    expect(other?.title).toBe("Alert");
    expect(other?.defaultData).toMatchObject({
      functionName: "Alert",
      classId: "Guard",
      implicitSelf: false,
    });
    expect(other?.pins?.some((pin) => pin.id === "target")).toBe(true);
  });

  it("marks Call Function palette rows latent when the Function contains Delay", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      classId: "Hero",
      graph: {
        nodes: [],
        edges: [],
        members: [{ id: "fn-1", kind: "function", name: "Wait" }],
        functionGraphs: {
          "fn-1": {
            nodes: [
              {
                id: "delay",
                type: "timers.delay",
                position: { x: 0, y: 0 },
                data: { duration: 0.25 },
              },
            ],
            edges: [],
          },
        },
      },
    });
    const wait = nodes.find((node) => node.id === "functions.call:Hero:Wait");
    expect(wait?.latent).toBe(true);
  });

  it("recomputes Call Function __latent from live Function bodies, ignoring a stored false", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "call",
          type: "functions.call",
          position: { x: 0, y: 0 },
          data: {
            functionName: "Wait",
            classId: "Hero",
            implicitSelf: true,
            __latent: false,
            __pins: [
              { id: "exec", name: "exec", direction: "in", kind: "exec", type: { kind: "exec" } },
              { id: "then", name: "then", direction: "out", kind: "exec", type: { kind: "exec" } },
            ],
          },
        },
      ],
      edges: [],
      members: [{ id: "fn-1", kind: "function", name: "Wait" }],
      functionGraphs: {
        "fn-1": {
          nodes: [
            {
              id: "delay",
              type: "timers.delay",
              position: { x: 0, y: 0 },
              data: { duration: 0.25 },
            },
          ],
          edges: [],
        },
      },
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry, {
      classId: "Hero",
    });
    expect(hydrated.nodes[0]?.data.__latent).toBe(true);
  });

  it("marks inherited parent-class functions as implicit-self Calls", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      parentOf: (id) => (id === "Hero" ? "Actor" : null),
      classId: "Hero",
      graph: { nodes: [], edges: [], members: [] },
      otherClassGraphs: {
        Actor: {
          nodes: [],
          edges: [],
          members: [{ id: "a-1", kind: "function", name: "TakeDamage" }],
        },
      },
    });
    const inherited = nodes.find(
      (node) => node.id === "functions.call:Actor:TakeDamage",
    );
    expect(inherited?.defaultData).toMatchObject({
      functionName: "TakeDamage",
      classId: "Actor",
      implicitSelf: true,
    });
    expect(inherited?.pins?.find((pin) => pin.id === "target")).toMatchObject({ optional: true, selfWhenUnwired: true });
  });

  it("injects Get/Set nodes for class variables and other open classes", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      classId: "Hero",
      graph: {
        nodes: [],
        edges: [],
        members: [
          { id: "var-1", kind: "variable", name: "Health", typeId: "bool" },
          {
            id: "var-2",
            kind: "variable",
            name: "Target",
            typeId: "object",
            typeClassId: "Actor",
          },
          {
            id: "loc-1",
            kind: "variable",
            name: "Temp",
            typeId: "float",
            functionId: "fn-1",
          },
        ],
      },
      otherClassGraphs: {
        Guard: {
          nodes: [],
          edges: [],
          members: [{ id: "g-1", kind: "variable", name: "Alert", typeId: "float" }],
        },
      },
    });
    const localGet = nodes.find(
      (node) => node.id === "variables.get:Hero:Health",
    );
    expect(localGet?.title).toBe("Get Health");
    expect(localGet?.nodeType).toBe("variables.get");
    expect(localGet?.defaultData).toMatchObject({
      variableName: "Health",
      variableId: "var-1",
      typeId: "bool",
      classId: "Hero",
      implicitSelf: true,
      scope: "member",
    });
    expect(localGet?.pins?.some((pin) => pin.id === "target")).toBe(false);
    expect(localGet?.pins?.some((pin) => pin.id === "name")).toBe(false);
    const localSet = nodes.find(
      (node) => node.id === "variables.set:Hero:Health",
    );
    expect(localSet?.title).toBe("Set Health");
    expect(localSet?.nodeType).toBe("variables.set");
    expect(nodes.some((node) => node.id === "variables.getValidated:Hero:Health")).toBe(
      false,
    );
    const validated = nodes.find(
      (node) => node.id === "variables.getValidated:Hero:Target",
    );
    expect(validated?.title).toBe("Validated Get Target");
    expect(validated?.nodeType).toBe("variables.getValidated");
    expect(validated?.pins?.some((pin) => pin.id === "isValid")).toBe(true);
    expect(validated?.pins?.some((pin) => pin.id === "notValid")).toBe(true);
    const other = nodes.find(
      (node) => node.id === "variables.get:Guard:Alert",
    );
    expect(other?.defaultData).toMatchObject({
      variableName: "Alert",
      classId: "Guard",
      implicitSelf: false,
    });
    expect(other?.pins?.some((pin) => pin.id === "target")).toBe(true);
    expect(other?.outOfContext).toBe(true);
    expect(localSet?.outOfContext).toBeUndefined();
    expect(nodes.some((node) => node.id.includes("Temp"))).toBe(false);
  });

  it("injects Get and Validated Get (not Set) for prefab component refs", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      classId: "Hero",
      graph: {
        nodes: [],
        edges: [],
        components: [createText3DComponent("text-1")],
      },
    });
    const get = nodes.find((node) => node.title === "Get 3D Text");
    expect(get?.nodeType).toBe("variables.get");
    expect(get?.defaultData).toMatchObject({
      variableName: "3D Text",
      typeId: "object",
      typeClassId: "Text3DComponent",
      componentId: "text-1",
      implicitSelf: true,
    });
    expect(
      nodes.some(
        (node) =>
          node.nodeType === "variables.set" &&
          node.defaultData?.componentId === "text-1",
      ),
    ).toBe(false);
    const validated = nodes.find(
      (node) => node.title === "Validated Get 3D Text",
    );
    expect(validated?.nodeType).toBe("variables.getValidated");
    expect(validated?.defaultData).toMatchObject({ componentId: "text-1" });
  });

  it("injects Get rows for components inherited from the parent Class prefab", () => {
    // The graph panel passes parent graphs as otherClassGraphs, not parentGraphs.
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Base",
      parentOf: (id) => (id === "Hero" ? "Base" : id === "Base" ? "Actor" : null),
      classId: "Hero",
      graph: { nodes: [], edges: [] },
      otherClassGraphs: {
        Base: { nodes: [], edges: [], components: [createText3DComponent("text-1")] },
      },
    });
    expect(nodes.find((node) => node.title === "Get 3D Text")?.defaultData).toMatchObject({
      componentId: "text-1",
      implicitSelf: true,
    });
  });

  it("injects engine component Get/Set and Call Function from the script API catalog", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      classId: "Hero",
    });
    const captureActors = nodes.find((node) => node.id === "variables.get:RenderTargetCaptureComponent:Capture Actors");
    expect(captureActors?.defaultData).toMatchObject({ propertyKey: "actorIds", container: "array", typeId: "object" });
    expect(captureActors?.pins?.some((pin) => pin.direction === "out" && pin.type.kind === "array")).toBe(true);
    const getText = nodes.find(
      (node) => node.id === "variables.get:Text3DComponent:Text",
    );
    expect(getText?.title).toBe("Get Text");
    expect(getText?.defaultData).toMatchObject({
      variableName: "Text",
      propertyKey: "text",
      classId: "Text3DComponent",
      implicitSelf: false,
    });
    expect(getText?.outOfContext).toBe(true);
    expect(getText?.pins?.some((pin) => pin.id === "target")).toBe(true);
    const setTextVar = nodes.find(
      (node) => node.id === "variables.set:Text3DComponent:Text",
    );
    expect(setTextVar?.defaultData).toMatchObject({ propertyKey: "text" });
    const callSetText = nodes.find(
      (node) => node.id === "functions.call:Text3DComponent:Set Text",
    );
    expect(callSetText?.title).toBe("Set Text");
    expect(callSetText?.description?.trim()).toBeTruthy();
    expect(callSetText?.searchAliases).toEqual(expect.arrayContaining(["label", "caption", "Call Set Text"]));
    expect(callSetText?.defaultData).toMatchObject({
      functionName: "Set Text",
      runtime: "setText",
      classId: "Text3DComponent",
      implicitSelf: false,
    });
    const callSetMovement = nodes.find(
      (node) => node.id === "functions.call:MovementComponent:Set Movement Input",
    );
    expect(callSetMovement?.description?.trim()).toBeTruthy();
    expect(callSetMovement?.defaultData).toMatchObject({
      runtime: "setMovementInput", classId: "MovementComponent", implicitSelf: false,
    });
    expect(callSetMovement?.pins?.find((pin) => pin.id === "direction")?.type.kind).toBe("vec3");
    const getMesh = nodes.find(
      (node) => node.id === "variables.get:MeshComponent:Mesh",
    );
    expect(getMesh?.defaultData).toMatchObject({
      propertyKey: "assetGuid",
      typeClassId: "Model",
    });
    expect(
      nodes.some((node) => node.id === "functions.call:CameraComponent:Possess"),
    ).toBe(true);
    // An unwired Strength applies the full impulse, like the Physics Add Impulse node.
    expect(
      nodes.find(
        (node) => node.id === "functions.call:RigidBodyComponent:Add Impulse",
      )?.defaultData,
    ).toMatchObject({ runtime: "addImpulse", "default:strength": 1 });
    expect(
      nodes.some(
        (node) => node.id === "functions.call:NavAgentComponent:Move to",
      ),
    ).toBe(true);
    expect(
      nodes.some(
        (node) =>
          node.id === "functions.call:NavAgentComponent:Stop Movement",
      ),
    ).toBe(true);
    // A runtime output is offered as a Get only.
    const stickVector = nodes.find((node) => node.id === "variables.get:2DJoystickComponent:Movement Vector 2D");
    expect(stickVector?.defaultData).toMatchObject({ propertyKey: "movementVector2D", typeId: "vec2", getOnly: true });
    expect(stickVector?.pins?.find((pin) => pin.direction === "out")?.type.kind).toBe("vec2");
    expect(nodes.some((node) => node.id === "variables.set:2DJoystickComponent:Movement Vector 2D")).toBe(false);
  });

  it("injects function-local Get/Set only when that function graph is open", () => {
    const graph = {
      nodes: [],
      edges: [],
      members: [
        { id: "fn-1", kind: "function" as const, name: "Jump" },
        {
          id: "loc-1",
          kind: "variable" as const,
          name: "Temp",
          typeId: "int",
          functionId: "fn-1",
        },
      ],
    };
    const eventNodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      classId: "Hero",
      graph,
    });
    expect(
      eventNodes.some((node) => node.id === "variables.get:Hero:Temp"),
    ).toBe(false);
    const functionNodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      classId: "Hero",
      graph,
      activeFunctionId: "fn-1",
    });
    const localGet = functionNodes.find(
      (node) => node.id === "variables.get:Hero:Temp",
    );
    expect(localGet?.title).toBe("Get Temp");
    expect(localGet?.defaultData).toMatchObject({
      scope: "local",
      functionId: "fn-1",
      typeId: "int",
      implicitSelf: true,
    });
  });

  it("regenerates function Input pins when the signature adds a data pin", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "in",
          type: "flow.function.input",
          position: { x: 0, y: 0 },
          data: {
            pins: [
              { name: "exec", typeId: "exec", direction: "in" },
              { name: "height", typeId: "float", direction: "in" },
              { name: "then", typeId: "exec", direction: "out" },
            ],
            __pins: [
              {
                id: "exec",
                name: "exec",
                kind: "exec",
                direction: "out",
                type: { kind: "exec" },
              },
            ],
          },
        },
      ],
      edges: [],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    const pins = hydrated.nodes[0]?.data.__pins as Array<{
      id: string;
      direction: string;
    }>;
    expect(pins?.map((pin) => ({ id: pin.id, direction: pin.direction }))).toEqual(
      [
        { id: "exec", direction: "out" },
        { id: "height", direction: "out" },
      ],
    );
  });

  it("regenerates function Output pins when the signature drops a data pin", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "out",
          type: "flow.function.output",
          position: { x: 0, y: 0 },
          data: {
            pins: [
              { name: "exec", typeId: "exec", direction: "in" },
              { name: "then", typeId: "exec", direction: "out" },
            ],
            __pins: [
              {
                id: "then",
                name: "then",
                kind: "exec",
                direction: "in",
                type: { kind: "exec" },
              },
              {
                id: "result",
                name: "result",
                kind: "data",
                direction: "in",
                type: { kind: "float" },
              },
            ],
          },
        },
      ],
      edges: [],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    const pins = hydrated.nodes[0]?.data.__pins as Array<{
      id: string;
      direction: string;
    }>;
    expect(pins?.map((pin) => ({ id: pin.id, direction: pin.direction }))).toEqual(
      [{ id: "then", direction: "in" }],
    );
  });

  it("regenerates Get Variable pins so type and Target stay in sync", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "get",
          type: "variables.get",
          position: { x: 0, y: 0 },
          data: {
            variableName: "Health",
            typeId: "bool",
            implicitSelf: true,
            __pins: [
              {
                id: "name",
                name: "name",
                kind: "data",
                direction: "in",
                type: { kind: "string" },
              },
            ],
          },
        },
      ],
      edges: [],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    const pins = hydrated.nodes[0]?.data.__pins as Array<{ id: string }>;
    expect(pins?.some((pin) => pin.id === "name")).toBe(false);
    expect(pins?.some((pin) => pin.id === "value")).toBe(true);
  });

  it("refreshes Make Structure pins from the live schema and keeps field names", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "make",
          type: "struct.make",
          position: { x: 0, y: 0 },
          data: {
            structGuid: "struct-stats",
            fields: [{ name: "Mana", typeId: "float" }],
            __pins: [
              {
                id: "Mana",
                name: "Mana",
                kind: "data",
                direction: "in",
                type: { kind: "float" },
              },
            ],
          },
        },
      ],
      edges: [],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry, {
      structs: {
        "struct-stats": {
          name: "Stats",
          fields: [
            { id: "Health", name: "Health", typeId: "int" },
            { id: "Label", name: "Label", typeId: "string" },
          ],
        },
      },
    });
    expect(hydrated.nodes[0]?.data.title).toBe("Make Stats");
    const pins = hydrated.nodes[0]?.data.__pins as Array<{ id: string }>;
    expect(pins?.map((pin) => pin.id)).toEqual(["Health", "Label", "out"]);
  });

  it("keeps Make Structure wires by field name and drops renamed fields", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "get",
          type: "debug.log",
          position: { x: 0, y: 0 },
          data: {},
        },
        {
          id: "make",
          type: "struct.make",
          position: { x: 80, y: 0 },
          data: {
            structGuid: "struct-stats",
            fields: [
              { name: "Health", typeId: "int" },
              { name: "Mana", typeId: "float" },
            ],
          },
        },
      ],
      edges: [
        {
          id: "keep-health",
          source: "get",
          target: "make",
          sourceHandle: "message",
          targetHandle: "Health",
        },
        {
          id: "drop-mana",
          source: "get",
          target: "make",
          sourceHandle: "message",
          targetHandle: "Mana",
        },
      ],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry, {
      structs: {
        "struct-stats": {
          name: "Stats",
          fields: [
            { id: "Health", name: "Health", typeId: "int" },
            { id: "Armor", name: "Armor", typeId: "float" },
          ],
        },
      },
    });
    const pins = hydrated.nodes[1]?.data.__pins as Array<{ id: string }>;
    expect(pins?.map((pin) => pin.id)).toEqual(["Health", "Armor", "out"]);
    expect(hydrated.edges.map((edge) => edge.id)).toEqual(["keep-health"]);
    expect(hydrated.edges[0]).toMatchObject({
      target: "make",
      targetHandle: "Health",
    });
  });

  it("keeps Switch case wires by member name and drops renamed members", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "sw",
          type: "enum.switch",
          position: { x: 0, y: 0 },
          data: {
            enumGuid: "enum-team",
            members: [
              { name: "Red", value: 1 },
              { name: "Green", value: 2 },
            ],
          },
        },
        {
          id: "red",
          type: "debug.log",
          position: { x: 80, y: 0 },
          data: {},
        },
        {
          id: "green",
          type: "debug.log",
          position: { x: 80, y: 40 },
          data: {},
        },
      ],
      edges: [
        {
          id: "keep-red",
          source: "sw",
          target: "red",
          sourceHandle: "case:Red",
          targetHandle: "execIn",
        },
        {
          id: "drop-green",
          source: "sw",
          target: "green",
          sourceHandle: "case:Green",
          targetHandle: "execIn",
        },
      ],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry, {
      enums: {
        "enum-team": {
          name: "Team",
          members: [
            { name: "Red", value: 1 },
            { name: "Blue", value: 2 },
          ],
        },
      },
    });
    expect(hydrated.edges.map((edge) => edge.id)).toEqual(["keep-red"]);
  });

  it("copies a wired enum guid onto Switch and rebuilds member exec pins", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "make",
          type: "enum.make",
          position: { x: 0, y: 0 },
          data: {
            enumGuid: "enum-team",
            members: [
              { name: "Red", value: 1 },
              { name: "Blue", value: 2 },
            ],
            "default:value": "Red",
          },
        },
        {
          id: "sw",
          type: "enum.switch",
          position: { x: 80, y: 0 },
          data: {
            __pins: [
              {
                id: "execIn",
                name: "exec",
                kind: "exec",
                direction: "in",
                type: { kind: "exec" },
              },
            ],
          },
        },
      ],
      edges: [
        {
          id: "e1",
          source: "make",
          target: "sw",
          sourceHandle: "out",
          targetHandle: "value",
        },
      ],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry, {
      enums: {
        "enum-team": {
          name: "Team",
          members: [
            { name: "Red", value: 1 },
            { name: "Blue", value: 2 },
          ],
        },
      },
    });
    expect(hydrated.nodes[1]?.data.enumGuid).toBe("enum-team");
    expect(hydrated.nodes[1]?.data.title).toBe("Switch on Team");
    const pins = hydrated.nodes[1]?.data.__pins as Array<{ id: string }>;
    expect(pins?.map((pin) => pin.id)).toEqual([
      "execIn",
      "value",
      "case:Red",
      "case:Blue",
      "default",
    ]);
  });

  it("keeps a custom easing curve on Make and Select of a curve enum, even once its Class is gone, and keeps a project Enum value whose member is gone", () => {
    const curves = { name: "Easing Curve", members: [{ name: "linear", value: 0 }, { name: "class:Snap", value: 31 }] };
    const team = { name: "Team", members: [{ name: "Red", value: 1 }] };
    const node = (id: string, type: string, data: Record<string, unknown>) => ({ id, type, position: { x: 0, y: 0 }, data });
    const hydrated = hydrateSerializedGraphForEditor({
      nodes: [
        node("make", "enum.make", { enumGuid: "engine:EasingCurve", "default:value": "class:Deleted" }),
        node("select", "enum.select", { enumGuid: "engine:EasingCurve", "default:index": "class:Deleted" }),
        node("sw", "enum.switch", { enumGuid: "engine:EasingCurve" }),
        node("team", "enum.make", { enumGuid: "enum-team", "default:value": "class:Deleted" }),
      ],
      edges: [],
    }, registry, { enums: { "engine:EasingCurve": curves, "enum-team": team } });
    expect(hydrated.nodes[0]?.data["default:value"]).toBe("class:Deleted");
    expect(hydrated.nodes[1]?.data["default:index"]).toBe("class:Deleted");
    expect((hydrated.nodes[2]?.data.__pins as Array<{ id: string; name: string }>).map((pin) => pin.name))
      .toEqual(["exec", "value", "Linear", "Snap (Custom)", "Default"]);
    // Kept, by id, and reported (`enum.missing_member`); the game reads the first member.
    expect(hydrated.nodes[3]?.data["default:value"]).toBe("class:Deleted");
  });

  it("keeps the last Switch enum guid after disconnect", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "sw",
          type: "enum.switch",
          position: { x: 0, y: 0 },
          data: {
            enumGuid: "enum-team",
            members: [{ name: "Red", value: 1 }],
          },
        },
      ],
      edges: [],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry, {
      enums: {
        "enum-team": {
          name: "Team",
          members: [{ name: "Red", value: 1 }],
        },
      },
    });
    expect(hydrated.nodes[0]?.data.enumGuid).toBe("enum-team");
  });

  it("materializes Make Structure pins from the live schema instead of stale __pins", () => {
    const logic = materializeLogicGraph(
      {
        nodes: [
          {
            id: "make",
            type: "struct.make",
            position: { x: 0, y: 0 },
            data: {
              structGuid: "struct-stats",
              fields: [{ name: "Mana", typeId: "float" }],
              __pins: [
                {
                  id: "Mana",
                  name: "Mana",
                  kind: "data",
                  direction: "in",
                  type: { kind: "float" },
                },
              ],
            },
          },
        ],
        edges: [],
      },
      "main",
      "event",
      {
        structs: {
          "struct-stats": {
            name: "Stats",
            fields: [
              { id: "Health", name: "Health", typeId: "int" },
              { id: "Label", name: "Label", typeId: "string" },
            ],
          },
        },
      },
    );
    expect(logic.nodes[0]?.pins.map((pin) => pin.id)).toEqual([
      "Health",
      "Label",
      "out",
    ]);
  });

  const libraryParentOf = (id: string) => {
    if (id === "MathLib") return "FunctionLibrary";
    if (id === "FunctionLibrary") return "Object";
    if (id === "EditorMath") return "EditorFunctionLibrary";
    if (id === "EditorFunctionLibrary") return "FunctionLibrary";
    if (id === "EditorUtilityObject") return "Object";
    if (id === "Actor") return "Object";
    return null;
  };

  const addPins = [
    { name: "exec", typeId: "exec", direction: "in" as const },
    { name: "a", typeId: "float", direction: "in" as const },
    { name: "b", typeId: "float", direction: "in" as const },
    { name: "then", typeId: "exec", direction: "out" as const },
    { name: "result", typeId: "float", direction: "out" as const },
  ];

  it("injects static Call Function rows from functionLibraries on an Actor host", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      parentOf: libraryParentOf,
      classId: "Hero",
      functionLibraries: [
        {
          classId: "MathLib",
          parentClass: "FunctionLibrary",
          functions: [{ name: "Add", pins: addPins }],
        },
      ],
    });
    const call = nodes.find((node) => node.id === "functions.call:MathLib:Add");
    expect(call?.title).toBe("Add");
    expect(call?.defaultData).toMatchObject({
      functionName: "Add",
      classId: "MathLib",
      implicitSelf: true,
      static: true,
    });
    expect(call?.pins?.some((pin) => pin.id === "target")).toBe(false);
    expect(
      call?.pins?.some((pin) => pin.id === "a" && pin.direction === "in"),
    ).toBe(true);
  });

  it("shows FunctionLibrary calls on EditorUtilityObject hosts", () => {
    const libraries = [
      {
        classId: "MathLib",
        parentClass: "FunctionLibrary",
        functions: [{ name: "Add", pins: addPins }],
      },
    ];
    const utility = scriptPaletteNodes(registry, {
      parentClass: "EditorUtilityObject",
      parentOf: libraryParentOf,
      functionLibraries: libraries,
    });
    expect(
      utility.some((node) => node.id === "functions.call:MathLib:Add"),
    ).toBe(true);
  });

  it("hides EditorFunctionLibrary calls on Actor hosts", () => {
    const libraries = [
      {
        classId: "EditorMath",
        parentClass: "EditorFunctionLibrary",
        functions: [{ name: "Snap", pins: addPins }],
      },
    ];
    const actor = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      parentOf: libraryParentOf,
      functionLibraries: libraries,
    });
    expect(
      actor.some((node) => node.id === "functions.call:EditorMath:Snap"),
    ).toBe(false);
  });

  it("shows EditorFunctionLibrary calls on editor graph hosts", () => {
    const libraries = [
      {
        classId: "EditorMath",
        parentClass: "EditorFunctionLibrary",
        functions: [{ name: "Snap", pins: addPins }],
      },
    ];
    const hosts = [
      scriptPaletteNodes(registry, {
        parentClass: "EditorUtilityObject",
        parentOf: libraryParentOf,
        functionLibraries: libraries,
      }),
      scriptPaletteNodes(registry, {
        parentClass: "EditorFunctionLibrary",
        parentOf: libraryParentOf,
        functionLibraries: libraries,
      }),
    ];
    for (const nodes of hosts) {
      expect(
        nodes.some((node) => node.id === "functions.call:EditorMath:Snap"),
      ).toBe(true);
    }
  });

  it("emits a static Call (no Target) for otherClassGraphs FunctionLibrary ancestry", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      parentOf: libraryParentOf,
      classId: "Hero",
      otherClassGraphs: {
        MathLib: {
          nodes: [],
          edges: [],
          members: [{ id: "fn-1", kind: "function", name: "Add", pins: addPins }],
        },
      },
    });
    const call = nodes.find((node) => node.id === "functions.call:MathLib:Add");
    expect(call?.defaultData).toMatchObject({
      functionName: "Add",
      classId: "MathLib",
      implicitSelf: true,
      static: true,
    });
    expect(call?.pins?.some((pin) => pin.id === "target")).toBe(false);
  });

  it("does not duplicate a library function already added from otherClassGraphs", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      parentOf: libraryParentOf,
      classId: "Hero",
      otherClassGraphs: {
        MathLib: {
          nodes: [],
          edges: [],
          members: [{ id: "fn-1", kind: "function", name: "Add", pins: addPins }],
        },
      },
      functionLibraries: [
        {
          classId: "MathLib",
          parentClass: "FunctionLibrary",
          functions: [{ name: "Add", pins: addPins }],
        },
      ],
    });
    expect(
      nodes.filter((node) => node.id === "functions.call:MathLib:Add"),
    ).toHaveLength(1);
  });

  it("hides generic Cast catalog ids and injects Cast to <Class> rows", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      classId: "Hero",
      parentOf: (id) => (id === "Hero" ? "Actor" : undefined),
      otherClassGraphs: {
        Hero: { nodes: [], edges: [] },
      },
    });
    expect(nodes.some((node) => node.id === "casting.cast")).toBe(false);
    const actorCast = nodes.find((node) => node.id === "casting.cast:Actor");
    expect(actorCast?.title).toBe("Cast to Actor");
    expect(actorCast?.pure).not.toBe(true);
    expect(actorCast?.pins?.some((pin) => pin.id === "execIn")).toBe(true);
    expect(actorCast?.pins?.filter((pin) => pin.kind === "exec" && pin.direction === "out").map((pin) => pin.id))
      .toEqual(["success", "failed"]);
    expect(actorCast?.defaultData).toEqual({ "default:class": "Actor" });
    expect(
      actorCast?.pins?.some(
        (pin) =>
          pin.id === "result" &&
          (pin.type as { kind?: string; classId?: string }).kind === "objectRef" &&
          (pin.type as { classId?: string }).classId === "Actor",
      ),
    ).toBe(true);
    const heroCast = nodes.find((node) => node.id === "casting.cast:Hero");
    expect(heroCast?.title).toBe("Cast to Hero");
    expect(heroCast?.defaultData).toEqual({ "default:class": "Hero" });
    const giCast = nodes.find((node) => node.id === "casting.cast:GameInstance");
    expect(giCast?.title).toBe("Cast to GameInstance");
  });

  it("does not include removed UserInterface engine classes in the known-class set", () => {
    const ids = knownClassIdSet(() => null, []);
    expect(ids.has("UserInterface")).toBe(false);
    expect(ids.has("Widget")).toBe(false);
    expect(ids.has("ButtonWidget")).toBe(false);
    expect(ids.has("ImageWidget")).toBe(false);
    expect(ids.has("MaterialWidget")).toBe(false);
  });

  it("hides native and editor lifecycle events on FunctionLibrary palettes", () => {
    const library = scriptPaletteNodes(registry, {
      parentClass: "FunctionLibrary",
    });
    const editorLibrary = scriptPaletteNodes(registry, {
      parentClass: "EditorFunctionLibrary",
      parentOf: libraryParentOf,
    });
    for (const nodes of [library, editorLibrary]) {
      expect(nodes.some((node) => node.id === "flow.event.beginPlay")).toBe(
        false,
      );
      expect(nodes.some((node) => node.id === "flow.event.tick")).toBe(false);
      expect(nodes.some((node) => node.id === "flow.event.editorStartup")).toBe(
        false,
      );
      expect(nodes.some((node) => node.id === "flow.event.sceneOpen")).toBe(
        false,
      );
      expect(nodes.some((node) => node.id === "debug.log")).toBe(true);
    }
  });

  it("offers a configurable Make Structure and injects typed Make/Break rows", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      structures: [
        {
          guid: "struct-stats",
          name: "Stats",
          fields: [
            { id: "Health", name: "Health", typeId: "int" },
            { id: "Label", name: "Label", typeId: "string" },
          ],
        },
      ],
    });
    expect(nodes.some((node) => node.id === "struct.make")).toBe(true);
    expect(nodes.some((node) => node.id === "struct.break")).toBe(false);
    expect(nodes.some((node) => node.id === "struct.makeRotator")).toBe(true);
    const make = nodes.find((node) => node.id === "struct.make:struct-stats");
    expect(make?.title).toBe("Make Stats");
    expect(make?.nodeType).toBe("struct.make");
    expect(make?.defaultData).toMatchObject({
      structGuid: "struct-stats",
    });
    expect(
      make?.pins?.some(
        (pin) =>
          pin.id === "out" &&
          (pin.type as { kind?: string; guid?: string }).kind === "structRef" &&
          (pin.type as { guid?: string }).guid === "struct-stats",
      ),
    ).toBe(true);
    expect(nodes.some((node) => node.id === "struct.break:struct-stats")).toBe(
      true,
    );
  });

  it("keeps generic enum catalog nodes and injects typed Make/Equal/Switch rows", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      enums: [
        {
          guid: "enum-team",
          name: "Team",
          members: [
            { name: "Red", value: 1 },
            { name: "Blue", value: 2 },
          ],
        },
      ],
    });
    expect(nodes.some((node) => node.id === "enum.make")).toBe(true);
    const make = nodes.find((node) => node.id === "enum.make:enum-team");
    expect(make?.title).toBe("Make Team");
    expect(make?.defaultData).toMatchObject({
      enumGuid: "enum-team",
      "default:value": "Red",
    });
    expect(nodes.some((node) => node.id === "enum.switch:enum-team")).toBe(true);
    expect(nodes.some((node) => node.id === "enum.equals:enum-team")).toBe(true);
    expect(nodes.some((node) => node.id === "enum.select")).toBe(true);
    const select = nodes.find((node) => node.id === "enum.select:enum-team");
    expect(select?.title).toBe("Select Team");
    expect(select?.nodeType).toBe("enum.select");
    expect(select?.defaultData).toMatchObject({
      enumGuid: "enum-team",
      "default:index": "Red",
    });
  });

  it.each([
    ["enum.toInt", "Team to Int", "in"],
    ["enum.fromInt", "Int to Team", "out"],
    ["enum.fromString", "String to Team", "out"],
    ["enum.forEach", "For Each Team", "value"],
  ])("injects a typed %s row named %s whose %s pin is the Enum", (typeId, title, pinId) => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      enums: [{ guid: "enum-team", name: "Team", members: [{ name: "Red", value: 1 }] }],
    });
    const row = nodes.find((node) => node.id === `${typeId}:enum-team`);
    expect(row?.title).toBe(title);
    expect(row?.defaultData).toMatchObject({ enumGuid: "enum-team", members: [{ name: "Red", value: 1 }], title });
    expect(row?.pins?.find((pin) => pin.id === pinId)?.type).toEqual({ kind: "enumRef", guid: "enum-team" });
  });

  it("injects Get Team Count and a typed Set Stats Members row, and no untyped Set Structure Members", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      enums: [{ guid: "enum-team", name: "Team", members: [{ name: "Red", value: 1 }] }],
      structures: [{ guid: "struct-stats", name: "Stats", fields: [{ id: "health", name: "Health", typeId: "int" }] }],
    });
    expect(nodes.find((node) => node.id === "enum.count:enum-team")?.title).toBe("Get Team Count");
    expect(nodes.some((node) => node.id === "struct.setMembers")).toBe(false);
    const set = nodes.find((node) => node.id === "struct.setMembers:struct-stats");
    expect(set?.title).toBe("Set Stats Members");
    expect(set?.pins?.map((pin) => pin.id)).toEqual(["in", "health", "out"]);
  });

  it.each([
    ["enum.toInt", "Team to Int"],
    ["enum.fromInt", "Int to Team"],
    ["enum.fromString", "String to Team"],
    ["enum.count", "Get Team Count"],
    ["enum.forEach", "For Each Team"],
  ])("refreshes a saved %s node's members and title from its Enum", (typeId, title) => {
    const graph: SerializedGraph = {
      nodes: [{
        id: "node",
        type: typeId,
        position: { x: 0, y: 0 },
        data: { enumGuid: "enum-team", members: [{ name: "Red", value: 1 }], title: "Stale" },
      }],
      edges: [],
    };
    const members = [{ name: "Crimson", value: 1 }, { name: "Blue", value: 2 }];
    const hydrated = hydrateSerializedGraphForEditor(graph, registry, { enums: { "enum-team": { name: "Team", members } } });
    expect(hydrated.nodes[0]?.data.members).toEqual(members);
    expect(hydrated.nodes[0]?.data.title).toBe(title);
  });

  it("rebuilds a Set Structure Members node's field pins from its Structure", () => {
    const graph: SerializedGraph = {
      nodes: [{
        id: "set",
        type: "struct.setMembers",
        position: { x: 0, y: 0 },
        data: { structGuid: "struct-stats", fields: [{ name: "Health", typeId: "int" }], title: "Set Stats Members" },
      }],
      edges: [],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry, {
      structs: { "struct-stats": { name: "Hero Stats", fields: [
        { id: "armor", name: "Armor", typeId: "float" },
        { id: "label", name: "Label", typeId: "string" },
      ] } },
    });
    expect(hydrated.nodes[0]?.data.title).toBe("Set Hero Stats Members");
    expect((hydrated.nodes[0]?.data.__pins as Array<{ id: string }>).map((pin) => pin.id)).toEqual(["in", "armor", "label", "out"]);
  });

  it("passes typeClassId onto Get/Set palette rows", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      classId: "Hero",
      graph: {
        nodes: [],
        edges: [],
        members: [
          {
            id: "var-1",
            kind: "variable",
            name: "Stats",
            typeId: "struct",
            typeClassId: "struct-stats",
          },
        ],
      },
    });
    const get = nodes.find((node) => node.id === "variables.get:Hero:Stats");
    expect(get?.defaultData).toMatchObject({
      typeId: "struct",
      typeClassId: "struct-stats",
    });
    expect(
      get?.pins?.some(
        (pin) =>
          pin.id === "value" &&
          (pin.type as { kind?: string; guid?: string }).guid === "struct-stats",
      ),
    ).toBe(true);
  });

  it("stamps Array container onto Get palette pins", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      classId: "Hero",
      graph: {
        nodes: [],
        edges: [],
        members: [
          {
            id: "var-1",
            kind: "variable",
            name: "Hits",
            typeId: "rotator",
            container: "array",
          },
        ],
      },
    });
    const get = nodes.find((node) => node.id === "variables.get:Hero:Hits");
    expect(get?.defaultData).toMatchObject({
      typeId: "rotator",
      container: "array",
    });
    expect(
      get?.pins?.some(
        (pin) =>
          pin.id === "value" && (pin.type as { kind?: string }).kind === "array",
      ),
    ).toBe(true);
  });
});

describe("Add Node from a dragged pin", () => {
  const parents: Record<string, string> = { Door: "Actor", MyDoor: "Door" };
  const parentOf = (id: string) => parents[id] ?? engineParentOf(id) ?? null;
  const rule = scriptPinCompatibility(classHierarchyFromParentOf(parentOf));
  const output = (type: SerializedPin["type"]): SerializedPin => ({ id: "out", name: "Out", kind: "data", direction: "out", type });
  const execOut: SerializedPin = { id: "execOut", name: "then", kind: "exec", direction: "out", type: { kind: "exec" } };
  const cable = { id: "cable", classId: "CableComponent", properties: {} };
  const myDoor = (components: Array<typeof cable> = []) =>
    scriptPaletteNodes(registry, {
      parentClass: "Door",
      classId: "MyDoor",
      parentOf,
      graph: { nodes: [], edges: [], components, members: [{ id: "hp", kind: "variable", name: "Health", typeId: "float" }] },
      otherClassGraphs: {
        Door: { nodes: [], edges: [], members: [{ id: "open", kind: "variable", name: "Is Open", typeId: "bool" }] },
      },
    });
  const suggested = (nodes: ReturnType<typeof myDoor>, pin: SerializedPin) =>
    filterPaletteForPin(nodes, pin, rule).map((node) => node.id);

  it("offers Get 2D Joystick Movement Vector from a placed actor's pin and by name", () => {
    const nodes = myDoor();
    const id = "input.get2DJoystickMovementVector";
    expect(suggested(nodes, output({ kind: "objectRef", classId: "SceneLayerActor" }))).toContain(id);
    expect(suggested(nodes, output({ kind: "objectRef", classId: "2DJoystickComponent" }))).not.toContain(id);
    for (const query of ["joystick", "movement vector"]) {
      expect(searchPaletteNodes(nodes, query).map((node) => node.id)).toContain(id);
    }
  });

  it.each([
    ["another object's component", []],
    ["a component the Class owns", [cable]],
  ])("lists the members of %s only from a pin dragged into their Target", (_, components) => {
    const nodes = myDoor(components);
    const setMaterial = "variables.set:CableComponent:Material";
    expect(nodes.map((node) => node.id)).toContain(setMaterial);
    expect(suggested(nodes, output({ kind: "assetRef", assetType: "Material" }))).not.toContain(setMaterial);
    expect(suggested(nodes, execOut)).not.toContain(setMaterial);
    expect(suggested(nodes, output({ kind: "objectRef", classId: "CableComponent" }))).toContain(setMaterial);
  });

  it("lists engine nodes whose object input must be wired only from a pin dragged into it", () => {
    const nodes = myDoor();
    expect(nodes.map((node) => node.id)).toContain("light.setIntensity");
    expect(suggested(nodes, output({ kind: "float" }))).not.toContain("light.setIntensity");
    expect(suggested(nodes, execOut)).not.toContain("light.setIntensity");
    expect(suggested(nodes, output({ kind: "objectRef", classId: "LightComponent" }))).toContain("light.setIntensity");
    // An unresolved wildcard names no object, so it supplies no Target.
    expect(suggested(nodes, output({ kind: "resolvingWildcard" }))).not.toContain("light.setIntensity");
    // Destroy Actor's Actor input reads Self while unwired.
    expect(suggested(nodes, execOut)).toContain("actor.destroy");
    // Attach to Bone's Actor reads Self, but its Target must be wired.
    expect(suggested(nodes, execOut)).not.toContain("actor.attachToBone");
    expect(suggested(nodes, output({ kind: "objectRef", classId: "Actor" }))).toContain("actor.attachToBone");
  });

  it.each([
    ["an Object class", "Object"],
    ["a Game Instance class", "GameInstance"],
    ["a Function Library", "FunctionLibrary"],
  ])("lists an Actor node whose Target reads Self only from a pin dragged into its Target in %s", (_, parentClass) => {
    const nodes = scriptPaletteNodes(registry, { parentClass, classId: "Gadget", parentOf, graph: { nodes: [], edges: [] } });
    const destroy = nodes.find((node) => node.id === "actor.destroy");
    expect(destroy?.pins?.find((pin) => pin.id === "target")?.selfWhenUnwired).toBeUndefined();
    expect(suggested(nodes, execOut)).not.toContain("actor.destroy");
    expect(suggested(nodes, execOut)).not.toContain("transform.setLocation");
    expect(suggested(nodes, output({ kind: "objectRef", classId: "Actor" }))).toContain("actor.destroy");
    // In an Actor class the same rows read Self, so an exec drag lists them.
    expect(suggested(myDoor(), execOut)).toEqual(expect.arrayContaining(["actor.destroy", "transform.setLocation"]));
  });

  it("ranks the dragged object's own members first, then rows whose Target it reaches through a parent class", () => {
    const ids = suggested(myDoor(), output({ kind: "objectRef", classId: "CableComponent" }));
    const own = ids.filter((id) => id.includes(":CableComponent:"));
    expect(own).toContain("variables.set:CableComponent:Material");
    expect(ids.slice(0, own.length)).toEqual(own);
    // Set Visibility takes any Actor Component; Cast to takes no Target, so it follows.
    const setVisibility = ids.indexOf("component.setVisibility");
    expect(setVisibility).toBeGreaterThanOrEqual(own.length);
    expect(setVisibility).toBeLessThan(ids.indexOf("casting.cast:CableComponent"));
  });

  it("offers the host's own and parent Classes' variables on a dragged reference, through a Target", () => {
    const nodes = myDoor([cable]);
    const ids = suggested(nodes, output({ kind: "objectRef", classId: "MyDoor" }));
    expect(ids.slice(0, 2)).toEqual(
      expect.arrayContaining(["variables.get:target:MyDoor:Health", "variables.set:target:MyDoor:Health"]),
    );
    expect(ids).toContain("variables.get:target:MyDoor:Cable");
    expect(ids).toContain("variables.set:target:Door:Is Open");
    const getHealth = nodes.find((node) => node.id === "variables.get:target:MyDoor:Health")!;
    // The member id ties a placed node to renames and deletes of Health.
    expect(getHealth.defaultData).toMatchObject({ classId: "MyDoor", variableId: "hp", variableName: "Health", implicitSelf: false });
    expect(getHealth.pins?.find((pin) => pin.id === "target")?.type).toEqual(objectRef("MyDoor"));
    // Without a dragged pin Context Sensitive hides them; a Float drag still sets Health on Self.
    expect(getHealth.outOfContext).toBe(true);
    const fromFloat = suggested(nodes, output({ kind: "float" }));
    expect(fromFloat).toContain("variables.set:MyDoor:Health");
    expect(fromFloat).not.toContain("variables.set:target:MyDoor:Health");
  });

  it("offers a default actor's wrappers from its reference as its class's members, and never from a plain Actor", () => {
    const nodes = myDoor();
    const wrappers = ["functions.call:2DTextActor:Set Text", "variables.get:2DTextActor:Text", "variables.set:2DTextActor:Text"];
    const fromText = suggested(nodes, output({ kind: "objectRef", classId: "2DTextActor" }));
    expect(fromText).toEqual(expect.arrayContaining(wrappers));
    expect(fromText).toContain("flow.dispatcher.bind:2DTextActor:On Text Changed");
    const category = (id: string) =>
      paletteClassMemberCategory(nodes.find((node) => node.id === id)!, output({ kind: "objectRef", classId: "2DTextActor" }), rule);
    expect(category("functions.call:2DTextActor:Set Text")).toBe("Class Functions");
    expect(category("variables.get:2DTextActor:Text")).toBe("Class Variables");
    expect(nodes.find((node) => node.id === "functions.call:2DTextActor:Set Text")?.defaultData)
      .toMatchObject({ classId: "2DTextActor", runtime: "setText", forwardComponentClassId: "2DTextComponent", implicitSelf: false });
    const fromActor = suggested(nodes, output({ kind: "objectRef", classId: "Actor" }));
    for (const id of wrappers) expect(fromActor).not.toContain(id);
    // A Light Actor reaches the Light Component nodes, whose Target accepts it, and its own wrappers.
    const fromLight = suggested(nodes, output({ kind: "objectRef", classId: "LightActor" }));
    expect(fromLight).toEqual(expect.arrayContaining(["light.setIntensity", "variables.set:LightActor:Intensity"]));
    expect(fromActor).not.toContain("light.setIntensity");
  });

  it("validates a wrapper and a Light Component node wired from default actor references", () => {
    const rows = myDoor();
    const data = (id: string, extra: Record<string, unknown> = {}) => ({ ...rows.find((node) => node.id === id)!.defaultData, ...extra });
    const graph: SerializedGraph = {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "label", type: "actor.getOfClass", position: { x: 0, y: 100 }, data: { "default:classId": "2DTextActor" } },
        { id: "lamp", type: "actor.getOfClass", position: { x: 0, y: 200 }, data: { "default:classId": "LightActor" } },
        { id: "set", type: "functions.call", position: { x: 300, y: 0 }, data: data("functions.call:2DTextActor:Set Text", { "default:text": "Hi" }) },
        { id: "light", type: "light.setIntensity", position: { x: 600, y: 0 }, data: { "default:intensity": 2 } },
      ],
      edges: [
        { id: "e1", source: "begin", sourceHandle: "execOut", target: "set", targetHandle: "exec" },
        { id: "e2", source: "set", sourceHandle: "then", target: "light", targetHandle: "execIn" },
        { id: "e3", source: "label", sourceHandle: "out", target: "set", targetHandle: "target" },
        { id: "e4", source: "lamp", sourceHandle: "out", target: "light", targetHandle: "target" },
      ],
    };
    const options = { assetGuid: "director", graphId: "main", classId: "Director", members: classMemberSymbolsFromGraphs({ Director: graph }),
      hierarchy: classHierarchyFromParentOf(parentOf) };
    expect(validateSerializedGraph(graph, options).filter((entry) => entry.severity === "error")).toEqual([]);
    // A plain Actor is not a Light Actor: the accepted class does not widen the Target to every actor.
    const plain = { ...graph, nodes: graph.nodes.map((node) => node.id === "lamp" ? { ...node, data: { "default:classId": "Actor" } } : node) };
    expect(validateSerializedGraph(plain, options).map((entry) => entry.code)).toContain("type.mismatch");
  });

  it("lists only Cast to rows up or down the dragged class's hierarchy under Context Sensitive", () => {
    const nodes = myDoor();
    const related = scriptClassesRelated(classHierarchyFromParentOf(parentOf));
    const casts = (pin: SerializedPin) =>
      filterPaletteForPin(nodes, pin, rule, undefined, related).filter((node) => node.nodeType === "casting.cast").map((node) => node.id);
    expect(nodes.map((node) => node.id)).toEqual(
      expect.arrayContaining(["casting.cast:2DMaskComponent", "casting.cast:2DJoystickComponent", "casting.cast:Door"]),
    );
    const fromJoystick = casts(output({ kind: "objectRef", classId: "2DJoystickComponent" }));
    expect(fromJoystick).toEqual(expect.arrayContaining([
      "casting.cast:2DJoystickComponent",
      "casting.cast:ActorComponent",
    ]));
    expect(fromJoystick).not.toContain("casting.cast:2DMaskComponent");
    expect(fromJoystick).not.toContain("casting.cast:Object");
    expect(fromJoystick).not.toContain("casting.cast:Door");
    // Down the hierarchy too: an Actor reaches Door and MyDoor, never a component.
    const fromActor = casts(output({ kind: "objectRef", classId: "Actor" }));
    expect(fromActor).toEqual(expect.arrayContaining(["casting.cast:Door", "casting.cast:MyDoor", "casting.cast:Actor"]));
    expect(fromActor).not.toContain("casting.cast:2DJoystickComponent");
    expect(casts(output({ kind: "classRef", classId: "Door" }))).not.toContain("casting.cast:ActorComponent");
    // A plain Object reaches every class but Object itself.
    const fromObject = casts(output({ kind: "objectRef", classId: "Object" }));
    expect(fromObject).toEqual(expect.arrayContaining(["casting.cast:2DMaskComponent", "casting.cast:Door"]));
    expect(fromObject).not.toContain("casting.cast:Object");
    // Without the rule every Cast to row still connects to an object.
    expect(filterPaletteForPin(nodes, output({ kind: "objectRef", classId: "2DJoystickComponent" }), rule).map((node) => node.id))
      .toContain("casting.cast:2DMaskComponent");
  });

  it("labels the dragged class's own and inherited members Class Variables and Class Functions", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Door",
      classId: "MyDoor",
      parentOf,
      graph: { nodes: [], edges: [], members: [{ id: "hp", kind: "variable", name: "Health", typeId: "float" }] },
      otherClassGraphs: {
        Door: { nodes: [], edges: [], members: [{ id: "swing", kind: "function", name: "Swing" }] },
      },
    });
    const category = (id: string, classId = "MyDoor") =>
      paletteClassMemberCategory(nodes.find((node) => node.id === id)!, output({ kind: "objectRef", classId }), rule);
    expect(category("variables.get:target:MyDoor:Health")).toBe("Class Variables");
    expect(category("functions.call:Door:Swing")).toBe("Class Functions");
    expect(category("functions.call:2DSliderComponent:Set Value", "2DSliderComponent")).toBe("Class Functions");
    // The Self row without a Target, another class's member and a non-member row stay plain.
    expect(category("variables.get:MyDoor:Health")).toBeUndefined();
    expect(category("functions.call:2DSliderComponent:Set Value")).toBeUndefined();
    expect(category("casting.cast:MyDoor")).toBeUndefined();
    // A parent's member is not one of a parent reference's children.
    expect(category("variables.get:target:MyDoor:Health", "Door")).toBeUndefined();
  });

  it("labels only the dragged class's own dispatcher rows Class Event Dispatchers, never Create Event", () => {
    const dispatcher = (id: string, name: string) =>
      ({ id, kind: "dispatcher" as const, name, pins: [{ name: "Amount", typeId: "float", direction: "in" as const }] });
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Door",
      classId: "MyDoor",
      parentOf,
      graph: { nodes: [], edges: [] },
      otherClassGraphs: {
        Hero: {
          nodes: [],
          edges: [],
          members: [
            { id: "note", kind: "variable", name: "Note", typeId: "string" },
            { id: "describe", kind: "function", name: "Describe" },
            dispatcher("hit", "On Hit"),
          ],
        },
        Lamp: { nodes: [], edges: [], members: [dispatcher("lit", "On Lit")] },
      },
    });
    const heroOut = output({ kind: "objectRef", classId: "Hero" });
    const tagged = (label: string) =>
      nodes.filter((node) => paletteClassMemberCategory(node, heroOut, rule) === label).map((node) => node.id).sort();
    expect(tagged("Class Variables")).toEqual(["variables.get:Hero:Note", "variables.set:Hero:Note"]);
    expect(tagged("Class Functions")).toEqual(["functions.call:Hero:Describe"]);
    const dispatcherRows = tagged("Class Event Dispatchers");
    expect(dispatcherRows).toEqual(expect.arrayContaining([
      "flow.dispatcher.call:Hero:On Hit",
      "flow.dispatcher.bind:Hero:On Hit",
    ]));
    expect(dispatcherRows.every((id) => id.includes(":Hero:On Hit"))).toBe(true);
    // Create Event (bare or for any dispatcher) and Add Custom Event take any object: never a member.
    for (const id of ["flow.delegate.create:for:Hero:On Hit", "flow.delegate.create:for:Lamp:On Lit", "flow.event.custom:for:Lamp:On Lit"]) {
      const row = nodes.find((node) => node.id === id);
      expect(row, id).toBeDefined();
      expect(paletteClassMemberCategory(row!, heroOut, rule), id).toBeUndefined();
    }
  });

  it("still offers a custom event and Create Event for a dispatcher from its dragged Event pin", () => {
    const onDamaged = { id: "d", kind: "dispatcher" as const, name: "On Damaged", pins: [{ name: "Damage", typeId: "float", direction: "in" as const }] };
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      classId: "Enemy",
      parentOf,
      graph: { nodes: [], edges: [], members: [onDamaged] },
    });
    const bindEvent = nodes.find((node) => node.id === "flow.dispatcher.bind:Enemy:On Damaged")!.pins!.find((pin) => pin.id === "event")!;
    expect(suggested(nodes, bindEvent)).toEqual(
      expect.arrayContaining(["flow.event.custom:for:Enemy:On Damaged", "flow.delegate.create:for:Enemy:On Damaged"]),
    );
  });

  it("offers Create Event and Add Custom Event for a dispatcher only from a matching delegate pin", () => {
    const dispatcher = (id: string, name: string, typeId: string) =>
      ({ id, kind: "dispatcher" as const, name, pins: [{ name: "Value", typeId, direction: "in" as const }] });
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Door",
      classId: "MyDoor",
      parentOf,
      graph: { nodes: [], edges: [] },
      otherClassGraphs: {
        Hero: { nodes: [], edges: [], members: [dispatcher("hit", "On Hit", "float")] },
        Lamp: { nodes: [], edges: [], members: [dispatcher("lit", "On Lit", "string")] },
      },
    });
    const forRows = (ids: string[]) =>
      ids.filter((id) => id.startsWith("flow.delegate.create:for:") || id.startsWith("flow.event.custom:for:"));
    const fromHero = suggested(nodes, output({ kind: "objectRef", classId: "Hero" }));
    expect(forRows(fromHero)).toEqual([]);
    expect(fromHero).toEqual(expect.arrayContaining(["flow.dispatcher.call:Hero:On Hit", "flow.dispatcher.bind:Hero:On Hit"]));
    // The generic Create Event still takes the object whose event or function it runs.
    expect(fromHero).toContain("flow.delegate.create");
    expect(forRows(suggested(nodes, output({ kind: "classRef", classId: "Hero" })))).toEqual([]);
    expect(forRows(suggested(nodes, { ...execOut, id: "execIn", direction: "in" }))).toEqual([]);

    const bindEvent = nodes.find((node) => node.id === "flow.dispatcher.bind:Hero:On Hit")!.pins!.find((pin) => pin.id === "event")!;
    expect(forRows(suggested(nodes, bindEvent)).sort()).toEqual([
      "flow.delegate.create:for:Hero:On Hit",
      "flow.event.custom:for:Hero:On Hit",
    ]);
    const createRow = nodes.find((node) => node.id === "flow.delegate.create:for:Hero:On Hit")!;
    expect(paletteConnectPin(createRow, bindEvent, rule)?.id).toBe("event");
    const eventRow = nodes.find((node) => node.id === "flow.event.custom:for:Hero:On Hit")!;
    expect(paletteConnectPin(eventRow, bindEvent, rule)?.id).toBe("OutputDelegate");
  });
});

describe("ScriptPaletteCache", () => {
  const libraryParentOf = (id: string) => {
    if (id.startsWith("Class")) return "Actor";
    if (id === "MathLib") return "FunctionLibrary";
    if (id === "FunctionLibrary") return "Object";
    if (id === "Hero") return "Actor";
    if (id === "Actor") return "Object";
    return null;
  };

  const addPins = [
    { name: "exec", typeId: "exec", direction: "in" as const },
    { name: "a", typeId: "float", direction: "in" as const },
    { name: "b", typeId: "float", direction: "in" as const },
    { name: "then", typeId: "exec", direction: "out" as const },
    { name: "result", typeId: "float", direction: "out" as const },
  ];

  const thousandClasses = Object.fromEntries(
    Array.from({ length: 1000 }, (_, index) => [
      `Class${index}`,
      { nodes: [], edges: [] },
    ]),
  ) as Record<string, SerializedGraph>;

  const members = [
    {
      id: "fn-foo",
      kind: "function" as const,
      name: "Foo",
    },
  ];

  function paletteOptions(graph: SerializedGraph) {
    return {
      parentClass: "Actor",
      classId: "Hero",
      parentOf: libraryParentOf,
      graph,
      otherClassGraphs: thousandClasses,
      functionLibraries: [
        {
          classId: "MathLib",
          parentClass: "FunctionLibrary",
          functions: [{ name: "Add", pins: addPins }],
        },
      ],
    };
  }

  it("omits Cast-to-Class and FL Call rows when injectors are deferred", () => {
    const nodes = scriptPaletteNodes(
      registry,
      paletteOptions({
        nodes: [],
        edges: [],
        members,
      }),
      { injectors: false },
    );
    expect(nodes.some((node) => node.id === "debug.log")).toBe(true);
    expect(nodes.some((node) => node.id.startsWith("casting.cast:"))).toBe(
      false,
    );
    expect(nodes.some((node) => node.id === "functions.call:MathLib:Add")).toBe(
      false,
    );
  });

  it("does not rebuild a ~1000-class injector set on an unrelated graph data edit", () => {
    const cache = new ScriptPaletteCache();
    const first = scriptPaletteNodes(
      registry,
      paletteOptions({
        nodes: [
          {
            id: "log-1",
            type: "debug.log",
            position: { x: 0, y: 0 },
            data: { message: "hello" },
          },
        ],
        edges: [],
        members,
      }),
      { injectors: true, cache },
    );
    expect(cache.injectors).toBe(1);
    expect(first.some((node) => node.id === "casting.cast:Actor")).toBe(true);
    expect(first.some((node) => node.id === "casting.cast:Class999")).toBe(
      true,
    );
    expect(first.some((node) => node.id === "functions.call:MathLib:Add")).toBe(
      true,
    );

    const second = scriptPaletteNodes(
      registry,
      paletteOptions({
        nodes: [
          {
            id: "log-1",
            type: "debug.log",
            position: { x: 40, y: 80 },
            data: { message: "changed" },
          },
        ],
        edges: [],
        members,
      }),
      { injectors: true, cache },
    );
    expect(cache.injectors).toBe(1);
    expect(second).toBe(first);
  });
});

describe("Format String and Select hydration", () => {
  it("regenerates Format String argument pins and prunes them when Format is wired", () => {
    const inputPin = formatArgPinId("input");
    const countPin = formatArgPinId("count");
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "lit",
          type: "literal.makeString",
          position: { x: 0, y: 0 },
          data: { "default:in": "wired" },
        },
        {
          id: "fmt",
          type: "string.format",
          position: { x: 80, y: 0 },
          data: {
            "default:format": "{input} {count}",
            __pins: [
              {
                id: "format",
                name: "Format",
                kind: "data",
                direction: "in",
                type: { kind: "string" },
              },
              {
                id: inputPin,
                name: "input",
                kind: "data",
                direction: "in",
                type: { kind: "boxedWildcard" },
              },
              {
                id: countPin,
                name: "count",
                kind: "data",
                direction: "in",
                type: { kind: "boxedWildcard" },
              },
              {
                id: "out",
                name: "Out",
                kind: "data",
                direction: "out",
                type: { kind: "string" },
              },
            ],
          },
        },
        {
          id: "src",
          type: "literal.makeInt",
          position: { x: 0, y: 40 },
          data: { "default:in": 3 },
        },
      ],
      edges: [
        {
          id: "arg-edge",
          source: "src",
          target: "fmt",
          sourceHandle: "out",
          targetHandle: countPin,
        },
        {
          id: "format-edge",
          source: "lit",
          target: "fmt",
          sourceHandle: "out",
          targetHandle: "format",
        },
      ],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    const pins = hydrated.nodes.find((node) => node.id === "fmt")?.data
      .__pins as Array<{ id: string }>;
    expect(pins?.map((pin) => pin.id)).toEqual(["format", "out"]);
    expect(hydrated.nodes.find((node) => node.id === "fmt")?.data.formatWired).toBe(
      true,
    );
    expect(hydrated.nodes.find((node) => node.id === "fmt")?.data["default:format"]).toBe(
      "{input} {count}",
    );
    expect(hydrated.edges.map((edge) => edge.id)).toEqual(["format-edge"]);
  });

  it("restores Format String argument pins from the retained default after disconnect", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "fmt",
          type: "string.format",
          position: { x: 0, y: 0 },
          data: {
            "default:format": "{player}",
            formatWired: true,
            __pins: [
              {
                id: "format",
                name: "Format",
                kind: "data",
                direction: "in",
                type: { kind: "string" },
              },
              {
                id: "out",
                name: "Out",
                kind: "data",
                direction: "out",
                type: { kind: "string" },
              },
            ],
          },
        },
      ],
      edges: [],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    const pins = hydrated.nodes[0]?.data.__pins as Array<{ id: string; name: string }>;
    expect(hydrated.nodes[0]?.data.formatWired).toBe(false);
    expect(pins?.map((pin) => pin.id)).toEqual([
      "format",
      formatArgPinId("player"),
      "out",
    ]);
  });

  it("hydrates enum Select members, keeps its index default, and drops the wires of a deleted member's option", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "sel",
          type: "enum.select",
          position: { x: 0, y: 0 },
          data: {
            enumGuid: "enum-team",
            members: [
              { name: "Red", value: 1 },
              { name: "Green", value: 2 },
            ],
            "default:index": "Green",
          },
        },
        {
          id: "lit",
          type: "literal.makeFloat",
          position: { x: 0, y: 40 },
          data: { "default:in": 1 },
        },
        {
          id: "sink",
          type: "literal.makeFloat",
          position: { x: 80, y: 40 },
          data: {},
        },
      ],
      edges: [
        {
          id: "keep",
          source: "lit",
          target: "sel",
          sourceHandle: "out",
          targetHandle: selectOptionPinId("Red"),
        },
        {
          id: "drop",
          source: "lit",
          target: "sel",
          sourceHandle: "out",
          targetHandle: selectOptionPinId("Green"),
        },
        {
          id: "out-edge",
          source: "sel",
          target: "sink",
          sourceHandle: "out",
          targetHandle: "in",
        },
      ],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry, {
      enums: {
        "enum-team": {
          name: "Team",
          members: [
            { name: "Red", value: 1 },
            { name: "Blue", value: 2 },
          ],
        },
      },
    });
    const data = hydrated.nodes.find((node) => node.id === "sel")?.data;
    expect(data?.title).toBe("Select Team");
    // A value naming a member the Enum no longer has stays; validation reports it.
    expect(data?.["default:index"]).toBe("Green");
    const pins = data?.__pins as Array<{ id: string }>;
    expect(pins?.map((pin) => pin.id)).toEqual([
      "index",
      selectOptionPinId("Red"),
      selectOptionPinId("Blue"),
      "out",
    ]);
    expect(hydrated.edges.map((edge) => edge.id).sort()).toEqual([
      "keep",
      "out-edge",
    ]);
  });
});

describe("container constructor hydration", () => {
  it.each([
    {
      type: "array.make",
      count: 2,
      stalePin: "item2",
      expectedPins: ["item0", "item1", "out"],
    },
    {
      type: "map.make",
      count: 2,
      stalePin: "key2",
      expectedPins: ["key0", "value0", "key1", "value1", "out"],
    },
  ])("regenerates $type pins and prunes removed pair edges", ({
    type,
    count,
    stalePin,
    expectedPins,
  }) => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "make",
          type,
          position: { x: 0, y: 0 },
          data: {
            count,
            __pins: [
              { id: "item0", name: "Item 0", direction: "in", kind: "data", type: { kind: "float" } },
              { id: stalePin, name: stalePin, direction: "in", kind: "data", type: { kind: "float" } },
              { id: "out", name: "Out", direction: "out", kind: "data", type: { kind: "array", element: { kind: "float" } } },
            ],
          },
        },
        {
          id: "literal",
          type: "literal.makeFloat",
          position: { x: 0, y: 40 },
          data: { "default:in": 1 },
        },
      ],
      edges: [
        {
          id: "keep",
          source: "literal",
          target: "make",
          sourceHandle: "out",
          targetHandle: type === "map.make" ? "key0" : "item0",
        },
        {
          id: "drop",
          source: "literal",
          target: "make",
          sourceHandle: "out",
          targetHandle: stalePin,
        },
      ],
    };

    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    const pins = hydrated.nodes[0]?.data.__pins as Array<{ id: string }>;
    expect(pins.map((pin) => pin.id)).toEqual(expectedPins);
    expect(hydrated.edges.map((edge) => edge.id)).toEqual(["keep"]);
  });
});

describe("Add Pin hydration", () => {
  const hydratedAddPin = (type: string, data: Record<string, unknown>) =>
    hydrateSerializedGraphForEditor({ nodes: [{ id: "n", type, position: { x: 0, y: 0 }, data }], edges: [] }, registry)
      .nodes[0]?.data.__addPin;

  it.each([
    { type: "array.make", data: {}, side: "in" },
    { type: "array.make", data: { count: 31 }, side: "in" },
    { type: "map.make", data: { count: 0 }, side: "in" },
    { type: "flow.sequence", data: {}, side: "out" },
  ])("offers it on $type with $data, under its $side side", ({ type, data, side }) => {
    expect(hydratedAddPin(type, data)).toEqual({ side, label: "Add Pin" });
  });

  it.each([
    { type: "array.make", data: { count: 32 } },
    { type: "map.make", data: { count: 40 } },
    { type: "flow.sequence", data: { count: 32 } },
    { type: "array.length", data: {} },
  ])("leaves it off $type with $data, also when stale data still carries it", ({ type, data }) => {
    expect(hydratedAddPin(type, data)).toBeUndefined();
    expect(hydratedAddPin(type, { ...data, __addPin: { side: "in", label: "Add Pin" } })).toBeUndefined();
  });
});

describe("sequence hydrate", () => {
  const execPin = (id: string, name: string, direction: "in" | "out") =>
    ({ id, name, kind: "exec", direction, type: { kind: "exec" } });
  const sequenceGraph = (count: number): SerializedGraph => ({
    nodes: [
      {
        id: "seq",
        type: "flow.sequence",
        position: { x: 0, y: 0 },
        data: {
          count,
          // Saved before Outputs changed from 3.
          __pins: [
            execPin("execIn", "exec", "in"),
            execPin("then0", "then_0", "out"),
            execPin("then1", "then_1", "out"),
            execPin("then2", "then_2", "out"),
          ],
        },
      },
      { id: "first", type: "debug.log", position: { x: 80, y: 0 }, data: {} },
      { id: "last", type: "debug.log", position: { x: 80, y: 80 }, data: {} },
    ],
    edges: [
      { id: "then0-wire", source: "seq", target: "first", sourceHandle: "then0", targetHandle: "execIn" },
      { id: "then2-wire", source: "seq", target: "last", sourceHandle: "then2", targetHandle: "execIn" },
    ],
  });

  it("removes Then outputs above Outputs and the wires leaving them", () => {
    const hydrated = hydrateSerializedGraphForEditor(sequenceGraph(2), registry);
    const pins = hydrated.nodes[0]?.data.__pins as Array<{ id: string }>;
    expect(pins.map((pin) => pin.id)).toEqual(["execIn", "then0", "then1"]);
    expect(hydrated.edges.map((edge) => edge.id)).toEqual(["then0-wire"]);
  });

  it("adds Then outputs up to Outputs and keeps existing wires", () => {
    const hydrated = hydrateSerializedGraphForEditor(sequenceGraph(5), registry);
    const pins = hydrated.nodes[0]?.data.__pins as Array<{ id: string }>;
    expect(pins.map((pin) => pin.id)).toEqual(["execIn", "then0", "then1", "then2", "then3", "then4"]);
    expect(hydrated.edges.map((edge) => edge.id)).toEqual(["then0-wire", "then2-wire"]);
  });
});

describe("flow switch hydrate", () => {
  it("regenerates Switch on Int case pins, keeps matching wires, and prunes removed ones", () => {
    const keepPin = "case:1";
    const dropPin = "case:9";
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "sw",
          type: "flow.switchInt",
          position: { x: 0, y: 0 },
          data: {
            cases: [1, "", 1, 2],
            __pins: [
              {
                id: "execIn",
                name: "exec",
                kind: "exec",
                direction: "in",
                type: { kind: "exec" },
              },
              {
                id: keepPin,
                name: "1",
                kind: "exec",
                direction: "out",
                type: { kind: "exec" },
              },
              {
                id: dropPin,
                name: "9",
                kind: "exec",
                direction: "out",
                type: { kind: "exec" },
              },
            ],
          },
        },
        {
          id: "one",
          type: "debug.log",
          position: { x: 80, y: 0 },
          data: {},
        },
        {
          id: "nine",
          type: "debug.log",
          position: { x: 80, y: 40 },
          data: {},
        },
      ],
      edges: [
        {
          id: "keep",
          source: "sw",
          target: "one",
          sourceHandle: keepPin,
          targetHandle: "execIn",
        },
        {
          id: "drop",
          source: "sw",
          target: "nine",
          sourceHandle: dropPin,
          targetHandle: "execIn",
        },
      ],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    expect(hydrated.nodes[0]?.data.cases).toEqual([1, 2]);
    const pins = hydrated.nodes[0]?.data.__pins as Array<{ id: string }>;
    expect(pins.map((pin) => pin.id)).toEqual([
      "execIn",
      "value",
      "case:1",
      "case:2",
      "default",
    ]);
    expect(hydrated.edges.map((edge) => edge.id)).toEqual(["keep"]);
  });

  it("regenerates Switch on String encoded case pins and materializes the same shape", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "sw",
          type: "flow.switchString",
          position: { x: 0, y: 0 },
          data: {
            cases: ["idle", "", "a/b", "idle"],
          },
        },
      ],
      edges: [],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry);
    expect(hydrated.nodes[0]?.data.cases).toEqual(["idle", "a/b"]);
    const pins = hydrated.nodes[0]?.data.__pins as Array<{ id: string }>;
    expect(pins.map((pin) => pin.id)).toEqual([
      "execIn",
      "value",
      "case:idle",
      "case:a%2Fb",
      "default",
    ]);

    const logic = materializeLogicGraph(hydrated, "g");
    expect(logic.nodes[0]?.properties.cases).toEqual(["idle", "a/b"]);
    expect(logic.nodes[0]?.pins.map((pin) => pin.id)).toEqual([
      "execIn",
      "value",
      "case:idle",
      "case:a%2Fb",
      "default",
    ]);
  });
});

describe("validateSerializedGraph material domains", () => {
  it("errors when Register Scene Layer Post-processing uses a surface Material", () => {
    const pins = registry.get("scene-layer.registerPostProcess")!.pins({});
    const diags = validateSerializedGraph(
      {
        id: "event-graph",
        kind: "event",
        nodes: [
          {
            id: "begin",
            typeId: "flow.event.beginPlay",
            position: { x: 0, y: 0 },
            pins: registry.get("flow.event.beginPlay")!.pins({}),
            properties: {},
          },
          {
            id: "reg",
            typeId: "scene-layer.registerPostProcess",
            position: { x: 0, y: 0 },
            pins,
            properties: { "default:material": "bloom" },
          },
        ],
        edges: [
          { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "reg", targetPinId: "execIn" },
        ],
      },
      {
        assetGuid: "g1",
        graphId: "event-graph",
        materialDomains: { bloom: "surface" },
      },
    );
    expect(diags.some((d) => d.code === "material.pinDomain")).toBe(
      true,
    );
  });

  it("accepts a postProcess Material on Register Scene Layer Post-processing", () => {
    const pins = registry.get("scene-layer.registerPostProcess")!.pins({});
    const diags = validateSerializedGraph(
      {
        id: "event-graph",
        kind: "event",
        nodes: [
          {
            id: "begin",
            typeId: "flow.event.beginPlay",
            position: { x: 0, y: 0 },
            pins: registry.get("flow.event.beginPlay")!.pins({}),
            properties: {},
          },
          {
            id: "reg",
            typeId: "scene-layer.registerPostProcess",
            position: { x: 0, y: 0 },
            pins,
            properties: { "default:material": "bloom" },
          },
        ],
        edges: [
          { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "reg", targetPinId: "execIn" },
        ],
      },
      {
        assetGuid: "g1",
        graphId: "event-graph",
        materialDomains: { bloom: "postProcess" },
      },
    );
    expect(
      diags.filter((d) => d.code === "material.pinDomain"),
    ).toEqual([]);
  });
});

describe("hydrate component event bindings", () => {
  it("binds leftover On Click to the sole 2D Button", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "click",
          type: "flow.event.onClick",
          position: { x: 0, y: 0 },
          data: {},
        },
      ],
      edges: [],
      components: [
        { id: "btn-1", classId: "2DButtonComponent", properties: {} },
      ],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry, {
      classId: "Hud",
    });
    expect(hydrated.nodes[0]?.data).toMatchObject({
      componentId: "btn-1",
      eventQualifier: "2D Button",
    });
    expect(String(hydrated.nodes[0]?.data.title)).toContain("(2D Button)");
  });

  it("does not guess On Click among two 2D Buttons", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "click",
          type: "flow.event.onClick",
          position: { x: 0, y: 0 },
          data: {},
        },
      ],
      edges: [],
      components: [
        { id: "btn-1", classId: "2DButtonComponent", properties: {} },
        { id: "btn-2", classId: "2DButtonComponent", properties: {} },
      ],
    };
    const hydrated = hydrateSerializedGraphForEditor(graph, registry, {
      classId: "Hud",
    });
    expect(hydrated.nodes[0]?.data.componentId).toBeUndefined();
    expect(hydrated.nodes[0]?.data.eventQualifier).toBeUndefined();
  });

  it("errors event.missing_component when the bound 2D Button is gone", () => {
    const diags = validateSerializedGraph(
      {
        nodes: [
          {
            id: "click",
            type: "flow.event.onClick",
            position: { x: 0, y: 0 },
            data: { componentId: "btn-1" },
          },
        ],
        edges: [],
        components: [],
      },
      { assetGuid: "hud", graphId: "hud", classId: "Hud" },
    );
    expect(diags.some((d) => d.code === "event.missing_component")).toBe(true);
  });

  it("names a component event by its title when the Class has no such component", () => {
    const diags = validateSerializedGraph(
      { nodes: [{ id: "travel", type: "flow.event.portalActorTraveled", position: { x: 0, y: 0 }, data: {} }], edges: [], components: [] },
      { assetGuid: "hero", graphId: "hero", classId: "Hero", parentOf: (id) => (id === "Hero" ? "Actor" : null) },
    );
    expect(diags.map((d) => [d.code, d.message])).toEqual([["event.missing_component",
      "Event On Actor Traveled needs a component this Class does not have. Add a component that has this event, or delete the event."]]);
  });

  it.each(["PortalComponent", "PortalActor"])("reports nothing for a Link Portal on %s with no Link to: that unlinks the Portal", (owner) => {
    const parentOf = (id: string) => (id === "Hero" ? "Actor" : null);
    const row = scriptPaletteNodes(registry, { parentClass: "Actor", classId: "Hero", parentOf })
      .find((entry) => entry.id === `functions.call:${owner}:Link Portal`)!;
    const diags = validateSerializedGraph({
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "link", type: row.nodeType!, position: { x: 200, y: 0 }, data: { ...row.defaultData } },
      ],
      edges: [{ id: "x", source: "begin", sourceHandle: "execOut", target: "link", targetHandle: "exec" }],
    }, { assetGuid: "hero", graphId: "hero", classId: "Hero", parentOf });
    // Its Target is still needed.
    expect(diags.map((d) => [d.code, d.pinId])).toEqual([["pin.missing_input", "target"]]);
  });

  it("errors event.missing_inherited when the parent custom event is gone", () => {
    const diags = validateSerializedGraph(
      {
        nodes: [
          {
            id: "inherited",
            type: "flow.event.custom",
            position: { x: 0, y: 0 },
            data: {
              name: "On Foo",
              eventQualifier: "Inherited",
              parentClassId: "Pawn",
            },
          },
        ],
        edges: [],
      },
      {
        assetGuid: "hero",
        graphId: "hero",
        classId: "Hero",
        otherClassGraphs: { Pawn: { nodes: [], edges: [], members: [] } },
        parentOf: (id) => (id === "Hero" ? "Pawn" : id === "Pawn" ? "Actor" : null),
      },
    );
    expect(diags.some((d) => d.code === "event.missing_inherited")).toBe(true);
  });
});

describe("subsystems", () => {
  // Inventory: GameSubsystem. Weather: SceneSubsystem, extended by the two
  // instantiated leaves RainWeather and SnowWeather. Hero: Actor. Part:
  // ActorComponent. HudButton: SceneLayerActor. Tools: EditorUtilityObject.
  const parents: Record<string, string> = {
    Inventory: "GameSubsystem",
    Weather: "SceneSubsystem",
    RainWeather: "Weather",
    SnowWeather: "Weather",
    Hero: "Actor",
    Part: "ActorComponent",
    HudButton: "SceneLayerActor",
    Tools: "EditorUtilityObject",
  };
  const parentOf = (id: string) => parents[id];
  const subsystemClasses = [
    { classId: "Inventory", base: "GameSubsystem" as const },
    { classId: "RainWeather", base: "SceneSubsystem" as const },
    { classId: "SnowWeather", base: "SceneSubsystem" as const },
    { classId: "Weather", base: "SceneSubsystem" as const },
  ];
  const inventoryGraph: SerializedGraph = {
    nodes: [],
    edges: [],
    members: [
      { id: "fn-add", kind: "function", name: "Add Item" },
      { id: "var-gold", kind: "variable", name: "Gold", typeId: "int" },
      { id: "evt-refresh", kind: "event", name: "On Refresh" },
    ],
  };

  const getNode = (id: string, classId: string) => ({
    id,
    type: "subsystem.get",
    position: { x: 0, y: 0 },
    data: { classId },
  });

  function validateOn(hostClassId: string, nodes: SerializedGraph["nodes"]) {
    return validateSerializedGraph(
      { nodes, edges: [] },
      {
        assetGuid: hostClassId,
        graphId: "main",
        classId: hostClassId,
        parentOf,
        subsystemClasses,
      },
    );
  }

  it.each(["GameSubsystem", "SceneSubsystem"])(
    "seeds only an auto-disabled Event On Init for a new %s class",
    (parentClass) => {
      const graph = createDefaultLogicGraphSerialized(registry, { parentClass });
      expect(graph.nodes.map((node) => [node.type, node.data.autoDisabled])).toEqual([["flow.event.init", true]]);
      expect(graph.edges).toEqual([]);
    },
  );

  it("injects one pure Get row per project subsystem class, typed to that class", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      classId: "Hero",
      parentOf,
      subsystemClasses,
    });
    const rows = nodes.filter((node) => node.nodeType === "subsystem.get");
    expect(rows.map((row) => [row.id, row.title, row.category])).toEqual([
      ["subsystem.get:Inventory", "Get Inventory", "game-subsystems"],
      ["subsystem.get:RainWeather", "Get RainWeather", "scene-subsystems"],
      ["subsystem.get:SnowWeather", "Get SnowWeather", "scene-subsystems"],
      ["subsystem.get:Weather", "Get Weather", "scene-subsystems"],
    ]);
    const inventory = rows[0]!;
    expect(inventory.pure).toBe(true);
    expect(inventory.defaultData).toEqual({ classId: "Inventory" });
    expect(inventory.pins).toEqual([
      expect.objectContaining({ id: "subsystem", direction: "out", type: objectRef("Inventory") }),
    ]);
    expect(inventory.outOfContext).toBeUndefined();
    expect(nodes.some((node) => node.id === "subsystem.get")).toBe(false);
    expect(nodes.some((node) => node.id === "gameInstance.get")).toBe(true);
  });

  it("offers no Get Subsystem or Get Game Instance rows in editor utility graphs", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "EditorUtilityObject",
      classId: "Tools",
      parentOf,
      subsystemClasses,
    });
    expect(nodes.some((node) => node.nodeType === "subsystem.get")).toBe(false);
    expect(nodes.some((node) => node.id === "gameInstance.get")).toBe(false);
  });

  it("offers a Scene's own script one Get row per placed actor and component, and drops its placed-component member rows", () => {
    const sceneActors = [{ id: "hero", name: "Hero", classId: "Actor", components: [
      { id: "body", classId: "MeshComponent", name: "Body" }, { id: "light", classId: "PointLightComponent", name: "Point Light" },
    ] }];
    const host = { parentClass: "Scene", classId: "Scene:level", parentOf,
      sceneDocuments: [{ guid: "level", name: "Level", actors: [{ name: "Hero", components: [{ id: "body", classId: "MeshComponent" }] }] }] };
    const nodes = scriptPaletteNodes(registry, { ...host, ownedActors: sceneActors });
    const rows = nodes.filter((node) => (node.nodeType ?? node.id).startsWith("scene.getOwned"));
    expect(rows.map((row) => [row.title, row.outOfContext ?? false])).toEqual([
      ["Get Hero", false], ["Get Body (Hero)", false], ["Get Point Light (Hero)", false],
    ]);
    expect(rows[1]?.pins).toEqual([expect.objectContaining({ id: "component", type: objectRef("MeshComponent") })]);
    expect(nodes.some((node) => node.nodeType === "variables.get" && node.defaultData?.componentId === "body")).toBe(false);
    const layerScript = scriptPaletteNodes(registry, { parentClass: "SceneLayer", classId: "SceneLayer:hud", parentOf, ownedActors: sceneActors });
    expect(layerScript.some((node) => node.id === "casting.cast:SceneLayer:hud")).toBe(false);
    // Without its own actors (any other Class) there are no such rows, and the Scene's member rows stay.
    const other = scriptPaletteNodes(registry, host);
    expect(other.some((node) => (node.nodeType ?? node.id).startsWith("scene.getOwned"))).toBe(false);
    expect(other.some((node) => node.nodeType === "variables.get" && node.defaultData?.componentId === "body")).toBe(true);
  });

  it("offers a Scene's own script one Get <Name> Timeline Clip row per clip, with the Timeline Clip nodes", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Scene", classId: "Scene:level", parentOf,
      ownedActors: [], ownedTimelineClips: [{ id: "intro", name: "Intro" }, { id: "door", name: "Door Open" }],
    });
    const rows = nodes.filter((node) => node.nodeType === "scene.getOwnedTimelineClip");
    expect(rows.map((row) => [row.title, row.defaultData])).toEqual([
      ["Get Intro Timeline Clip", { sceneTimelineClipId: "intro", sceneTimelineClipName: "Intro" }],
      ["Get Door Open Timeline Clip", { sceneTimelineClipId: "door", sceneTimelineClipName: "Door Open" }],
    ]);
    expect(rows[0]?.pins).toEqual([expect.objectContaining({ id: "clip", type: objectRef("TimelineClip") })]);
    expect(nodes.some((node) => node.id === "scene.getOwnedTimelineClip")).toBe(false);
    const clipNodes = nodes.filter((node) => (node.nodeType ?? node.id).startsWith("timelineClip."));
    expect(clipNodes.map((node) => node.title)).toEqual(expect.arrayContaining([
      "Play Timeline Clip", "Play Timeline Clip From Start", "Reverse Timeline Clip", "Pause Timeline Clip", "Stop Timeline Clip",
      "Set Timeline Clip Position", "Set Timeline Clip Play Rate", "Set Timeline Clip Loop Mode",
      "Get Timeline Clip Position", "Get Timeline Clip Length", "Get Timeline Clip Play Rate", "Is Timeline Clip Playing", "Is Timeline Clip Reversed",
    ]));
  });

  it("never offers Cast to the hidden Subsystem base", () => {
    const ids = scriptPaletteNodes(registry, { parentClass: "Actor", parentOf, subsystemClasses }).map(
      (node) => node.id,
    );
    expect(ids).not.toContain("casting.cast:Subsystem");
    expect(ids).toContain("casting.cast:GameSubsystem");
    expect(ids).toContain("casting.cast:SceneSubsystem");
  });

  it("lists the subsystem's Call, Get, Set and Call event rows first when dragging from Get", () => {
    const nodes = scriptPaletteNodes(registry, {
      parentClass: "Actor",
      classId: "Hero",
      parentOf,
      otherClassGraphs: { Inventory: inventoryGraph },
      subsystemClasses,
    });
    const output = nodes.find((node) => node.id === "subsystem.get:Inventory")!.pins![0]!;
    const hierarchy = classHierarchyFromParentOf((id) => parents[id] ?? null);
    const suggested = filterPaletteForPin(nodes, output, scriptPinCompatibility(hierarchy)).map(
      (node) => node.id,
    );
    const members = [
      "functions.call:Inventory:Add Item",
      "variables.get:Inventory:Gold",
      "variables.set:Inventory:Gold",
      "flow.event.call:Inventory:On Refresh",
    ];
    expect(suggested.slice(0, members.length)).toEqual(expect.arrayContaining(members));
  });

  it("rebuilds a saved Get node's typed pin and title from its class", () => {
    const hydrated = hydrateSerializedGraphForEditor(
      {
        nodes: [
          {
            id: "get",
            type: "subsystem.get",
            position: { x: 0, y: 0 },
            data: {
              classId: "Weather",
              title: "Get Subsystem",
              __pins: registry.get("subsystem.get")!.pins({}),
            },
          },
        ],
        edges: [],
      },
      registry,
    );
    expect(hydrated.nodes[0]!.data.title).toBe("Get Weather");
    expect(hydrated.nodes[0]!.data.__pins).toEqual([
      expect.objectContaining({ id: "subsystem", type: objectRef("Weather") }),
    ]);
  });

  it("errors when a Get targets a class outside the subsystem lineages", () => {
    const diagnostics = validateOn("Hero", [getNode("get", "Hero"), getNode("missing", "Gone")]);
    const codes = diagnostics.map((entry) => [entry.nodeId, entry.code]);
    // The engine bases read as the editor names them, not by their class ids.
    expect(diagnostics.find((entry) => entry.nodeId === "missing" && entry.code === "subsystem.not_subsystem")?.message).toBe(
      "Gone is not a Game Subsystem or Scene Subsystem Class. Choose a subsystem Class on Get Subsystem.",
    );
    expect(codes).toEqual(
      expect.arrayContaining([
        ["get", "subsystem.not_subsystem"],
        ["missing", "subsystem.not_subsystem"],
      ]),
    );
  });

  it("errors when a Get has no Class chosen or no subsystem of its Class is created", () => {
    const errors = (classes: typeof subsystemClasses) =>
      validateSerializedGraph(
        { nodes: [getNode("empty", ""), getNode("base", "GameSubsystem"), getNode("leaf", "RainWeather")], edges: [] },
        { assetGuid: "Hero", graphId: "main", classId: "Hero", parentOf, subsystemClasses: classes },
      ).filter((entry) => entry.severity === "error").map((entry) => [entry.nodeId, entry.code]);
    // The project's one Game Subsystem is what Get Game Subsystem reads; a project without one has none to read.
    expect(errors(subsystemClasses)).toEqual([["empty", "subsystem.missing_class"]]);
    expect(errors(subsystemClasses.filter((entry) => entry.base === "SceneSubsystem"))).toEqual([
      ["empty", "subsystem.missing_class"],
      ["base", "subsystem.no_instance"],
    ]);
  });

  it("errors when a Get matches more than one instantiated subsystem and names them", () => {
    const diagnostics = validateOn("Hero", [
      getNode("base", "Weather"),
      getNode("leaf", "RainWeather"),
      getNode("game", "Inventory"),
    ]);
    const ambiguous = diagnostics.filter((entry) => entry.code === "subsystem.ambiguous");
    expect(ambiguous.map((entry) => entry.nodeId)).toEqual(["base"]);
    expect(ambiguous[0]!.severity).toBe("error");
    expect(ambiguous[0]!.message).toContain("RainWeather, SnowWeather");
    expect(diagnostics.filter((entry) => entry.nodeId !== "base" && entry.severity === "error")).toEqual([]);
  });

  it("errors on Get Game Instance and Get Subsystem in editor utility graphs only", () => {
    const nodes = [
      getNode("sub", "Inventory"),
      { id: "gi", type: "gameInstance.get", position: { x: 0, y: 0 }, data: {} },
    ];
    expect(
      validateOn("Tools", nodes).map((entry) => [entry.nodeId, entry.code]),
    ).toEqual(
      expect.arrayContaining([
        ["sub", "subsystem.editor_host"],
        ["gi", "gameInstance.editor_host"],
      ]),
    );
    expect(validateOn("Hero", nodes).filter((entry) => entry.severity === "error")).toEqual([]);
  });

  it("errors on lifecycle events outside the lineage that runs them", () => {
    const event = (type: string) => ({ id: type, type, position: { x: 0, y: 0 }, data: {} });
    const lineageErrors = (host: string, types: string[]) =>
      validateOn(host, types.map(event))
        .filter((entry) => entry.code === "event.wrong_lineage")
        .map((entry) => entry.nodeId);
    const scene = ["flow.event.sceneLoaded", "flow.event.sceneActorSpawned"];
    expect(lineageErrors("RainWeather", scene)).toEqual([]);
    expect(lineageErrors("Inventory", scene)).toEqual(scene);
    expect(lineageErrors("Hero", scene)).toEqual(scene);
    expect(lineageErrors("RainWeather", ["flow.event.sceneExit", "flow.event.init", "flow.event.tick"])).toEqual([
      "flow.event.sceneExit",
    ]);
    expect(lineageErrors("Inventory", ["flow.event.sceneExit", "flow.event.init"])).toEqual([]);
    expect(lineageErrors("Hero", ["flow.event.init", "flow.event.beginPlay"])).toEqual(["flow.event.init"]);
    // A graph that kept On Game Loaded or Scalability Changed on a host that no longer runs it.
    const loaded = "flow.event.gameLoaded";
    const scalability = "flow.event.scalabilityChanged";
    expect(lineageErrors("Inventory", [loaded, scalability])).toEqual([]);
    expect(lineageErrors("SceneLayer:hud", [loaded, scalability])).toEqual([loaded]);
    expect(lineageErrors("HudButton", [loaded, scalability])).toEqual([loaded]);
    for (const host of ["Hero", "Part", "RainWeather", "Scene:level"]) {
      expect(lineageErrors(host, [loaded, scalability]), host).toEqual([loaded, scalability]);
    }
  });
});

describe("Create Object and Tickable Object", () => {
  const parents: Record<string, string> = { Counter: "Object", Fancy: "Counter", Hero: "Actor", Inventory: "GameSubsystem" };
  const parentOf = (id: string) => parents[id];
  const tickable = [{ guid: "engine:TickableObject", name: "Tickable Object", methods: [] }];
  const codes = (classId: string, graph: SerializedGraph, implementedInterfaces = tickable.slice(0, 0)) =>
    validateSerializedGraph(graph, { assetGuid: classId, graphId: "main", classId, parentOf, implementedInterfaces })
      .filter((entry) => entry.code === "interface.tick_already_exists" || entry.code === "object.create_invalid_class" ||
        entry.code === "event.wrong_lineage")
      .map((entry) => [entry.code, entry.nodeId ?? null, entry.severity]);
  const empty: SerializedGraph = { nodes: [], edges: [] };

  it("runs On Init on a plain Object class without a lineage error", () => {
    const init = { id: "init", type: "flow.event.init", position: { x: 0, y: 0 }, data: {} };
    expect(codes("Counter", { nodes: [init], edges: [] })).toEqual([]);
    expect(codes("Hero", { nodes: [init], edges: [] })).toEqual([["event.wrong_lineage", "init", "error"]]);
    expect(validateSerializedGraph({ nodes: [init], edges: [] }, { assetGuid: "Hero", graphId: "main", classId: "Hero", parentOf })[0]?.message)
      .toBe("Event On Init only runs on Game Instance, Game Subsystem, Scene Subsystem or Object Classes, so it never runs here. Delete the event.");
  });

  it("errors on Tickable Object on a class that already receives Event Tick", () => {
    expect(codes("Hero", empty, tickable)).toEqual([["interface.tick_already_exists", null, "error"]]);
    expect(codes("Inventory", empty, tickable)).toEqual([["interface.tick_already_exists", null, "error"]]);
    expect(codes("Fancy", empty, tickable)).toEqual([]);
    expect(codes("Hero", empty)).toEqual([]);
  });

  it("errors on a Create Object Class that is not a plain Object class, unless one is wired in", () => {
    const create = (id: string, classId: string) => ({ id, type: "object.create", position: { x: 0, y: 0 }, data: { "default:class": classId } });
    const graph: SerializedGraph = {
      nodes: [
        create("actor", "Hero"),
        create("subsystem", "Inventory"),
        create("engine", "LightComponent"),
        create("object", "Fancy"),
        create("wired", "Hero"),
        { id: "pick", type: "variables.get", position: { x: 0, y: 0 }, data: { variableName: "Kind", typeId: "class", typeClassId: "Object" } },
      ],
      edges: [{ id: "e", source: "pick", sourceHandle: "value", target: "wired", targetHandle: "class" }],
    };
    expect(codes("Hero", graph)).toEqual([
      ["object.create_invalid_class", "actor", "error"],
      ["object.create_invalid_class", "subsystem", "error"],
      ["object.create_invalid_class", "engine", "error"],
    ]);
    expect(validateSerializedGraph(graph, { assetGuid: "hero", graphId: "hero", classId: "Hero", parentOf })
      .find((entry) => entry.nodeId === "engine")?.message)
      .toBe("Create Object cannot create Light Component. Choose a Class whose parent is Object");
  });
});

describe("Pure functions", () => {
  const EXEC = [
    { name: "exec", typeId: "exec", direction: "in" as const },
    { name: "then", typeId: "exec", direction: "out" as const },
  ];
  const VALUE = { name: "Value", typeId: "float", direction: "out" as const };
  const node = (id: string, type: string, data: Record<string, unknown> = {}) =>
    ({ id, type, position: { x: 0, y: 0 }, data });

  function heroGraph(measureBody: SerializedGraph["nodes"]): SerializedGraph {
    return {
      nodes: [],
      edges: [],
      members: [
        { id: "measure", kind: "function", name: "Measure", pins: [...EXEC, VALUE], pure: true },
        { id: "wait", kind: "function", name: "Wait", pins: EXEC },
      ],
      functionGraphs: {
        measure: { nodes: measureBody, edges: [] },
        wait: { nodes: [node("wait-delay", "timers.delay")], edges: [] },
      },
    };
  }

  const pureLatent = (graph: SerializedGraph) => {
    const members = classMemberSymbolsFromGraphs({ Hero: graph });
    return validateSerializedGraph(graph, { assetGuid: "hero", graphId: "main", classId: "Hero", members })
      .filter((entry) => entry.code === "function.pure_latent")
      .map((entry) => [entry.severity, entry.graphId, entry.nodeId]);
  };

  it("reports each node in a Pure function that waits, directly or through a Call", () => {
    expect(pureLatent(heroGraph([
      node("delay", "timers.delay"),
      node("call-wait", "functions.call", { functionName: "Wait", pins: EXEC }),
      node("log", "debug.log"),
    ]))).toEqual([["error", "measure", "delay"], ["error", "measure", "call-wait"]]);
  });

  it("accepts a Pure function whose nodes run without waiting", () => {
    expect(pureLatent(heroGraph([node("log", "debug.log")]))).toEqual([]);
  });

  it("offers a Pure function's Call without exec pins and as a pure, non-waiting node", () => {
    const graph: SerializedGraph = {
      nodes: [],
      edges: [],
      members: [{ id: "measure", kind: "function", name: "Measure", pins: [...EXEC, VALUE], pure: true }],
      functionGraphs: { measure: { nodes: [node("delay", "timers.delay")], edges: [] } },
    };
    const entry = scriptPaletteNodes(registry, { parentClass: "Actor", classId: "Hero", graph })
      .find((candidate) => candidate.id === "functions.call:Hero:Measure");
    expect(entry?.pure).toBe(true);
    expect(entry?.latent).toBe(false);
    expect(entry?.defaultData?.pure).toBe(true);
    expect(entry?.pins?.map((pin) => [pin.id, pin.direction])).toEqual([["target", "in"], ["Value", "out"]]);
  });

  it("hydrates a Pure function's Call as pure", () => {
    const hydrated = hydrateSerializedGraphForEditor({
      nodes: [node("call", "functions.call", { functionName: "Measure", implicitSelf: true, pure: true, pins: [...EXEC, VALUE] })],
      edges: [],
    }, registry, { classId: "Hero" });
    expect(hydrated.nodes[0]?.data.__pure).toBe(true);
    expect(hydrated.nodes[0]?.data.__latent).toBe(false);
  });
});

describe("Palette Color defaults", () => {
  const palettes = [{ id: "brand", name: "Brand", swatches: [{ id: "primary", name: "Primary", color: [1, 0, 0, 1] as [number, number, number, number] }] }];
  const reference = (paletteId: string, swatchId: string) => ({ paletteId, swatchId });
  const graph = (literal: unknown, wired = false): SerializedGraph => ({
    nodes: [
      { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
      { id: "get", type: "colorPalettes.getColor", position: { x: 300, y: 0 }, data: { "default:value": literal } },
      { id: "make", type: "colorPalettes.make", position: { x: 0, y: 200 }, data: {} },
    ],
    edges: wired ? [{ id: "wire", source: "make", sourceHandle: "out", target: "get", targetHandle: "value" }] : [],
    members: [
      { id: "tint", kind: "variable", name: "Tint", typeId: "paletteColor", defaultValue: reference("brand", "primary") },
      { id: "accents", kind: "variable", name: "Accents", typeId: "paletteColor", container: "array",
        defaultValue: [reference("brand", "primary"), reference("brand", "gone")] },
      { id: "unset", kind: "variable", name: "Unset", typeId: "paletteColor", defaultValue: reference("", "") },
      { id: "palette-only", kind: "variable", name: "Palette Only", typeId: "paletteColor", defaultValue: reference("brand", "") },
    ],
  });
  const missing = (content: SerializedGraph, colorPalettes?: typeof palettes) =>
    validateSerializedGraph(content, { assetGuid: "hero", graphId: "main", classId: "Hero", ...(colorPalettes ? { colorPalettes } : {}) })
      .filter((entry) => entry.code === "paletteColor.missing")
      .map((entry) => ({ severity: entry.severity, nodeId: entry.nodeId, pinId: entry.pinId, message: entry.message }));

  it("warn about a variable default or unwired pin naming a deleted palette or color, never an unset or resolving one", () => {
    expect(missing(graph(reference("gone", "primary")), palettes)).toEqual([
      { severity: "warning", nodeId: undefined, pinId: undefined,
        message: "The default of 'Accents' names a color that is no longer in its palette. It resolves to white until you pick another color" },
      { severity: "warning", nodeId: "get", pinId: "value",
        message: "'Palette Color' names a palette that is no longer in Project Settings. It resolves to white until you pick another color" },
    ]);
  });

  it("ignore a wired pin's stored literal, and check nothing without the project's palettes", () => {
    expect(missing(graph(reference("gone", "primary"), true), palettes).map((entry) => entry.nodeId)).toEqual([undefined]);
    expect(missing(graph(reference("gone", "primary")))).toEqual([]);
  });
});

describe("2D Named Slots", () => {
  const slot = (id: string, slotName: string) => ({ id, classId: "2DNamedSlotComponent", properties: { slotName }, parentId: null });
  const codes = (components: SerializedGraph["components"]) =>
    validateSerializedGraph({ nodes: [], edges: [], components } as unknown as SerializedGraph, { assetGuid: "card", graphId: "main", classId: "Card" })
      .filter((entry) => entry.code === "namedSlot.duplicate").map((entry) => entry.message);

  it("warns once per Slot Name that several Named Slots share, and never about distinct or empty names", () => {
    expect(codes([slot("a", "Content"), slot("b", "Content"), slot("c", "Content"), slot("d", "Footer"), slot("e", ""), slot("f", "")]))
      .toEqual(["Several 2D Named Slots are named 'Content'. Content for it goes into the first one"]);
    expect(codes([slot("a", "Content"), slot("b", "Footer")])).toEqual([]);
  });
});

describe("Add Node search over the Actor Class catalog", () => {
  const nodes = scriptPaletteNodes(registry, { parentClass: "Actor", classId: "Rig" });
  const first = (query: string) => searchPaletteNodes(nodes, query)[0]?.nodeType ?? searchPaletteNodes(nodes, query)[0]?.id;

  // The audit's queries, and the alias each common name from other engines and languages needs.
  it.each([
    ["if", "flow.branch"],
    ["else", "flow.branch"],
    ["print", "debug.print"],
    ["printf", "debug.printString"],
    ["console", "debug.printString"],
    ["to int", "string.parseInt"],
    ["string to int", "string.parseInt"],
    ["wait", "timers.delay"],
    ["sleep", "timers.delay"],
    ["kill", "actor.destroy"],
    ["raycast", "physics.lineTrace"],
    ["uppercase", "string.toUpper"],
    ["mouse position", "input.getCursorPosition"],
    ["size", "array.length"],
    ["load level", "scene.change"],
    ["open level", "scene.change"],
    ["exit game", "system.quitGame"],
    ["null", "actor.isValid"],
    ["dictionary", "map.make"],
    ["pathfind", "navigation.findPathTo"],
    ["times", "math.mul"],
  ])("puts the node for %s first", (query, nodeType) => {
    expect(first(query)).toBe(nodeType);
  });

  it("puts what a title calls Resume above Set Game Paused, which resume game still finds first", () => {
    const own = { ...nodes.find((node) => node.title === "Get Actor Location")!, id: "own-resume", title: "Get Resume", searchAliases: [] };
    const titles = (query: string) => searchPaletteNodes([...nodes, own], query).map((node) => node.title);
    expect(titles("resume")[0]).toBe("Resume Sound");
    expect(titles("resume").indexOf("Get Resume")).toBeLessThan(titles("resume").indexOf("Set Game Paused"));
    expect(titles("resume")).toContain("Get Resume");
    expect(titles("resume game")[0]).toBe("Set Game Paused");
    // Common searches keep their first result.
    expect(["Print", "Delay", "Branch", "Spawn", "Destroy", "Get Actor Location", "Add", "Timer", "For Each", "pause"].map((query) => titles(query)[0]))
      .toEqual(["Print", "Delay", "Branch", "Spawn Actor", "Destroy Actor", "Get Actor Location", "Add", "Set Timer by Event", "For Each", "Set Game Paused"]);
    expect(titles("Cast")[0]).toMatch(/^Cast to /);
  });

  it("matches an alias by its words, so print never finds a node through \"footprint\"", () => {
    expect(searchPaletteNodes(nodes, "print").map((node) => node.nodeType ?? node.id)).not.toContain("decals.spawn");
  });

  it("finds both Has Substring and Has Array Item for contains", () => {
    expect(searchPaletteNodes(nodes, "contains").slice(0, 2).map((node) => node.nodeType ?? node.id).sort()).toEqual(["array.contains", "string.contains"]);
  });
});
