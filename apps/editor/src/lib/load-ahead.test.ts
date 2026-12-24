import { describe, expect, it, vi } from "vitest";
import { loadAhead } from "./load-ahead";

describe("loadAhead", () => {
  it("has the listed files on their way before they are asked for, a few at a time, each loaded once", async () => {
    let running = 0, most = 0;
    const load = vi.fn(async (path: string) => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running -= 1;
      return new TextEncoder().encode(path);
    });
    const paths = Array.from({ length: 9 }, (_, index) => `file-${index}`);
    const ahead = loadAhead(load, paths);
    expect(load.mock.calls.map(([path]) => path)).toEqual(paths.slice(0, 6));
    for (const path of [...paths, paths[2]!]) expect(new TextDecoder().decode(await ahead(path))).toBe(path);
    expect(load).toHaveBeenCalledTimes(9);
    expect(most).toBe(6);
  });

  it("loads a file that is not listed, or whose load ahead failed, when it is asked for", async () => {
    let online = false;
    const load = vi.fn((path: string) => online ? Promise.resolve(new Uint8Array([path.length])) : Promise.reject(new Error(`offline: ${path}`)));
    const ahead = loadAhead(load, ["a", "bb"]);
    await expect(ahead("a")).rejects.toThrow("offline: a");
    online = true;
    expect(await ahead("bb")).toEqual(new Uint8Array([2]));
    expect(await ahead("ccc")).toEqual(new Uint8Array([3]));
  });
});
