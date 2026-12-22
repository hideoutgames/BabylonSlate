import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import type { SerializedGraph } from "@haptic/core";
import {
  AddEdgeCommand,
  AddNodeCommand,
  MoveNodeCommand,
  RemoveEdgeCommand,
  RemoveNodeCommand,
  SetGraphMembersCommand,
  SetGraphActorDefaultsCommand,
  SetGraphClassDefaultsCommand,
  SetGraphGameInstanceDefaultsCommand,
  SetGraphOverlayDesignCommand,
  SetGraphComponentsCommand,
  SetGraphFunctionGraphsCommand,
  SetNodeDataCommand,
} from "./graph";
import { diffGraphCommands, graphEditMergeKey } from "./graph-diff";
import { EditSession } from "../session";
import { commandToJournalPayload, reviveCommand } from "../journal";

/** A one-node graph: a Log node with its message literal. */
function oneNodeGraph(): SerializedGraph {
  return {
    nodes: [{ id: "log-1", type: "debug.log", position: { x: 120, y: 120 }, data: { "default:message": "Hello" } }],
    edges: [],
  };
}

describe("diffGraphCommands", () => {
  it("emits a move command when a node position changes", () => {
    const before = oneNodeGraph();
    const after = {
      ...before,
      nodes: before.nodes.map((node) => ({
        ...node,
        position: { x: node.position.x + 10, y: node.position.y + 5 },
      })),
    };

    const commands = diffGraphCommands(before, after);
    expect(commands).toHaveLength(1);
    expect(commands[0]).toBeInstanceOf(MoveNodeCommand);
  });

  it("returns no commands when graphs are identical", () => {
    const graph = oneNodeGraph();
    expect(diffGraphCommands(graph, graph)).toEqual([]);
  });

  it("emits AddNodeCommand when a node appears in after", () => {
    const before = oneNodeGraph();
    const added = {
      id: "branch-1",
      type: "flow.branch",
      position: { x: 40, y: 80 },
      data: { title: "Branch" },
    };
    const after = { ...before, nodes: [...before.nodes, added] };

    const commands = diffGraphCommands(before, after);
    expect(commands.some((c) => c instanceof AddNodeCommand)).toBe(true);
    const add = commands.find((c) => c instanceof AddNodeCommand) as AddNodeCommand;
    expect(add.node).toEqual(added);
  });

  it("emits RemoveNodeCommand when a node disappears from after", () => {
    const before = oneNodeGraph();
    const after = { ...before, nodes: [] };

    const commands = diffGraphCommands(before, after);
    expect(commands.some((c) => c instanceof RemoveNodeCommand)).toBe(true);
  });

  it("emits SetGraphMembersCommand when class members change", () => {
    const before = oneNodeGraph();
    const after = {
      ...before,
      members: [{ id: "fn-1", kind: "function" as const, name: "Jump" }],
    };
    const commands = diffGraphCommands(before, after);
    expect(commands.some((c) => c instanceof SetGraphMembersCommand)).toBe(
      true,
    );
  });

  it("emits an undoable SetGraphActorDefaultsCommand when Actor Defaults change", () => {
    const before = oneNodeGraph();
    const after = { ...before, actorDefaults: { generateHitEvents: false, eventTick: "disabled" as const } };
    const commands = diffGraphCommands(before, after);
    expect(commands).toHaveLength(1);
    const command = commands[0] as SetGraphActorDefaultsCommand;
    expect(command).toBeInstanceOf(SetGraphActorDefaultsCommand);
    expect(command.apply(before).actorDefaults).toEqual(after.actorDefaults);
    expect(command.invert().apply(after)).not.toHaveProperty("actorDefaults");
  });

  it("makes a drag of one Class Default one undo step, from the inherited value to the last sample", () => {
    const before = oneNodeGraph();
    const drag = (from: SerializedGraph, samples: Array<Record<string, unknown>>, session: EditSession) =>
      samples.reduce((doc, classDefaults) =>
        session.applyBatch("graph", doc, diffGraphCommands(doc, { ...doc, classDefaults }))!.doc, from);
    const session = new EditSession();
    // The first sample writes the whole inherited vector, the next ones a single axis.
    let doc = drag(before, [{ offset: { x: 1, y: 2, z: 3 } }, { offset: { x: 5, y: 2, z: 3 } }, { offset: { x: 9, y: 2, z: 3 } }], session);
    expect(doc.classDefaults).toEqual({ offset: { x: 9, y: 2, z: 3 } });
    expect(session.getStack("graph").undoDepth).toBe(1);
    // Another variable is another step, even in one gesture.
    doc = drag(doc, [{ offset: { x: 9, y: 2, z: 3 }, speed: 4 }], session);
    expect(session.getStack("graph").undoDepth).toBe(2);
    doc = session.undo("graph", doc)!.doc;
    expect(doc.classDefaults).toEqual({ offset: { x: 9, y: 2, z: 3 } });
    expect(session.undo("graph", doc)!.doc).not.toHaveProperty("classDefaults");

    const [command] = diffGraphCommands(before, { ...before, classDefaults: { speed: 4 } }) as [SetGraphClassDefaultsCommand];
    const revived = reviveCommand(JSON.parse(JSON.stringify(commandToJournalPayload(command))) as { type: string });
    expect(revived).toBeInstanceOf(SetGraphClassDefaultsCommand);
    expect((revived!.apply(before) as SerializedGraph).classDefaults).toEqual({ speed: 4 });
    expect(revived!.mergeKey).toBe(command.mergeKey);
  });

  it("emits an undoable SetGraphGameInstanceDefaultsCommand when Game Instance Defaults change", () => {
    const before = oneNodeGraph();
    const after = { ...before, gameInstanceDefaults: { tickOnPause: true } };
    const commands = diffGraphCommands(before, after);
    expect(commands).toHaveLength(1);
    const command = commands[0] as SetGraphGameInstanceDefaultsCommand;
    expect(command).toBeInstanceOf(SetGraphGameInstanceDefaultsCommand);
    expect(command.apply(before).gameInstanceDefaults).toEqual({ tickOnPause: true });
    expect(command.invert().apply(after)).not.toHaveProperty("gameInstanceDefaults");
    // Clearing the override back to the inherited value is an edit too.
    expect(diffGraphCommands(after, { ...after, gameInstanceDefaults: {} })[0]!.apply(after).gameInstanceDefaults).toEqual({});
  });

  it("emits an undoable SetGraphOverlayDesignCommand when the SceneLayerActor frame changes", () => {
    const before = oneNodeGraph();
    const after = {
      ...before,
      overlayDesign: { sizeMode: "custom" as const, customSizePx: { width: 320, height: 200 }, rootAnchor: "topLeft" as const },
    };
    const commands = diffGraphCommands(before, after);
    expect(commands).toHaveLength(1);
    const command = commands[0] as SetGraphOverlayDesignCommand;
    expect(command).toBeInstanceOf(SetGraphOverlayDesignCommand);
    expect(command.apply(before).overlayDesign).toEqual(after.overlayDesign);
    expect(command.invert().apply(after)).not.toHaveProperty("overlayDesign");
  });

  it("emits SetGraphComponentsCommand when prefab components change", () => {
    const before = oneNodeGraph();
    const after = {
      ...before,
      components: [
        { id: "mesh-1", classId: "MeshComponent", properties: { meshKind: "box" }, parentId: null },
      ],
    };
    const commands = diffGraphCommands(before, after);
    expect(commands.some((c) => c instanceof SetGraphComponentsCommand)).toBe(
      true,
    );
  });

  it("emits an undoable SetGraphComponentsCommand when the default prefab mesh is deleted", () => {
    const before: SerializedGraph = { ...oneNodeGraph() };
    delete before.components;
    const after = { ...before, components: [] };
    const commands = diffGraphCommands(before, after);
    expect(commands).toHaveLength(1);
    const [command] = commands as [SetGraphComponentsCommand];
    expect(command.apply(before).components).toEqual([]);
    expect(command.invert().apply(after)).not.toHaveProperty("components");
  });

  it("emits AddEdgeCommand and RemoveEdgeCommand for edge deltas", () => {
    const before = oneNodeGraph();
    const edge = {
      id: "e1",
      source: "log-1",
      target: "log-1",
      sourceHandle: "out",
      targetHandle: "in",
    };
    const withEdge = { ...before, edges: [edge] };
    const addCommands = diffGraphCommands(before, withEdge);
    expect(addCommands.some((c) => c instanceof AddEdgeCommand)).toBe(true);
    expect(
      (addCommands.find((c) => c instanceof AddEdgeCommand) as AddEdgeCommand)
        .edge,
    ).toEqual(edge);

    const removeCommands = diffGraphCommands(withEdge, before);
    expect(removeCommands.some((c) => c instanceof RemoveEdgeCommand)).toBe(
      true,
    );
  });

  it("emits SetGraphFunctionGraphsCommand when function graphs change", () => {
    const before = oneNodeGraph();
    const after = {
      ...before,
      functionGraphs: {
        "fn-1": {
          nodes: [
            {
              id: "fn-1-input",
              type: "flow.function.input",
              position: { x: 80, y: 120 },
              data: { title: "Input", __protected: true },
            },
          ],
          edges: [],
        },
      },
    };
    const commands = diffGraphCommands(before, after);
    expect(
      commands.some((c) => c instanceof SetGraphFunctionGraphsCommand),
    ).toBe(true);
    const set = commands.find(
      (c) => c instanceof SetGraphFunctionGraphsCommand,
    ) as SetGraphFunctionGraphsCommand;
    expect(set.to).toEqual(after.functionGraphs);
  });

  it("makes a pin scrub inside one function graph one undo step", () => {
    const withValue = (graph: SerializedGraph, value: number): SerializedGraph => ({
      ...graph,
      functionGraphs: {
        ...graph.functionGraphs,
        jump: {
          nodes: [{ id: "n", type: "math.add", position: { x: 0, y: 0 }, data: { b: value } }],
          edges: [],
        },
      },
    });
    const before = withValue(
      { ...oneNodeGraph(), functionGraphs: { land: { nodes: [], edges: [] } } },
      0,
    );
    const session = new EditSession();
    let doc = before;
    for (const value of [1, 2, 3]) {
      doc = session.applyBatch("graph", doc, diffGraphCommands(doc, withValue(doc, value)))!.doc;
    }
    expect(doc).toEqual(withValue(before, 3));
    expect(session.undo("graph", doc)?.doc).toEqual(before);
    expect(session.canUndo("graph")).toBe(false);

    const addFunction = diffGraphCommands(before, {
      ...before,
      functionGraphs: { ...before.functionGraphs, fall: { nodes: [], edges: [] } },
    });
    expect(addFunction).toHaveLength(1);
    expect((addFunction[0] as SetGraphFunctionGraphsCommand).mergeKey).toBeUndefined();
  });

  it("makes a pin scrub on several selected nodes one undo step, and keeps other edits apart", () => {
    const node = (id: string, b: number, x = 0) => ({ id, type: "math.add", position: { x, y: 0 }, data: { "default:b": b } });
    const withB = (b: number, ids = ["add-1", "add-2"]): SerializedGraph => ({
      nodes: ["add-1", "add-2", "add-3"].map((id) => node(id, ids.includes(id) ? b : 0)),
      edges: [],
    });
    const before = withB(0);
    const session = new EditSession();
    let doc = before;
    for (const value of [1, 2, 3]) {
      const commands = diffGraphCommands(doc, withB(value));
      doc = session.applyBatch("graph", doc, commands, { mergeKey: graphEditMergeKey(commands) })!.doc;
    }
    expect(session.undo("graph", doc)?.doc).toEqual(before);
    expect(session.canUndo("graph")).toBe(false);

    // The same nodes in another order share the key; another node set or a move does not.
    const pair = graphEditMergeKey(diffGraphCommands(before, withB(1)));
    const reversed = graphEditMergeKey(diffGraphCommands({ ...before, nodes: [...before.nodes].reverse() }, { ...withB(1), nodes: [...withB(1).nodes].reverse() }));
    expect(pair).toBeDefined();
    expect(reversed).toBe(pair);
    expect(graphEditMergeKey(diffGraphCommands(before, withB(1, ["add-1", "add-3"])))).not.toBe(pair);
    expect(graphEditMergeKey(diffGraphCommands(before, { ...withB(1), nodes: [node("add-1", 1, 50), node("add-2", 1), node("add-3", 0)] }))).toBeUndefined();
  });

  describe("a Class component field drag", () => {
    type Component = NonNullable<SerializedGraph["components"]>[number];
    const text = (id: string, size: number, color = [1, 1, 1]): Component =>
      ({ id, classId: "2DTextComponent", parentId: null, properties: { text: id, size, color } });
    const withSizes = (graph: SerializedGraph, sizes: Record<string, number>): SerializedGraph => ({
      ...graph,
      // As the Inspector writes it: unchanged components keep their identity.
      components: graph.components!.map((component) => component.id in sizes
        ? { ...component, properties: { ...component.properties, size: sizes[component.id] } }
        : component),
    });
    const before: SerializedGraph = { nodes: [], edges: [], components: [text("title", 32), text("subtitle", 16)] };
    const drag = (session: EditSession, from: SerializedGraph, steps: Array<Record<string, number>>) =>
      steps.reduce((doc, sizes) => session.applyBatch("graph", doc, diffGraphCommands(doc, withSizes(doc, sizes)))!.doc, from);
    const sizes = (graph: SerializedGraph | undefined) => graph?.components?.map((component) => component.properties.size);

    it("is one undo step from the size before the drag to the size it ended on", () => {
      const session = new EditSession();
      const doc = drag(session, before, [{ title: 33 }, { title: 40 }, { title: 51 }, { title: 64 }]);
      expect(session.getStack("graph").undoDepth).toBe(1);
      const undone = session.undo("graph", doc)!.doc;
      expect(sizes(undone)).toEqual([32, 16]);
      expect(session.canUndo("graph")).toBe(false);
      expect(sizes(session.redo("graph", undone)!.doc)).toEqual([64, 16]);
    });

    it("is one undo step on a multi-selection, restoring each component's own size", () => {
      const session = new EditSession();
      const doc = drag(session, before, [{ title: 40, subtitle: 40 }, { title: 50, subtitle: 50 }]);
      expect(session.getStack("graph").undoDepth).toBe(1);
      expect(sizes(session.undo("graph", doc)!.doc)).toEqual([32, 16]);
    });

    it("keeps another field, another gesture and an added component as their own steps", () => {
      const session = new EditSession();
      let doc = drag(session, before, [{ title: 40 }, { title: 41 }]);
      // Another field in the same gesture does not continue the size drag.
      const colored = { ...doc, components: [{ ...doc.components![0]!, properties: { ...doc.components![0]!.properties, color: [1, 0, 0] } }, doc.components![1]!] };
      doc = session.applyBatch("graph", doc, diffGraphCommands(doc, colored))!.doc;
      expect(session.getStack("graph").undoDepth).toBe(2);
      session.getStack("graph").endGesture();
      doc = drag(session, doc, [{ title: 42 }]);
      expect(session.getStack("graph").undoDepth).toBe(3);
      // Adding a component is structural: never part of a drag, even in one gesture.
      const added = [...doc.components!, text("footer", 12)];
      doc = session.applyBatch("graph", doc, diffGraphCommands(doc, { ...doc, components: added }))!.doc;
      session.applyBatch("graph", doc, diffGraphCommands(doc, { ...doc, components: [...added, text("note", 10)] }));
      expect(session.getStack("graph").undoDepth).toBe(5);
    });

    it("leaves no undo step when the drag ends where it began, and keeps the step before it", () => {
      const session = new EditSession();
      let doc = drag(session, before, [{ title: 40 }]);
      session.getStack("graph").endGesture();
      doc = drag(session, doc, [{ subtitle: 20 }, { subtitle: 30 }, { subtitle: 16 }]);
      expect(session.getStack("graph").undoDepth).toBe(2);
      expect(session.getStack("graph").endGesture()).toBe(true);
      expect(session.getStack("graph").undoDepth).toBe(1);
      expect(sizes(session.undo("graph", doc)!.doc)).toEqual([32, 16]);
    });

    it("journals the drag's key so a recovered record folds like the live step", () => {
      const [command] = diffGraphCommands(before, withSizes(before, { title: 40 })) as [SetGraphComponentsCommand];
      const revived = reviveCommand(commandToJournalPayload(command)) as SetGraphComponentsCommand;
      expect(revived).toBeInstanceOf(SetGraphComponentsCommand);
      expect(command.mergeKey).toBeDefined();
      expect(revived.mergeKey).toBe(command.mergeKey);
      expect(revived.to).toEqual(command.to);
    });
  });

  it("compares function graphs by content and key order, not identity", () => {
    const fn = () => ({ nodes: [], edges: [] });
    const base = { ...oneNodeGraph(), functionGraphs: { jump: fn(), land: fn() } };
    const diff = (functionGraphs: SerializedGraph["functionGraphs"]) =>
      diffGraphCommands(base, { ...base, functionGraphs });

    expect(diff({ jump: fn(), land: fn() })).toHaveLength(0);
    expect(diff({ land: fn(), jump: fn() })).toHaveLength(1);
    expect(diff({ jump: fn(), land: fn(), skipped: undefined as never })).toHaveLength(0);
    expect(diff({ jump: fn(), land: undefined as never })).toHaveLength(1);
  });

  it("keeps a seeded function graph after applying the add-function diff", () => {
    const before = oneNodeGraph();
    const after: typeof before = {
      ...before,
      members: [{ id: "fn-1", kind: "function", name: "Jump" }],
      functionGraphs: {
        "fn-1": {
          nodes: [
            {
              id: "fn-1-input",
              type: "flow.function.input",
              position: { x: 80, y: 120 },
              data: { title: "Input", __protected: true },
            },
            {
              id: "fn-1-output",
              type: "flow.function.output",
              position: { x: 420, y: 120 },
              data: { title: "Output", __protected: true },
            },
          ],
          edges: [],
        },
      },
    };
    let current = before;
    for (const command of diffGraphCommands(before, after)) {
      current = command.apply(current);
    }
    expect(current.members).toEqual(after.members);
    expect(current.functionGraphs).toEqual(after.functionGraphs);
  });

  it("emits SetNodeDataCommand when node data changes", () => {
    const before = oneNodeGraph();
    const after = {
      ...before,
      nodes: before.nodes.map((node) =>
        node.id === "log-1"
          ? { ...node, data: { ...node.data, message: "Updated" } }
          : node,
      ),
    };
    const commands = diffGraphCommands(before, after);
    expect(commands).toHaveLength(1);
    expect(commands[0]).toBeInstanceOf(SetNodeDataCommand);
    const setData = commands[0] as SetNodeDataCommand;
    expect(setData.nodeId).toBe("log-1");
    expect(setData.to).toMatchObject({ message: "Updated" });
  });
});

