import { PLAY_FRAME_PACING, PLAY_FRAME_PHASE, type CommandMessage, type FramePacing, type FramePhase, type GameSessionMode } from "@haptic/bridge";
import {
  PLAY_FRAME_CAP_DISPLAY,
  type ScalabilityRequest,
  type ScalabilitySession,
} from "@haptic/core";
import {
  ALLOCATION_REPORT_MS,
  AllocationAccount,
  CollectionCounter,
  formatCollections,
  createCommandRegistry,
  createUserCommand,
  formatAllocationReport,
  isReservedConsoleCommandName,
  matchCommandName,
  parseCommandArgs,
  tokenize,
  tokenizeCommand,
  type CommandRegistry,
  type CommandResult,
  type ConsoleCommandHost,
  type RegisteredCommand,
  type UserCommandDef,
} from "@haptic/debugger";
import { Actor, type DebugInspectSnapshot, type World } from "@haptic/object-model";
import { assetLoadError, type RuntimeAssetPreloads } from "./asset-preloads";
import type { AudioParticleEmitter } from "./audio-particle-emitter";
import type { BehaviourTreeRuntime } from "./behaviour-tree-runtime";
import { formatDumpActors, formatInspectActor } from "./console-inspect";
import type { LogRingBuffer } from "./log-ring";
import { formatObjectLifetimeStats, type RuntimeObjectLifetime } from "./object-lifetime";
import type { RuntimeNavigation } from "./runtime-navigation";
import type { RuntimePhysicsWorlds } from "./runtime-physics-worlds";
import type { SceneRealizer } from "./scene-realizer";
import type { ScriptHost } from "./script-host";
import type { SnapshotPublisher } from "./snapshot-publisher";
import type { TickPipeline } from "./tick-pipeline";

/** The refusal both execution paths return once the session stopped. */
const SESSION_ENDED = "The runtime session has ended";

/** What the console calls an actor, and finds it by: its name, or its class where it has none. */
function actorConsoleName(actor: Actor): string {
  const name = actor.getVariable("name");
  return typeof name === "string" && name.length > 0 ? name : actor.classId;
}

interface RuntimeConsoleOptions {
  /** When false, debug-tier commands are stripped. */
  includeDebug: boolean;
  /** User commands acquire their Class asset on demand before they run. */
  demandAssetCatalog: boolean;
}

interface RuntimeConsoleHost {
  world(): World;
  stopped(): boolean;
  sessionMode(): GameSessionMode;
  /** The asset guid of a Class, when known. */
  classAssetGuid(classId: string): string | undefined;
  scriptHost(): Pick<ScriptHost, "invokeCommand" | "invokeCommandAsync">;
  assetPreloads(): Pick<RuntimeAssetPreloads, "getState" | "acquire" | "release">;
  sceneRealizer(): Pick<SceneRealizer, "change">;
  scalability(): Pick<ScalabilitySession, "executeQuality" | "executeAntiAliasingMethod" | "executeWaterStyle" | "requested" | "frameCapAutomatic" | "resetFrameCap">;
  requestScalability(request: ScalabilityRequest): void;
  physics(): Pick<RuntimePhysicsWorlds, "setShowCollision" | "main" | "syncLayers" | "emitDebugColliders">;
  navigation(): Pick<RuntimeNavigation, "setShowNav" | "setShowPathfinding" | "setShowNavAgent">;
  behaviourTrees(): Pick<BehaviourTreeRuntime, "setDebug">;
  audioParticles(): Pick<AudioParticleEmitter, "stopAudio" | "stopParticles">;
  ticks(): Pick<TickPipeline, "processing" | "startTrace" | "finalizeTrace">;
  snapshots(): Pick<SnapshotPublisher, "publish">;
  /** The driver's log ring, which `emit()` and every log line write. */
  logs(): Pick<LogRingBuffer, "entries">;
  inspectWorld(): DebugInspectSnapshot;
  actorSlot(actor: Actor): number | undefined;
  possessCamera(actor: Actor): void;
  stop(): void;
  pause(): void;
  resume(): void;
  tick(): void;
  /** Whether the user pause reason is held, or will be once the running tick ends. */
  userPaused(): boolean;
  /** Scripts a breakpoint or a released pause let go on stop at this pause. */
  holdScripts(): void;
  timeDilation(): number;
  setTimeDilation(rate: number): void;
  objectLifetime(): Pick<RuntimeObjectLifetime, "request" | "lastPass" | "collector">;
  emit(command: CommandMessage): void;
  /** The session's master volume over the Audio Mixer's (`RuntimeVoices.globalVolume`). */
  globalVolume(): number | null;
}

