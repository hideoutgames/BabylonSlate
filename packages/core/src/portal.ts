import { inverseQuat, multiplyQuats, normalizeQuat, quatRotateVector } from "./euler";
import type { Quat, Transform, Vec3 } from "./math-rng";
import { holdToRange, type ValueRange } from "./value-range";
import { UNITS_PER_METRE } from "./world-units";

export const PORTAL_CLASS_ID = "PortalComponent";

/** What a portal's numbers are held to by the Inspector and by a write while the game runs. */
export const PORTAL_RANGES = {
  width: { min: 1 },
  height: { min: 1 },
  /** Its most is the most portal views inside one another a portal can ask for. */
  maxRecursion: { min: 0, max: 6, whole: true },
  maxViewDistance: { min: 0 },
  /** Below its least the view through a portal is too coarse to pass for the place itself. */
  resolutionScale: { min: 0.1, max: 1 },
} as const satisfies Record<string, ValueRange>;

/**
 * The portal a Link to names: a component of a Scene actor. With `streamingActorId`, of the Scene that this Scene
 * Streaming actor streams, by the ids it has there.
 */
export type PortalLink = { actorId: string; componentId: string; streamingActorId?: string };

/** A Link to as it is stored. The ids inside a streamed Scene have names of their own: they are no actors of this Scene. */
export type StoredPortalLink = { $sceneValue: "reference"; actorId: string; componentId: string } |
  { $sceneValue: "streamedReference"; streamingActorId: string; streamedActor: string; streamedComponent: string };

/** Authored data only. View targets, cameras and the surface belong to the view, travelers to the game worker. */
export type PortalProperties = {
  enabled: boolean;
  /**
   * The portal this one shows and leads to, as a typed Scene reference (`$sceneValue`), so copies, pastes and deletions
   * keep it right; null leads nowhere. One way: the other portal's own Link to says where that one leads. A portal that
   * names itself turns back: what goes in comes out of the same opening.
   */
  linkTo: StoredPortalLink | null;
  /** Linked with a portal of a streamed Scene, that one leads back here while its own Link to is none: it cannot name this Scene. */
  linkBack: boolean;
  /** Opening size along the component's local X and Y; actor and component scale also apply. */
  width: number;
  height: number;
  /** A Portal Material, whose Mask cuts the opening's shape; null opens the whole rectangle. */
  materialGuid: string | null;
  /** Whether actors go through. Off, the portal is a window. */
  teleportEnabled: boolean;
  /** Views of portals seen through this one drawn inside one another; the next shows its last image. */
  maxRecursion: number;
  /** Farthest the viewer may be for the view to draw, in world units; 0 is any distance. */
  maxViewDistance: number;
  /** View resolution as a fraction of the viewer's, within `PORTAL_RANGES`. */
  resolutionScale: number;
};

/** The portal a stored Link to names; null for none or anything malformed. */
export function portalLinkOf(value: unknown): PortalLink | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>, text = (entry: unknown): entry is string => typeof entry === "string" && entry !== "";
  if (row.$sceneValue !== "streamedReference") return text(row.actorId) && text(row.componentId) ? { actorId: row.actorId, componentId: row.componentId } : null;
  return text(row.streamingActorId) && text(row.streamedActor) && text(row.streamedComponent)
    ? { streamingActorId: row.streamingActorId, actorId: row.streamedActor, componentId: row.streamedComponent } : null;
}

/** A Link to as a component stores it. */
export function portalLinkValue(link: PortalLink | null): PortalProperties["linkTo"] {
  if (!link) return null;
  return link.streamingActorId
    ? { $sceneValue: "streamedReference", streamingActorId: link.streamingActorId, streamedActor: link.actorId, streamedComponent: link.componentId }
    : { $sceneValue: "reference", actorId: link.actorId, componentId: link.componentId };
}

export function parsePortalProperties(value: unknown): PortalProperties {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const finite = (entry: unknown): entry is number => typeof entry === "number" && Number.isFinite(entry);
  const positive = (entry: unknown, fallback: number) => finite(entry) && entry > 0 ? entry : fallback;
  return {
    enabled: source.enabled !== false,
    linkTo: portalLinkValue(portalLinkOf(source.linkTo)),
    linkBack: source.linkBack !== false,
    width: positive(source.width, 2 * UNITS_PER_METRE),
    height: positive(source.height, 2.5 * UNITS_PER_METRE),
    materialGuid: typeof source.materialGuid === "string" && source.materialGuid.trim() ? source.materialGuid.trim() : null,
    teleportEnabled: source.teleportEnabled !== false,
    maxRecursion: finite(source.maxRecursion) ? holdToRange(source.maxRecursion, PORTAL_RANGES.maxRecursion) : 2,
    maxViewDistance: finite(source.maxViewDistance) ? holdToRange(source.maxViewDistance, PORTAL_RANGES.maxViewDistance) : 0,
    resolutionScale: finite(source.resolutionScale) ? holdToRange(source.resolutionScale, PORTAL_RANGES.resolutionScale) : 1,
  };
}

