import { expect, test } from "@playwright/test";
import { IPAD_TEST_TAG } from "./ipad-tag";

test(
  "a second finger puts a dragged curve key back and zooms, and the next drag works",
  { tag: IPAD_TEST_TAG },
  async ({ page, hasTouch }) => {
    test.skip(!hasTouch, "Fingers need a touch screen.");
    await page.goto("/?test=1&gallery=1");
    await expect(page.locator(".haptic-loading")).toHaveCount(0, { timeout: 30_000 });
    // The green channel of the middle key; the first and last keys tell how far the view is zoomed.
    const key = (index: number) => page.getByTestId(`gallery-curve-window-editor-key-${index}-y`);
    const at = async (index: number) => {
      const box = (await key(index).boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const span = async () => (await at(2)).x - (await at(0)).x;
    await key(1).evaluate((element) => element.scrollIntoView({ block: "center" }));

    const session = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...points: { x: number; y: number }[]) =>
      session.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((point, id) => ({ ...point, id })) });
    const rest = await at(1);
    const width = await span();
    const dragged = { x: rest.x + 60, y: rest.y + 40 };
    const second = { x: rest.x + 160, y: rest.y + 40 };

    await touch("touchStart", rest);
    await touch("touchMove", { x: rest.x + 30, y: rest.y + 20 });
    await touch("touchMove", dragged);
    await expect.poll(async () => Math.round((await at(1)).x - rest.x)).toBeGreaterThan(40);

    // The key goes back where it was, with the view as it was.
    await touch("touchStart", dragged, second);
    await expect.poll(async () => Math.round((await at(1)).x - rest.x)).toBe(0);
    expect(Math.round((await span()) - width)).toBe(0);
    // Half as far apart: half the width, with every key still in view.
    await touch("touchMove", { x: dragged.x + 25, y: dragged.y }, { x: second.x - 25, y: second.y });
    await expect.poll(async () => Math.round(((await span()) / width) * 10) / 10).toBe(0.5);
    await touch("touchEnd");

    await page.getByTestId("gallery-curve-window").getByRole("button", { name: "Fit" }).click();
    await expect.poll(async () => Math.round((await at(1)).x - rest.x)).toBe(0);
    await touch("touchStart", rest);
    await touch("touchMove", { x: rest.x + 30, y: rest.y + 20 });
    await touch("touchMove", dragged);
    await touch("touchEnd");
    await expect.poll(async () => Math.round((await at(1)).x - rest.x)).toBeGreaterThan(40);
  },
);

test(
  "a tap on a searchable menu leaves its search unfocused, where the keyboard would cover the rows",
  { tag: IPAD_TEST_TAG },
  async ({ page, hasTouch }) => {
    test.skip(!hasTouch, "Taps need a touch screen.");
    await page.goto("/?test=1&gallery=1");
    await expect(page.locator(".haptic-loading")).toHaveCount(0, { timeout: 30_000 });
    await page.getByRole("button", { name: "Open search dropdown" }).tap();
    const query = page.getByTestId("gallery-search-dropdown-query");
    await expect(query).toBeVisible();
    // The menu moves focus into itself a moment after it opens.
    await expect(page.getByTestId("gallery-search-dropdown")).toBeFocused();
    await expect(query).not.toBeFocused();
    await query.tap();
    await query.fill("tile 1");
    await query.press("Enter");
    await expect(query).toHaveCount(0);
  },
);
