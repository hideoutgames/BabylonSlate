import { describe, expect, it } from "vitest";
import type { MaterialDocument } from "@haptic/shader-graph";
import { gltfByNumbers, type GltfNumbers } from "../test-support/gltf-by-numbers";
import { splitGlbJsonBin } from "./glb-parse";
import { importModel } from "./model";

const TRIANGLE: GltfNumbers = { values: [0, 0, 0, 1, 0, 0, 0, 1, 0], size: 3 };

const importFile = (json: Record<string, unknown>, accessors: GltfNumbers[]) =>
  importModel(gltfByNumbers(json, accessors), { fileName: "Thing.glb", existingGuids: new Set() });

describe("importing a glTF file", () => {
  it("draws the vertex colors of a file that has no materials", async () => {
    const colorSource = async (attributes: Record<string, number>) => {
      const results = await importFile({ nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes }] }] }, [TRIANGLE, { values: [1, 0, 0, 0, 1, 0, 0, 0, 1], size: 3 }]);
      const material = results.find((result) => result.type === "Material")!.payload as unknown as MaterialDocument;
      const edge = material.edges.find((entry) => entry.targetPinId === "baseColor")!;
      return [material.nodes.find((node) => node.id === edge.sourceNodeId)!.type, edge.sourcePinId];
    };
    expect(await colorSource({ POSITION: 0, COLOR_0: 1 })).toEqual(["input.vertexColor", "rgb"]);
    expect(await colorSource({ POSITION: 0 })).toEqual(["const.color", "out"]);
  });

  const drawn = { nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }] };
  const noticesOf = async (json: Record<string, unknown>) => (await importFile({ materials: [{ name: "Paint" }], ...drawn, ...json }, [TRIANGLE])).flatMap((result) => result.notices ?? []);
  const withMaterial = (extensions: Record<string, unknown>) => ({ materials: [{ name: "Paint", extensions }] });
  const image = (name: string, bytes: number[], mimeType: string) => ({ name, mimeType, uri: `data:${mimeType};base64,${btoa(String.fromCharCode(...bytes))}` });
  const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], KTX2 = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb];

  it.each([
    ["cameras, lights and further scenes", { cameras: [{}, {}], scenes: [{ nodes: [0] }, { nodes: [0] }], nodes: [{ mesh: 0, extensions: { KHR_lights_punctual: { light: 0 } } }] }, ["2 cameras, 1 light and 1 other scene"]],
    ["points and lines", { meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 0 }, { attributes: { POSITION: 0 }, mode: 3 }, { attributes: { POSITION: 0 }, mode: 5, material: 0 }] }] }, ["2 mesh parts made of points or lines"]],
    ["the material of a mesh that names none", { meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }, { attributes: { POSITION: 0 } }] }] }, ["1 mesh part has no material"]],
    ["material features", withMaterial({ KHR_materials_clearcoat: { clearcoatFactor: 1 }, KHR_materials_sheen: { sheenColorFactor: [0.2, 0, 0] } }), ["no clear coat or sheen: Paint draws without"]],
    ["material variants", { extensions: { KHR_materials_variants: { variants: [{}, {}] } } }, ["2 material variants"]],
    ["a third UV set", { images: [image("Sheet", PNG, "image/png")], textures: [{ source: 0 }], materials: [{ name: "Paint", emissiveTexture: { index: 0, texCoord: 2 } }] }, ["Paint reads a texture on a third or later UV set"]],
    ["hidden and repeated objects", { nodes: [{ mesh: 0, extensions: { KHR_node_visibility: { visible: false }, EXT_mesh_gpu_instancing: {} } }] }, ["1 object that the file hides", "1 object that the file repeats"]],
    ["an extension nobody here knows", { extensionsUsed: ["ACME_fur"] }, ["ACME_fur"]],
  ])("says that it leaves out %s", async (_, json, expected) => {
    const notices = await noticesOf(json);
    expect(notices).toEqual(expected.map((text) => expect.stringContaining(text)));
  });

  it("says nothing of a file it imports whole, nor of extensions written with the values that do nothing", async () => {
    expect(await noticesOf({})).toEqual([]);
    expect(await noticesOf({ extensionsUsed: ["KHR_materials_ior", "KHR_xmp_json_ld"], ...withMaterial({
      KHR_materials_ior: { ior: 1.45 }, KHR_materials_specular: { specularFactor: 1, specularColorFactor: [1, 1, 1] }, KHR_materials_clearcoat: { clearcoatFactor: 0 },
      KHR_materials_transmission: {}, KHR_materials_emissive_strength: { emissiveStrength: 4 }, KHR_materials_unlit: {},
    }) })).toEqual([]);
  });

  it("names a texture it cannot read, makes no Texture of it, and uses the readable copy where the file has one", async () => {
    const textures = async (texture: Record<string, unknown>) => {
      const results = await importFile({ ...drawn, images: [image("Bark", KTX2, "image/ktx2"), image("BarkPng", PNG, "image/png")], textures: [texture],
        materials: [{ name: "Paint", pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }] }, [TRIANGLE]);
      const { dependencies } = results.find((result) => result.type === "Material")!;
      return { made: results.filter((result) => result.type === "Texture").map((result) => result.name), sampled: dependencies.length, notices: results.flatMap((result) => result.notices ?? []) };
    };
    const extensions = { KHR_texture_basisu: { source: 0 } };
    expect(await textures({ extensions })).toEqual({ made: ["Thing_BarkPng"], sampled: 0, notices: [expect.stringContaining("KTX2 or AVIF (Bark)")] });
    expect(await textures({ source: 1, extensions })).toEqual({ made: ["Thing_BarkPng"], sampled: 1, notices: [] });
  });

  it("keeps the texels of an image as the file stores them, without the gamma a browser would apply", async () => {
    const chunk = (type: string) => [0, 0, 0, 0, ...Array.from(type, (character) => character.charCodeAt(0)), 0, 0, 0, 0];
    const results = await importFile({ ...drawn, materials: [{}], images: [image("Bark", [...PNG, ...chunk("gAMA"), ...chunk("IDAT")], "image/png")] }, [TRIANGLE]);
    expect([...results.find((result) => result.type === "Texture")!.chunks[0]!.data]).toEqual([...PNG, ...chunk("IDAT")]);
  });

  it("stores a file that requires what it can do without as one the loader takes", async () => {
    const [model] = await importFile({ ...drawn, ...withMaterial({ KHR_materials_sheen: { sheenColorFactor: [1, 1, 1] } }), extensionsRequired: ["KHR_materials_sheen", "KHR_mesh_quantization"] }, [TRIANGLE]);
    expect(splitGlbJsonBin(model!.chunks[0]!.data)!.json.extensionsRequired).toEqual(["KHR_mesh_quantization"]);
    expect(model!.notices).toHaveLength(1);
  });

  it.each(["KHR_meshopt_compression", "ACME_shapes"])("does not import a file that cannot be read without %s", async (name) => {
    await expect(importFile({ ...drawn, materials: [{}], extensionsRequired: [name] }, [TRIANGLE])).rejects.toThrow(name);
  });

  describe("refuses a file that is not valid", () => {
    const whole = { materials: [{}], ...drawn };
    const pick = (fileName: string, bytes: Uint8Array | string) =>
      importModel(typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes, { fileName, existingGuids: new Set() });
    const glb = gltfByNumbers(whole, [TRIANGLE]);

    it.each([
      ["a .gltf that is not JSON", "a.gltf", "{ \"asset\": ", "not valid JSON"],
      ["JSON that is not glTF", "a.gltf", "{}", "names no glTF version"],
      ["a glTF 1.0 file", "a.gltf", JSON.stringify({ asset: { version: "1.0" }, meshes: { a: {} } }), "glTF 1.0"],
      ["text named .glb", "a.glb", "not a model at all", "not a GLB"],
      ["a .glb cut short", "a.glb", glb.slice(0, glb.length - 8), "ends before its data"],
    ])("%s", async (_, fileName, bytes, message) => {
      await expect(pick(fileName, bytes)).rejects.toThrow(message);
    });

    it.each([
      ["a mesh whose data is missing", { meshes: [{ primitives: [{ attributes: { POSITION: 7 } }] }] }, "mesh 0 names an entry of its accessors"],
      ["a node with a mesh that is not there", { nodes: [{ mesh: 3 }] }, "node 0 names an entry of its meshes"],
      ["data past the end of the buffer", { bufferViews: [{ buffer: 0, byteLength: 999 }] }, "buffer view 0 reads past the end"],
      ["an accessor past the end of its view", { accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: "VEC3" }] }, "accessor 0 reads past the end"],
      ["a node inside itself", { nodes: [{ mesh: 0, children: [1] }, { children: [0] }], scenes: [{ nodes: [0] }] }, "lies inside itself"],
    ])("%s", async (_, json, message) => {
      await expect(importFile({ ...whole, ...json }, [TRIANGLE])).rejects.toThrow(message);
    });
  });
});
