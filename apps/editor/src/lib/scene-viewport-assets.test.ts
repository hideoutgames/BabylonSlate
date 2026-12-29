import { describe, expect, it, vi } from "vitest";
import { createActor, createDefaultScene, createText2DComponent, richTextImageGuids } from "@haptic/core";
import { encodeAssetDocument, readAssetDocumentHeader, type ChunkEntry, type IndexedAsset } from "@haptic/assets";
import {
  changedTextureEncodings,
  sceneViewportAssetKey,
  sceneViewportFonts,
  sceneViewportRootGuids,
  sceneViewportTextureEncodings,
  stableViewportPayloadRevisions,
  viewportPayloadRevisions,
  viewportWorkingDocumentKey,
} from "./scene-viewport-assets";

// Counts the parses of a Rich Text's markup.
vi.mock("@haptic/core", async (original) => {
  const core = await original<typeof import("@haptic/core")>();
  return { ...core, richTextImageGuids: vi.fn(core.richTextImageGuids) };
});

function chunk(id: string, kind: string, sha256: string): ChunkEntry {
  return { id, kind, mime: "application/octet-stream", sha256, byteLength: 4, locator: { inline: { offset: 0, length: 4 } } };
}

async function indexed(type: string, guid: string, payload: Record<string, unknown>, chunks: ChunkEntry[]): Promise<IndexedAsset> {
  const header = readAssetDocumentHeader(await encodeAssetDocument({ type, guid, name: guid, version: 1, payload }));
  return { rootId: "project", path: `assets/${guid}.hasset`, header: { ...header, payload, chunks } };
}

const sourceChunk = (sha: string) => chunk("pixels", "pixels", sha);
const ktx2Chunk = (sha: string) => chunk("ktx2:abc", "ktx2", sha);

describe("viewport Texture keys", () => {
  it("stay equal through encode progress and a committed KTX2, and change for a reimport or a setting", async () => {
    const queued = await indexed("Texture", "tex", { usage: "albedo", compressionState: "pending" }, [sourceChunk("a")]);
    const key = (asset: IndexedAsset) => sceneViewportAssetKey([], [asset]);
    const before = key(queued);

    const failed = await indexed("Texture", "tex", { usage: "albedo", compressionState: "encode_failed", encodeError: "boom" }, [sourceChunk("a")]);
    const committed = await indexed("Texture", "tex", {
      usage: "albedo", compressionState: "compressed", encodeWallMs: 40, ktx2ChunkId: "ktx2:abc",
      ktx2Width: 4, ktx2Height: 4, ktx2BlockAlign: 4, ktx2Sha256: "k",
    }, [sourceChunk("a"), ktx2Chunk("k")]);
    expect([failed, committed].map(key)).toEqual([before, before]);

    const reimported = await indexed("Texture", "tex", { usage: "albedo", compressionState: "pending" }, [sourceChunk("b")]);
    const retuned = await indexed("Texture", "tex", { usage: "normal", compressionState: "pending" }, [sourceChunk("a")]);
    expect(key(reimported)).not.toBe(before);
    expect(key(retuned)).not.toBe(before);
  });

  it("still follow every payload field of other resources", async () => {
    const material = (compressionState: string) => indexed("Material", "mat", { compressionState }, []);
    const key = (asset: IndexedAsset) => sceneViewportAssetKey([], [asset]);
    expect(key(await material("a"))).not.toBe(key(await material("b")));
  });
});

describe("sceneViewportFonts", () => {
  it("lists each Font once per representation, in the same order whatever the actors' is", () => {
    const text = (id: string, fontAssetGuid: string, renderer: string) => createActor(id, id, { components: [{ ...createText2DComponent("text"), properties: { fontAssetGuid, renderer } }] });
    const actors = [text("a", "font-b", "msdf"), text("b", "font-a", "bitmap"), text("c", "font-b", "bitmap"), text("d", "font-b", "msdf")];
    const fonts = (order: typeof actors) => sceneViewportFonts({ ...createDefaultScene(), actors: order });
    expect(fonts(actors)).toEqual([["font-a", "bitmap"], ["font-b", "bitmap"], ["font-b", "msdf"]]);
    expect(fonts([...actors].reverse())).toEqual(fonts(actors));
  });
});

