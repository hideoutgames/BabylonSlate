import {
  ASSET_LOAD_PRIORITY_SCHEDULING,
  type AssetLoadHandleState,
  type AssetLoadPriorityName,
  type RuntimeAssetLoadSource,
  type RuntimeAssetLoadState,
  type RuntimeAssetPreloadHostResult,
  type RuntimeAssetPreloadOptions,
  type RuntimeAssetPreloadResult,
} from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { spriteValueAssetGuid } from "@haptic/assets";

let nextSessionId = 0;
type Failure = Pick<RuntimeAssetPreloadResult, "errorMessage" | "assetLabel" | "sources">;
const NO_FAILURE: Failure = { errorMessage: "" };

/**
 * A consumer's load that failed. `sources` are where its cause lies in the project (a node of a script that does
 * not compile, a reference to a missing asset): the session diagnostic reports the first there, not at the script
 * that asked for the load, and each further one as its own row.
 */
export class RuntimeAssetLoadError extends Error {
  override readonly name = "RuntimeAssetLoadError";
  readonly sources: readonly RuntimeAssetLoadSource[];
  constructor(message: string, sources: readonly RuntimeAssetLoadSource[] = []) {
    super(message);
    this.sources = sources;
  }
}

/**
 * `<assets> could not be <outcome>: <cause>`. The host names the assets (`Scene Layer "HUD"`); `fallback` names
 * them where it does not, as the runtime knows them.
 */
export function assetLoadError(result: RuntimeAssetPreloadResult, outcome: string, fallback: string): RuntimeAssetLoadError {
  return new RuntimeAssetLoadError(`${result.assetLabel ?? fallback} could not be ${outcome}: ${result.errorMessage}`, result.sources);
}

/** The asset a requested name loads: a Sprite made from a Texture (Convert to Sprite) names that Texture. */
const requestedAsset = (name: string): string => spriteValueAssetGuid(name.trim());

interface Preload {
  id: string;
  ownerId: string;
  assetGuids: readonly string[];
  /** Monotonic; 1 only once Loaded. */
  progress: number;
  state: Exclude<AssetLoadHandleState, "Released">;
  /** A failure: its cause, the requested assets as the host names them, and where the cause lies. */
  failure: Failure;
  /** A script's load handle stays queryable after it fails until released; a consumer's load does not. */
  handle: boolean;
  /** The host transaction this reference holds, until released or failed. */
  hosted: Hosted | null;
  waiters: Set<(result: RuntimeAssetPreloadResult) => void>;
}

/**
 * One host source request (`assetPreload`), shared by every worker-side reference to the same asset set. The host
 * prepares a set once; later references take a hold on it here and the host hears of the set again only when the
 * last reference is released (`assetPreloadRelease`).
 */
interface Hosted {
  /** The id the host knows it by: the first reference's. */
  id: string;
  /** The sorted, unique asset set: references share a transaction only for exactly the same set. */
  key: string;
  state: "Loading" | "Loaded";
  progress: number;
  refs: Set<Preload>;
  /** Its assets were all ready when it was asked for: another load holds them until this one has settled. */
  relies: boolean;
  /** No reference is left: the Loading requests that rely on what others hold, which its release still waits for. */
  awaits: Set<Hosted> | null;
}

/**
 * Worker-side ownership of host source requests. The main host is
 * authoritative for source/resource state. A request is either a consumer's
 * on-demand load (`acquire`, `prepare`) or a script's load handle (`request`),
 * which scripts wait on, query and release by its id.
 *
 * Every request is a reference with its own id. References to the same asset set share one host transaction: a
 * request for a set the host is still preparing joins it, and one for a set it has prepared completes without asking
 * the host again, on a later task as a host answer would.
 *
 * A set's release waits for the requests that then rely on assets another load holds. A Class spawned because the
 * spawner's load had made it ready asks for a hold of its own; were the spawner's released first, the host would drop
 * the live actor's scripts and assets and send them again.
 */
export class RuntimeAssetPreloads {
  private readonly sessionId = ++nextSessionId;
  private nextId = 0;
  private stopped = false;
  private readonly preloads = new Map<string, Preload>();
  /** Live host transactions by host id and by asset set; a failed one leaves both. */
  private readonly hostedById = new Map<string, Hosted>();
  private readonly hostedByKey = new Map<string, Hosted>();
  private readonly states = new Map<string, RuntimeAssetLoadState>();
  private readonly automatic = new Map<string, Map<string, Promise<void>>>();

