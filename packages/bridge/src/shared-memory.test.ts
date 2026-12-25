import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";
import { snapshotFloatCount } from "./layout";
import { SeqLockSnapshotPair, type SharedSnapshotBuffers } from "./seq-lock";
import { SNAPSHOT_FLAG_VISIBLE, writeActorSlot, writeSnapshotHeader } from "./snapshot-buffer";
import { readActorSlot } from "./test-support/read-actor-slot";

afterEach(() => vi.unstubAllGlobals());

/** What another thread gets of `buffers`: posted memory that is not shared arrives as a copy. */
async function posted(buffers: SharedSnapshotBuffers): Promise<SharedSnapshotBuffers> {
  const { port1, port2 } = new MessageChannel();
  const received = new Promise<SharedSnapshotBuffers>((resolve) => port2.once("message", resolve));
  port1.postMessage(buffers);
  const result = await received;
  port1.close();
  return result;
}

describe("poses in shared memory without the SharedArrayBuffer constructor", () => {
  it("reach a reader that was posted the buffers when the page is cross-origin isolated", async () => {
    vi.stubGlobal("SharedArrayBuffer", undefined);
    vi.stubGlobal("crossOriginIsolated", true);
    const writer = SeqLockSnapshotPair.create(300, 5);
    const shared = writer.sharedBuffers();
    expect(shared).not.toBeNull();
    const reader = SeqLockSnapshotPair.fromSharedBuffers(300, await posted(shared!));

    const buffer = writer.beginWrite();
    writeSnapshotHeader(buffer, { tickIndex: 9, frameId: 7, actorCount: 1, scriptMs: 0, physicsMs: 0 });
    writeActorSlot(buffer, 0, { slotId: 0, flags: SNAPSHOT_FLAG_VISIBLE, position: { x: 1.5, y: 2, z: 3 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });
    writer.publish();

    const out = new Float32Array(snapshotFloatCount(300));
    expect(reader.tryRead(out)).toBe(true);
    expect(readActorSlot(out, 0).position).toEqual({ x: 1.5, y: 2, z: 3 });
    expect(reader.publishedFrameId()).toBe(7);
  });

  it("are not offered as shared when the page is not cross-origin isolated", () => {
    vi.stubGlobal("SharedArrayBuffer", undefined);
    vi.stubGlobal("crossOriginIsolated", false);
    expect(SeqLockSnapshotPair.create(8).sharedBuffers()).toBeNull();
  });

  it.each([
    ["refuses to clone it", () => { throw new DOMException("The object can not be cloned.", "DataCloneError"); }],
    ["clones a copy of it", () => new ArrayBuffer(65_536)],
  ])("are not offered as shared when the platform %s", (_case, clone) => {
    vi.stubGlobal("SharedArrayBuffer", undefined);
    vi.stubGlobal("crossOriginIsolated", true);
    vi.stubGlobal("structuredClone", clone);
    const pair = SeqLockSnapshotPair.create(8);
    expect(pair.sharedBuffers()).toBeNull();
    expect(pair.writerBuffer()).toHaveLength(snapshotFloatCount(8));
  });
});
