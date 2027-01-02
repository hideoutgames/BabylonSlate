import { expect, test } from "@playwright/test";
import type { runTextChangesProof } from "../apps/editor/src/testing/text-changes-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

test("a text or number a game changes in every frame shows at once, each letter where one made anew puts it: text, font, size, colour, wrap width and language, at two output scales", async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?test=1&textChangesProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __textChangesProof?: unknown }).__textChangesProof === "function");
  const { rewritten, anew } = await page.evaluate(() => (window as unknown as { __textChangesProof: typeof runTextChangesProof }).__textChangesProof());
  expect(errors).toEqual([]);
  expect(rewritten).toHaveLength(48);
  const named = ({ scale, frame }: (typeof rewritten)[number]) => `${scale}x, frame ${frame}`;
  expect(rewritten.map(named)).toEqual(anew.map(named));
  expect(rewritten.filter(({ picture }, index) => picture !== anew[index]!.picture).map(named)).toEqual([]);
  expect(rewritten.filter(({ letters }, index) => letters !== anew[index]!.letters).map(named)).toEqual([]);
  // A rewritten text needs no frame more than its own.
  expect(rewritten.filter(({ unsettled }) => unsettled).map(named)).toEqual([]);
  // Every frame is another picture, so each change shows.
  expect(new Set(rewritten.map(({ picture }) => picture)).size).toBe(48);
  // "Font changes" in the font that loads before the ninth frame: in its fallback until then, in itself from then on.
  for (const scale of [1, 2]) {
    const width = (frame: number) => rewritten.find((entry) => entry.scale === scale && entry.frame === frame)!.fontWidth;
    expect(width(6)).toBe(width(7));
    expect(width(10)).not.toBe(width(7));
    expect(width(10)).toBe(width(11));
  }
});
