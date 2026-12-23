import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene } from "@haptic/core";
import {
  collectFontAssetEntries,
  collectFontCssStacks,
  collectFontFacetypeBytes,
  collectFontMsdfPair,
  fontAssetHasMsdfJson,
  fontAssetHasMsdfPng,
  fontGuidsForSceneRepresentation,
} from "./play-fonts";

describe("font representation selection", () => {
  it("keeps bitmap, MSDF and 3D glyph consumers separate and follows only their fallbacks", () => {
    const scene = { ...createDefaultScene(), actors: [createActor("text", "Text", { components: [
      { id: "3d", classId: "Text3DComponent", properties: { fontAssetGuid: "glyph" } },
      { id: "msdf", classId: "2DTextComponent", properties: { renderer: "msdf", fontAssetGuid: "atlas" } },
      { id: "bitmap", classId: "2DRichTextComponent", properties: { renderer: "bitmap" } },
    ] })] };
    const sources = ["glyph", "atlas", "default", "fallback", "unused"].map((guid) => ({
      guid, path: guid, type: "Font", payload: { fallbackGuids: guid === "atlas" ? ["fallback"] : guid === "fallback" ? ["atlas"] : [] },
    }));
    // An MSDF text loads its Font's face too: a glyph its atlas lacks draws as Bitmap in that face, then its fallbacks.
    expect(fontGuidsForSceneRepresentation([scene], sources, "source", "default")).toEqual(["atlas", "default", "fallback"]);
    expect(fontGuidsForSceneRepresentation([scene], sources, "facetype", "default")).toEqual(["glyph"]);
    expect(fontGuidsForSceneRepresentation([scene], sources, "msdf", "default")).toEqual(["atlas", "fallback"]);
  });

  it("gives an MSDF text without a Font the Default Font's atlas and face", () => {
    const scene = { ...createDefaultScene(), actors: [createActor("text", "Text", { components: [
      { id: "msdf", classId: "2DTextComponent", properties: { renderer: "msdf" } },
    ] })] };
    const sources = ["default", "other"].map((guid) => ({ guid, path: guid, type: "Font", payload: {} }));
    expect(fontGuidsForSceneRepresentation([scene], sources, "msdf", "default")).toEqual(["default"]);
    expect(fontGuidsForSceneRepresentation([scene], sources, "source", "default")).toEqual(["default"]);
    // No Default Font: nothing to load, and the text draws Bitmap in the generic face.
    expect(fontGuidsForSceneRepresentation([scene], sources, "msdf", null)).toEqual([]);
  });
});

it("gives the label of a UI control the Default Font's face", () => {
  const scene = (classId: string) => ({ ...createDefaultScene(), actors: [createActor("menu", "Menu", { components: [{ id: "control", classId, properties: {} }] })] });
  const sources = [{ guid: "default", path: "default", type: "Font", payload: {} }];
  for (const classId of ["2DTextInputComponent", "2DNumericInputComponent", "2DDropdownComponent"]) {
    expect(fontGuidsForSceneRepresentation([scene(classId)], sources, "source", "default")).toEqual(["default"]);
    expect(fontGuidsForSceneRepresentation([scene(classId)], sources, "msdf", "default")).toEqual([]);
  }
  expect(fontGuidsForSceneRepresentation([scene("2DSliderComponent")], sources, "source", "default")).toEqual([]);
});

