/**
 * What a page that shows a game does with its frames and snapshots, for each page that has one: Play in the editor, an
 * exported game and a Preview Build. Each host's own test file starts it on the stand-ins below and runs this one table,
 * so a host cannot change a rule alone. Where the hosts differ on purpose, a case holds each one's own result.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { snapshotFloatCount, writeSnapshotHeader, type BridgeHostMessage, type BridgeWorkerMessage, type CommandMessage, type GameFrameSource, type SessionPauseReason } from "@haptic/bridge";
import type { RuntimeDriver } from "../driver";
import { SessionDiagnosticAggregator } from "../diagnostics";

export type FrameHostKind = "play" | "exported" | "preview";

/** The game's end of the page: what the page did, in order, and what the game answers. */
export interface FrameStage {
  /** `sent 1`, `pushed 5`, `released 7`, `stream door`, `stats`, `reported boom` and the page's log lines. */
  readonly log: string[];
  /** The view's stand-in, for `createEngine` or `createGameEngine`. */
  readonly view: Record<string, unknown>;
  /** The in-process runtime's stand-in, for `createRuntimeFromLoad`; `emit` takes the host's command callback. */
  readonly runtime: RuntimeDriver;
  emit: (command: CommandMessage) => void;
}

/** A started page. */
export interface FrameHostPage {
  /** The newest simulation tick the page knows of. */
  tick(): number;
  stop(): void;
  /** Pause and Resume as its person does it: the editor's button, or the game's console. */
  pause(paused: boolean): Promise<unknown> | void;
  /** The page is hidden and shown again, for a host that hears of it. */
  hide(hidden: boolean): void;
  /** The renderer's error for a graphics context lost while a Scene loads. */
  graphicsLost(): Error;
}

/** The game worker's stand-in: it answers pauses and the end of the game at once, and frames only when a case says so. */
export class FrameTestWorker {
  static current: FrameTestWorker;
  static refuses = false;
  static log: string[] = [];
  readonly deltas: number[] = [];
  private readonly pauses = new Set<SessionPauseReason>();
  onmessage: ((event: MessageEvent<BridgeWorkerMessage>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  constructor() { FrameTestWorker.current = this; }
  terminate(): void { FrameTestWorker.log.push("terminated"); }
  postMessage(message: BridgeHostMessage): void {
    if (FrameTestWorker.refuses) throw new Error("Worker transport unavailable");
    if (message.channel === "frame") {
      FrameTestWorker.log.push(`sent ${message.serial}`);
      this.deltas.push(message.deltaSeconds);
    }
    if (message.channel !== "control" || message.payload.type !== "sessionBoundary") return;
    const { sessionGeneration, requestId, action } = message.payload;
    if (action.kind === "pause") { if (action.paused) this.pauses.add(action.reason); else this.pauses.delete(action.reason); }
    this.command({ type: "sessionBoundaryResult", sessionGeneration, requestId, success: true, paused: this.pauses.size > 0,
      pauseReasons: [...this.pauses], tickIndex: 0, sceneAssetGuid: "world", sceneLoadId: 1, commandRevision: 0 } as CommandMessage);
  }
  /** The game's console paused it: its runtime holds the reason before the page hears of it. */
  setPausedByConsole(paused: boolean): void { if (paused) this.pauses.add("user"); else this.pauses.delete("user"); }
  post(message: BridgeWorkerMessage): void { this.onmessage?.({ data: message } as MessageEvent<BridgeWorkerMessage>); }
  command(payload: CommandMessage): void { this.post({ channel: "command", payload }); }
  answer(serial: number, frameId = serial): void { this.post({ channel: "frameDone", serial, frameId }); }
  snapshot(tickIndex: number): void { this.post({ channel: "snapshot", payload: snapshotOf(tickIndex).buffer as ArrayBuffer, generation: 0 }); }
}

function snapshotOf(tickIndex: number): Float32Array {
  const buffer = new Float32Array(snapshotFloatCount(1));
  writeSnapshotHeader(buffer, { frameId: tickIndex, tickIndex, actorCount: 0, scriptMs: 0, physicsMs: 0 });
  return buffer;
}
/** The tick index bits of a header `writeSnapshotHeader` wrote. */
const tickOf = (buffer: Float32Array) => new Uint32Array(buffer.buffer, buffer.byteOffset + 12, 1)[0]!;

/** Answers any call with nothing, but for `members`. */
function standIn(members: Record<string, unknown>): Record<string, unknown> {
  return new Proxy(members, { get: (target, name) => name in target || typeof name === "symbol" || name === "then" ? target[name as string] : (target[name] = () => undefined) });
}

const STEP = 1000 / 60;
const STREAMS = { door: 1, window: 2 };

/** Runs every case on the host `start` starts. */
export function describeGameFrames(kind: FrameHostKind, start: (stage: FrameStage) => Promise<FrameHostPage>): void {
  let page: FrameHostPage;
  let log: string[];
  let stage: FrameStage;
  let source: GameFrameSource | null;
  let now: number;
  /** The in-process game: what a frame does, and the tick its pose shows; null when no pose can be copied. */
  let runs: () => void;
  let pose: number | null;
  /** Ends the loads that wait for the view's first frame. */
  let present: (error?: Error) => void;

  /** One presented frame of the view, `ms` after the last. */
  const frame = (ms = STEP) => {
    now += ms;
    source?.beforeSample(now);
    log.push("sampled");
    source?.afterSample(now);
  };
  const take = () => log.splice(0);
  const settle = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });
  const only = (prefix: string) => log.filter((line) => line.startsWith(prefix));

