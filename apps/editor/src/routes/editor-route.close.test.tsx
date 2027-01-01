import type { ReactNode } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONTENT_BROWSER_ID,
  CONTENT_BROWSER_REF,
  createDocumentRef,
  type DocumentRef,
} from "@haptic/core";
import type { CloseProjectResult } from "../context/document-context";
import type { SaveAllOutcome } from "../context/document-context-types";
import type { UnsavedAsset } from "../lib/dirty-document-prompts";
import type { OpenDocument } from "../services/document-service";
import EditorRoute from "./editor-route";
import { webcrypto } from "node:crypto";
import { askProjectHolderToClose, OpfsStorageAdapter, takeProjectFromSilentHolder } from "@haptic/vfs";
import { createFakeWebLocks } from "@haptic/vfs/test-support/fake-web-locks";
import { createFakeBroadcastChannels } from "@haptic/vfs/test-support/fake-broadcast-channel";
import { installMemoryOpfs } from "../testing/real-document-provider";
import { PropertyGrid } from "@haptic/editor-kit";

const state = vi.hoisted(() => ({
  documents: [] as OpenDocument[],
  projectDirty: false,
  unsavedAssets: [] as UnsavedAsset[],
  closeProject: vi.fn(async (): Promise<CloseProjectResult> =>
    state.projectDirty || state.unsavedAssets.length > 0
      ? { outcome: "unsaved", projectDirty: state.projectDirty, dirty: [], unsavedAssets: state.unsavedAssets }
      : { outcome: "closed" }),
  releaseSessionsForProjectClose: vi.fn(async () => true),
  forceCloseProject: vi.fn(async () => true),
  saveAll: vi.fn(async (): Promise<SaveAllOutcome> => "saved"),
  setAutoSavePaused: vi.fn(),
  play: {} as Record<string, unknown>,
  closeDocument: vi.fn((id: string, options?: { onUnsaved?: () => void }) => {
    void options;
    state.documents = state.documents.filter((doc) => doc.id !== id);
  }),
  documentCloseRefusal: vi.fn((id: string): string | null => { void id; return null; }),
  authoringLock: { readOnly: false, reason: null as string | null, revision: 0 },
  lockListeners: new Set<() => void>(),
  pendingExclusiveScene: null as DocumentRef | null,
  cancelExclusiveSceneOpen: vi.fn(() => {
    state.pendingExclusiveScene = null;
  }),
  openDocument: vi.fn<(ref: DocumentRef) => Promise<void>>(async () => {}),
  confirmExclusiveSceneOpen: vi.fn<(mode: "save" | "discard") => Promise<void>>(async () => {}),
  dropSearchResult: vi.fn(),
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: state.documents,
  dirtyDocuments: state.documents.filter((doc) => doc.dirty),
  unsavedAssets: state.unsavedAssets,
  projectDirty: state.projectDirty,
  closeProject: state.closeProject,
  releaseSessionsForProjectClose: state.releaseSessionsForProjectClose,
  forceCloseProject: state.forceCloseProject,
  pendingExclusiveScene: state.pendingExclusiveScene,
  externalChangePrompt: null,
  cancelExclusiveSceneOpen: state.cancelExclusiveSceneOpen,
  openDocument: state.openDocument,
  confirmExclusiveSceneOpen: state.confirmExclusiveSceneOpen,
  saveAll: state.saveAll,
  setAutoSavePaused: state.setAutoSavePaused,
  closeDocument: state.closeDocument,
  documentCloseRefusal: state.documentCloseRefusal,
  getAuthoringLock: () => state.authoringLock,
  subscribeAuthoringLock: (listener: () => void) => {
    state.lockListeners.add(listener);
    return () => { state.lockListeners.delete(listener); };
  },
})));

