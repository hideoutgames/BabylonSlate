import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AssetRegistry, projectContentRoot } from "@haptic/assets";
import type { Diagnostic } from "@haptic/scripting";
import {
  CONTENT_BROWSER_ID,
  CONTENT_BROWSER_REF,
  createDocumentRef,
  SOURCE_CONTROL_ID,
  SOURCE_CONTROL_REF,
} from "@haptic/core";
import { TooltipProvider } from "@haptic/ui/components/tooltip";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { receiveActiveAppSettingsUpdate } from "../context/app-settings-context";
import { GraphDebugProvider, useGraphDebugStore } from "../context/graph-debug-context";
import { KeybindProvider } from "../context/keybind-context";
import { EditorToolsProvider, useEditorTools } from "../context/editor-tools-context";
import { MaterialRenderControlProvider } from "../context/material-render-control-context";
import type { OpenDocument } from "../services/document-service";
import { getDocumentationSession, removeDocumentationSession } from "../services/documentation-sessions";
import type { GraphDebugStore } from "../services/graph-debug-store";
import { useEffect, type ComponentProps } from "react";
import { EditorChromeBar } from "./editor-chrome-bar";
import { SourceControlActionsProvider } from "./source-control-actions";
import { ExtensionCommandContext } from "./use-extension-menu-items";
import { SourceControlStateContext } from "../context/document-context-hooks";
import type { SourceControlState } from "../context/document-context-types";

const state = vi.hoisted(() => ({
  registry: null as AssetRegistry | null,
  documents: [] as OpenDocument[],
  phone: false,
  errorCount: 0,
  openErrors: [] as { diagnostic: Diagnostic; scopeKey: string }[],
  activeId: "first",
  canPlay: false,
  playFromScene: true,
  sceneViewportLoading: false,
  compileDiagnostics: [] as Diagnostic[],
  /** The open scripts compile to something else than when they were last compiled. */
  scriptsStale: true,
  sceneMode: "design" as "design" | "script",
  /** The active document's list in Compiler Results, and what the last compile knows of the document. */
  listed: [] as Diagnostic[],
  compileCheck: null as { content: unknown; unseen: boolean } | null,
  setDiagnostics: vi.fn(),
  revealDiagnostics: vi.fn(),
  buildPreview: vi.fn(async () => 0),
  checkOpenGraphs: vi.fn(async (): Promise<unknown[]> => []),
  requestPlay: vi.fn(),
  requestSimulate: vi.fn(),
  simulationUnavailableReason: null as string | null,
  sessionState: { generation: 0, mode: null as "simulate" | null, lifecycle: "idle", quarantined: false, error: null },
  stopSession: vi.fn(),
  setActiveDocument: vi.fn(),
  closeDocument: vi.fn(),
  openTransientDocument: vi.fn((ref: { kind: string; path: string }) => `${ref.kind}:${ref.path}`),
  activateDockPanel: vi.fn(),
  /** iOS or Android; false is what jsdom (the web) answers. */
  mobile: false,
  /** Locks by path for the source control state, when a test provides one. */
  locks: null as Record<string, { ours: boolean; ownerName: string }> | null,
  /** The enabled extensions as their service lists them, when a test provides one. */
  extensions: null as { entries: unknown[]; commands: unknown[] } | null,
}));

vi.mock("@haptic/vfs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/vfs")>()),
  isMobilePlatform: () => state.mobile,
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  projectName: "Test",
  openDocuments: state.documents,
  activeDocumentId: state.activeId,
  dirtyDocuments: state.documents.filter((doc) => doc.dirty),
  projectDirty: false,
  assetRegistry: state.registry,
  registryEpoch: state.registry?.generation ?? 0,
  graphsNeedCompile: state.scriptsStale,
  compileGameScripts: async () => ({ bundles: [], diagnostics: state.compileDiagnostics }),
  checkOpenGraphs: state.checkOpenGraphs,
  sceneMode: state.sceneMode,
  setActiveDocument: state.setActiveDocument,
  closeDocument: state.closeDocument,
  openTransientDocument: state.openTransientDocument,
  activateDockPanel: state.activateDockPanel,
  ...(state.extensions ? { extensionService: { subscribe: () => () => {}, getSnapshot: () => state.extensions } } : {}),
})));
vi.mock("../context/play-context", () => ({
  usePlay: () => ({
    playing: false, preparing: false, canPlay: state.canPlay, startupSceneAdvice: "Choose another Scene.", sceneViewportLoading: state.sceneViewportLoading,
    requestPlay: state.requestPlay, requestSimulate: state.requestSimulate,
    simulationUnavailableReason: state.simulationUnavailableReason,
    previewBuild: false, setPreviewBuild: vi.fn(), playFromScene: state.playFromScene,
    sessionState: state.sessionState, sessionOwner: { stop: state.stopSession }, simulationDocumentId: null,
    openSessionSource: vi.fn(),
    reportLocationSources: { findAsset: (ref: string) => ({ guid: ref, path: ref, name: `FT_${ref}`, type: "Class" }) },
  }),
  usePlayDiagnosticsActions: () => ({ appendLog: vi.fn() }),
}));
vi.mock("../context/validation-context", () => ({
  useValidation: () => ({
    errorCount: state.errorCount, openErrors: state.openErrors, diagnostics: state.listed, setDiagnostics: state.setDiagnostics,
    revealDiagnostics: state.revealDiagnostics, buildPreview: state.buildPreview, compileCheckOf: () => state.compileCheck,
  }),
}));
vi.mock("../shell/use-platform-layout", () => ({
  usePhoneLayout: () => state.phone,
}));
// Keep document navigation real; isolate unrelated project tools and dialogs.
vi.mock("./settings-modal", () => ({ SettingsModal: () => null }));
vi.mock("./global-search-dialog", () => ({ GlobalSearchDialog: () => null }));
vi.mock("./windows-menu", () => ({ WindowsMenu: () => null }));

function sourceControlState(locks: Record<string, { ours: boolean; ownerName: string }>): SourceControlState {
  const sourceControl = {
    lockStateForPath: (path: string) => (locks[path] ? (locks[path].ours ? "mine" : "theirs") : null),
    lockForPath: (path: string) => locks[path],
  };
  return { sourceControl } as unknown as SourceControlState;
}

