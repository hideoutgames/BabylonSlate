import { describe, expect, it } from "vitest";
import { createDefaultAudioPayload, encodeAudioReverbChunk, type AudioReverbOccupancy, type SoundAttenuationLibraryEntry } from "@haptic/assets";
import type { CommandMessage } from "@haptic/bridge";
import { FakeAudioPlaybackBackend } from "./audio-playback-backend";
import { AudioService } from "./audio-service";

/** A 2D Scene's camera, 100 units before the plane its Sprites lie on. */
const CAMERA = { x: 0, y: 0, z: -100 };
const play = (voiceId: string, more: Partial<Extract<CommandMessage, { type: "playSound" }>>): CommandMessage =>
  ({ type: "playSound", assetGuid: "jump", volume: 1, frameId: 1, voiceId, ...more });

/** A service with one Audio, heard to 1000 units in a straight line, and a Sprite's sound per entry of `emitters`. */
async function scene(twoD: boolean, emitters: Record<string, { x: number; y: number; z: number; qx?: number; qy?: number; qz?: number; qw?: number }>, options: {
  attenuation?: Partial<Pick<SoundAttenuationLibraryEntry, "innerRadius" | "doppler" | "cone">>; occupancy?: AudioReverbOccupancy; now?: () => number;
} = {}) {
  const backend = new FakeAudioPlaybackBackend();
  const service = new AudioService({ backend, now: options.now });
  service.setLibrary({
    mixerGuid: null, mixers: new Map(),
    channels: new Map([["sfx", { parentChannelGuid: null, effects: [{ kind: "environmentReverb", enabled: true }, { kind: "muffleThroughWalls", enabled: true }] }]]),
    audio: new Map([["jump", { ...createDefaultAudioPayload(), audioChannelGuid: "sfx", soundAttenuationGuid: "near" }]]),
    attenuations: new Map([["near", { innerRadius: 0, maxRadius: 1000, falloff: "linear", falloffCurveGuid: null, customCurve: null, spatialisation: "equalPower", cone: null, doppler: null, ...options.attenuation }]]),
  });
  service.setTwoDScene(twoD);
  if (options.occupancy) service.setReverbField(encodeAudioReverbChunk({ dryFallback: false, geometryHash: "walls", probes: [], occupancy: options.occupancy }));
  service.setSourceBytes("jump", new Uint8Array([1]));
  await service.unlockAsync();
  const ids = Object.keys(emitters);
  ids.forEach((id, slotId) => { service.noteActorSlot(id, slotId); service.handleCommand(play(id, { emitterActorGuid: id })); });
  await service.flush();
  const pose = (moved: typeof emitters = emitters, listener = CAMERA) => service.syncSnapshot(ids.map((id, slotId) => ({ slotId, position: moved[id]! })), { ...listener });
  pose();
  const gains = () => ids.map((id) => Math.round(backend.attenuations.get(id)! * 100) / 100);
  return { backend, service, pose, gains };
}

