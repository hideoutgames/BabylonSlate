import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectStorage } from "@haptic/core";
import { caseInsensitiveStorage } from "@haptic/vfs/test-support/case-insensitive-storage";
import * as git from "isomorphic-git";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lfsPointerText } from "../lfs-pointer";
import { GITATTRIBUTES_LFS_RULE, isSyncError, type SyncError } from "../sync-port";
import {
  blobBytes,
  blobPath,
  CREDENTIAL,
  countingStorage,
  GIT_ORIGIN,
  GitTestServer,
  REPOSITORY_URL,
  STORAGE_AUTHORIZATION,
  STORAGE_ORIGIN,
} from "../test-support/git-server";
import { fixedCredential } from "../credentials";
import type { FileTransferClient } from "../http";
import { readAdoption, setAdoption } from "./adoption";
import { cloneRepository, initRepository, openRepository, type GitRepository } from "./repository";

// isomorphic-git as it is, with its commit reads counted.
vi.mock("isomorphic-git", async (importOriginal) => {
  const actual = await importOriginal<typeof import("isomorphic-git")>();
  return { ...actual, readCommit: vi.fn(actual.readCommit) };
});

const AUTHOR = { name: "Device", email: "device@example.com" };
const NOW = Date.UTC(2026, 10, 15, 12, 0, 0);
const RULE = `${GITATTRIBUTES_LFS_RULE}\n`;
const text = (bytes: Uint8Array | null) => (bytes ? new TextDecoder().decode(bytes) : null);
const encode = (value: string) => new TextEncoder().encode(value);

let server: GitTestServer;

beforeEach(async () => {
  server = await GitTestServer.start();
});

afterEach(async () => {
  await server.stop();
});

async function clone(storage?: ProjectStorage, options: { depth?: number; token?: string; files?: FileTransferClient; signal?: AbortSignal } = {}): Promise<GitRepository> {
  return cloneRepository({
    storage: storage ?? (await server.storage()),
    http: server.http,
    ...(options.files ? { files: options.files } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
    credential: options.token ? fixedCredential({ ...CREDENTIAL, token: options.token }) : server.credential(),
    repositoryUrl: REPOSITORY_URL,
    branch: "main",
    now: () => NOW,
    ...(options.depth ? { depth: options.depth } : {}),
  });
}

/** The project folder the storage is bound to, for reading it back with the system `git`. */
function folder(storage: ProjectStorage): string {
  return storage.getCurrentFolder()!.id.replace(/^node:/, "");
}

/** `base`, whose write of the file `disk.failOn` names fails as a full disk's does. */
function failingDisk(base: ProjectStorage, disk: { failOn: string | null }): ProjectStorage {
  return new Proxy(base, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver) as unknown;
      if (property === "writeBinary") {
        return async (path: string, bytes: Uint8Array) => {
          if (path === disk.failOn) throw new Error("No space left on device");
          return (value as ProjectStorage["writeBinary"]).call(target, path, bytes);
        };
      }
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  }) as ProjectStorage;
}

async function rejection(promise: Promise<unknown>): Promise<SyncError> {
  const error = await promise.then(() => null, (reason: unknown) => reason);
  expect(isSyncError(error)).toBe(true);
  return error as SyncError;
}