describe("viewport resource key", () => {
  it("lists every resource by guid with its payload and chunks, and a Texture without its encode bookkeeping", async () => {
    const material = await indexed("Material", "mat", { value: 1 }, []);
    const texture = await indexed("Texture", "tex", { usage: "albedo", compressionState: "pending" }, [sourceChunk("a")]);
    const sprite = await indexed("Sprite", "sprite", {}, [chunk("frames", "frames", "f")]);
    const resources = sceneViewportAssetKey([], [texture, material, sprite]).split("\n")[1];
    expect(resources).toBe(
      '[["mat","Material",{"value":1},[]],["sprite","Sprite",{},[["frames","f"]]],["tex","Texture",[["usage","albedo"]],["pixels:a"]]]',
    );
  });

  it("serializes a resource whose header did not change once, however often the others change", async () => {
    let serialized = 0;
    const saved = await indexed("Material", "stable", {}, []);
    const stable: IndexedAsset = {
      ...saved,
      header: { ...saved.header, payload: { toJSON: () => { serialized += 1; return { graph: 1 }; } } },
    };
    const key = async (value: number) => sceneViewportAssetKey([], [stable, await indexed("Material", "other", { value }, [])]);

    const first = await key(1);
    const second = await key(2);
    expect(second).not.toBe(first);
    expect(second).toContain('["stable","Material",{"graph":1},[]]');
    expect(second).toContain('["other","Material",{"value":2},[]]');
    expect(serialized).toBe(1);
  });
});

describe("viewport payload revisions", () => {
  it("follow the saved header, or the open document that collection prefers", async () => {
    const map = await indexed("Tilemap", "map", { layers: 1 }, []);
    const water = await indexed("Water", "water", {}, []);
    const material = await indexed("Material", "mat", {}, []);
    const saved = viewportPayloadRevisions([map, water, material], []);
    expect([...saved.keys()].sort()).toEqual(["map", "water"]);
    expect(viewportPayloadRevisions([material, water, map], [])).toEqual(saved);

    const edited = await indexed("Tilemap", "map", { layers: 2 }, []);
    expect(viewportPayloadRevisions([edited], []).get("map")).not.toBe(saved.get("map"));

    const tab = (content: unknown) => [{ ref: { kind: "tilemap", path: map.path }, content }];
    const content = { layers: 3 };
    const open = viewportPayloadRevisions([map], tab(content)).get("map");
    expect(open).not.toBe(saved.get("map"));
    expect(viewportPayloadRevisions([map], tab(content)).get("map")).toBe(open);
    expect(viewportPayloadRevisions([map], tab({ layers: 4 })).get("map")).not.toBe(open);
    // A tab with nothing loaded yet leaves collection reading the saved asset.
    expect(viewportPayloadRevisions([map], tab(null)).get("map")).toBe(saved.get("map"));
    // A tab holding something that is not a document gives no revision to remember.
    expect(viewportPayloadRevisions([map], tab("text")).has("map")).toBe(false);
  });

  it("keep only the revisions that did not move across a collection", () => {
    const before = new Map([["a", "1"], ["b", "1"], ["gone", "1"]]);
    const after = new Map([["a", "1"], ["b", "2"], ["new", "1"]]);
    expect(stableViewportPayloadRevisions(before, after)).toEqual(new Map([["a", "1"]]));
  });
});

describe("viewport Texture encodings", () => {
  it("name only the installed Textures whose stored encoding changed", async () => {
    const source = await indexed("Texture", "tex", { compressionState: "pending" }, [sourceChunk("a")]);
    const other = await indexed("Texture", "other", { compressionState: "pending" }, [sourceChunk("c")]);
    const unused = await indexed("Texture", "unused", { compressionState: "pending" }, [sourceChunk("d")]);
    const applied = sceneViewportTextureEncodings([source, other]);

    // A failed encode rewrites the header without changing how the Texture is stored.
    const failed = await indexed("Texture", "tex", { compressionState: "encode_failed", encodeError: "boom" }, [sourceChunk("a")]);
    expect(changedTextureEncodings(applied, sceneViewportTextureEncodings([failed, other, unused]))).toEqual([]);

    const committed = await indexed("Texture", "tex", { compressionState: "compressed", ktx2ChunkId: "ktx2:abc" }, [sourceChunk("a"), ktx2Chunk("k")]);
    const unusedCommit = await indexed("Texture", "unused", { compressionState: "compressed", ktx2ChunkId: "ktx2:abc" }, [sourceChunk("d"), ktx2Chunk("k")]);
    expect(changedTextureEncodings(applied, sceneViewportTextureEncodings([committed, other, unusedCommit]))).toEqual(["tex"]);
  });
});

