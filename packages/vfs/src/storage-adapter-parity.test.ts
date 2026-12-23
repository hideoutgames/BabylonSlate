/**
 * The behaviour every writable ProjectStorage adapter shares, run against each one that works headlessly:
 * Memory, Node on the real disk (desktop), OPFS over the memory OPFS double (web) and Documents over the
 * fake Capacitor filesystem (iPad, iPhone, Android). A project moves between platforms, so a path or a
 * listing must mean the same everywhere.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isStorageNotFound, type ProjectStorage } from "@haptic/core";
import { MemoryStorageAdapter } from "./memory-adapter";
import { NodeStorageAdapter } from "./node-adapter";
import { OpfsStorageAdapter } from "./web-adapter";
import { DocumentsStorageAdapter } from "./documents-adapter";
import { createMemoryOpfsRoot, opfsDirectoryName } from "./test-support/memory-opfs";
import { createFakeDocumentsFs } from "./test-support/fake-documents-fs";
import { createFakeWebLocks } from "./test-support/fake-web-locks";

interface Adapter {
  name: string;
  storage: ProjectStorage;
  /** Removes the bound project folder behind the adapter's back, as another app would; null where nothing else can. */
  removeFolderOutside: (() => Promise<void>) | null;
}

function memoryLocalStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => void map.delete(key),
    setItem: (key: string, value: string) => void map.set(key, String(value)),
  };
}

const folders: string[] = [];

async function adapters(): Promise<Adapter[]> {
  const memory = new MemoryStorageAdapter();
  await memory.openDocumentsProject("Parity");

  const base = mkdtempSync(join(tmpdir(), "haptic-parity-"));
  folders.push(base);
  const node = new NodeStorageAdapter(base);
  await node.openDocumentsProject("Parity");

  const opfsRoot = createMemoryOpfsRoot();
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => opfsRoot }, locks: createFakeWebLocks() });
  const opfs = new OpfsStorageAdapter();
  await opfs.openDocumentsProject("Parity");
  const opfsId = opfs.getCurrentFolder()!.id;

  const documentsFs = createFakeDocumentsFs();
  const documents = new DocumentsStorageAdapter({ fs: documentsFs });
  await documents.openDocumentsProject("Parity");

  return [
    { name: "memory", storage: memory, removeFolderOutside: null },
    { name: "node", storage: node, removeFolderOutside: async () => rmSync(join(base, "Parity"), { recursive: true, force: true }) },
    {
      name: "opfs",
      storage: opfs,
      removeFolderOutside: async () => {
        const root = opfsRoot as unknown as { removeEntry(name: string, options: object): Promise<void> };
        await root.removeEntry(await opfsDirectoryName(opfsId), { recursive: true });
      },
    },
    {
      name: "documents",
      storage: documents,
      removeFolderOutside: async () => {
        for (const key of [...documentsFs.tree.keys()]) if (key === "Projects/Parity" || key.startsWith("Projects/Parity/")) documentsFs.tree.delete(key);
      },
    },
  ];
}

/** What `run` gave on each adapter: its value, or the rejection's message (`not-found` for a missing path). */
async function outcomes(run: (storage: ProjectStorage) => Promise<unknown>): Promise<Record<string, unknown>> {
  const results: Record<string, unknown> = {};
  for (const adapter of await adapters()) {
    results[adapter.name] = await run(adapter.storage).catch((error: unknown) => (isStorageNotFound(error) ? "not-found" : `rejected: ${(error as Error).message}`));
  }
  return results;
}

const everywhere = (value: unknown) => ({ memory: value, node: value, opfs: value, documents: value });

