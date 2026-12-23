import { describe, expect, it } from "vitest";
import {
  createText3DComponent,
  parseText3DAlignment,
  parseText3DColor,
  parseText3DFontAssetGuid,
  parseText3DProperties,
  parseText3DSize,
  parseText3DText,
} from "./text3d";

describe("Text3DComponent helpers", () => {
  it("falls back to engine defaults for invalid 3D Text properties", () => {
    expect(parseText3DAlignment(undefined)).toBe("left");
    expect(parseText3DAlignment("right")).toBe("right");
    expect(parseText3DAlignment("nope")).toBe("left");
    expect(parseText3DText(undefined)).toBe("Text");
    expect(parseText3DSize(-2)).toBe(100);
    expect(parseText3DColor(undefined)).toEqual([1, 1, 1]);
    expect(parseText3DFontAssetGuid("")).toBeNull();
  });

  it("parses authored properties", () => {
    const parsed = parseText3DProperties({
      text: "Hi",
      size: 2,
      color: [0.2, 0.4, 0.6],
      fontAssetGuid: "font-1",
      alignment: "center",
    });
    expect(parsed).toEqual({
      text: "Hi",
      size: 2,
      color: [0.2, 0.4, 0.6],
      fontAssetGuid: "font-1",
      alignment: "center",
    });
    expect(parseText3DProperties({}).alignment).toBe("left");
  });
});
