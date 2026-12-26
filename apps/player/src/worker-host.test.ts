import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  SNAPSHOT_DIRTY_FLAG_FULL,
  SNAPSHOT_DIRTY_FLAG_TRACKED,
  SeqLockSnapshotPair,
  SnapshotMessageWriter,
  actorSlotOffset,
  markSnapshotDirtyRow,
  readSnapshotHeader,
  snapshotDirtyView,
  snapshotFloatCount,
  writeActorSlot,
  writeSnapshotDirtyMeta,
  writeSnapshotHeader,
  type BridgeHostMessage,
  type BridgeWorkerMessage,
  type CommandMessage,
} from "@haptic/bridge";
import { createPlayerWorkerHost } from "./worker-host";

class FakeWorker {
  static instance: FakeWorker;
  static events: string[] = [];
  onmessage: ((event: MessageEvent<BridgeWorkerMessage>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  terminate = vi.fn();
  constructor() { FakeWorker.instance = this; }
  posted: Array<{ message: BridgeHostMessage; transfer: Transferable[] }> = [];
  postMessage(message: BridgeHostMessage, transfer: Transferable[] = []) {
    this.posted.push({ message, transfer });
    if (message.channel === "snapshotLayoutAck") FakeWorker.events.push(`ack ${message.generation}`);
  }
  receive(message: BridgeWorkerMessage) {
    this.onmessage?.({ data: message } as MessageEvent<BridgeWorkerMessage>);
  }
}

const log = (message: string): CommandMessage => ({ type: "log", message, severity: "log", category: "console", frameId: 0 });
const CAPACITY = 64;
const layout: CommandMessage = { type: "snapshotLayout", capacity: CAPACITY, generation: 3 };

beforeEach(() => {
  FakeWorker.events = [];
  vi.stubGlobal("Worker", FakeWorker);
});
afterEach(() => vi.unstubAllGlobals());

function observe(host: ReturnType<typeof createPlayerWorkerHost>) {
  host.onCommand((command) => FakeWorker.events.push(command.type === "log" ? command.message : command.type));
}

it("dispatches a commands batch in order exactly as the same commands sent one by one", () => {
  const sequence = [log("a"), layout, log("b")];
  observe(createPlayerWorkerHost());
  for (const payload of sequence) FakeWorker.instance.receive({ channel: "command", payload });
  const alone = FakeWorker.events.splice(0);

  FakeWorker.instance.receive({ channel: "commands", payload: sequence });
  // The layout is acknowledged before its handlers run, inside a batch too.
  expect(alone).toEqual(["a", "ack 3", "snapshotLayout", "b"]);
  expect(FakeWorker.events).toEqual(alone);
});

it("keeps the whole snapshot of a worker that sends what changed, answers every pose and moves only a frame's own input", () => {
  // The breaks: a pose left unanswered, which stops the worker's poses; an envelope made for every answer and signal.
  const host = createPlayerWorkerHost();
  const seen: Array<{ length: number; x: number[]; tick: number }> = [];
  let refuse = false;
  host.onSnapshot((snapshot) => {
    if (refuse) throw new Error("consumer");
    seen.push({ length: snapshot.length, x: [0, 1, 2].map((row) => snapshot[actorSlotOffset(row) + 1]!), tick: readSnapshotHeader(snapshot).tickIndex });
  });
  const worker = FakeWorker.instance;
  const carried: Array<{ channel: string; payload: unknown; moved: Transferable[] }> = [];
  const post = worker.postMessage.bind(worker);
  vi.spyOn(worker, "postMessage").mockImplementation((message, transfer = []) => {
    carried.push({ channel: message.channel, payload: "payload" in message ? message.payload : message.channel === "frame" ? message.input : undefined, moved: [...transfer] });
    post(message, transfer);
  });
  worker.receive({ channel: "command", payload: layout });
  carried.length = 0;
  worker.posted.length = 0;
  const writer = new SnapshotMessageWriter(CAPACITY);
  const message = (tick: number, xs: number[], changed: number[] | null): Extract<BridgeWorkerMessage, { channel: "snapshot" }> => {
    const dirty = snapshotDirtyView(writer.snapshot, CAPACITY)!;
    writeSnapshotHeader(writer.snapshot, { frameId: tick, tickIndex: tick, actorCount: 3, scriptMs: 0, physicsMs: 0, layoutGeneration: 3 });
    xs.forEach((x, slotId) => writeActorSlot(writer.snapshot, slotId, { slotId, position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, flags: 1 }));
    writeSnapshotDirtyMeta(dirty, tick, changed ? SNAPSHOT_DIRTY_FLAG_TRACKED : SNAPSHOT_DIRTY_FLAG_TRACKED | SNAPSHOT_DIRTY_FLAG_FULL, 3, true);
    for (const row of changed ?? []) markSnapshotDirtyRow(dirty, row);
    const { payload, changedRows } = writer.write();
    return { channel: "snapshot", payload: payload.slice(0), changedRows, generation: 3 };
  };
  worker.receive(message(1, [1, 2, 3], null));
  worker.receive({ ...message(2, [1, 20, 3], [1]), generation: 2 });
  worker.receive(message(3, [1, 20, 30], [1, 2]));
  const length = snapshotFloatCount(CAPACITY);
  expect(seen).toEqual([{ length, x: [1, 2, 3], tick: 1 }, { length, x: [1, 20, 30], tick: 3 }]);
  refuse = true;
  const refused = message(4, [1, 20, 31], [2]);
  expect(() => worker.receive(refused)).toThrow("consumer");
  expect(carried.map((entry) => entry.channel)).toEqual(Array(4).fill("snapshotReceived"));
  expect(carried.every((entry) => entry.moved.length === 0)).toBe(true);
  expect(new Set(worker.posted.map((entry) => entry.message)).size).toBe(1);

  carried.length = 0;
  worker.posted.length = 0;
  const inputs = [new ArrayBuffer(4), new ArrayBuffer(8)];
  host.postFrame({ serial: 1, frameTimeMs: 10, deltaSeconds: 0, input: inputs[0]! });
  host.postFrame({ serial: 2, frameTimeMs: 20, deltaSeconds: 0.01, input: inputs[1]! });
  host.postFrame({ serial: 3, frameTimeMs: 30, deltaSeconds: 0.01, input: null });
  expect(carried.map((entry) => entry.channel)).toEqual(["frame", "frame", "frame"]);
  inputs.forEach((buffer, index) => {
    expect(carried[index]!.payload).toBe(buffer);
    expect(carried[index]!.moved).toEqual([buffer]);
  });
  expect(carried[2]).toMatchObject({ payload: null, moved: [] });
  expect(worker.posted[0]!.message).toBe(worker.posted[2]!.message);
  expect(worker.posted[0]!.transfer).toBe(worker.posted[1]!.transfer);
});

it("refuses a layout whose shared memory arrived as a copy, showing it to nobody, and takes the one sent instead", () => {
  const host = createPlayerWorkerHost();
  observe(host);
  const poses: number[] = [];
  host.onSnapshot((snapshot) => poses.push(readSnapshotHeader(snapshot).tickIndex));
  const worker = FakeWorker.instance;
  const shared = SeqLockSnapshotPair.create(CAPACITY).sharedBuffers()!;
  const copy = (buffer: SharedArrayBuffer) => new ArrayBuffer(buffer.byteLength) as unknown as SharedArrayBuffer;
  worker.receive({ channel: "command", payload: { ...layout, shared: { ...shared, bufferB: copy(shared.bufferB) } } });
  expect(worker.posted.map((entry) => entry.message)).toEqual([{ channel: "snapshotLayoutRefused", generation: 3 }]);
  expect(FakeWorker.events).toEqual([]);

  worker.receive({ channel: "command", payload: layout });
  expect(FakeWorker.events).toEqual(["ack 3", "snapshotLayout"]);
  const writer = new SnapshotMessageWriter(CAPACITY);
  writeSnapshotHeader(writer.snapshot, { frameId: 1, tickIndex: 9, actorCount: 0, scriptMs: 0, physicsMs: 0, layoutGeneration: 3 });
  worker.receive({ channel: "snapshot", generation: 3, ...writer.write() });
  expect(poses).toEqual([9]);

  worker.posted.length = 0;
  worker.receive({ channel: "command", payload: { ...layout, generation: 4, shared } });
  expect(worker.posted.map((entry) => entry.message)).toEqual([{ channel: "snapshotLayoutAck", generation: 4 }]);
});

it("reports each frame answer, and each shared pose notice of the installed layout, with its frame", () => {
  const host = createPlayerWorkerHost();
  const done: Array<[number, number]> = [];
  const notified: number[] = [];
  host.onFrameDone((serial, frameId) => done.push([serial, frameId]));
  host.onSnapshotNotify!((frameId) => notified.push(frameId));
  FakeWorker.instance.receive({ channel: "command", payload: layout });
  FakeWorker.instance.receive({ channel: "frameDone", serial: 7, frameId: 40 });
  FakeWorker.instance.receive({ channel: "snapshotNotify", generation: 2, frameId: 41 });
  FakeWorker.instance.receive({ channel: "snapshotNotify", generation: 3, frameId: 42 });
  expect(done).toEqual([[7, 40]]);
  expect(notified).toEqual([42]);
});

it("hands the rest of a batch to nobody once a command's handler terminates the host", () => {
  const host = createPlayerWorkerHost();
  observe(host);
  host.onCommand((command) => { if (command.type === "log" && command.message === "a") host.terminate(); });
  FakeWorker.instance.receive({ channel: "commands", payload: [log("a"), log("b")] });
  expect(FakeWorker.events).toEqual(["a"]);
});

it("names where the worker failed when WebKit gives no message", () => {
  const host = createPlayerWorkerHost();
  const errors: string[] = [];
  host.onError((error) => errors.push(error.message));
  FakeWorker.instance.onerror?.({ message: "", filename: "https://example.test/player/worker-worker-entry.js", lineno: 12, colno: 7 } as ErrorEvent);
  expect(errors).toEqual(["The game worker failed to start or stopped unexpectedly (https://example.test/player/worker-worker-entry.js:12:7)."]);
});

it("reports a worker whose module never evaluates, and not one that started or was stopped", () => {
  vi.useFakeTimers();
  try {
    const errors: string[] = [];
    const silent = createPlayerWorkerHost();
    silent.onError((error) => errors.push(error.message));
    const started = createPlayerWorkerHost();
    started.onError((error) => errors.push(`started: ${error.message}`));
    FakeWorker.instance.receive({ channel: "ready" });
    const stopped = createPlayerWorkerHost();
    stopped.onError((error) => errors.push(`stopped: ${error.message}`));
    stopped.terminate();
    vi.advanceTimersByTime(10_000);
    expect(errors).toEqual(["The game worker did not start within 10 seconds: its module never finished loading."]);
  } finally { vi.useRealTimers(); }
});

it("remembers a failure no handler saw, and starts the start wait only once the boot attaches a handler", () => {
  vi.useFakeTimers();
  try {
    const crashed = createPlayerWorkerHost();
    FakeWorker.instance.onerror?.({ message: "Module failed to load" } as ErrorEvent);
    expect(crashed.failed()).toBe(true);

    // Prewarmed through a long download: the wait belongs to the boot that adopts it.
    const prewarmed = createPlayerWorkerHost();
    vi.advanceTimersByTime(30_000);
    expect(prewarmed.failed()).toBe(false);
    const errors: string[] = [];
    prewarmed.onError((error) => errors.push(error.message));
    vi.advanceTimersByTime(9_999);
    expect(errors).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(errors).toEqual(["The game worker did not start within 10 seconds: its module never finished loading."]);
    expect(prewarmed.failed()).toBe(true);
  } finally { vi.useRealTimers(); }
});
