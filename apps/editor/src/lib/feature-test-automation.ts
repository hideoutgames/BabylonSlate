import { isStorageNotFound, type ProjectStorage } from "@haptic/core";
import {
  createAutomationStorage, getHostDeviceState, getHostWebProcess, holdScreenAwake, THERMAL_STATES, type HostDeviceState, type HostWebProcess, type ThermalState,
} from "@haptic/vfs";
import { updateAppSettings } from "../context/app-settings-context";
import type { FeatureTestAutomationInfo, FeatureTestCheckReport } from "../services/feature-test-check";
import { getBuildIdentity, getBuildLabel } from "./build-identity";
import { clipText } from "./diagnostic-info";
import { INVALID_RUN } from "./feature-test-automation-gate";
import type { AutomationRequest } from "./feature-test-automation-request";
import { loadSavedCheckRecord } from "./feature-test-check-record";

/**
 * Checks a computer starts without a tap: it writes `request.json` into the app's automation folder
 * (`createAutomationStorage`), launches the app and reads `runs/<id>/` until its status ends. Home takes the request
 * (`takeAutomatedRun`) and opens the project; the check dialog, mounted with it, claims the run (`claimAutomatedRun`)
 * and measures as it does after a Breakdown's reload. The files are a contract with that computer's script:
 * `.agents/reference/development.md`, "Automated checks on a device".
 */
const REQUEST = "request.json";
const RUNS = "runs";
/** The project automated checks use: one of their own, so no project of the user's is opened or measured. */
export const AUTOMATION_PROJECT_NAME = "Feature Test Automation";
/** Set while a run has turned Debug Mode on: a run the app stopped during turns it off again at the next launch. */
const RESTORE_DEBUG_KEY = "haptic:feature-test-check:automation-restore-debug";
/** Set while a run has changed Drop Editor World During Simulation and Play: the app's own value, put back likewise. */
const RESTORE_EDITOR_WORLD_KEY = "haptic:feature-test-check:automation-restore-editor-world";
/** How often a live run renews its status; the contract promises 10 s at most. */
const HEARTBEAT_MS = 5_000;
/** How often a run waiting for the device to cool reads its thermal state. */
const THERMAL_POLL_MS = 5_000;
/** Longest the opened project may take to mount the check dialog. */
const CLAIM_MS = 120_000;
const MAX_STAGE = 160;

export type AutomationState = "starting" | "waiting-thermal" | "running" | "finished" | "failed" | "crashed";
const ENDED: readonly AutomationState[] = ["finished", "failed", "crashed"];

/** `runs/<id>/status.json`. */
export interface AutomationStatus {
  id: string;
  state: AutomationState;
  stage: string;
  updatedAt: string;
  startedAt: string;
  thermal: ThermalState | null;
  lowPowerMode: boolean | null;
  error?: string;
}

