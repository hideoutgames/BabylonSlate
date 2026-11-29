import type { AnimClipSweep } from "./events";

/** A root motion track: the root bone's travel along X and Z and turn about Y from its first sample, at even steps. */
export interface AnimClipRootMotionTrack {
  durationMs: number;
  stepMs: number;
  x: readonly number[];
  z: readonly number[];
  yaw: readonly number[];
}

/**
 * Root motion as the worker plays it: an Animation's root bone travel across the ground and turn about the up axis,
 * sampled from its first key, in the actor's own axes and units (the catalog scales the Animation's track by its source
 * Model's import scale). Each tick, every clip playing with root motion adds its travel since the last tick, by its
 * weight, and the actor moves by the sum instead of the bone.
 */
export interface AnimClipRootMotion {
  bone: string;
  /**
   * Absent in a catalog built from asset headers (the editor's), which name only the bone: a player then holds the bone
   * in place and moves nothing. Play and exported games build their catalogs from documents, with the track.
   */
  track?: AnimClipRootMotionTrack;
}

/** A tick's root motion: travel along the actor's X and Z, and its turn about Y in degrees. */
export interface AnimRootMotionDelta {
  x: number;
  z: number;
  yaw: number;
}

const rootMotionScratch = { x: 0, z: 0, yaw: 0 };

function sampleTrackInto(
  track: AnimClipRootMotionTrack,
  normalised: number,
  last: number,
  invStep: number,
  out: { x: number; z: number; yaw: number },
): void {
  const clamped = normalised <= 0 ? 0 : normalised >= 1 ? 1 : normalised;
  const position = Math.min(last, clamped * track.durationMs * invStep);
  const low = Math.floor(position);
  const high = low < last ? low + 1 : last;
  const t = high > low ? position - low : 0;
  const x0 = track.x[low]!;
  const z0 = track.z[low]!;
  const y0 = track.yaw[low]!;
  out.x = x0 + (track.x[high]! - x0) * t;
  out.z = z0 + (track.z[high]! - z0) * t;
  out.yaw = y0 + (track.yaw[high]! - y0) * t;
}

/**
 * The travel and turn a clip made over a tick's sweep: from where it was to where it is, through each pass it
 * completed. A pass's travel turns with the turn the passes before it made, so a clip that turns as it walks curves.
 */
export function animRootMotionDelta(track: AnimClipRootMotionTrack, sweep: AnimClipSweep): AnimRootMotionDelta {
  const last = track.x.length - 1;
  if (last < 0) return { x: 0, z: 0, yaw: 0 };
  const invStep = 1 / Math.max(1e-6, track.stepMs);
  let fromX: number;
  let fromZ: number;
  let fromYaw: number;
  let toX: number;
  let toZ: number;
  let toYaw: number;
  if (!sweep.loop) {
    sampleTrackInto(track, sweep.from, last, invStep, rootMotionScratch);
    fromX = rootMotionScratch.x;
    fromZ = rootMotionScratch.z;
    fromYaw = rootMotionScratch.yaw;
    sampleTrackInto(track, sweep.to, last, invStep, rootMotionScratch);
    toX = rootMotionScratch.x;
    toZ = rootMotionScratch.z;
    toYaw = rootMotionScratch.yaw;
  } else {
    sampleTrackInto(track, 1, last, invStep, rootMotionScratch);
    const endX = rootMotionScratch.x;
    const endZ = rootMotionScratch.z;
    const endYaw = rootMotionScratch.yaw;
    const fromPasses = Math.floor(sweep.from);
    sampleTrackInto(track, sweep.from - fromPasses, last, invStep, rootMotionScratch);
    fromX = fromPasses * endX + rootMotionScratch.x;
    fromZ = fromPasses * endZ + rootMotionScratch.z;
    fromYaw = fromPasses * endYaw + rootMotionScratch.yaw;
    const toPasses = Math.floor(sweep.to);
    sampleTrackInto(track, sweep.to - toPasses, last, invStep, rootMotionScratch);
    toX = toPasses * endX + rootMotionScratch.x;
    toZ = toPasses * endZ + rootMotionScratch.z;
    toYaw = toPasses * endYaw + rootMotionScratch.yaw;
  }
  // Travel since the sweep's start, in the actor's axes at its start.
  const radians = (-fromYaw * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  return {
    x: dx * cos + dz * sin,
    z: -dx * sin + dz * cos,
    yaw: toYaw - fromYaw,
  };
}

/** Root motion parts summed by weight; undefined when they move nothing. */
export function sumAnimRootMotion(parts: ReadonlyArray<AnimRootMotionDelta & { weight: number }>): AnimRootMotionDelta | undefined {
  let x = 0;
  let z = 0;
  let yaw = 0;
  for (const part of parts) {
    x += part.x * part.weight;
    z += part.z * part.weight;
    yaw += part.yaw * part.weight;
  }
  return Math.abs(x) + Math.abs(z) + Math.abs(yaw) > 1e-9 ? { x, z, yaw } : undefined;
}

/**
 * A root motion as stored on a resolved clip node, or undefined. One without a track (from a header catalog) keeps its
 * bone; one whose track is malformed is none.
 */
export function parseAnimClipRootMotion(value: unknown): AnimClipRootMotion | undefined {
  if (!value || typeof value !== "object") return undefined;
  const row = value as { bone?: unknown; track?: unknown };
  if (typeof row.bone !== "string" || !row.bone) return undefined;
  if (row.track === undefined) return { bone: row.bone };
  if (!row.track || typeof row.track !== "object") return undefined;
  const track = row.track as Record<string, unknown>;
  const numbers = (entry: unknown) => (Array.isArray(entry) ? (entry as number[]) : []);
  const durationMs = typeof track.durationMs === "number" ? track.durationMs : 0;
  const stepMs = typeof track.stepMs === "number" ? track.stepMs : 0;
  if (!(durationMs > 0) || !(stepMs > 0)) return undefined;
  return { bone: row.bone, track: { durationMs, stepMs, x: numbers(track.x), z: numbers(track.z), yaw: numbers(track.yaw) } };
}
