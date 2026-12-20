import { describe, expect, it, vi } from "vitest";
import * as fc from "fast-check";
import type { SerializedGraph } from "@haptic/core";
import { DocumentEditStack } from "../stack";
import {
  AddEdgeCommand,
  AddNodeCommand,
  MoveNodeCommand,
  RemoveEdgeCommand,
  RemoveNodeCommand,
  SetGraphMembersCommand,
  SetGraphComponentsCommand,
  SetGraphFunctionGraphsCommand,
  SetNodeDataCommand,
} from "../commands/graph";


const positionArb = fc.record({
  x: fc.integer({ min: -1000, max: 1000 }),
  y: fc.integer({ min: -1000, max: 1000 }),
});

const nodeArb = fc.record({
  id: fc.string({ minLength: 1, maxLength: 12 }),
  type: fc.constant("debug.log"),
  position: positionArb,
  data: fc.dictionary(fc.string({ minLength: 1, maxLength: 8 }), fc.string()),
});

const edgeArb = fc.record({
  id: fc.string({ minLength: 1, maxLength: 12 }),
  source: fc.string({ minLength: 1, maxLength: 12 }),
  target: fc.string({ minLength: 1, maxLength: 12 }),
});

function graphWithNode(node: SerializedGraph["nodes"][number]): SerializedGraph {
  return { nodes: [node], edges: [] };
}

