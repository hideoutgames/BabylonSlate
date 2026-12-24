/**
 * What one rewrite changed in a document's JSON, recorded so it can be put back later, in the same document or in its
 * file, whatever was edited meanwhile: each change is found by object keys and element ids, never by index, and goes
 * back only where the document still holds what the rewrite left. Pure.
 */

type JsonRecord = Record<string, unknown>;
/** An object key, or the element of an array with that `id`. */
export type DocumentPathStep = string | { id: string };

export type DocumentChange =
  /** A key's value; a side that is absent had no such key. An array whose elements have no ids is one value. */
  | { path: DocumentPathStep[]; key: string; before?: { value: unknown }; after?: { value: unknown } }
  /** An element the rewrite removed from the array at `path`; `previous` is the id of the one before it, if any. */
  | { path: DocumentPathStep[]; removed: JsonRecord & { id: string }; previous: string | null };

/**
 * What an edit of one tab changed in other assets with it, for the tab's Undo step to put back: by asset guid (its own
 * file too), the changes in the asset's file and in the tab it had open, whose unsaved edits its file lacks.
 */
export type LinkedDocumentChanges = Record<string, { file: DocumentChange[]; tab: DocumentChange[] }>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The elements by id, or null for an array that has one without an id, or an id twice. */
function elementsById(value: unknown): Map<string, JsonRecord & { id: string }> | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const byId = new Map<string, JsonRecord & { id: string }>();
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.id !== "string" || !entry.id || byId.has(entry.id)) return null;
    byId.set(entry.id, entry as JsonRecord & { id: string });
  }
  return byId;
}

function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((entry, index) => sameJson(entry, b[index]));
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && sameJson(a[key], b[key]));
}

function collect(before: unknown, after: unknown, path: DocumentPathStep[], out: DocumentChange[]): boolean {
  if (before === after) return true;
  if (isRecord(before) && isRecord(after)) {
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const had = Object.hasOwn(before, key), has = Object.hasOwn(after, key);
      if (had && has && sameJson(before[key], after[key])) continue;
      const mark = out.length;
      if (had && has && collect(before[key], after[key], [...path, key], out)) continue;
      out.length = mark;
      out.push({ path, key, ...(had ? { before: { value: before[key] } } : {}), ...(has ? { after: { value: after[key] } } : {}) });
    }
    return true;
  }
  const elements = elementsById(before);
  // An array the rewrite emptied has no ids of its own left to compare.
  const left = Array.isArray(after) && after.length === 0 ? new Map<string, JsonRecord & { id: string }>() : elementsById(after);
  // Only elements changed in place or removed; anything else is recorded whole, by the caller.
  if (!elements || !left || [...left.keys()].some((id) => !elements.has(id))) return false;
  let previous: string | null = null;
  for (const [id, element] of elements) {
    const kept = left.get(id);
    if (!kept) out.push({ path, removed: element, previous });
    else if (!sameJson(element, kept)) collect(element, kept, [...path, { id }], out);
    previous = id;
  }
  return true;
}

/** The changes that turn `after` back into `before`. */
export function documentChanges(before: unknown, after: unknown): DocumentChange[] {
  const changes: DocumentChange[] = [];
  collect(before, after, [], changes);
  return changes;
}

/**
 * `content` with `changes` put back, sharing whatever did not change (`content` itself when nothing does). A change is
 * left out where the document has moved on: its place is gone, or holds neither what the rewrite left nor the old
 * value. `admit` can refuse to put an element back, given the object that holds its array.
 */
export function restoreDocumentChanges<T>(
  content: T,
  changes: readonly DocumentChange[],
  admit: (element: JsonRecord, holder: JsonRecord) => boolean = () => true,
): T {
  let next: unknown = content;
  for (const change of changes) next = restoreAt(next, change.path, change, admit, {});
  return next as T;
}

function restoreAt(node: unknown, path: readonly DocumentPathStep[], change: DocumentChange, admit: (element: JsonRecord, holder: JsonRecord) => boolean, holder: JsonRecord): unknown {
  const [step, ...rest] = path;
  if (step === undefined) return restoreHere(node, change, admit, holder);
  if (typeof step === "string") {
    if (!isRecord(node) || !Object.hasOwn(node, step)) return node;
    const child = restoreAt(node[step], rest, change, admit, node);
    return child === node[step] ? node : { ...node, [step]: child };
  }
  if (!Array.isArray(node)) return node;
  const index = node.findIndex((entry) => isRecord(entry) && entry.id === step.id);
  if (index < 0) return node;
  const child = restoreAt(node[index], rest, change, admit, holder);
  if (child === node[index]) return node;
  const copy = [...node];
  copy[index] = child;
  return copy;
}

function restoreHere(node: unknown, change: DocumentChange, admit: (element: JsonRecord, holder: JsonRecord) => boolean, holder: JsonRecord): unknown {
  if ("removed" in change) {
    if (!Array.isArray(node) || node.some((entry) => isRecord(entry) && entry.id === change.removed.id) || !admit(change.removed, holder)) return node;
    // After the element it followed, else (that one is gone too) at the end.
    const previous = change.previous === null ? -1 : node.findIndex((entry) => isRecord(entry) && entry.id === change.previous);
    const at = change.previous !== null && previous < 0 ? node.length : previous + 1;
    return [...node.slice(0, at), change.removed, ...node.slice(at)];
  }
  if (!isRecord(node)) return node;
  const has = Object.hasOwn(node, change.key);
  // Only over what the rewrite left there: a value set since stays.
  if (change.after ? !has || !sameJson(node[change.key], change.after.value) : has) return node;
  const next = { ...node };
  if (change.before) next[change.key] = change.before.value;
  else delete next[change.key];
  return next;
}