  private readonly emit: (message: CommandMessage) => void;
  private readonly defer: (run: () => void) => void;
  /** `defer` runs a reference's completion on an already prepared set; by default on a later task. */
  constructor(emit: (message: CommandMessage) => void, defer: (run: () => void) => void = run => { setTimeout(run, 0); }) {
    this.emit = emit;
    this.defer = defer;
  }

  /** Repeated ordinary operations share transactional preparation for this consumer. */
  prepare(assetGuids: readonly string[], ownerId: string): Promise<void> {
    if (this.stopped) return Promise.reject(new Error("The asset loading session has ended"));
    const guids = [...new Set(assetGuids.map(requestedAsset).filter(Boolean))].sort();
    if (!guids.length) return Promise.resolve();
    const key = JSON.stringify(guids);
    let owned = this.automatic.get(ownerId);
    if (!owned) { owned = new Map(); this.automatic.set(ownerId, owned); }
    const ownerAssets = owned;
    const existing = ownerAssets.get(key);
    if (existing) return existing;
    // Submit the entire set together: the host releases every new dependency if
    // any one fails. Splitting into per-GUID preloads would retain partial success.
    const operation = this.acquire(guids, ownerId).then(result => {
      if (!result.success) throw assetLoadError(result, "loaded", `Asset ${guids.join(", ")}`);
    }).catch(error => {
      if (ownerAssets.get(key) === operation) ownerAssets.delete(key);
      if (!ownerAssets.size && this.automatic.get(ownerId) === ownerAssets) this.automatic.delete(ownerId);
      throw error;
    });
    ownerAssets.set(key, operation);
    return operation;
  }

  /** A consumer's load: settles when the host reports the closure prepared, or when it is released. */
  acquire(assetGuids: readonly string[], ownerId: string, options: RuntimeAssetPreloadOptions = {}, signal?: AbortSignal): Promise<RuntimeAssetPreloadResult> {
    if (this.stopped) return Promise.resolve({ preloadId: "", success: false, progress: 0, errorMessage: "The asset loading session has ended" });
    if (signal?.aborted) return Promise.resolve({ preloadId: "", success: false, progress: 0, errorMessage: "The asset preload was cancelled" });
    const [preloadId, entry] = this.create(assetGuids, ownerId, options, false);
    const promise = new Promise<RuntimeAssetPreloadResult>(resolve => entry.waiters.add(resolve));
    const abort = () => this.release(preloadId);
    signal?.addEventListener("abort", abort, { once: true });
    this.attach(preloadId, entry, options);
    return signal ? promise.finally(() => signal.removeEventListener("abort", abort)) : promise;
  }

  /**
   * A script's load request. Its handle is returned at once and stays queryable
   * until released, even after the load fails. No assets means nothing to load.
   */
  request(assetGuids: readonly string[], ownerId: string, options: RuntimeAssetPreloadOptions = {}): string {
    if (this.stopped) return "";
    const [preloadId, entry] = this.create(assetGuids, ownerId, options, true);
    if (entry.assetGuids.length) this.attach(preloadId, entry, options);
    else this.settle(preloadId, entry, true);
    return preloadId;
  }

  /** A script handle that has already failed, for a request the host cannot attempt. */
  requestFailed(ownerId: string, errorMessage: string, options: RuntimeAssetPreloadOptions = {}): string {
    if (this.stopped) return "";
    const [preloadId, entry] = this.create([], ownerId, options, true);
    this.settle(preloadId, entry, false, { errorMessage });
    return preloadId;
  }

  /** Settles when the handle is Loaded or Failed; a released or unknown handle fails at once. */
  wait(preloadId: string): Promise<RuntimeAssetPreloadResult> {
    const entry = this.preloads.get(preloadId);
    if (!entry?.handle) {
      return Promise.resolve({ preloadId, success: false, progress: 0,
        errorMessage: `Load handle ${preloadId ? `${preloadId} ` : ""}was released or does not exist` });
    }
    if (entry.state === "Loading") return new Promise(resolve => entry.waiters.add(resolve));
    return Promise.resolve({ preloadId, success: entry.state === "Loaded", progress: entry.progress, ...entry.failure });
  }

