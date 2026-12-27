import { expect, test, type CDPSession, type Page } from "@playwright/test";
import { canLoseReleases } from "./lost-releases";
import { openMainScene, openTestProject } from "./open-test-project";

type Point = { x: number; y: number; id: number };

/** How far the stick's knob sits from the middle of its base, in pixels. */
const knobOffset = (page: Page) => page.getByTestId("viewport-joystick").evaluate((base) => {
  const outer = base.getBoundingClientRect(), knob = base.firstElementChild!.getBoundingClientRect();
  return Math.round(Math.hypot(knob.x + knob.width / 2 - outer.x - outer.width / 2, knob.y + knob.height / 2 - outer.y - outer.height / 2));
});

test("@ipad the viewport joystick springs back however its touch ends, and answers the next one", async ({ page }) => {
  test.setTimeout(120_000);
  const loseReleases = await canLoseReleases(page);
  await openTestProject(page);
  await openMainScene(page);
  const session: CDPSession = await page.context().newCDPSession(page);
  /** An end lists the fingers it lifts, or none for all of them. */
  const touch = (type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel", ...touchPoints: Point[]) =>
    session.send("Input.dispatchTouchEvent", { type, touchPoints });
  const box = (await page.getByTestId("viewport-joystick").boundingBox())!;
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const stick = (id: number, dx = 30): Point => ({ x: center.x + dx, y: center.y, id });
  const viewport = (id: number): Point => ({ x: center.x + 400, y: center.y - 250, id });
  const hold = async (point = stick(1)) => {
    await touch("touchStart", point);
    await expect.poll(() => knobOffset(page)).toBeGreaterThan(10);
  };
  const centred = async (why: string) => { await expect.poll(() => knobOffset(page), { message: why }).toBe(0); };

  await test.step("a lift, on the stick, off it and past the window's edge", async () => {
    await hold(); await touch("touchEnd"); await centred("lifted on the stick");
    await hold(); await touch("touchMove", viewport(1)); await touch("touchEnd"); await centred("lifted over the viewport");
    await hold(); await touch("touchMove", { x: -40, y: center.y, id: 1 }); await touch("touchEnd"); await centred("lifted outside the window");
    await hold(); await touch("touchCancel"); await centred("cancelled");
  });

  await test.step("a release the page never hears of", async () => {
    await loseReleases(true);
    await hold(); await touch("touchEnd");
    expect(await knobOffset(page)).toBeGreaterThan(10);
    await loseReleases(false);
    // The next touch anywhere shows that the first is over. It drags, since a finger held still opens the viewport's menu.
    await touch("touchStart", viewport(2)); await touch("touchMove", { ...viewport(2), x: center.x + 300 }); await centred("a new touch elsewhere"); await touch("touchEnd");
    await loseReleases(true);
    await hold(); await touch("touchEnd");
    await loseReleases(false);
    await touch("touchStart", stick(2, -30));
    await touch("touchEnd"); await centred("a new touch on the stick, lifted");
    await hold();
    await page.evaluate(() => window.dispatchEvent(new Event("blur"))); await centred("the window lost focus");
    await touch("touchEnd");
  });

  await test.step("a second finger, on the stick and elsewhere", async () => {
    await hold(); await touch("touchStart", stick(1), stick(2, -30)); await touch("touchEnd", stick(2, -30));
    expect(await knobOffset(page)).toBeGreaterThan(10);
    await touch("touchEnd", stick(1)); await centred("the first finger lifted last");
    await hold(); await touch("touchStart", stick(1), stick(2, -30)); await touch("touchEnd", stick(1)); await centred("the first finger lifted first");
    await touch("touchEnd", stick(2, -30));
    await hold(); await touch("touchStart", stick(1), viewport(2)); await touch("touchMove", stick(1), { ...viewport(2), x: center.x + 300 });
    await touch("touchEnd", stick(1)); await centred("the stick's finger lifted while another drags the viewport");
    await touch("touchEnd", { ...viewport(2), x: center.x + 300 });
  });

  await test.step("another element takes the capture, or the stick moves in the page", async () => {
    await hold();
    await page.evaluate(() => {
      window.addEventListener("pointermove", (event) => document.body.setPointerCapture(event.pointerId), { capture: true, once: true });
    });
    await touch("touchMove", stick(1, 20)); await touch("touchMove", stick(1, 25)); await centred("capture taken");
    await touch("touchEnd");
    await hold();
    await page.getByTestId("viewport-joystick").evaluate((base) => {
      const place = base.parentElement!;
      place.remove(); document.body.append(place);
    });
    await touch("touchMove", stick(1, 20)); await touch("touchEnd"); await centred("moved in the page");
  });
  await session.detach();
});
