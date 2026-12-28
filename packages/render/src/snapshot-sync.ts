import {
  SNAPSHOT_ACTOR_STRIDE,
  SNAPSHOT_DIRTY_FLAG_FULL,
  SNAPSHOT_DIRTY_FLAG_TRACKED,
  SNAPSHOT_DIRTY_META_WORDS,
  SNAPSHOT_FLAG_OVERLAY,
  SNAPSHOT_FLAG_POSE_JUMP,
  SNAPSHOT_HEADER_FLOATS,
  SeqLockSnapshotPair,
  actorSlotOffset,
  isPublishedSnapshot,
  isSharedSnapshot,
  readActorSlotInto,
  readSnapshotHeader,
  snapshotActiveFloatCount,
  snapshotDirtyBitsetWords,
  snapshotDirtyView,
  snapshotFloatCount,
  snapshotFrameId,
  snapshotPoseTime,
  snapshotTickIndex,
  type ActorSlot,
  type SharedSnapshotBuffers,
} from "@haptic/bridge";
import { inversePortalMap, mapPortalPoint, mapPortalRotation, type PortalMap, type Quat, type Vec3 } from "@haptic/core";
import type { AudioPose } from "./audio-playback-backend";
import { SnapshotPresentationClock } from "./snapshot-presentation-clock";

export interface SampledSnapshot {
  frameId: number;
  tickIndex: number;
  actors: ActorSlot[];
  actorCount: number;
  /** True when the caller must run full visual reconciliation and visit all `actorCount` rows. */
  full?: boolean;
  /** Row indices `[0..dirtyCount)` that changed since the last sample when `full === false`. */
  dirtyRows?: Uint32Array;
  /** Number of valid dirty row indices in `dirtyRows` when `full === false`. */
  dirtyCount?: number;
}

/** Pose floats kept per slot for interpolation: position xyz, rotation xyzw, scale xyz. */
const POSE_FLOATS = 10;
/**
 * Poses further apart in time than this are not interpolated: the host stopped or dropped time in between (a pause, a
 * load, a stall), so the newer pose is shown as it is. Above the longest frame (four fixed steps at 60 Hz).
 */
const MAX_INTERPOLATED_SPAN_MS = 250;
/**
 * A slot whose speed (or turn rate) between two poses is more than this many times its speed over the poses before
 * jumped there rather than moved: a grid step, a script snap, a respawn. Compared as squares. It is a ratio, so it
 * holds in any unit: metres in 3D, layer or pixel units in 2D. Smooth motion changes speed far less in one tick.
 */
const MAX_SPEED_CHANGE_SQUARED = 16;
/** A turn smaller than this per pose interval (about 0.6 degrees, as `1 - |dot|`) is never read as a jump. */
const MIN_JUMP_TURN = 1.5e-5;
/** Rows a renderer never interpolates: Scene Layer actors, placed by layout and scripts in discrete steps, and jumps. */
const SHOWN_AS_PUBLISHED = SNAPSHOT_FLAG_OVERLAY | SNAPSHOT_FLAG_POSE_JUMP;
/** Pose fields lerped as they are (position xyz, scale xyz); rotation (3 to 6) takes the shorter-arc nlerp. */
const POSITION_SCALE_FLOATS = [0, 1, 2, 7, 8, 9] as const;
/** How far past the newest pose, in pose intervals, a frame may carry its motion while a pose is late; beyond it, motion holds. */
const MAX_EXTRAPOLATION = 0.5;

/**
 * An actor and what is attached to it went through a Portal in frame `frameId`: the rows of `slots` from then on are
 * the earlier ones moved by `map`.
 */
export interface SnapshotCarry {
  frameId: number;
  /** The slot of the actor that went, whose place decides for all. */
  slotId: number;
  slots: readonly number[];
  map: PortalMap;
  /** Whether that actor, shown at this pose on the far side, has come out: short of it, it is still shown going in. */
  isThrough(position: Vec3, rotation: Quat): boolean;
  /** The first frame that shows it on the far side is about to. */
  onThrough(): void;
}

/** Moves the pose at `at` by `map`, in place. */
function carryPose(poses: Float64Array, at: number, map: PortalMap): void {
  const p = mapPortalPoint(map, { x: poses[at]!, y: poses[at + 1]!, z: poses[at + 2]! });
  const q = mapPortalRotation(map, { x: poses[at + 3]!, y: poses[at + 4]!, z: poses[at + 5]!, w: poses[at + 6]! });
  poses[at] = p.x; poses[at + 1] = p.y; poses[at + 2] = p.z;
  poses[at + 3] = q.x; poses[at + 4] = q.y; poses[at + 5] = q.z; poses[at + 6] = q.w;
}

function emptySlot(): ActorSlot {
  return {
    slotId: 0,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    scale: { x: 1, y: 1, z: 1 },
    flags: 0,
  };
}

