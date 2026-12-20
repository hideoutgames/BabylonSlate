import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PulledReloadFailure, SaveAllOutcome } from "../context/document-context-types";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OpenDocument } from "../services/document-service";
import type { SourceControlSyncService } from "../services/source-control-sync";
import { INTEGRATED_REPOSITORY, integratedSync, projectJsonWith } from "../testing/integrated-sync";
import SourceControlBranchFlow from "./source-control-branch-flow";
import NewBranchDialog from "./source-control-new-branch-dialog";
import { SourceControlActionsProvider } from "./source-control-actions";

const state = vi.hoisted(() => ({
  sync: null as SourceControlSyncService | null,
  dirty: [] as OpenDocument[],
  saveAll: vi.fn(async (): Promise<SaveAllOutcome> => "saved"),
  applyPulledChanges: vi.fn<(paths: readonly string[], hold?: { release: () => void }) => Promise<PulledReloadFailure | null>>(async () => null),
  lockAuthoring: vi.fn<(reason: string) => () => void>(() => () => {}),
  writing: false,
  lock: null as { readOnly: true; reason: string; revision: number } | null,
  unlocked: Object.freeze({ readOnly: false as const, reason: null, revision: 0 }),
}));

const headers: Record<string, { name: string; type: string; chunks: [] }> = {
  "assets/Forest.scene.hasset": { name: "Forest", type: "Scene", chunks: [] },
  "assets/Rock.texture.hasset": { name: "Rock", type: "Texture", chunks: [] },
};

vi.mock("../context/document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => ({
    ...(state.sync ? { sourceControlSync: state.sync } : {}),
    dirtyDocuments: state.dirty,
    projectDirty: false,
    assetRegistry: { getByPath: (path: string) => (headers[path] ? { path, header: headers[path] } : undefined) } as never,
    saveAll: state.saveAll,
    applyPulledChanges: state.applyPulledChanges,
    lockAuthoring: state.lockAuthoring,
    // Read when called, as the document service answers: a lock can arrive between renders.
    getAuthoringLock: () => state.lock ?? state.unlocked,
    withProjectWrites: async <T,>(work: () => Promise<T>) => {
      state.writing = true;
      try {
        return await work();
      } finally {
        state.writing = false;
      }
    },
  })),
);

afterEach(() => {
  cleanup();
  state.sync?.dispose();
  state.sync = null;
  state.dirty = [];
  state.lock = null;
  state.saveAll.mockClear();
  state.applyPulledChanges.mockReset();
  state.lockAuthoring.mockReset();
  state.lockAuthoring.mockImplementation(() => () => {});
});

const dirtyForest: OpenDocument = {
  id: "scene:assets/Forest.scene.hasset",
  ref: { kind: "scene", path: "assets/Forest.scene.hasset", label: "Forest" },
  content: {},
  layout: null,
  dirty: true,
};

/** What the reload reports when the files it names could not be loaded. */
function reloadFailure(paths: string[], message: string | null = null) {
  const files = paths.map((path) => ({ path, reason: message ? `was not loaded because the reload stopped: ${message}` : "could not be read: Storage unavailable" }));
  return { files, message, lock: { readOnly: true as const, reason: "Read-only until the changed files are reloaded", revision: 2 }, release: vi.fn() };
}

function renderFlow(branch: string, onDone = vi.fn()) {
  render(
    <SourceControlActionsProvider>
      <SourceControlBranchFlow branch={branch} onDone={onDone} />
    </SourceControlActionsProvider>,
  );
  return onDone;
}

