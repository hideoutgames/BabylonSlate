import type { Camera } from "@babylonjs/core/Cameras/camera";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { SHADOW_CAPACITY_PROFILES, SHADOW_HALF_TILE_CASCADES, type ShadowSettings } from "@haptic/core";
import { isDirectionalLightExcluded } from "./light-policy";
import {
  ENGINE_SHADOW_BUDGET,
  otherShadowReservations,
  availableSceneShadowBytes,
  type ShadowCost,
} from "./shadow-admission";
import { cascadeTileArea, SHADOW_ATLAS_BYTES_PER_TEXEL, shadowAtlasEdge, shadowAtlasEdgeLimit, sunShadowAtlasEdge } from "./shadow-atlas";
import { shadowDebugOff } from "./shadow-debug";
import {
  admissionPasses,
  allocationRequestKey,
  type LocalShadowLight,
  type ShadowEntry as Entry,
  type ShadowLightStatus,
} from "./shadow-entry";

// Minimum residency bounds camera-driven map churn; priority/camera switches
// and loss of eligibility still take effect immediately.
const SHADOW_MIN_RESIDENCY_MS = 250;
/** A map holder ranks this much nearer (squared distance divided by it), so a slightly nearer light cannot take its map. */
const SHADOW_INCUMBENT_DISTANCE_BONUS = 1.15;

/**
 * The largest atlas `shadowdebug atlasfit off` makes: 8192 (256 MiB of depth), never a 16384 one (1 GiB) for a level
 * whose own atlas is already 8192, where the comparison would measure an allocation that may fail instead.
 */
const OVERSIZED_ATLAS_MAX_EDGE = 8192;

/** The room a sync admits maps into: the shared ledger and the shadow atlas. */
export type ShadowAdmissionBudget = {
  readonly bytes: number;
  readonly passes: number;
  /**
   * The quality level's shadow atlas edge (`shadowAtlasEdge`). Spot, point and sun maps are tiles of the atlas,
   * admitted by its area; the atlas, allocated whole, takes its bytes from `bytes` once one is.
   */
  readonly atlasEdge: number;
  /** The quality level's own edge, where the ledger's room made `atlasEdge` smaller or left no room for one at all. */
  readonly levelEdge?: number;
  /** The largest edge the atlas may grow to for a planned sun's tiles (`shadowAtlasEdgeLimit`, `sunShadowAtlasEdge`). */
  readonly atlasEdgeLimit: number;
  /**
   * `shadowdebug atlasfit off`: the atlas is one power of two larger than its tiles ask for (within `atlasEdgeLimit`),
   * with the same tiles, its growth exempt from the ledger as a sun's is; so a step measures the atlas's size alone.
   */
  readonly oversizedAtlas?: boolean;
  /**
   * `shadowdebug fulltiles off`: every map asks for half its map size's edge (at least 256), a quarter of its texels,
   * with the same cascades and lights; the atlas is planned from the full sizes, so its edge and pages stay the level's.
   */
  readonly halfTiles?: boolean;
};
/** What a sync admits by (`planShadowAdmission`). */
export type ShadowAdmissionInput = {
  /** In the order the lights registered. */
  readonly entries: readonly Entry[];
  readonly settings: ShadowSettings;
  readonly camera: Camera | null;
  /** The last sync's selection camera. */
  readonly previousCamera: Camera | null;
  /** The selection time. */
  readonly at: number;
  readonly budget: ShadowAdmissionBudget;
  /** A local light's squared distance to `camera` (`cameraDistanceSquared`); called only with a camera. */
  readonly measure: (light: LocalShadowLight, camera: Camera) => number;
};
/** One entry's admission, which `applyShadowAdmission` writes back. */
export type ShadowAdmissionDecision = {
  entry: Entry;
  status: ShadowLightStatus;
  reason: string | null;
  /** The ranking distance measured now (0 for a sun or without a camera); undefined keeps the entry's last one. */
  distanceSquared: number | undefined;
  /** The entry's recovery was keyed to other settings. */
  dropRecovery: boolean;
  /** The admitted map's size; meaningful only when `status` is "active". */
  mapSize: number;
  /** What a light that could hold a map is ranked by after its priority: a fresh map keeps its place, then the nearer goes first. */
  resident: boolean;
  rankDistance: number;
};
/** What a caller keeps between its plans: each plan with it writes the last one's lists and decisions again. */
export type ShadowAdmissionScratch = {
  readonly decisions: ShadowAdmissionDecision[];
  readonly candidates: ShadowAdmissionDecision[];
  readonly planned: ShadowAdmissionDecision[];
  readonly entries: Entry[];
};
export const shadowAdmissionScratch = (): ShadowAdmissionScratch => ({ decisions: [], candidates: [], planned: [], entries: [] });
export type ShadowAdmissionPlan = {
  /** In entry order. */
  readonly decisions: readonly ShadowAdmissionDecision[];
  /** Sun first, then by rank, within the count and pass budgets; memory-rejected entries stay "budget-limited". */
  readonly planned: readonly Entry[];
  /** The atlas, whole, as a cost: its growth past the level's edge is `exempt`. */
  readonly admitted: ShadowCost;
  /**
   * The edge of the atlas the planned maps are tiles of: the level's, grown for a planned sun's tiles at its requested
   * map size, or the size a failed allocation left it (`sunShadowAtlasEdge`).
   */
  readonly atlasEdge: number;
};

