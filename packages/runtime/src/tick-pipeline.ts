import type { CommandMessage, DiagnosticOperationRequest, DiagnosticOperationResult, GameSessionMode, RuntimeLiveCounts } from "@haptic/bridge";
import {
  TICK_TIMING_PHASES,
  TraceRecorder,
  isInfiniteLoopError,
  shouldEmitStatsCommand,
  type CommandResult,
  type TraceFrame,
  type TickTimingPhase,
  type TracePayload,
} from "@haptic/debugger";
import type { RawInputEvent } from "@haptic/input";
import { createWorldSnapshot, stringifyWorldSnapshot, type World } from "@haptic/object-model";
import type { LogRingBuffer, LogSeverity } from "./log-ring";
import { RuntimeDiagnosticRecorder } from "./runtime-diagnostic-recorder";
import type { ScriptCostMeter } from "./script-cost-meter";
import type { SnapshotPublisher } from "./snapshot-publisher";

/** Accumulator slack: a frame that owes a whole step to within rounding runs it, so equal real time runs equal steps. */
const PHYSICS_STEP_EPSILON_SECONDS = 1e-9;
const PHYSICS_PHASE = TICK_TIMING_PHASES.indexOf("physics");

interface TickPipelineHost {
  /** Running, not paused, outside a Save Game boundary and no blocking stream load. */
  canTick(): boolean;
  /** Running, not paused and no blocking stream load. */
  canAdvance(): boolean;
  paused(): boolean;
  /** A tick threw before it published: what waits for its pose goes on without it. */
  tickAborted(): void;
  stopped(): boolean;
  /** The tick's phases, in order; the driver stays their orchestrator. */
  runTick(): void;
  /** Apply pause changes requested while the tick ran. */
  settlePauseChanges(): void;
  /** The frame id after the completed tick's increment. */
  frameId(): number;
  liveActors(): number;
  /** What the session holds, read when a `stats` command is sent. */
  liveCounts?(): RuntimeLiveCounts;
  /** Collectable objects alive now, and the last collection pass's milliseconds (null before the first). */
  objectLifetime(): { collectable: number; lastPassMs: number | null };
  /** What Persistent State keeps, in bytes. */
  keptSceneBytes(): number;
  /** Behaviour tree, voice, sprite clip and Animation Graph state each trace frame records for the Trace viewer. */
  traceState(): Required<Pick<TraceFrame, "bt" | "audio" | "sprites" | "animGraphs">>;
  reportLog(message: string, severity: LogSeverity, category: string): void;
  emit(command: CommandMessage): void;
  /** Times the scripts' entry points with `meter` while a profile records; null stops. */
  meterScripts(meter: ScriptCostMeter | null): void;
}

interface TickPipelineOptions {
  /** The fixed physics step, 1 / Physics Rate. */
  dt: number;
  /** Max Physics Steps per Frame: a frame's real time past this many fixed steps is dropped (the frame clamp). */
  maxPhysicsStepsPerFrame: number;
  seed: number;
  generation: number;
  mode: GameSessionMode;
  diagnosticsEnabled: boolean;
  traceByteBudget?: number;
}

/** What a host passes with one frame (`TickPipeline.frame`). */
export interface FrameOptions {
  /**
   * The epoch milliseconds this frame stands for (`performance.timeOrigin` plus the host's frame clock): its pose
   * carries it as `SnapshotHeader.poseTimeMs`. Absent, the last frame's time plus this frame's delta.
   */
  frameTimeMs?: number;
  /**
   * Run exactly this many physics steps, bypassing the physics accumulator (trace replay). Absent, the accumulator
   * decides from the frame's real delta.
   */
  physicsSteps?: number;
  /**
   * With `physicsSteps`: the display interpolation share this frame shows (trace replay), 0 to 1. Absent, a forced
   * count shows the latest step (1).
   */
  physicsAlpha?: number;
}

/**
 * The frame's bookkeeping around the driver's phase list: the frame gate and reentrancy flag, the frame clamp, the
 * physics accumulator that sets each frame's fixed physics steps, script and physics phase timing, per-frame profile
 * samples, the throttled `stats` command, trace frames and the diagnostic recorder. The driver keeps the phase order
 * inside `runTick` and calls back at its fixed points.
 *
 * Game logic runs once per frame with that frame's delta; physics runs `takePhysicsSteps()` fixed steps inside it.
 * `tick()` (Step, tests) is one frame of exactly the fixed step with exactly one physics step.
 */
