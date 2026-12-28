import type { HassetHeader } from "./hasset";
import { createByteBudget } from "./bounded-concurrency";
import type { TextureEncodeCost, TextureEncodeSettings } from "./texture-compression";
import {
  DEFAULT_TEXTURE_ENCODE_SETTINGS,
  stubEncodeKtx2,
} from "./texture-compression";

/**
 * A background job's permission to write its Texture (the alignment pass).
 * A guarded job writes nothing before its commit: the Texture keeps its saved
 * state and committed encode until then.
 */
export interface EncodeJobGuard {
  /**
   * Asked when the job reaches the front of the queue (false drops it
   * unencoded), and right before each write it causes (false skips that
   * write) with `current`, the header of the file that write would replace,
   * read from disk: an external change (a git revert or pull) may have
   * replaced the file the index still describes.
   */
  canWrite(assetGuid: string, current?: HassetHeader): boolean;
}

export interface EncodeJob {
  assetGuid: string;
  /**
   * Reads the source bytes when the job starts encoding, so a waiting job
   * holds no pixels (a bulk import queues hundreds). Null means the source is
   * gone or no longer the one the job was queued for (`sourceSha256`): the job
   * is dropped (`onDrop`) and writes nothing. A throw fails the job (`onError`).
   */
  loadSource: () => Promise<Uint8Array | null>;
  settings: TextureEncodeSettings;
  mime?: string;
  /** Chunk id to commit under (`textureEncodeChunkId`); else the settings hash. */
  chunkId?: string;
  /** Usage the job encodes for, which an unsaved Details edit may override. */
  usage?: string;
  guard?: EncodeJobGuard;
  /** Work nobody waits for (Textures an earlier session left pending): it starts after every other waiting job. */
  background?: boolean;
  /**
   * What the job's encode may take (`textureEncodeCost`); without it the job counts as nothing against the queue's
   * budgets and has the queue's own timeout.
   */
  cost?: TextureEncodeCost;
  /** sha256 of `source`: the job writes only while the file's `pixels` chunk still has it. */
  sourceSha256?: string;
  /**
   * Set by the queue, which asks nothing of the caller: true once a newer
   * request for the same asset replaced this job (`EncodeQueue.enqueue`). Its
   * result is then never committed and it writes no state.
   */
  superseded?: () => boolean;
}

export interface EncodeJobResult {
  assetGuid: string;
  ktx2: Uint8Array;
  wallMs: number;
  settings: TextureEncodeSettings;
  chunkId?: string;
  usage?: string;
  guard?: EncodeJobGuard;
  sourceSha256?: string;
  superseded?: () => boolean;
}

/**
 * What `EncodeQueue.enqueue` did with a job:
 * - `queued`: the asset had no other job.
 * - `replaced`: the asset had a different request waiting or running, which
 *   this job superseded.
 * - `duplicate`: the asset already has this very request; nothing was queued.
 * - `yielded`: a background (guarded) job gave way to the job the asset
 *   already has; nothing was queued.
 */
export type EncodeEnqueueOutcome = "queued" | "replaced" | "duplicate" | "yielded";

/**
 * Whether a job may make a write to its Texture's file as it is on disk now
 * (`current`): no newer request replaced it, its guard, if any, allows it, and
 * the file's source pixels are still the ones it encoded (`sourceSha256`), so
 * an encode of replaced pixels never lands, whether it is a background or the
 * user's own encode.
 */
export function encodeJobMayWrite(
  job: Pick<EncodeJob, "assetGuid" | "guard" | "sourceSha256" | "superseded">,
  current: HassetHeader,
): boolean {
  if (job.superseded?.()) return false;
  if (job.guard && !job.guard.canWrite(job.assetGuid, current)) return false;
  if (job.sourceSha256 === undefined) return true;
  return current.chunks.find((chunk) => chunk.kind === "pixels")?.sha256 === job.sourceSha256;
}

/**
 * Encode one source. `signal` aborts when the queue gives up on the job (its
 * timeout): an encoder that can stop should, so a hung encode does not hold
 * the next job behind it.
 *
 * The encoder owns `source` and may transfer or empty it. It calls `onDecoded`
 * once it holds neither the source nor its full-size pixels any more, so the
 * queue may start to decode another; one that never does holds its share of
 * `EncodeQueueOptions.decodeBudget` until it settles.
 */
