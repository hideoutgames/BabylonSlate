import { FrameMap, FrameSet } from "@haptic/core";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import type { Light } from "@babylonjs/core/Lights/light";
import { RectAreaLight } from "@babylonjs/core/Lights/rectAreaLight";
import { ShadowLight } from "@babylonjs/core/Lights/shadowLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import { NodeTable } from "./node-table";
import { portalEyes } from "./portal-surface-state";


const authoredEnabled = new WeakMap<
  Light,
  { enabled: boolean; effective: boolean }
>();
const excluded = new WeakSet<Light>();
const forwardExcluded = new WeakSet<Light>();
/** Lights whose actor is hidden (`setLightHidden`): off, whatever they were authored. */
const hidden = new WeakSet<Light>();
const authoredOrder = new WeakMap<Light, number>();
const forwardSelections = new WeakMap<Scene, FrameSet<Light>>();
/** An admitted light ranks this much nearer (squared distance divided by it), so a slightly nearer one cannot displace it. */
const INCUMBENT_DISTANCE_BONUS = 1.15;
const scratchLightPosition = new Vector3();
// Per-call scratch, emptied before each call returns so no light stays retained.
const scratchCandidates: Light[] = [];
const scratchCandidateSet = new FrameSet<Light>(new NodeTable<number>());
const scratchDistances = new FrameMap<Light, number>(new NodeTable<number>());
/** The parents one ranking refreshed. */
const refreshedParents = new FrameSet<Node>(new NodeTable<number>());
const scratchLights: Light[] = [];
const scratchAuthored: boolean[] = [];

/**
 * Creation order: the stable "authored" order of a Scene's lights, which
 * order-sensitive readers (diagnostics) sort by.
 */
function compareLightCreation(a: Light, b: Light): number {
  return a.uniqueId - b.uniqueId;
}

export function lightsInCreationOrder(lights: readonly Light[]): Light[] {
  return lights.slice().sort(compareLightCreation);
}

/** Authored Enabled as stored, whether or not the light's actor is hidden. */
function storedEnabled(light: Light): boolean {
  const current = light.isEnabled(false);
  const previous = authoredEnabled.get(light);
  return !previous || current !== previous.effective
    ? current
    : previous.enabled;
}

export function isAuthoredLightEnabled(light: Light): boolean {
  return !hidden.has(light) && storedEnabled(light);
}

/** Authored Enabled, positive intensity and an enabled parent, before any budget. */
export function isIlluminatingLight(light: Light): boolean {
  return (
    isAuthoredLightEnabled(light) &&
    light.intensity > 0 &&
    (!light.parent || light.parent.isEnabled())
  );
}

function effectiveEnabled(light: Light, enabled: boolean): boolean {
  return (
    enabled &&
    light.intensity > 0 &&
    !hidden.has(light) &&
    !excluded.has(light) &&
    !forwardExcluded.has(light)
  );
}

function applyEnabled(light: Light, enabled: boolean): void {
  const effective = effectiveEnabled(light, enabled);
  const previous = authoredEnabled.get(light);
  if (previous) {
    previous.enabled = enabled;
    previous.effective = effective;
  } else authoredEnabled.set(light, { enabled, effective });
  if (light.isEnabled(false) !== effective) light.setEnabled(effective);
}

/**
 * Authored state stays separate from Babylon's effective illumination state.
 * A batch caller passes `syncPolicy: false` and runs syncDirectionalLightPolicy
 * once after its last change.
 */
export function setAuthoredLightEnabled(
  light: Light,
  enabled: boolean,
  syncPolicy = true,
): void {
  applyEnabled(light, enabled);
  if (syncPolicy) syncDirectionalLightPolicy(light.getScene());
}

/**
 * Turns a light off while its actor is hidden and back on as authored once it shows; returns whether that changed it.
 * A light something turned on by hand meanwhile (a stream's publish) goes off again.
 */