/**
 * The Play console host on the driver side: the command registry (builtins
 * and user commands), user command Class bindings with on-demand asset
 * preparation and the session-lifetime abort signal, the `ConsoleCommandHost`
 * adapter that runs builtins against driver subsystems, and console actor lookup. Parsing, dispatch and builtin handlers live in
 * `@haptic/debugger`. The driver keeps the log ring and time dilation,
 * and calls `stop()` explicitly in Stop. It is not a registered subsystem.
 */
export class RuntimeConsole {
  private readonly commands: CommandRegistry;
  private readonly commandClasses = new Map<string, { classId: string; assetGuid: string }>();
  private readonly lifetime = new AbortController();
  private readonly demandAssetCatalog: boolean;
  private flushingActors = false;
  /** `framephase`: the phase asked for this session; null: Play's own. */
  private framePhase: FramePhase | null = null;
  /** `framepacing`: the pacing asked for this session; null: Play's own. */
  private framePacing: FramePacing | null = null;
  /** `gpuload` and `framesinflight`: what was asked for this session, which starts with no load and the Engine's own limit. */
  private gpuLoad = 0;
  private framesInFlight: "off" | 2 | 3 = 2;
  private readonly host: RuntimeConsoleHost;

  constructor(options: RuntimeConsoleOptions, host: RuntimeConsoleHost) {
    this.commands = createCommandRegistry({ includeDebug: options.includeDebug });
    this.demandAssetCatalog = options.demandAssetCatalog;
    this.host = host;
  }

  /** Runs a command now; after Stop it refuses, like `executeAsync`. */
  execute(command: string): { success: boolean; output: string } {
    if (this.host.stopped()) return { success: false, output: SESSION_ENDED };
    const { name } = matchCommandName(tokenize(command.trim()), new Set(this.commands.list().map(entry => entry.name.toLowerCase())));
    const user = this.commandClasses.get(name);
    if (this.demandAssetCatalog && user && this.host.assetPreloads().getState(user.assetGuid) !== "ready") {
      return { success: false, output: `Command ${name} is not prepared; use executeConsoleCommandAsync` };
    }
    return this.commands.execute(command, this.commandHost());
  }

  async executeAsync(command: string): Promise<CommandResult> {
    if (this.host.stopped()) return { success: false, output: SESSION_ENDED };
    const { name, rest } = matchCommandName(tokenizeCommand(command.trim()), new Set(this.commands.list().map(entry => entry.name.toLowerCase())));
    const user = this.commandClasses.get(name);
    if (!user) return this.execute(command);
    const definition = this.commands.get(name);
    if (!definition) return { success: false, output: `Unknown command: ${name}` };
    const parsed = parseCommandArgs(rest, definition.parameters);
    if (!parsed.ok) return { success: false, output: parsed.output };
    let preloadId = "";
    try {
      if (this.demandAssetCatalog) {
        const result = await this.host.assetPreloads().acquire([user.assetGuid], `Console Command ${name}`);
        if (!result.success) return { success: false, output: `Command ${name}: ${assetLoadError(result, "loaded", `Class ${user.classId}`).message}` };
        preloadId = result.preloadId;
      }
      this.lifetime.signal.throwIfAborted();
      return await this.host.scriptHost().invokeCommandAsync(user.classId, parsed.args, this.lifetime.signal);
    } catch (error) {
      return { success: false, output: `Command ${name}: ${error instanceof Error ? error.message : String(error)}` };
    } finally {
      if (preloadId) this.host.assetPreloads().release(preloadId);
    }
  }

  private register(def: UserCommandDef): void {
    this.commands.register(createUserCommand(def));
  }

