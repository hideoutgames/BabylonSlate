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

/**
 * The way down to the row at `index`, one stretch per level: its line runs through the rows from `start` and turns in
 * at `end`, the row's ancestor (or the row itself) one level deeper.
 */
export function treePath(nodes: readonly { depth: number }[], index: number): { start: number; end: number }[] {
  const path: { start: number; end: number }[] = [];
  let end = index;
  for (let depth = nodes[index]?.depth ?? 0; depth > 0; depth -= 1) {
    let start = end;
    while (start > 0 && nodes[start - 1]!.depth >= depth) start -= 1;
    path[depth - 1] = { start, end };
    end = start - 1;
  }
  return path;
}
