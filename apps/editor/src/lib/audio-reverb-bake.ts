import {
  AUDIO_BAKE_DEBOUNCE_MS,
  AUDIO_BAKE_WORKER_TIMEOUT_MS,
  bakeAudioReverb,
  collectStaticAudioGeometry,
  dryAudioReverbFallbackBytes,
  geometryHashForAudioBake,
  isStaticAudioGeometryActor,
  type AudioReverbGeometry,
} from "@haptic/assets";
import type { SerializedActor, SerializedScene } from "@haptic/core";
import { assetName } from "../services/project-document-meta";
import type { ProjectSceneWriter } from "../services/project-write-admission";

export type AudioReverbBakeWrite = {
  path: string;
  bytes: Uint8Array;
  payload: Record<string, unknown>;
};
type AudioReverbWrite = (entry: AudioReverbBakeWrite) => Promise<void>;

type AudioReverbBakeDiagnostic = {
  code: string;
  message: string;
};

type AudioReverbBakeScene = {
  actors?: readonly SerializedActor[];
} & Record<string, unknown>;

type AudioReverbBakeSceneEntry = { path: string; scene: AudioReverbBakeScene };

/**
 * A flush whose result did not reach its Scene's `audioReverb` chunk, for
 * example while project writes are locked. `bytes` is the fresh result, or null
 * when none is known; the saved chunk is current only if it equals `bytes`.
 */
export class AudioReverbBakeUnsavedError extends Error {
  readonly bytes: Uint8Array | null;
  readonly reason: unknown;

  constructor(bytes: Uint8Array | null, reason: unknown) {
    super(reason instanceof Error ? reason.message : String(reason));
    this.name = "AudioReverbBakeUnsavedError";
    this.bytes = bytes;
    this.reason = reason;
  }

  /** True when `saved` already holds this fresh result, so nothing is stale. */
  matches(saved: Uint8Array | null | undefined): boolean {
    const bytes = this.bytes;
    return !!bytes && !!saved && saved.byteLength === bytes.byteLength &&
      saved.every((value, index) => value === bytes[index]);
  }
}

/** Scenes whose flushed result was not saved, by path. */
type AudioReverbUnsavedResults = ReadonlyMap<string, AudioReverbBakeUnsavedError>;

export type AudioReverbBakeController = {
  schedule(path: string, scene: AudioReverbBakeScene): void;
  /** Rejects with `AudioReverbBakeUnsavedError` when the result cannot be saved. */
  flush(path: string, scene: AudioReverbBakeScene, write?: AudioReverbWrite): Promise<void>;
  /** Settles every Scene and reports the ones whose result was not saved. */
  flushAll(
    scenes: readonly AudioReverbBakeSceneEntry[],
    write?: AudioReverbWrite,
  ): Promise<AudioReverbUnsavedResults>;
  drain(): Promise<void>;
  dispose(): void;
};

function actorsOf(scene: Pick<AudioReverbBakeScene, "actors">): readonly SerializedActor[] {
  return Array.isArray(scene.actors) ? scene.actors : [];
}

/** How long collecting a Scene's geometry may hold the main thread at a time. */
const COLLECT_SLICE_MS = 8;

/**
 * Yields once a slice has used its time. By time and not by actor count or animation frame: Save waits for the
 * collection, so a frame per few actors held it for seconds in a Scene of thousands, and a hidden page has no frames.
 */
function createBakeSliceYield(): () => Promise<void> | void {
  let started = performance.now();
  return () => {
    if (performance.now() - started < COLLECT_SLICE_MS) return;
    return new Promise<void>((resolve) => setTimeout(resolve, 0)).then(() => {
      started = performance.now();
    });
  };
}

/** Cheap key so background debounce is not reset by unrelated document bumps. */
export function staticAudioGeometryFingerprint(
  scene: Pick<AudioReverbBakeScene, "actors">,
): string {
  const actors = actorsOf(scene);
  const byId = new Map(actors.map((actor) => [actor.id, actor]));
  const parts: string[] = [];
  for (const actor of actors) {
    if (!isStaticAudioGeometryActor(actor)) continue;
    const meshes = actor.components.filter((component) => component.classId === "MeshComponent");
    parts.push(actor.id, JSON.stringify(actor.transform ?? null));
    // The bake places meshes through their actor attachments: every ancestor's
    // pose, and a missing or cyclic link, moves them.
    const seenActors = new Set([actor.id]);
    for (let parentId = actor.parentId ?? null; parentId; ) {
      if (seenActors.has(parentId)) { parts.push("cycle"); break; }
      seenActors.add(parentId);
      const parent = byId.get(parentId);
      parts.push(parentId, parent ? JSON.stringify(parent.transform ?? null) : "missing");
      parentId = parent?.parentId ?? null;
    }
    const components = new Map(actor.components.map((component) => [component.id, component]));
    for (const component of meshes) {
      parts.push(
        component.id,
        JSON.stringify(component.transform ?? null),
        JSON.stringify(component.properties ?? null),
      );
      // Parent components (and Spring Arm sockets) compose into the mesh pose.
      const seenComponents = new Set([component.id]);
      for (let parentId = component.parentId ?? null; parentId && !seenComponents.has(parentId); ) {
        seenComponents.add(parentId);
        const parent = components.get(parentId);
        parts.push(parentId, parent ? JSON.stringify([parent.transform ?? null, parent.properties ?? null]) : "missing");
        parentId = parent?.parentId ?? null;
      }
    }
  }
  return parts.join("\0");
}

