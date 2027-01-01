import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultBehaviourTree } from "@haptic/behaviour-tree";
import { createActor, createDefaultScene, createDefaultSceneLayer, createSaveStorageServer, type SaveGameStorage } from "@haptic/core";
import {
  readSnapshotHeader,
  snapshotActiveFloatCount,
  snapshotFloatCount,
  type BridgeHostMessage,
  type BridgeWorkerMessage,
  type CommandMessage,
  type ControlMessage,
  type RuntimeInspectorAction,
} from "@haptic/bridge";
// For this file's own driver; the worker module, loaded after a reset, takes its own.
import "./simulation-capture";
import { createInProcessRuntime, type RuntimeDriver } from "./driver";
import { createRuntimeFromLoad, runtimeOptionsFromLoadControl } from "./play-load";
import {
  createWorkerScheduler,
  type WorkerSchedulerHost,
} from "./worker-scheduler";

vi.mock("./play-load", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./play-load")>()),
  createRuntimeFromLoad: vi.fn(),
}));

interface ScheduledCallback {
  callback: (now: number) => void;
  cancelled: boolean;
}

function createHost(withAnimationFrame: boolean) {
  let now = 100;
  let nextHandle = 1;
  const callbacks = new Map<number, ScheduledCallback>();
  const host: WorkerSchedulerHost = {
    performance: { now: () => now },
    setTimeout: (callback) => {
      const handle = nextHandle++;
      callbacks.set(handle, { callback, cancelled: false });
      return handle;
    },
    clearTimeout: (handle) => {
      const scheduled = callbacks.get(handle);
      if (scheduled) scheduled.cancelled = true;
    },
  };

  if (withAnimationFrame) {
    host.requestAnimationFrame = (callback) => {
      const handle = nextHandle++;
      callbacks.set(handle, { callback, cancelled: false });
      return handle;
    };
    host.cancelAnimationFrame = (handle) => {
      const scheduled = callbacks.get(handle);
      if (scheduled) scheduled.cancelled = true;
    };
  }

  const runNext = (advanceMs: number): void => {
    now += advanceMs;
    const entry = [...callbacks.entries()].find(
      ([, value]) => !value.cancelled,
    );
    if (!entry) throw new Error("No scheduled worker callback");
    callbacks.delete(entry[0]);
    entry[1].callback(now);
  };

  return {
    host,
    runNext,
    activeCount: () =>
      [...callbacks.values()].filter((item) => !item.cancelled).length,
  };
}

describe.each([
  ["requestAnimationFrame", true],
  ["monotonic timer fallback", false],
] as const)("worker entry scheduler with %s", (_label, withAnimationFrame) => {
  it("rebases a paused clock without replacing its scheduled callback", () => {
    const harness = createHost(withAnimationFrame);
    const elapsed: number[] = [];
    const scheduler = createWorkerScheduler(harness.host, value => elapsed.push(value));
    scheduler.start(); harness.runNext(16); harness.runNext(20);
    scheduler.resetClock(); harness.runNext(300_000); harness.runNext(25);
    expect(elapsed).toEqual([0, 0.02, 0, 0.025]);
    expect(harness.activeCount()).toBe(1);
    scheduler.stop();
  });
  it("boots, repeatedly advances elapsed time, and stops cleanly", () => {
    const harness = createHost(withAnimationFrame);
    const advance = vi.fn();
    const scheduler = createWorkerScheduler(harness.host, advance);

    scheduler.start();
    scheduler.start();
    expect(harness.activeCount()).toBe(1);

    harness.runNext(16);
    harness.runNext(20);
    harness.runNext(25);
    // Each call also passes the clock reading its elapsed time ends at, which pose times are stamped from.
    expect(advance.mock.calls).toEqual([[0, 116], [0.02, 136], [0.025, 161]]);
    expect(harness.activeCount()).toBe(1);

    scheduler.stop();
    expect(harness.activeCount()).toBe(0);
    expect(() => harness.runNext(16)).toThrow("No scheduled worker callback");
    expect(advance).toHaveBeenCalledTimes(3);
  });
  it("keeps advancing after a frame throws", () => {
    const harness = createHost(withAnimationFrame);
    const advance = vi.fn().mockImplementationOnce(() => { throw new Error("tick failed"); });
    const scheduler = createWorkerScheduler(harness.host, advance);
    scheduler.start();
    expect(() => harness.runNext(16)).toThrow("tick failed");
    expect(harness.activeCount()).toBe(1);
    harness.runNext(20);
    expect(advance.mock.calls).toEqual([[0, 116], [0.02, 136]]);
    scheduler.stop();
  });
});

