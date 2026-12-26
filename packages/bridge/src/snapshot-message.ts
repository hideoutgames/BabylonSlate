import {
  SNAPSHOT_ACTOR_STRIDE,
  SNAPSHOT_DIRTY_FLAG_FULL,
  SNAPSHOT_DIRTY_FLAG_TRACKED,
  SNAPSHOT_DIRTY_META_WORDS,
  SNAPSHOT_HEADER_FLOATS,
  actorSlotOffset,
  snapshotDirtyBitsetWords,
  snapshotDirtyMetaOffset,
  snapshotFloatCount,
} from "./layout";

/**
 * Poses for a host without shared memory. The worker posts copies, never a transfer: a message holds the rows that
 * changed since the last one, and the host keeps the whole snapshot and writes them into it.
 *
 * WebKit counts an ArrayBuffer's bytes until its next full collection, also once the buffer was transferred on: a
 * snapshot handed back and forth looked to its collector like megabytes of new memory each second, on both threads. A
 * message's size therefore follows what moved.
 *
 * Everything is read and written as 32-bit words: header fields are raw integer bits, which a float copy may change.
 */

/** What one posted pose holds, besides its buffer; the fields of the bridge's `snapshot` message. */
export interface SnapshotMessageContent {
  /**
   * The snapshot's header and its dirty metadata (`[serial, flags]`), then either the changed rows, each its row index
   * and its values, or every row followed by the dirty-row bitset. May be longer than what it holds.
   */
  payload: ArrayBuffer;
  /** How many changed rows `payload` holds, or -1 when it holds every row. */
  changedRows: number;
}

const PREFIX_WORDS = SNAPSHOT_HEADER_FLOATS + SNAPSHOT_DIRTY_META_WORDS;
const ROW_WORDS = 1 + SNAPSHOT_ACTOR_STRIDE;
/** Buffers kept for the sizes used last: how many rows move changes a little from frame to frame. */
const KEPT_BUFFERS = 4;

/** Rows to make room for: at most a third more than asked, so that nearby counts share a buffer. */
function roomFor(rows: number): number {
  let size = 8;
  while (size < rows) size = size & (size - 1) ? (size / 3) * 4 : (size / 2) * 3;
  return size;
}

/** The worker's side: takes each snapshot and gives what to post for it. */
export class SnapshotMessageWriter {
  readonly maxActors: number;
  /** The snapshot to post, copied here by the caller before `write`. */
  readonly snapshot: Float32Array;
  private readonly words: Uint32Array;
  private readonly content: SnapshotMessageContent = { payload: new ArrayBuffer(0), changedRows: -1 };
  /** A post copies its buffer before it returns, so each is written over by a later message. */
  private readonly buffers: Uint32Array[] = [];
  private lastSerial = 0;
  private lastActorCount = -1;

  constructor(maxActors: number) {
    this.maxActors = maxActors;
    this.snapshot = new Float32Array(snapshotFloatCount(maxActors));
    this.words = new Uint32Array(this.snapshot.buffer);
  }

  grow(capacity: number): SnapshotMessageWriter {
    return capacity > this.maxActors ? new SnapshotMessageWriter(capacity) : this;
  }

  /** The next message holds every row: the host starts its snapshot over. */
  restart(): void {
    this.lastSerial = 0;
    this.lastActorCount = -1;
  }

