import { expect, test } from "@playwright/test";
import type { runSceneLayerChangesProof } from "../apps/editor/src/testing/scene-layer-changes-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

test("a Scene Layer shows every change in the next frame, as if nothing of the last one were kept: focus, values, sizes, widgets, layers, quality and a lost context", async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?test=1&sceneLayerChangesProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __sceneLayerChangesProof?: unknown }).__sceneLayerChangesProof === "function");
  const { kept, anew } = await page.evaluate(() => (window as unknown as { __sceneLayerChangesProof: typeof runSceneLayerChangesProof }).__sceneLayerChangesProof());
  expect(errors).toEqual([]);
  expect(kept.length).toBeGreaterThan(200);
  const named = ({ change, after }: (typeof kept)[number]) => `${change}, frame ${after}`;
  expect(kept.map(named)).toEqual(anew.map(named));
  // None was read while a program still linked, which would compare how far the driver was.
  expect([...kept, ...anew].filter(({ unsettled }) => unsettled).map(named)).toEqual([]);
  expect(kept.filter(({ digest }, index) => digest !== anew[index]!.digest).map(named)).toEqual([]);
  // Only what has the world or a layer prepared again may take more than a frame to show.
  const waited = [...new Set(kept.filter((frame) => frame.waited).map(({ change }) => change))];
  for (const change of waited) expect(change).toMatch(/window|higher than wide|as it was|quality|a blur comes|a layer .*comes|layer in the world|shows on the screen|graphics context/);
  // And every change shows: its last frame is another picture than the last of the change before.
  const last = kept.filter((_, index) => kept[index + 1]?.after !== kept[index]!.after + 1);
  expect(last.filter(({ digest }, index) => index > 0 && digest === last[index - 1]!.digest).map(({ change }) => change)).toEqual(["the graphics context is lost and back"]);
});
