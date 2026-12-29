import { describe } from "vitest";
import { createGameWorkerHost, type CommandMessage, type GameFrameSource } from "@haptic/bridge";
import { createGameFramePump, type FramePumpView } from "./game-frame-pump";
import { createGameSnapshots, type SnapshotView } from "./game-snapshots";
import type { RuntimeDriver } from "./driver";
import { describeGameFrames, FrameTestWorker, type FrameHostKind } from "./test-support/game-frame-cases";

/** The part of the renderer the smallest page around the pump uses. */
type View = FramePumpView & SnapshotView & { prepareSceneStream(slots: readonly number[]): Promise<void>; presentFirstFrame(): Promise<void>; attachGameFrames(source: GameFrameSource | null): void };

/*
 * The shared parts alone, with each host's arguments: what this table holds here and not in a host's own run of it, that
 * host does itself.
 */
describe.each<FrameHostKind>(["play", "exported", "preview"])("the shared frames with the arguments of %s", (kind) => {
  describeGameFrames(kind, async (stage) => {
    const view = stage.view as unknown as View;
    let stopped = false;
    let worker: ReturnType<typeof createGameWorkerHost> | null = null;
    let runtime: RuntimeDriver | null = null;
    const receive = (command: CommandMessage) => {
      if (command.type === "sceneStreamRealized" && runtime) snapshots.mark(runtime, command);
      if (command.type === "sceneRealized") void view.presentFirstFrame().catch(() => { stage.log.push("failed"); if (kind !== "play") stop(); });
    };
    const snapshots = createGameSnapshots<CommandMessage>({
      view, heldMarkers: kind === "play" ? "together" : "nextFrame",
      deliver: (command) => { if (command.type === "sceneStreamRealized") void view.prepareSceneStream(command.slotIds); },
    });
    const pump = createGameFramePump({
      view, snapshots, worker: () => worker, runtime: () => runtime, input: () => null, stopped: () => stopped,
      logStall: (message) => { stage.log.push(`warning ${message}`); }, stallSubject: kind === "play" ? "Play" : "it",
      onSecond: () => { stage.log.push("stats"); }, samplesStoppingFrame: kind === "play",
    });
    const stop = () => { stopped = true; pump.stop(); };
    if (FrameTestWorker.refuses) { runtime = stage.runtime; stage.emit = receive; }
    else {
      worker = createGameWorkerHost({ worker: new FrameTestWorker() as unknown as Worker, describeFailure: () => "failed", startWait: "firstFailureHandler", errorsFailUntil: "start" });
      worker.onCommand(receive);
      worker.onSnapshot((buffer) => { if (!stopped) snapshots.receive(buffer); });
      pump.listen(worker);
    }
    pump.start();
    return {
      tick: () => snapshots.tick,
      stop,
      pause: (paused) => { if (!paused && kind !== "exported") pump.resetClock(); },
      hide: (hidden) => { if (kind !== "play") pump.setSuspended(hidden); else if (!hidden) pump.resetClock(); },
      graphicsLost: () => new Error("lost"),
    };
  });
});
