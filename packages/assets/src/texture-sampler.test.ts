import { describe, expect, it } from "vitest";
import { textureSampler, textureSamplers } from "./texture-sampler";

describe("a Texture's sampler settings", () => {
  it("keeps what differs from the defaults, and drops values it does not know", () => {
    expect(textureSampler({ usage: "albedo", wrapU: "clamp", wrapV: "mirror", mipmaps: "off", smoothFiltering: true }))
      .toEqual({ wrapU: "clamp", wrapV: "mirror", mipmaps: "off", smoothFiltering: true });
    expect(textureSampler({ wrapU: "repeat", wrapV: "mirror", mipmaps: "auto", smoothFiltering: false })).toEqual({ wrapV: "mirror" });
    for (const plain of [{}, null, "clamp", { wrapU: "repeat", mipmaps: "auto" }, { wrapU: 1, wrapV: "border", mipmaps: true, smoothFiltering: "true" }]) {
      expect(textureSampler(plain)).toBeNull();
    }
  });

  it("lists the Textures that have any, and no other asset", () => {
    const asset = (guid: string, type: string, payload: Record<string, unknown>) => ({ header: { guid, type, payload } });
    expect([...textureSamplers([
      asset("bark", "Texture", { smoothFiltering: true }), asset("leaves", "Texture", {}),
      asset("label", "Texture", { wrapU: "clamp" }), asset("tree", "Model", { wrapU: "clamp" }),
    ])]).toEqual([["bark", { smoothFiltering: true }], ["label", { wrapU: "clamp" }]]);
  });
});
