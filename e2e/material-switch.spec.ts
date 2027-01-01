import { expect, test } from "@playwright/test";
import type { runMaterialSwitchProof } from "../apps/editor/src/testing/material-switch-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

test("a quality change while the game runs shows every Material in every frame, and an Instance's Static Switch draws its branch", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await page.goto("/?test=1&materialSwitchProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __materialSwitchProof?: unknown }).__materialSwitchProof === "function");
  const result = await page.evaluate(() => (window as unknown as { __materialSwitchProof: typeof runMaterialSwitchProof }).__materialSwitchProof());
  await testInfo.attach("material-switch-proof", { body: JSON.stringify(result), contentType: "application/json" });
  const { frames, before } = result, shown = frames.map((frame) => frame.shown), told = JSON.stringify(shown);
  expect(before).toBe("LLLLLLL");
  // No frame is left out, and none shows a plane, or the pass over them all, in anything but one of the two levels.
  expect(frames.filter((frame) => !frame.rendered)).toEqual([]);
  expect(shown.filter((planes) => !/^[LH]{7}$/.test(planes)), told).toEqual([]);
  // While the next level compiles, everything keeps the one before.
  expect(new Set(shown.slice(0, result.heldFrames)), told).toEqual(new Set(["LLLLLLL"]));
  // Then each goes over once, and none goes back.
  for (let plane = 0; plane < 7; plane++) expect(shown.map((planes) => planes[plane]).join(""), told).toMatch(/^L+H+$/);
  // A frame has room for one build of a mesh's Material. The Decal asks for its own once one is ready.
  expect(Math.max(...frames.map((frame) => frame.builds))).toBe(1);
  expect(frames.reduce((sum, frame) => sum + frame.builds, 0)).toBe(4);

  // The switch's own 0.5 is a number, as a Float wired in would be: half the light, which is encoded as
  // 186 to 188. Taken for a picked color it would be 128.
  for (const byte of result.dry.color) expect(Math.abs(byte - 187)).toBeLessThanOrEqual(1);
  expect(result.wet.color).toEqual([0, 255, 0]);
  expect(result.wet.programs).toBeGreaterThan(0);
  // Another Instance of the same choice draws with the same program, in a color of its own.
  expect(result.wetBlue.color).toEqual([0, 0, 255]);
  expect(result.wetBlue.programs).toBe(0);
});
