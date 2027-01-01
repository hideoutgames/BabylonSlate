import type { GameManifest } from "@haptic/exporter";
import {
  getHostMemoryStats,
  type HostMemoryStats,
} from "@haptic/vfs/device-memory";
import { audioStats, installDirectViewReadSync, particleStats, setHostedFileVersion } from "@haptic/render";
import { loadGameFromFiles, loadGameFromHttp, onSecurePage } from "./artifact";
import { withNames } from "./asset-names";
import { pageBuildId, pageIsOutdated } from "./build-id";
import { createDecoderPrefetch } from "./decoder-prefetch";
import { preloadPlayerWorkerPhysics, prewarmPlayerWorker, type PlayerWorkerHost } from "./worker-host";
import { startPlayerWithEngine } from "./player-engine";
import { previewConsoleCatalog } from "./console-catalog";
import type { PlayerDiagnostic, PlayerTestHandle } from "./boot";
import { mountPlayerHud, mountPlayerDebuggerOverlays, type PlayerHudStats } from "./hud";
import { applyPlayerLayout } from "./layout";
import { clearPlayerFatalError, showPlayerFatalError } from "./fatal-error";
import { createGameStop, hearPreviewHost } from "./game-stop";
import { endGameOnQuit } from "./quit";
import { createStartupRestart } from "./startup-restart";
import {
  createPreviewAssetClient,
  filesFromPreviewPack,
  PREVIEW_CONSOLE_REQUEST_MESSAGE,
  PREVIEW_CONSOLE_RESULT_MESSAGE,
  PREVIEW_CONSOLE_EVENT_MESSAGE,
  PREVIEW_CONSOLE_CATALOG_MESSAGE,
  PREVIEW_CONSOLE_CONTEXT_MESSAGE,
  PREVIEW_DIAGNOSTICS_MESSAGE,
  PREVIEW_ERROR_MESSAGE,
  PREVIEW_READY_MESSAGE,
  PREVIEW_REQUEST_PACK_MESSAGE,
  PREVIEW_RESTARTING_MESSAGE,
  PREVIEW_STOP_MESSAGE,
  PREVIEW_STOPPED_MESSAGE,
  isPreviewConsoleRequest,
  createPreviewSaveStorageClient,
} from "@haptic/exporter";
import {
  isExpectedPreviewHostMessage,
  previewHostOrigin as hostOrigin,
  previewPackFromExpectedHostMessage,
} from "./preview-protocol";

// Test builds: pixel probes read `#game`, which the Engine canvas covers; a read first writes the shown image into it.
// Installed before any Engine exists, in this page's realm (a Preview Build host's own shim cannot reach it).
if (import.meta.env.VITE_TEST_MODE === "true") installDirectViewReadSync();

/** The web package this page is from; the files whose name never changes are asked for by it. */
const pageBuild = pageBuildId(import.meta.url);
setHostedFileVersion(pageBuild);

