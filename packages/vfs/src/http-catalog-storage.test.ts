import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpCatalogStorageAdapter, type HttpStorageCatalog } from "./http-catalog-storage";

async function catalog(): Promise<HttpStorageCatalog> {
  const hash = async (bytes: number[]) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)))].map(value => value.toString(16).padStart(2, "0")).join("");
  return { version: 1, files: [{ path: "pack/large.hasset", size: 6, revision: "asset-one", parts: [
    { offset: 0, length: 2, file: "header", sha256: await hash([1, 2]) },
    { offset: 2, length: 4, file: "payload", sha256: await hash([3, 4, 5, 6]) },
  ] }] };
}

/** The same catalog, hashed without the global crypto a test may remove. */
async function catalogWithNodeHashes(): Promise<HttpStorageCatalog> {
  vi.stubGlobal("crypto", webcrypto);
  const result = await catalog();
  vi.stubGlobal("crypto", {});
  return result;
}

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("HTTP catalog storage", () => {
  it("rejects an already cancelled read before allocating its content or fetching", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const storage = new HttpCatalogStorageAdapter(await catalog(), { baseUrl: "/", fetch: fetcher });
    const controller = new AbortController();
    controller.abort();
    await expect(storage.readBinaryRange("pack/large.hasset", 2, 4, undefined, { signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError", cause: controller.signal.reason, actualBytesRead: 0 });
    expect(fetcher).not.toHaveBeenCalled();
    expect(storage.getReadMetrics()).toMatchObject({ rangeReads: 1, requestedBytes: 4, actualBytesRead: 0 });
  });

  it("browses without fetching files and reads independent header/chunk objects on ordinary static hosts", async () => {
    const fetcher = vi.fn<typeof fetch>(async function (this: unknown, input) {
      expect(this).toBeUndefined();
      return new Response(new Uint8Array(String(input).endsWith("header") ? [1, 2] : [3, 4, 5, 6]));
    });
    const storage = new HttpCatalogStorageAdapter(await catalog(), { baseUrl: "/content/", fetch: fetcher });
    expect(await storage.readdir(".")).toEqual([{ name: "pack", isDir: true }]);
    expect(await storage.stat("pack/large.hasset")).toMatchObject({ size: 6 });
    expect(fetcher).not.toHaveBeenCalled();
    const header = await storage.readBinaryRange("pack/large.hasset", 0, 2);
    expect(header.bytes).toEqual(new Uint8Array([1, 2]));
    expect(fetcher).toHaveBeenCalledExactlyOnceWith("/content/header", undefined);
    expect(storage.getReadMetrics()).toMatchObject({ actualBytesRead: 2, fullReads: 0 });
    const chunk = await storage.readBinaryRange("pack/large.hasset", 2, 4, header.revision);
    expect(chunk.bytes).toEqual(new Uint8Array([3, 4, 5, 6]));
    await expect(storage.readBinaryRange("pack/large.hasset", 0, 2, "old")).rejects.toThrow(/revision/i);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("validates HTTP ranges and slices the whole part when a host ignores Range", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(new Uint8Array([4, 5]), {
      status: 206, headers: { "Content-Range": "bytes 1-2/4", "Content-Length": "2" },
    })).mockResolvedValueOnce(new Response(new Uint8Array([3, 4, 5, 6]), { status: 200 }))
      .mockResolvedValueOnce(new Response(new Uint8Array([4, 5]), { status: 206, headers: { "Content-Range": "bytes 0-1/4" } }))
      .mockResolvedValueOnce(new Response(new Uint8Array([3, 4, 5, 7]), { status: 200 }))
      .mockResolvedValueOnce(new Response(new Uint8Array([4, 5]), { status: 404 }));
    const storage = new HttpCatalogStorageAdapter(await catalog(), { baseUrl: "/", fetch: fetcher });
    expect((await storage.readBinaryRange("pack/large.hasset", 3, 2)).bytes).toEqual(new Uint8Array([4, 5]));
    expect(fetcher).toHaveBeenCalledWith("/payload", { headers: { Range: "bytes=1-2" } });
    // Range ignored: the whole part arrives with 200, is hash-checked and sliced.
    expect((await storage.readBinaryRange("pack/large.hasset", 3, 2)).bytes).toEqual(new Uint8Array([4, 5]));
    await expect(storage.readBinaryRange("pack/large.hasset", 3, 2)).rejects.toThrow(/bounded HTTP/i);
    await expect(storage.readBinaryRange("pack/large.hasset", 3, 2)).rejects.toThrow(/hash mismatch/i);
    await expect(storage.readBinaryRange("pack/large.hasset", 3, 2)).rejects.toThrow(/bounded HTTP.*404/i);
    expect(storage.getReadMetrics().actualBytesRead).toBe(2 + 4 + 4);
  });

  it.each([
    ["no Content-Length", {}],
    ["a Content-Length for other bytes", { "Content-Length": "999" }],
  ] as const)("accepts the right bytes with %s", async (_label, headers) => {
    const storage = new HttpCatalogStorageAdapter(await catalog(), {
      baseUrl: "/", fetch: async () => new Response(new Uint8Array([3, 4, 5, 6]), { headers }),
    });
    expect((await storage.readBinaryRange("pack/large.hasset", 2, 4)).bytes).toEqual(new Uint8Array([3, 4, 5, 6]));
  });

  it("reads responses that expose no readable stream through arrayBuffer", async () => {
    const bodyless = (bytes: number[]) => ({
      status: 200, headers: new Headers(), body: null, arrayBuffer: async () => new Uint8Array(bytes).buffer,
    }) as unknown as Response;
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(bodyless([3, 4, 5, 6]))
      .mockResolvedValueOnce(bodyless([3, 4, 5]))
      .mockResolvedValueOnce(bodyless([3, 4, 5, 6, 7]));
    const storage = new HttpCatalogStorageAdapter(await catalog(), { baseUrl: "/", fetch: fetcher });
    expect((await storage.readBinaryRange("pack/large.hasset", 2, 4)).bytes).toEqual(new Uint8Array([3, 4, 5, 6]));
    await expect(storage.readBinaryRange("pack/large.hasset", 2, 4)).rejects.toThrow(/truncated/i);
    await expect(storage.readBinaryRange("pack/large.hasset", 2, 4)).rejects.toThrow(/exceeded/i);
    expect(storage.getReadMetrics().actualBytesRead).toBe(4 + 3 + 5);
  });

  it("rejects an app shell's HTML page served for a content path and reports the failure", async () => {
    const failures: Array<[string, string]> = [];
    const storage = new HttpCatalogStorageAdapter(await catalog(), {
      baseUrl: "/",
      fetch: async () => new Response("<!doctype html><html></html>", { headers: { "Content-Type": "text/html" } }),
      onReadFailure: (path, error) => failures.push([path, (error as Error).message]),
    });
    await expect(storage.readBinaryRange("pack/large.hasset", 2, 4)).rejects.toThrow(/web page/i);
    expect(failures).toEqual([["pack/large.hasset", expect.stringMatching(/web page/i)]]);
  });

  it("does not report a cancelled read as a failure", async () => {
    const onReadFailure = vi.fn();
    const storage = new HttpCatalogStorageAdapter(await catalog(), { baseUrl: "/", fetch: vi.fn<typeof fetch>(), onReadFailure });
    const controller = new AbortController();
    controller.abort();
    await expect(storage.readBinaryRange("pack/large.hasset", 2, 4, undefined, { signal: controller.signal })).rejects.toThrow();
    expect(onReadFailure).not.toHaveBeenCalled();
  });

  it("checks content by exact length when Web Crypto is unavailable", async () => {
    vi.stubGlobal("crypto", {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const storage = new HttpCatalogStorageAdapter(await catalogWithNodeHashes(), {
      baseUrl: "/", fetch: async (input) => new Response(new Uint8Array(String(input).endsWith("payload") ? [3, 4, 5, 6] : [3, 4, 5])),
    });
    expect((await storage.readBinaryRange("pack/large.hasset", 2, 4)).bytes).toEqual(new Uint8Array([3, 4, 5, 6]));
    await expect(storage.readBinaryRange("pack/large.hasset", 0, 2)).rejects.toThrow(/exceeded/i);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("accepts browser-decoded full objects from compressed static hosting", async () => {
    const storage = new HttpCatalogStorageAdapter(await catalog(), {
      baseUrl: "/", fetch: async () => new Response(new Uint8Array([3, 4, 5, 6]), {
        headers: { "Content-Encoding": "gzip", "Content-Length": "24" },
      }),
    });
    expect((await storage.readBinaryRange("pack/large.hasset", 2, 4)).bytes).toEqual(new Uint8Array([3, 4, 5, 6]));
    expect(storage.getReadMetrics().actualBytesRead).toBe(4);
  });

  it.each([
    [[3, 4, 5], /truncated/i, 3],
    [[3, 4, 5, 6, 7], /exceeded/i, 5],
    [[7, 7, 7, 7], /hash mismatch/i, 4],
  ] as const)("rejects corrupt payload responses and accounts discarded bytes", async (bytes, error, actualBytesRead) => {
    const storage = new HttpCatalogStorageAdapter(await catalog(), {
      baseUrl: "/", fetch: async () => new Response(new Uint8Array(bytes)),
    });
    await expect(storage.readBinaryRange("pack/large.hasset", 2, 4)).rejects.toThrow(error);
    expect(storage.getReadMetrics().actualBytesRead).toBe(actualBytesRead);
  });
});