export class TickPipeline {
  /** Real seconds owed to physics: fed by each frame's clamped delta, drained a fixed step per physics step. */
  private physicsAccumulator = 0;
  /** The host clock of the last frame, in epoch milliseconds; advanced by the delta when a host passes none. */
  private clockMs = 0;
  private _framePoseTimeMs = 0;
  /** The running (or last) frame's clamped real delta, undilated. */
  private _frameDeltaSeconds = 0;
  /** The running (or last) frame's whole real length, before the clamp. */
  private _frameRealSeconds = 0;
  /** The running frame's forced physics step count, or -1 when the accumulator decides. */
  private forcedPhysicsSteps = -1;
  /** The running frame's forced interpolation share (with a forced step count). */
  private forcedPhysicsAlpha = 1;
  /** The share of a fixed step the running (or last) frame's display interpolation shows. */
  private _physicsAlpha = 1;
  /** Physics steps the running frame took; -1 until its physics phase asks. */
  private framePhysicsSteps = -1;
  private elapsedReset = false;
  private _processing = false;
  private phaseMark = 0;
  private currentTimingPhase: number = -1;
  /** This tick's milliseconds per `TICK_TIMING_PHASES` entry. */
  private readonly phaseMs = new Float64Array(TICK_TIMING_PHASES.length);
  private readonly _lastPhaseMs = new Float64Array(TICK_TIMING_PHASES.length);
  private _lastScriptMs = 0;
  private _lastPhysicsMs = 0;
  /**
   * Each phase's milliseconds summed over the ticks timed since the last `stats` command, and those ticks: the command
   * reports their mean. A browser that steps its clock in whole milliseconds (WebKit outside cross-origin isolation)
   * times each tick as a whole number of them; the mean of many such readings converges on the real time.
   */
  private readonly statsPhaseSums = new Float64Array(TICK_TIMING_PHASES.length);
  private statsTicks = 0;
  /** The slowest of those ticks, by script and physics together. */
  private readonly statsWorst = { scriptMs: 0, physicsMs: 0 };
  /** Physics steps run by the ticks since the last `stats` command, for its steps per second and time per step. */
  private statsSteps = 0;
  /** Publish time spent in the current tick while a profile records. */
  private profilePublishMs = 0;
  private lastStatsEmitMs: number | null = null;
  private prints: Array<{ message: string; key: string }> = [];
  private readonly trace: TraceRecorder;
  private _lastTrace: TracePayload | null = null;
  private diagnosticRecorder: RuntimeDiagnosticRecorder | null = null;
  private readonly world: World;
  private readonly snapshots: SnapshotPublisher;
  private readonly logs: LogRingBuffer;
  private readonly host: TickPipelineHost;
  private readonly options: TickPipelineOptions;
  private readonly now: () => number;

  constructor(
    world: World,
    snapshots: SnapshotPublisher,
    logs: LogRingBuffer,
    host: TickPipelineHost,
    options: TickPipelineOptions,
    now: () => number,
  ) {
    this.world = world;
    this.snapshots = snapshots;
    this.logs = logs;
    this.host = host;
    this.options = options;
    this.now = now;
    this.trace = new TraceRecorder({ byteBudget: options.traceByteBudget });
  }

  /** A frame is running; pause changes and some component writes wait for its end. */
  get processing(): boolean { return this._processing; }
  /** Every timed phase but physics. */
  get lastScriptMs(): number { return this._lastScriptMs; }
  get lastPhysicsMs(): number { return this._lastPhysicsMs; }
  get recorder(): RuntimeDiagnosticRecorder | null { return this.diagnosticRecorder; }
  get lastTrace(): TracePayload | null { return this._lastTrace; }
  /**
   * The pose time the running frame's state will stand for (`SnapshotHeader.poseTimeMs`), for what a frame sends
   * beside its pose; 0 outside `frame()` (a Step, a load), whose writes show at once.
   */
  get framePoseTimeMs(): number { return this._framePoseTimeMs; }
  /** The running (or last) frame's real delta after the clamp, before time dilation. */
  get frameDeltaSeconds(): number { return this._frameDeltaSeconds; }
  /** The running (or last) frame's whole real length, for what follows real time: the clamp cuts only game time. */
  get frameRealSeconds(): number { return this._frameRealSeconds; }
  /**
   * The display interpolation share for the running frame, set when its physics phase takes its steps: the real time
   * the accumulator still holds over the fixed step (0 shows the previous step's pose, 1 the latest). A forced step
   * count (`tick()`, Step) shows the latest step, so a stepped pose is the true pose; trace replay forces the
   * recorded share.
   */
  get physicsAlpha(): number { return this._physicsAlpha; }
  /** The longest frame delta: Max Physics Steps per Frame fixed steps. */
  get maxFrameDeltaSeconds(): number { return this.options.maxPhysicsStepsPerFrame * this.options.dt; }

