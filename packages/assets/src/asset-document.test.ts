import { describe, expect, it, vi } from "vitest";
import { MemoryStorageAdapter } from "@haptic/vfs";
import {
  decodeAssetDocument,
  DOCUMENT_CHUNK_ID,
  encodeAssetDocument,
  extraChunksFromDecoded,
  isAssetDocumentPath,
  readAssetDocumentHeader,
  readStoredAssetDocument,
} from "./asset-document";
import { createVfsBlobStore } from "./blob-store";
import { decodeHasset, encodeHasset } from "./hasset";
import { BLOBS_DIR } from "./hproject";
import { sha256Hex } from "./bytes";

const scene = {
  type: "Scene",
  name: "main.scene",
  guid: "scene-guid",
  version: 1,
  payload: { meshes: [{ id: "cube", type: "box", position: [0, 0, 0] }] },
};

describe("asset documents", () => {
  it("round-trips an editor document through .hasset", async () => {
    const bytes = await encodeAssetDocument(scene);
    const decoded = await decodeAssetDocument(bytes);
    expect(decoded).toEqual(scene);
  });

  it("reads a small stored document in one read when its size is known, and refuses a damaged one", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("StoredDocument");
    const bytes = await encodeAssetDocument(scene);
    await storage.writeBinary("assets/main.hasset", bytes);
    const read = vi.spyOn(storage, "readBinaryRange");
    expect(await readStoredAssetDocument(storage, "assets/main.hasset", { sizeHint: bytes.byteLength })).toEqual(scene);
    expect(read).toHaveBeenCalledTimes(1);
    // A size the file no longer has costs reads, never the document.
    expect(await readStoredAssetDocument(storage, "assets/main.hasset", { sizeHint: bytes.byteLength + 9 })).toEqual(scene);
    expect(await readStoredAssetDocument(storage, "assets/main.hasset", { sizeHint: bytes.byteLength - 9 })).toEqual(scene);

    const damaged = bytes.slice();
    damaged[damaged.length - 5]! ^= 1;
    await storage.writeBinary("assets/main.hasset", damaged);
    await expect(readStoredAssetDocument(storage, "assets/main.hasset", { sizeHint: damaged.byteLength })).rejects.toThrow(/Hash mismatch for chunk document/);
  });

  it("reads type and version from the header without decoding chunks", async () => {
    const bytes = await encodeAssetDocument(scene);
    const header = readAssetDocumentHeader(bytes);
    expect(header.type).toBe("Scene");
    expect(header.version).toBe(1);
    expect(header.chunks.map((c) => c.id)).toEqual([DOCUMENT_CHUNK_ID]);
  });

  it("encodes deterministically for identical payloads", async () => {
    const a = await encodeAssetDocument(scene);
    const b = await encodeAssetDocument({
      ...scene,
      payload: { meshes: scene.payload.meshes },
    });
    expect(a).toEqual(b);
  });

  it("rejects assets without a document chunk or header payload", async () => {
    const bytes = await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [],
        guid: "font-1",
        type: "Font",
        name: "Ui",
        engineVersion: "0.0.0",
        version: 1,
        mode: "thin",
        dependencies: [],
        parentClass: null,
        payload: {},
      },
      chunks: [
        {
          id: "source",
          kind: "font",
          mime: "font/woff2",
          data: new Uint8Array([1, 2, 3]),
        },
      ],
    });
    await expect(decodeAssetDocument(bytes)).rejects.toThrow(
      /header payload/,
    );
  });

  it("opens imported Audio with an empty header payload and no document chunk", async () => {
    const source = new Uint8Array([1, 2, 3, 4]);
    const bytes = await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [],
        guid: "audio-1",
        type: "Audio",
        name: "Beep",
        engineVersion: "0.0.0",
        version: 1,
        mode: "thin",
        dependencies: [],
        parentClass: null,
        payload: {},
      },
      chunks: [
        {
          id: "source",
          kind: "audio",
          mime: "audio/wav",
          data: source,
        },
      ],
    });
    const decoded = await decodeAssetDocument(bytes);
    expect(decoded.type).toBe("Audio");
    expect(decoded.payload).toEqual({});
    expect(decoded.guid).toBe("audio-1");
  });


  it("opens imported assets that store payload in the header (no document chunk)", async () => {
    const bytes = await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [],
        guid: "font-1",
        type: "Font",
        name: "Ui",
        engineVersion: "0.0.0",
        version: 1,
        mode: "thin",
        dependencies: [],
        parentClass: null,
        payload: { family: "Ui", weight: 400, style: "normal" },
      },
      chunks: [
        {
          id: "source",
          kind: "font",
          mime: "font/woff2",
          data: new Uint8Array([10, 11, 12]),
        },
      ],
    });
    const decoded = await decodeAssetDocument(bytes);
    expect(decoded.payload.family).toBe("Ui");
    expect(decoded.guid).toBe("font-1");
  });

  it("keeps headerMeta on the scanned header next to the document chunk", async () => {
    const bytes = await encodeAssetDocument(
      {
        type: "Sprite",
        name: "Hero",
        guid: "sprite-1",
        version: 1,
        payload: { name: "Hero", frames: [] },
      },
      { headerMeta: { name: "Hero" } },
    );
    const header = readAssetDocumentHeader(bytes);
    expect(header.type).toBe("Sprite");
    // A Sprite header also lists the atlases it samples.
    expect(header.payload).toEqual({ name: "Hero", atlasTextures: [] });
    expect(header.chunks.map((chunk) => chunk.id)).toEqual([DOCUMENT_CHUNK_ID]);
    const decoded = await decodeAssetDocument(bytes);
    expect(decoded.payload.name).toBe("Hero");
  });

  it("writes supplied deferred references canonically onto the scanned header", async () => {
    const bytes = await encodeAssetDocument(
      {
        type: "Material",
        name: "Rock",
        guid: "mat-1",
        version: 1,
        payload: { domain: "surface", nodes: [], edges: [] },
      },
      { dependencies: ["tex-albedo", "fn-tint", "tex-albedo"] },
    );
    const header = readAssetDocumentHeader(bytes);
    expect(header.dependencies).toEqual(["fn-tint", "tex-albedo"]);
    expect(header.requiredDependencies).toEqual([]);
  });

  it("writes settings payloads onto the header without a document chunk", async () => {
    const pixels = new Uint8Array([1, 2, 3, 4]);
    const bytes = await encodeAssetDocument(
      {
        type: "Texture",
        name: "hero",
        guid: "tex-1",
        version: 1,
        payload: { usage: "albedo", compressionState: "compressed" },
      },
      {
        extraChunks: [
          { id: "pixels", kind: "image", mime: "image/png", data: pixels },
        ],
        headerPayload: { usage: "pixelArt", compressionState: "compressed" },
      },
    );
    const header = readAssetDocumentHeader(bytes);
    expect(header.type).toBe("Texture");
    expect(header.payload).toEqual({
      usage: "pixelArt",
      compressionState: "compressed",
    });
    expect(header.chunks.map((chunk) => chunk.id)).toEqual(["pixels"]);
    const decoded = await decodeAssetDocument(bytes);
    expect(decoded.payload.usage).toBe("pixelArt");
  });

  it("keeps non-document chunks when re-encoding an imported font", async () => {
    const source = new Uint8Array([10, 11, 12]);
    const imported = await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [],
        guid: "font-1",
        type: "Font",
        name: "Ui",
        engineVersion: "0.0.0",
        version: 1,
        mode: "thin",
        dependencies: [],
        parentClass: null,
        payload: { family: "Ui" },
      },
      chunks: [
        { id: "source", kind: "font", mime: "font/woff2", data: source },
      ],
    });
    const decoded = await decodeHasset(imported);
    const extra = extraChunksFromDecoded(decoded);
    expect(extra).toHaveLength(1);
    expect(extra[0]!.id).toBe("source");

    const saved = await encodeAssetDocument(
      {
        type: "Font",
        name: "Ui",
        guid: "font-1",
        version: 1,
        payload: { family: "Ui Display" },
      },
      { extraChunks: extra },
    );
    const roundTrip = await decodeHasset(saved);
    expect(roundTrip.chunks.get("source")).toEqual(source);
    const document = await decodeAssetDocument(saved);
    expect(document.payload.family).toBe("Ui Display");
  });

  it("externalises large chunks to the blob store and reads them back", async () => {
    const big = "x".repeat(100 * 1024);
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Blobs.hproject");
    const blobs = createVfsBlobStore(storage);
    const bytes = await encodeAssetDocument(
      { ...scene, payload: { notes: big } },
      { blobs },
    );
    const header = readAssetDocumentHeader(bytes);
    expect(header.chunks[0]!.locator).toHaveProperty("blob");
    expect(await blobs.hasBlob(header.chunks[0]!.sha256)).toBe(true);

    const decoded = await decodeAssetDocument(bytes, { blobs });
    expect(decoded.payload.notes).toBe(big);
  });

  it("recognises asset document paths", () => {
    expect(isAssetDocumentPath("assets/main.scene.hasset")).toBe(true);
    expect(isAssetDocumentPath("scenes/main.scene.json")).toBe(false);
  });
});

