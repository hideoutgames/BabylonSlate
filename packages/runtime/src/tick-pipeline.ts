import type { CommandMessage, DiagnosticOperationRequest, DiagnosticOperationResult, GameSessionMode } from "@haptic/bridge";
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

/** Catch-up cap for one `advance()`: more ticks than this drop the rest of the elapsed time. */
const MAX_CATCH_UP_TICKS = 4;
const PHYSICS_PHASE = TICK_TIMING_PHASES.indexOf("physics");

interface TickPipelineHost {
  /** Running, not paused, outside a Save Game boundary and no blocking stream load. */
  canTick(): boolean;
  /** Running, not paused and no blocking stream load. */
  canAdvance(): boolean;
  paused(): boolean;
  stopped(): boolean;
  /** The tick's phases, in order; the driver stays their orchestrator. */
  runTick(): void;
  /** Apply pause changes requested while the tick ran. */
  settlePauseChanges(): void;
  /** The frame id after the completed tick's increment. */
  frameId(): number;
  liveActors(): number;
  /** Collectable objects alive now, and the last collection pass's milliseconds (null before the first). */
  objectLifetime(): { collectable: number; lastPassMs: number | null };
  /** Behaviour tree, voice, sprite clip and Animation Graph state each trace frame records for the Trace viewer. */
  traceState(): Required<Pick<TraceFrame, "bt" | "audio" | "sprites" | "animGraphs">>;
  reportLog(message: string, severity: LogSeverity, category: string): void;
  emit(command: CommandMessage): void;
  /** Times the scripts' entry points with `meter` while a profile records; null stops. */
  meterScripts(meter: ScriptCostMeter | null): void;
}

interface TickPipelineOptions {
  dt: number;
  seed: number;
  generation: number;
  mode: GameSessionMode;
  diagnosticsEnabled: boolean;
  traceByteBudget?: number;
}

/**
 * The fixed-step tick's bookkeeping around the driver's phase list: the tick
 * gate and reentrancy flag, `advance()` accumulator and catch-up cap, script
 * and physics phase timing, per-tick profile samples, the throttled `stats`
 * command, trace frames and the diagnostic recorder. The driver keeps the
 * phase order inside `runTick` and calls back at its fixed points.
 */
export class TickPipeline {
  private accumulator = 0;
  /** The host clock at the end of the last `advance()`, in milliseconds; advanced by elapsed time when a host passes none. */
  private clockMs = 0;
  private _tickPoseTimeMs = 0;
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

  /** A tick is running; pause changes and some component writes wait for its end. */
  get processing(): boolean { return this._processing; }
  /** Every timed phase but physics. */
  get lastScriptMs(): number { return this._lastScriptMs; }
  get lastPhysicsMs(): number { return this._lastPhysicsMs; }
  get recorder(): RuntimeDiagnosticRecorder | null { return this.diagnosticRecorder; }
  get lastTrace(): TracePayload | null { return this._lastTrace; }
  /**
   * The pose time the running tick's state will stand for (`SnapshotHeader.poseTimeMs`), for what a tick sends beside
   * its pose; 0 outside `advance()` (a Step, a load), whose writes show at once.
   */
  get tickPoseTimeMs(): number { return this._tickPoseTimeMs; }

  tick(): void {
    if (!this.host.canTick() || this._processing) return;
    this._processing = true;
    const profiling = this.diagnosticRecorder?.recording === true;
    const profileStarted = profiling ? this.now() : 0;
    const previousTick = profiling ? this.world.clock.tickIndex : 0;
    if (profiling) this.profilePublishMs = 0;
    try {
      this.host.runTick();
    } catch (error) {
      // Animation and other script phases also abort via the already-reported
      // loop sentinel; keep it inside the runtime boundary, like Actor ticks.
      if (!isInfiniteLoopError(error)) throw error;
    } finally {
      this._processing = false;
      if (profiling && this.world.clock.tickIndex > previousTick) this.diagnosticRecorder?.record(this.world.clock.tickIndex,
        this.now() - profileStarted, this._lastPhaseMs, this.profilePublishMs);
      this.host.settlePauseChanges();
    }
  }