export function createAudioReverbBakeController(options: {
  write: AudioReverbWrite;
  withWrite?: (work: (write: AudioReverbWrite) => Promise<void>) => Promise<void>;
  bake?: (
    geometry: AudioReverbGeometry,
    signal: AbortSignal,
  ) => Promise<Uint8Array>;
  collect?: (scene: AudioReverbBakeScene) => Promise<AudioReverbGeometry>;
  debounceMs?: number;
  timeoutMs?: number;
  /** How many bakes, background and flush alike, run at once. Default 1. */
  bakeSlots?: number;
  /** Told each time a Scene gets a dry chunk because its bake failed or timed out. */
  onDiagnostic?: (diagnostic: AudioReverbBakeDiagnostic) => void;
}): AudioReverbBakeController {
  const debounceMs = options.debounceMs ?? AUDIO_BAKE_DEBOUNCE_MS;
  const timeoutMs = options.timeoutMs ?? AUDIO_BAKE_WORKER_TIMEOUT_MS;
  const bake =
    options.bake ??
    (async (geometry: AudioReverbGeometry) => bakeAudioReverb(geometry));
  const collect =
    options.collect ??
    ((scene: AudioReverbBakeScene) =>
      collectStaticAudioGeometry({
        actors: actorsOf(scene),
        yieldSlice: createBakeSliceYield(),
      }));

  const pending = new Map<string, ReturnType<typeof setTimeout>>();
  const inflight = new Map<string, { fingerprint: string; flushing: boolean; work: Promise<void> }>();
  const completed = new Map<string, { hash: string; fingerprint: string; bytes: Uint8Array }>();
  const generation = new Map<string, number>();
  // The bake of each path's current generation, stopped when it is superseded.
  const bakeAborts = new Map<string, AbortController>();
  let disposed = false;

  // Bakes take turns for these slots, so their workers cannot outnumber the
  // cores, and a bake's timeout starts only once it holds one.
  let freeSlots = Math.max(1, Math.floor(options.bakeSlots ?? 1) || 1);
  const slotWaiters: Array<(release: () => void) => void> = [];
  const releaseSlot = () => {
    const next = slotWaiters.shift();
    if (next) next(releaseSlot);
    else freeSlots += 1;
  };
  /** The slot's release, or null when `signal` aborts first. */
  const bakeSlot = (signal: AbortSignal): Promise<(() => void) | null> => {
    if (signal.aborted) return Promise.resolve(null);
    if (freeSlots > 0) {
      freeSlots -= 1;
      return Promise.resolve(releaseSlot);
    }
    return new Promise((resolve) => {
      const grant = (release: () => void) => {
        signal.removeEventListener("abort", leave);
        resolve(release);
      };
      const leave = () => {
        const index = slotWaiters.indexOf(grant);
        if (index >= 0) slotWaiters.splice(index, 1);
        resolve(null);
      };
      slotWaiters.push(grant);
      signal.addEventListener("abort", leave, { once: true });
    });
  };

  const bump = (path: string) => {
    bakeAborts.get(path)?.abort();
    bakeAborts.delete(path);
    const next = (generation.get(path) ?? 0) + 1;
    generation.set(path, next);
    return next;
  };

  const run = (path: string, scene: AudioReverbBakeScene, write?: AudioReverbWrite, flushing = false): Promise<void> => {
    const fingerprint = staticAudioGeometryFingerprint(scene);
    const existing = inflight.get(path);
    // Save must join the background bake through chunk persistence, not start
    // another rewrite while that job's hash has yet to enter the completed cache.
    // A joining flush makes the bake its own: not superseded, and still baked
    // if admission refuses its write.
    if (existing?.fingerprint === fingerprint) {
      if (flushing) existing.flushing = true;
      return existing.work;
    }
    // A flush is never superseded: export packs the saved Scene it flushed, so
    // that snapshot's result must be saved or reported. Later work waits for it.
    if (existing?.flushing) {
      return existing.work.catch(() => undefined)
        .then(() => (disposed ? undefined : run(path, scene, write, flushing)));
    }
    const gen = bump(path);
    const bakeWith = (writer: AudioReverbWrite) => bakePath(path, scene, gen, fingerprint, writer);
    let admitted = !!write || !options.withWrite;
    const started = write ? bakeWith(write)
      : !options.withWrite ? bakeWith(options.write)
      : options.withWrite((writer) => { admitted = true; return bakeWith(writer); });
    const entry = { fingerprint, flushing, work: started };
    // Settled within the work itself, so a flush can join only while the
    // refusal fallback below is still possible.
    const settle = () => {
      if (inflight.get(path) === entry) inflight.delete(path);
    };
    entry.work = started.then(settle, (error: unknown) => {
      // While writes are locked (Simulation Play), a flush still bakes so export
      // learns whether the saved chunk already matches; a changed result is reported.
      if (admitted || !entry.flushing) {
        settle();
        throw error;
      }
      return bakeWith(() => Promise.reject(error)).finally(settle);
    });
    inflight.set(path, entry);
    return entry.work;
  };

  async function bakePath(
    path: string,
    scene: AudioReverbBakeScene,
    gen: number,
    fingerprint: string,
    write: AudioReverbWrite,
  ): Promise<void> {
    const fresh = await bakeFresh(path, scene, gen, fingerprint);
    if (!fresh) return;
    try {
      await write({ path, bytes: fresh.bytes, payload: scene as Record<string, unknown> });
    } catch (error) {
      throw new AudioReverbBakeUnsavedError(fresh.bytes, error);
    }
    // The file now holds a dry chunk, whatever this Scene baked before: the next bake starts over.
    if (fresh.retry) completed.delete(path);
    else completed.set(path, { hash: fresh.hash, fingerprint, bytes: fresh.bytes });
  }

  /**
   * The result to write for this snapshot, or null when superseded or already written. `retry` marks a bake that
   * failed in a way another try may not. One that timed out is kept: it would time out again, holding every Save.
   */
  async function bakeFresh(
    path: string,
    scene: AudioReverbBakeScene,
    gen: number,
    fingerprint: string,
  ): Promise<{ hash: string; bytes: Uint8Array; retry?: boolean } | null> {
    // An admitted write can start this a turn after a newer edit superseded it.
    if (generation.get(path) !== gen) return null;
    const abort = new AbortController();
    bakeAborts.set(path, abort);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let release: (() => void) | null = null;
    let timedOut = false;
    let hash = completed.get(path)?.hash ?? "0";
    try {
      const geometry = await collect(scene);
      if (generation.get(path) !== gen) return null;
      hash = geometryHashForAudioBake(geometry);
      const cached = completed.get(path);
      if (cached?.hash === hash) {
        // A material or other non-geometric mesh edit may change the cheap
        // fingerprint without changing triangles. Reuse the bake, but associate
        // it with this snapshot so its later Save can persist the matching chunk.
        return cached.fingerprint === fingerprint ? null : { hash, bytes: cached.bytes };
      }
      release = await bakeSlot(abort.signal);
      if (!release || generation.get(path) !== gen) return null;
      // Timing out or being superseded stops the bake and frees its slot at once.
      const stopped = new Promise<never>((_, reject) => {
        abort.signal.addEventListener("abort", () => {
          reject(new Error("audio reverb bake stopped"));
        }, { once: true });
      });
      void stopped.catch(() => undefined);
      timer = setTimeout(() => {
        timedOut = true;
        abort.abort();
      }, timeoutMs);
      const bytes = await Promise.race([bake(geometry, abort.signal), stopped]);
      if (generation.get(path) !== gen) return null;
      return { hash, bytes };
    } catch (error) {
      if (generation.get(path) !== gen) return null;
      const reason = (error instanceof Error ? error.message : String(error)).trim().replace(/\.$/, "");
      options.onDiagnostic?.({
        code: "audio.reverb_bake_failed",
        message: timedOut
          ? `The reverb of "${assetName(path)}" took longer than ${timeoutMs / 1000} seconds to bake, so its sounds play without reverb or wall muffling. Use fewer or simpler static meshes in the Scene, then save it.`
          : `The reverb of "${assetName(path)}" could not be baked, so its sounds play without reverb or wall muffling: ${reason}. The next save of the Scene tries again.`,
      });
      return { hash, bytes: dryAudioReverbFallbackBytes(hash), retry: !timedOut };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      release?.();
      if (bakeAborts.get(path) === abort) bakeAborts.delete(path);
    }
  }

  return {
    schedule(path, scene) {
      const existing = pending.get(path);
      if (existing !== undefined) clearTimeout(existing);
      pending.set(
        path,
        setTimeout(() => {
          pending.delete(path);
          // A session may close authoring admission while this debounce waits.
          void run(path, scene).catch(() => undefined);
        }, debounceMs),
      );
    },
    async flush(path, scene, write) {
      const existing = pending.get(path);
      if (existing !== undefined) {
        clearTimeout(existing);
        pending.delete(path);
      }
      await run(path, scene, write, true);
    },
    async flushAll(scenes, write) {
      // Every Scene's flush starts now, so an edit made while it runs waits
      // for it and bakes after; the bake slots decide which bakes run first.
      const settled = await Promise.allSettled(
        scenes.map((entry) => this.flush(entry.path, entry.scene, write)),
      );
      const unsaved = new Map<string, AudioReverbBakeUnsavedError>();
      settled.forEach((result, index) => {
        if (result.status === "fulfilled") return;
        const { reason } = result;
        unsaved.set(scenes[index]!.path, reason instanceof AudioReverbBakeUnsavedError
          ? reason
          : new AudioReverbBakeUnsavedError(null, reason));
      });
      return unsaved;
    },
    drain() {
      return Promise.all([...inflight.values()].map((entry) => entry.work)).then(() => undefined);
    },
    dispose() {
      disposed = true;
      for (const timer of pending.values()) clearTimeout(timer);
      pending.clear();
      for (const path of generation.keys()) bump(path);
    },
  };
}

