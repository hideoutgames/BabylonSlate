import { expect, it } from "vitest";
import { importImage } from "./importers/image";
import { textureHoldsColor } from "./texture-compression";
import { textureMapName } from "./texture-map-name";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const usageOf = async (name: string, nearestTextures = false) =>
  (await importImage(PNG, { fileName: `${name}.png`, existingGuids: new Set(), nearestTextures }))[0]!.payload.usage;

it.each([
  ["Rock_roughness", "Rock", "roughness"], ["rock-rough", "rock", "roughness"], ["Rock.rgh", "Rock", "roughness"], ["RockRoughness", "Rock", "roughness"],
  ["Rock_metallic", "Rock", "metallic"], ["Rock metalness", "Rock", "metallic"], ["Rock_MTL", "Rock", "metallic"],
  ["Rock_AO", "Rock", "ao"], ["RockAO", "Rock", "ao"], ["Rock_occlusion", "Rock", "ao"], ["Rock_ambient_occlusion", "Rock", "ao"], ["RockAmbientOcclusion", "Rock", "ao"],
  // A number or a size after the word stays in the name, as the surface's other files have it too.
  ["Rock_rough_01", "Rock_01", "roughness"], ["RockRough01", "Rock01", "roughness"], ["brick_rough_2k", "brick_2k", "roughness"], ["brick_rough_4K", "brick_4K", "roughness"],
  ["brick-ao-2048", "brick-2048", "ao"], ["brick_metallic_2048x1024", "brick_2048x1024", "metallic"], ["brick_rough_2k_01", "brick_2k_01", "roughness"],
  ["Bricks001_2K_Roughness", "Bricks001_2K", "roughness"], ["Bricks001_2K_AmbientOcclusion", "Bricks001_2K", "ao"],
  // A name that is only the word says it too.
  ["roughness", "", "roughness"], ["AO", "", "ao"],
] as const)("reads %s as a map of amounts, which imports as Mask whatever the project's filtering", async (name, stem, map) => {
  expect(textureMapName(name)).toEqual({ name: stem, map });
  expect(await usageOf(name)).toBe("orm");
  expect(await usageOf(name, true)).toBe("orm");
  // The engine's own value for Mask: its smaller sizes average amounts, not colors.
  expect(textureHoldsColor(String(await usageOf(name)))).toBe(false);
});

it.each([
  ["Rock_normal", "Rock"], ["RockNormal", "Rock"], ["Rock_nrm", "Rock"], ["rock_nor", "rock"], ["normal", ""],
  ["Rock_normalmap", "Rock"], ["Rock_Normals", "Rock"], ["RockNormalMap", "Rock"], ["Rock_normal_map", "Rock"], ["ROCK_NORMAL", "ROCK"],
  // The word normal names one wherever it stands: what is left names the surface.
  ["Rock_Normal_01", "Rock_01"], ["rock-normal-2k", "rock-2k"], ["RockNormal01", "Rock01"], ["Normal_Rock", "Rock"], ["Rock_normal_ao", "Rock_ao"],
  ["Rock_nor_01", "Rock_01"], ["brick_nor_2k", "brick_2k"],
  // The kind of normal map belongs to its word.
  ["brick_nor_gl_2k", "brick_2k"], ["brick_nor_2k_gl", "brick_2k"], ["Bricks001_2K_NormalGL", "Bricks001_2K"], ["Rock_normal_opengl", "Rock_opengl"],
] as const)("reads %s as a normal map, which imports as Normal", async (name, stem) => {
  expect(textureMapName(name)).toEqual({ name: stem, map: "normal" });
  expect(await usageOf(name)).toBe("normal");
});

it.each([
  ["brick_arm_2k", "brick_2k"], ["brick-arm-4K", "brick-4K"], ["BrickArm_2048", "Brick_2048"], ["brick_arm_2048", "brick_2048"], ["brick_arm_16k", "brick_16k"], ["brick_arm_2048x1024_01", "brick_2048x1024_01"], ["brick_orm", "brick"], ["Brick_ORM", "Brick"], ["BrickORM_2k", "Brick_2k"], ["brick_orm_01", "brick_01"],
  // Written out, in the order of the channels.
  ["T_Brick_OcclusionRoughnessMetallic", "T_Brick"], ["brick_occlusion_roughness_metallic", "brick"], ["Brick_OcclusionRoughnessMetalness_2k", "Brick_2k"], ["brick_occlusion-rough-metal", "brick"],
  ["brick_occlusionroughnessmetal", "brick"], ["Brick_AO_Roughness_Metallic", "Brick"], ["BrickAmbientOcclusionRoughnessMetallic", "Brick"], ["OcclusionRoughnessMetallic", ""],
] as const)("reads %s as occlusion, roughness and metalness in one image, which imports as Mask whatever the project's filtering", async (name, stem) => {
  expect(textureMapName(name)).toEqual({ name: stem, map: "orm" });
  expect(await usageOf(name)).toBe("orm");
  expect(await usageOf(name, true)).toBe("orm");
});

