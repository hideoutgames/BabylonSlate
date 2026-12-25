import { describe, expect, it } from "vitest";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { projectContentRoot } from "./content-root";
import { encodeGlbJsonBin } from "./importers";
import { AssetRegistry } from "./registry";
import { pngFixture } from "./test-support/png-fixture";

const EDGE = 200;

/** 200 x 200 RGB numbers that do not compress: past the size at which a chunk goes to the blob store. */
function texture(): Uint8Array {
  let state = 1;
  const next = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state >>> 24; };
  return pngFixture({ width: EDGE, height: EDGE, colorType: 2, bitDepth: 8, rows: Array.from({ length: EDGE }, () => Array.from({ length: EDGE * 3 }, next)) });
}

/** A 60 x 60 grid of quads that carries the texture, as an exporter writes it. */
function mesh(): Uint8Array {
  const side = 60, across = side + 1, image = texture();
  const positions = new Float32Array(Array.from({ length: across * across }, (_, index) => [index % across, ((index * 37) % 11) / 10, Math.floor(index / across)]).flat());
  const indices = new Uint32Array(Array.from({ length: side * side }, (_, quad) => {
    const corner = Math.floor(quad / side) * across + (quad % side);
    return [corner, corner + across, corner + 1, corner + 1, corner + across, corner + across + 1];
  }).flat());
  const bin = new Uint8Array(positions.byteLength + indices.byteLength + image.byteLength);
  bin.set(new Uint8Array(positions.buffer));
  bin.set(new Uint8Array(indices.buffer), positions.byteLength);
  bin.set(image, positions.byteLength + indices.byteLength);
  return encodeGlbJsonBin({
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ name: "Grid", pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }], textures: [{ source: 0 }], images: [{ bufferView: 2, mimeType: "image/png", name: "Grid" }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: across * across, type: "VEC3", min: [0, 0, 0], max: [side, 1, side] },
      { bufferView: 1, componentType: 5125, count: indices.length, type: "SCALAR" },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positions.byteLength }, { buffer: 0, byteOffset: positions.byteLength, byteLength: indices.byteLength },
      { buffer: 0, byteOffset: positions.byteLength + indices.byteLength, byteLength: image.byteLength },
    ],
    buffers: [{ byteLength: bin.byteLength }],
  }, bin);
}

async function importInto(fileName: string, bytes: Uint8Array, ownsBytes: boolean) {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("test.hproject");
  await storage.mkdir("assets", true);
  const registry = new AssetRegistry(storage);
  await registry.mountRoot(projectContentRoot());
  const assets = await registry.importFile("project", "", fileName, bytes, { ownsBytes });
  const stored: string[] = [];
  for (const { header } of assets) {
    for (const chunk of header.chunks) {
      // A document names the import's new guids.
      if (chunk.id === "document") continue;
      // Read back, which checks the bytes in storage against the digest.
      stored.push(`${header.type} ${chunk.id} ${(await registry.readChunk(header.guid, chunk.id)).byteLength} ${chunk.sha256}`);
    }
  }
  return stored;
}

/** Recorded before imports emptied anything. */
const PIXELS = "Texture pixels 120300 39d49f23f8b3afbb7a2d7a1b119c1e17397c7886bf9a00bcbf68a90b23ab62bd";

describe("the bytes an import stores", () => {
  it.each([false, true])("are the same for a texture and a mesh, whether or not the import may empty the file's (ownsBytes %s)", async (ownsBytes) => {
    const png = texture(), glb = mesh();
    expect(await importInto("Noise.png", png, ownsBytes)).toEqual([PIXELS]);
    expect(await importInto("Grid.glb", glb, ownsBytes)).toEqual([
      "Model source 252104 d3456d7b690e5a5d9facc007ae56abfe73f591dd5524c0a6c589f562eb14ee5f",
      PIXELS,
    ]);
    expect([png.byteLength, glb.byteLength].every((length) => (length === 0) === ownsBytes)).toBe(true);
  });

  it("are given up when the import fails or is cancelled too", async () => {
    const cancelled = new AbortController();
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("test.hproject");
    await storage.mkdir("assets", true);
    const made: Uint8Array[] = [];
    const registry = new AssetRegistry(storage, {
      runImport: async (fileName, bytes, options) => {
        const results = await (await import("./importers")).importByExtension(fileName, bytes, options);
        for (const { chunks } of results) for (const chunk of chunks) made.push(chunk.data = chunk.data.slice());
        cancelled.abort();
        return results;
      },
    });
    await registry.mountRoot(projectContentRoot());
    const glb = mesh(), broken = new Uint8Array([1, 2, 3]);
    await expect(registry.importFile("project", "", "Grid.glb", glb, { ownsBytes: true, signal: cancelled.signal })).rejects.toMatchObject({ name: "AbortError" });
    await expect(registry.importFile("project", "", "Broken.glb", broken, { ownsBytes: true })).rejects.toThrow();
    expect(made).toHaveLength(2);
    expect([glb, broken, ...made].map((bytes) => bytes.byteLength)).toEqual([0, 0, 0, 0]);
    expect(registry.list()).toEqual([]);
  });
});
