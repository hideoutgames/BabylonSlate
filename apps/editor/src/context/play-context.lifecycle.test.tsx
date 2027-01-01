import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDefaultScene, createEmptyProject, ok } from "@haptic/core";
import { PlayProvider, useOutputLog, usePlay } from "./play-context";
import type { TracePayload } from "@haptic/debugger";
import type { PlaySessionResult } from "../services/play-session";
import type { GameSessionOwner, GameSessionTicket } from "../services/game-session-owner";
import type { SimulationViewport } from "../services/simulation-viewport";

// What Play does with the editor's open Scene viewports and the next session's worker, through the real provider and
// session owner. Stand-ins replace
// only what lies below it: the GPU Engine, asset preparation, the game worker and the overlay.
const host = vi.hoisted(() => {
  const scene = {
    rootId: "project",
    path: "assets/Main.scene.hasset",
    header: { guid: "main-scene", type: "Scene", name: "Main" },
  };
  return {
    scene,
    registry: {
      list: () => [scene],
      getByGuid: (guid: string) => (guid === scene.header.guid ? scene : undefined),
      getByPath: (path: string) => (path === scene.path ? scene : undefined),
    },
    validation: { setDiagnostics: () => {}, revealDiagnostics: () => {}, setFocusDiagnostic: () => {} },
    settings: {
      // Engine Settings' Drop Editor World During Simulation and Play is the only setting these tests change.
      settings: { debuggerDefaults: {}, dropEditorWorldDuringPlay: false },
      updateDebuggerDefaults: async () => {},
    },
    /** Content preparation, released by the test. */
    acquired: null as null | { resolve: () => void; reject: (error: Error) => void },
    events: [] as string[],
    /** Further document state a test needs, as an open Scene to simulate. */
    documents: {} as Record<string, unknown>,
    traces: { save: vi.fn(async () => null), open: vi.fn(async () => {}) },
    overlay: null as null | {
      sessionOwner: GameSessionOwner<PlaySessionResult>;
      sessionTicket: GameSessionTicket;
      onTrace: (trace: TracePayload) => void;
      onClose: (result: PlaySessionResult, ticket?: GameSessionTicket) => void;
    },
  };
});

vi.mock("./document-context", async () => {
  const { documentContextMock } = await import("../testing/document-context-mock");
  const project = createEmptyProject("Play");
  project.settings.startupSceneGuid = host.scene.header.guid;
  return documentContextMock(() => ({
    projectDocument: project,
    assetRegistry: host.registry,
    projectGuid: "project-guid",
    onSessionDiagnostic: () => () => {},
    saveRecordedTrace: host.traces.save,
    openRecordedTrace: host.traces.open,
    exportGameArtifact: async () => ok({ files: new Map<string, Uint8Array>(), warnings: [] }) as never,
    ...host.documents,
  }));
});
vi.mock("../services/load-player-files", () => ({ loadPlayerDistFiles: async () => new Map() }));
vi.mock("./validation-context", () => ({ useValidation: () => host.validation }));
vi.mock("./app-settings-context", async () => {
  const scalability = (await import("@haptic/core")).defaultScalabilitySettings();
  return { useAppSettings: () => host.settings, useScalabilitySettings: () => scalability };
});
vi.mock("./use-project-rendering", async () => {
  const { useState } = await import("react");
  const engine = { onContextRestoredObservable: { add: () => null }, onContextLostObservable: { add: () => null, remove: () => {} } };
  // One per provider: an unmounted provider disposes its Engine and clears its refs.
  const rendering = () => ({
    engineRef: { current: engine },
    ownedEngineRef: { current: engine },
    projectEngine: { dispose: () => {} },
    projectEngineState: { phase: "idle", session: null },
    sharedEngineGeneration: 0,
    registerSharedEngine: () => {},
    ensureEngine: () => engine,
    retryRendering: async () => {},
    renderingRetrying: false,
    renderingRetryFailure: null,
    renderingFailureDismissed: false,
    setRenderingFailureDismissed: () => {},
  });
  return { useProjectRendering: () => useState(rendering)[0] };
});
vi.mock("../services/game-worker-host", () => ({
  prewarmGameWorker: () => { host.events.push("prewarm"); },
  preloadPrewarmedGameWorkerPhysics: () => {},
  disposePrewarmedGameWorker: () => { host.events.push("dispose worker"); },
}));
vi.mock("../services/play-asset-sources", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/play-asset-sources")>()),
  requiredProjectAssets: () => [],
  playDocumentOverrides: () => new Map(),
  acquirePlayStartupSources: () => new Promise((resolve, reject) => {
    host.events.push("acquire");
    host.acquired = {
      resolve: () => resolve({
        prepared: {
          game: { scenes: new Map([[host.scene.header.guid, createDefaultScene()]]), scripts: [], decodedPayloads: new Map() },
          content: { animClipCatalog: [] },
          sources: {},
          diagnostics: [],
          required: [],
          audioChunks: new Map(),
          release: () => {},
        },
        persistent: null,
      }),
      reject,
    };
  }),
}));
vi.mock("./use-play-content", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./use-play-content")>()),
  preparedPlayContent: () => ({}),
  playAudioAndNavigation: () => ({}),
}));
vi.mock("../components/play-overlay", () => ({
  PlayOverlay: (props: NonNullable<typeof host.overlay>) => {
    host.overlay = props;
    return <div data-testid="play-overlay-probe" />;
  },
}));

