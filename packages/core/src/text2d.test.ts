import { describe, expect, it } from "vitest";
import { createActor } from "./scene";
import { createDefaultScene } from "./project";
import {
  createRichText2DComponent,
  createText2DComponent,
  parseText2DProperties,
  resolveText2DRenderer,
  text2dFontGuidsFromScene,
  text2dImageGuidsFromScene,
  text2dMsdfDescription,
  text2dMsdfStatus,
  text2DWrapForDrawnSize,
  text2DWrapPixels,
  text2DWrapUnits,
} from "./text2d";
import { overlayTextSize } from "./overlay-layout";

describe("2DTextComponent helpers", () => {
  it("falls back to valid defaults for invalid 2D Text properties", () => {
    expect(
      parseText2DProperties({ size: -1, renderer: "nope", materialGuid: "  ", materialUv: "invalid" }),
    ).toMatchObject({
      size: 32,
      renderer: "bitmap",
      hitTest: "ignore",
      wrapWidth: 0,
      wrapHeight: 0,
      verticalAlignment: "center",
      materialGuid: null,
      materialUv: "text",
    });
    expect(parseText2DProperties({ materialGuid: " text-material ", materialUv: "glyph" })).toMatchObject({ materialGuid: "text-material", materialUv: "glyph" });
    expect(parseText2DProperties({}).autoWrap).toBe(true);
    expect(parseText2DProperties({ autoWrap: false }).autoWrap).toBe(false);
  });

  it("keeps a pixel font's Scale a whole number from 1 to 64", () => {
    expect(parseText2DProperties({}).pixelScale).toBe(1);
    expect(parseText2DProperties({ pixelScale: 2.6 }).pixelScale).toBe(3);
    expect(parseText2DProperties({ pixelScale: 0 }).pixelScale).toBe(1);
    expect(parseText2DProperties({ pixelScale: 500 }).pixelScale).toBe(64);
    expect(parseText2DProperties({ pixelScale: "2" }).pixelScale).toBe(1);
    expect(createText2DComponent("text").properties.pixelScale).toBe(1);
  });

  it("collects Font and inline image guids from overlay text components", () => {
    const scene = createDefaultScene();
    scene.actors.push(
      createActor("hud", "Hud", {
        components: [
          createText2DComponent("plain"),
          {
            ...createRichText2DComponent("rich"),
            properties: {
              ...createRichText2DComponent("rich").properties,
              fontAssetGuid: "font-display",
              text: "[img=tex-a]Hi[img=tex-a][img=tex-b]",
            },
          },
        ],
      }),
    );
    expect(text2dFontGuidsFromScene(scene)).toEqual(["font-display"]);
    expect(text2dImageGuidsFromScene(scene)).toEqual(["tex-a", "tex-b"]);
  });

  it("coerces MSDF to bitmap when the Font pair is missing", () => {
    expect(resolveText2DRenderer("msdf", true)).toBe("msdf");
    expect(resolveText2DRenderer("msdf", false)).toBe("bitmap");
    expect(resolveText2DRenderer("bitmap", true)).toBe("bitmap");
  });

  it("explains why MSDF is unavailable on a Font", () => {
    expect(text2dMsdfStatus(null, { json: false, png: false })).toBe("no-font");
    expect(text2dMsdfStatus("font-1", { json: false, png: false })).toBe("none");
    expect(text2dMsdfStatus("font-1", { json: true, png: false })).toBe("json-only");
    expect(text2dMsdfStatus("font-1", { json: false, png: true })).toBe("png-only");
    expect(text2dMsdfStatus("font-1", { json: true, png: true })).toBe("ready");
    expect(text2dMsdfDescription("no-font")).toContain("Pick a Font");
    expect(text2dMsdfDescription("json-only")).toContain("no atlas PNG");
  });
});

describe("2D Text wrap conversion", () => {
  it("is pixels over the layer's Pixels Per Unit, whatever it is", () => {
    expect(text2DWrapUnits(200, 50)).toBe(4);
    expect(text2DWrapPixels(4, 50)).toBe(200);
    expect(text2DWrapUnits(200, 0)).toBe(2);
    // A wrap of W pixels lays the text box out W design pixels wide at its scale 1, at 50 Pixels Per Unit too.
    const text = createText2DComponent("text");
    const [width] = overlayTextSize({ ...text.properties, text: "Hi", wrapWidth: 200 }, "2DTextComponent", { pixelsPerUnit: 50 });
    expect(text2DWrapPixels(width, 50)).toBe(200);
  });

  it("gives the wrap that draws a box at its scale, at least 1 pixel", () => {
    // 6 units drawn at scale 2 is a 3 unit wrap: 150 px at 50 Pixels Per Unit; a mirrored scale the same.
    expect(text2DWrapForDrawnSize(6, 2, 50)).toBe(150);
    expect(text2DWrapForDrawnSize(6, -2, 50)).toBe(150);
    expect(text2DWrapForDrawnSize(0, 2, 50)).toBe(1);
    expect(text2DWrapForDrawnSize(6, 0, 50)).toBe(1);
  });
});
