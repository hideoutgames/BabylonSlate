import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PulledReloadFailure, SaveAllOutcome } from "../context/document-context-types";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SourceControlSyncService } from "../services/source-control-sync";
import type { OpenDocument } from "../services/document-service";
import { integratedSync } from "../testing/integrated-sync";
import { SourceControlActionsProvider, useSourceControlActions, type SourceControlActions } from "./source-control-actions";
import SourceControlPullFlow from "./source-control-pull-flow";

const state = vi.hoisted(() => ({
  sync: null as SourceControlSyncService | null,
  dirty: [] as OpenDocument[],
  saveAll: vi.fn(async (): Promise<SaveAllOutcome> => "saved"),
  reloadDocs: vi.fn<(paths: string[]) => Promise<string[] | null>>(async () => []),
  applyPulledChanges: vi.fn<(paths: readonly string[], hold?: { release: () => void }) => Promise<PulledReloadFailure | null>>(async () => null),
  lockAuthoring: vi.fn<(reason: string) => () => void>(() => () => {}),
  withProjectWrites: null as (<T>(work: () => Promise<T>) => Promise<T>) | null,
  writes: 0,
  lock: null as { readOnly: true; reason: string; revision: number } | null,
  closeProject: vi.fn(async () => ({ outcome: "closed" as const })),
}));

const headers: Record<string, { name: string; type: string; chunks: [] }> = {
  "assets/Forest.scene.hasset": { name: "Forest", type: "Scene", chunks: [] },
  "assets/Rock.texture.hasset": { name: "Rock", type: "Texture", chunks: [] },
  "assets/Mover.code.hasset": { name: "Mover", type: "Code", chunks: [] },
};

vi.mock("../context/document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => ({
    ...(state.sync ? { sourceControlSync: state.sync } : {}),
    dirtyDocuments: state.dirty,
    projectDirty: false,
    assetRegistry: { getByPath: (path: string) => (headers[path] ? { path, header: headers[path] } : undefined) } as never,
    saveAll: state.saveAll,
    confirmExternalChangeReloadDocs: state.reloadDocs,
    applyPulledChanges: state.applyPulledChanges,
    lockAuthoring: state.lockAuthoring,
    closeProject: state.closeProject,
    ...(state.lock ? { getAuthoringLock: () => state.lock! } : {}),
    withProjectWrites: async <T,>(work: () => Promise<T>) => {
      state.writes += 1;
      return state.withProjectWrites ? state.withProjectWrites(work) : work();
    },
  })),
);

afterEach(() => {
  cleanup();
  state.sync = null;
  state.dirty = [];
  state.saveAll.mockClear();
  state.reloadDocs.mockClear();
  state.applyPulledChanges.mockReset();
  state.lockAuthoring.mockReset();
  state.lockAuthoring.mockImplementation(() => () => {});
  state.withProjectWrites = null;
  state.writes = 0;
  state.lock = null;
  state.closeProject.mockClear();
});

/** What the reload reports when the files it names could not be loaded. */
function reloadFailure(paths: string[], message: string | null = null) {
  const files = paths.map((path) => ({ path, reason: message ? `was not loaded because the reload stopped: ${message}` : "could not be read: Storage unavailable" }));
  return { files, message, lock: { readOnly: true as const, reason: "Read-only until the changed files are reloaded", revision: 2 }, release: vi.fn() };
}

const dirtyForest: OpenDocument = {
  id: "scene:assets/Forest.scene.hasset",
  ref: { kind: "scene", path: "assets/Forest.scene.hasset", label: "Forest" },
  content: {},
  layout: null,
  dirty: true,
};

