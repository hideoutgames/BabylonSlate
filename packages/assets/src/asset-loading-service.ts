import { isStorageNotFound, SourceRevisionChangedError } from "@haptic/core";

/** Project-scoped source/CPU loading. Engine resources remain in ResourceCache. */
export type AssetLoadState = "unloaded" | "loading" | "ready" | "failed";
export type AssetLoadPriority = "gameplay" | "preload" | "background";

export interface AssetCatalogRecord {
  id: string;
  rootId: string;
  revision: string;
  requiredDependencies: readonly string[];
}

export interface AssetMemoryEstimate {
  sourceBytes: number;
  decodedBytes: number;
  temporaryBytes: number;
}

export interface LoadedAsset<T> {
  value: T;
  sourceBytes?: number;
  decodedBytes?: number;
  /** Release decoded maps, object URLs, and other external strong references. */
  dispose?: () => void;
}

export interface AssetRepresentation<T = unknown> {
  /** Include format/settings and, for scene-owned values, the scene identity. */
  key: string;
  estimate: AssetMemoryEstimate;
  /** Load/decode this asset only; the service prepares its required closure. */
  load: (asset: AssetCatalogRecord, signal: AbortSignal) => Promise<LoadedAsset<T>>;
}

export interface AssetLoadingBudgets {
  sourceBytes: number;
  decodedBytes: number;
  temporaryBytes: number;
  concurrency: number;
  retentionMs: number;
  /**
   * Bytes (source plus decoded) that entries released by keeping scopes may hold
   * past `retentionMs`. Kept entries are unowned: a load that needs room evicts
   * them like any other, least recently released first, and so does going over this cap.
   */
  keptBytes: number;
}

export interface AssetLoadingServiceOptions {
  projectId: string;
  /** `refresh: false` may answer from the host's current catalog snapshot without reading storage. */
  resolve: (id: string, signal?: AbortSignal, options?: { refresh?: boolean }) => AssetCatalogRecord | Promise<AssetCatalogRecord>;
  /**
   * The catalog identity the host currently holds, without refreshing storage.
   * When provided, consistency checks after a request's initial resolution use
   * it; the initial resolution still reads storage (unless the caller passes
   * `refresh: false`), so a warm entry is never returned for a changed source.
   */
  current?: (id: string) => Pick<AssetCatalogRecord, "revision" | "rootId"> | undefined;
  representation: (asset: AssetCatalogRecord) => AssetRepresentation;
  budgets?: Partial<AssetLoadingBudgets>;
  now?: () => number;
}

export interface AssetAcquireOptions {
  priority?: AssetLoadPriority;
  signal?: AbortSignal;
  /** Document editors and individual representation reads do not prepare runtime consumers. */
  dependencies?: "required" | "none";
  /**
   * `false` resolves from the host's current catalog snapshot. Only a caller
   * that has just refreshed these catalogs, and checks the catalog again before
   * publishing what it prepared, may skip the refresh.
   */
  refresh?: boolean;
}

export interface AssetLoadScopeOptions {
  /**
   * Entries this scope releases stay cached past `retentionMs` (within
   * `keptBytes`), so a later consumer of the same revisions reads nothing.
   */
  keep?: boolean;
}

export interface AssetPreloadOptions extends AssetAcquireOptions {
  onProgress?: (progress: { completed: number; total: number }) => void;
}

export type AssetLoadErrorCode = "missing" | "load" | "budget" | "stale" | "cancelled";

export class AssetLoadError extends Error {
  readonly code: AssetLoadErrorCode;
  readonly assetId: string;
  readonly consumer: string;
  /** The message without its start, which names the asset and its consumer by id. The loader's own text can still hold ids. */
  readonly reason: string;
  constructor(
    code: AssetLoadErrorCode,
    assetId: string,
    consumer: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(`Asset ${assetId} requested by ${consumer}: ${message}`, options);
    this.code = code;
    this.assetId = assetId;
    this.consumer = consumer;
    this.reason = message;
    this.name = "AssetLoadError";
  }
}