/**
 * Holds the latest published snapshot and samples it into reused scratch
 * ActorSlot objects — no per-actor allocation in sample().
 *
 * It also keeps each slot's previous pose, so a frame can show the simulation between two poses
 * ({@link SnapshotSampler.present}): poses arrive on the host's tick cadence, frames on the display's.
 */
export class SnapshotSampler {
  private latest: Float32Array | null = null;
  private buffer: Float32Array;
  private maxActors: number;
  private scratch: ActorSlot[];
  private dirtyRows: Uint32Array;
  private dirtyCount = 0;
  private pendingFull = true;
  private lastSerial = 0;
  private lastActorCount = -1;
  private sharedPair: SeqLockSnapshotPair | null = null;
  private readonly sampled: SampledSnapshot;
  private generation = 0;
  private buffered = 0;
  private sampledAt = -1;
  private sampledResult: SampledSnapshot | null = null;
  /** Per slot (`slotId * POSE_FLOATS`): the pose a moving slot comes from and the decoded pose it goes to. */
  private poseFrom: Float64Array;
  private poseTo: Float64Array;
  /** Per slot: the full-decode epoch that last listed it, so a full decode knows which slots the one before had. */
  private slotEpoch: Uint32Array;
  private epoch = 1;
  /** Rows whose slot moved between the last two decoded poses, and a per-row mark for building a decode's row list. */
  private moving: Uint32Array;
  private movingCount = 0;
  private rowMark: Uint32Array;
  /** Per slot: the decode its pose last changed in, and its squared speed and turn per millisecond then. */
  private slotChanged: Uint32Array;
  private slotSpeed: Float64Array;
  private slotTurn: Float64Array;
  /** Per slot: the decode in which it last moved (interpolated rather than shown as published). */
  private slotMoved: Uint32Array;
  private decodes = 0;
  /** The time between the decoded pose and the one before, when they are on one timeline; else 0. */
  private span = 0;
  /** The decoded snapshot's pose time and frame identity, and the pose time of the decode before it. */
  private poseTime = 0;
  private previousPoseTime = 0;
  private poseFrameId = -1;
  private poseTickIndex = -1;
  private readonly clock = new SnapshotPresentationClock();
  private shown = 0;
  /** The frame ids of the last two decoded poses, and where between them the last `present` showed (0 to 1.5). */
  private previousPoseFrameId = -1;
  private shownFraction = 1;
  /**
   * Where each moving slot's pair starts (`slotFromTime`): the time the last frame drew it at, when a frame drew it
   * moving since the previous decode, whose drawn pose starts the pair; else its previous pose's time. Pose intervals
   * need not be even or whole steps: a pair starts where the slot was last drawn, so a frame never needs an older pose.
   * `slotShownT` is how far along its pair the last `present` drew it.
   */
  private slotFromTime: Float64Array;
  private slotShownT: Float64Array;
  /** The time the last `present` showed, when one ran since the last decode and before the decoded pose; else 0. */
  private pairShownTime = 0;
  private presentedSinceDecode = false;
  /** Whether the last `present` drew moving slots short of (or past) their decoded poses. */
  private drawnBetweenPoses = false;
  private readonly presented: SampledSnapshot;
  /** Passages through Portals whose frame is not decoded yet, and those decoded that no frame has shown finished. */
  private carries: SnapshotCarry[] = [];
  private readonly passing = new Map<number, SnapshotCarry[]>();

  constructor(maxActors: number) {
    this.maxActors = maxActors;
    this.buffer = new Float32Array(snapshotFloatCount(maxActors));
    this.scratch = Array.from({ length: maxActors }, () => emptySlot());
    this.dirtyRows = new Uint32Array(Math.max(1, maxActors));
    this.poseFrom = new Float64Array(Math.max(1, maxActors) * POSE_FLOATS);
    this.poseTo = new Float64Array(Math.max(1, maxActors) * POSE_FLOATS);
    this.slotEpoch = new Uint32Array(Math.max(1, maxActors));
    this.moving = new Uint32Array(Math.max(1, maxActors));
    this.rowMark = new Uint32Array(Math.max(1, maxActors));
    this.slotChanged = new Uint32Array(Math.max(1, maxActors));
    this.slotSpeed = new Float64Array(Math.max(1, maxActors));
    this.slotTurn = new Float64Array(Math.max(1, maxActors));
    this.slotMoved = new Uint32Array(Math.max(1, maxActors));
    this.slotFromTime = new Float64Array(Math.max(1, maxActors));
    this.slotShownT = new Float64Array(Math.max(1, maxActors));
    this.sampled = {
      frameId: 0,
      tickIndex: 0,
      actors: this.scratch,
      actorCount: 0,
      full: true,
      dirtyRows: this.dirtyRows,
      dirtyCount: 0,
    };
    this.presented = {
      frameId: 0,
      tickIndex: 0,
      actors: this.scratch,
      actorCount: 0,
      full: false,
      dirtyRows: this.moving,
      dirtyCount: 0,
    };
  }

