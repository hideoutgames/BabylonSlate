import type { CommandMessage } from "@haptic/bridge";
import { AssetLoadError, spriteValueAssetGuid } from "@haptic/assets";
import { componentTextFont } from "@haptic/core";

export type CommandFontMode = "bitmap" | "msdf" | "facetype";
/** An empty GUID selects the project's default font. */
export type CommandFontModes = ReadonlyMap<string, ReadonlySet<CommandFontMode>>;

/** The host owns storage/CPU preparation; the renderer keeps native resources. */
export type CommandSourceLoader = (guids: readonly string[], options: {
  slotId: number;
  consumer: string;
  signal: AbortSignal;
  fontModes?: CommandFontModes;
}) => Promise<() => void>;

type Assignment = Extract<CommandMessage, { type: "assignMesh" | "assignMaterial" | "assignParticle" }>;
/** What plays, stops or changes an actor's effects: every one of them, or the one of a component it names. */
type EffectCommand = Extract<CommandMessage, { type: "setParticlePlaying" | "setParticleHidden" | "emitParticleBurst" | "setParticleParameter" }>;
interface Follower {
  command: CommandMessage;
  apply: (command: CommandMessage) => void;
}
interface Request {
  key: string;
  slotId: number;
  command: Assignment;
  guids: string[];
  fontModes: CommandFontModes;
  representationKey: string;
  controller: AbortController;
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: unknown) => void;
  apply: (command: CommandMessage) => void;
  /** What the effect it assigns was sent since: it applies right after it, and not at all once a newer one replaces it. */
  followers: Follower[];
  preparedRelease?: () => void;
}

/** What one slot has here: its assignments by kind and component, and the commands waiting behind them. */
interface SlotSources {
  /** Queued, loading or waiting for those before them, in the order they arrived. */
  pending: Map<string, Request>;
  retained: Map<string, { release: () => void; representationKey: string }>;
  /** Reported by `whenReady` until the same kind and component is assigned again; they hold back nothing else. */
  failures: Map<string, Error>;
  followers: Follower[];
  /** The actor whose effects it holds. */
  particleActor?: string;
}

/**
 * One loader call shared by every request with the same sources (`representationKey`): those still waiting join it,
 * and so do later ones while any slot holds its sources. Each member holds it; the loader's release runs when the last
 * lets go. Its signal aborts only once every member waiting on it was cancelled, and nothing joins it after that:
 * the same sources asked for again load anew, whenever the aborted call settles.
 */
interface SharedLoad {
  representationKey: string;
  waiting: Set<Request>;
  controller: AbortController;
  /** The loader's release once it resolved; unset while it runs. */
  release?: () => void;
  holders: number;
}

/**
 * Writes of a component's state that an assignment made later says anew: each component's light, sprite look, overlay
 * style, blur, painting, text reveal, letter poses and transform as they are by then. One from before the assignment
 * must not come after it.
 */
const SAID_BY_ASSIGNMENT: ReadonlySet<CommandMessage["type"]> = new Set([
  "setLight", "setSpriteLook", "setOverlayVisualStyle", "setBackgroundBlur", "setPainter2D",
  "setText2DAppear", "setText2DLetterPoses", "setComponentTransforms",
]);

/** What is left of `write`, sent before `assignment`, to apply after it: null when the assignment says it all. */
function writeAfterAssignment(write: CommandMessage, assignment: Extract<CommandMessage, { type: "assignMesh" }>): CommandMessage | null {
  if (SAID_BY_ASSIGNMENT.has(write.type)) return null;
  // A control's write also moves the focus and answers typing, which only it does: it does so with the newer state.
  if (write.type !== "setUIControl2D") return write;
  const uiControl = assignment.parts?.find((part) => part.componentId === write.componentId)?.uiControl;
  return uiControl ? { ...write, uiControl } : write;
}