/** Superseded owners and ordinary load failures are not retryable source changes. */
export function isAssetSourceRevisionChanged(error: unknown): boolean {
  let changed = false;
  const seen = new Set<unknown>();
  for (let cause = error; cause instanceof Error && !seen.has(cause); cause = cause.cause) {
    seen.add(cause);
    if (cause instanceof AssetLoadError && (cause.code === "cancelled" || cause.code === "budget")) return false;
    if (cause instanceof SourceRevisionChangedError) changed = true;
  }
  return changed;
}

/** Whether a load failed because the file it read is not there. */
export function isAssetSourceMissing(error: unknown): boolean {
  const seen = new Set<unknown>();
  for (let cause = error; cause instanceof Error && !seen.has(cause); cause = cause.cause) {
    seen.add(cause);
    if (isStorageNotFound(cause)) return true;
  }
  return false;
}

export interface AssetLoadingSnapshot {
  sourceBytes: number;
  decodedBytes: number;
  reservedSourceBytes: number;
  reservedDecodedBytes: number;
  temporaryBytes: number;
  active: number;
  queued: number;
  cacheHits: number;
  loads: number;
  entries: Array<{
    assetId: string;
    rootId: string;
    revision: string;
    representation: string;
    state: AssetLoadState;
    owners: string[];
    sourceBytes: number;
    decodedBytes: number;
    /** Released by a keeping scope: exempt from the retention timer. */
    kept: boolean;
    error?: string;
  }>;
}

interface Acquisition {
  owner: string;
  entries: Set<CacheEntry>;
  controller: AbortController;
  keep: boolean;
}

interface CacheEntry {
  key: string;
  asset: AssetCatalogRecord;
  representation: Pick<AssetRepresentation, "key" | "estimate">;
  load?: AssetRepresentation["load"];
  owners: Set<Acquisition>;
  controller: AbortController;
  state: AssetLoadState;
  priority: number;
  order: number;
  lastUsed: number;
  sourceBytes: number;
  decodedBytes: number;
  result?: LoadedAsset<unknown>;
  error?: Error;
  promise?: Promise<LoadedAsset<unknown>>;
  resolve?: (result: LoadedAsset<unknown>) => void;
  reject?: (error: unknown) => void;
  /** Cache keys only: this readiness record must not retain dependency values. */
  preparedDependencies?: string[];
  /** A keeping scope released it: the retention timer leaves it until a load needs room or `keptBytes` overflows. */
  kept?: boolean;
}

/** An unowned, settled entry a keeping scope released, which only pressure or `keptBytes` evicts. */
function isKeptIdle(entry: CacheEntry): boolean {
  return entry.kept === true && entry.state === "ready" && entry.owners.size === 0;
}

interface RootRequestState {
  assetId: string;
  representation?: string;
  order: number;
  state: "loading" | "ready" | "failed";
  lastUsed: number;
}

const PRIORITY: Record<AssetLoadPriority, number> = { gameplay: 0, preload: 1, background: 2 };
const MiB = 1024 * 1024;

/** Configurable initial limits; device-specific defaults require physical-device measurements. */
const DEFAULT_BUDGETS: AssetLoadingBudgets = {
  sourceBytes: 128 * MiB,
  decodedBytes: 128 * MiB,
  temporaryBytes: 64 * MiB,
  concurrency: 4,
  retentionMs: 1_000,
  keptBytes: 96 * MiB,
};