/**
 * Background bakes for the open Scenes, which never write an unedited Scene's file: a Scene seen for the first time
 * (opened) is baked in memory only (`opened`, for Play), and only a later edit of its static audio geometry bakes for
 * its file (`edited`). Showing it again as it was opened bakes nothing more. Save and export flush every Scene. A
 * Scene that closes is forgotten, so reopening it is a fresh open.
 */
export function createOpenSceneBakeScheduler(bakes: {
  opened: AudioReverbBakeController["schedule"];
  edited: AudioReverbBakeController["schedule"];
}): {
  update(scenes: Iterable<{ path: string; scene: AudioReverbBakeScene; fingerprint: string }>): void;
} {
  /** Each open Scene's fingerprint as opened, and its last one. */
  const seen = new Map<string, { opened: string; last: string }>();
  return {
    update(scenes) {
      const open = new Set<string>();
      for (const { path, scene, fingerprint } of scenes) {
        open.add(path);
        const entry = seen.get(path);
        if (!entry) {
          seen.set(path, { opened: fingerprint, last: fingerprint });
          bakes.opened(path, scene);
          continue;
        }
        if (entry.last === fingerprint) continue;
        entry.last = fingerprint;
        // Undone back to the geometry it opened with: the file already holds what it had.
        if (fingerprint !== entry.opened) bakes.edited(path, scene);
      }
      for (const path of [...seen.keys()]) if (!open.has(path)) seen.delete(path);
    },
  };
}

