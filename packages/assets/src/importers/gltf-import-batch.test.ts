import { describe, expect, it } from "vitest";
import { encodeGlbJsonBin } from "./glb-parse";
import {
  embedGltfImportBatch,
  groupGltfImportSidecars,
} from "./gltf-import-batch";
import { ONE_BY_ONE_PNG } from "../test-support/glb-fixtures";

function kenneyStyleSidecarGlb(name: string): { name: string; bytes: Uint8Array } {
  return {
    name,
    bytes: encodeGlbJsonBin(
      {
        asset: { version: "2.0" },
        buffers: [{ byteLength: 0 }],
        images: [{ name: "colormap", uri: "Textures/colormap.png" }],
      },
      new Uint8Array(0),
    ),
  };
}

describe("groupGltfImportSidecars", () => {
  it("gives two Kenney GLBs the shared colormap PNG and drops it from rest", () => {
    const tree = kenneyStyleSidecarGlb("tree.glb");
    const house = kenneyStyleSidecarGlb("house.glb");
    const colormap = { name: "colormap.png", bytes: ONE_BY_ONE_PNG };
    const unrelated = {
      name: "readme.txt",
      bytes: new TextEncoder().encode("hi"),
    };
    const grouped = groupGltfImportSidecars([
      tree,
      house,
      colormap,
      unrelated,
    ]);
    expect(grouped.models).toHaveLength(2);
    expect(grouped.models.map((entry) => entry.model.name).sort()).toEqual([
      "house.glb",
      "tree.glb",
    ]);
    for (const entry of grouped.models) {
      expect(entry.sidecars.map((file) => file.name)).toEqual(["colormap.png"]);
    }
    expect(grouped.rest.map((file) => file.name)).toEqual(["readme.txt"]);
  });

  it("keeps a lone GLB with no matching sidecar", () => {
    const grouped = groupGltfImportSidecars([kenneyStyleSidecarGlb("crate.glb")]);
    expect(grouped.models[0]!.sidecars).toEqual([]);
    expect(grouped.rest).toEqual([]);
  });
});

function sidecarGltf(name: string, bufferUri: string): { name: string; bytes: Uint8Array } {
  return {
    name,
    bytes: new TextEncoder().encode(
      JSON.stringify({
        asset: { version: "2.0" },
        buffers: [{ uri: bufferUri, byteLength: 4 }],
      }),
    ),
  };
}

describe("embedGltfImportBatch missing BIN", () => {
  it("keeps the original .gltf when the matching .bin is missing so siblings still import", () => {
    const gltf = sidecarGltf("Hero.gltf", "Hero.bin");
    const png = { name: "notes.png", bytes: ONE_BY_ONE_PNG };
    const { files: out } = embedGltfImportBatch([gltf, png]);
    expect(out.map((file) => file.name)).toEqual(["Hero.gltf", "notes.png"]);
    expect(out[0]).toBe(gltf);
  });

  it("still imports the images a .gltf references when its .bin is missing", () => {
    const gltf = {
      name: "Hero.gltf",
      bytes: new TextEncoder().encode(JSON.stringify({
        asset: { version: "2.0" },
        buffers: [{ uri: "Hero.bin", byteLength: 4 }],
        images: [{ uri: "Hero_albedo.png" }],
      })),
    };
    const albedo = { name: "Hero_albedo.png", bytes: ONE_BY_ONE_PNG };
    const { files: out } = embedGltfImportBatch([gltf, albedo]);
    expect(out).toEqual([gltf, albedo]);
  });

  it("does not consume an unrelated picker .bin when the glTF BIN is still missing", () => {
    const gltf = sidecarGltf("Hero.gltf", "Hero.bin");
    const other = { name: "other.bin", bytes: new Uint8Array([1, 2, 3, 4]) };
    const { files: out } = embedGltfImportBatch([gltf, other]);
    expect(out.map((file) => file.name)).toEqual(["Hero.gltf", "other.bin"]);
  });

  it("embeds when the picker .bin matches the buffer URI basename (FAB folder prefix)", () => {
    const gltf = sidecarGltf("Hero.gltf", "buffers/Hero.bin");
    const bin = { name: "Hero.bin", bytes: new Uint8Array([1, 2, 3, 4]) };
    const { files: out } = embedGltfImportBatch([gltf, bin]);
    expect(out).toHaveLength(1);
    expect(out[0]!.name).toBe("Hero.glb");
  });
});

describe("embedGltfImportBatch", () => {
  it("embeds the shared atlas into each GLB and does not re-import the PNG", () => {
    const { files: prepared, warnings } = embedGltfImportBatch([
      kenneyStyleSidecarGlb("tree.glb"),
      kenneyStyleSidecarGlb("house.glb"),
      { name: "colormap.png", bytes: ONE_BY_ONE_PNG },
      { name: "notes.txt", bytes: new TextEncoder().encode("x") },
    ]);
    expect(prepared.map((file) => file.name).sort()).toEqual([
      "house.glb",
      "notes.txt",
      "tree.glb",
    ]);
    const tree = prepared.find((file) => file.name === "tree.glb")!;
    expect(tree.bytes).not.toEqual(kenneyStyleSidecarGlb("tree.glb").bytes);
    expect(warnings).toEqual([]);
  });

  it("warns for each model whose texture files were not picked with it", () => {
    const { files, warnings } = embedGltfImportBatch([
      kenneyStyleSidecarGlb("tree.glb"),
      kenneyStyleSidecarGlb("house.glb"),
    ]);
    expect(files.map((file) => file.name)).toEqual(["tree.glb", "house.glb"]);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toMatch(/^tree\.glb: .*Textures\/colormap\.png/);
    expect(warnings[1]).toMatch(/^house\.glb: .*Textures\/colormap\.png/);
  });

  it("warns only about the texture files that are missing", () => {
    const model = {
      name: "tree.gltf",
      bytes: new TextEncoder().encode(JSON.stringify({
        asset: { version: "2.0" },
        images: [{ uri: "Textures/albedo.png" }, { uri: "Textures/normal.png" }],
      })),
    };
    const { files, warnings } = embedGltfImportBatch([
      model,
      { name: "albedo.png", bytes: ONE_BY_ONE_PNG },
    ]);
    expect(files.map((file) => file.name)).toEqual(["tree.glb"]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("Textures/normal.png");
    expect(warnings[0]).not.toContain("albedo");
  });

  it("does not warn when a model's BIN is missing, because the model itself fails to import", () => {
    const { warnings } = embedGltfImportBatch([sidecarGltf("Hero.gltf", "Hero.bin")]);
    expect(warnings).toEqual([]);
  });

  it("does not ask for textures in a format no import reads, nor for one that has another copy", () => {
    const model = (textures: Record<string, unknown>[]) => embedGltfImportBatch([
      { name: "lamp.gltf", bytes: new TextEncoder().encode(JSON.stringify({ asset: { version: "2.0" }, images: [{ uri: "lamp.ktx2" }, { uri: "lamp.png" }], textures })) },
      { name: "lamp.png", bytes: ONE_BY_ONE_PNG },
    ]).warnings;
    const extensions = { KHR_texture_basisu: { source: 0 } };
    expect(model([{ extensions }])).toEqual([expect.stringMatching(/^lamp\.gltf: .*KTX2.*lamp\.ktx2/)]);
    expect(model([{ source: 1, extensions }])).toEqual([]);
  });
});