beforeEach(() => {
  host.settings.settings.dropEditorWorldDuringPlay = false;
  host.acquired = null;
  host.events = [];
  host.documents = {};
  host.overlay = null;
  host.traces.save.mockClear();
  host.traces.open.mockClear();
});
afterEach(cleanup);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

/** A Scene viewport that records what Play asks of it. */
function sceneViewport(): SimulationViewport & { suspend: ReturnType<typeof vi.fn>; restore: ReturnType<typeof vi.fn> } {
  return {
    documentId: "scene:main",
    host: document.createElement("div"),
    suspend: vi.fn(async () => { host.events.push("suspend"); }),
    restore: vi.fn(() => { host.events.push("restore"); }),
  };
}

async function renderPlay(children?: ReactNode) {
  const controls = { current: null as unknown as ReturnType<typeof usePlay> };
  function Consumer() {
    controls.current = usePlay();
    return null;
  }
  const view = render(<PlayProvider><Consumer />{children}</PlayProvider>);
  const viewport = sceneViewport();
  act(() => { controls.current.registerSimulationViewport(viewport); });
  return { controls, view, viewport };
}

/** Runs Play until its overlay presents, and attaches a stop that answers with `result`, as the overlay's does. */
async function presentPlay(controls: { current: ReturnType<typeof usePlay> }, view: ReturnType<typeof render>, result: PlaySessionResult) {
  let requested!: Promise<void>;
  act(() => { requested = controls.current.requestPlay(); });
  await waitFor(() => expect(host.acquired).not.toBeNull());
  await act(async () => { host.acquired!.resolve(); await requested; });
  await waitFor(() => expect(view.queryByTestId("play-overlay-probe")).not.toBeNull());
  const { sessionOwner, sessionTicket, onClose } = host.overlay!;
  sessionOwner.attach(sessionTicket, () => { onClose(result, sessionTicket); return result; });
}

/** A stopped session's result: as `play-session.ts` builds it, a view that does not confirm its release quarantines. */
function playResult(viewReleased: Promise<boolean>, workerStopped: Promise<void>): PlaySessionResult {
  return {
    diagnostics: [],
    droppedDiagnostics: 0,
    textureCountBefore: 0,
    released: Promise.all([viewReleased, workerStopped])
      .then(([confirmed]) => ({ textureCountAfter: 0, textureLeak: false, quarantined: !confirmed })),
    viewReleased,
    runtimeMode: "worker",
    lastTrace: Promise.resolve(null),
  };
}

