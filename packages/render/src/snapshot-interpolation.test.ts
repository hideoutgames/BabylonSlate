import { describe, expect, it } from "vitest";
import {
  SNAPSHOT_DIRTY_FLAG_TRACKED,
  SNAPSHOT_FLAG_VISIBLE,
  markSnapshotDirtyRow,
  snapshotDirtyView,
  snapshotFloatCount,
  writeActorSlot,
  writeSnapshotDirtyMeta,
  writeSnapshotHeader,
} from "@haptic/bridge";
import { SnapshotSampler } from "./snapshot-sync";

/** A 60 Hz fixed step, in milliseconds. */
const TICK_MS = 1000 / 60;
/** The Feature Test camera tour's speed, in metres per second. */
const SPEED = 6;
/** Pose and frame times are epoch milliseconds (`performance.timeOrigin` plus the frame clock). */
const EPOCH = 1_732_000_000_000;
const CAPACITY = 4;

/** Epoch-millisecond times are doubles good to about 0.25 µs, a few millionths of a 60 Hz tick. */
const round = (value: number) => Math.round(value * 1e4) / 1e4;

type Row = { slotId: number; x: number; y?: number; yaw?: number };

function snapshot(frameId: number, poseTimeMs: number, rows: readonly Row[], dirty?: { serial: number; rows: readonly number[] }): Float32Array {
  const buffer = new Float32Array(snapshotFloatCount(CAPACITY));
  writeSnapshotHeader(buffer, { frameId, tickIndex: frameId, actorCount: rows.length, scriptMs: 0, physicsMs: 0, poseTimeMs });
  rows.forEach((row, index) => {
    const half = (row.yaw ?? 0) / 2;
    writeActorSlot(buffer, index, {
      slotId: row.slotId,
      position: { x: row.x, y: row.y ?? 0, z: 0 },
      rotation: { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) },
      scale: { x: 1, y: 1, z: 1 },
      flags: SNAPSHOT_FLAG_VISIBLE,
    });
  });
  if (dirty) {
    const view = snapshotDirtyView(buffer, CAPACITY)!;
    writeSnapshotDirtyMeta(view, dirty.serial, SNAPSHOT_DIRTY_FLAG_TRACKED, rows.length, true);
    for (const row of dirty.rows) markSnapshotDirtyRow(view, row);
  }
  return buffer;
}

