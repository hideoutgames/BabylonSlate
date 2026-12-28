import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SOURCE_CONTROL_PROJECT_SETTINGS } from "@haptic/core";
import { SyncError } from "@haptic/source-control";
import { MemoryStorageAdapter } from "@haptic/vfs";
import type { Diagnostic } from "@haptic/scripting";
import type { OpenDocument } from "../services/document-service";
import { SourceControlSyncService } from "../services/source-control-sync";
import { INTEGRATED_REPOSITORY, integratedSync } from "../testing/integrated-sync";
import { EditorStatusBar } from "./editor-status-bar";
import { SourceControlActionsProvider, useSourceControlActions } from "./source-control-actions";

const state = vi.hoisted(() => ({
  recoveryAvailable: false,
  journalPaused: false,
  projectDirty: false,
  autoSaveStatus: null as { state: "saved" | "error"; message?: string } | null,
  sync: null as SourceControlSyncService | null,
  setActiveDocument: vi.fn(),
  activeDocumentId: null as string | null,
  openDocuments: [] as OpenDocument[],
  openErrors: [] as { diagnostic: Diagnostic; scopeKey: string }[],
  openSessionSource: vi.fn(),
  activateDockPanel: vi.fn(),
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: state.openDocuments,
  dirtyDocuments: [],
  activeDocumentId: state.activeDocumentId,
  projectDirty: state.projectDirty,
  autoSaveStatus: state.autoSaveStatus,
  recoveryAvailable: state.recoveryAvailable,
  journalPaused: state.journalPaused,
  setActiveDocument: state.setActiveDocument,
  activateDockPanel: state.activateDockPanel,
  ...(state.sync ? { sourceControlSync: state.sync } : {}),
})));
vi.mock("../context/validation-context", () => ({ useValidation: () => ({ openErrors: state.openErrors }) }));
vi.mock("../context/play-context", () => ({
  usePlay: () => ({
    openSessionSource: state.openSessionSource,
    reportLocationSources: { findAsset: (ref: string) => (ref === "hero" ? { guid: "hero", path: "assets/Hero.class.hasset", name: "FT_Hero", type: "Class" } : undefined) },
  }),
}));
vi.mock("../shell/use-platform-layout", () => ({ usePhoneLayout: () => false }));
vi.mock("../lib/build-identity", () => ({ getBuildLabel: () => "test" }));

afterEach(() => {
  cleanup();
  state.recoveryAvailable = false;
  state.journalPaused = false;
  state.projectDirty = false;
  state.autoSaveStatus = null;
  state.sync = null;
  state.setActiveDocument.mockClear();
  state.activeDocumentId = null;
  state.openDocuments = [];
  state.openErrors = [];
  state.openSessionSource.mockReset();
  state.activateDockPanel.mockClear();
});

function renderIntegrated() {
  return render(
    <SourceControlActionsProvider>
      <EditorStatusBar />
    </SourceControlActionsProvider>,
  );
}