describe("Pull", () => {
  it("saves unsaved documents first, confirms, fast-forwards in the write queue and reloads what it wrote", async () => {
    const { service, remote, storage } = await integratedSync();
    state.sync = service;
    state.dirty = [dirtyForest];
    remote.commit({ "assets/Rock.texture.hasset": "R2" }, "Teammate");
    await service.fetch();
    const onDone = vi.fn();
    render(<SourceControlPullFlow onDone={onDone} />);
    expect(screen.getByTestId("source-control-pull-unsaved").textContent).toContain("Forest");
    await act(async () => {
      fireEvent.click(screen.getByTestId("source-control-pull-save"));
    });
    expect(state.saveAll).toHaveBeenCalledTimes(1);
    const confirm = await screen.findByTestId("source-control-pull-confirm");
    expect(confirm.textContent).toContain("Pull 1 Commit From main?");
    expect(confirm.textContent).toContain("It cannot be undone.");
    expect(await storage.readText("assets/Rock.texture.hasset")).toBe("R");
    await act(async () => {
      fireEvent.click(screen.getByTestId("source-control-pull-confirm-action"));
    });
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(state.writes).toBe(1);
    expect(await storage.readText("assets/Rock.texture.hasset")).toBe("R2");
    expect(state.applyPulledChanges).toHaveBeenCalledWith(["assets/Rock.texture.hasset"], expect.objectContaining({ release: expect.any(Function) }));
  });

  it("stays on the unsaved step when Save All leaves documents someone else has locked, for Save Failed to resolve", async () => {
    const { service, remote } = await integratedSync();
    state.sync = service;
    state.dirty = [dirtyForest];
    state.saveAll.mockResolvedValueOnce("locked");
    remote.commit({ "assets/Rock.texture.hasset": "R2" }, "Teammate");
    await service.fetch();
    const onDone = vi.fn();
    render(<SourceControlPullFlow onDone={onDone} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId("source-control-pull-save"));
    });
    expect(state.saveAll).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("source-control-pull-unsaved").textContent).toContain("Forest");
    expect(screen.queryByTestId("source-control-pull-confirm")).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("says why Save All or Discard failed on the unsaved step, and goes on once one works", async () => {
    const { service, remote } = await integratedSync();
    state.sync = service;
    state.dirty = [dirtyForest];
    remote.commit({ "assets/Rock.texture.hasset": "R2" }, "Teammate");
    await service.fetch();
    const onDone = vi.fn();
    render(<SourceControlPullFlow onDone={onDone} />);
    const press = (testId: string) => act(async () => {
      fireEvent.click(screen.getByTestId(testId));
    });
    const error = () => screen.queryByTestId("source-control-pull-unsaved-error")?.textContent;
    expect(error()).toBeUndefined();

    state.saveAll.mockRejectedValueOnce(new Error("The disk is full."));
    await press("source-control-pull-save");
    expect(error()).toBe("Your changes could not be saved: The disk is full.");
    // The file could not be read, so its edits are still there: nothing may be pulled over them.
    state.reloadDocs.mockResolvedValueOnce([dirtyForest.ref.path]);
    await press("source-control-pull-discard");
    expect(error()).toBe("Your changes could not be discarded: Forest could not be read from disk.");
    // A bake held the documents while they were read, and has ended.
    state.reloadDocs.mockResolvedValueOnce(null);
    await press("source-control-pull-discard");
    expect(error()).toBe("Your changes could not be discarded: Documents were read-only for a moment. Try again.");
    expect(screen.queryByTestId("source-control-pull-confirm")).toBeNull();
    expect(onDone).not.toHaveBeenCalled();

    await press("source-control-pull-discard");
    expect(await screen.findByTestId("source-control-pull-confirm")).toBeTruthy();
  });

  it("holds the documents read-only behind a Pulling step until the pulled files are reloaded, in the same write-queue turn", async () => {
    const { service, remote, port } = await integratedSync();
    state.sync = service;
    remote.commit({ "assets/Rock.texture.hasset": "R2" }, "Teammate");
    await service.fetch();
    const events: string[] = [];
    let writing = false;
    state.lockAuthoring.mockImplementation((reason: string) => {
      events.push(`lock: ${reason}`);
      // As the document service's: a repeated release is harmless.
      let held = true;
      return () => {
        if (held) events.push("release");
        held = false;
      };
    });
    state.withProjectWrites = async <T,>(work: () => Promise<T>) => {
      writing = true;
      try {
        return await work();
      } finally {
        writing = false;
      }
    };
    state.applyPulledChanges.mockImplementation(async (paths, hold) => {
      events.push(`reload ${paths.join(", ")}${writing ? " in the write queue" : ""}`);
      hold?.release();
      return null;
    });
    let finishPull!: () => void;
    const pulled = new Promise<void>((resolve) => { finishPull = resolve; });
    const original = port.pull.bind(port);
    vi.spyOn(port, "pull").mockImplementation(async (input) => {
      await pulled;
      return original(input);
    });
    const onDone = vi.fn();
    render(<SourceControlPullFlow onDone={onDone} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId("source-control-pull-confirm-action"));
    });
    expect((await screen.findByTestId("source-control-pull-running")).textContent).toContain("Pulling");
    expect(events).toEqual(["lock: Read-only while pulling"]);
    await act(async () => {
      finishPull();
    });
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(events).toEqual(["lock: Read-only while pulling", "reload assets/Rock.texture.hasset in the write queue", "release"]);
  });

  it("says which pulled files could not be reloaded and why, keeps them held through a failed Retry, and offers Close Project", async () => {
    const { service, remote, storage } = await integratedSync();
    state.sync = service;
    remote.commit({ "assets/Rock.texture.hasset": "R2", "assets/Forest.scene.hasset": "F2" }, "Teammate");
    const first = reloadFailure(["assets/Forest.scene.hasset", "assets/Rock.texture.hasset"], "The project could not be read.");
    const second = reloadFailure(["assets/Rock.texture.hasset"]);
    state.applyPulledChanges.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const onDone = vi.fn();
    render(<SourceControlPullFlow onDone={onDone} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId("source-control-pull-confirm-action"));
    });
    const failed = await screen.findByTestId("source-control-pull-reload-failed");
    expect(failed.textContent).toContain("Pulled from main, but 2 files could not be reloaded. The project could not be read.");
    // Each file with why it was left out.
    expect([...failed.querySelectorAll("li")].map((item) => [...item.children].map((part) => part.textContent))).toEqual([
      ["assets/Forest.scene.hasset", "was not loaded because the reload stopped: The project could not be read."],
      ["assets/Rock.texture.hasset", "was not loaded because the reload stopped: The project could not be read."],
    ]);
    // The pull went through.
    expect(await storage.readText("assets/Rock.texture.hasset")).toBe("R2");

    await act(async () => {
      fireEvent.click(screen.getByTestId("source-control-pull-reload-failed-retry"));
    });
    expect(state.applyPulledChanges).toHaveBeenLastCalledWith(["assets/Forest.scene.hasset", "assets/Rock.texture.hasset"], first);
    const again = screen.getByTestId("source-control-pull-reload-failed");
    expect(again.textContent).toContain("Pulled from main, but 1 file could not be reloaded.");
    expect([...again.querySelectorAll("li")].map((item) => [...item.children].map((part) => part.textContent))).toEqual([
      ["assets/Rock.texture.hasset", "could not be read: Storage unavailable"],
    ]);
    expect(second.release).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByTestId("source-control-pull-reload-failed-close-project"));
    });
    // Released first: the close refuses while documents are read-only.
    expect(second.release).toHaveBeenCalled();
    expect(state.closeProject).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalled();
  });

  it("refuses to start while Play holds the documents, naming why", async () => {
    const { service, remote, storage } = await integratedSync();
    state.sync = service;
    state.lock = { readOnly: true, reason: "Stop Play to edit.", revision: 1 };
    remote.commit({ "assets/Rock.texture.hasset": "R2" }, "Teammate");
    render(<SourceControlPullFlow onDone={() => {}} />);
    expect(screen.getByTestId("source-control-pull-blocked").textContent).toContain("Stop Play to edit.");
    expect(screen.queryByTestId("source-control-pull-confirm")).toBeNull();
    expect(await storage.readText("assets/Rock.texture.hasset")).toBe("R");
  });

  it("discards unsaved documents by reloading them from disk", async () => {
    const { service } = await integratedSync();
    state.sync = service;
    state.dirty = [dirtyForest];
    render(<SourceControlPullFlow onDone={() => {}} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId("source-control-pull-discard"));
    });
    expect(state.reloadDocs).toHaveBeenCalledWith(["assets/Forest.scene.hasset"]);
    expect(state.saveAll).not.toHaveBeenCalled();
    expect(await screen.findByTestId("source-control-pull-confirm")).toBeTruthy();
  });

  it("asks for a version of every asset changed on both sides, and applies only once each has one", async () => {
    const { service, remote, storage } = await integratedSync();
    state.sync = service;
    remote.commit({ "assets/Rock.texture.hasset": "R-theirs", "assets/Forest.scene.hasset": "F-theirs" }, "Teammate");
    await storage.writeText("assets/Rock.texture.hasset", "R-mine");
    await storage.writeText("assets/Forest.scene.hasset", "F-mine");
    const onDone = vi.fn();
    render(<SourceControlPullFlow onDone={onDone} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId("source-control-pull-confirm-action"));
    });
    const dialog = await screen.findByTestId("source-control-pull-conflicts");
    expect(dialog.textContent).toContain("2 assets changed here and on main");
    const apply = screen.getByTestId("source-control-pull-conflicts-apply");
    expect(apply.hasAttribute("disabled")).toBe(true);
    expect(screen.getByTestId("source-control-pull-conflicts-reason").textContent).toBe("Choose a version for Forest.");
    fireEvent.click(screen.getByTestId("source-control-conflict-mine-assets/Forest.scene.hasset"));
    expect(screen.getByTestId("source-control-pull-conflicts-reason").textContent).toBe("Choose a version for Rock.");
    fireEvent.click(screen.getByTestId("source-control-conflict-theirs-assets/Rock.texture.hasset"));
    expect(apply.hasAttribute("disabled")).toBe(false);
    // Nothing changed while the choices were made.
    expect(await storage.readText("assets/Rock.texture.hasset")).toBe("R-mine");
    await act(async () => {
      fireEvent.click(apply);
    });
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(await storage.readText("assets/Rock.texture.hasset")).toBe("R-theirs");
    expect(await storage.readText("assets/Forest.scene.hasset")).toBe("F-mine");
    expect(state.applyPulledChanges).toHaveBeenCalledWith(["assets/Rock.texture.hasset"], expect.objectContaining({ release: expect.any(Function) }));
    // Kept: Forest is still an uncommitted change.
    expect(service.getSnapshot().rows.map((row) => row.name)).toEqual(["Forest"]);
  });

  it("asks once for a Code asset whose source alone changed on both sides, and applies the choice to the source", async () => {
    const { service, remote, storage } = await integratedSync({ files: { "assets/Mover.code.hasset": "M", "assets/Mover.ts": "export {};" } });
    state.sync = service;
    remote.commit({ "assets/Mover.ts": "export const theirs = 1;" }, "Teammate");
    await storage.writeText("assets/Mover.ts", "export const mine = 1;");
    const onDone = vi.fn();
    render(<SourceControlPullFlow onDone={onDone} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId("source-control-pull-confirm-action"));
    });
    await screen.findByTestId("source-control-pull-conflicts");
    expect(screen.getByTestId("source-control-pull-conflicts-reason").textContent).toBe("Choose a version for Mover.");
    fireEvent.click(screen.getByTestId("source-control-conflict-theirs-assets/Mover.code.hasset"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("source-control-pull-conflicts-apply"));
    });
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(await storage.readText("assets/Mover.ts")).toBe("export const theirs = 1;");
  });

  it("compares a conflicting asset's incoming version with the working copy, keeping the pull's choices and hold", async () => {
    const { service, remote, storage } = await integratedSync();
    state.sync = service;
    remote.commit({ "assets/Rock.texture.hasset": "R-theirs", "assets/Forest.scene.hasset": "F-theirs" }, "Teammate");
    await storage.writeText("assets/Rock.texture.hasset", "R-mine");
    await storage.writeText("assets/Forest.scene.hasset", "F-mine");
    const release = vi.fn();
    state.lockAuthoring.mockImplementation(() => release);
    const onCompare = vi.fn();
    const onDone = vi.fn();
    render(<SourceControlPullFlow onDone={onDone} onCompare={onCompare} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId("source-control-pull-confirm-action"));
    });
    await screen.findByTestId("source-control-pull-conflicts");
    fireEvent.click(screen.getByTestId("source-control-conflict-mine-assets/Forest.scene.hasset"));
    fireEvent.click(screen.getByTestId("source-control-conflict-compare-assets/Rock.texture.hasset"));
    expect(onCompare).toHaveBeenCalledWith({
      path: "assets/Rock.texture.hasset",
      name: "Rock",
      type: "Texture",
      base: { kind: "remote" },
      compare: { kind: "working" },
    });
    // The incoming version is the remote branch the pull fetched.
    expect(service.getSnapshot().remoteHead).toBe(remote.branches.get("main"));
    const comparing = await screen.findByTestId("source-control-pull-comparing");
    expect(comparing.textContent).toContain("Comparing Rock with main");
    await waitFor(() => expect(screen.queryByTestId("source-control-pull-conflicts")).toBeNull());
    expect(release).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("source-control-pull-comparing-back"));
    await screen.findByTestId("source-control-pull-conflicts");
    // Forest keeps its choice; Rock still needs one.
    expect(screen.getByTestId("source-control-pull-conflicts-reason").textContent).toBe("Choose a version for Rock.");
  });

  it("ignores another Pull, Switch Branch or Revert while Pull Conflicts compares, keeping its choices and hold", async () => {
    const { service, remote, storage } = await integratedSync();
    state.sync = service;
    remote.commit({ "assets/Rock.texture.hasset": "R-theirs", "assets/Forest.scene.hasset": "F-theirs" }, "Teammate");
    remote.commit({ "assets/Rock.texture.hasset": "R-art" }, "Art", "art");
    await storage.writeText("assets/Rock.texture.hasset", "R-mine");
    await storage.writeText("assets/Forest.scene.hasset", "F-mine");
    const release = vi.fn();
    state.lockAuthoring.mockImplementation(() => release);
    let actions!: SourceControlActions;
    function Probe() {
      actions = useSourceControlActions();
      return null;
    }
    render(
      <SourceControlActionsProvider>
        <Probe />
      </SourceControlActionsProvider>,
    );
    act(() => actions.requestPull());
    const confirm = await screen.findByTestId("source-control-pull-confirm-action");
    await act(async () => {
      fireEvent.click(confirm);
    });
    await screen.findByTestId("source-control-pull-conflicts");
    fireEvent.click(screen.getByTestId("source-control-conflict-mine-assets/Forest.scene.hasset"));
    fireEvent.click(screen.getByTestId("source-control-conflict-compare-assets/Rock.texture.hasset"));
    await screen.findByTestId("source-control-pull-comparing");

    // The status bar's Pull, a branch menu and the Diff window's Revert Asset stay reachable beside the non-modal step.
    act(() => actions.requestPull());
    act(() => actions.requestSwitchBranch("art"));
    act(() => actions.requestRevert({ path: "assets/Forest.scene.hasset", name: "Forest", ref: { kind: "head" } }));
    await act(async () => {
      await Promise.all([import("./source-control-branch-flow"), import("./source-control-revert-flow")]);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.getByTestId("source-control-pull-comparing")).toBeTruthy();
    expect(screen.queryByTestId("source-control-pull-confirm")).toBeNull();
    expect(screen.queryByTestId("source-control-switch-confirm")).toBeNull();
    expect(screen.queryByTestId("source-control-revert-confirm")).toBeNull();
    expect(release).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("source-control-pull-comparing-back"));
    await screen.findByTestId("source-control-pull-conflicts");
    // Forest keeps its choice.
    expect(screen.getByTestId("source-control-pull-conflicts-reason").textContent).toBe("Choose a version for Rock.");
  });

  it("changes nothing when the pull is cancelled at its conflicts", async () => {
    const { service, remote, storage } = await integratedSync();
    state.sync = service;
    remote.commit({ "assets/Rock.texture.hasset": "R-theirs" }, "Teammate");
    await storage.writeText("assets/Rock.texture.hasset", "R-mine");
    const onDone = vi.fn();
    render(<SourceControlPullFlow onDone={onDone} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId("source-control-pull-confirm-action"));
    });
    fireEvent.click(await screen.findByTestId("source-control-pull-conflicts-cancel"));
    expect(onDone).toHaveBeenCalled();
    expect(await storage.readText("assets/Rock.texture.hasset")).toBe("R-mine");
    expect(state.applyPulledChanges).not.toHaveBeenCalled();
  });
});
