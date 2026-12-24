import { accessorValues, GltfGeometryUnreadableError } from "../glb-geometry";
import { ImportLimitError } from "../import-limits";
import { splitGlbJsonBin, type GlbBrowseParse } from "./glb-parse";

type Json = Record<string, unknown>;

/** What a track does until its next stretch begins. */
export interface GltfTrackStretch {
  /** Seconds into the loop. The first stretch begins at 0. */
  time: number;
  value: number[];
  /** Where the value goes, in a line. Without it, the value holds. */
  to?: number[];
}

/** One property of a texture's transform over a loop of `seconds`. */
export interface GltfTextureTrack {
  seconds: number;
  stretches: GltfTrackStretch[];
}

/** The KHR_texture_transform properties a clip moves, in glTF's units. */
export interface GltfTextureMotion {
  offset?: GltfTextureTrack;
  rotation?: GltfTextureTrack;
  scale?: GltfTextureTrack;
}

/** Whether a track changes at all. One that does not may still hold another value than the file rests at. */
export function trackMoves({ stretches }: GltfTextureTrack): boolean {
  return stretches.length > 1 || stretches[0]!.to !== undefined;
}

const COMPONENTS = { offset: 2, rotation: 1, scale: 2 } as const;
const TRANSFORM_POINTER = /^\/materials\/(\d+)\/(.+)\/extensions\/KHR_texture_transform\/(offset|rotation|scale)$/;

/** Every stretch costs each pixel a comparison and a choice, so a longer track is not played. */
const MAX_STRETCHES = 64;
/** Keys of a longer track are not read. Sampled at 60 frames a second, this is over a minute. */
const MAX_KEYS = 4096;
/** Values closer than this are one: a hundredth of a texel of a 1K texture. */
const SAME = 1e-5;
/** Seconds too short to show, such as what rounding leaves between the last key and the end of its clip. */
const MOMENT = 1e-4;

const asRecord = (value: unknown): Json => value && typeof value === "object" ? value as Json : {};
const asList = (value: unknown): Json[] => Array.isArray(value) ? value.map(asRecord) : [];

/**
 * The textures the file's clips move (KHR_animation_pointer on a KHR_texture_transform), such as flowing water, by the
 * texture reference inside its material's `source`, and the indices of the clips that do it. An Animation poses nodes,
 * so only a clip that moves none is taken, whole or not at all: one that also poses nodes plays when the game says so,
 * and so does one of several that move the same texture.
 */
export function readGltfTextureMotion(bytes: Uint8Array, browse: GlbBrowseParse): { textures: Map<Json, GltfTextureMotion>; clips: Set<number> } {
  const textures = new Map<Json, GltfTextureMotion>();
  const clips = new Set<number>();
  const file = browse.animations.length > 0 && browse.materials.length > 0 ? splitGlbJsonBin(bytes) : null;
  if (!file) return { textures, clips };
  const found = asList(file.json.animations).map((animation, index) =>
    clipMotion(file.json, file.bin, animation, browse.animations[index]!, browse.materials));
  const movers = new Map<Json, number>();
  for (const clip of found) for (const texture of clip.keys()) movers.set(texture, (movers.get(texture) ?? 0) + 1);
  for (const [index, clip] of found.entries()) {
    if (clip.size === 0 || [...clip.keys()].some((texture) => movers.get(texture)! > 1)) continue;
    clips.add(index);
    for (const [texture, motion] of clip) textures.set(texture, motion);
  }
  return { textures, clips };
}

