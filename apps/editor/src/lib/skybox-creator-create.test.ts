import { describe, expect, it } from "vitest";
import { emptySkyboxFaces } from "@haptic/core";
import { SKYBOX_FACE_KEYS } from "@haptic/core";
import {
  readTextureImageBytes,
  writeSkyboxCreatorFaceAssets,
} from "./skybox-creator-create";

function atlasRgba(): Uint8Array {
  const rgba = new Uint8Array(4 * 3 * 4);
  const put = (x: number, y: number, color: readonly [number, number, number, number]) => {
    rgba.set(color, (y * 4 + x) * 4);
  };
  put(1, 0, [10, 0, 0, 255]);
  put(0, 1, [0, 20, 0, 255]);
  put(1, 1, [0, 0, 30, 255]);
  put(2, 1, [40, 40, 0, 255]);
  put(3, 1, [50, 0, 50, 255]);
  put(1, 2, [0, 60, 60, 255]);
  return rgba;
}

const unlocked = { lockedByOther: () => null };

describe("writeSkyboxCreatorFaceAssets", () => {
  it("creates six skybox Textures in the helper folder", async () => {
    const created: Array<{ relativePath: string; guid: string; name: string }> = [];
    const faces = await writeSkyboxCreatorFaceAssets({
      helperPath: "assets/skies/Day.skyboxcreator.hasset",
      payload: {
        sourceTextureGuid: "src-1",
        sourcePlacement: null,
        generatedFaces: emptySkyboxFaces(),
      },
      rgba: atlasRgba(),
      width: 4,
      height: 3,
      existingByGuid: new Map(),
      occupiedPaths: new Set(),
      rootId: "project",
      pathPrefix: "assets",
      encodePng: (width, height, rgba) => {
        expect(width).toBe(1);
        expect(height).toBe(1);
        expect(rgba.byteLength).toBe(4);
        return Uint8Array.of(width, height, rgba[0]!);
      },
      newGuid: (() => {
        let n = 0;
        return () => `face-${SKYBOX_FACE_KEYS[n++]!}`;
      })(),
      createAsset: async (_rootId, relativePath, result) => {
        created.push({
          relativePath,
          guid: result.guid,
          name: result.name,
        });
        expect(result.type).toBe("Texture");
        expect(result.payload).toEqual({ usage: "skybox" });
      },
      deleteAsset: async () => {
        throw new Error("should not delete on first create");
      },
      sourceControl: unlocked,
    });
    expect(created.map((row) => row.relativePath)).toEqual([
      "skies/Day_px.hasset",
      "skies/Day_py.hasset",
      "skies/Day_pz.hasset",
      "skies/Day_nx.hasset",
      "skies/Day_ny.hasset",
      "skies/Day_nz.hasset",
    ]);
    expect(faces).toEqual({
      px: "face-px",
      py: "face-py",
      pz: "face-pz",
      nx: "face-nx",
      ny: "face-ny",
      nz: "face-nz",
    });
  });

  it("replaces previously generated face assets in place", async () => {
    const deleted: string[] = [];
    const created: string[] = [];
    await writeSkyboxCreatorFaceAssets({
      helperPath: "assets/Day.skyboxcreator.hasset",
      payload: {
        sourceTextureGuid: "src-1",
        sourcePlacement: null,
        generatedFaces: {
          px: "old-px",
          py: "old-py",
          pz: "old-pz",
          nx: "old-nx",
          ny: "old-ny",
          nz: "old-nz",
        },
      },
      rgba: atlasRgba(),
      width: 4,
      height: 3,
      existingByGuid: new Map(
        SKYBOX_FACE_KEYS.map((key) => [
          `old-${key}`,
          { path: `assets/Day_${key}.hasset` },
        ]),
      ),
      occupiedPaths: new Set(
        SKYBOX_FACE_KEYS.map((key) => `assets/Day_${key}.hasset`),
      ),
      rootId: "project",
      pathPrefix: "assets",
      encodePng: () => Uint8Array.of(1),
      newGuid: () => "unused",
      createAsset: async (_rootId, relativePath) => {
        created.push(relativePath);
      },
      deleteAsset: async (guid) => {
        deleted.push(guid);
      },
      sourceControl: unlocked,
    });
    expect(deleted).toEqual([
      "old-px",
      "old-py",
      "old-pz",
      "old-nx",
      "old-ny",
      "old-nz",
    ]);
    expect(created).toEqual([
      "Day_px.hasset",
      "Day_py.hasset",
      "Day_pz.hasset",
      "Day_nx.hasset",
      "Day_ny.hasset",
      "Day_nz.hasset",
    ]);
  });

  it("replaces no face while someone else has one of them locked, and names it", async () => {
    const writes: string[] = [];
    const lock = { id: "1", path: "assets/Day_nz.hasset", ownerName: "Ana", lockedAt: "", ours: false };
    await expect(writeSkyboxCreatorFaceAssets({
      helperPath: "assets/Day.skyboxcreator.hasset",
      payload: {
        sourceTextureGuid: "src-1", sourcePlacement: null,
        generatedFaces: { px: "old-px", py: "old-py", pz: "old-pz", nx: "old-nx", ny: "old-ny", nz: "old-nz" },
      },
      rgba: atlasRgba(), width: 4, height: 3,
      existingByGuid: new Map(SKYBOX_FACE_KEYS.map((key) => [`old-${key}`, { path: `assets/Day_${key}.hasset` }])),
      occupiedPaths: new Set(SKYBOX_FACE_KEYS.map((key) => `assets/Day_${key}.hasset`)),
      rootId: "project", pathPrefix: "assets", encodePng: () => Uint8Array.of(1), newGuid: () => "unused",
      createAsset: async (_rootId, relativePath) => { writes.push(relativePath); },
      deleteAsset: async (guid) => { writes.push(guid); },
      sourceControl: { lockedByOther: (path) => (path === lock.path ? lock : null) },
    })).rejects.toThrow("assets/Day_nz.hasset: Locked by Ana.");
    expect(writes).toEqual([]);
  });

  it("writes square faces using sourcePlacement instead of contain-fit", async () => {
    const width = 8;
    const height = 2;
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba.set([200, 10, 10, 255], i);
    }
    const encoded: Record<string, number[]> = {};
    await writeSkyboxCreatorFaceAssets({
      helperPath: "assets/Day.skyboxcreator.hasset",
      payload: {
        sourceTextureGuid: "src-1",
        sourcePlacement: { x: 0.25, y: 0, width: 0.25, height: 1 / 3 },
        generatedFaces: emptySkyboxFaces(),
      },
      rgba,
      width,
      height,
      existingByGuid: new Map(),
      occupiedPaths: new Set(),
      rootId: "project",
      pathPrefix: "assets",
      encodePng: (faceWidth, faceHeight, faceRgba) => {
        expect(faceWidth).toBe(faceHeight);
        return faceRgba.slice();
      },
      newGuid: (() => {
        let n = 0;
        return () => `face-${SKYBOX_FACE_KEYS[n++]!}`;
      })(),
      createAsset: async (_rootId, relativePath, result) => {
        const key = relativePath.replace("Day_", "").replace(".hasset", "");
        encoded[key] = [...(result.chunks[0]!.data as Uint8Array).slice(0, 4)];
      },
      deleteAsset: async () => {},
      sourceControl: unlocked,
    });
    expect(encoded.py).toEqual([200, 10, 10, 255]);
    expect(encoded.pz).toEqual([0, 0, 0, 255]);
  });
});