describe("Switch Branch", () => {
  it("saves unsaved documents first, confirms, then switches read-only in the write queue and reloads the files it wrote", async () => {
    const { service, remote, storage } = await integratedSync({ files: { "project.json": projectJsonWith() } });
    const art = remote.commit({ "assets/Rock.texture.hasset": "R-art" }, "Art", "art");
    state.sync = service;
    state.dirty = [dirtyForest];
    const events: string[] = [];
    state.lockAuthoring.mockImplementation((reason) => {
      events.push(`lock: ${reason}`);
      return () => events.push("release");
    });
    state.applyPulledChanges.mockImplementation(async (paths) => {
      events.push(`reload ${paths.join(", ")}${state.writing ? " in the write queue" : ""}`);
      return null;
    });
    const onDone = renderFlow("art");

    expect(screen.getByTestId("source-control-switch-unsaved").textContent).toContain("Forest");
    await act(async () => {
      fireEvent.click(screen.getByTestId("source-control-switch-save"));
    });
    expect(state.saveAll).toHaveBeenCalledTimes(1);
    const confirm = await screen.findByTestId("source-control-switch-confirm");
    expect(confirm.textContent).toContain("Switch To art?");
    expect(confirm.textContent).toContain("It cannot be undone.");
    // Nothing is written before the confirmation.
    expect(await storage.readText("assets/Rock.texture.hasset")).toBe("R");

    await act(async () => {
      fireEvent.click(screen.getByTestId("source-control-switch-confirm-action"));
    });
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(await storage.readText("assets/Rock.texture.hasset")).toBe("R-art");
    expect(events).toEqual(["lock: Read-only while switching branch", "reload assets/Rock.texture.hasset in the write queue", "release"]);
    expect(service.getSnapshot()).toMatchObject({ branch: "art", head: art });
  });

  it("names the assets whose uncommitted changes the switch would overwrite, and changes nothing", async () => {
    const { service, remote, storage } = await integratedSync({ files: { "project.json": projectJsonWith() } });
    remote.commit({ "assets/Rock.texture.hasset": "R-art" }, "Art", "art");
    state.sync = service;
    await storage.writeText("assets/Rock.texture.hasset", "R-mine");
    await service.refreshStatus();
    const onDone = renderFlow("art");
    await act(async () => {
      fireEvent.click(await screen.findByTestId("source-control-switch-confirm-action"));
    });
    const refused = await screen.findByTestId("source-control-switch-refused");
    expect(refused.textContent).toContain("Cannot Switch To art");
    expect(refused.querySelector("li")?.textContent).toBe("Rock");
    expect(state.applyPulledChanges).not.toHaveBeenCalled();
    expect(await storage.readText("assets/Rock.texture.hasset")).toBe("R-mine");
    expect(service.getSnapshot().branch).toBe("main");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("refuses a branch whose Project Settings would stop Integrated mode in this copy, saying why and changing nothing", async () => {
    const { service, remote, storage } = await integratedSync({ files: { "project.json": projectJsonWith() } });
    remote.commit({ "assets/Rock.texture.hasset": "R-art", "project.json": projectJsonWith({ mode: "manual", repositoryUrl: INTEGRATED_REPOSITORY }) }, "Art", "art");
    state.sync = service;
    const onDone = renderFlow("art");
    await act(async () => {
      fireEvent.click(await screen.findByTestId("source-control-switch-confirm-action"));
    });
    const failed = await screen.findByTestId("source-control-switch-blocked");
    expect(failed.textContent).toContain("Could Not Switch To art");
    expect(failed.textContent).toContain("art's Project Settings set Source Control to Manual");
    expect(state.applyPulledChanges).not.toHaveBeenCalled();
    expect(await storage.readText("assets/Rock.texture.hasset")).toBe("R");
    expect(service.getSnapshot().branch).toBe("main");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("says which switched files could not be reloaded, stays open on Escape, and finishes when Retry loads them in the write queue", async () => {
    const { service, remote } = await integratedSync({ files: { "project.json": projectJsonWith() } });
    remote.commit({ "assets/Rock.texture.hasset": "R-art" }, "Art", "art");
    state.sync = service;
    const failure = reloadFailure(["assets/Rock.texture.hasset"]);
    const retried: boolean[] = [];
    state.applyPulledChanges.mockResolvedValueOnce(failure).mockImplementationOnce(async () => {
      retried.push(state.writing);
      return null;
    });
    const onDone = renderFlow("art");
    await act(async () => {
      fireEvent.click(await screen.findByTestId("source-control-switch-confirm-action"));
    });
    const failed = await screen.findByTestId("source-control-switch-reload-failed");
    expect(failed.textContent).toContain("Switched to art, but 1 file could not be reloaded.");
    expect([...failed.querySelector("li")!.children].map((part) => part.textContent)).toEqual(["assets/Rock.texture.hasset", "could not be read: Storage unavailable"]);
    expect(failed.textContent).toContain("open documents may show their old content, so documents stay read-only and nothing is saved over the new files.");
    expect(service.getSnapshot().branch).toBe("art");
    fireEvent.keyDown(failed, { key: "Escape" });
    expect(screen.getByTestId("source-control-switch-reload-failed")).toBeTruthy();
    expect(failure.release).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByTestId("source-control-switch-reload-failed-retry"));
    });
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(state.applyPulledChanges).toHaveBeenLastCalledWith(["assets/Rock.texture.hasset"], failure);
    expect(retried).toEqual([true]);
    expect(failure.release).toHaveBeenCalled();
  });

  it("is refused while documents are read-only", async () => {
    const { service } = await integratedSync({ files: { "project.json": projectJsonWith() } });
    state.sync = service;
    state.lock = { readOnly: true, reason: "Read-only while Play runs", revision: 1 };
    renderFlow("art");
    const blocked = await screen.findByTestId("source-control-switch-blocked");
    expect(blocked.textContent).toContain("Cannot Switch Branch Now");
    expect(blocked.textContent).toContain("Read-only while Play runs");
    expect(screen.queryByTestId("source-control-switch-confirm")).toBeNull();
  });
});

describe("New Branch", () => {
  it("refuses names that are invalid or taken here or on the remote, then starts the branch at HEAD and checks it out", async () => {
    const { service, remote, storage } = await integratedSync();
    remote.commit({ "assets/Rock.texture.hasset": "R-art" }, "Art", "art");
    state.sync = service;
    await storage.writeText("assets/Forest.scene.hasset", "F2");
    await service.refreshStatus();
    const head = service.getSnapshot().head;
    const onDone = vi.fn();
    render(<NewBranchDialog onDone={onDone} />);
    const name = screen.getByTestId("source-control-new-branch-name");
    const create = screen.getByTestId("source-control-new-branch-create") as HTMLButtonElement;
    const reason = () => screen.getByTestId("source-control-new-branch-reason").textContent;
    expect(create.disabled).toBe(true);
    fireEvent.change(name, { target: { value: "bad name" } });
    expect(reason()).toContain("no spaces");
    // Both lists are read when the dialog opens.
    fireEvent.change(name, { target: { value: "main" } });
    await waitFor(() => expect(reason()).toBe("There is already a branch named main."));
    fireEvent.change(name, { target: { value: "art" } });
    await waitFor(() => expect(reason()).toBe("The remote already has a branch named art. Switch to it instead."));

    fireEvent.change(name, { target: { value: "feature/bridge" } });
    expect(screen.queryByTestId("source-control-new-branch-reason")).toBeNull();
    await act(async () => {
      fireEvent.click(create);
    });
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    // HEAD's commit, with the uncommitted change still there.
    expect(service.getSnapshot()).toMatchObject({ branch: "feature/bridge", head });
    expect(service.getSnapshot().rows.map((row) => row.id)).toEqual(["assets/Forest.scene.hasset"]);
    expect(await service.localBranches()).toEqual(["feature/bridge", "main"]);
  });

  it("is refused while a pull holds the documents, saying why, so Apply And Finish Pull never pulls a new branch", async () => {
    const { service } = await integratedSync();
    state.sync = service;
    state.lock = { readOnly: true, reason: "Read-only while pulling", revision: 1 };
    const onDone = vi.fn();
    render(<NewBranchDialog onDone={onDone} />);
    fireEvent.change(screen.getByTestId("source-control-new-branch-name"), { target: { value: "feature/bridge" } });
    expect(screen.getByTestId("source-control-new-branch-reason").textContent).toBe("Read-only while pulling. Create the branch once that has finished.");
    const create = screen.getByTestId("source-control-new-branch-create") as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    await act(async () => {
      fireEvent.submit(create.closest("form")!);
    });
    expect(service.getSnapshot().branch).toBe("main");
    expect(await service.localBranches()).toEqual(["main"]);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("checks again on Create Branch, so a pull that took the documents since the dialog last drew still refuses it", async () => {
    const { service } = await integratedSync();
    state.sync = service;
    const onDone = vi.fn();
    render(<NewBranchDialog onDone={onDone} />);
    fireEvent.change(screen.getByTestId("source-control-new-branch-name"), { target: { value: "feature/bridge" } });
    const create = screen.getByTestId("source-control-new-branch-create") as HTMLButtonElement;
    expect(create.disabled).toBe(false);
    // The hold starts in the same moment as the click, before the dialog hears of it.
    state.lock = { readOnly: true, reason: "Read-only while pulling", revision: 1 };
    await act(async () => {
      fireEvent.click(create);
    });
    expect(service.getSnapshot().branch).toBe("main");
    expect(await service.localBranches()).toEqual(["main"]);
    expect(onDone).not.toHaveBeenCalled();
  });
});
