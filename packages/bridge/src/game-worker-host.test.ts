import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BridgeHostMessage, BridgeWorkerMessage, CommandMessage } from "./channels";
import { createGameWorkerHost, type GameWorkerHostOptions } from "./game-worker-host";
import { SeqLockSnapshotPair } from "./seq-lock";

class FakeWorker {
  onmessage: ((event: MessageEvent<BridgeWorkerMessage>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  terminate = vi.fn();
  posted: Array<{ message: BridgeHostMessage; transfer: Transferable[] }> = [];
  postMessage(message: BridgeHostMessage, transfer: Transferable[] = []) { this.posted.push({ message: { ...message }, transfer: [...transfer] }); }
  receive(message: BridgeWorkerMessage) { this.onmessage?.({ data: message } as MessageEvent<BridgeWorkerMessage>); }
  fail(message: string, preventDefault = () => {}) {
    this.onerror?.({ message, filename: "worker.js", lineno: 3, colno: 7, preventDefault } as unknown as ErrorEvent);
  }
}

const log = (message: string): CommandMessage => ({ type: "log", message, severity: "log", category: "console", frameId: 0 });
const layout: CommandMessage = { type: "snapshotLayout", capacity: 64, generation: 3 };

function start(options: Partial<GameWorkerHostOptions> = {}) {
  const worker = new FakeWorker();
  const trail: string[] = [];
  const host = createGameWorkerHost({
    worker: worker as unknown as Worker,
    describeFailure: (failure) => failure.kind === "error" ? `error ${failure.event.message}` : failure.kind === "timeout" ? `timeout ${failure.seconds}` : failure.kind,
    onTrail: (detail) => trail.push(detail),
    startWait: "creation",
    errorsFailUntil: "start",
    ...options,
  });
  const failures: string[] = [];
  return { worker, host, trail, failures, listen: () => host.onFailure((message) => failures.push(message)) };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("answers a layout before its handlers run, gives back every pose and hands out only those of the installed layout", () => {
  const { worker, host } = start();
  const heard: string[] = [];
  host.onCommand((command) => heard.push(`${command.type} after ${worker.posted.length} posts`));
  host.onSnapshot((pose) => { heard.push(`pose ${pose.length}`); if (pose.length === 4) throw new Error("consumer"); });
  host.onSnapshotNotify!((frameId) => heard.push(`notify ${frameId}`));
  host.onFrameDone((serial, frameId) => heard.push(`done ${serial} ${frameId}`));
  worker.receive({ channel: "commands", payload: [log("a"), layout] });
  const [stale, current, throwing] = [new ArrayBuffer(4), new ArrayBuffer(8), new ArrayBuffer(16)];
  worker.receive({ channel: "snapshot", payload: stale, generation: 2 });
  worker.receive({ channel: "snapshot", payload: current, generation: 3 });
  // The worker holds back poses until its buffers return, so a consumer that throws must not keep one.
  expect(() => worker.receive({ channel: "snapshot", payload: throwing, generation: 3 })).toThrow("consumer");
  worker.receive({ channel: "snapshotNotify", generation: 2, frameId: 8 });
  worker.receive({ channel: "snapshotNotify", generation: 3, frameId: 9 });
  worker.receive({ channel: "frameDone", serial: 5, frameId: 10 });
  expect(heard).toEqual(["log after 0 posts", "snapshotLayout after 1 posts", "pose 2", "pose 4", "notify 9", "done 5 10"]);
  expect(worker.posted.map(({ message, transfer }) => [message.channel, ...transfer])).toEqual([
    ["snapshotLayoutAck"], ["recycleSnapshot", stale], ["recycleSnapshot", current], ["recycleSnapshot", throwing],
  ]);
});

it("refuses a layout whose shared memory arrived as a copy", () => {
  const { worker, host } = start();
  const heard: string[] = [];
  host.onCommand((command) => heard.push(command.type));
  const shared = SeqLockSnapshotPair.create(64).sharedBuffers()!;
  const copy = new ArrayBuffer(shared.bufferB.byteLength) as unknown as SharedArrayBuffer;
  worker.receive({ channel: "command", payload: { ...layout, shared: { ...shared, bufferB: copy } } });
  expect(worker.posted.map(({ message }) => message)).toEqual([{ channel: "snapshotLayoutRefused", generation: 3 }]);
  expect(heard).toEqual([]);
});

it("reports a worker that errors before it starts, once", () => {
  const { worker, host, failures, listen, trail } = start();
  worker.fail("first");
  expect(host.failed()).toBe(true);
  // A prewarmed worker can fail before anything listens.
  listen();
  worker.fail("second");
  vi.advanceTimersByTime(20_000);
  expect(failures).toEqual(["error first"]);
  expect(trail).toEqual(["error: first (worker.js:3:7)", "failed: error first", "error: second (worker.js:3:7)"]);
});

it("leaves an error after the start to the worker's own diagnostic", () => {
  const { worker, host, failures, listen, trail } = start();
  listen();
  worker.receive({ channel: "ready" });
  worker.fail("late");
  expect(failures).toEqual([]);
  expect(host.failed()).toBe(false);
  expect(trail).toEqual(["error after its start: late (worker.js:3:7)"]);
});

it("fails on an error until the game runs, for a host that asks for it, though the worker has started", () => {
  const loading = start({ errorsFailUntil: "running" });
  loading.listen();
  loading.worker.receive({ channel: "ready" });
  loading.worker.fail("load");
  expect(loading.failures).toEqual(["error load"]);
  const running = start({ errorsFailUntil: "running" });
  running.listen();
  running.worker.receive({ channel: "ready" });
  running.host.gameRunning();
  running.worker.fail("late");
  expect(running.failures).toEqual([]);
  expect(running.host.failed()).toBe(false);
});

it("fails on a message it cannot read, also after the start", () => {
  const { worker, failures, listen } = start();
  listen();
  worker.receive({ channel: "ready" });
  worker.onmessageerror?.({} as MessageEvent);
  expect(failures).toEqual(["messageerror"]);
});

it("waits 10 seconds for the start, from its creation or from its first failure handler", () => {
  const early = start({ startWait: "creation" });
  const adopted = start({ startWait: "firstFailureHandler" });
  early.listen();
  vi.advanceTimersByTime(9_999);
  expect(early.failures).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(early.failures).toEqual(["timeout 10"]);
  vi.advanceTimersByTime(30_000);
  expect(adopted.host.failed()).toBe(false);
  adopted.listen();
  vi.advanceTimersByTime(9_999);
  expect(adopted.failures).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(adopted.failures).toEqual(["timeout 10"]);
});

it("keeps the page's own error handlers from an error it claims, and from no other", () => {
  const prevented = vi.fn();
  const claiming = start({ claimsErrors: true });
  claiming.worker.fail("start", prevented);
  expect(prevented).toHaveBeenCalledOnce();
  start().worker.fail("start", prevented);
  const running = start({ claimsErrors: true });
  running.worker.receive({ channel: "ready" });
  running.worker.fail("late", prevented);
  expect(prevented).toHaveBeenCalledOnce();
});

it("hears nothing more once terminated, the rest of a batch included", () => {
  const { worker, host, failures, listen } = start();
  const heard: string[] = [];
  listen();
  host.onCommand((command) => { if (command.type === "log") heard.push(command.message); host.terminate(); });
  worker.receive({ channel: "commands", payload: [log("a"), log("b")] });
  worker.receive({ channel: "command", payload: log("c") });
  worker.fail("late");
  vi.advanceTimersByTime(20_000);
  host.terminate();
  expect(heard).toEqual(["a"]);
  expect(failures).toEqual([]);
  expect(worker.terminate).toHaveBeenCalledOnce();
});
