import { describe, expect, it, vi } from "vitest";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { encodeAssetDocument } from "./asset-document";
import { decodeHasset, encodeHasset } from "./hasset";
import { sha256Hex } from "./bytes";
import { projectContentRoot, type ContentRoot } from "./content-root";
import { EncodeQueue, type EncodeJobResult } from "./encode-queue";
import { sniffSourceImageSize } from "./image-size";
import { sniffKtx2Size } from "./ktx2-info";
import { AssetRegistry } from "./registry";
import { resolveGpuTexture, textureEncodeSettingsFor } from "./resolve-gpu-texture";
import { DEFAULT_TEXTURE_ENCODE_SETTINGS, textureEncodeChunkId, textureEncodeSize, type TextureEncodeSettings } from "./texture-compression";
import { createDefaultTilesetPayload } from "./tileset-payload";
import { gifHeader, webpHeader } from "./test-support/image-headers";

/** PNG signature + IHDR size (enough for size sniffing). */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

/** KTX2 identifier plus pixelWidth / pixelHeight. */
function ktx2(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(32);
  bytes.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(20, width, true);
  view.setUint32(24, height, true);
  return bytes;
}

/** Project settings at a fixed quality, which the recorded chunk ids below were made with. */
const SETTINGS: TextureEncodeSettings = { ...DEFAULT_TEXTURE_ENCODE_SETTINGS, quality: 2 };

// Chunk ids today's registry commits, by encode settings (uastc, quality 2, mips).
const KEY_MAX_1 = "ktx2:30d6ee4fb9bf2d2e";
const KEY_MAX_64 = "ktx2:e733358fdabe67c2";
const KEY_MAX_2048 = "ktx2:34dad383eac5f9b6";

/** The id a 1x1 Particle encode commits under (its `blockAlign` is keyed). */
function particleKeyMax1(): Promise<string> {
  return textureEncodeChunkId(
    textureEncodeSettingsFor({ usage: "particle", width: 1, height: 1 }, SETTINGS, "particle"),
    "particle",
  );
}

async function writeTexture(
  storage: MemoryStorageAdapter,
  path: string,
  guid: string,
  options: {
    usage?: string;
    source: [number, number];
    sized?: boolean;
    pixels?: boolean;
    /** A GIF source (its logical screen size) instead of a PNG. */
    gif?: boolean;
    committed: { id: string; size: [number, number] };
    /**
     * What a commit recorded: `ktx2Width` / `ktx2Height`, `ktx2BlockAlign`,
     * and `ktx2Sha256` of the committed chunk, or of the encode at `replaced`
     * size that a writer unaware of the record has since overwritten.
     */
    recorded?: { size: [number, number]; blockAlign?: number; replaced?: [number, number] };
  },
): Promise<void> {
  const [width, height] = options.source;
  const recorded = options.recorded;
  const payload: Record<string, unknown> = {
    usage: options.usage ?? "albedo",
    compressionState: "compressed",
    ktx2ChunkId: options.committed.id,
    ...(options.sized === false ? {} : { width, height }),
    ...(recorded
      ? {
          ktx2Width: recorded.size[0],
          ktx2Height: recorded.size[1],
          ...(recorded.blockAlign ? { ktx2BlockAlign: recorded.blockAlign } : {}),
          ktx2Sha256: await sha256Hex(ktx2(...(recorded.replaced ?? options.committed.size))),
        }
      : {}),
  };
  await storage.writeBinary(path, await encodeHasset({
    header: { dependencyMetadataVersion: 1, requiredDependencies: [], guid, type: "Texture", name: guid, engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], parentClass: null, payload },
    chunks: [
      ...(options.pixels === false
        ? []
        : [options.gif
          ? { id: "pixels", kind: "pixels", mime: "image/gif", data: gifHeader(width, height) }
          : { id: "pixels", kind: "pixels", mime: "image/png", data: png(width, height) }]),
      { id: options.committed.id, kind: "ktx2", mime: "image/ktx2", data: ktx2(...options.committed.size) },
    ],
  }));
}

