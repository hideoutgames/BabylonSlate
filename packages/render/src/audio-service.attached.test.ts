import { describe, expect, it } from "vitest";
import { createDefaultAudioPayload } from "@haptic/assets";
import type { VoiceOffset } from "@haptic/bridge";
import { FakeAudioPlaybackBackend } from "./audio-playback-backend";
import { AudioService } from "./audio-service";

const QUARTER = { qx: 0, qy: Math.SQRT1_2, qz: 0, qw: Math.SQRT1_2 };
const at = (x: number, y: number, z: number, turn: Pick<VoiceOffset, "qx" | "qy" | "qz" | "qw"> = { qx: 0, qy: 0, qz: 0, qw: 1 }): VoiceOffset => ({ x, y, z, ...turn });

/** A gun on slot 1 at (100, 0, 0), turned a quarter about Y, whose shot plays 5 along its own X; the listener is at the origin. */
async function shot(options: { unlockLast?: boolean } = {}) {
  const backend = new FakeAudioPlaybackBackend();
  const service = new AudioService({ backend });
  service.setLibrary({
    mixerGuid: null, mixers: new Map(), channels: new Map(), audio: new Map([["shot", { ...createDefaultAudioPayload(), loop: true, soundAttenuationGuid: "near" }]]),
    attenuations: new Map([["near", { innerRadius: 0, maxRadius: 1000, falloff: "linear", falloffCurveGuid: null, customCurve: null, spatialisation: "equalPower", cone: null, doppler: null }]]),
  });
  service.setSourceBytes("shot", new Uint8Array([1]));
  if (!options.unlockLast) await service.unlockAsync();
  service.noteActorSlot("gun", 1);
  service.setEmitterPoseSource(() => at(100, 0, 0, QUARTER));
  service.handleCommand({ type: "playSound", assetGuid: "shot", volume: 1, frameId: 1, voiceId: "v", emitterActorGuid: "gun", emitterOffset: at(5, 0, 0) });
  await service.flush();
  const move = (offset: VoiceOffset | null) => service.handleCommand({ type: "setVoiceOffset", voiceId: "v", offset });
  const pose = async (x: number) => {
    await service.flush();
    service.syncSnapshot([{ slotId: 1, position: at(x, 0, 0, QUARTER) }], { x: 0, y: 0, z: 0 });
  };
  const heard = () => { const { x, y, z } = backend.poses.get("v")!; return [x, y, z].map((value) => Math.round(value * 1e6) / 1e6 + 0); };
  return { backend, service, move, pose, heard };
}

