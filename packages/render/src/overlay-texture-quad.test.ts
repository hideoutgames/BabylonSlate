import { describe, expect, it } from "vitest";
import { overlayTextureSize } from "./overlay-texture-quad";

function pngIhdr(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0, 0, 0, 13], 8);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

describe("overlayTextureSize", () => {
  it("is the authored Texture's pixels in layer units (one design pixel per texel), not LOD GPU bytes", () => {
    const size = overlayTextureSize(
      "tex-1",
      new Map([["tex-1", pngIhdr(512, 256)]]),
      new Map([["tex-1", { width: 1024, height: 512 }]]),
    );
    expect(size).toEqual({ width: 1024, height: 512 });
  });

  it("falls back to sniffed GPU bytes only when authored size is missing", () => {
    const size = overlayTextureSize("tex-1", new Map([["tex-1", pngIhdr(64, 32)]]));
    expect(size).toEqual({ width: 64, height: 32 });
  });

  it("draws the 100-pixel surface square without a known image", () => {
    expect(overlayTextureSize(null, undefined)).toEqual({ width: 100, height: 100 });
  });
});