describe("graph commands", () => {
  const largeNode = { id: "large", type: "debug.log", position: { x: 0, y: 0 }, data: { "default:message": "x".repeat(2_048) } };
  it.each([
    new AddNodeCommand(largeNode),
    new RemoveNodeCommand(largeNode),
    new SetGraphMembersCommand(undefined, Array.from({ length: 100 }, (_, i) => ({ id: `fn-${i}`, kind: "function" as const, name: `Function ${i}` }))),
    new SetGraphComponentsCommand(undefined, [{ id: "component", classId: "Component", parentId: null, properties: { text: "x".repeat(2_048) } }]),
    new SetGraphFunctionGraphsCommand(undefined, { fn: { nodes: [largeNode], edges: [] } }),
  ])("enforces the byte ceiling for $type snapshots", (command) => {
    const stack = new DocumentEditStack<SerializedGraph>({ maxEntries: 100, maxBytes: 1_024 });
    const doc = { nodes: command instanceof AddNodeCommand ? [] : [largeNode], edges: [] };
    const result = stack.apply(doc, command);
    expect(stack.undo(result.doc)).toBeNull();
    expect(stack.undoBytes).toBe(0);
  });

  it("measures a scrubbed node's large starting data once, however many samples the scrub folds", () => {
    const node = { ...largeNode, data: { "default:message": "x".repeat(100_000) } };
    const stack = new DocumentEditStack<SerializedGraph>({ maxEntries: 10, maxBytes: 10_000_000 });
    let doc: SerializedGraph = { nodes: [node], edges: [] };
    let from: Record<string, unknown> = node.data;
    const stringify = JSON.stringify;
    let serialized = 0;
    const spy = vi.spyOn(JSON, "stringify").mockImplementation((...args: Parameters<typeof JSON.stringify>) => {
      const text = stringify(...args);
      serialized += text?.length ?? 0;
      return text;
    });
    try {
      for (let sample = 0; sample < 50; sample++) {
        const to = { "default:message": `sample ${sample}` };
        doc = stack.apply(doc, new SetNodeDataCommand("large", from, to, "scrub:large")).doc;
        from = to;
      }
    } finally {
      spy.mockRestore();
    }
    expect(stack.undoDepth).toBe(1);
    expect(stack.undoBytes).toBeGreaterThan(100_000);
    expect(serialized).toBeLessThan(3 * 100_000);
    expect(stack.undo(doc)!.doc.nodes[0]!.data).toEqual(node.data);
  });

  it("MoveNodeCommand apply-then-invert restores the document", async () => {
    await fc.assert(
      fc.property(nodeArb, positionArb, positionArb, (node, from, to) => {
        const doc = graphWithNode({ ...node, position: from });
        const command = new MoveNodeCommand(node.id, from, to);
        const afterApply = command.apply(doc);
        const restored = command.invert().apply(afterApply);
        expect(restored).toEqual(doc);
      }),
    );
  });

  it("AddEdgeCommand apply-then-invert restores the document", async () => {
    await fc.assert(
      fc.property(nodeArb, edgeArb, (node, edge) => {
        const doc = graphWithNode(node);
        const command = new AddEdgeCommand(edge);
        const afterApply = command.apply(doc);
        const restored = command.invert().apply(afterApply);
        expect(restored).toEqual(doc);
      }),
    );
  });

  it("RemoveEdgeCommand apply-then-invert restores the document", async () => {
    await fc.assert(
      fc.property(nodeArb, edgeArb, (node, edge) => {
        const doc: SerializedGraph = {
          nodes: [node],
          edges: [edge],
        };
        const command = new RemoveEdgeCommand(edge);
        const afterApply = command.apply(doc);
        const restored = command.invert().apply(afterApply);
        expect(restored).toEqual(doc);
      }),
    );
  });

  it("SetNodeDataCommand apply-then-invert restores the document", async () => {
    await fc.assert(
      fc.property(
        nodeArb,
        fc.dictionary(fc.string({ minLength: 1, maxLength: 8 }), fc.string()),
        fc.dictionary(fc.string({ minLength: 1, maxLength: 8 }), fc.string()),
        (node, from, to) => {
          const doc = graphWithNode({ ...node, data: from });
          const command = new SetNodeDataCommand(node.id, from, to);
          const afterApply = command.apply(doc);
          const restored = command.invert().apply(afterApply);
          expect(restored).toEqual(doc);
        },
      ),
    );
  });

  it("AddNodeCommand apply-then-invert restores the document", async () => {
    await fc.assert(
      fc.property(nodeArb, (node) => {
        const doc: SerializedGraph = { nodes: [], edges: [] };
        const command = new AddNodeCommand(node);
        const afterApply = command.apply(doc);
        expect(afterApply.nodes).toEqual([node]);
        const restored = command.invert().apply(afterApply);
        expect(restored).toEqual(doc);
      }),
    );
  });

  it("RemoveNodeCommand apply-then-invert restores the document", async () => {
    await fc.assert(
      fc.property(nodeArb, edgeArb, (node, edge) => {
        const doc = { ...graphWithNode(node), edges: [{ ...edge, source: node.id }] };
        const command = new RemoveNodeCommand(node);
        const afterApply = command.apply(doc);
        expect(afterApply.nodes).toEqual([]);
        const restored = command.invert().apply(afterApply);
        expect(restored).toEqual(doc);
      }),
    );
  });

  it("SetGraphMembersCommand apply-then-invert restores the document", () => {
    const doc: SerializedGraph = { nodes: [], edges: [] };
    const members = [{ id: "fn-1", kind: "function" as const, name: "Jump" }];
    const command = new SetGraphMembersCommand(undefined, members);
    const afterApply = command.apply(doc);
    expect(afterApply.members).toEqual(members);
    expect(command.invert().apply(afterApply)).toEqual(doc);
  });

  it("SetGraphComponentsCommand apply-then-invert restores the document", () => {
    const doc: SerializedGraph = { nodes: [], edges: [] };
    const components = [
      { id: "mesh-1", classId: "MeshComponent", properties: { meshKind: "box" }, parentId: null },
    ];
    const command = new SetGraphComponentsCommand(undefined, components);
    const afterApply = command.apply(doc);
    expect(afterApply.components).toEqual(components);
    expect(command.invert().apply(afterApply)).toEqual(doc);
  });

  it("SetGraphFunctionGraphsCommand apply-then-invert restores the document", () => {
    const doc: SerializedGraph = { nodes: [], edges: [] };
    const functionGraphs = {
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
    };
    const command = new SetGraphFunctionGraphsCommand(undefined, functionGraphs);
    const afterApply = command.apply(doc);
    expect(afterApply.functionGraphs).toEqual(functionGraphs);
    expect(command.invert().apply(afterApply)).toEqual(doc);
  });
});