// Each test drives the system `git` and a CGI server, which take seconds rather than milliseconds.
describe("GitRepository", { timeout: 60_000 }, () => {
  it("lists changes and commits exactly the chosen paths, storing .blobs files as pointers without reading them", async () => {
    server.seed({ ".gitattributes": RULE, "assets/a.hasset": "A", "assets/b.hasset": "B", "assets/c.hasset": "C" });
    const { storage, reads } = countingStorage(await server.storage());
    const repository = await clone(storage);
    const texture = blobBytes(2, 70_000);
    await storage.writeBinary("assets/a.hasset", encode("A2"));
    await storage.writeBinary("assets/c.hasset", encode("C2"));
    await storage.remove("assets/b.hasset");
    await storage.writeBinary(blobPath(texture), texture);
    expect((await repository.status()).changes).toEqual([
      { path: blobPath(texture), kind: "added" },
      { path: "assets/a.hasset", kind: "modified" },
      { path: "assets/b.hasset", kind: "deleted" },
      { path: "assets/c.hasset", kind: "modified" },
    ]);

    reads.length = 0;
    const { commit } = await repository.commit({ paths: ["assets/a.hasset", "assets/b.hasset", blobPath(texture)], message: "Edit", author: AUTHOR });
    expect(reads).not.toContain(blobPath(texture));
    const dir = folder(storage);
    expect(server.git(dir, "rev-parse", "HEAD").trim()).toBe(commit);
    expect(server.git(dir, "show", `HEAD:${blobPath(texture)}`)).toBe(lfsPointerText(blobPath(texture).slice(-64), 70_000));
    expect(server.git(dir, "show", "HEAD:assets/a.hasset")).toBe("A2");
    expect(server.git(dir, "show", "HEAD:assets/c.hasset")).toBe("C");
    expect(server.git(dir, "log", "-1", "--format=%an <%ae> %at")).toBe(`Device <device@example.com> ${NOW / 1000}\n`);
    expect((await repository.status()).changes).toEqual([{ path: "assets/c.hasset", kind: "modified" }]);
  });

  it("refuses to commit .blobs files unless the commit's .gitattributes stores them through LFS", async () => {
    server.seed({ "assets/a.hasset": "A" });
    const storage = await server.storage();
    const repository = await clone(storage);
    const texture = blobBytes(3, 1000);
    await storage.writeBinary(blobPath(texture), texture);

    const error = await rejection(repository.commit({ paths: [blobPath(texture)], message: "Blob", author: AUTHOR }));
    expect([error.kind, error.code]).toEqual(["lfs", "missing-lfs-rule"]);
    // The rule in the working tree does not count until the same commit carries it.
    await storage.writeBinary(".gitattributes", encode(RULE));
    expect((await rejection(repository.commit({ paths: [blobPath(texture)], message: "Blob", author: AUTHOR }))).code).toBe("missing-lfs-rule");
    await repository.commit({ paths: [blobPath(texture), ".gitattributes"], message: "Blob", author: AUTHOR });
    expect((await repository.status()).changes).toEqual([]);
  });

  it("fetches, pulls and pushes over HTTPS in a copy whose origin is an SSH address", async () => {
    server.seed({ "assets/a.hasset": "A" });
    const storage = await server.storage();
    await clone(storage);
    const dir = folder(storage);
    const ssh = "git@git.test:team/game.git";
    // As `git clone git@host:team/game.git` leaves it.
    server.git(dir, "remote", "set-url", "origin", ssh);
    const repository = await openRepository({ storage, http: server.http, credential: server.credential(), repositoryUrl: ssh, now: () => NOW });
    const remote = server.seed({ "assets/b.hasset": "B" }, "Teammate");

    expect(await repository.fetch()).toMatchObject({ behind: 1, remote });
    expect(await repository.pull({ author: AUTHOR })).toMatchObject({ kind: "fast-forward", head: remote });
    await storage.writeBinary("assets/a.hasset", encode("A2"));
    const { commit } = await repository.commit({ paths: ["assets/a.hasset"], message: "Mine", author: AUTHOR });
    await repository.push();
    expect(server.git(server.bare, "rev-parse", "main").trim()).toBe(commit);
    // The remote-tracking branch stays origin's, and the folder's own address is as its user set it.
    expect(server.git(dir, "rev-parse", "refs/remotes/origin/main").trim()).toBe(commit);
    expect(server.git(dir, "config", "--get", "remote.origin.url").trim()).toBe(ssh);
  });

  it("refuses a push when the remote moved, as a conflict", async () => {
    server.seed({ "assets/a.hasset": "A" });
    const storage = await server.storage();
    const repository = await clone(storage);
    server.seed({ "assets/b.hasset": "B" }, "Teammate");
    await storage.writeBinary("assets/a.hasset", encode("A2"));
    await repository.commit({ paths: ["assets/a.hasset"], message: "Mine", author: AUTHOR });
    const error = await rejection(repository.push());
    expect([error.kind, error.code]).toEqual(["conflict", "push-rejected"]);
  });

  it("reports a push the server refuses with the server's reason, never as a remote that moved", async () => {
    server.seed({ "assets/a.hasset": "A" });
    const storage = await server.storage();
    const repository = await clone(storage);
    // As a protected branch or a server rule declines: blank lines around the text, and one line per broken rule.
    const lines = ["", "GitLab: You are not allowed to push code to protected branches.", "", ...Array.from({ length: 20 }, (_, index) => `rule ${index + 1}`)];
    mkdirSync(join(server.bare, "hooks"), { recursive: true });
    writeFileSync(join(server.bare, "hooks", "pre-receive"), `#!/bin/sh\ncat >&2 <<'END'\n${lines.join("\n")}\nEND\nexit 1\n`, { mode: 0o755 });
    await storage.writeBinary("assets/a.hasset", encode("A2"));
    await repository.commit({ paths: ["assets/a.hasset"], message: "Mine", author: AUTHOR });

    const error = await rejection(repository.push());
    expect([error.kind, error.code]).toEqual(["conflict", "push-refused"]);
    expect(error.message).toBe(
      `The server refused the push (pre-receive hook declined): GitLab: You are not allowed to push code to protected branches. ${lines.slice(3).join(" ")}`,
    );
    // Nothing to pull: the commit is still only here.
    expect(await repository.pull({ author: AUTHOR })).toMatchObject({ kind: "up-to-date" });
    expect(await repository.remoteState()).toMatchObject({ ahead: 1, behind: 0 });
  });

  it("asks to pull first when a teammate's push lands while this one is on its way", async () => {
    server.seed({ "assets/a.hasset": "A" });
    const storage = await server.storage();
    let racing = false;
    const repository = await cloneRepository({
      storage,
      http: async (request) => {
        if (racing && request.method === "POST" && request.url.endsWith("/git-receive-pack")) {
          racing = false;
          server.seed({ "assets/b.hasset": "B" }, "Teammate");
        }
        return server.http(request);
      },
      credential: server.credential(),
      repositoryUrl: REPOSITORY_URL,
      branch: "main",
      now: () => NOW,
    });
    await storage.writeBinary("assets/a.hasset", encode("A2"));
    await repository.commit({ paths: ["assets/a.hasset"], message: "Mine", author: AUTHOR });
    racing = true;
    const error = await rejection(repository.push());
    expect(racing).toBe(false);
    expect([error.kind, error.code, error.message]).toEqual(["conflict", "push-rejected", "The remote branch has commits this copy lacks. Pull first."]);
  });

  it("fetches and counts the commits on each side", async () => {
    server.seed({ "assets/a.hasset": "A" });
    const storage = await server.storage();
    const repository = await clone(storage);
    const teammate = server.teammate();
    teammate.write({ "assets/b.hasset": "B" });
    teammate.commitAndPush("One");
    teammate.write({ "assets/b.hasset": "B2" });
    const remote = teammate.commitAndPush("Two");
    await storage.writeBinary("assets/a.hasset", encode("A2"));
    const { commit } = await repository.commit({ paths: ["assets/a.hasset"], message: "Mine", author: AUTHOR });

    const state = await repository.fetch();
    expect(state).toMatchObject({ branch: "main", local: commit, remote, ahead: 1, behind: 2 });
    expect(state.incoming.map((entry) => entry.message.trim())).toEqual(["Two", "One"]);
  });

  it("returns whole-file conflicts, uncommitted edits included, and changes nothing until each has a choice", async () => {
    server.seed({ "assets/a.hasset": "A", "assets/c.hasset": "C", "assets/d.hasset": "D" });
    const storage = await server.storage();
    const repository = await clone(storage);
    const teammate = server.teammate();
    teammate.write({ "assets/a.hasset": "A-theirs", "assets/c.hasset": "C-theirs", "assets/e.hasset": "E" });
    const remote = teammate.commitAndPush("Teammate");
    await storage.writeBinary("assets/a.hasset", encode("A-mine"));
    await storage.writeBinary("assets/d.hasset", encode("D-mine"));
    const { commit: local } = await repository.commit({ paths: ["assets/a.hasset", "assets/d.hasset"], message: "Mine", author: AUTHOR });
    // Saved but not committed: still mine.
    await storage.writeBinary("assets/c.hasset", encode("C-mine"));

    const conflicts = { kind: "conflicts", conflicts: [
      { path: "assets/a.hasset", mine: "modified", theirs: "modified" },
      { path: "assets/c.hasset", mine: "modified", theirs: "modified" },
    ] };
    expect(await repository.pull({ author: AUTHOR })).toEqual(conflicts);
    expect(await repository.pull({ author: AUTHOR, choices: { "assets/a.hasset": "theirs" } })).toEqual(conflicts);
    expect(text(await storage.readBinary("assets/c.hasset"))).toBe("C-mine");
    expect(await storage.exists("assets/e.hasset")).toBe(false);
    expect((await repository.status()).head).toBe(local);

    const result = await repository.pull({ author: AUTHOR, choices: { "assets/a.hasset": "theirs", "assets/c.hasset": "mine" } });
    expect(result).toMatchObject({ kind: "merged", changedPaths: ["assets/a.hasset", "assets/e.hasset"] });
    const dir = folder(storage);
    expect(server.git(dir, "rev-parse", "HEAD^1", "HEAD^2").trim().split("\n")).toEqual([local, remote]);
    expect(text(await storage.readBinary("assets/a.hasset"))).toBe("A-theirs");
    expect(text(await storage.readBinary("assets/c.hasset"))).toBe("C-mine");
    // This branch never committed c, so the merge records the teammate's version and the kept edit stays uncommitted against it,
    // as a fast-forward leaves it.
    expect(server.git(dir, "show", "HEAD:assets/c.hasset")).toBe("C-theirs");
    expect(server.git(dir, "show", "HEAD:assets/d.hasset")).toBe("D-mine");
    expect(server.git(dir, "show", "HEAD:assets/e.hasset")).toBe("E");
    expect((await repository.status()).changes).toEqual([{ path: "assets/c.hasset", kind: "modified" }]);
    expect(await repository.push()).toMatchObject({ head: (result as { head: string }).head });
  });

  it("keeps an uncommitted file on a fast-forward when asked, leaving it as a change against the new head", async () => {
    server.seed({ "assets/a.hasset": "A" });
    const storage = await server.storage();
    const repository = await clone(storage);
    const teammate = server.teammate();
    teammate.write({ "assets/a.hasset": "A-theirs" });
    const remote = teammate.commitAndPush("Teammate");
    await storage.writeBinary("assets/a.hasset", encode("A-mine"));

    expect(await repository.pull({ author: AUTHOR, choices: { "assets/a.hasset": "mine" } })).toEqual({ kind: "fast-forward", head: remote, changedPaths: [] });
    expect(text(await storage.readBinary("assets/a.hasset"))).toBe("A-mine");
    expect((await repository.status()).changes).toEqual([{ path: "assets/a.hasset", kind: "modified" }]);
  });

  it("keeps this branch's committed version of a file kept as mine in a merge", async () => {
    server.seed({ "assets/a.hasset": "A", "assets/b.hasset": "B" });
    const storage = await server.storage();
    const repository = await clone(storage);
    const teammate = server.teammate();
    teammate.write({ "assets/a.hasset": "A-theirs", "assets/b.hasset": "B-theirs" });
    teammate.commitAndPush("Teammate");
    await storage.writeBinary("assets/a.hasset", encode("A-mine"));
    await repository.commit({ paths: ["assets/a.hasset"], message: "Mine", author: AUTHOR });

    expect(await repository.pull({ author: AUTHOR, choices: { "assets/a.hasset": "mine" } })).toMatchObject({ kind: "merged", changedPaths: ["assets/b.hasset"] });
    expect(server.git(folder(storage), "show", "HEAD:assets/a.hasset")).toBe("A-mine");
    expect(server.git(folder(storage), "show", "HEAD:assets/b.hasset")).toBe("B-theirs");
    expect((await repository.status()).changes).toEqual([]);
  });

  describe("files another Git app staged", () => {
    /** A clone with a, b, c and old/o committed, then staged by the system `git` as `stage` says, b changed and saved in the working tree. */
    async function staged(stage: (dir: string) => void) {
      server.seed({ "assets/a.hasset": "A", "assets/b.hasset": "B", "assets/c.hasset": "C", "assets/old/o.hasset": "O" });
      const storage = await server.storage();
      const repository = await clone(storage);
      const dir = folder(storage);
      stage(dir);
      await storage.writeBinary("assets/b.hasset", encode("B2"));
      return { storage, repository, dir };
    }

    it.each([
      ["added", (dir: string) => { writeFileSync(join(dir, "assets/n.hasset"), "N"); server.git(dir, "add", "assets/n.hasset"); }, { path: "assets/n.hasset", kind: "added" }],
      ["modified", (dir: string) => { writeFileSync(join(dir, "assets/a.hasset"), "A-staged"); server.git(dir, "add", "assets/a.hasset"); }, { path: "assets/a.hasset", kind: "modified" }],
      ["deleted", (dir: string) => { server.git(dir, "rm", "--quiet", "assets/c.hasset"); }, { path: "assets/c.hasset", kind: "deleted" }],
      // A folder in the index alone, or in the last commit alone, is judged by the files in it.
      ["added in a new folder", (dir: string) => { mkdirSync(join(dir, "assets/new")); writeFileSync(join(dir, "assets/new/n.hasset"), "N"); server.git(dir, "add", "assets/new"); }, { path: "assets/new/n.hasset", kind: "added" }],
      ["deleted with its folder", (dir: string) => { server.git(dir, "rm", "-r", "--quiet", "assets/old"); }, { path: "assets/old/o.hasset", kind: "deleted" }],
    ] as const)("shows a file %s and staged elsewhere, and never commits it unless chosen, keeping its working file", async (_name, stage, change) => {
      const { storage, repository, dir } = await staged(stage);
      expect((await repository.status()).changes).toContainEqual(change);
      await repository.commit({ paths: ["assets/b.hasset"], message: "Only b", author: AUTHOR });
      expect(server.git(dir, "show", "--name-only", "--format=", "HEAD").trim()).toBe("assets/b.hasset");
      // Its index entry is back at HEAD, so no later commit or merge takes it; its working file is as the other app left it.
      expect(server.git(dir, "diff", "--cached", "--name-only").trim()).toBe("");
      expect((await repository.status()).changes).toEqual([change]);
      expect(await storage.exists(change.path)).toBe(change.kind !== "deleted");
    });

    it("refuses a commit, changing nothing, while a version staged elsewhere exists nowhere else, and marks it", async () => {
      const { storage, repository, dir } = await staged((folderPath) => {
        writeFileSync(join(folderPath, "assets/a.hasset"), "A-staged");
        server.git(folderPath, "add", "assets/a.hasset");
        writeFileSync(join(folderPath, "assets/a.hasset"), "A-working");
      });
      const head = server.git(dir, "rev-parse", "HEAD").trim();
      expect((await repository.status()).changes).toContainEqual({ path: "assets/a.hasset", kind: "modified", staged: true });
      const error = await rejection(repository.commit({ paths: ["assets/b.hasset"], message: "Only b", author: AUTHOR }));
      expect([error.kind, error.code, error.paths]).toEqual(["conflict", "staged-elsewhere", ["assets/a.hasset"]]);
      // It says what happened and what to do next.
      expect(error.message).toBe(
        "Another Git app staged changes to assets/a.hasset that differ from both the last commit and the files on disk, and setting them aside would lose them. "
        + "Nothing was committed. Unstage or commit them in that app, or include them in this commit to commit the files as they are now.",
      );
      expect(server.git(dir, "rev-parse", "HEAD").trim()).toBe(head);
      expect(server.git(dir, "show", ":assets/a.hasset")).toBe("A-staged");
      expect(server.git(dir, "show", ":assets/b.hasset")).toBe("B");
      expect(text(await storage.readBinary("assets/a.hasset"))).toBe("A-working");
      // Chosen, it commits the working file.
      await repository.commit({ paths: ["assets/a.hasset", "assets/b.hasset"], message: "Both", author: AUTHOR });
      expect(server.git(dir, "show", "HEAD:assets/a.hasset")).toBe("A-working");
    });

    it("commits a staged new folder's files when they are chosen", async () => {
      const { repository, dir } = await staged((folderPath) => {
        mkdirSync(join(folderPath, "assets/new"));
        writeFileSync(join(folderPath, "assets/new/n.hasset"), "N");
        server.git(folderPath, "add", "assets/new");
      });
      await repository.commit({ paths: ["assets/b.hasset", "assets/new/n.hasset"], message: "Both", author: AUTHOR });
      expect(server.git(dir, "show", "HEAD:assets/new/n.hasset")).toBe("N");
      expect((await repository.status()).changes).toEqual([]);
    });

    it("still refuses a commit while a file is staged where the last commit has a folder", async () => {
      const { repository, dir } = await staged((folderPath) => {
        server.git(folderPath, "rm", "-r", "--quiet", "assets/old");
        writeFileSync(join(folderPath, "assets/old"), "A file now");
        server.git(folderPath, "add", "assets/old");
      });
      const error = await rejection(repository.commit({ paths: ["assets/b.hasset"], message: "Only b", author: AUTHOR }));
      expect([error.code, error.paths]).toEqual(["staged-elsewhere", ["assets/old"]]);
      expect(server.git(dir, "show", ":assets/old")).toBe("A file now");
    });

    it("makes the first commit over an index that already holds files in folders", async () => {
      const storage = await server.storage();
      await storage.writeBinary("project.json", encode("{}"));
      await storage.writeBinary("assets/levels/a.hasset", encode("A"));
      const repository = await initRepository({ storage, http: server.http, credential: server.credential(), repositoryUrl: REPOSITORY_URL, branch: "main", now: () => NOW });
      const dir = folder(storage);
      // An earlier attempt saved the index and then failed before the commit was written.
      server.git(dir, "add", "project.json", "assets");
      await repository.commit({ paths: ["project.json"], message: "Publish project", author: AUTHOR });
      // The file not chosen is left out and still listed.
      expect(server.git(dir, "show", "--name-only", "--format=", "HEAD").trim()).toBe("project.json");
      expect((await repository.status()).changes).toEqual([{ path: "assets/levels/a.hasset", kind: "added" }]);
    });

    it("merges a pull while a new folder is staged, leaving it out of the merge commit", async () => {
      const { storage, repository, dir } = await staged((folderPath) => {
        mkdirSync(join(folderPath, "assets/new"));
        writeFileSync(join(folderPath, "assets/new/n.hasset"), "N");
      });
      await repository.commit({ paths: ["assets/b.hasset"], message: "Mine", author: AUTHOR });
      server.git(dir, "add", "assets/new");
      const teammate = server.teammate();
      teammate.write({ "assets/e.hasset": "E" });
      teammate.commitAndPush("Teammate");
      expect(await repository.pull({ author: AUTHOR })).toMatchObject({ kind: "merged" });
      expect(server.git(dir, "ls-tree", "-r", "--name-only", "HEAD")).not.toContain("assets/new/n.hasset");
      expect(text(await storage.readBinary("assets/new/n.hasset"))).toBe("N");
    });

    it("leaves what another app staged out of a merge commit", async () => {
      const { storage, repository, dir } = await staged((folderPath) => {
        writeFileSync(join(folderPath, "assets/a.hasset"), "A-staged");
        server.git(folderPath, "add", "assets/a.hasset");
      });
      await repository.commit({ paths: ["assets/b.hasset"], message: "Mine", author: AUTHOR });
      // The commit put a's entry back; the other app stages it again before the pull.
      server.git(dir, "add", "assets/a.hasset");
      const teammate = server.teammate();
      teammate.write({ "assets/e.hasset": "E" });
      teammate.commitAndPush("Teammate");
      expect(await repository.pull({ author: AUTHOR })).toMatchObject({ kind: "merged" });
      expect(server.git(dir, "show", "HEAD:assets/a.hasset")).toBe("A");
      expect(server.git(dir, "show", "HEAD:assets/e.hasset")).toBe("E");
      expect(text(await storage.readBinary("assets/a.hasset"))).toBe("A-staged");
    });
  });

  describe("a disk that ignores letter case (macOS, Windows, iOS)", () => {
    const foldingClone = async () => {
      const storage = caseInsensitiveStorage(await server.storage());
      return { storage, repository: await clone(storage) };
    };

    it.each([
      { content: "the same content", theirs: "R" },
      { content: "new content", theirs: "R-art" },
    ])("keeps a file the other branch renames by case only, with $content, when a switch fails part way", async ({ theirs }) => {
      server.seed({ "assets/Rock.hasset": "R", "assets/a.hasset": "A" });
      const disk = { failOn: null as string | null };
      const storage = failingDisk(caseInsensitiveStorage(await server.storage()), disk);
      const repository = await clone(storage);
      const teammate = server.teammate();
      teammate.checkout("art");
      teammate.remove("assets/Rock.hasset");
      teammate.write({ "assets/rock.hasset": theirs, "assets/zz.hasset": "Z" });
      teammate.commitAndPush("Rename", "art");

      disk.failOn = "assets/zz.hasset";
      await expect(repository.switchBranch("art")).rejects.toThrow();
      expect((await storage.readdir("assets")).map((entry) => entry.name).sort()).toEqual(["Rock.hasset", "a.hasset"]);
      expect(text(await storage.readBinary("assets/Rock.hasset"))).toBe("R");
      expect(await repository.status()).toMatchObject({ branch: "main", changes: [] });
    });

    it("refuses a pull that adds a file whose name differs only by case from a file only this copy has", async () => {
      server.seed({ "assets/a.hasset": "A" });
      const { storage, repository } = await foldingClone();
      await storage.writeBinary("assets/enemy.hasset", encode("my work"));
      const teammate = server.teammate();
      teammate.write({ "assets/Enemy.hasset": "theirs", "assets/a.hasset": "A2" });
      teammate.commitAndPush("Add Enemy");
      const head = (await repository.status()).head;

      const error = await rejection(repository.pull({ author: AUTHOR }));
      expect(error).toMatchObject({ kind: "conflict", code: "case-collision", paths: ["assets/Enemy.hasset"] });
      expect(error.message).toContain("assets/enemy.hasset");
      expect(text(await storage.readBinary("assets/enemy.hasset"))).toBe("my work");
      expect(text(await storage.readBinary("assets/a.hasset"))).toBe("A");
      expect((await repository.status()).head).toBe(head);

      // Out of the way under another name, the same pull goes through and both files are there.
      await storage.writeBinary("assets/enemy_mine.hasset", encode("my work"));
      await storage.remove("assets/enemy.hasset");
      expect(await repository.pull({ author: AUTHOR })).toMatchObject({ kind: "fast-forward" });
      expect(text(await storage.readBinary("assets/Enemy.hasset"))).toBe("theirs");
      expect(text(await storage.readBinary("assets/enemy_mine.hasset"))).toBe("my work");
    });

    it("keeps an edited file a teammate renamed by case only when it is kept as mine, and takes the rename as theirs", async () => {
      server.seed({ "assets/Rock.hasset": "rock" });
      const { storage, repository } = await foldingClone();
      await storage.writeBinary("assets/Rock.hasset", encode("my edit"));
      const teammate = server.teammate();
      teammate.remove("assets/Rock.hasset");
      teammate.write({ "assets/rock.hasset": "rock" });
      const remote = teammate.commitAndPush("Rename Rock to rock");

      expect(await repository.pull({ author: AUTHOR })).toEqual({
        kind: "conflicts",
        conflicts: [{ path: "assets/Rock.hasset", mine: "modified", theirs: "deleted" }],
      });
      const error = await rejection(repository.pull({ author: AUTHOR, choices: { "assets/Rock.hasset": "mine" } }));
      expect(error).toMatchObject({ kind: "conflict", code: "case-collision", paths: ["assets/rock.hasset"] });
      expect(text(await storage.readBinary("assets/Rock.hasset"))).toBe("my edit");
      expect((await storage.readdir("assets")).map((entry) => entry.name)).toEqual(["Rock.hasset"]);

      expect(await repository.pull({ author: AUTHOR, choices: { "assets/Rock.hasset": "theirs" } })).toMatchObject({ kind: "fast-forward", head: remote });
      expect((await storage.readdir("assets")).map((entry) => entry.name)).toEqual(["rock.hasset"]);
      expect(text(await storage.readBinary("assets/rock.hasset"))).toBe("rock");
      expect((await repository.status()).changes).toEqual([]);
    });

    it("refuses a switch to a branch that holds a file under another case than a file only this copy has", async () => {
      server.seed({ "assets/a.hasset": "A" });
      const teammate = server.teammate();
      teammate.checkout("art");
      teammate.write({ "assets/Enemy.hasset": "theirs" });
      teammate.commitAndPush("Add Enemy", "art");
      const { storage, repository } = await foldingClone();
      await storage.writeBinary("assets/enemy.hasset", encode("my work"));

      const error = await rejection(repository.switchBranch("art"));
      expect(error).toMatchObject({ kind: "conflict", code: "case-collision", paths: ["assets/Enemy.hasset"] });
      expect(text(await storage.readBinary("assets/enemy.hasset"))).toBe("my work");
      expect((await repository.status()).branch).toBe("main");
    });
  });

  it("puts the working files and index back when a pull fails part way, and pulls once the failure is gone", async () => {
    server.seed({ "assets/a.hasset": "A", "assets/b.hasset": "B", "assets/c.hasset": "C" });
    const disk = { failOn: null as string | null };
    const storage = failingDisk(await server.storage(), disk);
    const repository = await clone(storage);
    const dir = folder(storage);
    const teammate = server.teammate();
    teammate.write({ "assets/a.hasset": "A-theirs", "assets/b.hasset": "B-theirs", "assets/e.hasset": "E" });
    teammate.remove("assets/c.hasset");
    const remote = teammate.commitAndPush("Teammate");
    // An uncommitted edit the pull is told to replace.
    await storage.writeBinary("assets/a.hasset", encode("A-mine"));
    const head = server.git(dir, "rev-parse", "HEAD").trim();
    const index = server.git(dir, "ls-files", "--stage");

    disk.failOn = "assets/e.hasset";
    await expect(repository.pull({ author: AUTHOR, choices: { "assets/a.hasset": "theirs" } })).rejects.toThrow();
    expect(server.git(dir, "rev-parse", "HEAD").trim()).toBe(head);
    expect(server.git(dir, "ls-files", "--stage")).toBe(index);
    expect(text(await storage.readBinary("assets/a.hasset"))).toBe("A-mine");
    expect(text(await storage.readBinary("assets/b.hasset"))).toBe("B");
    expect(text(await storage.readBinary("assets/c.hasset"))).toBe("C");
    expect(await storage.exists("assets/e.hasset")).toBe(false);
    expect((await repository.status()).changes).toEqual([{ path: "assets/a.hasset", kind: "modified" }]);

    disk.failOn = null;
    expect(await repository.pull({ author: AUTHOR, choices: { "assets/a.hasset": "theirs" } })).toMatchObject({ kind: "fast-forward", head: remote });
    expect(text(await storage.readBinary("assets/a.hasset"))).toBe("A-theirs");
    expect(await storage.exists("assets/c.hasset")).toBe(false);
    expect((await repository.status()).changes).toEqual([]);
  });

  it("stays on its branch with its files and index when a switch fails part way, and switches once the failure is gone", async () => {
    server.seed({ "assets/a.hasset": "A", "assets/b.hasset": "B", "assets/c.hasset": "C", "assets/d.hasset": "D" });
    const disk = { failOn: null as string | null };
    const storage = failingDisk(await server.storage(), disk);
    const repository = await clone(storage);
    const dir = folder(storage);
    const teammate = server.teammate();
    teammate.checkout("art");
    teammate.write({ "assets/a.hasset": "A-art", "assets/b.hasset": "B-art", "assets/e.hasset": "E" });
    teammate.remove("assets/c.hasset");
    const art = teammate.commitAndPush("Art", "art");
    // An uncommitted edit of a file both branches hold alike.
    await storage.writeBinary("assets/d.hasset", encode("D-mine"));
    const head = server.git(dir, "rev-parse", "HEAD").trim();
    const index = server.git(dir, "ls-files", "--stage");

    disk.failOn = "assets/e.hasset";
    await expect(repository.switchBranch("art")).rejects.toThrow();
    expect(server.git(dir, "symbolic-ref", "HEAD").trim()).toBe("refs/heads/main");
    expect(server.git(dir, "rev-parse", "HEAD").trim()).toBe(head);
    expect(server.git(dir, "ls-files", "--stage")).toBe(index);
    expect(text(await storage.readBinary("assets/a.hasset"))).toBe("A");
    expect(text(await storage.readBinary("assets/b.hasset"))).toBe("B");
    expect(text(await storage.readBinary("assets/c.hasset"))).toBe("C");
    expect(await storage.exists("assets/e.hasset")).toBe(false);
    expect(await repository.status()).toMatchObject({ branch: "main", changes: [{ path: "assets/d.hasset", kind: "modified" }] });

    disk.failOn = null;
    expect(await repository.switchBranch("art")).toEqual({ head: art, changedPaths: ["assets/a.hasset", "assets/b.hasset", "assets/c.hasset", "assets/e.hasset"] });
    expect(text(await storage.readBinary("assets/a.hasset"))).toBe("A-art");
    expect(await repository.status()).toMatchObject({ branch: "art", changes: [{ path: "assets/d.hasset", kind: "modified" }] });
  });

  it("puts every file back when the disk refuses one removal of a switch while the others are still running", async () => {
    server.seed({ "assets/a.hasset": "A", "assets/b.hasset": "B", "assets/c.hasset": "C" });
    const storage = await server.storage();
    const remove = storage.remove.bind(storage);
    let refuse = false;
    // Another program holds a.hasset open; the other files take a while.
    storage.remove = async (path, ...rest) => {
      if (refuse && path === "assets/a.hasset") throw new Error("EBUSY: resource busy or locked");
      if (refuse) await new Promise((resolve) => setTimeout(resolve, 30));
      return remove(path, ...rest);
    };
    const repository = await clone(storage);
    const teammate = server.teammate();
    teammate.checkout("art");
    for (const name of ["a", "b", "c"]) teammate.remove(`assets/${name}.hasset`);
    teammate.write({ "assets/d.hasset": "D" });
    teammate.commitAndPush("Art", "art");

    refuse = true;
    await expect(repository.switchBranch("art")).rejects.toThrow("EBUSY");
    refuse = false;
    expect((await storage.readdir("assets")).map((entry) => entry.name).sort()).toEqual(["a.hasset", "b.hasset", "c.hasset"]);
    expect(await repository.status()).toMatchObject({ branch: "main", changes: [] });
  });

  it("leaves no folder of the other branch behind when a switch fails, and puts back a file a folder of its name replaced", async () => {
    server.seed({ "assets/a.hasset": "A", "assets/Rock": "a file" });
    const disk = { failOn: null as string | null };
    const storage = failingDisk(await server.storage(), disk);
    const repository = await clone(storage);
    const teammate = server.teammate();
    teammate.checkout("art");
    teammate.remove("assets/Rock");
    teammate.write({ "assets/New/Deep/b.hasset": "B", "assets/Rock/c.hasset": "C", "assets/zz.hasset": "Z" });
    teammate.commitAndPush("Art", "art");

    disk.failOn = "assets/zz.hasset";
    await expect(repository.switchBranch("art")).rejects.toThrow();
    expect((await storage.readdir("assets")).map((entry) => entry.name).sort()).toEqual(["Rock", "a.hasset"]);
    expect(text(await storage.readBinary("assets/Rock"))).toBe("a file");
    expect(await repository.status()).toMatchObject({ branch: "main", changes: [] });

    disk.failOn = null;
    await repository.switchBranch("art");
    expect(text(await storage.readBinary("assets/Rock/c.hasset"))).toBe("C");
  });

  it("reads each commit once when a fetch counts and lists the incoming ones", async () => {
    server.seed({ "assets/a.hasset": "1" }, "One");
    const repository = await clone();
    server.seed({ "assets/a.hasset": "2" }, "Two");
    server.seed({ "assets/a.hasset": "3" }, "Three");
    const readCommit = vi.mocked(git.readCommit);
    readCommit.mockClear();
    const state = await repository.fetch();
    expect(state.incoming.map((commit) => commit.message)).toEqual(["Three\n", "Two\n"]);
    const reads = readCommit.mock.calls.map(([args]) => args.oid);
    expect(reads.length).toBeGreaterThan(0);
    expect(new Set(reads).size).toBe(reads.length);
  });

  it("deepens a shallow log on demand", async () => {
    server.seed({ "assets/a.hasset": "1" }, "One");
    server.seed({ "assets/a.hasset": "2" }, "Two");
    server.seed({ "assets/a.hasset": "3" }, "Three");
    const repository = await clone();
    // The clone's one commit ends the history it has; its parent is not here, so neither are its changes.
    const shallow = await repository.log({ limit: 3 });
    expect(shallow).toMatchObject({ commits: [{ message: "Three\n" }], hasMore: true, shallow: true });
    expect(await repository.commitChanges(shallow.commits[0]!.id)).toBeNull();
    // The next page deepens: the clone's commit is left out, the older ones come.
    const older = await repository.log({ limit: 3, skip: 1, deepen: true });
    expect(older.commits.map((commit) => commit.message)).toEqual(["Two\n", "One\n"]);
    expect(older).toMatchObject({ hasMore: false, shallow: false });
    expect(await repository.commitChanges(shallow.commits[0]!.id)).toEqual([{ path: "assets/a.hasset", kind: "modified" }]);
  });

  it("reads a full page of an asset's history again after deepening when it lists the boundary commit", async () => {
    server.seed({ "assets/a.hasset": "1" }, "One");
    server.seed({ "assets/b.hasset": "1" }, "Two");
    const repository = await clone();
    const paths = ["assets/a.hasset"];
    // Without its parent here, Two counts as having added the asset, and it fills the page.
    expect(await repository.log({ limit: 1, paths })).toMatchObject({ commits: [{ message: "Two\n" }], hasMore: true, shallow: true });
    expect(await repository.log({ limit: 2, paths, deepen: true })).toMatchObject({ commits: [{ message: "One\n" }], hasMore: false, shallow: false });
    // The branch's own list is right either way: its next page only goes on.
    expect(await repository.log({ limit: 1 })).toMatchObject({ commits: [{ message: "Two\n" }], hasMore: true, shallow: false });
  });

  it("lists an asset untouched since before a shallow copy's end once, however many merged branches end there", async () => {
    server.seed({ "assets/a.hasset": "1" }, "One");
    const teammate = server.teammate();
    for (const branch of ["b", "c", "d"]) {
      teammate.checkout(branch);
      for (const step of ["1", "2", "3"]) {
        teammate.write({ [`assets/${branch}.hasset`]: step });
        server.git(teammate.dir, "add", "--all");
        server.git(teammate.dir, "commit", "--quiet", "-m", `${branch}${step}`);
      }
      server.git(teammate.dir, "checkout", "--quiet", "main");
      server.git(teammate.dir, "merge", "--quiet", "--no-ff", "-m", `Merge ${branch}`, branch);
    }
    server.git(teammate.dir, "push", "--quiet", "origin", "main");
    const paths = ["assets/a.hasset"];
    const shallow = await (await clone(undefined, { depth: 3 })).log({ limit: 10, paths });
    expect(shallow.commits).toHaveLength(1);
    expect(shallow).toMatchObject({ hasMore: true, shallow: true });
    const full = await (await clone(undefined, { depth: 50 })).log({ limit: 10, paths });
    expect(full).toMatchObject({ commits: [{ message: "One\n" }], hasMore: false, shallow: false });
  });

  it("answers an asset's history without reading a long branch to its end, which only a request for older history does", async () => {
    const file = (path: string, content: string) => `M 100644 inline ${path}\ndata ${content.length}\n${content}\n`;
    const commit = (index: number, message: string, change: string) =>
      `commit refs/heads/main\ncommitter T <t@example.com> ${1_700_000_000 + index} +0000\ndata ${message.length}\n${message}\n${change}\n`;
    // A little more than a request reads before it stops.
    const commits = Array.from({ length: 230 }, (_, index) => {
      if (index === 5) return commit(index, "Old", file("assets/old.hasset", "1"));
      return index === 220 ? commit(index, "New", file("assets/new.hasset", "1")) : commit(index, `Step ${index}`, file("project.json", `${index}`));
    });
    execFileSync("git", ["fast-import", "--quiet"], { cwd: server.bare, input: commits.join("") });
    const repository = await clone(undefined, { depth: 1000 });
    const read = async (path: string, deepen = false) => {
      vi.mocked(git.readCommit).mockClear();
      const { commits: found, hasMore, shallow } = await repository.log({ limit: 50, paths: [path], ...(deepen ? { deepen } : {}) });
      return { found: found.map((entry) => entry.message.trim()), hasMore, shallow, all: vi.mocked(git.readCommit).mock.calls.length >= 230 };
    };
    expect(await read("assets/new.hasset")).toEqual({ found: ["New"], hasMore: true, shallow: false, all: false });
    expect(await read("assets/new.hasset", true)).toEqual({ found: ["New"], hasMore: false, shallow: false, all: true });
    // One the branch does not have yet, and one it has had nearly from the start.
    expect(await read("assets/none.hasset")).toEqual({ found: [], hasMore: true, shallow: false, all: false });
    expect(await read("assets/old.hasset")).toEqual({ found: ["Old"], hasMore: false, shallow: false, all: true });
    // Four walks of a long branch, whose every commit is read from storage.
  }, 20_000);

  it("stops reading an asset's history when it is cancelled", async () => {
    for (const message of ["One", "Two", "Three"]) server.seed({ "assets/a.hasset": message }, message);
    const repository = await clone(undefined, { depth: 10 });
    const controller = new AbortController();
    const readCommit = vi.mocked(git.readCommit);
    const actual = readCommit.getMockImplementation()!;
    readCommit.mockClear();
    readCommit.mockImplementationOnce((options) => {
      controller.abort();
      return actual(options);
    });
    expect((await rejection(repository.log({ limit: 5, paths: ["assets/a.hasset"], signal: controller.signal }))).kind).toBe("cancelled");
    expect(readCommit).toHaveBeenCalledOnce();
  });

  it("leaves the history as it was when a deepen is cancelled mid-fetch, so the next one deepens it", async () => {
    server.seed({ "assets/a.hasset": "1" }, "One");
    server.seed({ "assets/a.hasset": "2" }, "Two");
    server.seed({ "assets/a.hasset": "3" }, "Three");
    const controller = new AbortController();
    let armed = false;
    // Cancels at the deepen's first write into .git, letting that one write through as storage already had it.
    const storage = new Proxy(await server.storage(), {
      get(target, property, receiver) {
        const value = Reflect.get(target, property, receiver) as unknown;
        if (typeof value !== "function") return value;
        if (property !== "writeBinary" && property !== "writeText") return (value as (...args: unknown[]) => unknown).bind(target);
        return (path: string, ...rest: unknown[]) => {
          if (armed && path.startsWith(".git/")) controller.abort();
          return (value as (...args: unknown[]) => unknown).call(target, path, ...rest);
        };
      },
    });
    const repository = await clone(storage);
    armed = true;
    expect((await rejection(repository.log({ limit: 3, skip: 1, deepen: true, signal: controller.signal }))).kind).toBe("cancelled");
    armed = false;

    expect(await repository.log({ limit: 3 })).toMatchObject({ commits: [{ message: "Three\n" }], hasMore: true, shallow: true });
    expect((await repository.fetch()).behind).toBe(0);
    const older = await repository.log({ limit: 3, skip: 1, deepen: true });
    expect(older.commits.map((commit) => commit.message)).toEqual(["Two\n", "One\n"]);
    expect(server.git(folder(storage), "log", "--format=%s").trim().split("\n")).toEqual(["Three", "Two", "One"]);
  });

  it("keeps the history readable when a deepen is cancelled once its pack is stored, through later fetches", async () => {
    for (const message of ["One", "Two", "Three", "Four", "Five"]) server.seed({ "assets/a.hasset": message }, message);
    const controller = new AbortController();
    let armed = false;
    // Cancels while the pack's index is written, letting that write through: the fetch itself then succeeds.
    const storage = new Proxy(await server.storage(), {
      get(target, property, receiver) {
        const value = Reflect.get(target, property, receiver) as unknown;
        if (typeof value !== "function") return value;
        if (property !== "writeBinary" && property !== "writeText") return (value as (...args: unknown[]) => unknown).bind(target);
        return (path: string, ...rest: unknown[]) => {
          if (armed && path.endsWith(".idx")) controller.abort();
          return (value as (...args: unknown[]) => unknown).call(target, path, ...rest);
        };
      },
    });
    const repository = await clone(storage);
    armed = true;
    await repository.log({ limit: 2, skip: 1, deepen: true, signal: controller.signal }).catch(() => undefined);
    armed = false;

    await repository.fetch();
    const page = await repository.log({ limit: 5 });
    expect(page.commits[0]?.message).toBe("Five\n");
    expect(page.shallow).toBe(true);
    const older = await repository.log({ limit: 5, deepen: true });
    expect(older.commits.map((commit) => commit.message.trim())).toEqual(["Five", "Four", "Three", "Two", "One"]);
  });

  it("offers older history only when the branch's own history stops at the shallow boundary", async () => {
    server.seed({ "assets/a.hasset": "1" }, "One");
    server.seed({ "assets/a.hasset": "2" }, "Two");
    const teammate = server.teammate();
    teammate.checkout("art");
    teammate.write({ "assets/b.hasset": "B" });
    teammate.commitAndPush("Art", "art");
    teammate.write({ "assets/b.hasset": "B2" });
    const art = teammate.commitAndPush("More art", "art");
    const storage = await server.storage();
    const repository = await clone(storage, { depth: 10 });
    // Switching to a branch only the remote has fetches it one commit deep: the copy is shallow from then on.
    await repository.switchBranch("art");
    expect(await repository.log({ limit: 50 })).toMatchObject({ commits: [{ id: art }], hasMore: true, shallow: true });
    await repository.switchBranch("main");
    expect((await storage.readText(".git/shallow")).trim()).toBe(art);

    server.requests.length = 0;
    for (const options of [{ limit: 50 }, { limit: 50, deepen: true }, { limit: 50, paths: ["assets/a.hasset"], deepen: true }]) {
      const page = await repository.log(options);
      expect(page.commits.map((commit) => commit.message.trim())).toEqual(["Two", "One"]);
      expect(page).toMatchObject({ hasMore: false, shallow: false });
    }
    expect(server.requests.filter((request) => request.origin === GIT_ORIGIN)).toEqual([]);
  });

  it("leaves no shallow boundary at a branch fetched one deep whose parent it already holds", async () => {
    server.seed({ "assets/a.hasset": "1" }, "One");
    server.seed({ "assets/a.hasset": "2" }, "Two");
    const teammate = server.teammate();
    teammate.checkout("art");
    teammate.write({ "assets/b.hasset": "B" });
    teammate.commitAndPush("Art", "art");
    const storage = await server.storage();
    const repository = await clone(storage, { depth: 10 });
    await repository.switchBranch("art");
    expect(await storage.exists(".git/shallow")).toBe(false);
    expect(await repository.log({ limit: 50 })).toMatchObject({ commits: [{ message: "Art\n" }, { message: "Two\n" }, { message: "One\n" }], hasMore: false, shallow: false });
  });

  it("opens on the branch the working copy's HEAD names, and refuses a detached HEAD", async () => {
    server.seed({ "assets/a.hasset": "A" });
    const storage = await server.storage();
    const repository = await clone(storage);
    await repository.createBranch("feature");
    const options = { storage, http: server.http, credential: server.credential(), repositoryUrl: REPOSITORY_URL, now: () => NOW };
    expect((await (await openRepository(options)).status()).branch).toBe("feature");
    expect(server.git(folder(storage), "symbolic-ref", "HEAD").trim()).toBe("refs/heads/feature");

    // Its first push makes the remote branch its upstream, as other Git apps read it.
    await storage.writeBinary("assets/a.hasset", encode("A2"));
    await repository.commit({ paths: ["assets/a.hasset"], message: "Feature", author: AUTHOR });
    await repository.push();
    expect(server.git(folder(storage), "config", "--get", "branch.feature.merge").trim()).toBe("refs/heads/feature");

    server.git(folder(storage), "checkout", "--quiet", "--detach");
    expect(await rejection(openRepository(options))).toMatchObject({ kind: "conflict", code: "detached-head" });
  });

  it("reads its packs again after releasing its caches, and not before", async () => {
    server.seed({ "assets/a.hasset": "A" });
    server.seed({ "assets/b.hasset": "B" });
    const { storage, reads } = countingStorage(await server.storage());
    const repository = await clone(storage);
    const packReads = () => reads.filter((path) => path.startsWith(".git/objects/pack/")).length;
    await repository.status();
    reads.length = 0;
    await repository.status();
    expect(packReads()).toBe(0);
    repository.releaseCaches();
    await repository.status();
    expect(packReads()).toBeGreaterThan(0);
    // Under the cap a fetch keeps them too.
    await repository.fetch();
    reads.length = 0;
    await repository.status();
    expect(packReads()).toBe(0);
  });

  it("releases its packs after a fetch once they pass the cap, never after a status", async () => {
    server.seed({ "assets/a.hasset": "A" });
    server.seed({ "assets/b.hasset": "B" });
    const { storage, reads } = countingStorage(await server.storage());
    const repository = await cloneRepository({
      storage, http: server.http, credential: server.credential(), repositoryUrl: REPOSITORY_URL, branch: "main", now: () => NOW, packCacheBytes: 1,
    });
    const packReads = () => reads.filter((path) => path.startsWith(".git/objects/pack/")).length;
    await repository.status();
    reads.length = 0;
    await repository.status();
    expect(packReads()).toBe(0);
    await repository.fetch();
    reads.length = 0;
    await repository.status();
    expect(packReads()).toBeGreaterThan(0);
  });

  it("empties the LFS scratch folder a killed app left when it opens", async () => {
    server.seed({ "assets/a.hasset": "A" });
    const storage = await server.storage();
    await clone(storage);
    // An object downloaded for reading, left when the app was killed before it was read and removed.
    await storage.writeBinary(`.git/lfs/tmp/${"c".repeat(64)}`, blobBytes(1, 4096));
    await openRepository({ storage, http: server.http, credential: server.credential(), repositoryUrl: REPOSITORY_URL, now: () => NOW });
    expect(existsSync(join(folder(storage), ".git/lfs/tmp"))).toBe(false);
  });

  it("reclaims downloads a killed app staged beside the blobs, never one young enough to be in flight", async () => {
    server.seed({ ".gitattributes": RULE, "assets/a.hasset": "A" });
    const storage = await server.storage();
    const repository = await clone(storage);
    const blobs = join(folder(storage), "assets/.blobs");
    mkdirSync(blobs, { recursive: true });
    const killed = ".haptic-0f8fad5b-d9cb-469f-a165-70867728950e.tmp";
    const running = ".haptic-7c9e6679-7425-40de-944b-e07fc1f90ae7.tmp";
    writeFileSync(join(blobs, killed), "partial");
    writeFileSync(join(blobs, running), "streaming");
    // The killed one was last written an hour ago; the running one moments ago.
    const hourAgo = new Date(Date.now() - 3_600_000);
    utimesSync(join(blobs, killed), hourAgo, hourAgo);

    // Remove Unused Files offers it with the rest...
    expect(await repository.removableLfsObjects({ references: () => [] })).toEqual([`assets/.blobs/${killed}`]);
    // ...and opening the copy removes it.
    await openRepository({ storage, http: server.http, credential: server.credential(), repositoryUrl: REPOSITORY_URL });
    expect(readdirSync(blobs).sort()).toEqual([running]);
  });

  it("types refused credentials, missing repositories and unreachable hosts", async () => {
    server.seed({ "assets/a.hasset": "A" });
    // The saved sign-in is refused: said so, apart from a 403 (no access) or no sign-in at all.
    expect(await rejection(clone(undefined, { token: "wrong" }))).toMatchObject({ kind: "auth", code: "credential-refused", status: 401 });
    const signedOut = cloneRepository({ storage: await server.storage(), http: server.http, credential: { current: async () => null, renew: async () => null }, repositoryUrl: REPOSITORY_URL, branch: "main" });
    expect(await rejection(signedOut)).toMatchObject({ kind: "auth", code: "no-credential" });
    const missing = cloneRepository({ storage: await server.storage(), http: server.http, credential: server.credential(), repositoryUrl: `${GIT_ORIGIN}/team/none.git`, branch: "main" });
    expect((await rejection(missing)).kind).toBe("not-found");
    const offline = cloneRepository({ storage: await server.storage(), http: server.http, credential: fixedCredential({ ...CREDENTIAL, origin: "https://elsewhere.test" }), repositoryUrl: "https://elsewhere.test/a/b.git", branch: "main" });
    expect((await rejection(offline)).kind).toBe("network");
    const storage = await server.storage();
    await storage.writeBinary("project.json", encode("{}"));
    expect((await rejection(clone(storage))).code).toBe("not-empty");
  });

  it("starts Publish's working copy afresh over the .git an interrupted Publish left, only when asked", async () => {
    const storage = await server.storage();
    const options = { storage, http: server.http, credential: server.credential(), repositoryUrl: REPOSITORY_URL, branch: "main", now: () => NOW };
    await storage.writeBinary("project.json", encode("{}"));
    // The interrupted Publish: a working copy and its first commit, never pushed.
    const interrupted = await initRepository(options);
    await interrupted.commit({ paths: ["project.json"], message: "Publish project", author: AUTHOR });
    expect((await rejection(initRepository(options))).code).toBe("repository-exists");
    const fresh = await initRepository({ ...options, replace: true });
    expect(await fresh.status()).toEqual({ branch: "main", head: null, changes: [{ path: "project.json", kind: "added" }] });
    const { commit } = await fresh.commit({ paths: ["project.json"], message: "Publish project", author: AUTHOR });
    expect(await fresh.push()).toEqual({ head: commit, uploaded: 0 });
  });

  describe("committed symbolic links", () => {
    it("clones without creating them, reports them, never writes through them, and keeps them in later commits", async () => {
      const outside = join(server.root, "outside.txt");
      writeFileSync(outside, "outside");
      const mate = server.teammate();
      mate.write({ "project.json": "{}", "assets/a.hasset": "A" });
      symlinkSync(outside, join(mate.dir, "assets", "evil.hasset"));
      symlinkSync("../../..", join(mate.dir, "assets", "up"));
      mate.commitAndPush("Links");

      const storage = await server.storage();
      const repository = await clone(storage);
      expect(await repository.status()).toEqual({
        branch: "main",
        head: expect.any(String),
        changes: [],
        skippedLinks: ["assets/evil.hasset", "assets/up"],
      });
      expect(readdirSync(join(folder(storage), "assets")).sort()).toEqual(["a.hasset"]);

      await storage.writeBinary("assets/a.hasset", encode("A2"));
      await repository.commit({ paths: ["assets/a.hasset"], message: "Edit", author: AUTHOR });
      await repository.push();
      expect(readFileSync(outside, "utf8")).toBe("outside");
      // Every Git still sees both links, as links (mode 120000), after the device's commit.
      const links = server.git(folder(storage), "ls-tree", "-r", "origin/main").split("\n").filter((line) => line.startsWith("120000"));
      expect(links.map((line) => line.split("\t")[1])).toEqual(["assets/evil.hasset", "assets/up"]);
      // A save at a link's path writes a plain file in the project, never the link's target.
      await storage.writeBinary("assets/evil.hasset", encode("saved"));
      expect(readFileSync(outside, "utf8")).toBe("outside");
      expect((await repository.status()).changes).toEqual([{ path: "assets/evil.hasset", kind: "modified" }]);
    });

    it("pulls a teammate's link with the files beside it, leaving the link out of the working tree", async () => {
      server.seed({ "project.json": "{}", "assets/a.hasset": "A" });
      const storage = await server.storage();
      const repository = await clone(storage);
      const outside = join(server.root, "outside.txt");
      writeFileSync(outside, "outside");
      const mate = server.teammate();
      symlinkSync(outside, join(mate.dir, "assets", "evil.hasset"));
      mate.write({ "assets/b.hasset": "B" });
      const remote = mate.commitAndPush("Link");

      expect(await repository.pull({ author: AUTHOR })).toEqual({ kind: "fast-forward", head: remote, changedPaths: ["assets/b.hasset"] });
      expect(text(await storage.readBinary("assets/b.hasset"))).toBe("B");
      expect(await storage.exists("assets/evil.hasset")).toBe(false);
      expect(await repository.status()).toEqual({ branch: "main", head: remote, changes: [], skippedLinks: ["assets/evil.hasset"] });
      expect(readFileSync(outside, "utf8")).toBe("outside");
    });
  });

  describe("adoption (Haptic runs Git in this working copy)", () => {
    it("is recorded in the Git config of every copy Clone and Publish make, as any Git reads it", async () => {
      server.seed({ "assets/a.hasset": "A" });
      const cloned = await server.storage();
      await clone(cloned);
      const published = await server.storage();
      await published.writeBinary("project.json", encode("{}"));
      await initRepository({ storage: published, http: server.http, credential: server.credential(), repositoryUrl: REPOSITORY_URL, branch: "main" });

      for (const storage of [cloned, published]) {
        expect(await readAdoption(storage)).toBe(true);
        expect(server.git(folder(storage), "config", "--get", "haptic.integrated").trim()).toBe("true");
      }
    });

    it("reads a working copy another Git app made as not adopted, and records or clears the answer, keeping the rest of its config", async () => {
      const storage = await server.storage();
      const dir = folder(storage);
      server.git(dir, "init", "--quiet", "--initial-branch=main");
      server.git(dir, "remote", "add", "origin", REPOSITORY_URL);
      expect(await readAdoption(storage)).toBe(false);

      await setAdoption(storage, true);
      expect(await readAdoption(storage)).toBe(true);
      expect(server.git(dir, "config", "--get", "haptic.integrated").trim()).toBe("true");
      await setAdoption(storage, false);
      expect(await readAdoption(storage)).toBe(false);
      expect(() => server.git(dir, "config", "--get", "haptic.integrated")).toThrow();
      expect(server.git(dir, "config", "--get", "remote.origin.url").trim()).toBe(REPOSITORY_URL);

      // Git's own spellings of true count, and so does an entry another Git app wrote.
      server.git(dir, "config", "haptic.integrated", "yes");
      expect(await readAdoption(storage)).toBe(true);
      server.git(dir, "config", "haptic.integrated", "false");
      expect(await readAdoption(storage)).toBe(false);
    });

    it("reads a folder without .git as not adopted", async () => {
      expect(await readAdoption(await server.storage())).toBe(false);
    });
  });
});