/** What a clip moves, by texture reference; empty when it poses a node, holds still or cannot be played whole. */
function clipMotion(
  json: Json,
  bin: Uint8Array,
  animation: Json,
  range: GlbBrowseParse["animations"][number],
  materials: GlbBrowseParse["materials"],
): Map<Json, GltfTextureMotion> {
  const motions = new Map<Json, GltfTextureMotion>();
  const channels = asList(animation.channels);
  const seconds = (range.durationMs ?? 0) / 1000;
  if (seconds <= 0 || channels.some((channel) => asRecord(channel.target).node !== undefined)) return motions;
  const samplers = asList(animation.samplers);
  for (const channel of channels) {
    const { pointer } = asRecord(asRecord(asRecord(channel.target).extensions).KHR_animation_pointer);
    const [, material, path, property] = TRANSFORM_POINTER.exec(String(pointer)) ?? [];
    if (!material || !path || !property) continue;
    const texture = path.split("/").reduce((at, key) => asRecord(at[key]), asRecord(materials[Number(material)]?.source));
    if (typeof texture.index !== "number") continue;
    const name = property as keyof GltfTextureMotion;
    const stretches = trackStretches(json, bin, asRecord(samplers[Number(channel.sampler)]), COMPONENTS[name], (range.startTimeMs ?? 0) / 1000, seconds);
    if (!stretches) return new Map();
    motions.set(texture, { ...motions.get(texture), [name]: { seconds, stretches } });
  }
  return [...motions.values()].some((motion) => Object.values(motion).some(trackMoves)) ? motions : new Map();
}

interface Key { time: number; value: number[] }

/** A sampler's keys as stretches of a loop that begins at `start`; null when they cannot be read or are too many. */
function trackStretches(json: Json, bin: Uint8Array, sampler: Json, components: number, start: number, seconds: number): GltfTrackStretch[] | null {
  const { input, output } = sampler;
  if (typeof input !== "number" || typeof output !== "number") return null;
  const { count } = asRecord(Array.isArray(json.accessors) ? json.accessors[input] : null);
  if (typeof count !== "number" || count < 1 || count > MAX_KEYS) return null;
  // A cubic spline's values are joined in lines, without its tangents.
  const [stride, first] = sampler.interpolation === "CUBICSPLINE" ? [3, 1] : [1, 0];
  let keys: Key[];
  try {
    const values = accessorValues(json, bin, output, components, MAX_KEYS * stride);
    keys = accessorValues(json, bin, input, 1).map((time, index) => {
      const at = (index * stride + first) * components;
      return { time: time - start, value: values.slice(at, at + components) };
    });
  } catch (error) {
    if (error instanceof GltfGeometryUnreadableError || error instanceof ImportLimitError) return null;
    throw error;
  }
  if (keys.some(({ time, value }) => value.length < components || ![time, ...value].every(Number.isFinite))) return null;
  const isStepped = sampler.interpolation === "STEP";
  if (!isStepped) keys = turningPoints(keys);
  const stretches: GltfTrackStretch[] = [];
  // The first value also holds before its key, and the last one until the loop ends.
  for (const [index, { time, value }] of [{ time: 0, value: keys[0]!.value }, ...keys].entries()) {
    const next = keys[index];
    if (Math.min(next?.time ?? seconds, seconds) - time < MOMENT) continue;
    const to = isStepped || !next || same(value, next.value) ? undefined : next.value;
    const last = stretches.at(-1);
    if (last && !last.to && !to && same(last.value, value)) continue;
    stretches.push({ time, value, ...(to ? { to } : {}) });
  }
  return stretches.length === 0 || stretches.length > MAX_STRETCHES ? null : stretches;
}

/** The keys a line between their neighbours would miss: a tool that samples every frame writes many more. */
function turningPoints(keys: Key[]): Key[] {
  const first = keys[0]!;
  const last = keys.at(-1)!;
  let farthest = 0;
  let distance = SAME;
  for (let index = 1; index < keys.length - 1; index++) {
    const { time, value } = keys[index]!;
    const along = (time - first.time) / (last.time - first.time);
    const off = Math.max(...value.map((entry, c) => Math.abs(entry - first.value[c]! - (last.value[c]! - first.value[c]!) * along)));
    if (off > distance) [farthest, distance] = [index, off];
  }
  if (farthest === 0) return keys.length === 1 ? keys : [first, last];
  return [...turningPoints(keys.slice(0, farthest + 1)).slice(0, -1), ...turningPoints(keys.slice(farthest))];
}

function same(a: readonly number[], b: readonly number[]): boolean {
  return a.every((entry, c) => Math.abs(entry - b[c]!) <= SAME);
}
