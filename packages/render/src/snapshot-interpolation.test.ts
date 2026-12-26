import { describe, expect, it, vi } from "vitest";
import {
  SNAPSHOT_DIRTY_FLAG_TRACKED,
  SNAPSHOT_FLAG_OVERLAY,
  SNAPSHOT_FLAG_POSE_JUMP,
  SNAPSHOT_FLAG_VISIBLE,
  SNAPSHOT_DIRTY_FLAG_FULL,
  SeqLockSnapshotPair,
  SnapshotMessageReader,
  SnapshotMessageWriter,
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

/** Epoch-millisecond times are doubles good to about 0.25 µs, a few hundred-thousandths of a 60 Hz tick. */
const round = (value: number) => Math.round(value * 100) / 100;

type Row = { slotId: number; x: number; y?: number; yaw?: number; flags?: number };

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
      flags: SNAPSHOT_FLAG_VISIBLE | (row.flags ?? 0),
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

  it("interpolates strictly by pose time: poses 16.7, 8.3, 25 and 11 ms apart present evenly at 60 Hz", () => {
    const sampler = new SnapshotSampler(CAPACITY);
    const gaps = [16.7, 8.3, 25, 11];
    const poseTimes: number[] = [];
    for (let time = 0, index = 0; time < 5000; time += gaps[index++ % gaps.length]!) poseTimes.push(time);
    const frameMs = 1000 / 60;
    const ideal = (SPEED * frameMs) / 1000;
    let pushed = -1;
    let previous: number | null = null;
    const steps: number[] = [];
    for (let frame = 0; frame < 240; frame++) {
      const now = frame * frameMs;
      let newest = pushed;
      // Each pose is readable 1 ms after the time it stands for.
      while (newest + 1 < poseTimes.length && poseTimes[newest + 1]! + 1 <= now) newest++;
      if (newest > pushed) {
        pushed = newest;
        const time = poseTimes[newest]!;
        sampler.push(snapshot(newest + 1, EPOCH + time, [{ slotId: 0, x: (SPEED * time) / 1000 }]));
      }
      const sampled = sampler.sample();
      if (!sampled) continue;
      sampler.present(EPOCH + now);
      const x = sampled.actors[0]!.position.x;
      if (previous !== null && frame >= 90) steps.push((x - previous) / ideal);
      previous = x;
    }
    const { min, max } = spread(steps);
    expect(min).toBeGreaterThan(0.97);
    expect(max).toBeLessThan(1.03);
  });

  it("keeps motion even at frames seconds apart, as a stalled or software-rendered view draws", () => {
    // Each frame reads three snapshots as the worker publishes them during the frame (admission, a notify, the render
    // loop): the newest two ticks before, then the newest. Frames come 1.6 to 2.4 s apart.
    const sampler = new SnapshotSampler(CAPACITY);
    let frame = 0;
    let previous: { at: number; x: number } | null = null;
    const speeds: number[] = [];
    for (let index = 0; index < 30; index++) {
      frame += 1600 + 800 * noise(index);
      const newest = Math.floor((frame - 1) / TICK_MS);
      for (const tick of [newest - 2, newest - 1, newest]) {
        sampler.push(snapshot(tick + 1, EPOCH + tick * TICK_MS, [{ slotId: 0, x: (SPEED * tick * TICK_MS) / 1000 }]));
        sampler.sample();
        sampler.present(EPOCH + frame);
      }
      const x = sampler.sample()!.actors[0]!.position.x;
      if (previous && index > 3) speeds.push((x - previous.x) / ((frame - previous.at) / 1000));
      previous = { at: frame, x };
    }
    const { min, max } = spread(speeds);
    expect(min).toBeGreaterThan(SPEED * 0.99);
    expect(max).toBeLessThan(SPEED * 1.01);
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

  /**
   * Pushes one snapshot per tick from `rows(tick)`; each but the last is drawn by a frame one tick after its pose time,
   * which sets the delay at one tick. The last waits for `at`, which draws later than every frame before.
   */
  function frames(sampler: SnapshotSampler, ticks: number, rows: (tick: number) => Row[], dirty?: (tick: number) => readonly number[]) {
    for (let tick = 0; tick < ticks; tick++) {
      const poseTime = EPOCH + tick * TICK_MS;
      sampler.push(snapshot(tick + 1, poseTime, rows(tick), dirty ? { serial: tick + 1, rows: dirty(tick) } : undefined));
      sampler.sample();
      if (tick < ticks - 1) sampler.present(poseTime + TICK_MS);
    }
  }

  /** The x of each row a frame shows `fraction` of a tick after the newest pose (the delay being one tick). */
  function at(sampler: SnapshotSampler, ticks: number, fraction: number): number[] {
    const sampled = sampler.sample()!;
    sampler.present(EPOCH + (ticks - 1) * TICK_MS + TICK_MS * fraction);
    return sampled.actors.slice(0, sampled.actorCount).map((actor) => round(actor.position.x));
  }

  it("shows the same frames with and without shared memory: between ticks, drawn twice, after spawns, despawns and busy ticks", () => {
    const capacity = 64;
    const shared = new SnapshotSampler(capacity), messages = new SnapshotSampler(capacity);
    const pair = SeqLockSnapshotPair.create(capacity);
    expect(shared.installLayout(capacity, 1, pair.sharedBuffers()!)).toBe(true);
    expect(messages.installLayout(capacity, 1)).toBe(true);
    const writer = new SnapshotMessageWriter(capacity), reader = new SnapshotMessageReader(capacity);
    // As the publisher keeps it: every row that changed is marked in two publishes, one for each buffer.
    let rows: Row[] = Array.from({ length: 40 }, (_, slotId) => ({ slotId, x: slotId }));
    let marked = new Set<number>(), full = 2, sent = { changed: 0, whole: 0 };
    const publish = (tick: number, moved: ReadonlySet<number>) => {
      const buffer = pair.beginWrite(), dirty = pair.writerDirtyView()!;
      writeSnapshotDirtyMeta(dirty, tick, SNAPSHOT_DIRTY_FLAG_TRACKED | (full > 0 ? SNAPSHOT_DIRTY_FLAG_FULL : 0), rows.length, true);
      rows.forEach((row, index) => {
        writeActorSlot(buffer, index, { slotId: row.slotId, position: { x: row.x, y: Math.sin(row.x), z: 0 }, rotation: { x: 0, y: Math.sin((row.yaw ?? 0) / 2), z: 0, w: Math.cos((row.yaw ?? 0) / 2) }, scale: { x: 1, y: 1, z: 1 }, flags: SNAPSHOT_FLAG_VISIBLE | (row.flags ?? 0) });
        if (moved.has(index) || marked.has(index)) markSnapshotDirtyRow(dirty, index);
      });
      writeSnapshotHeader(buffer, { frameId: tick, tickIndex: tick, actorCount: rows.length, scriptMs: 0, physicsMs: 0, layoutGeneration: 1, poseTimeMs: EPOCH + tick * TICK_MS });
      pair.publish();
      marked = new Set(moved);
      full = Math.max(0, full - 1);
    };
    const drawn = (sampler: SnapshotSampler, at: number) => {
      const sampled = sampler.sample()!;
      const presented = sampler.present(at);
      return {
        frameId: sampled.frameId, count: sampled.actorCount, presented: presented && { frameId: presented.frameId, rows: [...presented.dirtyRows!.subarray(0, presented.dirtyCount!)].sort((a, b) => a - b) },
        actors: sampled.actors.slice(0, sampled.actorCount).map((actor) => structuredClone(actor)),
      };
    };
    for (let tick = 1; tick <= 240; tick++) {
      let moved = new Set<number>();
      if (tick % 60 === 20) { rows = [...rows, { slotId: 40 + tick / 20, x: tick }]; full = 2; }
      else if (tick % 60 === 40) { rows = rows.slice(1); full = 2; }
      else {
        // A few rows, none, then nearly every one.
        const count = tick % 60 > 50 ? rows.length - 2 : tick % 7;
        moved = new Set(Array.from({ length: count }, (_, index) => (index * 5 + tick) % rows.length));
        rows = rows.map((row, index) => (moved.has(index) ? { ...row, x: row.x + noise(tick + index), yaw: (row.yaw ?? 0) + 0.1, flags: tick % 31 === 0 ? SNAPSHOT_FLAG_POSE_JUMP : 0 } : { ...row, flags: 0 }));
      }
      publish(tick, moved);
      // The host was busy for some ticks: neither path sees them.
      if (tick % 11 > 8) continue;
      expect(shared.pollShared()).toBe(true);
      expect(pair.tryRead(writer.snapshot)).toBe(true);
      const { payload, changedRows } = writer.write();
      sent = { changed: sent.changed + (changedRows >= 0 ? 1 : 0), whole: sent.whole + (changedRows < 0 ? 1 : 0) };
      expect(messages.push(reader.apply({ payload: payload.slice(0), changedRows }))).toBe(true);
      // Two frames between ticks, the second drawn again at the same time.
      const poseTime = EPOCH + tick * TICK_MS;
      for (const at of [poseTime + TICK_MS * 0.3, poseTime + TICK_MS * 0.8, poseTime + TICK_MS * 0.8])
        expect(drawn(messages, at), `tick ${tick}`).toEqual(drawn(shared, at));
    }
    expect(sent.changed).toBeGreaterThan(50);
    expect(sent.whole).toBeGreaterThan(20);
  });

  it("copies a transferred pose's moved rows without a view for each", () => {
    const sampler = new SnapshotSampler(CAPACITY);
    const rows = (tick: number) => [0, 1, 2, 3].map((slotId) => ({ slotId, x: slotId * 10 + tick }));
    frames(sampler, 2, rows, () => [0, 1, 2, 3]);
    const views = vi.spyOn(Float32Array.prototype, "subarray");
    sampler.push(snapshot(3, EPOCH + 2 * TICK_MS, rows(2), { serial: 3, rows: [0, 1, 3] }));
    const made = views.mock.calls.length;
    views.mockRestore();
    expect(made).toBeLessThan(3);
    const sampled = sampler.sample()!;
    expect(sampled.full).toBe(false);
    expect([0, 1, 3].map((row) => sampled.actors[row]!.position.x)).toEqual([2, 12, 32]);
  });

  it("interpolates position and rotation between the two poses at the frame's time", () => {
    const sampler = new SnapshotSampler(CAPACITY);
    frames(sampler, 3, (tick) => [{ slotId: 2, x: tick, yaw: (tick * Math.PI) / 8 }]);
    const sampled = sampler.sample()!;
    const presented = sampler.present(EPOCH + TICK_MS * 2.5);
    expect(presented).toMatchObject({ full: false, dirtyCount: 1, actorCount: 1 });
    expect(presented!.dirtyRows![0]).toBe(0);
    const actor = sampled.actors[0]!;
    expect(actor.position.x).toBeCloseTo(1.5, 4);
    expect(2 * Math.atan2(actor.rotation.y, actor.rotation.w)).toBeCloseTo((3 * Math.PI) / 16, 4);
    expect(Math.hypot(actor.rotation.x, actor.rotation.y, actor.rotation.z, actor.rotation.w)).toBeCloseTo(1, 12);
  });

  it("smooths fast steady motion in any unit: a 2D sprite crossing 300 units a tick", () => {
    const sampler = new SnapshotSampler(CAPACITY);
    frames(sampler, 6, (tick) => [{ slotId: 0, x: tick * 300 }]);
    const sampled = sampler.sample()!;
    sampler.present(EPOCH + 5 * TICK_MS + TICK_MS * 0.5);
    expect(sampled.actors[0]!.position.x).toBeCloseTo(1350, 0);
  });

  describe("shows a pose as it is, never swept across a gap", () => {
    it("when a moving slot jumps far faster than it moved (a script snap or teleport)", () => {
      const sampler = new SnapshotSampler(CAPACITY);
      // 0.1 a tick, then a 2-unit snap: far below any fixed distance, but twenty times the slot's speed.
      frames(sampler, 6, (tick) => [{ slotId: 0, x: tick < 5 ? tick * 0.1 : 2.4 }]);
      expect(at(sampler, 6, 0.5)).toEqual([2.4]);
    });

    it("when a slot steps from rest (grid movement)", () => {
      const sampler = new SnapshotSampler(CAPACITY);
      frames(sampler, 6, (tick) => [{ slotId: 0, x: tick < 5 ? 0 : 1 }]);
      expect(at(sampler, 6, 0.5)).toEqual([1]);
    });

    it("when the worker marks the pose a jump, at the slot's own speed", () => {
      const sampler = new SnapshotSampler(CAPACITY);
      frames(sampler, 6, (tick) => [{ slotId: 0, x: tick, flags: tick === 5 ? SNAPSHOT_FLAG_POSE_JUMP : 0 }]);
      expect(at(sampler, 6, 0.5)).toEqual([5]);
      // The pose after carries on smoothly.
      sampler.push(snapshot(7, EPOCH + TICK_MS * 6, [{ slotId: 0, x: 6 }]));
      expect(at(sampler, 7, 0.5)).toEqual([5.5]);
    });

    it("for Scene Layer actors, which layout and scripts place in discrete steps", () => {
      const sampler = new SnapshotSampler(CAPACITY);
      frames(sampler, 6, (tick) => [{ slotId: 0, x: tick * 10, flags: SNAPSHOT_FLAG_OVERLAY }, { slotId: 1, x: tick * 10 }]);
      expect(at(sampler, 6, 0.5)).toEqual([50, 45]);
    });

    it("when the slot was not in the previous pose, or its actor left it", () => {
      const sampler = new SnapshotSampler(CAPACITY);
      frames(sampler, 4, (tick) => (tick < 3 ? [{ slotId: 0, x: tick }] : [{ slotId: 0, x: tick }, { slotId: 1, x: 5 }]));
      expect(at(sampler, 4, 0.5)).toEqual([2.5, 5]);
      // The despawn of slot 0's actor arrives: its next pose is another actor's, wherever it is.
      sampler.forgetSlot(0);
      sampler.push(snapshot(5, EPOCH + TICK_MS * 4, [{ slotId: 0, x: 3.5 }, { slotId: 1, x: 5 }]));
      expect(at(sampler, 5, 0.5)).toEqual([3.5, 5]);
    });

    it("when the poses are on different timelines: far apart in time, a cleared buffer, or no pose time", () => {
      const sampler = new SnapshotSampler(CAPACITY);
      frames(sampler, 4, (tick) => [{ slotId: 0, x: tick }]);
      // A resume after a pause: the next pose stands for a second later.
      sampler.push(snapshot(5, EPOCH + 1000, [{ slotId: 0, x: 4 }]));
      sampler.sample();
      sampler.present(EPOCH + 1000 + TICK_MS * 0.5);
      expect(round(sampler.sample()!.actors[0]!.position.x)).toBe(4);
      sampler.clear();
      sampler.push(snapshot(6, EPOCH + 1000 + TICK_MS, [{ slotId: 0, x: 5 }]));
      sampler.sample();
      sampler.present(EPOCH + 1000 + TICK_MS * 1.5);
      expect(round(sampler.sample()!.actors[0]!.position.x)).toBe(5);
      // A host that stamps no pose time (0) is shown as published.
      sampler.push(snapshot(7, 0, [{ slotId: 0, x: 6 }]));
      sampler.sample();
      expect(sampler.present(EPOCH + 1000 + TICK_MS * 2)).toBeNull();
      expect(round(sampler.sample()!.actors[0]!.position.x)).toBe(6);
    });
  });

  it("keeps moving through a re-posted pose, and moves no slot that holds still", () => {
    const sampler = new SnapshotSampler(CAPACITY);
    frames(sampler, 3, (tick) => [{ slotId: 0, x: tick }, { slotId: 1, x: 7 }]);
    expect(sampler.present(EPOCH + TICK_MS * 2.25)?.dirtyCount).toBe(1);
    // The host posts the same pose again (a realization marker): the frame after carries on between the same poses.
    sampler.push(snapshot(3, EPOCH + TICK_MS * 2, [{ slotId: 0, x: 2 }, { slotId: 1, x: 7 }]));
    expect(at(sampler, 3, 0.75)).toEqual([1.75, 7]);
  });

  it("settles a slot that was moving when a dirty-row snapshot leaves its row out", () => {
    const sampler = new SnapshotSampler(CAPACITY);
    // Slot 0 moves for three ticks, slot 1 stays; each snapshot lists only the rows that changed.
    frames(sampler, 3, (tick) => [{ slotId: 0, x: tick }, { slotId: 1, x: 0 }], (tick) => (tick === 0 ? [0, 1] : [0]));
    expect(at(sampler, 3, 0.5)).toEqual([1.5, 0]);
    // Only slot 1 moved in the next snapshot; slot 0's row is not in its list and must still reach x = 2.
    sampler.push(snapshot(4, EPOCH + TICK_MS * 3, [{ slotId: 0, x: 2 }, { slotId: 1, x: 2 }], { serial: 4, rows: [1] }));
    const sampled = sampler.sample()!;
    expect(sampled.full).toBe(false);
    expect([...sampled.dirtyRows!.subarray(0, sampled.dirtyCount)].sort()).toEqual([0, 1]);
    expect(at(sampler, 4, 0.5)).toEqual([2, 2]);
  });
});