// Keep the document menu and close dialogs real; omit unrelated engine hosts.
vi.mock("../components/editor-chrome-bar", async () => {
  const { DocumentSwitcher } = await import("../components/document-switcher");
  return {
    EditorChromeBar: ({
      onCloseDocument,
      onCloseAllDocuments,
      onCloseProject,
    }: {
      onCloseDocument: (id: string) => void;
      onCloseAllDocuments: () => void;
      onCloseProject: () => void;
    }) => (
      <>
      <button onClick={onCloseProject}>Close Project</button>
      <DocumentSwitcher
        documents={state.documents}
        activeDocumentId="scene"
        onSelect={() => {}}
        onClose={onCloseDocument}
        onCloseAll={onCloseAllDocuments}
      />
      </>
    ),
  };
});
vi.mock("../context/asset-open-provider", () => ({
  AssetOpenDocumentsProvider: ({ children }: { children: ReactNode }) =>
    children,
}));
vi.mock("../context/asset-create-provider", () => ({
  AssetCreateDocumentsProvider: ({ children }: { children: ReactNode }) =>
    children,
}));
vi.mock("../context/validation-context", () => ({
  useValidation: () => ({ moveDocument: () => {}, revealDiagnostics: () => {} }),
  ValidationProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../context/play-context", () => ({
  PlayProvider: ({ children }: { children: ReactNode }) => children,
  usePlay: () => state.play,
}));
vi.mock("../context/material-render-control-context", () => ({
  MaterialRenderControlProvider: ({ children }: { children: ReactNode }) =>
    children,
}));
vi.mock("../context/project-search-context", () => ({
  ProjectSearchProvider: ({ children }: { children: ReactNode }) => children,
  useProjectSearch: () => ({ dropSearchResult: state.dropSearchResult }),
}));
vi.mock("../components/component-gallery", () => ({
  ComponentGallery: () => null,
}));
vi.mock("../components/editor-status-bar", () => ({
  EditorStatusBar: () => null,
}));
vi.mock("../components/document-workspace", () => ({
  DocumentWorkspace: () => null,
}));
vi.mock("../components/external-change-dialogs", () => ({
  ExternalChangeDialogs: () => null,
}));
vi.mock("../components/editor-utility-runtime", () => ({
  EditorUtilityRuntime: () => null,
}));
vi.mock("../components/model-thumbnail-capture-host", () => ({
  ModelThumbnailCaptureHost: () => null,
}));
vi.mock("../lib/test-audio-host-stats", () => ({
  TestAudioHostStats: () => null,
}));
vi.mock("../lib/test-particle-host-stats", () => ({
  TestParticleHostStats: () => null,
}));

beforeEach(() => {
  state.projectDirty = false;
  state.unsavedAssets = [];
  state.closeProject.mockClear();
  state.releaseSessionsForProjectClose.mockReset().mockResolvedValue(true);
  state.forceCloseProject.mockReset().mockResolvedValue(true);
  state.documents = [
    {
      id: CONTENT_BROWSER_ID,
      ref: CONTENT_BROWSER_REF,
      content: null,
      layout: null,
      dirty: false,
    },
    {
      id: "scene",
      ref: createDocumentRef("scene", "assets/Main.scene.hasset"),
      content: null,
      layout: null,
      dirty: true,
    },
    {
      id: "graph",
      ref: createDocumentRef("graph", "assets/Hero.class.hasset"),
      content: null,
      layout: null,
      dirty: true,
    },
    {
      id: "other",
      ref: createDocumentRef("graph", "assets/Other.class.hasset"),
      content: null,
      layout: null,
      dirty: false,
    },
  ];
  state.saveAll.mockReset().mockResolvedValue("saved");
  state.play = {};
  state.closeDocument.mockReset();
  state.documentCloseRefusal.mockReset().mockReturnValue(null);
  state.authoringLock = { readOnly: false, reason: null, revision: 0 };
  state.setAutoSavePaused.mockClear();
  state.pendingExclusiveScene = null;
  state.cancelExclusiveSceneOpen.mockClear();
  state.openDocument.mockClear();
  state.confirmExclusiveSceneOpen.mockClear();
});
afterEach(cleanup);