  bind(def: Omit<UserCommandDef, "run"> & { classId: string }): void {
    if (isReservedConsoleCommandName(def.name.toLowerCase())) return;
    const guid = this.host.classAssetGuid(def.classId);
    if (guid) this.commandClasses.set(def.name.toLowerCase(), { classId: def.classId, assetGuid: guid });
    this.register({
      ...def,
      run: (args) => this.host.scriptHost().invokeCommand(def.classId, args),
    });
  }

  list(): readonly RegisteredCommand[] {
    return this.commands.list();
  }

  /** Stop: end the session lifetime, cancelling pending user command preparation. */
  stop(): void {
    this.collectionCounter?.stop();
    this.stopAllocationAccount?.();
    this.lifetime.abort(new Error(SESSION_ENDED));
  }

  private stopAllocationAccount: (() => void) | null = null;

  /** `allocations`: the host accounts for the page, and a worker, which is a thread of its own, for itself. */
  private accountAllocations(enabled: boolean): void {
    this.stopAllocationAccount?.();
    this.stopAllocationAccount = null;
    this.host.emit({ type: "setAllocationAccountDebug", enabled });
    if (!enabled || "document" in globalThis) return;
    const account = new AllocationAccount(), collections = new CollectionCounter(), startedAt = performance.now();
    const timer = setInterval(() => this.host.emit({
      type: "allocationReport",
      text: `${formatAllocationReport("worker", account.report())}\n${formatCollections("worker", collections.read(), (performance.now() - startedAt) / 1000)}`,
    }), ALLOCATION_REPORT_MS);
    this.stopAllocationAccount = () => {
      clearInterval(timer);
      account.stop();
      collections.stop();
    };
  }

  private collectionCounter: CollectionCounter | null = null;

  /** `collections`: as `accountAllocations`, each thread for itself. */
  private countCollections(enabled: boolean): void {
    this.collectionCounter?.stop();
    this.collectionCounter = null;
    this.host.emit({ type: "setCollectionCountDebug", enabled });
    if (!enabled || "document" in globalThis) return;
    const counter = new CollectionCounter((counts) => this.host.emit({ type: "collectionCount", counts }));
    this.collectionCounter = counter;
    this.host.emit({ type: "collectionCount", counts: counter.read() });
  }

