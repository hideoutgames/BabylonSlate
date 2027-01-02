import { expect, test } from "@playwright/test";
import { createDefaultAudioPayload, createDefaultSoundAttenuationPayload } from "../packages/assets/src/audio-payload";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createActor, identitySerializedTransform, type SerializedGraph } from "../packages/core/src/index";
import { inEveryHost, onEvent, type GameHost, type TestGame } from "./four-hosts";
import { listenIn, sine } from "./heard";

const id = (n: number) => `40000000-0000-4000-8000-00000000000${n}`;
const NEAR = id(1), GAS = id(2), FIRE = id(3), DIRECTOR = id(4);
/** What each sound plays, in Hz, so the output tells them apart. */
const TONES = { menu: 600, blast: 1000, horn: 1700, gas: 2500, fire: 3300, car: 4200, truck: 5200 };
/** How many samples the truck's clip has, so that the page can hold that one back. */
const TRUCK_LENGTH = 24_000;
const sound = (name: keyof typeof TONES) => id(5 + Object.keys(TONES).indexOf(name));

/**
 * Plays one sound per node as it begins: the menu's with no place, the blast on a barrel that goes in the same tick, the
 * horn at a point, and a car's that drives off and is gone before the player's first tap; then a tone as loud as the right trigger is pulled, and one while that counts as pressed. Pulled all the way, a truck does as the car did.
 */
const body = `
const spot = (x) => ({ position: { x, y: 0, z: 0 } });
ctx.playSound2D(${JSON.stringify(sound("menu"))}, 0.5);
const barrel = ctx.spawnActor("Actor", spot(600));
ctx.playSoundAttached(${JSON.stringify(sound("blast"))}, barrel);
ctx.destroyActor(barrel);
ctx.playSoundAtLocation(${JSON.stringify(sound("horn"))}, { x: -50, y: 0, z: 0 }, 0.5);
/** Plays \`sound\` on an actor on the right that drives to the left, and is gone two frames later. */
const drive = async (sound) => {
  const actor = ctx.spawnActor("Actor", spot(600));
  ctx.playSoundAttached(sound, actor);
  for (let frame = 0; frame < 3; frame++) { await ctx.delay(0); ctx.setActorLocation(actor, { x: -600, y: 0, z: 0 }); }
  ctx.destroyActor(actor);
};
await drive(${JSON.stringify(sound("car"))});
say("car", "gone");
let drove = false;
const gas = ctx.playSound2D(${JSON.stringify(sound("gas"))}, 0), fire = ctx.playSound2D(${JSON.stringify(sound("fire"))}, 0);
for (;;) {
  ctx.setSoundVolume(gas, ctx.getInputAxisValue({ Name: "Gas", Asset: ${JSON.stringify(GAS)} }));
  ctx.setSoundVolume(fire, ctx.isInputActionHeld({ Name: "Fire", Asset: ${JSON.stringify(FIRE)} }) ? 0.5 : 0);
  if (!drove && ctx.getInputAxisValue({ Name: "Gas", Asset: ${JSON.stringify(GAS)} }) > 0.9) { drove = true; await drive(${JSON.stringify(sound("truck"))}); say("truck", "gone"); }
  await ctx.delay(0);
}`;