describe("a spatial sound in a 2D Scene", () => {
  it("is heard alike whatever its Z-Order and the camera's, and in a 3D Scene by its true distance", async () => {
    const sprites = { front: { x: 500, y: 0, z: 0 }, behind: { x: 500, y: 0, z: 700 } };
    const flat = await scene(true, sprites);
    expect(flat.gains()).toEqual([0.5, 0.5]);
    flat.pose(sprites, { x: 0, y: 0, z: -5000 });
    expect(flat.gains()).toEqual([0.5, 0.5]);
    expect((await scene(false, sprites)).gains()).toEqual([0.49, 0.06]);
  });

  it("plays at a location without its depth, and starts at the volume it has there", async () => {
    const { service, backend } = await scene(true, {});
    service.syncListener({ ...CAMERA });
    service.handleCommand(play("here", { location: { x: 0, y: 500, z: 900 } }));
    await service.flush();
    expect(backend.plays.at(-1)!.attenuation).toBeCloseTo(0.5, 9);
  });

  it("is panned by X alone: the side does not change with the Z-Order, and passes over the middle without a jump", async () => {
    const { backend } = await scene(true, { front: { x: 50, y: 20, z: 0 }, behind: { x: 50, y: 20, z: 700 } }, { attenuation: { innerRadius: 300 } });
    // Before the listener by Inner Radius, so within it a sound is near the middle and far past it at the side.
    expect(backend.poses.get("front")).toMatchObject({ x: 50, y: 20, z: 300 });
    expect(backend.poses.get("behind")).toEqual(backend.poses.get("front"));
    expect(backend.listener).toMatchObject({ x: 0, y: 0, z: 0 });
  });

  it("shifts no pitch for a change of depth", async () => {
    let now = 0;
    const rates = async (twoD: boolean) => {
      const { backend, pose } = await scene(twoD, { car: { x: 10, y: 0, z: 0 } }, { attenuation: { doppler: { enabled: true, factor: 1 } }, now: () => now });
      now += 100;
      pose({ car: { x: 10, y: 0, z: 800 } });
      return backend.playbackRates.get("car");
    };
    expect(await rates(true)).toBe(1);
    expect(await rates(false)).toBeLessThan(1);
  });

  it("is muffled by a wall between them in X and Y, whatever depth the wall, the sound and the camera have", async () => {
    // Cells of 200 units; one wall square to X in the middle column, three cells behind the plane.
    const faces = new Uint8Array(4 * 2 * 5 * 3);
    for (let y = 0; y < 2; y++) faces[(2 + 4 * (y + 2 * 3)) * 3] = 128;
    const occupancy: AudioReverbOccupancy = { originX: 0, originY: 0, originZ: 0, voxelX: 200, voxelY: 200, voxelZ: 200, sizeX: 4, sizeY: 2, sizeZ: 5,
      bits: new Uint8Array(5), faces, fine: new Uint8Array(4 * 2 * 5 * 12) };
    const sprites = { across: { x: 50, y: 100, z: 0 }, beside: { x: 650, y: 100, z: 0 } }, listener = { x: 750, y: 100, z: -100 };
    const flat = await scene(true, sprites, { occupancy });
    flat.pose(sprites, listener);
    expect([flat.backend.muffles.get("across"), flat.backend.muffles.get("beside")]).toEqual([0.5, 0]);
    const deep = await scene(false, sprites, { occupancy });
    deep.pose(sprites, listener);
    expect(deep.backend.muffles.get("across")).toBe(0);
  });

  it("takes the next Scene's way of hearing for the sounds that play on", async () => {
    const { service, gains, pose } = await scene(false, { far: { x: 500, y: 0, z: 700 } });
    expect(gains()).toEqual([0.06]);
    service.setTwoDScene(true);
    pose();
    expect(gains()).toEqual([0.5]);
  });

  it("hears a Cone by where it points on X and Y, and whole when it points along Z", async () => {
    const turn = (degrees: number, axis: "x" | "y") => ({ qx: axis === "x" ? Math.sin(degrees * Math.PI / 360) : 0, qy: axis === "y" ? Math.sin(degrees * Math.PI / 360) : 0, qz: 0, qw: Math.cos(degrees * Math.PI / 360) });
    /** The angle between where the sound's panner points and the listener, as the browser takes it for the Cone. */
    const angle = async (emitter: object, twoD = true) => {
      const { backend } = await scene(twoD, { horn: { x: 500, y: 0, z: 0, ...emitter } }, { attenuation: { innerRadius: 400, cone: { innerAngle: 60, outerAngle: 90, outerGain: 0 } } });
      const { x, y, z, qx = 0, qy = 0, qz = 0, qw = 1 } = backend.poses.get("horn")!;
      const facing = [2 * (qx * qz + qw * qy), 2 * (qy * qz - qw * qx), 1 - 2 * (qx * qx + qy * qy)], listener = twoD ? 0 : CAMERA.z;
      const toward = [-x, -y, listener - z], length = Math.hypot(...toward);
      return Math.round(Math.acos(Math.min(1, Math.max(-1, facing.reduce((sum, value, at) => sum + value * toward[at]!, 0) / length))) * 180 / Math.PI);
    };
    // Turned about Y by -90 degrees it points at the listener, on its left.
    expect(await angle(turn(-90, "y"))).toBe(0);
    expect(await angle(turn(90, "y"))).toBe(180);
    expect(await angle(turn(-90, "x"))).toBe(90);
    // A Sprite as it stands points into the picture: nothing on X and Y to aim by.
    expect(await angle({})).toBe(0);
    expect(await angle({ x: 0, ...turn(90, "y") })).toBe(0);
    // Nor by what rounding leaves of its turn there, however far it is.
    for (const rounding of [1e-9, -1e-9, 1e-5]) expect(await angle({ x: 900, qx: 0, qy: rounding, qz: 0, qw: 1 })).toBe(0);
    // A tilt that is one counts, near and far.
    for (const x of [1, 900]) expect(await angle({ x, ...turn(1, "y") })).toBe(180);
  });
});
