/**
 * Field-edit identity for whole-value snapshot commands (asset documents and
 * Class fields such as `components`). Edits that change the same leaves are
 * one field being dragged or typed, so a continuous gesture coalesces into one
 * Undo step without every host naming its own key.
 */

/** More changed leaves than this is not a field edit and gets no key. */
const MAX_FIELD_PATHS = 64;

/** Plain records only: typed arrays and other objects are compared as one leaf, by identity. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

/**
 * Pushes the paths of differing leaves. Unchanged subtrees that keep their
 * identity (immutable updates) are skipped without a walk. Returns false for a
 * structural change (an array that grew or shrank) or too many leaves.
 */
function collectChangedPaths(a: unknown, b: unknown, path: string, out: string[]): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let index = 0; index < a.length; index++) {
      if (!collectChangedPaths(a[index], b[index], `${path}/${index}`, out)) return false;
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    for (const key of Object.keys(a)) {
      if (!collectChangedPaths(a[key], b[key], `${path}/${key}`, out)) return false;
    }
    for (const key of Object.keys(b)) {
      if (!(key in a) && !collectChangedPaths(undefined, b[key], `${path}/${key}`, out)) return false;
    }
    return true;
  }
  out.push(path);
  return out.length <= MAX_FIELD_PATHS;
}

/**
 * `scope:` plus the sorted paths of the leaves `to` changes from `from`, or
 * undefined when nothing changed or the change is structural (an item added or
 * removed, the whole value set or cleared), which never continues a gesture.
 */
export function changedPathsMergeKey(scope: string, from: unknown, to: unknown): string | undefined {
  const paths: string[] = [];
  if (!collectChangedPaths(from, to, "", paths) || paths.length === 0 || paths[0] === "") return undefined;
  return `${scope}:${paths.sort().join("|")}`;
}

/** Whether two JSON values are equal, walking only subtrees whose identity differs. */
export function sameSnapshot(from: unknown, to: unknown): boolean {
  const paths: string[] = [];
  return collectChangedPaths(from, to, "", paths) && paths.length === 0;
}
