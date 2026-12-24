import { ENGINE_VERSION } from "@haptic/core";
import type { GameManifest } from "@haptic/exporter";
import { assetNameAndPath, withNames, type PlayerNames } from "./asset-names";
import { RESTART_REASON } from "./startup-restart";

/** Why the player stopped for good. */
export type PlayerFailureKind = "boot" | "sceneLoad" | "worker" | "script";

export type PlayerFailure = {
  kind: PlayerFailureKind;
  /** The Error as thrown, with its stack and `cause`, or whatever value failed. */
  error: unknown;
  sceneGuid?: string;
  /** The load phase the root published (`data-scene-load-phase`) when the scene failed. */
  sceneLoadPhase?: string;
  /** The last error diagnostic the game worker posted: the worker's own message and stack. */
  workerReport?: { message: string; stack?: string };
  /** The running Engine's WebGL renderer string, when one was created. */
  webglRenderer?: string;
  /** This was the game's second start: `startup-restart.ts` had loaded the page again. */
  restarted?: boolean;
  /** The name of the actor in a render slot, which the Engine's errors call by its number. */
  actorName?: PlayerNames["actorName"];
  /** The build's identity, and its catalog, which names the assets a message holds the ids of. */
  manifest?: Partial<Pick<GameManifest, "project" | "platform" | "assets">>;
};

export type PlayerCrashEnvironment = {
  engineVersion: string;
  userAgent?: string;
  crossOriginIsolated?: boolean;
  time: Date;
};

export const PLAYER_ERROR_TITLE = "The game stopped because of an error.";
const COPY_LABEL = "Copy Error Details";
const COPIED_LABEL = "Copied";
const COPY_FAILED_LABEL = "Copy Failed";
const COPIED_RESET_MS = 2000;
/** Longest single field of a report; a stack of a deep recursion stays readable and pasteable. */
const MAX_FIELD_CHARS = 4000;
/** Links of a `cause` chain, and inner errors of an AggregateError, a report follows. */
const MAX_NESTED_ERRORS = 5;

const FAILURE_LABELS: Record<PlayerFailureKind, string> = {
  boot: "boot",
  sceneLoad: "scene load",
  worker: "game worker",
  script: "game script",
};

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try { return String(error); } catch { return "Unknown error"; }
}

const namesOf = (failure: Pick<PlayerFailure, "manifest" | "actorName">): PlayerNames =>
  ({ assets: failure.manifest?.assets, actorName: failure.actorName });

/** The first line of the error's message, names for ids: what the screen shows under its fixed first line. */
export function playerErrorSummary(failure: Pick<PlayerFailure, "error" | "manifest" | "actorName">): string {
  const first = errorMessage(failure.error).split(/\r?\n/, 1)[0]?.trim();
  return first ? withNames(first, namesOf(failure)) : "Unknown error";
}

function bounded(value: string): string {
  if (value.length <= MAX_FIELD_CHARS) return value;
  return `${value.slice(0, MAX_FIELD_CHARS)}… [truncated ${value.length - MAX_FIELD_CHARS} characters]`;
}

/**
 * The plain-text crash report the Copy Error Details button copies. Pure: every value comes from its arguments.
 * Holds no project file contents, only the build identity, the failure and the device. Assets and actors read by name, never by id,
 * wherever the export knows one.
 */
export function formatPlayerCrashReport(failure: PlayerFailure, environment: PlayerCrashEnvironment): string {
  const lines = [PLAYER_ERROR_TITLE];
  // Named before the cut, which could leave half an id.
  const named = (value: string) => bounded(withNames(value, namesOf(failure)));
  const errorLines = (label: string, error: unknown) => {
    lines.push(`${label}: ${named(errorMessage(error))}`);
    if (error instanceof Error && error.stack) lines.push(`${label} stack:`, named(error.stack));
  };
  const project = failure.manifest?.project;
  if (project) lines.push(`Game: ${bounded(project.name)} ${bounded(project.version)} (build ${project.buildNumber})`);
  lines.push(`Engine: Haptic ${environment.engineVersion}`);
  lines.push(`Failed: ${FAILURE_LABELS[failure.kind]}`);
  if (failure.restarted) lines.push(`Restarted once before: ${RESTART_REASON}`);
  if (failure.sceneGuid) {
    const scene = failure.manifest?.assets?.find((entry) => entry.guid === failure.sceneGuid);
    lines.push(`Scene: ${bounded((scene && assetNameAndPath(scene)) || failure.sceneGuid)}`);
  }
  if (failure.sceneLoadPhase) lines.push(`Load phase: ${bounded(failure.sceneLoadPhase)}`);
  errorLines("Error", failure.error);
  const { error } = failure;
  if (error instanceof AggregateError) {
    error.errors.slice(0, MAX_NESTED_ERRORS).forEach((inner, index) => errorLines(`Inner error ${index + 1}`, inner));
    if (error.errors.length > MAX_NESTED_ERRORS) lines.push(`Inner errors left out: ${error.errors.length - MAX_NESTED_ERRORS}`);
  }
  let cause = error instanceof Error ? error.cause : undefined;
  for (let depth = 1; cause !== undefined && depth <= MAX_NESTED_ERRORS; depth++) {
    errorLines(depth === 1 ? "Cause" : `Cause ${depth}`, cause);
    cause = cause instanceof Error ? cause.cause : undefined;
  }
  if (failure.workerReport) {
    lines.push(`Worker error: ${named(failure.workerReport.message)}`);
    if (failure.workerReport.stack) lines.push("Worker stack:", named(failure.workerReport.stack));
  }
  if (failure.manifest?.platform) lines.push(`Packaged for: ${failure.manifest.platform}`);
  if (environment.userAgent) lines.push(`User agent: ${bounded(environment.userAgent)}`);
  if (environment.crossOriginIsolated !== undefined) lines.push(`Cross-origin isolated: ${environment.crossOriginIsolated ? "yes" : "no"}`);
  if (failure.webglRenderer) lines.push(`WebGL renderer: ${bounded(failure.webglRenderer)}`);
  lines.push(`Time: ${environment.time.toISOString()}`);
  return `${lines.join("\n")}\n`;
}

