import { diagnostic, type Diagnostic, type TypeContext } from "@haptic/scripting";
import { isBuiltinBehaviourTreeClassId } from "@haptic/core";
import type { BehaviourTreeDocument, BlackboardKey, BtNode } from "./types";
import { propertyFieldsForClassId, titleForBtClassId } from "./catalog";
import { builtinClassId } from "./builtins";

/** The project's and the engine's Classes, as the checks of a tree's custom nodes, decorators and services ask for them. */
export interface BehaviourTreeClasses {
  has(classId: string): boolean;
  /** What the editor shows a node, decorator or service of the Class by. */
  title(classId: string): string;
  /**
   * For a Class that is not based on `base`: its name and folder, and those of the Class called `classId` that is, which
   * a tree that holds a name in place of an id means. Null for one that is based on it.
   */
  misplaced(classId: string, base: "BTTask" | "BTDecorator" | "BTService"): { name: string; meant?: string } | null;
}

export type BehaviourTreeValidateContext = Pick<TypeContext, "assetGuid"> & {
  /** The tree's document id, so rows group under its tab; default `tree`. */
  graphId?: string;
  blackboardKeys?: readonly string[];
  blackboardKeyEntries?: readonly BlackboardKey[];
  /** Without them, no custom Class is checked, and each is titled by its id. */
  classes?: BehaviourTreeClasses;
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
  for (const row of node.decorators) push(row.properties.key);
  for (const row of node.services) push(row.properties.key);
  return [...new Set(keys)];
}


/** Each Blackboard key field left empty on the node, its decorators and its services, with what that makes of it. */
function missingKeyRows(node: BtNode, titleOf: (classId: string) => string): Array<{ title: string; label: string; effect: string }> {
  const rows: Array<{ title: string; label: string; effect: string }> = [];
  const check = (classId: string, properties: Record<string, unknown>, suffix: string) => {
    const effect = suffix === " (decorator)"
      ? "it keeps its node from running"
      : builtinClassId(classId) === "bt.task.moveToBlackboardKey" ? "it fails" : "it does nothing";
    for (const field of propertyFieldsForClassId(classId, properties)) {
      if (field.kind !== "blackboardKey") continue;
      const value = properties[field.key];
      if (typeof value === "string" && value.trim() !== "") continue;
      rows.push({ title: `${titleOf(classId)}${suffix}`, label: field.label, effect });
    }
  };
  check(node.classId, node.properties, "");
  for (const row of node.decorators) check(row.classId, row.properties, " (decorator)");
  for (const row of node.services) check(row.classId, row.properties, " (service)");
  return rows;
}

/** Each asset setting (a clip, a sound) a built-in task has left empty. */
function missingAssetRows(node: BtNode): string[] {
  return propertyFieldsForClassId(node.classId, node.properties)
    .filter((field) => field.kind === "asset" && !(typeof node.properties[field.key] === "string" && (node.properties[field.key] as string).trim()))
    .map((field) => field.label);
}

/** What is wrong with the custom Classes of the node, its decorators and its services: gone, or none of their kind. */
function classProblems(node: BtNode, classes: BehaviourTreeClasses): string[] {
  return [
    ...(node.kind === "task" ? [{ classId: node.classId, base: "BTTask" as const, suffix: "" }] : []),
    ...node.decorators.map(({ classId }) => ({ classId, base: "BTDecorator" as const, suffix: " (decorator)" })),
    ...node.services.map(({ classId }) => ({ classId, base: "BTService" as const, suffix: " (service)" })),
  ].flatMap(({ classId, base, suffix }) => {
    if (isBuiltinBehaviourTreeClassId(classId)) return [];
    const title = `${classes.title(classId)}${suffix}`;
    if (!classes.has(classId)) return [`The Class of ${title} is no longer in the project. Delete it from the tree, or choose another Class.`];
    const misplaced = classes.misplaced(classId, base);
    if (!misplaced) return [];
    return [`The Class of ${title} is ${misplaced.name}, which is not based on ${base}. ${misplaced.meant ? `Choose ${misplaced.meant} instead.` : "Delete it from the tree, or choose another Class."}`];
  });
}

