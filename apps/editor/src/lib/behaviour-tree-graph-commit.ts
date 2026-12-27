import {
  BT_LAYOUT_ATTACHMENT_ROW,
  BT_LAYOUT_NODE_HEIGHT,
  BT_LAYOUT_NODE_WIDTH,
  applyNodePositions,
  canReparentNode,
  createDefaultBehaviourTree,
  parseBehaviourTreeDocument,
  serializedToBehaviourTree,
  type BehaviourTreeDocument,
} from "@haptic/behaviour-tree";
import type { SerializedGraph } from "@haptic/core";

/** The tree a Behaviour Tree document body holds, or a new default tree when it holds none. */
export function asTree(payload: Record<string, unknown>): BehaviourTreeDocument {
  return parseBehaviourTreeDocument(payload) ?? createDefaultBehaviourTree();
}

/**
 * The tree with a node just added as the last child of `parentId` drawn under its parent, clear of other nodes: right
 * of its siblings, since children run from left to right and drawn among them it would change places on the next edit.
 */
function placeLastChild(tree: BehaviourTreeDocument, nodeId: string, parentId: string): BehaviourTreeDocument {
  const positions = tree.editorPositions ?? {};
  const parent = tree.nodes.find((node) => node.id === parentId);
  const above = positions[parentId];
  const siblings = (parent?.children ?? [])
    .flatMap((id) => id !== nodeId && positions[id] ? [positions[id]] : []);
  const last = siblings.reduce((right, position) => (position.x > right.x ? position : right), siblings[0]!);
  if (!parent || (!last && !above)) return tree;
  // The parent's decorators and services make its card taller.
  const y = last?.y ?? above!.y + BT_LAYOUT_NODE_HEIGHT + (parent.decorators.length + parent.services.length) * BT_LAYOUT_ATTACHMENT_ROW;
  const others = Object.entries(positions).flatMap(([id, position]) => id === nodeId ? [] : [position]);
  let x = last ? last.x + BT_LAYOUT_NODE_WIDTH : above!.x;
  for (let blocked = true; blocked;) {
    const over = others.find((other) => Math.abs(other.x - x) < BT_LAYOUT_NODE_WIDTH && Math.abs(other.y - y) < BT_LAYOUT_NODE_HEIGHT);
    blocked = over !== undefined;
    if (over) x = over.x + BT_LAYOUT_NODE_WIDTH;
  }
  return { ...tree, editorPositions: { ...positions, [nodeId]: { x, y } } };
}

/**
 * Gives each new node no wire reached a parent: a node added above an existing one takes its place under its old
 * parent, among the siblings by position; any other becomes the last child of `parentId`, or of the root when that is
 * in the new node's own branch.
 */
function attachNewBehaviourTreeNodes(
  next: BehaviourTreeDocument,
  previous: BehaviourTreeDocument,
  parentId: string | null,
): BehaviourTreeDocument {
  const prevIds = new Set(previous.nodes.map((node) => node.id));
  const claimed = new Set(next.nodes.flatMap((node) => node.children));
  const x = (id: string) => next.editorPositions?.[id]?.x ?? 0;
  let tree = next;
  for (const orphan of next.nodes) {
    if (prevIds.has(orphan.id) || claimed.has(orphan.id)) continue;
    const above = previous.nodes.find((node) => node.children.some((id) => orphan.children.includes(id)));
    const target = [above?.id, parentId, next.rootId].find((id) => id && canReparentNode(tree, orphan.id, id));
    if (!target) continue;
    tree = {
      ...tree,
      nodes: tree.nodes.map((node) => {
        if (node.id !== target) return node;
        const children = [...node.children, orphan.id];
        return { ...node, children: target === above?.id ? children.sort((a, b) => x(a) - x(b)) : children };
      }),
    };
    if (target !== above?.id) tree = placeLastChild(tree, orphan.id, target);
  }
  return tree;
}

export function commitBehaviourTreeGraphChange(
  doc: BehaviourTreeDocument,
  graph: SerializedGraph,
  meta: { kind?: string } | undefined,
  parentId: string | null,
): { next: BehaviourTreeDocument; mergeKey?: string } {
  if (meta?.kind === "position") {
    const positions: Record<string, { x: number; y: number }> = {};
    for (const node of graph.nodes) {
      positions[node.id] = { x: node.position.x, y: node.position.y };
    }
    return { next: applyNodePositions(doc, positions) };
  }
  return {
    next: attachNewBehaviourTreeNodes(
      serializedToBehaviourTree(graph, doc),
      doc,
      parentId,
    ),
  };
}
