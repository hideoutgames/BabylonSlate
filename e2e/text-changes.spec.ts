import { expect, test } from "@playwright/test";
import type { runTextChangesProof } from "../apps/editor/src/testing/text-changes-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

test("a text or number a game changes in every frame shows at once, each letter where one made anew puts it: text, font, size, colour, wrap width and language, at two output scales and while the scale changes", async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?test=1&textChangesProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __textChangesProof?: unknown }).__textChangesProof === "function");
  const { kept, full, anew } = await page.evaluate(() => (window as unknown as { __textChangesProof: typeof runTextChangesProof }).__textChangesProof());
  expect(errors).toEqual([]);
  expect(kept).toHaveLength(74);
  const named = ({ output, frame }: (typeof kept)[number]) => `${output}, frame ${frame}`;
  expect(full.map(named)).toEqual(kept.map(named));
  expect(anew.map(named)).toEqual(kept.map(named));
  expect(kept.filter(({ picture }, index) => picture !== full[index]!.picture).map(named)).toEqual([]);
  expect(kept.flatMap((frame, index) => Object.keys(frame.letters).filter((text) => frame.letters[text] !== anew[index]!.letters[text]).map((text) => `${named(frame)}: ${text}`))).toEqual([]);
  // A rewritten text needs no frame more than its own.
  expect(kept.filter(({ unsettled }) => unsettled).map(named)).toEqual([]);
  // Every frame of a play is another picture, so each change shows.
  expect(new Set(kept.map(({ output, picture }) => `${output}: ${picture}`)).size).toBe(74);
  // "Font changes" in the font that loads before the ninth frame: in its fallback until then, in itself from then on.
  for (const output of ["1x", "2x"]) {
    const width = (frame: number) => kept.find((entry) => entry.output === output && entry.frame === frame)!.fontWidth;
    expect(width(6)).toBe(width(7));
    expect(width(10)).not.toBe(width(7));
    expect(width(10)).toBe(width(11));
  }
});
