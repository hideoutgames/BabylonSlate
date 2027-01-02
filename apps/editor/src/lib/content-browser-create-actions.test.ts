import { describe, expect, it } from "vitest";
import { PARTICLE_SYSTEM_MAX_EMITTERS, ensureTilesetTiles, normalizeTilesetPayload } from "@haptic/assets";
import { estimateGraphNodeSize } from "@haptic/graph-ui";
import { materialNodeDefinition, validateMaterialDocument, type MaterialDocument } from "@haptic/shader-graph";
import {
  buildModelPrefabAssetResult,
  buildParticleSystemAssetResult,
  buildRenderTargetTextureAssetResult,
  buildSpriteAssetResult,
  buildTextureMaterialAssetResult,
  buildTilemapAssetResult,
  componentsForAssets,
  dataDefinitionFromStructure,
  materialTextureGroups,
  type MaterialTextureGroup,
  textureMaterialDocument,
} from "./content-browser-create-actions";

function tileset(textureGuid: string, size: number, tile: number) {
  return ensureTilesetTiles(normalizeTilesetPayload({ textureGuid, atlasWidth: size, atlasHeight: size, tileWidth: tile, tileHeight: tile }));
}

/** The output pin each wired input reaches, as `pin ← source node type`. */
function outputWiring(document: MaterialDocument): string[] {
  const output = document.nodes.find((node) => node.type === "output.surface")!;
  return document.edges
    .filter((edge) => edge.targetNodeId === output.id)
    .map((edge) => `${edge.targetPinId} ← ${document.nodes.find((node) => node.id === edge.sourceNodeId)?.type}`)
    .sort();
}

