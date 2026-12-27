import { qualityValuesKey, type ScalabilityAcknowledgement, type ScalabilityTransaction } from "@haptic/core";

class SupersededSettings extends Error {}
export interface RuntimeScalabilityHost {
  apply(transaction: ScalabilityTransaction): void;
  prepare(assertCurrent: () => void): Promise<void>;
  read(transaction: ScalabilityTransaction): ScalabilityAcknowledgement;
  publish(ack: ScalabilityAcknowledgement): void;
  invalidate(): void;
  retainResources?(): () => void;
}
/** What a view must prepare to draw: the render settings but for level labels and the Water Style (`WaterOverrides`). */
function preparedKey(transaction: ScalabilityTransaction): string {
  return qualityValuesKey({ ...transaction.settings.render, water: undefined });
}
/**
 * Whether the view keeps drawing while it takes `next`: a transaction that changes nothing it draws (a `quality reset` that
 * resets nothing; the frame cap is pacing), or the Water Style alone, whose water draws as it is until the next style is
 * ready (`WaterStylePreparation`) and which is confirmed then.
 */
function drawsOn(next: ScalabilityTransaction, applied: ScalabilityTransaction): boolean {
  return preparedKey(next) === preparedKey(applied);
}
/** View-owned queue. Only the existing frame scheduler calls advance/presented. */
export class RuntimeScalability {
  private queued: ScalabilityTransaction | undefined;
  private active: { transaction: ScalabilityTransaction; ready: boolean; rollback: boolean } | undefined;
  private committed: ScalabilityTransaction;
  /** The last transaction given to the host; `committed` itself once nothing is in flight. */
  private applied: ScalabilityTransaction;
  /** `committed` changed without a preparation; it is acknowledged at the next presented frame. */
  private unacknowledged = false;
  private disposed = false;
  private latestRevision = 0;
  private rollback = false;
  private initialPresented = false;
  private restorationFailed = false;
  /** The view holds what the last applied transaction prepared; false from a failure until a preparation succeeds. */
  private prepared = true;
  private releaseRetained: (() => void) | undefined;
  private readonly host: RuntimeScalabilityHost;
  constructor(initial: ScalabilityTransaction, host: RuntimeScalabilityHost) {
    this.host = host;
    this.committed = this.applied = structuredClone(initial);
    this.latestRevision = initial.revision;
  }
  enqueue(transaction: ScalabilityTransaction): void {
    if (this.disposed || transaction.revision <= this.latestRevision) return;
    this.latestRevision = transaction.revision;
    this.restorationFailed = false;
    if (this.active?.ready) this.active = undefined;
    this.queued = structuredClone(transaction);
    this.host.invalidate();
  }
  get canPresent(): boolean { return !this.restorationFailed && !this.queued && !this.rollback && (!this.active || this.active.ready); }
  /**
   * Whether the next ready presented frame confirms something (`presented`): a prepared transaction, the first
   * frame, or settings applied without preparation. A view probes readiness after presenting only while this holds.
   */
  get awaitsPresentation(): boolean {
    if (this.disposed || !this.canPresent) return false;
    return this.active?.ready === true || (!this.active && (!this.initialPresented || this.unacknowledged));
  }
  /** Safe boundary before this view's framebuffer is resized or copied. */
  advance(): void {
    if (this.disposed || this.active || this.restorationFailed) return;
    const transaction = this.queued ?? (this.rollback ? this.committed : undefined);
    if (!transaction) return;
    const rollback = !this.queued;
    this.queued = undefined;
    this.rollback = false;
    if (!rollback && this.prepared && this.initialPresented && this.applied === this.committed && drawsOn(transaction, this.committed)) {
      // Nothing to prepare here, retain or hold: the host takes the new values, and the view keeps drawing.
      try {
        this.host.apply(transaction);
        this.applied = this.committed = transaction;
        this.unacknowledged = true;
      } catch (error) {
        this.rollback = true;
        this.host.publish({ revision: transaction.revision, status: "failed", message: error instanceof Error ? error.message : String(error) });
      }
      this.host.invalidate();
      return;
    }
    const active = { transaction, ready: false, rollback };
    this.active = active;
    const assertCurrent = () => {
      if (this.disposed || this.active !== active || this.queued) throw new SupersededSettings();
    };
    const failed = (error: unknown) => {
      if (this.disposed || this.active !== active) return;
      this.active = undefined;
      if (!(error instanceof SupersededSettings)) {
        this.prepared = false;
        if (!rollback) {
          this.rollback = true;
          this.host.publish({ revision: transaction.revision, status: "failed", message: error instanceof Error ? error.message : String(error) });
        } else {
          // A restoration failure must not present partly prepared resources.
          this.restorationFailed = true;
          // Nothing is left to give the retained resources back to; the next request prepares with their room.
          this.release();
          this.host.publish({ revision: this.latestRevision, status: "failed", message: `Restoring rendering settings failed: ${String(error)}` });
        }
      }
      this.host.invalidate();
    };
    try {
      this.releaseRetained ??= this.host.retainResources?.();
      this.applied = transaction;
      this.host.apply(transaction);
      void this.host.prepare(assertCurrent).then(() => {
        assertCurrent();
        active.ready = true;
        this.prepared = true;
        this.host.invalidate();
      }).catch(failed);
    } catch (error) { failed(error); }
  }
  /** Called after the existing view has presented a ready frame. */
  presented(): void {
    if (!this.awaitsPresentation) return;
    const active = this.active;
    if (active?.ready) {
      this.active = undefined;
      this.release();
      if (!active.rollback) {
        this.committed = active.transaction;
        this.initialPresented = true;
        this.unacknowledged = false;
        this.host.publish(this.host.read(this.committed));
      }
    } else {
      this.initialPresented = true;
      this.unacknowledged = false;
      this.host.publish(this.host.read(this.committed));
    }
  }
  dispose(): void {
    this.disposed = true; this.queued = this.active = undefined;
    this.release();
  }
  private release(): void {
    const release = this.releaseRetained;
    this.releaseRetained = undefined;
    release?.();
  }
  /**
   * What the view draws of the confirmed settings changed without a transaction (a resize left an effect out for lack of
   * room, or took it back): the next ready presented frame confirms them again, as read then. Not over the word that a
   * later request failed.
   */
  reread(): void {
    if (!this.disposed && this.latestRevision === this.committed.revision && !this.active && !this.queued && !this.rollback && !this.restorationFailed) this.unacknowledged = true;
  }
}
