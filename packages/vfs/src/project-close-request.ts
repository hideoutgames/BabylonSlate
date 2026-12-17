import { getHostPlatform } from "./platform";

/**
 * Asking the browser tab that has a project open to close it.
 *
 * Only the tab holding the project's session Web Lock listens on the
 * project's channel (it starts listening when it takes the lock and stops when
 * it releases it), so a tab that does not hold the project never answers. The
 * holder answers `asked` at once, then runs its editor's normal Close Project
 * flow through the registered handler; it answers `kept` when that flow leaves
 * the project open. A close needs no answer: the requester waits for the lock.
 */

/** The Web Lock a tab holds while it has the project open (one tab per project). */
export function projectSessionLockName(projectId: string): string {
  return `haptic:opfs-session:${projectId}`;
}

function closeChannelName(projectId: string): string {
  return `haptic:project-close:${projectId}`;
}

type CloseMessage =
  | { kind: "request"; requestId: string }
  | { kind: "asked"; requestId: string }
  | { kind: "kept"; requestId: string };

/** What the holder's Close Project flow did: closed the project, or kept it open (Cancel, a refusal or a failure). */
export type ProjectCloseAnswer = "closed" | "kept";
export type ProjectCloseRequestHandler = (projectId: string) => Promise<ProjectCloseAnswer>;

let closeRequestHandler: ProjectCloseRequestHandler | null = null;

/**
 * The editor's Close Project flow for a request from another tab. One per
 * document; returns the unregister function. Without one, requests go unanswered.
 */
export function setProjectCloseRequestHandler(handler: ProjectCloseRequestHandler): () => void {
  closeRequestHandler = handler;
  return () => {
    if (closeRequestHandler === handler) closeRequestHandler = null;
  };
}

function locksApi(): LockManager | undefined {
  return typeof navigator === "undefined" ? undefined : navigator.locks;
}

/**
 * True where another tab can hold a project and be asked to close it: the web
 * (browser storage), with Web Locks and BroadcastChannel. Desktop and mobile
 * hosts open a project in one window and never refuse an open this way.
 */
export function projectCloseRequestsSupported(): boolean {
  return getHostPlatform() === "web" && locksApi() !== undefined && typeof BroadcastChannel === "function";
}

/**
 * Answer close requests for `projectId` while this tab holds its session lock.
 * `holds` is checked again for each request. Returns the function that stops listening.
 */
export function listenForProjectCloseRequests(projectId: string, holds: () => boolean): () => void {
  if (typeof BroadcastChannel !== "function") return () => {};
  const channel = new BroadcastChannel(closeChannelName(projectId));
  let stopped = false;
  let running = false;
  const waiting = new Set<string>();
  const post = (message: CloseMessage) => {
    if (!stopped) channel.postMessage(message);
  };
  channel.onmessage = (event: MessageEvent<unknown>) => {
    const message = event.data as Partial<CloseMessage> | null;
    if (message?.kind !== "request" || typeof message.requestId !== "string") return;
    const handler = closeRequestHandler;
    if (stopped || !handler || !holds()) return;
    waiting.add(message.requestId);
    post({ kind: "asked", requestId: message.requestId });
    // A second request while the flow runs shares its outcome.
    if (running) return;
    running = true;
    // A failed flow counts as kept; the answer below never throws.
    void handler(projectId).catch((): ProjectCloseAnswer => "kept").then((answer) => {
      running = false;
      const answered = [...waiting];
      waiting.clear();
      if (answer === "kept") for (const requestId of answered) post({ kind: "kept", requestId });
    });
  };
  return () => {
    stopped = true;
    channel.close();
  };
}

/**
 * - `released`: the project is free now; open it.
 * - `kept`: the holder's Close Project flow kept it open.
 * - `no-answer`: no tab answered within `answerMs` (another browser profile or window that cannot hear, or a frozen tab).
 * - `timeout`: the holder was asked but had not closed it within `closeMs`.
 * - `unsupported`: this host cannot tell (no Web Locks or BroadcastChannel).
 */
