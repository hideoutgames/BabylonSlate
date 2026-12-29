import { holdsSearchWords, searchWords } from "@haptic/core";
import { engineClassIds } from "@haptic/editor-kit";
import type { DebugInspectNode } from "@haptic/object-model";
import { engineClassDisplayName } from "./code-members";

export type FlattenedInspectNode = DebugInspectNode & {
  depth: number;
  hasChildren: boolean;
};

const ENGINE_CLASSES: ReadonlySet<string> = new Set(engineClassIds());

/** An object's name: its own, or for one without, its class, an engine class as the editor names it (`Rigid Body`). */
export function inspectNodeName(node: Pick<DebugInspectNode, "label" | "classId">): string {
  if (node.label !== node.classId || !ENGINE_CLASSES.has(node.classId)) return node.label;
  return engineClassDisplayName(node.classId.replace(/Component$/, ""));
}

function nodeMatchesWords(node: DebugInspectNode, words: readonly string[]): boolean {
  return holdsSearchWords(`${node.label} ${inspectNodeName(node)} ${node.classId} ${node.id}`.toLowerCase(), words);
}

export function flattenInspectTree(
  nodes: DebugInspectNode[],
  expandedIds: Set<string>,
  query: string,
): FlattenedInspectNode[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const childrenByParent = new Map<string | null, DebugInspectNode[]>();
  for (const node of nodes) {
    const parentId = node.parentId;
    const key = parentId && byId.has(parentId) ? parentId : null;
    const list = childrenByParent.get(key) ?? [];
    list.push(node);
    childrenByParent.set(key, list);
  }

  const trimmed = query.trim();
  const words = searchWords(query);
  const matchingIds = new Set<string>();
  const ancestorIds = new Set<string>();
  if (trimmed) {
    for (const node of nodes) {
      if (!nodeMatchesWords(node, words)) {
        continue;
      }
      matchingIds.add(node.id);
      let parentId = node.parentId;
      while (parentId && byId.has(parentId)) {
        ancestorIds.add(parentId);
        parentId = byId.get(parentId)?.parentId ?? null;
      }
    }
  }

  const out: FlattenedInspectNode[] = [];
  const listed = (node: DebugInspectNode) => !trimmed || matchingIds.has(node.id) || ancestorIds.has(node.id);
  const walk = (node: DebugInspectNode, depth: number) => {
    // A search lists only the matches and what leads to them, so a match whose children do not match has nothing to open.
    const children = (childrenByParent.get(node.id) ?? []).filter(listed);
    out.push({ ...node, depth, hasChildren: children.length > 0 });
    if (children.length === 0) {
      return;
    }
    const showChildren = trimmed ? true : expandedIds.has(node.id);
    if (!showChildren) {
      return;
    }
    for (const child of children) {
      walk(child, depth + 1);
    }
  };

  for (const root of childrenByParent.get(null) ?? []) {
    if (listed(root)) walk(root, 0);
  }
  return out;
}

export function nextInspectSelection(
  previousId: string | null,
  nodes: DebugInspectNode[],
): string | null {
  if (!previousId) {
    return null;
  }
  return nodes.some((node) => node.id === previousId) ? previousId : null;
}
