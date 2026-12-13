import { metres } from "@haptic/core";

/**
 * Fixed world layout of the FeatureTest main scene. Every area places its
 * actors inside its own zone so features never overlap and performance runs
 * always see the same scene. +X right, +Y up, +Z away from the main camera.
 * Landscape and water live in the separate `FT_World` scene (`world.ts`).
 *
 * The layout is authored in metres; `zonePoint`, `stressPoint` and the exported
 * camera poses return world units (centimetres).
 */

export type FeatureTestZoneId =
  | "hub"
  | "meshes"
  | "lights"
  | "effects"
  | "renderTargets"
  | "physics"
  | "movement"
  | "animation"
  | "particles"
  | "audio"
  | "ai"
  | "scripting"
  | "streaming"
  | "lod"
  | "layerComponents";

interface FeatureTestZone {
  id: FeatureTestZoneId;
  /** Title Case label drawn as 3D Text over the zone. */
  title: string;
  /** Zone center on the ground plane (x, z). */
  center: readonly [number, number];
  /** Usable footprint (x, z) in meters. Keep content inside it. */
  size: readonly [number, number];
}

/** Zones (metres) sit on a 32 m grid; each keeps an 8 m gap to its neighbours. */
export const FEATURE_TEST_ZONES: Readonly<Record<FeatureTestZoneId, FeatureTestZone>> = {
  hub: { id: "hub", title: "Feature Test", center: [0, 0], size: [24, 24] },
  meshes: { id: "meshes", title: "Meshes And Materials", center: [-32, 0], size: [24, 24] },
  lights: { id: "lights", title: "Lights And Shadows", center: [32, 0], size: [24, 24] },
  effects: { id: "effects", title: "Effects", center: [-64, 0], size: [24, 24] },
  renderTargets: { id: "renderTargets", title: "Render Targets", center: [64, 0], size: [24, 24] },
  audio: { id: "audio", title: "Audio", center: [-64, 32], size: [24, 24] },
  physics: { id: "physics", title: "Physics", center: [-32, 32], size: [24, 24] },
  movement: { id: "movement", title: "Constraints And Movement", center: [0, 32], size: [24, 24] },
  animation: { id: "animation", title: "Animation", center: [32, 32], size: [24, 24] },
  particles: { id: "particles", title: "Particles", center: [64, 32], size: [24, 24] },
  streaming: { id: "streaming", title: "Scene Streaming", center: [-64, 64], size: [24, 24] },
  scripting: { id: "scripting", title: "Scripting", center: [-32, 64], size: [24, 24] },
  ai: { id: "ai", title: "AI And Navigation", center: [0, 64], size: [24, 24] },
  lod: { id: "lod", title: "Model LOD", center: [64, 64], size: [56, 24] },
  layerComponents: { id: "layerComponents", title: "Layer Components", center: [0, 96], size: [24, 24] },
};

/**
 * Main camera: a Spring Arm rig that tours the main scene in Play along the
 * closed `FEATURE_TEST_CAMERA_TOUR` Spline. Its authored pose is the tour's start.
 */
export const FEATURE_TEST_MAIN_CAMERA = {
  actorId: "ft-camera-main",
  componentId: "ft-camera-main-cam",
  /** Its actor's name, which `possess` takes. */
  name: "Main Camera",
};

/** A fixed Profile view of the main scene: a static camera the Feature Test Check possesses by name. */
export interface FeatureTestProfileView {
  actorId: string;
  name: string;
  position: [number, number, number];
  target: [number, number, number];
  /** Vertical field of view in degrees. */
  fieldOfView: number;
}

/**
 * The Feature Test Check's Profile views (`possess "<name>"`), each static so a step and its baselines see the same
 * frame: `light`, a close look down at the Lights And Shadows zone (few draws, local and sun shadows); `heavy`, high
 * over the left and middle of the zone grid toward the back row (many draws, with no Mirror on screen); `mirror`, the
 * Render Targets zone with both Mirrors and the capture monitors on screen (Mirrors and every-frame captures draw only there).
 */
