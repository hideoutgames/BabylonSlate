import { expect, test, type Page } from "@playwright/test";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  identitySerializedTransform,
  type SerializedScene,
} from "../packages/core/src/index";
import { IPAD_TEST_TAG } from "./ipad-tag";
import { openMainScene, openTestProject } from "./open-test-project";

/** Two boxes either side of the view centre: a pick that samples the centre pixel hits neither. */
function offCentreBoxes(): SerializedScene {
  const base = createDefaultScene();
  const sun = base.actors.find((actor) =>
    actor.components.some((component) => component.classId === "LightComponent"),
  );
  const box = (id: string, name: string, x: number) =>
    createActor(id, name, {
      transform: { ...identitySerializedTransform(), position: [x, 0, 0] },
      components: [createMeshComponent(`${id}-mesh`, "box")],
    });
  return {
    ...base,
    actors: [...(sun ? [sun] : []), box("left-box", "Left Box", -300), box("right-box", "Right Box", 300)],
  };
}

/** Where an actor's mesh sits in the viewport canvas, as fractions of its width and height. */
async function actorCanvasFraction(page: Page, actorId: string) {
  return page.evaluate(
    (id) =>
      (
        globalThis as unknown as {
          __hapticViewportTest: {
            actorCanvasFraction: (actorId: string) => { x: number; y: number } | null;
          };
        }
      ).__hapticViewportTest.actorCanvasFraction(id),
    actorId,
  );
}

async function tap(page: Page, touch: boolean, point: { x: number; y: number }) {
  if (!touch) {
    await page.mouse.click(point.x, point.y);
    return;
  }
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();
}

/** Opens the main Scene with the two boxes and returns their Outliner rows. */
async function openOffCentreBoxes(page: Page) {
  await openTestProject(page);
  await openMainScene(page);
  await page.evaluate(
    (scene) =>
      (
        globalThis as unknown as {
          __hapticTest: { setActiveSceneContent: (scene: SerializedScene) => Promise<boolean> };
        }
      ).__hapticTest.setActiveSceneContent(scene),
    offCentreBoxes(),
  );
  const rows = {
    "left-box": page.getByTestId("tree-row-actor:left-box"),
    "right-box": page.getByTestId("tree-row-actor:right-box"),
  };
  await expect(rows["left-box"]).toBeVisible();
  await expect(rows["right-box"]).toBeVisible();
  return rows;
}

async function tapActor(page: Page, touch: boolean, actorId: string) {
  const box = (await page.getByTestId("viewport-canvas").boundingBox())!;
  // Mesh sync trails the document change, so wait for the actor to be placed.
  await expect.poll(() => actorCanvasFraction(page, actorId)).not.toBeNull();
  const at = (await actorCanvasFraction(page, actorId))!;
  expect(Math.abs(at.x - 0.5), `${actorId} must sit clear of the view centre`).toBeGreaterThan(0.1);
  await tap(page, touch, { x: box.x + at.x * box.width, y: box.y + at.y * box.height });
}

test("a viewport tap selects the actor under it, not the one at the view centre", { tag: IPAD_TEST_TAG }, async ({
  page,
  isMobile,
}) => {
  test.setTimeout(120_000);
  const rows = await openOffCentreBoxes(page);
  const box = (await page.getByTestId("viewport-canvas").boundingBox())!;
  // The sole Scene viewport shows the Engine canvas itself over its view canvas;
  // taps still reach the view canvas, so pick coordinates are unchanged.
  await expect.poll(() => page.evaluate(() => (
    globalThis as unknown as {
      __hapticViewportTest: { renderingBaseline: () => { render?: { presentation?: { direct?: boolean } } } | null };
    }
  ).__hapticViewportTest.renderingBaseline()?.render?.presentation?.direct)).toBe(true);
  const shown = (await page.getByTestId("project-engine-canvas").boundingBox())!;
  for (const key of ["x", "y", "width", "height"] as const) expect(Math.abs(shown[key] - box[key])).toBeLessThan(1);
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.getAttribute("data-testid"), {
    x: box.x + box.width / 2, y: box.y + box.height / 2,
  })).toBe("viewport-canvas");
  for (const [tapped, other] of [["left-box", "right-box"], ["right-box", "left-box"]] as const) {
    await tapActor(page, isMobile, tapped);
    await expect(rows[tapped]).toHaveAttribute("aria-selected", "true");
    await expect(rows[other]).toHaveAttribute("aria-selected", "false");
  }
});

test("Duplicate, Delete and Undo act on an actor tapped in the viewport", { tag: IPAD_TEST_TAG }, async ({ page, isMobile }) => {
  test.setTimeout(120_000);
  const rows = await openOffCentreBoxes(page);
  const actors = page.getByTestId("scene-outliner-panel").getByRole("treeitem");
  const count = await actors.count();
  // The iPad project's user agent takes Command as Mod on every host.
  const mod = isMobile ? "Meta" : "ControlOrMeta";
  const select = async () => {
    await tapActor(page, isMobile, "left-box");
    await expect(rows["left-box"]).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("viewport-canvas")).toBeFocused();
  };

  await select();
  await page.keyboard.press(`${mod}+d`);
  await expect(actors).toHaveCount(count + 1);
  await page.keyboard.press(`${mod}+z`);
  await expect(actors).toHaveCount(count);

  // Undo took the copy, which was the selection, away.
  await select();
  await page.keyboard.press("Delete");
  await expect(rows["left-box"]).toHaveCount(0);
  await expect(actors).toHaveCount(count - 1);
  await page.keyboard.press(`${mod}+z`);
  await expect(rows["left-box"]).toBeVisible();
});