const PNG_MAGIC = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const JPEG_MAGIC = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0);
const KTX2_PREFIX = Uint8Array.of(
  0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a,
);
const STUB_KTX2 = new TextEncoder().encode("BABS-KTX2-STUB;format=uastc;");

describe("readTextureImageBytes", () => {
  it("prefers image pixels and reports the sniffed MIME", async () => {
    const png = await readTextureImageBytes(async (_path, chunkId) => {
      return chunkId === "pixels" ? PNG_MAGIC : JPEG_MAGIC;
    }, "assets/Sky.hasset");
    expect(png).toEqual({ bytes: PNG_MAGIC, mime: "image/png" });

    const jpeg = await readTextureImageBytes(async (_path, chunkId) => {
      return chunkId === "source" ? JPEG_MAGIC : new Uint8Array();
    }, "assets/Sky.hasset");
    expect(jpeg).toEqual({ bytes: JPEG_MAGIC, mime: "image/jpeg" });

    const missing = await readTextureImageBytes(async () => null, "assets/Sky.hasset");
    expect(missing).toBeNull();
  });

  it("skips KTX2 and stub-encode pixels and uses the source image", async () => {
    const fromKtx2 = await readTextureImageBytes(async (_path, chunkId) => {
      return chunkId === "pixels" ? KTX2_PREFIX : PNG_MAGIC;
    }, "assets/Sky.hasset");
    expect(fromKtx2).toEqual({ bytes: PNG_MAGIC, mime: "image/png" });

    const fromStub = await readTextureImageBytes(async (_path, chunkId) => {
      return chunkId === "pixels" ? STUB_KTX2 : JPEG_MAGIC;
    }, "assets/Sky.hasset");
    expect(fromStub).toEqual({ bytes: JPEG_MAGIC, mime: "image/jpeg" });
  });
});
