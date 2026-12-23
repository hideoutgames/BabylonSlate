import { expect, test } from "@playwright/test";
import type { runContextRestoreProof } from "../apps/editor/src/testing/context-restore-proof";
import { encodeRgbaPng } from "../packages/render/src/png-encode";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Proof = typeof runContextRestoreProof;

/** Pixels with a channel more than `tolerance` apart, and the first few of them. */
function differences(a: number[], b: number[], width: number, tolerance: number) {
  const first: string[] = [];
  let count = 0;
  for (let pixel = 0; pixel < a.length / 4; pixel += 1) {
    let same = true;
    for (let channel = 0; channel < 4; channel += 1) if (Math.abs(a[pixel * 4 + channel]! - b[pixel * 4 + channel]!) > tolerance) same = false;
    if (same) continue;
    count += 1;
    if (first.length < 8) first.push(`(${pixel % width}, ${Math.floor(pixel / width)}): ${a.slice(pixel * 4, pixel * 4 + 4)} vs ${b.slice(pixel * 4, pixel * 4 + 4)}`);
  }
  return { count, first };
}

/** What each world shows that a restored context does not bring back by itself. */
const SUBJECTS: ReadonlyArray<[Parameters<Proof>[0], string]> = [
  ["effects", "ambient occlusion, bloom and reflections"],
  ["decals", "Decals"],
  ["sky", "the light of a Skybox"],
  ["probe", "a Reflection Probe's capture"],
  ["localShadows", "the shadows of still spot and point lights"],
  ["mirror", "a still Mirror"],
  ["water", "still water's planar reflection"],
  ["captures", "manual Render Target Captures"],
  ["hud", "a batched Scene Layer"],
  ["worldLayer", "a World Layer Component with Manual Redraw"],
];

for (const [subject, title] of SUBJECTS) {
  test(`a restored graphics context draws ${title} as before`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      // An object of the lost context bound again, or a draw without what it needs.
      if (["error", "warning"].includes(message.type()) && /INVALID_|does not belong|ERROR: 0:|fatal error|failed/i.test(message.text())) errors.push(message.text());
    });
    await page.goto("/?test=1&contextRestoreProof=1");
    await page.waitForFunction(() => typeof (window as unknown as { __contextRestoreProof?: unknown }).__contextRestoreProof === "function");
    const result = await page.evaluate((subject) => (window as unknown as { __contextRestoreProof: Proof }).__contextRestoreProof(subject), subject);
    for (const name of ["before", "after", "without"] as const) {
      await testInfo.attach(`${subject}-${name}.png`, {
        body: Buffer.from(encodeRgbaPng(result.width, result.height, new Uint8Array(result[name]))), contentType: "image/png",
      });
    }
    expect(differences(result.before, result.after, result.width, 1)).toEqual({ count: 0, first: [] });
    // The world shows what the test is about: without it, much of the image is another.
    expect(differences(result.before, result.without, result.width, 8).count).toBeGreaterThan(400);
    expect(errors).toEqual([]);
  });
}