it("keeps the editor's Scene viewports paused under Play by default, and shows them again as its overlay closes, while its worker still stops", async () => {
  const { controls, view, viewport } = await renderPlay();
  const workerStopped = deferred<void>();
  expect(controls.current.editorViewsPaused).toBe(false);
  await presentPlay(controls, view, playResult(Promise.resolve(true), workerStopped.promise));
  expect(controls.current.editorViewsPaused).toBe(true);

  await act(async () => { await controls.current.sessionOwner.stop(); });
  // The overlay closed: the kept views draw again, though the session still waits for its worker's End Play.
  expect(view.queryByTestId("play-overlay-probe")).toBeNull();
  expect(controls.current.sessionState.lifecycle).toBe("stopping");
  expect(controls.current.editorViewsPaused).toBe(false);

  await act(async () => { workerStopped.resolve(); });
  await waitFor(() => expect(controls.current.sessionState.lifecycle).toBe("idle"));
  expect(viewport.suspend).not.toHaveBeenCalled();
  expect(viewport.restore).not.toHaveBeenCalled();
});

it("releases them beside the content's preparation with Drop Editor World During Simulation and Play, and rebuilds them once Play's view released, before its worker stops", async () => {
  host.settings.settings.dropEditorWorldDuringPlay = true;
  const { controls, view, viewport } = await renderPlay();
  const viewReleased = deferred<boolean>();
  const workerStopped = deferred<void>();
  await presentPlay(controls, view, playResult(viewReleased.promise, workerStopped.promise));
  // Released as the content's preparation starts, not after it; Play takes over the textures they share.
  expect(host.events.filter((event) => event === "acquire" || event === "suspend")).toEqual(["suspend", "acquire"]);
  expect(viewport.suspend).toHaveBeenCalledWith({ handOverTextures: true });

  await act(async () => { await controls.current.sessionOwner.stop(); });
  expect(viewport.restore).not.toHaveBeenCalled();
  await act(async () => { viewReleased.resolve(true); });
  expect(viewport.restore).toHaveBeenCalledOnce();
  expect(controls.current.sessionState.lifecycle).toBe("stopping");

  await act(async () => { workerStopped.resolve(); });
  await waitFor(() => expect(controls.current.sessionState.lifecycle).toBe("idle"));
  expect(viewport.restore).toHaveBeenCalledOnce();
});

it("leaves released viewports released when Play's view does not confirm its release", async () => {
  host.settings.settings.dropEditorWorldDuringPlay = true;
  const { controls, view, viewport } = await renderPlay();
  await presentPlay(controls, view, playResult(Promise.resolve(false), Promise.resolve()));
  await act(async () => { await controls.current.sessionOwner.stop(); });
  await waitFor(() => expect(controls.current.sessionState.quarantined).toBe(true));
  expect(viewport.restore).not.toHaveBeenCalled();
});

it("rebuilds the viewports a Play released when its preparation fails", async () => {
  host.settings.settings.dropEditorWorldDuringPlay = true;
  const { controls, viewport } = await renderPlay();
  let requested!: Promise<void>;
  act(() => { requested = controls.current.requestPlay(); });
  await waitFor(() => expect(viewport.suspend).toHaveBeenCalledOnce());
  await act(async () => { host.acquired!.reject(new Error("The Scene could not be read.")); await requested; });
  await waitFor(() => expect(controls.current.sessionState.lifecycle).toBe("idle"));
  expect(viewport.restore).toHaveBeenCalledOnce();
  expect(controls.current.editorViewsPaused).toBe(false);
});

it("readies the next session's worker on idle time once a project is open and again after each session, and ends it with Play", async () => {
  const { controls, view } = await renderPlay();
  const prewarms = () => host.events.filter((event) => event === "prewarm").length;
  // Ready before the first Play, on idle time.
  await waitFor(() => expect(prewarms()).toBe(1));
  await presentPlay(controls, view, playResult(Promise.resolve(true), Promise.resolve()));
  const atPlay = prewarms();
  await act(async () => { await controls.current.sessionOwner.stop(); });
  await waitFor(() => expect(controls.current.sessionState.lifecycle).toBe("idle"));
  // The session took the ready worker: the next one is readied once it ended.
  await waitFor(() => expect(prewarms()).toBeGreaterThan(atPlay));
  expect(host.events).not.toContain("dispose worker");
  view.unmount();
  expect(host.events.at(-1)).toBe("dispose worker");
});