function requestBulkClose() {
  fireEvent.click(screen.getByRole("button", { name: "Open Documents" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Close All Tabs" }));
}

/** A Simulation's authoring lock on the edited tab `locked`: its close is refused. */
function lockDocument(locked: string) {
  state.documentCloseRefusal.mockImplementation((id) => id === locked ? "Read-only during Simulation Play" : null);
  state.closeDocument.mockImplementation((id: string) => {
    if (id === locked) throw new Error("Read-only during Simulation Play");
    state.documents = state.documents.filter((doc) => doc.id !== id);
  });
}

describe("document tab close requests", () => {
  it.each([true, false])("includes project-only settings in close and unload protection (save result: %s)", async (saved) => {
    state.documents.forEach((doc) => { doc.dirty = false; });
    state.projectDirty = true;
    state.saveAll.mockImplementation(async () => {
      if (saved) state.projectDirty = false;
      return saved ? "saved" : "locked";
    });
    render(<EditorRoute />);
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Close Project" }));
    await screen.findByTestId("dirty-close-dialog");
    expect(screen.getByRole("listitem").textContent).toBe("Project Settings");
    fireEvent.click(screen.getByTestId("dirty-save"));
    await waitFor(() => expect(state.saveAll).toHaveBeenCalledOnce());
    await waitFor(() => expect(state.closeProject).toHaveBeenCalledTimes(saved ? 2 : 1));
    if (saved) await waitFor(() => expect(screen.queryByTestId("dirty-close-dialog")).toBeNull());
    else expect(screen.getByTestId("dirty-close-dialog")).toBeTruthy();
    expect(state.forceCloseProject).not.toHaveBeenCalled();
  });

  it("asks before leaving the page when the only unsaved edit is text still being typed, and commits it", () => {
    state.documents.forEach((doc) => { doc.dirty = false; });
    const onCommit = vi.fn();
    render(<>
      <EditorRoute />
      <PropertyGrid rows={[{ id: "category", kind: "text", label: "Category", value: "", onChange: () => {}, onCommit }]} />
    </>);
    const clean = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    const field = screen.getByTestId("property-category");
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "Combat" } });
    const unload = new Event("beforeunload", { cancelable: true });
    act(() => { window.dispatchEvent(unload); });
    expect(unload.defaultPrevented).toBe(true);
    expect(onCommit).toHaveBeenCalledExactlyOnceWith("Combat");
  });

  it("rechecks settings changed during a save before closing the project", async () => {
    state.documents.forEach((doc) => { doc.dirty = false; });
    state.projectDirty = true;
    render(<EditorRoute />);
    fireEvent.click(screen.getByRole("button", { name: "Close Project" }));
    await screen.findByTestId("dirty-close-dialog");
    // The write succeeded, but newer project settings are still dirty.
    fireEvent.click(screen.getByTestId("dirty-save"));
    await waitFor(() => expect(state.closeProject).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("dirty-close-dialog")).toBeTruthy();
    expect(state.forceCloseProject).not.toHaveBeenCalled();
  });

  it("closes all clean document tabs and leaves Content Browser open", () => {
    state.documents.forEach((doc) => {
      doc.dirty = false;
    });
    render(<EditorRoute />);
    requestBulkClose();
    expect(state.documents.map((doc) => doc.id)).toEqual([CONTENT_BROWSER_ID]);
    expect(screen.queryByTestId("dirty-close-dialog")).toBeNull();
  });

  it("lists every dirty tab and cancels without closing any tabs", () => {
    render(<EditorRoute />);
    requestBulkClose();
    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual(["Main", "Hero"]);
    fireEvent.click(screen.getByTestId("dirty-cancel"));
    expect(state.documents.map((doc) => doc.id)).toEqual([
      CONTENT_BROWSER_ID,
      "scene",
      "graph",
      "other",
    ]);
    expect(state.saveAll).not.toHaveBeenCalled();
  });

  it("discards all requested tabs through one prompt", () => {
    render(<EditorRoute />);
    requestBulkClose();
    fireEvent.click(screen.getByTestId("dirty-discard"));
    expect(state.documents.map((doc) => doc.id)).toEqual([CONTENT_BROWSER_ID]);
    expect(state.saveAll).not.toHaveBeenCalled();
  });

  it.each([["the tab alone", "scene"], ["every tab, the others saved", "graph"]])("says at once that an edited tab is read-only while a Simulation runs, instead of asking about it: %s", async (asked, locked) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const doc of state.documents) doc.dirty = doc.id === locked;
    lockDocument(locked);
    try {
      render(<EditorRoute />);
      if (asked === "the tab alone") {
        fireEvent.click(screen.getByRole("button", { name: "Open Documents" }));
        fireEvent.click(screen.getByRole("menuitem", { name: "Close Main" }));
      } else requestBulkClose();
      expect((await screen.findByTestId("close-error-dialog")).textContent).toContain("Read-only during Simulation Play");
      expect(screen.queryByTestId("dirty-close-dialog")).toBeNull();
      expect(state.documents.map((doc) => doc.id)).toEqual(asked === "the tab alone" ? [CONTENT_BROWSER_ID, "scene", "graph", "other"] : [CONTENT_BROWSER_ID, "graph"]);
    } finally {
      error.mockRestore();
    }
  });

  it("asks only about the tabs that can close, closes them, and reports the one the authoring lock keeps open", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    lockDocument("graph");
    try {
      render(<EditorRoute />);
      requestBulkClose();
      const prompt = screen.getByTestId("dirty-close-dialog");
      expect(within(prompt).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Main"]);
      fireEvent.click(screen.getByTestId("dirty-discard"));
      expect(state.documents.map((doc) => doc.id)).toEqual([CONTENT_BROWSER_ID, "graph"]);
      expect((await screen.findByTestId("close-error-dialog")).textContent).toContain("Read-only during Simulation Play");
      await waitFor(() => expect(screen.queryByTestId("dirty-close-dialog")).toBeNull());
    } finally {
      error.mockRestore();
    }
  });

  it("names an edited tab once the Simulation that kept it open ends under the prompt, before Discard closes it", () => {
    lockDocument("graph");
    state.authoringLock = { readOnly: true, reason: "Read-only during Simulation Play", revision: 1 };
    render(<EditorRoute />);
    requestBulkClose();
    const listed = () => within(screen.getByTestId("dirty-close-dialog")).getAllByRole("listitem").map((item) => item.textContent);
    expect(listed()).toEqual(["Main"]);
    // The Simulation ends by itself: only the lock says so.
    act(() => {
      state.documentCloseRefusal.mockReturnValue(null);
      state.closeDocument.mockImplementation((id: string) => { state.documents = state.documents.filter((doc) => doc.id !== id); });
      state.authoringLock = { readOnly: false, reason: null, revision: 2 };
      for (const listener of [...state.lockListeners]) listener();
    });
    expect(listed()).toEqual(["Main", "Hero"]);
    fireEvent.click(screen.getByTestId("dirty-discard"));
    expect(state.documents.map((doc) => doc.id)).toEqual([CONTENT_BROWSER_ID]);
    expect(screen.queryByTestId("close-error-dialog")).toBeNull();
  });

  it.each([true, false])(
    "closes tabs only after a successful save (save result: %s)",
    async (saved) => {
      state.saveAll.mockImplementation(async () => {
        if (saved) state.documents.forEach((doc) => { doc.dirty = false; });
        return saved ? "saved" : "locked";
      });
      render(<EditorRoute />);
      requestBulkClose();
      fireEvent.click(screen.getByTestId("dirty-save"));
      await waitFor(() => expect(state.saveAll).toHaveBeenCalledOnce());
      await waitFor(() =>
        expect(state.documents.map((doc) => doc.id)).toEqual(
          saved
            ? [CONTENT_BROWSER_ID]
            : [CONTENT_BROWSER_ID, "scene", "graph", "other"],
        ),
      );
    },
  );

  it.each(["tabs", "project"] as const)("Cancel stops a pending Save-close request for %s", async (target) => {
    let finishSave!: (outcome: SaveAllOutcome) => void;
    state.saveAll.mockImplementation(() => new Promise((resolve) => { finishSave = resolve; }));
    if (target === "project") {
      state.documents.forEach((doc) => { doc.dirty = false; });
      state.projectDirty = true;
    }
    render(<EditorRoute />);
    if (target === "tabs") requestBulkClose();
    else fireEvent.click(screen.getByRole("button", { name: "Close Project" }));
    await screen.findByTestId("dirty-close-dialog");
    fireEvent.click(screen.getByTestId("dirty-save"));
    expect(screen.getByTestId("dirty-save")).toHaveProperty("disabled", true);
    await waitFor(() => expect(state.saveAll).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByTestId("dirty-cancel"));
    await act(async () => {
      state.documents.forEach((doc) => { doc.dirty = false; });
      state.projectDirty = false;
      finishSave("saved");
    });
    expect(state.closeDocument).not.toHaveBeenCalled();
    expect(state.closeProject).toHaveBeenCalledTimes(target === "project" ? 1 : 0);
    await waitFor(() => expect(screen.queryByTestId("dirty-close-dialog")).toBeNull());
  });

  it("keeps the prompt and its tabs when Save All fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    state.saveAll.mockRejectedValue(new Error("Storage unavailable"));
    try {
      render(<EditorRoute />);
      requestBulkClose();
      fireEvent.click(screen.getByTestId("dirty-save"));
      await waitFor(() => expect(screen.getByTestId("dirty-save")).toHaveProperty("disabled", false));
      expect(error).toHaveBeenCalled();
      expect(state.closeDocument).not.toHaveBeenCalled();
      expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Main", "Hero"]);
      // The prompt says why, until the next try or the next prompt.
      expect(within(screen.getByTestId("dirty-close-dialog")).getByRole("alert").textContent).toContain("Storage unavailable");
      state.saveAll.mockImplementationOnce(() => new Promise(() => {}));
      fireEvent.click(screen.getByTestId("dirty-save"));
      expect(screen.queryByRole("alert")).toBeNull();
      fireEvent.click(screen.getByTestId("dirty-cancel"));
      requestBulkClose();
      fireEvent.click(screen.getByTestId("dirty-save"));
      expect(await screen.findByRole("alert")).toBeTruthy();
      fireEvent.click(screen.getByTestId("dirty-cancel"));
      requestBulkClose();
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      error.mockRestore();
    }
  });

  it("keeps tabs open when edits remain dirty after a successful save", async () => {
    state.saveAll.mockImplementation(async () => {
      state.documents.forEach((doc) => { doc.dirty = doc.id === "graph"; });
      return "saved";
    });
    render(<EditorRoute />);
    requestBulkClose();
    fireEvent.click(screen.getByTestId("dirty-save"));
    await waitFor(() => expect(screen.getByTestId("dirty-save")).toHaveProperty("disabled", false));
    expect(state.closeDocument).not.toHaveBeenCalled();
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Hero"]);
  });

  it.each(["dirty-cancel", "dirty-discard"])("holds auto-save while the tab prompt is open and resumes it after %s", (button) => {
    render(<EditorRoute />);
    expect(state.setAutoSavePaused).not.toHaveBeenCalledWith(true);
    requestBulkClose();
    expect(state.setAutoSavePaused).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByTestId(button));
    expect(state.setAutoSavePaused).toHaveBeenLastCalledWith(false);
  });

  it("asks about a tab that became unsaved while closing instead of leaving it open without a word", async () => {
    state.documents.forEach((doc) => { doc.dirty = false; });
    // The Scene's Simulation stops for the close and keeps its changes: the tab stays, unsaved.
    state.closeDocument.mockImplementation((id: string, options?: { onUnsaved?: () => void }) => {
      const doc = state.documents.find((entry) => entry.id === id)!;
      if (id === "scene" && !doc.dirty) {
        doc.dirty = true;
        options?.onUnsaved?.();
        return;
      }
      state.documents = state.documents.filter((entry) => entry.id !== id);
    });
    const { rerender } = render(<EditorRoute />);
    requestBulkClose();
    rerender(<EditorRoute />);
    expect(state.documents.map((doc) => doc.id)).toEqual([CONTENT_BROWSER_ID, "scene"]);
    expect(within(await screen.findByTestId("dirty-close-dialog")).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Main"]);
    fireEvent.click(screen.getByTestId("dirty-discard"));
    expect(state.documents.map((doc) => doc.id)).toEqual([CONTENT_BROWSER_ID]);
  });

  it("lists only what is still unsaved when a save lands under the prompt", () => {
    const { rerender } = render(<EditorRoute />);
    requestBulkClose();
    state.documents.find((doc) => doc.id === "graph")!.dirty = false;
    rerender(<EditorRoute />);
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Main"]);
    fireEvent.click(screen.getByTestId("dirty-discard"));
    expect(state.documents.map((doc) => doc.id)).toEqual([CONTENT_BROWSER_ID]);
  });

  it("closes the tabs without a prompt when everything listed was saved meanwhile", async () => {
    const { rerender } = render(<EditorRoute />);
    requestBulkClose();
    state.documents.forEach((doc) => { doc.dirty = false; });
    rerender(<EditorRoute />);
    await waitFor(() => expect(screen.queryByTestId("dirty-close-dialog")).toBeNull());
    expect(state.documents.map((doc) => doc.id)).toEqual([CONTENT_BROWSER_ID]);
    expect(state.setAutoSavePaused).toHaveBeenLastCalledWith(false);
  });

  it("still closes only the active tab for the individual close action", () => {
    render(<EditorRoute />);
    fireEvent.click(screen.getByRole("button", { name: "Open Documents" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Close Main" }));
    fireEvent.click(screen.getByTestId("dirty-discard"));
    expect(state.documents.map((doc) => doc.id)).toEqual([
      CONTENT_BROWSER_ID,
      "graph",
      "other",
    ]);
  });
});

describe("project close requests", () => {
  beforeEach(() => {
    state.documents.forEach((doc) => { doc.dirty = false; });
  });

  it("asks a running session to stop only after Save All is chosen", async () => {
    state.projectDirty = true;
    state.saveAll.mockImplementation(async () => {
      state.projectDirty = false;
      return "saved";
    });
    render(<EditorRoute />);
    fireEvent.click(screen.getByRole("button", { name: "Close Project" }));
    await screen.findByTestId("dirty-close-dialog");
    expect(state.releaseSessionsForProjectClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("dirty-save"));
    await waitFor(() => expect(state.closeProject).toHaveBeenCalledTimes(2));
    expect(state.releaseSessionsForProjectClose.mock.invocationCallOrder[0])
      .toBeLessThan(state.saveAll.mock.invocationCallOrder[0]!);
  });

  it.each(["dirty-cancel", "dirty-discard"])("holds auto-save while the project prompt is open and resumes it after %s", async (button) => {
    state.projectDirty = true;
    render(<EditorRoute />);
    fireEvent.click(screen.getByRole("button", { name: "Close Project" }));
    await screen.findByTestId("dirty-close-dialog");
    expect(state.setAutoSavePaused).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByTestId(button));
    expect(state.setAutoSavePaused).toHaveBeenLastCalledWith(false);
  });

  it("lists the unsaved work live and closes without the prompt once it was saved meanwhile", async () => {
    state.documents.find((doc) => doc.id === "scene")!.dirty = true;
    state.projectDirty = true;
    const { rerender } = render(<EditorRoute />);
    fireEvent.click(screen.getByRole("button", { name: "Close Project" }));
    await screen.findByTestId("dirty-close-dialog");
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Main", "Project Settings"]);

    state.projectDirty = false;
    rerender(<EditorRoute />);
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Main"]);

    state.documents.find((doc) => doc.id === "scene")!.dirty = false;
    rerender(<EditorRoute />);
    await waitFor(() => expect(state.closeProject).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByTestId("dirty-close-dialog")).toBeNull());
    expect(state.forceCloseProject).not.toHaveBeenCalled();
  });

  it("lists a never-saved asset beside dirty documents, and Discard closes the project", async () => {
    state.documents.find((doc) => doc.id === "scene")!.dirty = true;
    state.unsavedAssets = [
      { path: "assets/Rock.hasset", label: "Rock" },
      // Its open document is dirty too: listed once, as the document.
      { path: "assets/Main.scene.hasset", label: "Main" },
    ];
    render(<EditorRoute />);
    fireEvent.click(screen.getByRole("button", { name: "Close Project" }));
    await screen.findByTestId("dirty-close-dialog");
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Main", "Rock"]);
    fireEvent.click(screen.getByTestId("dirty-discard"));
    await waitFor(() => expect(state.forceCloseProject).toHaveBeenCalledOnce());
  });

  it("reports a session that refuses to stop instead of listing unsaved work", async () => {
    state.closeProject.mockResolvedValueOnce({ outcome: "refused" });
    render(<EditorRoute />);
    fireEvent.click(screen.getByRole("button", { name: "Close Project" }));
    await screen.findByTestId("close-error-dialog");
    expect(screen.queryByTestId("dirty-close-dialog")).toBeNull();
    fireEvent.click(screen.getByTestId("close-error-ok"));
    await waitFor(() => expect(screen.queryByTestId("close-error-dialog")).toBeNull());
  });

  it("reports a Discard whose close fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    state.projectDirty = true;
    state.forceCloseProject.mockRejectedValue(new Error("Journal unavailable"));
    try {
      render(<EditorRoute />);
      fireEvent.click(screen.getByRole("button", { name: "Close Project" }));
      await screen.findByTestId("dirty-close-dialog");
      fireEvent.click(screen.getByTestId("dirty-discard"));
      expect((await screen.findByTestId("close-error-dialog")).textContent).toContain("Journal unavailable");
      await waitFor(() => expect(screen.queryByTestId("dirty-close-dialog")).toBeNull());
    } finally {
      error.mockRestore();
    }
  });

  it("leaves the close prompt open when Save All leaves documents someone else has locked unsaved", async () => {
    state.projectDirty = true;
    state.saveAll.mockResolvedValue("locked");
    render(<EditorRoute />);
    fireEvent.click(screen.getByRole("button", { name: "Close Project" }));
    await screen.findByTestId("dirty-close-dialog");
    fireEvent.click(screen.getByTestId("dirty-save"));
    await waitFor(() => expect(state.saveAll).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByTestId("dirty-save")).toHaveProperty("disabled", false));
    expect(state.closeProject).toHaveBeenCalledOnce();
    expect(screen.getByTestId("dirty-close-dialog")).toBeTruthy();
    expect(state.forceCloseProject).not.toHaveBeenCalled();
  });
});