/**
 * A portal's opening in the world: a rectangle in its local X-Y plane whose front faces local -Z, as a Plane mesh and a
 * Mirror face. Scale only sizes the opening, so going through never scales anything.
 */
export type PortalFrame = { position: Vec3; rotation: Quat; halfWidth: number; halfHeight: number };

export function portalFrame(world: Transform, width: number, height: number): PortalFrame {
  // A negative scale turns the plane's own axes over: its top and its front are where they show.
  const up = world.scale.y < 0, front = world.scale.z < 0;
  const flip: Quat = up ? (front ? { x: 1, y: 0, z: 0, w: 0 } : { x: 0, y: 0, z: 1, w: 0 }) : front ? HALF_TURN : { x: 0, y: 0, z: 0, w: 1 };
  return {
    position: { ...world.position },
    rotation: normalizeQuat(multiplyQuats(world.rotation, flip)),
    halfWidth: Math.abs(width * world.scale.x) / 2,
    halfHeight: Math.abs(height * world.scale.y) / 2,
  };
}

/** A rigid motion: `rotation` then `translation`. */
export type PortalMap = { rotation: Quat; translation: Vec3 };

export const PORTAL_IDENTITY_MAP: Readonly<PortalMap> = { rotation: { x: 0, y: 0, z: 0, w: 1 }, translation: { x: 0, y: 0, z: 0 } };

/** Half a turn about the opening's upright axis: what goes in at one front comes out of the other's. */
const HALF_TURN: Quat = { x: 0, y: 1, z: 0, w: 0 };

/** The middle of an opening's bottom edge: where two portals meet, so floors line up whatever the sizes. */
function threshold({ position, rotation, halfHeight }: PortalFrame): Vec3 {
  const down = quatRotateVector(rotation, { x: 0, y: -halfHeight, z: 0 });
  return { x: position.x + down.x, y: position.y + down.y, z: position.z + down.z };
}

/**
 * Where things that go into `from`'s front come out of `to`'s, at their own size: the middles of the two bottom edges
 * meet. `portalMap(to, from)` is its exact inverse, and a portal's map to itself half a turn about its upright middle.
 */
export function portalMap(from: PortalFrame, to: PortalFrame): PortalMap {
  const rotation = normalizeQuat(multiplyQuats(multiplyQuats(to.rotation, HALF_TURN), inverseQuat(from.rotation)));
  const carried = quatRotateVector(rotation, threshold(from)), meets = threshold(to);
  return { rotation, translation: { x: meets.x - carried.x, y: meets.y - carried.y, z: meets.z - carried.z } };
}

export function mapPortalPoint(map: PortalMap, point: Vec3): Vec3 {
  const turned = quatRotateVector(map.rotation, point);
  return { x: turned.x + map.translation.x, y: turned.y + map.translation.y, z: turned.z + map.translation.z };
}

export function mapPortalVector(map: PortalMap, vector: Vec3): Vec3 {
  return quatRotateVector(map.rotation, vector);
}

export function mapPortalRotation(map: PortalMap, rotation: Quat): Quat {
  return normalizeQuat(multiplyQuats(map.rotation, rotation));
}

export function inversePortalMap(map: PortalMap): PortalMap {
  const rotation = inverseQuat(map.rotation), back = quatRotateVector(rotation, map.translation);
  return { rotation, translation: { x: -back.x, y: -back.y, z: -back.z } };
}

/** `first`, then `second`. */
export function composePortalMaps(first: PortalMap, second: PortalMap): PortalMap {
  return { rotation: mapPortalRotation(second, first.rotation), translation: mapPortalPoint(second, first.translation) };
}

/** `point` in the opening's own axes: x and y along it, z behind it (negative in front). World units, unscaled. */
export function portalLocalPoint(frame: PortalFrame, point: Vec3): Vec3 {
  const { x, y, z } = frame.position;
  return quatRotateVector(inverseQuat(frame.rotation), { x: point.x - x, y: point.y - y, z: point.z - z });
}

