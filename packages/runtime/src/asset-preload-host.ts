/** What a page does with the assets its running game asks for by name, for Play in the editor and the player alike. */
import type { CommandMessage, ControlMessage } from "@haptic/bridge";
import { risingProgress, sourceFilesProgress, sourcePreparationProgress, type RuntimeAssetPreloadHostResult, type RuntimeAssetSchedulerPriority } from "@haptic/core";
import type { RuntimeDriver } from "./driver";
import { ReliantLoads } from "./reliant-loads";

export interface AssetPreloadRequest {
  readonly preloadId: string;
  readonly ownerId: string;
  readonly assetGuids: readonly string[];
  readonly priority: RuntimeAssetSchedulerPriority;
  /** Aborted once the game drops the preload, or the session ends. */
  readonly signal: AbortSignal;
  /** The share of its files read so far, then of their preparation, each 0 to 1. */
  filesRead(share: number): void;
  prepared(share: number): void;
}

export interface AssetPreloadHostOptions {
  worker(): { postControl(control: ControlMessage): void } | null;
  runtime(): Pick<RuntimeDriver, "notifyAssetPreloadResult"> | null;
  /** Whether the game was told that `guid` is ready. */
  ready(guid: string): boolean;
  /**
   * Reads and prepares the assets, and resolves with what lets go of them. It lets go of them itself when it fails, as when
   * `signal` ends it. Null for a host that loads nothing on demand, whose answer is `unavailable`.
   */
  load: ((request: AssetPreloadRequest) => Promise<() => void>) | null;
  unavailable: string;
  /** Why a load failed, in the user's terms. */
  failure(error: unknown, request: AssetPreloadRequest): Pick<RuntimeAssetPreloadHostResult, "error" | "assetLabel" | "sources">;
  /** The host's own book-keeping of load states. `failing` comes before a failed load is dropped, `failed` after it. */
  started(request: AssetPreloadRequest): void;
  loaded(request: AssetPreloadRequest): void;
  failing?(request: AssetPreloadRequest): void;
  failed?(request: AssetPreloadRequest): void;
  dropped(request: AssetPreloadRequest): void;
  /** A preload asked for under a name that one has already: `ignore` keeps that one, `restart` drops it for the new one. */
  repeated: "ignore" | "restart";
  /** Whether what waits for this load (`ReliantLoads`) goes on before the host's states and answer, or after them. */
  waitersFirst: boolean;
}

export function createAssetPreloadHost(options: AssetPreloadHostOptions) {
  type Entry = { request: AssetPreloadRequest; controller: AbortController; release?: () => void };
  const preloads = new Map<string, Entry>();
  /** A global Scene Layer's actor outlives the first Scene, whose sources its own load may still rely on. */
  const reliant = new ReliantLoads();
  const answer = (result: RuntimeAssetPreloadHostResult) => {
    const worker = options.worker();
    if (worker) worker.postControl({ type: "assetPreloadResult", ...result });
    else options.runtime()?.notifyAssetPreloadResult(result);
  };
  const drop = (preloadId: string) => {
    const entry = preloads.get(preloadId);
    if (!entry) return;
    preloads.delete(preloadId);
    entry.controller.abort(new Error("Asset preload was released."));
    entry.release?.();
    if (options.waitersFirst) reliant.settle(preloadId);
    options.dropped(entry.request);
    if (!options.waitersFirst) reliant.settle(preloadId);
  };
  const begin = (command: Extract<CommandMessage, { type: "assetPreload" }>) => {
    const { preloadId, assetGuids, ownerId, priority } = command;
    if (preloads.has(preloadId)) {
      if (options.repeated === "ignore") return;
      drop(preloadId);
    }
    const { load } = options;
    if (!load) { answer({ preloadId, success: false, error: options.unavailable }); return; }
    const controller = new AbortController();
    const current = () => preloads.get(preloadId) === entry;
    const report = risingProgress((progress) => { if (current()) answer({ preloadId, success: true, progress }); });
    const request: AssetPreloadRequest = {
      preloadId, ownerId, assetGuids, priority, signal: controller.signal,
      filesRead: (share) => report(sourceFilesProgress(share)),
      prepared: (share) => report(sourcePreparationProgress(share)),
    };
    const entry: Entry = { request, controller };
    preloads.set(preloadId, entry);
    if (assetGuids.length && assetGuids.every(options.ready)) reliant.begin(preloadId);
    options.started(request);
    void load(request).then((release) => {
      if (!current()) { release(); return; }
      entry.release = release;
      if (options.waitersFirst) reliant.settle(preloadId);
      options.loaded(request);
      answer({ preloadId, success: true, progress: 1 });
      if (!options.waitersFirst) reliant.settle(preloadId);
    }).catch((error: unknown) => {
      if (!current()) return;
      options.failing?.(request);
      drop(preloadId);
      options.failed?.(request);
      answer({ preloadId, success: false, ...options.failure(error, request) });
    });
  };
  return {
    /** Takes the game's preload commands; false for any other. */
    receive(command: CommandMessage): boolean {
      if (command.type === "assetPreloadRelease") { drop(command.preloadId); return true; }
      if (command.type !== "assetPreload") return false;
      begin(command);
      return true;
    },
    /** Runs `run` once the preloads under way that rely on what others hold have settled. */
    afterReliant: (run: () => void): void => reliant.after(run),
    /** The session ends: every preload is dropped. */
    dispose(): void { for (const preloadId of preloads.keys()) drop(preloadId); },
  };
}