  /** The buffered snapshot's publish serial; 0 when it carries none. */
  get serial(): number {
    return this.lastSerial;
  }

  get layoutGeneration(): number {
    return this.generation;
  }

  /**
   * Changes whenever the buffered snapshot or layout does, and only then: two
   * reads under one revision see the same sample.
   */
  get revision(): number {
    return this.buffered;
  }

  /** True when a cross-thread SharedArrayBuffer snapshot pair is attached. */
  get isShared(): boolean {
    return this.sharedPair !== null;
  }

  installLayout(
    capacity: number,
    generation: number,
    shared?: SharedSnapshotBuffers,
  ): boolean {
    const initialSharedAttach =
      Boolean(shared) && !this.sharedPair && generation === this.generation;
    if ((!initialSharedAttach && generation <= this.generation) || capacity < 1) {
      return false;
    }
    // A copy would never change again: the hosts refuse one before it comes here (`snapshotLayoutRefused`).
    if (shared && !isSharedSnapshot(shared)) return false;
    this.maxActors = capacity;
    this.generation = generation;
    this.buffer = new Float32Array(snapshotFloatCount(capacity));
    this.scratch = Array.from({ length: capacity }, () => emptySlot());
    this.dirtyRows = new Uint32Array(capacity);
    this.poseFrom = new Float64Array(capacity * POSE_FLOATS);
    this.poseTo = new Float64Array(capacity * POSE_FLOATS);
    this.slotEpoch = new Uint32Array(capacity);
    this.moving = new Uint32Array(capacity);
    this.rowMark = new Uint32Array(capacity);
    this.slotChanged = new Uint32Array(capacity);
    this.slotSpeed = new Float64Array(capacity);
    this.slotTurn = new Float64Array(capacity);
    this.slotMoved = new Uint32Array(capacity);
    this.slotFromTime = new Float64Array(capacity);
    this.slotShownT = new Float64Array(capacity);
    this.presented.actors = this.scratch;
    this.presented.dirtyRows = this.moving;
    this.sharedPair = shared
      ? SeqLockSnapshotPair.fromSharedBuffers(capacity, shared)
      : null;
    this.sampled.actors = this.scratch;
    this.sampled.actorCount = 0;
    this.sampled.dirtyRows = this.dirtyRows;
    this.sampled.dirtyCount = 0;
    this.sampled.full = true;
    this.clear();
    return true;
  }

  /**
   * True when the attached SAB has a newer published snapshot than the last polled one, at or before frame
   * `maxFrameId` (see {@link pollShared}).
   */
  hasNewShared(maxFrameId = Number.POSITIVE_INFINITY): boolean {
    if (!this.sharedPair) return false;
    const serial = this.sharedPair.publishedSerial();
    return serial !== 0 && serial !== this.lastSerial && this.sharedFrameReleased(maxFrameId);
  }

  /**
   * Poll the attached SAB snapshot pair directly into the local buffer (copying only
   * dirty rows on steady-state frames). Returns true when a newer snapshot was read.
   * A published snapshot of a frame after `maxFrameId` stays unread: a host whose worker answers each frame
   * (`frameDone`) passes the newest frame answered, so a pose is never shown before the commands of its frame.
   */
  pollShared(maxFrameId = Number.POSITIVE_INFINITY): boolean {
    if (!this.sharedPair) return false;
    if (!this.sharedFrameReleased(maxFrameId)) return false;
    const result = this.sharedPair.tryReadDirty(
      this.buffer,
      this.lastSerial,
      this.lastActorCount,
      this.dirtyRows,
    );
    if (!result || !result.changed) return false;
    const hadUnsampled = this.latest !== null && this.sampledAt !== this.buffered;
    this.latest = this.buffer;
    this.lastSerial = result.serial;
    this.lastActorCount = result.actorCount;
    if (result.full || hadUnsampled) {
      this.pendingFull = true;
      this.dirtyCount = 0;
    } else {
      this.pendingFull = false;
      this.dirtyCount = result.dirtyCount;
    }
    this.buffered++;
    return true;
  }

  private sharedFrameReleased(maxFrameId: number): boolean {
    if (maxFrameId === Number.POSITIVE_INFINITY) return true;
    const frameId = this.sharedPair!.publishedFrameId();
    return frameId !== null && frameId <= maxFrameId;
  }