/** What a run touches outside itself, replaced in tests. */
export interface AutomationHost {
  storage: () => Promise<ProjectStorage | null>;
  deviceState: () => Promise<HostDeviceState | null>;
  webProcess: () => Promise<HostWebProcess | null>;
  holdScreenAwake: () => Promise<() => void>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

const HOST: AutomationHost = {
  storage: createAutomationStorage,
  deviceState: getHostDeviceState,
  webProcess: getHostWebProcess,
  holdScreenAwake,
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

const json = (value: unknown) => JSON.stringify(value, null, 2);

function parseOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** `runs/<id>/report.json`. `thermalAtStart` is as the check began; `fallback` for a run whose check says nothing of it. */
function reportJson(request: unknown, report: FeatureTestCheckReport | null, fallback: ThermalState | null): string {
  const identity = getBuildIdentity();
  return json({
    request,
    build: {
      label: getBuildLabel(), channel: identity?.channel ?? "development",
      packageVersion: identity?.packageVersion ?? null, appleBuildNumber: identity?.appleBuildNumber ?? null, sourceSha: identity?.sourceSha ?? null,
    },
    thermalAtStart: report?.deviceStates ? report.deviceStates.atStart?.thermal ?? null : fallback,
    report,
  });
}

async function readOrNull(storage: ProjectStorage, path: string): Promise<string | null> {
  try {
    return await storage.readText(path);
  } catch (error) {
    if (isStorageNotFound(error)) return null;
    throw error;
  }
}

async function removeIfThere(storage: ProjectStorage, path: string): Promise<void> {
  if (await storage.exists(path)) await storage.remove(path);
}

/** A run that has started and not ended. One at a time: it lives in this page, so a reload ends it. */
export class AutomatedRun {
  readonly request: AutomationRequest;
  /** What the check's report says of the run. */
  readonly info: FeatureTestAutomationInfo;
  private readonly storage: ProjectStorage;
  private readonly host: AutomationHost;
  private readonly startedAt: number;
  private state: AutomationState = "starting";
  private stage = "starting";
  private error: string | undefined;
  private thermalAtStart: ThermalState | null = null;
  /** The last status's `updatedAt`: a reader tells a live run by its changing, never by comparing clocks. */
  private updatedAt = 0;
  private writes: Promise<void> = Promise.resolve();
  private queued = false;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private releaseScreen: (() => void) | null = null;
  /** The project is opening: the dialog that mounts with it may claim the run. */
  private opening = false;
  private claimed = false;
  private ending: Promise<void> | null = null;

  constructor(request: AutomationRequest, storage: ProjectStorage, host: AutomationHost) {
    this.request = request;
    this.info = { id: request.id, project: "reused", hidden: [] };
    this.storage = storage;
    this.host = host;
    this.startedAt = host.now();
  }

  get ended(): boolean { return this.ending !== null; }

  /** Notes when the page leaves the screen and comes back; the page's clock also counts the time it was suspended. */
  private readonly noteVisibility = (): void => {
    const now = this.host.now();
    const open = this.info.hidden.findLast((entry) => entry.ms === null);
    if (document.visibilityState === "hidden") {
      if (!open) this.info.hidden.push({ atMs: now - this.startedAt, ms: null });
    } else if (open) open.ms = now - this.startedAt - open.atMs;
  };

  /** The screen held on, before anything slow, then the first status and the heartbeat that renews it until the run ends. */
  async begin(): Promise<void> {
    document.addEventListener("visibilitychange", this.noteVisibility);
    this.noteVisibility();
    void this.host.holdScreenAwake().then((release) => {
      if (this.ended) release();
      else this.releaseScreen = release;
    });
    this.thermalAtStart = (await this.host.deviceState().catch(() => null))?.thermal ?? null;
    await this.writeStatus();
    this.heartbeat = setInterval(() => { void this.writeStatus(); }, HEARTBEAT_MS);
  }

  /** Where the run is now, in a few plain words. */
  progress(stage: string, state: AutomationState = this.state): void {
    if (this.ended) return;
    this.stage = stage;
    this.state = state;
    void this.writeStatus();
  }

  /** Waits, as the request asks, for the device to cool; at once where it is cool or its host tells no thermal state. */
  async waitForThermal(onStage: (stage: string) => void): Promise<void> {
    const wait = this.request.waitForThermal;
    if (!wait) return;
    const started = this.host.now();
    const read = async () => (await this.host.deviceState())?.thermal ?? null;
    const startedAt = await read();
    let current = startedAt;
    const cool = () => current !== null && THERMAL_STATES.indexOf(current) <= THERMAL_STATES.indexOf(wait.state);
    while (!this.ended && current !== null && !cool() && this.host.now() - started < wait.maxMinutes * 60_000) {
      const stage = `waiting for thermal state ${wait.state}, now ${current}`;
      this.progress(stage, "waiting-thermal");
      onStage(stage);
      await this.host.sleep(THERMAL_POLL_MS);
      current = await read() ?? current;
    }
    this.info.thermalWait = {
      target: wait.state, waitedMs: this.host.now() - started, startedAt, endedAt: current,
      outcome: startedAt === null ? "unreported" : cool() ? "reached" : "timed-out",
    };
  }

  /**
   * Turns Debug Mode on for the run (the check is part of it), sets Drop Editor World During Simulation and Play where
   * the request asks for it, and lets the dialog of the opening project claim the run.
   */
  async openingProject(project: FeatureTestAutomationInfo["project"]): Promise<void> {
    this.info.project = project;
    this.progress(project === "created" ? "creating the Feature Test project" : "opening the Feature Test project", "starting");
    await updateAppSettings((settings) => {
      if (!settings.debugMode) localStorage.setItem(RESTORE_DEBUG_KEY, "1");
      settings.debugMode = true;
      const drop = this.request.options?.dropEditorWorldDuringPlay;
      if (drop !== undefined && settings.dropEditorWorldDuringPlay !== drop) {
        localStorage.setItem(RESTORE_EDITOR_WORLD_KEY, String(settings.dropEditorWorldDuringPlay));
        settings.dropEditorWorldDuringPlay = drop;
      }
      this.info.dropEditorWorldDuringPlay = settings.dropEditorWorldDuringPlay;
    });
    this.opening = true;
  }

  /** Once the project is open: fails the run when no check dialog claims it. */
  expectClaim(): void {
    void this.host.sleep(CLAIM_MS).then(() => {
      if (!this.claimed) return this.fail("the project opened, but its check did not start (it is not a Feature Test project)");
    });
  }

  /** The dialog takes the run, once. */
  claim(): boolean {
    if (!this.opening || this.claimed || this.ended) return false;
    this.claimed = true;
    this.progress("starting the check", "running");
    return true;
  }

  /** Keeps a picture of the check in the run's folder; the file's path there. */
  async savePicture(name: string, picture: Blob): Promise<string> {
    const file = `pictures/${name.replace(/[^A-Za-z0-9_-]/g, "-")}.jpg`;
    await this.storage.mkdir(`${RUNS}/${this.request.id}/pictures`, true);
    await this.storage.writeBinary(`${RUNS}/${this.request.id}/${file}`, new Uint8Array(await picture.arrayBuffer()));
    return file;
  }

  /** Ends the run with its check's report, written before the status says so. */
  finish(result: {
    text: string; report: FeatureTestCheckReport; error: string | null;
  }): Promise<void> {
    const { report, text } = result;
    const ended = report.scenes.map((scene) => scene.play.soak?.ended).find(Boolean);
    const error = result.error ?? (report.cancelled ? "the check was cancelled" : ended ? `the soak ended early: ${ended}` : null);
    return this.end(error, { text, report });
  }

  /** Ends the run without a report of its own. */
  fail(error: string): Promise<void> {
    return this.end(error, null);
  }

  private end(error: string | null, result: { text: string; report: FeatureTestCheckReport } | null): Promise<void> {
    this.ending ??= (async () => {
      if (this.heartbeat !== null) clearInterval(this.heartbeat);
      document.removeEventListener("visibilitychange", this.noteVisibility);
      if (active === this) active = null;
      this.releaseScreen?.();
      this.releaseScreen = null;
      const folder = `${RUNS}/${this.request.id}`;
      try {
        await this.storage.writeText(`${folder}/report.txt`, result?.text ?? `Haptic Feature Test Check did not run: ${error}.`);
        await this.storage.writeText(`${folder}/report.json`, reportJson(this.request, result?.report ?? null, this.thermalAtStart));
      } catch (cause) {
        error = `its report could not be written: ${cause instanceof Error ? cause.message : String(cause)}${error ? ` (${error})` : ""}`;
      }
      this.state = error ? "failed" : "finished";
      this.stage = error ? "failed" : "finished";
      this.error = error ?? undefined;
      await restoreSettings();
      await this.writeStatus();
    })();
    return this.ending;
  }

  /** Writes the status as it is once earlier writes are done; calls while one waits share it. */
  private writeStatus(): Promise<void> {
    if (this.queued) return this.writes;
    this.queued = true;
    this.writes = this.writes.then(async () => {
      const device = await this.host.deviceState().catch(() => null);
      this.queued = false;
      this.updatedAt = Math.max(this.host.now(), this.updatedAt + 1);
      const status: AutomationStatus = {
        id: this.request.id, state: this.state, stage: clipText(this.stage, MAX_STAGE),
        updatedAt: new Date(this.updatedAt).toISOString(), startedAt: new Date(this.startedAt).toISOString(),
        thermal: device?.thermal ?? null, lowPowerMode: device?.lowPowerMode ?? null,
        ...(this.error ? { error: this.error } : {}),
      };
      await this.storage.writeText(`${RUNS}/${this.request.id}/status.json`, json(status));
    }).catch((error: unknown) => console.warn("[editor] could not write an automated check's status", error));
    return this.writes;
  }
}

let active: AutomatedRun | null = null;
/** Requests are taken as the app starts: a Home opened again later in the same page takes none. */
let looked = false;

/** Turns Debug Mode off again where a run turned it on, and puts the editor world's setting back where one changed it. */
async function restoreSettings(): Promise<void> {
  const debug = localStorage.getItem(RESTORE_DEBUG_KEY), editorWorld = localStorage.getItem(RESTORE_EDITOR_WORLD_KEY);
  if (debug === null && editorWorld === null) return;
  await updateAppSettings((settings) => {
    if (debug !== null) settings.debugMode = false;
    if (editorWorld !== null) settings.dropEditorWorldDuringPlay = editorWorld === "true";
  }).then(
    () => { localStorage.removeItem(RESTORE_DEBUG_KEY); localStorage.removeItem(RESTORE_EDITOR_WORLD_KEY); },
    () => { /* Told to the user by the settings; tried again at the next launch. */ },
  );
}

/**
 * What stopped a run whose page is gone, from what the app process knows: it outlives the web view's process and forgets
 * everything with its own end. Null where the host cannot tell.
 */
function stoppedBy(web: HostWebProcess | null, startedAt: string | undefined): string | null {
  const started = Date.parse(startedAt ?? "");
  if (!web || Number.isNaN(started)) return null;
  const at = (ms: number) => new Date(ms).toISOString();
  if (web.launchedAt > started) return `the whole app was stopped, not only its page (the app process started again at ${at(web.launchedAt)})`;
  if (web.terminatedAt !== null && web.terminatedAt >= started) {
    return `the system terminated the web content process at ${at(web.terminatedAt)}${web.active === null ? "" : web.active ? ", with the app in front" : ", with the app not in front"}; the app itself went on`;
  }
  return "the page was reloaded; the system terminated neither the app nor its web content process";
}

/** Marks every run the app stopped during as crashed, with what its check had kept (`loadSavedCheckRecord`) as its report. */
async function settleCrashedRuns(storage: ProjectStorage, host: AutomationHost): Promise<void> {
  if (!await storage.exists(RUNS)) return;
  const web = await host.webProcess().catch(() => null);
  for (const entry of await storage.readdir(RUNS)) {
    if (!entry.isDir || entry.name === INVALID_RUN) continue;
    const folder = `${RUNS}/${entry.name}`;
    let status: Partial<AutomationStatus> | null = null;
    try {
      status = JSON.parse(await readOrNull(storage, `${folder}/status.json`) ?? "null") as Partial<AutomationStatus> | null;
    } catch {
      // Unreadable: no run ends with such a status.
    }
    if (status?.state && ENDED.includes(status.state)) continue;
    const stage = status?.stage ?? "starting";
    const cause = stoppedBy(web, status?.startedAt);
    const saved = loadSavedCheckRecord();
    // The record is of the last check this device ran, which may be another.
    const own = saved && (saved.report ? saved.report.automation?.id === entry.name : saved.stored.includes(`"id": "${entry.name}"`));
    // The report's formatter loads only here, and the request's reader only for a request: most launches need neither.
    const kept = own ? (await import("./feature-test-check-saved")).savedCheck(cause ?? undefined) : null;
    const text = kept?.text
      ?? `Haptic Feature Test Check did not finish: the app stopped while ${stage}, before its check kept anything${cause ? `: ${cause}` : ""}.`;
    await storage.writeText(`${folder}/report.txt`, text);
    // Another build's report would be told as this build's.
    if (kept?.report && saved?.kind === "this build") {
      const request = await readOrNull(storage, `${folder}/${REQUEST}`);
      await storage.writeText(`${folder}/report.json`, reportJson(request === null ? null : parseOrNull(request), kept.report, null));
    }
    const now = new Date(host.now()).toISOString();
    await storage.writeText(`${folder}/status.json`, json({
      id: entry.name, state: "crashed", stage, updatedAt: now, startedAt: status?.startedAt ?? now,
      thermal: status?.thermal ?? null, lowPowerMode: status?.lowPowerMode ?? null,
      error: `the app stopped while ${stage}${status?.updatedAt ? `, last alive ${status.updatedAt}` : ""}${cause ? `: ${cause}` : ""}`,
    } satisfies AutomationStatus));
  }
}

/**
 * Once per launch, where the host and build allow it (`featureTestAutomationAllowed`, which the caller asks first):
 * settles runs an earlier launch died in, then takes a waiting request, moving it into its run's folder before
 * anything else so that no crash runs it twice. The run it began, or null. `takeRequest` false leaves the request.
 */
export async function takeAutomatedRun(takeRequest = true, host: AutomationHost = HOST): Promise<AutomatedRun | null> {
  if (looked) return null;
  looked = true;
  const storage = await host.storage();
  if (!storage) return null;
  await settleCrashedRuns(storage, host);
  await restoreSettings();
  const text = takeRequest ? await readOrNull(storage, REQUEST) : null;
  if (text === null) return null;
  // A computer cannot delete a file here, so it withdraws a request nobody took by leaving an empty one.
  if (/^\s*\{\s*\}\s*$/.test(text)) {
    await storage.remove(REQUEST);
    return null;
  }
  const parsed = (await import("./feature-test-automation-request")).parseAutomationRequest(text);
  if ("error" in parsed) {
    const now = new Date(host.now()).toISOString();
    const device = await host.deviceState();
    await storage.mkdir(`${RUNS}/${INVALID_RUN}`, true);
    await storage.writeText(`${RUNS}/${INVALID_RUN}/status.json`, json({
      id: INVALID_RUN, state: "failed", stage: "reading the request", updatedAt: now, startedAt: now,
      thermal: device?.thermal ?? null, lowPowerMode: device?.lowPowerMode ?? null, error: parsed.error,
    } satisfies AutomationStatus));
    await storage.remove(REQUEST);
    return null;
  }
  const { request } = parsed;
  const folder = `${RUNS}/${request.id}`;
  await storage.mkdir(folder, true);
  await storage.writeText(`${folder}/${REQUEST}`, text);
  await storage.remove(REQUEST);
  // An id used before: its old answers must not pass for this run's.
  for (const file of ["status.json", "report.txt", "report.json"]) await removeIfThere(storage, `${folder}/${file}`);
  const run = new AutomatedRun(request, storage, host);
  active = run;
  await run.begin();
  return run;
}

/** The run the check dialog of the project Home just opened must do; null without one, or once it was taken. */
export function claimAutomatedRun(): AutomatedRun | null {
  return active?.claim() ? active : null;
}