  handleState(preloadId: string): AssetLoadHandleState {
    const entry = this.preloads.get(preloadId);
    return entry?.handle ? entry.state : "Released";
  }

  handleProgress(preloadId: string): number {
    const entry = this.preloads.get(preloadId);
    return entry?.handle ? entry.progress : 0;
  }

  /** The host's answer for a transaction reaches every reference that holds it. */
  receive(result: RuntimeAssetPreloadHostResult): void {
    const hosted = this.hostedById.get(result.preloadId);
    if (!hosted || this.stopped || hosted.state !== "Loading") return;
    const refs = [...hosted.refs];
    if (result.success) {
      const progress = result.progress === undefined ? 1 : Math.max(0, Math.min(1, result.progress));
      if (Number.isFinite(progress)) hosted.progress = Math.max(hosted.progress, progress);
      for (const entry of refs) entry.progress = Math.max(entry.progress, hosted.progress);
      if (hosted.progress < 1) return;
      hosted.state = "Loaded";
      for (const entry of refs) if (entry.state === "Loading") this.settle(entry.id, entry, true);
      this.releaseAwaiting(hosted);
      return;
    }
    const failure: Failure = {
      errorMessage: result.error ?? "",
      ...(result.assetLabel ? { assetLabel: result.assetLabel } : {}),
      ...(result.sources?.length ? { sources: result.sources } : {}),
    };
    // The host drops a failed request's sources, for every reference; a script's handle keeps its error.
    this.endHosted(hosted);
    for (const entry of refs) {
      entry.hosted = null;
      if (!entry.handle) this.preloads.delete(entry.id);
      this.settle(entry.id, entry, false, failure);
    }
  }

  release(preloadId: string): void {
    const entry = this.preloads.get(preloadId);
    if (!entry) return;
    this.preloads.delete(preloadId);
    if (entry.state === "Loading") this.settle(preloadId, entry, false, { errorMessage: `Asset preload cancelled for ${entry.ownerId}` });
    this.dropHost(entry);
  }

  /** A script releases only its load handles; a consumer's load has no id a script holds. */
  releaseHandle(preloadId: string): void {
    if (this.preloads.get(preloadId)?.handle) this.release(preloadId);
  }

  releaseOwner(ownerId: string): void {
    this.automatic.delete(ownerId);
    for (const [id, entry] of this.preloads) if (entry.ownerId === ownerId) this.release(id);
  }

  /** Releases the owner's load handles that include the asset; consumers' own loads are untouched. */
  unload(assetGuid: string, ownerId: string): void {
    const guid = requestedAsset(assetGuid);
    for (const [id, entry] of [...this.preloads]) {
      if (entry.handle && entry.ownerId === ownerId && entry.assetGuids.includes(guid)) this.release(id);
    }
  }

  /** A prepared spawn hands its temporary ownership to the new actor. */
  transferOwner(preloadId: string, ownerId: string): void {
    const entry = this.preloads.get(preloadId);
    if (entry) entry.ownerId = ownerId;
  }

  setStates(states: readonly { guid: string; state: RuntimeAssetLoadState }[]): void {
    if (this.stopped) return;
    for (const entry of states) this.states.set(entry.guid, entry.state);
  }

  /** Whether one of the owner's loads has not settled, so an asset the runtime lacks may still arrive. */
  loading(ownerId: string): boolean {
    for (const entry of this.preloads.values()) if (entry.ownerId === ownerId && entry.state === "Loading") return true;
    return false;
  }

  getState(guid: string): RuntimeAssetLoadState { return this.states.get(spriteValueAssetGuid(guid)) ?? "unloaded"; }

  dispose(): void {
    if (this.stopped) return;
    this.stopped = true;
    for (const id of [...this.preloads.keys()]) this.release(id);
    for (const hosted of [...this.hostedById.values()]) this.endHosted(hosted);
    this.states.clear();
    this.automatic.clear();
  }

  private create(assetGuids: readonly string[], ownerId: string, options: RuntimeAssetPreloadOptions, handle: boolean): [string, Preload] {
    const guids = [...new Set(assetGuids.filter(guid => typeof guid === "string" && guid.trim()).map(requestedAsset))];
    const preloadId = `asset-preload:${this.sessionId}:${++this.nextId}`;
    const entry: Preload = { id: preloadId, ownerId: options.sessionWide ? "session" : ownerId, assetGuids: guids, progress: 0,
      state: "Loading", failure: NO_FAILURE, handle, hosted: null, waiters: new Set() };
    this.preloads.set(preloadId, entry);
    return [preloadId, entry];
  }