  /** Buffers `buffer` as the latest snapshot; false when it is ignored (unpublished, another layout, too large). */
  push(buffer: Float32Array): boolean {
    if (!isPublishedSnapshot(buffer)) return false;
    const header = readSnapshotHeader(buffer);
    if (header.layoutGeneration !== this.generation) return false;
    const dest = this.buffer;
    // Copy only the header and live rows; `sample` never reads past
    // `actorCount`, so a count the buffer cannot hold would expose stale rows.
    const span = snapshotActiveFloatCount(buffer);
    const minRowLength = SNAPSHOT_HEADER_FLOATS + header.actorCount * SNAPSHOT_ACTOR_STRIDE;
    if (span > dest.length || minRowLength > buffer.length) return false;

    const dirtyView = snapshotDirtyView(buffer, this.maxActors);
    const dirtyFlags = dirtyView ? dirtyView[1]! : 0;
    const serial = dirtyView ? dirtyView[0]! : 0;
    const serialDelta = (serial - this.lastSerial) >>> 0;
    const canIncremental =
      dirtyView !== null &&
      this.latest === dest &&
      this.sampledAt === this.buffered &&
      (dirtyFlags & SNAPSHOT_DIRTY_FLAG_TRACKED) !== 0 &&
      (dirtyFlags & SNAPSHOT_DIRTY_FLAG_FULL) === 0 &&
      this.lastSerial > 0 &&
      serialDelta >= 1 &&
      serialDelta <= 2 &&
      header.actorCount === this.lastActorCount;

    if (canIncremental) {
      dest.set(buffer.subarray(0, SNAPSHOT_HEADER_FLOATS));
      const words = snapshotDirtyBitsetWords(header.actorCount);
      let dirtyCount = 0;
      for (let w = 0; w < words; w++) {
        let bits = dirtyView[SNAPSHOT_DIRTY_META_WORDS + w]!;
        while (bits !== 0) {
          const lsb = bits & -bits;
          const bit = 31 - Math.clz32(lsb);
          const row = (w << 5) + bit;
          if (row < header.actorCount) {
            const offset = actorSlotOffset(row);
            dest.set(buffer.subarray(offset, offset + SNAPSHOT_ACTOR_STRIDE), offset);
            this.dirtyRows[dirtyCount++] = row;
          }
          bits ^= lsb;
        }
      }
      this.dirtyCount = dirtyCount;
      this.pendingFull = false;
    } else {
      dest.set(span === buffer.length ? buffer : buffer.subarray(0, span));
      this.dirtyCount = 0;
      this.pendingFull = true;
    }
    this.lastSerial = (dirtyFlags & SNAPSHOT_DIRTY_FLAG_TRACKED) !== 0 ? serial : 0;
    this.lastActorCount = header.actorCount;
    this.latest = dest;
    this.buffered++;
    return true;
  }

  /** Drop the buffered snapshot so the next sample is null until a fresh push. */
  clear(): void {
    this.latest = null;
    this.lastSerial = 0;
    this.lastActorCount = -1;
    this.pendingFull = true;
    this.dirtyCount = 0;
    this.buffered++;
    // A new timeline: no slot has a previous pose, and the first frame shows the first pose.
    this.epoch = (this.epoch + 1) >>> 0 || 1;
    this.movingCount = 0;
    this.poseTime = this.previousPoseTime = 0;
    this.poseFrameId = this.poseTickIndex = this.previousPoseFrameId = -1;
    this.shown = 0;
    this.shownFraction = 1;
    this.presentedSinceDecode = false;
    this.drawnBetweenPoses = false;
    this.carries.length = 0;
    this.settleCarries();
    this.clock.reset();
  }

  /**
   * The rows of `carry.slots` turn into the far side's with frame `carry.frameId`: a slot goes on from where it was
   * drawn, carried along, instead of sweeping across the world or jumping to its new pose. While a frame shows the
   * actor short of the opening it is drawn on the near side, where it still is.
   */
  carry(carry: SnapshotCarry): void {
    this.carries.push(carry);
  }

  /** Every passage is over: the newest poses show as they are (a paused session). */
  settleCarries(): void {
    for (const carries of this.passing.values()) for (const carry of carries) carry.onThrough();
    this.passing.clear();
  }

  /** The newly decoded frame is the first with these passages: what its slots move from moves along. */
  private beginCarries(frameId: number): void {
    const due = this.carries.filter((carry) => carry.frameId <= frameId);
    this.carries = this.carries.filter((carry) => carry.frameId > frameId);
    for (const carry of due) {
      for (const slot of carry.slots) {
        if (slot < 0 || slot >= this.slotEpoch.length) continue;
        carryPose(this.poseFrom, slot * POSE_FLOATS, carry.map);
        carryPose(this.poseTo, slot * POSE_FLOATS, carry.map);
      }
      const passing = this.passing.get(carry.slotId);
      if (passing) passing.push(carry);
      else this.passing.set(carry.slotId, [carry]);
    }
  }

