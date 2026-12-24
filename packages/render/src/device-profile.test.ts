import { expect, it } from "vitest";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { deviceProfile, deviceTextureLimits, isTileBasedGpu } from "./device-profile";

const IPAD = { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0.1 Safari/605.1.15", maxTouchPoints: 5 };
const MAC = { ...IPAD, maxTouchPoints: 0 };

it("lowers a texture budget above a phone or tablet's ceiling, and reports it", () => {
  const ceiling = deviceProfile(IPAD).textureByteCeiling;
  expect(ceiling).toBeLessThan(deviceProfile(MAC).textureByteCeiling);
  expect(deviceTextureLimits(ceiling, IPAD)).toEqual([]);
  expect(deviceTextureLimits(ceiling + 1, IPAD)).toEqual([expect.stringContaining("on this device class")]);
  expect(deviceTextureLimits(ceiling + 1, MAC)).toEqual([]);
});

// The shadow atlas's ceiling on a phone: shadow-admission-plan.test.ts and shadow-controller.test.ts.
it("keeps a phone or tablet's texture ceiling", () => {
  expect(deviceProfile(IPAD).textureByteCeiling).toBe(768 * 1024 * 1024);
});

it("classes a navigator's user agent once, and another navigator's afresh", () => {
  let reads = 0;
  const counted = { get userAgent() { reads += 1; return IPAD.userAgent; }, maxTouchPoints: 5 };
  expect(deviceProfile(counted).mobile).toBe(true);
  expect(deviceProfile(counted).mobile).toBe(true);
  expect(reads).toBe(1);
  expect(deviceProfile(MAC).mobile).toBe(false);
  expect(deviceProfile(counted).mobile).toBe(true);
  expect(reads).toBe(2);
});

it("tells a tile-based GPU by its textures where the user agent says a computer, and never software GL for one", () => {
  const engine = (astc: object | null, renderer: string) => ({ getCaps: () => ({ astc }), getGlInfo: () => ({ renderer }) }) as unknown as AbstractEngine;
  expect(isTileBasedGpu(engine({}, "ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)"))).toBe(true);
  expect(isTileBasedGpu(engine(null, "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)"))).toBe(false);
  expect(isTileBasedGpu(engine({}, "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)"))).toBe(false);
});
