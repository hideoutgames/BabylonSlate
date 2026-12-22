import { useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { err, ok } from "@haptic/core";
import { FakeLockProvider, tokenCredential } from "@haptic/source-control";
import { FakeGitHost } from "@haptic/source-control/fake-host";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { MANUAL_SOURCE_CONTROL, signedInHosts } from "../testing/source-control-hosts";
import { SourceControlService } from "../services/source-control-service";
import { LocksPanelContents } from "./locks-panel";

/** The panel as the dock mounts it: re-rendered whenever the service changes. */
function LiveLocks({ service }: { service: SourceControlService }) {
  const [, setTick] = useState(0);
  useEffect(() => service.subscribe(() => setTick((tick) => tick + 1)), [service]);
  return <LocksPanelContents sourceControl={service} />;
}

const enabled = MANUAL_SOURCE_CONTROL;

async function serviceWithLocks(): Promise<SourceControlService> {
  const service = new SourceControlService();
  const fake = new FakeLockProvider({ selfName: "Ada" });
  fake.addTheirs("assets/theirs.hasset", "Bob");
  await service.configure({
    settings: enabled,
    projectKey: "proj",
    platform: "electron",
    testMode: true,
    hosts: await signedInHosts(),
    fake,
  });
  await service.onEdit("assets/mine.hasset");
  await service.refresh();
  return service;
}

describe("LocksPanelContents", () => {
  it("requires confirmation before force unlocking another person's asset", async () => {
    const service = await serviceWithLocks();
    try {
      render(<LocksPanelContents sourceControl={service} />);
      fireEvent.click(screen.getByTestId("locks-force-unlock-assets/theirs.hasset"));
      expect(screen.getByTestId("locks-force-unlock-confirm")).toBeTruthy();
      expect(service.lockForPath("assets/theirs.hasset")).toBeTruthy();
      await act(async () => {
        fireEvent.click(screen.getByTestId("locks-force-unlock-confirm-action"));
      });
      expect(service.lockForPath("assets/theirs.hasset")).toBeUndefined();
    } finally {
      service.dispose();
    }
  });
  afterEach(() => {
    cleanup();
  });

  it("lists locks and confirms Release All My Locks", async () => {
    const service = await serviceWithLocks();
    const { rerender } = render(<LocksPanelContents sourceControl={service} />);
    expect(screen.getByTestId("locks-panel")).toBeTruthy();
    expect(screen.getByTestId("locks-release-all").textContent).toContain(
      "Release All My Locks",
    );
    expect(screen.getByTestId("locks-release-all").textContent).toContain("(1)");
    // Ours first, then everyone else's, each under its heading with its count.
    const own = screen.getByRole("region", { name: "Your Locks" });
    const others = screen.getByRole("region", { name: "Locked by Others" });
    expect(within(own).getByTestId("locks-row-assets/mine.hasset").textContent).toContain("Ada");
    expect(within(others).getByTestId("locks-row-assets/theirs.hasset").textContent).toContain("Bob");
    expect(within(own).queryByTestId("locks-row-assets/theirs.hasset")).toBeNull();
    fireEvent.click(screen.getByTestId("locks-release-all"));
    expect(screen.getByTestId("locks-release-all-confirm")).toBeTruthy();
    expect(screen.getByText("Unpushed work becomes editable by others.")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByTestId("locks-release-all-confirm-action"));
    });
    rerender(<LocksPanelContents sourceControl={service} />);
    expect(service.heldCount).toBe(0);
    // Nothing left to release.
    expect(screen.queryByTestId("locks-release-all")).toBeNull();
    expect(screen.queryByRole("region", { name: "Your Locks" })).toBeNull();
    service.dispose();
  });

  it("names a locked asset as Changes does, by its name and folder", async () => {
    const service = await serviceWithLocks();
    try {
      render(<LocksPanelContents sourceControl={service} lookup={(path) => (path === "assets/mine.hasset" ? { name: "Forest", type: "Scene", blobPaths: [] } : null)} />);
      const row = screen.getByTestId("locks-row-assets/mine.hasset");
      expect(row.textContent).toContain("ForestAssets");
      expect(row.getAttribute("title")).toBe("assets/mine.hasset");
    } finally {
      service.dispose();
    }
  });

  it("shows Pushed and Not Pushed on our locks and releases only the pushed ones", async () => {
    const host = new FakeGitHost();
    const storage = new MemoryStorageAdapter();
    await storage.openDocumentsProject("game");
    await storage.writeBinary("assets/mine.hasset", new Uint8Array([1, 2, 3]));
    await storage.writeBinary("assets/edited.hasset", new Uint8Array([4]));
    // `git hash-object` of the bytes 01 02 03.
    host.remoteBlobs.set("assets/mine.hasset", "aed2973e4b8a7ff1b30ff5c4751e5a2b38989e74");
    host.remoteBlobs.set("assets/edited.hasset", "aed2973e4b8a7ff1b30ff5c4751e5a2b38989e74");
    const fake = new FakeLockProvider({ selfName: "Ada" });
    fake.addTheirs("assets/theirs.hasset", "Bob");
    const service = new SourceControlService();
    service.pausePolling();
    try {
      await storage.writeBinary("assets/unsaved.hasset", new Uint8Array([1, 2, 3]));
      host.remoteBlobs.set("assets/unsaved.hasset", "aed2973e4b8a7ff1b30ff5c4751e5a2b38989e74");
      await service.configure({
        settings: MANUAL_SOURCE_CONTROL, projectKey: "proj", platform: "electron", testMode: true,
        hosts: await signedInHosts(host.http), fake, storage, isPathDirty: (path) => path === "assets/unsaved.hasset",
      });
      await service.onEdit("assets/mine.hasset");
      await service.onEdit("assets/edited.hasset");
      await service.onEdit("assets/unsaved.hasset");
      await service.refresh();
      render(<LiveLocks service={service} />);
      // The unsaved document's file is pushed, but its lock stays, so it is not counted.
      await waitFor(() => expect(screen.getByTestId("locks-release-pushed").textContent).toBe("Release Pushed Locks (1)"));
      expect(screen.getByTestId("locks-pushed-assets/unsaved.hasset").textContent).toBe("Pushed");
      expect(screen.getByTestId("locks-pushed-assets/mine.hasset").textContent).toBe("Pushed");
      expect(screen.getByTestId("locks-pushed-assets/edited.hasset").textContent).toBe("Not Pushed");
      expect(screen.queryByTestId("locks-pushed-assets/theirs.hasset")).toBeNull();
      expect(screen.getByTestId("locks-release-all").textContent).toBe("Release All My Locks (3)");
      await act(async () => {
        fireEvent.click(screen.getByTestId("locks-release-pushed"));
      });
      await waitFor(() => expect(screen.queryByTestId("locks-row-assets/mine.hasset")).toBeNull());
      expect(fake.snapshot().map((lock) => lock.path).sort()).toEqual(["assets/edited.hasset", "assets/theirs.hasset", "assets/unsaved.hasset"]);
    } finally {
      service.dispose();
    }
  });

  it("offers no Release Pushed Locks on a host without an API Haptic uses", async () => {
    const service = new SourceControlService();
    service.pausePolling();
    try {
      await service.configure({
        settings: { ...MANUAL_SOURCE_CONTROL, repositoryUrl: "https://gitea.example.com/team/game.git" },
        projectKey: "proj", platform: "electron", testMode: true,
        hosts: await signedInHosts(null, tokenCredential("https://gitea.example.com", "t", "token")),
        fake: new FakeLockProvider(),
      });
      await service.onEdit("assets/mine.hasset");
      render(<LiveLocks service={service} />);
      expect(screen.getByTestId("locks-release-all").textContent).toBe("Release All My Locks (1)");
      expect(screen.queryByTestId("locks-release-pushed")).toBeNull();
      expect(screen.queryByTestId("locks-pushed-assets/mine.hasset")).toBeNull();
    } finally {
      service.dispose();
    }
  });

  it("ages each lock on refresh even when the lock itself is unchanged", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-15T12:00:00Z"));
    const fake = new FakeLockProvider();
    fake.addTheirs("assets/theirs.hasset", "Bob", "2026-08-15T12:00:00Z");
    const service = new SourceControlService();
    service.pausePolling();
    try {
      await service.configure({ settings: MANUAL_SOURCE_CONTROL, projectKey: "proj", platform: "electron", testMode: true, hosts: await signedInHosts(), fake });
      await service.refresh();
      render(<LiveLocks service={service} />);
      expect(screen.getByTestId("locks-row-assets/theirs.hasset").textContent).toContain("Bob, Just Now");
      vi.setSystemTime(new Date("2026-08-15T12:05:00Z"));
      await act(() => service.refresh());
      expect(screen.getByTestId("locks-row-assets/theirs.hasset").textContent).toContain("Bob, 5 Min Ago");
    } finally {
      service.dispose();
      vi.useRealTimers();
    }
  });

  it("says the host does not support file locking instead of showing a lock error", async () => {
    const fake = new FakeLockProvider();
    vi.spyOn(fake, "verify").mockResolvedValue(err({ kind: "unsupported", message: "Not Found", status: 404 }));
    const service = new SourceControlService();
    service.pausePolling();
    try {
      await service.configure({ settings: MANUAL_SOURCE_CONTROL, projectKey: "proj", platform: "electron", testMode: true, hosts: await signedInHosts(), fake });
      await service.refresh();
      render(<LiveLocks service={service} />);
      expect(screen.getByTestId("locks-unsupported").textContent).toBe("This Host Does Not Support File Locking.");
      expect(screen.queryByText("Could Not Refresh Locks")).toBeNull();
      expect(screen.queryByTestId("locks-release-all")).toBeNull();
    } finally {
      service.dispose();
    }
  });

  it("names the branch of an own lock left on the branch the working copy moved off, and releases it there", async () => {
    // A host that scopes locks by ref: Hero was locked on main, and the working copy is on feature now.
    const fake = new FakeLockProvider({ selfName: "Ada" });
    const hero = { id: "hero-lock", path: "assets/hero.hasset", ownerName: "Ada", lockedAt: "", ours: true };
    let heldOnMain = true;
    vi.spyOn(fake, "verify").mockImplementation(async (options) => ok({ ours: options?.branch === "main" && heldOnMain ? [hero] : [], theirs: [] }));
    const unlock = vi.spyOn(fake, "unlock").mockImplementation(async (_id, options) => {
      if (options?.branch === "main") heldOnMain = false;
      return ok(undefined);
    });
    const service = new SourceControlService();
    service.pausePolling();
    try {
      await service.configure({ settings: { ...MANUAL_SOURCE_CONTROL, mode: "integrated" }, projectKey: "proj", platform: "electron", testMode: true, hosts: await signedInHosts(), fake });
      service.setCheckedOutBranch("main");
      await service.refresh();
      service.setCheckedOutBranch("feature");
      await service.refresh();
      render(<LiveLocks service={service} />);
      expect(screen.getByTestId("locks-row-main:assets/hero.hasset").textContent).toContain("Ada, Unknown Age, on main");
      await act(async () => {
        fireEvent.click(screen.getByTestId("locks-release-main:assets/hero.hasset"));
      });
      expect(unlock).toHaveBeenCalledWith("hero-lock", { branch: "main" });
      await waitFor(() => expect(screen.queryByTestId("locks-row-main:assets/hero.hasset")).toBeNull());
    } finally {
      service.dispose();
    }
  });
});