it.each([
  ["Brick_roughnessMetallic", "Brick"], ["brick_roughness_metallic_2k", "brick_2k"], ["brick_RoughnessMetalness", "brick"], ["brick_roughnessmetallic", "brick"],
  ["Brick_metallicRoughness", "Brick"], ["brick_metallicroughness_2k", "brick_2k"],
  // One word of its own, as in glTF's Damaged Helmet.
  ["Default_metalRoughness", "Default"], ["T_Helmet_metalRoughness_2k", "T_Helmet_2k"],
] as const)("reads %s as roughness and metalness in one image, which imports as Mask whatever the project's filtering", async (name, stem) => {
  expect(textureMapName(name)).toEqual({ name: stem, map: "rm" });
  expect(await usageOf(name)).toBe("orm");
  expect(await usageOf(name, true)).toBe("orm");
});

it.each([
  ["brick_MetallicRoughnessOcclusion", "brick"], ["brick_metallic_roughness_ao_2k", "brick_2k"], ["brick_RoughnessMetallicAO", "brick"], ["Brick_OcclusionMetallicRoughness", "Brick"], ["brick_RoughnessMetalnessAmbientOcclusion", "brick"],
] as const)("reads %s as the three in an order that tools do not agree on, which imports as Mask whatever the project's filtering", async (name, stem) => {
  expect(textureMapName(name)).toEqual({ name: stem, map: "mixed" });
  expect(await usageOf(name)).toBe("orm");
  expect(await usageOf(name, true)).toBe("orm");
});

// Metal and rough before a map's word are what the surface is, and so is Metallic where it stands apart.
it.each([["Paint_Metallic_Roughness", "Paint_Metallic", "roughness"], ["brushed_metal_roughness", "brushed_metal", "roughness"], ["BrushedMetalRoughness", "BrushedMetal", "roughness"], ["RustyMetalRoughness", "RustyMetal", "roughness"], ["T_MetalRoughness", "T_Metal", "roughness"], ["metalRoughness", "metal", "roughness"], ["rough_metal_ao", "rough_metal", "ao"], ["steel_rough_metallic", "steel_rough", "metallic"], ["Paint_Metallic_AO", "Paint_Metallic", "ao"]] as const)("reads %s as the one map its last word says", (name, stem, map) => {
  expect(textureMapName(name)).toEqual({ name: stem, map });
});

it("turns Flip Green Channel on for a dx normal map and says so, and does neither for any other", async () => {
  const imported = async (name: string) => (await importImage(PNG, { fileName: `${name}.png`, existingGuids: new Set() }))[0]!;
  const dx = await imported("brick_nor_dx_2k");
  expect(dx.payload).toMatchObject({ usage: "normal", flipGreenChannel: true });
  expect(dx.notices).toEqual([{ message: expect.stringMatching(/green points down.*Flip Green Channel is on/) }]);
  for (const name of ["brick_nor_gl_2k", "brick_normal", "brick_rough_dx", "brick"]) {
    const { payload, notices } = await imported(name);
    expect([payload.flipGreenChannel, notices], name).toEqual([undefined, undefined]);
  }
});

it.each([["brick_nor_dx_2k", "brick_2k"], ["brick_nor_2k_dx", "brick_2k"], ["Bricks001_2K_NormalDX", "Bricks001_2K"], ["Rock_Normal_DX_01", "Rock_01"]] as const)("reads %s as a normal map whose green points down, which imports as Normal too", async (name, stem) => {
  expect(textureMapName(name)).toEqual({ name: stem, map: "normal", greenDown: true });
  expect(await usageOf(name)).toBe("normal");
});

it.each([["brick_diff_2k", "brick_2k", "baseColor"], ["Swatch_color_3", "Swatch_3", "baseColor"], ["Rock_albedo", "Rock", "baseColor"], ["RockBaseColor", "Rock", "baseColor"], ["Rock_base_color", "Rock", "baseColor"], ["Lamp_emissive", "Lamp", "emissive"]] as const)("reads %s as a map of colors, which stays Albedo", async (name, stem, map) => {
  expect(textureMapName(name)).toEqual({ name: stem, map });
  expect(await usageOf(name)).toBe("albedo");
});

it.each(["metal_plate", "Metal", "brushed_metal", "RustyMetal", "rough_wood_01", "chao", "gunmetal", "watercolor", "through", "abnormal", "normalize", "brick_2k", "Rock_gl", "rough_2k_wood", "Rock_rough2Knights", "brick_disp_2k", "robot_arm", "Arm_01", "arm", "robot_arm_001", "robot_arm_12", "brick_arm_01", "robot_arm_100", "robot_arm_3k", "robot_arm_300x200", "robot_arm_128", "stormy_2k", "Form_2k", "brick_orm_wall"])("keeps %s, a picture that only mentions such a word, as Albedo", async (name) => {
  expect(textureMapName(name)).toBeNull();
  expect(await usageOf(name)).toBe("albedo");
});
