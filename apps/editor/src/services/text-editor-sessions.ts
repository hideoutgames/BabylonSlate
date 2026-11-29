/**
 * Text Editor tab sessions: one per Inspector field opened in its own tab
 * (`text-editor:<session id>`). A session holds its field's binding (what it
 * edits, as data), so the tab reads and writes its document without the field:
 * it outlives the field's Inspector and its document's tab, and ends when the
 * tab closes or the project changes. A mounted field keeps its title, completion
 * names, live error and read-only state current. A module-level store for
 * `useSyncExternalStore`, without React.
 */
import type { TextBinding } from "./text-editor-bindings";

export type TextEditorMode = "text" | "markup" | "formula" | "typescript" | "glsl";

export interface TextEditorSession {
  /** Stable: `${sourceDocumentId}#${fieldKey}`. */
  id: string;
  sourceDocumentId: string;
  /** The field label, e.g. "Formula". */
  title: string;
  mode: TextEditorMode;
  /** What the tab edits. */
  binding: TextBinding;
  /** The last text known to be in the document: what the tab shows while the document is not open. */
  value: string;
  /** The field's own read-only state (an engine plugin, an editor-only component), last reported. */
  readOnly: boolean;
  /** Completion names for the code modes, last reported. */
  names: readonly string[];
  /** A live error from the mounted field (a Math Expression's parse error); null without one. */
  error: string | null;
  /** Whether an Inspector field for it is mounted, supplying `names` and `error`. */
  fieldMounted: boolean;
}

type Listener = () => void;

let sessions: ReadonlyMap<string, TextEditorSession> = new Map();
let snapshot: readonly TextEditorSession[] = [];
const listeners = new Set<Listener>();

function publish(next: Map<string, TextEditorSession>): void {
  sessions = next;
  snapshot = [...next.values()];
  for (const listener of [...listeners]) listener();
}

/** The session id for a field of a document; `fieldKey` holds no `#`. */
export function textEditorSessionId(sourceDocumentId: string, fieldKey: string): string {
  return `${sourceDocumentId}#${fieldKey}`;
}

/** The document a session id's field belongs to. */
export function textEditorSourceDocumentId(sessionId: string): string {
  const hash = sessionId.lastIndexOf("#");
  return hash < 0 ? sessionId : sessionId.slice(0, hash);
}

export function subscribeTextEditorSessions(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Every session, as one array replaced on each change (a stable `useSyncExternalStore` snapshot). */
export function listTextEditorSessions(): readonly TextEditorSession[] {
  return snapshot;
}

export function getTextEditorSession(id: string): TextEditorSession | undefined {
  return sessions.get(id);
}

/** Adds or replaces a session; an unchanged one publishes nothing. */
export function upsertTextEditorSession(session: TextEditorSession): void {
  const current = sessions.get(session.id);
  if (current && sameSession(current, session)) return;
  const next = new Map(sessions);
  next.set(session.id, Object.freeze({ ...session, names: Object.freeze([...session.names]) }));
  publish(next);
}

/** Changes an existing session's fields; a missing session stays missing. */
export function patchTextEditorSession(id: string, patch: Partial<Omit<TextEditorSession, "id">>): void {
  const current = sessions.get(id);
  if (current) upsertTextEditorSession({ ...current, ...patch });
}

/**
 * Follows the owning document to a new path (a rename or move): every session
 * of `oldSourceId` takes `newSourceId` and its binding the new path. Returns the
 * old and new session ids, so their tabs can follow too.
 */
export function repathTextEditorSessions(
  oldSourceId: string,
  newSourceId: string,
  newPath: string,
): Array<{ oldId: string; newId: string }> {
  const moved: Array<{ oldId: string; newId: string }> = [];
  const next = new Map<string, TextEditorSession>();
  for (const session of sessions.values()) {
    if (session.sourceDocumentId !== oldSourceId) {
      next.set(session.id, session);
      continue;
    }
    const id = textEditorSessionId(newSourceId, session.id.slice(oldSourceId.length + 1));
    moved.push({ oldId: session.id, newId: id });
    next.set(id, Object.freeze({
      ...session,
      id,
      sourceDocumentId: newSourceId,
      binding: { ...session.binding, source: { ...session.binding.source, path: newPath } },
    }));
  }
  if (moved.length > 0) publish(next);
  return moved;
}

export function removeTextEditorSession(id: string): void {
  if (!sessions.has(id)) return;
  const next = new Map(sessions);
  next.delete(id);
  publish(next);
}

export function clearTextEditorSessions(): void {
  if (sessions.size === 0) return;
  publish(new Map());
}

function sameSession(a: TextEditorSession, b: TextEditorSession): boolean {
  return a.sourceDocumentId === b.sourceDocumentId &&
    a.title === b.title &&
    a.mode === b.mode &&
    JSON.stringify(a.binding) === JSON.stringify(b.binding) &&
    a.value === b.value &&
    a.readOnly === b.readOnly &&
    a.error === b.error &&
    a.fieldMounted === b.fieldMounted &&
    a.names.length === b.names.length &&
    a.names.every((name, index) => name === b.names[index]);
}