describe("a sound on an offset from its actor", () => {
  it("starts there, turned with the actor as it is drawn, and goes where the actor and the offset go", async () => {
    const { backend, move, pose, heard } = await shot();
    expect(backend.plays[0]!.pose).toMatchObject({ x: 100, y: 0, z: expect.closeTo(-5, 9), qy: expect.closeTo(Math.SQRT1_2, 9) });
    await pose(200);
    expect(heard()).toEqual([200, 0, -5]);
    move(at(0, 7, 0, QUARTER));
    await pose(300);
    expect(heard()).toEqual([300, 7, 0]);
    // Two quarter turns: the sound faces the other way, for its cone.
    expect(backend.poses.get("v")).toMatchObject({ qy: expect.closeTo(1, 9), qw: expect.closeTo(0, 9) });
    expect(backend.attenuations.get("v")).toBeCloseTo(0.7, 3);
  });

  it("stays where it was once let go, however the actor moves on", async () => {
    const { move, pose, heard } = await shot();
    await pose(200);
    move(null);
    await pose(900);
    expect(heard()).toEqual([200, 0, -5]);
  });

  it("starts where its actor was as it was played, when that is destroyed before the sound is ready, and where it is before a snapshot holds it", async () => {
    for (const barrel of ["destroyed", "unheard of", "there"]) {
      const backend = new FakeAudioPlaybackBackend(), service = new AudioService({ backend });
      service.setLibrary({
        mixerGuid: null, mixers: new Map(), channels: new Map(), audio: new Map([["shot", { ...createDefaultAudioPayload(), loop: true, soundAttenuationGuid: "near" }]]),
        attenuations: new Map([["near", { innerRadius: 0, maxRadius: 1000, falloff: "linear", falloffCurveGuid: null, customCurve: null, spatialisation: "equalPower", cone: null, doppler: null }]]),
      });
      service.setSourceBytes("shot", new Uint8Array([1]));
      await service.unlockAsync();
      service.syncListener({ x: 0, y: 0, z: 0 });
      // Spawned in this tick: no snapshot has it yet.
      service.setEmitterPoseSource(() => undefined);
      // Made and destroyed in one tick, an actor may never reach the page.
      if (barrel !== "unheard of") service.noteActorSlot("barrel", 1);
      service.handleCommand({ type: "playSound", assetGuid: "shot", volume: 1, frameId: 1, voiceId: "v", emitterActorGuid: "barrel", emitterPlace: at(300, 0, 0, QUARTER), emitterOffset: at(5, 0, 0) });
      if (barrel === "destroyed") service.forgetActorSlot("barrel", 1, at(300, 0, 0, QUARTER));
      await service.flush();
      expect(backend.plays[0]!.pose).toMatchObject({ x: 300, y: 0, z: expect.closeTo(-5, 9) });
      expect(backend.plays[0]!.attenuation).toBeCloseTo(0.7, 3);
      // It stays there, and goes on hearing the listener move.
      service.syncSnapshot([], { x: 300, y: 0, z: 0 });
      expect(backend.attenuations.get("v")).toBeCloseTo(0.995, 3);
      service.dispose();
    }
  });

  it("starts where its actor last was, when that moved on and went while the sound waited for the player's first tap", async () => {
    const { service, backend } = await shot({ unlockLast: true });
    service.syncSnapshot([], { x: 0, y: 0, z: 0 });
    // The page need not have drawn it there.
    service.forgetActorSlot("gun", 1, at(400, 0, 0, QUARTER));
    await service.unlockAsync();
    await service.flush();
    expect(backend.plays[0]!.pose).toMatchObject({ x: 400, z: expect.closeTo(-5, 9) });
  });

  it.each(["loads", "is read", "is decoded"] as const)("starts where its actor went, on its bone too, when that is destroyed while the clip %s", async (phase) => {
    for (const bone of [false, true]) {
      // As in a game: what a sound needs is fetched as it plays.
      let arrived!: () => void;
      const arrives = new Promise<void>((resolve) => { arrived = resolve; }), held = (now: typeof phase) => now === phase ? arrives : undefined;
      const backend = new FakeAudioPlaybackBackend();
      if (phase === "is decoded") Object.assign(backend, { decode: async (_guid: string, bytes: Uint8Array) => { await held("is decoded"); return { pcmBytes: bytes.length }; } });
      const service = new AudioService({ backend, prepareAsset: async () => { await held("loads"); return () => {}; },
        loadSourceBytes: async () => { await held("is read"); return new Uint8Array([1]); } });
      service.setLibrary({
        mixerGuid: null, mixers: new Map(), channels: new Map(), audio: new Map([["shot", { ...createDefaultAudioPayload(), loop: true, soundAttenuationGuid: "near" }]]),
        attenuations: new Map([["near", { innerRadius: 0, maxRadius: 1000, falloff: "linear", falloffCurveGuid: null, customCurve: null, spatialisation: "equalPower", cone: null, doppler: null }]]),
      });
      await service.unlockAsync();
      let car: VoiceOffset | undefined = at(100, 0, 0);
      service.noteActorSlot("car", 1);
      service.setEmitterPoseSource(() => car);
      service.setBonePoseSource(() => car && { ...car, y: 50 });
      service.handleCommand({ type: "playSound", assetGuid: "shot", volume: 1, frameId: 1, voiceId: "v", emitterActorGuid: "car", emitterPlace: at(100, 0, 0), ...(bone ? { emitterBone: "Hood" } : {}) });
      await new Promise((resolve) => setTimeout(resolve));
      // It drives on and is destroyed.
      service.syncSnapshot([{ slotId: 1, position: car }], { x: 0, y: 0, z: 0 });
      car = at(400, 0, 0);
      service.forgetActorSlot("car", 1, car);
      car = undefined;
      expect(backend.plays).toEqual([]);
      arrived();
      await service.flush();
      expect(backend.plays[0]!.pose).toMatchObject({ x: 400, y: bone ? 50 : 0, z: 0 });
      service.dispose();
    }
  });

  it("plays at a bone of its actor, in the bone's axes, and at the actor while it has no such bone", async () => {
    const { service, backend, pose, heard, move } = await shot();
    let hand: VoiceOffset | undefined = at(100, 50, 0, QUARTER);
    const asked: unknown[] = [];
    service.setBonePoseSource((slotId, bone) => { asked.push([slotId, bone]); return hand; });
    const playAt = async (voiceId: string, more: object) => {
      service.handleCommand({ type: "playSound", assetGuid: "shot", volume: 1, frameId: 1, voiceId, emitterActorGuid: "gun", emitterBone: "Hand", ...more });
      await service.flush();
      const { x, y, z } = backend.plays.at(-1)!.pose!;
      return [x, y, z].map((value) => Math.round(value * 1e6) / 1e6 + 0);
    };
    expect(await playAt("v", { emitterOffset: at(5, 0, 0) })).toEqual([100, 50, -5]);
    expect(asked[0]).toEqual([1, "Hand"]);
    hand = at(0, 80, 0);
    await pose(100);
    expect(heard()).toEqual([5, 80, 0]);
    move(null);
    await service.flush();
    hand = at(0, 500, 0);
    await pose(100);
    expect(heard()).toEqual([5, 80, 0]);
    // A point in the world goes with the bone from where that is as it starts, or as its model arrives.
    hand = undefined;
    expect(await playAt("v", { emitterWorld: at(10, 20, 30) })).toEqual([10, 20, 30]);
    hand = at(0, 20, 0);
    await pose(100);
    expect(heard()).toEqual([10, 20, 30]);
    hand = at(7, 20, 0);
    await pose(100);
    expect(heard()).toEqual([17, 20, 30]);
  });

  it("takes the last offset sent while it waited for the player's first tap", async () => {
    const { service, backend, move, pose, heard } = await shot({ unlockLast: true });
    for (let step = 0; step < 100; step++) move(at(0, step, 0));
    expect(service.stats().queued).toBe(2);
    await service.unlockAsync();
    await pose(200);
    expect(backend.plays).toHaveLength(1);
    expect(heard()).toEqual([200, 99, 0]);
  });
});