function byteCount(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Invalid asset memory estimate: ${value}`);
  return value;
}

/**
 * One service per project session. Requests own the complete required closure,
 * rather than creating ownership edges between cache entries, so cycles can be
 * loaded and later evicted. Deferred references never enter that closure.
 */
export class AssetLoadingService {
  private readonly options: AssetLoadingServiceOptions;
  private readonly entries = new Map<string, CacheEntry>();
  /** `entries` grouped by asset id; `retain` and `evict` are the only places an entry enters or leaves `entries`. */
  private readonly entriesByAsset = new Map<string, Set<CacheEntry>>();
  private readonly scopes = new Set<AssetLoadScope>();
  private readonly rootRequests = new Map<Acquisition, RootRequestState>();
  /** `rootRequests` grouped by asset id, so a load-state read scans only that asset's live requests. */
  private readonly rootRequestsByAsset = new Map<string, Set<RootRequestState>>();
  /** Latest failed root request per asset id and representation key; an asset leaves when its last failure does. */
  private readonly rootFailures = new Map<string, Map<string | undefined, RootRequestState>>();
  private readonly queue: CacheEntry[] = [];
  private readonly budgets: AssetLoadingBudgets;
  private readonly now: () => number;
  private sourceBytes = 0;
  private decodedBytes = 0;
  private reservedSourceBytes = 0;
  private reservedDecodedBytes = 0;
  private temporaryBytes = 0;
  private active = 0;
  private order = 0;
  private cacheHits = 0;
  private loads = 0;
  private disposed = false;
  private trimTimer?: ReturnType<typeof setTimeout>;
  private readonly failureListeners = new Set<() => void>();

  constructor(options: AssetLoadingServiceOptions) {
    this.options = options;
    this.budgets = { ...DEFAULT_BUDGETS, ...options.budgets };
    for (const value of Object.values(this.budgets)) byteCount(value);
    if (this.budgets.concurrency === 0) throw new Error("Asset loading concurrency must be positive");
    this.now = options.now ?? Date.now;
  }

  /** Calls `listener` each time a trim dropped a failure, whose assets `getLoadState` no longer calls failed. */
  onFailuresForgotten(listener: () => void): () => void {
    this.failureListeners.add(listener);
    return () => { this.failureListeners.delete(listener); };
  }

  createScope(owner: string, options: AssetLoadScopeOptions = {}): AssetLoadScope {
    if (this.disposed) throw new Error("Asset loading session is disposed");
    const scope = new AssetLoadScope(this, owner, options.keep === true);
    this.scopes.add(scope);
    return scope;
  }

  getLoadState(assetId: string, representation?: string): AssetLoadState {
    const matches = (request: RootRequestState) => request.assetId === assetId
      && (!representation || request.representation === representation);
    const requests = [...this.rootRequestsByAsset.get(assetId) ?? []].filter(matches);
    if (requests.some(request => request.state === "loading")) return "loading";
    let latest: CacheEntry | undefined;
    for (const entry of this.entriesByAsset.get(assetId) ?? []) {
      if ((!representation || entry.representation.key === representation)
        && (!latest || entry.order > latest.order)) latest = entry;
    }
    const failure = [...this.rootFailures.get(assetId)?.values() ?? []].filter(matches).sort((a, b) => b.order - a.order)[0];
    const newestReady = Math.max(latest?.order ?? -1, ...requests.map(request => request.order));
    if (failure && failure.order > newestReady) return "failed";
    if (latest?.state === "ready") {
      for (const key of latest.preparedDependencies ?? []) {
        const dependency = this.entries.get(key);
        if (!dependency) return "unloaded";
        if (dependency.state !== "ready") return dependency.state;
      }
    }
    return latest?.state ?? "unloaded";
  }

  private forgetRootRequest(ticket: Acquisition): void {
    const request = this.rootRequests.get(ticket);
    if (!request) return;
    this.rootRequests.delete(ticket);
    const assetRequests = this.rootRequestsByAsset.get(request.assetId);
    assetRequests?.delete(request);
    if (!assetRequests?.size) this.rootRequestsByAsset.delete(request.assetId);
  }

  private deleteRootFailure(assetId: string, representation: string | undefined): void {
    const failures = this.rootFailures.get(assetId);
    if (failures?.delete(representation) && !failures.size) this.rootFailures.delete(assetId);
  }

  snapshot(): AssetLoadingSnapshot {
    return {
      sourceBytes: this.sourceBytes, decodedBytes: this.decodedBytes,
      reservedSourceBytes: this.reservedSourceBytes, reservedDecodedBytes: this.reservedDecodedBytes,
      temporaryBytes: this.temporaryBytes, active: this.active, queued: this.queue.length,
      cacheHits: this.cacheHits, loads: this.loads,
      entries: [...this.entries.values()].map((entry) => ({
        assetId: entry.asset.id, rootId: entry.asset.rootId, revision: entry.asset.revision,
        representation: entry.representation.key, state: entry.state,
        owners: [...new Set([...entry.owners].map((owner) => owner.owner))],
        sourceBytes: entry.sourceBytes, decodedBytes: entry.decodedBytes, kept: entry.kept === true, error: entry.error?.message,
      })),
    };
  }

  /** Eviction never touches an owned entry, including during replacement loads. `force` also drops kept entries. */
  trim(options: { force?: boolean } = {}): void {
    const before = this.now() - this.budgets.retentionMs;
    let forgot = false;
    for (const entry of [...this.entries.values()].sort((a, b) => a.lastUsed - b.lastUsed)) {
      if (entry.owners.size === 0 && entry.state !== "loading" && (options.force || (!isKeptIdle(entry) && entry.lastUsed <= before))) {
        forgot ||= entry.state === "failed";
        this.evict(entry);
      }
    }
    for (const failures of [...this.rootFailures.values()]) {
      for (const failure of [...failures.values()]) {
        if (!options.force && failure.lastUsed > before) continue;
        this.deleteRootFailure(failure.assetId, failure.representation);
        forgot = true;
      }
    }
    if (forgot && !this.disposed) for (const listener of [...this.failureListeners]) listener();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const scope of [...this.scopes]) scope.dispose();
    if (this.trimTimer !== undefined) clearTimeout(this.trimTimer);
    this.trimTimer = undefined;
    this.trim({ force: true });
    this.failureListeners.clear();
  }

  /** @internal Use a scope so successful requests always have a release boundary. */
  async acquire<T>(
    ticket: Acquisition,
    assetId: string,
    representation: AssetRepresentation<T> | undefined,
    options: AssetAcquireOptions,
  ): Promise<T> {
    const signal = ticket.controller.signal;
    const check = () => {
      if (signal.aborted || this.disposed) throw this.error("cancelled", assetId, ticket.owner, "request cancelled");
    };
    check();
    const request: RootRequestState = {
      assetId, representation: representation?.key, order: this.order++, state: "loading", lastUsed: this.now(),
    };
    this.rootRequests.set(ticket, request);
    let assetRequests = this.rootRequestsByAsset.get(assetId);
    if (!assetRequests) this.rootRequestsByAsset.set(assetId, assetRequests = new Set());
    assetRequests.add(request);
    try {
      const records = new Map<string, AssetCatalogRecord>();
      const visited = new Set<string>();
      const visit = async (id: string): Promise<void> => {
        if (visited.has(id)) return;
        visited.add(id);
        check();
        let record: AssetCatalogRecord;
        try { record = await this.options.resolve(id, signal, { refresh: options.refresh }); }
        catch (cause) { throw this.error("missing", id, ticket.owner, errorMessage(cause), cause); }
        check();
        records.set(id, record);
        if (options.dependencies !== "none") {
          for (const dependency of record.requiredDependencies) await visit(dependency);
        }
      };
      await abortable(visit(assetId), signal, () => this.error("cancelled", assetId, ticket.owner, "request cancelled"));
      check();
      const promises: Array<Promise<LoadedAsset<unknown>>> = [];
      let root: CacheEntry | undefined;
      for (const [id, asset] of records) {
        const selected = id === assetId && representation ? representation : this.options.representation(asset);
        const entry = this.retain(ticket, asset, selected, options.priority ?? "gameplay");
        promises.push(entry.promise ?? Promise.resolve(entry.result!));
        if (id === assetId) { root = entry; request.representation = selected.key; }
      }
      this.pump();
      await abortable(Promise.all(promises), signal, () => this.error("cancelled", assetId, ticket.owner, "request cancelled"));
      await abortable(Promise.all([...records.values()].map(async (asset) => {
        const current = this.options.current?.(asset.id) ?? await this.options.resolve(asset.id, signal);
        if (current.revision !== asset.revision || current.rootId !== asset.rootId) {
          throw this.error("stale", asset.id, ticket.owner, "asset changed while dependencies loaded; retry the current revision",
            new SourceRevisionChangedError(`Asset ${asset.id} changed while dependencies loaded`));
        }
      })), signal, () => this.error("cancelled", assetId, ticket.owner, "request cancelled"));
      check();
      request.state = "ready";
      root!.preparedDependencies = [...ticket.entries].filter(entry => entry !== root).map(entry => entry.key);
      this.deleteRootFailure(assetId, request.representation);
      return root!.result!.value as T;
    } catch (error) {
      if (!signal.aborted && !this.disposed) {
        let failures = this.rootFailures.get(assetId);
        if (!failures) this.rootFailures.set(assetId, failures = new Map());
        failures.set(request.representation, { ...request, state: "failed", order: this.order++, lastUsed: this.now() });
      }
      throw error;
    }
  }

  /** @internal `trimKept: false` when the caller releases several tickets and trims once after. */
  release(ticket: Acquisition, trimKept = true): void {
    this.forgetRootRequest(ticket);
    ticket.controller.abort();
    for (const entry of ticket.entries) {
      entry.owners.delete(ticket);
      entry.lastUsed = this.now();
      if (ticket.keep) entry.kept = true;
      if (entry.owners.size === 0 && entry.state === "loading") {
        entry.controller.abort();
        this.fail(entry, this.error("cancelled", entry.asset.id, ticket.owner, "final consumer released"));
        const index = this.queue.indexOf(entry);
        if (index !== -1) this.queue.splice(index, 1);
        this.evict(entry);
      }
    }
    ticket.entries.clear();
    if (ticket.keep && trimKept) this.trimKept();
    this.scheduleTrim();
    this.pump();
  }

  /** @internal Evict the least recently released kept entries until they fit `keptBytes`. */
  trimKept(): void {
    const kept = [...this.entries.values()].filter(isKeptIdle).sort((a, b) => a.lastUsed - b.lastUsed);
    let bytes = kept.reduce((total, entry) => total + entry.sourceBytes + entry.decodedBytes, 0);
    for (const entry of kept) {
      if (bytes <= this.budgets.keptBytes) break;
      bytes -= entry.sourceBytes + entry.decodedBytes;
      this.evict(entry);
    }
  }

  /** @internal */
  releaseScope(scope: AssetLoadScope): void { this.scopes.delete(scope); }

  private scheduleTrim(): void {
    if (this.trimTimer !== undefined || this.disposed) return;
    this.trimTimer = setTimeout(() => {
      this.trimTimer = undefined;
      this.trim();
      if (this.rootFailures.size || [...this.entries.values()].some((entry) => !entry.owners.size && !isKeptIdle(entry))) this.scheduleTrim();
    }, Math.max(1, this.budgets.retentionMs));
    // A cache grace period should not keep command-line consumers alive.
    (this.trimTimer as unknown as { unref?: () => void }).unref?.();
  }

  private retain(ticket: Acquisition, asset: AssetCatalogRecord, representation: AssetRepresentation, priority: AssetLoadPriority): CacheEntry {
    const key = JSON.stringify([this.options.projectId, asset.rootId, asset.id, asset.revision, representation.key]);
    let entry = this.entries.get(key);
    if (entry?.state === "failed") { this.evict(entry); entry = undefined; }
    if (entry) {
      this.cacheHits++;
      entry.priority = Math.min(entry.priority, PRIORITY[priority]);
    } else {
      for (const value of Object.values(representation.estimate)) byteCount(value);
      const memory = representation.estimate;
      if (memory.sourceBytes > this.budgets.sourceBytes || memory.decodedBytes > this.budgets.decodedBytes
        || memory.temporaryBytes > this.budgets.temporaryBytes) {
        throw this.error("budget", asset.id, ticket.owner, "request exceeds the configured budget");
      }
      entry = {
        key, asset, representation: { key: representation.key, estimate: representation.estimate }, load: representation.load,
        state: "loading", owners: new Set(), controller: new AbortController(),
        priority: PRIORITY[priority], order: this.order++, lastUsed: this.now(), sourceBytes: 0, decodedBytes: 0,
      };
      const created = entry;
      created.promise = new Promise((resolve, reject) => { created.resolve = resolve; created.reject = reject; });
      // Retention of later dependencies can throw before Promise.all is installed.
      void created.promise.catch(() => undefined);
      const sameAsset = this.entriesByAsset.get(asset.id);
      // A kept entry of a revision this load replaces can never be asked for again.
      for (const previous of [...sameAsset ?? []]) {
        if (isKeptIdle(previous) && (previous.asset.revision !== asset.revision || previous.asset.rootId !== asset.rootId)) this.evict(previous);
      }
      this.entries.set(key, created);
      if (sameAsset) sameAsset.add(created);
      else this.entriesByAsset.set(asset.id, new Set([created]));
      this.queue.push(created);
    }
    entry.owners.add(ticket);
    ticket.entries.add(entry);
    return entry;
  }

  private pump(): void {
    if (this.disposed) return;
    this.queue.sort((a, b) => a.priority - b.priority || a.order - b.order);
    // Reused while heads keep failing to fit; an eviction or a load start can run
    // consumer code and changes what a fresh sort would see, so either drops it.
    let candidates: CacheEntry[] | undefined;
    while (this.active < this.budgets.concurrency && this.queue.length) {
      const entry = this.queue[0];
      const memory = entry.representation.estimate;
      if (!this.fits(memory)) {
        candidates ??= [...this.entries.values()].sort((a, b) => a.lastUsed - b.lastUsed);
        let evicted = false;
        for (const candidate of candidates) {
          if (candidate.owners.size === 0 && candidate.state !== "loading") { this.evict(candidate); evicted = true; }
          if (this.fits(memory)) break;
        }
        if (evicted) candidates = undefined;
      }
      if (!this.fits(memory)) {
        if (this.active > 0) break;
        this.queue.shift();
        this.fail(entry, this.budgetError(entry, "active consumers retain the available budget; release ownership or raise the configured limit"));
        continue;
      }
      this.queue.shift();
      this.active++;
      this.loads++;
      this.reservedSourceBytes += memory.sourceBytes;
      this.reservedDecodedBytes += memory.decodedBytes;
      this.temporaryBytes += memory.temporaryBytes;
      void this.run(entry);
      candidates = undefined;
    }
  }

  private fits(memory: AssetMemoryEstimate): boolean {
    return this.sourceBytes + this.reservedSourceBytes + memory.sourceBytes <= this.budgets.sourceBytes
      && this.decodedBytes + this.reservedDecodedBytes + memory.decodedBytes <= this.budgets.decodedBytes
      && this.temporaryBytes + memory.temporaryBytes <= this.budgets.temporaryBytes;
  }

  private async run(entry: CacheEntry): Promise<void> {
    const memory = entry.representation.estimate;
    let result: LoadedAsset<unknown> | undefined;
    try {
      // A decoder may close over its source buffer. Keep that callback only for
      // the operation, so a CPU cache entry cannot retain evicted source bytes.
      const load = entry.load!;
      entry.load = undefined;
      result = await load(entry.asset, entry.controller.signal);
      const cancelled = () => this.error("cancelled", entry.asset.id, this.owner(entry), "request cancelled before publication");
      if (entry.controller.signal.aborted || this.disposed) throw cancelled();
      // Metadata validation owns no decoded resource. Stop waiting for a slow
      // provider as soon as the final consumer leaves, and dispose the result.
      const current = this.options.current?.(entry.asset.id)
        ?? await abortable(Promise.resolve(this.options.resolve(entry.asset.id, entry.controller.signal)), entry.controller.signal, cancelled);
      if (entry.controller.signal.aborted || this.disposed || this.entries.get(entry.key) !== entry) {
        throw cancelled();
      }
      if (current.revision !== entry.asset.revision || current.rootId !== entry.asset.rootId) {
        throw this.error("stale", entry.asset.id, this.owner(entry), "asset changed during loading; retry the current revision",
          new SourceRevisionChangedError(`Asset ${entry.asset.id} changed during loading`));
      }
      const sourceBytes = byteCount(result.sourceBytes ?? memory.sourceBytes);
      const decodedBytes = byteCount(result.decodedBytes ?? memory.decodedBytes);
      if (this.sourceBytes + this.reservedSourceBytes - memory.sourceBytes + sourceBytes > this.budgets.sourceBytes
        || this.decodedBytes + this.reservedDecodedBytes - memory.decodedBytes + decodedBytes > this.budgets.decodedBytes) {
        throw this.budgetError(entry, "decoded result exceeds its reserved budget");
      }
      entry.sourceBytes = sourceBytes;
      entry.decodedBytes = decodedBytes;
      this.sourceBytes += sourceBytes;
      this.decodedBytes += decodedBytes;
      entry.result = result;
      entry.state = "ready";
      entry.lastUsed = this.now();
      entry.resolve!(result);
      this.clearPromise(entry);
      result = undefined;
    } catch (cause) {
      this.fail(entry, cause instanceof AssetLoadError ? cause
        : this.error("load", entry.asset.id, this.owner(entry), errorMessage(cause), cause));
    } finally {
      try { result?.dispose?.(); }
      catch (cause) { entry.error = this.error("load", entry.asset.id, this.owner(entry), `cleanup failed: ${errorMessage(cause)}`, cause); }
      finally {
        this.active--;
        this.reservedSourceBytes -= memory.sourceBytes;
        this.reservedDecodedBytes -= memory.decodedBytes;
        this.temporaryBytes -= memory.temporaryBytes;
        this.pump();
      }
    }
  }

  private fail(entry: CacheEntry, error: Error): void {
    if (entry.state !== "loading") return;
    entry.state = "failed";
    entry.error = error;
    entry.reject?.(error);
    this.clearPromise(entry);
  }

  private clearPromise(entry: CacheEntry): void {
    entry.promise = undefined;
    entry.resolve = undefined;
    entry.reject = undefined;
  }

  private evict(entry: CacheEntry): void {
    if (this.entries.get(entry.key) === entry) {
      this.entries.delete(entry.key);
      const sameAsset = this.entriesByAsset.get(entry.asset.id);
      sameAsset?.delete(entry);
      if (sameAsset?.size === 0) this.entriesByAsset.delete(entry.asset.id);
    }
    this.sourceBytes -= entry.sourceBytes;
    this.decodedBytes -= entry.decodedBytes;
    entry.sourceBytes = 0;
    entry.decodedBytes = 0;
    const result = entry.result;
    entry.result = undefined;
    entry.load = undefined;
    this.clearPromise(entry);
    try { result?.dispose?.(); }
    catch (cause) { entry.error = this.error("load", entry.asset.id, this.owner(entry), `cleanup failed: ${errorMessage(cause)}`, cause); }
  }

  private owner(entry: CacheEntry): string { return entry.owners.values().next().value?.owner ?? "released consumer"; }
  private budgetError(entry: CacheEntry, message: string): AssetLoadError {
    return this.error("budget", entry.asset.id, this.owner(entry), message);
  }
  private error(code: AssetLoadErrorCode, assetId: string, owner: string, message: string, cause?: unknown): AssetLoadError {
    return new AssetLoadError(code, assetId, owner, message, cause === undefined ? undefined : { cause });
  }
}

/** Ownership is normally hidden inside a scene, editor, preview, or preload. */
export class AssetLoadScope {
  private readonly service: AssetLoadingService;
  readonly owner: string;
  private readonly keep: boolean;
  private readonly acquisitions = new Set<Acquisition>();
  private readonly preloads = new Set<AssetLoadScope>();
  private readonly replacements = new Map<string, { assetId: string; key: string; pending: boolean; ticket?: Acquisition }>();
  private disposed = false;

  constructor(service: AssetLoadingService, owner: string, keep = false) {
    this.service = service;
    this.owner = owner;
    this.keep = keep;
  }

  async acquire<T = unknown>(assetId: string, representation?: AssetRepresentation<T>, options: AssetAcquireOptions = {}): Promise<T> {
    return (await this.acquireTicket(assetId, representation, options)).value;
  }

  /** Preserve the previous resource until a replacement has fully prepared. */
  async acquireLatest<T = unknown>(slot: string, assetId: string, representation?: AssetRepresentation<T>, options: AssetAcquireOptions = {}): Promise<T> {
    const previous = this.replacements.get(slot);
    const current = { assetId, key: representation?.key ?? "default", pending: true, ticket: previous?.ticket };
    this.replacements.set(slot, current);
    let loaded: { value: T; ticket: Acquisition };
    try { loaded = await this.acquireTicket(assetId, representation, options); }
    finally { current.pending = false; }
    const { value, ticket } = loaded;
    const latest = this.replacements.get(slot);
    if (latest !== current) {
      // Several panels can request the same slot together. Their compatible
      // result remains owned by the most recent request, without failing a panel.
      if (latest?.assetId === assetId && latest.key === current.key) {
        if (latest.pending || !latest.ticket) {
          if (latest.ticket) {
            this.service.release(latest.ticket);
            this.acquisitions.delete(latest.ticket);
          }
          latest.ticket = ticket;
          return value;
        }
        const keys = new Set([...latest.ticket.entries].map((entry) => entry.key));
        if ([...ticket.entries].every((entry) => keys.has(entry.key))) {
          this.service.release(ticket);
          this.acquisitions.delete(ticket);
          return value;
        }
      }
      this.service.release(ticket);
      this.acquisitions.delete(ticket);
      throw new AssetLoadError("stale", assetId, this.owner, "a newer request replaced this consumer's resource");
    }
    if (current.ticket) {
      this.service.release(current.ticket);
      this.acquisitions.delete(current.ticket);
    }
    current.ticket = ticket;
    return value;
  }

  private async acquireTicket<T>(assetId: string, representation: AssetRepresentation<T> | undefined, options: AssetAcquireOptions): Promise<{ value: T; ticket: Acquisition }> {
    if (this.disposed) throw new AssetLoadError("cancelled", assetId, this.owner, "scope is disposed");
    const ticket: Acquisition = { owner: this.owner, entries: new Set(), controller: new AbortController(), keep: this.keep };
    this.acquisitions.add(ticket);
    const abort = () => this.service.release(ticket);
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
    try {
      return { value: await this.service.acquire<T>(ticket, assetId, representation, options), ticket };
    } catch (error) {
      this.service.release(ticket);
      this.acquisitions.delete(ticket);
      throw error;
    } finally {
      options.signal?.removeEventListener("abort", abort);
    }
  }

  async preload(assetIds: readonly string[], options: AssetPreloadOptions = {}): Promise<void> {
    if (this.disposed) throw new AssetLoadError("cancelled", assetIds[0] ?? "preload", this.owner, "scope is disposed");
    const ids = [...new Set(assetIds)];
    let completed = 0;
    options.onProgress?.({ completed, total: ids.length });
    const preload = this.service.createScope(`${this.owner} (preload)`, { keep: this.keep });
    this.preloads.add(preload);
    try {
      await Promise.all(ids.map(async (id) => {
        await preload.acquire(id, undefined, { ...options, priority: options.priority ?? "preload" });
        options.onProgress?.({ completed: ++completed, total: ids.length });
      }));
    } catch (error) {
      preload.dispose();
      this.preloads.delete(preload);
      throw error;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const preload of this.preloads) preload.dispose();
    this.preloads.clear();
    this.replacements.clear();
    for (const acquisition of this.acquisitions) this.service.release(acquisition, false);
    this.acquisitions.clear();
    if (this.keep) this.service.trimKept();
    this.service.releaseScope(this);
  }
}

function errorMessage(error: unknown): string { return error instanceof Error ? error.message : String(error); }

function abortable<T>(promise: Promise<T>, signal: AbortSignal, error: () => Error): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(error());
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