describe("worker entry snapshot transport", () => {
  type Post =
    | { kind: "snapshot"; frameId: number; buffer: ArrayBuffer }
    | { kind: "frameDone"; serial: number; frameId: number }
    /** `batch` numbers the worker message the command arrived in. */
    | { kind: "command"; command: CommandMessage; batch: number };
  let send: ((control: ControlMessage) => void) | undefined;
  afterEach(async () => {
    send?.({ type: "stop" });
    send = undefined;
    // The stopped worker reports it a task later; let that land before the stubs go.
    await new Promise((resolve) => setTimeout(resolve, 0));
    vi.unstubAllGlobals();
  });

  /** Boot the real worker entry against a host that recycles only when told to. */
  async function bootWorker(load: Extract<ControlMessage, { type: "load" }>, before: ControlMessage[] = [], beforeImport?: () => Promise<void>,
    postLayout?: (layout: Extract<CommandMessage, { type: "snapshotLayout" }>) => BridgeHostMessage) {
    vi.resetModules();
    await beforeImport?.();
    let now = 0;
    const frames: FrameRequestCallback[] = [];
    const listeners = new Map<string, (event: unknown) => void>();
    const host = {
      onmessage: undefined as ((event: { data: BridgeHostMessage }) => void) | undefined,
      performance: { now: () => now },
      requestAnimationFrame: (callback: FrameRequestCallback) => frames.push(callback),
      cancelAnimationFrame() {},
      addEventListener: (type: string, listener: (event: unknown) => void) => { listeners.set(type, listener); },
    };
    vi.stubGlobal("self", host);
    const deliver = (data: BridgeHostMessage) => host.onmessage!({ data });
    const posts: Post[] = [];
    // Each message as posted: a real post clones it, so what it carried is recorded now.
    const envelopes: Array<{ message: BridgeWorkerMessage; list?: unknown; carried?: CommandMessage[] }> = [];
    let batch = 0;
    let readyPosts = 0;
    vi.stubGlobal("postMessage", (message: BridgeWorkerMessage) => {
      if (message.channel === "ready") {
        readyPosts++;
        return;
      }
      const layout = message.channel === "command" && message.payload.type === "snapshotLayout" ? message.payload : null;
      const answer = layout && postLayout?.(layout);
      envelopes.push(message.channel === "commands" ? { message, list: message.payload, carried: [...message.payload] } : { message });
      if (message.channel === "snapshot") {
        const frameId = readSnapshotHeader(new Float32Array(message.payload)).frameId;
        posts.push({ kind: "snapshot", frameId, buffer: message.payload });
        return;
      }
      if (message.channel === "snapshotNotify") {
        return;
      }
      if (message.channel === "frameDone") {
        posts.push({ kind: "frameDone", serial: message.serial, frameId: message.frameId });
        return;
      }
      batch++;
      for (const command of message.channel === "commands" ? message.payload : [message.payload]) {
        posts.push({ kind: "command", command, batch });
        // Like the real hosts, acknowledge a layout change on a later task.
        if (command.type === "snapshotLayout") {
          queueMicrotask(() => deliver(answer ?? { channel: "snapshotLayoutAck", generation: command.generation }));
        }
      }
    });
    const emitted: CommandMessage[] = [];
    let runtime!: RuntimeDriver;
    let saveStorage!: SaveGameStorage;
    const hud = { ...createDefaultSceneLayer(), actors: [createActor("badge", "Badge", { classId: "SceneLayerActor" })] };
    vi.mocked(createRuntimeFromLoad).mockImplementation((control, onCommand, storage) => {
      saveStorage = storage!;
      runtime = createInProcessRuntime({
        ...runtimeOptionsFromLoadControl(control),
        // This fake host acknowledges no Scene load: the immediate in-process harness.
        deferSceneModelsReady: false, deferSceneLoadingPaint: false,
        preferSoftwarePhysics: true,
        sceneLayerLibrary: { hud },
        onCommand: (command) => {
          emitted.push(command);
          onCommand(command);
        },
      });
      return runtime;
    });
    await import("./worker-entry");
    // Evaluated: the module announces itself before any control arrives, and only then.
    const readyAtImport = readyPosts;
    send = (payload) => deliver({ channel: "control", payload });
    send(load);
    for (const control of before) send(control);
    send({ type: "play" });
    // A host-paced worker requests no animation frames: the host's signals run its frames.
    if (load.frameSource !== "host") await vi.waitFor(() => expect(frames.length).toBeGreaterThan(0));
    let serial = 0;
    return {
      selfFrames: () => frames.length,
      /** Deliver host frame signals, one display interval apart; returns the posts each one caused. */
      sendFrames(count: number, input: () => ArrayBuffer | null = () => null) {
        const caused: Post[][] = [];
        for (let i = 0; i < count; i++) {
          now += 1000 / 60;
          const before = posts.length;
          deliver({ channel: "frame", serial: ++serial, frameTimeMs: 1_700_000_000_000 + now, deltaSeconds: 1 / 60, input: input() });
          caused.push(posts.slice(before));
        }
        return caused;
      },
      hear: (type: string, event: unknown) => listeners.get(type)!(event), deliver, posts, envelopes, emitted, runtime, saveStorage: () => saveStorage, readyAtImport, readyPosts: () => readyPosts,
      runFrames(count: number) {
        for (let i = 0; i < count; i++) {
          now += 1000 / 60;
          frames.shift()!(now);
        }
      },
      kinds: (list = posts) => list.map((post) => post.kind === "command" ? post.command.type : post.kind),
      snapshots: () => posts.flatMap((post) => post.kind === "snapshot" ? [post] : []),
      newestFrame() {
        const buffer = new Float32Array(snapshotFloatCount(runtime.snapshotCapacity));
        expect(runtime.copySnapshot(buffer)).toBe(true);
        return readSnapshotHeader(buffer).frameId;
      },
    };
  }

  it("announces itself ready once, when its module has evaluated and before any control", async () => {
    const worker = await bootWorker({ type: "load", sceneAssetGuid: "main", scene: createDefaultScene() });
    worker.runFrames(3);
    expect(worker.readyAtImport).toBe(1);
    expect(worker.readyPosts()).toBe(1);
  });

  it("reports a rejection that nobody handled, but not the end of a wait that Code started without await", async () => {
    const worker = await bootWorker({ type: "load", sceneAssetGuid: "main", scene: createDefaultScene() });
    // Of the worker's own module instances.
    const { LatentCallAborted, RuntimeContinuationCancelled } = await import("./simulation-waits");
    const reported = (reason: unknown) => {
      const from = worker.emitted.length, preventDefault = vi.fn();
      worker.hear("unhandledrejection", { reason, preventDefault });
      return [worker.emitted.slice(from).flatMap((command) => command.type === "diagnostic" ? [command.message] : []), preventDefault.mock.calls.length];
    };
    expect(reported(new LatentCallAborted("A later texture replaced this one", null))).toEqual([[], 1]);
    expect(reported(new RuntimeContinuationCancelled("retriggered"))).toEqual([[], 1]);
    // A request that the game's own Code aborted is its own affair.
    expect(reported(Object.assign(new Error("aborted"), { name: "AbortError" }))).toEqual([["aborted"], 0]);
    expect(reported(new Error("broken"))).toEqual([["broken"], 0]);
  });

  it("holds poses at two outstanding transfers, then publishes the newest one before held markers", async () => {
    const { deliver, posts, emitted, runtime, runFrames, kinds, snapshots, newestFrame } = await bootWorker(
      { type: "load", sceneAssetGuid: "main", scene: { ...createDefaultScene(), actors: [createActor("prop", "Prop")] } });

    // The host never recycles: after two poses, ticks keep simulating
    // without queueing more transfers.
    runFrames(8);
    expect(kinds().indexOf("snapshot")).toBeLessThan(kinds().indexOf("sceneRealized"));
    expect(snapshots()).toHaveLength(2);

    // A SceneLayer realized meanwhile waits for a pose that includes it.
    runtime.createSceneLayer("hud");
    for (let i = 0; i < 50 && !emitted.some((command) => command.type === "sceneLayerRealized"); i++) {
      runFrames(1);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(emitted.some((command) => command.type === "sceneLayerRealized")).toBe(true);
    runFrames(3);
    expect(snapshots()).toHaveLength(2);
    expect(kinds()).not.toContain("sceneLayerRealized");

    let newest = newestFrame();
    expect(newest).toBeGreaterThan(snapshots()[1]!.frameId);
    let before = posts.length;
    deliver({ channel: "recycleSnapshot", payload: snapshots()[0]!.buffer });
    expect(kinds(posts.slice(before))).toEqual(["snapshot", "sceneLayerRealized"]);
    expect(snapshots()[2]!.frameId).toBe(newest);

    // Without a held marker, a returned buffer carries the newest skipped pose at once.
    runFrames(2);
    expect(snapshots()).toHaveLength(3);
    newest = newestFrame();
    expect(newest).toBeGreaterThan(snapshots()[2]!.frameId);
    before = posts.length;
    deliver({ channel: "recycleSnapshot", payload: snapshots()[1]!.buffer });
    expect(kinds(posts.slice(before))).toEqual(["snapshot"]);
    expect(snapshots()[3]!.frameId).toBe(newest);
  });

  it("posts a pose only when one was written: none while paused, the stepped one, then each tick's again", async () => {
    const { deliver, runFrames, kinds, snapshots, newestFrame } = await bootWorker(
      { type: "load", sceneAssetGuid: "main", scene: { ...createDefaultScene(), actors: [createActor("prop", "Prop")] } });
    // The host returns every pose at once, so backpressure never holds one back.
    let returned = 0;
    const frames = async (count: number) => {
      for (let i = 0; i < count; i++) {
        runFrames(1);
        while (returned < snapshots().length) deliver({ channel: "recycleSnapshot", payload: snapshots()[returned++]!.buffer });
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    };
    for (let i = 0; i < 100 && !kinds().includes("sceneRealized"); i++) await frames(1);
    await frames(4);
    const running = snapshots().length;
    await frames(6);
    const ticked = snapshots().slice(running);
    expect(ticked.length).toBeGreaterThan(0);
    // Every post carries a newer tick than the one before it: no pose is posted twice.
    for (let i = 1; i < ticked.length; i++) expect(ticked[i]!.frameId).toBeGreaterThan(ticked[i - 1]!.frameId);

    send!({ type: "setPaused", paused: true });
    await frames(2);
    const paused = snapshots().length;
    await frames(30);
    expect(snapshots()).toHaveLength(paused);

    // A step writes one pose; the next pump posts it, and then nothing again.
    send!({ type: "step" });
    await frames(1);
    expect(snapshots()).toHaveLength(paused + 1);
    expect(snapshots().at(-1)!.frameId).toBe(newestFrame());
    await frames(10);
    expect(snapshots()).toHaveLength(paused + 1);

    send!({ type: "setPaused", paused: false });
    await frames(4);
    expect(snapshots().length).toBeGreaterThan(paused + 1);
    expect(snapshots().at(-1)!.frameId).toBeGreaterThan(snapshots()[paused]!.frameId);
  });

  it("holds what a message starts right after the event a breakpoint stopped in", async () => {
    const radio = createActor("radio", "Radio", { classId: "Radio", components: [{ id: "speaker", classId: "AudioComponent", properties: {} }] });
    const { runtime, runFrames, posts } = await bootWorker(
      { type: "load", sceneAssetGuid: "main", scene: { ...createDefaultScene(), actors: [radio] } },
      [{ type: "loadScripts", scripts: [{
        assetGuid: "Radio.class", classId: "Radio", parentClassId: "Actor", anchors: [],
        source: `export async function onAudioFinished(ctx) {
          ctx.log("log", "Radio", "begins");
          ctx.breakpoints?.graph("Radio.class", "event-graph")?.hit("finished", "finished", ctx.self);
          await null;
          ctx.log("log", "Radio", "ends");
        }`,
        entryPoints: [{ name: "onAudioFinished", event: "onAudioFinished", isAsync: true, componentId: "speaker" }],
      }] }]);
    const sent = () => posts.flatMap((post) => post.kind === "command" ? [post.command] : []);
    const heard = () => sent().flatMap((command) => command.type === "log" && command.category === "Radio" ? [command.message] : []);
    const finish = () => send!({ type: "audioVoiceEnded", voiceId: "speaker" });
    await vi.waitFor(() => { runFrames(1); expect(runtime.getWorld().clock.tickIndex).toBeGreaterThan(0); });
    finish();
    await vi.waitFor(() => expect(heard()).toEqual(["begins", "ends"]));

    runtime.applyBreakpoints([{ assetGuid: "Radio.class", graphId: "event-graph", nodeId: "finished" }]);
    finish();
    await Promise.resolve();
    finish();
    // The stop's report leaves without another message to flush it.
    await vi.waitFor(() => expect(sent()).toContainEqual(expect.objectContaining({ type: "sessionPaused", paused: true })));
    expect(heard()).toEqual(["begins", "ends", "begins", "ends"]);
    runtime.applyBreakpoints([]);
    send!({ type: "setPaused", paused: false });
    await vi.waitFor(() => expect(heard()).toHaveLength(6));
  });

  it("sends a tick's commands as one batch in emission order, ahead of that tick's pose", async () => {
    const { deliver, posts, runtime, runFrames, snapshots } = await bootWorker(
      { type: "load", sceneAssetGuid: "main", scene: { ...createDefaultScene(), actors: [createActor("prop", "Prop")] } });
    runFrames(8);
    for (const pose of snapshots()) deliver({ channel: "recycleSnapshot", payload: pose.buffer });
    const runFrame = runtime.frame.bind(runtime);
    vi.spyOn(runtime, "frame").mockImplementation((elapsed, options) => {
      runFrame(elapsed, options);
      runtime.reportLog("first");
      runtime.reportLog("second");
    });

    // Take the first pump that posts a pose: every pump runs one game frame, which writes one.
    let frame: Post[] = [];
    for (let i = 0; i < 4 && !frame.some((post) => post.kind === "snapshot"); i++) {
      const before = posts.length;
      runFrames(1);
      frame = posts.slice(before);
    }
    const poseAt = frame.findIndex((post) => post.kind === "snapshot");
    expect(poseAt).toBeGreaterThan(1);
    const commands = frame.slice(0, poseAt).flatMap((post) => post.kind === "command" ? [post] : []);
    const logs = commands.filter((post) => post.command.type === "log");
    expect(logs.map((post) => post.command.type === "log" && post.command.message)).toEqual(["first", "second"]);
    expect(new Set(commands.map((post) => post.batch)).size).toBe(1);
  });

  it("posts every frame's batch and pose in reused envelopes, each carrying exactly its own commands and buffer", async () => {
    // The break: an array and an envelope made for each batch, and an envelope and transfer list for each pose, every
    // frame. A post clones before it returns, so reuse is safe only if no batch loses, repeats or mixes commands.
    const { deliver, envelopes, runtime, runFrames, snapshots } = await bootWorker(
      { type: "load", sceneAssetGuid: "main", scene: { ...createDefaultScene(), actors: [createActor("prop", "Prop")] } });
    runFrames(8);
    for (const pose of snapshots()) deliver({ channel: "recycleSnapshot", payload: pose.buffer });
    const runFrame = runtime.frame.bind(runtime);
    let tick = 0;
    vi.spyOn(runtime, "frame").mockImplementation((elapsed, options) => {
      runFrame(elapsed, options);
      runtime.reportLog(`tick ${++tick}`);
      // A longer batch on some ticks: a later, shorter one carries none of its commands.
      if (tick % 2) runtime.reportLog(`extra ${tick}`);
    });
    const from = envelopes.length;
    let returned = snapshots().length;
    for (let frame = 0; frame < 12; frame++) {
      runFrames(1);
      while (returned < snapshots().length) deliver({ channel: "recycleSnapshot", payload: snapshots()[returned++]!.buffer });
    }
    const batches = envelopes.slice(from).filter((entry) => entry.message.channel === "commands");
    const logs = batches.flatMap((entry) => entry.carried!.flatMap((command) =>
      command.type === "log" && /^(tick|extra) /.test(command.message) ? [command.message] : []));
    const expected = Array.from({ length: tick }, (_, index) => index + 1).flatMap((at) => at % 2 ? [`tick ${at}`, `extra ${at}`] : [`tick ${at}`]);
    expect(tick).toBeGreaterThan(3);
    expect(logs).toEqual(expected);
    expect(new Set(batches.map((entry) => entry.message)).size).toBe(1);
    expect(new Set(batches.map((entry) => entry.list)).size).toBe(2);
    const poses = envelopes.slice(from).filter((entry) => entry.message.channel === "snapshot");
    expect(poses.length).toBeGreaterThan(1);
    expect(new Set(poses.map((entry) => entry.message)).size).toBe(1);
  });

  it("flushes queued commands before the pose that releases a held reply, which then follows the pose alone", async () => {
    const { deliver, posts, runtime, runFrames, kinds, snapshots } = await bootWorker({
      type: "load", sceneAssetGuid: "main", sessionGeneration: 4, sessionMode: "simulate",
      scene: { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "Hero" })] },
    }, [{ type: "loadScripts", scripts: [{ classId: "Hero", assetGuid: "hero-class", parentClassId: "Actor", source: "", anchors: [],
      entryPoints: [], variables: [{ name: "health", type: "float", defaultValue: 10 }] }] }]);
    const inspect = async (requestId: number, action: RuntimeInspectorAction) => {
      deliver({ channel: "control", payload: { type: "runtimeInspector", sessionGeneration: 4, requestId, action } });
      await vi.waitFor(() => expect(posts.some((post) => post.kind === "command" &&
        post.command.type === "runtimeInspectorResult" && post.command.requestId === requestId)).toBe(true));
    };
    runFrames(8);
    await inspect(1, { kind: "identities" });
    const hero = posts.flatMap((post) => post.kind === "command" && post.command.type === "runtimeInspectorResult" &&
      post.command.payload?.kind === "identities" ? post.command.payload.rows : []).find((row) => row.kind === "actor")!.identity;
    deliver({ channel: "control", payload: { type: "runtimeInspector", sessionGeneration: 4, requestId: 2,
      action: { kind: "setProperty", target: hero, sequence: 1, property: "$health", value: 42 } } });
    for (let i = 0; i < 12; i++) await Promise.resolve();

    // The reply is held for the next pose; a log emitted now is still queued when the buffer returns.
    const before = posts.length;
    runtime.reportLog("before the pose");
    deliver({ channel: "recycleSnapshot", payload: snapshots()[0]!.buffer });
    const released = posts.slice(before);
    expect(kinds(released)).toEqual(["log", "snapshot", "runtimeInspectorResult"]);
    const [log, , reply] = released;
    if (log?.kind !== "command" || reply?.kind !== "command") throw new Error("unexpected posts");
    expect(reply.batch).not.toBe(log.batch);
  });

  it("pauses again after a single step whose tick throws", async () => {
    const { runtime, runFrames } = await bootWorker({ type: "load", sceneAssetGuid: "main", scene: { ...createDefaultScene(), actors: [createActor("prop", "Prop")] } });
    send!({ type: "setPaused", paused: true });
    const tickIndex = runtime.getWorld().clock.tickIndex;
    vi.spyOn(runtime, "tick").mockImplementationOnce(() => { throw new Error("tick failed"); });
    expect(() => send!({ type: "step" })).toThrow("tick failed");
    runFrames(3);
    expect(runtime.getWorld().clock.tickIndex).toBe(tickIndex);
  });

  it("posts btState only while the host follows a behaviour tree, starting with the current state", async () => {
    const guard = createActor("guard", "Guard", {
      components: [{ id: "bt-1", classId: "BehaviourTreeComponent", properties: { treeGuid: "tree-1" } }],
    });
    const { posts, runFrames, kinds } = await bootWorker(
      { type: "load", sceneAssetGuid: "main", scene: { ...createDefaultScene(), actors: [guard] } },
      [{ type: "loadBehaviourTrees", trees: [{ guid: "tree-1", document: createDefaultBehaviourTree("Guard") }] }]);
    const btStates = () => posts.flatMap((post) => post.kind === "command" && post.command.type === "btState" ? [post.command] : []);
    const rosters = () => posts.flatMap((post) => post.kind === "command" && post.command.type === "debugRoster" ? [post.command] : []);
    for (let i = 0; i < 100 && !kinds().includes("sceneRealized"); i++) {
      runFrames(1);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    runFrames(4);
    expect(btStates()).toEqual([]);

    // Watching the tree lists the component that runs it; only following it sends its state.
    const target = { kind: "behaviourTree", assetGuid: "tree-1" } as const;
    send!({ type: "debugObserve", target, instanceId: null });
    expect(btStates()).toEqual([]);
    const instanceId = rosters()[0]?.added[0]?.id;
    expect(instanceId).toEqual(expect.any(String));
    send!({ type: "debugObserve", target, instanceId: instanceId! });
    expect(btStates()).toEqual([expect.objectContaining({ type: "btState", instanceId, status: "success" })]);
    runFrames(4);
    expect(btStates()).toHaveLength(1);

    send!({ type: "debugObserve", target: null, instanceId: null });
    send!({ type: "debugObserve", target, instanceId: instanceId! });
    expect(btStates()).toHaveLength(2);
  });

  it("serves the graph debugger from the worker: the roster and only the followed instance's trace reach the host", async () => {
    // What a debug-instrumented Class graph does for its first node, without compiling one here.
    const source = [
      "export function onTick(ctx) {",
      '  const __dbg = ctx.debugTrace === null ? null : ctx.debugTrace.graph("hero.class", "event-graph");',
      '  if (__dbg !== null) __dbg.exec("tick");',
      "}",
    ].join("\n");
    const hero = { classId: "Hero", assetGuid: "hero.class", parentClassId: "Actor", source, anchors: [],
      entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }] };
    const { posts, runFrames, kinds } = await bootWorker(
      { type: "load", sceneAssetGuid: "main", scene: { ...createDefaultScene(),
        actors: [createActor("a", "Anna", { classId: "Hero" }), createActor("b", "Ben", { classId: "Hero" })] } },
      [{ type: "loadScripts", scripts: [hero] }]);
    const debugCommands = () => posts.flatMap((post) => post.kind === "command" &&
      (post.command.type === "debugRoster" || post.command.type === "executionTrace") ? [post.command] : []);
    for (let i = 0; i < 100 && !kinds().includes("sceneRealized"); i++) {
      runFrames(1);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    runFrames(4);
    expect(debugCommands()).toEqual([]);

    const target = { kind: "class", classId: "Hero" } as const;
    send!({ type: "debugObserve", target, instanceId: "b" });
    runFrames(4);
    const [roster, ...traces] = debugCommands();
    expect(roster).toMatchObject({ type: "debugRoster", reset: true, added: [{ id: "a", label: "Anna" }, { id: "b", label: "Ben" }] });
    expect(traces.length).toBeGreaterThan(0);
    for (const trace of traces) {
      expect(trace).toMatchObject({ type: "executionTrace", target, instanceId: "b" });
      expect(trace.type === "executionTrace" && trace.graphs).toEqual([
        { assetGuid: "hero.class", graphId: "event-graph", nodes: ["tick"], edges: [], values: [] }]);
    }

    send!({ type: "debugObserve", target: null, instanceId: null });
    const seen = debugCommands().length;
    runFrames(4);
    expect(debugCommands()).toHaveLength(seen);
  });

  it("reports the stop only after the host answers the save writes still in flight", async () => {
    const { deliver, posts, saveStorage } = await bootWorker({ type: "load", sceneAssetGuid: "main", scene: createDefaultScene() });
    const commands = () => posts.flatMap((post) => post.kind === "command" ? [post.command] : []);
    // An End Play save write the host has not answered yet.
    const written = saveStorage().write("slot", "end of play");
    // A write made outside any handler or tick is flushed at the end of the current task's microtasks.
    await Promise.resolve();
    const request = commands().find((command) => command.type === "saveStorageRequest");
    if (request?.type !== "saveStorageRequest") throw new Error("No save request");
    send!({ type: "stop" });
    send = undefined;
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(commands().some((command) => command.type === "runtimeStopped")).toBe(false);
    deliver({ channel: "control", payload: { type: "saveStorageResponse", response: { id: request.request.id } } });
    await written;
    await vi.waitFor(() => expect(commands().some((command) => command.type === "runtimeStopped")).toBe(true));
  });

  it("reports the stop only once a save requested as the game ended is written", async () => {
    const { deliver, posts, runtime, saveStorage } = await bootWorker({ type: "load", sceneAssetGuid: "main", scene: createDefaultScene() });
    const files = new Map<string, string>();
    const server = createSaveStorageServer({
      read: async (key) => files.get(key) ?? null,
      write: async (key, text) => { files.set(key, text); },
      remove: async (key) => { files.delete(key); },
      list: async () => [...files.keys()],
      withLock: (_key, operation) => operation(),
    }, (response) => setTimeout(() => deliver({ channel: "control", payload: { type: "saveStorageResponse", response } }), 0));
    let answered = 0;
    /** The host: answers each save request in a later task, and notes what was stored when the stop is reported. */
    const answer = async () => {
      for (;;) {
        for (; answered < posts.length; answered++) {
          const post = posts[answered]!;
          if (post.kind !== "command") continue;
          if (post.command.type === "saveStorageRequest") server.receive(post.command.request);
          if (post.command.type === "runtimeStopped") return files.size;
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    };
    const service = runtime.configureSaveGame({ projectId: "project", storage: saveStorage(),
      definition: { id: "progress", schemaVersion: 1, fields: [{ id: "coins", name: "coins", type: "int", defaultValue: 0 }] } });
    void service.saveGame();
    send!({ type: "stop" });
    send = undefined;
    expect(await answer()).toBe(1);
  });

  it("reports a console quit to the host after its reply, once the save writes in flight are answered", async () => {
    const { deliver, posts, saveStorage } = await bootWorker({ type: "load", sceneAssetGuid: "main", scene: createDefaultScene() });
    const commands = () => posts.flatMap((post) => post.kind === "command" ? [post.command] : []);
    const written = saveStorage().write("slot", "on game end");
    await Promise.resolve();
    const request = commands().find((command) => command.type === "saveStorageRequest");
    if (request?.type !== "saveStorageRequest") throw new Error("No save request");
    deliver({ channel: "control", payload: { type: "console", line: "quit" } });
    await vi.waitFor(() => expect(commands().some((command) => command.type === "consoleResult")).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(commands().some((command) => command.type === "sessionEnded")).toBe(false);
    deliver({ channel: "control", payload: { type: "saveStorageResponse", response: { id: request.request.id } } });
    await written;
    await vi.waitFor(() => expect(commands().some((command) => command.type === "sessionEnded")).toBe(true));
    const types = commands().map((command) => command.type);
    expect(types.indexOf("consoleResult")).toBeLessThan(types.indexOf("sessionEnded"));
  });

  it("does not report a quit to the session that replaced the quitting runtime", async () => {
    const { deliver, posts, saveStorage } = await bootWorker({ type: "load", sceneAssetGuid: "main", scene: createDefaultScene() });
    const commands = () => posts.flatMap((post) => post.kind === "command" ? [post.command] : []);
    void saveStorage().write("slot", "on game end").catch(() => undefined);
    await Promise.resolve();
    deliver({ channel: "control", payload: { type: "console", line: "quit" } });
    await vi.waitFor(() => expect(commands().some((command) => command.type === "consoleResult")).toBe(true));
    // A reload disposes the save client, which settles the hold, and installs another runtime.
    deliver({ channel: "control", payload: { type: "load", sceneAssetGuid: "main", scene: createDefaultScene() } });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(commands().some((command) => command.type === "sessionEnded")).toBe(false);
  });

  it("ends a final capture with a failed result when stop supersedes it between chunks", async () => {
    const { deliver, posts, runFrames, kinds } = await bootWorker({ type: "load", sceneAssetGuid: "main", sessionGeneration: 4, sessionMode: "simulate",
      scene: { ...createDefaultScene(), actors: Array.from({ length: 120 }, (_, index) => createActor(`prop-${index}`, "Prop")) } }, [], async () => { await import("./simulation-capture"); });
    for (let i = 0; i < 100 && !kinds().includes("sceneRealized"); i++) {
      runFrames(1);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const commands = () => posts.flatMap((post) => post.kind === "command" ? [post.command] : []);
    deliver({ channel: "control", payload: { type: "quiesceSimulation", sessionGeneration: 4, requestId: 1 } });
    await vi.waitFor(() => expect(commands().some((command) => command.type === "simulationQuiesced")).toBe(true));
    const boundary = commands().find((command) => command.type === "simulationQuiesced");
    if (boundary?.type !== "simulationQuiesced" || !boundary.success) throw new Error("Simulation did not quiesce");
    deliver({ channel: "control", payload: { type: "captureSimulationState", sessionGeneration: 4, requestId: 2,
      renderRevision: boundary.commandRevision } });
    // The worker yields one task per chunk; stop right after the first one.
    const chunks = () => commands().filter((command) => command.type === "simulationCaptureChunk").length;
    for (let i = 0; i < 100 && chunks() === 0; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(chunks()).toBeGreaterThan(0);
    send!({ type: "stop" });
    await vi.waitFor(() => expect(commands().some((command) => command.type === "simulationCaptureResult")).toBe(true));
    const result = commands().find((command) => command.type === "simulationCaptureResult");
    expect(result).toMatchObject({ sessionGeneration: 4, requestId: 2, result: { ok: false } });
  });

  it("retries a layout whose transfer buffers failed to allocate, then resumes poses at the new capacity", async () => {
    let failures = 0;
    let restoreGrow = () => {};
    try {
      const { posts, emitted, runFrames, kinds } = await bootWorker({ type: "load", sceneAssetGuid: "main",
        scene: { ...createDefaultScene(), actors: Array.from({ length: 300 }, (_, index) => createActor(`prop-${index}`, "Prop")) } }, [], async () => {
        // The worker module's own bridge instance, loaded after the module reset.
        const { TransferablePingPong } = await import("@haptic/bridge");
        const grow = TransferablePingPong.prototype.grow;
        const spy = vi.spyOn(TransferablePingPong.prototype, "grow").mockImplementation(function (this: InstanceType<typeof TransferablePingPong>, capacity: number) {
          if (capacity > this.maxActors && failures++ < 2) throw new RangeError("Array buffer allocation failed");
          return grow.call(this, capacity);
        });
        restoreGrow = () => spy.mockRestore();
      });
      const settleFrame = async () => {
        runFrames(1);
        await new Promise((resolve) => setTimeout(resolve, 0));
      };
      for (let i = 0; i < 100 && !kinds().includes("snapshotLayout"); i++) await settleFrame();
      // Both failed allocations were retried; only the first was reported.
      expect(failures).toBe(3);
      expect(emitted.filter((command) => command.type === "diagnostic" &&
        command.message.includes("Unable to allocate transferable Actor snapshots"))).toHaveLength(1);
      const layoutAt = kinds().indexOf("snapshotLayout");
      const layout = posts[layoutAt]!;
      if (layout.kind !== "command" || layout.command.type !== "snapshotLayout") throw new Error("missing layout");
      // Realization may still be spawning when the layout lands; poses resume once it finishes.
      const resumed = () => posts.slice(layoutAt).flatMap((post) => post.kind === "snapshot" ? [post] : []);
      for (let i = 0; i < 100 && resumed().length === 0; i++) await settleFrame();
      expect(resumed().length).toBeGreaterThan(0);
      expect(resumed()[0]!.buffer.byteLength).toBe(snapshotFloatCount(layout.command.capacity) * 4);
    } finally {
      restoreGrow();
    }
  });

  describe("where the page is cross-origin isolated", () => {
    /** Runs until the Scene is realized and poses had time to go; the layouts posted, by whether they were shared, and every pose. */
    async function play(actors: number, postLayout: (layout: Extract<CommandMessage, { type: "snapshotLayout" }>) => BridgeHostMessage) {
      vi.stubGlobal("crossOriginIsolated", true);
      const worker = await bootWorker({ type: "load", sceneAssetGuid: "main",
        scene: { ...createDefaultScene(), actors: Array.from({ length: actors }, (_, index) => createActor(`prop-${index}`, "Prop")) } }, [], undefined, postLayout);
      let answered = 0;
      const frame = async () => {
        worker.runFrames(1);
        for (; answered < worker.snapshots().length; answered++) worker.deliver({ channel: "recycleSnapshot", payload: worker.snapshots()[answered]!.buffer });
        await new Promise((resolve) => setTimeout(resolve, 0));
      };
      for (let i = 0; i < 100 && !worker.kinds().includes("sceneRealized"); i++) await frame();
      for (let i = 0; i < 6; i++) await frame();
      return { ...worker, frame, layouts: () => worker.posts.flatMap((post) => post.kind === "command" && post.command.type === "snapshotLayout"
        ? [{ capacity: post.command.capacity, generation: post.command.generation, shared: Boolean(post.command.shared) }] : []) };
    }
    const accept = (layout: { generation: number }): BridgeHostMessage => ({ channel: "snapshotLayoutAck", generation: layout.generation });

    /** Each pose sent is a newer frame than the last, and the last one sent is the newest there is, word for word. */
    async function expectEveryPoseOnce(worker: Awaited<ReturnType<typeof play>>) {
      expect(worker.snapshots().length).toBeGreaterThan(0);
      const mover = worker.runtime.getWorld().findActor("prop-7")!;
      for (let i = 0; i < 5; i++) { mover.transform.position.x += 1; await worker.frame(); }
      const frames = worker.snapshots().map((pose) => pose.frameId);
      expect(new Set(frames).size).toBe(frames.length);
      expect(frames).toEqual([...frames].sort((a, b) => a - b));
      expect(frames.at(-1)).toBe(worker.newestFrame());
      const newest = new Float32Array(snapshotFloatCount(worker.runtime.snapshotCapacity));
      worker.runtime.copySnapshot(newest);
      const words = (buffer: ArrayBufferLike) => new Uint32Array(buffer, 0, snapshotActiveFloatCount(newest));
      expect(worker.snapshots().at(-1)!.buffer.byteLength).toBe(newest.byteLength);
      expect(words(worker.snapshots().at(-1)!.buffer)).toEqual(words(newest.buffer));
      expect(worker.kinds().filter((kind) => kind === "sceneRealized")).toHaveLength(1);
      expect(worker.kinds().indexOf("snapshot")).toBeLessThan(worker.kinds().indexOf("sceneRealized"));
      expect(worker.emitted.filter((command) => command.type === "diagnostic")).toEqual([]);
    }

    it("shares each layout and posts no pose", async () => {
      const worker = await play(300, accept);
      expect(worker.layouts()).toEqual([{ capacity: 256, generation: 0, shared: true }, { capacity: 512, generation: 1, shared: true }]);
      expect(worker.snapshots()).toEqual([]);
      expect(worker.kinds()).toContain("sceneRealized");
    });

    it("transfers its poses once posting shared memory throws, and shares no later layout", async () => {
      const attempts: boolean[] = [];
      const worker = await play(300, (layout) => {
        attempts.push(Boolean(layout.shared));
        if (layout.shared) throw new DOMException("The object can not be cloned.", "DataCloneError");
        return accept(layout);
      });
      expect(attempts).toEqual([true, false, false]);
      expect(worker.layouts()).toEqual([{ capacity: 256, generation: 0, shared: false }, { capacity: 512, generation: 1, shared: false }]);
      await expectEveryPoseOnce(worker);
    });

    it("transfers its poses once the host refuses a copy, and shares no later layout", async () => {
      const worker = await play(300, (layout) => layout.shared ? { channel: "snapshotLayoutRefused", generation: layout.generation } : accept(layout));
      expect(worker.layouts().filter((layout) => layout.shared)).toEqual([{ capacity: 256, generation: 0, shared: true }]);
      expect(worker.layouts().slice(1)).toEqual([{ capacity: 256, generation: 0, shared: false }, { capacity: 512, generation: 1, shared: false }]);
      await expectEveryPoseOnce(worker);
    });

    it.each([
      ["posting it throws", () => { throw new DOMException("The object can not be cloned.", "DataCloneError"); }],
      ["the host refuses a copy", (layout: { generation: number }): BridgeHostMessage => ({ channel: "snapshotLayoutRefused", generation: layout.generation })],
    ])("goes over to transfers in the middle of a session whose first layout was shared, when %s", async (_case, fail) => {
      const worker = await play(300, (layout) => layout.shared && layout.generation === 1 ? fail(layout) : accept(layout));
      expect(worker.layouts()[0]).toEqual({ capacity: 256, generation: 0, shared: true });
      expect(worker.layouts().at(-1)).toEqual({ capacity: 512, generation: 1, shared: false });
      // None of the first layout's poses was transferred, and none of the second's is held back or missing.
      await expectEveryPoseOnce(worker);
    });

    it("plays the next session on transfers when the refusal comes after the session it was for has stopped", async () => {
      const load: Extract<ControlMessage, { type: "load" }> = { type: "load", sceneAssetGuid: "main", scene: { ...createDefaultScene(), actors: [createActor("prop-7", "Prop")] } };
      vi.stubGlobal("crossOriginIsolated", true);
      let shared = 0;
      const worker = await bootWorker(load, [], undefined, (layout) => {
        if (layout.shared) shared++;
        // An answer to no layout: this one stays unanswered until the test refuses it.
        return layout.shared ? { channel: "snapshotLayoutAck", generation: -1 } : accept(layout);
      });
      send!({ type: "stop" });
      worker.deliver({ channel: "snapshotLayoutRefused", generation: 0 });
      send!(load);
      send!({ type: "play" });
      for (let i = 0; i < 100 && worker.snapshots().length === 0; i++) { worker.runFrames(1); await new Promise((resolve) => setTimeout(resolve, 0)); }
      expect(shared).toBe(1);
      expect(worker.snapshots()).not.toEqual([]);
    });
  });

  it("delivers a held runtime Inspector edit result right after the pose that shows the edit", async () => {
    const { deliver, posts, runFrames, kinds, snapshots } = await bootWorker({
      type: "load", sceneAssetGuid: "main", sessionGeneration: 4, sessionMode: "simulate",
      scene: { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "Hero" })] },
    }, [{ type: "loadScripts", scripts: [{ classId: "Hero", assetGuid: "hero-class", parentClassId: "Actor", source: "", anchors: [],
      entryPoints: [], variables: [{ name: "health", type: "float", defaultValue: 10 }] }] }]);
    const inspect = async (requestId: number, action: RuntimeInspectorAction) => {
      deliver({ channel: "control", payload: { type: "runtimeInspector", sessionGeneration: 4, requestId, action } });
      await vi.waitFor(() => expect(posts.some((post) => post.kind === "command" &&
        post.command.type === "runtimeInspectorResult" && post.command.requestId === requestId)).toBe(true));
    };
    runFrames(8);
    expect(snapshots()).toHaveLength(2);
    await inspect(1, { kind: "identities" });
    const identities = posts.flatMap((post) => post.kind === "command" && post.command.type === "runtimeInspectorResult" &&
      post.command.payload?.kind === "identities" ? post.command.payload.rows : []);
    const hero = identities.find((row) => row.kind === "actor")!.identity;

    deliver({ channel: "control", payload: { type: "runtimeInspector", sessionGeneration: 4, requestId: 2,
      action: { kind: "setProperty", target: hero, sequence: 1, property: "$health", value: 42 } } });
    for (let i = 0; i < 12; i++) await Promise.resolve();
    // Both transfers are still outstanding, so the reply waits rather than
    // letting a paused host redraw an older pose.
    expect(posts.some((post) => post.kind === "command" && post.command.type === "runtimeInspectorResult" &&
      post.command.requestId === 2)).toBe(false);

    const before = posts.length;
    deliver({ channel: "recycleSnapshot", payload: snapshots()[0]!.buffer });
    const released = posts.slice(before);
    expect(kinds(released)).toEqual(["snapshot", "runtimeInspectorResult"]);
    expect(released[1]).toMatchObject({ command: { requestId: 2, success: true, payload: { kind: "mutation", effectiveValue: 42 } } });
  });

  describe("host frame signals", () => {
    const scene = () => ({ ...createDefaultScene(), actors: [createActor("prop", "Prop")] });
    /** Signals until Play has booted and the frames run, returning every pose so backpressure never holds one. */
    async function untilRunning(worker: Awaited<ReturnType<typeof bootWorker>>, frame: { mock: { calls: unknown[] } }) {
      let returned = 0;
      for (let i = 0; i < 200 && (frame.mock.calls.length === 0 || !worker.kinds().includes("sceneRealized")); i++) {
        worker.sendFrames(1);
        const poses = worker.snapshots();
        while (returned < poses.length) worker.deliver({ channel: "recycleSnapshot", payload: poses[returned++]!.buffer });
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      expect(frame.mock.calls.length).toBeGreaterThan(0);
      return () => {
        const poses = worker.snapshots();
        while (returned < poses.length) worker.deliver({ channel: "recycleSnapshot", payload: poses[returned++]!.buffer });
      };
    }

    it("runs one frame per signal with its delta, time and input, and answers after that frame's commands and pose", async () => {
      const worker = await bootWorker({ type: "load", sceneAssetGuid: "main", frameSource: "host", scene: scene() });
      expect(worker.selfFrames()).toBe(0);
      const runFrame = worker.runtime.frame.bind(worker.runtime);
      const frame = vi.spyOn(worker.runtime, "frame");
      const input = vi.spyOn(worker.runtime, "pushInputBuffer");
      // Before Play has booted, a signal runs nothing and is still answered.
      const [early] = worker.sendFrames(1);
      expect(frame).not.toHaveBeenCalled();
      expect(early!.at(-1)).toEqual({ kind: "frameDone", serial: 1, frameId: 0 });
      const recycle = await untilRunning(worker, frame);

      frame.mockImplementation((delta, options) => {
        runFrame(delta, options);
        worker.runtime.reportLog("in frame");
      });
      const calls = frame.mock.calls.length;
      const buffer = new ArrayBuffer(8);
      const caused: Post[][] = [];
      for (let i = 0; i < 3; i++) {
        caused.push(...worker.sendFrames(1, () => buffer));
        recycle();
      }
      expect(frame.mock.calls.length).toBe(calls + 3);
      const [delta, options] = frame.mock.calls.at(-1)!;
      expect(delta).toBe(1 / 60);
      expect(options?.frameTimeMs).toBeGreaterThan(1_700_000_000_000);
      expect(input).toHaveBeenCalledWith(buffer);
      for (const posts of caused) {
        const kinds = worker.kinds(posts);
        // The frame's commands, then its pose, then the answer, last.
        expect(kinds.at(-1)).toBe("frameDone");
        expect(kinds.indexOf("log")).toBeLessThan(kinds.indexOf("snapshot"));
        expect(kinds.indexOf("snapshot")).toBe(kinds.length - 2);
        const done = posts.at(-1)!;
        const pose = posts.at(-2)!;
        if (done.kind !== "frameDone" || pose.kind !== "snapshot") throw new Error("Expected a pose and an answer");
        expect(done.frameId).toBe(pose.frameId);
      }
      const serials = caused.map((posts) => { const done = posts.at(-1)!; return done.kind === "frameDone" ? done.serial : -1; });
      expect(serials).toEqual([serials[0], serials[0]! + 1, serials[0]! + 2]);
    });

    it("runs a Start Paused session that was resumed while it still booted", async () => {
      let finishScripts!: () => void;
      const prototype = Object.getPrototypeOf(createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true })) as RuntimeDriver;
      const loading = vi.spyOn(prototype, "loadScripts").mockReturnValue(new Promise((resolve) => { finishScripts = resolve; }));
      try {
        const worker = await bootWorker({ type: "load", sceneAssetGuid: "main", frameSource: "host", scene: scene() }, [{ type: "loadScripts", scripts: [] }]);
        send!({ type: "setPaused", paused: true });
        const press = (requestId: number, paused: boolean) =>
          send!({ type: "sessionBoundary", sessionGeneration: 0, requestId, action: { kind: "pause", reason: "user", paused } });
        // The editor asks for the pause again once its session is up; then the user presses Resume.
        press(1, true);
        press(2, false);
        await vi.waitFor(() => expect(worker.kinds().filter((kind) => kind === "sessionBoundaryResult")).toHaveLength(2));
        finishScripts();
        const recycle = await untilRunning(worker, vi.spyOn(worker.runtime, "frame"));
        const at = worker.runtime.getWorld().clock.tickIndex;
        worker.sendFrames(3);
        recycle();
        expect(worker.runtime.getWorld().clock.tickIndex).toBeGreaterThan(at);
      } finally { loading.mockRestore(); }
    });

    it("answers every signal while paused and when the frame throws", async () => {
      const worker = await bootWorker({ type: "load", sceneAssetGuid: "main", frameSource: "host", scene: scene() });
      const frame = vi.spyOn(worker.runtime, "frame");
      const recycle = await untilRunning(worker, frame);
      const tick = () => worker.runtime.getWorld().clock.tickIndex;
      const answered = (posts: Post[][]) => posts.map((caused) => caused.filter((post) => post.kind === "frameDone").length);

      worker.deliver({ channel: "control", payload: { type: "setPaused", paused: true } });
      await new Promise((resolve) => setTimeout(resolve, 0));
      const at = tick();
      expect(answered(worker.sendFrames(4))).toEqual([1, 1, 1, 1]);
      expect(tick()).toBe(at);
      worker.deliver({ channel: "control", payload: { type: "setPaused", paused: false } });
      await new Promise((resolve) => setTimeout(resolve, 0));
      worker.sendFrames(2);
      recycle();
      expect(tick()).toBeGreaterThan(at);

      const before = worker.posts.length;
      frame.mockImplementationOnce(() => { throw new Error("frame failed"); });
      expect(() => worker.sendFrames(1)).toThrow("frame failed");
      expect(worker.posts.slice(before).at(-1)).toMatchObject({ kind: "frameDone" });
    });

    it("leaves a self-paced worker to its own frames, with smoothed deltas, and still answers a stray signal", async () => {
      const worker = await bootWorker({ type: "load", sceneAssetGuid: "main", scene: scene() });
      const frame = vi.spyOn(worker.runtime, "frame");
      worker.runFrames(12);
      expect(frame).toHaveBeenCalledTimes(12);
      for (const [delta] of frame.mock.calls.slice(1)) expect(delta).toBeCloseTo(1 / 60, 9);
      const [caused] = worker.sendFrames(1);
      expect(frame).toHaveBeenCalledTimes(12);
      expect(caused!.at(-1)).toMatchObject({ kind: "frameDone" });
    });
  });
});
