import { describe, expect, it } from "vitest";
import type { HassetHeader } from "./hasset";
import { shippedTextureSizes } from "./shipped-texture-size";

const PIXELS = { id: "pixels", kind: "pixels", sha256: "p" };
const texture = (guid: string, payload: Record<string, unknown>, chunks: Array<{ id: string; sha256: string }> = [PIXELS], type = "Texture") =>
  ({ header: { guid, type, payload: { width: 300, height: 100, ...payload }, chunks } as unknown as HassetHeader });
/** A Texture encoded at `width` by `height`, as its commit recorded it. */
const encoded = (guid: string, width: number, height: number, payload: Record<string, unknown> = {}, sha256 = "a") =>
  texture(guid, { ktx2ChunkId: "ktx2:1", ktx2Sha256: "a", ktx2Width: width, ktx2Height: height, ...payload }, [PIXELS, { id: "ktx2:1", sha256 }]);

describe("shippedTextureSizes", () => {
  it("gives each Texture's size in a packed game", () => {
    const whole = { width: 300, height: 100 };
    const sizes = shippedTextureSizes([
      encoded("encoded", 300, 100),
      encoded("halved", 152, 52, { downsample: 2 }),
      // Its encode failed or is still to come: a game ships the image as it was imported.
      texture("failed", { downsample: 2, compressionState: "failed" }),
      // Its record describes an encode that was replaced, by one of the size its Downsample asks for.
      encoded("replaced", 64, 64, { downsample: 2 }, "b"),
      // Pixel Art and Color Grading ship their own pixels, whatever was encoded, and so does a Particle Texture whose encode is another Usage's.
      encoded("pixels", 152, 52, { usage: "pixelArt", downsample: 2 }),
      encoded("grading", 64, 16, { usage: "colorGrading" }),
      encoded("particle", 150, 50, { usage: "particle", downsample: 2 }),
      encoded("particle aligned", 152, 52, { usage: "particle", downsample: 2 }),
      texture("unsized", { width: undefined }),
      texture("empty", {}, []),
      texture("material", {}, [PIXELS], "Material"),
    ]);
    expect(Object.fromEntries(sizes)).toEqual({
      encoded: whole, halved: { width: 152, height: 52 }, failed: whole, replaced: { width: 150, height: 50 },
      pixels: whole, grading: whole, particle: whole, "particle aligned": { width: 152, height: 52 },
    });
  });
});
