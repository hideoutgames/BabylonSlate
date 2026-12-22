type TreeGuideSegment = "full" | "end" | null;

/** Resolve sibling continuations before windowing so off-screen rows still join correctly. */
export function treeGuideSegments(
  nodes: readonly { depth: number }[],
): TreeGuideSegment[][] {
  const nextAtDepth: number[] = [];
  const hasNextSibling: boolean[] = [];
  for (let index = nodes.length - 1; index >= 0; index--) {
    const depth = nodes[index]!.depth;
    nextAtDepth.length = depth + 1;
    hasNextSibling[index] = nextAtDepth[depth] !== undefined;
    nextAtDepth[depth] = index;
  }
  const ancestorContinues: boolean[] = [];
  return nodes.map((node, index) => {
    const segments = Array.from(
      { length: node.depth },
      (_, level): TreeGuideSegment =>
        level === node.depth - 1
          ? hasNextSibling[index]
            ? "full"
            : "end"
          : ancestorContinues[level + 1]
            ? "full"
            : null,
    );
    ancestorContinues.length = node.depth + 1;
    ancestorContinues[node.depth] = hasNextSibling[index]!;
    return segments;
  });
}

/** The rows that share the parent of the row at `index`, their own children included: the open branch it sits in. */
export function treeBranch(
  nodes: readonly { depth: number }[],
  index: number,
): { level: number; start: number; end: number } | null {
  const depth = nodes[index]?.depth ?? 0;
  if (depth === 0) return null;
  let start = index;
  while (start > 0 && nodes[start - 1]!.depth >= depth) start -= 1;
  let end = index + 1;
  while (end < nodes.length && nodes[end]!.depth >= depth) end += 1;
  return { level: depth - 1, start, end };
}
