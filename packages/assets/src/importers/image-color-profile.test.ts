import { describe, expect, it } from "vitest";
import { withoutColorProfile } from "./image-color-profile";

const ascii = (text: string) => Array.from(text, (character) => character.charCodeAt(0));
const u32 = (value: number) => [value >>> 24, (value >> 16) & 255, (value >> 8) & 255, value & 255];

describe("an image without its color profile", () => {
  const png = (...types: string[]) => Uint8Array.from([0x89, ...ascii("PNG\r\n\x1a\n"), ...types.flatMap((type) => [...u32(3), ...ascii(type), 1, 2, 3, 9, 9, 9, 9])]);
  const segment = (marker: number, body: number[]) => [0xff, marker, 0, body.length + 2, ...body];
  const jpeg = (...profile: number[][]) => Uint8Array.from([0xff, 0xd8, ...segment(0xe0, ascii("JFIF\0")), ...profile.flat(), ...segment(0xda, [1]), 0xff, 0xe2, 0, 9, 7]);
  // An odd chunk is padded to an even length.
  const riff = (type: string, body: number[]) => [...ascii(type), body.length, 0, 0, 0, ...body, ...(body.length % 2 ? [0] : [])];
  const webp = (flags: number, ...chunks: number[][]) => {
    const body = [...ascii("WEBP"), ...riff("VP8X", [flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]), ...chunks.flat()];
    return Uint8Array.from([...ascii("RIFF"), body.length, 0, 0, 0, ...body]);
  };
  const pixels = riff("VP8L", [0x2f, 1, 2]);

  it.each([
    ["PNG", png("IHDR", "gAMA", "cHRM", "sRGB", "iCCP", "cICP", "PLTE", "IDAT", "IEND"), png("IHDR", "sRGB", "PLTE", "IDAT", "IEND")],
    ["JPEG", jpeg(segment(0xe2, ascii("ICC_PROFILE\0abc")), segment(0xe2, ascii("MPF\0"))), jpeg(segment(0xe2, ascii("MPF\0")))],
    ["WebP", webp(0x30, riff("ICCP", [1, 2, 3]), pixels), webp(0x10, pixels)],
  ])("drops the profile of a %s and keeps the rest", (_, profiled, plain) => {
    expect([...withoutColorProfile(profiled)]).toEqual([...plain]);
    // Nothing to drop: the very bytes, which the Model's file shares.
    expect(withoutColorProfile(plain)).toBe(plain);
  });

  it("leaves bytes it does not know, or that end early, alone", () => {
    for (const bytes of [new Uint8Array(0), Uint8Array.from([1, 2, 3]), png("IHDR", "gAMA").slice(0, -6).fill(0, 0, 0)]) {
      expect(() => withoutColorProfile(bytes)).not.toThrow();
    }
  });
});