  /**
   * Holds the asset set: a reference on the live transaction for exactly this set, else a new host request. A set the
   * host has prepared completes on a later task, never in the caller's stack, as a host answer does. The first
   * request's priority stands for a joined transaction: the bridge has no message that reschedules one.
   */
  private attach(preloadId: string, entry: Preload, options: RuntimeAssetPreloadOptions): void {
    const key = entry.assetGuids.length ? JSON.stringify([...entry.assetGuids].sort()) : "";
    const shared = key ? this.hostedByKey.get(key) : undefined;
    if (!shared) { this.send(preloadId, entry, key, options); return; }
    shared.refs.add(entry);
    shared.awaits = null;
    entry.hosted = shared;
    entry.progress = shared.progress;
    if (shared.state === "Loaded") {
      this.defer(() => {
        if (this.preloads.get(preloadId) === entry && entry.state === "Loading" && entry.hosted === shared) this.settle(preloadId, entry, true);
      });
    }
  }

  private send(preloadId: string, entry: Preload, key: string, options: RuntimeAssetPreloadOptions): void {
    const hosted: Hosted = { id: preloadId, key, state: "Loading", progress: 0, refs: new Set([entry]),
      relies: entry.assetGuids.length > 0 && entry.assetGuids.every(guid => this.getState(guid) === "ready"), awaits: null };
    entry.hosted = hosted;
    this.hostedById.set(preloadId, hosted);
    if (key) this.hostedByKey.set(key, hosted);
    try {
      this.emit({ type: "assetPreload", preloadId, ownerId: entry.ownerId, assetGuids: [...entry.assetGuids],
        // A script may pass any string; anything but a known priority schedules as Normal.
        priority: ASSET_LOAD_PRIORITY_SCHEDULING[options.priority as AssetLoadPriorityName] ?? ASSET_LOAD_PRIORITY_SCHEDULING.Normal });
    } catch (error) {
      if (!entry.handle) this.preloads.delete(preloadId);
      this.settle(preloadId, entry, false, { errorMessage: String(error) });
      try { this.dropHost(entry); } catch { /* The failed transport cannot retain local ownership. */ }
    }
  }

  private settle(preloadId: string, entry: Preload, success: boolean, failure: Failure = NO_FAILURE): void {
    entry.state = success ? "Loaded" : "Failed";
    entry.failure = failure;
    if (success) entry.progress = 1;
    const result: RuntimeAssetPreloadResult = { preloadId, success, progress: entry.progress, ...failure };
    const waiters = [...entry.waiters];
    entry.waiters.clear();
    for (const resolve of waiters) resolve(result);
  }

  /** Drops the reference's hold; the host releases the set when its last reference goes. */
  private dropHost(entry: Preload): void {
    const hosted = entry.hosted;
    if (!hosted) return;
    entry.hosted = null;
    hosted.refs.delete(entry);
    if (hosted.refs.size) return;
    if (hosted.state === "Loaded" && !this.stopped) {
      const awaits = new Set([...this.hostedById.values()].filter(other => other.relies && other.state === "Loading"));
      if (awaits.size) { hosted.awaits = awaits; return; }
    }
    this.endHosted(hosted);
  }

  /** `settled` holds its assets itself, or never will: the releases that waited for it alone go out. */
  private releaseAwaiting(settled: Hosted): void {
    if (!settled.relies) return;
    for (const hosted of [...this.hostedById.values()]) {
      if (hosted.awaits?.delete(settled) && !hosted.awaits.size) this.endHosted(hosted);
    }
  }

  /** Forgets the transaction and tells the host to release its sources. */
  private endHosted(hosted: Hosted): void {
    this.hostedById.delete(hosted.id);
    if (this.hostedByKey.get(hosted.key) === hosted) this.hostedByKey.delete(hosted.key);
    this.emit({ type: "assetPreloadRelease", preloadId: hosted.id });
    if (hosted.state === "Loading") this.releaseAwaiting(hosted);
  }
}
