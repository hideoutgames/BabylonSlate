/**
 * The snapshots of a page that shows a game, for Play in the editor and the player alike: each one goes to the view and
 * counts the game's ticks, and a runtime in the page has its finished loads wait for the pose that shows them.
 */
import { applySnapshotTick, snapshotFloatCount } from "@haptic/bridge";

/** The view's side of a snapshot (`EngineHandle`). */
export interface SnapshotView {
  pushSnapshot(buffer: Float32Array): void;
}

/** A runtime in the page, which copies its pose when it is asked. */
export interface SnapshotSource {
  copySnapshot(out: Float32Array): boolean;
}

export interface GameSnapshotsOptions<Marker> {
  view: SnapshotView;
  /** A finished Scene, layer or stream whose pose the view has. */
  deliver(marker: Marker): void;
  /**
   * When a marker finds a pose while earlier ones still wait: `together` delivers all of them, in order (Play), and
   * `nextFrame` only this one, the earlier ones with the next frame's pose (the player).
   */
  heldMarkers: "together" | "nextFrame";
}

export type GameSnapshots<Marker> = ReturnType<typeof createGameSnapshots<Marker>>;

export function createGameSnapshots<Marker>({ view, deliver, heldMarkers }: GameSnapshotsOptions<Marker>) {
  let tick = 0;
  /** What a runtime in the page copies into; a worker's snapshots arrive in buffers of their own. */
  let buffer = new Float32Array(snapshotFloatCount(256));
  // Markers wait for a complete pose, as the worker's transport holds them: a missed copy defers one instead of losing it.
  let held: Marker[] = [];
  const deliverHeld = () => {
    // A frame with nothing held allocates nothing.
    if (held.length === 0) return;
    const markers = held;
    held = [];
    for (const marker of markers) deliver(marker);
  };
  const receive = (snapshot: Float32Array) => {
    tick = applySnapshotTick(tick, snapshot);
    view.pushSnapshot(snapshot);
  };
  return {
    /** The newest simulation tick a snapshot brought. */
    get tick() { return tick; },
    /** The view read a shared-memory snapshot of `tickIndex` itself. */
    noteTick(tickIndex: number): void { tick = tickIndex; },
    /** A snapshot arrived from the worker. */
    receive,
    /** The runtime in the page has room for `capacity` Actors now (`snapshotLayout`). */
    resize(capacity: number): void { buffer = new Float32Array(snapshotFloatCount(capacity)); },
    /** Shows the runtime's pose, if it has one, without the markers that wait for a frame's. */
    show(source: SnapshotSource): boolean {
      if (!source.copySnapshot(buffer)) return false;
      receive(buffer);
      return true;
    },
    /** A frame of the runtime ended: its pose, then the markers that waited for one. */
    showFrame(source: SnapshotSource): void {
      if (!source.copySnapshot(buffer)) return;
      receive(buffer);
      deliverHeld();
    },
    /** A load of the runtime finished: `marker` is delivered with the pose that shows it, now or with a later frame's. */
    mark(source: SnapshotSource, marker: Marker): void {
      const copied = source.copySnapshot(buffer);
      if (!copied || heldMarkers === "together") held.push(marker);
      if (!copied) return;
      // Between frames: the tick this pose shows was counted with its own frame, or is with the next.
      view.pushSnapshot(buffer);
      if (heldMarkers === "together") deliverHeld();
      else deliver(marker);
    },
  };
}