  private commandHost(): ConsoleCommandHost {
    const host = this.host;
    return {
      changeScene: (scene) => host.sceneRealizer().change(scene),
      quality: (group, choice, value) => host.scalability().executeQuality(group, choice, value),
      antiAliasingMethod: (method) => host.scalability().executeAntiAliasingMethod(method),
      waterStyle: (style) => host.scalability().executeWaterStyle(style),
      setLightsDebug: (enabled) => host.emit({ type: "setLightsDebug", enabled }),
      setShowOcclusion: (enabled) => host.emit({ type: "setOcclusionDebug", show: Boolean(enabled) }),
      setFreezeOcclusion: (enabled) => host.emit({ type: "setOcclusionDebug", freeze: Boolean(enabled) }),
      setPostProcessing: (enabled) => host.emit({ type: "setPostProcessingDebug", enabled: Boolean(enabled) }),
      setRenderTargetCaptures: (enabled) => host.emit({ type: "setRenderTargetCapturesDebug", enabled: Boolean(enabled) }),
      setWaterDebug: (part, enabled) => host.emit({ type: "setWaterDebug", part, enabled: Boolean(enabled) }),
      setWorldDebug: (part, enabled) => host.emit({ type: "setWorldDebug", part, enabled: Boolean(enabled) }),
      setGpuDebug: (part, enabled) => host.emit({ type: "setGpuDebug", part, enabled: Boolean(enabled) }),
      setShadowDebug: (part, enabled) => host.emit({ type: "setShadowDebug", part, enabled: Boolean(enabled) }),
      setDiscardSamples: (enabled) => host.emit({ type: "setDiscardSamplesDebug", enabled: Boolean(enabled) }),
      setHoldFrames: (enabled) => host.emit({ type: "setHoldFramesDebug", enabled: Boolean(enabled) }),
      setAllocationAccount: (enabled) => this.accountAllocations(Boolean(enabled)),
      nudgeCollections: () => host.emit({ type: "nudgeCollectionsDebug" }),
      setCollectionCount: (enabled) => this.countCollections(Boolean(enabled)),
      setSceneLayers: (enabled) => host.emit({ type: "setSceneLayersDebug", enabled: Boolean(enabled) }),
      setLayerDebug: (part, enabled) => host.emit({ type: "setLayerDebug", part, enabled: Boolean(enabled) }),
      setFsrOutput: (output) => host.emit({ type: "setFsrDebug", output }),
      resetRendering: (what) => host.emit({ type: "resetRenderingDebug", what }),
      setGpuBusyProbe: (enabled) => host.emit({ type: "setGpuBusyProbeDebug", enabled: Boolean(enabled) }),
      setGpuProbe: (action) => host.emit({ type: "setGpuProbeDebug", action }),
      setGpuLoad: (units) => {
        this.gpuLoad = units;
        host.emit({ type: "setGpuLoadDebug", units });
      },
      getGpuLoad: () => this.gpuLoad,
      setFramePhase: (phase) => {
        this.framePhase = phase;
        host.emit({ type: "setFramePhaseDebug", phase });
      },
      getFramePhase: () => this.framePhase ?? PLAY_FRAME_PHASE,
      setFramePacing: (pacing) => {
        this.framePacing = pacing;
        host.emit({ type: "setFramePacingDebug", pacing });
      },
      getFramePacing: () => this.framePacing ?? PLAY_FRAME_PACING,
      setFramesInFlight: (mode) => {
        this.framesInFlight = mode;
        host.emit({ type: "setFramesInFlightDebug", mode });
      },
      getFramesInFlight: () => this.framesInFlight,
      setPreserveDrawingBuffer: (enabled) => host.emit({ type: "setPreserveDrawingBufferDebug", enabled: Boolean(enabled) }),
      resetFrameCap: () => host.scalability().resetFrameCap(),
      setFrameCap: (fps) => {
        // 0, or anything that is not a positive number, follows the display.
        host.requestScalability({ kind: "patch", frameCap: Number.isFinite(fps) && fps > 0 ? fps : PLAY_FRAME_CAP_DISPLAY });
      },
      getFrameCap: () => host.scalability().requested.frameCap,
      isFrameCapAutomatic: () => host.scalability().frameCapAutomatic,
      setVolume: (volume) => host.emit({ type: "setGlobalVolume", volume }),
      getVolume: () => host.globalVolume(),
      quit: () => {
        host.stop();
        // The host cannot see the runtime stop itself; it ends its session on this.
        host.emit({ type: "sessionEnded" });
      },
      setShowFps: (enabled) => {
        host.emit({ type: "setShowFps", enabled: Boolean(enabled) });
      },
      setStat: (name, enabled) => {
        if (enabled) host.emit({ type: "setShowFps", enabled: true });
        host.emit({ type: "setStat", name, enabled: Boolean(enabled) });
      },
      setShowCollision: (enabled) => host.physics().setShowCollision(enabled),
      setShowBounds: (enabled) => {
        host.emit({ type: "setShowBounds", enabled: Boolean(enabled) });
      },
      setWireframe: (enabled) => {
        host.emit({ type: "setWireframe", enabled: Boolean(enabled) });
      },
      setShowNav: (enabled) => host.navigation().setShowNav(enabled),
      setShowPathfinding: (enabled) => host.navigation().setShowPathfinding(enabled),
      setShowNavAgent: (enabled) => host.navigation().setShowNavAgent(enabled),
      setBehaviourTreeDebug: (enabled) => host.behaviourTrees().setDebug(enabled),
      setShowAudioDebug: (enabled) => {
        host.emit({ type: "setShowAudioDebug", enabled: Boolean(enabled) });
      },
      dumpActors: () => formatDumpActors(host.inspectWorld()),
      inspectActor: (query) => {
        const snapshot = host.inspectWorld();
        // A Play Inspector selection names any object by its id; a typed name resolves as possess does.
        const byId = formatInspectActor(snapshot, query.trim());
        if (byId !== undefined) return { success: true, output: byId };
        const target = this.resolveActor(query);
        if (!(target instanceof Actor)) return target;
        const shown = formatInspectActor(snapshot, target.guid);
        return shown === undefined ? { success: false, output: `actor '${query}' has no inspect snapshot` } : { success: true, output: shown };
      },
      possessActorCamera: (query) => {
        const target = this.resolveActor(query);
        if (!(target instanceof Actor)) return target;
        if (!target.components.some((component) =>
          component.classId === "CameraComponent" && !component.destroyed,
        ) || host.actorSlot(target) === undefined) {
          return { success: false, output: `actor '${query}' has no live camera` };
        }
        host.emit({ type: "setFreeCam", enabled: false });
        host.possessCamera(target);
        return { success: true, output: `possessed ${this.actorLabel(target)}` };
      },
      destroyActor: (query) => {
        const target = this.resolveActor(query);
        if (!(target instanceof Actor)) return target;
        const label = this.actorLabel(target);
        host.audioParticles().stopAudio(target);
        host.audioParticles().stopParticles(target);
        host.world().destroyActor(target.guid);
        if (!host.ticks().processing && !this.flushingActors) {
          this.flushingActors = true;
          try {
            const world = host.world();
            world.flushPending();
            host.physics().main.syncFromWorld(world);
            host.physics().syncLayers();
            host.snapshots().publish();
            host.physics().emitDebugColliders();
          } finally {
            this.flushingActors = false;
          }
        }
        return { success: true, output: `destroyed ${label}` };
      },
      setFreeCam: (enabled) => {
        host.emit({ type: "setFreeCam", enabled: Boolean(enabled) });
      },
      // `sessionPaused` tells of the user's pause alone: the host holds a hidden page's pause itself.
      pause: () => {
        host.holdScripts();
        host.pause();
        host.emit({ type: "sessionPaused", paused: host.userPaused() });
      },
      resume: () => {
        host.resume();
        host.emit({ type: "sessionPaused", paused: host.userPaused() });
      },
      // One tick, then paused, from a running game too.
      step: () => {
        const wasPaused = host.userPaused();
        host.resume();
        host.tick();
        host.pause();
        if (!wasPaused) host.emit({ type: "sessionPaused", paused: host.userPaused() });
      },
      setTimeDilation: (rate) => {
        host.setTimeDilation(Number(rate));
      },
      getTimeDilation: () => host.timeDilation(),
      collectGarbage: () => host.objectLifetime().request(),
      garbageStats: () => {
        const lifetime = host.objectLifetime();
        return formatObjectLifetimeStats(lifetime.collector.size, lifetime.lastPass);
      },
      dumpLog: () =>
        host.logs()
          .entries()
          .map((entry) => entry.message)
          .join("\n"),
      startSnapshot: () => {
        if (host.sessionMode() === "simulate") return { success: false, output: "Use Play or Preview Build to record diagnostics." };
        return host.ticks().startTrace();
      },
      stopSnapshot: () => host.ticks().finalizeTrace() ? undefined : { success: false, output: "no snapshot is recording" },
    };
  }

  /** The actor in a result line: its name, with its guid where another live actor has the same one (as in the Outliner). */
  private actorLabel(actor: Actor): string {
    const name = actorConsoleName(actor);
    const shared = this.host.world().getActors().some((other) => other !== actor && !other.destroyed && actorConsoleName(other) === name);
    return shared ? `${name} (${actor.guid})` : name;
  }

  private resolveActor(query: string): Actor | CommandResult {
    const key = query.trim();
    if (!key) return { success: false, output: "an actor GUID or unique exact name is required" };
    const actors = this.host.world().getActors().filter((actor) => !actor.destroyed);
    const byGuid = actors.find((actor) => actor.guid === key);
    if (byGuid) return byGuid;
    const matches = actors.filter((actor) => actorConsoleName(actor) === key);
    if (matches.length === 1) return matches[0]!;
    return {
      success: false,
      output: matches.length > 1
        ? `actor name '${key}' is ambiguous; use its GUID`
        : `no live actor matches '${key}'`,
    };
  }
}
