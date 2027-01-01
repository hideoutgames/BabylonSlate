import { describe, expect, it } from "vitest";
import type { HassetHeader } from "./hasset";
import { shippedTextureSizes } from "./shipped-texture-size";

const texture = (guid: string, payload: Record<string, unknown>, chunks: Array<{ id: string; sha256: string }> = [], type = "Texture") =>
  ({ header: { guid, type, payload: { width: 300, height: 100, ...payload }, chunks } as unknown as HassetHeader });
/** A Texture encoded at `width` by `height`, as its commit recorded it. */
const encoded = (guid: string, width: number, height: number, payload: Record<string, unknown> = {}, sha256 = "a") =>
  texture(guid, { ktx2ChunkId: "ktx2:1", ktx2Sha256: "a", ktx2Width: width, ktx2Height: height, ...payload }, [{ id: "ktx2:1", sha256 }]);

describe("shippedTextureSizes", () => {
  it("gives each Texture's size in a packed game", () => {
    const sizes = shippedTextureSizes([
      encoded("encoded", 300, 100),
      encoded("halved", 152, 52, { downsample: 2 }),
      texture("waiting", { downsample: 2 }),
      // Its record describes an encode that was replaced.
      encoded("replaced", 64, 64, {}, "b"),
      // Pixel Art and Color Grading ship their own pixels, whatever was encoded.
      encoded("pixels", 152, 52, { usage: "pixelArt", downsample: 2 }),
      encoded("grading", 64, 16, { usage: "colorGrading" }),
      texture("unsized", { width: undefined }),
      texture("material", {}, [], "Material"),
    ]);
    expect(Object.fromEntries(sizes)).toEqual({
      encoded: { width: 300, height: 100 }, halved: { width: 152, height: 52 }, waiting: { width: 150, height: 50 },
      replaced: { width: 300, height: 100 }, pixels: { width: 300, height: 100 }, grading: { width: 300, height: 100 },
    });
  });
});