export function validateBehaviourTree(
  doc: BehaviourTreeDocument,
  ctx: BehaviourTreeValidateContext,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const nodes = byId(doc);
  const graphId = ctx.graphId ?? "tree";
  const titleOf = ctx.classes?.title ?? titleForBtClassId;
  /** A node as the editor titles it: `Sequence`, `Set Blackboard`. */
  const nodeTitle = (node: BtNode | undefined, id: string) => node ? titleOf(node.classId) : `"${id}"`;

  if (!nodes.has(doc.rootId)) {
    out.push(
      diagnostic({
        code: "bt.missing_root",
        message: "The tree has no Root node. Add one.",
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
        message: `${nodeTitle(nodes.get(childId), childId)} is a child of more than one node; it runs only under the first. Remove the other connections.`,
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
          message: `${nodeTitle(node, node.id)} is a task, so it cannot have children; move them under a Selector, Sequence or Parallel.`,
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
          message: `${nodeTitle(node, node.id)} has no children; add at least one.`,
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
          message: `${nodeTitle(node, node.id)} needs at least two children. Add another child.`,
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
            message: `${nodeTitle(node, node.id)} uses Blackboard key "${key}", which the Blackboard does not declare. Choose another key or add it to the Blackboard.`,
            assetGuid: ctx.assetGuid,
            graphId,
            nodeId: node.id,
          }),
        );
      }
    }
    for (const row of missingKeyRows(node, titleOf)) {
      out.push(diagnostic({
        severity: "warning",
        code: "bt.missing_key",
        message: `${row.title} has no ${row.label} chosen, so ${row.effect}. Choose a Blackboard key.`,
        assetGuid: ctx.assetGuid,
        graphId,
        nodeId: node.id,
      }));
    }
    for (const label of missingAssetRows(node)) {
      out.push(diagnostic({
        severity: "warning",
        code: "bt.missing_asset",
        message: `${nodeTitle(node, node.id)} has no ${label} chosen, so it fails. Choose one in the Inspector.`,
        assetGuid: ctx.assetGuid,
        graphId,
        nodeId: node.id,
      }));
    }
    const customComposite = node.kind !== "task" && !isBuiltinBehaviourTreeClassId(node.classId);
    if (customComposite) {
      out.push(diagnostic({
        code: "bt.missing_class",
        message: `${titleOf(node.classId)} is a custom composite, and composites cannot be custom. Choose Selector, Sequence or Parallel as its Class.`,
        assetGuid: ctx.assetGuid,
        graphId,
        nodeId: node.id,
      }));
    }
    for (const message of ctx.classes ? classProblems(node, ctx.classes) : []) {
      out.push(diagnostic({
        code: "bt.missing_class",
        message,
        assetGuid: ctx.assetGuid,
        graphId,
        nodeId: node.id,
      }));
    }
    if (!knownKeys && doc.blackboardGuid === null && referencedKeys(node).length > 0) {
      out.push(diagnostic({
        severity: "warning",
        code: "bt.no_blackboard",
        message: `${nodeTitle(node, node.id)} uses Blackboard key "${referencedKeys(node).join('", "')}", but the tree has no Blackboard. Choose one in the Blackboard window.`,
        assetGuid: ctx.assetGuid,
        graphId,
        nodeId: node.id,
      }));
    }
    for (const field of propertyFieldsForClassId(node.classId, node.properties)) {
      if (!field.blackboardKeyKinds) continue;
      const rawKey = node.properties[field.key];
      const key = typeof rawKey === "string" ? keyEntryByName?.get(rawKey) : undefined;
      if (!key || field.blackboardKeyKinds.includes(key.type.kind)) continue;
      out.push(diagnostic({
        code: "bt.invalid_blackboard_key_type",
        message: `${nodeTitle(node, node.id)} needs a Vector or Object Reference key, but Blackboard key "${key.name}" is not one. Choose another key.`,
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
            message: `${nodeTitle(node, node.id)} lists a child that no longer exists. Delete the connection.`,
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
        message: "The tree has a loop of parent and child connections. Remove a connection to break the loop.",
        assetGuid: ctx.assetGuid,
        graphId,
        nodeId: doc.rootId,
      }),
    );
  }

  return out;
}
