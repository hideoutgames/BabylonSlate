import { EndedWait } from "@haptic/core";
import type { EngineObject } from "@haptic/object-model";
import type { SceneStreams } from "./scene-streams";
import type { SessionBoundaries } from "./session-boundaries";
import type { SimulationBlocks } from "./simulation-blocks";

/**
 * A run of a graph that waits, or of one output of a Sequence in it; `parent` is the run whose step started it, without the
 * ones that are over (the driver drops them: `LATENT_DRIVER`).
 */
export type ScriptRun = { readonly parent: ScriptRun | null };

/** The run whose graph executes now: the compiled driver (`LATENT_DRIVER`) sets it around each of a run's steps. */
export const scriptRuns: { current: ScriptRun | null } = { current: null };

/** Whether `run` is `ancestor` or was started, at any depth, by one of its steps. */
export function startedWithin(run: ScriptRun | null, ancestor: ScriptRun | null): boolean {
  for (let at = run; at; at = at.parent) if (at === ancestor) return true;
  return false;
}

/** Why a latent continuation cannot resume. */
type RuntimeContinuationCancelReason = "sessionStopped" | "ownerDestroyed" | "streamNotLoaded" | "retriggered" | "callFailed" | "chainFailed";

const CONTINUATION_CANCELLED: Record<RuntimeContinuationCancelReason, string> = {
  sessionStopped: "Script continuation cancelled: the runtime session ended.",
  ownerDestroyed: "Script continuation cancelled: its owner was destroyed.",
  streamNotLoaded: "Script continuation cancelled: its owner's streamed Scene is not loaded.",
  retriggered: "Script continuation cancelled: its Retriggerable Delay was called again.",
  callFailed: "Script continuation cancelled: the Code method it waited for failed.",
  chainFailed: "Script continuation cancelled: an output of a Sequence it waited for failed.",
};

/**
 * A latent continuation whose session stopped, or whose owner went away, while
 * it waited. The driver drops it after Stop, and ScriptHost ends a destroyed
 * owner's own graph on `ownerDestroyed` without a diagnostic.
 */
export class RuntimeContinuationCancelled extends EndedWait {
  readonly reason: RuntimeContinuationCancelReason;
  /** The run that called the Retriggerable Delay again, null when no waiting graph did; undefined for every other reason. */
  readonly replacedBy: ScriptRun | null | undefined;
  constructor(reason: RuntimeContinuationCancelReason) {
    super(CONTINUATION_CANCELLED[reason]);
    this.name = "AbortError";
    this.reason = reason;
    if (reason === "retriggered") this.replacedBy = scriptRuns.current;
  }
}

/**
 * A latent call that ends without a result: a later call replaced it (Set Material Instance on
 * the same mesh), or its caller or target was destroyed while it loaded. It ends the calling
 * graph like `RuntimeContinuationCancelled` does and is never reported as a script error.
 */
export class LatentCallAborted extends EndedWait {
  /** The run whose later call replaced it, null when no waiting graph did; undefined when nothing replaced it. */
  readonly replacedBy: ScriptRun | null | undefined;
  constructor(message: string, replacedBy?: ScriptRun | null) {
    super(message);
    this.name = "AbortError";
    this.replacedBy = replacedBy;
  }
}

/**
 * Whether a function whose wait ended with `error` ends what called it too: a later call replaced the wait, Stop or an
 * unloaded Scene ended it, or the Code it waited for failed. A caller that went on could start the same wait again at once,
 * and two runs would replace each other without end. After the end of the function's own object, or an error, it goes on.
 */
export function endsCaller(error: unknown): boolean {
  if (error instanceof RuntimeContinuationCancelled) return error.reason !== "ownerDestroyed" && error.reason !== "chainFailed";
  return error instanceof LatentCallAborted && error.replacedBy !== undefined;
}

interface SimulationWaitsHost {
  stopped(): boolean;
  paused(): boolean;
  /** A pause change requested during a tick that holds the simulation when the tick ends. */
  pauseChangePending(): boolean;
  streams(): Pick<SceneStreams, "ownerReady">;
  blocks(): Pick<SimulationBlocks, "active">;
  boundaries(): Pick<SessionBoundaries, "pausePending">;
  /** A new task began: ends what `admitScripts` let go on. */
  nextTask(): void;
}

/**
 * Script continuations that wait for the simulation: while a blocking load
 * (Scene stream or asset), Pause, a pending boundary pause or a mid-tick
 * pause request holds it, a latent node's continuation parks until the driver
 * resumes waiters (pause release, a settled blocking load) or Stop releases
 * them all; a stopped session, a destroyed owner or an unready stream owner
 * then cancels it. Asset load waits continue through the same wait. The
 * driver keeps the pause state it reads. It is not a registered subsystem:
 * Stop releases waiters explicitly, before the subsystems' `cancelPending`.
 */
export class SimulationWaits {
  private readonly waiters = new Set<() => void>();
  private admitting = false;
  private readonly host: SimulationWaitsHost;

  constructor(host: SimulationWaitsHost) { this.host = host; }

  /**
   * Scripts under way go on, whatever they call, although the game is paused: those a breakpoint stopped in, and what
   * a released pause held or a stepped tick left (Next Frame pauses again before they run). Until the next task.
   */
  get scriptsAdmitted(): boolean { return this.admitting; }

  /** A pause already asked for keeps holding them. */
  admitScripts(): void {
    if (this.host.pauseChangePending()) return;
    this.admitting = true;
    setTimeout(() => this.host.nextTask(), 0);
  }

  holdScripts(): void { this.admitting = false; }

  private blocked(owner: EngineObject | null): boolean {
    const paused = !this.admitting && (this.host.paused() || this.host.boundaries().pausePending || this.host.pauseChangePending());
    return (this.host.blocks().active || paused) && !this.host.stopped() && !owner?.destroyed;
  }

  private async wait(owner: EngineObject | null): Promise<void> {
    while (this.blocked(owner))
      await new Promise<void>((resolve) => this.waiters.add(resolve));
    this.assertContinuable(owner);
  }

  /** Like waiting, but an unblocked continuation resumes without extra microtask hops. */
  continueSimulation(owner: EngineObject | null): Promise<void> | undefined {
    if (this.blocked(owner)) return this.wait(owner);
    this.assertContinuable(owner);
    return undefined;
  }

  private assertContinuable(owner: EngineObject | null): void {
    if (this.host.stopped()) throw new RuntimeContinuationCancelled("sessionStopped");
    if (owner?.destroyed) throw new RuntimeContinuationCancelled("ownerDestroyed");
    if (!this.host.streams().ownerReady(owner)) throw new RuntimeContinuationCancelled("streamNotLoaded");
  }

  /**
   * Resolves once no blocking load holds the simulation, or the session stopped. Pause does not count: a Save Game
   * boundary runs while paused, but never inside a blocking load.
   */
  async blockingLoadsSettled(): Promise<void> {
    while (this.host.blocks().active && !this.host.stopped())
      await new Promise<void>((resolve) => this.waiters.add(resolve));
  }

  /** Resume continuations waiting on the simulation, unless a blocking load still holds it. */
  resumeWaiters(): void {
    if (this.host.blocks().active) return;
    // Next Frame resumes, ticks and pauses in one call, before the continuations it released, and those of that tick, can run.
    if (!this.host.paused()) this.admitScripts();
    const waiters = [...this.waiters];
    this.waiters.clear();
    for (const resume of waiters) resume();
  }

  /** Stop: resume every waiter; each one then finds the session stopped. */
  releaseAll(): void {
    for (const resume of this.waiters) resume();
    this.waiters.clear();
  }
}
