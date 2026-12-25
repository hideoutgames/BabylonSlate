import { describe, expect, it } from "vitest";
import type { HassetHeader } from "./hasset";
import { resolveGpuTexture, textureEncodeSettingsFor } from "./resolve-gpu-texture";
import { DEFAULT_TEXTURE_ENCODE_SETTINGS, textureEncodeChunkId } from "./texture-compression";
import { webpHeader } from "./test-support/image-headers";

function ktx2Header(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(32);
  bytes.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(20, width, true);
  view.setUint32(24, height, true);
  return bytes;
}

function chunk(id: string, kind: string): HassetHeader["chunks"][number] {
  return { id, kind, mime: kind === "ktx2" ? "image/ktx2" : "image/png", sha256: id, byteLength: 1, locator: { inline: { offset: 0, length: 1 } } };
}

function header(chunks: HassetHeader["chunks"], payload: Record<string, unknown> = {}): HassetHeader {
  return {
    dependencyMetadataVersion: 1, requiredDependencies: [],
    guid: "tex-1",
    type: "Texture",
    name: "Hero",
    engineVersion: "0.0.0",
    version: 1,
    mode: "thin",
    dependencies: [],
    payload,
    chunks,
  };
}

describe("resolveGpuTexture", () => {
  it("prefers the matching ktx2 chunk for authored downsample", async () => {
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    png.set([0, 0, 0, 13], 8);
    png.set([0x49, 0x48, 0x44, 0x52], 12);
    png[19] = 4;
    png[23] = 4;
    const chunks = [
      {
        id: "pixels",
        kind: "pixels",
        mime: "image/png",
        sha256: "aa",
        byteLength: 1, locator: { inline: { offset: 0, length: 1 } },
      },
      {
        id: "ktx2:stale",
        kind: "ktx2",
        mime: "image/ktx2",
        sha256: "old",
        byteLength: 1, locator: { inline: { offset: 1, length: 1 } },
      },
    ];
    const asset = header(chunks, {
      usage: "albedo",
      downsample: 1,
      ktx2ChunkId: "ktx2:stale",
      width: 4,
      height: 4,
    });
    const byId: Record<string, Uint8Array> = {
      pixels: png,
      "ktx2:stale": new Uint8Array([2, 3, 4]),
    };
    const resolved = await resolveGpuTexture({
      header: asset,
      readChunk: async (id) => byId[id] ?? null,
      editorLod: { enabled: false, quality: 0.5 },
    });
    expect(resolved?.kind).toBe("ktx2");
    expect(resolved?.chunkId).toBe("ktx2:stale");

    // The retained encode must stop being used when the author changes Usage.
    asset.payload.usage = "pixelArt";
    const pixelArt = await resolveGpuTexture({
      header: asset,
      readChunk: async (id) => byId[id] ?? null,
      editorLod: { enabled: true, quality: 0.5 },
    });
    expect(pixelArt?.kind).toBe("source");
    expect(pixelArt?.bytes).toBe(png);
    expect(pixelArt?.targetEdge).toBe(4);
    expect(pixelArt?.missingPreferred).toBe(false);

    // LUT samples address exact texels; a retained encode would grade wrongly. No other uncompressed Usage takes it either.
    for (const usage of ["colorGrading", "ui", "sprite", "font", "skybox"]) for (const enabled of [true, false]) {
      asset.payload.usage = usage;
      const source = await resolveGpuTexture({
        header: asset,
        readChunk: async (id) => byId[id] ?? null,
        editorLod: { enabled, quality: 0.5 },
      });
      expect(source?.kind, usage).toBe("source");
      expect(source?.bytes, usage).toBe(png);
    }
  });

  it("reads only the KTX2 it binds when the header records the Texture's size, and the source once it is the result", async () => {
    const pixels = new Uint8Array([1, 2, 3, 4]);
    const byId: Record<string, Uint8Array> = { pixels, "ktx2:retained": ktx2Header(64, 64) };
    const asset = header([chunk("pixels", "pixels"), chunk("ktx2:retained", "ktx2")], {
      usage: "albedo", ktx2ChunkId: "ktx2:retained", width: 64, height: 64,
    });
    const reads: string[] = [];
    const readChunk = async (id: string) => { reads.push(id); return byId[id] ?? null; };
    const resolved = await resolveGpuTexture({ header: asset, readChunk, editorLod: { enabled: false, quality: 1 } });
    expect(resolved).toMatchObject({ kind: "ktx2", chunkId: "ktx2:retained", sourceEdge: 64 });
    expect(reads).toEqual(["ktx2:retained"]);

    reads.length = 0;
    asset.payload.usage = "pixelArt";
    const exact = await resolveGpuTexture({ header: asset, readChunk, editorLod: { enabled: false, quality: 1 } });
    expect(exact).toMatchObject({ kind: "source", chunkId: "pixels", bytes: pixels });
    expect(reads).toEqual(["pixels"]);
  });

  it("never binds a block-misaligned KTX2 for a Particle Texture", async () => {
    const pixels = new Uint8Array([1, 2, 3, 4]);
    const byId: Record<string, Uint8Array> = {
      pixels,
      "ktx2:albedo": ktx2Header(1, 1),
    };
    const particle = header([chunk("pixels", "pixels"), chunk("ktx2:albedo", "ktx2")], {
      usage: "particle",
      width: 1,
      height: 1,
      ktx2ChunkId: "ktx2:albedo",
    });
    const readChunk = async (id: string) => byId[id] ?? null;

    // Only the retained encode from the earlier Albedo Usage exists.
    const stale = await resolveGpuTexture({ header: particle, readChunk, editorLod: { enabled: false, quality: 1 } });
    expect(stale?.kind).toBe("source");
    expect(stale?.bytes).toBe(pixels);
    expect(stale?.missingPreferred).toBe(true);

    // The Particle re-encode lands under the preferred id and is bound.
    const preferred = stale!.preferredChunkId!;
    byId[preferred] = ktx2Header(4, 4);
    particle.chunks.push(chunk(preferred, "ktx2"));
    const aligned = await resolveGpuTexture({ header: particle, readChunk, editorLod: { enabled: true, quality: 0.5 } });
    expect(aligned?.kind).toBe("ktx2");
    expect(aligned?.chunkId).toBe(preferred);
    expect(aligned?.missingPreferred).toBe(false);
  });

  it("falls back to the committed Particle encode when the preferred id drifts", async () => {
    // e.g. a project max dimension other than the default: the preferred id
    // misses, and the oldest (misaligned) KTX2 would otherwise be selected.
    const byId: Record<string, Uint8Array> = {
      pixels: new Uint8Array([1]),
      "ktx2:albedo": ktx2Header(1000, 750),
      "ktx2:particle": ktx2Header(1000, 752),
    };
    const particle = header(
      [chunk("pixels", "pixels"), chunk("ktx2:albedo", "ktx2"), chunk("ktx2:particle", "ktx2")],
      { usage: "particle", width: 1000, height: 750, ktx2ChunkId: "ktx2:particle" },
    );
    const resolved = await resolveGpuTexture({
      header: particle,
      readChunk: async (id) => byId[id] ?? null,
      editorLod: { enabled: false, quality: 1 },
    });
    expect(resolved?.kind).toBe("ktx2");
    expect(resolved?.chunkId).toBe("ktx2:particle");
    expect(resolved?.missingPreferred).toBe(true);

    // An older encode that happens to be on the grid too must not win.
    byId["ktx2:albedo"] = ktx2Header(500, 376);
    const aligned = await resolveGpuTexture({
      header: particle,
      readChunk: async (id) => byId[id] ?? null,
      editorLod: { enabled: false, quality: 1 },
    });
    expect(aligned?.chunkId).toBe("ktx2:particle");
  });

  it.each([false, true])("binds the encode of a Downsample below the LOD floor, not an older one kept beside it (editor LOD %s)", async (enabled) => {
    // 1/8 of 1024 encodes at 128, below the 256 the editor's LOD stops at.
    const payload = { usage: "albedo", downsample: 8, width: 1024, height: 1024 };
    const committed = await textureEncodeChunkId(textureEncodeSettingsFor(payload, DEFAULT_TEXTURE_ENCODE_SETTINGS), "albedo");
    const byId: Record<string, Uint8Array> = { pixels: new Uint8Array(4), "ktx2:full": ktx2Header(1024, 1024), [committed]: ktx2Header(128, 128) };
    const asset = header([chunk("pixels", "pixels"), chunk("ktx2:full", "ktx2"), chunk(committed, "ktx2")], { ...payload, ktx2ChunkId: committed });
    const resolved = await resolveGpuTexture({ header: asset, readChunk: async (id) => byId[id] ?? null, editorLod: { enabled, quality: 0.5 } });
    expect(resolved).toMatchObject({ kind: "ktx2", chunkId: committed, missingPreferred: false });
  });

  it("binds the committed encode, not the oldest kept one, while another encode is wanted", async () => {
    const byId: Record<string, Uint8Array> = { pixels: new Uint8Array(4), "ktx2:oldest": ktx2Header(1024, 1024), "ktx2:committed": ktx2Header(512, 512) };
    const asset = header([chunk("pixels", "pixels"), chunk("ktx2:oldest", "ktx2"), chunk("ktx2:committed", "ktx2")], {
      usage: "albedo", downsample: 4, width: 1024, height: 1024, ktx2ChunkId: "ktx2:committed",
    });
    const resolved = await resolveGpuTexture({ header: asset, readChunk: async (id) => byId[id] ?? null, editorLod: { enabled: false, quality: 1 } });
    expect(resolved).toMatchObject({ kind: "ktx2", chunkId: "ktx2:committed", missingPreferred: true });
  });

  it("does not bind a full-size KTX2 when editor LOD wants a smaller variant", async () => {
    const pixels = new Uint8Array([1, 2, 3, 4]);
    const asset = header(
      [
        {
          id: "pixels",
          kind: "pixels",
          mime: "image/png",
          sha256: "aa",
          byteLength: 4, locator: { inline: { offset: 0, length: 4 } },
        },
        {
          id: "ktx2:full",
          kind: "ktx2",
          mime: "image/ktx2",
          sha256: "full",
          byteLength: 1, locator: { inline: { offset: 1, length: 1 } },
        },
      ],
      {
        usage: "albedo",
        downsample: 1,
        ktx2ChunkId: "ktx2:full",
        width: 4096,
        height: 4096,
      },
    );
    const byId: Record<string, Uint8Array> = {
      pixels,
      "ktx2:full": new Uint8Array([9, 9, 9]),
    };
    const resolved = await resolveGpuTexture({
      header: asset,
      readChunk: async (id) => byId[id] ?? null,
      editorLod: { enabled: true, quality: 0.5 },
    });
    expect(resolved?.kind).toBe("source");
    expect(resolved?.chunkId).toBe("pixels");
    expect(resolved?.targetEdge).toBe(2048);
    expect(resolved?.missingPreferred).toBe(true);
  });

  it("keeps binding a size-less WebP Texture's committed encode under editor LOD", async () => {
    // Imported before WebP sizes were recorded: the registry committed it under
    // the project max (2048) id. The resolver must still prefer that id, so it
    // does not read the WebP's own size.
    const committed = "ktx2:34dad383eac5f9b6";
    const byId: Record<string, Uint8Array> = { pixels: webpHeader("VP8L", 30, 20), [committed]: ktx2Header(32, 20) };
    const asset = header([{ ...chunk("pixels", "pixels"), mime: "image/webp" }, chunk(committed, "ktx2")], {
      usage: "albedo",
      compressionState: "compressed",
      ktx2ChunkId: committed,
    });
    const resolved = await resolveGpuTexture({
      header: asset,
      readChunk: async (id) => byId[id] ?? null,
      // The quality `committed` was made with.
      encodeSettings: { ...DEFAULT_TEXTURE_ENCODE_SETTINGS, quality: 2 },
      editorLod: { enabled: true, quality: 1 },
    });
    expect(resolved?.kind).toBe("ktx2");
    expect(resolved?.chunkId).toBe(committed);
    expect(resolved?.missingPreferred).toBe(false);
  });
});
