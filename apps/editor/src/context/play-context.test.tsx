import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DockviewReact, type DockviewApi, type DockviewReadyEvent } from "dockview-react";
import { createDefaultScene, createEmptyProject, engineCommandBus } from "@haptic/core";
import { AssetRegistry, createDefaultMigrationRegistry, createRegistryAssetLoadingService, projectContentRoot } from "@haptic/assets";
import { encodeHasset } from "@haptic/assets/hasset";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { OutputLogPanel } from "../panels/output-log-panel";
import { enterPhoneDockLayout } from "../shell/phone-dock-layout";
import { PlaySourceError } from "../services/play-asset-problems";
import type { SaveAllOutcome } from "./document-context-types";
import { DocumentWorkspaceProvider } from "./document-workspace-context";
import {
  PlayProvider,
  useOptionalPlay,
  useOutputLog,
  usePlay,
} from "./play-context";

const host = vi.hoisted(() => {
  const diagnostics = new Set<(line: string) => void>();
  const noProject: Record<string, unknown> = {
    onSessionDiagnostic: (listener: (line: string) => void) => {
      diagnostics.add(listener);
      return () => {
        diagnostics.delete(listener);
      };
    },
  };
  return {
    diagnostics,
    noProject,
    documents: noProject,
    validation: { setDiagnostics: vi.fn(), revealDiagnostics: vi.fn(), setFocusDiagnostic: vi.fn() },
    settings: {
      settings: { debuggerDefaults: { pauseOnPlay: false } },
      updateDebuggerDefaults: vi.fn(async () => {}),
    },
  };
});