const game: TestGame = {
  classes: { Director: { guid: DIRECTOR, graph: onEvent("flow.event.beginPlay", body) as SerializedGraph, dependencies: [GAS, FIRE, ...Object.keys(TONES).map((name) => sound(name as keyof typeof TONES))] } },
  actors: [createActor("director", "Director", { classId: "Director" })],
  // The listener is the camera in the middle of the world, which looks along +Z.
  scene: (scene) => { scene.actors.find((actor) => actor.id === scene.settings.defaultCameraActorId)!.transform = identitySerializedTransform(); },
  files: async (versions) => {
    const put = (guid: string, type: string, name: string, payload: object, extra: object = {}) =>
      encodeAssetDocument({ guid, type, name, version: versions.currentVersion(type as never), payload: payload as Record<string, unknown> }, extra as never);
    return {
      "assets/Near.atten.hasset": await put(NEAR, "SoundAttenuation", "Near", { ...createDefaultSoundAttenuationPayload(), innerRadius: 100, maxRadius: 1100, falloff: "linear" }),
      "assets/Gas.inputaxis.hasset": await put(GAS, "InputAxis", "Gas", { valueType: "1d", bindings: [{ id: "trigger", device: "gamepadAxis", code: "0:5" }] }),
      "assets/Fire.inputaction.hasset": await put(FIRE, "InputAction", "Fire", { bindings: [{ id: "trigger", device: "gamepadButton", code: "0:7" }] }),
      ...Object.fromEntries(await Promise.all(Object.entries(TONES).map(async ([name, hz]) => [`assets/${name}.audio.hasset`, await put(sound(name as keyof typeof TONES), "Audio", name,
        { ...createDefaultAudioPayload(), loop: true, soundAttenuationGuid: NEAR, clips: [{ chunkId: "source", name, weight: 1 }] },
        { dependencies: [NEAR], extraChunks: [{ id: "source", kind: "audio", mime: "audio/wav", data: sine(hz, name === "truck" ? TRUCK_LENGTH : undefined) }] })]))) as Record<string, Uint8Array>,
    };
  },
};

test("the three sound nodes and a gamepad's trigger sound the same in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(240_000);
  await listenIn(page);
  await page.addInitScript(() => {
    const pad = { index: 0, id: "Pad", connected: true, mapping: "standard", timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false, touched: false })) };
    Object.assign(window, { __pad: pad });
    navigator.getGamepads = () => [pad] as unknown as Gamepad[];
  });
  // The truck's clip is ready only when the test says so.
  await page.addInitScript((bytes) => {
    const decode = BaseAudioContext.prototype.decodeAudioData;
    const arrives = new Promise<void>((resolve) => { Object.assign(window, { __truckArrives: resolve }); });
    BaseAudioContext.prototype.decodeAudioData = async function (this: BaseAudioContext, data: ArrayBuffer, ...rest: never[]) {
      if (data.byteLength === bytes) await arrives;
      return decode.call(this, data, ...rest);
    } as typeof decode;
  }, 44 + TRUCK_LENGTH * 2);
  await inEveryHost(page, game, async (host: GameHost) => {
    const hears = (levels: Partial<Record<keyof typeof TONES, [left: number, right: number]>>) => expect.poll(
      () => host.evaluate((tones) => Object.fromEntries(Object.entries(tones).map(([name, hz]) =>
        [name, (window as unknown as { __heard(hz: number): [number, number][] }).__heard(hz as number).map(([older, newer]) => Math.abs(older - newer) < 0.05 ? newer : -1)])), TONES),
      { message: host.name, timeout: 20_000 },
    ).toMatchObject(Object.fromEntries(Object.entries(levels).map(([name, sides]) => [name, sides.map((side) => expect.closeTo(side, 1))])));
    const pull = (value: number) => host.evaluate((value) => { (window as unknown as { __pad: { buttons: { value: number }[] } }).__pad.buttons[7]!.value = value; }, value);
    await pull(0);
    await expect(host.said("car"), host.name).toHaveCount(1, { timeout: 60_000 });
    // The first click lets a page play.
    await host.canvas.click();
    // The blast is where its barrel was, half way between the radii on the right; at the middle of the world it would be loud on both sides.
    await hears({ menu: [0.5, 0.5], blast: [0, 0.5], horn: [0.5, 0], car: [0.5, 0], gas: [0, 0], fire: [0, 0] });
    await pull(0.3);
    await hears({ gas: [0.3, 0.3], fire: [0, 0] });
    await pull(0.7);
    await hears({ gas: [0.7, 0.7], fire: [0.5, 0.5] });
    await pull(1);
    await expect(host.said("truck"), host.name).toHaveCount(1, { timeout: 20_000 });
    await pull(0);
    await hears({ truck: [0, 0] });
    await host.evaluate(() => (window as unknown as { __truckArrives(): void }).__truckArrives(), null);
    // It was on the right as its sound was played, and on the left as it went.
    await hears({ truck: [0.5, 0], gas: [0, 0] });
    return true;
  });
});
