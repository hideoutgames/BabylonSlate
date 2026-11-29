import { describe, expect, it } from "vitest";
import {
  applyTexturePixelSizeToSprite,
  createDefaultSpritePayload,
  parseSpriteCollision2D,
  parseSpritePayload,
  spriteWorldSize,
} from "./sprite-payload";

describe("parseSpritePayload", () => {
  it("reads a stored Sprite and defaults missing or invalid fields", () => {
    expect(parseSpritePayload({
      textureGuid: "hero",
      pixelsPerUnit: 32,
      pivot: { x: 0.25, y: 1 },
      collision: [{ kind: "box", x: 0.1, y: 0.2, width: 0.5, height: 0.6, blocks: "light" }],
    })).toEqual({
      textureGuid: "hero",
      pixelsPerUnit: 32,
      pivot: { x: 0.25, y: 1 },
      collision: [{ kind: "box", x: 0.1, y: 0.2, width: 0.5, height: 0.6, blocks: "light" }],
    });
    expect(parseSpritePayload({ textureGuid: "", pixelsPerUnit: -4, pivot: "centre" })).toEqual(createDefaultSpritePayload());
    expect(parseSpritePayload(null)).toEqual(createDefaultSpritePayload());
  });
});

describe("Sprite size from its Texture", () => {
  it("takes the Texture's pixel size, replacing a stale one, and keeps the Sprite when the size is unknown", () => {
    const sprite = { ...createDefaultSpritePayload(), textureGuid: "hero", width: 10, height: 10 };
    const sized = applyTexturePixelSizeToSprite(sprite, (guid) => (guid === "hero" ? { width: 64, height: 32 } : null));
    expect([sized.width, sized.height]).toEqual([64, 32]);
    expect(applyTexturePixelSizeToSprite(sprite, () => null)).toBe(sprite);
    expect(applyTexturePixelSizeToSprite(createDefaultSpritePayload(), () => ({ width: 8, height: 8 })).width).toBeUndefined();
  });

  it("sizes the quad from pixels over Pixels Per Unit, with 100 px for an unknown size", () => {
    expect(spriteWorldSize({ pixelsPerUnit: 32, width: 64, height: 16 })).toEqual({ width: 2, height: 0.5 });
    expect(spriteWorldSize({ pixelsPerUnit: 50 })).toEqual({ width: 2, height: 2 });
  });
});

describe("sprite collision", () => {
  it("defaults an absent list to one full-image Physics And Light box and keeps an empty list as no collision", () => {
    const full = [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" }];
    expect(createDefaultSpritePayload().collision).toEqual(full);
    expect(parseSpriteCollision2D(undefined)).toEqual(full);
    expect(parseSpriteCollision2D({ x: 0, y: 0, width: 1, height: 1 })).toEqual(full);
    expect(parseSpriteCollision2D([])).toEqual([]);
  });
});