// Session data and settings are external to the subscription boundary under test.
vi.mock("./document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => host.documents));
vi.mock("./validation-context", () => ({
  useValidation: () => host.validation,
}));
vi.mock("./app-settings-context", async () => {
  // This device's Scalability, one object for the module, as the real hook keeps it while nothing changes.
  const scalability = (await import("@haptic/core")).defaultScalabilitySettings();
  return {
    useAppSettings: () => host.settings,
    useScalabilitySettings: () => scalability,
    getAppSettingsSnapshot: () => ({ ...host.settings, settings: { ...host.settings.settings, scalability } }),
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  host.documents = host.noProject;
});

it("delivers logs only to their subscribers while Play controls stay live", async () => {
  const renders = { play: 0, optional: 0, log: 0 };
  let controls!: ReturnType<typeof usePlay>;
  function PlayConsumer() {
    controls = usePlay();
    renders.play += 1;
    return (
      <output data-testid="play-controls">
        {String(controls.pauseOnPlay)}
      </output>
    );
  }
  function OptionalConsumer() {
    const play = useOptionalPlay();
    renders.optional += 1;
    return (
      <output data-testid="optional-controls">
        {String(play?.pauseOnPlay)}
      </output>
    );
  }
  function LogConsumer() {
    const { lines } = useOutputLog();
    renders.log += 1;
    return <output data-testid="logs">{lines.join("\n")}</output>;
  }
  const view = render(
    <PlayProvider>
      <PlayConsumer />
      <OptionalConsumer />
      <LogConsumer />
    </PlayProvider>,
  );
  expect(screen.getByTestId("play-controls").textContent).toBe("false");
  const initial = { ...renders };
  act(() =>
    engineCommandBus.dispatch({
      type: "log",
      message: "Engine Line",
    }),
  );
  act(() => {
    for (const listener of host.diagnostics) listener("Session Line");
  });
  act(() => controls.appendLog("Utility Line"));
  // Lines from separate events within one frame commit together, in arrival order.
  await waitFor(() => expect(screen.getByTestId("logs").textContent).toBe(
    "[Engine] Engine Line\nSession Line\nUtility Line",
  ));
  expect(renders.log).toBe(initial.log + 1);
  expect(renders.play).toBe(initial.play);
  expect(renders.optional).toBe(initial.optional);

  const beforeControlChange = { ...renders };
  act(() => controls.setPauseOnPlay(true));
  expect(screen.getByTestId("play-controls").textContent).toBe("true");
  expect(screen.getByTestId("optional-controls").textContent).toBe("true");
  expect(renders.play).toBeGreaterThan(beforeControlChange.play);
  expect(renders.log).toBe(beforeControlChange.log);
  view.unmount();
  expect(host.diagnostics.size).toBe(0);
});

it("does not start a Play session that no preparation owns", async () => {
  let controls!: ReturnType<typeof usePlay>;
  function PlayConsumer() {
    controls = usePlay();
    return null;
  }
  function LogConsumer() {
    const { lines } = useOutputLog();
    return <output data-testid="logs">{lines.join("\n")}</output>;
  }
  render(
    <PlayProvider>
      <PlayConsumer />
      <LogConsumer />
    </PlayProvider>,
  );
  // Play Anyway after a device loss stopped the blocked preparation calls this with nothing prepared.
  act(() => controls.launchPlay({ scripts: [] }));
  await act(async () => {});
  expect(controls.sessionState).toMatchObject({ generation: 0, lifecycle: "idle" });
  expect(screen.getByTestId("logs").textContent).not.toContain("Play failed");
});

it("keeps Play controls stable across document edits while Play saves the newest dirty documents", async () => {
  const scene = {
    id: "scene:assets/Main.scene.hasset",
    ref: { kind: "scene", path: "assets/Main.scene.hasset", label: "Main" },
    content: createDefaultScene(),
    dirty: false,
  };
  const hero = {
    id: "graph:assets/Hero.class.hasset",
    ref: { kind: "graph", path: "assets/Hero.class.hasset", label: "Hero Class" },
    content: { nodes: [], edges: [] },
    dirty: false,
  };
  // Saving never finishes, so the prepare dialog stays in its Saving phase.
  const saveAll = vi.fn(() => new Promise<SaveAllOutcome>(() => {}));
  const clean = {
    ...host.noProject,
    openDocuments: [scene, hero],
    activeDocumentId: scene.id,
    saveAll,
  };
  host.documents = clean;
  let controls!: ReturnType<typeof usePlay>;
  function PlayConsumer() {
    controls = usePlay();
    return null;
  }
  const view = render(
    <PlayProvider>
      <PlayConsumer />
    </PlayProvider>,
  );
  const beforeEdit = controls;

  const editedHero = { ...hero, dirty: true };
  host.documents = {
    ...clean,
    openDocuments: [scene, editedHero],
    dirtyDocuments: [editedHero],
  };
  view.rerender(
    <PlayProvider>
      <PlayConsumer />
    </PlayProvider>,
  );
  expect(controls).toBe(beforeEdit);

  // A Play button rendered before the edit still sees the edited graph, and
  // asks before saving it.
  await act(async () => {
    void beforeEdit.requestPlay();
  });
  expect(saveAll).not.toHaveBeenCalled();
  expect(screen.getByTestId("play-unsaved-names").textContent).toBe("Hero Class");
  await act(async () => {
    fireEvent.click(screen.getByTestId("play-unsaved-save"));
  });
  expect(saveAll).toHaveBeenCalledTimes(1);
  const dialog = screen.getByTestId("play-prepare-dialog");
  expect(dialog.textContent).toContain("Saving 1 Document");
  expect(dialog.textContent).toContain("Hero Class");
});

it("stops Play when its save leaves a document someone else has locked unsaved", async () => {
  const scene = {
    id: "scene:assets/Main.scene.hasset",
    ref: { kind: "scene", path: "assets/Main.scene.hasset", label: "Main" },
    content: createDefaultScene(),
    dirty: true,
  };
  const saveAll = vi.fn(async (): Promise<SaveAllOutcome> => "locked");
  host.documents = {
    ...host.noProject,
    openDocuments: [scene],
    dirtyDocuments: [scene],
    activeDocumentId: scene.id,
    saveAll,
  };
  let controls!: ReturnType<typeof usePlay>;
  function PlayConsumer() {
    controls = usePlay();
    return null;
  }
  render(
    <PlayProvider>
      <PlayConsumer />
    </PlayProvider>,
  );
  await act(async () => {
    void controls.requestPlay();
  });
  await act(async () => {
    fireEvent.click(screen.getByTestId("play-unsaved-save"));
  });
  // Save Failed names Play when someone else's lock kept a document unsaved.
  expect(saveAll).toHaveBeenCalledWith("play");
  await waitFor(() => expect(screen.queryByTestId("play-prepare-dialog")).toBeNull());
  expect([controls.playing, controls.preparing]).toEqual([false, false]);
});

it("keeps Play stopped and the preparation error visible even with fixture injection enabled", async () => {
  const scene = {
    id: "scene:assets/Main.scene.hasset",
    ref: { kind: "scene", path: "assets/Main.scene.hasset", label: "Main" },
    content: createDefaultScene(),
    dirty: false,
  };
  host.documents = { ...host.noProject, openDocuments: [scene], activeDocumentId: scene.id };
  let controls!: ReturnType<typeof usePlay>;
  function Consumer() {
    controls = usePlay();
    const { lines } = useOutputLog();
    return <output data-testid="logs">{lines.join("\n")}</output>;
  }
  render(<PlayProvider><Consumer /></PlayProvider>);

  await act(async () => { await controls.requestPlay({ injectFixtureThrow: true }); });

  expect(controls.playing).toBe(false);
  expect(controls.preparing).toBe(false);
  expect(screen.queryByTestId("play-prepare-dialog")).toBeNull();
  await waitFor(() => expect(screen.getByTestId("logs").textContent).toBe("Play preparation failed: No project catalog is available."));
});

const MAIN_SCENE_ID = "scene:assets/Main.scene.hasset";
const OTHER_SCENE_ID = "scene:assets/Other.scene.hasset";

it.each([
  { where: "visible in the active Scene document", documentId: MAIN_SCENE_ID, dialog: false },
  {
    where: "behind another tab in its dock group", documentId: MAIN_SCENE_ID, dialog: true,
    arrange: (api: DockviewApi) => api.getPanel("compiler-results")!.api.setActive(),
  },
  {
    // The phone shows the Output Log as its one window, then the user picks the Viewport.
    where: "outside the one window a phone shows", documentId: MAIN_SCENE_ID, dialog: true,
    arrange: (api: DockviewApi) => {
      enterPhoneDockLayout(api);
      api.getPanel("viewport")!.api.setActive();
    },
  },
  { where: "in a background Scene document tab", documentId: OTHER_SCENE_ID, dialog: true },
  { where: "not open", documentId: null, dialog: true },
])("shows a Play preparation failure in a dialog only when no Output Log is visible: $where", async ({ documentId, dialog, arrange }) => {
  const scene = (id: string, label: string) => ({
    id,
    ref: { kind: "scene", path: id.slice("scene:".length), label },
    content: createDefaultScene(),
    dirty: false,
  });
  host.documents = {
    ...host.noProject,
    openDocuments: [scene(MAIN_SCENE_ID, "Main"), scene(OTHER_SCENE_ID, "Other")],
    activeDocumentId: MAIN_SCENE_ID,
  };
  let controls!: ReturnType<typeof usePlay>;
  function Controls() {
    controls = usePlay();
    const { lines } = useOutputLog();
    return <output data-testid="logs">{lines.join("\n")}</output>;
  }
  const onReady = ({ api }: DockviewReadyEvent) => {
    api.layout(1200, 800);
    api.addPanel({ id: "viewport", component: "window", title: "Viewport" });
    api.addPanel({ id: "output-log", component: "output-log", title: "Output Log", position: { referencePanel: "viewport", direction: "below" } });
    api.addPanel({ id: "compiler-results", component: "window", title: "Compiler Results", position: { referencePanel: "output-log", direction: "within" } });
    api.getPanel("output-log")!.api.setActive();
    arrange?.(api);
  };
  render(
    <PlayProvider>
      <Controls />
      {documentId ? (
        <DocumentWorkspaceProvider documentId={documentId}>
          <DockviewReact components={{ "output-log": OutputLogPanel, window: () => null }} onReady={onReady} />
        </DocumentWorkspaceProvider>
      ) : null}
    </PlayProvider>,
  );

  await act(async () => { await controls.requestPlay(); });
  expect(controls.playing).toBe(false);
  await waitFor(() => expect(screen.getByTestId("logs").textContent).toBe("Play preparation failed: No project catalog is available."));
  if (!dialog) {
    expect(screen.queryByRole("dialog")).toBeNull();
    return;
  }
  const failure = screen.getByRole("dialog", { name: "Play Failed" });
  expect(failure.textContent).toContain("No project catalog is available.");
  await act(async () => { fireEvent.click(within(failure).getByRole("button", { name: "Close" })); });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("cancels or plays without saving from the Unsaved Changes prompt", async () => {
  const scene = {
    id: "scene:assets/Main.scene.hasset",
    ref: { kind: "scene", path: "assets/Main.scene.hasset", label: "Main" },
    content: createDefaultScene(),
    dirty: true,
  };
  const saveAll = vi.fn(async (): Promise<SaveAllOutcome> => "saved");
  host.documents = {
    ...host.noProject,
    openDocuments: [scene],
    dirtyDocuments: [scene],
    activeDocumentId: scene.id,
    saveAll,
  };
  let controls!: ReturnType<typeof usePlay>;
  function PlayConsumer() {
    controls = usePlay();
    return null;
  }
  render(
    <PlayProvider>
      <PlayConsumer />
    </PlayProvider>,
  );
  await act(async () => {
    void controls.requestPlay();
  });
  await act(async () => {
    fireEvent.click(screen.getByTestId("play-unsaved-cancel"));
  });
  // The dialog unmounts after its closing animation.
  await waitFor(() => expect(screen.queryByTestId("play-unsaved-dialog")).toBeNull());
  // Cancel starts no Play session.
  expect(controls.sessionState.generation).toBe(0);
  await act(async () => {
    void controls.requestPlay();
  });
  await act(async () => {
    fireEvent.click(screen.getByTestId("play-unsaved-skip"));
  });
  await waitFor(() => expect(screen.queryByTestId("play-unsaved-dialog")).toBeNull());
  // Play Without Saving starts a session from the unsaved documents.
  expect(controls.sessionState.generation).toBe(1);
  expect(saveAll).not.toHaveBeenCalled();
});


it("starts neither Play nor a Simulation while an editor operation holds the documents read-only (a Pull)", async () => {
  const scene = {
    id: "scene:assets/Main.scene.hasset",
    ref: { kind: "scene", path: "assets/Main.scene.hasset", label: "Main" },
    content: createDefaultScene(),
    dirty: false,
  };
  const lockAuthoringWrites = vi.fn(() => ({ ready: Promise.resolve(true), release: () => {} }));
  host.documents = {
    ...host.noProject,
    openDocuments: [scene],
    activeDocumentId: scene.id,
    getAuthoringLock: () => ({ readOnly: true, reason: "Read-only while pulling", revision: 1 }),
    lockAuthoringWrites,
  };
  let controls!: ReturnType<typeof usePlay>;
  function PlayConsumer() {
    controls = usePlay();
    return null;
  }
  function LogConsumer() {
    const { lines } = useOutputLog();
    return <output data-testid="logs">{lines.join("\n")}</output>;
  }
  render(<PlayProvider><PlayConsumer /><LogConsumer /></PlayProvider>);
  act(() => { controls.registerSimulationViewport({ documentId: scene.id, host: document.body, suspend: async () => {}, restore() {} }); });
  // Each refusal shows where it was pressed, with what to do, not only in the Output Log.
  const refusal = async (title: string, start: () => Promise<void>) => {
    await act(async () => { await start(); });
    const dialog = screen.getByRole("dialog", { name: title });
    expect(dialog.textContent).toContain("Read-only while pulling. Press it again once the documents can be edited.");
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Close" })); });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  };
  await refusal("Play Could Not Start", () => controls.requestPlay({ saveChoice: "skip" }));
  await refusal("Simulation Could Not Start", () => controls.requestSimulate());
  act(() => { controls.setPreviewBuild(true); });
  await act(async () => { await controls.requestPlay({ saveChoice: "skip" }); });
  expect(screen.getByTestId("preparing-preview-dialog").textContent)
    .toContain("Read-only while pulling. Press it again once the documents can be edited.");
  expect(controls.sessionState.generation).toBe(0);
  expect(lockAuthoringWrites).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.getByTestId("logs").textContent).toBe([
    "Play did not start: Read-only while pulling.",
    "Simulation did not start: Read-only while pulling.",
    "Preview Build did not start: Read-only while pulling.",
  ].join("\n")));
});

it("cancels Simulation before save admission drains without touching its scene or starting a viewport", async () => {
  const scene = {
    id: "scene:assets/Main.scene.hasset",
    ref: { kind: "scene", path: "assets/Main.scene.hasset", label: "Main" },
    content: createDefaultScene(), dirty: true,
  };
  let resolveReady!: (ready: boolean) => void;
  const ready = new Promise<boolean>((resolve) => { resolveReady = resolve; });
  const release = vi.fn(() => resolveReady(false));
  const lockAuthoring = vi.fn(() => () => {});
  const saveAll = vi.fn(async (): Promise<SaveAllOutcome> => "saved");
  host.documents = {
    ...host.noProject, openDocuments: [scene], dirtyDocuments: [scene], activeDocumentId: scene.id,
    lockAuthoringWrites: () => ({ ready, release }), lockAuthoring, saveAll,
  };
  let controls!: ReturnType<typeof usePlay>;
  function Controls() { controls = usePlay(); return null; }
  render(<PlayProvider><Controls /></PlayProvider>);
  const suspend = vi.fn(async () => {});
  act(() => { controls.registerSimulationViewport({ documentId: scene.id, host: document.body, suspend, restore() {} }); });
  let preparation!: Promise<void>;
  act(() => { preparation = controls.requestSimulate(); });
  expect(controls.sessionState.mode).toBe("simulate");
  expect(lockAuthoring).not.toHaveBeenCalled();
  await act(async () => { await controls.sessionOwner.stop(); await preparation; });
  expect(release).toHaveBeenCalled();
  expect(lockAuthoring).not.toHaveBeenCalled();
  expect(saveAll).not.toHaveBeenCalled();
  expect(suspend).not.toHaveBeenCalled();
  expect(scene.dirty).toBe(true);
  expect(controls.preparing).toBe(false);
  expect(controls.canSimulate).toBe(true);
});

/**
 * A project whose open Main Scene spawns the closed Scene Layer HUD, whose Dialogue Actor's 2D Rich Text
 * shows an image no asset has.
 */
async function missingImageProject() {
  const storage = new MemoryStorageAdapter();
  await storage.pickProjectFolder();
  await storage.mkdir("assets");
  const sceneContent = { ...createDefaultScene(), name: "Main",
    settings: { ...createDefaultScene().settings, sceneLayers: [{ assetGuid: "hud", zOrder: 0, enabled: true }] } };
  const write = async (guid: string, name: string, type: string, version: number, payload: Record<string, unknown>, requires: string[]) =>
    storage.writeBinary(`assets/${name}.hasset`, await encodeHasset({ header: {
      guid, name, type, version, engineVersion: "0.0.0", mode: "thin", payload,
      dependencies: requires, requiredDependencies: requires, dependencyMetadataVersion: 1,
    }, chunks: [] }));
  const formats = createDefaultMigrationRegistry();
  await write("main", "Main", "Scene", formats.currentVersion("Scene"), sceneContent as unknown as Record<string, unknown>, ["hud"]);
  await write("hud", "HUD", "SceneLayer", formats.currentVersion("SceneLayer") || 1, { name: "HUD", actors: [{
    id: "dialogue", name: "Dialogue", classId: "Actor", components: [
      { id: "rich", classId: "2DRichTextComponent", properties: { text: "Hi [img=MISSING_ID size=14]" } },
    ],
  }] }, ["MISSING_ID"]);
  const registry = new AssetRegistry(storage);
  await registry.mountRoot(projectContentRoot());
  const loading = createRegistryAssetLoadingService(registry, { projectId: "missing-image" });
  const projectDocument = createEmptyProject("Missing Image");
  projectDocument.settings.startupSceneGuid = "main";
  const scene = { id: "scene:assets/Main.hasset", ref: { kind: "scene", path: "assets/Main.hasset", label: "Main" }, content: sceneContent, dirty: false };
  const openDocuments: unknown[] = [scene];
  const openDocument = vi.fn(async (ref: { kind: string; path: string; label: string }) => {
    openDocuments.push({ id: `${ref.kind}:${ref.path}`, ref, content: {}, dirty: false });
  });
  const setActiveDocument = vi.fn();
  host.documents = {
    ...host.noProject, openDocuments, activeDocumentId: scene.id, assetRegistry: registry, projectDocument,
    checkOpenGraphs: async () => GRAPH_CHECKS,
    createAssetLoadScope: (owner: string, options?: { keep?: boolean }) => loading.createScope(owner, options),
    openDocument, setActiveDocument,
    lockAuthoringWrites: () => ({ ready: Promise.resolve(true), release() {} }),
    beginSimulationDocument: () => ({ baseline: scene, release() {} }),
  };
  return { scene, openDocument, setActiveDocument, loading };
}

/** What Play's compile finds on the open graphs: an error in a Class the played Scene does not use. */
const GRAPH_CHECKS = [{ documentId: "graph:assets/Hero.class.hasset", path: "assets/Hero.class.hasset", content: {}, rows: [
  { severity: "error", code: "type.mismatch", message: "A number is no condition", assetGuid: "assets/Hero.class.hasset", graphId: "graph:assets/Hero.class.hasset", nodeId: "branch" },
] }];
const MISSING_IMAGE_MESSAGE = "2D Rich Text on \"Dialogue\" in Scene Layer \"HUD\" uses an asset that does not exist: MISSING_ID (Text).";

it("stops Play on a missing required asset with a navigable problem: Compiler Results, the Output Log and a dialog without Play Anyway", async () => {
  const { openDocument, setActiveDocument, loading } = await missingImageProject();
  let controls!: ReturnType<typeof usePlay>;
  function Controls() {
    controls = usePlay();
    const { lines } = useOutputLog();
    return <output data-testid="logs">{lines.join("\n")}</output>;
  }
  render(<PlayProvider><Controls /></PlayProvider>);

  await act(async () => { await controls.requestPlay(); });

  expect(controls.playing).toBe(false);
  await waitFor(() => expect(screen.getByTestId("logs").textContent).toBe(`Play preparation failed: ${MISSING_IMAGE_MESSAGE}`));
  const problem = {
    severity: "error", code: "play.missing_asset", message: MISSING_IMAGE_MESSAGE, assetGuid: "hud",
    graphId: "scene-layer:assets/HUD.hasset", actorId: "dialogue", componentId: "rich",
  };
  expect(host.validation.setDiagnostics).toHaveBeenLastCalledWith([expect.objectContaining(problem)]);
  // The open graphs' own problems follow, after the list above took the place of the launching document's.
  await waitFor(() => expect(host.validation.revealDiagnostics).toHaveBeenCalledExactlyOnceWith(GRAPH_CHECKS));
  expect(host.validation.revealDiagnostics.mock.invocationCallOrder[0]).toBeGreaterThan(host.validation.setDiagnostics.mock.invocationCallOrder.at(-1)!);
  const dialog = screen.getByRole("alertdialog", { name: "Play Could Not Start" });
  expect(within(dialog).queryByRole("button", { name: "Play Anyway" })).toBeNull();
  expect(screen.queryByTestId("play-failed-dialog")).toBeNull();
  await waitFor(() => expect(within(dialog).getByTestId("play-blocked-row").textContent).toBe(`Error${MISSING_IMAGE_MESSAGE}play.missing_asset HUD`));

  // The row opens the Scene Layer and hands it the Actor and component to select.
  await act(async () => { fireEvent.click(within(dialog).getByTestId("play-blocked-row")); });
  expect(openDocument).toHaveBeenCalledWith({ kind: "scene-layer", path: "assets/HUD.hasset", label: "HUD" });
  expect(host.validation.setFocusDiagnostic).toHaveBeenCalledWith(expect.objectContaining(problem), "scene-layer:assets/HUD.hasset");
  expect(setActiveDocument).toHaveBeenCalledWith("scene-layer:assets/HUD.hasset");
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  loading.dispose();
});

it("reports a missing required asset the same way when a Simulation starts", async () => {
  const { scene, loading } = await missingImageProject();
  let controls!: ReturnType<typeof usePlay>;
  function Controls() {
    controls = usePlay();
    const { lines } = useOutputLog();
    return <output data-testid="logs">{lines.join("\n")}</output>;
  }
  render(<PlayProvider><Controls /></PlayProvider>);
  act(() => { controls.registerSimulationViewport({ documentId: scene.id, host: document.body, suspend: async () => {}, restore() {} }); });

  await act(async () => { await controls.requestSimulate(); });

  await waitFor(() => expect(screen.getByTestId("logs").textContent).toBe(`Simulation preparation failed: ${MISSING_IMAGE_MESSAGE}`));
  expect(host.validation.setDiagnostics).toHaveBeenLastCalledWith([expect.objectContaining({ code: "play.missing_asset", message: MISSING_IMAGE_MESSAGE })]);
  const dialog = screen.getByRole("alertdialog", { name: "Simulation Could Not Start" });
  expect(within(dialog).queryByRole("button", { name: "Play Anyway" })).toBeNull();
  await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Close" })); });
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(controls.sessionState.lifecycle).toBe("idle");
  loading.dispose();
});

/** A project whose Game Instance Class "My Game" does not compile: its Begin Play node calls a function no Class declares. */
async function brokenGameInstanceProject() {
  const storage = new MemoryStorageAdapter();
  await storage.pickProjectFolder();
  await storage.mkdir("assets");
  const formats = createDefaultMigrationRegistry();
  const sceneContent = { ...createDefaultScene(), name: "Main" };
  const write = async (guid: string, name: string, type: string, version: number, payload: Record<string, unknown>, parentClass?: string) =>
    storage.writeBinary(`assets/${name}.hasset`, await encodeHasset({ header: {
      guid, name, type, version, engineVersion: "0.0.0", mode: "thin", payload, ...(parentClass ? { parentClass } : {}),
      dependencies: [], requiredDependencies: [], dependencyMetadataVersion: 1, requiredVariableNames: [],
    }, chunks: [] }));
  await write("main", "Main", "Scene", formats.currentVersion("Scene"), sceneContent as unknown as Record<string, unknown>);
  await write("my-game", "MyGame", "Class", formats.currentVersion("Class") || 1, {
    nodes: [{ id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} }], edges: [], members: [],
  }, "GameInstance");
  const registry = new AssetRegistry(storage);
  await registry.mountRoot(projectContentRoot());
  const loading = createRegistryAssetLoadingService(registry, { projectId: "broken-game-instance" });
  const projectDocument = createEmptyProject("Broken Game Instance");
  projectDocument.settings.startupSceneGuid = "main";
  projectDocument.settings.gameInstanceClass = "MyGame";
  const scene = { id: "scene:assets/Main.hasset", ref: { kind: "scene", path: "assets/Main.hasset", label: "Main" }, content: sceneContent, dirty: false };
  const openDocuments: unknown[] = [scene];
  const openDocument = vi.fn(async (ref: { kind: string; path: string; label: string }) => {
    openDocuments.push({ id: `${ref.kind}:${ref.path}`, ref, content: {}, dirty: false });
  });
  // The compile reports what the real one reports for the Game Instance: its path, graph and node.
  const problem = { severity: "error" as const, code: "function.unknown", message: 'Function "Jump" is not declared.',
    assetGuid: "assets/MyGame.hasset", graphId: "graph:assets/MyGame.hasset", nodeId: "begin" };
  const collectPlayPreviewScripts = vi.fn(async (required: ReadonlySet<string>) => ({
    bundles: required.has("my-game") ? [{ assetGuid: "my-game", classId: "MyGame", source: "", anchors: [], entryPoints: [] }] : [],
    diagnostics: required.has("my-game") ? [problem] : [],
  }));
  host.documents = {
    ...host.noProject, openDocuments, activeDocumentId: scene.id, assetRegistry: registry, projectDocument,
    createAssetLoadScope: (owner: string, options?: { keep?: boolean }) => loading.createScope(owner, options),
    openDocument, setActiveDocument: vi.fn(), collectPlayPreviewScripts, checkOpenGraphs: async () => GRAPH_CHECKS,
    lockAuthoringWrites: () => ({ ready: Promise.resolve(true), release() {} }),
    beginSimulationDocument: () => ({ baseline: scene, release() {} }),
  };
  return { scene, openDocument, loading, problem };
}

it("stops Play on a Game Instance Class that does not compile with Compile Errors, its row naming the Class and node and opening it", async () => {
  const { openDocument, loading, problem } = await brokenGameInstanceProject();
  let controls!: ReturnType<typeof usePlay>;
  function Controls() { controls = usePlay(); return null; }
  render(<PlayProvider><Controls /></PlayProvider>);

  await act(async () => { await controls.requestPlay(); });

  const dialog = await screen.findByRole("alertdialog", { name: "Compile Errors" });
  expect(screen.queryByTestId("play-failed-dialog")).toBeNull();
  expect(within(dialog).getByRole("button", { name: "Play Anyway" })).toBeTruthy();
  await waitFor(() => expect(within(dialog).getByTestId("play-blocked-row").textContent)
    .toBe(`Error${problem.message}function.unknown MyGame › Event Begin Play`));
  await act(async () => { fireEvent.click(within(dialog).getByTestId("play-blocked-row")); });
  expect(openDocument).toHaveBeenCalledWith({ kind: "graph", path: "assets/MyGame.hasset", label: "MyGame" });
  expect(host.validation.setFocusDiagnostic).toHaveBeenCalledWith(expect.objectContaining({ nodeId: "begin" }), "graph:assets/MyGame.hasset");
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(controls.sessionState.lifecycle).toBe("idle");
  loading.dispose();
});

it("starts Play over an error in an open Class the played Scene does not use, and shows it on that Class", async () => {
  const { loading } = await brokenGameInstanceProject();
  host.documents = { ...host.documents, collectPlayPreviewScripts: async () => ({ bundles: [], diagnostics: [] }) };
  let controls!: ReturnType<typeof usePlay>;
  function Controls() {
    controls = usePlay();
    const { lines } = useOutputLog();
    return <output data-testid="logs">{lines.join("\n")}</output>;
  }
  render(<PlayProvider><Controls /></PlayProvider>);

  await act(async () => { await controls.requestPlay(); });

  // Nothing blocked the launch: it went on to the Engine, which jsdom has none of.
  await waitFor(() => expect(screen.getByTestId("logs").textContent).toBe("Play failed: could not create Engine."));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(host.validation.revealDiagnostics).toHaveBeenCalledExactlyOnceWith(GRAPH_CHECKS);
  // Its own document's list has it, not the list of what Play compiled.
  expect(host.validation.setDiagnostics.mock.calls.flat(2)).not.toContainEqual(expect.objectContaining({ code: "type.mismatch" }));
  loading.dispose();
});

it("links Play Failed to each node that an untrusted project may not run", async () => {
  const { openDocument, loading } = await brokenGameInstanceProject();
  const refusal = "This project is not trusted on this computer, so the Execute Script in MyGame cannot run.";
  const documents = host.documents as Record<string, unknown>;
  documents.collectPlayPreviewScripts = async (required: ReadonlySet<string>) => ({
    bundles: required.has("my-game") ? [{ assetGuid: "my-game", classId: "MyGame", source: "", anchors: [], entryPoints: [],
      trustGatedNodes: [{ nodeId: "begin", kind: "executeScript", title: "Execute Script" }] }] : [],
    diagnostics: [],
  });
  const { documentContextMock } = await import("../testing/document-context-mock");
  documents.extensionService = { ...documentContextMock(() => ({})).useRegistryState().extensionService,
    assertTrustGatedNodesAllowed: () => { throw new Error(refusal); } };
  let controls!: ReturnType<typeof usePlay>;
  function Controls() { controls = usePlay(); return null; }
  render(<PlayProvider><Controls /></PlayProvider>);

  await act(async () => { await controls.requestPlay(); });

  const dialog = await screen.findByRole("dialog", { name: "Play Failed" });
  expect(dialog.textContent).toContain(refusal);
  const cause = within(dialog).getByTestId("play-failed-source");
  await waitFor(() => expect(cause.textContent).toBe("MyGame › Event Begin Play"));
  // The project is trusted in its banner or settings, never from this dialog.
  expect(within(dialog).getAllByRole("button").map((button) => button.textContent)).toEqual(["MyGame › Event Begin Play", "Close"]);
  await act(async () => { fireEvent.click(cause); });
  expect(openDocument).toHaveBeenCalledWith({ kind: "graph", path: "assets/MyGame.hasset", label: "MyGame" });
  expect(host.validation.setFocusDiagnostic).toHaveBeenCalledWith(expect.objectContaining({ nodeId: "begin" }), "graph:assets/MyGame.hasset");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  loading.dispose();
});

it("says in a dialog when the cause of a failed Play does not open", async () => {
  const { openDocument, loading } = await brokenGameInstanceProject();
  const documents = host.documents as Record<string, unknown>;
  documents.collectPlayPreviewScripts = async () => { throw new PlaySourceError("Could not load Class MyGame.", [{ assetGuid: "my-game" }]); };
  openDocument.mockRejectedValueOnce(new Error("The file is damaged."));
  let controls!: ReturnType<typeof usePlay>;
  function Controls() { controls = usePlay(); return null; }
  render(<PlayProvider><Controls /></PlayProvider>);
  await act(async () => { await controls.requestPlay(); });

  const cause = await screen.findByTestId("play-failed-source");
  expect(screen.getByRole("dialog").textContent).toContain("Could not load Class MyGame.");
  await act(async () => { fireEvent.click(cause); });
  const dialog = await screen.findByRole("dialog", { name: "Play Failed" });
  await waitFor(() => expect(dialog.textContent).toContain("Could not open MyGame: The file is damaged."));
  expect(within(dialog).queryByTestId("play-failed-source")).toBeNull();
  loading.dispose();
});

it("shows a Simulation that compile errors stop where Simulate was pressed, with its rows and no Play Anyway", async () => {
  const { scene, loading, problem } = await brokenGameInstanceProject();
  let controls!: ReturnType<typeof usePlay>;
  function Controls() { controls = usePlay(); return null; }
  render(<PlayProvider><Controls /></PlayProvider>);
  act(() => { controls.registerSimulationViewport({ documentId: scene.id, host: document.body, suspend: async () => {}, restore() {} }); });

  await act(async () => { await controls.requestSimulate(); });

  const dialog = await screen.findByRole("alertdialog", { name: "Simulation Could Not Start" });
  expect(within(dialog).queryByRole("button", { name: "Play Anyway" })).toBeNull();
  expect(within(dialog).getByTestId("play-blocked-row").textContent).toContain(problem.message);
  await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Close" })); });
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(controls.sessionState.lifecycle).toBe("idle");
  loading.dispose();
});

it("shows Simulate pressed without an open world Scene viewport in a dialog that says what to open", async () => {
  let controls!: ReturnType<typeof usePlay>;
  function Controls() { controls = usePlay(); return null; }
  render(<PlayProvider><Controls /></PlayProvider>);
  await act(async () => { await controls.requestSimulate(); });
  const dialog = screen.getByRole("dialog", { name: "Simulation Could Not Start" });
  expect(dialog.textContent).toContain("Open a world Scene and its Scene Viewport, then press Simulate.");
});
