import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SOURCE_CONTROL_PROJECT_SETTINGS, type ProjectStorage } from "@haptic/core";
import type { FileTransferRequest, HttpRequest } from "@haptic/source-control";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { MemorySecrets } from "@haptic/source-control/fake-host";
import { projectJsonWith } from "../testing/integrated-sync";
import { guardProjectStorage, ProjectWriteAdmission, withExclusiveWriter } from "./project-write-admission";
import { SourceControlAccounts, sourceControlAccounts } from "./source-control-accounts";
import { SourceControlSyncService } from "./source-control-sync";
import { cloneIntoFolder, monitoredFiles, monitoredHttp, syncPortFactory, testRemote } from "./source-control-sync-port";

vi.mock("./source-control-accounts", async (importOriginal) => ({ ...(await importOriginal<object>()), sourceControlAccounts: vi.fn() }));

describe("monitoredHttp", () => {
  it("counts the bytes each request sends and receives", async () => {
    const bytes = vi.fn();
    const http = vi.fn(async (request: HttpRequest) =>
      request.responseType === "binary" ? { status: 200, bodyText: "", bodyBytes: new Uint8Array(1000) } : { status: 200, bodyText: "héllo" });
    const monitored = monitoredHttp(http, { bytes });
    await monitored({ method: "POST", url: "https://git.example.com/a", headers: {}, body: new Uint8Array(300), responseType: "binary" });
    await monitored({ method: "GET", url: "https://git.example.com/b", headers: {} });
    expect(bytes.mock.calls).toEqual([[1300], [6]]);
  });
});

describe("monitoredFiles", () => {
  it("counts a streamed object's bytes as it moves, once each, whatever the transfer reports last", async () => {
    const bytes = vi.fn();
    const seen: number[] = [];
    const files = vi.fn(async (request: FileTransferRequest) => {
      for (const progress of [100, 100, 700]) request.onProgress?.(progress);
      return { status: 200, bytes: 1000, sha256: "" };
    });
    const monitored = monitoredFiles(files, { bytes });
    expect(await monitored({ method: "GET", url: "https://lfs.example/a", headers: {}, path: "assets/.blobs/a", onProgress: (progress) => seen.push(progress) }))
      .toEqual({ status: 200, bytes: 1000, sha256: "" });
    expect(bytes.mock.calls).toEqual([[100], [600], [300]]);
    // The caller's own progress still arrives.
    expect(seen).toEqual([100, 100, 700]);
  });
});

describe("syncPortFactory.author", () => {
  it("names the signed-in GitLab user offline, when their token could no longer be refreshed", async () => {
    const http = vi.fn(async () => { throw new Error("The network connection was lost."); });
    const accounts = new SourceControlAccounts(new MemorySecrets(), http, { clientId: () => "client" });
    await accounts.save({
      origin: "https://gitlab.com", username: "oauth2", token: "fake-old", kind: "gitlab", account: "ada", accountId: "42",
      refreshToken: "fake-refresh", expiresAt: Date.now() - 1000,
    });
    vi.mocked(sourceControlAccounts).mockResolvedValue(accounts);
    expect(await syncPortFactory.author("https://gitlab.com/group/game.git", false)).toEqual({ name: "ada", email: "42-ada@users.noreply.gitlab.com" });
    expect(http).not.toHaveBeenCalled();
  });
});

/** `storage` aborting `controller` at its first write. */
function abortingOnWrite(storage: ProjectStorage, controller: AbortController): ProjectStorage {
  return new Proxy(storage, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver) as unknown;
      if (typeof value !== "function") return value;
      if (property !== "writeBinary") return (value as (...args: unknown[]) => unknown).bind(target);
      return (...args: unknown[]) => {
        controller.abort();
        return (value as (...args: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}

describe("cloneIntoFolder", () => {
  it("ends a clone cancelled while it writes the working copy as cancelled", async () => {
    const repositoryUrl = "https://github.com/team/cancelled-clone.git";
    (await testRemote(repositoryUrl)).commit({ "project.json": "{}", "assets/a.hasset": "A", "assets/b.hasset": "B" }, "Seed");
    const memory = new MemoryStorageAdapter("documents");
    const folder = await memory.openDocumentsProject("Clone");
    const controller = new AbortController();
    const clone = cloneIntoFolder({
      storage: abortingOnWrite(memory, controller),
      folderId: folder.id,
      repositoryUrl,
      branch: "main",
      testMode: true,
      transfer: { bytes: () => {} },
      signal: controller.signal,
    });
    await expect(clone).rejects.toMatchObject({ kind: "cancelled" });
  });
});

/** A clone keeps its fake working copy for the page, and the project then opens over it with a storage of its own. */
describe("a cloned project in test mode", () => {
  let clones = 0;
  /** `main` cloned through the storage a new project is filled with, then opened in Integrated mode through the one outsiders get, both under the project's write admission. */
  async function openClone() {
    const repositoryUrl = `https://github.com/team/opened-clone-${++clones}.git`, remote = await testRemote(repositoryUrl);
    remote.commit({ "project.json": projectJsonWith({ mode: "integrated", repositoryUrl }), "assets/a.txt": "first" }, "Seed");
    const raw = new MemoryStorageAdapter("documents"), admission = new ProjectWriteAdmission();
    const folder = await raw.openDocumentsProject("Clone"), storage = guardProjectStorage(raw, admission);
    vi.mocked(sourceControlAccounts).mockResolvedValue(new SourceControlAccounts(new MemorySecrets(), vi.fn(), { clientId: () => "client" }));
    await cloneIntoFolder({ storage: guardProjectStorage(raw, admission, true), folderId: folder.id, repositoryUrl, branch: "main", testMode: true, transfer: { bytes: () => {} } });
    const sync = new SourceControlSyncService();
    const open = () => sync.configure({
      settings: { ...DEFAULT_SOURCE_CONTROL_PROJECT_SETTINGS, mode: "integrated", repositoryUrl, branch: "main" },
      folder, storage, platform: "web", testMode: true, lookup: () => null, locks: { theirs: async () => [], releaseOwn: async () => {} },
      exclusiveWrites: (reason, work, signal, options) => withExclusiveWriter(admission, raw, reason, work, signal, options),
      backgroundWritesIdle: async () => {}, factory: syncPortFactory,
    });
    await open();
    return { remote, storage, sync, open };
  }

  it("pulls a change that conflicts once a version is chosen, and has the remote's commit then", async () => {
    const { remote, storage, sync } = await openClone();
    remote.commit({ "assets/a.txt": "theirs", "notes.txt": "hello" }, "Teammate");
    await storage.writeText("assets/a.txt", "mine");
    expect(await sync.pull()).toMatchObject({ kind: "conflicts" });
    const pulled = await sync.pull({ "assets/a.txt": "mine" });
    expect(sync.getSnapshot()).toMatchObject({ problem: null, operation: null, ahead: 0, behind: 0 });
    expect(pulled).toMatchObject({ kind: "fast-forward", changedPaths: ["notes.txt"] });
    expect([await storage.readText("assets/a.txt"), await storage.readText("notes.txt")]).toEqual(["mine", "hello"]);
  });

  it("switches to a branch with other files, also after the project was closed and opened again", async () => {
    const { remote, storage, sync, open } = await openClone();
    remote.commit({ "assets/a.txt": "art" }, "Art", "art");
    sync.stop();
    await open();
    await sync.switchBranch("art");
    expect(await storage.readText("assets/a.txt")).toBe("art");
    expect(sync.getSnapshot()).toMatchObject({ problem: null, branch: "art", rows: [] });
  });
});
