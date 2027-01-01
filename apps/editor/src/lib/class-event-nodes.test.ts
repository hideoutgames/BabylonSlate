import { afterEach, describe, expect, it, vi } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import { addSuperNode, superNodeAvailability } from "./class-event-nodes";

const labels = vi.hoisted(() => ({ word: "" }));
vi.mock("@haptic/core", async (original) => (await import("../testing/label-switch")).withLabelSwitch(await original(), labels));
afterEach(() => { labels.word = ""; });

type GraphNode = SerializedGraph["nodes"][number];

function node(id: string, type: string, x: number, y: number, data: Record<string, unknown> = {}): GraphNode {
  return { id, type, position: { x, y }, data: { __nodeType: type, ...data } };
}

const beginPlay = node("begin", "flow.event.beginPlay", 80, 80, { title: "Event Begin Play" });
const openDoorPins = [{ name: "Amount", typeId: "float", direction: "out" as const }];
/** This Class's override of its parent's Open Door, which it names by id. */
const openDoor = node("open-door", "flow.event.custom", 80, 400, {
  title: "Event Open Door (Inherited)",
  name: "Open Door",
  pins: openDoorPins,
  eventQualifier: "Inherited",
  eventId: "evt-open",
});

/** Hero's parent Base Hero, an Actor whose graph declares the custom event Open Door. */
const heroOptions = {
  parentClass: "BaseHero",
  parentOf: (id: string) => (id === "BaseHero" ? "Actor" : null),
  parentGraphs: {
    BaseHero: {
      nodes: [],
      edges: [],
      members: [{ id: "evt-open", kind: "event" as const, name: "Open Door", pins: openDoorPins }],
    },
  },
};