describe("storage adapter parity", () => {
  beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    vi.stubGlobal("localStorage", memoryLocalStorage());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });

  it("reads back, under its plain spelling, a path written with doubled, leading, trailing or dot separators", async () => {
    for (const [written, plain] of [["a//b.txt", "a/b.txt"], ["/lead.txt", "lead.txt"], ["./dot.txt", "dot.txt"], ["a/./b2.txt", "a/b2.txt"], ["trail/", "trail"]]) {
      expect(await outcomes(async (storage) => {
        await storage.writeText(written!, "x");
        return storage.readText(plain!);
      }), written).toEqual(everywhere("x"));
    }
  });

  it("reads the project.json of a listed project without opening it, and rejects as not found for a folder that holds none", async () => {
    expect(await outcomes(async (storage) => {
      await storage.writeText("project.json", "parity");
      const opened = await storage.openDocumentsProject("Open");
      await storage.openDocumentsProject("Empty");
      await storage.openKnownFolder(opened);
      const listed = await storage.listProjects();
      const read = await Promise.all(listed.map(async (project) => [
        project.name,
        await storage.readStoredManifest!(project).catch((error: unknown) => (isStorageNotFound(error) ? "not-found" : String(error))),
      ]));
      return { read: read.sort(), bound: storage.getCurrentFolder()?.name };
    })).toEqual(everywhere({ read: [["Empty", "not-found"], ["Open", "not-found"], ["Parity", "parity"]], bound: "Open" }));
  });

  it("refuses .., a backslash and a NUL in a path", async () => {
    expect(await outcomes((storage) => storage.writeText("a/../../escape.txt", "x"))).toEqual(everywhere("rejected: Path escapes project root: a/../../escape.txt"));
    expect(await outcomes((storage) => storage.writeText("back\\slash.txt", "x")))
      .toEqual(everywhere("rejected: Path holds a backslash or NUL, which no project file can: back\\slash.txt"));
    expect(await outcomes((storage) => storage.writeText("nul\0.txt", "x")))
      .toEqual(everywhere("rejected: Path holds a backslash or NUL, which no project file can: nul\0.txt"));
  });

  it("writes a 255-byte name and a 512-byte path, and refuses one byte more of either", async () => {
    const name255 = `${"n".repeat(248)}.hasset`;
    expect(await outcomes(async (storage) => {
      await storage.writeText(`dir/${name255}`, "x");
      return storage.readText(`dir/${name255}`);
    })).toEqual(everywhere("x"));
    expect(await outcomes((storage) => storage.writeText(`dir/${"m".repeat(256)}`, "x")))
      .toEqual(everywhere(`rejected: The name "${"m".repeat(256)}" is longer than 255 bytes, which no project file can be.`));

    // 25 nested folders and a leaf name filling the path to exactly 512 bytes (macOS keeps 1,024 in all).
    const deep = Array.from({ length: 25 }, (_, index) => `folder${String(index).padStart(12, "0")}`).join("/");
    const exactly = `${deep}/${"l".repeat(512 - deep.length - 1)}`;
    expect(await outcomes(async (storage) => {
      await storage.writeText(exactly, "deep");
      return storage.readText(exactly);
    })).toEqual(everywhere("deep"));
    expect(await outcomes((storage) => storage.writeText(`${exactly}y`, "x")))
      .toEqual(everywhere(`rejected: The path "${exactly}y" is longer than 512 bytes, which no project file can be.`));
  });

  it("lists a folder in name order, whatever order its files were written in", async () => {
    expect(await outcomes(async (storage) => {
      for (const name of ["b", "A", "_z", "10", "9", "c"]) await storage.writeText(`dir/${name}`, name);
      return (await storage.readdir("dir")).map((entry) => entry.name);
    })).toEqual(everywhere(["10", "9", "A", "_z", "b", "c"]));
  });

  it("fails a save once the project folder is gone, without making the folder again", async () => {
    const results: Record<string, unknown> = {};
    for (const adapter of await adapters()) {
      if (!adapter.removeFolderOutside) continue;
      await adapter.storage.writeText("assets/a.hasset", "A");
      await adapter.removeFolderOutside();
      const write = await adapter.storage.writeText("assets/b.hasset", "B").then(() => "written", (error: unknown) => (isStorageNotFound(error) ? "not-found" : String(error)));
      const folder = await adapter.storage.mkdir("assets/new", true).then(() => "made", (error: unknown) => (isStorageNotFound(error) ? "not-found" : String(error)));
      results[adapter.name] = [write, folder, await adapter.storage.exists("assets")];
    }
    expect(results).toEqual({ node: ["not-found", "not-found", false], opfs: ["not-found", "not-found", false], documents: ["not-found", "not-found", false] });
  });

  it("names the missing project folder when a save on the device's disk fails for it", async () => {
    for (const adapter of await adapters()) {
      if (adapter.name !== "node" && adapter.name !== "documents") continue;
      await adapter.removeFolderOutside!();
      const error = await adapter.storage.writeText("assets/b.hasset", "B").then(() => null, (failure: unknown) => failure as Error);
      expect(error?.message, adapter.name).toMatch(/^The project folder \S*Parity is missing: it was deleted or moved outside Haptic\. Nothing was saved there\./);
    }
  });
});