/** Clones over the test server's native file transfer (Node streams, as the desktop main process runs them) unless `files` replaces it. */
function cloneNative(storage: ProjectStorage, options: { signal?: AbortSignal; files?: FileTransferClient } = {}) {
  return clone(storage, { ...options, files: options.files ?? server.files(storage) });
}

/** What went through JavaScript storage under `.blobs`. */
/** LFS objects read or written through JavaScript storage (not the `.gitignore` lookups Git makes in every folder). */
const blobIo = (paths: readonly string[]) => paths.filter((path) => /\.blobs\/[0-9a-f]{64}$/.test(path));

/**
 * LFS objects travel through native HTTP as whole bodies (the web build's
 * path, and any host without a file transfer) or through the host's native
 * file transfer. Both must give the same repository; the native one must
 * move no object byte through JavaScript storage.
 */
describe.each(["whole-body", "native"] as const)("GitRepository's LFS objects over %s transfers", { timeout: 60_000 }, (transport) => {
  const native = transport === "native";
  const cloneOver = (storage: ProjectStorage) => (native ? cloneNative(storage) : clone(storage));

  it("clones shallow with LFS objects downloaded, and reads no unchanged file for status", async () => {
    const texture = blobBytes(1, 300_000);
    server.seed({ ".gitattributes": RULE, "project.json": "{}\n", "assets/a.hasset": "A" });
    server.seed({ "assets/b.hasset": "B", [blobPath(texture)]: texture });
    const { storage, reads, writes } = countingStorage(await server.storage());
    const repository = await cloneOver(storage);
    expect(blobIo(writes)).toEqual(native ? [] : [blobPath(texture)]);
    expect(repository.lastOperation.transfer.received).toBeGreaterThanOrEqual(300_000);

    expect(text(await storage.readBinary("assets/b.hasset"))).toBe("B");
    expect(await storage.readBinary(blobPath(texture))).toEqual(texture);
    expect(server.git(server.bare, "rev-list", "--count", "main").trim()).toBe("2");
    expect((await repository.log({ limit: 10 })).commits.map((commit) => commit.message.trim())).toEqual(["Seed"]);

    reads.length = 0;
    const status = await repository.status();
    expect(status.changes).toEqual([]);
    expect(reads.filter((path) => !path.startsWith(".git/"))).toEqual([]);
    expect(repository.lastOperation.storage).toMatchObject({ workingReads: 0, pointerReads: 0 });
  });

  it("pushes after uploading only the LFS objects the server lacks, never sending the stored credential to the store", async () => {
    const kept = blobBytes(4, 50_000);
    server.seed({ ".gitattributes": RULE, "assets/a.hasset": "A", [blobPath(kept)]: kept });
    const { storage, reads } = countingStorage(await server.storage());
    const repository = await cloneOver(storage);
    const added = blobBytes(5, 120_000);
    await storage.writeBinary(blobPath(added), added);
    // The same object under a plugin's content root: the server already has it.
    await storage.writeBinary(blobPath(kept, "plugins/p/assets"), kept);
    await storage.writeBinary("assets/a.hasset", encode("A2"));
    const { commit } = await repository.commit({ paths: [blobPath(added), blobPath(kept, "plugins/p/assets"), "assets/a.hasset"], message: "Add", author: AUTHOR });
    server.requests.length = 0;
    reads.length = 0;

    expect(await repository.push()).toEqual({ head: commit, uploaded: 1 });
    expect(blobIo(reads)).toEqual(native ? [] : [blobPath(added)]);
    expect(repository.lastOperation.transfer.sent).toBeGreaterThanOrEqual(120_000);
    expect(server.git(server.bare, "rev-parse", "main").trim()).toBe(commit);
    expect(server.objects.get(blobPath(added).slice(-64))).toEqual(added);
    const toStore = server.requests.filter((request) => request.origin === STORAGE_ORIGIN);
    expect(toStore.map((request) => `${request.method} ${request.path}`)).toEqual([`PUT /objects/${blobPath(added).slice(-64)}`]);
    expect(toStore.every((request) => request.authorization === STORAGE_AUTHORIZATION)).toBe(true);
    const toGit = server.requests.filter((request) => request.origin === GIT_ORIGIN);
    expect(toGit.every((request) => request.authorization?.startsWith("Basic "))).toBe(true);
    // Smart HTTP identifies as a Git client, not as the WebView native HTTP would otherwise name.
    expect(toGit.filter((request) => !request.path.includes("/info/lfs/")).map((request) => request.userAgent?.split("@")[0])).toEqual(["git/isomorphic-git", "git/isomorphic-git"]);
  });

  it("fast-forwards, writing incoming files and downloading only LFS objects that are missing", async () => {
    const kept = blobBytes(6, 40_000);
    server.seed({ ".gitattributes": RULE, "assets/a.hasset": "A", "assets/b.hasset": "B", [blobPath(kept)]: kept });
    const { storage, writes } = countingStorage(await server.storage());
    const repository = await cloneOver(storage);
    const teammate = server.teammate();
    const added = blobBytes(7, 90_000);
    teammate.write({ "assets/a.hasset": "A2", "assets/new.hasset": "N", [blobPath(added)]: added, [blobPath(kept, "plugins/p/assets")]: kept });
    teammate.remove("assets/b.hasset");
    const remote = teammate.commitAndPush("Teammate");
    // Already on this device (another content root holds the same object): never downloaded.
    await storage.writeBinary(blobPath(kept, "plugins/p/assets"), kept);
    server.requests.length = 0;
    writes.length = 0;

    const result = await repository.pull({ author: AUTHOR });
    expect(result).toEqual({
      kind: "fast-forward",
      head: remote,
      changedPaths: [blobPath(added), "assets/a.hasset", "assets/b.hasset", "assets/new.hasset", blobPath(kept, "plugins/p/assets")],
    });
    expect(blobIo(writes)).toEqual(native ? [] : [blobPath(added)]);
    expect(text(await storage.readBinary("assets/a.hasset"))).toBe("A2");
    expect(await storage.exists("assets/b.hasset")).toBe(false);
    expect(await storage.readBinary(blobPath(added))).toEqual(added);
    expect(server.requests.filter((request) => request.origin === STORAGE_ORIGIN).map((request) => request.path)).toEqual([`/objects/${blobPath(added).slice(-64)}`]);
    expect((await repository.status()).changes).toEqual([]);
    expect(server.git(folder(storage), "rev-parse", "HEAD").trim()).toBe(remote);
  });

  it("reads a file as a commit holds it, and an LFS object's own bytes, leaving nothing behind", async () => {
    const texture = blobBytes(8, 10_000);
    const first = server.seed({ ".gitattributes": RULE, "assets/a.hasset": "A", [blobPath(texture)]: texture });
    const storage = await server.storage();
    const repository = await cloneOver(storage);
    await storage.writeBinary("assets/a.hasset", encode("A2"));
    await repository.commit({ paths: ["assets/a.hasset"], message: "Edit", author: AUTHOR });

    expect(text(await repository.readFile("assets/a.hasset", first))).toBe("A");
    expect(await repository.readFile(blobPath(texture), first)).toEqual(texture);
    await storage.remove(blobPath(texture));
    expect(await repository.readFile(blobPath(texture), first)).toEqual(texture);
    expect(await repository.readLfsObject(blobPath(texture), texture.byteLength)).toEqual(texture);
    expect(await repository.readFile("assets/missing.hasset", first)).toBeNull();
    // Never written to the working tree; a native download's scratch file is gone once read.
    expect(await storage.exists(blobPath(texture))).toBe(false);
    const scratch = join(folder(storage), ".git/lfs/tmp");
    expect(existsSync(scratch) ? readdirSync(scratch) : []).toEqual([]);
  });

  it("downloads missing LFS objects into their files, through JavaScript only without a native transfer", async () => {
    const texture = blobBytes(9, 64_000);
    const mesh = blobBytes(11, 32_000);
    server.seed({ ".gitattributes": RULE, [blobPath(texture)]: texture, [blobPath(mesh)]: mesh });
    const { storage, reads, writes } = countingStorage(await server.storage());
    const repository = await cloneOver(storage);
    await storage.remove(blobPath(texture));
    // A damaged copy: another size, so it is downloaded again without being read.
    await storage.writeBinary(blobPath(mesh), mesh.slice(0, 100));
    server.requests.length = 0;
    reads.length = 0;
    writes.length = 0;

    const files = [{ path: blobPath(texture), size: texture.byteLength }, { path: blobPath(mesh), size: mesh.byteLength }];
    await repository.downloadLfsObjects(files);
    expect(await storage.readBinary(blobPath(texture))).toEqual(texture);
    expect(await storage.readBinary(blobPath(mesh))).toEqual(mesh);
    expect(blobIo(reads)).toEqual([blobPath(texture), blobPath(mesh)]);
    expect(blobIo(writes)).toEqual(native ? [] : [blobPath(texture), blobPath(mesh)]);
    expect((await repository.status()).changes).toEqual([]);
    // A present file of the object's size is never fetched again.
    await repository.downloadLfsObjects(files);
    expect(server.requests.filter((request) => request.origin === STORAGE_ORIGIN)).toHaveLength(2);
  });

  it("reads a working copy's LFS file only when it has the object's size", async () => {
    const texture = blobBytes(12, 20_000);
    server.seed({ ".gitattributes": RULE, [blobPath(texture)]: texture });
    const { storage, reads } = countingStorage(await server.storage());
    const repository = await cloneOver(storage);
    await storage.writeBinary(blobPath(texture), texture.slice(0, 10));
    reads.length = 0;
    expect(await repository.readLfsObject(blobPath(texture), texture.byteLength)).toEqual(texture);
    expect(blobIo(reads)).toEqual([]);
  });
});