describe("exclusive Scene open", () => {
  it("opens the Scene without the prompt once everything listed was saved meanwhile", async () => {
    const ref = createDocumentRef("scene", "assets/Level.scene.hasset");
    state.pendingExclusiveScene = ref;
    const { rerender } = render(<EditorRoute />);
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Main"]);
    state.documents.forEach((doc) => { doc.dirty = false; });
    rerender(<EditorRoute />);
    expect(state.openDocument).toHaveBeenCalledExactlyOnceWith(ref);
    expect(state.confirmExclusiveSceneOpen).not.toHaveBeenCalled();
    // The provider re-renders once the pending request ends.
    rerender(<EditorRoute />);
    await waitFor(() => expect(screen.queryByTestId("dirty-close-dialog")).toBeNull());
    expect(state.setAutoSavePaused).toHaveBeenLastCalledWith(false);
  });

  it("forgets the search result it was opened for when it is cancelled, but not when changes are discarded", () => {
    state.dropSearchResult.mockClear();
    state.pendingExclusiveScene = createDocumentRef("scene", "assets/Level.scene.hasset");
    render(<EditorRoute />);
    fireEvent.click(screen.getByTestId("dirty-discard"));
    expect(state.confirmExclusiveSceneOpen).toHaveBeenCalledWith("discard");
    expect(state.dropSearchResult).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("dirty-cancel"));
    expect(state.dropSearchResult).toHaveBeenCalledOnce();
  });
});