const NODE_IDS = ["n1", "n2", "n3", "n4"] as const;
const EDGE_IDS = ["e1", "e2", "e3", "e4"] as const;

const nodeArb = fc.record({
  id: fc.constantFrom(...NODE_IDS),
  type: fc.constantFrom("flow.branch", "debug.print"),
  position: fc.record({ x: fc.integer({ min: 0, max: 2 }), y: fc.constant(0) }),
  data: fc.dictionary(fc.constantFrom("title", "message"), fc.constantFrom("A", "B")),
});

const edgeArb = fc.record({
  id: fc.constantFrom(...EDGE_IDS),
  source: fc.constantFrom(...NODE_IDS),
  target: fc.constantFrom(...NODE_IDS),
  sourceHandle: fc.constantFrom("then", "else"),
  type: fc.constantFrom("exec", "data"),
}, { requiredKeys: ["id", "source", "target"] });

/** Unique rows in any order; edges only between nodes the graph holds. */
const graphArb: fc.Arbitrary<SerializedGraph> = fc.record({
  nodes: fc.uniqueArray(nodeArb, { selector: (node) => node.id, maxLength: 4 }),
  edges: fc.uniqueArray(edgeArb, { selector: (edge) => edge.id, maxLength: 4 }),
}).map(({ nodes, edges }) => {
  const ids = new Set(nodes.map((node) => node.id));
  return { nodes, edges: edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)) };
});

describe("diffGraphCommands round trip", () => {
  it("reproduces rewired edges, retyped nodes and row order, undoes exactly, and replays from the journal", async () => {
    await fc.assert(
      fc.property(graphArb, graphArb, (before, after) => {
        const commands = diffGraphCommands(before, after);
        const session = new EditSession();
        const applied = session.applyBatch("graph", before, commands)?.doc ?? before;
        expect(applied).toEqual(after);
        expect(session.undo("graph", applied)?.doc ?? applied).toEqual(before);

        let replayed = before;
        for (const command of commands) {
          const line = JSON.parse(JSON.stringify(commandToJournalPayload(command))) as { type: string };
          replayed = reviveCommand(line)!.apply(replayed) as SerializedGraph;
        }
        expect(replayed).toEqual(after);
      }),
      { numRuns: 300 },
    );
  });
});