describe("GitRepository's LFS objects over the native file transfer", { timeout: 60_000 }, () => {
  it("leaves no object or temporary file when a clone is cancelled mid-download", async () => {
    const texture = blobBytes(10, 4 * 1024 * 1024);
    server.seed({ ".gitattributes": RULE, "project.json": "{}\n", [blobPath(texture)]: texture });
    const storage = await server.storage();
    const controller = new AbortController();
    const files = server.files(storage);
    let progressed = 0;
    // Cancel once the first bytes are on disk, as Cancel in the Clone dialog would.
    const cancelling: FileTransferClient = (request) => files({
      ...request,
      onProgress: (bytes) => {
        progressed = bytes;
        controller.abort();
      },
    });

    const error = await rejection(cloneNative(storage, { files: cancelling, signal: controller.signal }));
    expect(error.kind).toBe("cancelled");
    expect(progressed).toBeGreaterThan(0);
    // On disk: the adapter's listings hide staged `.haptic-*.tmp` files.
    expect(readdirSync(join(folder(storage), "assets/.blobs"))).toEqual([]);
  });

  it("refuses an object that arrives damaged and keeps no file of it", async () => {
    const texture = blobBytes(11, 20_000);
    server.seed({ ".gitattributes": RULE, [blobPath(texture)]: texture });
    // The store now holds other bytes under the object's name.
    server.objects.set(blobPath(texture).slice(-64), blobBytes(12, 20_000));
    const storage = await server.storage();

    const error = await rejection(cloneNative(storage));
    expect([error.kind, error.code]).toEqual(["lfs", "lfs-object-corrupt"]);
    // On disk: the adapter's listings hide staged `.haptic-*.tmp` files.
    expect(readdirSync(join(folder(storage), "assets/.blobs"))).toEqual([]);
  });
});
