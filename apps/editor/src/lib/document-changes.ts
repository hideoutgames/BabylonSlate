/**
 * What one rewrite changed in a document's JSON, recorded so it can be put back later, whatever was edited meanwhile:
 * each change is found by object keys and element ids, or in a list without ids by the entry itself, and goes back only
 * where the document still holds what the rewrite left. Pure.
 */

type JsonRecord = Record<string, unknown>;
/** An object key, or the element of an array with that `id`. */
export type DocumentPathStep = string | { id: string };

export type DocumentChange =
  /** A key's value; a side that is absent had no such key. */
  | { path: DocumentPathStep[]; key: string; before?: { value: unknown }; after?: { value: unknown } }
  /** Entries of the array at `path`, whose elements have no ids: `after`, as the rewrite left it, tells them apart later. */
  | { path: DocumentPathStep[]; after: unknown[]; entries: Array<{ at: number; before: { value: unknown } } | { at: number; changes: DocumentChange[] }> }
  /** An element the rewrite removed from the array at `path`; `previous` is the id of the one before it, if any. */
  | { path: DocumentPathStep[]; removed: JsonRecord & { id: string }; previous: string | null };

/**
 * What an edit of one tab changed in other assets with it, for the tab's Undo step to put back: by asset guid (its own
 * file too), the changes in the asset's file and in the tab it had open, which differ where the tab had unsaved edits.
 */
export type LinkedDocumentChanges = Record<string, { file: DocumentChange[]; tab: DocumentChange[] }>;

/** Adds the changes from `before` to `after` to one side of an asset's, each once. */
export function recordLinkedChanges(documents: LinkedDocumentChanges, guid: string, side: "file" | "tab", before: unknown, after: unknown): void {
  const found = documentChanges(before, after);
  if (found.length === 0) return;
  const changes = (documents[guid] ??= { file: [], tab: [] })[side];
  const known = new Set(changes.map((change) => JSON.stringify(change)));
  changes.push(...found.filter((change) => !known.has(JSON.stringify(change))));
}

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
  if (!Array.isArray(before) || !Array.isArray(after)) return false;
  const elements = elementsById(before);
  // An array the rewrite emptied has no ids of its own left to compare.
  const left = after.length === 0 ? new Map<string, JsonRecord & { id: string }>() : elementsById(after);
  if (!elements || !left) {
    // A list without ids: only entries changed in place. One that grew or shrank is recorded whole, by the caller.
    if (before.length !== after.length) return false;
    const entries: Extract<DocumentChange, { entries: unknown }>["entries"] = [];
    before.forEach((entry, at) => {
      if (sameJson(entry, after[at])) return;
      const changes: DocumentChange[] = [];
      entries.push(collect(entry, after[at], [], changes) ? { at, changes } : { at, before: { value: entry } });
    });
    out.push({ path, after, entries });
    return true;
  }
  // Only elements changed in place or removed; anything else is recorded whole too.
  if ([...left.keys()].some((id) => !elements.has(id))) return false;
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
  if ("entries" in change) {
    if (!Array.isArray(node)) return node;
    let next: unknown[] = node;
    for (const entry of change.entries) {
      const at = placeOf(entry.at, change.after, node);
      if (at < 0) continue;
      let value: unknown = node[at];
      if ("changes" in entry) for (const nested of entry.changes) value = restoreAt(value, nested.path, nested, admit, holder);
      else if (sameJson(value, change.after[entry.at])) value = entry.before.value;
      if (value === node[at]) continue;
      if (next === node) next = [...node];
      next[at] = value;
    }
    return next;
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

/**
 * Where entry `at` of a list without ids, as the rewrite left it (`was`), is in the list as it is now: where it was, in
 * what is left at either end of a list that grew or shrank, the one entry equal to it wherever it moved, or where it was
 * with an edit inside it. -1 when none of these says.
 */
function placeOf(at: number, was: readonly unknown[], now: readonly unknown[]): number {
  if (now.length === was.length) {
    if (sameJson(now[at], was[at])) return at;
  } else {
    const shared = Math.min(now.length, was.length);
    let head = 0;
    while (head < shared && sameJson(now[head], was[head])) head += 1;
    if (at < head) return at;
    let tail = 0;
    while (tail < shared - head && sameJson(now[now.length - 1 - tail], was[was.length - 1 - tail])) tail += 1;
    if (at >= was.length - tail) return at + now.length - was.length;
  }
  if (was.filter((entry) => sameJson(entry, was[at])).length === 1) {
    const equal = now.flatMap((entry, index) => sameJson(entry, was[at]) ? [index] : []);
    if (equal.length > 0) return equal.length === 1 ? equal[0]! : -1;
  }
  // Edited in place, unless another of the entries is there now.
  return now.length === was.length && !was.some((entry) => sameJson(entry, now[at])) ? at : -1;
}
