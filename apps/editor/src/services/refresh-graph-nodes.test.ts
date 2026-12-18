import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import { defaultNodeRegistry, hydrateSerializedGraphForEditor, materializeLogicGraph } from "./graph-hydration";
import { refreshScriptGraphNodes } from "./refresh-graph-nodes";

type Node = SerializedGraph["nodes"][number];

const pin = (id: string, direction: "in" | "out", kind = "string") => ({
  id,
  name: id,
  direction,
  kind: kind === "exec" ? "exec" : "data",
  type: { kind },
});

/**
 * Concat keeps the pins it was saved with on every hydration (its type never regenerates them), and
 * these went stale: no `b`, and a `gone` output the catalog no longer has, still wired to a Log.
 */
function stuckGraph(): SerializedGraph {
  return {
    nodes: [
      {
        id: "concat",
        type: "string.concat",
        position: { x: 0, y: 0 },
        data: { "default:a": "Hello", __pins: [pin("a", "in"), pin("out", "out"), pin("gone", "out")] },
      },
      { id: "log", type: "debug.log", position: { x: 300, y: 0 }, data: {} },
      { id: "log-gone", type: "debug.log", position: { x: 300, y: 200 }, data: {} },
      // A Make Array the user grew to three items, the last one wired, the middle one typed in.
      { id: "make", type: "array.make", position: { x: 0, y: 300 }, data: { count: 3, "default:item1": "typed" } },
      // A node whose plugin is gone: only its saved pins describe it.
      {
        id: "orphan",
        type: "plugin.removed",
        position: { x: 0, y: 500 },
        data: { __pins: [pin("execIn", "in", "exec"), pin("value", "in")], title: "Removed Node" },
      },
    ],
    edges: [
      { id: "to-log", source: "concat", sourceHandle: "out", target: "log", targetHandle: "message" },
      { id: "from-gone", source: "concat", sourceHandle: "gone", target: "log-gone", targetHandle: "message" },
      { id: "into-make", source: "concat", sourceHandle: "out", target: "make", targetHandle: "item2" },
      { id: "into-orphan", source: "log", sourceHandle: "execOut", target: "orphan", targetHandle: "execIn" },
    ],
  };
}

const registry = defaultNodeRegistry();
const shown = () => hydrateSerializedGraphForEditor(stuckGraph(), registry);
const nodeOf = (graph: SerializedGraph, id: string): Node => graph.nodes.find((node) => node.id === id)!;
const pinIds = (node: Node) => (node.data.__pins as Array<{ id: string }>).map((entry) => entry.id);

describe("refreshScriptGraphNodes", () => {
  it("rebuilds a node's stale saved pins from its definition, keeping its values and live wires", () => {
    const before = shown();
    // The canvas shows the stale pins: hydration keeps them for this type.
    expect(pinIds(nodeOf(before, "concat"))).toEqual(["a", "out", "gone"]);

    const next = refreshScriptGraphNodes(before, ["concat"], registry)!;
    const concat = nodeOf(next, "concat");
    expect(pinIds(concat)).toEqual(["a", "b", "out"]);
    expect(concat.data["default:a"]).toBe("Hello");
    expect(concat.data.title).toBe("Concat");
    // The wire from the pin that is gone goes; the others stay.
    expect(next.edges.map((edge) => edge.id)).toEqual(["to-log", "into-make", "into-orphan"]);
    // Nothing else changes.
    for (const id of ["log", "log-gone", "make", "orphan"]) expect(nodeOf(next, id)).toEqual(nodeOf(before, id));
  });

  it("keeps the pins a user added and the values typed into them", () => {
    const make = nodeOf(shown(), "make");
    expect(pinIds(make)).toEqual(["item0", "item1", "item2", "out"]);
    expect(refreshScriptGraphNodes(shown(), ["make"], registry)).toBeNull();
    expect(make.data["default:item1"]).toBe("typed");
  });

  it("changes nothing for a healthy node, so there is nothing to commit", () => {
    const before = shown();
    expect(refreshScriptGraphNodes(before, ["log"], registry)).toBeNull();
    expect(refreshScriptGraphNodes(before, ["log", "log-gone", "make"], registry)).toBeNull();
    expect(refreshScriptGraphNodes(before, [], registry)).toBeNull();
  });

  it("leaves a node without a definition as every hydration shows it", () => {
    const before = shown();
    expect(pinIds(nodeOf(before, "orphan"))).toEqual(["execIn", "value"]);
    expect(refreshScriptGraphNodes(before, ["orphan"], registry)).toBeNull();
  });

  it("runs the host's own pass before rebuilding", () => {
    const renamed = refreshScriptGraphNodes(shown(), ["log"], registry, undefined, (graph) => ({
      ...graph,
      nodes: graph.nodes.map((node) => node.id === "log" ? { ...node, data: { ...node.data, title: "Owned Log" } } : node),
    }));
    expect(nodeOf(renamed!, "log").data.title).toBe("Owned Log");
  });
});