async function mount(
  storage: MemoryStorageAdapter,
  extraRoots: ContentRoot[] = [],
  projectSettings: TextureEncodeSettings = SETTINGS,
  onEncode: (sourceSize: { width: number; height: number }) => void = () => {},
) {
  const registry = new AssetRegistry(storage);
  const jobs: EncodeJobResult[] = [];
  const queue = new EncodeQueue({
    // Stand-in encoder: a KTX2 header at the size the real encoders produce.
    encode: async (source, settings) => {
      const sourceSize = sniffSourceImageSize(source)!;
      onEncode(sourceSize);
      const size = textureEncodeSize(sourceSize.width, sourceSize.height, settings);
      return { ktx2: ktx2(size.width, size.height), wallMs: 0 };
    },
    onComplete: async (result) => {
      jobs.push(result);
      await registry.commitCompressedTexture(result);
    },
  });
  registry.setEncodePipeline(queue, projectSettings);
  await registry.mountRoot(projectContentRoot());
  for (const root of extraRoots) await registry.mountRoot(root);
  return { registry, jobs, queue };
}

async function storageWithProject(name: string): Promise<MemoryStorageAdapter> {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject(`${name}.hproject`);
  await storage.mkdir("assets", true);
  return storage;
}

describe("texture encode alignment", () => {
  it("pads an odd import at today's chunk id and records what it committed", async () => {
    const storage = await storageWithProject("import");
    const { registry } = await mount(storage);
    const [odd] = await registry.importFile("project", "", "odd.png", png(1, 1));
    const [even] = await registry.importFile("project", "", "even.png", png(64, 32));
    await vi.waitFor(() => {
      expect(registry.getByGuid(odd!.header.guid)!.header.payload.compressionState).toBe("compressed");
      expect(registry.getByGuid(even!.header.guid)!.header.payload.compressionState).toBe("compressed");
    });
    expect(registry.getByGuid(odd!.header.guid)!.header.payload).toMatchObject({
      ktx2ChunkId: KEY_MAX_1,
      ktx2Width: 4,
      ktx2Height: 4,
      ktx2BlockAlign: 4,
    });
    const aligned = registry.getByGuid(even!.header.guid)!.header.payload;
    expect(aligned).toMatchObject({ ktx2ChunkId: KEY_MAX_64, ktx2Width: 64, ktx2Height: 32 });
    expect(aligned).not.toHaveProperty("ktx2BlockAlign");
  });

  it("aligns a Texture a .hasset import or a Duplicate creates with an old encode, unless an atlas uses it", async () => {
    const storage = await storageWithProject("created");
    await writeTexture(storage, "assets/legacy-odd.hasset", "legacy-odd", { source: [1, 1], committed: { id: KEY_MAX_1, size: [1, 1] } });
    // Saved before the Texture it uses was imported.
    await storage.writeBinary("assets/ground.tileset.hasset", await encodeAssetDocument({
      guid: "ground", type: "Tileset", name: "Ground", version: 1,
      payload: { ...createDefaultTilesetPayload(), textureGuid: "incoming-atlas" } as unknown as Record<string, unknown>,
    }, { dependencies: ["incoming-atlas"] }));
    const outside = await storageWithProject("outside");
    for (const guid of ["incoming", "incoming-atlas"]) {
      await writeTexture(outside, `assets/${guid}.hasset`, guid, { source: [1, 1], committed: { id: KEY_MAX_1, size: [1, 1] } });
    }
    const { registry, jobs, queue } = await mount(storage);

    for (const guid of ["incoming", "incoming-atlas"]) {
      await registry.importFile("project", "", `${guid}.hasset`, await outside.readBinary(`assets/${guid}.hasset`));
    }
    const copy = await registry.duplicateAsset("legacy-odd", "project");
    await vi.waitFor(() => {
      expect(queue.depth).toBe(0);
      expect(jobs).toHaveLength(2);
    });
    expect(jobs.map((job) => job.assetGuid).sort()).toEqual([copy.header.guid, "incoming"].sort());
    for (const guid of [copy.header.guid, "incoming"]) {
      expect(registry.getByGuid(guid)!.header.payload).toMatchObject({ ktx2ChunkId: KEY_MAX_1, ktx2Width: 4, ktx2Height: 4 });
    }
    // The Tileset's atlas and the Texture duplicated keep their encodes.
    for (const guid of ["incoming-atlas", "legacy-odd"]) {
      expect(registry.getByGuid(guid)!.header.payload).not.toHaveProperty("ktx2Width");
    }
  });

  it("queues one re-encode when two alignment checks of a Texture overlap", async () => {
    const storage = await storageWithProject("overlap");
    await writeTexture(storage, "assets/legacy-odd.hasset", "legacy-odd", { source: [1, 1], committed: { id: KEY_MAX_1, size: [1, 1] } });
    const { registry } = await mount(storage);
    // An import's own check and the editor's pass (an atlas status change, a remount) may run at once.
    const requeued = await Promise.all([1, 2].map(() => registry.reconcileTextureAlignment({ guids: ["legacy-odd"] })));
    expect(requeued.flat()).toEqual(["legacy-odd"]);
  });

  it("queues one re-encode when checks on a registry and on its remount overlap", async () => {
    const storage = await storageWithProject("overlap-remount");
    await writeTexture(storage, "assets/legacy-odd.hasset", "legacy-odd", { source: [1, 1], committed: { id: KEY_MAX_1, size: [1, 1] } });
    const queue = new EncodeQueue();
    queue.pause();
    // The editor hands every remount the same queue and in-flight set.
    const alignmentRequeues = new Set<string>();
    const registries = await Promise.all([1, 2].map(async () => {
      const registry = new AssetRegistry(storage, { alignmentRequeues });
      registry.setEncodePipeline(queue);
      await registry.mountRoot(projectContentRoot());
      return registry;
    }));
    // A Duplicate's check still running on the previous registry, and the remount's pass.
    const requeued = await Promise.all(registries.map((registry) => registry.reconcileTextureAlignment({ guids: ["legacy-odd"] })));
    expect(requeued.flat()).toEqual(["legacy-odd"]);
    expect(queue.depth).toBe(1);
  });

  it("writes nothing from a re-encode once its Texture's source pixels were replaced on disk", async () => {
    const storage = await storageWithProject("replaced-source");
    const path = "assets/legacy-odd.hasset";
    await writeTexture(storage, path, "legacy-odd", { source: [1, 1], committed: { id: KEY_MAX_1, size: [1, 1] } });
    const { registry, jobs, queue } = await mount(storage);
    queue.pause();
    expect(await registry.reconcileTextureAlignment()).toEqual(["legacy-odd"]);
    // A git pull replaces the source while the re-encode waits, and nothing rescans.
    await writeTexture(storage, path, "legacy-odd", { source: [3, 3], committed: { id: KEY_MAX_1, size: [1, 1] } });
    const pulled = await storage.readBinary(path);

    queue.resume();
    await vi.waitFor(() => expect(queue.depth).toBe(0));
    // The job reads its source when it starts, finds the pixels it was queued for gone, and encodes nothing.
    expect(jobs).toHaveLength(0);
    expect(await storage.readBinary(path)).toEqual(pulled);
  });

  it("writes nothing from the user's own re-encode once its source pixels were replaced on disk", async () => {
    const storage = await storageWithProject("replaced-source-retry");
    const path = "assets/retried.hasset";
    await writeTexture(storage, path, "retried", { source: [4, 4], committed: { id: KEY_MAX_1, size: [4, 4] } });
    const { registry, jobs, queue } = await mount(storage);
    queue.pause();
    expect(await registry.retryTextureEncoding("retried", { force: true })).toBe(true);
    // A git pull replaces the source while the re-encode waits, and nothing rescans.
    await writeTexture(storage, path, "retried", { source: [8, 8], committed: { id: KEY_MAX_1, size: [4, 4] } });
    const pulled = await storage.readBinary(path);

    queue.resume();
    await vi.waitFor(() => expect(queue.depth).toBe(0));
    // The job reads its source when it starts, finds the pixels it was queued for gone, and encodes nothing.
    expect(jobs).toHaveLength(0);
    expect(await storage.readBinary(path)).toEqual(pulled);
  });

  it("never requeues or rewrites a Texture in a read-only root", async () => {
    const storage = await storageWithProject("read-only-retry");
    const path = "plugin/assets/locked.hasset";
    await storage.mkdir("plugin/assets", true);
    await storage.writeBinary(path, await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [],
        guid: "locked", type: "Texture", name: "locked", engineVersion: "0.0.0", version: 1, mode: "thin",
        dependencies: [], parentClass: null, payload: { usage: "albedo", compressionState: "pending" },
      },
      chunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: png(4, 4) }],
    }));
    const before = await storage.readBinary(path);
    const { registry, queue } = await mount(storage, [
      { id: "plugin:locked", kind: "plugin", pathPrefix: "plugin/assets", readOnly: true },
    ]);

    expect(await registry.requeueUncompressedTextures()).toBe(0);
    expect(await registry.retryTextureEncoding("locked", { force: true })).toBe(false);
    await registry.setCompressionState("locked", "encode_failed", { error: "boom" });
    expect(queue.depth).toBe(0);
    expect(await storage.readBinary(path)).toEqual(before);
  });

  it("requeues on open only compressed textures committed off the grid that are not atlases", async () => {
    const storage = await storageWithProject("open");
    await writeTexture(storage, "assets/legacy-odd.hasset", "legacy-odd", { source: [1, 1], committed: { id: KEY_MAX_1, size: [1, 1] } });
    await writeTexture(storage, "assets/aligned.hasset", "aligned", { source: [64, 32], committed: { id: KEY_MAX_64, size: [64, 32] } });
    await writeTexture(storage, "assets/atlas-odd.hasset", "atlas-odd", { source: [1, 1], committed: { id: KEY_MAX_1, size: [1, 1] } });
    await writeTexture(storage, "assets/refused-odd.hasset", "refused-odd", { source: [1, 1], committed: { id: KEY_MAX_1, size: [1, 1] } });
    // A Particle encode from before sizes were recorded, under its real id: its
    // clamped source size is off the grid, but Particle always pads.
    await writeTexture(storage, "assets/particle-odd.hasset", "particle-odd", {
      usage: "particle", source: [1, 1], committed: { id: await particleKeyMax1(), size: [4, 4] },
    });
    // No recorded source size (WebP, GIF or Model textures imported before sizes were recorded): the committed KTX2 header decides.
    await writeTexture(storage, "assets/unsized-odd.hasset", "unsized-odd", {
      source: [30, 30], sized: false, committed: { id: KEY_MAX_2048, size: [30, 30] },
    });
    await writeTexture(storage, "assets/unsized-even.hasset", "unsized-even", {
      source: [32, 32], sized: false, committed: { id: KEY_MAX_2048, size: [32, 32] },
    });
    // Its payload size is on the grid, so a re-encode would land off it again: never requeued.
    await writeTexture(storage, "assets/mismatched.hasset", "mismatched", {
      source: [64, 32], committed: { id: KEY_MAX_64, size: [30, 30] }, recorded: { size: [30, 30] },
    });
    // Nothing to re-encode from: it keeps drawing its committed encode.
    await writeTexture(storage, "assets/sourceless-odd.hasset", "sourceless-odd", {
      source: [1, 1], pixels: false, committed: { id: KEY_MAX_1, size: [1, 1] },
    });
    // A Tileset document lists the texture it samples in its header.
    await storage.writeBinary("assets/ground.tileset.hasset", await encodeAssetDocument({
      guid: "ground", type: "Tileset", name: "Ground", version: 1,
      payload: { ...createDefaultTilesetPayload(), textureGuid: "atlas-odd" } as unknown as Record<string, unknown>,
    }, { dependencies: ["atlas-odd"] }));
    const plugin = new MemoryStorageAdapter("opfs");
    await plugin.openDocumentsProject("engine-plugins");
    await writeTexture(plugin, "starter/assets/plugin-odd.hasset", "plugin-odd", { source: [1, 1], committed: { id: KEY_MAX_1, size: [1, 1] } });
    const { registry, jobs, queue } = await mount(storage, [
      { id: "plugin:starter", kind: "plugin", pathPrefix: "starter/assets", readOnly: true, storage: plugin },
    ]);

    const canWrite = (guid: string) => guid !== "refused-odd";
    expect((await registry.reconcileTextureAlignment({ canWrite })).sort()).toEqual(["legacy-odd", "unsized-odd"]);
    // Idempotent: the requeued textures are queued.
    expect(await registry.reconcileTextureAlignment({ canWrite })).toEqual([]);
    await vi.waitFor(() => {
      expect(queue.depth).toBe(0);
      expect(jobs).toHaveLength(2);
    });
    expect(jobs.map((job) => [job.assetGuid, job.settings.blockAlign]).sort()).toEqual([
      ["legacy-odd", 4],
      ["unsized-odd", 4],
    ]);
    expect(registry.getByGuid("legacy-odd")!.header.payload).toMatchObject({ ktx2ChunkId: KEY_MAX_1, ktx2Width: 4, ktx2Height: 4 });
    expect(registry.getByGuid("unsized-odd")!.header.payload).toMatchObject({ ktx2ChunkId: KEY_MAX_2048, ktx2Width: 32, ktx2Height: 32 });
    // Once committed, the recorded encode satisfies the check.
    expect(await registry.reconcileTextureAlignment({ canWrite })).toEqual([]);
    expect(registry.getByGuid("sourceless-odd")!.header.payload.compressionState).toBe("compressed");
  });

  it("ignores a commit's record once another writer replaced the encode it describes", async () => {
    const storage = await storageWithProject("replaced");
    // Padded to 4x4 and recorded, then re-encoded 1x1 under the same id by an
    // editor that keeps the fields without knowing them.
    await writeTexture(storage, "assets/replaced-odd.hasset", "replaced-odd", {
      source: [1, 1], committed: { id: KEY_MAX_1, size: [1, 1] }, recorded: { size: [4, 4], blockAlign: 4, replaced: [4, 4] },
    });
    await writeTexture(storage, "assets/replaced-atlas.hasset", "replaced-atlas", {
      source: [1, 1], committed: { id: KEY_MAX_1, size: [1, 1] }, recorded: { size: [4, 4], blockAlign: 4, replaced: [4, 4] },
    });
    // Its record still describes its committed bytes: a padded atlas.
    await writeTexture(storage, "assets/padded-atlas.hasset", "padded-atlas", {
      source: [1, 1], committed: { id: KEY_MAX_1, size: [4, 4] }, recorded: { size: [4, 4], blockAlign: 4 },
    });
    for (const texture of ["replaced-atlas", "padded-atlas"]) {
      await storage.writeBinary(`assets/${texture}.tileset.hasset`, await encodeAssetDocument({
        guid: `${texture}-tileset`, type: "Tileset", name: texture, version: 1,
        payload: { ...createDefaultTilesetPayload(), textureGuid: texture } as unknown as Record<string, unknown>,
      }, { dependencies: [texture] }));
    }
    const { registry, jobs, queue } = await mount(storage);

    expect((await registry.reconcileTextureAlignment()).sort()).toEqual(["padded-atlas", "replaced-odd"]);
    await vi.waitFor(() => {
      expect(queue.depth).toBe(0);
      expect(jobs).toHaveLength(2);
    });
    expect(registry.getByGuid("replaced-odd")!.header.payload).toMatchObject({ ktx2Width: 4, ktx2Height: 4, ktx2BlockAlign: 4 });
    expect(registry.getByGuid("padded-atlas")!.header.payload).toMatchObject({ ktx2Width: 1, ktx2Height: 1 });
    expect(registry.getByGuid("padded-atlas")!.header.payload).not.toHaveProperty("ktx2BlockAlign");
  });

  it("pads a size-less WebP only when its sniffed size is off the grid, so an atlas pick re-encodes only that one", async () => {
    const storage = await storageWithProject("webp");
    // Imported before WebP sizes were recorded, still waiting for its encode.
    for (const [guid, edge] of [["even-webp", 32], ["odd-webp", 30]] as const) {
      await storage.writeBinary(`assets/${guid}.hasset`, await encodeHasset({
        header: {
          dependencyMetadataVersion: 1, requiredDependencies: [],
          guid, type: "Texture", name: guid, engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], parentClass: null,
          payload: { usage: "albedo", compressionState: "pending" },
        },
        chunks: [{ id: "pixels", kind: "pixels", mime: "image/webp", data: webpHeader("VP8L", edge, edge) }],
      }));
    }
    const { registry, jobs, queue } = await mount(storage);
    expect(await registry.requeueUncompressedTextures()).toBe(2);
    await vi.waitFor(() => {
      expect(queue.depth).toBe(0);
      expect(jobs).toHaveLength(2);
    });
    expect(registry.getByGuid("even-webp")!.header.payload).toMatchObject({ ktx2Width: 32, ktx2Height: 32 });
    expect(registry.getByGuid("even-webp")!.header.payload).not.toHaveProperty("ktx2BlockAlign");
    expect(registry.getByGuid("odd-webp")!.header.payload).toMatchObject({ ktx2Width: 32, ktx2Height: 32, ktx2BlockAlign: 4 });

    // Tilesets pick both: only the padded one must return to its own size.
    for (const texture of ["even-webp", "odd-webp"]) {
      const path = `assets/${texture}.tileset.hasset`;
      await storage.writeBinary(path, await encodeAssetDocument({
        guid: `${texture}-tileset`, type: "Tileset", name: texture, version: 1,
        payload: { ...createDefaultTilesetPayload(), textureGuid: texture } as unknown as Record<string, unknown>,
      }, { dependencies: [texture] }));
      await registry.reindexPath(path);
    }
    expect(await registry.reconcileTextureAlignment()).toEqual(["odd-webp"]);
  });

  it("does not requeue a size-less Texture whose unpadded re-encode would land off the grid again", async () => {
    const storage = await storageWithProject("gif");
    // A GIF imported before sizes were recorded: its logical screen sniffs 32x32,
    // but its first frame is larger, and the browser decodes that 34x34.
    await writeTexture(storage, "assets/legacy-gif.hasset", "legacy-gif", {
      source: [32, 32], sized: false, gif: true, committed: { id: KEY_MAX_2048, size: [34, 34] },
    });
    // The same Texture once such a re-encode committed: unpadded, recorded off the grid.
    await writeTexture(storage, "assets/recorded-gif.hasset", "recorded-gif", {
      source: [32, 32], sized: false, gif: true, committed: { id: KEY_MAX_2048, size: [34, 34] }, recorded: { size: [34, 34] },
    });
    const { registry, queue } = await mount(storage);

    expect(await registry.reconcileTextureAlignment()).toEqual([]);
    expect(queue.depth).toBe(0);
  });

  it("does not re-encode a padded encode whose record an editor from before the record dropped", async () => {
    const storage = await storageWithProject("dropped-record");
    // Padded 1x1 -> 4x4 under today's id; a Texture tab opened before that commit
    // was saved by an older editor, which kept the id but not the recorded fields.
    await writeTexture(storage, "assets/dropped.hasset", "dropped", { source: [1, 1], committed: { id: KEY_MAX_1, size: [4, 4] } });
    const { registry, queue } = await mount(storage);

    expect(await registry.reconcileTextureAlignment()).toEqual([]);
    expect(queue.depth).toBe(0);
  });

  it("drops an older encode off the grid once a Texture's encode is on it, so the resolver cannot bind the older one", async () => {
    const storage = await storageWithProject("retained");
    // Encoded at 30x20 under the default 2048 project max, then at 15x10 once the
    // project max became 15. The resolver keys ids with the default max, so it
    // prefers the older full-size encode, which is still in the file.
    const payload = { usage: "albedo", width: 30, height: 20 };
    const full = await textureEncodeChunkId(textureEncodeSettingsFor(payload, SETTINGS), "albedo");
    const projectSettings = { ...SETTINGS, maxDimension: 15 };
    const clamped = await textureEncodeChunkId(textureEncodeSettingsFor(payload, projectSettings), "albedo");
    await storage.writeBinary("assets/retained.hasset", await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [],
        guid: "retained", type: "Texture", name: "retained", engineVersion: "0.0.0", version: 1, mode: "thin", dependencies: [], parentClass: null,
        payload: { ...payload, compressionState: "compressed", ktx2ChunkId: clamped },
      },
      chunks: [
        { id: "pixels", kind: "pixels", mime: "image/png", data: png(30, 20) },
        { id: full, kind: "ktx2", mime: "image/ktx2", data: ktx2(30, 20) },
        { id: clamped, kind: "ktx2", mime: "image/ktx2", data: ktx2(15, 10) },
      ],
    }));
    const { registry, jobs, queue } = await mount(storage, [], projectSettings);

    expect(await registry.reconcileTextureAlignment()).toEqual(["retained"]);
    await vi.waitFor(() => {
      expect(queue.depth).toBe(0);
      expect(jobs).toHaveLength(1);
    });
    const { header } = registry.getByGuid("retained")!;
    const file = await decodeHasset(await storage.readBinary("assets/retained.hasset"));
    const resolved = await resolveGpuTexture({
      header,
      readChunk: async (id) => file.chunks.get(id) ?? null,
      editorLod: { enabled: false, quality: 1 },
    });
    expect(resolved?.kind).toBe("ktx2");
    expect(sniffKtx2Size(resolved!.bytes)).toEqual({ width: 16, height: 12 });
  });

  it("keeps an atlas's own-size encode when a Particle Usage encode commits for it", async () => {
    const storage = await storageWithProject("atlas-particle");
    await writeTexture(storage, "assets/atlas.hasset", "atlas", { source: [1, 1], committed: { id: KEY_MAX_1, size: [1, 1] } });
    await storage.writeBinary("assets/ground.tileset.hasset", await encodeAssetDocument({
      guid: "ground", type: "Tileset", name: "Ground", version: 1,
      payload: { ...createDefaultTilesetPayload(), textureGuid: "atlas" } as unknown as Record<string, unknown>,
    }, { dependencies: ["atlas"] }));
    const { registry, jobs, queue } = await mount(storage);

    expect(await registry.retryTextureEncoding("atlas", { force: true, payload: { usage: "particle" } })).toBe(true);
    await vi.waitFor(() => {
      expect(queue.depth).toBe(0);
      expect(jobs).toHaveLength(1);
    });
    const chunks = registry.getByGuid("atlas")!.header.chunks.map((chunk) => chunk.id);
    expect(chunks).toContain(await particleKeyMax1());
    // Switching the Usage back binds this 1x1 encode straight away.
    expect(chunks).toContain(KEY_MAX_1);
  });

  it("re-aligns with the unsaved Downsample and Compression Quality an open tab shows", async () => {
    const storage = await storageWithProject("unsaved-settings");
    // The tab's 1/2 makes a 64x60 source 32x30, off the block grid; the saved settings have no Downsample.
    const id = await textureEncodeChunkId(
      textureEncodeSettingsFor({ usage: "albedo", width: 64, height: 60, downsample: 2, compressionQuality: 4 }, SETTINGS),
      "albedo",
    );
    await writeTexture(storage, "assets/odd.hasset", "odd", { source: [64, 60], committed: { id, size: [32, 30] } });
    const { registry, jobs } = await mount(storage);
    const payloadFor = () => ({ usage: "albedo", downsample: 2, compressionQuality: 4 });

    expect(await registry.reconcileTextureAlignment({ payloadFor })).toEqual(["odd"]);
    await vi.waitFor(() => expect(jobs).toHaveLength(1));
    expect(jobs[0]!.settings).toMatchObject({ maxDimension: 32, quality: 4, blockAlign: 4 });
  });

  it("writes nothing until a requeued encode commits, and asks the guard again when it starts and commits", async () => {
    const storage = await storageWithProject("guarded-jobs");
    await writeTexture(storage, "assets/free.hasset", "free", { source: [1, 1], committed: { id: KEY_MAX_1, size: [1, 1] } });
    await writeTexture(storage, "assets/refused-queued.hasset", "refused-queued", { source: [1, 1], committed: { id: KEY_MAX_1, size: [1, 1] } });
    // Its own source size, so the encoder can tell its job apart.
    const key5 = await textureEncodeChunkId(textureEncodeSettingsFor({ usage: "albedo", width: 5, height: 5 }, SETTINGS), "albedo");
    await writeTexture(storage, "assets/refused-encoding.hasset", "refused-encoding", { source: [5, 5], committed: { id: key5, size: [5, 5] } });
    const refused = new Set<string>();
    const encoded: number[] = [];
    const { registry, queue } = await mount(storage, [], SETTINGS, (size) => {
      encoded.push(size.width);
      // The editor refuses it (source control turned on) while this one encodes.
      if (size.width === 5) refused.add("refused-encoding");
    });
    const onDisk = async (guid: string) =>
      (await decodeHasset(await storage.readBinary(`assets/${guid}.hasset`))).header.payload;

    queue.pause();
    const canWrite = (guid: string) => !refused.has(guid);
    expect((await registry.reconcileTextureAlignment({ canWrite })).sort()).toEqual(["free", "refused-encoding", "refused-queued"]);
    // Still `compressed` on disk: nothing is left for a later open to requeue without the guard.
    for (const guid of ["free", "refused-queued", "refused-encoding"]) {
      expect((await onDisk(guid)).compressionState).toBe("compressed");
    }
    const nextOpen = await mount(storage);
    expect(await nextOpen.registry.requeueUncompressedTextures()).toBe(0);

    // The editor refuses another while the jobs wait.
    refused.add("refused-queued");
    queue.resume();
    await vi.waitFor(() => expect(queue.depth).toBe(0));
    expect(encoded).toEqual(expect.arrayContaining([1, 5]));
    expect(encoded).toHaveLength(2);
    expect(await onDisk("free")).toMatchObject({ compressionState: "compressed", ktx2Width: 4, ktx2Height: 4 });
    for (const guid of ["refused-queued", "refused-encoding"]) {
      expect(await onDisk(guid)).toMatchObject({ compressionState: "compressed" });
      expect(await onDisk(guid)).not.toHaveProperty("ktx2Width");
    }
  });

  it("leaves a texture alone when the editor refuses it while the pass reads its committed encode", async () => {
    const storage = await storageWithProject("refused-during-read");
    // No recorded size: the pass reads the committed KTX2 header from the file.
    await writeTexture(storage, "assets/unsized-odd.hasset", "unsized-odd", {
      source: [30, 30], sized: false, committed: { id: KEY_MAX_2048, size: [30, 30] },
    });
    const { registry, queue } = await mount(storage);
    let refused = false;
    const readBinaryRange = storage.readBinaryRange.bind(storage);
    vi.spyOn(storage, "readBinaryRange").mockImplementation(async (path, offset, length, revision) => {
      if (path === "assets/unsized-odd.hasset") refused = true;
      return readBinaryRange(path, offset, length, revision);
    });

    expect(await registry.reconcileTextureAlignment({ canWrite: () => !refused })).toEqual([]);
    expect(refused).toBe(true);
    expect(queue.depth).toBe(0);
    expect(registry.getByGuid("unsized-odd")!.header.payload.compressionState).toBe("compressed");
  });
});
