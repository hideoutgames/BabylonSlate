import { describe, expect, it } from "vitest";
import type { MaterialDocument } from "@haptic/shader-graph";
import { gltfByNumbers, type GltfNumbers } from "../test-support/gltf-by-numbers";
import { CONVERTED_FROM, splitGlbJsonBin } from "./glb-parse";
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
  const noticesOf = async (json: Record<string, unknown>) => (await importFile({ materials: [{ name: "Paint" }], ...drawn, ...json }, [TRIANGLE])).flatMap((result) => result.notices ?? []).map(({ message, quiet }) => quiet ? `quiet: ${message}` : message);
  const withMaterial = (extensions: Record<string, unknown>, pbrMetallicRoughness?: Record<string, unknown>) => ({ materials: [{ name: "Paint", extensions, ...(pbrMetallicRoughness ? { pbrMetallicRoughness } : {}) }] });
  const image = (name: string, bytes: number[], mimeType: string) => ({ name, mimeType, uri: `data:${mimeType};base64,${btoa(String.fromCharCode(...bytes))}` });
  const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], KTX2 = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb];

  it.each([
    ["cameras, lights and further scenes", { cameras: [{}, {}], scenes: [{ nodes: [0] }, { nodes: [0] }], nodes: [{ mesh: 0, extensions: { KHR_lights_punctual: { light: 0 } } }] }, ["quiet: Imported without 2 cameras, 1 light and 1 other scene"]],
    ["points and lines", { meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 0 }, { attributes: { POSITION: 0 }, mode: 3 }, { attributes: { POSITION: 0 }, mode: 5, material: 0 }] }] }, ["2 mesh parts made of points or lines"]],
    ["the material of a mesh that names none", { meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }, { attributes: { POSITION: 0 } }] }] }, ["1 mesh part has no material"]],
    ["material features", withMaterial({ KHR_materials_clearcoat: { clearcoatFactor: 1 }, KHR_materials_sheen: { sheenColorFactor: [0.2, 0, 0] } }), ["no clear coat or sheen: Paint draws without"]],
    ["material variants", { extensions: { KHR_materials_variants: { variants: [{}, {}] } } }, ["2 material variants"]],
    ["a third UV set", { images: [image("Sheet", PNG, "image/png")], textures: [{ source: 0 }], materials: [{ name: "Paint", emissiveTexture: { index: 0, texCoord: 2 } }] }, ["Paint reads a texture on a third or later UV set"]],
    ["the tint of a reflection", withMaterial({ KHR_materials_specular: { specularColorFactor: [1, 0.5, 0] } }, { metallicFactor: 0 }), ["no specular color: Paint draws without"]],
    ["a reflection stronger than the Specular input gives", withMaterial({ KHR_materials_ior: { ior: 2.4 } }, { metallicFactor: 0 }), ["no reflection of more than 8% on a non-metal: Paint"]],
    ["an extension nobody here knows", { extensionsUsed: ["ACME_fur"] }, ["ACME_fur"]],
  ])("says that it leaves out %s", async (_, json, expected) => {
    const notices = await noticesOf(json);
    expect(notices).toEqual(expected.map((text) => expect.stringContaining(text)));
  });

  it("says nothing of a file it imports whole, nor of extensions written with the values that do nothing", async () => {
    expect(await noticesOf({})).toEqual([]);
    expect(await noticesOf({ extensionsUsed: ["KHR_materials_ior", "KHR_xmp_json_ld"], ...withMaterial({
      KHR_materials_ior: { ior: 1.45 }, KHR_materials_specular: { specularFactor: 0.3, specularColorFactor: [1, 1, 1] }, KHR_materials_clearcoat: { clearcoatFactor: 0 },
      KHR_materials_transmission: {}, KHR_materials_pbrSpecularGlossiness: { specularFactor: [1, 0.8, 0.3] }, KHR_materials_emissive_strength: { emissiveStrength: 4 }, KHR_materials_unlit: {},
    }) })).toEqual([]);
  });

  it("names a texture it cannot read, makes no Texture of it, and uses the readable copy where the file has one", async () => {
    const textures = async (texture: Record<string, unknown>) => {
      const results = await importFile({ ...drawn, images: [image("Bark", KTX2, "image/ktx2"), image("BarkPng", PNG, "image/png")], textures: [texture],
        materials: [{ name: "Paint", pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }] }, [TRIANGLE]);
      const { dependencies } = results.find((result) => result.type === "Material")!;
      return { made: results.filter((result) => result.type === "Texture").map((result) => result.name), sampled: dependencies.length, notices: results.flatMap((result) => result.notices ?? []).map(({ message }) => message) };
    };
    const extensions = { KHR_texture_basisu: { source: 0 } };
    expect(await textures({ extensions })).toEqual({ made: ["Thing_BarkPng"], sampled: 0, notices: [expect.stringContaining("KTX2 or AVIF (Bark)")] });
    expect(await textures({ source: 1, extensions })).toEqual({ made: ["Thing_BarkPng"], sampled: 1, notices: [] });
  });

  describe("a texture's sampler", () => {
    const REPEAT = 10497, CLAMP = 33071, MIRROR = 33648, NEAREST = 9728, LINEAR = 9729, SHRINKS = 9987;
    /** The Textures of one image read with each of `samplers`, and the Texture each Material's sample names, with its Filter. */
    const sampled = async (samplers: Record<string, number>[]) => {
      const results = await importFile({ ...drawn, images: [image("Check", PNG, "image/png")], samplers, textures: samplers.map((_, sampler) => ({ source: 0, sampler })),
        materials: samplers.map((_, index) => ({ name: `Paint${index}`, pbrMetallicRoughness: { baseColorTexture: { index } } })) }, [TRIANGLE]);
      const textures = results.filter(({ type }) => type === "Texture");
      return {
        textures: Object.fromEntries(textures.map(({ name, payload: { usage, compressionState, ...settings } }) => { void compressionState; return [name, { usage, ...settings }]; })),
        reads: results.filter(({ type }) => type === "Material").map(({ payload }) => {
          const { nodes } = payload as unknown as MaterialDocument, { textureGuid, filter } = nodes.find(({ type }) => type === "texture.sample")!.properties;
          // The mesh's own coordinates, whatever the wrap.
          expect(nodes.map(({ type }) => type).filter((type) => type === "input.uv" || type === "math.clamp")).toEqual([]);
          return [textures.find(({ guid }) => guid === textureGuid)!.name, ...(filter ? [filter] : [])].join(" ");
        }),
      };
    };

    it.each([
      ["repeats, blended, with mip levels", {}, { usage: "albedo" }, ""],
      ["repeats when it says so", { wrapS: REPEAT, wrapT: REPEAT, magFilter: LINEAR, minFilter: SHRINKS }, { usage: "albedo" }, ""],
      ["clamps U and mirrors V", { wrapS: CLAMP, wrapT: MIRROR }, { usage: "albedo", wrapU: "clamp", wrapV: "mirror" }, ""],
      ["keeps mip levels where the file asks for none", { magFilter: LINEAR, minFilter: LINEAR }, { usage: "albedo" }, ""],
      ["keeps mip levels for a nearest minFilter", { minFilter: NEAREST }, { usage: "albedo" }, ""],
      ["blends mip levels, whichever it asks for", { minFilter: 9984 }, { usage: "albedo" }, ""],
      ["keeps hard texels", { magFilter: NEAREST }, { usage: "pixelArt" }, " nearest"],
      ["keeps hard texels without mip levels", { magFilter: NEAREST, minFilter: NEAREST }, { usage: "pixelArt" }, " nearest"],
      ["keeps hard texels up close and mip levels at a distance", { magFilter: NEAREST, minFilter: SHRINKS }, { usage: "pixelArt", mipmaps: "on" }, " nearest"],
    ])("%s", async (_, sampler, settings, filter) => {
      expect(await sampled([sampler])).toEqual({ textures: { Thing_Check: settings }, reads: [`Thing_Check${filter}`] });
    });

    it("makes one image a Texture for each way it is sampled, named for it, and one for uses that agree", async () => {
      expect(await sampled([{ wrapS: CLAMP, wrapT: CLAMP }, {}, { wrapS: MIRROR }, { wrapS: CLAMP, wrapT: CLAMP, minFilter: SHRINKS }, { magFilter: NEAREST, wrapT: CLAMP }, { magFilter: NEAREST, minFilter: SHRINKS }, { minFilter: LINEAR }])).toEqual({
        textures: {
          Thing_Check_Clamp: { usage: "albedo", wrapU: "clamp", wrapV: "clamp" }, Thing_Check: { usage: "albedo" }, Thing_Check_Mirror_U: { usage: "albedo", wrapU: "mirror" },
          Thing_Check_Clamp_V_Nearest: { usage: "pixelArt", wrapV: "clamp" }, Thing_Check_Nearest_Mipmaps: { usage: "pixelArt", mipmaps: "on" },
        },
        reads: ["Thing_Check_Clamp", "Thing_Check", "Thing_Check_Mirror_U", "Thing_Check_Clamp", "Thing_Check_Clamp_V_Nearest nearest", "Thing_Check_Nearest_Mipmaps nearest", "Thing_Check"],
      });
    });
  });

  it("gives an image its Materials read only as data that Usage, whose mipmaps average numbers, and one they show its color's", async () => {
    const names = ["Paint", "Bumps", "Packed", "Glow", "Shared", "Sheen", "Palette", "Unread"];
    const at = (name: string) => ({ index: names.indexOf(name) });
    const results = await importFile({ ...drawn, images: names.map((name) => image(name, PNG, "image/png")), samplers: [{}, { magFilter: 9728 }],
      textures: names.map((name, source) => ({ source, sampler: name === "Palette" ? 1 : 0 })),
      materials: [
        { name: "Wall", pbrMetallicRoughness: { baseColorTexture: at("Paint"), metallicRoughnessTexture: at("Packed") }, normalTexture: at("Bumps"), occlusionTexture: at("Packed"), emissiveTexture: at("Glow"), extensions: { KHR_materials_specular: { specularTexture: at("Sheen") } } },
        // One picture as a color here and as roughness there, and a normal map of hard texels.
        { name: "Floor", pbrMetallicRoughness: { baseColorTexture: at("Shared") }, normalTexture: at("Palette") },
        { name: "Door", pbrMetallicRoughness: { metallicRoughnessTexture: at("Shared") } },
      ] }, [TRIANGLE]);
    expect(Object.fromEntries(results.filter(({ type }) => type === "Texture").map(({ name, payload }) => [name, [payload.usage, payload.compressionState]]))).toEqual({
      Thing_Paint: ["albedo", "pending"], Thing_Bumps: ["normal", "pending"], Thing_Packed: ["orm", "pending"], Thing_Glow: ["albedo", "pending"], Thing_Sheen: ["orm", "pending"],
      Thing_Shared: ["albedo", "pending"], Thing_Palette: ["pixelArt", undefined], Thing_Unread: ["albedo", "pending"],
    });
  });

  it("leaves the green of a glTF's normal map alone whatever its image is called, as the format has green up", async () => {
    const wall = { ...drawn, images: [image("Wall_nor_dx", PNG, "image/png")], textures: [{ source: 0 }], materials: [{ name: "Wall", normalTexture: { index: 0 } }] };
    for (const [asset, turned] of [[{ version: "2.0" }, undefined], [{ version: "2.0", extras: { [CONVERTED_FROM]: "FBX" } }, true]] as const) {
      const results = await importFile({ ...wall, asset }, [TRIANGLE]);
      expect(results.filter(({ type }) => type === "Texture").map(({ payload }) => [payload.usage, payload.flipGreenChannel])).toEqual([["normal", turned]]);
      expect(results.flatMap(({ notices }) => notices ?? [])).toHaveLength(turned ? 1 : 0);
    }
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

  it("imports nothing of the objects the file hides, nor of those under them, unless an animation shows them", async () => {
    const hides = { extensions: { KHR_node_visibility: { visible: false } } };
    const parts = (material: number) => ({ primitives: [{ attributes: { POSITION: 0 }, material }] });
    const file = (animations: unknown[]) => importFile({
      materials: [{ name: "Seen" }, { name: "Hidden" }, { name: "Under" }],
      meshes: [parts(0), parts(1), parts(2)],
      nodes: [{ mesh: 0 }, { mesh: 1, children: [2], ...hides }, { mesh: 2, extensions: { KHR_node_visibility: { visible: true } } }],
      extensionsRequired: ["KHR_node_visibility"], animations,
    }, [TRIANGLE, { values: [0, 1], size: 1 }, { values: Uint8Array.from([0, 1]), size: 1 }]);
    const drawnMaterials = async (animations: unknown[]) => {
      const results = await file(animations);
      const { json } = splitGlbJsonBin(results[0]!.chunks[0]!.data)!;
      return { slots: (results[0]!.payload.materialSlots as { name: string }[]).map(({ name }) => name),
        meshes: (json.nodes as { mesh?: number }[]).filter(({ mesh }) => mesh !== undefined).length, notices: results.flatMap((result) => result.notices ?? []).map(({ message }) => message) };
    };
    expect(await drawnMaterials([])).toEqual({ slots: ["Seen"], meshes: 1, notices: [] });
    const pointer = "/nodes/1/extensions/KHR_node_visibility/visible";
    const blinking = [{ name: "Blink", samplers: [{ input: 1, output: 2, interpolation: "STEP" }], channels: [{ sampler: 0, target: { path: "pointer", extensions: { KHR_animation_pointer: { pointer } } } }] }];
    expect(await drawnMaterials(blinking)).toEqual({ slots: ["Seen", "Hidden", "Under"], meshes: 3,
      notices: [expect.stringContaining("1 object that an animation shows and hides is always drawn"), expect.stringContaining("Blink animates more")] });
  });

  describe("an object the file repeats (EXT_mesh_gpu_instancing)", () => {
    const HALF = Math.SQRT1_2;
    // Three places: moved, turned a quarter around Z, and mirrored in X at twice the size in Y.
    const PLACES: GltfNumbers[] = [
      { values: [10, 0, 0, 0, 10, 0, 0, 0, 10], size: 3 },
      { values: Int16Array.from([0, 0, 0, 32767, 0, 0, 23170, 23170, 0, 0, 0, 32767]), size: 4, normalized: true },
      { values: [1, 1, 1, 1, 1, 1, -1, 2, 1], size: 3 },
    ];
    const attributes = { TRANSLATION: 1, ROTATION: 2, SCALE: 3 };
    const repeated = (node: Record<string, unknown> = {}, json: Record<string, unknown> = {}, places = PLACES) => importFile({
      ...drawn, materials: [{}], extensionsUsed: ["EXT_mesh_gpu_instancing"], extensionsRequired: ["EXT_mesh_gpu_instancing"],
      nodes: [{ name: "Rock", mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes } }, ...node }], ...json,
    }, [TRIANGLE, ...places]);
    const nodesOf = (results: Awaited<ReturnType<typeof repeated>>) => splitGlbJsonBin(results[0]!.chunks[0]!.data)!.json.nodes as Record<string, unknown>[];

    it("is that many objects under it, each at its place, and nothing is left out", async () => {
      const results = await repeated({ translation: [0, 5, 0] });
      const [rock, ...copies] = nodesOf(results);
      expect(rock).toEqual({ name: "Rock", translation: [0, 5, 0], children: [1, 2, 3] });
      expect(copies).toEqual([
        { name: "Rock_1", mesh: 0, translation: [10, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        { name: "Rock_2", mesh: 0, translation: [0, 10, 0], rotation: [0, 0, expect.closeTo(HALF, 6), expect.closeTo(HALF, 6)], scale: [1, 1, 1] },
        { name: "Rock_3", mesh: 0, translation: [0, 0, 10], rotation: [0, 0, 0, 1], scale: [-1, 2, 1] },
      ]);
      expect(results.flatMap((result) => result.notices ?? [])).toEqual([]);
    });

    type Point = { x: number; y: number; z: number };

    it("collides at every place, as the file's own collision does", async () => {
      const extent = (points: Point[]) => (["x", "y", "z"] as const).map((axis) => [Math.min, Math.max].map((pick) => Math.round(pick(...points.map((point) => point[axis])))));
      const colliders = async (node: Record<string, unknown>, json?: Record<string, unknown>) =>
        (await repeated(node, json))[0]!.payload.simpleColliders as Array<{ position: unknown; points: Point[] }>;
      // Generated: one hull around all three, centimetres, X mirrored as the loader does.
      const [hull, ...others] = await colliders({});
      expect(others).toEqual([]);
      expect(extent(hull!.points)).toEqual([[-1100, 100], [0, 1100], [0, 1000]]);
      // A collision mesh the file repeats is one collider a copy.
      const own = await colliders({ name: "UCX_Rock" }, { nodes: [{ mesh: 0 }, { name: "UCX_Rock", mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes } } }] });
      expect(own).toHaveLength(3);
    });

    it("collides as a box of the Model's size, and says so, when a hull around the copies would take too long", async () => {
      const count = 10_000, heavy: GltfNumbers = { values: new Array<number>(303).fill(0).map((_, at) => at % 5), size: 3 };
      const [model] = await importModel(gltfByNumbers({
        nodes: [{ mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 1 } } } }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      }, [heavy, { values: Array.from({ length: count * 3 }, (_, at) => at % 3 === 1 ? Math.floor(at / 3) : 0), size: 3 }]), { fileName: "Thing.glb", existingGuids: new Set() });
      const [box] = model!.payload.simpleColliders as Array<{ kind: string; halfExtents: Point }>;
      expect([box!.kind, box!.halfExtents.y]).toEqual(["box", expect.closeTo((count - 1 + 4) * 50, 0)]);
      expect(model!.notices).toEqual([{ message: expect.stringContaining("Generated Collision is a box") }]);
    });

    it("keeps its own children once, and plays its morph animation on every copy", async () => {
      const results = await repeated({ children: [1], weights: [0.5] }, {
        nodes: [{ name: "Rock", mesh: 0, children: [1], weights: [0.5], extensions: { EXT_mesh_gpu_instancing: { attributes } } }, { name: "Rock_2" }],
        animations: [{ name: "Swell", samplers: [{ input: 4, output: 4 }], channels: [{ sampler: 0, target: { node: 0, path: "weights" } }, { sampler: 0, target: { node: 0, path: "scale" } }] }],
      }, [...PLACES, { values: [0, 1], size: 1 }]);
      const nodes = nodesOf(results);
      expect(nodes[0]).toEqual({ name: "Rock", children: [1, 2, 3, 4] });
      expect(nodes.slice(2).map(({ name, weights }) => [name, weights])).toEqual([["Rock_1", [0.5]], ["Rock_3", [0.5]], ["Rock_4", [0.5]]]);
      const [animation] = splitGlbJsonBin(results[0]!.chunks[0]!.data)!.json.animations as Array<{ channels: Array<{ target: unknown }> }>;
      expect(animation!.channels.map(({ target }) => target)).toEqual([...[2, 3, 4].map((node) => ({ node, path: "weights" })), { node: 0, path: "scale" }]);
    });

    it("is drawn once where the file gives no places", async () => {
      expect(nodesOf(await repeated({ extensions: { EXT_mesh_gpu_instancing: { attributes: {} } } }))).toEqual([{ name: "Rock", mesh: 0 }]);
    });

    it.each([
      ["places that do not agree in number", {}, [PLACES[0]!, { values: [0, 0, 0, 1], size: 4 } as GltfNumbers, PLACES[2]!], "a different number of times in its rotation"],
      ["places that are not there", { extensions: { EXT_mesh_gpu_instancing: { attributes: { SCALE: 9 } } } }, PLACES, "Rock repeats at places that are not there"],
      ["more copies than the limit", {}, [{ values: new Array<number>(30_003).fill(0), size: 3 } as GltfNumbers, ...PLACES.slice(1)], "10,000"],
    ])("does not import with %s", async (_, node, places, message) => {
      await expect(repeated(node, {}, places)).rejects.toThrow(message);
    });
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
