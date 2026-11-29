import { diagnostic, type Diagnostic, type TypeContext } from "@haptic/scripting";
import type { BehaviourTreeDocument, BlackboardKey, BtNode } from "./types";
import { propertyFieldsForClassId } from "./catalog";

export type BehaviourTreeValidateContext = Pick<TypeContext, "assetGuid"> & {
  blackboardKeys?: readonly string[];
  blackboardKeyEntries?: readonly BlackboardKey[];
};

function byId(doc: BehaviourTreeDocument): Map<string, BtNode> {
  return new Map(doc.nodes.map((node) => [node.id, node]));
}

function hasCycle(doc: BehaviourTreeDocument, nodes: Map<string, BtNode>): string | null {
  const visiting = new Set<string>();
  const visited = new Set<string>();

  function walk(id: string): string | null {
    if (visiting.has(id)) return id;
    if (visited.has(id)) return null;
    visiting.add(id);
    const node = nodes.get(id);
    for (const childId of node?.children ?? []) {
      const hit = walk(childId);
      if (hit) return hit;
    }
    visiting.delete(id);
    visited.add(id);
    return null;
  }

  return walk(doc.rootId);
}

function referencedKeys(node: BtNode): string[] {
  const keys: string[] = [];
  const push = (value: unknown) => {
    if (typeof value === "string" && value !== "") keys.push(value);
  };
  push(node.properties.key);
  for (const row of node.decorators) {
    push(row.properties.key);
    for (const key of row.observedKeys) push(key);
  }
  for (const row of node.services) push(row.properties.key);
  return [...new Set(keys)];
}

export function validateBehaviourTree(
  doc: BehaviourTreeDocument,
  ctx: BehaviourTreeValidateContext,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const nodes = byId(doc);
  const graphId = "tree";

  if (!nodes.has(doc.rootId)) {
    out.push(
      diagnostic({
        code: "bt.missing_root",
        message: `Root "${doc.rootId}" is not in the tree`,
        assetGuid: ctx.assetGuid,
        graphId,
        nodeId: doc.rootId,
      }),
    );
  }

  const references = new Map<string, number>();
  for (const node of doc.nodes) {
    for (const childId of node.children) {
      references.set(childId, (references.get(childId) ?? 0) + 1);
    }
  }
  for (const [childId, count] of references) {
    if (count < 2 || !nodes.has(childId)) continue;
    out.push(
      diagnostic({
        code: "bt.multiple_parents",
        message: `Node "${childId}" is listed as a child more than once; it runs only under the first parent`,
        assetGuid: ctx.assetGuid,
        graphId,
        nodeId: childId,
      }),
    );
  }

  let knownKeys: Set<string> | null = null;
  let keyEntryByName: Map<string, BlackboardKey> | null = null;
  if (ctx.blackboardKeyEntries) {
    knownKeys = new Set<string>();
    keyEntryByName = new Map<string, BlackboardKey>();
    for (const entry of ctx.blackboardKeyEntries) {
      knownKeys.add(entry.name);
      if (!keyEntryByName.has(entry.name)) keyEntryByName.set(entry.name, entry);
    }
  } else if (ctx.blackboardKeys) {
    knownKeys = new Set(ctx.blackboardKeys);
  }

  for (const node of doc.nodes) {
    if (node.kind === "task" && node.children.length > 0) {
      out.push(
        diagnostic({
          code: "bt.task_has_children",
          message: `Task "${node.id}" cannot own children`,
          assetGuid: ctx.assetGuid,
          graphId,
          nodeId: node.id,
        }),
      );
    }
    if (node.kind !== "task" && node.children.length === 0) {
      out.push(
        diagnostic({
          code: "bt.composite_empty",
          message: `Composite "${node.id}" has no children`,
          assetGuid: ctx.assetGuid,
          graphId,
          nodeId: node.id,
        }),
      );
    }
    if (node.kind === "parallel" && node.children.length < 2) {
      out.push(
        diagnostic({
          code: "bt.parallel_too_small",
          message: `Parallel "${node.id}" needs at least two children`,
          assetGuid: ctx.assetGuid,
          graphId,
          nodeId: node.id,
        }),
      );
    }
    if (knownKeys) {
      for (const key of referencedKeys(node)) {
        if (knownKeys.has(key)) continue;
        out.push(
          diagnostic({
            code: "bt.missing_blackboard_key",
            message: `Blackboard key "${key}" is not declared`,
            assetGuid: ctx.assetGuid,
            graphId,
            nodeId: node.id,
          }),
        );
      }
    }
    for (const field of propertyFieldsForClassId(node.classId, node.properties)) {
      if (!field.blackboardKeyKinds) continue;
      const rawKey = node.properties[field.key];
      const key = typeof rawKey === "string" ? keyEntryByName?.get(rawKey) : undefined;
      if (!key || field.blackboardKeyKinds.includes(key.type.kind)) continue;
      out.push(diagnostic({
        code: "bt.invalid_blackboard_key_type",
        message: `Blackboard key "${key.name}" must be a Vector or Object Reference`,
        assetGuid: ctx.assetGuid,
        graphId,
        nodeId: node.id,
      }));
    }
    for (const childId of node.children) {
      if (!nodes.has(childId)) {
        out.push(
          diagnostic({
            code: "bt.unknown_child",
            message: `Node "${node.id}" references missing child "${childId}"`,
            assetGuid: ctx.assetGuid,
            graphId,
            nodeId: node.id,
          }),
        );
      }
    }
  }

  if (nodes.has(doc.rootId) && hasCycle(doc, nodes)) {
    out.push(
      diagnostic({
        code: "bt.cycle",
        message: "Tree has a parent-child cycle",
        assetGuid: ctx.assetGuid,
        graphId,
        nodeId: doc.rootId,
      }),
    );
  }

  return out;
}