describe("Add Super Node", () => {
  it("gives each override its own Call Parent by the event's id, whatever alphabet its name has and however it is shown", () => {
    const events = [{ id: "evt-jump", name: "Прыжок" }, { id: "evt-hit", name: "Удар" }];
    const options = { ...heroOptions, parentGraphs: { BaseHero: { nodes: [], edges: [], members: events.map((event) => ({ ...event, kind: "event" as const, pins: [] })) } } };
    let graph: SerializedGraph = {
      nodes: events.map(({ id, name }, row) => node(`own-${id}`, "flow.event.custom", 80, 80 + row * 300, { name, eventQualifier: "Inherited", eventId: id })), edges: [],
    };
    for (const { id } of events) {
      expect(superNodeAvailability(graph, `own-${id}`, options)).toBe("add");
      graph = addSuperNode(graph, `own-${id}`, options)!.graph;
    }
    const calls = graph.nodes.filter((entry) => entry.type === "flow.event.callParent");
    expect(calls.map((entry) => entry.data.eventId)).toEqual(["evt-jump", "evt-hit"]);
    expect(new Set(calls.map((entry) => entry.id)).size).toBe(2);
    labels.word = "Shown";
    for (const { id } of events) expect(superNodeAvailability(graph, `own-${id}`, options)).toBe("present");
    // The node an event gets does not follow the label either.
    const again = addSuperNode({ nodes: [graph.nodes[0]!], edges: [] }, "own-evt-jump", options)!;
    expect(again.callNodeId).toBe(calls[0]!.id);
  });

  it("adds a native event's Call Parent beside it, wired from the event, calling the parent Class", () => {
    const graph: SerializedGraph = { nodes: [beginPlay], edges: [] };
    expect(superNodeAvailability(graph, "begin", heroOptions)).toBe("add");
    const added = addSuperNode(graph, "begin", heroOptions)!;
    expect(added.callNodeId).toBe("call-parent-flow-event-beginPlay");
    expect(added.graph.nodes[1]).toMatchObject({
      id: "call-parent-flow-event-beginPlay",
      type: "flow.event.callParent",
      position: { x: 480, y: 80 },
      data: { title: "Call Begin Play Parent", eventType: "flow.event.beginPlay" },
    });
    // The parent it calls is the Class's parent when it compiles, never a stored Class.
    expect(added.graph.nodes[1]!.data).not.toHaveProperty("parentClassId");
    expect(added.graph.edges).toEqual([
      expect.objectContaining({
        source: "begin",
        sourceHandle: "execOut",
        target: "call-parent-flow-event-beginPlay",
        targetHandle: "execIn",
      }),
    ]);
  });

  it("adds an inherited custom event's Call Parent named for the event", () => {
    const graph: SerializedGraph = { nodes: [openDoor], edges: [] };
    expect(superNodeAvailability(graph, "open-door", heroOptions)).toBe("add");
    const added = addSuperNode(graph, "open-door", heroOptions)!;
    expect(added.graph.nodes.find((entry) => entry.id === added.callNodeId)?.data).toMatchObject({
      title: "Call Open Door Parent",
      eventType: "flow.event.custom",
      eventName: "Open Door",
      eventId: "evt-open",
      pins: openDoorPins,
    });
    expect(added.graph.edges).toContainEqual(
      expect.objectContaining({ source: "open-door", sourceHandle: "execOut", target: added.callNodeId, targetHandle: "execIn" }),
    );
  });

  it("offers nothing for the Class's own custom event, which no parent declares", () => {
    const own = node("ping", "flow.event.custom", 80, 80, { title: "Event Ping", name: "Ping" });
    const graph: SerializedGraph = { nodes: [own], edges: [] };
    expect(superNodeAvailability(graph, "ping", heroOptions)).toBeNull();
    expect(addSuperNode(graph, "ping", heroOptions)).toBeNull();
  });

  it.each(["Scene", "SceneLayer", "", "Actor", "Object", "BTTask", "GameSubsystem"])("offers nothing when the parent is %j: there is no parent script to call", (parentClass) => {
    const graph: SerializedGraph = { nodes: [beginPlay], edges: [] };
    expect(superNodeAvailability(graph, "begin", { ...heroOptions, parentClass })).toBeNull();
    expect(addSuperNode(graph, "begin", { ...heroOptions, parentClass })).toBeNull();
  });

  it("offers nothing for nodes that are not event entries, or events bound to a component", () => {
    const graph: SerializedGraph = {
      nodes: [
        node("call", "flow.event.call", 0, 0, { name: "Open Door" }),
        node("parent", "flow.event.callParent", 0, 200, { eventType: "flow.event.tick", parentClassId: "BaseHero" }),
        node("hit", "flow.event.hit", 0, 400, { componentId: "box" }),
        node("print", "debug.print", 0, 600),
      ],
      edges: [],
    };
    for (const id of ["call", "parent", "hit", "print", "missing"]) {
      expect(superNodeAvailability(graph, id, heroOptions)).toBeNull();
    }
  });

  it("reports an existing Call Parent as present and adds no second one", () => {
    const graph = addSuperNode({ nodes: [beginPlay], edges: [] }, "begin", heroOptions)!.graph;
    expect(superNodeAvailability(graph, "begin", heroOptions)).toBe("present");
    expect(addSuperNode(graph, "begin", heroOptions)).toBeNull();
  });

  it("leaves a wired exec output alone and moves the new node off the node it would cover", () => {
    // The user's node sits exactly where the Call Parent would go.
    const print = node("print", "debug.print", 480, 80);
    const userEdge = { id: "e-user", source: "begin", sourceHandle: "execOut", target: "print", targetHandle: "execIn" };
    const graph: SerializedGraph = { nodes: [beginPlay, print], edges: [userEdge] };
    const added = addSuperNode(graph, "begin", heroOptions)!;
    expect(added.graph.edges).toEqual([userEdge]);
    const call = added.graph.nodes.find((entry) => entry.id === added.callNodeId)!;
    expect(call.position.x).toBe(480);
    // Below the covered node plus the row gap, never on top of it.
    expect(call.position.y).toBeGreaterThan(80 + 40);
    expect(added.graph.nodes.filter((entry) => entry.position.x === 480 && entry.position.y === 80)).toEqual([print]);
  });
});