/** Hold the previous visual and its sources until a cold replacement is usable. */
export class CommandSourcePreparation {
  private loader: CommandSourceLoader | null = null;
  /** By slot, so an actor's commands and its despawn cost what it holds, not what every actor holds. */
  private readonly slots = new Map<number, SlotSources>();
  /** The slot of each actor with an effect here, for the commands that name only the actor. */
  private readonly particleSlots = new Map<string, number>();
  /** The name of each slot's actor, as failures report it: a player reads them on an exported game's error page. */
  private readonly actorNames = new Map<number, string>();
  private readonly shared = new Map<string, SharedLoad>();
  private readonly queue: Request[] = [];
  private active = 0;
  private disposed = false;
  private readonly onError: (error: Error) => void;
  private readonly concurrency: number;

  constructor(options: { onError?: (error: Error) => void; concurrency?: number } = {}) {
    this.onError = options.onError ?? (() => undefined);
    this.concurrency = options.concurrency ?? 8;
    if (!Number.isSafeInteger(this.concurrency) || this.concurrency < 1) throw new Error("Source preparation concurrency must be positive");
  }

  setLoader(loader: CommandSourceLoader | null): void {
    this.clear();
    this.loader = loader;
  }

  /** True means the command is owned by this asynchronous preparation queue. */
  receive(command: CommandMessage, apply: (command: CommandMessage) => void): boolean {
    if (!this.loader || this.disposed) return false;
    if (command.type === "spawn" && command.actorName) this.actorNames.set(command.slotId, command.actorName);
    if (command.type === "despawn") {
      // Native consumers retire before their source ownership is released.
      apply(command);
      this.releaseSlots([command.slotId]);
      return true;
    }
    if (command.type !== "assignMesh" && command.type !== "assignMaterial" && command.type !== "assignParticle") {
      if (isEffectCommand(command)) return this.followEffects(command, apply);
      const waiting = "slotId" in command && command.slotId !== null ? this.slots.get(command.slotId) : undefined;
      if (!waiting?.pending.size) return false;
      waiting.followers.push({ command, apply });
      return true;
    }
    const key = commandKey(command);
    const guids = commandSourceGuids(command);
    const fontModes = commandFontModes(command);
    const representationKey = JSON.stringify([guids, [...fontModes].map(([guid, modes]) => [guid, [...modes].sort()])]);
    const slot = this.slotOf(command.slotId);
    if (command.type === "assignMesh") slot.followers = slot.followers.flatMap((follower) => {
      const later = writeAfterAssignment(follower.command, command);
      return later ? [{ ...follower, command: later }] : [];
    });
    if (command.type === "assignParticle") {
      slot.particleActor = command.actorGuid;
      this.particleSlots.set(command.actorGuid, command.slotId);
    }
    const existing = slot.pending.get(key);
    if (existing && existing.representationKey === representationKey) {
      existing.command = command;
      existing.followers = [];
      return true;
    }
    // The slot already holds exactly these sources and nothing is queued or failed
    // for it, so re-preparing would only reacquire what is held: apply in place.
    if (slot.retained.get(key)?.representationKey === representationKey && !slot.pending.size && !slot.failures.size) {
      try { apply(command); }
      catch (cause) {
        const error = new Error(`Prepared assignment for ${this.actorOf(command.slotId)} failed: ${String(cause)}`, { cause });
        this.slotOf(command.slotId).failures.set(key, error);
        this.onError(error);
      }
      return true;
    }
    if (existing) this.cancel(existing);
    slot.failures.delete(key);
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
    void promise.catch(() => undefined);
    const request: Request = { key, slotId: command.slotId, command, guids, fontModes, representationKey, controller: new AbortController(), promise, resolve, reject, apply, followers: [] };
    slot.pending.set(key, request);
    if (guids.length || fontModes.size) { this.queue.push(request); this.pump(); }
    else { request.preparedRelease = () => undefined; this.publishSlot(command.slotId); }
    return true;
  }