it("saves each trace as its recording ends, and opens the last one once the game stops", async () => {
  const trace = (seed: number) => ({ seed, frames: [] }) as unknown as TracePayload;
  const [first, last] = [trace(1), trace(2)];
  const { controls, view } = await renderPlay();
  await presentPlay(controls, view, { ...playResult(Promise.resolve(true), Promise.resolve()), lastTrace: Promise.resolve(last) });
  await act(async () => { host.overlay!.onTrace(first); });
  await act(async () => { host.overlay!.onTrace(last); });
  expect(host.traces.save.mock.calls.map(([saved]: unknown[]) => saved)).toEqual([first, last]);
  expect(host.traces.open).not.toHaveBeenCalled();
  await act(async () => { await controls.current.sessionOwner.stop(); });
  await waitFor(() => expect(host.traces.open).toHaveBeenCalledOnce());
  expect(host.traces.open.mock.calls.map(([opened]: unknown[]) => opened)).toEqual([last]);
});

it("keeps the Output Log's lines from one Play to the next until it is cleared, with those still on their way", async () => {
  const log = { current: null as unknown as ReturnType<typeof useOutputLog> };
  function LogConsumer() {
    log.current = useOutputLog();
    return null;
  }
  const { controls, view } = await renderPlay(<LogConsumer />);
  for (const line of ["First Play", "Second Play"]) {
    host.acquired = null;
    await presentPlay(controls, view, playResult(Promise.resolve(true), Promise.resolve()));
    act(() => controls.current.appendLog(line));
    await act(async () => { await controls.current.sessionOwner.stop(); });
    await waitFor(() => expect(controls.current.sessionState.lifecycle).toBe("idle"));
  }
  await waitFor(() => expect(log.current.lines).toEqual(expect.arrayContaining(["First Play", "Second Play"])));

  // A line logged in the same frame, before the press, has not shown yet: it goes too.
  act(() => { controls.current.appendLog("Just Before"); log.current.clear(); });
  expect(log.current.lines).toEqual([]);
  act(() => controls.current.appendLog("Just After"));
  await waitFor(() => expect(log.current.lines).toEqual(["Just After"]));
});

it("opens the Session Report with the errors End Play raised after Play closed", async () => {
  const { controls, view } = await renderPlay();
  const late = deferred<Awaited<NonNullable<PlaySessionResult["lateDiagnostics"]>>>();
  await presentPlay(controls, view, { ...playResult(Promise.resolve(true), Promise.resolve()), lateDiagnostics: late.promise });
  await act(async () => { await controls.current.sessionOwner.stop(); });
  expect(view.queryByTestId("preview-session-report")).toBeNull();
  await act(async () => { late.resolve({ droppedDiagnostics: 0,
    diagnostics: [{ code: "runtime.script_error", severity: "error", message: "The save slot is missing.", frameId: 1, count: 1, firstFrameId: 1, lastFrameId: 1 }] }); });
  const group = await view.findByTestId("session-report-group-toggle");
  act(() => { group.click(); });
  expect(view.getByTestId("preview-session-report").textContent).toContain("The save slot is missing.");
});

it("names the step a Preview Build failed at, and Retry starts it again from the first step", async () => {
  type ExportOptions = { onPhase?: (phase: "Compiling" | "Writing Pack") => void };
  const retried = deferred<unknown>();
  const exportGameArtifact = vi.fn(async (options: ExportOptions): Promise<unknown> => {
    options.onPhase?.("Compiling");
    options.onPhase?.("Writing Pack");
    return { ok: false, error: "Export file count 9 exceeds the limit of 1." };
  });
  Object.assign(host.documents, { exportGameArtifact });
  const { controls, view } = await renderPlay();
  act(() => { controls.current.setPreviewBuild(true); });
  await act(async () => { await controls.current.requestPlay(); });
  const failed = await view.findByRole("dialog", { name: "Preview Build Failed" });
  expect(failed.textContent).toContain("Packaging stopped at Writing Pack.");
  expect(failed.textContent).toContain("Export file count 9 exceeds the limit of 1.");

  exportGameArtifact.mockImplementation(() => retried.promise);
  await act(async () => { view.getByRole("button", { name: "Retry" }).click(); });
  const preparing = await view.findByRole("dialog", { name: "Preparing Preview" });
  expect(preparing.textContent).toContain("Collecting Assets");
  expect(preparing.textContent).not.toContain("Writing Pack");
  await act(async () => { retried.resolve({ ok: false, error: "The player is missing." }); });
  const again = await view.findByRole("dialog", { name: "Preview Build Failed" });
  expect(again.textContent).toContain("Packaging stopped at Collecting Assets.");
});

