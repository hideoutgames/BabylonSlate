import {
  canUseWorkerEncode,
  createWorkerEncodeFn,
  createWorkerEncodePool,
  encodeJobMayWrite,
  EncodeQueue,
  isAssetSourceRevisionChanged,
  stubEncodeKtx2,
  type AreaEmissionProcessor,
  type AreaEmissionProgress,
  type AssetRegistry,
  type EncodeFn,
  type EncodeJob,
  type HassetHeader,
  type ImageSize,
  type PluginDescriptor,
} from "@haptic/assets";
import { processAreaEmissionInWorker } from "@haptic/assets/area-emission-client";
import { decodeStraightAlphaInWorker } from "@haptic/assets/straight-alpha-client";
import { convertHdrEnvironmentOffMainThread } from "@haptic/assets/import-worker-client";
import { isAppleMobileOperatingSystem, isMobilePlatform } from "@haptic/vfs";
import { onEncodeQueuePause } from "./encode-queue-pause";
import { isProjectWritesLocked, type ProjectWriteAdmission } from "./project-write-admission";
import { committedKtx2Sha256 } from "./project-document-meta";
import { isPluginDocumentReadOnly } from "../lib/plugin-ui";
import { editorEncodeWorkerUrl } from "../lib/public-engine-assets";

export type WorkerEncode = EncodeFn & { dispose: () => void; recycleCount: () => number };

export interface TextureEncodingOptions {
  encode?: EncodeFn;
  processAreaEmission?: AreaEmissionProcessor;
  createWorkerEncode?: () => WorkerEncode | null;
}

const MIB = 1024 * 1024;

/**
 * Textures encoded at once, and the memory they may hold together. Each takes a core for seconds (a 2048 px one about
 * 4 s on a fast desktop, or 15 s at Compression Quality 2) and about 150 MB, so a desktop gives them half its cores and leaves the rest to the editor, a
 * computer with little memory runs two of that size (or more small ones), and a phone or tablet one: iOS ends a page
 * that takes that much. Sources are read and decoded within `decodeBudget`, which one 4K image fills.
 */
function textureEncodeLimits(): { concurrency: number; memoryBudget: number; decodeBudget: number } {
  const decodeBudget = 128 * MIB;
  if (isMobilePlatform() || isAppleMobileOperatingSystem()) return { concurrency: 1, memoryBudget: 160 * MIB, decodeBudget };
  const { hardwareConcurrency = 2, deviceMemory = 8 } = navigator as Navigator & { deviceMemory?: number };
  return {
    concurrency: Math.max(1, Math.min(6, Math.floor(hardwareConcurrency / 2))),
    memoryBudget: (deviceMemory < 8 ? 320 : 1152) * MIB,
    decodeBudget,
  };
}

/** After a project opens, before the Textures an earlier session left pending encode: its Scene loads first. */
export const RESUME_PENDING_DELAY_MS = 5_000;

/** What the texture pipeline reads from the project session that owns it. */
export interface TextureEncodingHost {
  readonly writeAdmission: ProjectWriteAdmission;
  /** The mounted registry, whatever its session. */
  registry(): AssetRegistry | null;
  /** The registry an encode callback may write through (`ProjectService.encodeRegistry`). */
  encodeRegistry(): AssetRegistry | null;
  sourceSession(): number;
  /** Registry mounts still scanning. */
  registryMounts(): ReadonlySet<{ session: number; promise: Promise<AssetRegistry> }>;
  plugins(): readonly PluginDescriptor[];
  /** Why the file at a path must not be written now (someone else's lock), or null. */
  writeRefusal(path: string): string | null;
  emitRegistryChange(): void;
  pushDiagnostic(line: string): void;
}

/**
 * The project's Texture encode queue and alignment policy: which encodes run,
 * what the editor shows as `encoding`, and which writes Close Project waits for.
 */
