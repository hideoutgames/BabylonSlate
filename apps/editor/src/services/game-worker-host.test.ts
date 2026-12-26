import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import { resetSessionTrail, sessionTrailEvents } from "@haptic/core";
import { createGameWorkerHost, disposePrewarmedGameWorker, preloadPrewarmedGameWorkerPhysics, prewarmGameWorker } from "./game-worker-host";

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

function observe(host: ReturnType<typeof createGameWorkerHost>) {
  host.onCommand((command) => FakeWorker.events.push(command.type === "log" ? command.message : command.type));
}

it("dispatches a commands batch in order exactly as the same commands sent one by one", () => {
  const sequence = [log("a"), layout, log("b")];
  observe(createGameWorkerHost());
  for (const payload of sequence) FakeWorker.instance.receive({ channel: "command", payload });
  const alone = FakeWorker.events.splice(0);

  FakeWorker.instance.receive({ channel: "commands", payload: sequence });
  // The layout is acknowledged before its handlers run, inside a batch too.
  expect(alone).toEqual(["a", "ack 3", "snapshotLayout", "b"]);
  expect(FakeWorker.events).toEqual(alone);
});

it("keeps the whole snapshot of a worker that sends what changed, answers every pose and moves only a frame's own input", () => {
  // The breaks: a pose left unanswered, which stops the worker's poses; an envelope made for every answer and signal.
  const host = createGameWorkerHost();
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
  // A frame without input moves nothing.
  expect(carried[2]).toMatchObject({ payload: null, moved: [] });
  expect(worker.posted[0]!.message).toBe(worker.posted[2]!.message);
  expect(worker.posted[0]!.transfer).toBe(worker.posted[1]!.transfer);
});

