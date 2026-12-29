import type { ControlMessage } from "@haptic/bridge";
import type { RuntimeDriver } from "./driver";
import { createPlayBootCoordinator } from "./play-boot";
import { createPlayPauseGate } from "./play-pause-gate";
import { applyRuntimeContentControl } from "./source-content-control";

/**
 * Boots a runtime in the page from the controls a game worker boots from (all but `load`, which made the runtime), for a
 * host whose worker cannot run: content registers at once, and `play` waits for the scripts and the navigation mesh.
 * `stopped` tells an error of a boot that Stop cut short from one to report.
 */
export function bootRuntimeInProcess(runtime: RuntimeDriver, controls: readonly ControlMessage[], stopped: () => boolean): {
  pauseGate: ReturnType<typeof createPlayPauseGate>;
  resetBoot: () => void;
} {
  const boot = createPlayBootCoordinator();
  const pauseGate = createPlayPauseGate({
    pause: () => runtime.pause(),
    resume: () => runtime.resume(),
  });
  for (const control of controls) {
    switch (control.type) {
      case "loadScripts":
        // The coordinator reports a failed load and holds Play until the load settles.
        void boot.queueScripts(runtime, control.scripts, control.spawn ?? [], control.replace, control.retain);
        break;
      case "loadNavMesh":
        boot.queueNavMesh(runtime, control.bytes ? new Uint8Array(control.bytes) : undefined);
        break;
      case "play":
        void pauseGate.beginPlay((onStarted) => boot.play(runtime, onStarted))
          .catch((error: unknown) => { if (!stopped()) runtime.reportError(error); });
        break;
      case "setPaused":
        pauseGate.setPaused(control.paused);
        break;
      default:
        applyRuntimeContentControl(runtime, control);
    }
  }
  return { pauseGate, resetBoot: () => boot.reset() };
}