export function setLightHidden(light: Light, hide: boolean): boolean {
  if (hidden.has(light) === hide && !(hide && light.isEnabled(false))) return false;
  const enabled = storedEnabled(light);
  if (hide) hidden.add(light);
  else hidden.delete(light);
  setAuthoredLightEnabled(light, enabled);
  return true;
}

export function isDirectionalLightExcluded(light: Light): boolean {
  return excluded.has(light);
}

export function isForwardLightExcluded(light: Light): boolean {
  return forwardExcluded.has(light) && isAuthoredLightEnabled(light);
}

/**
 * Places a light in its Scene's order, which picks the one sun and the one fill. The editor places it by its document,
 * which an edit creates lights out of (an undone deletion, an insert), and Play by when its actor came
 * (`playSlotOrder`), which a light built again for the same actor keeps.
 */
export function setAuthoredLightOrder(light: Light, order: number): void {
  authoredOrder.set(light, order);
}

function compareAuthoredOrder(a: Light, b: Light): number {
  return (authoredOrder.get(a) ?? 0) - (authoredOrder.get(b) ?? 0);
}

/** The first enabled sun in scene order lights the Scene alone, regardless of shadow settings. */
export function syncDirectionalLightPolicy(scene: Scene): void {
  const { lights } = scene;
  let owner: Light | undefined;
  for (let index = 0; index < lights.length; index += 1) {
    const light = lights[index]!;
    if (!(light instanceof DirectionalLight) || !isIlluminatingLight(light)) continue;
    if (!owner || compareAuthoredOrder(light, owner) < 0) owner = light;
  }
  for (let index = 0; index < lights.length; index += 1) {
    const light = lights[index]!;
    if (!(light instanceof DirectionalLight)) continue;
    const enabled = storedEnabled(light);
    if (light !== owner && isIlluminatingLight(light)) excluded.add(light);
    else excluded.delete(light);
    applyEnabled(light, enabled);
  }
}

/** What the selection may admit in one sync: the scalability local lights. */
type ForwardLightCapacity = { locals: number };

/**
 * The selection of `syncForwardLightPolicy` (the light block's admission,
 * `selectHapticLights`). It ranks `candidates` (the eligible lights) itself,
 * pushes the lights it leaves out to `limited`, and returns the lights it
 * admits. The policy then toggles the lights.
 */
export type ForwardLightSelection = (
  scene: Scene,
  candidates: Light[],
  previous: Pick<ReadonlySet<Light>, "has">,
  capacity: Readonly<ForwardLightCapacity>,
  limited: Light[],
) => Iterable<Light>;

/** Scene-local selection; authored Enabled and priority are retained. */
export function syncForwardLightPolicy(
  scene: Scene,
  localSlots: number,
  select: ForwardLightSelection,
): {
  requested: number;
  admitted: number;
  limited: Light[];
} {
  syncDirectionalLightPolicy(scene);
  const previous = forwardSelections.get(scene) ?? new FrameSet<Light>(new NodeTable<number>());
  const candidates = scratchCandidates;
  candidates.length = 0;
  for (const light of scene.lights) if (isForwardEligible(light)) candidates.push(light);
  const capacity: ForwardLightCapacity = { locals: Math.max(0, Math.floor(localSlots)) };
  const selected = previous;
  const limited: Light[] = [];
  const admitted = select(scene, candidates, previous, capacity, limited);
  selected.clear();
  for (const light of admitted) selected.add(light);
  // Decide every light before toggling any, so receivers can be prepared for
  // the whole change. Fill the candidate set once, and only when needed.
  const candidateSet = scratchCandidateSet;
  candidateSet.clear();
  const lights = scratchLights;
  const authored = scratchAuthored;
  try {
    for (const light of scene.lights) {
      const isLimited = isForwardEligible(light) && !selected.has(light);
      if (isLimited) {
        forwardExcluded.add(light);
        if (!candidateSet.size) for (const candidate of candidates) candidateSet.add(candidate);
        if (!candidateSet.has(light)) limited.push(light);
      } else forwardExcluded.delete(light);
      lights.push(light);
      authored.push(storedEnabled(light));
    }
    for (let index = 0; index < lights.length; index++)
      applyEnabled(lights[index]!, authored[index]!);
  } finally {
    lights.length = 0;
    authored.length = 0;
    candidates.length = 0;
    candidateSet.clear();
  }
  forwardSelections.set(scene, selected);
  return {
    requested: selected.size + limited.length,
    admitted: selected.size,
    limited,
  };
}

