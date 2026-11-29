import { afterEach, describe, expect, it, vi } from "vitest";
import { contentBrowserTileMenuItems, type ContentBrowserTileMenuDeps } from "./content-browser-tile-menu";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Copy Asset Reference", () => {
  it("copies the asset's path and guid as one Asset Reference", async () => {
    const written: string[] = [];
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: async (text: string) => { written.push(text); } } });
    const errors: Array<string | null> = [];
    const items = contentBrowserTileMenuItems({
      menuTargetGuidsRef: { current: ["rock-guid"] },
      menuTargetFoldersRef: { current: [] },
      assetRegistry: { getByGuid: (guid: string) => (guid === "rock-guid" ? { path: "assets/Textures/Rock.texture.hasset" } : undefined) },
      keybinds: new Map(),
      setOperationError: (error: string | null) => errors.push(error),
    } as unknown as ContentBrowserTileMenuDeps);
    const copy = items.find((item) => item.id === "copy-asset-reference")!;
    copy.onSelect();
    await vi.waitFor(() => expect(written).toEqual(["assets/Textures/Rock.texture.hasset#rock-guid"]));
    expect(errors).toEqual([]);
  });
});