  /**
   * Run the fixed steps the accumulated host time owes, at most `MAX_CATCH_UP_TICKS`. The burst's snapshot carries
   * the pose time its state stands for: the host clock less the time still accumulated (`clockMs` minus the
   * remainder), so poses are a whole number of steps apart however unevenly the host's callbacks arrive, and a pose
   * after dropped time (paused, discarded, over the catch-up cap) moves its time on by that much.
   */
  advance(elapsedSeconds: number, clockMs?: number): void {
    if (!this.host.canAdvance()) return;
    const finite = Number.isFinite(elapsedSeconds) ? Math.max(0, elapsedSeconds) : 0;
    this.clockMs = clockMs !== undefined && Number.isFinite(clockMs) ? clockMs : this.clockMs + finite * 1000;
    if (this.elapsedReset) { this.elapsedReset = false; elapsedSeconds = 0; }
    this.accumulator += Number.isFinite(elapsedSeconds) ? Math.max(0, elapsedSeconds) : 0;
    let steps = 0;
    // Hosts copy the snapshot once after advance(), so catch-up ticks keep their
    // overlay layout and removal pass but compose and write only the burst's
    // final frame. Any tick may pause or block the session; the flush still runs.
    this.snapshots.deferWrites(() => {
      while (!this.host.paused() && !this.host.stopped() && this.accumulator >= this.options.dt && steps < MAX_CATCH_UP_TICKS) {
        this._tickPoseTimeMs = this.clockMs - (this.accumulator - this.options.dt) * 1000;
        try {
          this.tick();
        } finally {
          this._tickPoseTimeMs = 0;
        }
        this.accumulator = Math.max(0, this.accumulator - this.options.dt);
        steps += 1;
      }
      if (steps === MAX_CATCH_UP_TICKS) this.accumulator = 0;
      this.snapshots.setPoseTime(this.clockMs - this.accumulator * 1000);
    });
  }

  /** Drop accumulated time (pause changes, a settled blocking stream load). */
  resetAccumulator(): void { this.accumulator = 0; }

  /** The next `advance()` ignores its elapsed time (time spent paused). */
  discardNextElapsed(): void { this.elapsedReset = true; }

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
  }

  /** Snapshot publish time counted toward the tick's profile sample. */
  profilePublish(milliseconds: number): void { this.profilePublishMs += milliseconds; }

  clearPrints(): void { this.prints = []; }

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
      this.lastStatsEmitMs = statsNow;
      const phaseMs = this.takeStatsPhaseMeans();
      this.host.emit({
        type: "stats",
        frameId: this.host.frameId(),
        tickIndex: this.world.clock.tickIndex,
        scriptMs: scriptPhasesMs(phaseMs),
        physicsMs: phaseMs[PHYSICS_PHASE]!,
        phaseMs,
        publishMs: this.snapshots.takeMeanPublishMs(),
        ...(this.snapshots.verification ? { snapshotMismatches: this.snapshots.verification.mismatches } : {}),
        liveActors: this.host.liveActors(),
        ...this.objectLifetimeStats(),
        snapshotCapacity: this.snapshots.capacity,
      });
    }
    if (this.trace.isRecording) {
      const recordedTick = this.world.clock.tickIndex;
      this.trace.recordFrame({
        tickIndex: recordedTick,
        timeDilation,
        scriptMs: this._lastScriptMs,
        physicsMs: this._lastPhysicsMs,
        publishMs: this.snapshots.lastPublishMs,
        logs: this.logs
          .entries()
          .filter((entry) => entry.frameId === completedFrameId)
          .map((entry) => ({
            severity: entry.severity,
            category: entry.category,
            message: entry.message,
          })),
        prints: [...this.prints],
        snapshotText: stringifyWorldSnapshot({
          ...createWorldSnapshot(this.world),
          dt: this.options.dt,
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
  }

  /** Console `snapshot start`: refused while a profile or frame capture records. */
  startTrace(): CommandResult | undefined {
    if (this.diagnosticRecorder?.busy) return { success: false, output: "Stop the current profile or frame capture first." };
    // A second start keeps the running recording and the last finished trace.
    if (!this.trace.start({ seed: this.options.seed, dt: this.options.dt })) {
      return { success: false, output: "snapshot already recording" };
    }
    this._lastTrace = null;
    return undefined;
  }

  finalizeTrace(reason: "requested" | "session-ended" = "requested"): void {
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