export const FEATURE_TEST_PROFILE_VIEWS: Readonly<Record<"light" | "heavy" | "mirror", FeatureTestProfileView>> = {
  light: { actorId: "ft-profile-light-camera", name: "Profile Light Camera", position: metrePoint([32, 9, -10]), target: metrePoint([32, 0, -1]), fieldOfView: 60 },
  heavy: { actorId: "ft-profile-heavy-camera", name: "Profile Heavy Camera", position: metrePoint([-48, 22, -36]), target: metrePoint([-24, 0, 48]), fieldOfView: 50 },
  mirror: { actorId: "ft-profile-mirror-camera", name: "Profile Mirror Camera", position: metrePoint([64, 3.5, -15]), target: metrePoint([64, 1.5, -3]), fieldOfView: 60 },
};

/** A length given in metres, in world units, rounded to a millionth of a unit so authored data carries no float noise. */
export function m(value: number): number {
  return Math.round(metres(value) * 1e6) / 1e6;
}

/** A point given in metres, in world units. */
export function metrePoint(point: readonly [number, number, number]): [number, number, number] {
  return [m(point[0]), m(point[1]), m(point[2])];
}

/**
 * Looping camera tour (world units, written in metres): along the front of the first zone row,
 * low through both gaps between rows, high behind the back row, then a high
 * sweep down the left side back to the start. Clear of every zone footprint.
 */
export const FEATURE_TEST_CAMERA_TOUR = {
  pathActorId: "ft-camera-tour-path",
  /** Units per second along the path (6 m/s); one lap takes about two and a half minutes. */
  speed: m(6),
  points: [
    [-72, 10, -16], [-24, 9, -16], [24, 9, -16], [72, 10, -16],
    [90, 9, 0], [72, 7, 16], [24, 6, 16], [-24, 6, 16], [-72, 7, 16],
    [-90, 8, 32], [-72, 7, 48], [-24, 6, 48], [24, 7, 48], [72, 9, 48],
    [100, 13, 66], [72, 16, 86], [24, 16, 86], [-24, 16, 86], [-72, 18, 86],
    [-100, 22, 56], [-104, 20, 16], [-94, 14, -10],
  ].map((point) => metrePoint(point as [number, number, number])),
};

/** World position (world units) from a zone-local offset (x, y, z) in metres. */
export function zonePoint(
  zone: FeatureTestZoneId,
  offset: readonly [number, number, number] = [0, 0, 0],
): [number, number, number] {
  const { center } = FEATURE_TEST_ZONES[zone];
  return metrePoint([center[0] + offset[0], offset[1], center[1] + offset[2]]);
}

type FeatureTestStressRegionId = "physics" | "particles" | "animation" | "foliage";

/**
 * `FT_Stress` scene regions (x range, z range, in metres). Heavy, scalable workloads live
 * here so the main scene stays a moderate, representative showcase.
 */
const FEATURE_TEST_STRESS_REGIONS: Readonly<
  Record<FeatureTestStressRegionId, { center: readonly [number, number]; size: readonly [number, number] }>
> = {
  physics: { center: [-48, 0], size: [32, 32] },
  particles: { center: [-12, 0], size: [24, 32] },
  animation: { center: [20, 0], size: [24, 32] },
  foliage: { center: [56, 0], size: [32, 32] },
};

/** Static `FT_Stress` main camera (the scene's default camera, re-aimed). */
export const FEATURE_TEST_STRESS_CAMERA = {
  position: metrePoint([0, 34, -58]),
  target: metrePoint([0, 0, 6]),
};

/** World position (world units) in the `FT_Stress` scene from a region-local offset in metres. */
export function stressPoint(
  region: FeatureTestStressRegionId,
  offset: readonly [number, number, number] = [0, 0, 0],
): [number, number, number] {
  const { center } = FEATURE_TEST_STRESS_REGIONS[region];
  return metrePoint([center[0] + offset[0], offset[1], center[1] + offset[2]]);
}
