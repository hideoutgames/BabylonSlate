import { snapshotFloatCount, type BridgeHostMessage, type BridgeWorkerMessage, type CommandMessage, type ControlMessage } from "@haptic/bridge";
import { createSaveStorageClient } from "@haptic/core";
import { bootRuntimeInProcess, createRuntimeFromLoad, runtimePort, type RuntimeDriver, type ViewControl } from "@haptic/runtime";

/**
 * A game worker for a page under test, which Node has none of: a real runtime behind the worker's messages, each answered
 * a task later as a thread's are. It runs what those tests need: the boot, frames, the view's events, saves and Stop.
 * What the worker itself does with its messages is `worker-entry.test.ts`'s.
 */
export class RuntimeWorker {
  /** The newest one's runtime, once its `load` arrived. */
  static runtime: RuntimeDriver | null = null;
  /** Called with each runtime before it boots. */
  static prepare: (runtime: RuntimeDriver) => void = () => {};
  onmessage: ((event: MessageEvent<BridgeWorkerMessage>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  private runtime: RuntimeDriver | null = null;
  private boot: ControlMessage[] | null = [];
  private layout = { capacity: 256, generation: 0 };
  private readonly saves = createSaveStorageClient((request) => this.command({ type: "saveStorageRequest", request }));
  private readonly port = runtimePort(() => null, () => this.runtime);

  terminate(): void {
    this.runtime?.stop();
    this.runtime = null;
  }

  postMessage(message: BridgeHostMessage): void {
    setTimeout(() => this.receive(message), 0);
  }

  private receive(message: BridgeHostMessage): void {
    if (message.channel === "frame" && this.runtime) {
      const { runtime } = this;
      if (message.input) runtime.pushInputBuffer(message.input);
      runtime.frame(message.deltaSeconds, { frameTimeMs: message.frameTimeMs });
      const pose = new Float32Array(snapshotFloatCount(this.layout.capacity));
      if (runtime.copySnapshot(pose)) this.post({ channel: "snapshot", payload: pose.buffer, generation: this.layout.generation });
      this.post({ channel: "frameDone", serial: message.serial, frameId: runtime.frameId });
    }
    if (message.channel === "control") this.control(message.payload);
  }

  private control(control: ControlMessage): void {
    if (control.type === "load") {
      this.runtime = RuntimeWorker.runtime = createRuntimeFromLoad(control, (command) => this.command(command), this.saves.storage);
      RuntimeWorker.prepare(this.runtime);
    } else if (control.type === "saveStorageResponse") this.saves.receive(control.response);
    else if (control.type === "stop") {
      this.terminate();
      this.command({ type: "runtimeStopped" });
    } else if (this.boot) {
      this.boot.push(control);
      if (control.type !== "play" || !this.runtime) return;
      bootRuntimeInProcess(this.runtime, this.boot, () => this.runtime === null);
      this.boot = null;
    } else if (/^(scene|gameView$)/.test(control.type)) this.port.send(control as ViewControl);
  }

  private command(command: CommandMessage): void {
    if (command.type === "snapshotLayout") this.layout = { capacity: command.capacity, generation: command.generation };
    this.post({ channel: "command", payload: command });
  }

  private post(message: BridgeWorkerMessage): void {
    this.onmessage?.({ data: message } as MessageEvent<BridgeWorkerMessage>);
  }
}