  async whenReady(slotIds?: readonly number[], signal?: AbortSignal): Promise<void> {
    for (;;) {
      signal?.throwIfAborted();
      const slots = slotIds ? slotIds.flatMap((slotId) => this.slots.get(slotId) ?? []) : [...this.slots.values()];
      const [failure] = slots.flatMap((slot) => [...slot.failures.values()]);
      if (failure) throw failure;
      const pending = slots.flatMap((slot) => [...slot.pending.values()]);
      if (!pending.length) return;
      try { await abortable(Promise.all(pending.map((request) => request.promise)), signal); }
      catch {
        signal?.throwIfAborted();
        // A newer assignment or a despawn may supersede this snapshot. The
        // next pass observes its replacement or the persistent failure record.
      }
    }
  }

  pendingSlotIds(): number[] {
    return [...this.slots].filter(([, slot]) => slot.pending.size || slot.failures.size).map(([slotId]) => slotId);
  }

  releaseSlots(slotIds: Iterable<number>): void {
    for (const slotId of slotIds) {
      const slot = this.slots.get(slotId);
      if (!slot) { this.actorNames.delete(slotId); continue; }
      for (const request of [...slot.pending.values()]) this.cancel(request);
      this.slots.delete(slotId);
      if (slot.particleActor !== undefined && this.particleSlots.get(slot.particleActor) === slotId) this.particleSlots.delete(slot.particleActor);
      for (const { release } of slot.retained.values()) this.release(release, slotId);
      this.actorNames.delete(slotId);
    }
    this.pump();
  }

  clear(): void { this.releaseSlots([...this.slots.keys()]); }

  dispose(): void { this.disposed = true; this.clear(); this.loader = null; }

  /** An effect's command waits only for that effect's assignment, whatever else its actor's slot still loads. */
  private followEffects(command: EffectCommand, apply: Follower["apply"]): boolean {
    const slotId = this.particleSlots.get(command.actorGuid);
    const slot = slotId === undefined ? undefined : this.slots.get(slotId);
    if (!slot) return false;
    let waits = false;
    for (const { command: assignment, followers } of slot.pending.values()) {
      if (assignment.type !== "assignParticle" || (command.componentId && command.componentId !== assignment.componentId)) continue;
      followers.push({ command: { ...command, componentId: assignment.componentId }, apply });
      waits = true;
    }
    if (!waits) return false;
    // Sent to every effect of the actor: the ones that do not wait take it now.
    if (!command.componentId && [...slot.retained.keys()].some((key) => key.startsWith("assignParticle:") && !slot.pending.has(key))) apply(command);
    return true;
  }

  /** The name of the actor in a slot, or its class for an unnamed one. */
  actorName(slotId: number): string | undefined { return this.actorNames.get(slotId); }

  private actorOf(slotId: number): string {
    const name = this.actorName(slotId);
    return name ? `actor "${name}"` : "an actor";
  }

  private slotOf(slotId: number): SlotSources {
    let slot = this.slots.get(slotId);
    if (!slot) this.slots.set(slotId, slot = { pending: new Map(), retained: new Map(), failures: new Map(), followers: [] });
    return slot;
  }

  /** True while `request` stands: neither published, cancelled nor superseded. */
  private isPending(request: Request): boolean {
    return this.slots.get(request.slotId)?.pending.get(request.key) === request;
  }

  private cancel(request: Request): void {
    request.controller.abort();
    if (this.isPending(request)) this.slotOf(request.slotId).pending.delete(request.key);
    const index = this.queue.indexOf(request);
    if (index !== -1) this.queue.splice(index, 1);
    if (request.preparedRelease) this.release(request.preparedRelease, request.slotId);
    request.preparedRelease = undefined;
    request.reject(new Error(`Source preparation for slot ${request.slotId} was cancelled`));
  }