  async function begin(where: "worker" | "in-process") {
    FrameTestWorker.refuses = where === "in-process";
    page = await start(stage);
    await settle();
    take();
  }

  beforeEach(() => {
    log = [];
    FrameTestWorker.log = log;
    source = null;
    now = performance.now() + 5;
    pose = null;
    runs = () => {};
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.stubGlobal("Worker", FrameTestWorker);
    const diagnostics = new SessionDiagnosticAggregator();
    const runtime = standIn({
      frameId: 0,
      frame: () => { log.push("ran"); runs(); },
      copySnapshot: (out: Float32Array) => { if (pose === null) return false; out.set(snapshotOf(pose).subarray(0, 24)); return true; },
      reportError: (error: Error) => { log.push(`reported ${error.message}`); },
      getWorld: () => ({ clock: { tickIndex: -1 } }),
      getDiagnostics: () => diagnostics,
      savesSettled: async () => {}, loadPhysics: async () => {}, loadScripts: async () => {}, play: async () => {}, requestSessionBoundary: () => new Promise(() => {}),
    }) as unknown as RuntimeDriver;
    stage = { log, runtime, emit: () => {}, view: standIn({
      engine: standIn({ onEndFrameObservable: { add: (callback: () => void) => callback, remove: () => {} } }),
      scheduler: standIn({ acquireObstruction: () => () => {}, gateState: () => ({ frameCap: 60 }), stats: () => ({ renderedFps: 60 }), gameFrameIntervalMs: () => STEP }),
      resourceCache: standIn({ accountedBytes: () => 0 }),
      pushSnapshot: (buffer: Float32Array) => { log.push(`pushed ${tickOf(buffer)}`); },
      notifySharedSnapshot: (frameId: number) => { log.push(`notified ${frameId}`); },
      releaseSnapshotFrame: (frameId: number) => { log.push(`released ${frameId}`); },
      attachGameFrames: (next: GameFrameSource | null) => { source = next; },
      prepareSceneStream: async ([slot]: readonly number[]) => { log.push(`stream ${slot}`); },
      liveObjectCounts: () => ({ meshes: 0, textures: 0 }), accountedGeometryBytes: () => 0, drawCalls: () => 0,
      scalabilityStatus: () => null, ownedScenes: () => [], sceneLayerScenes: () => [], playVisualStates: () => [], playMeshMaterialNames: () => [],
      isFreeCamEnabled: () => false, ownsGamePointer: () => false, locksMouse: () => false,
      acquireSceneSources: async () => () => {}, whenReleased: async () => {}, whenEditorModelsReady: async () => {}, whenMaterialTexturesReady: async () => {},
      prewarmSceneMaterials: async () => {}, unlockAudio: async () => {},
      presentFirstFrame: () => new Promise<void>((resolve, reject) => { present = (error) => { if (error) reject(error); else resolve(); }; }),
    }) };
  });
  afterEach(() => {
    page?.stop();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe("on a game worker", () => {
    beforeEach(() => begin("worker"));
    const worker = () => FrameTestWorker.current;

    it("sends one frame after the view sampled, lets go of its pose when it is answered, and waits for the next frame", () => {
      frame();
      worker().snapshot(4);
      worker().answer(1, 9);
      expect(take()).toEqual(["sampled", "sent 1", "pushed 4", "released 9"]);
      frame();
      expect(take()).toEqual(["sampled", "sent 2"]);
      expect(worker().deltas[0]).toBe(0);
    });

    it("goes on with the next frame when one stays unanswered, and says so once in ten seconds", () => {
      for (let i = 0; i < 4; i++) frame(300);
      const wording = kind === "play" ? "Play went on with the next frame." : "it went on with the next frame.";
      expect(take()).toEqual(["sampled", "sent 1", "sampled", `warning The game did not answer frame 1 within 300 ms; ${wording}`,
        "sent 2", "sampled", "sent 3", "sampled", "sent 4", "stats"]);
      frame(12_000);
      expect(only("warning")).toHaveLength(1);
    });

    it("lets go of the pose of an answer that comes late, and sends no frame for it", () => {
      frame();
      frame(300);
      take();
      worker().answer(1, 3);
      expect(take()).toEqual(["released 3"]);
      worker().answer(2, 4);
      expect(take()).toEqual(["released 4"]);
    });

    it("sends the frame a tick missed as soon as the answer comes", () => {
      frame();
      frame();
      take();
      worker().answer(1);
      expect(take()).toEqual(["released 1", "sent 2"]);
    });

    it("shows every snapshot in the order it comes, and counts the ticks of the newest to arrive", () => {
      worker().snapshot(8);
      expect(page.tick()).toBe(8);
      worker().snapshot(6);
      expect(take()).toEqual(["pushed 8", "pushed 6"]);
      expect(page.tick()).toBe(6);
      worker().post({ channel: "snapshotNotify", generation: 0, frameId: 12 });
      expect(take()).toEqual(["notified 12"]);
      expect(page.tick()).toBe(6);
    });

    it("keeps its count of ticks for a snapshot the game never published", () => {
      worker().snapshot(8);
      worker().post({ channel: "snapshot", payload: new Float32Array(snapshotFloatCount(1)).buffer, generation: 0 });
      expect(page.tick()).toBe(8);
    });

    it("goes on sending frames while the game is paused, and begins a new timeline when it resumes", async () => {
      frame(); worker().answer(1);
      await page.pause(true); await settle();
      take();
      frame(); worker().answer(2);
      expect(only("sent")).toEqual(["sent 2"]);
      await page.pause(false); await settle();
      frame();
      expect(only("sent")).toEqual(["sent 2", "sent 3"]);
      // The frames of the pause went on, so an exported game's first one stands for one frame's time.
      expect(worker().deltas[2]).toBeCloseTo(kind === "exported" ? STEP / 1000 : 0, 5);
    });

    it("sends no frame from a hidden page that hears of it, and carries no time over when it shows again", async () => {
      frame(); worker().answer(1);
      frame(); worker().answer(2);
      page.hide(true); await settle();
      take();
      frame();
      // Play's view gets no frames while its page is hidden, so nothing here holds them back.
      expect(only("sent")).toEqual(kind === "play" ? ["sent 3"] : []);
      if (kind === "play") worker().answer(3);
      page.hide(false); await settle();
      frame(5000);
      expect(worker().deltas.at(-1)).toBe(0);
    });

    it("does nothing more once it is stopped in the middle of a frame", async () => {
      frame();
      frame();
      const attached = source;
      take();
      page.stop();
      take();
      worker().snapshot(9);
      worker().answer(1);
      attached?.beforeSample(now); attached?.afterSample(now + 400);
      expect(source).toBeNull();
      expect(log.filter((line) => line !== "terminated")).toEqual([]);
    });

    it("samples its Stats once a second", () => {
      frame();
      take();
      for (let i = 1; i <= 4; i++) { worker().answer(i); frame(400); }
      expect(only("stats")).toHaveLength(1);
    });

    it("stops an exported game that loses its graphics while a Scene loads, and leaves Play to its overlay", async () => {
      const load = { sceneAssetGuid: "world", sceneLoadId: 1 };
      for (const type of ["activeScene", "sceneRealized"] as const) worker().command({ type, ...load } as CommandMessage);
      await vi.waitFor(async () => { frame(); await settle(); expect(present).toBeTypeOf("function"); });
      take();
      present(page.graphicsLost());
      await settle(); await settle();
      expect(log).toContain("failed");
      expect(source !== null).toBe(kind === "play");
    });
  });

  describe("on a runtime in the page", () => {
    beforeEach(() => begin("in-process"));
    /** A stream loaded: its Actors are in the runtime, and the view may prepare them with the pose that has them. */
    const streamLoaded = (actorGuid: keyof typeof STREAMS) => {
      stage.emit({ type: "sceneStreamLoading", actorGuid, streamLoadId: 1 } as CommandMessage);
      stage.emit({ type: "sceneStreamRealized", actorGuid, streamLoadId: 1, slotIds: [STREAMS[actorGuid]] } as unknown as CommandMessage);
    };

    it("runs the frame before the view samples, and shows the pose it left", () => {
      pose = 3;
      frame();
      expect(take()).toEqual(["ran", "pushed 3", "sampled"]);
      if (kind !== "play") expect(page.tick()).toBe(3);
    });

    it("reports a frame that throws, shows the pose it left and runs the next one", () => {
      pose = 3;
      runs = () => { runs = () => {}; throw new Error("boom"); };
      frame();
      frame();
      expect(take()).toEqual(["ran", "reported boom", "pushed 3", "sampled", "ran", "pushed 3", "sampled"]);
    });

    it("shows a loaded stream with the pose at hand, and does not count that pose's tick", () => {
      pose = 7;
      streamLoaded("door");
      expect(take()).toEqual(["pushed 7", "stream 1"]);
      if (kind !== "play") expect(page.tick()).toBe(0);
    });

    it("holds a loaded stream without a pose until the next one", () => {
      streamLoaded("door");
      frame();
      expect(take()).toEqual(["ran", "sampled"]);
      pose = 1;
      frame();
      expect(take()).toEqual(["ran", "pushed 1", "stream 1", "sampled"]);
      frame();
      expect(take()).toEqual(["ran", "pushed 1", "sampled"]);
    });

    it("shows a stream it held with the next one that has a pose, in Play, and in a game with the next frame", () => {
      streamLoaded("door");
      pose = 1;
      streamLoaded("window");
      expect(only("stream")).toEqual(kind === "play" ? ["stream 1", "stream 2"] : ["stream 2"]);
      frame();
      expect(only("stream")).toEqual(kind === "play" ? ["stream 1", "stream 2"] : ["stream 2", "stream 1"]);
    });

    it("shows nothing more of a frame that stops it", () => {
      pose = 3;
      frame();
      take();
      const attached = source;
      runs = () => { page.stop(); };
      frame(1500);
      // Play still reads its Stats once: the overlay that would show them is closing.
      expect(only("stats")).toHaveLength(kind === "play" ? 1 : 0);
      expect(only("pushed")).toEqual([]);
      take();
      attached?.beforeSample(now + 20);
      expect(only("ran")).toEqual([]);
    });
  });
}
