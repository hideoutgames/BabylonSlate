import { describe, expect, it, vi } from "vitest";
import { loadedModule } from "./loaded-module";

describe("loadedModule", () => {
  it("loads once, shared by the calls made meanwhile, and then gives the module without a promise", async () => {
    const module = { check: () => "checked" };
    const load = vi.fn(async () => module);
    const get = loadedModule(load);
    expect(await Promise.all([get(), get()])).toEqual([module, module]);
    expect(get()).toBe(module);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("loads again after a load that failed, for every call that shared it", async () => {
    const module = { check: () => "checked" };
    const load = vi.fn(async () => module).mockRejectedValueOnce(new Error("offline"));
    const get = loadedModule(load);
    const failed = await Promise.allSettled([get(), get()]);
    expect(failed.map((result) => result.status)).toEqual(["rejected", "rejected"]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(await get()).toBe(module);
    expect(get()).toBe(module);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