describe("viewportOpenDocumentKey", () => {
  it("invalidates when unsaved Material, Model, Sprite or Font tabs edit their content", async () => {
    const { viewportOpenDocumentKey } = await import("./scene-viewport-assets");
    const matV1 = { nodes: [] };
    const matV2 = { nodes: [{ id: "n1" }] };
    const modelV1 = { materialSlots: [] };
    const base = viewportOpenDocumentKey([
      { ref: { kind: "material", path: "assets/Mat.material.hasset" }, content: matV1 },
      { ref: { kind: "model", path: "assets/Box.model.hasset" }, content: modelV1 },
    ]);
    // Identical references in different order produce the same key.
    const reordered = viewportOpenDocumentKey([
      { ref: { kind: "model", path: "assets/Box.model.hasset" }, content: modelV1 },
      { ref: { kind: "material", path: "assets/Mat.material.hasset" }, content: matV1 },
    ]);
    expect(reordered).toBe(base);
    // Replacing an open Material tab's content invalidates the key.
    const edited = viewportOpenDocumentKey([
      { ref: { kind: "material", path: "assets/Mat.material.hasset" }, content: matV2 },
      { ref: { kind: "model", path: "assets/Box.model.hasset" }, content: modelV1 },
    ]);
    expect(edited).not.toBe(base);
  });
});

describe("sceneViewportRootGuids", () => {
  it("names every asset the components read, and parses each Rich Text once", () => {
    const scene = createDefaultScene();
    const components = [["2DRichTextComponent", { text: "[img=coin size=14]" }], ["2DRichTextComponent", { text: "[img=gem size=14]", materialGuid: "ink" }], ["SpriteComponent", { assetGuid: "hero" }],
      ["MeshComponent", { assetGuid: "rock", materialGuid: "ground" }], ["WaterLakeComponent", { assetGuid: "lake" }], ["AreaRectLightComponent", { textureGuid: "panel" }]] as const;
    scene.actors = components.map(([classId, properties], index) => createActor(`a${index}`, classId, { components: [{ id: `c${index}`, classId, properties }] }));
    vi.mocked(richTextImageGuids).mockClear();
    expect([...sceneViewportRootGuids(scene)].sort()).toEqual(["coin", "gem", "ground", "hero", "ink", "lake", "panel", "rock"]);
    expect(vi.mocked(richTextImageGuids).mock.calls).toEqual([["[img=coin size=14]"], ["[img=gem size=14]"]]);
  });
});

describe("viewportWorkingDocumentKey", () => {
  const instance = (guid: string, parentGuid: string) => indexed("MaterialInstance", guid, { kind: "materialInstance", name: guid, parentGuid, domain: "ui", overrides: {} }, []);
  const open = (asset: IndexedAsset, content: object, kind = "material-instance") => ({ ref: { kind, path: asset.path }, content });

  it("follows an unsaved edit through a chain of Material Instances to the root Material, and ignores assets the viewport does not reach", async () => {
    // The panel uses `tint`, an instance of `soft`, an instance of `base`; `other` is unrelated.
    const assets = [await instance("tint", "soft"), await instance("soft", "base"),
      await indexed("Material", "base", { kind: "material", name: "base" }, []), await indexed("Material", "other", { kind: "material", name: "other" }, [])];
    const [, , base, other] = assets;
    const key = (docs: Parameters<typeof viewportWorkingDocumentKey>[2]) => viewportWorkingDocumentKey(["tint"], assets, docs);

    expect(key([])).toBe("");
    const edited = key([open(base!, { kind: "material", name: "base", edit: 1 }, "material")]);
    expect(edited).not.toBe("");
    expect(key([open(base!, { kind: "material", name: "base", edit: 2 }, "material")])).not.toBe(edited);
    // An open tab outside the closure is not part of the key.
    expect(key([open(other!, { kind: "material", name: "other" }, "material")])).toBe("");
    // Tilemaps are patched in live; their tab never makes the viewport collect again.
    expect(key([open(base!, {}, "tilemap")])).toBe("");
  });

  it("follows a reference an open document has only in its unsaved content, and stops on a reference cycle", async () => {
    const loopA = await instance("a", "b");
    const loopB = await instance("b", "a");
    const other = await indexed("Material", "other", { kind: "material", name: "other" }, []);
    const assets = [loopA, loopB, other];
    expect(viewportWorkingDocumentKey(["a"], assets, [])).toBe("");
    // `b` now names `other` in its unsaved tab, so an open `other` is reached through it.
    const docs = [open(loopB, { kind: "materialInstance", name: "b", parentGuid: "other", domain: "ui", overrides: {} }),
      open(other, { kind: "material", name: "other" }, "material")];
    expect(viewportWorkingDocumentKey(["a"], assets, docs).split("\n").map((part) => part.split("=")[0])).toEqual(["b", "other"]);
  });
});
