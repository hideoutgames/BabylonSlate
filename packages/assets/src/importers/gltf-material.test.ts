import { describe, expect, it } from "vitest";
import { lowerMaterialDocument, validateMaterialDocument } from "@haptic/shader-graph";
import { importedGltfMaterial } from "./gltf-material";
import type { GltfWrap } from "./glb-parse";

describe("imported glTF material graphs", () => {
  it("preserves factors, packed channels, emission, transparency and sidedness", () => {
    const result = importedGltfMaterial("Paint", { name: "Paint", unlit: false, albedoImageIndex: 0, textureImages: [0, 1], source: {
      pbrMetallicRoughness: { baseColorFactor: [0.2, 0.4, 0.6, 0.7], baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 1 }, metallicFactor: 0.3, roughnessFactor: 0.8 },
      emissiveFactor: [0.5, 0, 0], alphaMode: "MASK", alphaCutoff: 0.4, doubleSided: true,
    } }, ["albedo", "packed"]);
    expect(result.leaveSlotEmpty).toBe(false);
    expect(result.document).toMatchObject({ blendMode: "masked", alphaCutoff: 0.4, twoSided: true });
    expect(result.dependencies).toEqual(expect.arrayContaining(["albedo", "packed"]));
    const lowered = lowerMaterialDocument(result.document);
    expect(lowered.ok).toBe(true);
    expect(result.document.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceNodeId: "metallic-roughness", sourcePinId: "b", targetNodeId: "metallic-multiply" }),
      expect.objectContaining({ sourceNodeId: "metallic-roughness", sourcePinId: "g", targetNodeId: "roughness-multiply" }),
    ]));
  });

  it("does not borrow unrelated images, and drops the extensions the glTF loader does not read either", () => {
    const bare = importedGltfMaterial("Plain", { name: "Plain", unlit: false, albedoImageIndex: null, source: {} }, ["unrelated"]);
    expect(bare.dependencies).toEqual([]);
    const extended = importedGltfMaterial("Coated", { name: "Coated", unlit: false, albedoImageIndex: null, source: { extensions: { KHR_materials_clearcoat: { clearcoatFactor: 1 } } } }, []);
    expect(extended.leaveSlotEmpty).toBe(false);
    expect(lowerMaterialDocument(extended.document).ok).toBe(true);
  });

  it("multiplies vertex colors into the base color, and their alpha into the opacity of what blends", () => {
    const factors = { baseColorFactor: [0.5, 0.5, 0.5, 0.5] };
    const imported = (vertexColors: "rgb" | "rgba", pbr: Record<string, unknown>, alphaMode = "OPAQUE") =>
      importedGltfMaterial("Tinted", { name: "Tinted", unlit: false, albedoImageIndex: null, textureImages: [0], vertexColors, source: { alphaMode, pbrMetallicRoughness: pbr } }, ["albedo"]);
    /** What a pin of the Material Output is the product of. */
    const product = ({ document }: ReturnType<typeof imported>, nodeId: string, pin: string): string[] => {
      const edge = document.edges.find((entry) => entry.targetNodeId === nodeId && entry.targetPinId === pin);
      if (!edge) return [];
      const source = document.nodes.find((node) => node.id === edge.sourceNodeId)!;
      return source.type === "math.multiply" ? [...product({ document } as never, source.id, "a"), ...product({ document } as never, source.id, "b")] : [`${source.type} ${edge.sourcePinId}`];
    };
    const textured = imported("rgba", { ...factors, baseColorTexture: { index: 0 } }, "BLEND");
    expect(product(textured, "output", "baseColor")).toEqual(["const.vec3 out", "texture.sample rgb", "input.vertexColor rgb"]);
    expect(product(textured, "output", "opacity")).toEqual(["const.float out", "texture.sample a", "input.vertexColor a"]);
    expect(lowerMaterialDocument(textured.document).ok).toBe(true);
    // Colors without an alpha, or a Material that ignores it, leave the opacity alone.
    expect(product(imported("rgb", factors, "BLEND"), "output", "opacity")).toEqual(["const.float out"]);
    const opaque = imported("rgba", factors);
    expect([product(opaque, "output", "baseColor"), product(opaque, "output", "opacity")]).toEqual([["const.vec3 out", "input.vertexColor rgb"], []]);
  });

  describe("reflection", () => {
    const TEXELS: Record<string, number[]> = { diffuse: [0.5, 0.5, 0.5, 0.8], gloss: [0.01, 0.04, 0.02, 0.75], strength: [1, 1, 1, 0.5] };
    const imported = (source: Record<string, unknown>) => importedGltfMaterial("Coat", { name: "Coat", unlit: false, albedoImageIndex: null, textureImages: [0, 1, 2], source }, Object.keys(TEXELS)).document;
    /** What an input of the Material Output comes to with the texels above, by each node's own arithmetic; null where nothing is wired. */
    const valueOf = (doc: ReturnType<typeof imported>, pin: string) => {
      const input = (nodeId: string, pinId: string): number[] => {
        const edge = doc.edges.find((entry) => entry.targetNodeId === nodeId && entry.targetPinId === pinId);
        const own = doc.nodes.find((entry) => entry.id === nodeId)!;
        if (!edge) return (own.properties[`default:${pinId}`] as number[] | undefined) ?? [1];
        const node = doc.nodes.find((entry) => entry.id === edge.sourceNodeId)!;
        const both = (run: (a: number, b: number) => number) => {
          const [a, b] = [input(node.id, "a"), input(node.id, "b")];
          return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => run(a[i] ?? a[0]!, b[i] ?? b[0]!));
        };
        switch (node.type) {
          case "const.float": case "const.vec3": return node.properties.value as number[];
          case "texture.sample": { const texel = TEXELS[node.properties.textureGuid as string]!; return edge.sourcePinId === "rgb" ? texel.slice(0, 3) : [texel["rgba".indexOf(edge.sourcePinId)]!]; }
          case "math.multiply": return both((a, b) => a * b);
          case "math.max": return both(Math.max);
          case "math.oneMinus": return input(node.id, "value").map((value) => 1 - value);
          case "vector.split": return [input(node.id, "value")["xyzw".indexOf(edge.sourcePinId)]!];
          default: throw new Error(node.type);
        }
      };
      return doc.edges.some((edge) => edge.targetNodeId === "output" && edge.targetPinId === pin) ? input("output", pin).map((value) => Math.round(value * 1e4) / 1e4) : null;
    };
    const specular = (extensions: Record<string, unknown>) => valueOf(imported({ pbrMetallicRoughness: { metallicFactor: 0 }, extensions }), "specular");

    it("gives Specular what the file says a non-metal reflects, as 0.08 times it", () => {
      // An index of refraction of 1.5 reflects 4%, Haptic's own 0.5: nothing to set. Water, 1.333, reflects 2.04%.
      expect(specular({})).toBeNull();
      expect(specular({ KHR_materials_ior: { ior: 1.333 } })).toEqual([0.2547]);
      expect(specular({ KHR_materials_specular: { specularFactor: 0.5 } })).toEqual([0.25]);
      expect(specular({ KHR_materials_specular: { specularFactor: 0 } })).toEqual([0]);
      expect(specular({ KHR_materials_specular: { specularColorFactor: [1.5, 1.5, 1.5] }, KHR_materials_ior: { ior: 1.5 } })).toEqual([0.75]);
      expect(specular({ KHR_materials_specular: { specularTexture: { index: 2 } } })).toEqual([0.25]);
      // More than the input gives stops at its end; a tint, which it cannot show, is left out.
      expect(specular({ KHR_materials_ior: { ior: 3 } })).toEqual([1]);
      expect(specular({ KHR_materials_specular: { specularColorFactor: [1, 0, 0] } })).toBeNull();
    });

    it("reads specular-glossiness colors as those of a non-metal", () => {
      const doc = imported({ alphaMode: "BLEND", extensions: { KHR_materials_pbrSpecularGlossiness: {
        diffuseFactor: [0.2, 0.4, 0.6, 0.5], diffuseTexture: { index: 0 }, specularFactor: [1, 1, 1], glossinessFactor: 0.8, specularGlossinessTexture: { index: 1 },
      } } });
      expect(["baseColor", "opacity", "metallic", "roughness", "specular"].map((pin) => valueOf(doc, pin)))
        // Roughness is 1 - 0.8 x 0.75, and Specular the strongest channel, 0.04, of 0.08.
        .toEqual([[0.1, 0.2, 0.3], [0.4], [0], [0.4], [0.5]]);
      expect(lowerMaterialDocument(doc).ok).toBe(true);
      const plain = imported({ extensions: { KHR_materials_pbrSpecularGlossiness: { specularFactor: [0.02, 0.02, 0.02], glossinessFactor: 0.25 } } });
      expect(["baseColor", "metallic", "roughness", "specular"].map((pin) => valueOf(plain, pin))).toEqual([[1, 1, 1], [0], [0.75], [0.25]]);
      expect(lowerMaterialDocument(plain).ok).toBe(true);
    });

    it("keeps the metallic-roughness colors of a file that has both", () => {
      const doc = imported({ pbrMetallicRoughness: { baseColorFactor: [0.3, 0.3, 0.3, 1], metallicFactor: 1 }, extensions: { KHR_materials_pbrSpecularGlossiness: { diffuseFactor: [1, 0, 0, 1] } } });
      expect([valueOf(doc, "baseColor"), valueOf(doc, "metallic"), valueOf(doc, "specular")]).toEqual([[0.3, 0.3, 0.3], [1], null]);
    });
  });

  describe("sampler wrap", () => {
    type Result = ReturnType<typeof importedGltfMaterial>;
    const imported = (wraps: readonly [GltfWrap, GltfWrap], reference: Record<string, unknown> = {}, within: number[] = []) =>
      importedGltfMaterial("Decal", { name: "Decal", unlit: false, albedoImageIndex: 0, textureImages: [0], textureWraps: [wraps], unwrappedUvSets: new Set(within), source: {
        pbrMetallicRoughness: { baseColorTexture: { index: 0, ...reference } },
      } }, ["albedo"], undefined, [{ width: 10, height: 20 }]);
    /** Where the albedo's Texture Sample reads for the mesh's `uv`: its UV wires followed back, with each node's arithmetic. */
    const readsAt = ({ document }: Result, uv: [number, number]): number[] => {
      const input = (nodeId: string, pin: string): number[] => {
        const edge = document.edges.find((entry) => entry.targetNodeId === nodeId && entry.targetPinId === pin);
        const node = document.nodes.find((entry) => entry.id === (edge?.sourceNodeId ?? nodeId))!;
        if (!edge) return node.type === "texture.sample" ? uv : node.properties[`default:${pin}`] as number[];
        const each = (pins: string[], run: (...values: number[]) => number) => {
          const values = pins.map((entry) => input(node.id, entry));
          return values[0]!.map((_, axis) => run(...values.map((value) => value[axis]!)));
        };
        switch (node.type) {
          case "input.uv": return uv;
          case "math.mod": return each(["a", "b"], (a, b) => a % b);
          case "math.subtract": return each(["a", "b"], (a, b) => a - b);
          case "math.abs": return each(["value"], Math.abs);
          case "math.oneMinus": return each(["value"], (value) => 1 - value);
          case "math.clamp": return each(["value", "min", "max"], (value, min, max) => Math.min(Math.max(value, min), max));
          case "vector.split": return [input(node.id, "value")["xyzw".indexOf(edge.sourcePinId)]!];
          case "vector.combine": return [input(node.id, "x")[0]!, input(node.id, "y")[0]!];
          default: throw new Error(node.type);
        }
      };
      return input("albedo", "uv").map((value) => Math.round(value * 1e4) / 1e4);
    };

    it.each([
      // Half a texel of the 10 by 20 image is 0.05 across and 0.025 down.
      ["clamps", ["clamp", "clamp"], [[0.5, 0.25], [1.7, -3]], [[0.5, 0.25], [0.95, 0.025]]],
      ["mirrors", ["mirror", "mirror"], [[0.3, 0.6], [1.25, -0.25], [2.4, 1]], [[0.3, 0.6], [0.75, 0.25], [0.4, 0.975]]],
      ["clamps U and repeats V", ["clamp", "repeat"], [[0.4, 0.5], [1.5, 1.5]], [[0.4, 0.5], [0.95, 1.5]]],
      ["repeats U and mirrors V", ["repeat", "mirror"], [[1.5, 1.25]], [[1.5, 0.75]]],
      ["repeats", ["repeat", "repeat"], [[1.5, -1.5]], [[1.5, -1.5]]],
    ] as const)("%s", (_, wraps, given, expected) => {
      const result = imported(wraps);
      expect(given.map((uv) => readsAt(result, [...uv]))).toEqual(expected);
      expect(lowerMaterialDocument(result.document).ok).toBe(true);
    });

    it("adds nothing where the coordinates stay inside the image, unless a transform moves them", () => {
      const types = (result: Result) => result.document.nodes.map((node) => node.type);
      expect(types(imported(["clamp", "mirror"], {}, [0]))).toEqual(types(imported(["repeat", "repeat"])));
      expect(types(imported(["clamp", "clamp"], { extensions: { KHR_texture_transform: { scale: [2, 2] } } }, [0]))).toContain("math.clamp");
      expect(types(imported(["clamp", "clamp"], { texCoord: 1 }, [0]))).toContain("math.clamp");
    });
  });

  it("darkens only indirect light by the occlusion texture, at its strength", () => {
    const result = importedGltfMaterial("Stone", { name: "Stone", unlit: false, albedoImageIndex: null, textureImages: [0], source: {
      occlusionTexture: { index: 0, strength: 0.6 },
    } }, ["orm"]);
    expect(result.leaveSlotEmpty).toBe(false);
    expect(lowerMaterialDocument(result.document).ok).toBe(true);
    expect(result.document.nodes.find((node) => node.id === "occlusion-strength")?.properties).toMatchObject({ "default:a": [1], "default:alpha": [0.6] });
    expect(result.document.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceNodeId: "occlusion", sourcePinId: "r", targetNodeId: "occlusion-strength", targetPinId: "b" }),
      expect.objectContaining({ sourceNodeId: "occlusion-strength", targetNodeId: "output", targetPinId: "environmentInfluence" }),
    ]));
  });

  it("samples UV set 1 and texture transforms through UV and Transform UV nodes, shared by textures that agree", () => {
    const imported = (albedo: Record<string, unknown>, emission: Record<string, unknown> = {}) => importedGltfMaterial("Paint", { name: "Paint", unlit: false, albedoImageIndex: 0, textureImages: [0, 1], source: {
      pbrMetallicRoughness: { baseColorTexture: { index: 0, ...albedo } },
      emissiveTexture: { index: 1, ...emission },
    } }, ["albedo", "glow"]);
    const uvOf = (result: ReturnType<typeof imported>, sample: string) => result.document.edges.find((edge) => edge.targetNodeId === sample && edge.targetPinId === "uv");
    const node = (result: ReturnType<typeof imported>, id: string | undefined) => result.document.nodes.find((entry) => entry.id === id);

    // UV set 0 without a transform, an identity transform included, samples the mesh UV.
    for (const reference of [{}, { extensions: { KHR_texture_transform: { texCoord: 0, offset: [0, 0], scale: [1, 1], rotation: 0 } } }]) {
      const result = imported(reference);
      expect([uvOf(result, "albedo"), result.document.nodes.some((entry) => entry.type === "input.uv")]).toEqual([undefined, false]);
    }
    // The transform's texCoord overrides the reference's.
    for (const reference of [{ texCoord: 1 }, { texCoord: 0, extensions: { KHR_texture_transform: { texCoord: 1 } } }]) {
      const result = imported(reference);
      expect(node(result, uvOf(result, "albedo")?.sourceNodeId)).toMatchObject({ type: "input.uv", properties: { channel: 1 } });
    }
    // glTF rotates in radians; Transform UV's Rotation is degrees, turning UV the other way: π/2 is -90.
    const transform = { extensions: { KHR_texture_transform: { offset: [0.5, 0.25], rotation: Math.PI / 2, scale: [2, 3] } } };
    const transformed = imported(transform, transform);
    const xform = node(transformed, uvOf(transformed, "albedo")?.sourceNodeId);
    expect(xform).toMatchObject({ type: "texture.transformUv", properties: { "default:tiling": [2, 3], "default:rotation": [-90], "default:offset": [0.5, 0.25] } });
    expect(node(transformed, transformed.document.edges.find((edge) => edge.targetNodeId === xform?.id)?.sourceNodeId)).toMatchObject({ type: "input.uv", properties: {} });
    expect(uvOf(transformed, "emission")?.sourceNodeId).toBe(xform?.id);
    expect([transformed.leaveSlotEmpty, lowerMaterialDocument(transformed.document).ok]).toEqual([false, true]);
    // A different transform gets its own source.
    const separate = imported(transform, { texCoord: 1 });
    expect(uvOf(separate, "emission")?.sourceNodeId).not.toBe(uvOf(separate, "albedo")?.sourceNodeId);
    // The UV node reads sets 0 and 1 only.
    expect(imported({ texCoord: 2 }).leaveSlotEmpty).toBe(true);
  });

  it("wires only the inputs its Blend Mode and Shading Model use, so it imports with no warnings", () => {
    const into = (document: ReturnType<typeof importedGltfMaterial>["document"]) =>
      document.edges.filter((edge) => edge.targetNodeId === "output").map((edge) => edge.targetPinId).sort();
    // glTF OPAQUE ignores the base colour's alpha.
    const opaque = importedGltfMaterial("Crate", { name: "Crate", unlit: false, albedoImageIndex: 0, textureImages: [0], source: {
      pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 0.5], baseColorTexture: { index: 0 } },
    } }, ["albedo"]);
    expect(into(opaque.document)).toEqual(["baseColor", "emissive", "metallic", "roughness"]);
    expect(validateMaterialDocument(opaque.document, { textureExists: () => true })).toEqual([]);
    // KHR_materials_unlit draws the base colour alone: no metallic, roughness or occlusion texture is sampled.
    const unlit = importedGltfMaterial("Sign", { name: "Sign", unlit: true, albedoImageIndex: 0, textureImages: [0, 1, 2], source: {
      pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 1 } },
      occlusionTexture: { index: 2 }, alphaMode: "BLEND",
    } }, ["albedo", "packed", "orm"]);
    expect(into(unlit.document)).toEqual(["baseColor", "emissive", "opacity"]);
    expect(unlit.dependencies).toEqual(["albedo"]);
    expect(validateMaterialDocument(unlit.document, { textureExists: () => true })).toEqual([]);
  });

  it("places its nodes to be read from left to right, clear of one another", () => {
    const transform = { extensions: { KHR_texture_transform: { offset: [0.5, 0] } } };
    const { document } = importedGltfMaterial("Wall", { name: "Wall", unlit: false, albedoImageIndex: 0, textureImages: [0, 1, 2, 3], source: {
      pbrMetallicRoughness: { baseColorTexture: { index: 0, ...transform }, metallicRoughnessTexture: { index: 1 } },
      emissiveTexture: { index: 2, ...transform }, occlusionTexture: { index: 1 }, normalTexture: { index: 3 }, alphaMode: "MASK",
    } }, ["albedo", "packed", "glow", "bumps"]);
    const at = new Map(document.nodes.map(({ id, position }) => [id, position]));
    for (const { sourceNodeId, targetNodeId } of document.edges) expect(at.get(targetNodeId)!.x - at.get(sourceNodeId)!.x).toBeGreaterThan(400);
    // A Texture Sample is the tallest, with its title and seven outputs of 44 px.
    const samples = document.nodes.filter(({ type }) => type === "texture.sample");
    expect(samples).toHaveLength(5);
    for (const sample of samples) {
      const below = document.nodes.filter(({ position }) => position.x === sample.position.x && position.y > sample.position.y);
      for (const { position } of below) expect(position.y - sample.position.y).toBeGreaterThan(400);
    }
    expect(new Set(document.nodes.map(({ position }) => `${position.x} ${position.y}`)).size).toBe(document.nodes.length);
  });

  it("filters a texture whose sampler magnifies NEAREST as nearest, and draws a texture with no image by its factor", () => {
    const result = importedGltfMaterial("Palette", { name: "Palette", unlit: false, albedoImageIndex: 0, textureImages: [0, null], nearestTextures: [true, false], source: {
      pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 1 }, metallicFactor: 0.25 },
    } }, ["palette"]);
    expect(result.leaveSlotEmpty).toBe(false);
    expect(result.document.nodes.find((node) => node.id === "albedo")?.properties).toMatchObject({ filter: "nearest" });
    expect(result.document.nodes.some((node) => node.id === "metallic-roughness")).toBe(false);
    expect(result.document.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceNodeId: "metallic-factor", targetNodeId: "output", targetPinId: "metallic" }),
    ]));
  });
});
