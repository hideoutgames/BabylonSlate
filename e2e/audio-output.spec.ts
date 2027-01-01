import { expect, test, type Page } from "@playwright/test";
import { createActor, identitySerializedTransform, type SerializedGraph } from "../packages/core/src/index";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultAudioChannelPayload, createDefaultAudioPayload, createDefaultSoundAttenuationPayload } from "../packages/assets/src/audio-payload";
import type { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { inEveryHost, onEvent, type GameHost, type TestGame } from "./four-hosts";

const guid = (n: number) => `41000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const MIXER = guid(1), MUSIC = guid(2), NEAR = guid(3), SONG = guid(4), ENGINE = guid(5), GAME = guid(6);
/** What each sound plays, in Hz, so the output tells them apart. */
const SONG_HZ = 600, ENGINE_HZ = 1400;

/** A second of a sine at half the full scale: 16 bit, mono, 48 kHz. */
function sine(hz: number): Uint8Array {
  const rate = 48_000, bytes = new Uint8Array(44 + rate * 2), view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => [...value].forEach((char, i) => view.setUint8(at + i, char.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + rate * 2, true); text(8, "WAVEfmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, rate * 2, true);
  for (let i = 0; i < rate; i++) view.setInt16(44 + i * 2, Math.round(16_383 * Math.sin((2 * Math.PI * hz * i) / rate)), true);
  return bytes;
}

/** A Game Instance that runs, in its next tick, the code a test asks for. */
const script: SerializedGraph = {
  nodes: [
    { id: "tick", type: "flow.event.tick", position: { x: 0, y: 0 }, data: {} },
    { id: "run", type: "debug.executeScript", position: { x: 300, y: 0 }, data: { async: false, body:
      `globalThis.__audioTest ??= { state: {}, jobs: [] }; for (const job of globalThis.__audioTest.jobs.splice(0)) job.done(new Function("ctx", "state", job.code)(ctx, globalThis.__audioTest.state));` } },
  ],
  edges: [{ id: "edge", source: "tick", sourceHandle: "execOut", target: "run", targetHandle: "execIn" }],
} as unknown as SerializedGraph;

async function sounds(versions: ReturnType<typeof createDefaultMigrationRegistry>): Promise<Record<string, Uint8Array>> {
  const files: Record<string, Uint8Array> = {};
  const put = async (path: string, id: string, type: string, name: string, payload: object, extra: object = {}) => {
    files[path] = await encodeAssetDocument({ guid: id, type, name, version: versions.currentVersion(type as never), payload: payload as Record<string, unknown> }, extra as never);
  };
  const sound = (path: string, id: string, name: string, hz: number, over: object, dependencies: string[]) => put(path, id, "Audio", name,
    { ...createDefaultAudioPayload(), loop: true, clips: [{ chunkId: "source", name, weight: 1 }], ...over }, { dependencies, extraChunks: [{ id: "source", kind: "audio", mime: "audio/wav", data: sine(hz) }] });
  await put("assets/Mixer.audiomixer.hasset", MIXER, "AudioMixer", "Mixer", { globalVolume: 0.8, channels: [{ channelGuid: MUSIC, volume: 0.5 }] }, { dependencies: [MUSIC] });
  await put("assets/Music.audiochannel.hasset", MUSIC, "AudioChannel", "Music", createDefaultAudioChannelPayload());
  await put("assets/Near.atten.hasset", NEAR, "SoundAttenuation", "Near", { ...createDefaultSoundAttenuationPayload(), innerRadius: 100, maxRadius: 1100, falloff: "linear" });
  await sound("assets/Song.audio.hasset", SONG, "Song", SONG_HZ, { audioChannelGuid: MUSIC }, [MUSIC]);
  await sound("assets/Engine.audio.hasset", ENGINE, "Engine", ENGINE_HZ, { soundAttenuationGuid: NEAR }, [NEAR]);
  return files;
}

const game: TestGame = {
  classes: { Game: { guid: GAME, parentClass: "GameInstance", dependencies: [SONG, ENGINE, MUSIC], graph: { ...script, gameInstanceDefaults: { tickOnPause: true }, members: [
    { id: "song", kind: "variable", name: "Song", typeId: "asset", typeClassId: "Audio", defaultValue: SONG }, { id: "engine", kind: "variable", name: "Engine", typeId: "asset", typeClassId: "Audio", defaultValue: ENGINE },
    { id: "music", kind: "variable", name: "Music", typeId: "asset", typeClassId: "AudioChannel", defaultValue: MUSIC },
  ] } }, Radio: { guid: guid(7), dependencies: [ENGINE], graph: { ...onEvent("flow.event.tick", `
if (!globalThis.__radio) return;
globalThis.__radio = false;
ctx.playSoundAtLocation(ctx.getVariable("Engine"), { x: 50, y: 0, z: 0 }, 1);`), members: [
    { id: "radio-engine", kind: "variable", name: "Engine", typeId: "asset", typeClassId: "Audio", defaultValue: ENGINE },
  ] } } },
  actors: [createActor("radio", "Radio", { classId: "Radio" })],
  settings: (settings) => {
    settings.gameInstanceClass = "Game";
    settings.audio = { ...settings.audio, audioMixerGuid: MIXER };
  },
  // The listener is the camera in the middle of the world, which looks along +Z.
  scene: (scene) => { scene.actors = scene.actors.map((actor) => actor.id === scene.settings.defaultCameraActorId ? { ...actor, transform: identitySerializedTransform() } : actor); },
  files: sounds,
};

/** Runs code in the game's next tick and answers with what it returns, as the game's Execute Script node does. */
async function inGame(page: Page, code: string): Promise<unknown> {
  for (const worker of page.workers())
    if (await worker.evaluate(() => "__audioTest" in globalThis).catch(() => false))
      return worker.evaluate((code) => new Promise((done) => { (globalThis as unknown as { __audioTest: { jobs: object[] } }).__audioTest.jobs.push({ code, done }); }), code);
  return undefined;
}

/**
 * How loud a frequency is on the left and the right, 1 as the sound's file has it, from what the page sends to the
 * speakers: each in the older and the newer half of the last 0.17 seconds, which differ while it is changing.
 */
const heard = (host: GameHost, hz: number) => host.evaluate((hz) => (window as unknown as { __heard(hz: number): [number, number][] }).__heard(hz), hz);
const audioTime = (host: GameHost) => host.evaluate(() => (window as unknown as { __audioTime(): number }).__audioTime(), null);
const expectHeard = (host: GameHost, hz: number, [left, right]: [number, number]) =>
  expect.poll(() => heard(host, hz), { message: `${hz} Hz in ${host.name}`, timeout: 15_000 }).toEqual([left, right].map((level) => [expect.closeTo(level, 1), expect.closeTo(level, 1)]));

test("a game's sounds come out as loud, and on the side, as its volumes, its mixer and their places say, in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => {
    // Listens in on everything that is connected to the speakers.
    const taps: { context: BaseAudioContext; sides: AnalyserNode[] }[] = [], heard = new WeakSet<AudioNode>(), connect = AudioNode.prototype.connect as (...args: unknown[]) => unknown;
    AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode, ...rest: unknown[]) {
      const result = connect.call(this, to, ...rest);
      if (to instanceof AudioDestinationNode && !heard.has(this)) {
        heard.add(this);
        const stereo = this.context.createGain(), split = this.context.createChannelSplitter(2), sides = [0, 1].map(() => this.context.createAnalyser());
        stereo.channelCount = 2; stereo.channelCountMode = "explicit";
        connect.call(this, stereo); connect.call(stereo, split);
        sides.forEach((side, at) => { side.fftSize = 8192; connect.call(split, side, at); });
        taps.push({ context: this.context, sides });
      }
      return result;
    } as typeof AudioNode.prototype.connect;
    (window as unknown as { __audioTime: unknown }).__audioTime = () => taps[0]!.context.currentTime;
    (window as unknown as { __heard: unknown }).__heard = (hz: number) => [0, 1].map((side) => [0, 4096].map((from) => taps.reduce((sum, { context, sides }) => {
      const data = new Float32Array(8192);
      sides[side]!.getFloatTimeDomainData(data);
      let re = 0, im = 0, total = 0;
      for (let i = 0; i < 4096; i++) {
        const share = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 4096), turn = (2 * Math.PI * hz * i) / context.sampleRate;
        re += data[from + i]! * share * Math.cos(turn); im += data[from + i]! * share * Math.sin(turn); total += share;
      }
      return sum + (2 * Math.hypot(re, im)) / total / 0.5;
    }, 0)));
  });
  await inEveryHost(page, game, async (host) => {
    // The first click lets a page play.
    await host.canvas.click();
    await expect.poll(() => inGame(page, "return 1"), { timeout: 30_000 }).toBe(1);
    const song = (code: string) => inGame(page, `const game = ctx.getGameInstance(), song = state.song; ${code}`);

    // Mixer 0.8 × channel 0.5 × the play's 0.5.
    await song(`state.song = ctx.playSound(ctx.getVariableFrom(game, "Song"), 0.5);`);
    await expectHeard(host, SONG_HZ, [0.2, 0.2]);
    await song(`ctx.setSoundVolume(song, 1); ctx.setChannelVolume(ctx.getVariableFrom(game, "Music"), 1);`);
    await expectHeard(host, SONG_HZ, [0.8, 0.8]);

    // What changes while it is held is there as it goes on.
    await song(`ctx.pauseSound(song);`);
    await expectHeard(host, SONG_HZ, [0, 0]);
    await song(`ctx.setSoundVolume(song, 0.5); ctx.setGlobalVolume(1);`);
    await expect.poll(() => song(`return [ctx.getSoundVolume(song), ctx.getGlobalVolume()];`), { timeout: 30_000 }).toEqual([0.5, 1]);
    // Long enough on the audio clock for a ramp to those volumes to have passed unheard.
    const set = await audioTime(host);
    await expect.poll(() => audioTime(host)).toBeGreaterThan(set + 0.2);
    await song(`ctx.resumeSound(song);`);
    await expectHeard(host, SONG_HZ, [0.5, 0.5]);
    await song(`ctx.stopSoundHandle(song);`);
    await expectHeard(host, SONG_HZ, [0, 0]);

    // Half way between the radii on the right, then close on the left.
    await inGame(page, `state.engine = ctx.playSoundAtLocation(ctx.getVariableFrom(ctx.getGameInstance(), "Engine"), { x: 600, y: 0, z: 0 }, 1);`);
    await expectHeard(host, ENGINE_HZ, [0, 0.5]);
    await inGame(page, `ctx.stopSoundHandle(state.engine); state.engine = ctx.playSoundAtLocation(ctx.getVariableFrom(ctx.getGameInstance(), "Engine"), { x: -50, y: 0, z: 0 }, 1);`);
    await expectHeard(host, ENGINE_HZ, [1, 0]);
    await inGame(page, `ctx.stopSoundHandle(state.engine);`);
    await expectHeard(host, ENGINE_HZ, [0, 0]);

    // A paused game holds the Radio's sound. The Game Instance ticks on pause, so its own plays on.
    await inGame(page, `globalThis.__radio = true; state.song = ctx.playSound(ctx.getVariableFrom(ctx.getGameInstance(), "Song"), 0.5);`);
    await expectHeard(host, ENGINE_HZ, [0, 1]);
    await song(`ctx.setGamePaused(true);`);
    await expectHeard(host, ENGINE_HZ, [0, 0]);
    await expectHeard(host, SONG_HZ, [0.5, 0.5]);
    await song(`ctx.setGamePaused(false);`);
    await expectHeard(host, ENGINE_HZ, [0, 1]);

    // A hidden page is silent until it is shown again.
    const show = (value: "hidden" | "visible") => host.evaluate((value) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value });
      Object.defineProperty(document, "hidden", { configurable: true, value: value === "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    }, value);
    await show("hidden");
    await expectHeard(host, SONG_HZ, [0, 0]);
    await show("visible");
    await expectHeard(host, SONG_HZ, [0.5, 0.5]);
  });
});