describe("Calls follow the function or Custom Event they name in another Class", () => {
  const EXEC = [
    { name: "exec", typeId: "exec", direction: "in" as const },
    { name: "then", typeId: "exec", direction: "out" as const },
  ];
  const SCORE = { name: "Score", typeId: "int", direction: "in" as const };
  const RESULT = { name: "Result", typeId: "int", direction: "out" as const };
  // The signature the Call was placed with: its second output was Overflow.
  const SAVED_PINS = [...EXEC, SCORE, RESULT, { name: "Overflow", typeId: "bool", direction: "out" as const }];
  // The library function now: Overflow is gone and Clamped is new.
  const LIVE_PINS = [...EXEC, SCORE, RESULT, { name: "Clamped", typeId: "bool", direction: "out" as const }];

  const library = (fn: { id?: string; name?: string; pins?: typeof LIVE_PINS; pure?: true } = {}): SerializedGraph => ({
    nodes: [],
    edges: [],
    members: [{ id: fn.id ?? "clamp", kind: "function", name: fn.name ?? "Clamp Score", pins: fn.pins ?? LIVE_PINS, ...(fn.pure ? { pure: true } : {}) }],
  });
  const parentOf = (id: string) => (id === "ScoreLib" ? "FunctionLibrary" : id === "ChildLib" ? "ScoreLib" : null);
  const libraryOptions = (graph: SerializedGraph = library()) => ({
    classId: "Hero",
    parentOf,
    otherClassGraphs: { ScoreLib: graph },
  });

  /** A Hero graph calling the library's Clamp Score, saved with the old signature and wired to Result, Overflow and Then. */
  function heroGraph(call: Record<string, unknown> = {}): SerializedGraph {
    return {
      nodes: [
        {
          id: "call",
          type: "functions.call",
          position: { x: 0, y: 0 },
          data: {
            memberId: "clamp",
            functionName: "Clamp Score",
            classId: "ScoreLib",
            implicitSelf: true,
            static: true,
            pins: SAVED_PINS,
            "default:Score": 5,
            ...call,
          },
        },
        { id: "log-result", type: "debug.log", position: { x: 300, y: 0 }, data: {} },
        { id: "log-overflow", type: "debug.log", position: { x: 300, y: 200 }, data: {} },
      ],
      edges: [
        { id: "result", source: "call", sourceHandle: "Result", target: "log-result", targetHandle: "message" },
        { id: "overflow", source: "call", sourceHandle: "Overflow", target: "log-overflow", targetHandle: "message" },
        { id: "then", source: "call", sourceHandle: "then", target: "log-result", targetHandle: "execIn" },
      ],
    };
  }

  it("hydrates a library Call with the function's current pins and drops only the wire to a removed pin", () => {
    const shownGraph = hydrateSerializedGraphForEditor(heroGraph(), registry, libraryOptions());
    const call = nodeOf(shownGraph, "call");
    expect(pinIds(call)).toEqual(["exec", "Score", "then", "Result", "Clamped"]);
    expect(call.data.pins).toEqual(LIVE_PINS);
    expect(call.data["default:Score"]).toBe(5);
    expect(shownGraph.edges.map((edge) => edge.id)).toEqual(["result", "then"]);
  });

  it("finds a function a parent of the bound Class declares", () => {
    const shownGraph = hydrateSerializedGraphForEditor(heroGraph({ classId: "ChildLib" }), registry, {
      ...libraryOptions(),
      otherClassGraphs: { ScoreLib: library(), ChildLib: { nodes: [], edges: [], members: [] } },
    });
    expect(pinIds(nodeOf(shownGraph, "call"))).toEqual(["exec", "Score", "then", "Result", "Clamped"]);
  });

  it("follows the function's Pure flag both ways", () => {
    const pure = nodeOf(hydrateSerializedGraphForEditor(heroGraph(), registry, libraryOptions(library({ pure: true }))), "call");
    expect(pinIds(pure)).toEqual(["Score", "Result", "Clamped"]);
    expect(pure.data.pure).toBe(true);
    expect(pure.data.__pure).toBe(true);
    const pureGraph = hydrateSerializedGraphForEditor(heroGraph(), registry, libraryOptions(library({ pure: true })));
    expect(pureGraph.edges.map((edge) => edge.id)).toEqual(["result"]);

    const impure = nodeOf(hydrateSerializedGraphForEditor(heroGraph({ pure: true }), registry, libraryOptions()), "call");
    expect(pinIds(impure)).toEqual(["exec", "Score", "then", "Result", "Clamped"]);
    expect(impure.data.pure).toBeUndefined();
    expect(impure.data.__pure).toBe(false);
  });

  it("follows a renamed function: the Call names it by id", () => {
    const renamed = nodeOf(hydrateSerializedGraphForEditor(heroGraph(), registry, libraryOptions(library({ name: "Clamp Points" }))), "call");
    expect([renamed.data.functionName, renamed.data.title]).toEqual(["Clamp Points", "Clamp Points"]);
    expect(pinIds(renamed)).toEqual(["exec", "Score", "then", "Result", "Clamped"]);
  });

  it("keeps the saved signature when the function is not found", () => {
    const saved = ["exec", "Score", "then", "Result", "Overflow"];
    // Deleted from the library, which now has another function of that name.
    const gone = hydrateSerializedGraphForEditor(heroGraph(), registry, libraryOptions(library({ id: "another" })));
    expect(pinIds(nodeOf(gone, "call"))).toEqual(saved);
    expect(gone.edges.map((edge) => edge.id)).toEqual(["result", "overflow", "then"]);
    // The library is not known to this host.
    expect(pinIds(nodeOf(hydrateSerializedGraphForEditor(heroGraph(), registry, { classId: "Hero", parentOf }), "call"))).toEqual(saved);
  });

  it("reads the graph's own members for a Call of its own Class, and leaves engine Calls alone", () => {
    const ownPins = [...EXEC, SCORE, { name: "Own", typeId: "int", direction: "out" as const }];
    const own = hydrateSerializedGraphForEditor(
      { ...heroGraph({ memberId: "own", classId: undefined, static: undefined, pins: ownPins }), members: [{ id: "own", kind: "function", name: "Clamp Score", pins: ownPins }] },
      registry,
      { ...libraryOptions(), otherClassGraphs: { ScoreLib: library(), Hero: library() } },
    );
    expect(pinIds(nodeOf(own, "call"))).toEqual(["exec", "target", "Score", "then", "Own"]);

    // A component function runs through the engine: its pins are the catalog's, whatever a Class declares.
    const runtime = hydrateSerializedGraphForEditor(heroGraph({ runtime: "clampScore" }), registry, libraryOptions());
    expect(pinIds(nodeOf(runtime, "call"))).toEqual(["exec", "Score", "then", "Result", "Overflow"]);
    // An engine Class's functions are never a project graph's.
    const engine = hydrateSerializedGraphForEditor(heroGraph({ classId: "Actor" }), registry, {
      ...libraryOptions(),
      otherClassGraphs: { Actor: library() },
    });
    expect(pinIds(nodeOf(engine, "call"))).toEqual(["exec", "Score", "then", "Result", "Overflow"]);
  });

  it("Refresh Node rebuilds a Call the canvas still shows with the old signature", () => {
    // The canvas hydrated the graph before the library changed.
    const before = hydrateSerializedGraphForEditor(heroGraph(), registry, libraryOptions(library({ pins: SAVED_PINS })));
    expect(pinIds(nodeOf(before, "call"))).toEqual(["exec", "Score", "then", "Result", "Overflow"]);

    const next = refreshScriptGraphNodes(before, ["call"], registry, libraryOptions())!;
    const call = nodeOf(next, "call");
    expect(pinIds(call)).toEqual(["exec", "Score", "then", "Result", "Clamped"]);
    expect(call.data.pins).toEqual(LIVE_PINS);
    expect(call.data["default:Score"]).toBe(5);
    expect(next.edges.map((edge) => edge.id)).toEqual(["result", "then"]);
    // Once it follows the function, another refresh changes nothing.
    expect(refreshScriptGraphNodes(next, ["call"], registry, libraryOptions())).toBeNull();
  });

  it("materializes a library Call with the function's current pins, as validation and compile read it", () => {
    const logic = materializeLogicGraph(heroGraph(), "hero", "event", libraryOptions());
    const call = logic.nodes.find((node) => node.id === "call")!;
    expect(call.pins.map((entry) => entry.id)).toEqual(["exec", "Score", "then", "Result", "Clamped"]);
    expect(logic.edges.map((edge) => edge.id)).toEqual(["result", "then"]);
    const pure = materializeLogicGraph(heroGraph(), "hero", "event", libraryOptions(library({ pure: true })));
    expect(pure.nodes.find((node) => node.id === "call")!.properties.pure).toBe(true);
  });

  it("hydrates a Call Custom Event with the event's current inputs", () => {
    const enemy: SerializedGraph = {
      nodes: [],
      edges: [],
      members: [{ id: "hit", kind: "event", name: "Take Hit", pins: [{ name: "Damage", typeId: "float", direction: "in" }] }],
    };
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "call-event",
          type: "flow.event.call",
          position: { x: 0, y: 0 },
          data: { memberId: "hit", name: "Take Hit", classId: "Enemy", implicitSelf: false, pins: [{ name: "Amount", typeId: "int", direction: "in" }] },
        },
      ],
      edges: [],
    };
    const shownGraph = hydrateSerializedGraphForEditor(graph, registry, { classId: "Hero", otherClassGraphs: { Enemy: enemy } });
    expect(pinIds(nodeOf(shownGraph, "call-event"))).toEqual(["execIn", "execOut", "target", "Damage"]);
    const logic = materializeLogicGraph(graph, "hero", "event", { classId: "Hero", otherClassGraphs: { Enemy: enemy } });
    expect(logic.nodes[0]!.pins.map((entry) => entry.id)).toEqual(["execIn", "execOut", "target", "Damage"]);
    // Unknown here, it keeps the inputs it was saved with.
    expect(pinIds(nodeOf(hydrateSerializedGraphForEditor(graph, registry, { classId: "Hero" }), "call-event")))
      .toEqual(["execIn", "execOut", "target", "Amount"]);
  });
});