  private pump(): void {
    const ready: Request[] = [];
    for (let index = 0; !this.disposed && this.loader && index < this.queue.length;) {
      const request = this.queue[index]!;
      if (request.controller.signal.aborted) { this.queue.splice(index, 1); continue; }
      const load = this.shared.get(request.representationKey);
      if (load) {
        // Its sources are loading or held already: join without a loader call of its own.
        this.queue.splice(index, 1);
        this.join(load, request);
        if (load.release) ready.push(request);
        continue;
      }
      if (this.active >= this.concurrency) { index++; continue; }
      this.queue.splice(index, 1);
      this.active++;
      const started: SharedLoad = { representationKey: request.representationKey, waiting: new Set(), controller: new AbortController(), holders: 0 };
      this.shared.set(request.representationKey, started);
      this.join(started, request);
      void this.prepare(started, request, this.loader);
    }
    for (const request of ready) this.publishSlot(request.slotId);
  }

  /** Adds `request` to `load`; a load already resolved hands it a hold at once. */
  private join(load: SharedLoad, request: Request): void {
    if (load.release) { request.preparedRelease = this.hold(load); return; }
    load.waiting.add(request);
    request.controller.signal.addEventListener("abort", () => {
      load.waiting.delete(request);
      if (load.release || load.waiting.size) return;
      // Off the list before it aborts: a later request must start its own call, not wait for this one to reject.
      if (this.shared.get(load.representationKey) === load) this.shared.delete(load.representationKey);
      load.controller.abort();
    }, { once: true });
  }