describe("collectFontAssetEntries", () => {
  it("loads source bytes for Font assets and skips empty chunks", async () => {
    const entries = await collectFontAssetEntries(
      [
        {
          guid: "font-1",
          path: "assets/Display.font.hasset",
          type: "Font",
          payload: { family: "Display Face", weight: 700, style: "italic" },
        },
        {
          guid: "font-empty",
          path: "assets/Empty.font.hasset",
          type: "Font",
          payload: { family: "Empty" },
        },
        {
          guid: "tex-1",
          path: "assets/Icon.texture.hasset",
          type: "Texture",
          payload: {},
        },
      ],
      async (path) => {
        if (path.includes("Display")) return new Uint8Array([1, 2, 3]);
        return new Uint8Array();
      },
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]?.guid).toBe("font-1");
    expect(entries[0]?.family).toBe("Display Face");
    expect(entries[0]?.weight).toBe(700);
    expect(entries[0]?.style).toBe("italic");
    const source = entries[0]!.bytes;
    const view =
      source instanceof ArrayBuffer
        ? new Uint8Array(source)
        : new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
    expect(view).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("loads facetype-glyphs chunks for requested Font guids", async () => {
    const bytes = await collectFontFacetypeBytes(
      [
        {
          guid: "font-1",
          path: "assets/Display.font.hasset",
          type: "Font",
        },
        {
          guid: "font-2",
          path: "assets/Body.font.hasset",
          type: "Font",
        },
        {
          guid: "tex-1",
          path: "assets/Icon.texture.hasset",
          type: "Texture",
        },
      ],
      ["font-1", "tex-1"],
      async (path, chunkId) => {
        if (path.includes("Display") && chunkId === "facetype-glyphs") {
          return new Uint8Array([9, 8, 7]);
        }
        if (path.includes("Body") && chunkId === "facetype-glyphs") {
          return new Uint8Array([1]);
        }
        return null;
      },
    );
    expect([...bytes.keys()]).toEqual(["font-1"]);
    expect(bytes.get("font-1")).toEqual(new Uint8Array([9, 8, 7]));
  });
});

describe("collectFontMsdfPair", () => {
  it("loads JSON and PNG chunks only when both exist", async () => {
    const pairs = await collectFontMsdfPair(
      [
        {
          guid: "font-1",
          path: "assets/Display.font.hasset",
          type: "Font",
        },
        {
          guid: "font-2",
          path: "assets/Body.font.hasset",
          type: "Font",
        },
      ],
      ["font-1", "font-2"],
      async (path, chunkId) => {
        if (path.includes("Display") && chunkId === "msdf-atlas") {
          return new Uint8Array([1, 2]);
        }
        if (path.includes("Display") && chunkId === "msdf-atlas-png") {
          return new Uint8Array([3, 4]);
        }
        if (path.includes("Body") && chunkId === "msdf-atlas") {
          return new Uint8Array([9]);
        }
        return null;
      },
    );
    expect([...pairs.keys()]).toEqual(["font-1"]);
    expect(pairs.get("font-1")?.json).toEqual(new Uint8Array([1, 2]));
    expect(pairs.get("font-1")?.png).toEqual(new Uint8Array([3, 4]));
  });
});

describe("collectFontCssStacks", () => {
  it("compiles the project default stack and per-Font stacks from payloads", () => {
    const stacks = collectFontCssStacks(
      [
        {
          guid: "display",
          path: "assets/Display.font.hasset",
          type: "Font",
          payload: { family: "Display", fallbackGuids: ["body"] },
        },
        {
          guid: "body",
          path: "assets/Body.font.hasset",
          type: "Font",
          payload: { family: "Body" },
        },
        {
          guid: "tex-1",
          path: "assets/Icon.texture.hasset",
          type: "Texture",
          payload: {},
        },
      ],
      { defaultFontGuid: "body", globalFallback: "sans-serif" },
    );
    expect(stacks.fontCssStack).toBe('"Body", sans-serif');
    expect(stacks.fontCssStackByGuid.get("display")).toBe(
      '"Display", "Body", sans-serif',
    );
    expect(stacks.fontCssStackByGuid.has("tex-1")).toBe(false);
  });
});

describe("font MSDF representation flags", () => {
  it("reads JSON and PNG flags independently", () => {
    const payload = {
      representations: { msdfJson: true, msdfPng: false },
    };
    expect(fontAssetHasMsdfJson(payload)).toBe(true);
    expect(fontAssetHasMsdfPng(payload)).toBe(false);
  });
});