let saveFlush: ((scenes?:readonly AudioReverbBakeSceneEntry[], writer?: ProjectSceneWriter) => Promise<AudioReverbUnsavedResults>) | null = null;

export function registerAudioReverbSaveFlush(
  flush: typeof saveFlush,
): void {
  saveFlush = flush;
}

/**
 * Save/export await the current bake or a dry fallback. Never throws; reports
 * the Scenes whose result could not be saved so export can refuse stale chunks.
 */
export async function flushAudioReverbForSave(scenes?: readonly AudioReverbBakeSceneEntry[], writer?: ProjectSceneWriter): Promise<AudioReverbUnsavedResults> {
  try {
    return (await saveFlush?.(scenes, writer)) ?? new Map();
  } catch {
    // Dry fallback is written by the controller; Save must not hang or fail.
    return new Map();
  }
}

export function sceneFromDocument(
  content: unknown,
): AudioReverbBakeScene | null {
  if (!content || typeof content !== "object") return null;
  const scene = content as Partial<SerializedScene>;
  if (!Array.isArray(scene.actors)) return null;
  return scene as AudioReverbBakeScene;
}

type AudioReverbFlushScenes = {
  scenes: AudioReverbBakeSceneEntry[];
  /** Scenes the bake could not load, by path, with the reason. */
  unreadable: Map<string, unknown>;
};

/**
 * Load Scene documents (open or closed) for the bake. A Scene that cannot be
 * loaded, whatever the reason, is reported rather than thrown: export fails on
 * it only when the game reaches it, and Save still bakes the others.
 */
export async function collectAudioReverbFlushScenes(options: {
  paths: readonly string[];
  load: (path: string) => Promise<unknown | null>;
}): Promise<AudioReverbFlushScenes> {
  const scenes: AudioReverbBakeSceneEntry[] = [];
  const unreadable = new Map<string, unknown>();
  for (const path of options.paths) {
    try {
      const scene = sceneFromDocument(await options.load(path));
      if (!scene) throw new Error(`${path} has no Scene document.`);
      scenes.push({ path, scene });
    } catch (error) {
      unreadable.set(path, error);
    }
  }
  return { scenes, unreadable };
}