  /** One holder's release of a resolved load; the last holder runs the loader's release. */
  private hold(load: SharedLoad): () => void {
    load.holders++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--load.holders > 0) return;
      if (this.shared.get(load.representationKey) === load) this.shared.delete(load.representationKey);
      load.release!();
    };
  }

  private async prepare(load: SharedLoad, first: Request, loader: CommandSourceLoader): Promise<void> {
    let release: (() => void) | undefined;
    try {
      release = await loader(first.guids, {
        slotId: first.slotId, consumer: this.actorOf(first.slotId),
        signal: load.controller.signal,
        fontModes: first.fontModes,
      });
      const members = [...load.waiting].filter((request) =>
        !request.controller.signal.aborted && this.isPending(request));
      load.waiting.clear();
      if (!members.length || this.disposed) {
        if (this.shared.get(load.representationKey) === load) this.shared.delete(load.representationKey);
        return;
      }
      load.release = release;
      release = undefined;
      for (const request of members) request.preparedRelease = this.hold(load);
      for (const slotId of new Set(members.map((request) => request.slotId))) this.publishSlot(slotId);
    } catch (cause) {
      if (this.shared.get(load.representationKey) === load) this.shared.delete(load.representationKey);
      const members = [...load.waiting];
      load.waiting.clear();
      for (const request of members) {
        if (!this.isPending(request)) continue;
        // The loader's own error already says which asset failed, and for which actor (`consumer`).
        this.fail(request, cause instanceof AssetLoadError ? cause
          : new Error(`Assets ${request.guids.join(", ")} for ${this.actorOf(request.slotId)} failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause }));
        // The previous visual stays valid; the slot's other assignments and the commands queued behind it still apply.
        this.publishSlot(request.slotId);
      }
    } finally {
      try { if (release) this.release(release, first.slotId); }
      finally { this.active--; this.pump(); }
    }
  }

  private publishSlot(slotId: number): void {
    const requested = this.slots.get(slotId);
    if (!requested) return;
    for (const request of [...requested.pending.values()]) {
      const release = request.preparedRelease;
      if (!release) return;
      try { request.apply(request.command); }
      catch (cause) {
        this.fail(request, new Error(`Prepared assignment for ${this.actorOf(slotId)} failed: ${String(cause)}`, { cause }));
        continue;
      }
      const slot = this.slotOf(slotId);
      const previous = slot.retained.get(request.key);
      slot.retained.set(request.key, { release, representationKey: request.representationKey });
      request.preparedRelease = undefined;
      slot.pending.delete(request.key);
      try { previous?.release(); }
      catch (error) { this.onError(new Error(`Source cleanup for ${this.actorOf(slotId)} failed: ${String(error)}`, { cause: error })); }
      request.resolve();
      for (const follower of request.followers.splice(0)) follower.apply(follower.command);
    }
    this.flushFollowers(slotId);
  }

  /**
   * One assignment failed, alone: the slot keeps what that one would have replaced, its other assignments still apply
   * in the order they arrived, and the failure stays on record for readiness until the same assignment is sent again.
   */
  private fail(request: Request, error: Error): void {
    const slot = this.slotOf(request.slotId);
    slot.pending.delete(request.key);
    if (request.preparedRelease) this.release(request.preparedRelease, request.slotId);
    request.preparedRelease = undefined;
    slot.failures.set(request.key, error);
    // What waited for it applies to what the slot shows, after everything else it still loads.
    slot.followers.push(...request.followers.splice(0));
    request.reject(error);
    this.onError(error);
  }

  private flushFollowers(slotId: number): void {
    const slot = this.slots.get(slotId);
    if (!slot || slot.pending.size) return;
    for (const { command, apply } of slot.followers.splice(0)) apply(command);
  }

  private release(release: () => void, slotId: number): void {
    try { release(); }
    catch (cause) { this.onError(new Error(`Source cleanup for ${this.actorOf(slotId)} failed: ${String(cause)}`, { cause })); }
  }
}

function commandFontModes(command: Assignment): CommandFontModes {
  const fonts = new Map<string, Set<CommandFontMode>>();
  const add = (guid: string | null, mode: CommandFontMode) => {
    const key = guid ?? "";
    const modes = fonts.get(key) ?? new Set<CommandFontMode>();
    modes.add(mode);
    fonts.set(key, modes);
  };
  if (command.type === "assignMesh") for (const part of [command, ...(command.parts ?? [])]) {
    if (part.text2d) add(part.text2d.fontAssetGuid, part.text2d.renderer);
    const label = "uiControl" in part ? componentTextFont(part.uiControl?.classId, undefined) : null;
    if (label) add(...label);
    // A null 3D font uses the renderer's bundled font, not a project asset.
    if (part.text3d?.fontAssetGuid) add(part.text3d.fontAssetGuid, "facetype");
  }
  return new Map([...fonts].sort(([a], [b]) => a.localeCompare(b)));
}

function isEffectCommand(command: CommandMessage): command is EffectCommand {
  return command.type === "setParticlePlaying" || command.type === "setParticleHidden" || command.type === "emitParticleBurst" ||
    command.type === "setParticleParameter";
}

/** An assignment's place among its slot's: its kind and component. */
function commandKey(command: Assignment): string {
  return `${command.type}:${"componentId" in command ? command.componentId ?? "" : ""}`;
}

/** Typed command fields only; arbitrary strings in gameplay values are not asset references. */
export function commandSourceGuids(command: Assignment): string[] {
  const guids = new Set<string>();
  const add = (guid: unknown) => { if (typeof guid === "string" && guid.trim()) guids.add(guid); };
  if (command.type === "assignMaterial") add(command.materialAssetGuid);
  else if (command.type === "assignParticle") add(command.particleSystemGuid);
  else {
    for (const part of [command, ...(command.parts ?? [])]) {
      // A Sprite made from a Texture (Convert to Sprite) names no asset of its own: its Texture loads.
      if (part.meshAssetGuid) add(spriteValueAssetGuid(part.meshAssetGuid));
      add(part.text2d?.fontAssetGuid);
      add(part.text2d?.materialGuid);
      add(part.text3d?.fontAssetGuid);
      if ("water" in part) add(part.water?.assetGuid);
      if ("landscape" in part) add(part.landscape?.materialGuid);
      if ("foliage" in part) {
        for (const batch of part.foliage?.batches ?? []) { add(batch.modelGuid); add(batch.materialGuid); }
      }
    }
    if (command.overlayPanel) {
      add(command.overlayPanel.source === "texture" ? command.overlayPanel.textureGuid : command.overlayPanel.materialGuid);
    }
    for (const guid of Object.values(command.skybox?.faces ?? {})) add(guid);
  }
  return [...guids].sort();
}

function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new Error("Source preparation was cancelled"));
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