/** This editor is the tab that holds "Shared"; the test asks it to close the project, as another tab's Homepage does. */
describe("a close asked for by another tab", () => {
  let holder: OpfsStorageAdapter;
  beforeEach(async () => {
    vi.stubGlobal("crypto", webcrypto);
    vi.stubGlobal("BroadcastChannel", createFakeBroadcastChannels());
    Object.defineProperty(navigator, "locks", { configurable: true, value: createFakeWebLocks() });
    installMemoryOpfs();
    vi.spyOn(window, "focus").mockImplementation(() => {});
    holder = new OpfsStorageAdapter();
    await holder.openDocumentsProject("Shared");
    // The real close releases the project's folder, and so its lock.
    state.closeProject.mockImplementation(async () => {
      if (state.projectDirty) return { outcome: "unsaved", projectDirty: true, dirty: [], unsavedAssets: [] };
      await holder.releaseFolder();
      return { outcome: "closed" };
    });
    state.forceCloseProject.mockImplementation(async () => {
      await holder.releaseFolder();
      return true;
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(window.focus).mockRestore();
    delete (navigator as { locks?: unknown }).locks;
    delete (navigator as { storage?: unknown }).storage;
    localStorage.clear();
  });

  it("closes a project with nothing unsaved through Close Project, which frees it for the other tab", async () => {
    render(<EditorRoute />);
    expect(await act(() => askProjectHolderToClose("opfs:Shared"))).toBe("released");
    expect(state.closeProject).toHaveBeenCalledOnce();
    expect(holder.getCurrentFolder()).toBeNull();
  });

  it("asks about unsaved work first: Cancel keeps the project open and tells the other tab", async () => {
    state.projectDirty = true;
    render(<EditorRoute />);
    const asked = askProjectHolderToClose("opfs:Shared");
    const dialog = await screen.findByTestId("dirty-close-dialog");
    expect(dialog.textContent).toContain("Another tab asked to open this project.");
    // The tab brings itself forward where the browser lets it.
    expect(window.focus).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("dirty-cancel"));
    expect(await act(() => asked)).toBe("kept");
    expect(holder.getCurrentFolder()?.id).toBe("opfs:Shared");
    expect(state.forceCloseProject).not.toHaveBeenCalled();
  });

  it("frees the project once the unsaved work is discarded there", async () => {
    state.projectDirty = true;
    render(<EditorRoute />);
    const asked = askProjectHolderToClose("opfs:Shared");
    await screen.findByTestId("dirty-close-dialog");
    fireEvent.click(screen.getByTestId("dirty-discard"));
    expect(await act(() => asked)).toBe("released");
    expect(state.forceCloseProject).toHaveBeenCalledOnce();
  });

  it("keeps the project open, as Close Project does, when a running session refuses to stop", async () => {
    state.closeProject.mockResolvedValueOnce({ outcome: "refused" });
    render(<EditorRoute />);
    expect(await act(() => askProjectHolderToClose("opfs:Shared"))).toBe("kept");
    expect(await screen.findByTestId("close-error-dialog")).toBeTruthy();
    expect(holder.getCurrentFolder()?.id).toBe("opfs:Shared");
  });

  it("says the project was opened in another tab once that tab takes it, and offers Close Project", async () => {
    render(<EditorRoute />);
    expect(screen.queryByTestId("project-taken-notice")).toBeNull();
    await act(() => takeProjectFromSilentHolder("opfs:Shared"));
    const notice = await screen.findByTestId("project-taken-notice");
    expect(notice.textContent).toContain("This project was opened in another tab. This tab is read-only.");
    fireEvent.click(within(notice).getByRole("button", { name: "Close Project" }));
    await waitFor(() => expect(state.closeProject).toHaveBeenCalledOnce());
  });
});
