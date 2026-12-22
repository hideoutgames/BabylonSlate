import { describe, expect, it } from "vitest";
import { remapImportResultGuids } from "./importers/guid-remap";
import { parseSpritePayload, spriteWorldSize, type SpritePayload } from "./sprite-payload";
import { resolveSpritePayload, spriteValueAssetGuid, textureGuidOfSpriteId, textureSpriteId } from "./texture-sprite";

describe("texture-backed Sprite values", () => {
  it("round-trips a Texture guid, leaves Sprite guids alone and clears for an empty Texture", () => {
    const id = textureSpriteId("0b9f3c1e-hero");
    expect(id).not.toBe("0b9f3c1e-hero");
    expect(textureGuidOfSpriteId(id)).toBe("0b9f3c1e-hero");
    expect(textureSpriteId(id)).toBe(id);
    expect(textureGuidOfSpriteId("0b9f3c1e-hero")).toBeNull();
    expect(textureGuidOfSpriteId(textureSpriteId(""))).toBeNull();
    expect(textureSpriteId("")).toBe("");
    expect(textureSpriteId(null)).toBe("");
    expect(textureSpriteId("  ")).toBe("");
    expect(spriteValueAssetGuid(id)).toBe("0b9f3c1e-hero");
    expect(spriteValueAssetGuid("sprite-guid")).toBe("sprite-guid");
  });

  it("follow their Texture to the id that a folder copy or an import gives it", () => {
    const [scene, texture] = remapImportResultGuids([
      { type: "Scene", name: "Yard", guid: "yard", version: 1, dependencies: ["hero"], chunks: [],
        payload: { actors: [{ components: [{ classId: "SpriteComponent", properties: { assetGuid: textureSpriteId("hero") } }] }] } },
      { type: "Texture", name: "Hero", guid: "hero", version: 1, dependencies: [], payload: {}, chunks: [] },
    ], new Set(["hero"]));
    expect(texture!.guid).not.toBe("hero");
    expect(scene).toMatchObject({
      dependencies: [texture!.guid],
      payload: { actors: [{ components: [{ properties: { assetGuid: textureSpriteId(texture!.guid) } }] }] },
    });
  });
});

describe("resolveSpritePayload", () => {
  const stored: SpritePayload = { ...parseSpritePayload({ textureGuid: "tex", pixelsPerUnit: 16, pivot: { x: 0, y: 1 } }), width: 8, height: 8 };
  const sources = {
    spritePayloads: new Map([["sprite-guid", stored]]),
    textureSize: (guid: string) => (guid === "hero" ? { width: 64, height: 32 } : undefined),
    pixelsPerUnit: 32,
  };

  it("returns the stored Sprite for a Sprite guid, and nothing for an unknown or empty one", () => {
    expect(resolveSpritePayload("sprite-guid", sources)).toBe(stored);
    expect(resolveSpritePayload("missing", sources)).toBeUndefined();
    expect(resolveSpritePayload("", sources)).toBeUndefined();
    expect(resolveSpritePayload(undefined, sources)).toBeUndefined();
  });

  it("makes the Sprite Create Sprite would: whole Texture, centred pivot, full box, project Pixels per Unit, Texture size", () => {
    const payload = resolveSpritePayload(textureSpriteId("hero"), sources)!;
    expect(payload).toEqual({
      textureGuid: "hero",
      pixelsPerUnit: 32,
      pivot: { x: 0.5, y: 0.5 },
      collision: [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" }],
      width: 64,
      height: 32,
    });
    expect(spriteWorldSize(payload)).toEqual({ width: 2, height: 1 });
    // Memoised: per-frame lookups get the same object.
    expect(resolveSpritePayload(textureSpriteId("hero"), sources)).toBe(payload);
  });

  it("leaves an unknown Texture size to the 100 px fallback and follows a changed Pixels per Unit", () => {
    const unknown = resolveSpritePayload(textureSpriteId("other"), sources)!;
    expect(unknown.textureGuid).toBe("other");
    expect(unknown.width).toBeUndefined();
    expect(spriteWorldSize(unknown)).toEqual({ width: 100 / 32, height: 100 / 32 });
    expect(resolveSpritePayload(textureSpriteId("hero"), { ...sources, pixelsPerUnit: 64 })!.pixelsPerUnit).toBe(64);
    expect(resolveSpritePayload(textureSpriteId("hero"), undefined)!.pixelsPerUnit).toBe(1);
  });
});
