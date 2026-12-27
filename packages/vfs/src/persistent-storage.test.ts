import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeWebLocks } from "./test-support/fake-web-locks";
import { createMemoryOpfsRoot } from "./test-support/memory-opfs";

/** A page: the storage it asks for, on a fresh copy of the modules, which ask once per page. */
async function openPage({ persisted = false, persist = async () => true }: { persisted?: boolean; persist?: () => Promise<boolean> } = {}) {
  const root = createMemoryOpfsRoot();
  const storage = { getDirectory: async () => root, persisted: vi.fn(async () => persisted), persist: vi.fn(persist) };
  vi.stubGlobal("navigator", { storage, locks: createFakeWebLocks() });
  vi.resetModules();
  const { OpfsStorageAdapter } = await import("./web-adapter");
  return { storage, OpfsStorageAdapter };
}

describe("persistent browser storage", () => {
  beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value),
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("asks once per page as a project in Browser Storage is created or opened", async () => {
    const { storage, OpfsStorageAdapter } = await openPage();
    const project = await new OpfsStorageAdapter().openDocumentsProject("First");
    await vi.waitFor(() => expect(storage.persist).toHaveBeenCalledTimes(1));
    const next = new OpfsStorageAdapter();
    await next.openDocumentsProject("Second");
    await next.openKnownFolder({ ...project, id: "opfs:Third", name: "Third" });
    expect([storage.persisted.mock.calls.length, storage.persist.mock.calls.length]).toEqual([1, 1]);
  });

  it("does not ask when the browser keeps it already, nor for a library such as thumbnails", async () => {
    const kept = await openPage({ persisted: true });
    await new kept.OpfsStorageAdapter().openDocumentsProject("Kept");
    await vi.waitFor(() => expect(kept.storage.persisted).toHaveBeenCalled());
    await Promise.resolve();
    expect(kept.storage.persist).not.toHaveBeenCalled();
    const library = await openPage();
    await new library.OpfsStorageAdapter({ library: true }).openDocumentsProject("__haptic_derived__");
    expect(library.storage.persisted).not.toHaveBeenCalled();
  });

  it("does not ask in the desktop and mobile apps", async () => {
    for (const platform of ["electron", "ios", "android"]) {
      vi.doMock("./platform", async (original) => ({ ...await original<object>(), getHostPlatform: () => platform }));
      const { storage, OpfsStorageAdapter } = await openPage();
      await new OpfsStorageAdapter().openDocumentsProject("App");
      expect(storage.persisted).not.toHaveBeenCalled();
    }
    vi.doUnmock("./platform");
  });

  it("opens the project all the same when the browser refuses or fails, and says nothing", async () => {
    const logged = [vi.spyOn(console, "error"), vi.spyOn(console, "warn")];
    for (const persist of [async () => false, async () => { throw new Error("not allowed"); }]) {
      const { storage, OpfsStorageAdapter } = await openPage({ persist });
      expect((await new OpfsStorageAdapter().openDocumentsProject("Plain")).name).toBe("Plain");
      await vi.waitFor(() => expect(storage.persist).toHaveBeenCalledTimes(1));
    }
    for (const log of logged) expect(log).not.toHaveBeenCalled();
  });
});
