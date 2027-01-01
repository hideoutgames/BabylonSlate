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