export type AskToCloseOutcome = "released" | "kept" | "no-answer" | "timeout" | "unsupported";

export interface AskToCloseOptions {
  /** How long to wait for the holder to answer the request. */
  answerMs?: number;
  /** How long to wait, once it answered, for it to close the project. */
  closeMs?: number;
  /** The holder answered and is running its Close Project flow. */
  onAsked?: () => void;
}

/** Whether the project's session lock is free now; takes and releases it at once when it is. */
async function lockIsFree(locks: LockManager, name: string): Promise<boolean> {
  return locks.request(name, { ifAvailable: true }, (lock) => lock !== null);
}

/** Ask the tab that has `projectId` open to close it, and wait (bounded) until it does or says it will not. */
export async function askProjectHolderToClose(projectId: string, options: AskToCloseOptions = {}): Promise<AskToCloseOutcome> {
  const locks = locksApi();
  if (!locks || typeof BroadcastChannel !== "function") return "unsupported";
  const lockName = projectSessionLockName(projectId);
  if (await lockIsFree(locks, lockName)) return "released";
  const { answerMs = 3_000, closeMs = 120_000 } = options;
  const requestId = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
  const channel = new BroadcastChannel(closeChannelName(projectId));
  const timers: ReturnType<typeof setTimeout>[] = [];
  const waitLock = new AbortController();
  try {
    let onKept = () => {};
    const kept = new Promise<"kept">((resolve) => { onKept = () => resolve("kept"); });
    const asked = new Promise<boolean>((resolve) => {
      timers.push(setTimeout(() => resolve(false), answerMs));
      channel.onmessage = (event: MessageEvent<unknown>) => {
        const message = event.data as Partial<CloseMessage> | null;
        if (message?.requestId !== requestId) return;
        if (message.kind === "asked") resolve(true);
        else if (message.kind === "kept") onKept();
      };
    });
    channel.postMessage({ kind: "request", requestId } satisfies CloseMessage);
    if (!(await asked)) return (await lockIsFree(locks, lockName)) ? "released" : "no-answer";
    options.onAsked?.();
    timers.push(setTimeout(() => waitLock.abort(), closeMs));
    // Granted once the holder releases it; given back at once, so this tab's open claims it as usual.
    const released = locks.request(lockName, { signal: waitLock.signal }, () => undefined).then(
      () => "released" as const,
      () => "timeout" as const,
    );
    return await Promise.race([released, kept]);
  } finally {
    for (const timer of timers) clearTimeout(timer);
    waitLock.abort();
    channel.close();
  }
}

/** Why a tab whose project another tab opened (Open Here) writes nothing more to it. */
export const PROJECT_TAKEN_MESSAGE = "This project was opened in another tab. This tab is read-only.";

/** A write refused because another tab took this tab's project. */
export class ProjectTakenError extends Error {
  constructor() {
    super(PROJECT_TAKEN_MESSAGE);
    this.name = "ProjectTakenError";
  }
}

export function isProjectTaken(error: unknown): error is ProjectTakenError {
  return error instanceof ProjectTakenError;
}

const takenListeners = new Set<(projectId: string) => void>();

/** Told when another tab takes the session lock of a project this tab has open; returns the unsubscribe function. */
export function subscribeProjectTaken(listener: (projectId: string) => void): () => void {
  takenListeners.add(listener);
  return () => { takenListeners.delete(listener); };
}

/** The storage adapter that held the lock reports it taken; it already refuses writes. */
export function notifyProjectTaken(projectId: string): void {
  for (const listener of [...takenListeners]) listener(projectId);
}

/**
 * Open Here: take the project's session lock from a holder that did not answer
 * (`no-answer` or `timeout`). The holder, if it is alive, is told and stops
 * writing; the lock is given back at once so this tab's open claims it as usual.
 * Never offered after `kept`: a person in that tab chose to keep the project.
 */
export async function takeProjectFromSilentHolder(projectId: string): Promise<void> {
  const locks = locksApi();
  if (!locks) return;
  await locks.request(projectSessionLockName(projectId), { steal: true }, () => undefined);
}