const previewHostOrigin = hostOrigin(window.location);
// The query string and frame nesting are fixed for the page's lifetime.
const previewMode = new URLSearchParams(window.location.search).get("preview") === "1";
const previewHosted = previewMode && window.parent !== window;
/** Runtime console events mirrored into the Preview host's console. */
const PREVIEW_CONSOLE_EVENTS: ReadonlySet<string> = new Set([
  "log", "print", "diagnostic", "setBehaviourTreeDebug", "behaviourTreeSnapshot", "traceStarted", "trace", "setShowFps", "setStat", "sessionEnded",
]);
/** The one restart after a graphics context lost in the startup load, of an exported game and of a Preview Build's frame alike. */
const pageRestart = createStartupRestart();
const startupRestart: typeof pageRestart = {
  ...pageRestart,
  begin() {
    // The host's tools and its Stop follow the page that comes.
    if (previewHosted) window.parent.postMessage({ type: PREVIEW_RESTARTING_MESSAGE }, previewHostOrigin);
    pageRestart.begin();
  },
};
const startupAbort = new AbortController();
/** The build identity a boot failure reports, once the download has read it. */
let bootManifest: GameManifest | undefined;
/** What the game has reported to its Preview host, and what this page found wrong after it: the host keeps the newest list alone. */
let gameDiagnostics: readonly PlayerDiagnostic[] = [];
const pageDiagnostics: PlayerDiagnostic[] = [];
function reportToPreviewHost(): void {
  if (window.parent === window) return;
  window.parent.postMessage(
    { type: PREVIEW_DIAGNOSTICS_MESSAGE, diagnostics: [...gameDiagnostics, ...pageDiagnostics] },
    previewHostOrigin,
  );
}
if (startupRestart.restarted) pageDiagnostics.push({ code: "player.restarted", severity: "warning", message: "The graphics were lost while the Startup Scene loaded, so the game started again." });
/** The running game's stop, and its end (Event On End, its saves). */
const gameStop = createGameStop((error) => {
  console.error("[player] The game did not stop cleanly.", error);
  pageDiagnostics.push({ code: "player.cleanup.failed", severity: "error", message: `Player cleanup failed: ${error instanceof Error ? error.message : String(error)}` });
  reportToPreviewHost();
});
// Install before pack loading, fonts or asynchronous Engine initialization.
window.addEventListener("message", (event) => {
  if (!isExpectedPreviewHostMessage(event, window.parent, previewHostOrigin)) return;
  if (event.data?.type !== PREVIEW_STOP_MESSAGE) return;
  startupAbort.abort();
  const stopped = gameStop.stop();
  rootEl().dataset.booted = "false";
  // Also after a stop that failed, which `gameStop` reports: the host waits for the answer.
  void stopped.then(() => window.parent.postMessage({ type: PREVIEW_STOPPED_MESSAGE }, previewHostOrigin));
});

function rootEl(): HTMLElement {
  return document.getElementById("player-root") ?? document.body;
}

function canvasEl(): HTMLCanvasElement {
  const canvas = document.getElementById("game");
  if (canvas instanceof HTMLCanvasElement) return canvas;
  throw new Error("Player canvas is missing");
}

function setRootState(options: {
  booted: boolean;
  ticks: number;
  startupScene: string;
}): void {
  const root = rootEl();
  root.dataset.booted = options.booted ? "true" : "false";
  root.dataset.ticks = String(options.ticks);
  root.dataset.startupScene = options.startupScene;
}

function layoutFromManifest(manifest: GameManifest): void {
  applyPlayerLayout({
    root: rootEl(),
    canvas: canvasEl(),
    render: manifest.render,
  });
}

/**
 * Start the game worker and the decoder prefetch before the download, so the worker module, the
 * physics engine (once the catalog names its world) and the decoder runtimes load meanwhile. The
 * boot adopts the worker; `stop` terminates it when the launch is aborted or fails before then.
 */
function startLaunch() {
  const worker = prewarmPlayerWorker();
  const stop = () => worker?.terminate();
  startupAbort.signal.addEventListener("abort", stop, { once: true });
  return {
    worker,
    loading: {
      prefetchDecoders: createDecoderPrefetch(document.baseURI),
      onManifest: (manifest: GameManifest) => {
        if (pageIsOutdated(pageBuild, manifest.buildId)) {
          startupAbort.abort();
          window.location.reload();
          return;
        }
        bootManifest = manifest;
        preloadPlayerWorkerPhysics(worker, manifest.physicsWorld);
      },
    },
    /** The launch ended: on failure the worker goes, on success the boot owns it. */
    settle: (failed: boolean) => {
      startupAbort.signal.removeEventListener("abort", stop);
      if (failed) stop();
    },
  };
}

/** Preview hands off the catalog; every asset file is requested from the host. */
async function launchFromPreview(files: Map<string, Uint8Array>, traceByteBudget: number): Promise<void> {
  const launch = startLaunch();
  const source = createPreviewAssetClient({ send: message => window.parent.postMessage(message, previewHostOrigin) });
  const receive = (event: MessageEvent) => {
    if (isExpectedPreviewHostMessage(event, window.parent, previewHostOrigin)) source.receive(event.data);
  };
  window.addEventListener("message", receive);
  const release = () => { source.dispose(); window.removeEventListener("message", receive); };
  startupAbort.signal.addEventListener("abort", release, { once: true });
  try {
    const game = await loadGameFromFiles(files, { ...launch.loading, signal: startupAbort.signal, readFile: source.readFile });
    const dispose = game.dispose;
    game.dispose = () => { try { dispose?.(); } finally { startupAbort.signal.removeEventListener("abort", release); release(); } };
    try { await launchLoaded(game, launch.worker, traceByteBudget); } catch (error) { game.dispose(); throw error; }
    launch.settle(false);
  } catch (error) { startupAbort.signal.removeEventListener("abort", release); release(); launch.settle(true); throw error; }
}

