import { afterEach, describe, expect, it, vi } from "vitest";
import { contentBrowserContextActions } from "./content-browser-helpers";
import { codeExternalEditorHost, openCodeSourceExternally } from "./code-external-editor";

const host = globalThis as { haptic?: unknown };

afterEach(() => {
  delete host.haptic;
});

describe("Open in External Editor", () => {
  it("is offered for one Code asset only where the host opens project files", () => {
    const actions = (canOpenExternally: boolean, singleAssetType: string) =>
      contentBrowserContextActions({ assetCount: 1, folderCount: 0, singleAssetType, assetTypes: [singleAssetType], canOpenExternally });
    expect(actions(true, "Code")).toContain("open-external-editor");
    expect(actions(false, "Code")).not.toContain("open-external-editor");
    expect(actions(true, "Class")).not.toContain("open-external-editor");
  });

  it("has no host on the web, and on the desktop app opens the asset's .ts", async () => {
    expect(codeExternalEditorHost()).toBeNull();
    const openPath = vi.fn(async () => {});
    host.haptic = { userData: { readSettings: async () => null, writeSettings: async () => {} }, projectFiles: { openPath, onChanged: () => () => {} } };
    const desktop = codeExternalEditorHost();
    expect(desktop).not.toBeNull();
    await openCodeSourceExternally(desktop!, "assets/Code/Mover.code.hasset");
    expect(openPath).toHaveBeenCalledWith("assets/Code/Mover.ts");
  });
});
