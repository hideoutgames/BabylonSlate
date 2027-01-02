import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultAudioPayload, createDefaultSoundAttenuationPayload } from "../packages/assets/src/audio-payload";
import { createActor, createMeshComponent, identitySerializedTransform, type SerializedActor } from "../packages/core/src/index";
import { HOSTS, inEveryHost } from "./four-hosts";
import { inGame, listenIn, script, sine } from "./heard";

const guid = (index: number) => `51000000-0000-4000-8000-00000000000${index}`;
const WALLS = guid(1), HALL = guid(2), NEAR = guid(3), TALK = guid(4), BELL = guid(5), GAME = guid(6);
/** What the sounds play, in Hz: a wall keeps the high part of the talk back. */
const LOW = 250, HIGH = 6_000, BELL_HZ = [500, 600, 700, 800, 1_000];

/** A wall, floor or ceiling as large as `size`, in the middle of `position`. */
const wall = (id: string, position: [number, number, number], size: [number, number, number]): SerializedActor =>
  createActor(id, id, { transform: { ...identitySerializedTransform(), position, scale: size.map((edge) => edge / 150) as [number, number, number] }, components: [createMeshComponent(`${id}-mesh`, "box")] });
/** A closed hall of 24 by 24 metres and 6 metres high around the camera, with a wall across its far side. */
const ROOM = [
  wall("floor", [0, -310, 0], [2_440, 20, 2_440]), wall("ceiling", [0, 310, 0], [2_440, 20, 2_440]),
  wall("left", [-1_210, 0, 0], [20, 640, 2_440]), wall("right", [1_210, 0, 0], [20, 640, 2_440]),
  wall("back", [0, 0, -1_210], [2_440, 640, 20]), wall("front", [0, 0, 1_210], [2_440, 640, 20]),
  wall("across", [0, 0, 450], [1_600, 600, 20]),
];

test("a wall between a sound and the player muffles it, and a hall echoes, as loud in a Preview Build and both packages as in Play", async ({ page }) => {
  test.setTimeout(300_000);
  await listenIn(page);
  const found = await inEveryHost(page, {
    classes: { Game: { guid: GAME, parentClass: "GameInstance", dependencies: [TALK, BELL], graph: { ...script, members: [
      { id: "talk", kind: "variable", name: "Talk", typeId: "asset", typeClassId: "Audio", defaultValue: TALK }, { id: "bell", kind: "variable", name: "Bell", typeId: "asset", typeClassId: "Audio", defaultValue: BELL },
    ] } } },
    settings: (settings) => { settings.gameInstanceClass = "Game"; },
    actors: ROOM,
    scene: (scene) => { scene.actors.find(({ id }) => id === scene.settings.defaultCameraActorId)!.transform = identitySerializedTransform(); },
    files: async (versions) => {
      const files: Record<string, Uint8Array> = {};
      const put = async (id: string, type: "AudioChannel" | "SoundAttenuation" | "Audio", name: string, payload: object, dependencies: string[] = [], hz: number[] = []) => {
        files[`assets/${name}.hasset`] = await encodeAssetDocument({ guid: id, type, name, version: versions.currentVersion(type), payload: payload as Record<string, unknown> },
          { dependencies, extraChunks: hz.length ? [{ id: "source", kind: "audio", mime: "audio/wav", data: sine(hz) }] : [] });
      };
      const channel = (environmentReverb: boolean) => ({ parentChannelGuid: null, effects: [{ kind: "environmentReverb", enabled: environmentReverb }, { kind: "muffleThroughWalls", enabled: !environmentReverb }] });
      const sound = { ...createDefaultAudioPayload(), loop: true, clips: [{ chunkId: "source", name: "source", weight: 1 }] };
      await put(WALLS, "AudioChannel", "Walls", channel(false));
      await put(HALL, "AudioChannel", "Hall", channel(true));
      await put(NEAR, "SoundAttenuation", "Near", createDefaultSoundAttenuationPayload());
      await put(TALK, "Audio", "Talk", { ...sound, audioChannelGuid: WALLS, soundAttenuationGuid: NEAR }, [WALLS, NEAR], [LOW, HIGH]);
      await put(BELL, "Audio", "Bell", { ...sound, audioChannelGuid: HALL }, [HALL], BELL_HZ);
      return files;
    },
  }, async ({ name, canvas, evaluate }) => {
    /** How loud each frequency reaches the speakers once none changes any more: 1 as a `sine` file of one has it, both sides alike. */
    const loud = async (...hz: number[]) => {
      const read = () => evaluate((hz: number[]) => hz.map((each) => (window as unknown as { __heard(hz: number): [number, number][] }).__heard(each).flat()), hz);
      let last = await read();
      await expect.poll(async () => {
        const now = await read(), steady = now.every((levels, at) => Math.max(...levels, ...last[at]!) - Math.min(...levels, ...last[at]!) < 0.005);
        last = now;
        return steady;
      }, { message: `${hz} Hz in ${name} settle`, timeout: 20_000, intervals: [400] }).toBe(true);
      return last.map(([level]) => level!);
    };
    const play = (code: string) => inGame(page, `state.sound && ctx.stopSoundHandle(state.sound); const get = (name) => ctx.getVariableFrom(ctx.getGameInstance(), name); state.sound = ${code};`);
    // The first press lets a page play.
    await canvas.click();
    await expect.poll(() => inGame(page, "return 1"), { timeout: 60_000 }).toBe(1);
    await play(`ctx.playSoundAtLocation(get("Talk"), { x: 0, y: 0, z: -800 }, 1)`);
    await expect.poll(async () => (await loud(LOW))[0], { timeout: 60_000 }).toBeGreaterThan(0.1);
    const open = await loud(LOW, HIGH);
    await play(`ctx.playSoundAtLocation(get("Talk"), { x: 0, y: 0, z: 800 }, 1)`);
    await expect.poll(async () => (await loud(HIGH))[0], { timeout: 60_000 }).toBeLessThan(open[1]! * 0.8);
    const behindTheWall = await loud(LOW, HIGH);
    await play(`ctx.playSound2D(get("Bell"), 1)`);
    await expect.poll(async () => Math.min(...await loud(...BELL_HZ)), { timeout: 60_000 }).toBeGreaterThan(0.05);
    const inTheHall = await loud(...BELL_HZ);
    // Far outside nothing echoes, and each tone is as loud as in its file.
    await inGame(page, `ctx.setActorLocation(ctx.getAllActorsOfClass("Actor").find((actor) => ctx.getActorName(actor).includes("Camera")), { x: 0, y: 0, z: 90000 });`);
    await expect.poll(() => loud(...BELL_HZ), { timeout: 60_000 }).toEqual(BELL_HZ.map(() => expect.closeTo(0.4, 2)));
    const outside = await loud(...BELL_HZ);
    // The echo lifts some tones and lowers others. Which, and how far, depends on the sample rate of the machine's audio: of
    // five, one at least changes by more than a third at 44.1, 48 and 96 kHz.
    expect(Math.max(...inTheHall.map((level, at) => Math.abs(level / outside[at]! - 1))), name).toBeGreaterThan(0.2);
    return { open, behindTheWall, inTheHall, outside };
  });
  // The hosts share one machine, and so one sample rate.
  for (const name of HOSTS) expect(found[name], name).toEqual(Object.fromEntries(Object.entries(found.Play).map(([where, levels]) => [where, levels.map((level) => expect.closeTo(level, 2))])));
});
