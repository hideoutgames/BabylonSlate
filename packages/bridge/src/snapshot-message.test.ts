import { describe, expect, it } from "vitest";
import {
  SNAPSHOT_DIRTY_FLAG_FULL,
  SNAPSHOT_DIRTY_FLAG_TRACKED,
  SNAPSHOT_HEADER_FLOATS,
  actorSlotOffset,
  snapshotDirtyBitsetWords,
  snapshotDirtyMetaOffset,
} from "./layout";
import { markSnapshotDirtyRow, snapshotDirtyView, writeActorSlot, writeSnapshotDirtyMeta, writeSnapshotHeader } from "./snapshot-buffer";
import { SnapshotMessageReader, SnapshotMessageWriter, type SnapshotMessageContent } from "./snapshot-message";

const CAPACITY = 256;
const HEADER_AND_META_BYTES = (19 + 2) * 4;
const ROW_BYTES = 17 * 4;

/** Writes publish `serial` of `xs` into the writer's snapshot, with the rows changed in it and the one before. */
function publish(writer: SnapshotMessageWriter, serial: number, xs: readonly number[], dirty: readonly number[] | "all") {
  writeSnapshotHeader(writer.snapshot, { frameId: serial + 0xff80_0000, tickIndex: serial, actorCount: xs.length, scriptMs: 0.5, physicsMs: 0.25, seq: serial * 2, poseTimeMs: 1_700_000_000_000 + serial });
  xs.forEach((x, slotId) => writeActorSlot(writer.snapshot, slotId, { slotId, position: { x, y: 0.1, z: -x }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 2, z: 3 }, flags: 1 }));
  const view = snapshotDirtyView(writer.snapshot, CAPACITY)!;
  writeSnapshotDirtyMeta(view, serial, SNAPSHOT_DIRTY_FLAG_TRACKED | (dirty === "all" ? SNAPSHOT_DIRTY_FLAG_FULL : 0), xs.length, true);
  if (dirty !== "all") for (const row of dirty) markSnapshotDirtyRow(view, row);
}
/** As a post does: the message is copied, and the writer's buffer is its own again. */
const posted = (content: Readonly<SnapshotMessageContent>) => ({ payload: content.payload.slice(0), changedRows: content.changedRows });
/** What a reader may look at: the header and live rows, and the dirty words of those rows. */
function readable(snapshot: Float32Array, rows: number): number[] {
  const words = new Uint32Array(snapshot.buffer), dirty = snapshotDirtyMetaOffset(CAPACITY);
  return [...words.subarray(0, actorSlotOffset(rows)), ...words.subarray(dirty, dirty + 2 + snapshotDirtyBitsetWords(rows))];
}
const row = (count: number, x = 0) => Array.from({ length: count }, (_, index) => index + x);

describe("snapshot messages", () => {
  it("give the host the very words of the worker's snapshot, whatever changed", () => {
    const writer = new SnapshotMessageWriter(CAPACITY), reader = new SnapshotMessageReader(CAPACITY);
    let xs = row(100);
    const steps: Array<{ serial: number; change: (xs: number[]) => number[]; dirty: readonly number[] | "all"; changedRows: number }> = [
      { serial: 1, change: (at) => at, dirty: "all", changedRows: -1 },
      { serial: 2, change: (at) => at.map((x, index) => (index === 3 || index === 99 ? x + 0.1 : x)), dirty: [3, 99], changedRows: 2 },
      { serial: 3, change: (at) => at.map((x, index) => (index === 31 || index === 32 ? x - 7 : x)), dirty: [3, 31, 32, 99], changedRows: 4 },
      // Nothing moved in the last two publishes.
      { serial: 5, change: (at) => at, dirty: [], changedRows: -2 },
      // A spawn and a despawn.
      { serial: 6, change: (at) => [...at, 500], dirty: [100], changedRows: -1 },
      { serial: 7, change: (at) => at.slice(1), dirty: row(100), changedRows: -1 },
      { serial: 8, change: (at) => at.map((x) => x + 1), dirty: row(100), changedRows: -1 },
      { serial: 9, change: (at) => at.map((x, index) => (index ? x : 9)), dirty: [0], changedRows: 1 },
    ];
    for (const { serial, change, dirty, changedRows } of steps) {
      xs = change(xs);
      publish(writer, serial, xs, dirty);
      const message = posted(writer.write());
      expect(message.changedRows, `publish ${serial}`).toBe(changedRows === -2 ? 0 : changedRows);
      expect(readable(reader.apply(message), xs.length), `publish ${serial}`).toEqual(readable(writer.snapshot, xs.length));
    }
  });

  it("are as large as what changed, and never larger than every row", () => {
    const writer = new SnapshotMessageWriter(CAPACITY);
    const bytes = (serial: number, dirty: readonly number[] | "all") => {
      publish(writer, serial, row(200), dirty);
      const { payload, changedRows } = writer.write();
      return { bytes: payload.byteLength, changedRows };
    };
    const whole = HEADER_AND_META_BYTES + 200 * 64 + Math.ceil(200 / 32) * 4;
    expect(bytes(1, "all")).toEqual({ bytes: whole, changedRows: -1 });
    expect(bytes(2, row(12))).toEqual({ bytes: HEADER_AND_META_BYTES + 12 * ROW_BYTES, changedRows: 12 });
    expect(bytes(3, row(28))).toEqual({ bytes: HEADER_AND_META_BYTES + 32 * ROW_BYTES, changedRows: 28 });
    // Each changed row also names itself: from there on every row is the smaller message.
    expect(bytes(4, row(128)).changedRows).toBe(128);
    expect(bytes(5, row(192))).toEqual({ bytes: whole, changedRows: -1 });
  });

  it("hold every row once publishes were left out, for the same publish again, and after a restart", () => {
    const writer = new SnapshotMessageWriter(CAPACITY);
    const write = (serial: number) => { publish(writer, serial, row(50), [1]); return writer.write().changedRows; };
    expect(write(1)).toBe(-1);
    expect(write(2)).toBe(1);
    // A row stays marked for two publishes: one left out is still covered, two are not.
    expect(write(4)).toBe(1);
    expect(write(7)).toBe(-1);
    expect(write(7)).toBe(-1);
    expect(write(8)).toBe(1);
    writer.restart();
    expect(write(9)).toBe(-1);
  });

  it("are written in buffers the next ones reuse, though how many rows move changes", () => {
    const writer = new SnapshotMessageWriter(CAPACITY);
    const buffers = new Set<ArrayBuffer>();
    publish(writer, 1, row(100), "all");
    writer.write();
    for (let serial = 2; serial < 400; serial++) {
      publish(writer, serial, row(100), row(12 + (serial % 17)));
      buffers.add(writer.write().payload);
    }
    // 12 to 28 rows: room for 12, 16, 24 or 32.
    expect(buffers.size).toBe(4);
  });

  it("carry a snapshot without actors", () => {
    const writer = new SnapshotMessageWriter(CAPACITY), reader = new SnapshotMessageReader(CAPACITY);
    publish(writer, 1, [], "all");
    const message = posted(writer.write());
    expect(message.payload.byteLength).toBe(HEADER_AND_META_BYTES);
    expect(reader.apply(message).subarray(0, SNAPSHOT_HEADER_FLOATS)).toEqual(writer.snapshot.subarray(0, SNAPSHOT_HEADER_FLOATS));
  });
});
