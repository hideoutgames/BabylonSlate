import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  SeqLockSnapshotPair,
  readSnapshotHeader,
  snapshotFloatCount,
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

it("hands back each snapshot and sends each frame signal in one reused envelope, moving that frame's own input", () => {
  // The break: an envelope and a transfer list made for every snapshot handed back and every frame signal, each frame.
  // A post clones and detaches before it returns, so the reuse is safe only if each post carries its own buffer.
  const host = createPlayerWorkerHost();
  const lengths: number[] = [];
  host.onSnapshot((buffer) => lengths.push(buffer.length));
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
  const first = new ArrayBuffer(8);
  const second = new ArrayBuffer(16);
  // A pose of an older layout goes straight back too.
  const stale = new ArrayBuffer(4);
  worker.receive({ channel: "snapshot", payload: first, generation: 3 });
  worker.receive({ channel: "snapshot", payload: stale, generation: 2 });
  worker.receive({ channel: "snapshot", payload: second, generation: 3 });
  expect(lengths).toEqual([2, 4]);
  expect(carried.map((entry) => entry.channel)).toEqual(["recycleSnapshot", "recycleSnapshot", "recycleSnapshot"]);
  [first, stale, second].forEach((buffer, index) => {
    expect(carried[index]!.payload).toBe(buffer);
    expect(carried[index]!.moved).toHaveLength(1);
    expect(carried[index]!.moved[0]).toBe(buffer);
  });
  expect(new Set(worker.posted.map((entry) => entry.message)).size).toBe(1);
  expect(new Set(worker.posted.map((entry) => entry.transfer)).size).toBe(1);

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
  const pose = new Float32Array(snapshotFloatCount(CAPACITY));
  writeSnapshotHeader(pose, { frameId: 1, tickIndex: 9, actorCount: 0, scriptMs: 0, physicsMs: 0, layoutGeneration: 3 });
  worker.receive({ channel: "snapshot", generation: 3, payload: pose.buffer });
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

it("counts a prewarmed worker that errors after its start, before a game runs in it, as failed", () => {
  const host = createPlayerWorkerHost();
  FakeWorker.instance.receive({ channel: "ready" });
  FakeWorker.instance.onerror?.({ message: "the physics engine did not load" } as ErrorEvent);
  // The boot then starts another one in its place.
  expect(host.failed()).toBe(true);
});

it("leaves the uncaught errors of a running game's worker to its own runtime diagnostics", () => {
  const host = createPlayerWorkerHost();
  const failures: string[] = [];
  host.onError((error) => failures.push(error.message));
  FakeWorker.instance.receive({ channel: "ready" });
  host.gameRunning();
  FakeWorker.instance.onerror?.({ message: "TypeError: x is undefined", preventDefault() {} } as unknown as ErrorEvent);
  expect(failures).toEqual([]);
  expect(host.failed()).toBe(false);
});