function isForwardEligible(light: Light): boolean {
  return isIlluminatingLight(light) && !excluded.has(light);
}

function isGlobalLight(light: Light): boolean {
  return light instanceof DirectionalLight || light instanceof HemisphericLight;
}

/** A light's squared distance to the camera as the Forward ranking sees it, or through a Portal to where that looks from. */
function rankingDistanceSquared(light: Light, camera: { globalPosition: Vector3 }, eyes: ReturnType<typeof portalEyes>): number {
  const at = admissionPosition(light);
  let nearest = Vector3.DistanceSquared(at, camera.globalPosition);
  for (const eye of eyes) nearest = Math.min(nearest, (at.x - eye.x) ** 2 + (at.y - eye.y) ** 2 + (at.z - eye.z) ** 2);
  return nearest;
}

/** Area lights inherit Light.getAbsolutePosition(), which is the origin. Rank
 * them where Babylon's shader transfer places them. */
function admissionPosition(light: Light): Vector3 {
  if (light instanceof RectAreaLight)
    return light.parent
      ? Vector3.TransformCoordinatesToRef(
          light.position,
          light.parent.getWorldMatrix(),
          scratchLightPosition,
        )
      : light.position;
  return light instanceof ShadowLight && !light.parent
    ? light.position
    : light.getAbsolutePosition();
}

/** Authored-local ordering before resource admission. */
export function sortLightsByAdmission(
  scene: Scene,
  lights: Light[],
  previous: Pick<ReadonlySet<Light>, "has">,
): void {
  const camera = scene.activeCamera;
  camera?.getViewMatrix();
  const eyes = camera ? portalEyes(scene, camera.globalPosition) : [];
  const distances = scratchDistances;
  distances.clear();
  try {
    for (const light of lights) {
      if (
        (light instanceof ShadowLight || light instanceof RectAreaLight) &&
        !isGlobalLight(light)
      ) {
        // Excluded children never reach normal shader binding. Refresh parented
        // positions before either quality or shader-capacity selection.
        // Once per parent: lights sharing one (an actor's lamps) read the same refreshed matrix.
        const parent = light.parent;
        if (parent && !refreshedParents.has(parent)) {
          refreshedParents.add(parent);
          parent.computeWorldMatrix(true);
        }
        if (light instanceof ShadowLight) light.computeTransformedInformation();
      }
      const squared =
        camera && !isGlobalLight(light)
          ? rankingDistanceSquared(light, camera, eyes)
          : 0;
      distances.set(
        light,
        // A fill has no distance: only its place in the Scene's order picks it.
        Math.max(1, squared) / (previous.has(light) && !isGlobalLight(light) ? INCUMBENT_DISTANCE_BONUS : 1),
      );
    }
    lights.sort(
      (a, b) =>
        Number(isGlobalLight(b)) - Number(isGlobalLight(a)) ||
        (Number.isFinite(b.renderPriority) ? b.renderPriority : 0) -
          (Number.isFinite(a.renderPriority) ? a.renderPriority : 0) ||
        (isGlobalLight(a) ? compareAuthoredOrder(a, b) : 0) ||
        distances.get(a)! - distances.get(b)! ||
        a.uniqueId - b.uniqueId,
    );
  } finally {
    distances.clear();
    refreshedParents.clear();
  }
}