export type EncodeFn = (
  source: Uint8Array,
  settings: TextureEncodeSettings,
  mime?: string,
  signal?: AbortSignal,
  onDecoded?: () => void,
) => Promise<{ ktx2: Uint8Array; wallMs: number }>;

const DEFAULT_ENCODE_JOB_TIMEOUT_MS = 120_000;

export interface EncodeQueueOptions {
  encode?: EncodeFn;
  /** Encodes that may run at once (default 1); `encode` is then called that many times over before one settles. */
  concurrency?: number;
  /**
   * Bytes the running encodes may hold together (`EncodeJob.cost.encodeBytes`), so many small textures run as wide as
   * `concurrency` and a few large ones do not. A job over it on its own still runs, alone. Default: no limit.
   */
  memoryBudget?: number;
  /**
   * Bytes the sources being read and decoded may hold together (`EncodeJob.cost.decodeBytes`): a decode is short beside
   * its encode, but holds as much. Default: no limit.
   */
  decodeBudget?: number;
  /** Recycle the worker/encoder after this many completed jobs (iOS wasm heap). */
  recycleAfter?: number;
  /**
   * Fail the in-flight job after this long, so a hung worker cannot deadlock the queue; 0 never does. Default: what
   * the job's `cost` says, else two minutes.
   */
  jobTimeoutMs?: number;
  onState?: (
    assetGuid: string,
    state: "encoding" | "compressed" | "encode_failed",
    job: EncodeJob,
  ) => void;
  onComplete?: (result: EncodeJobResult, job: EncodeJob) => void | Promise<void>;
  onError?: (assetGuid: string, error: unknown, job: EncodeJob) => void;
  /**
   * A job that writes nothing: a guarded job its guard refused at the front of
   * the queue, a job whose `loadSource` found no source when it started, a job
   * a newer request replaced while it encoded, or the job that was encoding
   * when `clear()` dropped the queue.
   */
  onDrop?: (job: EncodeJob) => void;
  /**
   * A failure that is no failure of the job: its writes were refused because
   * something holds the project's writes for a while (a commit, Simulation).
   * Returns the promise that ends the hold, or null for a real failure. A
   * held job goes back to the front of the queue with no state reported, and
   * the queue starts nothing until that promise resolves, so it never retries
   * in a loop; it counts as waiting (`whenIdle`), and `clear()` drops it.
   */
  holdOn?: (error: unknown, job: EncodeJob) => Promise<void> | null;
}

type DerivedJob = { run: () => Promise<void>; cancel: (reason: unknown) => void };

/** Whether `next` asks for the very encode `existing` already has, as a user's request. */
function sameEncodeRequest(existing: EncodeJob, next: EncodeJob): boolean {
  if (existing.guard || next.guard) return false;
  const a = existing.settings;
  const b = next.settings;
  return (
    existing.chunkId === next.chunkId &&
    existing.usage === next.usage &&
    existing.mime === next.mime &&
    (existing.sourceSha256 !== undefined
      ? existing.sourceSha256 === next.sourceSha256
      : existing.loadSource === next.loadSource) &&
    a.format === b.format &&
    a.quality === b.quality &&
    a.maxDimension === b.maxDimension &&
    a.generateMipmaps === b.generateMipmaps &&
    a.colorMipmaps === b.colorMipmaps &&
    a.blockAlign === b.blockAlign
  );
}

/**
 * Main-thread encode scheduler: up to `concurrency` jobs at a time within a
 * memory budget, started in the order they were queued (`background` ones last), pauseable for Preview / background, recycles
 * after N jobs (engineplan §3.5). Results are committed as they finish.
 */
