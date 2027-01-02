import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createActor, createDefaultSceneLayer, type InputAssetPayload } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent } from "./four-hosts";

const guid = (index: number) => `50000000-0000-4000-8000-00000000000${index}`;
const MOVE = [guid(1), guid(2)], FIRE = [guid(3), guid(4)], LIST = guid(5);

/** A player who moves and shoots with a gamepad of their own, which rumbles at each shot. */
const PLAYER = `
const pad = ctx.self.guid === "one" ? 0 : 1, name = ctx.self.guid;
const axis = ctx.getInputAxisValue({ Name: "", Asset: ${JSON.stringify(MOVE)}[pad] }, "1d"), fire = ctx.getInputState({ Name: "", Asset: ${JSON.stringify(FIRE)}[pad] });
if (fire?.started) { ctx.self.shots = (ctx.self.shots ?? 0) + 1; ctx.setGamepadRumble(pad, 0.5, 200); }
for (const { gamepadIndex, connected } of ctx.gamepadConnections ?? []) if (gamepadIndex === pad) ctx.self.there = connected;
say(name, (ctx.self.there ? "has a gamepad" : "has none") + ", moves " + Math.round(axis * 100) / 100 + ", shots " + (ctx.self.shots ?? 0));`;

/** What the wheel scrolls the list to and how the device is held, with a rumble for a gamepad nobody has. */
const READER = `
ctx.setGamepadRumble(3, 1, 50);
const { available, tilt } = ctx.getDeviceMotion();
say("tilt", available ? tilt.x.toFixed(2) + ", " + tilt.y.toFixed(2) : "none");`;

/** Runs on the list itself. */
const SCROLLED = `say("list", Math.round(ctx.$getVariableFrom(ctx.getComponentById(ctx.self, "window"), "scrollY")));`;

type Pad = { id: string; mapping: string; timestamp: number; index: number; connected: boolean; axes: number[]; buttons: { pressed: boolean; value: number }[]; vibrationActuator: object };