describe("vfs blob store", () => {
  async function boundStorage() {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("Blobs.hproject");
    return storage;
  }

  it("writes content-addressed blobs under assets/.blobs", async () => {
    const storage = await boundStorage();
    const blobs = createVfsBlobStore(storage);
    const data = new Uint8Array([1, 2, 3]);
    const hash = await sha256Hex(data);

    await blobs.writeBlob(hash, data);
    expect(await storage.exists(`${BLOBS_DIR}/${hash}`)).toBe(true);
    expect(await blobs.readBlob(hash)).toEqual(data);
    expect(await blobs.hasBlob(hash)).toBe(true);
  });

  it("treats blobs as immutable and never rewrites an existing hash", async () => {
    const storage = await boundStorage();
    const blobs = createVfsBlobStore(storage);
    const data = new Uint8Array([9, 9]);
    const hash = await sha256Hex(data);

    await blobs.writeBlob(hash, data);
    await blobs.writeBlob(hash, new Uint8Array([7]));
    expect(await blobs.readBlob(hash)).toEqual(data);
  });

  it("reports missing blobs", async () => {
    const blobs = createVfsBlobStore(await boundStorage());
    await expect(blobs.readBlob("nope")).rejects.toThrow(`File not found: ${BLOBS_DIR}/nope`);
  });

  it("keeps unchanged large chunks out of a re-save", async () => {
    const storage = await boundStorage();
    const blobs = createVfsBlobStore(storage);
    const payload = { notes: "y".repeat(100 * 1024) };
    const writeBinary = vi.spyOn(storage, "writeBinary");

    await encodeAssetDocument({ ...scene, payload }, { blobs });
    const afterFirst = writeBinary.mock.calls.length;
    await encodeAssetDocument({ ...scene, payload }, { blobs });

    // Second save re-hashes but writes no blob bytes: the §19 mitigation that
    // keeps large immutable chunks out of every save.
    expect(writeBinary.mock.calls.length).toBe(afterFirst);
  });
});