/** Writes through a selected hidden text area: the path WebViews without the Clipboard API, or that refuse it, still allow. */
function copyWithSelection(text: string, doc: Document): boolean {
  const area = doc.createElement("textarea");
  area.value = text;
  area.readOnly = true;
  area.setAttribute("aria-hidden", "true");
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "0";
  area.style.opacity = "0";
  doc.body.append(area);
  try {
    area.select();
    area.setSelectionRange(0, text.length);
    return doc.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

/**
 * Copies `text`, starting synchronously so it runs inside the click's user activation: the Clipboard API
 * first, then a selection copy when the API is missing or refuses (non-secure pages, WebViews, a host that
 * denies the clipboard permission). Resolves whether either one copied.
 */
export function copyPlayerText(text: string, doc: Document = document): Promise<boolean> {
  const clipboard = doc.defaultView?.navigator.clipboard;
  if (typeof clipboard?.writeText !== "function") return Promise.resolve(copyWithSelection(text, doc));
  let written: Promise<void>;
  try { written = clipboard.writeText(text); } catch { return Promise.resolve(copyWithSelection(text, doc)); }
  return written.then(() => true, () => copyWithSelection(text, doc));
}

/** The renderer string the Engine read when it created its context; nothing when it has none. Never creates a context. */
export function webglRendererOf(engine: unknown): string | undefined {
  try {
    const renderer = (engine as { getInfo?: () => { renderer?: unknown } } | null | undefined)?.getInfo?.()?.renderer;
    return typeof renderer === "string" && renderer ? renderer : undefined;
  } catch { return undefined; }
}

function crashEnvironment(doc: Document): PlayerCrashEnvironment {
  const view = doc.defaultView;
  return {
    engineVersion: ENGINE_VERSION,
    userAgent: view?.navigator.userAgent,
    crossOriginIsolated: view?.crossOriginIsolated,
    time: new Date(),
  };
}

function errorContainer(doc: Document): HTMLElement {
  const existing = doc.getElementById("player-error");
  if (existing) return existing;
  // A page without the element (an older custom index.html) still gets the message.
  const created = doc.createElement("div");
  created.id = "player-error";
  created.dataset.testid = "player-error";
  created.setAttribute("role", "alert");
  (doc.getElementById("player-root") ?? doc.body).append(created);
  return created;
}

/**
 * Shows the fatal error screen over the stopped game: a fixed first line, the error's first line and a
 * Copy Error Details button. The first failure wins; later ones only reach the console. Text only, never markup.
 */
export function showPlayerFatalError(failure: PlayerFailure, doc: Document = document): void {
  console.error(`[player] The game stopped (${FAILURE_LABELS[failure.kind]}).`, failure.error);
  const container = errorContainer(doc);
  if (container.dataset.failure) return;
  container.dataset.failure = failure.kind;
  const report = formatPlayerCrashReport(failure, crashEnvironment(doc));
  const title = doc.createElement("p");
  title.textContent = PLAYER_ERROR_TITLE;
  const summary = doc.createElement("p");
  summary.dataset.testid = "player-error-summary";
  summary.textContent = playerErrorSummary(failure);
  const button = doc.createElement("button");
  button.type = "button";
  button.dataset.testid = "player-error-copy";
  button.textContent = COPY_LABEL;
  const details = doc.createElement("pre");
  details.dataset.testid = "player-error-details";
  details.hidden = true;
  details.textContent = report;
  let reset: ReturnType<typeof setTimeout> | undefined;
  button.addEventListener("click", () => {
    clearTimeout(reset);
    void copyPlayerText(report, doc).then((copied) => {
      if (copied) {
        button.textContent = COPIED_LABEL;
        reset = setTimeout(() => { button.textContent = COPY_LABEL; }, COPIED_RESET_MS);
        return;
      }
      button.textContent = COPY_FAILED_LABEL;
      details.hidden = false;
    });
  });
  container.replaceChildren(title, summary, button, details);
  container.hidden = false;
}

/** Takes the screen down again: a Preview Build host relaunching after a failed boot. */
export function clearPlayerFatalError(doc: Document = document): void {
  const container = doc.getElementById("player-error");
  if (!container) return;
  container.replaceChildren();
  container.hidden = true;
  delete container.dataset.failure;
}