test("two gamepads, their rumble, the wheel and the tilt of the device reach a game in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => {
    if (sessionStorage.getItem("own gamepads")) return;
    const view = window as unknown as { pads: (Pad | null)[]; rumbles: string[] };
    view.rumbles = [];
    view.pads = [0, 1].map((index) => ({ id: "Standard Gamepad", mapping: "standard", timestamp: 0, index, connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), vibrationActuator: {
      playEffect: (type: string, effect: { duration: number; strongMagnitude: number }) => { view.rumbles.push(`${index}: ${type} ${effect.strongMagnitude} for ${effect.duration} ms`); return Promise.resolve("complete"); },
      reset: () => Promise.resolve("complete"),
    } }));
    navigator.getGamepads = () => view.pads as never;
    // What the browser asks the player at the first press, answered.
    for (const type of [DeviceOrientationEvent, DeviceMotionEvent]) Object.assign(type, { requestPermission: () => Promise.resolve("granted") });
  });
  const layer = createDefaultSceneLayer();
  layer.actors = [createActor("list", "List", { classId: "List", components: [
    { id: "window", classId: "2DScrollBoxComponent", properties: { width: 800, height: 800 } },
    { id: "content", classId: "2DSpacerComponent", parentId: "window", properties: { width: 800, height: 2000 } },
  ] })];
  const found = await inEveryHost(page, {
    classes: {
      List: { guid: guid(6), parentClass: "SceneLayerActor", graph: onEvent("flow.event.tick", SCROLLED) },
      Player: { guid: guid(7), graph: onEvent("flow.event.tick", PLAYER), dependencies: [...MOVE, ...FIRE] },
      Reader: { guid: guid(8), graph: onEvent("flow.event.tick", READER) },
    },
    actors: [createActor("one", "One", { classId: "Player" }), createActor("two", "Two", { classId: "Player" }), createActor("reader", "Reader", { classId: "Reader" })],
    scene: (scene) => { scene.settings.sceneLayers = [{ assetGuid: LIST, zOrder: 0, enabled: true }]; },
    files: async (versions) => {
      const files: Record<string, Uint8Array> = {};
      const input = async (type: "InputAction" | "InputAxis", name: string, id: string, payload: InputAssetPayload) => {
        files[`assets/${name}.hasset`] = await encodeAssetDocument({ guid: id, type, name, version: versions.currentVersion(type), payload: payload as unknown as Record<string, unknown> });
      };
      for (const pad of [0, 1]) {
        await input("InputAxis", `Move${pad + 1}`, MOVE[pad]!, { valueType: "1d", bindings: [{ id: "stick", device: "gamepadAxis", code: `${pad}:0`, deadZone: 0 }] });
        await input("InputAction", `Fire${pad + 1}`, FIRE[pad]!, { valueType: "button", bindings: [{ id: "button", device: "gamepadButton", code: `${pad}:0` }] });
      }
      files["assets/List.scenelayer.hasset"] = await encodeAssetDocument({ guid: LIST, type: "SceneLayer", name: "List", version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> });
      return files;
    },
  }, async ({ name, said, canvas, evaluate, restart }) => {
    const pad = (index: number, axis: number, pressed: boolean) => evaluate(([index, axis, pressed]: [number, number, boolean]) => {
      const pad = (window as unknown as { pads: Pad[] }).pads[index]!;
      pad.axes[0] = axis;
      pad.buttons[0] = { pressed, value: pressed ? 1 : 0 };
    }, [index, axis, pressed] as [number, number, boolean]);
    // The list is on a Scene Layer, which runs before the Scene has loaded: a button pressed by then is pressed for nobody.
    for (const line of ["list: 0", "one: has a gamepad, moves 0, shots 0", "two: has a gamepad, moves 0, shots 0"]) await expect(said(line.split(":")[0]!), name).toHaveText(line, { timeout: 60_000 });

    // Each player hears their own gamepad alone.
    await pad(0, -1, false);
    await pad(1, 0.5, true);
    await expect(said("one"), name).toHaveText("one: has a gamepad, moves -1, shots 0");
    await expect(said("two"), name).toHaveText("two: has a gamepad, moves 0.5, shots 1");
    await pad(1, 0, false);
    await pad(0, 0, true);
    await expect(said("one"), name).toHaveText("one: has a gamepad, moves 0, shots 1");
    await expect(said("two"), name).toHaveText("two: has a gamepad, moves 0, shots 1");
    const rumbles = await evaluate(() => (window as unknown as { rumbles: string[] }).rumbles, null);
    expect(rumbles, name).toEqual(["1: dual-rumble 0.5 for 200 ms", "0: dual-rumble 0.5 for 200 ms"]);
    // One of them is unplugged while its stick is pushed.
    await pad(1, 1, false);
    await expect(said("two"), name).toHaveText("two: has a gamepad, moves 1, shots 1");
    await evaluate(() => { (window as unknown as { pads: (Pad | null)[] }).pads[1] = null; }, null);
    await expect(said("two"), name).toHaveText("two: has none, moves 0, shots 1");

    // The wheel scrolls the list, as far as it goes, and never the page around the game.
    await canvas.hover();
    await page.mouse.wheel(0, 120);
    await expect(said("list"), name).not.toHaveText("list: 0");
    const step = await said("list").innerText();
    await page.mouse.wheel(0, 9_000);
    await expect(said("list"), name).toHaveText("list: 1200");
    await page.mouse.wheel(0, -9_000);
    await expect(said("list"), name).toHaveText("list: 0");

    await canvas.click({ position: { x: 20, y: 300 } });
    await expect(said("tilt"), name).toHaveText("tilt: none");
    await expect(async () => {
      await evaluate(() => { window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 0, beta: 30, gamma: 20 })); }, null);
      await expect(said("tilt"), name).not.toHaveText("tilt: none", { timeout: 1_000 });
    }).toPass({ timeout: 10_000 });
    const seen = [step, await said("tilt").innerText()];

    // A site that keeps gamepads from its pages still runs the game, rumble calls and all.
    if (name === "package") {
      await page.route((url) => url.pathname === "/", async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, headers: { ...response.headers(), "permissions-policy": "gamepad=()" } });
      });
      await evaluate(() => sessionStorage.setItem("own gamepads", "1"), null);
      await restart();
      await expect(said("one"), "without gamepads").toHaveText("one: has none, moves 0, shots 0", { timeout: 60_000 });
      // The browser still refuses: the page answers the game in its place.
      const refused = await evaluate(() => { try { return Navigator.prototype.getGamepads.call(navigator).length; } catch (error) { return (error as Error).name; } }, null);
      expect(refused).toBe("SecurityError");
    }
    return seen;
  });
  expectAlike(found);
});