  /** One frame of exactly the fixed step with exactly one physics step: Step, the console and deterministic tests. */
  tick(): void {
    this.runFrame(this.options.dt, this.options.dt, 1, 1);
  }

  /**
   * One frame of game logic for `realDeltaSeconds` of host time: the delta is clamped to `maxFrameDeltaSeconds`
   * (the rest is dropped, as physics drops it), scripts see it times the time dilation, and the physics phase runs
   * the fixed steps the accumulated real time owes. A frame whose delta is owed nothing runs no physics step. The
   * frame's snapshot carries `options.frameTimeMs` as its pose time.
   */
  frame(realDeltaSeconds: number, options: FrameOptions = {}): void {
    if (!this.host.canAdvance()) return;
    let delta = Number.isFinite(realDeltaSeconds) ? Math.max(0, realDeltaSeconds) : 0;
    const frameTimeMs = options.frameTimeMs;
    this.clockMs = frameTimeMs !== undefined && Number.isFinite(frameTimeMs) ? frameTimeMs : this.clockMs + delta * 1000;
    if (this.elapsedReset) { this.elapsedReset = false; delta = 0; }
    const real = delta;
    delta = Math.min(delta, this.maxFrameDeltaSeconds);
    this.snapshots.setPoseTime(this.clockMs);
    if (this.host.stopped()) return;
    const steps = options.physicsSteps;
    const alpha = options.physicsAlpha;
    this._framePoseTimeMs = this.clockMs;
    try {
      this.runFrame(delta, real, steps !== undefined && Number.isInteger(steps) && steps >= 0 ? steps : -1,
        alpha !== undefined && Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1);
    } finally {
      this._framePoseTimeMs = 0;
    }
  }

  /**
   * The physics phase's fixed step count for the running frame, asked once per frame by the physics phase (only
   * frames whose physics may run feed the accumulator: not game-paused, the Scene ticking). A forced count bypasses
   * the accumulator; otherwise the frame's delta joins it and every whole fixed step it holds runs, at most
   * Max Physics Steps per Frame, the excess over that cap dropped.
   */
  takePhysicsSteps(): number {
    if (this.framePhysicsSteps >= 0) return 0;
    if (this.forcedPhysicsSteps >= 0) {
      this.framePhysicsSteps = this.forcedPhysicsSteps;
      this._physicsAlpha = this.forcedPhysicsAlpha;
      return this.framePhysicsSteps;
    }
    const step = this.options.dt;
    this.physicsAccumulator += this._frameDeltaSeconds;
    const owed = Math.floor((this.physicsAccumulator + PHYSICS_STEP_EPSILON_SECONDS) / step);
    const steps = Math.min(owed, this.options.maxPhysicsStepsPerFrame);
    this.physicsAccumulator = Math.max(0, this.physicsAccumulator - steps * step);
    if (owed > steps) this.physicsAccumulator = 0;
    this.framePhysicsSteps = steps;
    this._physicsAlpha = Math.min(1, this.physicsAccumulator / step);
    return steps;
  }

  /** Drop accumulated physics time (pause changes, a settled blocking stream load). */
  resetAccumulator(): void { this.physicsAccumulator = 0; }

  /** The next `frame()` ignores its delta (time spent paused). */
  discardNextElapsed(): void { this.elapsedReset = true; }

  private runFrame(deltaSeconds: number, realSeconds: number, forcedPhysicsSteps: number, forcedPhysicsAlpha: number): void {
    if (!this.host.canTick() || this._processing) return;
    this._processing = true;
    this._frameDeltaSeconds = deltaSeconds;
    this._frameRealSeconds = realSeconds;
    this.forcedPhysicsSteps = forcedPhysicsSteps;
    this.forcedPhysicsAlpha = forcedPhysicsAlpha;
    this.framePhysicsSteps = -1;
    const profiling = this.diagnosticRecorder?.recording === true;
    const profileStarted = profiling ? this.now() : 0;
    const previousTick = profiling ? this.world.clock.tickIndex : 0;
    if (profiling) this.profilePublishMs = 0;
    try {
      this.host.runTick();
    } catch (error) {
      this.host.tickAborted();
      // Animation and other script phases also abort via the already-reported
      // loop sentinel; keep it inside the runtime boundary, like Actor ticks.
      if (!isInfiniteLoopError(error)) throw error;
      // No frame ended to take the tick's prints; a loop in every tick must not pile them up.
      if (!this.trace.isRecording) this.prints = [];
    } finally {
      this._processing = false;
      if (profiling && this.world.clock.tickIndex > previousTick) this.diagnosticRecorder?.record(this.world.clock.tickIndex,
        this.now() - profileStarted, this._lastPhaseMs, this.profilePublishMs);
      this.host.settlePauseChanges();
    }
  }