/** How far in front of the opening's plane `point` is; negative behind it. */
export function portalDistance(frame: PortalFrame, point: Vec3): number {
  return -portalLocalPoint(frame, point).z;
}

/** How far `point` is from the nearest point of the opening. */
export function portalOpeningDistance(frame: PortalFrame, point: Vec3): number {
  const { x, y, z } = portalLocalPoint(frame, point);
  return Math.hypot(Math.max(0, Math.abs(x) - frame.halfWidth), Math.max(0, Math.abs(y) - frame.halfHeight), z);
}

/**
 * Where a path from `start` to `end`, both in the opening's own axes (`portalLocalPoint`), goes in through its front:
 * the share of the path before it; null when it does not. A portal that moved is crossed by the path relative to it,
 * so each end is taken in the frame the portal had then.
 */
export function portalEntry(frame: PortalFrame, start: Vec3, end: Vec3): number | null {
  if (!(start.z <= 0 && end.z > 0)) return null;
  const share = start.z / (start.z - end.z);
  const x = start.x + (end.x - start.x) * share, y = start.y + (end.y - start.y) * share;
  return Math.abs(x) <= frame.halfWidth && Math.abs(y) <= frame.halfHeight ? share : null;
}

/** A portal as paths go through it. `link` is the index of the portal it leads to in the same list, -1 for none. */
export type PortalOpening = { frame: PortalFrame; link: number };

/** Portals one path goes through at most: two that face each other could otherwise pass it back and forth for ever. */
const MAX_PATH_PORTALS = 4;

/** One portal a path went into, and the one it came out of. */
export type PortalPassage = { into: number; out: number };

export type PortalPath = {
  /** Carries the path's end, and what stands there, to where the path really ends. */
  map: PortalMap;
  passages: PortalPassage[];
  /** The path's length before each passage, then the rest of it. */
  lengths: number[];
};

/**
 * Follows the way from what a camera looks after (`start`) to the camera (`end`) through every opening in it, so the
 * camera of an actor beside a portal sees what it would through a doorway. Null when no portal is in the way.
 *
 * A camera that looks back along the way (a third person camera behind its actor) must go on seeing `start` once it has
 * gone in, so it comes out of a portal that leads to the one it went into: the one `arrivedFrom` names, where the actor
 * itself came from, else the portal it leads to when that leads back, else the first that does. With none it stays
 * where it is. A camera that looks along the way (an eye ahead of its actor) comes out where the portal leads.
 */
export function portalPath(
  start: Vec3, end: Vec3, forward: Vec3, openings: readonly PortalOpening[],
  arrivedFrom: (into: number) => number = () => -1,
): PortalPath | null {
  let from = start, to = end, facing = forward;
  let map: PortalMap | null = null;
  const passages: PortalPassage[] = [], lengths: number[] = [];
  while (passages.length < MAX_PATH_PORTALS) {
    let into = -1, share = Infinity;
    for (let index = 0; index < openings.length; index++) {
      const { frame } = openings[index]!;
      const at = portalEntry(frame, portalLocalPoint(frame, from), portalLocalPoint(frame, to));
      if (at !== null && at < share) { into = index; share = at; }
    }
    if (into < 0) break;
    const x = to.x - from.x, y = to.y - from.y, z = to.z - from.z;
    const looksBack = facing.x * x + facing.y * y + facing.z * z < 0;
    const out = looksBack ? portalLeadingTo(openings, into, arrivedFrom(into)) : openings[into]!.link;
    const exit = openings[out];
    if (!exit) break;
    const passage = portalMap(openings[into]!.frame, exit.frame);
    lengths.push(Math.hypot(x, y, z) * share);
    passages.push({ into, out });
    from = mapPortalPoint(passage, { x: from.x + x * share, y: from.y + y * share, z: from.z + z * share });
    to = mapPortalPoint(passage, to);
    facing = mapPortalVector(passage, facing);
    map = map ? composePortalMaps(map, passage) : passage;
  }
  if (!map) return null;
  lengths.push(Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z));
  return { map, passages, lengths };
}

/** The portal a camera that backs into `into` comes out of (`portalPath`); -1 for none. */
function portalLeadingTo(openings: readonly PortalOpening[], into: number, preferred: number): number {
  if (openings[preferred]?.link === into) return preferred;
  const own = openings[into]!.link;
  if (openings[own]?.link === into) return own;
  return openings.findIndex((opening) => opening.link === into);
}
