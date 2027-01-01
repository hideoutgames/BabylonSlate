import { describe, expect, it } from "vitest";
import { ASSET_TYPES } from "@haptic/core";
import { encodeHasset } from "../hasset";
import { importAudio, mimeForAudioBytes } from "./audio";
import { importHasset } from "./hasset";
import { importFont } from "./font";
import { importImage } from "./image";
import { importModel } from "./model";
import { remapImportResultGuids } from "./guid-remap";
import {
  importByExtension,
  importerForExtension,
  registeredImportAccept,
  pickerImportAccept,
} from "./index";
import { buildBoxGlbFixture } from "../glb-geometry";
import { buildMinimalGlbFixture } from "../test-support/glb-fixtures";
import { meshoptBoxGlb } from "../test-support/meshopt-gltf";
import { encodeGlbJsonBin } from "./glb-parse";
import { gifHeader, webpHeader } from "../test-support/image-headers";
import { ImportLimitError } from "../import-limits";

/** The PNG signature: enough for an importer that stores the bytes without decoding them. */
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** A RIFF WAVE header. */
const WAV = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x04, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
/** A WOFF2 signature. */
const WOFF2 = new TextEncoder().encode("wOF2\u0000\u0001\u0000\u0000");

/** A PNG signature and IHDR declaring `width` × `height`. */
function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set(PNG);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