/** Deterministic noise in [0, 1) for tick `n`. */
function noise(n: number): number {
  const s = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

interface Flight {
  /** Display refresh rate the frames are drawn at. */
  displayHz: number;
  /** How long after its pose time tick `n` becomes readable by the renderer (the host's tick work and delivery). */
  arrivalMs: (tick: number) => number;
  /** Where in the tick the frames fall. */
  frameOffsetMs?: number;
}

/**
 * Flies one actor at constant speed with 60 Hz ticks and draws frames at the display's refresh, as Play does: each
 * frame buffers the newest tick that has arrived (a host posts only its newest pose) and samples it. Returns, per frame
 * after a warm-up, the displacement each frame shows as a fraction of the distance the actor covers in one refresh:
 * 1 everywhere is perfectly even motion.
 */
function fly(flight: Flight, present: boolean): number[] {
  const sampler = new SnapshotSampler(CAPACITY);
  const frameMs = 1000 / flight.displayHz;
  const ideal = (SPEED * frameMs) / 1000;
  let pushed = -1;
  let previous: number | null = null;
  const steps: number[] = [];
  for (let frame = 0; frame < flight.displayHz * 4; frame++) {
    const now = EPOCH + frame * frameMs + (flight.frameOffsetMs ?? 0);
    let newest = pushed;
    while (EPOCH + (newest + 1) * TICK_MS + flight.arrivalMs(newest + 1) <= now) newest++;
    if (newest > pushed) {
      pushed = newest;
      const poseTime = EPOCH + newest * TICK_MS;
      sampler.push(snapshot(newest + 1, poseTime, [{ slotId: 0, x: (SPEED * newest * TICK_MS) / 1000 }]));
    }
    const sampled = sampler.sample();
    if (!sampled) continue;
    if (present) sampler.present(now);
    const x = sampled.actors[0]!.position.x;
    // The first 1.5 s let the delay settle on the beat.
    if (previous !== null && frame >= flight.displayHz * 1.5) steps.push((x - previous) / ideal);
    previous = x;
  }
  return steps;
}

function spread(steps: readonly number[]): { min: number; max: number } {
  return { min: Math.min(...steps), max: Math.max(...steps) };
}

/**
 * A host on a 16.67 ms timer (a worker without animation frames): each callback comes 0.5 to 2 ms late, runs the ticks
 * its accumulated time owes (none, one or two) and publishes 1 ms later. Returns when each tick becomes readable.
 */
function timerHostArrivals(): (tick: number) => number {
  const arrivals: number[] = [];
  let callback = 0;
  for (let call = 1; arrivals.length < 600; call++) {
    callback += TICK_MS + 0.5 + 1.5 * noise(call);
    const owed = Math.floor(callback / TICK_MS);
    while (arrivals.length < owed) arrivals.push(callback + 1 - arrivals.length * TICK_MS);
  }
  return (tick) => arrivals[tick] ?? 1;
}

const FLIGHTS: Array<[string, Flight]> = [
  // A 59.94 Hz display drifts against the 60 Hz tick: the frame that meets each tick slides through it, and about
  // 2.5 s in one frame meets two ticks.
  ["60 Hz ticks on a 59.94 Hz display (phase drift)", { displayHz: 59.94, arrivalMs: () => 1, frameOffsetMs: -1.5 }],
  // Same rate, but each tick lands a little before or after the frame reads it.
  ["60 Hz ticks racing a 60 Hz display's frame", { displayHz: 60, arrivalMs: (n) => 1.5 + noise(n), frameOffsetMs: 2 }],
  ["60 Hz ticks on a 120 Hz display", { displayHz: 120, arrivalMs: () => 1 }],
  ["60 Hz ticks on a 90 Hz display", { displayHz: 90, arrivalMs: () => 1 }],
  ["60 Hz ticks on a 144 Hz display", { displayHz: 144, arrivalMs: () => 1 }],
  ["60 Hz ticks from a timer host on a 60 Hz display", { displayHz: 60, arrivalMs: timerHostArrivals(), frameOffsetMs: 4 }],
];

describe("snapshot interpolation", () => {
  it.each(FLIGHTS)("%s: the newest pose alone moves unevenly from frame to frame", (_label, flight) => {
    const { min, max } = spread(fly(flight, false));
    // Some frames show no new tick and others two: steps of 0, 1 or 2 ticks where every frame should move the same.
    expect(max - min).toBeGreaterThan(0.45);
  });

  it.each(FLIGHTS)("%s: presented frames move evenly", (_label, flight) => {
    const { min, max } = spread(fly(flight, true));
    expect(min).toBeGreaterThan(0.97);
    expect(max).toBeLessThan(1.03);
  });

  it("shows each frame its newest pose when ticks and frames keep one phase, so it adds no delay", () => {
    const sampler = new SnapshotSampler(CAPACITY);
    for (let tick = 0; tick < 120; tick++) {
      const poseTime = EPOCH + tick * TICK_MS;
      const x = (SPEED * tick * TICK_MS) / 1000;
      sampler.push(snapshot(tick + 1, poseTime, [{ slotId: 0, x }]));
      const sampled = sampler.sample()!;
      sampler.present(poseTime + 3);
      expect(sampled.actors[0]!.position.x).toBeCloseTo(x, 4);
    }
  });

  it("interpolates position and rotation between the two poses at the frame's time", () => {
    const sampler = new SnapshotSampler(CAPACITY);
    sampler.push(snapshot(1, EPOCH, [{ slotId: 2, x: 0, yaw: 0 }]));
    sampler.sample();
    sampler.present(EPOCH + TICK_MS);
    sampler.push(snapshot(2, EPOCH + TICK_MS, [{ slotId: 2, x: 1, yaw: Math.PI / 4 }]));
    const sampled = sampler.sample()!;
    // The first frame set the delay at one tick, so a frame half a tick later shows the pair's midpoint.
    const presented = sampler.present(EPOCH + TICK_MS * 1.5);
    expect(presented).toMatchObject({ full: false, dirtyCount: 1, actorCount: 1 });
    expect(presented!.dirtyRows![0]).toBe(0);
    const actor = sampled.actors[0]!;
    expect(actor.position.x).toBeCloseTo(0.5, 4);
    expect(2 * Math.atan2(actor.rotation.y, actor.rotation.w)).toBeCloseTo(Math.PI / 8, 4);
    expect(Math.hypot(actor.rotation.x, actor.rotation.y, actor.rotation.z, actor.rotation.w)).toBeCloseTo(1, 12);
  });

  describe("shows a pose as it is, never swept across a gap", () => {
    function settled(sampler: SnapshotSampler, frameMs: number): number {
      sampler.sample();
      sampler.present(frameMs);
      return sampler.sample()!.actors[0]!.position.x;
    }

    it("when the slot jumped far in one tick (a teleport, a respawn)", () => {
      const sampler = new SnapshotSampler(CAPACITY);
      sampler.push(snapshot(1, EPOCH, [{ slotId: 0, x: 0 }]));
      settled(sampler, EPOCH + TICK_MS);
      sampler.push(snapshot(2, EPOCH + TICK_MS, [{ slotId: 0, x: 100 }]));
      expect(settled(sampler, EPOCH + TICK_MS * 1.5)).toBe(100);
    });

    it("when the slot was not in the previous pose, or its actor left it", () => {
      const sampler = new SnapshotSampler(CAPACITY);
      sampler.push(snapshot(1, EPOCH, [{ slotId: 0, x: 0 }]));
      settled(sampler, EPOCH + TICK_MS);
      sampler.push(snapshot(2, EPOCH + TICK_MS, [{ slotId: 0, x: 1 }, { slotId: 1, x: 5 }]));
      sampler.sample();
      sampler.present(EPOCH + TICK_MS * 1.5);
      expect(sampler.sample()!.actors.slice(0, 2).map((actor) => round(actor.position.x))).toEqual([0.5, 5]);
      // The despawn of slot 0's actor arrives: its next pose is another actor's, wherever it is.
      sampler.forgetSlot(0);
      sampler.push(snapshot(3, EPOCH + TICK_MS * 2, [{ slotId: 0, x: 3 }, { slotId: 1, x: 6 }]));
      sampler.sample();
      sampler.present(EPOCH + TICK_MS * 2.5);
      expect(sampler.sample()!.actors.slice(0, 2).map((actor) => round(actor.position.x))).toEqual([3, 5.5]);
    });

    it("when the poses are on different timelines: far apart in time, a cleared buffer, or no pose time", () => {
      const sampler = new SnapshotSampler(CAPACITY);
      sampler.push(snapshot(1, EPOCH, [{ slotId: 0, x: 0 }]));
      settled(sampler, EPOCH + TICK_MS);
      // A resume after a pause: the next pose stands for a second later.
      sampler.push(snapshot(2, EPOCH + 1000, [{ slotId: 0, x: 2 }]));
      expect(settled(sampler, EPOCH + 1000 + TICK_MS * 0.5)).toBe(2);
      sampler.clear();
      sampler.push(snapshot(3, EPOCH + 1000 + TICK_MS, [{ slotId: 0, x: 2.1 }]));
      expect(settled(sampler, EPOCH + 1000 + TICK_MS * 1.5)).toBeCloseTo(2.1, 6);
      // A host that stamps no pose time (0) is shown as published.
      sampler.push(snapshot(4, 0, [{ slotId: 0, x: 2.2 }]));
      sampler.sample();
      expect(sampler.present(EPOCH + 1000 + TICK_MS * 2)).toBeNull();
      expect(sampler.sample()!.actors[0]!.position.x).toBeCloseTo(2.2, 6);
    });
  });

  it("keeps moving through a re-posted pose, and moves no slot that holds still", () => {
    const sampler = new SnapshotSampler(CAPACITY);
    sampler.push(snapshot(1, EPOCH, [{ slotId: 0, x: 0 }, { slotId: 1, x: 7 }]));
    sampler.sample();
    sampler.present(EPOCH + TICK_MS);
    const second = snapshot(2, EPOCH + TICK_MS, [{ slotId: 0, x: 1 }, { slotId: 1, x: 7 }]);
    sampler.push(second);
    sampler.sample();
    expect(sampler.present(EPOCH + TICK_MS * 1.25)?.dirtyCount).toBe(1);
    // The host posts the same pose again (a realization marker): the frame after carries on between the same poses.
    sampler.push(second);
    const sampled = sampler.sample()!;
    sampler.present(EPOCH + TICK_MS * 1.75);
    expect(sampled.actors[0]!.position.x).toBeCloseTo(0.75, 4);
    expect(sampled.actors[1]!.position.x).toBe(7);
  });

  it("settles a slot that was moving when a dirty-row snapshot leaves its row out", () => {
    const sampler = new SnapshotSampler(CAPACITY);
    sampler.push(snapshot(1, EPOCH, [{ slotId: 0, x: 0 }, { slotId: 1, x: 0 }], { serial: 1, rows: [0, 1] }));
    sampler.sample();
    sampler.present(EPOCH + TICK_MS);
    sampler.push(snapshot(2, EPOCH + TICK_MS, [{ slotId: 0, x: 1 }, { slotId: 1, x: 0 }], { serial: 2, rows: [0] }));
    sampler.sample();
    sampler.present(EPOCH + TICK_MS * 1.5);
    expect(sampler.sample()!.actors[0]!.position.x).toBeCloseTo(0.5, 4);
    // Only slot 1 moved in the next snapshot; slot 0's row is not in its list and must still reach x = 1.
    sampler.push(snapshot(3, EPOCH + TICK_MS * 2, [{ slotId: 0, x: 1 }, { slotId: 1, x: 2 }], { serial: 3, rows: [1] }));
    const sampled = sampler.sample()!;
    expect(sampled.full).toBe(false);
    expect([...sampled.dirtyRows!.subarray(0, sampled.dirtyCount)].sort()).toEqual([0, 1]);
    sampler.present(EPOCH + TICK_MS * 2.5);
    expect(sampled.actors.slice(0, 2).map((actor) => round(actor.position.x))).toEqual([1, 1]);
  });
});
