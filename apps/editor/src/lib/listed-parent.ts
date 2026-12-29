/**
 * The parent a row is listed under. A parent that is not in `parentById`, or a
 * chain that loops back to the row, lists it at the root so it stays visible.
 */
export function listedParent(
  id: string,
  parentById: ReadonlyMap<string, string | null>,
): string | null {
  const parent = parentById.get(id) ?? null;
  if (parent === null || !parentById.has(parent)) return null;
  const seen = new Set<string>();
  let cursor: string | null = parent;
  while (cursor !== null && parentById.has(cursor) && !seen.has(cursor)) {
    if (cursor === id) return null;
    seen.add(cursor);
    cursor = parentById.get(cursor) ?? null;
  }
  return parent;
}
