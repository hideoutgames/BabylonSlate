/**
 * Documentation tabs' state, one session per tab (`documentation:<session id>`): the pages it has shown (its own
 * Back and Forward history), the page title and the tab it returns to when closed. A session lives as long as its
 * tab; tabs are never restored.
 */

export interface DocumentationSession {
  readonly id: string;
  /** The tab a page was last opened here from; closing returns there. */
  readonly returnTo: string | null;
  /** Site paths with their fragment (`/scripting/class/branch#inputs`), oldest first. */
  readonly history: readonly string[];
  readonly index: number;
  /** The shown page's title; empty until the page reports it. */
  readonly title: string;
  /**
   * Advances when the tab must load `history[index]` (opened, Back, Forward, Home, a new target); a page the user
   * reached inside the frame is recorded without it.
   */
  readonly request: number;
}

type Listener = () => void;

const sessions = new Map<string, DocumentationSession>();
const listeners = new Set<Listener>();
let nextId = 1;
/** Sessions by when their tab was last in front, most recent last. */
let order: string[] = [];

function set(session: DocumentationSession): void {
  sessions.set(session.id, session);
  for (const listener of [...listeners]) listener();
}

export function subscribeDocumentationSessions(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getDocumentationSession(id: string): DocumentationSession | undefined {
  return sessions.get(id);
}

/** A new session showing `path`. */
export function createDocumentationSession(path: string, returnTo: string | null): DocumentationSession {
  const session: DocumentationSession = { id: String(nextId++), returnTo, history: [path], index: 0, title: "", request: 1 };
  order.push(session.id);
  set(session);
  return session;
}

/** Shows `path` next, dropping the pages ahead of the current one; opened from another tab, it returns to that one. */
export function navigateDocumentationSession(id: string, path: string, returnTo?: string | null): void {
  const session = sessions.get(id);
  if (!session) return;
  const history = [...session.history.slice(0, session.index + 1), path];
  set({ ...session, returnTo: returnTo ?? session.returnTo, history, index: history.length - 1, request: session.request + 1 });
}

/** Steps back (-1) or forward (+1) through the session's pages; nothing at either end. */
export function stepDocumentationSession(id: string, delta: -1 | 1): void {
  const session = sessions.get(id);
  if (!session) return;
  const index = session.index + delta;
  if (index < 0 || index >= session.history.length) return;
  set({ ...session, index, request: session.request + 1 });
}

/**
 * The page the frame now shows, as it reported it: a link followed inside it is a new page (no load request: it is
 * already there); the page it was asked to load only updates the title.
 */
export function recordDocumentationPage(id: string, path: string, title: string): void {
  const session = sessions.get(id);
  if (!session) return;
  if (session.history[session.index] === path) {
    if (session.title !== title) set({ ...session, title });
    return;
  }
  const history = [...session.history.slice(0, session.index + 1), path];
  set({ ...session, history, index: history.length - 1, title });
}

/** Marks the session's tab as the one in front, so Open Documentation reuses it. */
export function markDocumentationSessionActive(id: string): void {
  if (!sessions.has(id) || order[order.length - 1] === id) return;
  order = [...order.filter((entry) => entry !== id), id];
}

/** The session whose tab was in front most recently, among `open`. */
export function latestDocumentationSession(open: (id: string) => boolean): DocumentationSession | undefined {
  for (let index = order.length - 1; index >= 0; index--) {
    const id = order[index]!;
    if (open(id)) return sessions.get(id);
  }
  return undefined;
}

export function removeDocumentationSession(id: string): void {
  if (!sessions.delete(id)) return;
  order = order.filter((entry) => entry !== id);
  for (const listener of [...listeners]) listener();
}

/** Ends every session: the project's tabs are dropped. */
export function clearDocumentationSessions(): void {
  if (sessions.size === 0) return;
  sessions.clear();
  order = [];
  for (const listener of [...listeners]) listener();
}

/** The tab a closed Documentation tab returns to. */
export function documentationReturnDocumentId(id: string): string | null {
  return sessions.get(id)?.returnTo ?? null;
}

/** The tab title: `Documentation`, then the page's title. */
export function documentationTabLabel(title: string): string {
  return title ? `Documentation: ${title}` : "Documentation";
}