it("shows why Preview Build failed when a Scene viewport does not release, instead of staying at Launching", async () => {
  const { controls, view, viewport } = await renderPlay();
  viewport.suspend.mockRejectedValue(new Error("The rendering device was lost."));
  act(() => { controls.current.setPreviewBuild(true); });
  await act(async () => { await controls.current.requestPlay(); });
  expect(viewport.suspend).toHaveBeenCalledOnce();
  expect(controls.current.sessionState.quarantined).toBe(true);
  expect(controls.current.preparing).toBe(false);
  const dialog = await view.findByRole("dialog", { name: "Preview Build Failed" });
  expect(dialog.textContent).toContain("Packaging stopped at Launching.");
  expect(dialog.textContent).toContain("The rendering device was lost.");
  // Nothing starts until the editor reloads, so there is no Retry; its Close button dismisses it.
  expect([...dialog.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Close"]);
  act(() => { view.getByTestId("preparing-preview-cancel").click(); });
  await waitFor(() => expect(view.queryByTestId("preparing-preview-dialog")).toBeNull());
});

it.each([
  ["while its content is prepared", false],
  ["after its content is prepared", true],
])("shows why Play failed when a Scene viewport does not release %s", async (_when, contentFirst) => {
  host.settings.settings.dropEditorWorldDuringPlay = true;
  const { controls, view, viewport } = await renderPlay();
  let failRelease!: (error: Error) => void;
  viewport.suspend.mockImplementation(() => new Promise<void>((_resolve, reject) => { failRelease = reject; }));
  let requested!: Promise<void>;
  act(() => { requested = controls.current.requestPlay(); });
  await waitFor(() => expect(host.acquired).not.toBeNull());
  if (contentFirst) await act(async () => { host.acquired!.resolve(); await requested; });
  await act(async () => { failRelease(new Error("The rendering device was lost.")); });
  if (!contentFirst) await act(async () => { host.acquired!.resolve(); await requested; });
  const dialog = await view.findByTestId("play-failed-dialog");
  expect(dialog.textContent).toContain("Play Failed");
  expect(dialog.textContent).toContain("A Scene Viewport was not released. Reload the editor before starting another session. The rendering device was lost.");
  expect(view.queryByTestId("play-overlay-probe")).toBeNull();
  expect(view.queryByTestId("play-prepare-dialog")).toBeNull();
  expect([controls.current.preparing, controls.current.canPlay]).toEqual([false, false]);
});

it("shows why Simulation failed when its Scene viewport does not release", async () => {
  host.settings.settings.dropEditorWorldDuringPlay = true;
  const scene = {
    id: "scene:main", ref: { kind: "scene", path: "assets/Main.scene.hasset", label: "Main" },
    content: createDefaultScene(), layout: null, dirty: false,
  };
  host.documents = {
    openDocuments: [scene], activeDocumentId: scene.id,
    lockAuthoringWrites: () => ({ ready: Promise.resolve(true), release() {} }),
    beginSimulationDocument: () => ({ baseline: scene, release() {} }),
  };
  const { controls, view, viewport } = await renderPlay();
  viewport.suspend.mockRejectedValue(new Error("The rendering device was lost."));
  let requested!: Promise<void>;
  act(() => { requested = controls.current.requestSimulate(); });
  await waitFor(() => expect(host.acquired).not.toBeNull());
  await act(async () => { host.acquired!.resolve(); await requested; });
  const dialog = await view.findByTestId("play-failed-dialog");
  expect(dialog.textContent).toContain("Simulation Failed");
  expect(dialog.textContent).toContain("A Scene Viewport was not released. Reload the editor before starting another session. The rendering device was lost.");
  expect(view.queryByTestId("play-prepare-dialog")).toBeNull();
});