  /** Start of the tick's timed phases. */
  beginPhaseTiming(): void {
    this.phaseMs.fill(0);
    this.currentTimingPhase = -1;
    this.phaseMark = this.now();
  }

  /** Phase boundary (the World's phases, then the scene systems): time since the last mark counts toward the phase it closes. */
  markPhase(phase: TickTimingPhase): void {
    const now = this.now();
    this.closeTimingPhase(now);
    this.currentTimingPhase = TICK_TIMING_PHASES.indexOf(phase);
    this.phaseMark = now;
  }

  /** End of the timed phases: the tick's phase, script and physics milliseconds become the latest. */
  closePhaseTiming(): void {
    this.closeTimingPhase(this.now());
    this.currentTimingPhase = -1;
    this._lastPhaseMs.set(this.phaseMs);
    this._lastScriptMs = scriptPhasesMs(this.phaseMs);
    this._lastPhysicsMs = this.phaseMs[PHYSICS_PHASE]!;
    for (let index = 0; index < this.phaseMs.length; index++) this.statsPhaseSums[index]! += this.phaseMs[index]!;
    this.statsTicks += 1;
    if (this._lastScriptMs + this._lastPhysicsMs > this.statsWorst.scriptMs + this.statsWorst.physicsMs) {
      this.statsWorst.scriptMs = this._lastScriptMs;
      this.statsWorst.physicsMs = this._lastPhysicsMs;
    }
    this.statsSteps += Math.max(0, this.framePhysicsSteps);
  }

  /** Snapshot publish time counted toward the tick's profile sample. */
  profilePublish(milliseconds: number): void { this.profilePublishMs += milliseconds; }

  recordPrint(print: { message: string; key: string }): void { this.prints.push(print); }

  /**
   * After the tick's publish point: the throttled `stats` command, then the
   * trace frame. `timeDilation` is the one captured when the tick began. The
   * command's timings are means over the ticks and publishes since the last
   * one; the trace frame keeps this tick's own.
   */
  finishTick(completedFrameId: number, pending: readonly RawInputEvent[], timeDilation: number): void {
    const statsNow = this.now();
    if (shouldEmitStatsCommand(statsNow, this.lastStatsEmitMs)) {
      const windowMs = this.lastStatsEmitMs === null ? 0 : statsNow - this.lastStatsEmitMs;
      this.lastStatsEmitMs = statsNow;
      const ticks = this.statsTicks;
      const steps = this.statsSteps;
      this.statsSteps = 0;
      const phaseMs = this.takeStatsPhaseMeans();
      const worstTick = { ...this.statsWorst };
      this.statsWorst.scriptMs = this.statsWorst.physicsMs = 0;
      this.host.emit({
        type: "stats",
        frameId: this.host.frameId(),
        tickIndex: this.world.clock.tickIndex,
        scriptMs: scriptPhasesMs(phaseMs),
        physicsMs: phaseMs[PHYSICS_PHASE]!,
        // Logic runs once per frame and physics at its fixed rate: their rates and costs are reported apart.
        ...(windowMs > 0 ? { framesPerSecond: ticks * 1000 / windowMs, physicsStepsPerSecond: steps * 1000 / windowMs } : {}),
        ...(steps > 0 ? { physicsStepMs: phaseMs[PHYSICS_PHASE]! * ticks / steps } : {}),
        phaseMs,
        worstTick,
        publishMs: this.snapshots.takeMeanPublishMs(),
        ...(this.snapshots.verification ? { snapshotMismatches: this.snapshots.verification.mismatches } : {}),
        liveActors: this.host.liveActors(),
        ...(this.host.liveCounts ? { live: this.host.liveCounts() } : {}),
        ...this.objectLifetimeStats(),
        ...(this.host.keptSceneBytes() > 0 ? { keptSceneBytes: this.host.keptSceneBytes() } : {}),
        snapshotCapacity: this.snapshots.capacity,
      });
    }
    if (this.trace.isRecording) {
      const recordedTick = this.world.clock.tickIndex;
      this.trace.recordFrame({
        tickIndex: recordedTick,
        deltaSeconds: this._frameDeltaSeconds,
        ...(this._frameRealSeconds > this._frameDeltaSeconds ? { realDeltaSeconds: this._frameRealSeconds } : {}),
        physicsSteps: Math.max(0, this.framePhysicsSteps),
        physicsAlpha: this.framePhysicsSteps >= 0 ? this._physicsAlpha : 1,
        timeDilation,
        scriptMs: this._lastScriptMs,
        physicsMs: this._lastPhysicsMs,
        publishMs: this.snapshots.lastPublishMs,
        logs: this.logs
          .entries()
          // The ring holds each print too, for dumplog and the session report; `prints` has them here.
          .filter((entry) => entry.frameId === completedFrameId && entry.category !== "print")
          .map((entry) => ({
            severity: entry.severity,
            category: entry.category,
            message: entry.message,
          })),
        prints: [...this.prints],
        snapshotText: stringifyWorldSnapshot({
          ...createWorldSnapshot(this.world),
          dt: this._frameDeltaSeconds,
        }),
        inputEvents: pending.map((event) => {
          if (event.kind === "key") {
            return {
              type: "key",
              code: event.code,
              down: event.phase === "down",
              tick: event.tick,
            };
          }
          return { type: event.kind, tick: event.tick };
        }),
        ...this.host.traceState(),
      });
      if (!this.trace.isRecording) this.finalizeTrace();
    }
    // Recorded: a print from here to the next tick, as after a Delay, goes with that tick.
    this.prints = [];
  }