export class ProjectTextureEncoding {
  /** The write admission each running encode retains, from its start until its commit or failure ends. */
  private readonly encodeWriteReleases = new Map<EncodeJob, () => void>();
  /** The running encode of each Texture the editor shows as `encoding`: memory only, never saved. */
  private readonly encodingJobs = new Map<string, EncodeJob>();
  private encodingSnapshot: ReadonlySet<string> = new Set();
  private externalEncodePause = false;
  readonly queue: EncodeQueue;
  /** The encode results being committed, which Close Project lets finish in its own folder. */
  private readonly textureCommits = new Set<Promise<unknown>>();
  /**
   * Texture state writes in flight (a failed encode's `encode_failed`, a retry's
   * `pending`), which Close Project lets finish in their own folder like `textureCommits`.
   */
  private readonly textureStateWrites = new Set<Promise<unknown>>();
  private readonly emissionJobs = new Set<AbortController>();
  /** Ends the wait and the pass that resume the open project's pending Textures. */
  private resuming: AbortController | null = null;
  private readonly processAreaEmission: AreaEmissionProcessor;
  private workerEncode: WorkerEncode | null = null;
  private encodeQueuePauseUnsubscribe: (() => void) | null = null;
  private readonly configuredEncode?: EncodeFn;
  private readonly createWorkerEncode: () => WorkerEncode | null;
  /**
   * The open project's source control **Enable** setting, saved or not. While
   * it is on, nothing re-encodes a Texture in the background: only the user's
   * own edits, and Textures whose committed encode this session wrote, re-align.
   */
  private sourceControlEnabled = false;
  /** The payload an open Texture tab shows, saved or not (the editor sets it). */
  private openTexturePayload: ((guid: string) => Record<string, unknown> | undefined) | null = null;
  /**
   * Texture guid -> sha256 of the KTX2 chunk this project session last wrote
   * for it: an encode it committed, or the one a file it created carries (a
   * `.hasset` import, Duplicate or Copy). It exempts the Texture only while
   * that encode is still the committed one in the file on disk: a git revert
   * or pull that replaces it ends the exemption, even for a job queued before.
   */
  private readonly sessionEncodes = new Map<string, string>();
  /** Committed KTX2 (and sniffed source) sizes by chunk sha256, kept across registry remounts of one project. */
  private readonly ktx2SizeCache = new Map<string, ImageSize | null>();
  /** Textures an alignment check is requeuing, shared by remounts as the encode queue is. */
  readonly alignmentRequeues = new Set<string>();
  private textureAlignmentChain: Promise<unknown> = Promise.resolve();
  private readonly textureAlignment = { runs: 0, pending: 0, requeued: new Set<string>() };

  private readonly host: TextureEncodingHost;