describe("importers", () => {
  it("imports images as Texture with pending compression state", async () => {
    const results = await importImage(PNG, {
      fileName: "albedo.png",
      existingGuids: new Set(),
    });
    expect(results).toHaveLength(1);
    expect(results[0]!.type).toBe("Texture");
    expect(results[0]!.payload.compressionState).toBe("pending");
    expect(results[0]!.chunks[0]!.kind).toBe("pixels");
  });

  it("records the source size of WebP and GIF imports, as for PNG and JPEG", async () => {
    for (const [fileName, bytes] of [["leaf.webp", webpHeader("VP8L", 30, 20)], ["leaf.gif", gifHeader(30, 20)]] as const) {
      const [texture] = await importImage(bytes, { fileName, existingGuids: new Set() });
      expect(texture!.payload, fileName).toMatchObject({ width: 30, height: 20 });
    }
  });

  it("leaves pixel-art images uncompressed by policy", async () => {
    const results = await importImage(PNG, {
      fileName: "hero_pixel.png",
      existingGuids: new Set(),
    });
    expect(results[0]!.payload.usage).toBe("pixelArt");
    expect(results[0]!.payload.compressionState).toBeUndefined();
  });

  it("imports lookup tables as uncompressed Color Grading textures", async () => {
    for (const fileName of ["Sunset_LUT.png", "lut-warm.png", "color_grading_teal.png"]) {
      const [texture] = await importImage(PNG, { fileName, existingGuids: new Set() });
      expect(texture!.payload.usage, fileName).toBe("colorGrading");
      expect(texture!.payload.compressionState, fileName).toBeUndefined();
    }
    const [salute] = await importImage(PNG, { fileName: "salute.png", existingGuids: new Set() });
    expect(salute!.payload.usage).toBe("albedo");
  });

  it("infers Usage from whole words of the file name only", async () => {
    const usages: Record<string, string> = {
      "rock_normal.png": "normal",
      "RockNormal.png": "normal",
      "abnormal_growth.png": "albedo",
      "normalized_noise.png": "albedo",
      "ok_button.png": "ui",
      "buttonhole.png": "albedo",
      "Hero_Spritesheet.png": "pixelArt",
      "pixelated_sky.png": "albedo",
      "tileset01.png": "pixelArt",
    };
    for (const [fileName, usage] of Object.entries(usages)) {
      const [texture] = await importImage(PNG, { fileName, existingGuids: new Set() });
      expect(texture!.payload.usage, fileName).toBe(usage);
    }
  });

  it("imports images whose names name no Usage as uncompressed Pixel Art under Nearest Texture Filtering", async () => {
    const usages: Record<string, string> = {
      "hero.png": "pixelArt",
      "grass_01.webp": "pixelArt",
      "rock_normal.png": "normal",
      "Sunset_LUT.png": "colorGrading",
      "ok_button.png": "ui",
    };
    for (const [fileName, usage] of Object.entries(usages)) {
      const [texture] = await importImage(PNG, { fileName, existingGuids: new Set(), nearestTextures: true });
      expect(texture!.payload.usage, fileName).toBe(usage);
    }
    const [hero] = await importImage(PNG, { fileName: "hero.png", existingGuids: new Set(), nearestTextures: true });
    expect(hero!.payload.compressionState).toBeUndefined();
    const [rock] = await importImage(PNG, { fileName: "rock_normal.png", existingGuids: new Set(), nearestTextures: true });
    expect(rock!.payload.compressionState).toBe("pending");
  });

  it("imports models with material/texture/animation dependents", async () => {
    const results = await importModel(buildMinimalGlbFixture({ animationName: "Walk" }), {
      fileName: "hero.glb",
      existingGuids: new Set(),
    });
    const types = results.map((result) => result.type).sort();
    expect(types).toContain("Model");
    expect(types).toContain("Material");
    expect(types).toContain("Texture");
    expect(types).toContain("Animation");
    const model = results.find((result) => result.type === "Model")!;
    expect(model.dependencies.length).toBeGreaterThan(0);
    expect(results.find((result) => result.type === "Animation")!.payload).toMatchObject({ clipName: "Walk" });
    // glTF is in metres: a Model imports at 100 so 1 m is 100 world units (cm).
    expect(model.payload.importScale).toBe(100);
    // Extracted images record their source size like image imports (the fixture's PNG is 1x1).
    expect(results.find((result) => result.type === "Texture")!.payload).toMatchObject({ width: 1, height: 1 });
  });

  it("stamps ImportOptions.modelImportScale onto the Model payload", async () => {
    const results = await importModel(buildMinimalGlbFixture(), {
      fileName: "hero.glb",
      existingGuids: new Set(),
      modelImportScale: 4,
    });
    const model = results.find((result) => result.type === "Model")!;
    expect(model.payload.importScale).toBe(4);
  });

  it("stamps one generated collider on a static mesh import", async () => {
    const results = await importModel(buildBoxGlbFixture(1), {
      fileName: "crate.glb",
      existingGuids: new Set(),
    });
    const model = results.find((result) => result.type === "Model")!;
    expect(model.payload.skeletonGuid).toBeNull();
    const colliders = model.payload.simpleColliders as Array<{ kind: string }>;
    expect(colliders).toHaveLength(1);
    expect(colliders[0]!.kind).toBe("generated");
  });

  it("reads a meshopt-compressed model's geometry for its generated collider and occluder as it reads the uncompressed file", async () => {
    // No test step loads the decoder: the import waits for it.
    const modelOf = async (bytes: Uint8Array) =>
      (await importModel(bytes, { fileName: "crate.glb", existingGuids: new Set() })).find((result) => result.type === "Model")!.payload;
    const shapes = (payload: Record<string, unknown>) => ({
      colliders: (payload.simpleColliders as Array<{ kind: string; points?: Array<{ x: number; y: number; z: number }> }>)
        .map(({ kind, points }) => ({ kind, points: points?.map(({ x, y, z }) => [x, y, z]).sort() })),
      occluder: payload.occluder,
    });
    const plain = shapes(await modelOf(await meshoptBoxGlb("none", 2)));
    // The 2 m box's corners at the default import scale of 100.
    const corners = [-100, 100].flatMap((x) => [-100, 100].flatMap((y) => [-100, 100].map((z) => [x, y, z]))).sort();
    expect(plain.colliders).toEqual([{ kind: "generated", points: corners }]);
    expect(plain.occluder).not.toBeNull();
    expect(shapes(await modelOf(await meshoptBoxGlb("required", 2)))).toEqual(plain);
  });

  it("imports a Draco-compressed model with a placeholder box the size of its declared bounds and no occluder", async () => {
    // 1000 vertices compressed into 2 KB: reading them as floats runs past the binary chunk.
    const draco = "KHR_draco_mesh_compression";
    const bytes = encodeGlbJsonBin({
      asset: { version: "2.0" }, extensionsUsed: [draco], extensionsRequired: [draco],
      buffers: [{ byteLength: 2000 }], bufferViews: [{ buffer: 0, byteLength: 2000 }],
      accessors: [{ componentType: 5126, count: 1000, type: "VEC3", min: [0, 0, -1], max: [2, 3, 1] }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, extensions: { [draco]: { bufferView: 0, attributes: { POSITION: 0 } } } }] }],
      nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0,
    }, new Uint8Array(2000).fill(0x41));
    const model = (await importModel(bytes, { fileName: "statue.glb", existingGuids: new Set(), modelImportScale: 2 }))
      .find((result) => result.type === "Model")!;
    // Import Scale 2 makes the bounds [0, 4] x [0, 6] x [-2, 2]; the loader's X mirror puts X at [-4, 0].
    expect(model.payload.simpleColliders).toEqual([
      expect.objectContaining({ kind: "box", position: [-2, 3, 0], halfExtents: { x: 2, y: 3, z: 2 } }),
    ]);
    expect(model.payload.occluder).toBeNull();
  });

  it("gives a model whose file has no materials a plain Material, not one sampling an empty Texture", async () => {
    const results = await importModel(buildBoxGlbFixture(1), {
      fileName: "crate.glb",
      existingGuids: new Set(),
    });
    // A sampler with no image reads transparent black, so the model would draw black.
    expect(results.filter((result) => result.type === "Texture")).toEqual([]);
    const material = results.find((result) => result.type === "Material")!;
    expect(material.dependencies).toEqual([]);
    const nodes = (material.payload as { nodes: { type: string }[] }).nodes;
    expect(nodes.map((node) => node.type)).not.toContain("texture.sample");
    expect(nodes.map((node) => node.type)).toContain("const.color");
    const model = results.find((result) => result.type === "Model")!;
    expect(model.dependencies).toEqual([material.guid]);
    expect(model.payload.materialSlots).toEqual([
      expect.objectContaining({ index: 0, materialGuid: material.guid }),
    ]);
  });

  it("leaves simpleColliders empty when the GLB creates a Skeleton", async () => {
    const { readFile } = await import("node:fs/promises");
    const { resolve } = await import("node:path");
    const bytes = new Uint8Array(
      await readFile(
        resolve("engine-content/kenney-assets/Mannequin/mannequin.glb"),
      ),
    );
    const results = await importModel(bytes, {
      fileName: "mannequin.glb",
      existingGuids: new Set(),
    });
    const model = results.find((result) => result.type === "Model")!;
    expect(model.payload.skeletonGuid).toEqual(expect.any(String));
    expect(model.payload.simpleColliders).toEqual([]);
  });

  it("uniquifies duplicate glTF image names so Kenney Mannequin can import", async () => {
    const { readFile } = await import("node:fs/promises");
    const { resolve } = await import("node:path");
    const bytes = new Uint8Array(
      await readFile(
        resolve("engine-content/kenney-assets/Mannequin/mannequin.glb"),
      ),
    );
    const results = await importModel(bytes, {
      fileName: "mannequin.glb",
      existingGuids: new Set(),
    });
    const names = results.map((result) => result.name);
    expect(names).toContain("mannequin");
    expect(new Set(names).size).toBe(names.length);
    expect(
      results.find((result) => result.type === "Skeleton")?.payload.kind,
    ).toBe("hierarchy");
    expect(
      results.filter((result) => result.type === "Animation"),
    ).toHaveLength(27);
    expect(
      results.find((result) => result.type === "Material")?.payload.shadingModel,
    ).toBe("unlit");
  });

  it("gives every imported asset a type the Asset Registry nodes can target", async () => {
    const { readFile } = await import("node:fs/promises");
    const { resolve } = await import("node:path");
    const mannequin = new Uint8Array(
      await readFile(resolve("engine-content/kenney-assets/Mannequin/mannequin.glb")),
    );
    const options = (fileName: string) => ({ fileName, existingGuids: new Set<string>() });
    const imported = [
      ...(await importByExtension("mannequin.glb", mannequin, options("mannequin.glb"))),
      ...(await importByExtension("albedo.png", PNG, options("albedo.png"))),
      ...(await importByExtension("hit.wav", WAV, options("hit.wav"))),
      ...(await importByExtension("Ui.woff2", WOFF2, options("Ui.woff2"))),
    ];
    // The fixtures reach every kind of asset the importers create.
    expect(new Set(imported.map((result) => result.type))).toEqual(
      new Set(["Model", "Material", "Texture", "Skeleton", "Animation", "Audio", "Font"]),
    );
    for (const result of imported) expect(ASSET_TYPES, result.type).toContain(result.type);
  });

  it.each([
    ["notes.txt", "Haptic can't import .txt files."],
    ["README", "Haptic can't import a file without an extension."],
    ["Spin.ts", "It is the source of a Code asset, and imports with its .code.hasset."],
    ["crate.bin", "It belongs to a model, and imports with it."],
    ["crate.mtl", "It belongs to a model, and imports with it."],
  ])("says in a user's words why %s does not import on its own", async (fileName, reason) => {
    await expect(importByExtension(fileName, new Uint8Array([1]), { fileName, existingGuids: new Set() })).rejects.toThrow(new Error(reason));
  });

  it("rejects OBJ, STL, FBX, and invalid GLB bytes", async () => {
    await expect(
      importByExtension("mesh.obj", new Uint8Array([1]), {
        fileName: "mesh.obj",
        existingGuids: new Set(),
      }),
    ).rejects.toThrow(/^Haptic can't import \.(?:obj|stl|fbx) files\.$/);
    await expect(
      importModel(new Uint8Array([1]), { fileName: "mesh.obj", existingGuids: new Set() }),
    ).rejects.toThrow(/GLB or glTF/i);
    await expect(
      importByExtension("mesh.stl", new Uint8Array([1]), {
        fileName: "mesh.stl",
        existingGuids: new Set(),
      }),
    ).rejects.toThrow(/^Haptic can't import \.(?:obj|stl|fbx) files\.$/);
    await expect(
      importByExtension("hero.fbx", new Uint8Array([1]), {
        fileName: "hero.fbx",
        existingGuids: new Set(),
      }),
    ).rejects.toThrow(/^Haptic can't import \.(?:obj|stl|fbx) files\.$/);
    await expect(
      importModel(new Uint8Array([9]), {
        fileName: "hero.glb",
        existingGuids: new Set(),
      }),
    ).rejects.toThrow(/GLB or glTF/i);
    expect(importerForExtension("obj")).toBeUndefined();
    expect(importerForExtension("stl")).toBeUndefined();
    expect(importerForExtension("bin")).toBeUndefined();
    expect(importerForExtension("mtl")).toBeUndefined();
    expect(registeredImportAccept()).toMatch(/\.glb/);
    expect(registeredImportAccept()).toMatch(/\.gltf/);
    expect(registeredImportAccept()).not.toMatch(/\.fbx/);
    expect(registeredImportAccept()).not.toMatch(/\.stl/);
    expect(registeredImportAccept()).not.toMatch(/\.bin/);
    expect(registeredImportAccept()).not.toMatch(/\.mtl/);
    expect(pickerImportAccept()).toMatch(/\.obj/);
    expect(pickerImportAccept()).toMatch(/\.bin/);
    expect(pickerImportAccept()).toMatch(/\.mtl/);
    expect(pickerImportAccept()).toMatch(/\.fbx/);
    expect(pickerImportAccept()).toMatch(/\.stl/);
    // The desktop picker offers ZIPs, which the Content Browser expands into a folder.
    expect(pickerImportAccept().split(",")).toContain(".zip");
  });

  it("imports audio with the MIME its bytes carry, whatever its extension says", async () => {
    const results = await importAudio(WAV, {
      fileName: "hit.wav",
      existingGuids: new Set(),
    });
    expect(results[0]!.type).toBe("Audio");
    expect(results[0]!.chunks[0]!.mime).toBe("audio/wav");
    const mime = async (bytes: Uint8Array, fileName: string) =>
      (await importAudio(bytes, { fileName, existingGuids: new Set() }))[0]!.chunks[0]!.mime;
    // An MP3 saved with a .wav name, an Ogg file, a bare MPEG frame, and an MP3 whose first frame follows padding.
    expect(await mime(Uint8Array.from([0x49, 0x44, 0x33, 0x04]), "hit.wav")).toBe("audio/mpeg");
    expect(await mime(Uint8Array.from([0x4f, 0x67, 0x67, 0x53, 0x00]), "theme.ogg")).toBe("audio/ogg");
    expect(await mime(Uint8Array.from([0xff, 0xfb, 0x90, 0x00]), "hit.mp3")).toBe("audio/mpeg");
    expect(await mime(Uint8Array.from([0, 0, 0, 0xff, 0xfb, 0x90, 0x00]), "hit.mp3")).toBe("audio/mpeg");
  });

  it("refuses bytes that are not MP3, WAV or Ogg audio, whatever the extension", async () => {
    for (const [fileName, bytes] of [
      ["hit.wav", Uint8Array.from([1])],
      ["hit.mp3", new Uint8Array(4096)],
      ["theme.ogg", PNG],
      ["voice.mp3", new TextEncoder().encode("<html>not found</html>")],
    ] as const) {
      await expect(importAudio(bytes, { fileName, existingGuids: new Set() }), fileName)
        .rejects.toThrow("The file is not MP3, WAV or Ogg audio: its contents do not start with an audio signature.");
    }
  });

  it("refuses bytes that are not a PNG, JPEG, WebP or GIF image, whatever the extension", async () => {
    for (const [fileName, bytes] of [
      ["albedo.png", Uint8Array.from([1, 2, 3])],
      ["photo.jpg", WAV],
      ["leaf.webp", Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45])],
      ["page.gif", new TextEncoder().encode("<html>not found</html>")],
    ] as const) {
      await expect(importImage(bytes, { fileName, existingGuids: new Set() }), fileName).rejects.toThrow(/not a PNG, JPEG, WebP or GIF image/);
    }
    // A JPEG named .png still imports: the bytes decide, as browsers decode them.
    await expect(importImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]), { fileName: "photo.png", existingGuids: new Set() })).resolves.toHaveLength(1);
  });

  it("refuses an image larger than the size limit from its header, and imports one at the limit", async () => {
    const at = await importImage(pngHeader(8192, 8192), { fileName: "big.png", existingGuids: new Set() });
    expect(at[0]!.payload).toMatchObject({ width: 8192, height: 8192 });
    for (const [fileName, bytes] of [
      ["wide.png", pngHeader(8193, 16)],
      ["tall.webp", webpHeader("VP8L", 16, 16384)],
      ["huge.gif", gifHeader(60000, 60000)],
    ] as const) {
      const rejection = importImage(bytes, { fileName, existingGuids: new Set() });
      await expect(rejection, fileName).rejects.toThrow(ImportLimitError);
      await expect(rejection, fileName).rejects.toThrow(/the import limit is 8,192 × 8,192/);
    }
    await expect(importImage(pngHeader(8193, 16), { fileName: "wide.png", existingGuids: new Set() }))
      .rejects.toThrow("The size of the image is 8,193 × 16 pixels; the import limit is 8,192 × 8,192. Resize it in an image editor before importing.");
  });

  it("labels preview blobs from WAV, MP3, and OGG bytes", () => {
    const wav = new Uint8Array(12);
    wav.set([0x52, 0x49, 0x46, 0x46], 0);
    wav.set([0x57, 0x41, 0x56, 0x45], 8);
    expect(mimeForAudioBytes(wav)).toBe("audio/wav");
    expect(mimeForAudioBytes(new Uint8Array([0x49, 0x44, 0x33, 0x04]))).toBe(
      "audio/mpeg",
    );
    expect(mimeForAudioBytes(new Uint8Array([0xff, 0xfb, 0x90, 0x00]))).toBe(
      "audio/mpeg",
    );
    expect(
      mimeForAudioBytes(new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00])),
    ).toBe("audio/ogg");
  });

  it("imports fonts and attaches facetype JSON to an existing Font", async () => {
    const font = await importFont(WOFF2, {
      fileName: "Ui.woff2",
      existingGuids: new Set(),
    });
    expect(font[0]!.type).toBe("Font");
    expect(font[0]!.payload.family).toBe("Ui");
    expect((font[0]!.payload.representations as { source: boolean }).source).toBe(
      true,
    );

    const attached = await importFont(
      new TextEncoder().encode(JSON.stringify({ glyphs: [] })),
      {
        fileName: "Ui.facetype.json",
        existingGuids: new Set([font[0]!.guid]),
        fontGuidsByName: new Map([["Ui", font[0]!.guid]]),
      },
    );
    expect(attached[0]!.attachToGuid).toBe(font[0]!.guid);
    expect(attached[0]!.chunks[0]!.kind).toBe("font-facetype");
    expect(attached[0]!.chunks[0]!.id).toBe("facetype-glyphs");
  });

  it("imports every font signature and refuses bytes that are not a font, whatever the extension", async () => {
    const tagged = (tag: string) => Uint8Array.from([...tag].map((character) => character.charCodeAt(0)).concat([0, 0, 0, 0]));
    for (const [fileName, tag] of [
      ["Sans.ttf", "\u0000\u0001\u0000\u0000"], ["Mac.ttf", "true"], ["Serif.otf", "OTTO"],
      ["Family.ttf", "ttcf"], ["Web.woff", "wOFF"], ["Web.woff2", "wOF2"],
    ] as const) {
      await expect(importFont(tagged(tag), { fileName, existingGuids: new Set() }), fileName).resolves.toHaveLength(1);
    }
    for (const [fileName, bytes] of [["Ui.woff2", Uint8Array.from([1, 2])], ["Ui.ttf", PNG], ["Ui.otf", new TextEncoder().encode("<html>")]] as const) {
      await expect(importFont(bytes, { fileName, existingGuids: new Set() }), fileName).rejects.toThrow(/not a TrueType, OpenType, WOFF or WOFF2 font/);
    }
  });

  it("imports an MSDF JSON+PNG pair as Font chunks, not a Texture", async () => {
    const json = new TextEncoder().encode(
      JSON.stringify({ pages: ["Ui-msdf.png"], chars: [] }),
    );
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const created = await importFont(json, {
      fileName: "Ui-msdf.json",
      existingGuids: new Set(),
      sidecars: { "Ui-msdf.png": png },
    });
    expect(created[0]!.type).toBe("Font");
    expect(created[0]!.attachToGuid).toBeUndefined();
    expect(created[0]!.payload.representations).toMatchObject({
      source: false,
      msdfJson: true,
      msdfPng: true,
      msdf: true,
    });
    expect(created[0]!.chunks.map((chunk) => chunk.id).sort()).toEqual([
      "msdf-atlas",
      "msdf-atlas-png",
    ]);
  });

  it("recognizes font glyph JSON by the generators' shape and rejects other JSON", async () => {
    const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
    const options = (fileName: string) => ({ fileName, existingGuids: new Set<string>() });
    const [msdf] = await importByExtension("Ui.json", json({ info: { size: 32 }, chars: [] }), options("Ui.json"));
    expect(msdf!.chunks[0]!.kind).toBe("font-msdf");
    const [facetype] = await importByExtension("Ui.json", json({ glyphs: {}, resolution: 1000 }), options("Ui.json"));
    expect(facetype!.chunks[0]!.kind).toBe("font-facetype");
    for (const value of [{ atlas: "sheet.png", frames: {} }, { chars: "abc" }, { facetype: true }, { name: "config" }]) {
      await expect(importByExtension("data.json", json(value), options("data.json")), JSON.stringify(value))
        .rejects.toThrow(/not a font file/);
    }
  });

  it("attaches an MSDF PNG named with msdf to an existing Font and leaves MSDF incomplete without JSON", async () => {
    const attached = await importFont(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
      fileName: "Ui-msdf.png",
      existingGuids: new Set(["font-ui"]),
      fontGuidsByName: new Map([["Ui", "font-ui"]]),
    });
    expect(attached[0]!.attachToGuid).toBe("font-ui");
    expect(attached[0]!.chunks[0]).toMatchObject({
      id: "msdf-atlas-png",
      kind: "font-msdf-png",
    });
    expect(attached[0]!.payload.representations).toMatchObject({
      msdfJson: false,
      msdfPng: true,
      msdf: false,
    });
  });

  it("routes an MSDF PNG through importByExtension instead of creating a Texture", async () => {
    const results = await importByExtension(
      "Roboto.msdf.png",
      new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      { fileName: "Roboto.msdf.png", existingGuids: new Set() },
    );
    expect(results[0]!.type).toBe("Font");
    expect(results[0]!.chunks[0]!.id).toBe("msdf-atlas-png");
  });

  it("imports .hasset and remaps colliding guids", async () => {
    const bytes = await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [],
        guid: "taken",
        type: "Texture",
        name: "Tex",
        engineVersion: "0.0.0",
        version: 1,
        mode: "thin",
        dependencies: [],
        parentClass: null,
        payload: {},
      },
      chunks: [
        {
          id: "pixels",
          kind: "pixels",
          mime: "image/png",
          data: new Uint8Array([1]),
        },
      ],
    });
    const results = await importHasset(bytes, {
      fileName: "tex.hasset",
      existingGuids: new Set(["taken"]),
    });
    const remapped = remapImportResultGuids(results, new Set(["taken"]));
    expect(remapped[0]!.guid).not.toBe("taken");
  });

  it("rewrites Audio payload guids when the batch remaps", async () => {
    const remapped = remapImportResultGuids(
      [
        {
          type: "Audio",
          name: "Jump",
          guid: "audio-1",
          version: 1,
          dependencies: ["ch-1", "att-1"],
          parentClass: null,
          payload: {
            volume: 1,
            audioChannelGuid: "ch-1",
            soundAttenuationGuid: "att-1",
          },
          chunks: [],
        },
        {
          type: "AudioChannel",
          name: "SFX",
          guid: "ch-1",
          version: 1,
          dependencies: [],
          parentClass: null,
          payload: { parentChannelGuid: null, effects: [] },
          chunks: [],
        },
      ],
      new Set(["ch-1"]),
    );
    const audio = remapped.find((entry) => entry.type === "Audio")!;
    const channel = remapped.find((entry) => entry.type === "AudioChannel")!;
    expect(channel.guid).not.toBe("ch-1");
    expect(audio.payload.audioChannelGuid).toBe(channel.guid);
    expect(audio.dependencies).toContain(channel.guid);
  });
});


