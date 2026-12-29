import { afterEach, describe, expect, it, vi } from "vitest";
import { bytesToBase64 } from "./bytes-to-base64";
import { encodeFoliageBase64, encodeFoliageChunk } from "./foliage";
import { encodeLandscapeBase64, encodeLandscapeChunk } from "./landscape";
import { createSeededRng } from "./math-rng";

/** Foliage's and Landscape's own copy, before they shared one. */
function before(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x8000) parts.push(String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x8000, bytes.length))));
  return btoa(parts.join(""));
}

const random = createSeededRng(5);
/** Random bytes that start inside a larger buffer, as a chunk read out of a file does. */
function randomBytes(length: number): Uint8Array {
  const backing = new Uint8Array(length + 7);
  for (let index = 0; index < backing.length; index += 1) backing[index] = random.next() & 255;
  return backing.subarray(3, 3 + length);
}
const samples = [0, 1, 2, 3, 100, 0x7fff, 0x8000, 0x8001, 0x18005].map(randomBytes);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("bytes to base64", () => {
  it("writes the same text under Node and in a browser as each copy did", async () => {
    vi.stubGlobal("Buffer", undefined);
    vi.resetModules();
    const browser = await import("./bytes-to-base64");
    expect(browser.bytesToBase64).not.toBe(bytesToBase64);
    for (const bytes of samples) {
      const expected = before(bytes);
      expect(bytesToBase64(bytes)).toBe(expected);
      expect(browser.bytesToBase64(bytes)).toBe(expected);
    }
  });

  it("stores Foliage and Landscape as before", () => {
    const transforms = Float32Array.from({ length: 160 }, () => random.nextFloat());
    expect(encodeFoliageBase64([{ transforms }])).toBe(before(encodeFoliageChunk([{ transforms }])));
    const field = { subdivisions: 4, heights: Float32Array.from({ length: 25 }, () => random.nextFloat() * 100), weights: new Uint8Array(100).fill(64) };
    expect(encodeLandscapeBase64(field)).toBe(before(encodeLandscapeChunk(field)));
  });
});