describe("EditorStatusBar", () => {
  const openErrors = () => screen.getByRole("button", { name: /Error/ });
  const missingInput: Diagnostic = { severity: "error", code: "graph.missing_input", message: "Missing input", assetGuid: "hero", graphId: "graph:hero", nodeId: "n1" };

  it("counts every open tab's errors, says where they are, and opens the first one when pressed", async () => {
    state.openErrors = [
      { diagnostic: missingInput, scopeKey: "scene" },
      { diagnostic: { ...missingInput, nodeId: "n2" }, scopeKey: "scene" },
    ];
    state.openSessionSource.mockResolvedValue({ opened: true });
    render(<EditorStatusBar />);
    expect(openErrors().textContent).toBe("2 Errors");
    expect(openErrors().title).toBe("2 errors in FT_Hero");
    await act(async () => { fireEvent.click(openErrors()); });
    expect(state.openSessionSource).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ assetGuid: "hero", nodeId: "n1", message: "Missing input" }));
    expect(state.setActiveDocument).not.toHaveBeenCalled();
  });

  it.each([
    ["an Animation Graph's node by its document id", { assetGuid: "anim-graph-3d:assets/Move.animgraph.hasset", graphId: "anim-graph-3d:assets/Move.animgraph.hasset:anim" }, { assetGuid: "assets/Move.animgraph.hasset", nodeId: "n1" }],
    ["an asset its row names only by its graph", { assetGuid: "", graphId: "graph:assets/Hero.class.hasset" }, { assetGuid: "assets/Hero.class.hasset" }],
  ])("opens %s", async (_name, row, opened) => {
    state.openErrors = [{ diagnostic: { ...missingInput, ...row }, scopeKey: "scene" }];
    state.openSessionSource.mockResolvedValue({ opened: true });
    render(<EditorStatusBar />);
    await act(async () => { fireEvent.click(openErrors()); });
    expect(state.openSessionSource).toHaveBeenCalledWith(expect.objectContaining(opened));
    expect(state.activateDockPanel).not.toHaveBeenCalled();
  });

  it("shows the results beside a document whose error names no place in it", async () => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((run) => { run(0); return 1; });
    state.openDocuments = [{ id: "material:assets/Rock.material.hasset", ref: { kind: "material", path: "assets/Rock.material.hasset", label: "Rock" } } as OpenDocument];
    state.activeDocumentId = "material:assets/Rock.material.hasset";
    state.openErrors = [{ diagnostic: { ...missingInput, assetGuid: "assets/Rock.material.hasset", graphId: "material:assets/Rock.material.hasset", nodeId: undefined }, scopeKey: "material:assets/Rock.material.hasset" }];
    state.openSessionSource.mockResolvedValue({ opened: true });
    render(<EditorStatusBar />);
    await act(async () => { fireEvent.click(openErrors()); });
    expect(state.activateDockPanel).toHaveBeenCalledWith("material-compiler-results");
    vi.restoreAllMocks();
  });

  it("shows the results Play reported into for an error only Play finds that names no place", async () => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((run) => { run(0); return 1; });
    state.openErrors = [{ diagnostic: { ...missingInput, nodeId: undefined, source: "play" }, scopeKey: "scene:assets/Main.scene.hasset" }];
    render(<EditorStatusBar />);
    await act(async () => { fireEvent.click(openErrors()); });
    // The Class's own checks do not list it.
    expect(state.openSessionSource).not.toHaveBeenCalled();
    expect(state.setActiveDocument).toHaveBeenCalledWith("scene:assets/Main.scene.hasset");
    expect(state.activateDockPanel).toHaveBeenCalledWith("compiler-results");
    vi.restoreAllMocks();
  });

  it("names Project Settings for an error in them, and shows the list that holds it", async () => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((run) => { run(0); return 1; });
    state.openErrors = [{ diagnostic: { ...missingInput, assetGuid: "", graphId: "Project Settings", nodeId: undefined }, scopeKey: "scene:assets/Main.scene.hasset" }];
    render(<EditorStatusBar />);
    expect(openErrors().title).toBe("1 error in Project Settings");
    await act(async () => { fireEvent.click(openErrors()); });
    // It names no asset, so there is nothing to look for.
    expect(state.openSessionSource).not.toHaveBeenCalled();
    expect(state.activateDockPanel).toHaveBeenCalledWith("compiler-results");
    vi.restoreAllMocks();
  });

  it("shows the Compiler Results that list an error with nothing to open", async () => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((run) => { run(0); return 1; });
    state.openErrors = [{ diagnostic: { ...missingInput, assetGuid: "gone" }, scopeKey: "scene:assets/Main.scene.hasset" }];
    state.openSessionSource.mockResolvedValue({ opened: false, message: "The asset this entry names is no longer in the project." });
    render(<EditorStatusBar />);
    expect(openErrors().textContent).toBe("1 Error");
    await act(async () => { fireEvent.click(openErrors()); });
    expect(state.setActiveDocument).toHaveBeenCalledWith("scene:assets/Main.scene.hasset");
    expect(state.activateDockPanel).toHaveBeenCalledWith("compiler-results");
    vi.restoreAllMocks();
  });

  it("reads saved when nothing is waiting, without naming the open document", () => {
    render(<EditorStatusBar />);
    expect(screen.getByRole("status").textContent).toBe("All Changes Saved");
    expect(screen.getByTestId("editor-status-bar").querySelector(".editor-status-summary")!.textContent).toBe("All Changes Saved");
    expect(screen.queryByTestId("status-source-control")).toBeNull();
  });

  it("reads All Changes Saved after an auto-save, as after a manual save", () => {
    state.autoSaveStatus = { state: "saved" };
    render(<EditorStatusBar />);
    expect(screen.getByRole("status").textContent).toBe("All Changes Saved");
  });

  it.each([null, { state: "saved" as const }])("never reads saved while edits wait for Recover or Discard (auto-save %j)", (autoSaveStatus) => {
    state.recoveryAvailable = true;
    state.autoSaveStatus = autoSaveStatus;
    render(<EditorStatusBar />);
    expect(screen.getByRole("status").textContent).toBe("Unrecovered Edits");
  });

  it("keeps naming unsaved project changes when edits also wait for recovery", () => {
    state.recoveryAvailable = true;
    state.projectDirty = true;
    render(<EditorStatusBar />);
    expect(screen.getByRole("status").textContent).toBe("Unsaved Project Changes");
  });

  it("says crash recovery paused, over unsaved work, until a save restarts it", () => {
    state.journalPaused = true;
    state.projectDirty = true;
    render(<EditorStatusBar />);
    expect(screen.getByRole("status").textContent).toBe("Crash Recovery Paused — Use Save All");
    expect(screen.getByRole("status").getAttribute("title")).toMatch(/storage is full/i);
  });

  describe("in Integrated mode", () => {
    it("leads with the branch, the change count, Pull and Push, and shrinks the save state to Saved", async () => {
      const { service, storage, remote } = await integratedSync();
      state.sync = service;
      await storage.writeText("assets/Forest.scene.hasset", "F2");
      remote.commit({ "assets/Rock.texture.hasset": "R2" }, "Teammate");
      await service.refresh();
      renderIntegrated();
      const bar = screen.getByTestId("status-source-control");
      expect(within(bar).getByTestId("status-source-control-menu").getAttribute("aria-label")).toBe("Source Control Menu: Branch main");
      expect(within(bar).getByTestId("status-source-control-changes").textContent).toBe("1 Change");
      expect(within(bar).getByTestId("status-source-control-pull-button").textContent).toBe("Pull 1");
      expect(within(bar).queryByTestId("status-source-control-push-button")).toBeNull();
      expect(screen.getByRole("status").textContent).toBe("Saved");
      fireEvent.click(within(bar).getByTestId("status-source-control-changes"));
      expect(state.setActiveDocument).toHaveBeenCalledWith("source-control");
    });

    it("titles the small Saved All Changes Saved after an auto-save", async () => {
      const { service } = await integratedSync();
      state.sync = service;
      state.autoSaveStatus = { state: "saved" };
      renderIntegrated();
      const status = screen.getByRole("status");
      expect(status.textContent).toBe("Saved");
      expect(status.getAttribute("title")).toBe("All Changes Saved");
    });

    it("keeps a save problem on the right", async () => {
      const { service } = await integratedSync();
      state.sync = service;
      state.autoSaveStatus = { state: "error", message: "Disk full" };
      renderIntegrated();
      expect(screen.getByRole("status").textContent).toBe("Auto-Save Failed — Use Save All: Disk full");
    });

    it("replaces Pull and Push with the running transfer", async () => {
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      // The lock check is the push's first step: hold it there while the bar shows the transfer.
      const { service, storage } = await integratedSync({
        locks: {
          theirs: async () => {
            await held;
            return [];
          },
        },
      });
      state.sync = service;
      await storage.writeText("assets/Forest.scene.hasset", "F2");
      await service.commit({ rowIds: new Set(["assets/Forest.scene.hasset"]), message: "Forest", push: false });
      renderIntegrated();
      expect(screen.getByTestId("status-source-control-push-button").textContent).toBe("Push 1");
      let pushing!: Promise<void>;
      act(() => {
        pushing = service.push();
      });
      expect((await screen.findByTestId("status-source-control-transfer")).textContent).toContain("Pushing 1 Commit");
      expect(screen.queryByTestId("status-source-control-push-button")).toBeNull();
      await act(async () => {
        release();
        await pushing;
      });
      expect(screen.queryByTestId("status-source-control-transfer")).toBeNull();
      expect(screen.queryByTestId("status-source-control-push-button")).toBeNull();
    });

    it("names a refused push and leads to the Changes window that says why", async () => {
      const { service, storage } = await integratedSync({
        locks: { theirs: async (paths) => paths.map((path) => ({ id: "1", path, ownerName: "Sam", lockedAt: "", ours: false })) },
      });
      state.sync = service;
      await storage.writeText("assets/Forest.scene.hasset", "F2");
      await service.commit({ rowIds: new Set(["assets/Forest.scene.hasset"]), message: "Forest", push: false });
      renderIntegrated();
      await act(async () => {
        fireEvent.click(screen.getByTestId("status-source-control-push-button"));
      });
      const problem = await screen.findByTestId("status-source-control-problem");
      expect(problem.textContent).toBe("Could Not Push");
      expect(problem.getAttribute("title")).toContain("Sam");
      // Still unpushed.
      expect(screen.getByTestId("status-source-control-push-button").textContent).toBe("Push 1");
      fireEvent.click(problem);
      expect(state.setActiveDocument).toHaveBeenCalledWith("source-control");
    });

    it("opens a menu with Commit…, Pull, Push, Refresh, the branch actions, Open Source Control and Open History", async () => {
      const { service } = await integratedSync();
      state.sync = service;
      renderIntegrated();
      fireEvent.click(screen.getByTestId("status-source-control-menu"));
      const items = await screen.findAllByRole("menuitem");
      expect(items.map((item) => item.textContent?.replace(/\d+ (Changes?|Commits?)$/, "").trim())).toEqual([
        "Commit…",
        "Pull",
        "Push",
        "Refresh",
        "Switch Branch",
        "New Branch…",
        "Open Source Control",
        "Open History",
      ]);
    });

    it("lists this copy's branches and the remote's under Switch Branch, and switching asks first", async () => {
      const { service, remote } = await integratedSync();
      remote.commit({ "assets/Rock.texture.hasset": "R-art" }, "Art", "art");
      state.sync = service;
      renderIntegrated();
      fireEvent.click(screen.getByTestId("status-source-control-menu"));
      fireEvent.click(await screen.findByTestId("status-source-control-switch-branch"));
      const current = await screen.findByTestId("status-source-control-branch-main");
      expect(current.getAttribute("aria-checked")).toBe("true");
      const art = await screen.findByTestId("status-source-control-remote-art");
      await act(async () => {
        fireEvent.click(art);
      });
      // A switch rewrites files, so it is confirmed first; nothing has changed yet.
      expect((await screen.findByTestId("source-control-switch-confirm")).textContent).toContain("Switch to art?");
      expect(service.getSnapshot().branch).toBe("main");
    });

    it("names no branch, with why, when the repository could not open on a detached HEAD", async () => {
      const storage = new MemoryStorageAdapter("documents");
      const folder = await storage.openDocumentsProject("Game");
      const detached = "This working copy has no branch checked out. Check out a branch with the Git app that left it, then open the project again.";
      const service = new SourceControlSyncService();
      await service.configure({
        settings: { ...DEFAULT_SOURCE_CONTROL_PROJECT_SETTINGS, mode: "integrated", repositoryUrl: INTEGRATED_REPOSITORY, branch: "main" },
        folder,
        storage,
        platform: "web",
        testMode: true,
        lookup: () => null,
        locks: { theirs: async () => [], releaseOwn: async () => {} },
        exclusiveWrites: (_reason, work) => work(storage),
        backgroundWritesIdle: async () => {},
        factory: {
          open: async () => {
            throw new SyncError("conflict", detached, { code: "detached-head" });
          },
          init: async () => {
            throw new Error("Not published here.");
          },
          author: async () => ({ name: "ada", email: "" }),
          readAdoption: async () => false,
          setAdoption: async () => {},
        },
      });
      state.sync = service;
      renderIntegrated();
      const menu = screen.getByTestId("status-source-control-menu");
      expect(menu.textContent).toBe("No Branch Checked Out");
      expect(menu.getAttribute("aria-label")).toBe("Source Control Menu: No Branch Checked Out");
      fireEvent.click(menu);
      // Not the project's default branch marked as checked out, and no branch to start another from.
      expect(screen.queryByTestId("status-source-control-branch-main")).toBeNull();
      expect((await screen.findByTestId("status-source-control-new-branch")).getAttribute("aria-disabled")).toBe("true");
      fireEvent.click(screen.getByTestId("status-source-control-switch-branch"));
      expect((await screen.findByTestId("status-source-control-no-branch")).textContent).toContain(detached);
      expect(screen.queryAllByRole("menuitemradio")).toHaveLength(0);
    });

    it("opens History on the asset in the active tab", async () => {
      const { service } = await integratedSync();
      state.sync = service;
      state.activeDocumentId = "scene:assets/Forest.scene.hasset";
      state.openDocuments = [{ id: "scene:assets/Forest.scene.hasset", ref: { kind: "scene", path: "assets/Forest.scene.hasset", label: "Forest" }, content: {}, layout: null, dirty: false }];
      let historyPath: string | null = null;
      function Probe() {
        historyPath = useSourceControlActions().historyPath;
        return null;
      }
      render(
        <SourceControlActionsProvider>
          <EditorStatusBar />
          <Probe />
        </SourceControlActionsProvider>,
      );
      fireEvent.click(screen.getByTestId("status-source-control-menu"));
      await act(async () => {
        fireEvent.click(await screen.findByTestId("status-source-control-history"));
      });
      expect(state.setActiveDocument).toHaveBeenCalledWith("source-control");
      expect(historyPath).toBe("assets/Forest.scene.hasset");
    });
  });
});
