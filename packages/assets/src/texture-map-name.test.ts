import { expect, it } from "vitest";
import { importImage } from "./importers/image";
import { textureMapName } from "./texture-map-name";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const usageOf = async (name: string, nearestTextures = false) =>
  (await importImage(PNG, { fileName: `${name}.png`, existingGuids: new Set(), nearestTextures }))[0]!.payload.usage;

it.each([
  ["Rock_roughness", "Rock", "roughness"], ["rock-rough", "rock", "roughness"], ["Rock.rgh", "Rock", "roughness"], ["RockRoughness", "Rock", "roughness"],
  ["Rock_metallic", "Rock", "metallic"], ["Rock metalness", "Rock", "metallic"], ["Rock_MTL", "Rock", "metallic"],
  ["Rock_AO", "Rock", "ao"], ["RockAO", "Rock", "ao"], ["Rock_occlusion", "Rock", "ao"], ["Rock_ambient_occlusion", "Rock", "ao"], ["RockAmbientOcclusion", "Rock", "ao"],
  // A name that is only the word says it too.
  ["roughness", "", "roughness"], ["AO", "", "ao"],
] as const)("reads %s as a map of amounts, which imports as Mask whatever the project's filtering", async (name, stem, map) => {
  expect(textureMapName(name)).toEqual({ name: stem, map });
  expect(await usageOf(name)).toBe("mask");
  expect(await usageOf(name, true)).toBe("mask");
});

it.each([
  ["Rock_normal", "Rock"], ["RockNormal", "Rock"], ["Rock_nrm", "Rock"], ["rock_nor", "rock"], ["normal", ""],
  ["Rock_normalmap", "Rock"], ["Rock_Normals", "Rock"], ["RockNormalMap", "Rock"], ["Rock_normal_map", "Rock"], ["ROCK_NORMAL", "ROCK"],
  // The word normal names one wherever it stands: what is left names the surface.
  ["Rock_Normal_01", "Rock_01"], ["rock-normal-2k", "rock-2k"], ["RockNormal01", "Rock01"], ["Normal_Rock", "Rock"], ["Rock_normal_ao", "Rock_ao"],
] as const)("reads %s as a normal map, which imports as Normal", async (name, stem) => {
  expect(textureMapName(name)).toEqual({ name: stem, map: "normal" });
  expect(await usageOf(name)).toBe("normal");
});

it.each([["Rock_albedo", "Rock", "baseColor"], ["RockBaseColor", "Rock", "baseColor"], ["Rock_base_color", "Rock", "baseColor"], ["Lamp_emissive", "Lamp", "emissive"]] as const)("reads %s as a map of colors, which stays Albedo", async (name, stem, map) => {
  expect(textureMapName(name)).toEqual({ name: stem, map });
  expect(await usageOf(name)).toBe("albedo");
});

it.each(["metal_plate", "Metal", "brushed_metal", "RustyMetal", "rough_wood_01", "chao", "gunmetal", "watercolor", "through", "abnormal", "Rock_nor_01", "normalize"])("keeps %s, a picture that only mentions such a word, as Albedo", async (name) => {
  expect(textureMapName(name)).toBeNull();
  expect(await usageOf(name)).toBe("albedo");
});