export class EncodeQueue {
  private readonly queue: Array<EncodeJob | DerivedJob> = [];
  private readonly encode: EncodeFn;
  private readonly concurrency: number;
  private readonly memoryBudget: number;
  private readonly decodes: ReturnType<typeof createByteBudget>;
  private readonly recycleAfter: number;
  private readonly jobTimeoutMs: number | undefined;
  private readonly onState?: EncodeQueueOptions["onState"];
  private readonly onComplete?: EncodeQueueOptions["onComplete"];
  private readonly onError?: EncodeQueueOptions["onError"];
  private readonly onDrop?: EncodeQueueOptions["onDrop"];
  private readonly holdOn?: EncodeQueueOptions["holdOn"];
  /** The end of a hold a held job waits for (`holdOn`); nothing starts until it resolves. */
  private hold: Promise<void> | null = null;
  private paused = false;
  /** Jobs started and not yet done with their callbacks. */
  private running = 0;
  /** The bytes those jobs hold (`EncodeJob.cost.encodeBytes`). */
  private held = 0;
  /** A derived job runs: one at a time, so it never competes with another for memory. */
  private derivedRunning = false;
  /** The jobs being encoded, each until its result or error is reported or `clear()` drops it. */
  private readonly encoding = new Set<EncodeJob>();
  /** The jobs whose result or error is being reported, each until its callbacks return. */
  private readonly settling = new Set<EncodeJob>();
  /** Jobs a newer request for their asset replaced; a waiting one is removed at once. */
  private readonly supersededJobs = new WeakSet<EncodeJob>();
  private completedSinceRecycle = 0;
  private recycled = 0;
  /** Advanced by `clear()`: an encode started before it reports `onDrop`. */
  private generation = 0;
  /** `whenIdle` callers, told once no job waits or runs. */
  private readonly idleWaiters = new Set<() => void>();

  constructor(options: EncodeQueueOptions = {}) {
    this.encode = options.encode ?? stubEncodeKtx2;
    this.concurrency = Math.max(1, Math.floor(options.concurrency ?? 1));
    this.memoryBudget = options.memoryBudget ?? Infinity;
    this.decodes = createByteBudget(options.decodeBudget ?? Infinity);
    this.recycleAfter = options.recycleAfter ?? 5;
    this.jobTimeoutMs = options.jobTimeoutMs;
    this.onState = options.onState;
    this.onComplete = options.onComplete;
    this.onError = options.onError;
    this.onDrop = options.onDrop;
    this.holdOn = options.holdOn;
  }

  get depth(): number {
    return this.queue.length + this.running;
  }

  get recycleCount(): number {
    return this.recycled;
  }