describe("Content Browser Create actions", () => {
  it("builds a Sprite of the whole Texture that depends on it", () => {
    expect(buildSpriteAssetResult("hero-tex", "hero", "Hero")).toMatchObject({
      type: "Sprite",
      name: "Hero",
      dependencies: ["hero-tex"],
      payload: { textureGuid: "hero-tex", pixelsPerUnit: 1, pivot: { x: 0.5, y: 0.5 }, atlasTextures: ["hero-tex"] },
    });
  });

  it("builds a Tilemap with every Tileset in order, at the first Tileset's tile size", () => {
    const result = buildTilemapAssetResult(
      [{ guid: "ground", payload: tileset("a", 64, 32) }, { guid: "decor", payload: tileset("b", 64, 16) }],
      "map",
      "Ground",
    );
    expect(result.payload).toMatchObject({
      tileWidth: 32,
      tileHeight: 32,
      // 4 tiles of 32 px, then 16 of 16 px.
      tilesets: [{ guid: "ground", firstGid: 1, tileCount: 4 }, { guid: "decor", firstGid: 5, tileCount: 16 }],
    });
    expect(result.dependencies).toEqual(["ground", "decor"]);
  });

  it("groups Textures into Materials by the name before their map suffix, the first of a map winning", () => {
    const groups = materialTextureGroups([
      { guid: "g", name: "Grass" },
      { guid: "ra", name: "Rock_albedo" },
      { guid: "rc", name: "Rock_color" },
      { guid: "rn", name: "Rock_Normal" },
      { guid: "rr", name: "rock-rough" },
      { guid: "rao", name: "Rock_AO" },
      { guid: "rm", name: "Rock_metallic" },
      { guid: "dn", name: "Door_nrm" },
    ]);
    expect(groups).toEqual([
      { name: "Grass", maps: { baseColor: "g" }, firstGuid: "g" },
      { name: "Rock", maps: { baseColor: "ra", normal: "rn", roughness: "rr", ao: "rao", metallic: "rm" }, firstGuid: "ra" },
      { name: "Door", maps: { normal: "dn" }, firstGuid: "dn" },
    ]);
  });

  it("reads a capitalized last word as a map too, and a name that only mentions one as a picture", () => {
    expect(materialTextureGroups([
      { guid: "c", name: "DoorBaseColor" }, { guid: "n", name: "DoorNormal" }, { guid: "r", name: "DoorRough" }, { guid: "m", name: "metal_plate" }, { guid: "only", name: "roughness" },
      { guid: "w1", name: "Wall_01" }, { guid: "wn1", name: "Wall_Normal_01" }, { guid: "wn2", name: "Floor_normalmap" },
    ])).toEqual([
      { name: "Door", maps: { baseColor: "c", normal: "n", roughness: "r" }, firstGuid: "c" },
      { name: "metal_plate", maps: { baseColor: "m" }, firstGuid: "m" },
      { name: "roughness", maps: { roughness: "only" }, firstGuid: "only" },
      { name: "Wall_01", maps: { baseColor: "w1", normal: "wn1" }, firstGuid: "w1" },
      { name: "Floor", maps: { normal: "wn2" }, firstGuid: "wn2" },
    ]);
  });

  it("reads the names of downloaded surfaces: a number or a size after the map, and both kinds of normal map", () => {
    const textures = (...names: string[]) => names.map((name) => ({ guid: name, name }));
    expect(materialTextureGroups(textures("brick_diff_2k", "brick_nor_dx_2k", "brick_nor_gl_2k", "brick_rough_2k"))).toEqual([
      // Haptic reads green as up, as gl maps have it: that one is taken, whichever comes first.
      { name: "brick_2k", maps: { baseColor: "brick_diff_2k", normal: "brick_nor_gl_2k", roughness: "brick_rough_2k" }, firstGuid: "brick_diff_2k" },
    ]);
    expect(materialTextureGroups(textures("Bricks001_2K_Color", "Bricks001_2K_NormalGL", "Bricks001_2K_NormalDX", "Bricks001_2K_Roughness"))).toEqual([
      { name: "Bricks001_2K", maps: { baseColor: "Bricks001_2K_Color", normal: "Bricks001_2K_NormalGL", roughness: "Bricks001_2K_Roughness" }, firstGuid: "Bricks001_2K_Color" },
    ]);
    expect(materialTextureGroups(textures("Rock_albedo_01", "Rock_Normal_01", "Rock_rough_01", "Rock_rough_02", "slate_nor_dx_1k"))).toEqual([
      { name: "Rock_01", maps: { baseColor: "Rock_albedo_01", normal: "Rock_Normal_01", roughness: "Rock_rough_01" }, firstGuid: "Rock_albedo_01" },
      { name: "Rock_02", maps: { roughness: "Rock_rough_02" }, firstGuid: "Rock_rough_02" },
      // The only normal map of its surface is the one whose green points down: the Material is marked.
      { name: "slate_1k", maps: { normal: "slate_nor_dx_1k" }, firstGuid: "slate_nor_dx_1k", greenDown: true },
    ]);
    // With Flip Green Channel on, as Import leaves it, that map reads right, and the first of two is taken.
    expect(materialTextureGroups(textures("slate_nor_dx_1k", "slate_nor_gl_1k").map((texture) => ({ ...texture, flipGreenChannel: true })))).toEqual([
      { name: "slate_1k", maps: { normal: "slate_nor_dx_1k" }, firstGuid: "slate_nor_dx_1k" },
    ]);
    // Occlusion, roughness and metalness in one image join their surface, and are no picture of it.
    expect(materialTextureGroups(textures("brick_diff_2k", "brick_arm_2k", "slate_orm", "T_Tile_BaseColor", "T_Tile_OcclusionRoughnessMetallic", "Lamp_metallicRoughness"))).toEqual([
      { name: "brick_2k", maps: { baseColor: "brick_diff_2k", orm: "brick_arm_2k" }, firstGuid: "brick_diff_2k" },
      { name: "slate", maps: { orm: "slate_orm" }, firstGuid: "slate_orm" },
      { name: "T_Tile", maps: { baseColor: "T_Tile_BaseColor", orm: "T_Tile_OcclusionRoughnessMetallic" }, firstGuid: "T_Tile_BaseColor" },
      { name: "Lamp", maps: { rm: "Lamp_metallicRoughness" }, firstGuid: "Lamp_metallicRoughness" },
    ]);
    // A name that is only a map's word and a number keeps the word: the number alone would name nothing.
    expect(materialTextureGroups(textures("Color_2", "Normal_2"))).toEqual([{ name: "Color_2", maps: { baseColor: "Color_2", normal: "Normal_2" }, firstGuid: "Color_2" }]);
  });

  it("wires each map into a valid Material, and keeps the default Base Color without a color map", () => {
    const rock = textureMaterialDocument({
      name: "Rock",
      maps: { baseColor: "ra", normal: "rn", roughness: "rr", metallic: "rm", emissive: "re", ao: "rao" },
      firstGuid: "ra",
    });
    expect(validateMaterialDocument(rock).filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(outputWiring(rock)).toEqual([
      "ambientOcclusion ← texture.sample",
      "baseColor ← texture.sample",
      "emissive ← texture.sample",
      "metallic ← texture.sample",
      "normal ← shading.normalMap",
      "roughness ← texture.sample",
    ]);
    // Directions and amounts are read as they are stored; only colors convert from sRGB.
    expect(Object.fromEntries(rock.nodes.filter((node) => node.type === "texture.sample").map((node) => [node.id, node.properties.colorSpace ?? "color"]))).toEqual({
      "baseColor-sample": "color", "normal-sample": "data", "roughness-sample": "data", "metallic-sample": "data", "ao-sample": "data", "emissive-sample": "color",
    });
    expect(rock.nodes.filter((node) => node.type === "param.texture").map((node) => node.properties.textureGuid).sort())
      .toEqual(["ra", "rao", "re", "rm", "rn", "rr"]);

    const door = textureMaterialDocument({ name: "Door", maps: { normal: "dn" }, firstGuid: "dn" });
    expect(validateMaterialDocument(door).filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(outputWiring(door)).toEqual(["baseColor ← const.color", "normal ← shading.normalMap"]);

    expect(buildTextureMaterialAssetResult({ name: "Rock", maps: { baseColor: "ra", normal: "rn" }, firstGuid: "ra" }, "mat", "Rock"))
      .toMatchObject({ type: "Material", name: "Rock", dependencies: expect.arrayContaining(["ra", "rn"]), payload: { name: "Rock" } });
  });

  it("wires the red, green and blue of occlusion, roughness and metalness in one image, where the surface has no map of its own for them", () => {
    /** Each input of Material Output that a Texture's sample reaches, as `pin ← Texture.output`, and how the samples read. */
    const wired = (maps: MaterialTextureGroup["maps"]) => {
      const document = textureMaterialDocument({ name: "Rock", maps, firstGuid: "c" });
      expect(validateMaterialDocument(document).filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
      const output = document.nodes.find((node) => node.type === "output.surface")!;
      const textureOf = (sampleId: string) => {
        const param = document.edges.find((edge) => edge.targetNodeId === sampleId && edge.targetPinId === "texture")!.sourceNodeId;
        return document.nodes.find((node) => node.id === param)!.properties.textureGuid;
      };
      return {
        inputs: document.edges.filter((edge) => edge.targetNodeId === output.id && edge.targetPinId !== "normal").map((edge) => `${edge.targetPinId} ← ${textureOf(edge.sourceNodeId)}.${edge.sourcePinId}`).sort(),
        samples: document.nodes.filter((node) => node.type === "texture.sample").map((node) => `${textureOf(node.id)} ${node.properties.colorSpace ?? "color"}`),
      };
    };
    const color = "baseColor ← c.rgb";
    expect(wired({ baseColor: "c", ao: "o" })).toEqual({ inputs: ["ambientOcclusion ← o.r", color], samples: ["c color", "o data"] });
    expect(wired({ baseColor: "c", orm: "arm" })).toEqual({ inputs: ["ambientOcclusion ← arm.r", color, "metallic ← arm.b", "roughness ← arm.g"], samples: ["c color", "arm data"] });
    // A map of its own wins for its own input, and only there.
    expect(wired({ baseColor: "c", orm: "arm", roughness: "r" })).toEqual({ inputs: ["ambientOcclusion ← arm.r", color, "metallic ← arm.b", "roughness ← r.r"], samples: ["c color", "r data", "arm data"] });
    expect(wired({ baseColor: "c", orm: "arm", ao: "o" })).toEqual({ inputs: ["ambientOcclusion ← o.r", color, "metallic ← arm.b", "roughness ← arm.g"], samples: ["c color", "o data", "arm data"] });
    // The red of roughness and metalness without occlusion says nothing.
    expect(wired({ baseColor: "c", rm: "mr", metallic: "m" })).toEqual({ inputs: [color, "metallic ← m.r", "roughness ← mr.g"], samples: ["c color", "m data", "mr data"] });
    expect(wired({ baseColor: "c", orm: "arm", roughness: "r", metallic: "m" })).toEqual({ inputs: ["ambientOcclusion ← arm.r", color, "metallic ← m.r", "roughness ← r.r"], samples: ["c color", "r data", "m data", "arm data"] });
    // Nobody can say what the channels of this one hold.
    expect(wired({ baseColor: "c", mixed: "mro" })).toEqual({ inputs: [color], samples: ["c color"] });
    // With a map of its own for all three, the packed one is not sampled.
    expect(wired({ baseColor: "c", orm: "arm", roughness: "r", metallic: "m", ao: "o" })).toEqual({ inputs: ["ambientOcclusion ← o.r", color, "metallic ← m.r", "roughness ← r.r"], samples: ["c color", "r data", "m data", "o data"] });
  });

  it.each<[string, MaterialTextureGroup["maps"]]>([
    ["every map", { baseColor: "c", normal: "n", roughness: "r", metallic: "m", emissive: "e", ao: "o", orm: "arm" }],
    ["a normal map alone, beside the default color", { normal: "n" }],
  ])("lays the nodes of a Material with %s out apart from one another", (_maps, maps) => {
    const boxes = textureMaterialDocument({ name: "Rock", maps, firstGuid: "n" }).nodes.map(({ id, type, position }) => {
      const { inputs, outputs } = materialNodeDefinition(type)!;
      return { id, ...position, ...estimateGraphNodeSize([...inputs.map(() => ({ direction: "in" })), ...outputs.map(() => ({ direction: "out" }))]) };
    });
    const GAP = 40;
    const close = boxes.flatMap((a, index) => boxes.slice(index + 1).filter((b) =>
      a.x < b.x + b.width + GAP && b.x < a.x + a.width + GAP && a.y < b.y + b.height + GAP && b.y < a.y + a.height + GAP).map((b) => `${a.id} and ${b.id}`));
    expect(close).toEqual([]);
  });

  it("makes the component each asset gets when placed, skipping other types", () => {
    expect(componentsForAssets([
      { guid: "crate", type: "Model" },
      { guid: "hero", type: "Sprite" },
      { guid: "sparks", type: "ParticleSystem" },
      { guid: "barrel", type: "Model" },
      { guid: "tex", type: "Texture" },
    ], "actor")).toEqual([
      expect.objectContaining({ id: "actor-mesh-1", classId: "MeshComponent", properties: expect.objectContaining({ assetGuid: "crate" }) }),
      expect.objectContaining({ id: "actor-sprite-1", classId: "SpriteComponent", properties: expect.objectContaining({ assetGuid: "hero" }) }),
      expect.objectContaining({
        id: "actor-particle-1",
        classId: "ParticleComponent",
        properties: expect.objectContaining({ particleSystemGuid: "sparks", playOnStart: true }),
      }),
      expect.objectContaining({ id: "actor-mesh-2", classId: "MeshComponent", properties: expect.objectContaining({ assetGuid: "barrel" }) }),
    ]);
  });

  it("starts a Model whose file carried collision at Use Simple Collision, and every other one without", () => {
    const models = [
      { guid: "rock", type: "Model", payload: { fileCollision: true, simpleColliderCount: 2 } },
      { guid: "crate", type: "Model", payload: { simpleColliderCount: 1 } },
      // Its author deleted the file's shapes.
      { guid: "bare", type: "Model", payload: { fileCollision: true, simpleColliderCount: 0 } },
    ];
    expect(componentsForAssets(models, "actor").map(({ properties }) => properties.collisionMode)).toEqual(["simple", "none", "none"]);
    const prefab = buildModelPrefabAssetResult(models, "props", "Rock").payload as { components: Array<{ properties: Record<string, unknown> }> };
    expect(prefab.components.map(({ properties }) => properties.collisionMode)).toEqual(["simple", "none", "none"]);
  });

  it("builds one Prefab holding every Model and depending on each", () => {
    const result = buildModelPrefabAssetResult([{ guid: "crate", type: "Model" }, { guid: "barrel", type: "Model" }], "props", "Crate");
    const components = (result.payload as { components: Array<{ classId: string; properties: { assetGuid?: string } }> }).components;
    expect(components.map((component) => [component.classId, component.properties.assetGuid])).toEqual([
      ["MeshComponent", "crate"],
      ["MeshComponent", "barrel"],
    ]);
    expect(result.dependencies).toEqual(expect.arrayContaining(["crate", "barrel"]));
  });

  it("builds a Particle System of at most its emitter limit", () => {
    const guids = Array.from({ length: PARTICLE_SYSTEM_MAX_EMITTERS + 2 }, (_unused, index) => `emitter-${index + 1}`);
    const result = buildParticleSystemAssetResult(guids, "fx", "Sparks");
    expect((result.payload as { emitterGuids: string[] }).emitterGuids).toEqual(guids.slice(0, PARTICLE_SYSTEM_MAX_EMITTERS));
  });

  it("starts a Data Definition from a Structure's fields, keeping their identities", () => {
    const definition = dataDefinitionFromStructure({
      kind: "structure",
      guid: "weapon",
      name: "Weapon",
      fields: [
        { id: "Damage", name: "Damage", typeId: "float" },
        { id: "field-1", name: "Name", typeId: "string" },
        { id: "Tags", name: "Tags", typeId: "string", container: "array" },
      ],
    });
    expect(definition).toEqual({
      kind: "dataDefinition",
      fields: [
        { id: "Damage", name: "Damage", typeId: "float" },
        { id: "field-1", name: "Name", typeId: "string" },
        { id: "Tags", name: "Tags", typeId: "string", container: "array" },
      ],
    });
  });

  it("binds a Render Target Texture to its Render Target", () => {
    expect(buildRenderTargetTextureAssetResult("mirror", "mirror-tex", "Mirror")).toMatchObject({
      type: "RenderTargetTexture",
      dependencies: ["mirror"],
      payload: { renderTargetGuid: "mirror" },
    });
  });
});
