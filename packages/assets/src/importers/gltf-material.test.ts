import { describe, expect, it } from "vitest";
import { lowerMaterialDocument, validateMaterialDocument } from "@haptic/shader-graph";
import { importedGltfMaterial } from "./gltf-material";

describe("imported glTF material graphs", () => {
  it("preserves factors, packed channels, emission, transparency and sidedness", () => {
    const result = importedGltfMaterial("Paint", { name: "Paint", unlit: false, albedoImageIndex: 0, source: {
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
      importedGltfMaterial("Tinted", { name: "Tinted", unlit: false, albedoImageIndex: null, vertexColors, source: { alphaMode, pbrMetallicRoughness: pbr } }, ["albedo"]);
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
    const TEXELS: Record<string, number[]> = { diffuse: [0.5, 0.5, 0.5, 0.8], gloss: [0.01, 0.04, 0.02, 0.75], strength: [1, 1, 1, 0.5], half: [0.5, 0.5, 0.5, 0.5] };
    const imported = (source: Record<string, unknown>) => importedGltfMaterial("Coat", { name: "Coat", unlit: false, albedoImageIndex: null, source }, Object.keys(TEXELS)).document;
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
          case "math.add": return both((a, b) => a + b);
          case "math.subtract": return both((a, b) => a - b);
          case "math.divide": return both((a, b) => a / b);
          case "math.sqrt": return input(node.id, "value").map(Math.sqrt);
          case "math.saturate": return input(node.id, "value").map((value) => Math.min(Math.max(value, 0), 1));
          case "math.step": return input(node.id, "value").map((value) => value < input(node.id, "edge")[0]! ? 0 : 1);
          case "math.mix": return input(node.id, "a").map((from, axis) => from + (input(node.id, "b")[axis]! - from) * input(node.id, "alpha")[0]!);
          case "vector.length": return [Math.hypot(...input(node.id, "value"))];
          case "input.vertexColor": return [1, 0.5, 0.25];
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

    describe("specular-glossiness colors", () => {
      const glossy = (colors: Record<string, unknown>, others: Record<string, unknown> = {}) => imported({ extensions: { KHR_materials_pbrSpecularGlossiness: colors }, ...others });
      const PINS = ["baseColor", "metallic", "roughness", "specular"];
      // The way back is not exact for a color between the two: the notes solve for brightness, not each channel.
      const near = (values: number[]) => values.map((value) => expect.closeTo(value, 2));

      // The diffuse and specular color of each metallic-roughness pair, by the inverse in the extension's notes:
      // specular = mix(0.04, base, metallic), diffuse = base x 0.96 x (1 - metallic) / (1 - its strongest channel).
      it.each([
        ["gold", [0, 0, 0], [1, 0.77, 0.34], [1, 0.77, 0.34], 1],
        ["a dark metal", [0, 0, 0], [0.2, 0.18, 0.15], [0.2, 0.18, 0.15], 1],
        ["red plastic", [0.8, 0.1, 0.05], [0.04, 0.04, 0.04], [0.8, 0.1, 0.05], 0],
        ["what is half a metal", [0.576, 0.36, 0.144], [0.42, 0.27, 0.12], [0.8, 0.5, 0.2], 0.5],
        ["black that reflects less than any metal", [0, 0, 0], [0.02, 0.02, 0.02], [0, 0, 0], 0],
      ])("are those of %s, worked out once or for each pixel", (_, diffuse, specular, baseColor, metallic) => {
        // Half a metal's diffuse is scaled by what its specular color leaves: 0.8 x 0.96 x 0.5 / 0.58, and so on.
        const kept = diffuse.map((value) => metallic === 0.5 ? value * (2 / 3) / 0.58 : value);
        const once = glossy({ diffuseFactor: [...kept, 1], specularFactor: specular, glossinessFactor: 0.25 });
        expect(PINS.map((pin) => valueOf(once, pin))).toEqual([near(baseColor), near([metallic]), [0.75], null]);
        // Three constants, and the black emission every imported Material has.
        expect(once.nodes.map(({ type }) => type).sort()).toEqual(["const.float", "const.float", "const.vec3", "const.vec3", "output.surface"]);
        // The same colors out of textures: each texel is a half, and the factor makes up for it.
        const pixels = glossy({ diffuseTexture: { index: 3 }, diffuseFactor: [...kept.map((value) => value * 2), 1], specularGlossinessTexture: { index: 3 }, specularFactor: specular.map((value) => value * 2), glossinessFactor: 0.5 });
        expect(PINS.map((pin) => valueOf(pixels, pin))).toEqual([near(baseColor), near([metallic]), [0.75], null]);
        for (const doc of [once, pixels]) expect(lowerMaterialDocument(doc).ok).toBe(true);
      });

      it("take the opacity of the diffuse color, and its vertex colors, which a metal's reflection does not", () => {
        const doc = glossy({ diffuseFactor: [0.2, 0.4, 0.6, 0.5], diffuseTexture: { index: 0 }, specularFactor: [0.04, 0.04, 0.04] }, { alphaMode: "BLEND" });
        expect([valueOf(doc, "baseColor"), valueOf(doc, "opacity")]).toEqual([near([0.1, 0.2, 0.3]), [0.4]]);
        const painted = (diffuse: number[], specular: number[]) => importedGltfMaterial("Coat", { name: "Coat", unlit: false, albedoImageIndex: null, vertexColors: "rgb",
          source: { extensions: { KHR_materials_pbrSpecularGlossiness: { diffuseFactor: [...diffuse, 1], specularFactor: specular } } } }, []).document;
        expect(valueOf(painted([0.8, 0.8, 0.8], [0.04, 0.04, 0.04]), "baseColor")).toEqual(near([0.8, 0.4, 0.2]));
        expect(valueOf(painted([0, 0, 0], [1, 0.77, 0.34]), "baseColor")).toEqual(near([1, 0.77, 0.34]));
      });
    });

    it("keeps the metallic-roughness colors of a file that has both", () => {
      const doc = imported({ pbrMetallicRoughness: { baseColorFactor: [0.3, 0.3, 0.3, 1], metallicFactor: 1 }, extensions: { KHR_materials_pbrSpecularGlossiness: { diffuseFactor: [1, 0, 0, 1] } } });
      expect([valueOf(doc, "baseColor"), valueOf(doc, "metallic"), valueOf(doc, "specular")]).toEqual([[0.3, 0.3, 0.3], [1], null]);
    });
  });

  it("darkens only indirect light by the occlusion texture, at its strength", () => {
    const result = importedGltfMaterial("Stone", { name: "Stone", unlit: false, albedoImageIndex: null, source: {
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
    const imported = (albedo: Record<string, unknown>, emission: Record<string, unknown> = {}) => importedGltfMaterial("Paint", { name: "Paint", unlit: false, albedoImageIndex: 0, source: {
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
    const opaque = importedGltfMaterial("Crate", { name: "Crate", unlit: false, albedoImageIndex: 0, source: {
      pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 0.5], baseColorTexture: { index: 0 } },
    } }, ["albedo"]);
    expect(into(opaque.document)).toEqual(["baseColor", "emissive", "metallic", "roughness"]);
    expect(validateMaterialDocument(opaque.document, { textureExists: () => true })).toEqual([]);
    // KHR_materials_unlit draws the base colour alone: no metallic, roughness or occlusion texture is sampled.
    const unlit = importedGltfMaterial("Sign", { name: "Sign", unlit: true, albedoImageIndex: 0, source: {
      pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 1 } },
      occlusionTexture: { index: 2 }, alphaMode: "BLEND",
    } }, ["albedo", "packed", "orm"]);
    expect(into(unlit.document)).toEqual(["baseColor", "emissive", "opacity"]);
    expect(unlit.dependencies).toEqual(["albedo"]);
    expect(validateMaterialDocument(unlit.document, { textureExists: () => true })).toEqual([]);
  });

  it("gives Normal Map the UV its texture lies in where that turns its directions, and leaves tiling and offset to the mesh's UV", () => {
    const bumps = (reference: Record<string, unknown>) => {
      const { document } = importedGltfMaterial("Wall", { name: "Wall", unlit: false, albedoImageIndex: null, source: { normalTexture: { index: 0, ...reference } } }, ["bumps"]);
      const source = (target: string, pin: string) => document.edges.find((edge) => edge.targetNodeId === target && edge.targetPinId === pin)?.sourceNodeId;
      return { sampled: source("normal", "uv"), bent: source("normal-map", "uv") };
    };
    const transform = (value: Record<string, unknown>) => ({ extensions: { KHR_texture_transform: value } });
    expect(bumps({})).toEqual({ sampled: undefined, bent: undefined });
    expect(bumps({ texCoord: 1 })).toEqual({ sampled: "uv-0", bent: "uv-0" });
    expect(bumps(transform({ rotation: 0.5 }))).toEqual({ sampled: "uv-0-transform", bent: "uv-0-transform" });
    expect(bumps(transform({ scale: [-1, 1] }))).toEqual({ sampled: "uv-0-transform", bent: "uv-0-transform" });
    expect(bumps(transform({ scale: [4, 4], offset: [0.5, 0] }))).toEqual({ sampled: "uv-0-transform", bent: undefined });
  });

  it("places its nodes to be read from left to right, clear of one another", () => {
    const transform = { extensions: { KHR_texture_transform: { offset: [0.5, 0] } } };
    const { document } = importedGltfMaterial("Wall", { name: "Wall", unlit: false, albedoImageIndex: 0, source: {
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
    const result = importedGltfMaterial("Palette", { name: "Palette", unlit: false, albedoImageIndex: 0, nearestTextures: [true, false], source: {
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