it("remaps native Input Type references inside document chunks and nested graph defaults", () => {
  const value = { functionGraphs: { fn: { nodes: [{ data: { "default:input": { Name: "Jump", Asset: "jump" } } }] } } };
  const results = remapImportResultGuids([
    { type: "InputAction", name: "Jump", guid: "jump", version: 1, dependencies: [], payload: {}, chunks: [] },
    { type: "Class", name: "Player", guid: "player", version: 1, dependencies: ["jump"], payload: value, chunks: [{ id: "document", kind: "document", mime: "application/json", data: new TextEncoder().encode(JSON.stringify(value)) }] },
  ], new Set(["jump"]));
  const guid = results[0]!.guid;
  expect(guid).not.toBe("jump");
  const expected = { functionGraphs: { fn: { nodes: [{ data: { "default:input": { Name: "Jump", Asset: guid } } }] } } };
  expect(results[1]!.payload).toEqual(expected);
  expect(JSON.parse(new TextDecoder().decode(results[1]!.chunks[0]!.data))).toEqual(expected);
  expect(results[1]!.dependencies).toEqual([guid]);
});

it("refuses a colliding import whose document cannot be remapped instead of keeping its old references", () => {
  expect(() => remapImportResultGuids([
    { type: "InputAction", name: "Jump", guid: "jump", version: 1, dependencies: [], payload: {}, chunks: [] },
    { type: "Class", name: "Player", guid: "player", version: 1, dependencies: ["jump"], payload: {}, chunks: [{ id: "document", kind: "document", mime: "application/json", data: new TextEncoder().encode("{ not json") }] },
  ], new Set(["jump"]))).toThrow(/Player.*Nothing was imported/);
});