function Chrome({ onCloseAllDocuments, onSaveProject }: Pick<ComponentProps<typeof EditorChromeBar>, "onCloseAllDocuments" | "onSaveProject">) {
  const chrome = (
    <MaterialRenderControlProvider>
      <TooltipProvider>
        {/* As in the editor route: Source Control's actions and open diff (the toolbar's version pickers). */}
        <SourceControlActionsProvider>
          <EditorChromeBar onCloseAllDocuments={onCloseAllDocuments} onSaveProject={onSaveProject} />
        </SourceControlActionsProvider>
      </TooltipProvider>
    </MaterialRenderControlProvider>
  );
  return state.locks
    ? <SourceControlStateContext.Provider value={sourceControlState(state.locks)}>{chrome}</SourceControlStateContext.Provider>
    : chrome;
}

function openDocument(id: string, ref: OpenDocument["ref"]): OpenDocument {
  return { id, ref, content: null, layout: null, dirty: false };
}

async function createRegistry() {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("test.hproject");
  const registry = new AssetRegistry(storage);
  await registry.mountRoot(projectContentRoot());
  state.registry = registry;
  return registry;
}

function typeIcon(element: HTMLElement) {
  return element
    .querySelector("[data-type-icon]")
    ?.getAttribute("data-type-icon");
}

function tabIcon(label: string) {
  const text = within(screen.getByTestId("document-tab-bar")).getByText(label);
  return typeIcon(text.closest("button")!);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  state.registry = null;
  state.documents = [];
  state.phone = false;
  state.errorCount = 0;
  state.openErrors = [];
  state.activeId = "first";
  state.canPlay = false;
  state.playFromScene = true;
  state.sceneViewportLoading = false;
  state.compileDiagnostics = [];
  state.scriptsStale = true;
  state.sceneMode = "design";
  state.listed = [];
  state.compileCheck = null;
  state.setDiagnostics.mockClear();
  state.revealDiagnostics.mockReset();
  state.buildPreview.mockReset().mockResolvedValue(0);
  state.checkOpenGraphs.mockReset().mockResolvedValue([]);
  state.requestPlay.mockClear();
  state.requestSimulate.mockClear();
  state.simulationUnavailableReason = null;
  state.sessionState = { generation: 0, mode: null, lifecycle: "idle", quarantined: false, error: null };
  state.stopSession.mockClear();
  state.setActiveDocument.mockClear();
  state.closeDocument.mockClear();
  state.activateDockPanel.mockClear();
  state.mobile = false;
  state.locks = null;
  receiveActiveAppSettingsUpdate({ debugMode: false });
});

it("offers Restart Tools in every tab while the running editor tools differ from the project's, and nowhere else", () => {
  const restart = vi.fn();
  function Tools({ changed }: { changed: boolean }) {
    const { offerRestart } = useEditorTools();
    useEffect(() => offerRestart(changed ? restart : null), [changed, offerRestart]);
    return <Chrome />;
  }
  const view = render(<EditorToolsProvider><Tools changed={false} /></EditorToolsProvider>);
  expect(screen.queryByRole("button", { name: /^Restart Tools/ })).toBeNull();
  view.rerender(<EditorToolsProvider><Tools changed /></EditorToolsProvider>);
  fireEvent.click(screen.getByRole("button", { name: /^Restart Tools/ }));
  expect(restart).toHaveBeenCalledTimes(1);
});