async function launchFromHttp(): Promise<void> {
  const launch = onSecurePage(startLaunch);
  try {
    const game = await loadGameFromHttp(document.baseURI, fetch, startupAbort.signal, launch.loading);
    try { await launchLoaded(game, launch.worker); } catch (error) { game.dispose?.(); throw error; }
    launch.settle(false);
  } catch (error) { launch.settle(true); throw error; }
}

async function launchLoaded(
  game: Awaited<ReturnType<typeof loadGameFromFiles>>,
  worker: PlayerWorkerHost | undefined,
  traceByteBudget?: number,
): Promise<void> {
  startupAbort.signal.throwIfAborted();
  const canvas = canvasEl();
  let runtimeRender = game.manifest.render;
  layoutFromManifest(game.manifest);
  const hud = mountPlayerHud(
    document.getElementById("player-hud") ?? document.createElement("div"),
    // Preview Build starts with Stats closed, like Play; its overlay toggles them.
    { bundleDebugger: game.manifest.bundleDebugger, visible: !previewHosted },
  );
  let currentLightsDebugText: string | null = null;
  let currentOcclusionOverlay: PlayerHudStats["occlusionOverlay"] = null;
  const stopDebuggerOverlays = mountPlayerDebuggerOverlays(rootEl(), {
    lightsDebugText: () => currentLightsDebugText,
    occlusionOverlay: () => currentOcclusionOverlay,
    bundleDebugger: game.manifest.bundleDebugger,
  });
  setRootState({
    booted: false,
    ticks: 0,
    startupScene: game.manifest.startupSceneGuid,
  });
  let hostMemory: HostMemoryStats | null = null;
  const refreshHostMemory = () => {
    void getHostMemoryStats()
      .then((stats) => {
        hostMemory = stats;
      })
      .catch(() => {
        hostMemory = null;
      });
  };
  // Session-scoped feed of the Stats HUD, which only a debugger build has; cleared with the page, same as the render loop.
  let memoryInterval: number | undefined;
  if (game.manifest.bundleDebugger) {
    refreshHostMemory();
    memoryInterval = window.setInterval(refreshHostMemory, 1000);
  }
  let stopped = false;
  let previewDiagnostics: ReturnType<typeof import("./preview-diagnostics")["installPreviewDiagnostics"]> | undefined;
  let preparingDiagnostics: Promise<void> | undefined;
  const previewSaves = previewHosted ? createPreviewSaveStorageClient({
    source: () => window.parent,
    origin: () => previewHostOrigin,
    send: (message) => window.parent.postMessage(message, previewHostOrigin),
  }) : null;
  const receiveSaveMessage = (event: MessageEvent) => previewSaves?.receive(event);
  if (previewSaves) window.addEventListener("message", receiveSaveMessage);
  let layoutObserver: ResizeObserver | null = null;
  const cleanupPage = (ended?: Promise<void>) => {
    if (stopped) return;
    stopped = true;
    // The ending game still saves through the Preview host.
    const releaseSaves = () => {
      window.removeEventListener("message", receiveSaveMessage);
      previewSaves?.dispose();
    };
    rootEl().dataset.booted = "false";
    const errors: unknown[] = [];
    for (const release of [
      () => gameStop.ending(ended, releaseSaves),
      () => window.clearInterval(memoryInterval),
      () => layoutObserver?.disconnect(),
      () => { void previewDiagnostics?.close(); },
      stopDebuggerOverlays,
    ]) {
      try { release(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, "Player page cleanup failed.");
  };

  const session = await startPlayerWithEngine({
    signal: startupAbort.signal,
    canvas,
    game,
    worker,
    saveStorage: previewSaves?.storage,
    traceByteBudget,
    previewDiagnostics: previewHosted,
    onStopped: cleanupPage,
    statsDetailed: hud.detailed,
    startupRestart,
    onConsoleEvent: (command) => {
      hud.applyCommand(command);
      // `quit` stops a standalone game here, and closes a desktop or Android package's window; a Preview host stops its player itself.
      if (command.type === "sessionEnded" && !previewHosted) {
        queueMicrotask(() => endGameOnQuit(game.manifest.platform, { stop: () => { void gameStop.stop(); }, closeWindow: () => window.close() }));
      }
      if (!previewHosted || !PREVIEW_CONSOLE_EVENTS.has(command.type)) return;
      window.parent.postMessage(
        { type: PREVIEW_CONSOLE_EVENT_MESSAGE, command },
        previewHostOrigin,
      );
    },
    onRenderOutputChanged: (render) => {
      runtimeRender = render;
      applyPlayerLayout({ root: rootEl(), canvas: canvasEl(), render });
    },
    onStats: (stats) => {
      if (stopped) return;
      currentLightsDebugText = stats.lightsDebugText ?? null;
      currentOcclusionOverlay = stats.occlusionOverlay ?? null;
      hud.setStats({ ...stats, ...hostMemory });
      setRootState({
        booted: stats.ticks > 0,
        ticks: stats.ticks,
        startupScene: game.manifest.startupSceneGuid,
      });
    },
    onDiagnostic: (diagnostics) => {
      gameDiagnostics = diagnostics;
      reportToPreviewHost();
    },
  }).catch((error: unknown) => {
    const failures: unknown[] = [error];
    try { cleanupPage(); } catch (cleanupError) { failures.push(cleanupError); }
    if (failures.length > 1)
      throw new AggregateError(failures, "Player page startup cleanup failed.", { cause: error });
    throw error;
  });
  if (stopped || startupAbort.signal.aborted) {
    try { session.stop(); } finally { cleanupPage(); }
    return;
  }
  layoutObserver =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => applyPlayerLayout({ root: rootEl(), canvas: canvasEl(), render: runtimeRender }));
  layoutObserver?.observe(rootEl());
  if (import.meta.env.VITE_TEST_MODE === "true") {
    (
      window as typeof window & {
        __hapticPlayerTest?: PlayerTestHandle;
      }
    ).__hapticPlayerTest = {
      tickIndex: () => session.ticks(),
      visuals: () => session.visuals(),
      rendering: () => session.rendering(),
      scalability: () => session.scalability(),
      shadowDiagnostics: () => session.shadowDiagnostics(),
      meshMaterialNames: () => session.meshMaterialNames(),
      text2dLayouts: () => session.text2dLayouts(),
      postProcessPassCount: () => session.postProcessPassCount(),
      renderTasks: () => session.renderTasks(),
      setRenderSettings: (settings) => session.setRenderSettings(settings),
      executeConsoleCommand: (line) => session.executeConsoleCommand(line),
      stop: () => session.stop(),
    };
    // Test-mode hatches, as in the editor; release players do not install them.
    Object.assign(window, { __hapticAudioStats: audioStats, __hapticParticleStats: particleStats });
  }
  if (window.parent !== window) {
    window.parent.postMessage(
      { type: PREVIEW_CONSOLE_CATALOG_MESSAGE, ...previewConsoleCatalog(game), actors: [] },
      previewHostOrigin,
    );
    window.parent.postMessage(
      {
        type: PREVIEW_READY_MESSAGE,
        startupSceneGuid: game.manifest.startupSceneGuid,
      },
      previewHostOrigin,
    );
  }
  // One inspection runs at a time; requests during it coalesce into one more.
  let inspecting = false;
  let inspectAgain = false;
  let publishedActors: readonly string[] = [];
  const refreshActorCatalog = () => {
    if (inspecting) { inspectAgain = true; return; }
    inspecting = true;
    inspectAgain = false;
    void session
      .inspectWorld()
      .then((snapshot) => {
        if (stopped) return;
        const actors = [
          ...new Set(
            snapshot.nodes.flatMap((node) =>
              node.kind === "actor" ? [node.label, node.id] : [],
            ),
          ),
        ];
        if (actors.length === publishedActors.length && actors.every((actor, index) => actor === publishedActors[index])) return;
        publishedActors = actors;
        window.parent.postMessage(
          { type: PREVIEW_CONSOLE_CATALOG_MESSAGE, actors },
          previewHostOrigin,
        );
      })
      // A failed or unanswered inspection keeps the last published actors and
      // the next context request retries. Console output would reach the
      // game's Preview log through console capture, once per poll.
      .catch(() => {})
      .finally(() => {
        inspecting = false;
        if (inspectAgain && !stopped) refreshActorCatalog();
      });
  };
  const stop = async () => {
    if (stopped) return;
    let result: ReturnType<typeof session.stop>;
    try { result = session.stop(); } finally { cleanupPage(); }
    if (result.diagnostics.length > 0) {
      gameDiagnostics = result.diagnostics;
      reportToPreviewHost();
    }
  };
  gameStop.started(stop);
  const receiveFromHost = (event: MessageEvent) => {
    if (previewMode && session.previewDiagnostics && event.data?.type === "haptic-preview-diagnostic-control") {
      if (previewDiagnostics) { previewDiagnostics.receive(event); return; }
      if (event.data?.action !== "open" || preparingDiagnostics) return;
      // This independently built entry is absent from ordinary exported games.
      // A runtime URL keeps it out of the player bundle.
      const url = new URL(import.meta.env.DEV ? "./src/preview-diagnostics.ts" : "./player-preview-diagnostics.js", document.baseURI).href;
      preparingDiagnostics = (async () => {
        const module = await import(/* @vite-ignore */ url) as typeof import("./preview-diagnostics");
        if (stopped) return;
        previewDiagnostics = module.installPreviewDiagnostics(session.previewDiagnostics!, {
          source: () => window.parent, origin: () => previewHostOrigin,
          send: (message, transfer) => window.parent.postMessage(message, previewHostOrigin, transfer ?? []),
        });
        previewDiagnostics.receive(event);
      })().catch((error: unknown) => { console.warn("Preview diagnostics could not load.", error); })
        .finally(() => { preparingDiagnostics = undefined; });
      return;
    }
    if (previewMode && event.data?.type === PREVIEW_CONSOLE_CONTEXT_MESSAGE) {
      refreshActorCatalog();
      return;
    }
    if (
      previewMode &&
      event.data?.type === PREVIEW_CONSOLE_REQUEST_MESSAGE &&
      isPreviewConsoleRequest(event.data)
    ) {
      const { requestId, line } = event.data;
      void session.executeConsoleCommand(line).then((result) => {
        window.parent.postMessage(
          { type: PREVIEW_CONSOLE_RESULT_MESSAGE, requestId, ...result },
          previewHostOrigin,
        );
      });
      return;
    }
  };
  hearPreviewHost(window, {
    isHost: (event) => isExpectedPreviewHostMessage(event, window.parent, previewHostOrigin),
    ended: () => stopped,
    receive: receiveFromHost,
  });
}

function bootFailure(error: unknown): void {
  if (startupAbort.signal.aborted) return;
  const message = withNames(error instanceof Error ? error.message : String(error), { assets: bootManifest?.assets });
  rootEl().dataset.error = message;
  showPlayerFatalError({ kind: "boot", error, manifest: bootManifest, restarted: startupRestart.restarted });
  startupRestart.end();
  if (window.parent !== window) {
    window.parent.postMessage(
      { type: PREVIEW_ERROR_MESSAGE, message },
      previewHostOrigin,
    );
  }
}

if (previewMode) {
  // What the page already knows: that it is a restart.
  if (pageDiagnostics.length > 0) reportToPreviewHost();
  let launched = false;
  window.addEventListener("message", (event) => {
    const pack = previewPackFromExpectedHostMessage(
      event,
      window.parent,
      previewHostOrigin,
    );
    if (!pack) return;
    // The host may resend the pack until it sees the player boot; ignore repeats
    // while a launch is running or has started. A failed launch accepts a later pack.
    if (launched) return;
    launched = true;
    delete rootEl().dataset.error;
    clearPlayerFatalError();
    void launchFromPreview(filesFromPreviewPack(pack), pack.traceByteBudget).catch((error: unknown) => {
      if (!startupAbort.signal.aborted) launched = false;
      bootFailure(error);
    });
  });
  // Ask only once the listener above exists. Waiting for the parent's iframe
  // `load` event alone raced module evaluation and silently dropped the pack.
  if (window.parent !== window) {
    window.parent.postMessage(
      { type: PREVIEW_REQUEST_PACK_MESSAGE },
      previewHostOrigin,
    );
  }
} else {
  void launchFromHttp().catch(bootFailure);
}
