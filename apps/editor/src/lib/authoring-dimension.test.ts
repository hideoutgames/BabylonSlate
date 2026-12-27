import { describe, expect, it, vi } from "vitest";
import { followedScene, knownAuthoringDimension, readAuthoringDimension } from "./authoring-dimension";

const tab = (id: string, physicsWorld?: "2d" | "3d", kind = "scene") => ({
  id, ref: { kind, path: `assets/${id}.hasset` },
  content: physicsWorld ? { viewportMode: physicsWorld, settings: { physicsWorld } } : null,
});

/** A registry of Scene files, each with the dimension it stores. */
function registry(scenes: Record<string, "2d" | "3d">) {
  const assets = new Map(Object.keys(scenes).map((guid) => [guid, { path: `assets/${guid}.hasset`, header: { guid } }]));
  const readAssetDocument = vi.fn(async (guid: string) => ({ payload: { viewportMode: scenes[guid], settings: { physicsWorld: scenes[guid] } } }));
  return {
    assets, readAssetDocument,
    api: { getByGuid: (guid: string) => assets.get(guid), getByPath: (path: string) => [...assets.values()].find((asset) => asset.path === path), readAssetDocument } as never,
  };
}
const FLAT = { viewportMode: "2d", physicsWorld: "2d" }, DEEP = { viewportMode: "3d", physicsWorld: "3d" };

describe("the dimension new Scenes and Classes are made for", () => {
  it("is the active Scene's, else the first open one's, whatever Scene Layer is open", () => {
    const known = (documents: ReturnType<typeof tab>[], active: string | null) => knownAuthoringDimension(followedScene(documents, active, "start", null), null);
    expect(known([tab("deep", "3d"), tab("flat", "2d")], "flat")).toEqual(FLAT);
    expect(known([tab("hud", "2d", "scene-layer"), tab("deep", "3d"), tab("flat", "2d")], "hud")).toEqual(DEEP);
  });

  it("is the Startup Scene's while no Scene is open, read once until its file changes", async () => {
    const scenes: Record<string, "2d" | "3d"> = { start: "2d" };
    const { api, assets, readAssetDocument } = registry(scenes);
    const followed = followedScene([tab("hero", undefined, "graph")], "hero", "start", api);
    expect(knownAuthoringDimension(followed, api)).toBeNull();
    expect(await readAuthoringDimension(followed, api)).toEqual(FLAT);
    expect(knownAuthoringDimension(followed, api)).toEqual(FLAT);
    await readAuthoringDimension(followed, api);
    expect(readAssetDocument).toHaveBeenCalledTimes(1);
    // A written file has a new index entry.
    scenes.start = "3d";
    assets.set("start", { ...assets.get("start")! });
    expect(await readAuthoringDimension(followed, api)).toEqual(DEEP);
  });

  it("is the open Scene's after a reload too, before its tab has read it", async () => {
    const { api } = registry({ level: "2d", start: "3d" });
    expect(await readAuthoringDimension(followedScene([tab("level")], null, "start", api), api)).toEqual(FLAT);
  });

  it("is 3D without a Startup Scene, and with one that is gone or cannot be read", async () => {
    const { api, readAssetDocument } = registry({ start: "2d" });
    expect(knownAuthoringDimension(followedScene([], null, null, api), api)).toEqual(DEEP);
    expect(knownAuthoringDimension(followedScene([], null, "gone", api), api)).toEqual(DEEP);
    readAssetDocument.mockRejectedValue(new Error("unreadable"));
    expect(await readAuthoringDimension(followedScene([], null, "start", api), api)).toEqual(DEEP);
  });
});