  /**
   * What to post for `snapshot`, in an object and a buffer the next call reuses. The changed rows alone when the
   * snapshot names every row changed since the last message (a row stays marked for two publishes) and they take fewer
   * bytes than all of them; else every row.
   */
  write(): Readonly<SnapshotMessageContent> {
    const { words } = this;
    const actorCount = Math.min(this.maxActors, Math.max(0, Math.floor(this.snapshot[4]!)));
    const dirtyAt = this.maxActors > 0 ? snapshotDirtyMetaOffset(this.maxActors) : -1;
    const serial = dirtyAt < 0 ? 0 : words[dirtyAt]!, flags = dirtyAt < 0 ? 0 : words[dirtyAt + 1]!;
    const bitset = dirtyAt + SNAPSHOT_DIRTY_META_WORDS, bitsetWords = snapshotDirtyBitsetWords(actorCount);
    const wholeWords = PREFIX_WORDS + actorCount * SNAPSHOT_ACTOR_STRIDE + bitsetWords;
    const since = (serial - this.lastSerial) >>> 0;
    let changed = -1;
    if (this.lastSerial > 0 && since >= 1 && since <= 2 && actorCount === this.lastActorCount &&
      (flags & SNAPSHOT_DIRTY_FLAG_TRACKED) !== 0 && (flags & SNAPSHOT_DIRTY_FLAG_FULL) === 0) {
      changed = 0;
      for (let word = 0; word < bitsetWords; word++)
        for (let bits = words[bitset + word]!; bits !== 0; bits &= bits - 1) changed++;
      if (PREFIX_WORDS + roomFor(changed) * ROW_WORDS >= wholeWords) changed = -1;
    }
    const out = this.buffer(changed < 0 ? wholeWords : PREFIX_WORDS + roomFor(changed) * ROW_WORDS);
    for (let index = 0; index < SNAPSHOT_HEADER_FLOATS; index++) out[index] = words[index]!;
    out[SNAPSHOT_HEADER_FLOATS] = serial;
    out[SNAPSHOT_HEADER_FLOATS + 1] = flags;
    let to = PREFIX_WORDS;
    if (changed < 0) {
      const end = actorSlotOffset(actorCount);
      for (let index = SNAPSHOT_HEADER_FLOATS; index < end; index++) out[to++] = words[index]!;
      for (let word = 0; word < bitsetWords; word++) out[to++] = words[bitset + word]!;
    } else {
      for (let word = 0; word < bitsetWords; word++) {
        for (let bits = words[bitset + word]!; bits !== 0; bits &= bits - 1) {
          const row = (word << 5) + 31 - Math.clz32(bits & -bits);
          out[to++] = row;
          const start = actorSlotOffset(row);
          for (let index = 0; index < SNAPSHOT_ACTOR_STRIDE; index++) out[to++] = words[start + index]!;
        }
      }
    }
    this.lastSerial = serial;
    this.lastActorCount = actorCount;
    this.content.payload = out.buffer as ArrayBuffer;
    this.content.changedRows = changed;
    return this.content;
  }

  private buffer(length: number): Uint32Array {
    const kept = this.buffers.findIndex((entry) => entry.length === length);
    const buffer = kept < 0 ? new Uint32Array(length) : this.buffers.splice(kept, 1)[0]!;
    this.buffers.unshift(buffer);
    if (this.buffers.length > KEPT_BUFFERS) this.buffers.pop();
    return buffer;
  }
}

/** The host's side: the whole newest snapshot, in the layout every reader takes. */
export class SnapshotMessageReader {
  private snapshot: Float32Array;
  private words: Uint32Array;
  private readonly maxActors: number;

  constructor(maxActors: number) {
    this.maxActors = maxActors;
    this.snapshot = new Float32Array(snapshotFloatCount(maxActors));
    this.words = new Uint32Array(this.snapshot.buffer);
  }

  /**
   * Writes a message into the snapshot and returns it, valid until the next. Its dirty rows are the message's: those
   * that changed since the message before, which this host has applied, as messages arrive in order and none is lost.
   */
  apply(content: Readonly<SnapshotMessageContent>): Float32Array {
    const { words } = this;
    const from = new Uint32Array(content.payload);
    for (let index = 0; index < SNAPSHOT_HEADER_FLOATS; index++) words[index] = from[index]!;
    if (this.maxActors <= 0) return this.snapshot;
    const actorCount = Math.min(this.maxActors, Math.max(0, Math.floor(this.snapshot[4]!)));
    const dirtyAt = snapshotDirtyMetaOffset(this.maxActors), bitset = dirtyAt + SNAPSHOT_DIRTY_META_WORDS;
    const bitsetWords = snapshotDirtyBitsetWords(actorCount);
    words[dirtyAt] = from[SNAPSHOT_HEADER_FLOATS]!;
    words[dirtyAt + 1] = from[SNAPSHOT_HEADER_FLOATS + 1]!;
    let at = PREFIX_WORDS;
    if (content.changedRows < 0) {
      const end = actorSlotOffset(actorCount);
      for (let index = SNAPSHOT_HEADER_FLOATS; index < end; index++) words[index] = from[at++]!;
      for (let word = 0; word < bitsetWords; word++) words[bitset + word] = from[at++]!;
      return this.snapshot;
    }
    words.fill(0, bitset, bitset + bitsetWords);
    for (let changed = 0; changed < content.changedRows; changed++) {
      const row = from[at++]!;
      words[bitset + (row >>> 5)]! |= 1 << (row & 31);
      const start = actorSlotOffset(row);
      for (let index = 0; index < SNAPSHOT_ACTOR_STRIDE; index++) words[start + index] = from[at++]!;
    }
    return this.snapshot;
  }
}
