import { expect, it } from "vitest";
import { materialParameterTextures } from "./material-parameter-textures";

it("tells the loaded ENV and DDS cubes from the pictures, among which a Render Target Texture is", () => {
  const textures = new Map([
    ["color", new Uint8Array([0x89, 0x50, 0x4e, 0x47])],
    [
      "sky-env",
      new Uint8Array([0x86, 0x16, 0x87, 0x96, 0xf6, 0xd6, 0x96, 0x36]),
    ],
    ["sky-dds", new Uint8Array([0x44, 0x44, 0x53, 0x20])],
  ]);
  expect(materialParameterTextures(textures)).toEqual({ materialTextureAssetGuids: ["color"], materialCubeTextureAssetGuids: ["sky-env", "sky-dds"] });
  expect(materialParameterTextures(textures, new Map([["capture", { renderTargetGuid: "target" }]])).materialTextureAssetGuids).toEqual(["color", "capture"]);
  expect(materialParameterTextures()).toEqual({ materialTextureAssetGuids: [], materialCubeTextureAssetGuids: [] });
  expect([...textures.keys()]).toEqual(["color", "sky-env", "sky-dds"]);
});