it("refuses a layout whose shared memory arrived as a copy, showing it to nobody, and takes the one sent instead", () => {
  const host = createGameWorkerHost();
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

it("reports each frame answer with the frame its poses may be shown up to, and each shared pose notice of the installed layout", () => {
  const host = createGameWorkerHost();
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
  const host = createGameWorkerHost();
  observe(host);
  host.onCommand((command) => { if (command.type === "log" && command.message === "a") host.terminate(); });
  FakeWorker.instance.receive({ channel: "commands", payload: [log("a"), log("b")] });
  expect(FakeWorker.events).toEqual(["a"]);
});

it("moves a navmesh buffer to the worker but still clones the load catalog the next session reuses", () => {
  const host = createGameWorkerHost();
  const startup = new Uint8Array([1, 2, 3]);
  const buffer = new Uint8Array([4, 5, 6]).buffer;
  host.postControl({ type: "load", sceneAssetGuid: "level", sceneNavmeshBytes: { level: startup } });
  host.postControl({ type: "loadNavMesh", bytes: buffer });
  host.postControl({ type: "loadNavMesh" });

  expect(FakeWorker.instance.posted.map(({ transfer }) => transfer)).toEqual([[], [buffer], []]);
});

it("reports a worker that fails to load or evaluate, with its location, instead of staying silent", () => {
  const host = createGameWorkerHost();
  const failures: string[] = [];
  host.onFailure((message) => failures.push(message));
  FakeWorker.instance.onerror?.({ message: "SyntaxError: Unexpected token", filename: "worker-entry.js", lineno: 3, colno: 7,
    preventDefault() {} } as unknown as ErrorEvent);
  expect(failures).toEqual(["The Play worker failed to start: SyntaxError: Unexpected token (worker-entry.js:3:7)"]);
});

it("reports a message the worker cannot deserialize", () => {
  const host = createGameWorkerHost();
  const failures: string[] = [];
  host.onFailure((message) => failures.push(message));
  FakeWorker.instance.onmessageerror?.({} as MessageEvent);
  expect(failures).toEqual(["The Play worker could not read a message from the game runtime."]);
});

it("reports a worker whose module never evaluates within the session boundary timeout, and only once", () => {
  vi.useFakeTimers();
  try {
    const host = createGameWorkerHost();
    const failures: string[] = [];
    host.onFailure((message) => failures.push(message));
    vi.advanceTimersByTime(9_999);
    expect(failures).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(failures).toEqual(["The Play worker did not start within 10 seconds: its module never finished loading."]);
    FakeWorker.instance.onerror?.({ message: "late", preventDefault() {} } as unknown as ErrorEvent);
    expect(failures).toHaveLength(1);
  } finally { vi.useRealTimers(); }
});

it("does not report a worker that started, nor one the host terminated", () => {
  vi.useFakeTimers();
  try {
    const started = createGameWorkerHost();
    const failures: string[] = [];
    started.onFailure((message) => failures.push(message));
    FakeWorker.instance.receive({ channel: "ready" });
    const stopped = createGameWorkerHost();
    stopped.onFailure((message) => failures.push(message));
    stopped.terminate();
    vi.advanceTimersByTime(20_000);
    expect(failures).toEqual([]);
  } finally { vi.useRealTimers(); }
});

it("leaves a started worker's uncaught errors to its own runtime diagnostics", () => {
  const host = createGameWorkerHost();
  const failures: string[] = [];
  host.onFailure((message) => failures.push(message));
  FakeWorker.instance.receive({ channel: "ready" });
  FakeWorker.instance.onerror?.({ message: "TypeError: x is undefined", preventDefault() {} } as unknown as ErrorEvent);
  expect(failures).toEqual([]);
  // It still reaches the session trail, for a report of a page that stops after it.
  expect(sessionTrailEvents().at(-1)).toMatchObject({ kind: "game worker", detail: "error after its start: TypeError: x is undefined" });
  resetSessionTrail();
});

describe("prewarmed session worker", () => {
  afterEach(() => {
    // Leave no prewarmed worker to the next test.
    disposePrewarmedGameWorker();
  });

  it("is the next session's worker, having loaded the Scene's physics engine before the session's boot content", () => {
    prewarmGameWorker();
    const prewarmed = FakeWorker.instance;
    preloadPrewarmedGameWorkerPhysics("3d", "https://editor.test/havok/HavokPhysics.wasm");
    preloadPrewarmedGameWorkerPhysics("3d", "https://editor.test/havok/HavokPhysics.wasm");
    // Play asks again at its start: the idle worker is kept, not replaced.
    prewarmGameWorker();
    expect(FakeWorker.instance).toBe(prewarmed);
    const host = createGameWorkerHost();
    host.postControl({ type: "load", sceneAssetGuid: "level" });
    expect(FakeWorker.instance).toBe(prewarmed);
    expect(prewarmed.posted.map(({ message }) => message.channel === "control" ? message.payload.type : message.channel))
      .toEqual(["preloadPhysics", "load"]);
    // The session owns it now: disposing the prewarm later does not stop it.
    disposePrewarmedGameWorker();
    expect(prewarmed.terminate).not.toHaveBeenCalled();
  });

  it("stays ready for a later session until it is disposed, which terminates it once", () => {
    prewarmGameWorker();
    const prewarmed = FakeWorker.instance;
    disposePrewarmedGameWorker();
    disposePrewarmedGameWorker();
    expect(prewarmed.terminate).toHaveBeenCalledOnce();
    createGameWorkerHost();
    expect(FakeWorker.instance).not.toBe(prewarmed);
  });

  it("is replaced, and terminated, when it failed to start before the next prewarm", () => {
    prewarmGameWorker();
    const failed = FakeWorker.instance;
    failed.onerror?.({ message: "SyntaxError", preventDefault() {} } as unknown as ErrorEvent);
    prewarmGameWorker();
    expect(failed.terminate).toHaveBeenCalledOnce();
    expect(FakeWorker.instance).not.toBe(failed);
  });

  it("is replaced by a new worker when it failed to start", () => {
    prewarmGameWorker();
    const failed = FakeWorker.instance;
    failed.onerror?.({ message: "SyntaxError", preventDefault() {} } as unknown as ErrorEvent);
    const host = createGameWorkerHost();
    const failures: string[] = [];
    host.onFailure((message) => failures.push(message));
    expect(failed.terminate).toHaveBeenCalledOnce();
    expect(FakeWorker.instance).not.toBe(failed);
    expect(failures).toEqual([]);
  });
});

it("names the failure when the worker's script could not be fetched, which reports a bare error event", () => {
  const host = createGameWorkerHost();
  const failures: string[] = [];
  host.onFailure((message) => failures.push(message));
  FakeWorker.instance.onerror?.({ preventDefault() {} } as unknown as ErrorEvent);
  expect(failures).toEqual(["The Play worker failed to start: its module could not be loaded"]);
});
