import { describe, expect, it } from "vitest";
import {
  sniffRasterImageMime,
  selectTextureChunk,
  playerFilesHaveKtx2Transcoder,
  KTX2_TRANSCODER_RELATIVE_FILES,
} from "./texture-loader";
import type { HassetHeader } from "./hasset";

const KTX2_PREFIX = new Uint8Array([
  0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a,
]);

function textureHeader(
  chunks: HassetHeader["chunks"],
): HassetHeader {
  return {
    dependencyMetadataVersion: 1, requiredDependencies: [],
    guid: "tex-1",
    type: "Texture",
    name: "Hero",
    engineVersion: "0.0.0",
    version: 1,
    mode: "thin",
    dependencies: [],
    payload: {},
    chunks,
  };
}

describe("sniffRasterImageMime", () => {
  it("recognizes JPEG, PNG, GIF, and WebP and rejects KTX2", () => {
    expect(sniffRasterImageMime(new Uint8Array([0xff, 0xd8, 0xff]))).toBe(
      "image/jpeg",
    );
    expect(
      sniffRasterImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    ).toBe("image/png");
    expect(sniffRasterImageMime(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))).toBe(
      "image/gif",
    );
    expect(
      sniffRasterImageMime(
        new Uint8Array([
          0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
        ]),
      ),
    ).toBe("image/webp");
    expect(sniffRasterImageMime(KTX2_PREFIX)).toBeNull();
    expect(sniffRasterImageMime(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});

describe("player KTX2 transcoder files", () => {
  it("requires every decoder and wasm file in the player map", () => {
    expect(KTX2_TRANSCODER_RELATIVE_FILES).toEqual([
      "ktx2/babylon.ktx2Decoder.js",
      "ktx2/msc_basis_transcoder.js",
      "ktx2/msc_basis_transcoder.wasm",
      "ktx2/uastc_astc.wasm",
      "ktx2/uastc_bc7.wasm",
      "ktx2/uastc_rgba8_unorm_v2.wasm",
      "ktx2/uastc_rgba8_srgb_v2.wasm",
      "ktx2/uastc_r8_unorm.wasm",
      "ktx2/uastc_rg8_unorm.wasm",
      "ktx2/zstddec.wasm",
    ]);
    const files = new Map<string, Uint8Array>([
      ["ktx2/babylon.ktx2Decoder.js", new Uint8Array([1])],
      ["ktx2/msc_basis_transcoder.js", new Uint8Array([1])],
      ["ktx2/msc_basis_transcoder.wasm", new Uint8Array([1])],
    ]);
    expect(playerFilesHaveKtx2Transcoder(files)).toBe(false);
    files.set("ktx2/uastc_astc.wasm", new Uint8Array([1]));
    files.set("ktx2/uastc_bc7.wasm", new Uint8Array([1]));
    files.set("ktx2/zstddec.wasm", new Uint8Array([1]));
    expect(playerFilesHaveKtx2Transcoder(files)).toBe(false);
    files.set("ktx2/uastc_rgba8_unorm_v2.wasm", new Uint8Array([1]));
    files.set("ktx2/uastc_rgba8_srgb_v2.wasm", new Uint8Array([1]));
    files.set("ktx2/uastc_r8_unorm.wasm", new Uint8Array([1]));
    files.set("ktx2/uastc_rg8_unorm.wasm", new Uint8Array([1]));
    expect(playerFilesHaveKtx2Transcoder(files)).toBe(true);
  });
});

describe("selectTextureChunk authored variant", () => {
  it("selects canonical 2D pixels or retained cube source independently of chunk order", () => {
    const pixels = { id: "pixels", kind: "pixels", mime: "image/png", sha256: "pixels", byteLength: 1, locator: { inline: { offset: 0, length: 1 } } };
    const source = { ...pixels, id: "source", kind: "source", mime: "image/vnd-ms.dds" };
    for (const chunks of [[source, pixels], [pixels, source]]) {
      const header = textureHeader(chunks);
      expect(selectTextureChunk(header).chunk.id).toBe("pixels");
      header.payload = { dimension: "cube", container: "dds" };
      expect(selectTextureChunk(header).chunk.id).toBe("source");
    }
  });
  it("picks the preferred ktx2 chunk instead of the first ktx2", () => {
    const header = textureHeader([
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
      {
        id: "ktx2:authored",
        kind: "ktx2",
        mime: "image/ktx2",
        sha256: "new",
        byteLength: 1, locator: { inline: { offset: 2, length: 1 } },
      },
    ]);
    header.payload = { ktx2ChunkId: "ktx2:authored" };
    expect(selectTextureChunk(header).chunk.id).toBe("ktx2:authored");
    expect(
      selectTextureChunk(header, { preferredChunkId: "ktx2:stale" }).chunk.id,
    ).toBe("ktx2:stale");
  });

  it("reads the source pixels of a Usage that is never compressed, whatever encode an earlier Usage left", () => {
    const entry = (id: string, kind: string) => ({ id, kind, mime: "image/ktx2", sha256: id, byteLength: 1, locator: { inline: { offset: 0, length: 1 } } });
    const selected = (usage: string | undefined, ...chunks: ReturnType<typeof entry>[]) => {
      const header = textureHeader(chunks);
      header.payload = { ...(usage ? { usage } : {}), ktx2ChunkId: "ktx2:albedo" };
      return selectTextureChunk(header, { preferredChunkId: "ktx2:albedo" }).chunk.id;
    };
    const pixels = entry("pixels", "pixels"), encoded = entry("ktx2:albedo", "ktx2");
    for (const usage of ["pixelArt", "colorGrading", "sprite", "ui", "font", "skybox"]) {
      expect(selected(usage, encoded, pixels), usage).toBe("pixels");
      // Without its source the encode is all there is.
      expect(selected(usage, encoded), usage).toBe("ktx2:albedo");
    }
    for (const usage of [undefined, "albedo", "normal", "orm", "particle"]) expect(selected(usage, encoded, pixels), usage).toBe("ktx2:albedo");
  });

  it("falls back to another ktx2 when the preferred variant is missing", () => {
    const header = textureHeader([
      {
        id: "pixels",
        kind: "pixels",
        mime: "image/png",
        sha256: "aa",
        byteLength: 1, locator: { inline: { offset: 0, length: 1 } },
      },
      {
        id: "ktx2:other",
        kind: "ktx2",
        mime: "image/ktx2",
        sha256: "bb",
        byteLength: 1, locator: { inline: { offset: 1, length: 1 } },
      },
    ]);
    expect(
      selectTextureChunk(header, { preferredChunkId: "ktx2:missing" }).chunk.id,
    ).toBe("ktx2:other");
  });
});
