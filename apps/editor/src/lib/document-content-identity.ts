import { stableStringify } from "@haptic/assets";

/**
 * Identity of an open document's content, recorded when its tab closes with
 * undo history and compared when it reopens (`EditSession.closeDocument` /
 * `reopenDocument`). Equal for structurally equal content whatever its key
 * order, so a saved document reloaded through its normalizer still matches.
 * Two independently mixed 32-bit hashes plus the serialized length keep an
 * accidental match between different contents negligible.
 */
export function documentContentIdentity(content: unknown): string {
  const text = stableStringify(content);
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ code, 0x5bd1e995);
    second ^= second >>> 15;
  }
  return `${text.length}:${(first >>> 0).toString(16)}:${(second >>> 0).toString(16)}`;
}

/**
 * Whether two document contents would save the same: equal as JSON, whatever
 * their key order (an `undefined` property counts as absent). Subtrees that
 * are the same object compare without a walk, and edits replace only the path
 * they change, so comparing a document with its saved content costs about the
 * size of the change, not of the document.
 */
export function sameDocumentContent(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left === "number" && typeof right === "number") return left === right || (Number.isNaN(left) && Number.isNaN(right));
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index++) {
      if (!sameDocumentContent(left[index], right[index])) return false;
    }
    return true;
  }
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  let defined = 0;
  for (const key of Object.keys(a)) {
    if (a[key] === undefined) continue;
    defined++;
    if (!Object.hasOwn(b, key) || !sameDocumentContent(a[key], b[key])) return false;
  }
  for (const key of Object.keys(b)) if (b[key] !== undefined) defined--;
  return defined === 0;
}