  /** Draws what this frame shows short of an opening on its near side, and ends the passages it shows finished. */
  private showCarries(): void {
    for (const [slotId, carries] of this.passing) {
      let root: ActorSlot | undefined;
      // Not between poses, it shows its newest one: on the far side.
      for (let m = 0; m < this.movingCount && !root; m++) if (this.scratch[this.moving[m]!]!.slotId === slotId) root = this.scratch[this.moving[m]!];
      let finished = carries.length;
      while (root && finished > 0 && !carries[finished - 1]!.isThrough(root.position, root.rotation)) {
        const { map, slots } = carries[--finished]!, back = inversePortalMap(map);
        for (let m = 0; m < this.movingCount; m++) {
          const actor = this.scratch[this.moving[m]!]!;
          if (!slots.includes(actor.slotId)) continue;
          Object.assign(actor.position, mapPortalPoint(back, actor.position));
          Object.assign(actor.rotation, mapPortalRotation(back, actor.rotation));
        }
      }
      for (const carry of carries.splice(0, finished)) carry.onThrough();
      if (!carries.length) this.passing.delete(slotId);
    }
  }

  /**
   * The slot's actor left (a `despawn`): its next pose is a new actor's, shown where it is. A frame already moving the
   * slot toward a pose shows that pose.
   */
  forgetSlot(slotId: number): void {
    if (slotId < 0 || slotId >= this.slotEpoch.length) return;
    this.slotEpoch[slotId] = 0;
    this.slotChanged[slotId] = 0;
    this.slotMoved[slotId] = 0;
    const o = slotId * POSE_FLOATS;
    for (let i = 0; i < POSE_FLOATS; i++) this.poseFrom[o + i] = this.poseTo[o + i]!;
  }

  /**
   * The buffered snapshot's frame id, or null when {@link sample} would return
   * null; reads the header field without decoding any row.
   */
  latestFrameId(): number | null {
    return this.latest ? snapshotFrameId(this.latest) : null;
  }

  /** The buffered snapshot's tick index, or null when unpublished. */
  latestTickIndex(): number | null {
    return this.latest ? snapshotTickIndex(this.latest) : null;
  }

  /**
   * Decode the buffered snapshot into the scratch rows. The buffer is private
   * (`push`/`pollShared` copy, `clear` and `installLayout` replace it) and the rows
   * are read-only to callers, so sampling again under the same {@link revision}
   * returns the same decoded result without decoding again.
   */
  sample(): SampledSnapshot | null {
    if (this.sampledAt === this.buffered) return this.sampledResult;
    this.sampledAt = this.buffered;
    if (!this.latest || !isPublishedSnapshot(this.latest)) return (this.sampledResult = null);
    const header = readSnapshotHeader(this.latest);
    const count = Math.min(header.actorCount, this.maxActors);
    const continuous = this.beginPoses(header.frameId, header.tickIndex, snapshotPoseTime(this.latest) ?? 0);
    if (!this.pendingFull) {
      const dirtyRows = this.dirtyRows;
      let dirtyCount = this.dirtyCount;
      if (continuous !== null) {
        // Rows that were moving and are not in this list (a sample that skipped a snapshot) settle on their pose.
        const mark = this.decodes;
        for (let d = 0; d < dirtyCount; d++) this.rowMark[dirtyRows[d]!] = mark;
        for (let m = 0; m < this.movingCount; m++) {
          const row = this.moving[m]!;
          if (row < count && this.rowMark[row] !== mark) {
            this.rowMark[row] = mark;
            dirtyRows[dirtyCount++] = row;
          }
        }
        this.dirtyCount = dirtyCount;
        this.movingCount = 0;
      }
      for (let d = 0; d < dirtyCount; d++) {
        const row = dirtyRows[d]!;
        if (row >= count) continue;
        const actor = readActorSlotInto(this.latest, row, this.scratch[row]!);
        if (continuous !== null) this.notePose(row, actor, continuous);
      }
      this.sampled.full = false;
      this.sampled.dirtyRows = dirtyRows;
      this.sampled.dirtyCount = dirtyCount;
    } else {
      const seenEpoch = this.epoch;
      if (continuous !== null) {
        this.epoch = (this.epoch + 1) >>> 0 || 1;
        this.movingCount = 0;
      }
      for (let i = 0; i < count; i++) {
        const actor = readActorSlotInto(this.latest, i, this.scratch[i]!);
        if (continuous === null) continue;
        const slot = actor.slotId;
        const known = slot >= 0 && slot < this.slotEpoch.length;
        const seen = known && this.slotEpoch[slot] === seenEpoch;
        if (known) this.slotEpoch[slot] = this.epoch;
        this.notePose(i, actor, continuous && seen);
      }
      this.sampled.full = true;
      this.sampled.dirtyRows = this.dirtyRows;
      this.sampled.dirtyCount = count;
    }
    this.sampled.frameId = header.frameId;
    this.sampled.tickIndex = header.tickIndex;
    this.sampled.actorCount = count;
    return (this.sampledResult = this.sampled);
  }