  /**
   * Resolves once no job waits or runs: at once when none does, else after
   * the last one's callbacks return (`onComplete` awaited, so its commit has
   * landed). Jobs queued meanwhile are waited for too, and a paused queue
   * with work waiting is not idle. `signal` rejects the wait with its reason.
   */
  whenIdle(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (this.depth === 0) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        this.idleWaiters.delete(done);
        reject(signal!.reason);
      };
      const done = () => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      };
      this.idleWaiters.add(done);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  private notifyIdle(): void {
    if (this.depth > 0) return;
    const waiters = [...this.idleWaiters];
    this.idleWaiters.clear();
    for (const waiter of waiters) waiter();
  }

  /**
   * A job for this asset waits or is encoding. Its completion callbacks run
   * after this turns false, so they may queue the asset again. An encode
   * `clear()` dropped no longer counts, so a reopened project may queue its
   * asset again.
   */
  has(assetGuid: string): boolean {
    for (const job of this.encoding) if (job.assetGuid === assetGuid) return true;
    return this.queue.some((job) => "assetGuid" in job && job.assetGuid === assetGuid);
  }

  /**
   * One job per asset at most: a request the asset already has (`duplicate`)
   * is not queued twice, a changed user's request supersedes the asset's older
   * job (`replaced`: a waiting one is removed, a running one finishes but its
   * result is dropped and it writes no state), and a background (guarded) job
   * gives way to any job the asset has (`yielded`). A job whose result is being
   * reported answers a user's request, but not a background one: its completion
   * callback may queue the asset again.
   */
  enqueue(job: EncodeJob): EncodeEnqueueOutcome {
    const next: EncodeJob = {
      ...job,
      settings: { ...DEFAULT_TEXTURE_ENCODE_SETTINGS, ...job.settings },
    };
    next.superseded = () => this.supersededJobs.has(next);
    const existing = this.liveJobFor(next.assetGuid, !next.guard);
    let outcome: EncodeEnqueueOutcome = "queued";
    if (existing) {
      if (next.guard) return "yielded";
      if (sameEncodeRequest(existing, next)) {
        const waiting = this.queue.indexOf(existing);
        if (existing.background && !next.background && waiting >= 0) {
          // Asked for now: it waits with the others no longer.
          this.queue.splice(waiting, 1);
          existing.background = false;
          this.addWaiting(existing);
        }
        return "duplicate";
      }
      this.supersede(existing);
      outcome = "replaced";
    }
    this.addWaiting(next);
    this.pump();
    return outcome;
  }

  /** Puts a job last, but before the `background` ones unless it is one. */
  private addWaiting(job: EncodeJob | DerivedJob): void {
    const isBackground = (waiting: EncodeJob | DerivedJob) => "assetGuid" in waiting && waiting.background === true;
    const first = isBackground(job) ? -1 : this.queue.findIndex(isBackground);
    if (first < 0) this.queue.push(job);
    else this.queue.splice(first, 0, job);
  }

  /** The job an asset's request would meet: waiting, encoding, or (if asked) reporting. */
  private liveJobFor(assetGuid: string, includeSettling: boolean): EncodeJob | undefined {
    const live = (jobs: ReadonlySet<EncodeJob>) =>
      [...jobs].find((job) => job.assetGuid === assetGuid && !this.supersededJobs.has(job));
    for (const waiting of this.queue) {
      if ("assetGuid" in waiting && waiting.assetGuid === assetGuid) return waiting;
    }
    return live(this.encoding) ?? (includeSettling ? live(this.settling) : undefined);
  }

  private supersede(job: EncodeJob): void {
    this.supersededJobs.add(job);
    const index = this.queue.indexOf(job);
    if (index >= 0) this.queue.splice(index, 1);
  }

  /** Derived textures share the encodes' admission and Preview pause policy, one derived job at a time. */
  enqueueDerived<T>(run: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const controller = new AbortController();
      let started = false;
      const cancel = () => {
        controller.abort(signal?.reason ?? new Error("Asset processing cancelled."));
        if (!started) {
          const index = this.queue.indexOf(job);
          if (index >= 0) this.queue.splice(index, 1);
          signal?.removeEventListener("abort", cancel);
          reject(controller.signal.reason);
          this.notifyIdle();
        }
      };
      const job: DerivedJob = { cancel: (reason) => {
        controller.abort(reason);
        signal?.removeEventListener("abort", cancel);
        reject(reason);
      }, run: async () => {
        started = true;
        const timeoutMs = this.jobTimeoutMs ?? DEFAULT_ENCODE_JOB_TIMEOUT_MS;
        const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(new Error("Derived texture processing timed out.")), timeoutMs) : undefined;
        try {
          controller.signal.throwIfAborted();
          const value = await run(controller.signal);
          controller.signal.throwIfAborted();
          resolve(value);
        } catch (error) { reject(error); }
        finally { clearTimeout(timer); signal?.removeEventListener("abort", cancel); }
      } };
      if (signal?.aborted) { cancel(); return; }
      signal?.addEventListener("abort", cancel, { once: true });
      this.addWaiting(job);
      this.pump();
    });
  }

  /**
   * Drops the jobs of a closed project: every waiting job (a waiting derived
   * job rejects) and the results of the encodes running now, which report
   * `onDrop` instead of `onComplete` or `onError`. A new project's jobs take
   * the places of those encodes as they settle.
   */
  clear(): void {
    this.generation += 1;
    this.encoding.clear();
    this.settling.clear();
    this.hold = null;
    for (const job of this.queue.splice(0)) {
      if ("run" in job) job.cancel(new Error("Asset processing cancelled."));
    }
    this.notifyIdle();
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    this.pump();
  }

  private encodeWithTimeout(job: EncodeJob, source: Uint8Array, onDecoded: () => void): Promise<{
    ktx2: Uint8Array;
    wallMs: number;
  }> {
    const timeoutMs = this.jobTimeoutMs ?? job.cost?.timeoutMs ?? DEFAULT_ENCODE_JOB_TIMEOUT_MS;
    if (!timeoutMs || timeoutMs <= 0) return this.encode(source, job.settings, job.mime, undefined, onDecoded);
    const controller = new AbortController();
    const encodePromise = this.encode(source, job.settings, job.mime, controller.signal, onDecoded);
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const error = new Error(`texture encode timed out for ${job.assetGuid}`);
        // Stop the hung encoder too, so the next job does not queue behind it.
        controller.abort(error);
        reject(error);
      }, timeoutMs);
      encodePromise.then(
        (value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(error);
        },
      );
    });
  }

  /**
   * The job's source is read only here, once the decodes under way leave room
   * for its own, and belongs to the encoder from then on. Null: the source is
   * gone or changed, or the job was superseded or cleared before it was read
   * or while it loaded.
   */
  private async loadAndEncode(
    job: EncodeJob,
    generation: number,
  ): Promise<{ ktx2: Uint8Array; wallMs: number } | null> {
    const dropped = () => generation !== this.generation || this.supersededJobs.has(job);
    const decoded = await this.decodes(job.cost?.decodeBytes ?? 0);
    try {
      if (dropped()) return null;
      const source = await job.loadSource();
      if (source === null || dropped()) return null;
      this.onState?.(job.assetGuid, "encoding", job);
      return await this.encodeWithTimeout(job, source, decoded);
    } finally {
      decoded();
    }
  }

  /** Starts waiting jobs, in order, while there is room for one more. */
  private pump(): void {
    while (this.running < this.concurrency && !this.paused && !this.hold) {
      const job = this.queue[0];
      if (!job || ("run" in job && this.derivedRunning)) break;
      const bytes = "run" in job ? 0 : job.cost?.encodeBytes ?? 0;
      if (this.held > 0 && this.held + bytes > this.memoryBudget) break;
      this.queue.shift();
      // A guarded job its guard now refuses is dropped before any work or write.
      if ("assetGuid" in job && job.guard && !job.guard.canWrite(job.assetGuid)) {
        this.onDrop?.(job);
        continue;
      }
      this.running += 1;
      this.held += bytes;
      void this.runJob(job).finally(() => {
        this.running -= 1;
        this.held -= bytes;
        this.pump();
      });
    }
    // The job that just ended may have been the last one.
    this.notifyIdle();
  }

  private async runJob(job: EncodeJob | DerivedJob): Promise<void> {
    if ("run" in job) {
      this.derivedRunning = true;
      try { await job.run(); }
      finally { this.derivedRunning = false; }
      return;
    }
    const generation = this.generation;
    this.encoding.add(job);
    try {
      const encoded = await this.loadAndEncode(job, generation);
      this.encoding.delete(job);
      // A job a newer request replaced reports nothing: the request owns the Texture now.
      if (!encoded || generation !== this.generation || this.supersededJobs.has(job)) {
        this.onDrop?.(job);
        return;
      }
      const { ktx2, wallMs } = encoded;
      this.settling.add(job);
      this.onState?.(job.assetGuid, "compressed", job);
      await this.onComplete?.({
        assetGuid: job.assetGuid,
        ktx2,
        wallMs,
        settings: job.settings,
        ...(job.chunkId ? { chunkId: job.chunkId } : {}),
        ...(job.usage ? { usage: job.usage } : {}),
        ...(job.guard ? { guard: job.guard } : {}),
        ...(job.sourceSha256 ? { sourceSha256: job.sourceSha256 } : {}),
        ...(job.superseded ? { superseded: job.superseded } : {}),
      }, job);
      this.completedSinceRecycle += 1;
      if (this.completedSinceRecycle >= this.recycleAfter) {
        this.completedSinceRecycle = 0;
        this.recycled += 1;
      }
    } catch (error) {
      this.encoding.delete(job);
      if (generation !== this.generation || this.supersededJobs.has(job)) {
        this.onDrop?.(job);
        return;
      }
      const hold = this.holdOn?.(error, job);
      if (hold) {
        // First again once the hold ends; a newer request for its asset meanwhile replaces it as usual.
        this.queue.unshift(job);
        this.hold = hold;
        void hold.then(() => {
          if (this.hold !== hold) return;
          this.hold = null;
          this.pump();
        });
        return;
      }
      this.settling.add(job);
      this.onState?.(job.assetGuid, "encode_failed", job);
      this.onError?.(job.assetGuid, error, job);
    } finally {
      this.encoding.delete(job);
      this.settling.delete(job);
    }
  }
}