it("remaps every stored reference to a colliding asset, keeping values declared as text", () => {
  const asset = (type: string, guid: string, payload: Record<string, unknown>, document?: Record<string, unknown>) => ({
    type, name: guid, guid, version: 1, dependencies: [], payload,
    chunks: document ? [{ id: "document", kind: "document", mime: "application/json", data: new TextEncoder().encode(JSON.stringify(document)) }] : [],
  });
  const scene = { actors: [{ id: "a", classId: "Actor", components: [
    { id: "mesh", classId: "MeshComponent", properties: { assetGuid: "tex", materialSlotOverrides: { Body: "mat" } } },
    { id: "label", classId: "2DRichTextComponent", properties: { text: "Coin [img=tex size=14] x3 [IMG=other] [img=assets/My Tex.texture.hasset#tex]" } },
  ] }] };
  const player = {
    members: [
      { kind: "variable", name: "Skin", typeId: "asset", typeClassId: "Texture", defaultValue: "tex" },
      { kind: "variable", name: "Caption", typeId: "string", defaultValue: "tex" },
    ],
    functionGraphs: { fn: { nodes: [{ data: { dataSchema: [{ id: "Caption", name: "Caption", typeId: "string" }], "default:values": { Caption: "tex" } } }] } },
  };
  const results = remapImportResultGuids([
    asset("Texture", "tex", {}),
    asset("Material", "mat", {}),
    asset("Font", "fallback", {}),
    asset("Tileset", "set", { textureGuid: "tex" }),
    asset("Sprite", "sprite", { textureGuid: "tex" }),
    asset("Tilemap", "map", { tilesets: [{ guid: "set", firstGid: 1, tileCount: 4 }] }),
    asset("Font", "font", { fallbackGuids: ["fallback"] }),
    asset("Water", "water", { materialGuid: "mat" }),
    asset("SkyboxCreator", "sky", { sourceTextureGuid: "tex", generatedFaces: { px: "tex", nx: null } }),
    asset("MaterialInstance", "inst", { parentGuid: "mat" }, { parentGuid: "mat", overrides: { Albedo: { kind: "texture", textureAssetGuid: "tex" } } }),
    asset("Scene", "scene", {}, scene),
    asset("Class", "player", player, player),
  ], new Set(["tex", "mat", "set", "fallback"]));
  const guid = (name: string) => results.find((entry) => entry.name === name)!.guid;
  const payload = (name: string) => results.find((entry) => entry.name === name)!.payload;
  const document = (name: string) => JSON.parse(new TextDecoder().decode(results.find((entry) => entry.name === name)!.chunks[0]!.data));
  for (const name of ["tex", "mat", "set", "fallback"]) expect(guid(name)).not.toBe(name);
  expect(payload("set")).toEqual({ textureGuid: guid("tex") });
  expect(payload("sprite")).toEqual({ textureGuid: guid("tex") });
  expect(payload("map")).toEqual({ tilesets: [{ guid: guid("set"), firstGid: 1, tileCount: 4 }] });
  expect(payload("font")).toEqual({ fallbackGuids: [guid("fallback")] });
  expect(payload("water")).toEqual({ materialGuid: guid("mat") });
  expect(payload("sky")).toEqual({ sourceTextureGuid: guid("tex"), generatedFaces: { px: guid("tex"), nx: null } });
  expect(document("inst")).toEqual({ parentGuid: guid("mat"), overrides: { Albedo: { kind: "texture", textureAssetGuid: guid("tex") } } });
  expect(document("scene").actors[0].components[0].properties).toEqual({ assetGuid: guid("tex"), materialSlotOverrides: { Body: guid("mat") } });
  expect(document("scene").actors[0].components[1].properties.text).toBe(`Coin [img=${guid("tex")} size=14] x3 [IMG=other] [img=assets/My Tex.texture.hasset#${guid("tex")}]`);
  expect(document("player").members.map((member: { defaultValue: unknown }) => member.defaultValue)).toEqual([guid("tex"), "tex"]);
  expect(document("player").functionGraphs.fn.nodes[0].data["default:values"]).toEqual({ Caption: "tex" });
  expect(payload("player")).toEqual(document("player"));
});