  constructor(host: TextureEncodingHost, options: TextureEncodingOptions = {}) {
    this.host = host;
    const { writeAdmission } = host;
    this.configuredEncode = options.encode;
    this.processAreaEmission = options.processAreaEmission ?? processAreaEmissionInWorker;
    // The caller's own encoder, and the stub of a host without workers, take one Texture at a time.
    const limits = options.encode || !canUseWorkerEncode() ? { concurrency: 1 } : textureEncodeLimits();
    this.createWorkerEncode = options.createWorkerEncode ?? (() =>
      canUseWorkerEncode()
        ? createWorkerEncodePool(limits.concurrency, () => createWorkerEncodeFn({ workerUrl: editorEncodeWorkerUrl(), decodeStraightAlpha: decodeStraightAlphaInWorker }))
        : null);
    this.queue = new EncodeQueue({
      ...limits,
      // The signal aborts a timed-out job, so the worker encoder can end a hung encode.
      encode: (source, settings, mime, signal, onDecoded) =>
        (this.configuredEncode ?? this.workerEncode ?? stubEncodeKtx2)(
          source,
          settings,
          mime,
          signal,
          onDecoded,
        ),
      // A running encode writes nothing: the file stays `pending` until the
      // job commits `compressed` (onComplete) or `encode_failed` with its
      // message (onError), and the editor shows `encoding` from memory
      // (`textureEncodingGuids`). A guarded (alignment) job also shows nothing:
      // the Texture keeps its saved state until the job commits, so nothing on
      // disk requeues it later, source control on or not.
      onState: (_guid, state, job) => {
        if (state !== "encoding") return;
        this.encodeWriteReleases.set(job, writeAdmission.retain());
        if (job.guard || !host.encodeRegistry()) return;
        if (this.setTextureEncoding(job, true)) host.emitRegistryChange();
      },
      onComplete: async (result, job) => {
        let succeeded = false;
        try {
          const registry = host.encodeRegistry();
          if (!registry) { succeeded = true; return; }
          const session = host.sourceSession();
          const commit = registry.commitCompressedTexture(result);
          this.textureCommits.add(commit);
          const committedHere = await commit.finally(() => { this.textureCommits.delete(commit); });
          if (!committedHere) {
            // A refused commit (a guarded job, or one a newer request replaced)
            // leaves the committed file unchanged.
            if (session === host.sourceSession()) host.emitRegistryChange();
            succeeded = true;
            return;
          }
          if (session !== host.sourceSession()) { succeeded = true; return; }
          const committed = committedKtx2Sha256(registry.getByGuid(result.assetGuid)?.header);
          if (committed) this.sessionEncodes.set(result.assetGuid, committed);
          const current = await this.refreshTextureWrite(result.assetGuid, registry, session);
          if (!current) { succeeded = true; return; }
          // Recheck atlas changes made while this texture encoded, unless an
          // unsaved Details edit selected a different Usage for this result.
          const shown = this.openTexturePayload?.(result.assetGuid) ?? current.getByGuid(result.assetGuid)?.header.payload;
          const usage = String(shown?.usage ?? "albedo");
          if (result.usage === undefined || result.usage === usage) {
            this.reconcileInBackground([result.assetGuid]);
          }
          succeeded = true;
        } finally {
          // Otherwise the queue's error callback owns the failed-state commit,
          // and ends the write with it.
          if (succeeded) {
            if (this.setTextureEncoding(job, false)) host.emitRegistryChange();
            this.releaseEncodeWrite(job);
          }
        }
      },
      onError: (guid, error, job) => {
        const release = this.takeEncodeWriteRelease(job);
        this.emitTextureEncodeDiagnostic(guid, error);
        const registry = host.encodeRegistry();
        if (job.guard) {
          // A guarded (alignment) job writes nothing before its commit, so a
          // failed one leaves the committed Texture as it was. Texture Details
          // rechecks whether it is stale now that no job holds it.
          release?.();
          if (registry) host.emitRegistryChange();
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        if (!registry) {
          this.setTextureEncoding(job, false);
          release?.();
          return;
        }
        const session = host.sourceSession();
        // The Texture keeps showing as encoding until its failure is saved.
        void this.trackTextureStateWrite(writeAdmission.continue(async () => {
          await registry.setCompressionState(guid, "encode_failed", {
            error: message,
            canWrite: (_guid, current) => encodeJobMayWrite(job, current),
          });
          await this.refreshTextureWrite(guid, registry, session);
        }).catch(failure => this.emitTextureEncodeDiagnostic(guid, failure)).finally(() => {
          if (this.setTextureEncoding(job, false) && session === host.sourceSession()) host.emitRegistryChange();
          release?.();
        }));
      },
      // Refused because a lock holds the project's writes (a commit took it
      // while the job loaded its source, Simulation): no failure. The job
      // waits, first in the queue, until the lock is gone, and then runs.
      holdOn: (error, job) => {
        if (!isProjectWritesLocked(error)) return null;
        if (this.setTextureEncoding(job, false)) host.emitRegistryChange();
        this.releaseEncodeWrite(job);
        return writeAdmission.whenUnlocked();
      },
      // A guarded job dropped unencoded may leave its Texture stale for the
      // user. A closed project's encode, and one a newer request replaced,
      // end the write they retained here and no longer show as encoding.
      onDrop: (job) => {
        this.setTextureEncoding(job, false);
        this.releaseEncodeWrite(job);
        host.emitRegistryChange();
      },
    });
    writeAdmission.subscribe(() => this.updateEncodePause());
  }

  private updateEncodePause(): void {
    // Already while a lock waits for the running encodes: the next ones would keep it waiting until the queue is empty.
    if (this.externalEncodePause || this.host.writeAdmission.blocked) this.queue.pause();
    else this.queue.resume();
  }

  /** Start provider-lifetime resources; safe across Strict Mode effect probes. */
  initialize(): void {
    if (this.encodeQueuePauseUnsubscribe) return;
    if (!this.configuredEncode) {
      this.workerEncode = this.createWorkerEncode();
    }
    this.encodeQueuePauseUnsubscribe = onEncodeQueuePause((paused) => {
      this.externalEncodePause = paused;
      this.updateEncodePause();
    });
  }

  /** Release provider-lifetime resources. */
  dispose(): void {
    this.cancelEmissionJobs();
    this.resuming?.abort();
    this.encodeQueuePauseUnsubscribe?.();
    this.encodeQueuePauseUnsubscribe = null;
    this.workerEncode?.dispose();
    this.workerEncode = null;
  }

  /**
   * Close Project, first step: queued encodes belong to this project's
   * registry, and none may commit into the next one. Their Textures stay
   * pending, and encode when the project opens again (`resumePending`).
   */
  dropQueued(): void {
    this.resuming?.abort();
    this.queue.clear();
    // The dropped encode ends its own mark when it settles; none is shown meanwhile.
    this.encodingJobs.clear();
    this.encodingSnapshot = new Set();
    this.sessionEncodes.clear();
    // Sizes are keyed by chunk sha256, so none is wrong in another project,
    // but kept across projects the cache only grows.
    this.ktx2SizeCache.clear();
  }

  /** Close Project, second step: the writes that must land in the closing project's folder. */
  async settle(): Promise<void> {
    this.cancelEmissionJobs();
    // A KTX2 commit already writing must finish before the shared storage is
    // released: the next project would reuse it, and the late write would land
    // in that project's folder. The session bump ends its follow-up work.
    await Promise.allSettled([...this.textureCommits]);
    // So must a state write already running (a failed encode's, a retry's):
    // none starts once the queue is cleared, but a retry may begin meanwhile.
    while (this.textureStateWrites.size > 0) await Promise.allSettled([...this.textureStateWrites]);
  }

  /** See `ProjectService.textureEncodesIdle`. */
  whenIdle(signal?: AbortSignal): Promise<void> {
    return this.queue.whenIdle(signal);
  }

  /** A project load starts a session that has written no encodes yet. */
  forgetSessionEncodes(): void {
    this.sessionEncodes.clear();
  }

  /** A file this session creates is its own new work, not one teammates share. */
  noteCreatedTexture(header: HassetHeader): void {
    const committed = committedKtx2Sha256(header);
    if (committed) this.sessionEncodes.set(header.guid, committed);
  }

  /** The write admission `job` retained when its encode started, which the caller now ends. */
  private takeEncodeWriteRelease(job: EncodeJob): (() => void) | undefined {
    const release = this.encodeWriteReleases.get(job);
    this.encodeWriteReleases.delete(job);
    return release;
  }

  private releaseEncodeWrite(job: EncodeJob): void {
    this.takeEncodeWriteRelease(job)?.();
  }

  /**
   * Whether the editor shows the Texture of `job` as `encoding`. Returns
   * whether that changed; the caller tells the editor (`emitRegistryChange`).
   * A job ends its own mark only, so a replaced job's end never clears the
   * newer job's.
   */
  private setTextureEncoding(job: EncodeJob, encoding: boolean): boolean {
    const guid = job.assetGuid;
    const shown = this.encodingJobs.get(guid) === job;
    if (shown === encoding) return false;
    if (encoding) this.encodingJobs.set(guid, job);
    else this.encodingJobs.delete(guid);
    this.encodingSnapshot = new Set(this.encodingJobs.keys());
    return true;
  }

  /** See `ProjectService.textureEncodingGuids`. */
  get encodingGuids(): ReadonlySet<string> {
    return this.encodingSnapshot;
  }

  /** Lets Close Project wait for `write` (see `textureStateWrites`); returns it unchanged. */
  private trackTextureStateWrite<T>(write: Promise<T>): Promise<T> {
    this.textureStateWrites.add(write);
    const forget = () => { this.textureStateWrites.delete(write); };
    void write.then(forget, forget);
    return write;
  }

  private emitTextureEncodeDiagnostic(guid: string, error: unknown): void {
    const asset = this.host.registry()?.getByGuid(guid);
    const name = asset?.header.name?.trim() || "Texture";
    const message = error instanceof Error ? error.message : String(error);
    this.host.pushDiagnostic(`Texture encode failed for ${name} (${guid}): ${message}`);
  }

  /** Background alignment pass: a refused or failed pass is reported, never left unhandled. */
  reconcileInBackground(guids: readonly string[]): void {
    this.reconcileTextureAlignment(guids).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      this.host.pushDiagnostic(`Texture alignment check failed: ${message}`);
    });
  }

  /** A scan may have captured the old encode state before this write committed. */
  private async refreshTextureWrite(guid: string, writer: AssetRegistry, session: number): Promise<AssetRegistry | null> {
    const host = this.host;
    try {
      for (let attempt = 1; attempt <= 3; attempt++) {
        if (session !== host.sourceSession()) return null;
        // A rejected scan keeps the previous registry; its caller handles the scan error.
        await Promise.allSettled([...host.registryMounts()].filter((mount) => mount.session === session).map((mount) => mount.promise));
        if (session !== host.sourceSession()) return null;
        const current = host.registry();
        if (!current?.getByGuid(guid)) return null;
        try {
          // Refresh only this catalog header; a completed encode never starts a scan or another encode.
          if (current !== writer) await current.getAssetLocator(guid);
        } catch (error) {
          if (isAssetSourceRevisionChanged(error) && attempt < 3) continue;
          throw error;
        }
        if (session !== host.sourceSession()) return null;
        if (current === host.registry() && ![...host.registryMounts()].some((mount) => mount.session === session)) {
          host.emitRegistryChange();
          return current;
        }
      }
      throw new Error("Saved texture metadata changed during 3 refresh attempts; refresh the Content Browser after saving finishes.");
    } catch (error) {
      // A metadata refresh failure must not overwrite a successfully committed encode with encode_failed.
      if (session === host.sourceSession()) this.emitTextureEncodeDiagnostic(guid, error);
      return null;
    }
  }

  /**
   * The project just opened: soon, encodes the Textures an earlier session
   * left pending, behind anything asked for meanwhile. A failed one waits for
   * Retry Encoding. Nothing pending writes nothing. Under source control too:
   * they have no encode yet, unlike what the alignment pass leaves alone there
   * (`alignmentMayWrite`); one someone else has locked stays pending. Close
   * Project, another load and `dispose` end it.
   */
  resumePending(): void {
    this.resuming?.abort();
    const controller = this.resuming = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => {
      this.requeuePending(signal).catch((error: unknown) => {
        if (!signal.aborted) this.host.pushDiagnostic(`Pending Textures could not be queued: ${error instanceof Error ? error.message : String(error)}`);
      });
    }, RESUME_PENDING_DELAY_MS);
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  }

  private async requeuePending(signal: AbortSignal): Promise<void> {
    const { host } = this;
    // A Texture whose source cannot be read is marked failed, so the pass is a write like any other.
    while (!signal.aborted) {
      await host.writeAdmission.whenUnlocked();
      if (signal.aborted) return;
      try {
        await this.trackTextureStateWrite(host.writeAdmission.run(async () => {
          await host.encodeRegistry()?.requeueUncompressedTextures({ signal, skip: (path) => isPluginDocumentReadOnly(host.plugins(), path) || host.writeRefusal(path) !== null });
        }));
        return;
      } catch (error) {
        // A lock that still waits for running writes refuses too: it is tried again once that lock is over.
        if (!isProjectWritesLocked(error)) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
    }
  }

  async retryTextureEncoding(
    guid: string,
    options?: { maxDimension?: number; force?: boolean; payload?: Record<string, unknown> },
  ): Promise<boolean> {
    const registry = this.host.registry();
    if (!registry) return false;
    return this.trackTextureStateWrite(registry.retryTextureEncoding(guid, options));
  }

  /** See `ProjectService.setSourceControlEnabled`. */
  setSourceControlEnabled(enabled: boolean): void {
    if (this.sourceControlEnabled === enabled) return;
    this.sourceControlEnabled = enabled;
  }

  /**
   * Whether the alignment pass may rewrite a Texture now: not read-only, and
   * source control is off or its committed encode is the one this project
   * session last wrote (such as an import a Tileset then picks); a git revert
   * or pull that replaced that encode ends it. Asked again when its job
   * starts, and before its commit with `current`, the file on disk the commit
   * would replace, which the index may not describe yet.
   */
  private alignmentMayWrite(guid: string, current?: HassetHeader): boolean {
    const registry = this.host.registry();
    const asset = registry?.getByGuid(guid);
    if (!registry || !asset) return false;
    if (registry.getRoot(asset.rootId)?.readOnly || isPluginDocumentReadOnly(this.host.plugins(), asset.path)) {
      return false;
    }
    if (!this.sourceControlEnabled) return true;
    const committed = committedKtx2Sha256(current ?? asset.header);
    return committed !== null && this.sessionEncodes.get(guid) === committed;
  }

  /** See `ProjectService.textureAlignmentStale`. */
  async textureAlignmentStale(guid: string, usage?: string): Promise<boolean> {
    const registry = this.host.registry();
    const asset = registry?.getByGuid(guid);
    if (!registry || !asset || isPluginDocumentReadOnly(this.host.plugins(), asset.path)) return false;
    return registry.isTextureAlignmentStale(guid, {
      usage: usage ?? (this.openTexturePayload?.(guid)?.usage as string | undefined),
      ktx2SizeCache: this.ktx2SizeCache,
    });
  }

  /** See `ProjectService.setOpenTexturePayload`. */
  setOpenTexturePayload(payloadFor: ((guid: string) => Record<string, unknown> | undefined) | null): void {
    this.openTexturePayload = payloadFor;
  }

  /** See `ProjectService.reconcileTextureAlignment`. */
  reconcileTextureAlignment(guids?: readonly string[]): Promise<number> {
    const { writeAdmission } = this.host;
    if (writeAdmission.blocked) return Promise.resolve(0);
    const run = async () => {
      const registry = this.host.registry();
      if (!registry) return 0;
      const requeued = await registry.reconcileTextureAlignment({
        guids,
        canWrite: (guid, current) => this.alignmentMayWrite(guid, current),
        payloadFor: this.openTexturePayload ?? undefined,
        ktx2SizeCache: this.ktx2SizeCache,
      });
      this.textureAlignment.runs += 1;
      for (const guid of requeued) this.textureAlignment.requeued.add(guid);
      if (requeued.length > 0) this.host.emitRegistryChange();
      return requeued.length;
    };
    this.textureAlignment.pending += 1;
    const next = writeAdmission.run(() => this.textureAlignmentChain.then(run, run)).finally(() => {
      this.textureAlignment.pending -= 1;
    });
    this.textureAlignmentChain = next.catch(() => 0);
    return next;
  }

  /** Alignment passes finished and still queued, and every Texture they requeued (test hook). */
  get alignmentState(): { runs: number; pending: number; requeued: string[] } {
    const { runs, pending, requeued } = this.textureAlignment;
    return { runs, pending, requeued: [...requeued] };
  }

  async prepareAreaEmission(guid: string, options: { signal?: AbortSignal; onProgress?: (value: AreaEmissionProgress) => void } = {}): Promise<void> {
    const registry = this.host.registry();
    if (!registry) throw new Error("Open a project before processing emission textures.");
    await this.runEmissionJob(options.signal, async (signal) => {
      await registry.prepareAreaEmission(guid, this.processAreaEmission, { ...options, signal });
      if (this.host.registry() === registry) this.host.emitRegistryChange();
    });
  }

  /** See `ProjectService.reconvertHdrEnvironment`. */
  async reconvertHdrEnvironment(guid: string, faceSize: number, options: { signal?: AbortSignal; onProgress?: (fraction: number) => void } = {}): Promise<boolean> {
    const registry = this.host.registry();
    if (!registry) throw new Error("Open a project before converting environment textures.");
    return this.runEmissionJob(options.signal, async (signal) => {
      const written = await registry.reconvertHdrEnvironment(guid, faceSize, convertHdrEnvironmentOffMainThread, { ...options, signal });
      if (written && this.host.registry() === registry) this.host.emitRegistryChange();
      return written;
    });
  }

  /**
   * Runs `work` with a signal that the caller's `signal` and Close Project
   * (`cancelEmissionJobs`) both abort.
   */
  private async runEmissionJob<T>(signal: AbortSignal | undefined, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    signal?.throwIfAborted();
    const controller = new AbortController();
    const cancel = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", cancel, { once: true });
    this.emissionJobs.add(controller);
    try {
      return await work(controller.signal);
    } finally {
      this.emissionJobs.delete(controller);
      signal?.removeEventListener("abort", cancel);
    }
  }

  private cancelEmissionJobs(): void {
    for (const job of this.emissionJobs) job.abort(new Error("Area emission processing cancelled because the project closed."));
    this.emissionJobs.clear();
  }

  async retryAllFailedTextureEncoding(skip?: (path: string) => boolean): Promise<number> {
    const host = this.host;
    if (!host.registry()) return 0;
    const session = host.sourceSession();
    let count = 0;
    for (const asset of host.registry()!.list({ type: "Texture" })) {
      // Close Project waits for the retry running, not for the rest of the list.
      const registry = host.registry();
      if (session !== host.sourceSession() || !registry) break;
      const state = asset.header.payload.compressionState;
      if ((state === "encode_failed" || state === "pending") && !skip?.(asset.path)) {
        if (await this.trackTextureStateWrite(registry.retryTextureEncoding(asset.header.guid))) {
          count += 1;
        }
      }
    }
    return count;
  }
}