  /**
   * Pose the sampled rows for a frame drawn at `frameMs` (epoch milliseconds, the clock of
   * `SnapshotHeader.poseTimeMs`): every slot that moved between the last two decoded poses is written into the
   * sample's rows at the time the frame shows ({@link SnapshotPresentationClock}), between those poses. Call it after
   * {@link sample} on every frame that draws. Returns the moved rows as an incremental sample, to apply when the
   * buffered snapshot was already applied, or null when nothing moves. A slot shows its newest pose as it is when
   * the snapshot carries no pose time, and when the slot is new, jumped, or its previous pose is from another
   * timeline (a pause, a load). Allocates nothing.
   *
   * `paired`: the newest pose is the logic frame this frame was meant to show (the host's frame driver paired them),
   * so every slot shows it as it is, with no delay and no interpolation; the rows return only when the frame before
   * drew slots between poses. The clock starts over, for the frames pairing breaks on.
   */
  present(frameMs: number, paired = false): SampledSnapshot | null {
    const sampled = this.sampledResult;
    if (!sampled || this.sampledAt !== this.buffered || this.poseTime <= 0) {
      this.settleCarries();
      this.shown = 0;
      this.shownFraction = 1;
      return null;
    }
    if (paired) return this.presentNewest(sampled);
    const shown = this.clock.displayTime(frameMs, this.poseTime);
    this.shown = shown;
    // Frame-paired clocks (water, tile animation) are linear in pose time: shown by the pose pair, before it too.
    const span = this.span;
    const fraction = span > 0 ? (shown - this.previousPoseTime) / span : 1;
    this.shownFraction = fraction < -1 ? -1 : fraction > 1 + MAX_EXTRAPOLATION ? 1 + MAX_EXTRAPOLATION : fraction;
    this.presentedSinceDecode = true;
    if (this.movingCount === 0) {
      this.settleCarries();
      return null;
    }
    const from = this.poseFrom;
    const to = this.poseTo;
    for (let m = 0; m < this.movingCount; m++) {
      const actor = this.scratch[this.moving[m]!]!;
      const slot = actor.slotId;
      const o = slot * POSE_FLOATS;
      const fromTime = this.slotFromTime[slot]!;
      let t = this.poseTime > fromTime ? (shown - fromTime) / (this.poseTime - fromTime) : 1;
      t = t < 0 ? 0 : t > 1 + MAX_EXTRAPOLATION ? 1 + MAX_EXTRAPOLATION : t;
      this.slotShownT[slot] = t;
      actor.position.x = from[o]! + (to[o]! - from[o]!) * t;
      actor.position.y = from[o + 1]! + (to[o + 1]! - from[o + 1]!) * t;
      actor.position.z = from[o + 2]! + (to[o + 2]! - from[o + 2]!) * t;
      // Normalized lerp along the shorter arc: a tick turns far less than the angle where it departs from a slerp.
      const ax = from[o + 3]!, ay = from[o + 4]!, az = from[o + 5]!, aw = from[o + 6]!;
      let bx = to[o + 3]!, by = to[o + 4]!, bz = to[o + 5]!, bw = to[o + 6]!;
      if (ax * bx + ay * by + az * bz + aw * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
      const qx = ax + (bx - ax) * t, qy = ay + (by - ay) * t, qz = az + (bz - az) * t, qw = aw + (bw - aw) * t;
      const length = Math.hypot(qx, qy, qz, qw);
      const rotation = actor.rotation;
      if (length > 0) {
        rotation.x = qx / length; rotation.y = qy / length; rotation.z = qz / length; rotation.w = qw / length;
      } else {
        rotation.x = to[o + 3]!; rotation.y = to[o + 4]!; rotation.z = to[o + 5]!; rotation.w = to[o + 6]!;
      }
      actor.scale.x = from[o + 7]! + (to[o + 7]! - from[o + 7]!) * t;
      actor.scale.y = from[o + 8]! + (to[o + 8]! - from[o + 8]!) * t;
      actor.scale.z = from[o + 9]! + (to[o + 9]! - from[o + 9]!) * t;
    }
    if (this.passing.size > 0) this.showCarries();
    this.drawnBetweenPoses = true;
    const presented = this.presented;
    presented.frameId = sampled.frameId;
    presented.tickIndex = sampled.tickIndex;
    presented.actorCount = sampled.actorCount;
    presented.dirtyCount = this.movingCount;
    return presented;
  }

  /** A paired frame: the decoded poses as they are, written back only over rows the last frame drew between poses. */
  private presentNewest(sampled: SampledSnapshot): SampledSnapshot | null {
    this.settleCarries();
    this.clock.reset();
    this.shown = 0;
    this.shownFraction = 1;
    this.presentedSinceDecode = false;
    if (!this.drawnBetweenPoses) return null;
    this.drawnBetweenPoses = false;
    const to = this.poseTo;
    for (let m = 0; m < this.movingCount; m++) {
      const actor = this.scratch[this.moving[m]!]!;
      const o = actor.slotId * POSE_FLOATS;
      this.slotShownT[actor.slotId] = 1;
      actor.position.x = to[o]!; actor.position.y = to[o + 1]!; actor.position.z = to[o + 2]!;
      actor.rotation.x = to[o + 3]!; actor.rotation.y = to[o + 4]!; actor.rotation.z = to[o + 5]!; actor.rotation.w = to[o + 6]!;
      actor.scale.x = to[o + 7]!; actor.scale.y = to[o + 8]!; actor.scale.z = to[o + 9]!;
    }
    if (this.movingCount === 0) return null;
    const presented = this.presented;
    presented.frameId = sampled.frameId;
    presented.tickIndex = sampled.tickIndex;
    presented.actorCount = sampled.actorCount;
    presented.dirtyCount = this.movingCount;
    return presented;
  }

  /**
   * The pose time the last {@link present} showed (epoch milliseconds), for what moves beside the poses on the same
   * ticks (the main Scene's Layer Camera); 0 when it showed the newest poses as they are.
   */
  get shownPoseTime(): number {
    return this.shown;
  }

  /**
   * Where the last {@link present} showed the simulation, as frame ids: between the previously decoded snapshot's
   * frame (`from`) and the decoded one's (`to`), `fraction` of the way by pose time (below 0 when it shows a time
   * before the previous pose, past 1 while a pose is late). Per-frame values
   * the worker sends tagged with a snapshot frame id (the water clock, tile animation time) are shown there, at the
   * time the poses are. `from` equals `to` and `fraction` is 1 when the two are not on one timeline.
   */
  shownFrames(out: { from: number; to: number; fraction: number }): { from: number; to: number; fraction: number } {
    const continuous = this.span > 0 && this.shown > 0;
    out.to = this.poseFrameId;
    out.from = continuous ? this.previousPoseFrameId : this.poseFrameId;
    out.fraction = continuous ? this.shownFraction : 1;
    return out;
  }

  /**
   * Start a decode's pose bookkeeping: null when the snapshot is the one already decoded (a re-posted pose), which
   * keeps the moving slots as they are; else whether its slots may move from their previous poses (both poses on one
   * timeline, close in time).
   */
  private beginPoses(frameId: number, tickIndex: number, poseTime: number): boolean | null {
    if (frameId === this.poseFrameId && tickIndex === this.poseTickIndex && poseTime === this.poseTime) return null;
    const span = poseTime - this.poseTime;
    const continuous = this.poseTime > 0 && poseTime > 0 && span > 0 && span <= MAX_INTERPOLATED_SPAN_MS;
    // Moving slots start from where the last frame drew them, when one drew since the last decode and before this pose.
    this.pairShownTime = continuous && this.presentedSinceDecode && this.shown > 0 && this.shown < poseTime ? this.shown : 0;
    this.presentedSinceDecode = false;
    this.previousPoseTime = this.poseTime;
    this.poseTime = poseTime;
    this.previousPoseFrameId = this.poseFrameId;
    this.poseFrameId = frameId;
    this.poseTickIndex = tickIndex;
    this.span = continuous ? span : 0;
    this.decodes = (this.decodes + 1) >>> 0 || 1;
    if (this.carries.length > 0) this.beginCarries(frameId);
    return continuous;
  }

  /**
   * Record a decoded row's pose as its slot's target. The slot moves from its last pose when `continuous`, unless the
   * row is shown as published (`SHOWN_AS_PUBLISHED`) or the change is a jump: the slot was still over the poses before
   * (a step from rest), or it now moves or turns `MAX_SPEED_CHANGE_SQUARED` times faster than it did.
   */
  private notePose(row: number, actor: ActorSlot, continuous: boolean): void {
    const slot = actor.slotId;
    if (slot < 0 || slot >= this.slotEpoch.length) return;
    const o = slot * POSE_FLOATS;
    const to = this.poseTo;
    const p = actor.position, q = actor.rotation, k = actor.scale;
    const dx = p.x - to[o]!, dy = p.y - to[o + 1]!, dz = p.z - to[o + 2]!;
    const changed = dx !== 0 || dy !== 0 || dz !== 0
      || q.x !== to[o + 3] || q.y !== to[o + 4] || q.z !== to[o + 5] || q.w !== to[o + 6]
      || k.x !== to[o + 7] || k.y !== to[o + 8] || k.z !== to[o + 9];
    let moved = false;
    if (changed) {
      const span = this.span;
      const dot = Math.abs(q.x * to[o + 3]! + q.y * to[o + 4]! + q.z * to[o + 5]! + q.w * to[o + 6]!);
      const turn = 1 - (dot > 1 ? 1 : dot);
      const speed = span > 0 ? (dx * dx + dy * dy + dz * dz) / (span * span) : 0;
      const turnRate = span > 0 ? turn / (span * span) : 0;
      if (continuous && span > 0 && (actor.flags & SHOWN_AS_PUBLISHED) === 0
        && this.slotChanged[slot] === ((this.decodes - 1) >>> 0 || 0xffffffff)) {
        const jumped = speed > MAX_SPEED_CHANGE_SQUARED * this.slotSpeed[slot]!
          || (turn > MIN_JUMP_TURN && turnRate > MAX_SPEED_CHANGE_SQUARED * this.slotTurn[slot]!);
        if (!jumped) {
          this.startPair(slot, o);
          moved = true;
        }
      }
      // A slot new to this timeline has no earlier speed: its next change starts from rest.
      this.slotChanged[slot] = continuous ? this.decodes : 0;
      this.slotSpeed[slot] = speed;
      this.slotTurn[slot] = turnRate;
    }
    to[o] = p.x; to[o + 1] = p.y; to[o + 2] = p.z;
    to[o + 3] = q.x; to[o + 4] = q.y; to[o + 5] = q.z; to[o + 6] = q.w;
    to[o + 7] = k.x; to[o + 8] = k.y; to[o + 9] = k.z;
    if (moved) {
      this.moving[this.movingCount++] = row;
      this.slotMoved[slot] = this.decodes;
    }
  }

  /**
   * Set the slot's pair start before its new target is written: where the last frame drew it, when the pair starts at
   * a shown time and the slot was moving in the previous pair; else its previous pose.
   */
  private startPair(slot: number, o: number): void {
    const from = this.poseFrom;
    const to = this.poseTo;
    const previous = (this.decodes - 1) >>> 0 || 0xffffffff;
    if (this.pairShownTime <= 0 || this.slotMoved[slot] !== previous) {
      for (let i = 0; i < POSE_FLOATS; i++) from[o + i] = to[o + i]!;
      this.slotFromTime[slot] = this.previousPoseTime;
      return;
    }
    this.slotFromTime[slot] = this.pairShownTime;
    const t = this.slotShownT[slot]!;
    for (let k = 0; k < POSITION_SCALE_FLOATS.length; k++) {
      const i = o + POSITION_SCALE_FLOATS[k]!;
      from[i] = from[i]! + (to[i]! - from[i]!) * t;
    }
    const ax = from[o + 3]!, ay = from[o + 4]!, az = from[o + 5]!, aw = from[o + 6]!;
    let bx = to[o + 3]!, by = to[o + 4]!, bz = to[o + 5]!, bw = to[o + 6]!;
    if (ax * bx + ay * by + az * bz + aw * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
    const qx = ax + (bx - ax) * t, qy = ay + (by - ay) * t, qz = az + (bz - az) * t, qw = aw + (bw - aw) * t;
    const length = Math.hypot(qx, qy, qz, qw);
    if (length > 0) {
      from[o + 3] = qx / length; from[o + 4] = qy / length; from[o + 5] = qz / length; from[o + 6] = qw / length;
    } else {
      from[o + 3] = to[o + 3]!; from[o + 4] = to[o + 4]!; from[o + 5] = to[o + 5]!; from[o + 6] = to[o + 6]!;
    }
  }
}

export type SampledAudioPose = {
  slotId: number;
  position: AudioPose;
};

type PoseSource = {
  slotId: number;
  position: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number; w: number };
};

function writePoseRow(out: SampledAudioPose[], index: number, actor: PoseSource): void {
  const row =
    out[index] ??
    (out[index] = {
      slotId: 0,
      position: { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 },
    });
  row.slotId = actor.slotId;
  const pose = row.position;
  pose.x = actor.position.x;
  pose.y = actor.position.y;
  pose.z = actor.position.z;
  pose.qx = actor.rotation.x;
  pose.qy = actor.rotation.y;
  pose.qz = actor.rotation.z;
  pose.qw = actor.rotation.w;
}

/**
 * Fill `out` with the poses of the `slots` that appear in the snapshot,
 * without allocating per actor. Audio reads only the actors that spatial
 * voices emit from, so the rest of the snapshot is left alone.
 *
 * `rows` is the caller's slot-to-row memo. A remembered row is trusted only
 * after its slot id is re-read, so a steady snapshot costs one lookup per slot;
 * when rows move (an earlier actor despawned) or a slot is missing, one scan of
 * the snapshot's slot ids resolves every slot and refreshes the memo. Slot ids
 * are unique within a snapshot.
 */
export function writeSampledAudioPoses(
  sampled: { actorCount: number; actors: ReadonlyArray<PoseSource> },
  out: SampledAudioPose[],
  slots: ReadonlySet<number>,
  rows: Map<number, number> = new Map(),
): number {
  const count = sampled.actorCount;
  const actors = sampled.actors;
  let written = 0;
  for (const slotId of slots) {
    const row = rows.get(slotId);
    const actor = row !== undefined && row < count ? actors[row] : undefined;
    if (!actor || actor.slotId !== slotId) {
      written = -1;
      break;
    }
    writePoseRow(out, written++, actor);
  }
  if (written < 0) {
    rows.clear();
    written = 0;
    for (let i = 0; i < count; i++) {
      const actor = actors[i]!;
      if (!slots.has(actor.slotId)) continue;
      rows.set(actor.slotId, i);
      writePoseRow(out, written++, actor);
    }
  }
  out.length = written;
  return written;
}