/** The smallest atlas a scene is given for lack of room (4 MiB); with less than that free it has no shadow maps. */
const SMALLEST_ATLAS_EDGE = 1024;

/**
 * The shared ledger's room for this scene's maps, and the shadow atlas's edge: the quality level's, halved until the
 * whole atlas fits that room (its own atlas counts as room). A sun then grows it no further: growth is exempt from the
 * ledger, so it would take back what the ledger does not have.
 */
export function readShadowAdmissionBudget(
  scene: Scene,
  settings: ShadowSettings,
): ShadowAdmissionBudget {
  const profile = SHADOW_CAPACITY_PROFILES[settings.profile];
  const other = otherShadowReservations(scene);
  const byteBudget = Math.max(
    0,
    Math.min(
      profile.byteBudget,
      ENGINE_SHADOW_BUDGET.bytes - other.bytes,
      availableSceneShadowBytes(scene),
    ),
  );
  const levelEdge = shadowAtlasEdge(scene.getEngine(), settings.profile);
  const room = availableSceneShadowBytes(scene);
  let atlasEdge = levelEdge;
  while (atlasEdge > SMALLEST_ATLAS_EDGE && atlasEdge ** 2 * SHADOW_ATLAS_BYTES_PER_TEXEL > room) atlasEdge /= 2;
  const none = atlasEdge ** 2 * SHADOW_ATLAS_BYTES_PER_TEXEL > room;
  const passBudget = none ? 0 : Math.max(
    0,
    Math.min(profile.passes, ENGINE_SHADOW_BUDGET.passes - other.passes),
  );
  const budget: { -readonly [Key in keyof ShadowAdmissionBudget]: ShadowAdmissionBudget[Key] } = {
    bytes: byteBudget,
    passes: passBudget,
    atlasEdge,
    atlasEdgeLimit: atlasEdge < levelEdge ? atlasEdge : shadowAtlasEdgeLimit(scene.getEngine()),
  };
  if (none || atlasEdge < levelEdge) budget.levelEdge = levelEdge;
  if (shadowDebugOff(scene, "atlasfit")) budget.oversizedAtlas = true;
  if (shadowDebugOff(scene, "fulltiles")) budget.halfTiles = true;
  return budget;
}

/** A local light's squared distance to `camera`, from its current world transform. */
export function cameraDistanceSquared(light: LocalShadowLight, camera: Camera): number {
  // Shadow-limited lights may never bind a material. Refresh their
  // parents explicitly rather than ranking a stale transformedPosition.
  light.parent?.computeWorldMatrix(true);
  light.computeTransformedInformation();
  return Vector3.DistanceSquared(
    light.parent ? light.getAbsolutePosition() : light.position,
    camera.globalPosition,
  );
}

/** Whether a light could hold a map now, with what stops it written to its decision. */
function isShadowCandidate(decision: ShadowAdmissionDecision, input: ShadowAdmissionInput): boolean {
  const { settings, camera } = input, { entry } = decision;
  // Healthy entries build no request key.
  if (entry.recovery && entry.recovery.requestKey !== allocationRequestKey(entry.light, settings))
    decision.dropRecovery = true;
  if (isDirectionalLightExcluded(entry.light)) {
    decision.status = "non-illuminating";
    return false;
  }
  if (!entry.light.isEnabled() || entry.light.intensity <= 0) {
    // A Forward-dropped light keeps its map on standby, which ranks by distance.
    if (entry.generator) measureDistance(decision, input);
    return false;
  }
  if (!entry.requested) {
    decision.status = "not-requested";
    return false;
  }
  if (!settings.enabled) {
    decision.status = "shadows-disabled";
    return false;
  }
  if (entry.failedKey !== "" && entry.failedKey === allocationRequestKey(entry.light, settings)) {
    decision.status = "allocation-failed";
    decision.reason =
      "shadow allocation failed at minimum size; awaiting settings change or context recovery";
    return false;
  }
  const distanceSquared = measureDistance(decision, input);
  if (camera && !(entry.light instanceof DirectionalLight) &&
    distanceSquared > (settings.distance + entry.light.range) ** 2) {
    decision.status = "outside-relevant-area";
    return false;
  }
  decision.status = "budget-limited";
  return true;
}

