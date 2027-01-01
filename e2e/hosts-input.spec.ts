import { expect, test } from "@playwright/test";
import { createActor } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent, type GameHost } from "./four-hosts";

const JUMP = "10000000-0000-4000-8000-000000000001", MOVE = "10000000-0000-4000-8000-000000000003";

/** Each tick says what the game reads of every device. */
const READ = `
const round = (value) => Math.round(value * 100) / 100, jump = { Name: "Jump", Asset: "${JUMP}" }, move = { Name: "Move", Asset: "${MOVE}" };
const watched = ["KeyW", "KeyJ", "ShiftLeft", "Space", "Tab", "ArrowDown", "F5", "Slash", "MouseLeft", "MouseRight", "MouseMiddle"];
while (true) {
  const keys = watched.filter((key) => ctx.isKeyDown(key)), at = ctx.getCursorPosition(), axis = ctx.getInputAxisValue(move, "2d"), touches = ctx.getTouches() ?? [];
  const pressed = (key) => ctx.getPressedKeys().includes(key);
  if (pressed("KeyL")) ctx.setMouseLock(!ctx.isMouseLocked());
  if (pressed("KeyC")) ctx.setCursorVisible(false);
  if (pressed("KeyR")) { const [binding] = ctx.inputBindings.getInputBindings(jump); say("rebound", ctx.inputBindings.setInputActionBinding(binding, "KeyJ")); say("saved", ctx.inputBindings.exportBindings().length > 0); }
  if (pressed("KeyB")) ctx.inputBindings.resetBindings();
  say("keys", keys.join("+") || "none");
  say("cursor", [Math.round(at.x), Math.round(at.y), at.pressed]);
  say("jump", ctx.isInputActionHeld(jump));
  say("move", [round(axis.x), round(axis.y)]);
  say("touches", touches.map(({ Position }) => [Math.round(Position.x), Math.round(Position.y)]));
  say("locked", ctx.isMouseLocked());
  say("touch device", ctx.isTouchDevice());
  await ctx.delayOneTick();
}`;

/** A gamepad of the test, which the game's page reads as it would a real one. */
const setPad = (host: GameHost, pad: { axes: number[]; buttons: number[] } | null) => host.evaluate((value) => {
  const state = value && { index: 0, id: "Test Pad", connected: true, mapping: "standard", timestamp: performance.now(), axes: value.axes, buttons: Array.from({ length: 17 }, (_, index) => ({ pressed: value.buttons.includes(index), touched: false, value: value.buttons.includes(index) ? 1 : 0 })) };
  Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => [state] });
}, pad);

async function drive(host: GameHost) {
  const { page, canvas, said } = host, log: string[] = [];
  const line = async (key: string, expected: string | RegExp) => {
    await expect(said(key)).toHaveText(typeof expected === "string" ? `${key}: ${expected}` : expected, { timeout: 30_000 });
    log.push(await said(key).innerText());
  };
  await line("keys", "none");
  await line("touch device", /./);
  await canvas.click({ position: { x: 300, y: 300 } });
  await line("cursor", "[300,300,false]");
  // Keys: one, several at once, and those a browser or an editor would take for itself.
  await page.keyboard.down("w");
  await line("keys", "KeyW");
  await line("move", "[0,1]");
  await page.keyboard.down("Shift");
  await line("keys", "KeyW+ShiftLeft");
  await page.keyboard.up("w");
  await page.keyboard.up("Shift");
  await line("keys", "none");
  for (const [key, name] of [["Space", "Space"], ["Tab", "Tab"], ["ArrowDown", "ArrowDown"], ["F5", "F5"], ["/", "Slash"]] as const) {
    await page.keyboard.down(key);
    await line("keys", name);
    await page.keyboard.up(key);
  }
  await page.keyboard.down("Space");
  await line("jump", "true");
  // A window that loses the keyboard lets go of what was held.
  await host.evaluate(() => window.dispatchEvent(new Event("blur")), null);
  await line("keys", "none");
  await page.keyboard.up("Space");
  // The player comes back: a window that gets the keyboard again always says so.
  await host.evaluate(() => window.dispatchEvent(new Event("focus")), null);
  // The mouse: where it is, its buttons, and hidden.
  await page.mouse.move(200, 150);
  await page.mouse.down();
  await line("cursor", "[200,150,true]");
  await line("keys", "MouseLeft");
  await page.mouse.up();
  await page.mouse.down({ button: "right" });
  await line("keys", "MouseRight");
  await page.mouse.up({ button: "right" });
  await page.keyboard.press("c", { delay: 60 });
  await expect.poll(() => canvas.evaluate((element) => getComputedStyle(element).cursor)).toBe("none");
  // Mouse lock, taken as the player clicks and given back by the game.
  await page.keyboard.press("l", { delay: 60 });
  await canvas.click({ position: { x: 300, y: 300 } });
  await line("locked", "true");
  await page.keyboard.press("l", { delay: 60 });
  await line("locked", "false");
  // A gamepad: a stick with its dead zone, a button, and gone.
  await setPad(host, { axes: [0.05, 0, 0, 0], buttons: [] });
  await line("move", "[0,0]");
  await setPad(host, { axes: [1, 0, 0, 0], buttons: [0] });
  await line("move", "[1,0]");
  await line("jump", "true");
  await setPad(host, null);
  await line("move", "[0,0]");
  await line("jump", "false");
  // Rebinding: J jumps and Space no longer does, until the reset.
  await page.keyboard.press("r", { delay: 60 });
  await line("rebound", "true");
  await line("saved", "true");
  await page.keyboard.down("j");
  await line("jump", "true");
  await page.keyboard.up("j");
  await page.keyboard.down("Space");
  await line("keys", "Space");
  await line("jump", "false");
  await page.keyboard.up("Space");
  await page.keyboard.press("b", { delay: 60 });
  await page.keyboard.down("Space");
  await line("jump", "true");
  await page.keyboard.up("Space");
  return log;
}

test("a game reads keyboard, mouse, mouse lock, gamepad and rebound keys alike in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  expectAlike(await inEveryHost(page, {
    classes: { Reader: { guid: "30000000-0000-4000-8000-000000000001", graph: onEvent("flow.event.beginPlay", READ) } },
    actors: [createActor("reader", "Reader", { classId: "Reader" })],
  }, drive));
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  test("a game hears each finger alike in Play, a Preview Build and both packages", async ({ page }) => {
    test.setTimeout(300_000);
    const session = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", points: [number, number][]) => session.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
    expectAlike(await inEveryHost(page, {
      classes: { Reader: { guid: "30000000-0000-4000-8000-000000000001", graph: onEvent("flow.event.beginPlay", READ) } },
      actors: [createActor("reader", "Reader", { classId: "Reader" })],
    }, async ({ said }) => {
      const log: string[] = [];
      const line = async (key: string, expected: string) => {
        await expect(said(key)).toHaveText(`${key}: ${expected}`, { timeout: 30_000 });
        log.push(await said(key).innerText());
      };
      await line("touches", "[]");
      await line("touch device", "true");
      await touch("touchStart", [[300, 300]]);
      await line("touches", "[[300,300]]");
      await touch("touchStart", [[300, 300], [500, 350]]);
      await line("touches", "[[300,300],[500,350]]");
      await touch("touchMove", [[320, 280], [500, 350]]);
      await line("touches", "[[320,280],[500,350]]");
      await touch("touchEnd", []);
      await line("touches", "[]");
      return log;
    }));
  });
});
