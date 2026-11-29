import { afterEach, describe, expect, it, vi } from "vitest";
import { getProjectFilesHost } from "./project-files-host";

const host = globalThis as { haptic?: unknown };

afterEach(() => {
  delete host.haptic;
});

describe("getProjectFilesHost", () => {
  it("is null on the web, where no desktop preload exists", () => {
    expect(getProjectFilesHost()).toBeNull();
  });

  it("opens a project file and reports outside changes through the desktop preload", async () => {
    const openPath = vi.fn(async () => {});
    const stop = vi.fn();
    const onChanged = vi.fn(() => stop);
    host.haptic = { userData: { readSettings: async () => null, writeSettings: async () => {} }, projectFiles: { openPath, onChanged } };

    const files = getProjectFilesHost()!;
    await files.openExternally("assets/Code/Mover.ts");
    expect(openPath).toHaveBeenCalledWith("assets/Code/Mover.ts");
    const listener = () => {};
    expect(files.subscribeExternalChanges(listener)).toBe(stop);
    expect(onChanged).toHaveBeenCalledWith(listener);
  });
});