function measureDistance(decision: ShadowAdmissionDecision, { camera, measure }: ShadowAdmissionInput): number {
  const { light } = decision.entry;
  return decision.distanceSquared = camera && !(light instanceof DirectionalLight) ? measure(light, camera) : 0;
}

const byRank = (a: ShadowAdmissionDecision, b: ShadowAdmissionDecision): number =>
  b.entry.priority - a.entry.priority ||
  Number(b.resident) - Number(a.resident) ||
  a.rankDistance - b.rankDistance ||
  a.entry.light.uniqueId - b.entry.light.uniqueId;

const isSun = (decision: ShadowAdmissionDecision): boolean => decision.entry.light instanceof DirectionalLight;
const sunFirst = (a: ShadowAdmissionDecision, b: ShadowAdmissionDecision): number => Number(isSun(b)) - Number(isSun(a));

/**
 * Which lights hold a map, and at what size, without writing to the entries: ranked by priority, residency and camera
 * distance (an incumbent's bonus included), the sun first, then within the light count and pass
 * budgets and the atlas's area. `applyShadowAdmission` writes the decisions back. With `scratch` (a caller's, kept between
 * its plans) the plan's decisions and planned entries are its lists, its decision objects reused: a later plan with it
 * rewrites them.
 */
export function planShadowAdmission(input: ShadowAdmissionInput, scratch = shadowAdmissionScratch()): ShadowAdmissionPlan {
  const { entries, settings, camera, budget } = input;
  const cameraChanged = camera !== input.previousCamera;
  const selectionTime = input.at;
  const passBudget = budget.passes;
  const { decisions, candidates, planned } = scratch;
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]!, decision = decisions[index];
    if (!decision) {
      decisions.push({
        entry, status: "disabled", reason: null, distanceSquared: undefined, dropRecovery: false, mapSize: 0, resident: false, rankDistance: 0,
      });
      continue;
    }
    decision.entry = entry;
    decision.status = "disabled";
    decision.reason = null;
    decision.distanceSquared = undefined;
    decision.dropRecovery = false;
    decision.mapSize = 0;
  }
  decisions.length = entries.length;
  // Each list is cut to its length after it is written: emptied first, it would give its room back.
  let count = 0;
  for (let index = 0; index < decisions.length; index += 1) {
    const decision = decisions[index]!;
    if (isShadowCandidate(decision, input)) candidates[count++] = decision;
  }
  candidates.length = count;
  // Nearest relevant lights win independently of brightness. A short minimum
  // residency and squared-distance bonus stabilize camera boundaries without
  // preventing an authored-priority change or a newly possessed camera.
  for (let index = 0; index < count; index += 1) {
    const decision = candidates[index]!, { entry } = decision;
    const incumbent = Boolean(entry.generator && !entry.standby && !cameraChanged);
    decision.resident = incumbent && selectionTime - entry.admittedAt < SHADOW_MIN_RESIDENCY_MS;
    // Every candidate was measured above.
    decision.rankDistance = decision.distanceSquared! / (incumbent ? SHADOW_INCUMBENT_DISTANCE_BONUS : 1);
  }
  candidates.sort(byRank);
  const admitted: ShadowCost = { bytes: 0, passes: 0 };
  // Reserve the single sun before local maps regardless of local priorities.
  candidates.sort(sunFirst);
  let plannedLocal = 0;
  let plannedPasses = 0;
  count = 0;
  for (let index = 0; index < candidates.length; index += 1) {
    const decision = candidates[index]!, { light } = decision.entry;
    const directional = light instanceof DirectionalLight;
    const passes = admissionPasses(light, settings);
    decision.reason =
      !directional && plannedLocal >= settings.maxLocalLights
        ? "local light capacity"
        : plannedPasses + passes > passBudget
          ? "shadow face/pass budget"
          : null;
    if (decision.reason) continue;
    plannedPasses += passes;
    if (!directional) plannedLocal += 1;
    planned[count++] = decision;
  }
  planned.length = count;
  const halved = SHADOW_HALF_TILE_CASCADES[settings.profile];
  const firstScale = settings.firstCascadeScale;
  // A planned sun grows the atlas for its tiles at the size it asks for, or the one a failed allocation left it.
  const sun = planned.find(isSun);
  const sunRecovery = sun && !sun.dropRecovery ? sun.entry.recovery : null;
  const fitted = sun
    ? sunShadowAtlasEdge(budget.atlasEdge, budget.atlasEdgeLimit, Math.min(settings.mapSize, sunRecovery?.mapSize ?? Infinity),
      settings.cascades, halved, firstScale)
    : budget.atlasEdge;
  // `oversizedAtlas` allocates a larger atlas but plans every tile, and the room for it, in the fitted one: the same
  // tiles go into the larger atlas (a Custom sun map whose first cascade tile the fitted edge halves keeps it whole there).
  const atlasEdge = budget.oversizedAtlas ? Math.min(fitted * 2, budget.atlasEdgeLimit, OVERSIZED_ATLAS_MAX_EDGE) : fitted;
  // The atlas is allocated whole for its first tile; its growth past the level's edge brings its own room.
  if (planned.length > 0) {
    admitted.bytes += atlasEdge ** 2 * SHADOW_ATLAS_BYTES_PER_TEXEL;
    admitted.exempt = (atlasEdge ** 2 - Math.min(atlasEdge, budget.atlasEdge) ** 2) * SHADOW_ATLAS_BYTES_PER_TEXEL;
  }
  let atlasArea = 0;
  // The sun, admitted first, leaves the atlas room for the local maps planned into it at the level's size (a point
  // light's six faces), at most half the atlas: local maps past that halve or wait, never the sun's shadow.
  let localTiles = 0;
  for (let index = 0; index < count; index += 1)
    if (!isSun(planned[index]!)) localTiles += admissionPasses(planned[index]!.entry.light, settings);
  const localReserve = Math.min(localTiles * Math.min(settings.localMapSize, fitted) ** 2, fitted ** 2 / 2);
  // Admitted totals never exceed the planned ones, so every planned entry still
  // fits the local and pass budgets; only atlas space can reject it here.
  for (let index = 0; index < count; index += 1) {
    const decision = planned[index]!, { entry } = decision;
    const directional = entry.light instanceof DirectionalLight;
    const passes = admissionPasses(entry.light, settings);
    const authoredSize = directional
      ? settings.mapSize
      : settings.localMapSize;
    const requestedSize = budget.halfTiles ? Math.max(256, authoredSize / 2) : authoredSize;
    // A recovery keyed to other settings no longer limits the map.
    const recovery = decision.dropRecovery ? null : entry.recovery;
    let mapSize = Math.min(requestedSize, fitted);
    if (recovery) mapSize = Math.min(mapSize, recovery.mapSize);
    if (
      entry.generator &&
      !entry.resetAllocation &&
      entry.settings?.profile === settings.profile &&
      (!directional || entry.settings.firstCascadeScale === settings.firstCascadeScale) &&
      (directional ? entry.settings.mapSize : entry.settings.localMapSize) ===
        authoredSize
    )
      mapSize = Math.min(
        mapSize,
        entry.generator.mapSize,
      );
    mapSize = 2 ** Math.floor(Math.log2(mapSize));
    // A tile per cascade or face; a sun's first cascade may take a larger tile and its last ones half-edge tiles
    // (`cascadeTileSizes`).
    const room = fitted ** 2 - atlasArea - (directional ? localReserve : 0);
    let area = directional ? cascadeTileArea(mapSize, passes, halved, firstScale, fitted) : passes * mapSize ** 2;
    while (mapSize >= 256 && area > room) {
      mapSize /= 2;
      area = directional ? cascadeTileArea(mapSize, passes, halved, firstScale, fitted) : passes * mapSize ** 2;
    }
    if (mapSize < 256) {
      decision.reason = "shadow atlas space";
      continue;
    }
    atlasArea += area;
    decision.mapSize = mapSize;
    decision.reason = recovery
      ? "shadow map reduced after allocation failure"
      : mapSize < requestedSize ? "shadow map reduced by shadow atlas space" : null;
    decision.status = "active";
    admitted.passes += passes;
  }
  for (let index = 0; index < count; index += 1) scratch.entries[index] = planned[index]!.entry;
  scratch.entries.length = count;
  return { decisions, planned: scratch.entries, admitted, atlasEdge };
}

/** Writes a plan's decisions to its entries. */
export function applyShadowAdmission(plan: ShadowAdmissionPlan): void {
  for (let index = 0; index < plan.decisions.length; index += 1) {
    const decision = plan.decisions[index]!, { entry } = decision;
    entry.status = decision.status;
    entry.reason = decision.reason;
    if (decision.dropRecovery) entry.recovery = null;
    if (decision.distanceSquared !== undefined) entry.distanceSquared = decision.distanceSquared;
    if (decision.status === "active") {
      entry.mapSize = decision.mapSize;
      entry.resetAllocation = false;
    }
  }
}
