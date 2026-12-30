import { describe, expect, it } from "vitest";
import type { IndexedAsset } from "@haptic/assets";
import { createActor, createDefaultScene, type SerializedComponent, type SerializedScene } from "@haptic/core";
import { collectViewportAssets, type ViewportAssetCollectors, type ViewportAssetOptions } from "./collect-viewport-assets";

const asset = (type: string, guid: string, requiredDependencies: string[] = []) => ({
  rootId: "project", path: `assets/${guid}.hasset`,
  header: { guid, type, name: guid, version: 1, payload: {}, chunks: [], requiredDependencies, dependencies: requiredDependencies },
}) as unknown as IndexedAsset;
const sceneWith = (...components: Array<[classId: string, properties: Record<string, unknown>]>): SerializedScene => ({
  ...createDefaultScene(),
  actors: components.map(([classId, properties], index) => createActor(`a${index}`, classId, { components: [{ id: `c${index}`, classId, properties } as SerializedComponent] })),
});

/** The project's collectors, each held until `release`, with what they were asked for in the order they were asked. */
function heldCollectors(openDocuments: unknown[] = []) {
  const asked: Array<[name: string, guids: string[]]> = [];
  let open = () => {};
  const gate = new Promise<void>((resolve) => { open = resolve; });
  const answer = <T>(name: string, value: T, guids: Iterable<string> = []) => { asked.push([name, [...guids]]); return gate.then(() => value); };
  const collectors = {
    collectEditorSpritePayloads: () => answer("sprites", new Map()),
    collectEditorTilemapContent: () => answer("tilemaps", { tilemaps: new Map(), tilesets: new Map() }),
    collectEditorWaterContent: (required) => answer("waters", new Map(required?.has("lake") ? [["lake", { materialGuid: "lake-surface" }]] : []) as never, required),
    collectEditorRenderTargets: (required) => answer("render targets", { renderTargets: new Map(), renderTargetTextures: new Map() }, required),
    collectEditorModelBytes: () => answer("model bytes", new Map()),
    collectEditorModelPayloads: () => answer("model payloads", new Map()),
    collectEditorMaterialLibrary: (_scene, _extraScenes, guids) => answer("materials", { documents: new Map(), functions: new Map(), textureGuids: ["bark", "moss"] }, guids),
    collectEditorTextureBytes: (_sprites, _tilesets, guids = []) => answer("textures", new Map(guids.map((guid) => [guid, new Uint8Array(1)])), guids),
    collectEditorTexturePixelSizes: () => new Map(),
    collectEditorFontFacetypeBytes: () => answer("facetype", new Map()),
    collectEditorAreaEmissions: () => answer("emissions", new Map()),
    collectEditorFontMsdfPair: () => answer("msdf", new Map()),
    collectEditorFontFaceEntries: () => answer("font faces", []),
    collectEditorFontCssStacks: () => { throw new Error("not read while collecting"); },
    getOpenDocuments: () => openDocuments as never,
  } satisfies ViewportAssetCollectors;
  return { asked, names: () => asked.map(([name]) => name), collectors, release: () => open() };
}
const CATALOG = [
  asset("Material", "wood", ["bark", "unwanted"]), asset("Texture", "bark"), asset("Texture", "moss"), asset("Texture", "unwanted"),
  asset("Water", "lake", ["lake-surface"]), asset("Water", "sea"), asset("Material", "lake-surface"),
];
const collect = (held: ReturnType<typeof heldCollectors>, scene: SerializedScene, options: Partial<ViewportAssetOptions> = {}) =>
  collectViewportAssets(scene, { collectors: held.collectors, catalog: CATALOG, ...options });

describe("collectViewportAssets", () => {
  it("starts every read at once, Materials and Textures included, and reads the Textures only the Materials name after", async () => {
    const held = heldCollectors();
    const work = collect(held, sceneWith(["MeshComponent", { materialGuid: "wood" }]));
    // Nothing has answered: the Scene viewport's loading time is these reads side by side, in this order.
    expect(held.names()).toEqual([
      "sprites", "tilemaps", "waters", "render targets", "model bytes", "model payloads", "materials", "textures", "facetype", "emissions", "msdf", "font faces",
    ]);
    expect(new Map(held.asked).get("materials")).toEqual(["wood"]);
    expect([...new Map(held.asked).get("textures")!].sort()).toEqual(["bark", "unwanted"]);
    held.release();
    // `unwanted` was read ahead from the saved header, but the Material no longer samples it.
    expect([...(await work).textureBytes.keys()].sort()).toEqual(["bark", "moss"]);
    expect(held.asked.at(-1)).toEqual(["textures", ["moss"]]);
  });

  it("waits for Models and Waters before Materials while one is open, whose unsaved Material no header names", async () => {
    const held = heldCollectors([{ ref: { kind: "water", path: "assets/lake.hasset" }, content: {} }]);
    const work = collect(held, sceneWith(["WaterLakeComponent", { assetGuid: "lake" }]));
    expect(held.names()).not.toContain("materials");
    held.release();
    expect([...(await work).waters.keys()]).toEqual(["lake"]);
    expect(new Map(held.asked).get("materials")).toEqual(["lake-surface"]);
  });

  it("reads the Render Target Texture an open Material names before it is saved", async () => {
    const held = heldCollectors([
      { ref: { kind: "material", path: "assets/wood.hasset" }, content: { nodes: [{ id: "t", type: "param.texture", properties: { textureGuid: "monitor" } }], edges: [] } },
    ]);
    const work = collect(held, sceneWith(["MeshComponent", { materialGuid: "wood" }]), {
      catalog: [...CATALOG, asset("RenderTargetTexture", "monitor", ["camera-image"]), asset("RenderTarget", "camera-image"), asset("RenderTargetTexture", "other")],
    });
    held.release();
    await work;
    expect(new Map(held.asked).get("render targets")).toEqual(expect.arrayContaining(["monitor", "camera-image"]));
    expect(new Map(held.asked).get("render targets")).not.toContain("other");
  });

  it("does not read ahead a Texture that only an area light's emission or a component's Class graph names", async () => {
    const catalog = [...CATALOG, asset("Texture", "panel"), asset("Texture", "screen"), asset("Class", "Gadget", ["icon"]), asset("Texture", "icon")];
    const read = async (...components: Parameters<typeof sceneWith>) => {
      const held = heldCollectors();
      const work = collect(held, sceneWith(["MeshComponent", { materialGuid: "wood" }], ...components), { catalog });
      const ahead = held.asked.filter(([name]) => name === "textures").flatMap(([, guids]) => guids).sort();
      held.release();
      await work;
      return { ahead, all: held.asked.filter(([name]) => name === "textures").flatMap(([, guids]) => guids).sort() };
    };
    // The emission is read as prepared pixels of its own (`collectEditorAreaEmissions`).
    expect(await read(["AreaRectLightComponent", { textureGuid: "panel" }], ["Gadget", {}])).toEqual({ ahead: ["bark", "unwanted"], all: ["bark", "moss", "unwanted"] });
    // A picture shown beside the light it emits is read ahead as any other.
    expect((await read(["AreaRectLightComponent", { textureGuid: "screen" }], ["2DTextureComponent", { textureGuid: "screen" }])).ahead).toEqual(["bark", "screen", "unwanted"]);
  });

  it("stops between its steps when the load is aborted", async () => {
    const held = heldCollectors();
    const controller = new AbortController();
    const work = collect(held, sceneWith(), { signal: controller.signal });
    controller.abort(new Error("superseded"));
    held.release();
    await expect(work).rejects.toThrow("superseded");
  });
});