  /** Console `snapshot start`: refused while a profile or frame capture records. */
  startTrace(): CommandResult | undefined {
    if (this.diagnosticRecorder?.busy) return { success: false, output: "Stop the current profile or frame capture first." };
    // A second start keeps the running recording and the last finished trace.
    if (!this.trace.start({ seed: this.options.seed })) {
      return { success: false, output: "snapshot already recording" };
    }
    this._lastTrace = null;
    this.host.emit({ type: "traceStarted" });
    return undefined;
  }

  /** Ends the trace and sends it; false when none was recording. */
  finalizeTrace(reason: "requested" | "session-ended" = "requested"): boolean {
    const payload = this.trace.stop(reason);
    if (payload) {
      this._lastTrace = payload;
      this.host.emit({
        type: "trace",
        payload: payload as unknown as Record<string, unknown>,
      });
      if (payload.retention.stopReason === "oversized-frame") {
        this.host.reportLog(
          `Trace recording stopped: an oversized frame exceeds the ${payload.retention.byteBudget}-byte retained-data budget. ` +
          `${payload.frames.length} complete frames retained; ${payload.retention.droppedFrames} frames dropped.`,
          "warning", "Trace",
        );
      }
    }
    return payload !== null && payload !== undefined;
  }

  requestDiagnosticOperation(request: DiagnosticOperationRequest): Promise<DiagnosticOperationResult> {
    this.diagnosticRecorder ??= new RuntimeDiagnosticRecorder({ generation: this.options.generation, mode: this.options.mode,
      enabled: this.options.diagnosticsEnabled, traceActive: () => this.trace.isRecording, now: this.now,
      emit: command => this.host.emit(command), meterScripts: meter => this.host.meterScripts(meter) });
    if (this.host.stopped()) this.diagnosticRecorder.stop();
    return this.diagnosticRecorder.request(request);
  }

  stopDiagnostics(): void { this.diagnosticRecorder?.stop(); }

  private objectLifetimeStats(): { collectableObjects: number; garbageCollectionMs?: number } {
    const lifetime = this.host.objectLifetime();
    return { collectableObjects: lifetime.collectable, ...(lifetime.lastPassMs === null ? {} : { garbageCollectionMs: lifetime.lastPassMs }) };
  }

  /** Each phase's mean over the ticks timed since the last call, and a fresh window; the last tick's when none was. */
  private takeStatsPhaseMeans(): number[] {
    if (!this.statsTicks) return Array.from(this._lastPhaseMs);
    const ticks = this.statsTicks;
    const means = Array.from(this.statsPhaseSums, (sum) => sum / ticks);
    this.statsPhaseSums.fill(0);
    this.statsTicks = 0;
    return means;
  }

  private closeTimingPhase(now: number): void {
    if (this.currentTimingPhase < 0) return;
    this.phaseMs[this.currentTimingPhase]! += now - this.phaseMark;
  }
}

/** Every timed phase but physics: what the stats call script time. */
function scriptPhasesMs(phaseMs: ArrayLike<number>): number {
  let total = 0;
  for (let index = 0; index < phaseMs.length; index++) if (index !== PHYSICS_PHASE) total += phaseMs[index]!;
  return total;
}