describe("chrome Source Control tab", () => {
  const scene = () => openDocument("first", createDocumentRef("data-tree", "assets/Weapons.datatree.hasset"));

  it("pins Source Control at the right end of the tabs, left of Open Documents, with no way to close it", () => {
    state.documents = [openDocument(CONTENT_BROWSER_ID, CONTENT_BROWSER_REF), scene(), openDocument(SOURCE_CONTROL_ID, SOURCE_CONTROL_REF)];
    render(<Chrome />);
    const bar = screen.getByTestId("document-tab-bar");
    const children = [...bar.children].map((child) => child.getAttribute("data-testid") ?? child.getAttribute("aria-label"));
    expect(children).toEqual(["document-tab-pinned", "document-tab-scroll", "document-tab-pinned-end", "document-switcher"]);
    const tab = within(screen.getByTestId("document-tab-pinned-end")).getByTestId("document-tab");
    expect(tab.getAttribute("data-document-kind")).toBe("source-control");
    expect(tab.textContent).toBe("Source Control");
    expect(tab.querySelector("svg.lucide-git-branch")).toBeTruthy();
    expect(within(tab).queryByTestId("document-tab-close")).toBeNull();
    expect(within(screen.getByTestId("document-tab-scroll")).queryByText("Source Control")).toBeNull();
    fireEvent.click(within(tab).getByRole("button"));
    expect(state.setActiveDocument).toHaveBeenCalledWith(SOURCE_CONTROL_ID);
  });

  it("never offers to close Source Control from Open Documents", () => {
    state.activeId = SOURCE_CONTROL_ID;
    state.documents = [openDocument(CONTENT_BROWSER_ID, CONTENT_BROWSER_REF), openDocument(SOURCE_CONTROL_ID, SOURCE_CONTROL_REF)];
    render(<Chrome onCloseAllDocuments={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Documents" }));
    expect(screen.getByRole("menuitemradio", { name: /Source Control/ })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: /Close Source Control/ })).toBeNull();
    expect(screen.getByRole("menuitem", { name: "Close All Tabs" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("says what to do about the Startup Scene on a Play button that has none to play, and to open a Scene where Play starts there", () => {
    state.playFromScene = false;
    const { unmount } = render(<Chrome />);
    expect(screen.getByTestId("play-preview").getAttribute("title")).toBe("Choose another Scene.");
    unmount();
    state.playFromScene = true;
    render(<Chrome />);
    expect(screen.getByTestId("play-preview").getAttribute("title")).toBe("Open a scene to play");
  });

  it("puts a Source Control button beside the Content Browser button in the phone layout", () => {
    state.phone = true;
    state.documents = [openDocument(CONTENT_BROWSER_ID, CONTENT_BROWSER_REF), openDocument(SOURCE_CONTROL_ID, SOURCE_CONTROL_REF)];
    render(<Chrome />);
    const button = screen.getByRole("button", { name: "Source Control" });
    expect(button.previousElementSibling?.getAttribute("aria-label")).toBe("Content Browser");
    fireEvent.click(button);
    expect(state.setActiveDocument).toHaveBeenCalledWith(SOURCE_CONTROL_ID);
  });

  it.each([false, true])("shows no Source Control tab or button while the mode is Off (phone=%s)", (phone) => {
    state.phone = phone;
    state.documents = [openDocument(CONTENT_BROWSER_ID, CONTENT_BROWSER_REF), scene()];
    render(<Chrome />);
    expect(screen.queryByTestId("document-tab-pinned-end")).toBeNull();
    expect(screen.queryByRole("button", { name: "Source Control" })).toBeNull();
    expect(screen.queryByText("Source Control")).toBeNull();
  });
});

describe("chrome Play and Debug control", () => {
  const TOGGLE_ROLES = ["switch", "tab", "radio", "checkbox"] as const;

  it("joins Play and Debug in one group of two plain buttons, neither a toggle", async () => {
    state.canPlay = true;
    render(<Chrome />);
    const group = screen.getByRole("group", { name: "Play and Debug" });
    expect(group).toBe(screen.getByTestId("play-debug-island"));
    const [play, debug, ...others] = within(group).getAllByRole("button");
    expect(others).toEqual([]);
    expect(play).toBe(screen.getByTestId("play-preview"));
    expect(debug).toBe(screen.getByTestId("debug-menu"));
    for (const role of TOGGLE_ROLES) expect(within(group).queryAllByRole(role), role).toEqual([]);
    for (const button of [play!, debug!]) {
      for (const attribute of ["aria-pressed", "aria-checked", "aria-selected"]) expect(button.hasAttribute(attribute), attribute).toBe(false);
    }

    fireEvent.click(debug!);
    await screen.findByTestId("play-mode-play");
    expect(state.requestPlay).not.toHaveBeenCalled();
    fireEvent.click(play!);
    expect(state.requestPlay).toHaveBeenCalledOnce();
  });

  it("holds Play alone on a phone, where Debug is in More Tools", () => {
    state.phone = true;
    render(<Chrome />);
    const group = screen.getByRole("group", { name: "Play" });
    expect(within(group).getAllByRole("button")).toEqual([screen.getByTestId("play-preview")]);
  });

  it("keeps Debug in the same group beside a running Simulation's controls", () => {
    state.sessionState = { generation: 1, mode: "simulate", lifecycle: "running", quarantined: false, error: null };
    render(<Chrome />);
    const group = within(screen.getByRole("group", { name: "Play and Debug" }));
    for (const id of ["simulation-pause", "simulation-session-stop", "simulation-input-mode", "debug-menu"]) {
      expect(group.getByTestId(id), id).toBeTruthy();
    }
  });
});

describe("chrome Play", () => {
  const openError = (assetGuid: string, nodeId: string) => ({
    diagnostic: { severity: "error" as const, code: "graph.missing_input", message: nodeId, assetGuid, graphId: `graph:${assetGuid}`, nodeId },
    scopeKey: `graph:${assetGuid}`,
  });

  it.each([false, true])("counts every open tab's errors on Play and names where they are, whichever tab shows (phone=%s)", (phone) => {
    state.phone = phone;
    state.canPlay = true;
    // The shown tab has none of its own.
    state.errorCount = 0;
    state.openErrors = [openError("Hero", "a"), openError("Hero", "b"), openError("Door", "c")];
    const { rerender } = render(<Chrome />);
    expect(screen.getByTestId("play-error-badge").textContent).toBe("3");
    const play = screen.getByRole("button", { name: "Play", description: "3 errors in FT_Hero (2), FT_Door (1)" });
    expect(play).toBe(screen.getByTestId("play-preview"));
    expect(screen.queryByTestId("compilation-error")).toBeNull();
    state.openErrors = Array.from({ length: 12 }, (_, index) => openError("Hero", String(index)));
    rerender(<Chrome />);
    expect(screen.getByTestId("play-error-badge").textContent).toBe("9+");
    expect(screen.getByTestId("play-preview").getAttribute("aria-describedby")).toBeTruthy();
    state.openErrors = [];
    rerender(<Chrome />);
    expect(screen.queryByTestId("play-error-badge")).toBeNull();
    expect(screen.getByTestId("play-preview").hasAttribute("aria-describedby")).toBe(false);
  });

  it("waits for a loading Scene viewport before Play", () => {
    state.canPlay = true;
    state.sceneViewportLoading = true;
    const { rerender } = render(<Chrome />);
    const play = screen.getByTestId("play-preview");
    expect(play.hasAttribute("disabled")).toBe(true);
    expect(play.getAttribute("title")).toBe("Wait for the scene to finish loading");
    state.sceneViewportLoading = false;
    rerender(<Chrome />);
    expect(screen.getByTestId("play-preview").hasAttribute("disabled")).toBe(false);
  });
});

describe("chrome Save All", () => {
  it("saves once a Scene viewport's loading dialog closes when its shortcut was pressed under it", async () => {
    state.documents = [{ ...openDocument("scene", createDocumentRef("scene", "assets/main.scene.hasset")), dirty: true }];
    state.sceneViewportLoading = true;
    const onSaveProject = vi.fn(async () => "saved" as const);
    const chrome = (loading: boolean) => (
      <KeybindProvider>
        <Chrome onSaveProject={onSaveProject} />
        {loading ? <div role="dialog" aria-modal="true" /> : null}
      </KeybindProvider>
    );
    const { rerender } = render(chrome(true));
    fireEvent.keyDown(document.body, { key: "s", code: "KeyS", ctrlKey: true });
    expect(onSaveProject).not.toHaveBeenCalled();
    state.sceneViewportLoading = false;
    rerender(chrome(false));
    await waitFor(() => expect(onSaveProject).toHaveBeenCalledOnce());
  });
});

describe("chrome Packaging", () => {
  it("opens Packaging from its shortcut and shows the shortcut in the Settings menu", async () => {
    render(
      <KeybindProvider>
        <Chrome />
      </KeybindProvider>,
    );
    fireEvent.click(screen.getByTestId("settings-menu"));
    expect(within(await screen.findByTestId("packaging")).getByText("B")).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("packaging")).toBeNull());
    expect(screen.queryByTestId("packaging-dialog")).toBeNull();

    fireEvent.keyDown(document.body, { key: "B", code: "KeyB", ctrlKey: true, shiftKey: true });

    expect(await screen.findByTestId("packaging-dialog")).toBeTruthy();
  });
});

describe("chrome Documentation", () => {
  it("opens the documentation home in a Documentation tab from the Settings menu", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(
      <KeybindProvider>
        <Chrome />
      </KeybindProvider>,
    );
    fireEvent.click(screen.getByTestId("settings-menu"));
    fireEvent.click(await screen.findByTestId("documentation"));
    expect(open).not.toHaveBeenCalled();
    expect(state.openTransientDocument).toHaveBeenCalledTimes(1);
    const ref = state.openTransientDocument.mock.calls[0]![0] as { kind: string; path: string; label: string };
    expect(ref).toMatchObject({ kind: "documentation", label: "Documentation" });
    expect(getDocumentationSession(ref.path)).toMatchObject({ history: ["/"], index: 0, returnTo: "first" });
    removeDocumentationSession(ref.path);
  });
});

describe("chrome Play Mode", () => {
  it("turns Play into a remembered Simulate when Simulate is chosen", async () => {
    state.canPlay = true;
    const { getAppSettingsSnapshot } = await import("../context/app-settings-context");
    render(<Chrome />);
    fireEvent.click(screen.getByTestId("debug-menu"));
    fireEvent.click(await screen.findByTestId("play-mode-simulate"));
    await waitFor(() => expect(screen.getByTestId("play-preview").textContent).toContain("Simulate"));
    expect(getAppSettingsSnapshot().settings.debuggerDefaults.simulate).toBe(true);
    fireEvent.click(screen.getByTestId("play-preview"));
    expect(state.requestSimulate).toHaveBeenCalledTimes(1);
    expect(state.requestPlay).not.toHaveBeenCalled();
    // Choosing a mode keeps the Debug menu open.
    fireEvent.click(screen.getByTestId("play-mode-play"));
    await waitFor(() => expect(screen.getByTestId("play-preview").textContent).toContain("Play"));
  });
});

// The benchmark clones into a scratch folder through a second storage instance, which only iOS and Android bind
// separately from the open project; a release build has no console, so the Debug menu is its way in.
describe("chrome Git Benchmark", () => {
  it.each([
    { debugMode: false, mobile: false, shown: false },
    { debugMode: false, mobile: true, shown: false },
    { debugMode: true, mobile: false, shown: false },
    { debugMode: true, mobile: true, shown: true },
  ])("offers Run Git Benchmark… with Debug Mode $debugMode on mobile $mobile: $shown", async ({ debugMode, mobile, shown }) => {
    state.mobile = mobile;
    receiveActiveAppSettingsUpdate({ debugMode });
    render(<Chrome />);
    fireEvent.click(screen.getByTestId("debug-menu"));
    await screen.findByTestId("play-mode-play");
    expect(screen.queryByRole("menuitem", { name: "Run Git Benchmark…" }) !== null).toBe(shown);
  });

  // On phones the Debug menu sits in the More Tools sheet, which must close so the dialog is not left behind it.
  it.each([false, true])("opens the Git Benchmark dialog from the Debug menu (phone=%s)", async (phone) => {
    state.phone = phone;
    state.mobile = true;
    receiveActiveAppSettingsUpdate({ debugMode: true });
    render(<Chrome />);
    expect(screen.queryByTestId("git-benchmark-dialog")).toBeNull();
    if (phone) fireEvent.click(screen.getByRole("button", { name: "More Tools" }));
    fireEvent.click(await screen.findByTestId("debug-menu"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Run Git Benchmark…" }));
    const dialog = await screen.findByTestId("git-benchmark-dialog");
    expect(within(dialog).getByText("Git Benchmark")).toBeTruthy();
    expect((within(dialog).getByTestId("git-benchmark-branch") as HTMLInputElement).value).toBe("main");
    await waitFor(() => expect(screen.queryByTestId("editor-tools-sheet")).toBeNull());
  });
});

describe("chrome documentation", () => {
  it("closes the phone's More Tools sheet, so it does not cover the page Documentation opens", async () => {
    state.phone = true;
    render(<Chrome />);
    fireEvent.click(screen.getByRole("button", { name: "More Tools" }));
    fireEvent.click(await screen.findByTestId("settings-menu"));
    fireEvent.click(await screen.findByTestId("documentation"));
    await waitFor(() => expect(screen.queryByTestId("editor-tools-sheet")).toBeNull());
  });
});

describe("chrome extension entries", () => {
  afterEach(() => { state.extensions = null; });

  it.each([["Settings", "settings-menu"], ["Debug", "debug-menu"]])("closes the phone's More Tools sheet as an extension's entry in %s runs, so it does not cover what the extension shows", async (name, menu) => {
    const command = { extensionId: "tool", id: "greet", title: "Greet", fields: [] }, run = vi.fn();
    state.phone = true;
    state.extensions = { entries: [{ extensionGuid: "tool", invalid: false, settings: { iconKey: null, contributes: { menus: [{ menu: name.toLowerCase(), command: "greet" }] } } }], commands: [command] };
    render(<ExtensionCommandContext.Provider value={run}><Chrome /></ExtensionCommandContext.Provider>);
    fireEvent.click(screen.getByRole("button", { name: "More Tools" }));
    fireEvent.click(await screen.findByTestId(menu));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Greet" }));
    expect(run).toHaveBeenCalledExactlyOnceWith(command, {});
    await waitFor(() => expect(screen.queryByTestId("editor-tools-sheet")).toBeNull());
  });
});

describe("chrome Simulation", () => {
  it("turns Simulate into a Stop that ends the running Simulation", () => {
    state.sessionState = { generation: 1, mode: "simulate", lifecycle: "running", quarantined: false, error: null };
    render(<Chrome />);
    expect(screen.queryByTestId("play-preview")).toBeNull();
    fireEvent.click(screen.getByTestId("simulation-session-stop"));
    expect(state.stopSession).toHaveBeenCalledOnce();
  });
});

describe("chrome graph debugger", () => {
  let store: GraphDebugStore | null = null;
  function StoreProbe() {
    store = useGraphDebugStore();
    return null;
  }
  function DebugChrome() {
    return (
      <GraphDebugProvider>
        <StoreProbe />
        <Chrome />
      </GraphDebugProvider>
    );
  }
  const simulate = () => {
    state.sessionState = { generation: 1, mode: "simulate", lifecycle: "running", quarantined: false, error: null };
  };
  const classGraph = (id: string, name: string) => openDocument(id, createDocumentRef("graph", `assets/${name}.class.hasset`));
  const instance = (id: string, label: string) => ({ id, kind: "actor" as const, label });

  afterEach(() => { store = null; });

  it("aims the debugger at the focused Class while a Simulation runs and lists its instances", async () => {
    await createRegistry();
    simulate();
    state.activeId = "door";
    state.documents = [openDocument(CONTENT_BROWSER_ID, CONTENT_BROWSER_REF), classGraph("door", "Door")];
    render(<DebugChrome />);
    const target = { kind: "class", classId: "Door" } as const;
    expect(store!.getSnapshot().target).toEqual(target);

    // Nothing is listed yet, so the select reads None and cannot be opened.
    const select = screen.getByRole("combobox", { name: "Debug Instance" });
    expect(select.textContent).toContain("None");
    expect(select.hasAttribute("disabled")).toBe(true);

    act(() => store!.receiveRoster({ target, reset: true, added: [instance("d1", "Front"), instance("d2", "Back")], removed: [] }));
    expect(screen.getByRole("combobox", { name: "Debug Instance" }).textContent).toContain("Front");
    const requests: unknown[] = [];
    store!.subscribeRequest((request) => requests.push(request));

    fireEvent.click(screen.getByRole("combobox", { name: "Debug Instance" }));
    const back = screen.getByRole("option", { name: "Back" });
    fireEvent.pointerDown(back);
    fireEvent.click(back);
    expect(requests.at(-1)).toEqual({ target, instanceId: "d2" });
    expect(screen.getByRole("combobox", { name: "Debug Instance" }).textContent).toContain("Back");

    // The pick falls back when its instance despawns.
    act(() => store!.receiveRoster({ target, reset: false, added: [], removed: ["d2"] }));
    expect(screen.getByRole("combobox", { name: "Debug Instance" }).textContent).toContain("Front");
  });

  it("follows the focused document: another Class retargets, a Scene or a stopped Simulation ends it", async () => {
    await createRegistry();
    simulate();
    state.activeId = "door";
    state.documents = [openDocument(CONTENT_BROWSER_ID, CONTENT_BROWSER_REF), classGraph("door", "Door"), classGraph("lamp", "Lamp")];
    const { rerender } = render(<DebugChrome />);
    expect(store!.getSnapshot().target).toEqual({ kind: "class", classId: "Door" });

    state.activeId = "lamp";
    rerender(<DebugChrome />);
    expect(store!.getSnapshot().target).toEqual({ kind: "class", classId: "Lamp" });

    state.activeId = CONTENT_BROWSER_ID;
    rerender(<DebugChrome />);
    expect(store!.getSnapshot().target).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Debug Instance" })).toBeNull();

    state.activeId = "door";
    state.sessionState = { generation: 1, mode: null, lifecycle: "idle", quarantined: false, error: null };
    rerender(<DebugChrome />);
    expect(store!.getSnapshot().target).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Debug Instance" })).toBeNull();
  });

  it.each([
    ["behaviour-tree", { kind: "behaviourTree", assetGuid: "asset-guid" }],
    ["anim-graph-3d", { kind: "animationGraph", assetGuid: "asset-guid" }],
  ] as const)("aims the debugger at the focused %s asset's components, by the asset's guid", async (kind, target) => {
    await createRegistry();
    simulate();
    state.activeId = "asset";
    state.documents = [openDocument(CONTENT_BROWSER_ID, CONTENT_BROWSER_REF), openDocument("asset", createDocumentRef(kind, "assets/Guard.hasset"))];
    vi.spyOn(state.registry!, "getByPath").mockReturnValue({
      header: { guid: "asset-guid", type: kind === "anim-graph-3d" ? "AnimationGraph3D" : "BehaviourTree" },
    } as unknown as ReturnType<AssetRegistry["getByPath"]>);
    render(<DebugChrome />);
    expect(store!.getSnapshot().target).toEqual(target);
    act(() => store!.receiveRoster({ target, reset: true, added: [{ id: "c1", kind: "component", label: "Guard" }], removed: [] }));
    expect(screen.getByRole("combobox", { name: "Debug Instance" }).textContent).toContain("Guard");
  });

  it("offers no select for a Class that never has instances", async () => {
    const registry = await createRegistry();
    void registry;
    simulate();
    state.activeId = "helpers";
    state.documents = [openDocument(CONTENT_BROWSER_ID, CONTENT_BROWSER_REF), classGraph("helpers", "Helpers")];
    vi.spyOn(state.registry!, "list").mockReturnValue([
      { path: "assets/Helpers.class.hasset", header: { type: "Class", name: "Helpers", parentClass: "FunctionLibrary" } },
    ] as unknown as ReturnType<AssetRegistry["list"]>);
    render(<DebugChrome />);
    expect(store!.getSnapshot().target).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Debug Instance" })).toBeNull();
  });
});

describe("chrome Compile", () => {
  const issue = (assetGuid: string, message: string): Diagnostic => ({
    severity: "error",
    code: "pin.missing_input",
    message,
    assetGuid,
    graphId: assetGuid,
    nodeId: "n1",
  });

  const compileButton = () => screen.queryByTestId<HTMLButtonElement>("compile-graph");
  const open = (kind: Parameters<typeof createDocumentRef>[0], content: unknown = { nodes: [], edges: [] }) => {
    const document = { ...openDocument("focused", createDocumentRef(kind, "assets/Focused.hasset")), content: content as OpenDocument["content"] };
    state.activeId = "focused";
    state.documents = [document, openDocument("villain", createDocumentRef("graph", "assets/Villain.class.hasset"))];
    return document;
  };

  it("shows the focused Class's problems, with what only its compile finds, and no other Class's", async () => {
    const { content } = open("graph");
    const generated: Diagnostic = { ...issue("assets/Focused.hasset", "could not be compiled"), code: "compile.codegen_failed", source: "play" };
    // Compile covers the project, so it returns every class's validation.
    state.compileDiagnostics = [issue("assets/Villain.class.hasset", "villain problem"), generated];
    const check = { documentId: "focused", path: "assets/Focused.hasset", content, rows: [issue("assets/Focused.hasset", "focused problem")] };
    state.checkOpenGraphs.mockResolvedValue([check]);
    state.revealDiagnostics.mockImplementation(() => { state.listed = [...check.rows, generated]; state.compileCheck = { content: check.content, unseen: false }; });
    state.scriptsStale = false;
    render(<Chrome />);

    fireEvent.click(compileButton()!);

    await waitFor(() => expect(state.revealDiagnostics).toHaveBeenCalledExactlyOnceWith([check], { asked: true }));
    expect(state.checkOpenGraphs).toHaveBeenCalledExactlyOnceWith(["focused"]);
    expect(state.setDiagnostics.mock.calls.map(([rows]) => rows)).toEqual([[generated]]);
    // Rows of another asset, from Play, make way; a Scene's content rows and the Project Files stay.
    const { replaces } = state.setDiagnostics.mock.calls[0]![1] as { replaces: (row: Diagnostic) => boolean };
    const other = issue("assets/Villain.class.hasset", "from Play");
    expect([other, { ...other, source: "content" as const }, { ...other, graphId: "project-files" }].map(replaces)).toEqual([true, false, false]);
    await waitFor(() => expect(compileButton()!.getAttribute("data-action-state")).toBe("error"));
    // The window opens itself for what is new; Compile brings nothing forward.
    expect(state.activateDockPanel).not.toHaveBeenCalled();
  });

  it("shows its failure only while its errors are listed and no edit waits for a compile", async () => {
    const content = { nodes: [], edges: [] };
    const own = issue("assets/Focused.hasset", "focused problem");
    const failed = async () => {
      open("material", content);
      state.compileCheck = null;
      state.checkOpenGraphs.mockResolvedValue([{ documentId: "focused", path: "assets/Focused.hasset", content, rows: [own] }]);
      state.revealDiagnostics.mockImplementation(() => { state.listed = [own]; state.compileCheck = { content, unseen: false }; });
      const view = render(<Chrome />);
      fireEvent.click(compileButton()!);
      await waitFor(() => expect(compileButton()!.getAttribute("data-action-state")).toBe("error"));
      return () => {
        view.rerender(<Chrome />);
        return [compileButton()!.getAttribute("data-action-state"), compileButton()!.disabled];
      };
    };
    // Fixed: another asset's error, from Play, does not keep it. A problem that is back does not bring the failure back.
    let shown = await failed();
    state.listed = [issue("assets/Villain.class.hasset", "from Play")];
    expect(shown()).toEqual(["idle", true]);
    state.listed = [own];
    expect(shown()).toEqual(["idle", true]);
    cleanup();
    // Edited while the error stays.
    shown = await failed();
    state.compileCheck = { content, unseen: true };
    expect(shown()).toEqual(["idle", false]);
    cleanup();
    // A Compile that could not run lists nothing, so its failure stays.
    open("material", content);
    state.compileCheck = null;
    state.listed = [];
    state.checkOpenGraphs.mockRejectedValue(new Error("unreadable"));
    render(<Chrome />);
    fireEvent.click(compileButton()!);
    await waitFor(() => expect(compileButton()!.getAttribute("data-action-state")).toBe("error"));
  });

  it.each(["material", "material-function", "particle-graph", "extension-graph", "behaviour-tree"] as const)(
    "checks a focused %s without compiling scripts, after its preview has built", async (kind) => {
      open(kind);
      const order: string[] = [];
      state.buildPreview.mockImplementation(async () => { order.push("build"); return 0; });
      state.checkOpenGraphs.mockImplementation(async () => { order.push("check"); return []; });
      state.compileDiagnostics = [{ ...issue("assets/Focused.hasset", "a script's"), source: "play" }];
      render(<Chrome />);
      fireEvent.click(compileButton()!);
      await waitFor(() => expect(state.revealDiagnostics).toHaveBeenCalledOnce());
      expect(order).toEqual(["build", "check"]);
      expect(state.setDiagnostics.mock.calls[0]![0]).toEqual([]);
    });

  it("is offered in every graph editor, a Scene's only in Script mode, and in no other document", () => {
    const offered = (kind: Parameters<typeof createDocumentRef>[0]) => {
      open(kind);
      render(<Chrome />);
      const shown = compileButton() !== null;
      cleanup();
      return shown;
    };
    for (const kind of ["graph", "anim-graph-3d", "anim-graph-2d", "behaviour-tree", "material", "material-function", "particle-graph", "extension-graph"] as const) {
      expect([kind, offered(kind)]).toEqual([kind, true]);
    }
    for (const kind of ["scene", "scene-layer", "material-instance", "code", "texture"] as const) expect([kind, offered(kind)]).toEqual([kind, false]);
    state.sceneMode = "script";
    for (const kind of ["scene", "scene-layer"] as const) expect([kind, offered(kind)]).toEqual([kind, true]);
  });

  it("is enabled until a compile has seen the document's edits, and by a problem found since", () => {
    const enabled = () => {
      render(<Chrome />);
      const on = !compileButton()!.disabled;
      cleanup();
      return on;
    };
    const graph = (x: number, value: number) => ({ nodes: [{ id: "a", type: "const.float", position: { x, y: 0 }, properties: { value } }], edges: [] });
    open("material", graph(0, 1));
    expect(enabled()).toBe(true);
    state.compileCheck = { content: graph(0, 1), unseen: false };
    expect(enabled()).toBe(false);
    // Moving a node changes nothing to compile; another document's stale scripts are no reason either.
    state.scriptsStale = true;
    open("material", graph(400, 1));
    expect(enabled()).toBe(false);
    open("graph", graph(400, 1));
    expect(enabled()).toBe(true);
    state.scriptsStale = false;
    open("material", graph(0, 2));
    expect(enabled()).toBe(true);
    open("material", graph(0, 1));
    state.compileCheck = { content: graph(0, 1), unseen: true };
    expect(enabled()).toBe(true);
  });

  it("marks an asset graph only for its own errors, not for those Play listed there for other assets", () => {
    open("material");
    state.errorCount = 1;
    state.listed = [issue("assets/Villain.class.hasset", "from Play")];
    render(<Chrome />);
    expect(screen.queryByTestId("compilation-error")).toBeNull();
    cleanup();
    state.listed = [issue("assets/Focused.hasset", "own")];
    render(<Chrome />);
    fireEvent.click(screen.getByTestId("compilation-error"));
    expect(state.activateDockPanel).toHaveBeenCalledExactlyOnceWith("material-compiler-results");
  });
});

describe("chrome document icons", () => {
  it("allows Close All when Content Browser is the only visible tab and a background sheet is dirty", () => {
    state.activeId = CONTENT_BROWSER_ID;
    state.documents = [
      openDocument(CONTENT_BROWSER_ID, CONTENT_BROWSER_REF),
      { ...openDocument("object", createDocumentRef("data-tree", "assets/Sword.datatree.hasset")), background: true, dirty: true },
    ];
    const closeAll = vi.fn();
    render(<Chrome onCloseAllDocuments={closeAll} />);
    expect(screen.getAllByTestId("document-tab")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Open Documents" }));
    expect(screen.queryByRole("menuitemradio", { name: /Sword/ })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Close All Tabs" }));
    expect(closeAll).toHaveBeenCalledOnce();
  });

  it.each([false, true])("keeps background sheet edits out of navigation until revealed, while Save includes them (phone=%s)", (phone) => {
    state.phone = phone;
    const object = {
      ...openDocument("object", createDocumentRef("data-tree", "assets/Sword.datatree.hasset")),
      background: true,
      dirty: true,
    };
    state.documents = [
      openDocument(CONTENT_BROWSER_ID, CONTENT_BROWSER_REF),
      openDocument("first", createDocumentRef("data-tree", "assets/Weapons.datatree.hasset")),
      object,
    ];
    const view = render(<Chrome />);
    expect((screen.getByTestId("save-all-project") as HTMLButtonElement).disabled).toBe(false);
    if (!phone) expect(screen.getAllByTestId("document-tab")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Open Documents" }));
    expect(screen.queryByRole("menuitemradio", { name: /Sword/ })).toBeNull();
    expect(screen.getByRole("menuitemradio", { name: /Weapons/ })).toBeTruthy();

    // Explicit Open Object promotes the same canonical record; it keeps dirty state.
    object.background = false;
    view.rerender(<Chrome />);
    expect(screen.getByRole("menuitemradio", { name: /Sword/ })).toBeTruthy();
    expect(within(screen.getByRole("menuitemradio", { name: /Sword/ })).getByLabelText("Unsaved Changes")).toBeTruthy();
    if (!phone) expect(screen.getAllByTestId("document-tab")).toHaveLength(3);
  });

  it.each([false, true])(
    "shares class lookups and refreshes inherited icons on registry updates (phone=%s)",
    async (phone) => {
      state.phone = phone;
      const registry = await createRegistry();
      for (const [id, name, parentClass] of [
        ["base", "Shared Base", "Actor"],
        ["first", "First", "base"],
        ["second", "Second", "base"],
      ]) {
        await registry.createAsset("project", `${id}.class.hasset`, {
          guid: id!,
          name: name!,
          type: "Class",
          parentClass,
          version: 1,
          dependencies: [],
          payload: {},
          chunks: [],
        });
      }
      state.documents = [
        openDocument(CONTENT_BROWSER_ID, CONTENT_BROWSER_REF),
        openDocument(
          "scene",
          createDocumentRef("scene", "assets/main.scene.hasset"),
        ),
        openDocument(
          "first",
          createDocumentRef("graph", "assets/first.class.hasset"),
        ),
        openDocument(
          "second",
          createDocumentRef("graph", "assets/second.class.hasset"),
        ),
      ];
      const list = vi.spyOn(registry, "list");
      const view = render(<Chrome />);
      if (!phone) {
        expect(tabIcon("first")).toBe("Actor");
        expect(tabIcon("second")).toBe("Actor");
        expect(screen.getAllByTestId("document-tab")).toHaveLength(4);
      }
      fireEvent.click(screen.getByRole("button", { name: "Open Documents" }));
      expect(
        typeIcon(screen.getByRole("menuitemradio", { name: /^first/ })),
      ).toBe("Actor");
      expect(
        typeIcon(screen.getByRole("menuitemradio", { name: /^second/ })),
      ).toBe("Actor");
      expect(list.mock.calls.length).toBeLessThanOrEqual(1);

      // Resaved with another parent: the registry reindexes a new header.
      await registry.deleteAsset("base");
      await registry.createAsset("project", "base.class.hasset", {
        guid: "base",
        name: "Shared Base",
        type: "Class",
        parentClass: "ActorComponent",
        version: 1,
        dependencies: [],
        payload: {},
        chunks: [],
      });
      state.documents[2]!.dirty = true;
      state.errorCount = 2;
      list.mockClear();
      view.rerender(<Chrome />);
      expect(
        typeIcon(screen.getByRole("menuitemradio", { name: /^first/ })),
      ).toBe("ActorComponent");
      expect(
        typeIcon(screen.getByRole("menuitemradio", { name: /^second/ })),
      ).toBe("ActorComponent");
      expect(within(screen.getByRole("menuitemradio", { name: /^first/ })).getByLabelText("Unsaved Changes")).toBeTruthy();
      if (!phone) {
        expect(tabIcon("first")).toBe("ActorComponent");
        expect(tabIcon("second")).toBe("ActorComponent");
      }
      expect(list.mock.calls.length).toBeLessThanOrEqual(1);
    },
  );

  it("uses indexed asset types and missing-asset fallbacks without enumerating non-Class assets", async () => {
    const registry = await createRegistry();
    await registry.createAsset("project", "sheet.texture.hasset", {
      guid: "sheet",
      name: "Sheet",
      type: "Sprite",
      version: 1,
      dependencies: [],
      payload: {},
      chunks: [],
    });
    state.documents = [
      openDocument(
        "sheet",
        createDocumentRef("texture", "assets/sheet.texture.hasset"),
      ),
      openDocument(
        "missing",
        createDocumentRef("texture", "assets/missing.texture.hasset"),
      ),
    ];
    const list = vi.spyOn(registry, "list");
    const view = render(<Chrome />);
    expect(tabIcon("sheet.texture")).toBe("Sprite");
    expect(tabIcon("missing.texture")).toBe("Texture");
    expect(list).not.toHaveBeenCalled();

    state.registry = null;
    view.rerender(<Chrome />);
    expect(tabIcon("sheet.texture")).toBe("Texture");
    expect(list).not.toHaveBeenCalled();
  });
});

describe("document tab titles", () => {
  function tab(name: string) {
    return within(screen.getByTestId("document-tab-bar")).getByText(name).closest<HTMLElement>('[data-testid="document-tab"]')!;
  }

  it("presses the label and close button of a tab with Enter and Space, which move the tab only on the tab itself", async () => {
    state.documents = [
      openDocument("hero", createDocumentRef("graph", "assets/Hero.class.hasset", { name: "Hero" })),
      openDocument("rock", createDocumentRef("material", "assets/Rock.material.hasset", { name: "Rock" })),
    ];
    render(<Chrome />);
    const rock = tab("Rock");
    // The browser turns an unprevented key press into the button's click.
    for (const testId of ["document-tab-select", "document-tab-close"]) {
      for (const code of ["Enter", "Space"]) {
        expect(fireEvent.keyDown(within(rock).getByTestId(testId), { code }), `${code} on ${testId}`).toBe(true);
        expect(rock.className).not.toContain("chrome-tab-dragging");
      }
    }
    // jsdom has no scrollIntoView, which the drag calls on the tab.
    rock.scrollIntoView = () => {};
    fireEvent.keyDown(rock, { code: "Enter" });
    await waitFor(() => expect(tab("Rock").className).toContain("chrome-tab-dragging"));
  });

  it("names each tab by its asset exactly as named, the unsaved star right after it, then its lock, then the close button", () => {
    state.locks = {
      "assets/main.scene.hasset": { ours: true, ownerName: "Me" },
      "assets/Hero.class.hasset": { ours: false, ownerName: "Bob" },
    };
    state.documents = [
      openDocument(CONTENT_BROWSER_ID, CONTENT_BROWSER_REF),
      { ...openDocument("scene", createDocumentRef("scene", "assets/main.scene.hasset")), dirty: true },
      openDocument("first", createDocumentRef("graph", "assets/Hero.class.hasset", { name: "Hero" })),
      openDocument("rock", createDocumentRef("material", "assets/rock_wall.material.hasset")),
      openDocument("text", { kind: "text-editor", path: "graph:assets/Hero.class.hasset#node:n1:formula", label: "Formula: Hero" }),
    ];
    render(<Chrome />);

    // Pinned Scene: lowercase file name, `main*`, own lock, close button last.
    const scene = tab("main");
    const name = scene.querySelector('[data-testid="document-title-name"]')!;
    expect(name.className).toContain("truncate");
    expect(name.parentElement?.textContent).toBe("main*");
    const star = name.nextElementSibling!;
    expect(star.getAttribute("aria-label")).toBe("Unsaved Changes");
    const lock = scene.querySelector('[data-testid="document-title-lock"]')!;
    expect(lock.getAttribute("aria-label")).toBe("Locked by You");
    expect(name.contains(star) || name.contains(lock)).toBe(false);
    const order = [...scene.querySelectorAll('[data-testid="document-title-name"], [data-testid="document-title-unsaved"], [data-testid="document-title-lock"], [data-testid="document-tab-close"]')]
      .map((element) => element.getAttribute("data-testid"));
    expect(order).toEqual(["document-title-name", "document-title-unsaved", "document-title-lock", "document-tab-close"]);
    expect(scene.className).toContain("chrome-tab-document");
    expect(scene.querySelector(".chrome-tab-label")?.getAttribute("title")).toBe("main (Scene)\nLocked by You");

    // Someone else's lock, no unsaved star.
    const hero = tab("Hero");
    expect(hero.querySelector('[data-testid="document-title-unsaved"]')).toBeNull();
    expect(hero.querySelector('[data-testid="document-title-lock"]')?.getAttribute("aria-label")).toBe("Locked by Bob");
    expect(hero.querySelector('[data-testid="document-title-lock"]')?.getAttribute("data-lock-state")).toBe("theirs");
    expect(hero.querySelector(".chrome-tab-label")?.getAttribute("title")).toBe("Hero (Class)\nLocked by Bob");
    expect(within(hero).getByRole("button", { name: "Close Hero" })).toBeTruthy();

    // Unlocked asset, transient and chrome documents: no lock; chrome tabs keep their natural width.
    const rock = tab("rock_wall");
    expect(rock.querySelector('[data-testid="document-title-lock"]')).toBeNull();
    expect(rock.querySelector(".chrome-tab-label")?.getAttribute("title")).toBe("rock_wall (Material)");
    expect(tab("Formula: Hero").querySelector('[data-testid="document-title-lock"]')).toBeNull();
    const browser = tab("Content Browser");
    expect(browser.querySelector('[data-testid="document-title-lock"]')).toBeNull();
    expect(browser.className).not.toContain("chrome-tab-document");
  });

  it("follows a lock taken or released without reopening the tab", () => {
    state.documents = [openDocument("first", createDocumentRef("graph", "assets/Hero.class.hasset", { name: "Hero" }))];
    state.locks = {};
    const view = render(<Chrome />);
    expect(tab("Hero").querySelector('[data-testid="document-title-lock"]')).toBeNull();
    state.locks = { "assets/Hero.class.hasset": { ours: true, ownerName: "Me" } };
    view.rerender(<Chrome />);
    expect(tab("Hero").querySelector('[data-testid="document-title-lock"]')?.getAttribute("aria-label")).toBe("Locked by You");
    state.locks = {};
    view.rerender(<Chrome />);
    expect(tab("Hero").querySelector('[data-testid="document-title-lock"]')).toBeNull();
  });
});
