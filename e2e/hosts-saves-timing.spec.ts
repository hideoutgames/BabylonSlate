import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createActor, type SaveGameDefinition } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent, type GameHost } from "./four-hosts";

const SAVE: SaveGameDefinition = { id: "40000000-0000-4000-8000-000000000001", schemaVersion: 1, fields: [{ id: "coins-id", name: "coins", type: "int", defaultValue: 7 }] };

/** A first run fills slots of two profiles and deletes one; a second run says what is left. */
const SAVES = `
const order = (saves) => saves.map(({ profile, slot, sequence }) => [profile, slot, sequence]).sort();
const code = (result) => result.ok ? "ok" : result.error.code;
const coins = async (options) => { const result = await ctx.loadGame(options); return result.ok ? ctx.getSaveData().coins : result.error.code; };
const first = await coins({ slot: "one" });
if (first === "missing") {
  say("fresh", ctx.getSaveData().coins);
  for (const [slot, profile, value] of [["one", undefined, 11], ["two", undefined, 22], ["one", "guest", 33], ["gone", undefined, 44]]) { ctx.getSaveData().coins = value; await ctx.saveGame({ slot, profile }); }
  ctx.getSaveData().coins = 12;
  await ctx.saveGame({ slot: "one" });
  say("deleted", code(await ctx.deleteSave({ slot: "gone" })));
  say("run", "first");
} else {
  say("found", [first, await coins({ slot: "two" }), await coins({ slot: "one", profile: "guest" }), await coins({ slot: "gone" }), await coins({})]);
  say("slots", order((await ctx.listSaves()).value ?? []));
  await ctx.newGame();
  say("new game", ctx.getSaveData().coins);
  say("run", "second");
}`;

test("slots, profiles and a deleted save are the same after a restart in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  // Play and a Preview Build share their saves, so the Preview Build goes on from what Play saved.
  const found = await inEveryHost(page, {
    classes: { Saver: { guid: "30000000-0000-4000-8000-000000000001", graph: onEvent("flow.event.beginPlay", SAVES) } },
    actors: [createActor("saver", "Saver", { classId: "Saver" })],
    settings: (settings) => { settings.saveGame = { definitionGuid: SAVE.id, defaultSlot: "one", defaultProfile: "default", wipeOnPlay: false }; },
    files: async () => ({ "assets/Progress.savegame.hasset": await encodeAssetDocument({ guid: SAVE.id, name: "Progress", type: "SaveGame", version: 1, payload: { ...SAVE } }) }),
  }, async ({ name, said, restart }) => {
    if (name !== "Preview Build") {
      await expect(said("run")).toHaveText("run: first", { timeout: 30_000 });
      await expect(said("fresh")).toHaveText("fresh: 7");
      await expect(said("deleted")).toHaveText("deleted: ok");
      await restart();
    }
    await expect(said("run")).toHaveText("run: second", { timeout: 30_000 });
    return [await said("found").innerText(), await said("slots").innerText(), await said("new game").innerText()];
  });
  expect(found.Play[0]).toBe('found: [12,22,33,"missing",12]');
  expectAlike(found);
});

/** The longest frame that the game catches up with: four physics steps. Of a longer one it drops the rest. */
const LONGEST_FRAME = 4 / 60;
/** Measures the game's clocks at several speeds, then tells them every tick, so that a test can see them stand still and go on. */
const CLOCKS = `
// Of the ticks, those the machine was fast enough for: in a longer one game time falls behind by design.
const measure = async (ticks) => {
  let game = 0, real = 0;
  while (ticks > 0) {
    const from = [ctx.getGameTimeSeconds(), ctx.getRealTimeSeconds()];
    await ctx.delayOneTick();
    const passed = ctx.getRealTimeSeconds() - from[1];
    if (passed > ${LONGEST_FRAME - 0.001}) continue;
    game += ctx.getGameTimeSeconds() - from[0]; real += passed; ticks--;
  }
  return game / real;
};
await measure(20);
for (const rate of [1, 0.5, 2]) { ctx.setTimeDilation(rate); await ctx.delayOneTick(); say("speed " + rate, Math.round(await measure(60) * 100) / 100); }
ctx.setTimeDilation(1);
for (let tick = 1; ; tick++) { await ctx.delayOneTick(); say("clocks", [tick, ctx.getRealTimeSeconds(), ctx.getGameTimeSeconds()]); }`;

const frames = (host: GameHost, count: number) => host.evaluate((left) => new Promise<void>((resolve) => { const next = (n: number) => { if (n === 0) resolve(); else requestAnimationFrame(() => next(n - 1)); }; next(left); }), count);
const clocksOf = async (host: GameHost) => { const [tick, real, game] = JSON.parse((await host.said("clocks").innerText()).split(": ")[1]!) as [number, number, number]; return { tick, real, game }; };
const now = (host: GameHost) => host.evaluate(() => performance.now() / 1000, null);

test("the clocks run at the game's speed, and a tab that goes to the background stands still and comes back without a jump, alike in every host", async ({ page }) => {
  test.setTimeout(300_000);
  const found = await inEveryHost(page, {
    classes: { Clock: { guid: "30000000-0000-4000-8000-000000000001", graph: onEvent("flow.event.beginPlay", CLOCKS) } },
    actors: [createActor("clock", "Clock", { classId: "Clock" })],
  }, async (host) => {
    const { said } = host;
    await expect(said("clocks")).toBeVisible({ timeout: 60_000 });
    const speeds = [await said("speed 1").innerText(), await said("speed 0.5").innerText(), await said("speed 2").innerText()];
    const show = (state: "hidden" | "visible") => host.evaluate((value) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value });
      Object.defineProperty(document, "hidden", { configurable: true, value: value === "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
    await show("hidden");
    await frames(host, 10);
    const left = await clocksOf(host), hidden = await now(host);
    // Long enough to tell its length from that of the ticks after it.
    await expect.poll(async () => await now(host) - hidden).toBeGreaterThan(2);
    expect(await clocksOf(host), `${host.name} stands still`).toEqual(left);
    const back = await now(host);
    await show("visible");
    await expect.poll(async () => (await clocksOf(host)).tick).toBeGreaterThan(left.tick + 5);
    const after = await clocksOf(host), shown = await now(host) - back;
    // The time in the background is in neither clock: no more than what passed since, and half of it to spare.
    for (const clock of ["real", "game"] as const) expect(after[clock] - left[clock], `${host.name}: ${clock} time comes back without a jump`).toBeLessThan(shown + 1);
    return speeds;
  });
  expect(found.Play).toEqual(["speed 1: 1", "speed 0.5: 0.5", "speed 2: 2"]);
  expectAlike(found);
});
